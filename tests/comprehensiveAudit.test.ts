import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type express from 'express';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import {
  buildAllowedOriginsSet,
  createOriginValidator,
  getRequestClientIp
} from '../server/http/authCookieHelpers.ts';
import { sanitizePushEndpoint } from '../server/push/webPushService.ts';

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
      // Server still booting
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

test('getRequestClientIp ignores spoofed CF headers unless TRUST_CF_HEADER=true with cf-ray', () => {
  const prevTrust = process.env.TRUST_CF_HEADER;
  try {
    process.env.TRUST_CF_HEADER = 'false';
    const spoofedReq = {
      ip: '198.51.100.10',
      headers: {
        'cf-connecting-ip': '1.2.3.4',
        'cf-ray': 'ray-test-123'
      }
    } as unknown as express.Request;
    assert.equal(getRequestClientIp(spoofedReq), '198.51.100.10');

    process.env.TRUST_CF_HEADER = 'true';
    assert.equal(getRequestClientIp(spoofedReq), '1.2.3.4');

    const missingRayReq = {
      ip: '198.51.100.11',
      headers: {
        'cf-connecting-ip': '1.2.3.4'
      }
    } as unknown as express.Request;
    assert.equal(getRequestClientIp(missingRayReq), '198.51.100.11');
  } finally {
    if (prevTrust === undefined) delete process.env.TRUST_CF_HEADER;
    else process.env.TRUST_CF_HEADER = prevTrust;
  }
});

test('createOriginValidator enforces same-origin or X-Requested-With on mutations in production', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevOrigin = process.env.APP_URL;
  try {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://chat.example.com';
    const allowed = buildAllowedOriginsSet();
    const { isValidSameOriginMutation } = createOriginValidator(allowed);

    assert.equal(
      isValidSameOriginMutation({ headers: {} } as unknown as express.Request),
      false
    );
    assert.equal(
      isValidSameOriginMutation({
        headers: { 'x-requested-with': 'XMLHttpRequest' }
      } as unknown as express.Request),
      true
    );
    assert.equal(
      isValidSameOriginMutation({
        headers: { origin: 'https://evil.example.net', host: 'chat.example.com' }
      } as unknown as express.Request),
      false
    );
    assert.equal(
      isValidSameOriginMutation({
        headers: { origin: 'https://chat.example.com', host: 'chat.example.com' }
      } as unknown as express.Request),
      true
    );
    assert.equal(
      isValidSameOriginMutation({
        headers: { referer: 'https://evil.example.net/attack', host: 'chat.example.com' }
      } as unknown as express.Request),
      false
    );
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevOrigin === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevOrigin;
  }
});

test('sanitizePushEndpoint blocks unsafe or internal push endpoints and accepts HTTPS endpoints', () => {
  const blockedUrls = [
    'http://push.example.com/sub/1',
    'https://user:pass@push.example.com/sub/1',
    'https://localhost/sub/1',
    'https://sub.localhost/sub/1',
    'https://internal.local/sub/1',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://127.0.0.1/sub/1',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/sub/1',
    'https://[::1]/sub/1'
  ];

  for (const endpoint of blockedUrls) {
    assert.equal(
      sanitizePushEndpoint(endpoint),
      '',
      `Expected blocked endpoint: ${endpoint}`
    );
  }

  assert.equal(
    sanitizePushEndpoint('https://fcm.googleapis.com/fcm/send/example-token-123'),
    'https://fcm.googleapis.com/fcm/send/example-token-123'
  );
});

test('End-to-end security & moderation audit checks against live server instance', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-comp-audit-'));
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
      ALLOW_EPHEMERAL_LOCAL_FALLBACK: 'true',
      SESSION_SECRET: `comp-audit-secret-${crypto.randomBytes(8).toString('hex')}`,
      ADMIN_PASSWORD: 'AuditPassword#991',
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      REDIS_URL: '',
      GEMINI_API_KEY: ''
    }
  });

  const socketsToClose: Socket[] = [];

  const cleanup = async () => {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
        s.close();
      } catch {}
    }
    if (serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          if (serverProc.exitCode === null) {
            serverProc.kill('SIGKILL');
          }
          resolve();
        }, 2500);
        forceTimer.unref?.();
        serverProc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  };

  t.after(cleanup);

  await waitForServerReady(baseUrl, serverProc);

  const connectClient = async (): Promise<Socket> => {
    const client = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    socketsToClose.push(client);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 8000);
      timer.unref?.();
      client.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      client.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return client;
  };

  const adminClient = await connectClient();
  const adminLoginPromise = Promise.race([
    waitForEvent<{ user: { username: string; role: string } }>(adminClient, 'loginSuccess'),
    waitForEvent<string>(adminClient, 'loginError').then((msg) => {
      throw new Error(`Admin loginError: ${msg}`);
    })
  ]);
  adminClient.emit('joinRoom', {
    username: 'admin',
    password: 'AuditPassword#991',
    loginType: 'member',
    room: 'الغرفة العامة',
    deviceFingerprint: 'FP-AUDIT-ADMIN'
  });
  const adminLogin = await adminLoginPromise;
  assert.equal(adminLogin.user.role, 'hassan');

  // Verify non-staff guest receives sanitized public serverSecurity without internal fields
  const guestClient = await connectClient();
  const guestLoginPromise = Promise.race([
    waitForEvent<{ user: { username: string; role: string } }>(guestClient, 'loginSuccess'),
    waitForEvent<string>(guestClient, 'loginError').then((msg) => {
      throw new Error(`Guest loginError: ${msg}`);
    })
  ]);
  guestClient.emit('joinRoom', {
    username: 'AuditGuestOne',
    loginType: 'visitor',
    room: 'الغرفة العامة',
    deviceFingerprint: 'FP-AUDIT-GUEST'
  });
  await guestLoginPromise;

  const guestSecPromise = waitForEvent<Record<string, unknown>>(guestClient, 'serverSecurityUpdated');
  guestClient.emit('getServerSecurity');
  const guestSec = await guestSecPromise;
  assert.equal('awayDelaySeconds' in guestSec, true);
  assert.equal('reconnectBannerDelaySeconds' in guestSec, true);
  assert.equal('waitingRoomMode' in guestSec, true);
  assert.equal('autoIpBanEnabled' in guestSec, false);
  assert.equal('geoRestrictedCountries' in guestSec, false);

  // Verify saveRole rejects prototype pollution IDs and invalid IDs, while allowing clean custom IDs
  const invalidRoleAlert = waitForEvent<string>(
    adminClient,
    'systemAlert',
    (msg) => typeof msg === 'string' && msg.includes('معرف الرتبة غير صالح')
  );
  adminClient.emit('saveRole', {
    role: { id: '__proto__', name: 'Malicious', level: 50, color: '#ffffff' }
  });
  await invalidRoleAlert;

  const validRoleSaved = waitForEvent<Array<{ id: string }>>(
    adminClient,
    'rolesConfigUpdated',
    (list) => Array.isArray(list) && list.some((r) => r.id === 'vip_guard')
  );
  adminClient.emit('saveRole', {
    role: { id: 'vip_guard', name: 'حارس خاص', level: 65, color: '#f59e0b' }
  });
  await validRoleSaved;

  // Verify offline target moderation actions (unmuteText, unmuteVoice, unjailUser) work without rejecting missing live socket
  const regMemberClient = await connectClient();
  const regLoginDone = waitForEvent<{ user: { username: string } }>(regMemberClient, 'loginSuccess');
  regMemberClient.emit('joinRoom', {
    username: 'OfflineTargetMember',
    password: 'MemberPass#123',
    loginType: 'register',
    room: 'الغرفة العامة',
    deviceFingerprint: 'FP-AUDIT-OFFLINE'
  });
  await regLoginDone;

  regMemberClient.disconnect();
  await new Promise((r) => setTimeout(r, 250));

  for (const [actionName, expectedPhrase] of [
    ['unmuteText', 'فك الإسكات الكتابي'],
    ['unmuteVoice', 'فك الإسكات الصوتي'],
    ['unjailUser', 'الإفراج']
  ] as const) {
    const alertPromise = waitForEvent<string>(
      adminClient,
      'systemAlert',
      (msg) => typeof msg === 'string' && msg.includes(expectedPhrase)
    );
    adminClient.emit('adminAction', {
      action: actionName,
      targetUsername: 'OfflineTargetMember'
    });
    const alertMsg = await alertPromise;
    assert.equal(alertMsg.includes(expectedPhrase), true);
  }

  // Verify same-origin CSRF checks + authentication checks on protected POST endpoints
  for (const [endpoint, body] of [
    ['/api/translate', { text: 'hello', targetLang: 'ar' }],
    ['/api/sfu/token', { room: 'الغرفة العامة' }],
    ['/api/auth/security-question', { question: 'Test?', answer: 'Yes' }],
    ['/api/push/subscribe', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x' } }]
  ] as const) {
    const missingCsrfRes = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    assert.equal(
      missingCsrfRes.status,
      403,
      `Expected 403 Forbidden origin when X-Requested-With/Origin is missing on ${endpoint}`
    );

    const withCsrfUnauthRes = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify(body)
    });
    assert.equal(
      withCsrfUnauthRes.status,
      401,
      `Expected 401 Unauthorized for unauthenticated same-origin POST on ${endpoint}`
    );
  }
});
