import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { User, WallPost } from '../types/chat';
import type { FloatingMediaItem } from '../components/FloatingMediaPlayer';
import {
  isVideoMediaUrl,
  isAudioMediaUrl,
  normalizePlayableVideoUrl,
  normalizePlayableAudioUrl,
  normalizeBackgroundAudioTrackUrl
} from '../utils/mediaUrl';
import { extractYouTubeVideoId, getYouTubeThumbnailUrl, getYouTubeWatchUrl } from '../utils/youtube';
import {
  requestScreenWakeLock,
  pauseKeepAliveAudio,
  resumeKeepAliveAudio,
  updateMediaSessionMetadata,
  ensureBackgroundStreamForYouTube,
  stopBackgroundStreamForYouTube
} from '../utils/connectionKeepAlive';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import type { DocumentWithPictureInPicture, VideoElementWithPictureInPicture } from '../types/domExtensions';

interface UseFloatingMediaPlayerParams {
  wallPostsRef: React.MutableRefObject<WallPost[]>;
  currentUserRef: React.MutableRefObject<User | null>;
  keepAlivePlayerEnabled: boolean;
  buildKeepAliveMediaInfo: (username?: string, room?: string) => {
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
  };
  setPlayingYouTubePostId: React.Dispatch<React.SetStateAction<string | null>>;
  activeMediaViewerType?: 'image' | 'video';
  activeStoryViewerMediaType?: 'image' | 'video';
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function useFloatingMediaPlayer({
  wallPostsRef,
  currentUserRef,
  keepAlivePlayerEnabled,
  buildKeepAliveMediaInfo,
  setPlayingYouTubePostId,
  activeMediaViewerType,
  activeStoryViewerMediaType,
  showToast
}: UseFloatingMediaPlayerParams) {
  const [floatingVideo, setFloatingVideo] = useState<FloatingMediaItem | null>(null);
  const [isFloatingVideoMuted, setIsFloatingVideoMuted] = useState(false);
  const [isFloatingVideoPlaying, setIsFloatingVideoPlaying] = useState(true);
  const [isFloatingVideoMinimized, setIsFloatingVideoMinimized] = useState(false);
  const isFloatingVideoMinimizedRef = useRef<boolean>(false);
  useEffect(() => {
    isFloatingVideoMinimizedRef.current = isFloatingVideoMinimized;
  }, [isFloatingVideoMinimized]);
  const [floatingAudioBlocked, setFloatingAudioBlocked] = useState(false);
  const [floatingVideoError, setFloatingVideoError] = useState(false);
  const [floatingProgress, setFloatingProgress] = useState<{ currentTime: number; duration: number }>({
    currentTime: 0,
    duration: 0
  });
  const [wallAutoPlayNext, setWallAutoPlayNext] = useState<boolean>(true);
  const wallAutoPlayNextRef = useRef<boolean>(true);
  useEffect(() => {
    wallAutoPlayNextRef.current = wallAutoPlayNext;
  }, [wallAutoPlayNext]);

  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const floatingVideoRef = useRef<HTMLVideoElement | null>(null);
  const floatingAudioRef = useRef<HTMLAudioElement | null>(null);
  const youtubeIframeRef = useRef<HTMLIFrameElement | null>(null);
  const floatingVideoStateRef = useRef<FloatingMediaItem | null>(floatingVideo);
  useEffect(() => {
    floatingVideoStateRef.current = floatingVideo;
  }, [floatingVideo]);
  const isFloatingVideoPlayingRef = useRef<boolean>(true);
  useEffect(() => {
    isFloatingVideoPlayingRef.current = isFloatingVideoPlaying;
  }, [isFloatingVideoPlaying]);
  const isFloatingManualPauseRef = useRef<boolean>(false);
  const isSyncingMediaRef = useRef<boolean>(false);
  const suppressVisualSyncUntilRef = useRef<number>(0);
  const bgAudioFallbackTriedRef = useRef<boolean>(false);
  const [floatingSilentVideoMode, setFloatingSilentVideoMode] = useState<boolean>(false);
  const floatingSilentVideoModeRef = useRef<boolean>(false);
  const floatingVideoFallbackTriedRef = useRef<boolean>(false);
  const youTubeBgWarnedRef = useRef<boolean>(false);
  const startFloatingVideoRef = useRef<((videoData: FloatingMediaItem) => void) | null>(null);

  const formatMediaClock = (secs?: number) => {
    if (!secs || !isFinite(secs) || secs < 0) return '00:00';
    const total = Math.floor(secs);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const rem = total % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const floatingDragRef = useRef<{
    startX: number;
    startY: number;
    initialX: number;
    initialY: number;
    isDragging: boolean;
  }>({ startX: 0, startY: 0, initialX: 0, initialY: 0, isDragging: false });

  const handleFloatingDragStart = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('a') || target.closest('input')) return;

    const el = document.getElementById('persistent-floating-player-container');
    const rect = el?.getBoundingClientRect() || { left: 16, top: window.innerHeight - 200 };

    floatingDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialX: rect.left,
      initialY: rect.top,
      isDragging: true
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!floatingDragRef.current.isDragging) return;
      const dx = ev.clientX - floatingDragRef.current.startX;
      const dy = ev.clientY - floatingDragRef.current.startY;

      const playerEl = document.getElementById('persistent-floating-player-container');
      const width = playerEl?.offsetWidth || 260;
      const height = playerEl?.offsetHeight || 60;

      const maxX = Math.max(8, window.innerWidth - width - 8);
      const maxY = Math.max(8, window.innerHeight - height - 8);

      const newX = Math.max(8, Math.min(maxX, floatingDragRef.current.initialX + dx));
      const newY = Math.max(8, Math.min(maxY, floatingDragRef.current.initialY + dy));

      setFloatingPos({ x: newX, y: newY });
    };

    const onPointerUp = () => {
      floatingDragRef.current.isDragging = false;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }, []);

  const handleFloatingDragMove = useCallback((_e: React.PointerEvent) => {}, []);
  const handleFloatingDragEnd = useCallback((_e: React.PointerEvent) => {
    floatingDragRef.current.isDragging = false;
  }, []);

  const playAdjacentWallMedia = useCallback((direction: 'next' | 'prev' | 'auto-next'): boolean => {
    const currentFloating = floatingVideoStateRef.current;
    const playablePosts = wallPostsRef.current.filter((post) => {
      const ytId = post.youtubeVideo?.id || extractYouTubeVideoId(post.text);
      if (ytId) return true;
      if (!post.mediaUrl) return false;
      return isVideoMediaUrl(post.mediaUrl, post.mediaType) || isAudioMediaUrl(post.mediaUrl, post.mediaType);
    });

    if (playablePosts.length === 0) return false;

    const currentIdx = currentFloating?.postId
      ? playablePosts.findIndex((p) => p.id === currentFloating.postId)
      : -1;

    if (direction === 'auto-next') {
      if (!wallAutoPlayNextRef.current) return false;
      if (currentIdx < 0 || currentIdx + 1 >= playablePosts.length) return false;
    }

    let targetIdx = 0;
    if (currentIdx >= 0) {
      targetIdx =
        direction === 'prev'
          ? (currentIdx - 1 + playablePosts.length) % playablePosts.length
          : (currentIdx + 1) % playablePosts.length;
    }

    const targetPost = playablePosts[targetIdx];
    if (!targetPost || !startFloatingVideoRef.current) return false;

    const ytId = targetPost.youtubeVideo?.id || extractYouTubeVideoId(targetPost.text);
    if (ytId) {
      const ytInfo = targetPost.youtubeVideo || {
        id: ytId,
        title: 'فيديو يوتيوب',
        thumbnail: getYouTubeThumbnailUrl(ytId),
        url: getYouTubeWatchUrl(ytId)
      };
      setPlayingYouTubePostId(targetPost.id);
      startFloatingVideoRef.current({
        url: ytInfo.url || getYouTubeWatchUrl(ytId),
        title: ytInfo.title || 'فيديو يوتيوب',
        type: 'youtube',
        youtubeId: ytId,
        author: targetPost.username,
        postId: targetPost.id
      });
      return true;
    }

    const isPostAudio = isAudioMediaUrl(targetPost.mediaUrl, targetPost.mediaType);
    if (isPostAudio && targetPost.mediaUrl) {
      startFloatingVideoRef.current({
        url: normalizePlayableAudioUrl(targetPost.mediaUrl),
        title: `صوت @${targetPost.username}`,
        type: 'audio',
        author: targetPost.username,
        postId: targetPost.id
      });
      return true;
    }

    if (targetPost.mediaUrl) {
      startFloatingVideoRef.current({
        url: normalizePlayableVideoUrl(targetPost.mediaUrl),
        title: `فيديو @${targetPost.username}`,
        type: 'video',
        author: targetPost.username,
        postId: targetPost.id
      });
      return true;
    }

    return false;
  }, [wallPostsRef, setPlayingYouTubePostId]);

  const handlePlayFloatingMedia = useCallback(() => {
    isFloatingManualPauseRef.current = false;
    isFloatingVideoPlayingRef.current = true;
    suppressVisualSyncUntilRef.current = Date.now() + 500;
    const currentFloating = floatingVideoStateRef.current;
    if (currentFloating?.type === 'youtube') {
      ensureBackgroundStreamForYouTube();
      if (youtubeIframeRef.current) {
        youtubeIframeRef.current.contentWindow?.postMessage('{"event":"command","func":"playVideo","args":""}', '*');
      }
    } else {
      pauseKeepAliveAudio();
      if (floatingAudioRef.current && !floatingSilentVideoModeRef.current && floatingAudioRef.current.getAttribute('src')) {
        floatingAudioRef.current
          .play()
          .then(() => setFloatingAudioBlocked(false))
          .catch(() => setFloatingAudioBlocked(true));
      }
      if (
        currentFloating?.type === 'video' &&
        floatingVideoRef.current &&
        (!isFloatingVideoMinimizedRef.current || Boolean((document as DocumentWithPictureInPicture).pictureInPictureElement))
      ) {
        isSyncingMediaRef.current = true;
        floatingVideoRef.current.play().catch(() => {});
        setTimeout(() => {
          isSyncingMediaRef.current = false;
        }, 120);
      }
    }
    setIsFloatingVideoPlaying(true);
    if (currentFloating) {
      const mediaId = `floating-${currentFloating.postId || currentFloating.youtubeId || 'video'}`;
      mediaSessionManager.updateMediaState(mediaId, { isPlaying: true });
    }
  }, []);

  const handlePauseFloatingMedia = useCallback((isInterruption = false) => {
    isFloatingManualPauseRef.current = true;
    isFloatingVideoPlayingRef.current = false;
    isSyncingMediaRef.current = true;
    suppressVisualSyncUntilRef.current = Date.now() + 500;
    const currentFloating = floatingVideoStateRef.current;
    if (floatingAudioRef.current) {
      floatingAudioRef.current.pause();
    }
    if (floatingVideoRef.current) {
      floatingVideoRef.current.pause();
    }
    setTimeout(() => {
      isSyncingMediaRef.current = false;
    }, 120);
    if (currentFloating?.type === 'youtube' && youtubeIframeRef.current) {
      youtubeIframeRef.current.contentWindow?.postMessage('{"event":"command","func":"pauseVideo","args":""}', '*');
      stopBackgroundStreamForYouTube();
    }
    setIsFloatingVideoPlaying(false);
    if (currentFloating && !isInterruption) {
      const mediaId = `floating-${currentFloating.postId || currentFloating.youtubeId || 'video'}`;
      mediaSessionManager.updateMediaState(mediaId, { isPlaying: false });
    }
  }, []);

  const handleTogglePiP = useCallback(async () => {
    try {
      const pipDoc = typeof document !== 'undefined' ? (document as DocumentWithPictureInPicture) : null;
      if (pipDoc && 'pictureInPictureElement' in pipDoc && pipDoc.pictureInPictureElement) {
        await pipDoc.exitPictureInPicture?.();
      } else if (floatingVideoRef.current && pipDoc && 'pictureInPictureEnabled' in pipDoc && pipDoc.pictureInPictureEnabled) {
        await (floatingVideoRef.current as VideoElementWithPictureInPicture).requestPictureInPicture?.();
        showToast('تم تفعيل وضع صورة داخل صورة (PiP) يعمل فوق جميع التطبيقات! 🪟', 'info');
      }
    } catch (err) {
      console.warn('PiP error', err);
    }
  }, [showToast]);

  const handleStopFloatingVideo = useCallback(() => {
    const currentFloating = floatingVideoStateRef.current;
    isFloatingManualPauseRef.current = true;
    isFloatingVideoPlayingRef.current = false;
    bgAudioFallbackTriedRef.current = false;
    floatingSilentVideoModeRef.current = false;
    floatingVideoFallbackTriedRef.current = false;
    youTubeBgWarnedRef.current = false;
    if (typeof document !== 'undefined' && (document as DocumentWithPictureInPicture).pictureInPictureElement) {
      (document as DocumentWithPictureInPicture).exitPictureInPicture?.().catch(() => {});
    }
    if (floatingAudioRef.current) {
      floatingAudioRef.current.pause();
      floatingAudioRef.current.src = '';
    }
    if (floatingVideoRef.current) {
      floatingVideoRef.current.pause();
      floatingVideoRef.current.src = '';
    }
    if (youtubeIframeRef.current) {
      youtubeIframeRef.current.contentWindow?.postMessage('{"event":"command","func":"stopVideo","args":""}', '*');
    }
    stopBackgroundStreamForYouTube();
    if (currentFloating) {
      const mediaId = `floating-${currentFloating.postId || currentFloating.youtubeId || 'video'}`;
      mediaSessionManager.deactivateMedia(mediaId);
    }
    setFloatingVideo(null);
    setPlayingYouTubePostId(null);
    setIsFloatingVideoPlaying(false);
    setFloatingAudioBlocked(false);
    setFloatingVideoError(false);
    setFloatingSilentVideoMode(false);
    setFloatingProgress({ currentTime: 0, duration: 0 });
    if (keepAlivePlayerEnabled && !mediaSessionManager.isCallModeActive()) {
      updateMediaSessionMetadata(
        buildKeepAliveMediaInfo(currentUserRef.current?.username, currentUserRef.current?.room)
      );
      resumeKeepAliveAudio(false);
    }
    showToast('تم إيقاف تشغيل المقطع يدوياً ⏹️', 'info');
  }, [keepAlivePlayerEnabled, buildKeepAliveMediaInfo, currentUserRef, setPlayingYouTubePostId, showToast]);

  const handleStartFloatingVideo = useCallback((videoData: FloatingMediaItem) => {
    isFloatingManualPauseRef.current = false;
    isFloatingVideoPlayingRef.current = true;
    bgAudioFallbackTriedRef.current = false;
    floatingSilentVideoModeRef.current = false;
    floatingVideoFallbackTriedRef.current = false;
    suppressVisualSyncUntilRef.current = Date.now() + 600;
    youTubeBgWarnedRef.current = false;
    setFloatingAudioBlocked(false);
    setFloatingVideoError(false);
    setFloatingSilentVideoMode(false);
    setFloatingProgress({ currentTime: videoData.currentTime || 0, duration: 0 });
    const resolvedType = videoData.type || 'video';
    const isVid = resolvedType === 'video';
    const isAud = resolvedType === 'audio';
    const isHtml5Media = isVid || isAud;
    const playableUrl = isAud
      ? normalizePlayableAudioUrl(videoData.url)
      : isVid
      ? normalizePlayableVideoUrl(videoData.url)
      : videoData.url;
    const bgAudioUrl = isAud
      ? playableUrl
      : isVid
      ? normalizeBackgroundAudioTrackUrl(videoData.url)
      : '';
    const mediaId = `floating-${videoData.postId || videoData.youtubeId || 'video'}`;

    if (!isVid && floatingVideoRef.current) {
      floatingVideoRef.current.pause();
      floatingVideoRef.current.src = '';
    }

    if (isHtml5Media) {
      pauseKeepAliveAudio();
    }

    const artwork = videoData.youtubeId ? getYouTubeThumbnailUrl(videoData.youtubeId) : '/pwa-192x192.png';
    mediaSessionManager.activateMedia({
      id: mediaId,
      kind: isHtml5Media ? 'wall-video' : 'wall-youtube',
      title: videoData.title || (isAud ? 'مقطع صوتي من الحائط' : 'فيديو الحائط المستمر'),
      artist: videoData.author ? `@${videoData.author} • شات حسان برو` : 'حائط شات حسان برو',
      album: 'وسائط الحائط والدردشة',
      artworkUrl: artwork,
      currentTime: videoData.currentTime || 0,
      playbackRate: 1,
      isPlaying: true,
      onPlay: () => handlePlayFloatingMedia(),
      onPause: () => handlePauseFloatingMedia(false),
      onStop: () => handleStopFloatingVideo(),
      onSeekTo: (seekTime: number) => {
        if (floatingAudioRef.current && isHtml5Media) floatingAudioRef.current.currentTime = seekTime;
        if (floatingVideoRef.current && isVid) floatingVideoRef.current.currentTime = seekTime;
        if (resolvedType === 'youtube' && youtubeIframeRef.current) {
          youtubeIframeRef.current.contentWindow?.postMessage(
            JSON.stringify({ event: 'command', func: 'seekTo', args: [seekTime, true] }),
            '*'
          );
        }
        setFloatingProgress((p) => ({ ...p, currentTime: seekTime }));
        mediaSessionManager.updateMediaState(mediaId, { currentTime: seekTime });
      },
      onNextTrack: () => {
        playAdjacentWallMedia('next');
      },
      onPreviousTrack: () => {
        playAdjacentWallMedia('prev');
      },
      onInterruptPause: () => handlePauseFloatingMedia(true),
      onInterruptResume: () => handlePlayFloatingMedia()
    });

    if (isHtml5Media && floatingAudioRef.current) {
      try {
        floatingAudioRef.current.src = bgAudioUrl;
        if (videoData.currentTime && videoData.currentTime > 0) {
          floatingAudioRef.current.currentTime = videoData.currentTime;
        }
        floatingAudioRef.current.muted = false;
        const playPromise = floatingAudioRef.current.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => setFloatingAudioBlocked(false))
            .catch((err) => {
              console.warn('Audio play error', err);
              setFloatingAudioBlocked(true);
            });
        }
      } catch (err) {
        console.warn('Sync audio load error', err);
        setFloatingAudioBlocked(true);
      }
    } else if (!isHtml5Media) {
      if (floatingAudioRef.current) {
        floatingAudioRef.current.pause();
        floatingAudioRef.current.src = '';
      }
      ensureBackgroundStreamForYouTube();
    }

    const nextFloating: FloatingMediaItem = {
      url: playableUrl,
      title: videoData.title,
      type: resolvedType,
      author: videoData.author,
      postId: videoData.postId,
      youtubeId: videoData.youtubeId,
      currentTime: videoData.currentTime || 0
    };
    floatingVideoStateRef.current = nextFloating;
    setFloatingVideo(nextFloating);
    setIsFloatingVideoPlaying(true);
    setIsFloatingVideoMinimized(false);
    setIsFloatingVideoMuted(false);

    requestScreenWakeLock().catch(() => {});
  }, [handlePlayFloatingMedia, handlePauseFloatingMedia, handleStopFloatingVideo, playAdjacentWallMedia]);

  useEffect(() => {
    startFloatingVideoRef.current = handleStartFloatingVideo;
  }, [handleStartFloatingVideo]);

  useEffect(() => {
    const cur = floatingVideoStateRef.current;
    if (!cur || cur.type !== 'video' || !floatingVideoRef.current) return;
    if (isFloatingVideoMinimized) {
      if (!(document as DocumentWithPictureInPicture).pictureInPictureElement) {
        isSyncingMediaRef.current = true;
        suppressVisualSyncUntilRef.current = Date.now() + 700;
        floatingVideoRef.current.pause();
        setTimeout(() => {
          isSyncingMediaRef.current = false;
        }, 180);
      }
    } else if (floatingAudioRef.current) {
      isSyncingMediaRef.current = true;
      suppressVisualSyncUntilRef.current = Date.now() + 700;
      floatingVideoRef.current.currentTime = floatingAudioRef.current.currentTime;
      if (!floatingAudioRef.current.paused) {
        floatingVideoRef.current.play().catch(() => {});
      }
      setTimeout(() => {
        isSyncingMediaRef.current = false;
      }, 180);
    }
  }, [isFloatingVideoMinimized]);

  useEffect(() => {
    const handleYouTubeMessage = (event: MessageEvent) => {
      if (
        !event.origin ||
        (!event.origin.includes('youtube.com') && !event.origin.includes('youtube-nocookie.com'))
      ) {
        return;
      }
      const cur = floatingVideoStateRef.current;
      if (!cur || cur.type !== 'youtube') return;

      let rawPayload: unknown = event.data;
      if (typeof rawPayload === 'string') {
        try {
          rawPayload = JSON.parse(rawPayload) as unknown;
        } catch {
          return;
        }
      }
      if (!rawPayload || typeof rawPayload !== 'object') return;
      const payload = rawPayload as { event?: string; info?: { currentTime?: number; duration?: number; playerState?: number } };
      const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;

      if (payload.event === 'infoDelivery' && payload.info) {
        const info = payload.info;
        if (typeof info.currentTime === 'number' || typeof info.duration === 'number') {
          setFloatingProgress((prev) => {
            const nextTime = typeof info.currentTime === 'number' ? info.currentTime : prev.currentTime;
            const nextDur = typeof info.duration === 'number' && info.duration > 0 ? info.duration : prev.duration;
            mediaSessionManager.updateMediaState(mediaId, {
              currentTime: nextTime,
              duration: nextDur || undefined
            });
            return { currentTime: nextTime, duration: nextDur };
          });
        }
        if (typeof info.playerState === 'number') {
          if (info.playerState === 1) {
            setIsFloatingVideoPlaying(true);
            mediaSessionManager.updateMediaState(mediaId, { isPlaying: true });
          } else if (info.playerState === 2) {
            setIsFloatingVideoPlaying(false);
            mediaSessionManager.updateMediaState(mediaId, { isPlaying: false });
          } else if (info.playerState === 0) {
            if (!playAdjacentWallMedia('auto-next')) {
              showToast('انتهى تشغيل فيديو يوتيوب 🎬', 'info');
              handleStopFloatingVideo();
            }
          }
        }
      } else if (payload.event === 'onStateChange' && typeof payload.info === 'number') {
        if (payload.info === 1) {
          setIsFloatingVideoPlaying(true);
          mediaSessionManager.updateMediaState(mediaId, { isPlaying: true });
        } else if (payload.info === 2) {
          setIsFloatingVideoPlaying(false);
          mediaSessionManager.updateMediaState(mediaId, { isPlaying: false });
        } else if (payload.info === 0) {
          if (!playAdjacentWallMedia('auto-next')) {
            showToast('انتهى تشغيل فيديو يوتيوب 🎬', 'info');
            handleStopFloatingVideo();
          }
        }
      }
    };

    window.addEventListener('message', handleYouTubeMessage);
    return () => window.removeEventListener('message', handleYouTubeMessage);
  }, [handleStopFloatingVideo, playAdjacentWallMedia, showToast]);

  useEffect(() => {
    const handleVisibility = () => {
      const currentFloating = floatingVideoStateRef.current;
      if (!currentFloating) return;
      const shouldBePlaying = isFloatingVideoPlayingRef.current && !isFloatingManualPauseRef.current;

      if (document.visibilityState === 'hidden') {
        if (currentFloating.type === 'youtube' && shouldBePlaying) {
          ensureBackgroundStreamForYouTube();
          if (youtubeIframeRef.current) {
            youtubeIframeRef.current.contentWindow?.postMessage('{"event":"command","func":"playVideo","args":""}', '*');
          }
          if (!youTubeBgWarnedRef.current) {
            youTubeBgWarnedRef.current = true;
            showToast('ملاحظة: متصفح الجوال قد يوقف مشغل يوتيوب المضمّن عند قفل الشاشة؛ ليعمل بالخلفية استخدم "تطبيق يوتيوب" ↗', 'info');
          }
          return;
        }

        if (
          currentFloating.type === 'video' &&
          floatingVideoRef.current &&
          !(document as DocumentWithPictureInPicture).pictureInPictureElement
        ) {
          isSyncingMediaRef.current = true;
          suppressVisualSyncUntilRef.current = Date.now() + 1200;
          floatingVideoRef.current.pause();
          setTimeout(() => {
            isSyncingMediaRef.current = false;
          }, 180);
        }

        if ((currentFloating.type === 'video' || currentFloating.type === 'audio') && shouldBePlaying && floatingAudioRef.current?.paused) {
          floatingAudioRef.current.play().catch(() => {});
        }
      } else {
        if (currentFloating.type === 'video' && floatingAudioRef.current && floatingVideoRef.current) {
          const audioCur = floatingAudioRef.current.currentTime;
          isSyncingMediaRef.current = true;
          suppressVisualSyncUntilRef.current = Date.now() + 800;
          if (Math.abs(floatingVideoRef.current.currentTime - audioCur) > 0.25) {
            floatingVideoRef.current.currentTime = audioCur;
          }
          if (shouldBePlaying) {
            if (floatingAudioRef.current.paused) floatingAudioRef.current.play().catch(() => {});
            if (!isFloatingVideoMinimizedRef.current && floatingVideoRef.current.paused) {
              floatingVideoRef.current.play().catch(() => {});
            }
          }
          setTimeout(() => {
            isSyncingMediaRef.current = false;
          }, 180);
        } else if (currentFloating.type === 'audio' && floatingAudioRef.current && shouldBePlaying) {
          if (floatingAudioRef.current.paused) floatingAudioRef.current.play().catch(() => {});
        } else if (currentFloating.type === 'youtube' && shouldBePlaying && youtubeIframeRef.current) {
          youtubeIframeRef.current.contentWindow?.postMessage('{"event":"command","func":"playVideo","args":""}', '*');
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [showToast]);

  useEffect(() => {
    const isModalVideoActive =
      activeMediaViewerType === 'video' || activeStoryViewerMediaType === 'video';
    if (isModalVideoActive) {
      pauseKeepAliveAudio();
    } else if (keepAlivePlayerEnabled && !floatingVideoStateRef.current && !mediaSessionManager.isCallModeActive()) {
      resumeKeepAliveAudio();
    }
  }, [activeMediaViewerType, activeStoryViewerMediaType, keepAlivePlayerEnabled]);

  return {
    floatingVideo,
    setFloatingVideo,
    isFloatingVideoMuted,
    setIsFloatingVideoMuted,
    isFloatingVideoPlaying,
    setIsFloatingVideoPlaying,
    isFloatingVideoMinimized,
    setIsFloatingVideoMinimized,
    isFloatingVideoMinimizedRef,
    floatingAudioBlocked,
    setFloatingAudioBlocked,
    floatingVideoError,
    setFloatingVideoError,
    floatingProgress,
    setFloatingProgress,
    wallAutoPlayNext,
    setWallAutoPlayNext,
    floatingPos,
    setFloatingPos,
    floatingVideoRef,
    floatingAudioRef,
    youtubeIframeRef,
    floatingVideoStateRef,
    isFloatingVideoPlayingRef,
    isFloatingManualPauseRef,
    isSyncingMediaRef,
    suppressVisualSyncUntilRef,
    bgAudioFallbackTriedRef,
    floatingSilentVideoMode,
    setFloatingSilentVideoMode,
    floatingSilentVideoModeRef,
    floatingVideoFallbackTriedRef,
    formatMediaClock,
    handleFloatingDragStart,
    handleFloatingDragMove,
    handleFloatingDragEnd,
    playAdjacentWallMedia,
    handlePlayFloatingMedia,
    handlePauseFloatingMedia,
    handleTogglePiP,
    handleStopFloatingVideo,
    handleStartFloatingVideo
  };
}
