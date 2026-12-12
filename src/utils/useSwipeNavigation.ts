import type React from 'react';
import { useRef } from 'react';

export function useSwipeNavigation(options: {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  threshold?: number;
}) {
  const { onSwipeLeft, onSwipeRight, threshold = 65 } = options;
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      if (t) touchStart.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      if (!touchStart.current) return;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - touchStart.current.x;
      const dy = t.clientY - touchStart.current.y;
      touchStart.current = null;
      if (Math.abs(dx) > Math.abs(dy) * 1.5 && Math.abs(dx) >= threshold) {
        if (dx > 0) onSwipeRight?.();
        else onSwipeLeft?.();
      }
    }
  };
}
