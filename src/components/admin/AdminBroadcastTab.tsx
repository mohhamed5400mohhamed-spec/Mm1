import React, { useState } from 'react';
import { Megaphone } from 'lucide-react';

export interface AdminBroadcastTabProps {
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminBroadcastTab: React.FC<AdminBroadcastTabProps> = ({
  onAdminAction,
  showToast
}) => {
  const [broadcastTitleInput, setBroadcastTitleInput] = useState('تنبيه ملكي عاجل من إدارة حسان برو 🦅');
  const [broadcastTextInput, setBroadcastTextInput] = useState('');

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      <div className="p-3 rounded-2xl bg-red-50 text-red-950 border border-red-300 shadow-2xs">
        <div className="flex items-center gap-2 mb-1">
          <Megaphone className="w-4 h-4 text-red-600 animate-pulse" />
          <h5 className="font-bold text-sm text-red-950">بث إشعار عام عاجل لجميع الغرف</h5>
        </div>
        <p className="text-[10px] text-red-900 leading-relaxed">
          هذا البث يظهر فوراً كإشعار ملكي أحمر منبثق على كامل شاشات جميع المتواجدين في كافة الغرف مع نغمة إنذار إداري.
        </p>
      </div>

      {/* Quick Templates */}
      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-1.5">
        <span className="text-[10px] font-bold text-slate-700">نماذج سريعة للإشعار:</span>
        <div className="flex flex-wrap gap-1.5">
          {[
            'انطلاق مسابقة حسان برو الكبرى الآن في غرفة المسابقات! 🔥',
            'حان الآن موعد أذان الصلاة حسب توقيت مكة المكرمة 🕌',
            'نرجو من جميع الإخوة والأخوات الالتزام بآداب الحوار واحترام المتواجدين 🌹',
            'ترحب إدارة حسان برو بجميع الزوار والأعضاء الكرام ونتمنى لكم أطيب الأوقات 🦅'
          ].map((tmpl, idx) => (
            <button
              key={idx}
              onClick={() => setBroadcastTextInput(tmpl)}
              className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 text-[10px] text-black border border-slate-300 truncate max-w-full text-right cursor-pointer"
            >
              {tmpl}
            </button>
          ))}
        </div>
      </div>

      <div className="p-3 bg-white rounded-2xl border border-slate-200 shadow-2xs space-y-2.5">
        <div>
          <label className="font-bold text-black text-[11px] block mb-1">عنوان الإشعار:</label>
          <input
            type="text"
            value={broadcastTitleInput}
            onChange={(e) => setBroadcastTitleInput(e.target.value)}
            className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white text-black outline-none font-bold"
          />
        </div>

        <div>
          <label className="font-bold text-black text-[11px] block mb-1">نص الرسالة والتوجيه الإداري:</label>
          <textarea
            rows={4}
            placeholder="اكتب التوجيه أو الإعلان الإداري العاجل هنا..."
            value={broadcastTextInput}
            onChange={(e) => setBroadcastTextInput(e.target.value)}
            className="w-full p-2 border border-slate-300 rounded-xl text-xs bg-white text-black outline-none resize-none leading-relaxed"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            if (!broadcastTextInput.trim()) {
              showToast('يرجى كتابة نص الإشعار العام', 'error');
              return;
            }
            onAdminAction('globalBroadcast', undefined, {
              title: broadcastTitleInput,
              text: broadcastTextInput
            });
            setBroadcastTextInput('');
            showToast('تم إرسال البث الملكي لجميع الغرف بنجاح 📢', 'success');
          }}
          className="w-full py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-600 hover:from-red-700 hover:to-rose-700 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
        >
          <Megaphone className="w-4 h-4" />
          <span>إرسال البث الملكي لجميع الغرف فوراً 📢</span>
        </button>
      </div>
    </div>
  );
};
