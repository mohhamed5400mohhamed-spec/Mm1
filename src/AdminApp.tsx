import React, { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  Shield,
  Lock,
  ArrowRight,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  Eye,
  EyeOff
} from 'lucide-react';
import {
  AdminControlSuite,
  type User as AdminSuiteUser,
  type LikesThresholdSettings,
  type ServerSecuritySettings,
  type MessageRetentionLimits,
  type StaffMemo,
  type BannedRecord,
  type MutedRecord,
  type FilterAlertItem,
  type RegisteredMemberItem,
  type ChatRoom,
  type MonitorEvent
} from './components/AdminControlSuite';
import type { RoomStatData } from './components/RoomStatsPieChart';
import type { RoleDefinition, ChatQualitySettings, WaitingRoomUserItem } from './types/chat';
import type { ChatShortcut } from './utils/chatShortcuts';
import type { CustomThemePreset } from './constants/themeStyles';
import {
  DEFAULT_EMBLEMS_CONFIG,
  DEFAULT_FALCON_CHAT_BANNER,
  DEFAULT_FALCON_AVATAR_ICON,
  type EmblemsConfig
} from './utils/emblemsSystem';
import {
  DEFAULT_CHAT_QUALITY_SETTINGS,
  setServerChatQualitySettings
} from './utils/networkQualityEngine';
import { generateDeviceFingerprint, detectIncognitoMode } from './utils/countryDetect';
import { loadUserPrefs, saveUserPrefs, clearSessionUserPrefs } from './utils/userPrefsStorage';
import { evaluateRolePermission, DEFAULT_ROLES_CONFIG } from './utils/permissions';
import { getRoleBadge } from './components/admin/adminUtils';

interface RoomSettingsPayload {
  isChatLocked: boolean;
  slowModeSeconds: number;
  isVoiceLocked: boolean;
  showDeletedNotice?: boolean;
  pinnedTopic?: string;
  welcomeMessage?: string;
  welcomeEnabled?: boolean;
}

interface GlobalAppearancePayload {
  customThemes?: CustomThemePreset[];
  fontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
  bannerUrl?: string;
  logoUrl?: string;
  memberBannerScale?: number;
  memberAvatarScale?: number;
}

interface AdminConfigSyncPayload {
  rooms?: ChatRoom[];
  roomStats?: RoomStatData[];
  roomSettings?: RoomSettingsPayload;
  rolesConfig?: RoleDefinition[];
  rolePermissions?: Record<string, Record<string, boolean>>;
  shortcuts?: ChatShortcut[];
  likesSettings?: LikesThresholdSettings;
  messageRetentionLimits?: MessageRetentionLimits;
  generalWelcome?: { enabled: boolean; message: string; title: string };
  serverSecurity?: Partial<ServerSecuritySettings>;
  emblemsConfig?: EmblemsConfig;
  globalAppearance?: GlobalAppearancePayload;
  chatQualitySettings?: ChatQualitySettings;
}

interface InitialRosterAdminPayload extends AdminConfigSyncPayload {
  users?: AdminSuiteUser[];
  needsAdminSetup?: boolean;
  registeredMembersCount?: number;
}

interface AdminInitialDataPayload {
  bannedList?: BannedRecord[];
  mutedList?: MutedRecord[];
  serverSecurity?: Partial<ServerSecuritySettings>;
  staffMemos?: StaffMemo[];
  filterAlerts?: FilterAlertItem[];
  monitoredWords?: string[];
  rolePermissions?: Record<string, Record<string, boolean>>;
  rolesConfig?: RoleDefinition[];
  monitorLogs?: MonitorEvent[];
  messageRetentionLimits?: MessageRetentionLimits;
  registeredMembersCount?: number;
}

type AdminTabId =
  | 'moderation'
  | 'roomControls'
  | 'security'
  | 'bans'
  | 'broadcast'
  | 'stats'
  | 'memos'
  | 'words'
  | 'shortcuts'
  | 'logs'
  | 'matrix'
  | 'welcome'
  | 'emblems'
  | 'colors'
  | 'bots'
  | 'quality';

const VALID_ADMIN_TABS = new Set<string>([
  'moderation',
  'roomControls',
  'security',
  'bans',
  'broadcast',
  'stats',
  'memos',
  'words',
  'shortcuts',
  'logs',
  'matrix',
  'welcome',
  'emblems',
  'colors',
  'bots',
  'quality'
]);

export default function AdminApp() {
  const [socket] = useState<Socket>(() => {
    const envServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
    const remoteServerUrl =
      envServerUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(envServerUrl)
        ? envServerUrl
        : undefined;
    const opts = {
      autoConnect: false,
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 400,
      reconnectionDelayMax: 2000,
      transports: ['websocket', 'polling']
    };
    return remoteServerUrl ? io(remoteServerUrl, opts) : io(opts);
  });
  const [isConnected, setIsConnected] = useState(false);
  const [isRestoring, setIsRestoring] = useState(true);
  const initialIsRestoringRef = useRef(isRestoring);
  const [currentUser, setCurrentUser] = useState<AdminSuiteUser | null>(null);
  const [authError, setAuthError] = useState('');
  const [loginUsername, setLoginUsername] = useState(() => loadUserPrefs().username || '');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [adminClaimPassword, setAdminClaimPassword] = useState('');
  const [showAdminClaimPassword, setShowAdminClaimPassword] = useState(false);
  const [isClaimingAdmin, setIsClaimingAdmin] = useState(false);
  const [adminClaimError, setAdminClaimError] = useState('');

  // Admin panel data states
  const [rosterUsers, setRosterUsers] = useState<AdminSuiteUser[]>([]);
  const [allRegisteredMembers, setAllRegisteredMembers] = useState<RegisteredMemberItem[]>([]);
  const [registeredMembersCount, setRegisteredMembersCount] = useState<number>(0);
  const regMembersVersionRef = useRef<string | undefined>(undefined);
  const loadedTabsRef = useRef<Set<string>>(new Set());
  const [roomsList, setRoomsList] = useState<ChatRoom[]>([]);
  const [roomStatsData, setRoomStatsData] = useState<RoomStatData[]>([]);
  const [bannedList, setBannedList] = useState<BannedRecord[]>([]);
  const [mutedList, setMutedList] = useState<MutedRecord[]>([]);
  const [roomSettings, setRoomSettings] = useState<{
    isChatLocked: boolean;
    slowModeSeconds: number;
    isVoiceLocked: boolean;
    showDeletedNotice?: boolean;
    pinnedTopic?: string;
    welcomeMessage?: string;
    welcomeEnabled?: boolean;
  }>({ isChatLocked: false, slowModeSeconds: 0, isVoiceLocked: false });
  const [serverSecurity, setServerSecurity] = useState<ServerSecuritySettings>({
    emergencyLockdown: false,
    guestsAllowed: true,
    blockExternalLinks: false,
    floodControlRate: 20,
    marqueeTicker: ''
  });
  const [staffMemos, setStaffMemos] = useState<StaffMemo[]>([]);
  const [monitorLogs, setMonitorLogs] = useState<MonitorEvent[]>([]);
  const [monitoredWordsList, setMonitoredWordsList] = useState<string[]>([]);
  const [filterAlertsList, setFilterAlertsList] = useState<FilterAlertItem[]>([]);
  const [shortcuts, setShortcuts] = useState<ChatShortcut[]>([]);
  const [rolesConfig, setRolesConfig] = useState<RoleDefinition[]>(DEFAULT_ROLES_CONFIG);
    const [rolePermissions, setRolePermissions] = useState<Record<string, Record<string, boolean>>>({});
  const [likesSettings, setLikesSettings] = useState<LikesThresholdSettings>({
    roomTextLikes: 0,
    roomMediaLikes: 0,
    wallTextLikes: 0,
    wallMediaLikes: 0,
    pmTextLikes: 0,
    pmMediaLikes: 0,
    micLikes: 0,
    callLikes: 0
  });
  const [messageRetentionLimits, setMessageRetentionLimits] = useState<MessageRetentionLimits>({
    roomMaxMessages: 200,
    wallMaxPosts: 100,
    privateMaxMessages: 100,
    ephemeralRoomsMode: true,
    ephemeralPrivateMode: true
  });
  const [generalWelcome, setGeneralWelcome] = useState<{ enabled: boolean; message: string; title: string }>({
    enabled: true,
    title: 'إدارة حسان برو 🦅',
    message: ''
  });
  const [customThemes, setCustomThemes] = useState<CustomThemePreset[]>([]);
  const [chatFontWeight, setChatFontWeight] = useState<'thin' | 'normal' | 'default' | 'bold' | 'black'>('default');
  const [memberBannerScale, setMemberBannerScale] = useState<number>(100);
  const [memberAvatarScale, setMemberAvatarScale] = useState<number>(100);
  const [emblemsConfig, setEmblemsConfig] = useState<EmblemsConfig>(DEFAULT_EMBLEMS_CONFIG);
  const [falconChatBanner, setFalconChatBanner] = useState<string>(DEFAULT_FALCON_CHAT_BANNER);
  const [falconAvatarIcon, setFalconAvatarIcon] = useState<string>(DEFAULT_FALCON_AVATAR_ICON);
  const [chatQualitySettings, setChatQualitySettings] = useState<ChatQualitySettings>(DEFAULT_CHAT_QUALITY_SETTINGS);
  const [waitingRoomUsers, setWaitingRoomUsers] = useState<WaitingRoomUserItem[]>([]);

  const [initialTab] = useState<AdminTabId>(() => {
    try {
      const fromSession = sessionStorage.getItem('hassan_admin_initial_tab') || '';
      if (VALID_ADMIN_TABS.has(fromSession)) {
        sessionStorage.removeItem('hassan_admin_initial_tab');
        return fromSession as AdminTabId;
      }
      const params = new URLSearchParams(window.location.search);
      const qTab = params.get('tab') || '';
      if (VALID_ADMIN_TABS.has(qTab)) return qTab as AdminTabId;
    } catch {}
    return 'moderation';
  });
  const activeTabRef = useRef<AdminTabId>(initialTab);

  const [initialThemeToEdit] = useState<string | undefined>(() => {
    try {
      const val = sessionStorage.getItem('hassan_admin_initial_theme') || undefined;
      if (val) sessionStorage.removeItem('hassan_admin_initial_theme');
      const params = new URLSearchParams(window.location.search);
      const qTheme = params.get('theme') || undefined;
      return val || qTheme;
    } catch {
      return undefined;
    }
  });

  const [isOpenedFromChat] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('from') === 'chat';
    } catch {
      return false;
    }
  });

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = React.useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  const rolesConfigRef = useRef<RoleDefinition[]>(rolesConfig);
  const rolePermissionsRef = useRef<Record<string, Record<string, boolean>>>(rolePermissions);
  const currentUserRoomRef = useRef<string>('');
  useEffect(() => {
    rolesConfigRef.current = rolesConfig;
  }, [rolesConfig]);
  useEffect(() => {
    rolePermissionsRef.current = rolePermissions;
  }, [rolePermissions]);
  useEffect(() => {
    currentUserRoomRef.current = currentUser?.room || '';
  }, [currentUser?.room]);

  const isStaffAuthorized = useMemo(() => {
    if (!currentUser) return false;
    const role = (currentUser.role || '').trim().toLowerCase();
    if (role === 'hassan') return true;
    return evaluateRolePermission(role, 'canAccessControlPanel', rolePermissions, rolesConfig);
  }, [currentUser, rolePermissions, rolesConfig]);

  const requestAdminTabData = React.useCallback((s: Socket | null, tab: AdminTabId) => {
    activeTabRef.current = tab;
    if (!s || !s.connected) return;
    if (tab === 'logs' && !loadedTabsRef.current.has('logs')) {
      loadedTabsRef.current.add('logs');
      s.emit('getMonitorLogs', { limit: 200 });
    } else if (tab === 'words' && !loadedTabsRef.current.has('words')) {
      loadedTabsRef.current.add('words');
      s.emit('getMonitoredWords');
      s.emit('getFilterAlerts');
    } else if (tab === 'stats' && !loadedTabsRef.current.has('stats')) {
      loadedTabsRef.current.add('stats');
      s.emit('getRoomStats');
    } else if (tab === 'emblems') {
      s.emit('getRegisteredMembers', { version: regMembersVersionRef.current });
    } else if (tab === 'security') {
      s.emit('getWaitingRoomList');
    }
  }, []);

  const fetchStaffData = React.useCallback(
    (s: Socket) => {
      loadedTabsRef.current.clear();
      s.emit('getAdminData');
      s.emit('getMessageRetentionLimits');
      s.emit('getChatQualitySettings');
      s.emit('getWaitingRoomList');
      requestAdminTabData(s, activeTabRef.current);
    },
    [requestAdminTabData]
  );

  useEffect(() => {
    const envServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
    const remoteServerUrl =
      envServerUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(envServerUrl)
        ? envServerUrl
        : undefined;

    const apiBase = remoteServerUrl ? remoteServerUrl.replace(/\/+$/, '') : '';
    const exchangeCookieGrant = async (cookieGrant?: string) => {
      if (!cookieGrant) return;
      try {
        await fetch(`${apiBase}/api/auth/session`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: JSON.stringify({ grant: cookieGrant })
        });
      } catch {}
    };

    const s = socket;
    s.removeAllListeners();
    s.connect();

    const applyConfigPayload = (data: AdminConfigSyncPayload | null | undefined) => {
      if (!data || typeof data !== 'object') return;
      if (Array.isArray(data.rooms)) setRoomsList(data.rooms);
      if (Array.isArray(data.roomStats)) setRoomStatsData(data.roomStats);
      if (data.roomSettings) setRoomSettings(data.roomSettings);
      if (Array.isArray(data.rolesConfig)) setRolesConfig(data.rolesConfig);
      if (data.rolePermissions) setRolePermissions(data.rolePermissions);
      if (Array.isArray(data.shortcuts)) setShortcuts(data.shortcuts);
      if (data.likesSettings) setLikesSettings(data.likesSettings);
      if (data.messageRetentionLimits) setMessageRetentionLimits(data.messageRetentionLimits);
      if (data.generalWelcome) setGeneralWelcome(data.generalWelcome);
      if (data.serverSecurity) setServerSecurity((prev) => ({ ...prev, ...data.serverSecurity }));
      if (data.emblemsConfig) {
        setEmblemsConfig(data.emblemsConfig);
        if (data.emblemsConfig.falconChatBanner) setFalconChatBanner(data.emblemsConfig.falconChatBanner);
        if (data.emblemsConfig.falconAvatarIcon) setFalconAvatarIcon(data.emblemsConfig.falconAvatarIcon);
      }
      if (data.globalAppearance) {
        if (Array.isArray(data.globalAppearance.customThemes)) setCustomThemes(data.globalAppearance.customThemes);
        if (data.globalAppearance.fontWeight) setChatFontWeight(data.globalAppearance.fontWeight);
        if (data.globalAppearance.bannerUrl) setFalconChatBanner(data.globalAppearance.bannerUrl);
        if (data.globalAppearance.logoUrl) setFalconAvatarIcon(data.globalAppearance.logoUrl);
        if (typeof data.globalAppearance.memberBannerScale === 'number' && Number.isFinite(data.globalAppearance.memberBannerScale)) {
          setMemberBannerScale(Math.min(240, Math.max(60, Math.round(data.globalAppearance.memberBannerScale))));
        }
        if (typeof data.globalAppearance.memberAvatarScale === 'number' && Number.isFinite(data.globalAppearance.memberAvatarScale)) {
          setMemberAvatarScale(Math.min(240, Math.max(60, Math.round(data.globalAppearance.memberAvatarScale))));
        }
      }
      if (data.chatQualitySettings) {
        setChatQualitySettings(data.chatQualitySettings);
        setServerChatQualitySettings(data.chatQualitySettings);
      }
    };

    let restoreFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    if (initialIsRestoringRef.current) {
      restoreFallbackTimer = setTimeout(() => {
        setIsRestoring(false);
      }, 8000);
    }

    s.on('connect', async () => {
      setIsConnected(true);
      try {
        const res = await fetch(`${apiBase}/api/auth/session`, {
          credentials: 'include',
          cache: 'no-store'
        });
        if (!res.ok) {
          setIsRestoring(false);
          return;
        }
        const authInfo = await res.json().catch(() => ({}));
        if (!authInfo?.authenticated) {
          setIsRestoring(false);
          return;
        }
        const savedRoom = loadUserPrefs().lastRoom || 'الغرفة العامة';
        setIsRestoring(true);
        if (restoreFallbackTimer) clearTimeout(restoreFallbackTimer);
        restoreFallbackTimer = setTimeout(() => {
          setIsRestoring(false);
        }, 8000);
        s.emit('restoreSession', {
          room: savedRoom,
          presenceState: 'online',
          deviceFingerprint: generateDeviceFingerprint().fingerprintId,
          isIncognito: detectIncognitoMode(),
          isAdminPanel: true
        });
      } catch {
        setIsRestoring(false);
      }
    });

    s.on('disconnect', () => {
      setIsConnected(false);
    });

    s.on('initialRoster', (data: InitialRosterAdminPayload) => {
      if (Array.isArray(data?.users)) setRosterUsers(data.users);
      if (typeof data?.needsAdminSetup === 'boolean') {
        setNeedsAdminSetup(data.needsAdminSetup);
      }
      if (typeof data?.registeredMembersCount === 'number') {
        setRegisteredMembersCount(data.registeredMembersCount);
      }
      applyConfigPayload(data);
    });

    s.on('adminBootstrapStatus', (d: { needsAdminSetup?: boolean }) => {
      if (typeof d?.needsAdminSetup === 'boolean') {
        setNeedsAdminSetup(d.needsAdminSetup);
      }
    });

    s.on('sessionTokenRefreshed', ({ cookieGrant }: { cookieGrant?: string }) => {
      if (cookieGrant) {
        exchangeCookieGrant(cookieGrant);
      }
    });

    s.on('chatConfigSync', (data: AdminConfigSyncPayload) => {
      applyConfigPayload(data);
    });

    s.on('sessionRestored', ({ user }: { user: AdminSuiteUser }) => {
      setIsRestoring(false);
      setIsSubmittingLogin(false);
      setAuthError('');
      setCurrentUser(user);
      saveUserPrefs({ username: user.username, displayName: user.displayName || user.username });
      fetchStaffData(s);
    });

    s.on('sessionRestoreFailed', ({ reason }: { reason?: string }) => {
      clearSessionUserPrefs();
      setIsRestoring(false);
      setIsSubmittingLogin(false);
      setCurrentUser(null);
      if (reason) setAuthError(reason);
    });

    s.on('loginSuccess', ({ user, cookieGrant }: { user: AdminSuiteUser; cookieGrant?: string }) => {
      setIsSubmittingLogin(false);
      setIsRestoring(false);
      setAuthError('');
      setCurrentUser(user);
      saveUserPrefs({ username: user.username, displayName: user.displayName || user.username });
      if (cookieGrant) {
        exchangeCookieGrant(cookieGrant);
      }
      fetchStaffData(s);
    });

    s.on('loginError', (msg: string) => {
      setIsSubmittingLogin(false);
      setIsRestoring(false);
      setAuthError(msg || 'بيانات الدخول غير صحيحة.');
    });

    s.on('kickedByAdmin', ({ reason }: { reason?: string }) => {
      clearSessionUserPrefs();
      setIsRestoring(false);
      setIsSubmittingLogin(false);
      setCurrentUser(null);
      setAuthError(reason || 'تم إنهاء الجلسة بواسطة الإدارة.');
    });

    s.on('forceLogout', (payload: string | { reason?: string; message?: string }) => {
      clearSessionUserPrefs();
      setIsRestoring(false);
      setIsSubmittingLogin(false);
      setCurrentUser(null);
      const msg = typeof payload === 'string' ? payload : (payload?.message || payload?.reason || 'تم إنهاء الجلسة.');
      setAuthError(msg);
    });

    s.on('profileUpdated', (payload: { user?: Partial<AdminSuiteUser> } | Partial<AdminSuiteUser>) => {
      const updated = (payload as { user?: Partial<AdminSuiteUser> })?.user || (payload as Partial<AdminSuiteUser>);
      if (!updated) return;
      setCurrentUser((prev) => {
        if (!prev) return null;
        const next = { ...prev, ...updated };
        saveUserPrefs({ username: next.username, displayName: next.displayName || next.username });
        return next;
      });
    });

    s.on('allUsers', (usersList: AdminSuiteUser[]) => {
      if (Array.isArray(usersList)) setRosterUsers(usersList);
    });

    s.on('presenceDelta', ({ type, user }: { type: 'join' | 'leave' | 'update'; user: AdminSuiteUser }) => {
      if (!user?.username) return;
      const lower = user.username.trim().toLowerCase();
      const matchEntry = (u: AdminSuiteUser) =>
        (Boolean(user.id) && u.id === user.id) || (u.username || '').trim().toLowerCase() === lower;
      setRosterUsers((prev) => {
        if (type === 'leave') {
          return prev.filter((u) => !matchEntry(u));
        }
        const exists = prev.some(matchEntry);
        if (exists) {
          return prev.map((u) => (matchEntry(u) ? { ...u, ...user } : u));
        }
        return [user, ...prev];
      });
    });

    s.on('registeredMembersMeta', (meta: { version?: string; count?: number }) => {
      if (meta?.version) regMembersVersionRef.current = meta.version;
      if (typeof meta?.count === 'number') setRegisteredMembersCount(meta.count);
    });

    s.on('registeredMembersCountUpdated', (payload: number | { count?: number }) => {
      const nextCount = typeof payload === 'number' ? payload : payload?.count;
      if (typeof nextCount === 'number') setRegisteredMembersCount(nextCount);
    });

    s.on('userStyleUpdated', (payload: {
      username?: string;
      displayName?: string;
      statusQuote?: string;
      honorBadge?: string;
      giftBadges?: string[];
      nameBannerUrl?: string;
      avatarFrame?: string;
      memberBg?: string;
      nameGradient?: string;
      nameColor?: string;
      statusColor?: string;
    }) => {
      const targetLower = payload?.username?.trim().toLowerCase();
      if (!targetLower) return;
      const stylePatch = {
        ...(payload.displayName !== undefined ? { displayName: payload.displayName } : {}),
        ...(payload.statusQuote !== undefined ? { statusQuote: payload.statusQuote } : {}),
        ...(payload.honorBadge !== undefined ? { honorBadge: payload.honorBadge } : {}),
        ...(payload.avatarFrame !== undefined ? { avatarFrame: payload.avatarFrame } : {}),
        ...(payload.memberBg !== undefined ? { memberBg: payload.memberBg } : {}),
        ...(payload.nameGradient !== undefined ? { nameGradient: payload.nameGradient } : {}),
        ...(payload.nameColor !== undefined ? { nameColor: payload.nameColor } : {}),
        ...(payload.statusColor !== undefined ? { statusColor: payload.statusColor || undefined } : {}),
        ...(Array.isArray(payload.giftBadges) ? { giftBadges: payload.giftBadges } : {}),
        ...(payload.nameBannerUrl !== undefined ? { nameBannerUrl: payload.nameBannerUrl } : {})
      };
      setAllRegisteredMembers((prev) =>
        prev.map((m) =>
          (m.username || '').trim().toLowerCase() === targetLower
            ? { ...m, ...stylePatch }
            : m
        )
      );
      setRosterUsers((prev) =>
        prev.map((u) =>
          (u.username || '').trim().toLowerCase() === targetLower
            ? { ...u, ...stylePatch }
            : u
        )
      );
    });

    s.on('registeredMembersNotModified', () => {
      // Cached registeredMembers already matches server version
    });

    s.on('allRegisteredMembers', (members: RegisteredMemberItem[]) => {
      if (Array.isArray(members)) {
        setAllRegisteredMembers(members);
        setRegisteredMembersCount(members.length);
      }
    });

    s.on(
      'registeredMemberDelta',
      (payload: {
        type: 'upsert' | 'delete';
        member?: RegisteredMemberItem;
        username?: string;
        previousUsername?: string;
        count?: number;
      }) => {
        if (!payload) return;
        if (typeof payload.count === 'number') {
          setRegisteredMembersCount(payload.count);
        }
        if (payload.type === 'delete') {
          const removeLower = String(payload.username || payload.previousUsername || '')
            .trim()
            .toLowerCase();
          if (!removeLower) return;
          setAllRegisteredMembers((prev) => {
            const next = prev.filter((m) => (m.username || '').trim().toLowerCase() !== removeLower);
            return next.length === prev.length ? prev : next;
          });
          return;
        }
        const inc = payload.member;
        if (!inc?.username) return;
        const targetLower = inc.username.trim().toLowerCase();
        const prevLower = String(payload.previousUsername || '').trim().toLowerCase();
        setAllRegisteredMembers((prev) => {
          const idx = prev.findIndex((m) => {
            const mLower = (m.username || '').trim().toLowerCase();
            return mLower === targetLower || (prevLower !== '' && mLower === prevLower);
          });
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = { ...prev[idx], ...inc };
            return next;
          }
          return [inc, ...prev];
        });
      }
    );

    s.on('roomsList', (rooms: ChatRoom[]) => {
      if (Array.isArray(rooms)) setRoomsList(rooms);
    });
    s.on('roomsUpdated', (rooms: ChatRoom[]) => {
      if (Array.isArray(rooms)) setRoomsList(rooms);
    });

    s.on('roomStats', (stats: RoomStatData[]) => {
      if (Array.isArray(stats)) setRoomStatsData(stats);
    });
    s.on('roomStatsUpdated', (stats: RoomStatData[]) => {
      if (Array.isArray(stats)) setRoomStatsData(stats);
    });

    s.on('adminInitialData', (data: AdminInitialDataPayload) => {
      if (data?.bannedList) setBannedList(data.bannedList);
      if (data?.mutedList) setMutedList(data.mutedList);
      if (data?.serverSecurity) setServerSecurity((prev) => ({ ...prev, ...data.serverSecurity }));
      if (data?.staffMemos) setStaffMemos(data.staffMemos);
      if (data?.filterAlerts) setFilterAlertsList(data.filterAlerts);
      if (data?.monitoredWords) setMonitoredWordsList(data.monitoredWords);
      if (data?.rolePermissions) setRolePermissions(data.rolePermissions);
      if (data?.rolesConfig) setRolesConfig(data.rolesConfig);
      if (data?.monitorLogs) setMonitorLogs(data.monitorLogs);
      if (data?.messageRetentionLimits) setMessageRetentionLimits(data.messageRetentionLimits);
      if (typeof data?.registeredMembersCount === 'number') setRegisteredMembersCount(data.registeredMembersCount);
    });

    s.on('bannedListUpdated', (list: BannedRecord[]) => {
      if (Array.isArray(list)) setBannedList(list);
    });

    s.on('mutedListUpdated', (list: MutedRecord[]) => {
      if (Array.isArray(list)) setMutedList(list);
    });

    s.on('staffMemosUpdated', (memos: StaffMemo[]) => {
      if (Array.isArray(memos)) setStaffMemos(memos);
    });

    s.on('monitorLogs', (logs: MonitorEvent[]) => {
      if (Array.isArray(logs)) setMonitorLogs(logs);
    });

    s.on('monitorEvent', (ev: MonitorEvent) => {
      if (ev) setMonitorLogs((prev) => [ev, ...prev].slice(0, 1000));
    });

    s.on('filterAlertsList', (list: FilterAlertItem[]) => {
      if (Array.isArray(list)) setFilterAlertsList(list);
    });

    s.on('newFilterAlert', (alert: FilterAlertItem) => {
      if (!alert) return;
      setFilterAlertsList((prev) => [alert, ...prev.filter((item) => item.id !== alert.id)].slice(0, 100));
    });

    s.on('monitoredWordsUpdated', (words: string[]) => {
      if (Array.isArray(words)) setMonitoredWordsList(words);
    });

    s.on('serverSecurityUpdated', (sec: ServerSecuritySettings) => {
      if (sec) setServerSecurity((prev) => ({ ...prev, ...sec }));
    });

    s.on('roomSettingsUpdated', ({ room, settings }: { room?: string; settings: RoomSettingsPayload }) => {
      if (!settings) return;
      if (room && currentUserRoomRef.current && room !== currentUserRoomRef.current) {
        return;
      }
      setRoomSettings(settings);
    });

    s.on('rolesConfigUpdated', (configs: RoleDefinition[]) => {
      if (Array.isArray(configs)) setRolesConfig(configs);
    });

    s.on('rolePermissionsUpdated', (perms: Record<string, Record<string, boolean>>) => {
      if (perms) setRolePermissions(perms);
    });

    s.on('shortcutsUpdated', (list: ChatShortcut[]) => {
      if (Array.isArray(list)) setShortcuts(list);
    });

    s.on('likesSettingsUpdated', (ls: LikesThresholdSettings) => {
      if (ls) setLikesSettings(ls);
    });

    s.on('messageRetentionLimitsUpdated', (limits: MessageRetentionLimits) => {
      if (limits) setMessageRetentionLimits(limits);
    });

    s.on('generalWelcomeUpdated', (gw: { enabled: boolean; message: string; title: string }) => {
      if (gw) setGeneralWelcome(gw);
    });

    s.on('emblemsUpdated', (cfg: EmblemsConfig) => {
      if (cfg) {
        setEmblemsConfig(cfg);
        if (cfg.falconChatBanner) setFalconChatBanner(cfg.falconChatBanner);
        if (cfg.falconAvatarIcon) setFalconAvatarIcon(cfg.falconAvatarIcon);
      }
    });

    s.on('falconAssetsUpdated', (assets: { falconChatBanner?: string; falconAvatarIcon?: string }) => {
      if (assets?.falconChatBanner) setFalconChatBanner(assets.falconChatBanner);
      if (assets?.falconAvatarIcon) setFalconAvatarIcon(assets.falconAvatarIcon);
    });

    s.on('globalAppearanceUpdated', (data: GlobalAppearancePayload) => {
      if (Array.isArray(data?.customThemes)) setCustomThemes(data.customThemes);
      if (data?.fontWeight) setChatFontWeight(data.fontWeight);
      if (data?.bannerUrl) setFalconChatBanner(data.bannerUrl);
      if (data?.logoUrl) setFalconAvatarIcon(data.logoUrl);
      if (typeof data?.memberBannerScale === 'number' && Number.isFinite(data.memberBannerScale)) {
        setMemberBannerScale(Math.min(240, Math.max(60, Math.round(data.memberBannerScale))));
      }
      if (typeof data?.memberAvatarScale === 'number' && Number.isFinite(data.memberAvatarScale)) {
        setMemberAvatarScale(Math.min(240, Math.max(60, Math.round(data.memberAvatarScale))));
      }
    });

    s.on('chatQualityUpdated', (q: ChatQualitySettings) => {
      if (q) {
        setChatQualitySettings(q);
        setServerChatQualitySettings(q);
      }
    });

    s.on('waitingRoomUpdated', (list: WaitingRoomUserItem[]) => {
      if (Array.isArray(list)) setWaitingRoomUsers(list);
    });

    s.on('systemAlert', (msg: string) => {
      if (msg) showToast(msg, 'info');
    });

    return () => {
      if (restoreFallbackTimer) clearTimeout(restoreFallbackTimer);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [socket, showToast, fetchStaffData]);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const pwd = adminClaimPassword.trim();
    if (pwd.length < 6) {
      setAdminClaimError('يجب أن تكون كلمة مرور الإدارة 6 أحرف على الأقل.');
      return;
    }
    setIsClaimingAdmin(true);
    setAdminClaimError('');
    try {
      const envServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
      const remoteServerUrl =
        envServerUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(envServerUrl)
          ? envServerUrl.replace(/\/+$/, '')
          : '';
      const url = remoteServerUrl ? `${remoteServerUrl}/api/auth/claim-admin` : '/api/auth/claim-admin';
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ password: pwd })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setAdminClaimError(json?.error || 'تعذّر تعيين كلمة مرور الإدارة.');
        setIsClaimingAdmin(false);
        return;
      }
      setNeedsAdminSetup(false);
      setAdminClaimPassword('');
      setLoginUsername('admin');
      setLoginPassword(pwd);
      setIsClaimingAdmin(false);
      showToast('تم تفعيل وتأمين حساب الإدارة (admin) بنجاح! يمكنك الدخول الآن.', 'success');
    } catch {
      setAdminClaimError('تعذّر الاتصال بالخادم لتعيين كلمة مرور الإدارة.');
      setIsClaimingAdmin(false);
    }
  };

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socket) return;
    const uname = loginUsername.trim();
    if (!uname || !loginPassword) {
      setAuthError('يرجى إدخال اسم المشرف وكلمة المرور.');
      return;
    }
    setAuthError('');
    setIsSubmittingLogin(true);
    socket.emit('joinRoom', {
      username: uname,
      password: loginPassword,
      loginType: 'member',
      room: 'الغرفة العامة',
      deviceFingerprint: generateDeviceFingerprint().fingerprintId,
      isIncognito: detectIncognitoMode()
    });
  };

  const handleReturnToChat = () => {
    if (isOpenedFromChat) {
      try {
        window.close();
      } catch {}
      setTimeout(() => {
        if (!window.closed) {
          showToast('صفحة الشات ما زالت مفتوحة في التبويب السابق؛ يمكنك العودة إليها مباشرة أو إغلاق هذا التبويب.', 'info');
        }
      }, 150);
      return;
    }
    window.location.assign('/');
  };

  const handleLogoutAdmin = () => {
    try {
      socket?.emit('explicitLogout', {});
      clearSessionUserPrefs();
      const envServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
      const remoteServerUrl =
        envServerUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(envServerUrl)
          ? envServerUrl.replace(/\/+$/, '')
          : '';
      fetch(`${remoteServerUrl}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ excludeSocketId: socket?.id || undefined })
      }).catch(() => {});
    } catch {}
    setCurrentUser(null);
    setLoginPassword('');
    setAuthError('');
  };

  const handleAdminAction = (action: string, targetUsername?: string, value?: unknown, reason?: string) => {
    if (!socket || !currentUser) return;
    if (!socket.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لتنفيذ الإجراء.', 'error');
      return;
    }
    if (action === 'revealNicks') {
      socket.emit('revealNicks', { targetUsername: targetUsername || '' }, (res?: { ok?: boolean; error?: string }) => {
        if (res && res.ok === false && res.error) showToast(res.error, 'error');
      });
      return;
    }
    socket.emit(
      'adminAction',
      {
        action,
        targetUsername: targetUsername || '',
        value,
        reason
      },
      (res?: { ok?: boolean; error?: string }) => {
        if (res && res.ok === false && res.error) {
          showToast(res.error, 'error');
        }
      }
    );
  };

  if (isRestoring) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-white text-black gap-3 p-4" dir="rtl">
        <Loader2 className="w-9 h-9 animate-spin text-amber-600" />
        <p className="text-sm font-bold text-black">جاري التحقق من جلسة الإدارة المستقلة...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center bg-slate-50 text-black p-4" dir="rtl">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl p-6 space-y-5 text-black">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-center text-amber-700 shrink-0">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-base font-black text-black">بوابة الإدارة المستقلة</h1>
              <p className="text-xs text-slate-600">شات حسان برو — دخول مصرح لطاقم الإدارة فقط</p>
            </div>
          </div>

          {needsAdminSetup && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
              <div className="flex items-center gap-2 text-amber-900 font-black text-xs">
                <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>التهيئة الأولية لحساب الإدارة الأعلى (admin)</span>
              </div>
              <p className="text-[11px] text-slate-700 leading-relaxed">
                لحماية البوابة، لم يتم تعيين كلمة مرور افتراضية لحساب <span className="font-black text-black">admin</span>. أنشئ كلمة مرور قوية لمرة واحدة للمتابعة:
              </p>
              {adminClaimError && (
                <div className="p-2 rounded-lg bg-red-50 border border-red-300 text-red-800 text-[11px] font-bold">
                  {adminClaimError}
                </div>
              )}
              <form onSubmit={handleClaimAdmin} className="space-y-2">
                <div className="relative">
                  <input
                    type={showAdminClaimPassword ? 'text' : 'password'}
                    value={adminClaimPassword}
                    onChange={(e) => {
                      setAdminClaimPassword(e.target.value);
                      if (adminClaimError) setAdminClaimError('');
                    }}
                    placeholder="كلمة مرور الإدارة الجديدة (6+ أحرف)..."
                    minLength={6}
                    required
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 focus:border-amber-600 rounded-xl text-black outline-none pl-9 placeholder:text-slate-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminClaimPassword((v) => !v)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-black cursor-pointer"
                  >
                    {showAdminClaimPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isClaimingAdmin}
                  className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-black font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isClaimingAdmin ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  <span>تعيين وتأمين حساب الإدارة</span>
                </button>
              </form>
            </div>
          )}

          {authError && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleAdminLogin} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-black block">اسم المشرف / العضوية</label>
              <input
                type="text"
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                placeholder="أدخل اسم حساب الإدارة..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 focus:border-amber-600 rounded-xl text-black outline-none placeholder:text-slate-400"
                autoComplete="username"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-black block">كلمة المرور</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 focus:border-amber-600 rounded-xl text-black outline-none pl-9 placeholder:text-slate-400"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-black cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmittingLogin || !isConnected}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 disabled:opacity-50 text-black font-black text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {isSubmittingLogin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              <span>{isSubmittingLogin ? 'جاري التحقق...' : 'دخول إلى لوحة الإدارة'}</span>
            </button>
          </form>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
            <span className={isConnected ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
              {isConnected ? '● متصل بالسيرفر' : '○ جاري الاتصال...'}
            </span>
            <button
              type="button"
              onClick={handleReturnToChat}
              className="inline-flex items-center gap-1 text-slate-800 hover:text-black font-bold cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>العودة إلى الشات</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isStaffAuthorized) {
    return (
      <div className="min-h-[100dvh] w-full flex items-center justify-center bg-slate-50 p-4" dir="rtl">
        <div className="w-full max-w-md bg-white border-2 border-red-300 rounded-2xl p-6 text-center space-y-4 shadow-xl text-black">
          <div className="w-14 h-14 mx-auto rounded-full bg-red-50 border border-red-300 flex items-center justify-center text-red-600">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-base font-black text-red-700">الوصول مقيد لطاقم الإدارة فقط</h2>
          <p className="text-xs text-slate-700 leading-relaxed">
            الحساب الحالي ({currentUser.username} - {currentUser.role}) لا يملك صلاحية الدخول إلى لوحة التحكم المستقلة.
          </p>
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={handleReturnToChat}
              className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-black text-xs cursor-pointer"
            >
              العودة إلى الشات
            </button>
            <button
              type="button"
              onClick={handleLogoutAdmin}
              className="py-2 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer"
            >
              تسجيل خروج
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-white text-black overflow-hidden" dir="rtl">
      {/* Standalone Top Bar */}
      <header className="shrink-0 bg-white border-b border-slate-200 px-2 sm:px-3 py-1.5 flex items-center justify-between gap-2 text-black shadow-2xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-black shrink-0">
            <Shield className="w-3.5 h-3.5 text-amber-700" />
            <span>الإدارة المستقلة</span>
          </span>
          <span className={`text-[10px] font-bold ${isConnected ? 'text-emerald-700' : 'text-rose-700'}`}>
            {isConnected ? '● متصل' : '○ منقطع'}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleReturnToChat}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-black text-[11px] flex items-center gap-1 cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة للشات</span>
          </button>
          <button
            type="button"
            onClick={handleLogoutAdmin}
            className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer"
            title="تسجيل خروج من لوحة الإدارة"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">خروج</span>
          </button>
        </div>
      </header>

      {/* Main Isolated Admin Suite Workspace */}
      <main className="flex-1 min-h-0 overflow-hidden max-w-7xl w-full mx-auto md:border-x border-slate-200 bg-white text-black">
        <AdminControlSuite
          currentUser={currentUser}
          initialTab={initialTab}
          initialThemeToEdit={initialThemeToEdit}
          onTabChange={(tab) => {
            requestAdminTabData(socket, tab);
          }}
          onRequestRegisteredMembers={() => {
            socket?.emit('getRegisteredMembers', { version: regMembersVersionRef.current });
          }}
          registeredMembersCount={registeredMembersCount || allRegisteredMembers.length}
          onLoadMoreLogs={() => {
            socket?.emit('getMonitorLogs', { limit: 1000 });
          }}
          rosterUsers={rosterUsers}
          allRegisteredMembers={allRegisteredMembers}
          roomsList={roomsList}
          roomStatsData={roomStatsData}
          bannedList={bannedList}
          mutedList={mutedList}
          roomSettings={roomSettings}
          serverSecurity={serverSecurity}
          likesSettings={likesSettings}
          staffMemos={staffMemos}
          monitorLogs={monitorLogs}
          monitoredWordsList={monitoredWordsList}
          filterAlerts={filterAlertsList}
          shortcuts={shortcuts}
          onUpdateLikesSettings={(newLikes) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً لحفظ الإعدادات.', 'error');
              return;
            }
            setLikesSettings((prev) => ({ ...prev, ...newLikes }));
            socket.emit('updateLikesSettings', newLikes, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onAdminAction={(action, targetUsername, value, reason) => {
            handleAdminAction(action, targetUsername || '', value, reason);
          }}
          onManualBan={(username, ip, reason) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً لتنفيذ الحظر.', 'error');
              return;
            }
            socket.emit('manualBan', { username, ip, reason }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onUpdateSecurity={(newSettings) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً لحفظ الأمان.', 'error');
              return;
            }
            socket.emit('updateServerSecurity', newSettings, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onUpdateRoomDetails={(data) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً لتحديث الغرفة.', 'error');
              return;
            }
            socket.emit('updateRoomDetails', data, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onAddStaffMemo={(text, priority) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('addStaffMemo', { text, priority }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onDeleteStaffMemo={(memoId) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('deleteStaffMemo', { memoId }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onAddMonitoredWord={(word) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('addMonitoredWord', { word }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onRemoveMonitoredWord={(word) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('removeMonitoredWord', { word }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onAddShortcut={(trigger, replacement) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('addShortcut', { trigger, replacement }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onDeleteShortcut={(shortcutId) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('deleteShortcut', { shortcutId }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onUpdateShortcut={(id, trigger, replacement) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('updateShortcut', { id, trigger, replacement }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onClearMonitorLogs={() => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('clearMonitorLogs', (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onClearFilterAlerts={() => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('clearFilterAlerts', (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) {
                showToast(res.error, 'error');
                return;
              }
              setFilterAlertsList([]);
            });
          }}
          onRefreshRoomStats={() => {
            socket?.emit('getRoomStats');
          }}
          onOpenUserProfile={(user) => {
            showToast(
              `تم تحديد [${user.username}] (${getRoleBadge(user.role, rolesConfig).short}) • ${user.room || 'بهو الغرف'}`,
              'info'
            );
          }}
          onSwitchRoom={(roomId) => {
            try {
              sessionStorage.setItem('hassan_admin_switch_room', roomId);
              saveUserPrefs({ lastRoom: roomId });
            } catch {}
            showToast(`تم اختيار غرفة [${roomId}] — جاري العودة للشات...`, 'info');
            window.location.assign('/');
          }}
          onApplyGlobalAppearance={(theme, fontFamily, wallpaper, bubbleStyle) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            const payload: Record<string, string> = { theme };
            if (fontFamily) payload.fontFamily = fontFamily;
            if (wallpaper) payload.wallpaper = wallpaper;
            if (bubbleStyle) payload.bubbleStyle = bubbleStyle;
            socket.emit('updateGlobalAppearance', payload, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          customThemes={customThemes}
          chatFontWeight={chatFontWeight}
          onChangeFontWeight={(weight) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            setChatFontWeight(weight);
            socket.emit('updateGlobalAppearance', { fontWeight: weight });
          }}
          memberBannerScale={memberBannerScale}
          memberAvatarScale={memberAvatarScale}
          onChangeMemberMediaScale={(next) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            const payload: { memberBannerScale?: number; memberAvatarScale?: number } = {};
            if (typeof next.memberBannerScale === 'number' && Number.isFinite(next.memberBannerScale)) {
              const clampedBanner = Math.min(240, Math.max(60, Math.round(next.memberBannerScale)));
              setMemberBannerScale(clampedBanner);
              payload.memberBannerScale = clampedBanner;
            }
            if (typeof next.memberAvatarScale === 'number' && Number.isFinite(next.memberAvatarScale)) {
              const clampedAvatar = Math.min(240, Math.max(60, Math.round(next.memberAvatarScale)));
              setMemberAvatarScale(clampedAvatar);
              payload.memberAvatarScale = clampedAvatar;
            }
            if (Object.keys(payload).length > 0) {
              socket.emit('updateGlobalAppearance', payload);
            }
          }}
          onSaveCustomTheme={(preset) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('saveCustomTheme', preset, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onDeleteCustomTheme={(themeId) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('deleteCustomTheme', { themeId }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          rolesConfig={rolesConfig}
          onSaveRole={(role, permissions) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('saveRole', { role, permissions }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          onDeleteRole={(roleId) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('deleteRole', { roleId }, (res?: { ok?: boolean; error?: string }) => {
              if (res && res.ok === false && res.error) showToast(res.error, 'error');
            });
          }}
          rolePermissions={rolePermissions}
          onUpdateRolePermissions={(role, permissions) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            setRolePermissions((prev) => ({
              ...prev,
              [role]: { ...(prev?.[role] || {}), ...permissions }
            }));
            socket.emit('updateRolePermissions', { role, permissions });
          }}
          generalWelcome={generalWelcome}
          onUpdateGeneralWelcome={(settings) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            setGeneralWelcome((prev) => ({ ...prev, ...settings }));
            socket.emit('updateGeneralWelcome', settings);
          }}
          emblemsConfig={emblemsConfig}
          messageLimits={messageRetentionLimits}
          onUpdateMessageLimits={(limits) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            setMessageRetentionLimits((prev) => ({ ...prev, ...limits }));
            socket.emit('updateMessageRetentionLimits', limits);
          }}
          falconChatBanner={falconChatBanner}
          falconAvatarIcon={falconAvatarIcon}
          onUpdateFalconAssets={(assets) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('updateFalconAssets', assets);
          }}
          onAddEmblem={(data) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('addEmblem', data);
          }}
          onAddEmblemsBatch={(items) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('addEmblemsBatch', { items });
          }}
          onDeleteEmblem={(id) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('deleteEmblem', { id });
          }}
          onUpdateEmojiSize={(emojiSize) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('updateEmblemEmojiSize', { emojiSize });
          }}
          onAssignMemberBanner={(username, bannerUrl) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('assignMemberBanner', { username, bannerUrl });
          }}
          onGrantMemberGift={(username, giftUrl, giftTitle) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('grantMemberGift', { username, giftUrl, giftTitle });
          }}
          onRemoveMemberGift={(username, giftUrl) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('removeMemberGift', { username, giftUrl });
          }}
          chatQualitySettings={chatQualitySettings}
          onUpdateChatQuality={(next) =>
            new Promise<{ ok: boolean; error?: string; settings?: ChatQualitySettings }>((resolve) => {
              if (!socket || !socket.connected) {
                resolve({ ok: false, error: 'الاتصال بالخادم غير متاح حالياً. يرجى المحاولة بعد إعادة الاتصال.' });
                return;
              }
              let settled = false;
              const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                resolve({ ok: false, error: 'انتهت مهلة تأكيد الحفظ من الخادم، تحقق من الاتصال.' });
              }, 6000);
              socket.emit(
                'updateChatQualitySettings',
                next,
                (res?: { ok?: boolean; error?: string; settings?: ChatQualitySettings }) => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  if (res?.ok && res.settings) {
                    setChatQualitySettings(res.settings);
                    setServerChatQualitySettings(res.settings);
                  }
                  resolve({
                    ok: Boolean(res?.ok),
                    error: res?.error,
                    settings: res?.settings
                  });
                }
              );
            })
          }
          waitingRoomUsers={waitingRoomUsers}
          onApproveWaitingUser={(username, targetRoom) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('approveWaitingRoomUser', { username, targetRoom });
          }}
          onApproveAllWaiting={() => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('approveAllWaitingRoom');
          }}
          onRejectWaitingUser={(username, ban, reason) => {
            if (!socket?.connected) {
              showToast('الاتصال بالخادم غير متاح حالياً.', 'error');
              return;
            }
            socket.emit('rejectWaitingRoomUser', { username, ban, reason });
          }}
          socket={socket}
          onClose={handleReturnToChat}
          showToast={showToast}
        />
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 left-4 z-50 px-3.5 py-2 rounded-xl border text-xs font-bold shadow-xl flex items-center gap-2 ${
            toast.type === 'error'
              ? 'bg-red-50 border-red-300 text-red-900'
              : toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-white border-slate-300 text-black'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          ) : toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
