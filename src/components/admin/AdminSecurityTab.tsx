import React, { useState, useEffect } from 'react';
import {
  Shield,
  ShieldAlert,
  Lock,
  Users,
  Clock,
  Globe,
  Megaphone,
  Siren,
  Heart,
  Trash2,
  Check,
  UserCheck,
  Archive,
  RefreshCw,
  Download,
  Filter,
  Sparkles,
  Search,
  X,
  Zap
} from 'lucide-react';
import { getApiBaseUrl } from '../../utils/apiBase';
import { formatMediaByteSize } from '../../utils/mediaCompressor';
import type {
  AutoBackupSettings,
  BackupSnapshotItem,
  LikesThresholdSettings,
  MessageRetentionLimits,
  ServerSecuritySettings,
  WaitingRoomUserItem
} from '../../types/chat';
import { ALL_COUNTRIES_DATA, type OpenConfirmDialogFn } from './adminTypes';

export interface AdminSecurityTabProps {
  serverSecurity: ServerSecuritySettings;
  likesSettings?: LikesThresholdSettings;
  messageLimits?: MessageRetentionLimits;
  waitingRoomUsers: WaitingRoomUserItem[];
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  onUpdateSecurity: (newSettings: Partial<ServerSecuritySettings>) => void;
  onUpdateLikesSettings?: (newSettings: Partial<LikesThresholdSettings>) => void;
  onUpdateMessageLimits?: (limits: Partial<MessageRetentionLimits>) => void;
  onApproveWaitingUser?: (username: string, targetRoom?: string) => void;
  onApproveAllWaiting?: () => void;
  onRejectWaitingUser?: (username: string, ban?: boolean, reason?: string) => void;
  openConfirmDialog: OpenConfirmDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminSecurityTab: React.FC<AdminSecurityTabProps> = ({
  serverSecurity,
  likesSettings,
  messageLimits,
  waitingRoomUsers,
  onAdminAction,
  onUpdateSecurity,
  onUpdateLikesSettings,
  onUpdateMessageLimits,
  onApproveWaitingUser,
  onApproveAllWaiting,
  onRejectWaitingUser,
  openConfirmDialog,
  showToast
}) => {
  const currentTimeoutKey = `${serverSecurity.offlineGraceSeconds ?? 60}:${serverSecurity.micGraceSeconds ?? 90}:${serverSecurity.awayDelaySeconds ?? 120}:${serverSecurity.reconnectBannerDelaySeconds ?? 10}:${serverSecurity.likeCooldownSeconds ?? 60}`;
  const defaultTimeoutForm = {
    offlineGraceSeconds: String(serverSecurity.offlineGraceSeconds ?? 60),
    micGraceSeconds: String(serverSecurity.micGraceSeconds ?? 90),
    awayDelaySeconds: String(serverSecurity.awayDelaySeconds ?? 120),
    reconnectBannerDelaySeconds: String(serverSecurity.reconnectBannerDelaySeconds ?? 10),
    likeCooldownSeconds: String(serverSecurity.likeCooldownSeconds ?? 60)
  };
  const [timeoutDraft, setTimeoutDraft] = useState<{ syncKey: string; value: typeof defaultTimeoutForm }>(() => ({
    syncKey: currentTimeoutKey,
    value: defaultTimeoutForm
  }));
  const timeoutForm = timeoutDraft.syncKey === currentTimeoutKey ? timeoutDraft.value : defaultTimeoutForm;
  const setTimeoutForm = (next: React.SetStateAction<typeof defaultTimeoutForm>) =>
    setTimeoutDraft((prev) => {
      const base = prev.syncKey === currentTimeoutKey ? prev.value : defaultTimeoutForm;
      return { syncKey: currentTimeoutKey, value: typeof next === 'function' ? next(base) : next };
    });

  const [marqueeDraft, setMarqueeDraft] = useState<{ syncProp: string | undefined; value: string }>(() => ({
    syncProp: serverSecurity.marqueeTicker,
    value: serverSecurity.marqueeTicker || ''
  }));
  const marqueeInput =
    marqueeDraft.syncProp === serverSecurity.marqueeTicker || typeof serverSecurity.marqueeTicker !== 'string'
      ? marqueeDraft.value
      : serverSecurity.marqueeTicker;
  const setMarqueeInput = (next: string) =>
    setMarqueeDraft({ syncProp: serverSecurity.marqueeTicker, value: next });

  const [sirenTextInput, setSirenTextInput] = useState('🚨 تنبيه إداري عاجل من إدارة حسان برو! الرجاء الانتباه والالتزام بالقوانين.');

  const defaultLikesForm: LikesThresholdSettings = {
    roomTextLikes: likesSettings?.roomTextLikes || 0,
    roomMediaLikes: likesSettings?.roomMediaLikes || 0,
    wallTextLikes: likesSettings?.wallTextLikes || 0,
    wallMediaLikes: likesSettings?.wallMediaLikes || 0,
    pmTextLikes: likesSettings?.pmTextLikes || 0,
    pmMediaLikes: likesSettings?.pmMediaLikes || 0,
    micLikes: likesSettings?.micLikes || 0,
    callLikes: likesSettings?.callLikes || 0
  };
  const [likesDraft, setLikesDraft] = useState<{
    syncProp: typeof likesSettings;
    value: LikesThresholdSettings;
  }>(() => ({
    syncProp: likesSettings,
    value: defaultLikesForm
  }));
  const likesForm =
    likesDraft.syncProp === likesSettings || !likesSettings ? likesDraft.value : defaultLikesForm;
  const setLikesForm = (next: React.SetStateAction<LikesThresholdSettings>) =>
    setLikesDraft((prev) => {
      const base = prev.syncProp === likesSettings || !likesSettings ? prev.value : defaultLikesForm;
      return { syncProp: likesSettings, value: typeof next === 'function' ? next(base) : next };
    });

  const defaultRetentionForm: MessageRetentionLimits = {
    roomMaxMessages: messageLimits?.roomMaxMessages || 200,
    wallMaxPosts: messageLimits?.wallMaxPosts || 100,
    privateMaxMessages: messageLimits?.privateMaxMessages || 100,
    ephemeralRoomsMode: messageLimits?.ephemeralRoomsMode !== false,
    ephemeralPrivateMode: messageLimits?.ephemeralPrivateMode !== false
  };
  const [retentionDraft, setRetentionDraft] = useState<{
    syncProp: typeof messageLimits;
    value: MessageRetentionLimits;
  }>(() => ({
    syncProp: messageLimits,
    value: defaultRetentionForm
  }));
  const retentionForm =
    retentionDraft.syncProp === messageLimits || !messageLimits
      ? retentionDraft.value
      : defaultRetentionForm;
  const setRetentionForm = (next: React.SetStateAction<MessageRetentionLimits>) =>
    setRetentionDraft((prev) => {
      const base = prev.syncProp === messageLimits || !messageLimits ? prev.value : defaultRetentionForm;
      return { syncProp: messageLimits, value: typeof next === 'function' ? next(base) : next };
    });

  const [showAdvancedSecurityModal, setShowAdvancedSecurityModal] = useState(false);
  const [advSecurityTab, setAdvSecurityTab] = useState<'auto_ban' | 'geo_restrictions'>('auto_ban');
  const [countrySearchQuery, setCountrySearchQuery] = useState('');

  type AdvSecFormState = {
    autoIpBanEnabled: boolean;
    autoIpBanThreshold: number;
    autoIpBanWindowMinutes: number;
    autoIpBanDurationMinutes: number;
    geoRestrictionEnabled: boolean;
    geoRestrictionMode: 'blacklist' | 'whitelist';
    geoRestrictedCountries: string[];
    geoBlockedCustomMessage: string;
  };
  const defaultAdvSecForm: AdvSecFormState = {
    autoIpBanEnabled: serverSecurity?.autoIpBanEnabled ?? true,
    autoIpBanThreshold: serverSecurity?.autoIpBanThreshold ?? 3,
    autoIpBanWindowMinutes: serverSecurity?.autoIpBanWindowMinutes ?? 10,
    autoIpBanDurationMinutes: serverSecurity?.autoIpBanDurationMinutes ?? 60,
    geoRestrictionEnabled: serverSecurity?.geoRestrictionEnabled ?? false,
    geoRestrictionMode: serverSecurity?.geoRestrictionMode ?? 'blacklist',
    geoRestrictedCountries: serverSecurity?.geoRestrictedCountries ?? [],
    geoBlockedCustomMessage:
      serverSecurity?.geoBlockedCustomMessage ||
      '🚫 نعتذر، الدخول غير متاح حالياً من منطقتك الجغرافية وفقاً لسياسة الأمان المتبعة في الدردشة.'
  };
  const [advSecDraft, setAdvSecDraft] = useState<{
    syncProp: typeof serverSecurity;
    value: AdvSecFormState;
  }>(() => ({
    syncProp: serverSecurity,
    value: defaultAdvSecForm
  }));
  const advSecForm =
    advSecDraft.syncProp === serverSecurity || !serverSecurity
      ? advSecDraft.value
      : defaultAdvSecForm;
  const setAdvSecForm = (next: React.SetStateAction<AdvSecFormState>) =>
    setAdvSecDraft((prev) => {
      const base = prev.syncProp === serverSecurity || !serverSecurity ? prev.value : defaultAdvSecForm;
      return { syncProp: serverSecurity, value: typeof next === 'function' ? next(base) : next };
    });

  type WaitingFormState = {
    waitingRoomMode: 'off' | 'guests_only' | 'suspicious_only' | 'all_new';
    waitingRoomWelcomeMessage: string;
    waitingRoomAutoApproveSeconds: number;
  };
  const currentWaitingKey = `${serverSecurity?.waitingRoomMode || 'off'}:${serverSecurity?.waitingRoomWelcomeMessage || ''}:${Number(serverSecurity?.waitingRoomAutoApproveSeconds || 0)}`;
  const defaultWaitingForm: WaitingFormState = {
    waitingRoomMode: serverSecurity?.waitingRoomMode || 'off',
    waitingRoomWelcomeMessage:
      serverSecurity?.waitingRoomWelcomeMessage ||
      'أهلاً بك في غرفة الانتظار، يرجى الانتظار لحظات حتى تتم مراجعة طلب دخولك من الإدارة.',
    waitingRoomAutoApproveSeconds: Number(serverSecurity?.waitingRoomAutoApproveSeconds || 0)
  };
  const [waitingDraft, setWaitingDraft] = useState<{
    syncKey: string;
    value: WaitingFormState;
  }>(() => ({
    syncKey: currentWaitingKey,
    value: defaultWaitingForm
  }));
  const waitingForm =
    waitingDraft.syncKey === currentWaitingKey || !serverSecurity
      ? waitingDraft.value
      : defaultWaitingForm;
  const setWaitingForm = (next: React.SetStateAction<WaitingFormState>) =>
    setWaitingDraft((prev) => {
      const base = prev.syncKey === currentWaitingKey || !serverSecurity ? prev.value : defaultWaitingForm;
      return { syncKey: currentWaitingKey, value: typeof next === 'function' ? next(base) : next };
    });

  const [autoBackupCfg, setAutoBackupCfg] = useState<AutoBackupSettings>({
    enabled: true,
    intervalHours: 24,
    retentionCount: 7,
    lastBackupAt: 0
  });
  const [backupSnapshots, setBackupSnapshots] = useState<BackupSnapshotItem[]>([]);
  const [isLoadingBackups, setIsLoadingBackups] = useState(true);
  const [isSavingBackupCfg, setIsSavingBackupCfg] = useState(false);
  const [isRunningBackupSnap, setIsRunningBackupSnap] = useState(false);

  const loadScheduledBackups = async () => {
    setIsLoadingBackups(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backups`, {
        method: 'GET',
        credentials: 'include'
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok) {
        if (data.settings) setAutoBackupCfg(data.settings);
        if (Array.isArray(data.snapshots)) setBackupSnapshots(data.snapshots);
      }
    } catch {
    } finally {
      setIsLoadingBackups(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/admin/backups`, {
          method: 'GET',
          credentials: 'include'
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data?.ok) {
          if (data.settings) setAutoBackupCfg(data.settings);
          if (Array.isArray(data.snapshots)) setBackupSnapshots(data.snapshots);
        }
      } catch {
      } finally {
        if (!cancelled) setIsLoadingBackups(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveAutoBackupSettings = async (overrideCfg?: Partial<AutoBackupSettings>) => {
    if (isSavingBackupCfg) return;
    setIsSavingBackupCfg(true);
    const payload = { ...autoBackupCfg, ...(overrideCfg || {}) };
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backups/settings`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({
          enabled: payload.enabled,
          intervalHours: payload.intervalHours,
          retentionCount: payload.retentionCount
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'تعذر حفظ إعدادات النسخ التلقائي.', 'error');
        return;
      }
      if (data.settings) setAutoBackupCfg(data.settings);
      if (Array.isArray(data.snapshots)) setBackupSnapshots(data.snapshots);
      showToast('تم حفظ جدولة النسخ الاحتياطي التلقائي بنجاح 📦', 'success');
    } catch {
      showToast('تعذر الاتصال بالخادم لحفظ الإعدادات.', 'error');
    } finally {
      setIsSavingBackupCfg(false);
    }
  };

  const handleRunBackupSnapshotNow = async () => {
    if (isRunningBackupSnap) return;
    setIsRunningBackupSnap(true);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backups/run`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'تعذر إنشاء اللقطة الاحتياطية.', 'error');
        return;
      }
      if (data.settings) setAutoBackupCfg(data.settings);
      if (Array.isArray(data.snapshots)) setBackupSnapshots(data.snapshots);
      showToast('تم إنشاء وحفظ لقطة احتياطية مضغوطة على السيرفر ✅', 'success');
    } catch {
      showToast('حدث خطأ أثناء إنشاء النسخة الاحتياطية.', 'error');
    } finally {
      setIsRunningBackupSnap(false);
    }
  };

  const handleDownloadSnapshotFile = async (filename: string) => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backups/download/${encodeURIComponent(filename)}`, {
        method: 'GET',
        credentials: 'include'
      });
      if (!res.ok) {
        showToast('تعذر تنزيل ملف النسخة الاحتياطية.', 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      showToast('حدث خطأ أثناء التنزيل.', 'error');
    }
  };

  const handleDeleteSnapshotFile = async (filename: string) => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/admin/backups/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest'
        }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'تعذر حذف النسخة الاحتياطية.', 'error');
        return;
      }
      if (Array.isArray(data.snapshots)) setBackupSnapshots(data.snapshots);
      showToast('تم حذف النسخة الاحتياطية بنجاح 🗑️', 'success');
    } catch {
      showToast('تعذر الاتصال بالخادم أثناء الحذف.', 'error');
    }
  };

  return (
    <>
      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
        <div className="p-3 rounded-2xl bg-red-50 text-red-950 border border-red-300 shadow-2xs">
          <div className="flex items-center gap-2 mb-1">
            <ShieldAlert className="w-5 h-5 text-red-600 animate-pulse" />
            <h5 className="font-bold text-sm text-red-950">منظومة الأمان والرقابة وحماية السيرفر من السبام والهجمات</h5>
          </div>
          <p className="text-[10px] text-red-900 leading-relaxed">
            تحكم فوري بحماية الدردشة ضد الهجمات العشوائية والإعلانات المشبوهة وقفل الطوارئ العام وإطلاق صافرات التنبيه.
          </p>
        </div>

        {/* ADVANCED SECURITY & AUTO IP-BAN MODAL LAUNCH CARD */}
        <div className="p-3.5 bg-amber-50 rounded-2xl border-2 border-amber-400 shadow-2xs space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800">
                <Shield className="w-4 h-4" />
              </div>
              <div>
                <h5 className="font-black text-xs text-black">إعدادات الأمان المتقدمة والحظر التلقائي (Advanced Security Suite) ⚙️</h5>
                <p className="text-[10px] text-slate-700">ضبط فترات حظر الآي بي التلقائي لمخالفي الفلتر وتقييد وحجب الوصول الجغرافي لدول معينة</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 self-start sm:self-center">
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${serverSecurity.autoIpBanEnabled ? 'bg-emerald-100 text-emerald-900 border-emerald-300' : 'bg-white text-slate-600 border-slate-300'}`}>
                {serverSecurity.autoIpBanEnabled ? '⚡ حظر الآي بي نشط' : 'حظر الآي بي معطل'}
              </span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${serverSecurity.geoRestrictionEnabled ? 'bg-indigo-100 text-indigo-900 border-indigo-300' : 'bg-white text-slate-600 border-slate-300'}`}>
                {serverSecurity.geoRestrictionEnabled ? `🌍 تقييد الدول (${serverSecurity.geoRestrictedCountries?.length || 0})` : 'الدول مفتوحة'}
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-amber-300">
            <div className="text-[10px] text-amber-950 font-medium">
              {serverSecurity.autoIpBanEnabled
                ? `حظر IP عند ${serverSecurity.autoIpBanThreshold || 3} مخالفات خلال ${serverSecurity.autoIpBanWindowMinutes || 10} دقيقة (المدة: ${serverSecurity.autoIpBanDurationMinutes === 0 ? 'باند نهائي' : (serverSecurity.autoIpBanDurationMinutes || 60) + ' دقيقة'})`
                : 'الحظر التلقائي معطل حالياً، الفلتر يسجل التنبيهات دون حظر تلقائي'}
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedSecurityModal(true)}
              className="px-3.5 py-1.5 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-95"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>فتح نافذة إعدادات الأمان المتقدمة ⚙️</span>
            </button>
          </div>
        </div>

        {/* 1. Emergency Lockdown Toggle */}
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-2">
          <div>
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-1">
              <Lock className="w-4 h-4 text-red-600" />
              <span>قفل الطوارئ العام للدردشة (Emergency Lockdown)</span>
            </h5>
            <p className="text-[10px] text-slate-600 leading-relaxed">
              تجميد الإرسال العام ومنع دخول الزوار أو الأعضاء غير الإداريين عند حدوث سبام أو فوضى
            </p>
          </div>
          <button
            onClick={() => onUpdateSecurity({ emergencyLockdown: !serverSecurity.emergencyLockdown })}
            className={`px-3 py-2 rounded-xl font-black text-xs transition-all cursor-pointer shrink-0 ${
              serverSecurity.emergencyLockdown
                ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse shadow-md'
                : 'bg-slate-200 hover:bg-slate-300 text-black'
            }`}
          >
            {serverSecurity.emergencyLockdown ? '🛑 وضع الطوارئ مفعل' : '🟢 معطل (الوضع طبيعي)'}
          </button>
        </div>

        {/* 2. Guest Access Control */}
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-2">
          <div>
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-1">
              <Users className="w-4 h-4 text-amber-700" />
              <span>دخول ومشاركة الزوار (Guest Access)</span>
            </h5>
            <p className="text-[10px] text-slate-600 leading-relaxed">
              السماح أو منع دخول الزوار بدون تسجيل عضوية للحد من الحسابات الوهمية
            </p>
          </div>
          <button
            onClick={() => onUpdateSecurity({ guestsAllowed: !serverSecurity.guestsAllowed })}
            className={`px-3 py-2 rounded-xl font-black text-xs transition-all cursor-pointer shrink-0 ${
              serverSecurity.guestsAllowed
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-rose-600 hover:bg-rose-700 text-white'
            }`}
          >
            {serverSecurity.guestsAllowed ? '✔️ متاح للزوار' : '⛔ محظور على الزوار'}
          </button>
        </div>

        {/* 2.5. Configurable Timeouts & Grace Periods */}
        <div className="p-3.5 bg-white rounded-xl border border-amber-300 shadow-2xs space-y-3">
          <div>
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-0.5">
              <Clock className="w-4 h-4 text-amber-700" />
              <span>إعدادات المهلات وأوقات الانتظار (بالثواني)</span>
            </h5>
            <p className="text-[10px] text-slate-600">
              تحديد الوقت الذي يحتسبه الشات عند انقطاع الإنترنت عن العضو، أو التشغيل في الخلفية، أو الاحتفاظ بالمايك، أو التهدئة
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <label className="block text-[11px] font-bold text-black">
                مهلة انقطاع النت قبل اعتبار العضو غير متصل (ثانية):
              </label>
              <p className="text-[10px] text-slate-600">المدة قبل تحول نقطة العضو إلى رمادي (Offline) عند انقطاع الشبكة</p>
              <input
                type="number"
                min={10}
                max={3600}
                value={timeoutForm.offlineGraceSeconds}
                onChange={(e) => setTimeoutForm({ ...timeoutForm, offlineGraceSeconds: e.target.value })}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-mono font-bold text-xs outline-none focus:border-amber-500"
              />
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <label className="block text-[11px] font-bold text-black">
                مهلة الاحتفاظ بمقعد المايك عند انقطاع النت (ثانية):
              </label>
              <p className="text-[10px] text-slate-600">المدة التي ينتظرها السيرفر قبل إخلاء المايك تلقائياً</p>
              <input
                type="number"
                min={10}
                max={1800}
                value={timeoutForm.micGraceSeconds}
                onChange={(e) => setTimeoutForm({ ...timeoutForm, micGraceSeconds: e.target.value })}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-mono font-bold text-xs outline-none focus:border-amber-500"
              />
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <label className="block text-[11px] font-bold text-black">
                مهلة التحول للحالة الصفراء بالخلفية (ثانية):
              </label>
              <p className="text-[10px] text-slate-600">المدة بعد تصغير التطبيق قبل ظهور النقطة الصفراء (غائب)</p>
              <input
                type="number"
                min={5}
                max={3600}
                value={timeoutForm.awayDelaySeconds}
                onChange={(e) => setTimeoutForm({ ...timeoutForm, awayDelaySeconds: e.target.value })}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-mono font-bold text-xs outline-none focus:border-amber-500"
              />
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1">
              <label className="block text-[11px] font-bold text-black">
                مهلة الانتظار قبل إظهار شريط إعادة الاتصال (ثانية):
              </label>
              <p className="text-[10px] text-slate-600">تأخير إظهار تنبيه إعادة الاتصال عند تذبذب الشبكة السريع</p>
              <input
                type="number"
                min={1}
                max={120}
                value={timeoutForm.reconnectBannerDelaySeconds}
                onChange={(e) => setTimeoutForm({ ...timeoutForm, reconnectBannerDelaySeconds: e.target.value })}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-mono font-bold text-xs outline-none focus:border-amber-500"
              />
            </div>

            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 space-y-1 sm:col-span-2">
              <label className="block text-[11px] font-bold text-black">
                مهلة الانتظار بين الإعجابات للعضو الواحد (ثانية):
              </label>
              <p className="text-[10px] text-slate-600">المدة المطلوبة قبل إمكانية إرسال لايك جديد لنفس العضو</p>
              <input
                type="number"
                min={5}
                max={86400}
                value={timeoutForm.likeCooldownSeconds}
                onChange={(e) => setTimeoutForm({ ...timeoutForm, likeCooldownSeconds: e.target.value })}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-mono font-bold text-xs outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const clampTimeout = (raw: string, fallback: number, min: number, max: number) => {
                const parsed = parseInt(raw, 10);
                if (!Number.isFinite(parsed)) return fallback;
                return Math.min(max, Math.max(min, parsed));
              };
              const nextTimeouts = {
                offlineGraceSeconds: clampTimeout(timeoutForm.offlineGraceSeconds, 60, 10, 3600),
                micGraceSeconds: clampTimeout(timeoutForm.micGraceSeconds, 90, 10, 1800),
                awayDelaySeconds: clampTimeout(timeoutForm.awayDelaySeconds, 120, 5, 3600),
                reconnectBannerDelaySeconds: clampTimeout(timeoutForm.reconnectBannerDelaySeconds, 10, 1, 120),
                likeCooldownSeconds: clampTimeout(timeoutForm.likeCooldownSeconds, 60, 5, 86400)
              };
              setTimeoutForm({
                offlineGraceSeconds: String(nextTimeouts.offlineGraceSeconds),
                micGraceSeconds: String(nextTimeouts.micGraceSeconds),
                awayDelaySeconds: String(nextTimeouts.awayDelaySeconds),
                reconnectBannerDelaySeconds: String(nextTimeouts.reconnectBannerDelaySeconds),
                likeCooldownSeconds: String(nextTimeouts.likeCooldownSeconds)
              });
              onUpdateSecurity(nextTimeouts);
              showToast('تم حفظ وتطبيق إعدادات المهلات وأوقات الانتظار بنجاح ⏱️', 'success');
            }}
            className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl transition-colors cursor-pointer shadow-sm"
          >
            حفظ وتطبيق إعدادات المهلات ⏱️
          </button>
        </div>

        {/* 3. External Links Blocker */}
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-2">
          <div>
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-1">
              <Globe className="w-4 h-4 text-cyan-700" />
              <span>مانع نشر الروابط والإعلانات الخارجية (Block External Links)</span>
            </h5>
            <p className="text-[10px] text-slate-600 leading-relaxed">
              حظر الرسائل التي تحتوي على روابط (http, www, .com, wa.me, t.me) وحفظها بسجل المراقبة
            </p>
          </div>
          <button
            onClick={() => onUpdateSecurity({ blockExternalLinks: !serverSecurity.blockExternalLinks })}
            className={`px-3 py-2 rounded-xl font-black text-xs transition-all cursor-pointer shrink-0 ${
              serverSecurity.blockExternalLinks
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-slate-200 hover:bg-slate-300 text-black'
            }`}
          >
            {serverSecurity.blockExternalLinks ? '🛡️ الحماية مفعلة' : '⚠️ معطلة'}
          </button>
        </div>

        {/* 4. Marquee News Ticker Banner Editor */}
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
          <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
            <Megaphone className="w-4 h-4 text-amber-700" />
            <span>شريط الأخبار التفاعلي العلوي (Marquee Ticker Banner)</span>
          </h5>
          <p className="text-[10px] text-slate-600">النص المتحرك الترحيبي الذي يظهر أعلى شاشة الدردشة لكافة المتواجدين:</p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={marqueeInput}
              onChange={(e) => setMarqueeInput(e.target.value)}
              placeholder="اكتب الترحيب أو التوجيه الإداري..."
              className="flex-1 p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 text-black outline-none"
            />
            <button
              type="button"
              onClick={() => {
                if (!marqueeInput.trim()) return;
                onUpdateSecurity({ marqueeTicker: marqueeInput.trim() });
                showToast('تم تحديث شريط الأخبار العلوي بنجاح 📢', 'success');
              }}
              className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
            >
              تحديث
            </button>
          </div>
        </div>

        {/* 5. Administrative Emergency Siren Alert */}
        <div className="p-3 bg-white rounded-xl border border-red-300 shadow-2xs space-y-2">
          <h5 className="font-bold text-red-900 text-xs flex items-center gap-1.5">
            <Siren className="w-4 h-4 text-red-600 animate-bounce" />
            <span>إطلاق صافرة الإنذار الإداري العاجل (Admin Siren Alert)</span>
          </h5>
          <p className="text-[10px] text-slate-600">
            إطلاق صوت صافرة إنذار رسمية وظهور وميض أحمر تحذيري مع رسالة تنبيهية على كامل شاشات جميع المتواجدين بالسيرفر:
          </p>
          <textarea
            rows={2}
            value={sirenTextInput}
            onChange={(e) => setSirenTextInput(e.target.value)}
            className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none resize-none"
          />
          <button
            onClick={() => {
              openConfirmDialog(
                'إطلاق صافرة الإنذار',
                'هل أنت متأكد من إطلاق صافرة الإنذار لجميع المتواجدين؟',
                () => {
                  onAdminAction('adminSiren', undefined, sirenTextInput);
                }
              );
            }}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-600 hover:from-red-700 hover:to-rose-700 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
          >
            <Siren className="w-4 h-4" />
            <span>إطلاق صافرة الإنذار والتنبيه الإداري الآن 🚨</span>
          </button>
        </div>

        {/* 6. Likes Threshold Settings */}
        <div className="p-3.5 bg-white rounded-2xl border border-amber-300 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h5 className="font-black text-black text-xs flex items-center gap-1.5">
              <Heart className="w-4 h-4 text-amber-600 fill-amber-500" />
              <span>شروط عدد اللايكات اللازمة لكل نوع رسالة وإجراء 👍</span>
            </h5>
            <span className="text-[10px] text-amber-900 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-300 font-bold">
              0 = متاح للجميع بدون قيود
            </span>
          </div>

          <p className="text-[10px] text-slate-700 leading-relaxed">
            حدد الحد الأدنى من اللايكات الذي يجب أن يمتلكه العضو ليتمكن من الإرسال لكل نوع مراسلة على حدة. (طاقم الإدارة معفي تلقائياً).
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-right">
            {[
              { key: 'roomTextLikes' as const, label: '💬 لايكات إرسال نص بالغرفة:' },
              { key: 'roomMediaLikes' as const, label: '📸 لايكات إرسال وسائط بالغرفة:' },
              { key: 'wallTextLikes' as const, label: '📝 لايكات إرسال نص بالحائط:' },
              { key: 'wallMediaLikes' as const, label: '🖼️ لايكات إرسال وسائط بالحائط:' },
              { key: 'pmTextLikes' as const, label: '🔒 لايكات إرسال نص بالخاص:' },
              { key: 'pmMediaLikes' as const, label: '📁 لايكات إرسال وسائط بالخاص:' },
              { key: 'micLikes' as const, label: '🎙️ لايكات الصعود للمايك:' },
              { key: 'callLikes' as const, label: '📞 لايكات الاتصال في الخاص:' }
            ].map((field) => (
              <div key={field.key} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <label className="text-[11px] font-bold text-black block">{field.label}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    value={likesForm[field.key]}
                    onChange={(e) => setLikesForm({ ...likesForm, [field.key]: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                    className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-center text-xs outline-none"
                  />
                  <span className="text-[10px] text-slate-600 whitespace-nowrap">لايك</span>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              const cleaned: LikesThresholdSettings = {
                roomTextLikes: Math.max(0, Number(likesForm.roomTextLikes) || 0),
                roomMediaLikes: Math.max(0, Number(likesForm.roomMediaLikes) || 0),
                wallTextLikes: Math.max(0, Number(likesForm.wallTextLikes) || 0),
                wallMediaLikes: Math.max(0, Number(likesForm.wallMediaLikes) || 0),
                pmTextLikes: Math.max(0, Number(likesForm.pmTextLikes) || 0),
                pmMediaLikes: Math.max(0, Number(likesForm.pmMediaLikes) || 0),
                micLikes: Math.max(0, Number(likesForm.micLikes) || 0),
                callLikes: Math.max(0, Number(likesForm.callLikes) || 0)
              };
              setLikesForm(cleaned);
              if (onUpdateLikesSettings) {
                onUpdateLikesSettings(cleaned);
                showToast('تم حفظ وتطبيق شروط اللايكات بنجاح في السيرفر 👍💾', 'success');
              }
            }}
            className="w-full py-2.5 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>حفظ وتطبيق شروط اللايكات في السيرفر 💾</span>
          </button>
        </div>

        {/* 7. Message Retention Limits */}
        <div className="p-3.5 bg-white rounded-2xl border border-indigo-200 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h5 className="font-black text-black text-xs flex items-center gap-1.5">
              <Trash2 className="w-4 h-4 text-indigo-700" />
              <span>سقف وحدود الرسائل والحذف التلقائي للأقدم (الغرف / الحائط / الخاص) 🧹</span>
            </h5>
            <span className="text-[10px] text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200 font-bold">
              توفير المساحة وتخفيف السيرفر
            </span>
          </div>

          {/* Instant / Ephemeral Mode Controls (الغرف والخاص اللحظي) */}
          <div className="p-3 rounded-xl bg-gradient-to-br from-indigo-50/90 to-slate-50 border border-indigo-200 space-y-2.5 text-right">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-indigo-700" />
                <span className="text-[11px] font-black text-black">وضع الدردشة اللحظية (بدون استرجاع الأرشيف القديم)</span>
              </div>
              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                الحائط (Wall) يظل محفوظاً دائماً
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const nextRoomsMode = !(retentionForm.ephemeralRoomsMode !== false);
                  const updated: MessageRetentionLimits = {
                    roomMaxMessages: Math.max(5, Number(retentionForm.roomMaxMessages) || 200),
                    wallMaxPosts: Math.max(5, Number(retentionForm.wallMaxPosts) || 100),
                    privateMaxMessages: Math.max(5, Number(retentionForm.privateMaxMessages) || 100),
                    ephemeralRoomsMode: nextRoomsMode,
                    ephemeralPrivateMode: retentionForm.ephemeralPrivateMode !== false
                  };
                  setRetentionForm(updated);
                  if (onUpdateMessageLimits) {
                    onUpdateMessageLimits(updated);
                    showToast(
                      nextRoomsMode
                        ? '⚡ تم تفعيل الوضع اللحظي للغرف (دخول نظيف بدون أرشيف قديم)'
                        : '🗄️ تم تفعيل حفظ أرشيف الغرف واستدعاء الرسائل السابقة',
                      'success'
                    );
                  }
                }}
                className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer flex items-start justify-between gap-2 ${
                  retentionForm.ephemeralRoomsMode !== false
                    ? 'bg-emerald-50/80 border-emerald-400 shadow-2xs'
                    : 'bg-white border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="text-[11px] font-black text-black flex items-center gap-1">
                    <span>⚡ الوضع اللحظي للغرف</span>
                  </div>
                  <p className="text-[10px] text-slate-700 leading-snug">
                    دخول نظيف للغرف وعند التنقل بدون استدعاء أو حفظ الرسائل السابقة.
                  </p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black border ${
                    retentionForm.ephemeralRoomsMode !== false
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-200 text-slate-700 border-slate-300'
                  }`}
                >
                  {retentionForm.ephemeralRoomsMode !== false ? 'مفعّل' : 'مغلق'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextPmMode = !(retentionForm.ephemeralPrivateMode !== false);
                  const updated: MessageRetentionLimits = {
                    roomMaxMessages: Math.max(5, Number(retentionForm.roomMaxMessages) || 200),
                    wallMaxPosts: Math.max(5, Number(retentionForm.wallMaxPosts) || 100),
                    privateMaxMessages: Math.max(5, Number(retentionForm.privateMaxMessages) || 100),
                    ephemeralRoomsMode: retentionForm.ephemeralRoomsMode !== false,
                    ephemeralPrivateMode: nextPmMode
                  };
                  setRetentionForm(updated);
                  if (onUpdateMessageLimits) {
                    onUpdateMessageLimits(updated);
                    showToast(
                      nextPmMode
                        ? '⚡ تم تفعيل الخاص اللحظي (بدون حفظ أو استرجاع أرشيف الخاص)'
                        : '🗄️ تم تفعيل أرشيف الخاص وحفظ رسائل الأوفلاين',
                      'success'
                    );
                  }
                }}
                className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer flex items-start justify-between gap-2 ${
                  retentionForm.ephemeralPrivateMode !== false
                    ? 'bg-emerald-50/80 border-emerald-400 shadow-2xs'
                    : 'bg-white border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="text-[11px] font-black text-black flex items-center gap-1">
                    <span>🔒 الوضع اللحظي للخاص</span>
                  </div>
                  <p className="text-[10px] text-slate-700 leading-snug">
                    محادثات فورية للمتصلين فقط بدون تخزين السجل القديم أو رسائل الأوفلاين.
                  </p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black border ${
                    retentionForm.ephemeralPrivateMode !== false
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-200 text-slate-700 border-slate-300'
                  }`}
                >
                  {retentionForm.ephemeralPrivateMode !== false ? 'مفعّل' : 'مغلق'}
                </span>
              </button>
            </div>
          </div>

          <p className="text-[10px] text-slate-700 leading-relaxed">
            عند تجاوز عدد الرسائل أو المنشورات هذا السقف، يقوم النظام تلقائياً بحذف الرسائل الأقدم تدريجياً للحفاظ على سرعة الدردشة وخفة استهلاك الذاكرة.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-right">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="text-[11px] font-bold text-black block">💬 سقف رسائل الغرفة الواحدة:</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={5}
                  max={2000}
                  value={retentionForm.roomMaxMessages || ''}
                  onChange={(e) => setRetentionForm({ ...retentionForm, roomMaxMessages: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                  className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-center text-xs outline-none"
                />
                <span className="text-[10px] text-slate-600 whitespace-nowrap">رسالة</span>
              </div>
              <div className="flex items-center justify-center gap-1 pt-1">
                {[20, 50, 100, 200, 500].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRetentionForm({ ...retentionForm, roomMaxMessages: preset })}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer transition-colors ${
                      retentionForm.roomMaxMessages === preset
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="text-[11px] font-bold text-black block">🧱 سقف منشورات الحائط:</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={5}
                  max={1000}
                  value={retentionForm.wallMaxPosts || ''}
                  onChange={(e) => setRetentionForm({ ...retentionForm, wallMaxPosts: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                  className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-center text-xs outline-none"
                />
                <span className="text-[10px] text-slate-600 whitespace-nowrap">منشور</span>
              </div>
              <div className="flex items-center justify-center gap-1 pt-1">
                {[15, 30, 50, 100, 200].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRetentionForm({ ...retentionForm, wallMaxPosts: preset })}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer transition-colors ${
                      retentionForm.wallMaxPosts === preset
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="text-[11px] font-bold text-black block">🔒 سقف رسائل المحادثة الخاصة:</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={5}
                  max={1000}
                  value={retentionForm.privateMaxMessages || ''}
                  onChange={(e) => setRetentionForm({ ...retentionForm, privateMaxMessages: Math.max(0, parseInt(e.target.value, 10) || 0) })}
                  className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-center text-xs outline-none"
                />
                <span className="text-[10px] text-slate-600 whitespace-nowrap">رسالة</span>
              </div>
              <div className="flex items-center justify-center gap-1 pt-1">
                {[20, 30, 50, 100, 200].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRetentionForm({ ...retentionForm, privateMaxMessages: preset })}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer transition-colors ${
                      retentionForm.privateMaxMessages === preset
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const cleaned: MessageRetentionLimits = {
                roomMaxMessages: Math.max(5, Number(retentionForm.roomMaxMessages) || 200),
                wallMaxPosts: Math.max(5, Number(retentionForm.wallMaxPosts) || 100),
                privateMaxMessages: Math.max(5, Number(retentionForm.privateMaxMessages) || 100),
                ephemeralRoomsMode: retentionForm.ephemeralRoomsMode !== false,
                ephemeralPrivateMode: retentionForm.ephemeralPrivateMode !== false
              };
              setRetentionForm(cleaned);
              if (onUpdateMessageLimits) {
                onUpdateMessageLimits(cleaned);
                showToast('تم حفظ وتطبيق إعدادات الوضع اللحظي وسقف الرسائل بنجاح 🧹', 'success');
              }
            }}
            className="w-full py-2.5 bg-gradient-to-r from-indigo-600 via-blue-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-black text-xs rounded-xl shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>حفظ وتطبيق سقف الرسائل والحذف التلقائي 💾</span>
          </button>
        </div>

        {/* 8. Smart Waiting Room & Anti-Raid Quarantine */}
        <div className="p-3.5 bg-white rounded-2xl border border-amber-300 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div>
              <h5 className="font-black text-black text-xs flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-amber-700" />
                <span>غرفة الانتظار الذكية ومراجعة الوافدين (Waiting Room) ⏳</span>
              </h5>
              <p className="text-[10px] text-slate-600 mt-0.5">
                حجز الوافدين مؤقتاً في صالة انتظار معزولة لحين موافقة الإدارة أو انتهاء المؤقت التلقائي دون السماح بالكتابة أو الخاص.
              </p>
            </div>
            {waitingRoomUsers.length > 0 && (
              <span className="text-[11px] font-black px-2.5 py-1 rounded-lg bg-amber-100 text-amber-950 border border-amber-300 tabular-nums whitespace-nowrap">
                في الانتظار: {waitingRoomUsers.length}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { id: 'off' as const, label: 'معطل (دخول مباشر)', desc: 'لا يتم حجز أحد' },
              { id: 'guests_only' as const, label: 'الزوار فقط', desc: 'حجز الزوار غير المسجلين' },
              { id: 'suspicious_only' as const, label: 'المشتبه بهم فقط', desc: 'تعدد حسابات أو بدون بصمة' },
              { id: 'all_new' as const, label: 'جميع الجدد', desc: 'موافقة مسبقة للجميع' }
            ].map((m) => {
              const isActive = waitingForm.waitingRoomMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setWaitingForm((prev) => ({ ...prev, waitingRoomMode: m.id }))}
                  className={`p-2.5 rounded-xl border text-right transition-colors cursor-pointer min-h-[54px] ${
                    isActive
                      ? 'bg-amber-100 border-amber-500 text-black font-black'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-[11px] font-black">{m.label}</div>
                  <div className="text-[9px] text-slate-600 mt-0.5">{m.desc}</div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-bold text-black block">رسالة الترحيب في صالة الانتظار:</label>
              <input
                type="text"
                maxLength={500}
                value={waitingForm.waitingRoomWelcomeMessage}
                onChange={(e) => setWaitingForm((prev) => ({ ...prev, waitingRoomWelcomeMessage: e.target.value }))}
                placeholder="أهلاً بك، يرجى الانتظار لحظات حتى تتم الموافقة على دخولك..."
                className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 text-black outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-black block">الموافقة التلقائية بعد (ثانية):</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={waitingForm.waitingRoomAutoApproveSeconds}
                  onChange={(e) =>
                    setWaitingForm((prev) => ({
                      ...prev,
                      waitingRoomAutoApproveSeconds: Math.max(0, Math.min(3600, parseInt(e.target.value, 10) || 0))
                    }))
                  }
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black font-bold text-center tabular-nums outline-none"
                />
                <span className="text-[10px] text-slate-600 whitespace-nowrap">0 = يدوي</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onUpdateSecurity({
                waitingRoomMode: waitingForm.waitingRoomMode,
                waitingRoomWelcomeMessage: waitingForm.waitingRoomWelcomeMessage.trim(),
                waitingRoomAutoApproveSeconds: waitingForm.waitingRoomAutoApproveSeconds
              });
              showToast('تم حفظ وتطبيق إعدادات غرفة الانتظار الذكية ⏳', 'success');
            }}
            className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5 min-h-[40px]"
          >
            <Check className="w-4 h-4" />
            <span>حفظ إعدادات غرفة الانتظار الذكية</span>
          </button>

          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-black">
                طابور المنتظرين حالياً ({waitingRoomUsers.length})
              </span>
              {waitingRoomUsers.length > 1 && onApproveAllWaiting && (
                <button
                  type="button"
                  onClick={() => onApproveAllWaiting()}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] cursor-pointer whitespace-nowrap min-h-[36px]"
                >
                  قبول الجميع دفعة واحدة ✅
                </button>
              )}
            </div>

            {waitingRoomUsers.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center text-[11px] text-slate-500">
                لا يوجد زوار أو أعضاء بانتظار المراجعة حالياً.
              </div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                {waitingRoomUsers.map((wu) => (
                  <div
                    key={wu.id}
                    className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm">{wu.flag}</span>
                        <span className="font-black text-black text-xs truncate">
                          {wu.displayName || wu.username}
                        </span>
                        {wu.displayName && wu.displayName !== wu.username && (
                          <span className="text-[10px] text-slate-600">(@{wu.username})</span>
                        )}
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300 text-slate-700 font-bold">
                          إلى: {wu.targetRoom}
                        </span>
                      </div>
                      <div className="text-[10px] text-amber-900 font-medium">{wu.reason}</div>
                      <div className="text-[10px] text-slate-500 flex items-center gap-2 flex-wrap tabular-nums">
                        {wu.ipAddress && <span>IP: {wu.ipAddress}</span>}
                        {wu.deviceInfo && <span>• {wu.deviceInfo}</span>}
                        <span>• منذ {new Date(wu.enteredAt).toLocaleTimeString('ar-EG')}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onApproveWaitingUser?.(wu.username, wu.targetRoom)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] cursor-pointer whitespace-nowrap min-h-[38px]"
                      >
                        قبول وإدخال
                      </button>
                      <button
                        type="button"
                        onClick={() => onRejectWaitingUser?.(wu.username, false)}
                        className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] cursor-pointer whitespace-nowrap min-h-[38px]"
                      >
                        رفض
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openConfirmDialog(
                            'حظر من غرفة الانتظار',
                            `هل تريد حظر [${wu.username}] نهائياً ومنع عودته؟`,
                            () => onRejectWaitingUser?.(wu.username, true)
                          )
                        }
                        className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer whitespace-nowrap min-h-[38px]"
                      >
                        حظر
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 9. Scheduled Automated Backups & Snapshots */}
        <div className="p-3.5 bg-white rounded-2xl border border-emerald-300 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div>
              <h5 className="font-black text-black text-xs flex items-center gap-1.5">
                <Archive className="w-4 h-4 text-emerald-700" />
                <span>النسخ الاحتياطي التلقائي المجدول وإدارة اللقطات (Auto-Backups) 💾</span>
              </h5>
              <p className="text-[10px] text-slate-600 mt-0.5">
                إنشاء نسخ احتياطية مضغوطة (.json.gz) تلقائياً للغرف والأعضاء والصلاحيات والإعدادات مع تدوير اللقطات القديمة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadScheduledBackups()}
              disabled={isLoadingBackups}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap min-h-[36px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingBackups ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold text-black">النسخ التلقائي المجدول</div>
                <div className="text-[9px] text-slate-600">تشغيل تلقائي في الخلفية</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextEnabled = !autoBackupCfg.enabled;
                  setAutoBackupCfg((prev) => ({ ...prev, enabled: nextEnabled }));
                  handleSaveAutoBackupSettings({ enabled: nextEnabled });
                }}
                className={`px-3 py-1.5 rounded-xl font-black text-[11px] cursor-pointer whitespace-nowrap min-h-[38px] ${
                  autoBackupCfg.enabled
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-slate-300 hover:bg-slate-400 text-black'
                }`}
              >
                {autoBackupCfg.enabled ? 'مفعل ✅' : 'معطل'}
              </button>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <label className="text-[11px] font-bold text-black block">التكرار كل (ساعة):</label>
              <select
                value={autoBackupCfg.intervalHours}
                onChange={(e) => setAutoBackupCfg((prev) => ({ ...prev, intervalHours: Number(e.target.value) || 24 }))}
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-xs outline-none"
              >
                <option value={6}>كل 6 ساعات</option>
                <option value={12}>كل 12 ساعة</option>
                <option value={24}>يومياً (كل 24 ساعة)</option>
                <option value={48}>كل يومين (48 ساعة)</option>
                <option value={72}>كل 3 أيام (72 ساعة)</option>
                <option value={168}>أسبوعياً (168 ساعة)</option>
              </select>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <label className="text-[11px] font-bold text-black block">عدد اللقطات المحفوظة:</label>
              <input
                type="number"
                min={1}
                max={30}
                value={autoBackupCfg.retentionCount}
                onChange={(e) =>
                  setAutoBackupCfg((prev) => ({
                    ...prev,
                    retentionCount: Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 7))
                  }))
                }
                className="w-full p-1.5 rounded-lg bg-white border border-slate-300 text-black font-bold text-center text-xs tabular-nums outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSavingBackupCfg}
              onClick={() => handleSaveAutoBackupSettings()}
              className="flex-1 min-w-[160px] py-2 px-3 rounded-xl bg-slate-800 hover:bg-black disabled:opacity-60 text-white font-black text-xs cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              {isSavingBackupCfg ? 'جاري الحفظ...' : 'حفظ جدولة النسخ التلقائي 💾'}
            </button>
            <button
              type="button"
              disabled={isRunningBackupSnap}
              onClick={handleRunBackupSnapshotNow}
              className="flex-1 min-w-[180px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              <Archive className="w-4 h-4" />
              <span>{isRunningBackupSnap ? 'جاري إنشاء اللقطة...' : 'أخذ لقطة احتياطية الآن على السيرفر'}</span>
            </button>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-slate-200">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
              <span>اللقطات المتوفرة ({backupSnapshots.length})</span>
              {autoBackupCfg.lastBackupAt ? (
                <span className="text-[10px] text-slate-500 tabular-nums">
                  آخر نسخة: {new Date(autoBackupCfg.lastBackupAt).toLocaleString('ar-EG')}
                </span>
              ) : null}
            </div>

            {backupSnapshots.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center text-[11px] text-slate-500">
                لا توجد لقطات محفوظة بعد — انقر "أخذ لقطة احتياطية الآن" لإنشاء أول نسخة.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                {backupSnapshots.map((snap) => (
                  <div
                    key={snap.filename}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-[11px] text-black truncate" dir="ltr">
                          {snap.filename}
                        </span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-bold border ${
                            snap.trigger === 'auto'
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          {snap.trigger === 'auto' ? 'تلقائي' : 'يدوي'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                        {formatMediaByteSize(snap.sizeBytes)} • {new Date(snap.createdAt).toLocaleString('ar-EG')}
                        {snap.createdBy ? ` • بواسطة ${snap.createdBy}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadSnapshotFile(snap.filename)}
                        className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-black border border-slate-300 font-bold text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap min-h-[36px]"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-700" />
                        <span>تنزيل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openConfirmDialog(
                            'حذف النسخة الاحتياطية',
                            `هل تريد حذف ملف النسخة الاحتياطية (${snap.filename}) نهائياً؟`,
                            () => handleDeleteSnapshotFile(snap.filename)
                          )
                        }
                        className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap min-h-[36px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ADVANCED SECURITY & GEO-RESTRICTIONS MODAL */}
      {showAdvancedSecurityModal && (
        <div
          dir="rtl"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdvancedSecurityModal(false);
          }}
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-4 backdrop-blur-sm text-right"
        >
          <div className="w-full max-w-2xl bg-white rounded-3xl border-2 border-amber-400 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] text-black">
            <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-800">
                  <ShieldAlert className="w-5 h-5 text-amber-700" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-black">نافذة إعدادات الأمان المتقدمة (Advanced Security Settings) 🛡️</h4>
                  <p className="text-[10px] text-slate-600">ضبط فترات حظر الآي بي التلقائي لمخالفي الفلتر وتقييد وحجب الوصول الجغرافي لدول معينة</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAdvancedSecurityModal(false)}
                className="w-7 h-7 rounded-xl bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center p-2 bg-slate-100 border-b border-slate-200 gap-2">
              <button
                type="button"
                onClick={() => setAdvSecurityTab('auto_ban')}
                className={`flex-1 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  advSecurityTab === 'auto_ban'
                    ? 'bg-amber-600 text-white shadow-md'
                    : 'bg-white text-black border border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>حظر الآي بي التلقائي (Auto IP-Ban)</span>
                {advSecForm.autoIpBanEnabled && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setAdvSecurityTab('geo_restrictions')}
                className={`flex-1 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  advSecurityTab === 'geo_restrictions'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'bg-white text-black border border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>تقييد وحجب الوصول الجغرافي (Geo-Restrictions)</span>
                {advSecForm.geoRestrictionEnabled && (
                  <span className="text-[10px] bg-white/25 text-white px-1.5 py-0.2 rounded font-bold">
                    {advSecForm.geoRestrictedCountries.length} دولة
                  </span>
                )}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-4 text-xs bg-white text-black">
              {advSecurityTab === 'auto_ban' && (
                <div className="space-y-3.5">
                  <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-black text-xs flex items-center gap-1.5 mb-0.5">
                        <ShieldAlert className="w-4 h-4 text-amber-700" />
                        <span>تفعيل نظام حظر الآي بي التلقائي لمخالفي الفلتر:</span>
                      </div>
                      <p className="text-[10px] text-slate-600">
                        فرض حظر تلقائي فوري على عنوان IP الخاص بالمستخدم عند تكرار كتابة الكلمات المحظورة
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAdvSecForm((prev) => ({ ...prev, autoIpBanEnabled: !prev.autoIpBanEnabled }))}
                      className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all cursor-pointer ${
                        advSecForm.autoIpBanEnabled
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                      }`}
                    >
                      {advSecForm.autoIpBanEnabled ? '✔️ مفعل ونشط' : '⛔ معطل'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                      <label className="font-bold text-black text-xs flex items-center gap-1.5">
                        <Filter className="w-3.5 h-3.5 text-amber-700" />
                        <span>عدد المخالفات قبل فرض الحظر التلقائي:</span>
                      </label>
                      <p className="text-[10px] text-slate-600">
                        كم مرة يُسمح للعضو بتجاوز الفلتر قبل تطبيق الحظر الفوري:
                      </p>
                      <div className="grid grid-cols-5 gap-1 pt-1">
                        {[2, 3, 5, 7, 10].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setAdvSecForm((prev) => ({ ...prev, autoIpBanThreshold: num }))}
                            className={`py-1.5 rounded-lg font-black text-xs cursor-pointer transition-colors ${
                              advSecForm.autoIpBanThreshold === num
                                ? 'bg-amber-600 text-white ring-2 ring-amber-400'
                                : 'bg-white text-black border border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                      <label className="font-bold text-black text-xs flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-700" />
                        <span>النافذة الزمنية لاحتساب المخالفات:</span>
                      </label>
                      <p className="text-[10px] text-slate-600">
                        تحسب المخالفات إذا وقعت خلال هذه الفترة الزمنية المتتالية:
                      </p>
                      <div className="grid grid-cols-4 gap-1 pt-1">
                        {[
                          { min: 5, label: '5 د' },
                          { min: 10, label: '10 د' },
                          { min: 30, label: '30 د' },
                          { min: 60, label: 'ساعة' }
                        ].map((win) => (
                          <button
                            key={win.min}
                            type="button"
                            onClick={() => setAdvSecForm((prev) => ({ ...prev, autoIpBanWindowMinutes: win.min }))}
                            className={`py-1.5 rounded-lg font-black text-xs cursor-pointer transition-colors ${
                              advSecForm.autoIpBanWindowMinutes === win.min
                                ? 'bg-amber-600 text-white ring-2 ring-amber-400'
                                : 'bg-white text-black border border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {win.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                    <label className="font-bold text-black text-xs flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-amber-700" />
                      <span>مدة حظر الآي بي (IP Ban Duration):</span>
                    </label>
                    <p className="text-[10px] text-slate-600">
                      اختر فترة الحظر التي ستُفرض على عنوان IP تلقائياً عند تجاوز عدد المخالفات:
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {[
                        { mins: 15, label: '15 دقيقة', desc: 'حظر مؤقت سريع' },
                        { mins: 60, label: '1 ساعة (60 دقيقة)', desc: 'تأديبي معتدل' },
                        { mins: 360, label: '6 ساعات', desc: 'تأديبي مشدد' },
                        { mins: 1440, label: '24 ساعة (يوم)', desc: 'حظر كامل اليوم' },
                        { mins: 10080, label: '7 أيام (أسبوع)', desc: 'حظر أسبوعي' },
                        { mins: 0, label: 'حظر نهائي دائم 🚫', desc: 'باند دائم لا ينتهي' }
                      ].map((dur) => (
                        <button
                          key={dur.mins}
                          type="button"
                          onClick={() => setAdvSecForm((prev) => ({ ...prev, autoIpBanDurationMinutes: dur.mins }))}
                          className={`p-2.5 rounded-xl border text-right cursor-pointer transition-all ${
                            advSecForm.autoIpBanDurationMinutes === dur.mins
                              ? 'bg-amber-50 border-amber-500 text-black shadow-sm ring-1 ring-amber-400'
                              : 'bg-white border-slate-200 text-black hover:border-slate-400'
                          }`}
                        >
                          <div className="font-black text-xs text-black">{dur.label}</div>
                          <div className="text-[10px] text-slate-600">{dur.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 space-y-1">
                    <div className="font-bold text-amber-900 text-xs flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                      <span>ملخص آلية الحظر التلقائي الحالية:</span>
                    </div>
                    <p className="text-[11px] text-black leading-relaxed font-sans">
                      {advSecForm.autoIpBanEnabled ? (
                        <>
                          أي عضو أو زائر (من غير طاقم الإدارة) يقوم بكتابة كلمات محظورة{' '}
                          <span className="text-amber-800 font-bold underline">{advSecForm.autoIpBanThreshold} مرات</span> خلال{' '}
                          <span className="text-amber-800 font-bold underline">{advSecForm.autoIpBanWindowMinutes} دقيقة</span>، سيقوم
                          السيرفر تلقائياً بحظر عنوان IP الخاص به{' '}
                          <span className="text-rose-700 font-bold underline">
                            {advSecForm.autoIpBanDurationMinutes === 0
                              ? 'نهائياً'
                              : `لمدة ${advSecForm.autoIpBanDurationMinutes >= 60 ? advSecForm.autoIpBanDurationMinutes / 60 + ' ساعة' : advSecForm.autoIpBanDurationMinutes + ' دقيقة'}`}
                          </span>
                          ، وقطع اتصاله فورياً، وإشعار طاقم الإدارة بالسجل الأمني.
                        </>
                      ) : (
                        <span className="text-slate-600">
                          نظام الحظر التلقائي معطل حالياً. يتم تسجيل تنبيهات الفلتر في السجل الإداري فقط دون اتخاذ إجراء حظر آلي.
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              )}

              {advSecurityTab === 'geo_restrictions' && (
                <div className="space-y-3.5">
                  <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-black text-xs flex items-center gap-1.5 mb-0.5">
                        <Globe className="w-4 h-4 text-indigo-700" />
                        <span>تفعيل تقييد وحجب الوصول الجغرافي:</span>
                      </div>
                      <p className="text-[10px] text-slate-600">
                        تقييد الدخول إلى الدردشة بناءً على الدولة الجغرافية للزائر أو العضو (مع إعفاء تلقائي لحسابات الإدارة)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAdvSecForm((prev) => ({ ...prev, geoRestrictionEnabled: !prev.geoRestrictionEnabled }))}
                      className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all cursor-pointer ${
                        advSecForm.geoRestrictionEnabled
                          ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-300'
                      }`}
                    >
                      {advSecForm.geoRestrictionEnabled ? '✔️ مفعل ونشط' : '⛔ معطل'}
                    </button>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <label className="font-bold text-black text-xs block">
                      نمط التقييد الجغرافي (Mode):
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAdvSecForm((prev) => ({ ...prev, geoRestrictionMode: 'blacklist' }))}
                        className={`p-2.5 rounded-xl border text-right cursor-pointer transition-all ${
                          advSecForm.geoRestrictionMode === 'blacklist'
                            ? 'bg-rose-50 border-rose-500 text-rose-950 shadow-sm ring-1 ring-rose-400'
                            : 'bg-white border-slate-200 text-black hover:border-slate-400'
                        }`}
                      >
                        <div className="font-black text-xs text-rose-800 flex items-center gap-1.5">
                          <span>🚫 قائمة الحظر (Blacklist)</span>
                          {advSecForm.geoRestrictionMode === 'blacklist' && <span>(مفعل)</span>}
                        </div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          حظر ومنع دخول الدول المحددة فقط، والسماح لكافة دول العالم الأخرى بالدخول.
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAdvSecForm((prev) => ({ ...prev, geoRestrictionMode: 'whitelist' }))}
                        className={`p-2.5 rounded-xl border text-right cursor-pointer transition-all ${
                          advSecForm.geoRestrictionMode === 'whitelist'
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950 shadow-sm ring-1 ring-emerald-400'
                            : 'bg-white border-slate-200 text-black hover:border-slate-400'
                        }`}
                      >
                        <div className="font-black text-xs text-emerald-800 flex items-center gap-1.5">
                          <span>✅ قائمة السماح (Whitelist)</span>
                          {advSecForm.geoRestrictionMode === 'whitelist' && <span>(مفعل)</span>}
                        </div>
                        <div className="text-[10px] text-slate-600 mt-0.5">
                          حصر الدخول بالدول المحددة فقط، وحجب ومنع باقي دول العالم بالكامل.
                        </div>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-600">تحديدات سريعة:</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const arabCodes = ALL_COUNTRIES_DATA.filter((c) => c.isArab).map((c) => c.code);
                          setAdvSecForm((prev) => ({
                            ...prev,
                            geoRestrictedCountries: Array.from(new Set([...prev.geoRestrictedCountries, ...arabCodes]))
                          }));
                          showToast('تم تحديد كافة الدول العربية بنجاح 🇸🇦', 'info');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 text-amber-900 border border-slate-300 text-[10px] font-bold cursor-pointer"
                      >
                        🇸🇦 كافة الدول العربية ({ALL_COUNTRIES_DATA.filter((c) => c.isArab).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const gulfCodes = ALL_COUNTRIES_DATA.filter((c) => c.isGulf).map((c) => c.code);
                          setAdvSecForm((prev) => ({
                            ...prev,
                            geoRestrictedCountries: Array.from(new Set([...prev.geoRestrictedCountries, ...gulfCodes]))
                          }));
                          showToast('تم تحديد دول الخليج العربي بنجاح 👑', 'info');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-amber-50 text-amber-900 border border-slate-300 text-[10px] font-bold cursor-pointer"
                      >
                        👑 دول الخليج ({ALL_COUNTRIES_DATA.filter((c) => c.isGulf).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdvSecForm((prev) => ({ ...prev, geoRestrictedCountries: [] }));
                          showToast('تم مسح وتفريغ تحديد الدول', 'info');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold cursor-pointer"
                      >
                        مسح التحديد ✕
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <input
                      type="text"
                      placeholder="بحث عن دولة بالاسم العربي أو الرمز (مثال: السعودية، مصر، اليمن)..."
                      value={countrySearchQuery}
                      onChange={(e) => setCountrySearchQuery(e.target.value)}
                      className="w-full p-2.5 pr-8 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-indigo-500"
                    />
                    <Search className="w-4 h-4 text-slate-500 absolute right-2.5 top-3" />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-black font-bold px-1">
                      <span>
                        قائمة الدول (تم تحديد {advSecForm.geoRestrictedCountries.length} دولة):
                      </span>
                      <span className="text-[10px] text-slate-600">انقر على الدولة لتحديدها أو إلغائها</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto p-1 bg-slate-50 rounded-2xl border border-slate-200">
                      {ALL_COUNTRIES_DATA.filter(
                        (c) =>
                          c.name.toLowerCase().includes(countrySearchQuery.trim().toLowerCase()) ||
                          c.code.toLowerCase().includes(countrySearchQuery.trim().toLowerCase())
                      ).map((country) => {
                        const isSelected = advSecForm.geoRestrictedCountries.includes(country.code);
                        return (
                          <button
                            key={country.code}
                            type="button"
                            onClick={() => {
                              setAdvSecForm((prev) => {
                                const exists = prev.geoRestrictedCountries.includes(country.code);
                                const next = exists
                                  ? prev.geoRestrictedCountries.filter((c) => c !== country.code)
                                  : [...prev.geoRestrictedCountries, country.code];
                                return { ...prev, geoRestrictedCountries: next };
                              });
                            }}
                            className={`p-2 rounded-xl border flex items-center justify-between gap-1.5 text-right transition-all cursor-pointer ${
                              isSelected
                                ? advSecForm.geoRestrictionMode === 'blacklist'
                                  ? 'bg-rose-50 border-rose-500 text-rose-950 ring-1 ring-rose-400'
                                  : 'bg-emerald-50 border-emerald-500 text-emerald-950 ring-1 ring-emerald-400'
                                : 'bg-white border-slate-200 text-black hover:border-slate-400'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-base flex-shrink-0">{country.flag}</span>
                              <div className="min-w-0">
                                <div className="font-bold text-[11px] truncate text-black">{country.name}</div>
                                <div className="text-[9px] text-slate-600 font-mono">{country.code}</div>
                              </div>
                            </div>
                            <div className="flex-shrink-0">
                              {isSelected ? (
                                <span className="w-5 h-5 rounded-full bg-amber-500 text-black flex items-center justify-center text-[10px] font-black">
                                  ✓
                                </span>
                              ) : (
                                <span className="w-5 h-5 rounded-full border border-slate-300 flex items-center justify-center text-[9px] text-slate-500">
                                  +
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-1.5">
                    <label className="font-bold text-black text-xs block">
                      رسالة الحجب المخصصة (Custom Blocked Message):
                    </label>
                    <p className="text-[10px] text-slate-600">
                      الرسالة التحذيرية التي ستظهر للمستخدم المحجوب جغرافياً عند محاولة فتح الدردشة:
                    </p>
                    <textarea
                      rows={2}
                      value={advSecForm.geoBlockedCustomMessage}
                      onChange={(e) => setAdvSecForm((prev) => ({ ...prev, geoBlockedCustomMessage: e.target.value }))}
                      className="w-full p-2.5 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-indigo-500 resize-none leading-relaxed"
                    />
                  </div>

                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-[10px] text-amber-950 leading-relaxed flex items-center gap-2">
                    <Shield className="w-4 h-4 text-amber-700 flex-shrink-0" />
                    <span>
                      <strong>حصانة إدارية تلقائية:</strong> حسابات المدراء (Admin) والسوبر (Super) مستثناة تلقائياً من أي حظر جغرافي لضمان قدرة طاقم الإدارة على الدخول في كافة الأوقات ومن أي دولة.
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setShowAdvancedSecurityModal(false)}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-black border border-slate-300 text-xs font-bold cursor-pointer transition-colors"
              >
                إغلاق
              </button>

              <button
                type="button"
                onClick={() => {
                  onUpdateSecurity(advSecForm);
                  showToast('تم حفظ وتطبيق إعدادات الأمان المتقدمة وحظر الآي بي بنجاح 🛡️⚡', 'success');
                  setShowAdvancedSecurityModal(false);
                }}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-600 via-amber-500 to-amber-600 hover:from-amber-700 hover:to-amber-600 text-white font-black text-xs shadow-lg transition-all cursor-pointer flex items-center gap-2 active:scale-95"
              >
                <Check className="w-4 h-4" />
                <span>حفظ وتطبيق إعدادات الأمان المتقدمة فورياً 💾</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
