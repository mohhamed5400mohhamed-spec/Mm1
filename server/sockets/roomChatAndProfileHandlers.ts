import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ChatRoom,
  ConnectedUser,
  LikesThresholdSettings,
  MemberEngagement,
  MessageRetentionLimits,
  MonitorEvent,
  RecentLoginEntry,
  RegisteredMemberInfo,
  RoomSettings,
  ServerSecuritySettings,
  StoredMessage,
  UserSession
} from '../../server.ts';
import { dataManager } from '../data/dataAdapter.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';
import {
  analyzeContextualModeration,
  screenMediaSafety,
  validateSafeExternalMediaUrl
} from '../../botAi.ts';
import {
  recordPointsLedger,
  incrementUserQuestProgress,
  submitLiveQuizAnswer,
  sanitizeQuizForClient
} from '../games/serverGamesEngine.ts';
import { sendWebPushToUser } from '../push/webPushService.ts';

export interface RoomChatAndProfileDeps {
  io: SocketIOServer;
  WAITING_ROOM_ID: string;
  users: ConnectedUser[];
  chatRooms: ChatRoom[];
  chatHistory: StoredMessage[];
  activeSessions: Map<string, UserSession>;
  userLastMessageTime: Record<string, number>;
  roomPinnedMessages: Record<string, { id: string; username: string; text: string } | null>;
  roomPinnedMessagesMulti: Record<
    string,
    Array<{ id: string; username: string; text: string; pinnedBy?: string; pinnedAt: number }>
  >;
  messageReactionsUsersMap: Map<string, Record<string, string[]>>;
  recentClientTempIds: Map<string, { id: string; ts: number }>;
  getServerSecurity: () => ServerSecuritySettings;
  getLikesSettings: () => LikesThresholdSettings;
  getMessageRetentionLimits: () => MessageRetentionLimits;
  findSocketUser: (socketId: string) => ConnectedUser | undefined;
  isSupremeHassan: (userOrRole?: { role?: string } | string | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  getRoomSettings: (roomId: string) => RoomSettings;
  resolveCanonicalRoomId: (roomInput?: string) => string | null;
  sanitizeText: (str?: string | null) => string;
  sanitizeUrl: (url?: string | null) => string;
  sanitizeCssColor: (val?: string | null) => string | undefined;
  expandShortcuts: (text: string) => string;
  ensureMediaUrlNotBase64: (
    url: string | undefined,
    options?: { allowLocalFallback?: boolean; folder?: string }
  ) => Promise<string | undefined>;
  resolveUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  getCurrentTimeString: () => string;
  registerClientTempId: (key: string, id: string) => void;
  scheduleOrphanMediaCleanup: (urls: string[]) => void;
  checkAndLogMonitoredWords: (
    text: string | undefined | null,
    sender: ConnectedUser,
    context: { type: 'room' | 'pm' | 'wall_post' | 'wall_comment'; targetName?: string }
  ) => void;
  clearRoomQuizExpiryTimer: (roomId: string) => void;
  getDefaultEngagement: () => MemberEngagement;
  calculateEngagementStars: (eng: MemberEngagement) => { starsLevel: number; progressPercent: number };
  scheduleEngagementMembersSave: () => void;
  publishRoomChatUpsert: (msg: StoredMessage) => void;
  recordRoomDeletedMessage: (roomId: string, messageId: string, deletedAt?: number) => void;
  sanitizeRoomMessageForClient: (m: StoredMessage) => StoredMessage;
  pruneRoomChatHistory: (roomId?: string) => void;
  saveHistory: (opts?: { skipClusterSync?: boolean }) => void;
  saveMembers: () => void;
  saveRoomPinnedMessages: (opts?: { roomId?: string; skipClusterSync?: boolean }) => void;
  persistActiveSessions: () => void;
  checkHttpRateLimitAsync: (
    bucket: string,
    key: string,
    maxRequests: number,
    windowMs: number
  ) => Promise<boolean>;
  verifyPassword: (plainPassword: string, storedHashOrPlain: string) => boolean;
  hashPassword: (plainPassword: string) => string;
  bumpMemberTokenVersion: (username?: string) => number;
  signSessionToken: (username: string, tokenVersion?: number) => string;
  revokeUserSessionTokens: (options: {
    sessionToken?: string;
    username?: string;
    bumpVersion?: boolean;
    excludeToken?: string;
  }) => void;
  forceDisconnectUserSessions: (options: {
    username?: string;
    sessionToken?: string;
    excludeToken?: string;
    excludeSocketId?: string;
    event?: 'kickedByAdmin' | 'sessionRestoreFailed' | 'forceLogout';
    reason?: string;
    by?: string;
    bumpVersion?: boolean;
    skipBroadcastSessions?: boolean;
  }) => number;
  broadcastActiveSessionsUpdate: (affectedUsername?: string) => void;
  registerActiveSession: (sess: UserSession, opts?: { skipClusterSync?: boolean }) => void;
  issueCookieGrant: (sessionToken: string, username: string) => string;
  getRecentLogins: () => RecentLoginEntry[];
  toPublicConnectedUser: (u: ConnectedUser, options?: { includePii?: boolean }) => ConnectedUser;
  broadcastAllRegisteredMembers: () => void;
  emitRegisteredMemberDelta: (type: 'upsert' | 'delete', targetUsername: string) => void;
  broadcastRoomUsers: (room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: ConnectedUser, excludeSocketId?: string) => void;
  broadcastAllUsers: () => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) => void;
  broadcastRecentLoginsToLobby: () => void;
  emitToAuthorizedStaff: (event: string, payload: unknown, requiredPerm?: string) => void;
  canModerateAuthorContent: (
    actor: ConnectedUser,
    authorUsername: string,
    permKey?: string,
    opts?: { isEdit?: boolean }
  ) => boolean;
  onBotRoomMessage: (user: ConnectedUser, messageObj: StoredMessage, cleanMsg: string) => void;
  logMonitorEvent: (
    type: MonitorEvent['type'],
    description: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachRoomChatAndProfileHandlers(
  socket: Socket,
  deps: RoomChatAndProfileDeps
): void {
  const {
    io,
    WAITING_ROOM_ID,
    users,
    chatHistory,
    activeSessions,
    userLastMessageTime,
    roomPinnedMessages,
    roomPinnedMessagesMulti,
    messageReactionsUsersMap,
    recentClientTempIds,
    findSocketUser,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    getRoomSettings,
    resolveCanonicalRoomId,
    sanitizeText,
    sanitizeUrl,
    sanitizeCssColor,
    expandShortcuts,
    ensureMediaUrlNotBase64,
    resolveUserDisplayName,
    getCurrentTimeString,
    registerClientTempId,
    scheduleOrphanMediaCleanup,
    checkAndLogMonitoredWords,
    clearRoomQuizExpiryTimer,
    getDefaultEngagement,
    calculateEngagementStars,
    scheduleEngagementMembersSave,
    publishRoomChatUpsert,
    recordRoomDeletedMessage,
    sanitizeRoomMessageForClient,
    pruneRoomChatHistory,
    saveHistory,
    saveMembers,
    saveRoomPinnedMessages,
    persistActiveSessions,
    checkHttpRateLimitAsync,
    verifyPassword,
    hashPassword,
    bumpMemberTokenVersion,
    signSessionToken,
    forceDisconnectUserSessions,
    registerActiveSession,
    issueCookieGrant,
    toPublicConnectedUser,
    emitRegisteredMemberDelta,
    emitRoomPresenceDelta,
    emitPresenceDelta,
    broadcastRecentLoginsToLobby,
    emitToAuthorizedStaff,
    canModerateAuthorContent,
    onBotRoomMessage,
    logMonitorEvent
  } = deps;

  // User typing indicator event
  socket.on('typing', ({ isTyping }: { isTyping?: boolean } = {}) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.isInWaitingRoom || !user.room || user.room === 'خارج الغرف') return;

    socket.to(user.room).emit('userTyping', {
      userId: user.id,
      username: user.username,
      displayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl,
      flag: user.flag,
      role: user.role,
      nameColor: user.nameColor,
      nameGradient: user.nameGradient,
      room: user.room,
      isTyping: Boolean(isTyping),
      timestamp: Date.now()
    });
  });

  // Private message typing indicator event
  socket.on('pmTyping', ({ toId, toUsername, isTyping }: { toId?: string; toUsername?: string; isTyping: boolean }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    if (user.hideTypingAndRead) return;

    const targetLower = toUsername ? toUsername.trim().toLowerCase() : '';
    const allLive = [
      ...users,
      ...(sharedClusterStore.getStatus().redisConnected ? sharedClusterStore.getRemotePresenceUsers<ConnectedUser>() : [])
    ];
    const recipientsById = new Map<string, ConnectedUser>();
    for (const candidate of allLive) {
      if (!candidate?.id || candidate.id === socket.id) continue;
      if ((toId && candidate.id === toId) || (targetLower && candidate.username?.toLowerCase() === targetLower)) {
        recipientsById.set(candidate.id, candidate);
      }
    }
    const payload = {
      fromUserId: user.id,
      fromUsername: user.username,
      fromDisplayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl,
      nameBannerUrl: user.nameBannerUrl,
      isTyping: Boolean(isTyping),
      timestamp: Date.now()
    };
    recipientsById.forEach((recipient) => {
      io.to(recipient.id).emit('userPmTyping', payload);
    });
  });

  // Chat message event (Broadcast-First: emits immediately before history persistence & batched engagement save)
  socket.on(
    'chatMessage',
    async (
      {
        text,
        mediaUrl,
        mediaType,
        mediaAlbum,
        replyThreadId,
        voiceNote,
        replyTo,
        clientTempId,
        shortcutsExpanded
      }: {
        text?: string;
        mediaUrl?: string;
        mediaType?: 'image' | 'video' | 'sticker' | 'audio';
        mediaAlbum?: Array<{ url: string; mediaType?: 'image' | 'video' }>;
        replyThreadId?: string;
        voiceNote?: { audioUrl: string; duration: number };
        replyTo?: { id: string; username: string; displayName?: string; text: string; mediaUrl?: string };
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
      if (!user) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'الجلسة غير متصلة حالياً.' });
        return;
      }

      if (user.isInWaitingRoom) {
        reject('⏳ حسابك في غرفة الانتظار الذكية حالياً، لا يمكنك إرسال الرسائل حتى توافق الإدارة.');
        return;
      }
      if (!user.room || user.room === 'خارج الغرف' || user.room === WAITING_ROOM_ID) {
        reject('يجب الدخول إلى إحدى الغرف أولاً قبل إرسال الرسائل.');
        return;
      }

      if (clientTempId) {
        const dedupKey = `room:${user.username.toLowerCase()}:${clientTempId}`;
        const existing = recentClientTempIds.get(dedupKey);
        if (existing) {
          if (typeof ack === 'function') ack({ ok: true, id: existing.id, clientTempId });
          return;
        }
      }

      if (user.isJailed || user.isTextMuted) {
        reject('أنت خاضع للإسكات أو التقييد الإداري حالياً ولا يمكنك الإرسال.');
        return;
      }

      const serverSecurity = deps.getServerSecurity();
      const likesSettings = deps.getLikesSettings();

      // Emergency Lockdown Check
      if (serverSecurity.emergencyLockdown && !isStaffUser(user)) {
        reject('🔒 تم تفعيل وضع الطوارئ الإداري (Lockdown)، الإرسال محصور بطاقم الإدارة.');
        return;
      }

      const roomSettings = getRoomSettings(user.room);
      if (roomSettings.isChatLocked && !isStaffUser(user) && !hasPermission(user.role, 'canLockRoom')) {
        reject('الشات العام مقفل حالياً بقرار من إدارة حسان برو.');
        return;
      }

      if (roomSettings.slowModeSeconds > 0 && !isStaffUser(user) && !hasPermission(user.role, 'canSetSlowMode')) {
        const lastSent = userLastMessageTime[socket.id] || 0;
        const elapsed = (Date.now() - lastSent) / 1000;
        if (elapsed < roomSettings.slowModeSeconds) {
          const remaining = Math.ceil(roomSettings.slowModeSeconds - elapsed);
          reject(`وضع الدردشة البطيء مفعل: يرجى الانتظار ${remaining} ثواني قبل إرسال رسالتك القادمة.`);
          return;
        }
        userLastMessageTime[socket.id] = Date.now();
      }

      const cleanMsg = sanitizeText(text).slice(0, 4000);
      if (!cleanMsg && !mediaUrl && !voiceNote) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'الرسالة فارغة.' });
        return;
      }

      const validMediaType = mediaType && ['image', 'video', 'sticker', 'audio'].includes(mediaType) ? mediaType : undefined;

      if (!isSupremeHassan(user)) {
        if (cleanMsg && !hasPermission(user.role, 'canSendText')) {
          reject('عفواً، صلاحية إرسال الرسائل الكتابية غير متاحة لرتبتك الحالية.');
          return;
        }
        if (mediaUrl && !hasPermission(user.role, 'canSendMedia')) {
          reject('عفواً، صلاحية إرسال الصور والملصقات غير متاحة لرتبتك الحالية.');
          return;
        }
        if (voiceNote && !hasPermission(user.role, 'canSendVoiceNotes')) {
          reject('عفواً، صلاحية إرسال التسجيلات الصوتية غير متاحة لرتبتك الحالية.');
          return;
        }
      }

      // Likes Requirement Check for Room Messages
      if (!isStaffUser(user)) {
        if (cleanMsg && likesSettings.roomTextLikes > 0 && user.likes < likesSettings.roomTextLikes) {
          reject(`عفواً، يتطلب إرسال النص في الغرف ${likesSettings.roomTextLikes} لايك على الأقل. رصيدك الحالي: ${user.likes} 👍`);
          return;
        }
        if ((mediaUrl || voiceNote) && likesSettings.roomMediaLikes > 0 && user.likes < likesSettings.roomMediaLikes) {
          reject(`عفواً، يتطلب إرسال الوسائط في الغرفة ${likesSettings.roomMediaLikes} لايك على الأقل. رصيدك الحالي: ${user.likes} 👍`);
          return;
        }
      }

      // External Link Blocker Check
      if (cleanMsg && serverSecurity.blockExternalLinks && !isStaffUser(user)) {
        const urlPattern = /(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i;
        if (urlPattern.test(cleanMsg)) {
          logMonitorEvent('security', `محاولة نشر رابط محظور من [${user.username}]: "${cleanMsg}"`, user.username);
          reject('⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.');
          return;
        }
      }

      // Automatic Chat Shortcut Expansion (skip redundant regex pass if client already expanded shortcuts)
      const expandedMsg = cleanMsg ? (shortcutsExpanded ? cleanMsg : expandShortcuts(cleanMsg)) : '';

      // Guarantee short Cloudinary URLs (<1KB payload) and never store base64/images in MongoDB
      let safeMediaUrl: string | undefined;
      if (mediaUrl) {
        safeMediaUrl = await ensureMediaUrlNotBase64(mediaUrl);
        if (!safeMediaUrl) {
          reject('فشل الرفع، حاول بعد قليل');
          return;
        }
      }
      let safeVoiceNote: { audioUrl: string; duration: number } | undefined;
      if (voiceNote?.audioUrl) {
        const resolvedAudioUrl = await ensureMediaUrlNotBase64(voiceNote.audioUrl);
        if (!resolvedAudioUrl) {
          reject('فشل الرفع، حاول بعد قليل');
          return;
        }
        safeVoiceNote = {
          audioUrl: resolvedAudioUrl,
          duration: Number.isFinite(Number(voiceNote.duration)) ? Math.min(600, Math.max(0, Number(voiceNote.duration))) : 0
        };
      }

      const enrichedReplyTo = replyTo && typeof replyTo === 'object'
        ? {
            id: sanitizeText(String(replyTo.id || '')).slice(0, 80),
            username: sanitizeText(String(replyTo.username || '')).slice(0, 60),
            displayName: resolveUserDisplayName(sanitizeText(String(replyTo.username || '')), sanitizeText(replyTo.displayName)),
            text: sanitizeText(String(replyTo.text || '')).slice(0, 500),
            ...(replyTo.mediaUrl ? { mediaUrl: sanitizeUrl(replyTo.mediaUrl) || undefined } : {})
          }
        : undefined;

      const safeAlbum: Array<{ url: string; mediaType: 'image' | 'video' }> = [];
      if (Array.isArray(mediaAlbum) && mediaAlbum.length > 0) {
        for (const item of mediaAlbum.slice(0, 4)) {
          if (!item?.url) continue;
          const resolvedItemUrl = await ensureMediaUrlNotBase64(item.url);
          if (resolvedItemUrl) {
            safeAlbum.push({
              url: resolvedItemUrl,
              mediaType: item.mediaType === 'video' ? 'video' : 'image'
            });
          }
        }
      }

      const cleanThreadId = typeof replyThreadId === 'string' && replyThreadId.trim()
        ? sanitizeText(replyThreadId).slice(0, 80)
        : (enrichedReplyTo?.id || undefined);

      const messageObj: StoredMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        ...(clientTempId ? { clientTempId } : {}),
        room: user.room,
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        nameBannerUrl: user.nameBannerUrl,
        flag: user.flag,
        text: expandedMsg,
        mediaUrl: safeMediaUrl || safeAlbum[0]?.url,
        mediaType: validMediaType || safeAlbum[0]?.mediaType,
        ...(safeAlbum.length > 1 ? { mediaAlbum: safeAlbum } : {}),
        ...(cleanThreadId ? { replyThreadId: cleanThreadId } : {}),
        voiceNote: safeVoiceNote,
        replyTo: enrichedReplyTo,
        time: getCurrentTimeString(),
        timestamp: Date.now(),
        reactions: {},
        reactionUsers: {},
        nameColor: user.nameColor,
        textColor: user.textColor,
        nameGradient: user.nameGradient,
        giftBadges: user.giftBadges
      };

      if (clientTempId) {
        registerClientTempId(`room:${user.username.toLowerCase()}:${clientTempId}`, messageObj.id);
      }

      // 1. BROADCAST-FIRST: Emit to all room members & acknowledge sender immediately
      io.to(user.room).emit('message', messageObj);
      if (typeof ack === 'function') {
        ack({ ok: true, id: messageObj.id, clientTempId });
      }

      // 2. DEFERRED WORK (after broadcast): filter logging, contextual check, AI image safety, @mention push, live quiz answer check, quest progress
      if (messageObj.mediaType === 'image' && messageObj.mediaUrl) {
        const targetRoomForMod = user.room;
        const msgIdForMod = messageObj.id;
        const modMediaUrl = messageObj.mediaUrl;
        const rejectUnsafeRoomMedia = (reasonMsg: string) => {
          const idx = chatHistory.findIndex((m) => m.id === msgIdForMod);
          if (idx !== -1) {
            chatHistory.splice(idx, 1);
            saveHistory();
          }
          recordRoomDeletedMessage(targetRoomForMod, msgIdForMod, Date.now());
          scheduleOrphanMediaCleanup([modMediaUrl]);
          io.to(targetRoomForMod).emit('chatMessageDeleted', { messageId: msgIdForMod, showNotice: false });
          io.to(user.id).emit('systemAlert', `⚠️ تم حذف الصورة تلقائياً لمخالفة سياسة السلامة (${reasonMsg}).`);
          logMonitorEvent('security', `حذف صورة مخالفة من [${user.username}] في [${targetRoomForMod}]: ${reasonMsg}`, user.username);
        };
        if (/^https?:\/\//i.test(modMediaUrl)) {
          validateSafeExternalMediaUrl(modMediaUrl)
            .then((guard) => {
              if (!guard.allowed && guard.blocked) {
                rejectUnsafeRoomMedia(guard.reason || 'رابط وسائط غير مسموح به');
                return null;
              }
              return screenMediaSafety(modMediaUrl, 'صورة في غرفة الدردشة', { username: user.username, role: user.role });
            })
            .then((safety) => {
              if (safety && safety.safe === false) {
                rejectUnsafeRoomMedia(safety.reason || 'محتوى غير مناسب');
              }
            })
            .catch(() => {});
        } else {
          screenMediaSafety(modMediaUrl, 'صورة في غرفة الدردشة', { username: user.username, role: user.role }).then((safety) => {
            if (safety && safety.safe === false) {
              rejectUnsafeRoomMedia(safety.reason || 'محتوى غير مناسب');
            }
          }).catch(() => {});
        }
      }
      if (cleanMsg) {
        checkAndLogMonitoredWords(cleanMsg, user, { type: 'room', targetName: user.room });
        analyzeContextualModeration(cleanMsg, { username: user.username, role: user.role }).then((modRes) => {
          if (modRes.flagged) {
            logMonitorEvent('security', `تنبيه سياقي ذكي [${modRes.category}] من [${user.username}]: "${cleanMsg.slice(0, 80)}"`, user.username);
          }
        }).catch(() => {});

        // @Mentions notifications & True Web Push
        const mentionMatches = cleanMsg.match(/@([^\s،؛.!؟]+)/g);
        if (mentionMatches && mentionMatches.length > 0) {
          const notifiedSet = new Set<string>();
          const allLiveForMentions = [
            ...users,
            ...(sharedClusterStore.getStatus().redisConnected ? sharedClusterStore.getRemotePresenceUsers<ConnectedUser>() : [])
          ];
          for (const rawM of mentionMatches.slice(0, 5)) {
            const targetName = rawM.slice(1).trim();
            const targetLower = targetName.toLowerCase();
            if (!targetName || targetLower === user.username.toLowerCase() || notifiedSet.has(targetLower)) continue;
            notifiedSet.add(targetLower);
            const targetSocketsMap = new Map<string, ConnectedUser>();
            for (const cand of allLiveForMentions) {
              if (cand?.id && cand.username?.toLowerCase() === targetLower) {
                targetSocketsMap.set(cand.id, cand);
              }
            }
            const targetSockets = Array.from(targetSocketsMap.values());
            targetSockets.forEach((tSock) => {
              io.to(tSock.id).emit('roomMentionAlert', {
                room: user.room,
                fromUsername: user.username,
                fromDisplayName: user.displayName || user.username,
                messageId: messageObj.id,
                snippet: expandedMsg.slice(0, 80)
              });
            });
            if (!targetSockets.some((u) => u.presenceState === 'online')) {
              sendWebPushToUser(targetName, {
                title: `أشار إليك ${user.displayName || user.username} في ${user.room}`,
                body: expandedMsg.slice(0, 100) || 'إشارة جديدة',
                tag: `mention-${user.room}`,
                data: { type: 'mention', room: user.room, fromUsername: user.username }
              }).catch(() => {});
            }
          }
        }

        // Auto-check Live Room Quiz Answer directly from chat message
        const quizWin = submitLiveQuizAnswer(user.room, user.username, user.displayName || user.username, cleanMsg);
        if (quizWin.matched && quizWin.round) {
          clearRoomQuizExpiryTimer(user.room);
          const rewardPts = quizWin.round.rewardPoints || 20;
          const reactionMs = Math.max(500, Date.now() - quizWin.round.startedAt);
          user.points = (user.points || 0) + rewardPts;
          const qReg = getRegisteredMember(user.username)?.member;
          if (qReg) {
            qReg.points = user.points;
            saveMembers();
          }
          for (const sess of activeSessions.values()) {
            if (sess.user?.username?.toLowerCase() === user.username.toLowerCase()) {
              sess.user.points = user.points;
            }
          }
          persistActiveSessions();
          recordPointsLedger(user.username, rewardPts, 'game_win', `فوز في مسابقة الغرفة: ${quizWin.round.type}`);
          socket.emit('userPointsUpdated', { points: user.points, reason: 'فوز مسابقة الغرفة 🧠', added: rewardPts });
          io.to(user.room).emit('roomQuizStateUpdated', sanitizeQuizForClient(quizWin.round));
          const qWinMsg: StoredMessage = {
            id: `quizwin-${Date.now()}`,
            room: user.room,
            username: 'مذيع المسابقات الذكي 🧠',
            badge: 'إجابة صحيحة',
            badgeColor: 'text-amber-500',
            text: `🏆 أسرع إجابة! [${user.displayName || user.username}] أجاب صح في ${(reactionMs / 1000).toFixed(2)} ثانية وحصد +${rewardPts} نقطة!`,
            time: getCurrentTimeString(),
            timestamp: Date.now()
          };
          chatHistory.push(qWinMsg);
          publishRoomChatUpsert(qWinMsg);
          pruneRoomChatHistory(user.room);
          io.to(user.room).emit('message', qWinMsg);
        }
      }

      if (user.role !== 'guest') {
        incrementUserQuestProgress(user.username, 'msgs', 1);
      }

      chatHistory.push(messageObj);
      publishRoomChatUpsert(messageObj);
      pruneRoomChatHistory(user.room);
      saveHistory();

      const regMember = getRegisteredMember(user.username)?.member;
      if (regMember) {
        if (!regMember.engagement) regMember.engagement = getDefaultEngagement();
        regMember.engagement.messagesSent += 1;
        const engProg = calculateEngagementStars(regMember.engagement);
        regMember.engagement.starsLevel = engProg.starsLevel;
        regMember.engagement.progressPercent = engProg.progressPercent;
        user.engagement = regMember.engagement;
        scheduleEngagementMembersSave();
      }

      onBotRoomMessage(user, messageObj, cleanMsg);
      socket.to(user.room).emit('userTyping', {
        userId: user.id,
        username: user.username,
        displayName: user.displayName || user.username,
        room: user.room,
        isTyping: false,
        timestamp: Date.now()
      });
    }
  );

  // General Broadcast Alert
  socket.on('broadcastAlert', ({ text }: { text: string }, ack?: (res: { ok: boolean; error?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') {
      if (typeof ack === 'function') ack({ ok: false, error: 'يجب التواجد داخل غرفة لإرسال تنبيه.' });
      return;
    }

    if (!isSupremeHassan(user) && !hasPermission(user.role, 'canBroadcast')) {
      const error = 'عفواً، إرسال الإشعار والتنبيه العام يتطلب صلاحية التعميم والبث الإداري.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }

    const clean = sanitizeText(text);
    if (!clean) {
      if (typeof ack === 'function') ack({ ok: false, error: 'نص التنبيه فارغ.' });
      return;
    }

    const alertMessageObj: StoredMessage = {
      id: `alert-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      room: user.room,
      username: user.username,
      displayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl,
      nameBannerUrl: user.nameBannerUrl,
      flag: user.flag,
      badge: '📢 إشعار عام',
      badgeColor: 'text-amber-500 font-extrabold',
      text: clean,
      time: 'الآن',
      timestamp: Date.now(),
      reactions: {}
    };

    chatHistory.push(alertMessageObj);
    publishRoomChatUpsert(alertMessageObj);
    pruneRoomChatHistory(user.room);
    saveHistory();

    io.to(user.room).emit('generalAlert', {
      from: user.username,
      text: clean,
      messageObj: alertMessageObj
    });
    io.to(user.room).emit('message', alertMessageObj);
    if (typeof ack === 'function') ack({ ok: true });
  });

  // User Profile Settings Updates
  socket.on(
    'updateProfile',
    async ({
      username,
      displayName,
      statusQuote,
      avatarUrl,
      nameBannerUrl,
      password,
      currentPassword,
      flag: _flag,
      nameColor,
      textColor,
      statusColor,
      isPmDisabled,
      silent
    }: {
      username?: string;
      displayName?: string;
      statusQuote?: string;
      avatarUrl?: string;
      nameBannerUrl?: string;
      password?: string;
      currentPassword?: string;
      flag?: string;
      nameColor?: string;
      textColor?: string;
      statusColor?: string;
      isPmDisabled?: boolean;
      silent?: boolean;
    }, ack?: (res: { ok: boolean; error?: string }) => void) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user) {
        if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
        return;
      }

      const incomingDecoration = displayName !== undefined ? displayName : username;
      if (incomingDecoration !== undefined) {
        const cleanDecoration = sanitizeText(String(incomingDecoration).trim()).slice(0, 40);
        const nextDisplayName = cleanDecoration || user.username;
        user.displayName = nextDisplayName;
        if (user.sessionToken && activeSessions.has(user.sessionToken)) {
          const sess = activeSessions.get(user.sessionToken)!;
          sess.user.displayName = nextDisplayName;
        }
      }

      if (statusQuote !== undefined) user.statusQuote = sanitizeText(statusQuote).slice(0, 150);
      const replacedProfileMedia: string[] = [];
      if (avatarUrl !== undefined) {
        const prevAvatar = user.avatarUrl;
        if (avatarUrl === '') {
          user.avatarUrl = undefined;
        } else {
          const cleanAvatar = await ensureMediaUrlNotBase64(avatarUrl);
          if (!cleanAvatar) {
            socket.emit('systemAlert', 'فشل الرفع، حاول بعد قليل');
            if (typeof ack === 'function') ack({ ok: false, error: 'فشل الرفع، حاول بعد قليل' });
            return;
          }
          user.avatarUrl = cleanAvatar;
        }
        if (prevAvatar && prevAvatar !== user.avatarUrl) {
          replacedProfileMedia.push(prevAvatar);
        }
        if (user.sessionToken && activeSessions.has(user.sessionToken)) {
          activeSessions.get(user.sessionToken)!.user.avatarUrl = user.avatarUrl;
        }
      }
      if (nameBannerUrl !== undefined && (isSupremeHassan(user) || hasPermission(user.role, 'canAssignBanner'))) {
        const prevBanner = user.nameBannerUrl;
        if (nameBannerUrl === '') {
          user.nameBannerUrl = undefined;
        } else {
          const cleanBanner = await ensureMediaUrlNotBase64(nameBannerUrl, { allowLocalFallback: true, folder: 'banners' });
          if (!cleanBanner) {
            socket.emit('systemAlert', 'فشل الرفع، حاول بعد قليل');
            if (typeof ack === 'function') ack({ ok: false, error: 'فشل الرفع، حاول بعد قليل' });
            return;
          }
          user.nameBannerUrl = cleanBanner;
        }
        if (prevBanner && prevBanner !== user.nameBannerUrl) {
          replacedProfileMedia.push(prevBanner);
        }
        if (user.sessionToken && activeSessions.has(user.sessionToken)) {
          activeSessions.get(user.sessionToken)!.user.nameBannerUrl = user.nameBannerUrl;
        }
      }
      if (nameColor !== undefined) {
        const safeNC = sanitizeCssColor(nameColor);
        if (safeNC !== undefined) user.nameColor = safeNC || undefined;
      }
      if (textColor !== undefined) {
        const safeTC = sanitizeCssColor(textColor);
        if (safeTC !== undefined) user.textColor = safeTC || undefined;
      }
      if (statusColor !== undefined) {
        const safeSC = sanitizeCssColor(statusColor);
        if (safeSC !== undefined) user.statusColor = safeSC || undefined;
      }
      if (isPmDisabled !== undefined) {
        const disabledBool = Boolean(isPmDisabled);
        user.isPmDisabled = disabledBool;
        user.pmPrivacyMode = disabledBool ? 'none' : (user.pmPrivacyMode === 'friends' ? 'friends' : 'all');
      }

      const currentRegFound = getRegisteredMember(user.username);
      if (currentRegFound) {
        if (password !== undefined) {
          const trimmedPw = String(password).trim();
          const failPasswordChange = (msg: string) => {
            socket.emit('systemAlert', msg);
            if (typeof ack === 'function') ack({ ok: false, error: msg });
          };
          if (currentRegFound.member.role === 'guest') {
            failPasswordChange('الزوار لا يملكون كلمة مرور.');
            return;
          } else if (trimmedPw.length < 6 || trimmedPw.length > 128) {
            failPasswordChange('يجب أن تتراوح كلمة المرور بين 6 و 128 حرفاً.');
            return;
          } else if (
            currentRegFound.member.password &&
            (!currentPassword || !verifyPassword(String(currentPassword).trim(), currentRegFound.member.password))
          ) {
            failPasswordChange('كلمة المرور الحالية غير صحيحة.');
            return;
          } else if (!(await checkHttpRateLimitAsync('pwChange', user.username.toLowerCase(), 3, 10 * 60_000))) {
            failPasswordChange('⏳ تم تغيير كلمة المرور عدة مرات مؤخراً، يرجى الانتظار قليلاً.');
            return;
          } else {
            currentRegFound.member.password = hashPassword(trimmedPw);
            const nextVer = bumpMemberTokenVersion(user.username);
            const refreshedToken = signSessionToken(user.username, nextVer);
            user.sessionToken = refreshedToken;
            registerActiveSession({
              sessionToken: refreshedToken,
              user,
              currentSocketId: socket.id,
              lastActiveTime: Date.now(),
              isExplicitlyLoggedOut: false,
              tokenVersion: nextVer
            });
            forceDisconnectUserSessions({
              username: user.username,
              excludeToken: refreshedToken,
              excludeSocketId: socket.id,
              event: 'sessionRestoreFailed',
              reason: '🔑 تم تحديث كلمة المرور الخاصة بحسابك، يرجى تسجيل الدخول مجدداً بكلمة المرور الجديدة.',
              bumpVersion: false
            });
            persistActiveSessions();
            const refreshGrant = issueCookieGrant(refreshedToken, user.username);
            socket.emit('sessionTokenRefreshed', { cookieGrant: refreshGrant });
            logMonitorEvent('security', `قام العضو [${user.username}] بتحديث كلمة المرور الخاصة بحسابه.`, user.username);
          }
        }
        if (incomingDecoration !== undefined) {
          currentRegFound.member.displayName = user.displayName || user.username;
        }
        currentRegFound.member.statusQuote = user.statusQuote;
        if (avatarUrl !== undefined) {
          if (currentRegFound.member.avatarUrl && currentRegFound.member.avatarUrl !== user.avatarUrl) {
            replacedProfileMedia.push(currentRegFound.member.avatarUrl);
          }
          currentRegFound.member.avatarUrl = user.avatarUrl;
        }
        if (nameBannerUrl !== undefined) {
          if (currentRegFound.member.nameBannerUrl && currentRegFound.member.nameBannerUrl !== user.nameBannerUrl) {
            replacedProfileMedia.push(currentRegFound.member.nameBannerUrl);
          }
          currentRegFound.member.nameBannerUrl = user.nameBannerUrl;
        }
        if (replacedProfileMedia.length > 0) {
          deps.scheduleOrphanMediaCleanup(replacedProfileMedia);
        }
        if (isPmDisabled !== undefined) {
          const disabledBool = Boolean(isPmDisabled);
          currentRegFound.member.isPmDisabled = disabledBool;
          currentRegFound.member.pmPrivacyMode = disabledBool
            ? 'none'
            : (currentRegFound.member.pmPrivacyMode === 'friends' ? 'friends' : 'all');
        }
        if (user.flag) currentRegFound.member.flag = user.flag;
        if (nameColor !== undefined) currentRegFound.member.nameColor = user.nameColor;
        if (textColor !== undefined) currentRegFound.member.textColor = user.textColor;
        if (statusColor !== undefined) currentRegFound.member.statusColor = user.statusColor;
      }
      for (const sess of activeSessions.values()) {
        if (sess.user?.username?.toLowerCase() === user.username.toLowerCase()) {
          if (incomingDecoration !== undefined) sess.user.displayName = user.displayName;
          if (statusQuote !== undefined) sess.user.statusQuote = user.statusQuote;
          if (avatarUrl !== undefined) sess.user.avatarUrl = user.avatarUrl;
          if (nameBannerUrl !== undefined) sess.user.nameBannerUrl = user.nameBannerUrl;
          if (nameColor !== undefined) sess.user.nameColor = user.nameColor;
          if (textColor !== undefined) sess.user.textColor = user.textColor;
          if (statusColor !== undefined) sess.user.statusColor = user.statusColor;
          if (isPmDisabled !== undefined) {
            sess.user.isPmDisabled = user.isPmDisabled;
            sess.user.pmPrivacyMode = user.pmPrivacyMode;
          }
          if (user.flag) sess.user.flag = user.flag;
        }
      }
      saveMembers();
      persistActiveSessions();
      if (statusQuote !== undefined || statusColor !== undefined || nameColor !== undefined || incomingDecoration !== undefined || avatarUrl !== undefined || user.flag) {
        broadcastRecentLoginsToLobby();
      }

      io.emit('userStyleUpdated', {
        username: user.username,
        displayName: user.displayName || user.username,
        statusQuote: user.statusQuote,
        statusColor: user.statusColor ?? '',
        avatarUrl: user.avatarUrl,
        avatarFrame: user.avatarFrame,
        nameBannerUrl: user.nameBannerUrl,
        nameColor: user.nameColor ?? '',
        textColor: user.textColor ?? '',
        nameGradient: user.nameGradient ?? '',
        profileBg: user.profileBg,
        memberBg: user.memberBg,
        isPmDisabled: user.isPmDisabled
      });
      emitRegisteredMemberDelta('upsert', user.username);

      if (user.room) {
        emitRoomPresenceDelta(user.room, 'update', user);
      }
      emitPresenceDelta('update', user);
      socket.emit('profileUpdated', { user: toPublicConnectedUser(user, { includePii: true }) });
      if (!silent) {
        socket.emit('systemAlert', 'تم حفظ وتحديث بيانات ملفك الشخصي وزخرفتك بنجاح ✅');
      }
      if (typeof ack === 'function') ack({ ok: true });
    }
  );

  // Authoritative Cursor-based Room History Pagination
  socket.on(
    'getRoomHistoryPage',
    async (
      payload?: { room?: string; roomId?: string; beforeTimestamp?: number; limit?: number },
      callback?: (res: { ok: boolean; room: string; roomId: string; messages: StoredMessage[]; hasMore: boolean; nextCursor: number | null }) => void
    ) => {
      const reqUser = findSocketUser(socket.id);
      if (!reqUser) {
        if (typeof callback === 'function') {
          callback({ ok: false, room: '', roomId: '', messages: [], hasMore: false, nextCursor: null });
        }
        return;
      }
      const rawRoom = (typeof payload?.roomId === 'string' && payload.roomId.trim()) || (typeof payload?.room === 'string' && payload.room.trim()) || '';
      const targetRoom = (rawRoom ? resolveCanonicalRoomId(rawRoom) : null) || reqUser.room;
      if (!targetRoom || targetRoom === 'خارج الغرف') {
        if (typeof callback === 'function') {
          callback({ ok: false, room: '', roomId: '', messages: [], hasMore: false, nextCursor: null });
        }
        return;
      }
      if (deps.getMessageRetentionLimits().ephemeralRoomsMode !== false) {
        const emptyResp = {
          ok: true,
          room: targetRoom,
          roomId: targetRoom,
          messages: [],
          hasMore: false,
          nextCursor: null
        };
        if (typeof callback === 'function') {
          callback(emptyResp);
        } else {
          socket.emit('roomHistoryPageResult', emptyResp);
        }
        return;
      }
      const isAdminViewer = isSupremeHassan(reqUser) || hasPermission(reqUser.role, 'canDeleteMessage');
      const roomCfg = getRoomSettings(targetRoom);
      const canSeeDeleted = isAdminViewer && Boolean(roomCfg.showDeletedNotice);
      const limit = Math.min(100, Math.max(10, Number(payload?.limit) || 35));
      const beforeTs =
        typeof payload?.beforeTimestamp === 'number' && Number.isFinite(payload.beforeTimestamp) && payload.beforeTimestamp > 0
          ? payload.beforeTimestamp
          : undefined;
      try {
        const dbResult = await dataManager.queryRoomMessagesPage<StoredMessage>(targetRoom, {
          beforeTimestamp: beforeTs,
          limit,
          includeDeleted: canSeeDeleted
        });
        let finalMessages = (dbResult?.messages || []).map(sanitizeRoomMessageForClient);
        let hasMore = Boolean(dbResult?.hasMore);
        let nextCursor = dbResult?.nextCursor ?? null;
        if (finalMessages.length === 0) {
          const targetLower = targetRoom.trim().toLowerCase();
          const roomMsgs = chatHistory
            .filter(
              (m) =>
                (resolveCanonicalRoomId(m.room) === targetRoom || (m.room || '').trim().toLowerCase() === targetLower) &&
                (!beforeTs || m.timestamp < beforeTs) &&
                (canSeeDeleted || !m.isDeleted)
            )
            .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          finalMessages = roomMsgs.slice(-limit).map(sanitizeRoomMessageForClient);
          hasMore = roomMsgs.length > limit;
          nextCursor = finalMessages.length > 0 ? finalMessages[0].timestamp : null;
        }
        const responseObj = {
          ok: true,
          room: targetRoom,
          roomId: targetRoom,
          messages: finalMessages,
          hasMore,
          nextCursor
        };
        if (typeof callback === 'function') {
          callback(responseObj);
        } else {
          socket.emit('roomHistoryPageResult', responseObj);
        }
      } catch {
        const targetLower = targetRoom.trim().toLowerCase();
        const roomMsgs = chatHistory
          .filter(
            (m) =>
              (resolveCanonicalRoomId(m.room) === targetRoom || (m.room || '').trim().toLowerCase() === targetLower) &&
              (!beforeTs || m.timestamp < beforeTs) &&
              (canSeeDeleted || !m.isDeleted)
          )
          .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        const page = roomMsgs.slice(-limit).map(sanitizeRoomMessageForClient);
        const fallbackObj = {
          ok: true,
          room: targetRoom,
          roomId: targetRoom,
          messages: page,
          hasMore: roomMsgs.length > limit,
          nextCursor: page.length > 0 ? page[0].timestamp : null
        };
        if (typeof callback === 'function') {
          callback(fallbackObj);
        } else {
          socket.emit('roomHistoryPageResult', fallbackObj);
        }
      }
    }
  );

  // Delete Chat Message in Room
  socket.on('deleteChatMessage', ({ messageId }: { messageId: string }, ack?: (res: { ok: boolean; error?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الجلسة غير نشطة.' });
      return;
    }
    const msgIdx = chatHistory.findIndex((m) => m.id === messageId);
    if (msgIdx === -1) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الرسالة غير موجودة.' });
      return;
    }
    const msg = chatHistory[msgIdx];
    if (canModerateAuthorContent(user, msg.username, 'canDeleteMessage')) {
      const orphanUrls = [
        msg.mediaUrl,
        msg.voiceNote?.audioUrl,
        ...(msg.mediaAlbum ? msg.mediaAlbum.map((i) => i.url) : [])
      ].filter(Boolean) as string[];
      const roomSettings = getRoomSettings(msg.room);
      if (roomSettings.showDeletedNotice) {
        const nowDel = Date.now();
        msg.isDeleted = true;
        msg.deletedAt = nowDel;
        msg.updatedAt = nowDel;
        msg.deletedBy = user.username;
        msg.deletedByRole = user.role;
        msg.text = '';
        delete msg.mediaUrl;
        delete msg.mediaType;
        delete msg.mediaAlbum;
        delete msg.voiceNote;
        delete msg.replyTo;
        delete msg.reactions;
        delete msg.reactionUsers;
        saveHistory();
        if (sharedClusterStore.getStatus().redisConnected) {
          void sharedClusterStore.publishClusterRoomMessageEvent({
            op: 'delete',
            room: msg.room,
            messageId,
            showNotice: true,
            deletedBy: user.username,
            deletedByRole: user.role
          });
        }
        io.to(msg.room).emit('chatMessageDeleted', {
          messageId,
          showNotice: true,
          deletedBy: user.username,
          deletedByRole: user.role
        });
      } else {
        chatHistory.splice(msgIdx, 1);
        recordRoomDeletedMessage(msg.room, messageId, Date.now());
        saveHistory();
        if (sharedClusterStore.getStatus().redisConnected) {
          void sharedClusterStore.publishClusterRoomMessageEvent({
            op: 'delete',
            room: msg.room,
            messageId,
            showNotice: false
          });
        }
        io.to(msg.room).emit('chatMessageDeleted', { messageId });
      }
      if (orphanUrls.length > 0) scheduleOrphanMediaCleanup(orphanUrls);
      socket.emit('systemAlert', 'تم حذف الرسالة بنجاح 🗑️');
      if (typeof ack === 'function') ack({ ok: true });
    } else {
      const error = 'ليس لديك صلاحية حذف هذه الرسالة.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
    }
  });

  // Edit Chat Message in Room
  socket.on('editChatMessage', ({ messageId, newText }: { messageId: string; newText: string }, ack?: (res: { ok: boolean; error?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !newText?.trim() || user.isJailed || user.isTextMuted) {
      if (typeof ack === 'function') ack({ ok: false, error: 'تعذر تعديل الرسالة.' });
      return;
    }
    const msg = chatHistory.find((m) => m.id === messageId);
    if (!msg) {
      if (typeof ack === 'function') ack({ ok: false, error: 'الرسالة غير موجودة.' });
      return;
    }
    if (canModerateAuthorContent(user, msg.username, undefined, { isEdit: true })) {
      const cleanText = sanitizeText(newText.trim()).slice(0, 4000);
      if (!cleanText) {
        if (typeof ack === 'function') ack({ ok: false, error: 'النص فارغ.' });
        return;
      }
      const serverSecurity = deps.getServerSecurity();
      if (cleanText && serverSecurity.blockExternalLinks && !isSupremeHassan(user) && getRoleLevel(user.role) < 75) {
        if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(cleanText)) {
          const error = '⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.';
          socket.emit('systemAlert', error);
          if (typeof ack === 'function') ack({ ok: false, error });
          return;
        }
      }
      checkAndLogMonitoredWords(cleanText, user, { type: 'room', targetName: msg.room });
      msg.text = cleanText;
      msg.isEdited = true;
      msg.updatedAt = Date.now();
      saveHistory();
      if (sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.publishClusterRoomMessageEvent({
          op: 'edit',
          room: msg.room,
          messageId,
          newText: cleanText,
          isEdited: true
        });
      }
      io.to(msg.room).emit('chatMessageEdited', { messageId, newText: cleanText, isEdited: true });
      socket.emit('systemAlert', 'تم تعديل الرسالة بنجاح ✏️');
      if (typeof ack === 'function') ack({ ok: true });
    } else {
      const error = 'ليس لديك صلاحية تعديل هذه الرسالة.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
    }
  });

  // Reaction to Chat Message
  socket.on('reactChatMessage', ({ messageId, emoji }: { messageId: string; emoji: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.isJailed || !emoji || typeof emoji !== 'string' || emoji.length > 16) return;
    const msg = chatHistory.find((m) => m.id === messageId);
    if (msg && user.room && msg.room === user.room) {
      if (!msg.reactions) msg.reactions = {};
      if (!msg.reactionUsers) msg.reactionUsers = {};
      let reactedMap = messageReactionsUsersMap.get(messageId);
      if (!reactedMap) {
        if (messageReactionsUsersMap.size >= 3000) {
          const oldestKey = messageReactionsUsersMap.keys().next().value;
          if (oldestKey) messageReactionsUsersMap.delete(oldestKey);
        }
        reactedMap = { ...msg.reactionUsers };
        messageReactionsUsersMap.set(messageId, reactedMap);
      }
      const list = reactedMap[emoji] || msg.reactionUsers[emoji] || [];
      const userKey = user.username.toLowerCase();
      if (list.includes(userKey)) {
        reactedMap[emoji] = list.filter((u) => u !== userKey);
        msg.reactions[emoji] = Math.max(0, reactedMap[emoji].length);
        if (msg.reactions[emoji] === 0) {
          delete msg.reactions[emoji];
          delete reactedMap[emoji];
        }
      } else {
        reactedMap[emoji] = [...list, userKey];
        msg.reactions[emoji] = reactedMap[emoji].length;
      }
      msg.reactionUsers = { ...reactedMap };
      msg.updatedAt = Date.now();
      saveHistory();
      if (sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.publishClusterRoomMessageEvent({
          op: 'reaction',
          room: msg.room,
          messageId,
          reactions: msg.reactions,
          reactionUsers: msg.reactionUsers
        });
      }
      io.to(msg.room).emit('chatMessageReactionUpdated', {
        messageId,
        reactions: msg.reactions,
        reactionUsers: msg.reactionUsers
      });
    }
  });

  // Pin / Unpin Room Message
  socket.on('pinRoomMessage', ({ messageId, unpin }: { messageId?: string; unpin?: boolean }, ack?: (res: { ok: boolean; error?: string }) => void) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || (!isSupremeHassan(user) && !hasPermission(user.role, 'canPinMessage'))) {
      const error = 'تثبيت الرسائل محصور بالإشراف والإدارة المصرح لهم.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    if (!user.room || user.room === 'خارج الغرف') {
      const error = 'يجب أن تكون متواجداً داخل غرفة أولاً لتثبيت الرسائل.';
      socket.emit('systemAlert', error);
      if (typeof ack === 'function') ack({ ok: false, error });
      return;
    }
    if (!roomPinnedMessagesMulti[user.room]) roomPinnedMessagesMulti[user.room] = [];

    if (unpin) {
      if (messageId) {
        roomPinnedMessagesMulti[user.room] = roomPinnedMessagesMulti[user.room].filter((p) => p.id !== messageId);
      } else {
        roomPinnedMessagesMulti[user.room] = [];
      }
      const top = roomPinnedMessagesMulti[user.room][0] || null;
      roomPinnedMessages[user.room] = top ? { id: top.id, username: top.username, text: top.text } : null;
      void sharedClusterStore.syncClusterRoomPinned(
        user.room,
        roomPinnedMessagesMulti[user.room] as unknown as Array<Record<string, unknown>>
      );
      saveRoomPinnedMessages({ roomId: user.room, skipClusterSync: true });
      io.to(user.room).emit('roomPinnedMessageUpdated', roomPinnedMessages[user.room]);
      io.to(user.room).emit('roomPinnedMessagesUpdated', roomPinnedMessagesMulti[user.room]);
      logMonitorEvent('room', `فك المشرف ${user.username} تثبيت رسالة في [${user.room}]`, user.username);
      if (typeof ack === 'function') ack({ ok: true });
    } else if (messageId) {
      const msg = chatHistory.find((m) => m.id === messageId && m.room === user.room);
      if (msg) {
        const pinned = {
          id: msg.id,
          username: msg.username,
          displayName: msg.displayName || msg.username,
          text: msg.text || 'مرفق وسائط',
          pinnedBy: user.username,
          time: msg.time || getCurrentTimeString(),
          timestamp: msg.timestamp,
          pinnedAt: Date.now()
        };
        const filtered = roomPinnedMessagesMulti[user.room].filter((p) => p.id !== msg.id);
        roomPinnedMessagesMulti[user.room] = [pinned, ...filtered].slice(0, 3);
        roomPinnedMessages[user.room] = { id: pinned.id, username: pinned.username, text: pinned.text };
        void sharedClusterStore.syncClusterRoomPinned(
          user.room,
          roomPinnedMessagesMulti[user.room] as unknown as Array<Record<string, unknown>>
        );
        saveRoomPinnedMessages({ roomId: user.room, skipClusterSync: true });
        io.to(user.room).emit('roomPinnedMessageUpdated', roomPinnedMessages[user.room]);
        io.to(user.room).emit('roomPinnedMessagesUpdated', roomPinnedMessagesMulti[user.room]);
        logMonitorEvent('room', `تثبيت رسالة لـ [${msg.username}] في [${user.room}] بواسطة ${user.username}`, user.username);
        if (typeof ack === 'function') ack({ ok: true });
      } else {
        if (typeof ack === 'function') ack({ ok: false, error: 'الرسالة غير موجودة في هذه الغرفة.' });
      }
    } else {
      if (typeof ack === 'function') ack({ ok: false, error: 'معرف الرسالة مطلوب.' });
    }
  });

  // Get Room Pinned Message
  socket.on('getRoomPinnedMessage', () => {
    const user = users.find((u) => u.id === socket.id);
    if (user && roomPinnedMessages[user.room]) {
      socket.emit('roomPinnedMessageUpdated', roomPinnedMessages[user.room]);
    }
  });

  // Report Chat Message
  socket.on('reportChatMessage', ({ messageId: _messageId, reportedUser, text, reason }: { messageId: string; reportedUser: string; text?: string; reason?: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const nowRep = Date.now();
    const lastRepAt = user._lastReportAt || 0;
    if (nowRep - lastRepAt < 10000) {
      socket.emit('systemAlert', '⏳ يرجى الانتظار 10 ثوانٍ قبل إرسال بلاغ جديد.');
      return;
    }
    user._lastReportAt = nowRep;
    const cleanReported = sanitizeText(reportedUser).slice(0, 60);
    if (!cleanReported) return;
    const cleanReason = sanitizeText(reason || 'مخالفة').slice(0, 120) || 'مخالفة';
    const cleanSnippet = sanitizeText(text || '').slice(0, 80) || 'مرفق وسائط';
    logMonitorEvent(
      'warn',
      `🚩 بلاغ عن رسالة: [${user.username}] أبلغ عن [${cleanReported}] - السبب: ${cleanReason} - المحتوى: "${cleanSnippet}"`,
      user.username,
      cleanReported
    );
    emitToAuthorizedStaff('systemAlert', `🚩 بلاغ جديد: @${user.username} أبلغ عن رسالة لـ @${cleanReported}`);
    socket.emit('systemAlert', 'تم استلام بلاغك بنجاح وسيقوم المشرفون بمراجعته فوراً 🛡️');
  });

  // Authoritative Daily Login Streak Claim
  socket.on('claimDailyLoginReward', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') return;
    const reg = getRegisteredMember(user.username)?.member;
    if (!reg) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    const lastDate = reg?.lastDailyRewardDate || '';
    if (lastDate === todayStr) {
      socket.emit('dailyRewardResult', {
        ok: false,
        claimedToday: true,
        streak: reg?.dailyStreak || 1,
        points: user.points || 0,
        message: 'لقد استلمت مكافأة الدخول اليومي لهذا اليوم بالفعل ✨'
      });
      return;
    }
    let nextStreak = 1;
    if (lastDate) {
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      if (lastDate === yesterday) {
        nextStreak = Math.min(30, (Number(reg?.dailyStreak) || 0) + 1);
      }
    }
    const rewardPoints = 25 + nextStreak * 15;
    user.points = (user.points || 0) + rewardPoints;
    reg.points = user.points;
    reg.dailyStreak = nextStreak;
    reg.lastDailyRewardDate = todayStr;
    for (const sess of activeSessions.values()) {
      if (sess.user?.username?.toLowerCase() === user.username.toLowerCase()) {
        sess.user.points = user.points;
      }
    }
    saveMembers();
    persistActiveSessions();
    recordPointsLedger(user.username, rewardPoints, 'earn', `مكافأة الدخول اليومي (يوم ${nextStreak})`);
    socket.emit('userPointsUpdated', { points: user.points, reason: `مكافأة الدخول اليومي (يوم ${nextStreak})`, added: rewardPoints });
    socket.emit('dailyRewardResult', {
      ok: true,
      claimedToday: true,
      streak: nextStreak,
      points: user.points,
      reward: rewardPoints,
      message: `تم استلام +${rewardPoints} نقطة لمواظبة الدخول (سلسلة ${nextStreak} يوم) 🎁`
    });
  });

  // Authoritative Peer-to-Peer Points Transfer
  socket.on('transferPoints', ({ targetUsername, amount }: { targetUsername: string; amount: number }) => {
    const sender = users.find((u) => u.id === socket.id);
    if (!sender) return;
    if (sender.role === 'guest' || sender.isJailed) {
      socket.emit('systemAlert', 'تحويل النقاط متاح للأعضاء المسجلين فقط.');
      return;
    }
    const now = Date.now();
    const lastTxAt = sender._lastPointsTransferAt || 0;
    if (now - lastTxAt < 4000) {
      socket.emit('systemAlert', '⏳ يرجى الانتظار قليلاً بين عمليات التحويل.');
      return;
    }
    const cleanTarget = sanitizeText(targetUsername)?.trim();
    if (!cleanTarget || cleanTarget.toLowerCase() === sender.username.toLowerCase()) {
      socket.emit('systemAlert', 'يرجى تحديد عضو آخر صالح لتحويل النقاط إليه.');
      return;
    }
    const parsedAmount = Math.floor(Number(amount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100000) {
      socket.emit('systemAlert', 'يرجى إدخال كمية نقاط صالحة للتحويل (1 إلى 100,000).');
      return;
    }
    if ((sender.points || 0) < parsedAmount) {
      socket.emit('systemAlert', `رصيد نقاطك (${sender.points || 0}) غير كافٍ للتحويل.`);
      return;
    }

    const targetOnline = users.find((u) => u.username.toLowerCase() === cleanTarget.toLowerCase());
    const regTarget = getRegisteredMember(cleanTarget);
    if (!regTarget || regTarget.member.role === 'guest') {
      socket.emit('systemAlert', `العضو [${cleanTarget}] غير مسجل أو غير موجود.`);
      return;
    }

    sender._lastPointsTransferAt = now;
    sender.points = (sender.points || 0) - parsedAmount;
    const regSender = getRegisteredMember(sender.username)?.member;
    if (regSender) regSender.points = sender.points;

    const resolvedTargetName = regTarget.key;
    regTarget.member.points = (regTarget.member.points || 0) + parsedAmount;
    const newTargetPoints = regTarget.member.points;
    for (const sess of activeSessions.values()) {
      const sUname = sess.user?.username?.toLowerCase();
      if (sUname === sender.username.toLowerCase()) sess.user.points = sender.points;
      if (sUname === resolvedTargetName.toLowerCase()) sess.user.points = newTargetPoints;
    }
    if (targetOnline) {
      targetOnline.points = newTargetPoints;
      io.to(targetOnline.id).emit('userPointsUpdated', {
        points: targetOnline.points,
        reason: `تحويل نقاط من ${sender.username}`,
        added: parsedAmount
      });
      io.to(targetOnline.id).emit('systemAlert', `💸 استلمت ${parsedAmount} نقطة هدية من [${sender.username}]!`);
    }
    saveMembers();
    persistActiveSessions();
    recordPointsLedger(sender.username, -parsedAmount, 'transfer_out', `تحويل إلى ${resolvedTargetName}`);
    recordPointsLedger(resolvedTargetName, parsedAmount, 'transfer_in', `تحويل نقاط من ${sender.username}`);

    socket.emit('userPointsUpdated', {
      points: sender.points,
      reason: `تحويل إلى ${resolvedTargetName}`,
      added: -parsedAmount
    });
    socket.emit('systemAlert', `✅ تم تحويل ${parsedAmount} نقطة إلى [${resolvedTargetName}] بنجاح!`);
  });

  // Profile Visitors System
  socket.on('recordProfileVisit', ({ targetUsername }: { targetUsername: string }) => {
    const visitor = users.find((u) => u.id === socket.id);
    const cleanTarget = sanitizeText(targetUsername).trim();
    if (!visitor || !cleanTarget) return;
    if (visitor.username.toLowerCase() === cleanTarget.toLowerCase()) return;

    const targetMember = getRegisteredMember(cleanTarget)?.member;
    if (!targetMember) return;

    const nowVisit = Date.now();
    if (!visitor._visitCooldowns) visitor._visitCooldowns = new Map<string, number>();
    const visitMap: Map<string, number> = visitor._visitCooldowns;
    const lastVisitToTarget = visitMap.get(cleanTarget.toLowerCase()) || 0;
    if (nowVisit - lastVisitToTarget < 60_000) {
      return;
    }
    visitMap.set(cleanTarget.toLowerCase(), nowVisit);

    if (!Array.isArray(targetMember.visitors)) {
      targetMember.visitors = [];
    }

    const existingIndex = targetMember.visitors.findIndex(
      (v) => v.username.toLowerCase() === visitor.username.toLowerCase()
    );

    if (existingIndex !== -1) {
      targetMember.visitors[existingIndex].displayName = visitor.displayName || visitor.username;
      targetMember.visitors[existingIndex].visitCount = (targetMember.visitors[existingIndex].visitCount || 0) + 1;
      targetMember.visitors[existingIndex].lastVisitTime = Date.now();
      targetMember.visitors[existingIndex].avatarUrl = visitor.avatarUrl;
      targetMember.visitors[existingIndex].flag = visitor.flag;
      const [item] = targetMember.visitors.splice(existingIndex, 1);
      targetMember.visitors.unshift(item);
    } else {
      targetMember.visitors.unshift({
        username: visitor.username,
        displayName: visitor.displayName || visitor.username,
        avatarUrl: visitor.avatarUrl,
        flag: visitor.flag,
        visitCount: 1,
        lastVisitTime: Date.now()
      });
    }

    if (targetMember.visitors.length > 50) {
      targetMember.visitors = targetMember.visitors.slice(0, 50);
    }

    saveMembers();

    const cleanTargetLower = cleanTarget.toLowerCase();
    const visitAlertPayload = {
      visitorUsername: visitor.username,
      visitorDisplayName: visitor.displayName || visitor.username,
      visitorAvatar: visitor.avatarUrl,
      visitCount: targetMember.visitors[0].visitCount,
      time: Date.now()
    };
    const allLiveForVisits = [
      ...users,
      ...(sharedClusterStore.getStatus().redisConnected ? sharedClusterStore.getRemotePresenceUsers<ConnectedUser>() : [])
    ];
    const emittedVisitIds = new Set<string>();
    for (const candidate of allLiveForVisits) {
      if (candidate?.id && candidate.username?.toLowerCase() === cleanTargetLower && !emittedVisitIds.has(candidate.id)) {
        emittedVisitIds.add(candidate.id);
        io.to(candidate.id).emit('profileVisitorsUpdated', targetMember.visitors);
        io.to(candidate.id).emit('profileVisitedAlert', visitAlertPayload);
      }
    }
  });

  socket.on('getProfileVisitors', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const visitors = getRegisteredMember(user.username)?.member.visitors || [];
    socket.emit('profileVisitorsUpdated', visitors);
  });
}
