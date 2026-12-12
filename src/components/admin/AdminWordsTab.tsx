import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Filter,
  ShieldAlert,
  Trash2,
  Check,
  Clock,
  UserX,
  VolumeX,
  Shield,
  Search,
  PlusCircle
} from 'lucide-react';
import { DEFAULT_AVATAR_SVG } from '../../utils/avatarConstants';
import type { FilterAlertItem, RegisteredMemberItem } from '../../types/chat';
import type { OpenConfirmDialogFn, User } from './adminTypes';
import { formatLogRelativeTime, resolveAdminDisplayName } from './adminUtils';

export interface AdminWordsTabProps {
  rosterUsers: User[];
  allRegisteredMembers: RegisteredMemberItem[];
  monitoredWordsList: string[];
  filterAlerts: FilterAlertItem[];
  onAddMonitoredWord: (word: string) => void;
  onRemoveMonitoredWord: (word: string) => void;
  onClearFilterAlerts?: () => void;
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  onRevealNicks?: (username: string) => void;
  openConfirmDialog: OpenConfirmDialogFn;
}

export const AdminWordsTab: React.FC<AdminWordsTabProps> = ({
  rosterUsers,
  allRegisteredMembers,
  monitoredWordsList,
  filterAlerts,
  onAddMonitoredWord,
  onRemoveMonitoredWord,
  onClearFilterAlerts,
  onAdminAction,
  onRevealNicks,
  openConfirmDialog
}) => {
  const [filterSubTab, setFilterSubTab] = useState<'alerts' | 'words'>('alerts');
  const [newWordInput, setNewWordInput] = useState('');
  const [, setTimeTicker] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTimeTicker((p) => p + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  const resolveDisplayName = (username: string, explicitDisplayName?: string) =>
    resolveAdminDisplayName(username, rosterUsers, allRegisteredMembers, explicitDisplayName);

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      <div className="flex rounded-xl bg-white p-1 border border-slate-200 shadow-2xs gap-1">
        <button
          onClick={() => setFilterSubTab('alerts')}
          className={`flex-1 py-1.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            filterSubTab === 'alerts'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-slate-700 hover:text-black hover:bg-slate-100'
          }`}
        >
          <AlertTriangle className={`w-3.5 h-3.5 ${filterSubTab === 'alerts' ? 'text-amber-200' : 'text-amber-600'}`} />
          <span>سجل تنبيهات الفلتر 🚨 ({filterAlerts.length})</span>
        </button>
        <button
          onClick={() => setFilterSubTab('words')}
          className={`flex-1 py-1.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            filterSubTab === 'words'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-slate-700 hover:text-black hover:bg-slate-100'
          }`}
        >
          <Filter className={`w-3.5 h-3.5 ${filterSubTab === 'words' ? 'text-amber-100' : 'text-amber-700'}`} />
          <span>إدارة الكلمات المحظورة 📝 ({monitoredWordsList.length})</span>
        </button>
      </div>

      {filterSubTab === 'alerts' ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between p-2.5 bg-rose-50 border border-rose-300 rounded-xl text-rose-950">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-600 animate-pulse" />
              <span className="font-bold text-xs">
                سجل الرقابة الحية: يعرض اسم العضو والرسالة الكاملة التي وردت فيها الكلمة المفلترة
              </span>
            </div>
            {filterAlerts.length > 0 && onClearFilterAlerts && (
              <button
                onClick={() => {
                  openConfirmDialog(
                    'تفريغ تنبيهات الفلتر',
                    'تفريغ سجل تنبيهات الفلتر بالكامل؟',
                    () => {
                      onClearFilterAlerts();
                    }
                  );
                }}
                className="px-2 py-1 bg-red-600 hover:bg-red-700 text-white rounded text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>مسح السجل</span>
              </button>
            )}
          </div>

          {filterAlerts.length === 0 ? (
            <div className="py-12 text-center text-slate-600 bg-white rounded-xl border border-dashed border-slate-300">
              <Check className="w-8 h-8 text-emerald-600 mx-auto mb-2 opacity-80" />
              <p className="font-bold text-black">لا توجد تنبيهات فلتر مسجلة حالياً</p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                الدردشة نظيفة ولم يتم رصد أي كلمات مخالفة حتى الآن
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {filterAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="p-3 bg-white border border-rose-300 hover:border-rose-500 rounded-xl space-y-2 transition-all shadow-2xs"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <img
                        src={alert.avatarUrl || DEFAULT_AVATAR_SVG}
                        alt={alert.username}
                        className="w-7 h-7 rounded-lg object-cover border border-amber-400"
                      />
                      <div>
                        <div className="font-black text-black text-xs flex items-center gap-1.5">
                          <span>{resolveDisplayName(alert.username)}</span>
                          <span>{alert.flag || '🇸🇦'}</span>
                        </div>
                        <div className="text-[10px] text-slate-600 font-mono flex items-center gap-1.5 flex-wrap">
                          <span>غرفة: {alert.room}</span>
                          <span>•</span>
                          <span
                            title={alert.time ? `التوقيت الفعلي: ${alert.time}` : undefined}
                            className="text-rose-800 font-sans font-bold bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded-md flex items-center gap-1"
                          >
                            <Clock className="w-3 h-3 text-rose-600 shrink-0" />
                            <span>({formatLogRelativeTime(alert.timestamp, alert.time)})</span>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="px-2 py-0.5 bg-rose-600 text-white font-black rounded-lg text-[10px] flex items-center gap-1">
                      <span>الكلمة المكتشفة:</span>
                      <span className="underline">{alert.matchedWords.join(', ')}</span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-black text-xs leading-relaxed break-words whitespace-pre-wrap">
                    <span className="text-amber-800 font-bold block mb-1 text-[10px]">
                      💬 نص الرسالة الكاملة:
                    </span>
                    <div className="font-sans">
                      {alert.fullMessage}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200 text-[11px] font-bold">
                    <button
                      onClick={() => onAdminAction('kick', alert.username, undefined, `كتابة كلمة محظورة: ${alert.matchedWords.join(', ')}`)}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-rose-100 text-rose-800 border border-slate-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <UserX className="w-3 h-3" />
                      <span>طرد</span>
                    </button>
                    <button
                      onClick={() => onAdminAction('mute', alert.username)}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-rose-100 text-rose-800 border border-slate-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <VolumeX className="w-3 h-3" />
                      <span>إسكات</span>
                    </button>
                    <button
                      onClick={() => onAdminAction('jailUser', alert.username, undefined, `مخالفة الفلتر: ${alert.matchedWords.join(', ')}`)}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-amber-100 text-amber-900 border border-slate-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>🚔 سجن</span>
                    </button>
                    <button
                      onClick={() => onAdminAction('ban', alert.username, undefined, `مخالفة الفلتر: ${alert.matchedWords.join(', ')}`)}
                      className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Shield className="w-3 h-3" />
                      <span>باند</span>
                    </button>
                    <button
                      onClick={() => {
                        if (onRevealNicks) {
                          onRevealNicks(alert.username);
                        } else {
                          onAdminAction('revealNicks', alert.username);
                        }
                      }}
                      className="px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Search className="w-3 h-3 text-indigo-700" />
                      <span>🔍 كشف نكات</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-1">
            <div className="font-bold text-black flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Filter className="w-4 h-4 text-amber-700" />
                <span>فلتر الكلمات والعبارات المحظورة ({monitoredWordsList.length})</span>
              </span>
              <span className="text-[10px] bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded font-black">
                مراقبة حية
              </span>
            </div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              الكلمات المدرجة هنا يتم حجبها وتسجيلها فوراً مع اسم العضو والرسالة الكاملة في سجل تنبيهات الفلتر.
            </p>
          </div>

          <div className="flex gap-1.5">
            <input
              type="text"
              placeholder="اكتب الكلمة أو العبارة المحظورة الجديدة..."
              value={newWordInput}
              onChange={(e) => setNewWordInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newWordInput.trim()) {
                  onAddMonitoredWord(newWordInput.trim());
                  setNewWordInput('');
                }
              }}
              className="flex-1 p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 text-black outline-none"
            />
            <button
              onClick={() => {
                if (newWordInput.trim()) {
                  onAddMonitoredWord(newWordInput.trim());
                  setNewWordInput('');
                }
              }}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>إضافة للفلتر</span>
            </button>
          </div>

          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-black text-xs">قائمة الكلمات النشطة بالفلتر:</span>
              <span className="text-[10px] text-slate-600">انقر على ✕ لحذف أي كلمة</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {monitoredWordsList.map((word) => (
                <span
                  key={word}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-900 border border-rose-300 font-mono text-[11px]"
                >
                  <span>{word}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveMonitoredWord(word)}
                    className="text-rose-700 hover:text-black cursor-pointer"
                    title={`حذف [${word}] من الفلتر`}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
