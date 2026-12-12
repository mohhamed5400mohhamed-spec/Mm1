import React from 'react';
import {
  Bell,
  BellRing,
  Check,
  Download,
  Image as ImageIcon,
  Key,
  LogOut,
  Maximize2,
  Megaphone,
  Mic,
  Minimize2,
  Music,
  Play,
  Search,
  Shield,
  Sparkles,
  User as UserIcon,
  UserX,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap
} from 'lucide-react';
import type { User } from '../types/chat';
import type { AudioMeshManager, SharedMusicState, SmartIsolationStatus } from '../utils/audioMesh';
import {
  sounds,
  MESSAGE_SOUND_OPTIONS,
  JOIN_SOUND_OPTIONS,
  PRIVATE_SOUND_OPTIONS,
  MENTION_SOUND_OPTIONS,
  ALERT_SOUND_OPTIONS,
  type MessageSoundId,
  type JoinSoundId,
  type PrivateSoundId,
  type MentionSoundId,
  type AlertSoundId
} from '../utils/soundEffects';
import {
  requestNotificationPermission,
  sendTestNotification
} from '../utils/browserNotifications';
import { subscribeToWebPush } from '../utils/pwaPushClient';
import { getCountryNameFromFlag } from '../utils/countryDetect';
import { getCloudinaryFullImageUrl, normalizePlayableVideoUrl } from '../utils/mediaUrl';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { ResilientMediaImage } from './ResilientMediaImage';
import { DEFAULT_AVATAR_SVG } from '../utils/avatarConstants';
import { useEscapeKey } from '../utils/useEscapeKey';

const falconIcon = DEFAULT_AVATAR_SVG;

export interface RevealedNicksInfo {
  targetUsername: string;
  originalUsername?: string;
  displayName?: string;
  avatarUrl?: string;
  flagNumber?: number;
  isRegisteredMember?: boolean;
  firstRegisteredAccount?: {
    username: string;
    originalUsername: string;
    displayName: string;
    role: string;
    isGuest: boolean;
    flag?: string;
    flagNumber?: number;
  };
  accountDetails?: Array<{
    username: string;
    originalUsername: string;
    displayName: string;
    role: string;
    isGuest: boolean;
    isRegistered: boolean;
    isTarget: boolean;
    isFirstRegistered: boolean;
    flag?: string;
    flagNumber?: number;
    reason?: string;
    isOnline?: boolean;
  }>;
  ip: string;
  ipHistory?: string[];
  device?: string;
  deviceFingerprint?: string;
  country?: string;
  accountsCount: number;
  accounts: string[];
  accountMatchReasons?: Record<string, string>;
  role: string;
  room: string;
  flag: string;
  isOnline: boolean;
  lastSeen?: string;
  isIncognito?: boolean;
}

export interface ActiveMediaViewerState {
  url: string;
  type: 'image' | 'video';
  title?: string;
  initialTime?: number;
  postId?: string;
}

export const SoundAlertsModal: React.FC<{
  onClose: () => void;
  soundsMuted: boolean;
  setSoundsMuted: (v: boolean) => void;
  testingSequence: boolean;
  handlePlayToneSequence: () => void;
  activePlayingSound: 'msg' | 'join' | 'private' | 'mention' | 'alert' | null;
  setActivePlayingSound: (v: 'msg' | 'join' | 'private' | 'mention' | 'alert' | null) => void;
  selectedAlertSound: AlertSoundId;
  setSelectedAlertSound: (v: AlertSoundId) => void;
  selectedPrivateSound: PrivateSoundId;
  setSelectedPrivateSound: (v: PrivateSoundId) => void;
  selectedMentionSound: MentionSoundId;
  setSelectedMentionSound: (v: MentionSoundId) => void;
  selectedMsgSound: MessageSoundId;
  setSelectedMsgSound: (v: MessageSoundId) => void;
  selectedJoinSound: JoinSoundId;
  setSelectedJoinSound: (v: JoinSoundId) => void;
  notificationPermission: NotificationPermission | 'unsupported';
  setNotificationPermission: (v: NotificationPermission | 'unsupported') => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  onClose,
  soundsMuted,
  setSoundsMuted,
  testingSequence,
  handlePlayToneSequence,
  activePlayingSound,
  setActivePlayingSound,
  selectedAlertSound,
  setSelectedAlertSound,
  selectedPrivateSound,
  setSelectedPrivateSound,
  selectedMentionSound,
  setSelectedMentionSound,
  selectedMsgSound,
  setSelectedMsgSound,
  selectedJoinSound,
  setSelectedJoinSound,
  notificationPermission,
  setNotificationPermission,
  showToast
}) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/75 flex items-center justify-center p-3 backdrop-blur-xs text-right animate-in fade-in duration-200"
  >
    <div className="w-full max-w-md max-h-[92vh] bg-white rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden text-slate-900 flex flex-col">
      <div className="bg-[#241a12] text-amber-200 p-3.5 flex items-center justify-between border-b border-[#3e2c1c] flex-shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-400">
            <Volume2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-black text-sm text-amber-200 leading-tight">مركز التنبيهات الصوتية المخصصة</h3>
            <p className="text-[10px] text-amber-300/80">نغمات فريدة تختلف تلقائياً باختلاف نوع كل حدث</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 bg-red-600/90 hover:bg-red-700 text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3.5 space-y-3.5 overflow-y-auto flex-1 text-xs">
        <div className="p-3 bg-gradient-to-r from-amber-50 to-orange-50 rounded-xl border border-amber-200 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="font-black text-xs text-amber-950 flex items-center gap-1.5">
              <span>🔔 حالة الصوت العامة:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                const next = !soundsMuted;
                setSoundsMuted(next);
                sounds.setMuted(next);
                showToast(next ? 'تم كتم جميع التنبيهات 🔇' : 'تم تفعيل جميع الأصوات 🔔', 'info');
              }}
              className={`px-3 py-1 rounded-full font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                soundsMuted ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              {soundsMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{soundsMuted ? 'كتم الأصوات' : 'الأصوات مفعّلة'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={testingSequence}
            onClick={handlePlayToneSequence}
            className="w-full py-2 bg-gradient-to-l from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 disabled:opacity-60 text-white font-black text-xs rounded-xl shadow flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99]"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>
              {testingSequence
                ? 'جارٍ الاستماع المتتابع (عام 📢 ➔ خاص 💬 ➔ منشن 🔔)...'
                : '🎵 اختبار النغمات الثلاث بالتتابع للمقارنة'}
            </span>
          </button>
        </div>

        <div
          className={`p-3 rounded-xl border-2 transition-all ${
            activePlayingSound === 'alert'
              ? 'border-amber-500 bg-amber-100/60 ring-2 ring-amber-400 shadow-md'
              : 'border-amber-200 bg-amber-50/50'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-amber-500 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                📢
              </span>
              <div>
                <div className="font-black text-xs text-amber-950">1. إشعار وتنبيه عام (General Alert)</div>
                <div className="text-[10px] text-amber-800/80">للإعلانات الرسمية والتعميمات الإدارية بالغرفة</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActivePlayingSound('alert');
                sounds.previewAlertSound(selectedAlertSound);
                setTimeout(() => setActivePlayingSound(null), 600);
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>تجربة</span>
            </button>
          </div>
          <select
            value={selectedAlertSound}
            onChange={(e) => {
              const id = e.target.value as AlertSoundId;
              setSelectedAlertSound(id);
              sounds.setAlertSound(id);
              sounds.previewAlertSound(id);
              showToast('تم ضبط نغمة الإشعار العام بنجاح 📢', 'success');
            }}
            className="w-full p-2 border border-amber-300 rounded-lg text-xs bg-white text-slate-800 font-semibold outline-none focus:border-amber-600"
          >
            {ALERT_SOUND_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.icon} {opt.label} — {opt.desc}
              </option>
            ))}
          </select>
        </div>

        <div
          className={`p-3 rounded-xl border-2 transition-all ${
            activePlayingSound === 'private'
              ? 'border-indigo-500 bg-indigo-100/60 ring-2 ring-indigo-400 shadow-md'
              : 'border-indigo-200 bg-indigo-50/50'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-indigo-600 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                💬
              </span>
              <div>
                <div className="font-black text-xs text-indigo-950">2. رسالة خاصة (Private Message)</div>
                <div className="text-[10px] text-indigo-800/80">تصدر فور ورود رسالة بمحادثة خاصة وسرية</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActivePlayingSound('private');
                sounds.previewPrivateSound(selectedPrivateSound);
                setTimeout(() => setActivePlayingSound(null), 600);
              }}
              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>تجربة</span>
            </button>
          </div>
          <select
            value={selectedPrivateSound}
            onChange={(e) => {
              const id = e.target.value as PrivateSoundId;
              setSelectedPrivateSound(id);
              sounds.setPrivateSound(id);
              sounds.previewPrivateSound(id);
              showToast('تم ضبط نغمة الرسائل الخاصة بنجاح 💬', 'success');
            }}
            className="w-full p-2 border border-indigo-300 rounded-lg text-xs bg-white text-slate-800 font-semibold outline-none focus:border-indigo-600"
          >
            {PRIVATE_SOUND_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.icon} {opt.label} — {opt.desc}
              </option>
            ))}
          </select>
        </div>

        <div
          className={`p-3 rounded-xl border-2 transition-all ${
            activePlayingSound === 'mention'
              ? 'border-rose-500 bg-rose-100/60 ring-2 ring-rose-400 shadow-md'
              : 'border-rose-200 bg-rose-50/50'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-rose-600 text-white font-bold flex items-center justify-center text-xs shadow-xs">
                🔔
              </span>
              <div>
                <div className="font-black text-xs text-rose-950">3. إشارة @ بالاسم (Mention @)</div>
                <div className="text-[10px] text-rose-800/80">عندما يقوم شخص بمناداتك وكتابة @اسمك بالدردشة</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setActivePlayingSound('mention');
                sounds.previewMentionSound(selectedMentionSound);
                setTimeout(() => setActivePlayingSound(null), 600);
              }}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>تجربة</span>
            </button>
          </div>
          <select
            value={selectedMentionSound}
            onChange={(e) => {
              const id = e.target.value as MentionSoundId;
              setSelectedMentionSound(id);
              sounds.setMentionSound(id);
              sounds.previewMentionSound(id);
              showToast('تم ضبط نغمة الإشارة والمنشن بنجاح 🔔', 'success');
            }}
            className="w-full p-2 border border-rose-300 rounded-lg text-xs bg-white text-slate-800 font-semibold outline-none focus:border-rose-600"
          >
            {MENTION_SOUND_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.icon} {opt.label} — {opt.desc}
              </option>
            ))}
          </select>
        </div>

        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
          <div className="text-xs font-bold text-slate-800 border-b pb-1">نغمات عامة إضافية للغرفة:</div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div>
              <div className="flex items-center justify-between mb-1 font-semibold text-slate-700">
                <span>رسائل الغرفة:</span>
                <button
                  type="button"
                  onClick={() => sounds.previewMessageSound(selectedMsgSound)}
                  className="text-indigo-600 hover:underline cursor-pointer"
                >
                  تجربة
                </button>
              </div>
              <select
                value={selectedMsgSound}
                onChange={(e) => {
                  const id = e.target.value as MessageSoundId;
                  setSelectedMsgSound(id);
                  sounds.setMessageSound(id);
                  sounds.previewMessageSound(id);
                }}
                className="w-full p-1.5 border border-slate-300 rounded-md text-xs bg-white text-slate-800"
              >
                {MESSAGE_SOUND_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.icon} {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1 font-semibold text-slate-700">
                <span>دخول الأعضاء:</span>
                <button
                  type="button"
                  onClick={() => sounds.previewJoinSound(selectedJoinSound)}
                  className="text-indigo-600 hover:underline cursor-pointer"
                >
                  تجربة
                </button>
              </div>
              <select
                value={selectedJoinSound}
                onChange={(e) => {
                  const id = e.target.value as JoinSoundId;
                  setSelectedJoinSound(id);
                  sounds.setJoinSound(id);
                  sounds.previewJoinSound(id);
                }}
                className="w-full p-1.5 border border-slate-300 rounded-md text-xs bg-white text-slate-800"
              >
                {JOIN_SOUND_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.icon} {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="p-3 bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-300 rounded-xl space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-black text-xs text-amber-950">
              <BellRing className="w-4 h-4 text-amber-600 animate-pulse" />
              <span>تنبيهات للمتصفح بالخلفية (Web Notifications API)</span>
            </div>
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
              notificationPermission === 'granted'
                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                : notificationPermission === 'denied'
                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                : 'bg-amber-100 text-amber-800 border border-amber-300'
            }`}>
              {notificationPermission === 'granted'
                ? '✓ مفعّلة بنجاح'
                : notificationPermission === 'denied'
                ? '✕ محظورة بالمتصفح'
                : '⏳ بانتظار الإذن'}
            </span>
          </div>
          <p className="text-[10px] text-amber-900 leading-relaxed">
            نظام التنبيهات يعمل حتى لو كان المتصفح مصغراً أو شاشة الهاتف مقفلة، لتنبيهك فوراً بصوت واهتزاز عند وصول <strong>رسالة خاصة جديدة</strong> أو <strong>منشن (@)</strong>.
          </p>
          <div className="flex items-center gap-2 pt-1">
            {notificationPermission !== 'granted' && (
              <button
                type="button"
                onClick={() => {
                  requestNotificationPermission().then((perm) => {
                    setNotificationPermission(perm);
                    if (perm === 'granted') {
                      subscribeToWebPush().catch(() => {});
                      showToast('تم تفعيل إشعارات المتصفح بنجاح! 🔔', 'success');
                      sendTestNotification().catch(() => {});
                    } else if (perm === 'denied') {
                      showToast('تم حظر الإشعارات في إعدادات المتصفح', 'error');
                    }
                  });
                }}
                className="flex-1 py-1.5 px-3 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg shadow-xs flex items-center justify-center gap-1 cursor-pointer transition-all"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>طلب الإذن والتفعيل الآن 🔔</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (notificationPermission !== 'granted') {
                  requestNotificationPermission().then((perm) => {
                    setNotificationPermission(perm);
                    if (perm === 'granted') {
                      subscribeToWebPush().catch(() => {});
                      sendTestNotification().catch(() => {});
                      showToast('تم إرسال إشعار تجريبي للمتصفح 🧪', 'success');
                    } else {
                      showToast('يرجى السماح بالإشعارات في المتصفح أولاً', 'info');
                    }
                  });
                } else {
                  subscribeToWebPush().catch(() => {});
                  sendTestNotification().then((sent) => {
                    if (sent) {
                      showToast('تم إرسال إشعار تجريبي للمتصفح 🧪', 'success');
                    } else {
                      showToast('تعذر إرسال الإشعار، تأكد من إعدادات النظام', 'error');
                    }
                  });
                }
              }}
              className={`py-1.5 px-3 font-bold text-xs rounded-lg border shadow-xs flex items-center justify-center gap-1 cursor-pointer transition-all ${
                notificationPermission === 'granted'
                  ? 'flex-1 bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-400'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>تجربة إشعار فوري 🧪</span>
            </button>
          </div>
        </div>
      </div>

      <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-shrink-0">
        <span className="text-[11px] text-slate-500 font-medium">يتم حفظ خياراتك تلقائياً في المتصفح</span>
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2 bg-[#241a12] hover:bg-black text-amber-300 font-bold rounded-xl text-xs shadow transition-all cursor-pointer flex items-center gap-1.5"
        >
          <Check className="w-3.5 h-3.5" />
          <span>حفظ وإغلاق</span>
        </button>
      </div>
    </div>
  </div>
  );
};

export const BroadcastAlertModal: React.FC<{
  onClose: () => void;
  broadcastAlertText: string;
  setBroadcastAlertText: (v: string) => void;
  handleSendBroadcastAlert: (e: React.FormEvent) => void;
}> = ({ onClose, broadcastAlertText, setBroadcastAlertText, handleSendBroadcastAlert }) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/75 flex items-center justify-center p-4 backdrop-blur-xs text-right animate-in fade-in duration-200"
  >
    <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden text-slate-900">
      <div className="bg-[#241a12] text-amber-200 p-3.5 flex items-center justify-between">
        <div className="flex items-center gap-2 font-bold text-sm">
          <Megaphone className="w-5 h-5 text-amber-400" />
          <span>إرسال إشعار عام للغرفة 📢</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 bg-red-600 hover:bg-red-700 text-white rounded font-bold flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <form onSubmit={handleSendBroadcastAlert} className="p-4 space-y-3 text-xs">
        <div className="text-slate-600 font-medium">
          سيتم بث هذا الإشعار لجميع المتواجدين في الغرفة، وتشغيل نغمة <strong className="text-amber-700">الإشعار العام</strong> على أجهزتهم:
        </div>
        <textarea
          name="chat_broadcast_alert"
          id="chat_broadcast_alert"
          autoComplete="off"
          autoCorrect="on"
          autoCapitalize="sentences"
          spellCheck={true}
          data-form-type="other"
          data-lpignore="true"
          data-1p-ignore="true"
          value={broadcastAlertText}
          onChange={(e) => setBroadcastAlertText(e.target.value)}
          placeholder="اكتب نص الإشعار أو التعميم العام هنا..."
          rows={3}
          required
          className="w-full p-2.5 border border-slate-300 rounded-lg text-xs outline-none focus:border-amber-500 font-medium"
        />
        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            disabled={!broadcastAlertText.trim()}
            className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl shadow transition-all cursor-pointer text-xs flex items-center justify-center gap-1.5"
          >
            <Megaphone className="w-3.5 h-3.5" />
            <span>بث الإشعار للجميع 📢</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
          >
            إلغاء
          </button>
        </div>
      </form>
    </div>
  </div>
  );
};

export const RevealedNicksModal: React.FC<{
  data: RevealedNicksInfo;
  onClose: () => void;
  onRevealTarget: (username: string) => void;
  onAdminAction: (action: 'kick' | 'ban', targetUsername: string, reason?: string) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ data, onClose, onRevealTarget, onAdminAction, showToast }) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/80 flex items-center justify-center p-3 backdrop-blur-xs text-right animate-in fade-in duration-200"
  >
    <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden text-slate-900 flex flex-col max-h-[90vh]">
      <div className="bg-[#241a12] text-amber-200 p-3 flex items-center justify-between border-b border-[#3e2c1c]">
        <div className="flex items-center gap-2">
          <Search className="w-4 h-4 text-amber-400" />
          <span className="font-black text-sm">كشف النكات وتفاصيل العضويات 🔍</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 bg-red-600 hover:bg-red-700 text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-3.5 overflow-y-auto text-xs">
        <div className="p-3 bg-gradient-to-r from-amber-50 to-orange-50 rounded-xl border border-amber-300 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative shrink-0">
                <img
                  src={data.avatarUrl || falconIcon}
                  alt={data.targetUsername}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (img.src !== falconIcon) img.src = falconIcon;
                  }}
                  className="w-11 h-11 rounded-xl object-cover border-2 border-amber-500 shadow-xs"
                />
                {data.isOnline && (
                  <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-black text-sm text-slate-900 flex items-center gap-1.5 flex-wrap">
                  <span className="truncate">{data.displayName || data.targetUsername}</span>
                  <span>{data.flag}</span>
                  {data.flagNumber && (
                    <span className="text-[10px] font-black text-amber-800 bg-amber-200/80 border border-amber-400 px-1.5 py-0.2 rounded font-mono">
                      #{data.flagNumber}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-600">
                  الغرفة: {data.room} • الرتبة: {data.role}
                </div>
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
              data.isOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
            }`}>
              {data.isOnline
                ? '● متصل الآن'
                : `● غير متصل ${data.lastSeen ? `(آخر ظهور: ${data.lastSeen})` : ''}`}
            </span>
          </div>

          {(() => {
            const origName = data.originalUsername || data.targetUsername;
            const loginName = data.targetUsername;
            const dispName = data.displayName || loginName;
            const hasDeco = dispName.trim() !== origName.trim();
            const hasRename = loginName.trim().toLowerCase() !== origName.trim().toLowerCase();
            return (
              <div className="p-2 bg-white/90 rounded-lg border border-amber-300/80 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Key className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="text-[10px] font-bold text-slate-600">الاسم الأصلي للتسجيل أول مرة:</span>
                  </div>
                  <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold ${
                    data.role === 'guest'
                      ? 'bg-slate-100 text-slate-700 border border-slate-300'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  }`}>
                    {data.role === 'guest' ? 'دخول كزائر' : 'عضوية مسجلة'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 bg-slate-900 text-amber-300 px-2.5 py-1.5 rounded-md">
                  <span className="font-black text-xs tracking-wide truncate">{origName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(origName)
                        .then(() => showToast(`تم نسخ الاسم الأصلي للتسجيل: ${origName} 📋`, 'success'))
                        .catch(() => showToast('تعذر النسخ التلقائي للحافظة', 'error'));
                    }}
                    className="px-2 py-0.5 bg-amber-500 hover:bg-amber-600 text-black text-[10px] font-black rounded cursor-pointer transition-colors shrink-0"
                  >
                    نسخ الاسم
                  </button>
                </div>
                {(hasDeco || hasRename) && (
                  <div className="text-[10px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5">
                    {hasDeco && (
                      <span>✨ الزخرفة الحالية: <strong className="text-slate-900">{dispName}</strong></span>
                    )}
                    {hasRename && (
                      <span>🆔 اسم الدخول الحالي: <strong className="text-slate-900">{loginName}</strong></span>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {data.firstRegisteredAccount &&
            data.firstRegisteredAccount.originalUsername.toLowerCase() !==
              (data.originalUsername || data.targetUsername).toLowerCase() && (
              <div className="p-2 bg-emerald-50 rounded-lg border border-emerald-300 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-black text-emerald-900 flex items-center gap-1">
                    <span>🔑 أول عضوية أصلية مسجلة على نفس الجهاز/الـ IP:</span>
                  </div>
                  <div className="text-xs font-black text-emerald-950 truncate mt-0.5">
                    {data.firstRegisteredAccount.originalUsername}
                    {data.firstRegisteredAccount.displayName &&
                      data.firstRegisteredAccount.displayName !== data.firstRegisteredAccount.originalUsername && (
                        <span className="text-[10px] font-normal text-emerald-800 mr-1.5">
                          ({data.firstRegisteredAccount.displayName})
                        </span>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRevealTarget(data.firstRegisteredAccount!.username)}
                  className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black rounded cursor-pointer transition-colors shrink-0"
                >
                  كشفها
                </button>
              </div>
            )}
        </div>

        <div className="p-3 bg-slate-50 rounded-xl border border-slate-300 space-y-2">
          <div className="text-[10px] font-bold text-slate-500 flex items-center justify-between">
            <span>عنوان الآي بي المكتشف (Real IP Address):</span>
            <span className="text-emerald-700 font-mono">حقيقي ومتحقق منه ✔️</span>
          </div>
          <div className="flex items-center justify-between p-2 bg-slate-900 text-amber-300 rounded-lg font-mono text-sm font-bold shadow-inner">
            <span className="tracking-wider">{data.ip || 'غير مسجل'}</span>
            {data.ip && data.ip !== 'غير مسجل' && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(data.ip)
                    .then(() => showToast(`تم نسخ الآي بي: ${data.ip} 📋`, 'success'))
                    .catch(() => showToast('تعذر النسخ التلقائي للحافظة', 'error'));
                }}
                className="px-2 py-0.5 bg-amber-500 hover:bg-amber-600 text-black text-[10px] font-black rounded cursor-pointer transition-colors"
              >
                نسخ الـ IP
              </button>
            )}
          </div>

          {data.ipHistory && data.ipHistory.length > 0 && (
            <div className="pt-1.5 border-t border-slate-200">
              <div className="text-[10px] font-bold text-slate-600 mb-1 flex items-center justify-between">
                <span>سجل الآيبيهات الحقيقية التي دخل بها ({data.ipHistory.length}):</span>
                <span className="text-[9px] text-slate-500 font-normal">شامل أوفلاين وأونلاين</span>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {data.ipHistory.map((histIp, hIdx) => (
                  <div
                    key={hIdx}
                    className="flex items-center gap-1.5 px-2 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono text-slate-800 shadow-2xs"
                  >
                    <span className={histIp === data.ip ? 'font-black text-amber-600' : ''}>
                      {histIp}
                    </span>
                    <button
                      type="button"
                      title="نسخ هذا الـ IP"
                      onClick={() => {
                        navigator.clipboard?.writeText(histIp)
                          .then(() => showToast(`تم نسخ الآي بي: ${histIp} 📋`, 'success'))
                          .catch(() => showToast('تعذر النسخ التلقائي للحافظة', 'error'));
                      }}
                      className="text-[9px] px-1 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded cursor-pointer transition-colors"
                    >
                      نسخ
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-300">
            <div className="text-[10px] font-bold text-slate-500 mb-0.5">اسم الجهاز (Device):</div>
            <div className="font-bold text-xs text-slate-900 truncate" title={data.device}>
              📱 {data.device || 'هاتف ذكي / Mobile'}
            </div>
          </div>
          <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-300">
            <div className="text-[10px] font-bold text-slate-500 mb-0.5">الدولة والعلم:</div>
            <div className="font-bold text-xs text-slate-900 flex items-center gap-1">
              <span>{data.flag || data.country || '🌐'}</span>
              <span className="truncate">
                {getCountryNameFromFlag(data.flag) ||
                  (data.country && data.country !== data.flag ? data.country : '') ||
                  'غير محدد'}
              </span>
            </div>
          </div>
        </div>

        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-300 flex items-center justify-between">
          <span className="text-[10px] font-bold text-slate-600">نوع جلسة التصفح:</span>
          {data.isIncognito ? (
            <span className="px-2 py-0.5 rounded-full bg-purple-100 border border-purple-300 text-purple-900 font-black text-[11px] flex items-center gap-1 shadow-xs">
              <span>🕵️</span>
              <span>وضع التصفح المتخفي (Incognito Mode)</span>
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px] flex items-center gap-1">
              <span>🌐</span>
              <span>تصفح عادي / قياسي</span>
            </span>
          )}
        </div>

        <div className="p-3 bg-gradient-to-r from-amber-50 to-orange-50 rounded-xl border border-amber-300 space-y-1.5">
          <div className="text-[10px] font-bold text-amber-900 flex items-center justify-between">
            <span className="flex items-center gap-1 font-black">
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>بصمة الهاتف والجهاز (Hardware Fingerprint):</span>
            </span>
            <span className="text-[9px] bg-amber-200 text-amber-900 px-1.5 py-0.5 rounded font-mono font-bold">بصمة ثابتة</span>
          </div>
          <div className="flex items-center justify-between p-2 bg-slate-900 text-emerald-400 rounded-lg font-mono text-xs font-bold shadow-inner">
            <span className="tracking-widest truncate">{data.deviceFingerprint || 'FP-DEV-STANDARD'}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(data.deviceFingerprint || '')
                  .then(() => showToast(`تم نسخ بصمة الهاتف: ${data.deviceFingerprint} 📋`, 'success'))
                  .catch(() => showToast('تعذر النسخ التلقائي للحافظة', 'error'));
              }}
              className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black rounded cursor-pointer transition-colors mr-2 shrink-0"
            >
              نسخ البصمة
            </button>
          </div>
          <p className="text-[10px] text-amber-800">
            معرف دقيق وثابت يستخرج من خصائص معالج هاتف العضو ودقة الشاشة واللمس، ويكشف العضو حتى لو بدل اسمه أو متصفحه.
          </p>
        </div>

        <div className="p-3 bg-indigo-50/70 rounded-xl border border-indigo-200 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-black text-xs text-indigo-950">
              العضويات المرتبطة بهذا الحساب (نفس الهاتف / الـ IP):
            </span>
            <span className="px-2.5 py-0.5 bg-indigo-600 text-white font-black rounded-full text-xs shadow-xs">
              {data.accountsCount} {data.accountsCount === 1 ? 'عضوية' : 'عضويات'}
            </span>
          </div>
          <p className="text-[10px] text-indigo-800/80">
            جميع الأسماء والنكات التي دخل بها هذا الجهاز وسجلت عبر نفس الهاتف (بصمة المعالج وكرت الشاشة) أو نفس الـ IP:
          </p>

          <div className="flex flex-wrap gap-1.5 pt-1">
            {((data.accountDetails && data.accountDetails.length > 0)
              ? data.accountDetails
              : data.accounts.map((nick) => ({
                  username: nick,
                  originalUsername: nick,
                  displayName: nick,
                  role: 'member',
                  isGuest: false,
                  isRegistered: true,
                  isTarget: nick.toLowerCase() === data.targetUsername.toLowerCase(),
                  isFirstRegistered: false,
                  flag: undefined,
                  flagNumber: undefined,
                  reason: data.accountMatchReasons?.[nick],
                  isOnline: false
                }))
            ).map((acc, idx) => {
              const hasDifferentOrig = acc.originalUsername && acc.originalUsername.trim().toLowerCase() !== acc.displayName.trim().toLowerCase();
              return (
                <div
                  key={idx}
                  title={acc.reason || undefined}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex flex-col gap-0.5 border shadow-2xs transition-all ${
                    acc.isTarget
                      ? 'bg-amber-400 text-black border-amber-500 ring-2 ring-amber-300 font-black'
                      : acc.isFirstRegistered
                      ? 'bg-emerald-50 text-emerald-950 border-emerald-400 ring-1 ring-emerald-300'
                      : 'bg-white text-slate-800 border-slate-300 hover:border-indigo-400'
                  }`}
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span>👤 {acc.originalUsername || acc.username}</span>
                    {acc.flag && (
                      <span className="text-[11px]">
                        {acc.flag}
                        {acc.flagNumber ? <span className="font-mono text-[9px] mr-0.5">#{acc.flagNumber}</span> : null}
                      </span>
                    )}
                    {acc.isTarget && (
                      <span className="text-[9px] bg-black text-amber-300 px-1 rounded font-normal">الحالي</span>
                    )}
                    {acc.isFirstRegistered && (
                      <span className="text-[9px] bg-emerald-700 text-white px-1.5 py-0.2 rounded font-bold">
                        🔑 أول عضوية مسجلة
                      </span>
                    )}
                    <span className={`text-[9px] px-1 rounded font-medium border ${
                      acc.isGuest
                        ? 'bg-slate-100 text-slate-600 border-slate-300'
                        : 'bg-sky-50 text-sky-800 border-sky-200'
                    }`}>
                      {acc.isGuest ? 'زائر' : 'عضوية'}
                    </span>
                    {!acc.isTarget && acc.reason && (
                      <span className="text-[9px] bg-indigo-100 text-indigo-800 px-1 rounded font-medium border border-indigo-200">
                        📱 نفس الهاتف
                      </span>
                    )}
                  </div>
                  {hasDifferentOrig && (
                    <div className="text-[10px] font-medium opacity-85">
                      ✨ المزخرف: {acc.displayName}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200">
          <button
            type="button"
            onClick={() => {
              onAdminAction('kick', data.targetUsername, 'طرد إداري بعد كشف النكات');
              onClose();
            }}
            className="py-2 bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors"
          >
            <UserX className="w-3.5 h-3.5" />
            <span>طرد العضو</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onAdminAction('ban', data.targetUsername, `حظر شامل للآي بي: ${data.ip}`);
              onClose();
            }}
            className="py-2 bg-red-600 hover:bg-red-700 text-white font-black rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-xs"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>حظر الآي بي (باند)</span>
          </button>
        </div>
      </div>
    </div>
  </div>
  );
};

export const MicActionModal: React.FC<{
  micActionSlot: { slotNumber: number; slotUser: User | null };
  currentUser: User;
  audioManager: AudioMeshManager | null;
  smartIsolationStatus: SmartIsolationStatus;
  sharedMusicState: SharedMusicState;
  canPullMic: boolean;
  canMuteVoice: boolean;
  onClose: () => void;
  onDropMic: () => void;
  onAdminAction: (action: 'pullMic' | 'muteVoice' | 'unmuteVoice', targetUsername: string) => void;
  onToggleMicMuteUnified: () => void;
  onToggleSmartEchoIsolation: () => void;
  onOpenMusicPicker: () => void;
  onOpenUserProfile: (u: User) => void;
}> = ({
  micActionSlot,
  currentUser,
  audioManager,
  smartIsolationStatus,
  sharedMusicState,
  canPullMic,
  canMuteVoice,
  onClose,
  onDropMic,
  onAdminAction,
  onToggleMicMuteUnified,
  onToggleSmartEchoIsolation,
  onOpenMusicPicker,
  onOpenUserProfile
}) => {
  const isSelf =
    micActionSlot.slotUser?.id === currentUser.id ||
    micActionSlot.slotUser?.username?.toLowerCase() === currentUser.username.toLowerCase();

  useEscapeKey(true, onClose);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9985] bg-black/80 flex items-center justify-center p-3 backdrop-blur-xs text-right animate-in fade-in duration-150"
    >
      <div className="w-full max-w-xs bg-white rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden text-slate-900 flex flex-col">
        <div className="bg-[#241a12] text-amber-200 p-3 flex items-center justify-between border-b border-[#3e2c1c]">
          <div className="flex items-center gap-1.5 font-bold text-xs">
            <Mic className="w-4 h-4 text-amber-400" />
            <span>إدارة المايك رقم ({micActionSlot.slotNumber})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 bg-red-600 hover:bg-red-700 text-white rounded flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-3.5 space-y-3 text-xs">
          {micActionSlot.slotUser && (
            <div className="flex items-center gap-2.5 p-2 bg-slate-50 border rounded-xl">
              <img
                src={micActionSlot.slotUser.avatarUrl || falconIcon}
                alt={micActionSlot.slotUser.username}
                className="w-10 h-10 rounded-full object-cover border-2 border-amber-500"
              />
              <div>
                <div className="font-bold text-xs text-slate-900 flex items-center gap-1">
                  <span>{micActionSlot.slotUser.username}</span>
                  <span>{micActionSlot.slotUser.flag}</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  {isSelf ? 'أنت على هذا المايك' : 'عضو متصل بالمايك'}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            {isSelf ? (
              <button
                type="button"
                onClick={() => {
                  onDropMic();
                  onClose();
                }}
                className="w-full py-2.5 px-3 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all"
              >
                <LogOut className="w-4 h-4" />
                <span>إفلات المايك (النزول الآن) 👋</span>
              </button>
            ) : canPullMic ? (
              <button
                type="button"
                onClick={() => {
                  if (micActionSlot.slotUser) {
                    onAdminAction('pullMic', micActionSlot.slotUser.username);
                  }
                  onClose();
                }}
                className="w-full py-2.5 px-3 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all"
              >
                <VolumeX className="w-4 h-4" />
                <span>سحب المايك من العضو 🚨</span>
              </button>
            ) : null}

            {isSelf ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onToggleMicMuteUnified();
                    onClose();
                  }}
                  className="w-full py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl flex items-center justify-center gap-2 border cursor-pointer transition-colors"
                >
                  {audioManager?.isMuted ? (
                    <>
                      <Mic className="w-4 h-4 text-emerald-600" />
                      <span>إلغاء كتم المايك 🎙️</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 text-rose-600" />
                      <span>كتم صوت المايك 🔇</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onToggleSmartEchoIsolation}
                  className={`w-full py-2 px-3 font-bold rounded-xl flex items-center justify-between gap-2 border cursor-pointer transition-colors ${
                    smartIsolationStatus.enabled
                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Shield className={`w-4 h-4 ${smartIsolationStatus.enabled ? 'text-emerald-600' : 'text-slate-500'}`} />
                    <span>عزل الصوت الذكي (منع الصدى والتكرار)</span>
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                    smartIsolationStatus.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'
                  }`}>
                    {smartIsolationStatus.enabled ? 'مفعّل ✓' : 'معطّل'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenMusicPicker();
                  }}
                  className="w-full py-2.5 px-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black rounded-xl flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all"
                >
                  <Music className="w-4 h-4" />
                  <span>{sharedMusicState.isActive ? 'استبدال أغنية الموسيقى 🎵' : 'مشاركة صوت الموسيقى 🎵'}</span>
                </button>
              </>
            ) : canMuteVoice ? (
              <button
                type="button"
                onClick={() => {
                  if (micActionSlot.slotUser) {
                    const targetMuted = Boolean(micActionSlot.slotUser.isVoiceMutedByAdmin || micActionSlot.slotUser.isMuted);
                    onAdminAction(targetMuted ? 'unmuteVoice' : 'muteVoice', micActionSlot.slotUser.username);
                  }
                  onClose();
                }}
                className={`w-full py-2 px-3 font-bold rounded-xl flex items-center justify-center gap-2 border cursor-pointer transition-colors ${
                  micActionSlot.slotUser?.isVoiceMutedByAdmin || micActionSlot.slotUser?.isMuted
                    ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                }`}
              >
                {micActionSlot.slotUser?.isVoiceMutedByAdmin || micActionSlot.slotUser?.isMuted ? (
                  <>
                    <Mic className="w-4 h-4 text-emerald-600" />
                    <span>فك كتم المايك عن العضو 🎙️</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-4 h-4 text-rose-600" />
                    <span>كتم المايك عن هذا العضو 🔇</span>
                  </>
                )}
              </button>
            ) : null}

            {micActionSlot.slotUser && !isSelf && (
              <button
                type="button"
                onClick={() => {
                  onOpenUserProfile(micActionSlot.slotUser!);
                  onClose();
                }}
                className="w-full py-2 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <UserIcon className="w-4 h-4" />
                <span>عرض الملف الشخصي للعضو 👤</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const MediaLightboxModal: React.FC<{
  activeMediaViewer: ActiveMediaViewerState;
  isFullscreenMedia: boolean;
  setIsFullscreenMedia: (v: boolean) => void;
  lightboxMediaError: boolean;
  setLightboxMediaError: (v: boolean) => void;
  onClose: () => void;
  onStartFloatingVideo: (data: {
    url: string;
    title: string;
    currentTime?: number;
    postId?: string;
    type?: 'video' | 'youtube' | 'audio';
  }) => void;
  onDownloadMedia: (url: string, filename: string) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  activeMediaViewer,
  isFullscreenMedia,
  setIsFullscreenMedia,
  lightboxMediaError,
  setLightboxMediaError,
  onClose,
  onStartFloatingVideo,
  onDownloadMedia,
  showToast
}) => {
  const minimizeToFloatingAndClose = () => {
    if (activeMediaViewer.type === 'video') {
      const vidEl = document.getElementById('active-lightbox-video') as HTMLVideoElement | null;
      const cTime = vidEl ? vidEl.currentTime : 0;
      mediaSessionManager.deactivateMedia('active-lightbox-video');
      onStartFloatingVideo({
        url: activeMediaViewer.url,
        title: activeMediaViewer.title || 'فيديو الحائط / الدردشة',
        currentTime: cTime,
        postId: activeMediaViewer.postId,
        type: 'video'
      });
      showToast('يستمر الفيديو في العمل في المشغل العائم، انقر ✕ لإيقافه يدوياً 🎬', 'info');
    }
    onClose();
    setIsFullscreenMedia(false);
  };

  useEscapeKey(true, minimizeToFloatingAndClose);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          minimizeToFloatingAndClose();
        }
      }}
      className="fixed inset-0 z-[9990] bg-black/90 flex items-center justify-center p-2 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div className={`relative bg-[#17110c] rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden flex flex-col text-slate-100 transition-all ${
        isFullscreenMedia ? 'w-full h-full max-w-none max-h-none rounded-none' : 'w-full max-w-md max-h-[85vh]'
      }`}>
        <div className="bg-[#241a12] text-amber-200 p-2.5 flex items-center justify-between border-b border-[#3e2c1c] flex-shrink-0">
          <div className="flex items-center gap-2">
            {activeMediaViewer.type === 'video' ? (
              <Video className="w-4 h-4 text-amber-400" />
            ) : (
              <ImageIcon className="w-4 h-4 text-amber-400" />
            )}
            <span className="font-bold text-xs truncate max-w-[170px]">
              {activeMediaViewer.title || (activeMediaViewer.type === 'video' ? 'مشغل الفيديو' : 'عرض الوسائط')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {activeMediaViewer.type === 'video' && (
              <button
                type="button"
                onClick={() => {
                  const vidEl = document.getElementById('active-lightbox-video') as HTMLVideoElement | null;
                  const cTime = vidEl ? vidEl.currentTime : 0;
                  mediaSessionManager.deactivateMedia('active-lightbox-video');
                  onStartFloatingVideo({
                    url: activeMediaViewer.url,
                    title: activeMediaViewer.title || 'فيديو الحائط / الدردشة',
                    currentTime: cTime,
                    postId: activeMediaViewer.postId,
                    type: 'video'
                  });
                  onClose();
                  setIsFullscreenMedia(false);
                  showToast('تم تصغير الفيديو إلى المشغل العائم، استمتع بالتصفح 🗗', 'info');
                }}
                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
                title="متابعة تشغيل الفيديو في مشغل عائم أثناء تصفح الشات والرومات"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">مشغل عائم</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFullscreenMedia(!isFullscreenMedia)}
              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
              title={isFullscreenMedia ? 'تصغير' : 'توسيع / تكبير'}
            >
              {isFullscreenMedia ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isFullscreenMedia ? 'استعادة' : 'توسيع'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDownloadMedia(activeMediaViewer.url, `sqour-media-${Date.now()}`)}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
              title="تحميل إلى جهازك"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تحميل</span>
            </button>
            <button
              type="button"
              onClick={minimizeToFloatingAndClose}
              className="w-7 h-7 bg-red-600 hover:bg-red-700 text-white rounded-lg flex items-center justify-center cursor-pointer transition-colors"
              title="إغلاق والتصغير للمشغل العائم"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex items-center justify-center p-2 overflow-hidden bg-black/60">
          {activeMediaViewer.type === 'video' ? (
            lightboxMediaError ? (
              <div className="p-6 text-center space-y-3 text-rose-300 max-w-sm">
                <div className="text-3xl">⚠️</div>
                <div className="text-xs font-bold leading-relaxed">
                  تعذر تشغيل هذا الفيديو مباشرة (قد يكون محذوفاً من التخزين المؤقت أو بصيغة غير مدعومة على هذا المتصفح).
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onDownloadMedia(activeMediaViewer.url, `sqour-video-${Date.now()}.mp4`)}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                  >
                    تنزيل الفيديو ⬇️
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      mediaSessionManager.deactivateMedia('active-lightbox-video');
                      onClose();
                      setIsFullscreenMedia(false);
                    }}
                    className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            ) : (() => {
              const lightboxVideoUrl = normalizePlayableVideoUrl(activeMediaViewer.url);
              if (!lightboxVideoUrl) return null;
              return (
                <video
                  id="active-lightbox-video"
                  src={lightboxVideoUrl}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => {
                    const el = e.currentTarget;
                    if (activeMediaViewer.initialTime && activeMediaViewer.initialTime > 0.3) {
                      el.currentTime = activeMediaViewer.initialTime;
                    }
                    mediaSessionManager.updateMediaState('active-lightbox-video', {
                      duration: el.duration && isFinite(el.duration) ? el.duration : undefined
                    });
                  }}
                  onPlay={(e) => {
                    const el = e.currentTarget;
                    mediaSessionManager.activateMedia({
                      id: 'active-lightbox-video',
                      kind: 'wall-video',
                      title: activeMediaViewer.title || 'فيديو الحائط / الدردشة',
                      artist: 'شات حسان برو • العرض المكبّر',
                      album: 'وسائط الحائط والدردشة',
                      artworkUrl: '/pwa-192x192.png',
                      duration: el.duration && isFinite(el.duration) ? el.duration : undefined,
                      currentTime: el.currentTime || 0,
                      isPlaying: true,
                      onPlay: () => {
                        el.play().catch(() => {});
                      },
                      onPause: () => {
                        el.pause();
                      },
                      onStop: () => {
                        el.pause();
                        mediaSessionManager.deactivateMedia('active-lightbox-video');
                        onClose();
                        setIsFullscreenMedia(false);
                      },
                      onSeekTo: (t: number) => {
                        el.currentTime = t;
                      }
                    });
                  }}
                  onPause={() => {
                    mediaSessionManager.updateMediaState('active-lightbox-video', { isPlaying: false });
                  }}
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    if (el.duration && isFinite(el.duration)) {
                      mediaSessionManager.updateMediaState('active-lightbox-video', {
                        currentTime: el.currentTime,
                        duration: el.duration
                      });
                    }
                  }}
                  onEnded={() => {
                    mediaSessionManager.deactivateMedia('active-lightbox-video');
                  }}
                  onError={() => setLightboxMediaError(true)}
                  className="max-w-full max-h-full rounded-xl object-contain shadow-2xl"
                />
              );
            })()
          ) : (() => {
            const lightboxImageUrl = (getCloudinaryFullImageUrl(activeMediaViewer.url) || activeMediaViewer.url || '').trim();
            if (!lightboxImageUrl) return null;
            return (
              <ResilientMediaImage
                src={lightboxImageUrl}
                rawOriginalUrl={activeMediaViewer.url}
                fallbackUrls={[activeMediaViewer.url]}
                alt="وسائط مكبرة"
                loading="eager"
                fallbackLabel="تعذر تحميل الصورة بالحجم الكامل"
                className="max-w-full max-h-full rounded-xl object-contain shadow-2xl"
              />
            );
          })()}
        </div>
      </div>
    </div>
  );
};
