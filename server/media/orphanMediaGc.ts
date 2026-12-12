import { v2 as cloudinary } from 'cloudinary';

export interface ActiveMediaRefCollector {
  getAllActiveUrls: () => Set<string>;
}

export type MediaDeleterFn = (url: string) => Promise<boolean>;

const pendingDestroyQueue = new Set<string>();
let gcTimer: NodeJS.Timeout | null = null;
let collectorRef: ActiveMediaRefCollector | null = null;
let customDeleterRef: MediaDeleterFn | null = null;

function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_URL ||
    (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)
  );
}

function isLocalUploadUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  return trimmed.startsWith('/uploads/') || /^https?:\/\/[^/]+\/uploads\//i.test(trimmed);
}

function isManagedExternalUploadUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  // Never try to delete arbitrary third-party links unless they match configured CDN/public URL or /uploads/
  const pubBase = String(process.env.STORAGE_PUBLIC_URL || process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (pubBase && trimmed.startsWith(pubBase)) return true;
  return Boolean(parseCloudinaryMediaUrl(trimmed)) || isLocalUploadUrl(trimmed);
}

/**
 * Extract Cloudinary public_id & resource_type from a delivery URL safely.
 * Example: https://res.cloudinary.com/<cloud>/image/upload/v123/hassanpro_media/abc.webp
 * -> { resourceType: 'image', publicId: 'hassanpro_media/abc' }
 */
export function parseCloudinaryMediaUrl(rawUrl?: string | null): { resourceType: 'image' | 'video' | 'raw'; publicId: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.includes('res.cloudinary.com/')) return null;

  try {
    const u = new URL(trimmed);
    const match = u.pathname.match(/\/(image|video|raw)\/upload\/(.+)$/i);
    if (!match || !match[2]) return null;
    const resourceType = match[1].toLowerCase() as 'image' | 'video' | 'raw';
    const rawParts = match[2].replace(/^\/+/, '').split('/').filter(Boolean);
    const cleanParts: string[] = [];
    for (let i = 0; i < rawParts.length; i++) {
      const seg = rawParts[i];
      if (/^v\d+$/.test(seg) && cleanParts.length === 0) continue;
      if (cleanParts.length === 0 && /^(?:[a-z]{1,4}_[^/,]+)(?:,[a-z]{1,4}_[^/,]+)*$/i.test(seg)) {
        continue;
      }
      cleanParts.push(seg);
    }
    const tail = cleanParts.join('/');
    const lastDot = tail.lastIndexOf('.');
    const publicId = lastDot > 0 ? tail.slice(0, lastDot) : tail;
    if (!publicId || publicId.length < 3) return null;
    // Protect core default seed assets unless explicitly in our upload folders
    const allowedPrefixes = [
      'hassanpro_',
      'banners/',
      'avatars/',
      'emblems/',
      'wall/',
      'stories/',
      'voice/',
      'audio/',
      'chat/',
      'gifs/',
      'stickers/'
    ];
    if (!allowedPrefixes.some((prefix) => publicId.startsWith(prefix))) return null;
    return { resourceType, publicId };
  } catch {
    return null;
  }
}

export function registerMediaRefCollector(collector: ActiveMediaRefCollector): void {
  collectorRef = collector;
}

export function registerMediaDeleter(deleter: MediaDeleterFn): void {
  customDeleterRef = deleter;
}

export function scheduleOrphanMediaCleanup(urls: Array<string | undefined | null>): void {
  const canDeleteCloud = isCloudinaryConfigured();
  const hasCustomDeleter = Boolean(customDeleterRef);
  for (const url of urls) {
    if (!url || typeof url !== 'string') continue;
    const trimmed = url.trim();
    if (!trimmed) continue;
    if (trimmed.includes('res.cloudinary.com/')) {
      if (canDeleteCloud && parseCloudinaryMediaUrl(trimmed)) {
        pendingDestroyQueue.add(trimmed);
      }
      continue;
    }
    if (hasCustomDeleter && (isLocalUploadUrl(trimmed) || isManagedExternalUploadUrl(trimmed))) {
      pendingDestroyQueue.add(trimmed);
    }
  }
  if (pendingDestroyQueue.size === 0 || gcTimer) return;

  gcTimer = setTimeout(() => {
    gcTimer = null;
    flushOrphanMediaCleanup().catch(() => {});
  }, 15_000);
  gcTimer.unref?.();
}

export async function flushOrphanMediaCleanup(): Promise<{ deleted: number; skippedReferenced: number }> {
  if (pendingDestroyQueue.size === 0) {
    return { deleted: 0, skippedReferenced: 0 };
  }

  const batch = Array.from(pendingDestroyQueue).slice(0, 25);
  for (const u of batch) pendingDestroyQueue.delete(u);

  const activeUrls = collectorRef ? collectorRef.getAllActiveUrls() : new Set<string>();
  const activePublicIds = new Set<string>();
  const activeNormalizedPaths = new Set<string>();
  for (const activeUrl of activeUrls) {
    const parsed = parseCloudinaryMediaUrl(activeUrl);
    if (parsed) activePublicIds.add(parsed.publicId);
    try {
      if (activeUrl.startsWith('/uploads/')) {
        activeNormalizedPaths.add(activeUrl.split('?')[0]);
      } else if (/^https?:\/\//i.test(activeUrl)) {
        const u = new URL(activeUrl);
        if (u.pathname.startsWith('/uploads/')) {
          activeNormalizedPaths.add(u.pathname);
        }
      }
    } catch {}
  }

  let deleted = 0;
  let skippedReferenced = 0;

  for (const url of batch) {
    if (activeUrls.has(url)) {
      skippedReferenced += 1;
      continue;
    }

    const parsedCloud = parseCloudinaryMediaUrl(url);
    if (parsedCloud) {
      if (!isCloudinaryConfigured()) continue;
      if (activePublicIds.has(parsedCloud.publicId)) {
        skippedReferenced += 1;
        continue;
      }
      try {
        await cloudinary.uploader.destroy(parsedCloud.publicId, { resource_type: parsedCloud.resourceType });
        deleted += 1;
      } catch (err) {
        console.warn(`[Media GC] Could not destroy orphan Cloudinary asset (${parsedCloud.publicId}):`, err);
      }
      continue;
    }

    // Local /uploads/ or configured external object storage
    let normalizedUploadPath = '';
    try {
      if (url.startsWith('/uploads/')) normalizedUploadPath = url.split('?')[0];
      else if (/^https?:\/\//i.test(url)) {
        const u = new URL(url);
        if (u.pathname.startsWith('/uploads/')) normalizedUploadPath = u.pathname;
      }
    } catch {}
    if (normalizedUploadPath && activeNormalizedPaths.has(normalizedUploadPath)) {
      skippedReferenced += 1;
      continue;
    }

    if (customDeleterRef && (isLocalUploadUrl(url) || isManagedExternalUploadUrl(url))) {
      try {
        const ok = await customDeleterRef(url);
        if (ok) deleted += 1;
      } catch (err) {
        console.warn('[Media GC] Could not delete orphan storage file:', err);
      }
    }
  }

  if (pendingDestroyQueue.size > 0 && !gcTimer) {
    gcTimer = setTimeout(() => {
      gcTimer = null;
      flushOrphanMediaCleanup().catch(() => {});
    }, 10_000);
    gcTimer.unref?.();
  }

  return { deleted, skippedReferenced };
}
