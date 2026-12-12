import React, { useState, useRef, useEffect, useId } from 'react';
import { Mic, Square, Trash2, Send, Play, Pause, X, Lock, Unlock } from 'lucide-react';
import { uploadMediaWithProgress, pauseKeepAliveAudio } from '../utils/connectionKeepAlive';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { normalizePlayableAudioUrl } from '../utils/mediaUrl';
import { getAudioContextConstructor, type MediaElementWithPlaysInline } from '../types/domExtensions';

export interface VoiceNoteData {
  audioUrl: string;
  duration: number; // in seconds
  provider?: string;
  storageLocation?: 'cloudinary' | 'local';
  fallbackUsed?: boolean;
}

const RECORDER_BAR_COUNT = 18;
const PLAYER_BAR_COUNT = 24;
const IDLE_RECORDER_BARS = Array.from({ length: RECORDER_BAR_COUNT }, (_, i) => 22 + ((i * 19) % 45));
const decodedWaveformCache = new Map<string, number[]>();

function buildFallbackWaveformBars(seedKey: string, count = PLAYER_BAR_COUNT): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    hash ^= seedKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash ^= (i + 1) * 374761393;
    hash = Math.imul(hash, 668265263);
    const norm = ((hash >>> 0) % 78) + 20;
    bars.push(norm);
  }
  return bars;
}

function downsampleChannelToBars(channelData: Float32Array, count = PLAYER_BAR_COUNT): number[] {
  if (!channelData || channelData.length === 0) return buildFallbackWaveformBars('empty', count);
  const blockSize = Math.max(1, Math.floor(channelData.length / count));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let peak = 0;
    const step = Math.max(1, Math.floor((end - start) / 48));
    for (let j = start; j < end; j += step) {
      const abs = Math.abs(channelData[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return peaks.map((p) => Math.max(18, Math.min(100, Math.round((p / maxPeak) * 95))));
}

// 1. Sleek Voice Note Recorder Component with Accurate Seconds Counter
interface VoiceRecorderProps {
  onSendVoice: (voiceData: VoiceNoteData) => void;
  onCancel: () => void;
  onError?: (errorMsg: string) => void;
}

export const VoiceRecorder: React.FC<VoiceRecorderProps> = ({ onSendVoice, onCancel, onError }) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioBlobUrl, setAudioBlobUrl] = useState<string | null>(null);
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [swipeDeltaX, setSwipeDeltaX] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(IDLE_RECORDER_BARS);
  const pointerStartXRef = useRef<number | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const startTimeRef = useRef<number>(0);
  const pendingSendRef = useRef<boolean>(false);
  const audioBlobUrlRef = useRef<string | null>(null);
  const uploadMetaRef = useRef<{ provider?: string; storageLocation?: 'cloudinary' | 'local'; fallbackUsed?: boolean }>({});
  const isCancelledRef = useRef<boolean>(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const enteredCallModeRef = useRef<boolean>(false);

  const onSendVoiceRef = React.useRef(onSendVoice);
  const onErrorRef = React.useRef(onError);
  useEffect(() => {
    onSendVoiceRef.current = onSendVoice;
    onErrorRef.current = onError;
  }, [onSendVoice, onError]);

  const stopMicAnalyser = React.useCallback(() => {
    if (analyserRafRef.current !== null) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close().catch(() => {});
      } catch {}
      audioCtxRef.current = null;
    }
  }, []);

  const cleanup = React.useCallback(() => {
    isCancelledRef.current = true;
    pendingSendRef.current = false;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    stopMicAnalyser();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      try {
        mediaRecorderRef.current.stream?.getTracks().forEach((track) => track.stop());
      } catch {}
    }
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    mediaSessionManager.deactivateMedia('voice-recorder-preview');
    if (enteredCallModeRef.current) {
      enteredCallModeRef.current = false;
      mediaSessionManager.exitCallMode();
    }
  }, [stopMicAnalyser]);

  const reportMicError = React.useCallback((msg: string) => {
    setIsRecording(false);
    setIsUploading(false);
    setMicError(msg);
    onErrorRef.current?.(msg);
  }, []);

  const stopRecording = React.useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    stopMicAnalyser();
    setIsRecording(false);
    const finalSec = Math.max(1, Math.floor((Date.now() - startTimeRef.current) / 1000));
    setRecordedDuration(finalSec);
    setRecordSeconds(finalSec);

    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      try {
        mediaRecorderRef.current.stop();
      } catch (_e) {
        // ignore
      }
    }
    if (enteredCallModeRef.current) {
      enteredCallModeRef.current = false;
      mediaSessionManager.exitCallMode();
    }
  }, [stopMicAnalyser]);

  useEffect(() => {
    let disposed = false;

    const runStartRecording = async () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      isCancelledRef.current = false;
      startTimeRef.current = Date.now();
      audioBlobUrlRef.current = null;
      pendingSendRef.current = false;

      if (!navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        void Promise.resolve().then(() => {
          if (!disposed && !isCancelledRef.current) {
            reportMicError('المتصفح الحالي لا يدعم تسجيل الصوت بالميكروفون.');
          }
        });
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (disposed || isCancelledRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        audioChunksRef.current = [];

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/ogg;codecs=opus')
          ? 'audio/ogg;codecs=opus'
          : 'audio/mp4';

        let mediaRecorder: MediaRecorder;
        try {
          mediaRecorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24000 });
        } catch {
          mediaRecorder = new MediaRecorder(stream, { mimeType });
        }
        mediaRecorderRef.current = mediaRecorder;

        mediaRecorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        mediaRecorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (isCancelledRef.current) return;

          const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
          const finalSec = Math.max(1, Math.floor((Date.now() - startTimeRef.current) / 1000));

          if (!audioBlob || audioBlob.size === 0) {
            reportMicError('لم يتم التقاط أي صوت من الميكروفون.');
            return;
          }

          setIsUploading(true);
          const controller = new AbortController();
          uploadAbortRef.current = controller;
          try {
            const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
            const audioFile = new File([audioBlob], `voice_${Date.now()}.${ext}`, { type: mimeType });
            const res = await uploadMediaWithProgress(audioFile, undefined, undefined, controller.signal);
            if (isCancelledRef.current) return;
            setIsUploading(false);
            if (res?.url) {
              setAudioBlobUrl(res.url);
              audioBlobUrlRef.current = res.url;
              uploadMetaRef.current = {
                provider: res.provider,
                storageLocation: res.storageLocation,
                fallbackUsed: res.fallbackUsed
              };
              if (pendingSendRef.current) {
                pendingSendRef.current = false;
                onSendVoiceRef.current({
                  audioUrl: res.url,
                  duration: finalSec,
                  provider: res.provider,
                  storageLocation: res.storageLocation,
                  fallbackUsed: res.fallbackUsed
                });
              }
            } else {
              reportMicError('تعذر رفع التسجيل الصوتي للسيرفر.');
            }
          } catch (err: unknown) {
            setIsUploading(false);
            if ((err instanceof Error && err.name === 'AbortError') || isCancelledRef.current) return;
            console.warn('Failed to upload audio binary:', err);
            reportMicError('حدث خطأ أثناء رفع المقطع الصوتي.');
          } finally {
            if (uploadAbortRef.current === controller) {
              uploadAbortRef.current = null;
            }
          }
        };

        pauseKeepAliveAudio();
        if (!mediaSessionManager.isCallModeActive() && !enteredCallModeRef.current) {
          mediaSessionManager.enterCallMode();
          enteredCallModeRef.current = true;
        }

        mediaRecorder.start(100);
        setIsRecording(true);

        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx: AudioContext = new AudioCtx();
            audioCtxRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            analyser.smoothingTimeConstant = 0.72;
            source.connect(analyser);
            const freqData = new Uint8Array(analyser.frequencyBinCount);
            let lastSampleAt = 0;
            const tick = (nowTs: number) => {
              if (!audioCtxRef.current || isCancelledRef.current) return;
              if (nowTs - lastSampleAt >= 65) {
                lastSampleAt = nowTs;
                analyser.getByteFrequencyData(freqData);
                const bars: number[] = [];
                const binCount = freqData.length;
                for (let i = 0; i < RECORDER_BAR_COUNT; i++) {
                  const binIdx = Math.min(binCount - 1, Math.floor((i / RECORDER_BAR_COUNT) * Math.min(binCount, 24)));
                  const rawVal = freqData[binIdx] || 0;
                  bars.push(Math.max(18, Math.min(100, Math.round((rawVal / 255) * 100))));
                }
                setLiveBars(bars);
              }
              analyserRafRef.current = requestAnimationFrame(tick);
            };
            analyserRafRef.current = requestAnimationFrame(tick);
          }
        } catch {}

        timerRef.current = setInterval(() => {
          const elapsed = Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000));
          setRecordSeconds(elapsed);
          if (elapsed >= 120) {
            stopRecording();
          }
        }, 250);
      } catch (err: unknown) {
        if (disposed || isCancelledRef.current) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'تم رفض إذن الميكروفون. يرجى تفعيل المايك من إعدادات المتصفح.'
            : 'تعذر تشغيل الميكروفون: ' + ((err instanceof Error ? err.message : '') || 'تأكد من توصيل المايك');
        reportMicError(msg);
      }
    };

    void runStartRecording();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [cleanup, reportMicError, stopRecording]);

  const handleSend = () => {
    if (isUploading) return;
    const finalDuration = recordedDuration || recordSeconds || Math.max(1, Math.floor((Date.now() - startTimeRef.current) / 1000));

    if (isRecording) {
      pendingSendRef.current = true;
      stopRecording();
      return;
    }

    if (audioBlobUrl || audioBlobUrlRef.current) {
      onSendVoice({
        audioUrl: audioBlobUrl || audioBlobUrlRef.current!,
        duration: finalDuration,
        ...uploadMetaRef.current
      });
    } else {
      reportMicError('لم يجهز الملف الصوتي للإرسال بعد.');
    }
  };

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  if (micError) {
    return (
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-rose-50 border border-rose-300 rounded-2xl w-full max-w-md shadow-xs text-xs text-rose-700 font-bold">
        <span className="truncate">{micError}</span>
        <button
          type="button"
          onClick={() => {
            cleanup();
            onCancel();
          }}
          className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-[11px] shrink-0 cursor-pointer"
        >
          إغلاق
        </button>
      </div>
    );
  }

  return (
    <div
      onPointerDown={(e) => {
        if (!isRecording || isLocked) return;
        pointerStartXRef.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (pointerStartXRef.current === null || !isRecording || isLocked) return;
        const delta = e.clientX - pointerStartXRef.current;
        if (delta < 0) {
          setSwipeDeltaX(Math.max(-110, delta));
          if (delta <= -75) {
            pointerStartXRef.current = null;
            setSwipeDeltaX(0);
            cleanup();
            onCancel();
          }
        }
      }}
      onPointerUp={() => {
        pointerStartXRef.current = null;
        setSwipeDeltaX(0);
      }}
      onPointerCancel={() => {
        pointerStartXRef.current = null;
        setSwipeDeltaX(0);
      }}
      style={swipeDeltaX < 0 ? { transform: `translateX(${swipeDeltaX}px)`, opacity: Math.max(0.45, 1 + swipeDeltaX / 120) } : undefined}
      className="flex items-center gap-2 px-3 py-1.5 bg-rose-50 border border-rose-300 rounded-2xl animate-in fade-in duration-150 w-full max-w-md shadow-xs select-none transition-transform"
    >
      {/* Cancel button */}
      <button
        type="button"
        onClick={() => {
          cleanup();
          onCancel();
        }}
        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-white rounded-full transition-colors cursor-pointer"
        title={isUploading ? 'إلغاء الرفع' : 'إلغاء التسجيل (أو اسحب لليسار)'}
        aria-label={isUploading ? 'إلغاء الرفع' : 'إلغاء التسجيل'}
      >
        {isUploading ? <X className="w-4 h-4 text-red-600" /> : <Trash2 className="w-4 h-4 text-red-500" />}
      </button>

      {/* Lock Recording Toggle */}
      {isRecording && (
        <button
          type="button"
          onClick={() => setIsLocked((prev) => !prev)}
          className={`p-1.5 rounded-full transition-colors cursor-pointer border ${
            isLocked
              ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-xs'
              : 'bg-white/80 text-slate-600 border-slate-300 hover:border-amber-400'
          }`}
          title={isLocked ? 'التسجيل مقفول (مستمر بدون لمس)' : 'قفل التسجيل المستمر'}
          aria-label="قفل التسجيل"
        >
          {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
        </button>
      )}

      {/* Recording status & Waveform */}
      <div className="flex-1 flex items-center gap-2 min-w-0">
        {isRecording ? (
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 animate-ping" />
            <span className="text-xs font-mono font-bold text-rose-700 min-w-[45px]">
              {formatTime(recordSeconds)}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const url = audioBlobUrl || audioBlobUrlRef.current;
                if (!previewAudioRef.current && url) {
                  const a = new Audio(url);
                  previewAudioRef.current = a;
                  a.onended = () => {
                    setIsPlayingPreview(false);
                    mediaSessionManager.deactivateMedia('voice-recorder-preview');
                  };
                }
                if (previewAudioRef.current) {
                  if (isPlayingPreview) {
                    previewAudioRef.current.pause();
                    setIsPlayingPreview(false);
                    mediaSessionManager.deactivateMedia('voice-recorder-preview');
                  } else {
                    pauseKeepAliveAudio();
                    mediaSessionManager.activateMedia({
                      id: 'voice-recorder-preview',
                      kind: 'voice-note',
                      title: '🎙️ معاينة التسجيل الصوتي',
                      artist: 'شات حسان برو',
                      artworkUrl: '/pwa-192x192.png',
                      isPlaying: true,
                      onPlay: () => {
                        previewAudioRef.current?.play().catch(() => {});
                        setIsPlayingPreview(true);
                      },
                      onPause: () => {
                        previewAudioRef.current?.pause();
                        setIsPlayingPreview(false);
                      }
                    });
                    previewAudioRef.current.play().catch(() => {});
                    setIsPlayingPreview(true);
                  }
                }
              }}
              className="p-1 bg-rose-600 text-white rounded-full hover:bg-rose-700 cursor-pointer shadow-xs"
            >
              {isPlayingPreview ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 ml-0.5" />}
            </button>
            <span className="text-xs font-mono font-bold text-slate-800">
              {formatTime(recordedDuration || recordSeconds)}
            </span>
          </div>
        )}

        {/* Real-time Microphone Sound Bars */}
        <div className="flex items-center gap-0.5 h-5 flex-1 justify-center overflow-hidden">
          {liveBars.map((h, i) => (
            <div
              key={i}
              className={`w-1 rounded-full transition-[height] duration-75 ${
                isRecording ? 'bg-rose-500' : 'bg-slate-400'
              }`}
              style={{
                height: isRecording ? `${Math.max(20, h)}%` : `${Math.max(25, Math.min(75, h))}%`
              }}
            />
          ))}
        </div>
        {isRecording && !isLocked && (
          <span className="hidden sm:inline text-[9px] font-bold text-rose-500/80 whitespace-nowrap">
            اسحب للإلغاء ⇠
          </span>
        )}
      </div>

      {/* Stop / Send Button */}
      {isRecording ? (
        <button
          type="button"
          onClick={stopRecording}
          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
        >
          <Square className="w-3 h-3" />
          <span>إيقاف</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleSend}
          disabled={isUploading}
          className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
        >
          <Send className="w-3 h-3 rotate-180" />
          <span>{isUploading ? 'جاري الرفع...' : 'إرسال'}</span>
        </button>
      )}
    </div>
  );
};

// 2. Custom Sleek Voice Note Player inside Chat Bubbles (يعمل في العام والخاص مع عداد الثواني + ربط شريط إشعارات الهاتف)
interface VoicePlayerProps {
  audioUrl: string;
  duration?: number;
  isMe?: boolean;
  senderName?: string;
}

export const VoicePlayer: React.FC<VoicePlayerProps> = ({ audioUrl, duration = 3, isMe = false, senderName }) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [durationOverride, setDurationOverride] = useState<{ url: string; duration: number } | null>(null);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [decodedWave, setDecodedWave] = useState<{ url: string; bars: number[] } | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isManualPauseRef = useRef<boolean>(false);
  const fallbackDuration = duration && duration > 0 ? duration : 3;
  const actualDuration =
    durationOverride && durationOverride.url === audioUrl ? durationOverride.duration : fallbackDuration;
  const waveformBars =
    decodedWave && decodedWave.url === audioUrl
      ? decodedWave.bars
      : decodedWaveformCache.get(audioUrl) || buildFallbackWaveformBars(audioUrl || 'voice');
  const actualDurationRef = useRef<number>(actualDuration);
  const reactId = useId();
  const mediaId = `voice-note-${reactId}`;

  const formatSecs = (s: number) => {
    const total = Math.max(0, Math.floor(s));
    const m = Math.floor(total / 60);
    const sec = total % 60;
    return `${m < 10 ? '0' : ''}${m}:${sec < 10 ? '0' : ''}${sec}`;
  };

  useEffect(() => {
    actualDurationRef.current = actualDuration;
  }, [actualDuration]);

  useEffect(() => {
    if (!audioUrl) return;

    const playableAudio = normalizePlayableAudioUrl(audioUrl);
    const a = new Audio(playableAudio);
    (a as MediaElementWithPlaysInline).playsInline = true;
    a.setAttribute('playsinline', 'true');
    a.setAttribute('webkit-playsinline', 'true');
    a.preload = 'metadata';
    audioRef.current = a;

    a.onloadedmetadata = () => {
      if (a.duration && isFinite(a.duration) && a.duration > 0) {
        const rounded = Math.round(a.duration);
        setDurationOverride({ url: audioUrl, duration: rounded });
        actualDurationRef.current = rounded;
        mediaSessionManager.updateMediaState(mediaId, { duration: a.duration });
      }
    };

    a.ontimeupdate = () => {
      setCurrentTime(a.currentTime);
      mediaSessionManager.updateMediaState(mediaId, {
        currentTime: a.currentTime,
        duration: a.duration && isFinite(a.duration) && a.duration > 0 ? a.duration : actualDurationRef.current,
        playbackRate: a.playbackRate || 1
      });
    };

    a.onpause = () => {
      setIsPlaying(false);
      if (!isManualPauseRef.current && !a.ended) {
        mediaSessionManager.notifyUnexpectedElementPause(mediaId);
      }
      isManualPauseRef.current = false;
    };

    a.onplay = () => {
      isManualPauseRef.current = false;
      setIsPlaying(true);
      mediaSessionManager.updateMediaState(mediaId, { isPlaying: true });
    };

    a.onended = () => {
      isManualPauseRef.current = true;
      setIsPlaying(false);
      setCurrentTime(0);
      mediaSessionManager.deactivateMedia(mediaId);
    };

    return () => {
      isManualPauseRef.current = true;
      mediaSessionManager.deactivateMedia(mediaId);
      a.pause();
      a.src = '';
    };
  }, [audioUrl, mediaId]);

  useEffect(() => {
    if (!audioUrl) return;
    if (decodedWaveformCache.has(audioUrl)) return;
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return;

    const controller = new AbortController();
    let cancelled = false;
    const playable = normalizePlayableAudioUrl(audioUrl);

    (async () => {
      let ctx: AudioContext | null = null;
      try {
        const res = await fetch(playable, { signal: controller.signal });
        if (!res.ok) return;
        const arrBuf = await res.arrayBuffer();
        if (cancelled || arrBuf.byteLength === 0 || arrBuf.byteLength > 6 * 1024 * 1024) return;
        ctx = new AudioCtx();
        const decoded = await ctx.decodeAudioData(arrBuf);
        if (cancelled) return;
        const bars = downsampleChannelToBars(decoded.getChannelData(0), PLAYER_BAR_COUNT);
        if (decodedWaveformCache.size >= 100) {
          const oldestKey = decodedWaveformCache.keys().next().value;
          if (oldestKey) decodedWaveformCache.delete(oldestKey);
        }
        decodedWaveformCache.set(audioUrl, bars);
        setDecodedWave({ url: audioUrl, bars });
      } catch {
        // Keep deterministic fallback waveform if CORS or decoding fails
      } finally {
        if (ctx) {
          try {
            ctx.close().catch(() => {});
          } catch {}
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [audioUrl]);

  const registerAndPlay = () => {
    const a = audioRef.current;
    if (!a) return;

    pauseKeepAliveAudio();

    const effectiveDur =
      a.duration && isFinite(a.duration) && a.duration > 0 ? a.duration : Math.max(1, actualDuration);
    const clipTitle = senderName
      ? `🎙️ ملاحظة صوتية من ${senderName}`
      : '🎙️ ملاحظة صوتية في الدردشة';

    mediaSessionManager.activateMedia({
      id: mediaId,
      kind: 'voice-note',
      title: clipTitle,
      artist: `المدة ${formatSecs(effectiveDur)} • شات حسان برو`,
      album: 'الملاحظات الصوتية',
      artworkUrl: '/pwa-192x192.png',
      duration: effectiveDur,
      currentTime: a.currentTime || 0,
      playbackRate: playbackSpeed,
      isPlaying: true,
      onPlay: () => {
        if (!audioRef.current) return;
        audioRef.current.playbackRate = playbackSpeed;
        audioRef.current.play().catch(() => {});
        setIsPlaying(true);
      },
      onPause: () => {
        if (!audioRef.current) return;
        isManualPauseRef.current = true;
        audioRef.current.pause();
        setIsPlaying(false);
      },
      onStop: () => {
        if (!audioRef.current) return;
        isManualPauseRef.current = true;
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setCurrentTime(0);
        setIsPlaying(false);
        mediaSessionManager.deactivateMedia(mediaId);
      },
      onSeekTo: (time: number) => {
        if (!audioRef.current) return;
        audioRef.current.currentTime = Math.max(0, Math.min(effectiveDur, time));
        setCurrentTime(audioRef.current.currentTime);
      },
      onInterruptPause: () => {
        if (!audioRef.current) return;
        isManualPauseRef.current = true;
        audioRef.current.pause();
        setIsPlaying(false);
      },
      onInterruptResume: () => {
        if (!audioRef.current) return;
        audioRef.current.playbackRate = playbackSpeed;
        audioRef.current.play().catch(() => {});
        setIsPlaying(true);
      }
    });

    a.playbackRate = playbackSpeed;
    a.play().catch(() => {});
    setIsPlaying(true);
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      isManualPauseRef.current = true;
      audioRef.current.pause();
      setIsPlaying(false);
      mediaSessionManager.updateMediaState(mediaId, { isPlaying: false });
    } else {
      registerAndPlay();
    }
  };

  const toggleSpeed = () => {
    const speeds = [1, 1.5, 2];
    const nextIdx = (speeds.indexOf(playbackSpeed) + 1) % speeds.length;
    const nextSpeed = speeds[nextIdx];
    setPlaybackSpeed(nextSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
      mediaSessionManager.updateMediaState(mediaId, { playbackRate: nextSpeed });
    }
  };

  const effectiveDuration = Math.max(1, actualDuration);
  const progressPercent = Math.min(100, (currentTime / effectiveDuration) * 100);

  return (
    <div
      className={`flex items-center gap-2.5 py-1.5 px-3 rounded-2xl select-none min-w-[210px] sm:min-w-[250px] max-w-full shadow-xs ${
        isMe
          ? 'bg-amber-950/50 text-amber-100 border border-amber-700/60'
          : 'bg-white/95 text-slate-800 border border-slate-200 shadow-sm'
      }`}
      dir="ltr"
    >
      {/* Play/Pause Button */}
      <button
        type="button"
        onClick={togglePlay}
        className={`w-8 h-8 rounded-full flex items-center justify-center transition-transform active:scale-95 flex-shrink-0 shadow-xs cursor-pointer ${
          isMe ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold' : 'bg-indigo-600 hover:bg-indigo-700 text-white'
        }`}
      >
        {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
      </button>

      {/* Waveform & Scrubber */}
      <div className="flex-1 flex flex-col justify-center gap-1 min-w-0">
        <div
          className="relative h-6 flex items-center gap-[2.5px] cursor-pointer"
          onClick={(e) => {
            if (!audioRef.current || effectiveDuration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const clickPos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const newTime = clickPos * effectiveDuration;
            audioRef.current.currentTime = newTime;
            setCurrentTime(newTime);
          }}
        >
          {/* Real Decoded Audio Waveform Bars */}
          {waveformBars.map((h, i) => {
            const barPercent = (i / waveformBars.length) * 100;
            const isFilled = barPercent <= progressPercent;
            return (
              <div
                key={i}
                className="w-[3px] rounded-full transition-all"
                style={{
                  height: `${h}%`,
                  backgroundColor: isFilled
                    ? isMe
                      ? '#f59e0b'
                      : '#4f46e5'
                    : isMe
                    ? 'rgba(245, 158, 11, 0.3)'
                    : 'rgba(100, 116, 139, 0.3)'
                }}
              />
            );
          })}
        </div>

        {/* Time display: shows seconds counter accurately during playback and total duration when paused */}
        <div className="flex items-center justify-between text-[10px] font-mono leading-none opacity-90">
          <span className="font-bold">
            {isPlaying
              ? `${formatSecs(currentTime)} / ${formatSecs(effectiveDuration)}`
              : `${formatSecs(effectiveDuration)}`}
          </span>
          <span className="flex items-center gap-1 font-sans text-[10px] text-amber-500 font-bold">
            <Mic className="w-2.5 h-2.5" />
            <span>تسجيل صوتي</span>
          </span>
        </div>
      </div>

      {/* Speed Multiplier Pill */}
      <button
        type="button"
        onClick={toggleSpeed}
        className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono transition-colors cursor-pointer flex-shrink-0 ${
          isMe ? 'bg-amber-900/70 hover:bg-amber-800 text-amber-200' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
        }`}
        title="تغيير سرعة الصوت"
      >
        {playbackSpeed}x
      </button>
    </div>
  );
};
