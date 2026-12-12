import type { ChatRoom, StoredMessage } from '../../server.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';
import { getHardwareCore } from '../security/deviceFingerprint.ts';
import { setWatchTogetherState } from '../audio/sfuAdapter.ts';
import { sendWebPushToUser } from '../push/webPushService.ts';
import type { AdminActionContext } from './adminModerationTypes.ts';

export async function handleAdminPenaltyOrRoomActionCase(ctx: AdminActionContext): Promise<boolean> {
  const {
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
    executeGlobalBroadcast
  } = ctx;

  const {
    io,
    users,
    activeSessions,
    bannedUsers,
    bannedIps,
    bannedRecords,
    jailedUsernames,
    jailedIps,
    jailedRecords,
    mutedRecords,
    kickedCooldownMap,
    ipToAccountsMap,
    pendingSocketWarnings,
    chatRooms,
    roomMicSlots,
    roomSettingsMap,
    roomPinnedMessages,
    roomPinnedMessagesMulti,
    roomPollsMap,
    activeLiveBroadcasts,
    chatHistory,
    pendingRoomBroadcastTimers
  } = deps;

  switch (action) {
    case 'getRoomStats': {
      socket.emit('roomStats', deps.getRoomStatistics());
      return true;
    }
    case 'getBannedList': {
      socket.emit('bannedListUpdated', Array.from(bannedRecords.values()));
      return true;
    }
    case 'getMutedList': {
      socket.emit('mutedListUpdated', Array.from(mutedRecords.values()));
      return true;
    }
    case 'getMonitorLogs': {
      socket.emit('monitorLogs', deps.getMonitorLogs());
      socket.emit('monitoredWordsUpdated', deps.getMonitoredWords());
      return true;
    }
    case 'pullMic': {
      if (target && (target.micSlot !== null || target.isVoice)) {
        const slotNum = target.micSlot || 1;
        deps.releaseUserMic(target, target.room);
        io.to(target.id).emit('micRevokedByAdmin', { adminName: admin.username });

        deps.logMonitorEvent('mic_pull', `قام [${admin.role.toUpperCase()}] ${admin.username} بسحب المايك من ${target.username}`, admin.username, target.username);

        const alertMsg: StoredMessage = {
          id: `pull-${Date.now()}`,
          room: target.room,
          username: 'إدارة حسان برو',
          badge: 'سحب المايك',
          badgeColor: 'text-red-600',
          text: `تم سحب المايك (${slotNum}) من ${target.username} بواسطة ${deps.isSupremeHassan(admin) ? 'الإدارة العليا' : admin.role === 'admin' ? 'مدير النظام' : 'المشرف'} (${admin.username}).`,
          time: deps.getCurrentTimeString(),
          timestamp: Date.now()
        };
        io.to(target.room).emit('message', alertMsg);
        socket.emit('systemAlert', `تم سحب المايك من ${target.username} بنجاح.`);
      }
      return true;
    }

    case 'mute': {
      const uName = (resolvedTargetName || targetUsername || target?.username || '').trim();
      if (!uName) return true;
      const currentMatch = deps.findActiveMuteMatch(
        uName,
        target?.ipAddress || offlineMember?.ipAddress || '',
        target?.deviceFingerprint || offlineMember?.deviceFingerprint || ''
      );
      const currentlyTextMuted = Boolean(target?.isTextMuted || currentMatch.muteText);
      const shouldMute = typeof value === 'boolean' ? value : !currentlyTextMuted;

      if (shouldMute) {
        const muteRes = deps.applyPersistentMute(uName, {
          muteText: true,
          muteVoice: true,
          reason: reason || (typeof value === 'string' ? value : '') || 'إسكات إداري دائم يشمل الجهاز والـ IP',
          actorName: admin.username
        });
        if (!muteRes.ok) {
          const msg = muteRes.error || 'تعذر تطبيق الإسكات.';
          socket.emit('systemAlert', msg);
          ctx.reportError?.(msg);
          return true;
        }
        if (target) {
          io.to(target.id).emit('systemAlert', `تم فرض الإسكات المستمر عليك بواسطة ${admin.username}.`);
        }
        deps.logMonitorEvent('mute', `إسكات دائم (كتابي وصوتي + IP وبصمة الجهاز) لـ ${uName} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`, admin.username, uName);
        socket.emit('systemAlert', `تم إسكات ${uName} دائماً (على الحساب وبصمة الجهاز والـ IP) بنجاح.`);
      } else {
        deps.clearPersistentMute(uName, { clearText: true, clearVoice: true, actorName: admin.username });
        if (target) {
          io.to(target.id).emit('systemAlert', `تم رفع الإسكات عنك بواسطة ${admin.username}.`);
        }
        deps.logMonitorEvent('mute', `إلغاء الإسكات عن ${uName} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`, admin.username, uName);
        socket.emit('systemAlert', `تم إلغاء إسكات ${uName} وجميع الحسابات المرتبطة بجهازه بنجاح.`);
      }
      return true;
    }

    case 'muteVoice': {
      const uName = (resolvedTargetName || targetUsername || target?.username || '').trim();
      if (!uName) return true;
      const currentMatch = deps.findActiveMuteMatch(
        uName,
        target?.ipAddress || offlineMember?.ipAddress || '',
        target?.deviceFingerprint || offlineMember?.deviceFingerprint || ''
      );
      const currentlyVoiceMuted = Boolean(target?.isVoiceMutedByAdmin || target?.isMuted || currentMatch.muteVoice);
      const nextMuted = typeof value === 'boolean' ? value : !currentlyVoiceMuted;

      if (nextMuted) {
        const muteRes = deps.applyPersistentMute(uName, {
          muteText: false,
          muteVoice: true,
          reason: reason || 'كتم المايك الصوتي بقرار إداري مستمر',
          actorName: admin.username
        });
        if (!muteRes.ok) {
          const msg = muteRes.error || 'تعذر كتم المايك.';
          socket.emit('systemAlert', msg);
          ctx.reportError?.(msg);
          return true;
        }
        if (target) {
          io.to(target.id).emit('systemAlert', `تم كتم المايك الصوتي عنك بواسطة الإدارة (${admin.username}).`);
        }
        deps.logMonitorEvent('mute', `كتم المايك الصوتي الدائم (بصمة/IP) عن ${uName} بواسطة ${admin.username}`, admin.username, uName);
        socket.emit('systemAlert', `تم كتم المايك عن ${uName} (بصمة/IP) بنجاح.`);
      } else {
        deps.clearPersistentMute(uName, { clearText: false, clearVoice: true, actorName: admin.username });
        if (target) {
          io.to(target.id).emit('systemAlert', `تم فك كتم المايك الصوتي عنك بواسطة الإدارة (${admin.username}).`);
        }
        deps.logMonitorEvent('mute', `فك كتم المايك الصوتي عن ${uName} بواسطة ${admin.username}`, admin.username, uName);
        socket.emit('systemAlert', `تم فك كتم المايك عن ${uName} بنجاح.`);
      }
      return true;
    }

    case 'kickFromRoom': {
      if (!target) {
        const msg = `المستخدم [${cleanTargetUsername}] غير متصل حالياً.`;
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      if (target.isBot || deps.isBotUsername(target.username)) {
        const kickedRoom = target.room;
        const tIdx = users.findIndex((u) => u.id === target.id);
        if (tIdx !== -1) users.splice(tIdx, 1);
        deps.emitRoomPresenceDelta(kickedRoom, 'leave', target);
        deps.emitPresenceDelta('leave', target);
        deps.broadcastRoomsUpdate();
        deps.onBotKicked(target.username, kickedRoom);
        socket.emit('systemAlert', `تم طرد البوت ${target.username} من الغرفة.`);
        return true;
      }
      const oldRoom = target.room;
      if (!oldRoom || oldRoom === 'خارج الغرف') {
        const msg = `${target.username} خارج الغرف بالفعل.`;
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      deps.logMonitorEvent('kick', `طرد ${target.username} من غرفة [${oldRoom}] بواسطة [${admin.role.toUpperCase()}] ${admin.username}`, admin.username, target.username);
      deps.moveConnectedUserToRoom(target, 'خارج الغرف', {
        actorUsername: admin.username,
        announceRooms: true,
        customOldRoomText: `تم طرد ${target.username} من الغرفة بواسطة ${admin.username} 🚪`
      });
      io.to(target.id).emit('systemAlert', `تم طردك من غرفة [${oldRoom}] بواسطة ${admin.username}. يمكنك اختيار غرفة أخرى أو دخول البهو.`);
      socket.emit('systemAlert', `تم طرد ${target.username} من غرفة [${oldRoom}] وإخراجه إلى البهو بنجاح.`);
      return true;
    }

    case 'kick': {
      if (target) {
        const kickReason = reason || 'مخالفة قوانين وقواعد شات حسان برو';
        deps.logMonitorEvent('kick', `طرد ${target.username} بواسطة [${admin.role.toUpperCase()}] ${admin.username} (السبب: ${kickReason})`, admin.username, target.username);

        if (target.isBot || deps.isBotUsername(target.username)) {
          const kickedRoom = target.room;
          const tIdx = users.findIndex((u) => u.id === target.id);
          if (tIdx !== -1) users.splice(tIdx, 1);
          deps.emitRoomPresenceDelta(kickedRoom, 'leave', target);
          deps.emitPresenceDelta('leave', target);
          deps.broadcastRoomsUpdate();
          deps.onBotKicked(target.username, kickedRoom);
          socket.emit('systemAlert', `تم طرد البوت ${target.username} من الغرفة.`);
          return true;
        }

        const cooldownExpiry = Date.now() + 2 * 60 * 1000;
        kickedCooldownMap.set(target.username.toLowerCase(), cooldownExpiry);
        if (target.ipAddress) {
          kickedCooldownMap.set(target.ipAddress, cooldownExpiry);
        }
        deps.syncModerationCluster();

        deps.revokeUserSessionTokens({
          sessionToken: target.sessionToken,
          username: target.username,
          bumpVersion: true
        });

        deps.endActivePrivateCallForUser(target.id, target.username, 'انقطع الاتصال بسبب إجراء إداري');
        io.to(target.id).emit('kickedByAdmin', { reason: kickReason, by: admin.username });
        deps.cleanupUserLiveState(target.id);
        if (target.micSlot !== null || target.isVoice) {
          deps.releaseUserMic(target, target.room);
        }

        const tIdx = users.findIndex((u) => u.id === target.id);
        if (tIdx !== -1) users.splice(tIdx, 1);

        const targetSock = io.sockets.sockets.get(target.id) as (typeof socket & { __explicitTermination?: boolean }) | undefined;
        if (targetSock) {
          targetSock.__explicitTermination = true;
          try {
            targetSock.leave(target.room);
            targetSock.disconnect(true);
          } catch {}
        }

        deps.emitRoomPresenceDelta(target.room, 'leave', target);
        deps.emitPresenceDelta('leave', target);
        socket.emit('systemAlert', `تم طرد ${target.username} بنجاح (مع فرض مهلة دقيقتين لمنع الإزعاج).`);
      }
      return true;
    }

    case 'tempBan':
    case 'ban': {
      const uName = (resolvedTargetName || cleanTargetUsername || target?.username || '').trim();
      if (!uName) return true;
      if (target?.isBot || deps.isBotUsername(uName)) {
        const msg = 'لا يمكن حظر البوتات نهائياً؛ يمكن للأدمن فقط إيقاف البوت أو حذفه من قسم إدارة البوتات.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const isTempBan =
        action === 'tempBan' ||
        (typeof value === 'object' && value !== null && Number(value.durationMinutes) > 0);
      const rawDuration = isTempBan
        ? (typeof value === 'object' && value !== null ? Number(value.durationMinutes) : Number(value))
        : 0;
      const durationMins = isTempBan
        ? Math.max(1, Math.min(43200, Math.round(Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 30)))
        : 0;
      const durationText = durationMins >= 60 && durationMins % 60 === 0
        ? `${durationMins / 60} ساعة`
        : `${durationMins} دقيقة`;
      const explicitValueReason =
        typeof value === 'string'
          ? value.trim()
          : typeof value === 'object' && value !== null && typeof value.reason === 'string'
            ? value.reason.trim()
            : '';
      const banReason =
        explicitValueReason ||
        reason ||
        (isTempBan ? `حظر مؤقت لمدة ${durationText}` : 'مخالفة شروط وقوانين حسان برو');
      const banIdentity = deps.collectBanTargetIdentity(uName);
      const targetIp = banIdentity.targetIp;
      const targetFingerprintsList = banIdentity.targetFingerprintsList;
      const targetFingerprint = banIdentity.targetFingerprint;
      const targetCore = getHardwareCore(targetFingerprint);

      const nowBanTs = Date.now();
      const cgnatIpAccounts = new Set<string>();
      banIdentity.targetIpsList.forEach((bIp) => {
        bannedIps.add(bIp);
        ipToAccountsMap.get(bIp)?.forEach((acc) => {
          if (acc.toLowerCase() !== uName.toLowerCase()) cgnatIpAccounts.add(acc.toLowerCase());
        });
      });
      const sharedAccountsCount = cgnatIpAccounts.size;
      const sharedIpWarning = sharedAccountsCount > 0;
      const expiresAt = isTempBan ? nowBanTs + durationMins * 60 * 1000 : undefined;
      const ipExpiresAt = banIdentity.targetIpsList.length > 0
        ? (expiresAt ? Math.min(expiresAt, nowBanTs + 24 * 60 * 60 * 1000) : nowBanTs + 24 * 60 * 60 * 1000)
        : undefined;

      bannedUsers.add(uName.toLowerCase());
      targetFingerprintsList.forEach((fpItem) => deps.addFingerprintToBanSet(fpItem));
      banIdentity.associatedAccounts.forEach((acc) => bannedUsers.add(acc.toLowerCase()));

      bannedRecords.set(uName.toLowerCase(), {
        username: uName,
        ip: targetIp,
        ips: banIdentity.targetIpsList,
        deviceFingerprint: targetFingerprint,
        deviceFingerprints: targetFingerprintsList,
        reason: banReason,
        bannedBy: admin.username,
        timestamp: nowBanTs,
        ...(isTempBan ? { expiresAt, banDurationMinutes: durationMins, banType: 'manual' as const } : {}),
        ...(ipExpiresAt ? { ipExpiresAt } : {}),
        ...(sharedIpWarning ? { sharedIpWarning, sharedAccountsCount } : {})
      });
      deps.saveBans();

      const tokensToRevoke: string[] = [];
      for (const [sTok, sObj] of activeSessions.entries()) {
        if (deps.isSupremeHassan(sObj.user) || deps.isUsernameSupremeHassan(sObj.user?.username)) continue;
        const sFp = sObj.user?.deviceFingerprint;
        if (
          sObj.user?.username?.toLowerCase() === uName.toLowerCase() ||
          (sObj.user?.ipAddress && banIdentity.targetIpsList.includes(sObj.user.ipAddress)) ||
          (sFp && targetFingerprintsList.some((tfp) => tfp === sFp || (targetCore && getHardwareCore(sFp) === targetCore)))
        ) {
          tokensToRevoke.push(sTok);
        }
      }
      tokensToRevoke.forEach((sTok) => {
        deps.revokeUserSessionTokens({ sessionToken: sTok });
      });
      if (!deps.isUsernameSupremeHassan(uName)) {
        deps.revokeUserSessionTokens({ username: uName, bumpVersion: true });
      }

      const liveToKick = users.filter(
        (u) =>
          !deps.isSupremeHassan(u) &&
          !deps.isUsernameSupremeHassan(u.username) &&
          (u.username.toLowerCase() === uName.toLowerCase() ||
            (u.ipAddress && banIdentity.targetIpsList.includes(u.ipAddress)) ||
            (u.deviceFingerprint && targetFingerprintsList.some((tfp) => tfp === u.deviceFingerprint || (targetCore && getHardwareCore(u.deviceFingerprint) === targetCore))))
      );
      const kickNoticeText = isTempBan
        ? `تم حظرك مؤقتاً لمدة ${durationText} بقرار إداري (${banReason}).`
        : `تم حظرك نهائياً وحظر بصمة جهازك وعنوان الـ IP من دخول حسان برو بقرار إداري (${banReason}).`;
      liveToKick.forEach((kUser) => {
        deps.endActivePrivateCallForUser(kUser.id, kUser.username, 'انتهت المكالمة بسبب إجراء إداري');
        io.to(kUser.id).emit('kickedByAdmin', { reason: kickNoticeText, by: admin.username });
        deps.cleanupUserLiveState(kUser.id);
        if (kUser.micSlot !== null || kUser.isVoice) {
          deps.releaseUserMic(kUser, kUser.room);
        }
        const tIdx = users.findIndex((u) => u.id === kUser.id);
        if (tIdx !== -1) users.splice(tIdx, 1);
        const kSock = io.sockets.sockets.get(kUser.id) as (typeof socket & { __explicitTermination?: boolean }) | undefined;
        if (kSock) {
          kSock.__explicitTermination = true;
          try {
            kSock.leave(kUser.room);
            kSock.disconnect(true);
          } catch {}
        }
        deps.emitRoomPresenceDelta(kUser.room, 'leave', kUser);
        deps.emitPresenceDelta('leave', kUser);
      });

      deps.emitToAuthorizedStaff('bannedListUpdated', Array.from(bannedRecords.values()), 'canUnban');
      const affectedBanNames = new Set<string>([uName, ...banIdentity.associatedAccounts]);
      affectedBanNames.forEach((accName) => {
        if (deps.getRegisteredMember(accName)) {
          deps.emitRegisteredMemberDelta('upsert', accName);
        }
      });
      const banKindLog = isTempBan ? `حظر مؤقت (${durationText})` : 'حظر دائم';
      deps.logMonitorEvent('ban', `${banKindLog} لـ ${uName} وعناوين الـ IP [${banIdentity.targetIpsList.join(', ') || 'غير مسجل'}]${sharedIpWarning ? ` (تنبيه شبكة مشتركة: ${sharedAccountsCount} حسابات أخرى - ينتهي حظر IP تلقائياً خلال 24 ساعة)` : ''} وبصمة الجهاز [${targetFingerprint || 'غير مسجلة'}] بواسطة [${admin.role.toUpperCase()}] ${admin.username} (السبب: ${banReason})`, admin.username, uName);
      socket.emit('systemAlert', `تم تطبيق ${isTempBan ? `الباند المؤقت (${durationText})` : 'الباند والحظر النهائي'} على ${uName}${targetIp ? ` وعنوان الـ IP [${targetIp}]` : ''} بنجاح.${sharedIpWarning ? ` ⚠️ ملاحظة CGNAT: الـ IP مشترك مع ${sharedAccountsCount} حساب، لذا سيتم فك قفل الـ IP تلقائياً بعد 24 ساعة مع بقاء البصمة محظورة.` : ''}`);
      return true;
    }

    case 'unban': {
      const uName = (targetUsername || '').trim();
      if (!uName) return true;

      const liftResult = deps.liftComprehensiveBan(uName);
      deps.saveBans();

      deps.emitToAuthorizedStaff('bannedListUpdated', Array.from(bannedRecords.values()), 'canUnban');
      const unbannedNames = new Set<string>([uName, ...liftResult.clearedAccounts]);
      unbannedNames.forEach((accName) => {
        if (deps.getRegisteredMember(accName)) {
          deps.emitRegisteredMemberDelta('upsert', accName);
        }
      });
      deps.logMonitorEvent(
        'role',
        `فك الحظر الشامل عن [${uName}] بواسطة ${admin.username} (شمل: ${liftResult.clearedAccounts.length} عضوية، ${liftResult.clearedIps.length} IP، ${liftResult.clearedFingerprintsCount} بصمة)`,
        admin.username,
        uName
      );
      socket.emit(
        'systemAlert',
        `تم رفع الحظر وفك الباند الشامل عن ${uName} وجميع عضوياته المرتبطة (${liftResult.clearedAccounts.length}) وآيبياته (${liftResult.clearedIps.length}) وبصمات جهازه (${liftResult.clearedFingerprintsCount}) بنجاح 🔓.`
      );
      return true;
    }

    case 'unmuteText': {
      const uName = (resolvedTargetName || targetUsername || target?.username || '').trim();
      if (!uName) return true;
      deps.clearPersistentMute(uName, { clearText: true, clearVoice: false, actorName: admin.username });
      if (target) {
        io.to(target.id).emit('systemAlert', `تم فك الإسكات الكتابي عنك بواسطة الإدارة (${admin.username}).`);
      }
      deps.logMonitorEvent('mute', `فك الإسكات الكتابي عن ${uName} بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم فك الإسكات الكتابي عن ${uName}.`);
      return true;
    }

    case 'unmuteVoice': {
      const uName = (resolvedTargetName || targetUsername || target?.username || '').trim();
      if (!uName) return true;
      deps.clearPersistentMute(uName, { clearText: false, clearVoice: true, actorName: admin.username });
      if (target) {
        io.to(target.id).emit('systemAlert', `تم فك الإسكات الصوتي عنك بواسطة الإدارة (${admin.username}).`);
      }
      deps.logMonitorEvent('mute', `فك الإسكات الصوتي عن ${uName} بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم فك الإسكات الصوتي عن ${uName}.`);
      return true;
    }

    case 'unmute': {
      const uName = (targetUsername || resolvedTargetName || target?.username || '').trim();
      if (!uName) return true;
      const res = deps.clearPersistentMute(uName, { clearText: true, clearVoice: true, actorName: admin.username });
      const notifiedTarget = target || users.find((u) => u.username.toLowerCase() === res.resolvedUsername.toLowerCase());
      if (notifiedTarget) {
        io.to(notifiedTarget.id).emit('systemAlert', `تم فك الإسكات عنك بالكامل بواسطة الإدارة (${admin.username}) 🔊.`);
      }
      deps.logMonitorEvent('mute', `فك الإسكات الشامل عن [${uName}] بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم فك الإسكات عن ${uName} وجميع الحسابات المرتبطة بجهازه بنجاح 🔊.`);
      return true;
    }

    case 'lockRoomChat': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const settings = deps.getRoomSettings(room);
      settings.isChatLocked = Boolean(value);
      deps.saveRoomSettings({ roomId: room });
      io.to(room).emit('roomSettingsUpdated', { room, settings });
      deps.logMonitorEvent('role', `${settings.isChatLocked ? 'قفل' : 'فتح'} الشات العام في [${room}] بواسطة ${admin.username}`, admin.username);
      io.to(room).emit('systemAlert', settings.isChatLocked ? '🔒 تم قفل الشات العام مؤقتاً بقرار إداري.' : '🔓 تم فتح الشات العام للجميع.');
      return true;
    }

    case 'setSlowMode': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const settings = deps.getRoomSettings(room);
      settings.slowModeSeconds = Number(value) || 0;
      deps.saveRoomSettings({ roomId: room });
      io.to(room).emit('roomSettingsUpdated', { room, settings });
      deps.logMonitorEvent('role', `تعديل وضع الدردشة البطيء في [${room}] إلى (${settings.slowModeSeconds} ثواني) بواسطة ${admin.username}`, admin.username);
      io.to(room).emit('systemAlert', settings.slowModeSeconds > 0 ? `⏱️ تم تفعيل وضع الدردشة البطيء (${settings.slowModeSeconds} ثواني بين الرسائل).` : '⏱️ تم إيقاف وضع الدردشة البطيء.');
      return true;
    }

    case 'lockRoomVoice': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const settings = deps.getRoomSettings(room);
      settings.isVoiceLocked = Boolean(value);
      deps.saveRoomSettings({ roomId: room });
      io.to(room).emit('roomSettingsUpdated', { room, settings });
      deps.logMonitorEvent('role', `${settings.isVoiceLocked ? 'قفل' : 'فتح'} المايكات الصوتية في [${room}] بواسطة ${admin.username}`, admin.username);
      io.to(room).emit('systemAlert', settings.isVoiceLocked ? '🎙️🔒 تم قفل مقاعد الصوت وحصرها على الإدارة فقط.' : '🎙️🔓 تم فتح مقاعد الصوت لجميع الأعضاء.');
      return true;
    }

    case 'toggleDeletedNotice': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const settings = deps.getRoomSettings(room);
      settings.showDeletedNotice = Boolean(value);
      deps.saveRoomSettings({ roomId: room });
      io.to(room).emit('roomSettingsUpdated', { room, settings });
      deps.logMonitorEvent('role', `${settings.showDeletedNotice ? 'تفعيل' : 'إيقاف'} إشعار الرسائل المحذوفة للإداريين في [${room}] بواسطة ${admin.username}`, admin.username);
      io.to(room).emit('systemAlert', settings.showDeletedNotice ? '🗑️ تم تفعيل إظهار إشعار خفيف مكان الرسائل المحذوفة للإداريين فقط.' : '👻 تم إيقاف إشعار الرسائل المحذوفة (اختفاء تام).');
      return true;
    }

    case 'globalClearChat': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const clearedMedia: string[] = [];
      for (let i = chatHistory.length - 1; i >= 0; i--) {
        if (chatHistory[i].room === room) {
          const [removed] = chatHistory.splice(i, 1);
          if (removed?.mediaUrl) clearedMedia.push(removed.mediaUrl);
          if (removed?.voiceNote?.audioUrl) clearedMedia.push(removed.voiceNote.audioUrl);
          if (Array.isArray(removed?.mediaAlbum)) {
            removed.mediaAlbum.forEach((it) => {
              const u = typeof it === 'string' ? it : it?.url;
              if (u) clearedMedia.push(u);
            });
          }
        }
      }
      if (clearedMedia.length > 0) {
        deps.scheduleOrphanMediaCleanup(clearedMedia);
      }
      if (sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.publishClusterRoomMessageEvent({ op: 'clearRoom', room });
      }
      deps.saveHistory();
      io.to(room).emit('roomHistoryMeta', { room, hasMore: false });
      io.to(room).emit('chatHistory', []);
      io.to(room).emit('systemAlert', `🧹 قام المشرف ${admin.username} بمسح سجل محادثات غرفة [${room}] للجميع.`);
      deps.logMonitorEvent('role', `مسح سجل محادثات الغرفة [${room}] بواسطة ${admin.username}`, admin.username);
      return true;
    }

    case 'broadcastMessage': {
      const room = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!room) {
        socket.emit('systemAlert', 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.');
        return true;
      }
      const cleanBroadcast = deps.sanitizeText(typeof value === 'string' ? value : '');
      if (!cleanBroadcast) return true;
      const msgObj: StoredMessage = {
        id: `bcast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        room,
        username: admin.username,
        avatarUrl: admin.avatarUrl,
        nameBannerUrl: admin.nameBannerUrl,
        flag: admin.flag,
        badge: '📢 بث إداري',
        badgeColor: 'text-amber-400',
        text: deps.expandShortcuts(cleanBroadcast),
        time: deps.getCurrentTimeString(),
        timestamp: Date.now()
      };
      chatHistory.push(msgObj);
      deps.publishRoomChatUpsert(msgObj);
      deps.pruneRoomChatHistory(room);
      deps.saveHistory();
      io.to(room).emit('message', msgObj);
      return true;
    }

    case 'globalBroadcast': {
      const title = typeof value === 'object' && value !== null ? value.title : undefined;
      const text = typeof value === 'object' && value !== null ? String(value.text || '') : String(value || '');
      executeGlobalBroadcast(admin, title, text);
      return true;
    }

    case 'pullAllUsers': {
      const targetRoom = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      if (!targetRoom) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتنفيذ هذا الإجراء.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      let movedCount = 0;
      [...users].forEach((u) => {
        if (u.isBot || u.isJailed || u.room === 'سجن حسان برو' || jailedUsernames.has(u.username.toLowerCase())) {
          return;
        }
        if (u.room !== targetRoom) {
          deps.moveConnectedUserToRoom(u, targetRoom, {
            actorUsername: admin.username,
            announceRooms: true
          });
          movedCount++;
        }
      });
      deps.logMonitorEvent('role', `قام ${admin.username} بسحب (${movedCount}) عضو إلى غرفة [${targetRoom}]`, admin.username);
      io.emit('systemAlert', `📢 قامت الإدارة بسحب الأعضاء المتواجدين إلى [${targetRoom}]!`);
      return true;
    }

    case 'setRoomPassword': {
      const adminRoomId = admin.room && admin.room !== 'خارج الغرف' ? deps.resolveCanonicalRoomId(admin.room) : '';
      const room = adminRoomId ? deps.findRoomDefinition(adminRoomId) : undefined;
      if (!room) {
        const msg = 'يجب أن تكون متواجداً داخل غرفة أولاً لتعديل كلمة مرورها.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const pass = deps.sanitizeText(typeof value === 'string' ? value : '');
      if (pass) {
        room.isPasswordProtected = true;
        room.password = pass;
        deps.saveChatRooms();
        deps.broadcastRoomsUpdate();
        socket.emit('systemAlert', `تم تعيين وتفعيل كلمة مرور للغرفة [${room.name}] بنجاح 🔒.`);
      } else {
        room.isPasswordProtected = false;
        delete room.password;
        deps.saveChatRooms();
        deps.broadcastRoomsUpdate();
        socket.emit('systemAlert', `تمت إزالة كلمة المرور وأصبحت الغرفة [${room.name}] عامة ومفتوحة.`);
      }
      deps.logMonitorEvent('role', `تعديل حماية وكلمة سر الغرفة [${room.name}] بواسطة ${admin.username}`, admin.username);
      return true;
    }

    case 'warn': {
      const warnText = deps.sanitizeText(typeof value === 'string' ? value : '').trim().slice(0, 500) || 'الرجاء الالتزام بقوانين حسان برو واحترام المتواجدين.';
      const warnId = `warn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const createdAt = Date.now();
      const targetSocket = target ? io.sockets.sockets.get(target.id) : null;
      const isTargetLiveAndConnected = Boolean(target && targetSocket && targetSocket.connected && target.presenceState !== 'offline');

      if (isTargetLiveAndConnected && target) {
        deps.logMonitorEvent('warn', `إرسال تنبيه رسمي لـ ${target.username} بواسطة ${admin.username}`, admin.username, target.username);
        io.to(target.id).emit('officialWarning', { id: warnId, from: admin.username, text: warnText, createdAt });
        if (target.presenceState !== 'online') {
          sendWebPushToUser(target.username, {
            title: `⚠️ تنبيه إداري رسمي من ${admin.username}`,
            body: warnText.slice(0, 120),
            tag: `official-warning-${warnId}`,
            data: { type: 'warning', fromUsername: admin.username }
          }).catch(() => {});
        }
        socket.emit('systemAlert', `تم إرسال التنبيه الرسمي إلى ${target.username} فوراً ✉️.`);
      } else if (offlineMember) {
        const existing = Array.isArray(offlineMember.pendingWarnings) ? offlineMember.pendingWarnings : [];
        offlineMember.pendingWarnings = [...existing, { id: warnId, from: admin.username, text: warnText, createdAt }].slice(-20);
        deps.saveMembers();
        sendWebPushToUser(resolvedTargetName, {
          title: `⚠️ تنبيه إداري رسمي من ${admin.username}`,
          body: warnText.slice(0, 120),
          tag: `official-warning-${warnId}`,
          data: { type: 'warning', fromUsername: admin.username }
        }).catch(() => {});
        deps.logMonitorEvent(
          'warn',
          `حفظ تنبيه رسمي معلق لـ ${resolvedTargetName} (غير متصل — سيُسلّم فور دخوله) بواسطة ${admin.username}`,
          admin.username,
          resolvedTargetName
        );
        socket.emit('systemAlert', `العضو [${resolvedTargetName}] غير متصل حالياً — تم حفظ التنبيه وسيتم تسليمه له تلقائياً فور دخوله الشات ✉️.`);
      } else if (target) {
        const key = target.username.toLowerCase();
        const prev = pendingSocketWarnings.get(key) || [];
        pendingSocketWarnings.set(key, [...prev, { id: warnId, from: admin.username, text: warnText, createdAt }].slice(-20));
        deps.savePendingSocketWarnings();
        deps.logMonitorEvent('warn', `حفظ تنبيه رسمي معلق لـ ${target.username} لحين عودة اتصاله بواسطة ${admin.username}`, admin.username, target.username);
        socket.emit('systemAlert', `المستخدم [${target.username}] غير متصل حالياً — تم حفظ التنبيه وسيتم تسليمه له فور عودته ✉️.`);
      }
      return true;
    }

    case 'jailUser': {
      const uName = (targetUsername || target?.username || '').trim();
      if (!uName) return true;
      const jailReason = reason || (typeof value === 'string' ? value : '') || 'مخالفة قوانين وقواعد شات حسان برو';

      const regJailFound = deps.getRegisteredMember(uName);
      const targetIp = target?.ipAddress || regJailFound?.member.ipAddress;

      jailedUsernames.add(uName.toLowerCase());
      if (targetIp && deps.isBannableIp(targetIp)) jailedIps.add(targetIp);
      jailedRecords.set(uName.toLowerCase(), {
        username: uName,
        ip: targetIp,
        reason: jailReason,
        jailedBy: admin.username,
        timestamp: Date.now()
      });
      deps.saveJailed();

      if (regJailFound) {
        regJailFound.member.isJailed = true;
        deps.saveMembers();
      }

      if (target) {
        target.isTextMuted = true;
        target.isMuted = true;
        target.isVoiceMutedByAdmin = true;
        target.isJailed = true;
        deps.endActivePrivateCallForUser(target.id, target.username, 'انتهت المكالمة بسبب إيداع الطرف الآخر في السجن الإداري');
        deps.cleanupUserLiveState(target.id);
        deps.moveConnectedUserToRoom(target, 'سجن حسان برو', {
          actorUsername: admin.username,
          announceRooms: true,
          customOldRoomText: `تم إيداع ونقل ${target.username} إلى [سجن حسان برو] بواسطة الإدارة 🚔`,
          customNewRoomText: `تم إيداع ${target.username} في سجن حسان برو بواسطة الإدارة 🚔`
        });
        io.to(target.id).emit('systemAlert', `🚔 تم إيداعك في غرفة السجن والتأديب بقرار من الإدارة (${admin.username}). السبب: ${jailReason}. لا يمكنك مغادرة السجن.`);
      }

      if (regJailFound) {
        deps.emitRegisteredMemberDelta('upsert', regJailFound.key);
      }
      io.emit('roomStatsUpdated', deps.getRoomStatistics());
      deps.logMonitorEvent('jail', `إيداع ${uName} في السجن بواسطة [${admin.role.toUpperCase()}] ${admin.username} (السبب: ${jailReason})`, admin.username, uName);
      socket.emit('systemAlert', `تم إيداع ${uName} في السجن وتثبيت حبسه بنجاح 🚔.`);
      return true;
    }

    case 'unjailUser': {
      const uName = (targetUsername || target?.username || '').trim();
      if (!uName) return true;

      const rec = jailedRecords.get(uName.toLowerCase());
      if (rec?.ip) jailedIps.delete(rec.ip);
      jailedUsernames.delete(uName.toLowerCase());
      jailedRecords.delete(uName.toLowerCase());
      deps.saveJailed();

      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        regFound.member.isJailed = false;
        deps.saveMembers();
      }

      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          const postJailMute = deps.findActiveMuteMatch(sess.user.username, sess.user.ipAddress, sess.user.deviceFingerprint);
          sess.user.isJailed = false;
          sess.user.isTextMuted = postJailMute.muteText;
          sess.user.isVoiceMutedByAdmin = postJailMute.muteVoice;
          sess.user.isMuted = postJailMute.isMuted;
          if (sess.user.room === 'سجن حسان برو') {
            sess.user.room = 'الغرفة العامة';
          }
        }
      }
      deps.persistActiveSessions();

      if (target) {
        const postJailTargetMute = deps.findActiveMuteMatch(target.username, target.ipAddress, target.deviceFingerprint);
        target.isTextMuted = postJailTargetMute.muteText;
        target.isVoiceMutedByAdmin = postJailTargetMute.muteVoice;
        target.isMuted = postJailTargetMute.isMuted;
        target.isJailed = false;
        deps.moveConnectedUserToRoom(target, 'الغرفة العامة', {
          actorUsername: admin.username,
          announceRooms: true,
          customOldRoomText: `تم الإفراج عن ${target.username} ونقله إلى [الغرفة العامة] 🕊️`,
          customNewRoomText: `تم الإفراج عن ${target.username} وعاد إلى الغرفة العامة أهلاً وسهلاً 🕊️`
        });
        io.to(target.id).emit('systemAlert', `🕊️ تم الإفراج عنك ورفع الحبس بواسطة الإدارة (${admin.username}). أهلاً بك مجدداً في الغرفة العامة.`);
      }

      if (regFound) {
        deps.emitRegisteredMemberDelta('upsert', regFound.key);
      }
      io.emit('roomStatsUpdated', deps.getRoomStatistics());
      deps.logMonitorEvent('jail', `الإفراج عن ${uName} من السجن بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم الإفراج عن ${uName} ونقله للغرفة العامة بنجاح 🕊️.`);
      return true;
    }

    case 'adminSiren': {
      const sirenText = deps.sanitizeText(typeof value === 'string' ? value : '') || '🚨 صفارة إنذار وتنبيه عام من إدارة حسان برو! الرجاء الانتباه والالتزام بالقوانين.';
      io.emit('adminSirenAlert', { from: admin.username, message: sirenText, timestamp: Date.now() });
      deps.logMonitorEvent('siren', `إطلاق صافرة الإنذار الإداري بواسطة ${admin.username}: "${sirenText}"`, admin.username);
      socket.emit('systemAlert', 'تم إطلاق صافرة الإنذار والتنبيه الإداري لجميع المتواجدين!');
      return true;
    }

    case 'createRoom': {
      if (value && typeof value === 'object') {
        const { name, desc, password, voiceLimit, bannerUrl, micMaxDurationSeconds, maxMembers } = value;
        const cleanName = deps.sanitizeText(name);
        if (!cleanName) return true;
        if (chatRooms.some((r) => r.id.toLowerCase() === cleanName.toLowerCase() || r.name.toLowerCase() === cleanName.toLowerCase())) {
          const msg = `توجد غرفة بنفس الاسم [${cleanName}] بالفعل.`;
          socket.emit('systemAlert', msg);
          ctx.reportError?.(msg);
          return true;
        }
        const hasBannerPerm =
          deps.isSupremeHassan(admin) ||
          admin.role === 'admin' ||
          deps.getRoleLevel(admin.role) >= deps.getRoleLevel('admin') ||
          deps.hasPermission(admin.role, 'canEditRoomBanner') ||
          deps.hasPermission(admin.role, 'canChangeRoomSettings');

        let safeBannerUrl: string | undefined;
        if (bannerUrl && String(bannerUrl).trim()) {
          if (!hasBannerPerm) {
            socket.emit('systemAlert', 'ليس لديك صلاحية تعيين بنر للغرفة 🔒');
          } else {
            safeBannerUrl = await deps.ensureMediaUrlNotBase64(String(bannerUrl).trim(), { allowLocalFallback: true, folder: 'banners' });
          }
        }
        const clampedVoiceLimit = Math.max(1, Math.min(5, Math.round(Number(voiceLimit) || 5)));
        const parsedMicDuration = Number(micMaxDurationSeconds || 0);
        const safeMicDuration = Number.isFinite(parsedMicDuration) && parsedMicDuration >= 15
          ? Math.min(3600, Math.round(parsedMicDuration))
          : 0;
        const parsedMaxMembers = Number(maxMembers || 0);
        const safeMaxMembers = Number.isFinite(parsedMaxMembers) && parsedMaxMembers >= 1
          ? Math.min(5000, Math.round(parsedMaxMembers))
          : 0;
        const newRoom: ChatRoom = {
          id: cleanName,
          name: `Room | ${cleanName}`,
          desc: deps.sanitizeText(desc) || 'غرفة جديدة في حسان برو',
          isPasswordProtected: Boolean(password),
          password: password ? deps.sanitizeText(password) : undefined,
          bannerUrl: safeBannerUrl || undefined,
          voiceLimit: clampedVoiceLimit,
          activeVoiceCount: 0,
          ...(safeMicDuration > 0 ? { micMaxDurationSeconds: safeMicDuration } : {}),
          ...(safeMaxMembers > 0 ? { maxMembers: safeMaxMembers } : {})
        };
        chatRooms.push(newRoom);
        deps.saveChatRooms();
        deps.broadcastRoomsUpdate();
        deps.logMonitorEvent('room', `أنشأ [${admin.username}] غرفة جديدة [${cleanName}]`, admin.username);
        socket.emit('systemAlert', `تم إنشاء غرفة [${cleanName}] بنجاح!`);
      }
      return true;
    }

    case 'editRoom': {
      if (value && typeof value === 'object') {
        const { roomId, name, desc, password, isPasswordProtected, voiceLimit, bannerUrl, micMaxDurationSeconds, maxMembers } = value;
        const room = deps.findRoomDefinition(roomId);
        if (room) {
          if (name) room.name = deps.sanitizeText(name);
          if (desc !== undefined) room.desc = deps.sanitizeText(desc);
          if (voiceLimit !== undefined) {
            const parsedLimit = Number(voiceLimit);
            if (Number.isFinite(parsedLimit) && parsedLimit >= 1) {
              room.voiceLimit = Math.max(1, Math.min(5, Math.round(parsedLimit)));
            }
          }
          if (micMaxDurationSeconds !== undefined) {
            const parsedDur = Number(micMaxDurationSeconds || 0);
            if (Number.isFinite(parsedDur) && parsedDur >= 15) {
              room.micMaxDurationSeconds = Math.min(3600, Math.round(parsedDur));
            } else {
              delete room.micMaxDurationSeconds;
            }
          }
          if (maxMembers !== undefined) {
            const parsedCap = Number(maxMembers || 0);
            if (Number.isFinite(parsedCap) && parsedCap >= 1) {
              room.maxMembers = Math.min(5000, Math.round(parsedCap));
            } else {
              delete room.maxMembers;
            }
          }
          if (isPasswordProtected === false) {
            room.isPasswordProtected = false;
            delete room.password;
          } else if (password !== undefined) {
            if (String(password).trim()) {
              room.isPasswordProtected = true;
              room.password = deps.sanitizeText(String(password).trim()).slice(0, 64);
            } else {
              room.isPasswordProtected = false;
              delete room.password;
            }
          }
          if (bannerUrl !== undefined) {
            const hasBannerPerm =
              deps.isSupremeHassan(admin) ||
              admin.role === 'admin' ||
              deps.getRoleLevel(admin.role) >= deps.getRoleLevel('admin') ||
              deps.hasPermission(admin.role, 'canEditRoomBanner') ||
              deps.hasPermission(admin.role, 'canChangeRoomSettings');
            if (!hasBannerPerm) {
              socket.emit('systemAlert', 'ليس لديك صلاحية تغيير بنر الغرفة 🔒');
            } else {
              const prevBanner = room.bannerUrl;
              const cleanBanner = String(bannerUrl || '').trim();
              if (!cleanBanner) {
                delete room.bannerUrl;
              } else {
                const safeBanner = await deps.ensureMediaUrlNotBase64(cleanBanner, { allowLocalFallback: true, folder: 'banners' });
                if (safeBanner) {
                  room.bannerUrl = safeBanner;
                } else {
                  socket.emit('systemAlert', 'رابط أو صيغة بنر الغرفة غير صالحة.');
                }
              }
              if (prevBanner && prevBanner !== room.bannerUrl) {
                deps.scheduleOrphanMediaCleanup([prevBanner]);
              }
            }
          }
          deps.broadcastRoomsUpdate();
          deps.saveChatRooms();
          deps.logMonitorEvent('room', `تعديل إعدادات وبيانات الغرفة [${room.id}] بواسطة ${admin.username}`, admin.username);
          socket.emit('systemAlert', `تم تعديل بيانات وإعدادات الغرفة [${room.id}] بنجاح.`);
        }
      }
      return true;
    }

    case 'deleteRoom': {
      const roomId = deps.sanitizeText(typeof value === 'string' ? value : '');
      if (roomId === 'الغرفة العامة' || roomId === 'سجن حسان برو') {
        const msg = 'لا يمكن حذف الغرف الأساسية للنظام.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const idx = chatRooms.findIndex((r) => r.id === roomId);
      if (idx === -1) {
        ctx.reportError?.('الغرفة المحددة غير موجودة.');
        return true;
      }
      const roomUsersSnapshot = users.filter((u) => !u.isBot && u.room === roomId);
      roomUsersSnapshot.forEach((u) => {
        deps.moveConnectedUserToRoom(u, 'الغرفة العامة', {
          actorUsername: admin.username,
          announceRooms: true
        });
      });
      const deletedRoom = chatRooms[idx];
      const orphanRoomMedia: string[] = [];
      if (deletedRoom?.bannerUrl) orphanRoomMedia.push(deletedRoom.bannerUrl);
      chatRooms.splice(idx, 1);
      delete roomMicSlots[roomId];
      if (sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.deleteClusterVoiceSlots(roomId);
      }
      delete roomSettingsMap[roomId];
      delete roomPinnedMessages[roomId];
      delete roomPinnedMessagesMulti[roomId];
      roomPollsMap.delete(roomId);
      activeLiveBroadcasts.delete(roomId);
      setWatchTogetherState(roomId, null);
      deps.saveWatchTogetherStates();
      if (sharedClusterStore.getStatus().redisConnected) {
        void sharedClusterStore.deleteClusterLiveBroadcast(roomId);
        void sharedClusterStore.syncClusterWatchTogether(roomId, null);
        void sharedClusterStore.syncClusterRoomSettings(roomId, null);
        void sharedClusterStore.syncClusterRoomPinned(roomId, []);
        void sharedClusterStore.syncClusterRoomPolls(roomId, []);
        void sharedClusterStore.syncClusterRaiseHandQueue(roomId, []);
        void sharedClusterStore.syncClusterRoomQuiz(roomId, null);
      }
      const pendingTimer = pendingRoomBroadcastTimers.get(roomId);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingRoomBroadcastTimers.delete(roomId);
      }
      let historyRemoved = false;
      for (let i = chatHistory.length - 1; i >= 0; i--) {
        if (chatHistory[i].room === roomId) {
          const removedMsg = chatHistory[i];
          if (removedMsg.mediaUrl) orphanRoomMedia.push(removedMsg.mediaUrl);
          if (removedMsg.voiceNote?.audioUrl) orphanRoomMedia.push(removedMsg.voiceNote.audioUrl);
          if (Array.isArray(removedMsg.mediaAlbum)) {
            removedMsg.mediaAlbum.forEach((it) => {
              const u = typeof it === 'string' ? it : it?.url;
              if (u) orphanRoomMedia.push(u);
            });
          }
          chatHistory.splice(i, 1);
          historyRemoved = true;
        }
      }
      if (historyRemoved) {
        if (sharedClusterStore.getStatus().redisConnected) {
          void sharedClusterStore.publishClusterRoomMessageEvent({ op: 'clearRoom', room: roomId });
        }
        deps.saveHistory();
      }
      if (orphanRoomMedia.length > 0) deps.scheduleOrphanMediaCleanup(orphanRoomMedia);
      deps.onBotRoomDeleted(roomId);
      deps.saveRoomSettings({ roomId });
      deps.saveRoomPinnedMessages({ roomId, skipClusterSync: true });
      deps.saveChatRooms();
      deps.broadcastRoomsUpdate();
      chatRooms.forEach((r) => {
        deps.broadcastRoomUsers(r.id);
      });
      deps.logMonitorEvent('room', `حذف الغرفة [${roomId}] ونقل روادها إلى الغرفة العامة بواسطة ${admin.username}`, admin.username);
      socket.emit('systemAlert', `تم حذف الغرفة [${roomId}] بنجاح.`);
      return true;
    }

    case 'revealNicks': {
      const uName = (targetUsername || target?.username || '').trim();
      if (uName) {
        executeRevealNicks(admin, uName);
      }
      return true;
    }

    default:
      return false;
  }
}
