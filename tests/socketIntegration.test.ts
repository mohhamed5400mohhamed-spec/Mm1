import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { screenMediaSafety, validateSafeExternalMediaUrl } from '../botAi.ts';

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

interface TestUserPayload {
  id: string;
  username: string;
  statusQuote?: string;
  uiScalePercent?: number;
  nameColor?: string;
  textColor?: string;
  fontWeight?: string;
  nameGradient?: string;
  sessionToken?: string;
}

interface LoginSuccessPayload {
  user: TestUserPayload;
  cookieGrant?: string;
}

interface AckResultPayload {
  ok?: boolean;
  error?: string;
  slotNumber?: number;
}

interface ChatMessagePayload {
  id?: string;
  username?: string;
  text?: string;
}

interface PrivateCallOfferPayload {
  callId: string;
  fromUser: { id?: string; username: string };
  callType?: string;
  responderUsername?: string;
}

interface WatchTogetherPayload {
  videoId: string;
  hostUsername?: string;
  isPlaying?: boolean;
}

interface RoomSummaryPayload {
  id: string;
  name: string;
  desc?: string;
  password?: string;
  isPasswordProtected?: boolean;
  voiceLimit?: number;
  micMaxDurationSeconds?: number;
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

async function connectAndJoin(
  baseUrl: string,
  payload: {
    username: string;
    loginType: 'visitor' | 'register' | 'member';
    password?: string;
    deviceFingerprint: string;
    room?: string;
  }
): Promise<{ socket: Socket; loginData: LoginSuccessPayload }> {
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
    waitForEvent<LoginSuccessPayload>(socket, 'loginSuccess'),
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

test('SSRF protection blocks localhost, private ranges, cloud metadata, and unsafe schemes', async () => {
  const blockedUrls = [
    'http://127.0.0.1:8080/internal.png',
    'http://localhost:3000/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/secret.png',
    'http://172.16.4.12/image.png',
    'http://192.168.1.10/cam.jpg',
    'http://[::1]/loopback.png',
    'http://[::ffff:127.0.0.1]/mapped.png',
    'http://metadata.google.internal/computeMetadata/v1/',
    'https://user:pass@example.com/pic.png',
    'file:///etc/passwd',
    'javascript:alert(1)'
  ];

  for (const url of blockedUrls) {
    const guard = await validateSafeExternalMediaUrl(url);
    assert.equal(guard.allowed, false, `Expected validateSafeExternalMediaUrl to reject ${url}`);
    assert.equal(guard.blocked, true, `Expected blocked=true for ${url}`);

    const screen = await screenMediaSafety(url, 'integration-test');
    assert.equal(screen.safe, false, `Expected screenMediaSafety to reject ${url}`);
  }

  const publicAllowed = await validateSafeExternalMediaUrl('https://cdn.example.com/avatar.webp', {
    lookupFn: async () => [{ address: '93.184.216.34', family: 4 }]
  });
  assert.equal(publicAllowed.allowed, true);

  const dnsRebindBlocked = await validateSafeExternalMediaUrl('https://rebind.example.com/pic.png', {
    lookupFn: async () => [{ address: '127.0.0.1', family: 4 }]
  });
  assert.equal(dnsRebindBlocked.allowed, false);
  assert.equal(dnsRebindBlocked.blocked, true);
});

test('Live server HTTP, Socket.IO room chat, and private call signaling + PCM relay', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-int-'));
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
      SESSION_SECRET: `int-secret-${crypto.randomBytes(8).toString('hex')}`,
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

  const cleanup = async () => {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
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
        }, 4000);
        forceTimer.unref?.();
        serverProc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  after(cleanup);

  try {
    await waitForServerReady(baseUrl, serverProc);
  } catch (err) {
    throw new Error(`${(err as Error).message}\nServer logs:\n${logs.join('')}`, { cause: err });
  }

  await t.test('HTTP /health, /api/stats, and /api/initial-appearance respond cleanly with hardened security headers', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('x-xss-protection'), null);
    const csp = healthRes.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.equal(fs.existsSync(path.join(tmpDir, 'session_signing_secret.json')), false);

    const healthJson = (await healthRes.json()) as { status: string; activeRooms: number };
    assert.equal(healthJson.status, 'healthy');
    assert.ok(healthJson.activeRooms >= 1);

    const statsRes = await fetch(`${baseUrl}/api/stats`);
    assert.equal(statsRes.status, 200);

    const appearRes = await fetch(`${baseUrl}/api/initial-appearance`);
    assert.equal(appearRes.status, 200);
  });

  await t.test('Authenticated room chat broadcast and private call signaling/audio relay + spoof guard', async () => {
    const callerRes = await connectAndJoin(baseUrl, {
      username: 'CallerAlpha',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-caller-alpha-001'
    });
    const calleeRes = await connectAndJoin(baseUrl, {
      username: 'CalleeBeta',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-callee-beta-002'
    });
    const intruderRes = await connectAndJoin(baseUrl, {
      username: 'IntruderGamma',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-intruder-gamma-003'
    });

    const caller = callerRes.socket;
    const callee = calleeRes.socket;
    const intruder = intruderRes.socket;
    socketsToClose.push(caller, callee, intruder);

    // 1. Room message broadcast check
    const uniqueText = `اختبار اتصال مباشر ${Date.now()}`;
    const msgPromise = waitForEvent<ChatMessagePayload>(
      callee,
      'message',
      (m) => Boolean(m && m.text === uniqueText && m.username === 'CallerAlpha')
    );
    const ackPromise = new Promise<AckResultPayload>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timed out waiting for chatMessage ack')), 8000);
      t.unref?.();
      caller.emit('chatMessage', { text: uniqueText, clientTempId: `tmp-${Date.now()}` }, (res: AckResultPayload) => {
        clearTimeout(t);
        resolve(res);
      });
    });
    const [ack, deliveredRoomMsg] = await Promise.all([ackPromise, msgPromise]);
    assert.equal(ack?.ok, true);
    assert.equal(deliveredRoomMsg.text, uniqueText);

    // 2. Private Call Offer -> Incoming -> Accept
    const initiatedPromise = waitForEvent<PrivateCallOfferPayload>(caller, 'pmCallInitiated');
    const incomingPromise = waitForEvent<PrivateCallOfferPayload>(callee, 'pmIncomingCall');

    caller.emit('pmCallOffer', {
      toId: calleeRes.loginData.user.id,
      toUsername: 'CalleeBeta',
      callType: 'audio'
    });

    const [initiated, incoming] = await Promise.all([initiatedPromise, incomingPromise]);
    assert.ok(initiated.callId);
    assert.equal(incoming.callId, initiated.callId);
    assert.equal(incoming.fromUser.username, 'CallerAlpha');
    assert.equal(incoming.callType, 'audio');

    const acceptedPromise = waitForEvent<PrivateCallOfferPayload>(
      caller,
      'pmCallAccepted',
      (p) => p?.callId === initiated.callId
    );
    callee.emit('pmCallAnswer', {
      callId: initiated.callId,
      toId: callerRes.loginData.user.id,
      toUsername: 'CallerAlpha',
      accepted: true
    });
    const accepted = await acceptedPromise;
    assert.equal(accepted.responderUsername, 'CalleeBeta');

    // 3. WebRTC Signal & PCM Audio Chunk Relay + Third-Party Spoof Rejection
    let spoofReceived = false;
    const spoofListener = () => {
      spoofReceived = true;
    };
    caller.on('pmCallSignal', spoofListener);
    caller.on('pmCallAudioChunk', spoofListener);
    caller.on('pmCallEnded', spoofListener);
    callee.on('pmCallSignal', spoofListener);
    callee.on('pmCallAudioChunk', spoofListener);
    callee.on('pmCallEnded', spoofListener);

    intruder.emit('pmCallSignal', { data: { callId: initiated.callId, type: 'spoof' } });
    intruder.emit('pmCallAudioChunk', { callId: initiated.callId, sampleRate: 16000, pcmBase64: 'AAAA' });
    intruder.emit('pmCallEnd', { callId: initiated.callId, callType: 'audio' });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(spoofReceived, false, 'Third-party socket must not inject signals, audio, or end an active call');

    caller.off('pmCallSignal', spoofListener);
    caller.off('pmCallAudioChunk', spoofListener);
    caller.off('pmCallEnded', spoofListener);
    callee.off('pmCallSignal', spoofListener);
    callee.off('pmCallAudioChunk', spoofListener);
    callee.off('pmCallEnded', spoofListener);

    const signalPromise = waitForEvent<{ fromUsername?: string; data?: { callId?: string; type?: string } }>(
      callee,
      'pmCallSignal',
      (p) => p?.data?.callId === initiated.callId && p?.data?.type === 'offer'
    );
    caller.emit('pmCallSignal', {
      data: { callId: initiated.callId, type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' }
    });
    const relayedSignal = await signalPromise;
    assert.equal(relayedSignal.fromUsername, 'CallerAlpha');

    const audioPromise = waitForEvent<{ fromUsername?: string; sampleRate?: number; callId?: string; pcmBase64?: string }>(
      caller,
      'pmCallAudioChunk',
      (p) => p?.callId === initiated.callId && p?.pcmBase64 === 'AQIDBA=='
    );
    callee.emit('pmCallAudioChunk', {
      callId: initiated.callId,
      sampleRate: 16000,
      pcmBase64: 'AQIDBA=='
    });
    const relayedAudio = await audioPromise;
    assert.equal(relayedAudio.fromUsername, 'CalleeBeta');
    assert.equal(relayedAudio.sampleRate, 16000);

    // 4. End call cleanly and verify single deduped private call log emitted
    let callerCallLogCount = 0;
    const callLogListener = (pm: { isCallNotification?: boolean }) => {
      if (pm?.isCallNotification) callerCallLogCount += 1;
    };
    caller.on('newPrivateMessage', callLogListener);

    const callerEndedPromise = waitForEvent<{ callId?: string }>(caller, 'pmCallEnded', (p) => p?.callId === initiated.callId);
    const calleeEndedPromise = waitForEvent<{ callId?: string }>(callee, 'pmCallEnded', (p) => p?.callId === initiated.callId);
    const callLogPromise = waitForEvent<{ isCallNotification?: boolean; text?: string }>(
      caller,
      'newPrivateMessage',
      (pm) => Boolean(pm?.isCallNotification)
    );

    caller.emit('pmCallEnd', { callId: initiated.callId, callType: 'audio' });
    // Second duplicate pmCallEnd must NOT create a duplicate call log
    caller.emit('pmCallEnd', { callId: initiated.callId, callType: 'audio' });

    const [callerEnded, calleeEnded, callLog] = await Promise.all([
      callerEndedPromise,
      calleeEndedPromise,
      callLogPromise
    ]);
    await new Promise((r) => setTimeout(r, 150));
    caller.off('newPrivateMessage', callLogListener);

    assert.equal(callerEnded.callId, initiated.callId);
    assert.equal(calleeEnded.callId, initiated.callId);
    assert.equal(callLog.isCallNotification, true);
    assert.match(String(callLog.text || ''), /انتهت مكالمة صوتية خاصة/);
    assert.equal(callerCallLogCount, 1);
  });

  await t.test('Personal uiScalePercent is private, clamped (1-100), and persists across devices without global broadcast', async () => {
    const memberA = await connectAndJoin(baseUrl, {
      username: 'ScaleMemberA',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-device-phone-a'
    });
    const observerB = await connectAndJoin(baseUrl, {
      username: 'ScaleObserverB',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-device-observer-b'
    });

    const sockA = memberA.socket;
    const sockB = observerB.socket;
    socketsToClose.push(sockA, sockB);

    let globalAppearanceBroadcastsToB = 0;
    const onGlobalForB = () => {
      globalAppearanceBroadcastsToB += 1;
    };
    sockB.on('globalAppearanceUpdated', onGlobalForB);

    // Out-of-bounds scale (150) should clamp to 100 and stay silent + strictly personal
    const clampedHighAck = waitForEvent<{ uiScalePercent?: number; silent?: boolean }>(
      sockA,
      'preferencesSaved',
      (d) => d?.uiScalePercent === 100
    );
    sockA.emit('updateUserPreferences', { uiScalePercent: 150, silent: true });
    const ackHigh = await clampedHighAck;
    assert.equal(ackHigh.uiScalePercent, 100);
    assert.equal(ackHigh.silent, true);

    // Out-of-bounds low scale (-5) clamps to 1
    const clampedLowAck = waitForEvent<{ uiScalePercent?: number }>(sockA, 'preferencesSaved', (d) => d?.uiScalePercent === 1);
    sockA.emit('updateUserPreferences', { uiScalePercent: -5, silent: true });
    const ackLow = await clampedLowAck;
    assert.equal(ackLow.uiScalePercent, 1);

    // Set final chosen personal scale (82%) + personal colors + fontWeight + nameGradient
    let silentAlertsOnA = 0;
    const onAlertA = () => {
      silentAlertsOnA += 1;
    };
    sockA.on('systemAlert', onAlertA);

    sockA.emit('updateUserStyle', { nameColor: '#22c55e', textColor: '#38bdf8', silent: true });
    const chosenAck = waitForEvent<{ uiScalePercent?: number; fontWeight?: string }>(
      sockA,
      'preferencesSaved',
      (d) => d?.uiScalePercent === 82
    );
    sockA.emit('updateUserPreferences', {
      uiScalePercent: 82,
      nameColor: '#22c55e',
      textColor: '#38bdf8',
      fontWeight: 'bold',
      nameGradient: 'from-emerald-400 to-cyan-300',
      silent: true
    });
    const ackChosen = await chosenAck;
    assert.equal(ackChosen.uiScalePercent, 82);
    assert.equal(ackChosen.fontWeight, 'bold');

    await new Promise((r) => setTimeout(r, 150));
    sockA.off('systemAlert', onAlertA);
    assert.equal(silentAlertsOnA, 0, 'Silent style/preference saves must not trigger systemAlert toast spam');
    assert.equal(
      globalAppearanceBroadcastsToB,
      0,
      'Personal uiScalePercent changes must NEVER emit globalAppearanceUpdated to other users'
    );
    sockB.off('globalAppearanceUpdated', onGlobalForB);

    assert.ok(memberA.loginData.cookieGrant);
    assert.equal(memberA.loginData.user.sessionToken, undefined, 'sessionToken must stay stripped from socket payload');
    sockA.disconnect();
    await new Promise((r) => setTimeout(r, 100));

    // Device #2 login via password (different deviceFingerprint)
    const device2Login = await connectAndJoin(baseUrl, {
      username: 'ScaleMemberA',
      loginType: 'member',
      password: 'Password123!',
      deviceFingerprint: 'fp-device-laptop-a2'
    });
    socketsToClose.push(device2Login.socket);
    assert.equal(device2Login.loginData.user.uiScalePercent, 82);
    assert.equal(device2Login.loginData.user.nameColor, '#22c55e');
    assert.equal(device2Login.loginData.user.textColor, '#38bdf8');
    assert.equal(device2Login.loginData.user.fontWeight, 'bold');
    assert.equal(device2Login.loginData.user.nameGradient, 'from-emerald-400 to-cyan-300');
    assert.notEqual(observerB.loginData.user.uiScalePercent, 82);

    // Exchange 1-time cookieGrant via POST /api/auth/session and verify restoreSession syncs all personal prefs
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ grant: device2Login.loginData.cookieGrant })
    });
    assert.equal(sessionRes.status, 200);
    const setCookieHeader = sessionRes.headers.get('set-cookie') || '';
    const cookiePair = setCookieHeader.split(';')[0];
    assert.ok(cookiePair.includes('='));

    const restoredSock = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000,
      extraHeaders: { cookie: cookiePair }
    });
    socketsToClose.push(restoredSock);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('restore socket connect timeout')), 8000);
      timer.unref?.();
      restoredSock.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      restoredSock.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const restoredPromise = waitForEvent<{ user: TestUserPayload }>(restoredSock, 'sessionRestored');
    restoredSock.emit('restoreSession', {
      username: 'ScaleMemberA',
      room: 'الغرفة العامة',
      deviceFingerprint: 'fp-device-tablet-a3'
    });
    const restoredPayload = await restoredPromise;
    assert.equal(restoredPayload.user.uiScalePercent, 82);
    assert.equal(restoredPayload.user.nameColor, '#22c55e');
    assert.equal(restoredPayload.user.textColor, '#38bdf8');
    assert.equal(restoredPayload.user.fontWeight, 'bold');
    assert.equal(restoredPayload.user.nameGradient, 'from-emerald-400 to-cyan-300');

    // Verify workspace attachment path is never publicly served
    const blockedAttachmentRes = await fetch(`${baseUrl}/assets/aistudio/ai_studio_code__7__028dc21c.txt`);
    assert.equal(blockedAttachmentRes.status, 404);

    // Verify cross-origin auth mutations are rejected
    const evilClaimRes = await fetch(`${baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example'
      },
      body: JSON.stringify({ password: 'ValidPass123!' })
    });
    assert.equal(evilClaimRes.status, 403);

    const evilRecoverRes = await fetch(`${baseUrl}/api/auth/recover-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example'
      },
      body: JSON.stringify({ username: 'ScaleMemberA', answer: 'test', newPassword: 'ValidPass123!' })
    });
    assert.equal(evilRecoverRes.status, 403);

    // Verify /api/upload-signature rejects dangerous extensions like .svg and mismatched media extensions
    const svgSigRes = await fetch(`${baseUrl}/api/upload-signature`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Cookie: cookiePair
      },
      body: JSON.stringify({ filename: 'avatar.svg', mediaType: 'image', purpose: 'avatar' })
    });
    assert.equal(svgSigRes.status, 400);

    const mismatchSigRes = await fetch(`${baseUrl}/api/upload-signature`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Cookie: cookiePair
      },
      body: JSON.stringify({ filename: 'clip.mp4', mediaType: 'image', purpose: 'chat' })
    });
    assert.equal(mismatchSigRes.status, 400);

    // Verify profileUpdated and roomJoined never leak sessionToken
    const profileUpdatedPromise = waitForEvent<{ user?: TestUserPayload }>(restoredSock, 'profileUpdated');
    restoredSock.emit('updateProfile', { statusQuote: 'bio verification', silent: true });
    const profileUpdatedPayload = await profileUpdatedPromise;
    assert.equal(profileUpdatedPayload?.user?.sessionToken, undefined, 'profileUpdated must strip sessionToken');

    const roomJoinedPromise = waitForEvent<{ user?: TestUserPayload }>(restoredSock, 'roomJoined');
    restoredSock.emit('joinRoom', {
      username: 'ScaleMemberA',
      room: 'الغرفة العامة',
      loginType: 'member',
      password: 'Password123!',
      deviceFingerprint: 'fp-device-tablet-a3'
    });
    const roomJoinedPayload = await roomJoinedPromise;
    assert.equal(roomJoinedPayload?.user?.sessionToken, undefined, 'roomJoined must strip sessionToken');
  });

  await t.test('adminAction globalBroadcast and kick custom reason work end-to-end', async () => {
    const adminPass = 'HassanAdmin!999';
    const claimRes = await fetch(`${baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ password: adminPass })
    });
    assert.equal(claimRes.status, 200);

    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPass,
      deviceFingerprint: 'fp-admin-test-01'
    });
    const listenerJoin = await connectAndJoin(baseUrl, {
      username: 'BroadcastListener',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-listener-test-02'
    });
    const kickTargetJoin = await connectAndJoin(baseUrl, {
      username: 'KickTargetUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-kick-target-03'
    });

    const adminSock = adminJoin.socket;
    const listenerSock = listenerJoin.socket;
    const targetSock = kickTargetJoin.socket;
    socketsToClose.push(adminSock, listenerSock, targetSock);

    // Non-admin cannot trigger criticalGlobalBroadcast via adminAction
    let unauthorizedBroadcastCount = 0;
    const onUnauthorizedCheck = () => {
      unauthorizedBroadcastCount += 1;
    };
    listenerSock.on('criticalGlobalBroadcast', onUnauthorizedCheck);
    const nonAdminDeniedAlert = waitForEvent<string>(listenerSock, 'systemAlert');
    listenerSock.emit('adminAction', {
      action: 'globalBroadcast',
      value: { title: 'مزور', text: 'غير مصرح' }
    });
    await nonAdminDeniedAlert;
    await new Promise((r) => setTimeout(r, 100));
    listenerSock.off('criticalGlobalBroadcast', onUnauthorizedCheck);
    assert.equal(unauthorizedBroadcastCount, 0);

    // Admin globalBroadcast via adminAction delivers criticalGlobalBroadcast with custom title & text
    const broadcastPromise = waitForEvent<{ title?: string; text?: string; sender?: string }>(
      listenerSock,
      'criticalGlobalBroadcast',
      (p) => p?.title === 'تنبيه إداري' && p?.text === 'بث اختباري موحد'
    );
    adminSock.emit('adminAction', {
      action: 'globalBroadcast',
      value: { title: 'تنبيه إداري', text: 'بث اختباري موحد' }
    });
    const broadcastPayload = await broadcastPromise;
    assert.equal(broadcastPayload.sender, 'admin');
  });

  await t.test('Watch Together enforces permission, single-host lock, admin pull, hierarchy, and leave cleanup', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-wt-admin-01'
    });
    const hostJoin = await connectAndJoin(baseUrl, {
      username: 'WatchHostUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-wt-host-02'
    });
    const viewerJoin = await connectAndJoin(baseUrl, {
      username: 'WatchViewerUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-wt-viewer-03'
    });
    const modJoin = await connectAndJoin(baseUrl, {
      username: 'WatchSuperMod',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-wt-mod-04'
    });

    const adminSock = adminJoin.socket;
    const hostSock = hostJoin.socket;
    const viewerSock = viewerJoin.socket;
    const modSock = modJoin.socket;
    socketsToClose.push(adminSock, hostSock, viewerSock, modSock);

    // Promote WatchSuperMod to super role
    const modRoleUpdated = waitForEvent<{ role?: string }>(modSock, 'userRoleUpdated', (p) => p?.role === 'super');
    adminSock.emit('adminAction', {
      action: 'updateRole',
      targetUsername: 'WatchSuperMod',
      value: 'super'
    });
    await modRoleUpdated;

    // 1. Default member without canWatchTogether is blocked from starting Watch Together
    const deniedStart = waitForEvent<string>(hostSock, 'systemAlert', (m) => m.includes('صلاحية'));
    hostSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'مقطع تجريبي',
      isPlaying: true,
      positionSeconds: 0
    });
    await deniedStart;

    // 2. Grant canWatchTogether to member role dynamically via updateRolePermissions
    const permUpdatePromise = waitForEvent<{ member?: { canWatchTogether?: boolean } }>(
      hostSock,
      'rolePermissionsUpdated',
      (p) => Boolean(p?.member?.canWatchTogether)
    );
    adminSock.emit('updateRolePermissions', {
      role: 'member',
      permissions: { canWatchTogether: true }
    });
    await permUpdatePromise;

    // 3. Host starts Watch Together; viewer & mod receive watchTogetherUpdated with hostUsername = WatchHostUser
    const viewerStartEvent = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'dQw4w9WgXcQ' && st?.hostUsername === 'WatchHostUser'
    );
    hostSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'مقطع تجريبي',
      isPlaying: true,
      positionSeconds: 0
    });
    const startedState = await viewerStartEvent;
    assert.equal(startedState.isPlaying, true);
    assert.equal(startedState.hostUsername, 'WatchHostUser');

    // 4. Another user (even super or admin) cannot hijack or pause host's active broadcast via syncWatchTogether
    const hijackDenied = waitForEvent<string>(modSock, 'systemAlert', (m) => m.includes('WatchHostUser'));
    modSock.emit('syncWatchTogether', {
      videoId: '9bZkp7q19f0',
      title: 'اختطاف',
      isPlaying: true,
      positionSeconds: 0
    });
    await hijackDenied;

    const viewerPauseDenied = waitForEvent<string>(viewerSock, 'systemAlert', (m) => m.includes('WatchHostUser'));
    viewerSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'مقطع تجريبي',
      isPlaying: false,
      positionSeconds: 5
    });
    await viewerPauseDenied;

    // 5. Host can pause and close their own broadcast
    const hostPausedEvent = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'dQw4w9WgXcQ' && st?.isPlaying === false
    );
    hostSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'مقطع تجريبي',
      isPlaying: false,
      positionSeconds: 12
    });
    await hostPausedEvent;

    const hostClosedEvent = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === ''
    );
    hostSock.emit('syncWatchTogether', {
      videoId: '',
      title: '',
      isPlaying: false,
      positionSeconds: 0
    });
    await hostClosedEvent;

    // 6. Host starts again, then WatchSuperMod (with canPullWatchTogether) pulls the broadcast
    const restartedEvent = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'dQw4w9WgXcQ' && st?.hostUsername === 'WatchHostUser'
    );
    hostSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'مقطع جديد',
      isPlaying: true,
      positionSeconds: 0
    });
    await restartedEvent;

    const pulledRoomReset = waitForEvent<WatchTogetherPayload>(viewerSock, 'watchTogetherUpdated', (st) => st?.videoId === '');
    const pulledHostAlert = waitForEvent<string>(hostSock, 'systemAlert', (m) => m.includes('سحب'));
    const pulledNoticeMsg = waitForEvent<ChatMessagePayload>(
      viewerSock,
      'message',
      (m) => typeof m?.text === 'string' && m.text.includes('سحب وإنهاء بث المشاهدة الجماعية')
    );
    modSock.emit('pullWatchTogether');
    await Promise.all([pulledRoomReset, pulledHostAlert, pulledNoticeMsg]);

    // Pulled host hits temporary cooldown
    const cooldownAlert = waitForEvent<string>(hostSock, 'systemAlert', (m) => m.includes('ثانية'));
    hostSock.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'محاولة سريعة',
      isPlaying: true,
      positionSeconds: 0
    });
    await cooldownAlert;

    // 7. Hierarchy check: super mod cannot pull broadcast started by higher-rank admin
    const adminStarted = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === '9bZkp7q19f0' && st?.hostUsername === 'admin'
    );
    adminSock.emit('syncWatchTogether', {
      videoId: '9bZkp7q19f0',
      title: 'بث الإدارة',
      isPlaying: true,
      positionSeconds: 0
    });
    await adminStarted;

    const hierarchyDenied = waitForEvent<string>(modSock, 'systemAlert', (m) => m.includes('مساوية أو أعلى'));
    modSock.emit('pullWatchTogether');
    await hierarchyDenied;

    // 8. When host leaves the room, Watch Together broadcast stops automatically
    const adminLeftRoomReset = waitForEvent<WatchTogetherPayload>(viewerSock, 'watchTogetherUpdated', (st) => st?.videoId === '');
    adminSock.emit('leaveRoom', { room: 'الغرفة العامة' });
    await adminLeftRoomReset;
  });

  await t.test('Explicit room password removal works across updateRoomDetails, editRoom, and setRoomPassword without accidental wipes', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-roompass-admin-01'
    });
    const memberJoin = await connectAndJoin(baseUrl, {
      username: 'RoomPassMember',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-roompass-member-02'
    });

    const adminSock = adminJoin.socket;
    const memberSock = memberJoin.socket;
    socketsToClose.push(adminSock, memberSock);

    const targetRoomId = 'السعودية';

    // 1. Unauthorized regular member cannot lock/unlock room via updateRoomDetails
    const memberDeniedUpdate = waitForEvent<string>(memberSock, 'systemAlert', (m) => m.includes('صلاحية'));
    memberSock.emit('updateRoomDetails', { roomId: targetRoomId, isPasswordProtected: false, password: '' });
    await memberDeniedUpdate;

    // 2. Admin sets room password via updateRoomDetails (InRoomSettingsModal / RoomsDrawerPanel path)
    const lockedViaUpdateDetails = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === true)
    );
    adminSock.emit('updateRoomDetails', {
      roomId: targetRoomId,
      isPasswordProtected: true,
      password: 'SecretRoomPass1'
    });
    const roomsAfterLock = await lockedViaUpdateDetails;
    const lockedRoomPublic = roomsAfterLock.find((r) => r.id === targetRoomId);
    assert.equal(lockedRoomPublic?.isPasswordProtected, true);
    assert.equal(lockedRoomPublic?.password, undefined, 'Room password must never leak in roomsUpdated');

    // Member cannot enter locked room without password
    const wrongPassAck = await new Promise<AckResultPayload>((resolve) => {
      memberSock.emit('switchRoom', { room: targetRoomId, roomPassword: '' }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(wrongPassAck?.ok, false);

    // Editing another detail via updateRoomDetails without password must preserve the existing password
    adminSock.emit('updateRoomDetails', {
      roomId: targetRoomId,
      desc: 'وصف محدث مع بقاء الحماية'
    });
    const descUpdatedRooms = await waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.desc === 'وصف محدث مع بقاء الحماية')
    );
    assert.equal(descUpdatedRooms.find((r) => r.id === targetRoomId)?.isPasswordProtected, true);

    // Explicit removal via updateRoomDetails unlocks room and lets member enter without password
    const unlockedViaDetails = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === false)
    );
    adminSock.emit('updateRoomDetails', {
      roomId: targetRoomId,
      isPasswordProtected: false,
      password: ''
    });
    await unlockedViaDetails;

    const enterAfterDetailsUnlock = await new Promise<AckResultPayload>((resolve) => {
      memberSock.emit('switchRoom', { room: targetRoomId }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(enterAfterDetailsUnlock?.ok, true);

    // Move member back so we can re-test entry after editRoom and setRoomPassword removals
    const backHome = await new Promise<AckResultPayload>((resolve) => {
      memberSock.emit('switchRoom', { room: 'الغرفة العامة' }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(backHome?.ok, true);

    // 3. Admin locks room via adminAction editRoom, then explicitly removes password via adminAction editRoom
    const lockedViaEditRoom = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === true)
    );
    adminSock.emit('adminAction', {
      action: 'editRoom',
      value: { roomId: targetRoomId, password: 'EditPass2' }
    });
    await lockedViaEditRoom;

    const unlockedViaEditRoom = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === false)
    );
    adminSock.emit('adminAction', {
      action: 'editRoom',
      value: { roomId: targetRoomId, isPasswordProtected: false, password: '' }
    });
    await unlockedViaEditRoom;

    // 4. Admin moves into targetRoomId, locks via setRoomPassword, then removes via setRoomPassword('')
    const adminSwitched = await new Promise<AckResultPayload>((resolve) => {
      adminSock.emit('switchRoom', { room: targetRoomId }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(adminSwitched?.ok, true);

    const lockedViaQuickMgr = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === true)
    );
    adminSock.emit('adminAction', { action: 'setRoomPassword', value: 'QuickPass3' });
    await lockedViaQuickMgr;

    const unlockedViaQuickMgr = waitForEvent<RoomSummaryPayload[]>(
      memberSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === targetRoomId && r.isPasswordProtected === false)
    );
    adminSock.emit('adminAction', { action: 'setRoomPassword', value: '' });
    await unlockedViaQuickMgr;

    const memberReenterAfterQuickUnlock = await new Promise<AckResultPayload>((resolve) => {
      memberSock.emit('switchRoom', { room: targetRoomId }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(memberReenterAfterQuickUnlock?.ok, true);
  });

  await t.test('Bot controller grants admin state access to elevated custom role with level >= admin', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-bot-admin-01'
    });
    const candidateJoin = await connectAndJoin(baseUrl, {
      username: 'BotRoleTestUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-bot-candidate-02'
    });
    const adminSock = adminJoin.socket;
    const candidateSock = candidateJoin.socket;
    socketsToClose.push(adminSock, candidateSock);

    // 1. Regular member must be rejected by botController
    const deniedPromise = waitForEvent<{ success: boolean; message?: string }>(
      candidateSock,
      'botActionResult',
      (res) => res?.success === false
    );
    candidateSock.emit('getBotsAdminState');
    const denied = await deniedPromise;
    assert.equal(denied.success, false);

    // 2. Supreme admin creates a custom role with level >= admin (120 >= 100)
    const rolesUpdated = waitForEvent<Array<{ id: string; level: number }>>(
      adminSock,
      'rolesConfigUpdated',
      (roles) => Array.isArray(roles) && roles.some((r) => r.id === 'botdirector' && r.level >= 100)
    );
    adminSock.emit('saveRole', {
      role: {
        id: 'botdirector',
        name: 'مدير بوتات مخصص',
        level: 120,
        badgeColor: 'bg-amber-600 text-white'
      }
    });
    await rolesUpdated;

    // 3. Promote candidate user to the custom elevated role
    const roleChangedPromise = waitForEvent<{ role: string }>(
      candidateSock,
      'userRoleUpdated',
      (payload) => payload?.role === 'botdirector'
    );
    adminSock.emit('adminAction', {
      action: 'updateRole',
      targetUsername: 'BotRoleTestUser',
      value: 'botdirector'
    });
    await roleChangedPromise;

    // 4. Elevated custom role must now be authorized by botController
    const allowedStatePromise = waitForEvent<{ settings?: Record<string, unknown>; bots?: Array<Record<string, unknown>> }>(
      candidateSock,
      'botsAdminStateUpdated',
      (state) => Boolean(state && typeof state === 'object' && Array.isArray(state.bots))
    );
    candidateSock.emit('getBotsAdminState');
    const allowedState = await allowedStatePromise;
    assert.ok(Array.isArray(allowedState.bots));
    assert.ok(allowedState.settings);
  });

  await t.test('Unified room creation and cross-room updateRoomDetails persist identity and live settings', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-unified-room-admin'
    });
    const observerJoin = await connectAndJoin(baseUrl, {
      username: 'UnifiedRoomWatcher',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-unified-room-watcher'
    });
    const adminSock = adminJoin.socket;
    const watcherSock = observerJoin.socket;
    socketsToClose.push(adminSock, watcherSock);

    const createdRoomName = `مجلس موحد ${Date.now().toString().slice(-4)}`;
    const roomCreatedPromise = waitForEvent<RoomSummaryPayload[]>(
      adminSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === createdRoomName)
    );
    adminSock.emit('createRoom', {
      name: createdRoomName,
      desc: 'غرفة موحدة للاختبار',
      password: 'InitPass99',
      voiceLimit: 3,
      micMaxDurationSeconds: 180
    });
    const roomsAfterCreate = await roomCreatedPromise;
    const createdRoom = roomsAfterCreate.find((r) => r.id === createdRoomName);
    assert.ok(createdRoom);
    assert.equal(createdRoom.voiceLimit, 3);
    assert.equal(createdRoom.micMaxDurationSeconds, 180);
    assert.equal(createdRoom.isPasswordProtected, true);

    // Move watcher into the new room so they observe live roomSettingsUpdated + pinnedTopic
    const watcherEntered = await new Promise<AckResultPayload>((resolve) => {
      watcherSock.emit('switchRoom', { room: createdRoomName, roomPassword: 'InitPass99' }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(watcherEntered?.ok, true);

    // Admin (still in another room) updates combined identity + live settings via updateRoomDetails without clearing password
    const adminSettingsEcho = waitForEvent<{
      room: string;
      settings: {
        pinnedTopic?: string;
        isChatLocked?: boolean;
        isVoiceLocked?: boolean;
        slowModeSeconds?: number;
        showDeletedNotice?: boolean;
        welcomeEnabled?: boolean;
        welcomeMessage?: string;
      };
    }>(
      adminSock,
      'roomSettingsUpdated',
      (payload) => payload?.room === createdRoomName && payload?.settings?.pinnedTopic === 'إعلان موحد'
    );
    const watcherTopicUpdate = waitForEvent<string>(
      watcherSock,
      'pinnedTopic',
      (topic) => topic === 'إعلان موحد'
    );
    const roomsUpdatedAfterEdit = waitForEvent<RoomSummaryPayload[]>(
      watcherSock,
      'roomsUpdated',
      (rooms) => rooms.some((r) => r.id === createdRoomName && r.voiceLimit === 2 && r.micMaxDurationSeconds === 300)
    );

    adminSock.emit('updateRoomDetails', {
      roomId: createdRoomName,
      name: `Room | ${createdRoomName}`,
      desc: 'وصف محدث بالكامل',
      voiceLimit: 2,
      micMaxDurationSeconds: 300,
      pinnedTopic: 'إعلان موحد',
      isChatLocked: true,
      isVoiceLocked: true,
      slowModeSeconds: 10,
      showDeletedNotice: true,
      welcomeEnabled: false,
      welcomeMessage: 'أهلاً بالجميع'
    });

    const [echoPayload, receivedTopic, roomsAfterEdit] = await Promise.all([
      adminSettingsEcho,
      watcherTopicUpdate,
      roomsUpdatedAfterEdit
    ]);
    assert.equal(receivedTopic, 'إعلان موحد');
    assert.equal(echoPayload.settings.isChatLocked, true);
    assert.equal(echoPayload.settings.isVoiceLocked, true);
    assert.equal(echoPayload.settings.slowModeSeconds, 10);
    assert.equal(echoPayload.settings.showDeletedNotice, true);
    assert.equal(echoPayload.settings.welcomeEnabled, false);
    assert.equal(echoPayload.settings.welcomeMessage, 'أهلاً بالجميع');

    const editedRoom = roomsAfterEdit.find((r) => r.id === createdRoomName);
    assert.equal(editedRoom?.isPasswordProtected, true, 'Existing room password should remain intact when not explicitly cleared');
    assert.equal(editedRoom?.desc, 'وصف محدث بالكامل');
  });

  await t.test('Mic lifecycle: climb mic, speak & chat, drop mic, and re-climb mic with co-speaker & listener', async () => {
    const spkAJoin = await connectAndJoin(baseUrl, {
      username: 'MicSpeakerA',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-mic-speaker-a'
    });
    const spkBJoin = await connectAndJoin(baseUrl, {
      username: 'MicSpeakerB',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-mic-speaker-b'
    });
    const listenerCJoin = await connectAndJoin(baseUrl, {
      username: 'MicListenerC',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-mic-listener-c'
    });

    const sockA = spkAJoin.socket;
    const sockB = spkBJoin.socket;
    const sockC = listenerCJoin.socket;
    socketsToClose.push(sockA, sockB, sockC);

    // 1. Speaker B climbs onto mic slot 2 first
    const takeBRes = await new Promise<AckResultPayload>((resolve) => {
      sockB.emit('takeMic', { slotNumber: 2 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeBRes?.ok, true);

    // 2. Speaker A climbs onto mic slot 1 for the 1st time
    const voiceRoomUsersPromise1 = waitForEvent<Array<{ id: string; username: string; isVoice?: boolean }>>(
      sockA,
      'voiceRoomUsers'
    );
    const joinedVoiceBPromise1 = waitForEvent<{ id: string; username: string }>(
      sockB,
      'userJoinedVoice',
      (u) => u?.username === 'MicSpeakerA'
    );
    const joinedVoiceCPromise1 = waitForEvent<{ id: string; username: string }>(
      sockC,
      'userJoinedVoice',
      (u) => u?.username === 'MicSpeakerA'
    );
    const takeARes1 = await new Promise<AckResultPayload>((resolve) => {
      sockA.emit('takeMic', { slotNumber: 1 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeARes1?.ok, true);

    const [roomUsers1, ,] = await Promise.all([
      voiceRoomUsersPromise1,
      joinedVoiceBPromise1,
      joinedVoiceCPromise1
    ]);
    assert.ok(roomUsers1.some((u) => u.username === 'MicSpeakerB' && u.isVoice === true));
    assert.ok(roomUsers1.some((u) => u.username === 'MicListenerC' && u.isVoice === false));

    // 3. Speaker A talks, exchanges WebRTC signals with B & C, and sends chat message while on mic
    const speakStateB1 = waitForEvent<{ userId: string; isSpeaking: boolean }>(
      sockB,
      'userVoiceStateChanged',
      (st) => st?.userId === sockA.id && st?.isSpeaking === true
    );
    sockA.emit('voiceStateUpdate', { isMuted: false, isSpeaking: true });
    await speakStateB1;

    const sigToB1 = waitForEvent<{ senderId: string; signal: { type?: string; sdp?: string } }>(
      sockB,
      'voiceSignal',
      (p) => p?.senderId === sockA.id && p?.signal?.type === 'offer'
    );
    sockA.emit('voiceSignal', { targetId: sockB.id, signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 FP-A-1\r\n' } });
    const receivedSigB1 = await sigToB1;
    assert.equal(receivedSigB1.signal.type, 'offer');

    const chatMsgC1 = waitForEvent<ChatMessagePayload>(
      sockC,
      'message',
      (m) => m?.username === 'MicSpeakerA' && m?.text === 'أهلاً بالجميع من المايك الأول'
    );
    sockA.emit('chatMessage', { text: 'أهلاً بالجميع من المايك الأول', clientTempId: `tmp-mic1-${Date.now()}` });
    await chatMsgC1;

    // 4. Speaker A drops the mic cleanly (dropMic + leaveVoice)
    const leftVoiceBPromise = waitForEvent<{ userId: string; username: string }>(
      sockB,
      'userLeftVoice',
      (p) => p?.username === 'MicSpeakerA'
    );
    const leftVoiceCPromise = waitForEvent<{ userId: string; username: string }>(
      sockC,
      'userLeftVoice',
      (p) => p?.username === 'MicSpeakerA'
    );
    const slotsAfterDropPromise = waitForEvent<Array<{ slotNumber: number; user: { username?: string } | null }>>(
      sockA,
      'micSlotsUpdated',
      (slots) =>
        slots.some((s) => s.slotNumber === 1 && s.user === null) &&
        slots.some((s) => s.slotNumber === 2 && s.user?.username === 'MicSpeakerB')
    );

    sockA.emit('dropMic');
    sockA.emit('leaveVoice');
    await Promise.all([leftVoiceBPromise, leftVoiceCPromise, slotsAfterDropPromise]);

    // Stale voiceStateUpdate after drop must NOT resurrect speaking state
    let leakedSpeaking = false;
    const leakListener = (st: { userId?: string; isSpeaking?: boolean }) => {
      if (st?.userId === sockA.id && st?.isSpeaking) leakedSpeaking = true;
    };
    sockB.on('userVoiceStateChanged', leakListener);
    sockA.emit('voiceStateUpdate', { isMuted: false, isSpeaking: true });
    await new Promise((r) => setTimeout(r, 120));
    sockB.off('userVoiceStateChanged', leakListener);
    assert.equal(leakedSpeaking, false, 'Stale voiceStateUpdate after dropMic must be ignored');

    // Chat continues cleanly while off mic
    const chatOffMic = waitForEvent<ChatMessagePayload>(
      sockB,
      'message',
      (m) => m?.username === 'MicSpeakerA' && m?.text === 'نزلت من المايك وأدردش بالكتابة'
    );
    sockA.emit('chatMessage', { text: 'نزلت من المايك وأدردش بالكتابة', clientTempId: `tmp-mic-off-${Date.now()}` });
    await chatOffMic;

    // 5. Speaker A climbs back onto mic a SECOND time (slot 3) with B still on mic and C listening
    const voiceRoomUsersPromise2 = waitForEvent<Array<{ id: string; username: string; isVoice?: boolean }>>(
      sockA,
      'voiceRoomUsers'
    );
    const joinedVoiceBPromise2 = waitForEvent<{ id: string; username: string }>(
      sockB,
      'userJoinedVoice',
      (u) => u?.username === 'MicSpeakerA'
    );
    const slotsAfterReclimbPromise = waitForEvent<Array<{ slotNumber: number; user: { username?: string } | null }>>(
      sockC,
      'micSlotsUpdated',
      (slots) =>
        slots.some((s) => s.slotNumber === 3 && s.user?.username === 'MicSpeakerA') &&
        slots.some((s) => s.slotNumber === 2 && s.user?.username === 'MicSpeakerB')
    );

    const takeARes2 = await new Promise<AckResultPayload>((resolve) => {
      sockA.emit('takeMic', { slotNumber: 3 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeARes2?.ok, true);

    const [roomUsers2] = await Promise.all([
      voiceRoomUsersPromise2,
      joinedVoiceBPromise2,
      slotsAfterReclimbPromise
    ]);
    assert.ok(roomUsers2.some((u) => u.username === 'MicSpeakerB' && u.isVoice === true));
    assert.ok(roomUsers2.some((u) => u.username === 'MicListenerC' && u.isVoice === false));

    // 6. On 2nd climb: speaking state, WebRTC signaling relay, and chat still work cleanly
    const speakStateB2 = waitForEvent<{ userId: string; isSpeaking: boolean }>(
      sockB,
      'userVoiceStateChanged',
      (st) => st?.userId === sockA.id && st?.isSpeaking === true
    );
    sockA.emit('voiceStateUpdate', { isMuted: false, isSpeaking: true });
    await speakStateB2;

    const sigToB2 = waitForEvent<{ senderId: string; signal: { type?: string; sdp?: string } }>(
      sockB,
      'voiceSignal',
      (p) => p?.senderId === sockA.id && p?.signal?.type === 'offer'
    );
    sockA.emit('voiceSignal', { targetId: sockB.id, signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 FP-A-2\r\n' } });
    const receivedSigB2 = await sigToB2;
    assert.ok(receivedSigB2.signal.sdp?.includes('FP-A-2'));

    // Standalone leaveVoice (without dropMic) also cleans up slot cleanly
    const leftViaLeaveVoice = waitForEvent<{ userId: string; username: string }>(
      sockB,
      'userLeftVoice',
      (p) => p?.username === 'MicSpeakerA'
    );
    const emptySlot3AfterLeave = waitForEvent<Array<{ slotNumber: number; user: { username?: string } | null }>>(
      sockB,
      'micSlotsUpdated',
      (slots) => slots.some((s) => s.slotNumber === 3 && s.user === null)
    );
    sockA.emit('leaveVoice');
    await Promise.all([leftViaLeaveVoice, emptySlot3AfterLeave]);

    // Clean up Speaker B
    sockB.emit('dropMic');
  });

  await t.test('Raise-hand cleanup on takeMic, Mic<->Live Broadcast cycles, and Watch Together rapid stop/re-start work end-to-end', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-cycles-admin-01'
    });
    const hostJoin = await connectAndJoin(baseUrl, {
      username: 'CycleHostUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-cycles-host-02'
    });
    const viewerJoin = await connectAndJoin(baseUrl, {
      username: 'CycleViewerUser',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-cycles-viewer-03'
    });

    const adminSock = adminJoin.socket;
    const hostSock = hostJoin.socket;
    const viewerSock = viewerJoin.socket;
    socketsToClose.push(adminSock, hostSock, viewerSock);

    // Enable live broadcast + watch together permissions for member role
    const permsReady = waitForEvent<{ member?: { canStartLive?: boolean; canWatchTogether?: boolean } }>(
      hostSock,
      'rolePermissionsUpdated',
      (p) => Boolean(p?.member?.canStartLive && p?.member?.canWatchTogether)
    );
    adminSock.emit('updateRolePermissions', {
      role: 'member',
      permissions: { canStartLive: true, canWatchTogether: true }
    });
    await permsReady;

    // 1. Raise Hand queue adds CycleHostUser, then taking mic removes them automatically
    const queueAdded = waitForEvent<{ room: string; queue: Array<{ username: string }> }>(
      viewerSock,
      'raiseHandQueueUpdated',
      (p) => Array.isArray(p?.queue) && p.queue.some((q) => q.username === 'CycleHostUser')
    );
    hostSock.emit('requestMicRaiseHand');
    await queueAdded;

    const queueClearedOnTakeMic = waitForEvent<{ room: string; queue: Array<{ username: string }> }>(
      viewerSock,
      'raiseHandQueueUpdated',
      (p) => Array.isArray(p?.queue) && !p.queue.some((q) => q.username === 'CycleHostUser')
    );
    const takeMicAck1 = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('takeMic', { slotNumber: 1 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeMicAck1?.ok, true);
    await queueClearedOnTakeMic;

    // 2. Starting Live Broadcast while on mic auto-releases mic cleanly
    const micReleasedOnLive = waitForEvent<{ username: string }>(
      viewerSock,
      'userLeftVoice',
      (u) => u?.username === 'CycleHostUser'
    );
    const liveStarted1 = waitForEvent<{ broadcasterUsername?: string; title?: string }>(
      viewerSock,
      'liveBroadcastStarted',
      (b) => b?.broadcasterUsername === 'CycleHostUser'
    );
    const startLiveRes1 = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('startLiveBroadcast', { room: 'الغرفة العامة', title: 'لايف أول' }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(startLiveRes1?.ok, true);
    await Promise.all([micReleasedOnLive, liveStarted1]);

    // While broadcasting live, trying to climb mic is rejected cleanly without colliding
    const micBlockedDuringLive = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('takeMic', { slotNumber: 2 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(micBlockedDuringLive?.ok, false);

    // 3. Viewer joins Live #1, receives WebRTC signal + frame + viewer count update, then leaves
    const hostSawViewer = waitForEvent<{ viewerId: string }>(
      hostSock,
      'liveViewerJoined',
      (v) => v?.viewerId === viewerSock.id
    );
    const viewerCount1 = waitForEvent<{ count: number }>(
      viewerSock,
      'liveViewerCountUpdated',
      (c) => c?.count === 1
    );
    viewerSock.emit('joinLiveViewer', { room: 'الغرفة العامة' });
    await Promise.all([hostSawViewer, viewerCount1]);

    const signalDelivered = waitForEvent<{ senderId: string; signal: { type?: string } }>(
      viewerSock,
      'liveSignal',
      (p) => p?.senderId === hostSock.id && p?.signal?.type === 'offer'
    );
    hostSock.emit('liveSignal', { targetId: viewerSock.id, signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 LIVE-1\r\n' } });
    await signalDelivered;

    const demandReady = waitForEvent<{ needed: boolean; count: number }>(
      hostSock,
      'liveVideoFallbackDemand',
      (p) => p?.needed === true && p?.count >= 1
    );
    viewerSock.emit('requestLiveVideoFallback', { room: 'الغرفة العامة' });
    await demandReady;

    const frameDelivered = waitForEvent<{ frameData: string }>(
      viewerSock,
      'liveVideoFrame',
      (f) => f?.frameData === 'data:image/webp;base64,FRAME1'
    );
    hostSock.emit('liveVideoFrame', { room: 'الغرفة العامة', frameData: 'data:image/webp;base64,FRAME1' });
    await frameDelivered;

    // 4. Broadcaster ends Live #1 -> then starts Live #2 -> viewer joins again -> admin ends Live #2 -> host re-climbs mic
    const liveEnded1 = waitForEvent<{ broadcasterUsername: string }>(
      viewerSock,
      'liveBroadcastEnded',
      (e) => e?.broadcasterUsername === 'CycleHostUser'
    );
    hostSock.emit('endLiveBroadcast', { room: 'الغرفة العامة' });
    await liveEnded1;

    const liveStarted2 = waitForEvent<{ broadcasterUsername?: string; title?: string }>(
      viewerSock,
      'liveBroadcastStarted',
      (b) => b?.broadcasterUsername === 'CycleHostUser' && b?.title === 'لايف ثاني'
    );
    const startLiveRes2 = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('startLiveBroadcast', { room: 'الغرفة العامة', title: 'لايف ثاني' }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(startLiveRes2?.ok, true);
    await liveStarted2;

    const hostSawViewer2 = waitForEvent<{ viewerId: string }>(
      hostSock,
      'liveViewerJoined',
      (v) => v?.viewerId === viewerSock.id
    );
    viewerSock.emit('joinLiveViewer', { room: 'الغرفة العامة' });
    await hostSawViewer2;

    // Moderator/admin ends Live #2 remotely; broadcaster receives liveBroadcastEnded and can climb mic again
    const hostEndedByAdmin = waitForEvent<{ broadcasterUsername: string }>(
      hostSock,
      'liveBroadcastEnded',
      (e) => e?.broadcasterUsername === 'CycleHostUser'
    );
    adminSock.emit('endLiveBroadcast', { room: 'الغرفة العامة' });
    await hostEndedByAdmin;

    const takeMicAfterLive = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('takeMic', { slotNumber: 4 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeMicAfterLive?.ok, true);
    hostSock.emit('dropMic');

    // 5. Watch Together rapid start (triggers async oEmbed) followed immediately by stop (videoId: '') must stay stopped!
    const stoppedAck = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === ''
    );
    hostSock.emit('syncWatchTogether', {
      videoId: 'M7lc1UVf-VE',
      title: 'مشاهدة جماعية',
      isPlaying: true,
      positionSeconds: 0
    });
    hostSock.emit('syncWatchTogether', {
      videoId: '',
      title: '',
      isPlaying: false,
      positionSeconds: 0
    });
    await stoppedAck;
    // Wait past oEmbed 1200ms timeout to confirm cancelled start never resurrects
    let resurrected = false;
    const checkResurrect = (st: WatchTogetherPayload) => {
      if (st?.videoId === 'M7lc1UVf-VE') resurrected = true;
    };
    viewerSock.on('watchTogetherUpdated', checkResurrect);
    await new Promise((r) => setTimeout(r, 1350));
    viewerSock.off('watchTogetherUpdated', checkResurrect);
    assert.equal(resurrected, false, 'Stopped Watch Together must not resurrect after async oEmbed finishes');

    // Restarting Watch Together #2 works cleanly afterward
    const started2 = waitForEvent<WatchTogetherPayload>(
      viewerSock,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'aqz-KE-bpKQ' && st?.hostUsername === 'CycleHostUser'
    );
    hostSock.emit('syncWatchTogether', {
      videoId: 'aqz-KE-bpKQ',
      title: 'بث مشاهدة ثاني',
      isPlaying: true,
      positionSeconds: 0
    });
    await started2;
    hostSock.emit('syncWatchTogether', { videoId: '', title: '', isPlaying: false, positionSeconds: 0 });
  });

  await t.test('targeted voiceDataChunk routes ONLY to fallback requester and stops on cancelVoiceFallback', async () => {
    const speakerJoin = await connectAndJoin(baseUrl, {
      username: 'TargetedSpeaker',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-tgt-spk-01',
      room: 'الغرفة العامة'
    });
    const webrtcListenerJoin = await connectAndJoin(baseUrl, {
      username: 'WebRtcListener',
      loginType: 'visitor',
      deviceFingerprint: 'fp-tgt-lis-02',
      room: 'الغرفة العامة'
    });
    const fallbackListenerJoin = await connectAndJoin(baseUrl, {
      username: 'FallbackListener',
      loginType: 'visitor',
      deviceFingerprint: 'fp-tgt-lis-03',
      room: 'الغرفة العامة'
    });
    const speakerSock = speakerJoin.socket;
    const webrtcSock = webrtcListenerJoin.socket;
    const fallbackSock = fallbackListenerJoin.socket;
    socketsToClose.push(speakerSock, webrtcSock, fallbackSock);

    const takeAck = await new Promise<AckResultPayload>((resolve) => {
      speakerSock.emit('takeMic', { slotNumber: 2 }, (res: AckResultPayload) => resolve(res));
    });
    assert.equal(takeAck?.ok, true);

    const enablePromise = waitForEvent<{ requesterId?: string }>(
      speakerSock,
      'enableVoiceFallback',
      (p) => p?.requesterId === fallbackSock.id
    );
    fallbackSock.emit('requestVoiceFallback', { speakerId: speakerSock.id });
    await enablePromise;

    let webrtcReceivedChunk = false;
    const onWebrtcChunk = () => { webrtcReceivedChunk = true; };
    webrtcSock.on('remoteVoiceChunk', onWebrtcChunk);

    const fallbackChunkPromise = waitForEvent<{ userId?: string; chunk?: string }>(
      fallbackSock,
      'remoteVoiceChunk',
      (p) => p?.userId === speakerSock.id && p?.chunk === 'PCM-CHUNK-1'
    );
    speakerSock.emit('voiceDataChunk', { chunk: 'PCM-CHUNK-1' });
    await fallbackChunkPromise;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(webrtcReceivedChunk, false, 'WebRTC-connected listener must NOT receive PCM fallback chunks');

    const disablePromise = waitForEvent(speakerSock, 'disableVoiceFallback');
    fallbackSock.emit('cancelVoiceFallback', { speakerId: speakerSock.id });
    await disablePromise;

    let fallbackReceivedAfterCancel = false;
    const onFallbackAfter = () => { fallbackReceivedAfterCancel = true; };
    fallbackSock.on('remoteVoiceChunk', onFallbackAfter);
    speakerSock.emit('voiceDataChunk', { chunk: 'PCM-CHUNK-2' });
    await new Promise((r) => setTimeout(r, 120));
    webrtcSock.off('remoteVoiceChunk', onWebrtcChunk);
    fallbackSock.off('remoteVoiceChunk', onFallbackAfter);
    assert.equal(fallbackReceivedAfterCancel, false, 'Cancelled listener must stop receiving PCM fallback chunks');

    speakerSock.emit('dropMic');
  });

  await t.test('live broadcast cancelLiveVideoFallback and cancelLiveAudioFallback stop fallback relays cleanly', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-live-cancel-adm',
      room: 'الغرفة العامة'
    });
    const viewerJoin = await connectAndJoin(baseUrl, {
      username: 'LiveWebRtcViewer',
      loginType: 'visitor',
      deviceFingerprint: 'fp-live-cancel-vw',
      room: 'الغرفة العامة'
    });
    const hostSock = adminJoin.socket;
    const viewerSock = viewerJoin.socket;
    socketsToClose.push(hostSock, viewerSock);

    const startRes = await new Promise<AckResultPayload>((resolve) => {
      hostSock.emit('startLiveBroadcast', { room: 'الغرفة العامة', title: 'بث WebRTC محسن' }, (r: AckResultPayload) => resolve(r));
    });
    assert.equal(startRes?.ok, true);

    const hostSawViewer = waitForEvent<{ viewerId: string }>(
      hostSock,
      'liveViewerJoined',
      (v) => v?.viewerId === viewerSock.id
    );
    viewerSock.emit('joinLiveViewer', { room: 'الغرفة العامة' });
    await hostSawViewer;

    const demandInitial = waitForEvent<{ needed: boolean; count: number }>(
      hostSock,
      'liveVideoFallbackDemand',
      (p) => p?.needed === true && p?.count === 1
    );
    viewerSock.emit('requestLiveVideoFallback', { room: 'الغرفة العامة' });
    await demandInitial;

    const demandCleared = waitForEvent<{ needed: boolean; count: number }>(
      hostSock,
      'liveVideoFallbackDemand',
      (p) => p?.needed === false && p?.count === 0
    );
    viewerSock.emit('cancelLiveVideoFallback', { room: 'الغرفة العامة' });
    await demandCleared;

    // Request then cancel live audio fallback
    const audioEnabled = waitForEvent<{ requesterId?: string }>(
      hostSock,
      'enableLiveAudioFallback',
      (p) => p?.requesterId === viewerSock.id
    );
    viewerSock.emit('requestLiveAudioFallback', { room: 'الغرفة العامة' });
    await audioEnabled;

    const audioDisabled = waitForEvent(hostSock, 'disableLiveAudioFallback');
    viewerSock.emit('cancelLiveAudioFallback', { room: 'الغرفة العامة' });
    await audioDisabled;

    let unexpectedFrameOrAudio = false;
    const markUnexpected = () => { unexpectedFrameOrAudio = true; };
    viewerSock.on('liveVideoFrame', markUnexpected);
    viewerSock.on('liveAudioChunk', markUnexpected);
    hostSock.emit('liveVideoFrame', { room: 'الغرفة العامة', frameData: 'data:image/webp;base64,AFTERCANCEL' });
    hostSock.emit('liveAudioChunk', { room: 'الغرفة العامة', chunk: 'AUDIO-AFTER-CANCEL' });
    await new Promise((r) => setTimeout(r, 120));
    viewerSock.off('liveVideoFrame', markUnexpected);
    viewerSock.off('liveAudioChunk', markUnexpected);
    assert.equal(unexpectedFrameOrAudio, false, 'Cancelled viewer must not receive fallback video frames or audio chunks');

    hostSock.emit('endLiveBroadcast', { room: 'الغرفة العامة' });
  });

  await t.test('rooms version hash ignores mic slot churn, presenceDelta fires on join/leave, and recentLoginsUpdated stays lobby-scoped', async () => {
    // Capture initialRoster from unauthenticated lobby socket vs room member
    const lobbySock = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    socketsToClose.push(lobbySock);
    const initialBeforeMic = waitForEvent<{ versions?: Record<string, string> }>(lobbySock, 'initialRoster');
    await initialBeforeMic.then(async (rosterBefore) => {
      assert.ok(rosterBefore.versions?.rooms, 'initialRoster must include rooms version hash');
      assert.ok(rosterBefore.versions?.roomStats, 'initialRoster must include roomStats version hash');

      const observerJoin = await connectAndJoin(baseUrl, {
        username: 'DeltaObserver',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-delta-obs-01',
        room: 'الغرفة العامة'
      });
      const observerSock = observerJoin.socket;
      socketsToClose.push(observerSock);

      let roomMemberGotRecentLogins = false;
      const onRoomRecent = () => { roomMemberGotRecentLogins = true; };
      observerSock.on('recentLoginsUpdated', onRoomRecent);

      const lobbyGotRecentLogins = waitForEvent(lobbySock, 'recentLoginsUpdated');
      const observerGotDeltaJoin = waitForEvent<{ type: string; user?: { username?: string } }>(
        observerSock,
        'presenceDelta',
        (d) => d?.type === 'join' && d?.user?.username === 'DeltaMover'
      );

      const moverJoin = await connectAndJoin(baseUrl, {
        username: 'DeltaMover',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-delta-mov-02',
        room: 'الغرفة العامة'
      });
      const moverSock = moverJoin.socket;
      socketsToClose.push(moverSock);

      await Promise.all([lobbyGotRecentLogins, observerGotDeltaJoin]);
      await new Promise((r) => setTimeout(r, 120));
      observerSock.off('recentLoginsUpdated', onRoomRecent);
      assert.equal(roomMemberGotRecentLogins, false, 'Active room members must not receive unsolicited recentLoginsUpdated');

      // Take mic and verify fresh socket still sees IDENTICAL static versions.rooms
      const micTakeRes = await new Promise<AckResultPayload>((resolve) => {
        moverSock.emit('takeMic', { slotNumber: 1 }, (res: AckResultPayload) => resolve(res));
      });
      assert.equal(micTakeRes?.ok, true);

      const probeSock = createSocketClient(baseUrl, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        timeout: 8000
      });
      socketsToClose.push(probeSock);
      const rosterDuringMic = await waitForEvent<{ versions?: Record<string, string> }>(probeSock, 'initialRoster');
      assert.equal(
        rosterDuringMic.versions?.rooms,
        rosterBefore.versions?.rooms,
        'Taking a mic must NOT invalidate cached static rooms version hash'
      );

      // Observe presenceDelta leave when mover drops mic & explicitly logs out
      const observerGotDeltaLeave = waitForEvent<{ type: string; user?: { username?: string } }>(
        observerSock,
        'presenceDelta',
        (d) => d?.type === 'leave' && d?.user?.username === 'DeltaMover'
      );
      const loggedOutPromise = waitForEvent(moverSock, 'loggedOutSuccess');
      moverSock.emit('dropMic');
      moverSock.emit('explicitLogout');
      await Promise.all([observerGotDeltaLeave, loggedOutPromise]);
      moverSock.disconnect();
    });
  });

  await t.test('roomPresenceDelta delivers incremental join/leave to room peers while initialRoster.users stays lean', async () => {
    const firstJoin = await connectAndJoin(baseUrl, {
      username: 'RoomDeltaFirst',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-room-delta-1',
      room: 'الغرفة العامة'
    });
    const firstSock = firstJoin.socket;
    socketsToClose.push(firstSock);

    // Let firstSock's own initial roomUsers snapshot settle before observing peer-triggered events
    await new Promise((r) => setTimeout(r, 120));

    // Prepare listener on existing room member: entering peer must trigger roomPresenceDelta join, NOT full roomUsers
    let unexpectedFullRoomUsers = 0;
    const onUnexpectedRoomUsers = () => {
      unexpectedFullRoomUsers += 1;
    };
    firstSock.on('roomUsers', onUnexpectedRoomUsers);

    const deltaJoinPromise = waitForEvent<{ room?: string; type: string; user?: Record<string, unknown> }>(
      firstSock,
      'roomPresenceDelta',
      (d) => d?.type === 'join' && d?.room === 'الغرفة العامة' && d?.user?.username === 'RoomDeltaSecond'
    );

    const secondJoin = await connectAndJoin(baseUrl, {
      username: 'RoomDeltaSecond',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-room-delta-2',
      room: 'الغرفة العامة'
    });
    const secondSock = secondJoin.socket;
    socketsToClose.push(secondSock);

    const joinDelta = await deltaJoinPromise;
    assert.equal(joinDelta.user?.username, 'RoomDeltaSecond');
    await new Promise((r) => setTimeout(r, 80));
    firstSock.off('roomUsers', onUnexpectedRoomUsers);
    assert.equal(unexpectedFullRoomUsers, 0, 'Existing room peer must receive roomPresenceDelta instead of redundant full roomUsers');

    // Check lean initialRoster.users projection on unauthenticated connect
    const lobbyProbe = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    socketsToClose.push(lobbyProbe);
    const leanRoster = await waitForEvent<{ users?: Array<Record<string, unknown>> }>(lobbyProbe, 'initialRoster');
    const previewSecond = (leanRoster.users || []).find((u) => u.username === 'RoomDeltaSecond');
    assert.ok(previewSecond, 'initialRoster.users should contain connected room user');
    assert.equal('engagement' in previewSecond!, false, 'initialRoster.users must omit heavy engagement objects');
    assert.equal('bio' in previewSecond!, false, 'initialRoster.users must omit heavy profile bio fields');
    assert.equal('ignoredUsers' in previewSecond!, false, 'initialRoster.users must omit ignoredUsers list');

    // Leaving room via switchRoom emits roomPresenceDelta leave to remaining room peer
    const deltaLeavePromise = waitForEvent<{ room?: string; type: string; user?: Record<string, unknown> }>(
      firstSock,
      'roomPresenceDelta',
      (d) => d?.type === 'leave' && d?.room === 'الغرفة العامة' && d?.user?.username === 'RoomDeltaSecond'
    );
    secondSock.emit('switchRoom', { room: 'السعودية' });
    const leaveDelta = await deltaLeavePromise;
    assert.equal(leaveDelta.user?.username, 'RoomDeltaSecond');
  });

  await t.test('registration statusQuote is sanitized/clamped and updateProfile enforces currentPassword for password updates', async () => {
    const sock = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    socketsToClose.push(sock);
    await new Promise<void>((resolve, reject) => {
      const tmo = setTimeout(() => reject(new Error('Socket connect timeout')), 8000);
      sock.once('connect', () => {
        clearTimeout(tmo);
        resolve();
      });
      sock.once('connect_error', (err) => {
        clearTimeout(tmo);
        reject(err);
      });
    });

    const loginPromise = Promise.race([
      waitForEvent<LoginSuccessPayload>(sock, 'loginSuccess'),
      waitForEvent<string>(sock, 'loginError').then((errMsg) => {
        throw new Error(`loginError for SecVerifyUser01: ${errMsg}`);
      })
    ]);
    const longDirtyQuote = '  Bio\u0000\u0007Quote ' + 'A'.repeat(220);
    sock.emit('joinRoom', {
      username: 'SecVerifyUser01',
      loginType: 'register',
      password: 'OldPassword!123',
      deviceFingerprint: 'fp-sec-verify-01',
      room: 'الغرفة العامة',
      statusQuote: longDirtyQuote
    });
    const loginPayload = await loginPromise;
    const savedQuote = loginPayload.user?.statusQuote || '';
    assert.equal(savedQuote.includes('\u0000') || savedQuote.includes('\u0007'), false, 'statusQuote must strip control characters on registration');
    assert.ok(savedQuote.startsWith('BioQuote '), 'statusQuote must trim and preserve clean text');
    assert.ok(savedQuote.length <= 150, `statusQuote length (${savedQuote.length}) must be clamped to <= 150`);

    // Attempt password change WITHOUT currentPassword -> must be rejected
    const rejectMissingCurr = await new Promise<{ ok?: boolean; error?: string }>((resolve) => {
      sock.emit('updateProfile', { password: 'NewPassword!456', silent: true }, (res: { ok?: boolean; error?: string }) => resolve(res));
    });
    assert.equal(rejectMissingCurr?.ok, false);

    // Attempt password change WITH wrong currentPassword -> must be rejected
    const rejectWrongCurr = await new Promise<{ ok?: boolean; error?: string }>((resolve) => {
      sock.emit(
        'updateProfile',
        { currentPassword: 'WrongPassword!', password: 'NewPassword!456', silent: true },
        (res: { ok?: boolean; error?: string }) => resolve(res)
      );
    });
    assert.equal(rejectWrongCurr?.ok, false);

    // Attempt password change WITH valid currentPassword -> must succeed and rotate token
    const refreshedPromise = waitForEvent<{ cookieGrant?: string }>(sock, 'sessionTokenRefreshed');
    const acceptValidCurr = await new Promise<{ ok?: boolean; error?: string }>((resolve) => {
      sock.emit(
        'updateProfile',
        { currentPassword: 'OldPassword!123', password: 'NewPassword!456', silent: true },
        (res: { ok?: boolean; error?: string }) => resolve(res)
      );
    });
    assert.equal(acceptValidCurr?.ok, true);
    const refreshed = await refreshedPromise;
    assert.ok(typeof refreshed?.cookieGrant === 'string' && refreshed.cookieGrant.length > 0);
  });

  await t.test('adminAction kick custom reason works end-to-end', async () => {
    const adminJoin = await connectAndJoin(baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: 'HassanAdmin!999',
      deviceFingerprint: 'fp-kick-admin-01'
    });
    const kickTargetJoin = await connectAndJoin(baseUrl, {
      username: 'KickTargetUser',
      loginType: 'member',
      password: 'Password123!',
      deviceFingerprint: 'fp-kick-target-03'
    });
    const adminSock = adminJoin.socket;
    const targetSock = kickTargetJoin.socket;
    socketsToClose.push(adminSock, targetSock);

    const kickedPromise = waitForEvent<{ reason?: string; by?: string }>(targetSock, 'kickedByAdmin');
    adminSock.emit('adminAction', {
      targetUsername: 'KickTargetUser',
      action: 'kick',
      reason: 'سبب طرد مخصص للاختبار'
    });
    const kickedPayload = await kickedPromise;
    assert.equal(kickedPayload.reason, 'سبب طرد مخصص للاختبار');
    assert.equal(kickedPayload.by, 'admin');
  });
});

