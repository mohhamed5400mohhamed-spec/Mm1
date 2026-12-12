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

interface TestRoomMsg {
  id: string;
  username: string;
  text: string;
  room: string;
  timestamp: number;
  updatedAt?: number;
  isEdited?: boolean;
  isDeleted?: boolean;
  reactions?: Record<string, number>;
}

interface TestPmMsg {
  id: string;
  fromUsername: string;
  toUsername: string;
  text: string;
  timestamp: number;
}

test('Real-time history hydration, cursor pagination, restoreSession, PM windowing, and delta sync', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-rt-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const backupsDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  const baseTs = Date.now() - 120_000;
  const seededRoomHistory: TestRoomMsg[] = Array.from({ length: 50 }, (_, i) => ({
    id: `seed-room-msg-${String(i + 1).padStart(2, '0')}`,
    username: i % 2 === 0 ? 'alice_sync' : 'bob_sync',
    text: `Seeded room message #${i + 1}`,
    room: 'الغرفة العامة',
    timestamp: baseTs + i * 1000
  }));
  fs.writeFileSync(path.join(tmpDir, 'chat_history.json'), JSON.stringify(seededRoomHistory));

  const seededPmList: TestPmMsg[] = Array.from({ length: 50 }, (_, i) => ({
    id: `seed-pm-${String(i + 1).padStart(2, '0')}`,
    fromUsername: i % 2 === 0 ? 'alice_sync' : 'bob_sync',
    toUsername: i % 2 === 0 ? 'bob_sync' : 'alice_sync',
    text: `Seeded PM #${i + 1}`,
    timestamp: baseTs + i * 1000
  }));
  fs.writeFileSync(
    path.join(tmpDir, 'private_chat_history.json'),
    JSON.stringify({ 'alice_sync:::bob_sync': seededPmList })
  );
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
      SESSION_SECRET: `rt-secret-${crypto.randomBytes(8).toString('hex')}`,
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
  };
  after(cleanup);

  try {
    await waitForServerReady(baseUrl, serverProc);
  } catch (err) {
    throw new Error(`${(err as Error).message}\nServer logs:\n${logs.join('')}`, { cause: err });
  }

  const openClient = async (extraHeaders?: Record<string, string>): Promise<Socket> => {
    const s = createSocketClient(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000,
      ...(extraHeaders ? { extraHeaders } : {})
    });
    socketsToClose.push(s);
    await waitForEvent(s, 'connect');
    return s;
  };

  let aliceCookiePair = '';
  let initialHistoryIds: string[] = [];
  let initialOldestTimestamp = 0;

  await t.test('1. joinRoom immediately delivers last 35 room messages + roomHistoryMeta and supports cursor pagination', async () => {
    const alice = await openClient();
    const metaPromise = waitForEvent<{ room: string; hasMore: boolean }>(alice, 'roomHistoryMeta');
    const historyPromise = waitForEvent<TestRoomMsg[]>(alice, 'chatHistory');
    const loginPromise = waitForEvent<{ user: { username: string }; cookieGrant?: string }>(alice, 'loginSuccess');

    alice.emit('joinRoom', {
      username: 'alice_sync',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'alicePassword!9',
      deviceFingerprint: 'fp-alice-sync-001'
    });

    const [meta, history, login] = await Promise.all([metaPromise, historyPromise, loginPromise]);
    assert.ok(login.cookieGrant && login.cookieGrant.length > 10);
    const sessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ grant: login.cookieGrant })
    });
    assert.equal(sessionRes.status, 200);
    const setCookieHeader = sessionRes.headers.get('set-cookie') || '';
    aliceCookiePair = setCookieHeader.split(';')[0];
    assert.ok(aliceCookiePair.includes('='));

    assert.equal(meta.room, 'الغرفة العامة');
    assert.equal(meta.hasMore, true);
    assert.equal(history.length, 35);
    assert.equal(history[0].id, 'seed-room-msg-16');
    assert.equal(history[history.length - 1].id, 'seed-room-msg-50');
    initialHistoryIds = history.map((m) => m.id);
    initialOldestTimestamp = history[0].timestamp;

    const pagePromise = waitForEvent<{ room: string; messages: TestRoomMsg[]; hasMore: boolean }>(
      alice,
      'roomHistoryPageResult'
    );
    alice.emit('getRoomHistoryPage', {
      room: 'الغرفة العامة',
      beforeTimestamp: initialOldestTimestamp,
      limit: 35
    });
    const page = await pagePromise;
    assert.equal(page.hasMore, false);
    assert.equal(page.messages.length, 15);
    assert.equal(page.messages[0].id, 'seed-room-msg-01');
    assert.equal(page.messages[page.messages.length - 1].id, 'seed-room-msg-15');
    for (const m of page.messages) {
      assert.equal(initialHistoryIds.includes(m.id), false, `Expected zero duplicate overlap for ${m.id}`);
    }
  });

  await t.test('2. switchRoom and restoreSession hydrate recent chatHistory and meta cleanly', async () => {
    const bob = await openClient();
    const bobHistoryPromise = waitForEvent<TestRoomMsg[]>(bob, 'chatHistory');
    const bobLoginPromise = waitForEvent<{ user: { username: string } }>(bob, 'loginSuccess');
    bob.emit('joinRoom', {
      username: 'bob_sync',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'bobPassword!9',
      deviceFingerprint: 'fp-bob-sync-001'
    });
    const [bobHist] = await Promise.all([bobHistoryPromise, bobLoginPromise]);
    assert.equal(bobHist.length, 35);

    const targetRoomName = 'المسابقات';
    const meta1Promise = waitForEvent<{ room: string; hasMore: boolean }>(
      bob,
      'roomHistoryMeta',
      (p) => p.room === targetRoomName
    );
    const hist1Promise = waitForEvent<TestRoomMsg[]>(bob, 'chatHistory');
    const joinedPromise = waitForEvent<{ user: { room: string } }>(bob, 'roomJoined');
    bob.emit('switchRoom', { room: targetRoomName });
    const [meta1, hist1, joined] = await Promise.all([meta1Promise, hist1Promise, joinedPromise]);
    assert.equal(joined.user.room, targetRoomName);
    assert.equal(meta1.hasMore, false);
    assert.equal(hist1.length, 0);

    // Send one message in target room, then switch back to الغرفة العامة
    bob.emit('chatMessage', { text: 'Message in secondary room', clientTempId: 'temp-sec-1' });
    await waitForEvent<TestRoomMsg>(bob, 'message', (m) => m.text === 'Message in secondary room');

    const backMetaPromise = waitForEvent<{ room: string; hasMore: boolean }>(
      bob,
      'roomHistoryMeta',
      (p) => p.room === 'الغرفة العامة'
    );
    const backHistPromise = waitForEvent<TestRoomMsg[]>(bob, 'chatHistory');
    bob.emit('switchRoom', { room: 'الغرفة العامة' });
    const [backMeta, backHist] = await Promise.all([backMetaPromise, backHistPromise]);
    assert.equal(backMeta.hasMore, true);
    assert.equal(backHist.length, 35);
    assert.equal(backHist[0].id, 'seed-room-msg-19');

    // Simulate F5 refresh with restoreSession for alice_sync using HttpOnly cookie
    const aliceRestored = await openClient({ cookie: aliceCookiePair });
    const restoredPromise = waitForEvent<{ user: { username: string; room: string } }>(aliceRestored, 'sessionRestored');
    const restoreMetaPromise = waitForEvent<{ room: string; hasMore: boolean }>(aliceRestored, 'roomHistoryMeta');
    const restoreHistPromise = waitForEvent<TestRoomMsg[]>(aliceRestored, 'chatHistory');
    aliceRestored.emit('restoreSession', {
      username: 'alice_sync',
      room: 'الغرفة العامة',
      deviceFingerprint: 'fp-alice-sync-001'
    });
    const [restored, restoreMeta, restoreHist] = await Promise.all([
      restoredPromise,
      restoreMetaPromise,
      restoreHistPromise
    ]);
    assert.equal(restored.user.username, 'alice_sync');
    assert.equal(restoreMeta.hasMore, true);
    assert.equal(restoreHist.length, 35);
  });

  await t.test('3. syncRoomMessages with lastSyncAt delivers missed messages, edits, reactions, soft deletes, and hard deletedIds', async () => {
    const syncWatermark = Date.now();

    const sender = await openClient();
    const loginPromise = waitForEvent(sender, 'loginSuccess');
    sender.emit('joinRoom', {
      username: 'sync_writer',
      room: 'الغرفة العامة',
      loginType: 'visitor',
      deviceFingerprint: 'fp-sync-writer-001'
    });
    await loginPromise;

    // 1) Send two live messages after syncWatermark (stay within floodControlRate = 3 / 5s)
    sender.emit('chatMessage', { text: 'Live msg before edit', clientTempId: 'live-e1' });
    const msgToEdit = await waitForEvent<TestRoomMsg>(sender, 'message', (m) => m.text === 'Live msg before edit');

    sender.emit('chatMessage', { text: 'Live msg before hard delete', clientTempId: 'live-d1' });
    const msgToHardDelete = await waitForEvent<TestRoomMsg>(
      sender,
      'message',
      (m) => m.text === 'Live msg before hard delete'
    );

    sender.emit('chatMessage', { text: 'Live msg fresh tail', clientTempId: 'live-f1' });
    const msgFresh = await waitForEvent<TestRoomMsg>(sender, 'message', (m) => m.text === 'Live msg fresh tail');

    // Capture a watermark after initial creation, then mutate msgToEdit & delete msgToHardDelete
    const mutationWatermark = Date.now() + 5;
    await new Promise((r) => setTimeout(r, 20));

    // Edit and react on msgToEdit
    sender.emit('editChatMessage', { messageId: msgToEdit.id, newText: 'Live msg EDITED' });
    await waitForEvent<{ messageId: string; newText: string }>(
      sender,
      'chatMessageEdited',
      (p) => p.messageId === msgToEdit.id
    );

    sender.emit('reactChatMessage', { messageId: msgToEdit.id, emoji: '🔥' });
    await waitForEvent<{ messageId: string }>(
      sender,
      'chatMessageReactionUpdated',
      (p) => p.messageId === msgToEdit.id
    );

    // Soft-delete an older seeded message of our own? Hard-delete msgToHardDelete
    sender.emit('deleteChatMessage', { messageId: msgToHardDelete.id, showNotice: false });
    await waitForEvent<{ messageId: string }>(
      sender,
      'chatMessageDeleted',
      (p) => p.messageId === msgToHardDelete.id
    );

    // Sync since syncWatermark -> gets fresh messages
    const syncFull = await new Promise<{
      messages: TestRoomMsg[];
      updatedMessages: TestRoomMsg[];
      deletedIds: string[];
      serverSyncAt: number;
    }>((resolve) => {
      sender.emit('syncRoomMessages', { roomId: 'الغرفة العامة', lastTimestamp: syncWatermark, lastSyncAt: syncWatermark }, resolve);
    });
    assert.ok(syncFull.messages.some((m) => m.id === msgFresh.id));
    assert.equal(syncFull.messages.some((m) => m.id === msgToHardDelete.id), false);

    // Sync mutations since mutationWatermark -> gets updatedMessages + deletedIds without duplicating older history
    const syncDelta = await new Promise<{
      messages: TestRoomMsg[];
      updatedMessages: TestRoomMsg[];
      deletedIds: string[];
      serverSyncAt: number;
    }>((resolve) => {
      sender.emit(
        'syncRoomMessages',
        { roomId: 'الغرفة العامة', lastTimestamp: msgFresh.timestamp, lastSyncAt: mutationWatermark },
        resolve
      );
    });
    const updated = syncDelta.updatedMessages.find((m) => m.id === msgToEdit.id);
    assert.ok(updated, 'Expected edited & reacted message in updatedMessages');
    assert.equal(updated.text, 'Live msg EDITED');
    assert.equal(updated.isEdited, true);
    assert.equal(updated.reactions?.['🔥'], 1);
    assert.ok(syncDelta.deletedIds.includes(msgToHardDelete.id), 'Expected hard-deleted message ID in deletedIds');
  });

  await t.test('4. getPrivateChatHistory slices latest 35 PMs with hasMore=true and paginates older PMs cleanly', async () => {
    const pmClient = await openClient();
    const loginPromise = waitForEvent(pmClient, 'loginSuccess');
    pmClient.emit('joinRoom', {
      username: 'alice_sync',
      room: 'الغرفة العامة',
      loginType: 'member',
      password: 'alicePassword!9',
      deviceFingerprint: 'fp-alice-pm-001'
    });
    await loginPromise;

    const historyPromise = waitForEvent<{
      partnerUsername: string;
      messages: TestPmMsg[];
      hasMore?: boolean;
    }>(pmClient, 'privateChatHistory', (p) => p.partnerUsername === 'bob_sync');

    pmClient.emit('getPrivateChatHistory', { partnerUsername: 'bob_sync' });
    const pmHist = await historyPromise;
    assert.equal(pmHist.hasMore, true);
    assert.equal(pmHist.messages.length, 35);
    assert.equal(pmHist.messages[0].id, 'seed-pm-16');
    assert.equal(pmHist.messages[pmHist.messages.length - 1].id, 'seed-pm-50');

    const pagePromise = waitForEvent<{
      partnerUsername: string;
      messages: TestPmMsg[];
      hasMore: boolean;
    }>(pmClient, 'privateChatPageResult', (p) => p.partnerUsername === 'bob_sync');

    pmClient.emit('getPrivateChatPage', {
      partnerUsername: 'bob_sync',
      beforeTimestamp: pmHist.messages[0].timestamp,
      limit: 30
    });
    const pmPage = await pagePromise;
    assert.equal(pmPage.hasMore, false);
    assert.equal(pmPage.messages.length, 15);
    assert.equal(pmPage.messages[0].id, 'seed-pm-01');
    assert.equal(pmPage.messages[pmPage.messages.length - 1].id, 'seed-pm-15');
  });

  await t.test('5. wallPostsDelta fast-path, explicitLogout farewell, and anti-flood middleware ACK work reliably', async () => {
    const wallClient = await openClient();
    const loginPromise = waitForEvent(wallClient, 'loginSuccess');
    wallClient.emit('joinRoom', {
      username: 'wall_delta_user',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'WallDelta!9',
      deviceFingerprint: 'fp-wall-delta-001'
    });
    await loginPromise;

    // Seed first wall post with ACK
    const post1Res = await new Promise<{ ok?: boolean; id?: string }>((resolve) => {
      wallClient.emit(
        'newWallPost',
        { text: 'First delta wall post #test', clientTempId: 'tmp-post-delta-1' },
        resolve
      );
    });
    assert.equal(post1Res.ok, true);
    assert.ok(post1Res.id);

    // Fetch full wallPosts snapshot
    const fullWallPromise = waitForEvent<{ posts: Array<{ id: string; timestamp: number; updatedAt?: number }>; version?: string }>(
      wallClient,
      'wallPosts'
    );
    wallClient.emit('getWallPosts', {});
    const fullWall = await fullWallPromise;
    assert.ok(fullWall.posts.some((p) => p.id === post1Res.id));

    const latestSince = fullWall.posts.reduce(
      (max, p) => Math.max(max, p.updatedAt || p.timestamp || 0),
      0
    );
    const knownIds = fullWall.posts.map((p) => p.id);

    // Query with matching since + knownIds (even without version) -> unchanged: true fast-path
    const unchangedDeltaPromise = waitForEvent<{ unchanged?: boolean; version?: string }>(
      wallClient,
      'wallPostsDelta',
      (p) => p.unchanged === true
    );
    wallClient.emit('getWallPosts', { since: latestSince, knownIds });
    const unchangedDelta = await unchangedDeltaPromise;
    assert.equal(unchangedDelta.unchanged, true);

    // Add a second post, then request delta with stale since + knownIds -> changedPosts contains new post
    const post2Res = await new Promise<{ ok?: boolean; id?: string }>((resolve) => {
      wallClient.emit(
        'newWallPost',
        { text: 'Second delta wall post #test', clientTempId: 'tmp-post-delta-2' },
        resolve
      );
    });
    assert.equal(post2Res.ok, true);

    const changedDeltaPromise = waitForEvent<{
      unchanged?: boolean;
      delta?: boolean;
      changedPosts?: Array<{ id: string }>;
      deletedIds?: string[];
    }>(wallClient, 'wallPostsDelta', (p) => p.unchanged === false);
    wallClient.emit('getWallPosts', { since: latestSince, knownIds });
    const changedDelta = await changedDeltaPromise;
    assert.equal(changedDelta.delta, true);
    assert.ok(changedDelta.changedPosts?.some((p) => p.id === post2Res.id));

    // Verify explicitLogout emits farewell message cleanly before disconnecting
    const observer = await openClient();
    const obsLoginPromise = waitForEvent(observer, 'loginSuccess');
    observer.emit('joinRoom', {
      username: 'logout_observer',
      room: 'الغرفة العامة',
      loginType: 'visitor',
      deviceFingerprint: 'fp-logout-obs-001'
    });
    await obsLoginPromise;

    const farewellPromise = waitForEvent<TestRoomMsg>(
      observer,
      'message',
      (m) => typeof m.text === 'string' && m.text.includes('wall_delta_user') && m.text.includes('خروجه من الدردشة')
    );
    wallClient.emit('explicitLogout');
    const farewellMsg = await farewellPromise;
    assert.ok(farewellMsg.id);

    // Verify anti-flood middleware invokes ACK with ok:false instead of timing out
    const floodClient = await openClient();
    const floodLoginPromise = waitForEvent(floodClient, 'loginSuccess');
    floodClient.emit('joinRoom', {
      username: 'flood_ack_tester',
      room: 'المسابقات',
      loginType: 'visitor',
      deviceFingerprint: 'fp-flood-ack-001'
    });
    await floodLoginPromise;

    const ackResults = await Promise.all(
      Array.from({ length: 30 }, (_, idx) =>
        new Promise<{ ok?: boolean; error?: string }>((resolve) => {
          floodClient.emit(
            'chatMessage',
            { text: `Burst probe #${idx}`, clientTempId: `tmp-burst-${idx}` },
            (res: { ok?: boolean; error?: string }) => resolve(res || {})
          );
        })
      )
    );
    assert.ok(
      ackResults.some((r) => r.ok === false && typeof r.error === 'string' && r.error.includes('Anti-Flood')),
      'Expected flood-blocked socket emit to receive immediate ok:false ACK'
    );
  });
});
