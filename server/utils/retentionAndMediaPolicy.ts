export interface EphemeralFallbackPolicyInput {
  requestedAllowFallback?: boolean;
  isExternalConfigured?: boolean;
  nodeEnv?: string;
  hasPersistentDisk?: boolean;
  allowEnvVar?: string;
}

/**
 * Determines whether media/local ephemeral fallback writes to local disk are allowed.
 * Strict policy:
 * - Explicit ALLOW_EPHEMERAL_LOCAL_FALLBACK=false ALWAYS disables local disk fallback,
 *   even if external Cloudinary storage is not configured.
 * - In production without a persistent disk volume, fallback is disabled unless
 *   ALLOW_EPHEMERAL_LOCAL_FALLBACK=true is explicitly provided.
 */
export function resolveAllowEphemeralLocalFallback(input: EphemeralFallbackPolicyInput): boolean {
  if (input.requestedAllowFallback === false) return false;
  const envVal = String(input.allowEnvVar ?? '').trim().toLowerCase();
  if (envVal === 'false' || envVal === '0' || envVal === 'no') {
    return false;
  }
  const isProd = String(input.nodeEnv ?? '').trim().toLowerCase() === 'production';
  if (isProd && !input.hasPersistentDisk && envVal !== 'true') {
    return false;
  }
  return true;
}

const STATIC_ASSET_PREFIXES = [
  '/assets/',
  '/uploads/',
  '/fonts/',
  '/media/',
  '/avatars/',
  '/banners/',
  '/icons/',
  '/.well-known/'
];

const STATIC_ROOT_FILENAMES = new Set([
  '/sw.js',
  '/manifest.webmanifest',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico'
]);

const STATIC_ASSET_EXT_REGEX =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|webp|gif|svg|ico|avif|woff2?|ttf|otf|eot|mp3|wav|ogg|m4a|aac|mp4|webm|mov|json|webmanifest|xml|txt)$/i;

/**
 * Ensures missing production bundles, images, fonts, audio, or uploaded media
 * return HTTP 404 instead of falling back to index.html.
 */
export function shouldReturn404ForMissingStaticAsset(rawPath?: string | null): boolean {
  const cleanPath = String(rawPath || '')
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase();
  if (!cleanPath || cleanPath === '/') return false;
  if (STATIC_ROOT_FILENAMES.has(cleanPath)) return true;
  if (STATIC_ASSET_PREFIXES.some((prefix) => cleanPath.startsWith(prefix))) {
    return true;
  }
  return STATIC_ASSET_EXT_REGEX.test(cleanPath);
}

export interface RetentionLimitsShape {
  roomMaxMessages: number;
  wallMaxPosts: number;
  privateMaxMessages: number;
  ephemeralRoomsMode?: boolean;
  ephemeralPrivateMode?: boolean;
}

export const RETENTION_HARD_CAPS = {
  ROOM_MAX_MIN: 10,
  ROOM_MAX_LIMIT: 500,
  WALL_MAX_MIN: 10,
  WALL_MAX_LIMIT: 300,
  PRIVATE_MAX_MIN: 10,
  PRIVATE_MAX_LIMIT: 300,
  MONITOR_LOGS_RAM_CAP: 1500,
  IP_HISTORY_CAP: 20,
  FINGERPRINT_HISTORY_CAP: 15,
  DEVICE_HISTORY_CAP: 10,
  POINTS_LEDGER_USERS_CAP: 500,
  GUEST_SESSION_IDLE_MS: 15 * 60 * 1000
} as const;

export function clampRetentionNumber(raw: unknown, min: number, max: number, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

export function clampMessageRetentionLimits(
  input: Partial<RetentionLimitsShape> | null | undefined,
  base: RetentionLimitsShape = {
    roomMaxMessages: 200,
    wallMaxPosts: 100,
    privateMaxMessages: 100,
    ephemeralRoomsMode: true,
    ephemeralPrivateMode: true
  }
): RetentionLimitsShape {
  const src = input && typeof input === 'object' ? input : {};
  return {
    roomMaxMessages: clampRetentionNumber(
      src.roomMaxMessages,
      RETENTION_HARD_CAPS.ROOM_MAX_MIN,
      RETENTION_HARD_CAPS.ROOM_MAX_LIMIT,
      clampRetentionNumber(base.roomMaxMessages, RETENTION_HARD_CAPS.ROOM_MAX_MIN, RETENTION_HARD_CAPS.ROOM_MAX_LIMIT, 200)
    ),
    wallMaxPosts: clampRetentionNumber(
      src.wallMaxPosts,
      RETENTION_HARD_CAPS.WALL_MAX_MIN,
      RETENTION_HARD_CAPS.WALL_MAX_LIMIT,
      clampRetentionNumber(base.wallMaxPosts, RETENTION_HARD_CAPS.WALL_MAX_MIN, RETENTION_HARD_CAPS.WALL_MAX_LIMIT, 100)
    ),
    privateMaxMessages: clampRetentionNumber(
      src.privateMaxMessages,
      RETENTION_HARD_CAPS.PRIVATE_MAX_MIN,
      RETENTION_HARD_CAPS.PRIVATE_MAX_LIMIT,
      clampRetentionNumber(base.privateMaxMessages, RETENTION_HARD_CAPS.PRIVATE_MAX_MIN, RETENTION_HARD_CAPS.PRIVATE_MAX_LIMIT, 100)
    ),
    ephemeralRoomsMode:
      src.ephemeralRoomsMode !== undefined ? Boolean(src.ephemeralRoomsMode) : base.ephemeralRoomsMode !== false,
    ephemeralPrivateMode:
      src.ephemeralPrivateMode !== undefined ? Boolean(src.ephemeralPrivateMode) : base.ephemeralPrivateMode !== false
  };
}

export function pruneMessagesByRoomLimit<T extends { room?: string }>(msgs: T[], roomMax: number): T[] {
  const limit = clampRetentionNumber(roomMax, 1, RETENTION_HARD_CAPS.ROOM_MAX_LIMIT, 200);
  if (!Array.isArray(msgs) || msgs.length === 0) return msgs;
  const countByRoom: Record<string, number> = {};
  const keep = new Array<boolean>(msgs.length).fill(true);
  let removed = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m) {
      keep[i] = false;
      removed++;
      continue;
    }
    const r = String(m.room || 'الغرفة العامة').trim().toLowerCase();
    countByRoom[r] = (countByRoom[r] || 0) + 1;
    if (countByRoom[r] > limit) {
      keep[i] = false;
      removed++;
    }
  }
  return removed > 0 ? msgs.filter((_, idx) => keep[idx]) : msgs;
}

export function pushBoundedUniqueHistory(
  arr: string[] | undefined,
  item: string | undefined | null,
  maxItems: number
): string[] {
  const list = Array.isArray(arr) ? arr.slice() : [];
  const val = typeof item === 'string' ? item.trim() : '';
  if (val) {
    const existingIdx = list.indexOf(val);
    if (existingIdx !== -1) {
      list.splice(existingIdx, 1);
    }
    list.push(val);
  }
  const safeMax = Math.max(1, Math.floor(maxItems));
  if (list.length > safeMax) {
    return list.slice(list.length - safeMax);
  }
  return list;
}
