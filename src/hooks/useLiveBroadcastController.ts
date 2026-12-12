import { useEffect, useRef } from 'react';
import type React from 'react';
import type { Socket } from 'socket.io-client';
import confetti from '../utils/confetti';
import { sounds } from '../utils/soundEffects';
import { getEffectiveQualityProfile, reportLiveFrameBackpressure } from '../utils/networkQualityEngine';
import { pauseKeepAliveAudio, resumeKeepAliveAudio } from '../utils/connectionKeepAlive';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import type { AudioMeshManager } from '../utils/audioMesh';
import type { LiveBroadcastAudioManager } from '../utils/liveBroadcastMedia';
import type { ActiveCallState, IncomingCallData } from '../components/PrivateCallOverlay';
import type { FloatingMediaItem } from '../components/FloatingMediaPlayer';
import type { RoomLiveBroadcastState, User } from '../types/chat';

export interface LiveBroadcastControllerParams {
  socket: Socket | null;
  currentUser: User | null;
  currentUserRef: React.MutableRefObject<User | null>;
  activeRoomLiveBroadcast: RoomLiveBroadcastState | null;
  isBroadcastingLive: boolean;
  isWatchingLive: boolean;
  isLiveCameraOff: boolean;
  isLiveMicMuted: boolean;
  isLiveViewerMuted: boolean;
  isLiveScreenSharing: boolean;
  liveFacingMode: 'user' | 'environment';
  liveMediaStream: MediaStream | null;
  liveViewerCount: number;
  keepAlivePlayerEnabled: boolean;
  audioManager: AudioMeshManager | null;
  audioManagerRef: React.MutableRefObject<AudioMeshManager | null>;
  liveMediaStreamRef: React.MutableRefObject<MediaStream | null>;
  isLiveScreenSharingRef: React.MutableRefObject<boolean>;
  liveAudioManagerRef: React.MutableRefObject<LiveBroadcastAudioManager | null>;
  liveFrameIntervalRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  localLiveVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  captureLiveVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  liveCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  startingLiveRef: React.MutableRefObject<boolean>;
  floatingVideoStateRef: React.MutableRefObject<FloatingMediaItem | null>;
  activeCall: ActiveCallState | null;
  incomingCall: IncomingCallData | null;
  hasUserPermission: (user: User | null | undefined, permKey: string) => boolean;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  handleDropMic: () => void;
  setLiveFloatingReactions: React.Dispatch<React.SetStateAction<Array<{ id: string; emoji: string; left: number }>>>;
  setShowStartLiveConfirm: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveRemoteVideoFrame: React.Dispatch<React.SetStateAction<string | null>>;
  setLiveRemoteVideoStream: React.Dispatch<React.SetStateAction<MediaStream | null>>;
  setIsLiveViewerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveAudioBlocked: React.Dispatch<React.SetStateAction<boolean>>;
  setIsWatchingLive: React.Dispatch<React.SetStateAction<boolean>>;
  setIsBroadcastingLive: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveMinimized: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveCameraOff: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveMicMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveScreenSharing: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveMediaStream: React.Dispatch<React.SetStateAction<MediaStream | null>>;
  setLiveFacingMode: React.Dispatch<React.SetStateAction<'user' | 'environment'>>;
}

export function useLiveBroadcastController(params: LiveBroadcastControllerParams) {
  const {
    socket,
    currentUser,
    currentUserRef,
    activeRoomLiveBroadcast,
    isBroadcastingLive,
    isWatchingLive,
    isLiveCameraOff,
    isLiveMicMuted,
    isLiveViewerMuted,
    isLiveScreenSharing,
    liveFacingMode,
    liveMediaStream,
    liveViewerCount,
    keepAlivePlayerEnabled,
    audioManager,
    audioManagerRef,
    liveMediaStreamRef,
    isLiveScreenSharingRef,
    liveAudioManagerRef,
    liveFrameIntervalRef,
    localLiveVideoRef,
    captureLiveVideoRef,
    liveCanvasRef,
    startingLiveRef,
    floatingVideoStateRef,
    activeCall,
    incomingCall,
    hasUserPermission,
    showToast,
    handleDropMic,
    setLiveFloatingReactions,
    setShowStartLiveConfirm,
    setLiveRemoteVideoFrame,
    setLiveRemoteVideoStream,
    setIsLiveViewerMuted,
    setLiveAudioBlocked,
    setIsWatchingLive,
    setIsBroadcastingLive,
    setIsLiveMinimized,
    setIsLiveCameraOff,
    setIsLiveMicMuted,
    setIsLiveScreenSharing,
    setLiveMediaStream,
    setLiveFacingMode
  } = params;

  const floatingReactionTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const timers = floatingReactionTimersRef.current;
    return () => {
      timers.forEach((timerId) => clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const triggerFloatingReaction = (emoji: string) => {
    const id = `live-react-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const left = 15 + Math.random() * 70;
    setLiveFloatingReactions((prev) => [...prev.slice(-15), { id, emoji, left }]);
    const timerId = setTimeout(() => {
      floatingReactionTimersRef.current.delete(timerId);
      setLiveFloatingReactions((prev) => prev.filter((r) => r.id !== id));
    }, 2200);
    floatingReactionTimersRef.current.add(timerId);
  };

  const canCurrentUserStartLive = Boolean(
    currentUser &&
      (currentUser.role === 'hassan' ||
        hasUserPermission(currentUser, 'canStartLive'))
  );

  const handleWatchLiveBroadcast = () => {
    if (!currentUser || !activeRoomLiveBroadcast || isBroadcastingLive || isWatchingLive) return;
    const targetRoom = currentUser.room || 'الغرفة العامة';
    setLiveRemoteVideoFrame(null);
    setLiveRemoteVideoStream(null);
    setIsLiveViewerMuted(false);
    setLiveAudioBlocked(false);
    setIsWatchingLive(true);
    pauseKeepAliveAudio();
    liveAudioManagerRef.current?.startViewer(targetRoom, activeRoomLiveBroadcast.broadcasterId);
    socket?.emit('joinLiveViewer', { room: targetRoom });
  };

  const isBroadcastingActiveRef = useRef(false);

  const handleStopLiveBroadcast = () => {
    isBroadcastingActiveRef.current = false;
    const targetRoom = currentUserRef.current?.room || currentUser?.room || 'الغرفة العامة';
    const wasBroadcasting = isBroadcastingLive || Boolean(liveMediaStreamRef.current);
    const wasWatching = isWatchingLive;

    liveAudioManagerRef.current?.stop();

    if (liveFrameIntervalRef.current) {
      clearTimeout(liveFrameIntervalRef.current);
      clearInterval(liveFrameIntervalRef.current);
      liveFrameIntervalRef.current = null;
    }
    const activeStream = liveMediaStreamRef.current || liveMediaStream;
    if (activeStream) {
      activeStream.getTracks().forEach((track) => track.stop());
      liveMediaStreamRef.current = null;
      setLiveMediaStream(null);
    }
    setIsBroadcastingLive(false);
    setIsWatchingLive(false);
    setIsLiveMinimized(false);
    setIsLiveCameraOff(false);
    setIsLiveMicMuted(false);
    setIsLiveViewerMuted(false);
    setLiveAudioBlocked(false);
    setIsLiveScreenSharing(false);
    setLiveRemoteVideoFrame(null);
    setLiveRemoteVideoStream(null);

    if (wasBroadcasting) {
      socket?.emit('endLiveBroadcast', { room: targetRoom });
      showToast('تم إنهاء البث المباشر ⏹️', 'info');
    } else if (wasWatching) {
      socket?.emit('leaveLiveViewer', { room: targetRoom });
    }

    if (keepAlivePlayerEnabled && !floatingVideoStateRef.current && !mediaSessionManager.isCallModeActive()) {
      resumeKeepAliveAudio();
    }
  };

  const handleStartLiveBroadcast = async () => {
    if (!currentUser || !socket?.connected) {
      showToast('يجب أن تكون متصلاً بالسيرفر لبدء البث المباشر.', 'error');
      return;
    }
    if (!canCurrentUserStartLive) {
      setShowStartLiveConfirm(false);
      showToast('عفواً، صلاحية بدء البث المباشر غير متاحة لرتبتك الحالية.', 'error');
      return;
    }
    if (activeCall || incomingCall) {
      setShowStartLiveConfirm(false);
      sounds.playError();
      showToast('لا يمكنك بدء البث المباشر أثناء وجود مكالمة خاصة جارية 📞', 'error');
      return;
    }
    if (startingLiveRef.current || isBroadcastingLive) return;
    startingLiveRef.current = true;
    try {
      setShowStartLiveConfirm(false);
      if (isWatchingLive) {
        handleStopLiveBroadcast();
      }
      if (currentUser.micSlot !== null || audioManager?.isInVoice || audioManager?.localStream) {
        handleDropMic();
        await new Promise((resolve) => setTimeout(resolve, 180));
      }

      const initProf = getEffectiveQualityProfile();
      const videoConstraints: MediaTrackConstraints = {
        facingMode: liveFacingMode,
        width: { ideal: Math.max(160, initProf.liveVideoWidth) },
        height: { ideal: Math.max(120, initProf.liveVideoHeight) },
        frameRate: { ideal: Math.max(2, initProf.liveVideoMaxFps), max: 15 }
      };
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false
        });
      }

      const targetRoom = currentUser.room || 'الغرفة العامة';
      const ackRes = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: 'انتهت مهلة تأكيد بدء البث المباشر من السيرفر.' });
          }
        }, 5000);
        socket.emit(
          'startLiveBroadcast',
          {
            room: targetRoom,
            title: `بث مباشر 🔴 ${currentUser.displayName || currentUser.username}`
          },
          (res?: { ok?: boolean; error?: string }) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ ok: res?.ok !== false, error: res?.error });
          }
        );
      });

      if (!ackRes.ok) {
        stream.getTracks().forEach((t) => t.stop());
        showToast(ackRes.error || 'تعذر بدء البث المباشر حالياً.', 'error');
        return;
      }

      if (liveMediaStreamRef.current && liveMediaStreamRef.current !== stream) {
        liveMediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      setLiveRemoteVideoFrame(null);
      setIsLiveScreenSharing(false);
      liveMediaStreamRef.current = stream;
      setLiveMediaStream(stream);
      setIsBroadcastingLive(true);
      setIsWatchingLive(false);
      setIsLiveMinimized(false);
      setIsLiveCameraOff(false);
      setIsLiveMicMuted(false);

      pauseKeepAliveAudio();
      liveAudioManagerRef.current?.startBroadcaster(targetRoom, stream, false);

      if (localLiveVideoRef.current) {
        localLiveVideoRef.current.srcObject = stream;
        localLiveVideoRef.current.play().catch(() => {});
      }
      if (captureLiveVideoRef.current) {
        captureLiveVideoRef.current.srcObject = stream;
        captureLiveVideoRef.current.play().catch(() => {});
      }

      if (liveFrameIntervalRef.current) {
        clearTimeout(liveFrameIntervalRef.current);
        clearInterval(liveFrameIntervalRef.current);
      }
      isBroadcastingActiveRef.current = true;
      let lastLiveFrameData = '';
      let lastAppliedCamSig = `${initProf.effectiveMode}:${initProf.liveVideoWidth}x${initProf.liveVideoHeight}@${initProf.liveVideoMaxFps}`;
      const scheduleNextLiveFrame = () => {
        if (!isBroadcastingActiveRef.current) return;
        const profile = getEffectiveQualityProfile();
        const intervalMs = Math.max(66, Math.round(1000 / Math.max(2, profile.liveVideoMaxFps)));
        liveFrameIntervalRef.current = setTimeout(() => {
          if (!isBroadcastingActiveRef.current) return;
          const activeStream = liveMediaStreamRef.current;
          const video = captureLiveVideoRef.current || localLiveVideoRef.current;
          if (!activeStream || !activeStream.active) {
            // Keep timer alive across temporary camera-flip / screen-share track swaps
            scheduleNextLiveFrame();
            return;
          }
          const vidTrack = activeStream.getVideoTracks()[0];
          const liveProf = getEffectiveQualityProfile();
          const nextCamSig = `${liveProf.effectiveMode}:${liveProf.liveVideoWidth}x${liveProf.liveVideoHeight}@${liveProf.liveVideoMaxFps}`;
          if (vidTrack && !isLiveScreenSharingRef.current && nextCamSig !== lastAppliedCamSig) {
            lastAppliedCamSig = nextCamSig;
            vidTrack.applyConstraints({
              width: { ideal: Math.max(160, liveProf.liveVideoWidth) },
              height: { ideal: Math.max(120, liveProf.liveVideoHeight) },
              frameRate: { ideal: Math.max(2, liveProf.liveVideoMaxFps), max: 15 }
            }).catch(() => {});
          }
          const sockWithEngine = socket as unknown as {
            io?: { engine?: { transport?: { ws?: { bufferedAmount?: number }; socket?: { bufferedAmount?: number } } } };
            volatile?: { emit: (ev: string, data: unknown) => void };
          };
          const transportSock = sockWithEngine?.io?.engine?.transport?.ws || sockWithEngine?.io?.engine?.transport?.socket;
          const bufferedAmount = typeof transportSock?.bufferedAmount === 'number' ? transportSock.bufferedAmount : 0;
          if (bufferedAmount > 196 * 1024) {
            reportLiveFrameBackpressure(true);
            scheduleNextLiveFrame();
            return;
          }
          if (!liveAudioManagerRef.current?.isVideoFallbackNeeded()) {
            scheduleNextLiveFrame();
            return;
          }
          if (video && (!vidTrack || vidTrack.enabled) && video.videoWidth > 0 && video.videoHeight > 0 && !video.paused) {
            try {
              const targetW = liveProf.liveVideoWidth;
              const targetH = liveProf.liveVideoHeight;
              if (!liveCanvasRef.current) {
                liveCanvasRef.current = document.createElement('canvas');
              }
              if (liveCanvasRef.current.width !== targetW || liveCanvasRef.current.height !== targetH) {
                liveCanvasRef.current.width = targetW;
                liveCanvasRef.current.height = targetH;
              }
              const ctx = liveCanvasRef.current.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, targetW, targetH);
                let frameData = '';
                try {
                  frameData = liveCanvasRef.current.toDataURL('image/webp', liveProf.liveVideoQuality);
                  if (!frameData.startsWith('data:image/webp')) {
                    frameData = liveCanvasRef.current.toDataURL('image/jpeg', liveProf.liveVideoQuality);
                  }
                } catch {
                  frameData = liveCanvasRef.current.toDataURL('image/jpeg', liveProf.liveVideoQuality);
                }
                if (frameData && frameData !== lastLiveFrameData) {
                  lastLiveFrameData = frameData;
                  const payload = {
                    room: currentUserRef.current?.room || targetRoom,
                    frameData
                  };
                  if (sockWithEngine?.volatile?.emit) {
                    sockWithEngine.volatile.emit('liveVideoFrame', payload);
                  } else {
                    socket?.emit('liveVideoFrame', payload);
                  }
                }
              }
            } catch {}
          }
          scheduleNextLiveFrame();
        }, intervalMs);
      };
      scheduleNextLiveFrame();

      showToast('بدأ البث المباشر (فيديو وصوت) بنجاح 🔴 بثك الآن مباشر لجميع أعضاء الغرفة!', 'success');
      sounds.playCrownFanfare();
      confetti({ particleCount: 40, spread: 60 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      showToast('تعذر فتح الكاميرا للبث: ' + (msg || 'تحقق من أذونات المتصفح'), 'error');
    } finally {
      startingLiveRef.current = false;
    }
  };

  const handleToggleLiveCamera = () => {
    const activeStream = liveMediaStreamRef.current || liveMediaStream;
    if (activeStream) {
      const vidTrack = activeStream.getVideoTracks()[0];
      if (vidTrack) {
        vidTrack.enabled = !vidTrack.enabled;
        setIsLiveCameraOff(!vidTrack.enabled);
        showToast(vidTrack.enabled ? 'تم تفعيل الكاميرا 📷' : 'تم إيقاف الكاميرا مؤقتاً 🚫', 'info');
      }
    }
  };

  const handleToggleLiveMic = () => {
    const activeStream = liveMediaStreamRef.current || liveMediaStream;
    if (activeStream) {
      const audTrack = activeStream.getAudioTracks()[0];
      if (audTrack) {
        audTrack.enabled = !audTrack.enabled;
        const muted = !audTrack.enabled;
        setIsLiveMicMuted(muted);
        liveAudioManagerRef.current?.setBroadcasterMicMuted(muted);
        showToast(audTrack.enabled ? 'تم تفعيل صوت المايك 🎙️' : 'تم كتم المايك 🔇', 'info');
      }
    }
  };

  const liveMediaSyncRef = useRef<{
    onPlay: () => void;
    onPause: () => void;
    onStop: () => void;
  }>({
    onPlay: () => {},
    onPause: () => {},
    onStop: () => {}
  });

  useEffect(() => {
    liveMediaSyncRef.current = {
      onPlay: () => {
        if (isBroadcastingLive) {
          if (isLiveMicMuted) handleToggleLiveMic();
        } else if (isWatchingLive) {
          setIsLiveViewerMuted(false);
          liveAudioManagerRef.current?.setViewerMuted(false);
          setLiveAudioBlocked(false);
        }
      },
      onPause: () => {
        if (isBroadcastingLive) {
          if (!isLiveMicMuted) handleToggleLiveMic();
        } else if (isWatchingLive) {
          setIsLiveViewerMuted(true);
          liveAudioManagerRef.current?.setViewerMuted(true);
        }
      },
      onStop: () => {
        handleStopLiveBroadcast();
      }
    };
  });

  useEffect(() => {
    const isLiveActive = isBroadcastingLive || isWatchingLive;
    if (!isLiveActive) {
      const wasActiveLiveMedia = mediaSessionManager.getActiveMediaId() === 'active-live-broadcast';
      mediaSessionManager.deactivateMedia('active-live-broadcast');
      const isOnMic =
        (currentUser?.micSlot !== null && currentUser?.micSlot !== undefined) ||
        Boolean(audioManagerRef.current?.isInVoice);
      if (mediaSessionManager.isCallModeActive() && !activeCall && !incomingCall && !isOnMic) {
        mediaSessionManager.exitCallMode();
      }
      if (
        wasActiveLiveMedia &&
        keepAlivePlayerEnabled &&
        !floatingVideoStateRef.current &&
        !mediaSessionManager.isCallModeActive()
      ) {
        resumeKeepAliveAudio(false);
      }
      return;
    }

    mediaSessionManager.enterCallMode();

    const roomLabel = currentUser?.room || 'الغرفة العامة';
    const title = isBroadcastingLive
      ? `🔴 بثك المباشر الآن • ${roomLabel}`
      : activeRoomLiveBroadcast?.title || `🔴 بث مباشر • ${activeRoomLiveBroadcast?.broadcasterDisplayName || activeRoomLiveBroadcast?.broadcasterUsername || roomLabel}`;
    const artist = isBroadcastingLive
      ? isLiveMicMuted
        ? 'البث المباشر (المايك مكتوم 🔇)'
        : 'البث المباشر نشط بالصوت والصورة 🎙️'
      : isLiveViewerMuted
      ? 'مشاهدة البث المباشر (الصوت مكتوم 🔇)'
      : `تشاهد البث المباشر • ${liveViewerCount} يشاهدون 🔴`;
    const artworkUrl = isBroadcastingLive
      ? currentUser?.avatarUrl || '/pwa-192x192.png'
      : activeRoomLiveBroadcast?.broadcasterAvatar || '/pwa-192x192.png';
    const isPlaying = isBroadcastingLive ? !isLiveMicMuted : !isLiveViewerMuted;

    if (mediaSessionManager.getActiveMediaId() !== 'active-live-broadcast') {
      mediaSessionManager.activateMedia({
        id: 'active-live-broadcast',
        kind: 'call',
        title,
        artist,
        album: 'البث المباشر - شات حسان برو',
        artworkUrl,
        isPlaying,
        onPlay: () => liveMediaSyncRef.current.onPlay(),
        onPause: () => liveMediaSyncRef.current.onPause(),
        onStop: () => liveMediaSyncRef.current.onStop()
      });
    } else {
      mediaSessionManager.updateMediaState('active-live-broadcast', {
        title,
        artist,
        artworkUrl,
        isPlaying
      });
    }
  }, [
    isBroadcastingLive,
    isWatchingLive,
    isLiveMicMuted,
    isLiveViewerMuted,
    liveViewerCount,
    activeRoomLiveBroadcast?.title,
    activeRoomLiveBroadcast?.broadcasterUsername,
    activeRoomLiveBroadcast?.broadcasterDisplayName,
    activeRoomLiveBroadcast?.broadcasterAvatar,
    currentUser?.room,
    currentUser?.avatarUrl,
    currentUser?.micSlot,
    activeCall,
    incomingCall,
    keepAlivePlayerEnabled,
    audioManagerRef,
    floatingVideoStateRef
  ]);

  const handleFlipLiveCamera = async () => {
    const prevMode = liveFacingMode;
    const nextMode = prevMode === 'user' ? 'environment' : 'user';
    const oldStream = liveMediaStreamRef.current || liveMediaStream;
    if (!oldStream) return;

    const oldAudioTrack = oldStream.getAudioTracks().find((t) => t.readyState === 'live') || null;
    const flipProf = getEffectiveQualityProfile();
    const buildCamConstraints = (mode: 'user' | 'environment'): MediaStreamConstraints => ({
      video: {
        facingMode: mode,
        width: { ideal: Math.max(160, flipProf.liveVideoWidth) },
        height: { ideal: Math.max(120, flipProf.liveVideoHeight) },
        frameRate: { ideal: Math.max(2, flipProf.liveVideoMaxFps), max: 15 }
      },
      audio: oldAudioTrack ? false : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });

    const attachRestoredStream = (captured: MediaStream, nextFacing: 'user' | 'environment') => {
      oldStream.getVideoTracks().forEach((t) => {
        if (!captured.getVideoTracks().includes(t)) {
          try { t.stop(); } catch {}
        }
      });
      const finalStream = new MediaStream();
      captured.getVideoTracks().forEach((t) => {
        t.enabled = !isLiveCameraOff;
        finalStream.addTrack(t);
      });
      if (oldAudioTrack) {
        oldAudioTrack.enabled = !isLiveMicMuted;
        finalStream.addTrack(oldAudioTrack);
      } else {
        captured.getAudioTracks().forEach((t) => {
          t.enabled = !isLiveMicMuted;
          finalStream.addTrack(t);
        });
      }

      setLiveFacingMode(nextFacing);
      liveMediaStreamRef.current = finalStream;
      setLiveMediaStream(finalStream);
      liveAudioManagerRef.current?.updateBroadcasterStream(finalStream).catch(() => {});

      if (localLiveVideoRef.current) {
        localLiveVideoRef.current.srcObject = finalStream;
        localLiveVideoRef.current.play().catch(() => {});
      }
      if (captureLiveVideoRef.current) {
        captureLiveVideoRef.current.srcObject = finalStream;
        captureLiveVideoRef.current.play().catch(() => {});
      }
      setIsLiveScreenSharing(false);
    };

    try {
      const captured = await navigator.mediaDevices.getUserMedia(buildCamConstraints(nextMode));
      attachRestoredStream(captured, nextMode);
    } catch {
      // Mobile devices with exclusive camera hardware may require releasing current camera first
      oldStream.getVideoTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      try {
        const capturedAfterRelease = await navigator.mediaDevices.getUserMedia(buildCamConstraints(nextMode));
        attachRestoredStream(capturedAfterRelease, nextMode);
      } catch {
        showToast('تعذر تبديل الكاميرا — قد لا تتوفر كاميرا أخرى في جهازك.', 'error');
        try {
          const fallbackCam = await navigator.mediaDevices.getUserMedia(buildCamConstraints(prevMode));
          attachRestoredStream(fallbackCam, prevMode);
        } catch {}
      }
    }
  };

  const handleToggleLiveScreenShare = async () => {
    const oldStream = liveMediaStreamRef.current || liveMediaStream;
    if (!oldStream) return;
    const oldAudioTrack = oldStream.getAudioTracks().find((t) => t.readyState === 'live') || null;

    if (isLiveScreenSharing) {
      oldStream.getVideoTracks().forEach((t) => t.stop());
      try {
        const prof = getEffectiveQualityProfile();
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: liveFacingMode,
            width: { ideal: Math.max(160, prof.liveVideoWidth) },
            height: { ideal: Math.max(120, prof.liveVideoHeight) },
            frameRate: { ideal: Math.max(2, prof.liveVideoMaxFps), max: 15 }
          },
          audio: oldAudioTrack ? false : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        const finalStream = new MediaStream();
        camStream.getVideoTracks().forEach((t) => {
          t.enabled = !isLiveCameraOff;
          finalStream.addTrack(t);
        });
        if (oldAudioTrack) {
          oldAudioTrack.enabled = !isLiveMicMuted;
          finalStream.addTrack(oldAudioTrack);
        } else {
          camStream.getAudioTracks().forEach((t) => {
            t.enabled = !isLiveMicMuted;
            finalStream.addTrack(t);
          });
        }
        liveMediaStreamRef.current = finalStream;
        setLiveMediaStream(finalStream);
        setIsLiveScreenSharing(false);
        liveAudioManagerRef.current?.updateBroadcasterStream(finalStream).catch(() => {});
        if (localLiveVideoRef.current) {
          localLiveVideoRef.current.srcObject = finalStream;
          localLiveVideoRef.current.play().catch(() => {});
        }
        if (captureLiveVideoRef.current) {
          captureLiveVideoRef.current.srcObject = finalStream;
          captureLiveVideoRef.current.play().catch(() => {});
        }
        showToast('تمت العودة إلى بث الكاميرا 📷', 'info');
      } catch {
        setIsLiveScreenSharing(false);
        showToast('تعذر إعادة تشغيل الكاميرا، يرجى التحقق من الأذونات.', 'error');
      }
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      showToast('متصفحك الحالي لا يدعم مشاركة الشاشة أثناء البث.', 'error');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      oldStream.getVideoTracks().forEach((t) => t.stop());
      const finalStream = new MediaStream();
      finalStream.addTrack(screenTrack);
      if (oldAudioTrack) {
        oldAudioTrack.enabled = !isLiveMicMuted;
        finalStream.addTrack(oldAudioTrack);
      }

      screenTrack.onended = () => {
        setIsLiveScreenSharing(false);
        const currStream = liveMediaStreamRef.current;
        if (!currStream) return;
        const currAudio = currStream.getAudioTracks().find((t) => t.readyState === 'live') || null;
        const prof = getEffectiveQualityProfile();
        navigator.mediaDevices
          .getUserMedia({
            video: {
              facingMode: liveFacingMode,
              width: { ideal: Math.max(160, prof.liveVideoWidth) },
              height: { ideal: Math.max(120, prof.liveVideoHeight) },
              frameRate: { ideal: Math.max(2, prof.liveVideoMaxFps), max: 15 }
            },
            audio: false
          })
          .then((camStream) => {
            const restored = new MediaStream();
            camStream.getVideoTracks().forEach((t) => {
              t.enabled = true;
              restored.addTrack(t);
            });
            if (currAudio) restored.addTrack(currAudio);
            liveMediaStreamRef.current = restored;
            setLiveMediaStream(restored);
            setIsLiveCameraOff(false);
            liveAudioManagerRef.current?.updateBroadcasterStream(restored).catch(() => {});
            if (localLiveVideoRef.current) {
              localLiveVideoRef.current.srcObject = restored;
              localLiveVideoRef.current.play().catch(() => {});
            }
            if (captureLiveVideoRef.current) {
              captureLiveVideoRef.current.srcObject = restored;
              captureLiveVideoRef.current.play().catch(() => {});
            }
          })
          .catch(() => {});
      };

      liveMediaStreamRef.current = finalStream;
      setLiveMediaStream(finalStream);
      setIsLiveCameraOff(false);
      setIsLiveScreenSharing(true);
      liveAudioManagerRef.current?.updateBroadcasterStream(finalStream).catch(() => {});
      if (localLiveVideoRef.current) {
        localLiveVideoRef.current.srcObject = finalStream;
        localLiveVideoRef.current.play().catch(() => {});
      }
      if (captureLiveVideoRef.current) {
        captureLiveVideoRef.current.srcObject = finalStream;
        captureLiveVideoRef.current.play().catch(() => {});
      }
      showToast('تم تفعيل مشاركة الشاشة داخل البث المباشر 🖥️', 'success');
    } catch {
      showToast('تم إلغاء مشاركة الشاشة.', 'info');
    }
  };

  const handleSendLiveReaction = (emoji: string) => {
    if (!currentUser) return;
    socket?.emit('liveReaction', { room: currentUser.room || 'الغرفة العامة', emoji });
    triggerFloatingReaction(emoji);
  };

  return {
    triggerFloatingReaction,
    canCurrentUserStartLive,
    handleWatchLiveBroadcast,
    handleStartLiveBroadcast,
    handleStopLiveBroadcast,
    handleToggleLiveCamera,
    handleToggleLiveMic,
    handleFlipLiveCamera,
    handleToggleLiveScreenShare,
    handleSendLiveReaction
  };
}
