import React, { useEffect, useRef, useState } from 'react';
import { Check, Image as ImageIcon, Lock, Unlock, Upload, X } from 'lucide-react';
import type { ChatRoom } from '../types/chat';
import type { ThemeFullStyle } from '../constants/themeStyles';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';
import { formatUploadDestinationNotice, uploadMediaWithProgress } from '../utils/connectionKeepAlive';
import {
  buildCreateRoomPayload,
  buildUpdateRoomPayload,
  clampMaxMembers,
  clampVoiceLimit,
  type LiveRoomSettingsValues,
  type UnifiedRoomCreatePayload,
  type UnifiedRoomFormState,
  type UnifiedRoomUpdatePayload
} from '../utils/roomSettingsPayload';

export type {
  LiveRoomSettingsValues,
  UnifiedRoomCreatePayload,
  UnifiedRoomFormState,
  UnifiedRoomUpdatePayload
};

export interface UnifiedRoomSettingsFormProps {
  mode: 'create' | 'edit';
  variant: 'dark' | 'drawer' | 'light';
  curTheme?: ThemeFullStyle;
  isLightTheme?: boolean;
  room?: ChatRoom | null;
  includeLiveControls?: boolean;
  isLoadingLiveControls?: boolean;
  liveRoomSettings?: LiveRoomSettingsValues;
  canManageRoomSettings: boolean;
  canEditRoomBanner: boolean;
  canLockChat?: boolean;
  canLockVoice?: boolean;
  canSetSlowMode?: boolean;
  removePasswordTestId?: string;
  submitLabel?: string;
  onRemovePassword?: (roomId: string) => void;
  onCreateSubmit?: (payload: UnifiedRoomCreatePayload) => void;
  onUpdateSubmit?: (payload: UnifiedRoomUpdatePayload) => void;
  onCancel?: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const buildInitialFormState = (
  mode: 'create' | 'edit',
  room?: ChatRoom | null,
  liveRoomSettings?: LiveRoomSettingsValues
): UnifiedRoomFormState => ({
  name: mode === 'edit' ? room?.name || '' : '',
  desc: mode === 'edit' ? room?.desc || '' : '',
  password: '',
  clearPassword: false,
  bannerUrl: mode === 'edit' ? room?.bannerUrl || '' : '',
  voiceLimit: mode === 'edit' ? clampVoiceLimit(room?.voiceLimit) : 5,
  micMaxDurationSeconds: mode === 'edit' ? Number(room?.micMaxDurationSeconds || 0) : 0,
  maxMembers: mode === 'edit' ? clampMaxMembers(room?.maxMembers) : 0,
  pinnedTopic: liveRoomSettings?.pinnedTopic || '',
  isChatLocked: Boolean(liveRoomSettings?.isChatLocked),
  slowModeSeconds: Number(liveRoomSettings?.slowModeSeconds || 0),
  isVoiceLocked: Boolean(liveRoomSettings?.isVoiceLocked),
  showDeletedNotice: Boolean(liveRoomSettings?.showDeletedNotice),
  welcomeMessage: liveRoomSettings?.welcomeMessage || '',
  welcomeEnabled: liveRoomSettings?.welcomeEnabled !== false
});

export const UnifiedRoomSettingsForm: React.FC<UnifiedRoomSettingsFormProps> = ({
  mode,
  variant,
  curTheme,
  isLightTheme = false,
  room,
  includeLiveControls = false,
  isLoadingLiveControls = false,
  liveRoomSettings,
  canManageRoomSettings,
  canEditRoomBanner,
  canLockChat = false,
  canLockVoice = false,
  canSetSlowMode = false,
  removePasswordTestId,
  submitLabel,
  onRemovePassword,
  onCreateSubmit,
  onUpdateSubmit,
  onCancel,
  showToast
}) => {
  const [form, setForm] = useState<UnifiedRoomFormState>(() =>
    buildInitialFormState(mode, room, liveRoomSettings)
  );
  const [maxMembersInput, setMaxMembersInput] = useState<string>(() => {
    const initial = mode === 'edit' ? clampMaxMembers(room?.maxMembers) : 0;
    return initial > 0 ? String(initial) : '';
  });
  const [isUploadingBanner, setIsUploadingBanner] = useState(false);
  const [bannerUploadProgress, setBannerUploadProgress] = useState(0);
  const bannerUploadAbortRef = useRef<AbortController | null>(null);
  const syncedRoomKeyRef = useRef<string>('');

  // Abort in-flight banner upload on unmount or room/mode switch
  useEffect(() => {
    return () => {
      try {
        bannerUploadAbortRef.current?.abort();
      } catch {}
      bannerUploadAbortRef.current = null;
    };
  }, [mode, room?.id]);

  // Reset form when target room/mode changes
  useEffect(() => {
    const nextKey = `${mode}:${room?.id || 'new'}`;
    if (syncedRoomKeyRef.current !== nextKey) {
      syncedRoomKeyRef.current = nextKey;
      try {
        bannerUploadAbortRef.current?.abort();
      } catch {}
      bannerUploadAbortRef.current = null;
      setIsUploadingBanner(false);
      setBannerUploadProgress(0);
      const nextState = buildInitialFormState(mode, room, liveRoomSettings);
      setForm(nextState);
      setMaxMembersInput(nextState.maxMembers > 0 ? String(nextState.maxMembers) : '');
    }
  }, [mode, room, liveRoomSettings]);

  // Hydrate live room settings once fetched/updated for the active target room without wiping user edits to name/desc/banner
  const prevLiveSigRef = useRef<string>('');
  useEffect(() => {
    if (mode !== 'edit' || !liveRoomSettings) return;
    const sig = JSON.stringify({
      roomId: room?.id || '',
      pinnedTopic: liveRoomSettings.pinnedTopic || '',
      isChatLocked: Boolean(liveRoomSettings.isChatLocked),
      slowModeSeconds: Number(liveRoomSettings.slowModeSeconds || 0),
      isVoiceLocked: Boolean(liveRoomSettings.isVoiceLocked),
      showDeletedNotice: Boolean(liveRoomSettings.showDeletedNotice),
      welcomeMessage: liveRoomSettings.welcomeMessage || '',
      welcomeEnabled: liveRoomSettings.welcomeEnabled !== false
    });
    if (sig === prevLiveSigRef.current) return;
    prevLiveSigRef.current = sig;
    setForm((prev) => ({
      ...prev,
      pinnedTopic: liveRoomSettings.pinnedTopic || '',
      isChatLocked: Boolean(liveRoomSettings.isChatLocked),
      slowModeSeconds: Number(liveRoomSettings.slowModeSeconds || 0),
      isVoiceLocked: Boolean(liveRoomSettings.isVoiceLocked),
      showDeletedNotice: Boolean(liveRoomSettings.showDeletedNotice),
      welcomeMessage: liveRoomSettings.welcomeMessage || '',
      welcomeEnabled: liveRoomSettings.welcomeEnabled !== false
    }));
  }, [mode, room?.id, liveRoomSettings]);

  const handleAbortBannerUpload = () => {
    try {
      bannerUploadAbortRef.current?.abort();
    } catch {}
    bannerUploadAbortRef.current = null;
    setIsUploadingBanner(false);
    setBannerUploadProgress(0);
    showToast('تم إلغاء رفع بنر الغرفة', 'info');
  };

  const handleBannerFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!canEditRoomBanner && !canManageRoomSettings) {
      showToast('ليس لديك صلاحية تغيير بنر الغرفة 🔒', 'error');
      return;
    }
    try {
      bannerUploadAbortRef.current?.abort();
    } catch {}
    const controller = new AbortController();
    bannerUploadAbortRef.current = controller;
    setIsUploadingBanner(true);
    setBannerUploadProgress(0);
    try {
      const res = await uploadMediaWithProgress(
        file,
        (pct) => {
          if (!controller.signal.aborted) {
            setBannerUploadProgress(pct);
          }
        },
        { purpose: 'banner' },
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (res?.url) {
        setForm((prev) => ({ ...prev, bannerUrl: res.url }));
        const notice = formatUploadDestinationNotice(res, 'بنر الغرفة');
        showToast(notice.text, notice.type);
      }
    } catch (err: unknown) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        showToast((err instanceof Error ? err.message : '') || 'فشل رفع بنر الغرفة', 'error');
      }
    } finally {
      if (bannerUploadAbortRef.current === controller) {
        bannerUploadAbortRef.current = null;
        setIsUploadingBanner(false);
        setBannerUploadProgress(0);
      }
    }
  };

  const isDrawer = variant === 'drawer';
  const isLight = variant === 'light' || (isDrawer && isLightTheme);

  const labelClass =
    variant === 'dark'
      ? 'text-[11px] font-bold text-amber-200 block'
      : variant === 'drawer'
        ? `text-[11px] font-bold block ${curTheme?.accentText || (isLight ? 'text-slate-800' : 'text-amber-200')}`
        : 'text-[11px] font-bold text-slate-800 block';

  const inputClass =
    variant === 'dark'
      ? 'w-full p-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-xs outline-none focus:border-amber-500'
      : variant === 'drawer'
        ? `w-full p-1.5 border ${curTheme?.fieldBorder || curTheme?.cardBorder || 'border-slate-700'} rounded ${curTheme?.fieldBg || curTheme?.drawerBg || 'bg-slate-900'} ${curTheme?.fieldText || (isLight ? 'text-slate-900' : 'text-white')} text-xs outline-none`
        : 'w-full p-2 rounded-lg text-xs bg-white border border-slate-300 text-black outline-none focus:border-amber-500';

  const cardClass =
    variant === 'dark'
      ? 'p-2.5 bg-slate-900 border border-slate-700 rounded-xl'
      : isLight
        ? 'p-2.5 bg-white border border-slate-200 rounded-xl'
        : 'p-2.5 bg-slate-900/75 border border-slate-700/80 rounded-xl';

  const subTextClass = isLight ? 'text-slate-600' : 'text-slate-400';

  const isRoomProtectedLive = mode === 'edit' && Boolean(room?.isPasswordProtected) && !form.clearPassword;
  const canEditIdentity = mode === 'create' ? canManageRoomSettings : canManageRoomSettings;
  const hasAnyLivePerm =
    mode === 'edit' &&
    includeLiveControls &&
    (canManageRoomSettings || canLockChat || canLockVoice || canSetSlowMode);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (mode === 'create') {
      const payload = buildCreateRoomPayload(form);
      if (!payload) {
        showToast('يرجى كتابة اسم الغرفة أولاً', 'error');
        return;
      }
      onCreateSubmit?.(payload);
      setForm(buildInitialFormState('create'));
      return;
    }

    if (!canManageRoomSettings && !canEditRoomBanner && !canLockChat && !canLockVoice && !canSetSlowMode) {
      showToast('عذراً، تعديل إعدادات الغرفة محصور بالإدارة وأصحاب الصلاحيات فقط 🔒', 'error');
      onCancel?.();
      return;
    }

    const targetRoomId = room?.id || room?.name || 'الغرفة العامة';
    const payload = buildUpdateRoomPayload({
      roomId: targetRoomId,
      fallbackName: room?.name || targetRoomId,
      form,
      canManageRoomSettings,
      canEditRoomBanner,
      includeLiveControls,
      canLockChat,
      canLockVoice,
      canSetSlowMode
    });
    onUpdateSubmit?.(payload);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2.5 text-xs">
      {/* Room Name & Description */}
      {canEditIdentity && (
        <>
          <div className="space-y-1">
            <label className={labelClass}>اسم الغرفة:</label>
            <input
              type="text"
              placeholder={mode === 'create' ? 'اسم الغرفة (مثال: الكويت 🇰🇼)...' : 'اسم الغرفة...'}
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              className={`${inputClass} font-bold`}
            />
          </div>

          <div className="space-y-1">
            <label className={labelClass}>وصف الغرفة:</label>
            <input
              type="text"
              placeholder="وصف مختصر يظهر في قائمة الغرف..."
              value={form.desc}
              onChange={(e) => setForm((prev) => ({ ...prev, desc: e.target.value }))}
              className={inputClass}
            />
          </div>
        </>
      )}

      {/* Pinned Topic (Live Control) */}
      {hasAnyLivePerm && canManageRoomSettings && (
        <div className="space-y-1">
          <label className={labelClass}>الإعلان المثبت أعلى الغرفة (الموضوع):</label>
          <textarea
            rows={2}
            value={form.pinnedTopic}
            onChange={(e) => setForm((prev) => ({ ...prev, pinnedTopic: e.target.value }))}
            className={`${inputClass} resize-none`}
            placeholder="اكتب إعلان الغرفة هنا..."
          />
        </div>
      )}

      {/* Chat Lock & Voice Lock Toggles */}
      {hasAnyLivePerm && (canManageRoomSettings || canLockChat || canLockVoice) && (
        <div className="grid grid-cols-2 gap-2">
          {(canManageRoomSettings || canLockChat) && (
            <div className={`${cardClass} space-y-1.5 flex flex-col justify-between`}>
              <div className={`font-bold text-[11px] ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                قفل الشات الكتابي:
              </div>
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, isChatLocked: !prev.isChatLocked }))}
                className={`w-full py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  form.isChatLocked
                    ? 'bg-rose-600 text-white'
                    : isLight
                      ? 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {form.isChatLocked ? '🔒 الشات مقفل' : '🔓 الشات مفتوح'}
              </button>
            </div>
          )}

          {(canManageRoomSettings || canLockVoice) && (
            <div className={`${cardClass} space-y-1.5 flex flex-col justify-between`}>
              <div className={`font-bold text-[11px] ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                قفل الصعود للمايك:
              </div>
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, isVoiceLocked: !prev.isVoiceLocked }))}
                className={`w-full py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  form.isVoiceLocked
                    ? 'bg-rose-600 text-white'
                    : isLight
                      ? 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {form.isVoiceLocked ? '🎙️ المايكات مقفلة' : '🎙️ المايكات مفتوحة'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Slow Mode */}
      {hasAnyLivePerm && (canManageRoomSettings || canSetSlowMode) && (
        <div className="space-y-1">
          <label className={labelClass}>الوضع البطيء (Slow Mode):</label>
          <select
            value={form.slowModeSeconds}
            onChange={(e) => setForm((prev) => ({ ...prev, slowModeSeconds: parseInt(e.target.value, 10) || 0 }))}
            className={`${inputClass} font-bold`}
          >
            <option value={0}>معطل (إرسال فوري دون انتظار)</option>
            <option value={5}>5 ثوانٍ بين كل رسالة</option>
            <option value={10}>10 ثوانٍ بين كل رسالة</option>
            <option value={30}>30 ثانية (تهدئة حادة)</option>
          </select>
        </div>
      )}

      {/* Loading indicator while fetching remote room live settings */}
      {mode === 'edit' && !includeLiveControls && isLoadingLiveControls && canManageRoomSettings && (
        <div className={`text-[10px] px-2 py-1.5 rounded-lg border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-900/60 border-slate-800 text-slate-400'}`}>
          جاري جلب إعدادات الغرفة المتقدمة (القفل، الترحيب، الإعلان المثبت)...
        </div>
      )}

      {/* Voice Capacity & Mic Max Duration */}
      {canEditIdentity && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className={labelClass}>سعة المايكات:</label>
              <select
                value={clampVoiceLimit(form.voiceLimit)}
                onChange={(e) => setForm((prev) => ({ ...prev, voiceLimit: clampVoiceLimit(parseInt(e.target.value, 10)) }))}
                className={`${inputClass} font-bold`}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>{n} مايكات</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className={labelClass}>المدة القصوى لدور المايك:</label>
              <select
                value={form.micMaxDurationSeconds || 0}
                onChange={(e) => setForm((prev) => ({ ...prev, micMaxDurationSeconds: parseInt(e.target.value, 10) || 0 }))}
                className={`${inputClass} font-bold`}
              >
                <option value={0}>مفتوح (دون حد زمني)</option>
                <option value={60}>دقيقة واحدة لكل دور</option>
                <option value={120}>دقيقتان لكل دور</option>
                <option value={180}>3 دقائق لكل دور</option>
                <option value={300}>5 دقائق لكل دور</option>
                <option value={600}>10 دقائق لكل دور</option>
                <option value={900}>15 دقيقة لكل دور</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className={labelClass}>الحد الأقصى لعدد الأعضاء في الغرفة:</label>
              {form.maxMembers > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMaxMembersInput('');
                    setForm((prev) => ({ ...prev, maxMembers: 0 }));
                  }}
                  className={`text-[10px] font-bold underline cursor-pointer ${
                    isLight ? 'text-emerald-700 hover:text-emerald-800' : 'text-emerald-400 hover:text-emerald-300'
                  }`}
                >
                  جعله مفتوحاً بدون حد
                </button>
              )}
            </div>
            <input
              type="text"
              inputMode="numeric"
              placeholder="مفتوح بدون حد (اتركه فارغاً أو 0)"
              value={maxMembersInput}
              onChange={(e) => {
                const ascii = e.target.value
                  .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                  .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
                  .replace(/[^0-9]/g, '');
                setMaxMembersInput(ascii);
                setForm((prev) => ({ ...prev, maxMembers: clampMaxMembers(ascii) }));
              }}
              onBlur={() => {
                setMaxMembersInput(form.maxMembers > 0 ? String(form.maxMembers) : '');
              }}
              className={`${inputClass} font-mono font-bold`}
            />
            <div className={`text-[10px] ${subTextClass}`}>
              {form.maxMembers > 0
                ? `محدد بـ ${form.maxMembers} عضو كحد أقصى في نفس الوقت (لا ينطبق المنع على الإدارة العليا).`
                : 'مفتوح حالياً لجميع الأعضاء والزوار دون حد أقصى (أدخل رقماً من 1 إلى 5000 لتقييد السعة).'}
            </div>
          </div>
        </div>
      )}

      {/* Password Control */}
      {mode === 'create' && canManageRoomSettings && (
        <div className="space-y-1">
          <label className={labelClass}>كلمة مرور الغرفة (اختياري):</label>
          <input
            type="password"
            autoComplete="off"
            data-form-type="other"
            data-lpignore="true"
            placeholder="اتركه فارغاً لغرفة مفتوحة للجميع..."
            value={form.password}
            onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
            className={`${inputClass} font-mono`}
          />
        </div>
      )}

      {mode === 'edit' && (
        <div className="space-y-1.5">
          <label className={labelClass}>
            {!canManageRoomSettings
              ? 'حماية الغرفة بكلمة مرور:'
              : isRoomProtectedLive
                ? 'تغيير كلمة مرور الغرفة (اتركه فارغاً للإبقاء على الكلمة الحالية):'
                : 'كلمة مرور الغرفة (اتركه فارغاً لغرفة مفتوحة للجميع):'}
          </label>
          {canManageRoomSettings ? (
            <>
              <input
                type="password"
                autoComplete="off"
                data-form-type="other"
                data-lpignore="true"
                placeholder={
                  isRoomProtectedLive
                    ? 'محمية حالياً — أدخل كلمة جديدة للتغيير فقط'
                    : 'اتركه فارغاً لغرفة مفتوحة للجميع'
                }
                value={form.password}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    password: e.target.value,
                    clearPassword: false
                  }))
                }
                className={`${inputClass} font-mono`}
              />
              {isRoomProtectedLive ? (
                <div
                  className={`flex items-center justify-between gap-2 p-2 rounded-lg border ${
                    isLight ? 'bg-rose-50 border-rose-200' : 'bg-rose-950/40 border-rose-500/40'
                  }`}
                >
                  <span
                    className={`text-[11px] font-bold flex items-center gap-1.5 ${
                      isLight ? 'text-rose-800' : 'text-rose-200'
                    }`}
                  >
                    <Lock className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-rose-600' : 'text-rose-400'}`} />
                    <span>الغرفة محمية حالياً بكلمة مرور</span>
                  </span>
                  <button
                    type="button"
                    data-testid={removePasswordTestId}
                    onClick={() => {
                      if (room?.id && onRemovePassword) {
                        onRemovePassword(room.id);
                      }
                      setForm((prev) => ({
                        ...prev,
                        password: '',
                        clearPassword: true
                      }));
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors shadow-xs"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>إزالة كلمة المرور</span>
                  </button>
                </div>
              ) : (
                <div
                  className={`text-[10px] font-semibold flex items-center gap-1 pt-0.5 ${
                    isLight ? 'text-emerald-700' : 'text-emerald-300/90'
                  }`}
                >
                  <Unlock className="w-3 h-3 shrink-0" />
                  <span>الغرفة مفتوحة حالياً للجميع بدون كلمة مرور</span>
                </div>
              )}
            </>
          ) : (
            <div
              className={`text-[11px] font-semibold flex items-center gap-1.5 p-2 rounded-lg border ${
                isRoomProtectedLive
                  ? isLight
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-rose-950/30 border-rose-500/30 text-rose-200'
                  : isLight
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
              }`}
            >
              {isRoomProtectedLive ? <Lock className="w-3.5 h-3.5 shrink-0" /> : <Unlock className="w-3.5 h-3.5 shrink-0" />}
              <span>
                {isRoomProtectedLive
                  ? 'الغرفة محمية بكلمة مرور (تعديلها يتطلب صلاحية إدارة إعدادات الغرفة)'
                  : 'الغرفة مفتوحة حالياً للجميع بدون كلمة مرور'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Room Welcome Message (Live Control) */}
      {hasAnyLivePerm && canManageRoomSettings && (
        <div
          className={`p-2.5 rounded-xl border space-y-2 ${
            isLight
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-gradient-to-r from-emerald-950/40 via-slate-900 to-amber-950/40 border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className={`font-bold block text-xs ${isLight ? 'text-emerald-900' : 'text-emerald-300'}`}>
                رسالة ترحيب الغرفة (Welcome Message):
              </span>
              <span className={`text-[10px] ${subTextClass}`}>تظهر تلقائياً للعضو فور دخوله إلى هذه الغرفة</span>
            </div>
            <button
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, welcomeEnabled: !prev.welcomeEnabled }))}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer border shrink-0 ${
                form.welcomeEnabled
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : isLight
                    ? 'bg-slate-200 text-slate-700 border-slate-300'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {form.welcomeEnabled ? 'مفعلة ✔️' : 'معطلة ✕'}
            </button>
          </div>
          <textarea
            rows={2}
            value={form.welcomeMessage}
            onChange={(e) => setForm((prev) => ({ ...prev, welcomeMessage: e.target.value }))}
            className={`${inputClass} resize-none font-medium`}
            placeholder="مثال: أهلاً بكم في غرفتنا.. نتمنى لكم أسعد الأوقات والالتزام بالاحترام المتبادل 🌹"
          />
        </div>
      )}

      {/* Room Banner Uploader (Built-in with Cancel Upload) */}
      {(canEditRoomBanner || canManageRoomSettings) && (
        <div
          className={`p-2.5 rounded-xl border space-y-2 ${
            isLight
              ? 'bg-slate-50 border-slate-300'
              : 'bg-slate-900/85 border-amber-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <span className={`font-bold text-[11px] flex items-center gap-1 ${isLight ? 'text-amber-800' : 'text-amber-300'}`}>
                <ImageIcon className="w-3.5 h-3.5" />
                <span>بنر للغرفة (خلفية الغرفة في القائمة):</span>
              </span>
              <span className={`text-[10px] block ${subTextClass}`}>
                تتمدد مساحة الغرفة في القائمة حسب الصورة المرفوعة
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <label
                onClick={(e) => {
                  if (!canEditRoomBanner && !canManageRoomSettings) {
                    e.preventDefault();
                    showToast('ليس لديك صلاحية تغيير بنر الغرفة 🔒', 'error');
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-black text-[11px] font-black flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isUploadingBanner ? `جارٍ الرفع ${bannerUploadProgress}%` : 'رفع بنر'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleBannerFileChange}
                />
              </label>
              {isUploadingBanner && (
                <button
                  type="button"
                  data-testid="cancel-room-banner-upload-btn"
                  onClick={handleAbortBannerUpload}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>إلغاء الرفع</span>
                </button>
              )}
              {form.bannerUrl && (
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, bannerUrl: '' }))}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-900/85 hover:bg-rose-800 text-rose-100 text-[11px] font-bold cursor-pointer"
                >
                  إزالة البنر
                </button>
              )}
            </div>
          </div>

          {isUploadingBanner && (
            <div className="w-full h-1.5 bg-slate-700/60 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${Math.max(5, Math.min(100, bannerUploadProgress))}%` }}
              />
            </div>
          )}

          {form.bannerUrl?.trim() ? (
            <div className="rounded-lg overflow-hidden border border-amber-500/40 bg-black/40">
              <img
                src={optimizeCloudinaryImageUrl(form.bannerUrl.trim(), { maxWidth: 260, quality: 'low' }) || form.bannerUrl.trim()}
                alt="معاينة بنر الغرفة"
                className="w-full h-auto max-h-36 object-cover"
              />
            </div>
          ) : (
            <div
              className={`text-[10px] text-center py-2 border border-dashed rounded-lg ${
                isLight ? 'text-slate-500 border-slate-300' : 'text-slate-400 border-slate-700'
              }`}
            >
              لا يوجد بنر مخصص لهذه الغرفة حالياً
            </div>
          )}
        </div>
      )}

      {/* Deleted Message Notice Toggle (Live Control) */}
      {hasAnyLivePerm && canManageRoomSettings && (
        <div className={`${cardClass} flex items-center justify-between gap-2`}>
          <div>
            <span className={`font-bold block text-xs ${isLight ? 'text-amber-900' : 'text-amber-200'}`}>
              إشعار الرسائل المحذوفة (للإداريين فقط):
            </span>
            <span className={`text-[10px] ${subTextClass}`}>
              إظهار إشعار خفيف مكان الرسالة المحذوفة للإداريين بدلاً من اختفائها تماماً
            </span>
          </div>
          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, showDeletedNotice: !prev.showDeletedNotice }))}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer border shrink-0 ${
              form.showDeletedNotice
                ? 'bg-amber-600 text-white border-amber-500'
                : isLight
                  ? 'bg-slate-200 text-slate-700 border-slate-300'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {form.showDeletedNotice ? 'مفعل ✔️' : 'معطل ✕'}
          </button>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="submit"
          className={`flex-1 py-2 font-black rounded-xl shadow-md cursor-pointer transition-all flex items-center justify-center gap-1.5 ${
            mode === 'create'
              ? 'bg-[#48a942] hover:bg-emerald-600 text-white'
              : variant === 'dark'
                ? 'bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white'
                : 'bg-amber-500 hover:bg-amber-600 text-black'
          }`}
        >
          <Check className="w-4 h-4" />
          <span>
            {submitLabel || (mode === 'create' ? 'إنشاء الغرفة ✅' : 'حفظ وتطبيق إعدادات الغرفة 💾')}
          </span>
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={() => {
              try {
                bannerUploadAbortRef.current?.abort();
              } catch {}
              onCancel();
            }}
            className={`px-3 py-2 rounded-xl font-bold cursor-pointer ${
              isLight
                ? 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                : 'bg-slate-700 hover:bg-slate-600 text-white'
            }`}
          >
            إلغاء
          </button>
        )}
      </div>
    </form>
  );
};
