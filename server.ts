import 'dotenv/config';
import express from 'express';
import compression from 'compression';
import { createServer } from 'http';
import { Server as SocketIOServer, type Socket as SocketIOSocket } from 'socket.io';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { dataManager } from './server/data/dataAdapter.ts';
import {
  sharedClusterStore,
  type ClusterModerationSnapshot
} from './server/cluster/sharedClusterStore.ts';
import {
  registerClusterSyncSubscriptions,
  hydrateAllClusterStates,
  type ClusterSyncCoordinatorDeps
} from './server/cluster/clusterSyncCoordinator.ts';
import {
  buildAllowedOriginsSet,
  createOriginValidator,
  extractSessionAuthFromRequest,
  isHttpsRequest
} from './server/http/authCookieHelpers.ts';
import { registerBackupService } from './server/http/backupRoutes.ts';
import { registerSeoAndDiscoveryRoutes } from './server/http/seoAndDiscoveryRoutes.ts';
import { registerYouTubeSearchRoutes, pruneYouTubeSearchCache } from './server/media/youtubeSearchService.ts';
import { registerAuthAndUtilityRoutes } from './server/http/authAndUtilityRoutes.ts';
import { registerUploadMediaRoutes } from './server/http/uploadMediaRoutes.ts';
import { attachLiveBroadcastAndPollsHandlers } from './server/sockets/liveBroadcastAndPollsHandlers.ts';
import { attachGamesAndWatchHandlers } from './server/sockets/gamesAndWatchHandlers.ts';
import { attachVoiceMicHandlers, clearVoiceFallbackForUser } from './server/sockets/voiceMicHandlers.ts';
import { attachWallAndStoriesHandlers } from './server/sockets/wallAndStoriesHandlers.ts';
import { attachPrivateChatAndCallsHandlers } from './server/sockets/privateChatAndCallsHandlers.ts';
import { attachAdminModerationHandlers } from './server/sockets/adminModerationHandlers.ts';
import { attachEmblemsGiftsAndRolesHandlers } from './server/sockets/emblemsGiftsAndRolesHandlers.ts';
import { attachAppearanceAndMembershipHandlers } from './server/sockets/appearanceAndMembershipHandlers.ts';
import { attachSessionLifecycleAndShortcutsHandlers } from './server/sockets/sessionLifecycleAndShortcutsHandlers.ts';
import { attachRoomEntryAndSwitchHandlers } from './server/sockets/roomEntryAndSwitchHandlers.ts';
import { attachRoomChatAndProfileHandlers } from './server/sockets/roomChatAndProfileHandlers.ts';
import {
  normalizeDeviceFingerprint,
  getPersistentUid,
  getHardwareCore,
  getCrossBrowserHwId,
  type FingerprintComponents,
  parseFingerprintComponents,
  areFingerprintsFromSameDevice
} from './server/security/deviceFingerprint.ts';

export {
  normalizeDeviceFingerprint,
  getPersistentUid,
  getHardwareCore,
  getCrossBrowserHwId,
  type FingerprintComponents,
  parseFingerprintComponents,
  areFingerprintsFromSameDevice
};
import { storageManager, validateMediaMagicBytes } from './server/storage/storageAdapter.ts';
import {
  DEFAULT_EMBLEMS,
  DEFAULT_FALCON_CHAT_BANNER,
  DEFAULT_FALCON_AVATAR_ICON
} from './src/utils/emblemsSystem.ts';
import type { EmblemsConfig } from './src/utils/emblemsSystem.ts';
import type { ChatQualitySettings, WaitingRoomUserItem } from './src/types/chat.ts';
import {
  DEFAULT_CHAT_QUALITY_SETTINGS,
  clampChatQualitySettings
} from './src/utils/networkQualityEngine.ts';
import { socketFloodGuard } from './server/security/floodGuard.ts';
import { buildDisconnectLeaveRoomMessage } from './server/utils/disconnectLeaveMessage.ts';
import { createBotEngine } from './bot.ts';
import { registerBotController } from './botController.ts';
import {
  initWebPushService,
  reloadWebPushFromStorage,
  hasUserPushSubscription,
  sendWebPushToUser
} from './server/push/webPushService.ts';
import {
  registerMediaRefCollector,
  registerMediaDeleter,
  scheduleOrphanMediaCleanup,
  flushOrphanMediaCleanup
} from './server/media/orphanMediaGc.ts';
import {
  evaluateRolePermission,
  DEFAULT_ROLES_CONFIG,
  type RoleDefinition
} from './src/utils/permissions.ts';
import {
  getRaiseHandQueue,
  removeRaiseHandRequest,
  clearUserRaiseHandEverywhere,
  getWatchTogetherState,
  clearWatchTogetherHost,
  exportWatchTogetherStates,
  hydrateWatchTogetherStates,
  type WatchTogetherState
} from './server/audio/sfuAdapter.ts';
import {
  initServerGamesEngine,
  reloadServerGamesFromStorage,
  recordPointsLedger,
  incrementUserQuestProgress,
  getActiveLiveRoomQuiz,
  sanitizeQuizForClient
} from './server/games/serverGamesEngine.ts';
import {
  resolveAllowEphemeralLocalFallback,
  shouldReturn404ForMissingStaticAsset,
  RETENTION_HARD_CAPS,
  clampMessageRetentionLimits,
  clampRetentionNumber,
  pushBoundedUniqueHistory
} from './server/utils/retentionAndMediaPolicy.ts';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const cachedConfigVersionHashes: Record<string, string> = {};

function computeVersionHash(payload: unknown): string {
  try {
    return crypto.createHash('sha1').update(JSON.stringify(payload ?? null)).digest('hex').slice(0, 12);
  } catch {
    return String(Date.now());
  }
}

function invalidateConfigVersionCache(key?: string) {
  if (!key) {
    for (const k of Object.keys(cachedConfigVersionHashes)) {
      delete cachedConfigVersionHashes[k];
    }
    return;
  }
  delete cachedConfigVersionHashes[key];
}

function getOrComputeCachedVersionHash(key: string, computePayload: () => unknown): string {
  if (!cachedConfigVersionHashes[key]) {
    cachedConfigVersionHashes[key] = computeVersionHash(computePayload());
  }
  return cachedConfigVersionHashes[key];
}

const app = express();
app.set('trust proxy', 1);

// Production, Security, and Cross-Origin Headers
const allowedOrigins = buildAllowedOriginsSet();
const { isOriginAllowed, isValidSameOriginMutation } = createOriginValidator(allowedOrigins);

app.use((req, res, next) => {
  const requestOrigin = req.headers.origin;
  const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (requestOrigin) {
    if (isOriginAllowed(requestOrigin, hostHeader)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else if (req.method === 'OPTIONS') {
      return res.sendStatus(403);
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, x-session-token, x-filename, x-mime-type, x-mediatype, x-purpose');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const isProdPolicy = process.env.NODE_ENV === 'production';
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      isProdPolicy ? "script-src 'self'" : "script-src 'self' 'unsafe-inline'",
      isProdPolicy ? "style-src 'self'" : "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      isProdPolicy
        ? "connect-src 'self' ws: wss: https:"
        : "connect-src 'self' ws: wss: https: http://localhost:* http://127.0.0.1:*",
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "worker-src 'self' blob:",
      "manifest-src 'self'"
    ].join('; ')
  );
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

const httpServer = createServer(app);

// Keep-Alive connection tuning for reverse proxy and WebSocket persistence (up to 5+ minutes continuous persistence)
httpServer.keepAliveTimeout = 310000;
httpServer.headersTimeout = 320000;

const io = new SocketIOServer(httpServer, {
  cors: (req, callback) => {
    const origin = req.headers.origin;
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    if (isOriginAllowed(origin, hostHeader)) {
      return callback(null, { origin: true, methods: ['GET', 'POST'], credentials: true });
    }
    return callback(new Error('Origin not allowed by CORS'), { origin: false });
  },
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    if (isOriginAllowed(origin, hostHeader)) {
      return callback(null, true);
    }
    return callback('Origin not allowed by CORS', false);
  },
  maxHttpBufferSize: 50 * 1024 * 1024, // 50MB buffer
  pingTimeout: 25000, // 25s pingTimeout for prompt dead-network detection while tolerating background pings
  pingInterval: 15000, // 15s pingInterval (dead TCP detected in ~25-40s instead of ~110s)
  connectTimeout: 45000,
  upgradeTimeout: 30000,
  allowUpgrades: true,
  perMessageDeflate: { threshold: 512 }, // Compress medium & large JSON/socket payloads (>512B) without overhead on tiny pings
  httpCompression: { threshold: 1024 },
  allowEIO3: false,
  transports: ['websocket', 'polling']
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Global HTTP gzip/deflate compression for API JSON, HTML, JS, CSS, SVG, and static text assets
app.use(
  compression({
    threshold: 512,
    level: 6,
    filter: (req, res) => {
      if (req.path === '/api/keepalive' || req.path.startsWith('/uploads/')) {
        return false;
      }
      if (req.headers['x-no-compression']) {
        return false;
      }
      return compression.filter(req, res);
    }
  })
);

// Block workspace-uploaded prompt attachments from ever being served via static or Vite middleware
app.use('/assets/aistudio', (_req, res) => {
  res.status(404).end();
});

  // Serve media from the same persistent directory used by StorageManager.
  const uploadsDir = process.env.UPLOADS_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH
    || path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use(
  '/uploads',
  express.static(uploadsDir, {
    maxAge: '365d',
    immutable: true,
    etag: true,
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      if (/\.(svg|x?html?|xml|m?js|cjs|wasm|swf|pdf)$/i.test(filePath)) {
        res.setHeader('Content-Disposition', 'attachment');
      }
    }
  })
);

function toPublicMediaUrl(url: string, _req?: express.Request): string {
  if (!url) return url;
  if (url.includes('localhost:3000') || url.includes('127.0.0.1:3000')) {
    url = url.replace(/^https?:\/\/(localhost|127\.0\.0\.1):3000/i, '');
  }
  if (/^https?:\/\//i.test(url)) return url;
  const configuredOrigin = process.env.PUBLIC_SERVER_URL || process.env.SERVER_PUBLIC_URL || process.env.STORAGE_PUBLIC_URL_PREFIX;
  if (configuredOrigin) {
    const origin = configuredOrigin.replace(/\/$/, '');
    return `${origin}${url.startsWith('/') ? url : `/${url}`}`;
  }
  return url.startsWith('/') ? url : `/${url}`;
}

async function checkHttpRateLimitAsync(
  bucket: string,
  key: string,
  maxRequests: number,
  windowMs: number
): Promise<boolean> {
  return sharedClusterStore.checkRateLimit(bucket, key, maxRequests, windowMs);
}

function setAuthCookies(req: express.Request, res: express.Response, sessionToken: string, username: string): void {
  const userId = getOpaqueUserId(username);
  const secure = isHttpsRequest(req);
  const flags = secure
    ? 'HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=2592000'
    : 'HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000';
  res.setHeader('Set-Cookie', [
    `token=${encodeURIComponent(sessionToken)}; ${flags}`,
    `userId=${encodeURIComponent(userId)}; ${flags}`
  ]);
}

function clearAuthCookies(req: express.Request, res: express.Response): void {
  const secure = isHttpsRequest(req);
  const flags = secure
    ? 'HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'
    : 'HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
  res.setHeader('Set-Cookie', [
    `token=; ${flags}`,
    `userId=; ${flags}`
  ]);
}

function resolveVerifiedHttpSession(token: string, expectedUsername?: string, expectedCookieUserId?: string): UserSession | null {
  if (!token || typeof token !== 'string') return null;
  const sess = activeSessions.get(token);
  if (!sess || sess.isExplicitlyLoggedOut || !sess.user?.username) return null;
  if (expectedUsername && sess.user.username.toLowerCase() !== expectedUsername.trim().toLowerCase()) {
    return null;
  }
  if (expectedCookieUserId && getOpaqueUserId(sess.user.username) !== expectedCookieUserId) {
    return null;
  }
  const effectiveRole = getRegisteredMember(sess.user.username)?.member.role || sess.user.role;
  if (!isSupremeHassan(effectiveRole) && bannedUsers.has(sess.user.username.toLowerCase())) return null;
  const verified = verifySignedSessionTokenPayload(token, sess.user.username);
  if (!verified) return null;
  return sess;
}

// Extracted Auth Session, Recovery, Push, SFU & Translate Endpoints
registerAuthAndUtilityRoutes(app, {
  getIo: () => io,
  dataManager,
  storageManager,
  clusterStore: sharedClusterStore,
  getPendingCookieGrants: () => pendingCookieGrants,
  getRegisteredMembers: () => registeredMembers,
  getRegisteredMember: (username) => getRegisteredMember(username),
  getConnectedUsers: () => users,
  getAdminPanelUsers: () => adminPanelUsers,
  resolveVerifiedHttpSession,
  resolveVerifiedHttpSessionClusterAware: (token, expectedUsername, expectedCookieUserId) =>
    resolveVerifiedHttpSessionClusterAware(token, expectedUsername, expectedCookieUserId),
  isValidSameOriginMutation,
  setAuthCookies,
  clearAuthCookies,
  getOpaqueUserId,
  isStaffUser,
  isAdminClaimRequired,
  hashPassword,
  verifyPassword,
  saveMembers,
  revokeUserSessionTokens,
  forceDisconnectUserSessions: (opts) => forceDisconnectUserSessions(opts),
  broadcastActiveSessionsUpdate: (uname) => broadcastActiveSessionsUpdate(uname),
  sanitizeText,
  verifySignedSessionTokenPayload: (token, expectedUsername) => Boolean(verifySignedSessionTokenPayload(token, expectedUsername)),
  isUserBanned: (username, role) => !isSupremeHassan(role) && bannedUsers.has(String(username || '').trim().toLowerCase())
});

async function resolveVerifiedHttpSessionClusterAware(
  token: string,
  expectedUsername?: string,
  expectedCookieUserId?: string
): Promise<UserSession | null> {
  const local = resolveVerifiedHttpSession(token, expectedUsername, expectedCookieUserId);
  if (local) return local;
  if (!token || typeof token !== 'string' || !sharedClusterStore.getStatus().redisConnected) {
    return null;
  }
  const remoteSess = await sharedClusterStore.getClusterSession<UserSession>(token);
  if (!remoteSess || remoteSess.isExplicitlyLoggedOut || !remoteSess.user?.username) return null;
  if (expectedUsername && remoteSess.user.username.toLowerCase() !== expectedUsername.trim().toLowerCase()) {
    return null;
  }
  if (expectedCookieUserId && getOpaqueUserId(remoteSess.user.username) !== expectedCookieUserId) {
    return null;
  }
  const effectiveRole = getRegisteredMember(remoteSess.user.username)?.member.role || remoteSess.user.role;
  if (!isSupremeHassan(effectiveRole) && bannedUsers.has(remoteSess.user.username.toLowerCase())) return null;
  const verified = verifySignedSessionTokenPayload(token, remoteSess.user.username);
  if (!verified) return null;
  activeSessions.set(remoteSess.sessionToken, remoteSess);
  usernameToSessionMap.set(remoteSess.user.username.trim().toLowerCase(), remoteSess.sessionToken);
  return remoteSess;
}

// ================= STAGE 10: ADMIN BACKUP EXPORT, SEO DISCOVERY & YOUTUBE SEARCH SERVICES =================
const { loadAutoBackupState, scheduleAutoBackupLoop, stopAutoBackupTimers } = registerBackupService(app, {
  baseDir: __dirname,
  loadSync: (key, defaultValue) => dataManager.loadSync(key, defaultValue),
  save: (key, data) => dataManager.save(key, data),
  getExportSnapshotData: () => ({
    rooms: chatRooms,
    rolesConfig,
    rolePermissions,
    globalAppearance,
    chatShortcuts,
    serverSecurity,
    registeredMembers,
    wallPosts
  }),
  verifyAdminSession: async (token, cookieUserId) => {
    const sess = await resolveVerifiedHttpSessionClusterAware(token, undefined, cookieUserId);
    if (!sess || !isStaffUser(sess.user)) return null;
    return sess;
  },
  isValidSameOriginMutation,
  logMonitorEvent: (category, message, actor) => logMonitorEvent(category, message, actor)
});

registerSeoAndDiscoveryRoutes(app, {
  getChatRooms: () => chatRooms,
  getOnlineUsers: () => users
});

registerYouTubeSearchRoutes(app, { clusterStore: sharedClusterStore });

async function getAuthorizedUploadSession(req: express.Request): Promise<UserSession | null> {
  const { token, cookieUserId, fromCookie } = extractSessionAuthFromRequest(req);
  if (fromCookie && !isValidSameOriginMutation(req)) {
    return null;
  }
  const sess = await resolveVerifiedHttpSessionClusterAware(token, undefined, cookieUserId || undefined);
  if (!sess || sess.user.isJailed) return null;
  return sess;
}

function canUseLocalMediaFallback(): boolean {
  const hasPersistentDisk = Boolean(process.env.UPLOADS_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);
  return resolveAllowEphemeralLocalFallback({
    isExternalConfigured: storageManager.isExternal(),
    nodeEnv: process.env.NODE_ENV,
    hasPersistentDisk,
    allowEnvVar: process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK
  });
}

registerUploadMediaRoutes(app, {
  storageManager,
  clusterStore: sharedClusterStore,
  getAuthorizedUploadSession,
  isSupremeHassan,
  hasPermission,
  canUseLocalMediaFallback,
  getCompressionLevel: () => chatQualitySettings.compressionLevel,
  toPublicMediaUrl
});

/**
 * Cloudinary-only media sanitizer:
 * Never stores data:/Base64 or local /uploads fallback into MongoDB.
 * Converts incoming data: URIs exclusively via Cloudinary and returns undefined on failure.
 */
export async function ensureMediaUrlNotBase64(
  url: string | undefined,
  options?: { allowLocalFallback?: boolean; folder?: string }
): Promise<string | undefined> {
  if (!url || typeof url !== 'string') return url;
  if (!url.startsWith('data:')) {
    const clean = sanitizeUrl(url);
    return clean || undefined;
  }

  if (options?.allowLocalFallback && /^data:image\/svg\+xml/i.test(url.trim())) {
    const safeSvg = sanitizeSafeGiftOrEmblemUrl(url);
    if (safeSvg) return safeSvg;
  }

  try {
    if (url.length > 70 * 1024 * 1024) return undefined;
    const matches = url.match(/^data:([A-Za-z0-9-+/;=,\s]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) return undefined;

    const mime = matches[1].split(';')[0].trim().toLowerCase();
    if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript') || mime.includes('xml')) {
      return undefined;
    }
    const base64Data = matches[2];
    const buffer = Buffer.from(base64Data, 'base64');
    if (!buffer || buffer.length === 0 || buffer.length > 50 * 1024 * 1024) return undefined;

    let ext = '';
    if (mime.includes('png')) ext = 'png';
    else if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
    else if (mime.includes('gif')) ext = 'gif';
    else if (mime.includes('webp')) ext = 'webp';
    else if (mime.includes('heic')) ext = 'heic';
    else if (mime.includes('heif')) ext = 'heif';
    else if (mime.includes('webm')) ext = 'webm';
    else if (mime.includes('mp4')) ext = 'mp4';
    else if (mime.includes('quicktime') || mime.includes('mov')) ext = 'mov';
    else if (mime.includes('3gp')) ext = '3gp';
    else if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';
    else if (mime.includes('aac') || mime.includes('m4a')) ext = 'm4a';
    else if (mime.includes('ogg') || mime.includes('audio') || mime.includes('wav')) ext = 'wav';

    if (!ext) return undefined;
    if (!validateMediaMagicBytes(buffer, ext)) return undefined;

    const filename = `media_${Date.now()}_${Math.random().toString(36).substring(2, 6)}.${ext}`;

    // Upload via Cloudinary first; in production without persistent volume, refuse ephemeral /uploads fallback
    const allowFallback = (options?.allowLocalFallback ?? canUseLocalMediaFallback()) && canUseLocalMediaFallback();
    const uploadResult = await storageManager.saveBuffer(
      buffer,
      filename,
      mime,
      options?.folder || (options?.allowLocalFallback ? 'banners' : 'hassanpro_chat'),
      { allowLocalFallback: allowFallback }
    );
    if (uploadResult && uploadResult.success && uploadResult.url) {
      return toPublicMediaUrl(uploadResult.url);
    }
    return undefined;
  } catch (err) {
    console.warn('Media upload failed in ensureMediaUrlNotBase64:', err);
    return undefined;
  }
}

// Plain-text sanitizer: strips null/control chars and trims without HTML-entity mangling (&quot;/&#39;)
function sanitizeText(str?: string | null): string {
  if (!str) return '';
  return String(str)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

/**
 * URL Sanitizer to prevent malicious URI execution (javascript:, vbscript:, data:text/html, data:image/svg+xml)
 */
export function sanitizeUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^(javascript|vbscript|file):/i.test(trimmed)) {
    return '';
  }
  if (/^\/(?!\/)/.test(trimmed) || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:(?:image\/(?:png|jpeg|jpg|webp|gif|heic|heif)|audio\/(?:mpeg|mp3|ogg|opus|wav|webm|aac|mp4|m4a)|video\/(?:mp4|webm|quicktime|mov|3gp|x-m4v));base64,/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function sanitizeSafeGiftOrEmblemUrl(url?: string | null, fallbackIcon?: string): string {
  const std = sanitizeUrl(url);
  if (std) return std;
  if (typeof url === 'string') {
    const trimmed = url.trim();
    if (trimmed.length > 0 && trimmed.length <= 32768 && /^data:image\/svg\+xml/i.test(trimmed)) {
      try {
        const commaIdx = trimmed.indexOf(',');
        if (commaIdx !== -1) {
          const meta = trimmed.slice(0, commaIdx).toLowerCase();
          const payload = trimmed.slice(commaIdx + 1);
          const decoded = meta.includes(';base64')
            ? Buffer.from(payload, 'base64').toString('utf8')
            : decodeURIComponent(payload);
          const norm = decoded.trim();
          const startsSvg = norm.startsWith('<svg') || /^<\?xml[\s\S]*?<svg/i.test(norm);
          const hasDangerous =
            /<script/i.test(norm) ||
            /<foreignObject/i.test(norm) ||
            /<iframe/i.test(norm) ||
            /<object/i.test(norm) ||
            /<embed/i.test(norm) ||
            /\son[a-z]+\s*=/i.test(norm) ||
            /javascript:|vbscript:/i.test(norm) ||
            /(?:xlink:)?href\s*=\s*["']\s*(?:https?:|data:|\/\/)/i.test(norm);
          if (startsSvg && !hasDangerous) {
            return trimmed;
          }
        }
      } catch {}
    }
  }
  const cleanIcon = typeof fallbackIcon === 'string' ? sanitizeText(fallbackIcon).slice(0, 8).trim() : '';
  if (cleanIcon) {
    const escaped = cleanIcon.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60" width="60" height="60"><circle cx="30" cy="30" r="26" fill="#0f172a" stroke="#fbbf24" stroke-width="2.5"/><text x="30" y="37" font-size="26" text-anchor="middle" dominant-baseline="central">${escaped}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }
  return '';
}

function sanitizeCssColor(val?: string | null): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (
    /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ||
    /^(?:rgb|hsl)a?\(\s*[0-9.%\s,/]+\)$/i.test(trimmed) ||
    /^(?:transparent|inherit|currentColor|[a-zA-Z]{3,24})$/i.test(trimmed)
  ) {
    return trimmed;
  }
  return undefined;
}

function sanitizeCssValue(val?: string | null): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (/(expression\s*\(|javascript:|vbscript:|<\/?\s*script|@import|behavior\s*:)/i.test(trimmed)) {
    return undefined;
  }
  if (trimmed.length > 500) return undefined;
  return trimmed.replace(/[\u0000-\u001F\u007F;{}]/g, '');
}

/**
 * Robust Password Hashing and Verification using bcrypt (10 salt rounds)
 * With zero-downtime backwards compatibility and automated migration for legacy plain text passwords.
 */
export function hashPassword(plainPassword: string): string {
  if (!plainPassword) return '';
  // Avoid re-hashing if already a bcrypt hash
  if (plainPassword.startsWith('$2a$') || plainPassword.startsWith('$2b$')) {
    return plainPassword;
  }
  const salt = bcrypt.genSaltSync(10);
  return bcrypt.hashSync(plainPassword, salt);
}

export function verifyPassword(plainPassword: string, storedHashOrPlain: string): boolean {
  if (!plainPassword || !storedHashOrPlain) return false;
  // If stored credential is a standard bcrypt hash
  if (storedHashOrPlain.startsWith('$2a$') || storedHashOrPlain.startsWith('$2b$')) {
    try {
      return bcrypt.compareSync(plainPassword, storedHashOrPlain);
    } catch {
      return false;
    }
  }
  // Graceful fallback for legacy passwords (e.g. initial '123')
  return plainPassword === storedHashOrPlain;
}

export interface StoredMessage {
  id: string;
  room: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  flag?: string;
  badge?: string;
  badgeColor?: string;
  text: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'sticker' | 'audio';
  mediaAlbum?: Array<{ url: string; mediaType: 'image' | 'video' }>;
  replyThreadId?: string;
  voiceNote?: {
    audioUrl: string;
    duration: number;
  };
  replyTo?: {
    id: string;
    username: string;
    displayName?: string;
    text: string;
    mediaUrl?: string;
  };
  time: string;
  timestamp: number;
  reactions?: Record<string, number>;
  reactionUsers?: Record<string, string[]>;
  nameColor?: string;
  textColor?: string;
  nameGradient?: string;
  giftBadges?: string[];
  isGiftAnnouncement?: boolean;
  giftInfo?: {
    fromUsername: string;
    toUsername: string;
    giftTitle: string;
    giftUrl: string;
    giftMessage?: string;
  };
  isEdited?: boolean;
  updatedAt?: number;
  isDeleted?: boolean;
  deletedAt?: number;
  deletedBy?: string;
  deletedByRole?: string;
  welcomeCard?: {
    memberName: string;
    roomName: string;
    rulesSummary: string;
  };
  clientTempId?: string;
}

export interface ConnectedUser {
  id: string;
  username: string;
  displayName?: string;
  room: string;
  avatarSeed: string;
  avatarUrl?: string;
  avatarFrame?: string;
  statusQuote: string;
  flag: string;
  role: 'hassan' | 'admin' | 'super' | 'member' | 'guest' | string;
  likes: number;
  points: number;
  isVoice: boolean;
  micSlot: number | null; // 1 to 5, or null
  isMuted: boolean;
  isTextMuted: boolean;
  isVoiceMutedByAdmin?: boolean;
  isSpeaking: boolean;
  isSharingMusic?: boolean;
  presenceState?: 'online' | 'away' | 'offline'; // Green dot (online), Yellow dot (away/background), Gray dot (offline)
  ipAddress?: string;
  ip?: string;
  deviceInfo?: string;
  deviceFingerprint?: string;
  honorBadge?: string;
  nameColor?: string;
  textColor?: string;
  statusColor?: string;
  nameGradient?: string;
  profileBg?: string;
  memberBg?: string;
  memberBgAspect?: number;
  theme?: string;
  fontFamily?: string;
  fontWeight?: string;
  wallpaper?: string;
  bubbleStyle?: string;
  fontSize?: string;
  uiScalePercent?: number;
  nameBannerUrl?: string; // رابط البنر / السوابر المصور للعضو بمقاس 500x50 كبديل لاسمه
  giftBadges?: string[]; // قائمة أيقونات الهدايا والأوسمة التكريمية بجانب الاسم
  isPmDisabled?: boolean;
  isGhost?: boolean; // حالة الدخول المخفي / المتخفي
  isIncognito?: boolean; // وضع التصفح المتخفي
  isJailed?: boolean;
  isBot?: boolean;
  royalEntryEnabled?: boolean;
  isInWaitingRoom?: boolean;
  waitingRoomTargetRoom?: string;
  waitingRoomReason?: string;
  waitingRoomEnteredAt?: number;
  flagNumber?: number;
  joinedAt: number;
  sessionToken?: string;
  lastActiveTime?: number;
  engagement?: MemberEngagement;
  pmPrivacyMode?: 'all' | 'friends' | 'none';
  hideTypingAndRead?: boolean;
  batterySaver?: boolean;
  entranceEffectEnabled?: boolean;
  liveGiftOverlayEnabled?: boolean;
  _lastGiftSentAt?: number;
  _lastReportAt?: number;
  _lastPointsTransferAt?: number;
  _visitCooldowns?: Map<string, number>;
}

export type AnnotatedSocket = SocketIOSocket & {
  __isAdminPanelSocket?: boolean;
  __supersededBySessionRestore?: boolean;
  __explicitTermination?: boolean;
  __explicitLogoutPending?: boolean;
};

export interface MemberEngagement {
  activeTimeMinutes: number;
  messagesSent: number;
  wallPostsCount: number;
  micTimeMinutes: number;
  starsLevel: number; // 0 to 5
  progressPercent: number; // 0 to 100
}

export function getDefaultEngagement(): MemberEngagement {
  return {
    activeTimeMinutes: 0,
    messagesSent: 0,
    wallPostsCount: 0,
    micTimeMinutes: 0,
    starsLevel: 0,
    progressPercent: 0
  };
}

export function calculateEngagementStars(eng: MemberEngagement): { starsLevel: number; progressPercent: number } {
  const score = (eng.activeTimeMinutes * 0.5) + (eng.messagesSent * 2) + (eng.wallPostsCount * 8) + (eng.micTimeMinutes * 3);
  let level: number;
  let progress: number;
  if (score < 30) {
    level = score / 30;
    progress = Math.min(100, Math.round((score / 30) * 100));
  } else if (score < 100) {
    level = 1 + (score - 30) / 70;
    progress = Math.min(100, Math.round(((score - 30) / 70) * 100));
  } else if (score < 250) {
    level = 2 + (score - 100) / 150;
    progress = Math.min(100, Math.round(((score - 100) / 150) * 100));
  } else if (score < 500) {
    level = 3 + (score - 250) / 250;
    progress = Math.min(100, Math.round(((score - 250) / 250) * 100));
  } else if (score < 1000) {
    level = 4 + (score - 500) / 500;
    progress = Math.min(100, Math.round(((score - 500) / 500) * 100));
  } else {
    level = 5;
    progress = 100;
  }
  return {
    starsLevel: Math.min(5, Math.max(0, Math.round(level * 10) / 10)),
    progressPercent: progress
  };
}

export interface StoryComment {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  text: string;
  time: string;
  timestamp: number;
}

export interface StoryItem {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  flag?: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  caption?: string;
  createdAt: number;
  time: string;
  likes: number;
  likedUsers?: string[];
  comments?: StoryComment[];
  viewers?: Array<{ username: string; displayName?: string; avatarUrl?: string; viewedAt: number }>;
}

export interface UserSession {
  sessionToken: string;
  user: ConnectedUser;
  currentSocketId: string;
  lastActiveTime: number;
  isExplicitlyLoggedOut: boolean;
  tokenVersion?: number;
}

export interface RecentLoginEntry {
  username: string;
  displayName?: string;
  avatarUrl?: string;
  avatar?: string;
  nameBannerUrl?: string;
  nameColor?: string;
  nameGradient?: string;
  statusQuote?: string;
  statusColor?: string;
  flag: string;
  flagNumber?: number;
  room: string;
  role: string;
  timestamp: number;
  time: string;
}

let recentLogins: RecentLoginEntry[] = [];

function saveRecentLogins() {
  try {
    dataManager.saveRecentLogins(recentLogins);
  } catch (err) {
    console.error('[Data Layer] Error saving recent logins:', err);
  }
}

function loadRecentLogins() {
  try {
    const data = dataManager.loadRecentLoginsSync<RecentLoginEntry[]>([]);
    if (Array.isArray(data) && data.length > 0) {
      recentLogins = data.slice(0, 10);
    }
  } catch (err) {
    console.error('[Data Layer] Error loading recent logins:', err);
  }
}
loadRecentLogins();

const LEGACY_RANK_STATUS_QUOTES = new Set([
  '🦅 إدارة عليا • شات حسان برو',
  '👑 مدير النظام • الإدارة العامة',
  '👑 مدير عام شات حسان برو',
  '🛡️ مشرف سوبر • طاقم الإشراف',
  '🎖️ عضو معتمد في حسان برو',
  '👤 زائر في شات حسان برو'
]);

function isCustomStatusQuote(rawQuote?: string): boolean {
  const q = (rawQuote || '').trim();
  return Boolean(q && q !== 'عضو جديد' && q !== '..' && !LEGACY_RANK_STATUS_QUOTES.has(q));
}

function getDefaultStatusByRole(_role?: string): string {
  return 'متواجد في شات حسان برو';
}

function recordRecentLogin(entry: RecentLoginEntry) {
  const member = getRegisteredMember(entry.username)?.member;
  const user = users.find((u) => u.username.toLowerCase() === entry.username.toLowerCase());
  const resolvedRole = entry.role || user?.role || member?.role || 'member';
  const rawQuote = entry.statusQuote || user?.statusQuote || member?.statusQuote;
  const resolvedQuote = isCustomStatusQuote(rawQuote)
    ? rawQuote!.trim()
    : getDefaultStatusByRole(resolvedRole);

  const enrichedEntry: RecentLoginEntry = {
    ...entry,
    displayName: entry.displayName || user?.displayName || member?.displayName || entry.username,
    avatarUrl: entry.avatarUrl || entry.avatar || user?.avatarUrl || member?.avatarUrl,
    avatar: entry.avatar || entry.avatarUrl || user?.avatarUrl || member?.avatarUrl,
    nameBannerUrl: entry.nameBannerUrl || user?.nameBannerUrl || member?.nameBannerUrl,
    nameColor: entry.nameColor !== undefined ? (entry.nameColor || undefined) : (user?.nameColor || member?.nameColor || undefined),
    nameGradient: entry.nameGradient !== undefined ? (entry.nameGradient || undefined) : (user?.nameGradient || member?.nameGradient || undefined),
    statusQuote: resolvedQuote,
    statusColor: entry.statusColor !== undefined ? (entry.statusColor || undefined) : (user?.statusColor || member?.statusColor || undefined),
    flag: entry.flag || user?.flag || member?.flag || '🇾🇪',
    flagNumber: entry.flagNumber || user?.flagNumber || member?.flagNumber,
    role: resolvedRole
  };
  recentLogins = [
    enrichedEntry,
    ...recentLogins.filter((e) => e.username.toLowerCase() !== entry.username.toLowerCase())
  ].slice(0, 10);
  saveRecentLogins();
  broadcastRecentLoginsToLobby();
}

export function broadcastRecentLoginsToLobby() {
  const payload = getRecentLogins();
  for (const [socketId, s] of io.sockets.sockets.entries()) {
    const u = findSocketUser(socketId);
    if (!u || !u.room || u.room === 'خارج الغرف') {
      s.emit('recentLoginsUpdated', payload);
    }
  }
}

function getRecentLogins(): RecentLoginEntry[] {
  if (recentLogins.length > 0) {
    return recentLogins.map((e) => {
      const onlineUser = users.find((u) => u.username.toLowerCase() === e.username.toLowerCase());
      const member = getRegisteredMember(e.username)?.member;
      const resolvedRole = onlineUser?.role || member?.role || e.role || 'member';
      const rawQuote = onlineUser?.statusQuote || member?.statusQuote || e.statusQuote;
      const resolvedQuote = isCustomStatusQuote(rawQuote)
        ? rawQuote!.trim()
        : getDefaultStatusByRole(resolvedRole);
      return {
        ...e,
        displayName: onlineUser?.displayName || member?.displayName || e.displayName || e.username,
        avatarUrl: onlineUser?.avatarUrl || member?.avatarUrl || e.avatarUrl || e.avatar,
        avatar: onlineUser?.avatarUrl || member?.avatarUrl || e.avatar || e.avatarUrl,
        nameBannerUrl: onlineUser?.nameBannerUrl ?? member?.nameBannerUrl ?? e.nameBannerUrl,
        nameColor: onlineUser ? (onlineUser.nameColor || undefined) : (member?.nameColor || e.nameColor || undefined),
        nameGradient: onlineUser ? (onlineUser.nameGradient || undefined) : (member?.nameGradient || e.nameGradient || undefined),
        statusQuote: resolvedQuote,
        statusColor: onlineUser ? (onlineUser.statusColor || undefined) : (member?.statusColor || e.statusColor || undefined),
        flagNumber: onlineUser?.flagNumber || member?.flagNumber || e.flagNumber,
        role: resolvedRole
      };
    });
  }
  const entries: RecentLoginEntry[] = [];
  const sortedSessions = Array.from(activeSessions.values())
    .filter((s) => s.user && !s.isExplicitlyLoggedOut)
    .sort((a, b) => (b.lastActiveTime || 0) - (a.lastActiveTime || 0));
  for (const session of sortedSessions) {
    const member = getRegisteredMember(session.user.username)?.member;
    const resolvedRole = session.user.role || member?.role || 'member';
    const rawQuote = session.user.statusQuote || member?.statusQuote;
    const resolvedQuote = (rawQuote && rawQuote.trim() && rawQuote.trim() !== 'عضو جديد' && rawQuote.trim() !== '..')
      ? rawQuote.trim()
      : getDefaultStatusByRole(resolvedRole);
    entries.push({
      username: session.user.username,
      displayName: session.user.displayName || member?.displayName || session.user.username,
      avatarUrl: session.user.avatarUrl || member?.avatarUrl,
      avatar: session.user.avatarUrl || member?.avatarUrl,
      nameBannerUrl: session.user.nameBannerUrl || member?.nameBannerUrl,
      nameColor: session.user.nameColor || member?.nameColor || undefined,
      nameGradient: session.user.nameGradient || member?.nameGradient || undefined,
      statusQuote: resolvedQuote,
      statusColor: session.user.statusColor || member?.statusColor || undefined,
      flag: session.user.flag || '🇾🇪',
      flagNumber: session.user.flagNumber || member?.flagNumber,
      room: session.user.room || 'الغرفة العامة',
      role: resolvedRole,
      timestamp: session.user.joinedAt || session.lastActiveTime || Date.now(),
      time: getCurrentTimeString()
    });
    if (entries.length >= 10) break;
  }
  return entries;
}

const activeSessions = new Map<string, UserSession>(); // key: sessionToken
const usernameToSessionMap = new Map<string, string>(); // key: username.toLowerCase() -> sessionToken (internal cleanup index only)
const revokedSessionTokens = new Map<string, number>(); // key: sessionToken -> expiry timestamp
const revokedUsernameBeforeIat = new Map<string, number>(); // key: username.toLowerCase() -> revocation cutoff ms
const uidToUsernameMap = new Map<string, string>(); // key: opaque uid_... -> username.toLowerCase()
const pendingCookieGrants = new Map<string, { sessionToken: string; username: string; expiresAt: number }>();
const pendingAwayTimers = new Map<string, NodeJS.Timeout>(); // key: username.toLowerCase() -> offline grace timer
const pendingMicGraceTimers = new Map<string, NodeJS.Timeout>(); // key: username.toLowerCase() -> mic preservation grace timer
const pendingClosingTimers = new Map<string, NodeJS.Timeout>(); // key: username.toLowerCase() -> browser-close grace timer

let ephemeralInMemorySigningSecret = '';
let warnedMissingSessionSecretInProd = false;

function loadOrCreateSessionSigningSecret(): string {
  const envSecret = (process.env.SESSION_SECRET || process.env.SESSION_SIGNING_SECRET || '').trim();
  if (envSecret) return envSecret;

  if (ephemeralInMemorySigningSecret) {
    return ephemeralInMemorySigningSecret;
  }

  if (process.env.NODE_ENV === 'production') {
    ephemeralInMemorySigningSecret = crypto.randomBytes(32).toString('hex');
    if (!warnedMissingSessionSecretInProd) {
      warnedMissingSessionSecretInProd = true;
      console.warn('⚠️ [Security] SESSION_SECRET is not set in production; using an ephemeral in-memory signing key (set SESSION_SECRET in environment variables for persistent sessions across restarts).');
    }
    return ephemeralInMemorySigningSecret;
  }

  // Non-production fallback: keep ephemeral in-memory key without writing plaintext secret files to disk
  ephemeralInMemorySigningSecret = crypto.randomBytes(32).toString('hex');
  return ephemeralInMemorySigningSecret;
}

let sessionSigningSecret = loadOrCreateSessionSigningSecret();

function getOpaqueUserId(username: string): string {
  const lower = username.trim().toLowerCase();
  const uid = `uid_${crypto.createHmac('sha256', sessionSigningSecret).update(`uid:${lower}`).digest('hex').slice(0, 20)}`;
  uidToUsernameMap.set(uid, lower);
  return uid;
}

function resolveUsernameFromUid(uid?: string | null): string | null {
  if (!uid || typeof uid !== 'string') return null;
  const cached = uidToUsernameMap.get(uid);
  if (cached) return cached;
  if (typeof registeredMembers !== 'undefined') {
    for (const key of Object.keys(registeredMembers)) {
      if (getOpaqueUserId(key) === uid) {
        return key.toLowerCase();
      }
    }
  }
  for (const sess of activeSessions.values()) {
    if (sess.user?.username && getOpaqueUserId(sess.user.username) === uid) {
      return sess.user.username.toLowerCase();
    }
  }
  return null;
}

function issueCookieGrant(sessionToken: string, username: string): string {
  const now = Date.now();
  if (pendingCookieGrants.size > 500) {
    for (const [k, v] of pendingCookieGrants.entries()) {
      if (v.expiresAt <= now) pendingCookieGrants.delete(k);
    }
  }
  const grant = crypto.randomBytes(24).toString('hex');
  pendingCookieGrants.set(grant, {
    sessionToken,
    username: username.trim(),
    expiresAt: now + 60_000
  });
  return grant;
}

function pruneRevokedTokens() {
  const now = Date.now();
  const cutoffMaxAge = 7 * 24 * 60 * 60 * 1000;
  for (const [tok, exp] of revokedSessionTokens.entries()) {
    if (exp <= now) revokedSessionTokens.delete(tok);
  }
  for (const [uname, ts] of revokedUsernameBeforeIat.entries()) {
    if (ts <= now - cutoffMaxAge) revokedUsernameBeforeIat.delete(uname);
  }
  if (revokedSessionTokens.size > 5000) {
    const excess = revokedSessionTokens.size - 5000;
    let removed = 0;
    for (const key of revokedSessionTokens.keys()) {
      revokedSessionTokens.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

interface PersistedSessionRevocations {
  tokens: Record<string, number>;
  usernameCutoffs: Record<string, number>;
}

let saveSessionRevocationsTimer: NodeJS.Timeout | null = null;
function serializeSessionRevocations(): PersistedSessionRevocations {
  pruneRevokedTokens();
  const now = Date.now();
  const tokens: Record<string, number> = {};
  for (const [tok, exp] of revokedSessionTokens.entries()) {
    if (exp > now) tokens[tok] = exp;
  }
  const usernameCutoffs: Record<string, number> = {};
  for (const [uname, ts] of revokedUsernameBeforeIat.entries()) {
    usernameCutoffs[uname] = ts;
  }
  return { tokens, usernameCutoffs };
}

function loadSessionRevocations() {
  try {
    const data = dataManager.loadSync<PersistedSessionRevocations>('session_revocations', { tokens: {}, usernameCutoffs: {} });
    const now = Date.now();
    const cutoffMaxAge = 7 * 24 * 60 * 60 * 1000;
    if (data && typeof data === 'object') {
      if (data.tokens && typeof data.tokens === 'object') {
        for (const [tok, exp] of Object.entries(data.tokens)) {
          if (typeof exp === 'number' && exp > now) {
            revokedSessionTokens.set(tok, exp);
          }
        }
      }
      if (data.usernameCutoffs && typeof data.usernameCutoffs === 'object') {
        for (const [uname, ts] of Object.entries(data.usernameCutoffs)) {
          if (typeof ts === 'number' && ts > now - cutoffMaxAge) {
            const lower = uname.toLowerCase();
            const existing = revokedUsernameBeforeIat.get(lower) || 0;
            if (ts > existing) revokedUsernameBeforeIat.set(lower, ts);
          }
        }
      }
    }
    pruneRevokedTokens();
  } catch (err) {
    console.error('[Data Layer] Error loading session_revocations:', err);
  }
}

function saveSessionRevocations(immediate = false) {
  if (immediate) {
    if (saveSessionRevocationsTimer) {
      clearTimeout(saveSessionRevocationsTimer);
      saveSessionRevocationsTimer = null;
    }
    dataManager.save('session_revocations', serializeSessionRevocations()).catch(() => {});
    return;
  }
  if (saveSessionRevocationsTimer) clearTimeout(saveSessionRevocationsTimer);
  saveSessionRevocationsTimer = setTimeout(() => {
    saveSessionRevocationsTimer = null;
    dataManager.save('session_revocations', serializeSessionRevocations()).catch(() => {});
  }, 300);
}

loadSessionRevocations();

function getMemberTokenVersion(username?: string): number {
  if (!username) return 1;
  const reg = getRegisteredMember(username);
  return Math.max(1, reg?.member.tokenVersion || 1);
}

function bumpMemberTokenVersion(username?: string): number {
  if (!username) return 1;
  const reg = getRegisteredMember(username);
  if (!reg) return 1;
  const nextVer = Math.max(1, reg.member.tokenVersion || 1) + 1;
  reg.member.tokenVersion = nextVer;
  saveMembers();
  return nextVer;
}

function revokeUserSessionTokens(options: {
  sessionToken?: string;
  username?: string;
  bumpVersion?: boolean;
  excludeToken?: string;
  skipClusterBroadcast?: boolean;
}) {
  const { sessionToken, username, bumpVersion = false, excludeToken, skipClusterBroadcast = false } = options;
  pruneRevokedTokens();
  const expiry = Date.now() + 7 * 24 * 60 * 60 * 1000;

  if (sessionToken && sessionToken !== excludeToken) {
    const existing = activeSessions.get(sessionToken);
    if (existing) {
      existing.isExplicitlyLoggedOut = true;
      activeSessions.delete(sessionToken);
    }
    revokedSessionTokens.set(sessionToken, expiry);
  }

  if (username) {
    const lower = username.trim().toLowerCase();
    for (const [tok, sess] of activeSessions.entries()) {
      if (tok !== excludeToken && sess.user?.username?.toLowerCase() === lower) {
        sess.isExplicitlyLoggedOut = true;
        activeSessions.delete(tok);
        revokedSessionTokens.set(tok, expiry);
        if (!skipClusterBroadcast) {
          void sharedClusterStore.deleteClusterSession(tok);
        }
      }
    }
    if (!excludeToken) {
      usernameToSessionMap.delete(lower);
    }
    revokedUsernameBeforeIat.set(lower, Date.now());
    if (bumpVersion) {
      bumpMemberTokenVersion(username);
    }
  }
  persistActiveSessions();
  saveSessionRevocations();

  if (!skipClusterBroadcast) {
    if (sessionToken && sessionToken !== excludeToken) {
      void sharedClusterStore.deleteClusterSession(sessionToken);
    }
    void sharedClusterStore.publishSessionRevocation({
      sessionToken,
      username,
      bumpVersion,
      excludeToken
    });
  }
}

socketFloodGuard.bindClusterBridge(sharedClusterStore);

function sanitizeSessionForCluster(sess: UserSession): Record<string, unknown> {
  return {
    sessionToken: sess.sessionToken,
    user: toPublicConnectedUser(sess.user, { includePii: false }),
    currentSocketId: sess.currentSocketId,
    lastActiveTime: sess.lastActiveTime,
    isExplicitlyLoggedOut: Boolean(sess.isExplicitlyLoggedOut),
    tokenVersion: sess.tokenVersion
  };
}

function registerActiveSession(sess: UserSession, opts: { skipClusterSync?: boolean } = {}) {
  if (!sess || !sess.sessionToken || !sess.user?.username) return;
  activeSessions.set(sess.sessionToken, sess);
  usernameToSessionMap.set(sess.user.username.trim().toLowerCase(), sess.sessionToken);
  if (!opts.skipClusterSync && !sess.isExplicitlyLoggedOut) {
    void sharedClusterStore.syncClusterSession(sess.sessionToken, sanitizeSessionForCluster(sess));
  }
}

function signSessionToken(username: string, tokenVersion?: number): string {
  const v = typeof tokenVersion === 'number' && tokenVersion >= 1 ? tokenVersion : getMemberTokenVersion(username);
  const uid = getOpaqueUserId(username);
  const payloadObj = {
    uid,
    v,
    iat: Date.now(),
    n: crypto.randomBytes(8).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigHex = crypto.createHmac('sha256', sessionSigningSecret).update(payloadB64).digest('hex');
  return `tok_${payloadB64}.${sigHex}`;
}

function verifySignedSessionTokenPayload(
  token: string,
  expectedUsername?: string
): { username: string; version: number; iat: number } | null {
  if (!token || typeof token !== 'string' || !token.startsWith('tok_')) return null;
  if (revokedSessionTokens.has(token)) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = raw.slice(0, dotIdx);
  const sigHex = raw.slice(dotIdx + 1);
  if (!/^[a-f0-9]{64}$/i.test(sigHex)) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', sessionSigningSecret).update(payloadB64).digest('hex');
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedSig, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: string;
      u?: string;
      v?: number;
      iat?: number;
    };
    const resolvedU =
      (parsed?.uid && typeof parsed.uid === 'string' ? resolveUsernameFromUid(parsed.uid) : null) ||
      (parsed?.u && typeof parsed.u === 'string' ? parsed.u.toLowerCase() : null);
    if (!resolvedU) return null;
    const lowerU = resolvedU.toLowerCase();
    if (expectedUsername && lowerU !== expectedUsername.trim().toLowerCase()) {
      return null;
    }
    const tokenIat = typeof parsed.iat === 'number' ? parsed.iat : 0;
    const cutoff = revokedUsernameBeforeIat.get(lowerU);
    if (cutoff && tokenIat <= cutoff) {
      return null;
    }
    const tokenVer = typeof parsed.v === 'number' && parsed.v >= 1 ? parsed.v : 1;
    const minVer = getMemberTokenVersion(lowerU);
    if (tokenVer < minVer) {
      return null;
    }
    return { username: lowerU, version: tokenVer, iat: tokenIat };
  } catch {
    return null;
  }
}

function getOpaqueSessionId(token: string): string {
  return crypto.createHmac('sha256', sessionSigningSecret).update(`sid:${token}`).digest('hex').slice(0, 24);
}

// Hydrate existing sessions from Data Layer
try {
  const loadedSessions = dataManager.loadSessionsSync<Record<string, UserSession>>({});
  if (loadedSessions && typeof loadedSessions === 'object') {
    (Object.values(loadedSessions) as UserSession[]).forEach((sess) => {
      if (sess && sess.sessionToken && sess.user && !sess.isExplicitlyLoggedOut && !revokedSessionTokens.has(sess.sessionToken)) {
        activeSessions.set(sess.sessionToken, sess);
        usernameToSessionMap.set(sess.user.username.toLowerCase(), sess.sessionToken);
      }
    });
  }
} catch (err) {
  console.error('[Data Layer] Error hydrating active sessions:', err);
}

let persistSessionsTimer: NodeJS.Timeout | null = null;
function persistActiveSessions() {
  if (persistSessionsTimer) return;
  persistSessionsTimer = setTimeout(() => {
    persistSessionsTimer = null;
    try {
      const obj: Record<string, UserSession> = {};
      for (const [token, sess] of activeSessions.entries()) {
        if (!sess.isExplicitlyLoggedOut) {
          obj[token] = sess;
        }
      }
      dataManager.saveSessions(obj);
    } catch (err) {
      console.error('[Data Layer] Error persisting active sessions:', err);
    }
  }, 400);
}

export interface WallComment {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  nameColor?: string;
  textColor?: string;
  nameGradient?: string;
  text: string;
  time: string;
  timestamp: number;
}

export interface WallPost {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  nameColor?: string;
  textColor?: string;
  nameGradient?: string;
  flag?: string;
  text: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'audio';
  audioDuration?: number;
  category?: 'posts' | 'quick'; // تبويب الحائط: المنشورات أو الدردشة السريعة
  youtubeVideo?: {
    id: string;
    title: string;
    thumbnail?: string;
    channelTitle?: string;
    duration?: string;
    views?: string;
    uploadedAt?: string;
    url?: string;
  };
  time: string;
  likes: number;
  likedUsers?: string[];
  commentsCount: number;
  comments?: WallComment[];
  timestamp: number;
  updatedAt?: number;
  isEdited?: boolean;
  clientTempId?: string;
}

export interface PrivateMessage {
  id: string;
  fromId: string;
  fromUsername: string;
  fromDisplayName?: string;
  fromAvatar?: string;
  fromNameBannerUrl?: string;
  fromNameColor?: string;
  fromTextColor?: string;
  fromNameGradient?: string;
  toId: string;
  toUsername: string;
  toDisplayName?: string;
  toNameBannerUrl?: string;
  text: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'sticker' | 'audio';
  voiceNote?: {
    audioUrl: string;
    duration: number;
  };
  replyTo?: {
    id: string;
    username: string;
    text: string;
  };
  isCallNotification?: boolean;
  time: string;
  timestamp: number;
  isEdited?: boolean;
  // Read Receipts:
  status?: 'sent' | 'delivered' | 'read';
  readAt?: number;
  // Self-Destructing:
  selfDestructSeconds?: number;
  selfDestructAt?: number;
  hiddenForUsers?: string[];
  clientTempId?: string;
}

export interface ChatRoom {
  id: string;
  name: string;
  desc: string;
  isPasswordProtected: boolean;
  password?: string;
  bannerUrl?: string;
  voiceLimit: number;
  activeVoiceCount: number;
  micMaxDurationSeconds?: number;
  maxMembers?: number;
}

export interface MonitorEvent {
  id: string;
  type: 'join' | 'leave' | 'mic_take' | 'mic_drop' | 'mic_pull' | 'warn' | 'kick' | 'ban' | 'mute' | 'likes' | 'role' | 'word_filter' | 'security' | 'room' | 'siren' | 'jail';
  description: string;
  actor: string;
  target?: string;
  time: string;
  timestamp: number;
}

// User Role Definition & Hierarchy
export type UserRole = 'hassan' | 'admin' | 'super' | 'member' | 'guest' | string;
export type { RoleDefinition };
export { DEFAULT_ROLES_CONFIG };

export let rolesConfig: RoleDefinition[] = [...DEFAULT_ROLES_CONFIG];

export function getRoleLevel(roleId?: string): number {
  if (!roleId) return 0;
  const clean = roleId.trim().toLowerCase();
  const found = rolesConfig.find((r) => r.id.toLowerCase() === clean);
  if (found) return found.level;
  if (clean === 'hassan') return 100000;
  if (clean === 'admin') return 100;
  if (clean === 'super') return 75;
  if (clean === 'member') return 50;
  if (clean === 'guest') return 10;
  return 20;
}

export function isSupremeHassan(userOrRole?: { role?: string } | string | null): boolean {
  if (!userOrRole) return false;
  const r = typeof userOrRole === 'string' ? userOrRole : userOrRole.role;
  return typeof r === 'string' && r.trim().toLowerCase() === 'hassan';
}

export function isUsernameSupremeHassan(username?: string | null): boolean {
  if (!username || typeof username !== 'string') return false;
  const reg = getRegisteredMember(username.trim())?.member;
  return isSupremeHassan(reg?.role);
}

export function isStaffUser(user?: { role?: string } | null): boolean {
  if (!user) return false;
  return isSupremeHassan(user) || hasPermission(user.role, 'canAccessControlPanel');
}

export function emitToAuthorizedStaff(event: string, payload: unknown, requiredPerm?: string) {
  for (const u of users) {
    if (isStaffUser(u) || (requiredPerm && hasPermission(u.role, requiredPerm))) {
      io.to(u.id).emit(event, payload);
    }
  }
  for (const [adminSocketId, u] of adminPanelUsers.entries()) {
    if (isStaffUser(u) || (requiredPerm && hasPermission(u.role, requiredPerm))) {
      io.to(adminSocketId).emit(event, payload);
    }
  }
}

export function getRoleDefinition(roleId?: string): RoleDefinition {
  const clean = (roleId || '').trim().toLowerCase();
  const found = rolesConfig.find((r) => r.id.toLowerCase() === clean);
  if (found) return found;
  return { id: roleId || 'guest', name: roleId || 'عضو', level: 10, badgeColor: 'bg-slate-600 text-white' };
}

export function saveRolesConfig() {
  try {
    const mergedMap = new Map<string, RoleDefinition>();
    DEFAULT_ROLES_CONFIG.forEach((r) => mergedMap.set(r.id.toLowerCase(), { ...r }));
    rolesConfig.forEach((r) => {
      if (r && r.id) mergedMap.set(r.id.toLowerCase(), r);
    });
    rolesConfig = Array.from(mergedMap.values()).sort((a, b) => b.level - a.level);

    dataManager.saveRolesConfig(rolesConfig);
    dataManager.save('roles_config', rolesConfig);
    invalidateConfigVersionCache('roles');
    const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
    const localFile = path.join(localDir, 'roles_config.json');
    scheduleCompactLocalJsonMirror(localFile, rolesConfig);
  } catch (err) {
    console.error('Error saving roles config:', err);
  }
}

export function loadRolesConfig() {
  try {
    const parsed = dataManager.loadRolesConfigSync<RoleDefinition[]>([]);
    let sourceList: RoleDefinition[] = [];
    if (Array.isArray(parsed) && parsed.length > 0) {
      sourceList = parsed;
    } else {
      const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
      const localFile = path.join(localDir, 'roles_config.json');
      if (fs.existsSync(localFile)) {
        const raw = fs.readFileSync(localFile, 'utf8');
        const data = JSON.parse(raw);
        if (Array.isArray(data) && data.length > 0) {
          sourceList = data;
        }
      }
    }

    const mergedMap = new Map<string, RoleDefinition>();
    DEFAULT_ROLES_CONFIG.forEach((r) => mergedMap.set(r.id.toLowerCase(), { ...r }));
    sourceList.forEach((r) => {
      if (r && r.id) {
        const cleanId = r.id.toLowerCase();
        const existingDefault = mergedMap.get(cleanId);
        if (existingDefault && existingDefault.isSystem) {
          mergedMap.set(cleanId, {
            ...existingDefault,
            ...r,
            id: cleanId,
            isSystem: true
          });
        } else {
          mergedMap.set(cleanId, {
            ...r,
            id: cleanId,
            level: typeof r.level === 'number' ? r.level : parseInt(String(r.level)) || 20
          });
        }
      }
    });

    rolesConfig = Array.from(mergedMap.values()).sort((a, b) => b.level - a.level);
  } catch (err) {
    console.error('Error loading roles config:', err);
  }
}

function canPerformModeration(
  actor: ConnectedUser,
  target: { id?: string; username: string; role: string } | undefined,
  action: string
): { allowed: boolean; reason?: string } {
  if (isSupremeHassan(actor)) {
    return { allowed: true };
  }
  const actorLevel = getRoleLevel(actor.role);

  // 1. Self-penalty & Strict Numeric Hierarchy checks (الأعلى رقماً يتحكم في كل من تحته حتى لو كان admin)
  if (target) {
    if (target.id && target.id === actor.id && (action === 'kick' || action === 'kickFromRoom' || action === 'ban' || action === 'mute' || action === 'muteVoice' || action === 'deleteAvatar' || action === 'jailUser' || action === 'deleteAccount')) {
      return { allowed: false, reason: 'لا يمكنك تطبيق العقوبات على نفسك.' };
    }
    if (target.username.toLowerCase() === actor.username.toLowerCase() && (action === 'kick' || action === 'kickFromRoom' || action === 'ban' || action === 'jailUser' || action === 'deleteAccount')) {
      return { allowed: false, reason: 'لا يمكنك تطبيق هذا الإجراء على حسابك الشخصي.' };
    }

    const targetLevel = getRoleLevel(target.role);
    const isSelfTarget = target.username.toLowerCase() === actor.username.toLowerCase();

    // Rule: Strict hierarchy protection (لا يمكن التحكم أو تطبيق إجراء على رتبة مساوية أو أعلى منك)
    if (targetLevel >= actorLevel && !(action === 'toggleRoyalEntry' && isSelfTarget && hasPermission(actor.role, 'canManageRoyalEntry'))) {
      return {
        allowed: false,
        reason: `لا تملك صلاحية التحكم برتبة مساوية أو أعلى منك (رقم رتبتك: ${actorLevel}، ورقم رتبة المستهدف: ${targetLevel}). يستطيع العضو فقط التحكم بمن هم أقل منه رقماً.`
      };
    }
  }

  // 2. Action-specific permission mapping (Granular permissions system)
  const actionPermissionMap: Record<string, string> = {
    ban: 'canBan',
    tempBan: 'canTempBan',
    unban: 'canUnban',
    kick: 'canKick',
    kickFromRoom: 'canKick',
    mute: 'canMute',
    unmute: 'canMute',
    unmuteText: 'canMute',
    getMutedList: 'canMute',
    muteVoice: 'canMuteVoice',
    unmuteVoice: 'canMuteVoice',
    pullMic: 'canPullMic',
    warn: 'canWarn',
    jailUser: 'canJail',
    unjailUser: 'canUnjail',
    deleteAvatar: 'canDeleteAvatar',
    updateAvatar: 'canEditMemberProfile',
    updateQuote: 'canEditMemberProfile',
    updateUsername: 'canEditMemberProfile',
    updateDisplayName: 'canEditMemberProfile',
    toggleRoyalEntry: 'canManageRoyalEntry',
    updateLikes: 'canEditLikes',
    updatePoints: 'canEditPoints',
    updateRole: 'canChangeRoles',
    updatePassword: 'canChangeMemberPassword',
    moveRoom: 'canMoveUsers',
    pullAllUsers: 'canMoveUsers',
    lockRoomChat: 'canLockRoom',
    setSlowMode: 'canSetSlowMode',
    lockRoomVoice: 'canLockVoice',
    toggleDeletedNotice: 'canChangeRoomSettings',
    setRoomPassword: 'canChangeRoomSettings',
    createRoom: 'canChangeRoomSettings',
    editRoom: 'canChangeRoomSettings',
    deleteRoom: 'canChangeRoomSettings',
    globalClearChat: 'canClearRoomChat',
    globalBroadcast: 'canBroadcast',
    adminSiren: 'canBroadcast',
    deleteAccount: 'canDeleteAccounts',
    revealNicks: 'canRevealNicks',
    resetName: 'canEditMemberProfile',
    assignHonorBadge: 'canAssignBadge',
    broadcastMessage: 'canBroadcast'
  };

  const requiredPerm = actionPermissionMap[action];
  if (!requiredPerm) {
    return { allowed: false, reason: 'عفواً، هذا الإجراء غير متاح أو لا تملك صلاحية تنفيذه.' };
  }
  const hasAccess =
    action === 'tempBan'
      ? hasPermission(actor.role, 'canTempBan') || hasPermission(actor.role, 'canBan')
      : action === 'createRoom'
        ? hasPermission(actor.role, 'canChangeRoomSettings') ||
          hasPermission(actor.role, 'canManageRooms') ||
          hasPermission(actor.role, 'canCreateRooms')
        : action === 'editRoom' || action === 'deleteRoom'
          ? hasPermission(actor.role, 'canChangeRoomSettings') || hasPermission(actor.role, 'canManageRooms')
          : hasPermission(actor.role, requiredPerm);
  if (!hasAccess) {
    return {
      allowed: false,
      reason: `عفواً، رتبتك لا تملك الصلاحية المطلوبة (${requiredPerm}) لتنفيذ هذا الإجراء.`
    };
  }

  return { allowed: true };
}

// Banned record structure
export interface BannedRecord {
  username: string;
  ip?: string;
  ips?: string[];
  deviceFingerprint?: string;
  deviceFingerprints?: string[];
  reason: string;
  bannedBy: string;
  timestamp: number;
  expiresAt?: number;
  banDurationMinutes?: number;
  banType?: 'auto_filter' | 'manual';
  ipExpiresAt?: number;
  sharedIpWarning?: boolean;
  sharedAccountsCount?: number;
}

// Country flag to ISO alpha-2 mapping for geo-restriction checks
const flagToCodeMap: Record<string, string> = {
  '🇸🇦': 'SA', '🇪🇬': 'EG', '🇾🇪': 'YE', '🇮🇶': 'IQ', '🇸🇾': 'SY',
  '🇩🇿': 'DZ', '🇲🇦': 'MA', '🇦🇪': 'AE', '🇰🇼': 'KW', '🇯🇴': 'JO',
  '🇴🇲': 'OM', '🇶🇦': 'QA', '🇧🇭': 'BH', '🇹🇳': 'TN', '🇱🇾': 'LY',
  '🇸🇩': 'SD', '🇱🇧': 'LB', '🇵🇸': 'PS', '🇹🇷': 'TR', '🇬🇧': 'GB',
  '🇺🇸': 'US', '🇩🇪': 'DE', '🇫🇷': 'FR', '🇨🇦': 'CA'
};

// Filter violations entry and IP tracking map for automated IP bans
interface FilterViolationEntry {
  timestamp: number;
  word: string;
  username: string;
}
const ipFilterViolationsMap = new Map<string, FilterViolationEntry[]>();

// Jailed record structure
export interface JailedRecord {
  username: string;
  ip?: string;
  reason: string;
  jailedBy: string;
  timestamp: number;
}

// Muted record structure (persistent device/IP/account mute)
export interface MutedRecord {
  username: string;
  ip?: string;
  ips?: string[];
  deviceFingerprint?: string;
  deviceFingerprints?: string[];
  muteText: boolean;
  muteVoice: boolean;
  reason: string;
  mutedBy: string;
  timestamp: number;
}

// Banned usernames, IPs, device fingerprints and structured records
const bannedUsers = new Set<string>();
const bannedIps = new Set<string>();
const bannedDeviceFingerprints = new Set<string>();
const bannedRecords: Map<string, BannedRecord> = new Map();

// Muted usernames, IPs, device fingerprints and structured records
const mutedUsers = new Set<string>();
const mutedIps = new Set<string>();
const mutedDeviceFingerprints = new Set<string>();
const mutedRecords: Map<string, MutedRecord> = new Map();

// Device fingerprint utilities imported from ./server/security/deviceFingerprint.ts and re-exported at top of server.ts

function addFingerprintToBanSet(fp?: string) {
  if (!fp) return;
  const trimmed = fp.trim();
  if (!trimmed || trimmed === 'FP-DEV-STANDARD') return;
  bannedDeviceFingerprints.add(trimmed);
  const uid = getPersistentUid(trimmed);
  if (uid) {
    bannedDeviceFingerprints.add(`UID:${uid}`);
  }
  const core = getHardwareCore(trimmed);
  if (core) {
    bannedDeviceFingerprints.add(core);
  }
  const crossHw = getCrossBrowserHwId(trimmed);
  if (crossHw) {
    bannedDeviceFingerprints.add(`HW:${crossHw}`);
  }
}

function getAllBanRecordIps(r: BannedRecord): string[] {
  const list = new Set<string>();
  const addIp = (ip?: string) => {
    if (!ip || typeof ip !== 'string') return;
    const t = ip.trim();
    const low = t.toLowerCase();
    if (
      !t ||
      low === '127.0.0.1' ||
      low === '::1' ||
      low === 'localhost' ||
      low === '0.0.0.0' ||
      low === '192.168.1.100' ||
      low === '192.168.1.1' ||
      low === 'unknown' ||
      t === 'غير مسجل' ||
      t === 'غير متوفر'
    ) {
      return;
    }
    list.add(t);
  };
  addIp(r.ip);
  if (Array.isArray(r.ips)) {
    r.ips.forEach((ip) => addIp(ip));
  }
  return Array.from(list);
}

function getAllRecordFingerprints(r: BannedRecord): string[] {
  const list = new Set<string>();
  const addFp = (fp?: string) => {
    const norm = normalizeDeviceFingerprint(fp);
    if (norm && norm !== 'FP-DEV-STANDARD') list.add(norm);
  };
  addFp(r.deviceFingerprint);
  if (Array.isArray(r.deviceFingerprints)) {
    r.deviceFingerprints.forEach((f) => addFp(f));
  }
  return Array.from(list);
}

function removeFingerprintFromBanSet(fp?: string) {
  if (!fp) return;
  const trimmed = fp.trim();
  if (!trimmed) return;
  const uid = getPersistentUid(trimmed);
  const core = getHardwareCore(trimmed);
  const crossHw = getCrossBrowserHwId(trimmed);
  const allActiveFps = Array.from(bannedRecords.values()).flatMap((r) => getAllRecordFingerprints(r));
  const activeUids = new Set(allActiveFps.map((f) => getPersistentUid(f)).filter(Boolean));
  const activeCores = new Set(allActiveFps.map((f) => getHardwareCore(f)).filter(Boolean));
  const activeCrossHws = new Set(allActiveFps.map((f) => getCrossBrowserHwId(f)).filter(Boolean));

  if (!allActiveFps.includes(trimmed)) {
    bannedDeviceFingerprints.delete(trimmed);
  }
  if (uid && !activeUids.has(uid)) {
    bannedDeviceFingerprints.delete(`UID:${uid}`);
  }
  if (core && !activeCores.has(core)) {
    bannedDeviceFingerprints.delete(core);
  }
  if (crossHw && !activeCrossHws.has(crossHw)) {
    bannedDeviceFingerprints.delete(`HW:${crossHw}`);
  }

  // Also purge any orphaned entries in bannedDeviceFingerprints belonging to the same device
  for (const entry of Array.from(bannedDeviceFingerprints)) {
    if (entry.startsWith('UID:')) {
      const eUid = entry.slice(4);
      if (uid && eUid === uid && !activeUids.has(eUid)) {
        bannedDeviceFingerprints.delete(entry);
      }
      continue;
    }
    if (entry.startsWith('HW:')) {
      const eHw = entry.slice(3);
      if (crossHw && eHw === crossHw && !activeCrossHws.has(eHw)) {
        bannedDeviceFingerprints.delete(entry);
      }
      continue;
    }
    const eUid = getPersistentUid(entry);
    const eCore = getHardwareCore(entry);
    const eHw = getCrossBrowserHwId(entry);
    const matchesTarget =
      entry === trimmed ||
      (uid && eUid === uid) ||
      (core && (entry === core || eCore === core)) ||
      (crossHw && eHw === crossHw) ||
      areFingerprintsFromSameDevice(trimmed, entry).match;
    if (!matchesTarget) continue;
    const claimedByOtherRecord = allActiveFps.some(
      (afp) =>
        afp === entry ||
        (eUid && getPersistentUid(afp) === eUid) ||
        (eCore && getHardwareCore(afp) === eCore) ||
        (eHw && getCrossBrowserHwId(afp) === eHw) ||
        areFingerprintsFromSameDevice(afp, entry).match
    );
    if (!claimedByOtherRecord) {
      bannedDeviceFingerprints.delete(entry);
    }
  }
}

function recordBanBypassAttempt(matchedRecord: BannedRecord | undefined, clientIp?: string, incomingFp?: string, usernameLower?: string) {
  const hasIp = Boolean(clientIp && isBannableIp(clientIp));
  if (hasIp) bannedIps.add(clientIp!.trim());
  const normFp = normalizeDeviceFingerprint(incomingFp);
  if (normFp && normFp !== 'FP-DEV-STANDARD') {
    addFingerprintToBanSet(normFp);
  }

  const targetRecords: BannedRecord[] = [];
  if (matchedRecord) {
    targetRecords.push(matchedRecord);
  } else {
    for (const r of bannedRecords.values()) {
      const rLow = r.username.toLowerCase();
      const rIps = getAllBanRecordIps(r);
      const rFps = getAllRecordFingerprints(r);
      if (
        (usernameLower && rLow === usernameLower) ||
        (hasIp && rIps.includes(clientIp!.trim())) ||
        (normFp && normFp !== 'FP-DEV-STANDARD' && rFps.some((rfp) => rfp === normFp || areFingerprintsFromSameDevice(normFp, rfp).match))
      ) {
        targetRecords.push(r);
      }
    }
  }

  targetRecords.forEach((rec) => {
    if (hasIp) {
      const cleanIp = clientIp!.trim();
      if (!Array.isArray(rec.ips)) {
        rec.ips = getAllBanRecordIps(rec);
      }
      if (!rec.ips.includes(cleanIp)) rec.ips.push(cleanIp);
      if (!rec.ip) rec.ip = cleanIp;
    }
    if (normFp && normFp !== 'FP-DEV-STANDARD') {
      if (!Array.isArray(rec.deviceFingerprints)) {
        rec.deviceFingerprints = getAllRecordFingerprints(rec);
      }
      if (!rec.deviceFingerprints.includes(normFp)) rec.deviceFingerprints.push(normFp);
      if (!rec.deviceFingerprint) rec.deviceFingerprint = normFp;
    }
  });
}

function collectBanTargetIdentity(primaryUsername: string, extraIp?: string) {
  const cleanName = primaryUsername.trim();
  const lowerName = cleanName.toLowerCase();
  const liveTarget = users.find((u) => u.username.toLowerCase() === lowerName);
  const regFound = getRegisteredMember(cleanName);
  const regTarget = regFound?.member;

  const allIps = new Set<string>();
  const addIp = (ip?: string) => {
    if (ip && isBannableIp(ip)) allIps.add(ip.trim());
  };
  addIp(extraIp);
  addIp(liveTarget?.ipAddress);
  addIp(regTarget?.ipAddress);
  if (Array.isArray(regTarget?.ipHistory)) {
    regTarget.ipHistory.forEach((ip) => addIp(ip));
  }
  for (const [ip, nicks] of ipToAccountsMap.entries()) {
    if (Array.from(nicks).some((n) => n.toLowerCase() === lowerName)) {
      addIp(ip);
    }
  }
  for (const sObj of activeSessions.values()) {
    if (sObj.user?.username?.toLowerCase() === lowerName) {
      addIp(sObj.user.ipAddress);
    }
  }

  const allFps = new Set<string>();
  const addFp = (fp?: unknown) => {
    const norm = normalizeDeviceFingerprint(fp);
    if (norm && norm !== 'FP-DEV-STANDARD') allFps.add(norm);
  };
  addFp(liveTarget?.deviceFingerprint);
  addFp(regTarget?.deviceFingerprint);
  if (Array.isArray(regTarget?.fingerprintHistory)) {
    regTarget.fingerprintHistory.forEach((f) => addFp(f));
  }
  allIps.forEach((ip) => {
    if (ipToFingerprintMap.has(ip)) addFp(ipToFingerprintMap.get(ip));
  });
  for (const sObj of activeSessions.values()) {
    if (sObj.user?.username?.toLowerCase() === lowerName) {
      addFp(sObj.user.deviceFingerprint);
    }
  }

  const associatedAccounts = new Set<string>([cleanName]);
  const addAccount = (acc?: string) => {
    const c = (acc || '').trim();
    if (!c || isUsernameSupremeHassan(c) || botEngine.isBotUsername(c)) return;
    associatedAccounts.add(c);
  };

  allIps.forEach((ip) => {
    ipToAccountsMap.get(ip)?.forEach((acc) => addAccount(acc));
    for (const [mName, mData] of Object.entries(registeredMembers)) {
      if (mData && (mData.ipAddress === ip || (Array.isArray(mData.ipHistory) && mData.ipHistory.includes(ip)))) {
        addAccount(mName);
      }
    }
  });

  allFps.forEach((fpItem) => {
    fingerprintToAccountsMap.get(fpItem)?.forEach((acc) => addAccount(acc));
    const uid = getPersistentUid(fpItem);
    if (uid) fingerprintToAccountsMap.get(`UID:${uid}`)?.forEach((acc) => addAccount(acc));
    const core = getHardwareCore(fpItem);
    if (core) {
      fingerprintToAccountsMap.get(core)?.forEach((acc) => addAccount(acc));
      fingerprintToAccountsMap.get(`CORE:${core}`)?.forEach((acc) => addAccount(acc));
    }
    const crossHw = getCrossBrowserHwId(fpItem);
    if (crossHw && crossHw !== 'hwerr') {
      fingerprintToAccountsMap.get(`HW:${crossHw}`)?.forEach((acc) => addAccount(acc));
    }
    const comps = parseFingerprintComponents(fpItem);
    if (comps?.webglHash && comps?.audioHash && comps.webglHash !== 'wglerr' && comps.audioHash !== 'auderr') {
      fingerprintToAccountsMap
        .get(`HARDWARE:${comps.os}_${comps.cores}_${comps.webglHash}_${comps.audioHash}`)
        ?.forEach((acc) => addAccount(acc));
    }
  });

  // Also absorb primary IPs/FPs of discovered alt accounts so everything is tracked in BannedRecord
  associatedAccounts.forEach((acc) => {
    const m = getRegisteredMember(acc)?.member;
    if (m) {
      addIp(m.ipAddress);
      if (Array.isArray(m.ipHistory)) m.ipHistory.forEach((ip) => addIp(ip));
      addFp(m.deviceFingerprint);
      if (Array.isArray(m.fingerprintHistory)) m.fingerprintHistory.forEach((f) => addFp(f));
    }
  });

  const targetIpsList = Array.from(allIps);
  const targetFingerprintsList = Array.from(allFps);
  return {
    liveTarget,
    regTarget,
    targetIp: targetIpsList[0],
    targetIpsList,
    targetFingerprint: targetFingerprintsList[0],
    targetFingerprintsList,
    associatedAccounts: Array.from(associatedAccounts)
  };
}

function liftComprehensiveBan(targetIdentifier: string): {
  removedRecordsCount: number;
  clearedAccounts: string[];
  clearedIps: string[];
  clearedFingerprintsCount: number;
} {
  const cleanId = (targetIdentifier || '').trim();
  const lowerId = cleanId.toLowerCase();
  if (!cleanId) {
    return { removedRecordsCount: 0, clearedAccounts: [], clearedIps: [], clearedFingerprintsCount: 0 };
  }

  const visitedAccounts = new Set<string>();
  const visitedIps = new Set<string>();
  const visitedFps = new Set<string>();
  const matchedRecordKeys = new Set<string>();

  const accountQueue: string[] = [];
  const ipQueue: string[] = [];
  const fpQueue: string[] = [];

  const enqueueAccount = (rawName?: string) => {
    const clean = (rawName || '').trim();
    if (!clean) return;
    const low = clean.toLowerCase();
    if (isUsernameSupremeHassan(low) || botEngine.isBotUsername(clean)) return;
    if (!visitedAccounts.has(low)) {
      visitedAccounts.add(low);
      accountQueue.push(low);
    }
    const byKey = getRegisteredMember(clean);
    if (byKey) {
      const kLow = byKey.key.toLowerCase();
      if (!visitedAccounts.has(kLow)) {
        visitedAccounts.add(kLow);
        accountQueue.push(kLow);
      }
      const origLow = byKey.member.originalUsername?.trim().toLowerCase();
      if (origLow && !visitedAccounts.has(origLow)) {
        visitedAccounts.add(origLow);
        accountQueue.push(origLow);
      }
    }
    const byOrig = getRegisteredMemberByOriginalUsername(clean);
    if (byOrig) {
      const kLow = byOrig.key.toLowerCase();
      if (!visitedAccounts.has(kLow)) {
        visitedAccounts.add(kLow);
        accountQueue.push(kLow);
      }
    }
  };

  const enqueueIp = (rawIp?: string) => {
    if (!rawIp || typeof rawIp !== 'string') return;
    const t = rawIp.trim();
    if (!isBannableIp(t)) return;
    if (!visitedIps.has(t)) {
      visitedIps.add(t);
      ipQueue.push(t);
    }
  };

  const enqueueFp = (rawFp?: unknown) => {
    const norm = normalizeDeviceFingerprint(rawFp);
    if (!norm || norm === 'FP-DEV-STANDARD') return;
    if (!visitedFps.has(norm)) {
      visitedFps.add(norm);
      fpQueue.push(norm);
    }
  };

  const enqueueRecord = (recKeyLower: string, rec: BannedRecord) => {
    matchedRecordKeys.add(recKeyLower);
    enqueueAccount(rec.username);
    getAllBanRecordIps(rec).forEach(enqueueIp);
    getAllRecordFingerprints(rec).forEach(enqueueFp);
  };

  const doesFpPairMatch = (fpA: string, fpB: string): boolean => {
    if (fpA === fpB) return true;
    const uidA = getPersistentUid(fpA);
    const uidB = getPersistentUid(fpB);
    if (uidA && uidB && uidA === uidB) return true;
    const coreA = getHardwareCore(fpA);
    const coreB = getHardwareCore(fpB);
    if (coreA && coreB && coreA === coreB) return true;
    const hwA = getCrossBrowserHwId(fpA);
    const hwB = getCrossBrowserHwId(fpB);
    if (hwA && hwB && hwA !== 'hwerr' && hwA === hwB) return true;
    return areFingerprintsFromSameDevice(fpA, fpB).match;
  };

  // Seed initial identifier (supports username, IP, or fingerprint)
  if (isBannableIp(cleanId) && (bannedIps.has(cleanId) || ipToAccountsMap.has(cleanId))) {
    enqueueIp(cleanId);
  }
  if (
    cleanId.includes('||') ||
    cleanId.startsWith('UID:') ||
    cleanId.startsWith('HW:') ||
    bannedDeviceFingerprints.has(cleanId) ||
    fingerprintToAccountsMap.has(cleanId)
  ) {
    if (cleanId.startsWith('UID:')) {
      fingerprintToAccountsMap.get(cleanId)?.forEach(enqueueAccount);
    } else if (cleanId.startsWith('HW:')) {
      fingerprintToAccountsMap.get(cleanId)?.forEach(enqueueAccount);
    } else {
      enqueueFp(cleanId);
    }
  }
  enqueueAccount(cleanId);

  for (const [k, v] of bannedRecords.entries()) {
    const vIps = getAllBanRecordIps(v);
    const vFps = getAllRecordFingerprints(v);
    if (v.username.toLowerCase() === lowerId || v.ip === cleanId || vIps.includes(cleanId) || vFps.includes(cleanId)) {
      enqueueRecord(k, v);
    }
  }

  // BFS expansion across accounts <-> IPs <-> fingerprints <-> ban records
  let safetySteps = 0;
  while ((accountQueue.length > 0 || ipQueue.length > 0 || fpQueue.length > 0) && safetySteps < 2000) {
    safetySteps++;

    while (accountQueue.length > 0) {
      const accLower = accountQueue.shift()!;
      const rec = bannedRecords.get(accLower);
      if (rec) enqueueRecord(accLower, rec);

      const reg = getRegisteredMember(accLower)?.member || getRegisteredMemberByOriginalUsername(accLower)?.member;
      if (reg) {
        enqueueIp(reg.ipAddress);
        if (Array.isArray(reg.ipHistory)) reg.ipHistory.forEach(enqueueIp);
        enqueueFp(reg.deviceFingerprint);
        if (Array.isArray(reg.fingerprintHistory)) reg.fingerprintHistory.forEach(enqueueFp);
      }

      users.forEach((u) => {
        if (u.username.toLowerCase() === accLower) {
          enqueueIp(u.ipAddress);
          enqueueFp(u.deviceFingerprint);
        }
      });
      for (const sObj of activeSessions.values()) {
        if (sObj.user?.username?.toLowerCase() === accLower) {
          enqueueIp(sObj.user.ipAddress);
          enqueueFp(sObj.user.deviceFingerprint);
        }
      }
      for (const [ip, nicks] of ipToAccountsMap.entries()) {
        if (Array.from(nicks).some((n) => n.toLowerCase() === accLower)) {
          enqueueIp(ip);
        }
      }
    }

    while (ipQueue.length > 0) {
      const ip = ipQueue.shift()!;
      ipToAccountsMap.get(ip)?.forEach(enqueueAccount);
      const mappedFp = ipToFingerprintMap.get(ip);
      if (mappedFp) enqueueFp(mappedFp);

      for (const [mName, mData] of Object.entries(registeredMembers)) {
        if (mData && (mData.ipAddress === ip || (Array.isArray(mData.ipHistory) && mData.ipHistory.includes(ip)))) {
          enqueueAccount(mName);
        }
      }
      users.forEach((u) => {
        if (u.ipAddress === ip) {
          enqueueAccount(u.username);
          enqueueFp(u.deviceFingerprint);
        }
      });
      for (const sObj of activeSessions.values()) {
        if (sObj.user?.ipAddress === ip) {
          enqueueAccount(sObj.user.username);
          enqueueFp(sObj.user.deviceFingerprint);
        }
      }
      for (const [k, r] of bannedRecords.entries()) {
        if (r.ip === ip || getAllBanRecordIps(r).includes(ip)) {
          enqueueRecord(k, r);
        }
      }
    }

    while (fpQueue.length > 0) {
      const fp = fpQueue.shift()!;
      fingerprintToAccountsMap.get(fp)?.forEach(enqueueAccount);
      const uid = getPersistentUid(fp);
      if (uid) fingerprintToAccountsMap.get(`UID:${uid}`)?.forEach(enqueueAccount);
      const core = getHardwareCore(fp);
      if (core) {
        fingerprintToAccountsMap.get(core)?.forEach(enqueueAccount);
        fingerprintToAccountsMap.get(`CORE:${core}`)?.forEach(enqueueAccount);
      }
      const crossHw = getCrossBrowserHwId(fp);
      if (crossHw && crossHw !== 'hwerr') {
        fingerprintToAccountsMap.get(`HW:${crossHw}`)?.forEach(enqueueAccount);
      }
      const comps = parseFingerprintComponents(fp);
      if (comps?.webglHash && comps?.audioHash && comps.webglHash !== 'wglerr' && comps.audioHash !== 'auderr') {
        fingerprintToAccountsMap
          .get(`HARDWARE:${comps.os}_${comps.cores}_${comps.webglHash}_${comps.audioHash}`)
          ?.forEach(enqueueAccount);
      }

      for (const [mName, mData] of Object.entries(registeredMembers)) {
        if (!mData) continue;
        const mFps = [mData.deviceFingerprint, ...(Array.isArray(mData.fingerprintHistory) ? mData.fingerprintHistory : [])].filter(Boolean) as string[];
        for (const mf of mFps) {
          if (doesFpPairMatch(fp, mf)) {
            enqueueAccount(mName);
            enqueueFp(mf);
            break;
          }
        }
      }

      users.forEach((u) => {
        if (u.deviceFingerprint && doesFpPairMatch(fp, u.deviceFingerprint)) {
          enqueueAccount(u.username);
          enqueueFp(u.deviceFingerprint);
        }
      });
      for (const sObj of activeSessions.values()) {
        if (sObj.user?.deviceFingerprint && doesFpPairMatch(fp, sObj.user.deviceFingerprint)) {
          enqueueAccount(sObj.user.username);
          enqueueFp(sObj.user.deviceFingerprint);
        }
      }
      for (const [k, r] of bannedRecords.entries()) {
        const rFps = getAllRecordFingerprints(r);
        if (rFps.some((rfp) => doesFpPairMatch(fp, rfp))) {
          enqueueRecord(k, r);
        }
      }
      for (const bfp of bannedDeviceFingerprints) {
        if (!bfp.startsWith('UID:') && !bfp.startsWith('HW:') && doesFpPairMatch(fp, bfp)) {
          enqueueFp(bfp);
        }
      }
    }
  }

  // 1. Delete all matched Ban Records
  matchedRecordKeys.forEach((k) => bannedRecords.delete(k));

  // 2. Remove all related accounts from bannedUsers (unless still covered by another unrelated record)
  visitedAccounts.forEach((accLower) => {
    if (!bannedRecords.has(accLower)) {
      bannedUsers.delete(accLower);
    }
  });
  bannedUsers.delete(lowerId);

  // 3. Remove all related IPs from bannedIps (and clear stale filter violation counters)
  const clearedIps: string[] = [];
  visitedIps.forEach((ip) => {
    const otherUsesIp = Array.from(bannedRecords.values()).some((r) => r.ip === ip || getAllBanRecordIps(r).includes(ip));
    if (!otherUsesIp) {
      bannedIps.delete(ip);
      clearedIps.push(ip);
    }
    ipFilterViolationsMap.delete(ip);
  });
  if (bannedIps.has(cleanId)) {
    const otherUsesRaw = Array.from(bannedRecords.values()).some((r) => r.ip === cleanId || getAllBanRecordIps(r).includes(cleanId));
    if (!otherUsesRaw) {
      bannedIps.delete(cleanId);
      if (!clearedIps.includes(cleanId)) clearedIps.push(cleanId);
    }
  }

  // 4. Remove all related fingerprints from bannedDeviceFingerprints
  visitedFps.forEach((fpItem) => {
    removeFingerprintFromBanSet(fpItem);
  });
  if (cleanId.startsWith('UID:') || cleanId.startsWith('HW:') || cleanId.includes('||')) {
    bannedDeviceFingerprints.delete(cleanId);
    removeFingerprintFromBanSet(cleanId);
  }

  return {
    removedRecordsCount: matchedRecordKeys.size,
    clearedAccounts: Array.from(visitedAccounts),
    clearedIps,
    clearedFingerprintsCount: visitedFps.size
  };
}

// Helper to clean expired temporary bans
function cleanExpiredBans(): boolean {
  const now = Date.now();
  let changed = false;
  const expiredUsernames = new Set<string>();
  for (const [key, record] of Array.from(bannedRecords.entries())) {
    if (record.ipExpiresAt && record.ipExpiresAt > 0 && record.ipExpiresAt <= now) {
      const expiredIps = getAllBanRecordIps(record);
      if (expiredIps.length > 0 || record.ip) {
        record.ip = undefined;
        record.ips = [];
        record.ipExpiresAt = undefined;
        expiredIps.forEach((ip) => {
          const stillUsed = Array.from(bannedRecords.values()).some(
            (r) =>
              (!r.ipExpiresAt || r.ipExpiresAt > now) &&
              (r.ip === ip || getAllBanRecordIps(r).includes(ip))
          );
          if (!stillUsed) {
            bannedIps.delete(ip);
          }
        });
        changed = true;
        logMonitorEvent('ban', `انتهت صلاحية حظر IP المشترك (CGNAT 24h) للعضو [${record.username}] مع بقاء حظر بصمة الجهاز والاسم سارياً.`, 'النظام الأمني');
      } else {
        record.ipExpiresAt = undefined;
      }
    }
    if (record.expiresAt && record.expiresAt > 0 && record.expiresAt <= now) {
      expiredUsernames.add(record.username);
      bannedRecords.delete(key);
      bannedUsers.delete(record.username.toLowerCase());
      const recIps = getAllBanRecordIps(record);
      recIps.forEach((ip) => {
        const otherUsesIp = Array.from(bannedRecords.values()).some((r) => r.ip === ip || getAllBanRecordIps(r).includes(ip));
        if (!otherUsesIp) {
          bannedIps.delete(ip);
        }
        ipToAccountsMap.get(ip)?.forEach((acc) => {
          if (!bannedRecords.has(acc.toLowerCase())) {
            bannedUsers.delete(acc.toLowerCase());
            expiredUsernames.add(acc);
          }
        });
      });
      getAllRecordFingerprints(record).forEach((fpItem) => {
        removeFingerprintFromBanSet(fpItem);
        fingerprintToAccountsMap.get(fpItem)?.forEach((acc) => {
          if (!bannedRecords.has(acc.toLowerCase())) {
            bannedUsers.delete(acc.toLowerCase());
            expiredUsernames.add(acc);
          }
        });
        const uid = getPersistentUid(fpItem);
        if (uid) {
          fingerprintToAccountsMap.get(`UID:${uid}`)?.forEach((acc) => {
            if (!bannedRecords.has(acc.toLowerCase())) {
              bannedUsers.delete(acc.toLowerCase());
              expiredUsernames.add(acc);
            }
          });
        }
        const core = getHardwareCore(fpItem);
        if (core) {
          fingerprintToAccountsMap.get(core)?.forEach((acc) => {
            if (!bannedRecords.has(acc.toLowerCase())) {
              bannedUsers.delete(acc.toLowerCase());
              expiredUsernames.add(acc);
            }
          });
        }
      });
      changed = true;
      logMonitorEvent('ban', `انتهت مدة الحظر المؤقت تلقائياً للمستخدم [${record.username}] (${record.ip || 'بدون IP'})`, 'النظام الأمني');
    }
  }
  if (changed) {
    saveBans();
    emitToAuthorizedStaff('bannedListUpdated', Array.from(bannedRecords.values()), 'canUnban');
    expiredUsernames.forEach((uname) => {
      if (getRegisteredMember(uname)) {
        emitRegisteredMemberDelta('upsert', uname);
      }
    });
  }
  return changed;
}

// Jailed usernames, IPs and structured records
const jailedUsernames = new Set<string>();
const jailedIps = new Set<string>();
const jailedRecords: Map<string, JailedRecord> = new Map();

// Save / Load Bans via Data Layer
function saveBans(opts: { skipClusterSync?: boolean } = {}) {
  try {
    const data = {
      records: Array.from(bannedRecords.values()),
      ips: Array.from(bannedIps),
      deviceFingerprints: Array.from(bannedDeviceFingerprints)
    };
    dataManager.saveBans(data);
    if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
      syncModerationSnapshotToCluster();
    }
  } catch (err) {
    console.error('Error saving bans:', err);
  }
}

function loadBans() {
  try {
    const seed = {
      records: [
        {
          username: 'spammer_bot',
          ip: '192.168.1.105',
          reason: 'إرسال روابط دعائية مخالفة وإزعاج الأعضاء',
          bannedBy: 'admin',
          timestamp: Date.now() - 3600000
        },
        {
          username: 'bad_user_99',
          ip: '10.0.0.44',
          reason: 'تلفظ بكلمات خادشة للحياء والآداب العامة',
          bannedBy: 'Sajan',
          timestamp: Date.now() - 7200000
        }
      ],
      ips: ['192.168.1.105', '10.0.0.44'],
      deviceFingerprints: []
    };
    const parsed = dataManager.loadBansSync(seed);
    if (parsed && typeof parsed === 'object') {
      bannedRecords.clear();
      bannedUsers.clear();
      bannedIps.clear();
      bannedDeviceFingerprints.clear();
    }
    if (parsed && Array.isArray(parsed.records)) {
      const nowLoad = Date.now();
      parsed.records.forEach((r: BannedRecord) => {
        bannedRecords.set(r.username.toLowerCase(), r);
        bannedUsers.add(r.username.toLowerCase());
        if (!r.ipExpiresAt || r.ipExpiresAt > nowLoad) {
          getAllBanRecordIps(r).forEach((ip) => bannedIps.add(ip));
        }
        getAllRecordFingerprints(r).forEach((fp) => addFingerprintToBanSet(fp));
      });
    }
    if (parsed && Array.isArray(parsed.ips)) {
      const nowLoad = Date.now();
      const activeIpsFromRecords = new Set<string>();
      for (const r of bannedRecords.values()) {
        if (!r.ipExpiresAt || r.ipExpiresAt > nowLoad) {
          getAllBanRecordIps(r).forEach((ip) => activeIpsFromRecords.add(ip));
        }
      }
      parsed.ips.forEach((ip: string) => {
        const hasExpiredOnly = Array.from(bannedRecords.values()).some(
          (r) => r.ipExpiresAt && r.ipExpiresAt <= nowLoad && (r.ip === ip || getAllBanRecordIps(r).includes(ip))
        );
        if (!hasExpiredOnly || activeIpsFromRecords.has(ip)) {
          bannedIps.add(ip);
        }
      });
    }
    if (parsed && Array.isArray(parsed.deviceFingerprints)) {
      parsed.deviceFingerprints.forEach((fp: string) => addFingerprintToBanSet(fp));
    }
  } catch (err) {
    console.error('Error loading bans:', err);
  }
}
loadBans();

// Save / Load Jailed via Data Layer
function saveJailed(opts: { skipClusterSync?: boolean } = {}) {
  try {
    const data = {
      records: Array.from(jailedRecords.values()),
      ips: Array.from(jailedIps)
    };
    dataManager.saveJailed(data);
    if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
      syncModerationSnapshotToCluster();
    }
  } catch (err) {
    console.error('Error saving jailed records:', err);
  }
}

function loadJailed() {
  try {
    const parsed = dataManager.loadJailedSync<{ records: JailedRecord[]; ips: string[] }>({ records: [], ips: [] });
    if (parsed && Array.isArray(parsed.records)) {
      parsed.records.forEach((r: JailedRecord) => {
        jailedRecords.set(r.username.toLowerCase(), r);
        jailedUsernames.add(r.username.toLowerCase());
        if (r.ip) jailedIps.add(r.ip);
      });
    }
    if (parsed && Array.isArray(parsed.ips)) {
      parsed.ips.forEach((ip: string) => jailedIps.add(ip));
    }
  } catch (err) {
    console.error('Error loading jailed records:', err);
  }
}
loadJailed();

function getAllMuteRecordFingerprints(r: MutedRecord): string[] {
  const list = new Set<string>();
  if (r.deviceFingerprint) list.add(r.deviceFingerprint);
  if (Array.isArray(r.deviceFingerprints)) {
    r.deviceFingerprints.forEach((f) => {
      if (f) list.add(f);
    });
  }
  return Array.from(list);
}

function getAllMuteRecordIps(r: MutedRecord): string[] {
  const list = new Set<string>();
  if (r.ip && isBannableIp(r.ip)) list.add(r.ip);
  if (Array.isArray(r.ips)) {
    r.ips.forEach((ip) => {
      if (ip && isBannableIp(ip)) list.add(ip);
    });
  }
  return Array.from(list);
}

function addFingerprintToMuteSet(fp?: string) {
  if (!fp) return;
  const trimmed = fp.trim();
  if (!trimmed || trimmed === 'FP-DEV-STANDARD') return;
  mutedDeviceFingerprints.add(trimmed);
  const uid = getPersistentUid(trimmed);
  if (uid) {
    mutedDeviceFingerprints.add(`UID:${uid}`);
  }
  const core = getHardwareCore(trimmed);
  if (core) {
    mutedDeviceFingerprints.add(core);
  }
  const crossHw = getCrossBrowserHwId(trimmed);
  if (crossHw) {
    mutedDeviceFingerprints.add(`HW:${crossHw}`);
  }
}

function removeFingerprintFromMuteSet(fp?: string) {
  if (!fp) return;
  const trimmed = fp.trim();
  if (!trimmed) return;
  const uid = getPersistentUid(trimmed);
  const core = getHardwareCore(trimmed);
  const crossHw = getCrossBrowserHwId(trimmed);
  const allActiveFps = Array.from(mutedRecords.values()).flatMap((r) => getAllMuteRecordFingerprints(r));
  if (!allActiveFps.includes(trimmed)) {
    mutedDeviceFingerprints.delete(trimmed);
  }
  if (uid && !allActiveFps.some((f) => getPersistentUid(f) === uid)) {
    mutedDeviceFingerprints.delete(`UID:${uid}`);
  }
  if (core && !allActiveFps.some((f) => getHardwareCore(f) === core)) {
    mutedDeviceFingerprints.delete(core);
  }
  if (crossHw && !allActiveFps.some((f) => getCrossBrowserHwId(f) === crossHw)) {
    mutedDeviceFingerprints.delete(`HW:${crossHw}`);
  }
}

function saveMutes(opts: { skipClusterSync?: boolean } = {}) {
  try {
    const data = {
      records: Array.from(mutedRecords.values()),
      ips: Array.from(mutedIps),
      deviceFingerprints: Array.from(mutedDeviceFingerprints)
    };
    dataManager.saveMuted(data);
    if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
      syncModerationSnapshotToCluster();
    }
  } catch (err) {
    console.error('Error saving muted records:', err);
  }
}

function loadMutes() {
  try {
    mutedRecords.clear();
    mutedUsers.clear();
    mutedIps.clear();
    mutedDeviceFingerprints.clear();
    const parsed = dataManager.loadMutedSync<{ records: MutedRecord[]; ips: string[]; deviceFingerprints?: string[] }>({
      records: [],
      ips: [],
      deviceFingerprints: []
    });
    if (parsed && Array.isArray(parsed.records)) {
      parsed.records.forEach((r: MutedRecord) => {
        if (!r || !r.username) return;
        const normalized: MutedRecord = {
          ...r,
          muteText: Boolean(r.muteText),
          muteVoice: Boolean(r.muteVoice)
        };
        if (!normalized.muteText && !normalized.muteVoice) return;
        mutedRecords.set(normalized.username.toLowerCase(), normalized);
        mutedUsers.add(normalized.username.toLowerCase());
        getAllMuteRecordIps(normalized).forEach((ip) => mutedIps.add(ip));
        getAllMuteRecordFingerprints(normalized).forEach((fp) => addFingerprintToMuteSet(fp));
      });
    }
    if (parsed && Array.isArray(parsed.ips)) {
      parsed.ips.forEach((ip: string) => {
        if (isBannableIp(ip)) mutedIps.add(ip);
      });
    }
    if (parsed && Array.isArray(parsed.deviceFingerprints)) {
      parsed.deviceFingerprints.forEach((fp: string) => addFingerprintToMuteSet(fp));
    }
  } catch (err) {
    console.error('Error loading muted records:', err);
  }
}
loadMutes();

export interface ActiveMuteMatchResult {
  isMuted: boolean;
  muteText: boolean;
  muteVoice: boolean;
  matchedRecord?: MutedRecord;
}

function findActiveMuteMatch(username?: string, clientIp?: string, rawFp?: unknown): ActiveMuteMatchResult {
  const cleanName = (username || '').trim();
  const lowerName = cleanName.toLowerCase();
  if (lowerName) {
    if (isSupremeHassan(lowerName) || botEngine.isBotUsername(cleanName)) {
      return { isMuted: false, muteText: false, muteVoice: false };
    }
    const reg = getRegisteredMember(cleanName)?.member;
    if (reg && isSupremeHassan(reg.role)) {
      return { isMuted: false, muteText: false, muteVoice: false };
    }
  }

  const incomingFp = normalizeDeviceFingerprint(rawFp);
  const incomingUid = getPersistentUid(incomingFp);
  const incomingCore = getHardwareCore(incomingFp);
  const incomingCrossHw = getCrossBrowserHwId(incomingFp);
  const coreAccounts = incomingCore ? fingerprintToAccountsMap.get(incomingCore) : undefined;
  const isCoreSharedWithInnocent = coreAccounts
    ? Array.from(coreAccounts).some((acc) => !mutedUsers.has(acc.toLowerCase()))
    : false;
  const crossHwAccounts = incomingCrossHw ? fingerprintToAccountsMap.get(`HW:${incomingCrossHw}`) : undefined;
  const isCrossHwSharedWithInnocent = crossHwAccounts
    ? Array.from(crossHwAccounts).some((acc) => !mutedUsers.has(acc.toLowerCase()))
    : false;
  const hasBannableIp = Boolean(clientIp && isBannableIp(clientIp));

  const matchedRecordsList: MutedRecord[] = [];
  for (const r of mutedRecords.values()) {
    const recIps = getAllMuteRecordIps(r);
    const nameHit = Boolean(lowerName && r.username.toLowerCase() === lowerName);
    const ipHit = Boolean(hasBannableIp && ((r.ip && isBannableIp(r.ip) && r.ip === clientIp) || recIps.includes(clientIp!)));
    let fpHit = false;
    if (incomingFp) {
      const recFps = getAllMuteRecordFingerprints(r);
      fpHit = recFps.some(
        (rfp) =>
          rfp === incomingFp ||
          (incomingUid && getPersistentUid(rfp) === incomingUid) ||
          (!isCoreSharedWithInnocent && incomingCore && getHardwareCore(rfp) === incomingCore) ||
          (!isCrossHwSharedWithInnocent && incomingCrossHw && getCrossBrowserHwId(rfp) === incomingCrossHw) ||
          areFingerprintsFromSameDevice(incomingFp, rfp).match
      );
    }
    if (nameHit || ipHit || fpHit) {
      matchedRecordsList.push(r);
    }
  }

  let muteText = matchedRecordsList.some((r) => r.muteText);
  let muteVoice = matchedRecordsList.some((r) => r.muteVoice);
  let primaryMatch: MutedRecord | undefined = matchedRecordsList[0];

  const isNameMuted = Boolean(lowerName && mutedUsers.has(lowerName));
  const isIpMuted = Boolean(hasBannableIp && mutedIps.has(clientIp!));
  const accountsForIp = hasBannableIp ? ipToAccountsMap.get(clientIp!) : undefined;
  const isIpAssociatedWithMuted = accountsForIp
    ? Array.from(accountsForIp).some((acc) => mutedUsers.has(acc.toLowerCase()))
    : false;
  const isFpMuted = Boolean(
    (incomingFp && mutedDeviceFingerprints.has(incomingFp)) ||
      (incomingUid && mutedDeviceFingerprints.has(`UID:${incomingUid}`)) ||
      (!isCoreSharedWithInnocent && incomingCore && mutedDeviceFingerprints.has(incomingCore)) ||
      (!isCrossHwSharedWithInnocent && incomingCrossHw && mutedDeviceFingerprints.has(`HW:${incomingCrossHw}`))
  );
  const accountsForFp =
    (incomingFp ? fingerprintToAccountsMap.get(incomingFp) : undefined) ||
    (!isCoreSharedWithInnocent && incomingCore ? fingerprintToAccountsMap.get(incomingCore) : undefined);
  const isFpAssociatedWithMuted = accountsForFp
    ? Array.from(accountsForFp).some((acc) => mutedUsers.has(acc.toLowerCase()))
    : false;

  if (matchedRecordsList.length === 0 && (isNameMuted || isIpMuted || isIpAssociatedWithMuted || isFpMuted || isFpAssociatedWithMuted)) {
    const associatedAccounts = new Set<string>();
    if (lowerName) associatedAccounts.add(lowerName);
    accountsForIp?.forEach((a) => associatedAccounts.add(a.toLowerCase()));
    accountsForFp?.forEach((a) => associatedAccounts.add(a.toLowerCase()));
    for (const acc of associatedAccounts) {
      const rec = mutedRecords.get(acc);
      if (rec) {
        matchedRecordsList.push(rec);
        if (rec.muteText) muteText = true;
        if (rec.muteVoice) muteVoice = true;
      }
    }
    primaryMatch = matchedRecordsList[0];
    if (!primaryMatch) {
      muteText = true;
      muteVoice = true;
    }
  }

  return {
    isMuted: Boolean(muteText || muteVoice),
    muteText,
    muteVoice,
    matchedRecord: primaryMatch
  };
}

function syncMuteRecordOnReentry(username: string, clientIp: string, incomingFp: string, match: ActiveMuteMatchResult) {
  if (!match.isMuted) return;
  const clean = username.trim();
  const lower = clean.toLowerCase();
  if (!lower || isSupremeHassan(lower) || botEngine.isBotUsername(clean)) return;

  let changed = false;
  if (!mutedUsers.has(lower)) {
    mutedUsers.add(lower);
    changed = true;
  }
  if (isBannableIp(clientIp) && !mutedIps.has(clientIp)) {
    mutedIps.add(clientIp);
    changed = true;
  }
  if (incomingFp && incomingFp !== 'FP-DEV-STANDARD' && !mutedDeviceFingerprints.has(incomingFp)) {
    addFingerprintToMuteSet(incomingFp);
    changed = true;
  }

  const rec = match.matchedRecord;
  if (rec) {
    if (isBannableIp(clientIp)) {
      if (!rec.ip) rec.ip = clientIp;
      if (!Array.isArray(rec.ips)) rec.ips = rec.ip && isBannableIp(rec.ip) ? [rec.ip] : [];
      if (!rec.ips.includes(clientIp)) {
        rec.ips.push(clientIp);
        changed = true;
      }
    }
    if (incomingFp && incomingFp !== 'FP-DEV-STANDARD') {
      if (!rec.deviceFingerprint) rec.deviceFingerprint = incomingFp;
      if (!Array.isArray(rec.deviceFingerprints)) {
        rec.deviceFingerprints = rec.deviceFingerprint ? [rec.deviceFingerprint] : [];
      }
      if (!rec.deviceFingerprints.includes(incomingFp)) {
        rec.deviceFingerprints.push(incomingFp);
        changed = true;
      }
    }
    if (rec.username.toLowerCase() !== lower) {
      logMonitorEvent(
        'mute',
        `🔇 رصد وتطبيق الإسكات المستمر تلقائياً على [${clean}] (يطابق بصمة/IP العضو المسكت [${rec.username}] - IP: ${clientIp})`,
        'النظام الأمني',
        clean
      );
    }
  }
  if (changed) {
    saveMutes();
  }
}

function applyPersistentMute(
  targetUsernameInput: string,
  options: { muteText: boolean; muteVoice: boolean; reason?: string; actorName: string }
): { ok: boolean; error?: string; record?: MutedRecord } {
  const cleanInput = targetUsernameInput.trim();
  if (!cleanInput) return { ok: false, error: 'لم يتم تحديد اسم العضو.' };

  const liveTarget = users.find((u) => u.username.toLowerCase() === cleanInput.toLowerCase());
  const regResult = getRegisteredMember(cleanInput);
  const regTarget = regResult?.member;
  const uName = regResult?.key || liveTarget?.username || cleanInput;
  const lowerUName = uName.toLowerCase();

  if (
    isSupremeHassan(lowerUName) ||
    (liveTarget && isSupremeHassan(liveTarget)) ||
    (regTarget && isSupremeHassan(regTarget.role))
  ) {
    return { ok: false, error: 'لا يمكن إسكات الإدارة العليا.' };
  }
  if (liveTarget?.isBot || botEngine.isBotUsername(uName)) {
    return { ok: false, error: 'لا يمكن تطبيق الإسكات الدائم على البوتات.' };
  }

  const allTargetIps = new Set<string>();
  const addIpIfValid = (ip?: string) => {
    if (ip && isBannableIp(ip)) allTargetIps.add(ip.trim());
  };
  addIpIfValid(liveTarget?.ipAddress);
  addIpIfValid(regTarget?.ipAddress);
  if (Array.isArray(regTarget?.ipHistory)) {
    regTarget.ipHistory.forEach((ip) => addIpIfValid(ip));
  }
  for (const [ip, nicks] of ipToAccountsMap.entries()) {
    if (Array.from(nicks).some((n) => n.toLowerCase() === lowerUName)) {
      addIpIfValid(ip);
    }
  }
  for (const sObj of activeSessions.values()) {
    if (sObj.user?.username?.toLowerCase() === lowerUName) {
      addIpIfValid(sObj.user.ipAddress);
    }
  }

  const existingRecord = mutedRecords.get(lowerUName);
  if (existingRecord) {
    getAllMuteRecordIps(existingRecord).forEach((ip) => allTargetIps.add(ip));
  }
  const targetIpsList = Array.from(allTargetIps);
  const primaryIp = targetIpsList[0];

  const allTargetFps = new Set<string>();
  const addFpIfValid = (fp?: unknown) => {
    const norm = normalizeDeviceFingerprint(fp);
    if (norm && norm !== 'FP-DEV-STANDARD') allTargetFps.add(norm);
  };
  addFpIfValid(liveTarget?.deviceFingerprint);
  addFpIfValid(regTarget?.deviceFingerprint);
  if (Array.isArray(regTarget?.fingerprintHistory)) {
    regTarget.fingerprintHistory.forEach((f) => addFpIfValid(f));
  }
  targetIpsList.forEach((ip) => {
    if (ipToFingerprintMap.has(ip)) addFpIfValid(ipToFingerprintMap.get(ip));
  });
  for (const sObj of activeSessions.values()) {
    if (sObj.user?.username?.toLowerCase() === lowerUName) {
      addFpIfValid(sObj.user.deviceFingerprint);
    }
  }
  if (existingRecord) {
    getAllMuteRecordFingerprints(existingRecord).forEach((f) => addFpIfValid(f));
  }
  const targetFingerprintsList = Array.from(allTargetFps);
  const primaryFingerprint = targetFingerprintsList[0];

  const canMuteAccount = (acc: string) => {
    const cleanAcc = acc.trim();
    const low = cleanAcc.toLowerCase();
    if (!low || isSupremeHassan(low) || botEngine.isBotUsername(cleanAcc)) return false;
    const r = getRegisteredMember(cleanAcc)?.member;
    if (r && isSupremeHassan(r.role)) return false;
    return true;
  };

  const affectedMuteAccounts = new Set<string>();
  const addMutedAcc = (acc: string) => {
    const low = acc.trim().toLowerCase();
    if (!low) return;
    mutedUsers.add(low);
    affectedMuteAccounts.add(low);
  };
  if (canMuteAccount(uName)) addMutedAcc(uName);
  targetIpsList.forEach((ip) => mutedIps.add(ip));
  targetFingerprintsList.forEach((fpItem) => {
    addFingerprintToMuteSet(fpItem);
    const accs = fingerprintToAccountsMap.get(fpItem);
    if (accs) accs.forEach((acc) => { if (canMuteAccount(acc)) addMutedAcc(acc); });
    const uid = getPersistentUid(fpItem);
    const uidAccs = uid ? fingerprintToAccountsMap.get(`UID:${uid}`) : undefined;
    if (uidAccs) uidAccs.forEach((acc) => { if (canMuteAccount(acc)) addMutedAcc(acc); });
    const c = getHardwareCore(fpItem);
    const cAccs = c ? fingerprintToAccountsMap.get(c) : undefined;
    if (cAccs) cAccs.forEach((acc) => { if (canMuteAccount(acc)) addMutedAcc(acc); });
  });
  targetIpsList.forEach((ip) => {
    if (ipToAccountsMap.has(ip)) {
      ipToAccountsMap.get(ip)!.forEach((acc) => {
        if (canMuteAccount(acc)) addMutedAcc(acc);
      });
    }
  });

  const record: MutedRecord = {
    username: uName,
    ip: primaryIp,
    ips: targetIpsList,
    deviceFingerprint: primaryFingerprint,
    deviceFingerprints: targetFingerprintsList,
    muteText: Boolean(existingRecord?.muteText || options.muteText),
    muteVoice: Boolean(existingRecord?.muteVoice || options.muteVoice),
    reason: (options.reason || existingRecord?.reason || 'إسكات إداري دائم').trim(),
    mutedBy: options.actorName,
    timestamp: Date.now()
  };
  mutedRecords.set(lowerUName, record);
  saveMutes();

  const matchesTargetIdentity = (u?: ConnectedUser): boolean => {
    if (!u || u.isBot || isSupremeHassan(u) || botEngine.isBotUsername(u.username)) return false;
    if (u.username.toLowerCase() === lowerUName || mutedUsers.has(u.username.toLowerCase())) return true;
    if (u.ipAddress && isBannableIp(u.ipAddress) && targetIpsList.includes(u.ipAddress)) return true;
    const uFp = normalizeDeviceFingerprint(u.deviceFingerprint);
    if (uFp && targetFingerprintsList.length > 0) {
      const uUid = getPersistentUid(uFp);
      const uCore = getHardwareCore(uFp);
      return targetFingerprintsList.some(
        (tfp) =>
          tfp === uFp ||
          (uUid && getPersistentUid(tfp) === uUid) ||
          (uCore && getHardwareCore(tfp) === uCore) ||
          areFingerprintsFromSameDevice(uFp, tfp).match
      );
    }
    return false;
  };

  for (const sObj of activeSessions.values()) {
    if (matchesTargetIdentity(sObj.user)) {
      sObj.user.isTextMuted = Boolean(sObj.user.isJailed || record.muteText);
      sObj.user.isVoiceMutedByAdmin = Boolean(sObj.user.isJailed || record.muteVoice);
      sObj.user.isMuted = Boolean(sObj.user.isTextMuted || sObj.user.isVoiceMutedByAdmin);
      if (sObj.user.isMuted) {
        sObj.user.isSpeaking = false;
        sObj.user.isSharingMusic = false;
      }
    }
  }
  persistActiveSessions();

  users.forEach((u) => {
    if (matchesTargetIdentity(u)) {
      u.isTextMuted = Boolean(u.isJailed || record.muteText);
      u.isVoiceMutedByAdmin = Boolean(u.isJailed || record.muteVoice);
      u.isMuted = Boolean(u.isTextMuted || u.isVoiceMutedByAdmin);
      if (u.isMuted) {
        u.isSpeaking = false;
        u.isSharingMusic = false;
      }
      affectedMuteAccounts.add(u.username.toLowerCase());
      io.to(u.id).emit('forceVoiceMuteState', {
        muted: Boolean(u.isVoiceMutedByAdmin || u.isTextMuted),
        textMuted: u.isTextMuted,
        voiceMuted: u.isVoiceMutedByAdmin,
        by: options.actorName
      });
      if (u.micSlot !== null || u.isVoice) {
        broadcastRoomMicSlots(u.room);
        io.to(u.room).emit('userVoiceStateChanged', {
          userId: u.id,
          isMuted: u.isMuted,
          isSpeaking: u.isSpeaking
        });
      }
      if (u.room && u.room !== 'خارج الغرف') {
        emitRoomPresenceDelta(u.room, 'update', u);
      }
      emitPresenceDelta('update', u);
    }
  });

  emitToAuthorizedStaff('mutedListUpdated', Array.from(mutedRecords.values()), 'canMute');
  affectedMuteAccounts.forEach((accLower) => {
    if (getRegisteredMember(accLower)) {
      emitRegisteredMemberDelta('upsert', accLower);
    }
  });
  return { ok: true, record };
}

function clearPersistentMute(
  targetIdentifier: string,
  options: { clearText: boolean; clearVoice: boolean; actorName: string }
): { ok: boolean; resolvedUsername: string; remainingTextMuted: boolean; remainingVoiceMuted: boolean } {
  const cleanId = targetIdentifier.trim();
  const lowerId = cleanId.toLowerCase();

  let rec = mutedRecords.get(lowerId);
  if (!rec) {
    for (const [, v] of mutedRecords.entries()) {
      const vIps = getAllMuteRecordIps(v);
      const vFps = getAllMuteRecordFingerprints(v);
      if (v.username.toLowerCase() === lowerId || v.ip === cleanId || vIps.includes(cleanId) || vFps.includes(cleanId)) {
        rec = v;
        break;
      }
    }
  }

  const resolvedUsername = rec?.username || cleanId;
  const affectedAccounts = new Set<string>([lowerId, resolvedUsername.toLowerCase()]);
  const affectedIps = new Set<string>();
  const affectedFps = new Set<string>();

  if (rec) {
    getAllMuteRecordIps(rec).forEach((ip) => affectedIps.add(ip));
    getAllMuteRecordFingerprints(rec).forEach((fp) => affectedFps.add(fp));

    if (options.clearText) rec.muteText = false;
    if (options.clearVoice) rec.muteVoice = false;

    if (!rec.muteText && !rec.muteVoice) {
      mutedRecords.delete(rec.username.toLowerCase());

      affectedIps.forEach((ip) => {
        const otherUsesIp = Array.from(mutedRecords.values()).some((r) => getAllMuteRecordIps(r).includes(ip));
        if (!otherUsesIp) mutedIps.delete(ip);
        ipToAccountsMap.get(ip)?.forEach((acc) => affectedAccounts.add(acc.toLowerCase()));
      });

      affectedFps.forEach((fpItem) => {
        removeFingerprintFromMuteSet(fpItem);
        fingerprintToAccountsMap.get(fpItem)?.forEach((acc) => affectedAccounts.add(acc.toLowerCase()));
        const uid = getPersistentUid(fpItem);
        if (uid) fingerprintToAccountsMap.get(`UID:${uid}`)?.forEach((acc) => affectedAccounts.add(acc.toLowerCase()));
        const core = getHardwareCore(fpItem);
        if (core) fingerprintToAccountsMap.get(core)?.forEach((acc) => affectedAccounts.add(acc.toLowerCase()));
      });

      affectedAccounts.forEach((accLower) => {
        if (!mutedRecords.has(accLower)) {
          mutedUsers.delete(accLower);
        }
      });
    } else {
      mutedRecords.set(rec.username.toLowerCase(), rec);
    }
  } else {
    if (options.clearText && options.clearVoice) {
      mutedUsers.delete(lowerId);
      mutedIps.delete(cleanId);
    }
  }

  saveMutes();

  const matchesClearedIdentity = (u?: ConnectedUser): boolean => {
    if (!u) return false;
    if (affectedAccounts.has(u.username.toLowerCase())) return true;
    if (u.ipAddress && isBannableIp(u.ipAddress) && affectedIps.has(u.ipAddress)) return true;
    const uFp = normalizeDeviceFingerprint(u.deviceFingerprint);
    if (uFp && affectedFps.size > 0) {
      const uUid = getPersistentUid(uFp);
      const uCore = getHardwareCore(uFp);
      return Array.from(affectedFps).some(
        (afp) =>
          afp === uFp ||
          (uUid && getPersistentUid(afp) === uUid) ||
          (uCore && getHardwareCore(afp) === uCore) ||
          areFingerprintsFromSameDevice(uFp, afp).match
      );
    }
    return false;
  };

  for (const sObj of activeSessions.values()) {
    if (matchesClearedIdentity(sObj.user)) {
      const m = findActiveMuteMatch(sObj.user.username, sObj.user.ipAddress, sObj.user.deviceFingerprint);
      sObj.user.isTextMuted = Boolean(sObj.user.isJailed || (options.clearText ? m.muteText : (sObj.user.isTextMuted && m.muteText)));
      sObj.user.isVoiceMutedByAdmin = Boolean(sObj.user.isJailed || (options.clearVoice ? m.muteVoice : (sObj.user.isVoiceMutedByAdmin && m.muteVoice)));
      sObj.user.isMuted = Boolean(sObj.user.isTextMuted || sObj.user.isVoiceMutedByAdmin);
    }
  }
  persistActiveSessions();

  users.forEach((u) => {
    if (matchesClearedIdentity(u)) {
      const m = findActiveMuteMatch(u.username, u.ipAddress, u.deviceFingerprint);
      u.isTextMuted = Boolean(u.isJailed || (options.clearText ? m.muteText : (u.isTextMuted && m.muteText)));
      u.isVoiceMutedByAdmin = Boolean(u.isJailed || (options.clearVoice ? m.muteVoice : (u.isVoiceMutedByAdmin && m.muteVoice)));
      u.isMuted = Boolean(u.isTextMuted || u.isVoiceMutedByAdmin);
      affectedAccounts.add(u.username.toLowerCase());

      io.to(u.id).emit('forceVoiceMuteState', {
        muted: Boolean(u.isVoiceMutedByAdmin || u.isTextMuted),
        textMuted: u.isTextMuted,
        voiceMuted: u.isVoiceMutedByAdmin,
        by: options.actorName
      });
      if (u.micSlot !== null || u.isVoice) {
        broadcastRoomMicSlots(u.room);
        io.to(u.room).emit('userVoiceStateChanged', {
          userId: u.id,
          isMuted: u.isMuted,
          isSpeaking: u.isSpeaking
        });
      }
      if (u.room && u.room !== 'خارج الغرف') {
        emitRoomPresenceDelta(u.room, 'update', u);
      }
      emitPresenceDelta('update', u);
    }
  });

  emitToAuthorizedStaff('mutedListUpdated', Array.from(mutedRecords.values()), 'canMute');
  affectedAccounts.forEach((accLower) => {
    if (getRegisteredMember(accLower)) {
      emitRegisteredMemberDelta('upsert', accLower);
    }
  });
  return {
    ok: true,
    resolvedUsername,
    remainingTextMuted: Boolean(rec?.muteText),
    remainingVoiceMuted: Boolean(rec?.muteVoice)
  };
}

// Chat Shortcuts Structure & Persistence (قائمة الاختصارات الذكية للشات)
export interface ChatShortcut {
  id: string;
  trigger: string;
  replacement: string;
  createdBy?: string;
  createdAt: number;
}

let chatShortcuts: ChatShortcut[] = [];

const DEFAULT_SEED_SHORTCUTS: ChatShortcut[] = [
  {
    id: 'sc-1',
    trigger: 'نورت',
    replacement: 'نورت الشات بطلتك الحلوه 🌹',
    createdBy: 'إدارة حسان برو',
    createdAt: Date.now() - 3600000
  },
  {
    id: 'sc-2',
    trigger: 'ن',
    replacement: 'نورتو يالي دخلتو 🌟',
    createdBy: 'إدارة حسان برو',
    createdAt: Date.now() - 3600000
  },
  {
    id: 'sc-3',
    trigger: 'سلام',
    replacement: 'السلام عليكم ورحمة الله وبركاته 🌹',
    createdBy: 'إدارة حصن برو',
    createdAt: Date.now() - 3600000
  },
  {
    id: 'sc-4',
    trigger: 'برب',
    replacement: 'برب دقائق وراجع بإذن الله ☕',
    createdBy: 'إدارة حسان برو',
    createdAt: Date.now() - 3600000
  },
  {
    id: 'sc-5',
    trigger: 'باك',
    replacement: 'باك أسعد الله أوقاتكم جميعاً 🤍',
    createdBy: 'إدارة حسان برو',
    createdAt: Date.now() - 3600000
  },
  {
    id: 'sc-6',
    trigger: 'منور',
    replacement: 'منور الدنيا كلها وحسان برو 🦅',
    createdBy: 'إدارة حسان برو',
    createdAt: Date.now() - 3600000
  }
];

interface CompiledChatShortcut {
  trigger: string;
  replacement: string;
  regex: RegExp | null;
}

let compiledShortcuts: CompiledChatShortcut[] = [];

function rebuildCompiledShortcuts() {
  const sorted = [...chatShortcuts].sort((a, b) => (b.trigger?.length || 0) - (a.trigger?.length || 0));
  const next: CompiledChatShortcut[] = [];
  for (const sc of sorted) {
    const trigger = sc.trigger?.trim();
    if (!trigger || !sc.replacement) continue;
    let regex: RegExp | null;
    try {
      const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      regex = new RegExp(`(^|[\\s،,.:;!؟?\\-_"'\`()[\\]{}«»])(${escaped})($|[\\s،,.:;!؟?\\-_"'\`()[\\]{}«»])`, 'g');
    } catch {
      regex = null;
    }
    next.push({ trigger, replacement: sc.replacement, regex });
  }
  compiledShortcuts = next;
}

function saveShortcuts() {
  rebuildCompiledShortcuts();
  invalidateConfigVersionCache('shortcuts');
  try {
    dataManager.saveShortcuts(chatShortcuts);
  } catch (err) {
    console.error('Error saving shortcuts:', err);
  }
}

function loadShortcuts() {
  try {
    const parsed = dataManager.loadShortcutsSync<ChatShortcut[]>(DEFAULT_SEED_SHORTCUTS);
    if (Array.isArray(parsed) && parsed.length > 0) {
      chatShortcuts = parsed;
      rebuildCompiledShortcuts();
      return;
    }
  } catch (err) {
    console.error('Error loading shortcuts:', err);
  }
  chatShortcuts = DEFAULT_SEED_SHORTCUTS;
  saveShortcuts();
}
loadShortcuts();

// Function to expand chat shortcuts in any message (uses pre-compiled regex map)
export function expandShortcuts(rawText: string): string {
  if (!rawText || compiledShortcuts.length === 0) return rawText;
  let result = rawText;

  for (let i = 0; i < compiledShortcuts.length; i++) {
    const sc = compiledShortcuts[i];
    if (result.trim() === sc.trigger) {
      result = sc.replacement;
      continue;
    }
    if (sc.regex) {
      sc.regex.lastIndex = 0;
      result = result.replace(sc.regex, `$1${sc.replacement}$3`);
    } else if (result.includes(sc.trigger)) {
      result = result.split(sc.trigger).join(sc.replacement);
    }
  }

  return result;
}

// Dynamic Room Settings (Chat lock, Slow mode, Voice lock, Room Pinned Topic, Welcome Message)
export interface RoomSettings {
  isChatLocked: boolean;
  slowModeSeconds: number; // 0 = off, 5, 10, 30
  isVoiceLocked: boolean;
  showDeletedNotice?: boolean;
  pinnedTopic?: string;
  welcomeMessage?: string;
  welcomeEnabled?: boolean;
  wallpaper?: string;
}
const roomSettingsMap: Record<string, RoomSettings> = {};
export function getRoomSettings(roomId: string): RoomSettings {
  if (!roomSettingsMap[roomId]) {
    roomSettingsMap[roomId] = {
      isChatLocked: false,
      slowModeSeconds: 0,
      isVoiceLocked: false,
      showDeletedNotice: false,
      pinnedTopic: '',
      welcomeMessage: '',
      welcomeEnabled: true,
      wallpaper: 'default'
    };
  }
  return roomSettingsMap[roomId];
}

// Rate limit tracker for slow mode
const userLastMessageTime: Record<string, number> = {};

// Pinned messages per room (supports up to 3 pinned messages while preserving roomPinnedMessages legacy compat)
const roomPinnedMessages: Record<string, { id: string; username: string; text: string } | null> = {};
const roomPinnedMessagesMulti: Record<string, Array<{ id: string; username: string; text: string; pinnedBy?: string; pinnedAt: number }>> = {};

// Live Room Polls (up to 3 active/recent polls per room, persisted to data layer)
interface StoredRoomPoll {
  id: string;
  room: string;
  question: string;
  createdBy: string;
  createdAt: number;
  expiresAt?: number;
  isClosed?: boolean;
  options: Array<{ id: string; text: string; voters: string[] }>;
}
const ROOM_POLLS_COLLECTION = 'room_polls';
const ROOM_PINNED_COLLECTION = 'room_pinned_messages';
const WATCH_TOGETHER_COLLECTION = 'watch_together_states';
const roomPollsMap = new Map<string, StoredRoomPoll[]>();

function loadRoomPinnedMessages() {
  try {
    const saved = dataManager.loadSync<Record<string, Array<{ id: string; username: string; text: string; pinnedBy?: string; pinnedAt: number }>>>(
      ROOM_PINNED_COLLECTION,
      {}
    );
    Object.keys(roomPinnedMessages).forEach((k) => {
      delete roomPinnedMessages[k];
    });
    Object.keys(roomPinnedMessagesMulti).forEach((k) => {
      delete roomPinnedMessagesMulti[k];
    });
    if (saved && typeof saved === 'object') {
      for (const [roomId, list] of Object.entries(saved)) {
        if (!Array.isArray(list)) continue;
        const cleaned = list
          .filter((p) => p && typeof p.id === 'string' && typeof p.username === 'string')
          .slice(0, 3);
        if (cleaned.length > 0) {
          roomPinnedMessagesMulti[roomId] = cleaned;
          const top = cleaned[0];
          roomPinnedMessages[roomId] = { id: top.id, username: top.username, text: top.text || '' };
        }
      }
    }
  } catch (err) {
    console.error('[Data Layer] Error loading room pinned messages:', err);
  }
}

function saveRoomPinnedMessages(opts: { roomId?: string; skipClusterSync?: boolean } = {}) {
  try {
    const obj: Record<string, Array<{ id: string; username: string; text: string; pinnedBy?: string; pinnedAt: number }>> = {};
    for (const [roomId, list] of Object.entries(roomPinnedMessagesMulti)) {
      if (Array.isArray(list) && list.length > 0) {
        obj[roomId] = list.slice(0, 3);
      }
    }
    dataManager.save(ROOM_PINNED_COLLECTION, obj).catch(() => {});
    if (!opts.skipClusterSync && opts.roomId && sharedClusterStore.getStatus().redisConnected) {
      void sharedClusterStore.syncClusterRoomPinned(
        opts.roomId,
        (roomPinnedMessagesMulti[opts.roomId] || []) as unknown as Array<Record<string, unknown>>
      );
    }
  } catch (err) {
    console.error('[Data Layer] Error saving room pinned messages:', err);
  }
}

function loadRoomPolls() {
  try {
    const saved = dataManager.loadSync<Record<string, StoredRoomPoll[]>>(ROOM_POLLS_COLLECTION, {});
    roomPollsMap.clear();
    if (saved && typeof saved === 'object') {
      const now = Date.now();
      const staleCutoff = now - 7 * 24 * 60 * 60 * 1000;
      for (const [roomId, list] of Object.entries(saved)) {
        if (!Array.isArray(list)) continue;
        const cleaned = list
          .filter((p) => p && typeof p.id === 'string' && typeof p.question === 'string' && (p.createdAt || now) > staleCutoff)
          .slice(0, 3);
        if (cleaned.length > 0) roomPollsMap.set(roomId, cleaned);
      }
    }
  } catch (err) {
    console.error('[Data Layer] Error loading room polls:', err);
  }
}

function saveRoomPolls(opts: { skipClusterSync?: boolean } = {}) {
  try {
    const obj: Record<string, StoredRoomPoll[]> = {};
    for (const [roomId, list] of roomPollsMap.entries()) {
      if (Array.isArray(list) && list.length > 0) {
        obj[roomId] = list.slice(0, 3);
      }
    }
    dataManager.save(ROOM_POLLS_COLLECTION, obj).catch(() => {});
    if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
      for (const [roomId, list] of roomPollsMap.entries()) {
        void sharedClusterStore.syncClusterRoomPolls(
          roomId,
          list as unknown as Array<Record<string, unknown>>
        );
      }
    }
  } catch (err) {
    console.error('[Data Layer] Error saving room polls:', err);
  }
}

function loadWatchTogetherStates() {
  try {
    const saved = dataManager.loadSync<Record<string, WatchTogetherState>>(WATCH_TOGETHER_COLLECTION, {});
    hydrateWatchTogetherStates(saved);
  } catch (err) {
    console.error('[Data Layer] Error loading Watch Together states:', err);
  }
}

function saveWatchTogetherStates() {
  try {
    dataManager.save(WATCH_TOGETHER_COLLECTION, exportWatchTogetherStates()).catch(() => {});
  } catch (err) {
    console.error('[Data Layer] Error saving Watch Together states:', err);
  }
}

loadRoomPolls();
loadRoomPinnedMessages();
loadWatchTogetherStates();

// Dynamic Filter Monitored Words (الكلمات المراقبة في الفلتر)
export const DEFAULT_MONITORED_WORDS: readonly string[] = [
  'سب', 'شتم', 'قذف', 'لعن', 'طرد', 'كود', 'هكر', 'اخترق', 'سكس', 'اباحي',
  'قحبة', 'منيوك', 'كس', 'طيز', 'كلب', 'حمار', 'وسخ', 'حقير', 'تفو'
];
let monitoredWords: string[] = [...DEFAULT_MONITORED_WORDS];

// Likes Threshold Limits per Feature (شروط عدد اللايكات المطلوبة للإرسال)
export interface LikesThresholdSettings {
  roomTextLikes: number;    // لايكات إرسال نص بالغرفة
  roomMediaLikes: number;   // لايكات إرسال وسائط بالغرفة
  wallTextLikes: number;    // لايكات إرسال نص بالحائط
  wallMediaLikes: number;   // لايكات إرسال وسائط بالحائط
  pmTextLikes: number;      // لايكات إرسال نص بالخاص
  pmMediaLikes: number;     // لايكات إرسال وسائط بالخاص
  micLikes: number;         // لايكات الصعود للمايك
  callLikes: number;        // لايكات الاتصال في الخاص
}

let likesSettings: LikesThresholdSettings = {
  roomTextLikes: 0,
  roomMediaLikes: 0,
  wallTextLikes: 0,
  wallMediaLikes: 0,
  pmTextLikes: 0,
  pmMediaLikes: 0,
  micLikes: 0,
  callLikes: 0
};

// Message Retention Limits (سقف وحدود الرسائل مع الحذف التلقائي للأقدم)
export interface MessageRetentionLimits {
  roomMaxMessages: number;     // سقف رسائل الغرفة الواحدة (حذف تلقائي للأقدم)
  wallMaxPosts: number;        // سقف منشورات الحائط (حذف تلقائي للأقدم)
  privateMaxMessages: number;   // سقف رسائل المحادثة الخاصة الواحدة (حذف تلقائي للأقدم)
  ephemeralRoomsMode?: boolean;   // وضع الغرف اللحظي النظيف (دخول بدون استرجاع رسائل سابقة وبدون حفظ في القاعدة)
  ephemeralPrivateMode?: boolean; // وضع الخاص اللحظي (محادثة لحظية بدون حفظ أو استرجاع أرشيف)
}

export let messageRetentionLimits: MessageRetentionLimits = {
  roomMaxMessages: 200,
  wallMaxPosts: 100,
  privateMaxMessages: 100,
  ephemeralRoomsMode: true,
  ephemeralPrivateMode: true
};

export function isEphemeralRoomsEnabled(): boolean {
  return messageRetentionLimits.ephemeralRoomsMode !== false;
}

export function isEphemeralPrivateEnabled(): boolean {
  return messageRetentionLimits.ephemeralPrivateMode !== false;
}

export function saveMessageRetentionLimits() {
  invalidateConfigVersionCache('retentionLimits');
  try {
    dataManager.save('message_retention_limits', messageRetentionLimits);
    if (!dataManager.isCloudConnected()) {
      const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
      const localFile = path.join(localDir, 'message_retention_limits.json');
      scheduleCompactLocalJsonMirror(localFile, messageRetentionLimits);
    }
  } catch (err) {
    console.error('Error saving message retention limits:', err);
  }
}

export function loadMessageRetentionLimits() {
  try {
    const parsed = dataManager.loadSync<Partial<MessageRetentionLimits>>('message_retention_limits', messageRetentionLimits);
    if (parsed && typeof parsed === 'object') {
      messageRetentionLimits = clampMessageRetentionLimits(parsed, messageRetentionLimits);
    }
  } catch (err) {
    console.error('Error loading message retention limits:', err);
  }
}

// Dynamic Role Permissions Management (إدارة محتوى وصلاحيات كل رتبة بالـ Checkboxes)
export interface RolePermissions {
  // 1. Chat & Rooms (الدردشة العامة والغرف)
  canSendText?: boolean;
  canSendMedia?: boolean;
  canSendVoiceNotes?: boolean;
  canDeleteMessage?: boolean;
  canDeleteMessages?: boolean;
  canPinMessage?: boolean;
  canClearRoomChat?: boolean;
  canLockRoom?: boolean;
  canSetSlowMode?: boolean;
  canChangeRoomSettings?: boolean;
  canEditRoomBanner?: boolean;
  canManageRooms?: boolean;
  canCreateRooms?: boolean;

  // 2. Microphone & Audio (المايكروفون والصوتيات)
  canTakeMic?: boolean;
  canPullMic?: boolean;
  canMuteVoice?: boolean;
  canLockVoice?: boolean;
  canStartLive?: boolean;
  canWatchTogether?: boolean;
  canPullWatchTogether?: boolean;

  // 3. Moderation & Penalties (العقوبات والضبط الإداري)
  canWarn?: boolean;
  canMute?: boolean;
  canMuteText?: boolean;
  canKick?: boolean;
  canTempBan?: boolean;
  canBan?: boolean;
  canUnban?: boolean;
  canJail?: boolean;
  canUnjail?: boolean;

  // 4. Members & Profiles (إدارة الأعضاء والملفات الشخصية)
  canEditMemberProfile?: boolean;
  canEditMemberData?: boolean;
  canDeleteAvatar?: boolean;
  canEditLikes?: boolean;
  canEditPoints?: boolean;
  canAssignBanner?: boolean;
  canAssignBadge?: boolean;
  canManageRoyalEntry?: boolean;
  canUseAvatarFrame?: boolean;
  canUseMemberBg?: boolean;
  canManageMembershipCatalog?: boolean;
  canChangeMemberPassword?: boolean;
  canMoveUsers?: boolean;
  canChangeRoles?: boolean;
  canManagePermissions?: boolean;
  canManageRoles?: boolean;
  canDeleteAccounts?: boolean;
  canDeleteAccount?: boolean;

  // 5. Security, Filter & Logs (الرقابة والأمان ولوحة التحكم)
  canAccessControlPanel?: boolean;
  canFilter?: boolean;
  canManageFilterWords?: boolean;
  canRevealNicks?: boolean;
  canViewAuditLogs?: boolean;
  canClearAuditLogs?: boolean;
  canManageWaitingRoom?: boolean;

  // 6. Features, Wall & PM (الميزات العامة والحائط والخاص)
  canBroadcast?: boolean;
  canGhostLogin?: boolean;
  canManageShortcuts?: boolean;
  canChangeGlobalTheme?: boolean;
  canPostWall?: boolean;
  canDeleteWallPost?: boolean;
  canPrivateChat?: boolean;
  canPrivateCall?: boolean;

  [key: string]: boolean | undefined;
}

export let rolePermissions: Record<string, RolePermissions> = {
  hassan: {
    canSendText: true,
    canSendMedia: true,
    canSendVoiceNotes: true,
    canDeleteMessage: true,
    canDeleteMessages: true,
    canPinMessage: true,
    canClearRoomChat: true,
    canLockRoom: true,
    canSetSlowMode: true,
    canChangeRoomSettings: true,
    canEditRoomBanner: true,
    canTakeMic: true,
    canPullMic: true,
    canMuteVoice: true,
    canLockVoice: true,
    canStartLive: true,
    canWatchTogether: true,
    canPullWatchTogether: true,
    canWarn: true,
    canMute: true,
    canMuteText: true,
    canKick: true,
    canTempBan: true,
    canBan: true,
    canUnban: true,
    canJail: true,
    canUnjail: true,
    canEditMemberProfile: true,
    canEditMemberData: true,
    canDeleteAvatar: true,
    canEditLikes: true,
    canEditPoints: true,
    canAssignBanner: true,
    canAssignBadge: true,
    canManageRoyalEntry: true,
    canUseAvatarFrame: true,
    canUseMemberBg: true,
    canManageMembershipCatalog: true,
    canChangeMemberPassword: true,
    canMoveUsers: true,
    canChangeRoles: true,
    canManagePermissions: true,
    canManageRoles: true,
    canDeleteAccounts: true,
    canDeleteAccount: true,
    canAccessControlPanel: true,
    canFilter: true,
    canManageFilterWords: true,
    canRevealNicks: true,
    canViewAuditLogs: true,
    canClearAuditLogs: true,
    canManageWaitingRoom: true,
    canBroadcast: true,
    canGhostLogin: true,
    canManageShortcuts: true,
    canChangeGlobalTheme: true,
    canPostWall: true,
    canDeleteWallPost: true,
    canPrivateChat: true,
    canPrivateCall: true
  },
  admin: {
    canSendText: true,
    canSendMedia: true,
    canSendVoiceNotes: true,
    canDeleteMessage: true,
    canDeleteMessages: true,
    canPinMessage: true,
    canClearRoomChat: true,
    canLockRoom: true,
    canSetSlowMode: true,
    canChangeRoomSettings: true,
    canEditRoomBanner: true,
    canTakeMic: true,
    canPullMic: true,
    canMuteVoice: true,
    canLockVoice: true,
    canStartLive: true,
    canWatchTogether: true,
    canPullWatchTogether: true,
    canWarn: true,
    canMute: true,
    canMuteText: true,
    canKick: true,
    canTempBan: true,
    canBan: true,
    canUnban: true,
    canJail: true,
    canUnjail: true,
    canEditMemberProfile: true,
    canEditMemberData: true,
    canDeleteAvatar: true,
    canEditLikes: true,
    canEditPoints: true,
    canAssignBanner: true,
    canAssignBadge: true,
    canManageRoyalEntry: true,
    canUseAvatarFrame: true,
    canUseMemberBg: true,
    canManageMembershipCatalog: true,
    canChangeMemberPassword: true,
    canMoveUsers: true,
    canChangeRoles: true,
    canManagePermissions: true,
    canManageRoles: true,
    canDeleteAccounts: true,
    canDeleteAccount: true,
    canAccessControlPanel: true,
    canFilter: true,
    canManageFilterWords: true,
    canRevealNicks: true,
    canViewAuditLogs: true,
    canClearAuditLogs: true,
    canManageWaitingRoom: true,
    canBroadcast: true,
    canGhostLogin: true,
    canManageShortcuts: true,
    canChangeGlobalTheme: true,
    canPostWall: true,
    canDeleteWallPost: true,
    canPrivateChat: true,
    canPrivateCall: true
  },
  super: {
    canSendText: true,
    canSendMedia: true,
    canSendVoiceNotes: true,
    canDeleteMessage: true,
    canDeleteMessages: true,
    canPinMessage: true,
    canClearRoomChat: true,
    canLockRoom: true,
    canSetSlowMode: true,
    canChangeRoomSettings: true,
    canEditRoomBanner: true,
    canTakeMic: true,
    canPullMic: true,
    canMuteVoice: true,
    canLockVoice: true,
    canStartLive: true,
    canWatchTogether: true,
    canPullWatchTogether: true,
    canWarn: true,
    canMute: true,
    canMuteText: true,
    canKick: true,
    canTempBan: true,
    canBan: false,
    canUnban: false,
    canJail: true,
    canUnjail: true,
    canEditMemberProfile: true,
    canEditMemberData: false,
    canDeleteAvatar: true,
    canEditLikes: false,
    canEditPoints: false,
    canAssignBanner: true,
    canAssignBadge: true,
    canManageRoyalEntry: false,
    canUseAvatarFrame: true,
    canUseMemberBg: true,
    canManageMembershipCatalog: true,
    canChangeMemberPassword: false,
    canMoveUsers: true,
    canChangeRoles: false,
    canManagePermissions: false,
    canManageRoles: false,
    canDeleteAccounts: false,
    canDeleteAccount: false,
    canAccessControlPanel: true,
    canFilter: true,
    canManageFilterWords: false,
    canRevealNicks: true,
    canViewAuditLogs: true,
    canClearAuditLogs: false,
    canManageWaitingRoom: true,
    canBroadcast: true,
    canGhostLogin: true,
    canManageShortcuts: true,
    canChangeGlobalTheme: true,
    canPostWall: true,
    canDeleteWallPost: true,
    canPrivateChat: true,
    canPrivateCall: true
  },
  member: {
    canSendText: true,
    canSendMedia: true,
    canSendVoiceNotes: true,
    canDeleteMessage: false,
    canDeleteMessages: false,
    canPinMessage: false,
    canClearRoomChat: false,
    canLockRoom: false,
    canSetSlowMode: false,
    canChangeRoomSettings: false,
    canEditRoomBanner: false,
    canTakeMic: true,
    canPullMic: false,
    canMuteVoice: false,
    canLockVoice: false,
    canStartLive: false,
    canWatchTogether: false,
    canPullWatchTogether: false,
    canWarn: false,
    canMute: false,
    canMuteText: false,
    canKick: false,
    canTempBan: false,
    canBan: false,
    canUnban: false,
    canJail: false,
    canUnjail: false,
    canEditMemberProfile: false,
    canEditMemberData: false,
    canDeleteAvatar: false,
    canEditLikes: false,
    canEditPoints: false,
    canAssignBanner: false,
    canAssignBadge: false,
    canManageRoyalEntry: false,
    canUseAvatarFrame: false,
    canUseMemberBg: false,
    canManageMembershipCatalog: false,
    canChangeMemberPassword: false,
    canMoveUsers: false,
    canChangeRoles: false,
    canManagePermissions: false,
    canManageRoles: false,
    canDeleteAccounts: false,
    canDeleteAccount: false,
    canAccessControlPanel: false,
    canFilter: false,
    canManageFilterWords: false,
    canRevealNicks: false,
    canViewAuditLogs: false,
    canClearAuditLogs: false,
    canManageWaitingRoom: false,
    canBroadcast: false,
    canGhostLogin: false,
    canManageShortcuts: false,
    canChangeGlobalTheme: false,
    canPostWall: true,
    canDeleteWallPost: false,
    canPrivateChat: true,
    canPrivateCall: true
  },
  guest: {
    canSendText: true,
    canSendMedia: false,
    canSendVoiceNotes: false,
    canDeleteMessage: false,
    canDeleteMessages: false,
    canPinMessage: false,
    canClearRoomChat: false,
    canLockRoom: false,
    canSetSlowMode: false,
    canChangeRoomSettings: false,
    canEditRoomBanner: false,
    canTakeMic: false,
    canPullMic: false,
    canMuteVoice: false,
    canLockVoice: false,
    canStartLive: false,
    canWatchTogether: false,
    canPullWatchTogether: false,
    canWarn: false,
    canMute: false,
    canMuteText: false,
    canKick: false,
    canTempBan: false,
    canBan: false,
    canUnban: false,
    canJail: false,
    canUnjail: false,
    canEditMemberProfile: false,
    canEditMemberData: false,
    canDeleteAvatar: false,
    canEditLikes: false,
    canEditPoints: false,
    canAssignBanner: false,
    canAssignBadge: false,
    canManageRoyalEntry: false,
    canUseAvatarFrame: false,
    canUseMemberBg: false,
    canManageMembershipCatalog: false,
    canChangeMemberPassword: false,
    canMoveUsers: false,
    canChangeRoles: false,
    canManagePermissions: false,
    canManageRoles: false,
    canDeleteAccounts: false,
    canDeleteAccount: false,
    canAccessControlPanel: false,
    canFilter: false,
    canManageFilterWords: false,
    canRevealNicks: false,
    canViewAuditLogs: false,
    canClearAuditLogs: false,
    canManageWaitingRoom: false,
    canBroadcast: false,
    canGhostLogin: false,
    canManageShortcuts: false,
    canChangeGlobalTheme: false,
    canPostWall: false,
    canDeleteWallPost: false,
    canPrivateChat: false,
    canPrivateCall: false
  }
};

export function hasPermission(roleId?: string, permKey?: string): boolean {
  return evaluateRolePermission(roleId, permKey, rolePermissions, rolesConfig);
}

export function saveRolePermissions() {
  invalidateConfigVersionCache('roles');
  try {
    dataManager.saveRolePermissions(rolePermissions);
  } catch (err) {
    console.error('Error saving role permissions:', err);
  }
}

export function loadRolePermissions() {
  try {
    const parsed = dataManager.loadRolePermissionsSync<Record<string, RolePermissions>>(rolePermissions);
    if (parsed && typeof parsed === 'object') {
      Object.assign(rolePermissions, parsed);
      for (const r of ['hassan', 'admin', 'super', 'member', 'guest']) {
        if (rolePermissions[r]) {
          const isStaff = r === 'hassan' || r === 'admin' || r === 'super';
          if (rolePermissions[r].canGhostLogin === undefined) {
            rolePermissions[r].canGhostLogin = isStaff;
          }
          if (rolePermissions[r].canUseAvatarFrame === undefined) {
            rolePermissions[r].canUseAvatarFrame = isStaff;
          }
          if (rolePermissions[r].canUseMemberBg === undefined) {
            rolePermissions[r].canUseMemberBg = isStaff;
          }
          if (rolePermissions[r].canEditRoomBanner === undefined) {
            rolePermissions[r].canEditRoomBanner = isStaff;
          }
          if (rolePermissions[r].canManageMembershipCatalog === undefined) {
            rolePermissions[r].canManageMembershipCatalog = isStaff;
          }
          if (rolePermissions[r].canWatchTogether === undefined) {
            rolePermissions[r].canWatchTogether = isStaff;
          }
          if (rolePermissions[r].canPullWatchTogether === undefined) {
            rolePermissions[r].canPullWatchTogether = isStaff;
          }
        }
      }
    }
  } catch (err) {
    console.error('Error loading role permissions:', err);
  }
}

// Initialize and hydrate role configs and permissions from database / local storage
loadRolesConfig();
loadRolePermissions();

export interface GlobalAppearance {
  theme: string;
  fontFamily: string;
  fontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
  wallpaper: string;
  bubbleStyle: string;
  bannerUrl?: string;
  logoUrl?: string;
  memberBannerScale?: number;
  memberAvatarScale?: number;
  customThemes?: Array<{
    id: string;
    name: string;
    colors: Record<string, string>;
    createdBy?: string;
    createdAt: number;
  }>;
}

export let globalAppearance: GlobalAppearance = {
  theme: 'pearl-gray-calm',
  fontFamily: 'Cairo',
  fontWeight: 'default',
  wallpaper: 'default',
  bubbleStyle: 'modern',
  bannerUrl: '',
  logoUrl: '',
  memberBannerScale: 100,
  memberAvatarScale: 100,
  customThemes: []
};

export let emblemsConfig: EmblemsConfig = {
  items: DEFAULT_EMBLEMS,
  emojiSize: 'default',
  falconChatBanner: DEFAULT_FALCON_CHAT_BANNER,
  falconAvatarIcon: DEFAULT_FALCON_AVATAR_ICON
};

export async function saveEmblems(): Promise<void> {
  invalidateConfigVersionCache('emblems');
  try {
    await dataManager.saveEmblems(emblemsConfig);
  } catch (err) {
    console.error('Error saving emblems:', err);
    throw err;
  }
}

export function loadEmblems() {
  try {
    const parsed = dataManager.loadEmblemsSync<EmblemsConfig>({
      items: DEFAULT_EMBLEMS,
      emojiSize: 'default',
      falconChatBanner: DEFAULT_FALCON_CHAT_BANNER,
      falconAvatarIcon: DEFAULT_FALCON_AVATAR_ICON
    });
    if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
      emblemsConfig = {
        items: parsed.items,
        emojiSize: parsed.emojiSize || 'default',
        falconChatBanner: parsed.falconChatBanner || DEFAULT_FALCON_CHAT_BANNER,
        falconAvatarIcon: parsed.falconAvatarIcon || DEFAULT_FALCON_AVATAR_ICON
      };
      if (emblemsConfig.falconChatBanner && !globalAppearance.bannerUrl) {
        globalAppearance.bannerUrl = emblemsConfig.falconChatBanner;
      }
      return;
    }
  } catch (err) {
    console.error('Error loading emblems:', err);
  }
  emblemsConfig = {
    items: DEFAULT_EMBLEMS,
    emojiSize: 'default',
    falconChatBanner: DEFAULT_FALCON_CHAT_BANNER,
    falconAvatarIcon: DEFAULT_FALCON_AVATAR_ICON
  };
  saveEmblems();
}

export interface GeneralWelcomeSettings {
  enabled: boolean;
  message: string;
  title: string;
}

export let generalWelcomeSettings: GeneralWelcomeSettings = {
  enabled: true,
  message: 'نحن سعداء بتشريفك فأهلاً بك عطراً فوّاحاً ينثرُ شذاه في كلّ الأرجاء .. نتمنى لك وقتاً ممتعاً 🌹',
  title: 'إدارة حسان برو'
};

export function saveGeneralWelcome() {
  invalidateConfigVersionCache('appearance');
  try {
    dataManager.saveGeneralWelcome(generalWelcomeSettings);
  } catch (err) {
    console.error('Error saving general welcome:', err);
  }
}

export function loadGeneralWelcome() {
  try {
    const parsed = dataManager.loadGeneralWelcomeSync<Partial<GeneralWelcomeSettings>>(generalWelcomeSettings);
    if (parsed && typeof parsed === 'object') {
      generalWelcomeSettings = { ...generalWelcomeSettings, ...parsed };
    }
  } catch (err) {
    console.error('Error loading general welcome:', err);
  }
}


export async function saveGlobalAppearance(): Promise<void> {
  invalidateConfigVersionCache('appearance');
  try {
    await dataManager.saveGlobalAppearance(globalAppearance);
  } catch (err) {
    console.error('Error saving global appearance:', err);
    throw err;
  }
}

export function loadGlobalAppearance() {
  try {
    const parsed = dataManager.loadGlobalAppearanceSync<Partial<GlobalAppearance>>(globalAppearance);
    if (parsed && typeof parsed === 'object') {
      globalAppearance = { ...globalAppearance, ...parsed };
      if (globalAppearance.bannerUrl && globalAppearance.bannerUrl.includes('localhost:3000')) {
        globalAppearance.bannerUrl = globalAppearance.bannerUrl.replace(/^https?:\/\/localhost:3000/i, '');
      }
      globalAppearance.memberBannerScale =
        typeof globalAppearance.memberBannerScale === 'number' && Number.isFinite(globalAppearance.memberBannerScale)
          ? Math.max(60, Math.min(240, Math.round(globalAppearance.memberBannerScale)))
          : 100;
      globalAppearance.memberAvatarScale =
        typeof globalAppearance.memberAvatarScale === 'number' && Number.isFinite(globalAppearance.memberAvatarScale)
          ? Math.max(60, Math.min(240, Math.round(globalAppearance.memberAvatarScale)))
          : 100;
    }
  } catch (err) {
    console.error('Error loading global appearance:', err);
  }
}

export interface CustomCatalogFrame {
  id: string;
  name: string;
  imageUrl: string;
  animated?: boolean;
  createdBy: string;
  createdAt: number;
}

export interface CustomCatalogBg {
  id: string;
  name: string;
  imageUrl: string;
  aspectRatio?: number;
  createdBy: string;
  createdAt: number;
}

function sanitizeBgAspect(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Number(Math.max(0.25, Math.min(12, num)).toFixed(4));
}

export interface MembershipDesignCatalog {
  customFrames: CustomCatalogFrame[];
  customBgs: CustomCatalogBg[];
  deletedPresetFrameIds: string[];
  deletedPresetBgIds: string[];
}

export let membershipDesignCatalog: MembershipDesignCatalog = {
  customFrames: [],
  customBgs: [],
  deletedPresetFrameIds: [],
  deletedPresetBgIds: []
};

export async function saveMembershipDesignCatalog(): Promise<void> {
  invalidateConfigVersionCache('membershipCatalog');
  try {
    await dataManager.save('membership_design_catalog', membershipDesignCatalog);
  } catch (err) {
    console.error('Error saving membership design catalog:', err);
    throw err;
  }
}

export function loadMembershipDesignCatalog() {
  try {
    const parsed = dataManager.loadSync<Partial<MembershipDesignCatalog>>('membership_design_catalog', membershipDesignCatalog);
    if (parsed && typeof parsed === 'object') {
      membershipDesignCatalog = {
        customFrames: Array.isArray(parsed.customFrames) ? parsed.customFrames : [],
        customBgs: Array.isArray(parsed.customBgs) ? parsed.customBgs : [],
        deletedPresetFrameIds: Array.isArray(parsed.deletedPresetFrameIds) ? parsed.deletedPresetFrameIds : [],
        deletedPresetBgIds: Array.isArray(parsed.deletedPresetBgIds) ? parsed.deletedPresetBgIds : []
      };
    }
  } catch (err) {
    console.error('Error loading membership design catalog:', err);
  }
}
loadMembershipDesignCatalog();

function unlinkCatalogUploadIfUnused(url?: string) {
  if (!url || typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  const stillReferencedInCatalog =
    membershipDesignCatalog.customFrames.some((f) => f.imageUrl === url) ||
    membershipDesignCatalog.customBgs.some((b) => b.imageUrl === url);
  if (stillReferencedInCatalog) return;
  const resolvedUploadsDir = path.resolve(uploadsDir);
  const safePath = path.resolve(resolvedUploadsDir, path.basename(url));
  if (safePath.startsWith(resolvedUploadsDir + path.sep) && fs.existsSync(safePath)) {
    try {
      fs.unlinkSync(safePath);
    } catch {}
  }
}

// Unified Chat Quality & Weak-Internet Adaptation Settings (إعدادات الجودة والتكيّف مع الإنترنت الضعيف)
export let chatQualitySettings: ChatQualitySettings = { ...DEFAULT_CHAT_QUALITY_SETTINGS };

export async function saveChatQualitySettings(): Promise<void> {
  invalidateConfigVersionCache('quality');
  try {
    await dataManager.save('chat_quality_settings', chatQualitySettings);
  } catch (err) {
    console.error('Error saving chat quality settings:', err);
  }
}

export function loadChatQualitySettings() {
  try {
    const parsed = dataManager.loadSync<Partial<ChatQualitySettings>>('chat_quality_settings', chatQualitySettings);
    if (parsed && typeof parsed === 'object') {
      chatQualitySettings = clampChatQualitySettings(parsed, DEFAULT_CHAT_QUALITY_SETTINGS);
      dataManager.setBatchWriteIntervalMs(chatQualitySettings.dbBatchWriteMs);
    }
  } catch (err) {
    console.error('Error loading chat quality settings:', err);
  }
}
loadChatQualitySettings();

// Ultra-Fast Initial Appearance Endpoint: Delivers approved banner, logo, wallpaper and theme instantly on page boot
app.get('/api/initial-appearance', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
  const banner = globalAppearance.bannerUrl || emblemsConfig.falconChatBanner || DEFAULT_FALCON_CHAT_BANNER;
  const logo = globalAppearance.logoUrl || emblemsConfig.falconAvatarIcon || DEFAULT_FALCON_AVATAR_ICON;
  res.json({
    success: true,
    bannerUrl: banner,
    logoUrl: logo,
    theme: globalAppearance.theme || 'dark-gold',
    fontFamily: globalAppearance.fontFamily || 'Cairo',
    fontWeight: globalAppearance.fontWeight || 'default',
    wallpaper: globalAppearance.wallpaper || 'default',
    bubbleStyle: globalAppearance.bubbleStyle || 'modern',
    memberBannerScale: globalAppearance.memberBannerScale ?? 100,
    memberAvatarScale: globalAppearance.memberAvatarScale ?? 100,
    generalWelcome: generalWelcomeSettings,
    marqueeTicker: serverSecurity.marqueeTicker,
    rolesConfig: rolesConfig,
    rolePermissions: rolePermissions,
    likesSettings: likesSettings,
    chatQualitySettings
  });
});

// Save / Load Functions
export function saveMonitoredWords() {
  try {
    const snapshot = [...monitoredWords];
    dataManager.saveMonitoredWords(snapshot);
    if (!dataManager.isCloudConnected()) {
      const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
      const localFile = path.join(localDir, 'monitored_words.json');
      scheduleCompactLocalJsonMirror(localFile, snapshot);
    }
  } catch (err) {
    console.error('Error saving monitored words:', err);
  }
}

export function loadMonitoredWords() {
  try {
    const parsed = dataManager.loadMonitoredWordsSync<string[] | null>(null);
    if (Array.isArray(parsed)) {
      monitoredWords = Array.from(
        new Set(
          parsed
            .map((w) => (typeof w === 'string' ? w.trim() : ''))
            .filter(Boolean)
        )
      );
    } else {
      monitoredWords = [...DEFAULT_MONITORED_WORDS];
    }
  } catch (err) {
    console.error('Error loading monitored words:', err);
  }
}

export function saveServerSecurity() {
  invalidateConfigVersionCache('serverSecurity');
  try {
    dataManager.saveServerSecurity(serverSecurity);
  } catch (err) {
    console.error('Error saving server security:', err);
  }
}

export function loadServerSecurity() {
  try {
    const parsed = dataManager.loadServerSecuritySync<Partial<ServerSecuritySettings>>(serverSecurity);
    if (parsed && typeof parsed === 'object') {
      serverSecurity = { ...serverSecurity, ...parsed };
    }
  } catch (err) {
    console.error('Error loading server security:', err);
  }
}

export function saveLikesSettings() {
  invalidateConfigVersionCache('appearance');
  try {
    dataManager.saveLikesSettings(likesSettings);
  } catch (err) {
    console.error('Error saving likes settings:', err);
  }
}

export function loadLikesSettings() {
  try {
    const parsed = dataManager.loadLikesSettingsSync<Partial<LikesThresholdSettings>>(likesSettings);
    if (parsed && typeof parsed === 'object') {
      likesSettings = { ...likesSettings, ...parsed };
    }
  } catch (err) {
    console.error('Error loading likes settings:', err);
  }
}

export function saveStaffMemos() {
  try {
    dataManager.saveStaffMemos(staffMemos);
  } catch (err) {
    console.error('Error saving staff memos:', err);
  }
}

export function loadStaffMemos() {
  try {
    const parsed = dataManager.loadStaffMemosSync<StaffMemo[]>(staffMemos);
    if (Array.isArray(parsed) && parsed.length > 0) {
      staffMemos = parsed;
    }
  } catch (err) {
    console.error('Error loading staff memos:', err);
  }
}

// Rooms list (Matching Screenshot 3 + Jail Room)
let chatRooms: ChatRoom[] = [
  { id: 'الغرفة العامة', name: 'الغرفة العامة Room (الرئيسية)', desc: 'ملتقى جميع الأعضاء والزوار', isPasswordProtected: false, voiceLimit: 33, activeVoiceCount: 0 },
  { id: 'السعودية', name: 'Room | السعودية', desc: 'فديتك ياااا السعودية 🇸🇦', isPasswordProtected: false, voiceLimit: 33, activeVoiceCount: 0 },
  { id: 'العراق', name: 'Room | العراق', desc: 'حياكم روم العراق 🇮🇶', isPasswordProtected: false, voiceLimit: 20, activeVoiceCount: 0 },
  { id: 'المسابقات', name: 'Room | المسابقات', desc: 'اكتب مسابقات وابدأ اللعب 🎯🔥', isPasswordProtected: false, voiceLimit: 40, activeVoiceCount: 0 },
  { id: 'خاص vip', name: 'غرفة VIP خاصة 🔒', desc: 'غرفة خاصة لكبار الشخصيات', isPasswordProtected: true, password: 'vip', voiceLimit: 10, activeVoiceCount: 0 },
  { id: 'صوت حسان برو', name: 'مجلس الصوت المباشر 🎙️', desc: 'صوت جماعي عالي النقاء', isPasswordProtected: false, voiceLimit: 30, activeVoiceCount: 0 },
  { id: 'سجن حسان برو', name: '🚔 سجن واحتجاز حسان برو', desc: 'غرفة توقيف المخالفين بقرار إداري صارم', isPasswordProtected: true, password: 'jail', voiceLimit: 50, activeVoiceCount: 0 }
];

export function saveChatRooms() {
  try {
    invalidateConfigVersionCache('rooms');
    dataManager.saveChatRooms(chatRooms);
    void sharedClusterStore.syncClusterRooms(chatRooms as unknown as Array<Record<string, unknown>>);
  } catch (err) {
    console.error('Error saving chat rooms:', err);
  }
}

export function loadChatRooms() {
  try {
    const parsed = dataManager.loadChatRoomsSync<ChatRoom[]>(chatRooms);
    if (Array.isArray(parsed) && parsed.length > 0) {
      chatRooms = parsed;
      invalidateConfigVersionCache('rooms');
    }
  } catch (err) {
    console.error('Error loading chat rooms:', err);
  }
}

export function saveRoomSettings(opts: { roomId?: string; skipClusterSync?: boolean } = {}) {
  try {
    dataManager.saveRoomSettings(roomSettingsMap);
    if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
      if (opts.roomId) {
        const val = roomSettingsMap[opts.roomId] || null;
        void sharedClusterStore.syncClusterRoomSettings(
          opts.roomId,
          val as unknown as Record<string, unknown> | null
        );
      } else {
        for (const [roomId, settings] of Object.entries(roomSettingsMap)) {
          void sharedClusterStore.syncClusterRoomSettings(
            roomId,
            settings as unknown as Record<string, unknown>
          );
        }
      }
    }
  } catch (err) {
    console.error('Error saving room settings:', err);
  }
}

export function loadRoomSettings() {
  try {
    const parsed = dataManager.loadRoomSettingsSync<Record<string, RoomSettings>>(roomSettingsMap);
    if (parsed && typeof parsed === 'object') {
      Object.assign(roomSettingsMap, parsed);
    }
  } catch (err) {
    console.error('Error loading room settings:', err);
  }
}

export function findRoomDefinition(roomInput?: string): ChatRoom | undefined {
  const clean = typeof roomInput === 'string' ? sanitizeText(roomInput) : '';
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  return (
    chatRooms.find((r) => r.id === clean) ||
    chatRooms.find((r) => r.id.trim().toLowerCase() === lower) ||
    chatRooms.find((r) => r.name.trim().toLowerCase() === lower)
  );
}

export function resolveCanonicalRoomId(roomInput?: string): string | null {
  const clean = typeof roomInput === 'string' ? sanitizeText(roomInput) : '';
  if (!clean) return null;
  if (clean === 'خارج الغرف') return 'خارج الغرف';
  const found = findRoomDefinition(clean);
  return found ? found.id : null;
}

// Server Security & Anti-Raid System
export interface ServerSecuritySettings {
  emergencyLockdown: boolean;
  guestsAllowed: boolean;
  blockExternalLinks: boolean;
  floodControlRate: number; // Max messages per 5 seconds
  marqueeTicker: string;
  // Automated IP Ban based on Filter Violations
  autoIpBanEnabled: boolean;
  autoIpBanThreshold: number; // e.g. 3 violations
  autoIpBanWindowMinutes: number; // e.g. within 10 minutes
  autoIpBanDurationMinutes: number; // 0 = permanent, 15, 60, 360, 1440, 10080 minutes
  // Geographic Access Restrictions
  geoRestrictionEnabled: boolean;
  geoRestrictionMode: 'blacklist' | 'whitelist';
  geoRestrictedCountries: string[]; // List of ISO country codes (e.g. ['YE', 'EG', 'SA']) or flag emojis
  geoBlockedCustomMessage: string;
  // Configurable Timeouts & Grace Periods (إعدادات المهلات وأوقات الانتظار)
  offlineGraceSeconds?: number; // مهلة انقطاع النت قبل اعتبار العضو غير متصل (نقطة رمادية)
  micGraceSeconds?: number; // مهلة الاحتفاظ بمقعد المايك عند انقطاع الاتصال
  awayDelaySeconds?: number; // مهلة التحول للحالة الصفراء (غائب) عند التشغيل في الخلفية
  reconnectBannerDelaySeconds?: number; // مهلة الانتظار قبل إظهار شريط إعادة الاتصال
  likeCooldownSeconds?: number; // مهلة الانتظار بين الإعجابات للعضو الواحد
  // Smart Waiting Room (غرفة الانتظار الذكية)
  waitingRoomMode?: 'off' | 'guests_only' | 'suspicious_only' | 'all_new';
  waitingRoomWelcomeMessage?: string;
  waitingRoomAutoApproveSeconds?: number;
}

let serverSecurity: ServerSecuritySettings = {
  emergencyLockdown: false,
  guestsAllowed: true,
  blockExternalLinks: true,
  floodControlRate: 3,
  marqueeTicker: '🦅 مرحباً بكم في حسان برو | شات العرب الصوتي والكتابي الأرقى | أهلاً وسهلاً بجميع الإخوة والأخوات 🌹',
  autoIpBanEnabled: true,
  autoIpBanThreshold: 3,
  autoIpBanWindowMinutes: 10,
  autoIpBanDurationMinutes: 60,
  geoRestrictionEnabled: false,
  geoRestrictionMode: 'blacklist',
  geoRestrictedCountries: [],
  geoBlockedCustomMessage: '🚫 نعتذر، الدخول غير متاح حالياً من منطقتك الجغرافية وفقاً لسياسة الأمان المتبعة في الدردشة.',
  offlineGraceSeconds: 60,
  micGraceSeconds: 90,
  awayDelaySeconds: 120,
  reconnectBannerDelaySeconds: 10,
  likeCooldownSeconds: 60,
  waitingRoomMode: 'off',
  waitingRoomWelcomeMessage: '⏳ أهلاً بك في غرفة الانتظار الذكية. يرجى الانتظار قليلاً ريثما يراجع طاقم الإدارة طلب دخولك.',
  waitingRoomAutoApproveSeconds: 0
};

function getPublicServerSecurity(sec: ServerSecuritySettings) {
  return {
    marqueeTicker: sec.marqueeTicker,
    guestsAllowed: sec.guestsAllowed,
    emergencyLockdown: sec.emergencyLockdown,
    blockExternalLinks: sec.blockExternalLinks,
    offlineGraceSeconds: sec.offlineGraceSeconds ?? 60,
    micGraceSeconds: sec.micGraceSeconds ?? 90,
    awayDelaySeconds: sec.awayDelaySeconds ?? 120,
    reconnectBannerDelaySeconds: sec.reconnectBannerDelaySeconds ?? 10,
    waitingRoomMode: sec.waitingRoomMode || 'off',
    waitingRoomWelcomeMessage: sec.waitingRoomWelcomeMessage || '',
    waitingRoomAutoApproveSeconds: sec.waitingRoomAutoApproveSeconds || 0
  };
}

// Staff Internal Memos & Notice Board
export interface StaffMemo {
  id: string;
  author: string;
  role: string;
  text: string;
  priority: 'low' | 'normal' | 'urgent';
  timestamp: number;
  timeFormatted: string;
}

let staffMemos: StaffMemo[] = [
  {
    id: 'memo-1',
    author: 'المدير العام',
    role: 'admin',
    text: 'الرجاء مراقبة غرفة المسابقات الليلة الساعة 9:00 مساءً لوجود فعاليات وتوزيع جوائز ومكافآت.',
    priority: 'urgent',
    timestamp: Date.now() - 3600000,
    timeFormatted: 'اليوم 08:30 م'
  },
  {
    id: 'memo-2',
    author: '★ ﺟﻨﺘﻞ ★',
    role: 'admin',
    text: 'تم حظر مستخدم كان يكرر نشر روابط إعلانات مخالفة على الخاص والتأكد من هدوء الغرف.',
    priority: 'normal',
    timestamp: Date.now() - 7200000,
    timeFormatted: 'اليوم 06:15 م'
  }
];

// Initialize all loaded configurations from Data Layer
loadMonitoredWords();
loadServerSecurity();
loadLikesSettings();
loadMessageRetentionLimits();
loadStaffMemos();
loadChatRooms();
loadRoomSettings();
loadRolePermissions();
loadGlobalAppearance();
loadGeneralWelcome();
loadEmblems();


// Note: Hydration of all collections is managed centrally via dataManager.onHydrated()


// Non-blocking compact async JSON mirror writer (prevents main-thread event loop stalls on large datasets)
const pendingLocalMirrorWrites = new Map<string, { payload: unknown; timer: NodeJS.Timeout | null }>();
const inFlightLocalMirrorPromises = new Set<Promise<void>>();

async function executeCompactLocalJsonWrite(localFile: string, payload: unknown): Promise<void> {
  try {
    const tmpFile = `${localFile}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmpFile, JSON.stringify(payload), 'utf8');
    await fs.promises.rename(tmpFile, localFile);
  } catch (err) {
    console.error(`Error writing async local JSON mirror (${path.basename(localFile)}):`, err);
  }
}

function shouldAllowCompactLocalJsonMirror(): boolean {
  if (dataManager.isCloudConnected()) return false;
  const hasPersistentDisk = Boolean(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);
  return resolveAllowEphemeralLocalFallback({
    isExternalConfigured: dataManager.isCloudConnected(),
    nodeEnv: process.env.NODE_ENV,
    hasPersistentDisk,
    allowEnvVar: process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK
  });
}

function scheduleCompactLocalJsonMirror(localFile: string, payload: unknown, immediate = false): void {
  if (!shouldAllowCompactLocalJsonMirror()) return;
  const existing = pendingLocalMirrorWrites.get(localFile);
  if (existing?.timer) {
    clearTimeout(existing.timer);
  }
  if (immediate) {
    pendingLocalMirrorWrites.delete(localFile);
    const p = executeCompactLocalJsonWrite(localFile, payload).finally(() => {
      inFlightLocalMirrorPromises.delete(p);
    });
    inFlightLocalMirrorPromises.add(p);
    return;
  }
  const timer = setTimeout(() => {
    const entry = pendingLocalMirrorWrites.get(localFile);
    pendingLocalMirrorWrites.delete(localFile);
    if (!entry) return;
    const p = executeCompactLocalJsonWrite(localFile, entry.payload).finally(() => {
      inFlightLocalMirrorPromises.delete(p);
    });
    inFlightLocalMirrorPromises.add(p);
  }, 50);
  if (typeof timer.unref === 'function') timer.unref();
  pendingLocalMirrorWrites.set(localFile, { payload, timer });
}

async function flushLocalJsonMirrors(): Promise<void> {
  const pending = Array.from(pendingLocalMirrorWrites.entries());
  pendingLocalMirrorWrites.clear();
  const writes: Promise<void>[] = [...inFlightLocalMirrorPromises];
  for (const [localFile, entry] of pending) {
    if (entry.timer) clearTimeout(entry.timer);
    writes.push(executeCompactLocalJsonWrite(localFile, entry.payload));
  }
  if (writes.length > 0) {
    await Promise.all(writes);
  }
}

// Monitoring events buffer & persistent audit log via Data Layer (محدود السعة بالذاكرة لحماية السيرفر)
let monitorLogs: MonitorEvent[] = [];
let auditSaveTimer: NodeJS.Timeout | null = null;
function saveAuditLogs(immediate = false) {
  if (immediate) {
    if (auditSaveTimer) {
      clearTimeout(auditSaveTimer);
      auditSaveTimer = null;
    }
    try {
      const boundedLogs = monitorLogs.slice(0, RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP);
      dataManager.saveAuditLogs(boundedLogs);
      if (!dataManager.isCloudConnected()) {
        const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
        const localFile = path.join(localDir, 'admin_audit_logs.json');
        scheduleCompactLocalJsonMirror(localFile, boundedLogs, true);
      }
    } catch (err) {
      console.error('Error saving persistent audit logs immediately:', err);
    }
    return;
  }
  if (auditSaveTimer) return;
  auditSaveTimer = setTimeout(() => {
    auditSaveTimer = null;
    try {
      const boundedLogs = monitorLogs.slice(0, RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP);
      dataManager.saveAuditLogs(boundedLogs);
      if (!dataManager.isCloudConnected()) {
        const localDir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname);
        const localFile = path.join(localDir, 'admin_audit_logs.json');
        scheduleCompactLocalJsonMirror(localFile, boundedLogs);
      }
    } catch (err) {
      console.error('Error saving persistent audit logs:', err);
    }
  }, 1000);
}

function loadAuditLogs() {
  try {
    const data = dataManager.loadAuditLogsSync<MonitorEvent[]>([]);
    if (Array.isArray(data)) {
      monitorLogs = data.slice(0, RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP);
      return;
    }
  } catch (err) {
    console.error('Error loading persistent audit logs:', err);
  }
  monitorLogs = [];
}
loadAuditLogs();

function logMonitorEvent(type: MonitorEvent['type'], description: string, actor: string, target?: string) {
  const event: MonitorEvent = {
    id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    type,
    description,
    actor,
    target,
    time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    timestamp: Date.now()
  };
  monitorLogs.unshift(event);
  if (monitorLogs.length > RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP) {
    monitorLogs.length = RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP;
  }
  saveAuditLogs();

  // Optimized Socket Payload: Only stream live audit logs to active admin/super/hassan staff
  users.forEach((u) => {
    if (isStaffUser(u)) {
      io.to(u.id).emit('monitorEvent', event);
    }
  });
}

// Profile Visitor Record structure (من نقر على صورتي وشاهد ملفي الشخصي وعدد المرات)
export interface ProfileVisitorRecord {
  username: string;
  displayName?: string;
  avatarUrl?: string;
  flag?: string;
  visitCount: number;
  lastVisitTime: number;
}

// Live Video Broadcast Session Structure (بث مباشر فيديو وصوت حقيقي للغرفة)
export interface RoomLiveBroadcast {
  broadcasterId: string;
  broadcasterUsername: string;
  broadcasterDisplayName?: string;
  broadcasterAvatar?: string;
  broadcasterFlag?: string;
  room: string;
  title: string;
  startedAt: number;
  viewers: string[];
  audioFallbackViewers?: string[];
  videoFallbackViewers?: string[];
}

// Global Active Live Broadcasts Map by room
const activeLiveBroadcasts: Map<string, RoomLiveBroadcast> = new Map();

function serializeLiveBroadcast(live: RoomLiveBroadcast | undefined) {
  if (!live) return null;
  return {
    broadcasterId: live.broadcasterId,
    broadcasterUsername: live.broadcasterUsername,
    broadcasterDisplayName: live.broadcasterDisplayName || live.broadcasterUsername,
    broadcasterAvatar: live.broadcasterAvatar,
    broadcasterFlag: live.broadcasterFlag,
    room: live.room,
    title: live.title,
    startedAt: live.startedAt,
    viewersCount: live.viewers.length
  };
}

const watchTogetherPullCooldown = new Map<string, number>();
const watchTogetherRoomSeq = new Map<string, number>();

function bumpWatchTogetherRoomSeq(roomId?: string): number {
  if (!roomId) return 0;
  const next = (watchTogetherRoomSeq.get(roomId) || 0) + 1;
  watchTogetherRoomSeq.set(roomId, next);
  return next;
}

function cleanupWatchTogetherHost(username?: string, onlyRoom?: string) {
  if (!username) return;
  const clearedRooms = clearWatchTogetherHost(username, onlyRoom);
  if (clearedRooms.length > 0) {
    saveWatchTogetherStates();
    for (const rId of clearedRooms) {
      bumpWatchTogetherRoomSeq(rId);
      void sharedClusterStore.syncClusterWatchTogether(rId, null);
      io.to(rId).emit('watchTogetherUpdated', {
        room: rId,
        videoId: '',
        title: '',
        isPlaying: false,
        positionSeconds: 0,
        updatedBy: '',
        hostUsername: '',
        hostDisplayName: '',
        updatedAt: Date.now()
      });
    }
  }
}

function cleanupUserLiveState(socketId: string, onlyRoom?: string, usernameHint?: string) {
  const resolvedUser = socketId ? users.find((u) => u.id === socketId) : undefined;
  const targetUsername = usernameHint || resolvedUser?.username;
  if (targetUsername) {
    cleanupWatchTogetherHost(targetUsername, onlyRoom);
    if (onlyRoom) {
      const prevQueue = getRaiseHandQueue(onlyRoom);
      if (prevQueue.some((e) => e.username.toLowerCase() === targetUsername.toLowerCase() || (socketId && e.userId === socketId))) {
        const nextQueue = removeRaiseHandRequest(onlyRoom, targetUsername);
        io.to(onlyRoom).emit('raiseHandQueueUpdated', { room: onlyRoom, queue: nextQueue });
      }
    } else {
      const clearedRooms = clearUserRaiseHandEverywhere(targetUsername);
      clearedRooms.forEach((r) => io.to(r).emit('raiseHandQueueUpdated', { room: r, queue: getRaiseHandQueue(r) }));
    }
  }
  if (!socketId) return;
  for (const [rId, live] of Array.from(activeLiveBroadcasts.entries())) {
    if (onlyRoom && rId !== onlyRoom) continue;
    if (live.broadcasterId === socketId) {
      activeLiveBroadcasts.delete(rId);
      void sharedClusterStore.deleteClusterLiveBroadcast(rId, live.broadcasterUsername);
      io.to(rId).emit('liveBroadcastEnded', {
        room: rId,
        broadcasterUsername: live.broadcasterUsername
      });
    } else if (live.viewers.includes(socketId)) {
      live.viewers = live.viewers.filter((id) => id !== socketId);
      const prevAudioCount = Array.isArray(live.audioFallbackViewers) ? live.audioFallbackViewers.length : 0;
      const prevVideoCount = Array.isArray(live.videoFallbackViewers) ? live.videoFallbackViewers.length : 0;
      if (Array.isArray(live.audioFallbackViewers)) {
        live.audioFallbackViewers = live.audioFallbackViewers.filter((id) => id !== socketId);
      }
      if (Array.isArray(live.videoFallbackViewers)) {
        live.videoFallbackViewers = live.videoFallbackViewers.filter((id) => id !== socketId);
      }
      void sharedClusterStore.publishClusterLiveViewerEvent('viewerLeave', rId, socketId, live);
      io.to(rId).emit('liveViewerCountUpdated', {
        room: rId,
        count: live.viewers.length
      });
      if (live.broadcasterId) {
        io.to(live.broadcasterId).emit('liveViewerLeft', { viewerId: socketId });
        if (prevAudioCount > 0 && (!live.audioFallbackViewers || live.audioFallbackViewers.length === 0)) {
          io.to(live.broadcasterId).emit('disableLiveAudioFallback');
        }
        if (prevVideoCount !== (live.videoFallbackViewers?.length || 0)) {
          const vCount = live.videoFallbackViewers?.length || 0;
          io.to(live.broadcasterId).emit('liveVideoFallbackDemand', {
            room: rId,
            needed: vCount > 0,
            count: vCount
          });
        }
      }
    }
  }
}

export interface ActivePrivateCallSession {
  callId: string;
  callerSocketId: string;
  callerUsername: string;
  calleeSocketId: string;
  calleeUsername: string;
  callType: 'audio' | 'video';
  accepted: boolean;
  createdAt: number;
  acceptedAt?: number;
  ringTimer?: ReturnType<typeof setTimeout>;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

const activePrivateCalls = new Map<string, ActivePrivateCallSession>();

function getActiveCallForUserOrSocket(socketId?: string, username?: string): ActivePrivateCallSession | undefined {
  const uLower = username?.trim().toLowerCase();
  for (const call of activePrivateCalls.values()) {
    if (socketId && (call.callerSocketId === socketId || call.calleeSocketId === socketId)) {
      return call;
    }
    if (uLower && (call.callerUsername.toLowerCase() === uLower || call.calleeUsername.toLowerCase() === uLower)) {
      return call;
    }
  }
  return undefined;
}

const loggedCallIds = new Set<string>();

function clearPrivateCallSession(callId: string, opts: { skipClusterSync?: boolean } = {}) {
  const existing = activePrivateCalls.get(callId);
  if (existing?.ringTimer) {
    clearTimeout(existing.ringTimer);
    existing.ringTimer = undefined;
  }
  if (existing?.disconnectTimer) {
    clearTimeout(existing.disconnectTimer);
    existing.disconnectTimer = undefined;
  }
  activePrivateCalls.delete(callId);
  if (!opts.skipClusterSync && existing) {
    void sharedClusterStore.deleteClusterPrivateCall(callId);
  }
  return existing;
}

function endActivePrivateCallForUser(socketId?: string, username?: string, reason?: string) {
  const existing = getActiveCallForUserOrSocket(socketId, username);
  if (!existing) return;
  clearPrivateCallSession(existing.callId);
  const uLow = username?.trim().toLowerCase();
  const isCaller = Boolean(
    (socketId && existing.callerSocketId === socketId) ||
    (uLow && existing.callerUsername.toLowerCase() === uLow)
  );
  const peerUsername = isCaller ? existing.calleeUsername : existing.callerUsername;
  const peerSocketId = isCaller ? existing.calleeSocketId : existing.callerSocketId;
  const peerUser =
    users.find((u) => u.username.toLowerCase() === peerUsername.toLowerCase()) ||
    (peerSocketId ? users.find((u) => u.id === peerSocketId) : undefined) ||
    sharedClusterStore
      .getRemotePresenceUsers<ConnectedUser>()
      .find(
        (u) =>
          (typeof u.username === 'string' && u.username.toLowerCase() === peerUsername.toLowerCase()) ||
          (peerSocketId && u.id === peerSocketId)
      );
  const destId = peerUser?.id || peerSocketId;
  if (destId && destId !== socketId) {
    io.to(destId).emit('pmCallEnded', {
      callId: existing.callId,
      fromId: socketId || (isCaller ? existing.callerSocketId : existing.calleeSocketId),
      fromUsername: isCaller ? existing.callerUsername : existing.calleeUsername,
      reason: reason || 'انتهت المكالمة الخاصة'
    });
  }
}

// Registered members store structure
export interface RegisteredMemberInfo {
  password: string;
  originalUsername?: string; // الاسم الأصلي الذي سجّل به العضو العضوية أول مرة (ثابت حتى لو تغيّر الاسم أو الزخرفة)
  registeredAt?: number; // وقت تسجيل العضوية لأول مرة لتمييز العضوية الأصلية الأقدم
  displayName?: string; // الزخرفة واسم العرض القابل للتعديل من الضبط بينما يبقى اسم التسجيل الأصلي ثابتاً للدخول
  role: 'hassan' | 'admin' | 'super' | 'member' | 'guest' | string;
  flag: string;
  flagNumber?: number;
  flagNumbersByFlag?: Record<string, number>;
  statusQuote: string;
  avatarUrl?: string;
  avatarFrame?: string;
  likes: number;
  points: number;
  honorBadge?: string;
  ipAddress?: string;
  ipHistory?: string[]; // All real IPs this member has logged in with (سجل جميع الايبيهات الحقيقية)
  deviceInfo?: string;
  deviceHistory?: string[]; // All devices used by this member
  deviceFingerprint?: string;
  fingerprintHistory?: string[]; // All device fingerprints associated with this account (e.g. mobile + desktop mode)
  nameColor?: string;
  textColor?: string;
  statusColor?: string;
  nameGradient?: string;
  profileBg?: string;
  memberBg?: string;
  memberBgAspect?: number;
  theme?: string;
  fontFamily?: string;
  fontWeight?: string;
  wallpaper?: string;
  bubbleStyle?: string;
  fontSize?: string;
  uiScalePercent?: number;
  nameBannerUrl?: string; // رابط البنر / السوابر المصور للعضو بمقاس 500x50
  giftBadges?: string[]; // قائمة أيقونات الهدايا والأوسمة التكريمية بجانب الاسم
  isPmDisabled?: boolean;
  isGhost?: boolean;
  isIncognito?: boolean;
  isJailed?: boolean;
  isBot?: boolean;
  royalEntryEnabled?: boolean;
  lastSeen?: number;
  visitors?: ProfileVisitorRecord[];
  engagement?: MemberEngagement;
  // Permanent user state synced with MongoDB
  ignoredUsers?: string[];
  starredMessages?: Array<{ id: string; username: string; displayName?: string; text: string; time: string }>;
  friends?: string[];
  pmPinnedUsers?: string[];
  pmMutedUsers?: string[];
  pmArchivedUsers?: string[];
  tokenVersion?: number;
  pmPrivacyMode?: 'all' | 'friends' | 'none';
  hideTypingAndRead?: boolean;
  batterySaver?: boolean;
  entranceEffectEnabled?: boolean;
  liveGiftOverlayEnabled?: boolean;
  securityQuestion?: string;
  securityAnswerHash?: string;
  storyHighlights?: Array<{ id: string; title: string; mediaUrl: string; mediaType: 'image' | 'video'; savedAt: number }>;
  archivedStories?: Array<{ id: string; title: string; mediaUrl: string; mediaType: 'image' | 'video'; createdAt: number; archivedAt: number }>;
  bookmarkedWallPosts?: string[];
  tempPerks?: Array<{ id: string; type: string; value: string; expiresAt: number }>;
  dailyStreak?: number;
  lastDailyRewardDate?: string;
  pendingWarnings?: Array<{ id: string; from: string; text: string; createdAt: number }>;
  pendingWarningReplies?: Array<{ id: string; from: string; avatarUrl?: string; flag?: string; replyText: string; time: string; createdAt: number }>;
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

const initialEnvAdminPass = getEnvAdminPassword();
const registeredMembers: Record<string, RegisteredMemberInfo> = {
  'admin': {
    password: initialEnvAdminPass ? hashPassword(initialEnvAdminPass) : '',
    role: 'hassan',
    flag: '👑',
    statusQuote: 'مدير عام شات حسان برو 🦅',
    avatarUrl: '',
    likes: 10000,
    points: 2000000,
    honorBadge: '👑 المدير التنفيذي',
    nameBannerUrl: '',
    giftBadges: [],
    ipAddress: '127.0.0.1',
    deviceInfo: 'كمبيوتر / هاتف ذكي',
    deviceFingerprint: 'FP-ADMIN-ORIGIN',
    tokenVersion: 1,
    engagement: {
      activeTimeMinutes: 120,
      messagesSent: 50,
      wallPostsCount: 10,
      micTimeMinutes: 45,
      starsLevel: 5,
      progressPercent: 100
    }
  }
};

function syncAdminEnvPassword() {
  const envPass = getEnvAdminPassword();
  if (registeredMembers['admin']) {
    registeredMembers['admin'].role = 'hassan';
    if (envPass) {
      registeredMembers['admin'].password = hashPassword(envPass);
    }
  }
}

function isAdminClaimRequired(): boolean {
  if (getEnvAdminPassword().length > 0) return false;
  const adminEntry = getRegisteredMember('admin')?.member;
  return !adminEntry || !adminEntry.password;
}

// Self-healing O(1) lowercase index for registeredMembers
const regMemberLowerKeyMap = new Map<string, string>();

export function getRegisteredMember(username?: string): { key: string; member: RegisteredMemberInfo } | null {
  if (!username) return null;
  const clean = username.trim();
  if (registeredMembers[clean]) {
    regMemberLowerKeyMap.set(clean.toLowerCase(), clean);
    return { key: clean, member: registeredMembers[clean] };
  }
  const lower = clean.toLowerCase();
  const cachedKey = regMemberLowerKeyMap.get(lower);
  if (cachedKey && registeredMembers[cachedKey]) {
    return { key: cachedKey, member: registeredMembers[cachedKey] };
  }
  for (const k of Object.keys(registeredMembers)) {
    if (k.toLowerCase() === lower) {
      regMemberLowerKeyMap.set(lower, k);
      return { key: k, member: registeredMembers[k] };
    }
  }
  regMemberLowerKeyMap.delete(lower);
  return null;
}

export function getRegisteredMemberByDisplayName(displayName?: string): { key: string; member: RegisteredMemberInfo } | null {
  if (!displayName) return null;
  const lower = displayName.trim().toLowerCase();
  if (!lower) return null;
  for (const [k, member] of Object.entries(registeredMembers)) {
    if (member.displayName && member.displayName.trim().toLowerCase() === lower && k.toLowerCase() !== lower) {
      return { key: k, member };
    }
  }
  return null;
}

export function getRegisteredMemberByOriginalUsername(originalName?: string): { key: string; member: RegisteredMemberInfo } | null {
  if (!originalName) return null;
  const lower = originalName.trim().toLowerCase();
  if (!lower) return null;
  for (const [k, member] of Object.entries(registeredMembers)) {
    if (member.originalUsername && member.originalUsername.trim().toLowerCase() === lower) {
      return { key: k, member };
    }
  }
  return null;
}

export function resolveUserDisplayName(username?: string, fallbackDisplayName?: string): string {
  if (!username) return fallbackDisplayName || '';
  const lower = username.trim().toLowerCase();
  const live = users.find((u) => u.username.toLowerCase() === lower);
  const reg = getRegisteredMember(username)?.member;
  return live?.displayName || reg?.displayName || fallbackDisplayName || username;
}

function getPresenceSnapshot(): ConnectedUser[] {
  const byUsername = new Map<string, ConnectedUser>();
  for (const remoteUser of sharedClusterStore.getRemotePresenceUsers<ConnectedUser>()) {
    if (!remoteUser?.username) continue;
    const key = remoteUser.username.trim().toLowerCase();
    const existing = byUsername.get(key);
    if (!existing || (remoteUser.lastActiveTime || 0) >= (existing.lastActiveTime || 0)) {
      byUsername.set(key, remoteUser);
    }
  }
  for (const user of users) {
    const key = user.username.trim().toLowerCase();
    const existing = byUsername.get(key);
    if (!existing || (user.lastActiveTime || 0) >= (existing.lastActiveTime || 0)) {
      byUsername.set(key, user);
    }
  }
  return Array.from(byUsername.values());
}

let pendingClusterPresenceSyncTimer: NodeJS.Timeout | null = null;
function scheduleClusterPresenceSync() {
  if (sharedClusterStore.getStatus().clusterMode !== 'redis') return;
  if (pendingClusterPresenceSyncTimer) return;
  pendingClusterPresenceSyncTimer = setTimeout(() => {
    pendingClusterPresenceSyncTimer = null;
    const localSnapshot = users.map((u) => toPublicConnectedUser(u, { includePii: false }) as unknown as Record<string, unknown>);
    void sharedClusterStore.syncClusterPresence(localSnapshot);
  }, 150);
  pendingClusterPresenceSyncTimer.unref?.();
}

function serializeRegisteredMemberSummary(
  username: string,
  m: RegisteredMemberInfo,
  opts: {
    presenceByLower: Map<string, ConnectedUser>;
    viewerLevel: number;
    viewerSocketId?: string;
    recipientLower: string;
    canViewSensitivePii: boolean;
    nowTs: number;
  }
) {
  const lowerName = username.trim().toLowerCase();
  const onlineUser = opts.presenceByLower.get(lowerName);
  const isSelf = Boolean(
    (onlineUser && opts.viewerSocketId && onlineUser.id === opts.viewerSocketId) ||
    (opts.recipientLower && opts.recipientLower === lowerName)
  );
  const isGhostTarget = Boolean(onlineUser?.isGhost);
  const ghostLevel = onlineUser ? getRoleLevel(onlineUser.role) : getRoleLevel(m.role);
  const canSeeGhost = isSelf || opts.viewerLevel >= ghostLevel;
  const isVisibleOnline = Boolean(onlineUser && (!isGhostTarget || canSeeGhost));

  const presenceState: 'online' | 'away' | 'offline' =
    isVisibleOnline && onlineUser!.presenceState !== 'offline' ? (onlineUser!.presenceState || 'online') : 'offline';
  const isActuallyVisible = Boolean(isVisibleOnline && presenceState !== 'offline');
  const includePii = opts.canViewSensitivePii || isSelf;
  const allIps = includePii
    ? Array.from(new Set([
        ...(onlineUser?.ipAddress && onlineUser.ipAddress !== '192.168.1.100' ? [onlineUser.ipAddress] : []),
        ...(m.ipAddress && m.ipAddress !== '192.168.1.100' ? [m.ipAddress] : []),
        ...(Array.isArray(m.ipHistory) ? m.ipHistory.filter((ip) => ip && ip !== '192.168.1.100') : [])
      ]))
    : [];

  const primaryIp = onlineUser?.ipAddress || m.ipAddress || allIps[0] || '';
  const primaryFp = onlineUser?.deviceFingerprint || m.deviceFingerprint || '';
  const mStatus = findActiveMuteMatch(username, primaryIp, primaryFp);

  return {
    username,
    displayName: onlineUser?.displayName || m.displayName || username,
    role: m.role,
    flag: m.flag,
    flagNumber: onlineUser?.flagNumber || m.flagNumber || m.flagNumbersByFlag?.[m.flag || '🇾🇪'] || assignOrGetFlagNumber(username, m.flag || '🇾🇪'),
    statusQuote: m.statusQuote || 'عضو في حسان برو',
    statusColor: onlineUser ? (onlineUser.statusColor || undefined) : (m.statusColor || undefined),
    nameColor: onlineUser ? (onlineUser.nameColor || undefined) : (m.nameColor || undefined),
    nameGradient: onlineUser ? (onlineUser.nameGradient || undefined) : (m.nameGradient || undefined),
    avatarUrl: onlineUser?.avatarUrl ?? m.avatarUrl,
    avatarFrame: onlineUser?.avatarFrame ?? m.avatarFrame ?? '',
    memberBg: onlineUser?.memberBg ?? m.memberBg ?? onlineUser?.profileBg ?? m.profileBg ?? '',
    profileBg: onlineUser?.profileBg ?? m.profileBg ?? m.memberBg ?? '',
    memberBgAspect: onlineUser?.memberBgAspect ?? m.memberBgAspect,
    likes: m.likes || 0,
    points: m.points || 0,
    honorBadge: m.honorBadge,
    nameBannerUrl: onlineUser?.nameBannerUrl || m.nameBannerUrl || '',
    giftBadges: onlineUser?.giftBadges || m.giftBadges || [],
    ...(includePii ? {
      ipAddress: primaryIp || 'غير متوفر',
      ipHistory: allIps,
      deviceInfo: onlineUser?.deviceInfo || m.deviceInfo || 'جهاز ذكي',
      deviceFingerprint: primaryFp || 'FP-DEV-DEFAULT'
    } : {
      ipHistory: [] as string[]
    }),
    isTextMuted: Boolean(onlineUser?.isTextMuted || m.isJailed || mStatus.muteText),
    isVoiceMutedByAdmin: Boolean(onlineUser?.isVoiceMutedByAdmin || m.isJailed || mStatus.muteVoice),
    isJailed: Boolean(m.isJailed || jailedUsernames.has(lowerName)),
    isPmDisabled: Boolean(onlineUser?.isPmDisabled ?? m.isPmDisabled),
    royalEntryEnabled: Boolean(onlineUser?.royalEntryEnabled ?? m.royalEntryEnabled),
    isOnline: isActuallyVisible,
    isGhost: isActuallyVisible && isGhostTarget ? true : undefined,
    presenceState,
    currentRoom: isActuallyVisible ? onlineUser!.room : 'خارج الغرف',
    lastSeen: isActuallyVisible ? opts.nowTs : (m.lastSeen || opts.nowTs - 3600000),
    engagement: m.engagement || getDefaultEngagement()
  };
}

export function getAllRegisteredMembersPayload(
  viewerLevel: number = 0,
  viewerSocketId?: string,
  viewerRole?: string,
  precomputedPresenceMap?: Map<string, ConnectedUser>,
  allowPublicGuestView: boolean = false
) {
  if (viewerLevel <= 0 && !viewerSocketId && !allowPublicGuestView) return [];
  const recipientUser = viewerSocketId ? findSocketUser(viewerSocketId) : undefined;
  const effectiveLevel = recipientUser ? getRoleLevel(recipientUser.role) : viewerLevel;
  const effectiveRole = recipientUser?.role || viewerRole || '';
  if (!recipientUser && !allowPublicGuestView && effectiveLevel <= 0) return [];

  const canViewSensitivePii = Boolean(
    recipientUser && (
      isSupremeHassan(recipientUser) ||
      (effectiveRole && (
        hasPermission(effectiveRole, 'canAccessControlPanel') ||
        hasPermission(effectiveRole, 'canRevealNicks')
      ))
    )
  );

  // Build O(1) presence lookup map once per call instead of O(R * C) linear scans
  let presenceByLower = precomputedPresenceMap;
  if (!presenceByLower) {
    presenceByLower = new Map<string, ConnectedUser>();
    for (const u of getPresenceSnapshot()) {
      presenceByLower.set(u.username.trim().toLowerCase(), u);
    }
  }

  const recipientLower = recipientUser ? recipientUser.username.trim().toLowerCase() : '';
  const nowTs = Date.now();
  const entries = Object.entries(registeredMembers);
  const result = new Array(entries.length);

  for (let i = 0; i < entries.length; i++) {
    const [username, m] = entries[i];
    result[i] = serializeRegisteredMemberSummary(username, m, {
      presenceByLower,
      viewerLevel: effectiveLevel,
      viewerSocketId,
      recipientLower,
      canViewSensitivePii,
      nowTs
    });
  }
  return result;
}

const subscribedRegMembersSockets = new Set<string>();
let pendingRegMembersTimer: NodeJS.Timeout | null = null;
function executeBroadcastAllRegisteredMembers() {
  if (subscribedRegMembersSockets.size === 0) return;

  const allPresence = getPresenceSnapshot();
  const presenceMap = new Map<string, ConnectedUser>();
  for (const u of allPresence) {
    presenceMap.set(u.username.trim().toLowerCase(), u);
  }
  const socketToUser = new Map<string, ConnectedUser>();
  for (const u of users) socketToUser.set(u.id, u);
  for (const [sid, au] of adminPanelUsers.entries()) socketToUser.set(sid, au);

  const sharedPublicMembers = getAllRegisteredMembersPayload(10, undefined, 'member', presenceMap, true);
  const sharedStaffMembers = getAllRegisteredMembersPayload(100, undefined, 'admin', presenceMap);
  const sharedPublicSig = computeVersionHash(sharedPublicMembers);
  const sharedStaffSig = computeVersionHash(sharedStaffMembers);
  const baseVersion = getRegisteredMembersVersionString();

  for (const socketId of Array.from(subscribedRegMembersSockets)) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) {
      subscribedRegMembersSockets.delete(socketId);
      continue;
    }
    const recipient = socketToUser.get(socketId);
    if (!recipient) {
      if (lastRegMembersSigBySocket.get(s) !== sharedPublicSig) {
        lastRegMembersSigBySocket.set(s, sharedPublicSig);
        s.emit('allRegisteredMembers', sharedPublicMembers);
        s.emit('registeredMembersMeta', { version: `${baseVersion}:pub`, count: sharedPublicMembers.length });
      }
      continue;
    }
    const viewerLevel = getRoleLevel(recipient.role);
    const canSeeStaffPii = Boolean(
      isSupremeHassan(recipient) ||
      hasPermission(recipient.role, 'canAccessControlPanel') ||
      hasPermission(recipient.role, 'canRevealNicks')
    );
    const versionTag = `${baseVersion}:${canSeeStaffPii ? 'staff' : 'pub'}`;
    const hasGhostVisible = Boolean(recipient.isGhost && presenceMap.get(recipient.username.trim().toLowerCase())?.id === socketId);
    if (hasGhostVisible) {
      const customPayload = getAllRegisteredMembersPayload(viewerLevel, socketId, recipient.role, presenceMap);
      const customSig = computeVersionHash(customPayload);
      if (lastRegMembersSigBySocket.get(s) !== customSig) {
        lastRegMembersSigBySocket.set(s, customSig);
        s.emit('allRegisteredMembers', customPayload);
        s.emit('registeredMembersMeta', { version: versionTag, count: customPayload.length });
      }
    } else {
      const sig = canSeeStaffPii ? sharedStaffSig : sharedPublicSig;
      if (lastRegMembersSigBySocket.get(s) !== sig) {
        lastRegMembersSigBySocket.set(s, sig);
        const payloadToSend = canSeeStaffPii ? sharedStaffMembers : sharedPublicMembers;
        s.emit('allRegisteredMembers', payloadToSend);
        s.emit('registeredMembersMeta', { version: versionTag, count: payloadToSend.length });
      }
    }
  }
}

export function broadcastAllRegisteredMembers() {
  const delayMs = Math.max(0, Math.min(300, chatQualitySettings.broadcastThrottleMs || 0));
  if (delayMs === 0) {
    executeBroadcastAllRegisteredMembers();
    return;
  }
  if (pendingRegMembersTimer) return;
  pendingRegMembersTimer = setTimeout(() => {
    pendingRegMembersTimer = null;
    executeBroadcastAllRegisteredMembers();
  }, delayMs);
}

export function emitRegisteredMemberDelta(
  type: 'upsert' | 'delete',
  targetUsername: string,
  opts?: { previousUsername?: string }
) {
  const cleanTarget = String(targetUsername || '').trim();
  if (!cleanTarget) return;
  const totalCount = Object.keys(registeredMembers).length;
  const baseVersion = getRegisteredMembersVersionString();

  if (subscribedRegMembersSockets.size === 0) return;

  if (type === 'delete') {
    for (const socketId of Array.from(subscribedRegMembersSockets)) {
      const s = io.sockets.sockets.get(socketId);
      if (!s) {
        subscribedRegMembersSockets.delete(socketId);
        continue;
      }
      lastRegMembersSigBySocket.delete(s);
      s.emit('registeredMemberDelta', {
        type: 'delete',
        username: cleanTarget,
        ...(opts?.previousUsername ? { previousUsername: opts.previousUsername } : {}),
        count: totalCount
      });
    }
    return;
  }

  const regFound = getRegisteredMember(cleanTarget);
  if (!regFound) {
    emitRegisteredMemberDelta('delete', cleanTarget, opts);
    return;
  }

  const targetKey = regFound.key;
  const targetMember = regFound.member;
  const targetLower = targetKey.trim().toLowerCase();
  const presenceMap = new Map<string, ConnectedUser>();
  for (const u of getPresenceSnapshot()) {
    presenceMap.set(u.username.trim().toLowerCase(), u);
  }
  const nowTs = Date.now();
  const socketToUser = new Map<string, ConnectedUser>();
  for (const u of users) socketToUser.set(u.id, u);
  for (const [sid, au] of adminPanelUsers.entries()) socketToUser.set(sid, au);

  const sharedPublicEntry = serializeRegisteredMemberSummary(targetKey, targetMember, {
    presenceByLower: presenceMap,
    viewerLevel: 10,
    recipientLower: '',
    canViewSensitivePii: false,
    nowTs
  });
  const sharedStaffEntry = serializeRegisteredMemberSummary(targetKey, targetMember, {
    presenceByLower: presenceMap,
    viewerLevel: 100,
    recipientLower: '',
    canViewSensitivePii: true,
    nowTs
  });

  for (const socketId of Array.from(subscribedRegMembersSockets)) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) {
      subscribedRegMembersSockets.delete(socketId);
      continue;
    }
    lastRegMembersSigBySocket.delete(s);
    const recipient = socketToUser.get(socketId);
    if (!recipient) {
      s.emit('registeredMemberDelta', {
        type: 'upsert',
        member: sharedPublicEntry,
        ...(opts?.previousUsername ? { previousUsername: opts.previousUsername } : {}),
        count: totalCount
      });
      s.emit('registeredMembersMeta', { version: `${baseVersion}:pub`, count: totalCount });
      continue;
    }
    const canSeeStaffPii = Boolean(
      isSupremeHassan(recipient) ||
      hasPermission(recipient.role, 'canAccessControlPanel') ||
      hasPermission(recipient.role, 'canRevealNicks')
    );
    const viewerLevel = getRoleLevel(recipient.role);
    const recipientLower = recipient.username.trim().toLowerCase();
    const isSelfTarget = recipientLower === targetLower;
    const memberPayload = isSelfTarget
      ? serializeRegisteredMemberSummary(targetKey, targetMember, {
          presenceByLower: presenceMap,
          viewerLevel,
          viewerSocketId: socketId,
          recipientLower,
          canViewSensitivePii: canSeeStaffPii,
          nowTs
        })
      : canSeeStaffPii
        ? sharedStaffEntry
        : sharedPublicEntry;

    s.emit('registeredMemberDelta', {
      type: 'upsert',
      member: memberPayload,
      ...(opts?.previousUsername ? { previousUsername: opts.previousUsername } : {}),
      count: totalCount
    });
    s.emit('registeredMembersMeta', {
      version: `${baseVersion}:${canSeeStaffPii ? 'staff' : 'pub'}`,
      count: totalCount
    });
  }
}

// Connected live users store (الأعضاء الفعليون المتواجدون فقط بدون وهمي)
const users: ConnectedUser[] = [];
// Auxiliary sockets opened in standalone /admin tabs so they never displace active chat tabs
const adminPanelUsers = new Map<string, ConnectedUser>();

export function findSocketUser(socketId: string): ConnectedUser | undefined {
  return users.find((u) => u.id === socketId) || adminPanelUsers.get(socketId);
}

// Strip sensitive auth token & private device PII before sending user objects to clients
function toPublicConnectedUser(
  u: ConnectedUser,
  options: { includePii?: boolean } = {}
): ConnectedUser {
  const { includePii = false } = options;
  const {
    sessionToken: _strippedToken,
    ipAddress,
    ip,
    deviceInfo,
    deviceFingerprint,
    _lastGiftSentAt: _strippedGiftAt,
    _lastReportAt: _strippedReportAt,
    _lastPointsTransferAt: _strippedTxAt,
    _visitCooldowns: _strippedVisits,
    ...publicFields
  } = u;
  return {
    ...publicFields,
    ...(includePii
      ? {
          ...(ipAddress ? { ipAddress } : {}),
          ...(ip ? { ip } : {}),
          ...(deviceInfo ? { deviceInfo } : {}),
          ...(deviceFingerprint ? { deviceFingerprint } : {})
        }
      : {})
  };
}

// Lean lobby roster projection omitting heavy cosmetic/profile/list fields not rendered pre-login
function toPublicLobbyPreviewUser(u: ConnectedUser): Partial<ConnectedUser> {
  return {
    id: u.id,
    username: u.username,
    ...(u.displayName ? { displayName: u.displayName } : {}),
    room: u.room,
    ...(u.presenceState ? { presenceState: u.presenceState } : {}),
    ...(u.avatarUrl ? { avatarUrl: u.avatarUrl } : {}),
    ...(u.avatarSeed ? { avatarSeed: u.avatarSeed } : {}),
    ...(u.nameBannerUrl ? { nameBannerUrl: u.nameBannerUrl } : {}),
    ...(u.nameColor ? { nameColor: u.nameColor } : {}),
    ...(u.nameGradient ? { nameGradient: u.nameGradient } : {}),
    ...(u.statusQuote ? { statusQuote: u.statusQuote } : {}),
    ...(u.statusColor ? { statusColor: u.statusColor } : {}),
    flag: u.flag,
    ...(typeof u.flagNumber === 'number' ? { flagNumber: u.flagNumber } : {}),
    role: u.role,
    isVoice: Boolean(u.isVoice),
    micSlot: u.micSlot ?? null,
    isMuted: Boolean(u.isMuted),
    isSpeaking: Boolean(u.isSpeaking),
    ...(u.isBot ? { isBot: true } : {}),
    ...(u.isGhost ? { isGhost: true } : {}),
    ...(typeof u.joinedAt === 'number' ? { joinedAt: u.joinedAt } : {}),
    ...(typeof u.lastActiveTime === 'number' ? { lastActiveTime: u.lastActiveTime } : {})
  };
}

const pendingRoomBroadcastTimers = new Map<string, NodeJS.Timeout>();
let pendingAllUsersTimer: NodeJS.Timeout | null = null;
const lastRegMembersSigBySocket = new WeakMap<SocketIOSocket, string>();
const lastAllUsersSigBySocket = new WeakMap<SocketIOSocket, string>();
const lastOnlineCountBySocket = new WeakMap<SocketIOSocket, number>();

export function sendRoomUsersSnapshot(targetSocket: SocketIOSocket, room: string) {
  if (!targetSocket || !room) return;
  const socketId = targetSocket.id;
  const roomUsersList = users.filter((u) => u.room === room && (u.presenceState !== 'offline' || u.isBot));
  const recipient = roomUsersList.find((u) => u.id === socketId) || findSocketUser(socketId);
  const viewerLevel = recipient ? getRoleLevel(recipient.role) : 0;
  const viewerIsStaff = Boolean(recipient && isStaffUser(recipient));
  const filtered = roomUsersList
    .filter((u) => {
      if (!u.isGhost) return true;
      if (u.id === socketId) return true;
      return viewerLevel >= getRoleLevel(u.role);
    })
    .map((u) => toPublicConnectedUser(u, { includePii: viewerIsStaff || u.id === socketId }));
  targetSocket.emit('roomUsers', {
    room,
    users: filtered
  });
}

export function emitRoomPresenceDelta(
  room: string,
  type: 'join' | 'leave' | 'update',
  targetUser: ConnectedUser,
  excludeSocketId?: string
) {
  if (!room || room === 'خارج الغرف' || room === WAITING_ROOM_ID || !targetUser || !targetUser.username) return;
  const socketsInRoom = io.sockets.adapter.rooms.get(room);
  if (!socketsInRoom) return;
  const targetGhostLevel = getRoleLevel(targetUser.role);
  for (const socketId of socketsInRoom) {
    if (excludeSocketId && socketId === excludeSocketId) continue;
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const recipient = users.find((u) => u.id === socketId) || findSocketUser(socketId);
    const viewerLevel = recipient ? getRoleLevel(recipient.role) : 0;
    const viewerIsStaff = Boolean(recipient && isStaffUser(recipient));
    if (targetUser.isGhost && targetUser.id !== socketId && viewerLevel < targetGhostLevel) {
      continue;
    }
    s.emit('roomPresenceDelta', {
      room,
      type,
      user: toPublicConnectedUser(targetUser, { includePii: viewerIsStaff || targetUser.id === socketId })
    });
  }
}

function executeBroadcastRoomUsers(room: string) {
  if (!room) return;
  const roomUsersList = users.filter((u) => u.room === room && (u.presenceState !== 'offline' || u.isBot));
  const socketsInRoom = io.sockets.adapter.rooms.get(room);
  if (!socketsInRoom) return;

  const roomUserById = new Map<string, ConnectedUser>();
  for (const u of roomUsersList) {
    roomUserById.set(u.id, u);
  }

  for (const socketId of socketsInRoom) {
    const s = io.sockets.sockets.get(socketId);
    if (!s) continue;
    const recipient = roomUserById.get(socketId) || findSocketUser(socketId);
    const viewerLevel = recipient ? getRoleLevel(recipient.role) : 0;
    const viewerIsStaff = Boolean(recipient && isStaffUser(recipient));
    const filtered = roomUsersList
      .filter((u) => {
        if (!u.isGhost) return true;
        if (u.id === socketId) return true; // Self can always see themselves
        const targetGhostLevel = getRoleLevel(u.role);
        return viewerLevel >= targetGhostLevel;
      })
      .map((u) => toPublicConnectedUser(u, { includePii: viewerIsStaff || u.id === socketId }));
    s.emit('roomUsers', {
      room,
      users: filtered
    });
  }
}

// Broadcast room users with Ghost login privacy filtering, PII sanitization, & burst coalescing:
export function broadcastRoomUsers(room: string) {
  if (!room) return;
  const delayMs = Math.max(0, Math.min(300, chatQualitySettings.broadcastThrottleMs || 0));
  if (delayMs === 0) {
    executeBroadcastRoomUsers(room);
    return;
  }
  if (pendingRoomBroadcastTimers.has(room)) return;
  const timer = setTimeout(() => {
    pendingRoomBroadcastTimers.delete(room);
    executeBroadcastRoomUsers(room);
  }, delayMs);
  pendingRoomBroadcastTimers.set(room, timer);
}

function executeBroadcastAllUsers() {
  scheduleClusterPresenceSync();
  const allPresence = getPresenceSnapshot();
  const socketToUser = new Map<string, ConnectedUser>();
  for (const u of users) socketToUser.set(u.id, u);
  for (const [sid, au] of adminPanelUsers.entries()) socketToUser.set(sid, au);

  for (const [socketId, s] of io.sockets.sockets.entries()) {
    const recipient = socketToUser.get(socketId);
    const viewerLevel = recipient ? getRoleLevel(recipient.role) : 0;
    const viewerIsStaff = Boolean(recipient && isStaffUser(recipient));
    const filtered = allPresence
      .filter((u) => {
        if (u.isInWaitingRoom && u.id !== socketId && !viewerIsStaff) return false;
        if (!u.isGhost) return true;
        if (u.id === socketId) return true; // Self can always see themselves
        const targetGhostLevel = getRoleLevel(u.role);
        return viewerLevel >= targetGhostLevel;
      })
      .map((u) => toPublicConnectedUser(u, { includePii: viewerIsStaff || u.id === socketId }));

    const allUsersSig = computeVersionHash(filtered);
    if (lastAllUsersSigBySocket.get(s) !== allUsersSig) {
      lastAllUsersSigBySocket.set(s, allUsersSig);
      s.emit('allUsers', filtered);
    }

    const onlineCount = filtered.filter((u) => u.presenceState !== 'offline').length;
    if (lastOnlineCountBySocket.get(s) !== onlineCount) {
      lastOnlineCountBySocket.set(s, onlineCount);
      s.emit('onlineCountUpdated', onlineCount);
    }
  }
}

// Broadcast global presence snapshot with Ghost login privacy filtering, PII sanitization, coalescing, & hash deduplication
export function broadcastAllUsers() {
  const delayMs = Math.max(0, Math.min(300, chatQualitySettings.broadcastThrottleMs || 0));
  if (delayMs === 0) {
    executeBroadcastAllUsers();
    return;
  }
  if (pendingAllUsersTimer) return;
  pendingAllUsersTimer = setTimeout(() => {
    pendingAllUsersTimer = null;
    executeBroadcastAllUsers();
  }, delayMs);
}

export function emitPresenceDelta(type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) {
  if (!targetUser || !targetUser.username) return;
  scheduleClusterPresenceSync();
  const socketToUser = new Map<string, ConnectedUser>();
  for (const u of users) socketToUser.set(u.id, u);
  for (const [sid, au] of adminPanelUsers.entries()) socketToUser.set(sid, au);

  const allPresence = getPresenceSnapshot();
  const targetLevel = getRoleLevel(targetUser.role);
  for (const [socketId, s] of io.sockets.sockets.entries()) {
    const recipient = socketToUser.get(socketId);
    const viewerLevel = recipient ? getRoleLevel(recipient.role) : 0;
    const viewerIsStaff = Boolean(recipient && isStaffUser(recipient));
    if (targetUser.isInWaitingRoom && type !== 'leave' && targetUser.id !== socketId && !viewerIsStaff) {
      continue;
    }
    if (targetUser.isGhost && targetUser.id !== socketId && viewerLevel < targetLevel) {
      continue;
    }
    s.emit('presenceDelta', {
      type,
      user: toPublicConnectedUser(targetUser, { includePii: viewerIsStaff || targetUser.id === socketId })
    });
    const visibleOnlineCount = allPresence.filter((u) => {
      if (u.presenceState === 'offline') return false;
      if (u.isInWaitingRoom && u.id !== socketId && !viewerIsStaff) return false;
      if (!u.isGhost || u.id === socketId) return true;
      return viewerLevel >= getRoleLevel(u.role);
    }).length;
    if (lastOnlineCountBySocket.get(s) !== visibleOnlineCount) {
      lastOnlineCountBySocket.set(s, visibleOnlineCount);
      s.emit('onlineCountUpdated', visibleOnlineCount);
    }
  }
}

// IP Address & Device Fingerprint to accounts / nicknames mapping (كشف النكات والآي بي وبصمة الجهاز)
const ipToAccountsMap: Map<string, Set<string>> = new Map();
const ipToDeviceMap: Map<string, string> = new Map();
const ipToCountryMap: Map<string, string> = new Map();
const ipToFingerprintMap: Map<string, string> = new Map();
const fingerprintToAccountsMap: Map<string, Set<string>> = new Map();

function indexFingerprintAccount(fp: string | undefined, accountName: string) {
  if (!fp || fp === 'FP-DEV-STANDARD' || !accountName) return;
  const trimmed = fp.trim();
  if (!trimmed) return;
  const cleanName = accountName.trim();
  if (!cleanName) return;

  const addMapping = (key: string) => {
    if (!key || key.length < 3) return;
    if (!fingerprintToAccountsMap.has(key)) {
      fingerprintToAccountsMap.set(key, new Set<string>());
    }
    fingerprintToAccountsMap.get(key)!.add(cleanName);
  };

  addMapping(trimmed);

  const uid = getPersistentUid(trimmed);
  if (uid) {
    addMapping(`UID:${uid}`);
  }

  const core = getHardwareCore(trimmed);
  if (core) {
    addMapping(`CORE:${core}`);
    addMapping(core);
  }

  const crossHw = getCrossBrowserHwId(trimmed);
  if (crossHw && crossHw !== 'hwerr') {
    addMapping(`HW:${crossHw}`);
  }

  const comps = parseFingerprintComponents(trimmed);
  if (comps) {
    if (comps.webglHash && comps.audioHash && comps.webglHash !== 'wglerr' && comps.audioHash !== 'auderr') {
      addMapping(`HARDWARE:${comps.os}_${comps.cores}_${comps.webglHash}_${comps.audioHash}`);
    }
    if (comps.webglHash && comps.webglHash !== 'wglerr' && comps.webglHash !== 'nowgl') {
      addMapping(`GPU:${comps.os}_${comps.webglHash}`);
    }
  }
}

export function isBannableIp(ip?: string | null): boolean {
  if (!ip) return false;
  const clean = ip.trim().toLowerCase();
  if (!clean) return false;
  return (
    clean !== '127.0.0.1' &&
    clean !== '::1' &&
    clean !== 'localhost' &&
    clean !== '0.0.0.0' &&
    clean !== '192.168.1.100' &&
    clean !== '192.168.1.1'
  );
}

// Helper to extract true client IP across verified Cloudflare, reverse proxies, and direct sockets
export function getRealClientIp(socket: SocketIOSocket): string {
  if (!socket) return '127.0.0.1';
  const headers = socket.handshake?.headers || {};
  const trustCf = process.env.TRUST_CF_HEADER === 'true';
  const hasCfRay = trustCf && Boolean(headers['cf-ray']);
  const cfConnecting = hasCfRay ? (headers['cf-connecting-ip'] as string)?.trim() : '';
  const xForwardedRaw = (headers['x-forwarded-for'] as string) || '';
  const xForwardedParts = xForwardedRaw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const proxyForwardedIp = xForwardedParts.length > 0 ? xForwardedParts[xForwardedParts.length - 1] : '';
  const rawAddr = (socket.handshake?.address as string) || '';
  let ip = cfConnecting || rawAddr || proxyForwardedIp || '127.0.0.1';
  if ((ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') && proxyForwardedIp) {
    ip = proxyForwardedIp;
  }
  if (ip.startsWith('::ffff:')) {
    ip = ip.substring(7);
  }
  return ip.trim() || '127.0.0.1';
}

// Record and persist member connection audit details (IP, IP history, device, fingerprint)
export function recordMemberAuditConnection(username: string, clientIp: string, deviceInfo: string, flag: string, fingerprint?: string) {
  if (!username) return;
  const clean = username.trim();
  const lower = clean.toLowerCase();

  // Case-insensitive key lookup in registeredMembers
  const foundKey = Object.keys(registeredMembers).find((k) => k.toLowerCase() === lower) || clean;
  if (!registeredMembers[foundKey]) {
    registeredMembers[foundKey] = {
      password: hashPassword(crypto.randomBytes(16).toString('hex')),
      originalUsername: clean,
      registeredAt: Date.now(),
      role: 'guest',
      flag: flag || '🇾🇪',
      statusQuote: 'زائر',
      likes: 100,
      points: 500,
      ipAddress: clientIp,
      ipHistory: (clientIp && clientIp !== '192.168.1.100') ? [clientIp] : [],
      deviceInfo,
      deviceHistory: deviceInfo ? [deviceInfo] : [],
      deviceFingerprint: fingerprint,
      fingerprintHistory: fingerprint ? [fingerprint] : [],
      lastSeen: Date.now()
    };
  } else {
    const m = registeredMembers[foundKey];
    if (!m.originalUsername) m.originalUsername = foundKey;
    if (clientIp && clientIp !== '192.168.1.100') {
      m.ipAddress = clientIp;
      m.ipHistory = pushBoundedUniqueHistory(m.ipHistory, clientIp, RETENTION_HARD_CAPS.IP_HISTORY_CAP);
    }
    if (deviceInfo) {
      m.deviceInfo = deviceInfo;
      m.deviceHistory = pushBoundedUniqueHistory(m.deviceHistory, deviceInfo, RETENTION_HARD_CAPS.DEVICE_HISTORY_CAP);
    }
    if (fingerprint) {
      m.deviceFingerprint = fingerprint;
      m.fingerprintHistory = pushBoundedUniqueHistory(m.fingerprintHistory, fingerprint, RETENTION_HARD_CAPS.FINGERPRINT_HISTORY_CAP);
    }
    m.lastSeen = Date.now();
  }

  // Cross-reference index in memory
  if (isBannableIp(clientIp)) {
    if (!ipToAccountsMap.has(clientIp)) {
      ipToAccountsMap.set(clientIp, new Set<string>());
    }
    ipToAccountsMap.get(clientIp)!.add(foundKey);
    if (deviceInfo) ipToDeviceMap.set(clientIp, deviceInfo);
    if (flag) ipToCountryMap.set(clientIp, flag);
    if (fingerprint) ipToFingerprintMap.set(clientIp, fingerprint);
  }
  if (fingerprint) {
    indexFingerprintAccount(fingerprint, foundKey);
  }

  saveMembers();
}

// Helper to parse human-readable device name from User-Agent
export function parseDeviceInfo(ua?: string): string {
  if (!ua) return 'هاتف ذكي (Android/iOS)';
  const lower = ua.toLowerCase();
  if (lower.includes('iphone')) return 'iPhone (Apple iOS)';
  if (lower.includes('ipad')) return 'iPad (Apple iPadOS)';
  if (lower.includes('android')) {
    if (lower.includes('samsung')) return 'Samsung Galaxy (Android)';
    if (lower.includes('xiaomi') || lower.includes('redmi')) return 'Xiaomi (Android)';
    if (lower.includes('huawei') || lower.includes('honor')) return 'Huawei (Android)';
    if (lower.includes('pixel')) return 'Google Pixel (Android)';
    return 'هاتف أندرويد (Android)';
  }
  if (lower.includes('windows')) return 'كمبيوتر (Windows PC)';
  if (lower.includes('macintosh') || lower.includes('mac os')) return 'كمبيوتر (Apple Mac)';
  if (lower.includes('linux')) return 'جهاز لينكس (Linux)';
  return 'متصفح هاتف ذكي';
}

// Filter Alerts Log structure (سجل تنبيهات الفلتر مع الرسالة الكاملة واسم العضو ولماذا أرسلت ووقتها)
export interface FilterAlert {
  id: string;
  username: string;
  avatarUrl?: string;
  flag?: string;
  room: string;
  targetUser?: string; // لمن أرسلت (العضو المستلم في الخاص، أو الغرفة، أو الحائط)
  contextType?: 'room' | 'pm' | 'wall_post' | 'wall_comment';
  matchedWords: string[];
  fullMessage: string;
  timestamp: number;
  time: string;
}

const filterAlerts: FilterAlert[] = [];

// Rate limit cooldown map for liking member profiles (1 like per minute per target member)
const userLikeCooldownMap = new Map<string, number>();

// Brute-force protection for login credentials (max 5 failed attempts within 5 minutes)
const loginAttemptsMap = new Map<string, { count: number; lockedUntil: number }>();

// Temporary kick cooldown map (2-minute temporary room exit enforcement)
const kickedCooldownMap = new Map<string, number>();

// Persistent Queue for offline private messages (MongoDB backed)
const offlinePrivateMessages = new Map<string, PrivateMessage[]>();
// Persistent queue for non-registered/guest users in grace period (7-day TTL)
type PendingSocketWarningItem = { id: string; from: string; text: string; createdAt: number };
const pendingSocketWarnings = new Map<string, PendingSocketWarningItem[]>();

let savePendingSocketWarningsTimer: NodeJS.Timeout | null = null;
function serializePendingSocketWarnings(): Record<string, PendingSocketWarningItem[]> {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const out: Record<string, PendingSocketWarningItem[]> = {};
  for (const [uname, items] of pendingSocketWarnings.entries()) {
    const fresh = (Array.isArray(items) ? items : []).filter((w) => w && typeof w.createdAt === 'number' && w.createdAt >= cutoff).slice(-20);
    if (fresh.length > 0) {
      out[uname] = fresh;
    } else {
      pendingSocketWarnings.delete(uname);
    }
  }
  return out;
}

export function loadPendingSocketWarnings() {
  try {
    const data = dataManager.loadSync<Record<string, PendingSocketWarningItem[]>>('pending_socket_warnings', {});
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    if (data && typeof data === 'object') {
      for (const [uname, items] of Object.entries(data)) {
        if (!Array.isArray(items)) continue;
        const fresh = items.filter((w) => w && typeof w.createdAt === 'number' && w.createdAt >= cutoff).slice(-20);
        if (fresh.length > 0) {
          pendingSocketWarnings.set(uname.toLowerCase(), fresh);
        }
      }
    }
  } catch (err) {
    console.error('[Data Layer] Error loading pending_socket_warnings:', err);
  }
}

export function savePendingSocketWarnings(immediate = false) {
  if (immediate) {
    if (savePendingSocketWarningsTimer) {
      clearTimeout(savePendingSocketWarningsTimer);
      savePendingSocketWarningsTimer = null;
    }
    dataManager.save('pending_socket_warnings', serializePendingSocketWarnings()).catch(() => {});
    return;
  }
  if (savePendingSocketWarningsTimer) clearTimeout(savePendingSocketWarningsTimer);
  savePendingSocketWarningsTimer = setTimeout(() => {
    savePendingSocketWarningsTimer = null;
    dataManager.save('pending_socket_warnings', serializePendingSocketWarnings()).catch(() => {});
  }, 300);
}

loadPendingSocketWarnings();

export function deliverPendingWarningsToSocket(targetSocket: SocketIOSocket, username: string) {
  if (!targetSocket || !username) return;
  const lower = username.trim().toLowerCase();
  let hasChanges = false;
  const regFound = getRegisteredMember(username);
  if (regFound?.member) {
    if (Array.isArray(regFound.member.pendingWarnings) && regFound.member.pendingWarnings.length > 0) {
      for (const w of regFound.member.pendingWarnings) {
        targetSocket.emit('officialWarning', w);
      }
      regFound.member.pendingWarnings = [];
      hasChanges = true;
    }
    if (Array.isArray(regFound.member.pendingWarningReplies) && regFound.member.pendingWarningReplies.length > 0) {
      for (const r of regFound.member.pendingWarningReplies) {
        targetSocket.emit('warningReplyReceived', r);
      }
      regFound.member.pendingWarningReplies = [];
      hasChanges = true;
    }
    if (hasChanges) {
      saveMembers();
    }
  }
  const guestPending = pendingSocketWarnings.get(lower);
  if (guestPending && guestPending.length > 0) {
    for (const w of guestPending) {
      targetSocket.emit('officialWarning', w);
    }
    pendingSocketWarnings.delete(lower);
    savePendingSocketWarnings();
  }
}

// Persistent Archive for private conversations (MongoDB backed)
const privateChatHistory = new Map<string, PrivateMessage[]>();

export function getPmPairKey(u1: string, u2: string): string {
  return [u1.trim().toLowerCase(), u2.trim().toLowerCase()].sort().join(':::');
}

export function loadOfflinePrivateMessages() {
  if (isEphemeralPrivateEnabled()) {
    offlinePrivateMessages.clear();
    return;
  }
  try {
    const data = dataManager.loadOfflinePrivateMessagesSync<Record<string, PrivateMessage[]>>({});
    if (data && typeof data === 'object') {
      offlinePrivateMessages.clear();
      for (const [key, msgs] of Object.entries(data)) {
        if (Array.isArray(msgs)) {
          offlinePrivateMessages.set(key.toLowerCase(), msgs);
        }
      }
    }
  } catch (err) {
    console.error('Error loading offline private messages:', err);
  }
}

let saveOfflinePmTimer: NodeJS.Timeout | null = null;
export function saveOfflinePrivateMessages(opts: { usernameLower?: string; skipClusterSync?: boolean } = {}) {
  if (isEphemeralPrivateEnabled()) {
    if (saveOfflinePmTimer) {
      clearTimeout(saveOfflinePmTimer);
      saveOfflinePmTimer = null;
    }
    return;
  }
  if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected && opts.usernameLower) {
    const key = opts.usernameLower.trim().toLowerCase();
    const list = offlinePrivateMessages.get(key) || [];
    void sharedClusterStore.syncClusterOfflinePm(
      key,
      list as unknown as Array<Record<string, unknown>>
    );
  }
  if (saveOfflinePmTimer) clearTimeout(saveOfflinePmTimer);
  saveOfflinePmTimer = setTimeout(() => {
    saveOfflinePmTimer = null;
    if (isEphemeralPrivateEnabled()) return;
    try {
      const obj: Record<string, PrivateMessage[]> = {};
      for (const [key, msgs] of offlinePrivateMessages.entries()) {
        if (msgs && msgs.length > 0) {
          obj[key] = msgs;
        }
      }
      dataManager.saveOfflinePrivateMessages(obj);
    } catch (err) {
      console.error('Error saving offline private messages:', err);
    }
  }, 300);
}

function buildClusterModerationSnapshot(): ClusterModerationSnapshot {
  const bannedObj: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of bannedRecords.entries()) {
    bannedObj[k] = v as unknown as Record<string, unknown>;
  }
  const mutedObj: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of mutedRecords.entries()) {
    mutedObj[k] = v as unknown as Record<string, unknown>;
  }
  const jailedObj: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of jailedRecords.entries()) {
    jailedObj[k] = v as unknown as Record<string, unknown>;
  }
  const kickedObj: Record<string, number> = {};
  const now = Date.now();
  for (const [k, exp] of kickedCooldownMap.entries()) {
    if (exp > now) kickedObj[k] = exp;
  }
  return {
    bannedRecords: bannedObj,
    mutedRecords: mutedObj,
    jailedRecords: jailedObj,
    kickedCooldowns: kickedObj
  };
}

function syncModerationSnapshotToCluster(): void {
  if (!sharedClusterStore.getStatus().redisConnected) return;
  void sharedClusterStore.syncClusterModerationSnapshot(buildClusterModerationSnapshot());
}

function applyClusterModerationSnapshot(snapshot: ClusterModerationSnapshot): void {
  if (!snapshot || typeof snapshot !== 'object') return;
  const now = Date.now();

  if (snapshot.bannedRecords && typeof snapshot.bannedRecords === 'object') {
    bannedRecords.clear();
    bannedUsers.clear();
    bannedIps.clear();
    bannedDeviceFingerprints.clear();
    for (const [key, rawRec] of Object.entries(snapshot.bannedRecords)) {
      const rec = rawRec as unknown as BannedRecord;
      if (!rec || !rec.username) continue;
      bannedRecords.set(key.toLowerCase(), rec);
      bannedUsers.add(rec.username.toLowerCase());
      if (!rec.ipExpiresAt || rec.ipExpiresAt > now) {
        getAllBanRecordIps(rec).forEach((ip) => bannedIps.add(ip));
      }
      getAllRecordFingerprints(rec).forEach((fp) => addFingerprintToBanSet(fp));
    }
    saveBans({ skipClusterSync: true });
  }

  if (snapshot.mutedRecords && typeof snapshot.mutedRecords === 'object') {
    mutedRecords.clear();
    mutedUsers.clear();
    mutedIps.clear();
    mutedDeviceFingerprints.clear();
    for (const [key, rawRec] of Object.entries(snapshot.mutedRecords)) {
      const rec = rawRec as unknown as MutedRecord;
      if (!rec || !rec.username) continue;
      mutedRecords.set(key.toLowerCase(), rec);
      mutedUsers.add(rec.username.toLowerCase());
      getAllMuteRecordIps(rec).forEach((ip) => mutedIps.add(ip));
      getAllMuteRecordFingerprints(rec).forEach((fp) => addFingerprintToMuteSet(fp));
    }
    saveMutes({ skipClusterSync: true });
  }

  if (snapshot.jailedRecords && typeof snapshot.jailedRecords === 'object') {
    jailedRecords.clear();
    jailedUsernames.clear();
    jailedIps.clear();
    for (const [key, rawRec] of Object.entries(snapshot.jailedRecords)) {
      const rec = rawRec as unknown as JailedRecord;
      if (!rec || !rec.username) continue;
      jailedRecords.set(key.toLowerCase(), rec);
      jailedUsernames.add(rec.username.toLowerCase());
      if (rec.ip) jailedIps.add(rec.ip);
    }
    saveJailed({ skipClusterSync: true });
  }

  if (snapshot.kickedCooldowns && typeof snapshot.kickedCooldowns === 'object') {
    kickedCooldownMap.clear();
    for (const [k, exp] of Object.entries(snapshot.kickedCooldowns)) {
      if (typeof exp === 'number' && exp > now) {
        kickedCooldownMap.set(k, exp);
      }
    }
  }

  // Enforce newly synced bans/mutes/jails on locally connected users immediately
  const impactedRooms = new Set<string>();
  for (const localUser of [...users]) {
    if (isSupremeHassan(localUser)) continue;
    const unameLow = localUser.username.toLowerCase();
    const isBanMatched =
      bannedUsers.has(unameLow) ||
      (Boolean(localUser.ipAddress) && bannedIps.has(localUser.ipAddress!)) ||
      (Boolean(localUser.deviceFingerprint) && bannedDeviceFingerprints.has(localUser.deviceFingerprint!));
    if (isBanMatched) {
      const rec = bannedRecords.get(unameLow);
      const sock = io.sockets.sockets.get(localUser.id);
      if (sock) {
        sock.emit('kickedByAdmin', {
          reason: `🚫 تم حظر دخولك بقرار إداري (${rec?.reason || 'مخالفة القوانين'}).`,
          by: rec?.bannedBy || 'الإدارة'
        });
        try {
          sock.disconnect(true);
        } catch {}
      }
      continue;
    }

    const muteMatch = findActiveMuteMatch(localUser.username, localUser.ipAddress, localUser.deviceFingerprint);
    const shouldTextMute = Boolean(muteMatch.isMuted && muteMatch.muteText);
    const shouldVoiceMute = Boolean(muteMatch.isMuted && muteMatch.muteVoice);
    const shouldJail = jailedUsernames.has(unameLow);
    if (
      Boolean(localUser.isTextMuted) !== shouldTextMute ||
      Boolean(localUser.isVoiceMutedByAdmin) !== shouldVoiceMute ||
      Boolean(localUser.isJailed) !== shouldJail
    ) {
      localUser.isTextMuted = shouldTextMute;
      localUser.isVoiceMutedByAdmin = shouldVoiceMute;
      localUser.isJailed = shouldJail;
      if (shouldVoiceMute && (localUser.micSlot !== null || localUser.isVoice)) {
        releaseUserMic(localUser, localUser.room);
      }
      io.to(localUser.id).emit('userModerationStateUpdated', {
        isTextMuted: shouldTextMute,
        isVoiceMutedByAdmin: shouldVoiceMute,
        isJailed: shouldJail
      });
      if (localUser.room) impactedRooms.add(localUser.room);
    }
  }
  for (const r of impactedRooms) {
    broadcastRoomUsers(r);
  }
}

export function loadPrivateChatHistory() {
  if (isEphemeralPrivateEnabled()) {
    privateChatHistory.clear();
    return;
  }
  try {
    const data = dataManager.loadPrivateChatHistorySync<Record<string, PrivateMessage[]>>({});
    if (data && typeof data === 'object') {
      privateChatHistory.clear();
      for (const [pairKey, msgs] of Object.entries(data)) {
        if (Array.isArray(msgs)) {
          privateChatHistory.set(pairKey, msgs);
        }
      }
    }
  } catch (err) {
    console.error('Error loading private chat history:', err);
  }
}

export function prunePrivateChatHistory(pairKey?: string) {
  const maxRetention = isEphemeralPrivateEnabled()
    ? 30
    : Math.max(1, messageRetentionLimits.privateMaxMessages || 100);
  const evictedMedia: string[] = [];
  const collectPmMedia = (pm?: PrivateMessage) => {
    if (!pm) return;
    if (pm.mediaUrl) evictedMedia.push(pm.mediaUrl);
    if (pm.voiceNote?.audioUrl) evictedMedia.push(pm.voiceNote.audioUrl);
  };
  if (pairKey) {
    const list = privateChatHistory.get(pairKey);
    if (list && list.length > maxRetention) {
      const excess = list.length - maxRetention;
      const removed = list.splice(0, excess);
      removed.forEach(collectPmMedia);
    }
    if (evictedMedia.length > 0) scheduleOrphanMediaCleanup(evictedMedia);
    return;
  }
  for (const [, msgs] of privateChatHistory.entries()) {
    if (Array.isArray(msgs) && msgs.length > maxRetention) {
      const excess = msgs.length - maxRetention;
      const removed = msgs.splice(0, excess);
      removed.forEach(collectPmMedia);
    }
  }
  if (evictedMedia.length > 0) scheduleOrphanMediaCleanup(evictedMedia);
}

let savePrivateChatHistoryTimer: NodeJS.Timeout | null = null;
export function savePrivateChatHistory() {
  if (isEphemeralPrivateEnabled()) {
    if (savePrivateChatHistoryTimer) {
      clearTimeout(savePrivateChatHistoryTimer);
      savePrivateChatHistoryTimer = null;
    }
    return;
  }
  if (savePrivateChatHistoryTimer) clearTimeout(savePrivateChatHistoryTimer);
  savePrivateChatHistoryTimer = setTimeout(() => {
    savePrivateChatHistoryTimer = null;
    if (isEphemeralPrivateEnabled()) return;
    try {
      const obj: Record<string, PrivateMessage[]> = {};
      const maxRetention = Math.max(1, messageRetentionLimits.privateMaxMessages || 100);
      for (const [pairKey, msgs] of privateChatHistory.entries()) {
        if (msgs && msgs.length > 0) {
          obj[pairKey] = msgs.slice(-maxRetention);
        }
      }
      dataManager.savePrivateChatHistory(obj);
    } catch (err) {
      console.error('Error saving private chat history:', err);
    }
  }, 400);
}

// Comprehensive Filter Detection across Room, Private Messages & Wall
function checkAndLogMonitoredWords(
  text: string | undefined | null,
  sender: ConnectedUser,
  context: {
    type: 'room' | 'pm' | 'wall_post' | 'wall_comment';
    targetName?: string;
  }
) {
  if (!text) return;
  const clean = sanitizeText(text);
  if (!clean) return;
  const lower = clean.toLowerCase();
  const detectedBadWords = monitoredWords.filter((w) => lower.includes(w.toLowerCase()));
  if (detectedBadWords.length > 0) {
    const alertObj: FilterAlert = {
      id: `fa-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      username: sender.username,
      avatarUrl: sender.avatarUrl,
      flag: sender.flag,
      room:
        context.type === 'pm'
          ? `الخاص (إلى: @${context.targetName || 'مستلم'})`
          : context.type === 'wall_post'
          ? 'منشور في الحائط'
          : context.type === 'wall_comment'
          ? `تعليق بالحائط (${context.targetName || 'منشور'})`
          : `غرفة: ${context.targetName || sender.room || 'العامة'}`,
      targetUser: context.targetName,
      contextType: context.type,
      matchedWords: detectedBadWords,
      fullMessage: clean,
      timestamp: Date.now(),
      time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    };

    filterAlerts.unshift(alertObj);
    if (filterAlerts.length > 100) filterAlerts.pop();

    users.forEach((u) => {
      if (isStaffUser(u)) {
        io.to(u.id).emit('newFilterAlert', alertObj);
      }
    });

    // Note: Filter detections are recorded in filterAlerts (سجل تنبيهات الفلتر) and not in the main administrative events log
    // Automated IP Ban Trigger based on Filter Violations Frequency
    if (serverSecurity.autoIpBanEnabled && !isStaffUser(sender)) {
      const senderIp = sender.ipAddress || sender.ip;
      if (senderIp) {
        const now = Date.now();
        const windowMs = (serverSecurity.autoIpBanWindowMinutes || 10) * 60 * 1000;
        const currentViolations = ipFilterViolationsMap.get(senderIp) || [];
        // Keep only violations within the rolling time window
        const recentViolations = currentViolations.filter((v) => now - v.timestamp < windowMs);
        recentViolations.push({
          timestamp: now,
          word: detectedBadWords.join(', '),
          username: sender.username
        });
        ipFilterViolationsMap.set(senderIp, recentViolations);

        const threshold = serverSecurity.autoIpBanThreshold || 3;
        if (recentViolations.length >= threshold) {
          const durationMins = serverSecurity.autoIpBanDurationMinutes ?? 60;
          const isPermanent = durationMins <= 0;
          const expiresAt = isPermanent ? undefined : now + durationMins * 60 * 1000;
          const durationLabel = isPermanent
            ? 'باند نهائي'
            : `لمدة ${durationMins >= 60 ? Math.floor(durationMins / 60) + ' ساعة' : durationMins + ' دقيقة'}`;
          const banReason = `حظر IP تلقائي: تكرار مخالفة فلتر الكلمات (${recentViolations.length} مخالفات خلال ${serverSecurity.autoIpBanWindowMinutes} دقيقة) [${durationLabel}]`;

          // Add to banned sets & records (including all related IPs, device fingerprints, and alt accounts)
          const banIdentity = collectBanTargetIdentity(sender.username, senderIp);
          banIdentity.targetIpsList.forEach((ip) => bannedIps.add(ip));
          banIdentity.targetFingerprintsList.forEach((fpItem) => addFingerprintToBanSet(fpItem));
          banIdentity.associatedAccounts.forEach((acc) => bannedUsers.add(acc.toLowerCase()));
          bannedUsers.add(sender.username.toLowerCase());
          bannedRecords.set(sender.username.toLowerCase(), {
            username: sender.username,
            ip: banIdentity.targetIp || senderIp,
            ips: banIdentity.targetIpsList,
            deviceFingerprint: banIdentity.targetFingerprint,
            deviceFingerprints: banIdentity.targetFingerprintsList,
            reason: banReason,
            bannedBy: '🛡️ نظام الحظر التلقائي (Auto IP-Ban)',
            timestamp: now,
            expiresAt,
            banDurationMinutes: durationMins,
            banType: 'auto_filter'
          });
          saveBans();
          emitToAuthorizedStaff('bannedListUpdated', Array.from(bannedRecords.values()), 'canUnban');

          logMonitorEvent(
            'ban',
            `🚨 حظر IP تلقائي: تم حظر [${sender.username}] وعنوان IP [${senderIp}] ${durationLabel} لتكرار مخالفات الفلتر`,
            'النظام الأمني',
            sender.username
          );

          // Alert admins in real-time
          users.forEach((u) => {
            if (isStaffUser(u)) {
              io.to(u.id).emit('systemAlert', `🚨 تم تطبيق حظر IP تلقائي على العضو [${sender.username}] (${durationLabel}) لتكرار مخالفات الفلتر.`);
            }
          });

          // Revoke active HTTP/cookie tokens and disconnect all sockets associated with this IP or user (exempt supreme 'hassan' rank)
          if (!isSupremeHassan(sender) && !isUsernameSupremeHassan(sender.username)) {
            revokeUserSessionTokens({ username: sender.username, bumpVersion: true });
          }
          users.forEach((u) => {
            if (isSupremeHassan(u) || isUsernameSupremeHassan(u.username)) return;
            const userIp = u.ipAddress || u.ip;
            if ((userIp && userIp === senderIp) || u.username.toLowerCase() === sender.username.toLowerCase()) {
              revokeUserSessionTokens({ username: u.username, bumpVersion: true });
              const clientSocket = io.sockets.sockets.get(u.id);
              if (clientSocket) {
                clientSocket.emit('forceLogout', {
                  reason: 'auto_filter_ban',
                  message: `🚫 تم حظر عنوان جهازك (IP) تلقائياً ${durationLabel} بسبب تكرار مخالفات فلتر الكلمات المحظورة.`
                });
                clientSocket.disconnect(true);
              }
            }
          });

          // Reset violations for this IP
          ipFilterViolationsMap.delete(senderIp);
        }
      }
    }
  }
}

// Helper to extract country flag from headers or country code
function getFlagFromCountryCode(code?: string): string {
  if (!code || code.length !== 2) return '';
  const codePoints = code
    .toUpperCase()
    .split('')
    .map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

// Self-contained Geo Flag API (inspects verified cloud headers only)
app.get('/api/geo-flag', (req, res) => {
  const trustCf = process.env.TRUST_CF_HEADER === 'true';
  const hasVerifiedCloud = Boolean((trustCf && req.headers['cf-ray']) || req.headers['x-appengine-country'] || trustCf);
  const rawCountry = hasVerifiedCloud
    ? ((req.headers['cf-ipcountry'] || req.headers['x-appengine-country'] || req.headers['x-country-code']) as string) || ''
    : '';
  const cfCountry = rawCountry && rawCountry !== 'XX' && rawCountry !== 'T1' ? rawCountry : '';
  const flag = cfCountry ? getFlagFromCountryCode(cfCountry) : null;
  res.json({
    countryCode: cfCountry || null,
    flag: flag || null
  });
});

export function countActiveRoomOccupants(
  roomDefOrId: Pick<ChatRoom, 'id' | 'name'> | string,
  excludeUsernameLower?: string
): number {
  const idLower = (typeof roomDefOrId === 'string' ? roomDefOrId : roomDefOrId.id).trim().toLowerCase();
  const nameLower = typeof roomDefOrId === 'string' ? '' : roomDefOrId.name.trim().toLowerCase();
  if (!idLower || idLower === 'خارج الغرف') return 0;
  let total = 0;
  for (const u of users) {
    if (u.presenceState === 'offline') continue;
    if (excludeUsernameLower && u.username.trim().toLowerCase() === excludeUsernameLower) continue;
    const uRoom = (u.room || '').trim().toLowerCase();
    if (uRoom === idLower || (nameLower && uRoom === nameLower)) {
      total += 1;
    }
  }
  return total;
}

// Calculate real-time room statistics for pie chart based on active online/away users (single-pass O(C) grouping)
export function getRoomStatistics() {
  let total = 0;
  const usersByRoom = new Map<string, ConnectedUser[]>();
  for (const u of users) {
    if (u.presenceState === 'offline' && !u.isBot) continue;
    total += 1;
    const key = u.room.trim().toLowerCase();
    let list = usersByRoom.get(key);
    if (!list) {
      list = [];
      usersByRoom.set(key, list);
    }
    list.push(u);
  }
  return chatRooms.map((r) => {
    const roomUsers = usersByRoom.get(r.id.trim().toLowerCase()) || [];
    const count = roomUsers.length;
    const percentage = total > 0 ? Math.round((count / total) * 100) : (total === 0 && r.id === 'الغرفة العامة' ? 100 : 0);
    let voiceCount = 0;
    for (const u of roomUsers) {
      if (u.micSlot !== null) voiceCount += 1;
    }
    return {
      id: r.id,
      roomId: r.id,
      name: r.name,
      roomName: r.name,
      desc: r.desc,
      isPasswordProtected: r.isPasswordProtected,
      voiceLimit: r.voiceLimit,
      ...(r.maxMembers && r.maxMembers > 0 ? { maxMembers: r.maxMembers } : {}),
      count,
      percentage,
      voiceCount,
      users: roomUsers.map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        flag: u.flag,
        avatarUrl: u.avatarUrl,
        isVoice: u.isVoice,
        micSlot: u.micSlot
      }))
    };
  });
}

// Mic slots (5 slots per room: 1 to 5)
const roomMicSlots: Record<string, Array<{ slotNumber: number; user: ConnectedUser | null }>> = {};

function getMicSlotsForRoom(room: string) {
  if (!roomMicSlots[room]) {
    roomMicSlots[room] = [1, 2, 3, 4, 5].map((slotNumber) => ({
      slotNumber,
      user: null
    }));
  }
  return roomMicSlots[room];
}

function getPublicMicSlotsForRoom(room: string) {
  return getMicSlotsForRoom(room).map((slot) => {
    if (!slot.user) return { slotNumber: slot.slotNumber, user: null };
    const liveUser = users.find(
      (u) => u.id === slot.user!.id || u.username.toLowerCase() === slot.user!.username.toLowerCase()
    );
    return {
      slotNumber: slot.slotNumber,
      user: toPublicConnectedUser(liveUser || slot.user)
    };
  });
}

const pendingMicSlotsBroadcastTimers = new Map<string, NodeJS.Timeout>();
export function broadcastRoomMicSlots(room: string, opts: { skipClusterSync?: boolean } = {}) {
  if (!room || room === 'خارج الغرف') return;
  const publicSlots = getPublicMicSlotsForRoom(room);
  if (!opts.skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
    void sharedClusterStore.syncClusterVoiceSlots(
      room,
      publicSlots.map((slot) => ({
        slotNumber: slot.slotNumber,
        user: slot.user ? (slot.user as unknown as Record<string, unknown>) : null
      }))
    );
  }
  const delayMs = Math.max(0, Math.min(300, chatQualitySettings.broadcastThrottleMs || 0));
  if (delayMs === 0) {
    io.to(room).emit('micSlotsUpdated', publicSlots);
    return;
  }
  if (pendingMicSlotsBroadcastTimers.has(room)) return;
  const timer = setTimeout(() => {
    pendingMicSlotsBroadcastTimers.delete(room);
    io.to(room).emit('micSlotsUpdated', getPublicMicSlotsForRoom(room));
  }, delayMs);
  pendingMicSlotsBroadcastTimers.set(room, timer);
}

const activeMicTurnTimers = new Map<
  string,
  {
    timer: NodeJS.Timeout;
    warnTimer?: NodeJS.Timeout;
    room: string;
    slotNumber: number;
    username: string;
    endsAt: number;
    totalSeconds: number;
  }
>();

function clearMicTurnTimer(username: string, roomId?: string) {
  const key = username.trim().toLowerCase();
  const entry = activeMicTurnTimers.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  if (entry.warnTimer) clearTimeout(entry.warnTimer);
  activeMicTurnTimers.delete(key);
  const targetRoom = roomId || entry.room;
  if (targetRoom && targetRoom !== 'خارج الغرف') {
    io.to(targetRoom).emit('micTurnTimerUpdated', {
      room: targetRoom,
      slotNumber: entry.slotNumber,
      username: entry.username,
      endsAt: null,
      totalSeconds: 0
    });
  }
}

function releaseUserMic(user: ConnectedUser, roomId?: string): number | null {
  const targetRoom = roomId || user.room;
  const hadVoice = user.micSlot !== null || user.isVoice;
  let releasedNumber: number | null = user.micSlot;

  clearMicTurnTimer(user.username, targetRoom);

  if (targetRoom) {
    const slots = getMicSlotsForRoom(targetRoom);
    slots.forEach((s) => {
      if (
        s.user &&
        (s.user.id === user.id ||
          s.user.username.toLowerCase() === user.username.toLowerCase() ||
          (user.micSlot !== null && s.slotNumber === user.micSlot))
      ) {
        if (releasedNumber === null) releasedNumber = s.slotNumber;
        s.user = null;
      }
    });
    if (hadVoice && targetRoom !== 'خارج الغرف') {
      broadcastRoomMicSlots(targetRoom);
      io.to(targetRoom).emit('userLeftVoice', { userId: user.id, username: user.username });
    }
  }

  user.micSlot = null;
  user.isVoice = false;
  user.isSpeaking = false;
  user.isSharingMusic = false;
  user.isMuted = Boolean(user.isTextMuted || user.isVoiceMutedByAdmin);

  for (const sess of activeSessions.values()) {
    if (sess.user && sess.user.username.toLowerCase() === user.username.toLowerCase()) {
      sess.user.micSlot = null;
      sess.user.isVoice = false;
      sess.user.isSpeaking = false;
      sess.user.isSharingMusic = false;
      sess.user.isMuted = user.isMuted;
    }
  }

  if (hadVoice) {
    clearVoiceFallbackForUser(user.id, io);
    broadcastRoomsUpdate();
    emitPresenceDelta('update', user);
  }
  return releasedNumber;
}

export function getActiveVoiceCountForRoom(roomId: string): number {
  const slots = roomMicSlots[roomId];
  if (slots && Array.isArray(slots)) {
    let c = 0;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] && slots[i].user) c++;
    }
    return c;
  }
  const lowerRoom = roomId.trim().toLowerCase();
  let count = 0;
  for (const u of users) {
    if (u.presenceState === 'offline' && !u.isBot) continue;
    if ((u.room.trim().toLowerCase() === lowerRoom || u.room === roomId) && u.micSlot !== null && u.micSlot !== undefined) {
      count++;
    }
  }
  return count;
}

export function getChatRoomsWithLiveCounts(): ChatRoom[] {
  return chatRooms.map((r) => {
    const { password: _omittedPassword, ...safeRoom } = r;
    return {
      ...safeRoom,
      activeVoiceCount: getActiveVoiceCountForRoom(r.id)
    };
  });
}

let pendingRoomsUpdateTimer: NodeJS.Timeout | null = null;
function executeBroadcastRoomsUpdate() {
  io.emit('roomsUpdated', getChatRoomsWithLiveCounts());
  io.emit('roomStatsUpdated', getRoomStatistics());
}
export function broadcastRoomsUpdate() {
  const delayMs = Math.max(0, Math.min(300, chatQualitySettings.broadcastThrottleMs || 0));
  if (delayMs === 0) {
    executeBroadcastRoomsUpdate();
    return;
  }
  if (pendingRoomsUpdateTimer) return;
  pendingRoomsUpdateTimer = setTimeout(() => {
    pendingRoomsUpdateTimer = null;
    executeBroadcastRoomsUpdate();
  }, delayMs);
}

// Chat History Database via Data Layer
let chatHistory: StoredMessage[] = [];

try {
  if (!isEphemeralRoomsEnabled()) {
    chatHistory = dataManager.loadChatHistorySync<StoredMessage[]>([]);
  }
} catch (err) {
  console.error('[Data Layer] Error loading chat history:', err);
  chatHistory = [];
}

let registeredMembersVersionCounter = 1;
function bumpRegisteredMembersVersion() {
  registeredMembersVersionCounter += 1;
}

function getRegisteredMembersVersionString(): string {
  return `${Object.keys(registeredMembers).length}:${registeredMembersVersionCounter}`;
}

let lastBroadcastedMembersCount: number | null = null;
// Persistent members data via Data Layer
try {
  const loadedMembers = dataManager.loadMembersSync<Record<string, RegisteredMemberInfo>>(registeredMembers);
  if (loadedMembers && typeof loadedMembers === 'object') {
    Object.assign(registeredMembers, loadedMembers);
  }
  lastBroadcastedMembersCount = Object.keys(registeredMembers).length;

  // Automated migration: transparently hash any plain text passwords loaded from storage
  let needsUpgrade = false;
  for (const m of Object.values(registeredMembers)) {
    if (m && m.password && !m.password.startsWith('$2a$') && !m.password.startsWith('$2b$')) {
      m.password = hashPassword(m.password);
      needsUpgrade = true;
    }
  }
  if (needsUpgrade) {
    saveMembers();
    console.log('[Security] ✅ Automated migration: Upgraded stored passwords to secure bcrypt hashes.');
  }

  rebuildAuditMapsFromMembers();
} catch (err) {
  console.error('[Data Layer] Error loading members from data layer:', err);
}
if (lastBroadcastedMembersCount === null) {
  lastBroadcastedMembersCount = Object.keys(registeredMembers).length;
}

function rebuildAuditMapsFromMembers() {
  for (const [username, m] of Object.entries(registeredMembers)) {
    if (!m) continue;
    if (!m.originalUsername) {
      m.originalUsername = username;
    }
    const allMemberIps = new Set<string>();
    if (m.ipAddress && m.ipAddress !== '127.0.0.1' && m.ipAddress !== '192.168.1.100') {
      allMemberIps.add(m.ipAddress);
    }
    if (Array.isArray(m.ipHistory)) {
      m.ipHistory.forEach((ip) => {
        if (ip && ip !== '127.0.0.1' && ip !== '192.168.1.100') allMemberIps.add(ip);
      });
    }
    allMemberIps.forEach((ip) => {
      if (!ipToAccountsMap.has(ip)) {
        ipToAccountsMap.set(ip, new Set<string>());
      }
      ipToAccountsMap.get(ip)!.add(username);
      if (m.deviceInfo) ipToDeviceMap.set(ip, m.deviceInfo);
      if (m.flag) ipToCountryMap.set(ip, m.flag);
      if (m.deviceFingerprint) ipToFingerprintMap.set(ip, m.deviceFingerprint);
    });
    if (m.deviceFingerprint) {
      indexFingerprintAccount(m.deviceFingerprint, username);
    }
    if (Array.isArray(m.fingerprintHistory)) {
      m.fingerprintHistory.forEach((fp) => indexFingerprintAccount(fp, username));
    }
  }
}

function getCurrentTimeString(): string {
  try {
    return new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date().toLocaleTimeString();
  }
}

let saveMembersTimer: NodeJS.Timeout | null = null;
let engagementMembersSaveTimer: NodeJS.Timeout | null = null;
function saveMembers() {
  bumpRegisteredMembersVersion();
  const currentMembersCount = Object.keys(registeredMembers).length;
  if (lastBroadcastedMembersCount !== null && currentMembersCount !== lastBroadcastedMembersCount) {
    lastBroadcastedMembersCount = currentMembersCount;
    io.emit('registeredMembersCountUpdated', { count: currentMembersCount });
  }
  if (engagementMembersSaveTimer) {
    clearTimeout(engagementMembersSaveTimer);
    engagementMembersSaveTimer = null;
  }
  if (saveMembersTimer) return;
  saveMembersTimer = setTimeout(async () => {
    saveMembersTimer = null;
    try {
      await dataManager.saveMembers(registeredMembers);
    } catch (err) {
      console.error('[Data Layer] Error saving members:', err);
    }
  }, 1000);
}

// Batched low-frequency save for message/wall engagement counters so messaging never triggers per-message JSON serialization
function scheduleEngagementMembersSave() {
  if (saveMembersTimer || engagementMembersSaveTimer) return;
  engagementMembersSaveTimer = setTimeout(() => {
    engagementMembersSaveTimer = null;
    saveMembers();
  }, 25000);
}

// Persistent non-repeating per-flag member numbering (#1, #2, #3... unique per flag)
let flagCounters: Record<string, number> = {};
try {
  const loadedCounters = dataManager.loadSync<Record<string, number>>('flag_counters', {});
  if (loadedCounters && typeof loadedCounters === 'object') {
    flagCounters = loadedCounters;
  }
} catch (err) {
  console.error('[Data Layer] Error loading flag_counters:', err);
}

let saveFlagCountersTimer: NodeJS.Timeout | null = null;
function saveFlagCounters() {
  if (saveFlagCountersTimer) return;
  saveFlagCountersTimer = setTimeout(async () => {
    saveFlagCountersTimer = null;
    try {
      await dataManager.save('flag_counters', flagCounters);
    } catch (err) {
      console.error('[Data Layer] Error saving flag_counters:', err);
    }
  }, 800);
}

function getUsedFlagNumbersForFlag(cleanFlag: string, excludeUsernameLower?: string): Set<number> {
  const used = new Set<number>();
  for (const [uname, m] of Object.entries(registeredMembers)) {
    if (!m) continue;
    if (excludeUsernameLower && uname.trim().toLowerCase() === excludeUsernameLower) continue;
    if (m.flag === cleanFlag && typeof m.flagNumber === 'number' && m.flagNumber > 0) {
      used.add(m.flagNumber);
    }
    const mapped = m.flagNumbersByFlag?.[cleanFlag];
    if (typeof mapped === 'number' && mapped > 0) {
      used.add(mapped);
    }
  }
  for (const u of users) {
    if (excludeUsernameLower && u.username.trim().toLowerCase() === excludeUsernameLower) continue;
    if (u.flag === cleanFlag && typeof u.flagNumber === 'number' && u.flagNumber > 0) {
      used.add(u.flagNumber);
    }
  }
  return used;
}

export function assignOrGetFlagNumber(username: string, rawFlag?: string): number {
  const cleanFlag = String(rawFlag || '').trim() || '🇾🇪';
  const cleanUser = String(username || '').trim();
  const lowerUser = cleanUser.toLowerCase();
  const regFound = cleanUser ? getRegisteredMember(cleanUser) : null;
  const usedByOthers = getUsedFlagNumbersForFlag(cleanFlag, lowerUser);

  if (regFound) {
    const m = regFound.member;
    const candidate =
      (m.flagNumbersByFlag && typeof m.flagNumbersByFlag[cleanFlag] === 'number' ? m.flagNumbersByFlag[cleanFlag] : undefined) ??
      (m.flag === cleanFlag && typeof m.flagNumber === 'number' ? m.flagNumber : undefined);

    if (typeof candidate === 'number' && candidate > 0 && !usedByOthers.has(candidate)) {
      let dirty = false;
      if (!m.flagNumbersByFlag) {
        m.flagNumbersByFlag = {};
        dirty = true;
      }
      if (m.flagNumbersByFlag[cleanFlag] !== candidate) {
        m.flagNumbersByFlag[cleanFlag] = candidate;
        dirty = true;
      }
      if ((m.flag === cleanFlag || !m.flag) && m.flagNumber !== candidate) {
        m.flagNumber = candidate;
        dirty = true;
      }
      if ((flagCounters[cleanFlag] || 0) < candidate) {
        flagCounters[cleanFlag] = candidate;
        saveFlagCounters();
      }
      if (dirty) saveMembers();
      return candidate;
    }
  }

  let maxUsed = Number(flagCounters[cleanFlag]) || 0;
  for (const n of usedByOthers) {
    if (n > maxUsed) maxUsed = n;
  }
  const nextNum = maxUsed + 1;
  flagCounters[cleanFlag] = nextNum;
  saveFlagCounters();

  if (regFound) {
    if (!regFound.member.flagNumbersByFlag) regFound.member.flagNumbersByFlag = {};
    regFound.member.flagNumbersByFlag[cleanFlag] = nextNum;
    if (!regFound.member.flag || regFound.member.flag === cleanFlag) {
      regFound.member.flag = cleanFlag;
      regFound.member.flagNumber = nextNum;
    }
    saveMembers();
  }

  return nextNum;
}

function ensureAllFlagNumbers() {
  try {
    const loadedCounters = dataManager.loadSync<Record<string, number>>('flag_counters', {});
    if (loadedCounters && typeof loadedCounters === 'object') {
      for (const [fl, val] of Object.entries(loadedCounters)) {
        const num = Number(val) || 0;
        if (num > (flagCounters[fl] || 0)) {
          flagCounters[fl] = num;
        }
      }
    }
  } catch {}

  const claimedByFlag = new Map<string, Set<number>>();
  const entries = Object.entries(registeredMembers).sort(([aName, a], [bName, b]) => {
    if (aName.toLowerCase() === 'admin') return -1;
    if (bName.toLowerCase() === 'admin') return 1;
    const tA = a?.lastSeen || 0;
    const tB = b?.lastSeen || 0;
    if (tA !== tB) return tA - tB;
    return aName.localeCompare(bName);
  });

  let membersDirty = false;
  let countersDirty = false;

  // Pass 1: preserve valid unique numbers already assigned
  for (const [, m] of entries) {
    if (!m) continue;
    const fl = String(m.flag || '').trim() || '🇾🇪';
    if (!claimedByFlag.has(fl)) claimedByFlag.set(fl, new Set<number>());
    const claimed = claimedByFlag.get(fl)!;

    const existingNum =
      (m.flagNumbersByFlag && typeof m.flagNumbersByFlag[fl] === 'number' ? m.flagNumbersByFlag[fl] : undefined) ??
      (typeof m.flagNumber === 'number' ? m.flagNumber : undefined);

    if (typeof existingNum === 'number' && existingNum > 0 && !claimed.has(existingNum)) {
      claimed.add(existingNum);
      if (m.flagNumber !== existingNum) {
        m.flagNumber = existingNum;
        membersDirty = true;
      }
      if (!m.flagNumbersByFlag) {
        m.flagNumbersByFlag = {};
        membersDirty = true;
      }
      if (m.flagNumbersByFlag[fl] !== existingNum) {
        m.flagNumbersByFlag[fl] = existingNum;
        membersDirty = true;
      }
      if ((flagCounters[fl] || 0) < existingNum) {
        flagCounters[fl] = existingNum;
        countersDirty = true;
      }
    } else if (typeof existingNum === 'number' && claimed.has(existingNum)) {
      // Duplicate detected -> clear so Pass 2 gives a unique number
      m.flagNumber = undefined;
      if (m.flagNumbersByFlag) delete m.flagNumbersByFlag[fl];
      membersDirty = true;
    }
  }

  // Pass 2: assign sequential unique numbers to any members without one
  for (const [, m] of entries) {
    if (!m) continue;
    const fl = String(m.flag || '').trim() || '🇾🇪';
    if (!claimedByFlag.has(fl)) claimedByFlag.set(fl, new Set<number>());
    const claimed = claimedByFlag.get(fl)!;

    if (typeof m.flagNumber === 'number' && m.flagNumber > 0 && claimed.has(m.flagNumber)) {
      continue;
    }
    let next = Math.max(flagCounters[fl] || 0, ...Array.from(claimed), 0) + 1;
    while (claimed.has(next)) next++;
    claimed.add(next);
    flagCounters[fl] = next;
    m.flag = fl;
    m.flagNumber = next;
    if (!m.flagNumbersByFlag) m.flagNumbersByFlag = {};
    m.flagNumbersByFlag[fl] = next;
    membersDirty = true;
    countersDirty = true;
  }

  // Pass 3: sync to live users, sessions, and recentLogins
  for (const u of users) {
    const fl = String(u.flag || '').trim() || '🇾🇪';
    u.flagNumber = assignOrGetFlagNumber(u.username, fl);
  }
  for (const sess of activeSessions.values()) {
    if (sess?.user) {
      const fl = String(sess.user.flag || '').trim() || '🇾🇪';
      sess.user.flagNumber = assignOrGetFlagNumber(sess.user.username, fl);
    }
  }
  for (const entry of recentLogins) {
    const fl = String(entry.flag || '').trim() || '🇾🇪';
    entry.flagNumber = assignOrGetFlagNumber(entry.username, fl);
  }

  if (membersDirty) saveMembers();
  if (countersDirty) saveFlagCounters();
}

ensureAllFlagNumbers();

// Handled centrally via dataManager.onHydrated() callback below

function collectRoomMsgMediaUrls(msg?: StoredMessage): string[] {
  if (!msg) return [];
  const urls: string[] = [];
  if (msg.mediaUrl) urls.push(msg.mediaUrl);
  if (msg.voiceNote?.audioUrl) urls.push(msg.voiceNote.audioUrl);
  if (Array.isArray(msg.mediaAlbum)) {
    for (const item of msg.mediaAlbum) {
      const u = typeof item === 'string' ? item : item?.url;
      if (u) urls.push(u);
    }
  }
  return urls;
}

export function pruneRoomChatHistory(roomId?: string) {
  const limit = isEphemeralRoomsEnabled()
    ? 50
    : clampRetentionNumber(
        messageRetentionLimits.roomMaxMessages,
        RETENTION_HARD_CAPS.ROOM_MAX_MIN,
        RETENTION_HARD_CAPS.ROOM_MAX_LIMIT,
        200
      );
  const evictedMedia: string[] = [];
  if (roomId) {
    const roomMsgs = chatHistory.filter((m) => m.room === roomId);
    if (roomMsgs.length > limit) {
      const excess = roomMsgs.length - limit;
      const idsToRemove = new Set(roomMsgs.slice(0, excess).map((m) => m.id));
      for (let i = chatHistory.length - 1; i >= 0; i--) {
        if (idsToRemove.has(chatHistory[i].id)) {
          const [removed] = chatHistory.splice(i, 1);
          evictedMedia.push(...collectRoomMsgMediaUrls(removed));
        }
      }
    }
  } else {
    const countByRoom: Record<string, number> = {};
    const toRemove = new Set<string>();
    for (let i = chatHistory.length - 1; i >= 0; i--) {
      const r = chatHistory[i].room;
      countByRoom[r] = (countByRoom[r] || 0) + 1;
      if (countByRoom[r] > limit) {
        toRemove.add(chatHistory[i].id);
      }
    }
    if (toRemove.size > 0) {
      for (let i = chatHistory.length - 1; i >= 0; i--) {
        if (toRemove.has(chatHistory[i].id)) {
          const [removed] = chatHistory.splice(i, 1);
          evictedMedia.push(...collectRoomMsgMediaUrls(removed));
        }
      }
    }
  }
  if (evictedMedia.length > 0) {
    scheduleOrphanMediaCleanup(evictedMedia);
  }
}

export function pruneWallPosts() {
  const limit = clampRetentionNumber(
    messageRetentionLimits.wallMaxPosts,
    RETENTION_HARD_CAPS.WALL_MAX_MIN,
    RETENTION_HARD_CAPS.WALL_MAX_LIMIT,
    100
  );
  if (wallPosts.length > limit) {
    const evicted = wallPosts.splice(limit);
    const evictedUrls = evicted.map((p) => p?.mediaUrl).filter((u): u is string => Boolean(u));
    if (evictedUrls.length > 0) {
      scheduleOrphanMediaCleanup(evictedUrls);
    }
    bumpWallVersion();
  }
}

let saveHistoryTimer: NodeJS.Timeout | null = null;
function saveHistory(opts: { skipClusterSync?: boolean } = {}) {
  if (isEphemeralRoomsEnabled()) {
    if (saveHistoryTimer) {
      clearTimeout(saveHistoryTimer);
      saveHistoryTimer = null;
    }
    return;
  }
  const skipClusterSync = Boolean(opts.skipClusterSync);
  if (saveHistoryTimer) return;
  saveHistoryTimer = setTimeout(async () => {
    saveHistoryTimer = null;
    if (isEphemeralRoomsEnabled()) return;
    try {
      await dataManager.saveChatHistory(chatHistory);
      if (!skipClusterSync && sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.syncClusterRecentMessagesSnapshot(
          chatHistory.slice(-400) as unknown as Array<Record<string, unknown>>,
          400
        );
      }
    } catch (err) {
      console.error('[Data Layer] Error saving history:', err);
    }
  }, 800);
}

const LEGACY_RANK_BADGES_SET = new Set(['🦅 الإدارة العليا', 'الإدارة', 'سوبر', 'عضو']);
const roomDeletedMessagesLog = new Map<string, Array<{ id: string; deletedAt: number }>>();

function recordRoomDeletedMessage(roomId: string, messageId: string, deletedAt = Date.now()) {
  if (!roomId || !messageId) return;
  const canonical = resolveCanonicalRoomId(roomId) || roomId;
  let arr = roomDeletedMessagesLog.get(canonical);
  if (!arr) {
    arr = [];
    roomDeletedMessagesLog.set(canonical, arr);
  }
  arr.push({ id: messageId, deletedAt });
  if (arr.length > 150) {
    arr.splice(0, arr.length - 150);
  }
}

function getRoomDeletedMessageIdsSince(roomId: string, sinceTs: number): string[] {
  if (!roomId || !sinceTs || sinceTs <= 0) return [];
  const canonical = resolveCanonicalRoomId(roomId) || roomId;
  const arr = roomDeletedMessagesLog.get(canonical);
  if (!arr || arr.length === 0) return [];
  return arr.filter((entry) => entry.deletedAt > sinceTs).map((entry) => entry.id);
}

function sanitizeRoomMessageForClient(m: StoredMessage): StoredMessage {
  if (m.badge && LEGACY_RANK_BADGES_SET.has(m.badge.trim())) {
    const { badge: _b, badgeColor: _bc, ...rest } = m;
    return rest;
  }
  return m;
}

function buildRecentRoomHistoryPayload(
  roomId: string,
  viewer?: Pick<ConnectedUser, 'role'> | null,
  limit = 35
): { room: string; messages: StoredMessage[]; hasMore: boolean } {
  const canonical = resolveCanonicalRoomId(roomId) || roomId;
  if (!canonical || canonical === 'خارج الغرف' || canonical === WAITING_ROOM_ID) {
    return { room: canonical || roomId, messages: [], hasMore: false };
  }
  const safeLimit = Math.min(100, Math.max(10, Number(limit) || 35));
  const isAdminViewer = Boolean(viewer && (isSupremeHassan(viewer) || hasPermission(viewer.role, 'canDeleteMessage')));
  const roomCfg = getRoomSettings(canonical);
  const canSeeDeleted = isAdminViewer && Boolean(roomCfg.showDeletedNotice);
  const canonicalLower = canonical.trim().toLowerCase();
  const roomMsgs = chatHistory
    .filter(
      (m) =>
        (resolveCanonicalRoomId(m.room) === canonical || (m.room || '').trim().toLowerCase() === canonicalLower) &&
        (!m.isDeleted || canSeeDeleted)
    )
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const sliced = roomMsgs.slice(-safeLimit).map(sanitizeRoomMessageForClient);
  return {
    room: canonical,
    messages: sliced,
    hasMore: roomMsgs.length > safeLimit
  };
}

function emitRecentRoomHistoryToSocket(
  targetSocket: SocketIOSocket,
  roomId: string,
  viewer?: Pick<ConnectedUser, 'role'> | null,
  options?: { isRestore?: boolean; limit?: number }
) {
  const canonical = resolveCanonicalRoomId(roomId) || roomId;
  if (isEphemeralRoomsEnabled()) {
    targetSocket.emit('roomHistoryMeta', {
      room: canonical,
      hasMore: false,
      isRestore: Boolean(options?.isRestore)
    });
    targetSocket.emit('chatHistory', []);
    return;
  }
  const payload = buildRecentRoomHistoryPayload(roomId, viewer, options?.limit ?? 35);
  targetSocket.emit('roomHistoryMeta', {
    room: payload.room,
    hasMore: payload.hasMore,
    isRestore: Boolean(options?.isRestore)
  });
  targetSocket.emit('chatHistory', payload.messages);
}

function publishRoomChatUpsert(msg: StoredMessage) {
  if (isEphemeralRoomsEnabled()) return;
  if (!msg?.room || !sharedClusterStore.getStatus().redisConnected) return;
  void sharedClusterStore.publishClusterRoomMessageEvent({
    op: 'upsert',
    room: msg.room,
    message: msg as unknown as Record<string, unknown>
  });
}

function emitRoomContextSync(targetSocket: SocketIOSocket, roomId: string) {
  if (!targetSocket || !roomId || roomId === 'خارج الغرف') return;
  const settings = getRoomSettings(roomId);
  targetSocket.emit('roomSettingsUpdated', { room: roomId, settings });
  targetSocket.emit('pinnedTopic', settings.pinnedTopic || '');
  targetSocket.emit('roomPinnedMessageUpdated', roomPinnedMessages[roomId] ?? null);
  targetSocket.emit('roomPinnedMessagesUpdated', roomPinnedMessagesMulti[roomId] || []);
  targetSocket.emit('roomPollsUpdated', { room: roomId, polls: roomPollsMap.get(roomId) || [] });
  targetSocket.emit('raiseHandQueueUpdated', { room: roomId, queue: getRaiseHandQueue(roomId) });
  targetSocket.emit(
    'watchTogetherUpdated',
    getWatchTogetherState(roomId) || {
      room: roomId,
      videoId: '',
      title: '',
      isPlaying: false,
      positionSeconds: 0,
      updatedBy: '',
      hostUsername: '',
      hostDisplayName: '',
      updatedAt: Date.now()
    }
  );
  const activeQuiz = getActiveLiveRoomQuiz(roomId);
  if (activeQuiz) {
    targetSocket.emit('roomQuizStateUpdated', sanitizeQuizForClient(activeQuiz));
  }
  targetSocket.emit('micSlotsUpdated', getPublicMicSlotsForRoom(roomId));
  targetSocket.emit('currentLiveBroadcast', serializeLiveBroadcast(activeLiveBroadcasts.get(roomId)));
}

// Unified helper to move a connected user cleanly between rooms (moves Socket.IO room, frees mic, notifies audio speakers, and broadcasts messages in both rooms)
function moveConnectedUserToRoom(
  target: ConnectedUser,
  targetRoomId: string,
  options?: {
    actorUsername?: string;
    announceRooms?: boolean;
    customOldRoomText?: string;
    customNewRoomText?: string;
  }
) {
  if (!target || !targetRoomId) return;
  const resolvedTargetRoomId = resolveCanonicalRoomId(targetRoomId);
  if (!resolvedTargetRoomId) return;
  const oldRoom = target.room;
  if (oldRoom === resolvedTargetRoomId) return;

  // Release mic & live broadcast state in old room
  if (target.micSlot !== null || target.isVoice) {
    releaseUserMic(target, oldRoom);
  }
  cleanupUserLiveState(target.id, oldRoom);

  target.room = resolvedTargetRoomId;

  // Persist room change in active session if present
  for (const sess of activeSessions.values()) {
    if (sess.user && sess.user.username.toLowerCase() === target.username.toLowerCase()) {
      sess.user.room = resolvedTargetRoomId;
      sess.user.micSlot = null;
      sess.user.isVoice = false;
    }
  }
  persistActiveSessions();

  const targetSocket = io.sockets.sockets.get(target.id);
  if (targetSocket) {
    if (oldRoom && oldRoom !== 'خارج الغرف') {
      targetSocket.leave(oldRoom);
      io.to(oldRoom).emit('userTyping', {
        userId: target.id,
        username: target.username,
        room: oldRoom,
        isTyping: false,
        timestamp: Date.now()
      });
    }
    if (resolvedTargetRoomId && resolvedTargetRoomId !== 'خارج الغرف') {
      targetSocket.join(resolvedTargetRoomId);
    }
    targetSocket.emit('forceMoveRoom', { room: resolvedTargetRoomId });
    targetSocket.emit('roomJoined', { user: toPublicConnectedUser(target, { includePii: true }) });
    if (resolvedTargetRoomId === 'خارج الغرف') {
      targetSocket.emit('roomUsers', { room: 'خارج الغرف', users: [] });
      targetSocket.emit('currentLiveBroadcast', null);
      targetSocket.emit('roomHistoryMeta', { room: 'خارج الغرف', hasMore: false });
      targetSocket.emit('chatHistory', []);
    } else {
      emitRoomContextSync(targetSocket, resolvedTargetRoomId);
      emitRecentRoomHistoryToSocket(targetSocket, resolvedTargetRoomId, target);
    }
  } else {
    io.to(target.id).emit('forceMoveRoom', { room: resolvedTargetRoomId });
  }

  // Notify active mic speakers in the destination room so the moved member hears room audio
  if (resolvedTargetRoomId && resolvedTargetRoomId !== 'خارج الغرف') {
    users
      .filter((u) => u.room === resolvedTargetRoomId && u.isVoice && u.id !== target.id)
      .forEach((speaker) => {
        io.to(speaker.id).emit('voiceNewListener', {
          id: target.id,
          username: target.username
        });
      });
  }

  // Broadcast messages in BOTH source room and destination room (unless ghost user or suppressed)
  const shouldAnnounce = options?.announceRooms !== false && !target.isGhost;
  if (shouldAnnounce) {
    const newRoomObj = chatRooms.find((r) => r.id === resolvedTargetRoomId);
    const newRoomTitle = newRoomObj?.name || resolvedTargetRoomId;
    const actorSuffix = options?.actorUsername ? ` بواسطة ${options.actorUsername}` : '';
    const nowTs = Date.now();
    const nowTime = getCurrentTimeString();

    if (oldRoom && oldRoom !== 'خارج الغرف') {
      const leaveTransferMsg: StoredMessage = {
        id: `move-out-${nowTs}-${Math.random().toString(36).substring(2, 6)}`,
        room: oldRoom,
        username: target.username,
        displayName: target.displayName || target.username,
        avatarUrl: target.avatarUrl,
        nameBannerUrl: target.nameBannerUrl,
        flag: target.flag,
        badge: `${newRoomTitle} | نُقل إلى`,
        badgeColor: 'text-amber-400',
        text:
          options?.customOldRoomText ||
          `تم نقل ${target.username} من هذه الغرفة إلى [${newRoomTitle}]${actorSuffix} 🚪`,
        time: nowTime,
        timestamp: nowTs
      };
      chatHistory.push(leaveTransferMsg);
      pruneRoomChatHistory(oldRoom);
      io.to(oldRoom).emit('message', leaveTransferMsg);
    }

    if (resolvedTargetRoomId && resolvedTargetRoomId !== 'خارج الغرف') {
      const enterTransferMsg: StoredMessage = {
        id: `move-in-${nowTs}-${Math.random().toString(36).substring(2, 6)}`,
        room: resolvedTargetRoomId,
        username: target.username,
        displayName: target.displayName || target.username,
        avatarUrl: target.avatarUrl,
        nameBannerUrl: target.nameBannerUrl,
        flag: target.flag,
        badge: `${newRoomTitle} | نُقل إلى`,
        badgeColor: 'text-emerald-400',
        text:
          options?.customNewRoomText ||
          `تم نقل ${target.username} إلى ${newRoomTitle}${actorSuffix} أهلاً وسهلاً 🦅`,
        time: nowTime,
        timestamp: nowTs + 1
      };
      chatHistory.push(enterTransferMsg);
      pruneRoomChatHistory(resolvedTargetRoomId);
      io.to(resolvedTargetRoomId).emit('message', enterTransferMsg);
    }

    saveHistory();
  }

  if (oldRoom && oldRoom !== 'خارج الغرف') {
    emitRoomPresenceDelta(oldRoom, 'leave', target, target.id);
  }
  if (resolvedTargetRoomId && resolvedTargetRoomId !== 'خارج الغرف') {
    if (targetSocket) {
      sendRoomUsersSnapshot(targetSocket, resolvedTargetRoomId);
    }
    emitRoomPresenceDelta(resolvedTargetRoomId, 'join', target, target.id);
  }
  emitPresenceDelta('update', target);
  broadcastRoomsUpdate();
}

export const WAITING_ROOM_ID = '__waiting_room__';
const waitingRoomAutoApproveTimers = new Map<string, NodeJS.Timeout>();

function clearWaitingRoomTimer(username?: string) {
  if (!username) return;
  const key = username.trim().toLowerCase();
  const existing = waitingRoomAutoApproveTimers.get(key);
  if (existing) {
    clearTimeout(existing);
    waitingRoomAutoApproveTimers.delete(key);
  }
}

function getWaitingRoomUsersPayload(): WaitingRoomUserItem[] {
  return users
    .filter((u) => Boolean(u.isInWaitingRoom))
    .sort((a, b) => (a.waitingRoomEnteredAt || a.joinedAt || 0) - (b.waitingRoomEnteredAt || b.joinedAt || 0))
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName || u.username,
      role: u.role,
      flag: u.flag || '🇾🇪',
      ipAddress: u.ipAddress,
      deviceInfo: u.deviceInfo,
      deviceFingerprint: u.deviceFingerprint,
      targetRoom: u.waitingRoomTargetRoom || 'الغرفة العامة',
      reason: u.waitingRoomReason || 'قيد المراجعة الإدارية',
      enteredAt: u.waitingRoomEnteredAt || u.joinedAt || Date.now()
    }));
}

function broadcastWaitingRoomToStaff() {
  emitToAuthorizedStaff('waitingRoomUpdated', getWaitingRoomUsersPayload(), 'canManageWaitingRoom');
}

function evaluateWaitingRoomEntry(opts: {
  username: string;
  role: string;
  loginType: 'member' | 'register' | 'visitor';
  isUserJailed: boolean;
  isRoomSwitchOnly: boolean;
  clientIp: string;
  incomingFp?: string;
}): { required: boolean; reason: string } {
  if (opts.isUserJailed || opts.isRoomSwitchOnly) {
    return { required: false, reason: '' };
  }
  if (
    isSupremeHassan(opts.role) ||
    opts.role === 'admin' ||
    opts.role === 'super' ||
    getRoleLevel(opts.role) >= 75 ||
    hasPermission(opts.role, 'canManageWaitingRoom') ||
    hasPermission(opts.role, 'canAccessControlPanel')
  ) {
    return { required: false, reason: '' };
  }

  const mode = serverSecurity.waitingRoomMode || 'off';
  if (mode === 'off') {
    return { required: false, reason: '' };
  }
  if (mode === 'all_new') {
    return { required: true, reason: 'وضع المراجعة المسبقة لجميع الوافدين الجدد' };
  }
  if (mode === 'guests_only') {
    if (opts.loginType === 'visitor' || opts.role === 'guest') {
      return { required: true, reason: 'بانتظار موافقة الإدارة على دخول الزوار' };
    }
    return { required: false, reason: '' };
  }
  if (mode === 'suspicious_only') {
    const reasons: string[] = [];
    if (!opts.incomingFp || opts.incomingFp === 'FP-DEV-STANDARD') {
      reasons.push('جهاز بدون بصمة موثقة');
    }
    const ipCount = ipToAccountsMap.get(opts.clientIp)?.size || 0;
    if (ipCount >= 3) {
      reasons.push(`تعدد الحسابات على نفس الشبكة (${ipCount})`);
    }
    if (opts.incomingFp) {
      const fpCount = fingerprintToAccountsMap.get(opts.incomingFp)?.size || 0;
      if (fpCount >= 3) {
        reasons.push(`تعدد الحسابات على نفس الجهاز (${fpCount})`);
      }
    }
    const lowerName = opts.username.trim().toLowerCase();
    const oneHourAgo = Date.now() - 3600_000;
    if (filterAlerts.some((a) => a.timestamp >= oneHourAgo && a.username.toLowerCase() === lowerName)) {
      reasons.push('مخالفة فلتر حديثة');
    }
    if (reasons.length > 0) {
      return { required: true, reason: `فحص أمني: ${reasons.join(' • ')}` };
    }
  }
  return { required: false, reason: '' };
}

function approveUserFromWaitingRoom(targetUsername: string, approvedBy: string, overrideRoom?: string): boolean {
  const cleanName = (targetUsername || '').trim().toLowerCase();
  if (!cleanName) return false;
  const target = users.find((u) => u.username.toLowerCase() === cleanName && u.isInWaitingRoom);
  if (!target) return false;

  clearWaitingRoomTimer(target.username);
  const desiredRoom = overrideRoom || target.waitingRoomTargetRoom || 'الغرفة العامة';
  let resolvedRoom = resolveCanonicalRoomId(desiredRoom) || 'الغرفة العامة';
  const canBypassCap =
    isSupremeHassan(target) ||
    target.role === 'admin' ||
    getRoleLevel(target.role) >= getRoleLevel('admin') ||
    (resolvedRoom === 'سجن حسان برو' && Boolean(target.isJailed));

  let capacityNotice: string | null = null;
  if (!canBypassCap) {
    const capDef = findRoomDefinition(resolvedRoom);
    const capMax = Number(capDef?.maxMembers || 0);
    if (capDef && capMax > 0) {
      const occ = countActiveRoomOccupants(capDef, cleanName);
      if (occ >= capMax) {
        const generalDef = findRoomDefinition('الغرفة العامة');
        const generalMax = Number(generalDef?.maxMembers || 0);
        const generalHasSpace =
          capDef.id !== 'الغرفة العامة' &&
          (!generalDef || generalMax <= 0 || countActiveRoomOccupants(generalDef, cleanName) < generalMax);
        if (generalHasSpace) {
          resolvedRoom = 'الغرفة العامة';
          capacityNotice = `⚠️ غرفة [${capDef.name}] ممتلئة حالياً (${occ}/${capMax} عضو)، تم نقلك تلقائياً إلى الغرفة العامة.`;
        } else {
          resolvedRoom = 'خارج الغرف';
          capacityNotice = `⚠️ غرفة [${capDef.name}] ممتلئة حالياً (${occ}/${capMax} عضو)، تم إدخالك إلى الردهة (خارج الغرف) لاختيار غرفة متاحة.`;
        }
      }
    }
  }

  target.isInWaitingRoom = false;
  target.waitingRoomTargetRoom = undefined;
  target.waitingRoomReason = undefined;
  target.waitingRoomEnteredAt = undefined;
  target.room = resolvedRoom;
  target.lastActiveTime = Date.now();

  for (const sess of activeSessions.values()) {
    if (sess.user && sess.user.username.toLowerCase() === cleanName) {
      sess.user.isInWaitingRoom = false;
      sess.user.waitingRoomTargetRoom = undefined;
      sess.user.waitingRoomReason = undefined;
      sess.user.waitingRoomEnteredAt = undefined;
      sess.user.room = resolvedRoom;
      sess.lastActiveTime = Date.now();
    }
  }
  persistActiveSessions();

  const isInRealRoom = Boolean(resolvedRoom && resolvedRoom !== 'خارج الغرف');
  const targetSocket = io.sockets.sockets.get(target.id);
  if (targetSocket) {
    targetSocket.leave(WAITING_ROOM_ID);
    if (isInRealRoom) {
      targetSocket.join(resolvedRoom);
    }
    targetSocket.emit('roomJoined', { user: toPublicConnectedUser(target, { includePii: true }) });
    targetSocket.emit('waitingRoomApproved', { room: resolvedRoom, approvedBy });
    if (capacityNotice) {
      targetSocket.emit('systemAlert', capacityNotice);
    }
    if (isInRealRoom) {
      emitRoomContextSync(targetSocket, resolvedRoom);
      emitRecentRoomHistoryToSocket(targetSocket, resolvedRoom, target);
    } else {
      targetSocket.emit('roomUsers', { room: 'خارج الغرف', users: [] });
      targetSocket.emit('currentLiveBroadcast', null);
      targetSocket.emit('roomHistoryMeta', { room: 'خارج الغرف', hasMore: false });
      targetSocket.emit('chatHistory', []);
    }
  }

  if (isInRealRoom) {
    users
      .filter((u) => u.room === resolvedRoom && u.isVoice && u.id !== target.id)
      .forEach((speaker) => {
        io.to(speaker.id).emit('voiceNewListener', {
          id: target.id,
          username: target.username
        });
      });
  }

  if (!target.isGhost && isInRealRoom) {
    recordRecentLogin({
      username: target.username,
      displayName: target.displayName || target.username,
      avatarUrl: target.avatarUrl,
      nameBannerUrl: target.nameBannerUrl,
      statusQuote: target.statusQuote,
      statusColor: target.statusColor,
      flag: target.flag,
      flagNumber: target.flagNumber,
      room: resolvedRoom,
      role: target.role,
      timestamp: Date.now(),
      time: getCurrentTimeString()
    });
    const entryMessage: StoredMessage = {
      id: `enter-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      room: resolvedRoom,
      username: target.username,
      avatarUrl: target.avatarUrl,
      nameBannerUrl: target.nameBannerUrl,
      flag: target.flag,
      badge: `${resolvedRoom} Room | دخل الى`,
      badgeColor: 'text-amber-400',
      text: `دخل ${target.username} إلى ${resolvedRoom} أهلاً وسهلاً 🦅`,
      time: getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(entryMessage);
    pruneRoomChatHistory(resolvedRoom);
    saveHistory();
    io.to(resolvedRoom).emit('message', entryMessage);
    if (target.royalEntryEnabled) {
      io.to(resolvedRoom).emit('vipEntranceEffect', {
        username: target.username,
        displayName: target.displayName || target.username,
        role: target.role,
        avatarUrl: target.avatarUrl,
        nameGradient: target.nameGradient
      });
    }
  }

  if (targetSocket) {
    if (isInRealRoom) {
      const currentRoomObj = chatRooms.find((r) => r.id === resolvedRoom);
      const roomTitle = currentRoomObj?.name || `${resolvedRoom} Room`;
      const curRoomSettings = getRoomSettings(resolvedRoom);
      if (curRoomSettings?.welcomeEnabled !== false && curRoomSettings?.welcomeMessage && curRoomSettings.welcomeMessage.trim()) {
        targetSocket.emit('message', {
          id: `welcome-room-${Date.now()}`,
          room: resolvedRoom,
          username: roomTitle,
          badge: 'ترحـيـب الغرفة',
          badgeColor: 'text-amber-500',
          text: curRoomSettings.welcomeMessage.trim(),
          time: getCurrentTimeString(),
          timestamp: Date.now()
        });
      }
    }
    if (generalWelcomeSettings.enabled && generalWelcomeSettings.message && generalWelcomeSettings.message.trim()) {
      targetSocket.emit('message', {
        id: `welcome-gen-${Date.now()}`,
        room: resolvedRoom,
        username: generalWelcomeSettings.title || 'إدارة حسان برو',
        badge: 'ترحـيـب عام',
        badgeColor: 'text-red-600',
        text: generalWelcomeSettings.message.trim(),
        time: getCurrentTimeString(),
        timestamp: Date.now() + 1
      });
    }
  }

  if (isInRealRoom) {
    if (targetSocket) {
      sendRoomUsersSnapshot(targetSocket, resolvedRoom);
    }
    emitRoomPresenceDelta(resolvedRoom, 'join', target, target.id);
  }
  emitPresenceDelta('update', target);
  broadcastRoomsUpdate();
  broadcastWaitingRoomToStaff();
  logMonitorEvent('security', `تمت الموافقة على دخول [${target.username}] من غرفة الانتظار إلى [${resolvedRoom}] بواسطة [${approvedBy}]`, approvedBy, target.username);
  if (isInRealRoom) {
    botEngine.onUserJoinedRoom(target, resolvedRoom);
  }
  return true;
}

function scheduleWaitingRoomAutoApprove(username: string) {
  clearWaitingRoomTimer(username);
  const autoSecs = Math.max(0, Math.min(3600, Math.floor(Number(serverSecurity.waitingRoomAutoApproveSeconds || 0))));
  if (autoSecs <= 0) return;
  const key = username.trim().toLowerCase();
  const timer = setTimeout(() => {
    waitingRoomAutoApproveTimers.delete(key);
    approveUserFromWaitingRoom(username, 'الموافقة التلقائية ⏱️');
  }, autoSecs * 1000);
  waitingRoomAutoApproveTimers.set(key, timer);
}

export function clearPendingPresenceTimersForUser(username?: string) {
  const uLower = (username || '').trim().toLowerCase();
  if (!uLower) return;
  if (pendingAwayTimers.has(uLower)) {
    clearTimeout(pendingAwayTimers.get(uLower)!);
    pendingAwayTimers.delete(uLower);
  }
  if (pendingMicGraceTimers.has(uLower)) {
    clearTimeout(pendingMicGraceTimers.get(uLower)!);
    pendingMicGraceTimers.delete(uLower);
  }
  if (pendingClosingTimers.has(uLower)) {
    clearTimeout(pendingClosingTimers.get(uLower)!);
    pendingClosingTimers.delete(uLower);
  }
}

export function finalizeDisconnectedUserOffline(
  targetOrUsername: ConnectedUser | string,
  expectedSocketId?: string,
  reason: 'offline_grace_expired' | 'browser_close' | 'sweep' = 'offline_grace_expired',
  forceDisconnectStaleSocket = false
): boolean {
  const targetLower = (
    typeof targetOrUsername === 'string' ? targetOrUsername : targetOrUsername?.username || ''
  )
    .trim()
    .toLowerCase();
  const idx = users.findIndex((u) =>
    typeof targetOrUsername === 'string'
      ? u.username.toLowerCase() === targetLower
      : u.id === targetOrUsername.id || (targetLower && u.username.toLowerCase() === targetLower)
  );
  if (idx === -1) return false;
  const target = users[idx];
  if (target.isBot) return false;
  if (expectedSocketId && target.id !== expectedSocketId) return false;

  const existingSock = io.sockets.sockets.get(target.id) as AnnotatedSocket | undefined;
  if (existingSock?.connected) {
    if (!forceDisconnectStaleSocket) {
      return false;
    }
    existingSock.__explicitTermination = true;
    try {
      existingSock.disconnect(true);
    } catch {}
  }

  const uLower = target.username.toLowerCase();
  clearPendingPresenceTimersForUser(uLower);
  clearWaitingRoomTimer(uLower);

  endActivePrivateCallForUser(target.id, target.username, 'انقطع اتصال الطرف الآخر');
  clearVoiceFallbackForUser(target.id, io);
  cleanupUserLiveState(target.id, undefined, target.username);
  const clearedRooms = clearUserRaiseHandEverywhere(target.username);
  clearedRooms.forEach((r) => io.to(r).emit('raiseHandQueueUpdated', { room: r, queue: getRaiseHandQueue(r) }));

  if (target.micSlot !== null || target.isVoice) {
    releaseUserMic(target, target.room);
  }

  const wasWaiting = Boolean(target.isInWaitingRoom);
  target.presenceState = 'offline';
  target.micSlot = null;
  target.isVoice = false;
  target.isSpeaking = false;
  target.isSharingMusic = false;
  users.splice(idx, 1);

  const regEntry = getRegisteredMember(target.username)?.member;
  if (regEntry) {
    regEntry.lastSeen = Date.now();
  }

  for (const sess of activeSessions.values()) {
    if (sess.user && sess.user.username.toLowerCase() === uLower && sess.currentSocketId === target.id) {
      sess.user.presenceState = 'offline';
      sess.user.micSlot = null;
      sess.user.isVoice = false;
      sess.user.isSpeaking = false;
      sess.user.isSharingMusic = false;
    }
  }

  if (reason === 'browser_close') {
    logMonitorEvent('leave', `غادر ${target.username} الدردشة بإغلاق المتصفح`, target.username);
  }

  const leaveMessage = buildDisconnectLeaveRoomMessage({
    user: target,
    reason,
    time: getCurrentTimeString(),
    waitingRoomId: WAITING_ROOM_ID,
    wasWaiting,
    isGhost: Boolean(target.isGhost)
  });
  if (leaveMessage) {
    chatHistory.push(leaveMessage);
    publishRoomChatUpsert(leaveMessage);
    pruneRoomChatHistory(leaveMessage.room);
    saveHistory();
    io.to(leaveMessage.room).emit('message', leaveMessage);
  }

  io.emit('userPresenceUpdated', { userId: target.id, username: target.username, state: 'offline' });
  if (target.room && target.room !== 'خارج الغرف' && target.room !== WAITING_ROOM_ID) {
    emitRoomPresenceDelta(target.room, 'leave', target, target.id);
  }
  if (wasWaiting) {
    broadcastWaitingRoomToStaff();
  }
  emitPresenceDelta('leave', target);
  broadcastRoomsUpdate();
  emitRegisteredMemberDelta('upsert', target.username);
  broadcastActiveSessionsUpdate(target.username);
  return true;
}

export function scheduleOfflineGraceTimer(uName: string, socketId: string) {
  const uLower = uName.trim().toLowerCase();
  if (!uLower) return;
  if (pendingAwayTimers.has(uLower)) {
    clearTimeout(pendingAwayTimers.get(uLower)!);
    pendingAwayTimers.delete(uLower);
  }
  const offlineGraceMs = Math.max(10, Number(serverSecurity.offlineGraceSeconds ?? 60)) * 1000;
  const awayTimer = setTimeout(() => {
    pendingAwayTimers.delete(uLower);
    const currentU = users.find((u) => u.username.toLowerCase() === uLower);
    if (currentU && currentU.id === socketId && !io.sockets.sockets.get(currentU.id)?.connected) {
      finalizeDisconnectedUserOffline(currentU, socketId, 'offline_grace_expired');
    }
  }, offlineGraceMs);
  if (typeof awayTimer.unref === 'function') awayTimer.unref();
  pendingAwayTimers.set(uLower, awayTimer);
}

export function buildAdminActiveSessionsList() {
  return Array.from(activeSessions.values())
    .filter((s) => !s.isExplicitlyLoggedOut && s.user?.username)
    .map((s) => ({
      sessionId: getOpaqueSessionId(s.sessionToken),
      username: s.user.username,
      role: s.user.role,
      room: s.user.room,
      ip: s.user.ipAddress || s.user.ip || 'غير مسجل',
      device: s.user.deviceInfo || 'جهاز غير معروف',
      flag: s.user.flag || '🇾🇪',
      lastActive: s.lastActiveTime,
      currentSocketId: s.currentSocketId,
      isOnline: users.some(
        (u) =>
          u.id === s.currentSocketId &&
          u.presenceState !== 'offline' &&
          Boolean(io.sockets.sockets.get(u.id)?.connected)
      )
    }));
}

export function broadcastActiveSessionsUpdate(affectedUsername?: string) {
  const adminList = buildAdminActiveSessionsList();
  emitToAuthorizedStaff('activeSessionsList', adminList);

  if (affectedUsername && typeof affectedUsername === 'string') {
    const uLower = affectedUsername.trim().toLowerCase();
    if (!uLower) return;
    const userSessions = Array.from(activeSessions.values()).filter(
      (s) => s.user?.username?.toLowerCase() === uLower && !s.isExplicitlyLoggedOut
    );
    const matchingSockets = new Set<string>();
    users.forEach((u) => {
      if (u.username.toLowerCase() === uLower) matchingSockets.add(u.id);
    });
    userSessions.forEach((s) => {
      if (s.currentSocketId) matchingSockets.add(s.currentSocketId);
    });
    for (const sid of matchingSockets) {
      const sock = io.sockets.sockets.get(sid);
      if (!sock) continue;
      const personalList = userSessions.map((s) => ({
        sessionId: getOpaqueSessionId(s.sessionToken),
        device: s.user.deviceInfo || 'متصفح / جهاز',
        room: s.user.room,
        lastActive: s.lastActiveTime,
        isCurrent: s.currentSocketId === sid
      }));
      sock.emit('myActiveSessionsList', personalList);
    }
  }
}

export function forceDisconnectUserSessions(options: {
  username?: string;
  sessionToken?: string;
  excludeToken?: string;
  excludeSocketId?: string;
  event?: 'kickedByAdmin' | 'sessionRestoreFailed' | 'forceLogout';
  reason?: string;
  by?: string;
  bumpVersion?: boolean;
  skipBroadcastSessions?: boolean;
}): number {
  const {
    username,
    sessionToken,
    excludeToken,
    excludeSocketId,
    event = 'kickedByAdmin',
    reason = 'تم إنهاء جلستك.',
    by = 'النظام',
    bumpVersion = true,
    skipBroadcastSessions = false
  } = options;

  const lowerUsername = username ? username.trim().toLowerCase() : '';
  const targetSocketIds = new Set<string>();
  const affectedUsernames = new Set<string>();
  if (username) affectedUsernames.add(username);

  let effectiveSessionUsername = username;

  if (sessionToken && sessionToken !== excludeToken) {
    const sess = activeSessions.get(sessionToken);
    if (sess) {
      if (sess.user?.username && !effectiveSessionUsername) {
        effectiveSessionUsername = sess.user.username;
        affectedUsernames.add(sess.user.username);
      }
      if (sess.currentSocketId && sess.currentSocketId !== excludeSocketId) {
        targetSocketIds.add(sess.currentSocketId);
      }
    }
  }

  for (const [tok, sess] of activeSessions.entries()) {
    if (excludeToken && tok === excludeToken) continue;
    const matchesToken = Boolean(sessionToken && tok === sessionToken);
    const matchesUser = Boolean(lowerUsername && sess.user?.username?.toLowerCase() === lowerUsername);
    if (matchesToken || matchesUser) {
      if (sess.user?.username) affectedUsernames.add(sess.user.username);
      if (sess.currentSocketId && sess.currentSocketId !== excludeSocketId) {
        targetSocketIds.add(sess.currentSocketId);
      }
    }
  }

  if (lowerUsername && (!sessionToken || !excludeToken)) {
    users.forEach((u) => {
      if (u.username.toLowerCase() === lowerUsername && u.id !== excludeSocketId) {
        targetSocketIds.add(u.id);
      }
    });
    for (const [aSid, aUser] of adminPanelUsers.entries()) {
      if (aUser?.username?.toLowerCase() === lowerUsername && aSid !== excludeSocketId) {
        targetSocketIds.add(aSid);
      }
    }
  } else if (!lowerUsername && sessionToken) {
    const effLower = effectiveSessionUsername?.trim().toLowerCase();
    if (effLower) {
      for (const [aSid, aUser] of adminPanelUsers.entries()) {
        if (aUser?.username?.toLowerCase() === effLower && aSid !== excludeSocketId) {
          targetSocketIds.add(aSid);
        }
      }
    }
  }

  // Revoke tokens first so no reconnect attempt can slip through
  if (sessionToken || effectiveSessionUsername) {
    revokeUserSessionTokens({
      sessionToken,
      username: sessionToken ? (bumpVersion ? effectiveSessionUsername : undefined) : effectiveSessionUsername,
      bumpVersion,
      excludeToken
    });
  }

  let terminatedCount = 0;
  let anyPresenceRemoved = false;

  for (const sid of targetSocketIds) {
    if (sid === excludeSocketId) continue;
    terminatedCount++;

    const uIdx = users.findIndex((u) => u.id === sid);
    const liveUser = uIdx !== -1 ? users[uIdx] : undefined;
    const uname = liveUser?.username || effectiveSessionUsername;
    if (uname) affectedUsernames.add(uname);

    endActivePrivateCallForUser(sid, uname, 'تم إنهاء الجلسة');
    clearVoiceFallbackForUser(sid, io);
    cleanupUserLiveState(sid, undefined, uname);
    if (uname) {
      const clearedRooms = clearUserRaiseHandEverywhere(uname);
      clearedRooms.forEach((r) => io.to(r).emit('raiseHandQueueUpdated', { room: r, queue: getRaiseHandQueue(r) }));
      cleanupWatchTogetherHost(uname);
    }

    if (uIdx !== -1 && liveUser) {
      if (liveUser.micSlot !== null || liveUser.isVoice) {
        releaseUserMic(liveUser, liveUser.room);
      }
      users.splice(uIdx, 1);
      anyPresenceRemoved = true;
      const wasWaiting = Boolean(liveUser.isInWaitingRoom);
      if (liveUser.room && liveUser.room !== 'خارج الغرف' && liveUser.room !== WAITING_ROOM_ID) {
        emitRoomPresenceDelta(liveUser.room, 'leave', liveUser, sid);
      }
      if (wasWaiting) {
        broadcastWaitingRoomToStaff();
      }
      emitPresenceDelta('leave', liveUser);
      const uLow = liveUser.username.toLowerCase();
      clearWaitingRoomTimer(uLow);
      if (pendingAwayTimers.has(uLow)) {
        clearTimeout(pendingAwayTimers.get(uLow)!);
        pendingAwayTimers.delete(uLow);
      }
      if (pendingMicGraceTimers.has(uLow)) {
        clearTimeout(pendingMicGraceTimers.get(uLow)!);
        pendingMicGraceTimers.delete(uLow);
      }
    }

    adminPanelUsers.delete(sid);

    const targetSock = io.sockets.sockets.get(sid) as AnnotatedSocket | undefined;
    if (targetSock) {
      targetSock.__explicitTermination = true;
      if (event === 'sessionRestoreFailed') {
        targetSock.emit('sessionRestoreFailed', { reason });
      } else if (event === 'forceLogout') {
        targetSock.emit('forceLogout', { reason: 'terminated', message: reason });
      } else {
        targetSock.emit('kickedByAdmin', { reason, by });
      }
      try {
        targetSock.disconnect(true);
      } catch {}
    } else {
      if (event === 'sessionRestoreFailed') {
        io.to(sid).emit('sessionRestoreFailed', { reason });
      } else if (event === 'forceLogout') {
        io.to(sid).emit('forceLogout', { reason: 'terminated', message: reason });
      } else {
        io.to(sid).emit('kickedByAdmin', { reason, by });
      }
    }
  }

  if (anyPresenceRemoved) {
    broadcastRoomsUpdate();
    io.emit('roomStatsUpdated', getRoomStatistics());
  }

  if (!skipBroadcastSessions) {
    const primaryAffected = effectiveSessionUsername || Array.from(affectedUsernames)[0];
    broadcastActiveSessionsUpdate(primaryAffected);
  }

  return Math.max(terminatedCount, sessionToken ? 1 : 0);
}

// Wall Posts Persistence via Data Layer (الحائط - حفظ دائم للمنشورات مع سقف الحذف التلقائي)
let wallPosts: WallPost[] = [];
let wallVersionCounter = 1;

function bumpWallVersion() {
  wallVersionCounter += 1;
}

function getWallMetaSnapshot() {
  return {
    count: wallPosts.length,
    latestTimestamp: wallPosts[0]?.timestamp || 0,
    unreadHintTimestamps: wallPosts.slice(0, 50).map((p) => p.timestamp || 0),
    version: getWallVersionString()
  };
}

function getWallVersionString(): string {
  const topId = wallPosts[0]?.id || 'empty';
  return `${wallPosts.length}:${wallVersionCounter}:${topId}`;
}

function getConfigVersionsSnapshot() {
  const roomStats = getRoomStatistics();
  const recent = getRecentLogins();
  const publicSec = {
    marqueeTicker: serverSecurity.marqueeTicker,
    guestsAllowed: serverSecurity.guestsAllowed,
    emergencyLockdown: serverSecurity.emergencyLockdown,
    blockExternalLinks: serverSecurity.blockExternalLinks,
    offlineGraceSeconds: serverSecurity.offlineGraceSeconds ?? 60,
    micGraceSeconds: serverSecurity.micGraceSeconds ?? 90,
    awayDelaySeconds: serverSecurity.awayDelaySeconds ?? 120,
    reconnectBannerDelaySeconds: serverSecurity.reconnectBannerDelaySeconds ?? 10,
    likeCooldownSeconds: serverSecurity.likeCooldownSeconds ?? 60,
    waitingRoomMode: serverSecurity.waitingRoomMode || 'off',
    waitingRoomWelcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
    waitingRoomAutoApproveSeconds: serverSecurity.waitingRoomAutoApproveSeconds || 0
  };
  return {
    emblems: getOrComputeCachedVersionHash('emblems', () => emblemsConfig),
    membershipCatalog: getOrComputeCachedVersionHash('membershipCatalog', () => membershipDesignCatalog),
    shortcuts: getOrComputeCachedVersionHash('shortcuts', () => chatShortcuts),
    roles: getOrComputeCachedVersionHash('roles', () => ({ rolesConfig, rolePermissions })),
    appearance: getOrComputeCachedVersionHash('appearance', () => ({ globalAppearance, generalWelcomeSettings, likesSettings })),
    quality: getOrComputeCachedVersionHash('quality', () => chatQualitySettings),
    rooms: getOrComputeCachedVersionHash('rooms', () =>
      chatRooms.map((r) => ({
        id: r.id,
        name: r.name,
        desc: r.desc,
        bannerUrl: r.bannerUrl,
        isPasswordProtected: r.isPasswordProtected,
        voiceLimit: r.voiceLimit,
        micMaxDurationSeconds: r.micMaxDurationSeconds,
        maxMembers: r.maxMembers
      }))
    ),
    roomStats: computeVersionHash(roomStats.map((rs) => ({ id: rs.id, count: rs.count, voiceCount: rs.voiceCount }))),
    serverSecurity: getOrComputeCachedVersionHash('serverSecurity', () => publicSec),
    recentLogins: computeVersionHash(recent.map((r) => `${r.username}:${r.timestamp}`)),
    retentionLimits: getOrComputeCachedVersionHash('retentionLimits', () => messageRetentionLimits),
    wall: getWallVersionString(),
    registeredMembers: getRegisteredMembersVersionString(),
    stories: computeVersionHash(
      getActiveStories().map((s) => ({
        id: s.id,
        likes: s.likes,
        commentsCount: s.comments?.length || 0
      }))
    )
  };
}

function serializeWallPostForClient(post: WallPost): WallPost {
  if (!post || !('flag' in post)) return post;
  const { flag: _omitFlag, ...rest } = post;
  return rest;
}

function saveWallPosts() {
  pruneWallPosts();
  bumpWallVersion();
  try {
    dataManager.saveWallPosts(wallPosts);
  } catch (err) {
    console.error('[Data Layer] Error saving wall posts:', err);
  }
}

function loadWallPosts() {
  try {
    const data = dataManager.loadWallPostsSync<WallPost[]>([]);
    if (Array.isArray(data)) {
      const mapped = data.map((p) => {
        let ts = p.timestamp;
        if (!ts && p.id?.startsWith('post-')) {
          const parsed = Number(p.id.replace('post-', ''));
          if (parsed && !isNaN(parsed)) ts = parsed;
        }
        const { flag: _omitFlag, ...postRest } = p;
        return {
          ...postRest,
          timestamp: ts || Date.now(),
          updatedAt: p.updatedAt || ts || Date.now(),
          time: p.time && p.time !== 'الآن' ? p.time : getCurrentTimeString()
        };
      });
      wallPosts.splice(0, wallPosts.length, ...mapped);
      if (typeof pruneWallPosts === 'function') {
        pruneWallPosts();
      } else {
        const cap = clampRetentionNumber(
          messageRetentionLimits.wallMaxPosts,
          RETENTION_HARD_CAPS.WALL_MAX_MIN,
          RETENTION_HARD_CAPS.WALL_MAX_LIMIT,
          100
        );
        if (wallPosts.length > cap) wallPosts.length = cap;
      }
      bumpWallVersion();
      return;
    }
  } catch (err) {
    console.error('[Data Layer] Error loading wall posts:', err);
  }
  wallPosts.splice(0, wallPosts.length);
}
loadWallPosts();

// 24-Hour Stories / Khwater Persistence via Data Layer (نظام الخواطر والحالات - حذف تلقائي بعد 24 ساعة)
let storiesList: StoryItem[] = [];
let pendingExpiredStoriesForArchive: StoryItem[] = [];

function archiveExpiredStoriesList(expiredStories: StoryItem[]): { archivedCount: number; unarchivedUrls: string[] } {
  if (!Array.isArray(expiredStories) || expiredStories.length === 0) {
    return { archivedCount: 0, unarchivedUrls: [] };
  }
  let archivedCount = 0;
  let membersChanged = false;
  const unarchivedUrls: string[] = [];
  const now = Date.now();

  for (const story of expiredStories) {
    if (!story || !story.mediaUrl) continue;
    const regFound = story.username ? getRegisteredMember(story.username) : null;
    if (!regFound || regFound.member.role === 'guest') {
      unarchivedUrls.push(story.mediaUrl);
      continue;
    }
    const member = regFound.member;
    if (!Array.isArray(member.archivedStories)) member.archivedStories = [];
    if (!member.archivedStories.some((a) => a.id === story.id)) {
      member.archivedStories.unshift({
        id: story.id,
        title: sanitizeText(story.caption || 'خاطرة مؤرشفة').slice(0, 60) || 'خاطرة مؤرشفة',
        mediaUrl: story.mediaUrl,
        mediaType: story.mediaType === 'video' ? 'video' : 'image',
        createdAt: story.createdAt || now,
        archivedAt: now
      });
      if (member.archivedStories.length > 30) {
        const evicted = member.archivedStories.slice(30);
        member.archivedStories = member.archivedStories.slice(0, 30);
        evicted.forEach((ev) => {
          if (ev?.mediaUrl) unarchivedUrls.push(ev.mediaUrl);
        });
      }
      archivedCount++;
      membersChanged = true;
    }
  }
  if (membersChanged) {
    saveMembers();
  }
  return { archivedCount, unarchivedUrls };
}

function getActiveStories(): StoryItem[] {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return storiesList
    .filter((s) => s.createdAt > cutoff)
    .map((s) => {
      if (!('flag' in s)) return s;
      const { flag: _omitFlag, ...rest } = s;
      return rest;
    });
}

function saveStories() {
  try {
    dataManager.saveStories(getActiveStories());
  } catch (err) {
    console.error('[Data Layer] Error saving stories:', err);
  }
}

function loadStories() {
  try {
    const data = dataManager.loadStoriesSync<StoryItem[]>([]);
    if (Array.isArray(data)) {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      const expired = data.filter((s: StoryItem) => s && s.createdAt <= cutoff);
      const active = data.filter((s: StoryItem) => s && s.createdAt > cutoff);
      storiesList.splice(0, storiesList.length, ...active);
      if (expired.length > 0) {
        if (Object.keys(registeredMembers).length > 1) {
          const { unarchivedUrls } = archiveExpiredStoriesList(expired);
          if (unarchivedUrls.length > 0) {
            scheduleOrphanMediaCleanup(unarchivedUrls);
          }
          saveStories();
        } else {
          pendingExpiredStoriesForArchive.push(...expired);
        }
      }
      return;
    }
  } catch (err) {
    console.error('[Data Layer] Error loading stories:', err);
  }
  storiesList.splice(0, storiesList.length);
}
loadStories();

/**
 * Comprehensive collection hydration from Data Layer / Cloud / MongoDB storage.
 * Ensures in-memory state matches persistent database state whenever connection
 * warms up or reconnects, without risk of wiping existing data with blank defaults.
 */
export function hydrateAllCollectionsFromStorage(isRehydration = false) {
  try {
    loadRolesConfig();
    loadRolePermissions();
    sessionSigningSecret = loadOrCreateSessionSigningSecret();
    uidToUsernameMap.clear();
    loadSessionRevocations();
    loadPendingSocketWarnings();
    loadMessageRetentionLimits();
    loadOfflinePrivateMessages();
    loadPrivateChatHistory();
    loadMonitoredWords();
    loadAuditLogs();
    loadServerSecurity();
    loadLikesSettings();
    loadStaffMemos();
    loadChatRooms();
    loadRoomSettings();
    loadGlobalAppearance();
    loadChatQualitySettings();
    loadMembershipDesignCatalog();
    loadGeneralWelcome();
    loadEmblems();
    loadShortcuts();
    loadWallPosts();
    loadStories();
    loadRoomPolls();
    loadRoomPinnedMessages();
    loadWatchTogetherStates();
    loadRecentLogins();
    loadBans();
    loadJailed();
    loadMutes();
    loadAutoBackupState();
    scheduleAutoBackupLoop();
    if (isRehydration) {
      reloadWebPushFromStorage();
      reloadServerGamesFromStorage();
    } else {
      initWebPushService();
      initServerGamesEngine();
    }
    sweepExpiredSelfDestructPms(false);

    // Rehydrate registered members
    const loadedMembers = dataManager.loadMembersSync<Record<string, RegisteredMemberInfo>>({});
    if (loadedMembers && typeof loadedMembers === 'object' && Object.keys(loadedMembers).length > 0) {
      Object.assign(registeredMembers, loadedMembers);
      for (const m of Object.values(registeredMembers)) {
        if (m && m.password && !m.password.startsWith('$2a$') && !m.password.startsWith('$2b$')) {
          m.password = hashPassword(m.password);
        }
      }
    }
    if (pendingExpiredStoriesForArchive.length > 0) {
      const toArchive = pendingExpiredStoriesForArchive.splice(0);
      archiveExpiredStoriesList(toArchive);
      saveStories();
    }

    // Ensure primary admin account always possesses supreme role 'hassan' and honors ADMIN_PASSWORD env var if configured
    syncAdminEnvPassword();

    // Rehydrate active user sessions (dropping stale/revoked token versions)
    const loadedSessions = dataManager.loadSessionsSync<Record<string, UserSession>>({});
    if (loadedSessions && typeof loadedSessions === 'object') {
      (Object.values(loadedSessions) as UserSession[]).forEach((sess) => {
        if (sess && sess.sessionToken && sess.user && !sess.isExplicitlyLoggedOut) {
          if (sess.user.username.toLowerCase() === 'admin') {
            sess.user.role = 'hassan';
          }
          const minVer = getMemberTokenVersion(sess.user.username);
          const sessVer = typeof sess.tokenVersion === 'number' && sess.tokenVersion >= 1 ? sess.tokenVersion : 1;
          if (sessVer >= minVer && !revokedSessionTokens.has(sess.sessionToken)) {
            activeSessions.set(sess.sessionToken, sess);
            usernameToSessionMap.set(sess.user.username.toLowerCase(), sess.sessionToken);
          }
        }
      });
    }

    // Rehydrate recent chat history in-place so botEngine keeps the live reference
    if (isEphemeralRoomsEnabled()) {
      chatHistory.splice(0, chatHistory.length);
    } else {
      const historyData = dataManager.loadChatHistorySync<StoredMessage[]>([]);
      if (Array.isArray(historyData) && historyData.length > 0) {
        chatHistory.splice(0, chatHistory.length, ...historyData);
        pruneRoomChatHistory();
      }
    }
    pruneWallPosts();

    invalidateConfigVersionCache();
    regMemberLowerKeyMap.clear();

    if (isRehydration) {
      rebuildAuditMapsFromMembers();
      ensureAllFlagNumbers();
      if (typeof botEngine !== 'undefined') {
        botEngine.rehydrateFromStorage(false);
      }
      console.log('🔄 [Data Layer] Re-hydrated all collections from persistent/cloud storage.');
      io.emit('rolesConfigUpdated', rolesConfig);
      io.emit('rolePermissionsUpdated', rolePermissions);
      io.emit('roomsUpdated', getChatRoomsWithLiveCounts());
      io.emit('roomStatsUpdated', getRoomStatistics());
      io.emit('wallMetaUpdated', getWallMetaSnapshot());
      io.emit('storiesUpdated', getActiveStories());
      io.emit('shortcutsUpdated', chatShortcuts);
      io.emit('emblemsUpdated', emblemsConfig);
      io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
      io.emit('falconAssetsUpdated', {
        falconChatBanner: emblemsConfig.falconChatBanner,
        falconAvatarIcon: emblemsConfig.falconAvatarIcon
      });
      io.emit('globalAppearanceUpdated', globalAppearance);
      io.emit('chatQualityUpdated', chatQualitySettings);
      broadcastAllRegisteredMembers();
      emitToAuthorizedStaff('monitoredWordsUpdated', monitoredWords);
      io.emit('messageRetentionLimitsUpdated', messageRetentionLimits);
      broadcastRecentLoginsToLobby();
    }
  } catch (err) {
    console.error('Error during hydrateAllCollectionsFromStorage:', err);
  }
}

// Initialize Bot System Engine & Controller (bot.ts & botController.ts)
const botEngine = createBotEngine({
  io,
  dataManager,
  users,
  registeredMembers,
  chatRooms,
  chatHistory,
  getCurrentTimeString,
  saveHistory,
  pruneRoomChatHistory,
  saveMembers,
  broadcastRoomUsers,
  emitRoomPresenceDelta: (room, type, targetUser, excludeSocketId) =>
    emitRoomPresenceDelta(room, type, targetUser as ConnectedUser, excludeSocketId),
  broadcastAllUsers,
  emitPresenceDelta: (type, targetUser) => emitPresenceDelta(type, targetUser as ConnectedUser),
  broadcastAllRegisteredMembers,
  broadcastRoomsUpdate,
  logMonitorEvent,
  hashPassword,
  privateChatHistory,
  getPmPairKey,
  savePrivateChatHistory,
  offlinePrivateMessages,
  saveOfflinePrivateMessages,
  assignOrGetFlagNumber,
  publishRoomChatUpsert,
  onAwardTriviaPoints: (targetUsername: string, pts: number, reason: string) => {
    const cleanTarget = String(targetUsername || '').trim();
    if (!cleanTarget || !Number.isFinite(pts) || pts <= 0) return;
    const regFound = getRegisteredMember(cleanTarget)?.member;
    let newBalance = 0;
    if (regFound) {
      regFound.points = (regFound.points || 0) + pts;
      newBalance = regFound.points;
      saveMembers();
    }
    const liveUser = users.find((u) => u.username.toLowerCase() === cleanTarget.toLowerCase());
    if (liveUser) {
      liveUser.points = regFound ? regFound.points : (liveUser.points || 0) + pts;
      newBalance = liveUser.points;
      io.to(liveUser.id).emit('userPointsUpdated', {
        points: liveUser.points,
        reason: reason || 'فوز في مسابقة البوت الذكي 🎯',
        added: pts
      });
    }
    recordPointsLedger(cleanTarget, pts, 'game_win', reason || 'فوز في مسابقة البوت الذكي 🎯');
    if (newBalance > 0) {
      emitRegisteredMemberDelta('upsert', cleanTarget);
    }
  }
});

const botController = registerBotController({
  io,
  botEngine,
  users,
  findSocketUser,
  logMonitorEvent,
  getRoleLevel
});

// Hook into DataManager hydration event whenever MongoDB / Cloud storage completes cache warmup
dataManager.onHydrated(() => {
  hydrateAllCollectionsFromStorage(true);
});

// 24-Hour Auto-cleanup Interval: archives registered members' stories before pruning expired items
setInterval(() => {
  const prevCount = storiesList.length;
  const now = Date.now();
  const cutoff = now - 24 * 60 * 60 * 1000;

  const expiredStories = storiesList.filter((s) => s && s.createdAt <= cutoff);
  const cleaned = getActiveStories();
  if (expiredStories.length > 0 || cleaned.length !== prevCount) {
    const { unarchivedUrls } = archiveExpiredStoriesList(expiredStories);
    unarchivedUrls.forEach((mediaUrl) => {
      if (mediaUrl.startsWith('/uploads/')) {
        const filename = path.basename(mediaUrl);
        const filePath = path.join(uploadsDir, filename);
        if (fs.existsSync(filePath)) {
          try { fs.unlinkSync(filePath); } catch {}
        }
      }
    });
    storiesList.splice(0, storiesList.length, ...cleaned);
    saveStories();
    io.emit('storiesUpdated', getActiveStories());
    if (unarchivedUrls.length > 0) {
      scheduleOrphanMediaCleanup(unarchivedUrls);
    }
  }
}, 5 * 60 * 1000).unref?.();

function pruneExpiredMemberPerks(
  member: RegisteredMemberInfo | undefined,
  liveUser?: ConnectedUser,
  now = Date.now()
): { changed: boolean; styleChanged: boolean } {
  if (!member || !Array.isArray(member.tempPerks) || member.tempPerks.length === 0) {
    return { changed: false, styleChanged: false };
  }
  const activePerks: Array<{ id: string; type: string; value: string; expiresAt: number }> = [];
  const expiredPerks: Array<{ id: string; type: string; value: string; expiresAt: number }> = [];
  for (const perk of member.tempPerks) {
    if (perk && typeof perk.expiresAt === 'number' && perk.expiresAt > now) {
      activePerks.push(perk);
    } else if (perk) {
      expiredPerks.push(perk);
    }
  }
  if (expiredPerks.length === 0) return { changed: false, styleChanged: false };
  member.tempPerks = activePerks;
  let styleChanged = false;
  for (const exp of expiredPerks) {
    if (exp.type === 'color' && member.nameGradient === exp.value) {
      const stillHasColor = activePerks.some((p) => p.type === 'color' && p.value === exp.value);
      if (!stillHasColor) {
        member.nameGradient = undefined;
        if (liveUser && liveUser.nameGradient === exp.value) {
          liveUser.nameGradient = undefined;
        }
        styleChanged = true;
      }
    } else if (exp.type === 'frame' && member.avatarFrame === exp.value) {
      const stillHasFrame = activePerks.some((p) => p.type === 'frame' && p.value === exp.value);
      if (!stillHasFrame) {
        member.avatarFrame = undefined;
        if (liveUser && liveUser.avatarFrame === exp.value) {
          liveUser.avatarFrame = undefined;
        }
        styleChanged = true;
      }
    }
  }
  return { changed: true, styleChanged };
}

const roomQuizExpiryTimers = new Map<string, NodeJS.Timeout>();

function clearRoomQuizExpiryTimer(roomId: string) {
  const existing = roomQuizExpiryTimers.get(roomId);
  if (existing) {
    clearTimeout(existing);
    roomQuizExpiryTimers.delete(roomId);
  }
}

setInterval(() => {
  const now = Date.now();
  let anyChanged = false;
  const affectedRooms = new Set<string>();
  for (const [uname, reg] of Object.entries(registeredMembers)) {
    const live = users.find((u) => u.username.toLowerCase() === uname.toLowerCase());
    const res = pruneExpiredMemberPerks(reg, live, now);
    if (res.changed) anyChanged = true;
    if (res.styleChanged && live) {
      io.emit('userStyleUpdated', {
        username: live.username,
        avatarFrame: live.avatarFrame,
        nameGradient: live.nameGradient
      });
      if (live.room && live.room !== 'خارج الغرف') affectedRooms.add(live.room);
    }
  }
  if (anyChanged) saveMembers();
  affectedRooms.forEach((r) => broadcastRoomUsers(r));
}, 5 * 60 * 1000).unref?.();

// Register active media collector for safe reference-checked Cloudinary orphan GC
registerMediaRefCollector({
  getAllActiveUrls: () => {
    const refs = new Set<string>();
    const add = (u?: string | null) => { if (typeof u === 'string' && u.trim()) refs.add(u.trim()); };
    chatHistory.forEach((m) => {
      add(m.mediaUrl);
      add(m.voiceNote?.audioUrl);
      m.mediaAlbum?.forEach((it) => add(typeof it === 'string' ? it : it?.url));
    });
    wallPosts.forEach((p) => add(p.mediaUrl));
    storiesList.forEach((s) => add(s.mediaUrl));
    for (const list of privateChatHistory.values()) {
      list.forEach((pm) => {
        add(pm.mediaUrl);
        add(pm.voiceNote?.audioUrl);
      });
    }
    for (const list of offlinePrivateMessages.values()) {
      list.forEach((pm) => {
        add(pm.mediaUrl);
        add(pm.voiceNote?.audioUrl);
      });
    }
    Object.values(registeredMembers).forEach((m) => {
      add(m?.avatarUrl);
      add(m?.nameBannerUrl);
      add(m?.memberBg);
      add(m?.profileBg);
      add(m?.wallpaper);
      m?.giftBadges?.forEach((g) => add(g));
      m?.storyHighlights?.forEach((h) => add(h?.mediaUrl));
      m?.archivedStories?.forEach((a) => add(a?.mediaUrl));
    });
    chatRooms.forEach((r) => add(r.bannerUrl));
    add(globalAppearance.bannerUrl);
    add(globalAppearance.logoUrl);
    add(globalAppearance.wallpaper);
    membershipDesignCatalog.customBgs?.forEach((b) => add(b?.imageUrl));
    membershipDesignCatalog.customFrames?.forEach((f) => add(f?.imageUrl));
    return refs;
  }
});

registerMediaDeleter((url) => storageManager.deleteFile(url));

// Self-Destruct PM sweeper (runs on boot/hydration and every 20s for both live & offline PMs)
function sweepExpiredSelfDestructPms(emitToLiveUsers: boolean) {
  const now = Date.now();
  let historyChanged = false;
  let offlineChanged = false;
  const changedOfflineRecipients = new Set<string>();
  const clusterRemotes = sharedClusterStore.getStatus().redisConnected
    ? sharedClusterStore.getRemotePresenceUsers<{ id: string; username?: string }>()
    : [];

  for (const [pairKey, list] of privateChatHistory.entries()) {
    const expiredIds: string[] = [];
    const expiredMedia: string[] = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.selfDestructAt && m.selfDestructAt <= now) {
        expiredIds.push(m.id);
        if (m.mediaUrl) expiredMedia.push(m.mediaUrl);
        if (m.voiceNote?.audioUrl) expiredMedia.push(m.voiceNote.audioUrl);
        list.splice(i, 1);
        historyChanged = true;
      }
    }
    if (expiredIds.length > 0) {
      for (const mid of expiredIds) {
        void sharedClusterStore.publishClusterPrivateChatEvent({
          op: 'pmHistoryDelete',
          pairKey,
          messageId: mid
        });
      }
      if (emitToLiveUsers) {
        const parts = pairKey.split(':::');
        const notifiedIds = new Set<string>();
        users.forEach((u) => {
          if (parts.includes(u.username.toLowerCase())) {
            notifiedIds.add(u.id);
            expiredIds.forEach((mid) => io.to(u.id).emit('privateMessageDeleted', { messageId: mid }));
          }
        });
        for (const r of clusterRemotes) {
          if (r.id && !notifiedIds.has(r.id) && r.username && parts.includes(r.username.toLowerCase())) {
            notifiedIds.add(r.id);
            expiredIds.forEach((mid) => io.to(r.id).emit('privateMessageDeleted', { messageId: mid }));
          }
        }
      }
      if (expiredMedia.length > 0) scheduleOrphanMediaCleanup(expiredMedia);
    }
  }

  for (const [recipientKey, list] of offlinePrivateMessages.entries()) {
    if (!Array.isArray(list)) continue;
    const expiredMedia: string[] = [];
    let recipientChanged = false;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.selfDestructAt && m.selfDestructAt <= now) {
        if (m.mediaUrl) expiredMedia.push(m.mediaUrl);
        if (m.voiceNote?.audioUrl) expiredMedia.push(m.voiceNote.audioUrl);
        list.splice(i, 1);
        offlineChanged = true;
        recipientChanged = true;
      }
    }
    if (list.length === 0) {
      offlinePrivateMessages.delete(recipientKey);
    }
    if (recipientChanged) {
      changedOfflineRecipients.add(recipientKey);
    }
    if (expiredMedia.length > 0) scheduleOrphanMediaCleanup(expiredMedia);
  }

  if (historyChanged) savePrivateChatHistory();
  if (offlineChanged) {
    saveOfflinePrivateMessages();
    for (const rk of changedOfflineRecipients) {
      void sharedClusterStore.syncClusterOfflinePm(
        rk,
        (offlinePrivateMessages.get(rk) || []) as unknown as Array<Record<string, unknown>>
      );
    }
  }
}

sweepExpiredSelfDestructPms(false);

setInterval(() => {
  sweepExpiredSelfDestructPms(true);
}, 20_000).unref?.();

setInterval(() => {
  flushOrphanMediaCleanup().catch(() => {});
}, 10 * 60_000).unref?.();

// Active Engagement Ticker (حساب التفاعل تلقائياً كل دقيقة للتواجد والمايك)
setInterval(() => {
  let hasChanges = false;
  users.forEach((u) => {
    const reg = getRegisteredMember(u.username)?.member;
    if (reg) {
      if (!reg.engagement) {
        reg.engagement = getDefaultEngagement();
      }
      reg.engagement.activeTimeMinutes += 1;
      if (u.micSlot !== null || u.isSpeaking) {
        reg.engagement.micTimeMinutes += 1;
      }
      const updated = calculateEngagementStars(reg.engagement);
      reg.engagement.starsLevel = updated.starsLevel;
      reg.engagement.progressPercent = updated.progressPercent;
      u.engagement = reg.engagement;
      hasChanges = true;
    }
  });

  if (hasChanges) {
    saveMembers();
  }
}, 60000).unref?.();

// Shared server-wide map for emoji reactions deduplication across all sockets
const messageReactionsUsersMap = new Map<string, Record<string, string[]>>();

// Server-wide deduplication cache for clientTempId retries across momentary socket reconnects
const recentClientTempIds = new Map<string, { id: string; ts: number }>();
const registerClientTempId = (key: string, id: string) => {
  const now = Date.now();
  recentClientTempIds.set(key, { id, ts: now });
  if (recentClientTempIds.size > 500) {
    for (const [k, v] of recentClientTempIds.entries()) {
      if (now - v.ts > 60000 || recentClientTempIds.size > 350) {
        recentClientTempIds.delete(k);
      }
      if (recentClientTempIds.size <= 350) break;
    }
  }
};

// Periodic Server Memory Cleanup & Rate Limiter Pruning (every 10 minutes)
setInterval(() => {
  try {
    const now = Date.now();
    // 1. Prune userLikeCooldownMap (entries older than 2 minutes)
    for (const [key, timestamp] of userLikeCooldownMap.entries()) {
      if (now - timestamp > 2 * 60 * 1000) {
        userLikeCooldownMap.delete(key);
      }
    }

    // 2. Prune userLastMessageTime (entries older than 5 minutes)
    for (const username of Object.keys(userLastMessageTime)) {
      if (now - userLastMessageTime[username] > 5 * 60 * 1000) {
        delete userLastMessageTime[username];
      }
    }

    // 3. Cap in-memory filterAlerts to latest 200 items to avoid swelling
    if (filterAlerts.length > 200) {
      filterAlerts.splice(0, filterAlerts.length - 200);
    }

    // 4. Cap monitorLogs in RAM cleanly to protect 512MB Render tier
    if (monitorLogs.length > RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP) {
      monitorLogs.length = RETENTION_HARD_CAPS.MONITOR_LOGS_RAM_CAP;
    }

    // 5. Prune expired revokedSessionTokens & cap roomDeletedMessagesLog
    let revocationsDirty = false;
    for (const [revTok, exp] of revokedSessionTokens.entries()) {
      if (!exp || exp <= now) {
        revokedSessionTokens.delete(revTok);
        revocationsDirty = true;
      }
    }
    if (revocationsDirty) {
      saveSessionRevocations();
    }
    if (roomDeletedMessagesLog.size > 100) {
      const validRooms = new Set(chatRooms.map((r) => r.id));
      for (const rmId of roomDeletedMessagesLog.keys()) {
        if (!validRooms.has(rmId)) {
          roomDeletedMessagesLog.delete(rmId);
        }
      }
    }

    // 6. Cap ipToAccountsMap if it grows beyond 2000 entries
    if (ipToAccountsMap.size > 2000) {
      const keysToDelete = Array.from(ipToAccountsMap.keys()).slice(0, 500);
      keysToDelete.forEach((k) => {
        ipToAccountsMap.delete(k);
        ipToDeviceMap.delete(k);
        ipToCountryMap.delete(k);
        ipToFingerprintMap.delete(k);
      });
    }

    // 7. Prune expired rate-limiter & security maps
    const filterWindowMs = (serverSecurity.autoIpBanWindowMinutes || 10) * 60 * 1000;
    for (const [ipKey, entries] of ipFilterViolationsMap.entries()) {
      const fresh = entries.filter((v) => now - v.timestamp < filterWindowMs);
      if (fresh.length === 0) ipFilterViolationsMap.delete(ipKey);
      else ipFilterViolationsMap.set(ipKey, fresh);
    }
    for (const [key, entry] of loginAttemptsMap.entries()) {
      if (entry.lockedUntil <= now && now - entry.lockedUntil > 15 * 60 * 1000) {
        loginAttemptsMap.delete(key);
      }
    }
    for (const [key, expiry] of kickedCooldownMap.entries()) {
      if (expiry <= now) kickedCooldownMap.delete(key);
    }
    sharedClusterStore.pruneExpiredRateLimits(now);
    pruneYouTubeSearchCache(now);
    for (const [key, entry] of recentClientTempIds.entries()) {
      if (now - entry.ts > 60_000) recentClientTempIds.delete(key);
    }
    if (messageReactionsUsersMap.size > 500) {
      const activeIds = new Set(chatHistory.map((m) => m.id));
      for (const msgId of messageReactionsUsersMap.keys()) {
        if (!activeIds.has(msgId)) {
          messageReactionsUsersMap.delete(msgId);
        }
      }
    }
  } catch (err) {
    console.warn('[Server Maintenance] Pruning warning:', err);
  }
}, 10 * 60 * 1000).unref?.();

// Socket connection
io.on('connection', (socket) => {
  // Determine real client IP and verified country flag BEFORE socket.use middleware to avoid TDZ
  const clientIp = getRealClientIp(socket);
  const trustCf = process.env.TRUST_CF_HEADER === 'true';
  const hasVerifiedCloudGeo = Boolean(
    (trustCf && socket.handshake.headers['cf-ray']) ||
      socket.handshake.headers['x-appengine-country'] ||
      trustCf
  );
  const cfCountry = hasVerifiedCloudGeo
    ? (((socket.handshake.headers['cf-ipcountry'] || socket.handshake.headers['x-appengine-country']) as string) || '')
    : '';
  const detectedRealFlag = cfCountry && cfCountry !== 'XX' && cfCountry !== 'T1' ? getFlagFromCountryCode(cfCountry) : '';

  // High-performance socket anti-flood & rate limiter middleware
  socket.use(([event, ...args], next) => {
    // Whitelist heartbeats, latency pongs, background presence, and critical system hooks
    if (
      event === 'keepAlivePing' ||
      event === 'keepAlivePong' ||
      event === 'userPresenceChange' ||
      event === 'restoreSession' ||
      event === 'syncRoomMessages' ||
      event === 'getBotsAdminState' ||
      event === 'pmCallSignal' ||
      event === 'pmCallAudioChunk' ||
      event === 'voiceSignal' ||
      event === 'liveSignal' ||
      event === 'disconnect'
    ) {
      return next();
    }
    const user = findSocketUser(socket.id);
    const isExempt = Boolean(user && isStaffUser(user));
    const distributedFloodKey = user?.username
      ? `u:${user.username.trim().toLowerCase()}`
      : clientIp
        ? `ip:${clientIp}`
        : undefined;
    if (!socketFloodGuard.isAllowed(socket.id, Boolean(isExempt), distributedFloodKey)) {
      const floodMsg = '⚠️ تم رصد إرسال فائق السرعة (Anti-Flood Guard). يرجى التمهل لثوانٍ قليلة.';
      socket.emit('systemAlert', floodMsg);
      const maybeAck = args.length > 0 ? args[args.length - 1] : undefined;
      if (typeof maybeAck === 'function') {
        try {
          (maybeAck as (res: { ok: boolean; error?: string }) => void)({ ok: false, error: floodMsg });
        } catch {}
      }
      return;
    }
    next();
  });

  // Attach Bot Management Socket Handlers
  botController.attachSocketHandlers(socket);

  const onlineUsersSnapshot = getPresenceSnapshot()
    .filter((u) => (u.presenceState !== 'offline' || u.isBot) && !u.isGhost && !u.isInWaitingRoom)
    .map((u) => toPublicLobbyPreviewUser(u));
  const currentConnectedCount = onlineUsersSnapshot.filter((u) => u.presenceState !== 'offline').length;

  const clientVersions =
    socket.handshake.auth &&
    typeof socket.handshake.auth === 'object' &&
    socket.handshake.auth.cachedVersions &&
    typeof socket.handshake.auth.cachedVersions === 'object'
      ? (socket.handshake.auth.cachedVersions as Record<string, string>)
      : {};
  const srvVersions = getConfigVersionsSnapshot();

  // Send initial configuration payload cleanly, omitting unchanged large config blocks and deferring wallPosts/registeredMembers on demand
  socket.emit('initialRoster', {
    onlineCount: currentConnectedCount,
    registeredMembersCount: Object.keys(registeredMembers).length,
    users: onlineUsersSnapshot,
    needsAdminSetup: isAdminClaimRequired(),
    ...(clientVersions.rooms !== srvVersions.rooms ? { rooms: getChatRoomsWithLiveCounts() } : {}),
    ...(clientVersions.roomStats !== srvVersions.roomStats ? { roomStats: getRoomStatistics() } : {}),
    marqueeTicker: serverSecurity.marqueeTicker,
    ...(clientVersions.recentLogins !== srvVersions.recentLogins ? { recentLogins: getRecentLogins() } : {}),
    ...(clientVersions.retentionLimits !== srvVersions.retentionLimits ? { messageRetentionLimits } : {}),
    versions: srvVersions,
    ...(clientVersions.shortcuts !== srvVersions.shortcuts ? { shortcuts: chatShortcuts } : {}),
    ...(clientVersions.appearance !== srvVersions.appearance
      ? {
          likesSettings,
          globalAppearance,
          generalWelcome: generalWelcomeSettings
        }
      : {}),
    ...(clientVersions.emblems !== srvVersions.emblems ? { emblemsConfig } : {}),
    ...(clientVersions.membershipCatalog !== srvVersions.membershipCatalog ? { membershipDesignCatalog } : {}),
    ...(clientVersions.roles !== srvVersions.roles
      ? {
          rolesConfig,
          rolePermissions
        }
      : {}),
    ...(clientVersions.stories !== srvVersions.stories ? { stories: getActiveStories() } : {}),
    wallMeta: getWallMetaSnapshot(),
    ...(clientVersions.serverSecurity !== srvVersions.serverSecurity
      ? {
          serverSecurity: {
            marqueeTicker: serverSecurity.marqueeTicker,
            guestsAllowed: serverSecurity.guestsAllowed,
            emergencyLockdown: serverSecurity.emergencyLockdown,
            blockExternalLinks: serverSecurity.blockExternalLinks,
            offlineGraceSeconds: serverSecurity.offlineGraceSeconds ?? 60,
            micGraceSeconds: serverSecurity.micGraceSeconds ?? 90,
            awayDelaySeconds: serverSecurity.awayDelaySeconds ?? 120,
            reconnectBannerDelaySeconds: serverSecurity.reconnectBannerDelaySeconds ?? 10,
            likeCooldownSeconds: serverSecurity.likeCooldownSeconds ?? 60,
            waitingRoomMode: serverSecurity.waitingRoomMode || 'off',
            waitingRoomWelcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
            waitingRoomAutoApproveSeconds: serverSecurity.waitingRoomAutoApproveSeconds || 0
          }
        }
      : {}),
    ...(clientVersions.quality !== srvVersions.quality ? { chatQualitySettings } : {})
  });

  socket.on('getRecentLogins', () => {
    socket.emit('recentLoginsUpdated', getRecentLogins());
  });

  socket.on('requestRecentLogins', () => {
    socket.emit('recentLoginsUpdated', getRecentLogins());
  });

  socket.on('getMessageRetentionLimits', () => {
    socket.emit('messageRetentionLimitsUpdated', messageRetentionLimits);
  });

  socket.on(
    'syncChatConfig',
    ({
      roomId,
      cachedVersions: syncVersions
    }: { roomId?: string; cachedVersions?: Record<string, string> } = {}) => {
      const user = findSocketUser(socket.id);
      const targetRoomId = roomId || user?.room || 'الغرفة العامة';
      const currentRoomSettings = roomSettingsMap[targetRoomId] || { isChatLocked: false, slowModeSeconds: 0, isVoiceLocked: false };
      const reqVer = syncVersions && typeof syncVersions === 'object' ? syncVersions : {};
      const currentVer = getConfigVersionsSnapshot();
      const isInLobby = !targetRoomId || targetRoomId === 'خارج الغرف';
      socket.emit('chatConfigSync', {
        ...(reqVer.rooms !== currentVer.rooms ? { rooms: getChatRoomsWithLiveCounts() } : {}),
        roomSettings: currentRoomSettings,
        ...(reqVer.retentionLimits !== currentVer.retentionLimits ? { messageRetentionLimits } : {}),
        ...(isInLobby && reqVer.recentLogins !== currentVer.recentLogins ? { recentLogins: getRecentLogins() } : {}),
        versions: currentVer,
        ...(reqVer.appearance !== currentVer.appearance
          ? {
              globalAppearance,
              generalWelcome: generalWelcomeSettings,
              likesSettings
            }
          : {}),
        ...(reqVer.emblems !== currentVer.emblems ? { emblemsConfig } : {}),
        ...(reqVer.membershipCatalog !== currentVer.membershipCatalog ? { membershipDesignCatalog } : {}),
        ...(reqVer.roles !== currentVer.roles
          ? {
              rolesConfig,
              rolePermissions
            }
          : {}),
        ...(reqVer.shortcuts !== currentVer.shortcuts ? { shortcuts: chatShortcuts } : {}),
        ...(reqVer.serverSecurity !== currentVer.serverSecurity
          ? {
              serverSecurity: {
                marqueeTicker: serverSecurity.marqueeTicker,
                guestsAllowed: serverSecurity.guestsAllowed,
                emergencyLockdown: serverSecurity.emergencyLockdown,
                blockExternalLinks: serverSecurity.blockExternalLinks,
                offlineGraceSeconds: serverSecurity.offlineGraceSeconds ?? 60,
                micGraceSeconds: serverSecurity.micGraceSeconds ?? 90,
                awayDelaySeconds: serverSecurity.awayDelaySeconds ?? 120,
                reconnectBannerDelaySeconds: serverSecurity.reconnectBannerDelaySeconds ?? 10,
                likeCooldownSeconds: serverSecurity.likeCooldownSeconds ?? 60,
                waitingRoomMode: serverSecurity.waitingRoomMode || 'off',
                waitingRoomWelcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
                waitingRoomAutoApproveSeconds: serverSecurity.waitingRoomAutoApproveSeconds || 0
              }
            }
          : {}),
        ...(reqVer.quality !== currentVer.quality ? { chatQualitySettings } : {})
      });
      socket.emit('currentLiveBroadcast', serializeLiveBroadcast(activeLiveBroadcasts.get(targetRoomId)));
    }
  );

  // Admin Data on-demand (core moderation/permissions/retention only — logs, alerts, words, members, bots load per active tab)
  socket.on('getAdminData', () => {
    const admin = findSocketUser(socket.id);
    if (admin && isStaffUser(admin)) {
      socket.emit('adminInitialData', {
        bannedList: Array.from(bannedRecords.values()),
        mutedList: Array.from(mutedRecords.values()),
        staffMemos,
        rolePermissions,
        rolesConfig,
        serverSecurity,
        messageRetentionLimits,
        filterAlertsCount: filterAlerts.length,
        registeredMembersCount: Object.keys(registeredMembers).length
      });
    }
  });

  socket.on('getRegisteredMembers', (payload?: { version?: string }) => {
    subscribedRegMembersSockets.add(socket.id);
    const requester = findSocketUser(socket.id);
    const canSeeStaffPii = Boolean(
      requester && (
        isSupremeHassan(requester) ||
        hasPermission(requester.role, 'canAccessControlPanel') ||
        hasPermission(requester.role, 'canRevealNicks')
      )
    );
    const versionTag = `${getRegisteredMembersVersionString()}:${canSeeStaffPii ? 'staff' : 'pub'}`;
    if (payload && typeof payload === 'object' && payload.version && payload.version === versionTag) {
      socket.emit('registeredMembersNotModified', { version: versionTag });
      return;
    }
    const membersPayload = requester
      ? getAllRegisteredMembersPayload(getRoleLevel(requester.role), socket.id, requester.role)
      : getAllRegisteredMembersPayload(0, socket.id, 'guest', undefined, true);
    lastRegMembersSigBySocket.set(socket, computeVersionHash(membersPayload));
    socket.emit('allRegisteredMembers', membersPayload);
    socket.emit('registeredMembersMeta', { version: versionTag, count: membersPayload.length });
  });

  // (Emblems, gifts, roles, appearance, membership design, session lifecycle, shortcuts, joinRoom, switchRoom, room chat & profile handlers moved to modular server/sockets/*Handlers.ts)

  const canModerateAuthorContent = (
    actor: ConnectedUser,
    authorUsername: string,
    permKey?: string,
    opts?: { isEdit?: boolean }
  ): boolean => {
    if (authorUsername.toLowerCase() === actor.username.toLowerCase()) return true;
    if (isSupremeHassan(actor)) return true;
    const actorLevel = getRoleLevel(actor.role);
    const liveAuthor = users.find((u) => u.username.toLowerCase() === authorUsername.toLowerCase());
    const regAuthor = getRegisteredMember(authorUsername)?.member;
    const authorRole = liveAuthor?.role || regAuthor?.role || "member";
    const authorLevel = getRoleLevel(authorRole);
    if (authorLevel >= actorLevel) return false;
    if (opts?.isEdit) {
      return actor.role === "admin" || actorLevel >= getRoleLevel("admin");
    }
    return permKey ? hasPermission(actor.role, permKey) : false;
  };

  // Modular Live Broadcast, Polls, Raise Hand, Watch Together & Games/Economy Handlers
  attachLiveBroadcastAndPollsHandlers(socket, {
    io,
    users,
    activeLiveBroadcasts,
    roomPollsMap,
    isSupremeHassan,
    hasPermission,
    getRoleLevel,
    sanitizeText,
    releaseUserMic,
    serializeLiveBroadcast,
    resolveCanonicalRoomId,
    cleanupUserLiveState,
    getActiveCallForUserOrSocket,
    saveRoomPolls,
    logMonitorEvent
  });

  attachGamesAndWatchHandlers(socket, {
    io,
    users,
    registeredMembers,
    chatHistory,
    wallPosts,
    activeSessions,
    watchTogetherPullCooldown,
    watchTogetherRoomSeq,
    roomQuizExpiryTimers,
    findSocketUser,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    saveWatchTogetherStates,
    saveMembers,
    saveHistory,
    saveWallPosts,
    persistActiveSessions,
    pruneRoomChatHistory,
    getCurrentTimeString,
    logMonitorEvent,
    bumpWatchTogetherRoomSeq,
    clearRoomQuizExpiryTimer,
    broadcastRoomUsers,
    emitRoomPresenceDelta: (r, t, u, ex) => emitRoomPresenceDelta(r, t, u as ConnectedUser, ex),
    emitPresenceDelta: (t, u) => emitPresenceDelta(t, u as ConnectedUser),
    emitRegisteredMemberDelta,
    serializeWallPostForClient
  });

  attachVoiceMicHandlers(socket, {
    io,
    users,
    activeLiveBroadcasts,
    activeSessions,
    activeMicTurnTimers,
    WAITING_ROOM_ID,
    getLikesSettings: () => likesSettings,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoomSettings,
    getMicSlotsForRoom,
    findRoomDefinition,
    toPublicConnectedUser,
    releaseUserMic,
    clearMicTurnTimer,
    getActiveCallForUserOrSocket,
    broadcastRoomMicSlots,
    broadcastRoomsUpdate,
    emitPresenceDelta,
    getCurrentTimeString,
    logMonitorEvent
  });

  attachWallAndStoriesHandlers(socket, {
    io,
    users,
    wallPosts,
    storiesList,
    recentClientTempIds,
    getServerSecurity: () => serverSecurity,
    getLikesSettings: () => likesSettings,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    sanitizeUrl,
    expandShortcuts,
    canUseLocalMediaFallback,
    registerClientTempId,
    getWallVersionString,
    serializeWallPostForClient,
    pruneWallPosts,
    saveWallPosts,
    saveStories,
    saveMembers,
    scheduleEngagementMembersSave,
    getDefaultEngagement,
    calculateEngagementStars,
    incrementUserQuestProgress,
    checkAndLogMonitoredWords,
    scheduleOrphanMediaCleanup,
    checkHttpRateLimitAsync,
    sendWebPushToUser,
    getCurrentTimeString,
    getActiveStories,
    getConfigVersionsSnapshot,
    canModerateAuthorContent,
    logMonitorEvent
  });

  attachPrivateChatAndCallsHandlers(socket, {
    io,
    users,
    privateChatHistory,
    offlinePrivateMessages,
    activePrivateCalls,
    loggedCallIds,
    userLikeCooldownMap,
    recentClientTempIds,
    getServerSecurity: () => serverSecurity,
    getLikesSettings: () => likesSettings,
    getMessageRetentionLimits: () => messageRetentionLimits,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    expandShortcuts,
    ensureMediaUrlNotBase64,
    getPmPairKey,
    resolveUserDisplayName,
    savePrivateChatHistory,
    prunePrivateChatHistory,
    saveOfflinePrivateMessages,
    saveMembers,
    registerClientTempId,
    scheduleOrphanMediaCleanup,
    checkAndLogMonitoredWords,
    sendWebPushToUser,
    hasUserPushSubscription,
    incrementUserQuestProgress,
    getActiveCallForUserOrSocket,
    clearPrivateCallSession,
    endActivePrivateCallForUser,
    releaseUserMic,
    cleanupUserLiveState,
    clearVoiceFallbackForUser: (socketId: string) => clearVoiceFallbackForUser(socketId, io),
    isBotUsername: (u) => botEngine.isBotUsername(u),
    onBotPrivateMessage: (sender, targetUsername, text, pm) => botEngine.onPrivateMessage(sender, targetUsername, text, pm),
    logMonitorEvent
  });

  attachAdminModerationHandlers(socket, {
    io,
    clientIp,
    WAITING_ROOM_ID,
    users,
    registeredMembers,
    regMemberLowerKeyMap,
    adminPanelUsers,
    activeSessions,
    usernameToSessionMap,
    uidToUsernameMap,
    bannedUsers,
    bannedIps,
    bannedRecords,
    jailedUsernames,
    jailedIps,
    jailedRecords,
    mutedUsers,
    mutedRecords,
    kickedCooldownMap,
    ipToAccountsMap,
    ipToFingerprintMap,
    ipToDeviceMap,
    ipToCountryMap,
    fingerprintToAccountsMap,
    offlinePrivateMessages,
    pendingSocketWarnings,
    privateChatHistory,
    wallPosts,
    storiesList,
    recentLogins,
    chatRooms,
    roomMicSlots,
    roomSettingsMap,
    roomPinnedMessages,
    roomPinnedMessagesMulti,
    roomPollsMap: roomPollsMap as unknown as Map<string, unknown[]>,
    activeLiveBroadcasts,
    chatHistory,
    pendingRoomBroadcastTimers,
    rolesConfig,
    filterAlerts,
    messageRetentionLimits,
    getServerSecurity: () => serverSecurity,
    getChatQualitySettings: () => chatQualitySettings,
    setChatQualitySettings: (next) => { chatQualitySettings = next; },
    getLikesSettings: () => likesSettings,
    setLikesSettings: (next) => { likesSettings = next; },
    getStaffMemos: () => staffMemos,
    setStaffMemos: (next) => { staffMemos = next; },
    getMonitoredWords: () => monitoredWords,
    setMonitoredWords: (next) => { monitoredWords = next; },
    getMonitorLogs: () => monitorLogs,
    setMonitorLogs: (next) => { monitorLogs = next; },
    findSocketUser,
    isSupremeHassan,
    isUsernameSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    getRegisteredMemberByDisplayName,
    getRegisteredMemberByOriginalUsername,
    isBotUsername: (u) => botEngine.isBotUsername(u),
    onBotRoomDeleted: (roomId) => botEngine.onRoomDeleted(roomId),
    onBotKicked: (username, room) => botEngine.onBotKicked(username, room),
    sanitizeText,
    sanitizeUrl,
    sanitizeCssValue,
    expandShortcuts,
    hashPassword,
    toPublicConnectedUser,
    getPublicServerSecurity,
    emitToAuthorizedStaff,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastRecentLoginsToLobby,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    broadcastRoomUsers,
    sendRoomUsersSnapshot,
    emitRoomPresenceDelta,
    broadcastRoomsUpdate,
    broadcastRoomMicSlots,
    broadcastWaitingRoomToStaff,
    getMicSlotsForRoom,
    getRoomSettings,
    getRoomStatistics,
    findRoomDefinition,
    resolveCanonicalRoomId,
    getWaitingRoomUsersPayload,
    approveUserFromWaitingRoom,
    clearWaitingRoomTimer,
    canPerformModeration,
    collectBanTargetIdentity,
    liftComprehensiveBan,
    findActiveMuteMatch,
    applyPersistentMute,
    clearPersistentMute,
    isBannableIp,
    addFingerprintToBanSet,
    assignOrGetFlagNumber,
    revokeUserSessionTokens,
    forceDisconnectUserSessions,
    broadcastActiveSessionsUpdate,
    registerActiveSession,
    persistActiveSessions,
    getOpaqueSessionId,
    getOpaqueUserId,
    issueCookieGrant,
    bumpMemberTokenVersion,
    endActivePrivateCallForUser,
    cleanupUserLiveState,
    releaseUserMic,
    moveConnectedUserToRoom,
    ensureMediaUrlNotBase64,
    saveBans,
    saveMutes,
    saveJailed,
    syncModerationCluster: syncModerationSnapshotToCluster,
    saveMembers,
    saveChatRooms,
    saveRoomSettings,
    saveRoomPinnedMessages,
    saveServerSecurity,
    saveChatQualitySettings,
    saveLikesSettings,
    saveStaffMemos,
    saveMonitoredWords,
    saveAuditLogs,
    saveMessageRetentionLimits,
    saveHistory,
    saveWallPosts,
    saveStories,
    saveRecentLogins,
    savePrivateChatHistory,
    saveOfflinePrivateMessages,
    savePendingSocketWarnings,
    saveWatchTogetherStates,
    pruneRoomChatHistory,
    pruneWallPosts,
    prunePrivateChatHistory,
    getCurrentTimeString,
    getPmPairKey,
    getActiveStories,
    getRecentLogins,
    rebuildAuditMapsFromMembers,
    scheduleOrphanMediaCleanup,
    checkHttpRateLimitAsync,
    publishRoomChatUpsert,
    computeVersionHash,
    signSessionToken,
    syncRenameInCallsAndBroadcasts: (lowerOld, newName) => {
      for (const call of activePrivateCalls.values()) {
        let changed = false;
        if (call.callerUsername.toLowerCase() === lowerOld) {
          call.callerUsername = newName;
          changed = true;
        }
        if (call.calleeUsername.toLowerCase() === lowerOld) {
          call.calleeUsername = newName;
          changed = true;
        }
        if (changed) {
          void sharedClusterStore.syncClusterPrivateCall({
            callId: call.callId,
            callerSocketId: call.callerSocketId,
            callerUsername: call.callerUsername,
            calleeSocketId: call.calleeSocketId,
            calleeUsername: call.calleeUsername,
            callType: call.callType,
            accepted: call.accepted,
            createdAt: call.createdAt,
            acceptedAt: call.acceptedAt
          });
        }
      }
      for (const [roomKey, live] of activeLiveBroadcasts.entries()) {
        if (live.broadcasterUsername?.toLowerCase() === lowerOld) {
          live.broadcasterUsername = newName;
          void sharedClusterStore.syncClusterLiveBroadcast(roomKey, live);
        }
      }
    },
    logMonitorEvent
  });

  attachEmblemsGiftsAndRolesHandlers(socket, {
    io,
    clientIp,
    users,
    registeredMembers,
    activeSessions,
    chatHistory,
    wallPosts,
    chatRooms,
    emblemsConfig,
    getGlobalAppearance: () => globalAppearance,
    getGeneralWelcomeSettings: () => generalWelcomeSettings,
    getRolesConfig: () => rolesConfig,
    setRolesConfig: (next) => { rolesConfig = next; },
    rolePermissions,
    findSocketUser,
    isSupremeHassan,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    sanitizeUrl,
    sanitizeSafeGiftOrEmblemUrl,
    canUseLocalMediaFallback,
    toPublicMediaUrl,
    ensureMediaUrlNotBase64,
    checkHttpRateLimitAsync,
    getCurrentTimeString,
    pruneRoomChatHistory,
    saveEmblems,
    saveGlobalAppearance,
    saveGeneralWelcome,
    saveRolesConfig,
    saveRolePermissions,
    saveMembers,
    saveHistory,
    saveWallPosts,
    persistActiveSessions,
    broadcastRoomUsers,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    logMonitorEvent
  });

  attachAppearanceAndMembershipHandlers(socket, {
    io,
    users,
    registeredMembers,
    activeSessions,
    getGlobalAppearance: () => globalAppearance,
    membershipDesignCatalog,
    findSocketUser,
    isSupremeHassan,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    sanitizeUrl,
    sanitizeCssColor,
    sanitizeCssValue,
    sanitizeBgAspect,
    ensureMediaUrlNotBase64,
    toPublicConnectedUser,
    unlinkCatalogUploadIfUnused,
    saveGlobalAppearance,
    saveMembershipDesignCatalog,
    saveMembers,
    persistActiveSessions,
    broadcastRoomUsers,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    broadcastRecentLoginsToLobby,
    logMonitorEvent
  });

  attachSessionLifecycleAndShortcutsHandlers(socket, {
    io,
    clientIp,
    WAITING_ROOM_ID,
    users,
    adminPanelUsers,
    activeSessions,
    usernameToSessionMap,
    revokedSessionTokens,
    bannedUsers,
    bannedIps,
    bannedRecords,
    jailedUsernames,
    jailedIps,
    bannedDeviceFingerprints,
    fingerprintToAccountsMap,
    kickedCooldownMap,
    pendingAwayTimers,
    pendingMicGraceTimers,
    pendingClosingTimers,
    activeLiveBroadcasts,
    activePrivateCalls,
    offlinePrivateMessages,
    chatHistory,
    filterAlerts,
    roomSettingsMap,
    emblemsConfig,
    membershipDesignCatalog,
    rolePermissions,
    messageRetentionLimits,
    getServerSecurity: () => serverSecurity,
    getGlobalAppearance: () => globalAppearance,
    getGeneralWelcomeSettings: () => generalWelcomeSettings,
    getLikesSettings: () => likesSettings,
    getChatQualitySettings: () => chatQualitySettings,
    getRolesConfig: () => rolesConfig,
    getChatShortcuts: () => chatShortcuts,
    setChatShortcuts: (next) => { chatShortcuts = next; },
    findSocketUser,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    getCurrentTimeString,
    getMicSlotsForRoom,
    getRoomSettings,
    findRoomDefinition,
    resolveCanonicalRoomId,
    getChatRoomsWithLiveCounts,
    getRoomStatistics,
    getRecentLogins,
    getConfigVersionsSnapshot,
    toPublicConnectedUser,
    releaseUserMic,
    cleanupUserLiveState,
    cleanupWatchTogetherHost,
    clearWaitingRoomTimer,
    deliverPendingWarningsToSocket,
    emitRoomContextSync,
    emitRecentRoomHistoryToSocket,
    getRoomDeletedMessageIdsSince,
    sanitizeRoomMessageForClient,
    pruneExpiredMemberPerks,
    assignOrGetFlagNumber,
    parseDeviceInfo,
    getRealClientIp,
    recordMemberAuditConnection,
    resolveUsernameFromUid,
    getOpaqueUserId,
    getMemberTokenVersion,
    verifySignedSessionTokenPayload,
    registerActiveSession,
    revokeUserSessionTokens,
    forceDisconnectUserSessions,
    broadcastActiveSessionsUpdate,
    endActivePrivateCallForUser,
    cleanExpiredBans,
    getAllBanRecordIps,
    getAllRecordFingerprints,
    recordBanBypassAttempt,
    findActiveMuteMatch,
    syncMuteRecordOnReentry,
    pruneRoomChatHistory,
    publishRoomChatUpsert,
    saveShortcuts,
    saveHistory,
    saveMembers,
    saveBans,
    saveSessionRevocations,
    saveOfflinePrivateMessages,
    persistActiveSessions,
    broadcastRoomMicSlots,
    broadcastRoomUsers,
    sendRoomUsersSnapshot,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastRoomsUpdate,
    broadcastWaitingRoomToStaff,
    logMonitorEvent
  });

  attachRoomEntryAndSwitchHandlers(socket, {
    io,
    clientIp,
    detectedRealFlag,
    WAITING_ROOM_ID,
    users,
    registeredMembers,
    activeSessions,
    usernameToSessionMap,
    revokedSessionTokens,
    loginAttemptsMap,
    kickedCooldownMap,
    bannedUsers,
    bannedIps,
    bannedRecords,
    bannedDeviceFingerprints,
    jailedUsernames,
    jailedIps,
    ipToAccountsMap,
    ipToDeviceMap,
    ipToCountryMap,
    ipToFingerprintMap,
    fingerprintToAccountsMap,
    pendingAwayTimers,
    pendingMicGraceTimers,
    pendingClosingTimers,
    offlinePrivateMessages,
    chatHistory,
    chatRooms,
    filterAlerts,
    flagToCodeMap,
    rolePermissions,
    getServerSecurity: () => serverSecurity,
    getGeneralWelcomeSettings: () => generalWelcomeSettings,
    getRolesConfig: () => rolesConfig,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    getRegisteredMemberByDisplayName,
    isBotUsername: (u) => botEngine.isBotUsername(u),
    onBotJoinedRoom: (u, roomId) => botEngine.onUserJoinedRoom(u, roomId),
    sanitizeText,
    isAdminClaimRequired,
    getEnvAdminPassword,
    verifyPassword,
    hashPassword,
    isBannableIp,
    parseDeviceInfo,
    cleanExpiredBans,
    getAllBanRecordIps,
    getAllRecordFingerprints,
    recordBanBypassAttempt,
    findRoomDefinition,
    getRoomSettings,
    assignOrGetFlagNumber,
    recordMemberAuditConnection,
    getDefaultStatusByRole,
    getMemberTokenVersion,
    bumpMemberTokenVersion,
    signSessionToken,
    findActiveMuteMatch,
    syncMuteRecordOnReentry,
    pruneExpiredMemberPerks,
    evaluateWaitingRoomEntry,
    getDefaultEngagement,
    registerActiveSession,
    recordRecentLogin,
    toPublicConnectedUser,
    issueCookieGrant,
    scheduleWaitingRoomAutoApprove,
    emitRoomContextSync,
    emitRecentRoomHistoryToSocket,
    deliverPendingWarningsToSocket,
    releaseUserMic,
    cleanupUserLiveState,
    getCurrentTimeString,
    publishRoomChatUpsert,
    pruneRoomChatHistory,
    checkHttpRateLimitAsync,
    saveBans,
    saveMembers,
    saveSessionRevocations,
    persistActiveSessions,
    saveOfflinePrivateMessages,
    saveHistory,
    broadcastRoomUsers,
    sendRoomUsersSnapshot,
    emitRoomPresenceDelta,
    broadcastWaitingRoomToStaff,
    broadcastAllUsers,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    emitPresenceDelta,
    broadcastRoomsUpdate,
    broadcastActiveSessionsUpdate,
    logMonitorEvent,
    getMessageRetentionLimits: () => messageRetentionLimits
  });

  attachRoomChatAndProfileHandlers(socket, {
    io,
    WAITING_ROOM_ID,
    users,
    chatRooms,
    chatHistory,
    activeSessions,
    userLastMessageTime,
    roomPinnedMessages,
    roomPinnedMessagesMulti,
    messageReactionsUsersMap,
    recentClientTempIds,
    getServerSecurity: () => serverSecurity,
    getLikesSettings: () => likesSettings,
    getMessageRetentionLimits: () => messageRetentionLimits,
    findSocketUser,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    getRoomSettings,
    resolveCanonicalRoomId,
    sanitizeText,
    sanitizeUrl,
    sanitizeCssColor,
    expandShortcuts,
    ensureMediaUrlNotBase64,
    resolveUserDisplayName,
    getCurrentTimeString,
    registerClientTempId,
    scheduleOrphanMediaCleanup,
    checkAndLogMonitoredWords,
    clearRoomQuizExpiryTimer,
    getDefaultEngagement,
    calculateEngagementStars,
    scheduleEngagementMembersSave,
    publishRoomChatUpsert,
    recordRoomDeletedMessage,
    sanitizeRoomMessageForClient,
    pruneRoomChatHistory,
    saveHistory,
    saveMembers,
    saveRoomPinnedMessages,
    persistActiveSessions,
    checkHttpRateLimitAsync,
    verifyPassword,
    hashPassword,
    bumpMemberTokenVersion,
    signSessionToken,
    revokeUserSessionTokens,
    forceDisconnectUserSessions,
    broadcastActiveSessionsUpdate,
    registerActiveSession,
    issueCookieGrant,
    getRecentLogins,
    toPublicConnectedUser,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    broadcastRoomUsers,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastRecentLoginsToLobby,
    emitToAuthorizedStaff,
    canModerateAuthorContent,
    onBotRoomMessage: (u, messageObj, cleanMsg) => botEngine.onRoomMessage(u, messageObj, cleanMsg),
    logMonitorEvent
  });

  // ================= STAGE 10: USER SELF-SERVICE ACTIVE SESSIONS =================
  socket.on('getMyActiveSessions', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') return;
    const uLower = user.username.toLowerCase();
    const list = Array.from(activeSessions.values())
      .filter((s) => s.user?.username?.toLowerCase() === uLower && !s.isExplicitlyLoggedOut)
      .map((s) => ({
        sessionId: getOpaqueSessionId(s.sessionToken),
        device: s.user.deviceInfo || 'متصفح / جهاز',
        room: s.user.room,
        lastActive: s.lastActiveTime,
        isCurrent: s.currentSocketId === socket.id
      }));
    socket.emit('myActiveSessionsList', list);
  });

  socket.on('revokeMyOtherSessions', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') return;
    const uLower = user.username.toLowerCase();
    let currentToken = user.sessionToken;
    if (!currentToken) {
      for (const [tok, sess] of activeSessions.entries()) {
        if (sess.currentSocketId === socket.id && sess.user?.username?.toLowerCase() === uLower) {
          currentToken = tok;
          break;
        }
      }
    }
    let matchingOtherCount = 0;
    for (const [tok, sess] of activeSessions.entries()) {
      if (sess.user?.username?.toLowerCase() === uLower && !sess.isExplicitlyLoggedOut && tok !== currentToken && sess.currentSocketId !== socket.id) {
        matchingOtherCount++;
      }
    }
    if (matchingOtherCount > 0) {
      forceDisconnectUserSessions({
        username: user.username,
        excludeToken: currentToken,
        excludeSocketId: socket.id,
        event: 'kickedByAdmin',
        reason: 'تم تسجيل الخروج من هذا الجهاز عبر إعدادات الأمان.',
        by: user.username,
        bumpVersion: false
      });
    } else {
      broadcastActiveSessionsUpdate(user.username);
    }
    socket.emit('systemAlert', matchingOtherCount > 0 ? `تم تسجيل الخروج من ${matchingOtherCount} جلسة أخرى بنجاح 🔒` : 'لا توجد جلسات أخرى نشطة حالياً.');
  });

  // Disconnect handler: Preserves presence across phone screen locks & background sleep
  socket.on('disconnect', () => {
    if (socket.id) {
      const discUser = users.find((u) => u.id === socket.id);
      if (discUser) {
        const clearedRooms = clearUserRaiseHandEverywhere(discUser.username);
        clearedRooms.forEach((r) => io.to(r).emit('raiseHandQueueUpdated', { room: r, queue: getRaiseHandQueue(r) }));
      }
    }
    socketFloodGuard.reset(socket.id);
    subscribedRegMembersSockets.delete(socket.id);
    const annotatedSock = socket as AnnotatedSocket;
    if (adminPanelUsers.has(socket.id) || annotatedSock.__isAdminPanelSocket) {
      adminPanelUsers.delete(socket.id);
      return;
    }
    if (annotatedSock.__supersededBySessionRestore || annotatedSock.__explicitTermination) {
      return;
    }
    const disconnectedUser = users.find((u) => u.id === socket.id);
    const hadSpeakingBeforeDisconnect = Boolean(disconnectedUser?.isSpeaking);
    if (disconnectedUser && disconnectedUser.room && disconnectedUser.room !== 'خارج الغرف') {
      socket.to(disconnectedUser.room).emit('userTyping', {
        userId: disconnectedUser.id,
        username: disconnectedUser.username,
        room: disconnectedUser.room,
        isTyping: false,
        timestamp: Date.now()
      });
    }

    let session: UserSession | undefined;
    for (const s of activeSessions.values()) {
      if (s.currentSocketId === socket.id) {
        session = s;
        break;
      }
    }

    // Purge immediately on disconnect if user explicitly triggered logout (via socket or HTTP /api/auth/logout)
    if ((session && session.isExplicitlyLoggedOut) || annotatedSock.__explicitLogoutPending) {
      const targetName = session?.user?.username || disconnectedUser?.username;
      const explicitCall = getActiveCallForUserOrSocket(socket.id, targetName);
      if (explicitCall) {
        clearPrivateCallSession(explicitCall.callId);
        const peerSocketId = explicitCall.callerSocketId === socket.id ? explicitCall.calleeSocketId : explicitCall.callerSocketId;
        if (peerSocketId && peerSocketId !== socket.id) {
          io.to(peerSocketId).emit('pmCallEnded', {
            callId: explicitCall.callId,
            fromId: socket.id,
            reason: 'انتهت المكالمة الخاصة'
          });
        }
      }
      cleanupUserLiveState(socket.id, undefined, targetName);
      clearVoiceFallbackForUser(socket.id, io);
      const index = users.findIndex(
        (u) => u.id === socket.id || (targetName && u.username.toLowerCase() === targetName.toLowerCase())
      );
      if (index !== -1) {
        const user = users[index];
        const wasWaiting = Boolean(user.isInWaitingRoom);

        if (user.micSlot !== null || user.isVoice) {
          releaseUserMic(user, user.room);
        } else {
          broadcastRoomsUpdate();
        }
        users.splice(index, 1);

        logMonitorEvent('leave', `سجل ${user.username} خروجاً رسمياً من الدردشة`, user.username);

        if (user.room && user.room !== 'خارج الغرف' && user.room !== WAITING_ROOM_ID) {
          emitRoomPresenceDelta(user.room, 'leave', user, socket.id);
        }
        if (wasWaiting) {
          broadcastWaitingRoomToStaff();
        }
        emitPresenceDelta('leave', user);
        io.emit('roomStatsUpdated', getRoomStatistics());
        emitRegisteredMemberDelta('upsert', user.username);
      }
      if (targetName) {
        const uLower = targetName.toLowerCase();
        clearWaitingRoomTimer(uLower);
        clearPendingPresenceTimersForUser(uLower);
      }
      if (session) {
        activeSessions.delete(session.sessionToken);
        usernameToSessionMap.delete(session.user.username.toLowerCase());
      }
      broadcastActiveSessionsUpdate(targetName);
      return;
    }

    // Temporary disconnect / network drop:
    // Hold user in grace window per Control Panel settings (offlineGraceSeconds & micGraceSeconds),
    // then cleanly finalize offline & remove from room/online roster if not reconnected.
    const user = users.find((u) => u.id === socket.id);
    if (user) {
      user.isSpeaking = false;
      user.lastActiveTime = Date.now();
      const uName = user.username;
      const disconnectedSocketId = socket.id;

      scheduleOfflineGraceTimer(uName, disconnectedSocketId);
      const micGraceMs = Math.max(10, Number(serverSecurity.micGraceSeconds ?? 90)) * 1000;

      // Grace period for mic preservation on momentary disconnect / tab switch
      if (user.micSlot !== null) {
        const slotRoom = user.room;
        const slotNum = user.micSlot;
        const uLower = uName.toLowerCase();
        if (pendingMicGraceTimers.has(uLower)) {
          clearTimeout(pendingMicGraceTimers.get(uLower)!);
          pendingMicGraceTimers.delete(uLower);
        }

        const micTimer = setTimeout(() => {
          pendingMicGraceTimers.delete(uLower);
          // Check if user reconnected with a new socket ID
          const currentU = users.find((u) => u.username.toLowerCase() === uLower);
          if (!currentU || currentU.id === disconnectedSocketId || currentU.presenceState === 'offline') {
            // Still not reconnected after micGraceMs: safely free the mic slot
            if (currentU && currentU.room === slotRoom) {
              currentU.micSlot = null;
              currentU.isVoice = false;
              currentU.isSpeaking = false;
              currentU.isSharingMusic = false;
            }
            for (const sess of activeSessions.values()) {
              if (sess.user && sess.user.username.toLowerCase() === uLower) {
                sess.user.micSlot = null;
                sess.user.isVoice = false;
                sess.user.isSpeaking = false;
                sess.user.isSharingMusic = false;
              }
            }
            clearMicTurnTimer(uName, slotRoom);
            const slots = getMicSlotsForRoom(slotRoom);
            const slot = slots.find((s) => s.slotNumber === slotNum);
            if (slot && (!slot.user || slot.user.id === disconnectedSocketId)) {
              slot.user = null;
              broadcastRoomMicSlots(slotRoom);
              io.to(slotRoom).emit('userLeftVoice', { userId: disconnectedSocketId, username: uName, slotNumber: slotNum });
              if (currentU && currentU.room === slotRoom) {
                emitRoomPresenceDelta(slotRoom, 'update', currentU);
              } else {
                broadcastRoomUsers(slotRoom);
              }
              broadcastRoomsUpdate();
            }
          }
        }, micGraceMs);
        pendingMicGraceTimers.set(uLower, micTimer);
      }
    }

    if (session) {
      session.lastActiveTime = Date.now();
      session.user.isSpeaking = false;
    }

    // Clean up unaccepted ringing calls or start grace timer for accepted calls on disconnect
    const pendingCall = getActiveCallForUserOrSocket(socket.id, disconnectedUser?.username);
    if (pendingCall) {
      const isCallerDc =
        pendingCall.callerSocketId === socket.id ||
        Boolean(disconnectedUser && pendingCall.callerUsername.toLowerCase() === disconnectedUser.username.toLowerCase());
      const peerSocketId = isCallerDc ? pendingCall.calleeSocketId : pendingCall.callerSocketId;
      const peerUsername = isCallerDc ? pendingCall.calleeUsername : pendingCall.callerUsername;
      const peerLive =
        users.find((u) => u.username.toLowerCase() === peerUsername.toLowerCase()) ||
        (peerSocketId ? users.find((u) => u.id === peerSocketId) : undefined) ||
        sharedClusterStore
          .getRemotePresenceUsers<ConnectedUser>()
          .find(
            (u) =>
              (typeof u.username === 'string' && u.username.toLowerCase() === peerUsername.toLowerCase()) ||
              (peerSocketId && u.id === peerSocketId)
          );
      const destPeerId = peerLive?.id || peerSocketId;

      if (!pendingCall.accepted) {
        const keepRingingViaPush = !isCallerDc && hasUserPushSubscription(pendingCall.calleeUsername);
        if (!keepRingingViaPush) {
          clearPrivateCallSession(pendingCall.callId);
          if (destPeerId && destPeerId !== socket.id) {
            io.to(destPeerId).emit('pmCallEnded', {
              callId: pendingCall.callId,
              fromId: socket.id,
              fromUsername: disconnectedUser?.username,
              reason: 'انقطع الاتصال قبل الرد على المكالمة'
            });
          }
        }
      } else if (!pendingCall.disconnectTimer) {
        const dcCallId = pendingCall.callId;
        const dcUsername = disconnectedUser?.username || (isCallerDc ? pendingCall.callerUsername : pendingCall.calleeUsername);
        pendingCall.disconnectTimer = setTimeout(() => {
          const activeNow = activePrivateCalls.get(dcCallId);
          if (!activeNow) return;
          const dcLiveLocal = users.find((u) => u.username.toLowerCase() === dcUsername.toLowerCase());
          const dcLiveRemote = sharedClusterStore
            .getRemotePresenceUsers<ConnectedUser>()
            .find((u) => typeof u.username === 'string' && u.username.toLowerCase() === dcUsername.toLowerCase() && u.presenceState !== 'offline');
          const dcSocketAlive = Boolean((dcLiveLocal && io.sockets.sockets.get(dcLiveLocal.id)?.connected) || dcLiveRemote);
          if (dcSocketAlive) {
            const nextSockId = (dcLiveLocal || dcLiveRemote)!.id;
            if (isCallerDc) activeNow.callerSocketId = nextSockId;
            else activeNow.calleeSocketId = nextSockId;
            activeNow.disconnectTimer = undefined;
            void sharedClusterStore.syncClusterPrivateCall({
              callId: activeNow.callId,
              callerSocketId: activeNow.callerSocketId,
              callerUsername: activeNow.callerUsername,
              calleeSocketId: activeNow.calleeSocketId,
              calleeUsername: activeNow.calleeUsername,
              callType: activeNow.callType,
              accepted: activeNow.accepted,
              createdAt: activeNow.createdAt,
              acceptedAt: activeNow.acceptedAt
            });
            return;
          }
          clearPrivateCallSession(dcCallId);
          const peerNow =
            users.find((u) => u.username.toLowerCase() === peerUsername.toLowerCase()) ||
            (peerSocketId ? users.find((u) => u.id === peerSocketId) : undefined) ||
            sharedClusterStore
              .getRemotePresenceUsers<ConnectedUser>()
              .find(
                (u) =>
                  (typeof u.username === 'string' && u.username.toLowerCase() === peerUsername.toLowerCase()) ||
                  (peerSocketId && u.id === peerSocketId)
              );
          if (peerNow?.id) {
            io.to(peerNow.id).emit('pmCallEnded', {
              callId: dcCallId,
              fromId: socket.id,
              fromUsername: dcUsername,
              reason: 'انقطع اتصال الطرف الآخر'
            });
          }
          const callKindLabel = activeNow.callType === 'video' ? 'فيديو' : 'صوتية';
          const secs = activeNow.acceptedAt ? Math.max(0, Math.round((Date.now() - activeNow.acceptedAt) / 1000)) : 0;
          const logText = `📞 انتهت مكالمة ${callKindLabel} خاصة (${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, '0')})`;
          const logKeyPair = getPmPairKey(activeNow.callerUsername, activeNow.calleeUsername);
          if (!loggedCallIds.has(dcCallId)) {
            loggedCallIds.add(dcCallId);
            void sharedClusterStore.publishClusterCallLogged(dcCallId);
            const now = Date.now();
            const notice: PrivateMessage = {
              id: `call-log-${now}-${Math.random().toString(36).substring(2, 6)}`,
              fromId: activeNow.callerSocketId,
              fromUsername: activeNow.callerUsername,
              toId: activeNow.calleeSocketId,
              toUsername: activeNow.calleeUsername,
              text: logText,
              isCallNotification: true,
              time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
              timestamp: now
            };
            if (!privateChatHistory.has(logKeyPair)) privateChatHistory.set(logKeyPair, []);
            privateChatHistory.get(logKeyPair)!.push(notice);
            prunePrivateChatHistory(logKeyPair);
            savePrivateChatHistory();
            if (peerNow?.id) io.to(peerNow.id).emit('newPrivateMessage', notice);
          }
        }, 12_000);
        if (typeof pendingCall.disconnectTimer.unref === 'function') pendingCall.disconnectTimer.unref();
      }
    }

    // Clean up active live broadcast and voice fallback state if this socket disconnected
    clearVoiceFallbackForUser(socket.id, io);
    cleanupUserLiveState(socket.id);

    // Emit delta update only if speaking state changed on temporary disconnect
    if (hadSpeakingBeforeDisconnect && disconnectedUser) {
      emitPresenceDelta('update', disconnectedUser);
    }
  });
});

// Periodic sweep:
// 1. Purges disconnected live room/roster entries once Control Panel offlineGraceSeconds has elapsed
// 2. Expires idle guest sessions cleanly (15m) and resumable member auth sessions after 1 hour of inactivity
setInterval(() => {
  const now = Date.now();
  const oneHourAgo = now - 3600 * 1000;
  const guestIdleCutoff = now - RETENTION_HARD_CAPS.GUEST_SESSION_IDLE_MS;
  const offlineGraceMs = Math.max(10, Number(serverSecurity.offlineGraceSeconds ?? 60)) * 1000;
  const offlineCutoff = now - offlineGraceMs;
  const removedUsers: ConnectedUser[] = [];
  let sessionRemoved = false;

  for (let i = users.length - 1; i >= 0; i--) {
    const u = users[i];
    if (u.isBot) continue;
    const isSocketAlive = io.sockets.sockets.get(u.id)?.connected;
    const lastActive = u.lastActiveTime || u.joinedAt || 0;
    if (!isSocketAlive && (lastActive < offlineCutoff || u.presenceState === 'offline')) {
      const removed = u;
      if (finalizeDisconnectedUserOffline(removed, removed.id, 'sweep')) {
        removedUsers.push(removed);
      }
    }
  }

  for (const [token, session] of activeSessions.entries()) {
    const socketConnected = io.sockets.sockets.get(session.currentSocketId)?.connected;
    const cutoff = session.user?.role === 'guest' ? guestIdleCutoff : oneHourAgo;
    if (!socketConnected && session.lastActiveTime < cutoff) {
      const uIdx = users.findIndex((u) => u.username.toLowerCase() === session.user.username.toLowerCase());
      if (uIdx !== -1) {
        const removed = users[uIdx];
        if (finalizeDisconnectedUserOffline(removed, removed.id, 'sweep')) {
          removedUsers.push(removed);
        }
      }
      activeSessions.delete(token);
      usernameToSessionMap.delete(session.user.username.toLowerCase());
      sessionRemoved = true;
    }
  }

  if (sessionRemoved) {
    persistActiveSessions();
    broadcastActiveSessionsUpdate();
  }
}, 15000).unref?.();

app.post('/api/presence-heartbeat', express.text({ type: 'text/plain', limit: '64kb' }), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (!isValidSameOriginMutation(req)) {
    return res.status(403).json({ ok: false, error: 'Forbidden origin' });
  }
  let payload: { sessionToken?: unknown; username?: unknown; keepOnline?: unknown } = {};
  if (typeof req.body === 'string') {
    try {
      const parsed: unknown = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object') {
        payload = parsed as { sessionToken?: unknown; username?: unknown; keepOnline?: unknown };
      }
    } catch {
      payload = {};
    }
  } else if (req.body && typeof req.body === 'object') {
    payload = req.body as { sessionToken?: unknown; username?: unknown; keepOnline?: unknown };
  }
  const cookieAuth = extractSessionAuthFromRequest(req);
  const bodyToken = typeof payload?.sessionToken === 'string' ? payload.sessionToken.trim() : '';
  const sessionToken = cookieAuth.token || bodyToken;
  const username = typeof payload?.username === 'string' ? payload.username.trim() : '';
  const keepOnline = payload?.keepOnline !== false;

  if (!sessionToken) {
    return res.status(200).json({ ok: false, loggedOut: true });
  }

  const session = await resolveVerifiedHttpSessionClusterAware(sessionToken, username || undefined, cookieAuth.cookieUserId || undefined);
  if (!session) {
    return res.status(200).json({ ok: false, loggedOut: true });
  }

  const now = Date.now();
  const uLower = session.user.username.toLowerCase();
  session.lastActiveTime = now;

  if (pendingClosingTimers.has(uLower)) {
    clearTimeout(pendingClosingTimers.get(uLower)!);
    pendingClosingTimers.delete(uLower);
  }

  const activeUser = users.find((u) => u.username.toLowerCase() === uLower);
  const activeSocketAlive = Boolean(io.sockets.sockets.get(session.currentSocketId)?.connected);
  let presenceChanged = false;

  if (activeUser) {
    activeUser.lastActiveTime = now;
    if (keepOnline && activeUser.presenceState !== 'online') {
      activeUser.presenceState = 'online';
      session.user.presenceState = 'online';
      presenceChanged = true;
    } else if (!keepOnline && activeUser.presenceState === 'offline') {
      activeUser.presenceState = 'away';
      session.user.presenceState = 'away';
      presenceChanged = true;
    }
    // Critical: if socket is disconnected, ALWAYS keep the offlineGraceSeconds timer armed from this heartbeat
    // so dropping off network afterward still expires offline within offlineGraceSeconds instead of sticking!
    if (!activeSocketAlive) {
      scheduleOfflineGraceTimer(session.user.username, activeUser.id);
    }
  } else {
    // Do NOT push a dead-socket user back into live room presence via HTTP heartbeat;
    // return activeSocketAlive=false so any living background client wakes and runs restoreSession.
    session.user.presenceState = 'offline';
  }

  if (presenceChanged && activeUser) {
    io.emit('userPresenceUpdated', {
      userId: activeUser.id,
      username: activeUser.username,
      state: activeUser.presenceState || 'online'
    });
    emitRoomPresenceDelta(activeUser.room, 'update', activeUser);
    emitPresenceDelta('update', activeUser);
  }

  return res.status(200).json({
    ok: true,
    presenceState: activeUser?.presenceState || 'offline',
    activeSocketAlive,
    serverTime: now
  });
});

app.post('/api/presence-closing', express.text({ type: 'text/plain', limit: '64kb' }), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (!isValidSameOriginMutation(req)) {
    return res.status(403).json({ ok: false, error: 'Forbidden origin' });
  }
  let payload: { sessionToken?: unknown; username?: unknown } = {};
  if (typeof req.body === 'string') {
    try {
      const parsed: unknown = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object') {
        payload = parsed as { sessionToken?: unknown; username?: unknown };
      }
    } catch {
      payload = {};
    }
  } else if (req.body && typeof req.body === 'object') {
    payload = req.body as { sessionToken?: unknown; username?: unknown };
  }

  const cookieAuth = extractSessionAuthFromRequest(req);
  const bodyToken = typeof payload?.sessionToken === 'string' ? payload.sessionToken.trim() : '';
  const sessionToken = cookieAuth.token || bodyToken;
  const username = typeof payload?.username === 'string' ? payload.username.trim() : '';

  if (!sessionToken) {
    return res.status(200).json({ ok: true, alreadyGone: true });
  }

  const session = await resolveVerifiedHttpSessionClusterAware(sessionToken, username || undefined, cookieAuth.cookieUserId || undefined);
  if (!session) {
    return res.status(200).json({ ok: true, alreadyGone: true });
  }

  const uLower = session.user.username.toLowerCase();
  const closingSocketId = session.currentSocketId;
  const activeUser = users.find((u) => u.username.toLowerCase() === uLower);
  if (!activeUser) {
    clearPendingPresenceTimersForUser(uLower);
    session.user.presenceState = 'offline';
    return res.status(200).json({ ok: true, offlineNow: true });
  }

  const sockAlive = Boolean(io.sockets.sockets.get(activeUser.id)?.connected);
  if (!sockAlive) {
    finalizeDisconnectedUserOffline(activeUser, activeUser.id, 'browser_close');
    return res.status(200).json({ ok: true, offlineNow: true });
  }

  // If the TCP FIN hasn't settled yet when SW sends closing after confirming 0 window clients,
  // allow a brief 2.5s window (cancelled immediately if restoreSession/joinRoom/keepAlivePing arrives).
  if (pendingClosingTimers.has(uLower)) {
    clearTimeout(pendingClosingTimers.get(uLower)!);
  }
  const closeTimer = setTimeout(() => {
    pendingClosingTimers.delete(uLower);
    const currentU = users.find((u) => u.username.toLowerCase() === uLower);
    if (currentU && currentU.id === closingSocketId) {
      finalizeDisconnectedUserOffline(currentU, closingSocketId, 'browser_close', true);
    }
  }, 2500);
  if (typeof closeTimer.unref === 'function') closeTimer.unref();
  pendingClosingTimers.set(uLower, closeTimer);

  return res.status(200).json({ ok: true, scheduledClose: true });
});

// REST API & Health Check Endpoints
app.get(['/health', '/api/health'], (_req, res) => {
  res.status(200).json({
    status: 'healthy',
    uptime: Math.floor(process.uptime()),
    timestamp: Date.now(),
    onlineUsers: users.filter((u) => u.presenceState !== 'offline' || u.isBot).length,
    activeRooms: chatRooms.length,
    version: '1.0.0',
    ...sharedClusterStore.getStatus()
  });
});

app.get('/api/stats', (_req, res) => {
  res.json({
    onlineUsers: users.filter((u) => u.presenceState !== 'offline' || u.isBot).length,
    activeRooms: chatRooms.length,
    totalMessages: chatHistory.length
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  let port = 3000;
  const portArgIndex = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    port = parseInt(process.argv[portArgIndex + 1], 10) || 3000;
  } else if (process.env.PORT) {
    port = parseInt(process.env.PORT, 10) || 3000;
  }

  let host = '0.0.0.0';
  const hostArgIndex = process.argv.findIndex((arg) => arg === '--host' || arg === '-h');
  if (hostArgIndex !== -1 && process.argv[hostArgIndex + 1]) {
    host = process.argv[hostArgIndex + 1];
  } else if (process.env.HOST) {
    host = process.env.HOST;
  }

  const isHmrDisabled = process.env.DISABLE_HMR === 'true';

  const rewriteAdminRoute = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (/^\/admin(\/|$|\?)/i.test(req.url)) {
      const qIndex = req.url.indexOf('?');
      req.url = '/admin.html' + (qIndex !== -1 ? req.url.slice(qIndex) : '');
    }
    next();
  };

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled
          ? false
          : {
              server: httpServer
            }
      },
      appType: 'mpa'
    });
    app.use(rewriteAdminRoute);
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          maxAge: '1d',
          etag: true,
          setHeaders: (res, filePath) => {
            const normalized = filePath.replace(/\\/g, '/');
            if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
              res.setHeader('Pragma', 'no-cache');
              res.setHeader('Expires', '0');
            } else if (normalized.includes('/assets/')) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else {
              res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
            }
          }
        })
      );
      app.get(/^\/admin(\/.*)?$/i, (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        const adminHtmlPath = path.join(distPath, 'admin.html');
        res.sendFile(fs.existsSync(adminHtmlPath) ? adminHtmlPath : path.join(distPath, 'index.html'));
      });
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
          return next();
        }
        if (shouldReturn404ForMissingStaticAsset(req.path)) {
          return res.status(404).end();
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn('⚠️ [Production Warning] dist/ folder not found. Falling back to dynamic Vite dev server so the app runs smoothly!');
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: isHmrDisabled
            ? false
            : {
                server: httpServer
              }
        },
        appType: 'mpa'
      });
      app.use(rewriteAdminRoute);
      app.use(vite.middlewares);
    }
  }

  try {
    const clusterDeps: ClusterSyncCoordinatorDeps = {
      io,
      users: users as unknown as ClusterSyncCoordinatorDeps['users'],
      activeSessions: activeSessions as unknown as ClusterSyncCoordinatorDeps['activeSessions'],
      usernameToSessionMap,
      revokedSessionTokens,
      roomMicSlots: roomMicSlots as unknown as ClusterSyncCoordinatorDeps['roomMicSlots'],
      chatHistory: chatHistory as unknown as ClusterSyncCoordinatorDeps['chatHistory'],
      activeLiveBroadcasts: activeLiveBroadcasts as unknown as ClusterSyncCoordinatorDeps['activeLiveBroadcasts'],
      watchTogetherPullCooldown,
      activePrivateCalls: activePrivateCalls as unknown as ClusterSyncCoordinatorDeps['activePrivateCalls'],
      loggedCallIds,
      roomPollsMap: roomPollsMap as unknown as ClusterSyncCoordinatorDeps['roomPollsMap'],
      roomPinnedMessages,
      roomPinnedMessagesMulti,
      roomSettingsMap: roomSettingsMap as unknown as ClusterSyncCoordinatorDeps['roomSettingsMap'],
      offlinePrivateMessages: offlinePrivateMessages as unknown as ClusterSyncCoordinatorDeps['offlinePrivateMessages'],
      privateChatHistory: privateChatHistory as unknown as ClusterSyncCoordinatorDeps['privateChatHistory'],
      userLikeCooldownMap,
      kickedCooldownMap,
      registeredMembers: registeredMembers as unknown as ClusterSyncCoordinatorDeps['registeredMembers'],
      getChatRooms: () => chatRooms as unknown as Array<Record<string, unknown>>,
      setChatRooms: (rooms) => {
        chatRooms = rooms as unknown as ChatRoom[];
        invalidateConfigVersionCache('rooms');
      },
      revokeUserSessionTokens,
      broadcastAllUsers,
      broadcastRoomsUpdate,
      broadcastRoomMicSlots,
      getChatRoomsWithLiveCounts,
      getRoomStatistics,
      pruneRoomChatHistory,
      prunePrivateChatHistory,
      saveHistory,
      saveWatchTogetherStates,
      saveRoomPolls,
      saveRoomPinnedMessages,
      saveRoomSettings,
      saveOfflinePrivateMessages,
      savePrivateChatHistory,
      bumpWatchTogetherRoomSeq,
      clearPrivateCallSession,
      clearRoomQuizExpiryTimer,
      applyClusterModerationSnapshot,
      scheduleClusterPresenceSync
    };
    registerClusterSyncSubscriptions(clusterDeps);

    // Optional horizontal scaling: connect Redis Pub/Sub & Socket.IO adapter if REDIS_URL is configured
    const redisConnected = await sharedClusterStore.connect();
    if (redisConnected) {
      sharedClusterStore.attachSocketAdapter(io);
      await hydrateAllClusterStates(clusterDeps);
      console.log(`🔗 Socket.IO Redis Pub/Sub & ClusterStore connected (instance=${sharedClusterStore.instanceId})`);
    }

    // Warm up and await storage adapter hydration so initial requests receive complete data
    await dataManager.whenReady(3000);
    console.log(`📦 Data storage ready (isCloudConnected: ${dataManager.isCloudConnected()})`);
  } catch (err) {
    console.warn('⚠️ Data storage warmup warning (proceeding with best effort):', err);
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`❌ Port ${port} is already in use by another process.`);
    } else {
      console.error('❌ HTTP server encountered an error:', err);
    }
  });

  httpServer.listen(port, host, () => {
    console.log(`🚀 ProChat Hassan Server running on http://${host}:${port}`);
  });

  process.on('SIGTERM', () => void triggerGracefulShutdown('SIGTERM', 0));
  process.on('SIGINT', () => void triggerGracefulShutdown('SIGINT', 0));
}

let isGracefulShutdownInProgress = false;
async function triggerGracefulShutdown(signal?: string, exitCode = 0): Promise<void> {
  if (isGracefulShutdownInProgress) return;
  isGracefulShutdownInProgress = true;

  const hardExitTimer = setTimeout(() => {
    console.error(`⏱️ [Shutdown] Forced exit after timeout (signal=${signal || 'manual'}).`);
    process.exit(exitCode);
  }, 5000);
  hardExitTimer.unref?.();

  try {
    console.log(`🛑 Server shutting down (${signal || 'manual'}), committing all pending database writes...`);
    const pendingFlushOps: Array<Promise<unknown>> = [];

    if (engagementMembersSaveTimer) {
      clearTimeout(engagementMembersSaveTimer);
      engagementMembersSaveTimer = null;
      pendingFlushOps.push(dataManager.saveMembers(registeredMembers).catch(() => {}));
    }
    if (saveMembersTimer) {
      clearTimeout(saveMembersTimer);
      saveMembersTimer = null;
      pendingFlushOps.push(dataManager.saveMembers(registeredMembers).catch(() => {}));
    }
    if (persistSessionsTimer) {
      clearTimeout(persistSessionsTimer);
      persistSessionsTimer = null;
      const sessionsObj: Record<string, UserSession> = {};
      for (const [token, sess] of activeSessions.entries()) {
        if (!sess.isExplicitlyLoggedOut) {
          sessionsObj[token] = sess;
        }
      }
      pendingFlushOps.push(dataManager.saveSessions(sessionsObj).catch(() => {}));
    }
    if (saveFlagCountersTimer) {
      clearTimeout(saveFlagCountersTimer);
      saveFlagCountersTimer = null;
      pendingFlushOps.push(dataManager.save('flag_counters', flagCounters).catch(() => {}));
    }
    if (saveHistoryTimer) {
      clearTimeout(saveHistoryTimer);
      saveHistoryTimer = null;
      if (!isEphemeralRoomsEnabled()) {
        pendingFlushOps.push(dataManager.saveChatHistory(chatHistory).catch(() => {}));
      }
    }
    if (saveOfflinePmTimer) {
      clearTimeout(saveOfflinePmTimer);
      saveOfflinePmTimer = null;
      if (!isEphemeralPrivateEnabled()) {
        const offlineObj: Record<string, PrivateMessage[]> = {};
        for (const [key, msgs] of offlinePrivateMessages.entries()) {
          if (msgs && msgs.length > 0) offlineObj[key] = msgs;
        }
        pendingFlushOps.push(dataManager.saveOfflinePrivateMessages(offlineObj).catch(() => {}));
      }
    }
    if (savePrivateChatHistoryTimer) {
      clearTimeout(savePrivateChatHistoryTimer);
      savePrivateChatHistoryTimer = null;
      if (!isEphemeralPrivateEnabled()) {
        const pmHistoryObj: Record<string, PrivateMessage[]> = {};
        const maxRetention = Math.max(1, messageRetentionLimits.privateMaxMessages || 100);
        for (const [pairKey, msgs] of privateChatHistory.entries()) {
          if (msgs && msgs.length > 0) pmHistoryObj[pairKey] = msgs.slice(-maxRetention);
        }
        pendingFlushOps.push(dataManager.savePrivateChatHistory(pmHistoryObj).catch(() => {}));
      }
    }

    if (saveSessionRevocationsTimer) {
      clearTimeout(saveSessionRevocationsTimer);
      saveSessionRevocationsTimer = null;
      pendingFlushOps.push(dataManager.save('session_revocations', serializeSessionRevocations()).catch(() => {}));
    }
    if (savePendingSocketWarningsTimer) {
      clearTimeout(savePendingSocketWarningsTimer);
      savePendingSocketWarningsTimer = null;
      pendingFlushOps.push(dataManager.save('pending_socket_warnings', serializePendingSocketWarnings()).catch(() => {}));
    }

    saveAuditLogs(true);
    saveMonitoredWords();
    saveMessageRetentionLimits();
    stopAutoBackupTimers();
    socketFloodGuard.destroy();
    await Promise.all(pendingFlushOps);
    await flushLocalJsonMirrors();
    await dataManager.flush();
    await sharedClusterStore.shutdown().catch(() => {});
    io.close();
    httpServer.close();
  } catch (e) {
    console.error('Error during shutdown flush:', e);
  } finally {
    clearTimeout(hardExitTimer);
  }
  process.exit(exitCode);
}

// Fail fast via graceful state flush + non-zero exit so process supervisor restarts cleanly
process.on('uncaughtException', (err) => {
  console.error('💥 Fatal Uncaught Exception, initiating graceful shutdown:', err);
  void triggerGracefulShutdown('uncaughtException', 1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('⚠️ Trapped Unhandled Rejection at:', promise, 'reason:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
