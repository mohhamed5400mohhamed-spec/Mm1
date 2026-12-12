import React, { memo, useEffect, useMemo, useState, lazy, Suspense } from 'react';
import {
  Users,
  Eye,
  EyeOff,
  RotateCw,
  Bell,
  Shield,
  ShieldCheck,
  Award,
  AlertTriangle,
  Timer
} from 'lucide-react';
import type { User, RecentLoginEntry } from '../types/chat';
import {
  resolveNameGradientCss,
  resolveReadableNameColor,
  resolveReadableStatusColor,
  type ThemeFullStyle
} from '../constants/themeStyles';
import { DEFAULT_FALCON_CHAT_BANNER } from '../utils/emblemsSystem';
import { DEFAULT_AVATAR_SVG } from '../utils/avatarConstants';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';
import { loadUserPrefs } from '../utils/userPrefsStorage';
import {
  requestNotificationPermission,
  sendTestNotification
} from '../utils/browserNotifications';
import {
  PWAInstallButton,
  SWUpdateBanner,
  OfflineStatusBanner
} from '../utils/pwaPushClient';

const ForgotPasswordRecoveryModal = lazy(() =>
  import('./AccountSecurityModal').then((m) => ({ default: m.ForgotPasswordRecoveryModal }))
);

const falconIcon = DEFAULT_AVATAR_SVG;

export interface RegisteredMemberLoginSummary {
  username: string;
  displayName?: string;
  role: string;
  flag: string;
  flagNumber?: number;
  statusQuote: string;
  statusColor?: string;
  nameColor?: string;
  nameGradient?: string;
  avatarUrl?: string;
  avatarFrame?: string;
  memberBg?: string;
  memberBgAspect?: number;
  profileBg?: string;
  nameBannerUrl?: string;
  giftBadges?: string[];
  royalEntryEnabled?: boolean;
  likes?: number;
  points?: number;
  honorBadge?: string;
  isOnline: boolean;
  currentRoom?: string;
  lastSeen?: number;
  presenceState?: 'online' | 'away' | 'offline';
}

export interface LoginScreenProps {
  curTheme: ThemeFullStyle;
  forcedLogoutInfo: { show: boolean; message: string; timestamp: number } | null;
  onDismissForcedLogout: () => void;
  toast: { message: string; type: 'success' | 'error' | 'info' } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  falconAvatarIcon: string;
  falconChatBanner: string;
  loginBannerReady: boolean;
  pendingOutboxCount: number;
  onlineCount: number;
  activeTab: 'visitor' | 'member' | 'register';
  setActiveTab: (tab: 'visitor' | 'member' | 'register') => void;
  usernameInput: string;
  setUsernameInput: (val: string) => void;
  passwordInput: string;
  setPasswordInput: (val: string) => void;
  loginError: string | null;
  setLoginError: (val: string | null) => void;
  isSubmitting: boolean;
  handleLogin: (e?: React.FormEvent) => void;
  needsAdminSetup: boolean;
  adminClaimPassword: string;
  setAdminClaimPassword: (val: string) => void;
  isClaimingAdmin: boolean;
  adminClaimError: string | null;
  setAdminClaimError: (val: string | null) => void;
  handleClaimAdmin: (e: React.FormEvent) => void;
  canUseGhostLogin: boolean;
  isGhostLogin: boolean;
  setIsGhostLogin: (val: boolean) => void;
  notificationPermission: NotificationPermission | 'unsupported';
  setNotificationPermission: (val: NotificationPermission | 'unsupported') => void;
  loginListTab: 'online' | 'members' | 'recent';
  setLoginListTab: (tab: 'online' | 'members' | 'recent') => void;
  allConnectedUsers: User[];
  allRegisteredMembers: RegisteredMemberLoginSummary[];
  registeredMembersCount: number;
  isLoadingRegisteredMembers: boolean;
  recentLogins: RecentLoginEntry[];
  canViewerSeeUser: (user: User) => boolean;
  isConnected?: boolean;
  marqueeTicker?: string;
  guestsAllowed?: boolean;
  emergencyLockdown?: boolean;
  getUserAvatar: (username?: string, fallbackUrl?: string) => string;
  getUserBanner: (username?: string, fallbackUrl?: string) => string | undefined;
  getUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  getUserFlagNumber: (username?: string, explicitNum?: number) => number | undefined;
  formatAppRelativeTime: (ts?: number) => string;
}

const IGNORED_DEFAULT_QUOTES = new Set([
  'عضو جديد',
  '..',
  'متواجد في شات حسان برو',
  '🦅 إدارة عليا • شات حسان برو',
  '👑 مدير النظام • الإدارة العامة',
  '👑 مدير عام شات حسان برو',
  '🛡️ مشرف سوبر • طاقم الإشراف',
  '🎖️ عضو معتمد في حسان برو',
  '👤 زائر في شات حسان برو'
]);

const isValidLoginQuote = (q?: string) => {
  const trimmed = (q || '').trim();
  return Boolean(trimmed && !IGNORED_DEFAULT_QUOTES.has(trimmed));
};

interface LoginMemberListSectionProps {
  loginListTab: 'online' | 'members' | 'recent';
  setLoginListTab: (tab: 'online' | 'members' | 'recent') => void;
  onlineCount: number;
  allConnectedUsers: User[];
  allRegisteredMembers: RegisteredMemberLoginSummary[];
  registeredMembersCount: number;
  isLoadingRegisteredMembers: boolean;
  recentLogins: RecentLoginEntry[];
  loginBannerReady: boolean;
  canViewerSeeUser: (user: User) => boolean;
  getUserAvatar: (username?: string, fallbackUrl?: string) => string;
  getUserBanner: (username?: string, fallbackUrl?: string) => string | undefined;
  getUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  getUserFlagNumber: (username?: string, explicitNum?: number) => number | undefined;
  formatAppRelativeTime: (ts?: number) => string;
  setUsernameInput: (val: string) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const LoginMemberListSection: React.FC<LoginMemberListSectionProps> = memo(
  ({
    loginListTab,
    setLoginListTab,
    onlineCount,
    allConnectedUsers,
    allRegisteredMembers,
    registeredMembersCount,
    isLoadingRegisteredMembers,
    recentLogins,
    loginBannerReady,
    canViewerSeeUser,
    getUserAvatar,
    getUserBanner,
    getUserDisplayName,
    getUserFlagNumber,
    formatAppRelativeTime,
    setUsernameInput,
    showToast
  }) => {
    const [loginMembersVisibleLimit, setLoginMembersVisibleLimit] = useState<number>(30);
    const [, setRelativeTimeTick] = useState(0);

    useEffect(() => {
      const id = window.setInterval(() => {
        setRelativeTimeTick((prev) => (prev + 1) % 10000);
      }, 30000);
      return () => window.clearInterval(id);
    }, []);

    // O(1) indexed lookup maps instead of O(N*M) linear .find() per member row
    const { regByLowerMap, connectedByLowerMap } = useMemo(() => {
      const regMap = new Map<string, RegisteredMemberLoginSummary>();
      for (let i = 0; i < allRegisteredMembers.length; i++) {
        const m = allRegisteredMembers[i];
        if (m?.username) {
          regMap.set(m.username.trim().toLowerCase(), m);
        }
      }
      const connMap = new Map<string, User>();
      for (let i = 0; i < allConnectedUsers.length; i++) {
        const u = allConnectedUsers[i];
        if (u?.username) {
          connMap.set(u.username.trim().toLowerCase(), u);
        }
      }
      return { regByLowerMap: regMap, connectedByLowerMap: connMap };
    }, [allRegisteredMembers, allConnectedUsers]);

    const getLoginMemberMeta = (
      username: string,
      rawQuote?: string,
      rawStatusColor?: string,
      rawNameColor?: string,
      rawNameGradient?: string
    ) => {
      const cleanLower = (username || '').trim().toLowerCase();
      const regMember = regByLowerMap.get(cleanLower);
      const liveUser = connectedByLowerMap.get(cleanLower);

      let realQuote = '';
      if (isValidLoginQuote(rawQuote)) {
        realQuote = rawQuote!.trim();
      } else if (isValidLoginQuote(regMember?.statusQuote)) {
        realQuote = regMember!.statusQuote!.trim();
      } else if (isValidLoginQuote(liveUser?.statusQuote)) {
        realQuote = liveUser!.statusQuote!.trim();
      }

      const rawResolvedColor = liveUser
        ? liveUser.statusColor
        : regMember
          ? regMember.statusColor
          : rawStatusColor;
      const resolvedStatusColor = resolveReadableStatusColor(rawResolvedColor, true);

      const rawResolvedNameColor = liveUser
        ? liveUser.nameColor
        : regMember
          ? regMember.nameColor
          : rawNameColor;
      const rawResolvedNameGradient = liveUser
        ? liveUser.nameGradient
        : regMember
          ? regMember.nameGradient
          : rawNameGradient;
      const resolvedNameColor = resolveReadableNameColor(rawResolvedNameColor, true);
      const resolvedNameGradient = resolveNameGradientCss(rawResolvedNameGradient);

      const isOnline = Boolean(
        liveUser && (!liveUser.isGhost || canViewerSeeUser(liveUser)) && liveUser.presenceState !== 'offline'
      );
      const isAway = liveUser?.presenceState === 'away';
      const isGhost = Boolean(liveUser?.isGhost);

      return {
        realQuote,
        statusColor: resolvedStatusColor,
        nameColor: resolvedNameColor,
        nameGradient: resolvedNameGradient,
        isOnline,
        isAway,
        isGhost,
        avatarUrl: liveUser?.avatarUrl || regMember?.avatarUrl,
        nameBannerUrl: liveUser?.nameBannerUrl || regMember?.nameBannerUrl,
        flag: liveUser?.flag || regMember?.flag,
        flagNumber: liveUser?.flagNumber || regMember?.flagNumber
      };
    };

    const renderMemberList = () => {
      if (loginListTab === 'online') {
        const displayOnlineUsers = allConnectedUsers.filter(
          (u) => u.presenceState !== 'offline' && canViewerSeeUser(u)
        );
        if (displayOnlineUsers.length === 0) {
          return (
            <div className="p-8 text-center text-slate-400 text-xs font-bold">
              لا يوجد متواجدون حالياً .. كن أول من يدخل! 🦅
            </div>
          );
        }
        return displayOnlineUsers.map((user) => {
          const meta = getLoginMemberMeta(user.username, user.statusQuote, user.statusColor, user.nameColor, user.nameGradient);
          const bannerUrl = loginBannerReady ? getUserBanner(user.username, user.nameBannerUrl || meta.nameBannerUrl) : undefined;
          const rawAvatar = getUserAvatar(user.username, user.avatarUrl || meta.avatarUrl);
          return (
            <div
              key={user.id}
              onClick={() => {
                setUsernameInput(user.username);
                showToast(`تم اختيار: ${user.username} - اضغط دخول للتحدث معه مباشرة`, 'info');
              }}
              className="flex items-center justify-between px-2.5 py-1.5 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="relative flex-shrink-0">
                  <img
                    src={
                      optimizeCloudinaryImageUrl(rawAvatar, {
                        maxWidth: 52,
                        isAvatar: true,
                        quality: 'low'
                      }) || rawAvatar
                    }
                    alt={user.username}
                    loading="lazy"
                    decoding="async"
                    className="w-9 h-9 rounded-lg object-cover border border-slate-300 shadow-2xs"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).src = falconIcon;
                    }}
                  />
                  {meta.isGhost ? (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-blue-500 border-2 border-white shadow-2xs" title="دخول مخفي" />
                  ) : meta.isAway ? (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-400 border-2 border-white shadow-2xs" title="بالخارج" />
                  ) : (
                    <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white shadow-2xs animate-pulse" title="متصل الآن" />
                  )}
                </div>

                <div className="min-w-0 text-right">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {bannerUrl ? (
                      <img
                        src={optimizeCloudinaryImageUrl(bannerUrl, { maxWidth: 150, quality: 'low' }) || bannerUrl}
                        alt={user.username}
                        title={user.username}
                        loading="lazy"
                        decoding="async"
                        className="h-5 max-h-[22px] max-w-[155px] object-contain rounded inline-block"
                      />
                    ) : (
                      <span
                        className="font-bold text-sm text-slate-900 truncate"
                        style={
                          meta.nameGradient
                            ? {
                                backgroundImage: meta.nameGradient,
                                WebkitBackgroundClip: 'text',
                                color: 'transparent',
                                filter: 'drop-shadow(0 0.5px 0.75px rgba(15,23,42,0.45))'
                              }
                            : meta.nameColor
                            ? { color: meta.nameColor }
                            : undefined
                        }
                      >
                        {getUserDisplayName(user.username, user.displayName)}
                      </span>
                    )}
                  </div>

                  {meta.realQuote && (
                    <div
                      className="text-[11px] text-slate-700 font-semibold mt-0.5 truncate max-w-[210px]"
                      style={meta.statusColor ? { color: meta.statusColor } : undefined}
                      title={meta.realQuote}
                    >
                      {meta.realQuote}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
                <span className="text-xl leading-none">{user.flag || meta.flag || '🇸🇦'}</span>
                {getUserFlagNumber(user.username, user.flagNumber ?? meta.flagNumber) && (
                  <span className="text-[9px] font-black text-amber-700 bg-amber-100 border border-amber-300 px-1 py-[1px] rounded leading-none font-mono">
                    #{getUserFlagNumber(user.username, user.flagNumber ?? meta.flagNumber)}
                  </span>
                )}
                <span className="text-[10px] text-slate-500 font-medium leading-none">
                  {formatAppRelativeTime(user.joinedAt || user.lastActiveTime)}
                </span>
              </div>
            </div>
          );
        });
      }

      if (loginListTab === 'members') {
        if (isLoadingRegisteredMembers && allRegisteredMembers.length === 0) {
          return (
            <div className="p-8 text-center text-slate-500 text-xs font-bold">
              جاري تحميل سجل الأعضاء... ⏳
            </div>
          );
        }
        if (allRegisteredMembers.length === 0) {
          return (
            <div className="p-8 text-center text-slate-400 text-xs font-bold">
              لا يوجد أعضاء مسجلين بعد 📜
            </div>
          );
        }
        const visibleLoginMembers = allRegisteredMembers.slice(0, loginMembersVisibleLimit);
        const remainingLoginMembers = Math.max(0, allRegisteredMembers.length - visibleLoginMembers.length);
        return (
          <>
            {visibleLoginMembers.map((member) => {
              const meta = getLoginMemberMeta(member.username, member.statusQuote, member.statusColor, member.nameColor, member.nameGradient);
              const bannerUrl = loginBannerReady ? getUserBanner(member.username, member.nameBannerUrl || meta.nameBannerUrl) : undefined;
              const rawAvatar = getUserAvatar(member.username, member.avatarUrl || meta.avatarUrl);
              return (
                <div
                  key={member.username}
                  onClick={() => {
                    setUsernameInput(member.username);
                    showToast(`تم اختيار العضو: ${member.username} 🦅`, 'info');
                  }}
                  className="flex items-center justify-between px-2.5 py-1.5 hover:bg-indigo-50/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="relative flex-shrink-0">
                      <img
                        src={
                          optimizeCloudinaryImageUrl(rawAvatar, {
                            maxWidth: 52,
                            isAvatar: true,
                            quality: 'low'
                          }) || rawAvatar
                        }
                        alt={member.username}
                        loading="lazy"
                        decoding="async"
                        className="w-9 h-9 rounded-lg object-cover border border-indigo-200 shadow-2xs"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = falconIcon;
                        }}
                      />
                      {meta.isOnline ? (
                        meta.isAway ? (
                          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-400 border-2 border-white shadow-2xs" title="بالخارج" />
                        ) : (
                          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white shadow-2xs" title="متصل الآن" />
                        )
                      ) : (
                        <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-slate-400 border-2 border-white" title="غير متصل" />
                      )}
                    </div>

                    <div className="min-w-0 text-right">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {bannerUrl ? (
                          <img
                            src={optimizeCloudinaryImageUrl(bannerUrl, { maxWidth: 150, quality: 'low' }) || bannerUrl}
                            alt={member.username}
                            title={member.username}
                            loading="lazy"
                            decoding="async"
                            className="h-5 max-h-[22px] max-w-[155px] object-contain rounded inline-block"
                          />
                        ) : (
                          <span
                            className="font-bold text-sm text-slate-900 truncate"
                            style={
                              meta.nameGradient
                                ? {
                                    backgroundImage: meta.nameGradient,
                                    WebkitBackgroundClip: 'text',
                                    color: 'transparent',
                                    filter: 'drop-shadow(0 0.5px 0.75px rgba(15,23,42,0.45))'
                                  }
                                : meta.nameColor
                                ? { color: meta.nameColor }
                                : undefined
                            }
                          >
                            {getUserDisplayName(member.username, member.displayName)}
                          </span>
                        )}
                      </div>

                      {meta.realQuote && (
                        <div
                          className="text-[11px] text-slate-700 font-semibold mt-0.5 truncate max-w-[210px]"
                          style={meta.statusColor ? { color: meta.statusColor } : undefined}
                          title={meta.realQuote}
                        >
                          {meta.realQuote}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
                    <span className="text-xl leading-none">{member.flag || meta.flag || '🇸🇦'}</span>
                    {getUserFlagNumber(member.username, member.flagNumber ?? meta.flagNumber) && (
                      <span className="text-[9px] font-black text-amber-700 bg-amber-100 border border-amber-300 px-1 py-[1px] rounded leading-none font-mono">
                        #{getUserFlagNumber(member.username, member.flagNumber ?? meta.flagNumber)}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500 font-medium leading-none">
                      {meta.isOnline ? 'الآن' : formatAppRelativeTime(member.lastSeen)}
                    </span>
                  </div>
                </div>
              );
            })}
            {remainingLoginMembers > 0 && (
              <div className="p-2 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setLoginMembersVisibleLimit((prev) => prev + 30)}
                  className="w-full min-h-[44px] py-2 px-3 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  عرض المزيد من الأعضاء ({remainingLoginMembers} عضو متبقي)
                </button>
              </div>
            )}
          </>
        );
      }

      // loginListTab === 'recent'
      if (recentLogins.length === 0) {
        return (
          <div className="p-8 text-center text-slate-500 text-xs font-bold">
            لا يوجد سجل دخول سابق بعد 📜
          </div>
        );
      }

      return recentLogins.map((entry, idx) => {
        const meta = getLoginMemberMeta(entry.username, entry.statusQuote, entry.statusColor, entry.nameColor, entry.nameGradient);
        const bannerUrl = loginBannerReady ? getUserBanner(entry.username, entry.nameBannerUrl || meta.nameBannerUrl) : undefined;
        const rawAvatar = getUserAvatar(entry.username, entry.avatar || entry.avatarUrl || meta.avatarUrl);
        return (
          <div
            key={`${entry.username}-${entry.timestamp}-${idx}`}
            onClick={() => {
              setUsernameInput(entry.username);
              showToast(`تم اختيار: ${entry.username} من آخر المسجلين 🦅`, 'info');
            }}
            className="flex items-center justify-between px-2.5 py-1.5 hover:bg-amber-50/60 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="relative flex-shrink-0">
                <img
                  src={
                    optimizeCloudinaryImageUrl(rawAvatar, {
                      maxWidth: 52,
                      isAvatar: true,
                      quality: 'low'
                    }) || rawAvatar
                  }
                  alt={entry.username}
                  loading="lazy"
                  decoding="async"
                  className="w-9 h-9 rounded-lg object-cover border border-amber-300 shadow-2xs"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).src = falconIcon;
                  }}
                />
                {meta.isOnline ? (
                  <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white shadow-2xs" title="متصل الآن" />
                ) : (
                  <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-slate-400 border-2 border-white" title="غير متصل" />
                )}
              </div>

              <div className="min-w-0 text-right">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {bannerUrl ? (
                    <img
                      src={optimizeCloudinaryImageUrl(bannerUrl, { maxWidth: 150, quality: 'low' }) || bannerUrl}
                      alt={entry.username}
                      title={entry.username}
                      loading="lazy"
                      decoding="async"
                      className="h-5 max-h-[22px] max-w-[155px] object-contain rounded inline-block"
                    />
                  ) : (
                    <span
                      className="font-bold text-sm text-slate-900 truncate"
                      style={
                        meta.nameGradient
                          ? {
                              backgroundImage: meta.nameGradient,
                              WebkitBackgroundClip: 'text',
                              color: 'transparent',
                              filter: 'drop-shadow(0 0.5px 0.75px rgba(15,23,42,0.45))'
                            }
                          : meta.nameColor
                          ? { color: meta.nameColor }
                          : undefined
                      }
                    >
                      {getUserDisplayName(entry.username, entry.displayName)}
                    </span>
                  )}
                </div>

                {meta.realQuote && (
                  <div
                    className="text-[11px] text-slate-700 font-semibold mt-0.5 truncate max-w-[210px]"
                    style={meta.statusColor ? { color: meta.statusColor } : undefined}
                    title={meta.realQuote}
                  >
                    {meta.realQuote}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
              <span className="text-xl leading-none">{entry.flag || meta.flag || '🇾🇪'}</span>
              {getUserFlagNumber(entry.username, entry.flagNumber ?? meta.flagNumber) && (
                <span className="text-[9px] font-black text-amber-700 bg-amber-100 border border-amber-300 px-1 py-[1px] rounded leading-none font-mono">
                  #{getUserFlagNumber(entry.username, entry.flagNumber ?? meta.flagNumber)}
                </span>
              )}
              <span className="text-[10px] text-slate-500 font-medium leading-none" title={entry.time || undefined}>
                {formatAppRelativeTime(entry.timestamp)}
              </span>
            </div>
          </div>
        );
      });
    };

    return (
      <>
        {/* Subheader Switcher */}
        <div className="flex items-center justify-between bg-[#261f18] border-b border-[#4d4036] text-white px-2 py-1 text-[11px] font-bold gap-1 overflow-x-auto no-scrollbar shrink-0">
          <div className="flex items-center gap-1.5 w-full">
            <button
              type="button"
              onClick={() => setLoginListTab('online')}
              className={`flex-1 py-1 px-2 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                loginListTab === 'online'
                  ? 'bg-[#48a942] text-white shadow-xs font-black'
                  : 'bg-white/10 text-slate-300 hover:bg-white/20'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>المتصلون</span>
              <span className="bg-black/30 px-1.5 py-0.2 rounded-full text-[10px]">{onlineCount}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setLoginListTab('members');
                setLoginMembersVisibleLimit(30);
              }}
              className={`flex-1 py-1 px-2 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                loginListTab === 'members'
                  ? 'bg-indigo-600 text-white shadow-xs font-black ring-1 ring-indigo-400'
                  : 'bg-white/10 text-slate-300 hover:bg-white/20'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>الأعضاء</span>
              <span className="bg-black/30 px-1.5 py-0.2 rounded-full text-[10px]">{registeredMembersCount || allRegisteredMembers.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setLoginListTab('recent')}
              className={`flex-1 py-1 px-2 rounded-md text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                loginListTab === 'recent'
                  ? 'bg-amber-600 text-white shadow-xs font-black ring-1 ring-amber-400'
                  : 'bg-white/10 text-slate-300 hover:bg-white/20'
              }`}
            >
              <Timer className="w-3.5 h-3.5" />
              <span>آخر 10</span>
              <span className="bg-black/30 px-1.5 py-0.2 rounded-full text-[10px]">{recentLogins.length}</span>
            </button>
          </div>
        </div>

        {/* Members List */}
        <div className="flex-1 bg-white text-slate-800 divide-y divide-slate-200 overflow-y-auto modal-scroll-container overscroll-contain">
          {renderMemberList()}
        </div>
      </>
    );
  }
);
LoginMemberListSection.displayName = 'LoginMemberListSection';

export const LoginScreen: React.FC<LoginScreenProps> = memo(({
  curTheme,
  forcedLogoutInfo,
  onDismissForcedLogout,
  toast,
  showToast,
  falconAvatarIcon,
  falconChatBanner,
  loginBannerReady,
  pendingOutboxCount,
  onlineCount,
  activeTab,
  setActiveTab,
  usernameInput,
  setUsernameInput,
  passwordInput,
  setPasswordInput,
  loginError,
  setLoginError,
  isSubmitting,
  handleLogin,
  needsAdminSetup,
  adminClaimPassword,
  setAdminClaimPassword,
  isClaimingAdmin,
  adminClaimError,
  setAdminClaimError,
  handleClaimAdmin,
  canUseGhostLogin,
  isGhostLogin,
  setIsGhostLogin,
  notificationPermission,
  setNotificationPermission,
  loginListTab,
  setLoginListTab,
  allConnectedUsers,
  allRegisteredMembers,
  registeredMembersCount,
  isLoadingRegisteredMembers,
  recentLogins,
  canViewerSeeUser,
  isConnected = true,
  marqueeTicker,
  guestsAllowed = true,
  emergencyLockdown = false,
  getUserAvatar,
  getUserBanner,
  getUserDisplayName,
  getUserFlagNumber,
  formatAppRelativeTime
}) => {
  const [showPassword, setShowPassword] = useState(false);
  const [showAdminClaimPassword, setShowAdminClaimPassword] = useState(false);
  const [showForgotPasswordModal, setShowForgotPasswordModal] = useState(false);

  return (
    <div
      style={{
        height: 'var(--app-height, 100dvh)',
        minHeight: 'var(--app-height, 100dvh)'
      }}
      className={`w-full ${curTheme.appBg || 'bg-[#070b13]'} ${curTheme.appText || 'text-[#e2e8f0]'} flex flex-col items-center justify-start antialiased font-sans select-text overflow-y-auto no-horizontal-overflow`}
    >
      {/* Strict Single Session Force-Logout Modal on Login Screen */}
      {forcedLogoutInfo?.show && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in" dir="rtl">
          <div className="bg-[#18110b] border-2 border-amber-500 rounded-2xl w-full max-w-sm p-4 text-center shadow-2xl space-y-3.5 text-white animate-in zoom-in-95">
            <div className="w-14 h-14 rounded-full bg-amber-500/20 text-amber-400 border-2 border-amber-500/50 flex items-center justify-center mx-auto animate-bounce">
              <AlertTriangle className="w-7 h-7 text-amber-400" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-black text-amber-300">⚠️ تم إنهاء هذه الجلسة</h3>
              <p className="text-xs text-slate-300 leading-relaxed font-medium">
                {forcedLogoutInfo.message ||
                  'تم تسجيل الدخول إلى حسابك من متصفح أو جهاز آخر. وحرصاً على أمان العضوية ومنع التكرار، تم إنهاء هذه الجلسة القديمة فوراً واعتماد الجلسة الجديدة.'}
              </p>
            </div>
            <div className="p-2.5 bg-amber-950/50 border border-amber-500/30 rounded-xl text-[11px] text-amber-200/90 text-right space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-amber-300">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>سياسة الحماية والجلسة الواحدة:</span>
              </div>
              <div>⚠ لا يُسمح بتواجد نفس العضو في أكثر من صفحة أو جهاز معاً.</div>
              <div>• إذا أردت استخدام هذا الجهاز مجدداً، يمكنك تسجيل الدخول وسيتم اعتماد هذه الجلسة وطرد الأخرى تلقائياً.</div>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={onDismissForcedLogout}
                className="w-full py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black rounded-xl text-xs shadow-lg transition-transform active:scale-95 cursor-pointer"
              >
                حسنًا، فهمت ✔️
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-emerald-900/90 border border-emerald-500 text-white rounded-lg shadow-xl text-xs font-bold animate-bounce">
          {toast.message}
        </div>
      )}

      {/* Responsive Device Frame Container */}
      <div className={`w-full max-w-md sm:max-w-lg ${curTheme.cardBg || 'bg-[#0d131f]'} min-h-full border-x ${curTheme.cardBorder || 'border-[#1e293b]'} shadow-2xl flex flex-col no-horizontal-overflow`}>
        {/* Top Header */}
        <header className={`${curTheme.headerBg || 'bg-[#241a12]'} border-b ${curTheme.headerBorder || 'border-[#3e2c1c]'} px-2 py-1 flex items-center justify-between gap-1.5 shrink-0`}>
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <img
              src={falconAvatarIcon || falconIcon}
              alt="شات حسان برو"
              className="w-5 h-5 sm:w-6 sm:h-6 rounded-full border border-amber-500 shadow-sm object-cover shrink-0"
            />
            <span className={`text-[11px] sm:text-xs font-bold ${curTheme.headerAccent || 'text-amber-200'} tracking-wide truncate`}>
              شات حسان برو | للجوال
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                isConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
              title={isConnected ? 'التحديث اللحظي متصل' : 'جاري إعادة الاتصال بالتحديث اللحظي...'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-ping'
                }`}
              />
              <span>{isConnected ? 'مباشر' : 'يتصل...'}</span>
            </span>
            <PWAInstallButton compact />
            <button
              onClick={() => window.location.reload()}
              className="w-5 h-5 rounded-md bg-[#32ba51] hover:bg-emerald-600 text-white flex items-center justify-center shadow transition-all cursor-pointer"
              title="تحديث"
            >
              <RotateCw className="w-3 h-3" />
            </button>
          </div>
        </header>
        <OfflineStatusBanner queuedCount={pendingOutboxCount} />
        <SWUpdateBanner />

        {/* Banner */}
        <div className="relative w-full min-h-[168px] sm:min-h-[196px] overflow-hidden border-b border-[#2e261d] bg-gradient-to-br from-[#241a12] via-[#362517] to-[#120d09] flex items-center justify-center text-right shrink-0">
          {loginBannerReady && falconChatBanner?.trim() ? (
            <img
              src={optimizeCloudinaryImageUrl(falconChatBanner.trim(), { maxWidth: 340, quality: 'low' }) || falconChatBanner.trim()}
              alt="شات حسان برو"
              referrerPolicy="no-referrer"
              className="w-full h-auto max-h-64 object-contain block"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = DEFAULT_FALCON_CHAT_BANNER;
              }}
            />
          ) : null}
          <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2 pointer-events-none">
            <div className="text-amber-300 font-black text-base drop-shadow-md flex items-center justify-between leading-tight">
              <span>شات حسان برو 🦅</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-200 font-mono">
                {onlineCount} متصل
              </span>
            </div>
            <div className="text-[10px] text-amber-100/90 font-medium flex items-center justify-between gap-2 mt-0.5">
              <span className="truncate">🏆 مسابقات • 🛡️ ترقيات • 🎆 فعاليات</span>
              <span className="text-slate-300 font-mono shrink-0">hassan-pro.com</span>
            </div>
          </div>
        </div>

        {/* Live Marquee Announcement Ticker */}
        {marqueeTicker?.trim() && (
          <div className="bg-[#1b140e] border-b border-amber-500/30 px-2.5 py-1 text-[11px] font-bold text-amber-200 flex items-center gap-1.5 shrink-0 overflow-hidden">
            <span className="text-[9.5px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1.5 py-0.2 rounded font-black shrink-0">
              🦅 إعلان
            </span>
            <span className="truncate">{marqueeTicker.trim()}</span>
          </div>
        )}

        {/* 3 Entry Tabs (دخول الزوار | دخول الاعضاء | تسجيل عضويه) */}
        <div className="grid grid-cols-3 bg-[#111827] border-b border-[#1f2937] text-[11px] font-bold text-center shrink-0">
          <button
            onClick={() => {
              setActiveTab('visitor');
              setUsernameInput('');
              setPasswordInput('');
              setLoginError(null);
            }}
            className={`py-2 flex items-center justify-center gap-1 transition-all cursor-pointer ${
              activeTab === 'visitor'
                ? 'bg-white text-indigo-700 border-b-2 border-indigo-600 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>دخول الزوار</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('member');
              const lastUser = loadUserPrefs().username || '';
              if (lastUser) setUsernameInput(lastUser);
              setLoginError(null);
            }}
            className={`py-2 flex items-center justify-center gap-1 transition-all cursor-pointer ${
              activeTab === 'member'
                ? 'bg-white text-indigo-700 border-b-2 border-indigo-600 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>دخول الاعضاء</span>
          </button>

          <button
            onClick={() => {
              setActiveTab('register');
              setUsernameInput('');
              setPasswordInput('');
              setLoginError(null);
            }}
            className={`py-2 flex items-center justify-center gap-1 transition-all cursor-pointer ${
              activeTab === 'register'
                ? 'bg-white text-indigo-700 border-b-2 border-indigo-600 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            <span>تسجيل عضويه</span>
          </button>
        </div>

        {/* Login Form */}
        <div className="p-2.5 sm:p-3 bg-white text-slate-900 border-b border-slate-300 shadow-inner shrink-0">
          {emergencyLockdown && (
            <div className="mb-2 p-2 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 text-[11px] font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>🔒 وضع الطوارئ الإداري مفعل حالياً — الدخول محصور بالإدارة والمشرفين.</span>
            </div>
          )}
          {!guestsAllowed && activeTab === 'visitor' && (
            <div className="mb-2 p-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>تم إيقاف دخول الزوار مؤقتاً بقرار إداري. يرجى تسجيل عضوية أو الدخول بحساب مسجل.</span>
            </div>
          )}
          {needsAdminSetup && (
            <div className="mb-2.5 p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-slate-900 shadow-xs">
              <div className="flex items-center gap-1.5 text-amber-900 font-black text-xs mb-1">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <span>التهيئة الأولية لحساب الإدارة الأعلى (admin)</span>
              </div>
              <p className="text-[11px] text-amber-800/90 leading-snug mb-2">
                لحماية التطبيق، حساب الإدارة غير مُفعّل بكلمة مرور افتراضية. أنشئ كلمة مرور قوية لحساب <span className="font-black">admin</span> لمرة واحدة:
              </p>
              {adminClaimError && (
                <div className="mb-1.5 p-1.5 bg-rose-100 border border-rose-300 text-rose-700 text-[10px] rounded font-bold">
                  {adminClaimError}
                </div>
              )}
              <form onSubmit={handleClaimAdmin} className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type={showAdminClaimPassword ? 'text' : 'password'}
                    value={adminClaimPassword}
                    onChange={(e) => {
                      setAdminClaimPassword(e.target.value);
                      if (adminClaimError) setAdminClaimError(null);
                    }}
                    placeholder="كلمة مرور الإدارة الجديدة (6+ أحرف)..."
                    minLength={6}
                    required
                    autoComplete="new-password"
                    className="w-full px-2.5 py-1.5 pl-8 border border-amber-300 bg-white rounded text-slate-900 placeholder-slate-400 text-xs font-semibold outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminClaimPassword((v) => !v)}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                  >
                    {showAdminClaimPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isClaimingAdmin}
                  className="h-[32px] px-3 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold text-xs rounded shadow cursor-pointer shrink-0"
                >
                  {isClaimingAdmin ? 'جاري...' : 'تعيين وتأمين'}
                </button>
              </form>
            </div>
          )}

          {loginError && (
            <div className="mb-2 p-1.5 bg-rose-100 border border-rose-300 text-rose-700 text-[11px] rounded font-bold">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-2">
            <div>
              <input
                type="text"
                value={usernameInput}
                onChange={(e) => {
                  setUsernameInput(e.target.value);
                  if (loginError) setLoginError(null);
                }}
                placeholder={
                  activeTab === 'member'
                    ? 'الاسم الأصلي للعضوية (للدخول)...'
                    : activeTab === 'register'
                    ? 'اسم العضوية الأصلي (يبقى ثابتاً للدخول)...'
                    : 'اسم المستخدم...'
                }
                maxLength={30}
                required
                autoComplete="off"
                className={`w-full px-2.5 py-1.5 border ${curTheme.fieldBorder || 'border-slate-400'} ${curTheme.fieldBg || 'bg-white'} rounded ${curTheme.fieldText || 'text-slate-900'} ${curTheme.fieldPlaceholder || 'placeholder-slate-400'} text-xs sm:text-sm font-semibold outline-none ${curTheme.fieldFocus || 'focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'} transition-all`}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (loginError) setLoginError(null);
                  }}
                  placeholder={activeTab === 'visitor' ? 'رمز أو كلمة مرور (اختياري)' : 'كلمة المرور...'}
                  autoComplete={activeTab === 'register' ? 'new-password' : 'current-password'}
                  className={`w-full px-2.5 py-1.5 pl-8 border ${curTheme.fieldBorder || 'border-slate-400'} ${curTheme.fieldBg || 'bg-white'} rounded ${curTheme.fieldText || 'text-slate-900'} ${curTheme.fieldPlaceholder || 'placeholder-slate-400'} text-xs sm:text-sm font-semibold outline-none ${curTheme.fieldFocus || 'focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600'} transition-all`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              {canUseGhostLogin && (
                <button
                  type="button"
                  onClick={() => setIsGhostLogin(!isGhostLogin)}
                  className={`h-[34px] px-2 rounded border text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer select-none shrink-0 ${
                    isGhostLogin
                      ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 border-amber-600 shadow-sm ring-1 ring-amber-400/50'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                  }`}
                  title="تفعيل الدخول المخفي (الدخول دون إشعار ودون الظهور بالمتواجدين للعامة)"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded flex items-center justify-center text-[9px] font-black border transition-all ${
                      isGhostLogin
                        ? 'bg-slate-950 text-amber-400 border-slate-950'
                        : 'border-slate-400 bg-white text-transparent'
                    }`}
                  >
                    {isGhostLogin ? '✓' : ''}
                  </span>
                  <span>مخفي</span>
                </button>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className={`h-[34px] px-4 ${curTheme.primaryBtn || 'bg-[#2d251f] hover:bg-[#1f1915] text-amber-200'} font-bold text-xs sm:text-sm rounded shadow cursor-pointer active:scale-95 transition-all shrink-0`}
              >
                {isSubmitting ? 'جاري...' : 'دخول'}
              </button>
            </div>

            {notificationPermission === 'default' && (
              <div className="flex items-center justify-between text-[10px] px-2 py-0.5 text-slate-600 bg-slate-50/80 rounded border border-slate-200">
                <span className="flex items-center gap-1 font-semibold text-slate-700">
                  <Bell className="w-3 h-3 text-amber-600" />
                  <span>تفعيل تنبيهات الرسائل:</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    requestNotificationPermission().then((perm) => {
                      setNotificationPermission(perm);
                      if (perm === 'granted') {
                        showToast('تم تفعيل إشعارات المتصفح بنجاح! سيتم ربطها تلقائياً عند دخولك 🔔', 'success');
                        sendTestNotification().catch(() => {});
                      }
                    });
                  }}
                  className="text-amber-800 bg-amber-200/80 hover:bg-amber-300 px-2 py-0.5 rounded font-bold transition-colors cursor-pointer text-[10px] flex items-center gap-1 shadow-2xs"
                >
                  <span>تفعيل الآن</span>
                </button>
              </div>
            )}

            {activeTab === 'member' && (
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowForgotPasswordModal(true)}
                  className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                >
                  نسيت كلمة المرور؟ استعادة بسؤال الأمان
                </button>
              </div>
            )}
          </form>
          <Suspense fallback={null}>
            <ForgotPasswordRecoveryModal
              isOpen={showForgotPasswordModal}
              onClose={() => setShowForgotPasswordModal(false)}
              initialUsername={usernameInput}
            />
          </Suspense>
        </div>

        <LoginMemberListSection
          loginListTab={loginListTab}
          setLoginListTab={setLoginListTab}
          onlineCount={onlineCount}
          allConnectedUsers={allConnectedUsers}
          allRegisteredMembers={allRegisteredMembers}
          registeredMembersCount={registeredMembersCount}
          isLoadingRegisteredMembers={isLoadingRegisteredMembers}
          recentLogins={recentLogins}
          loginBannerReady={loginBannerReady}
          canViewerSeeUser={canViewerSeeUser}
          getUserAvatar={getUserAvatar}
          getUserBanner={getUserBanner}
          getUserDisplayName={getUserDisplayName}
          getUserFlagNumber={getUserFlagNumber}
          formatAppRelativeTime={formatAppRelativeTime}
          setUsernameInput={setUsernameInput}
          showToast={showToast}
        />

        {/* Footer */}
        <div className="p-3 bg-[#111827] text-slate-400 border-t border-[#1f2937] flex items-center justify-center text-xs">
          <span className="text-[11px] text-slate-400 font-semibold">
            Copyright © 2026 شات حسان برو للجوال • جميع الحقوق محفوظة
          </span>
        </div>
      </div>
    </div>
  );
});
LoginScreen.displayName = 'LoginScreen';
