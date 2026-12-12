import express, { type Express } from 'express';
import path from 'path';
import type { SharedClusterStore } from '../cluster/sharedClusterStore.ts';
import type { StorageManager } from '../storage/storageAdapter.ts';
import { validateMediaMagicBytes } from '../storage/storageAdapter.ts';
import { compressMediaBufferForPurpose, getPurposeMaxBytes } from '../media/imageCompressor.ts';
import { getRequestClientIp } from './authCookieHelpers.ts';

export interface UploadMediaSessionUser {
  username: string;
  role: string;
}

export interface UploadMediaRoutesDeps {
  storageManager: StorageManager;
  clusterStore: SharedClusterStore;
  getAuthorizedUploadSession: (
    req: express.Request
  ) => Promise<{ user: UploadMediaSessionUser } | null> | { user: UploadMediaSessionUser } | null;
  isSupremeHassan: (user: { role?: string } | string | null | undefined) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  canUseLocalMediaFallback: () => boolean;
  getCompressionLevel: () => number | undefined;
  toPublicMediaUrl: (url: string, req?: express.Request) => string;
}

function inferExpectedMediaExt(filename: string, mime: string): string | undefined {
  const fromName = path.extname(filename || '').replace('.', '').toLowerCase();
  if (fromName) return fromName;
  const normalizedMime = (mime || '').split(';')[0].trim().toLowerCase();
  const mimeToExt: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/aac': 'aac',
    'audio/wav': 'wav',
    'audio/wave': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/webm': 'webm',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-matroska': 'mkv'
  };
  return mimeToExt[normalizedMime];
}

export function resolveUploadFolderFromPurpose(uploadPurpose: string): string {
  if (uploadPurpose === 'banner') return 'banners';
  if (['avatar', 'frame', 'memberbg', 'profile'].includes(uploadPurpose)) return 'avatars';
  if (['emblem', 'emoji', 'sticker', 'gift'].includes(uploadPurpose)) return 'emblems';
  return 'hassanpro_chat';
}

const DANGEROUS_UPLOAD_EXT_RE = /\.(svg|html?|xhtml|xml|js|mjs|cjs|php|asp|aspx|jsp|exe|sh|bat|cmd|ps1|dll|wasm|swf|pdf)$/i;

export function registerUploadMediaRoutes(app: Express, deps: UploadMediaRoutesDeps): void {
  const authorizeUploadRequest = async (
    req: express.Request,
    res: express.Response,
    bucket: string,
    privilegedLimit: number,
    standardLimit: number,
    unauthError: string,
    rateLimitError: string
  ): Promise<{ user: UploadMediaSessionUser } | null> => {
    const uploadSess = await deps.getAuthorizedUploadSession(req);
    if (!uploadSess) {
      res.status(401).json({ success: false, error: unauthError });
      return null;
    }
    const reqKey = `${getRequestClientIp(req)}:${uploadSess.user.username.toLowerCase()}`;
    const isBatchUploadPrivileged =
      deps.isSupremeHassan(uploadSess.user) ||
      deps.hasPermission(uploadSess.user.role, 'canManageMembershipCatalog') ||
      deps.hasPermission(uploadSess.user.role, 'canAccessControlPanel');
    if (!(await deps.clusterStore.checkRateLimit(bucket, reqKey, isBatchUploadPrivileged ? privilegedLimit : standardLimit, 60_000))) {
      res.status(429).json({ success: false, error: rateLimitError });
      return null;
    }
    return uploadSess;
  };

  // Signed Direct-to-Cloudinary Upload Ticket (keeps API Secret strictly on server)
  app.post('/api/upload-signature', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const uploadSess = await authorizeUploadRequest(
        req,
        res,
        'upload-signature',
        200,
        35,
        'يجب تسجيل الدخول أولاً لطلب تصريح الرفع.',
        'تم تجاوز الحد المسموح، يرجى الانتظار دقيقة.'
      );
      if (!uploadSess) return;

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawFilename = typeof body.filename === 'string' ? body.filename.trim().slice(0, 120) : 'media';
      const rawMediaType = typeof body.mediaType === 'string' ? body.mediaType.trim().toLowerCase() : 'image';
      const uploadPurpose = typeof body.purpose === 'string' ? body.purpose.trim().toLowerCase() : 'chat';

      if (DANGEROUS_UPLOAD_EXT_RE.test(rawFilename)) {
        return res.status(400).json({ success: false, error: 'صيغة الملف غير مسموح برفعها لأسباب أمنية.' });
      }

      const mediaType: 'image' | 'video' | 'audio' =
        rawMediaType === 'video' ? 'video' : rawMediaType === 'audio' ? 'audio' : 'image';
      const extMatch = path.extname(rawFilename).replace('.', '').toLowerCase();
      if (extMatch) {
        const allowedByType: Record<'image' | 'video' | 'audio', Set<string>> = {
          image: new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif', 'bmp']),
          video: new Set(['mp4', 'webm', 'mov', 'm4v', '3gp', 'mkv', 'avi']),
          audio: new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac', 'webm'])
        };
        if (!allowedByType[mediaType].has(extMatch)) {
          return res.status(400).json({ success: false, error: 'امتداد الملف لا يتطابق مع نوع الوسائط المطلوب.' });
        }
      }

      const resourceType: 'image' | 'video' | 'raw' = mediaType === 'video' || mediaType === 'audio' ? 'video' : 'image';
      const folder = resolveUploadFolderFromPurpose(uploadPurpose);

      const sig = deps.storageManager.getDirectUploadSignature({
        folder,
        resourceType,
        mediaType,
        filename: rawFilename
      });

      return res.json({
        success: true,
        ...sig
      });
    } catch (err) {
      console.error('Error generating upload signature:', err);
      return res.status(500).json({ success: false, directSupported: false, error: 'تعذر تجهيز تصريح الرفع المباشر.' });
    }
  });

  // HTTP Media Binary Upload Endpoint (bypasses WebSocket frames)
  app.post('/api/upload-media-binary', async (req, res) => {
    try {
      const uploadSess = await authorizeUploadRequest(
        req,
        res,
        'upload-media',
        180,
        25,
        'يجب تسجيل الدخول أولاً لرفع الملفات.',
        'تم تجاوز الحد المسموح لرفع الملفات، يرجى الانتظار دقيقة.'
      );
      if (!uploadSess) return;
      let rawFilename = 'file';
      try {
        rawFilename = req.headers['x-filename'] ? decodeURIComponent(req.headers['x-filename'] as string) : 'file';
      } catch {
        return res.status(400).json({ success: false, error: 'اسم الملف في الترويسة غير صالح.' });
      }
      const mime = (req.headers['content-type'] || '').toLowerCase();
      if (
        mime.includes('svg') ||
        mime.includes('html') ||
        mime.includes('xml') ||
        mime.includes('javascript') ||
        mime.includes('pdf') ||
        DANGEROUS_UPLOAD_EXT_RE.test(rawFilename)
      ) {
        return res.status(400).json({ success: false, error: 'صيغة الملف غير مسموح برفعها لأسباب أمنية.' });
      }

      const uploadPurpose = String(req.headers['x-purpose'] || '').trim().toLowerCase();
      const uploadFolder = resolveUploadFolderFromPurpose(uploadPurpose);
      const allowLocalFallback = deps.canUseLocalMediaFallback();
      const compressionLevel = deps.getCompressionLevel();

      const maxPurposeBytes = getPurposeMaxBytes(uploadPurpose, compressionLevel);
      const isImageUpload =
        mime.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|heic|heif|bmp|avif|tiff?)$/i.test(rawFilename);

      let uploadResult;
      let originalSize = 0;
      let wasCompressed = false;

      if (maxPurposeBytes !== null && isImageUpload) {
        const MAX_STREAM_BYTES = 50 * 1024 * 1024;
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.length;
          if (totalBytes > MAX_STREAM_BYTES) {
            return res.status(413).json({ success: false, error: 'حجم الملف يتجاوز الحد الأقصى المسموح به (50 ميجابايت).' });
          }
          chunks.push(buf);
        }
        const rawBuffer = Buffer.concat(chunks);
        const expectedExt = inferExpectedMediaExt(rawFilename, mime) || 'png';
        if (!validateMediaMagicBytes(rawBuffer, expectedExt)) {
          return res.status(400).json({ success: false, error: 'محتوى الملف لا يتطابق مع صيغة وسائط صالحة (صورة/فيديو/صوت).' });
        }
        const comp = await compressMediaBufferForPurpose(rawBuffer, rawFilename, mime, uploadPurpose, compressionLevel);
        originalSize = comp.originalSize;
        wasCompressed = comp.wasCompressed;
        uploadResult = await deps.storageManager.saveBuffer(
          comp.buffer,
          comp.filename,
          comp.mimeType,
          uploadFolder,
          { allowLocalFallback }
        );
        if (uploadResult.success) {
          uploadResult.size = comp.compressedSize;
        }
      } else {
        uploadResult = await deps.storageManager.saveStream(req, rawFilename, mime, uploadFolder, {
          allowLocalFallback
        });
        originalSize = uploadResult.size;
      }

      if (!uploadResult.success || !uploadResult.url) {
        const isTooLarge = typeof uploadResult.error === 'string' && uploadResult.error.includes('يتجاوز الحد الأقصى');
        const isBadMedia = typeof uploadResult.error === 'string' && (uploadResult.error.includes('غير مسموح') || uploadResult.error.includes('لا يتطابق'));
        return res.status(isTooLarge ? 413 : isBadMedia ? 400 : 500).json({
          success: false,
          error: isTooLarge || isBadMedia ? uploadResult.error : 'فشل الرفع، حاول بعد قليل'
        });
      }

      const storageLocation = uploadResult.provider === 'local' ? 'local' : 'cloudinary';
      return res.json({
        success: true,
        url: deps.toPublicMediaUrl(uploadResult.url, req),
        mediaType: uploadResult.mediaType,
        size: uploadResult.size,
        originalSize: originalSize || uploadResult.size,
        wasCompressed,
        filename: uploadResult.filename,
        provider: uploadResult.provider,
        storageLocation,
        fallbackUsed: uploadResult.provider === 'local'
      });
    } catch (err: unknown) {
      console.error('Error in binary upload:', err);
      const errMsg = err instanceof Error ? err.message : '';
      const isTooLarge = errMsg.includes('يتجاوز الحد الأقصى');
      const isInvalidType = errMsg.includes('غير مسموح') || errMsg.includes('لا يتطابق');
      return res.status(isTooLarge ? 413 : isInvalidType ? 400 : 500).json({
        success: false,
        error: isTooLarge || isInvalidType ? errMsg : 'فشل الرفع، حاول بعد قليل'
      });
    }
  });

  // Base64 DataURL Upload Endpoint
  app.post('/api/upload-media', express.json({ limit: '50mb' }), async (req, res) => {
    try {
      const uploadSess = await authorizeUploadRequest(
        req,
        res,
        'upload-media',
        180,
        25,
        'يجب تسجيل الدخول أولاً لرفع الملفات.',
        'تم تجاوز الحد المسموح لرفع الملفات، يرجى الانتظار دقيقة.'
      );
      if (!uploadSess) return;
      const { dataUrl, filename, mediaType, purpose } = req.body || {};
      if (!dataUrl || typeof dataUrl !== 'string') {
        return res.status(400).json({ success: false, error: 'بيانات الملف مفقودة' });
      }
      if (dataUrl.length > 70 * 1024 * 1024) {
        return res.status(413).json({ success: false, error: 'حجم الملف يتجاوز 50 ميجابايت.' });
      }

      const matches = dataUrl.match(/^data:([A-Za-z0-9-+/]+)(?:;[^,]*)?;base64,(.+)$/);
      if (!matches || matches.length !== 3) {
        return res.status(400).json({ success: false, error: 'صيغة البيانات المرسلة غير صالحة.' });
      }

      const mime = matches[1].toLowerCase();
      const originalFilename = typeof filename === 'string' && filename.trim() ? filename.trim().slice(0, 120) : `file_${Date.now()}`;
      if (
        mime.includes('svg') ||
        mime.includes('html') ||
        mime.includes('xml') ||
        mime.includes('javascript') ||
        mime.includes('pdf') ||
        DANGEROUS_UPLOAD_EXT_RE.test(originalFilename)
      ) {
        return res.status(400).json({ success: false, error: 'صيغة الملف غير مسموح برفعها لأسباب أمنية.' });
      }
      const buffer = Buffer.from(matches[2], 'base64');
      if (buffer.length > 50 * 1024 * 1024) {
        return res.status(413).json({ success: false, error: 'حجم الملف يتجاوز 50 ميجابايت.' });
      }
      const expectedExt = inferExpectedMediaExt(originalFilename, mime);
      if (!validateMediaMagicBytes(buffer, expectedExt)) {
        return res.status(400).json({ success: false, error: 'محتوى الملف لا يتطابق مع صيغة وسائط صالحة.' });
      }

      const uploadPurpose = String(purpose || '').trim().toLowerCase();
      const uploadFolder = resolveUploadFolderFromPurpose(uploadPurpose);
      const allowLocalFallback = deps.canUseLocalMediaFallback();
      const compressionLevel = deps.getCompressionLevel();

      const comp = await compressMediaBufferForPurpose(buffer, originalFilename, mime, uploadPurpose, compressionLevel);
      const uploadResult = await deps.storageManager.saveBuffer(
        comp.buffer,
        comp.filename,
        comp.mimeType,
        uploadFolder,
        { allowLocalFallback }
      );
      if (!uploadResult.success || !uploadResult.url) {
        const isTooLarge = typeof uploadResult.error === 'string' && uploadResult.error.includes('يتجاوز الحد الأقصى');
        const isBadMedia = typeof uploadResult.error === 'string' && (uploadResult.error.includes('غير مسموح') || uploadResult.error.includes('لا يتطابق'));
        return res.status(isTooLarge ? 413 : isBadMedia ? 400 : 500).json({
          success: false,
          error: isTooLarge || isBadMedia ? uploadResult.error : 'فشل الرفع، حاول بعد قليل'
        });
      }

      const storageLocation = uploadResult.provider === 'local' ? 'local' : 'cloudinary';
      return res.json({
        success: true,
        url: deps.toPublicMediaUrl(uploadResult.url, req),
        mediaType: mediaType || uploadResult.mediaType,
        size: comp.compressedSize,
        originalSize: comp.originalSize,
        wasCompressed: comp.wasCompressed,
        filename: uploadResult.filename,
        provider: uploadResult.provider,
        storageLocation,
        fallbackUsed: uploadResult.provider === 'local'
      });
    } catch (err: unknown) {
      console.error('Error saving uploaded media:', err);
      const errMsg = err instanceof Error ? err.message : '';
      const isBadMedia = errMsg.includes('غير مسموح') || errMsg.includes('لا يتطابق');
      return res.status(isBadMedia ? 400 : 500).json({ success: false, error: isBadMedia ? errMsg : 'فشل الرفع، حاول بعد قليل' });
    }
  });
}
