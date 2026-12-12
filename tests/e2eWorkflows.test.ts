import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

interface SpawnedServer {
  proc: ChildProcess;
  port: number;
  baseUrl: string;
  logs: string[];
  stop: () => Promise<number | null>;
}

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
      throw new Error(`E2E server exited prematurely (${child.exitCode}). Logs:\n${logs.join('')}`);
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

async function startIsolatedServer(opts: {
  dataDir: string;
  uploadsDir: string;
  backupsDir: string;
  sessionSecret: string;
}): Promise<SpawnedServer> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

  const proc = spawn(process.execPath, [tsxCli, 'server.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      DISABLE_HMR: 'true',
      DATA_DIR: opts.dataDir,
      UPLOADS_DIR: opts.uploadsDir,
      BACKUPS_DIR: opts.backupsDir,
      ALLOW_EPHEMERAL_LOCAL_FALLBACK: 'true',
      SESSION_SECRET: opts.sessionSecret,
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      REDIS_URL: '',
      GEMINI_API_KEY: '',
      ADMIN_DEFAULT_PASSWORD: ''
    }
  });

  const logs: string[] = [];
  proc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
  proc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

  await waitForServerReady(baseUrl, proc, logs);

  const stop = async (): Promise<number | null> => {
    if (proc.exitCode !== null) return proc.exitCode;
    proc.kill('SIGTERM');
    return await new Promise<number | null>((resolve) => {
      const forceTimer = setTimeout(() => {
        if (proc.exitCode === null) proc.kill('SIGKILL');
        resolve(proc.exitCode);
      }, 6000);
      forceTimer.unref?.();
      proc.once('exit', (code) => {
        clearTimeout(forceTimer);
        resolve(code);
      });
    });
  };

  return { proc, port, baseUrl, logs, stop };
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

interface TestLoginSuccessPayload {
  user: { username: string; role: string };
  cookieGrant?: string;
}

interface TestRoomMsg {
  id: string;
  username: string;
  text: string;
  mediaUrl?: string;
  reactions?: Record<string, number>;
}

interface TestPmMsg {
  id: string;
  fromUsername: string;
  text: string;
  status?: string;
}

interface TestBotActionResult {
  success: boolean;
  action?: string;
  message?: string;
  bot?: { id: string };
  item?: { id: string };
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
): Promise<{ socket: Socket; loginData: TestLoginSuccessPayload }> {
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
    waitForEvent<TestLoginSuccessPayload>(socket, 'loginSuccess'),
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

function extractCookieHeader(headers: Headers): string {
  const rawList = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  if (rawList.length > 0) {
    return rawList.map((entry) => entry.split(';')[0]?.trim()).filter(Boolean).join('; ');
  }
  const fallback = headers.get('set-cookie');
  assert.ok(fallback, 'Expected Set-Cookie header');
  return fallback.split(';')[0]?.trim() || '';
}

test('End-to-End Workflows: Auth cookies, Media upload, Chat/PM lifecycle, Admin + Bot Engine, Moderation, and Restart Persistence', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-e2e-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const backupsDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  fs.writeFileSync(
    path.join(tmpDir, 'message_retention_limits.json'),
    JSON.stringify({
      roomMaxMessages: 200,
      wallMaxPosts: 100,
      privateMaxMessages: 100,
      ephemeralRoomsMode: false,
      ephemeralPrivateMode: false
    })
  );

  const sessionSecret = `e2e-secret-${crypto.randomBytes(12).toString('hex')}`;
  const openSockets: Socket[] = [];
  let laylaSocket: Socket | null = null;
  let omarSocket: Socket | null = null;
  let adminSocket: Socket | null = null;
  let serverInstance: SpawnedServer = await startIsolatedServer({
    dataDir: tmpDir,
    uploadsDir,
    backupsDir,
    sessionSecret
  });

  after(async () => {
    for (const s of openSockets) {
      try {
        s.disconnect();
      } catch {}
    }
    await serverInstance.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  let userACookie = '';
  let uploadedMediaUrl = '';
  let uploadedFileSize = 0;
  let editedRoomMessageId = '';
  let pmMessageId = '';
  const adminPassword = `HassanE2E!${crypto.randomBytes(4).toString('hex')}`;

  await t.test('1. PWA delivery, manifest, service worker cache policy, and security headers', async () => {
    const healthRes = await fetch(`${serverInstance.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      status?: string;
      clusterMode?: string;
      redisConfigured?: boolean;
      instanceId?: string;
    };
    assert.equal(healthJson.status, 'healthy');
    assert.equal(healthJson.clusterMode, 'standalone');
    assert.equal(healthJson.redisConfigured, false);
    assert.ok(typeof healthJson.instanceId === 'string' && healthJson.instanceId.length > 0);

    const manifestRes = await fetch(`${serverInstance.baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifestJson = (await manifestRes.json()) as Record<string, unknown>;
    assert.equal(manifestJson.start_url, '/');
    assert.ok(Array.isArray(manifestJson.categories) && manifestJson.categories.includes('social'));

    const swRes = await fetch(`${serverInstance.baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.match(swRes.headers.get('cache-control') || '', /no-store|no-cache|max-age=0/i);
    const swText = await swRes.text();
    assert.match(swText, /SW_CACHE_VERSION/);

    if (fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'))) {
      const rootRes = await fetch(`${serverInstance.baseUrl}/`);
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('cache-control') || '', /no-store|no-cache/i);
      const html = await rootRes.text();
      assert.match(html, /manifest\.webmanifest/);

      const adminRes = await fetch(`${serverInstance.baseUrl}/admin`);
      assert.equal(adminRes.status, 200);
      assert.match(adminRes.headers.get('cache-control') || '', /no-store|no-cache/i);
    }
  });

  await t.test('2. Full User Onboarding, HttpOnly Cookie Exchange, Binary PNG Upload + Security Rejections, Room Chat & PM', async () => {
    const joinA = await connectAndJoin(serverInstance.baseUrl, {
      username: 'LaylaE2E',
      loginType: 'register',
      password: 'laylaPassword!99',
      deviceFingerprint: 'fp-e2e-layla-001'
    });
    laylaSocket = joinA.socket;
    openSockets.push(joinA.socket);
    assert.ok(joinA.loginData.cookieGrant, 'Expected one-time cookieGrant on registration');

    const joinB = await connectAndJoin(serverInstance.baseUrl, {
      username: 'OmarE2E',
      loginType: 'register',
      password: 'omarPassword!99',
      deviceFingerprint: 'fp-e2e-omar-001'
    });
    omarSocket = joinB.socket;
    openSockets.push(joinB.socket);

    // Exchange cookieGrant for HttpOnly session cookie
    const sessionExchange = await fetch(`${serverInstance.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: serverInstance.baseUrl
      },
      body: JSON.stringify({
        grant: joinA.loginData.cookieGrant
      })
    });
    assert.equal(sessionExchange.status, 200);
    userACookie = extractCookieHeader(sessionExchange.headers);

    const sessionVerify = await fetch(`${serverInstance.baseUrl}/api/auth/session`, {
      headers: { Cookie: userACookie }
    });
    assert.equal(sessionVerify.status, 200);
    const verifyBody = (await sessionVerify.json()) as { ok: boolean; username?: string; role?: string };
    assert.equal(verifyBody.ok, true);
    assert.equal(verifyBody.username, 'LaylaE2E');

    // Reject unauthenticated binary upload
    const pngBuffer = Buffer.from(TINY_PNG_BASE64, 'base64');
    const unauthUpload = await fetch(`${serverInstance.baseUrl}/api/upload-media-binary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'x-filename': 'unauth.png',
        'x-purpose': 'chat'
      },
      body: pngBuffer
    });
    assert.equal(unauthUpload.status, 401);

    // Reject dangerous SVG upload even when authenticated
    const svgReject = await fetch(`${serverInstance.baseUrl}/api/upload-media-binary`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: serverInstance.baseUrl,
        'Content-Type': 'image/svg+xml',
        'x-filename': 'xss.svg',
        'x-purpose': 'chat'
      },
      body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    });
    assert.equal(svgReject.status, 400);

    // Valid authenticated PNG binary upload -> local fallback file served statically
    const uploadRes = await fetch(`${serverInstance.baseUrl}/api/upload-media-binary`, {
      method: 'POST',
      headers: {
        Cookie: userACookie,
        Origin: serverInstance.baseUrl,
        'Content-Type': 'image/png',
        'x-filename': 'avatar_e2e.png',
        'x-purpose': 'chat'
      },
      body: pngBuffer
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = (await uploadRes.json()) as { success: boolean; url: string };
    assert.equal(uploadJson.success, true);
    assert.match(uploadJson.url, /^\/uploads\//);
    uploadedMediaUrl = uploadJson.url;

    const fetchedUpload = await fetch(`${serverInstance.baseUrl}${uploadedMediaUrl}`);
    assert.equal(fetchedUpload.status, 200);
    const fetchedBuf = Buffer.from(await fetchedUpload.arrayBuffer());
    uploadedFileSize = fetchedBuf.length;
    assert.ok(uploadedFileSize > 0);

    // Send room message with uploaded image + ACK
    const msgBPromise = waitForEvent<TestRoomMsg>(
      joinB.socket,
      'message',
      (m) => m.username === 'LaylaE2E' && m.mediaUrl === uploadedMediaUrl
    );
    const msgAck = await new Promise<{ ok: boolean; id?: string }>((resolve) => {
      joinA.socket.emit(
        'chatMessage',
        {
          text: 'رسالة E2E الأولى مع صورة',
          mediaUrl: uploadedMediaUrl,
          mediaType: 'image',
          clientTempId: 'e2e-temp-1'
        },
        (res: { ok: boolean; id?: string }) => resolve(res)
      );
    });
    assert.equal(msgAck.ok, true);
    assert.ok(msgAck.id);
    editedRoomMessageId = msgAck.id!;

    const receivedAtB = await msgBPromise;
    assert.equal(receivedAtB.id, editedRoomMessageId);
    assert.equal(receivedAtB.text, 'رسالة E2E الأولى مع صورة');

    // User B reacts to message
    const reactPromise = waitForEvent<{ messageId: string; reactions: Record<string, number> }>(
      joinA.socket,
      'chatMessageReactionUpdated',
      (r) => r.messageId === editedRoomMessageId
    );
    joinB.socket.emit('reactChatMessage', { messageId: editedRoomMessageId, emoji: '🔥' });
    const reactUpdate = await reactPromise;
    assert.equal(reactUpdate.reactions['🔥'], 1);

    // User A edits message
    const editPromise = waitForEvent<{ messageId: string; newText: string }>(
      joinB.socket,
      'chatMessageEdited',
      (e) => e.messageId === editedRoomMessageId
    );
    joinA.socket.emit('editChatMessage', {
      messageId: editedRoomMessageId,
      newText: 'رسالة E2E محدثة بعد التعديل'
    });
    const editEvent = await editPromise;
    assert.equal(editEvent.newText, 'رسالة E2E محدثة بعد التعديل');

    // User A sends Private Message to OmarE2E -> Omar receives + marks read -> User A gets read receipt
    const pmRecvPromise = waitForEvent<TestPmMsg>(
      joinB.socket,
      'newPrivateMessage',
      (pm) => pm.fromUsername === 'LaylaE2E' && pm.text === 'رسالة خاصة E2E'
    );
    const pmAck = await new Promise<{ ok: boolean; id?: string }>((resolve) => {
      joinA.socket.emit(
        'privateMessage',
        {
          toId: joinB.socket.id,
          toUsername: 'OmarE2E',
          text: 'رسالة خاصة E2E',
          clientTempId: 'e2e-pm-1'
        },
        (res: { ok: boolean; id?: string }) => resolve(res)
      );
    });
    assert.equal(pmAck.ok, true);
    assert.ok(pmAck.id);
    pmMessageId = pmAck.id!;
    const receivedPm = await pmRecvPromise;
    assert.equal(receivedPm.id, pmMessageId);

    const readReceiptPromise = waitForEvent<{ byUsername?: string; readAt: number }>(
      joinA.socket,
      'privateMessagesRead',
      (ev) => String(ev.byUsername || '').toLowerCase() === 'omare2e'
    );
    joinB.socket.emit('markPrivateMessagesRead', {
      partnerUsername: 'LaylaE2E',
      partnerId: joinA.socket.id
    });
    const receipt = await readReceiptPromise;
    assert.ok(typeof receipt.readAt === 'number');
  });

  await t.test('3. Admin Bootstrap, RBAC Enforcement, and Live Bot Engine E2E Workflow', async () => {
    const bootStatusRes = await fetch(`${serverInstance.baseUrl}/api/auth/admin-bootstrap-status`);
    assert.equal(bootStatusRes.status, 200);
    const bootJson = (await bootStatusRes.json()) as { ok: boolean; needsAdminSetup: boolean };
    assert.equal(bootJson.needsAdminSetup, true);

    const claimRes = await fetch(`${serverInstance.baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: serverInstance.baseUrl
      },
      body: JSON.stringify({ password: adminPassword })
    });
    assert.equal(claimRes.status, 200);
    const claimJson = (await claimRes.json()) as { ok: boolean };
    assert.equal(claimJson.ok, true);

    // Second claim attempt must fail
    const secondClaim = await fetch(`${serverInstance.baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: serverInstance.baseUrl
      },
      body: JSON.stringify({ password: 'AnotherStrongPassword123' })
    });
    assert.equal(secondClaim.status, 403);

    // Connect as admin and verify /api/admin/verify-session
    const adminConn = await connectAndJoin(serverInstance.baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPassword,
      deviceFingerprint: 'fp-e2e-admin-001'
    });
    adminSocket = adminConn.socket;
    openSockets.push(adminConn.socket);
    assert.equal(adminConn.loginData.user.role, 'hassan');

    const adminCookieExchange = await fetch(`${serverInstance.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: serverInstance.baseUrl
      },
      body: JSON.stringify({ grant: adminConn.loginData.cookieGrant })
    });
    assert.equal(adminCookieExchange.status, 200);
    const adminCookie = extractCookieHeader(adminCookieExchange.headers);

    const adminVerify = await fetch(`${serverInstance.baseUrl}/api/admin/verify-session`, {
      headers: { Cookie: adminCookie }
    });
    assert.equal(adminVerify.status, 200);
    const adminVerifyJson = (await adminVerify.json()) as { ok: boolean; authorized: boolean; role: string };
    assert.equal(adminVerifyJson.authorized, true);
    assert.equal(adminVerifyJson.role, 'hassan');

    // Non-admin member attempting bot management must be denied by botController
    assert.ok(laylaSocket, 'Expected laylaSocket to be connected');
    const deniedPromise = waitForEvent<TestBotActionResult>(
      laylaSocket,
      'botActionResult',
      (res) => res.success === false
    );
    laylaSocket.emit('getBotsAdminState');
    const deniedRes = await deniedPromise;
    assert.equal(deniedRes.success, false);

    // Admin enables delayedReply=false so bot responds immediately, creates a bot & keyword rule, and verifies live auto-reply
    const settingsResult = waitForEvent<TestBotActionResult>(adminConn.socket, 'botActionResult', (r) => r.success === true);
    adminConn.socket.emit('updateBotSettings', {
      globalEnabled: true,
      autoRepliesEnabled: true,
      delayedReplyEnabled: false,
      welcomeEnabled: false
    });
    await settingsResult;

    const createBotResultPromise = waitForEvent<TestBotActionResult>(
      adminConn.socket,
      'botActionResult',
      (r) => r.action === 'create'
    );
    adminConn.socket.emit('createBot', {
      username: 'مساعد_اختبار',
      avatarUrl: '/pwa-192x192.png',
      statusQuote: 'بوت اختبارات E2E',
      defaultRoom: 'الغرفة العامة',
      status: 'online',
      personality: 'ودود',
      enabled: true
    });
    const createdBotRes = await createBotResultPromise;
    assert.equal(createdBotRes.success, true, String(createdBotRes.message || 'createBot failed'));
    const createdBotId = createdBotRes.bot?.id as string;
    assert.ok(createdBotId, 'Expected created bot id');

    const addReplyPromise = waitForEvent<TestBotActionResult>(
      adminConn.socket,
      'botActionResult',
      (r) => r.action === 'addReply' && r.success === true
    );
    adminConn.socket.emit('addBotReply', {
      keyword: 'اختبار_البوت',
      reply: 'أهلاً {اسم العضو}، تم اختبار البوت بنجاح!'
    });
    const addedReplyRes = await addReplyPromise;
    assert.ok(addedReplyRes.item?.id);

    // Regular member triggers keyword -> live bot emits formatted reply in the room
    assert.ok(omarSocket, 'Expected omarSocket to be connected');
    const botReplyMsgPromise = waitForEvent<TestRoomMsg>(
      omarSocket,
      'message',
      (m) => m.username === 'مساعد_اختبار' && String(m.text || '').includes('تم اختبار البوت بنجاح')
    );
    omarSocket.emit('chatMessage', { text: 'مرحبا اختبار_البوت' });
    const botReplyMsg = await botReplyMsgPromise;
    assert.match(botReplyMsg.text, /OmarE2E/);

    // Clean up custom reply + delete bot
    const delReplyPromise = waitForEvent<TestBotActionResult>(
      adminConn.socket,
      'botActionResult',
      (r) => r.action === 'deleteReply' && r.success === true
    );
    adminConn.socket.emit('deleteBotReply', { id: addedReplyRes.item.id });
    await delReplyPromise;

    const delBotPromise = waitForEvent<TestBotActionResult>(
      adminConn.socket,
      'botActionResult',
      (r) => r.action === 'delete' && r.success === true
    );
    adminConn.socket.emit('deleteBot', { id: createdBotId });
    await delBotPromise;
  });

  await t.test('4. Password-Protected Room Lifecycle & Ban/Unban Moderation Enforcement', async () => {
    assert.ok(adminSocket && omarSocket, 'Expected adminSocket and omarSocket to be connected');
    const adminSock = adminSocket;
    const omarSock = omarSocket;

    // Admin creates password-protected room
    const roomCreatedPromise = waitForEvent<Array<{ id: string }>>(
      omarSock,
      'roomsUpdated',
      (rooms) => Array.isArray(rooms) && rooms.some((r) => r.id === 'غرفة_اختبار')
    );
    adminSock.emit('createRoom', {
      name: 'غرفة_اختبار',
      desc: 'غرفة اختبار E2E محمية',
      password: 'RoomPass99!',
      voiceLimit: 3
    });
    await roomCreatedPromise;

    // Verify wrong password fails and correct password passes
    const wrongPw = await new Promise<{ ok: boolean; valid?: boolean }>((resolve) => {
      omarSock.emit('verifyRoomPassword', { roomId: 'غرفة_اختبار', password: 'wrong' }, resolve);
    });
    assert.equal(wrongPw.valid, false);

    const rightPw = await new Promise<{ ok: boolean; valid?: boolean }>((resolve) => {
      omarSock.emit('verifyRoomPassword', { roomId: 'غرفة_اختبار', password: 'RoomPass99!' }, resolve);
    });
    assert.equal(rightPw.valid, true);

    // Admin bans OmarE2E -> Omar is disconnected and prevented from rejoining -> Admin unbans -> Omar rejoins
    const kickedDisconnect = new Promise<void>((resolve) => {
      omarSock.once('disconnect', () => resolve());
      setTimeout(() => resolve(), 3000);
    });
    adminSock.emit('adminAction', {
      action: 'ban',
      targetUsername: 'OmarE2E',
      reason: 'E2E ban test'
    });
    await kickedDisconnect;

    await assert.rejects(
      async () => {
        const res = await connectAndJoin(serverInstance.baseUrl, {
          username: 'OmarE2E',
          loginType: 'member',
          password: 'omarPassword!99',
          deviceFingerprint: 'fp-e2e-omar-001'
        });
        res.socket.disconnect();
      },
      /loginError/
    );

    const unbanAck = waitForEvent<string>(
      adminSock,
      'systemAlert',
      (msg) => String(msg).includes('رفع الحظر') && String(msg).includes('OmarE2E')
    );
    adminSock.emit('adminAction', { action: 'unban', targetUsername: 'OmarE2E' });
    await unbanAck;

    const rejoinAfterUnban = await connectAndJoin(serverInstance.baseUrl, {
      username: 'OmarE2E',
      loginType: 'member',
      password: 'omarPassword!99',
      deviceFingerprint: 'fp-e2e-omar-001'
    });
    openSockets.push(rejoinAfterUnban.socket);
    assert.equal(rejoinAfterUnban.loginData.user.username, 'OmarE2E');
  });

  await t.test('5. Graceful Restart Persistence & Session Revocation Across Fresh Server Respawn', async () => {
    // Disconnect all existing clients cleanly, stop server (SIGTERM flush), and spawn a brand new server on same DATA_DIR
    while (openSockets.length > 0) {
      const s = openSockets.pop();
      try {
        s?.disconnect();
      } catch {}
    }

    await serverInstance.stop();
    const combinedLogs = serverInstance.logs.join('');
    assert.match(combinedLogs, /committing all pending database writes/i);

    serverInstance = await startIsolatedServer({
      dataDir: tmpDir,
      uploadsDir,
      backupsDir,
      sessionSecret
    });

    // Existing admin bootstrap must remember persisted admin account
    const bootAfterRestart = await fetch(`${serverInstance.baseUrl}/api/auth/admin-bootstrap-status`);
    const bootJson = (await bootAfterRestart.json()) as { needsAdminSetup: boolean };
    assert.equal(bootJson.needsAdminSetup, false);

    // Uploaded binary file remains reachable after restart
    const mediaAfterRestart = await fetch(`${serverInstance.baseUrl}${uploadedMediaUrl}`);
    assert.equal(mediaAfterRestart.status, 200);
    const restartedBuf = Buffer.from(await mediaAfterRestart.arrayBuffer());
    assert.equal(restartedBuf.length, uploadedFileSize);

    // Reconnect LaylaE2E with original password and verify edited room message, reaction, and PM history persisted on disk
    const laylaReconnected = await connectAndJoin(serverInstance.baseUrl, {
      username: 'LaylaE2E',
      loginType: 'member',
      password: 'laylaPassword!99',
      deviceFingerprint: 'fp-e2e-layla-001'
    });
    openSockets.push(laylaReconnected.socket);

    const synced = await new Promise<{ messages: TestRoomMsg[] }>((resolve) => {
      laylaReconnected.socket.emit('syncRoomMessages', { roomId: 'الغرفة العامة', lastTimestamp: 1 }, resolve);
    });
    const persistedMsg = synced.messages.find((m) => m.id === editedRoomMessageId);
    assert.ok(persistedMsg, 'Expected room message to survive server restart');
    assert.equal(persistedMsg.text, 'رسالة E2E محدثة بعد التعديل');
    assert.equal(persistedMsg.mediaUrl, uploadedMediaUrl);
    assert.equal(persistedMsg.reactions?.['🔥'], 1);

    const pmHistoryPromise = waitForEvent<{ partnerUsername: string; messages: TestPmMsg[] }>(
      laylaReconnected.socket,
      'privateChatHistory',
      (p) => p.partnerUsername === 'OmarE2E'
    );
    laylaReconnected.socket.emit('getPrivateChatHistory', { partnerUsername: 'OmarE2E' });
    const pmHistory = await pmHistoryPromise;
    const persistedPm = pmHistory.messages.find((m) => m.id === pmMessageId && m.text === 'رسالة خاصة E2E');
    assert.ok(persistedPm, 'Expected private message to survive server restart');
    assert.equal(persistedPm.status, 'read');

    // Re-issue cookie for restarted session, verify active, then test /api/auth/logout revocation
    const reAuthRes = await fetch(`${serverInstance.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: serverInstance.baseUrl
      },
      body: JSON.stringify({ grant: laylaReconnected.loginData.cookieGrant })
    });
    assert.equal(reAuthRes.status, 200);
    const freshCookie = extractCookieHeader(reAuthRes.headers);

    const logoutRes = await fetch(`${serverInstance.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: freshCookie,
        Origin: serverInstance.baseUrl
      }
    });
    assert.equal(logoutRes.status, 200);

    // Reusing the revoked sessionToken or stale cookie must now fail
    const staleVerify = await fetch(`${serverInstance.baseUrl}/api/auth/session`, {
      headers: { Cookie: freshCookie }
    });
    assert.equal(staleVerify.status, 401);
  });
});
