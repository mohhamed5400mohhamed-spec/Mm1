import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { MongoClient, Db, type AnyBulkWriteOperation } from 'mongodb';
import { resolveAllowEphemeralLocalFallback } from '../utils/retentionAndMediaPolicy.ts';

const LARGE_RUNTIME_OWNED_COLLECTIONS = new Set([
  'chat_history',
  'wall_posts',
  'admin_audit_logs',
  'private_chat_history',
  'offline_private_messages',
  'points_ledger',
  'bot_conversations',
  'members',
  'active_sessions'
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type DatabaseDriverType = 'local_json' | 'cloud_rest' | 'memory' | 'database_url' | 'mongodb';

export interface DatabaseConfig {
  driverType: DatabaseDriverType;
  databaseUrl?: string;
  apiKey?: string;
  authToken?: string;
  syncIntervalMs?: number;
  localFallbackDir: string;
}

export interface RoomMessagesPageResult<T = Record<string, unknown>> {
  messages: T[];
  hasMore: boolean;
  nextCursor: number | null;
}

export interface WallPostsPageResult<T = Record<string, unknown>> {
  posts: T[];
  hasMore: boolean;
  nextCursor: number | null;
}

export interface IDataDriver {
  name: DatabaseDriverType;
  isCloudConnected(): boolean;
  isReady(): boolean;
  whenReady(timeoutMs?: number): Promise<boolean>;
  onHydrated(cb: () => void): void;
  setBatchWriteIntervalMs?(ms: number): void;
  flush(): Promise<void>;
  loadSync<T>(collection: string, defaultValue: T): T;
  load<T>(collection: string, defaultValue: T): Promise<T>;
  save<T>(collection: string, data: T): Promise<void>;
  delete(collection: string): Promise<void>;
  queryRoomMessagesPage?<T = Record<string, unknown>>(
    roomId: string,
    options?: { beforeTimestamp?: number; limit?: number; includeDeleted?: boolean }
  ): Promise<RoomMessagesPageResult<T>>;
  queryWallPostsPage?<T = Record<string, unknown>>(
    options?: { beforeTimestamp?: number; limit?: number; category?: string }
  ): Promise<WallPostsPageResult<T>>;
}

/**
 * Detect database configuration from environment:
 * 1. MONGODB_URI or MONGO_URL (Native MongoDB driver - Railway / Atlas)
 * 2. CLOUD_REST_URL or DATABASE_URL (REST Cloud sync)
 * 3. local_json (Local resilient file-based storage)
 */
export function getDatabaseConfigFromEnv(): DatabaseConfig {
  const rootDir =
    (process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || '').trim() ||
    path.resolve(__dirname, '../../');
  const mongoUri =
    process.env.MONGODB_URI ||
    process.env.MONGO_URL ||
    process.env.MONGODB_URL ||
    process.env.MONGO_URI ||
    (process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('mongodb') ? process.env.DATABASE_URL : undefined);

  if (mongoUri) {
    return {
      driverType: 'mongodb',
      databaseUrl: mongoUri,
      localFallbackDir: rootDir
    };
  }
  const cloudUrl = process.env.CLOUD_REST_URL;
  if (cloudUrl && (cloudUrl.startsWith('http://') || cloudUrl.startsWith('https://'))) {
    return {
      driverType: 'cloud_rest',
      databaseUrl: cloudUrl,
      apiKey: process.env.DATABASE_API_KEY,
      authToken: process.env.DATABASE_AUTH_TOKEN,
      localFallbackDir: rootDir
    };
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn('[Data Layer] No remote persistent database configured. Falling back to local resilient storage.');
  }

  return {
    driverType: 'local_json',
    localFallbackDir: rootDir
  };
}

/**
 * Local JSON file-based driver (Ultra-reliable default fallback for local dev)
 */
export class LocalJsonDataDriver implements IDataDriver {
  name: DatabaseDriverType = 'local_json';
  private baseDir: string;
  private writeTimers = new Map<string, NodeJS.Timeout>();
  private pendingData = new Map<string, unknown>();
  private pendingResolvers = new Map<string, Array<() => void>>();
  private lastSavedSerialized = new Map<string, string>();
  private batchDelayMs = 800;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
  }

  setBatchWriteIntervalMs(ms: number): void {
    const num = Number(ms);
    if (Number.isFinite(num)) {
      this.batchDelayMs = Math.max(250, Math.min(3000, Math.round(num)));
    }
  }

  isCloudConnected(): boolean {
    return false;
  }

  isReady(): boolean {
    return true;
  }

  async whenReady(_timeoutMs?: number): Promise<boolean> {
    return true;
  }

  onHydrated(cb: () => void): void {
    try {
      cb();
    } catch (e) {
      console.error('[Data Layer] LocalJson onHydrated error:', e);
    }
  }

  private async atomicWriteFile(filePath: string, serialized: string): Promise<void> {
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.promises.writeFile(tmpPath, serialized, 'utf8');
    await fs.promises.rename(tmpPath, filePath);
  }

  private resolveQueued(collection: string): void {
    const resolvers = this.pendingResolvers.get(collection);
    if (resolvers && resolvers.length > 0) {
      this.pendingResolvers.delete(collection);
      for (const res of resolvers) {
        try {
          res();
        } catch {}
      }
    }
  }

  async flush(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [collection, timer] of this.writeTimers.entries()) {
      clearTimeout(timer);
      this.writeTimers.delete(collection);
      if (this.pendingData.has(collection)) {
        const data = this.pendingData.get(collection);
        this.pendingData.delete(collection);
        const filePath = this.getFilePath(collection);
        const serialized = JSON.stringify(data);
        if (this.lastSavedSerialized.get(collection) === serialized) {
          this.resolveQueued(collection);
          continue;
        }
        this.lastSavedSerialized.set(collection, serialized);
        promises.push(
          this.atomicWriteFile(filePath, serialized)
            .catch((err) => {
              this.lastSavedSerialized.delete(collection);
              console.error(`[Data Layer] Error flushing local file for "${collection}":`, err);
            })
            .finally(() => {
              this.resolveQueued(collection);
            })
        );
      } else {
        this.resolveQueued(collection);
      }
    }
    await Promise.all(promises);
  }

  private getFilePath(collection: string): string {
    const cleanBase = path.basename(String(collection || 'collection').replace(/[^a-zA-Z0-9_.-]/g, '_')) || 'collection';
    const safeName = cleanBase.endsWith('.json') ? cleanBase : `${cleanBase}.json`;
    return path.join(this.baseDir, safeName);
  }

  loadSync<T>(collection: string, defaultValue: T): T {
    if (this.pendingData.has(collection)) {
      return this.pendingData.get(collection) as T;
    }
    try {
      const filePath = this.getFilePath(collection);
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(raw) as T;
      }
    } catch (err) {
      console.warn(`[Data Layer] Error synchronously reading local file for "${collection}", returning default:`, err);
    }
    return defaultValue;
  }

  async load<T>(collection: string, defaultValue: T): Promise<T> {
    if (this.pendingData.has(collection)) {
      return this.pendingData.get(collection) as T;
    }
    try {
      const filePath = this.getFilePath(collection);
      if (fs.existsSync(filePath)) {
        const raw = await fs.promises.readFile(filePath, 'utf8');
        return JSON.parse(raw) as T;
      }
    } catch (err) {
      console.warn(`[Data Layer] Error reading local file for "${collection}", returning default:`, err);
    }
    return defaultValue;
  }

  async save<T>(collection: string, data: T): Promise<void> {
    const filePath = this.getFilePath(collection);
    this.pendingData.set(collection, data);
    // Debounce rapid continuous writes while resolving all queued callers cleanly
    return new Promise((resolve) => {
      const existingTimer = this.writeTimers.get(collection);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      const resolvers = this.pendingResolvers.get(collection) || [];
      resolvers.push(resolve);
      this.pendingResolvers.set(collection, resolvers);

      const timer = setTimeout(async () => {
        this.writeTimers.delete(collection);
        const latestData = this.pendingData.has(collection) ? this.pendingData.get(collection) : data;
        this.pendingData.delete(collection);
        try {
          const serialized = JSON.stringify(latestData);
          if (this.lastSavedSerialized.get(collection) === serialized) {
            return;
          }
          this.lastSavedSerialized.set(collection, serialized);
          await this.atomicWriteFile(filePath, serialized);
        } catch (err) {
          this.lastSavedSerialized.delete(collection);
          console.error(`[Data Layer] Error writing local file for "${collection}":`, err);
        } finally {
          this.resolveQueued(collection);
        }
      }, this.batchDelayMs);

      this.writeTimers.set(collection, timer);
    });
  }

  async delete(collection: string): Promise<void> {
    const existingTimer = this.writeTimers.get(collection);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.writeTimers.delete(collection);
    }
    this.pendingData.delete(collection);
    this.lastSavedSerialized.delete(collection);
    this.resolveQueued(collection);
    try {
      const filePath = this.getFilePath(collection);
      if (fs.existsSync(filePath)) {
        await fs.promises.unlink(filePath);
      }
    } catch (err) {
      console.error(`[Data Layer] Error deleting local file for "${collection}":`, err);
    }
  }
}

/**
 * Cloud Remote REST / Database URL Driver
 * Syncs seamlessly with any external cloud database via standard REST/JSON API,
 * while maintaining a local fallback cache for instant speed and offline resiliency.
 */
export class CloudRemoteDataDriver implements IDataDriver {
  name: DatabaseDriverType;
  private config: DatabaseConfig;
  private localFallback: LocalJsonDataDriver;
  private cloudHealthy: boolean = false;

  constructor(config: DatabaseConfig) {
    this.config = config;
    this.name = config.driverType;
    this.localFallback = new LocalJsonDataDriver(config.localFallbackDir);
  }

  isCloudConnected(): boolean {
    return this.cloudHealthy;
  }

  isReady(): boolean {
    return true;
  }

  async whenReady(_timeoutMs?: number): Promise<boolean> {
    return true;
  }

  onHydrated(cb: () => void): void {
    try {
      cb();
    } catch {}
  }

  setBatchWriteIntervalMs(ms: number): void {
    this.localFallback.setBatchWriteIntervalMs(ms);
  }

  async flush(): Promise<void> {
    await this.localFallback.flush();
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };
    if (this.config.authToken) {
      headers['Authorization'] = `Bearer ${this.config.authToken}`;
    }
    if (this.config.apiKey) {
      headers['x-api-key'] = this.config.apiKey;
    }
    return headers;
  }

  loadSync<T>(collection: string, defaultValue: T): T {
    return this.localFallback.loadSync(collection, defaultValue);
  }

  async load<T>(collection: string, defaultValue: T): Promise<T> {
    if (this.config.databaseUrl && (this.config.databaseUrl.startsWith('http://') || this.config.databaseUrl.startsWith('https://'))) {
      try {
        const url = `${this.config.databaseUrl.replace(/\/$/, '')}/${collection}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);

        const response = await fetch(url, {
          method: 'GET',
          headers: this.getHeaders(),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (response.ok) {
          const remoteData = (await response.json()) as T;
          this.cloudHealthy = true;
          // Synchronize local fallback cache silently
          this.localFallback.save(collection, remoteData).catch(() => {});
          return remoteData;
        }
      } catch (err) {
        console.warn(`[Data Layer] Cloud load failed for "${collection}", falling back to local replica:`, err);
        this.cloudHealthy = false;
      }
    }

    // Fallback to local storage replica
    return this.localFallback.load(collection, defaultValue);
  }

  async save<T>(collection: string, data: T): Promise<void> {
    // 1. Immediately persist to local replica for instant durability
    await this.localFallback.save(collection, data);

    // 2. Asynchronously sync to external cloud database
    if (this.config.databaseUrl && (this.config.databaseUrl.startsWith('http://') || this.config.databaseUrl.startsWith('https://'))) {
      try {
        const url = `${this.config.databaseUrl.replace(/\/$/, '')}/${collection}`;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);

        const response = await fetch(url, {
          method: 'POST',
          headers: this.getHeaders(),
          body: JSON.stringify(data),
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        if (response.ok) {
          this.cloudHealthy = true;
        } else {
          console.warn(`[Data Layer] Cloud save for "${collection}" returned status: ${response.status}`);
        }
      } catch (err) {
        this.cloudHealthy = false;
        console.warn(`[Data Layer] Cloud save to external DB failed for "${collection}", queued locally:`, err);
      }
    }
  }

  async delete(collection: string): Promise<void> {
    await this.localFallback.delete(collection);
    if (this.config.databaseUrl && (this.config.databaseUrl.startsWith('http://') || this.config.databaseUrl.startsWith('https://'))) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      try {
        const url = `${this.config.databaseUrl.replace(/\/$/, '')}/${collection}`;
        await fetch(url, {
          method: 'DELETE',
          headers: this.getHeaders(),
          signal: controller.signal
        });
      } catch {} finally {
        clearTimeout(timeoutId);
      }
    }
  }
}

export type ShardedShape = 'array' | 'record';

export interface ShardedCollectionSpec {
  mongoCollection: string;
  shape: ShardedShape;
  keyField?: string;
  indexes: Array<Record<string, 1 | -1>>;
}

export const SHARDED_COLLECTIONS: Record<string, ShardedCollectionSpec> = {
  chat_history: {
    mongoCollection: 'sharded_chat_history',
    shape: 'array',
    keyField: 'id',
    indexes: [{ room: 1, timestamp: -1 }, { timestamp: -1 }, { _shardedSeq: 1 }]
  },
  wall_posts: {
    mongoCollection: 'sharded_wall_posts',
    shape: 'array',
    keyField: 'id',
    indexes: [{ timestamp: -1 }, { updatedAt: -1 }, { username: 1 }, { _shardedSeq: 1 }]
  },
  admin_audit_logs: {
    mongoCollection: 'sharded_admin_audit_logs',
    shape: 'array',
    keyField: 'id',
    indexes: [{ timestamp: -1 }, { _shardedSeq: 1 }]
  },
  members: {
    mongoCollection: 'sharded_members',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  private_chat_history: {
    mongoCollection: 'sharded_private_chat_history',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  active_sessions: {
    mongoCollection: 'sharded_active_sessions',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  stories: {
    mongoCollection: 'sharded_stories',
    shape: 'array',
    keyField: 'id',
    indexes: [{ createdAt: -1 }, { username: 1 }, { _shardedSeq: 1 }]
  },
  offline_private_messages: {
    mongoCollection: 'sharded_offline_private_messages',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  banned_records: {
    mongoCollection: 'sharded_banned_records',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  muted_records: {
    mongoCollection: 'sharded_muted_records',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  jailed_records: {
    mongoCollection: 'sharded_jailed_records',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  bot_conversations: {
    mongoCollection: 'sharded_bot_conversations',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  push_subscriptions: {
    mongoCollection: 'sharded_push_subscriptions',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  },
  points_ledger: {
    mongoCollection: 'sharded_points_ledger',
    shape: 'record',
    indexes: [{ updatedAt: -1 }]
  }
};

export interface ShardedNormalizedDoc {
  _id: string;
  _hash: string;
  doc: Record<string, unknown>;
}

export function normalizeDataToShardedDocs(collection: string, data: unknown): ShardedNormalizedDoc[] {
  const spec = SHARDED_COLLECTIONS[collection];
  if (!spec) return [];
  const results: ShardedNormalizedDoc[] = [];

  if (spec.shape === 'array') {
    const arr = Array.isArray(data) ? data : [];
    const seenIds = new Set<string>();
    for (let idx = 0; idx < arr.length; idx++) {
      const rawItem = arr[idx];
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const rawId = spec.keyField && item[spec.keyField] ? String(item[spec.keyField]) : '';
      let docId = rawId || `seq_${idx}_${String(item.timestamp || 0)}`;
      if (seenIds.has(docId)) {
        docId = `${docId}__${idx}`;
      }
      seenIds.add(docId);

      const cleanItem: Record<string, unknown> = { ...item };
      delete cleanItem._id;
      const doc: Record<string, unknown> = {
        ...cleanItem,
        _id: docId,
        _shardedSeq: idx,
        ...(typeof cleanItem.room === 'string' ? { room: cleanItem.room } : {}),
        ...(typeof cleanItem.timestamp === 'number' ? { timestamp: cleanItem.timestamp } : {})
      };
      const hash = crypto.createHash('sha1').update(JSON.stringify(doc)).digest('hex');
      results.push({ _id: docId, _hash: hash, doc });
    }
    return results;
  }

  // Record / map shape (members, private_chat_history, active_sessions)
  const recordObj = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const entries = Object.entries(recordObj);
  for (const [key, value] of entries) {
    if (!key) continue;
    const docId = String(key);
    const doc: Record<string, unknown> = {
      _id: docId,
      key: docId,
      value,
      updatedAt: Date.now()
    };
    // Hash only key + value so updatedAt alone doesn't force rewrite of unchanged records
    const hash = crypto.createHash('sha1').update(JSON.stringify({ k: docId, v: value })).digest('hex');
    results.push({ _id: docId, _hash: hash, doc });
  }
  return results;
}

export function reconstructShardedCollectionData(collection: string, docs: Array<Record<string, unknown>>): unknown {
  const spec = SHARDED_COLLECTIONS[collection];
  if (!spec) return docs;

  if (spec.shape === 'array') {
    const sorted = [...docs].sort((a, b) => {
      const sa = typeof a._shardedSeq === 'number' ? a._shardedSeq : Number.MAX_SAFE_INTEGER;
      const sb = typeof b._shardedSeq === 'number' ? b._shardedSeq : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0);
    });
    return sorted.map((doc) => {
      const clone: Record<string, unknown> = { ...doc };
      delete clone._id;
      delete clone._shardedSeq;
      return clone;
    });
  }

  const out: Record<string, unknown> = {};
  for (const doc of docs) {
    if (!doc) continue;
    const key = typeof doc.key === 'string' && doc.key ? doc.key : doc._id ? String(doc._id) : '';
    if (!key) continue;
    if ('value' in doc) {
      out[key] = doc.value;
    } else {
      const clone: Record<string, unknown> = { ...doc };
      delete clone._id;
      out[key] = clone;
    }
  }
  return out;
}

export interface ShardedMongoDoc {
  _id: string;
  [key: string]: unknown;
}

export function computeShardedBulkOperations(
  previousHashes: Map<string, string> | undefined,
  currentDocs: ShardedNormalizedDoc[]
): {
  operations: AnyBulkWriteOperation<ShardedMongoDoc>[];
  nextHashes: Map<string, string>;
  upsertCount: number;
  deleteCount: number;
} {
  const prev = previousHashes || new Map<string, string>();
  const nextHashes = new Map<string, string>();
  const operations: AnyBulkWriteOperation<ShardedMongoDoc>[] = [];
  let upsertCount = 0;

  for (const entry of currentDocs) {
    nextHashes.set(entry._id, entry._hash);
    if (prev.get(entry._id) !== entry._hash) {
      operations.push({
        replaceOne: {
          filter: { _id: entry._id },
          replacement: { ...entry.doc, _id: entry._id },
          upsert: true
        }
      });
      upsertCount++;
    }
  }

  const deletedIds: string[] = [];
  for (const prevId of prev.keys()) {
    if (!nextHashes.has(prevId)) {
      deletedIds.push(prevId);
    }
  }
  if (deletedIds.length > 0) {
    operations.push({
      deleteMany: {
        filter: { _id: { $in: deletedIds } }
      }
    });
  }

  return {
    operations,
    nextHashes,
    upsertCount,
    deleteCount: deletedIds.length
  };
}

/**
 * Native MongoDB Driver
 * Connects directly to MongoDB (MongoDB Atlas, Railway MongoDB, or local MongoDB instance).
 * Uses sharded indexed collections + incremental bulkWrite diffing for high-churn entities,
 * automatic one-time migration from legacy app_collections, and local cache sync for maximum reliability.
 */
export class MongoDbDataDriver implements IDataDriver {
  name: DatabaseDriverType = 'mongodb';
  private client: MongoClient | null = null;
  private db: Db | null = null;
  private uri: string;
  private dbName: string;
  private localFallback: LocalJsonDataDriver;
  private isConnected: boolean = false;
  private isHydrated: boolean = false;
  private memoryCache = new Map<string, unknown>();
  private pendingSaves = new Map<string, NodeJS.Timeout>();
  private pendingResolvers = new Map<string, Array<() => void>>();
  private lastSavedSerialized = new Map<string, string>();
  private shardedStateHashes = new Map<string, Map<string, string>>();
  private ensuredShardIndexes = new Set<string>();
  private batchDelayMs = 1200;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnecting: boolean = false;
  private readyPromise: Promise<boolean>;
  private readyResolve: ((val: boolean) => void) | null = null;
  private hydrationListeners: Array<() => void> = [];

  constructor(uri: string, localDir: string, defaultDbName = 'hassanpro_chat') {
    this.uri = uri;
    this.dbName = process.env.MONGODB_DB_NAME || defaultDbName;
    this.localFallback = new LocalJsonDataDriver(localDir);
    this.readyPromise = new Promise<boolean>((resolve) => {
      this.readyResolve = resolve;
    });
    this.initConnection();
  }

  setBatchWriteIntervalMs(ms: number): void {
    const num = Number(ms);
    if (Number.isFinite(num)) {
      this.batchDelayMs = Math.max(300, Math.min(3000, Math.round(num)));
      this.localFallback.setBatchWriteIntervalMs(this.batchDelayMs);
    }
  }

  isCloudConnected(): boolean {
    return this.isConnected;
  }

  isReady(): boolean {
    return this.isHydrated;
  }

  async whenReady(timeoutMs = 6000): Promise<boolean> {
    if (this.isHydrated) return true;
    return Promise.race([
      this.readyPromise,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(this.isHydrated), timeoutMs))
    ]);
  }

  onHydrated(cb: () => void): void {
    if (this.isHydrated) {
      try {
        cb();
      } catch (e) {
        console.error('[Data Layer - MongoDB] Error in immediate onHydrated callback:', e);
      }
    }
    this.hydrationListeners.push(cb);
  }

  private resolveQueued(collection: string): void {
    const resolvers = this.pendingResolvers.get(collection);
    if (resolvers && resolvers.length > 0) {
      this.pendingResolvers.delete(collection);
      for (const res of resolvers) {
        try {
          res();
        } catch {}
      }
    }
  }

  private async ensureShardCollectionIndexes(collection: string): Promise<void> {
    if (!this.db || this.ensuredShardIndexes.has(collection)) return;
    const spec = SHARDED_COLLECTIONS[collection];
    if (!spec) return;
    this.ensuredShardIndexes.add(collection);
    try {
      const col = this.db.collection(spec.mongoCollection);
      for (const idxSpec of spec.indexes) {
        await col.createIndex(idxSpec).catch(() => {});
      }
    } catch {}
  }

  private async persistCollectionToMongo(collection: string, data: unknown): Promise<void> {
    if (!this.db) return;
    const spec = SHARDED_COLLECTIONS[collection];
    if (!spec) {
      const col = this.db.collection<{ _id: string; data: unknown; updatedAt: Date }>('app_collections');
      await col.updateOne(
        { _id: collection },
        { $set: { data, updatedAt: new Date() } },
        { upsert: true }
      );
      return;
    }

    await this.ensureShardCollectionIndexes(collection);
    const col = this.db.collection<ShardedMongoDoc>(spec.mongoCollection);
    const normalized = normalizeDataToShardedDocs(collection, data);

    // If previous hash map wasn't loaded yet, bootstrap from existing DB IDs to detect deletions accurately
    if (!this.shardedStateHashes.has(collection)) {
      const existingIds = await col.find({}, { projection: { _id: 1 } }).toArray();
      const seedHashes = new Map<string, string>();
      for (const doc of existingIds) {
        if (doc && doc._id !== undefined) {
          seedHashes.set(String(doc._id), '__unhashed_existing__');
        }
      }
      this.shardedStateHashes.set(collection, seedHashes);
    }

    const prevHashes = this.shardedStateHashes.get(collection);
    const { operations, nextHashes } = computeShardedBulkOperations(prevHashes, normalized);
    if (operations.length > 0) {
      // Execute in safe chunks of 500 ops to respect MongoDB write batch limits
      for (let i = 0; i < operations.length; i += 500) {
        const chunk = operations.slice(i, i + 500);
        await col.bulkWrite(chunk, { ordered: false });
      }
    }
    this.shardedStateHashes.set(collection, nextHashes);
    if (!this.cleanedLegacyCollections.has(collection)) {
      this.cleanedLegacyCollections.add(collection);
      await this.db.collection<{ _id: string }>('app_collections').deleteOne({ _id: collection }).catch(() => {});
    }
  }

  private cleanedLegacyCollections = new Set<string>();

  async flush(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [collection, timer] of this.pendingSaves.entries()) {
      clearTimeout(timer);
      this.pendingSaves.delete(collection);
      if (this.isConnected && this.db && this.memoryCache.has(collection)) {
        const data = this.memoryCache.get(collection);
        const targetSeq = this.dirtySeqByCollection.get(collection) || 0;
        promises.push(
          this.persistCollectionToMongo(collection, data)
            .then(() => {
              if (targetSeq > 0) {
                this.savedSeqByCollection.set(collection, targetSeq);
              }
            })
            .catch((err) => console.error(`[Data Layer - MongoDB] Error flushing "${collection}":`, err))
            .finally(() => this.resolveQueued(collection))
        );
      } else {
        this.resolveQueued(collection);
      }
    }
    await Promise.all(promises);
    await this.localFallback.flush();
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.initConnection();
    }, 15000);
    this.reconnectTimer.unref?.();
  }

  private async initConnection() {
    if (this.isConnecting) return;
    this.isConnecting = true;
    try {
      if (this.client) {
        try {
          this.client.removeAllListeners();
          await this.client.close();
        } catch {}
      }
      const client = new MongoClient(this.uri, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 8000,
        maxPoolSize: 10,
        minPoolSize: 1,
        compressors: ['zlib']
      });
      this.client = client;
      client.on('close', () => {
        if (this.client === client) {
          this.isConnected = false;
        }
      });
      client.on('topologyClosed', () => {
        if (this.client === client) {
          this.isConnected = false;
          this.scheduleReconnect();
        }
      });
      await client.connect();
      this.db = client.db(this.dbName);
      this.isConnected = true;
      const maskedUri = this.uri.replace(/:[^:]*@/, ':***@');
      console.log(`[Data Layer - MongoDB] ✅ Successfully connected to MongoDB: ${maskedUri} (Database: "${this.dbName}")`);

      // Warm up and hydrate in-memory cache from MongoDB (and auto-migrate high-churn collections to sharded indexed collections)
      await this.warmupCache();
    } catch (err: unknown) {
      this.isConnected = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(`[Data Layer - MongoDB] ⚠️ MongoDB connection delayed or failed: ${errMsg}. Falling back to resilient local cache.`);
      if (this.readyResolve) {
        this.readyResolve(false);
        this.readyResolve = null;
      }
      this.scheduleReconnect();
    } finally {
      this.isConnecting = false;
    }
  }

  private async warmupCache() {
    if (!this.db) return;
    try {
      const legacyCol = this.db.collection<{ _id: string; data: unknown }>('app_collections');
      const legacyDocs = await legacyCol.find({}).toArray();
      const legacyMap = new Map<string, unknown>();
      let count = 0;

      for (const doc of legacyDocs) {
        if (doc && doc._id && doc.data !== undefined) {
          const key = String(doc._id);
          legacyMap.set(key, doc.data);
          if (!SHARDED_COLLECTIONS[key]) {
            this.memoryCache.set(key, doc.data);
            count++;
          }
        }
      }

      // Hydrate sharded collections (auto-migrating from app_collections on first upgrade)
      for (const [collectionKey, spec] of Object.entries(SHARDED_COLLECTIONS)) {
        try {
          await this.ensureShardCollectionIndexes(collectionKey);
          const shardedCol = this.db.collection<Record<string, unknown>>(spec.mongoCollection);
          const shardedDocs = await shardedCol.find({}).toArray();

          if (shardedDocs.length > 0) {
            const reconstructed = reconstructShardedCollectionData(collectionKey, shardedDocs);
            this.memoryCache.set(collectionKey, reconstructed);
            const normalized = normalizeDataToShardedDocs(collectionKey, reconstructed);
            const hashMap = new Map<string, string>();
            for (const entry of normalized) {
              hashMap.set(entry._id, entry._hash);
            }
            this.shardedStateHashes.set(collectionKey, hashMap);
            this.cleanedLegacyCollections.add(collectionKey);
            if (legacyMap.has(collectionKey)) {
              await legacyCol.deleteOne({ _id: collectionKey }).catch(() => {});
            }
            count++;
          } else if (legacyMap.has(collectionKey)) {
            const legacyData = legacyMap.get(collectionKey);
            this.memoryCache.set(collectionKey, legacyData);
            const normalized = normalizeDataToShardedDocs(collectionKey, legacyData);
            if (normalized.length > 0) {
              await this.persistCollectionToMongo(collectionKey, legacyData);
              console.log(
                `[Data Layer - MongoDB] 🔄 Migrated "${collectionKey}" to sharded collection "${spec.mongoCollection}" (${normalized.length} records).`
              );
            } else {
              await legacyCol.deleteOne({ _id: collectionKey }).catch(() => {});
              this.cleanedLegacyCollections.add(collectionKey);
            }
            count++;
          } else {
            const emptyReconstructed = reconstructShardedCollectionData(collectionKey, []);
            this.memoryCache.set(collectionKey, emptyReconstructed);
            this.shardedStateHashes.set(collectionKey, new Map<string, string>());
            this.cleanedLegacyCollections.add(collectionKey);
          }
        } catch (shardErr) {
          console.warn(`[Data Layer - MongoDB] Error hydrating sharded collection "${collectionKey}":`, shardErr);
          if (legacyMap.has(collectionKey)) {
            this.memoryCache.set(collectionKey, legacyMap.get(collectionKey));
            count++;
          }
        }
      }

      this.isHydrated = true;
      if (this.readyResolve) {
        this.readyResolve(true);
        this.readyResolve = null;
      }
      if (count > 0) {
        console.log(`[Data Layer - MongoDB] 📦 Hydrated ${count} collections directly from MongoDB into active memory.`);
      }

      // Notify any registered listeners that cloud hydration has completed
      for (const listener of this.hydrationListeners) {
        try {
          listener();
        } catch (e) {
          console.error('[Data Layer - MongoDB] Error calling hydration listener:', e);
        }
      }

      // Release duplicate startup cache copies of large runtime-owned collections once server state hydrated
      for (const key of LARGE_RUNTIME_OWNED_COLLECTIONS) {
        this.memoryCache.delete(key);
      }
    } catch (err) {
      console.warn('[Data Layer - MongoDB] Error during cache warmup:', err);
      if (this.readyResolve) {
        this.readyResolve(false);
        this.readyResolve = null;
      }
    }
  }

  loadSync<T>(collection: string, defaultValue: T): T {
    if (this.memoryCache.has(collection)) {
      return this.memoryCache.get(collection) as T;
    }
    const val = this.localFallback.loadSync(collection, defaultValue);
    this.memoryCache.set(collection, val);
    return val;
  }

  async load<T>(collection: string, defaultValue: T): Promise<T> {
    if (!this.isHydrated) {
      await this.whenReady(3000);
    }
    if (this.isConnected && this.db) {
      try {
        const spec = SHARDED_COLLECTIONS[collection];
        if (spec) {
          const shardedCol = this.db.collection<Record<string, unknown>>(spec.mongoCollection);
          const shardedDocs = await shardedCol.find({}).toArray();
          if (shardedDocs.length > 0) {
            const reconstructed = reconstructShardedCollectionData(collection, shardedDocs) as T;
            this.memoryCache.set(collection, reconstructed);
            const normalized = normalizeDataToShardedDocs(collection, reconstructed);
            const hashMap = new Map<string, string>();
            for (const entry of normalized) hashMap.set(entry._id, entry._hash);
            this.shardedStateHashes.set(collection, hashMap);
            return reconstructed;
          }
          const col = this.db.collection<{ _id: string; data: unknown }>('app_collections');
          const doc = await col.findOne({ _id: collection });
          if (doc && doc.data !== undefined) {
            this.memoryCache.set(collection, doc.data);
            return doc.data as T;
          }
          const emptyReconstructed = reconstructShardedCollectionData(collection, []) as T;
          this.memoryCache.set(collection, emptyReconstructed);
          this.shardedStateHashes.set(collection, new Map<string, string>());
          return emptyReconstructed;
        }
        const col = this.db.collection<{ _id: string; data: unknown }>('app_collections');
        const doc = await col.findOne({ _id: collection });
        if (doc && doc.data !== undefined) {
          this.memoryCache.set(collection, doc.data);
          return doc.data as T;
        }
        return defaultValue;
      } catch (err) {
        console.warn(`[Data Layer - MongoDB] Error querying "${collection}", using fallback:`, err);
        return this.localFallback.load(collection, defaultValue);
      }
    }
    return this.loadSync<T>(collection, defaultValue);
  }

  async queryRoomMessagesPage<T = Record<string, unknown>>(
    roomId: string,
    options?: { beforeTimestamp?: number; limit?: number; includeDeleted?: boolean }
  ): Promise<RoomMessagesPageResult<T>> {
    const safeRoom = String(roomId || '').trim();
    const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(options?.limit) || 40)));
    const beforeTs =
      typeof options?.beforeTimestamp === 'number' && Number.isFinite(options.beforeTimestamp) && options.beforeTimestamp > 0
        ? options.beforeTimestamp
        : undefined;
    const includeDeleted = Boolean(options?.includeDeleted);

    if (this.isConnected && this.db && safeRoom) {
      try {
        const col = this.db.collection<Record<string, unknown>>(SHARDED_COLLECTIONS.chat_history.mongoCollection);
        const query: Record<string, unknown> = {
          room: safeRoom,
          ...(beforeTs ? { timestamp: { $lt: beforeTs } } : {}),
          ...(!includeDeleted ? { isDeleted: { $ne: true } } : {})
        };
        const docs = await col.find(query).sort({ timestamp: -1, _shardedSeq: -1 }).limit(safeLimit + 1).toArray();
        const hasMore = docs.length > safeLimit;
        const sliced = (hasMore ? docs.slice(0, safeLimit) : docs).reverse().map((d) => {
          const clone: Record<string, unknown> = { ...d };
          delete clone._id;
          delete clone._shardedSeq;
          return clone;
        });
        const oldestTs = sliced.length > 0 ? Number(sliced[0]?.timestamp) || null : null;
        return {
          messages: sliced as T[],
          hasMore,
          nextCursor: hasMore ? oldestTs : null
        };
      } catch (err) {
        console.warn('[Data Layer - MongoDB] Room pagination query fallback to memory:', err);
      }
    }

    const all = (this.memoryCache.get('chat_history') || this.localFallback.loadSync('chat_history', [])) as Array<Record<string, unknown>>;
    const filtered = Array.isArray(all)
      ? all.filter(
          (m) =>
            m &&
            String(m.room || '').trim() === safeRoom &&
            (!beforeTs || (Number(m.timestamp) || 0) < beforeTs) &&
            (includeDeleted || !m.isDeleted)
        )
      : [];
    const total = filtered.length;
    const startIdx = Math.max(0, total - safeLimit);
    const page = filtered.slice(startIdx);
    const hasMore = startIdx > 0;
    const oldestTs = page.length > 0 ? Number(page[0]?.timestamp) || null : null;
    return {
      messages: page as T[],
      hasMore,
      nextCursor: hasMore ? oldestTs : null
    };
  }

  async queryWallPostsPage<T = Record<string, unknown>>(
    options?: { beforeTimestamp?: number; limit?: number; category?: string }
  ): Promise<WallPostsPageResult<T>> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(options?.limit) || 20)));
    const beforeTs =
      typeof options?.beforeTimestamp === 'number' && Number.isFinite(options.beforeTimestamp) && options.beforeTimestamp > 0
        ? options.beforeTimestamp
        : undefined;
    const safeCategory =
      options?.category === 'posts' || options?.category === 'quick' ? options.category : undefined;

    if (this.isConnected && this.db) {
      try {
        const col = this.db.collection<Record<string, unknown>>(SHARDED_COLLECTIONS.wall_posts.mongoCollection);
        const query: Record<string, unknown> = {
          ...(beforeTs ? { timestamp: { $lt: beforeTs } } : {}),
          ...(safeCategory ? { category: safeCategory } : {})
        };
        const docs = await col.find(query).sort({ timestamp: -1 }).limit(safeLimit + 1).toArray();
        const hasMore = docs.length > safeLimit;
        const sliced = (hasMore ? docs.slice(0, safeLimit) : docs).map((d) => {
          const clone: Record<string, unknown> = { ...d };
          delete clone._id;
          delete clone._shardedSeq;
          return clone;
        });
        const oldestTs = sliced.length > 0 ? Number(sliced[sliced.length - 1]?.timestamp) || null : null;
        return {
          posts: sliced as T[],
          hasMore,
          nextCursor: hasMore ? oldestTs : null
        };
      } catch (err) {
        console.warn('[Data Layer - MongoDB] Wall pagination query fallback to memory:', err);
      }
    }

    const all = (this.memoryCache.get('wall_posts') || this.localFallback.loadSync('wall_posts', [])) as Array<Record<string, unknown>>;
    const filtered = Array.isArray(all)
      ? all.filter(
          (p) =>
            p &&
            (!beforeTs || (Number(p.timestamp) || 0) < beforeTs) &&
            (!safeCategory || p.category === safeCategory)
        )
      : [];
    const sorted = [...filtered].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    const hasMore = sorted.length > safeLimit;
    const page = sorted.slice(0, safeLimit);
    const oldestTs = page.length > 0 ? Number(page[page.length - 1]?.timestamp) || null : null;
    return {
      posts: page as T[],
      hasMore,
      nextCursor: hasMore ? oldestTs : null
    };
  }

  private dirtySeqByCollection = new Map<string, number>();
  private savedSeqByCollection = new Map<string, number>();

  async save<T>(collection: string, data: T): Promise<void> {
    // 1. Instantly update active memory cache & bump monotonic revision counter
    this.memoryCache.set(collection, data);
    const nextSeq = (this.dirtySeqByCollection.get(collection) || 0) + 1;
    this.dirtySeqByCollection.set(collection, nextSeq);

    // 2. If MongoDB is connected, save directly (via sharded bulkWrite diffing for high-churn entities)
    if (this.isConnected && this.db) {
      return new Promise<void>((resolve) => {
        if (this.pendingSaves.has(collection)) {
          clearTimeout(this.pendingSaves.get(collection)!);
        }

        const resolvers = this.pendingResolvers.get(collection) || [];
        resolvers.push(resolve);
        this.pendingResolvers.set(collection, resolvers);

        const highChurnCollections = new Set([
          'chat_history',
          'active_sessions',
          'members',
          'private_chat_history',
          'admin_audit_logs',
          'recent_logins',
          'wall_posts'
        ]);
        const effectiveDelay = highChurnCollections.has(collection)
          ? this.batchDelayMs
          : Math.min(350, this.batchDelayMs);

        const timer = setTimeout(async () => {
          this.pendingSaves.delete(collection);
          const latestData = this.memoryCache.has(collection) ? this.memoryCache.get(collection) : data;
          const targetSeq = this.dirtySeqByCollection.get(collection) || nextSeq;
          try {
            if (this.savedSeqByCollection.get(collection) === targetSeq) {
              return;
            }

            if (this.isConnected && this.db) {
              try {
                await this.persistCollectionToMongo(collection, latestData);
                this.savedSeqByCollection.set(collection, targetSeq);
                if (
                  LARGE_RUNTIME_OWNED_COLLECTIONS.has(collection) &&
                  this.dirtySeqByCollection.get(collection) === targetSeq
                ) {
                  this.memoryCache.delete(collection);
                }
              } catch (err: unknown) {
                const errMsg = err instanceof Error ? err.message : String(err);
                const hasPersistentDisk = Boolean(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);
                const allowLocal = resolveAllowEphemeralLocalFallback({
                  nodeEnv: process.env.NODE_ENV,
                  hasPersistentDisk,
                  allowEnvVar: process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK
                });
                if (allowLocal) {
                  console.error(`[Data Layer - MongoDB] Failed to write collection "${collection}" to MongoDB, falling back to local replica:`, errMsg);
                  await this.localFallback.save(collection, latestData);
                } else {
                  console.error(`[Data Layer - MongoDB] Failed to write collection "${collection}" to MongoDB (local ephemeral fallback disabled):`, errMsg);
                }
              }
            } else {
              const hasPersistentDisk = Boolean(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);
              const allowLocal = resolveAllowEphemeralLocalFallback({
                nodeEnv: process.env.NODE_ENV,
                hasPersistentDisk,
                allowEnvVar: process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK
              });
              if (allowLocal) {
                await this.localFallback.save(collection, latestData);
              }
            }
          } finally {
            this.resolveQueued(collection);
          }
        }, effectiveDelay);

        this.pendingSaves.set(collection, timer);
      });
    }

    // 3. Fallback: ONLY when MongoDB is disconnected, stopped, or unavailable, persist locally if allowed
    const hasPersistentDisk = Boolean(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH);
    if (
      resolveAllowEphemeralLocalFallback({
        nodeEnv: process.env.NODE_ENV,
        hasPersistentDisk,
        allowEnvVar: process.env.ALLOW_EPHEMERAL_LOCAL_FALLBACK
      })
    ) {
      await this.localFallback.save(collection, data);
    }
  }

  async delete(collection: string): Promise<void> {
    if (this.pendingSaves.has(collection)) {
      clearTimeout(this.pendingSaves.get(collection)!);
      this.pendingSaves.delete(collection);
    }
    this.resolveQueued(collection);
    this.memoryCache.delete(collection);
    this.lastSavedSerialized.delete(collection);
    this.shardedStateHashes.delete(collection);
    this.dirtySeqByCollection.delete(collection);
    this.savedSeqByCollection.delete(collection);
    await this.localFallback.delete(collection);
    if (this.isConnected && this.db) {
      try {
        const spec = SHARDED_COLLECTIONS[collection];
        if (spec) {
          await this.db.collection(spec.mongoCollection).deleteMany({});
        }
        const col = this.db.collection<{ _id: string }>('app_collections');
        await col.deleteOne({ _id: collection });
      } catch (err) {
        console.error(`[Data Layer - MongoDB] Failed to delete collection "${collection}":`, err);
      }
    }
  }
}

/**
 * Central Data Manager Facade
 * Provides strongly-typed CRUD for members, sessions, chat history, rooms, settings, etc.
 */
export class DataManager {
  private static instance: DataManager;
  private driver: IDataDriver;
  private config: DatabaseConfig;

  private constructor() {
    this.config = getDatabaseConfigFromEnv();
    if (this.config.driverType === 'mongodb' && this.config.databaseUrl) {
      this.driver = new MongoDbDataDriver(this.config.databaseUrl, this.config.localFallbackDir);
      console.log(`[Data Layer] Initialized Native MongoDB Driver: ${this.config.databaseUrl.replace(/:[^:]*@/, ':***@')}`);
    } else if (this.config.databaseUrl) {
      this.driver = new CloudRemoteDataDriver(this.config);
      console.log(`[Data Layer] Initialized Database Layer with external configuration: ${this.config.driverType} (${this.config.databaseUrl})`);
    } else {
      this.driver = new LocalJsonDataDriver(this.config.localFallbackDir);
      console.log(`[Data Layer] Initialized Local JSON Database driver with fallback dir: ${this.config.localFallbackDir}`);
    }
  }

  public static getInstance(): DataManager {
    if (!DataManager.instance) {
      DataManager.instance = new DataManager();
    }
    return DataManager.instance;
  }

  public getDriver(): IDataDriver {
    return this.driver;
  }

  public getConfig(): DatabaseConfig {
    return this.config;
  }

  public isCloudConnected(): boolean {
    return this.driver.isCloudConnected();
  }

  public isReady(): boolean {
    return this.driver.isReady();
  }

  public async whenReady(timeoutMs = 6000): Promise<boolean> {
    return this.driver.whenReady(timeoutMs);
  }

  public onHydrated(cb: () => void): void {
    this.driver.onHydrated(cb);
  }

  public setBatchWriteIntervalMs(ms: number): void {
    this.driver.setBatchWriteIntervalMs?.(ms);
  }

  public async flush(): Promise<void> {
    return this.driver.flush();
  }

  public getStatus() {
    return {
      driver: this.driver.name,
      hasDatabaseUrl: Boolean(this.config.databaseUrl),
      isCloudConnected: this.driver.isCloudConnected(),
      databaseUrl: this.config.databaseUrl ? this.config.databaseUrl.replace(/:[^:]*@/, ':***@') : undefined
    };
  }

  // Generic methods
  public loadSync<T>(collection: string, defaultValue: T): T {
    return this.driver.loadSync<T>(collection, defaultValue);
  }

  public async load<T>(collection: string, defaultValue: T): Promise<T> {
    return this.driver.load<T>(collection, defaultValue);
  }

  public async save<T>(collection: string, data: T): Promise<void> {
    return this.driver.save<T>(collection, data);
  }

  public async delete(collection: string): Promise<void> {
    return this.driver.delete(collection);
  }

  // Domain-specific helpers with both Sync (for boot) and Async (for runtime)
  public loadSessionsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('active_sessions', defaultValue);
  }

  public loadMembersSync<T>(defaultValue: T): T {
    return this.loadSync<T>('members', defaultValue);
  }

  public loadChatHistorySync<T>(defaultValue: T): T {
    return this.loadSync<T>('chat_history', defaultValue);
  }

  public loadBansSync<T>(defaultValue: T): T {
    return this.loadSync<T>('banned_records', defaultValue);
  }

  public loadJailedSync<T>(defaultValue: T): T {
    return this.loadSync<T>('jailed_records', defaultValue);
  }

  public loadMutedSync<T>(defaultValue: T): T {
    return this.loadSync<T>('muted_records', defaultValue);
  }

  public loadShortcutsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('shortcuts', defaultValue);
  }

  public loadEmblemsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('emblems', defaultValue);
  }

  public loadRolePermissionsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('role_permissions', defaultValue);
  }

  public loadGlobalAppearanceSync<T>(defaultValue: T): T {
    return this.loadSync<T>('global_appearance', defaultValue);
  }

  public loadGeneralWelcomeSync<T>(defaultValue: T): T {
    return this.loadSync<T>('general_welcome', defaultValue);
  }

  public loadServerSecuritySync<T>(defaultValue: T): T {
    return this.loadSync<T>('server_security', defaultValue);
  }

  public loadLikesSettingsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('likes_settings', defaultValue);
  }

  public loadStaffMemosSync<T>(defaultValue: T): T {
    return this.loadSync<T>('staff_memos', defaultValue);
  }

  public loadChatRoomsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('chat_rooms', defaultValue);
  }

  public loadRoomSettingsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('room_settings', defaultValue);
  }

  public loadMonitoredWordsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('monitored_words', defaultValue);
  }

  public loadAuditLogsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('admin_audit_logs', defaultValue);
  }

  public loadWallPostsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('wall_posts', defaultValue);
  }

  public loadStoriesSync<T>(defaultValue: T): T {
    return this.loadSync<T>('stories', defaultValue);
  }

  // Domain-specific helpers
  public async loadMembers<T>(defaultValue: T): Promise<T> {
    return this.load<T>('members', defaultValue);
  }

  public async saveMembers<T>(data: T): Promise<void> {
    return this.save<T>('members', data);
  }

  public async loadSessions<T>(defaultValue: T): Promise<T> {
    return this.load<T>('active_sessions', defaultValue);
  }

  public async saveSessions<T>(data: T): Promise<void> {
    return this.save<T>('active_sessions', data);
  }

  public async loadChatHistory<T>(defaultValue: T): Promise<T> {
    return this.load<T>('chat_history', defaultValue);
  }

  public async saveChatHistory<T>(data: T): Promise<void> {
    return this.save<T>('chat_history', data);
  }

  public async loadWallPosts<T>(defaultValue: T): Promise<T> {
    return this.load<T>('wall_posts', defaultValue);
  }

  public async saveWallPosts<T>(data: T): Promise<void> {
    return this.save<T>('wall_posts', data);
  }

  public async loadStories<T>(defaultValue: T): Promise<T> {
    return this.load<T>('stories', defaultValue);
  }

  public async saveStories<T>(data: T): Promise<void> {
    return this.save<T>('stories', data);
  }

  public async loadShortcuts<T>(defaultValue: T): Promise<T> {
    return this.load<T>('shortcuts', defaultValue);
  }

  public async saveShortcuts<T>(data: T): Promise<void> {
    return this.save<T>('shortcuts', data);
  }

  public async loadEmblems<T>(defaultValue: T): Promise<T> {
    return this.load<T>('emblems', defaultValue);
  }

  public async saveEmblems<T>(data: T): Promise<void> {
    return this.save<T>('emblems', data);
  }

  public async loadRolePermissions<T>(defaultValue: T): Promise<T> {
    return this.load<T>('role_permissions', defaultValue);
  }

  public async saveRolePermissions<T>(data: T): Promise<void> {
    return this.save<T>('role_permissions', data);
  }

  public async loadGlobalAppearance<T>(defaultValue: T): Promise<T> {
    return this.load<T>('global_appearance', defaultValue);
  }

  public async saveGlobalAppearance<T>(data: T): Promise<void> {
    return this.save<T>('global_appearance', data);
  }

  public async loadGeneralWelcome<T>(defaultValue: T): Promise<T> {
    return this.load<T>('general_welcome', defaultValue);
  }

  public async saveGeneralWelcome<T>(data: T): Promise<void> {
    return this.save<T>('general_welcome', data);
  }

  public async loadServerSecurity<T>(defaultValue: T): Promise<T> {
    return this.load<T>('server_security', defaultValue);
  }

  public async saveServerSecurity<T>(data: T): Promise<void> {
    return this.save<T>('server_security', data);
  }

  public async loadLikesSettings<T>(defaultValue: T): Promise<T> {
    return this.load<T>('likes_settings', defaultValue);
  }

  public async saveLikesSettings<T>(data: T): Promise<void> {
    return this.save<T>('likes_settings', data);
  }

  public async loadStaffMemos<T>(defaultValue: T): Promise<T> {
    return this.load<T>('staff_memos', defaultValue);
  }

  public async saveStaffMemos<T>(data: T): Promise<void> {
    return this.save<T>('staff_memos', data);
  }

  public async loadChatRooms<T>(defaultValue: T): Promise<T> {
    return this.load<T>('chat_rooms', defaultValue);
  }

  public async saveChatRooms<T>(data: T): Promise<void> {
    return this.save<T>('chat_rooms', data);
  }

  public async loadRoomSettings<T>(defaultValue: T): Promise<T> {
    return this.load<T>('room_settings', defaultValue);
  }

  public async saveRoomSettings<T>(data: T): Promise<void> {
    return this.save<T>('room_settings', data);
  }

  public async loadMonitoredWords<T>(defaultValue: T): Promise<T> {
    return this.load<T>('monitored_words', defaultValue);
  }

  public async saveMonitoredWords<T>(data: T): Promise<void> {
    return this.save<T>('monitored_words', data);
  }

  public async loadAuditLogs<T>(defaultValue: T): Promise<T> {
    return this.load<T>('admin_audit_logs', defaultValue);
  }

  public async saveAuditLogs<T>(data: T): Promise<void> {
    return this.save<T>('admin_audit_logs', data);
  }

  public async loadBans<T>(defaultValue: T): Promise<T> {
    return this.load<T>('banned_records', defaultValue);
  }

  public async saveBans<T>(data: T): Promise<void> {
    return this.save<T>('banned_records', data);
  }

  public async loadJailed<T>(defaultValue: T): Promise<T> {
    return this.load<T>('jailed_records', defaultValue);
  }

  public async saveJailed<T>(data: T): Promise<void> {
    return this.save<T>('jailed_records', data);
  }

  public async loadMuted<T>(defaultValue: T): Promise<T> {
    return this.load<T>('muted_records', defaultValue);
  }

  public async saveMuted<T>(data: T): Promise<void> {
    return this.save<T>('muted_records', data);
  }

  public loadRecentLoginsSync<T>(defaultValue: T): T {
    return this.loadSync<T>('recent_logins', defaultValue);
  }

  public async loadRecentLogins<T>(defaultValue: T): Promise<T> {
    return this.load<T>('recent_logins', defaultValue);
  }

  public async saveRecentLogins<T>(data: T): Promise<void> {
    return this.save<T>('recent_logins', data);
  }

  public loadRolesConfigSync<T>(defaultValue: T): T {
    return this.loadSync<T>('roles_config', defaultValue);
  }

  public async loadRolesConfig<T>(defaultValue: T): Promise<T> {
    return this.load<T>('roles_config', defaultValue);
  }

  public async saveRolesConfig<T>(data: T): Promise<void> {
    return this.save<T>('roles_config', data);
  }

  public loadOfflinePrivateMessagesSync<T>(defaultValue: T): T {
    return this.loadSync<T>('offline_private_messages', defaultValue);
  }

  public async loadOfflinePrivateMessages<T>(defaultValue: T): Promise<T> {
    return this.load<T>('offline_private_messages', defaultValue);
  }

  public async saveOfflinePrivateMessages<T>(data: T): Promise<void> {
    return this.save<T>('offline_private_messages', data);
  }

  public loadPrivateChatHistorySync<T>(defaultValue: T): T {
    return this.loadSync<T>('private_chat_history', defaultValue);
  }

  public async loadPrivateChatHistory<T>(defaultValue: T): Promise<T> {
    return this.load<T>('private_chat_history', defaultValue);
  }

  public async savePrivateChatHistory<T>(data: T): Promise<void> {
    return this.save<T>('private_chat_history', data);
  }

  public async queryRoomMessagesPage<T = Record<string, unknown>>(
    roomId: string,
    options?: { beforeTimestamp?: number; limit?: number; includeDeleted?: boolean }
  ): Promise<RoomMessagesPageResult<T>> {
    if (typeof this.driver.queryRoomMessagesPage === 'function') {
      return this.driver.queryRoomMessagesPage<T>(roomId, options);
    }
    const safeRoom = String(roomId || '').trim();
    const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(options?.limit) || 40)));
    const beforeTs =
      typeof options?.beforeTimestamp === 'number' && Number.isFinite(options.beforeTimestamp) && options.beforeTimestamp > 0
        ? options.beforeTimestamp
        : undefined;
    const includeDeleted = Boolean(options?.includeDeleted);
    const all = this.loadSync<Array<Record<string, unknown>>>('chat_history', []);
    const filtered = Array.isArray(all)
      ? all.filter(
          (m) =>
            m &&
            String(m.room || '').trim() === safeRoom &&
            (!beforeTs || (Number(m.timestamp) || 0) < beforeTs) &&
            (includeDeleted || !m.isDeleted)
        )
      : [];
    const total = filtered.length;
    const startIdx = Math.max(0, total - safeLimit);
    const page = filtered.slice(startIdx);
    const hasMore = startIdx > 0;
    const oldestTs = page.length > 0 ? Number(page[0]?.timestamp) || null : null;
    return {
      messages: page as T[],
      hasMore,
      nextCursor: hasMore ? oldestTs : null
    };
  }

  public async queryWallPostsPage<T = Record<string, unknown>>(
    options?: { beforeTimestamp?: number; limit?: number; category?: string }
  ): Promise<WallPostsPageResult<T>> {
    if (typeof this.driver.queryWallPostsPage === 'function') {
      return this.driver.queryWallPostsPage<T>(options);
    }
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(options?.limit) || 20)));
    const beforeTs =
      typeof options?.beforeTimestamp === 'number' && Number.isFinite(options.beforeTimestamp) && options.beforeTimestamp > 0
        ? options.beforeTimestamp
        : undefined;
    const safeCategory =
      options?.category === 'posts' || options?.category === 'quick' ? options.category : undefined;
    const all = this.loadSync<Array<Record<string, unknown>>>('wall_posts', []);
    const filtered = Array.isArray(all)
      ? all.filter(
          (p) =>
            p &&
            (!beforeTs || (Number(p.timestamp) || 0) < beforeTs) &&
            (!safeCategory || p.category === safeCategory)
        )
      : [];
    const sorted = [...filtered].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    const hasMore = sorted.length > safeLimit;
    const page = sorted.slice(0, safeLimit);
    const oldestTs = page.length > 0 ? Number(page[page.length - 1]?.timestamp) || null : null;
    return {
      posts: page as T[],
      hasMore,
      nextCursor: hasMore ? oldestTs : null
    };
  }

  public queryPrivateChatPageFromMap<
    T extends { timestamp?: number; selfDestructAt?: number; hiddenForUsers?: string[] } = {
      timestamp?: number;
      selfDestructAt?: number;
      hiddenForUsers?: string[];
    }
  >(
    messages: T[],
    options?: { beforeTimestamp?: number; limit?: number; viewerUsername?: string }
  ): { messages: T[]; hasMore: boolean; nextCursor: number | null } {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(options?.limit) || 30)));
    const beforeTs =
      typeof options?.beforeTimestamp === 'number' && Number.isFinite(options.beforeTimestamp) && options.beforeTimestamp > 0
        ? options.beforeTimestamp
        : undefined;
    const viewerLower = String(options?.viewerUsername || '').trim().toLowerCase();
    const list = Array.isArray(messages) ? messages : [];
    const filtered = list.filter((pm) => {
      if (!pm) return false;
      if (pm.selfDestructAt && Date.now() >= Number(pm.selfDestructAt)) return false;
      if (viewerLower && Array.isArray(pm.hiddenForUsers) && pm.hiddenForUsers.includes(viewerLower)) return false;
      if (beforeTs && (Number(pm.timestamp) || 0) >= beforeTs) return false;
      return true;
    });
    const total = filtered.length;
    const startIdx = Math.max(0, total - safeLimit);
    const page = filtered.slice(startIdx);
    const hasMore = startIdx > 0;
    const oldestTs = page.length > 0 ? Number(page[0]?.timestamp) || null : null;
    return {
      messages: page,
      hasMore,
      nextCursor: hasMore ? oldestTs : null
    };
  }
}

export const dataManager = DataManager.getInstance();
