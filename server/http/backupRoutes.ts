import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { promisify } from 'util';
import type express from 'express';
import { extractSessionAuthFromRequest } from './authCookieHelpers.ts';

const gzipAsync = promisify(zlib.gzip);
const BACKUP_WALL_POSTS_CAP = 200;

export interface AutoBackupSettings {
  enabled: boolean;
  intervalHours: number;
  retentionCount: number;
  lastBackupAt?: number;
}

export interface BackupSnapshotMeta {
  filename: string;
  sizeBytes: number;
  createdAt: number;
  trigger: 'auto' | 'manual';
  createdBy?: string;
}

export interface BackupServiceDeps {
  baseDir: string;
  loadSync: <T>(key: string, defaultValue: T) => T;
  save: (key: string, data: unknown) => Promise<void>;
  getExportSnapshotData: () => {
    rooms: unknown;
    rolesConfig: unknown;
    rolePermissions: unknown;
    globalAppearance: unknown;
    chatShortcuts: unknown;
    serverSecurity: unknown;
    registeredMembers: Record<string, unknown>;
    wallPosts: unknown[];
  };
  verifyAdminSession: (
    token: string,
    cookieUserId?: string
  ) => Promise<{ user: { username: string } } | null> | { user: { username: string } } | null;
  isValidSameOriginMutation: (req: express.Request) => boolean;
  logMonitorEvent: (category: 'security', message: string, actor: string) => void;
}

const BACKUP_FILENAME_RE = /^hassanpro-backup-[a-zA-Z0-9_-]{4,80}\.json\.gz$/;

export function registerBackupService(app: express.Express, deps: BackupServiceDeps) {
  const backupRootBase = process.env.BACKUPS_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || deps.baseDir;
  const backupsDir = path.resolve(backupRootBase, 'backups');

  let autoBackupSettings: AutoBackupSettings = {
    enabled: true,
    intervalHours: 24,
    retentionCount: 7,
    lastBackupAt: 0
  };
  let backupSnapshotsMeta: BackupSnapshotMeta[] = [];
  let autoBackupLoopTimer: NodeJS.Timeout | null = null;
  let autoBackupStartupTimer: NodeJS.Timeout | null = null;

  async function ensureBackupsDir(): Promise<string> {
    await fs.promises.mkdir(backupsDir, { recursive: true });
    return backupsDir;
  }

  function loadAutoBackupState(): void {
    try {
      const saved = deps.loadSync<Partial<AutoBackupSettings>>('auto_backup_settings', {});
      if (saved && typeof saved === 'object') {
        autoBackupSettings = {
          enabled: typeof saved.enabled === 'boolean' ? saved.enabled : true,
          intervalHours: Math.min(168, Math.max(1, Number(saved.intervalHours) || 24)),
          retentionCount: Math.min(30, Math.max(1, Number(saved.retentionCount) || 7)),
          lastBackupAt: Number(saved.lastBackupAt) || 0
        };
      }
      const savedSnaps = deps.loadSync<BackupSnapshotMeta[]>('backup_snapshots_meta', []);
      if (Array.isArray(savedSnaps)) {
        backupSnapshotsMeta = savedSnaps
          .filter((s) => s && typeof s.filename === 'string' && BACKUP_FILENAME_RE.test(s.filename))
          .slice(0, 50);
      }
    } catch (err) {
      console.warn('[Backup] Failed loading auto-backup settings:', err);
    }
  }

  function saveAutoBackupState(): void {
    try {
      deps.save('auto_backup_settings', autoBackupSettings).catch(() => {});
      deps.save('backup_snapshots_meta', backupSnapshotsMeta).catch(() => {});
    } catch {}
  }

  async function resolveSafeBackupPath(filename: string): Promise<string | null> {
    if (!filename || typeof filename !== 'string') return null;
    const base = path.basename(filename).trim();
    if (!BACKUP_FILENAME_RE.test(base)) return null;
    const dir = await ensureBackupsDir();
    const resolved = path.resolve(dir, base);
    if (!resolved.startsWith(dir + path.sep)) return null;
    return resolved;
  }

  function buildSystemBackupPayload(exportedBy: string) {
    const state = deps.getExportSnapshotData();
    const membersEntries = Object.entries(state.registeredMembers || {});
    const totalWallPosts = Array.isArray(state.wallPosts) ? state.wallPosts.length : 0;
    return {
      exportedAt: new Date().toISOString(),
      exportedBy,
      rooms: state.rooms,
      rolesConfig: state.rolesConfig,
      rolePermissions: state.rolePermissions,
      globalAppearance: state.globalAppearance,
      chatShortcuts: state.chatShortcuts,
      serverSecurity: state.serverSecurity,
      membersCount: membersEntries.length,
      members: Object.fromEntries(
        membersEntries.map(([k, v]) => {
          const { password: _omitPw, securityAnswerHash: _omitAns, ...safeMember } = (v || {}) as Record<string, unknown>;
          return [k, safeMember];
        })
      ),
      wallPostsCount: totalWallPosts,
      wallPostsLimit: BACKUP_WALL_POSTS_CAP,
      wallPostsTruncated: totalWallPosts > BACKUP_WALL_POSTS_CAP,
      wallPosts: Array.isArray(state.wallPosts) ? state.wallPosts.slice(0, BACKUP_WALL_POSTS_CAP) : []
    };
  }

  async function syncSnapshotsWithDisk(): Promise<BackupSnapshotMeta[]> {
    const dir = await ensureBackupsDir();
    const valid: BackupSnapshotMeta[] = [];
    for (const item of backupSnapshotsMeta) {
      const resolved = await resolveSafeBackupPath(item.filename);
      if (resolved) {
        try {
          const stat = await fs.promises.stat(resolved);
          valid.push({ ...item, sizeBytes: stat.size });
        } catch {}
      }
    }
    const knownNames = new Set(valid.map((v) => v.filename));
    try {
      const files = await fs.promises.readdir(dir);
      for (const file of files) {
        if (!BACKUP_FILENAME_RE.test(file) || knownNames.has(file)) continue;
        const resolved = await resolveSafeBackupPath(file);
        if (resolved) {
          try {
            const stat = await fs.promises.stat(resolved);
            valid.push({
              filename: file,
              sizeBytes: stat.size,
              createdAt: stat.mtimeMs || Date.now(),
              trigger: 'auto',
              createdBy: 'النظام التلقائي'
            });
          } catch {}
        }
      }
    } catch {}
    valid.sort((a, b) => b.createdAt - a.createdAt);
    backupSnapshotsMeta = valid;
    return valid;
  }

  async function pruneOldBackupSnapshots(): Promise<void> {
    const keepMax = Math.min(30, Math.max(1, autoBackupSettings.retentionCount || 7));
    const list = await syncSnapshotsWithDisk();
    if (list.length <= keepMax) return;
    const toDelete = list.slice(keepMax);
    for (const old of toDelete) {
      const resolved = await resolveSafeBackupPath(old.filename);
      if (resolved) {
        try {
          await fs.promises.unlink(resolved);
        } catch {}
      }
    }
    backupSnapshotsMeta = list.slice(0, keepMax);
  }

  async function runSystemBackupSnapshot(trigger: 'auto' | 'manual', actorName = 'النظام التلقائي'): Promise<BackupSnapshotMeta | null> {
    try {
      await ensureBackupsDir();
      const now = Date.now();
      const stamp = new Date(now).toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const suffix = crypto.randomBytes(3).toString('hex');
      const filename = `hassanpro-backup-${stamp}-${suffix}.json.gz`;
      const resolved = await resolveSafeBackupPath(filename);
      if (!resolved) return null;
      const payload = buildSystemBackupPayload(actorName);
      const serializedBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
      const gzipped = await gzipAsync(serializedBuffer);
      await fs.promises.writeFile(resolved, gzipped);
      const meta: BackupSnapshotMeta = {
        filename,
        sizeBytes: gzipped.length,
        createdAt: now,
        trigger,
        createdBy: actorName
      };
      backupSnapshotsMeta.unshift(meta);
      autoBackupSettings.lastBackupAt = now;
      await pruneOldBackupSnapshots();
      saveAutoBackupState();
      return meta;
    } catch (err) {
      console.error('[Backup] Failed creating snapshot:', err);
      return null;
    }
  }

  function scheduleAutoBackupLoop(): void {
    if (autoBackupLoopTimer) clearInterval(autoBackupLoopTimer);
    if (autoBackupStartupTimer) clearTimeout(autoBackupStartupTimer);
    const checkAndRun = async () => {
      if (!autoBackupSettings.enabled) return;
      const intervalMs = Math.max(1, autoBackupSettings.intervalHours || 24) * 3600_000;
      const elapsed = Date.now() - (autoBackupSettings.lastBackupAt || 0);
      if (elapsed >= intervalMs) {
        const snap = await runSystemBackupSnapshot('auto', 'النسخ التلقائي المجدول');
        if (snap) {
          console.log(`📦 [AutoBackup] Created scheduled snapshot: ${snap.filename} (${Math.round(snap.sizeBytes / 1024)} KB)`);
        }
      }
    };
    autoBackupStartupTimer = setTimeout(() => { void checkAndRun(); }, 60_000);
    autoBackupStartupTimer.unref?.();
    autoBackupLoopTimer = setInterval(() => { void checkAndRun(); }, 30 * 60_000);
    autoBackupLoopTimer.unref?.();
  }

  function stopAutoBackupTimers(): void {
    if (autoBackupLoopTimer) {
      clearInterval(autoBackupLoopTimer);
      autoBackupLoopTimer = null;
    }
    if (autoBackupStartupTimer) {
      clearTimeout(autoBackupStartupTimer);
      autoBackupStartupTimer = null;
    }
  }

  async function verifyRequestAdmin(req: express.Request) {
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    if (!token) return null;
    return await deps.verifyAdminSession(token, cookieUserId || undefined);
  }

  app.get('/api/admin/backup-export', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const payload = buildSystemBackupPayload(sess.user.username);
    const gzipped = await gzipAsync(Buffer.from(JSON.stringify(payload), 'utf8'));
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="hassanpro-backup-${new Date().toISOString().slice(0, 10)}.json.gz"`);
    if (payload.wallPostsTruncated) {
      res.setHeader('X-Backup-WallPosts-Truncated', 'true');
    }
    return res.send(gzipped);
  });

  app.get('/api/admin/backups', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const snapshots = await syncSnapshotsWithDisk();
    return res.json({
      ok: true,
      settings: autoBackupSettings,
      snapshots
    });
  });

  app.post('/api/admin/backups/settings', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'طلب غير مصرح به.' });
    }
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const { enabled, intervalHours, retentionCount } = req.body || {};
    if (typeof enabled === 'boolean') autoBackupSettings.enabled = enabled;
    if (intervalHours !== undefined) {
      const h = Math.floor(Number(intervalHours));
      if (Number.isFinite(h)) autoBackupSettings.intervalHours = Math.min(168, Math.max(1, h));
    }
    if (retentionCount !== undefined) {
      const r = Math.floor(Number(retentionCount));
      if (Number.isFinite(r)) autoBackupSettings.retentionCount = Math.min(30, Math.max(1, r));
    }
    await pruneOldBackupSnapshots();
    saveAutoBackupState();
    deps.logMonitorEvent('security', `تحديث إعدادات النسخ الاحتياطي التلقائي بواسطة ${sess.user.username}`, sess.user.username);
    return res.json({ ok: true, settings: autoBackupSettings, snapshots: backupSnapshotsMeta });
  });

  app.post('/api/admin/backups/run', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'طلب غير مصرح به.' });
    }
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const snapshot = await runSystemBackupSnapshot('manual', sess.user.username);
    if (!snapshot) {
      return res.status(500).json({ ok: false, error: 'تعذر إنشاء النسخة الاحتياطية الآن.' });
    }
    deps.logMonitorEvent('security', `إنشاء نسخة احتياطية فورية (${snapshot.filename}) بواسطة ${sess.user.username}`, sess.user.username);
    return res.json({ ok: true, snapshot, settings: autoBackupSettings, snapshots: backupSnapshotsMeta });
  });

  app.get('/api/admin/backups/download/:filename', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const resolved = await resolveSafeBackupPath(req.params.filename);
    if (!resolved) {
      return res.status(404).json({ ok: false, error: 'ملف النسخة الاحتياطية غير موجود.' });
    }
    try {
      await fs.promises.access(resolved, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ ok: false, error: 'ملف النسخة الاحتياطية غير موجود.' });
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolved)}"`);
    return res.sendFile(resolved);
  });

  app.delete('/api/admin/backups/:filename', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'طلب غير مصرح به.' });
    }
    const sess = await verifyRequestAdmin(req);
    if (!sess) {
      return res.status(403).json({ ok: false, error: 'محصور بطاقم الإدارة فقط.' });
    }
    const resolved = await resolveSafeBackupPath(req.params.filename);
    if (!resolved) {
      return res.status(400).json({ ok: false, error: 'اسم ملف غير صالح.' });
    }
    try {
      await fs.promises.unlink(resolved);
    } catch {}
    const baseName = path.basename(resolved);
    backupSnapshotsMeta = backupSnapshotsMeta.filter((s) => s.filename !== baseName);
    saveAutoBackupState();
    return res.json({ ok: true, snapshots: await syncSnapshotsWithDisk() });
  });

  return {
    loadAutoBackupState,
    scheduleAutoBackupLoop,
    stopAutoBackupTimers
  };
}
