import type { RoleDefinition } from '../types/chat';

export type { RoleDefinition };

export interface RoleLevelEntry {
  id: string;
  level: number;
}

export type RolePermissionsMatrix = Record<string, Record<string, boolean | undefined> | undefined>;

export const SUPER_DEFAULT_PERMISSIONS = new Set<string>([
  'canSendText',
  'canSendMedia',
  'canSendVoiceNotes',
  'canDeleteMessage',
  'canDeleteMessages',
  'canPinMessage',
  'canClearRoomChat',
  'canLockRoom',
  'canSetSlowMode',
  'canChangeRoomSettings',
  'canEditRoomBanner',
  'canManageRooms',
  'canCreateRooms',
  'canTakeMic',
  'canPullMic',
  'canMuteVoice',
  'canLockVoice',
  'canStartLive',
  'canWatchTogether',
  'canPullWatchTogether',
  'canWarn',
  'canMute',
  'canMuteText',
  'canKick',
  'canTempBan',
  'canJail',
  'canUnjail',
  'canEditMemberProfile',
  'canEditMemberData',
  'canDeleteAvatar',
  'canAssignBanner',
  'canAssignBadge',
  'canUseAvatarFrame',
  'canUseMemberBg',
  'canManageMembershipCatalog',
  'canMoveUsers',
  'canAccessControlPanel',
  'canFilter',
  'canRevealNicks',
  'canViewAuditLogs',
  'canManageWaitingRoom',
  'canBroadcast',
  'canGhostLogin',
  'canManageShortcuts',
  'canChangeGlobalTheme',
  'canPostWall',
  'canDeleteWallPost',
  'canPrivateChat',
  'canPrivateCall'
]);

export const MEMBER_DEFAULT_PERMISSIONS = new Set<string>([
  'canSendText',
  'canSendMedia',
  'canSendVoiceNotes',
  'canTakeMic',
  'canPostWall',
  'canPrivateChat',
  'canPrivateCall'
]);

export const GUEST_DEFAULT_PERMISSIONS = new Set<string>(['canSendText']);

const PERMISSION_ALIASES: Record<string, string[]> = {
  canDeleteMessage: ['canDeleteMessages'],
  canDeleteMessages: ['canDeleteMessage'],
  canMute: ['canMuteText'],
  canMuteText: ['canMute'],
  canEditMemberProfile: ['canEditMemberData'],
  canEditMemberData: ['canEditMemberProfile'],
  canManagePermissions: ['canManageRoles'],
  canManageRoles: ['canManagePermissions'],
  canDeleteAccounts: ['canDeleteAccount'],
  canDeleteAccount: ['canDeleteAccounts'],
  canUnjail: ['canJail'],
  canUnban: ['canBan'],
  canLockVoice: ['canMuteVoice'],
  canManageRooms: ['canChangeRoomSettings'],
  canCreateRooms: ['canChangeRoomSettings'],
  canEditRoomBanner: ['canChangeRoomSettings'],
  canAssignBanner: ['canAssignBanners'],
  canAssignBanners: ['canAssignBanner']
};

export function getRoleLevelFromConfig(roleId?: string, rolesConfig?: RoleLevelEntry[]): number {
  if (!roleId) return 0;
  const clean = roleId.trim().toLowerCase();
  if (clean === 'hassan') return 100000;
  if (Array.isArray(rolesConfig)) {
    const found = rolesConfig.find((r) => r.id.toLowerCase() === clean);
    if (found && typeof found.level === 'number') return found.level;
  }
  switch (clean) {
    case 'admin':
      return 100;
    case 'super':
      return 75;
    case 'member':
      return 50;
    case 'guest':
      return 10;
    default:
      return 10;
  }
}

export function evaluateRolePermission(
  roleId?: string,
  permKey?: string,
  rolePermissions?: RolePermissionsMatrix,
  rolesConfig?: RoleLevelEntry[]
): boolean {
  if (!roleId || !permKey) return false;
  const cleanRole = roleId.trim().toLowerCase();
  if (cleanRole === 'hassan') {
    return true;
  }

  const perms = rolePermissions?.[cleanRole] || rolePermissions?.[roleId];
  if (perms) {
    if (perms[permKey] !== undefined) return Boolean(perms[permKey]);
    const aliases = PERMISSION_ALIASES[permKey];
    if (aliases) {
      for (const alias of aliases) {
        if (perms[alias] !== undefined) return Boolean(perms[alias]);
      }
    }
  }

  const adminLevel = getRoleLevelFromConfig('admin', rolesConfig);
  if (cleanRole === 'admin' || getRoleLevelFromConfig(cleanRole, rolesConfig) >= adminLevel) {
    return true;
  }

  if (cleanRole === 'super') {
    return SUPER_DEFAULT_PERMISSIONS.has(permKey);
  }
  if (cleanRole === 'member') {
    return MEMBER_DEFAULT_PERMISSIONS.has(permKey);
  }
  if (cleanRole === 'guest') {
    return GUEST_DEFAULT_PERMISSIONS.has(permKey);
  }

  return false;
}

export const DEFAULT_ROLES_CONFIG: RoleDefinition[] = [
  { id: 'hassan', name: '🦅 إدارة عليا (hassan)', level: 100000, badgeColor: 'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-600 text-black font-black shadow-lg', isSystem: true },
  { id: 'admin', name: '👑 مدير النظام (Admin)', level: 100, badgeColor: 'bg-red-600 text-white', isSystem: true },
  { id: 'super', name: '🛡️ سوبر إداري (Super)', level: 75, badgeColor: 'bg-amber-600 text-white', isSystem: true },
  { id: 'member', name: '🎖️ عضو معتمد (Member)', level: 50, badgeColor: 'bg-indigo-600 text-white', isSystem: true },
  { id: 'guest', name: '👤 زائر (Guest)', level: 10, badgeColor: 'bg-slate-600 text-white', isSystem: true }
];

