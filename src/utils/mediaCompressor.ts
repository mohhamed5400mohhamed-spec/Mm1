/**
 * High-performance Client-side Media Compression & Optimization Utility
 * Prevents socket buffer crashes, memory bottlenecks, and browser freezing.
 */

import { computeCompressionScaling, getEffectiveQualityProfile } from './networkQualityEngine';

export interface CompressionResult {
  dataUrl: string;
  type: 'image' | 'video' | 'audio';
  originalSize: number;
  compressedSize: number;
  width?: number;
  height?: number;
}

/**
 * Compresses an image file client-side using HTML5 Canvas
 * Adapts dimensions and quality automatically to network & admin quality settings.
 */
export async function compressImage(file: File, maxDimension?: number, quality?: number): Promise<CompressionResult> {
  const profile = getEffectiveQualityProfile();
  const targetMaxDim = typeof maxDimension === 'number' && maxDimension > 0 ? maxDimension : profile.imageMaxDim;
  const targetQuality = typeof quality === 'number' && quality > 0 ? quality : profile.imageQuality;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('فشل قراءة ملف الصورة'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('فشل تحميل الصورة'));
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > targetMaxDim || height > targetMaxDim) {
          if (width > height) {
            height = Math.round((height * targetMaxDim) / width);
            width = targetMaxDim;
          } else {
            width = Math.round((width * targetMaxDim) / height);
            height = targetMaxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return resolve({
            dataUrl: e.target?.result as string,
            type: 'image',
            originalSize: file.size,
            compressedSize: file.size,
            width,
            height
          });
        }

        // Draw image with smooth bilinear scaling
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        // Try WebP first for optimal compression, fallback to JPEG
        let dataUrl: string;
        try {
          dataUrl = canvas.toDataURL('image/webp', targetQuality);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', targetQuality);
          }
        } catch {
          dataUrl = canvas.toDataURL('image/jpeg', targetQuality);
        }

        const compressedSize = Math.round((dataUrl.length * 3) / 4);

        resolve({
          dataUrl,
          type: 'image',
          originalSize: file.size,
          compressedSize,
          width,
          height
        });
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export type UploadImagePurpose =
  | 'avatar'
  | 'profile'
  | 'frame'
  | 'memberBg'
  | 'banner'
  | 'emoji'
  | 'sticker'
  | 'gift'
  | 'emblem'
  | 'chat'
  | 'wall'
  | 'pm'
  | 'story'
  | 'room';

export const PURPOSE_MAX_BYTES: Record<string, number> = {
  frame: 55 * 1024, // 55 KB
  memberbg: 65 * 1024, // 65 KB
  avatar: 32 * 1024, // 32 KB
  profile: 60 * 1024, // 60 KB
  banner: 65 * 1024, // 65 KB
  emoji: 14 * 1024, // 14 KB
  sticker: 28 * 1024, // 28 KB
  gift: 24 * 1024, // 24 KB
  emblem: 20 * 1024, // 20 KB
  room: 90 * 1024, // 90 KB
  chat: 120 * 1024, // 120 KB
  pm: 120 * 1024, // 120 KB
  wall: 140 * 1024, // 140 KB
  story: 140 * 1024 // 140 KB
};

export const PURPOSE_DIRECT_CLIENT_MAX_BYTES: Record<string, number> = {
  frame: 500 * 1024,
  emblem: 700 * 1024,
  emoji: 40 * 1024,
  sticker: 100 * 1024,
  gift: 100 * 1024,
  profile: 500 * 1024,
  avatar: 500 * 1024
};

export function getPurposeMaxBytes(purpose?: string, compressionLevel?: number): number | null {
  if (!purpose) return null;
  const key = String(purpose).trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PURPOSE_MAX_BYTES, key)) {
    return null;
  }
  const baseBytes = PURPOSE_MAX_BYTES[key];
  const byteScale =
    typeof compressionLevel === 'number'
      ? computeCompressionScaling(compressionLevel).byteScale
      : getEffectiveQualityProfile().compressionByteScale;
  return Math.max(6 * 1024, Math.round(baseBytes * byteScale));
}

export function getDirectClientMaxBytes(purpose?: string): number | null {
  if (!purpose) return null;
  const key = String(purpose).trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PURPOSE_DIRECT_CLIENT_MAX_BYTES, key)) {
    return null;
  }
  return PURPOSE_DIRECT_CLIENT_MAX_BYTES[key];
}

export function formatMediaByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0KB';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1).replace(/\.0$/, '')}MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export async function isAnimatedWebpFile(file: File): Promise<boolean> {
  try {
    if (!file || (file.type !== 'image/webp' && !/\.webp$/i.test(file.name))) return false;
    const slice = file.slice(0, 128);
    const buf = new Uint8Array(await slice.arrayBuffer());
    if (buf.length < 24) return false;
    const text = String.fromCharCode(...buf);
    return text.includes('RIFF') && text.includes('WEBP') && text.includes('ANIM');
  } catch {
    return false;
  }
}

export interface ImageUploadCompressionOptions {
  maxDimension?: number;
  quality?: number;
  purpose?: UploadImagePurpose;
  skipCompression?: boolean;
}

/**
 * Compresses an image File directly into a smaller WebP File for binary upload:
 * - For targeted purposes (frame, memberBg, avatar, banner, emoji, sticker, gift):
 *   - If file.size <= purpose maxBytes: accepts as-is.
 *   - Animated GIFs / animated WebPs are kept intact client-side so the server compresses them while preserving animation.
 *   - Static images > maxBytes are converted to WebP and iteratively compressed <= maxBytes while preserving exact aspect ratio (no cropping/stretching/distortion).
 */
export async function compressImageToFile(
  file: File,
  options: ImageUploadCompressionOptions = {}
): Promise<File> {
  try {
    if (options.skipCompression) return file;
    if (!file || !file.type || !file.type.startsWith('image/')) return file;
    // Preserve SVGs and animated GIFs / animated WebPs (handled by server sharp pipeline if > limit)
    if (file.type === 'image/gif' || /\.gif$/i.test(file.name) || file.type === 'image/svg+xml') {
      return file;
    }
    if (await isAnimatedWebpFile(file)) {
      return file;
    }

    const purposeKey = String(options.purpose || '').trim().toLowerCase();
    const purposeMaxBytes = getPurposeMaxBytes(options.purpose);
    const profile = getEffectiveQualityProfile();
    const targetMaxDim =
      typeof options.maxDimension === 'number' && options.maxDimension > 0
        ? options.maxDimension
        : profile.imageMaxDim;
    const targetQuality =
      typeof options.quality === 'number' && options.quality > 0
        ? options.quality
        : profile.imageQuality;

    // Tiny files already well under strict limits can pass through immediately without decoding overhead
    if (purposeMaxBytes !== null && file.size <= Math.min(16 * 1024, purposeMaxBytes)) {
      return file;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objectUrl;
      });

      const origW = img.naturalWidth || img.width;
      const origH = img.naturalHeight || img.height;
      if (!origW || !origH) return file;

      const encodeCanvasToWebp = async (w: number, h: number, quality: number): Promise<Blob | null> => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.clearRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        return await new Promise<Blob | null>((resolve) => {
          try {
            canvas.toBlob((b) => resolve(b), 'image/webp', quality);
          } catch {
            resolve(null);
          }
        });
      };

      // Targeted per-purpose strict byte-cap mode (static image -> WebP <= purposeMaxBytes, preserving aspect ratio)
      if (purposeMaxBytes !== null) {
        const widthScale = profile.compressionWidthScale || 1;
        const isSmallUiPurpose =
          Object.prototype.hasOwnProperty.call(PURPOSE_MAX_BYTES, purposeKey) &&
          PURPOSE_MAX_BYTES[purposeKey] <= 70 * 1024;
        const maxInitialDim = isSmallUiPurpose
          ? Math.max(240, Math.min(targetMaxDim, Math.round(480 * widthScale)))
          : Math.max(240, Math.min(1800, Math.round(targetMaxDim)));
        const needsDimCap = Math.max(origW, origH) > maxInitialDim;

        // If both byte size AND dimensions already satisfy admin limits, accept as-is!
        if (file.size <= purposeMaxBytes && !needsDimCap) {
          return file;
        }

        const minWidth = Math.min(
          origW,
          purposeMaxBytes <= 26 * 1024 ? 48 : purposeMaxBytes <= 70 * 1024 ? 80 : 120
        );
        const baseName = file.name.replace(/\.[^/.]+$/, '') || 'image';
        let bestBlob: Blob | null = null;

        // Pass 1: Capped proportional dimensions using admin's imageQuality as starting quality
        const initialScale = needsDimCap ? maxInitialDim / Math.max(origW, origH) : 1;
        const p1W = Math.max(1, Math.round(origW * initialScale));
        const p1H = Math.max(1, Math.round(origH * initialScale));

        const startQ = Number(Math.max(0.32, Math.min(0.92, targetQuality)).toFixed(2));
        const pass1Qualities = Array.from(
          new Set([
            startQ,
            Number(Math.max(0.28, startQ - 0.12).toFixed(2)),
            Number(Math.max(0.24, startQ - 0.24).toFixed(2)),
            0.42,
            0.32,
            0.24
          ])
        ).sort((a, b) => b - a);

        for (const q of pass1Qualities) {
          const blob = await encodeCanvasToWebp(p1W, p1H, q);
          if (!blob || blob.type !== 'image/webp') {
            // Browser does not support canvas WebP encoding (e.g. legacy WebView); let server sharp convert cleanly
            return file;
          }
          if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
          if (blob.size <= purposeMaxBytes) {
            return new File([blob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
          }
        }

        // Pass 2: Proportional scaling (exact aspect ratio preserved, never stretched/cropped)
        let scale = initialScale * Math.min(0.84, Math.max(0.24, Math.sqrt(purposeMaxBytes / (bestBlob?.size || file.size)) * 1.1));
        for (let attempt = 0; attempt < 6; attempt++) {
          const targetW = Math.max(minWidth, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * (targetW / origW)));
          for (const q of [Math.min(0.58, startQ), 0.44, 0.32, 0.22]) {
            const blob = await encodeCanvasToWebp(targetW, targetH, q);
            if (!blob || blob.type !== 'image/webp') break;
            if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
            if (blob.size <= purposeMaxBytes) {
              return new File([blob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
            }
          }
          if (targetW <= minWidth) break;
          scale *= 0.74;
        }

        if (bestBlob && (bestBlob.size < file.size || needsDimCap)) {
          return new File([bestBlob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
        }
        return file;
      }

      // Standard adaptive chat image compression mode

      if (file.size <= 14 * 1024) {
        return file;
      }

      let width = origW;
      let height = origH;
      const needsResize = width > targetMaxDim || height > targetMaxDim;
      if (!needsResize && file.size <= 20 * 1024) {
        return file;
      }

      if (needsResize) {
        if (width > height) {
          height = Math.max(1, Math.round((height * targetMaxDim) / width));
          width = targetMaxDim;
        } else {
          width = Math.max(1, Math.round((width * targetMaxDim) / height));
          height = targetMaxDim;
        }
      }

      let compressedBlob = await encodeCanvasToWebp(width, height, targetQuality);
      let outExt = 'webp';
      if (!compressedBlob || compressedBlob.type !== 'image/webp') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          compressedBlob = await new Promise<Blob | null>((resolve) => {
            try {
              canvas.toBlob((b) => resolve(b), 'image/jpeg', targetQuality);
            } catch {
              resolve(null);
            }
          });
          outExt = 'jpg';
        }
      }

      if (!compressedBlob || compressedBlob.size === 0) return file;

      if (compressedBlob.size < file.size * 0.96 || (needsResize && compressedBlob.size <= file.size)) {
        const baseName = file.name.replace(/\.[^/.]+$/, '') || 'image';
        return new File([compressedBlob], `${baseName}.${outExt}`, {
          type: compressedBlob.type,
          lastModified: Date.now()
        });
      }
      return file;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}

/**
 * Handles media files (images, videos, audio) with graceful size management
 * Prevents socket disconnects and UI freezing.
 */
export async function processMediaFile(file: File): Promise<CompressionResult> {
  const isVideo = file.type.startsWith('video');
  const isAudio = file.type.startsWith('audio');
  const isImage = file.type.startsWith('image');

  if (isImage) {
    return await compressImage(file);
  }

  if (isVideo) {
    // 50MB limit matching server HTTP binary upload pipeline
    const MAX_VIDEO_SIZE = 50 * 1024 * 1024;
    if (file.size > MAX_VIDEO_SIZE) {
      throw new Error(`حجم الفيديو (${(file.size / (1024 * 1024)).toFixed(1)} ميجابايت) يتجاوز الحد الأقصى المسموح به (50 ميجابايت).`);
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('فشل قراءة ملف الفيديو'));
      reader.onload = () => {
        resolve({
          dataUrl: reader.result as string,
          type: 'video',
          originalSize: file.size,
          compressedSize: file.size
        });
      };
      reader.readAsDataURL(file);
    });
  }

  if (isAudio) {
    const MAX_AUDIO_SIZE = 20 * 1024 * 1024;
    if (file.size > MAX_AUDIO_SIZE) {
      throw new Error('حجم الملف الصوتي يتجاوز 20 ميجابايت.');
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('فشل قراءة الملف الصوتي'));
      reader.onload = () => {
        resolve({
          dataUrl: reader.result as string,
          type: 'audio',
          originalSize: file.size,
          compressedSize: file.size
        });
      };
      reader.readAsDataURL(file);
    });
  }

  throw new Error('نوع الملف غير مدعوم، يرجى اختيار صورة أو فيديو أو مقطع صوتي.');
}
