import { useEffect, useRef } from 'react';
import type React from 'react';
import type { Socket } from 'socket.io-client';
import {
  sounds,
  type AlertSoundId,
  type MentionSoundId,
  type PrivateSoundId
} from '../utils/soundEffects';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { expandClientShortcuts, type ChatShortcut } from '../utils/chatShortcuts';
import { uploadMediaWithProgress } from '../utils/connectionKeepAlive';
import { APP_LOCAL_KEYS, removeMigratedStorage, writeMigratedStorage } from '../utils/storageKeys';
import { compactStarredMessagesForStorage } from '../utils/compactLocalStorage';
import type { AudioMeshManager } from '../utils/audioMesh';
import type { LiveBroadcastAudioManager } from '../utils/liveBroadcastMedia';
import type { RoomChatComposerHandle } from '../components/RoomChatComposer';
import type { VoiceNoteData } from '../components/VoiceNoteModule';
import type {
  ChatRoom,
  Message,
  MessageRetentionLimits,
  PinnedRoomMessageItem,
  RaiseHandEntry,
  RoomLiveBroadcastState,
  RoomPoll,
  TypingUser,
  User,
  WatchTogetherState
} from '../types/chat';

type AppDrawer = 'none' | 'users' | 'rooms' | 'pm' | 'wall' | 'settings' | 'profile';

export interface RoomAndMessageActionsParams {
  socket: Socket | null;
  socketRef: React.MutableRefObject<Socket | null>;
  currentUser: User | null;
  audioManager: AudioMeshManager | null;
  liveAudioManagerRef: React.MutableRefObject<LiveBroadcastAudioManager | null>;
  liveMediaStreamRef: React.MutableRefObject<MediaStream | null>;
  isBroadcastingLive: boolean;
  isWatchingLive: boolean;
  handleStopLiveBroadcast: () => void;
  roomComposerRef: React.MutableRefObject<RoomChatComposerHandle | null>;
  messages: Message[];
  shortcuts: ChatShortcut[];
  isPoetryMode: boolean;
  replyingTo: { id: string; username: string; text: string; mediaUrl?: string } | null;
  settingNameColor: string;
  settingTextColor: string;
  messageRetentionLimitsRef: React.MutableRefObject<MessageRetentionLimits>;
  passwordPromptRoom: ChatRoom | null;
  roomPasswordInput: string;
  broadcastAlertText: string;
  selectedAlertSound: AlertSoundId;
  selectedPrivateSound: PrivateSoundId;
  selectedMentionSound: MentionSoundId;
  testingSequence: boolean;
  mainUploadAbortRef: React.MutableRefObject<AbortController | null>;
  notifyTyping: (typing: boolean) => void;
  generateClientTempId: (prefix: 'msg' | 'pm' | 'post') => string;
  emitResilientEvent: (
    event: 'chatMessage' | 'privateMessage' | 'newWallPost',
    payload: Record<string, unknown>,
    clientTempId: string,
    targetSocket?: Socket | null
  ) => boolean;
  pruneMessagesByRoomLimit: (msgs: Message[], roomMax: number) => Message[];
  openAppConfirm: (title: string, message: string, onConfirm: () => void) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  starredMessages: Array<{ id: string; username: string; displayName?: string; text: string; time: string }>;
  setStarredMessages: React.Dispatch<React.SetStateAction<Array<{ id: string; username: string; displayName?: string; text: string; time: string }>>>;
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setActiveDrawer: React.Dispatch<React.SetStateAction<AppDrawer>>;
  setVoiceAutoplayBlocked: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveRoomLiveBroadcast: React.Dispatch<React.SetStateAction<RoomLiveBroadcastState | null>>;
  setLiveRemoteVideoFrame: React.Dispatch<React.SetStateAction<string | null>>;
  setPinnedChatMessage: React.Dispatch<React.SetStateAction<{ id: string; username: string; text: string } | null>>;
  setPinnedMessagesMulti: React.Dispatch<React.SetStateAction<PinnedRoomMessageItem[]>>;
  setPinnedTopic: React.Dispatch<React.SetStateAction<string>>;
  setRoomPolls: React.Dispatch<React.SetStateAction<RoomPoll[]>>;
  setRaiseHandQueue: React.Dispatch<React.SetStateAction<RaiseHandEntry[]>>;
  setWatchTogetherState: React.Dispatch<React.SetStateAction<WatchTogetherState | null>>;
  setShowWatchTogetherModal: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveThreadRoot: React.Dispatch<React.SetStateAction<Message | null>>;
  setTypingUsers: React.Dispatch<React.SetStateAction<TypingUser[]>>;
  setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
  setRosterUsers: React.Dispatch<React.SetStateAction<User[]>>;
  setAllConnectedUsers: React.Dispatch<React.SetStateAction<User[]>>;
  setEditingMsgId: React.Dispatch<React.SetStateAction<string | null>>;
  setEditingMsgText: React.Dispatch<React.SetStateAction<string>>;
  setPasswordPromptRoom: React.Dispatch<React.SetStateAction<ChatRoom | null>>;
  setRoomPasswordInput: React.Dispatch<React.SetStateAction<string>>;
  setRoomPasswordError: React.Dispatch<React.SetStateAction<string | null>>;
  setReplyingTo: React.Dispatch<React.SetStateAction<{ id: string; username: string; text: string; mediaUrl?: string } | null>>;
  setIsRecordingVoice: React.Dispatch<React.SetStateAction<boolean>>;
  setShowEmojiPicker: React.Dispatch<React.SetStateAction<boolean>>;
  setShowMediaPicker: React.Dispatch<React.SetStateAction<boolean>>;
  setShowPlusMenu: React.Dispatch<React.SetStateAction<boolean>>;
  setBroadcastAlertText: React.Dispatch<React.SetStateAction<string>>;
  setShowBroadcastModal: React.Dispatch<React.SetStateAction<boolean>>;
  setTestingSequence: React.Dispatch<React.SetStateAction<boolean>>;
  setActivePlayingSound: React.Dispatch<React.SetStateAction<'alert' | 'private' | 'mention' | 'msg' | 'join' | null>>;
  setUploadProgress: React.Dispatch<React.SetStateAction<number | null>>;
  setUploadStatusText: React.Dispatch<React.SetStateAction<string>>;
}

export function useRoomAndMessageActions(params: RoomAndMessageActionsParams) {
  const {
    socket,
    socketRef,
    currentUser,
    audioManager,
    liveAudioManagerRef,
    liveMediaStreamRef,
    isBroadcastingLive,
    isWatchingLive,
    handleStopLiveBroadcast,
    roomComposerRef,
    messages,
    shortcuts,
    isPoetryMode,
    replyingTo,
    settingNameColor,
    settingTextColor,
    messageRetentionLimitsRef,
    passwordPromptRoom,
    roomPasswordInput,
    broadcastAlertText,
    selectedAlertSound,
    selectedPrivateSound,
    selectedMentionSound,
    testingSequence,
    mainUploadAbortRef,
    notifyTyping,
    generateClientTempId,
    emitResilientEvent,
    pruneMessagesByRoomLimit,
    openAppConfirm,
    showToast,
    starredMessages,
    setStarredMessages,
    setMessages,
    setActiveDrawer,
    setVoiceAutoplayBlocked,
    setActiveRoomLiveBroadcast,
    setLiveRemoteVideoFrame,
    setPinnedChatMessage,
    setPinnedMessagesMulti,
    setPinnedTopic,
    setRoomPolls,
    setRaiseHandQueue,
    setWatchTogetherState,
    setShowWatchTogetherModal,
    setActiveThreadRoot,
    setTypingUsers,
    setCurrentUser,
    setRosterUsers,
    setAllConnectedUsers,
    setEditingMsgId,
    setEditingMsgText,
    setPasswordPromptRoom,
    setRoomPasswordInput,
    setRoomPasswordError,
    setReplyingTo,
    setIsRecordingVoice,
    setShowEmojiPicker,
    setShowMediaPicker,
    setShowPlusMenu,
    setBroadcastAlertText,
    setShowBroadcastModal,
    setTestingSequence,
    setActivePlayingSound,
    setUploadProgress,
    setUploadStatusText
  } = params;

  const starredMessagesRef = useRef(starredMessages);
  useEffect(() => {
    starredMessagesRef.current = starredMessages;
  }, [starredMessages]);

  const toggleStarMessage = (msg: {
    id: string;
    username: string;
    displayName?: string;
    text: string;
    time: string;
    mediaUrl?: string;
    voiceNote?: unknown;
  }) => {
    const prev = starredMessagesRef.current;
    const exists = prev.some((m) => m.id === msg.id);
    const rawText = (msg.text || '').trim();
    const normalizedText =
      rawText || (msg.voiceNote ? '🎙️ رسالة صوتية' : msg.mediaUrl ? '🖼️ مرفق وسائط' : '');
    const normalizedItem = {
      id: msg.id,
      username: msg.username,
      ...(msg.displayName && msg.displayName !== msg.username ? { displayName: msg.displayName } : {}),
      text: normalizedText.slice(0, 500),
      time: msg.time || ''
    };
    const next = exists ? prev.filter((m) => m.id !== msg.id) : [normalizedItem, ...prev].slice(0, 100);
    starredMessagesRef.current = next;
    setStarredMessages(next);
    const compacted = compactStarredMessagesForStorage(next);
    if (compacted.length === 0) {
      removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
    } else {
      writeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES, JSON.stringify(compacted));
    }
    socket?.emit('updateStarredMessages', { starredMessages: next });
    showToast(exists ? 'تمت إزالة الرسالة من المفضلة ✕' : 'تم حفظ الرسالة في المفضلة سحابياً ⭐', 'info');
  };

  const speakMessage = (text: string) => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ar-SA';
      utterance.rate = 1.0;
      window.speechSynthesis.speak(utterance);
      showToast('🔊 جاري نطق الرسالة...', 'info');
    } else {
      showToast('خاصية نطق الصوت غير مدعومة في متصفحك', 'error');
    }
  };

  const handleClearLocalChat = () => {
    setMessages([]);
    showToast('تم مسح شاشة الدردشة محلياً 🧹', 'info');
  };

  const handleExportChat = () => {
    if (messages.length === 0) {
      showToast('لا توجد رسائل لتصديرها حالياً', 'info');
      return;
    }
    const lines = messages.map((m) => `[${m.time}] ${m.username}: ${m.text || ''}`);
    const roomName = currentUser ? currentUser.room : 'الغرفة العامة';
    const content =
      `سجل محادثات حسان برو - ${new Date().toLocaleDateString('ar-EG')}\nالغرفة: ${roomName}\n==============================\n\n` +
      lines.join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hassanpro-chat-${Date.now()}.txt`;
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
    showToast('تم تصدير سجل الشات بنجاح 📄', 'success');
  };

  const handleLeaveCurrentRoom = () => {
    if (!currentUser) return;
    if (currentUser.isJailed || currentUser.room === 'سجن حسان برو') {
      sounds.playError();
      showToast('أنت مقيد داخل سجن حسان برو ولا يمكنك مغادرة الغرفة حالياً 🔒', 'error');
      return;
    }
    if (currentUser.room === 'خارج الغرف') {
      setActiveDrawer('rooms');
      return;
    }
    if (audioManager) {
      audioManager.dropMicSlot();
      audioManager.resetForRoomSwitch();
    }
    mediaSessionManager.exitCallMode();
    setVoiceAutoplayBlocked(false);
    if (isBroadcastingLive || isWatchingLive || liveMediaStreamRef.current) {
      handleStopLiveBroadcast();
    } else {
      liveAudioManagerRef.current?.stop();
    }
    setActiveRoomLiveBroadcast(null);
    setLiveRemoteVideoFrame(null);
    setPinnedChatMessage(null);
    setPinnedMessagesMulti([]);
    setPinnedTopic('');
    setRoomPolls([]);
    setRaiseHandQueue([]);
    setWatchTogetherState(null);
    setShowWatchTogetherModal(false);
    setActiveThreadRoot(null);
    notifyTyping(false);
    setTypingUsers([]);
    const curRoom = currentUser.room || 'الغرفة العامة';
    socket?.emit('leaveRoom', { room: curRoom });
    setCurrentUser((prev) =>
      prev ? { ...prev, room: 'خارج الغرف', micSlot: null, isVoice: false, isSpeaking: false } : null
    );
    setRosterUsers([]);
    setAllConnectedUsers((prev) => {
      const lowerSelf = currentUser.username.toLowerCase();
      const updatedUser: User = {
        ...currentUser,
        room: 'خارج الغرف',
        micSlot: null,
        isVoice: false,
        presenceState: currentUser.presenceState || 'online'
      };
      const exists = prev.some((u) => u.username.toLowerCase() === lowerSelf);
      if (exists) {
        return prev.map((u) => (u.username.toLowerCase() === lowerSelf ? updatedUser : u));
      }
      return [updatedUser, ...prev];
    });
    setMessages([]);
    setActiveDrawer('rooms');
    showToast('تم الخروج من الغرفة والرجوع لقائمة الغرف', 'info');
  };

  const handleDeleteChatMessage = (messageId: string) => {
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لتنفيذ الحذف.', 'error');
      return;
    }
    let deletedSnapshot: { msg: Message; index: number } | null = null;
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.id === messageId);
      if (idx !== -1) {
        deletedSnapshot = { msg: prev[idx], index: idx };
      }
      return prev.filter((m) => m.id !== messageId);
    });
    socket.emit('deleteChatMessage', { messageId }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        if (deletedSnapshot) {
          const snap = deletedSnapshot;
          setMessages((prev) => {
            if (prev.some((m) => m.id === snap.msg.id)) return prev;
            const next = [...prev];
            next.splice(Math.min(snap.index, next.length), 0, snap.msg);
            return next;
          });
        }
        showToast(res.error || 'تعذر حذف الرسالة.', 'error');
        return;
      }
      showToast('تم حذف الرسالة 🗑️', 'info');
    });
  };

  const handleReportChatMessage = (msg: Message) => {
    if (!currentUser) {
      showToast('يجب تسجيل الدخول للإبلاغ عن الرسائل', 'error');
      return;
    }
    openAppConfirm(
      'إبلاغ عن رسالة',
      `هل ترغب في رفع بلاغ لإدارة الروم بخصوص رسالة @${msg.username}؟\nالمحتوى: "${msg.text ? msg.text.substring(0, 50) : 'مرفق وسائط'}"`,
      () => {
        if (!socket?.connected) {
          showToast('الاتصال بالخادم غير متاح حالياً لإرسال البلاغ.', 'error');
          return;
        }
        socket.emit('reportChatMessage', {
          messageId: msg.id,
          reportedUser: msg.username,
          text: msg.text,
          reason: 'مخالفة لقواعد وآداب الشات'
        });
        showToast(`تم رفع البلاغ بنجاح إلى إدارة الروم لمراجعة رسالة @${msg.username} 🚩`, 'success');
      }
    );
  };

  const handleSaveEditChatMessage = (messageId: string, newText: string) => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لحفظ التعديل.', 'error');
      return;
    }
    let previousSnapshot: { text: string; isEdited?: boolean } | null = null;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        previousSnapshot = { text: m.text, isEdited: m.isEdited };
        return { ...m, text: trimmed, isEdited: true };
      })
    );
    setEditingMsgId(null);
    setEditingMsgText('');
    socket.emit('editChatMessage', { messageId, newText: trimmed }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        if (previousSnapshot) {
          const snap = previousSnapshot;
          setMessages((prev) =>
            prev.map((m) => (m.id === messageId ? { ...m, text: snap.text, isEdited: snap.isEdited } : m))
          );
        }
        showToast(res.error || 'تعذر تعديل الرسالة.', 'error');
        return;
      }
      showToast('تم تعديل الرسالة بنجاح ✏️', 'info');
    });
  };

  const requestRoomSwitch = (targetRoomObj: ChatRoom, roomPassword?: string) => {
    if (!currentUser || !socket) return;
    if (currentUser.room === targetRoomObj.id) {
      setActiveDrawer('none');
      showToast(`أنت متواجد بالفعل في [${targetRoomObj.name}]`, 'info');
      return;
    }
    socket.emit(
      'switchRoom',
      { room: targetRoomObj.id, roomPassword },
      (res?: { ok: boolean; room?: string; error?: string }) => {
        if (!res?.ok) {
          sounds.playError();
          const errMsg = res?.error || 'تعذر الانتقال إلى الغرفة المطلوبة';
          if (roomPassword !== undefined) {
            setRoomPasswordError(errMsg);
          } else {
            showToast(errMsg, 'error');
          }
          return;
        }
        notifyTyping(false);
        setTypingUsers([]);
        sounds.playMemberJoin();
        setPasswordPromptRoom(null);
        setRoomPasswordInput('');
        setRoomPasswordError(null);
        setActiveDrawer('none');
        showToast(`تم الدخول إلى [${targetRoomObj.name}] بنجاح 🚀`, 'success');
      }
    );
  };

  const verifyingRoomPassRef = useRef<boolean>(false);

  const handleConfirmRoomPassword = () => {
    if (!passwordPromptRoom || !currentUser || !socket || verifyingRoomPassRef.current) return;
    const trimmed = roomPasswordInput.trim();
    if (!trimmed) {
      sounds.playError();
      setRoomPasswordError('يرجى إدخال كلمة مرور الغرفة');
      return;
    }
    verifyingRoomPassRef.current = true;
    const targetPromptRoom = passwordPromptRoom;
    socket.emit(
      'verifyRoomPassword',
      { roomId: targetPromptRoom.id, password: trimmed },
      (res: { ok?: boolean; valid?: boolean; error?: string }) => {
        verifyingRoomPassRef.current = false;
        if (!(res?.ok ?? res?.valid)) {
          sounds.playError();
          setRoomPasswordError(res?.error || 'كلمة المرور غير صحيحة، يرجى إعادة المحاولة');
          return;
        }
        requestRoomSwitch(targetPromptRoom, trimmed);
      }
    );
  };

  const handleSendMessage = (
    e?: React.FormEvent,
    customMedia?: string,
    customType?: 'image' | 'video' | 'sticker' | 'audio',
    customVoiceNote?: VoiceNoteData,
    overrideText?: string
  ) => {
    if (e) e.preventDefault();
    if (!currentUser) return;
    if (!currentUser.room || currentUser.room === 'خارج الغرف') {
      showToast('أنت خارج الغرف حالياً — اختر غرفة للدخول والبدء بالكتابة 🚪', 'error');
      setActiveDrawer('rooms');
      return;
    }

    let textToSend = (
      typeof overrideText === 'string' ? overrideText : roomComposerRef.current?.getText() || ''
    ).trim();
    if (!textToSend && !customMedia && !customVoiceNote) return;

    if (isPoetryMode && textToSend.includes('|') && !textToSend.startsWith('📜')) {
      textToSend = '📜 ' + textToSend;
    }

    textToSend = expandClientShortcuts(textToSend, shortcuts);

    const clientTempId = generateClientTempId('msg');
    const isOnline = Boolean(socketRef.current && socketRef.current.connected);

    const optimisticMsg: Message = {
      id: clientTempId,
      clientTempId,
      deliveryState: isOnline ? 'sending' : 'queued',
      room: currentUser.room || 'الغرفة العامة',
      username: currentUser.username,
      displayName: currentUser.displayName || currentUser.username,
      avatarUrl: currentUser.avatarUrl,
      nameBannerUrl: currentUser.nameBannerUrl,
      flag: currentUser.flag,
      text: textToSend,
      mediaUrl: customMedia,
      mediaType: customType,
      voiceNote: customVoiceNote,
      replyTo: replyingTo || undefined,
      time: 'الآن',
      timestamp: Date.now(),
      reactions: {},
      nameColor: settingNameColor || undefined,
      textColor: settingTextColor || undefined,
      nameGradient: currentUser.nameGradient || undefined,
      giftBadges: currentUser.giftBadges
    };

    const roomLimit = Math.max(1, messageRetentionLimitsRef.current?.roomMaxMessages || 200);
    setMessages((prev) => pruneMessagesByRoomLimit([...prev, optimisticMsg], roomLimit));

    const messagePayload = {
      text: textToSend,
      mediaUrl: customMedia,
      mediaType: customType,
      voiceNote: customVoiceNote,
      replyTo: replyingTo || undefined,
      clientTempId,
      shortcutsExpanded: true
    };

    const dispatched = emitResilientEvent('chatMessage', messagePayload, clientTempId);
    if (!dispatched) {
      showToast('الشبكة منقطعة مؤقتاً، تم حفظ الرسالة وسيتم إرسالها فور عودة الاتصال ⏳', 'info');
    } else {
      try {
        navigator.vibrate?.(12);
      } catch {}
    }

    notifyTyping(false);
    if (typeof overrideText !== 'string') {
      roomComposerRef.current?.clear();
    }
    setReplyingTo(null);
    setIsRecordingVoice(false);
    setShowEmojiPicker(false);
    setShowMediaPicker(false);
    setShowPlusMenu(false);
    roomComposerRef.current?.focus();
  };

  const handleInsertFormat = (prefix: string, suffix: string = '') => {
    roomComposerRef.current?.insertFormat(prefix, suffix);
  };

  const handleReactToMessage = (messageId: string, emoji: string) => {
    if (!socket) return;
    socket.emit('reactChatMessage', { messageId, emoji });
  };

  const handlePinChatMessage = (messageId: string) => {
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لتثبيت الرسالة.', 'error');
      return;
    }
    socket.emit('pinRoomMessage', { messageId }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        showToast(res.error || 'تعذر تثبيت الرسالة في الغرفة.', 'error');
        return;
      }
      showToast('تم تثبيت الرسالة في الغرفة 📌', 'info');
    });
  };

  const handleUnpinChatMessage = () => {
    if (!socket?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لفك التثبيت.', 'error');
      return;
    }
    socket.emit('pinRoomMessage', { unpin: true }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        showToast(res.error || 'تعذر فك تثبيت الرسالة.', 'error');
        return;
      }
      showToast('تم فك تثبيت الرسالة ✕', 'info');
    });
  };

  const handleSendSticker = (sticker: string) => {
    handleSendMessage(undefined, sticker, 'sticker');
  };

  const handleSendBroadcastAlert = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!socket || !currentUser) return;
    if (!socket.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لإرسال التنبيه.', 'error');
      return;
    }
    const text = broadcastAlertText.trim();
    if (!text) return;

    socket.emit('broadcastAlert', { text }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) {
        showToast(res.error || 'تعذر إرسال التنبيه العام للغرفة.', 'error');
        return;
      }
      setBroadcastAlertText('');
      setShowBroadcastModal(false);
      showToast('تم إرسال الإشعار والتنبيه العام للغرفة 📢', 'success');
    });
  };

  const insertMention = (targetUsername: string) => {
    roomComposerRef.current?.insertMention(targetUsername);
  };

  const toneSequenceTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  useEffect(() => {
    return () => {
      toneSequenceTimersRef.current.forEach((timerId) => clearTimeout(timerId));
      toneSequenceTimersRef.current = [];
    };
  }, []);

  const handlePlayToneSequence = () => {
    if (testingSequence) return;
    toneSequenceTimersRef.current.forEach((timerId) => clearTimeout(timerId));
    toneSequenceTimersRef.current = [];
    setTestingSequence(true);
    showToast('1. استماع لإشعار عام 📢', 'info');
    setActivePlayingSound('alert');
    sounds.previewAlertSound(selectedAlertSound);

    const t1 = setTimeout(() => {
      showToast('2. استماع لرسالة خاصة 💬', 'info');
      setActivePlayingSound('private');
      sounds.previewPrivateSound(selectedPrivateSound);

      const t2 = setTimeout(() => {
        showToast('3. استماع لمنشن وإشارة @ بالاسم 🔔', 'info');
        setActivePlayingSound('mention');
        sounds.previewMentionSound(selectedMentionSound);

        const t3 = setTimeout(() => {
          setActivePlayingSound(null);
          setTestingSequence(false);
          showToast('اكتمل اختبار النغمات الثلاث بنجاح ✔️', 'success');
        }, 800);
        toneSequenceTimersRef.current.push(t3);
      }, 850);
      toneSequenceTimersRef.current.push(t2);
    }, 850);
    toneSequenceTimersRef.current.push(t1);
  };

  const handleSendAlbumFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    if (files.length === 0 || !currentUser) return;
    if (!currentUser.room || currentUser.room === 'خارج الغرف') {
      showToast('ادخل غرفة أولاً لإرسال الألبوم 🚪', 'error');
      e.target.value = '';
      return;
    }
    mainUploadAbortRef.current?.abort();
    const controller = new AbortController();
    mainUploadAbortRef.current = controller;
    try {
      setUploadProgress(5);
      setUploadStatusText(`جاري رفع ألبوم (${files.length} ملفات)...`);
      const uploadedItems: Array<{ url: string; mediaType: 'image' | 'video' }> = [];
      for (let i = 0; i < files.length; i++) {
        if (controller.signal.aborted) {
          const abortErr = new Error('Upload aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const f = files[i];
        const res = await uploadMediaWithProgress(
          f,
          (pct) => {
            const totalPct = Math.round(((i + pct / 100) / files.length) * 100);
            setUploadProgress(totalPct);
          },
          { purpose: 'chat' },
          controller.signal
        );
        uploadedItems.push({
          url: res.url,
          mediaType: res.mediaType === 'video' ? 'video' : 'image'
        });
      }
      setUploadProgress(null);
      setUploadStatusText('');
      if (uploadedItems.length === 0) return;

      const clientTempId = generateClientTempId('msg');
      const isOnline = Boolean(socketRef.current && socketRef.current.connected);
      const caption = (roomComposerRef.current?.getText() || '').trim();
      const first = uploadedItems[0];
      const optimisticMsg: Message = {
        id: clientTempId,
        clientTempId,
        deliveryState: isOnline ? 'sending' : 'queued',
        room: currentUser.room,
        username: currentUser.username,
        displayName: currentUser.displayName || currentUser.username,
        avatarUrl: currentUser.avatarUrl,
        nameBannerUrl: currentUser.nameBannerUrl,
        flag: currentUser.flag,
        text: caption,
        mediaUrl: first.url,
        mediaType: first.mediaType,
        mediaAlbum: uploadedItems,
        time: 'الآن',
        timestamp: Date.now(),
        reactions: {},
        nameColor: settingNameColor || undefined,
        textColor: settingTextColor || undefined,
        nameGradient: currentUser.nameGradient || undefined,
        giftBadges: currentUser.giftBadges
      };
      const roomLimit = Math.max(1, messageRetentionLimitsRef.current?.roomMaxMessages || 200);
      setMessages((prev) => pruneMessagesByRoomLimit([...prev, optimisticMsg], roomLimit));
      emitResilientEvent(
        'chatMessage',
        {
          text: caption,
          mediaUrl: first.url,
          mediaType: first.mediaType,
          mediaAlbum: uploadedItems,
          clientTempId
        },
        clientTempId
      );
      roomComposerRef.current?.clear();
      setShowMediaPicker(false);
    } catch (err: unknown) {
      setUploadProgress(null);
      setUploadStatusText('');
      if (err instanceof Error && err.name === 'AbortError') {
        showToast('تم إلغاء رفع الألبوم', 'info');
      } else {
        showToast(err instanceof Error && err.message ? err.message : 'تعذر رفع الألبوم', 'error');
      }
    } finally {
      if (mainUploadAbortRef.current === controller) {
        mainUploadAbortRef.current = null;
      }
      e.target.value = '';
    }
  };

  return {
    toggleStarMessage,
    speakMessage,
    handleClearLocalChat,
    handleExportChat,
    handleLeaveCurrentRoom,
    handleDeleteChatMessage,
    handleReportChatMessage,
    handleSaveEditChatMessage,
    requestRoomSwitch,
    handleConfirmRoomPassword,
    handleSendMessage,
    handleInsertFormat,
    handleReactToMessage,
    handlePinChatMessage,
    handleUnpinChatMessage,
    handleSendSticker,
    handleSendBroadcastAlert,
    insertMention,
    handlePlayToneSequence,
    handleSendAlbumFiles
  };
}
