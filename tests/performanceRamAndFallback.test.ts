import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import {
  RETENTION_HARD_CAPS,
  clampMessageRetentionLimits,
  pruneMessagesByRoomLimit,
  pushBoundedUniqueHistory,
  resolveAllowEphemeralLocalFallback,
  shouldReturn404ForMissingStaticAsset
} from '../server/utils/retentionAndMediaPolicy.ts';
import { CloudinaryStorageAdapter } from '../server/storage/storageAdapter.ts';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServerReady(baseUrl: string, child: ChildProcess, timeoutMs = 25000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Test server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) return;
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health`);
}

function waitForEvent<T = Record<string, unknown>>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 8000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    timer.unref?.();

    const handler = (payload: T) => {
      try {
        if (!predicate(payload)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      } catch (err) {
        clearTimeout(timer);
        socket.off(event, handler);
        reject(err);
      }
    };
    socket.on(event, handler);
  });
}

test('Unit: retention limits, pruning, bounded audit arrays, ephemeral fallback policy, and static asset 404 matching', async () => {
  assert.equal(
    resolveAllowEphemeralLocalFallback({
      requestedAllowFallback: true,
      isExternalConfigured: false,
      nodeEnv: 'production',
      hasPersistentDisk: false,
      allowEnvVar: 'false'
    }),
    false
  );
  assert.equal(
    resolveAllowEphemeralLocalFallback({
      requestedAllowFallback: false,
      isExternalConfigured: false,
      nodeEnv: 'development',
      hasPersistentDisk: true,
      allowEnvVar: 'true'
    }),
    false
  );
  assert.equal(
    resolveAllowEphemeralLocalFallback({
      nodeEnv: 'production',
      hasPersistentDisk: false,
      allowEnvVar: ''
    }),
    false
  );
  assert.equal(
    resolveAllowEphemeralLocalFallback({
      nodeEnv: 'production',
      hasPersistentDisk: false,
      allowEnvVar: 'true'
    }),
    true
  );

  // CloudinaryStorageAdapter strict ephemeral fallback check when external storage is unconfigured
  const origEnvFallback = process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK;
  const origCloudUrl = process.env.CLOUDINARY_URL;
  const origCloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const origCloudKey = process.env.CLOUDINARY_API_KEY;
  const origCloudSecret = process.env.CLOUDINARY_API_SECRET;
  const tmpUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-sm-'));
  try {
    process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK = 'false';
    delete process.env.CLOUDINARY_URL;
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    const adapter = new CloudinaryStorageAdapter({
      provider: 'cloudinary',
      localUploadsDir: tmpUploads
    });
    const tinyPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const saved = await adapter.saveBuffer(tinyPngHeader, 'avatar.png', 'image/png', 'avatars', {
      allowLocalFallback: true
    });
    assert.equal(saved.success, false);
    assert.equal(saved.url, '');
    assert.deepEqual(fs.readdirSync(tmpUploads), []);
  } finally {
    fs.rmSync(tmpUploads, { recursive: true, force: true });
    if (origEnvFallback === undefined) delete process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK;
    else process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK = origEnvFallback;
    if (origCloudUrl === undefined) delete process.env.CLOUDINARY_URL;
    else process.env.CLOUDINARY_URL = origCloudUrl;
    if (origCloudName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
    else process.env.CLOUDINARY_CLOUD_NAME = origCloudName;
    if (origCloudKey === undefined) delete process.env.CLOUDINARY_API_KEY;
    else process.env.CLOUDINARY_API_KEY = origCloudKey;
    if (origCloudSecret === undefined) delete process.env.CLOUDINARY_API_SECRET;
    else process.env.CLOUDINARY_API_SECRET = origCloudSecret;
  }

  // Missing static/media assets must resolve to 404, not SPA index.html
  assert.equal(shouldReturn404ForMissingStaticAsset('/assets/chunk-abc123.js'), true);
  assert.equal(shouldReturn404ForMissingStaticAsset('/uploads/avatars/nonexistent.webp'), true);
  assert.equal(shouldReturn404ForMissingStaticAsset('/favicon.ico'), true);
  assert.equal(shouldReturn404ForMissingStaticAsset('/fonts/cairo.woff2'), true);
  assert.equal(shouldReturn404ForMissingStaticAsset('/'), false);
  assert.equal(shouldReturn404ForMissingStaticAsset('/admin'), false);
  assert.equal(shouldReturn404ForMissingStaticAsset('/room/general'), false);

  // Hard caps on retention limits
  const clampedHigh = clampMessageRetentionLimits({
    roomMaxMessages: 999999,
    wallMaxPosts: 99999,
    privateMaxMessages: 99999,
    ephemeralRoomsMode: false
  });
  assert.equal(clampedHigh.roomMaxMessages, RETENTION_HARD_CAPS.ROOM_MAX_LIMIT);
  assert.equal(clampedHigh.wallMaxPosts, RETENTION_HARD_CAPS.WALL_MAX_LIMIT);
  assert.equal(clampedHigh.privateMaxMessages, RETENTION_HARD_CAPS.PRIVATE_MAX_LIMIT);
  assert.equal(clampedHigh.ephemeralRoomsMode, false);

  const clampedLow = clampMessageRetentionLimits({
    roomMaxMessages: 2,
    wallMaxPosts: -5,
    privateMaxMessages: 0
  });
  assert.equal(clampedLow.roomMaxMessages, RETENTION_HARD_CAPS.ROOM_MAX_MIN);
  assert.equal(clampedLow.wallMaxPosts, 100);
  assert.equal(clampedLow.privateMaxMessages, 100);

  // Per-room pruning preserves newest messages per room
  const msgs = [
    { id: 'r1-1', room: 'RoomA' },
    { id: 'r2-1', room: 'RoomB' },
    { id: 'r1-2', room: 'RoomA' },
    { id: 'r1-3', room: 'RoomA' },
    { id: 'r1-4', room: 'RoomA' }
  ];
  const pruned = pruneMessagesByRoomLimit(msgs, 2);
  assert.deepEqual(
    pruned.map((m) => m.id),
    ['r2-1', 'r1-3', 'r1-4']
  );

  // Bounded unique history keeps newest deduplicated entries
  const hist = pushBoundedUniqueHistory(['1.1.1.1', '2.2.2.2', '3.3.3.3'], '1.1.1.1', 3);
  assert.deepEqual(hist, ['2.2.2.2', '3.3.3.3', '1.1.1.1']);
  const histTrimmed = pushBoundedUniqueHistory(hist, '4.4.4.4', 3);
  assert.deepEqual(histTrimmed, ['3.3.3.3', '1.1.1.1', '4.4.4.4']);
});

test('Integration: /api/keepalive speed, 404 on missing assets in production, and individual delta updates without full broadcasts', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-perf-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const backupsDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

  const serverProc = spawn(process.execPath, [tsxCli, 'server.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      DISABLE_HMR: 'true',
      DATA_DIR: tmpDir,
      UPLOADS_DIR: uploadsDir,
      BACKUPS_DIR: backupsDir,
      ALLOW_EPHEMERAL_LOCAL_FALLBACK: 'false',
      SESSION_SECRET: `perf-secret-${crypto.randomBytes(8).toString('hex')}`,
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      REDIS_URL: '',
      GEMINI_API_KEY: ''
    }
  });

  const logs: string[] = [];
  serverProc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
  serverProc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

  const socketsToClose: Socket[] = [];
  after(async () => {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    if (serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          if (serverProc.exitCode === null) serverProc.kill('SIGKILL');
          resolve();
        }, 4000);
        forceTimer.unref?.();
        serverProc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  try {
    await waitForServerReady(baseUrl, serverProc);
  } catch (err) {
    throw new Error(`${(err as Error).message}\nServer logs:\n${logs.join('')}`, { cause: err });
  }

  await t.test('1. /api/keepalive responds fast with 200/204 and missing assets return 404 instead of index.html', async () => {
    const start = Date.now();
    const keepaliveRes = await fetch(`${baseUrl}/api/keepalive`);
    const elapsedMs = Date.now() - start;
    assert.ok(keepaliveRes.status === 200 || keepaliveRes.status === 204, `Unexpected status ${keepaliveRes.status}`);
    assert.ok(elapsedMs < 1000, `Keepalive too slow: ${elapsedMs}ms`);

    const missingAssetRes = await fetch(`${baseUrl}/assets/nonexistent-bundle-999999.js`);
    assert.equal(missingAssetRes.status, 404);

    const missingUploadRes = await fetch(`${baseUrl}/uploads/nonexistent-avatar-999.png`);
    assert.equal(missingUploadRes.status, 404);
  });

  await t.test('2. Profile and style updates emit individual deltas without full allUsers or allRegisteredMembers snapshots', async () => {
    const openClient = async (): Promise<Socket> => {
      const s = createSocketClient(baseUrl, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        timeout: 8000
      });
      socketsToClose.push(s);
      await waitForEvent(s, 'connect');
      return s;
    };

    const alice = await openClient();
    const bob = await openClient();

    const aliceJoin = waitForEvent(alice, 'loginSuccess');
    alice.emit('joinRoom', {
      username: 'delta_alice',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-delta-alice-1'
    });
    await aliceJoin;

    const bobJoin = waitForEvent(bob, 'loginSuccess');
    bob.emit('joinRoom', {
      username: 'delta_bob',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-delta-bob-1'
    });
    await bobJoin;

    // Subscribe bob to registered members list so he receives registeredMemberDelta events
    const initialRegPromise = waitForEvent(bob, 'allRegisteredMembers');
    bob.emit('getRegisteredMembers', { clientVersion: 'stale-force-init' });
    await initialRegPromise;

    // Drain any queued initial snapshots/throttles
    await new Promise((r) => setTimeout(r, 250));

    let fullUsersBroadcastCount = 0;
    let fullRegMembersBroadcastCount = 0;
    bob.on('allUsers', () => {
      fullUsersBroadcastCount++;
    });
    bob.on('allRegisteredMembers', () => {
      fullRegMembersBroadcastCount++;
    });

    // Test updateProfile -> emits userStyleUpdated + roomPresenceDelta + presenceDelta + registeredMemberDelta
    const bobStylePromise = waitForEvent<{ username?: string; statusQuote?: string }>(
      bob,
      'userStyleUpdated',
      (p) => p?.username?.toLowerCase() === 'delta_alice' && p?.statusQuote === 'حالة خفيفة وسريعة'
    );
    const bobRegDeltaPromise = waitForEvent<{ type: string; member?: { username?: string; statusQuote?: string } }>(
      bob,
      'registeredMemberDelta',
      (p) => p?.type === 'upsert' && p?.member?.username?.toLowerCase() === 'delta_alice' && p?.member?.statusQuote === 'حالة خفيفة وسريعة'
    );
    const bobRoomDeltaPromise = waitForEvent<{ type: string; user?: { username?: string; statusQuote?: string } }>(
      bob,
      'roomPresenceDelta',
      (p) => p?.user?.username?.toLowerCase() === 'delta_alice' && p?.user?.statusQuote === 'حالة خفيفة وسريعة'
    );
    const bobPresenceDeltaPromise = waitForEvent<{ type: string; user?: { username?: string; statusQuote?: string } }>(
      bob,
      'presenceDelta',
      (p) => p?.user?.username?.toLowerCase() === 'delta_alice' && p?.user?.statusQuote === 'حالة خفيفة وسريعة'
    );

    const profileAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      alice.emit(
        'updateProfile',
        {
          statusQuote: 'حالة خفيفة وسريعة',
          flag: '🇸🇦'
        },
        (res: { ok: boolean; error?: string }) => resolve(res)
      );
    });
    assert.equal(profileAck?.ok, true, `updateProfile failed: ${profileAck?.error || 'unknown'}`);

    await Promise.all([bobStylePromise, bobRegDeltaPromise, bobRoomDeltaPromise, bobPresenceDeltaPromise]);

    // Test updateUserStyle -> emits individual style & reg delta without full snapshots
    const styleColorPromise = waitForEvent<{ username?: string; nameColor?: string }>(
      bob,
      'userStyleUpdated',
      (p) => p?.username?.toLowerCase() === 'delta_alice' && p?.nameColor === '#2563eb'
    );
    const styleRegDeltaPromise = waitForEvent<{ type: string; member?: { username?: string; nameColor?: string } }>(
      bob,
      'registeredMemberDelta',
      (p) => p?.type === 'upsert' && p?.member?.username?.toLowerCase() === 'delta_alice' && p?.member?.nameColor === '#2563eb'
    );

    const styleAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      alice.emit(
        'updateUserStyle',
        {
          nameColor: '#2563eb',
          textColor: '#0f172a',
          silent: true
        },
        (res: { ok: boolean; error?: string }) => resolve(res)
      );
    });
    assert.equal(styleAck?.ok, true, `updateUserStyle failed: ${styleAck?.error || 'unknown'}`);

    await Promise.all([styleColorPromise, styleRegDeltaPromise]);

    // Wait past broadcast throttle window to ensure no delayed full broadcast arrived
    await new Promise((r) => setTimeout(r, 250));

    assert.equal(fullUsersBroadcastCount, 0, 'Expected zero full allUsers broadcasts for single-user profile/style updates');
    assert.equal(fullRegMembersBroadcastCount, 0, 'Expected zero full allRegisteredMembers broadcasts for single-user profile/style updates');
  });
});
