import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { io as createSocketClient, type Socket } from 'socket.io-client';

interface StringStoreEntry {
  kind: 'string';
  value: Buffer;
  expiresAt?: number;
}

interface HashStoreEntry {
  kind: 'hash';
  fields: Map<string, Buffer>;
  expiresAt?: number;
}

type RedisStoreEntry = StringStoreEntry | HashStoreEntry;

interface SubscriberClientState {
  socket: net.Socket;
  channels: Set<string>;
  patterns: Set<string>;
}

interface ParsedRespCommand {
  args: Buffer[];
  consumed: number;
}

function encodeSimpleString(text: string): Buffer {
  return Buffer.from(`+${text}\r\n`, 'utf8');
}

function encodeError(text: string): Buffer {
  return Buffer.from(`-${text}\r\n`, 'utf8');
}

function encodeInteger(value: number): Buffer {
  return Buffer.from(`:${Math.trunc(value)}\r\n`, 'utf8');
}

function encodeNull(): Buffer {
  return Buffer.from('_\r\n', 'utf8');
}

function encodeBulk(payload: Buffer | string): Buffer {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  return Buffer.concat([Buffer.from(`$${buf.length}\r\n`, 'utf8'), buf, Buffer.from('\r\n', 'utf8')]);
}

function encodeArray(items: Buffer[]): Buffer {
  const header = Buffer.from(`*${items.length}\r\n`, 'utf8');
  return Buffer.concat([header, ...items]);
}

function encodePush(items: Buffer[]): Buffer {
  const header = Buffer.from(`>${items.length}\r\n`, 'utf8');
  return Buffer.concat([header, ...items]);
}

function encodeMap(pairCount: number, items: Buffer[]): Buffer {
  const header = Buffer.from(`%${pairCount}\r\n`, 'utf8');
  return Buffer.concat([header, ...items]);
}

function parseNextRespCommand(buffer: Buffer): ParsedRespCommand | null {
  if (buffer.length === 0) return null;

  if (buffer[0] !== 0x2a) {
    // Inline command fallback
    const crlfIdx = buffer.indexOf('\r\n');
    if (crlfIdx === -1) return null;
    const line = buffer.subarray(0, crlfIdx).toString('utf8').trim();
    const args = line ? line.split(/\s+/).map((part) => Buffer.from(part, 'utf8')) : [];
    return { args, consumed: crlfIdx + 2 };
  }

  const firstCrlf = buffer.indexOf('\r\n');
  if (firstCrlf === -1) return null;
  const count = Number.parseInt(buffer.subarray(1, firstCrlf).toString('ascii'), 10);
  if (!Number.isFinite(count) || count < 0) {
    return { args: [], consumed: firstCrlf + 2 };
  }

  let offset = firstCrlf + 2;
  const args: Buffer[] = [];

  for (let i = 0; i < count; i += 1) {
    if (offset >= buffer.length) return null;
    if (buffer[offset] !== 0x24) return null;
    const lenCrlf = buffer.indexOf('\r\n', offset);
    if (lenCrlf === -1) return null;
    const bulkLen = Number.parseInt(buffer.subarray(offset + 1, lenCrlf).toString('ascii'), 10);
    offset = lenCrlf + 2;
    if (bulkLen === -1) {
      args.push(Buffer.alloc(0));
      continue;
    }
    if (!Number.isFinite(bulkLen) || bulkLen < 0) return null;
    if (offset + bulkLen + 2 > buffer.length) return null;
    args.push(Buffer.from(buffer.subarray(offset, offset + bulkLen)));
    offset += bulkLen + 2;
  }

  return { args, consumed: offset };
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

interface InProcessRedisServer {
  port: number;
  url: string;
  close: () => Promise<void>;
}

async function startInProcessResp2RedisServer(): Promise<InProcessRedisServer> {
  const store = new Map<string, RedisStoreEntry>();
  const subscribers = new Map<net.Socket, SubscriberClientState>();
  const activeSockets = new Set<net.Socket>();

  const getValidEntry = (key: string): RedisStoreEntry | null => {
    const entry = store.get(key);
    if (!entry) return null;
    if (typeof entry.expiresAt === 'number' && entry.expiresAt <= Date.now()) {
      store.delete(key);
      return null;
    }
    return entry;
  };

  const getSubscriberState = (sock: net.Socket): SubscriberClientState => {
    let state = subscribers.get(sock);
    if (!state) {
      state = { socket: sock, channels: new Set<string>(), patterns: new Set<string>() };
      subscribers.set(sock, state);
    }
    return state;
  };

  const totalSubscriptions = (state: SubscriberClientState): number =>
    state.channels.size + state.patterns.size;

  const server = net.createServer((socket) => {
    socket.unref();
    activeSockets.add(socket);
    let rxBuffer = Buffer.alloc(0);

    socket.on('close', () => {
      activeSockets.delete(socket);
      subscribers.delete(socket);
    });
    socket.on('error', () => {
      activeSockets.delete(socket);
      subscribers.delete(socket);
    });

    socket.on('data', (chunk: Buffer) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);

      while (true) {
        const parsed = parseNextRespCommand(rxBuffer);
        if (!parsed) break;
        rxBuffer = rxBuffer.subarray(parsed.consumed);
        if (parsed.args.length === 0) continue;

        const cmd = parsed.args[0].toString('utf8').toUpperCase();
        const rest = parsed.args.slice(1);

        if (cmd === 'HELLO') {
          socket.write(
            encodeMap(7, [
              encodeBulk('server'),
              encodeBulk('redis'),
              encodeBulk('version'),
              encodeBulk('7.2.0'),
              encodeBulk('proto'),
              encodeInteger(3),
              encodeBulk('id'),
              encodeInteger(1),
              encodeBulk('mode'),
              encodeBulk('standalone'),
              encodeBulk('role'),
              encodeBulk('master'),
              encodeBulk('modules'),
              encodeArray([])
            ])
          );
          continue;
        }
        if (cmd === 'AUTH' || cmd === 'CLIENT' || cmd === 'SELECT') {
          socket.write(encodeSimpleString('OK'));
          continue;
        }
        if (cmd === 'PING') {
          if (rest.length > 0) {
            socket.write(encodeBulk(rest[0]));
          } else {
            socket.write(encodeSimpleString('PONG'));
          }
          continue;
        }
        if (cmd === 'ECHO') {
          socket.write(encodeBulk(rest[0] || Buffer.alloc(0)));
          continue;
        }
        if (cmd === 'QUIT') {
          socket.write(encodeSimpleString('OK'));
          socket.end();
          continue;
        }
        if (cmd === 'INFO') {
          socket.write(encodeBulk('# Server\r\nredis_version:7.2.0\r\n'));
          continue;
        }

        if (cmd === 'GET') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const entry = getValidEntry(key);
          if (!entry || entry.kind !== 'string') {
            socket.write(encodeNull());
          } else {
            socket.write(encodeBulk(entry.value));
          }
          continue;
        }

        if (cmd === 'SET') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const value = Buffer.from(rest[1] || Buffer.alloc(0));
          let expiresAt: number | undefined;
          let onlyIfMissing = false;
          let onlyIfPresent = false;

          for (let i = 2; i < rest.length; i += 1) {
            const flag = rest[i].toString('utf8').toUpperCase();
            if (flag === 'PX' && rest[i + 1]) {
              const ms = Number.parseInt(rest[i + 1].toString('utf8'), 10);
              if (Number.isFinite(ms) && ms > 0) expiresAt = Date.now() + ms;
              i += 1;
            } else if (flag === 'EX' && rest[i + 1]) {
              const sec = Number.parseInt(rest[i + 1].toString('utf8'), 10);
              if (Number.isFinite(sec) && sec > 0) expiresAt = Date.now() + sec * 1000;
              i += 1;
            } else if (flag === 'NX') {
              onlyIfMissing = true;
            } else if (flag === 'XX') {
              onlyIfPresent = true;
            }
          }

          const existing = getValidEntry(key);
          if (onlyIfMissing && existing) {
            socket.write(encodeNull());
            continue;
          }
          if (onlyIfPresent && !existing) {
            socket.write(encodeNull());
            continue;
          }
          store.set(key, { kind: 'string', value, expiresAt });
          socket.write(encodeSimpleString('OK'));
          continue;
        }

        if (cmd === 'DEL') {
          let removed = 0;
          for (const keyBuf of rest) {
            if (store.delete(keyBuf.toString('utf8'))) removed += 1;
          }
          socket.write(encodeInteger(removed));
          continue;
        }

        if (cmd === 'EXISTS') {
          let count = 0;
          for (const keyBuf of rest) {
            if (getValidEntry(keyBuf.toString('utf8'))) count += 1;
          }
          socket.write(encodeInteger(count));
          continue;
        }

        if (cmd === 'INCR') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const existing = getValidEntry(key);
          if (existing && existing.kind !== 'string') {
            socket.write(encodeError('WRONGTYPE Operation against a key holding the wrong kind of value'));
            continue;
          }
          const currentVal = existing ? Number.parseInt(existing.value.toString('utf8'), 10) : 0;
          const nextVal = (Number.isFinite(currentVal) ? currentVal : 0) + 1;
          store.set(key, {
            kind: 'string',
            value: Buffer.from(String(nextVal), 'utf8'),
            expiresAt: existing?.expiresAt
          });
          socket.write(encodeInteger(nextVal));
          continue;
        }

        if (cmd === 'PEXPIRE' || cmd === 'EXPIRE') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const rawAmount = Number.parseInt((rest[1] || Buffer.alloc(0)).toString('utf8'), 10);
          const entry = getValidEntry(key);
          if (!entry || !Number.isFinite(rawAmount)) {
            socket.write(encodeInteger(0));
            continue;
          }
          const ttlMs = cmd === 'EXPIRE' ? rawAmount * 1000 : rawAmount;
          entry.expiresAt = Date.now() + Math.max(0, ttlMs);
          socket.write(encodeInteger(1));
          continue;
        }

        if (cmd === 'PTTL' || cmd === 'TTL') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const entry = getValidEntry(key);
          if (!entry) {
            socket.write(encodeInteger(-2));
            continue;
          }
          if (typeof entry.expiresAt !== 'number') {
            socket.write(encodeInteger(-1));
            continue;
          }
          const remainingMs = Math.max(0, entry.expiresAt - Date.now());
          socket.write(encodeInteger(cmd === 'TTL' ? Math.ceil(remainingMs / 1000) : remainingMs));
          continue;
        }

        if (cmd === 'HSET') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          let entry = getValidEntry(key);
          if (entry && entry.kind !== 'hash') {
            socket.write(encodeError('WRONGTYPE Operation against a key holding the wrong kind of value'));
            continue;
          }
          if (!entry) {
            entry = { kind: 'hash', fields: new Map<string, Buffer>() };
            store.set(key, entry);
          }
          let added = 0;
          for (let i = 1; i + 1 < rest.length; i += 2) {
            const field = rest[i].toString('utf8');
            if (!entry.fields.has(field)) added += 1;
            entry.fields.set(field, Buffer.from(rest[i + 1]));
          }
          socket.write(encodeInteger(added));
          continue;
        }

        if (cmd === 'HGET') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const field = (rest[1] || Buffer.alloc(0)).toString('utf8');
          const entry = getValidEntry(key);
          if (!entry || entry.kind !== 'hash') {
            socket.write(encodeNull());
            continue;
          }
          const val = entry.fields.get(field);
          socket.write(val ? encodeBulk(val) : encodeNull());
          continue;
        }

        if (cmd === 'HGETALL') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const entry = getValidEntry(key);
          if (!entry || entry.kind !== 'hash') {
            socket.write(encodeMap(0, []));
            continue;
          }
          const items: Buffer[] = [];
          for (const [field, val] of entry.fields.entries()) {
            items.push(encodeBulk(field));
            items.push(encodeBulk(val));
          }
          socket.write(encodeMap(entry.fields.size, items));
          continue;
        }

        if (cmd === 'HDEL') {
          const key = (rest[0] || Buffer.alloc(0)).toString('utf8');
          const entry = getValidEntry(key);
          if (!entry || entry.kind !== 'hash') {
            socket.write(encodeInteger(0));
            continue;
          }
          let removed = 0;
          for (let i = 1; i < rest.length; i += 1) {
            if (entry.fields.delete(rest[i].toString('utf8'))) removed += 1;
          }
          socket.write(encodeInteger(removed));
          continue;
        }

        if (cmd === 'SUBSCRIBE') {
          const state = getSubscriberState(socket);
          for (const chBuf of rest) {
            const ch = chBuf.toString('utf8');
            state.channels.add(ch);
            socket.write(
              encodePush([
                encodeBulk('subscribe'),
                encodeBulk(chBuf),
                encodeInteger(totalSubscriptions(state))
              ])
            );
          }
          continue;
        }

        if (cmd === 'UNSUBSCRIBE') {
          const state = getSubscriberState(socket);
          const targets = rest.length > 0 ? rest : Array.from(state.channels).map((c) => Buffer.from(c, 'utf8'));
          if (targets.length === 0) {
            socket.write(encodePush([encodeBulk('unsubscribe'), encodeNull(), encodeInteger(totalSubscriptions(state))]));
          } else {
            for (const chBuf of targets) {
              state.channels.delete(chBuf.toString('utf8'));
              socket.write(
                encodePush([
                  encodeBulk('unsubscribe'),
                  encodeBulk(chBuf),
                  encodeInteger(totalSubscriptions(state))
                ])
              );
            }
          }
          continue;
        }

        if (cmd === 'PSUBSCRIBE') {
          const state = getSubscriberState(socket);
          for (const patBuf of rest) {
            const pat = patBuf.toString('utf8');
            state.patterns.add(pat);
            socket.write(
              encodePush([
                encodeBulk('psubscribe'),
                encodeBulk(patBuf),
                encodeInteger(totalSubscriptions(state))
              ])
            );
          }
          continue;
        }

        if (cmd === 'PUNSUBSCRIBE') {
          const state = getSubscriberState(socket);
          const targets = rest.length > 0 ? rest : Array.from(state.patterns).map((p) => Buffer.from(p, 'utf8'));
          if (targets.length === 0) {
            socket.write(encodePush([encodeBulk('punsubscribe'), encodeNull(), encodeInteger(totalSubscriptions(state))]));
          } else {
            for (const patBuf of targets) {
              state.patterns.delete(patBuf.toString('utf8'));
              socket.write(
                encodePush([
                  encodeBulk('punsubscribe'),
                  encodeBulk(patBuf),
                  encodeInteger(totalSubscriptions(state))
                ])
              );
            }
          }
          continue;
        }

        if (cmd === 'PUBLISH') {
          const channelBuf = rest[0] || Buffer.alloc(0);
          const channelStr = channelBuf.toString('utf8');
          const payloadBuf = rest[1] || Buffer.alloc(0);
          let delivered = 0;

          for (const state of subscribers.values()) {
            if (state.socket.destroyed) continue;
            if (state.channels.has(channelStr)) {
              state.socket.write(
                encodePush([encodeBulk('message'), encodeBulk(channelBuf), encodeBulk(payloadBuf)])
              );
              delivered += 1;
            }
            for (const pat of state.patterns) {
              if (globToRegExp(pat).test(channelStr)) {
                state.socket.write(
                  encodePush([
                    encodeBulk('pmessage'),
                    encodeBulk(pat),
                    encodeBulk(channelBuf),
                    encodeBulk(payloadBuf)
                  ])
                );
                delivered += 1;
              }
            }
          }

          socket.write(encodeInteger(delivered));
          continue;
        }

        socket.write(encodeError(`ERR unknown command '${cmd}'`));
      }
    });
  });

  server.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  assert.ok(port > 0, 'Expected in-process Redis server port');

  const close = async (): Promise<void> => {
    for (const sock of activeSockets) {
      try {
        sock.destroy();
      } catch {}
    }
    activeSockets.clear();
    subscribers.clear();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  return {
    port,
    url: `redis://127.0.0.1:${port}`,
    close
  };
}

interface SpawnedClusterNode {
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

async function waitForHealthReady(
  baseUrl: string,
  proc: ChildProcess,
  logs: string[],
  timeoutMs = 25000
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Cluster node exited prematurely (${proc.exitCode}). Logs:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) {
        return (await res.json()) as Record<string, unknown>;
      }
    } catch {
      // Booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health. Logs:\n${logs.join('')}`);
}

async function startClusterNode(opts: {
  dataDir: string;
  uploadsDir: string;
  backupsDir: string;
  sessionSecret: string;
  redisUrl: string;
}): Promise<SpawnedClusterNode> {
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
      REDIS_URL: opts.redisUrl,
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      GEMINI_API_KEY: '',
      ADMIN_DEFAULT_PASSWORD: ''
    }
  });

  const logs: string[] = [];
  proc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
  proc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

  await waitForHealthReady(baseUrl, proc, logs);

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
  timeoutMs = 10000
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

function extractCookieHeader(headers: Headers): string {
  const rawList = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  if (rawList.length > 0) {
    return rawList.map((entry) => entry.split(';')[0]?.trim()).filter(Boolean).join('; ');
  }
  const fallback = headers.get('set-cookie');
  assert.ok(fallback, 'Expected Set-Cookie header');
  return fallback.split(';')[0]?.trim() || '';
}

interface LoginSuccessPayload {
  user: { username: string; role: string };
  cookieGrant?: string;
}

interface RoomMessagePayload {
  id: string;
  room?: string;
  username: string;
  text: string;
  timestamp?: number;
}

interface MicSlotPayload {
  slotNumber: number;
  user: { username: string } | null;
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

test('Multi-Node Redis Cluster E2E: health, cross-node session/revocation, shared rate-limit, room chat delta & live sync, voice slots', async (t) => {
  const externalRedisUrl = (process.env.REDIS_TEST_URL || '').trim();
  const redisServer = externalRedisUrl ? null : await startInProcessResp2RedisServer();
  const targetRedisUrl = externalRedisUrl || redisServer!.url;
  const clusterNamespace = `test-cluster-${crypto.randomBytes(6).toString('hex')}:`;

  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hassanpro-redis-cluster-'));
  const dirA = path.join(rootTmp, 'nodeA');
  const dirB = path.join(rootTmp, 'nodeB');
  for (const d of [dirA, dirB]) {
    fs.mkdirSync(path.join(d, 'uploads'), { recursive: true });
    fs.mkdirSync(path.join(d, 'backups'), { recursive: true });
    fs.writeFileSync(
      path.join(d, 'message_retention_limits.json'),
      JSON.stringify({
        roomMaxMessages: 200,
        wallMaxPosts: 100,
        privateMaxMessages: 100,
        ephemeralRoomsMode: false,
        ephemeralPrivateMode: false
      })
    );
  }

  const sharedSecret = `cluster-secret-${crypto.randomBytes(16).toString('hex')}`;
  const openSockets: Socket[] = [];
  let nodeA: SpawnedClusterNode | null = null;
  let nodeB: SpawnedClusterNode | null = null;

  after(async () => {
    for (const s of openSockets) {
      try {
        s.disconnect();
      } catch {}
    }
    await Promise.allSettled([
      ...(nodeA ? [nodeA.stop()] : []),
      ...(nodeB ? [nodeB.stop()] : [])
    ]);
    if (redisServer) {
      await redisServer.close().catch(() => {});
    }
    try {
      fs.rmSync(rootTmp, { recursive: true, force: true });
    } catch {}
  });

  process.env.REDIS_KEY_PREFIX = clusterNamespace;

  nodeA = await startClusterNode({
    dataDir: dirA,
    uploadsDir: path.join(dirA, 'uploads'),
    backupsDir: path.join(dirA, 'backups'),
    sessionSecret: sharedSecret,
    redisUrl: targetRedisUrl
  });

  nodeB = await startClusterNode({
    dataDir: dirB,
    uploadsDir: path.join(dirB, 'uploads'),
    backupsDir: path.join(dirB, 'backups'),
    sessionSecret: sharedSecret,
    redisUrl: targetRedisUrl
  });

  await t.test('1. Both nodes boot in Redis cluster mode with Socket.IO Redis adapter attached', async () => {
    const [resA, resB] = await Promise.all([fetch(`${nodeA.baseUrl}/health`), fetch(`${nodeB.baseUrl}/health`)]);
    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);

    const healthA = (await resA.json()) as Record<string, unknown>;
    const healthB = (await resB.json()) as Record<string, unknown>;

    assert.equal(healthA.clusterMode, 'redis', `Node A expected redis clusterMode: ${JSON.stringify(healthA)}`);
    assert.equal(healthB.clusterMode, 'redis', `Node B expected redis clusterMode: ${JSON.stringify(healthB)}`);
    assert.equal(healthA.redisConnected, true);
    assert.equal(healthB.redisConnected, true);
    assert.equal(healthA.adapterAttached, true);
    assert.equal(healthB.adapterAttached, true);
    assert.ok(typeof healthA.instanceId === 'string' && healthA.instanceId.length > 0);
    assert.ok(typeof healthB.instanceId === 'string' && healthB.instanceId.length > 0);
    assert.notEqual(healthA.instanceId, healthB.instanceId);
  });

  await t.test('2. Session created on Node A is valid on Node B and cluster-revoked on explicitLogout', async () => {
    const layla = await connectAndJoin(nodeA.baseUrl, {
      username: 'ليلى_عنقود',
      loginType: 'register',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-layla-1'
    });
    openSockets.push(layla.socket);
    assert.ok(layla.loginData.cookieGrant, 'Expected cookieGrant on loginSuccess');

    const exchangeRes = await fetch(`${nodeA.baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: nodeA.baseUrl
      },
      body: JSON.stringify({ grant: layla.loginData.cookieGrant })
    });
    assert.equal(exchangeRes.status, 200);
    const cookieHeader = extractCookieHeader(exchangeRes.headers);
    assert.ok(cookieHeader.includes('token='), 'Expected HttpOnly token cookie');

    // Validate the session on Node B (which never saw the local login socket)
    const verifyOnBRes = await fetch(`${nodeB.baseUrl}/api/auth/session`, {
      headers: { Cookie: cookieHeader }
    });
    assert.equal(verifyOnBRes.status, 200);
    const verifyOnBData = (await verifyOnBRes.json()) as { ok: boolean; authenticated: boolean; username?: string };
    assert.equal(verifyOnBData.ok, true);
    assert.equal(verifyOnBData.authenticated, true);
    assert.equal(verifyOnBData.username, 'ليلى_عنقود');

    // Trigger explicitLogout on Node A and confirm Node B rejects the revoked token
    const logoutAck = waitForEvent(layla.socket, 'loggedOutSuccess');
    layla.socket.emit('explicitLogout', {});
    await logoutAck;

    let revokedOnNodeB = false;
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const checkRes = await fetch(`${nodeB.baseUrl}/api/auth/session`, {
        headers: { Cookie: cookieHeader }
      });
      if (checkRes.status === 401) {
        revokedOnNodeB = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.equal(revokedOnNodeB, true, 'Expected Node B to reject session revoked on Node A');
    layla.socket.disconnect();
  });

  await t.test('3. Distributed Redis rate limiter accumulates across Node A and Node B', async () => {
    // /api/auth/recover-password allows 5 requests per 15m per IP across the cluster
    const hitRecover = async (targetBaseUrl: string) =>
      fetch(`${targetBaseUrl}/api/auth/recover-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: targetBaseUrl
        },
        body: JSON.stringify({
          username: 'nonexistent_cluster_user',
          answer: 'wrong_answer',
          newPassword: 'SomePassword99!'
        })
      });

    for (let i = 0; i < 3; i += 1) {
      const res = await hitRecover(nodeA.baseUrl);
      assert.notEqual(res.status, 429, `Node A request #${i + 1} should not be rate-limited yet`);
    }
    for (let i = 0; i < 2; i += 1) {
      const res = await hitRecover(nodeB.baseUrl);
      assert.notEqual(res.status, 429, `Node B request #${i + 4} should not be rate-limited yet`);
    }

    const sixthRes = await hitRecover(nodeB.baseUrl);
    assert.equal(sixthRes.status, 429, 'Expected 6th cluster request on Node B to trigger shared Redis 429 rate limit');
  });

  await t.test('4. Room message sent on Node A replicates live to Node B and syncs into Node B chatHistory', async () => {
    const senderNodeA = await connectAndJoin(nodeA.baseUrl, {
      username: 'ليلى_عنقود',
      loginType: 'member',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-layla-2'
    });
    const listenerNodeB = await connectAndJoin(nodeB.baseUrl, {
      username: 'عمر_مستمع',
      loginType: 'visitor',
      deviceFingerprint: 'fp-cluster-omar-1'
    });
    openSockets.push(senderNodeA.socket, listenerNodeB.socket);

    const uniqueText = `رسالة عنقودية عبر ريديس ${Date.now()}`;
    const liveOnBPromise = waitForEvent<RoomMessagePayload>(
      listenerNodeB.socket,
      'message',
      (msg) => msg.text === uniqueText && msg.username === 'ليلى_عنقود'
    );

    const sendAck = await new Promise<{ ok: boolean; id?: string; error?: string }>((resolve) => {
      senderNodeA.socket.emit(
        'chatMessage',
        { text: uniqueText, clientTempId: `tmp-${Date.now()}` },
        (res: { ok: boolean; id?: string; error?: string }) => resolve(res)
      );
    });
    assert.equal(sendAck.ok, true, `Expected chatMessage ack ok on Node A, got ${JSON.stringify(sendAck)}`);

    const deliveredOnB = await liveOnBPromise;
    assert.equal(deliveredOnB.text, uniqueText);
    assert.equal(deliveredOnB.username, 'ليلى_عنقود');

    // Join a fresh client on Node B and query syncRoomMessages to verify Redis history delta sync
    const lateJoinerNodeB = await connectAndJoin(nodeB.baseUrl, {
      username: 'زياد_مزامن',
      loginType: 'visitor',
      deviceFingerprint: 'fp-cluster-ziad-1'
    });
    openSockets.push(lateJoinerNodeB.socket);

    const querySince = (deliveredOnB.timestamp || Date.now()) - 10_000;
    let foundInNodeBHistory = false;
    const syncDeadline = Date.now() + 4000;

    while (Date.now() < syncDeadline) {
      const syncResult = await new Promise<{ messages: RoomMessagePayload[] }>((resolve) => {
        lateJoinerNodeB.socket.emit(
          'syncRoomMessages',
          { roomId: 'الغرفة العامة', lastTimestamp: querySince },
          (res: { messages: RoomMessagePayload[] }) => resolve(res)
        );
      });
      if (Array.isArray(syncResult.messages) && syncResult.messages.some((m) => m.id === sendAck.id || m.text === uniqueText)) {
        foundInNodeBHistory = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    assert.equal(foundInNodeBHistory, true, 'Expected message sent on Node A to sync into Node B chatHistory via Redis');

    // 5. Voice mic slot taken on Node A replicates to Node B via Redis Pub/Sub & hash
    const micUpdateOnBPromise = waitForEvent<MicSlotPayload[]>(
      listenerNodeB.socket,
      'micSlotsUpdated',
      (slots) => Array.isArray(slots) && slots.some((s) => s.slotNumber === 1 && s.user?.username === 'ليلى_عنقود')
    );

    const takeMicAck = await new Promise<{ ok: boolean; error?: string; slotNumber?: number }>((resolve) => {
      senderNodeA.socket.emit(
        'takeMic',
        { slotNumber: 1 },
        (res: { ok: boolean; error?: string; slotNumber?: number }) => resolve(res)
      );
    });
    assert.equal(takeMicAck.ok, true, `Expected takeMic ack ok on Node A, got ${JSON.stringify(takeMicAck)}`);
    assert.equal(takeMicAck.slotNumber, 1);

    const replicatedSlotsOnB = await micUpdateOnBPromise;
    const slot1 = replicatedSlotsOnB.find((s) => s.slotNumber === 1);
    assert.equal(slot1?.user?.username, 'ليلى_عنقود', 'Expected Node B to receive voice slot 1 update from Node A');
  });

  await t.test('5. Cross-node 1-on-1 private call signaling, audio fallback chunk, and end/call-log sync across Node A and Node B', async () => {
    const callerNodeA = await connectAndJoin(nodeA.baseUrl, {
      username: 'ليلى_عنقود',
      loginType: 'member',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-call-a1'
    });
    const calleeNodeB = await connectAndJoin(nodeB.baseUrl, {
      username: 'طارق_عنقود',
      loginType: 'register',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-call-b1'
    });
    openSockets.push(callerNodeA.socket, calleeNodeB.socket);

    // Wait briefly so Node B presence replicates to Node A via Redis presence sync
    await new Promise((r) => setTimeout(r, 300));

    const initiatedPromise = waitForEvent<{ callId: string; toUsername?: string }>(
      callerNodeA.socket,
      'pmCallInitiated',
      (p) => Boolean(p?.callId && p.toUsername === 'طارق_عنقود')
    );
    const incomingOnBPromise = waitForEvent<{ callId: string; fromUser: { username: string }; callType: string }>(
      calleeNodeB.socket,
      'pmIncomingCall',
      (p) => Boolean(p?.callId && p.fromUser?.username === 'ليلى_عنقود')
    );

    callerNodeA.socket.emit('pmCallOffer', {
      toUsername: 'طارق_عنقود',
      callType: 'audio'
    });

    const [initiated, incoming] = await Promise.all([initiatedPromise, incomingOnBPromise]);
    assert.equal(incoming.callId, initiated.callId);
    assert.equal(incoming.callType, 'audio');

    const acceptedOnAPromise = waitForEvent<{ callId: string; responderUsername?: string }>(
      callerNodeA.socket,
      'pmCallAccepted',
      (p) => p?.callId === initiated.callId && p.responderUsername === 'طارق_عنقود'
    );
    calleeNodeB.socket.emit('pmCallAnswer', {
      callId: initiated.callId,
      toUsername: 'ليلى_عنقود',
      accepted: true
    });
    const acceptedOnA = await acceptedOnAPromise;
    assert.equal(acceptedOnA.callId, initiated.callId);

    const signalOnBPromise = waitForEvent<{ fromUsername: string; data: { callId?: string; type?: string } }>(
      calleeNodeB.socket,
      'pmCallSignal',
      (p) => p?.fromUsername === 'ليلى_عنقود' && p?.data?.type === 'cluster-offer'
    );
    callerNodeA.socket.emit('pmCallSignal', {
      toUsername: 'طارق_عنقود',
      data: { callId: initiated.callId, type: 'cluster-offer' }
    });
    const signalOnB = await signalOnBPromise;
    assert.equal(signalOnB.data.callId, initiated.callId);

    const audioOnAPromise = waitForEvent<{ callId: string; fromUsername: string; pcmBase64: string }>(
      callerNodeA.socket,
      'pmCallAudioChunk',
      (p) => p?.callId === initiated.callId && p?.fromUsername === 'طارق_عنقود'
    );
    calleeNodeB.socket.emit('pmCallAudioChunk', {
      callId: initiated.callId,
      sampleRate: 16000,
      pcmBase64: 'AAAA'
    });
    const audioOnA = await audioOnAPromise;
    assert.equal(audioOnA.pcmBase64, 'AAAA');

    const endedOnAPromise = waitForEvent<{ callId?: string; fromUsername?: string }>(
      callerNodeA.socket,
      'pmCallEnded',
      (p) => p?.callId === initiated.callId
    );
    const endedOnBPromise = waitForEvent<{ callId?: string }>(
      calleeNodeB.socket,
      'pmCallEnded',
      (p) => p?.callId === initiated.callId
    );
    calleeNodeB.socket.emit('pmCallEnd', {
      callId: initiated.callId,
      callType: 'audio'
    });
    await Promise.all([endedOnAPromise, endedOnBPromise]);
  });

  await t.test('6. Cross-node live broadcast and Watch Together state sync across Node A and Node B', async () => {
    const adminPass = 'ClusterAdmin!999';
    for (const targetUrl of [nodeA.baseUrl, nodeB.baseUrl]) {
      const claimRes = await fetch(`${targetUrl}/api/auth/claim-admin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: targetUrl,
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ password: adminPass })
      });
      assert.equal(claimRes.status, 200);
    }

    const adminNodeA = await connectAndJoin(nodeA.baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPass,
      deviceFingerprint: 'fp-cluster-admin-a'
    });
    const viewerNodeB = await connectAndJoin(nodeB.baseUrl, {
      username: 'شاهد_عنقود',
      loginType: 'visitor',
      deviceFingerprint: 'fp-cluster-viewer-b'
    });
    openSockets.push(adminNodeA.socket, viewerNodeB.socket);

    // A) Live Broadcast started on Node A is discovered and joined from Node B
    const liveStartedOnBPromise = waitForEvent<{ broadcasterUsername: string; room: string }>(
      viewerNodeB.socket,
      'liveBroadcastStarted',
      (b) => b?.broadcasterUsername === 'admin' && b?.room === 'الغرفة العامة'
    );
    const startAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      adminNodeA.socket.emit(
        'startLiveBroadcast',
        { room: 'الغرفة العامة', title: 'بث عنقودي مشترك' },
        (res: { ok: boolean; error?: string }) => resolve(res)
      );
    });
    assert.equal(startAck.ok, true, `Expected startLiveBroadcast ok, got ${JSON.stringify(startAck)}`);
    await liveStartedOnBPromise;

    // Wait briefly for Redis live broadcast upsert to apply on Node B
    let fetchedOnB: { broadcasterUsername?: string } | null = null;
    const liveDeadline = Date.now() + 3000;
    while (Date.now() < liveDeadline) {
      const currentLivePromise = waitForEvent<{ broadcasterUsername?: string } | null>(
        viewerNodeB.socket,
        'currentLiveBroadcast'
      );
      viewerNodeB.socket.emit('getLiveBroadcast', {});
      fetchedOnB = await currentLivePromise;
      if (fetchedOnB?.broadcasterUsername === 'admin') break;
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.equal(fetchedOnB?.broadcasterUsername, 'admin', 'Expected Node B to see active live broadcast from Node A');

    const viewerJoinedOnAPromise = waitForEvent<{ viewerUsername: string }>(
      adminNodeA.socket,
      'liveViewerJoined',
      (p) => p?.viewerUsername === 'شاهد_عنقود'
    );
    viewerNodeB.socket.emit('joinLiveViewer', {});
    await viewerJoinedOnAPromise;

    // Live WebRTC signaling from Node B viewer -> Node A broadcaster
    const liveSigOnAPromise = waitForEvent<{ senderUsername: string; signal: { kind?: string } }>(
      adminNodeA.socket,
      'liveSignal',
      (p) => p?.senderUsername === 'شاهد_عنقود' && p?.signal?.kind === 'viewer-ready'
    );
    viewerNodeB.socket.emit('liveSignal', {
      targetId: adminNodeA.socket.id,
      signal: { kind: 'viewer-ready' }
    });
    const liveSigOnA = await liveSigOnAPromise;
    assert.equal(liveSigOnA.signal.kind, 'viewer-ready');

    const liveEndedOnBPromise = waitForEvent<{ room: string }>(
      viewerNodeB.socket,
      'liveBroadcastEnded',
      (p) => p?.room === 'الغرفة العامة'
    );
    adminNodeA.socket.emit('endLiveBroadcast', {});
    await liveEndedOnBPromise;

    // B) Watch Together started on Node A hydrates for a late-joiner on Node B and can be pulled from Node B
    const wtStartedOnB = waitForEvent<{ videoId: string; hostUsername?: string }>(
      viewerNodeB.socket,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'dQw4w9WgXcQ' && st?.hostUsername === 'admin'
    );
    adminNodeA.socket.emit('syncWatchTogether', {
      videoId: 'dQw4w9WgXcQ',
      title: 'بث جماعي عنقودي',
      isPlaying: true,
      positionSeconds: 12
    });
    await wtStartedOnB;

    // Late joiner connecting to Node B receives active Watch Together state on joinRoom
    const lateJoinerB = await connectAndJoin(nodeB.baseUrl, {
      username: 'متاخر_مشاهدة',
      loginType: 'visitor',
      deviceFingerprint: 'fp-cluster-wt-late-b'
    });
    openSockets.push(lateJoinerB.socket);
    const hydratedStateOnB = await waitForEvent<{ videoId: string }>(
      lateJoinerB.socket,
      'watchTogetherUpdated',
      (st) => st?.videoId === 'dQw4w9WgXcQ'
    );
    assert.equal(hydratedStateOnB.videoId, 'dQw4w9WgXcQ');

    // Admin connecting on Node B pulls Watch Together -> clears it on Node A as well
    const adminNodeB = await connectAndJoin(nodeB.baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPass,
      deviceFingerprint: 'fp-cluster-admin-b'
    });
    openSockets.push(adminNodeB.socket);

    const wtResetOnAPromise = waitForEvent<{ videoId: string }>(
      adminNodeA.socket,
      'watchTogetherUpdated',
      (st) => st?.videoId === ''
    );
    adminNodeB.socket.emit('pullWatchTogether');
    const wtResetOnA = await wtResetOnAPromise;
    assert.equal(wtResetOnA.videoId, '');
  });

  await t.test('7. Cross-node moderation enforcement, raise-hand queue, room polls, pinned messages, settings, likes & offline PMs sync via Redis', async () => {
    const waitStep = <T>(sock: Socket, event: string, label: string, pred: (p: T) => boolean = () => true) =>
      waitForEvent<T>(sock, event, pred, 4000).catch((err: unknown) => {
        throw new Error(`[Step ${label}] ${err instanceof Error ? err.message : String(err)}`);
      });

    const adminPass = 'ClusterAdmin!999';
    const modA = await connectAndJoin(nodeA!.baseUrl, {
      username: 'admin',
      loginType: 'member',
      password: adminPass,
      deviceFingerprint: 'fp-cluster-t7-admin-a'
    });
    const memberB = await connectAndJoin(nodeB!.baseUrl, {
      username: 'فهد_عنقود',
      loginType: 'register',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-t7-fahad-b'
    });
    openSockets.push(modA.socket, memberB.socket);

    await new Promise((r) => setTimeout(r, 250));

    // A) Raise hand requested on Node B appears on Node A and approval reaches Node B
    const queueUpdatedOnAPromise = waitStep<{ room: string; queue: Array<{ username: string }> }>(
      modA.socket,
      'raiseHandQueueUpdated',
      '7A-raiseHandQueueUpdated',
      (p) => p?.room === 'الغرفة العامة' && Array.isArray(p.queue) && p.queue.some((q) => q.username === 'فهد_عنقود')
    );
    memberB.socket.emit('requestMicRaiseHand');
    await queueUpdatedOnAPromise;

    await new Promise((r) => setTimeout(r, 150));
    const approvedOnBPromise = waitStep<{ room: string; by: string }>(
      memberB.socket,
      'raiseHandApproved',
      '7A-raiseHandApproved',
      (p) => p?.room === 'الغرفة العامة' && p?.by === 'admin'
    );
    modA.socket.emit('approveRaiseHand', { targetUsername: 'فهد_عنقود' });
    await approvedOnBPromise;

    // B) Room poll created on Node A is voted on Node B and updates tally on Node A
    const pollCreatedOnBPromise = waitStep<{ room: string; polls: Array<{ id: string; question: string; options: Array<{ id: string; voters: string[] }> }> }>(
      memberB.socket,
      'roomPollsUpdated',
      '7B-pollCreated',
      (p) => p?.room === 'الغرفة العامة' && p.polls.some((pl) => pl.question === 'استطلاع العنقود')
    );
    modA.socket.emit('createRoomPoll', {
      question: 'استطلاع العنقود',
      options: ['نعم', 'لا'],
      durationMinutes: 10
    });
    const pollPayloadB = await pollCreatedOnBPromise;
    const createdPoll = pollPayloadB.polls.find((pl) => pl.question === 'استطلاع العنقود');
    assert.ok(createdPoll && createdPoll.options.length === 2);

    const pollVotedOnAPromise = waitStep<{ room: string; polls: Array<{ id: string; options: Array<{ id: string; voters: string[] }> }> }>(
      modA.socket,
      'roomPollsUpdated',
      '7B-pollVoted',
      (p) => p?.polls?.some((pl) => pl.id === createdPoll.id && pl.options[0].voters.includes('فهد_عنقود'))
    );
    memberB.socket.emit('voteRoomPoll', {
      pollId: createdPoll.id,
      optionId: createdPoll.options[0].id
    });
    await pollVotedOnAPromise;

    // C) Room settings & pinned message created on Node A sync into Node B for late joiner
    const pinText = `رسالة مثبتة عنقودية ${Date.now()}`;
    const pinMsgOnAPromise = waitStep<RoomMessagePayload>(
      modA.socket,
      'message',
      '7C-pinMsgSent',
      (m) => m.text === pinText && m.username === 'admin'
    );
    modA.socket.emit('chatMessage', { text: pinText, clientTempId: `pin-tmp-${Date.now()}` });
    const pinMsg = await pinMsgOnAPromise;

    const pinnedOnBPromise = waitStep<{ id: string; text: string } | null>(
      memberB.socket,
      'roomPinnedMessageUpdated',
      '7C-pinnedOnB',
      (p) => Boolean(p && p.id === pinMsg.id)
    );
    modA.socket.emit('pinRoomMessage', { messageId: pinMsg.id });
    await pinnedOnBPromise;

    const settingsOnBPromise = waitStep<{ room: string; settings: { slowModeSeconds?: number } }>(
      memberB.socket,
      'roomSettingsUpdated',
      '7C-settingsOnB',
      (p) => p?.room === 'الغرفة العامة' && p?.settings?.slowModeSeconds === 5
    );
    modA.socket.emit('updateRoomDetails', { roomId: 'الغرفة العامة', slowModeSeconds: 5 });
    await settingsOnBPromise;

    await new Promise((r) => setTimeout(r, 200));

    // Late joiner on Node B should observe synced settings on joinRoom
    const lateJoinerSock = createSocketClient(nodeB!.baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    openSockets.push(lateJoinerSock);
    await new Promise<void>((resolve, reject) => {
      lateJoinerSock.once('connect', () => resolve());
      lateJoinerSock.once('connect_error', reject);
    });
    const hydratedSettingsPromise = waitStep<{ room: string; settings: { slowModeSeconds?: number } }>(
      lateJoinerSock,
      'roomSettingsUpdated',
      '7C-hydratedSettingsOnB',
      (p) => p?.room === 'الغرفة العامة' && p?.settings?.slowModeSeconds === 5
    );
    const lateJoinSuccessPromise = waitStep<LoginSuccessPayload>(lateJoinerSock, 'loginSuccess', '7C-lateJoinSuccess');
    lateJoinerSock.emit('joinRoom', {
      username: 'سامي_متابع',
      room: 'الغرفة العامة',
      loginType: 'visitor',
      deviceFingerprint: 'fp-cluster-t7-sami-b'
    });
    await lateJoinSuccessPromise;
    const hydratedSettings = await hydratedSettingsPromise;
    assert.equal(hydratedSettings.settings.slowModeSeconds, 5);
    lateJoinerSock.disconnect();

    // D) Profile like sent on Node A syncs likes & cooldown to Node B
    const likeUpdatedOnBPromise = waitStep<{ username: string; likes: number }>(
      memberB.socket,
      'userLikesUpdated',
      '7D-userLikesUpdated',
      (p) => p?.username === 'فهد_عنقود' && Number(p.likes) >= 1
    );
    modA.socket.emit('likeUserProfile', { targetUsername: 'فهد_عنقود' });
    const likedPayload = await likeUpdatedOnBPromise;
    assert.ok(likedPayload.likes >= 1);

    // E) Offline PM sent on Node A for an offline recipient is queued in Redis and delivered when recipient joins Node B
    const offlinePmText = `رسالة أوفلاين عنقودية ${Date.now()}`;
    const sendOffAck = await new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('[Step 7E] privateMessage ack timed out')), 4000);
      t.unref?.();
      modA.socket.emit(
        'privateMessage',
        {
          toId: 'offline-نورة_اوفلاين',
          toUsername: 'نورة_اوفلاين',
          text: offlinePmText
        },
        (res: { ok: boolean; error?: string }) => {
          clearTimeout(t);
          resolve(res);
        }
      );
    });
    assert.equal(sendOffAck.ok, true, `Expected offline privateMessage ack ok, got ${JSON.stringify(sendOffAck)}`);
    await new Promise((r) => setTimeout(r, 250));

    const offTargetSock = createSocketClient(nodeB!.baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    openSockets.push(offTargetSock);
    await new Promise<void>((resolve, reject) => {
      offTargetSock.once('connect', () => resolve());
      offTargetSock.once('connect_error', reject);
    });
    const offlinePmBatchPromise = waitStep<Array<{ text: string; fromUsername: string }>>(
      offTargetSock,
      'offlinePrivateMessages',
      '7E-offlinePrivateMessages',
      (list) => Array.isArray(list) && list.some((pm) => pm?.text === offlinePmText)
    );
    const offJoinSuccessPromise = waitStep<LoginSuccessPayload>(offTargetSock, 'loginSuccess', '7E-offJoinSuccess');
    offTargetSock.emit('joinRoom', {
      username: 'نورة_اوفلاين',
      room: 'الغرفة العامة',
      loginType: 'register',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-t7-noura-reg'
    });
    await offJoinSuccessPromise;
    const receivedOfflineBatchOnB = await offlinePmBatchPromise;
    assert.ok(receivedOfflineBatchOnB.some((pm) => pm.text === offlinePmText));

    // F) Ban executed on Node A immediately kicks active socket on Node B and blocks reconnect on Node B; unban restores access
    const kickedOnBPromise = waitStep<{ reason?: string }>(
      memberB.socket,
      'kickedByAdmin',
      '7F-kickedOnB'
    );
    modA.socket.emit('manualBan', {
      username: 'فهد_عنقود',
      reason: 'اختبار حظر عنقودي فوري'
    });
    await kickedOnBPromise;

    await new Promise((r) => setTimeout(r, 250));

    // Attempt reconnect on Node B -> expect loginError
    const blockedSock = createSocketClient(nodeB!.baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: 8000
    });
    openSockets.push(blockedSock);
    await new Promise<void>((resolve, reject) => {
      blockedSock.once('connect', () => resolve());
      blockedSock.once('connect_error', reject);
    });
    const rejectedLoginPromise = waitStep<string>(blockedSock, 'loginError', '7F-rejectedLoginOnB');
    blockedSock.emit('joinRoom', {
      username: 'فهد_عنقود',
      room: 'الغرفة العامة',
      loginType: 'member',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-t7-fahad-b'
    });
    const banErrMsg = await rejectedLoginPromise;
    assert.ok(banErrMsg.length > 0, 'Expected banned user to be rejected on Node B');
    blockedSock.disconnect();

    // Unban on Node A and confirm Node B allows reconnect again
    const unbannedAlertPromise = waitStep<string>(
      modA.socket,
      'systemAlert',
      '7F-unbannedAlert',
      (msg) => typeof msg === 'string' && msg.includes('رفع الحظر')
    );
    modA.socket.emit('adminAction', {
      action: 'unban',
      targetUsername: 'فهد_عنقود'
    });
    await unbannedAlertPromise;

    await new Promise((r) => setTimeout(r, 250));
    const rejoinedAfterUnban = await connectAndJoin(nodeB!.baseUrl, {
      username: 'فهد_عنقود',
      loginType: 'member',
      password: 'ClusterPassword123!',
      deviceFingerprint: 'fp-cluster-t7-fahad-b'
    });
    openSockets.push(rejoinedAfterUnban.socket);
    assert.equal(rejoinedAfterUnban.loginData.user.username, 'فهد_عنقود');
  });
});
