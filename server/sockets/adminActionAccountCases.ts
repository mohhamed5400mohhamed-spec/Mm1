import type { UserSession } from '../../server.ts';
import { deleteGamesUserData, migrateGamesUsername } from '../games/serverGamesEngine.ts';
import { deleteUserPushSubscriptions, migratePushSubscriptionsUsername } from '../push/webPushService.ts';
import type { AdminActionContext } from './adminModerationTypes.ts';

export async function handleAdminAccountActionCase(ctx: AdminActionContext): Promise<boolean> {
  const {
    socket,
    deps,
    admin,
    action,
    targetUsername,
    cleanTargetUsername,
    target,
    resolvedTargetName,
    value
  } = ctx;

  const {
    io,
    registeredMembers,
    regMemberLowerKeyMap,
    adminPanelUsers,
    activeSessions,
    usernameToSessionMap,
    uidToUsernameMap,
    bannedUsers,
    bannedRecords,
    jailedUsernames,
    jailedRecords,
    mutedUsers,
    mutedRecords,
    offlinePrivateMessages,
    pendingSocketWarnings,
    privateChatHistory,
    wallPosts,
    storiesList,
    recentLogins,
    rolesConfig
  } = deps;

  switch (action) {
    case 'updatePoints': {
      const uName = (resolvedTargetName || cleanTargetUsername || target?.username || '').trim();
      const rawPts = Number(value);
      const pts = Number.isFinite(rawPts) ? Math.min(100000000, Math.max(0, Math.floor(rawPts))) : 0;
      const regPointsFound = deps.getRegisteredMember(uName);
      const prevPts = target?.points ?? regPointsFound?.member.points ?? 0;
      if (target) {
        target.points = pts;
      }
      if (regPointsFound) {
        regPointsFound.member.points = pts;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.points = pts;
        }
      }
      deps.persistActiveSessions();
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        deps.emitPresenceDelta('update', target);
        io.to(target.id).emit('userPointsUpdated', {
          points: pts,
          reason: `تعديل إداري من ${admin.username}`,
          added: pts - prevPts
        });
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
      }
      deps.emitRegisteredMemberDelta('upsert', regPointsFound?.key || target?.username || uName);
      deps.logMonitorEvent('role', `تعديل رصيد نقاط ${uName} إلى (${pts}) بواسطة مدير النظام ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم تعديل نقاط ${uName} إلى ${pts}.`);
      return true;
    }

    case 'deleteAvatar': {
      const uName = (targetUsername || target?.username || '').trim();
      const prevAvatars: string[] = [];
      if (target) {
        if (target.avatarUrl) prevAvatars.push(target.avatarUrl);
        target.avatarUrl = undefined;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        if (regFound.member.avatarUrl) prevAvatars.push(regFound.member.avatarUrl);
        regFound.member.avatarUrl = undefined;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.avatarUrl = undefined;
        }
      }
      deps.persistActiveSessions();
      if (prevAvatars.length > 0) {
        deps.scheduleOrphanMediaCleanup(prevAvatars);
      }
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        deps.emitPresenceDelta('update', target);
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
        io.to(target.id).emit('systemAlert', `تم حذف صورتك الشخصية بواسطة الإدارة (${admin.username}) لمخالفتها الآداب العامة.`);
      }
      deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
      io.emit('userStyleUpdated', { username: regFound?.key || uName, avatarUrl: undefined });
      deps.logMonitorEvent('role', `حذف صورة ${uName} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم حذف صورة ${uName} بنجاح.`);
      return true;
    }

    case 'updateAvatar': {
      const uName = (targetUsername || target?.username || '').trim();
      if (value && typeof value === 'string') {
        const safeAvatar = await deps.ensureMediaUrlNotBase64(value);
        if (!safeAvatar) {
          const msg = 'رابط أو بيانات الصورة غير صالحة.';
          socket.emit('systemAlert', msg);
          ctx.reportError?.(msg);
          return true;
        }
        const prevAvatars: string[] = [];
        if (target) {
          if (target.avatarUrl && target.avatarUrl !== safeAvatar) prevAvatars.push(target.avatarUrl);
          target.avatarUrl = safeAvatar;
        }
        const regFound = deps.getRegisteredMember(uName);
        if (regFound) {
          if (regFound.member.avatarUrl && regFound.member.avatarUrl !== safeAvatar) prevAvatars.push(regFound.member.avatarUrl);
          regFound.member.avatarUrl = safeAvatar;
          deps.saveMembers();
        }
        for (const sess of activeSessions.values()) {
          if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
            sess.user.avatarUrl = safeAvatar;
          }
        }
        deps.persistActiveSessions();
        if (prevAvatars.length > 0) {
          deps.scheduleOrphanMediaCleanup(prevAvatars);
        }
        if (target) {
          deps.emitRoomPresenceDelta(target.room, 'update', target);
          deps.emitPresenceDelta('update', target);
          io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
          io.to(target.id).emit('systemAlert', `تم تحديث صورتك الشخصية بواسطة الإدارة (${admin.username}).`);
        }
        deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
        io.emit('userStyleUpdated', { username: regFound?.key || uName, avatarUrl: safeAvatar });
        deps.logMonitorEvent('role', `تحديث صورة ${uName} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`, admin.username, uName);
        socket.emit('systemAlert', `تم تحديث صورة ${uName} بنجاح.`);
      }
      return true;
    }

    case 'updateLikes': {
      const uName = (resolvedTargetName || cleanTargetUsername || target?.username || '').trim();
      const rawLks = Number(value);
      const lks = Number.isFinite(rawLks) ? Math.min(100000000, Math.max(0, Math.floor(rawLks))) : 0;
      if (target) {
        target.likes = lks;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        regFound.member.likes = lks;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.likes = lks;
        }
      }
      deps.persistActiveSessions();
      io.emit('userLikesUpdated', { username: regFound?.key || target?.username || uName, likes: lks });
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        deps.emitPresenceDelta('update', target);
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
      }
      deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
      deps.logMonitorEvent('likes', `تعديل لايكات ${uName} إلى (${lks}) بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم تعديل لايكات ${uName} إلى ${lks}.`);
      return true;
    }

    case 'updateQuote': {
      const uName = (targetUsername || target?.username || '').trim();
      const cleanQuote = (deps.sanitizeText(typeof value === 'string' ? value : '') || '').slice(0, 200);
      if (target) {
        target.statusQuote = cleanQuote;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        regFound.member.statusQuote = cleanQuote;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.statusQuote = cleanQuote;
        }
      }
      deps.persistActiveSessions();
      io.emit('userStyleUpdated', { username: regFound?.key || target?.username || uName, statusQuote: cleanQuote });
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        deps.emitPresenceDelta('update', target);
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
      }
      deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
      socket.emit('systemAlert', `تم تحديث حالة ${uName} بنجاح.`);
      return true;
    }

    case 'updateDisplayName': {
      if (typeof value === 'string') {
        const baseName = (targetUsername || target?.username || '').trim();
        const cleanDeco = deps.sanitizeText(value.trim()).slice(0, 40);
        const regFound = deps.getRegisteredMember(baseName);
        const resolvedKey = regFound?.key || target?.username || baseName;
        const nextDeco = cleanDeco || resolvedKey;
        if (resolvedKey) {
          if (target) {
            target.displayName = nextDeco;
          }
          if (regFound) {
            regFound.member.displayName = nextDeco;
            deps.saveMembers();
          }
          for (const sess of activeSessions.values()) {
            if (sess.user && sess.user.username.toLowerCase() === resolvedKey.toLowerCase()) {
              sess.user.displayName = nextDeco;
            }
          }
          deps.persistActiveSessions();

          io.emit('userStyleUpdated', {
            username: resolvedKey,
            displayName: nextDeco
          });
          if (target) {
            deps.emitRoomPresenceDelta(target.room, 'update', target);
            io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
            io.to(target.id).emit('systemAlert', `تم تعديل زخرفتك إلى [${nextDeco}] بواسطة الإدارة (اسم الدخول الأصلي يبقى ${resolvedKey}).`);
          }
          if (target) {
            deps.emitPresenceDelta('update', target);
          }
          deps.emitRegisteredMemberDelta('upsert', resolvedKey);
          deps.broadcastRecentLoginsToLobby();
          deps.logMonitorEvent('role', `تعديل زخرفة ${resolvedKey} إلى [${nextDeco}] بواسطة ${admin.username}`, admin.username, resolvedKey);
          socket.emit('systemAlert', `تم تعديل زخرفة ${resolvedKey} إلى [${nextDeco}] بنجاح.`);
        }
      }
      return true;
    }

    case 'toggleRoyalEntry': {
      const uName = (resolvedTargetName || cleanTargetUsername || target?.username || '').trim();
      if (!uName) return true;
      const regFound = deps.getRegisteredMember(uName);
      const resolvedKey = regFound?.key || target?.username || uName;
      const currentEnabled = Boolean(target?.royalEntryEnabled ?? regFound?.member?.royalEntryEnabled);
      const nextEnabled = typeof value === 'boolean' ? value : !currentEnabled;

      if (target) {
        target.royalEntryEnabled = nextEnabled;
      }
      if (regFound) {
        regFound.member.royalEntryEnabled = nextEnabled;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === resolvedKey.toLowerCase()) {
          sess.user.royalEntryEnabled = nextEnabled;
        }
      }
      deps.persistActiveSessions();

      io.emit('userStyleUpdated', {
        username: resolvedKey,
        royalEntryEnabled: nextEnabled
      });
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
        io.to(target.id).emit(
          'systemAlert',
          nextEnabled
            ? `👑 تم تفعيل ميزة الدخول الملكي لحسابك بواسطة الإدارة (${admin.username}).`
            : `تم سحب وإلغاء ميزة الدخول الملكي من حسابك بواسطة الإدارة (${admin.username}).`
        );
      }
      if (target) {
        deps.emitPresenceDelta('update', target);
      }
      deps.emitRegisteredMemberDelta('upsert', resolvedKey);
      deps.logMonitorEvent(
        'role',
        nextEnabled
          ? `تفعيل الدخول الملكي للعضو ${resolvedKey} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`
          : `سحب الدخول الملكي من العضو ${resolvedKey} بواسطة [${admin.role.toUpperCase()}] ${admin.username}`,
        admin.username,
        resolvedKey
      );
      socket.emit(
        'systemAlert',
        nextEnabled
          ? `👑 تم تفعيل الدخول الملكي للعضو [${resolvedKey}] وحفظه دائماً.`
          : `تم سحب وإلغاء الدخول الملكي عن العضو [${resolvedKey}] بنجاح.`
      );
      return true;
    }

    case 'updateUsername': {
      if (value && typeof value === 'string') {
        const oldName = (resolvedTargetName || targetUsername || target?.username || '').trim();
        const newName = deps.sanitizeText(value.trim()).slice(0, 32);
        if (newName && oldName && newName.toLowerCase() !== oldName.toLowerCase()) {
          const lowerNew = newName.toLowerCase();
          if (lowerNew === 'admin' || lowerNew === 'hassan' || deps.isBotUsername(newName)) {
            const msg = 'لا يمكن استخدام اسم محجوز للنظام أو للبوتات.';
            socket.emit('systemAlert', msg);
            ctx.reportError?.(msg);
            return true;
          }
          const conflictMember = deps.getRegisteredMember(newName);
          if (conflictMember && conflictMember.key.toLowerCase() !== oldName.toLowerCase()) {
            const msg = `الاسم [${newName}] مسجل بالفعل لعضو آخر.`;
            socket.emit('systemAlert', msg);
            ctx.reportError?.(msg);
            return true;
          }
          const regFound = deps.getRegisteredMember(oldName);
          const canonicalOld = regFound?.key || oldName;
          const lowerOld = canonicalOld.toLowerCase();

          if (target) {
            target.username = newName;
            target.avatarSeed = newName;
          }
          if (regFound) {
            const data = regFound.member;
            if (!data.originalUsername) {
              data.originalUsername = regFound.key;
            }
            if (!data.registeredAt) {
              data.registeredAt = Date.now();
            }
            delete registeredMembers[regFound.key];
            registeredMembers[newName] = data;
            regMemberLowerKeyMap.delete(lowerOld);
            regMemberLowerKeyMap.set(lowerNew, newName);
            deps.saveMembers();
            deps.rebuildAuditMapsFromMembers();
          }

          const oldUid = deps.getOpaqueUserId(canonicalOld);
          uidToUsernameMap.delete(oldUid);
          deps.getOpaqueUserId(newName);

          if (bannedUsers.has(lowerOld)) {
            bannedUsers.delete(lowerOld);
            bannedUsers.add(lowerNew);
            const banRec = bannedRecords.get(lowerOld);
            if (banRec) {
              bannedRecords.delete(lowerOld);
              banRec.username = newName;
              bannedRecords.set(lowerNew, banRec);
              deps.saveBans();
            }
          }
          if (jailedUsernames.has(lowerOld)) {
            jailedUsernames.delete(lowerOld);
            jailedUsernames.add(lowerNew);
            const jailRec = jailedRecords.get(lowerOld);
            if (jailRec) {
              jailedRecords.delete(lowerOld);
              jailRec.username = newName;
              jailedRecords.set(lowerNew, jailRec);
              deps.saveJailed();
            }
          }
          if (mutedUsers.has(lowerOld)) {
            mutedUsers.delete(lowerOld);
            mutedUsers.add(lowerNew);
            const muteRec = mutedRecords.get(lowerOld);
            if (muteRec) {
              mutedRecords.delete(lowerOld);
              muteRec.username = newName;
              mutedRecords.set(lowerNew, muteRec);
              deps.saveMutes();
              deps.emitToAuthorizedStaff('mutedListUpdated', Array.from(mutedRecords.values()), 'canMute');
            }
          }

          const oldOfflinePms = offlinePrivateMessages.get(lowerOld);
          if (oldOfflinePms && oldOfflinePms.length > 0) {
            const renamedOffline = oldOfflinePms.map((pm) => ({
              ...pm,
              toUsername: pm.toUsername?.toLowerCase() === lowerOld ? newName : pm.toUsername
            }));
            const existingNewOffline = offlinePrivateMessages.get(lowerNew) || [];
            offlinePrivateMessages.delete(lowerOld);
            offlinePrivateMessages.set(lowerNew, [...existingNewOffline, ...renamedOffline]);
            deps.saveOfflinePrivateMessages();
          }
          const oldPendingWarns = pendingSocketWarnings.get(lowerOld);
          if (oldPendingWarns && oldPendingWarns.length > 0) {
            const existingNewWarns = pendingSocketWarnings.get(lowerNew) || [];
            pendingSocketWarnings.delete(lowerOld);
            pendingSocketWarnings.set(lowerNew, [...existingNewWarns, ...oldPendingWarns].slice(-20));
            deps.savePendingSocketWarnings();
          }

          let pmHistoryChanged = false;
          for (const [pairKey, msgs] of Array.from(privateChatHistory.entries())) {
            const parts = pairKey.split(':::');
            if (parts.length === 2 && (parts[0] === lowerOld || parts[1] === lowerOld)) {
              const otherLower = parts[0] === lowerOld ? parts[1] : parts[0];
              const nextPairKey = deps.getPmPairKey(otherLower, newName);
              const migratedMsgs = msgs.map((m) => ({
                ...m,
                fromUsername: m.fromUsername?.toLowerCase() === lowerOld ? newName : m.fromUsername,
                toUsername: m.toUsername?.toLowerCase() === lowerOld ? newName : m.toUsername
              }));
              privateChatHistory.delete(pairKey);
              const existingDest = privateChatHistory.get(nextPairKey) || [];
              const merged = [...existingDest, ...migratedMsgs].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
              privateChatHistory.set(nextPairKey, merged);
              pmHistoryChanged = true;
            }
          }
          if (pmHistoryChanged) {
            deps.savePrivateChatHistory();
          }

          let wallChanged = false;
          for (const post of wallPosts) {
            if (post.username?.toLowerCase() === lowerOld) {
              post.username = newName;
              wallChanged = true;
            }
            if (Array.isArray(post.comments)) {
              for (const c of post.comments) {
                if (c.username?.toLowerCase() === lowerOld) {
                  c.username = newName;
                  wallChanged = true;
                }
              }
            }
          }
          if (wallChanged) {
            deps.saveWallPosts();
          }

          let storiesChanged = false;
          for (const st of storiesList) {
            if (st.username?.toLowerCase() === lowerOld) {
              st.username = newName;
              storiesChanged = true;
            }
          }
          if (storiesChanged) {
            deps.saveStories();
            io.emit('storiesUpdated', deps.getActiveStories());
          }

          let recentChanged = false;
          for (const rl of recentLogins) {
            if (rl.username?.toLowerCase() === lowerOld) {
              rl.username = newName;
              recentChanged = true;
            }
          }
          if (recentChanged) {
            deps.saveRecentLogins();
            deps.broadcastRecentLoginsToLobby();
          }

          migrateGamesUsername(canonicalOld, newName);
          migratePushSubscriptionsUsername(canonicalOld, newName);

          const nextVer = deps.bumpMemberTokenVersion(newName);
          const refreshedToken = deps.signSessionToken(newName, nextVer);
          const matchedSessEntries: Array<[string, UserSession]> = [];
          for (const [sTok, sess] of Array.from(activeSessions.entries())) {
            if (sess.user && sess.user.username.toLowerCase() === lowerOld) {
              matchedSessEntries.push([sTok, sess]);
            }
          }

          deps.revokeUserSessionTokens({
            username: canonicalOld,
            bumpVersion: false,
            excludeToken: refreshedToken
          });

          if (lowerNew !== lowerOld) {
            usernameToSessionMap.delete(lowerOld);
          }
          if (matchedSessEntries.length > 0) {
            matchedSessEntries.sort((a, b) => (b[1].lastActiveTime || 0) - (a[1].lastActiveTime || 0));
            const [, primarySess] = matchedSessEntries[0];
            primarySess.sessionToken = refreshedToken;
            primarySess.tokenVersion = nextVer;
            primarySess.isExplicitlyLoggedOut = false;
            primarySess.user.username = newName;
            primarySess.user.avatarSeed = newName;
            primarySess.user.sessionToken = refreshedToken;
            deps.registerActiveSession(primarySess);
          }
          deps.persistActiveSessions();

          for (const [aSid, aUser] of adminPanelUsers.entries()) {
            if (aUser.username?.toLowerCase() === lowerOld) {
              aUser.username = newName;
              aUser.sessionToken = refreshedToken;
              const adminGrant = deps.issueCookieGrant(refreshedToken, newName);
              io.to(aSid).emit('sessionTokenRefreshed', { cookieGrant: adminGrant });
              io.to(aSid).emit('profileUpdated', { user: deps.toPublicConnectedUser(aUser, { includePii: true }) });
            }
          }

          deps.syncRenameInCallsAndBroadcasts(lowerOld, newName);
          if (target?.room) {
            const roomSlots = deps.getMicSlotsForRoom(target.room);
            let micUpdated = false;
            for (const s of roomSlots) {
              if (s.user && s.user.username.toLowerCase() === lowerOld) {
                s.user.username = newName;
                s.user.avatarSeed = newName;
                micUpdated = true;
              }
            }
            if (micUpdated) deps.broadcastRoomMicSlots(target.room);
          }

          if (target) {
            target.sessionToken = refreshedToken;
            const targetGrant = deps.issueCookieGrant(refreshedToken, newName);
            io.to(target.id).emit('sessionTokenRefreshed', { cookieGrant: targetGrant });
            io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
            deps.emitRoomPresenceDelta(target.room, 'update', target);
            io.to(target.id).emit('systemAlert', `تم تعديل اسمك/زخرفتك إلى [${newName}] بواسطة الإدارة.`);
          }
          if (target) {
            deps.emitPresenceDelta('update', target);
          }
          deps.emitRegisteredMemberDelta('upsert', newName, { previousUsername: canonicalOld });
          deps.logMonitorEvent('role', `تعديل اسم/زخرفة ${canonicalOld} إلى [${newName}] بواسطة ${admin.username}`, admin.username, canonicalOld);
          socket.emit('systemAlert', `تم تعديل اسم ${canonicalOld} إلى ${newName} بنجاح.`);
        }
      }
      return true;
    }

    case 'updateRole': {
      const uName = (targetUsername || target?.username || '').trim();
      const roleValue = typeof value === 'string' ? value : '';
      const validRole = rolesConfig.find((r) => r.id === roleValue) || (['admin', 'super', 'member', 'guest'].includes(roleValue) ? { id: roleValue, name: roleValue } : null);
      if (!validRole) {
        const msg = 'الرتبة المحددة غير صالحة.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const roleId = validRole.id;
      const actorLevel = deps.getRoleLevel(admin.role);
      const newRoleLevel = deps.getRoleLevel(roleId);

      if (!deps.isSupremeHassan(admin) && newRoleLevel >= actorLevel) {
        const msg = 'لا يمكنك منح أو ترقية عضو إلى رتبة مساوية أو أعلى من رتبتك الحالية.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }

      if (target) {
        target.role = roleId;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        regFound.member.role = roleId;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.role = roleId;
        }
      }
      deps.persistActiveSessions();

      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        io.to(target.id).emit('userRoleUpdated', { role: roleId });
        deps.emitPresenceDelta('update', target);
      }
      deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
      deps.logMonitorEvent('role', `ترقية وتعيين رتبة ${uName} إلى [${validRole.name || roleId}] بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم تحديث رتبة ${uName} إلى [${validRole.name || roleId}] بنجاح.`);
      return true;
    }

    case 'updatePassword': {
      const uName = (targetUsername || target?.username || '').trim();
      const newPassword = String(value || '').trim();
      if (!uName) {
        const msg = 'يرجى تحديد اسم العضو المراد تغيير كلمة مروره.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      if (!newPassword || newPassword.length < 6) {
        const msg = 'يجب أن تتكون كلمة المرور الجديدة من 6 أحرف أو أرقام على الأقل.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (!regFound) {
        const msg = `العضو [${uName}] غير مسجل في قاعدة بيانات الأعضاء.`;
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }

      regFound.member.password = deps.hashPassword(newPassword);
      deps.saveMembers();

      deps.forceDisconnectUserSessions({
        username: regFound.key,
        event: 'sessionRestoreFailed',
        reason: `🔑 قامت الإدارة (${admin.username}) بتحديث كلمة مرور حسابك. يرجى تسجيل الدخول مجدداً بكلمة المرور الجديدة.`,
        bumpVersion: true
      });

      deps.emitRegisteredMemberDelta('upsert', regFound.key);
      deps.logMonitorEvent('role', `قام ${admin.username} بتغيير وتعيين كلمة مرور جديدة لحساب [${regFound.key}]`, admin.username, regFound.key);
      socket.emit('systemAlert', `✅ تم تحديث كلمة مرور العضو [${regFound.key}] بنجاح وإبطال الجلسات السابقة.`);
      return true;
    }

    case 'moveRoom': {
      if (target && value) {
        const destRoom = deps.resolveCanonicalRoomId(String(value));
        if (!destRoom || destRoom === 'خارج الغرف') {
          socket.emit('systemAlert', 'الغرفة المستهدفة غير موجودة.');
          return true;
        }
        deps.moveConnectedUserToRoom(target, destRoom, {
          actorUsername: admin.username,
          announceRooms: true
        });
        deps.logMonitorEvent('role', `نقل ${target.username} إلى غرفة [${destRoom}] بواسطة ${admin.username}`, admin.username, target.username);
        socket.emit('systemAlert', `تم نقل ${target.username} إلى ${destRoom}.`);
      }
      return true;
    }

    case 'deleteAccount': {
      const uName = (resolvedTargetName || targetUsername || target?.username || '').trim();
      if (!uName) {
        ctx.reportError?.('يرجى تحديد اسم العضو المطلوب حذفه.');
        return true;
      }
      if (deps.isUsernameSupremeHassan(uName) || uName.toLowerCase() === 'admin') {
        const msg = 'لا يمكن حذف حساب الإدارة العليا الأساسي.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      if (deps.isBotUsername(uName)) {
        const msg = 'لا يمكن حذف البوت من هنا؛ يمكن للأدمن إيقاف البوت أو حذفه من قسم إدارة البوتات.';
        socket.emit('systemAlert', msg);
        ctx.reportError?.(msg);
        return true;
      }
      const regFound = deps.getRegisteredMember(uName);
      const canonicalName = regFound?.key || uName;
      const lowerName = canonicalName.toLowerCase();
      const deletedMediaUrls: string[] = [];

      if (regFound) {
        const rm = regFound.member;
        if (rm.avatarUrl) deletedMediaUrls.push(rm.avatarUrl);
        if (rm.nameBannerUrl) deletedMediaUrls.push(rm.nameBannerUrl);
        if (rm.memberBg) deletedMediaUrls.push(rm.memberBg);
        if (rm.profileBg) deletedMediaUrls.push(rm.profileBg);
        if (rm.wallpaper) deletedMediaUrls.push(rm.wallpaper);
        rm.archivedStories?.forEach((a) => { if (a?.mediaUrl) deletedMediaUrls.push(a.mediaUrl); });
        rm.storyHighlights?.forEach((h) => { if (h?.mediaUrl) deletedMediaUrls.push(h.mediaUrl); });
        delete registeredMembers[regFound.key];
        regMemberLowerKeyMap.delete(regFound.key.toLowerCase());
        deps.saveMembers();
        deps.rebuildAuditMapsFromMembers();
      }

      let storiesRemoved = false;
      for (let i = deps.storiesList.length - 1; i >= 0; i--) {
        if (deps.storiesList[i]?.username?.toLowerCase() === lowerName) {
          const [removedStory] = deps.storiesList.splice(i, 1);
          if (removedStory?.mediaUrl) deletedMediaUrls.push(removedStory.mediaUrl);
          storiesRemoved = true;
        }
      }
      if (storiesRemoved) {
        deps.saveStories();
        io.emit('storiesUpdated', deps.getActiveStories());
      }
      if (deletedMediaUrls.length > 0) {
        deps.scheduleOrphanMediaCleanup(deletedMediaUrls);
      }

      deps.forceDisconnectUserSessions({
        username: canonicalName,
        event: 'kickedByAdmin',
        reason: 'تم حذف عضويتك وحسابك بالكامل بقرار إداري.',
        by: admin.username,
        bumpVersion: false
      });
      uidToUsernameMap.delete(deps.getOpaqueUserId(canonicalName));

      let bansChanged = false;
      if (bannedUsers.delete(lowerName)) bansChanged = true;
      if (bannedRecords.delete(lowerName)) bansChanged = true;
      if (bansChanged) {
        deps.saveBans();
        deps.emitToAuthorizedStaff('bannedListUpdated', Array.from(bannedRecords.values()), 'canUnban');
      }

      let mutesChanged = false;
      if (mutedUsers.delete(lowerName)) mutesChanged = true;
      if (mutedRecords.delete(lowerName)) mutesChanged = true;
      if (mutesChanged) {
        deps.saveMutes();
        deps.emitToAuthorizedStaff('mutedListUpdated', Array.from(mutedRecords.values()), 'canMute');
      }

      if (jailedUsernames.delete(lowerName) || jailedRecords.delete(lowerName)) {
        deps.saveJailed();
      }

      if (offlinePrivateMessages.delete(lowerName)) {
        deps.saveOfflinePrivateMessages();
      }
      if (pendingSocketWarnings.delete(lowerName)) {
        deps.savePendingSocketWarnings();
      }
      deleteUserPushSubscriptions(canonicalName);
      deleteGamesUserData(canonicalName);

      deps.emitRegisteredMemberDelta('delete', canonicalName);
      deps.logMonitorEvent('role', `حذف حساب وعضوية [${canonicalName}] نهائياً بواسطة ${admin.username}`, admin.username, canonicalName);
      socket.emit('systemAlert', `تم حذف حساب وعضوية [${canonicalName}] نهائياً.`);
      return true;
    }

    case 'resetName': {
      const oldName = (targetUsername || target?.username || '').trim();
      const cleanCustom = deps.sanitizeText(typeof value === 'string' ? value.trim() : '').slice(0, 40);
      const regFound = deps.getRegisteredMember(oldName);
      const resolvedKey = regFound?.key || target?.username || oldName;
      const newDisplayName = cleanCustom || `عضو_محترم_${Math.floor(100 + Math.random() * 900)}`;
      if (target) {
        target.displayName = newDisplayName;
      }
      if (regFound) {
        regFound.member.displayName = newDisplayName;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === resolvedKey.toLowerCase()) {
          sess.user.displayName = newDisplayName;
        }
      }
      deps.persistActiveSessions();

      io.emit('userStyleUpdated', {
        username: resolvedKey,
        displayName: newDisplayName
      });
      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        io.to(target.id).emit('profileUpdated', { user: deps.toPublicConnectedUser(target, { includePii: true }) });
        io.to(target.id).emit('systemAlert', `تم تعديل اسم الزخرفة المخالف إلى [${newDisplayName}] بواسطة إدارة الشات (اسم الدخول الأصلي يبقى ${resolvedKey}).`);
      }
      if (target) {
        deps.emitPresenceDelta('update', target);
      }
      deps.emitRegisteredMemberDelta('upsert', resolvedKey);
      deps.broadcastRecentLoginsToLobby();
      deps.logMonitorEvent('role', `تعديل زخرفة ${resolvedKey} إلى [${newDisplayName}] بواسطة ${admin.username}`, admin.username, resolvedKey);
      socket.emit('systemAlert', `تم تعديل زخرفة ${resolvedKey} إلى [${newDisplayName}] بنجاح.`);
      return true;
    }

    case 'assignHonorBadge': {
      const uName = (targetUsername || target?.username || '').trim();
      const badgeText = value ? deps.sanitizeText(String(value).trim()).slice(0, 60) : undefined;
      if (target) {
        target.honorBadge = badgeText;
      }
      const regFound = deps.getRegisteredMember(uName);
      if (regFound) {
        regFound.member.honorBadge = badgeText;
        deps.saveMembers();
      }
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === uName.toLowerCase()) {
          sess.user.honorBadge = badgeText;
        }
      }
      deps.persistActiveSessions();

      if (target) {
        deps.emitRoomPresenceDelta(target.room, 'update', target);
        deps.emitPresenceDelta('update', target);
        io.to(target.id).emit('systemAlert', badgeText ? `🎉 تم منحك وساماً شرفياً جديداً من الإدارة: ${badgeText}` : 'تمت إزالة الوسام الشرفي.');
      }
      deps.emitRegisteredMemberDelta('upsert', regFound?.key || target?.username || uName);
      deps.logMonitorEvent('role', `منح/تعديل الوسام الشرفي لـ ${uName} [${badgeText || 'إزالة'}] بواسطة ${admin.username}`, admin.username, uName);
      socket.emit('systemAlert', `تم تحديث الوسام الشرفي لـ ${uName} بنجاح.`);
      return true;
    }

    default:
      return false;
  }
}
