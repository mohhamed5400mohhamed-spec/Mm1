import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Eye,
  Heart,
  Star,
  Send,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  BookmarkCheck,
  Trash2,
  Download
} from 'lucide-react';
import type { StoryItem } from '../types/chat';
import { normalizePlayableVideoUrl, optimizeCloudinaryImageUrl } from '../utils/mediaUrl';
import { useEscapeKey } from '../utils/useEscapeKey';

export interface StoryHighlightItem {
  id: string;
  title: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  savedAt: number;
}

export const StoryHighlightsStrip: React.FC<{
  highlights: StoryHighlightItem[];
  onSelect?: (h: StoryHighlightItem) => void;
}> = ({ highlights, onSelect }) => {
  if (!highlights || highlights.length === 0) return null;
  return (
    <div className="flex items-center gap-2.5 overflow-x-auto pb-1.5 pt-1" dir="rtl">
      {highlights.map((h) => (
        <button
          key={h.id}
          type="button"
          onClick={() => onSelect?.(h)}
          className="flex flex-col items-center gap-1 shrink-0 group"
        >
          <div className="w-12 h-12 rounded-full p-0.5 bg-gradient-to-tr from-amber-500 via-rose-500 to-indigo-500">
            <div className="w-full h-full rounded-full overflow-hidden bg-slate-900 border border-white/20">
              {h.mediaType === 'image' ? (
                <img src={optimizeCloudinaryImageUrl(h.mediaUrl, { maxWidth: 64, quality: 'low' }) || h.mediaUrl} alt={h.title} loading="lazy" decoding="async" className="w-full h-full object-cover group-hover:scale-105 transition" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-amber-300 text-xs font-bold">🎥</div>
              )}
            </div>
          </div>
          <span className="text-[10px] text-slate-600 dark:text-slate-300 max-w-[54px] truncate font-medium">
            {h.title}
          </span>
        </button>
      ))}
    </div>
  );
};

export const InstagramStoryViewer: React.FC<{
  isOpen: boolean;
  stories: StoryItem[];
  initialStoryId: string | null;
  currentUsername: string;
  onClose: () => void;
  onLikeStory: (storyId: string) => void;
  onMarkViewed: (storyId: string) => void;
  onSaveHighlight: (storyId: string, title?: string) => void;
  onQuickReplyPm: (targetUsername: string, text: string, story: StoryItem) => void;
  onDeleteStory?: (storyId: string) => void;
  canModerate?: boolean;
  onDownloadStory?: (story: StoryItem) => void;
}> = ({
  isOpen,
  stories,
  initialStoryId,
  currentUsername,
  onClose,
  onLikeStory,
  onMarkViewed,
  onSaveHighlight,
  onQuickReplyPm,
  onDeleteStory,
  canModerate,
  onDownloadStory
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replySentHint, setReplySentHint] = useState('');
  const touchStartYRef = useRef<number | null>(null);
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const replyHintTimerRef = useRef<number | null>(null);
  const storiesRef = useRef(stories);
  useEffect(() => {
    storiesRef.current = stories;
  }, [stories]);

  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    return () => {
      if (replyHintTimerRef.current !== null) {
        window.clearTimeout(replyHintTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      viewedIdsRef.current.clear();
      return;
    }
    const list = storiesRef.current;
    const idx = initialStoryId ? list.findIndex((s) => s.id === initialStoryId) : 0;
    setCurrentIndex(idx >= 0 ? idx : 0);
    setProgress(0);
    setShowViewers(false);
    setReplyText('');
    setReplySentHint('');
  }, [isOpen, initialStoryId]);

  const safeIndex = stories.length > 0 ? Math.min(Math.max(0, currentIndex), stories.length - 1) : 0;
  const currentStory = stories[safeIndex];
  const currentStoryId = currentStory?.id || '';
  const currentStoryMediaType = currentStory?.mediaType;
  const isOwner = Boolean(
    currentStory && currentStory.username.toLowerCase() === currentUsername.trim().toLowerCase()
  );

  // Track unique view once per open session
  useEffect(() => {
    if (!isOpen || !currentStoryId) return;
    if (!viewedIdsRef.current.has(currentStoryId)) {
      viewedIdsRef.current.add(currentStoryId);
      onMarkViewed(currentStoryId);
    }
  }, [isOpen, currentStoryId, onMarkViewed]);

  const goNext = React.useCallback(() => {
    setProgress(0);
    setShowViewers(false);
    setCurrentIndex((prev) => {
      if (prev + 1 < storiesRef.current.length) {
        return prev + 1;
      }
      onClose();
      return prev;
    });
  }, [onClose]);

  const goPrev = React.useCallback(() => {
    setCurrentIndex((prev) => {
      if (prev > 0) {
        setProgress(0);
        setShowViewers(false);
        return prev - 1;
      }
      return prev;
    });
  }, []);

  // Auto-advance timer for images (6s) without recreating interval on every tick
  useEffect(() => {
    if (!isOpen || !currentStoryId || isPaused || showViewers || currentStoryMediaType === 'video') return;
    const stepMs = 50;
    const durationMs = 6000;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) return 100;
        return Math.min(100, prev + (stepMs / durationMs) * 100);
      });
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [isOpen, currentStoryId, currentStoryMediaType, isPaused, showViewers]);

  useEffect(() => {
    if (!isOpen || !currentStoryId || currentStoryMediaType === 'video' || progress < 100) return;
    const t = window.setTimeout(goNext, 0);
    return () => window.clearTimeout(t);
  }, [isOpen, currentStoryId, currentStoryMediaType, progress, goNext]);

  const authorStories = useMemo(() => {
    if (!currentStory) return [];
    const ownerLow = currentStory.username.toLowerCase();
    return stories.filter((s) => s.username.toLowerCase() === ownerLow);
  }, [stories, currentStory]);

  const currentAuthorPos = useMemo(() => {
    if (!currentStory) return 0;
    return authorStories.findIndex((s) => s.id === currentStory.id);
  }, [authorStories, currentStory]);

  if (!isOpen || !currentStory) return null;

  const isLikedByMe = Boolean(
    currentStory.likedUsers?.some((u) => u.toLowerCase() === currentUsername.trim().toLowerCase())
  );

  const handleSendQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = replyText.trim();
    if (!txt) return;
    onQuickReplyPm(currentStory.username, txt, currentStory);
    setReplyText('');
    setReplySentHint('تم إرسال الرد في الخاص ✉️');
    if (replyHintTimerRef.current !== null) {
      window.clearTimeout(replyHintTimerRef.current);
    }
    replyHintTimerRef.current = window.setTimeout(() => {
      replyHintTimerRef.current = null;
      setReplySentHint('');
    }, 2500);
  };

  return (
    <div
      className="fixed inset-0 z-[9992] bg-black/95 flex items-center justify-center select-none"
      dir="rtl"
      onTouchStart={(e) => {
        touchStartYRef.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchEnd={(e) => {
        const startY = touchStartYRef.current;
        const endY = e.changedTouches[0]?.clientY ?? null;
        if (startY !== null && endY !== null && endY - startY > 90) {
          onClose();
        }
        touchStartYRef.current = null;
      }}
    >
      <div className="relative w-full max-w-md h-full sm:h-[88vh] sm:rounded-3xl overflow-hidden bg-slate-950 border border-white/10 shadow-2xl flex flex-col">
        {/* Segmented Progress Bars */}
        <div className="absolute top-2.5 inset-x-3 z-20 flex items-center gap-1">
          {authorStories.map((s, idx) => (
            <div key={s.id} className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-75"
                style={{
                  width:
                    idx < currentAuthorPos
                      ? '100%'
                      : idx === currentAuthorPos
                        ? `${Math.min(100, progress)}%`
                        : '0%'
                }}
              />
            </div>
          ))}
        </div>

        {/* Top Author Header */}
        <div className="absolute top-6 inset-x-3 z-20 flex items-center justify-between gap-2 text-white">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src={optimizeCloudinaryImageUrl(currentStory.avatarUrl, { isAvatar: true, maxWidth: 52, quality: 'low' }) || currentStory.avatarUrl || `https://api.dicebear.com/7.x/thumbs/svg?seed=${encodeURIComponent(currentStory.username)}`}
              alt=""
              className="w-9 h-9 rounded-full object-cover border border-white/30"
            />
            <div className="min-w-0">
              <p className="text-xs font-bold truncate">
                {currentStory.displayName || currentStory.username} {currentStory.flag || ''}
              </p>
              <p className="text-[10px] text-white/70">{currentStory.time}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {onDownloadStory && (
              <button
                type="button"
                onClick={() => onDownloadStory(currentStory)}
                className="p-2 rounded-full bg-black/40 hover:bg-black/60 text-emerald-300"
                title="تحميل الخاطرة"
                aria-label="تحميل الخاطرة"
              >
                <Download className="w-4 h-4" />
              </button>
            )}
            {onDeleteStory && (isOwner || canModerate) && (
              <button
                type="button"
                onClick={() => onDeleteStory(currentStory.id)}
                className="p-2 rounded-full bg-rose-900/60 hover:bg-rose-800 text-rose-200"
                title="حذف الخاطرة"
                aria-label="حذف الخاطرة"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={() => onSaveHighlight(currentStory.id, currentStory.caption)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-[11px] font-bold"
                title="حفظ في المفضلة الدائمة (Highlights)"
              >
                <BookmarkCheck className="w-3.5 h-3.5" />
                <span>تثبيت</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsPaused((p) => !p)}
              className="p-2 rounded-full bg-black/40 hover:bg-black/60"
              aria-label={isPaused ? 'استئناف' : 'إيقاف مؤقت'}
            >
              {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full bg-black/40 hover:bg-black/60"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Media Canvas + Long-press / Tap Zones */}
        <div
          className="relative flex-1 flex items-center justify-center bg-black"
          onPointerDown={() => setIsPaused(true)}
          onPointerUp={() => setIsPaused(false)}
        >
          {currentStory.mediaType === 'video' ? (
            <video
              key={currentStory.id}
              src={normalizePlayableVideoUrl(currentStory.mediaUrl) || currentStory.mediaUrl}
              autoPlay
              playsInline
              preload="metadata"
              controls={false}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration > 0) {
                  setProgress((v.currentTime / v.duration) * 100);
                }
              }}
              onEnded={goNext}
              className="w-full h-full object-contain"
            />
          ) : (
            <img
              key={currentStory.id}
              src={optimizeCloudinaryImageUrl(currentStory.mediaUrl, { maxWidth: 480, quality: 'low' }) || currentStory.mediaUrl}
              alt={currentStory.caption || ''}
              className="w-full h-full object-contain"
            />
          )}

          {/* Tap Left / Right Zones (RTL: Right = Prev, Left = Next) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 hover:bg-black/65 text-white z-10"
            aria-label="السابق"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 hover:bg-black/65 text-white z-10"
            aria-label="التالي"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          {currentStory.caption && (
            <div className="absolute bottom-20 inset-x-4 z-10 bg-black/55 backdrop-blur-sm rounded-xl px-3 py-2 text-center text-xs text-white leading-relaxed">
              {currentStory.caption}
            </div>
          )}
        </div>

        {/* Bottom Actions & Quick PM Reply */}
        <div className="p-3 bg-gradient-to-t from-black via-black/85 to-transparent text-white flex items-center gap-2 z-20">
          {!isOwner ? (
            <form onSubmit={handleSendQuickReply} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                value={replyText}
                onFocus={() => setIsPaused(true)}
                onBlur={() => setIsPaused(false)}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={replySentHint || `أرسل رداً سريعاً لـ ${currentStory.displayName || currentStory.username}...`}
                className="flex-1 px-3.5 py-2 rounded-full bg-white/10 border border-white/20 text-xs text-white placeholder:text-white/60 focus:outline-none focus:ring-1 focus:ring-indigo-400"
              />
              <button
                type="submit"
                className="p-2.5 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white"
                aria-label="إرسال"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setShowViewers((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/10 hover:bg-white/20 text-xs font-bold"
            >
              <Eye className="w-4 h-4 text-sky-300" />
              <span>المشاهدون ({currentStory.viewers?.length || 0})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onLikeStory(currentStory.id)}
            className={`flex items-center gap-1 px-3 py-2 rounded-full border text-xs font-bold transition ${
              isLikedByMe
                ? 'bg-rose-500/25 border-rose-400 text-rose-300'
                : 'bg-white/10 border-white/20 text-white'
            }`}
          >
            <Heart className={`w-4 h-4 ${isLikedByMe ? 'fill-rose-400 text-rose-400' : ''}`} />
            <span>{currentStory.likes || 0}</span>
          </button>
        </div>

        {/* Viewers Drawer Sheet (Owner Only) */}
        {showViewers && isOwner && (
          <div className="absolute inset-x-0 bottom-0 max-h-[55%] bg-slate-900/95 backdrop-blur-md border-t border-white/15 rounded-t-3xl p-4 z-30 flex flex-col text-white">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Star className="w-4 h-4 text-amber-400" />
                <h4 className="text-xs font-bold">من شاهد قصتك ({currentStory.viewers?.length || 0})</h4>
              </div>
              <button type="button" onClick={() => setShowViewers(false)} className="p-1 text-white/70 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2 flex-1">
              {(!currentStory.viewers || currentStory.viewers.length === 0) ? (
                <p className="text-xs text-white/60 text-center py-6">لا توجد مشاهدات مسجلة بعد.</p>
              ) : (
                currentStory.viewers.map((v) => (
                  <div key={v.username} className="flex items-center justify-between p-2 rounded-xl bg-white/5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={optimizeCloudinaryImageUrl(v.avatarUrl, { isAvatar: true, maxWidth: 48, quality: 'low' }) || v.avatarUrl || `https://api.dicebear.com/7.x/thumbs/svg?seed=${encodeURIComponent(v.username)}`}
                        alt=""
                        loading="lazy"
                        className="w-8 h-8 rounded-full object-cover"
                      />
                      <span className="text-xs font-bold truncate">{v.displayName || v.username}</span>
                    </div>
                    <span className="text-[10px] text-white/60">
                      {new Date(v.viewedAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
