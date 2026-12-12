import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Image as ImageIcon, Maximize2, RotateCcw, User as UserIcon } from 'lucide-react';
import { createBannerSvgDataUri, DEFAULT_FALCON_AVATAR_ICON } from '../../utils/emblemsSystem';

export interface MemberChatMediaSizeCardProps {
  memberBannerScale?: number;
  memberAvatarScale?: number;
  onChangeMemberMediaScale?: (next: { memberBannerScale?: number; memberAvatarScale?: number }) => void;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const MIN_SCALE = 60;
const MAX_SCALE = 240;

const clampScale = (value: unknown, fallback = 100): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(n)));
};

const PRESETS: Array<{ label: string; banner: number; avatar: number }> = [
  { label: 'صغير', banner: 75, avatar: 80 },
  { label: 'افتراضي 100%', banner: 100, avatar: 100 },
  { label: 'متوسط كبير', banner: 135, avatar: 125 },
  { label: 'كبير واضح', banner: 170, avatar: 150 },
  { label: 'ضخم كامل', banner: 210, avatar: 180 }
];

export const MemberChatMediaSizeCard: React.FC<MemberChatMediaSizeCardProps> = ({
  memberBannerScale = 100,
  memberAvatarScale = 100,
  onChangeMemberMediaScale,
  showToast
}) => {
  const safePropBanner = clampScale(memberBannerScale, 100);
  const safePropAvatar = clampScale(memberAvatarScale, 100);

  const [bannerDraftState, setBannerDraftState] = useState<{ syncProp: number; value: number }>({
    syncProp: safePropBanner,
    value: safePropBanner
  });
  const draftBannerScale =
    bannerDraftState.syncProp === safePropBanner ? bannerDraftState.value : safePropBanner;
  const setDraftBannerScale = (val: number) =>
    setBannerDraftState({ syncProp: safePropBanner, value: val });

  const [avatarDraftState, setAvatarDraftState] = useState<{ syncProp: number; value: number }>({
    syncProp: safePropAvatar,
    value: safePropAvatar
  });
  const draftAvatarScale =
    avatarDraftState.syncProp === safePropAvatar ? avatarDraftState.value : safePropAvatar;
  const setDraftAvatarScale = (val: number) =>
    setAvatarDraftState({ syncProp: safePropAvatar, value: val });

  const emitDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (emitDebounceRef.current) {
        clearTimeout(emitDebounceRef.current);
      }
    };
  }, []);

  const previewBannerUri = useMemo(
    () => createBannerSvgDataUri('🦅 عضو مميز في الشات', '#b45309', '#78350f', '#fbbf24', '🦅'),
    []
  );

  const commitScale = (nextBanner: number, nextAvatar: number, toastMessage?: string) => {
    if (emitDebounceRef.current) {
      clearTimeout(emitDebounceRef.current);
      emitDebounceRef.current = null;
    }
    const cleanBanner = clampScale(nextBanner, 100);
    const cleanAvatar = clampScale(nextAvatar, 100);
    setDraftBannerScale(cleanBanner);
    setDraftAvatarScale(cleanAvatar);
    onChangeMemberMediaScale?.({
      memberBannerScale: cleanBanner,
      memberAvatarScale: cleanAvatar
    });
    if (toastMessage) {
      showToast?.(toastMessage, 'success');
    }
  };

  const scheduleSliderCommit = (nextBanner: number, nextAvatar: number) => {
    if (emitDebounceRef.current) {
      clearTimeout(emitDebounceRef.current);
    }
    emitDebounceRef.current = setTimeout(() => {
      emitDebounceRef.current = null;
      onChangeMemberMediaScale?.({
        memberBannerScale: clampScale(nextBanner, 100),
        memberAvatarScale: clampScale(nextAvatar, 100)
      });
    }, 220);
  };

  return (
    <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 shadow-xs space-y-3 text-right">
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-200 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800 shrink-0">
            <Maximize2 className="w-4 h-4" />
          </div>
          <div>
            <h4 className="font-black text-xs sm:text-sm text-black">
              التحكم بحجم بنر وصورة الأعضاء في المحادثات 🖼️👤
            </h4>
            <p className="text-[10.5px] text-slate-600 mt-0.5">
              تكبير وتصغير ظهور البنر كامل وصورة العضو عند إرسال الرسائل في الغرف والخاص والحائط
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            commitScale(100, 100, 'تمت إعادة حجم بنر وصورة الأعضاء إلى الحجم الافتراضي (100%) ↺')
          }
          className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-black border border-slate-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>الافتراضي 100%</span>
        </button>
      </div>

      {/* Quick Presets */}
      <div className="space-y-1.5">
        <div className="text-[10.5px] font-bold text-slate-700">مقاسات جاهزة بنقرة واحدة:</div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {PRESETS.map((preset) => {
            const isActive =
              draftBannerScale === preset.banner && draftAvatarScale === preset.avatar;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() =>
                  commitScale(
                    preset.banner,
                    preset.avatar,
                    `تم تطبيق مقاس [${preset.label}] على بنر وصورة الأعضاء في الغرف والخاص والحائط ✅`
                  )
                }
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                  isActive
                    ? 'bg-amber-500 text-black border-amber-600 shadow-xs'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {preset.label} ({preset.banner}%)
              </button>
            );
          })}
        </div>
      </div>

      {/* Independent Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-xs text-black flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-amber-700" />
              <span>حجم بنر العضو كامل</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300 font-mono text-[11px] font-black tabular-nums">
              {draftBannerScale}%
            </span>
          </div>
          <input
            type="range"
            min={MIN_SCALE}
            max={MAX_SCALE}
            step={5}
            value={draftBannerScale}
            onChange={(e) => {
              const val = clampScale(e.target.value, 100);
              setDraftBannerScale(val);
              scheduleSliderCommit(val, draftAvatarScale);
            }}
            aria-label="حجم بنر العضو في المحادثات"
            className="w-full accent-amber-600 cursor-pointer"
          />
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
            <span>صغير ({MIN_SCALE}%)</span>
            <span>عادي (100%)</span>
            <span>كبير جداً ({MAX_SCALE}%)</span>
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-xs text-black flex items-center gap-1.5">
              <UserIcon className="w-3.5 h-3.5 text-indigo-700" />
              <span>حجم صورة العضو</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-950 border border-indigo-300 font-mono text-[11px] font-black tabular-nums">
              {draftAvatarScale}%
            </span>
          </div>
          <input
            type="range"
            min={MIN_SCALE}
            max={MAX_SCALE}
            step={5}
            value={draftAvatarScale}
            onChange={(e) => {
              const val = clampScale(e.target.value, 100);
              setDraftAvatarScale(val);
              scheduleSliderCommit(draftBannerScale, val);
            }}
            aria-label="حجم صورة العضو في المحادثات"
            className="w-full accent-indigo-600 cursor-pointer"
          />
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
            <span>صغير ({MIN_SCALE}%)</span>
            <span>عادي (100%)</span>
            <span>كبير جداً ({MAX_SCALE}%)</span>
          </div>
        </div>
      </div>

      {/* Live Preview */}
      <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
        <div className="flex items-center justify-between text-[10px] font-bold text-slate-600">
          <span>معاينة فورية لشكل الرسالة في الغرف والخاص والحائط:</span>
          <span className="text-emerald-700">يظهر البنر كامل دون قص</span>
        </div>
        <div
          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2 overflow-hidden"
          style={
            {
              '--chat-member-avatar-scale': draftAvatarScale / 100,
              '--chat-member-banner-scale': draftBannerScale / 100
            } as React.CSSProperties
          }
        >
          <img
            src={DEFAULT_FALCON_AVATAR_ICON}
            alt="صورة عضو تجريبية"
            className="chat-member-avatar-room rounded-md object-cover border border-slate-300 shadow-2xs shrink-0"
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between flex-wrap gap-1.5 mb-1">
              <img
                src={previewBannerUri}
                alt="بنر عضو تجريبي"
                className="chat-member-banner-room object-contain rounded drop-shadow-xs"
              />
              <span className="text-[10px] font-mono text-slate-500 mr-auto">12:30 م</span>
            </div>
            <p className="text-xs font-medium text-slate-900">
              السلام عليكم، هكذا سيظهر بنر وصورة العضو عند إرسال الرسائل في الشات! ✨
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() =>
            commitScale(
              draftBannerScale,
              draftAvatarScale,
              `تم تعميم حجم البنر (${draftBannerScale}%) والصورة (${draftAvatarScale}%) على الغرف والخاص والحائط 🚀`
            )
          }
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-black text-xs flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
        >
          <Check className="w-4 h-4" />
          <span>حفظ وتعميم الحجم على المحادثات الآن</span>
        </button>
      </div>
    </div>
  );
};
