import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ConnectedUser,
  LikesThresholdSettings,
  MemberEngagement,
  RegisteredMemberInfo,
  ServerSecuritySettings,
  StoryComment,
  StoryItem,
  WallComment,
  WallPost
} from '../../server.ts';
import { dataManager } from '../data/dataAdapter.ts';
import { storageManager, validateMediaMagicBytes } from '../storage/storageAdapter.ts';
import { extractYouTubeVideoId } from '../../src/utils/youtube.ts';
import { screenMediaSafety, validateSafeExternalMediaUrl } from '../../botAi.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface WallAndStoriesDeps {
  io: SocketIOServer;
  users: ConnectedUser[];
  wallPosts: WallPost[];
  storiesList: StoryItem[];
  recentClientTempIds: Map<string, { id: string; ts: number }>;
  getServerSecurity: () => ServerSecuritySettings;
  getLikesSettings: () => LikesThresholdSettings;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  sanitizeText: (str?: string | null) => string;
  sanitizeUrl: (url?: string | null) => string;
  expandShortcuts: (text: string) => string;
  canUseLocalMediaFallback: () => boolean;
  registerClientTempId: (key: string, id: string) => void;
  getWallVersionString: () => string;
  serializeWallPostForClient: (post: WallPost) => WallPost;
  pruneWallPosts: () => void;
  saveWallPosts: () => void;
  saveStories: () => void;
  saveMembers: () => void;
  scheduleEngagementMembersSave: () => void;
  getDefaultEngagement: () => MemberEngagement;
  calculateEngagementStars: (eng: MemberEngagement) => { starsLevel: number; progressPercent: number };
  incrementUserQuestProgress: (username: string, questType: 'wall', amount: number) => void;
  checkAndLogMonitoredWords: (text: string, user: ConnectedUser, context: { type: 'wall_post' | 'wall_comment'; targetName: string }) => void;
  scheduleOrphanMediaCleanup: (urls: string[]) => void;
  checkHttpRateLimitAsync: (scope: string, key: string, maxRequests: number, windowMs: number) => Promise<boolean>;
  sendWebPushToUser: (username: string, payload: { title: string; body: string; tag?: string; data?: Record<string, unknown> }) => Promise<number>;
  getCurrentTimeString: () => string;
  getActiveStories: () => StoryItem[];
  getConfigVersionsSnapshot: () => { stories: string };
  canModerateAuthorContent: (actor: ConnectedUser, authorUsername: string, permKey?: string, opts?: { isEdit?: boolean }) => boolean;
  logMonitorEvent: (
    type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn',
    message: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachWallAndStoriesHandlers(socket: Socket, deps: WallAndStoriesDeps): void {
  const { io, users, wallPosts, storiesList, recentClientTempIds } = deps;

  const findAllTargetSockets = (usernameLower: string): ConnectedUser[] => {
    const cleanLower = (usernameLower || '').trim().toLowerCase();
    if (!cleanLower) return [];
    const allLive = [
      ...users,
      ...(sharedClusterStore.getStatus().redisConnected ? sharedClusterStore.getRemotePresenceUsers<ConnectedUser>() : [])
    ];
    const byId = new Map<string, ConnectedUser>();
    for (const candidate of allLive) {
      if (candidate?.id && candidate.username?.toLowerCase() === cleanLower) {
        byId.set(candidate.id, candidate);
      }
    }
    return Array.from(byId.values());
  };

  const resolveBase64MediaToUploadedUrl = async (
    rawUrl: string,
    opts: { folder: 'wall' | 'stories'; prefix: string; allowAudio: boolean }
  ): Promise<{ ok: true; url: string; inferredType: 'image' | 'video' | 'audio' } | { ok: false; error: string }> => {
    try {
      if (rawUrl.length > 70 * 1024 * 1024) {
        return { ok: false, error: 'حجم الملف يتجاوز 50 ميجابايت.' };
      }
      const matches = rawUrl.match(/^data:([A-Za-z0-9-+/;=]+);base64,(.+)$/);
      if (!matches || matches.length !== 3) {
        return { ok: false, error: 'صيغة الوسائط غير صالحة.' };
      }
      const mime = matches[1].toLowerCase();
      if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript') || mime.includes('xml')) {
        return { ok: false, error: 'عفواً، صيغة الملف غير مدعومة لأسباب أمنية.' };
      }
      let ext = 'jpg';
      if (opts.allowAudio && mime.startsWith('audio/')) {
        if (mime.includes('mpeg') || mime.includes('mp3')) ext = 'mp3';
        else if (mime.includes('ogg') || mime.includes('opus')) ext = 'ogg';
        else if (mime.includes('wav')) ext = 'wav';
        else if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) ext = 'm4a';
        else ext = 'webm';
      } else if (mime.includes('mp4')) ext = 'mp4';
      else if (mime.includes('webm')) ext = 'webm';
      else if (mime.includes('mov') || mime.includes('quicktime')) ext = 'mov';
      else if (mime.includes('png')) ext = 'png';
      else if (mime.includes('webp')) ext = 'webp';
      else if (mime.includes('gif')) ext = 'gif';

      const buffer = Buffer.from(matches[2], 'base64');
      if (buffer.length > 50 * 1024 * 1024 || !validateMediaMagicBytes(buffer, ext)) {
        return { ok: false, error: 'عفواً، محتوى الملف لا يتطابق مع صيغة وسائط صالحة.' };
      }
      const uploadRes = await storageManager.saveBuffer(buffer, `${opts.prefix}_${Date.now()}.${ext}`, mime, opts.folder, {
        allowLocalFallback: deps.canUseLocalMediaFallback()
      });
      if (!uploadRes?.success || !uploadRes.url) {
        return { ok: false, error: 'فشل الرفع، حاول بعد قليل' };
      }
      const inferredType: 'image' | 'video' | 'audio' =
        opts.allowAudio && (uploadRes.mediaType === 'audio' || mime.startsWith('audio/'))
          ? 'audio'
          : uploadRes.mediaType === 'video'
          ? 'video'
          : 'image';
      return { ok: true, url: uploadRes.url, inferredType };
    } catch (err) {
      console.error(`[Storage Layer] Failed to convert base64 ${opts.folder} media:`, err);
      return { ok: false, error: 'فشل الرفع، حاول بعد قليل' };
    }
  };

  // Wall posts with incremental Delta Sync & optional Cursor Pagination
  socket.on(
    'getWallPosts',
    async (
      payload?: { version?: string; since?: number; knownIds?: string[]; beforeTimestamp?: number; limit?: number; category?: string },
      callback?: (res: { posts: WallPost[]; hasMore: boolean; nextCursor: number | null; version: string }) => void
    ) => {
      if (payload && typeof payload === 'object' && typeof payload.beforeTimestamp === 'number' && payload.beforeTimestamp > 0) {
        const safeLimit = Math.min(50, Math.max(5, Number(payload.limit) || 20));
        const safeCategory = payload.category === 'posts' || payload.category === 'quick' ? payload.category : undefined;
        const buildMemoryWallPage = () => {
          const filtered = wallPosts.filter(
            (p) =>
              p &&
              (Number(p.timestamp) || 0) < payload.beforeTimestamp! &&
              (!safeCategory || p.category === safeCategory)
          );
          const sorted = [...filtered].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
          const hasMore = sorted.length > safeLimit;
          const sliced = sorted.slice(0, safeLimit);
          const oldestTs = sliced.length > 0 ? Number(sliced[sliced.length - 1]?.timestamp) || null : null;
          return {
            posts: sliced.map(deps.serializeWallPostForClient),
            hasMore,
            nextCursor: hasMore ? oldestTs : null,
            version: deps.getWallVersionString()
          };
        };
        try {
          const page = await dataManager.queryWallPostsPage<WallPost>({
            beforeTimestamp: payload.beforeTimestamp,
            limit: safeLimit,
            category: safeCategory
          });
          const responsePayload =
            page.posts.length > 0
              ? {
                  posts: page.posts.map(deps.serializeWallPostForClient),
                  hasMore: page.hasMore,
                  nextCursor: page.nextCursor,
                  version: deps.getWallVersionString()
                }
              : buildMemoryWallPage();
          if (typeof callback === 'function') callback(responsePayload);
          else socket.emit('wallPostsPageResult', responsePayload);
        } catch {
          const fallbackPayload = buildMemoryWallPage();
          if (typeof callback === 'function') callback(fallbackPayload);
          else socket.emit('wallPostsPageResult', fallbackPayload);
        }
        return;
      }

      const currentVersion = deps.getWallVersionString();
      if (payload && typeof payload === 'object') {
        if (payload.version && payload.version === currentVersion) {
          socket.emit('wallPostsDelta', { unchanged: true, version: currentVersion });
          return;
        }
        if (typeof payload.since === 'number' && Array.isArray(payload.knownIds)) {
          const knownSet = new Set(payload.knownIds);
          const currentSet = new Set(wallPosts.map((p) => p.id));
          const changedPosts = wallPosts
            .filter((p) => !knownSet.has(p.id) || (p.updatedAt || p.timestamp || 0) > payload.since!)
            .map(deps.serializeWallPostForClient);
          const deletedIds = payload.knownIds.filter((id) => !currentSet.has(id));
          if (changedPosts.length === 0 && deletedIds.length === 0) {
            socket.emit('wallPostsDelta', { unchanged: true, version: currentVersion });
            return;
          }
          if (changedPosts.length + deletedIds.length <= Math.max(15, wallPosts.length * 0.6)) {
            socket.emit('wallPostsDelta', {
              unchanged: false,
              delta: true,
              version: currentVersion,
              changedPosts,
              deletedIds
            });
            return;
          }
        }
      }
      socket.emit('wallPosts', {
        posts: wallPosts.map(deps.serializeWallPostForClient),
        version: currentVersion
      });
    }
  );

  socket.on(
    'newWallPost',
    async (
      {
        text,
        mediaUrl,
        mediaType,
        audioDuration,
        category,
        youtubeVideo,
        clientTempId,
        shortcutsExpanded
      }: {
        text: string;
        mediaUrl?: string;
        mediaType?: 'image' | 'video' | 'audio';
        audioDuration?: number;
        category?: 'posts' | 'quick';
        youtubeVideo?: {
          id: string;
          title: string;
          thumbnail?: string;
          channelTitle?: string;
          duration?: string;
          url?: string;
        };
        clientTempId?: string;
        shortcutsExpanded?: boolean;
      },
      ack?: (res: { ok: boolean; id?: string; clientTempId?: string; error?: string }) => void
    ) => {
      const reject = (errMsg: string) => {
        socket.emit('systemAlert', errMsg);
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: errMsg });
      };

      const user = users.find((u) => u.id === socket.id);
      const cleanWallInput = deps.sanitizeText(text).slice(0, 6000);
      let resolvedYoutubeVideo: WallPost['youtubeVideo'] = undefined;
      if (youtubeVideo && typeof youtubeVideo === 'object') {
        const rawYtId = deps.sanitizeText(String(youtubeVideo.id || '')).trim();
        if (/^[a-zA-Z0-9_-]{6,20}$/.test(rawYtId)) {
          resolvedYoutubeVideo = {
            id: rawYtId,
            title: deps.sanitizeText(String(youtubeVideo.title || 'فيديو يوتيوب')).slice(0, 200) || 'فيديو يوتيوب',
            thumbnail: deps.sanitizeUrl(youtubeVideo.thumbnail) || `https://img.youtube.com/vi/${rawYtId}/hqdefault.jpg`,
            channelTitle: deps.sanitizeText(String(youtubeVideo.channelTitle || 'YouTube')).slice(0, 100) || 'YouTube',
            ...(youtubeVideo.duration ? { duration: deps.sanitizeText(String(youtubeVideo.duration)).slice(0, 24) } : {}),
            url: deps.sanitizeUrl(youtubeVideo.url) || `https://www.youtube.com/watch?v=${rawYtId}`
          };
        }
      }
      if (!resolvedYoutubeVideo && cleanWallInput) {
        const extractedId = extractYouTubeVideoId(cleanWallInput);
        if (extractedId) {
          resolvedYoutubeVideo = {
            id: extractedId,
            title: 'فيديو يوتيوب',
            thumbnail: `https://img.youtube.com/vi/${extractedId}/hqdefault.jpg`,
            channelTitle: 'YouTube',
            url: `https://www.youtube.com/watch?v=${extractedId}`
          };
        }
      }

      if (!user || (!cleanWallInput && !mediaUrl && !resolvedYoutubeVideo)) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'تعذر نشر المنشور.' });
        return;
      }

      if (clientTempId) {
        const dedupKey = `wall:${user.username.toLowerCase()}:${clientTempId}`;
        const existing = recentClientTempIds.get(dedupKey);
        if (existing) {
          if (typeof ack === 'function') ack({ ok: true, id: existing.id, clientTempId });
          return;
        }
      }

      if (user.isInWaitingRoom) {
        reject('⏳ أنت في غرفة الانتظار الذكية حالياً، لا يمكنك النشر في الحائط حتى توافق الإدارة.');
        return;
      }
      if (user.isJailed || user.isTextMuted) {
        reject('أنت خاضع للإسكات أو التقييد الإداري حالياً ولا يمكنك النشر في الحائط.');
        return;
      }
      if (!deps.isSupremeHassan(user) && !deps.hasPermission(user.role, 'canPostWall')) {
        reject('عفواً، صلاحية النشر في الحائط غير متاحة لرتبتك الحالية.');
        return;
      }

      const likesSettings = deps.getLikesSettings();
      if (!deps.isStaffUser(user)) {
        if ((mediaUrl || resolvedYoutubeVideo) && likesSettings.wallMediaLikes > 0 && user.likes < likesSettings.wallMediaLikes) {
          reject(`عفواً، يتطلب نشر وسائط في الحائط ${likesSettings.wallMediaLikes} لايك على الأقل. رصيدك الحالي: ${user.likes} 👍`);
          return;
        }
        if (!mediaUrl && !resolvedYoutubeVideo && cleanWallInput && likesSettings.wallTextLikes > 0 && user.likes < likesSettings.wallTextLikes) {
          reject(`عفواً، يتطلب النشر في الحائط ${likesSettings.wallTextLikes} لايك على الأقل. رصيدك الحالي: ${user.likes} 👍`);
          return;
        }
      }

      const serverSecurity = deps.getServerSecurity();
      if (cleanWallInput && serverSecurity.blockExternalLinks && !deps.isStaffUser(user)) {
        const nonYtText = resolvedYoutubeVideo ? cleanWallInput.replace(/https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\S*/gi, '') : cleanWallInput;
        if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(nonYtText)) {
          deps.logMonitorEvent('security', `محاولة نشر رابط محظور بالحائط من [${user.username}]`, user.username);
          reject('⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.');
          return;
        }
      }

      let cleanMediaUrl = mediaUrl;
      let cleanMediaType: 'image' | 'video' | 'audio' = mediaType && ['image', 'video', 'audio'].includes(mediaType) ? mediaType : 'image';

      if (cleanMediaUrl && cleanMediaUrl.startsWith('data:')) {
        const converted = await resolveBase64MediaToUploadedUrl(cleanMediaUrl, {
          folder: 'wall',
          prefix: 'wall',
          allowAudio: true
        });
        if (converted.ok === false) {
          reject(converted.error);
          return;
        }
        cleanMediaUrl = converted.url;
        if (!mediaType) {
          cleanMediaType = converted.inferredType;
        }
      } else if (cleanMediaUrl) {
        const sanitized = deps.sanitizeUrl(cleanMediaUrl);
        if (!sanitized) {
          reject('فشل الرفع، حاول بعد قليل');
          return;
        }
        cleanMediaUrl = sanitized;
      }

      if (cleanMediaUrl && !mediaType) {
        if (/\.(mp3|m4a|aac|wav|opus|flac|ogg)(\?|#|$)/i.test(cleanMediaUrl)) {
          cleanMediaType = 'audio';
        } else if (/\.(mp4|webm|mov|m4v|3gp|mkv)(\?|#|$)/i.test(cleanMediaUrl)) {
          cleanMediaType = 'video';
        } else {
          cleanMediaType = 'image';
        }
      }

      const assignedCategory: 'posts' | 'quick' = category || (cleanMediaUrl || resolvedYoutubeVideo ? 'posts' : 'quick');
      const expandedWallText = cleanWallInput ? (shortcutsExpanded ? cleanWallInput : deps.expandShortcuts(cleanWallInput)) : '';

      const newPost: WallPost = {
        id: `post-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        ...(clientTempId ? { clientTempId } : {}),
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        nameBannerUrl: user.nameBannerUrl,
        nameColor: user.nameColor,
        textColor: user.textColor,
        nameGradient: user.nameGradient,
        text: expandedWallText,
        mediaUrl: cleanMediaUrl,
        mediaType: cleanMediaType,
        ...(typeof audioDuration === 'number' && Number.isFinite(audioDuration) && audioDuration > 0 ? { audioDuration: Math.min(600, audioDuration) } : {}),
        category: assignedCategory,
        youtubeVideo: resolvedYoutubeVideo,
        time: deps.getCurrentTimeString(),
        likes: 0,
        commentsCount: 0,
        timestamp: Date.now(),
        updatedAt: Date.now()
      };

      if (clientTempId) {
        deps.registerClientTempId(`wall:${user.username.toLowerCase()}:${clientTempId}`, newPost.id);
      }

      io.emit('wallPostAdded', deps.serializeWallPostForClient(newPost));
      if (typeof ack === 'function') {
        ack({ ok: true, id: newPost.id, clientTempId });
      }

      if (newPost.mediaType === 'image' && newPost.mediaUrl) {
        const postIdForMod = newPost.id;
        const wallModUrl = newPost.mediaUrl;
        const rejectUnsafeWallMedia = (reasonMsg: string) => {
          const pIdx = wallPosts.findIndex((p) => p.id === postIdForMod);
          if (pIdx !== -1) {
            wallPosts.splice(pIdx, 1);
            deps.saveWallPosts();
          }
          deps.scheduleOrphanMediaCleanup([wallModUrl]);
          io.emit('wallPostDeleted', { postId: postIdForMod });
          io.to(user.id).emit('systemAlert', `⚠️ تم حذف صورة المنشور تلقائياً لمخالفة سياسة السلامة (${reasonMsg}).`);
          deps.logMonitorEvent('security', `حذف منشور حائط مخالف من [${user.username}]: ${reasonMsg}`, user.username);
        };
        if (/^https?:\/\//i.test(wallModUrl)) {
          validateSafeExternalMediaUrl(wallModUrl)
            .then((guard) => {
              if (!guard.allowed && guard.blocked) {
                rejectUnsafeWallMedia(guard.reason || 'رابط وسائط غير مسموح به');
                return null;
              }
              return screenMediaSafety(wallModUrl, 'منشور حائط', { username: user.username, role: user.role });
            })
            .then((safety) => {
              if (safety && safety.safe === false) {
                rejectUnsafeWallMedia(safety.reason || 'محتوى غير مناسب');
              }
            })
            .catch(() => {});
        } else {
          screenMediaSafety(wallModUrl, 'منشور حائط', { username: user.username, role: user.role }).then((safety) => {
            if (safety && safety.safe === false) {
              rejectUnsafeWallMedia(safety.reason || 'محتوى غير مناسب');
            }
          }).catch(() => {});
        }
      }
      if (text) {
        deps.checkAndLogMonitoredWords(text, user, { type: 'wall_post', targetName: 'منشور في الحائط' });
      }

      wallPosts.unshift(newPost);
      deps.pruneWallPosts();
      deps.saveWallPosts();
      if (user.role !== 'guest') {
        deps.incrementUserQuestProgress(user.username, 'wall', 1);
      }

      const regMember = deps.getRegisteredMember(user.username)?.member;
      if (regMember) {
        if (!regMember.engagement) regMember.engagement = deps.getDefaultEngagement();
        regMember.engagement.wallPostsCount += 1;
        const engProg = deps.calculateEngagementStars(regMember.engagement);
        regMember.engagement.starsLevel = engProg.starsLevel;
        regMember.engagement.progressPercent = engProg.progressPercent;
        user.engagement = regMember.engagement;
        deps.scheduleEngagementMembersSave();
      }
    }
  );

  socket.on('likeWallPost', ({ postId }: { postId: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
      return;
    }
    const post = wallPosts.find((p) => p.id === postId);
    if (!post) {
      if (typeof ack === 'function') ack({ ok: false, error: 'المنشور غير موجود.' });
      return;
    }
    if (!post.likedUsers) post.likedUsers = [];
    const userKey = user.username.toLowerCase();
    if (post.likedUsers.includes(userKey)) {
      const error = 'لقد قمت بالإعجاب بهذا المنشور مسبقاً (مسموح بإعجاب واحد فقط لكل عضو) ❤️';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    post.likedUsers.push(userKey);
    post.likes += 1;
    post.updatedAt = Date.now();
    deps.saveWallPosts();
    io.emit('wallPostUpdated', deps.serializeWallPostForClient(post));
    if (post.username.toLowerCase() !== userKey) {
      const authorSockets = findAllTargetSockets(post.username);
      const wallLikeNotif = {
        id: `wn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'like',
        postId: post.id,
        actorUsername: user.username,
        actorDisplayName: user.displayName || user.username,
        actorAvatar: user.avatarUrl,
        postSnippet: (post.text || 'منشور وسائط').slice(0, 60),
        timestamp: Date.now()
      };
      authorSockets.forEach((a) => {
        io.to(a.id).emit('wallActivityNotification', wallLikeNotif);
      });
      if (!authorSockets.some((a) => a.presenceState === 'online')) {
        deps.sendWebPushToUser(post.username, {
          title: `❤️ أعجب ${user.displayName || user.username} بمنشورك في الحائط`,
          body: (post.text || 'منشور وسائط').slice(0, 100),
          tag: `wall-like-${post.id}`,
          data: { type: 'wall', postId: post.id, fromUsername: user.username }
        }).catch(() => {});
      }
    }
    socket.emit('systemAlert', 'تم تسجيل إعجابك بالمنشور بنجاح ❤️');
    if (typeof ack === 'function') ack({ ok: true, id: post.id });
  });

  // Add Comment on Wall Post
  socket.on('addWallComment', async ({ postId, text }: { postId: string; text: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || typeof text !== 'string' || !text.trim()) {
      if (typeof ack === 'function') ack({ ok: false, error: 'تعذر نشر التعليق.' });
      return;
    }
    if (user.isJailed || user.isTextMuted) {
      const error = 'أنت خاضع للإسكات أو التقييد الإداري حالياً.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    if (!deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super' && !deps.hasPermission(user.role, 'canPostWall')) {
      const error = 'عفواً، صلاحية التعليق في الحائط غير متاحة لرتبتك الحالية.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    if (!(await deps.checkHttpRateLimitAsync('wallComment', user.username.toLowerCase(), 10, 60_000))) {
      const error = '⏳ يرجى التمهل قليلاً قبل إضافة تعليق جديد.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    const cleanCommentInput = deps.sanitizeText(text).slice(0, 500);
    if (!cleanCommentInput) {
      if (typeof ack === 'function') ack({ ok: false, error: 'التعليق فارغ.' });
      return;
    }
    if (deps.getServerSecurity().blockExternalLinks && !deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super') {
      if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(cleanCommentInput)) {
        const error = '⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }
    }
    const post = wallPosts.find((p) => p.id === postId);
    if (!post) {
      if (typeof ack === 'function') ack({ ok: false, error: 'المنشور غير موجود.' });
      return;
    }
    deps.checkAndLogMonitoredWords(cleanCommentInput, user, { type: 'wall_comment', targetName: `تعليق على منشور ${post.username}` });

    const expandedCommentText = deps.expandShortcuts(cleanCommentInput).slice(0, 600);
    if (!post.comments) post.comments = [];
    const newComment: WallComment = {
      id: `cm-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      username: user.username,
      displayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl,
      nameBannerUrl: user.nameBannerUrl,
      nameColor: user.nameColor,
      textColor: user.textColor,
      nameGradient: user.nameGradient,
      text: expandedCommentText,
      time: deps.getCurrentTimeString(),
      timestamp: Date.now()
    };
    post.comments.push(newComment);
    if (post.comments.length > 50) {
      post.comments = post.comments.slice(-50);
    }
    post.commentsCount = post.comments.length;
    post.updatedAt = Date.now();
    deps.saveWallPosts();
    io.emit('wallPostUpdated', deps.serializeWallPostForClient(post));
    if (post.username.toLowerCase() !== user.username.toLowerCase()) {
      const authorSockets = findAllTargetSockets(post.username);
      const wallCommentNotif = {
        id: `wn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'comment',
        postId: post.id,
        actorUsername: user.username,
        actorDisplayName: user.displayName || user.username,
        actorAvatar: user.avatarUrl,
        commentText: expandedCommentText.slice(0, 80),
        postSnippet: (post.text || 'منشور وسائط').slice(0, 60),
        timestamp: Date.now()
      };
      authorSockets.forEach((a) => {
        io.to(a.id).emit('wallActivityNotification', wallCommentNotif);
      });
      if (!authorSockets.some((a) => a.presenceState === 'online')) {
        deps.sendWebPushToUser(post.username, {
          title: `💬 علّق ${user.displayName || user.username} على منشورك في الحائط`,
          body: expandedCommentText.slice(0, 100),
          tag: `wall-comment-${post.id}`,
          data: { type: 'wall', postId: post.id, fromUsername: user.username }
        }).catch(() => {});
      }
    }
    socket.emit('systemAlert', 'تم نشر تعليقك على الحائط بنجاح 💬');
    if (typeof ack === 'function') ack({ ok: true, id: newComment.id });
  });

  // Delete Wall Post
  socket.on('deleteWallPost', ({ postId }: { postId: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
      return;
    }
    const idx = wallPosts.findIndex((p) => p.id === postId);
    if (idx === -1) {
      if (typeof ack === 'function') ack({ ok: false, error: 'المنشور غير موجود.' });
      return;
    }
    const post = wallPosts[idx];
    if (deps.canModerateAuthorContent(user, post.username, 'canDeleteWallPost')) {
      const orphanCandidate = post.mediaUrl;
      wallPosts.splice(idx, 1);
      deps.saveWallPosts();
      io.emit('wallPostDeleted', { postId });
      if (orphanCandidate) deps.scheduleOrphanMediaCleanup([orphanCandidate]);
      socket.emit('systemAlert', 'تم حذف المنشور بنجاح 🗑️');
      if (typeof ack === 'function') ack({ ok: true, id: postId });
    } else {
      const error = 'ليس لديك صلاحية حذف هذا المنشور.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
    }
  });

  // Edit Wall Post
  socket.on('editWallPost', ({ postId, newText }: { postId: string; newText: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !newText?.trim() || user.isJailed || user.isTextMuted) {
      if (typeof ack === 'function') ack({ ok: false, error: 'تعذر تعديل المنشور.' });
      return;
    }
    const post = wallPosts.find((p) => p.id === postId);
    if (!post) {
      if (typeof ack === 'function') ack({ ok: false, error: 'المنشور غير موجود.' });
      return;
    }
    if (deps.canModerateAuthorContent(user, post.username, undefined, { isEdit: true })) {
      const sanitizedNew = deps.sanitizeText(newText.trim()).slice(0, 6000);
      if (!sanitizedNew) {
        if (typeof ack === 'function') ack({ ok: false, error: 'النص فارغ.' });
        return;
      }
      if (deps.getServerSecurity().blockExternalLinks && !deps.isSupremeHassan(user) && deps.getRoleLevel(user.role) < 75) {
        if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(sanitizedNew)) {
          const error = '⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.';
          socket.emit('systemAlert', error);
          if (typeof ack === 'function') ack({ ok: false, error });
          return;
        }
      }
      deps.checkAndLogMonitoredWords(sanitizedNew, user, { type: 'wall_post', targetName: 'تعديل منشور الحائط' });
      const cleanText = sanitizedNew ? deps.expandShortcuts(sanitizedNew).slice(0, 6000) : '';
      post.text = cleanText;
      post.isEdited = true;
      post.updatedAt = Date.now();
      deps.saveWallPosts();
      io.emit('wallPostUpdated', deps.serializeWallPostForClient(post));
      socket.emit('systemAlert', 'تم تعديل المنشور بنجاح ✏️');
      if (typeof ack === 'function') ack({ ok: true, id: postId });
    } else {
      const error = 'ليس لديك صلاحية تعديل هذا المنشور.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
    }
  });

  // Delete Wall Comment
  socket.on('deleteWallComment', ({ postId, commentId }: { postId: string; commentId: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
      return;
    }
    const post = wallPosts.find((p) => p.id === postId);
    if (!post || !post.comments) {
      if (typeof ack === 'function') ack({ ok: false, error: 'المنشور غير موجود.' });
      return;
    }

    const cmIdx = post.comments.findIndex((c) => c.id === commentId);
    if (cmIdx === -1) {
      if (typeof ack === 'function') ack({ ok: false, error: 'التعليق غير موجود.' });
      return;
    }
    const comment = post.comments[cmIdx];
    const isCommentAuthor = comment.username.toLowerCase() === user.username.toLowerCase();
    const isPostAuthor = post.username.toLowerCase() === user.username.toLowerCase();
    if (isCommentAuthor || isPostAuthor || deps.canModerateAuthorContent(user, comment.username, 'canDeleteWallPost')) {
      post.comments.splice(cmIdx, 1);
      post.commentsCount = post.comments.length;
      post.updatedAt = Date.now();
      deps.saveWallPosts();
      io.emit('wallPostUpdated', deps.serializeWallPostForClient(post));
      socket.emit('systemAlert', 'تم حذف التعليق بنجاح 🗑️');
      if (typeof ack === 'function') ack({ ok: true, id: commentId });
    } else {
      if (typeof ack === 'function') ack({ ok: false, error: 'ليس لديك صلاحية حذف هذا التعليق.' });
    }
  });

  // 24-HOUR STORIES / KHWATER SYSTEM
  socket.on('getStories', ({ cachedVersion }: { cachedVersion?: string } = {}) => {
    const currentVersion = deps.getConfigVersionsSnapshot().stories;
    if (cachedVersion && cachedVersion === currentVersion) {
      socket.emit('storiesNotModified', { version: currentVersion });
      return;
    }
    socket.emit('storiesUpdated', deps.getActiveStories());
  });

  socket.on(
    'newStory',
    async (
      {
        mediaUrl,
        mediaType,
        caption
      }: {
        mediaUrl: string;
        mediaType?: 'image' | 'video';
        caption?: string;
      },
      ack?: (res: { ok: boolean; error?: string; id?: string }) => void
    ) => {
      const rejectStory = (error: string) => {
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
      };
      const user = users.find((u) => u.id === socket.id);
      if (!user || !mediaUrl) {
        rejectStory('بيانات الخاطرة أو الوسائط مفقودة.');
        return;
      }
      if (user.isInWaitingRoom) {
        rejectStory('⏳ أنت في غرفة الانتظار الذكية حالياً، لا يمكنك النشر حتى توافق الإدارة.');
        return;
      }
      if (user.isJailed || user.isTextMuted) {
        rejectStory('أنت خاضع للإسكات أو التقييد الإداري حالياً.');
        return;
      }
      if (!deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super' && !deps.hasPermission(user.role, 'canPostWall')) {
        rejectStory('عفواً، صلاحية نشر الخواطر والحالات غير متاحة لرتبتك الحالية.');
        return;
      }

      const cleanStoryCaption = deps.sanitizeText(caption).slice(0, 500);
      if (cleanStoryCaption && deps.getServerSecurity().blockExternalLinks && !deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super') {
        if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(cleanStoryCaption)) {
          deps.logMonitorEvent('security', `محاولة نشر رابط محظور بالخاطرة من [${user.username}]`, user.username);
          rejectStory('⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.');
          return;
        }
      }

      let cleanMedia = mediaUrl;
      let cleanType: 'image' | 'video' = mediaType === 'video' ? 'video' : 'image';

      if (cleanMedia.startsWith('data:')) {
        const converted = await resolveBase64MediaToUploadedUrl(cleanMedia, {
          folder: 'stories',
          prefix: 'story',
          allowAudio: false
        });
        if (converted.ok === false) {
          rejectStory(converted.error);
          return;
        }
        cleanMedia = converted.url;
        if (!mediaType) {
          cleanType = converted.inferredType === 'video' ? 'video' : 'image';
        }
      } else {
        const sanitizedStoryUrl = deps.sanitizeUrl(cleanMedia);
        if (!sanitizedStoryUrl) {
          rejectStory('رابط الوسائط غير صالح.');
          return;
        }
        cleanMedia = sanitizedStoryUrl;
      }

      const newStoryItem: StoryItem = {
        id: `story-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        nameBannerUrl: user.nameBannerUrl,
        mediaUrl: cleanMedia,
        mediaType: cleanType,
        caption: cleanStoryCaption || undefined,
        createdAt: Date.now(),
        time: deps.getCurrentTimeString(),
        likes: 0,
        likedUsers: [],
        comments: []
      };

      storiesList.unshift(newStoryItem);
      deps.saveStories();

      if (newStoryItem.mediaType === 'image' && newStoryItem.mediaUrl) {
        const storyIdForMod = newStoryItem.id;
        const storyModUrl = newStoryItem.mediaUrl;
        const rejectUnsafeStoryMedia = (reasonMsg: string) => {
          const sIdx = storiesList.findIndex((s) => s.id === storyIdForMod);
          if (sIdx !== -1) {
            storiesList.splice(sIdx, 1);
            deps.saveStories();
            io.emit('storiesUpdated', deps.getActiveStories());
          }
          deps.scheduleOrphanMediaCleanup([storyModUrl]);
          io.to(user.id).emit('systemAlert', `⚠️ تم حذف الخاطرة تلقائياً لمخالفة سياسة السلامة (${reasonMsg}).`);
          deps.logMonitorEvent('security', `حذف خاطرة مخالفة من [${user.username}]: ${reasonMsg}`, user.username);
        };
        if (/^https?:\/\//i.test(storyModUrl)) {
          validateSafeExternalMediaUrl(storyModUrl)
            .then((guard) => {
              if (!guard.allowed && guard.blocked) {
                rejectUnsafeStoryMedia(guard.reason || 'رابط وسائط غير مسموح به');
                return null;
              }
              return screenMediaSafety(storyModUrl, 'خاطرة', { username: user.username, role: user.role });
            })
            .then((safety) => {
              if (safety && safety.safe === false) {
                rejectUnsafeStoryMedia(safety.reason || 'محتوى غير مناسب');
              }
            })
            .catch(() => {});
        } else {
          screenMediaSafety(storyModUrl, 'خاطرة', { username: user.username, role: user.role }).then((safety) => {
            if (safety && safety.safe === false) {
              rejectUnsafeStoryMedia(safety.reason || 'محتوى غير مناسب');
            }
          }).catch(() => {});
        }
      }
      if (cleanStoryCaption) {
        deps.checkAndLogMonitoredWords(cleanStoryCaption, user, { type: 'wall_post', targetName: 'خاطرة / حالة' });
      }

      const regMember = deps.getRegisteredMember(user.username)?.member;
      if (regMember) {
        if (!regMember.engagement) regMember.engagement = deps.getDefaultEngagement();
        regMember.engagement.wallPostsCount += 1;
        const engProg = deps.calculateEngagementStars(regMember.engagement);
        regMember.engagement.starsLevel = engProg.starsLevel;
        regMember.engagement.progressPercent = engProg.progressPercent;
        user.engagement = regMember.engagement;
        deps.saveMembers();
      }

      io.emit('storiesUpdated', deps.getActiveStories());
      socket.emit('systemAlert', 'تم نشر خاطرتك / حالتك بنجاح وستبقى ظاهرة لمدة 24 ساعة ⏳✨');
      if (typeof ack === 'function') ack({ ok: true, id: newStoryItem.id });
    }
  );

  socket.on('likeStory', ({ storyId }: { storyId: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const story = storiesList.find((s) => s.id === storyId);
    if (story) {
      if (!story.likedUsers) story.likedUsers = [];
      const userKey = user.username.toLowerCase();
      if (story.likedUsers.includes(userKey)) {
        socket.emit('systemAlert', 'لقد سجلت إعجابك بهذه الخاطرة مسبقاً ❤️');
        return;
      }
      story.likedUsers.push(userKey);
      story.likes += 1;
      deps.saveStories();
      io.emit('storiesUpdated', deps.getActiveStories());
      socket.emit('systemAlert', 'تم تسجيل إعجابك بالخاطرة ❤️');
    }
  });

  socket.on('addStoryComment', async ({ storyId, text }: { storyId: string; text: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || typeof text !== 'string' || !text.trim() || user.isJailed || user.isTextMuted) return;
    if (!deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super' && !deps.hasPermission(user.role, 'canPostWall')) {
      socket.emit('systemAlert', 'عفواً، صلاحية التعليق غير متاحة لرتبتك الحالية.');
      return;
    }
    if (!(await deps.checkHttpRateLimitAsync('storyComment', user.username.toLowerCase(), 10, 60_000))) {
      socket.emit('systemAlert', '⏳ يرجى التمهل قليلاً قبل إضافة تعليق جديد.');
      return;
    }
    const cleanComment = deps.sanitizeText(text).slice(0, 400);
    if (!cleanComment) return;
    if (deps.getServerSecurity().blockExternalLinks && !deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super') {
      if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(cleanComment)) {
        socket.emit('systemAlert', '⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.');
        return;
      }
    }
    const story = storiesList.find((s) => s.id === storyId);
    if (story) {
      deps.checkAndLogMonitoredWords(cleanComment, user, { type: 'wall_comment', targetName: `تعليق على خاطرة ${story.username}` });
      if (!story.comments) story.comments = [];
      const newCm: StoryComment = {
        id: `sc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        nameBannerUrl: user.nameBannerUrl,
        text: cleanComment,
        time: deps.getCurrentTimeString(),
        timestamp: Date.now()
      };
      story.comments.push(newCm);
      if (story.comments.length > 50) {
        story.comments = story.comments.slice(-50);
      }
      deps.saveStories();
      io.emit('storiesUpdated', deps.getActiveStories());
      socket.emit('systemAlert', 'تمت إضافة تعليقك على الخاطرة بنجاح 💬');
    }
  });

  socket.on('deleteStory', ({ storyId }: { storyId: string }, ack?: (res: { ok: boolean; error?: string; id?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
      return;
    }
    const idx = storiesList.findIndex((s) => s.id === storyId);
    if (idx === -1) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الخاطرة غير موجودة.' });
      return;
    }
    const story = storiesList[idx];
    if (deps.canModerateAuthorContent(user, story.username, 'canDeleteWallPost')) {
      const orphanCandidate = story.mediaUrl;
      storiesList.splice(idx, 1);
      deps.saveStories();
      io.emit('storiesUpdated', deps.getActiveStories());
      if (orphanCandidate) deps.scheduleOrphanMediaCleanup([orphanCandidate]);
      socket.emit('systemAlert', 'تم حذف الخاطرة بنجاح 🗑️');
      if (typeof ack === 'function') ack({ ok: true, id: storyId });
    } else {
      if (typeof ack === 'function') ack({ ok: false, error: 'ليس لديك صلاحية حذف هذه الخاطرة.' });
    }
  });

  // STAGE 7: STORY VIEWERS, HIGHLIGHTS & WALL BOOKMARKS/PAGINATION
  socket.on('markStoryViewed', ({ storyId }: { storyId: string }) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !storyId) return;
    const story = storiesList.find((s) => s.id === storyId);
    if (!story) return;
    if (!Array.isArray(story.viewers)) story.viewers = [];
    const viewerLower = viewer.username.toLowerCase();
    if (story.username.toLowerCase() === viewerLower) return;
    if (!story.viewers.some((v) => v.username?.toLowerCase() === viewerLower)) {
      story.viewers.unshift({
        username: viewer.username,
        displayName: viewer.displayName || viewer.username,
        avatarUrl: viewer.avatarUrl,
        viewedAt: Date.now()
      });
      story.viewers = story.viewers.slice(0, 100);
      deps.saveStories();
    }
    const ownerSockets = findAllTargetSockets(story.username);
    ownerSockets.forEach((owner) => {
      io.to(owner.id).emit('storyViewersUpdated', { storyId: story.id, viewers: story.viewers });
    });
  });

  socket.on('saveStoryHighlight', ({ storyId, title }: { storyId: string; title?: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') return;
    const story = storiesList.find((s) => s.id === storyId && s.username.toLowerCase() === user.username.toLowerCase());
    if (!story) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (!reg) return;
    if (!Array.isArray(reg.storyHighlights)) reg.storyHighlights = [];
    if (!reg.storyHighlights.some((h) => h.id === story.id)) {
      reg.storyHighlights.unshift({
        id: story.id,
        title: deps.sanitizeText(title || story.caption || 'ذكرى مميزة').slice(0, 40),
        mediaUrl: story.mediaUrl,
        mediaType: story.mediaType,
        savedAt: Date.now()
      });
      reg.storyHighlights = reg.storyHighlights.slice(0, 15);
      deps.saveMembers();
    }
    socket.emit('storyHighlightsUpdated', { username: user.username, highlights: reg.storyHighlights });
    socket.emit('systemAlert', 'تم حفظ الخاطرة في الأرشيف المميز (Highlights) بنجاح ⭐');
  });

  socket.on('getStoryHighlights', ({ username }: { username: string }) => {
    const reg = deps.getRegisteredMember(username)?.member;
    socket.emit('storyHighlightsUpdated', { username, highlights: reg?.storyHighlights || [] });
  });

  socket.on('getArchivedStories', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') {
      socket.emit('archivedStoriesUpdated', { archivedStories: [] });
      return;
    }
    const reg = deps.getRegisteredMember(user.username)?.member;
    socket.emit('archivedStoriesUpdated', { archivedStories: reg?.archivedStories || [] });
  });

  socket.on('promoteArchivedStoryToHighlight', ({ storyId, title }: { storyId: string; title?: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest' || !storyId) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (!reg || !Array.isArray(reg.archivedStories)) return;
    const archived = reg.archivedStories.find((a) => a.id === storyId);
    if (!archived) return;
    if (!Array.isArray(reg.storyHighlights)) reg.storyHighlights = [];
    if (!reg.storyHighlights.some((h) => h.id === archived.id)) {
      reg.storyHighlights.unshift({
        id: archived.id,
        title: deps.sanitizeText(title || archived.title || 'ذكرى مميزة').slice(0, 40) || 'ذكرى مميزة',
        mediaUrl: archived.mediaUrl,
        mediaType: archived.mediaType === 'video' ? 'video' : 'image',
        savedAt: Date.now()
      });
      reg.storyHighlights = reg.storyHighlights.slice(0, 15);
      deps.saveMembers();
    }
    socket.emit('storyHighlightsUpdated', { username: user.username, highlights: reg.storyHighlights });
    socket.emit('systemAlert', 'تم تثبيت الخاطرة المؤرشفة في المفضلة الدائمة (Highlights) ⭐');
  });

  socket.on('deleteArchivedStory', ({ storyId }: { storyId: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest' || !storyId) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (!reg || !Array.isArray(reg.archivedStories)) return;
    const target = reg.archivedStories.find((a) => a.id === storyId);
    if (!target) return;
    reg.archivedStories = reg.archivedStories.filter((a) => a.id !== storyId);
    deps.saveMembers();
    if (target.mediaUrl) {
      deps.scheduleOrphanMediaCleanup([target.mediaUrl]);
    }
    socket.emit('archivedStoriesUpdated', { archivedStories: reg.archivedStories });
    socket.emit('systemAlert', 'تم حذف الخاطرة من الأرشيف بنجاح 🗑️');
  });

  socket.on('toggleWallBookmark', ({ postId }: { postId: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest' || !postId) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (!reg) return;
    if (!Array.isArray(reg.bookmarkedWallPosts)) reg.bookmarkedWallPosts = [];
    const exists = reg.bookmarkedWallPosts.includes(postId);
    reg.bookmarkedWallPosts = exists
      ? reg.bookmarkedWallPosts.filter((id: string) => id !== postId)
      : [postId, ...reg.bookmarkedWallPosts].slice(0, 150);
    deps.saveMembers();
    socket.emit('wallBookmarksUpdated', { bookmarkedIds: reg.bookmarkedWallPosts });
  });

  socket.on('getWallPostsPage', ({ beforeTimestamp, filter, tag, author, limit }: { beforeTimestamp?: number; filter?: 'all' | 'media' | 'following' | 'saved'; tag?: string; author?: string; limit?: number }) => {
    const user = users.find((u) => u.id === socket.id);
    const reg = user ? deps.getRegisteredMember(user.username)?.member : null;
    const friendsLower = new Set<string>((reg?.friends || []).map((f: string) => f.toLowerCase()));
    const savedSet = new Set<string>(reg?.bookmarkedWallPosts || []);
    const cleanTag = tag ? tag.trim().toLowerCase().replace(/^#/, '') : '';
    const cleanAuthor = author ? author.trim().toLowerCase() : '';

    const filtered = wallPosts.filter((p) => {
      if (beforeTimestamp && p.timestamp >= beforeTimestamp) return false;
      if (cleanAuthor && p.username.toLowerCase() !== cleanAuthor) return false;
      if (cleanTag && !String(p.text || '').toLowerCase().includes(`#${cleanTag}`)) return false;
      if (filter === 'media' && !p.mediaUrl && !p.youtubeVideo) return false;
      if (filter === 'following' && !friendsLower.has(p.username.toLowerCase())) return false;
      if (filter === 'saved' && !savedSet.has(p.id)) return false;
      return true;
    });

    const safeLimit = Math.min(40, Math.max(8, Number(limit) || 18));
    const page = filtered.slice(0, safeLimit).map(deps.serializeWallPostForClient);
    socket.emit('wallPostsPageResult', {
      posts: page,
      hasMore: filtered.length > safeLimit,
      bookmarkedIds: Array.from(savedSet)
    });
  });
}
