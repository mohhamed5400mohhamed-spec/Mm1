import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { expandClientShortcuts, type ChatShortcut } from '../src/utils/chatShortcuts';
import { validateMediaMagicBytes } from '../server/storage/storageAdapter';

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

async function waitForServerReady(baseUrl: string, child: ChildProcess, logs: string[], timeoutMs = 25000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Regression test server exited prematurely (${child.exitCode}). Logs:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) return;
    } catch {
      // Booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health. Logs:\n${logs.join('')}`);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hassan-regression-'));
const dataDir = path.join(tempRoot, 'data');
const uploadsDir = path.join(tempRoot, 'uploads');
const backupsDir = path.join(tempRoot, 'backups');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(backupsDir, { recursive: true });

let serverProc: ChildProcess | null = null;
const serverLogs: string[] = [];
const openSockets: Socket[] = [];

after(async () => {
  for (const s of openSockets) {
    try {
      s.disconnect();
    } catch {}
  }
  if (serverProc && serverProc.exitCode === null) {
    serverProc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          serverProc?.kill('SIGKILL');
        } catch {}
        resolve();
      }, 3000);
      serverProc?.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {}
});

test('Unit: expandClientShortcuts prevents $-token injection, handles adjacent tokens, and blocks recursive chaining', () => {
  const list: ChatShortcut[] = [
    { id: '1', trigger: 'ص', replacement: 'صباح $& $1 $$ الخير', createdAt: 1 },
    { id: '2', trigger: 'ن', replacement: 'نورت يا ص', createdAt: 2 }
  ];

  // Literal $& / $1 / $$ preserved cleanly
  assert.equal(expandClientShortcuts('هلا ص بكم', list), 'هلا صباح $& $1 $$ الخير بكم');
  // Adjacent triggers in a single sentence expand in one pass without chaining into "ص" inside replacement of "ن"
  assert.equal(expandClientShortcuts('ص ن', list), 'صباح $& $1 $$ الخير نورت يا ص');
  // Exact match does not re-expand "ص" inside "نورت يا ص"
  assert.equal(expandClientShortcuts('ن', list), 'نورت يا ص');
});

test('Unit: validateMediaMagicBytes rejects spoofed 2-byte headers and accepts genuine image/MPEG signatures', () => {
  // Valid 1x1 PNG header
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  assert.equal(validateMediaMagicBytes(pngHeader, 'png'), true);
  assert.equal(validateMediaMagicBytes(pngHeader), true);

  // Arbitrary binary starting with 0xFF 0xE0 must NOT pass as generic or png upload
  const fakeTwoBytes = Buffer.from([0xff, 0xe0, 0xf0, 0x0c, 0x41, 0x42]);
  assert.equal(validateMediaMagicBytes(fakeTwoBytes, 'png'), false);
  assert.equal(validateMediaMagicBytes(fakeTwoBytes), false);

  // Genuine MP3 MPEG1 Layer 3 frame header (0xFF 0xFB 0x90 0x00)
  const validMp3Frame = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]);
  assert.equal(validateMediaMagicBytes(validMp3Frame, 'mp3'), true);
});

test('Integration: Security & workflow regression checks', async (t) => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

  serverProc = spawn(process.execPath, [tsxCli, 'server.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_DIR: dataDir,
      UPLOADS_DIR: uploadsDir,
      BACKUPS_DIR: backupsDir,
      SESSION_SECRET: 'regression_test_secret_64_bytes_minimum_entropy_0123456789abcdef',
      ADMIN_PASSWORD: 'HassanAdminPassword!999',
      CLIENT_ORIGIN: baseUrl,
      GEMINI_API_KEY: '',
      CLOUDINARY_URL: '',
      MONGODB_URI: '',
      REDIS_URL: ''
    }
  });
  serverProc.stdout?.on('data', (c) => serverLogs.push(c.toString('utf8')));
  serverProc.stderr?.on('data', (c) => serverLogs.push(c.toString('utf8')));
  await waitForServerReady(baseUrl, serverProc, serverLogs);

  const connectAndJoin = async (opts: {
    username: string;
    loginType: 'visitor' | 'register' | 'member';
    password?: string;
    deviceFingerprint: string;
    room?: string;
  }) => {
    const sock = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    openSockets.push(sock);
    await new Promise<void>((resolve, reject) => {
      sock.once('connect', () => resolve());
      sock.once('connect_error', reject);
    });
    const loginData = await new Promise<{ cookieGrant?: string; user: { username: string; role: string } }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('loginSuccess timeout')), 5000);
      sock.once('loginSuccess', (d) => {
        clearTimeout(timer);
        resolve(d);
      });
      sock.once('loginError', (msg) => {
        clearTimeout(timer);
        reject(new Error(`loginError:${msg}`));
      });
      sock.emit('joinRoom', {
        username: opts.username,
        loginType: opts.loginType,
        password: opts.password,
        deviceFingerprint: opts.deviceFingerprint,
        room: opts.room || 'الغرفة العامة'
      });
    });
    return { sock, loginData };
  };

  await t.test('Guest session cannot be hijacked from another device while active, and same device can reconnect', async () => {
    const g1 = await connectAndJoin({
      username: 'GuestGuardOne',
      loginType: 'visitor',
      deviceFingerprint: 'fp-guest-owner-111'
    });

    // Attacker with different deviceFingerprint must receive loginError
    const attackerSock = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true
    });
    openSockets.push(attackerSock);
    await new Promise<void>((r) => attackerSock.once('connect', () => r()));

    const hijackErr = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Expected loginError')), 4000);
      attackerSock.once('loginError', (msg: string) => {
        clearTimeout(timer);
        resolve(msg);
      });
      attackerSock.once('loginSuccess', () => {
        clearTimeout(timer);
        reject(new Error('Attacker should not hijack active guest'));
      });
      attackerSock.emit('joinRoom', {
        username: 'GuestGuardOne',
        loginType: 'visitor',
        deviceFingerprint: 'fp-guest-attacker-999',
        room: 'الغرفة العامة'
      });
    });
    assert.ok(hijackErr.includes('مستخدم حالياً'), `Unexpected error: ${hijackErr}`);

    // Same deviceFingerprint reconnect still works
    const sameDevice = await connectAndJoin({
      username: 'GuestGuardOne',
      loginType: 'visitor',
      deviceFingerprint: 'fp-guest-owner-111'
    });
    assert.equal(sameDevice.loginData.user.username, 'GuestGuardOne');
    g1.sock.disconnect();
    sameDevice.sock.disconnect();
    attackerSock.disconnect();
  });

  await t.test('updateProfile calls ack with ok: false on rejected base64 avatarUrl', async () => {
    const member = await connectAndJoin({
      username: 'AckTestMember',
      loginType: 'register',
      password: 'Password!123',
      deviceFingerprint: 'fp-ack-member-01'
    });

    const ackRes = await new Promise<{ ok?: boolean; error?: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('updateProfile ack timed out')), 4000);
      member.sock.emit(
        'updateProfile',
        { avatarUrl: 'data:text/plain;base64,aGVsbG8=' },
        (res: { ok?: boolean; error?: string }) => {
          clearTimeout(timer);
          resolve(res);
        }
      );
    });
    assert.equal(ackRes.ok, false);
    assert.ok(typeof ackRes.error === 'string' && ackRes.error.length > 0);
    member.sock.disconnect();
  });

  await t.test('voiceDataChunk drops oversized (>64KB) fallback payloads', async () => {
    const speaker = await connectAndJoin({
      username: 'VoiceLimitSpk',
      loginType: 'register',
      password: 'Password!123',
      deviceFingerprint: 'fp-voice-limit-spk'
    });
    const listener = await connectAndJoin({
      username: 'VoiceLimitLis',
      loginType: 'visitor',
      deviceFingerprint: 'fp-voice-limit-lis'
    });

    const takeAck = await new Promise<{ ok?: boolean }>((resolve) => {
      speaker.sock.emit('takeMic', { slotNumber: 1 }, (res: { ok?: boolean }) => resolve(res));
    });
    assert.equal(takeAck?.ok, true);

    const enableP = new Promise<void>((resolve) => {
      speaker.sock.once('enableVoiceFallback', () => resolve());
    });
    listener.sock.emit('requestVoiceFallback', { speakerId: speaker.sock.id });
    await enableP;

    let receivedOversized = false;
    listener.sock.on('remoteVoiceChunk', () => {
      receivedOversized = true;
    });
    speaker.sock.emit('voiceDataChunk', { chunk: 'A'.repeat(70000) });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(receivedOversized, false, 'Oversized >64KB voice chunk must be dropped');

    speaker.sock.disconnect();
    listener.sock.disconnect();
  });

  await t.test('/api/auth/recover-password blocks admin account self-reset and /api/upload-media validates expected image magic bytes', async () => {
    const adminRecoverRes = await fetch(`${baseUrl}/api/auth/recover-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        username: 'admin',
        answer: 'anything',
        newPassword: 'HackedPassword123'
      })
    });
    assert.equal(adminRecoverRes.status, 403);

    const member = await connectAndJoin({
      username: 'UploadMagicMember',
      loginType: 'register',
      password: 'Password!123',
      deviceFingerprint: 'fp-upload-magic-01'
    });
    assert.ok(member.loginData.cookieGrant, 'loginSuccess must yield a cookieGrant');
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ grant: member.loginData.cookieGrant })
    });
    assert.equal(sessionRes.status, 200);
    const setCookies = typeof sessionRes.headers.getSetCookie === 'function'
      ? sessionRes.headers.getSetCookie()
      : [sessionRes.headers.get('set-cookie') || ''];
    const cookieHeader = setCookies
      .map((c) => c.split(';')[0]?.trim())
      .filter(Boolean)
      .join('; ');
    assert.ok(cookieHeader.includes('token='), 'Session exchange must issue token cookie');

    const fakePngDataUrl = `data:image/png;base64,${Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]).toString('base64')}`;
    const uploadRes = await fetch(`${baseUrl}/api/upload-media`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        dataUrl: fakePngDataUrl,
        filename: 'fake.png',
        mediaType: 'image',
        purpose: 'chat'
      })
    });
    assert.equal(uploadRes.status, 400);
    member.sock.disconnect();
  });
});
