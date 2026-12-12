import React, { useEffect, useRef, useState } from 'react';
import { Video, Volume2, VolumeX } from 'lucide-react';

interface WallVideoPreviewProps {
  src: string;
  poster?: string;
  authorUsername: string;
  batterySaver?: boolean;
  onOpenViewer: () => void;
  onStartFloating: () => void;
  onMediaError: () => void;
}

export const WallVideoPreview: React.FC<WallVideoPreviewProps> = ({
  src,
  poster,
  authorUsername,
  batterySaver = false,
  onOpenViewer,
  onStartFloating,
  onMediaError
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isMuted, setIsMuted] = useState(true);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.35 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (isVisible && !batterySaver) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [isVisible, batterySaver]);

  const handleToggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vid = videoRef.current;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (vid) {
      vid.muted = nextMuted;
      if (!nextMuted && vid.paused) {
        vid.play().catch(() => {});
      }
    }
  };

  return (
    <div
      ref={containerRef}
      onClick={onOpenViewer}
      className="relative group cursor-pointer overflow-hidden h-40 sm:h-44 w-full flex items-center justify-center bg-slate-950"
      title={`فيديو @${authorUsername} — انقر للتكبير`}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        muted={isMuted}
        loop
        playsInline
        preload="metadata"
        onError={onMediaError}
        className="h-40 sm:h-44 w-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/30 pointer-events-none" />
      <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStartFloating();
          }}
          className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black cursor-pointer shadow"
        >
          تشغيل عائم ▶
        </button>
      </div>
      <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
          title={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
          className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white border border-white/25 flex items-center justify-center cursor-pointer transition-colors"
        >
          {isMuted ? <VolumeX className="w-3.5 h-3.5 text-slate-300" /> : <Volume2 className="w-3.5 h-3.5 text-amber-400" />}
        </button>
      </div>
      <div className="absolute top-1.5 right-1.5 bg-black/80 text-amber-300 font-bold text-[9.5px] px-1.5 py-0.5 rounded flex items-center gap-1 border border-amber-500/40 pointer-events-none">
        <Video className="w-2.5 h-2.5 text-amber-400" />
        <span>{isMuted ? 'معاينة صامتة • اضغط للتكبير' : 'صوت مفعّل • اضغط للتكبير'}</span>
      </div>
    </div>
  );
};
