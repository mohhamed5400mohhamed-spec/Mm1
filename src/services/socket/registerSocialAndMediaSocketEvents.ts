import type { Socket } from 'socket.io-client';
import { sounds } from '../../utils/soundEffects';
import { saveDeltaCachePatch } from '../../utils/clientDeltaCache';
import { stopSilentAudioKeepAlive, stopHeartbeatWorker } from '../../utils/connectionKeepAlive';
import { mediaSessionManager } from '../../utils/mediaSessionManager';
import { APP_LOCAL_KEYS, writeMigratedStorage } from '../../utils/storageKeys';
import type { RegisterChatSocketEventsParams } from '../registerChatSocketEvents';
import type { IncomingCallData, ActiveCallState, QueuedCallSignal } from '../../components/PrivateCallOverlay';
import type {
  User,
  ProfileVisitorRecord,
  RoomLiveBroadcastState,
  WallPost,
  MonitorEvent
} from '../../types/chat';

export interface SocialAndMediaSocketBridgeContext {
  socket: Socket;
  params: RegisterChatSocketEventsParams;
  cleanupClientLiveSession: (clearRoomBroadcast?: boolean) => void;
}

export function registerSocialAndMediaSocketEvents(ctx: SocialAndMediaSocketBridgeContext): () => void {
  const { socket: s, params, cleanupClientLiveSession } = ctx;
  let quizBannerFinishTimer: number | null = null;
  const {
    depsRef,
    isForcedLoggedOutRef,
    currentUserRef,
    messageRetentionLimitsRef,
    activeDrawerRef,
    lastSeenWallTimeRef,
    clientWallVersionRef,
    roomEntryTimestampRef,
    audioManagerRef,
    liveAudioManagerRef,
    liveMediaStreamRef,
    callOverlaySignalReadyRef,
    activeCallRef,
    incomingCallRef,
    earlyCallSignalsRef,
    entranceEffectEnabledRef,
    vipEntranceTimerRef,
    setLoginError,
    setRosterUsers,
    setAllConnectedUsers,
    setAllRegisteredMembers,
    setWallPosts,
    setUnreadWallCount,
    setPinnedTopic,
    setMonitorLogs,
    setProfileVisitorsList,
    setCurrentUser,
    setPinnedChatMessage,
    setPinnedMessagesMulti,
    setTypingUsers,
    setMessages,
    setLiveMediaStream: _setLiveMediaStream,
    setActiveRoomLiveBroadcast,
    setLiveRemoteVideoFrame,
    setLiveRemoteVideoStream,
    setOnlineCount,
    setIsWatchingLive,
    setIsBroadcastingLive,
    setIsLiveViewerMuted,
    setLiveAudioBlocked,
    setVoiceAutoplayBlocked,
    setMicVolume,
    setLiveViewerCount,
    setForcedLogoutInfo,
    setActiveCall,
    setIncomingCall,
    setUnreadMentionIds,
    setMicTurnTimers,
    setVipEntranceBanner,
    setLiveQuizBanner,
    setLiveChallengeInvite,
    setWallActivityNotifications
  } = params;
  void _setLiveMediaStream;

  s.on('wallMetaUpdated', (wm: { unreadHintTimestamps?: number[]; version?: string }) => {
    if (activeDrawerRef.current !== 'wall' && Array.isArray(wm?.unreadHintTimestamps)) {
      const unread = wm.unreadHintTimestamps.filter((ts) => ts > lastSeenWallTimeRef.current).length;
      setUnreadWallCount(unread);
    }
  });

  s.on('wallPosts', (payload: WallPost[] | { posts: WallPost[]; version?: string }) => {
    const rawPosts = Array.isArray(payload) ? payload : payload?.posts || [];
    const version = !Array.isArray(payload) ? payload?.version : undefined;
    const wallLimit = Math.max(1, messageRetentionLimitsRef.current?.wallMaxPosts || 100);
    const safePosts = rawPosts.slice(0, wallLimit);
    setWallPosts(safePosts);
    if (version) {
      clientWallVersionRef.current = version;
    }
    saveDeltaCachePatch({
      data: { wallPosts: safePosts },
      ...(version ? { versions: { wall: version } } : {})
    });
    if (activeDrawerRef.current === 'wall') {
      const now = Date.now();
      lastSeenWallTimeRef.current = now;
      try {
        writeMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL, String(now));
      } catch {}
      setUnreadWallCount(0);
    } else {
      const unread = safePosts.filter((p) => (p.timestamp || 0) > lastSeenWallTimeRef.current).length;
      setUnreadWallCount(unread);
    }
  });

  s.on(
    'wallPostsDelta',
    (payload: {
      unchanged?: boolean;
      delta?: boolean;
      version?: string;
      changedPosts?: WallPost[];
      deletedIds?: string[];
    }) => {
      if (!payload) return;
      if (payload.version) {
        clientWallVersionRef.current = payload.version;
        saveDeltaCachePatch({ versions: { wall: payload.version } });
      }
      if (payload.unchanged) {
        if (activeDrawerRef.current === 'wall') {
          const now = Date.now();
          lastSeenWallTimeRef.current = now;
          try {
            writeMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL, String(now));
          } catch {}
          setUnreadWallCount(0);
        }
        return;
      }
      const changed = Array.isArray(payload.changedPosts) ? payload.changedPosts : [];
      const deletedSet = new Set(Array.isArray(payload.deletedIds) ? payload.deletedIds : []);
      const wallLimit = Math.max(1, messageRetentionLimitsRef.current?.wallMaxPosts || 100);
      setWallPosts((prev) => {
        const map = new Map<string, WallPost>();
        prev.forEach((p) => {
          if (!deletedSet.has(p.id)) map.set(p.id, p);
        });
        changed.forEach((p) => {
          if (p?.id && !deletedSet.has(p.id)) map.set(p.id, p);
        });
        const merged = Array.from(map.values())
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
          .slice(0, wallLimit);
        saveDeltaCachePatch({
          data: { wallPosts: merged },
          ...(payload.version ? { versions: { wall: payload.version } } : {})
        });
        if (activeDrawerRef.current === 'wall') {
          const now = Date.now();
          lastSeenWallTimeRef.current = now;
          try {
            writeMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL, String(now));
          } catch {}
          setUnreadWallCount(0);
        } else {
          const unread = merged.filter((p) => (p.timestamp || 0) > lastSeenWallTimeRef.current).length;
          setUnreadWallCount(unread);
        }
        return merged;
      });
    }
  );

  s.on('wallPostAdded', (newPost: WallPost) => {
    if (!newPost?.id) return;
    clientWallVersionRef.current = undefined;
    const wallLimit = Math.max(1, messageRetentionLimitsRef.current?.wallMaxPosts || 100);
    setWallPosts((prev) => {
      const deduped = prev.filter(
        (p) => p.id !== newPost.id && !(newPost.clientTempId && p.clientTempId === newPost.clientTempId)
      );
      const next = [{ ...newPost, deliveryState: 'sent' as const }, ...deduped].slice(0, wallLimit);
      saveDeltaCachePatch({ data: { wallPosts: next }, versions: { wall: undefined } });
      return next;
    });
    if (activeDrawerRef.current === 'wall') {
      const now = Date.now();
      lastSeenWallTimeRef.current = now;
      try {
        writeMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL, String(now));
      } catch {}
      setUnreadWallCount(0);
    } else {
      setUnreadWallCount((c) => c + 1);
    }
  });

  s.on('wallPostUpdated', (updatedPost: WallPost) => {
    if (!updatedPost?.id) return;
    clientWallVersionRef.current = undefined;
    setWallPosts((prev) => {
      const next = prev.map((p) => (p.id === updatedPost.id ? updatedPost : p));
      saveDeltaCachePatch({ data: { wallPosts: next }, versions: { wall: undefined } });
      return next;
    });
  });

  s.on('wallPostDeleted', ({ postId }: { postId: string }) => {
    if (!postId) return;
    clientWallVersionRef.current = undefined;
    setWallPosts((prev) => {
      const next = prev.filter((p) => p.id !== postId);
      saveDeltaCachePatch({ data: { wallPosts: next }, versions: { wall: undefined } });
      return next;
    });
  });

  s.on('profileVisitorsUpdated', (visitors: ProfileVisitorRecord[]) => {
    setProfileVisitorsList(visitors || []);
  });

  s.on('profileVisitedAlert', ({ visitorUsername, visitCount }: { visitorUsername: string; visitorAvatar?: string; visitCount: number }) => {
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(`👁️ قام [${visitorUsername}] بزيارة ملفك الشخصي (${visitCount} مرات)`, 'info');
  });

  const normalizeLiveRoom = (roomName?: string | null) => String(roomName || '').trim().toLowerCase();

  s.on('liveBroadcastStarted', (broadcast: RoomLiveBroadcastState) => {
    if (
      broadcast?.room &&
      currentUserRef.current?.room &&
      normalizeLiveRoom(broadcast.room) !== normalizeLiveRoom(currentUserRef.current.room)
    ) {
      return;
    }
    setActiveRoomLiveBroadcast(broadcast);
    setLiveViewerCount(broadcast.viewersCount || 0);
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(`🔴 بدأ [${broadcast.broadcasterUsername}] بثاً لايف مباشر (فيديو وصوت) في الغرفة!`, 'info');
  });

  s.on('liveBroadcastEnded', ({ room, broadcasterUsername }: { room: string; broadcasterUsername: string }) => {
    if (
      room &&
      currentUserRef.current?.room &&
      normalizeLiveRoom(room) !== normalizeLiveRoom(currentUserRef.current.room)
    ) {
      return;
    }
    cleanupClientLiveSession(true);
    depsRef.current.showToast(`انتهى البث المباشر لـ [${broadcasterUsername}] ⏹️`, 'info');
  });

  s.on('currentLiveBroadcast', (broadcast: RoomLiveBroadcastState | null) => {
    if (
      broadcast?.room &&
      currentUserRef.current?.room &&
      normalizeLiveRoom(broadcast.room) !== normalizeLiveRoom(currentUserRef.current.room)
    ) {
      return;
    }
    const curUser = currentUserRef.current;
    if (
      broadcast &&
      curUser &&
      broadcast.broadcasterUsername.toLowerCase() === curUser.username.toLowerCase() &&
      !liveMediaStreamRef.current
    ) {
      setActiveRoomLiveBroadcast(null);
      setIsBroadcastingLive(false);
      setIsWatchingLive(false);
      s.emit('endLiveBroadcast', { room: broadcast.room });
      return;
    }
    setActiveRoomLiveBroadcast(broadcast);
    if (broadcast) {
      setLiveViewerCount(broadcast.viewersCount || 0);
    } else {
      liveAudioManagerRef.current?.stop();
      setIsWatchingLive(false);
      setIsLiveViewerMuted(false);
      setLiveAudioBlocked(false);
      setLiveRemoteVideoFrame(null);
      setLiveRemoteVideoStream(null);
    }
  });

  s.on('liveBroadcastError', (errMsg: string) => {
    cleanupClientLiveSession(false);
    depsRef.current.showToast(errMsg || 'تعذر بدء البث المباشر', 'error');
  });

  s.on('liveViewerCountUpdated', ({ room, count }: { room?: string; count: number }) => {
    if (room && currentUserRef.current?.room && normalizeLiveRoom(room) !== normalizeLiveRoom(currentUserRef.current.room)) {
      return;
    }
    setLiveViewerCount(count || 0);
  });

  s.on('liveVideoFrame', ({ room, frameData }: { room?: string; frameData: string }) => {
    if (room && currentUserRef.current?.room && normalizeLiveRoom(room) !== normalizeLiveRoom(currentUserRef.current.room)) {
      return;
    }
    setLiveRemoteVideoFrame(frameData);
  });

  s.on('liveReactionReceived', ({ emoji }: { emoji: string }) => {
    depsRef.current.triggerFloatingReaction(emoji);
  });

  s.on('monitorLogs', (logs: MonitorEvent[]) => {
    const safeLogs = (logs || []).map((l) => ({
      ...l,
      timestamp: l.timestamp || Date.now()
    }));
    setMonitorLogs(safeLogs);
  });

  s.on('systemAlert', (msg: string) => {
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(msg, 'info');
  });

  s.on('forceVoiceMuteState', ({ muted, textMuted, voiceMuted }: { muted: boolean; textMuted?: boolean; voiceMuted?: boolean; by?: string }) => {
    const nextVoiceMuted = typeof voiceMuted === 'boolean' ? voiceMuted : Boolean(muted);
    audioManagerRef.current?.setAdminMuted(nextVoiceMuted || Boolean(muted));
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            isTextMuted: typeof textMuted === 'boolean' ? textMuted : prev.isTextMuted,
            isVoiceMutedByAdmin: nextVoiceMuted,
            isMuted: Boolean(muted || nextVoiceMuted || (typeof textMuted === 'boolean' ? textMuted : prev.isTextMuted)),
            isSpeaking: false
          }
        : null
    );
  });

  s.on('micRevokedByAdmin', ({ adminName }: { adminName: string }) => {
    audioManagerRef.current?.leaveVoice();
    setMicVolume(0);
    mediaSessionManager.deactivateMedia('active-room-mic');
    if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
      mediaSessionManager.exitCallMode();
    }
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            micSlot: null,
            isVoice: false,
            isSpeaking: false
          }
        : null
    );
    sounds.playVoiceLeave();
    depsRef.current.showToast(`تم سحب المايك منك بواسطة الإداري (${adminName}).`, 'info');
  });

  s.on('micTurnExpired', () => {
    audioManagerRef.current?.leaveVoice();
    setMicVolume(0);
    mediaSessionManager.deactivateMedia('active-room-mic');
    if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
      mediaSessionManager.exitCallMode();
    }
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            micSlot: null,
            isVoice: false,
            isSpeaking: false
          }
        : null
    );
    sounds.playVoiceLeave();
  });

  const clearExitedUserFromPresenceLists = (username?: string) => {
    const lower = (username || '').trim().toLowerCase();
    setRosterUsers([]);
    if (!lower) return;
    setAllConnectedUsers((prev) => {
      const next = prev.filter((u) => u.username.trim().toLowerCase() !== lower);
      setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
      return next;
    });
    setAllRegisteredMembers((prev) =>
      prev.map((m) =>
        m.username.trim().toLowerCase() === lower
          ? { ...m, isOnline: false, presenceState: 'offline', currentRoom: 'خارج الغرف', lastSeen: Date.now() }
          : m
      )
    );
  };

  s.on('kickedByAdmin', ({ reason }: { reason: string }) => {
    const exitingUsername = currentUserRef.current?.username;
    sounds.playError();
    depsRef.current.showToast(`تم طردك بواسطة إدارة حسان برو! السبب: ${reason}`, 'error');
    isForcedLoggedOutRef.current = true;
    audioManagerRef.current?.dropMicSlot();
    audioManagerRef.current?.resetForRoomSwitch();
    cleanupClientLiveSession(true);
    mediaSessionManager.deactivateMedia('active-room-mic');
    mediaSessionManager.exitCallMode();
    setActiveCall(null);
    setIncomingCall(null);
    earlyCallSignalsRef.current = [];
    currentUserRef.current = null;
    setCurrentUser(null);
    clearExitedUserFromPresenceLists(exitingUsername);
    stopSilentAudioKeepAlive('session-end');
    stopHeartbeatWorker();
    depsRef.current.clearLocalSessionState(false);
    setTimeout(() => {
      window.location.reload();
    }, 1500);
  });

  s.on('forceLogout', (payload: string | { reason?: string; message?: string }) => {
    const exitingUsername = currentUserRef.current?.username;
    isForcedLoggedOutRef.current = true;
    audioManagerRef.current?.dropMicSlot();
    audioManagerRef.current?.resetForRoomSwitch();
    cleanupClientLiveSession(true);
    mediaSessionManager.deactivateMedia('active-room-mic');
    mediaSessionManager.exitCallMode();
    setActiveCall(null);
    setIncomingCall(null);
    earlyCallSignalsRef.current = [];
    currentUserRef.current = null;
    setCurrentUser(null);
    clearExitedUserFromPresenceLists(exitingUsername);
    stopSilentAudioKeepAlive('session-end');
    stopHeartbeatWorker();
    depsRef.current.clearLocalSessionState(false);
    sounds.playError();
    const extractedMsg = typeof payload === 'string' ? payload : payload?.message;
    const alertMsg =
      extractedMsg ||
      '⚠️ تم تسجيل الدخول إلى حسابك من متصفح أو جهاز آخر. تم إنهاء هذه الجلسة القديمة تلقائياً واعتماد الجلسة الجديدة.';
    setLoginError(alertMsg);
    setForcedLogoutInfo({
      show: true,
      message: alertMsg,
      timestamp: Date.now()
    });
    depsRef.current.showToast(alertMsg, 'error');
  });

  s.on('forceMoveRoom', ({ room }: { room: string }) => {
    if (room) {
      roomEntryTimestampRef.current = Date.now();
      audioManagerRef.current?.resetForRoomSwitch();
      cleanupClientLiveSession(true);
      setVoiceAutoplayBlocked(false);
      setPinnedChatMessage(null);
      setPinnedMessagesMulti([]);
      setPinnedTopic('');
      setTypingUsers([]);
      setMessages([]);
      setCurrentUser((prev) => {
        const next = prev ? { ...prev, room, micSlot: null, isVoice: false } : null;
        currentUserRef.current = next;
        return next;
      });
    }
    depsRef.current.showToast(
      room === 'خارج الغرف'
        ? 'تم نقلك إلى بهو الشات (خارج الغرف).'
        : `تم نقلك إلى غرفة [${room}] بواسطة الإدارة.`,
      'info'
    );
  });

  s.on('userRoleUpdated', ({ role }: { role: 'hassan' | 'admin' | 'super' | 'member' | 'guest' }) => {
    setCurrentUser((prev) => (prev ? { ...prev, role } : null));
    sounds.playSuccess();
    depsRef.current.showToast(`تم تحديث رتبتك وصلاحياتك في النظام إلى: [${depsRef.current.getRoleBadge(role).short}] 🎖️`, 'success');
  });

  s.on('pmCallSignal', (payload: QueuedCallSignal) => {
    if (!callOverlaySignalReadyRef.current && (activeCallRef.current || incomingCallRef.current) && payload?.data) {
      earlyCallSignalsRef.current.push(payload);
      if (earlyCallSignalsRef.current.length > 150) {
        earlyCallSignalsRef.current.shift();
      }
    }
  });

  s.on('pmCallInitiated', ({ callId, toId, toUsername }: { callId: string; toId?: string; toUsername?: string }) => {
    setActiveCall((prev) => {
      if (!prev) return null;
      if (toUsername && prev.partner.username.trim().toLowerCase() !== toUsername.trim().toLowerCase()) {
        return prev;
      }
      const next: ActiveCallState = {
        ...prev,
        sessionKey: prev.sessionKey || prev.callId,
        callId: callId || prev.callId,
        partner: {
          ...prev.partner,
          id: toId || prev.partner.id,
          username: toUsername || prev.partner.username
        }
      };
      activeCallRef.current = next;
      return next;
    });
  });

  s.on('pmIncomingCall', (data: IncomingCallData) => {
    depsRef.current.preloadPrivateCallOverlay();
    const mgr = audioManagerRef.current;
    if (mgr && mgr.pauseMicAndMusicForIncomingCall()) {
      setCurrentUser((prev) => (prev ? { ...prev, isMuted: true, isSpeaking: false } : null));
      depsRef.current.showToast('📞 مكالمة واردة — تم كتم المايك مؤقتاً لحين الرد', 'info');
    }
    incomingCallRef.current = data;
    setIncomingCall(data);
    sounds.playGeneralAlertPing();
  });

  s.on('pmCallAccepted', ({ callId, responderId, responderUsername }: { callId: string; responderId?: string; responderUsername?: string }) => {
    const cur = activeCallRef.current;
    if (!cur) return;
    if (callId && cur.callId && !cur.callId.startsWith('call-local-') && cur.callId !== callId) {
      return;
    }
    if (responderUsername && cur.partner?.username && responderUsername.trim().toLowerCase() !== cur.partner.username.trim().toLowerCase()) {
      return;
    }
    depsRef.current.preloadPrivateCallOverlay();
    setActiveCall((prev) => {
      if (!prev) return null;
      const next: ActiveCallState = {
        ...prev,
        sessionKey: prev.sessionKey || prev.callId,
        callId: callId || prev.callId,
        acceptedByPeer: true,
        partner: {
          ...prev.partner,
          id: responderId || prev.partner.id,
          username: responderUsername || prev.partner.username
        }
      };
      activeCallRef.current = next;
      return next;
    });
    depsRef.current.showToast('تم قبول المكالمة الخاصة 🟢', 'success');
  });

  s.on('pmCallRejected', ({ callId, fromUsername, reason }: { callId?: string; fromId?: string; fromUsername?: string; reason: string }) => {
    const curActive = activeCallRef.current;
    const curIncoming = incomingCallRef.current;
    const matchesActive = Boolean(
      curActive &&
        ((callId && (curActive.callId === callId || curActive.callId.startsWith('call-local-'))) ||
          (!callId && (!fromUsername || curActive.partner.username.trim().toLowerCase() === fromUsername.trim().toLowerCase())))
    );
    const matchesIncoming = Boolean(
      curIncoming &&
        ((callId && curIncoming.callId === callId) ||
          (!callId && (!fromUsername || curIncoming.fromUser.username.trim().toLowerCase() === fromUsername.trim().toLowerCase())))
    );
    if ((curActive || curIncoming) && !matchesActive && !matchesIncoming) return;
    if (matchesActive) {
      earlyCallSignalsRef.current = [];
      activeCallRef.current = null;
      setActiveCall(null);
    }
    if (matchesIncoming) {
      incomingCallRef.current = null;
      setIncomingCall(null);
    }
    depsRef.current.showToast(reason || 'تم رفض المكالمة الخاصة', 'info');
  });

  s.on('pmCallEnded', (payload?: { callId?: string; fromId?: string; fromUsername?: string; reason?: string }) => {
    const curActive = activeCallRef.current;
    const curIncoming = incomingCallRef.current;
    const incomingCallId = payload?.callId;
    const fromUserLow = payload?.fromUsername?.trim().toLowerCase();
    const matchesActive = Boolean(
      curActive &&
        (!incomingCallId ||
          curActive.callId === incomingCallId ||
          (curActive.callId.startsWith('call-local-') && (!fromUserLow || curActive.partner.username.trim().toLowerCase() === fromUserLow)))
    );
    const matchesIncoming = Boolean(curIncoming && (!incomingCallId || curIncoming.callId === incomingCallId));
    if ((curActive || curIncoming) && !matchesActive && !matchesIncoming) return;
    if (matchesActive) {
      earlyCallSignalsRef.current = [];
      activeCallRef.current = null;
      setActiveCall(null);
    }
    if (matchesIncoming) {
      incomingCallRef.current = null;
      setIncomingCall(null);
    }
    depsRef.current.showToast(payload?.reason || 'انتهت المكالمة الخاصة 📞', 'info');
  });

  s.on('micError', (errMsg: string) => {
    if (!currentUserRef.current || currentUserRef.current.micSlot === null) {
      audioManagerRef.current?.leaveVoice();
      setMicVolume(0);
      mediaSessionManager.deactivateMedia('active-room-mic');
      if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
        mediaSessionManager.exitCallMode();
      }
      setCurrentUser((prev) => (prev ? { ...prev, micSlot: null, isVoice: false, isSpeaking: false } : null));
    }
    depsRef.current.showToast(errMsg || 'تعذر الصعود إلى المايك', 'error');
    sounds.playGeneralAlertPing();
  });

  s.on('pinnedTopic', (newTopic: string) => {
    if (typeof newTopic === 'string') {
      setPinnedTopic(newTopic);
    }
  });

  s.on('preferencesSaved', (data?: { silent?: boolean }) => {
    if (data?.silent) return;
    depsRef.current.showToast('تم حفظ التفضيلات بنجاح', 'success');
  });

  s.on('presenceDelta', ({ type, user }: { type: 'join' | 'leave' | 'update'; user: User }) => {
    if (!user?.username) return;
    const lower = user.username.trim().toLowerCase();
    const matchEntry = (u: User) =>
      (Boolean(user.id) && u.id === user.id) || u.username.trim().toLowerCase() === lower;
    const isOfflineRemoval = type === 'leave' || (user.presenceState === 'offline' && !user.isBot);
    setAllConnectedUsers((prev) => {
      let next: User[];
      if (isOfflineRemoval) {
        next = prev.filter((u) => !matchEntry(u));
      } else {
        const exists = prev.some(matchEntry);
        if (exists) {
          next = prev.map((u) => (matchEntry(u) ? { ...u, ...user } : u));
        } else {
          next = [user, ...prev];
        }
      }
      setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
      return next;
    });

    setAllRegisteredMembers((prev) => {
      let changed = false;
      const next = prev.map((m) => {
        if (m.username.trim().toLowerCase() !== lower) return m;
        changed = true;
        if (isOfflineRemoval) {
          return { ...m, isOnline: false, presenceState: 'offline' as const, currentRoom: 'خارج الغرف', lastSeen: Date.now() };
        }
        return {
          ...m,
          statusQuote: user.statusQuote !== undefined ? user.statusQuote : m.statusQuote,
          statusColor: user.statusColor !== undefined ? (user.statusColor || undefined) : m.statusColor,
          isOnline: user.presenceState !== 'offline',
          presenceState: user.presenceState || 'online',
          currentRoom: user.room || m.currentRoom
        };
      });
      return changed ? next : prev;
    });

    const currentRoomLower = currentUserRef.current?.room?.trim().toLowerCase();
    if (isOfflineRemoval) {
      setRosterUsers((prev) => {
        const next = prev.filter((u) => !matchEntry(u));
        return next.length === prev.length ? prev : next;
      });
    } else if (currentRoomLower) {
      const userRoomLower = (user.room || '').trim().toLowerCase();
      setRosterUsers((prev) => {
        if (userRoomLower !== currentRoomLower) {
          return prev.filter((u) => !matchEntry(u));
        }
        const exists = prev.some(matchEntry);
        if (exists) {
          return prev.map((u) => (matchEntry(u) ? { ...u, ...user } : u));
        }
        return [...prev, user];
      });
    }
    if (!isOfflineRemoval && currentUserRef.current && user.id === s.id) {
      setCurrentUser((prev) => (prev ? { ...prev, ...user } : user));
    }
  });

  s.on(
    'micTurnTimerUpdated',
    (data: { room?: string; slotNumber: number; username: string; endsAt: number | null; totalSeconds: number }) => {
      if (data?.room && currentUserRef.current?.room && data.room !== currentUserRef.current.room) return;
      setMicTurnTimers((prev) => {
        const next = { ...prev };
        if (!data.endsAt) {
          delete next[data.slotNumber];
        } else {
          next[data.slotNumber] = {
            endsAt: data.endsAt,
            totalSeconds: data.totalSeconds || 0,
            username: data.username || ''
          };
        }
        return next;
      });
    }
  );

  s.on(
    'vipEntranceEffect',
    (data: { username: string; displayName: string; role: string; avatarUrl?: string; nameGradient?: string }) => {
      if (!data?.username || !entranceEffectEnabledRef.current) return;
      setVipEntranceBanner(data);
      sounds.playCrownFanfare();
      if (vipEntranceTimerRef.current) clearTimeout(vipEntranceTimerRef.current);
      vipEntranceTimerRef.current = setTimeout(() => {
        vipEntranceTimerRef.current = null;
        setVipEntranceBanner((curr) => (curr?.username === data.username ? null : curr));
      }, 6500);
    }
  );

  s.on(
    'roomMentionAlert',
    (data: { room?: string; fromUsername: string; fromDisplayName?: string; messageId: string; snippet?: string }) => {
      if (data?.messageId) {
        setUnreadMentionIds((prev) => (prev.includes(data.messageId) ? prev : [...prev, data.messageId]));
      }
    }
  );

  s.on('roomQuizStateUpdated', (quiz: {
    status?: string;
    winnerUsername?: string;
    winnerDisplayName?: string;
    winner?: string;
    question?: string;
    pointsReward?: number;
    rewardPoints?: number;
  } | null) => {
    if (quizBannerFinishTimer !== null) {
      window.clearTimeout(quizBannerFinishTimer);
      quizBannerFinishTimer = null;
    }
    if (!quiz) {
      setLiveQuizBanner(null);
      return;
    }
    const resolvedStatus = quiz.status || (quiz.winnerUsername ? 'finished' : 'active');
    const resolvedReward = Number(quiz.pointsReward ?? quiz.rewardPoints) || 25;
    if (resolvedStatus === 'active') {
      setLiveQuizBanner({
        question: quiz.question || 'مسابقة جديدة في الغرفة!',
        pointsReward: resolvedReward,
        status: 'active'
      });
    } else if (resolvedStatus === 'finished') {
      setLiveQuizBanner({
        question: quiz.question || '',
        pointsReward: resolvedReward,
        winner: quiz.winner || quiz.winnerDisplayName || quiz.winnerUsername || null,
        status: 'finished'
      });
      quizBannerFinishTimer = window.setTimeout(() => {
        quizBannerFinishTimer = null;
        setLiveQuizBanner((curr) => (curr?.status === 'finished' ? null : curr));
      }, 6000);
    }
  });

  s.on('quizHostBuzzer', (data: { kind?: 'start' | 'end' | 'winner'; hostName?: string; winnerName?: string }) => {
    const kind = data?.kind || 'start';
    sounds.playQuizBuzzer(kind);
    if (kind === 'winner' && data?.winnerName) {
      depsRef.current.showToast(`🏆 أعلن المذيع فوز ${data.winnerName} في المسابقة الصوتية!`, 'success');
    } else if (kind === 'end') {
      depsRef.current.showToast(`⏹️ انتهى وقت جولة المسابقة (${data?.hostName || 'المذيع'})`, 'info');
    } else {
      depsRef.current.showToast(`🔔 صافرة المذيع (${data?.hostName || 'المشرف'}): استعدوا للإجابة!`, 'info');
    }
  });

  s.on('challenge1v1Updated', (ch: { id: string; status?: string; opponent?: string; challenger: string; gameType?: string } | null) => {
    const meLower = currentUserRef.current?.username?.trim().toLowerCase();
    if (!ch || !meLower) return;
    if (ch.status === 'pending' && String(ch.opponent || '').trim().toLowerCase() === meLower) {
      setLiveChallengeInvite({
        id: ch.id,
        challenger: ch.challenger,
        gameType: ch.gameType || 'xo'
      });
      sounds.playGeneralAlertPing();
      depsRef.current.showToast(`🎮 تحداك [${ch.challenger}] في لعبة 1v1!`, 'info');
    } else if (ch.status !== 'pending') {
      setLiveChallengeInvite((curr) => (curr?.id === ch.id ? null : curr));
    }
  });

  s.on(
    'wallActivityNotification',
    (notif: {
      id: string;
      type: 'like' | 'comment';
      postId: string;
      actorUsername: string;
      actorDisplayName: string;
      actorAvatar?: string;
      snippet?: string;
      timestamp: number;
    }) => {
      if (!notif?.id) return;
      setWallActivityNotifications((prev) => [{ ...notif, read: false }, ...prev].slice(0, 40));
      if (activeDrawerRef.current !== 'wall') {
        sounds.playGeneralAlertPing();
        depsRef.current.showToast(
          notif.type === 'like'
            ? `❤️ أعجب [${notif.actorDisplayName || notif.actorUsername}] بمنشورك على الحائط`
            : `💬 علق [${notif.actorDisplayName || notif.actorUsername}] على منشورك: ${notif.snippet || ''}`,
          'info'
        );
      }
    }
  );

  return () => {
    if (quizBannerFinishTimer !== null) {
      window.clearTimeout(quizBannerFinishTimer);
      quizBannerFinishTimer = null;
    }
  };
}
