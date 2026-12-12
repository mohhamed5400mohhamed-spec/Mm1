import type { Socket } from 'socket.io';
import type {
  AdminActionPayload,
  AdminModerationDeps,
  AdminModerationMonitorEvent,
  AdminModerationPendingWarning
} from './adminModerationTypes.ts';
import { attachAdminSecurityAndRoomSettingsHandlers } from './adminRevealNicksAndSecurity.ts';
import { handleAdminPenaltyOrRoomActionCase } from './adminActionPenaltiesAndRooms.ts';
import { handleAdminAccountActionCase } from './adminActionAccountCases.ts';

export type {
  AdminModerationPendingWarning,
  AdminModerationMonitorEvent,
  AdminModerationDeps
};

export function attachAdminModerationHandlers(socket: Socket, deps: AdminModerationDeps): void {
  const { users } = deps;
  const { executeRevealNicks, executeGlobalBroadcast } = attachAdminSecurityAndRoomSettingsHandlers(socket, deps);

  socket.on(
    'adminAction',
    async (
      {
        action,
        targetUsername,
        value,
        reason
      }: AdminActionPayload,
      ack?: (res: { ok: boolean; error?: string }) => void
    ) => {
      const failAction = (msg: string) => {
        socket.emit('systemAlert', msg);
        if (typeof ack === 'function') ack({ ok: false, error: msg });
      };

      const admin = deps.findSocketUser(socket.id);
      if (!admin) {
        failAction('يجب تسجيل الدخول أولاً لتنفيذ الإجراءات.');
        return;
      }

      const cleanTargetUsername = typeof targetUsername === 'string' ? deps.sanitizeText(targetUsername).trim() : '';
      const target = cleanTargetUsername ? users.find((u) => u.username.toLowerCase() === cleanTargetUsername.toLowerCase()) : undefined;
      const regResult = cleanTargetUsername ? deps.getRegisteredMember(cleanTargetUsername) : null;
      const offlineMember = regResult?.member;
      const resolvedTargetName = regResult?.key || target?.username || cleanTargetUsername;

      const readOnlyActions = ['getRoomStats', 'getBannedList', 'getMutedList', 'getMonitorLogs'];
      const actionsWithoutTarget = [
        'unban', 'unmute', 'unmuteText', 'unmuteVoice', 'unjailUser',
        'globalBroadcast', 'broadcastMessage', 'globalClearChat', 'pullAllUsers', 'createRoom', 'editRoom', 'deleteRoom',
        'lockRoomChat', 'setSlowMode', 'lockRoomVoice', 'setRoomPassword', 'adminSiren', 'toggleDeletedNotice',
        ...readOnlyActions
      ];

      if (!target && !offlineMember && !actionsWithoutTarget.includes(action) && action !== 'ban' && action !== 'tempBan') {
        failAction(`المستخدم [${cleanTargetUsername}] غير موجود في قاعدة بيانات الأعضاء.`);
        return;
      }

      const targetProxy = target ? target : (offlineMember ? { username: resolvedTargetName, role: offlineMember.role } : undefined);

      if (!deps.isSupremeHassan(admin) && cleanTargetUsername && ['ban', 'tempBan', 'kick', 'kickFromRoom', 'mute', 'muteVoice', 'jailUser', 'deleteAccount', 'updateRole', 'updatePassword'].includes(action)) {
        if (cleanTargetUsername.toLowerCase() === admin.username.toLowerCase() && ['ban', 'tempBan', 'kick', 'kickFromRoom', 'mute', 'muteVoice', 'jailUser', 'deleteAccount'].includes(action)) {
          failAction('لا يمكنك تطبيق هذا الإجراء على حسابك الشخصي.');
          return;
        }
        if (!targetProxy && (cleanTargetUsername.toLowerCase() === 'hassan' || cleanTargetUsername.toLowerCase() === 'admin')) {
          failAction('لا تملك صلاحية تنفيذ هذا الإجراء ضد الإدارة العليا.');
          return;
        }
      }

      const isStaffAdmin = deps.isStaffUser(admin);

      if (!readOnlyActions.includes(action)) {
        const perm = deps.canPerformModeration(admin, targetProxy, action);
        if (!perm.allowed) {
          failAction(perm.reason || 'ليست لديك الصلاحية لتنفيذ هذا الإجراء.');
          return;
        }
      } else if (
        (action === 'getBannedList' &&
          !deps.isSupremeHassan(admin) &&
          !isStaffAdmin &&
          !deps.hasPermission(admin.role, 'canBan') &&
          !deps.hasPermission(admin.role, 'canUnban')) ||
        (action === 'getMutedList' &&
          !deps.isSupremeHassan(admin) &&
          !isStaffAdmin &&
          !deps.hasPermission(admin.role, 'canMute') &&
          !deps.hasPermission(admin.role, 'canMuteVoice')) ||
        (action === 'getMonitorLogs' &&
          !deps.isSupremeHassan(admin) &&
          !deps.hasPermission(admin.role, 'canViewAuditLogs'))
      ) {
        failAction('ليست لديك الصلاحية لعرض السجلات الإدارية الحساسة.');
        return;
      }

      let actionError: string | undefined;
      const actionCtx = {
        socket,
        deps,
        admin,
        action,
        targetUsername,
        cleanTargetUsername,
        target,
        offlineMember,
        resolvedTargetName,
        value,
        reason,
        executeRevealNicks,
        executeGlobalBroadcast,
        reportError: (msg: string) => {
          if (!actionError) actionError = msg;
        }
      };

      let handled = await handleAdminPenaltyOrRoomActionCase(actionCtx);
      if (!handled) {
        handled = await handleAdminAccountActionCase(actionCtx);
      }
      if (typeof ack === 'function') {
        if (!handled) {
          ack({ ok: false, error: 'إجراء إداري غير معروف.' });
        } else if (actionError) {
          ack({ ok: false, error: actionError });
        } else {
          ack({ ok: true });
        }
      }
    }
  );
}
