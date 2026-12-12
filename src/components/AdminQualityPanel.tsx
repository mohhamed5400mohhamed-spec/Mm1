import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Database,
  Image as ImageIcon,
  Mic,
  PhoneCall,
  Radio,
  RotateCcw,
  Server,
  Wifi,
  Zap
} from 'lucide-react';
import type { ChatQualitySettings, QualityPresetMode } from '../types/chat';
import {
  DEFAULT_CHAT_QUALITY_SETTINGS,
  QUALITY_PRESET_TEMPLATES,
  computeCompressionScaling,
  getEffectiveQualityProfile,
  subscribeQualityProfile,
  type EffectiveQualityProfile
} from '../utils/networkQualityEngine';
import { getPurposeMaxBytes } from '../utils/mediaCompressor';

export interface QualitySaveAck {
  ok: boolean;
  error?: string;
  settings?: ChatQualitySettings;
}

interface AdminQualityPanelProps {
  chatQualitySettings?: ChatQualitySettings;
  onUpdateChatQuality?: (next: Partial<ChatQualitySettings>) => Promise<QualitySaveAck | void> | void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const PRESET_OPTIONS: Array<{
  id: QualityPresetMode;
  title: string;
  subtitle: string;
  badge: string;
  accent: string;
}> = [
  {
    id: 'auto',
    title: 'تلقائي ذكي 🤖',
    subtitle: 'يتكيّف لحظياً مع سرعة نت كل عضو (4G/3G/2G) وجودة المكالمة',
    badge: 'موصى به',
    accent: 'border-cyan-500 bg-cyan-50 text-cyan-950'
  },
  {
    id: 'weak',
    title: 'إنترنت ضعيف وتوفير 📶',
    subtitle: 'أخف استهلاك للبيانات، بث مستقر وبدون تقطيع على الشبكات الضعيفة',
    badge: 'توفير أقصى',
    accent: 'border-amber-500 bg-amber-50 text-amber-950'
  },
  {
    id: 'balanced',
    title: 'متوازن ⚡',
    subtitle: 'توازن مثالي بين السلاسة وجودة الصوت والفيديو وحمل السيرفر',
    badge: 'متوازن',
    accent: 'border-sky-500 bg-sky-50 text-sky-950'
  },
  {
    id: 'high',
    title: 'جودة فائقة 💎',
    subtitle: 'أعلى وضوح للصور واللايف والمكالمات والمايكات للاتصال السريع',
    badge: 'HD',
    accent: 'border-emerald-500 bg-emerald-50 text-emerald-950'
  }
];

export const AdminQualityPanel: React.FC<AdminQualityPanelProps> = ({
  chatQualitySettings,
  onUpdateChatQuality,
  showToast
}) => {
  const [draftState, setDraftState] = useState<{
    base?: ChatQualitySettings;
    value: ChatQualitySettings;
    isDirty: boolean;
  }>(() => ({
    base: chatQualitySettings,
    value: chatQualitySettings || { ...DEFAULT_CHAT_QUALITY_SETTINGS },
    isDirty: false
  }));
  const shouldUseIncomingProp =
    !draftState.isDirty && Boolean(chatQualitySettings) && draftState.base !== chatQualitySettings;
  const form = shouldUseIncomingProp
    ? (chatQualitySettings as ChatQualitySettings)
    : draftState.value;
  const isDirty = shouldUseIncomingProp ? false : draftState.isDirty;

  const [isSaving, setIsSaving] = useState(false);
  const [liveProfile, setLiveProfile] = useState<EffectiveQualityProfile>(() =>
    getEffectiveQualityProfile()
  );

  useEffect(() => {
    return subscribeQualityProfile((next) => setLiveProfile(next));
  }, []);

  const persistQualitySettings = async (nextForm: ChatQualitySettings, successMsg: string) => {
    if (!onUpdateChatQuality || isSaving) return;
    setIsSaving(true);
    try {
      const res = await onUpdateChatQuality(nextForm);
      if (res && typeof res === 'object' && 'ok' in res && res.ok === false) {
        showToast(res.error || 'تعذر حفظ إعدادات الجودة على الخادم.', 'error');
        return;
      }
      setDraftState({
        base: chatQualitySettings,
        value: res && typeof res === 'object' && res.settings ? res.settings : nextForm,
        isDirty: false
      });
      showToast(successMsg, 'success');
    } catch {
      showToast('حدث خطأ أثناء إرسال إعدادات الجودة للخادم.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const updateFormFields = (updater: (prev: ChatQualitySettings) => ChatQualitySettings) => {
    setDraftState((prev) => {
      const baseForm =
        !prev.isDirty && chatQualitySettings && prev.base !== chatQualitySettings
          ? chatQualitySettings
          : prev.value;
      return {
        base: chatQualitySettings,
        value: updater(baseForm),
        isDirty: true
      };
    });
  };

  const applyPresetTemplate = (preset: QualityPresetMode, autoSave = false) => {
    const template = QUALITY_PRESET_TEMPLATES[preset];
    const next: ChatQualitySettings = {
      ...form,
      ...template
    };
    setDraftState({
      base: chatQualitySettings,
      value: next,
      isDirty: !autoSave
    });
    if (autoSave && onUpdateChatQuality) {
      void persistQualitySettings(
        next,
        `تم تفعيل وضع "${PRESET_OPTIONS.find((p) => p.id === preset)?.title || preset}" على الشات بالكامل ⚡`
      );
    }
  };

  const handleSaveAll = () => {
    void persistQualitySettings(
      form,
      'تم حفظ وتطبيق إعدادات الجودة والتكيّف على جميع الغرف والأجهزة بنجاح ⚡💾'
    );
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-white text-black" dir="rtl">
      {/* Live Telemetry & Status Header */}
      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 shadow-xs space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-cyan-50 border border-cyan-300 flex items-center justify-center text-cyan-700">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-black text-sm text-black flex items-center gap-2 flex-wrap">
                <span>مركز الجودة والتكيّف مع الإنترنت الضعيف</span>
                {isDirty && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300">
                    تعديلات غير محفوظة
                  </span>
                )}
              </h4>
              <p className="text-[10.5px] text-slate-600">
                تحكّم موحّد وسريع بالمايكات، البث المباشر، المكالمات، الصور، Cloudinary، السيرفر و MongoDB
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={handleSaveAll}
            className={`px-3.5 py-2 rounded-xl text-white font-black text-xs shadow-sm flex items-center gap-1.5 transition-all ${
              isSaving
                ? 'bg-slate-400 cursor-wait opacity-80'
                : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 cursor-pointer active:scale-95'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>{isSaving ? 'جاري الحفظ...' : isDirty ? 'حفظ التعديلات للجميع ⚡' : 'حفظ وتطبيق للجميع ⚡'}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[10.5px]">
          <div className="p-2 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5">
            <Wifi className="w-3.5 h-3.5 text-cyan-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-slate-500 text-[9.5px]">الوضع النشط بجهازك</div>
              <div className="font-black text-black truncate">
                {liveProfile.effectiveMode === 'weak'
                  ? 'توفير (إنترنت ضعيف)'
                  : liveProfile.effectiveMode === 'high'
                    ? 'جودة عالية'
                    : 'متوازن'}
              </div>
            </div>
          </div>

          <div className="p-2 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-slate-500 text-[9.5px]">نوع الشبكة المرصود</div>
              <div className="font-black text-emerald-800 font-mono truncate">
                {liveProfile.network.effectiveType.toUpperCase()}
                {liveProfile.network.downlinkMbps !== null ? ` • ${liveProfile.network.downlinkMbps}M` : ''}
              </div>
            </div>
          </div>

          <div className="p-2 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-slate-500 text-[9.5px]">توصيل Cloudinary</div>
              <div className="font-black text-amber-800 font-mono truncate">{liveProfile.cloudinaryQualityToken}</div>
            </div>
          </div>

          <div className="p-2 rounded-xl bg-white border border-slate-200 flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-purple-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-slate-500 text-[9.5px]">دفعات السيرفر و DB</div>
              <div className="font-black text-purple-800 font-mono truncate">
                {form.broadcastThrottleMs}ms / {form.dbBatchWriteMs}ms
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Global Presets */}
      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="font-black text-xs text-black flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            <span>اختيار الوضع العام الفوري (يطبق على كل الشات بضغطة واحدة)</span>
          </span>
          <button
            type="button"
            onClick={() => applyPresetTemplate('auto', true)}
            className="text-[10px] text-slate-700 hover:text-black flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-300 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>افتراضي تلقائي</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PRESET_OPTIONS.map((opt) => {
            const isSelected = form.preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => applyPresetTemplate(opt.id, true)}
                className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer flex flex-col gap-1 ${
                  isSelected
                    ? `${opt.accent} ring-2 ring-amber-500 shadow-sm`
                    : 'bg-white border-slate-200 hover:border-slate-400 text-black'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-xs">{opt.title}</span>
                  <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-white/80 text-black border border-slate-300">
                    {isSelected ? '✔️ مفعّل الآن' : opt.badge}
                  </span>
                </div>
                <p className="text-[10px] text-slate-700 leading-relaxed">{opt.subtitle}</p>
              </button>
            );
          })}
        </div>

        <label className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-slate-200 cursor-pointer">
          <div>
            <div className="font-bold text-black text-xs">
              التكيّف التلقائي الذكي للإنترنت الضعيف لدى العضو
            </div>
            <div className="text-[10px] text-slate-600">
              يخفض الدقة تلقائياً فقط للعضو الذي يضعف لديه الاتصال أو ترتفع نسبة فقدان الحزم بدون التأثير على باقي الأعضاء
            </div>
          </div>
          <input
            type="checkbox"
            checked={form.autoAdaptWeakNet}
            onChange={(e) => updateFormFields((prev) => ({ ...prev, autoAdaptWeakNet: e.target.checked }))}
            className="w-4 h-4 accent-cyan-600 cursor-pointer shrink-0"
          />
        </label>
      </div>

      {/* 1. Mics & Voice Audio */}
      <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5">
        <div className="font-black text-xs text-emerald-800 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
          <Mic className="w-4 h-4 text-emerald-700" />
          <span>جودة المايكات والصوتيات الجماعية (Opus + PCM Fallback)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">بت ريت صوت المايكات</span>
              <span className="font-mono font-black text-emerald-800">{form.micAudioBitrateKbps} kbps</span>
            </div>
            <input
              type="range"
              min={12}
              max={64}
              step={2}
              value={form.micAudioBitrateKbps}
              onChange={(e) => updateFormFields((p) => ({ ...p, micAudioBitrateKbps: Number(e.target.value) }))}
              className="w-full accent-emerald-600 cursor-pointer"
            />
            <div className="text-[9.5px] text-slate-600">12–16 kbps ممتازة للشبكات الضعيفة، 24–40 kbps فائقة النقاء</div>
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">بت ريت مشاركة الصوت / الموسيقى</span>
              <span className="font-mono font-black text-emerald-800">{form.musicBitrateKbps} kbps</span>
            </div>
            <input
              type="range"
              min={20}
              max={96}
              step={4}
              value={form.musicBitrateKbps}
              onChange={(e) => updateFormFields((p) => ({ ...p, musicBitrateKbps: Number(e.target.value) }))}
              className="w-full accent-emerald-600 cursor-pointer"
            />
            <div className="text-[9.5px] text-slate-600">يتكيّف تلقائياً مع حركة الصوت واستقرار الاتصال</div>
          </label>
        </div>
      </div>

      {/* 2. Live Broadcast */}
      <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5">
        <div className="font-black text-xs text-rose-800 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
          <Radio className="w-4 h-4 text-rose-700" />
          <span>جودة وسلاسة البث المباشر (اللايف)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">دقة العرض</span>
              <span className="font-mono font-black text-rose-800">{form.liveVideoWidth}px</span>
            </div>
            <input
              type="range"
              min={160}
              max={480}
              step={16}
              value={form.liveVideoWidth}
              onChange={(e) => updateFormFields((p) => ({ ...p, liveVideoWidth: Number(e.target.value) }))}
              className="w-full accent-rose-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">أقصى إطارات (FPS)</span>
              <span className="font-mono font-black text-rose-800">{form.liveVideoMaxFps} fps</span>
            </div>
            <input
              type="range"
              min={2}
              max={15}
              step={1}
              value={form.liveVideoMaxFps}
              onChange={(e) => updateFormFields((p) => ({ ...p, liveVideoMaxFps: Number(e.target.value) }))}
              className="w-full accent-rose-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">نقاء اللقطة</span>
              <span className="font-mono font-black text-rose-800">{Math.round(form.liveVideoQuality * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={0.85}
              step={0.02}
              value={form.liveVideoQuality}
              onChange={(e) => updateFormFields((p) => ({ ...p, liveVideoQuality: Number(e.target.value) }))}
              className="w-full accent-rose-600 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* 3. Private Voice & Video Calls */}
      <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5">
        <div className="font-black text-xs text-sky-800 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
          <PhoneCall className="w-4 h-4 text-sky-700" />
          <span>مكالمات الخاص الصوتية والفيديو</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">صوت المكالمة الخاصة</span>
              <span className="font-mono font-black text-sky-800">{form.privateCallAudioBitrateKbps} kbps</span>
            </div>
            <input
              type="range"
              min={12}
              max={48}
              step={2}
              value={form.privateCallAudioBitrateKbps}
              onChange={(e) => updateFormFields((p) => ({ ...p, privateCallAudioBitrateKbps: Number(e.target.value) }))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">بت ريت فيديو المكالمة</span>
              <span className="font-mono font-black text-sky-800">{form.privateCallVideoMaxKbps} kbps</span>
            </div>
            <input
              type="range"
              min={100}
              max={950}
              step={20}
              value={form.privateCallVideoMaxKbps}
              onChange={(e) => updateFormFields((p) => ({ ...p, privateCallVideoMaxKbps: Number(e.target.value) }))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">أقصى عرض فيديو للمكالمة</span>
              <span className="font-mono font-black text-sky-800">{form.privateCallMaxWidth}px</span>
            </div>
            <input
              type="range"
              min={240}
              max={720}
              step={40}
              value={form.privateCallMaxWidth}
              onChange={(e) => updateFormFields((p) => ({ ...p, privateCallMaxWidth: Number(e.target.value) }))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">إطارات فيديو المكالمة</span>
              <span className="font-mono font-black text-sky-800">{form.privateCallMaxFps} fps</span>
            </div>
            <input
              type="range"
              min={8}
              max={24}
              step={2}
              value={form.privateCallMaxFps}
              onChange={(e) => updateFormFields((p) => ({ ...p, privateCallMaxFps: Number(e.target.value) }))}
              className="w-full accent-sky-600 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* 4. Images & Cloudinary */}
      <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-3">
        <div className="font-black text-xs text-amber-800 flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5 flex-wrap">
          <div className="flex items-center gap-1.5">
            <ImageIcon className="w-4 h-4 text-amber-700" />
            <span>التحكم في مقدار ضغط الصور والفيديو والبطاقات وتوصيل Cloudinary</span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 font-mono">
            مقدار الضغط: {form.compressionLevel ?? 90}%
          </span>
        </div>

        {/* Master Compression Level Slider */}
        {(() => {
          const activeLevel = Math.max(10, Math.min(100, Math.round(form.compressionLevel ?? 90)));
          const scaling = computeCompressionScaling(activeLevel);
          const avatarLimitKb = Math.round((getPurposeMaxBytes('avatar', activeLevel) || 32 * 1024) / 1024);
          const chatLimitKb = Math.round((getPurposeMaxBytes('chat', activeLevel) || 120 * 1024) / 1024);
          const bannerLimitKb = Math.round((getPurposeMaxBytes('banner', activeLevel) || 65 * 1024) / 1024);
          const videoWidthPx = Math.max(320, Math.min(1080, Math.round(480 * scaling.widthScale)));
          const levelLabel =
            activeLevel >= 95
              ? 'ضغط أقصى خارق (أصغر حجم بيانات ممكن)'
              : activeLevel >= 80
                ? 'توفير فائق (موصى به للسرعة وتوفير الباقة)'
                : activeLevel >= 55
                  ? 'ضغط متوازن (وضوح جيد وحجم خفيف)'
                  : activeLevel >= 30
                    ? 'ضغط خفيف (جودة عالية للصور والفيديو)'
                    : 'أدنى ضغط (جودة فائقة HD قريبة للأصل)';

          const applyCompressionLevel = (nextLevel: number, autoSave = false) => {
            const clamped = Math.max(10, Math.min(100, Math.round(nextLevel)));
            const nextScaling = computeCompressionScaling(clamped);
            const nextForm: ChatQualitySettings = {
              ...form,
              compressionLevel: clamped,
              cloudinaryDeliveryMode: nextScaling.suggestedCloudinaryMode,
              imageMaxDim: nextScaling.suggestedImageMaxDim,
              imageQuality: nextScaling.suggestedImageQuality
            };
            setDraftState({
              base: chatQualitySettings,
              value: nextForm,
              isDirty: !autoSave
            });
            if (autoSave && onUpdateChatQuality) {
              void persistQualitySettings(
                nextForm,
                `تم ضبط وتطبيق مقدار الضغط العام على ${clamped}% لجميع الصور والفيديو والبطاقات ⚡`
              );
            }
          };

          return (
            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="font-black text-xs text-black">مقدار الضغط العام للصور والبطاقات والوسائط</div>
                  <div className="text-[10px] text-amber-900 font-bold">{levelLabel}</div>
                </div>
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { label: 'أقصى 100%', value: 100 },
                    { label: 'توفير 90%', value: 90 },
                    { label: 'متوازن 60%', value: 60 },
                    { label: 'واضح 35%', value: 35 },
                    { label: 'HD 15%', value: 15 }
                  ].map((chip) => (
                    <button
                      key={chip.value}
                      type="button"
                      onClick={() => applyCompressionLevel(chip.value, true)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                        Math.abs(activeLevel - chip.value) <= 4
                          ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                          : 'bg-white text-slate-800 border-amber-300 hover:bg-amber-100'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={activeLevel}
                  onChange={(e) => applyCompressionLevel(Number(e.target.value), false)}
                  className="w-full accent-amber-600 cursor-pointer"
                />
                <div className="flex justify-between text-[9.5px] font-bold text-slate-600">
                  <span>10% (جودة فائقة / ضغط خفيف)</span>
                  <span>60% (متوازن)</span>
                  <span>100% (أقصى ضغط وتوفير للبيانات)</span>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                <div className="px-2 py-1 rounded-lg bg-white border border-amber-200 flex items-center justify-between">
                  <span className="text-slate-600 font-bold">الصورة الشخصية:</span>
                  <span className="font-mono font-black text-amber-900">{avatarLimitKb}KB</span>
                </div>
                <div className="px-2 py-1 rounded-lg bg-white border border-amber-200 flex items-center justify-between">
                  <span className="text-slate-600 font-bold">بنر الاسم:</span>
                  <span className="font-mono font-black text-amber-900">{bannerLimitKb}KB</span>
                </div>
                <div className="px-2 py-1 rounded-lg bg-white border border-amber-200 flex items-center justify-between">
                  <span className="text-slate-600 font-bold">صور الدردشة:</span>
                  <span className="font-mono font-black text-amber-900">{chatLimitKb}KB</span>
                </div>
                <div className="px-2 py-1 rounded-lg bg-white border border-amber-200 flex items-center justify-between">
                  <span className="text-slate-600 font-bold">عرض الفيديو:</span>
                  <span className="font-mono font-black text-amber-900">{videoWidthPx}px</span>
                </div>
              </div>
            </div>
          );
        })()}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="space-y-1">
            <span className="font-bold text-black text-[11px] block">وضع توصيل Cloudinary</span>
            <select
              value={form.cloudinaryDeliveryMode}
              onChange={(e) =>
                updateFormFields((p) => ({
                  ...p,
                  cloudinaryDeliveryMode: e.target.value as ChatQualitySettings['cloudinaryDeliveryMode']
                }))
              }
              className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-black font-bold text-xs outline-none focus:border-amber-600"
            >
              <option value="low">🪶 توفير خارق أقصى (q_auto:low)</option>
              <option value="auto">🤖 تلقائي حسب شبكة العضو</option>
              <option value="eco">📶 توفير اقتصادي (q_auto:eco)</option>
              <option value="good">⚡ متوازن سريع (q_auto:good)</option>
              <option value="best">💎 أعلى جودة (q_auto:best)</option>
            </select>
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">أقصى مقاس للرفع</span>
              <span className="font-mono font-black text-amber-800">{form.imageMaxDim}px</span>
            </div>
            <input
              type="range"
              min={360}
              max={1600}
              step={40}
              value={form.imageMaxDim}
              onChange={(e) => updateFormFields((p) => ({ ...p, imageMaxDim: Number(e.target.value) }))}
              className="w-full accent-amber-600 cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">جودة ضغط الصورة</span>
              <span className="font-mono font-black text-amber-800">{Math.round(form.imageQuality * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.32}
              max={0.92}
              step={0.02}
              value={form.imageQuality}
              onChange={(e) => updateFormFields((p) => ({ ...p, imageQuality: Number(e.target.value) }))}
              className="w-full accent-amber-600 cursor-pointer"
            />
          </label>
        </div>
      </div>

      {/* 5. Server, Socket.IO & MongoDB Lightness */}
      <div className="p-3 rounded-2xl bg-white border border-slate-200 space-y-2.5">
        <div className="font-black text-xs text-purple-800 flex items-center gap-1.5 border-b border-slate-200 pb-1.5">
          <Server className="w-4 h-4 text-purple-700" />
          <span>تخفيف الضغط على السيرفر و Socket.IO و MongoDB</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">تجميع بث القوائم (Broadcast Coalesce)</span>
              <span className="font-mono font-black text-purple-800">{form.broadcastThrottleMs} ms</span>
            </div>
            <input
              type="range"
              min={0}
              max={300}
              step={20}
              value={form.broadcastThrottleMs}
              onChange={(e) => updateFormFields((p) => ({ ...p, broadcastThrottleMs: Number(e.target.value) }))}
              className="w-full accent-purple-600 cursor-pointer"
            />
            <div className="text-[9.5px] text-slate-600">يدمج التحديثات المتلاحقة للغرف والمايكات لتقليل استهلاك المعالج والشبكة</div>
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="font-bold text-black">تجميع الكتابة لقاعدة MongoDB</span>
              <span className="font-mono font-black text-purple-800">{form.dbBatchWriteMs} ms</span>
            </div>
            <input
              type="range"
              min={300}
              max={3000}
              step={100}
              value={form.dbBatchWriteMs}
              onChange={(e) => updateFormFields((p) => ({ ...p, dbBatchWriteMs: Number(e.target.value) }))}
              className="w-full accent-purple-600 cursor-pointer"
            />
            <div className="text-[9.5px] text-slate-600">يمنع الكتابات المكررة والمتقاربة على MongoDB ويحافظ على سرعة الاستجابة</div>
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 pb-2 gap-2 flex-wrap">
        <div className="text-[10px] text-slate-600 flex items-center gap-2">
          <span>
            {form.updatedBy ? `آخر تعديل بواسطة [${form.updatedBy}]` : 'جاهز للتطبيق الفوري على السيرفر وجميع الأعضاء'}
          </span>
          {isDirty && (
            <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
              يوجد تعديلات لم تُحفظ بعد
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={isSaving}
          onClick={handleSaveAll}
          className={`px-4 py-2 rounded-xl text-white font-black text-xs shadow-sm flex items-center gap-1.5 transition-all ${
            isSaving
              ? 'bg-slate-400 cursor-wait opacity-80'
              : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 cursor-pointer active:scale-95'
          }`}
        >
          <Check className="w-4 h-4" />
          <span>{isSaving ? 'جاري الحفظ...' : 'حفظ وتطبيق جميع إعدادات الجودة ⚡'}</span>
        </button>
      </div>
    </div>
  );
};
