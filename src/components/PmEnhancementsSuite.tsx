import React, { useMemo, useState } from 'react';
import {
  X,
  Image as ImageIcon,
  Video,
  Mic,
  Lock,
  Shield,
  EyeOff,
  Trash2,
  UserX,
  Check,
  KeyRound
} from 'lucide-react';
import type { PrivateMessage } from '../types/chat';
import { isVideoMediaUrl, optimizeCloudinaryImageUrl } from '../utils/mediaUrl';

import {
  hashPmPin,
  getPmPinStorageKey,
  hasPmPinEnabled,
  getPerChatPmPinKey,
  hasPerChatPmPin,
  verifyPerChatPmPin,
  setPerChatPmPin,
  removePerChatPmPin
} from '../utils/pmPinStorage';
import { useEscapeKey } from '../utils/useEscapeKey';

export {
  getPmPinStorageKey,
  hasPmPinEnabled,
  getPerChatPmPinKey,
  hasPerChatPmPin,
  verifyPerChatPmPin,
  setPerChatPmPin,
  removePerChatPmPin
};

export const PmPinLockGate: React.FC<{
  username: string;
  onUnlocked: () => void;
  onClose?: () => void;
}> = ({ username, onUnlocked, onClose }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4}$/.test(pin)) {
      setError('أدخل رمز PIN من 4 أرقام.');
      return;
    }
    try {
      const saved = localStorage.getItem(getPmPinStorageKey(username));
      const hashed = await hashPmPin(username, pin);
      if (saved && saved === hashed) {
        onUnlocked();
      } else {
        setError('الرمز السري غير صحيح، حاول مجدداً.');
        setPin('');
      }
    } catch {
      setError('تعذر التحقق من الرمز.');
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-6 text-center h-full bg-slate-950/90 backdrop-blur-md text-white rounded-2xl">
      <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center mb-4">
        <Lock className="w-7 h-7 text-indigo-300" />
      </div>
      <h3 className="text-base font-bold mb-1">الدردشة الخاصة مقفلة</h3>
      <p className="text-xs text-slate-300 mb-4 max-w-xs">
        أدخل رمز PIN المكون من 4 أرقام لفتح رسائلك الخاصة بأمان.
      </p>
      <form onSubmit={handleSubmit} className="w-full max-w-[220px] space-y-3">
        <input
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="••••"
          autoFocus
          className="w-full text-center tracking-[0.6em] text-xl font-bold py-2.5 px-3 rounded-xl bg-white/10 border border-white/20 text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
        />
        {error && <p className="text-xs text-rose-400 font-medium">{error}</p>}
        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold transition touch-target-44"
          >
            فتح القفل
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold transition touch-target-44"
            >
              إغلاق
            </button>
          )}
        </div>
      </form>
    </div>
  );
};

export const PmMediaVaultModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  partnerName: string;
  messages: PrivateMessage[];
  onPreviewMedia?: (url: string, type: 'image' | 'video') => void;
}> = ({ isOpen, onClose, partnerName, messages, onPreviewMedia }) => {
  const [tab, setTab] = useState<'all' | 'image' | 'video' | 'audio'>('all');

  const mediaItems = useMemo(() => {
    const out: Array<{
      id: string;
      kind: 'image' | 'video' | 'audio';
      url: string;
      time: string;
      sender: string;
    }> = [];
    for (const m of messages) {
      if (m.isDeletedForEveryone) continue;
      if (m.voiceNote?.audioUrl || (m.mediaUrl && m.mediaType === 'audio')) {
        out.push({
          id: m.id,
          kind: 'audio',
          url: m.voiceNote?.audioUrl || m.mediaUrl || '',
          time: m.time,
          sender: m.fromDisplayName || m.fromUsername
        });
      } else if (m.mediaUrl && m.mediaType !== 'sticker') {
        const inferredKind: 'image' | 'video' =
          m.mediaType === 'video' || isVideoMediaUrl(m.mediaUrl) ? 'video' : 'image';
        out.push({
          id: m.id,
          kind: inferredKind,
          url: m.mediaUrl,
          time: m.time,
          sender: m.fromDisplayName || m.fromUsername
        });
      }
    }
    return out.reverse();
  }, [messages]);

  const filtered = useMemo(() => {
    if (tab === 'all') return mediaItems;
    return mediaItems.filter((item) => item.kind === tab);
  }, [mediaItems, tab]);

  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3" dir="rtl">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">خزينة وسائط المحادثة</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              مع {partnerName} • {mediaItems.length} ملف مشترك
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 touch-target-44"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 px-4 py-2 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs">
          {([
            { id: 'all', label: 'الكل', icon: null },
            { id: 'image', label: 'صور', icon: ImageIcon },
            { id: 'video', label: 'فيديو', icon: Video },
            { id: 'audio', label: 'صوتيات', icon: Mic }
          ] as const).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5" />}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-3 overflow-y-auto flex-1">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              لا توجد وسائط مشتركة في هذا التصنيف حتى الآن.
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {filtered.map((item) =>
                item.kind === 'audio' ? (
                  <div
                    key={item.id}
                    className="col-span-3 flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{item.sender}</p>
                      <p className="text-[10px] text-slate-500">{item.time}</p>
                    </div>
                    <audio controls src={item.url} className="h-8 max-w-[220px]" preload="none" />
                  </div>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onPreviewMedia?.(item.url, item.kind === 'video' ? 'video' : 'image')}
                    className="relative aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 group"
                  >
                    {item.kind === 'image' ? (
                      <img src={optimizeCloudinaryImageUrl(item.url, { maxWidth: 150, quality: 'low' }) || item.url} alt="" loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition" />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-white">
                        <Video className="w-6 h-6 text-indigo-400 mb-1" />
                        <span className="text-[10px]">{item.time}</span>
                      </div>
                    )}
                  </button>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const PmPrivacyAndLockModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  username: string;
  pmPrivacyMode: 'all' | 'friends' | 'none';
  hideTypingAndRead: boolean;
  onSavePreferences: (prefs: { pmPrivacyMode: 'all' | 'friends' | 'none'; hideTypingAndRead: boolean }) => void;
}> = ({ isOpen, onClose, username, pmPrivacyMode, hideTypingAndRead, onSavePreferences }) => {
  useEscapeKey(isOpen, onClose);
  if (!isOpen) return null;
  return (
    <PmPrivacyAndLockModalContent
      key={`${username}:${pmPrivacyMode}:${String(hideTypingAndRead)}`}
      onClose={onClose}
      username={username}
      pmPrivacyMode={pmPrivacyMode}
      hideTypingAndRead={hideTypingAndRead}
      onSavePreferences={onSavePreferences}
    />
  );
};

const PmPrivacyAndLockModalContent: React.FC<{
  onClose: () => void;
  username: string;
  pmPrivacyMode: 'all' | 'friends' | 'none';
  hideTypingAndRead: boolean;
  onSavePreferences: (prefs: { pmPrivacyMode: 'all' | 'friends' | 'none'; hideTypingAndRead: boolean }) => void;
}> = ({ onClose, username, pmPrivacyMode, hideTypingAndRead, onSavePreferences }) => {
  const [privacy, setPrivacy] = useState<'all' | 'friends' | 'none'>(pmPrivacyMode);
  const [hideRead, setHideRead] = useState<boolean>(hideTypingAndRead);
  const [pinEnabled, setPinEnabled] = useState<boolean>(() => hasPmPinEnabled(username));
  const [newPin, setNewPin] = useState('');
  const [notice, setNotice] = useState('');

  const handleSetPin = async () => {
    if (!/^\d{4}$/.test(newPin)) {
      setNotice('الرجاء إدخال 4 أرقام فقط للرمز.');
      return;
    }
    const h = await hashPmPin(username, newPin);
    try {
      localStorage.setItem(getPmPinStorageKey(username), h);
      setPinEnabled(true);
      setNewPin('');
      setNotice('تم تفعيل قفل الدردشة الخاصة برمز PIN على هذا الجهاز 🔒');
    } catch {
      setNotice('تعذر حفظ الرمز في المتصفح.');
    }
  };

  const handleRemovePin = () => {
    try {
      localStorage.removeItem(getPmPinStorageKey(username));
      setPinEnabled(false);
      setNotice('تم إزالة قفل PIN بنجاح.');
    } catch {}
  };

  return (
    <div className="fixed inset-0 z-[9985] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3" dir="rtl">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">خصوصية وأمان الرسائل الخاصة</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div>
            <p className="font-bold text-slate-800 dark:text-slate-100 mb-2">من يمكنه مراسلتي على الخاص؟</p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { val: 'all', label: 'الجميع' },
                { val: 'friends', label: 'الأصدقاء فقط' },
                { val: 'none', label: 'إيقاف الخاص' }
              ] as const).map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setPrivacy(opt.val)}
                  className={`py-2 px-2 rounded-xl font-bold border transition ${
                    privacy === opt.val
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
            <div className="flex items-center gap-2">
              <EyeOff className="w-4 h-4 text-amber-500 shrink-0" />
              <div>
                <p className="font-bold text-slate-800 dark:text-slate-100">إخفاء مؤشر الكتابة وقراءة الرسائل</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">لن يظهر للطرف الآخر "يكتب الآن" أو صحين القراءة.</p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={hideRead}
              onChange={(e) => setHideRead(e.target.checked)}
              className="w-4 h-4 accent-indigo-600"
            />
          </label>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-500" />
                <span className="font-bold text-slate-800 dark:text-slate-100">قفل الخاص برمز PIN (4 أرقام)</span>
              </div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${pinEnabled ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'}`}>
                {pinEnabled ? 'مفعّل' : 'غير مفعّل'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder={pinEnabled ? 'تغيير الرمز (4 أرقام)' : 'أدخل 4 أرقام'}
                className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleSetPin}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
              >
                حفظ PIN
              </button>
              {pinEnabled && (
                <button
                  type="button"
                  onClick={handleRemovePin}
                  className="px-2.5 py-2 rounded-xl bg-rose-600/15 text-rose-600 dark:text-rose-400 font-bold"
                >
                  إلغاء
                </button>
              )}
            </div>
            {notice && <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">{notice}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => {
                onSavePreferences({ pmPrivacyMode: privacy, hideTypingAndRead: hideRead });
                onClose();
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
            >
              <Check className="w-3.5 h-3.5" />
              <span>حفظ الإعدادات</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PmDeleteChoiceModal: React.FC<{
  isOpen: boolean;
  canDeleteForEveryone: boolean;
  onClose: () => void;
  onDeleteForSelf: () => void;
  onDeleteForEveryone: () => void;
}> = ({ isOpen, canDeleteForEveryone, onClose, onDeleteForSelf, onDeleteForEveryone }) => {
  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9988] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">حذف الرسالة الخاصة</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          اختر طريقة حذف الرسالة:
        </p>
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              onDeleteForSelf();
              onClose();
            }}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold transition touch-target-44"
          >
            <UserX className="w-4 h-4 text-amber-500" />
            <span>حذف من عندي فقط</span>
          </button>
          {canDeleteForEveryone && (
            <button
              type="button"
              onClick={() => {
                onDeleteForEveryone();
                onClose();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition touch-target-44"
            >
              <Trash2 className="w-4 h-4" />
              <span>حذف للجميع (عند الطرفين)</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400"
          >
            تراجع
          </button>
        </div>
      </div>
    </div>
  );
};

export const PerChatPmPinModal: React.FC<{
  isOpen: boolean;
  mode: 'set' | 'unlock' | 'manage';
  myUsername: string;
  partnerUsername: string;
  partnerDisplayName?: string;
  onUnlocked: () => void;
  onPinChanged: () => void;
  onClose: () => void;
}> = ({
  isOpen,
  mode,
  myUsername,
  partnerUsername,
  partnerDisplayName,
  onUnlocked,
  onPinChanged,
  onClose
}) => {
  useEscapeKey(Boolean(isOpen && partnerUsername), onClose);
  if (!isOpen || !partnerUsername) return null;
  return (
    <PmPinDialogContent
      key={`${mode}:${partnerUsername}`}
      mode={mode}
      myUsername={myUsername}
      partnerUsername={partnerUsername}
      partnerDisplayName={partnerDisplayName}
      onUnlocked={onUnlocked}
      onPinChanged={onPinChanged}
      onClose={onClose}
    />
  );
};

const PmPinDialogContent: React.FC<{
  mode: 'unlock' | 'set' | 'manage';
  myUsername: string;
  partnerUsername: string;
  partnerDisplayName?: string;
  onUnlocked: () => void;
  onPinChanged: () => void;
  onClose: () => void;
}> = ({
  mode,
  myUsername,
  partnerUsername,
  partnerDisplayName,
  onUnlocked,
  onPinChanged,
  onClose
}) => {
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState('');
  const [verifiedForManage, setVerifiedForManage] = useState(mode === 'set');

  const displayLabel = partnerDisplayName || partnerUsername;

  const handleUnlockOrVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4}$/.test(pin)) {
      setError('أدخل رمز PIN من 4 أرقام.');
      return;
    }
    const ok = await verifyPerChatPmPin(myUsername, partnerUsername, pin);
    if (!ok) {
      setError('الرمز السري غير صحيح لهذه المحادثة.');
      setPin('');
      return;
    }
    if (mode === 'unlock') {
      onUnlocked();
      onClose();
    } else {
      setVerifiedForManage(true);
      setPin('');
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!/^\d{4}$/.test(newPin)) {
      setError('الرجاء إدخال 4 أرقام فقط للرمز.');
      return;
    }
    try {
      await setPerChatPmPin(myUsername, partnerUsername, newPin);
      onPinChanged();
      onClose();
    } catch {
      setError('تعذر حفظ الرمز في المتصفح.');
    }
  };

  const handleRemovePin = () => {
    removePerChatPmPin(myUsername, partnerUsername);
    onPinChanged();
    onUnlocked();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[9992] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {mode === 'unlock'
                ? 'فتح محادثة مقفلة'
                : mode === 'set'
                ? 'قفل المحادثة برمز سري'
                : 'إدارة قفل المحادثة'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 touch-target-44"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            المحادثة مع: <span className="font-bold text-slate-900 dark:text-white">{displayLabel}</span>
          </p>

          {!verifiedForManage ? (
            <form onSubmit={handleUnlockOrVerify} className="space-y-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {mode === 'unlock'
                  ? 'أدخل رمز PIN المكون من 4 أرقام لفتح هذه المحادثة.'
                  : 'أدخل الرمز الحالي للمحادثة لتغييره أو إزالة القفل.'}
              </p>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                autoFocus
                className="w-full text-center tracking-[0.6em] text-lg font-bold py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {error && <p className="text-rose-500 font-semibold">{error}</p>}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition touch-target-44 cursor-pointer"
                >
                  {mode === 'unlock' ? 'فتح المحادثة' : 'تحقق'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold touch-target-44 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSavePin} className="space-y-3">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                أدخل رمز PIN مكوناً من 4 أرقام لقفل هذه المحادثة بشكل مستقل على هذا الجهاز.
              </p>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="4 أرقام جديدة"
                autoFocus
                className="w-full text-center tracking-[0.5em] text-lg font-bold py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {error && <p className="text-rose-500 font-semibold">{error}</p>}
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition touch-target-44 cursor-pointer"
                >
                  حفظ القفل
                </button>
                {mode === 'manage' && (
                  <button
                    type="button"
                    onClick={handleRemovePin}
                    className="px-3 py-2.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-rose-600 dark:text-rose-400 font-bold touch-target-44 cursor-pointer"
                  >
                    إزالة القفل
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
