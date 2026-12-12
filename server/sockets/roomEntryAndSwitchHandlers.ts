import crypto from 'crypto';
import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ActiveMuteMatchResult,
  BannedRecord,
  ChatRoom,
  ConnectedUser,
  FilterAlert,
  GeneralWelcomeSettings,
  MemberEngagement,
  MessageRetentionLimits,
  MonitorEvent,
  PrivateMessage,
  RecentLoginEntry,
  RegisteredMemberInfo,
  RolePermissions,
  RoomSettings,
  ServerSecuritySettings,
  StoredMessage,
  UserSession
} from '../../server.ts';
import type { RoleDefinition } from '../../src/utils/permissions.ts';
import {
  areFingerprintsFromSameDevice,
  getCrossBrowserHwId,
  getHardwareCore,
  getPersistentUid,
  normalizeDeviceFingerprint
} from '../security/deviceFingerprint.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';
import { RETENTION_HARD_CAPS, pushBoundedUniqueHistory } from '../utils/retentionAndMediaPolicy.ts';

export interface RoomEntryAndSwitchDeps {
  io: SocketIOServer;
  clientIp: string;
  detectedRealFlag: string;
  WAITING_ROOM_ID: string;
  users: ConnectedUser[];
  registeredMembers: Record<string, RegisteredMemberInfo>;
  activeSessions: Map<string, UserSession>;
  usernameToSessionMap: Map<string, string>;
  revokedSessionTokens: Map<string, number>;
  loginAttemptsMap: Map<string, { count: number; lockedUntil: number }>;
  kickedCooldownMap: Map<string, number>;
  bannedUsers: Set<string>;
  bannedIps: Set<string>;
  bannedRecords: Map<string, BannedRecord>;
  bannedDeviceFingerprints: Set<string>;
  jailedUsernames: Set<string>;
  jailedIps: Set<string>;
  ipToAccountsMap: Map<string, Set<string>>;
  ipToDeviceMap: Map<string, string>;
  ipToCountryMap: Map<string, string>;
  ipToFingerprintMap: Map<string, string>;
  fingerprintToAccountsMap: Map<string, Set<string>>;
  pendingAwayTimers: Map<string, NodeJS.Timeout>;
  pendingMicGraceTimers: Map<string, NodeJS.Timeout>;
  pendingClosingTimers?: Map<string, NodeJS.Timeout>;
  offlinePrivateMessages: Map<string, PrivateMessage[]>;
  chatHistory: StoredMessage[];
  chatRooms: ChatRoom[];
  filterAlerts: FilterAlert[];
  flagToCodeMap: Record<string, string>;
  rolePermissions: Record<string, RolePermissions>;
  getServerSecurity: () => ServerSecuritySettings;
  getGeneralWelcomeSettings: () => GeneralWelcomeSettings;
  getRolesConfig: () => RoleDefinition[];
  isSupremeHassan: (userOrRole?: { role?: string } | string | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  getRegisteredMemberByDisplayName: (displayName?: string) => { key: string; member: RegisteredMemberInfo } | null;
  isBotUsername: (username: string) => boolean;
  onBotJoinedRoom: (user: ConnectedUser, roomId: string) => void;
  sanitizeText: (str?: string | null) => string;
  isAdminClaimRequired: () => boolean;
  getEnvAdminPassword: () => string;
  verifyPassword: (plainPassword: string, storedHashOrPlain: string) => boolean;
  hashPassword: (plainPassword: string) => string;
  isBannableIp: (ip?: string | null) => boolean;
  parseDeviceInfo: (ua?: string) => string;
  cleanExpiredBans: () => boolean;
  getAllBanRecordIps: (r: BannedRecord) => string[];
  getAllRecordFingerprints: (r: BannedRecord) => string[];
  recordBanBypassAttempt: (matchedRecord: BannedRecord | undefined, clientIp?: string, incomingFp?: string, usernameLower?: string) => void;
  findRoomDefinition: (roomInput?: string) => ChatRoom | undefined;
  getRoomSettings: (room: string) => RoomSettings;
  assignOrGetFlagNumber: (username: string, rawFlag?: string) => number;
  recordMemberAuditConnection: (username: string, clientIp: string, deviceInfo: string, flag: string, fingerprint?: string) => void;
  getDefaultStatusByRole: (role?: string) => string;
  getMemberTokenVersion: (username?: string) => number;
  bumpMemberTokenVersion: (username?: string) => number;
  signSessionToken: (username: string, tokenVersion?: number) => string;
  findActiveMuteMatch: (username?: string, clientIp?: string, rawFp?: unknown) => ActiveMuteMatchResult;
  syncMuteRecordOnReentry: (username: string, clientIp: string, incomingFp: string, match: ActiveMuteMatchResult) => void;
  pruneExpiredMemberPerks: (member: RegisteredMemberInfo, liveUser?: ConnectedUser) => { changed: boolean };
  evaluateWaitingRoomEntry: (opts: {
    username: string;
    role: string;
    loginType: 'member' | 'register' | 'visitor';
    isUserJailed: boolean;
    isRoomSwitchOnly: boolean;
    clientIp: string;
    incomingFp?: string;
  }) => { required: boolean; reason: string };
  getDefaultEngagement: () => MemberEngagement;
  registerActiveSession: (sess: UserSession, opts?: { skipClusterSync?: boolean }) => void;
  recordRecentLogin: (entry: RecentLoginEntry) => void;
  toPublicConnectedUser: (user: ConnectedUser, opts?: { includePii?: boolean }) => ConnectedUser;
  issueCookieGrant: (sessionToken: string, username: string) => string;
  scheduleWaitingRoomAutoApprove: (username: string) => void;
  emitRoomContextSync: (targetSocket: Socket, roomId: string) => void;
  emitRecentRoomHistoryToSocket: (
    targetSocket: Socket,
    roomId: string,
    viewer?: Pick<ConnectedUser, 'role'> | null,
    options?: { isRestore?: boolean; limit?: number }
  ) => void;
  deliverPendingWarningsToSocket: (targetSocket: Socket, username: string) => void;
  releaseUserMic: (user: ConnectedUser, roomId?: string) => number | null;
  cleanupUserLiveState: (socketId: string, onlyRoom?: string, usernameHint?: string) => void;
  getCurrentTimeString: () => string;
  publishRoomChatUpsert: (msg: StoredMessage) => void;
  pruneRoomChatHistory: (roomId?: string) => void;
  checkHttpRateLimitAsync: (bucket: string, key: string, maxRequests: number, windowMs: number) => Promise<boolean>;
  saveBans: () => void;
  saveMembers: () => void;
  saveSessionRevocations: (immediate?: boolean) => void;
  persistActiveSessions: () => void;
  saveOfflinePrivateMessages: (opts?: { usernameLower?: string; skipClusterSync?: boolean }) => void;
  saveHistory: (opts?: { skipClusterSync?: boolean }) => void;
  broadcastRoomUsers: (room: string) => void;
  sendRoomUsersSnapshot: (targetSocket: Socket, room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: ConnectedUser, excludeSocketId?: string) => void;
  broadcastWaitingRoomToStaff: () => void;
  broadcastAllUsers: () => void;
  broadcastAllRegisteredMembers: () => void;
  emitRegisteredMemberDelta: (type: 'upsert' | 'delete', targetUsername: string) => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) => void;
  broadcastRoomsUpdate: () => void;
  broadcastActiveSessionsUpdate: (affectedUsername?: string) => void;
  logMonitorEvent: (
    type: MonitorEvent['type'],
    description: string,
    actor: string,
    target?: string
  ) => void;
  getMessageRetentionLimits: () => MessageRetentionLimits;
}

export function attachRoomEntryAndSwitchHandlers(
  socket: Socket,
  deps: RoomEntryAndSwitchDeps
): void {
  const {
    io,
    clientIp,
    detectedRealFlag,
    WAITING_ROOM_ID,
    users,
    registeredMembers,
    activeSessions,
    usernameToSessionMap,
    revokedSessionTokens,
    loginAttemptsMap,
    kickedCooldownMap,
    bannedUsers,
    bannedIps,
    bannedRecords,
    bannedDeviceFingerprints,
    jailedUsernames,
    jailedIps,
    ipToAccountsMap,
    ipToDeviceMap,
    ipToCountryMap,
    ipToFingerprintMap,
    fingerprintToAccountsMap,
    pendingAwayTimers,
    pendingMicGraceTimers,
    pendingClosingTimers,
    offlinePrivateMessages,
    chatHistory,
    chatRooms,
    filterAlerts,
    flagToCodeMap,
    rolePermissions,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    getRegisteredMemberByDisplayName,
    isBotUsername,
    onBotJoinedRoom,
    sanitizeText,
    isAdminClaimRequired,
    getEnvAdminPassword,
    verifyPassword,
    hashPassword,
    isBannableIp,
    parseDeviceInfo,
    cleanExpiredBans,
    getAllBanRecordIps,
    getAllRecordFingerprints,
    recordBanBypassAttempt,
    findRoomDefinition,
    getRoomSettings,
    assignOrGetFlagNumber,
    recordMemberAuditConnection,
    getDefaultStatusByRole,
    getMemberTokenVersion,
    bumpMemberTokenVersion,
    signSessionToken,
    findActiveMuteMatch,
    syncMuteRecordOnReentry,
    pruneExpiredMemberPerks,
    evaluateWaitingRoomEntry,
    getDefaultEngagement,
    registerActiveSession,
    recordRecentLogin,
    toPublicConnectedUser,
    issueCookieGrant,
    scheduleWaitingRoomAutoApprove,
    emitRoomContextSync,
    emitRecentRoomHistoryToSocket,
    deliverPendingWarningsToSocket,
    releaseUserMic,
    cleanupUserLiveState,
    getCurrentTimeString,
    publishRoomChatUpsert,
    pruneRoomChatHistory,
    checkHttpRateLimitAsync,
    saveBans,
    saveMembers,
    saveSessionRevocations,
    persistActiveSessions,
    saveOfflinePrivateMessages,
    saveHistory,
    sendRoomUsersSnapshot,
    emitRoomPresenceDelta,
    broadcastWaitingRoomToStaff,
    emitRegisteredMemberDelta,
    emitPresenceDelta,
    broadcastRoomsUpdate,
    broadcastActiveSessionsUpdate,
    logMonitorEvent
  } = deps;

  const countActiveRoomOccupants = (
    roomDefOrId: Pick<ChatRoom, 'id' | 'name'> | string,
    excludeUsernameLower?: string
  ): number => {
    const idLower = (typeof roomDefOrId === 'string' ? roomDefOrId : roomDefOrId.id).trim().toLowerCase();
    const nameLower = typeof roomDefOrId === 'string' ? '' : roomDefOrId.name.trim().toLowerCase();
    if (!idLower || idLower === 'خارج الغرف') return 0;
    const seenKeys = new Set<string>();
    const allLive = [
      ...users,
      ...(sharedClusterStore.getStatus().redisConnected ? sharedClusterStore.getRemotePresenceUsers<ConnectedUser>() : [])
    ];
    let total = 0;
    for (const u of allLive) {
      if (!u || u.presenceState === 'offline') continue;
      const key = String(u.id || u.username || '').trim().toLowerCase();
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (excludeUsernameLower && String(u.username || '').trim().toLowerCase() === excludeUsernameLower) continue;
      const uRoom = (u.room || '').trim().toLowerCase();
      if (uRoom === idLower || (nameLower && uRoom === nameLower)) {
        total += 1;
      }
    }
    return total;
  };

  socket.on('joinRoom', async ({
    username,
    room,
    loginType,
    password,
    roomPassword,
    flag,
    statusQuote,
    deviceFingerprint,
    isGhost,
    isIncognito
  }: {
    username: string;
    room?: string;
    loginType?: string;
    password?: string;
    roomPassword?: string;
    flag?: string;
    statusQuote?: string;
    deviceFingerprint?: string;
    isGhost?: boolean;
    isIncognito?: boolean;
  }) => {
    const serverSecurity = deps.getServerSecurity();
    const generalWelcomeSettings = deps.getGeneralWelcomeSettings();
    const rolesConfig = deps.getRolesConfig();

    const cleanUsername = sanitizeText(username);
    const rawTargetRoom = sanitizeText(room) || 'الغرفة العامة';
    const normalizedLoginType: 'member' | 'register' | 'visitor' =
      loginType === 'member' || loginType === 'register' || loginType === 'visitor'
        ? loginType
        : 'visitor';

    if (!cleanUsername) {
      socket.emit('loginError', 'يرجى إدخال اسم مستخدم صالح.');
      return;
    }

    const reservedNames = new Set(['hassan', 'النظام الأمني', 'إدارة حسان برو', 'نظام الهدايا', 'نظام المايكات', 'نظام الجوائز والمسابقات']);
    const lowerCleanName = cleanUsername.toLowerCase();
    if (normalizedLoginType !== 'member') {
      if (lowerCleanName === 'admin' || reservedNames.has(lowerCleanName) || isBotUsername(cleanUsername)) {
        socket.emit('loginError', 'هذا الاسم محجوز للنظام، يرجى اختيار اسم آخر.');
        return;
      }
    }

    let isVerifiedSupremeHassanLogin = false;
    const preLiveSession = users.find((u) => u.id === socket.id);
    if (preLiveSession && !loginType && isSupremeHassan(preLiveSession)) {
      isVerifiedSupremeHassanLogin = true;
    } else if (normalizedLoginType === 'member') {
      const supremeCandidate = getRegisteredMember(cleanUsername);
      if (supremeCandidate && isSupremeHassan(supremeCandidate.member.role)) {
        const member = supremeCandidate.member;
        const memberKey = supremeCandidate.key;
        const attemptKey = `${clientIp}_${memberKey.toLowerCase()}`;
        const attempt = loginAttemptsMap.get(attemptKey);
        if (attempt && attempt.lockedUntil > Date.now()) {
          const remainingSeconds = Math.ceil((attempt.lockedUntil - Date.now()) / 1000);
          socket.emit('loginError', `🔒 تم قفل محاولات الدخول مؤقتاً لحماية الحساب. يرجى الانتظار ${remainingSeconds} ثانية.`);
          return;
        }
        if (memberKey.toLowerCase() === 'admin' && isAdminClaimRequired()) {
          socket.emit('loginError', '🔐 حساب الإدارة العليا غير مُعد بعد. يرجى تعيين كلمة المرور الأولية في النموذج أعلاه أولاً.');
          return;
        }
        const envAdminPass = memberKey.toLowerCase() === 'admin' ? getEnvAdminPassword() : '';
        const passwordMatches = envAdminPass
          ? Boolean(password && password.length === envAdminPass.length && crypto.timingSafeEqual(Buffer.from(password, 'utf8'), Buffer.from(envAdminPass, 'utf8')))
          : verifyPassword(password || '', member.password);
        if (!passwordMatches) {
          const currentCount = (attempt?.count || 0) + 1;
          if (currentCount >= 5) {
            loginAttemptsMap.set(attemptKey, { count: currentCount, lockedUntil: Date.now() + 2 * 60 * 1000 });
            socket.emit('loginError', '🔒 تم إدخال كلمة المرور بالخطأ 5 مرات متتالية. تم قفل الحساب مؤقتاً لمدة دقيقتين.');
          } else {
            loginAttemptsMap.set(attemptKey, { count: currentCount, lockedUntil: 0 });
            socket.emit('loginError', `كلمة المرور غير صحيحة. المحاولة (${currentCount} من 5).`);
          }
          return;
        }
        loginAttemptsMap.delete(attemptKey);
        isVerifiedSupremeHassanLogin = true;
      }
    }

    if (!isVerifiedSupremeHassanLogin) {
      const kickUntil = kickedCooldownMap.get(cleanUsername.toLowerCase()) || kickedCooldownMap.get(clientIp);
      if (kickUntil && kickUntil > Date.now()) {
        const remainingSecs = Math.ceil((kickUntil - Date.now()) / 1000);
        socket.emit('loginError', `⚠️ تم طردك مؤقتاً بقرار إداري. يرجى الانتظار ${remainingSecs} ثانية قبل إعادة الدخول.`);
        return;
      }
    }

    cleanExpiredBans();

    const incomingFp = normalizeDeviceFingerprint(deviceFingerprint);

    if (!isVerifiedSupremeHassanLogin) {
      const incomingUid = getPersistentUid(incomingFp);
      const incomingCore = getHardwareCore(incomingFp);
      const incomingCrossHw = getCrossBrowserHwId(incomingFp);
      const coreAccounts = incomingCore ? fingerprintToAccountsMap.get(incomingCore) : undefined;
      const isCoreSharedWithInnocent = coreAccounts
        ? Array.from(coreAccounts).some((acc) => !bannedUsers.has(acc.toLowerCase()))
        : false;
      const crossHwAccounts = incomingCrossHw ? fingerprintToAccountsMap.get(`HW:${incomingCrossHw}`) : undefined;
      const isCrossHwSharedWithInnocent = crossHwAccounts
        ? Array.from(crossHwAccounts).some((acc) => !bannedUsers.has(acc.toLowerCase()))
        : false;

      const nowLoginBanCheck = Date.now();
      const matchedRecord = Array.from(bannedRecords.values()).find((r) => {
        const ipStillActive = !r.ipExpiresAt || r.ipExpiresAt > nowLoginBanCheck;
        if ((ipStillActive && (r.ip === clientIp || getAllBanRecordIps(r).includes(clientIp))) || r.username.toLowerCase() === cleanUsername.toLowerCase())
          return true;
        if (!incomingFp) return false;
        const recFps = getAllRecordFingerprints(r);
        return recFps.some(
          (rfp) =>
            rfp === incomingFp ||
            (incomingUid && getPersistentUid(rfp) === incomingUid) ||
            (!isCoreSharedWithInnocent && incomingCore && getHardwareCore(rfp) === incomingCore) ||
            (!isCrossHwSharedWithInnocent && incomingCrossHw && getCrossBrowserHwId(rfp) === incomingCrossHw) ||
            areFingerprintsFromSameDevice(incomingFp, rfp).match
        );
      });

      if (!matchedRecord && incomingCrossHw && isCrossHwSharedWithInnocent) {
        const suspectedBanned = Array.from(bannedRecords.values()).find((r) =>
          getAllRecordFingerprints(r).some((rfp) => getCrossBrowserHwId(rfp) === incomingCrossHw)
        );
        if (suspectedBanned) {
          logMonitorEvent(
            'security',
            `⚠️ تنبيه تطابق عتاد عبر متصفح/IP مختلف: [${cleanUsername}] يطابق عتاد العضو المحظور [${suspectedBanned.username}]`,
            cleanUsername,
            suspectedBanned.username
          );
        }
      }

      if (matchedRecord) {
        if (matchedRecord.expiresAt && matchedRecord.expiresAt > Date.now()) {
          const remainingMinutes = Math.ceil((matchedRecord.expiresAt - Date.now()) / 60000);
          const timeLabel =
            remainingMinutes >= 60
              ? `${Math.floor(remainingMinutes / 60)} ساعة و ${remainingMinutes % 60} دقيقة`
              : `${remainingMinutes} دقيقة`;
          socket.emit('loginError', `🚫 تم حظر جهازك وشبكتك مؤقتاً لتكرار مخالفات الفلتر. يتبقى على انتهاء الحظر: ${timeLabel}.`);
          return;
        }
        if (!matchedRecord.expiresAt) {
          recordBanBypassAttempt(matchedRecord, clientIp, incomingFp);
          saveBans();
          if (matchedRecord.ip && matchedRecord.ip !== clientIp) {
            logMonitorEvent(
              'ban',
              `🛡️ إحباط محاولة تخطي الحظر عبر VPN/تغيير IP: الجهاز المحظور [${matchedRecord.username}] حاول الدخول باسم [${cleanUsername}] من IP جديد [${clientIp}]`,
              'النظام الأمني',
              cleanUsername
            );
          }
          socket.emit(
            'loginError',
            `🚫 تم حظر جهازك نهائياً من دخول حسان برو بقرار إداري صارم (تم التعرف على بصمة الجهاز حتى مع تغيير الـ IP أو استخدام VPN). (السبب: ${matchedRecord.reason})`
          );
          return;
        }
      }

      const isIpBanned =
        bannedIps.has(clientIp) &&
        Array.from(bannedRecords.values()).some(
          (r) => (!r.ipExpiresAt || r.ipExpiresAt > nowLoginBanCheck) && (r.ip === clientIp || getAllBanRecordIps(r).includes(clientIp))
        );
      const isNameBanned = bannedUsers.has(cleanUsername.toLowerCase());
      const accountsForIp = ipToAccountsMap.get(clientIp);
      const isIpAssociatedWithBanned = isIpBanned && accountsForIp ? Array.from(accountsForIp).some((acc) => bannedUsers.has(acc.toLowerCase())) : false;
      const isFpBanned = Boolean(
        (incomingFp && bannedDeviceFingerprints.has(incomingFp)) ||
          (incomingUid && bannedDeviceFingerprints.has(`UID:${incomingUid}`)) ||
          (!isCoreSharedWithInnocent && incomingCore && bannedDeviceFingerprints.has(incomingCore)) ||
          (!isCrossHwSharedWithInnocent && incomingCrossHw && bannedDeviceFingerprints.has(`HW:${incomingCrossHw}`))
      );
      const accountsForFp =
        (incomingFp ? fingerprintToAccountsMap.get(incomingFp) : undefined) ||
        (incomingUid ? fingerprintToAccountsMap.get(`UID:${incomingUid}`) : undefined) ||
        (!isCoreSharedWithInnocent && incomingCore ? fingerprintToAccountsMap.get(incomingCore) : undefined);
      const isFpAssociatedWithBanned = accountsForFp ? Array.from(accountsForFp).some((acc) => bannedUsers.has(acc.toLowerCase())) : false;

      if (isIpBanned || isNameBanned || isIpAssociatedWithBanned || isFpBanned || isFpAssociatedWithBanned) {
        recordBanBypassAttempt(undefined, clientIp, incomingFp, cleanUsername.toLowerCase());
        saveBans();
        socket.emit('loginError', '🚫 تم حظر جهازك نهائياً من دخول حسان برو بقرار إداري صارم (تم التعرف على بصمة الجهاز حتى مع تغيير الـ IP أو استخدام VPN).');
        return;
      }
    }

    if (serverSecurity.geoRestrictionEnabled && Array.isArray(serverSecurity.geoRestrictedCountries) && serverSecurity.geoRestrictedCountries.length > 0) {
      const prospectiveRole = getRegisteredMember(cleanUsername)?.member.role || (loginType === 'member' ? 'member' : 'guest');
      if (!isSupremeHassan(prospectiveRole) && prospectiveRole !== 'admin' && prospectiveRole !== 'super') {
        const trustCf = process.env.TRUST_CF_HEADER === 'true';
        const hasVerifiedGeo = Boolean(
          (trustCf && socket.handshake.headers['cf-ray']) ||
            socket.handshake.headers['x-appengine-country'] ||
            trustCf
        );
        const headerCountry = hasVerifiedGeo
          ? (((socket.handshake.headers['cf-ipcountry'] || socket.handshake.headers['x-appengine-country']) as string) || '').toUpperCase()
          : '';
        const flagCountry = flag ? flagToCodeMap[flag] || '' : '';
        const detectedCountry = (headerCountry && headerCountry !== 'XX' && headerCountry !== 'T1' ? headerCountry : '') || flagCountry || '';

        const normalizedRestricted = serverSecurity.geoRestrictedCountries.map((c) => c.toUpperCase());
        const isMatched = normalizedRestricted.includes(detectedCountry) || (flag && normalizedRestricted.includes(flag));

        let isBlocked = false;
        if (serverSecurity.geoRestrictionMode === 'blacklist') {
          if (isMatched) isBlocked = true;
        } else if (serverSecurity.geoRestrictionMode === 'whitelist') {
          if (!isMatched) isBlocked = true;
        }

        if (isBlocked) {
          const blockedMsg = serverSecurity.geoBlockedCustomMessage || '🚫 نعتذر، الدخول غير متاح حالياً من منطقتك الجغرافية وفقاً لسياسة الأمان المتبعة في الدردشة.';
          socket.emit('loginError', blockedMsg);
          logMonitorEvent('security', `محاولة دخول مرفوضة بداعي التقييد الجغرافي [${cleanUsername}] من دولة [${detectedCountry || flag || 'غير معروفة'}]`, 'النظام الأمني');
          return;
        }
      }
    }

    const isUserJailed =
      jailedUsernames.has(cleanUsername.toLowerCase()) ||
      jailedIps.has(clientIp) ||
      Boolean(getRegisteredMember(cleanUsername)?.member.isJailed);

    const requestedRoomDef = findRoomDefinition(rawTargetRoom);
    if (!isUserJailed && room && !requestedRoomDef) {
      socket.emit('loginError', 'الغرفة المطلوبة غير موجودة.');
      return;
    }
    const targetRoom = requestedRoomDef?.id || 'الغرفة العامة';

    const liveSession = users.find((u) => u.id === socket.id);
    if (liveSession && (liveSession.isJailed || liveSession.room === 'سجن حسان برو' || isUserJailed)) {
      if (targetRoom !== 'سجن حسان برو') {
        socket.emit('systemAlert', '🚔 لا يمكنك مغادرة غرفة السجن! أنت محتجز وموقوف بقرار إداري ولا يمكنك الخروج إلا بإفراج رسمي من الإدارة.');
        return;
      }
    }

    let finalTargetRoom = targetRoom;
    if (isUserJailed) {
      finalTargetRoom = 'سجن حسان برو';
    }

    if (serverSecurity.emergencyLockdown) {
      const prospectiveRole = getRegisteredMember(cleanUsername)?.member.role || (loginType === 'member' ? 'member' : 'guest');
      if (!isSupremeHassan(prospectiveRole) && prospectiveRole !== 'admin' && prospectiveRole !== 'super') {
        socket.emit('loginError', '🔒 وضع الطوارئ الإداري (Emergency Lockdown) مفعل حالياً. الدخول محصور بالإدارة والمشرفين.');
        return;
      }
    }

    if (!serverSecurity.guestsAllowed && normalizedLoginType === 'visitor') {
      socket.emit('loginError', 'عفواً، تم إيقاف دخول الزوار مؤقتاً بقرار إداري. يرجى تسجيل عضوية أو الدخول بحساب مسجل.');
      return;
    }

    if (normalizedLoginType === 'member') {
      const regRes = getRegisteredMember(cleanUsername);
      if (!regRes) {
        const byDisplay = getRegisteredMemberByDisplayName(cleanUsername);
        if (byDisplay) {
          socket.emit('loginError', 'هذا اسم الزخرفة وليس الاسم الأصلي! يجب تسجيل الدخول بالاسم الأصلي الذي سجلت به العضوية أول مرة.');
          return;
        }
        socket.emit('loginError', 'اسم العضوية غير مسجل. يمكنك الدخول كزائر أو تسجيل عضوية جديدة.');
        return;
      }
      const member = regRes.member;
      const memberKey = regRes.key;

      if (!isVerifiedSupremeHassanLogin) {
        const attemptKey = `${clientIp}_${memberKey.toLowerCase()}`;
        const attempt = loginAttemptsMap.get(attemptKey);
        if (attempt && attempt.lockedUntil > Date.now()) {
          const remainingSeconds = Math.ceil((attempt.lockedUntil - Date.now()) / 1000);
          socket.emit('loginError', `🔒 تم قفل محاولات الدخول مؤقتاً لحماية الحساب. يرجى الانتظار ${remainingSeconds} ثانية.`);
          return;
        }

        if (memberKey.toLowerCase() === 'admin' && isAdminClaimRequired()) {
          socket.emit('loginError', '🔐 حساب الإدارة العليا غير مُعد بعد. يرجى تعيين كلمة المرور الأولية في النموذج أعلاه أولاً.');
          return;
        }

        const envAdminPass = memberKey.toLowerCase() === 'admin' ? getEnvAdminPassword() : '';
        const passwordMatches = envAdminPass
          ? Boolean(password && password.length === envAdminPass.length && crypto.timingSafeEqual(Buffer.from(password, 'utf8'), Buffer.from(envAdminPass, 'utf8')))
          : verifyPassword(password || '', member.password);

        if (!passwordMatches) {
          const currentCount = (attempt?.count || 0) + 1;
          if (currentCount >= 5) {
            loginAttemptsMap.set(attemptKey, { count: currentCount, lockedUntil: Date.now() + 2 * 60 * 1000 });
            socket.emit('loginError', '🔒 تم إدخال كلمة المرور بالخطأ 5 مرات متتالية. تم قفل الحساب مؤقتاً لمدة دقيقتين.');
          } else {
            loginAttemptsMap.set(attemptKey, { count: currentCount, lockedUntil: 0 });
            socket.emit('loginError', `كلمة المرور غير صحيحة. المحاولة (${currentCount} من 5).`);
          }
          return;
        }
        loginAttemptsMap.delete(attemptKey);
      }

      if (typeof member.password === 'string' && !member.password.startsWith('$2a$') && !member.password.startsWith('$2b$')) {
        if (password) {
          member.password = hashPassword(password);
        }
      }
      member.ipAddress = clientIp;
      if (isBannableIp(clientIp)) {
        member.ipHistory = pushBoundedUniqueHistory(member.ipHistory, clientIp, RETENTION_HARD_CAPS.IP_HISTORY_CAP);
      } else if (!Array.isArray(member.ipHistory)) {
        member.ipHistory = [];
      }
      if (incomingFp) {
        member.deviceFingerprint = incomingFp;
        member.fingerprintHistory = pushBoundedUniqueHistory(
          member.fingerprintHistory,
          incomingFp,
          RETENTION_HARD_CAPS.FINGERPRINT_HISTORY_CAP
        );
      }
      member.deviceInfo = parseDeviceInfo(socket.handshake.headers['user-agent'] as string);
      member.lastSeen = Date.now();
      if (isUserJailed) member.isJailed = true;
      saveMembers();
    } else if (normalizedLoginType === 'register') {
      if (!password || String(password).trim().length < 6) {
        socket.emit('loginError', 'يجب إدخال كلمة مرور لا تقل عن 6 أحرف أو أرقام لتسجيل عضوية جديدة.');
        return;
      }
      const existing = getRegisteredMember(cleanUsername);
      if (existing) {
        socket.emit('loginError', 'هذا الاسم مسجل مسبقاً، يرجى اختيار اسم عضوية آخر.');
        return;
      }
      const existingDisplay = getRegisteredMemberByDisplayName(cleanUsername);
      if (existingDisplay) {
        socket.emit('loginError', 'هذا الاسم مستخدم حالياً كاسم زخرفة لعضو آخر، يرجى اختيار اسم عضوية آخر.');
        return;
      }
      registeredMembers[cleanUsername] = {
        password: hashPassword(String(password).trim()),
        originalUsername: cleanUsername,
        registeredAt: Date.now(),
        displayName: cleanUsername,
        role: 'member',
        flag: detectedRealFlag || flag || '🇾🇪',
        statusQuote: (() => {
          const cleanQuote = statusQuote ? sanitizeText(String(statusQuote)).slice(0, 150) : '';
          return cleanQuote && cleanQuote !== 'عضو جديد' && cleanQuote !== '..' ? cleanQuote : 'عضو معتمد في حسان برو';
        })(),
        likes: 500,
        points: 10000,
        ipAddress: clientIp,
        ipHistory: isBannableIp(clientIp) ? [clientIp] : [],
        deviceInfo: parseDeviceInfo(socket.handshake.headers['user-agent'] as string),
        deviceHistory: [parseDeviceInfo(socket.handshake.headers['user-agent'] as string)],
        deviceFingerprint: incomingFp || undefined,
        fingerprintHistory: incomingFp ? [incomingFp] : [],
        lastSeen: Date.now(),
        isJailed: isUserJailed
      };
      saveMembers();
      emitRegisteredMemberDelta('upsert', cleanUsername);
    } else if (normalizedLoginType === 'visitor') {
      const existingVisitor = getRegisteredMember(cleanUsername);
      if (existingVisitor && existingVisitor.member.role !== 'guest') {
        socket.emit('loginError', 'هذا الاسم مسجل لعضوية خاصة بكلمة مرور. يرجى تسجيل الدخول من تبويب [دخول الاعضاء].');
        return;
      }
      if (existingVisitor) {
        const activeOtherGuest = users.find(
          (u) => !u.isBot && u.username.toLowerCase() === cleanUsername.toLowerCase() && u.id !== socket.id
        );
        const storedGuestFp = existingVisitor.member.deviceFingerprint;
        const isSameDeviceGuest = Boolean(incomingFp && storedGuestFp && incomingFp === storedGuestFp);
        if (activeOtherGuest && !isSameDeviceGuest) {
          socket.emit('loginError', 'هذا الاسم مستخدم حالياً من قِبل زائر متصل. يرجى اختيار اسم آخر أو الانتظار.');
          return;
        }
      }
      if (!existingVisitor) {
        registeredMembers[cleanUsername] = {
          password: hashPassword(crypto.randomBytes(16).toString('hex')),
          originalUsername: cleanUsername,
          registeredAt: Date.now(),
          displayName: cleanUsername,
          role: 'guest',
          flag: detectedRealFlag || flag || '🇾🇪',
          statusQuote: 'زائر',
          likes: 100,
          points: 500,
          ipAddress: clientIp,
          ipHistory: isBannableIp(clientIp) ? [clientIp] : [],
          deviceInfo: parseDeviceInfo(socket.handshake.headers['user-agent'] as string),
          deviceHistory: [parseDeviceInfo(socket.handshake.headers['user-agent'] as string)],
          deviceFingerprint: incomingFp || undefined,
          fingerprintHistory: incomingFp ? [incomingFp] : [],
          lastSeen: Date.now(),
          isJailed: isUserJailed
        };
        saveMembers();
        emitRegisteredMemberDelta('upsert', cleanUsername);
      } else {
        existingVisitor.member.ipAddress = clientIp;
        if (isBannableIp(clientIp)) {
          existingVisitor.member.ipHistory = pushBoundedUniqueHistory(
            existingVisitor.member.ipHistory,
            clientIp,
            RETENTION_HARD_CAPS.IP_HISTORY_CAP
          );
        } else if (!Array.isArray(existingVisitor.member.ipHistory)) {
          existingVisitor.member.ipHistory = [];
        }
        if (incomingFp) {
          existingVisitor.member.deviceFingerprint = incomingFp;
          existingVisitor.member.fingerprintHistory = pushBoundedUniqueHistory(
            existingVisitor.member.fingerprintHistory,
            incomingFp,
            RETENTION_HARD_CAPS.FINGERPRINT_HISTORY_CAP
          );
        }
        existingVisitor.member.lastSeen = Date.now();
        saveMembers();
      }
    }

    const isRoomSwitchOnly = Boolean(liveSession && !loginType);
    const preRegRes = getRegisteredMember(cleanUsername);
    const resolvedPreRole = preRegRes?.member.role || (normalizedLoginType === 'visitor' ? 'guest' : 'member');
    const isRoomAdminBypass =
      isSupremeHassan(resolvedPreRole) ||
      resolvedPreRole === 'admin' ||
      getRoleLevel(resolvedPreRole) >= getRoleLevel('admin');
    const isAlreadyInTargetRoom = liveSession?.room === finalTargetRoom;
    const isJailAutoPlacement = finalTargetRoom === 'سجن حسان برو' && isUserJailed;

    if (finalTargetRoom !== 'خارج الغرف' && !isAlreadyInTargetRoom && !isRoomAdminBypass && !isJailAutoPlacement) {
      const requestedRoomCapDef = findRoomDefinition(finalTargetRoom);
      const requestedMax = Number(requestedRoomCapDef?.maxMembers || 0);
      if (requestedRoomCapDef && requestedMax > 0) {
        const occ = countActiveRoomOccupants(requestedRoomCapDef, cleanUsername.toLowerCase());
        if (occ >= requestedMax) {
          if (isRoomSwitchOnly) {
            socket.emit(
              'systemAlert',
              `🚫 عذراً، غرفة [${requestedRoomCapDef.name}] ممتلئة حالياً (${occ}/${requestedMax} عضو).`
            );
            return;
          }
          const generalRoomDef = findRoomDefinition('الغرفة العامة');
          const generalMax = Number(generalRoomDef?.maxMembers || 0);
          const generalHasSpace =
            requestedRoomCapDef.id !== 'الغرفة العامة' &&
            (!generalRoomDef || generalMax <= 0 || countActiveRoomOccupants(generalRoomDef, cleanUsername.toLowerCase()) < generalMax);
          if (generalHasSpace) {
            finalTargetRoom = 'الغرفة العامة';
            socket.emit(
              'systemAlert',
              `⚠️ غرفة [${requestedRoomCapDef.name}] ممتلئة حالياً (${occ}/${requestedMax} عضو)، تم تحويلك تلقائياً إلى الغرفة العامة.`
            );
          } else {
            finalTargetRoom = 'خارج الغرف';
            socket.emit(
              'systemAlert',
              `⚠️ غرفة [${requestedRoomCapDef.name}] ممتلئة حالياً (${occ}/${requestedMax} عضو)، تم تسجيل دخولك في الردهة (خارج الغرف) لاختيار غرفة متاحة.`
            );
          }
        }
      }
    }

    const targetRoomDef = finalTargetRoom !== 'خارج الغرف' ? chatRooms.find((r) => r.id === finalTargetRoom) : undefined;
    if (targetRoomDef?.isPasswordProtected && targetRoomDef.password) {
      if (!isAlreadyInTargetRoom && !isRoomAdminBypass && !isJailAutoPlacement) {
        const passRateKey = `roompw:${targetRoomDef.id}:${clientIp}`;
        if (!(await checkHttpRateLimitAsync('roompw-check', passRateKey, 8, 60_000))) {
          socket.emit('systemAlert', 'تم تجاوز عدد محاولات كلمة مرور الغرفة المسموح بها، يرجى الانتظار دقيقة 🔒');
          return;
        }
        if ((roomPassword || '').trim() !== targetRoomDef.password) {
          socket.emit('systemAlert', `🔒 كلمة المرور غير صحيحة لدخول غرفة [${targetRoomDef.name}].`);
          return;
        }
      }
    }

    const oldSocketIds = new Set<string>();
    users.forEach((u) => {
      if (u.username.toLowerCase() === cleanUsername.toLowerCase() && u.id !== socket.id) {
        oldSocketIds.add(u.id);
      }
    });

    const preservedSessionToken = isRoomSwitchOnly ? liveSession?.sessionToken : undefined;

    for (const [token, sess] of activeSessions.entries()) {
      if (sess.user?.username?.toLowerCase() === cleanUsername.toLowerCase()) {
        if (isRoomSwitchOnly && preservedSessionToken && token === preservedSessionToken) {
          continue;
        }
        if (sess.currentSocketId && sess.currentSocketId !== socket.id) {
          oldSocketIds.add(sess.currentSocketId);
        }
        sess.isExplicitlyLoggedOut = true;
        activeSessions.delete(token);
        revokedSessionTokens.set(token, Date.now() + 7 * 24 * 60 * 60 * 1000);
      }
    }
    if (!isRoomSwitchOnly) {
      usernameToSessionMap.delete(cleanUsername.toLowerCase());
      saveSessionRevocations();
    }

    const cleanLower = cleanUsername.toLowerCase();
    if (pendingAwayTimers.has(cleanLower)) {
      clearTimeout(pendingAwayTimers.get(cleanLower)!);
      pendingAwayTimers.delete(cleanLower);
    }
    if (pendingMicGraceTimers.has(cleanLower)) {
      clearTimeout(pendingMicGraceTimers.get(cleanLower)!);
      pendingMicGraceTimers.delete(cleanLower);
    }
    if (pendingClosingTimers?.has(cleanLower)) {
      clearTimeout(pendingClosingTimers.get(cleanLower)!);
      pendingClosingTimers.delete(cleanLower);
    }

    // Clean up old user presence/mic/live state & splice from users BEFORE disconnecting oldSocket,
    // and mark __explicitTermination so disconnect handler never re-creates grace timers for the active login.
    users.forEach((u) => {
      if (u.username.toLowerCase() === cleanLower && u.id !== socket.id) {
        cleanupUserLiveState(u.id);
        if (u.micSlot !== null || u.isVoice) {
          releaseUserMic(u, u.room);
        }
      }
    });

    for (let i = users.length - 1; i >= 0; i--) {
      if (users[i].username.toLowerCase() === cleanLower && users[i].id !== socket.id) {
        const removed = users.splice(i, 1)[0];
        emitRoomPresenceDelta(removed.room, 'leave', removed, socket.id);
      }
    }

    oldSocketIds.forEach((oldId) => {
      const oldSocket = io.sockets.sockets.get(oldId) as (Socket & { __explicitTermination?: boolean }) | undefined;
      if (oldSocket) {
        oldSocket.__explicitTermination = true;
        oldSocket.emit('forceLogout', {
          reason: 'duplicate_login',
          message: '⚠️ تم تسجيل الدخول إلى حسابك من متصفح أو جهاز آخر. تم إنهاء هذه الجلسة تلقائياً واعتماد الجلسة الجديدة.'
        });
        try {
          oldSocket.disconnect(true);
        } catch {}
      }
    });

    let previousRoom: string | null = null;
    let previousIsGhost = false;
    const existingIndex = users.findIndex((u) => u.id === socket.id);
    if (existingIndex !== -1) {
      const old = users.splice(existingIndex, 1)[0];
      previousRoom = old.room;
      previousIsGhost = Boolean(old.isGhost);
      if (old.micSlot !== null || old.isVoice) {
        releaseUserMic(old, old.room);
      }
      if (old.room !== finalTargetRoom) {
        cleanupUserLiveState(socket.id, old.room);
      }
      socket.leave(old.room);
      if (old.room && old.room !== 'خارج الغرف' && old.room !== finalTargetRoom) {
        emitRoomPresenceDelta(old.room, 'leave', old, socket.id);
      }
    }

    const regResult = getRegisteredMember(cleanUsername);
    const reg = regResult?.member;
    const resolvedUsername = regResult?.key || cleanUsername;
    const realFlag = detectedRealFlag || flag || reg?.flag || '🇾🇪';
    const assignedFlagNumber = assignOrGetFlagNumber(resolvedUsername, realFlag);
    const clientUserAgent = (socket.handshake.headers['user-agent'] as string) || '';
    const clientDevice = parseDeviceInfo(clientUserAgent);

    if (!ipToAccountsMap.has(clientIp)) {
      ipToAccountsMap.set(clientIp, new Set<string>());
    }
    ipToAccountsMap.get(clientIp)!.add(resolvedUsername);
    ipToDeviceMap.set(clientIp, clientDevice);
    ipToCountryMap.set(clientIp, realFlag);
    const clientFingerprint = incomingFp || reg?.deviceFingerprint || `FP-${clientIp.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || 'STD'}`;
    ipToFingerprintMap.set(clientIp, clientFingerprint);

    recordMemberAuditConnection(resolvedUsername, clientIp, clientDevice, realFlag, clientFingerprint);

    if (reg) {
      reg.deviceFingerprint = clientFingerprint;
      reg.flag = realFlag;
      reg.flagNumber = assignedFlagNumber;
      if (!reg.flagNumbersByFlag) reg.flagNumbersByFlag = {};
      reg.flagNumbersByFlag[realFlag] = assignedFlagNumber;
      if (typeof isIncognito === 'boolean') reg.isIncognito = isIncognito;
      saveMembers();
    }

    const userRole = reg?.role || (normalizedLoginType === 'visitor' ? 'guest' : 'member');
    let userQuote: string;
    if (reg?.statusQuote && reg.statusQuote.trim() && reg.statusQuote.trim() !== 'عضو جديد' && reg.statusQuote.trim() !== '..') {
      userQuote = reg.statusQuote.trim();
    } else if (statusQuote && statusQuote.trim() && statusQuote.trim() !== 'عضو جديد' && statusQuote.trim() !== '..') {
      userQuote = sanitizeText(statusQuote.trim()).slice(0, 150);
    } else {
      userQuote = getDefaultStatusByRole(userRole);
    }

    const activeTokenVersion = !isRoomSwitchOnly
      ? bumpMemberTokenVersion(resolvedUsername)
      : getMemberTokenVersion(resolvedUsername);
    const userSessionToken = preservedSessionToken || signSessionToken(resolvedUsername, activeTokenVersion);

    const canGhost = Boolean(isSupremeHassan(userRole) || hasPermission(userRole, 'canGhostLogin'));
    const effectiveGhost = isGhost !== undefined ? Boolean(isGhost) : previousIsGhost || Boolean(reg?.isGhost);
    const isGhostUser = Boolean(effectiveGhost && canGhost);
    if (reg && reg.isGhost !== isGhostUser) {
      reg.isGhost = isGhostUser;
      saveMembers();
    }

    const muteMatch = findActiveMuteMatch(resolvedUsername, clientIp, clientFingerprint);
    if (muteMatch.isMuted) {
      syncMuteRecordOnReentry(resolvedUsername, clientIp, clientFingerprint, muteMatch);
    }
    const effJoinTextMuted = Boolean(isUserJailed || muteMatch.muteText);
    const effJoinVoiceMuted = Boolean(isUserJailed || muteMatch.muteVoice);
    const effJoinMuted = Boolean(effJoinTextMuted || effJoinVoiceMuted);

    if (reg && pruneExpiredMemberPerks(reg).changed) {
      saveMembers();
    }

    const waitingEval = evaluateWaitingRoomEntry({
      username: resolvedUsername,
      role: userRole,
      loginType: normalizedLoginType,
      isUserJailed,
      isRoomSwitchOnly,
      clientIp,
      incomingFp
    });
    const enteredWaitingRoom = waitingEval.required;
    const desiredRoomAfterWaiting = finalTargetRoom !== 'خارج الغرف' ? finalTargetRoom : 'الغرفة العامة';
    if (enteredWaitingRoom) {
      finalTargetRoom = WAITING_ROOM_ID;
    }

    const newUser: ConnectedUser = {
      id: socket.id,
      username: resolvedUsername,
      displayName: reg?.displayName || resolvedUsername,
      room: finalTargetRoom,
      ...(enteredWaitingRoom
        ? {
            isInWaitingRoom: true,
            waitingRoomTargetRoom: desiredRoomAfterWaiting,
            waitingRoomReason: waitingEval.reason,
            waitingRoomEnteredAt: Date.now()
          }
        : {}),
      avatarSeed: resolvedUsername,
      avatarUrl: reg?.avatarUrl || undefined,
      avatarFrame: reg?.avatarFrame || undefined,
      statusQuote: userQuote,
      flag: realFlag,
      flagNumber: assignedFlagNumber,
      role: userRole,
      likes: reg ? reg.likes : 500,
      points: reg ? reg.points : 2500,
      honorBadge: reg?.honorBadge || undefined,
      isVoice: false,
      micSlot: null,
      isMuted: effJoinMuted,
      isTextMuted: effJoinTextMuted,
      isVoiceMutedByAdmin: effJoinVoiceMuted,
      isSpeaking: false,
      presenceState: 'online',
      ipAddress: clientIp,
      deviceInfo: clientDevice,
      deviceFingerprint: clientFingerprint,
      isJailed: isUserJailed,
      isGhost: isGhostUser,
      isIncognito: Boolean(isIncognito),
      joinedAt: Date.now(),
      sessionToken: userSessionToken,
      lastActiveTime: Date.now(),
      nameColor: reg?.nameColor || undefined,
      textColor: reg?.textColor || undefined,
      statusColor: reg?.statusColor || undefined,
      nameGradient: reg?.nameGradient || undefined,
      profileBg: reg?.profileBg || reg?.memberBg || undefined,
      memberBg: reg?.memberBg || reg?.profileBg || undefined,
      memberBgAspect: reg?.memberBgAspect || undefined,
      theme: reg?.theme || undefined,
      fontFamily: reg?.fontFamily || undefined,
      fontWeight: reg?.fontWeight || undefined,
      wallpaper: reg?.wallpaper || undefined,
      bubbleStyle: reg?.bubbleStyle || undefined,
      fontSize: reg?.fontSize || undefined,
      uiScalePercent:
        typeof reg?.uiScalePercent === 'number'
          ? Math.max(1, Math.min(100, Math.round(reg.uiScalePercent)))
          : undefined,
      nameBannerUrl: reg?.nameBannerUrl || undefined,
      giftBadges: reg?.giftBadges || undefined,
      isPmDisabled: Boolean(reg?.isPmDisabled || reg?.pmPrivacyMode === 'none'),
      royalEntryEnabled: Boolean(reg?.royalEntryEnabled),
      ...(reg?.pmPrivacyMode ? { pmPrivacyMode: reg.pmPrivacyMode } : {}),
      ...(typeof reg?.hideTypingAndRead === 'boolean' ? { hideTypingAndRead: reg.hideTypingAndRead } : {}),
      ...(typeof reg?.batterySaver === 'boolean' ? { batterySaver: reg.batterySaver } : {}),
      ...(typeof reg?.entranceEffectEnabled === 'boolean' ? { entranceEffectEnabled: reg.entranceEffectEnabled } : {}),
      ...(typeof reg?.liveGiftOverlayEnabled === 'boolean' ? { liveGiftOverlayEnabled: reg.liveGiftOverlayEnabled } : {}),
      engagement: reg?.engagement || getDefaultEngagement()
    };

    registerActiveSession({
      sessionToken: userSessionToken,
      user: newUser,
      currentSocketId: socket.id,
      lastActiveTime: Date.now(),
      isExplicitlyLoggedOut: false,
      tokenVersion: activeTokenVersion
    });
    persistActiveSessions();

    users.unshift(newUser);
    const isRealJoinedRoom = Boolean(finalTargetRoom && finalTargetRoom !== 'خارج الغرف');
    if (isRealJoinedRoom) {
      socket.join(finalTargetRoom);
    }

    if (isGhostUser) {
      logMonitorEvent('join', `دخل ${newUser.username} إلى ${newUser.room} متخفياً (دخول مخفي 👻) (العلم: ${realFlag} - IP: ${clientIp})`, newUser.username);
    } else {
      logMonitorEvent('join', `دخل ${newUser.username} إلى ${newUser.room} (العلم: ${realFlag} - IP: ${clientIp})`, newUser.username);
      if (isRealJoinedRoom) {
        recordRecentLogin({
          username: newUser.username,
          displayName: newUser.displayName || newUser.username,
          avatarUrl: newUser.avatarUrl,
          nameBannerUrl: newUser.nameBannerUrl,
          nameColor: newUser.nameColor,
          nameGradient: newUser.nameGradient,
          statusQuote: newUser.statusQuote,
          statusColor: newUser.statusColor,
          flag: newUser.flag,
          flagNumber: newUser.flagNumber,
          room: newUser.room,
          role: newUser.role,
          timestamp: Date.now(),
          time: getCurrentTimeString()
        });
      }
    }

    const publicSelfUser = toPublicConnectedUser(newUser, { includePii: true });
    socket.emit('roomJoined', { user: publicSelfUser });

    const isNewLogin = !previousRoom || Boolean(loginType);
    if (isNewLogin) {
      const cookieGrant = issueCookieGrant(userSessionToken, newUser.username);
      socket.emit('loginSuccess', { user: publicSelfUser, cookieGrant });
    }

    socket.emit('rolesConfigUpdated', rolesConfig);
    socket.emit('rolePermissionsUpdated', rolePermissions);
    socket.emit('userMemberDataSync', {
      ignoredUsers: reg?.ignoredUsers || [],
      starredMessages: reg?.starredMessages || [],
      friends: reg?.friends || [],
      pmPinnedUsers: reg?.pmPinnedUsers || [],
      pmMutedUsers: reg?.pmMutedUsers || [],
      pmArchivedUsers: reg?.pmArchivedUsers || [],
      dailyStreak: Number(reg?.dailyStreak) || 0,
      lastDailyRewardDate: String(reg?.lastDailyRewardDate || '')
    });

    if (enteredWaitingRoom) {
      socket.emit('roomUsers', { room: WAITING_ROOM_ID, users: [] });
      socket.emit('currentLiveBroadcast', null);
      socket.emit('roomHistoryMeta', { room: WAITING_ROOM_ID, hasMore: false });
      socket.emit('chatHistory', []);
      socket.emit('waitingRoomEntered', {
        targetRoom: desiredRoomAfterWaiting,
        reason: waitingEval.reason,
        welcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
        enteredAt: newUser.waitingRoomEnteredAt || Date.now()
      });
      scheduleWaitingRoomAutoApprove(newUser.username);
      broadcastWaitingRoomToStaff();
      emitPresenceDelta('join', newUser);
      logMonitorEvent('security', `دخل [${newUser.username}] إلى غرفة الانتظار الذكية (${waitingEval.reason}) — المطلوب: [${desiredRoomAfterWaiting}]`, newUser.username);
      return;
    }

    if (isUserJailed) {
      socket.emit('systemAlert', '🚔 تنبيه: أنت قيد السجن والاحتجاز الإداري في (سجن حسان برو) بموجب قرار إداري صارم. لا يمكنك التحدث أو الكتابة أو مغادرة السجن إلا بقرار الإفراج.');
    } else if (muteMatch.isMuted) {
      socket.emit('forceVoiceMuteState', {
        muted: Boolean(effJoinVoiceMuted || effJoinTextMuted),
        textMuted: effJoinTextMuted,
        voiceMuted: effJoinVoiceMuted,
        by: muteMatch.matchedRecord?.mutedBy || 'النظام الأمني'
      });
      socket.emit(
        'systemAlert',
        effJoinTextMuted
          ? '🔇 تنبيه: أنت خاضع لإسكات إداري مستمر مرتبط بحسابك وبصمة جهازك وعنوان الـ IP حتى عند تغيير الحساب.'
          : '🔇 تنبيه: المايك الصوتي مكتوم عنك بقرار إداري مستمر مرتبط بحسابك وبصمة جهازك.'
      );
    }

    if (isRealJoinedRoom) {
      emitRoomContextSync(socket, finalTargetRoom);

      users
        .filter((u) => u.room === finalTargetRoom && u.isVoice && u.id !== socket.id)
        .forEach((speaker) => {
          io.to(speaker.id).emit('voiceNewListener', {
            id: socket.id,
            username: newUser.username
          });
        });

      emitRecentRoomHistoryToSocket(socket, finalTargetRoom, newUser);
    } else {
      socket.emit('roomUsers', { room: 'خارج الغرف', users: [] });
      socket.emit('currentLiveBroadcast', null);
      socket.emit('roomHistoryMeta', { room: 'خارج الغرف', hasMore: false });
      socket.emit('chatHistory', []);
    }
    socket.emit('profileVisitorsUpdated', reg?.visitors || []);

    const isEphemeralPm = deps.getMessageRetentionLimits().ephemeralPrivateMode !== false;
    if (!isEphemeralPm) {
      const pendingPmList = offlinePrivateMessages.get(resolvedUsername.toLowerCase());
      if (pendingPmList && pendingPmList.length > 0) {
        socket.emit('offlinePrivateMessages', pendingPmList);
        offlinePrivateMessages.delete(resolvedUsername.toLowerCase());
        saveOfflinePrivateMessages({ usernameLower: resolvedUsername.toLowerCase() });
      }
    }

    deliverPendingWarningsToSocket(socket, newUser.username);

    if (isRealJoinedRoom) {
      if (!newUser.isGhost) {
        const entryMessage: StoredMessage = {
          id: `enter-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          room: finalTargetRoom,
          username: newUser.username,
          displayName: newUser.displayName || newUser.username,
          avatarUrl: newUser.avatarUrl,
          nameBannerUrl: newUser.nameBannerUrl,
          flag: newUser.flag,
          badge: `${finalTargetRoom} Room | دخل الى`,
          badgeColor: 'text-amber-400',
          text: `دخل ${newUser.username} إلى ${finalTargetRoom} أهلاً وسهلاً 🦅`,
          time: getCurrentTimeString(),
          timestamp: Date.now()
        };
        chatHistory.push(entryMessage);
        publishRoomChatUpsert(entryMessage);
        pruneRoomChatHistory(finalTargetRoom);
        saveHistory();
        io.to(finalTargetRoom).emit('message', entryMessage);
        if (reg?.royalEntryEnabled ?? newUser.royalEntryEnabled) {
          io.to(finalTargetRoom).emit('vipEntranceEffect', {
            username: newUser.username,
            displayName: newUser.displayName || newUser.username,
            role: newUser.role,
            avatarUrl: newUser.avatarUrl,
            nameGradient: newUser.nameGradient
          });
        }
      }

      const currentRoomObj = chatRooms.find((r) => r.id === finalTargetRoom);
      const roomTitle = currentRoomObj?.name || `${finalTargetRoom} Room`;
      const curRoomSettings = getRoomSettings(finalTargetRoom);

      if (curRoomSettings?.welcomeEnabled !== false && curRoomSettings?.welcomeMessage && curRoomSettings.welcomeMessage.trim()) {
        socket.emit('message', {
          id: `welcome-room-${Date.now()}`,
          room: finalTargetRoom,
          username: roomTitle,
          badge: 'ترحـيـب الغرفة',
          badgeColor: 'text-amber-500',
          text: curRoomSettings.welcomeMessage.trim(),
          time: getCurrentTimeString(),
          timestamp: Date.now()
        });
      }
    }

    if (isNewLogin && generalWelcomeSettings.enabled && generalWelcomeSettings.message && generalWelcomeSettings.message.trim()) {
      socket.emit('message', {
        id: `welcome-gen-${Date.now()}`,
        room: finalTargetRoom,
        username: generalWelcomeSettings.title || 'إدارة حسان برو',
        badge: 'ترحـيـب عام',
        badgeColor: 'text-red-600',
        text: generalWelcomeSettings.message.trim(),
        time: getCurrentTimeString(),
        timestamp: Date.now() + 1
      });
    }

    if (isRealJoinedRoom) {
      sendRoomUsersSnapshot(socket, finalTargetRoom);
      emitRoomPresenceDelta(finalTargetRoom, 'join', newUser, socket.id);
    }

    if (previousRoom && previousRoom !== finalTargetRoom && previousRoom !== 'خارج الغرف') {
      if (!newUser.isGhost && isRealJoinedRoom) {
        const switchLeaveMessage: StoredMessage = {
          id: `leave-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          room: previousRoom,
          username: newUser.username,
          displayName: newUser.displayName || newUser.username,
          avatarUrl: newUser.avatarUrl,
          nameBannerUrl: newUser.nameBannerUrl,
          flag: newUser.flag,
          badge: `${finalTargetRoom} | انتقل إلى`,
          badgeColor: 'text-amber-400',
          text: `غادر ${newUser.username} وانتقل إلى غرفة [${finalTargetRoom}] 🚪`,
          time: getCurrentTimeString(),
          timestamp: Date.now()
        };
        chatHistory.push(switchLeaveMessage);
        publishRoomChatUpsert(switchLeaveMessage);
        pruneRoomChatHistory(previousRoom);
        saveHistory();
        io.to(previousRoom).emit('message', switchLeaveMessage);
      }

      emitRoomPresenceDelta(previousRoom, 'leave', newUser, socket.id);
    }

    emitPresenceDelta(previousRoom ? 'update' : 'join', newUser);
    broadcastRoomsUpdate();
    broadcastActiveSessionsUpdate(newUser.username);

    if (isStaffUser(newUser)) {
      socket.emit('filterAlertsCountUpdated', { count: filterAlerts.length });
    }

    if (isRealJoinedRoom) {
      onBotJoinedRoom(newUser, finalTargetRoom);
    }
  });

  // Switch Room
  socket.on(
    'switchRoom',
    async (
      { room, roomPassword }: { room: string; roomPassword?: string },
      callback?: (res: { ok: boolean; room?: string; error?: string }) => void
    ) => {
      const fail = (errMsg: string) => {
        socket.emit('systemAlert', errMsg);
        if (typeof callback === 'function') callback({ ok: false, error: errMsg });
      };

      const user = users.find((u) => u.id === socket.id);
      if (!user) {
        fail('انتهت جلستك الحالية، يرجى تسجيل الدخول أولاً.');
        return;
      }
      if (user.isInWaitingRoom) {
        fail('⏳ أنت حالياً في غرفة الانتظار الذكية. يرجى انتظار موافقة الإدارة قبل التنقل بين الغرف.');
        return;
      }

      const isUserJailed = Boolean(
        user.isJailed ||
          user.room === 'سجن حسان برو' ||
          jailedUsernames.has(user.username.toLowerCase()) ||
          jailedIps.has(clientIp) ||
          getRegisteredMember(user.username)?.member.isJailed
      );

      const roomDef = findRoomDefinition(room);
      if (!roomDef) {
        fail('الغرفة المطلوبة غير موجودة.');
        return;
      }

      const finalTargetRoom = roomDef.id;
      if (isUserJailed && finalTargetRoom !== 'سجن حسان برو') {
        fail('🚔 لا يمكنك مغادرة غرفة السجن! أنت محتجز وموقوف بقرار إداري ولا يمكنك الخروج إلا بإفراج رسمي من الإدارة.');
        return;
      }

      if (user.room === finalTargetRoom) {
        emitRoomContextSync(socket, finalTargetRoom);
        if (typeof callback === 'function') callback({ ok: true, room: finalTargetRoom });
        return;
      }

      const canBypassRoomRestrictions =
        isSupremeHassan(user) ||
        user.role === 'admin' ||
        getRoleLevel(user.role) >= getRoleLevel('admin') ||
        (finalTargetRoom === 'سجن حسان برو' && isUserJailed);

      if (roomDef.isPasswordProtected && roomDef.password && !canBypassRoomRestrictions) {
        const passRateKey = `roompw:${roomDef.id}:${clientIp}`;
        if (!(await checkHttpRateLimitAsync('roompw-check', passRateKey, 8, 60_000))) {
          fail('تم تجاوز عدد محاولات كلمة مرور الغرفة المسموح بها، يرجى الانتظار دقيقة 🔒');
          return;
        }
        if ((roomPassword || '').trim() !== roomDef.password) {
          fail(`🔒 كلمة المرور غير صحيحة لدخول غرفة [${roomDef.name}].`);
          return;
        }
      }

      const maxCap = Number(roomDef.maxMembers || 0);
      if (maxCap > 0 && !canBypassRoomRestrictions) {
        const currentOccupants = countActiveRoomOccupants(roomDef, user.username.toLowerCase());
        if (currentOccupants >= maxCap) {
          fail(`🚫 عذراً، غرفة [${roomDef.name}] ممتلئة حالياً (${currentOccupants}/${maxCap} عضو).`);
          return;
        }
      }

      const previousRoom = user.room;
      if (user.micSlot !== null || user.isVoice) {
        releaseUserMic(user, previousRoom);
      }
      cleanupUserLiveState(socket.id, previousRoom);

      if (previousRoom && previousRoom !== 'خارج الغرف') {
        socket.leave(previousRoom);
        io.to(previousRoom).emit('userTyping', {
          userId: user.id,
          username: user.username,
          room: previousRoom,
          isTyping: false,
          timestamp: Date.now()
        });
      }

      user.room = finalTargetRoom;
      user.presenceState = user.presenceState || 'online';
      user.lastActiveTime = Date.now();
      for (const sess of activeSessions.values()) {
        if (sess.user && sess.user.username.toLowerCase() === user.username.toLowerCase()) {
          sess.user.room = finalTargetRoom;
          sess.user.micSlot = null;
          sess.user.isVoice = false;
          sess.user.isSpeaking = false;
          sess.user.isSharingMusic = false;
          sess.lastActiveTime = Date.now();
        }
      }
      persistActiveSessions();

      socket.join(finalTargetRoom);

      if (user.isGhost) {
        logMonitorEvent('join', `انتقل ${user.username} إلى ${finalTargetRoom} متخفياً (دخول مخفي 👻)`, user.username);
      } else {
        logMonitorEvent('join', `انتقل ${user.username} من [${previousRoom}] إلى [${finalTargetRoom}]`, user.username);
      }

      socket.emit('roomJoined', { user: toPublicConnectedUser(user, { includePii: true }) });
      emitRoomContextSync(socket, finalTargetRoom);
      emitRecentRoomHistoryToSocket(socket, finalTargetRoom, user);

      users
        .filter((u) => u.room === finalTargetRoom && u.isVoice && u.id !== socket.id)
        .forEach((speaker) => {
          io.to(speaker.id).emit('voiceNewListener', {
            id: socket.id,
            username: user.username
          });
        });

      const displayAlias = user.displayName || user.username;
      if (!user.isGhost) {
        const entryMessage: StoredMessage = {
          id: `enter-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          room: finalTargetRoom,
          username: user.username,
          displayName: displayAlias,
          avatarUrl: user.avatarUrl,
          nameBannerUrl: user.nameBannerUrl,
          flag: user.flag,
          badge: `${finalTargetRoom} Room | دخل الى`,
          badgeColor: 'text-amber-400',
          text: `دخل ${user.username} إلى ${finalTargetRoom} أهلاً وسهلاً 🦅`,
          time: getCurrentTimeString(),
          timestamp: Date.now()
        };
        chatHistory.push(entryMessage);
        publishRoomChatUpsert(entryMessage);
        pruneRoomChatHistory(finalTargetRoom);
        io.to(finalTargetRoom).emit('message', entryMessage);
        const regSwitch = getRegisteredMember(user.username)?.member;
        if (regSwitch?.royalEntryEnabled ?? user.royalEntryEnabled) {
          io.to(finalTargetRoom).emit('vipEntranceEffect', {
            username: user.username,
            displayName: displayAlias,
            role: user.role,
            avatarUrl: user.avatarUrl,
            nameGradient: user.nameGradient
          });
        }
      }

      const curRoomSettings = getRoomSettings(finalTargetRoom);
      if (curRoomSettings?.welcomeEnabled !== false && curRoomSettings?.welcomeMessage && curRoomSettings.welcomeMessage.trim()) {
        socket.emit('message', {
          id: `welcome-room-${Date.now()}`,
          room: finalTargetRoom,
          username: roomDef.name || `${finalTargetRoom} Room`,
          badge: 'ترحـيـب الغرفة',
          badgeColor: 'text-amber-500',
          text: curRoomSettings.welcomeMessage.trim(),
          time: getCurrentTimeString(),
          timestamp: Date.now() + 1
        });
      }

      if (previousRoom && previousRoom !== finalTargetRoom && previousRoom !== 'خارج الغرف') {
        if (!user.isGhost) {
          const switchLeaveMessage: StoredMessage = {
            id: `leave-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            room: previousRoom,
            username: user.username,
            displayName: displayAlias,
            avatarUrl: user.avatarUrl,
            nameBannerUrl: user.nameBannerUrl,
            flag: user.flag,
            badge: `${finalTargetRoom} | انتقل إلى`,
            badgeColor: 'text-amber-400',
            text: `غادر ${user.username} وانتقل إلى غرفة [${finalTargetRoom}] 🚪`,
            time: getCurrentTimeString(),
            timestamp: Date.now()
          };
          chatHistory.push(switchLeaveMessage);
          publishRoomChatUpsert(switchLeaveMessage);
          pruneRoomChatHistory(previousRoom);
          io.to(previousRoom).emit('message', switchLeaveMessage);
        }
        emitRoomPresenceDelta(previousRoom, 'leave', user, socket.id);
      }

      saveHistory();
      sendRoomUsersSnapshot(socket, finalTargetRoom);
      emitRoomPresenceDelta(finalTargetRoom, 'join', user, socket.id);
      emitPresenceDelta('update', user);
      broadcastRoomsUpdate();
      broadcastActiveSessionsUpdate(user.username);
      onBotJoinedRoom(user, finalTargetRoom);

      if (typeof callback === 'function') {
        callback({ ok: true, room: finalTargetRoom });
      }
    }
  );
}
