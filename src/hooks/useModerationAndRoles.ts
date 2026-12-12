import { useState, useCallback, useMemo } from 'react';
import type { User, RoleDefinition, RolePermissions } from '../types/chat';
import { readDeltaCache } from '../utils/clientDeltaCache';
import { evaluateRolePermission, getRoleLevelFromConfig } from '../utils/permissions';

interface UseModerationAndRolesParams {
  rolesConfig: RoleDefinition[];
  currentUser: User | null;
}

export function useModerationAndRoles({ rolesConfig, currentUser }: UseModerationAndRolesParams) {
  const [rolePermissions, setRolePermissions] = useState<Record<string, RolePermissions>>(() => {
    const cached = readDeltaCache().data.rolePermissions;
    return cached && typeof cached === 'object' ? cached : {};
  });

  const hasUserPermission = useCallback(
    (user: User | null | undefined, permKey: string): boolean => {
      if (!user) return false;
      return evaluateRolePermission(user.role, permKey, rolePermissions, rolesConfig);
    },
    [rolePermissions, rolesConfig]
  );

  const getRoleLevel = useCallback(
    (roleId?: string): number => {
      return getRoleLevelFromConfig(roleId, rolesConfig);
    },
    [rolesConfig]
  );

  const userCanFilter = Boolean(hasUserPermission(currentUser, 'canFilter'));
  const userCanDeleteMessage = Boolean(hasUserPermission(currentUser, 'canDeleteMessage'));
  const userCanUseAvatarFrame = Boolean(hasUserPermission(currentUser, 'canUseAvatarFrame'));
  const userCanUseMemberBg = Boolean(hasUserPermission(currentUser, 'canUseMemberBg'));
  const userCanManageMembershipCatalog = Boolean(hasUserPermission(currentUser, 'canManageMembershipCatalog'));
  const userCanEditRoomBanner = Boolean(
    hasUserPermission(currentUser, 'canEditRoomBanner') ||
      hasUserPermission(currentUser, 'canChangeRoomSettings')
  );

  const userCanAccessControlPanel = Boolean(hasUserPermission(currentUser, 'canAccessControlPanel'));
  const userCanPinMessage = Boolean(hasUserPermission(currentUser, 'canPinMessage'));
  const userCanPullMic = Boolean(hasUserPermission(currentUser, 'canPullMic'));
  const userCanClearRoomChat = Boolean(hasUserPermission(currentUser, 'canClearRoomChat'));
  const userCanLockRoom = Boolean(hasUserPermission(currentUser, 'canLockRoom'));
  const userCanLockVoice = Boolean(hasUserPermission(currentUser, 'canLockVoice'));

  const userCanManageRoomSettings = Boolean(
    currentUser &&
      ((currentUser.role || '').trim().toLowerCase() === 'hassan' ||
        hasUserPermission(currentUser, 'canChangeRoomSettings') ||
        hasUserPermission(currentUser, 'canEditRoomBanner') ||
        hasUserPermission(currentUser, 'canLockRoom') ||
        hasUserPermission(currentUser, 'canLockVoice') ||
        hasUserPermission(currentUser, 'canClearRoomChat'))
  );

  const canViewerSeeUser = useCallback(
    (targetUser?: { username?: string; role?: string; isGhost?: boolean } | null): boolean => {
      if (!targetUser) return false;
      if (!targetUser.isGhost) return true;
      if (currentUser && targetUser.username && targetUser.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase()) return true;
      const viewerLevel = currentUser ? getRoleLevel(currentUser.role) : 0;
      const targetGhostLevel = getRoleLevel(targetUser.role);
      return viewerLevel >= targetGhostLevel;
    },
    [currentUser, getRoleLevel]
  );

  const ROLE_HIERARCHY = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const r of rolesConfig) {
      map[r.id] = r.level;
    }
    if (!map.hassan) map.hassan = 100000;
    if (!map.admin) map.admin = 100;
    if (!map.super) map.super = 75;
    if (!map.member) map.member = 50;
    if (!map.guest) map.guest = 10;
    return map;
  }, [rolesConfig]);

  const getRoleBadge = useCallback(
    (role: string) => {
      const clean = (role || '').trim().toLowerCase();
      const customRole = rolesConfig.find((r) => r.id.toLowerCase() === clean);
      if (customRole && !['admin', 'super', 'member', 'guest'].includes(customRole.id)) {
        return {
          title: `${customRole.name} (#${customRole.level})`,
          short: customRole.name,
          badgeClass: customRole.badgeColor || 'bg-amber-600 text-white',
          borderClass: 'border-amber-500',
          textClass: 'text-amber-400',
          description: `رتبة مخصصة بالمستوى #${customRole.level}`
        };
      }

      switch (clean) {
        case 'admin':
          return {
            title: customRole?.name || '👑 مدير النظام (Admin)',
            short: customRole?.name || 'مدير النظام',
            badgeClass: customRole?.badgeColor || 'bg-red-600 text-white',
            borderClass: 'border-red-600',
            textClass: 'text-red-600',
            description: 'كامل الصلاحيات (حذف صور، طرد، باند، إسكات، تعديل بيانات، وترقيات)'
          };
        case 'super':
          return {
            title: customRole?.name || '🛡️ سوبر إداري (Super)',
            short: customRole?.name || 'مشرف سوبر',
            badgeClass: customRole?.badgeColor || 'bg-amber-600 text-white',
            borderClass: 'border-amber-600',
            textClass: 'text-amber-600',
            description: 'صلاحيات إشرافية (حذف صور المخالفين، طرد، وإسكات الأعضاء والزوار)'
          };
        case 'member':
          return {
            title: customRole?.name || '🎖️ عضو معتمد (Member)',
            short: customRole?.name || 'عضو مسجل',
            badgeClass: customRole?.badgeColor || 'bg-indigo-600 text-white',
            borderClass: 'border-indigo-600',
            textClass: 'text-indigo-600',
            description: 'عضوية معتمدة وميزات تفاعلية واجتماعية'
          };
        default:
          return {
            title: customRole?.name || '👤 زائر (Guest)',
            short: customRole?.name || 'زائر',
            badgeClass: customRole?.badgeColor || 'bg-slate-600 text-white',
            borderClass: 'border-slate-400',
            textClass: 'text-slate-600',
            description: 'زائر عادي بدون صلاحيات إدارية'
          };
      }
    },
    [rolesConfig]
  );

  const canActorModerate = useCallback(
    (actor: User | null, target: User | null, action: string): { allowed: boolean; reason?: string } => {
      if (!actor) return { allowed: false, reason: 'يجب تسجيل الدخول أولاً' };
      const actorLevel = getRoleLevel(actor.role);

      if (target) {
        if (target.id === actor.id && ['kick', 'kickFromRoom', 'ban', 'mute', 'muteVoice', 'deleteAvatar', 'jailUser'].includes(action)) {
          return { allowed: false, reason: 'لا يمكنك تطبيق هذا الإجراء على نفسك.' };
        }
        if (target.username.toLowerCase() === actor.username.toLowerCase() && ['kick', 'kickFromRoom', 'ban', 'jailUser'].includes(action)) {
          return { allowed: false, reason: 'لا يمكنك تطبيق هذا الإجراء على حسابك الشخصي.' };
        }

        const targetLevel = getRoleLevel(target.role);

        if ((actor.role || '').trim().toLowerCase() !== 'hassan' && targetLevel >= actorLevel) {
          return {
            allowed: false,
            reason: `لا تملك صلاحية التحكم برتبة مساوية أو أعلى منك (رقم رتبتك: ${actorLevel} ورقم رتبة المستهدف: ${targetLevel}). التحكم متاح فقط لمن هم أقل منك رقماً.`
          };
        }
      }

      if ((actor.role || '').trim().toLowerCase() === 'hassan') {
        return { allowed: true };
      }

      const permMap: Record<string, string> = {
        ban: 'canBan',
        tempBan: 'canTempBan',
        unban: 'canUnban',
        kick: 'canKick',
        kickFromRoom: 'canKick',
        mute: 'canMute',
        unmute: 'canMute',
        unmuteText: 'canMute',
        getMutedList: 'canMute',
        muteVoice: 'canMuteVoice',
        unmuteVoice: 'canMuteVoice',
        pullMic: 'canPullMic',
        warn: 'canWarn',
        jailUser: 'canJail',
        unjailUser: 'canUnjail',
        deleteAvatar: 'canDeleteAvatar',
        updateAvatar: 'canEditMemberProfile',
        updateQuote: 'canEditMemberProfile',
        updateUsername: 'canEditMemberProfile',
        updateDisplayName: 'canEditMemberProfile',
        resetName: 'canEditMemberProfile',
        toggleRoyalEntry: 'canManageRoyalEntry',
        updateLikes: 'canEditLikes',
        updatePoints: 'canEditPoints',
        updateRole: 'canChangeRoles',
        updatePassword: 'canChangeMemberPassword',
        moveRoom: 'canMoveUsers',
        pullAllUsers: 'canMoveUsers',
        deleteAccount: 'canDeleteAccounts',
        revealNicks: 'canRevealNicks',
        lockRoomChat: 'canLockRoom',
        setSlowMode: 'canSetSlowMode',
        lockRoomVoice: 'canLockVoice',
        setRoomPassword: 'canChangeRoomSettings',
        createRoom: 'canChangeRoomSettings',
        editRoom: 'canChangeRoomSettings',
        deleteRoom: 'canChangeRoomSettings',
        globalClearChat: 'canClearRoomChat',
        globalBroadcast: 'canBroadcast',
        broadcastMessage: 'canBroadcast',
        adminSiren: 'canBroadcast'
      };

      const requiredPerm = permMap[action];
      if (!requiredPerm) {
        return { allowed: false, reason: 'هذه الميزة غير متاحة أو لا تملك صلاحية تنفيذها.' };
      }

      const granted =
        action === 'tempBan'
          ? hasUserPermission(actor, 'canTempBan') || hasUserPermission(actor, 'canBan')
          : hasUserPermission(actor, requiredPerm);
      if (!granted) {
        return { allowed: false, reason: `عفواً، رتبتك لا تملك الصلاحية المطلوبة (${requiredPerm}) لتنفيذ هذا الإجراء.` };
      }

      return { allowed: true };
    },
    [getRoleLevel, hasUserPermission]
  );

  const canBroadcastGlobalAppearance = useCallback(
    (user?: User | null): boolean => {
      if (!user) return false;
      if ((user.role || '').trim().toLowerCase() === 'hassan') return true;
      return hasUserPermission(user, 'canChangeGlobalTheme');
    },
    [hasUserPermission]
  );

  return {
    rolePermissions,
    setRolePermissions,
    hasUserPermission,
    getRoleLevel,
    ROLE_HIERARCHY,
    getRoleBadge,
    canViewerSeeUser,
    canActorModerate,
    canBroadcastGlobalAppearance,
    userCanFilter,
    userCanDeleteMessage,
    userCanUseAvatarFrame,
    userCanUseMemberBg,
    userCanManageMembershipCatalog,
    userCanEditRoomBanner,
    userCanManageRoomSettings,
    userCanAccessControlPanel,
    userCanPinMessage,
    userCanPullMic,
    userCanClearRoomChat,
    userCanLockRoom,
    userCanLockVoice
  };
}
