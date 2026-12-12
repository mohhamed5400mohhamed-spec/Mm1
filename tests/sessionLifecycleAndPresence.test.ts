import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import {
  buildDisconnectLeaveRoomMessage,
  shouldEmitDisconnectLeaveMessage
} from '../server/utils/disconnectLeaveMessage';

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
      throw new Error(`Session test server exited prematurely with code ${child.exitCode}`);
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
  timeoutMs = 15000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}" after ${timeoutMs}ms`));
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

interface JoinSuccessData {
  cookieGrant?: string;
  user: {
    id: string;
    username: string;
    role?: string;
    room?: string;
    micSlot?: number | null;
    sessionToken?: string;
    presenceState?: string;
  };
}

async function connectAndJoin(
  baseUrl: string,
  payload: {
    username: string;
    loginType: 'visitor' | 'register' | 'member';
    password?: string;
    deviceFingerprint: string;
    room?: string;
  }
): Promise<{ socket: Socket; loginData: JoinSuccessData }> {
  const socket = createSocketClient(baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 8000
  });

  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Socket connect timeout')), 8000);
    t.unref?.();
    socket.once('connect', () => {
      clearTimeout(t);
      resolve();
    });
    socket.once('connect_error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });

  const loginPromise = Promise.race([
    waitForEvent<JoinSuccessData>(socket, 'loginSuccess'),
    waitForEvent<string>(socket, 'loginError').then((errMsg) => {
      throw new Error(`loginError for ${payload.username}: ${errMsg}`);
    })
  ]);

  socket.emit('joinRoom', {
    username: payload.username,
    room: payload.room || 'الغرفة العامة',
    loginType: payload.loginType,
    password: payload.password,
    deviceFingerprint: payload.deviceFingerprint
  });

  const loginData = await loginPromise;
  return { socket, loginData };
}

async function exchangeCookie(baseUrl: string, cookieGrant?: string): Promise<string> {
  assert.ok(cookieGrant, 'Expected cookieGrant on loginSuccess');
  const exchangeRes = await fetch(`${baseUrl}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: baseUrl },
    body: JSON.stringify({ grant: cookieGrant })
  });
  assert.equal(exchangeRes.status, 200);
  const setCookies = exchangeRes.headers.getSetCookie ? exchangeRes.headers.getSetCookie() : [];
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

test('Client/SW browser-close & presence sync guards are in place', () => {
  const root = process.cwd();
  const swSource = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(swSource, /performPresenceClosing/);
  assert.match(swSource, /\/api\/presence-closing/);
  assert.match(swSource, /handleAppClosingCheck/);
  assert.match(swSource, /if\s*\(\s*clientsList\.length\s*===\s*0\s*\)/);

  const keepAliveHelper = fs.readFileSync(path.join(root, 'src/utils/serviceWorkerKeepAlive.ts'), 'utf8');
  assert.match(keepAliveHelper, /if\s*\(\s*mode\s*===\s*'closing'\s*\)/);
  assert.match(keepAliveHelper, /mode\s*===\s*'closing'\s*\?\s*'APP_CLOSING'\s*:\s*'APP_BACKGROUNDED'/);

  const registerChatSrc = fs.readFileSync(path.join(root, 'src/services/registerChatSocketEvents.ts'), 'utf8');
  assert.match(registerChatSrc, /type\s*===\s*'leave'\s*\|\|\s*\(user\.presenceState\s*===\s*'offline'\s*&&\s*!user\.isBot\)/);

  const registerSocialSrc = fs.readFileSync(path.join(root, 'src/services/socket/registerSocialAndMediaSocketEvents.ts'), 'utf8');
  assert.match(registerSocialSrc, /type\s*===\s*'leave'\s*\|\|\s*\(user\.presenceState\s*===\s*'offline'\s*&&\s*!user\.isBot\)/);

  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /u\.presenceState\s*!==\s*'offline'\s*\|\|\s*Boolean\(u\.isBot\)/);

  const adminSecuritySrc = fs.readFileSync(path.join(root, 'src/components/admin/AdminSecurityTab.tsx'), 'utf8');
  assert.match(adminSecuritySrc, /offlineGraceSeconds\s*\?\?\s*60/);
});

test('disconnectLeaveMessage helper builds room-scoped notices and skips lobby/waiting/ghost', () => {
  assert.equal(shouldEmitDisconnectLeaveMessage({ room: 'الغرفة العامة', waitingRoomId: '__waiting_room__' }), true);
  assert.equal(shouldEmitDisconnectLeaveMessage({ room: 'خارج الغرف', waitingRoomId: '__waiting_room__' }), false);
  assert.equal(shouldEmitDisconnectLeaveMessage({ room: '__waiting_room__', waitingRoomId: '__waiting_room__' }), false);
  assert.equal(shouldEmitDisconnectLeaveMessage({ room: 'الغرفة العامة', wasWaiting: true, waitingRoomId: '__waiting_room__' }), false);
  assert.equal(shouldEmitDisconnectLeaveMessage({ room: 'الغرفة العامة', isGhost: true, waitingRoomId: '__waiting_room__' }), false);

  const netMsg = buildDisconnectLeaveRoomMessage({
    user: { username: 'Ali', displayName: 'علي', room: 'السعودية' },
    reason: 'offline_grace_expired',
    time: '07:30',
    timestamp: 1700000000000,
    waitingRoomId: '__waiting_room__'
  });
  assert.ok(netMsg);
  assert.equal(netMsg.room, 'السعودية');
  assert.equal(netMsg.badge, 'مغادرة 🚪');
  assert.match(netMsg.text, /غادر Ali الدردشة \(انقطع الاتصال\)/);

  const closeMsg = buildDisconnectLeaveRoomMessage({
    user: { username: 'Sara', room: 'الغرفة العامة' },
    reason: 'browser_close',
    time: '07:31',
    waitingRoomId: '__waiting_room__'
  });
  assert.ok(closeMsg);
  assert.equal(closeMsg.room, 'الغرفة العامة');
  assert.match(closeMsg.text, /غادر Sara الدردشة بإغلاق المتصفح/);
});

test('Session lifecycle: offlineGraceSeconds re-arming, browser close, duplicate login & dropped-packet logout', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-session-life-'));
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
      SESSION_SECRET: `session-life-${crypto.randomBytes(8).toString('hex')}`,
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      REDIS_URL: '',
      GEMINI_API_KEY: ''
    }
  });

  const socketsToClose: Socket[] = [];

  try {
    await waitForServerReady(baseUrl, serverProc);

    const adminPass = 'SessionAdmin!2026';
    const claimRes = await fetch(`${baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ username: 'admin', password: adminPass })
    });
    assert.equal(claimRes.status, 200);

    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPass,
      deviceFingerprint: 'fp-session-admin'
    });
    const adminSock = adminJoin.socket;
    socketsToClose.push(adminSock);

    // Configure offlineGraceSeconds = 10s via Control Panel event updateServerSecurity
    const configUpdatedP = waitForEvent<{ offlineGraceSeconds?: number; micGraceSeconds?: number }>(
      adminSock,
      'serverSecurityUpdated',
      (cfg) => cfg?.offlineGraceSeconds === 10
    );
    adminSock.emit('updateServerSecurity', {
      offlineGraceSeconds: 10,
      micGraceSeconds: 8,
      awayDelaySeconds: 15,
      reconnectBannerDelaySeconds: 4
    });
    const syncedConfig = await configUpdatedP;
    assert.equal(syncedConfig.offlineGraceSeconds, 10);

    const baselineStats = (await (await fetch(`${baseUrl}/api/stats`)).json()) as { onlineUsers: number };
    const baselineOnline = baselineStats.onlineUsers;

    await t.test('1. Network drop follows Control Panel offlineGraceSeconds even after /api/presence-heartbeat, frees mic, removes from room, and keeps session resumable', async () => {
      const graceJoin = await connectAndJoin(baseUrl, {
        username: 'GraceNetUser',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-grace-net-user'
      });
      const sock = graceJoin.socket;
      socketsToClose.push(sock);
      const cookieHeader = await exchangeCookie(baseUrl, graceJoin.loginData.cookieGrant);

      // Occupy mic slot 1
      const micTakenP = waitForEvent<Array<{ slotNumber?: number; user?: { username?: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((s) => s.slotNumber === 1 && s.user?.username === 'GraceNetUser')
      );
      sock.emit('takeMic', { slotNumber: 1 });
      await micTakenP;

      // Abrupt network drop (disconnect without explicitLogout)
      sock.disconnect();
      await new Promise((r) => setTimeout(r, 300));

      // Send a background /api/presence-heartbeat while disconnected
      const hbRes = await fetch(`${baseUrl}/api/presence-heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader
        },
        body: JSON.stringify({
          username: 'GraceNetUser',
          presenceState: 'away',
          room: 'الغرفة العامة',
          background: true
        })
      });
      assert.equal(hbRes.status, 200);
      const hbJson = (await hbRes.json()) as { ok: boolean; activeSocketAlive?: boolean };
      assert.equal(hbJson.ok, true);
      assert.equal(hbJson.activeSocketAlive, false);

      // Must go offline + leave room + free mic when offlineGraceSeconds (10s) expires (not stuck for 30m)
      const leftRoomP = waitForEvent<{ type?: string; user?: { username?: string } }>(
        adminSock,
        'roomPresenceDelta',
        (d) => d?.type === 'leave' && d?.user?.username === 'GraceNetUser',
        16000
      );
      const micFreedP = waitForEvent<Array<{ slotNumber?: number; user?: { username?: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((s) => s.slotNumber === 1 && !s.user),
        16000
      );
      await Promise.all([leftRoomP, micFreedP]);

      // Verify /api/stats does NOT count GraceNetUser as online
      const statsRes = await fetch(`${baseUrl}/api/stats`);
      const stats = (await statsRes.json()) as { onlineUsers: number };
      assert.equal(stats.onlineUsers, baselineOnline);

      // Verify session can still be restored cleanly within 1h when network returns
      const resumedSock = createSocketClient(baseUrl, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        extraHeaders: {
          Cookie: cookieHeader
        }
      });
      socketsToClose.push(resumedSock);
      await waitForEvent(resumedSock, 'connect');
      const restoredP = waitForEvent<JoinSuccessData>(resumedSock, 'sessionRestored');
      resumedSock.emit('restoreSession', {
        username: 'GraceNetUser',
        room: 'الغرفة العامة',
        deviceFingerprint: 'fp-grace-net-user'
      });
      const restoredData = await restoredP;
      assert.equal(restoredData.user.username, 'GraceNetUser');
      assert.equal(restoredData.user.presenceState, 'online');

      // Clean up GraceNetUser via explicitLogout
      const cleanOutP = waitForEvent(resumedSock, 'loggedOutSuccess');
      resumedSock.emit('explicitLogout', {});
      await cleanOutP;
      resumedSock.disconnect();
    });

    await t.test('2. /api/presence-closing handles browser close fast (<4s) while page-refresh keepAlivePing cancels it', async () => {
      const closeJoin = await connectAndJoin(baseUrl, {
        username: 'BrowserCloseTester',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-browser-close-tester'
      });
      const sock = closeJoin.socket;
      socketsToClose.push(sock);
      const cookieHeader = await exchangeCookie(baseUrl, closeJoin.loginData.cookieGrant);

      // Simulate accidental closing signal followed quickly by keepAlivePing (like F5 reload)
      const reloadCloseRes = await fetch(`${baseUrl}/api/presence-closing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader
        },
        body: JSON.stringify({
          username: 'BrowserCloseTester',
          sessionToken: closeJoin.loginData.user.sessionToken,
          room: 'الغرفة العامة',
          reason: 'page_reload'
        })
      });
      assert.equal(reloadCloseRes.status, 200);
      sock.emit('keepAlivePing');

      // Wait > 3s and verify user stayed online
      await new Promise((r) => setTimeout(r, 3200));
      const statsDuringReload = await (await fetch(`${baseUrl}/api/stats`)).json() as { onlineUsers: number };
      assert.equal(statsDuringReload.onlineUsers, baselineOnline + 1);

      // Now simulate actual browser close: disconnect + /api/presence-closing -> offline immediately
      const leaveMsgP = waitForEvent<{ room?: string; username?: string; text?: string }>(
        adminSock,
        'message',
        (m) => m?.username === 'BrowserCloseTester' && Boolean(m?.text?.includes('غادر BrowserCloseTester الدردشة بإغلاق المتصفح')),
        5000
      );
      const leaveP = waitForEvent<{ type?: string; user?: { username?: string } }>(
        adminSock,
        'roomPresenceDelta',
        (d) => d?.type === 'leave' && d?.user?.username === 'BrowserCloseTester',
        5000
      );
      sock.disconnect();
      const finalCloseRes = await fetch(`${baseUrl}/api/presence-closing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader
        },
        body: JSON.stringify({
          username: 'BrowserCloseTester',
          sessionToken: closeJoin.loginData.user.sessionToken,
          room: 'الغرفة العامة',
          reason: 'browser_close'
        })
      });
      assert.equal(finalCloseRes.status, 200);
      const finalCloseData = (await finalCloseRes.json()) as { ok?: boolean; offlineNow?: boolean; scheduledClose?: boolean };
      assert.equal(finalCloseData.ok, true);
      assert.ok(finalCloseData.offlineNow || finalCloseData.scheduledClose, 'Expected offlineNow or scheduledClose');
      const [leaveMsg] = await Promise.all([leaveMsgP, leaveP]);
      assert.equal(leaveMsg.room, 'الغرفة العامة');
    });

    await t.test('3. Duplicate login disconnects old socket cleanly without spawning phantom grace timers that evict the new session', async () => {
      const firstLogin = await connectAndJoin(baseUrl, {
        username: 'DupLoginMember',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-dup-member-1'
      });
      const sockA = firstLogin.socket;
      socketsToClose.push(sockA);

      // Occupy mic slot 2 on sockA
      const micOnAP = waitForEvent<Array<{ slotNumber?: number; user?: { username?: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((s) => s.slotNumber === 2 && s.user?.username === 'DupLoginMember')
      );
      sockA.emit('takeMic', { slotNumber: 2 });
      await micOnAP;

      const forceLogoutP = waitForEvent<string>(sockA, 'forceLogout');
      const secondLogin = await connectAndJoin(baseUrl, {
        username: 'DupLoginMember',
        loginType: 'member',
        password: 'Password123!',
        deviceFingerprint: 'fp-dup-member-2'
      });
      const sockB = secondLogin.socket;
      socketsToClose.push(sockB);
      await forceLogoutP;

      // Take mic slot 2 on sockB and wait beyond offlineGraceSeconds (10s)
      const micOnBP = waitForEvent<Array<{ slotNumber?: number; user?: { username?: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((s) => s.slotNumber === 2 && s.user?.username === 'DupLoginMember')
      );
      sockB.emit('takeMic', { slotNumber: 2 });
      await micOnBP;

      let sockBEvicted = false;
      adminSock.on('roomPresenceDelta', (d: { type?: string; user?: { username?: string } }) => {
        if (d?.type === 'leave' && d?.user?.username === 'DupLoginMember') {
          sockBEvicted = true;
        }
      });

      await new Promise((r) => setTimeout(r, 11500));
      assert.equal(sockBEvicted, false, 'Old socket disconnect in duplicate login must NOT trigger offline grace timer on active session');
      assert.equal(sockB.connected, true);

      const outP = waitForEvent(sockB, 'loggedOutSuccess');
      sockB.emit('explicitLogout', {});
      await outP;
      sockB.disconnect();
    });

    await t.test('4. HTTP /api/auth/logout with excludeSocketId marks socket for immediate purge even if explicitLogout packet is dropped', async () => {
      const dropJoin = await connectAndJoin(baseUrl, {
        username: 'DroppedLogoutPacket',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-drop-logout-packet'
      });
      const sock = dropJoin.socket;
      socketsToClose.push(sock);
      const cookieHeader = await exchangeCookie(baseUrl, dropJoin.loginData.cookieGrant);

      const leaveP = waitForEvent<{ type?: string; user?: { username?: string } }>(
        adminSock,
        'roomPresenceDelta',
        (d) => d?.type === 'leave' && d?.user?.username === 'DroppedLogoutPacket',
        4000
      );

      const httpOut = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ excludeSocketId: sock.id })
      });
      assert.equal(httpOut.status, 200);

      // Simulate client losing connection before emitting explicitLogout
      sock.disconnect();
      await leaveP;
    });

    await t.test('5. Network disconnect emits leave message ONLY in the user room and never in other rooms', async () => {
      const otherRoomObserver = await connectAndJoin(baseUrl, {
        username: 'SaudiObserver',
        loginType: 'visitor',
        deviceFingerprint: 'fp-saudi-observer',
        room: 'السعودية'
      });
      socketsToClose.push(otherRoomObserver.socket);

      const otherRoomReceivedLeave: Array<{ room?: string; username?: string; text?: string }> = [];
      otherRoomObserver.socket.on('message', (m: { room?: string; username?: string; text?: string }) => {
        if (m?.username === 'NetDropRoomOnly' && m?.text?.includes('غادر')) {
          otherRoomReceivedLeave.push(m);
        }
      });

      const netUser = await connectAndJoin(baseUrl, {
        username: 'NetDropRoomOnly',
        loginType: 'visitor',
        deviceFingerprint: 'fp-net-drop-room-only',
        room: 'الغرفة العامة'
      });
      socketsToClose.push(netUser.socket);

      const roomLeaveMsgP = waitForEvent<{ room?: string; username?: string; text?: string; badge?: string }>(
        adminSock,
        'message',
        (m) => m?.username === 'NetDropRoomOnly' && Boolean(m?.text?.includes('غادر NetDropRoomOnly الدردشة')),
        16000
      );

      netUser.socket.disconnect();
      const leaveMsg = await roomLeaveMsgP;
      assert.equal(leaveMsg.room, 'الغرفة العامة');
      assert.equal(leaveMsg.badge, 'مغادرة 🚪');
      assert.equal(otherRoomReceivedLeave.length, 0, 'Leave message must NOT be sent to other rooms');

      otherRoomObserver.socket.disconnect();
    });
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    serverProc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          serverProc.kill('SIGKILL');
        } catch {}
        resolve();
      }, 3000);
      serverProc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
