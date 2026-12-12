import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import type { Socket } from 'socket.io-client';
import confetti from '../utils/confetti';
import { sounds } from '../utils/soundEffects';
import { getApiBaseUrl } from '../utils/apiBase';
import { expandClientShortcuts, type ChatShortcut } from '../utils/chatShortcuts';
import {
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  getYouTubeWatchUrl,
  type YouTubeVideoInfo
} from '../utils/youtube';
import {
  formatUploadDestinationNotice,
  getUploadDestinationLabel,
  uploadMediaWithProgress
} from '../utils/connectionKeepAlive';
import type { UploadImagePurpose } from '../utils/mediaCompressor';
import { isVideoMediaUrl, MAX_MEDIA_UPLOAD_BYTES, MAX_MEDIA_UPLOAD_MB } from '../utils/mediaUrl';
import { APP_LOCAL_KEYS, removeMigratedStorage, writeMigratedStorage } from '../utils/storageKeys';
import {
  compactStringListForStorage,
  IGNORED_USERS_LOCAL_CAP,
  IGNORED_USERS_LOCAL_MAX_BYTES
} from '../utils/compactLocalStorage';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import type { AudioMeshManager } from '../utils/audioMesh';
import type { ActiveCallState, IncomingCallData, QueuedCallSignal } from '../components/PrivateCallOverlay';
import type { VoiceNoteData } from '../components/VoiceNoteModule';
import type {
  MessageRetentionLimits,
  PrivateMessage,
  User,
  WallPost
} from '../types/chat';

export interface CallAndSocialActionsParams {
  socket: Socket | null;
  socketRef: React.MutableRefObject<Socket | null>;
  currentUser: User | null;
  selectedPmUser: User | null;
  privateMessages: PrivateMessage[];
  allConnectedUsersRef: React.MutableRefObject<User[]>;
  rosterUsersRef: React.MutableRefObject<User[]>;
  messageRetentionLimitsRef: React.MutableRefObject<MessageRetentionLimits>;
  userLikeCooldownsRef: React.MutableRefObject<Record<string, number>>;
  audioManager: AudioMeshManager | null;
  isBroadcastingLive: boolean;
  isWatchingLive: boolean;
  liveMediaStreamRef: React.MutableRefObject<MediaStream | null>;
  activeCall: ActiveCallState | null;
  incomingCall: IncomingCallData | null;
  activeCallRef: React.MutableRefObject<ActiveCallState | null>;
  incomingCallRef: React.MutableRefObject<IncomingCallData | null>;
  earlyCallSignalsRef: React.MutableRefObject<QueuedCallSignal[]>;
  receivedOfficialWarning: { id?: string; from: string; text: string; createdAt?: number } | null;
  pendingWarningsQueue: Array<{ id?: string; from: string; text: string; createdAt?: number }>;
  warningReplyInput: string;
  shortcuts: ChatShortcut[];
  wallTextInput: string;
  wallTab: 'posts' | 'quick';
  ytSearchQuery: string;
  storyMediaUrl: string;
  storyMediaType: 'image' | 'video';
  storyCaption: string;
  mainUploadAbortRef: React.MutableRefObject<AbortController | null>;
  wallUploadAbortRef: React.MutableRefObject<AbortController | null>;
  storyUploadAbortRef: React.MutableRefObject<AbortController | null>;
  handleDropMic: () => void;
  handleStopLiveBroadcast: () => void;
  preloadPrivateCallOverlay: () => void;
  persistPrivateMessagesSession: (msgs: PrivateMessage[], customLimit?: number) => void;
  generateClientTempId: (prefix: 'msg' | 'pm' | 'post') => string;
  emitResilientEvent: (
    event: 'chatMessage' | 'privateMessage' | 'newWallPost',
    payload: Record<string, unknown>,
    clientTempId: string,
    targetSocket?: Socket | null
  ) => boolean;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  ignoredUsers: string[];
  setIgnoredUsers: React.Dispatch<React.SetStateAction<string[]>>;
  setPrivateMessages: React.Dispatch<React.SetStateAction<PrivateMessage[]>>;
  setPendingPmDeleteMsg: React.Dispatch<React.SetStateAction<PrivateMessage | null>>;
  setEditingPmId: React.Dispatch<React.SetStateAction<string | null>>;
  setEditingPmText: React.Dispatch<React.SetStateAction<string>>;
  setWallPosts: React.Dispatch<React.SetStateAction<WallPost[]>>;
  setEditingWallPostId: React.Dispatch<React.SetStateAction<string | null>>;
  setEditingWallPostText: React.Dispatch<React.SetStateAction<string>>;
  setWallCommentInput: React.Dispatch<React.SetStateAction<string>>;
  setPendingWarningsQueue: React.Dispatch<
    React.SetStateAction<Array<{ id?: string; from: string; text: string; createdAt?: number }>>
  >;
  setReceivedOfficialWarning: React.Dispatch<
    React.SetStateAction<{ id?: string; from: string; text: string; createdAt?: number } | null>
  >;
  setWarningReplyInput: React.Dispatch<React.SetStateAction<string>>;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallData | null>>;
  setUploadProgress: React.Dispatch<React.SetStateAction<number | null>>;
  setUploadStatusText: React.Dispatch<React.SetStateAction<string>>;
  setIsWallUploading: React.Dispatch<React.SetStateAction<boolean>>;
  setWallUploadProgress: React.Dispatch<React.SetStateAction<number | null>>;
  setWallTextInput: React.Dispatch<React.SetStateAction<string>>;
  setIsYtSearching: React.Dispatch<React.SetStateAction<boolean>>;
  setYtSearchError: React.Dispatch<React.SetStateAction<string | null>>;
  setYtSearchResults: React.Dispatch<React.SetStateAction<YouTubeVideoInfo[]>>;
  setShowYouTubeSearchModal: React.Dispatch<React.SetStateAction<boolean>>;
  setIsStoryUploading: React.Dispatch<React.SetStateAction<boolean>>;
  setStoryUploadProgress: React.Dispatch<React.SetStateAction<number>>;
  setStoryMediaUrl: React.Dispatch<React.SetStateAction<string>>;
  setStoryMediaType: React.Dispatch<React.SetStateAction<'image' | 'video'>>;
  setIsCreatingStory: React.Dispatch<React.SetStateAction<boolean>>;
  setStoryCaption: React.Dispatch<React.SetStateAction<string>>;
}

export function useCallAndSocialActions(params: CallAndSocialActionsParams) {
  const {
    socket,
    socketRef,
    currentUser,
    selectedPmUser,
    privateMessages,
    allConnectedUsersRef,
    rosterUsersRef,
    messageRetentionLimitsRef,
    userLikeCooldownsRef,
    audioManager,
    isBroadcastingLive,
    isWatchingLive,
    liveMediaStreamRef,
    activeCall,
    incomingCall,
    activeCallRef,
    incomingCallRef,
    earlyCallSignalsRef,
    receivedOfficialWarning,
    pendingWarningsQueue,
    warningReplyInput,
    shortcuts,
    wallTextInput,
    wallTab,
    ytSearchQuery,
    storyMediaUrl,
    storyMediaType,
    storyCaption,
    mainUploadAbortRef,
    wallUploadAbortRef,
    storyUploadAbortRef,
    handleDropMic,
    handleStopLiveBroadcast,
    preloadPrivateCallOverlay,
    persistPrivateMessagesSession,
    generateClientTempId,
    emitResilientEvent,
    showToast,
    ignoredUsers,
    setIgnoredUsers,
    setPrivateMessages,
    setPendingPmDeleteMsg,
    setEditingPmId,
    setEditingPmText,
    setWallPosts,
    setEditingWallPostId,
    setEditingWallPostText,
    setWallCommentInput,
    setPendingWarningsQueue,
    setReceivedOfficialWarning,
    setWarningReplyInput,
    setActiveCall,
    setIncomingCall,
    setUploadProgress,
    setUploadStatusText,
    setIsWallUploading,
    setWallUploadProgress,
    setWallTextInput,
    setIsYtSearching,
    setYtSearchError,
    setYtSearchResults,
    setShowYouTubeSearchModal,
    setIsStoryUploading,
    setStoryUploadProgress,
    setStoryMediaUrl,
    setStoryMediaType,
    setIsCreatingStory,
    setStoryCaption
  } = params;

  const pendingWarningsQueueRef = useRef(pendingWarningsQueue);
  useEffect(() => {
    pendingWarningsQueueRef.current = pendingWarningsQueue;
  }, [pendingWarningsQueue]);

  const ignoredUsersListRef = useRef(ignoredUsers);
  useEffect(() => {
    ignoredUsersListRef.current = ignoredUsers;
  }, [ignoredUsers]);

  const toggleIgnoreUser = (username: string) => {
    if (!username || !currentUser) return;
    if (username.toLowerCase() === currentUser.username.toLowerCase()) {
      showToast('لا يمكنك تجاهل نفسك!', 'error');
      return;
    }
    const target = username.toLowerCase().trim();
    const prev = ignoredUsersListRef.current;
    const exists = prev.some((u) => u.toLowerCase().trim() === target);
    const next = exists ? prev.filter((u) => u.toLowerCase().trim() !== target) : [...prev, target];
    ignoredUsersListRef.current = next;
    setIgnoredUsers(next);
    const compacted = compactStringListForStorage(next, IGNORED_USERS_LOCAL_CAP, IGNORED_USERS_LOCAL_MAX_BYTES);
    if (compacted.length === 0) {
      removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
    } else {
      writeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS, JSON.stringify(compacted));
    }
    socket?.emit('updateIgnoredUsers', { ignoredUsers: next });
    if (exists) {
      showToast(`تم إلغاء تجاهل [${username}] بنجاح ✔️`, 'info');
    } else {
      showToast(`تم تجاهل [${username}] بنجاح 🚫 لن تظهر رسائله لك بعد الآن.`, 'success');
    }
  };

  const executeDeletePrivateMessage = (pm: PrivateMessage, forSelfOnly: boolean) => {
    if (selectedPmUser) {
      socket?.emit('deletePrivateMessage', {
        messageId: pm.id,
        partnerId: selectedPmUser.id,
        partnerUsername: selectedPmUser.username,
        forSelfOnly
      });
    }
    setPrivateMessages((prev) => {
      const next = prev.filter((item) => item.id !== pm.id);
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      persistPrivateMessagesSession(next, limit);
      return next;
    });
    showToast(forSelfOnly ? 'تم إخفاء الرسالة من جهازك 🗑️' : 'تم حذف الرسالة الخاصة للجميع 🗑️', 'info');
  };

  const handleDeletePrivateMessage = (messageId: string) => {
    const pm =
      privateMessages.find((item) => item.id === messageId) ||
      ({
        id: messageId,
        fromId: currentUser?.id || '',
        fromUsername: currentUser?.username || '',
        toId: selectedPmUser?.id || '',
        toUsername: selectedPmUser?.username || '',
        text: 'رسالة خاصة',
        timestamp: Date.now()
      } as PrivateMessage);
    setPendingPmDeleteMsg(pm);
  };

  const handleSaveEditPrivateMessage = (messageId: string, newText: string) => {
    if (!newText.trim()) return;
    if (selectedPmUser) {
      socket?.emit('editPrivateMessage', {
        messageId,
        newText: newText.trim(),
        partnerId: selectedPmUser.id,
        partnerUsername: selectedPmUser.username
      });
    }
    setPrivateMessages((prev) => {
      const next = prev.map((pm) => (pm.id === messageId ? { ...pm, text: newText.trim(), isEdited: true } : pm));
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      persistPrivateMessagesSession(next, limit);
      return next;
    });
    setEditingPmId(null);
    setEditingPmText('');
    showToast('تم تعديل الرسالة الخاصة بنجاح ✏️', 'info');
  };

  const handleDeleteWallPost = (postId: string) => {
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لحذف المنشور.', 'error');
      return;
    }
    let deletedSnapshot: { post: WallPost; index: number } | null = null;
    setWallPosts((prev) => {
      const idx = prev.findIndex((p) => p.id === postId);
      if (idx !== -1) {
        deletedSnapshot = { post: prev[idx], index: idx };
      }
      return prev.filter((p) => p.id !== postId);
    });
    socket.emit('deleteWallPost', { postId }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        if (deletedSnapshot) {
          const snap = deletedSnapshot;
          setWallPosts((prev) => {
            if (prev.some((p) => p.id === snap.post.id)) return prev;
            const next = [...prev];
            next.splice(Math.min(snap.index, next.length), 0, snap.post);
            return next;
          });
        }
        showToast(res.error || 'تعذر حذف المنشور من الحائط.', 'error');
        return;
      }
      showToast('تم حذف المنشور من الحائط 🗑️', 'info');
    });
  };

  const handleSaveEditWallPost = (postId: string, newText: string) => {
    if (!newText.trim()) return;
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لتعديل المنشور.', 'error');
      return;
    }
    const expanded = expandClientShortcuts(newText.trim(), shortcuts);
    let previousSnapshot: { text: string; isEdited?: boolean } | null = null;
    setWallPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        previousSnapshot = { text: p.text, isEdited: p.isEdited };
        return { ...p, text: expanded, isEdited: true };
      })
    );
    setEditingWallPostId(null);
    setEditingWallPostText('');
    socket.emit('editWallPost', { postId, newText: expanded }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        if (previousSnapshot) {
          const snap = previousSnapshot;
          setWallPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, text: snap.text, isEdited: snap.isEdited } : p))
          );
        }
        showToast(res.error || 'تعذر تعديل المنشور.', 'error');
        return;
      }
      showToast('تم تعديل المنشور بنجاح ✏️', 'info');
    });
  };

  const handleDeleteWallComment = (postId: string, commentId: string) => {
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لحذف التعليق.', 'error');
      return;
    }
    let removedCommentSnapshot: { comment: NonNullable<WallPost['comments']>[number]; index: number } | null = null;
    setWallPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId) return post;
        const commentsList = post.comments || [];
        const idx = commentsList.findIndex((c) => c.id === commentId);
        if (idx !== -1) {
          removedCommentSnapshot = { comment: commentsList[idx], index: idx };
        }
        const updated = commentsList.filter((c) => c.id !== commentId);
        return {
          ...post,
          comments: updated,
          commentsCount: updated.length
        };
      })
    );
    socket.emit('deleteWallComment', { postId, commentId }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        if (removedCommentSnapshot) {
          const snap = removedCommentSnapshot;
          setWallPosts((prev) =>
            prev.map((post) => {
              if (post.id !== postId) return post;
              const existing = post.comments || [];
              if (existing.some((c) => c.id === snap.comment.id)) return post;
              const nextComments = [...existing];
              nextComments.splice(Math.min(snap.index, nextComments.length), 0, snap.comment);
              return { ...post, comments: nextComments, commentsCount: nextComments.length };
            })
          );
        }
        showToast(res.error || 'تعذر حذف التعليق.', 'error');
        return;
      }
      showToast('تم حذف التعليق بنجاح 🗑️', 'info');
    });
  };

  const handleAddWallComment = (postId: string, text: string) => {
    if (!text.trim()) return;
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لإضافة التعليق.', 'error');
      return;
    }
    const expanded = expandClientShortcuts(text.trim(), shortcuts);
    socket.emit('addWallComment', { postId, text: expanded }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        showToast(res.error || 'تعذر إضافة التعليق.', 'error');
        return;
      }
      setWallCommentInput('');
    });
  };

  const dismissCurrentOfficialWarning = useCallback(() => {
    const currentQ = pendingWarningsQueueRef.current || [];
    if (currentQ.length > 0) {
      const [nextWarn, ...rest] = currentQ;
      pendingWarningsQueueRef.current = rest;
      setPendingWarningsQueue(rest);
      setReceivedOfficialWarning(nextWarn);
    } else {
      pendingWarningsQueueRef.current = [];
      setPendingWarningsQueue([]);
      setReceivedOfficialWarning(null);
    }
  }, [setPendingWarningsQueue, setReceivedOfficialWarning]);

  const handleSendWarningReply = () => {
    if (!receivedOfficialWarning || !warningReplyInput.trim() || !socket) return;
    socket.emit('replyToWarning', {
      toUsername: receivedOfficialWarning.from,
      replyText: warningReplyInput.trim()
    });
    setWarningReplyInput('');
    dismissCurrentOfficialWarning();
  };

  const handleDownloadMedia = async (url: string, filename?: string) => {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename || `media-${Date.now()}`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          if (a.parentNode) document.body.removeChild(a);
        } catch {}
        URL.revokeObjectURL(blobUrl);
      }, 1000);
      showToast('تم بدء تحميل الوسائط بنجاح ⬇️', 'success');
    } catch {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  };

  const sendPrivateMessageResilient = (
    targetUser: User,
    opts: {
      text?: string;
      mediaUrl?: string;
      voiceNote?: VoiceNoteData;
      replyTo?: { id: string; username: string; text: string };
      selfDestructSeconds?: number;
      shortcutsExpanded?: boolean;
    }
  ) => {
    if (!currentUser || !targetUser) return;
    const clientTempId = generateClientTempId('pm');
    const isOnline = Boolean(socketRef.current && socketRef.current.connected);
    const now = Date.now();
    const selfDestructSec =
      opts.selfDestructSeconds && opts.selfDestructSeconds > 0 ? opts.selfDestructSeconds : undefined;

    const inferredMediaType: PrivateMessage['mediaType'] = opts.mediaUrl
      ? isVideoMediaUrl(opts.mediaUrl)
        ? 'video'
        : 'image'
      : opts.voiceNote
      ? 'audio'
      : undefined;

    const optimisticPm: PrivateMessage = {
      id: clientTempId,
      clientTempId,
      deliveryState: isOnline ? 'sending' : 'queued',
      fromId: socketRef.current?.id || currentUser.id,
      fromUsername: currentUser.username,
      fromDisplayName: currentUser.displayName || currentUser.username,
      fromAvatar: currentUser.avatarUrl,
      fromNameBannerUrl: currentUser.nameBannerUrl,
      ...(currentUser.nameColor ? { fromNameColor: currentUser.nameColor } : {}),
      ...(currentUser.textColor ? { fromTextColor: currentUser.textColor } : {}),
      ...(currentUser.nameGradient ? { fromNameGradient: currentUser.nameGradient } : {}),
      toId: targetUser.id,
      toUsername: targetUser.username,
      text: opts.text || '',
      mediaUrl: opts.mediaUrl,
      ...(inferredMediaType ? { mediaType: inferredMediaType } : {}),
      voiceNote: opts.voiceNote,
      replyTo: opts.replyTo,
      selfDestructAt: selfDestructSec ? now + selfDestructSec * 1000 : undefined,
      time: 'الآن',
      timestamp: now,
      status: 'sent'
    };

    const pmLimit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
    setPrivateMessages((prev) => {
      const safe = Array.isArray(prev) ? prev : [];
      const next = [...safe, optimisticPm];
      return next.length > pmLimit ? next.slice(-pmLimit) : next;
    });

    const payload = {
      toId: targetUser.id,
      toUsername: targetUser.username,
      text: opts.text || '',
      mediaUrl: opts.mediaUrl,
      voiceNote: opts.voiceNote,
      replyTo: opts.replyTo,
      selfDestructSeconds: selfDestructSec,
      clientTempId,
      shortcutsExpanded: opts.shortcutsExpanded
    };

    const dispatched = emitResilientEvent('privateMessage', payload, clientTempId);
    if (!dispatched) {
      showToast('الشبكة منقطعة مؤقتاً، تم حفظ الرسالة الخاصة وسيتم إرسالها فور عودة الاتصال ⏳', 'info');
    } else {
      try {
        navigator.vibrate?.(10);
      } catch {}
    }
  };

  const sendWallPostResilient = (opts: {
    text?: string;
    mediaUrl?: string;
    mediaType?: 'image' | 'video' | 'audio';
    audioDuration?: number;
    category: 'posts' | 'quick';
    youtubeVideo?: YouTubeVideoInfo;
    shortcutsExpanded?: boolean;
  }) => {
    if (!currentUser) return;
    const clientTempId = generateClientTempId('post');
    const isOnline = Boolean(socketRef.current && socketRef.current.connected);
    const now = Date.now();

    const optimisticPost: WallPost = {
      id: clientTempId,
      clientTempId,
      deliveryState: isOnline ? 'sending' : 'queued',
      username: currentUser.username,
      displayName: currentUser.displayName || currentUser.username,
      avatarUrl: currentUser.avatarUrl,
      nameBannerUrl: currentUser.nameBannerUrl,
      text: opts.text || '',
      mediaUrl: opts.mediaUrl,
      mediaType: opts.mediaType,
      audioDuration: opts.audioDuration,
      youtubeVideo: opts.youtubeVideo,
      category: opts.category,
      time: 'الآن',
      timestamp: now,
      likes: 0,
      likedUsers: [],
      commentsCount: 0,
      comments: []
    };

    const wallLimit = Math.max(1, messageRetentionLimitsRef.current?.wallMaxPosts || 100);
    setWallPosts((prev) => [optimisticPost, ...(Array.isArray(prev) ? prev : [])].slice(0, wallLimit));

    const payload = {
      text: opts.text || '',
      mediaUrl: opts.mediaUrl,
      mediaType: opts.mediaType,
      audioDuration: opts.audioDuration,
      category: opts.category,
      youtubeVideo: opts.youtubeVideo,
      clientTempId,
      shortcutsExpanded: opts.shortcutsExpanded
    };

    const dispatched = emitResilientEvent('newWallPost', payload, clientTempId);
    if (!dispatched) {
      showToast('الشبكة منقطعة مؤقتاً، تم حفظ منشور الحائط وسيتم نشره فور عودة الاتصال ⏳', 'info');
    }
  };

  const handleLikeUserProfile = (targetUsername: string) => {
    if (!socket || !targetUsername) return;
    const targetKey = targetUsername.trim().toLowerCase();
    if (!targetKey) return;
    const now = Date.now();
    const lastTime = userLikeCooldownsRef.current[targetKey] || 0;
    if (now - lastTime < 60000) {
      const remainingSec = Math.ceil((60000 - (now - lastTime)) / 1000);
      showToast(`⏳ يمكنك إعطاء لايك لهذا العضو مرة واحدة كل دقيقة (متبقي ${remainingSec} ثانية)`, 'info');
      return;
    }
    userLikeCooldownsRef.current[targetKey] = now;
    socket.emit('likeUserProfile', { targetUsername });
    confetti({ particleCount: 40, spread: 60 });
    sounds.playCrownFanfare();
  };

  const prepareHardwareForPrivateCall = async () => {
    const hadMicOrLive = Boolean(
      audioManager?.isInVoice ||
        audioManager?.localStream ||
        currentUser?.micSlot !== null ||
        isBroadcastingLive ||
        liveMediaStreamRef.current
    );
    if (audioManager?.isInVoice || currentUser?.micSlot !== null) {
      handleDropMic();
    } else if (audioManager?.getSharedMusicState().isActive) {
      audioManager.stopSharedMusic({ destroyElement: true });
    }
    if (isBroadcastingLive || isWatchingLive || liveMediaStreamRef.current) {
      handleStopLiveBroadcast();
    }
    mediaSessionManager.enterCallMode();
    if (hadMicOrLive) {
      await new Promise((resolve) => setTimeout(resolve, 160));
    }
  };

  const handleStartPmCall = async (callType: 'audio' | 'video') => {
    if (!socket || !selectedPmUser || !currentUser) return;
    if (!socket.connected) {
      showToast('لا يوجد اتصال بالسيرفر حالياً لإجراء المكالمة ⚠️', 'error');
      return;
    }
    if (activeCallRef.current || activeCall || incomingCallRef.current || incomingCall) {
      showToast('لديك مكالمة جارية بالفعل حالياً 📞', 'info');
      return;
    }
    const partnerLower = selectedPmUser.username.trim().toLowerCase();
    if (partnerLower === currentUser.username.trim().toLowerCase()) {
      showToast('لا يمكنك إجراء مكالمة مع نفسك.', 'error');
      return;
    }
    const freshPartner =
      allConnectedUsersRef.current.find((u) => u.username.trim().toLowerCase() === partnerLower) ||
      rosterUsersRef.current.find((u) => u.username.trim().toLowerCase() === partnerLower) ||
      selectedPmUser;

    if (freshPartner.isBot) {
      showToast('لا يمكن إجراء مكالمة صوتية أو مرئية مع البوت.', 'info');
      return;
    }

    preloadPrivateCallOverlay();
    await prepareHardwareForPrivateCall();
    if (!socket.connected || activeCallRef.current) return;
    const sessionKey = `call-sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const localTempCallId = `call-local-${Date.now()}`;
    earlyCallSignalsRef.current = [];
    socket.emit('pmCallOffer', {
      toId: freshPartner.id,
      toUsername: freshPartner.username,
      callType
    });
    const nextActive: ActiveCallState = {
      sessionKey,
      callId: localTempCallId,
      partner: {
        id: freshPartner.id,
        username: freshPartner.username,
        displayName: freshPartner.displayName,
        avatarUrl: freshPartner.avatarUrl,
        flag: freshPartner.flag
      },
      callType,
      isInitiator: true
    };
    activeCallRef.current = nextActive;
    setActiveCall(nextActive);
    showToast(
      `جاري بدء اتصال مشفر (DTLS-SRTP 🔒) بـ ${freshPartner.displayName || freshPartner.username} (${callType === 'video' ? 'فيديو' : 'صوت'})... 📞`,
      'info'
    );
  };

  const handleAcceptIncomingCall = async () => {
    const callSnapshot = incomingCallRef.current || incomingCall;
    if (!socket || !callSnapshot) return;
    incomingCallRef.current = null;
    setIncomingCall(null);
    preloadPrivateCallOverlay();
    await prepareHardwareForPrivateCall();
    socket.emit('pmCallAnswer', {
      callId: callSnapshot.callId,
      toId: callSnapshot.fromUser.id,
      toUsername: callSnapshot.fromUser.username,
      accepted: true
    });
    const nextActive: ActiveCallState = {
      sessionKey: `call-sess-${callSnapshot.callId || Date.now()}`,
      callId: callSnapshot.callId,
      partner: callSnapshot.fromUser,
      callType: callSnapshot.callType,
      isInitiator: false,
      acceptedByPeer: true
    };
    activeCallRef.current = nextActive;
    setActiveCall(nextActive);
    showToast(
      `تم قبول المكالمة المشفرة (DTLS-SRTP 🔒) مع ${callSnapshot.fromUser.displayName || callSnapshot.fromUser.username}... 📞`,
      'success'
    );
  };

  const handleRejectIncomingCall = () => {
    if (!socket || !incomingCall) return;
    socket.emit('pmCallAnswer', {
      callId: incomingCall.callId,
      toId: incomingCall.fromUser.id,
      toUsername: incomingCall.fromUser.username,
      accepted: false
    });
    earlyCallSignalsRef.current = [];
    incomingCallRef.current = null;
    setIncomingCall(null);
    showToast('تم رفض المكالمة الواردة', 'info');
  };

  const handleEndActiveCall = (duration: number) => {
    if (!socket || !activeCall) return;
    socket.emit('pmCallEnd', {
      callId: activeCall.callId,
      toId: activeCall.partner.id,
      toUsername: activeCall.partner.username,
      duration,
      callType: activeCall.callType
    });
    earlyCallSignalsRef.current = [];
    activeCallRef.current = null;
    setActiveCall(null);
    showToast('تم إنهاء المكالمة الخاصة', 'info');
  };

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    callback: (url: string) => void,
    compressionOptions?: { purpose?: UploadImagePurpose }
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      showToast(`حجم الملف يتجاوز الحد الأقصى المسموح (${MAX_MEDIA_UPLOAD_MB} ميجابايت)`, 'error');
      e.target.value = '';
      return;
    }

    mainUploadAbortRef.current?.abort();
    const controller = new AbortController();
    mainUploadAbortRef.current = controller;

    const itemLabel =
      compressionOptions?.purpose === 'banner'
        ? 'البنر'
        : compressionOptions?.purpose === 'avatar' || compressionOptions?.purpose === 'profile'
        ? 'الصورة'
        : compressionOptions?.purpose === 'frame'
        ? 'الإطار'
        : compressionOptions?.purpose === 'memberBg'
        ? 'الخلفية'
        : compressionOptions?.purpose === 'emoji'
        ? 'الفيس'
        : compressionOptions?.purpose === 'sticker'
        ? 'الملصق'
        : compressionOptions?.purpose === 'gift'
        ? 'الهدية'
        : compressionOptions?.purpose === 'emblem'
        ? 'الرمز'
        : 'الملف';

    setUploadProgress(1);
    setUploadStatusText(`جاري رفع ${itemLabel}...`);

    try {
      showToast('جاري ضغط ورفع الملف إلى السيرفر... ⏳', 'info');
      const res = await uploadMediaWithProgress(
        file,
        (percent) => {
          setUploadProgress(percent);
          setUploadStatusText(`جارٍ رفع ${itemLabel}... ${percent}%`);
        },
        compressionOptions,
        controller.signal
      );
      if (res?.url) {
        callback(res.url);
        const notice = formatUploadDestinationNotice(res, itemLabel);
        showToast(notice.text, notice.type);
      } else {
        throw new Error('فشل الرفع، حاول بعد قليل');
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('تم إلغاء الرفع', 'info');
      } else {
        showToast(err instanceof Error && err.message ? err.message : 'فشل الرفع، حاول بعد قليل', 'error');
      }
    } finally {
      setUploadProgress(null);
      setUploadStatusText('');
      if (mainUploadAbortRef.current === controller) {
        mainUploadAbortRef.current = null;
      }
      e.target.value = '';
    }
  };

  const handleWallMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!currentUser) {
      showToast('يجب تسجيل الدخول أولاً للنشر على الحائط 🔐', 'error');
      e.target.value = '';
      return;
    }

    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      showToast(
        `حجم الملف (${(file.size / (1024 * 1024)).toFixed(1)} ميجابايت) يتجاوز الحد الأقصى المسموح (${MAX_MEDIA_UPLOAD_MB} ميجابايت).`,
        'error'
      );
      e.target.value = '';
      return;
    }

    const isAudio = file.type.startsWith('audio') || /\.(mp3|m4a|aac|wav|opus|flac|ogg)$/i.test(file.name);
    const isVideo = !isAudio && (file.type.startsWith('video') || /\.(mp4|webm|mov|m4v|3gp|mkv|avi)$/i.test(file.name));
    const typeLabel = isAudio ? 'ملف صوتي' : isVideo ? 'فيديو' : 'صورة';

    wallUploadAbortRef.current?.abort();
    const controller = new AbortController();
    wallUploadAbortRef.current = controller;

    setIsWallUploading(true);
    setWallUploadProgress(1);

    try {
      const res = await uploadMediaWithProgress(
        file,
        (percent) => {
          setWallUploadProgress(percent);
        },
        undefined,
        controller.signal
      );

      setIsWallUploading(false);
      setWallUploadProgress(null);

      const defaultText = isAudio ? '🎵 مقطع صوتي جديد' : isVideo ? '🎥 مقطع فيديو جديد' : '📸 صورة جديدة';
      const rawText = wallTextInput.trim() || defaultText;
      const textToPost = expandClientShortcuts(rawText, shortcuts);

      sendWallPostResilient({
        text: textToPost,
        mediaUrl: res.url,
        mediaType: isAudio ? 'audio' : isVideo ? 'video' : res.mediaType,
        category: wallTab,
        shortcutsExpanded: true
      });

      setWallTextInput('');
      const destLabel = getUploadDestinationLabel(res);
      showToast(`تم نشر الـ${typeLabel} على الحائط (${destLabel})`, res.storageLocation === 'local' ? 'info' : 'success');
    } catch (err: unknown) {
      setIsWallUploading(false);
      setWallUploadProgress(null);
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('تم إلغاء رفع وسائط الحائط', 'info');
      } else {
        showToast(err instanceof Error && err.message ? err.message : 'فشل الرفع، حاول بعد قليل', 'error');
      }
    } finally {
      if (wallUploadAbortRef.current === controller) {
        wallUploadAbortRef.current = null;
      }
      e.target.value = '';
    }
  };

  const handleSearchYouTube = async (queryToSearch?: string) => {
    const q = (typeof queryToSearch === 'string' ? queryToSearch : ytSearchQuery).trim();
    if (!q) {
      setYtSearchError('يرجى كتابة كلمة للبحث عنها في يوتيوب 🔍');
      return;
    }

    setIsYtSearching(true);
    setYtSearchError(null);

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/youtube-search?q=${encodeURIComponent(q)}`);
      if (!res.ok) {
        throw new Error(`خطأ في استجابة الخادم (${res.status})`);
      }
      const data = await res.json();
      if (data.results && Array.isArray(data.results)) {
        setYtSearchResults(data.results);
        if (data.results.length === 0) {
          setYtSearchError('لم يتم العثور على أي نتائج، جرب كلمات بحث أخرى.');
        }
      } else {
        setYtSearchResults([]);
        setYtSearchError('لم يتم العثور على نتائج.');
      }
    } catch (err: unknown) {
      console.error('YouTube search error:', err);
      setYtSearchError('تعذر البحث في يوتيوب حالياً. تحقق من الاتصال أو أعد المحاولة.');
    } finally {
      setIsYtSearching(false);
    }
  };

  const handlePostYouTubeVideo = (video: YouTubeVideoInfo) => {
    if (!currentUser) {
      showToast('يجب تسجيل الدخول أولاً للنشر على الحائط 🔐', 'error');
      return;
    }
    const note = wallTextInput.trim();
    sendWallPostResilient({
      text: note ? expandClientShortcuts(note, shortcuts) : video.title,
      category: wallTab,
      youtubeVideo: video,
      shortcutsExpanded: true
    });
    setWallTextInput('');
    setShowYouTubeSearchModal(false);
    showToast(`تم نشر فيديو يوتيوب "${video.title.slice(0, 30)}..." على الحائط 🎬✨`, 'success');
  };

  const handleSendWallPost = () => {
    if (!wallTextInput.trim()) return;
    if (!currentUser) {
      showToast('يجب تسجيل الدخول أولاً للنشر على الحائط 🔐', 'error');
      return;
    }
    const expanded = expandClientShortcuts(wallTextInput.trim(), shortcuts);
    const ytId = extractYouTubeVideoId(expanded);
    const ytData: YouTubeVideoInfo | undefined = ytId
      ? {
          id: ytId,
          title: 'فيديو يوتيوب',
          thumbnail: getYouTubeThumbnailUrl(ytId),
          url: getYouTubeWatchUrl(ytId)
        }
      : undefined;

    sendWallPostResilient({
      text: expanded,
      category: wallTab,
      youtubeVideo: ytData,
      shortcutsExpanded: true
    });
    setWallTextInput('');
  };

  const handleStoryFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      showToast(`الحد الأقصى لحجم الفيديو أو الصورة هو ${MAX_MEDIA_UPLOAD_MB} ميجابايت.`, 'error');
      e.target.value = '';
      return;
    }

    const isVideo = file.type.startsWith('video') || /\.(mp4|webm|mov|m4v|ogg|3gp|mkv)$/i.test(file.name);
    const typeLabel = isVideo ? 'فيديو' : 'صورة';

    storyUploadAbortRef.current?.abort();
    const controller = new AbortController();
    storyUploadAbortRef.current = controller;

    setIsStoryUploading(true);
    setStoryUploadProgress(1);

    try {
      const res = await uploadMediaWithProgress(
        file,
        (percent) => {
          setStoryUploadProgress(percent);
        },
        undefined,
        controller.signal
      );

      setIsStoryUploading(false);
      setStoryUploadProgress(0);

      setStoryMediaUrl(res.url);
      setStoryMediaType(res.mediaType as 'image' | 'video');
      setIsCreatingStory(true);
      const destLabel = getUploadDestinationLabel(res);
      showToast(`تم رفع الـ${typeLabel} (${destLabel}) — يمكنك كتابة خاطرة ونشرها الآن ✨`, 'info');
    } catch (err: unknown) {
      setIsStoryUploading(false);
      setStoryUploadProgress(0);
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('تم إلغاء رفع الحالة', 'info');
      } else {
        showToast(err instanceof Error && err.message ? err.message : 'فشل الرفع، حاول بعد قليل', 'error');
      }
    } finally {
      if (storyUploadAbortRef.current === controller) {
        storyUploadAbortRef.current = null;
      }
      e.target.value = '';
    }
  };

  const handlePublishStory = () => {
    if (!storyMediaUrl || !socket) return;
    if (!socket.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لنشر الخاطرة.', 'error');
      return;
    }
    socket.emit(
      'newStory',
      {
        mediaUrl: storyMediaUrl,
        mediaType: storyMediaType,
        caption: storyCaption.trim()
      },
      (res?: { ok?: boolean; error?: string }) => {
        if (res && res.ok === false) {
          showToast(res.error || 'تعذر نشر الخاطرة / الحالة.', 'error');
          return;
        }
        setIsCreatingStory(false);
        setStoryMediaUrl('');
        setStoryCaption('');
        showToast('تم نشر الخاطرة / الحالة بنجاح (ستبقى 24 ساعة) ⏳✨', 'success');
      }
    );
  };

  return {
    toggleIgnoreUser,
    executeDeletePrivateMessage,
    handleDeletePrivateMessage,
    handleSaveEditPrivateMessage,
    handleDeleteWallPost,
    handleSaveEditWallPost,
    handleDeleteWallComment,
    handleAddWallComment,
    dismissCurrentOfficialWarning,
    handleSendWarningReply,
    handleDownloadMedia,
    sendPrivateMessageResilient,
    sendWallPostResilient,
    handleLikeUserProfile,
    prepareHardwareForPrivateCall,
    handleStartPmCall,
    handleAcceptIncomingCall,
    handleRejectIncomingCall,
    handleEndActiveCall,
    handleFileUpload,
    handleWallMediaUpload,
    handleSearchYouTube,
    handlePostYouTubeVideo,
    handleSendWallPost,
    handleStoryFileSelect,
    handlePublishStory
  };
}
