import React, { useEffect, useState } from 'react';
import { Shield, UserX, VolumeX } from 'lucide-react';
import type { BannedRecord, MutedRecord } from '../../types/chat';
import type { OpenConfirmDialogFn } from './adminTypes';

export interface AdminBansTabProps {
  bannedList: BannedRecord[];
  mutedList: MutedRecord[];
  onManualBan: (username: string, ip: string, reason: string) => void;
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  openConfirmDialog: OpenConfirmDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminBansTab: React.FC<AdminBansTabProps> = ({
  bannedList,
  mutedList,
  onManualBan,
  onAdminAction,
  openConfirmDialog,
  showToast
}) => {
  const [manualBanName, setManualBanName] = useState('');
  const [manualBanIp, setManualBanIp] = useState('');
  const [manualBanReason, setManualBanReason] = useState('مخالفة قوانين حسان برو والآداب العامة');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      {/* Manual Ban Direct Form */}
      <div className="p-3 bg-white rounded-xl border border-rose-300 shadow-2xs space-y-2">
        <h5 className="font-bold text-rose-900 text-xs flex items-center gap-1.5">
          <UserX className="w-4 h-4 text-rose-600" />
          <span>إضافة حظر يدوي مباشر (حظر اسم أو IP)</span>
        </h5>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            placeholder="اسم المستخدم المراد حظره..."
            value={manualBanName}
            onChange={(e) => setManualBanName(e.target.value)}
            className="p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none"
          />
          <input
            type="text"
            placeholder="عنوان IP (اختياري)..."
            value={manualBanIp}
            onChange={(e) => setManualBanIp(e.target.value)}
            className="p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none"
          />
        </div>
        <input
          type="text"
          placeholder="سبب الحظر..."
          value={manualBanReason}
          onChange={(e) => setManualBanReason(e.target.value)}
          className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none"
        />
        <button
          onClick={() => {
            if (!manualBanName.trim()) {
              showToast('يرجى إدخال اسم المستخدم', 'error');
              return;
            }
            onManualBan(manualBanName.trim(), manualBanIp.trim(), manualBanReason.trim());
            setManualBanName('');
            setManualBanIp('');
            showToast(`تم تطبيق الحظر اليدوي على [${manualBanName}] بنجاح`, 'success');
          }}
          className="w-full py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1 cursor-pointer shadow-xs"
        >
          <Shield className="w-3.5 h-3.5" />
          <span>تنفيذ الحظر والباند الفوري</span>
        </button>
      </div>

      {/* Banned Users List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
          <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
            <UserX className="w-4 h-4 text-rose-600" />
            <span>قائمة المحظورين نهائياً ({bannedList.length}):</span>
          </h5>
        </div>

        {bannedList.length === 0 ? (
          <div className="py-6 text-center text-slate-600 text-xs bg-white rounded-xl border border-dashed border-slate-300">
            لا يوجد أي مستخدم محظور حالياً.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {bannedList.map((item) => (
              <div
                key={item.username}
                className="p-2.5 rounded-xl bg-white border border-rose-300 shadow-2xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-bold text-rose-900 flex items-center gap-1.5 text-xs">
                    <span className="truncate">{item.username}</span>
                    <span className="text-[9px] text-slate-600 font-mono">({item.ip || 'IP غير مسجل'})</span>
                  </div>
                  <div className="text-[10px] text-slate-700 truncate mt-0.5">
                    سبب: {item.reason}
                  </div>

                  <div className="mt-1.5 flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200">
                    <span className="text-[9px] text-amber-800 font-bold shrink-0">📱 بصمة الجهاز:</span>
                    <span
                      className="font-mono text-[9px] text-emerald-800 truncate tracking-tight select-all"
                      title={item.deviceFingerprint || 'غير متوفرة'}
                    >
                      {item.deviceFingerprint || 'غير متوفرة في السجل القديم'}
                    </span>
                    {item.deviceFingerprint && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(item.deviceFingerprint || '')
                            .then(() => showToast('تم نسخ بصمة الجهاز المحظور 📋', 'success'))
                            .catch(() => showToast('تعذر النسخ التلقائي — حدد النص وانسخه يدوياً', 'error'));
                        }}
                        className="mr-auto px-1.5 py-0.5 bg-white hover:bg-slate-100 text-black rounded text-[8px] font-mono shrink-0 cursor-pointer transition-colors border border-slate-300"
                        title="نسخ بصمة الجهاز"
                      >
                        نسخ
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold ${item.expiresAt ? 'bg-amber-50 text-amber-900 border border-amber-300' : 'bg-red-50 text-red-900 border border-red-300'}`}>
                      {item.expiresAt
                        ? (item.expiresAt > nowMs
                          ? `مؤقت: يتبقى ${Math.ceil((item.expiresAt - nowMs) / 60000)} دقيقة`
                          : 'منتهي الصلاحية')
                        : 'حظر نهائي دائم'}
                    </span>
                    <span className="text-[9px] bg-purple-50 text-purple-900 px-1.5 py-0.2 rounded border border-purple-300 font-bold">
                      بصمة الجهاز محظورة 🛡️
                    </span>
                    {item.banType === 'auto_filter' && (
                      <span className="text-[9px] bg-rose-50 text-rose-900 px-1.5 py-0.2 rounded border border-rose-300 font-bold">
                        رصد آلي من الفلتر ⚡
                      </span>
                    )}
                    {item.sharedIpWarning && (
                      <span className="text-[9px] bg-amber-50 text-amber-900 px-1.5 py-0.2 rounded border border-amber-400 font-bold">
                        ⚠️ IP مشترك (CGNAT: {item.sharedAccountsCount || 1}+)
                      </span>
                    )}
                    {item.ipExpiresAt && item.ipExpiresAt > nowMs && (
                      <span className="text-[9px] bg-sky-50 text-sky-900 px-1.5 py-0.2 rounded border border-sky-300 font-bold">
                        حظر الـ IP ينتهي خلال {Math.max(1, Math.ceil((item.ipExpiresAt - nowMs) / 3600000))} س
                      </span>
                    )}
                    <span className="text-[9px] text-slate-600">
                      بواسطة: {item.bannedBy} • {new Date(item.timestamp).toLocaleDateString('ar-EG')}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    openConfirmDialog(
                      'فك الحظر',
                      `هل أنت متأكد من فك الحظر عن [${item.username}]؟`,
                      () => {
                        onAdminAction('unban', item.username);
                      }
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                >
                  فك الحظر 🔓
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Persistent Muted Users List */}
      <div className="space-y-2 pt-2">
        <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
          <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
            <VolumeX className="w-4 h-4 text-amber-700" />
            <span>قائمة المسكتين دائماً (بالحساب والبصمة والـ IP) ({mutedList.length}):</span>
          </h5>
        </div>

        {mutedList.length === 0 ? (
          <div className="py-5 text-center text-slate-600 text-xs bg-white rounded-xl border border-dashed border-slate-300">
            لا يوجد أي مستخدم مسكت حالياً.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {mutedList.map((item) => (
              <div
                key={item.username}
                className="p-2.5 rounded-xl bg-white border border-amber-300 shadow-2xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-bold text-amber-950 flex items-center gap-1.5 text-xs">
                    <span className="truncate">{item.username}</span>
                    <span className="text-[9px] text-slate-600 font-mono">({item.ip || 'IP غير مسجل'})</span>
                  </div>
                  <div className="text-[10px] text-slate-700 truncate mt-0.5">
                    سبب: {item.reason || 'إسكات إداري'}
                  </div>

                  <div className="mt-1.5 flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200">
                    <span className="text-[9px] text-amber-800 font-bold shrink-0">📱 بصمة الجهاز:</span>
                    <span
                      className="font-mono text-[9px] text-emerald-800 truncate tracking-tight select-all"
                      title={item.deviceFingerprint || 'غير متوفرة'}
                    >
                      {item.deviceFingerprint || 'غير متوفرة'}
                    </span>
                    {item.deviceFingerprint && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(item.deviceFingerprint || '')
                            .then(() => showToast('تم نسخ بصمة الجهاز المسكت 📋', 'success'))
                            .catch(() => showToast('تعذر النسخ التلقائي — حدد النص وانسخه يدوياً', 'error'));
                        }}
                        className="mr-auto px-1.5 py-0.5 bg-white hover:bg-slate-100 text-black rounded text-[8px] font-mono shrink-0 cursor-pointer transition-colors border border-slate-300"
                        title="نسخ بصمة الجهاز"
                      >
                        نسخ
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    <span className="text-[9px] bg-amber-50 text-amber-900 px-1.5 py-0.2 rounded border border-amber-300 font-bold">
                      {item.muteText && item.muteVoice
                        ? 'إسكات كتابي وصوتي دائم 🔇'
                        : item.muteText
                        ? 'إسكات كتابي دائم ✍️'
                        : 'كتم المايك الصوتي دائم 🎙️'}
                    </span>
                    <span className="text-[9px] bg-purple-50 text-purple-900 px-1.5 py-0.2 rounded border border-purple-300 font-bold">
                      بصمة + IP مقيدة 🛡️
                    </span>
                    <span className="text-[9px] text-slate-600">
                      بواسطة: {item.mutedBy} • {new Date(item.timestamp).toLocaleDateString('ar-EG')}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    openConfirmDialog(
                      'فك الإسكات',
                      `هل أنت متأكد من فك الإسكات عن [${item.username}] وجميع الحسابات المرتبطة بجهازه؟`,
                      () => {
                        onAdminAction('unmute', item.username);
                      }
                    );
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                >
                  فك الإسكات 🔊
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
