import React from 'react';
import {
  Music,
  Video,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Minimize2,
  Maximize2,
  X,
  Volume2,
  VolumeX,
  Repeat
} from 'lucide-react';
import { getYouTubeEmbedUrl, getYouTubeWatchUrl } from '../utils/youtube';
import { normalizePlayableVideoUrl, toSafeHttpOrRelativeUrl } from '../utils/mediaUrl';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import type { DocumentWithPictureInPicture } from '../types/domExtensions';

export interface FloatingMediaItem {
  url: string;
  title: string;
  currentTime?: number;
  type?: 'video' | 'youtube' | 'audio';
  youtubeId?: string;
  author?: string;
  postId?: string;
}

interface FloatingMediaPlayerProps {
  floatingVideo: FloatingMediaItem;
  floatingPos: { x: number; y: number } | null;
  isFloatingVideoMinimized: boolean;
  setIsFloatingVideoMinimized: (v: boolean) => void;
  isFloatingVideoPlaying: boolean;
  setIsFloatingVideoPlaying: (v: boolean) => void;
  isFloatingVideoMuted: boolean;
  setIsFloatingVideoMuted: (v: boolean) => void;
  floatingAudioBlocked: boolean;
  setFloatingAudioBlocked: (v: boolean) => void;
  floatingVideoError: boolean;
  setFloatingVideoError: (v: boolean) => void;
  floatingSilentVideoMode: boolean;
  floatingProgress: { currentTime: number; duration: number };
  setFloatingProgress: React.Dispatch<React.SetStateAction<{ currentTime: number; duration: number }>>;
  wallAutoPlayNext: boolean;
  setWallAutoPlayNext: React.Dispatch<React.SetStateAction<boolean>>;
  floatingVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  floatingAudioRef: React.MutableRefObject<HTMLAudioElement | null>;
  youtubeIframeRef: React.MutableRefObject<HTMLIFrameElement | null>;
  floatingVideoStateRef: React.MutableRefObject<FloatingMediaItem | null>;
  isSyncingMediaRef: React.MutableRefObject<boolean>;
  suppressVisualSyncUntilRef: React.MutableRefObject<number>;
  isFloatingManualPauseRef: React.MutableRefObject<boolean>;
  floatingSilentVideoModeRef: React.MutableRefObject<boolean>;
  floatingVideoFallbackTriedRef: React.MutableRefObject<boolean>;
  handleFloatingDragStart: (e: React.PointerEvent) => void;
  handleFloatingDragMove: (e: React.PointerEvent) => void;
  handleFloatingDragEnd: (e: React.PointerEvent) => void;
  handlePlayFloatingMedia: () => void;
  handlePauseFloatingMedia: (isInterruption?: boolean) => void;
  handleTogglePiP: () => void;
  handleStopFloatingVideo: () => void;
  playAdjacentWallMedia: (direction: 'next' | 'prev' | 'auto-next') => boolean;
  formatMediaClock: (secs?: number) => string;
  onExpandVideoToLightbox: (info: {
    url: string;
    type: 'video';
    title: string;
    initialTime: number;
    postId?: string;
  }) => void;
  onOpenWallDrawer: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const FloatingMediaPlayer: React.FC<FloatingMediaPlayerProps> = ({
  floatingVideo,
  floatingPos,
  isFloatingVideoMinimized,
  setIsFloatingVideoMinimized,
  isFloatingVideoPlaying,
  setIsFloatingVideoPlaying,
  isFloatingVideoMuted,
  setIsFloatingVideoMuted,
  floatingAudioBlocked,
  setFloatingAudioBlocked,
  floatingVideoError,
  setFloatingVideoError,
  floatingSilentVideoMode,
  floatingProgress,
  setFloatingProgress,
  wallAutoPlayNext,
  setWallAutoPlayNext,
  floatingVideoRef,
  floatingAudioRef,
  youtubeIframeRef,
  floatingVideoStateRef,
  isSyncingMediaRef,
  suppressVisualSyncUntilRef,
  isFloatingManualPauseRef,
  floatingSilentVideoModeRef,
  floatingVideoFallbackTriedRef,
  handleFloatingDragStart,
  handleFloatingDragMove,
  handleFloatingDragEnd,
  handlePlayFloatingMedia,
  handlePauseFloatingMedia,
  handleTogglePiP,
  handleStopFloatingVideo,
  playAdjacentWallMedia,
  formatMediaClock,
  onExpandVideoToLightbox,
  onOpenWallDrawer,
  showToast
}) => {
  const handleToggleFloatingMute = () => {
    const nextMuted = !isFloatingVideoMuted;
    setIsFloatingVideoMuted(nextMuted);
    if (floatingAudioRef.current && !floatingSilentVideoModeRef.current && floatingAudioRef.current.getAttribute('src')) {
      floatingAudioRef.current.muted = nextMuted;
      if (!nextMuted && floatingAudioRef.current.paused) {
        floatingAudioRef.current.play().then(() => setFloatingAudioBlocked(false)).catch(() => {});
      }
    }
    if (floatingSilentVideoModeRef.current && floatingVideoRef.current) {
      floatingVideoRef.current.muted = nextMuted;
    }
  };

  return (
    <div
      id="persistent-floating-player-container"
      style={
        floatingPos
          ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px`, bottom: 'auto', right: 'auto' }
          : { left: '16px', bottom: '64px' }
      }
      className="fixed z-[45] select-none"
      dir="rtl"
    >
      {/* 1. MINIMIZED DRAGGABLE CAPSULE */}
      {isFloatingVideoMinimized && (
        <div
          onPointerDown={handleFloatingDragStart}
          onPointerMove={handleFloatingDragMove}
          onPointerUp={handleFloatingDragEnd}
          onPointerCancel={handleFloatingDragEnd}
          className="flex items-center gap-2 px-3 py-1.5 bg-slate-950/95 border-2 border-amber-400 rounded-full shadow-2xl text-white backdrop-blur-md cursor-grab active:cursor-grabbing touch-none select-none max-w-[290px] animate-in fade-in zoom-in-95 duration-150"
          title="انقر واسحب لتحريك الكبسولة في أي مكان بحرية ⠿"
        >
          <span className="text-amber-400 font-mono text-xs cursor-grab select-none px-0.5">⠿</span>
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
          <div className="flex items-center gap-1.5 min-w-0">
            {floatingVideo.type === 'youtube' ? (
              <span className="px-1 py-0.2 bg-red-600 text-white rounded text-[8px] font-black shrink-0">
                YouTube
              </span>
            ) : floatingVideo.type === 'audio' ? (
              <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0 animate-pulse" />
            ) : (
              <Video className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="text-[11px] font-bold truncate max-w-[95px] sm:max-w-[130px]">
              {floatingVideo.title}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {floatingAudioBlocked && floatingVideo.type !== 'youtube' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePlayFloatingMedia();
                }}
                className="px-2 py-0.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-full text-[9px] font-black animate-pulse cursor-pointer"
                title="اضغط لتشغيل صوت المقطع"
              >
                تشغيل الصوت 🔊
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (isFloatingVideoPlaying) {
                  handlePauseFloatingMedia();
                } else {
                  handlePlayFloatingMedia();
                }
              }}
              className="p-1 hover:text-amber-400 text-amber-300 transition-colors cursor-pointer"
              title={isFloatingVideoPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
            >
              {isFloatingVideoPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                playAdjacentWallMedia('next');
              }}
              className="p-1 hover:text-amber-400 text-slate-300 transition-colors cursor-pointer"
              title="المقطع التالي في الحائط"
            >
              <SkipForward className="w-3.5 h-3.5 rtl:rotate-180" />
            </button>
            {floatingVideo.type === 'video' && typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePiP();
                }}
                className="p-1 hover:text-amber-300 text-slate-300 transition-colors cursor-pointer"
                title="تشغيل صورة داخل صورة (PiP) فوق التطبيقات الأخرى"
              >
                <Minimize2 className="w-3.5 h-3.5 text-amber-300" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsFloatingVideoMinimized(false);
              }}
              className="p-1 hover:text-amber-400 text-slate-300 transition-colors cursor-pointer"
              title="تكبير المشغل العائم"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStopFloatingVideo();
              }}
              className="p-1 text-red-400 hover:text-red-300 hover:bg-red-500/20 rounded transition-colors cursor-pointer"
              title="إيقاف المقطع يدوياً ✕"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. EXPANDED DRAGGABLE PLAYER */}
      <div
        className={`w-64 sm:w-72 bg-slate-950/95 border-2 border-amber-400 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-white backdrop-blur-md transition-all duration-200 ${
          isFloatingVideoMinimized ? 'hidden' : 'flex'
        }`}
      >
        <div
          onPointerDown={handleFloatingDragStart}
          onPointerMove={handleFloatingDragMove}
          onPointerUp={handleFloatingDragEnd}
          onPointerCancel={handleFloatingDragEnd}
          className="p-1.5 bg-gradient-to-r from-amber-600 via-rose-600 to-amber-700 flex items-center justify-between text-[11px] font-bold shadow-xs cursor-grab active:cursor-grabbing touch-none select-none"
          title="انقر واسحب من هنا لتحريك المشغل في أي مكان على الشاشة ⠿"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-yellow-200 font-mono text-xs cursor-grab select-none px-0.5">⠿</span>
            {floatingVideo.type === 'youtube' ? (
              <div className="px-1.5 py-0.2 bg-red-600 text-white rounded text-[9px] font-black shrink-0">
                YouTube
              </div>
            ) : floatingVideo.type === 'audio' ? (
              <Music className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
            ) : (
              <Video className="w-3.5 h-3.5 text-yellow-300 shrink-0" />
            )}
            <span className="truncate max-w-[100px] sm:max-w-[130px]" title={floatingVideo.title}>
              {floatingVideo.title}
            </span>
            {floatingVideo.author && (
              <span className="text-[9px] text-amber-200/80 truncate hidden sm:inline">
                (@{floatingVideo.author})
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {floatingVideo.type === 'video' && typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleTogglePiP();
                }}
                className="w-5 h-5 rounded hover:bg-black/30 flex items-center justify-center cursor-pointer transition-colors"
                title="تشغيل صورة داخل صورة (PiP) فوق التطبيقات الأخرى"
              >
                <Minimize2 className="w-3 h-3 text-yellow-300" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsFloatingVideoMinimized(true);
              }}
              className="w-5 h-5 rounded hover:bg-black/30 flex items-center justify-center cursor-pointer transition-colors"
              title="تصغير إلى كبسولة صوتية عائمة قابلة للسحب"
            >
              <Minimize2 className="w-3 h-3 text-white" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (floatingVideo.type === 'video') {
                  const currTime = floatingAudioRef.current?.currentTime || floatingVideoRef.current?.currentTime || 0;
                  const oldMediaId = `floating-${floatingVideo.postId || floatingVideo.youtubeId || 'video'}`;
                  mediaSessionManager.deactivateMedia(oldMediaId);
                  if (floatingAudioRef.current) {
                    floatingAudioRef.current.pause();
                    floatingAudioRef.current.src = '';
                  }
                  if (floatingVideoRef.current) {
                    floatingVideoRef.current.pause();
                  }
                  onExpandVideoToLightbox({
                    url: floatingVideo.url,
                    type: 'video',
                    title: floatingVideo.title,
                    initialTime: currTime,
                    postId: floatingVideo.postId
                  });
                } else {
                  onOpenWallDrawer();
                }
              }}
              className="w-5 h-5 rounded hover:bg-black/30 flex items-center justify-center cursor-pointer transition-colors"
              title={floatingVideo.type === 'video' ? 'تكبير إلى الشاشة الكاملة' : 'فتح الحائط لمشاهدة المنشور'}
            >
              <Maximize2 className="w-3 h-3 text-white" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStopFloatingVideo();
              }}
              className="w-5 h-5 rounded hover:bg-red-700 bg-red-600/60 flex items-center justify-center cursor-pointer transition-colors"
              title="إيقاف التشغيل يدوياً ✕"
            >
              <X className="w-3 h-3 text-white" />
            </button>
          </div>
        </div>

        {/* Video, Audio, or YouTube Viewport */}
        {floatingVideo.type === 'youtube' && floatingVideo.youtubeId ? (
          <div className="relative w-full aspect-video bg-black flex flex-col items-center justify-center overflow-hidden">
            <iframe
              ref={youtubeIframeRef}
              src={getYouTubeEmbedUrl(floatingVideo.youtubeId, true)}
              title={floatingVideo.title}
              onLoad={() => {
                try {
                  youtubeIframeRef.current?.contentWindow?.postMessage('{"event":"listening","id":1,"channel":"widget"}', '*');
                  youtubeIframeRef.current?.contentWindow?.postMessage(
                    '{"event":"command","func":"addEventListener","args":["onStateChange"]}',
                    '*'
                  );
                } catch {}
              }}
              className="w-full flex-1 border-0"
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
            />
            <div className="w-full px-2 py-1 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-[10px]">
              <span className="text-amber-300 font-bold truncate max-w-[140px]">
                يوتيوب يعمل بالمشغل المستمر
              </span>
              <a
                href={getYouTubeWatchUrl(floatingVideo.youtubeId)}
                target="_blank"
                rel="noreferrer"
                className="text-[9px] bg-red-600 hover:bg-red-700 text-white px-2 py-0.5 rounded font-bold flex items-center gap-1 transition-colors"
                title="فتح في تطبيق يوتيوب للتشغيل مع قفل الشاشة"
              >
                <span>تطبيق يوتيوب</span>
                <span>↗</span>
              </a>
            </div>
          </div>
        ) : floatingVideo.type === 'audio' ? (
          <div className="relative w-full py-3.5 px-3 bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950 flex flex-col items-center justify-center gap-2 text-center">
            {floatingVideoError ? (
              <div className="p-2 text-center space-y-1.5 text-[11px] text-rose-300">
                <div>⚠️ تعذر تشغيل المقطع الصوتي في المشغل العائم.</div>
                <a
                  href={toSafeHttpOrRelativeUrl(floatingVideo.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-bold text-[10px]"
                >
                  فتح الرابط أو التحميل ↗
                </a>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 w-full">
                  <div className={`w-11 h-11 rounded-full bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center shrink-0 ${isFloatingVideoPlaying ? 'animate-pulse' : ''}`}>
                    <Music className="w-5 h-5 text-emerald-300" />
                  </div>
                  <div className="min-w-0 flex-1 text-right">
                    <div className="text-xs font-black text-emerald-300 truncate">{floatingVideo.title}</div>
                    <div className="text-[10px] text-slate-300">
                      {isFloatingVideoPlaying ? 'يعمل بالخلفية وشاشة القفل 🎧' : 'متوقف مؤقتاً ⏸️'}
                    </div>
                  </div>
                </div>
                {floatingAudioBlocked && (
                  <button
                    type="button"
                    onClick={() => handlePlayFloatingMedia()}
                    className="w-full py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg font-black text-[11px] animate-bounce cursor-pointer"
                  >
                    اضغط هنا لتفعيل الصوت 🔊
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="relative w-full h-32 sm:h-36 bg-black flex items-center justify-center overflow-hidden group">
            {floatingVideoError ? (
              <div className="p-3 text-center space-y-1.5 text-[11px] text-rose-300">
                <div>⚠️ تعذر تشغيل الفيديو في المشغل العائم (ربما حُذف الملف أو الصيغة غير مدعومة).</div>
                <a
                  href={toSafeHttpOrRelativeUrl(floatingVideo.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-bold text-[10px]"
                >
                  فتح الرابط أو التحميل ↗
                </a>
              </div>
            ) : (
              <>
                {(() => {
                  const playableFloatingUrl = normalizePlayableVideoUrl(floatingVideo.url);
                  if (!playableFloatingUrl) return null;
                  return (
                    <video
                      ref={floatingVideoRef}
                      src={playableFloatingUrl}
                      autoPlay
                      playsInline
                      preload="metadata"
                      {...({ autoPictureInPicture: true } as React.VideoHTMLAttributes<HTMLVideoElement> & { autoPictureInPicture?: boolean })}
                      muted={floatingSilentVideoMode ? isFloatingVideoMuted : true}
                      onLoadedMetadata={(e) => {
                        const targetTime = floatingAudioRef.current?.currentTime || floatingVideo.currentTime || 0;
                        if (targetTime > 0.2) {
                          e.currentTarget.currentTime = targetTime;
                        }
                      }}
                      onPlay={() => {
                        if (isSyncingMediaRef.current || Date.now() < suppressVisualSyncUntilRef.current) return;
                        if (floatingAudioRef.current?.paused) {
                          isSyncingMediaRef.current = true;
                          isFloatingManualPauseRef.current = false;
                          floatingAudioRef.current.play().catch(() => {});
                          setIsFloatingVideoPlaying(true);
                          setTimeout(() => {
                            isSyncingMediaRef.current = false;
                          }, 120);
                        }
                      }}
                      onPause={() => {
                        if (isSyncingMediaRef.current || Date.now() < suppressVisualSyncUntilRef.current) return;
                        if (document.visibilityState === 'hidden' && !(document as DocumentWithPictureInPicture).pictureInPictureElement) {
                          return;
                        }
                        if (floatingAudioRef.current && !floatingAudioRef.current.paused) {
                          isSyncingMediaRef.current = true;
                          isFloatingManualPauseRef.current = true;
                          floatingAudioRef.current.pause();
                          setIsFloatingVideoPlaying(false);
                          setTimeout(() => {
                            isSyncingMediaRef.current = false;
                          }, 120);
                        }
                      }}
                      onSeeked={(e) => {
                        if (isSyncingMediaRef.current || Date.now() < suppressVisualSyncUntilRef.current || !floatingAudioRef.current) return;
                        const t = e.currentTarget.currentTime;
                        if (Math.abs(floatingAudioRef.current.currentTime - t) > 0.45) {
                          isSyncingMediaRef.current = true;
                          floatingAudioRef.current.currentTime = t;
                          setFloatingProgress((p) => ({ ...p, currentTime: t }));
                          setTimeout(() => {
                            isSyncingMediaRef.current = false;
                          }, 120);
                        }
                      }}
                      onTimeUpdate={(e) => {
                        if (!floatingSilentVideoModeRef.current) return;
                        const el = e.currentTarget;
                        const dur = el.duration && isFinite(el.duration) ? el.duration : 0;
                        setFloatingProgress({ currentTime: el.currentTime || 0, duration: dur });
                        const cur = floatingVideoStateRef.current;
                        if (cur && dur > 0) {
                          const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;
                          mediaSessionManager.updateMediaState(mediaId, {
                            currentTime: el.currentTime,
                            duration: dur,
                            playbackRate: el.playbackRate || 1
                          });
                        }
                      }}
                      onEnded={() => {
                        if (!floatingSilentVideoModeRef.current) return;
                        if (playAdjacentWallMedia('auto-next')) return;
                        showToast('انتهى تشغيل الفيديو 🎬', 'info');
                        handleStopFloatingVideo();
                      }}
                      onError={(e) => {
                        const el = e.currentTarget;
                        const cur = floatingVideoStateRef.current;
                        if (!floatingVideoFallbackTriedRef.current && cur?.url && el.src !== cur.url) {
                          floatingVideoFallbackTriedRef.current = true;
                          el.src = cur.url;
                          el.play().catch(() => {});
                          return;
                        }
                        setFloatingVideoError(true);
                      }}
                      className="w-full h-full object-contain"
                    />
                  );
                })()}
                {floatingAudioBlocked && (
                  <button
                    type="button"
                    onClick={() => handlePlayFloatingMedia()}
                    className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-1.5 text-amber-300 font-bold text-xs cursor-pointer z-10 hover:bg-black/60 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg animate-bounce">
                      <Volume2 className="w-5 h-5" />
                    </div>
                    <span>اضغط هنا لتشغيل صوت الفيديو 🔊</span>
                  </button>
                )}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (isFloatingVideoPlaying) {
                        handlePauseFloatingMedia();
                      } else {
                        handlePlayFloatingMedia();
                      }
                    }}
                    className="w-8 h-8 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center shadow-md cursor-pointer transition-transform active:scale-90"
                    title={isFloatingVideoPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
                  >
                    {isFloatingVideoPlaying ? <Pause className="w-4 h-4 fill-slate-950" /> : <Play className="w-4 h-4 fill-slate-950 ml-0.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFloatingMute}
                    className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center shadow-md cursor-pointer transition-colors"
                    title={isFloatingVideoMuted ? 'تفعيل الصوت' : 'كتم الصوت'}
                  >
                    {isFloatingVideoMuted ? <VolumeX className="w-4 h-4 text-rose-300" /> : <Volume2 className="w-4 h-4 text-amber-300" />}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Seekable Progress & Playlist Controls Bar */}
        <div className="px-2 py-1.5 bg-slate-900/95 border-t border-slate-800 space-y-1">
          {floatingProgress.duration > 0 && (
            <div className="flex items-center gap-1.5 text-[9px] font-mono text-slate-300" dir="ltr">
              <span className="shrink-0">{formatMediaClock(floatingProgress.currentTime)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, Math.floor(floatingProgress.duration))}
                value={Math.min(Math.floor(floatingProgress.duration), Math.floor(floatingProgress.currentTime))}
                onChange={(e) => {
                  const nextTime = Number(e.target.value);
                  setFloatingProgress((p) => ({ ...p, currentTime: nextTime }));
                  isSyncingMediaRef.current = true;
                  if (floatingAudioRef.current && floatingVideo.type !== 'youtube') {
                    floatingAudioRef.current.currentTime = nextTime;
                  }
                  if (floatingVideoRef.current && floatingVideo.type === 'video') {
                    floatingVideoRef.current.currentTime = nextTime;
                  }
                  if (floatingVideo.type === 'youtube' && youtubeIframeRef.current) {
                    youtubeIframeRef.current.contentWindow?.postMessage(
                      JSON.stringify({ event: 'command', func: 'seekTo', args: [nextTime, true] }),
                      '*'
                    );
                  }
                  setTimeout(() => {
                    isSyncingMediaRef.current = false;
                  }, 120);
                }}
                className="flex-1 h-1 accent-amber-400 cursor-pointer"
              />
              <span className="shrink-0">{formatMediaClock(floatingProgress.duration)}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => playAdjacentWallMedia('prev')}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors"
                title="السابق في الحائط"
              >
                <SkipBack className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isFloatingVideoPlaying) {
                    handlePauseFloatingMedia();
                  } else {
                    handlePlayFloatingMedia();
                  }
                }}
                className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] flex items-center gap-1 cursor-pointer transition-colors"
                title={isFloatingVideoPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              >
                {isFloatingVideoPlaying ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => playAdjacentWallMedia('next')}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors"
                title="التالي في الحائط"
              >
                <SkipForward className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
              {floatingVideo.type !== 'youtube' && (
                <button
                  type="button"
                  onClick={handleToggleFloatingMute}
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors"
                  title={isFloatingVideoMuted ? 'إلغاء الكتم' : 'كتم الصوت'}
                >
                  {isFloatingVideoMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-amber-300" />}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setWallAutoPlayNext((v) => !v)}
              className={`px-1.5 py-0.5 rounded text-[9px] font-bold flex items-center gap-1 cursor-pointer transition-colors border ${
                wallAutoPlayNext
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
              title="التشغيل التلقائي للمقطع التالي في الحائط"
            >
              <Repeat className="w-2.5 h-2.5" />
              <span>تلقائي</span>
            </button>
          </div>
        </div>

        {/* Persistent Sub-bar indicator with Drag hint */}
        <div
          onPointerDown={handleFloatingDragStart}
          onPointerMove={handleFloatingDragMove}
          onPointerUp={handleFloatingDragEnd}
          onPointerCancel={handleFloatingDragEnd}
          className="px-2 py-0.5 bg-slate-950 border-t border-slate-800 text-[10px] text-amber-300 flex items-center justify-between select-none cursor-grab active:cursor-grabbing touch-none"
        >
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
            <span>مشغل عائم حر (اسحب للتحريك) ⠿</span>
          </span>
          <span className="text-slate-400 text-[9px]">انقر ✕ للإيقاف يدوياً</span>
        </div>
      </div>
    </div>
  );
};
