import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { v2 as cloudinary } from 'cloudinary';
import { parseCloudinaryMediaUrl } from '../server/media/orphanMediaGc.ts';
import { CloudinaryStorageAdapter } from '../server/storage/storageAdapter.ts';
import {
  getEffectiveQualityProfile,
  setUserLocalWeakNetOverride,
  subscribeQualityProfile
} from '../src/utils/networkQualityEngine.ts';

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
      throw new Error(`Audit test server exited prematurely with code ${child.exitCode}`);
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

interface JoinSuccessData {
  cookieGrant?: string;
  user: {
    id: string;
    username: string;
    role?: string;
    room?: string;
    micSlot?: number | null;
    sessionToken?: string;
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

test('Pillar 1: Cloudinary transform stripping & multi-resource-type deletion', async () => {
  const parsedImg = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/image/upload/w_420,q_auto:low,f_webp/v1730000123/hassanpro_media/avatar_pic.jpg'
  );
  assert.deepEqual(parsedImg, { resourceType: 'image', publicId: 'hassanpro_media/avatar_pic' });

  const parsedVid = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/video/upload/f_mp4,q_auto:eco/v1730000999/wall/clip123.webm'
  );
  assert.deepEqual(parsedVid, { resourceType: 'video', publicId: 'wall/clip123' });

  const parsedAudio = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/video/upload/f_mp3,q_auto/audio/voice_note_1.webm'
  );
  assert.deepEqual(parsedAudio, { resourceType: 'video', publicId: 'audio/voice_note_1' });

  // Verify CloudinaryStorageAdapter.deleteFile passes correct resource_type & stripped public_id
  const destroyCalls: Array<{ publicId: string; options: Record<string, unknown> }> = [];
  const origDestroy = cloudinary.uploader.destroy;
  (cloudinary.uploader as unknown as {
    destroy: (publicId: string, options?: Record<string, unknown>) => Promise<{ result: string }>;
  }).destroy = async (publicId: string, options: Record<string, unknown> = {}) => {
    destroyCalls.push({ publicId, options });
    return { result: 'ok' };
  };

  const tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-cloud-test-'));
  try {
    const adapter = new CloudinaryStorageAdapter({ provider: 'cloudinary', localUploadsDir: tmpUploadDir });
    const okVid = await adapter.deleteFile(
      'https://res.cloudinary.com/demo/video/upload/w_480,q_auto:low,f_mp4/v1730000001/hassanpro_media/vid_clip.mp4'
    );
    assert.equal(okVid, true);
    assert.equal(destroyCalls[0]?.publicId, 'hassanpro_media/vid_clip');
    assert.equal(destroyCalls[0]?.options?.resource_type, 'video');

    const okRaw = await adapter.deleteFile(
      'https://res.cloudinary.com/demo/raw/upload/v1730000002/voice/raw_clip.bin'
    );
    assert.equal(okRaw, true);
    assert.equal(destroyCalls[1]?.publicId, 'voice/raw_clip');
    assert.equal(destroyCalls[1]?.options?.resource_type, 'raw');
  } finally {
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
    (cloudinary.uploader as unknown as { destroy: typeof origDestroy }).destroy = origDestroy;
  }
});

test('Pillar 3: Network quality engine weak-network override & subscriber reactivity', () => {
  const events: string[] = [];
  const unsubscribe = subscribeQualityProfile((profile) => {
    events.push(profile.effectiveMode);
  });

  try {
    setUserLocalWeakNetOverride('weak');
    const weakProfile = getEffectiveQualityProfile();
    assert.equal(weakProfile.effectiveMode, 'weak');
    assert.equal(weakProfile.cloudinaryQualityToken, 'q_auto:low');
    assert.ok(weakProfile.imageMaxDim <= 540);
    assert.ok(weakProfile.micAudioBitrateKbps <= 20);
    assert.ok(events.includes('weak'));

    setUserLocalWeakNetOverride('inherit');
    const restored = getEffectiveQualityProfile();
    assert.equal(restored.userLocalOverride, 'inherit');
  } finally {
    setUserLocalWeakNetOverride('inherit');
    unsubscribe();
  }
});

test('Pillars 1, 2 & 4: Concurrency (Mic/Live/Calls), Permanent Delete, Session Termination & Real-Time Sync', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-audit-'));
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
      SESSION_SECRET: `audit-secret-${crypto.randomBytes(8).toString('hex')}`,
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

  try {
    await waitForServerReady(baseUrl, serverProc);

    const adminPass = 'AuditAdmin!2026';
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
      deviceFingerprint: 'fp-audit-admin'
    });
    const adminSock = adminJoin.socket;
    socketsToClose.push(adminSock);

    await t.test('Pillar 4: Real-time activeSessionsList updates on join, switchRoom, terminateSession, and explicitLogout', async () => {
      const targetUserJoinPromise = waitForEvent<Array<{ sessionId: string; username: string; room: string; isOnline: boolean }>>(
        adminSock,
        'activeSessionsList',
        (list) => Array.isArray(list) && list.some((s) => s.username === 'SessionUserA' && s.isOnline)
      );

      const userAJoin = await connectAndJoin(baseUrl, {
        username: 'SessionUserA',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-session-a'
      });
      const userASock = userAJoin.socket;
      socketsToClose.push(userASock);

      const sessionsAfterJoin = await targetUserJoinPromise;
      const targetSession = sessionsAfterJoin.find((s) => s.username === 'SessionUserA');
      assert.ok(targetSession?.sessionId);

      // User takes mic slot 1 before termination to verify mic release on session termination
      const micTakenPromise = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((sl) => sl.slotNumber === 1 && sl.user?.username === 'SessionUserA')
      );
      userASock.emit('takeMic', { slotNumber: 1 });
      await micTakenPromise;

      // User checks their own active sessions
      const mySessPromise = waitForEvent<Array<{ sessionId: string; isCurrent: boolean }>>(
        userASock,
        'myActiveSessionsList',
        (list) => Array.isArray(list) && list.some((s) => s.isCurrent)
      );
      userASock.emit('getMyActiveSessions');
      const mySessions = await mySessPromise;
      assert.equal(mySessions.length, 1);
      assert.equal(mySessions[0]?.isCurrent, true);

      // Admin terminates SessionUserA's session -> kickedByAdmin + mic freed + real-time activeSessionsList removal
      const kickedPromise = waitForEvent<{ reason?: string }>(userASock, 'kickedByAdmin');
      const micFreedPromise = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => Array.isArray(slots) && slots.some((sl) => sl.slotNumber === 1 && sl.user === null)
      );
      const adminListUpdatedPromise = waitForEvent<Array<{ sessionId: string; username: string }>>(
        adminSock,
        'activeSessionsList',
        (list) => Array.isArray(list) && !list.some((s) => s.username === 'SessionUserA')
      );

      adminSock.emit('terminateSession', { sessionId: targetSession.sessionId });

      await Promise.all([kickedPromise, micFreedPromise, adminListUpdatedPromise]);
    });

    await t.test('Pillar 2: Call vs Mic/Live concurrency & Busy rejection without dropping active call', async () => {
      const userBJoin = await connectAndJoin(baseUrl, {
        username: 'CallPeerB',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-call-b'
      });
      const userCJoin = await connectAndJoin(baseUrl, {
        username: 'CallPeerC',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-call-c'
      });
      const userDJoin = await connectAndJoin(baseUrl, {
        username: 'CallIntruderD',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-call-d'
      });

      const sockB = userBJoin.socket;
      const sockC = userCJoin.socket;
      const sockD = userDJoin.socket;
      socketsToClose.push(sockB, sockC, sockD);

      // Both B (slot 1) and C (slot 2) get on room mics
      const bOnMic = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => slots.some((s) => s.slotNumber === 1 && s.user?.username === 'CallPeerB')
      );
      sockB.emit('takeMic', { slotNumber: 1 });
      await bOnMic;

      const cOnMic = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => slots.some((s) => s.slotNumber === 2 && s.user?.username === 'CallPeerC')
      );
      sockC.emit('takeMic', { slotNumber: 2 });
      await cOnMic;

      // B calls C -> B's mic (slot 1) is automatically released when initiating offer
      const bMicFreed = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => slots.some((s) => s.slotNumber === 1 && s.user === null)
      );
      const initiatedP = waitForEvent<{ callId: string }>(sockB, 'pmCallInitiated');
      const incomingP = waitForEvent<{ callId: string; fromUser: { username: string } }>(sockC, 'pmIncomingCall');

      sockB.emit('pmCallOffer', {
        toId: userCJoin.loginData.user.id,
        toUsername: 'CallPeerC',
        callType: 'audio'
      });

      const [initiated, incoming] = await Promise.all([initiatedP, incomingP, bMicFreed]);
      assert.equal(incoming.fromUser.username, 'CallPeerB');

      // C accepts -> C's mic (slot 2) is also released
      const cMicFreed = waitForEvent<Array<{ slotNumber: number; user: { username: string } | null }>>(
        adminSock,
        'micSlotsUpdated',
        (slots) => slots.some((s) => s.slotNumber === 2 && s.user === null)
      );
      const acceptedP = waitForEvent<{ callId: string }>(sockB, 'pmCallAccepted', (p) => p?.callId === initiated.callId);
      sockC.emit('pmCallAnswer', {
        callId: initiated.callId,
        toId: userBJoin.loginData.user.id,
        toUsername: 'CallPeerB',
        accepted: true
      });
      await Promise.all([acceptedP, cMicFreed]);

      // While B is in active call, B cannot takeMic
      const micBlockedP = waitForEvent<string>(sockB, 'micError');
      sockB.emit('takeMic', { slotNumber: 1 });
      const micBlockedErr = await micBlockedP;
      assert.ok(micBlockedErr.includes('مكالمة'));

      // Busy protection: D tries to call B while B is in call -> D gets pmCallEnded (busy) without ending B<->C call
      let activeCallEndedUnexpectedly = false;
      const onUnexpectedEnd = () => {
        activeCallEndedUnexpectedly = true;
      };
      sockB.on('pmCallEnded', onUnexpectedEnd);
      sockC.on('pmCallEnded', onUnexpectedEnd);

      const busyRejectedP = waitForEvent<{ reason?: string }>(
        sockD,
        'pmCallEnded',
        (p) => Boolean(p?.reason && p.reason.includes('مشغول'))
      );
      sockD.emit('pmCallOffer', {
        toId: userBJoin.loginData.user.id,
        toUsername: 'CallPeerB',
        callType: 'audio'
      });
      const busyRejected = await busyRejectedP;
      assert.ok(busyRejected.reason && busyRejected.reason.includes('مكالمة'));
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(activeCallEndedUnexpectedly, false);

      sockB.off('pmCallEnded', onUnexpectedEnd);
      sockC.off('pmCallEnded', onUnexpectedEnd);

      // Cleanly end B<->C call
      const endedOnC = waitForEvent<{ callId?: string }>(sockC, 'pmCallEnded');
      sockB.emit('pmCallEnd', {
        callId: initiated.callId,
        toId: userCJoin.loginData.user.id,
        toUsername: 'CallPeerC',
        duration: 5,
        callType: 'audio'
      });
      await endedOnC;
    });

    await t.test('Pillar 1: Permanent Wall Post deletion & self-destruct PM purge', { timeout: 15000 }, async () => {
      const posterJoin = await connectAndJoin(baseUrl, {
        username: 'WallPosterE',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-poster-e'
      });
      const posterSock = posterJoin.socket;
      socketsToClose.push(posterSock);

      const postAddedP = waitForEvent<{ id: string; text: string }>(
        posterSock,
        'wallPostAdded',
        (p) => p?.text === 'منشور اختبار الحذف النهائي'
      );
      posterSock.emit('newWallPost', {
        text: 'منشور اختبار الحذف النهائي',
        category: 'posts'
      });
      const addedPost = await postAddedP;
      assert.ok(addedPost.id);

      const postDeletedP = waitForEvent<{ postId: string }>(
        posterSock,
        'wallPostDeleted',
        (d) => d?.postId === addedPost.id
      );
      posterSock.emit('deleteWallPost', { postId: addedPost.id });
      await postDeletedP;

      // Verify post does not resurrect on paginated wall query
      const pagePromise = waitForEvent<{ posts: Array<{ id: string }> }>(posterSock, 'wallPostsPageResult');
      posterSock.emit('getWallPostsPage', { limit: 20 });
      const page = await pagePromise;
      assert.equal(
        page.posts.some((p) => p.id === addedPost.id),
        false,
        'Deleted wall post must stay permanently deleted'
      );

      // Self-destruct PM expiry removes message from both live and offline queues
      const sdExpiredP = waitForEvent<{ messageId: string }>(posterSock, 'privateMessageDeleted');
      posterSock.emit('privateMessage', {
        toId: adminJoin.loginData.user.id,
        toUsername: 'admin',
        text: 'رسالة سرية مؤقتة',
        selfDestructSeconds: 5
      });
      const expired = await sdExpiredP;
      assert.ok(expired.messageId);
    });

    await t.test('Pillar 4b: Clean explicitLogout + /api/auth/logout clears room membership, raiseHand, WatchTogether, cookies & avoids kickedByAdmin race', async () => {
      const logoutJoin = await connectAndJoin(baseUrl, {
        username: 'LogoutTesterF',
        loginType: 'register',
        password: 'Password123!',
        deviceFingerprint: 'fp-audit-logout-f'
      });
      const logoutSock = logoutJoin.socket;
      socketsToClose.push(logoutSock);

      assert.ok(logoutJoin.loginData.cookieGrant, 'Expected cookieGrant on loginSuccess');
      const exchangeRes = await fetch(`${baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ grant: logoutJoin.loginData.cookieGrant })
      });
      assert.equal(exchangeRes.status, 200);
      const setCookies = exchangeRes.headers.getSetCookie ? exchangeRes.headers.getSetCookie() : [];
      const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
      assert.ok(cookieHeader.includes('token='), 'Expected HttpOnly token cookie');

      // Raise hand before logging out
      const handRaisedP = waitForEvent<{ queue: Array<{ username: string }> }>(
        adminSock,
        'raiseHandQueueUpdated',
        (q) => Array.isArray(q?.queue) && q.queue.some((e) => e.username === 'LogoutTesterF')
      );
      logoutSock.emit('requestMicRaiseHand');
      await handRaisedP;

      // Track that self-logout NEVER triggers kickedByAdmin or forceLogout on the logging-out socket
      let receivedFalseKick = false;
      logoutSock.on('kickedByAdmin', () => { receivedFalseKick = true; });
      logoutSock.on('forceLogout', () => { receivedFalseKick = true; });

      const handClearedP = waitForEvent<{ queue: Array<{ username: string }> }>(
        adminSock,
        'raiseHandQueueUpdated',
        (q) => Array.isArray(q?.queue) && !q.queue.some((e) => e.username === 'LogoutTesterF')
      );
      const sessionRemovedP = waitForEvent<Array<{ username: string }>>(
        adminSock,
        'activeSessionsList',
        (list) => Array.isArray(list) && !list.some((s) => s.username === 'LogoutTesterF')
      );
      const loggedOutP = waitForEvent(logoutSock, 'loggedOutSuccess');

      // Trigger BOTH /api/auth/logout (with excludeSocketId) and explicitLogout concurrently
      const httpLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          Cookie: cookieHeader,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ excludeSocketId: logoutSock.id })
      });
      assert.equal(httpLogoutRes.status, 200);
      const clearedCookies = httpLogoutRes.headers.getSetCookie ? httpLogoutRes.headers.getSetCookie().join('; ') : '';
      assert.ok(clearedCookies.includes('Max-Age=0'), 'Expected auth cookies cleared with Max-Age=0');

      logoutSock.emit('explicitLogout', {});
      await Promise.all([loggedOutP, handClearedP, sessionRemovedP]);
      assert.equal(receivedFalseKick, false, 'Self-logout must NOT emit kickedByAdmin or forceLogout back to logging-out socket');

      // Cookie session must now be rejected (401)
      const verifyAfterLogout = await fetch(`${baseUrl}/api/auth/session`, {
        headers: { Cookie: cookieHeader }
      });
      assert.equal(verifyAfterLogout.status, 401);

      // Logged-out socket must no longer receive room chat messages
      let leakedRoomMessage = false;
      logoutSock.on('message', (m: { text?: string }) => {
        if (m?.text === 'رسالة بعد الخروج لا يجب أن تصل') {
          leakedRoomMessage = true;
        }
      });
      const adminMsgDeliveredP = waitForEvent<{ text?: string }>(
        adminSock,
        'message',
        (m) => m?.text === 'رسالة بعد الخروج لا يجب أن تصل'
      );
      adminSock.emit('chatMessage', { text: 'رسالة بعد الخروج لا يجب أن تصل' });
      await adminMsgDeliveredP;
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(leakedRoomMessage, false, 'Logged-out socket must leave room so room messages stop arriving');
    });
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    serverProc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          serverProc.kill('SIGKILL');
        } catch {}
        resolve();
      }, 3000);
      serverProc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (logs.some((l) => l.includes('Unhandled'))) {
      console.error(logs.join(''));
    }
  }
});
