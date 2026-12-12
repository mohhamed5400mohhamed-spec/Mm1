import type { RegisteredMemberItem } from '../../types/chat';
import type { RoleDefinition, User } from './adminTypes';
import { getRoleLevelFromConfig } from '../../utils/permissions';

export function getRoleBadge(role: string, rolesConfig?: RoleDefinition[]) {
  const clean = (role || '').trim().toLowerCase();
  const customRole = rolesConfig?.find((r) => r.id.trim().toLowerCase() === clean);
  if (customRole && !['hassan', 'admin', 'super', 'member', 'guest'].includes(clean)) {
    return {
      short: customRole.name,
      badgeClass: customRole.badgeColor || 'bg-amber-600 text-white'
    };
  }
  switch (clean) {
    case 'hassan':
      return {
        short: customRole?.name || '🦅 الإدارة العليا',
        badgeClass: customRole?.badgeColor || 'bg-gradient-to-r from-amber-500 to-yellow-400 text-black font-black'
      };
    case 'admin':
      return {
        short: customRole?.name || '👑 مدير عام',
        badgeClass: customRole?.badgeColor || 'bg-red-600 text-white'
      };
    case 'super':
      return {
        short: customRole?.name || '🛡️ سوبر',
        badgeClass: customRole?.badgeColor || 'bg-amber-600 text-white'
      };
    case 'member':
      return {
        short: customRole?.name || '🎖️ عضو',
        badgeClass: customRole?.badgeColor || 'bg-indigo-600 text-white'
      };
    case 'guest':
    case '':
      return {
        short: customRole?.name || '👤 زائر',
        badgeClass: customRole?.badgeColor || 'bg-slate-600 text-white'
      };
    default:
      return {
        short: role,
        badgeClass: 'bg-slate-600 text-white'
      };
  }
}

export function canModerateTargetUser(
  currentUser: User,
  target: User | { username: string; role: string; id?: string },
  rolesConfig: RoleDefinition[]
): boolean {
  if (!target) return false;
  if (target.id && target.id === currentUser.id) return false;
  if (target.username.toLowerCase() === currentUser.username.toLowerCase()) return false;
  if ((currentUser?.role || '').trim().toLowerCase() === 'hassan') return true;
  const actorLevel = getRoleLevelFromConfig(currentUser.role, rolesConfig);
  const targetLevel = getRoleLevelFromConfig(target.role, rolesConfig);
  return actorLevel > targetLevel;
}

export function resolveAdminDisplayName(
  username: string,
  rosterUsers: User[],
  allRegisteredMembers: RegisteredMemberItem[],
  explicitDisplayName?: string
): string {
  if (explicitDisplayName && explicitDisplayName.trim()) return explicitDisplayName;
  const clean = (username || '').trim().toLowerCase();
  const live = rosterUsers.find((u) => u.username.trim().toLowerCase() === clean);
  if (live?.displayName && live.displayName.trim()) return live.displayName;
  const reg = allRegisteredMembers.find((m) => m.username.trim().toLowerCase() === clean);
  if (reg?.displayName && reg.displayName.trim()) return reg.displayName;
  return username;
}

export function formatLogRelativeTime(timestamp?: number, fallbackTime?: string, id?: string): string {
  let effectiveTs = timestamp;
  if (!effectiveTs && id && id.startsWith('log-')) {
    const parts = id.split('-');
    const parsed = Number(parts[1]);
    if (parsed && !isNaN(parsed)) effectiveTs = parsed;
  }

  if (!effectiveTs && fallbackTime) {
    try {
      const parts = fallbackTime.replace(/[^\d:صمAPMapm]/g, '').trim().split(':');
      if (parts.length >= 2) {
        const d = new Date();
        let hours = parseInt(parts[0], 10);
        const minutes = parseInt(parts[1], 10);
        const seconds = parts[2] ? parseInt(parts[2], 10) : 0;
        if (fallbackTime.includes('م') || fallbackTime.toLowerCase().includes('pm')) {
          if (hours < 12) hours += 12;
        } else if (fallbackTime.includes('ص') || fallbackTime.toLowerCase().includes('am')) {
          if (hours === 12) hours = 0;
        }
        d.setHours(hours, minutes, seconds, 0);
        if (d.getTime() > Date.now() + 60000) {
          d.setDate(d.getDate() - 1);
        }
        effectiveTs = d.getTime();
      }
    } catch {}
  }

  if (!effectiveTs || isNaN(effectiveTs) || effectiveTs <= 0) {
    return 'منذ لحظات';
  }

  const now = Date.now();
  const diffSec = Math.max(0, Math.floor((now - effectiveTs) / 1000));
  if (diffSec < 60) {
    return 'منذ ثوانٍ';
  }

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (diffMin === 1) return 'منذ دقيقة';
    if (diffMin === 2) return 'منذ دقيقتين';
    if (diffMin >= 3 && diffMin <= 10) return `منذ ${diffMin} دقائق`;
    return `منذ ${diffMin} دقيقة`;
  }

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    if (diffHours === 1) return 'منذ ساعة';
    if (diffHours === 2) return 'منذ ساعتين';
    if (diffHours >= 3 && diffHours <= 10) return `منذ ${diffHours} ساعات`;
    return `منذ ${diffHours} ساعة`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'منذ يوم';
  if (diffDays === 2) return 'منذ يومين';
  if (diffDays >= 3 && diffDays <= 10) return `منذ ${diffDays} أيام`;
  return `منذ ${diffDays} يوماً`;
}
