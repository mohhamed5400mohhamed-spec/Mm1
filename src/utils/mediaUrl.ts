/**
 * Shared media URL detection, normalization, and upload limit constants.
 * Ensures videos & audio with query strings and iPhone HEVC/.mov or WebM/OGG Cloudinary assets play reliably across Android & iOS.
 */

export const MAX_MEDIA_UPLOAD_MB = 50;
export const MAX_MEDIA_UPLOAD_BYTES = MAX_MEDIA_UPLOAD_MB * 1024 * 1024;

const VIDEO_EXT_PATTERN = /\.(mp4|webm|mov|m4v|ogg|3gp|mkv|avi)(\?|#|$)/i;
const STRICT_AUDIO_EXT_PATTERN = /\.(mp3|m4a|aac|wav|opus|flac)(\?|#|$)/i;
const AUDIO_OR_CONTAINER_PATTERN = /\.(mp3|m4a|aac|wav|ogg|opus|flac|webm)(\?|#|$)/i;

export function toSafeHttpOrRelativeUrl(url?: string | null, fallback = '#'): string {
  if (!url || typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function isAudioMediaUrl(url?: string | null, mediaType?: string | null): boolean {
  if (mediaType === 'audio') return true;
  if (mediaType === 'video' || mediaType === 'image' || mediaType === 'sticker') return false;
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:audio')) return true;
  if (trimmed.includes('voice_') && AUDIO_OR_CONTAINER_PATTERN.test(trimmed)) return true;
  return STRICT_AUDIO_EXT_PATTERN.test(trimmed);
}

export function isVideoMediaUrl(url?: string | null, mediaType?: string | null): boolean {
  if (mediaType === 'video') return true;
  if (mediaType === 'audio' || mediaType === 'image' || mediaType === 'sticker') return false;
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:video')) return true;
  if (trimmed.startsWith('data:audio') || STRICT_AUDIO_EXT_PATTERN.test(trimmed)) return false;
  if (trimmed.includes('voice_') && AUDIO_OR_CONTAINER_PATTERN.test(trimmed)) return false;
  return VIDEO_EXT_PATTERN.test(trimmed);
}

/**
 * Rewrites ALL Cloudinary video URLs (`.mp4`, `.mov`, `.m4v`, `.3gp`, `.mkv`, `.avi` — including iPhone HEVC/H.265 `.mp4`)
 * on the fly to universal H.264/AAC `.mp4` (`f_mp4,vc_h264,ac_aac`) so videos play seamlessly across Android, iOS, Chrome, and Windows.
 */
export function normalizePlayableVideoUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  if (
    /res\.cloudinary\.com\/[^/]+\/video\/upload\//i.test(trimmed) &&
    /\.(mp4|m4v|mov|3gp|mkv|avi)(\?|#|$)/i.test(trimmed)
  ) {
    const profile = getEffectiveQualityProfile();
    const vidQ = profile.videoQualityToken || 'q_auto:low';
    const vidW = profile.videoMaxWidth || 480;
    if (
      trimmed.includes(`f_mp4,vc_h264,ac_aac,${vidQ},c_limit,w_${vidW}/`) &&
      /\.mp4(\?|#|$)/i.test(trimmed)
    ) {
      return trimmed;
    }
    const uploadMarker = '/video/upload/';
    const idx = trimmed.indexOf(uploadMarker);
    if (idx !== -1) {
      let afterUpload = trimmed.slice(idx + uploadMarker.length);
      const firstSegment = afterUpload.split('/')[0] || '';
      if (!/^v\d+$/.test(firstSegment) && /(f_|vc_|ac_|q_|w_|h_|c_)/.test(firstSegment)) {
        afterUpload = afterUpload.slice(firstSegment.length + 1);
      }
      const mp4After = afterUpload.replace(/\.(mp4|m4v|mov|3gp|mkv|avi)(?=(\?|#|$))/i, '.mp4');
      return `${trimmed.slice(0, idx + uploadMarker.length)}f_mp4,vc_h264,ac_aac,${vidQ},c_limit,w_${vidW}/${mp4After}`;
    }
  }

  return trimmed;
}

/**
 * Rewrites Cloudinary audio/voice notes (especially `.webm`/`.ogg`/`.opus` recorded on Android/Desktop)
 * to universal `MP3` (`f_mp3`) so iOS Safari and all mobile browsers play them without codec errors.
 */
export function normalizePlayableAudioUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  if (
    /res\.cloudinary\.com\/.+\/(video|raw)\/upload\//i.test(trimmed) &&
    /\.(webm|ogg|opus|3gp|mkv|avi|mov)(\?|#|$)/i.test(trimmed)
  ) {
    const transformed = trimmed.includes('/upload/f_mp3')
      ? trimmed
      : trimmed.replace('/upload/', '/upload/f_mp3/');
    return transformed.replace(/\.(webm|ogg|opus|3gp|mkv|avi|mov)(?=(\?|#|$))/i, '.mp3');
  }

  return normalizePlayableVideoUrl(trimmed);
}

/**
 * Extracts a lightweight audio-only MP3 stream from Cloudinary video URLs when used
 * inside background <audio> so mobile devices avoid double video downloads and container errors.
 */
export function normalizeBackgroundAudioTrackUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  if (
    /res\.cloudinary\.com\/.+\/video\/upload\//i.test(trimmed) &&
    /\.(mp4|m4v|mov|webm|ogg|3gp|mkv|avi)(\?|#|$)/i.test(trimmed)
  ) {
    let cleaned = trimmed.replace(/\/video\/upload\/f_mp4[^/]*\//i, '/video/upload/');
    if (!cleaned.includes('/video/upload/f_mp3')) {
      cleaned = cleaned.replace('/video/upload/', '/video/upload/f_mp3/');
    }
    return cleaned.replace(/\.(mp4|m4v|mov|webm|ogg|3gp|mkv|avi)(?=(\?|#|$))/i, '.mp3');
  }

  return normalizePlayableAudioUrl(trimmed);
}

import { getEffectiveQualityProfile } from './networkQualityEngine';

/**
 * Optimizes Cloudinary image URLs (including animated GIFs) dynamically to minimal bytes:
 * - Avatars (`isAvatar: true`): resized to `56x56` (or `options.maxWidth` clamped `32..96`) with `q_auto:low`
 * - Animated GIFs: converted to lossy animated WebP/AVIF/GIF (`f_auto,fl_lossy,q_auto:low,c_limit,w_<max>`)
 * - Static images: `f_auto,q_auto:low|eco|good|best,c_limit,w_<max>`
 * Preserves SVGs, data:, and blob: URLs untouched.
 */
export function optimizeCloudinaryImageUrl(
  url?: string | null,
  options?: { maxWidth?: number; quality?: 'auto' | 'low' | 'eco' | 'good' | 'best'; isAvatar?: boolean; forceQuality?: boolean }
): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
  if (!/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed)) return trimmed;
  if (/\.svg(\?|#|$)/i.test(trimmed)) return trimmed;

  const isGif = /\.gif(\?|#|$)/i.test(trimmed);
  const uploadMarker = '/image/upload/';
  const idx = trimmed.indexOf(uploadMarker);
  if (idx === -1) return trimmed;
  let afterUpload = trimmed.slice(idx + uploadMarker.length);
  const firstSegment = afterUpload.split('/')[0] || '';
  const hasExistingTransform = !/^v\d+$/.test(firstSegment) && /(f_|q_|w_|h_|c_|e_|fl_)/.test(firstSegment);

  // Never overwrite explicit blurred-preview transforms
  if (hasExistingTransform && firstSegment.includes('e_blur:')) {
    return trimmed;
  }

  const profile = getEffectiveQualityProfile();
  const widthScale = profile.compressionWidthScale || 1;
  // Honor Admin Control Panel quality unless caller explicitly requests forceQuality
  let qToken = profile.cloudinaryQualityToken;
  if (options?.forceQuality && options?.quality && options.quality !== 'auto') {
    qToken = `q_auto:${options.quality}` as typeof qToken;
  }

  if (options?.isAvatar) {
    if (hasExistingTransform) {
      afterUpload = afterUpload.slice(firstSegment.length + 1);
    }
    const baseAvatarSize = options?.maxWidth || profile.cloudinaryAvatarMaxWidth || 56;
    const avatarSize = Math.max(
      32,
      Math.min(144, Math.round((options?.maxWidth ? baseAvatarSize * widthScale : baseAvatarSize)))
    );
    const gifFlag = isGif ? ',fl_lossy' : '';
    return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto${gifFlag},${qToken},c_fill,g_auto,w_${avatarSize},h_${avatarSize}/${afterUpload}`;
  }

  if (hasExistingTransform) {
    if (!options?.maxWidth && !options?.quality) {
      return trimmed;
    }
    afterUpload = afterUpload.slice(firstSegment.length + 1);
  }

  const maxWidth = options?.maxWidth
    ? Math.max(28, Math.min(1600, Math.round(options.maxWidth * widthScale)))
    : profile.cloudinaryImageMaxWidth;
  if (isGif) {
    return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto,fl_lossy,${qToken},c_limit,w_${maxWidth}/${afterUpload}`;
  }
  const transform = `f_auto,${qToken},c_limit,w_${maxWidth}`;
  return `${trimmed.slice(0, idx + uploadMarker.length)}${transform}/${afterUpload}`;
}

/**
 * Generates an ultra-lightweight low-res blurred preview URL
 * for Cloudinary chat/PM/wall images prior to full-resolution tap, and downsizes GIFs cleanly.
 */
export function getCloudinaryBlurredPreviewUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
  if (!/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed)) return trimmed;
  if (/\.svg(\?|#|$)/i.test(trimmed)) return trimmed;

  const uploadMarker = '/image/upload/';
  const idx = trimmed.indexOf(uploadMarker);
  if (idx === -1) return trimmed;
  let afterUpload = trimmed.slice(idx + uploadMarker.length);
  const firstSegment = afterUpload.split('/')[0] || '';
  if (!/^v\d+$/.test(firstSegment) && /(f_|q_|w_|h_|c_|e_|fl_)/.test(firstSegment)) {
    afterUpload = afterUpload.slice(firstSegment.length + 1);
  }
  const profile = getEffectiveQualityProfile();
  if (/\.gif(\?|#|$)/i.test(trimmed)) {
    const gifW = Math.max(96, Math.min(240, Math.round(120 * (profile.compressionWidthScale || 1))));
    return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto,fl_lossy,${profile.cloudinaryQualityToken},c_limit,w_${gifW}/${afterUpload}`;
  }
  return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto,q_auto:low,c_limit,w_72,e_blur:500/${afterUpload}`;
}

/**
 * Generates a bandwidth-optimized Cloudinary image URL for lightbox/modal viewing,
 * adapting resolution and quality to the Admin Control Panel compression level.
 */
export function getCloudinaryFullImageUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
  if (!/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(trimmed)) return trimmed;
  if (/\.svg(\?|#|$)/i.test(trimmed)) return trimmed;

  const uploadMarker = '/image/upload/';
  const idx = trimmed.indexOf(uploadMarker);
  if (idx === -1) return trimmed;
  let afterUpload = trimmed.slice(idx + uploadMarker.length);
  const firstSegment = afterUpload.split('/')[0] || '';
  if (!/^v\d+$/.test(firstSegment) && /(f_|q_|w_|h_|c_|e_|fl_)/.test(firstSegment)) {
    afterUpload = afterUpload.slice(firstSegment.length + 1);
  }
  const profile = getEffectiveQualityProfile();
  const fullW = profile.fullImageMaxWidth || 840;
  const fullQ = profile.fullImageQualityToken || 'q_auto:eco';
  if (/\.gif(\?|#|$)/i.test(trimmed)) {
    const gifFullW = Math.max(320, Math.min(960, Math.round(fullW * 0.6)));
    return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto,fl_lossy,${fullQ},c_limit,w_${gifFullW}/${afterUpload}`;
  }
  return `${trimmed.slice(0, idx + uploadMarker.length)}f_auto,${fullQ},c_limit,w_${fullW}/${afterUpload}`;
}

/**
 * Extracts a lightweight poster thumbnail from a Cloudinary video URL
 * so message timelines never preload/mount heavy <video> players until clicked.
 */
export function getCloudinaryVideoThumbnailUrl(url?: string | null): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (!/res\.cloudinary\.com\/[^/]+\/video\/upload\//i.test(trimmed)) return '';

  const uploadMarker = '/video/upload/';
  const idx = trimmed.indexOf(uploadMarker);
  if (idx === -1) return '';
  let afterUpload = trimmed.slice(idx + uploadMarker.length);
  const firstSegment = afterUpload.split('/')[0] || '';
  if (!/^v\d+$/.test(firstSegment) && /(f_|q_|w_|h_|c_|so_|vc_|ac_)/.test(firstSegment)) {
    afterUpload = afterUpload.slice(firstSegment.length + 1);
  }
  const profile = getEffectiveQualityProfile();
  const thumbW = profile.videoThumbWidth || 220;
  const thumbQ = profile.cloudinaryQualityToken || 'q_auto:low';
  const jpgAfter = afterUpload.replace(/\.(mp4|webm|mov|m4v|ogg|3gp|mkv|avi)(?=(\?|#|$))/i, '.jpg');
  return `${trimmed.slice(0, idx + uploadMarker.length)}so_0,w_${thumbW},c_limit,${thumbQ},f_auto/${jpgAfter}`;
}

/**
 * Produces an ordered, deduplicated fallback URL chain for any image URL:
 * 1. Exact primary URL
 * 2. Cloudinary transform-stripped raw HTTPS URL (recovers if transform/format fails)
 * 3. Cloudinary safe `.webp` / `.jpg` fallback (for HEIC/legacy containers)
 */
export function getCloudinaryFallbackImageUrls(
  primaryUrl?: string | null,
  rawOriginalUrl?: string | null
): string[] {
  const candidates: string[] = [];
  const pushUnique = (u?: string | null) => {
    const clean = typeof u === 'string' ? u.trim() : '';
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  pushUnique(primaryUrl);
  pushUnique(rawOriginalUrl);

  const probeSource = (rawOriginalUrl || primaryUrl || '').trim();
  if (/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(probeSource)) {
    const uploadMarker = '/image/upload/';
    const idx = probeSource.indexOf(uploadMarker);
    if (idx !== -1) {
      let afterUpload = probeSource.slice(idx + uploadMarker.length);
      const firstSegment = afterUpload.split('/')[0] || '';
      if (!/^v\d+$/.test(firstSegment) && /(f_|q_|w_|h_|c_|e_|g_)/.test(firstSegment)) {
        afterUpload = afterUpload.slice(firstSegment.length + 1);
      }
      const rawUrl = `${probeSource.slice(0, idx + uploadMarker.length)}${afterUpload}`.replace(/^http:\/\//i, 'https://');
      pushUnique(rawUrl);
      if (/\.(heic|heif)(\?|#|$)/i.test(rawUrl)) {
        pushUnique(rawUrl.replace(/\.(heic|heif)(?=(\?|#|$))/i, '.webp'));
        pushUnique(rawUrl.replace(/\.(heic|heif)(?=(\?|#|$))/i, '.jpg'));
      }
    }
  }

  return candidates;
}
