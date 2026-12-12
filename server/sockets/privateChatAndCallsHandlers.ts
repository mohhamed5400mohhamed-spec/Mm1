import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ConnectedUser,
  LikesThresholdSettings,
  MessageRetentionLimits,
  PrivateMessage,
  RegisteredMemberInfo,
  ServerSecuritySettings
} from '../../server.ts';
import { dataManager } from '../data/dataAdapter.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface ActivePrivateCallRecord {
  callId: string;
  callerSocketId: string;
  callerUsername: string;
  calleeSocketId: string;
  calleeUsername: string;
  callType: 'audio' | 'video';
  accepted: boolean;
  createdAt: number;
  acceptedAt?: number;
  ringTimer?: ReturnType<typeof setTimeout>;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

export interface PrivateChatAndCallsDeps {
  io: SocketIOServer;
  users: ConnectedUser[];
  privateChatHistory: Map<string, PrivateMessage[]>;
  offlinePrivateMessages: Map<string, PrivateMessage[]>;
  activePrivateCalls: Map<string, ActivePrivateCallRecord>;
  loggedCallIds: Set<string>;
  userLikeCooldownMap: Map<string, number>;
  recentClientTempIds: Map<string, { id: string; ts: number }>;
  getServerSecurity: () => ServerSecuritySettings;
  getLikesSettings: () => LikesThresholdSettings;
  getMessageRetentionLimits: () => MessageRetentionLimits;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  sanitizeText: (str?: string | null) => string;
  expandShortcuts: (text: string) => string;
  ensureMediaUrlNotBase64: (url: string | undefined, opts?: { allowLocalFallback?: boolean; folder?: string }) => Promise<string | undefined>;
  getPmPairKey: (u1: string, u2: string) => string;
  resolveUserDisplayName: (username: string, preferredDisplayName?: string) => string;
  savePrivateChatHistory: () => void;
  prunePrivateChatHistory: (pairKey?: string) => void;
  saveOfflinePrivateMessages: () => void;
  saveMembers: () => void;
  registerClientTempId: (key: string, id: string) => void;
  scheduleOrphanMediaCleanup: (urls: string[]) => void;
  checkAndLogMonitoredWords: (text: string, user: ConnectedUser, context: { type: 'pm'; targetName?: string }) => void;
  sendWebPushToUser: (username: string, payload: { title: string; body: string; tag?: string; data?: Record<string, unknown> }) => Promise<number>;
  hasUserPushSubscription: (username: string) => boolean;
  incrementUserQuestProgress: (username: string, questType: 'likes', amount: number) => void;
  getActiveCallForUserOrSocket: (socketId?: string, username?: string) => ActivePrivateCallRecord | undefined;
  clearPrivateCallSession: (callId: string) => ActivePrivateCallRecord | undefined;
  endActivePrivateCallForUser: (socketId?: string, username?: string, reason?: string) => void;
  releaseUserMic: (user: ConnectedUser, roomId?: string) => number | null;
  cleanupUserLiveState: (socketId: string, onlyRoom?: string, usernameHint?: string) => void;
  clearVoiceFallbackForUser: (socketId: string) => void;
  isBotUsername: (username: string) => boolean;
  onBotPrivateMessage: (sender: ConnectedUser, targetUsername: string, text: string, pm: PrivateMessage) => void;
  logMonitorEvent: (
    type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn',
    message: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachPrivateChatAndCallsHandlers(socket: Socket, deps: PrivateChatAndCallsDeps): void {
  const {
    io,
    users,
    privateChatHistory,
    offlinePrivateMessages,
    activePrivateCalls,
    loggedCallIds,
    userLikeCooldownMap,
    recentClientTempIds
  } = deps;

  const findLiveUserOrCluster = (
    targetId?: string,
    targetUsername?: string
  ): { user: ConnectedUser; isLocal: boolean } | null => {
    let local = targetId ? users.find((u) => u.id === targetId) : undefined;
    if (!local && targetUsername) {
      const cleanName = targetUsername.trim().toLowerCase();
      local = users.find((u) => u.username.trim().toLowerCase() === cleanName);
    }
    if (local) return { user: local, isLocal: true };
    if (sharedClusterStore.getStatus().redisConnected) {
      const remotes = sharedClusterStore.getRemotePresenceUsers<ConnectedUser>();
      let remote = targetId ? remotes.find((u) => u.id === targetId) : undefined;
      if (!remote && targetUsername) {
        const cleanName = targetUsername.trim().toLowerCase();
        remote = remotes.find((u) => typeof u.username === 'string' && u.username.trim().toLowerCase() === cleanName);
      }
      if (remote) return { user: remote, isLocal: false };
    }
    return null;
  };

  const isFoundSocketAlive = (found: { user: ConnectedUser; isLocal: boolean } | null): boolean => {
    if (!found) return false;
    if (found.isLocal) {
      return Boolean(io.sockets.sockets.get(found.user.id)?.connected);
    }
    return found.user.presenceState !== 'offline';
  };

  const findAllClusterUsersByUsername = (usernameLower: string): ConnectedUser[] => {
    const byId = new Map<string, ConnectedUser>();
    for (const u of users) {
      if (u.username.trim().toLowerCase() === usernameLower) byId.set(u.id, u);
    }
    if (sharedClusterStore.getStatus().redisConnected) {
      for (const u of sharedClusterStore.getRemotePresenceUsers<ConnectedUser>()) {
        if (typeof u.username === 'string' && u.username.trim().toLowerCase() === usernameLower && u.id && !byId.has(u.id)) {
          byId.set(u.id, u);
        }
      }
    }
    return Array.from(byId.values());
  };

  // Delete Private Message (Supports forSelfOnly hide or forEveryone sender deletion)
  socket.on('deletePrivateMessage', ({ messageId, partnerId, partnerUsername, forSelfOnly }: { messageId: string; partnerId?: string; partnerUsername?: string; forSelfOnly?: boolean }) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || !messageId) return;

    let deleted = false;
    let hiddenSelf = false;
    let resolvedPartnerUsername = partnerUsername;
    for (const [, list] of privateChatHistory.entries()) {
      const idx = list.findIndex((m) => m.id === messageId);
      if (idx !== -1) {
        const msg = list[idx];
        const actorLower = actor.username.toLowerCase();
        const isSender = msg.fromUsername?.toLowerCase() === actorLower;
        const isParticipant = isSender || msg.toUsername?.toLowerCase() === actorLower;
        if (!isParticipant) {
          socket.emit('systemAlert', 'لست طرفاً في هذه الرسالة.');
          return;
        }
        resolvedPartnerUsername = isSender ? msg.toUsername : msg.fromUsername;
        if (forSelfOnly) {
          if (!Array.isArray(msg.hiddenForUsers)) msg.hiddenForUsers = [];
          if (!msg.hiddenForUsers.includes(actorLower)) {
            msg.hiddenForUsers.push(actorLower);
            deps.savePrivateChatHistory();
          }
          hiddenSelf = true;
          break;
        }
        if (!isSender && !deps.isSupremeHassan(actor)) {
          socket.emit('systemAlert', 'لا يمكنك حذف رسالة لم ترسلها للجميع؛ يمكنك حذفها من جهتك فقط.');
          return;
        }
        const orphanPmUrls = [msg.mediaUrl, msg.voiceNote?.audioUrl].filter(Boolean) as string[];
        list.splice(idx, 1);
        deps.savePrivateChatHistory();
        if (orphanPmUrls.length > 0) deps.scheduleOrphanMediaCleanup(orphanPmUrls);
        deleted = true;
        break;
      }
    }
    if (hiddenSelf) {
      socket.emit('privateMessageDeleted', { messageId, forSelfOnly: true });
      socket.emit('systemAlert', 'تم إخفاء الرسالة من محادثتك فقط 🗑️');
      return;
    }
    if (!deleted) return;

    void sharedClusterStore.publishClusterPrivateChatEvent({
      op: 'pmHistoryDelete',
      messageId
    });

    socket.emit('privateMessageDeleted', { messageId });
    if (resolvedPartnerUsername) {
      const partnerLower = resolvedPartnerUsername.toLowerCase();
      findAllClusterUsersByUsername(partnerLower)
        .filter((p) => p.id !== socket.id)
        .forEach((p) => io.to(p.id).emit('privateMessageDeleted', { messageId }));
    } else if (partnerId) {
      io.to(partnerId).emit('privateMessageDeleted', { messageId });
    }
    socket.emit('systemAlert', 'تم حذف الرسالة الخاصة للجميع 🗑️');
  });

  // Edit Private Message
  socket.on('editPrivateMessage', ({ messageId, newText, partnerId, partnerUsername }: { messageId: string; newText: string; partnerId?: string; partnerUsername?: string }) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || !messageId || !newText?.trim() || actor.isJailed) return;
    const cleanText = deps.sanitizeText(newText.trim()).slice(0, 4000);
    if (!cleanText) return;
    if (deps.getServerSecurity().blockExternalLinks && !deps.isSupremeHassan(actor) && deps.getRoleLevel(actor.role) < 75) {
      if (/(https?:\/\/|www\.|\.com|\.net|\.org|\.xyz|\.app|\.me|\.online|t\.me|wa\.me)/i.test(cleanText)) {
        socket.emit('systemAlert', '⚠️ نشر الروابط والإعلانات الخارجية ممنوع منعاً باتاً في شات حسان برو.');
        return;
      }
    }

    let updated = false;
    let resolvedPartnerUsername = partnerUsername;
    for (const [, list] of privateChatHistory.entries()) {
      const target = list.find((m) => m.id === messageId);
      if (target) {
        if (target.fromUsername?.toLowerCase() !== actor.username.toLowerCase()) {
          socket.emit('systemAlert', 'لا يمكنك تعديل رسالة خاصة لم تقم بإرسالها.');
          return;
        }
        resolvedPartnerUsername = target.toUsername;
        deps.checkAndLogMonitoredWords(cleanText, actor, { type: 'pm', targetName: resolvedPartnerUsername });
        target.text = cleanText;
        target.isEdited = true;
        deps.savePrivateChatHistory();
        updated = true;
        break;
      }
    }
    if (!updated) return;

    void sharedClusterStore.publishClusterPrivateChatEvent({
      op: 'pmHistoryEdit',
      messageId,
      newText: cleanText
    });

    socket.emit('privateMessageEdited', { messageId, newText: cleanText, isEdited: true });
    if (resolvedPartnerUsername) {
      const partnerLower = resolvedPartnerUsername.toLowerCase();
      findAllClusterUsersByUsername(partnerLower)
        .filter((p) => p.id !== socket.id)
        .forEach((p) => io.to(p.id).emit('privateMessageEdited', { messageId, newText: cleanText, isEdited: true }));
    } else if (partnerId) {
      io.to(partnerId).emit('privateMessageEdited', { messageId, newText: cleanText, isEdited: true });
    }
    socket.emit('systemAlert', 'تم تعديل الرسالة الخاصة بنجاح ✏️');
  });

  // Reply to Admin Warning
  socket.on('replyToWarning', ({ toUsername, replyText }: { toUsername: string; replyText: string }) => {
    const sender = users.find((u) => u.id === socket.id);
    const cleanTo = deps.sanitizeText(toUsername).trim().slice(0, 60);
    const cleanReply = deps.sanitizeText(replyText).trim().slice(0, 500);
    if (!sender || !cleanTo || !cleanReply) return;

    const adminFound = findLiveUserOrCluster(undefined, cleanTo);
    const adminUser = adminFound?.user;
    const regAdmin = deps.getRegisteredMember(cleanTo);
    const isTargetStaff = Boolean((adminUser && deps.isStaffUser(adminUser)) || (regAdmin?.member && deps.isStaffUser(regAdmin.member)));
    if (!isTargetStaff) return;

    const replyPayload = {
      id: `wreply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      from: sender.username,
      avatarUrl: sender.avatarUrl,
      flag: sender.flag,
      replyText: cleanReply,
      time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
      createdAt: Date.now()
    };

    deps.logMonitorEvent(
      'security',
      `رد العضو [${sender.username}] على التنبيه الإداري من [${cleanTo}]: "${cleanReply}"`,
      sender.username,
      cleanTo
    );

    const isAdminConnected = Boolean(
      adminFound &&
        (adminFound.isLocal ? io.sockets.sockets.get(adminFound.user.id)?.connected : true) &&
        adminFound.user.presenceState !== 'offline'
    );
    if (adminUser && isAdminConnected) {
      io.to(adminUser.id).emit('warningReplyReceived', replyPayload);
    } else if (regAdmin?.member) {
      const existingReplies = Array.isArray(regAdmin.member.pendingWarningReplies) ? regAdmin.member.pendingWarningReplies : [];
      regAdmin.member.pendingWarningReplies = [...existingReplies, replyPayload].slice(-20);
      deps.saveMembers();
    }
    socket.emit('systemAlert', 'تم إرسال ردك وتوضيحك للإدارة بنجاح ✔️');
  });

  // Private Messages (Broadcast-First)
  socket.on(
    'privateMessage',
    async (
      {
        toId,
        toUsername,
        text,
        mediaUrl,
        voiceNote,
        replyTo,
        selfDestructSeconds,
        clientTempId,
        shortcutsExpanded
      }: {
        toId: string;
        toUsername?: string;
        text?: string;
        mediaUrl?: string;
        voiceNote?: { audioUrl: string; duration: number };
        replyTo?: { id: string; username: string; text: string };
        selfDestructSeconds?: number;
        clientTempId?: string;
        shortcutsExpanded?: boolean;
      },
      ack?: (res: { ok: boolean; id?: string; clientTempId?: string; error?: string }) => void
    ) => {
      const reject = (errMsg: string) => {
        socket.emit('systemAlert', errMsg);
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: errMsg });
      };

      const sender = users.find((u) => u.id === socket.id);
      if (!sender) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'الجلسة غير متصلة حالياً.' });
        return;
      }

      if (clientTempId) {
        const dedupKey = `pm:${sender.username.toLowerCase()}:${clientTempId}`;
        const existing = recentClientTempIds.get(dedupKey);
        if (existing) {
          if (typeof ack === 'function') ack({ ok: true, id: existing.id, clientTempId });
          return;
        }
      }

      if (sender.isInWaitingRoom) {
        reject('⏳ أنت في غرفة الانتظار الذكية حالياً، لا يمكنك إرسال رسائل خاصة حتى توافق الإدارة.');
        return;
      }
      if (sender.isJailed) {
        reject('أنت مقيد في السجن الإداري ولا يمكنك إرسال رسائل خاصة.');
        return;
      }
      if (!deps.isSupremeHassan(sender) && sender.role !== 'admin' && sender.role !== 'super' && !deps.hasPermission(sender.role, 'canPrivateChat')) {
        reject('عفواً، صلاحية المحادثة الخاصة غير متاحة لرتبتك الحالية.');
        return;
      }

      const foundRecipient = findLiveUserOrCluster(toId, toUsername);
      const recipient = foundRecipient?.user;
      const clean = deps.sanitizeText(text).slice(0, 4000);

      const likesSettings = deps.getLikesSettings();
      if (!deps.isSupremeHassan(sender) && sender.role !== 'admin' && sender.role !== 'super') {
        if (clean && likesSettings.pmTextLikes > 0 && sender.likes < likesSettings.pmTextLikes) {
          reject(`عفواً، يتطلب إرسال الرسائل الخاصة ${likesSettings.pmTextLikes} لايك على الأقل. رصيدك الحالي: ${sender.likes} 👍`);
          return;
        }
        if ((mediaUrl || voiceNote) && likesSettings.pmMediaLikes > 0 && sender.likes < likesSettings.pmMediaLikes) {
          reject(`عفواً، يتطلب إرسال الوسائط في الخاص ${likesSettings.pmMediaLikes} لايك على الأقل. رصيدك الحالي: ${sender.likes} 👍`);
          return;
        }
      }

      if (!clean && !mediaUrl && !voiceNote) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'الرسالة فارغة.' });
        return;
      }

      const destUsername = recipient ? recipient.username : (toUsername ? deps.sanitizeText(toUsername).trim() : '');
      if (!destUsername) {
        if (typeof ack === 'function') ack({ ok: false, clientTempId, error: 'المستلم غير محدد.' });
        return;
      }

      const targetMemberInfo = deps.getRegisteredMember(destUsername)?.member;
      const isRecipientPmDisabled = recipient ? Boolean(recipient.isPmDisabled) : Boolean(targetMemberInfo?.isPmDisabled);
      const recipientPrivacy: string = recipient
        ? (recipient.pmPrivacyMode || (isRecipientPmDisabled ? 'none' : 'all'))
        : (targetMemberInfo?.pmPrivacyMode || (isRecipientPmDisabled ? 'none' : 'all'));
      if (!deps.isSupremeHassan(sender) && sender.role !== 'admin' && sender.role !== 'super') {
        if (recipientPrivacy === 'none' || isRecipientPmDisabled) {
          reject(`عفواً، قام [${destUsername}] بتعطيل استلام المحادثات الخاصة 🔒`);
          return;
        }
        if (recipientPrivacy === 'friends') {
          const recipientFriends = Array.isArray(targetMemberInfo?.friends) ? targetMemberInfo.friends.map((f: string) => f.toLowerCase()) : [];
          if (!recipientFriends.includes(sender.username.toLowerCase())) {
            reject(`🔒 [${destUsername}] يقبل الرسائل الخاصة من الأصدقاء فقط.`);
            return;
          }
        }
      }

      const expandedPmText = clean ? (shortcutsExpanded ? clean : deps.expandShortcuts(clean)) : '';
      const now = Date.now();
      const validSelfDestruct =
        typeof selfDestructSeconds === 'number' && Number.isFinite(selfDestructSeconds) && selfDestructSeconds > 0
          ? Math.min(86400, Math.max(1, Math.floor(selfDestructSeconds)))
          : undefined;

      let safePmMediaUrl: string | undefined;
      if (mediaUrl) {
        safePmMediaUrl = await deps.ensureMediaUrlNotBase64(mediaUrl);
        if (!safePmMediaUrl) {
          reject('فشل الرفع، حاول بعد قليل');
          return;
        }
      }
      let safePmVoiceNote: { audioUrl: string; duration: number } | undefined;
      if (voiceNote?.audioUrl) {
        const resolvedPmAudio = await deps.ensureMediaUrlNotBase64(voiceNote.audioUrl);
        if (!resolvedPmAudio) {
          reject('فشل الرفع، حاول بعد قليل');
          return;
        }
        safePmVoiceNote = {
          audioUrl: resolvedPmAudio,
          duration: Number.isFinite(Number(voiceNote.duration)) ? Math.min(600, Math.max(0, Number(voiceNote.duration))) : 0
        };
      }

      const safePmReplyTo = replyTo && typeof replyTo === 'object'
        ? {
            id: deps.sanitizeText(String(replyTo.id || '')).slice(0, 80),
            username: deps.sanitizeText(String(replyTo.username || '')).slice(0, 60),
            text: deps.sanitizeText(String(replyTo.text || '')).slice(0, 500)
          }
        : undefined;

      const destBanner = recipient?.nameBannerUrl || targetMemberInfo?.nameBannerUrl;
      const isRecipientBot = Boolean(recipient?.isBot || deps.isBotUsername(destUsername));

      const inferredPmMediaType: PrivateMessage['mediaType'] = safePmMediaUrl
        ? (/\.(mp4|webm|mov|m4v|3gp|mkv)(\?|#|$)/i.test(safePmMediaUrl) || /\/video\/upload\//i.test(safePmMediaUrl)
            ? 'video'
            : /\.(mp3|wav|ogg|m4a|aac|opus)(\?|#|$)/i.test(safePmMediaUrl)
            ? 'audio'
            : 'image')
        : safePmVoiceNote
        ? 'audio'
        : undefined;

      const pm: PrivateMessage = {
        id: `pm-${now}-${Math.random().toString(36).substring(2, 6)}`,
        ...(clientTempId ? { clientTempId } : {}),
        fromId: sender.id,
        fromUsername: sender.username,
        fromDisplayName: sender.displayName || sender.username,
        fromAvatar: sender.avatarUrl,
        fromNameBannerUrl: sender.nameBannerUrl,
        ...(sender.nameColor ? { fromNameColor: sender.nameColor } : {}),
        ...(sender.textColor ? { fromTextColor: sender.textColor } : {}),
        ...(sender.nameGradient ? { fromNameGradient: sender.nameGradient } : {}),
        toId: recipient ? recipient.id : `offline-${destUsername}`,
        toUsername: destUsername,
        toDisplayName: deps.resolveUserDisplayName(destUsername, recipient?.displayName || targetMemberInfo?.displayName),
        toNameBannerUrl: destBanner,
        text: expandedPmText,
        mediaUrl: safePmMediaUrl,
        ...(inferredPmMediaType ? { mediaType: inferredPmMediaType } : {}),
        voiceNote: safePmVoiceNote,
        replyTo: safePmReplyTo,
        time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
        timestamp: now,
        status: recipient || isRecipientBot ? 'delivered' : 'sent',
        selfDestructSeconds: validSelfDestruct,
        selfDestructAt: validSelfDestruct ? now + (validSelfDestruct * 1000) : undefined
      };

      if (clientTempId) {
        deps.registerClientTempId(`pm:${sender.username.toLowerCase()}:${clientTempId}`, pm.id);
      }

      const isEphemeralPm = deps.getMessageRetentionLimits().ephemeralPrivateMode !== false;
      const isRecipientSocketAlive = isFoundSocketAlive(foundRecipient);

      if (isEphemeralPm && !isRecipientBot && !isRecipientSocketAlive) {
        const offlineErr = `⚠️ [${destUsername}] غير متصل حالياً؛ في وضع الخاص اللحظي لا يتم حفظ رسائل للأوفلاين.`;
        if (typeof ack === 'function') {
          ack({ ok: false, error: offlineErr, clientTempId });
        } else {
          socket.emit('systemAlert', offlineErr);
        }
        return;
      }

      socket.emit('newPrivateMessage', pm);

      if (!isRecipientBot && isRecipientSocketAlive && recipient && recipient.id !== socket.id) {
        io.to(recipient.id).emit('newPrivateMessage', pm);
      }
      if (typeof ack === 'function') {
        ack({ ok: true, id: pm.id, clientTempId });
      }

      if (clean) {
        deps.checkAndLogMonitoredWords(clean, sender, { type: 'pm', targetName: destUsername });
      }

      const pairKey = deps.getPmPairKey(sender.username, destUsername);
      if (!privateChatHistory.has(pairKey)) {
        privateChatHistory.set(pairKey, []);
      }
      privateChatHistory.get(pairKey)!.push(pm);
      deps.prunePrivateChatHistory(pairKey);
      if (!isEphemeralPm) {
        deps.savePrivateChatHistory();
        void sharedClusterStore.publishClusterPrivateChatEvent({
          op: 'pmHistoryAdd',
          pairKey,
          message: pm as unknown as Record<string, unknown>
        });
      }

      if (isRecipientBot) {
        deps.onBotPrivateMessage(sender, destUsername, expandedPmText || clean || '', pm);
      } else if (!isRecipientSocketAlive) {
        const key = destUsername.toLowerCase();
        if (!offlinePrivateMessages.has(key)) {
          offlinePrivateMessages.set(key, []);
        }
        const queue = offlinePrivateMessages.get(key)!;
        queue.push(pm);
        deps.saveOfflinePrivateMessages();
        void sharedClusterStore.syncClusterOfflinePm(
          key,
          queue as unknown as Array<Record<string, unknown>>
        );
        deps.sendWebPushToUser(destUsername, {
          title: `رسالة خاصة من ${sender.displayName || sender.username}`,
          body: expandedPmText ? expandedPmText.slice(0, 100) : 'أرسل لك مرفقاً في الخاص',
          tag: `pm-${sender.username.toLowerCase()}`,
          data: { type: 'pm', fromUsername: sender.username }
        }).catch(() => {});
        if (!recipient) {
          socket.emit('systemAlert', `تم حفظ رسالتك في صندوق الوارد السحابي، وستصل لـ [${destUsername}] فور دخوله 📬`);
        }
      } else if (recipient && recipient.presenceState && recipient.presenceState !== 'online') {
        deps.sendWebPushToUser(destUsername, {
          title: `رسالة خاصة من ${sender.displayName || sender.username}`,
          body: expandedPmText ? expandedPmText.slice(0, 100) : 'أرسل لك مرفقاً في الخاص',
          tag: `pm-${sender.username.toLowerCase()}`,
          data: { type: 'pm', fromUsername: sender.username }
        }).catch(() => {});
      }

      if (validSelfDestruct) {
        const senderLower = sender.username.toLowerCase();
        const destLower = destUsername.toLowerCase();
        const pmPairKey = deps.getPmPairKey(sender.username, destUsername);
        const destructTimer = setTimeout(() => {
          const hist = privateChatHistory.get(pmPairKey);
          if (hist) {
            const idx = hist.findIndex((m) => m.id === pm.id);
            if (idx !== -1) {
              hist.splice(idx, 1);
              deps.savePrivateChatHistory();
            }
          }
          const offlineList = offlinePrivateMessages.get(destLower);
          if (Array.isArray(offlineList)) {
            const offIdx = offlineList.findIndex((m) => m.id === pm.id);
            if (offIdx !== -1) {
              offlineList.splice(offIdx, 1);
              if (offlineList.length === 0) {
                offlinePrivateMessages.delete(destLower);
              }
              deps.saveOfflinePrivateMessages();
              void sharedClusterStore.syncClusterOfflinePm(
                destLower,
                (offlinePrivateMessages.get(destLower) || []) as unknown as Array<Record<string, unknown>>
              );
            }
          }
          const expiredMediaUrls = [pm.mediaUrl, pm.voiceNote?.audioUrl].filter((u): u is string => Boolean(u));
          if (expiredMediaUrls.length > 0) {
            deps.scheduleOrphanMediaCleanup(expiredMediaUrls);
          }
          void sharedClusterStore.publishClusterPrivateChatEvent({
            op: 'pmHistoryDelete',
            pairKey: pmPairKey,
            messageId: pm.id
          });
          const targetsById = new Map<string, ConnectedUser>();
          for (const u of findAllClusterUsersByUsername(senderLower)) targetsById.set(u.id, u);
          for (const u of findAllClusterUsersByUsername(destLower)) targetsById.set(u.id, u);
          targetsById.forEach((u) => {
            io.to(u.id).emit('privateMessageDeleted', { messageId: pm.id });
          });
        }, validSelfDestruct * 1000);
        destructTimer.unref?.();
      }
    }
  );

  // Mark Private Messages as Read
  socket.on('markPrivateMessagesRead', ({ partnerUsername, partnerId }: { partnerUsername: string; partnerId?: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    if (user.hideTypingAndRead) return;

    const partnerLower = (partnerUsername || '').trim().toLowerCase();
    const partnerSockets = partnerLower ? findAllClusterUsersByUsername(partnerLower) : [];
    if (partnerId && !partnerSockets.some((p) => p.id === partnerId)) {
      const byIdFound = findLiveUserOrCluster(partnerId);
      if (byIdFound) partnerSockets.push(byIdFound.user);
    }

    const now = Date.now();
    partnerSockets.forEach((p) => {
      io.to(p.id).emit('privateMessagesRead', {
        byUsername: user.username,
        partnerUsername: p.username,
        readAt: now
      });
    });

    socket.emit('privateMessagesRead', {
      byUsername: user.username,
      partnerUsername: partnerUsername || '',
      readAt: now
    });

    if (partnerUsername) {
      const pairKey = deps.getPmPairKey(user.username, partnerUsername);
      const list = privateChatHistory.get(pairKey);
      if (list) {
        let changed = false;
        list.forEach((m) => {
          if (m.toUsername.toLowerCase() === user.username.toLowerCase() && m.status !== 'read') {
            m.status = 'read';
            m.readAt = now;
            changed = true;
          }
        });
        if (changed) {
          deps.savePrivateChatHistory();
          void sharedClusterStore.publishClusterPrivateChatEvent({
            op: 'pmHistoryRead',
            pairKey,
            readerUsername: user.username
          });
        }
      }
    }
  });

  // Get Persistent Private Chat History (latest window + accurate pagination flag)
  socket.on('getPrivateChatHistory', ({ partnerUsername }: { partnerUsername: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !partnerUsername) return;
    if (deps.getMessageRetentionLimits().ephemeralPrivateMode !== false) {
      socket.emit('privateChatHistory', {
        partnerUsername,
        messages: [],
        hasMore: false
      });
      return;
    }
    const now = Date.now();
    const viewerLower = user.username.toLowerCase();
    const pairKey = deps.getPmPairKey(user.username, partnerUsername);
    const history = (privateChatHistory.get(pairKey) || [])
      .filter((m) => (!m.selfDestructAt || m.selfDestructAt > now) && !(m.hiddenForUsers || []).includes(viewerLower))
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const pmLimit = Math.max(1, deps.getMessageRetentionLimits().privateMaxMessages || 100);
    const initialSliceSize = Math.min(pmLimit, 35);
    socket.emit('privateChatHistory', {
      partnerUsername,
      messages: history.slice(-initialSliceSize),
      hasMore: history.length > initialSliceSize
    });
  });

  // Cursor-based PM pagination
  socket.on('getPrivateChatPage', ({ partnerUsername, beforeTimestamp, limit }: { partnerUsername: string; beforeTimestamp?: number; limit?: number }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !partnerUsername) return;
    if (deps.getMessageRetentionLimits().ephemeralPrivateMode !== false) {
      socket.emit('privateChatPageResult', { partnerUsername, messages: [], hasMore: false });
      return;
    }
    const pairKey = deps.getPmPairKey(user.username, partnerUsername);
    const page = dataManager.queryPrivateChatPageFromMap(privateChatHistory.get(pairKey) || [], {
      beforeTimestamp,
      limit: limit || 30,
      viewerUsername: user.username
    });
    socket.emit('privateChatPageResult', { partnerUsername, ...page });
  });

  // Persistent User Social Lists Synchronization
  socket.on('updateIgnoredUsers', ({ ignoredUsers }: { ignoredUsers: string[] }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (reg && Array.isArray(ignoredUsers)) {
      const cleaned = Array.from(new Set(ignoredUsers.filter((s): s is string => typeof s === 'string').map((s) => deps.sanitizeText(s).slice(0, 64)).filter(Boolean)));
      reg.ignoredUsers = cleaned.slice(0, 500);
      deps.saveMembers();
      const lowerSelf = user.username.toLowerCase();
      for (const u of users) {
        if (u.id !== socket.id && u.username.toLowerCase() === lowerSelf) {
          io.to(u.id).emit('userMemberDataSync', { ignoredUsers: reg.ignoredUsers });
        }
      }
    }
  });

  socket.on('updateStarredMessages', ({ starredMessages }: { starredMessages: Array<{ id?: unknown; username?: unknown; displayName?: unknown; text?: unknown; time?: unknown }> }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (reg && Array.isArray(starredMessages)) {
      reg.starredMessages = starredMessages
        .filter((m) => m && typeof m === 'object')
        .slice(0, 100)
        .map((m) => ({
          id: deps.sanitizeText(String(m.id || '')).slice(0, 80),
          username: deps.sanitizeText(String(m.username || '')).slice(0, 64),
          ...(typeof m.displayName === 'string' && m.displayName.trim()
            ? { displayName: deps.sanitizeText(m.displayName).slice(0, 64) }
            : {}),
          text: deps.sanitizeText(String(m.text || '')).slice(0, 500),
          time: deps.sanitizeText(String(m.time || '')).slice(0, 40)
        }))
        .filter((m) => Boolean(m.id && m.username));
      deps.saveMembers();
      const lowerSelf = user.username.toLowerCase();
      for (const u of users) {
        if (u.id !== socket.id && u.username.toLowerCase() === lowerSelf) {
          io.to(u.id).emit('userMemberDataSync', { starredMessages: reg.starredMessages });
        }
      }
    }
  });

  socket.on('updateFriendsList', ({ friends }: { friends: string[] }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (reg && Array.isArray(friends)) {
      const cleaned = Array.from(new Set(friends.filter((s): s is string => typeof s === 'string').map((s) => deps.sanitizeText(s).slice(0, 64)).filter(Boolean)));
      reg.friends = cleaned.slice(0, 500);
      deps.saveMembers();
      const lowerSelf = user.username.toLowerCase();
      for (const u of users) {
        if (u.id !== socket.id && u.username.toLowerCase() === lowerSelf) {
          io.to(u.id).emit('userMemberDataSync', { friends: reg.friends });
        }
      }
    }
  });

  // Like User Profile
  socket.on('likeUserProfile', ({ targetUsername }: { targetUsername: string }) => {
    const sender = users.find((u) => u.id === socket.id);
    if (!sender) return;

    const cleanTarget = (targetUsername || '').trim();
    if (!cleanTarget || sender.username.toLowerCase() === cleanTarget.toLowerCase()) {
      socket.emit('systemAlert', 'لا يمكنك إعطاء لايك لملفك الشخصي 🙂');
      return;
    }

    const targetEntry = findLiveUserOrCluster(undefined, cleanTarget);
    const target = targetEntry?.user;
    if (!target || target.presenceState === 'offline') {
      socket.emit('systemAlert', 'المستخدم غير متواجد حالياً.');
      return;
    }

    const cooldownKey = `${sender.username.toLowerCase()}::${target.username.toLowerCase()}`;
    const now = Date.now();
    const lastLikeTime = userLikeCooldownMap.get(cooldownKey) || 0;
    const cooldownSeconds = Math.max(5, Math.floor(Number(deps.getServerSecurity().likeCooldownSeconds ?? 60)));
    const cooldownDuration = cooldownSeconds * 1000;

    if (now - lastLikeTime < cooldownDuration) {
      const remainingSec = Math.ceil((cooldownDuration - (now - lastLikeTime)) / 1000);
      socket.emit('systemAlert', `⏳ يمكنك إعطاء لايك لهذا العضو مرة واحدة كل ${cooldownSeconds} ثانية (متبقي ${remainingSec} ثانية).`);
      return;
    }

    const targetLower = target.username.toLowerCase();
    userLikeCooldownMap.set(cooldownKey, now);
    const nextLikes = (target.likes || 0) + 1;
    target.likes = nextLikes;
    for (const u of users) {
      if (u.username.toLowerCase() === targetLower) {
        u.likes = nextLikes;
      }
    }

    const regTargetLikes = deps.getRegisteredMember(target.username)?.member;
    if (regTargetLikes) {
      regTargetLikes.likes = nextLikes;
      deps.saveMembers();
    }
    if (sender.role !== 'guest') {
      deps.incrementUserQuestProgress(sender.username, 'likes', 1);
    }

    void sharedClusterStore.publishClusterPrivateChatEvent({
      op: 'userLikes',
      username: target.username,
      likes: nextLikes,
      cooldownKey,
      cooldownTs: now
    });

    io.emit('userLikesUpdated', {
      username: target.username,
      likes: nextLikes
    });

    socket.emit('systemAlert', `أهديت إعجاباً ❤️ لـ [${target.username}]. رصيده الآن: ${nextLikes} لايك 👍`);

    const likePayload = {
      fromUsername: sender.username,
      fromAvatar: sender.avatarUrl || '',
      flag: sender.flag,
      likes: nextLikes,
      timestamp: Date.now()
    };
    const recipientSockets = findAllClusterUsersByUsername(targetLower);
    if (recipientSockets.length === 0 && target.id) {
      io.to(target.id).emit('receivedProfileLike', likePayload);
    } else {
      const emittedIds = new Set<string>();
      for (const r of recipientSockets) {
        if (r.id && !emittedIds.has(r.id)) {
          emittedIds.add(r.id);
          io.to(r.id).emit('receivedProfileLike', likePayload);
        }
      }
    }

    deps.logMonitorEvent('likes', `أهدى [${sender.username}] لايك للملف الشخصي لـ [${target.username}] (المجموع: ${target.likes})`, sender.username, target.username);
  });

  // Private 1-on-1 Call Signaling
  const resolveLiveCallTargetEntry = (toId?: string, toUsername?: string) => findLiveUserOrCluster(toId, toUsername);
  const resolveLiveCallTarget = (toId?: string, toUsername?: string) =>
    resolveLiveCallTargetEntry(toId, toUsername)?.user;

  const persistAndEmitCallLog = (
    senderUser: { id: string; username: string; avatarUrl?: string },
    partnerUser: { id: string; username: string },
    text: string,
    callId?: string
  ) => {
    const pairKey = deps.getPmPairKey(senderUser.username, partnerUser.username);
    const now = Date.now();
    if (callId) {
      if (loggedCallIds.has(callId)) return;
      loggedCallIds.add(callId);
      void sharedClusterStore.publishClusterCallLogged(callId);
      if (loggedCallIds.size > 2000) {
        const oldestCallId = loggedCallIds.values().next().value;
        if (oldestCallId !== undefined) loggedCallIds.delete(oldestCallId);
      }
    }

    const notice: PrivateMessage = {
      id: `call-log-${now}-${Math.random().toString(36).substring(2, 6)}`,
      fromId: senderUser.id,
      fromUsername: senderUser.username,
      fromAvatar: senderUser.avatarUrl,
      toId: partnerUser.id,
      toUsername: partnerUser.username,
      text,
      isCallNotification: true,
      time: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
      timestamp: now
    };
    if (!privateChatHistory.has(pairKey)) {
      privateChatHistory.set(pairKey, []);
    }
    privateChatHistory.get(pairKey)!.push(notice);
    deps.prunePrivateChatHistory(pairKey);
    if (deps.getMessageRetentionLimits().ephemeralPrivateMode === false) {
      deps.savePrivateChatHistory();
    }

    if (senderUser.id) io.to(senderUser.id).emit('newPrivateMessage', notice);
    if (partnerUser.id && partnerUser.id !== senderUser.id) {
      io.to(partnerUser.id).emit('newPrivateMessage', notice);
    }
  };

  socket.on(
    'pmCallOffer',
    async ({ toId, toUsername, callType }: { toId?: string; toUsername?: string; callType: 'audio' | 'video' }) => {
      const caller = users.find((u) => u.id === socket.id);
      const calleeEntry = resolveLiveCallTargetEntry(toId, toUsername);
      const callee = calleeEntry?.user;

      if (!caller) {
        socket.emit('pmCallEnded', { fromId: socket.id, reason: 'الجلسة غير متصلة حالياً.' });
        return;
      }
      if (caller.isInWaitingRoom) {
        socket.emit('systemAlert', '⏳ أنت في غرفة الانتظار الذكية حالياً ولا يمكنك إجراء مكالمات.');
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }
      if (caller.isJailed) {
        socket.emit('systemAlert', 'أنت مقيد في السجن الإداري ولا يمكنك إجراء مكالمات خاصة.');
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }
      const callerLevel = deps.getRoleLevel(caller.role);
      const likesSettings = deps.getLikesSettings();
      if (!deps.isSupremeHassan(caller) && callerLevel < deps.getRoleLevel('admin')) {
        if (!deps.hasPermission(caller.role, 'canPrivateCall')) {
          socket.emit('systemAlert', 'عفواً، صلاحية المكالمات الخاصة غير متاحة لرتبتك الحالية.');
          socket.emit('pmCallEnded', { fromId: socket.id });
          return;
        }
        if (callerLevel < 75 && likesSettings.callLikes > 0 && caller.likes < likesSettings.callLikes) {
          socket.emit('systemAlert', `عفواً، تتطلب ميزة الاتصال الخاص ${likesSettings.callLikes} لايك على الأقل. رصيدك الحالي: ${caller.likes} 👍`);
          socket.emit('pmCallEnded', { fromId: socket.id });
          return;
        }
      }

      const regLookup = !callee && toUsername ? deps.getRegisteredMember(toUsername) : null;
      const targetUsernameResolved = callee?.username || regLookup?.key || '';
      if (!targetUsernameResolved) {
        socket.emit('systemAlert', 'المستخدم غير متصل حالياً للاتصال به.');
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }
      if ((callee && callee.id === caller.id) || targetUsernameResolved.toLowerCase() === caller.username.toLowerCase()) {
        socket.emit('systemAlert', 'لا يمكنك إجراء مكالمة مع نفسك.');
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }
      if ((callee && callee.isBot) || deps.isBotUsername(targetUsernameResolved)) {
        socket.emit('systemAlert', 'لا يمكن إجراء مكالمة صوتية أو مرئية مع البوت.');
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }

      const isCalleeLiveSocket = isFoundSocketAlive(calleeEntry);
      const canWakeViaPush = (!callee || callee.presenceState !== 'offline') && deps.hasUserPushSubscription(targetUsernameResolved);
      if (!isCalleeLiveSocket && !canWakeViaPush) {
        socket.emit('systemAlert', `المستخدم [${callee?.displayName || targetUsernameResolved}] غير متاح للاتصال حالياً.`);
        socket.emit('pmCallEnded', { fromId: socket.id });
        return;
      }

      const calleeReg = regLookup?.member || deps.getRegisteredMember(targetUsernameResolved)?.member;
      const calleeDisplayName = callee?.displayName || calleeReg?.displayName || targetUsernameResolved;
      if (!deps.isSupremeHassan(caller) && callerLevel < 75) {
        const calleeIgnored = Array.isArray(calleeReg?.ignoredUsers)
          ? calleeReg.ignoredUsers.map((n: string) => String(n).toLowerCase())
          : [];
        if (calleeIgnored.includes(caller.username.toLowerCase())) {
          socket.emit('systemAlert', `لا يمكن الاتصال بـ [${calleeDisplayName}] حالياً.`);
          socket.emit('pmCallEnded', { fromId: socket.id });
          return;
        }
        const isCalleePmDisabled = Boolean(callee?.isPmDisabled || calleeReg?.isPmDisabled);
        const calleePrivacy: string = callee?.pmPrivacyMode || calleeReg?.pmPrivacyMode || (isCalleePmDisabled ? 'none' : 'all');
        if (calleePrivacy === 'none' || isCalleePmDisabled) {
          socket.emit('systemAlert', `عفواً، قام [${calleeDisplayName}] بتعطيل استلام المحادثات والمكالمات الخاصة 🔒`);
          socket.emit('pmCallEnded', { fromId: socket.id });
          return;
        }
        if (calleePrivacy === 'friends') {
          const calleeFriends = Array.isArray(calleeReg?.friends) ? calleeReg.friends.map((f: string) => String(f).toLowerCase()) : [];
          if (!calleeFriends.includes(caller.username.toLowerCase())) {
            socket.emit('systemAlert', `🔒 [${calleeDisplayName}] يقبل المحادثات والمكالمات من الأصدقاء فقط.`);
            socket.emit('pmCallEnded', { fromId: socket.id });
            return;
          }
        }
      }

      const callerExistingCall = deps.getActiveCallForUserOrSocket(caller.id, caller.username);
      if (callerExistingCall) {
        const otherSockId =
          callerExistingCall.callerUsername.toLowerCase() === caller.username.toLowerCase()
            ? callerExistingCall.calleeSocketId
            : callerExistingCall.callerSocketId;
        const otherUsername =
          callerExistingCall.callerUsername.toLowerCase() === caller.username.toLowerCase()
            ? callerExistingCall.calleeUsername
            : callerExistingCall.callerUsername;
        const otherEntry = resolveLiveCallTargetEntry(otherSockId, otherUsername);
        const callAgeMs = Date.now() - callerExistingCall.createdAt;
        if (isFoundSocketAlive(otherEntry) && (callerExistingCall.accepted || callAgeMs < 45_000)) {
          socket.emit('systemAlert', 'لديك مكالمة جارية أو قيد الرنين حالياً، قم بإنهائها أولاً 📞');
          socket.emit('pmCallEnded', { fromId: socket.id, reason: 'لديك مكالمة نشطة حالياً' });
          return;
        }
        deps.clearPrivateCallSession(callerExistingCall.callId);
      }

      const calleeExistingCall = deps.getActiveCallForUserOrSocket(callee?.id, targetUsernameResolved);
      if (calleeExistingCall) {
        const otherSockId =
          calleeExistingCall.callerUsername.toLowerCase() === targetUsernameResolved.toLowerCase()
            ? calleeExistingCall.calleeSocketId
            : calleeExistingCall.callerSocketId;
        const otherUsername =
          calleeExistingCall.callerUsername.toLowerCase() === targetUsernameResolved.toLowerCase()
            ? calleeExistingCall.calleeUsername
            : calleeExistingCall.callerUsername;
        const otherEntry = resolveLiveCallTargetEntry(otherSockId, otherUsername);
        if (isFoundSocketAlive(otherEntry)) {
          socket.emit('systemAlert', `📞 [${calleeDisplayName}] مشغول حالياً بمكالمة أخرى.`);
          socket.emit('pmCallEnded', { fromId: callee?.id || socket.id, reason: 'الطرف الآخر مشغول بمكالمة أخرى' });
          return;
        }
        deps.clearPrivateCallSession(calleeExistingCall.callId);
      }

      if (caller.micSlot !== null || caller.isVoice) {
        deps.releaseUserMic(caller, caller.room);
      }
      deps.clearVoiceFallbackForUser(caller.id);
      deps.cleanupUserLiveState(caller.id, undefined, caller.username);

      const normalizedCallType: 'audio' | 'video' = callType === 'video' ? 'video' : 'audio';
      const callId = `call-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const calleeSocketInitialId = callee?.id || '';
      const callSession: ActivePrivateCallRecord = {
        callId,
        callerSocketId: caller.id,
        callerUsername: caller.username,
        calleeSocketId: calleeSocketInitialId,
        calleeUsername: targetUsernameResolved,
        callType: normalizedCallType,
        accepted: false,
        createdAt: Date.now()
      };

      callSession.ringTimer = setTimeout(() => {
        const active = activePrivateCalls.get(callId);
        if (!active || active.accepted) return;
        deps.clearPrivateCallSession(callId);
        const callerLive = resolveLiveCallTarget(active.callerSocketId, active.callerUsername);
        const calleeLive = resolveLiveCallTarget(active.calleeSocketId, active.calleeUsername);
        io.to(callerLive?.id || active.callerSocketId).emit('pmCallEnded', {
          callId,
          fromId: calleeLive?.id || active.calleeSocketId || caller.id,
          fromUsername: active.calleeUsername,
          reason: 'لم يرد الطرف الآخر على المكالمة'
        });
        if (calleeLive?.id || active.calleeSocketId) {
          io.to(calleeLive?.id || active.calleeSocketId).emit('pmCallEnded', {
            callId,
            fromId: callerLive?.id || active.callerSocketId,
            fromUsername: active.callerUsername,
            reason: 'انتهت مدة الرنين'
          });
        }
        const callerRecord = callerLive || { id: active.callerSocketId, username: active.callerUsername, avatarUrl: caller.avatarUrl };
        const calleeRecord = calleeLive || { id: active.calleeSocketId || '', username: active.calleeUsername };
        const callKindLabel = active.callType === 'video' ? 'فيديو' : 'صوتية';
        persistAndEmitCallLog(callerRecord, calleeRecord, `📵 مكالمة ${callKindLabel} فائتة (لم يُرد عليها)`, callId);
      }, 45_000);
      if (typeof callSession.ringTimer.unref === 'function') callSession.ringTimer.unref();

      activePrivateCalls.set(callId, callSession);
      const syncCallPromise = sharedClusterStore.syncClusterPrivateCall({
        callId: callSession.callId,
        callerSocketId: callSession.callerSocketId,
        callerUsername: callSession.callerUsername,
        calleeSocketId: callSession.calleeSocketId,
        calleeUsername: callSession.calleeUsername,
        callType: callSession.callType,
        accepted: callSession.accepted,
        createdAt: callSession.createdAt
      });
      if (calleeEntry && !calleeEntry.isLocal) {
        await syncCallPromise;
      } else {
        void syncCallPromise;
      }

      socket.emit('pmCallInitiated', {
        callId,
        toId: calleeSocketInitialId,
        toUsername: targetUsernameResolved
      });

      if (isCalleeLiveSocket && callee) {
        io.to(callee.id).emit('pmIncomingCall', {
          callId,
          fromUser: {
            id: caller.id,
            username: caller.username,
            displayName: caller.displayName || caller.username,
            avatarUrl: caller.avatarUrl,
            flag: caller.flag
          },
          callType: normalizedCallType
        });
      }

      deps.sendWebPushToUser(targetUsernameResolved, {
        title: `📞 مكالمة ${normalizedCallType === 'video' ? 'فيديو' : 'صوتية'} من ${caller.displayName || caller.username}`,
        body: 'اضغط للرد على المكالمة الآن',
        tag: `call-${caller.username.toLowerCase()}`,
        data: { type: 'call', fromUsername: caller.username, callId, callType: normalizedCallType }
      })
        .then((delivered) => {
          const activeNow = activePrivateCalls.get(callId);
          if (!activeNow || activeNow.accepted) return;
          const liveEntryNow = resolveLiveCallTargetEntry(activeNow.calleeSocketId, activeNow.calleeUsername);
          const isConnectedNow = isFoundSocketAlive(liveEntryNow);
          if (!isConnectedNow && delivered === 0) {
            deps.clearPrivateCallSession(callId);
            const callerNow = resolveLiveCallTarget(activeNow.callerSocketId, activeNow.callerUsername);
            if (callerNow?.id) {
              io.to(callerNow.id).emit('systemAlert', `المستخدم [${calleeDisplayName}] غير متاح للاتصال حالياً.`);
              io.to(callerNow.id).emit('pmCallEnded', {
                callId,
                fromId: liveEntryNow?.user.id || callerNow.id,
                fromUsername: activeNow.calleeUsername,
                reason: 'المستخدم غير متاح للاتصال حالياً'
              });
            }
          }
        })
        .catch(() => {});
    }
  );

  socket.on(
    'pmCallAnswer',
    async ({ callId, toId, toUsername, accepted }: { callId: string; toId?: string; toUsername?: string; accepted: boolean }) => {
      const responder = users.find((u) => u.id === socket.id);
      if (!responder) {
        socket.emit('pmCallEnded', { callId, fromId: socket.id, reason: 'الجلسة غير متصلة حالياً.' });
        return;
      }
      let existingCall = callId
        ? activePrivateCalls.get(callId)
        : deps.getActiveCallForUserOrSocket(socket.id, responder.username);
      if (!existingCall && callId && sharedClusterStore.getStatus().redisConnected) {
        const recovered = await sharedClusterStore.getClusterPrivateCall(callId);
        if (recovered) {
          existingCall = {
            callId: recovered.callId,
            callerSocketId: recovered.callerSocketId,
            callerUsername: recovered.callerUsername,
            calleeSocketId: recovered.calleeSocketId,
            calleeUsername: recovered.calleeUsername,
            callType: recovered.callType,
            accepted: Boolean(recovered.accepted),
            createdAt: recovered.createdAt,
            acceptedAt: recovered.acceptedAt
          };
          activePrivateCalls.set(callId, existingCall);
        }
      }
      if (!existingCall) {
        socket.emit('pmCallEnded', {
          callId,
          fromId: toId || socket.id,
          fromUsername: toUsername,
          reason: 'انتهت المكالمة أو ألغاها المتصل قبل الرد'
        });
        return;
      }
      if (existingCall.calleeUsername.toLowerCase() !== responder.username.toLowerCase()) {
        return;
      }

      const targetEntry = resolveLiveCallTargetEntry(toId || existingCall.callerSocketId, toUsername || existingCall.callerUsername);
      const target = targetEntry?.user;

      if (!target || !isFoundSocketAlive(targetEntry)) {
        deps.clearPrivateCallSession(existingCall.callId);
        socket.emit('pmCallEnded', {
          callId: existingCall.callId,
          fromId: toId || socket.id,
          fromUsername: toUsername || existingCall.callerUsername,
          reason: 'أنهى المتصل المكالمة أو انقطع اتصاله قبل الرد'
        });
        return;
      }

      if (accepted) {
        if (responder.micSlot !== null || responder.isVoice) {
          deps.releaseUserMic(responder, responder.room);
        }
        deps.clearVoiceFallbackForUser(responder.id);
        deps.cleanupUserLiveState(responder.id, undefined, responder.username);

        const targetLocal = users.find(
          (u) => u.id === target.id || u.username.toLowerCase() === target.username.toLowerCase()
        );
        if (targetLocal) {
          if (targetLocal.micSlot !== null || targetLocal.isVoice) {
            deps.releaseUserMic(targetLocal, targetLocal.room);
          }
          deps.clearVoiceFallbackForUser(targetLocal.id);
          deps.cleanupUserLiveState(targetLocal.id, undefined, targetLocal.username);
        }

        existingCall.accepted = true;
        existingCall.acceptedAt = Date.now();
        existingCall.calleeSocketId = socket.id;
        existingCall.callerSocketId = target.id;
        if (existingCall.ringTimer) {
          clearTimeout(existingCall.ringTimer);
          existingCall.ringTimer = undefined;
        }
        if (existingCall.disconnectTimer) {
          clearTimeout(existingCall.disconnectTimer);
          existingCall.disconnectTimer = undefined;
        }
        const acceptSyncPromise = sharedClusterStore.syncClusterPrivateCall({
          callId: existingCall.callId,
          callerSocketId: existingCall.callerSocketId,
          callerUsername: existingCall.callerUsername,
          calleeSocketId: existingCall.calleeSocketId,
          calleeUsername: existingCall.calleeUsername,
          callType: existingCall.callType,
          accepted: existingCall.accepted,
          createdAt: existingCall.createdAt,
          acceptedAt: existingCall.acceptedAt
        });
        if (!targetEntry?.isLocal) {
          await acceptSyncPromise;
        } else {
          void acceptSyncPromise;
        }
        io.to(target.id).emit('pmCallAccepted', {
          callId: existingCall.callId,
          responderId: socket.id,
          responderUsername: responder.username
        });
      } else {
        deps.clearPrivateCallSession(existingCall.callId);
        io.to(target.id).emit('pmCallRejected', {
          callId: existingCall.callId,
          reason: `${responder.displayName || responder.username} رفض المكالمة.`
        });
        persistAndEmitCallLog(target, responder, '📵 مكالمة مرفوضة / لم يُرد عليها', existingCall.callId);
      }
    }
  );

  socket.on(
    'pmCallSignal',
    ({ data }: { toId?: string; toUsername?: string; data: Record<string, unknown> }) => {
      const sender = users.find((u) => u.id === socket.id);
      if (!sender || !data) return;

      const senderLower = sender.username.toLowerCase();
      const activeCall = data?.callId
        ? activePrivateCalls.get(String(data.callId))
        : deps.getActiveCallForUserOrSocket(socket.id, sender.username);
      if (!activeCall) return;

      const isCaller =
        activeCall.callerUsername.toLowerCase() === senderLower || activeCall.callerSocketId === socket.id;
      const isCallee =
        activeCall.calleeUsername.toLowerCase() === senderLower || activeCall.calleeSocketId === socket.id;
      if (!isCaller && !isCallee) return;

      const peerSocketId = isCaller ? activeCall.calleeSocketId : activeCall.callerSocketId;
      const peerUsername = isCaller ? activeCall.calleeUsername : activeCall.callerUsername;
      const target = resolveLiveCallTarget(peerSocketId, peerUsername);
      if (!target) return;

      io.to(target.id).emit('pmCallSignal', {
        fromId: socket.id,
        fromUsername: sender.username,
        data
      });
    }
  );

  socket.on(
    'pmCallAudioChunk',
    ({ callId, sampleRate, pcmBase64 }: { callId?: string; sampleRate?: number; pcmBase64: string }) => {
      const sender = users.find((u) => u.id === socket.id);
      if (!sender || typeof pcmBase64 !== 'string' || pcmBase64.length === 0 || pcmBase64.length > 48_000) return;

      const senderLower = sender.username.toLowerCase();
      const activeCall = callId
        ? activePrivateCalls.get(String(callId))
        : deps.getActiveCallForUserOrSocket(socket.id, sender.username);
      if (!activeCall || !activeCall.accepted) return;

      const isCaller =
        activeCall.callerUsername.toLowerCase() === senderLower || activeCall.callerSocketId === socket.id;
      const isCallee =
        activeCall.calleeUsername.toLowerCase() === senderLower || activeCall.calleeSocketId === socket.id;
      if (!isCaller && !isCallee) return;

      const peerSocketId = isCaller ? activeCall.calleeSocketId : activeCall.callerSocketId;
      const peerUsername = isCaller ? activeCall.calleeUsername : activeCall.callerUsername;
      const target = resolveLiveCallTarget(peerSocketId, peerUsername);
      if (!target) return;

      io.to(target.id).emit('pmCallAudioChunk', {
        callId: activeCall.callId,
        fromId: socket.id,
        fromUsername: sender.username,
        sampleRate: typeof sampleRate === 'number' && Number.isFinite(sampleRate) ? Math.min(48000, Math.max(8000, Math.round(sampleRate))) : 16000,
        pcmBase64
      });
    }
  );

  socket.on(
    'pmCallEnd',
    ({ callId, callType }: { callId?: string; toId?: string; toUsername?: string; duration?: number; callType?: 'audio' | 'video' }) => {
      const sender = users.find((u) => u.id === socket.id);
      const foundCall =
        (callId ? activePrivateCalls.get(callId) : undefined) ||
        deps.getActiveCallForUserOrSocket(socket.id, sender?.username);

      if (!foundCall) {
        socket.emit('pmCallEnded', {
          callId,
          fromId: socket.id,
          fromUsername: sender?.username
        });
        return;
      }

      const senderLower = sender?.username?.toLowerCase();
      const isSenderCaller = Boolean(
        (senderLower && foundCall.callerUsername.toLowerCase() === senderLower) ||
          foundCall.callerSocketId === socket.id
      );
      const isSenderCallee = Boolean(
        (senderLower && foundCall.calleeUsername.toLowerCase() === senderLower) ||
          foundCall.calleeSocketId === socket.id
      );
      if (!isSenderCaller && !isSenderCallee) {
        return;
      }

      const activeCall = deps.clearPrivateCallSession(foundCall.callId) || foundCall;
      const peerSocketFallback = isSenderCaller ? activeCall.calleeSocketId : activeCall.callerSocketId;
      const peerUsernameFallback = isSenderCaller ? activeCall.calleeUsername : activeCall.callerUsername;

      const recipient = resolveLiveCallTarget(peerSocketFallback, peerUsernameFallback);
      const destId = recipient?.id || peerSocketFallback;

      if (destId && destId !== socket.id) {
        io.to(destId).emit('pmCallEnded', {
          callId: activeCall.callId,
          fromId: socket.id,
          fromUsername: sender?.username || (isSenderCaller ? activeCall.callerUsername : activeCall.calleeUsername)
        });
      }
      socket.emit('pmCallEnded', {
        callId: activeCall.callId,
        fromId: socket.id,
        fromUsername: sender?.username
      });

      const senderRecord = sender || {
        id: socket.id,
        username: isSenderCaller ? activeCall.callerUsername : activeCall.calleeUsername
      };
      const recipientRecord = recipient || {
        id: peerSocketFallback || '',
        username: peerUsernameFallback
      };
      const effectiveType = callType || activeCall.callType || 'audio';
      const callKindLabel = effectiveType === 'video' ? 'فيديو' : 'صوتية';
      const authoritativeDuration =
        activeCall.accepted && activeCall.acceptedAt
          ? Math.max(0, Math.round((Date.now() - activeCall.acceptedAt) / 1000))
          : 0;
      const msgText =
        activeCall.accepted
          ? `📞 انتهت مكالمة ${callKindLabel} خاصة (${Math.floor(authoritativeDuration / 60)}:${(authoritativeDuration % 60).toString().padStart(2, '0')})`
          : `📵 مكالمة ${callKindLabel} فائتة (لم يُرد عليها)`;
      persistAndEmitCallLog(senderRecord, recipientRecord, msgText, activeCall.callId);
    }
  );
}
