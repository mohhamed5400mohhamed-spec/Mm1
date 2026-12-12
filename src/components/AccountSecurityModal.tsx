import React, { useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, Smartphone, LogOut, KeyRound, HelpCircle, Check } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { getApiBaseUrl } from '../utils/apiBase';
import { useEscapeKey } from '../utils/useEscapeKey';

interface ActiveSessionInfo {
  sessionId: string;
  device: string;
  room: string;
  lastActive: number;
  isCurrent: boolean;
}

export const AccountSecurityModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  socket: Socket | null;
  username: string;
}> = ({ isOpen, onClose, socket, username }) => {
  useEscapeKey(isOpen, onClose);
  if (!isOpen) return null;
  return <AccountSecurityModalBody key={username} onClose={onClose} socket={socket} username={username} />;
};

const AccountSecurityModalBody: React.FC<{
  onClose: () => void;
  socket: Socket | null;
  username: string;
}> = ({ onClose, socket, username }) => {
  const [tab, setTab] = useState<'sessions' | 'recovery'>('sessions');
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [resolvedAtOpen, setResolvedAtOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const revokeRefreshTimerRef = useRef<number | null>(null);
  const loadingSessions = !resolvedAtOpen;

  useEffect(() => {
    if (!socket) return;
    let settled = false;
    const onSessions = (list: ActiveSessionInfo[]) => {
      settled = true;
      setResolvedAtOpen(true);
      setSessions(Array.isArray(list) ? list : []);
    };
    socket.on('myActiveSessionsList', onSessions);
    socket.emit('getMyActiveSessions');
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) setResolvedAtOpen(true);
    }, 4000);
    return () => {
      socket.off('myActiveSessionsList', onSessions);
      window.clearTimeout(fallbackTimer);
      if (revokeRefreshTimerRef.current !== null) {
        window.clearTimeout(revokeRefreshTimerRef.current);
        revokeRefreshTimerRef.current = null;
      }
    };
  }, [socket]);

  const handleSaveRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    setErrorMsg('');
    if (question.trim().length < 5 || answer.trim().length < 2) {
      setErrorMsg('أدخل سؤال أمان واضح وإجابة لا تقل عن حرفين.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/security-question`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        credentials: 'include',
        body: JSON.stringify({ question: question.trim(), answer: answer.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'تعذر حفظ سؤال الأمان.');
      } else {
        setStatusMsg('تم حفظ سؤال الأمان بنجاح للاستعادة الذاتية لكلمة المرور ✅');
        setAnswer('');
      }
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9985] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3" dir="rtl">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-500" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">أمان الحساب والجلسات</h3>
              <p className="text-[11px] text-slate-500">@{username}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-2 px-4 py-2 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold ${
              tab === 'sessions' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>الأجهزة النشطة ({sessions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('recovery')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold ${
              tab === 'recovery' ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>سؤال الاستعادة</span>
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs max-h-[65vh] overflow-y-auto">
          {tab === 'sessions' ? (
            <>
              <div className="space-y-2">
                {loadingSessions && sessions.length === 0 ? (
                  <div className="space-y-2 py-2">
                    {[0, 1].map((sk) => (
                      <div
                        key={sk}
                        className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 animate-pulse"
                      />
                    ))}
                  </div>
                ) : sessions.length === 0 ? (
                  <p className="text-center py-6 text-slate-500">لا توجد جلسات أخرى نشطة حالياً.</p>
                ) : (
                  sessions.map((s) => (
                    <div
                      key={s.sessionId}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">{s.device}</p>
                        <p className="text-[11px] text-slate-500">
                          الغرفة: {s.room} • آخر نشاط: {new Date(s.lastActive).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                      {s.isCurrent && (
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-[10px] font-bold shrink-0">
                          هذا الجهاز
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!socket?.connected) {
                    setErrorMsg('الاتصال بالخادم غير متاح حالياً لتحديث الجلسات.');
                    return;
                  }
                  socket.emit('revokeMyOtherSessions');
                  if (revokeRefreshTimerRef.current !== null) {
                    window.clearTimeout(revokeRefreshTimerRef.current);
                  }
                  revokeRefreshTimerRef.current = window.setTimeout(() => {
                    revokeRefreshTimerRef.current = null;
                    if (socket.connected) socket.emit('getMyActiveSessions');
                  }, 600);
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج من جميع الأجهزة الأخرى</span>
              </button>
            </>
          ) : (
            <form onSubmit={handleSaveRecovery} className="space-y-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                عيّن سؤال أمان سري يمكنك عبره استعادة كلمة المرور فوراً دون انتظار الإدارة.
              </p>
              <div>
                <label className="block font-bold mb-1 text-slate-700 dark:text-slate-200">سؤال الأمان</label>
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="مثال: ما اسم أول مدينة زرتها؟"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-bold mb-1 text-slate-700 dark:text-slate-200">الإجابة السرية</label>
                <input
                  type="text"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="أدخل الإجابة السرية..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                />
              </div>
              {errorMsg && <p className="text-rose-500 font-bold">{errorMsg}</p>}
              {statusMsg && <p className="text-emerald-500 font-bold">{statusMsg}</p>}
              <button
                type="submit"
                disabled={saving}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
              >
                <Check className="w-4 h-4" />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ سؤال الاستعادة'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export const ForgotPasswordRecoveryModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  initialUsername?: string;
}> = ({ isOpen, onClose, initialUsername = '' }) => {
  useEscapeKey(isOpen, onClose);
  if (!isOpen) return null;
  return <ForgotPasswordRecoveryForm key={initialUsername} onClose={onClose} initialUsername={initialUsername} />;
};

const ForgotPasswordRecoveryForm: React.FC<{
  onClose: () => void;
  initialUsername: string;
}> = ({ onClose, initialUsername }) => {
  const [username, setUsername] = useState(initialUsername);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const lookupQuestion = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (!username.trim()) {
      setQuestion('');
      setErrorMsg('أدخل اسم المستخدم أولاً.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/security-question?username=${encodeURIComponent(username.trim())}`);
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.question) {
        setQuestion('');
        setErrorMsg(data?.error || 'لا يوجد سؤال أمان مهيأ لهذا الحساب.');
      } else {
        setQuestion(data.question);
      }
    } catch {
      setQuestion('');
      setErrorMsg('تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    if (!answer.trim()) {
      setErrorMsg('يرجى إدخال الإجابة السرية.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setErrorMsg('يجب أن تتكون كلمة المرور الجديدة من 6 أحرف على الأقل.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/recover-password`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({
          username: username.trim(),
          answer: answer.trim(),
          newPassword: newPassword.trim()
        })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'فشلت استعادة كلمة المرور.');
      } else {
        setSuccessMsg(data.message || 'تم تحديث كلمة المرور بنجاح.');
      }
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[9992] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3" dir="rtl">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">استعادة كلمة المرور</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="اسم العضوية"
            className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          />
          <button
            type="button"
            onClick={lookupQuestion}
            disabled={loading}
            className="px-3 py-2 rounded-xl bg-indigo-600 text-white font-bold"
          >
            جلب السؤال
          </button>
        </div>

        {question && (
          <form onSubmit={handleReset} className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/25 font-bold text-indigo-700 dark:text-indigo-300">
              {question}
            </div>
            <input
              type="text"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="الإجابة السرية"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
            <input
              type="password"
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="كلمة المرور الجديدة (6 أحرف فأكثر)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
            >
              تعيين كلمة المرور الجديدة
            </button>
          </form>
        )}

        {errorMsg && <p className="text-rose-500 font-bold">{errorMsg}</p>}
        {successMsg && <p className="text-emerald-500 font-bold">{successMsg}</p>}
      </div>
    </div>
  );
};
