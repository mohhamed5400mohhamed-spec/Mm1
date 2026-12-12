import { useEffect, useRef } from 'react';
import type React from 'react';
import type { Socket } from 'socket.io-client';
import confetti from '../utils/confetti';
import { sounds } from '../utils/soundEffects';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { pauseKeepAliveAudio } from '../utils/connectionKeepAlive';
import type { AudioMeshManager, SharedMusicState, SmartIsolationStatus } from '../utils/audioMesh';
import type { ActiveCallState, IncomingCallData } from '../components/PrivateCallOverlay';
import type { MicSlot, User } from '../types/chat';

export interface VoiceMicControllerParams {
  socket: Socket | null;
  currentUser: User | null;
  currentUserRef: React.MutableRefObject<User | null>;
  audioManager: AudioMeshManager | null;
  audioManagerRef: React.MutableRefObject<AudioMeshManager | null>;
  micSlots: MicSlot[];
  sharedMusicState: SharedMusicState;
  smartIsolationStatus: SmartIsolationStatus;
  isBroadcastingLive: boolean;
  liveMediaStreamRef: React.MutableRefObject<MediaStream | null>;
  takingMicRef: React.MutableRefObject<boolean>;
  musicFileInputRef: React.MutableRefObject<HTMLInputElement | null>;
  activeCall: ActiveCallState | null;
  incomingCall: IncomingCallData | null;
  activeCallRef: React.MutableRefObject<ActiveCallState | null>;
  incomingCallRef: React.MutableRefObject<IncomingCallData | null>;
  userCanPullMic: boolean;
  openAppConfirm: (title: string, message: string, onConfirm: () => void) => void;
  onPullMic: (username: string) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  setPendingMicSlotForCheck: React.Dispatch<React.SetStateAction<number | null>>;
  setShowPreFlightMicModal: React.Dispatch<React.SetStateAction<boolean>>;
  setMicVolume: React.Dispatch<React.SetStateAction<number>>;
  setSharedMusicState: React.Dispatch<React.SetStateAction<SharedMusicState>>;
  setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
  setSmartIsolationStatus: React.Dispatch<React.SetStateAction<SmartIsolationStatus>>;
  setIsSpeakerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceAutoplayBlocked: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useVoiceMicController(params: VoiceMicControllerParams) {
  const {
    socket,
    currentUser,
    currentUserRef,
    audioManager,
    audioManagerRef,
    micSlots,
    sharedMusicState,
    smartIsolationStatus,
    isBroadcastingLive,
    liveMediaStreamRef,
    takingMicRef,
    musicFileInputRef,
    activeCall,
    incomingCall,
    activeCallRef,
    incomingCallRef,
    userCanPullMic,
    openAppConfirm,
    onPullMic,
    showToast,
    setPendingMicSlotForCheck,
    setShowPreFlightMicModal,
    setMicVolume,
    setSharedMusicState,
    setCurrentUser,
    setSmartIsolationStatus,
    setIsSpeakerMuted,
    setVoiceAutoplayBlocked
  } = params;

  const handleDropMic = () => {
    if (!socket || !currentUser) return;
    if (audioManager) {
      audioManager.dropMicSlot();
    } else {
      socket.emit('dropMic');
    }
    setMicVolume(0);
    mediaSessionManager.deactivateMedia('active-room-mic');
    if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
      mediaSessionManager.exitCallMode();
    }
    setSharedMusicState((prev) => ({
      ...prev,
      isActive: false,
      isPlaying: false,
      trackName: '',
      currentTime: 0,
      duration: 0
    }));
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            micSlot: null,
            isVoice: false,
            isMuted: Boolean(prev.isTextMuted || prev.isVoiceMutedByAdmin),
            isSpeaking: false
          }
        : null
    );
    sounds.playVoiceLeave();
    showToast('تم النزول من المايك بنجاح 👋', 'info');
  };

  const handleDropMicAndWait = async (settleMs = 150): Promise<void> => {
    const hadActiveMic = Boolean(
      audioManagerRef.current?.isInVoice ||
        audioManagerRef.current?.localStream ||
        currentUserRef.current?.micSlot !== null
    );
    handleDropMic();
    if (hadActiveMic && settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }
  };

  const handleToggleMicMuteUnified = () => {
    if (!currentUser) return;
    const mgr = audioManagerRef.current || audioManager;
    if (currentUser.isVoiceMutedByAdmin || mgr?.isAdminMuted) {
      sounds.playError();
      showToast('🔇 المايك مكتوم عنك من قبل الإدارة ولا يمكنك فتحه حالياً.', 'error');
      return;
    }
    const isMuted = mgr?.toggleMute() ?? false;
    setCurrentUser((prev) => (prev ? { ...prev, isMuted } : null));
    sounds.playToggleMute(isMuted);
    showToast(
      isMuted
        ? sharedMusicState.isActive
          ? 'تم كتم صوتك وإبقاء بث الموسيقى شغالاً 🎵🔇'
          : 'تم كتم صوت الميكروفون 🔇'
        : sharedMusicState.isActive
        ? 'تم تشغيل صوتك مع بث الموسيقى 🎙️🎵'
        : 'تم تشغيل المايك 🎙️',
      'info'
    );
  };

  const handleTakeMic = async (slotNumber: number, skipPreFlight = false) => {
    if (!audioManager || !socket || !currentUser) return;
    if (activeCallRef.current || activeCall || incomingCallRef.current || incomingCall) {
      sounds.playError();
      showToast('لديك مكالمة خاصة جارية حالياً، قم بإنهاء المكالمة أولاً للصعود إلى المايك 📞', 'error');
      return;
    }
    if (isBroadcastingLive || liveMediaStreamRef.current) {
      sounds.playError();
      showToast('أنت تبث لايف مباشر حالياً، قم بإنهاء البث المباشر أولاً للصعود إلى المايك 🔴', 'error');
      return;
    }

    const currentSlot = micSlots.find((s) => s.slotNumber === slotNumber);
    if (currentSlot?.user) {
      if (currentSlot.user.id === currentUser.id || currentSlot.user.username === currentUser.username) {
        handleToggleMicMuteUnified();
      } else {
        const canPull = (currentUser.role || '').trim().toLowerCase() === 'hassan' || userCanPullMic;
        if (canPull) {
          const occupiedUsername = currentSlot.user.username;
          openAppConfirm(
            'سحب المايك',
            `المايك مأخوذ من قبل [${occupiedUsername}]. هل تريد سحب المايك منه كإداري؟`,
            () => {
              onPullMic(occupiedUsername);
            }
          );
        } else {
          showToast(`المايك رقم ${slotNumber} مأخوذ من قبل ${currentSlot.user.username}`, 'info');
        }
      }
      return;
    }

    if (!skipPreFlight) {
      let alreadyChecked = false;
      try {
        alreadyChecked =
          localStorage.getItem('ch_mic_checked') === '1' ||
          sessionStorage.getItem('ch_mic_checked') === '1';
      } catch {}
      if (!alreadyChecked) {
        setPendingMicSlotForCheck(slotNumber);
        setShowPreFlightMicModal(true);
        return;
      }
    }

    if (takingMicRef.current) return;
    takingMicRef.current = true;
    try {
      // Yield background Keep-Alive carrier cleanly BEFORE opening hardware mic capture (prevents OS focus stutter)
      pauseKeepAliveAudio(false);
      mediaSessionManager.enterCallMode();

      const result = await audioManager.takeMicSlot(slotNumber);
      if (result.ok) {
        sounds.playVoiceJoin();
        showToast(`صعدت الآن إلى المايك رقم (${slotNumber}) 🎙️`, 'success');
        confetti({ particleCount: 30, spread: 50 });
      } else {
        if (currentUserRef.current?.micSlot === null) {
          mediaSessionManager.deactivateMedia('active-room-mic');
          if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
            mediaSessionManager.exitCallMode();
          }
        }
        if (result.error) {
          sounds.playError();
          showToast(result.error, 'error');
        }
      }
    } finally {
      takingMicRef.current = false;
    }
  };

  const handleOpenMusicPicker = () => {
    const mgr = audioManagerRef.current || audioManager;
    if (!currentUser || currentUser.micSlot === null || !mgr?.isInVoice) {
      sounds.playError();
      showToast('يجب الصعود على المايك أولاً لمشاركة صوت الموسيقى في الغرفة 🎙️', 'error');
      return;
    }
    if (currentUser.isVoiceMutedByAdmin || mgr.isAdminMuted) {
      sounds.playError();
      showToast('🔇 المايك مكتوم عنك من قبل الإدارة ولا يمكنك بث الموسيقى حالياً.', 'error');
      return;
    }
    if (musicFileInputRef.current) {
      musicFileInputRef.current.value = '';
      musicFileInputRef.current.click();
    }
  };

  const handleMusicFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const mgr = audioManagerRef.current || audioManager;
    if (!file || !mgr) return;
    const ok = await mgr.startSharedMusic(file);
    if (ok) {
      const st = mgr.getSharedMusicState();
      if (st.isPlaying) {
        showToast(`تم تشغيل وبث الأغنية للغرفة: ${st.trackName} 🎵`, 'success');
      } else {
        showToast('تم تحميل الأغنية — اضغط زر التشغيل ▶️ في نافذة التحكم لبدء البث', 'info');
      }
    }
  };

  const handleToggleSmartEchoIsolation = () => {
    const mgr = audioManagerRef.current || audioManager;
    const nextEnabled = !(mgr?.getSmartEchoIsolation() ?? smartIsolationStatus.enabled);
    mgr?.setSmartEchoIsolation(nextEnabled);
    setSmartIsolationStatus((prev) => ({ ...prev, enabled: nextEnabled }));
    sounds.playSuccess();
    showToast(
      nextEnabled
        ? 'تم تفعيل عزل الصوت الذكي 🛡️ — مسار المايك مفصول برمجياً عن الموسيقى لمنع الصدى والتكرار'
        : 'تم تعطيل عزل الصوت الذكي',
      nextEnabled ? 'success' : 'info'
    );
  };

  const handleToggleLocalMusicMonitorMute = () => {
    const mgr = audioManagerRef.current || audioManager;
    const nextMuted = !(mgr?.getLocalMusicMonitorMuted() ?? smartIsolationStatus.localMonitorMuted);
    mgr?.setLocalMusicMonitorMuted(nextMuted);
    setSmartIsolationStatus((prev) => ({ ...prev, localMonitorMuted: nextMuted }));
    showToast(
      nextMuted
        ? 'تم كتم سماعة هاتفك فقط 🔇 — البث للغرفة مستمر بصوت نقي دون أي صدى'
        : 'تم إعادة تشغيل سماع الموسيقى على سماعة هاتفك 🔊',
      'info'
    );
  };

  const micMediaSyncRef = useRef<{
    onPlay: () => void;
    onPause: () => void;
    onStop: () => void;
    onSeekTo: (t: number) => void;
  }>({
    onPlay: () => {},
    onPause: () => {},
    onStop: () => {},
    onSeekTo: () => {}
  });

  useEffect(() => {
    micMediaSyncRef.current = {
      onPlay: () => {
        const mgr = audioManagerRef.current;
        if (!mgr) return;
        const music = mgr.getSharedMusicState();
        if (music.isActive) {
          if (mgr.isAdminMuted || currentUser?.isVoiceMutedByAdmin) {
            mediaSessionManager.updateMediaState('active-room-mic', { isPlaying: false });
            showToast('🔇 المايك مكتوم عنك من قبل الإدارة ولا يمكنك تشغيل الموسيقى حالياً.', 'error');
            return;
          }
          if (!music.isPlaying) {
            mgr.toggleSharedMusicPause();
          }
        } else if (mgr.isMuted) {
          if (mgr.isAdminMuted || currentUser?.isVoiceMutedByAdmin) {
            mediaSessionManager.updateMediaState('active-room-mic', { isPlaying: false });
            showToast('🔇 المايك مكتوم عنك من قبل الإدارة ولا يمكنك فتحه حالياً.', 'error');
            return;
          }
          handleToggleMicMuteUnified();
        }
      },
      onPause: () => {
        const mgr = audioManagerRef.current;
        if (!mgr) return;
        const music = mgr.getSharedMusicState();
        if (music.isActive) {
          if (music.isPlaying) {
            mgr.toggleSharedMusicPause();
          }
        } else if (!mgr.isMuted) {
          handleToggleMicMuteUnified();
        }
      },
      onStop: () => {
        const mgr = audioManagerRef.current;
        if (mgr?.getSharedMusicState().isActive) {
          mgr.stopSharedMusic();
          showToast('تم إيقاف مشاركة الموسيقى وإغلاق المشغل 🎵', 'info');
        } else {
          handleDropMic();
        }
      },
      onSeekTo: (t: number) => {
        audioManagerRef.current?.seekSharedMusic(t);
      }
    };
  });

  const sharedMusicCurrentTimeRef = useRef(sharedMusicState.currentTime);
  useEffect(() => {
    sharedMusicCurrentTimeRef.current = sharedMusicState.currentTime;
  }, [sharedMusicState.currentTime]);

  useEffect(() => {
    const slot = currentUser?.micSlot ?? null;
    const mgr = audioManagerRef.current || audioManager;
    const micMuted = Boolean(currentUser?.isMuted ?? mgr?.isMuted);

    if (slot === null) {
      mediaSessionManager.deactivateMedia('active-room-mic');
      if (
        mediaSessionManager.isCallModeActive() &&
        !activeCall &&
        !incomingCall &&
        !isBroadcastingLive &&
        !liveMediaStreamRef.current &&
        mediaSessionManager.getActiveMediaId() !== 'active-live-broadcast'
      ) {
        mediaSessionManager.exitCallMode();
      }
      if (sharedMusicState.isActive) {
        mgr?.stopSharedMusic();
      }
      return;
    }

    mediaSessionManager.enterCallMode();

    const title = sharedMusicState.isActive
      ? `🎵 ${sharedMusicState.trackName}`
      : `🎙️ على المايك رقم (${slot})`;
    const artist = sharedMusicState.isActive
      ? `مايك (${slot}) • ${micMuted ? 'موسيقى فقط (المايك مكتوم) 🔇' : 'صوتك + الموسيقى معاً 🎙️'}`
      : `غرفة: ${currentUser?.room || 'الغرفة العامة'} • ${micMuted ? 'المايك مكتوم 🔇' : 'يبث صوتك الآن 🟢'}`;
    const duration =
      sharedMusicState.isActive && sharedMusicState.duration > 0 ? sharedMusicState.duration : undefined;
    const currentTime = sharedMusicState.isActive ? sharedMusicCurrentTimeRef.current : undefined;
    const isPlaying = sharedMusicState.isActive ? sharedMusicState.isPlaying : !micMuted;

    if (mediaSessionManager.getActiveMediaId() !== 'active-room-mic') {
      mediaSessionManager.activateMedia({
        id: 'active-room-mic',
        kind: 'call',
        title,
        artist,
        album: currentUser?.room || 'شات حسان برو',
        artworkUrl: currentUser?.avatarUrl || '/pwa-192x192.png',
        duration,
        currentTime,
        isPlaying,
        onPlay: () => micMediaSyncRef.current.onPlay(),
        onPause: () => micMediaSyncRef.current.onPause(),
        onStop: () => micMediaSyncRef.current.onStop(),
        onSeekTo: sharedMusicState.isActive ? (t) => micMediaSyncRef.current.onSeekTo(t) : undefined
      });
    } else {
      mediaSessionManager.updateMediaState('active-room-mic', {
        title,
        artist,
        album: currentUser?.room || 'شات حسان برو',
        artworkUrl: currentUser?.avatarUrl || '/pwa-192x192.png',
        duration,
        currentTime,
        isPlaying
      });
    }
  }, [
    currentUser?.micSlot,
    currentUser?.room,
    currentUser?.isMuted,
    currentUser?.avatarUrl,
    audioManager,
    audioManagerRef,
    sharedMusicState.isActive,
    sharedMusicState.isPlaying,
    sharedMusicState.trackName,
    sharedMusicState.duration,
    activeCall,
    incomingCall,
    isBroadcastingLive,
    liveMediaStreamRef
  ]);

  useEffect(() => {
    const slot = currentUser?.micSlot ?? null;
    if (slot === null || !sharedMusicState.isActive || !sharedMusicState.isPlaying) return;
    const timer = window.setInterval(() => {
      if (mediaSessionManager.getActiveMediaId() === 'active-room-mic') {
        mediaSessionManager.updateMediaState('active-room-mic', {
          currentTime: sharedMusicCurrentTimeRef.current,
          duration: sharedMusicState.duration > 0 ? sharedMusicState.duration : undefined,
          playbackRate: 1
        });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [currentUser?.micSlot, sharedMusicState.isActive, sharedMusicState.isPlaying, sharedMusicState.duration]);

  const handleToggleSpeaker = () => {
    if (!audioManager) return;
    const deaf = audioManager.toggleDeafen();
    setIsSpeakerMuted(deaf);
    if (!deaf) {
      setVoiceAutoplayBlocked(false);
    }
    sounds.playToggleMute(deaf);
    showToast(deaf ? 'تم كتم صوت الغرفة بالكامل 🔇' : 'تم تشغيل صوت الغرفة 🔊', 'info');
  };

  return {
    handleTakeMic,
    handleDropMic,
    handleDropMicAndWait,
    handleOpenMusicPicker,
    handleMusicFileSelected,
    handleToggleMicMuteUnified,
    handleToggleSmartEchoIsolation,
    handleToggleLocalMusicMonitorMute,
    handleToggleSpeaker
  };
}
