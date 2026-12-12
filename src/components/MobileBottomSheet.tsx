import React, { useEffect, useRef } from 'react';
import { BatteryCharging, X } from 'lucide-react';

export interface BottomSheetActionItem {
  id: string;
  label: string;
  subtitle?: string;
  icon: React.ReactNode;
  badge?: string | number;
  tone?: 'default' | 'amber' | 'emerald' | 'rose' | 'indigo';
  onClick: () => void;
}

interface MobileBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  actions: BottomSheetActionItem[];
  batterySaver?: boolean;
  onToggleBatterySaver?: () => void;
}

export const MobileBottomSheet: React.FC<MobileBottomSheetProps> = ({
  isOpen,
  onClose,
  title = 'القائمة والأدوات السريعة',
  actions,
  batterySaver = false,
  onToggleBatterySaver
}) => {
  const startYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toneClasses: Record<NonNullable<BottomSheetActionItem['tone']>, string> = {
    default: 'bg-slate-800/80 border-slate-700 text-slate-100 hover:bg-slate-700/80',
    amber: 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25',
    emerald: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/25',
    rose: 'bg-rose-500/15 border-rose-500/35 text-rose-200 hover:bg-rose-500/25',
    indigo: 'bg-indigo-500/15 border-indigo-500/35 text-indigo-200 hover:bg-indigo-500/25'
  };

  return (
    <div
      className="fixed inset-0 z-[9990] bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-slate-900 border-t sm:border border-slate-700/80 p-4 pb-6 shadow-2xl max-h-[82dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          startYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          const endY = e.changedTouches[0]?.clientY;
          if (startYRef.current !== null && endY !== undefined && endY - startYRef.current > 70) {
            onClose();
          }
          startYRef.current = null;
        }}
      >
        <div className="w-12 h-1.5 rounded-full bg-slate-700 mx-auto mb-3 sm:hidden" />
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <h3 className="text-sm font-extrabold text-amber-400">{title}</h3>
          <div className="flex items-center gap-2">
            {onToggleBatterySaver && (
              <button
                type="button"
                onClick={onToggleBatterySaver}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition touch-target-44 ${
                  batterySaver
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
                title="توفير البطارية وتقليل الحركات الثقيلة"
              >
                <BatteryCharging className="w-3.5 h-3.5" />
                <span>{batterySaver ? 'توفير الطاقة: مفعل' : 'توفير الطاقة'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white touch-target-44 flex items-center justify-center"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 overflow-y-auto modal-scroll-container pr-0.5">
          {actions.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onClose();
                item.onClick();
              }}
              className={`relative flex items-center gap-2.5 p-3 rounded-2xl border text-right transition touch-target-44 ${
                toneClasses[item.tone || 'default']
              }`}
            >
              <div className="w-9 h-9 rounded-xl bg-black/25 flex items-center justify-center shrink-0">
                {item.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold truncate">{item.label}</div>
                {item.subtitle && (
                  <div className="text-[10px] opacity-75 truncate">{item.subtitle}</div>
                )}
              </div>
              {item.badge !== undefined && Number(item.badge) !== 0 && (
                <span className="px-1.5 py-0.5 rounded-lg bg-rose-500 text-white text-[10px] font-black tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export { useSwipeNavigation } from '../utils/useSwipeNavigation';
