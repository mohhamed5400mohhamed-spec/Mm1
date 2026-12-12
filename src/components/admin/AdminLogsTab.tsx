import React, { useState, useEffect } from 'react';
import { Clock, Download, Search, Trash2 } from 'lucide-react';
import { VirtualizedSimpleList } from '../VirtualizedListWrappers';
import { getApiBaseUrl } from '../../utils/apiBase';
import { evaluateRolePermission, type RolePermissionsMatrix } from '../../utils/permissions';
import type { MonitorEvent } from '../../types/chat';
import type { OpenConfirmDialogFn, RoleDefinition, User } from './adminTypes';
import { formatLogRelativeTime } from './adminUtils';

export interface AdminLogsTabProps {
  currentUser: User;
  rolesConfig?: RoleDefinition[];
  rolePermissions?: RolePermissionsMatrix;
  monitorLogs: MonitorEvent[];
  onClearMonitorLogs: () => void;
  onLoadMoreLogs?: () => void;
  openConfirmDialog: OpenConfirmDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminLogsTab: React.FC<AdminLogsTabProps> = ({
  currentUser,
  rolesConfig,
  rolePermissions,
  monitorLogs,
  onClearMonitorLogs,
  onLoadMoreLogs,
  openConfirmDialog,
  showToast
}) => {
  const isSupremeHassan = (currentUser?.role || '').trim().toLowerCase() === 'hassan';
  const canDownloadBackup =
    isSupremeHassan || evaluateRolePermission(currentUser?.role, 'canAccessControlPanel', rolePermissions, rolesConfig);
  const canClearLogs =
    isSupremeHassan || evaluateRolePermission(currentUser?.role, 'canClearAuditLogs', rolePermissions, rolesConfig);
  const [logTypeFilter, setLogTypeFilter] = useState<'all' | 'kick_ban' | 'mute' | 'mic' | 'role' | 'security' | 'jail'>('all');
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [logDateFrom, setLogDateFrom] = useState('');
  const [logDateTo, setLogDateTo] = useState('');
  const [isDownloadingBackup, setIsDownloadingBackup] = useState(false);
  const [, setLogTimeTicker] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setLogTimeTicker((prev) => prev + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  const filteredLogs = monitorLogs.filter((log) => {
    if (log.type === 'word_filter') return false;
    if (logTypeFilter === 'kick_ban' && !['kick', 'ban'].includes(log.type)) return false;
    if (logTypeFilter === 'mute' && log.type !== 'mute') return false;
    if (logTypeFilter === 'mic' && !['mic_take', 'mic_drop', 'mic_pull'].includes(log.type)) return false;
    if (logTypeFilter === 'role' && log.type !== 'role') return false;
    if (logTypeFilter === 'security' && log.type !== 'security') return false;
    if (logTypeFilter === 'jail' && log.type !== 'jail') return false;
    if (logDateFrom) {
      const fromTs = new Date(`${logDateFrom}T00:00:00`).getTime();
      if (Number.isFinite(fromTs) && (log.timestamp || 0) < fromTs) return false;
    }
    if (logDateTo) {
      const toTs = new Date(`${logDateTo}T23:59:59.999`).getTime();
      if (Number.isFinite(toTs) && (log.timestamp || 0) > toTs) return false;
    }
    if (logSearchQuery.trim()) {
      const q = logSearchQuery.toLowerCase();
      return (
        log.description.toLowerCase().includes(q) ||
        log.actor.toLowerCase().includes(q) ||
        (log.target && log.target.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const handleDownloadSystemBackup = async () => {
    if (isDownloadingBackup) return;
    setIsDownloadingBackup(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backup-export`, {
        method: 'GET',
        credentials: 'include'
      });
      if (!res.ok) {
        let errMsg = 'تعذر تنزيل النسخة الاحتياطية — تأكد من الصلاحية وجلسة الإدارة.';
        try {
          const j = await res.json();
          if (j?.error) errMsg = j.error;
        } catch {}
        showToast(errMsg, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hassanpro-backup-${new Date().toISOString().slice(0, 10)}.json.gz`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast('تم تحميل النسخة الاحتياطية بنجاح 📦', 'success');
    } catch {
      showToast('حدث خطأ في الاتصال أثناء تحميل النسخة الاحتياطية.', 'error');
    } finally {
      setIsDownloadingBackup(false);
    }
  };

  const handleExportLogs = () => {
    if (monitorLogs.length === 0) {
      showToast('لا توجد سجلات لتصديرها حالياً', 'info');
      return;
    }
    const textContent =
      `سجل الرقابة الإدارية - شات حسان برو\nتاريخ التصدير: ${new Date().toLocaleString('ar-EG')}\n==============================\n\n` +
      monitorLogs.map((l) => `[${l.time}] (${formatLogRelativeTime(l.timestamp, l.time, l.id)}) (${l.type.toUpperCase()}) ${l.description}`).join('\n');
    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hassanpro-audit-logs-${Date.now()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('تم تصدير سجل المراقبة بنجاح 📄', 'success');
  };

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs bg-slate-50 text-black">
      <div className="p-2.5 bg-white border border-amber-300 rounded-xl text-black flex items-center justify-between text-[11px] font-medium shadow-2xs">
        <div className="flex items-center gap-2">
          <span className="text-amber-700 font-bold text-sm">🛡️</span>
          <div>
            <div className="font-bold text-black">سجل الأحداث والنشاطات الإدارية الدائم (Persistent Log)</div>
            <div className="text-[10px] text-slate-600">محفوظ في قاعدة البيانات باستمرار ولا يُحذف بالخروج، ليتسنى لك مراجعة كل ما حدث أثناء غيابك.</div>
          </div>
        </div>
        <span className="text-[10px] bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-bold">
          {monitorLogs.length} حدث مسجل
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[160px]">
          <input
            type="text"
            placeholder="بحث في السجل..."
            value={logSearchQuery}
            onChange={(e) => setLogSearchQuery(e.target.value)}
            className="w-full p-2 pr-7 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none"
          />
          <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-2.5" />
        </div>

        <div className="flex items-center gap-1 text-[10px]">
          <input
            type="date"
            value={logDateFrom}
            onChange={(e) => setLogDateFrom(e.target.value)}
            title="من تاريخ"
            className="px-2 py-1.5 rounded-xl bg-white border border-slate-300 text-black text-[10px] outline-none"
          />
          <span className="text-slate-500 font-bold">إلى</span>
          <input
            type="date"
            value={logDateTo}
            onChange={(e) => setLogDateTo(e.target.value)}
            title="إلى تاريخ"
            className="px-2 py-1.5 rounded-xl bg-white border border-slate-300 text-black text-[10px] outline-none"
          />
          {(logDateFrom || logDateTo) && (
            <button
              type="button"
              onClick={() => {
                setLogDateFrom('');
                setLogDateTo('');
              }}
              className="px-2 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-black font-bold cursor-pointer"
            >
              مسح
            </button>
          )}
        </div>

        <button
          onClick={handleExportLogs}
          className="px-2.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-black border border-slate-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
          title="تصدير السجل لملف نصي"
        >
          <Download className="w-3.5 h-3.5 text-amber-700" />
          <span>تصدير</span>
        </button>

        {canDownloadBackup && (
          <button
            type="button"
            disabled={isDownloadingBackup}
            onClick={handleDownloadSystemBackup}
            className="px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white border border-emerald-500 text-[10px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-xs"
            title="تحميل نسخة احتياطية مضغوطة للنظام بالكامل (.json.gz)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isDownloadingBackup ? 'جاري التحميل...' : 'نسخة احتياطية'}</span>
          </button>
        )}

        {canClearLogs && (
          <button
            onClick={() => {
              openConfirmDialog(
                'حذف السجل الإداري',
                'تنبيه هام: هل أنت متأكد من رغبتك في حذف السجل الإداري ومسح جميع الأحداث والنشاطات نهائياً من قاعدة البيانات؟',
                () => {
                  onClearMonitorLogs();
                }
              );
            }}
            className="px-3 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white border border-red-500 text-[11px] font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-md active:scale-95 transition-all"
            title="حذف السجل الإداري بالكامل من قاعدة البيانات"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>حذف السجل</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[10px] font-bold">
        {(['all', 'kick_ban', 'mute', 'jail', 'mic', 'role', 'security'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setLogTypeFilter(t)}
            className={`px-2.5 py-1 rounded-lg whitespace-nowrap cursor-pointer transition-colors border ${
              logTypeFilter === t
                ? 'bg-amber-500 text-black border-amber-500 font-black'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
            }`}
          >
            {t === 'all' && 'الكل'}
            {t === 'kick_ban' && 'طرد وباند'}
            {t === 'mute' && 'إسكات'}
            {t === 'jail' && 'سجن'}
            {t === 'mic' && 'المايكات'}
            {t === 'role' && 'الرتب والأسماء'}
            {t === 'security' && 'الأمان'}
          </button>
        ))}
      </div>

      {filteredLogs.length === 0 ? (
        <div className="py-8 text-center text-slate-600 bg-white rounded-xl border border-dashed border-slate-300 font-mono text-[11px]">
          لا توجد سجلات مطابقة حالياً.
        </div>
      ) : (() => {
        const renderLogCard = (log: MonitorEvent) => (
          <div
            key={log.id}
            className="p-2.5 rounded-xl bg-white border border-slate-200 hover:border-amber-400 flex items-start justify-between gap-2.5 transition-colors shadow-2xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                <span
                  title={log.time ? `التوقيت الفعلي: ${log.time}` : undefined}
                  className="text-[10px] font-sans font-bold text-amber-900 bg-amber-50 border border-amber-300 px-1.5 py-0.2 rounded-md flex items-center gap-1"
                >
                  <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                  <span>({formatLogRelativeTime(log.timestamp, log.time, log.id)})</span>
                </span>
              </div>
              <span className="text-black leading-relaxed font-sans text-xs break-words">{log.description}</span>
            </div>
            <span className="text-[9px] px-2 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-black flex-shrink-0 font-bold font-mono uppercase">
              {log.type}
            </span>
          </div>
        );

        return filteredLogs.length > 50 ? (
          <VirtualizedSimpleList
            items={filteredLogs}
            estimateHeight={78}
            className="max-h-96 font-mono text-[11px] pr-0.5"
            renderItem={(log) => (
              <div key={log.id} className="pb-1.5">
                {renderLogCard(log)}
              </div>
            )}
          />
        ) : (
          <div className="space-y-1.5 max-h-96 overflow-y-auto font-mono text-[11px]">
            {filteredLogs.map(renderLogCard)}
          </div>
        );
      })()}

      {onLoadMoreLogs && monitorLogs.length >= 200 && monitorLogs.length < 1000 && (
        <button
          type="button"
          onClick={onLoadMoreLogs}
          className="w-full min-h-[44px] py-2 px-3 rounded-xl bg-white hover:bg-slate-100 text-black border border-slate-300 text-xs font-bold transition-colors cursor-pointer"
        >
          تحميل المزيد من السجلات (حتى 1000 سجل)
        </button>
      )}
    </div>
  );
};
