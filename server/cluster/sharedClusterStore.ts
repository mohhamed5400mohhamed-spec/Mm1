import crypto from 'crypto';
import { createClient } from 'redis';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server as SocketIOServer } from 'socket.io';

export interface SessionRevocationClusterEvent {
  originInstanceId: string;
  ts: number;
  sessionToken?: string;
  username?: string;
  bumpVersion?: boolean;
  excludeToken?: string;
}

export interface ClusterSessionSyncEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'delete';
  sessionToken: string;
  session?: Record<string, unknown>;
}

export interface ClusterPresenceSyncEvent {
  originInstanceId: string;
  ts: number;
  users: Array<Record<string, unknown>>;
}

export interface ClusterRoomsSyncEvent {
  originInstanceId: string;
  ts: number;
  rooms: Array<Record<string, unknown>>;
}

export interface ClusterFloodPenaltyEvent {
  originInstanceId: string;
  ts: number;
  op: 'ban' | 'clear';
  identifier: string;
  until: number;
}

export interface ClusterBroadcastEvent {
  originInstanceId: string;
  ts: number;
  type: string;
  payload: Record<string, unknown>;
}

export interface ClusterVoiceSlotItem {
  slotNumber: number;
  user: Record<string, unknown> | null;
}

export interface ClusterVoiceSlotsSyncEvent {
  originInstanceId: string;
  ts: number;
  room: string;
  slots: ClusterVoiceSlotItem[];
}

export interface ClusterRoomMessageDeltaEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'edit' | 'delete' | 'clearRoom' | 'reaction';
  room: string;
  message?: Record<string, unknown>;
  messageId?: string;
  newText?: string;
  isEdited?: boolean;
  showNotice?: boolean;
  deletedBy?: string;
  deletedByRole?: string;
  reactions?: Record<string, number>;
  reactionUsers?: Record<string, string[]>;
}

export interface ClusterLiveBroadcastRecord {
  broadcasterId: string;
  broadcasterUsername: string;
  broadcasterDisplayName?: string;
  broadcasterAvatar?: string;
  broadcasterFlag?: string;
  room: string;
  title: string;
  startedAt: number;
  viewers: string[];
}

export interface ClusterLiveBroadcastSyncEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'delete' | 'viewerJoin' | 'viewerLeave';
  room: string;
  broadcast?: ClusterLiveBroadcastRecord;
  broadcasterUsername?: string;
  viewerId?: string;
}

export interface ClusterWatchTogetherSyncEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'delete' | 'pullCooldown';
  room?: string;
  state?: Record<string, unknown>;
  usernameLower?: string;
  until?: number;
}

export interface ClusterPrivateCallRecord {
  callId: string;
  callerSocketId: string;
  callerUsername: string;
  calleeSocketId: string;
  calleeUsername: string;
  callType: 'audio' | 'video';
  accepted: boolean;
  createdAt: number;
  acceptedAt?: number;
}

export interface ClusterPrivateCallSyncEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'delete' | 'callLogged';
  callId: string;
  call?: ClusterPrivateCallRecord;
}

export interface ClusterRoomFieldSyncEvent<T = unknown> {
  originInstanceId: string;
  ts: number;
  room: string;
  data: T | null;
}

export interface ClusterChallengeSyncEvent {
  originInstanceId: string;
  ts: number;
  op: 'upsert' | 'delete';
  challengeId: string;
  challenge?: Record<string, unknown>;
}

export interface ClusterModerationSnapshot {
  bannedRecords: Record<string, Record<string, unknown>>;
  mutedRecords: Record<string, Record<string, unknown>>;
  jailedRecords: Record<string, Record<string, unknown>>;
  kickedCooldowns: Record<string, number>;
}

export interface ClusterModerationSyncEvent {
  originInstanceId: string;
  ts: number;
  snapshot: ClusterModerationSnapshot;
}

export interface ClusterPrivateSocialSyncEvent {
  originInstanceId: string;
  ts: number;
  op:
    | 'offlinePm'
    | 'pmHistoryAdd'
    | 'pmHistoryEdit'
    | 'pmHistoryDelete'
    | 'pmHistoryClear'
    | 'pmHistoryRead'
    | 'userLikes';
  usernameLower?: string;
  messages?: Array<Record<string, unknown>>;
  pairKey?: string;
  message?: Record<string, unknown>;
  messageId?: string;
  newText?: string;
  readerUsername?: string;
  targetUsername?: string;
  username?: string;
  likes?: number;
  cooldownKey?: string;
  cooldownTs?: number;
}

export interface ClusterStatusSnapshot {
  instanceId: string;
  clusterMode: 'redis' | 'standalone';
  redisConfigured: boolean;
  redisConnected: boolean;
  adapterAttached: boolean;
  remoteInstances: number;
  remoteUsersCount: number;
}

export interface ClusterRedisClientLike {
  isOpen?: boolean;
  isReady?: boolean;
  connect(): Promise<unknown>;
  quit(): Promise<unknown>;
  disconnect?: () => unknown;
  destroy?: () => void;
  incr(key: string): Promise<number>;
  pExpire(key: string, milliseconds: number): Promise<unknown>;
  set?: (key: string, value: string, options?: { PX?: number; EX?: number }) => Promise<unknown>;
  get?: (key: string) => Promise<string | null>;
  del?: (key: string) => Promise<number>;
  hSet?: (key: string, field: string, value: string) => Promise<number>;
  hGet?: (key: string, field: string) => Promise<string | null>;
  hGetAll?: (key: string) => Promise<Record<string, string>>;
  hDel?: (key: string, field: string) => Promise<number>;
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, listener: (message: string, channel: string) => void): Promise<unknown>;
  duplicate(): ClusterRedisClientLike;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface SharedClusterStoreOptions {
  instanceId?: string;
  keyPrefix?: string;
  createRedisClient?: (url: string) => ClusterRedisClientLike;
}

const REVOCATION_CHANNEL = 'hassanpro:cluster:session-revocation';
const BROADCAST_CHANNEL = 'hassanpro:cluster:events';
const SESSION_SYNC_CHANNEL = 'hassanpro:cluster:session-sync';
const PRESENCE_SYNC_CHANNEL = 'hassanpro:cluster:presence-sync';
const ROOMS_SYNC_CHANNEL = 'hassanpro:cluster:rooms-sync';
const FLOOD_SYNC_CHANNEL = 'hassanpro:cluster:flood-sync';
const VOICE_SLOTS_SYNC_CHANNEL = 'hassanpro:cluster:voice-slots-sync';
const ROOM_MESSAGES_SYNC_CHANNEL = 'hassanpro:cluster:room-messages-sync';
const LIVE_BROADCAST_SYNC_CHANNEL = 'hassanpro:cluster:live-broadcast-sync';
const WATCH_TOGETHER_SYNC_CHANNEL = 'hassanpro:cluster:watch-together-sync';
const PRIVATE_CALLS_SYNC_CHANNEL = 'hassanpro:cluster:private-calls-sync';
const RAISE_HAND_SYNC_CHANNEL = 'hassanpro:cluster:raise-hand-sync';
const ROOM_POLLS_SYNC_CHANNEL = 'hassanpro:cluster:room-polls-sync';
const ROOM_PINNED_SYNC_CHANNEL = 'hassanpro:cluster:room-pinned-sync';
const ROOM_SETTINGS_SYNC_CHANNEL = 'hassanpro:cluster:room-settings-sync';
const QUIZ_SYNC_CHANNEL = 'hassanpro:cluster:quiz-sync';
const CHALLENGES_SYNC_CHANNEL = 'hassanpro:cluster:challenges-sync';
const MODERATION_SYNC_CHANNEL = 'hassanpro:cluster:moderation-sync';
const PRIVATE_SOCIAL_SYNC_CHANNEL = 'hassanpro:cluster:private-social-sync';

const SESSIONS_HASH_KEY = 'hassanpro:cluster:sessions';
const PRESENCE_HASH_KEY = 'hassanpro:cluster:presence';
const ROOMS_STATE_KEY = 'hassanpro:cluster:rooms';
const VOICE_SLOTS_HASH_KEY = 'hassanpro:cluster:voice-slots';
const ROOM_MESSAGES_STATE_KEY = 'hassanpro:cluster:recent-messages';
const LIVE_BROADCASTS_HASH_KEY = 'hassanpro:cluster:live-broadcasts';
const WATCH_TOGETHER_HASH_KEY = 'hassanpro:cluster:watch-together';
const PRIVATE_CALLS_HASH_KEY = 'hassanpro:cluster:private-calls';
const RAISE_HAND_HASH_KEY = 'hassanpro:cluster:raise-hand';
const ROOM_POLLS_HASH_KEY = 'hassanpro:cluster:room-polls';
const ROOM_PINNED_HASH_KEY = 'hassanpro:cluster:room-pinned';
const ROOM_SETTINGS_HASH_KEY = 'hassanpro:cluster:room-settings';
const QUIZ_HASH_KEY = 'hassanpro:cluster:quiz';
const CHALLENGES_HASH_KEY = 'hassanpro:cluster:challenges';
const MODERATION_STATE_KEY = 'hassanpro:cluster:moderation';
const OFFLINE_PM_HASH_KEY = 'hassanpro:cluster:offline-pm';
const LIKE_COOLDOWN_HASH_KEY = 'hassanpro:cluster:like-cooldown';

export class SharedClusterStore {
  public readonly instanceId: string;
  private readonly keyPrefix: string;
  private readonly createRedisClient: (url: string) => ClusterRedisClientLike;

  private redisUrl = '';
  private redisConfigured = false;
  private redisConnected = false;
  private adapterAttached = false;

  private pubClient: ClusterRedisClientLike | null = null;
  private subClient: ClusterRedisClientLike | null = null;

  private readonly localRateLimitMap = new Map<string, { count: number; resetAt: number }>();
  private readonly revocationListeners = new Set<(event: SessionRevocationClusterEvent) => void>();
  private readonly sessionSyncListeners = new Set<(event: ClusterSessionSyncEvent) => void>();
  private readonly presenceSyncListeners = new Set<(users: Array<Record<string, unknown>>) => void>();
  private readonly roomsSyncListeners = new Set<(rooms: Array<Record<string, unknown>>) => void>();
  private readonly floodPenaltyListeners = new Set<(event: ClusterFloodPenaltyEvent) => void>();
  private readonly voiceSlotsSyncListeners = new Set<(event: ClusterVoiceSlotsSyncEvent) => void>();
  private readonly roomMessageListeners = new Set<(event: ClusterRoomMessageDeltaEvent) => void>();
  private readonly liveBroadcastListeners = new Set<(event: ClusterLiveBroadcastSyncEvent) => void>();
  private readonly watchTogetherListeners = new Set<(event: ClusterWatchTogetherSyncEvent) => void>();
  private readonly privateCallListeners = new Set<(event: ClusterPrivateCallSyncEvent) => void>();
  private readonly raiseHandListeners = new Set<(event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void>();
  private readonly roomPollsListeners = new Set<(event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void>();
  private readonly roomPinnedListeners = new Set<(event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void>();
  private readonly roomSettingsListeners = new Set<(event: ClusterRoomFieldSyncEvent<Record<string, unknown>>) => void>();
  private readonly roomQuizListeners = new Set<(event: ClusterRoomFieldSyncEvent<Record<string, unknown>>) => void>();
  private readonly challengeListeners = new Set<(event: ClusterChallengeSyncEvent) => void>();
  private readonly moderationListeners = new Set<(event: ClusterModerationSyncEvent) => void>();
  private readonly privateSocialListeners = new Set<(event: ClusterPrivateSocialSyncEvent) => void>();
  private readonly broadcastListeners = new Map<
    string,
    Set<(payload: Record<string, unknown>, event: ClusterBroadcastEvent) => void>
  >();

  // Peer-node presence cache keyed by remote instanceId
  private readonly remotePresenceByInstance = new Map<string, { ts: number; users: Array<Record<string, unknown>> }>();

  constructor(options: SharedClusterStoreOptions = {}) {
    this.instanceId = options.instanceId || crypto.randomBytes(6).toString('hex');
    this.keyPrefix = options.keyPrefix || 'hassanpro:rl:';
    this.createRedisClient =
      options.createRedisClient ||
      ((url: string) =>
        createClient({
          url,
          socket: {
            connectTimeout: 5000,
            reconnectStrategy: (retries: number) => Math.min(retries * 250, 5000)
          }
        }) as unknown as ClusterRedisClientLike);
  }

  public async connect(redisUrl?: string): Promise<boolean> {
    const trimmedUrl = (redisUrl || process.env.REDIS_URL || '').trim();
    if (!trimmedUrl) {
      this.redisUrl = '';
      this.redisConfigured = false;
      this.redisConnected = false;
      return false;
    }

    if (this.redisConnected && this.pubClient && this.subClient && this.redisUrl === trimmedUrl) {
      return true;
    }

    await this.shutdown();

    this.redisUrl = trimmedUrl;
    this.redisConfigured = true;

    try {
      const pub = this.createRedisClient(trimmedUrl);
      const sub = pub.duplicate();

      pub.on('error', (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.redisConnected) {
          console.warn(`⚠️ [ClusterRedis:pub] Error on instance ${this.instanceId}: ${msg}`);
        }
        this.redisConnected = false;
      });
      pub.on('ready', () => {
        this.redisConnected = true;
      });

      sub.on('error', (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.redisConnected) {
          console.warn(`⚠️ [ClusterRedis:sub] Error on instance ${this.instanceId}: ${msg}`);
        }
      });

      await Promise.all([pub.connect(), sub.connect()]);

      this.pubClient = pub;
      this.subClient = sub;
      this.redisConnected = true;

      await Promise.all([
        sub.subscribe(`${this.keyPrefix}${REVOCATION_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRevocation(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${BROADCAST_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingBroadcast(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${SESSION_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingSessionSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${PRESENCE_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingPresenceSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${ROOMS_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomsSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${FLOOD_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingFloodPenalty(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${VOICE_SLOTS_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingVoiceSlotsSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${ROOM_MESSAGES_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomMessageDelta(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${LIVE_BROADCAST_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingLiveBroadcastSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${WATCH_TOGETHER_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingWatchTogetherSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${PRIVATE_CALLS_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingPrivateCallSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${RAISE_HAND_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomFieldSync(rawMsg, this.raiseHandListeners, 'RaiseHand');
        }),
        sub.subscribe(`${this.keyPrefix}${ROOM_POLLS_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomFieldSync(rawMsg, this.roomPollsListeners, 'RoomPolls');
        }),
        sub.subscribe(`${this.keyPrefix}${ROOM_PINNED_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomFieldSync(rawMsg, this.roomPinnedListeners, 'RoomPinned');
        }),
        sub.subscribe(`${this.keyPrefix}${ROOM_SETTINGS_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomFieldSync(rawMsg, this.roomSettingsListeners, 'RoomSettings');
        }),
        sub.subscribe(`${this.keyPrefix}${QUIZ_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingRoomFieldSync(rawMsg, this.roomQuizListeners, 'RoomQuiz');
        }),
        sub.subscribe(`${this.keyPrefix}${CHALLENGES_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingChallengeSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${MODERATION_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingModerationSync(rawMsg);
        }),
        sub.subscribe(`${this.keyPrefix}${PRIVATE_SOCIAL_SYNC_CHANNEL}`, (rawMsg: string) => {
          this.handleIncomingPrivateSocialSync(rawMsg);
        })
      ]);

      await this.hydrateRemotePresenceSnapshot().catch(() => {});

      return true;
    } catch (err) {
      console.warn(
        '⚠️ [ClusterStore] Redis unavailable, falling back to standalone mode:',
        err instanceof Error ? err.message : String(err)
      );
      await this.closeClientsOnly();
      this.redisConnected = false;
      return false;
    }
  }

  public attachSocketAdapter(io: SocketIOServer): boolean {
    if (!this.redisConnected || !this.pubClient || !this.subClient) {
      this.adapterAttached = false;
      return false;
    }
    try {
      io.adapter(
        createAdapter(
          this.pubClient as unknown as Parameters<typeof createAdapter>[0],
          this.subClient as unknown as Parameters<typeof createAdapter>[1]
        )
      );
      this.adapterAttached = true;
      return true;
    } catch (err) {
      console.warn(
        '⚠️ [ClusterStore] Failed attaching Socket.IO Redis adapter:',
        err instanceof Error ? err.message : String(err)
      );
      this.adapterAttached = false;
      return false;
    }
  }

  public checkRateLimitSync(bucket: string, key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    const composite = `${bucket}:${key}`;
    const entry = this.localRateLimitMap.get(composite);
    if (entry && entry.resetAt > now) {
      if (entry.count >= maxRequests) return false;
      entry.count += 1;
      return true;
    }
    if (this.localRateLimitMap.size >= 5000) {
      for (const [k, v] of this.localRateLimitMap.entries()) {
        if (v.resetAt <= now) this.localRateLimitMap.delete(k);
      }
    }
    this.localRateLimitMap.set(composite, { count: 1, resetAt: now + windowMs });
    return true;
  }

  public async checkRateLimit(bucket: string, key: string, maxRequests: number, windowMs: number): Promise<boolean> {
    if (this.redisConnected && this.pubClient) {
      const redisKey = `${this.keyPrefix}${bucket}:${key}`;
      try {
        const count = await this.pubClient.incr(redisKey);
        if (count === 1) {
          await this.pubClient.pExpire(redisKey, windowMs);
        }
        return count <= maxRequests;
      } catch {
        // Fall through cleanly to local memory window on transient Redis failures
      }
    }
    return this.checkRateLimitSync(bucket, key, maxRequests, windowMs);
  }

  public pruneExpiredRateLimits(now = Date.now()): void {
    for (const [key, entry] of this.localRateLimitMap.entries()) {
      if (entry.resetAt <= now) {
        this.localRateLimitMap.delete(key);
      }
    }
    for (const [instId, snap] of this.remotePresenceByInstance.entries()) {
      if (now - snap.ts > 120_000) {
        this.remotePresenceByInstance.delete(instId);
      }
    }
  }

  // --- Distributed Flood Guard Sync ---

  public async reportFloodActivity(
    identifier: string,
    maxActionsInWindow: number,
    windowMs: number,
    penaltyMs: number
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !identifier) {
      return true;
    }
    try {
      const floodKey = `${this.keyPrefix}flood:${identifier}`;
      const count = await this.pubClient.incr(floodKey);
      if (count === 1) {
        await this.pubClient.pExpire(floodKey, windowMs);
      }
      if (count > maxActionsInWindow) {
        const until = Date.now() + penaltyMs;
        await this.publishFloodPenalty('ban', identifier, until);
        return false;
      }
      return true;
    } catch {
      return true;
    }
  }

  public async publishFloodPenalty(op: 'ban' | 'clear', identifier: string, until = 0): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !identifier) {
      return false;
    }
    const event: ClusterFloodPenaltyEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op,
      identifier,
      until
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${FLOOD_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public onFloodPenalty(handler: (event: ClusterFloodPenaltyEvent) => void): () => void {
    this.floodPenaltyListeners.add(handler);
    return () => {
      this.floodPenaltyListeners.delete(handler);
    };
  }

  // --- Distributed Active Sessions Store & Pub/Sub ---

  public async syncClusterSession(
    sessionToken: string,
    sessionData: Record<string, unknown>
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !sessionToken) {
      return false;
    }
    const serialized = JSON.stringify(sessionData);
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${SESSIONS_HASH_KEY}`, sessionToken, serialized);
      }
      const event: ClusterSessionSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        op: 'upsert',
        sessionToken,
        session: sessionData
      };
      await this.pubClient.publish(`${this.keyPrefix}${SESSION_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async deleteClusterSession(sessionToken: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !sessionToken) {
      return false;
    }
    try {
      if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${SESSIONS_HASH_KEY}`, sessionToken);
      }
      const event: ClusterSessionSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        op: 'delete',
        sessionToken
      };
      await this.pubClient.publish(`${this.keyPrefix}${SESSION_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterSessions<T = Record<string, unknown>>(): Promise<Record<string, T>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${SESSIONS_HASH_KEY}`);
      const parsed: Record<string, T> = {};
      for (const [token, jsonStr] of Object.entries(raw || {})) {
        try {
          parsed[token] = JSON.parse(jsonStr) as T;
        } catch {}
      }
      return parsed;
    } catch {
      return {};
    }
  }

  public async getClusterSession<T = Record<string, unknown>>(sessionToken: string): Promise<T | null> {
    if (!this.redisConnected || !this.pubClient || !sessionToken || typeof this.pubClient.hGet !== 'function') {
      return null;
    }
    try {
      const raw = await this.pubClient.hGet(`${this.keyPrefix}${SESSIONS_HASH_KEY}`, sessionToken);
      if (!raw) return null;
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  public onClusterSessionSync(handler: (event: ClusterSessionSyncEvent) => void): () => void {
    this.sessionSyncListeners.add(handler);
    return () => {
      this.sessionSyncListeners.delete(handler);
    };
  }

  // --- Distributed Live Users Presence Directory ---

  public async syncClusterPresence(localUsers: Array<Record<string, unknown>>): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    const ts = Date.now();
    const record = { ts, users: localUsers };
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(
          `${this.keyPrefix}${PRESENCE_HASH_KEY}`,
          this.instanceId,
          JSON.stringify(record)
        );
      }
      const event: ClusterPresenceSyncEvent = {
        originInstanceId: this.instanceId,
        ts,
        users: localUsers
      };
      await this.pubClient.publish(`${this.keyPrefix}${PRESENCE_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateRemotePresenceSnapshot(): Promise<void> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return;
    }
    try {
      const all = await this.pubClient.hGetAll(`${this.keyPrefix}${PRESENCE_HASH_KEY}`);
      const now = Date.now();
      for (const [instId, rawJson] of Object.entries(all || {})) {
        if (instId === this.instanceId) continue;
        try {
          const parsed = JSON.parse(rawJson) as { ts?: number; users?: Array<Record<string, unknown>> };
          if (parsed && typeof parsed.ts === 'number' && now - parsed.ts <= 120_000 && Array.isArray(parsed.users)) {
            this.remotePresenceByInstance.set(instId, { ts: parsed.ts, users: parsed.users });
          }
        } catch {}
      }
    } catch {}
  }

  public getRemotePresenceUsers<T = Record<string, unknown>>(maxStaleMs = 120_000): T[] {
    const now = Date.now();
    const out: T[] = [];
    for (const [instId, snap] of this.remotePresenceByInstance.entries()) {
      if (instId === this.instanceId) continue;
      if (now - snap.ts > maxStaleMs) {
        this.remotePresenceByInstance.delete(instId);
        continue;
      }
      for (const u of snap.users) {
        out.push(u as unknown as T);
      }
    }
    return out;
  }

  public onClusterPresenceSync(handler: (users: Array<Record<string, unknown>>) => void): () => void {
    this.presenceSyncListeners.add(handler);
    return () => {
      this.presenceSyncListeners.delete(handler);
    };
  }

  // --- Distributed Chat Rooms Sync ---

  public async syncClusterRooms(rooms: Array<Record<string, unknown>>): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    const ts = Date.now();
    try {
      if (typeof this.pubClient.set === 'function') {
        await this.pubClient.set(`${this.keyPrefix}${ROOMS_STATE_KEY}`, JSON.stringify(rooms));
      }
      const event: ClusterRoomsSyncEvent = {
        originInstanceId: this.instanceId,
        ts,
        rooms
      };
      await this.pubClient.publish(`${this.keyPrefix}${ROOMS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterRooms<T = Record<string, unknown>>(): Promise<T[] | null> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.get !== 'function') {
      return null;
    }
    try {
      const raw = await this.pubClient.get(`${this.keyPrefix}${ROOMS_STATE_KEY}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : null;
    } catch {
      return null;
    }
  }

  public onClusterRoomsSync(handler: (rooms: Array<Record<string, unknown>>) => void): () => void {
    this.roomsSyncListeners.add(handler);
    return () => {
      this.roomsSyncListeners.delete(handler);
    };
  }

  // --- Distributed Voice Mic Slots Sync ---

  public async syncClusterVoiceSlots(room: string, slots: ClusterVoiceSlotItem[]): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room) {
      return false;
    }
    const event: ClusterVoiceSlotsSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      room,
      slots
    };
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${VOICE_SLOTS_HASH_KEY}`, room, JSON.stringify(slots));
      }
      await this.pubClient.publish(`${this.keyPrefix}${VOICE_SLOTS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async deleteClusterVoiceSlots(room: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room) {
      return false;
    }
    try {
      if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${VOICE_SLOTS_HASH_KEY}`, room);
      }
      const event: ClusterVoiceSlotsSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        room,
        slots: []
      };
      await this.pubClient.publish(`${this.keyPrefix}${VOICE_SLOTS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterVoiceSlots<T = ClusterVoiceSlotItem>(): Promise<Record<string, T[]>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${VOICE_SLOTS_HASH_KEY}`);
      const out: Record<string, T[]> = {};
      for (const [room, rawJson] of Object.entries(raw || {})) {
        try {
          const parsed = JSON.parse(rawJson);
          if (Array.isArray(parsed)) {
            out[room] = parsed as T[];
          }
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  public onClusterVoiceSlotsSync(handler: (event: ClusterVoiceSlotsSyncEvent) => void): () => void {
    this.voiceSlotsSyncListeners.add(handler);
    return () => {
      this.voiceSlotsSyncListeners.delete(handler);
    };
  }

  // --- Distributed Room Chat History Delta & Snapshot Sync ---

  public async publishClusterRoomMessageEvent(
    event: Omit<ClusterRoomMessageDeltaEvent, 'originInstanceId' | 'ts'>
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !event.room) {
      return false;
    }
    const payload: ClusterRoomMessageDeltaEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      ...event
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${ROOM_MESSAGES_SYNC_CHANNEL}`, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public async syncClusterRecentMessagesSnapshot(
    messages: Array<Record<string, unknown>>,
    maxMessages = 400
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.set !== 'function') {
      return false;
    }
    try {
      const trimmed = Array.isArray(messages) ? messages.slice(-Math.max(50, maxMessages)) : [];
      await this.pubClient.set(`${this.keyPrefix}${ROOM_MESSAGES_STATE_KEY}`, JSON.stringify(trimmed));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterRecentMessages<T = Record<string, unknown>>(): Promise<T[]> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.get !== 'function') {
      return [];
    }
    try {
      const raw = await this.pubClient.get(`${this.keyPrefix}${ROOM_MESSAGES_STATE_KEY}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }

  public onClusterRoomMessageEvent(handler: (event: ClusterRoomMessageDeltaEvent) => void): () => void {
    this.roomMessageListeners.add(handler);
    return () => {
      this.roomMessageListeners.delete(handler);
    };
  }

  // --- Distributed Live Video/Audio Broadcasts Sync ---

  public async syncClusterLiveBroadcast(room: string, broadcast: ClusterLiveBroadcastRecord): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room || !broadcast) {
      return false;
    }
    const event: ClusterLiveBroadcastSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'upsert',
      room,
      broadcast
    };
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${LIVE_BROADCASTS_HASH_KEY}`, room, JSON.stringify(broadcast));
      }
      await this.pubClient.publish(`${this.keyPrefix}${LIVE_BROADCAST_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async deleteClusterLiveBroadcast(room: string, broadcasterUsername?: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room) {
      return false;
    }
    const event: ClusterLiveBroadcastSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'delete',
      room,
      broadcasterUsername
    };
    try {
      if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${LIVE_BROADCASTS_HASH_KEY}`, room);
      }
      await this.pubClient.publish(`${this.keyPrefix}${LIVE_BROADCAST_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async publishClusterLiveViewerEvent(
    op: 'viewerJoin' | 'viewerLeave',
    room: string,
    viewerId: string,
    updatedBroadcast?: ClusterLiveBroadcastRecord
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room || !viewerId) {
      return false;
    }
    const event: ClusterLiveBroadcastSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op,
      room,
      viewerId
    };
    try {
      if (updatedBroadcast && typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${LIVE_BROADCASTS_HASH_KEY}`, room, JSON.stringify(updatedBroadcast));
      }
      await this.pubClient.publish(`${this.keyPrefix}${LIVE_BROADCAST_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterLiveBroadcasts<T = ClusterLiveBroadcastRecord>(): Promise<Record<string, T>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${LIVE_BROADCASTS_HASH_KEY}`);
      const out: Record<string, T> = {};
      for (const [room, rawJson] of Object.entries(raw || {})) {
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === 'object' && parsed.broadcasterId) {
            out[room] = parsed as T;
          }
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  public onClusterLiveBroadcastSync(handler: (event: ClusterLiveBroadcastSyncEvent) => void): () => void {
    this.liveBroadcastListeners.add(handler);
    return () => {
      this.liveBroadcastListeners.delete(handler);
    };
  }

  // --- Distributed Watch Together State & Cooldown Sync ---

  public async syncClusterWatchTogether(room: string, state: Record<string, unknown> | null): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room) {
      return false;
    }
    const event: ClusterWatchTogetherSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: state ? 'upsert' : 'delete',
      room,
      ...(state ? { state } : {})
    };
    try {
      if (state) {
        if (typeof this.pubClient.hSet === 'function') {
          await this.pubClient.hSet(`${this.keyPrefix}${WATCH_TOGETHER_HASH_KEY}`, room, JSON.stringify(state));
        }
      } else if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${WATCH_TOGETHER_HASH_KEY}`, room);
      }
      await this.pubClient.publish(`${this.keyPrefix}${WATCH_TOGETHER_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async publishClusterWatchTogetherCooldown(usernameLower: string, until: number): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !usernameLower) {
      return false;
    }
    const event: ClusterWatchTogetherSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'pullCooldown',
      usernameLower,
      until
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${WATCH_TOGETHER_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterWatchTogether<T = Record<string, unknown>>(): Promise<Record<string, T>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${WATCH_TOGETHER_HASH_KEY}`);
      const out: Record<string, T> = {};
      for (const [room, rawJson] of Object.entries(raw || {})) {
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === 'object' && parsed.videoId) {
            out[room] = parsed as T;
          }
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  public onClusterWatchTogetherSync(handler: (event: ClusterWatchTogetherSyncEvent) => void): () => void {
    this.watchTogetherListeners.add(handler);
    return () => {
      this.watchTogetherListeners.delete(handler);
    };
  }

  // --- Distributed 1-on-1 Private Calls Sync ---

  public async syncClusterPrivateCall(call: ClusterPrivateCallRecord): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !call?.callId) {
      return false;
    }
    const cleanCall: ClusterPrivateCallRecord = {
      callId: call.callId,
      callerSocketId: call.callerSocketId,
      callerUsername: call.callerUsername,
      calleeSocketId: call.calleeSocketId,
      calleeUsername: call.calleeUsername,
      callType: call.callType,
      accepted: Boolean(call.accepted),
      createdAt: call.createdAt,
      ...(typeof call.acceptedAt === 'number' ? { acceptedAt: call.acceptedAt } : {})
    };
    const event: ClusterPrivateCallSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'upsert',
      callId: cleanCall.callId,
      call: cleanCall
    };
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${PRIVATE_CALLS_HASH_KEY}`, cleanCall.callId, JSON.stringify(cleanCall));
      }
      await this.pubClient.publish(`${this.keyPrefix}${PRIVATE_CALLS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async deleteClusterPrivateCall(callId: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !callId) {
      return false;
    }
    const event: ClusterPrivateCallSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'delete',
      callId
    };
    try {
      if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${PRIVATE_CALLS_HASH_KEY}`, callId);
      }
      await this.pubClient.publish(`${this.keyPrefix}${PRIVATE_CALLS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async publishClusterCallLogged(callId: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !callId) {
      return false;
    }
    const event: ClusterPrivateCallSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      op: 'callLogged',
      callId
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${PRIVATE_CALLS_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async getClusterPrivateCall(callId: string): Promise<ClusterPrivateCallRecord | null> {
    if (!callId || !this.redisConnected || !this.pubClient || typeof this.pubClient.hGet !== 'function') {
      return null;
    }
    try {
      const rawJson = await this.pubClient.hGet(`${this.keyPrefix}${PRIVATE_CALLS_HASH_KEY}`, callId);
      if (!rawJson) return null;
      const parsed = JSON.parse(rawJson) as ClusterPrivateCallRecord;
      if (parsed && parsed.callId && Date.now() - Number(parsed.createdAt || 0) < 4 * 60 * 60 * 1000) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  public async hydrateClusterPrivateCalls(): Promise<Record<string, ClusterPrivateCallRecord>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${PRIVATE_CALLS_HASH_KEY}`);
      const out: Record<string, ClusterPrivateCallRecord> = {};
      const now = Date.now();
      for (const [callId, rawJson] of Object.entries(raw || {})) {
        try {
          const parsed = JSON.parse(rawJson) as ClusterPrivateCallRecord;
          if (parsed && parsed.callId && (parsed.accepted || now - (parsed.createdAt || 0) < 90_000)) {
            out[callId] = parsed;
          }
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  public onClusterPrivateCallSync(handler: (event: ClusterPrivateCallSyncEvent) => void): () => void {
    this.privateCallListeners.add(handler);
    return () => {
      this.privateCallListeners.delete(handler);
    };
  }

  // --- Shared Room-Keyed Hash Helpers (Raise Hand, Polls, Pinned, Room Settings, Quiz) ---

  private async syncRoomHashField<T>(
    hashKey: string,
    syncChannel: string,
    room: string,
    data: T | null
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !room) {
      return false;
    }
    const isEmptyArray = Array.isArray(data) && data.length === 0;
    try {
      if (data === null || isEmptyArray) {
        if (typeof this.pubClient.hDel === 'function') {
          await this.pubClient.hDel(`${this.keyPrefix}${hashKey}`, room);
        }
      } else if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${hashKey}`, room, JSON.stringify(data));
      }
      const event: ClusterRoomFieldSyncEvent<T> = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        room,
        data: isEmptyArray ? ([] as unknown as T) : data
      };
      await this.pubClient.publish(`${this.keyPrefix}${syncChannel}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  private async hydrateRoomHash<T>(hashKey: string): Promise<Record<string, T>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${hashKey}`);
      const out: Record<string, T> = {};
      for (const [roomKey, rawJson] of Object.entries(raw || {})) {
        try {
          const parsed = JSON.parse(rawJson) as T;
          if (parsed !== null && parsed !== undefined) {
            out[roomKey] = parsed;
          }
        } catch {}
      }
      return out;
    } catch {
      return {};
    }
  }

  public syncClusterRaiseHandQueue(room: string, queue: Array<Record<string, unknown>>): Promise<boolean> {
    return this.syncRoomHashField(RAISE_HAND_HASH_KEY, RAISE_HAND_SYNC_CHANNEL, room, queue);
  }
  public hydrateClusterRaiseHandQueues<T = Array<Record<string, unknown>>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(RAISE_HAND_HASH_KEY);
  }
  public onClusterRaiseHandSync(
    handler: (event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void
  ): () => void {
    this.raiseHandListeners.add(handler);
    return () => this.raiseHandListeners.delete(handler);
  }

  public syncClusterRoomPolls(room: string, polls: Array<Record<string, unknown>>): Promise<boolean> {
    return this.syncRoomHashField(ROOM_POLLS_HASH_KEY, ROOM_POLLS_SYNC_CHANNEL, room, polls);
  }
  public hydrateClusterRoomPolls<T = Array<Record<string, unknown>>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(ROOM_POLLS_HASH_KEY);
  }
  public onClusterRoomPollsSync(
    handler: (event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void
  ): () => void {
    this.roomPollsListeners.add(handler);
    return () => this.roomPollsListeners.delete(handler);
  }

  public syncClusterRoomPinned(room: string, pinnedList: Array<Record<string, unknown>>): Promise<boolean> {
    return this.syncRoomHashField(ROOM_PINNED_HASH_KEY, ROOM_PINNED_SYNC_CHANNEL, room, pinnedList);
  }
  public hydrateClusterRoomPinned<T = Array<Record<string, unknown>>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(ROOM_PINNED_HASH_KEY);
  }
  public onClusterRoomPinnedSync(
    handler: (event: ClusterRoomFieldSyncEvent<Array<Record<string, unknown>>>) => void
  ): () => void {
    this.roomPinnedListeners.add(handler);
    return () => this.roomPinnedListeners.delete(handler);
  }

  public syncClusterRoomSettings(room: string, settings: Record<string, unknown> | null): Promise<boolean> {
    return this.syncRoomHashField(ROOM_SETTINGS_HASH_KEY, ROOM_SETTINGS_SYNC_CHANNEL, room, settings);
  }
  public hydrateClusterRoomSettings<T = Record<string, unknown>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(ROOM_SETTINGS_HASH_KEY);
  }
  public onClusterRoomSettingsSync(
    handler: (event: ClusterRoomFieldSyncEvent<Record<string, unknown>>) => void
  ): () => void {
    this.roomSettingsListeners.add(handler);
    return () => this.roomSettingsListeners.delete(handler);
  }

  public syncClusterRoomQuiz(room: string, round: Record<string, unknown> | null): Promise<boolean> {
    return this.syncRoomHashField(QUIZ_HASH_KEY, QUIZ_SYNC_CHANNEL, room, round);
  }
  public hydrateClusterRoomQuizzes<T = Record<string, unknown>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(QUIZ_HASH_KEY);
  }
  public onClusterRoomQuizSync(
    handler: (event: ClusterRoomFieldSyncEvent<Record<string, unknown>>) => void
  ): () => void {
    this.roomQuizListeners.add(handler);
    return () => this.roomQuizListeners.delete(handler);
  }

  // --- 1v1 Challenges Sync ---

  public async syncClusterChallenge1v1(challenge: Record<string, unknown>): Promise<boolean> {
    const challengeId = typeof challenge?.id === 'string' ? challenge.id : '';
    if (!this.redisConnected || !this.pubClient || !challengeId) {
      return false;
    }
    try {
      if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${CHALLENGES_HASH_KEY}`, challengeId, JSON.stringify(challenge));
      }
      const event: ClusterChallengeSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        op: 'upsert',
        challengeId,
        challenge
      };
      await this.pubClient.publish(`${this.keyPrefix}${CHALLENGES_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async deleteClusterChallenge1v1(challengeId: string): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !challengeId) {
      return false;
    }
    try {
      if (typeof this.pubClient.hDel === 'function') {
        await this.pubClient.hDel(`${this.keyPrefix}${CHALLENGES_HASH_KEY}`, challengeId);
      }
      const event: ClusterChallengeSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        op: 'delete',
        challengeId
      };
      await this.pubClient.publish(`${this.keyPrefix}${CHALLENGES_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterChallenges1v1<T = Record<string, unknown>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(CHALLENGES_HASH_KEY);
  }

  public onClusterChallenge1v1Sync(handler: (event: ClusterChallengeSyncEvent) => void): () => void {
    this.challengeListeners.add(handler);
    return () => this.challengeListeners.delete(handler);
  }

  // --- Moderation Snapshot Sync (Bans, Mutes, Jails, Kick Cooldowns) ---

  public async syncClusterModerationSnapshot(snapshot: ClusterModerationSnapshot): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    try {
      if (typeof this.pubClient.set === 'function') {
        await this.pubClient.set(`${this.keyPrefix}${MODERATION_STATE_KEY}`, JSON.stringify(snapshot));
      }
      const event: ClusterModerationSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        snapshot
      };
      await this.pubClient.publish(`${this.keyPrefix}${MODERATION_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterModerationSnapshot(): Promise<ClusterModerationSnapshot | null> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.get !== 'function') {
      return null;
    }
    try {
      const raw = await this.pubClient.get(`${this.keyPrefix}${MODERATION_STATE_KEY}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ClusterModerationSnapshot;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  public onClusterModerationSync(handler: (event: ClusterModerationSyncEvent) => void): () => void {
    this.moderationListeners.add(handler);
    return () => this.moderationListeners.delete(handler);
  }

  // --- Private Messages (Offline + Live History) & User Likes Sync ---

  public async syncClusterOfflinePm(
    usernameLower: string,
    messages: Array<Record<string, unknown>>
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient || !usernameLower) {
      return false;
    }
    const cleanKey = usernameLower.trim().toLowerCase();
    try {
      if (messages.length === 0) {
        if (typeof this.pubClient.hDel === 'function') {
          await this.pubClient.hDel(`${this.keyPrefix}${OFFLINE_PM_HASH_KEY}`, cleanKey);
        }
      } else if (typeof this.pubClient.hSet === 'function') {
        await this.pubClient.hSet(`${this.keyPrefix}${OFFLINE_PM_HASH_KEY}`, cleanKey, JSON.stringify(messages));
      }
      const event: ClusterPrivateSocialSyncEvent = {
        originInstanceId: this.instanceId,
        ts: Date.now(),
        op: 'offlinePm',
        usernameLower: cleanKey,
        messages
      };
      await this.pubClient.publish(`${this.keyPrefix}${PRIVATE_SOCIAL_SYNC_CHANNEL}`, JSON.stringify(event));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterOfflinePms<T = Array<Record<string, unknown>>>(): Promise<Record<string, T>> {
    return this.hydrateRoomHash<T>(OFFLINE_PM_HASH_KEY);
  }

  public async publishClusterPrivateChatEvent(
    event: Omit<ClusterPrivateSocialSyncEvent, 'originInstanceId' | 'ts'>
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    const payload: ClusterPrivateSocialSyncEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      ...event
    };
    try {
      if (event.op === 'userLikes' && event.cooldownKey && typeof event.cooldownTs === 'number') {
        if (typeof this.pubClient.hSet === 'function') {
          await this.pubClient.hSet(
            `${this.keyPrefix}${LIKE_COOLDOWN_HASH_KEY}`,
            event.cooldownKey,
            String(event.cooldownTs)
          );
        }
      }
      await this.pubClient.publish(`${this.keyPrefix}${PRIVATE_SOCIAL_SYNC_CHANNEL}`, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public async hydrateClusterLikeCooldowns(): Promise<Record<string, number>> {
    if (!this.redisConnected || !this.pubClient || typeof this.pubClient.hGetAll !== 'function') {
      return {};
    }
    try {
      const raw = await this.pubClient.hGetAll(`${this.keyPrefix}${LIKE_COOLDOWN_HASH_KEY}`);
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw || {})) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) out[k] = num;
      }
      return out;
    } catch {
      return {};
    }
  }

  public onClusterPrivateSocialSync(handler: (event: ClusterPrivateSocialSyncEvent) => void): () => void {
    this.privateSocialListeners.add(handler);
    return () => this.privateSocialListeners.delete(handler);
  }

  // --- Session Revocation & General Broadcasts ---

  public async publishSessionRevocation(
    event: Omit<SessionRevocationClusterEvent, 'originInstanceId' | 'ts'>
  ): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    const payload: SessionRevocationClusterEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      ...event
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${REVOCATION_CHANNEL}`, JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public onSessionRevocation(handler: (event: SessionRevocationClusterEvent) => void): () => void {
    this.revocationListeners.add(handler);
    return () => {
      this.revocationListeners.delete(handler);
    };
  }

  public async publishBroadcastEvent(type: string, payload: Record<string, unknown>): Promise<boolean> {
    if (!this.redisConnected || !this.pubClient) {
      return false;
    }
    const envelope: ClusterBroadcastEvent = {
      originInstanceId: this.instanceId,
      ts: Date.now(),
      type,
      payload
    };
    try {
      await this.pubClient.publish(`${this.keyPrefix}${BROADCAST_CHANNEL}`, JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }

  public onBroadcastEvent(
    type: string,
    handler: (payload: Record<string, unknown>, event: ClusterBroadcastEvent) => void
  ): () => void {
    let set = this.broadcastListeners.get(type);
    if (!set) {
      set = new Set();
      this.broadcastListeners.set(type, set);
    }
    set.add(handler);
    return () => {
      const current = this.broadcastListeners.get(type);
      if (current) {
        current.delete(handler);
        if (current.size === 0) {
          this.broadcastListeners.delete(type);
        }
      }
    };
  }

  public getStatus(): ClusterStatusSnapshot {
    const now = Date.now();
    let remoteInstances = 0;
    let remoteUsersCount = 0;
    for (const [instId, snap] of this.remotePresenceByInstance.entries()) {
      if (instId !== this.instanceId && now - snap.ts <= 120_000) {
        remoteInstances += 1;
        remoteUsersCount += snap.users.length;
      }
    }
    return {
      instanceId: this.instanceId,
      clusterMode: this.redisConnected ? 'redis' : 'standalone',
      redisConfigured: this.redisConfigured,
      redisConnected: this.redisConnected,
      adapterAttached: this.adapterAttached,
      remoteInstances,
      remoteUsersCount
    };
  }

  private handleIncomingRevocation(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as SessionRevocationClusterEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId) return;
      for (const listener of this.revocationListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Session revocation listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingSessionSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterSessionSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.sessionToken) return;
      for (const listener of this.sessionSyncListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Session sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingPresenceSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterPresenceSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !Array.isArray(parsed.users)) return;
      if (parsed.users.length === 0) {
        this.remotePresenceByInstance.delete(parsed.originInstanceId);
      } else {
        this.remotePresenceByInstance.set(parsed.originInstanceId, {
          ts: parsed.ts || Date.now(),
          users: parsed.users
        });
      }
      for (const listener of this.presenceSyncListeners) {
        try {
          listener(parsed.users);
        } catch (err) {
          console.error('[ClusterStore] Presence sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingRoomsSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterRoomsSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !Array.isArray(parsed.rooms)) return;
      for (const listener of this.roomsSyncListeners) {
        try {
          listener(parsed.rooms);
        } catch (err) {
          console.error('[ClusterStore] Rooms sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingFloodPenalty(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterFloodPenaltyEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.identifier) return;
      for (const listener of this.floodPenaltyListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Flood penalty listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingVoiceSlotsSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterVoiceSlotsSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.room || !Array.isArray(parsed.slots)) return;
      for (const listener of this.voiceSlotsSyncListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Voice slots sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingRoomMessageDelta(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterRoomMessageDeltaEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.room || !parsed.op) return;
      for (const listener of this.roomMessageListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Room message sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingLiveBroadcastSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterLiveBroadcastSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.room || !parsed.op) return;
      for (const listener of this.liveBroadcastListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Live broadcast sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingWatchTogetherSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterWatchTogetherSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.op) return;
      for (const listener of this.watchTogetherListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Watch Together sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingPrivateCallSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterPrivateCallSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.callId || !parsed.op) return;
      for (const listener of this.privateCallListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Private call sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingRoomFieldSync<T>(
    rawMsg: string,
    listeners: Set<(event: ClusterRoomFieldSyncEvent<T>) => void>,
    label: string
  ): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterRoomFieldSyncEvent<T>;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.room) return;
      for (const listener of listeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error(`[ClusterStore] ${label} sync listener error:`, err);
        }
      }
    } catch {}
  }

  private handleIncomingChallengeSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterChallengeSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.challengeId || !parsed.op) return;
      for (const listener of this.challengeListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Challenge sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingModerationSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterModerationSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.snapshot) return;
      for (const listener of this.moderationListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Moderation sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingPrivateSocialSync(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterPrivateSocialSyncEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.op) return;
      for (const listener of this.privateSocialListeners) {
        try {
          listener(parsed);
        } catch (err) {
          console.error('[ClusterStore] Private/social sync listener error:', err);
        }
      }
    } catch {}
  }

  private handleIncomingBroadcast(rawMsg: string): void {
    try {
      const parsed = JSON.parse(rawMsg) as ClusterBroadcastEvent;
      if (!parsed || parsed.originInstanceId === this.instanceId || !parsed.type) return;
      const listeners = this.broadcastListeners.get(parsed.type);
      if (!listeners) return;
      for (const listener of listeners) {
        try {
          listener(parsed.payload || {}, parsed);
        } catch (err) {
          console.error(`[ClusterStore] Broadcast listener error (${parsed.type}):`, err);
        }
      }
    } catch {}
  }

  private async closeClientsOnly(): Promise<void> {
    const closeClient = async (client: ClusterRedisClientLike | null) => {
      if (!client) return;
      try {
        await client.quit();
      } catch {
        try {
          client.disconnect?.();
          client.destroy?.();
        } catch {}
      }
    };
    const sub = this.subClient;
    const pub = this.pubClient;
    this.subClient = null;
    this.pubClient = null;
    await Promise.all([closeClient(sub), closeClient(pub)]);
  }

  public async shutdown(): Promise<void> {
    if (this.redisConnected && this.pubClient) {
      try {
        if (typeof this.pubClient.hDel === 'function') {
          await this.pubClient.hDel(`${this.keyPrefix}${PRESENCE_HASH_KEY}`, this.instanceId);
        }
        await this.pubClient.publish(
          `${this.keyPrefix}${PRESENCE_SYNC_CHANNEL}`,
          JSON.stringify({ originInstanceId: this.instanceId, ts: Date.now(), users: [] })
        );
      } catch {}
    }
    this.redisConnected = false;
    this.adapterAttached = false;
    this.remotePresenceByInstance.clear();
    await this.closeClientsOnly();
  }
}

export const sharedClusterStore = new SharedClusterStore();
export default sharedClusterStore;
