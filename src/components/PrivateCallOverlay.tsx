import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Phone,
  PhoneCall,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Minimize2,
  Maximize2,
  Lock,
  ShieldCheck,
  Key,
  CheckCircle2,
  X,
  SwitchCamera,
  MonitorUp,
  RefreshCw,
  AlertTriangle
} from 'lucide-react';
import { DEFAULT_AVATAR_SVG } from '../utils/avatarConstants';
import { getRuntimeIceServers, optimizeSdpForWeakNetworks, refreshIceServersFromApi } from '../utils/audioMesh';
import { getEffectiveQualityProfile, reportWebRtcNetworkHealth, subscribeQualityProfile } from '../utils/networkQualityEngine';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import type { Socket } from 'socket.io-client';
import { pauseKeepAliveAudio, resumeKeepAliveAudio, isKeepAliveAudioPlaying } from '../utils/connectionKeepAlive';
import { useEscapeKey } from '../utils/useEscapeKey';
import type { MediaDevicesWithDisplay } from '../types/domExtensions';

interface ExtendedRtpEncodingParameters extends RTCRtpEncodingParameters {
  scaleResolutionDownBy?: number;
}

interface ExtendedRtpSendParameters extends RTCRtpSendParameters {
  degradationPreference?: 'maintain-framerate' | 'maintain-resolution' | 'balanced';
}

export interface CallPartner {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  flag?: string;
}

export interface IncomingCallData {
  callId: string;
  fromUser: CallPartner;
  callType: 'audio' | 'video';
}

export interface ActiveCallState {
  sessionKey?: string;
  callId: string;
  partner: CallPartner;
  callType: 'audio' | 'video';
  isInitiator: boolean;
  acceptedByPeer?: boolean;
}

export interface CallSignalData {
  callId?: string;
  type?: string;
  enabled?: boolean;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  [key: string]: unknown;
}

export interface QueuedCallSignal {
  fromId: string;
  fromUsername?: string;
  data: CallSignalData;
}

interface PrivateCallOverlayProps {
  socket?: Socket | null;
  incomingCall: IncomingCallData | null;
  activeCall: ActiveCallState | null;
  onAcceptIncoming: () => void;
  onRejectIncoming: () => void;
  onEndActiveCall: (duration: number) => void;
  consumeEarlySignals?: () => QueuedCallSignal[];
  onSignalListenerChange?: (attached: boolean) => void;
}

function translateMediaError(err: unknown): string {
  const name = (err as { name?: string })?.name || '';
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'يلزم فتح الشات عبر رابط HTTPS آمن لتشغيل المايك والكاميرا';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'تم رفض إذن المايك أو الكاميرا — فعّل الأذونات من إعدادات المتصفح';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'لم يتم العثور على ميكروفون أو كاميرا متصلة بهذا الجهاز';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'الميكروفون أو الكاميرا مستخدمة حالياً في تطبيق أو نافذة أخرى';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'إعدادات الكاميرا المطلوبة غير مدعومة على هذا الجهاز';
  }
  return 'تعذر الوصول إلى الميكروفون أو الكاميرا في هذا المتصفح';
}

async function acquireCallMedia(callType: 'audio' | 'video'): Promise<{
  stream: MediaStream | null;
  notice: string | null;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      notice:
        typeof window !== 'undefined' && !window.isSecureContext
          ? 'يلزم فتح الشات عبر HTTPS لتشغيل الميكروفون والكاميرا'
          : 'هذا المتصفح لا يدعم مكالمات الصوت والفيديو المباشرة'
    };
  }

  const profile = getEffectiveQualityProfile();
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };

  if (callType === 'video') {
    const attempts: Array<{ constraints: MediaStreamConstraints; downgradedNotice?: string }> = [
      {
        constraints: {
          audio: audioConstraints,
          video: {
            facingMode: { ideal: 'user' },
            width: { ideal: profile.privateCallMaxWidth },
            height: { ideal: profile.privateCallMaxHeight },
            frameRate: { ideal: profile.privateCallMaxFps }
          }
        }
      },
      {
        constraints: {
          audio: audioConstraints,
          video: { facingMode: 'user' }
        }
      },
      {
        constraints: {
          audio: true,
          video: true
        }
      },
      {
        constraints: {
          audio: audioConstraints,
          video: false
        },
        downgradedNotice: 'تعذر تشغيل الكاميرا — تم المتابعة بالصوت فقط (يمكنك رؤية الطرف الآخر)'
      },
      {
        constraints: {
          audio: true,
          video: false
        },
        downgradedNotice: 'تعذر تشغيل الكاميرا — تم المتابعة بالصوت فقط'
      }
    ];

    let lastErr: unknown = null;
    for (const attempt of attempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
        return { stream, notice: attempt.downgradedNotice || null };
      } catch (err) {
        lastErr = err;
      }
    }
    return { stream: null, notice: translateMediaError(lastErr) };
  }

  const audioAttempts: MediaStreamConstraints[] = [
    { audio: audioConstraints, video: false },
    { audio: true, video: false }
  ];
  let lastErr: unknown = null;
  for (const constraints of audioAttempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return { stream, notice: null };
    } catch (err) {
      lastErr = err;
    }
  }
  return { stream: null, notice: translateMediaError(lastErr) };
}

export const PrivateCallOverlay: React.FC<PrivateCallOverlayProps> = ({
  socket,
  incomingCall,
  activeCall,
  onAcceptIncoming,
  onRejectIncoming,
  onEndActiveCall,
  consumeEarlySignals,
  onSignalListenerChange
}) => {
  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoDisabled, setIsVideoDisabled] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [callStatus, setCallStatus] = useState<'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'fallback' | 'failed'>('ringing');
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [hasLocalVideo, setHasLocalVideo] = useState(false);
  const [remoteVideoDisabled, setRemoteVideoDisabled] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [showSecurityModal, setShowSecurityModal] = useState(false);
  useEscapeKey(showSecurityModal, () => setShowSecurityModal(false));
  const [dtlsFingerprint, setDtlsFingerprint] = useState<string>('');
  const [dtlsEmojiCode, setDtlsEmojiCode] = useState<string>('');
  const [cameraFacingMode, setCameraFacingMode] = useState<'user' | 'environment'>('user');
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [pcReadyToken, setPcReadyToken] = useState(0);
  const [callQualityInfo, setCallQualityInfo] = useState<{
    mode: 'high' | 'balanced' | 'weak';
    rttMs: number | null;
    lossPct: number | null;
  }>(() => ({
    mode: getEffectiveQualityProfile().effectiveMode,
    rttMs: null,
    lossPct: null
  }));

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingSignalsRef = useRef<QueuedCallSignal[]>([]);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());
  const offerSentRef = useRef(false);
  const iceRestartAttemptsRef = useRef(0);
  const disconnectGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectingStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasKeepAlivePlayingRef = useRef(false);
  const ringtoneAudioRef = useRef<AudioContext | null>(null);
  const ringtoneIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isMutedRef = useRef(isMuted);
  const isSpeakerMutedRef = useRef(isSpeakerMuted);
  const isScreenSharingRef = useRef(isScreenSharing);
  const preScreenShareFacingRef = useRef<'user' | 'environment'>('user');
  const isOverlayMountedRef = useRef(true);
  const pcmFallbackActiveRef = useRef(false);
  const pcmCapCtxRef = useRef<AudioContext | null>(null);
  const pcmCapProcRef = useRef<ScriptProcessorNode | null>(null);
  const pcmCapSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmPlayCtxRef = useRef<AudioContext | null>(null);
  const pcmNextPlayTimeRef = useRef(0);
  const pcmCapAccumRef = useRef<Float32Array[]>([]);
  const pcmCapAccumLenRef = useRef(0);
  const pcmHangoverRef = useRef(0);
  const lastAppliedCallVideoSigRef = useRef<string>('');

  // Stable live refs so callId / partner.id reconciliation NEVER tears down getUserMedia or RTCPeerConnection
  const activeCallRef = useRef<ActiveCallState | null>(activeCall);
  const serverCallIdRef = useRef<string>(activeCall?.callId || '');
  const partnerIdRef = useRef<string>(activeCall?.partner?.id || '');
  const partnerUsernameRef = useRef<string>((activeCall?.partner?.username || '').trim().toLowerCase());
  const activeSessionIdentity = activeCall ? (activeCall.sessionKey || activeCall.callId) : null;
  const consumeEarlySignalsRef = useRef(consumeEarlySignals);
  const onSignalListenerChangeRef = useRef(onSignalListenerChange);

  useEffect(() => {
    consumeEarlySignalsRef.current = consumeEarlySignals;
    onSignalListenerChangeRef.current = onSignalListenerChange;
  }, [consumeEarlySignals, onSignalListenerChange]);

  useEffect(() => {
    isOverlayMountedRef.current = true;
    return () => {
      isOverlayMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    activeCallRef.current = activeCall;
    if (activeCall?.callId) {
      serverCallIdRef.current = activeCall.callId;
    }
    if (activeCall?.partner?.id) {
      partnerIdRef.current = activeCall.partner.id;
    }
    if (activeCall?.partner?.username) {
      partnerUsernameRef.current = activeCall.partner.username.trim().toLowerCase();
    }
  }, [activeCall]);

  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing;
  }, [isScreenSharing]);

  const applyAdaptiveCallParameters = useCallback(
    (
      pc: RTCPeerConnection | null,
      callType: 'audio' | 'video',
      stats?: { rttMs: number | null; lossPct: number | null }
    ) => {
      const profile = getEffectiveQualityProfile();
      setCallQualityInfo((prev) => {
        const nextRtt = stats ? stats.rttMs : prev.rttMs;
        const nextLoss = stats ? stats.lossPct : prev.lossPct;
        if (prev.mode === profile.effectiveMode && prev.rttMs === nextRtt && prev.lossPct === nextLoss) {
          return prev;
        }
        return { mode: profile.effectiveMode, rttMs: nextRtt, lossPct: nextLoss };
      });

      if (!pc || (pc.signalingState as string) === 'closed') return;
      const audioBps = Math.max(10000, Math.min(64000, profile.privateCallAudioBitrateKbps * 1000));
      const videoBps = Math.max(80000, Math.min(950000, profile.privateCallVideoMaxKbps * 1000));

      if (callType === 'video' && !isScreenSharingRef.current) {
        const nextVideoSig = `${profile.privateCallMaxWidth}x${profile.privateCallMaxHeight}@${profile.privateCallMaxFps}`;
        if (lastAppliedCallVideoSigRef.current !== nextVideoSig) {
          lastAppliedCallVideoSigRef.current = nextVideoSig;
          const videoTrack = localStreamRef.current?.getVideoTracks()?.[0];
          if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
            videoTrack
              .applyConstraints({
                width: { ideal: profile.privateCallMaxWidth },
                height: { ideal: profile.privateCallMaxHeight },
                frameRate: { ideal: profile.privateCallMaxFps }
              })
              .catch(() => {});
          }
        }
      }

      pc.getSenders().forEach((sender) => {
        if (!sender.track) return;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          if (sender.track.kind === 'audio') {
            params.encodings[0].maxBitrate = audioBps;
            sender.setParameters(params).catch(() => {});
          } else if (sender.track.kind === 'video' && callType === 'video') {
            params.encodings[0].maxBitrate = videoBps;
            params.encodings[0].maxFramerate = profile.privateCallMaxFps;
            (params.encodings[0] as ExtendedRtpEncodingParameters).scaleResolutionDownBy = 1;
            (params as ExtendedRtpSendParameters).degradationPreference = 'maintain-framerate';
            sender.setParameters(params).catch(() => {});
          }
        } catch {}
      });
    },
    []
  );

  const unlockCallAudio = async () => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = isSpeakerMutedRef.current;
      try {
        await remoteAudioRef.current.play();
        setAudioPlaybackBlocked(false);
      } catch {
        setAudioPlaybackBlocked(true);
      }
    }
    if (remoteVideoRef.current && remoteStreamRef.current && remoteStreamRef.current.getVideoTracks().length > 0) {
      remoteVideoRef.current.muted = true;
      remoteVideoRef.current.play().catch(() => {});
    }
  };

  // Sync speaker mute strictly to remote audio element (remote video stays muted to avoid double-audio echo)
  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = isSpeakerMuted;
      if (!isSpeakerMuted && remoteAudioRef.current.paused && remoteAudioRef.current.srcObject) {
        remoteAudioRef.current.play().then(() => setAudioPlaybackBlocked(false)).catch(() => setAudioPlaybackBlocked(true));
      }
    }
  }, [isSpeakerMuted]);

  const isVideoCallOpen = Boolean(activeCall && activeCall.callType === 'video');

  // Re-attach video streams cleanly whenever overlay restores from minimize or camera toggles back on
  useEffect(() => {
    if (!isVideoCallOpen || isMinimized) return;
    if (!isVideoDisabled && localVideoRef.current && localStreamRef.current) {
      if (localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      localVideoRef.current.muted = true;
      localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current && remoteStreamRef.current.getVideoTracks().length > 0) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      remoteVideoRef.current.muted = true;
      remoteVideoRef.current.play().catch(() => {});
    }
  }, [isMinimized, isVideoDisabled, activeSessionIdentity, isVideoCallOpen, hasRemoteVideo]);

  const stopRingtone = useCallback(() => {
    if (ringtoneIntervalRef.current) {
      clearInterval(ringtoneIntervalRef.current);
      ringtoneIntervalRef.current = null;
    }
    if (ringtoneAudioRef.current) {
      try {
        ringtoneAudioRef.current.close();
      } catch {}
      ringtoneAudioRef.current = null;
    }
  }, []);

  const startRingtone = useCallback(() => {
    stopRingtone();
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      ringtoneAudioRef.current = ctx;

      const playBeep = () => {
        const activeCtx = ringtoneAudioRef.current;
        if (!activeCtx || activeCtx.state === 'closed') return;
        if (activeCtx.state === 'suspended') {
          void activeCtx.resume().catch(() => {});
          if ((activeCtx.state as string) === 'suspended') return;
        }
        try {
          const osc = activeCtx.createOscillator();
          const gain = activeCtx.createGain();
          osc.connect(gain);
          gain.connect(activeCtx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(440, activeCtx.currentTime);
          osc.frequency.setValueAtTime(480, activeCtx.currentTime + 0.1);
          gain.gain.setValueAtTime(0.08, activeCtx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, activeCtx.currentTime + 0.8);
          osc.start();
          osc.stop(activeCtx.currentTime + 0.8);
        } catch {}
      };

      if (ctx.state === 'suspended') {
        void ctx.resume().then(() => playBeep()).catch(() => {});
      } else {
        playBeep();
      }
      ringtoneIntervalRef.current = setInterval(playBeep, 2400);
    } catch {
      // AudioContext could be blocked by autoplay policies
    }
  }, [stopRingtone]);

  const shouldRing = Boolean(incomingCall || (activeCall && callStatus === 'ringing'));

  // Play synthetic pleasant ringtone while incoming call or initiator still waiting for peer accept
  useEffect(() => {
    if (!shouldRing) {
      stopRingtone();
      return;
    }
    startRingtone();
    const handleGestureResume = () => {
      const ctx = ringtoneAudioRef.current;
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', handleGestureResume, { passive: true });
    window.addEventListener('keydown', handleGestureResume);
    return () => {
      window.removeEventListener('pointerdown', handleGestureResume);
      window.removeEventListener('keydown', handleGestureResume);
      stopRingtone();
    };
  }, [shouldRing, startRingtone, stopRingtone]);

  const stopPcmFallback = useCallback(() => {
    pcmFallbackActiveRef.current = false;
    pcmNextPlayTimeRef.current = 0;
    pcmCapAccumRef.current = [];
    pcmCapAccumLenRef.current = 0;
    pcmHangoverRef.current = 0;
    if (pcmCapProcRef.current) {
      try { pcmCapProcRef.current.disconnect(); } catch {}
      pcmCapProcRef.current.onaudioprocess = null;
      pcmCapProcRef.current = null;
    }
    if (pcmCapSourceRef.current) {
      try { pcmCapSourceRef.current.disconnect(); } catch {}
      pcmCapSourceRef.current = null;
    }
    if (pcmCapCtxRef.current) {
      try { void pcmCapCtxRef.current.close(); } catch {}
      pcmCapCtxRef.current = null;
    }
    if (pcmPlayCtxRef.current) {
      try { void pcmPlayCtxRef.current.close(); } catch {}
      pcmPlayCtxRef.current = null;
    }
  }, []);

  const startPcmFallback = useCallback(
    (notifyPeer = true) => {
      const liveCall = activeCallRef.current;
      if (!liveCall || !socket || pcmFallbackActiveRef.current) return;
      pcmFallbackActiveRef.current = true;
      pcmCapAccumRef.current = [];
      pcmCapAccumLenRef.current = 0;
      pcmHangoverRef.current = 0;
      setCallStatus('fallback');
      setMediaError('تم تفعيل مسار الصوت الاحتياطي عبر الخادم لضمان استمرارية المكالمة 🔄');

      if (notifyPeer) {
        socket.emit('pmCallSignal', {
          toId: partnerIdRef.current || liveCall.partner.id,
          toUsername: liveCall.partner.username,
          data: {
            callId: serverCallIdRef.current || liveCall.callId,
            type: 'pcm-fallback-start'
          }
        });
      }

      const stream = localStreamRef.current;
      if (!stream || stream.getAudioTracks().length === 0) return;

      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        // Use device default sample rate (avoids NotSupportedError on Safari/iOS) and downsample to 16kHz below
        const capCtx = new AudioCtx();
        if (capCtx.state === 'suspended') {
          void capCtx.resume().catch(() => {});
        }
        pcmCapCtxRef.current = capCtx;
        const src = capCtx.createMediaStreamSource(stream);
        pcmCapSourceRef.current = src;
        const proc = capCtx.createScriptProcessor(4096, 1, 1);
        pcmCapProcRef.current = proc;

        const targetRate = 16000;
        const inputRate = capCtx.sampleRate || 16000;
        const ratio = inputRate / targetRate;
        const chunkWindowSamples = Math.round(inputRate * 0.16);
        const silentGain = capCtx.createGain();
        silentGain.gain.value = 0;

        proc.onaudioprocess = (ev) => {
          if (!pcmFallbackActiveRef.current || isMutedRef.current || !socket.connected) return;
          const activeNow = activeCallRef.current;
          if (!activeNow) return;
          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          pcmCapAccumRef.current.push(copy);
          pcmCapAccumLenRef.current += copy.length;
          if (pcmCapAccumLenRef.current < chunkWindowSamples) return;

          const merged = new Float32Array(pcmCapAccumLenRef.current);
          let pos = 0;
          for (const seg of pcmCapAccumRef.current) {
            merged.set(seg, pos);
            pos += seg.length;
          }
          pcmCapAccumRef.current = [];
          pcmCapAccumLenRef.current = 0;

          let maxAmp = 0;
          for (let i = 0; i < merged.length; i += 4) {
            const abs = Math.abs(merged[i]);
            if (abs > maxAmp) maxAmp = abs;
          }
          if (maxAmp > 0.0015) {
            pcmHangoverRef.current = 2;
          } else if (pcmHangoverRef.current > 0) {
            pcmHangoverRef.current -= 1;
          } else {
            return;
          }

          const outLen = Math.max(1, Math.floor(merged.length / ratio));
          const pcm16 = new Int16Array(outLen);
          for (let i = 0; i < outLen; i++) {
            const startIdx = Math.min(merged.length - 1, Math.floor(i * ratio));
            const endIdx = Math.min(merged.length, Math.max(startIdx + 1, Math.floor((i + 1) * ratio)));
            let acc = 0;
            for (let j = startIdx; j < endIdx; j++) acc += merged[j];
            const clamped = Math.max(-1, Math.min(1, acc / (endIdx - startIdx)));
            pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
          }
          const bytes = new Uint8Array(pcm16.buffer);
          let binary = '';
          const chunkSize = 0x4000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          socket.emit('pmCallAudioChunk', {
            callId: serverCallIdRef.current || activeNow.callId,
            sampleRate: targetRate,
            pcmBase64: btoa(binary)
          });
        };

        src.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(capCtx.destination);
      } catch {}
    },
    [socket]
  );

  const cleanupPeerAndMedia = useCallback(() => {
    offerSentRef.current = false;
    iceRestartAttemptsRef.current = 0;
    pendingIceCandidatesRef.current = [];
    pendingSignalsRef.current = [];
    signalChainRef.current = Promise.resolve();
    lastAppliedCallVideoSigRef.current = '';
    stopPcmFallback();
    if (disconnectGraceTimerRef.current) {
      clearTimeout(disconnectGraceTimerRef.current);
      disconnectGraceTimerRef.current = null;
    }
    if (connectingStallTimerRef.current) {
      clearTimeout(connectingStallTimerRef.current);
      connectingStallTimerRef.current = null;
    }
    setHasRemoteVideo(false);
    setRemoteVideoDisabled(false);
    setDtlsFingerprint('');
    setDtlsEmojiCode('');
    setMediaError(null);
    setAudioPlaybackBlocked(false);
    setIsScreenSharing(false);
    if (pcRef.current) {
      try {
        pcRef.current.ontrack = null;
        pcRef.current.onicecandidate = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    setHasLocalVideo(false);
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((track) => track.stop());
      remoteStreamRef.current = null;
    }
    if (remoteAudioStreamRef.current) {
      remoteAudioStreamRef.current.getTracks().forEach((track) => track.stop());
      remoteAudioStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
  }, [stopPcmFallback]);

  const triggerIceRestartOffer = useCallback(
    async (pc: RTCPeerConnection) => {
      const currentCall = activeCallRef.current;
      if (!currentCall || !socket || (pc.signalingState as string) === 'closed') return;
      try {
        let restartOffer = await pc.createOffer({ iceRestart: true });
        if (restartOffer.sdp) {
          restartOffer = {
            type: restartOffer.type,
            sdp: optimizeSdpForWeakNetworks(restartOffer.sdp, getEffectiveQualityProfile().privateCallAudioBitrateKbps)
          };
        }
        await pc.setLocalDescription(restartOffer);
        socket.emit('pmCallSignal', {
          toId: partnerIdRef.current || currentCall.partner.id,
          toUsername: currentCall.partner.username,
          data: {
            callId: serverCallIdRef.current || currentCall.callId,
            type: 'offer',
            sdp: pc.localDescription
          }
        });
      } catch {}
    },
    [socket]
  );

  const handleManualReconnect = () => {
    const pc = pcRef.current;
    const currentCall = activeCallRef.current;
    if (!pc || !currentCall || !socket) return;
    iceRestartAttemptsRef.current = 0;
    setCallStatus('reconnecting');
    if (currentCall.isInitiator) {
      void triggerIceRestartOffer(pc);
    } else {
      socket.emit('pmCallSignal', {
        toId: partnerIdRef.current || currentCall.partner.id,
        toUsername: currentCall.partner.username,
        data: {
          callId: serverCallIdRef.current || currentCall.callId,
          type: 'ice-restart-request'
        }
      });
    }
  };

  // Sequential signal processor so concurrent candidates/offers never race
  const processIncomingSignal = useCallback(
    (pc: RTCPeerConnection, payload: QueuedCallSignal) => {
      signalChainRef.current = signalChainRef.current
        .then(async () => {
          if (pcRef.current !== pc || (pc.signalingState as string) === 'closed') return;
          const currentCall = activeCallRef.current;
          if (!currentCall) return;
          const { fromId, fromUsername, data } = payload;
          if (!data) return;

          if (!currentCall.isInitiator && data.callId) {
            serverCallIdRef.current = data.callId;
          }

          if (data.type === 'video-state') {
            setRemoteVideoDisabled(!data.enabled);
            return;
          }

          if (data.type === 'pcm-fallback-start') {
            startPcmFallback(false);
            return;
          }

          if (data.type === 'ice-restart-request') {
            if (currentCall.isInitiator) {
              setCallStatus('reconnecting');
              await triggerIceRestartOffer(pc);
            }
            return;
          }

          if (data.type === 'offer' && data.sdp) {
            setCallStatus((prev) => (prev === 'connected' || prev === 'fallback' ? prev : 'connecting'));
            if (pc.signalingState === 'have-local-offer') {
              try {
                await pc.setLocalDescription({ type: 'rollback' });
              } catch {}
            }
            await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
            for (const cand of pendingIceCandidatesRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            pendingIceCandidatesRef.current = [];
            let answer = await pc.createAnswer();
            if (pcRef.current !== pc || (pc.signalingState as string) === 'closed') return;
            if (answer.sdp) {
              answer = {
                type: answer.type,
                sdp: optimizeSdpForWeakNetworks(answer.sdp, getEffectiveQualityProfile().privateCallAudioBitrateKbps)
              };
            }
            await pc.setLocalDescription(answer);
            socket?.emit('pmCallSignal', {
              toId: fromId || partnerIdRef.current || currentCall.partner.id,
              toUsername: fromUsername || currentCall.partner.username,
              data: {
                callId: data.callId || serverCallIdRef.current || currentCall.callId,
                type: 'answer',
                sdp: pc.localDescription
              }
            });
          } else if (data.type === 'answer' && data.sdp) {
            if (pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
              for (const cand of pendingIceCandidatesRef.current) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
              }
              pendingIceCandidatesRef.current = [];
            }
          } else if (data.type === 'candidate' && data.candidate) {
            if (pc.remoteDescription && pc.remoteDescription.type) {
              await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
            } else {
              pendingIceCandidatesRef.current.push(data.candidate);
            }
          }
        })
        .catch((err) => {
          console.warn('Error handling pmCallSignal:', err);
        });
    },
    [socket, startPcmFallback, triggerIceRestartOffer]
  );

  // Call duration timer (ticks once connected or in fallback audio mode)
  useEffect(() => {
    if (!activeCall || (callStatus !== 'connected' && callStatus !== 'fallback')) return;
    const interval = setInterval(() => {
      setCallDuration((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [activeCall, callStatus]);

  // Coordinate mobile OS audio focus (pause background keep-alive audio during active private call)
  useEffect(() => {
    if (!activeSessionIdentity) return;
    wasKeepAlivePlayingRef.current = isKeepAliveAudioPlaying();
    mediaSessionManager.enterCallMode();
    if (wasKeepAlivePlayingRef.current) {
      pauseKeepAliveAudio();
    }
    return () => {
      const isOnMic = mediaSessionManager.getActiveMediaId() === 'active-room-mic';
      if (!isOnMic) {
        mediaSessionManager.exitCallMode();
      }
      if (
        wasKeepAlivePlayingRef.current &&
        !isOnMic &&
        !mediaSessionManager.isCallModeActive() &&
        (!mediaSessionManager.getActiveMediaKind() ||
          mediaSessionManager.getActiveMediaKind() === 'keepalive')
      ) {
        resumeKeepAliveAudio();
      }
    };
  }, [activeSessionIdentity]);

  // WebRTC PeerConnection + Media lifecycle (keyed ONLY on stable call session identity, never server callId reconciliation!)
  useEffect(() => {
    const currentCall = activeCallRef.current;
    if (!activeSessionIdentity || !currentCall) {
      setCallDuration(0);
      setCallStatus('ringing');
      cleanupPeerAndMedia();
      return;
    }

    let cancelled = false;
    const callType = currentCall.callType;
    setCallDuration(0);
    setIsMuted(false);
    setIsVideoDisabled(false);
    setIsMinimized(false);
    setCallStatus(currentCall.isInitiator && !currentCall.acceptedByPeer ? 'ringing' : 'connecting');

    const setupConnection = async () => {
      try {
        const [{ stream, notice }] = await Promise.all([
          acquireCallMedia(callType),
          refreshIceServersFromApi().catch(() => {})
        ]);

        if (cancelled) {
          stream?.getTracks().forEach((t) => t.stop());
          return;
        }

        if (notice) {
          setMediaError(notice);
        } else {
          setMediaError(null);
        }

        if (stream) {
          localStreamRef.current = stream;
          setHasLocalVideo(stream.getVideoTracks().length > 0);
          if (localVideoRef.current && callType === 'video' && stream.getVideoTracks().length > 0) {
            localVideoRef.current.srcObject = stream;
            localVideoRef.current.muted = true;
            localVideoRef.current.play().catch(() => {});
          }
        } else {
          setHasLocalVideo(false);
        }

        const pc = new RTCPeerConnection(getRuntimeIceServers());
        pcRef.current = pc;

        if (stream) {
          stream.getTracks().forEach((track) => {
            pc.addTrack(track, stream);
          });
        }
        // Always ensure proper recvonly transceivers if mic/camera wasn't opened locally
        if (!stream || stream.getAudioTracks().length === 0) {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }
        if (callType === 'video' && (!stream || stream.getVideoTracks().length === 0)) {
          pc.addTransceiver('video', { direction: 'recvonly' });
        }

        const remoteStream = new MediaStream();
        remoteStreamRef.current = remoteStream;
        const persistentAudioStream = new MediaStream();
        remoteAudioStreamRef.current = persistentAudioStream;

        const attachRemotePlayback = () => {
          if (remoteStream.getVideoTracks().length > 0) {
            setHasRemoteVideo(true);
            if (remoteVideoRef.current) {
              if (remoteVideoRef.current.srcObject !== remoteStream) {
                remoteVideoRef.current.srcObject = remoteStream;
              }
              remoteVideoRef.current.muted = true;
              remoteVideoRef.current.play().catch(() => {});
            }
          }
          const audioTracks = remoteStream.getAudioTracks();
          if (remoteAudioRef.current && audioTracks.length > 0) {
            let audioAdded = false;
            audioTracks.forEach((at) => {
              if (!persistentAudioStream.getTracks().some((t) => t.id === at.id)) {
                persistentAudioStream.addTrack(at);
                audioAdded = true;
              }
            });
            const needsAttach = remoteAudioRef.current.srcObject !== persistentAudioStream;
            if (needsAttach) {
              remoteAudioRef.current.srcObject = persistentAudioStream;
            }
            remoteAudioRef.current.muted = isSpeakerMutedRef.current;
            if (needsAttach || audioAdded || remoteAudioRef.current.paused) {
              remoteAudioRef.current
                .play()
                .then(() => setAudioPlaybackBlocked(false))
                .catch(() => setAudioPlaybackBlocked(true));
            }
          }
        };

        pc.ontrack = (event) => {
          const incomingStream = event.streams?.[0];
          if (incomingStream) {
            incomingStream.getTracks().forEach((t) => {
              if (!remoteStream.getTracks().some((et) => et.id === t.id)) {
                remoteStream.addTrack(t);
              }
            });
          } else if (event.track) {
            if (!remoteStream.getTracks().some((et) => et.id === event.track.id)) {
              remoteStream.addTrack(event.track);
            }
          }

          if (event.track) {
            event.track.onmute = () => {
              if (event.track.kind === 'video') {
                setHasRemoteVideo(false);
              }
            };
            event.track.onunmute = () => {
              if (event.track.kind === 'video') {
                setRemoteVideoDisabled(false);
              }
              attachRemotePlayback();
            };
            event.track.onended = () => {
              if (remoteStream.getVideoTracks().every((t) => t.readyState === 'ended')) {
                setHasRemoteVideo(false);
              }
            };
          }

          attachRemotePlayback();
        };

        pc.onicecandidate = (event) => {
          const liveCall = activeCallRef.current;
          if (event.candidate && socket && liveCall) {
            socket.emit('pmCallSignal', {
              toId: partnerIdRef.current || liveCall.partner.id,
              toUsername: liveCall.partner.username,
              data: {
                callId: serverCallIdRef.current || liveCall.callId,
                type: 'candidate',
                candidate: event.candidate
              }
            });
          }
        };

        const syncIceAndConnectionState = async () => {
          if (cancelled || pcRef.current !== pc || (pc.signalingState as string) === 'closed') return;
          const ice = pc.iceConnectionState;
          const conn = pc.connectionState;
          const liveCall = activeCallRef.current;
          if (!liveCall) return;

          if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
            if (disconnectGraceTimerRef.current) {
              clearTimeout(disconnectGraceTimerRef.current);
              disconnectGraceTimerRef.current = null;
            }
            if (connectingStallTimerRef.current) {
              clearTimeout(connectingStallTimerRef.current);
              connectingStallTimerRef.current = null;
            }
            if (pcmFallbackActiveRef.current) {
              stopPcmFallback();
              setMediaError(null);
            }
            iceRestartAttemptsRef.current = 0;
            setCallStatus('connected');
            applyAdaptiveCallParameters(pc, liveCall.callType);
            if (remoteAudioRef.current && remoteAudioRef.current.paused && remoteAudioRef.current.srcObject && !isSpeakerMutedRef.current) {
              remoteAudioRef.current.play().then(() => setAudioPlaybackBlocked(false)).catch(() => setAudioPlaybackBlocked(true));
            }
            return;
          }

          if (ice === 'failed' || conn === 'failed') {
            if (disconnectGraceTimerRef.current) {
              clearTimeout(disconnectGraceTimerRef.current);
              disconnectGraceTimerRef.current = null;
            }
            if (connectingStallTimerRef.current) {
              clearTimeout(connectingStallTimerRef.current);
              connectingStallTimerRef.current = null;
            }
            if (socket && iceRestartAttemptsRef.current < 3) {
              iceRestartAttemptsRef.current += 1;
              setCallStatus('reconnecting');
              if (liveCall.isInitiator) {
                await triggerIceRestartOffer(pc);
              } else {
                socket.emit('pmCallSignal', {
                  toId: partnerIdRef.current || liveCall.partner.id,
                  toUsername: liveCall.partner.username,
                  data: {
                    callId: serverCallIdRef.current || liveCall.callId,
                    type: 'ice-restart-request'
                  }
                });
              }
            } else if (socket && socket.connected && liveCall.acceptedByPeer) {
              startPcmFallback(true);
            } else {
              setCallStatus('failed');
            }
            return;
          }

          if (ice === 'disconnected' || conn === 'disconnected') {
            setCallStatus('reconnecting');
            if (!disconnectGraceTimerRef.current && socket) {
              disconnectGraceTimerRef.current = setTimeout(() => {
                disconnectGraceTimerRef.current = null;
                const latestCall = activeCallRef.current;
                if (
                  !cancelled &&
                  latestCall &&
                  pcRef.current === pc &&
                  (pc.iceConnectionState === 'disconnected' || pc.connectionState === 'disconnected')
                ) {
                  if (iceRestartAttemptsRef.current < 3) {
                    iceRestartAttemptsRef.current += 1;
                    if (latestCall.isInitiator) {
                      void triggerIceRestartOffer(pc);
                    } else {
                      socket.emit('pmCallSignal', {
                        toId: partnerIdRef.current || latestCall.partner.id,
                        toUsername: latestCall.partner.username,
                        data: {
                          callId: serverCallIdRef.current || latestCall.callId,
                          type: 'ice-restart-request'
                        }
                      });
                    }
                  } else if (socket.connected && latestCall.acceptedByPeer) {
                    startPcmFallback(true);
                  } else {
                    setCallStatus('failed');
                  }
                }
              }, 5000);
            }
          }
        };

        pc.oniceconnectionstatechange = () => {
          void syncIceAndConnectionState();
        };
        pc.onconnectionstatechange = () => {
          void syncIceAndConnectionState();
        };

        // Drain any signals that arrived while getUserMedia / ICE fetch were in progress
        if (pendingSignalsRef.current.length > 0) {
          const buffered = pendingSignalsRef.current.splice(0, pendingSignalsRef.current.length);
          buffered.forEach((sig) => {
            processIncomingSignal(pc, sig);
          });
        }

        // Notify offer sender hook that PC is ready
        setPcReadyToken((n) => n + 1);
      } catch (err) {
        console.warn('WebRTC initialization failed:', err);
        setMediaError('تعذر تهيئة اتصال WebRTC المباشر');
        setCallStatus('failed');
      }
    };

    void setupConnection();

    const unsubQuality = subscribeQualityProfile(() => {
      const liveCall = activeCallRef.current;
      if (liveCall) {
        applyAdaptiveCallParameters(pcRef.current, liveCall.callType);
      }
    });

    const statsInterval = setInterval(async () => {
      const pc = pcRef.current;
      const liveCall = activeCallRef.current;
      if (!pc || !liveCall || (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed')) {
        return;
      }
      try {
        const report = await pc.getStats();
        let rttMs: number | null = null;
        let packetsReceived = 0;
        let packetsLost = 0;
        let remoteFraction = null as number | null;
        let activeTransportId: string | null = null;
        const transports = new Map<string, Record<string, unknown>>();
        const certs = new Map<string, string>();
        report.forEach((stat: Record<string, unknown>) => {
          if (stat.type === 'candidate-pair' && (stat.nominated || stat.state === 'succeeded')) {
            if (typeof stat.currentRoundTripTime === 'number') {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
            if (stat.transportId) activeTransportId = String(stat.transportId);
          } else if (stat.type === 'transport') {
            transports.set(String(stat.id), stat);
          } else if (stat.type === 'inbound-rtp') {
            if (typeof stat.packetsReceived === 'number') packetsReceived += stat.packetsReceived;
            if (typeof stat.packetsLost === 'number' && stat.packetsLost > 0) packetsLost += stat.packetsLost;
          } else if (stat.type === 'remote-inbound-rtp' && typeof stat.fractionLost === 'number') {
            remoteFraction = Math.max(remoteFraction ?? 0, stat.fractionLost * 100);
          } else if (stat.type === 'certificate' && typeof stat.fingerprint === 'string') {
            certs.set(String(stat.id), stat.fingerprint);
          }
        });
        const certFingerprints: string[] = [];
        const activeTransport = activeTransportId ? transports.get(activeTransportId) : null;
        if (activeTransport) {
          const localFp = activeTransport.localCertificateId ? certs.get(String(activeTransport.localCertificateId)) : undefined;
          const remoteFp = activeTransport.remoteCertificateId ? certs.get(String(activeTransport.remoteCertificateId)) : undefined;
          if (localFp) certFingerprints.push(localFp);
          if (remoteFp) certFingerprints.push(remoteFp);
        }
        if (certFingerprints.length > 0) {
          const sorted = [...certFingerprints].sort();
          const joined = sorted.join('|');
          setDtlsFingerprint(sorted[0].slice(0, 47));
          const EMOJI_PALETTE = ['🦅', '🛡️', '🔐', '💎', '🌟', '🔥', '🦁', '👑', '⚡', '🌙', '🌊', '🕊️', '🎯', '🧭', '🔑', '🏆'];
          let h = 2166136261;
          for (let i = 0; i < joined.length; i++) {
            h ^= joined.charCodeAt(i);
            h = Math.imul(h, 16777619);
          }
          const emojis = [0, 1, 2, 3].map((idx) => EMOJI_PALETTE[((h >>> (idx * 4)) & 0x0f) % EMOJI_PALETTE.length]);
          setDtlsEmojiCode(emojis.join(' '));
        }
        const lossPct =
          packetsReceived + packetsLost > 0
            ? Number(((packetsLost / (packetsReceived + packetsLost)) * 100).toFixed(1))
            : remoteFraction !== null
              ? Number((remoteFraction as number).toFixed(1))
              : null;

        if (rttMs !== null || lossPct !== null) {
          reportWebRtcNetworkHealth({ rttMs, packetLossPct: lossPct });
        }
        applyAdaptiveCallParameters(pc, liveCall.callType, { rttMs, lossPct });
      } catch {}
    }, 2500);

    return () => {
      cancelled = true;
      unsubQuality();
      clearInterval(statsInterval);
      cleanupPeerAndMedia();
    };
  }, [activeSessionIdentity, socket, applyAdaptiveCallParameters, cleanupPeerAndMedia, processIncomingSignal, startPcmFallback, stopPcmFallback, triggerIceRestartOffer]);

  // Trigger SDP offer from initiator once peer accepts call AND pc is ready (zero premature 2.5s timeout!)
  useEffect(() => {
    const liveCall = activeCallRef.current;
    if (!liveCall || !socket || !liveCall.isInitiator || !liveCall.acceptedByPeer || offerSentRef.current) {
      return;
    }

    const pc = pcRef.current;
    if (!pc || (pc.signalingState as string) === 'closed') {
      // Peer has already accepted while local media/ICE setup is finishing; pcReadyToken will re-run this effect!
      setCallStatus((prev) => (prev === 'ringing' ? 'connecting' : prev));
      return;
    }

    let cancelled = false;
    offerSentRef.current = true;
    setCallStatus((prev) => (prev === 'connected' ? 'connected' : 'connecting'));

    const sendInitialOffer = async () => {
      try {
        let offer = await pc.createOffer();
        if (cancelled || pcRef.current !== pc || (pc.signalingState as string) === 'closed') return;
        if (offer.sdp) {
          offer = {
            type: offer.type,
            sdp: optimizeSdpForWeakNetworks(offer.sdp, getEffectiveQualityProfile().privateCallAudioBitrateKbps)
          };
        }
        await pc.setLocalDescription(offer);
        socket.emit('pmCallSignal', {
          toId: partnerIdRef.current || liveCall.partner.id,
          toUsername: liveCall.partner.username,
          data: {
            callId: serverCallIdRef.current || liveCall.callId,
            type: 'offer',
            sdp: pc.localDescription
          }
        });
      } catch (err) {
        offerSentRef.current = false;
        console.warn('Failed to create/send call offer:', err);
        setCallStatus('failed');
      }
    };

    void sendInitialOffer();
    return () => {
      cancelled = true;
    };
  }, [activeSessionIdentity, activeCall?.acceptedByPeer, pcReadyToken, socket]);

  // Receive SDP offer / answer / ICE candidates via pmCallSignal (queues early signals until PC ready)
  useEffect(() => {
    if (!socket || !activeSessionIdentity) return;

    const handleSignal = ({ fromId, fromUsername, data }: { fromId: string; fromUsername?: string; data: Record<string, unknown> }) => {
      if (!data) return;

      const byUsername =
        Boolean(fromUsername && partnerUsernameRef.current) &&
        fromUsername!.trim().toLowerCase() === partnerUsernameRef.current;
      const bySocketId = Boolean(fromId && partnerIdRef.current && fromId === partnerIdRef.current);
      if (!byUsername && !bySocketId) {
        return;
      }

      // Sync latest partner socket ID if partner reconnected smoothly
      if (byUsername && fromId && fromId !== partnerIdRef.current) {
        partnerIdRef.current = fromId;
      }

      const incomingCallId = data.callId ? String(data.callId) : '';
      const activeServerCallId = serverCallIdRef.current;
      if (incomingCallId && activeServerCallId && incomingCallId !== activeServerCallId) {
        // Ignore stale signals from an older call unless we haven't received server callId yet as initiator
        if (!(activeCallRef.current?.isInitiator && activeServerCallId.startsWith('call-local-'))) {
          return;
        }
        serverCallIdRef.current = incomingCallId;
      }

      const pc = pcRef.current;
      if (!pc) {
        pendingSignalsRef.current.push({ fromId, fromUsername, data });
        return;
      }

      processIncomingSignal(pc, { fromId, fromUsername, data });
    };

    const handleAudioChunk = ({ callId: chunkCallId, fromUsername, sampleRate, pcmBase64 }: { callId?: string; fromUsername?: string; sampleRate?: number; pcmBase64?: string }) => {
      if (!pcmBase64 || isSpeakerMutedRef.current) return;
      const activeNow = activeCallRef.current;
      if (!activeNow) return;
      if (chunkCallId && serverCallIdRef.current && String(chunkCallId) !== serverCallIdRef.current) return;
      if (fromUsername && partnerUsernameRef.current && fromUsername.trim().toLowerCase() !== partnerUsernameRef.current) return;
      if (!pcmFallbackActiveRef.current) {
        startPcmFallback(false);
      }
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!pcmPlayCtxRef.current) {
          pcmPlayCtxRef.current = new AudioCtx();
          pcmNextPlayTimeRef.current = pcmPlayCtxRef.current.currentTime + 0.05;
        }
        const ctx = pcmPlayCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const bin = atob(pcmBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const pcm16 = new Int16Array(bytes.buffer);
        if (pcm16.length === 0) return;
        const rate = Number(sampleRate) > 4000 && Number(sampleRate) <= 48000 ? Number(sampleRate) : 16000;
        const buffer = ctx.createBuffer(1, pcm16.length, rate);
        const chan = buffer.getChannelData(0);
        for (let i = 0; i < pcm16.length; i++) {
          chan[i] = pcm16[i] / 32768;
        }
        const now = ctx.currentTime;
        const prev = pcmNextPlayTimeRef.current || 0;
        if (prev > now + 0.75) return;

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const startAt = Math.max(now + 0.02, prev);
        const endAt = startAt + buffer.duration;
        if (typeof ctx.createGain === 'function') {
          const env = ctx.createGain();
          const fadeSec = Math.min(0.004, Math.max(0.001, buffer.duration * 0.1));
          if (typeof env.gain?.setValueAtTime === 'function' && typeof env.gain?.linearRampToValueAtTime === 'function') {
            env.gain.setValueAtTime(0.001, startAt);
            env.gain.linearRampToValueAtTime(1.0, startAt + fadeSec);
            env.gain.setValueAtTime(1.0, Math.max(startAt + fadeSec, endAt - fadeSec));
            env.gain.linearRampToValueAtTime(0.001, endAt);
          } else {
            env.gain.value = 1.0;
          }
          src.connect(env);
          env.connect(ctx.destination);
        } else {
          src.connect(ctx.destination);
        }
        src.start(startAt);
        pcmNextPlayTimeRef.current = endAt;
      } catch {}
    };

    socket.on('pmCallSignal', handleSignal);
    socket.on('pmCallAudioChunk', handleAudioChunk);
    onSignalListenerChangeRef.current?.(true);
    // Drain any signals buffered in App before PrivateCallOverlay finished mounting
    const earlyNow = consumeEarlySignalsRef.current ? consumeEarlySignalsRef.current() : [];
    earlyNow.forEach((sig) => handleSignal(sig));
    return () => {
      onSignalListenerChangeRef.current?.(false);
      socket.off('pmCallSignal', handleSignal);
      socket.off('pmCallAudioChunk', handleAudioChunk);
    };
  }, [socket, activeSessionIdentity, processIncomingSignal, startPcmFallback]);

  // Connecting stall watchdog: if ICE stalls in connecting/reconnecting for >20s after peer accept, auto-recover
  useEffect(() => {
    if (connectingStallTimerRef.current) {
      clearTimeout(connectingStallTimerRef.current);
      connectingStallTimerRef.current = null;
    }
    const liveCall = activeCallRef.current;
    if (!activeSessionIdentity || !liveCall?.acceptedByPeer || !socket) return;
    if (callStatus !== 'connecting' && callStatus !== 'reconnecting') return;

    connectingStallTimerRef.current = setTimeout(() => {
      connectingStallTimerRef.current = null;
      const pc = pcRef.current;
      const latestCall = activeCallRef.current;
      if (!pc || !latestCall || (pc.signalingState as string) === 'closed') return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed' || pc.connectionState === 'connected') {
        return;
      }
      if (iceRestartAttemptsRef.current < 3) {
        iceRestartAttemptsRef.current += 1;
        setCallStatus('reconnecting');
        if (latestCall.isInitiator) {
          void triggerIceRestartOffer(pc);
        } else {
          socket.emit('pmCallSignal', {
            toId: partnerIdRef.current || latestCall.partner.id,
            toUsername: latestCall.partner.username,
            data: {
              callId: serverCallIdRef.current || latestCall.callId,
              type: 'ice-restart-request'
            }
          });
        }
      } else if (socket.connected && latestCall.acceptedByPeer) {
        startPcmFallback(true);
      } else {
        setCallStatus('failed');
      }
    }, 20000);

    return () => {
      if (connectingStallTimerRef.current) {
        clearTimeout(connectingStallTimerRef.current);
        connectingStallTimerRef.current = null;
      }
    };
  }, [activeSessionIdentity, activeCall?.acceptedByPeer, callStatus, socket, startPcmFallback, triggerIceRestartOffer]);

  const publishVideoTrackWithRenegotiation = useCallback(
    async (newTrack: MediaStreamTrack) => {
      const pc = pcRef.current;
      if (!pc || (pc.signalingState as string) === 'closed') return;
      const videoTransceiver = pc.getTransceivers().find(
        (tr) => tr.receiver?.track?.kind === 'video' || tr.sender?.track?.kind === 'video'
      );
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video') || videoTransceiver?.sender;
      const wasSending = Boolean(
        videoTransceiver && (videoTransceiver.direction === 'sendrecv' || videoTransceiver.direction === 'sendonly')
      );

      if (sender) {
        await sender.replaceTrack(newTrack).catch(() => {});
      } else {
        try {
          pc.addTransceiver(newTrack, {
            direction: 'sendrecv',
            streams: localStreamRef.current ? [localStreamRef.current] : []
          });
        } catch {}
      }

      if (videoTransceiver && !wasSending) {
        try {
          videoTransceiver.direction = 'sendrecv';
        } catch {}
      }

      if (!wasSending && socket && activeCallRef.current && pc.signalingState === 'stable') {
        try {
          let offer = await pc.createOffer();
          if (offer.sdp) {
            offer = {
              type: offer.type,
              sdp: optimizeSdpForWeakNetworks(offer.sdp, getEffectiveQualityProfile().privateCallAudioBitrateKbps)
            };
          }
          await pc.setLocalDescription(offer);
          socket.emit('pmCallSignal', {
            toId: partnerIdRef.current || activeCallRef.current.partner.id,
            toUsername: activeCallRef.current.partner.username,
            data: {
              callId: serverCallIdRef.current || activeCallRef.current.callId,
              type: 'offer',
              sdp: pc.localDescription
            }
          });
        } catch {}
      }
    },
    [socket]
  );

  const toggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => {
          t.enabled = !next;
        });
      }
      return next;
    });
  };

  const toggleVideo = () => {
    const videoTracks = localStreamRef.current?.getVideoTracks() || [];
    if (videoTracks.length === 0) {
      setMediaError('الكاميرا غير متاحة على هذا الجهاز حالياً');
      return;
    }
    setIsVideoDisabled((prev) => {
      const next = !prev;
      videoTracks.forEach((t) => {
        t.enabled = !next;
      });
      const liveCall = activeCallRef.current;
      if (socket && liveCall) {
        socket.emit('pmCallSignal', {
          toId: partnerIdRef.current || liveCall.partner.id,
          toUsername: liveCall.partner.username,
          data: {
            callId: serverCallIdRef.current || liveCall.callId,
            type: 'video-state',
            enabled: !next
          }
        });
      }
      return next;
    });
  };

  const acquireCameraStreamForFacing = useCallback(async (facing: 'user' | 'environment'): Promise<MediaStream | null> => {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const prof = getEffectiveQualityProfile();
    const camAttempts: MediaStreamConstraints[] = [
      {
        video: {
          facingMode: { ideal: facing },
          width: { ideal: prof.privateCallMaxWidth },
          height: { ideal: prof.privateCallMaxHeight },
          frameRate: { ideal: prof.privateCallMaxFps }
        }
      },
      { video: { facingMode: { ideal: facing } } },
      { video: { facingMode: facing } },
      { video: true }
    ];
    for (const c of camAttempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(c);
      } catch {}
    }
    return null;
  }, []);

  const restoreCameraTrack = useCallback(
    async (facing: 'user' | 'environment'): Promise<boolean> => {
      const expectedSession = activeCallRef.current?.sessionKey || activeCallRef.current?.callId;
      const newCamStream = await acquireCameraStreamForFacing(facing);
      const newTrack = newCamStream?.getVideoTracks()[0];
      if (!newTrack) {
        newCamStream?.getTracks().forEach((t) => t.stop());
        return false;
      }
      const currentSession = activeCallRef.current?.sessionKey || activeCallRef.current?.callId;
      if (!isOverlayMountedRef.current || !expectedSession || currentSession !== expectedSession || !localStreamRef.current) {
        newCamStream?.getTracks().forEach((t) => t.stop());
        return false;
      }
      const oldTracks = localStreamRef.current.getVideoTracks();
      oldTracks.forEach((t) => {
        try { t.stop(); } catch {}
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current.addTrack(newTrack);
      await publishVideoTrackWithRenegotiation(newTrack);
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      setHasLocalVideo(localStreamRef.current.getVideoTracks().length > 0);
      setCameraFacingMode(facing);
      setIsScreenSharing(false);
      setMediaError(null);
      return true;
    },
    [acquireCameraStreamForFacing, publishVideoTrackWithRenegotiation]
  );

  const flipCamera = async () => {
    if (!activeCall || activeCall.callType !== 'video' || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = cameraFacingMode === 'user' ? 'environment' : 'user';
    const restored = await restoreCameraTrack(nextFacing);
    if (!restored) {
      setMediaError('تعذر تبديل الكاميرا على هذا الجهاز.');
    }
  };

  const stopScreenShareAndRestore = useCallback(async () => {
    setIsScreenSharing(false);
    // Stop active screen-share video tracks immediately before trying to re-open camera
    if (localStreamRef.current) {
      const staleTracks = localStreamRef.current.getVideoTracks();
      staleTracks.forEach((t) => {
        try { t.onended = null; } catch {}
        try { t.stop(); } catch {}
        localStreamRef.current?.removeTrack(t);
      });
    }
    const restored = await restoreCameraTrack(preScreenShareFacingRef.current);
    if (!restored) {
      setHasLocalVideo(false);
      setIsVideoDisabled(true);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      const pc = pcRef.current;
      if (pc && (pc.signalingState as string) !== 'closed') {
        pc.getSenders().forEach((sender) => {
          if (sender.track?.kind === 'video') {
            void sender.replaceTrack(null).catch(() => {});
          }
        });
      }
      const liveCall = activeCallRef.current;
      if (socket && liveCall) {
        socket.emit('pmCallSignal', {
          toId: partnerIdRef.current || liveCall.partner.id,
          toUsername: liveCall.partner.username,
          data: {
            callId: serverCallIdRef.current || liveCall.callId,
            type: 'video-state',
            enabled: false
          }
        });
      }
      setMediaError('تعذر استعادة الكاميرا بعد إيقاف مشاركة الشاشة — تم إغلاق الفيديو مؤقتاً.');
    }
  }, [restoreCameraTrack, socket]);

  const toggleScreenShare = async () => {
    if (!activeCall || activeCall.callType !== 'video') return;
    if (isScreenSharing) {
      await stopScreenShareAndRestore();
      return;
    }
    const mediaDevices = navigator.mediaDevices as MediaDevicesWithDisplay | undefined;
    if (!mediaDevices?.getDisplayMedia) {
      setMediaError('مشاركة الشاشة غير مدعومة في هذا المتصفح.');
      return;
    }
    try {
      preScreenShareFacingRef.current = cameraFacingMode;
      const screenStream: MediaStream = await mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) return;
      if (!isOverlayMountedRef.current || !localStreamRef.current) {
        screenStream.getTracks().forEach((t) => t.stop());
        return;
      }
      screenTrack.onended = () => {
        void stopScreenShareAndRestore();
      };
      const oldTracks = localStreamRef.current.getVideoTracks();
      oldTracks.forEach((t) => {
        try { t.stop(); } catch {}
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current.addTrack(screenTrack);
      await publishVideoTrackWithRenegotiation(screenTrack);
      if (localVideoRef.current && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      setHasLocalVideo(localStreamRef.current.getVideoTracks().length > 0);
      setIsVideoDisabled(false);
      setIsScreenSharing(true);
    } catch {}
  };

  const formatDuration = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // 1. INCOMING CALL MODAL
  if (incomingCall && !activeCall) {
    return (
      <div className="fixed inset-0 z-[9990] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
        <div className="bg-[#1c150e] border border-amber-500/40 rounded-3xl p-6 w-full max-w-sm text-center shadow-2xl flex flex-col items-center">
          <div className="relative mb-4">
            <div className="absolute -inset-3 bg-emerald-500/30 rounded-full animate-ping" />
            <div className="absolute -inset-1.5 bg-amber-500/40 rounded-full animate-pulse" />
            <img
              src={incomingCall.fromUser.avatarUrl || DEFAULT_AVATAR_SVG}
              alt={incomingCall.fromUser.username}
              className="relative w-24 h-24 rounded-full object-cover border-2 border-amber-400 shadow-xl"
            />
            <div className="absolute bottom-0 right-0 bg-emerald-600 text-white p-1.5 rounded-full shadow-md">
              {incomingCall.callType === 'video' ? <Video className="w-4 h-4" /> : <PhoneCall className="w-4 h-4 animate-bounce" />}
            </div>
          </div>

          <h3 className="text-xl font-bold text-amber-200 flex items-center gap-2">
            <span>{incomingCall.fromUser.displayName || incomingCall.fromUser.username}</span>
            {incomingCall.fromUser.flag && <span>{incomingCall.fromUser.flag}</span>}
          </h3>
          <p className="text-xs text-amber-400/80 mt-1 mb-2 font-semibold">
            {incomingCall.callType === 'video' ? 'مكالمة فيديو خاصة واردة...' : 'مكالمة صوتية خاصة واردة...'}
          </p>

          <div className="flex items-center justify-center gap-1.5 px-3 py-1 bg-emerald-950/70 border border-emerald-500/40 rounded-full text-[11px] text-emerald-300 font-bold mb-5 shadow-xs">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>مكالمة مشفرة طرف-إلى-طرف (DTLS-SRTP)</span>
          </div>

          <div className="flex items-center justify-center gap-6 w-full">
            <button
              onClick={onRejectIncoming}
              className="flex flex-col items-center gap-1.5 group cursor-pointer"
            >
              <div className="w-14 h-14 bg-red-600 group-hover:bg-red-700 text-white rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95">
                <PhoneOff className="w-6 h-6" />
              </div>
              <span className="text-xs font-bold text-red-400">رفض</span>
            </button>

            <button
              onClick={onAcceptIncoming}
              className="flex flex-col items-center gap-1.5 group cursor-pointer"
            >
              <div className="w-14 h-14 bg-emerald-600 group-hover:bg-emerald-700 text-white rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95 animate-bounce">
                {incomingCall.callType === 'video' ? <Video className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
              </div>
              <span className="text-xs font-bold text-emerald-400">رد وقبول</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. ACTIVE CONNECTED / RINGING CALL OVERLAY
  if (activeCall) {
    const statusLabel =
      callStatus === 'ringing'
        ? 'جاري الرنين...'
        : callStatus === 'connecting'
          ? 'جاري ربط WebRTC...'
          : callStatus === 'reconnecting'
            ? 'جاري إعادة ربط الصوت...'
            : callStatus === 'fallback'
              ? `صوت احتياطي 🔄 • ${formatDuration(callDuration)}`
              : callStatus === 'failed'
                ? 'تعذر الربط المباشر ❌'
                : formatDuration(callDuration);

    return (
      <>
        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

        {isMinimized ? (
          <div className="fixed bottom-16 right-4 z-[9969] bg-[#1c150e]/95 border border-amber-500/50 rounded-2xl p-2.5 shadow-2xl flex items-center gap-3 backdrop-blur-md animate-in slide-in-from-bottom duration-200 text-right">
            <div className="relative">
              <img
                src={activeCall.partner.avatarUrl || DEFAULT_AVATAR_SVG}
                alt={activeCall.partner.username}
                className="w-10 h-10 rounded-full object-cover border border-amber-400"
              />
              <span
                className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border border-black ${
                  callStatus === 'connected'
                    ? 'bg-emerald-500 animate-pulse'
                    : callStatus === 'failed'
                      ? 'bg-rose-500'
                      : 'bg-amber-400 animate-ping'
                }`}
              />
            </div>
            <div>
              <div className="text-xs font-bold text-amber-200">{activeCall.partner.displayName || activeCall.partner.username}</div>
              <div className={`text-[10px] font-mono ${callStatus === 'failed' ? 'text-rose-400' : 'text-emerald-400'}`}>{statusLabel}</div>
            </div>
            {audioPlaybackBlocked && (
              <button
                type="button"
                onClick={unlockCallAudio}
                className="px-2 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] rounded-lg cursor-pointer animate-pulse"
              >
                تشغيل الصوت 🔊
              </button>
            )}
            {callStatus === 'failed' && (
              <button
                type="button"
                onClick={handleManualReconnect}
                className="px-2 py-1 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-[10px] rounded-lg cursor-pointer"
              >
                إعادة 🔄
              </button>
            )}
            <button
              onClick={() => setIsMinimized(false)}
              className="p-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg cursor-pointer"
              title="تكبير المكالمة"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => onEndActiveCall(callDuration)}
              className="p-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              title="إنهاء المكالمة"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="fixed inset-0 z-[9990] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-gradient-to-b from-[#1e1710] to-[#120d09] border border-amber-500/30 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col text-right">
              {/* Header */}
              <div className="p-4 border-b border-white/10 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      callStatus === 'connected'
                        ? 'bg-emerald-500 animate-pulse'
                        : callStatus === 'failed'
                          ? 'bg-rose-500'
                          : 'bg-amber-400 animate-ping'
                    }`}
                  />
                  <span className={`text-xs font-mono font-bold tracking-wider ${callStatus === 'failed' ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {statusLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSecurityModal(true)}
                    className="flex items-center gap-1 px-2 py-0.5 bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-500/40 rounded-full text-[10px] text-emerald-300 font-bold transition-all cursor-pointer shadow-xs active:scale-95 mr-1"
                    title="عرض تفاصيل التشفير وأمان المكالمة"
                  >
                    <Lock className="w-2.5 h-2.5 text-emerald-400" />
                    <span>مشفرة 🔒</span>
                  </button>
                  <span
                    className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold border ${
                      callQualityInfo.mode === 'weak'
                        ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                        : callQualityInfo.mode === 'high'
                          ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                          : 'bg-sky-950/70 border-sky-500/40 text-sky-300'
                    }`}
                    title="جودة وتكيف الاتصال التلقائي مع الإنترنت"
                  >
                    {callQualityInfo.mode === 'weak'
                      ? '📶 تكيّف نت ضعيف'
                      : callQualityInfo.mode === 'high'
                        ? '💎 جودة عالية'
                        : '⚡ متوازن'}
                    {callQualityInfo.rttMs !== null ? ` • ${callQualityInfo.rttMs}ms` : ''}
                  </span>
                </div>
                <div className="text-sm font-bold text-amber-200 flex items-center gap-1.5">
                  <span>مكالمة {activeCall.callType === 'video' ? 'فيديو' : 'صوتية'} خاصة</span>
                </div>
                <button
                  onClick={() => setIsMinimized(true)}
                  className="p-1.5 hover:bg-white/10 text-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="تصغير المكالمة"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              </div>

              {audioPlaybackBlocked && (
                <button
                  type="button"
                  onClick={unlockCallAudio}
                  className="mx-4 mt-3 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-lg animate-pulse cursor-pointer"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>حظر المتصفح الصوت تلقائياً — اضغط هنا لتشغيل السماعة 🔊</span>
                </button>
              )}

              {mediaError && (
                <div className="mx-4 mt-2.5 py-1.5 px-3 rounded-xl bg-amber-950/80 border border-amber-500/40 text-amber-200 text-[11px] font-bold flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>{mediaError}</span>
                </div>
              )}

              {callStatus === 'failed' && (
                <div className="mx-4 mt-2.5 py-2 px-3 rounded-xl bg-rose-950/80 border border-rose-500/40 text-rose-200 text-[11px] font-bold flex items-center justify-between gap-2">
                  <span>تعذر إتمام الاتصال المباشر بسبب جدار حماية الشبكة.</span>
                  <button
                    type="button"
                    onClick={handleManualReconnect}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-black text-[10px] flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>إعادة المحاولة</span>
                  </button>
                </div>
              )}

              {/* Main Visualizer / Video Container */}
              <div className="relative h-64 sm:h-72 bg-black/40 flex flex-col items-center justify-center p-6 overflow-hidden">
                {activeCall.callType === 'video' ? (
                  <div className="relative w-full h-full flex items-center justify-center rounded-2xl overflow-hidden bg-slate-900 border border-amber-500/20">
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    {(!hasRemoteVideo || remoteVideoDisabled) && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 backdrop-blur-[2px]">
                        <img
                          src={activeCall.partner.avatarUrl || DEFAULT_AVATAR_SVG}
                          alt={activeCall.partner.username}
                          className="w-20 h-20 rounded-full object-cover border-2 border-amber-400 shadow-xl"
                        />
                        <span className="text-white text-xs font-bold mt-2">{activeCall.partner.displayName || activeCall.partner.username}</span>
                        <span className="text-amber-300 text-[10px] mt-0.5 font-mono">
                          {remoteVideoDisabled
                            ? 'الكاميرا متوقفة لدى الطرف الآخر'
                            : callStatus === 'connected' || callStatus === 'fallback'
                              ? 'صوت متصل (بانتظار فيديو الطرف الآخر)'
                              : statusLabel}
                        </span>
                      </div>
                    )}
                    {!isVideoDisabled && hasLocalVideo && (
                      <div className="absolute bottom-3 left-3 w-20 h-28 rounded-xl overflow-hidden border border-amber-400 shadow-md bg-slate-800">
                        <video
                          ref={localVideoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <div className="relative">
                      <div className="absolute -inset-4 bg-amber-500/10 rounded-full animate-ping" />
                      <div className="absolute -inset-2 bg-amber-500/20 rounded-full animate-pulse" />
                      <img
                        src={activeCall.partner.avatarUrl || DEFAULT_AVATAR_SVG}
                        alt={activeCall.partner.username}
                        className="relative w-28 h-28 rounded-full object-cover border-2 border-amber-400 shadow-2xl"
                      />
                    </div>

                    <h3 className="text-lg font-bold text-amber-100 mt-4 flex items-center gap-1.5">
                      <span>{activeCall.partner.displayName || activeCall.partner.username}</span>
                      {activeCall.partner.flag && <span>{activeCall.partner.flag}</span>}
                    </h3>
                    <span className="text-xs text-amber-300/70 font-mono mt-1">
                      {statusLabel}
                    </span>

                    <div className="flex items-center gap-1.5 mt-5 h-8">
                      {[30, 60, 90, 45, 80, 100, 70, 50, 85, 40, 95, 65, 30].map((h, i) => (
                        <div
                          key={i}
                          className="w-1 bg-amber-400 rounded-full animate-pulse"
                          style={{
                            height: callStatus === 'connected' ? `${Math.max(25, (h * ((callDuration % 4) + 1)) / 4)}%` : '22%',
                            animationDelay: `${i * 80}ms`
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Call Controls */}
              <div className="p-6 bg-[#17110c] border-t border-white/10 flex items-center justify-around">
                <button
                  onClick={toggleMute}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                    isMuted
                      ? 'bg-red-600/20 text-red-400 border border-red-500/40 hover:bg-red-600/30'
                      : 'bg-white/10 text-white hover:bg-white/20'
                  }`}
                  title={isMuted ? 'إلغاء كتم المايك' : 'كتم المايك'}
                >
                  {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </button>

                {activeCall.callType === 'video' && (
                  <>
                    <button
                      type="button"
                      onClick={toggleVideo}
                      className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                        isVideoDisabled
                          ? 'bg-red-600/20 text-red-400 border border-red-500/40 hover:bg-red-600/30'
                          : 'bg-white/10 text-white hover:bg-white/20'
                      }`}
                      title={isVideoDisabled ? 'تشغيل الكاميرا' : 'إيقاف الكاميرا'}
                    >
                      {isVideoDisabled ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                    </button>
                    <button
                      type="button"
                      onClick={flipCamera}
                      className="w-11 h-11 rounded-full flex items-center justify-center bg-white/10 text-white hover:bg-white/20 transition-all cursor-pointer"
                      title="تبديل الكاميرا (أمامية / خلفية)"
                    >
                      <SwitchCamera className="w-4 h-4" />
                    </button>
                    {typeof navigator !== 'undefined' && typeof (navigator.mediaDevices as MediaDevicesWithDisplay | undefined)?.getDisplayMedia === 'function' && (
                      <button
                        type="button"
                        onClick={toggleScreenShare}
                        className={`w-11 h-11 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                          isScreenSharing
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-white/10 text-white hover:bg-white/20'
                        }`}
                        title={isScreenSharing ? 'إيقاف مشاركة الشاشة' : 'مشاركة الشاشة'}
                      >
                        <MonitorUp className="w-4 h-4" />
                      </button>
                    )}
                  </>
                )}

                <button
                  onClick={() => setIsSpeakerMuted(!isSpeakerMuted)}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                    isSpeakerMuted
                      ? 'bg-red-600/20 text-red-400 border border-red-500/40 hover:bg-red-600/30'
                      : 'bg-white/10 text-white hover:bg-white/20'
                  }`}
                  title={isSpeakerMuted ? 'تشغيل مكبر الصوت' : 'كتم الصوت'}
                >
                  {isSpeakerMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                </button>

                <button
                  onClick={() => onEndActiveCall(callDuration)}
                  className="w-14 h-14 bg-red-600 hover:bg-red-700 text-white rounded-full flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
                  title="إنهاء المكالمة"
                >
                  <PhoneOff className="w-6 h-6" />
                </button>
              </div>
            </div>

            {showSecurityModal && (
              <div
                onClick={(e) => {
                  if (e.target === e.currentTarget) setShowSecurityModal(false);
                }}
                className="fixed inset-0 z-[9995] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
              >
                <div className="bg-[#1a140e] border border-amber-500/50 rounded-3xl p-5 w-full max-w-sm text-right shadow-2xl text-slate-100">
                  <div className="flex items-center justify-between border-b border-amber-500/20 pb-3 mb-3">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-full bg-emerald-900/50 border border-emerald-500/60 flex items-center justify-center text-emerald-400">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-emerald-300">تشفير المكالمة الخاصة</h4>
                        <p className="text-[10px] text-slate-400 font-mono">WebRTC DTLS-SRTP</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSecurityModal(false)}
                      className="text-slate-400 hover:text-white p-1 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <div className="p-2.5 bg-slate-900/80 rounded-xl border border-slate-800 space-y-1">
                      <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5 text-emerald-400" />
                        <span>حماية الاتصال المباشر (P2P):</span>
                      </div>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        هذه المكالمة مشفرة ومحمية ببروتوكول WebRTC DTLS-SRTP. الصوت والصورة ينتقلان عبر قناة WebRTC بينك وبين {activeCall?.partner.displayName || activeCall?.partner.username}.
                      </p>
                    </div>

                    <div className="p-2.5 bg-slate-900/80 rounded-xl border border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1">
                        <Key className="w-3.5 h-3.5 text-amber-400" />
                        <span>رمز التحقق المشترك (DTLS Fingerprint):</span>
                      </div>
                      {dtlsEmojiCode && (
                        <div className="text-lg tracking-widest text-center py-1 bg-emerald-950/50 rounded-lg border border-emerald-500/30">
                          {dtlsEmojiCode}
                        </div>
                      )}
                      <div className="p-1.5 bg-black/50 rounded text-[10px] font-mono text-emerald-400 text-center select-all break-all border border-emerald-500/20">
                        {dtlsFingerprint || 'في انتظار إتمام مصافحة DTLS-SRTP...'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[10px] text-slate-400 pt-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                      <span>
                        {dtlsFingerprint
                          ? 'شهادة التشفير WebRTC DTLS-SRTP نشطة ومحققة'
                          : 'جاري التحقق من شهادة DTLS-SRTP عبر قناة الاتصال...'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowSecurityModal(false)}
                    className="w-full mt-4 py-2 bg-gradient-to-r from-amber-600 to-amber-700 text-white font-bold rounded-xl text-xs hover:from-amber-500 hover:to-amber-600 cursor-pointer shadow-md"
                  >
                    فهمت ذلك، استمرار المكالمة
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  return null;
};
