/**
 * High-performance Socket Rate Limiter & Flood Guard (حماية المقابس والفلود)
 * Protects the Node.js event loop and chat rooms from rapid bot spam scripts,
 * and supports cross-node penalty propagation via SharedClusterStore when REDIS_URL is active.
 */

export interface FloodGuardClusterBridge {
  reportFloodActivity(
    identifier: string,
    maxActionsInWindow: number,
    windowMs: number,
    penaltyMs: number
  ): Promise<boolean>;
  publishFloodPenalty(op: 'ban' | 'clear', identifier: string, until?: number): Promise<boolean>;
  onFloodPenalty(
    handler: (event: { op: 'ban' | 'clear'; identifier: string; until: number }) => void
  ): () => void;
}

interface RateBucket {
  tokens: number;
  lastRefill: number;
  burstCount: number;
}

export class SocketFloodGuard {
  private buckets = new Map<string, RateBucket>();
  private bannedUntil = new Map<string, number>();
  private clusterBridge: FloodGuardClusterBridge | null = null;
  private detachClusterListener: (() => void) | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;

  private readonly maxBuckets = 10000;

  // Default configuration: max 25 actions per 3-second window per socket/identity
  constructor(
    private capacity: number = 25,
    private refillRatePerSec: number = 8,
    private cooldownPenaltyMs: number = 4000
  ) {
    // Auto-prune stale buckets every 5 minutes without keeping the event loop alive
    this.cleanupTimer = setInterval(() => this.cleanup(), 5 * 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  /**
   * Bind an optional Redis/cluster bridge so cooldown bans and distributed bursts
   * synchronize automatically across horizontal server nodes.
   */
  public bindClusterBridge(bridge: FloodGuardClusterBridge | null): void {
    if (this.detachClusterListener) {
      this.detachClusterListener();
      this.detachClusterListener = null;
    }
    this.clusterBridge = bridge;
    if (bridge) {
      this.detachClusterListener = bridge.onFloodPenalty((evt) => {
        if (!evt || !evt.identifier) return;
        if (evt.op === 'clear') {
          this.bannedUntil.delete(evt.identifier);
          this.buckets.delete(evt.identifier);
        } else if (evt.op === 'ban' && evt.until > Date.now()) {
          const existing = this.bannedUntil.get(evt.identifier) || 0;
          if (evt.until > existing) {
            this.bannedUntil.set(evt.identifier, evt.until);
          }
        }
      });
    }
  }

  /**
   * Synchronous fast-path check for Socket.IO middleware.
   * Also mirrors penalty triggers across cluster peers asynchronously when bound.
   */
  public isAllowed(identifier: string, isExempt: boolean = false, distributedKey?: string): boolean {
    if (isExempt || !identifier) return true;

    const now = Date.now();
    const keysToCheck = distributedKey && distributedKey !== identifier ? [identifier, distributedKey] : [identifier];

    for (const key of keysToCheck) {
      const penaltyUntil = this.bannedUntil.get(key);
      if (penaltyUntil && now < penaltyUntil) {
        return false;
      }
    }

    let bucket = this.buckets.get(identifier);
    if (!bucket) {
      if (this.buckets.size >= this.maxBuckets) {
        this.cleanup();
        if (this.buckets.size >= this.maxBuckets) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      bucket = {
        tokens: this.capacity,
        lastRefill: now,
        burstCount: 0
      };
      this.buckets.set(identifier, bucket);
    }

    const elapsedSec = (now - bucket.lastRefill) / 1000;
    if (elapsedSec > 0) {
      bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsedSec * this.refillRatePerSec);
      bucket.lastRefill = now;
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      bucket.burstCount = Math.max(0, bucket.burstCount - 1);

      // Fire-and-forget cluster-wide distributed burst tracking for shared identity/IP keys
      if (this.clusterBridge && distributedKey) {
        const windowMs = Math.max(3000, Math.round((this.capacity / Math.max(1, this.refillRatePerSec)) * 1000));
        void this.clusterBridge
          .reportFloodActivity(distributedKey, this.capacity * 2, windowMs, this.cooldownPenaltyMs)
          .then((allowed) => {
            if (!allowed) {
              const until = Date.now() + this.cooldownPenaltyMs;
              this.bannedUntil.set(distributedKey, until);
            }
          })
          .catch(() => {});
      }
      return true;
    }

    bucket.burstCount += 1;
    if (bucket.burstCount >= 5) {
      const until = now + this.cooldownPenaltyMs;
      this.bannedUntil.set(identifier, until);
      if (distributedKey) {
        this.bannedUntil.set(distributedKey, until);
        if (this.clusterBridge) {
          void this.clusterBridge.publishFloodPenalty('ban', distributedKey, until).catch(() => {});
        }
      } else if (this.clusterBridge) {
        void this.clusterBridge.publishFloodPenalty('ban', identifier, until).catch(() => {});
      }
      bucket.tokens = 0;
      bucket.burstCount = 0;
    }

    return false;
  }

  /**
   * Async strict distributed check across cluster nodes (used for API/test verification).
   */
  public async isAllowedDistributed(identifier: string, isExempt: boolean = false): Promise<boolean> {
    if (isExempt || !identifier) return true;
    if (!this.isAllowed(identifier, false)) return false;
    if (this.clusterBridge) {
      const windowMs = Math.max(3000, Math.round((this.capacity / Math.max(1, this.refillRatePerSec)) * 1000));
      const allowed = await this.clusterBridge.reportFloodActivity(
        identifier,
        this.capacity,
        windowMs,
        this.cooldownPenaltyMs
      );
      if (!allowed) {
        this.bannedUntil.set(identifier, Date.now() + this.cooldownPenaltyMs);
        return false;
      }
    }
    return true;
  }

  public reset(identifier: string): void {
    this.buckets.delete(identifier);
    this.bannedUntil.delete(identifier);
    if (this.clusterBridge) {
      void this.clusterBridge.publishFloodPenalty('clear', identifier, 0).catch(() => {});
    }
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [id, until] of this.bannedUntil.entries()) {
      if (now >= until) this.bannedUntil.delete(id);
    }
    for (const [id, bucket] of this.buckets.entries()) {
      if (now - bucket.lastRefill > 10 * 60 * 1000) {
        this.buckets.delete(id);
      }
    }
  }
  public destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.detachClusterListener) {
      this.detachClusterListener();
      this.detachClusterListener = null;
    }
    this.clusterBridge = null;
    this.buckets.clear();
    this.bannedUntil.clear();
  }
}

export const socketFloodGuard = new SocketFloodGuard();
