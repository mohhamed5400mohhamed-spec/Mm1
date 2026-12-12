import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';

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
      // booting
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

test('Default Ephemeral Instant Mode: clean rooms & instant PM, wall stays persistent, and Admin toggles switch modes live', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-ephemeral-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const backupsDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  // Seed legacy history files on disk to verify default ephemeral mode ignores & cleans them
  fs.writeFileSync(
    path.join(tmpDir, 'chat_history.json'),
    JSON.stringify([
      {
        id: 'legacy-room-1',
        username: 'old_user',
        text: 'Legacy archived room msg',
        room: 'الغرفة العامة',
        timestamp: Date.now() - 60_000
      }
    ])
  );
  fs.writeFileSync(
    path.join(tmpDir, 'private_chat_history.json'),
    JSON.stringify({
      'alice_inst:::bob_inst': [
        {
          id: 'legacy-pm-1',
          fromUsername: 'alice_inst',
          toUsername: 'bob_inst',
          text: 'Legacy archived PM',
          timestamp: Date.now() - 60_000
        }
      ]
    })
  );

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
      SESSION_SECRET: `eph-secret-${crypto.randomBytes(8).toString('hex')}`,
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

  let adminSocket: Socket;
  let aliceSocket: Socket;
  let bobSocket: Socket;

  await t.test('1. Fresh boot defaults to ephemeralRoomsMode=true and ephemeralPrivateMode=true, and joinRoom starts clean', async () => {
    const adminPwd = `EphAdmin!${crypto.randomBytes(4).toString('hex')}`;
    const setupRes = await fetch(`${baseUrl}/api/auth/claim-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ password: adminPwd })
    });
    assert.equal(setupRes.status, 200);

    aliceSocket = await openClient();
    const rosterPromise = waitForEvent<{
      messageRetentionLimits?: { ephemeralRoomsMode?: boolean; ephemeralPrivateMode?: boolean };
    }>(aliceSocket, 'initialRoster');
    const metaPromise = waitForEvent<{ room: string; hasMore: boolean }>(aliceSocket, 'roomHistoryMeta');
    const historyPromise = waitForEvent<unknown[]>(aliceSocket, 'chatHistory');
    const loginPromise = waitForEvent(aliceSocket, 'loginSuccess');

    aliceSocket.emit('joinRoom', {
      username: 'alice_inst',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-eph-alice-1'
    });

    const [roster, meta, history] = await Promise.all([rosterPromise, metaPromise, historyPromise, loginPromise]);
    assert.equal(roster.messageRetentionLimits?.ephemeralRoomsMode, true);
    assert.equal(roster.messageRetentionLimits?.ephemeralPrivateMode, true);
    assert.equal(meta.hasMore, false);
    assert.equal(Array.isArray(history) && history.length, 0, 'Expected clean room join with 0 historical messages');

    // Also authenticate admin socket for later toggle test
    adminSocket = await openClient();
    const adminLoginPromise = waitForEvent(adminSocket, 'loginSuccess');
    adminSocket.emit('joinRoom', {
      username: 'admin',
      room: 'الغرفة العامة',
      loginType: 'member',
      password: adminPwd,
      deviceFingerprint: 'fp-eph-admin-1'
    });
    await adminLoginPromise;
  });

  await t.test('2. Live room messages deliver immediately, yet a newcomer & room switcher receive empty chatHistory and empty pagination', async () => {
    const liveMsgPromise = waitForEvent<{ id: string; text: string }>(
      adminSocket,
      'message',
      (m) => m.text === 'رسالة لحظية فقط'
    );
    const ack = await new Promise<{ ok: boolean; id?: string }>((resolve) => {
      aliceSocket.emit('chatMessage', { text: 'رسالة لحظية فقط', clientTempId: 'tmp-eph-room-1' }, resolve);
    });
    assert.equal(ack.ok, true);
    const liveMsg = await liveMsgPromise;
    assert.equal(liveMsg.text, 'رسالة لحظية فقط');

    // Bob joins late -> clean room entry, must NOT receive Alice's earlier message
    bobSocket = await openClient();
    const bobMetaP = waitForEvent<{ room: string; hasMore: boolean }>(bobSocket, 'roomHistoryMeta');
    const bobHistP = waitForEvent<unknown[]>(bobSocket, 'chatHistory');
    const bobLoginP = waitForEvent(bobSocket, 'loginSuccess');
    bobSocket.emit('joinRoom', {
      username: 'bob_inst',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'Password123!',
      deviceFingerprint: 'fp-eph-bob-1'
    });
    const [bobMeta, bobHist] = await Promise.all([bobMetaP, bobHistP, bobLoginP]);
    assert.equal(bobMeta.hasMore, false);
    assert.equal(bobHist.length, 0, 'Newcomer should NOT see earlier messages in ephemeral rooms mode');

    // Pagination request returns empty in ephemeral mode
    const pageRes = await new Promise<{ ok: boolean; messages: unknown[]; hasMore: boolean }>((resolve) => {
      bobSocket.emit('getRoomHistoryPage', { roomId: 'الغرفة العامة' }, resolve);
    });
    assert.equal(pageRes.ok, true);
    assert.equal(pageRes.messages.length, 0);
    assert.equal(pageRes.hasMore, false);

    // Live ephemeral room message must NOT be persisted to chat_history.json
    const diskChatHistory = JSON.parse(fs.readFileSync(path.join(tmpDir, 'chat_history.json'), 'utf8')) as Array<{ text?: string }>;
    assert.equal(
      diskChatHistory.some((m) => m?.text === 'رسالة لحظية فقط'),
      false,
      'Live ephemeral room message should NOT be saved to disk'
    );
  });

  await t.test('3. Instant PM works while both users are online, rejects offline recipients, and returns empty PM archive', async () => {
    const pmReceivedP = waitForEvent<{ text: string; fromUsername: string }>(
      bobSocket,
      'newPrivateMessage',
      (p) => p.text === 'خاص لحظي الآن'
    );
    const pmAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      aliceSocket.emit(
        'privateMessage',
        { toUsername: 'bob_inst', text: 'خاص لحظي الآن', clientTempId: 'tmp-eph-pm-1' },
        resolve
      );
    });
    assert.equal(pmAck.ok, true);
    const pmReceived = await pmReceivedP;
    assert.equal(pmReceived.fromUsername, 'alice_inst');

    // Offline recipient must be rejected cleanly in ephemeral PM mode
    const offlinePmAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      aliceSocket.emit(
        'privateMessage',
        { toUsername: 'offline_nobody', text: 'رسالة لشخص غير متصل', clientTempId: 'tmp-eph-pm-off' },
        resolve
      );
    });
    assert.equal(offlinePmAck.ok, false);
    assert.ok(offlinePmAck.error && offlinePmAck.error.includes('غير متصل'));

    // Requesting PM history returns empty list + hasMore=false
    const pmHistoryP = waitForEvent<{ partnerUsername: string; messages: unknown[]; hasMore?: boolean }>(
      aliceSocket,
      'privateChatHistory',
      (p) => p.partnerUsername === 'bob_inst'
    );
    aliceSocket.emit('getPrivateChatHistory', { partnerUsername: 'bob_inst' });
    const pmHist = await pmHistoryP;
    assert.equal(pmHist.messages.length, 0);
    assert.equal(pmHist.hasMore, false);
  });

  await t.test('4. Wall posts remain fully persistent even while Rooms & PM are ephemeral', async () => {
    const wallAck = await new Promise<{ ok: boolean; id?: string }>((resolve) => {
      aliceSocket.emit('newWallPost', { text: 'منشور حائط ثابت دائم', clientTempId: 'tmp-eph-wall-1' }, resolve);
    });
    assert.equal(wallAck.ok, true);

    const wallResP = waitForEvent<{ posts: Array<{ text: string }> }>(bobSocket, 'wallPosts');
    bobSocket.emit('getWallPosts', {});
    const wallRes = await wallResP;
    assert.ok(wallRes.posts.some((p) => p.text === 'منشور حائط ثابت دائم'));
  });

  await t.test('5. Admin toggle disables ephemeral mode live and restores archive & offline PM behavior', async () => {
    const limitUpdatedP = waitForEvent<{ ephemeralRoomsMode?: boolean; ephemeralPrivateMode?: boolean }>(
      bobSocket,
      'messageRetentionLimitsUpdated',
      (l) => l.ephemeralRoomsMode === false && l.ephemeralPrivateMode === false
    );
    adminSocket.emit('updateMessageRetentionLimits', {
      roomMaxMessages: 200,
      wallMaxPosts: 100,
      privateMaxMessages: 100,
      ephemeralRoomsMode: false,
      ephemeralPrivateMode: false
    });
    const updatedLimits = await limitUpdatedP;
    assert.equal(updatedLimits.ephemeralRoomsMode, false);
    assert.equal(updatedLimits.ephemeralPrivateMode, false);

    // Send a persistent room message now that archive mode is ON
    const msgAck = await new Promise<{ ok: boolean }>((resolve) => {
      aliceSocket.emit('chatMessage', { text: 'رسالة بعد فتح الأرشيف', clientTempId: 'tmp-arch-1' }, resolve);
    });
    assert.equal(msgAck.ok, true);

    // Switch room -> switch back -> should receive archived message
    const joinedOtherP = waitForEvent<{ user: { room: string } }>(
      bobSocket,
      'roomJoined',
      (d) => d.user.room === 'السعودية'
    );
    const otherHistP = waitForEvent<Array<{ text: string }>>(bobSocket, 'chatHistory');
    bobSocket.emit('switchRoom', { room: 'السعودية' });
    await Promise.all([joinedOtherP, otherHistP]);

    const backMetaP = waitForEvent<{ room: string }>(bobSocket, 'roomHistoryMeta', (m) => m.room === 'الغرفة العامة');
    const backHistP = waitForEvent<Array<{ text: string }>>(bobSocket, 'chatHistory');
    bobSocket.emit('switchRoom', { room: 'الغرفة العامة' });
    const [, backHist] = await Promise.all([backMetaP, backHistP]);
    assert.ok(backHist.some((m) => m.text === 'رسالة بعد فتح الأرشيف'));

    // Offline PM is now accepted and queued when ephemeralPrivateMode=false
    const offAck = await new Promise<{ ok: boolean }>((resolve) => {
      aliceSocket.emit('privateMessage', { toUsername: 'charlie_arch', text: 'أوفلاين بالأرشيف' }, resolve);
    });
    assert.equal(offAck.ok, true);
  });
});
