import React, { useState, useEffect, useRef } from 'react';
import {
  Users,
  Shield,
  UserX,
  VolumeX,
  Mic,
  MicOff,
  Clock,
  Search,
  AlertTriangle,
  Award,
  Key,
  Edit3,
  Image,
  Heart,
  Star,
  Trash2,
  Lock
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { VirtualizedSimpleList } from '../VirtualizedListWrappers';
import { optimizeCloudinaryImageUrl } from '../../utils/mediaUrl';
import { evaluateRolePermission, getRoleLevelFromConfig, type RolePermissionsMatrix } from '../../utils/permissions';
import { DEFAULT_AVATAR_SVG } from '../../utils/avatarConstants';
import { resolveReadableStatusColor } from '../../constants/themeStyles';
import type {
  BannedRecord,
  ChatRoom,
  MutedRecord,
  RegisteredMemberItem
} from '../../types/chat';
import type {
  OpenConfirmDialogFn,
  OpenPromptDialogFn,
  RoleDefinition,
  User
} from './adminTypes';
import { canModerateTargetUser, getRoleBadge, resolveAdminDisplayName } from './adminUtils';

export interface AdminModerationTabProps {
  currentUser: User;
  rosterUsers: User[];
  allRegisteredMembers: RegisteredMemberItem[];
  registeredMembersCount?: number;
  bannedList: BannedRecord[];
  mutedList: MutedRecord[];
  roomsList: ChatRoom[];
  rolesConfig: RoleDefinition[];
  rolePermissions?: RolePermissionsMatrix;
  socket?: Socket | null;
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  onRevealNicks?: (username: string) => void;
  onOpenUserProfile: (user: User) => void;
  onAssignMemberBanner?: (username: string, bannerUrl?: string) => void;
  onRequestRegisteredMembers?: () => void;
  externalFocusRequest?: { query: string; nonce: number } | null;
  openConfirmDialog: OpenConfirmDialogFn;
  openPromptDialog: OpenPromptDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminModerationTab: React.FC<AdminModerationTabProps> = ({
  currentUser,
  rosterUsers,
  allRegisteredMembers,
  registeredMembersCount,
  bannedList,
  mutedList,
  roomsList,
  rolesConfig,
  rolePermissions,
  socket,
  onAdminAction,
  onRevealNicks,
  onOpenUserProfile,
  onAssignMemberBanner,
  onRequestRegisteredMembers,
  externalFocusRequest,
  openConfirmDialog,
  openPromptDialog,
  showToast
}) => {
  const [activeSessions, setActiveSessions] = useState<Array<{
    sessionId: string;
    username: string;
    role: string;
    room: string;
    ip: string;
    device: string;
    flag: string;
    lastActive: number;
    currentSocketId?: string;
    isOnline: boolean;
  }>>([]);
  const [sessionEntrySeq, setSessionEntrySeq] = useState(0);
  const [loadedSessionSeq, setLoadedSessionSeq] = useState(-1);

  const computeFocusDefaults = (req?: { query: string; nonce: number } | null) => {
    const cleanTarget = req?.query?.trim() || '';
    if (!cleanTarget) {
      return {
        memberViewMode: 'roomLive' as const,
        memberRoleFilter: 'all',
        memberSearchQuery: ''
      };
    }
    const inLiveRoom = rosterUsers.some(
      (u) => u.username.trim().toLowerCase() === cleanTarget.toLowerCase()
    );
    return {
      memberViewMode: (inLiveRoom ? 'roomLive' : 'registeredAll') as 'roomLive' | 'registeredAll' | 'activeSessions',
      memberRoleFilter: 'all',
      memberSearchQuery: cleanTarget
    };
  };

  const [filterViewState, setFilterViewState] = useState<{
    syncFocusNonce: number | undefined;
    memberViewMode: 'roomLive' | 'registeredAll' | 'activeSessions';
    memberRoleFilter: string;
    memberSearchQuery: string;
  }>(() => ({
    syncFocusNonce: externalFocusRequest?.nonce,
    ...computeFocusDefaults(externalFocusRequest)
  }));

  const currentFilterView =
    !externalFocusRequest?.nonce || externalFocusRequest.nonce === filterViewState.syncFocusNonce
      ? filterViewState
      : {
          syncFocusNonce: externalFocusRequest.nonce,
          ...computeFocusDefaults(externalFocusRequest)
        };
  const memberViewMode = currentFilterView.memberViewMode;
  const memberRoleFilter = currentFilterView.memberRoleFilter;
  const memberSearchQuery = currentFilterView.memberSearchQuery;
  const loadingSessions = memberViewMode === 'activeSessions' && loadedSessionSeq !== sessionEntrySeq;

  const setMemberViewMode = (mode: 'roomLive' | 'registeredAll' | 'activeSessions') => {
    if (mode === 'activeSessions') {
      setSessionEntrySeq((n) => n + 1);
    }
    setFilterViewState((prev) => {
      const base =
        !externalFocusRequest?.nonce || externalFocusRequest.nonce === prev.syncFocusNonce
          ? prev
          : { syncFocusNonce: externalFocusRequest.nonce, ...computeFocusDefaults(externalFocusRequest) };
      return { ...base, syncFocusNonce: externalFocusRequest?.nonce, memberViewMode: mode };
    });
  };
  const setMemberRoleFilter = (roleFilter: string) => {
    setFilterViewState((prev) => {
      const base =
        !externalFocusRequest?.nonce || externalFocusRequest.nonce === prev.syncFocusNonce
          ? prev
          : { syncFocusNonce: externalFocusRequest.nonce, ...computeFocusDefaults(externalFocusRequest) };
      return { ...base, syncFocusNonce: externalFocusRequest?.nonce, memberRoleFilter: roleFilter };
    });
  };
  const setMemberSearchQuery = (query: string) => {
    setFilterViewState((prev) => {
      const base =
        !externalFocusRequest?.nonce || externalFocusRequest.nonce === prev.syncFocusNonce
          ? prev
          : { syncFocusNonce: externalFocusRequest.nonce, ...computeFocusDefaults(externalFocusRequest) };
      return { ...base, syncFocusNonce: externalFocusRequest?.nonce, memberSearchQuery: query };
    });
  };

  const rosterUsersRef = useRef(rosterUsers);
  useEffect(() => {
    rosterUsersRef.current = rosterUsers;
  }, [rosterUsers]);

  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [userActionType, setUserActionType] = useState<'kick' | 'tempBan' | 'ban' | 'warn' | 'jail' | 'resetName' | 'badge' | 'role' | 'move' | null>(null);
  const [banDurationMinutes, setBanDurationMinutes] = useState<string>('60');
  const [actionReason, setActionReason] = useState('');
  const [actionValue, setActionValue] = useState('');

  useEffect(() => {
    if (!socket || memberViewMode !== 'activeSessions') return;
    let settled = false;
    const activeSeq = sessionEntrySeq;
    const handleSessionsList = (list: Array<{
      sessionId: string;
      username: string;
      role: string;
      room: string;
      ip: string;
      device: string;
      flag: string;
      lastActive: number;
      currentSocketId?: string;
      isOnline: boolean;
    }>) => {
      settled = true;
      setLoadedSessionSeq(activeSeq);
      if (Array.isArray(list)) {
        setActiveSessions(list);
      }
    };
    socket.on('activeSessionsList', handleSessionsList);
    socket.emit('getActiveSessions');
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) setLoadedSessionSeq(activeSeq);
    }, 4000);
    return () => {
      socket.off('activeSessionsList', handleSessionsList);
      window.clearTimeout(fallbackTimer);
    };
  }, [socket, memberViewMode, sessionEntrySeq]);

  const focusNonce = externalFocusRequest?.nonce;
  const focusQuery = externalFocusRequest?.query?.trim() || '';
  useEffect(() => {
    if (!focusNonce || !focusQuery) return;
    const inLiveRoom = rosterUsersRef.current.some(
      (u) => u.username.trim().toLowerCase() === focusQuery.toLowerCase()
    );
    if (!inLiveRoom) {
      onRequestRegisteredMembers?.();
    }
  }, [focusNonce, focusQuery, onRequestRegisteredMembers]);

  const isSupremeHassan = (currentUser?.role || '').trim().toLowerCase() === 'hassan';
  const getRoleLevel = (roleId?: string): number => getRoleLevelFromConfig(roleId, rolesConfig);
  const canModerateUser = (target: User | { username: string; role: string; id?: string }) =>
    canModerateTargetUser(currentUser, target, rolesConfig);
  const hasPerm = (permKey: string): boolean =>
    evaluateRolePermission(currentUser?.role, permKey, rolePermissions, rolesConfig);
  const canGrant = (permKey: string): boolean => isSupremeHassan || hasPerm(permKey);
  const resolveDisplayName = (username: string, explicitDisplayName?: string) =>
    resolveAdminDisplayName(username, rosterUsers, allRegisteredMembers, explicitDisplayName);

  const filteredUsers = rosterUsers.filter((u) => {
    if (memberRoleFilter === 'jailed') {
      if (!u.isJailed && u.room !== 'سجن حسان برو') return false;
    } else if (memberRoleFilter !== 'all' && (u.role || '').trim().toLowerCase() !== memberRoleFilter.toLowerCase()) {
      return false;
    }
    if (memberSearchQuery.trim()) {
      const q = memberSearchQuery.toLowerCase();
      return u.username.toLowerCase().includes(q) || u.statusQuote.toLowerCase().includes(q) || (u.ipAddress && u.ipAddress.includes(q));
    }
    return true;
  });

  const filteredRegisteredMembers = allRegisteredMembers.filter((m) => {
    if (memberRoleFilter === 'jailed') {
      if (!m.isJailed) return false;
    } else if (memberRoleFilter !== 'all' && (m.role || '').trim().toLowerCase() !== memberRoleFilter.toLowerCase()) {
      return false;
    }
    if (memberSearchQuery.trim()) {
      const q = memberSearchQuery.toLowerCase();
      return (
        m.username.toLowerCase().includes(q) ||
        (m.statusQuote && m.statusQuote.toLowerCase().includes(q)) ||
        (m.ipAddress && m.ipAddress.includes(q)) ||
        (m.deviceInfo && m.deviceInfo.toLowerCase().includes(q))
      );
    }
    return true;
  });

  return (
    <>
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs bg-slate-50">
        {/* Sub-Switch: المتواجدون بالروم vs جميع العضويات المسجلة vs الجلسات النشطة */}
        <div className="grid grid-cols-3 gap-1.5 p-1 bg-white rounded-xl border border-slate-200 shadow-xs">
          <button
            type="button"
            onClick={() => setMemberViewMode('roomLive')}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
              memberViewMode === 'roomLive'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-black hover:bg-slate-100'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">بالروم ({rosterUsers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMemberViewMode('registeredAll');
              onRequestRegisteredMembers?.();
            }}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
              memberViewMode === 'registeredAll'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-black hover:bg-slate-100'
            }`}
          >
            <Award className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">العضويات ({registeredMembersCount ?? allRegisteredMembers.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMemberViewMode('activeSessions');
              socket?.emit('getActiveSessions');
            }}
            className={`py-2 px-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
              memberViewMode === 'activeSessions'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-black hover:bg-slate-100'
            }`}
          >
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">الجلسات ({activeSessions.length}) 🔐</span>
          </button>
        </div>

        {/* Search & Filter Bar */}
        <div className="space-y-1.5">
          <div className="relative">
            <input
              type="text"
              placeholder={memberViewMode === 'roomLive' ? 'بحث في المتواجدين بالاسم أو الحالة أو الـ IP...' : 'بحث في قاعدة العضويات والأوفلاين بالاسم أو الـ IP أو الجهاز...'}
              value={memberSearchQuery}
              onChange={(e) => setMemberSearchQuery(e.target.value)}
              className="w-full p-2 pr-8 pl-3 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 outline-none text-black placeholder-slate-400"
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-2.5 top-2.5" />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[11px] font-bold">
            {(() => {
              const sourceList: Array<{ role?: string; isJailed?: boolean; room?: string; currentRoom?: string }> =
                memberViewMode === 'roomLive' ? rosterUsers : allRegisteredMembers;
              const customRoles = [...rolesConfig]
                .filter((r) => !['hassan', 'admin', 'super', 'member', 'guest'].includes(r.id.toLowerCase()))
                .sort((a, b) => b.level - a.level);
              const filterItems: Array<{ id: string; label: string }> = [
                { id: 'all', label: `الكل (${sourceList.length})` },
                { id: 'admin', label: `الإدارة (${sourceList.filter((u) => (u.role || '').trim().toLowerCase() === 'admin').length})` },
                { id: 'super', label: `المشرفين (${sourceList.filter((u) => (u.role || '').trim().toLowerCase() === 'super').length})` },
                ...customRoles.map((cr) => ({
                  id: cr.id,
                  label: `${cr.name} (${sourceList.filter((u) => (u.role || '').trim().toLowerCase() === cr.id.toLowerCase()).length})`
                })),
                { id: 'member', label: `الأعضاء (${sourceList.filter((u) => (u.role || '').trim().toLowerCase() === 'member').length})` },
                { id: 'guest', label: `الزوار (${sourceList.filter((u) => (u.role || '').trim().toLowerCase() === 'guest').length})` },
                {
                  id: 'jailed',
                  label: `المسجونين (${sourceList.filter((u) => u.isJailed || u.room === 'سجن حسان برو' || u.currentRoom === 'سجن حسان برو').length}) 🚔`
                }
              ];
              return filterItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setMemberRoleFilter(item.id)}
                  className={`px-2.5 py-1 rounded-lg whitespace-nowrap transition-colors cursor-pointer border ${
                    memberRoleFilter === item.id
                      ? 'bg-amber-500 text-black border-amber-500 font-black shadow-xs'
                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ));
            })()}
          </div>
        </div>

        {/* Members List View */}
        {memberViewMode === 'activeSessions' ? (
          <div className="space-y-2">
            <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl text-indigo-950 flex items-center justify-between gap-2">
              <span className="font-bold text-xs">
                الجلسات النشطة والأجهزة المتصلة: يمكنك مراقبة الجلسات وإنهاء أي جلسة مخالفة فوراً
              </span>
              <button
                type="button"
                onClick={() => socket?.emit('getActiveSessions')}
                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-[10px] font-black shrink-0 cursor-pointer"
              >
                تحديث 🔄
              </button>
            </div>

            {loadingSessions && activeSessions.length === 0 ? (
              <div className="space-y-2 py-2">
                {[0, 1, 2].map((sk) => (
                  <div
                    key={sk}
                    className="h-20 rounded-xl bg-white border border-slate-200 animate-pulse"
                  />
                ))}
              </div>
            ) : activeSessions.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-xs bg-white rounded-xl border border-dashed border-slate-300">
                لا توجد جلسات نشطة مسجلة حالياً.
              </div>
            ) : (
              activeSessions.map((sess) => {
                const canTerminate = canModerateUser({ username: sess.username, role: sess.role });
                const roleBadge = getRoleBadge(sess.role, rolesConfig);
                return (
                  <div
                    key={sess.sessionId || `${sess.username}-${sess.lastActive}`}
                    className="p-3 rounded-xl border bg-white border-slate-200 hover:border-indigo-400 transition-all space-y-2 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${sess.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                        <span className="font-black text-black text-xs truncate">{sess.username}</span>
                        <span>{sess.flag}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${roleBadge.badgeClass}`}>
                          {roleBadge.short}
                        </span>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${sess.isOnline ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-800 border-amber-300'}`}>
                        {sess.isOnline ? 'متصل الآن 🟢' : 'معلق بالخلفية 🟡'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-800 bg-slate-50 p-2 rounded-lg border border-slate-200 font-mono">
                      <div className="truncate">🌐 IP: {sess.ip}</div>
                      <div className="truncate font-sans">🏠 الغرفة: {sess.room}</div>
                      <div className="col-span-2 truncate font-sans text-slate-600">📱 الجهاز: {sess.device}</div>
                    </div>

                    {canTerminate && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            openConfirmDialog(
                              'إنهاء وإسقاط الجلسة',
                              `هل أنت متأكد من إنهاء وإسقاط جلسة [${sess.username}] وطرده فوراً؟`,
                              () => {
                                socket?.emit('terminateSession', { sessionId: sess.sessionId });
                              }
                            );
                          }}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-[11px] flex items-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>إنهاء وإسقاط الجلسة 🚪</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : memberViewMode === 'registeredAll' ? (
          <div className="space-y-2">
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-950 flex items-center justify-between gap-2">
              <span className="font-bold text-xs">
                قاعدة العضويات المحفوظة: تحكم كامل بكل عضوية مسجلة وسجل دخول حتى لو كان العضو غير متصل (أوفلاين)
              </span>
              <span className="text-[10px] font-mono bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded font-bold shrink-0">
                {filteredRegisteredMembers.length} عضوية
              </span>
            </div>

            {filteredRegisteredMembers.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-xs bg-white rounded-xl border border-dashed border-slate-300">
                لا توجد عضويات مسجلة تطابق البحث.
              </div>
            ) : (() => {
              const renderRegisteredMemberCard = (m: RegisteredMemberItem) => {
                const memberIps = new Set<string>([
                  ...(m.ipAddress && m.ipAddress !== 'غير مسجل' && m.ipAddress !== 'غير متوفر' ? [m.ipAddress] : []),
                  ...(Array.isArray(m.ipHistory) ? m.ipHistory.filter((ip) => ip && ip !== 'غير مسجل' && ip !== 'غير متوفر') : [])
                ]);
                const isBanned = bannedList.some(
                  (b) =>
                    (!b.expiresAt || b.expiresAt > Date.now()) &&
                    (b.username.toLowerCase() === m.username.toLowerCase() ||
                      (b.ip && memberIps.has(b.ip)) ||
                      (Array.isArray(b.ips) && b.ips.some((bip) => memberIps.has(bip))) ||
                      (m.deviceFingerprint && (b.deviceFingerprint === m.deviceFingerprint || b.deviceFingerprints?.includes(m.deviceFingerprint))))
                );
                const isJailed = m.isJailed;
                const isMutedMember = Boolean(
                  m.isTextMuted ||
                    m.isVoiceMutedByAdmin ||
                    mutedList.some(
                      (mr) =>
                        mr.username.toLowerCase() === m.username.toLowerCase() ||
                        (m.ipAddress && (mr.ip === m.ipAddress || mr.ips?.includes(m.ipAddress))) ||
                        (m.deviceFingerprint && (mr.deviceFingerprint === m.deviceFingerprint || mr.deviceFingerprints?.includes(m.deviceFingerprint)))
                    )
                );
                const isOnline = m.isOnline;
                const canModMember = canModerateUser(m);

                return (
                  <div
                    key={m.username}
                    className={`p-3 rounded-xl border transition-all ${
                      isBanned
                        ? 'bg-rose-50 border-rose-300 shadow-xs'
                        : isJailed
                        ? 'bg-red-50 border-red-300 shadow-xs'
                        : isOnline
                        ? 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative">
                          <img
                            src={m.avatarUrl || DEFAULT_AVATAR_SVG}
                            alt={m.username}
                            className={`w-10 h-10 rounded-xl object-cover border-2 flex-shrink-0 ${
                              isOnline ? 'border-emerald-500' : 'border-slate-300 grayscale'
                            }`}
                          />
                          <span
                            className={`absolute -top-1 -right-1 w-3 h-3 rounded-full border-2 border-white ${
                              isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                            title={isOnline ? 'متصل الآن' : 'غير متصل (أوفلاين)'}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-black text-xs truncate flex items-center gap-1.5 flex-wrap">
                            {m.nameBannerUrl?.trim() ? (
                              <img
                                src={optimizeCloudinaryImageUrl(m.nameBannerUrl.trim(), { maxWidth: 150, quality: 'low' }) || m.nameBannerUrl.trim()}
                                alt={m.displayName || m.username}
                                title={m.username}
                                className="h-5 max-h-[22px] max-w-[140px] object-contain rounded inline-block drop-shadow-xs"
                              />
                            ) : (
                              <span>{m.displayName || m.username}</span>
                            )}
                            {m.displayName && m.displayName !== m.username && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-300 font-mono">
                                الأصلي: {m.username}
                              </span>
                            )}
                            <span>{m.flag}</span>
                            {m.honorBadge && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold truncate">
                                {m.honorBadge}
                              </span>
                            )}
                          </div>
                          <div
                            className="text-[10px] text-slate-600 truncate max-w-[200px]"
                            style={
                              resolveReadableStatusColor(m.statusColor, true)
                                ? { color: resolveReadableStatusColor(m.statusColor, true) }
                                : undefined
                            }
                          >
                            {m.statusQuote || 'عضو في حسان برو'}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[9px] text-slate-600 mt-0.5 font-mono">
                            <span>🌐 {m.ipAddress || 'غير مسجل'}</span>
                            <span>•</span>
                            <span>📱 {m.deviceInfo || 'جهاز ذكي'}</span>
                            <span>•</span>
                            <span>💎 {m.points || 0} نقطة</span>
                            <span>•</span>
                            <span>❤️ {m.likes || 0}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 flex-shrink-0">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${getRoleBadge(m.role, rolesConfig).badgeClass}`}>
                          {getRoleBadge(m.role, rolesConfig).short}
                        </span>
                        {isOnline ? (
                          <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded text-[9px] font-bold">
                            متصل ({m.currentRoom || 'غرفة'})
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.2 bg-slate-100 text-slate-600 border border-slate-300 rounded text-[9px]">
                            أوفلاين
                          </span>
                        )}
                        {isBanned && (
                          <span className="px-1.5 py-0.2 bg-rose-600 text-white rounded text-[9px] font-black animate-pulse">
                            محظور ⛔
                          </span>
                        )}
                        {isJailed && (
                          <span className="px-1.5 py-0.2 bg-red-600 text-white rounded text-[9px] font-bold">
                            مسجون 🚔
                          </span>
                        )}
                        {isMutedMember && (
                          <span className="px-1.5 py-0.2 bg-amber-600 text-white rounded text-[9px] font-bold">
                            مسكت 🔇
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      {!canModMember ? (
                        <div className="flex items-center gap-1 text-[10px] text-slate-600 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                          <Lock className="w-3 h-3 text-slate-500" />
                          <span>{m.username.toLowerCase() === currentUser.username.toLowerCase() ? 'حسابك الحالي' : `محمي بنظام الصلاحيات الهرمية (${getRoleBadge(m.role, rolesConfig).short})`}</span>
                        </div>
                      ) : (
                        <>
                          {isBanned ? (
                            canGrant('canUnban') && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAdminAction('unban', m.username);
                                  showToast(`تم رفع الحظر وفك الباند عن [${m.username}] بنجاح 🔓`, 'success');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black flex items-center gap-1 cursor-pointer shadow-xs transition-colors"
                                title="رفع الحظر فوراً عن الاسم والـ IP"
                              >
                                <span>🔓 رفع الحظر</span>
                              </button>
                            )
                          ) : (
                            canGrant('canBan') && (
                              <button
                                type="button"
                                onClick={() => {
                                  openConfirmDialog(
                                    'حظر وباند IP',
                                    `هل أنت متأكد من حظر [${m.username}] وعنوان الـ IP [${m.ipAddress || 'غير مسجل'}] نهائياً؟`,
                                    () => {
                                      onAdminAction('ban', m.username, undefined, 'حظر إداري دائم يشمل عنوان الـ IP والحسابات');
                                      showToast(`تم تطبيق الباند وحظر الـ IP لـ [${m.username}]`, 'success');
                                    }
                                  );
                                }}
                                className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-xs"
                                title="حظر العضوية والـ IP نهائياً ومنع الدخول كزائر أو تسجيل جديد"
                              >
                                <Shield className="w-3 h-3" />
                                <span>باند IP</span>
                              </button>
                            )
                          )}

                          {isJailed ? (
                            canGrant('canUnjail') && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAdminAction('unjailUser', m.username);
                                  showToast(`تم الإفراج عن [${m.username}] ونقله للغرفة العامة`, 'success');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 cursor-pointer"
                                title="فك السجن والإفراج"
                              >
                                <span>🕊️ إفراج</span>
                              </button>
                            )
                          ) : (
                            canGrant('canJail') && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAdminAction('jailUser', m.username, undefined, 'إيداع بالسجن بقرار إداري صارم');
                                  showToast(`تم إيداع [${m.username}] في سجن حسان برو`, 'info');
                                }}
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 cursor-pointer"
                                title="إيداع وتثبيت في غرفة السجن"
                              >
                                <span>🚔 سجن</span>
                              </button>
                            )
                          )}

                          {canGrant('canMute') && (
                            <button
                              type="button"
                              onClick={() => {
                                onAdminAction(isMutedMember ? 'unmute' : 'mute', m.username);
                                showToast(
                                  isMutedMember
                                    ? `تم فك الإسكات عن [${m.username}] وجميع الحسابات المرتبطة بجهازه 🔊`
                                    : `تم تطبيق الإسكات الدائم على [${m.username}] وبصمة جهازه وعنوان الـ IP 🔇`,
                                  isMutedMember ? 'success' : 'info'
                                );
                              }}
                              className={`px-2 py-1 rounded-lg border flex items-center gap-1 cursor-pointer transition-colors ${
                                isMutedMember
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 font-bold'
                                  : 'bg-rose-50 hover:bg-rose-100 text-rose-900 border-rose-300'
                              }`}
                              title={isMutedMember ? 'فك الإسكات عن العضو وجهازه' : 'إسكات دائم يشمل العضو وبصمة الجهاز والـ IP'}
                            >
                              <VolumeX className="w-3 h-3" />
                              <span>{isMutedMember ? 'فك الإسكات' : 'إسكات'}</span>
                            </button>
                          )}

                          {canGrant('canChangeRoles') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                const actorLvl = getRoleLevel(currentUser.role);
                                const roleListStr = [...rolesConfig]
                                  .filter((r) => isSupremeHassan || r.level < actorLvl)
                                  .sort((a, b) => b.level - a.level)
                                  .map((r) => `${r.id} (${r.name} - #${r.level})`)
                                  .join('\n');
                                openPromptDialog(
                                  'تغيير الرتبة',
                                  `اختر معرف الرتبة الجديدة لـ [${m.username}]:\n${roleListStr}`,
                                  m.role,
                                  (r) => {
                                    if (r && r.trim()) {
                                      const clean = r.trim().toLowerCase();
                                      const found = rolesConfig.find((x) => x.id.toLowerCase() === clean);
                                      if (found || ['hassan', 'admin', 'super', 'member', 'guest'].includes(clean)) {
                                        if (!isSupremeHassan && getRoleLevel(clean) >= actorLvl) {
                                          showToast('⛔ لا يمكنك ترقية عضو لرتبة مساوية أو أعلى من رتبتك!', 'error');
                                          return;
                                        }
                                        onAdminAction('updateRole', m.username, clean);
                                        showToast(`تمت ترقية رتبة [${m.username}] إلى ${found?.name || clean}`, 'success');
                                      } else {
                                        showToast('الرتبة غير موجودة، يرجى كتابة معرف صحيح من القائمة', 'error');
                                      }
                                    }
                                  }
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border border-emerald-300 flex items-center gap-1 cursor-pointer"
                              title="ترقية أو تغيير الرتبة"
                            >
                              <Award className="w-3 h-3 text-emerald-700" />
                              <span>الرتبة</span>
                            </button>
                          )}

                          {canGrant('canEditPoints') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تعديل النقاط',
                                  `أدخل رصيد النقاط الجديد لـ [${m.username}]:`,
                                  String(m.points || 0),
                                  (pts) => {
                                    if (pts.trim() !== '' && !isNaN(Number(pts))) {
                                      onAdminAction('updatePoints', m.username, Number(pts));
                                      showToast(`تم تعديل نقاط [${m.username}] إلى ${pts}`, 'success');
                                    }
                                  },
                                  '0',
                                  'number'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 cursor-pointer"
                              title="تعديل رصيد النقاط"
                            >
                              <span>💎 نقاط</span>
                            </button>
                          )}

                          {canGrant('canEditLikes') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تعديل اللايكات',
                                  `أدخل عدد اللايكات الجديد لـ [${m.username}]:`,
                                  String(m.likes || 0),
                                  (lks) => {
                                    if (lks.trim() !== '' && !isNaN(Number(lks))) {
                                      onAdminAction('updateLikes', m.username, Number(lks));
                                      showToast(`تم تعديل لايكات [${m.username}] إلى ${lks}`, 'success');
                                    }
                                  },
                                  '0',
                                  'number'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 flex items-center gap-1 cursor-pointer"
                              title="تعديل اللايكات"
                            >
                              <Heart className="w-3 h-3 text-rose-600" />
                              <span>لايكات</span>
                            </button>
                          )}

                          {canGrant('canEditMemberProfile') && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تعديل الزخرفة واسم العرض',
                                  `أدخل الزخرفة الجديدة لـ [${m.username}] (يبقى الاسم الأصلي للدخول ثابتاً):`,
                                  m.displayName || m.username,
                                  (newN) => {
                                    if (newN && newN.trim() && newN.trim() !== (m.displayName || m.username)) {
                                      onAdminAction('updateDisplayName', m.username, newN.trim());
                                      showToast(`تم تعديل زخرفة [${m.username}] إلى [${newN.trim()}]`, 'success');
                                    }
                                  }
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 cursor-pointer"
                              title="تعديل الزخرفة واسم العرض مع بقاء الاسم الأصلي للدخول ثابتاً"
                            >
                              <Edit3 className="w-3 h-3 text-cyan-700" />
                              <span>تعديل الزخرفة</span>
                            </button>
                          )}

                          {canGrant('canAssignBanner') && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تعديل بنر الاسم',
                                  `أدخل رابط البنر المصور 500x50 لـ [${m.username}] (أو اتركه فارغاً لإلغاء البنر):`,
                                  m.nameBannerUrl || '',
                                  (bUrl) => {
                                    if (onAssignMemberBanner) {
                                      onAssignMemberBanner(m.username, bUrl.trim());
                                    }
                                    showToast(bUrl.trim() ? `تم حفظ بنر الاسم لـ [${m.username}] 🖼️` : `تم حذف بنر [${m.username}]`, 'success');
                                  },
                                  'https://...'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 cursor-pointer"
                              title="تحديد أو تغيير بنر الاسم المصور 500x50 لهذا العضو"
                            >
                              <Image className="w-3 h-3 text-amber-700" />
                              <span>{m.nameBannerUrl ? 'تعديل البنر 🖼️' : 'إسناد بنر 🖼️'}</span>
                            </button>
                          )}

                          {canGrant('canChangeMemberPassword') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تغيير كلمة المرور',
                                  `أدخل كلمة المرور الجديدة للعضو [${m.username}] عند النسيان:`,
                                  '',
                                  (newPass) => {
                                    if (newPass && newPass.trim().length >= 6) {
                                      onAdminAction('updatePassword', m.username, newPass.trim());
                                      showToast(`تم تعيين كلمة مرور جديدة للعضو [${m.username}] بنجاح 🔑`, 'success');
                                    } else {
                                      showToast('يجب أن تتكون كلمة المرور من 6 خانات على الأقل', 'error');
                                    }
                                  },
                                  'كلمة مرور جديدة (6 أحرف فأكثر)',
                                  'password'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 flex items-center gap-1 cursor-pointer"
                              title="تغيير كلمة المرور للعضو عند نسيانها"
                            >
                              <Key className="w-3 h-3 text-amber-700" />
                              <span>تغيير كلمة المرور 🔑</span>
                            </button>
                          )}

                          {canGrant('canWarn') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedUser({
                                  id: m.username,
                                  username: m.username,
                                  displayName: m.displayName,
                                  role: m.role,
                                  room: 'خارج الغرف',
                                  avatarSeed: m.username,
                                  flag: m.flag || '',
                                  likes: m.likes || 0,
                                  points: m.points || 0,
                                  statusQuote: m.statusQuote || '',
                                  isVoice: false,
                                  micSlot: null,
                                  isMuted: false,
                                  isTextMuted: false,
                                  isSpeaking: false
                                });
                                setUserActionType('warn');
                                setActionValue('يرجى احترام المتواجدين والالتزام بآداب الحديث.');
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 cursor-pointer"
                              title="إرسال تنبيه إداري (يصل فوراً أو عند أول دخول للعضو)"
                            >
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                              <span>✉ تنبيه</span>
                            </button>
                          )}

                          {canGrant('canAssignBadge') && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'وسام شرفي',
                                  `أدخل الوسام أو اللقب الشرفي لـ [${m.username}] (اتركه فارغاً للإزالة):`,
                                  m.honorBadge || '👑 صقر ذهبي',
                                  (b) => {
                                    onAdminAction('assignHonorBadge', m.username, b.trim() || undefined);
                                    showToast(`تم تحديث الوسام الشرفي لـ [${m.username}]`, 'success');
                                  }
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 cursor-pointer"
                              title="منح أو تعديل وسام شرفي"
                            >
                              <Star className="w-3 h-3 text-amber-600" />
                              <span>وسام</span>
                            </button>
                          )}

                          {canGrant('canRevealNicks') && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onRevealNicks) {
                                  onRevealNicks(m.username);
                                } else {
                                  onAdminAction('revealNicks', m.username);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-300 flex items-center gap-1 cursor-pointer transition-colors"
                              title="كشف النكات والعضويات المسجلة من هذا الجهاز والـ IP"
                            >
                              <Search className="w-3 h-3 text-indigo-700" />
                              <span>🔍 كشف نكات</span>
                            </button>
                          )}

                          {canGrant('canDeleteAccounts') && canModerateUser(m) && (
                            <button
                              type="button"
                              onClick={() => {
                                openConfirmDialog(
                                  'حذف العضوية نهائياً',
                                  `هل أنت متأكد من حذف عضوية [${m.username}] نهائياً من قاعدة البيانات؟`,
                                  () => {
                                    onAdminAction('deleteAccount', m.username);
                                    showToast(`تم حذف عضوية [${m.username}] نهائياً`, 'info');
                                  }
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 flex items-center gap-1 cursor-pointer"
                              title="حذف الحساب نهائياً من قاعدة البيانات"
                            >
                              <Trash2 className="w-3 h-3 text-rose-600" />
                              <span>حذف العضوية</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              };
              return filteredRegisteredMembers.length > 50 ? (
                <VirtualizedSimpleList
                  items={filteredRegisteredMembers}
                  estimateHeight={190}
                  className="max-h-[65vh] pr-0.5"
                  renderItem={(m) => (
                    <div key={m.username} className="pb-2">
                      {renderRegisteredMemberCard(m)}
                    </div>
                  )}
                />
              ) : (
                filteredRegisteredMembers.map(renderRegisteredMemberCard)
              );
            })()}
          </div>
        ) : (
          <div className="space-y-2">
            {filteredUsers.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-xs bg-white rounded-xl border border-dashed border-slate-300">
                لا يوجد أعضاء يطابقون خيارات البحث والفلتر.
              </div>
            ) : (
              filteredUsers.map((user) => {
                const isSelf = user.id === currentUser.id;
                const canMod = canModerateUser(user);
                const roleBadge = getRoleBadge(user.role, rolesConfig);

                return (
                  <div
                    key={user.id}
                    className={`p-3 rounded-xl border transition-all ${
                      user.isJailed || user.room === 'سجن حسان برو'
                        ? 'bg-red-50 border-red-300 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={user.avatarUrl || DEFAULT_AVATAR_SVG}
                          alt={user.username}
                          onClick={() => onOpenUserProfile(user)}
                          className="w-10 h-10 rounded-xl object-cover border-2 border-amber-500 cursor-pointer flex-shrink-0 hover:scale-105 transition-transform"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-black text-xs truncate flex items-center gap-1.5">
                            {user.nameBannerUrl?.trim() ? (
                              <img
                                src={optimizeCloudinaryImageUrl(user.nameBannerUrl.trim(), { maxWidth: 150, quality: 'low' }) || user.nameBannerUrl.trim()}
                                alt={user.username}
                                title={user.username}
                                className="h-5 max-h-[22px] max-w-[140px] object-contain rounded inline-block drop-shadow-xs"
                              />
                            ) : (
                              <span className="inline-flex items-center gap-1 flex-wrap">
                                <span>{resolveDisplayName(user.username, user.displayName)}</span>
                                {user.displayName && user.displayName !== user.username && (
                                  <span className="text-[9px] text-slate-500 font-normal">({user.username})</span>
                                )}
                              </span>
                            )}
                            <span>{user.flag}</span>
                            {user.honorBadge && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold truncate">
                                {user.honorBadge}
                              </span>
                            )}
                          </div>
                          <div
                            className="text-[10px] text-slate-600 truncate max-w-[200px]"
                            style={
                              resolveReadableStatusColor(user.statusColor, true)
                                ? { color: resolveReadableStatusColor(user.statusColor, true) }
                                : undefined
                            }
                          >
                            {user.statusQuote || 'عضو في حسان برو'}
                          </div>
                          <div className="flex items-center gap-2 text-[9px] text-slate-600 mt-0.5 font-mono">
                            <span>🌐 {user.ipAddress || 'غير مسجل'}</span>
                            <span>•</span>
                            <span>غرفة: {user.room}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 flex-shrink-0">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${roleBadge.badgeClass}`}>
                          {roleBadge.short}
                        </span>
                        {user.micSlot !== null && (
                          <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-900 border border-emerald-300 rounded text-[9px] font-bold flex items-center gap-0.5">
                            <Mic className="w-2.5 h-2.5 text-emerald-700" />
                            <span>مايك {user.micSlot}</span>
                          </span>
                        )}
                        {user.isTextMuted && (
                          <span className="px-1.5 py-0.5 bg-rose-100 text-rose-900 border border-rose-300 rounded text-[9px] font-bold">
                            مسكت 🔇
                          </span>
                        )}
                        {(user.isJailed || user.room === 'سجن حسان برو') && (
                          <span className="px-1.5 py-0.5 bg-red-600 text-white rounded text-[9px] font-bold animate-pulse">
                            مسجون 🚔
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      {isSelf ? (
                        <span className="text-[10px] text-slate-600 font-semibold px-2 py-0.5 bg-slate-100 rounded border border-slate-200">
                          (حسابك الحالي)
                        </span>
                      ) : canMod ? (
                        <>
                          {canGrant('canWarn') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('warn');
                                setActionValue('يرجى احترام المتواجدين والالتزام بآداب الحديث.');
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="إرسال تنبيه إداري رسمي للعضو"
                            >
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                              <span>✉ تنبيه</span>
                            </button>
                          )}

                          {canGrant('canMute') && (
                            <button
                              onClick={() => onAdminAction(user.isTextMuted ? 'unmute' : 'mute', user.username)}
                              className={`px-2 py-1 rounded-lg border flex items-center gap-1 transition-colors cursor-pointer ${
                                user.isTextMuted
                                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 font-bold'
                                  : 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100'
                              }`}
                              title={user.isTextMuted ? 'فك الإسكات عن العضو وجهازه' : 'إسكات دائم (كتابي وصوتي + بصمة الجهاز والـ IP)'}
                            >
                              <VolumeX className="w-3 h-3" />
                              <span>{user.isTextMuted ? 'فك الإسكات' : 'إسكات'}</span>
                            </button>
                          )}

                          {canGrant('canKick') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('kick');
                                setActionReason('مخالفة قوانين الشات والآداب العامة');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-100 text-rose-900 border border-slate-300 hover:border-rose-400 flex items-center gap-1 transition-colors cursor-pointer"
                              title="طرد العضو من الروم"
                            >
                              <UserX className="w-3 h-3" />
                              <span>طرد</span>
                            </button>
                          )}

                          {(canGrant('canTempBan') || canGrant('canBan')) && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('tempBan');
                                setBanDurationMinutes('60');
                                setActionReason('مخالفة قوانين الدردشة');
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                              title="باند مؤقت بالدقائق"
                            >
                              <Clock className="w-3 h-3" />
                              <span>باند مؤقت</span>
                            </button>
                          )}

                          {canGrant('canBan') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('ban');
                                setActionReason('مخالفة شروط وقوانين حسان برو');
                              }}
                              className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                              title="حظر دائم وباند"
                            >
                              <Shield className="w-3 h-3" />
                              <span>باند</span>
                            </button>
                          )}

                          {user.isJailed || user.room === 'سجن حسان برو' ? (
                            canGrant('canUnjail') && (
                              <button
                                onClick={() => onAdminAction('unjailUser', user.username)}
                                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                title="فك السجن والإفراج"
                              >
                                <span>🕊️ إفراج</span>
                              </button>
                            )
                          ) : (
                            canGrant('canJail') && (
                              <button
                                onClick={() => {
                                  setSelectedUser(user);
                                  setUserActionType('jail');
                                  setActionReason('توقيف وتأديب لمخالفة القوانين');
                                }}
                                className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
                                title="إيداع في غرفة السجن"
                              >
                                <span>🚔 سجن</span>
                              </button>
                            )
                          )}

                          {user.micSlot !== null && canGrant('canPullMic') && (
                            <button
                              onClick={() => onAdminAction('pullMic', user.username)}
                              className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-bold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                              title="سحب المايك من العضو"
                            >
                              <MicOff className="w-3 h-3" />
                              <span>سحب المايك</span>
                            </button>
                          )}

                          {canGrant('canEditMemberProfile') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('resetName');
                                setActionValue(`عضو_محترم_${Math.floor(100 + Math.random() * 900)}`);
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="استبدال الاسم المخالف"
                            >
                              <Edit3 className="w-3 h-3 text-cyan-700" />
                              <span>تعديل الاسم</span>
                            </button>
                          )}

                          {canGrant('canAssignBanner') && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تعديل بنر الاسم',
                                  `أدخل رابط البنر المصور 500x50 لـ [${user.username}] (أو اتركه فارغاً لإلغاء البنر):`,
                                  user.nameBannerUrl || '',
                                  (bUrl) => {
                                    if (onAssignMemberBanner) {
                                      onAssignMemberBanner(user.username, bUrl.trim());
                                    }
                                    showToast(bUrl.trim() ? `تم حفظ بنر الاسم لـ [${user.username}] 🖼️` : `تم حذف بنر [${user.username}]`, 'success');
                                  },
                                  'https://...'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="تحديد أو تغيير بنر الاسم المصور 500x50 لهذا العضو"
                            >
                              <Image className="w-3 h-3 text-amber-700" />
                              <span>{user.nameBannerUrl ? 'تعديل البنر 🖼️' : 'إسناد بنر 🖼️'}</span>
                            </button>
                          )}

                          {canGrant('canAssignBadge') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('badge');
                                setActionValue(user.honorBadge || '👑 صقر ذهبي');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="منح أو تعديل وسام شرفي"
                            >
                              <Star className="w-3 h-3 text-amber-600" />
                              <span>وسام</span>
                            </button>
                          )}

                          {canGrant('canChangeRoles') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('role');
                                setActionValue(user.role);
                              }}
                              className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border border-emerald-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="ترقية أو تغيير الرتبة"
                            >
                              <Award className="w-3 h-3 text-emerald-700" />
                              <span>الرتبة</span>
                            </button>
                          )}

                          {canGrant('canChangeMemberPassword') && (
                            <button
                              type="button"
                              onClick={() => {
                                openPromptDialog(
                                  'تغيير كلمة المرور',
                                  `أدخل كلمة المرور الجديدة للعضو [${user.username}] عند النسيان:`,
                                  '',
                                  (newPass) => {
                                    if (newPass && newPass.trim().length >= 6) {
                                      onAdminAction('updatePassword', user.username, newPass.trim());
                                      showToast(`تم تعيين كلمة مرور جديدة للعضو [${user.username}] بنجاح 🔑`, 'success');
                                    } else {
                                      showToast('يجب أن تتكون كلمة المرور من 6 خانات على الأقل', 'error');
                                    }
                                  },
                                  'كلمة مرور جديدة (6 أحرف فأكثر)',
                                  'password'
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="تغيير كلمة المرور للعضو عند نسيانها"
                            >
                              <Key className="w-3 h-3 text-amber-700" />
                              <span>تغيير كلمة المرور 🔑</span>
                            </button>
                          )}

                          {canGrant('canMoveUsers') && (
                            <button
                              onClick={() => {
                                setSelectedUser(user);
                                setUserActionType('move');
                                setActionValue(roomsList[0]?.id || 'الغرفة العامة');
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="نقل لغرفة أخرى"
                            >
                              <span>🚪 نقل</span>
                            </button>
                          )}

                          {user.avatarUrl && canGrant('canDeleteAvatar') && (
                            <button
                              onClick={() => {
                                openConfirmDialog(
                                  'حذف الصورة الشخصية',
                                  `هل أنت متأكد من حذف صورة ${user.username} المخالفة؟`,
                                  () => {
                                    onAdminAction('deleteAvatar', user.username);
                                  }
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="حذف الصورة المخالفة"
                            >
                              <Trash2 className="w-3 h-3 text-rose-600" />
                              <span>الصورة</span>
                            </button>
                          )}

                          {canGrant('canRevealNicks') && (
                            <button
                              onClick={() => {
                                if (onRevealNicks) {
                                  onRevealNicks(user.username);
                                } else {
                                  onAdminAction('revealNicks', user.username);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-300 flex items-center gap-1 transition-colors cursor-pointer"
                              title="كشف الآي بي والأسماء والعضويات التي دخل بها هذا العضو"
                            >
                              <Search className="w-3 h-3 text-indigo-700" />
                              <span>🔍 كشف نكات</span>
                            </button>
                          )}

                          <button
                            onClick={() => onOpenUserProfile(user)}
                            className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-black border border-amber-300 flex items-center gap-1 transition-colors cursor-pointer"
                            title="فتح الملف الشخصي الكامل"
                          >
                            <span>✏️ البروفايل</span>
                          </button>
                        </>
                      ) : (
                        <div className="flex items-center gap-1 text-[10px] text-slate-600 bg-slate-100 px-2 py-1 rounded border border-slate-200">
                          <Lock className="w-3 h-3 text-slate-500" />
                          <span>محمي بنظام الصلاحيات الهرمية ({roleBadge.short})</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* MODAL: ACTION DIALOG FOR KICK, BAN, JAIL, RESET NAME, BADGE, ROLE */}
      {selectedUser && userActionType && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedUser(null);
              setUserActionType(null);
            }
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 animate-in fade-in"
        >
          <div className="bg-white border border-slate-300 rounded-2xl w-full max-w-sm p-4 space-y-3 text-black shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <h4 className="font-black text-sm text-black flex items-center gap-1.5">
                {userActionType === 'kick' && '🚫 تأكيد طرد المستخدم'}
                {userActionType === 'tempBan' && '⏰ تأكيد الباند المؤقت بالدقائق'}
                {userActionType === 'ban' && '⛔ تأكيد الباند والحظر الدائم'}
                {userActionType === 'warn' && '⚠️ إرسال تنبيه إداري رسمي'}
                {userActionType === 'jail' && '🚔 إيداع العضو في السجن والتأديب'}
                {userActionType === 'resetName' && '✏️ تغيير وتعديل الاسم المخالف'}
                {userActionType === 'badge' && '🎖️ منح وتعديل الوسام الشرفي'}
                {userActionType === 'role' && '👑 ترقية وتعيين رتبة العضو'}
                {userActionType === 'move' && '🚪 نقل العضو لغرفة أخرى'}
              </h4>
              <button
                onClick={() => {
                  setSelectedUser(null);
                  setUserActionType(null);
                }}
                className="text-slate-500 hover:text-black font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="text-xs text-slate-700">
              العضو المستهدف: <strong className="text-black font-black">{selectedUser.username}</strong> ({selectedUser.role})
            </div>

            {userActionType === 'tempBan' && (
              <div className="space-y-1.5 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                <label className="text-[11px] font-bold text-amber-900">مدة الباند المؤقت (بالدقائق):</label>
                <input
                  type="number"
                  min={1}
                  max={525600}
                  value={banDurationMinutes}
                  onChange={(e) => setBanDurationMinutes(e.target.value)}
                  className="w-full p-2 rounded-xl text-xs bg-white border border-amber-300 text-black font-bold outline-none focus:border-amber-500"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {[
                    { label: '15 دقيقة', val: '15' },
                    { label: 'ساعة', val: '60' },
                    { label: '24 ساعة', val: '1440' },
                    { label: 'أسبوع', val: '10080' }
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => setBanDurationMinutes(preset.val)}
                      className="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10px] text-amber-900 hover:bg-amber-100 cursor-pointer font-bold"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(userActionType === 'kick' || userActionType === 'tempBan' || userActionType === 'ban' || userActionType === 'jail') && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-700">سبب الإجراء:</label>
                <input
                  type="text"
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-amber-500"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {['سب وقذف', 'روابط إعلانية', 'مضايقة الأعضاء', 'إساءة استخدام المايك'].map((quickReason) => (
                    <button
                      key={quickReason}
                      onClick={() => setActionReason(quickReason)}
                      className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] text-black hover:bg-slate-200 cursor-pointer"
                    >
                      {quickReason}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {userActionType === 'warn' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-700">نص التنبيه الإداري (يُسلّم فوراً أو فور دخول العضو إذا كان غير متصل):</label>
                <textarea
                  rows={2}
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  placeholder="اكتب نص التنبيه..."
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-amber-500 resize-none"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {[
                    'يرجى احترام المتواجدين والالتزام بآداب الحديث.',
                    'ممنوع نشر الروابط والإعلانات في الشات.',
                    'تنبيه إداري أخير: الالتزام بقواعد الشات تجنباً للطرد أو الباند.'
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setActionValue(preset)}
                      className="px-2 py-0.5 rounded bg-amber-50 border border-amber-300 text-[10px] text-amber-900 hover:bg-amber-100 cursor-pointer text-right"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {userActionType === 'resetName' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-700">الاسم الجديد البديل:</label>
                <input
                  type="text"
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-amber-500"
                />
              </div>
            )}

            {userActionType === 'badge' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-slate-700">الوسام أو اللقب الشرفي:</label>
                <input
                  type="text"
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  placeholder="مثال: 👑 صقر ذهبي أو 💎 عضو VIP"
                  className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none focus:border-amber-500"
                />
                <div className="flex flex-wrap gap-1 pt-1">
                  {['👑 صقر ذهبي', '💎 كبار الشخصيات VIP', '⭐ نجم الأسبوع', '🏆 بطل المسابقات', '🛡️ مشرف شرفي'].map((b) => (
                    <button
                      key={b}
                      onClick={() => setActionValue(b)}
                      className="px-2 py-0.5 rounded bg-amber-50 border border-amber-300 text-[10px] text-amber-900 hover:bg-amber-100 cursor-pointer font-bold"
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {userActionType === 'role' && (
              <div className="space-y-1.5 bg-indigo-50 p-2.5 rounded-xl border border-indigo-200">
                <label className="text-xs font-bold text-indigo-900">اختر الرتبة الجديدة:</label>
                <select
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full p-2.5 rounded-xl text-xs bg-white border-2 border-indigo-300 text-black font-black outline-none focus:border-indigo-500 shadow-xs"
                >
                  {[...rolesConfig]
                    .filter((r) => isSupremeHassan || r.level < getRoleLevel(currentUser.role))
                    .sort((a, b) => b.level - a.level)
                    .map((r) => (
                      <option key={r.id} value={r.id} className="bg-white text-black font-bold py-1">
                        {r.name} (#{r.level})
                      </option>
                    ))}
                </select>
              </div>
            )}

            {userActionType === 'move' && (
              <div className="space-y-1.5 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                <label className="text-xs font-bold text-amber-900">اختر الغرفة المراد النقل إليها:</label>
                <select
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  className="w-full p-2.5 rounded-xl text-xs bg-white border-2 border-amber-300 text-black font-black outline-none focus:border-amber-500 shadow-xs"
                >
                  {roomsList.map((r) => (
                    <option key={r.id} value={r.id} className="bg-white text-black font-bold py-1">
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => {
                  setSelectedUser(null);
                  setUserActionType(null);
                }}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                onClick={() => {
                  if (userActionType === 'kick') {
                    onAdminAction('kick', selectedUser.username, undefined, actionReason);
                  } else if (userActionType === 'tempBan') {
                    const mins = Math.max(1, Math.min(525600, Math.floor(Number(banDurationMinutes) || 60)));
                    onAdminAction('tempBan', selectedUser.username, mins, actionReason);
                  } else if (userActionType === 'ban') {
                    onAdminAction('ban', selectedUser.username, undefined, actionReason);
                  } else if (userActionType === 'warn') {
                    onAdminAction('warn', selectedUser.username, actionValue.trim() || 'يرجى الالتزام بقوانين حسان برو واحترام المتواجدين.');
                  } else if (userActionType === 'jail') {
                    onAdminAction('jailUser', selectedUser.username, undefined, actionReason);
                  } else if (userActionType === 'resetName') {
                    onAdminAction('resetName', selectedUser.username, actionValue);
                  } else if (userActionType === 'badge') {
                    onAdminAction('assignHonorBadge', selectedUser.username, actionValue);
                  } else if (userActionType === 'role') {
                    onAdminAction('updateRole', selectedUser.username, actionValue);
                  } else if (userActionType === 'move') {
                    onAdminAction('moveRoom', selectedUser.username, actionValue);
                  }
                  setSelectedUser(null);
                  setUserActionType(null);
                }}
                className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
              >
                تأكيد وتنفيذ ✅
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
