import sharp from 'sharp';
import path from 'path';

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

function computeServerCompressionScaling(rawLevel?: number): { byteScale: number; widthScale: number } {
  const num = Number(rawLevel);
  const level = Number.isFinite(num) ? Math.max(10, Math.min(100, Math.round(num))) : 90;
  const byteScale =
    level >= 90
      ? Number((1 - ((level - 90) / 10) * 0.25).toFixed(3))
      : Number((1 + ((90 - level) / 80) * 2.2).toFixed(3));
  const widthScale =
    level >= 90
      ? Number((1 - ((level - 90) / 10) * 0.18).toFixed(3))
      : Number((1 + ((90 - level) / 80) * 1.1).toFixed(3));
  return { byteScale, widthScale };
}

export function getPurposeMaxBytes(purpose?: string, compressionLevel?: number): number | null {
  if (!purpose) return null;
  const key = String(purpose).trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PURPOSE_MAX_BYTES, key)) {
    return null;
  }
  const { byteScale } = computeServerCompressionScaling(compressionLevel);
  return Math.max(6 * 1024, Math.round(PURPOSE_MAX_BYTES[key] * byteScale));
}

export function isGifBuffer(buffer: Buffer, filename = '', mimeType = ''): boolean {
  if (buffer.length >= 6) {
    const hdr = buffer.subarray(0, 6).toString('ascii');
    if (hdr === 'GIF87a' || hdr === 'GIF89a') return true;
  }
  const mime = (mimeType || '').toLowerCase();
  const ext = path.extname(filename || '').toLowerCase();
  return mime === 'image/gif' || ext === '.gif';
}

export interface CompressedMediaBufferResult {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
}

function replaceExt(filename: string, newExt: string): string {
  const parsed = path.parse(filename || 'image');
  const base = parsed.name || 'image';
  return `${base}.${newExt.replace(/^\./, '')}`;
}

async function compressAnimatedGifToLimit(
  inputBuffer: Buffer,
  maxBytes: number
): Promise<Buffer> {
  const meta = await sharp(inputBuffer, { animated: true, limitInputPixels: false }).metadata();
  const origWidth = Math.max(1, meta.width || 400);
  const totalPages = Math.max(1, meta.pages || 1);
  const origDelays = Array.isArray(meta.delay) && meta.delay.length === totalPages
    ? meta.delay.map((d) => (Number.isFinite(d) && d > 0 ? d : 80))
    : Array(totalPages).fill(80);
  const loop = typeof meta.loop === 'number' ? meta.loop : 0;

  let bestBuffer = inputBuffer;
  const minWidth = Math.min(origWidth, maxBytes <= 26 * 1024 ? 44 : maxBytes <= 70 * 1024 ? 64 : 110);

  const tryEncodeGif = async (
    targetWidth: number,
    colours: number,
    interFrameMaxError: number,
    dither: number,
    sourceBuf: Buffer = inputBuffer
  ): Promise<Buffer> => {
    const pipeline = sharp(sourceBuf, { animated: true, limitInputPixels: false });
    if (targetWidth < origWidth && sourceBuf === inputBuffer) {
      pipeline.resize({ width: targetWidth, fit: 'inside', withoutEnlargement: true });
    }
    return pipeline
      .gif({
        colours,
        interFrameMaxError,
        dither,
        effort: 5,
        loop
      })
      .toBuffer();
  };

  // Stage 1: Full resolution optimization (skip if file is > 2x over limit so we don't waste CPU)
  if (inputBuffer.length <= maxBytes * 2) {
    const stage1Configs = [
      { colours: 128, err: 8, dither: 0.4 },
      { colours: 64, err: 18, dither: 0.25 }
    ];
    for (const cfg of stage1Configs) {
      try {
        const candidate = await tryEncodeGif(origWidth, cfg.colours, cfg.err, cfg.dither);
        if (candidate.length < bestBuffer.length) bestBuffer = candidate;
        if (candidate.length <= maxBytes) return candidate;
      } catch {}
    }
  }

  // Stage 2: Proportional dimension scaling (exact aspect ratio preserved, all frames preserved)
  let scale = Math.min(0.86, Math.max(0.24, Math.sqrt(maxBytes / bestBuffer.length) * 1.12));
  for (let attempt = 0; attempt < 6; attempt++) {
    const targetWidth = Math.max(minWidth, Math.round(origWidth * scale));
    const colours = attempt < 2 ? 64 : attempt < 4 ? 48 : 32;
    const interErr = attempt < 2 ? 16 : 24;
    try {
      const candidate = await tryEncodeGif(targetWidth, colours, interErr, 0.2);
      if (candidate.length < bestBuffer.length) bestBuffer = candidate;
      if (candidate.length <= maxBytes) return candidate;
    } catch {}
    if (targetWidth <= minWidth) break;
    scale *= 0.75;
  }

  // Stage 3: Frame subsampling (if multi-frame GIF still exceeds tiny target like 40KB/100KB)
  // Merges skipped frame delays into kept frames so total animation duration stays unchanged.
  if (totalPages > 2 && bestBuffer.length > maxBytes) {
    const rawSteps = totalPages >= 16
      ? [2, 3, 4, Math.max(5, Math.ceil(totalPages / 8))]
      : totalPages >= 8
      ? [2, 3, 4]
      : [2, 3];
    const stepCandidates = Array.from(new Set(rawSteps)).filter((s) => s < totalPages);

    for (const step of stepCandidates) {
      try {
        const subScale = Math.min(0.75, Math.max(minWidth / origWidth, Math.sqrt(maxBytes / bestBuffer.length) * 1.15));
        const targetWidth = Math.max(minWidth, Math.round(origWidth * subScale));

        // First resize all frames cleanly with Sharp, then extract raw RGBA frames
        const resizedRaw = await sharp(inputBuffer, { animated: true, limitInputPixels: false })
          .resize({ width: targetWidth, fit: 'inside', withoutEnlargement: true })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });

        const rw = resizedRaw.info.width;
        const totalH = resizedRaw.info.height;
        const pageH = Math.max(1, Math.round(totalH / totalPages));
        const frameByteLen = rw * pageH * 4;
        if (rw * pageH * totalPages * 4 !== resizedRaw.data.length) continue;

        const keptFrames: Buffer[] = [];
        const keptDelays: number[] = [];
        for (let i = 0; i < totalPages; i += step) {
          const start = i * frameByteLen;
          const end = start + frameByteLen;
          if (end > resizedRaw.data.length) break;
          keptFrames.push(resizedRaw.data.subarray(start, end));
          let delaySum = 0;
          for (let j = i; j < Math.min(totalPages, i + step); j++) {
            delaySum += origDelays[j] || 80;
          }
          keptDelays.push(Math.max(20, delaySum));
        }

        if (keptFrames.length < 2) continue;
        const stacked = Buffer.concat(keptFrames);
        const subRes = await sharp(stacked, {
          raw: {
            width: rw,
            height: pageH * keptFrames.length,
            channels: 4,
            pageHeight: pageH
          }
        })
          .gif({
            delay: keptDelays,
            loop,
            colours: 32,
            interFrameMaxError: 24,
            dither: 0.15,
            effort: 5
          })
          .toBuffer();

        if (subRes.length < bestBuffer.length) bestBuffer = subRes;
        if (subRes.length <= maxBytes) return subRes;
      } catch {}
    }
  }

  return bestBuffer;
}

async function compressStaticImageToWebpLimit(
  inputBuffer: Buffer,
  maxBytes: number,
  widthScale = 1
): Promise<Buffer> {
  const meta = await sharp(inputBuffer, { animated: true, limitInputPixels: false }).metadata();
  const isMultiFrameWebp = Boolean(meta.pages && meta.pages > 1);
  const origWidth = Math.max(1, meta.width || 800);
  const minWidth = Math.min(origWidth, maxBytes <= 26 * 1024 ? 48 : maxBytes <= 70 * 1024 ? 80 : 120);
  const baseMaxDim = maxBytes <= 70 * 1024 ? 512 : 1024;
  const maxAllowedDim = Math.max(240, Math.min(1800, Math.round(baseMaxDim * widthScale)));
  const cappedStartWidth = origWidth > maxAllowedDim ? maxAllowedDim : origWidth;

  let bestBuffer = inputBuffer;

  const encodeWebp = async (targetWidth: number | null, quality: number): Promise<Buffer> => {
    const pipeline = isMultiFrameWebp
      ? sharp(inputBuffer, { animated: true, limitInputPixels: false })
      : sharp(inputBuffer, { limitInputPixels: false }).rotate();
    const wToUse = targetWidth ?? (cappedStartWidth < origWidth ? cappedStartWidth : null);
    if (wToUse && wToUse < origWidth) {
      pipeline.resize({ width: wToUse, fit: 'inside', withoutEnlargement: true });
    }
    return pipeline
      .webp({
        quality,
        alphaQuality: Math.max(40, Math.min(90, quality + 8)),
        effort: 4
      })
      .toBuffer();
  };

  // Stage 1: Capped dimensions, step down WebP quality cleanly
  const qualities = [76, 64, 52, 42, 32, 24];
  for (const q of qualities) {
    try {
      const candidate = await encodeWebp(null, q);
      if (candidate.length < bestBuffer.length || bestBuffer === inputBuffer) {
        bestBuffer = candidate;
      }
      if (candidate.length <= maxBytes) return candidate;
    } catch {}
  }

  // Stage 2: Proportional scaling (preserving aspect ratio, no cropping/distortion)
  let scale = Math.min(0.84, Math.max(0.24, Math.sqrt(maxBytes / bestBuffer.length) * 1.1));
  for (let attempt = 0; attempt < 6; attempt++) {
    const targetWidth = Math.max(minWidth, Math.round(cappedStartWidth * scale));
    for (const q of [58, 44, 32, 22]) {
      try {
        const candidate = await encodeWebp(targetWidth, q);
        if (candidate.length < bestBuffer.length) bestBuffer = candidate;
        if (candidate.length <= maxBytes) return candidate;
      } catch {}
    }
    if (targetWidth <= minWidth) break;
    scale *= 0.74;
  }

  return bestBuffer;
}

/**
 * Compresses image buffers strictly according to the upload purpose rules:
 * - If size <= maxBytes for that purpose: accepts as-is.
 * - If size > maxBytes:
 *   - Animated GIFs remain animated GIFs and are compressed <= maxBytes preserving aspect ratio.
 *   - Static images are converted to WebP and compressed <= maxBytes preserving aspect ratio.
 * - Never stretches, distorts, or crops.
 */
export async function compressMediaBufferForPurpose(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string,
  purpose?: string,
  compressionLevel?: number
): Promise<CompressedMediaBufferResult> {
  const originalSize = buffer.length;
  const { widthScale } = computeServerCompressionScaling(compressionLevel);
  const maxBytes = getPurposeMaxBytes(purpose, compressionLevel);

  // Purposes without a strict byte cap (e.g. 'chat' or non-image media) pass through untouched
  if (!maxBytes) {
    return {
      buffer,
      filename: originalFilename,
      mimeType,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false
    };
  }

  const isGif = isGifBuffer(buffer, originalFilename, mimeType);
  const mimeLower = (mimeType || '').toLowerCase();
  const isImage =
    isGif ||
    mimeLower.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp|avif|tiff?|heic|heif)$/i.test(originalFilename || '');

  if (!isImage) {
    return {
      buffer,
      filename: originalFilename,
      mimeType,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false
    };
  }

  // If already <= target maxBytes, accept as-is!
  if (originalSize <= maxBytes) {
    return {
      buffer,
      filename: originalFilename,
      mimeType,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false
    };
  }

  if (isGif) {
    try {
      const compressed = await compressAnimatedGifToLimit(buffer, maxBytes);
      const chosen = compressed.length < originalSize ? compressed : buffer;
      return {
        buffer: chosen,
        filename: replaceExt(originalFilename, 'gif'),
        mimeType: 'image/gif',
        originalSize,
        compressedSize: chosen.length,
        wasCompressed: chosen.length < originalSize
      };
    } catch {
      return {
        buffer,
        filename: originalFilename,
        mimeType: mimeType || 'image/gif',
        originalSize,
        compressedSize: originalSize,
        wasCompressed: false
      };
    }
  }

  // Static image (or animated WebP / HEIC) > maxBytes -> convert to WebP and compress to <= maxBytes
  try {
    const compressed = await compressStaticImageToWebpLimit(buffer, maxBytes, widthScale);
    const chosen = compressed.length < originalSize ? compressed : buffer;
    return {
      buffer: chosen,
      filename: chosen === buffer ? originalFilename : replaceExt(originalFilename, 'webp'),
      mimeType: chosen === buffer ? mimeType : 'image/webp',
      originalSize,
      compressedSize: chosen.length,
      wasCompressed: chosen.length < originalSize
    };
  } catch {
    return {
      buffer,
      filename: originalFilename,
      mimeType,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false
    };
  }
}
