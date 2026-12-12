import React, { useState } from 'react';
import { Sparkles, Check } from 'lucide-react';

export interface AdminWelcomeTabProps {
  generalWelcome?: { enabled: boolean; message: string; title: string };
  onUpdateGeneralWelcome?: (data: Partial<{ enabled: boolean; message: string; title: string }>) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminWelcomeTab: React.FC<AdminWelcomeTabProps> = ({
  generalWelcome,
  onUpdateGeneralWelcome,
  showToast
}) => {
  const defaultWelcomeState = {
    enabled: generalWelcome?.enabled ?? true,
    title: generalWelcome?.title || 'إدارة حسان برو 🦅',
    message:
      generalWelcome?.message ??
      'نحن سعداء بتشريفك فأهلاً بك عطراً فوّاحاً ينثرُ شذاه في كلّ الأرجاء .. نتمنى لك وقتاً ممتعاً 🌹'
  };
  const [welcomeDraft, setWelcomeDraft] = useState<{
    syncProp: typeof generalWelcome;
    enabled: boolean;
    title: string;
    message: string;
  }>(() => ({
    syncProp: generalWelcome,
    ...defaultWelcomeState
  }));
  const currentWelcome =
    welcomeDraft.syncProp === generalWelcome || !generalWelcome
      ? welcomeDraft
      : { syncProp: generalWelcome, ...defaultWelcomeState };
  const generalWelcomeEnabled = currentWelcome.enabled;
  const generalWelcomeTitle = currentWelcome.title;
  const generalWelcomeText = currentWelcome.message;

  const setGeneralWelcomeEnabled = (enabled: boolean) =>
    setWelcomeDraft((prev) => ({
      ...(prev.syncProp === generalWelcome || !generalWelcome ? prev : { syncProp: generalWelcome, ...defaultWelcomeState }),
      syncProp: generalWelcome,
      enabled
    }));
  const setGeneralWelcomeTitle = (title: string) =>
    setWelcomeDraft((prev) => ({
      ...(prev.syncProp === generalWelcome || !generalWelcome ? prev : { syncProp: generalWelcome, ...defaultWelcomeState }),
      syncProp: generalWelcome,
      title
    }));
  const setGeneralWelcomeText = (message: string) =>
    setWelcomeDraft((prev) => ({
      ...(prev.syncProp === generalWelcome || !generalWelcome ? prev : { syncProp: generalWelcome, ...defaultWelcomeState }),
      syncProp: generalWelcome,
      message
    }));

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs bg-slate-50 text-black">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-300 flex items-center justify-center text-emerald-700">
              <Sparkles className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <h4 className="font-black text-sm text-black">إدارة الرسائل الترحيبية العامة للشات 💬</h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                التحكم بالرسالة الترحيبية الرسمية التي تظهر تلقائياً للزوار والأعضاء فور دخولهم إلى الشات
              </p>
            </div>
          </div>
          <span className="text-[10px] bg-emerald-50 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded-full font-bold">
            لوحة تحكم الأدمن
          </span>
        </div>

        <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
          <div>
            <span className="font-bold text-black block text-xs">تفعيل رسالة الترحيب العامة:</span>
            <span className="text-[10px] text-slate-600">
              عند التفعيل، سيرسل النظام رسالة ترحيب منسقة للأعضاء والزوار عند دخولهم
            </span>
          </div>
          <button
            type="button"
            onClick={() => setGeneralWelcomeEnabled(!generalWelcomeEnabled)}
            className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-colors cursor-pointer border ${
              generalWelcomeEnabled
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            {generalWelcomeEnabled ? 'مفعلة ✔️' : 'معطلة ✕'}
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-black block">
            عنوان ولقب مرسل الترحيب (اسم الجهة أو الإدارة):
          </label>
          <input
            type="text"
            value={generalWelcomeTitle}
            onChange={(e) => setGeneralWelcomeTitle(e.target.value)}
            placeholder="مثال: إدارة حسان برو 🦅"
            className="w-full p-2.5 rounded-xl bg-white border border-slate-300 text-black text-xs focus:border-emerald-600 outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-black block">
            نص رسالة الترحيب العامة:
          </label>
          <textarea
            rows={4}
            value={generalWelcomeText}
            onChange={(e) => setGeneralWelcomeText(e.target.value)}
            placeholder="اكتب نص الترحيب العام الذي يظهر للجميع..."
            className="w-full p-3 rounded-xl bg-white border border-slate-300 text-black text-xs focus:border-emerald-600 outline-none resize-none leading-relaxed"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-black block">
            قوالب ترحيبية جاهزة وفخمة (انقر لاختيارها):
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setGeneralWelcomeTitle('إدارة حسان برو 🦅');
                setGeneralWelcomeText('نحن سعداء بتشريفك فأهلاً بك عطراً فوّاحاً ينثرُ شذاه في كلّ الأرجاء .. نتمنى لك وقتاً ممتعاً 🌹');
              }}
              className="p-2 text-right rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-200 text-[10px] text-black cursor-pointer"
            >
              <span className="font-bold block text-amber-800 mb-0.5">👑 ترحيب ملكي أصيل</span>
              <span className="line-clamp-1 text-slate-600">أهلاً بك عطراً فوّاحاً ينثرُ شذاه...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setGeneralWelcomeTitle('مجلس حسان برو 🦅');
                setGeneralWelcomeText('مرحباً بعضونا الغالي في مجلس حسان برو .. حياك الله وبياك في ملتقى الأصالة والشهامة 🦅✨');
              }}
              className="p-2 text-right rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-200 text-[10px] text-black cursor-pointer"
            >
              <span className="font-bold block text-amber-800 mb-0.5">🦅 ترحيب مجلس حسان</span>
              <span className="line-clamp-1 text-slate-600">مرحباً بعضونا الغالي في مجلس حسان برو...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setGeneralWelcomeTitle('أسرة حسان برو 🤍');
                setGeneralWelcomeText('يا هلا والله ومسهلا بنور العين .. حللت أهلاً ووطئت سهلاً في بيتك الثاني بين إخوتك وأحبتك 🤍☕');
              }}
              className="p-2 text-right rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-200 text-[10px] text-black cursor-pointer"
            >
              <span className="font-bold block text-amber-800 mb-0.5">☕ ترحيب العائلة الدافئ</span>
              <span className="line-clamp-1 text-slate-600">يا هلا والله ومسهلا بنور العين...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setGeneralWelcomeTitle('إدارة حسان برو 🌟');
                setGeneralWelcomeText('يسعدنا ويشرفنا تواجدك العاطر معنا .. نتمنى لك أمتع اللحظات وأجمل الذكريات في شات حسان برو 🌟🌹');
              }}
              className="p-2 text-right rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-200 text-[10px] text-black cursor-pointer"
            >
              <span className="font-bold block text-amber-800 mb-0.5">🌟 ترحيب التميز والتألق</span>
              <span className="line-clamp-1 text-slate-600">يسعدنا ويشرفنا تواجدك العاطر معنا...</span>
            </button>
          </div>
        </div>

        <div className="p-3 bg-white text-black rounded-xl border border-amber-400 shadow-xs space-y-1">
          <div className="text-[10px] font-bold text-slate-600 mb-1">معاينة حية لرسالة الترحيب كما ستظهر في الغرفة:</div>
          <div className="flex items-center gap-1.5 text-xs font-bold text-red-700">
            <span>[ {generalWelcomeTitle || 'إدارة حسان برو'} ]</span>
            <span className="px-1.5 py-0.2 bg-red-100 text-red-800 border border-red-300 rounded text-[9px]">ترحـيـب عام</span>
          </div>
          <div className="text-xs text-black leading-relaxed font-medium">
            {generalWelcomeText || 'نص رسالة الترحيب...'}
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 flex items-center justify-end">
          <button
            type="button"
            onClick={() => {
              if (onUpdateGeneralWelcome) {
                onUpdateGeneralWelcome({
                  enabled: generalWelcomeEnabled,
                  title: generalWelcomeTitle.trim(),
                  message: generalWelcomeText.trim()
                });
                showToast('تم حفظ وتثبيت الرسالة الترحيبية العامة للشات بنجاح 💾', 'success');
              }
            }}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-white font-black text-xs flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>حفظ وتثبيت الرسالة الترحيبية العامة 💾</span>
          </button>
        </div>
      </div>
    </div>
  );
};
