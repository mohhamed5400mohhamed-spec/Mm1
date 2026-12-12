import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ActiveMuteMatchResult,
  ActivePrivateCallSession,
  AnnotatedSocket,
  BannedRecord,
  ChatRoom,
  ChatShortcut,
  ConnectedUser,
  FilterAlert,
  GeneralWelcomeSettings,
  GlobalAppearance,
  LikesThresholdSettings,
  MembershipDesignCatalog,
  MessageRetentionLimits,
  MonitorEvent,
  PrivateMessage,
  RecentLoginEntry,
  RegisteredMemberInfo,
  RolePermissions,
  RoomLiveBroadcast,
  RoomSettings,
  ServerSecuritySettings,
  StoredMessage,
  UserSession
} from '../../server.ts';
import type { EmblemsConfig } from '../../src/utils/emblemsSystem.ts';
import type { ChatQualitySettings } from '../../src/types/chat.ts';
import type { RoleDefinition } from '../../src/utils/permissions.ts';
import { parseCookies } from '../http/authCookieHelpers.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';
import {
  clearUserRaiseHandEverywhere,
  getRaiseHandQueue
} from '../audio/sfuAdapter.ts';
import { clearVoiceFallbackForUser } from './voiceMicHandlers.ts';
import {
  getCrossBrowserHwId,
  getHardwareCore,
  getPersistentUid,
  normalizeDeviceFingerprint,
  areFingerprintsFromSameDevice
} from '../security/deviceFingerprint.ts';

export interface SessionLifecycleAndShortcutsDeps {
  io: SocketIOServer;
  clientIp: string;
  WAITING_ROOM_ID: string;
  users: ConnectedUser[];
  adminPanelUsers: Map<string, ConnectedUser>;
  activeSessions: Map<string, UserSession>;
  usernameToSessionMap: Map<string, string>;
  revokedSessionTokens: Map<string, number>;
  bannedUsers: Set<string>;
  bannedIps: Set<string>;
  bannedRecords: Map<string, BannedRecord>;
  jailedUsernames: Set<string>;
  jailedIps: Set<string>;
  bannedDeviceFingerprints: Set<string>;
  fingerprintToAccountsMap: Map<string, Set<string>>;
  kickedCooldownMap: Map<string, number>;
  pendingAwayTimers: Map<string, NodeJS.Timeout>;
  pendingMicGraceTimers: Map<string, NodeJS.Timeout>;
  pendingClosingTimers?: Map<string, NodeJS.Timeout>;
  activeLiveBroadcasts: Map<string, RoomLiveBroadcast>;
  activePrivateCalls: Map<string, ActivePrivateCallSession>;
  offlinePrivateMessages: Map<string, PrivateMessage[]>;
  chatHistory: StoredMessage[];
  filterAlerts: FilterAlert[];
  roomSettingsMap: Record<string, RoomSettings>;
  emblemsConfig: EmblemsConfig;
  membershipDesignCatalog: MembershipDesignCatalog;
  rolePermissions: Record<string, RolePermissions>;
  messageRetentionLimits: MessageRetentionLimits;
  getServerSecurity: () => ServerSecuritySettings;
  getGlobalAppearance: () => GlobalAppearance;
  getGeneralWelcomeSettings: () => GeneralWelcomeSettings;
  getLikesSettings: () => LikesThresholdSettings;
  getChatQualitySettings: () => ChatQualitySettings;
  getRolesConfig: () => RoleDefinition[];
  getChatShortcuts: () => ChatShortcut[];
  setChatShortcuts: (next: ChatShortcut[]) => void;
  findSocketUser: (socketId: string) => ConnectedUser | undefined;
  isSupremeHassan: (userOrRole?: { role?: string } | string | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  sanitizeText: (str?: string | null) => string;
  getCurrentTimeString: () => string;
  getMicSlotsForRoom: (room: string) => Array<{ slotNumber: number; user: ConnectedUser | null }>;
  getRoomSettings: (room: string) => RoomSettings;
  findRoomDefinition: (roomInput?: string) => ChatRoom | undefined;
  resolveCanonicalRoomId: (roomInput?: string) => string | null;
  getChatRoomsWithLiveCounts: () => ChatRoom[];
  getRoomStatistics: () => unknown;
  getRecentLogins: () => RecentLoginEntry[];
  getConfigVersionsSnapshot: () => Record<string, string>;
  toPublicConnectedUser: (user: ConnectedUser, opts?: { includePii?: boolean }) => ConnectedUser;
  releaseUserMic: (user: ConnectedUser, roomId?: string) => number | null;
  cleanupUserLiveState: (socketId: string, onlyRoom?: string, usernameHint?: string) => void;
  cleanupWatchTogetherHost: (username?: string, onlyRoom?: string) => void;
  clearWaitingRoomTimer: (username?: string) => void;
  deliverPendingWarningsToSocket: (targetSocket: Socket, username: string) => void;
  emitRoomContextSync: (targetSocket: Socket, roomId: string) => void;
  emitRecentRoomHistoryToSocket: (
    targetSocket: Socket,
    roomId: string,
    viewer?: Pick<ConnectedUser, 'role'> | null,
    options?: { isRestore?: boolean; limit?: number }
  ) => void;
  getRoomDeletedMessageIdsSince: (roomId: string, sinceTs: number) => string[];
  sanitizeRoomMessageForClient: (m: StoredMessage) => StoredMessage;
  pruneExpiredMemberPerks: (member: RegisteredMemberInfo, liveUser?: ConnectedUser) => { changed: boolean };
  assignOrGetFlagNumber: (username: string, rawFlag?: string) => number;
  parseDeviceInfo: (ua?: string) => string;
  getRealClientIp: (sock: Socket) => string;
  recordMemberAuditConnection: (username: string, clientIp: string, deviceInfo: string, flag: string, fingerprint?: string) => void;
  resolveUsernameFromUid: (uid?: string | null) => string | null;
  getOpaqueUserId: (username: string) => string;
  getMemberTokenVersion: (username?: string) => number;
  verifySignedSessionTokenPayload: (token: string, expectedUsername?: string) => { username: string; version: number; iat: number } | null;
  registerActiveSession: (sess: UserSession, opts?: { skipClusterSync?: boolean }) => void;
  revokeUserSessionTokens: (options: {
    sessionToken?: string;
    username?: string;
    bumpVersion?: boolean;
    excludeToken?: string;
  }) => void;
  forceDisconnectUserSessions: (options: {
    username?: string;
    sessionToken?: string;
    excludeToken?: string;
    excludeSocketId?: string;
    event?: 'kickedByAdmin' | 'sessionRestoreFailed' | 'forceLogout';
    reason?: string;
    by?: string;
    bumpVersion?: boolean;
    skipBroadcastSessions?: boolean;
  }) => number;
  broadcastActiveSessionsUpdate: (affectedUsername?: string) => void;
  endActivePrivateCallForUser: (socketId?: string, username?: string, reason?: string) => void;
  cleanExpiredBans: () => boolean;
  getAllBanRecordIps: (r: BannedRecord) => string[];
  getAllRecordFingerprints: (r: BannedRecord) => string[];
  recordBanBypassAttempt: (matchedRecord: BannedRecord | undefined, clientIp?: string, incomingFp?: string, usernameLower?: string) => void;
  findActiveMuteMatch: (username?: string, clientIp?: string, rawFp?: unknown) => ActiveMuteMatchResult;
  syncMuteRecordOnReentry: (username: string, clientIp: string, incomingFp: string, match: ActiveMuteMatchResult) => void;
  pruneRoomChatHistory: (roomId?: string) => void;
  publishRoomChatUpsert: (msg: StoredMessage) => void;
  saveShortcuts: () => void;
  saveHistory: (opts?: { skipClusterSync?: boolean }) => void;
  saveMembers: () => void;
  saveBans: () => void;
  saveSessionRevocations: (immediate?: boolean) => void;
  saveOfflinePrivateMessages: (opts?: { usernameLower?: string; skipClusterSync?: boolean }) => void;
  persistActiveSessions: () => void;
  broadcastRoomMicSlots: (room: string, opts?: { skipClusterSync?: boolean }) => void;
  broadcastRoomUsers: (room: string) => void;
  sendRoomUsersSnapshot: (targetSocket: Socket, room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: ConnectedUser, excludeSocketId?: string) => void;
  broadcastAllUsers: () => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) => void;
  broadcastRoomsUpdate: () => void;
  broadcastWaitingRoomToStaff: () => void;
  logMonitorEvent: (
    type: MonitorEvent['type'],
    description: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachSessionLifecycleAndShortcutsHandlers(
  socket: Socket,
  deps: SessionLifecycleAndShortcutsDeps
): void {
  const {
    io,
    clientIp,
    WAITING_ROOM_ID,
    users,
    adminPanelUsers,
    activeSessions,
    usernameToSessionMap,
    revokedSessionTokens,
    bannedUsers,
    bannedIps,
    bannedRecords,
    jailedUsernames,
    jailedIps,
    bannedDeviceFingerprints,
    fingerprintToAccountsMap,
    kickedCooldownMap,
    pendingAwayTimers,
    pendingMicGraceTimers,
    pendingClosingTimers,
    activeLiveBroadcasts,
    activePrivateCalls,
    offlinePrivateMessages,
    chatHistory,
    filterAlerts,
    roomSettingsMap,
    emblemsConfig,
    membershipDesignCatalog,
    rolePermissions,
    messageRetentionLimits,
    findSocketUser,
    isSupremeHassan,
    isStaffUser,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    getCurrentTimeString,
    getMicSlotsForRoom,
    getRoomSettings,
    findRoomDefinition,
    resolveCanonicalRoomId,
    getChatRoomsWithLiveCounts,
    getRoomStatistics,
    getRecentLogins,
    getConfigVersionsSnapshot,
    toPublicConnectedUser,
    releaseUserMic,
    cleanupUserLiveState,
    cleanupWatchTogetherHost,
    clearWaitingRoomTimer,
    deliverPendingWarningsToSocket,
    emitRoomContextSync,
    emitRecentRoomHistoryToSocket,
    getRoomDeletedMessageIdsSince,
    sanitizeRoomMessageForClient,
    pruneExpiredMemberPerks,
    assignOrGetFlagNumber,
    parseDeviceInfo,
    getRealClientIp,
    recordMemberAuditConnection,
    resolveUsernameFromUid,
    getOpaqueUserId,
    getMemberTokenVersion,
    verifySignedSessionTokenPayload,
    registerActiveSession,
    forceDisconnectUserSessions,
    broadcastActiveSessionsUpdate,
    endActivePrivateCallForUser,
    cleanExpiredBans,
    getAllBanRecordIps,
    getAllRecordFingerprints,
    recordBanBypassAttempt,
    findActiveMuteMatch,
    syncMuteRecordOnReentry,
    pruneRoomChatHistory,
    publishRoomChatUpsert,
    saveShortcuts,
    saveHistory,
    saveMembers,
    saveBans,
    saveSessionRevocations,
    saveOfflinePrivateMessages,
    persistActiveSessions,
    broadcastRoomMicSlots,
    sendRoomUsersSnapshot,
    emitRoomPresenceDelta,
    emitPresenceDelta,
    broadcastRoomsUpdate,
    broadcastWaitingRoomToStaff,
    logMonitorEvent
  } = deps;

  // Leave Room
  socket.on('leaveRoom', ({ room }: { room?: string } = {}) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const isJailed = Boolean(
      user.isJailed ||
        user.room === 'سجن حسان برو' ||
        jailedUsernames.has(user.username.toLowerCase()) ||
        jailedIps.has(clientIp) ||
        getRegisteredMember(user.username)?.member.isJailed
    );
    if (isJailed) {
      socket.emit('systemAlert', '🚔 لا يمكنك مغادرة غرفة السجن! أنت محتجز وموقوف بقرار إداري ولا يمكنك الخروج إلا بإفراج رسمي من الإدارة.');
      return;
    }
    if (user.isInWaitingRoom) {
      socket.emit('systemAlert', '⏳ أنت حالياً في غرفة الانتظار الذكية بانتظار موافقة الإدارة.');
      return;
    }
    const currentRoom = user.room || room || 'الغرفة العامة';
    if (user.micSlot !== null || user.isVoice) {
      releaseUserMic(user, currentRoom);
    }
    cleanupUserLiveState(socket.id, currentRoom);
    socket.emit('currentLiveBroadcast', null);
    if (currentRoom && currentRoom !== 'خارج الغرف') {
      socket.leave(currentRoom);
    }
    user.room = 'خارج الغرف';
    user.presenceState = user.presenceState || 'online';
    user.lastActiveTime = Date.now();
    for (const sess of activeSessions.values()) {
      if (sess.user && sess.user.username.toLowerCase() === user.username.toLowerCase()) {
        sess.user.room = 'خارج الغرف';
        sess.user.presenceState = user.presenceState;
        sess.user.micSlot = null;
        sess.user.isVoice = false;
        sess.lastActiveTime = Date.now();
      }
    }
    persistActiveSessions();
    if (currentRoom && currentRoom !== 'خارج الغرف' && !user.isGhost) {
      const leaveNotice: StoredMessage = {
        id: `leave-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        room: currentRoom,
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        nameBannerUrl: user.nameBannerUrl,
        flag: user.flag,
        badge: 'مغادرة 🚪',
        badgeColor: 'text-amber-400',
        text: `غادر ${user.username} وانتقل إلى بهو الدردشة 🚪`,
        time: getCurrentTimeString(),
        timestamp: Date.now()
      };
      chatHistory.push(leaveNotice);
      publishRoomChatUpsert(leaveNotice);
      pruneRoomChatHistory(currentRoom);
      saveHistory();
      io.to(currentRoom).emit('message', leaveNotice);
    }
    if (currentRoom && currentRoom !== 'خارج الغرف') {
      io.to(currentRoom).emit('userTyping', {
        userId: user.id,
        username: user.username,
        room: currentRoom,
        isTyping: false,
        timestamp: Date.now()
      });
      emitRoomPresenceDelta(currentRoom, 'leave', user, socket.id);
    }
    socket.emit('roomUsers', { room: 'خارج الغرف', users: [] });
    emitPresenceDelta('update', user);
    broadcastRoomsUpdate();
    io.emit('roomStatsUpdated', getRoomStatistics());
    socket.emit('leftRoomSuccess', { room: currentRoom });
  });

  // Chat Shortcuts Listeners
  socket.on('getShortcuts', () => {
    socket.emit('shortcutsUpdated', deps.getChatShortcuts());
  });

  socket.on(
    'addShortcut',
    (
      { trigger, replacement }: { trigger: string; replacement: string },
      ack?: (res: { ok: boolean; error?: string; id?: string }) => void
    ) => {
      const admin = findSocketUser(socket.id);
      if (!admin || (!isSupremeHassan(admin) && !hasPermission(admin.role, 'canManageShortcuts'))) {
        const error = 'إدارة وتعديل الاختصارات محصورة بطاقم الإدارة أو الرتب المصرح لها.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }

      const cleanTrigger = sanitizeText(trigger)?.trim().slice(0, 32);
      const cleanReplacement = sanitizeText(replacement)?.trim().slice(0, 300);

      if (!cleanTrigger || !cleanReplacement) {
        const error = 'يرجى إدخال رمز الاختصار والجملة البديلة كاملة.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }

      const chatShortcuts = deps.getChatShortcuts();
      const existingIndex = chatShortcuts.findIndex(
        (s) => s.trigger.toLowerCase() === cleanTrigger.toLowerCase()
      );

      let savedId: string;
      if (existingIndex !== -1) {
        chatShortcuts[existingIndex].replacement = cleanReplacement;
        chatShortcuts[existingIndex].createdBy = admin.username;
        chatShortcuts[existingIndex].createdAt = Date.now();
        savedId = chatShortcuts[existingIndex].id;
      } else {
        if (chatShortcuts.length >= 250) {
          const error = 'تم بلوغ الحد الأقصى لعدد الاختصارات (250 اختصاراً).';
          socket.emit('systemAlert', error);
          if (typeof ack === 'function') ack({ ok: false, error });
          return;
        }
        const newShortcut: ChatShortcut = {
          id: `sc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          trigger: cleanTrigger,
          replacement: cleanReplacement,
          createdBy: admin.username,
          createdAt: Date.now()
        };
        savedId = newShortcut.id;
        chatShortcuts.unshift(newShortcut);
      }

      saveShortcuts();
      io.emit('shortcutsUpdated', chatShortcuts);
      logMonitorEvent(
        'security',
        `أضاف المشرف [${admin.username}] اختصاراً جديداً: [${cleanTrigger}] ➔ "${cleanReplacement}"`,
        admin.username
      );
      socket.emit('systemAlert', `تم حفظ وتفعيل الاختصار [${cleanTrigger}] بنجاح ⚡`);
      if (typeof ack === 'function') ack({ ok: true, id: savedId });
    }
  );

  socket.on(
    'deleteShortcut',
    (
      { shortcutId }: { shortcutId: string },
      ack?: (res: { ok: boolean; error?: string; id?: string }) => void
    ) => {
      const admin = findSocketUser(socket.id);
      if (!admin || (!isSupremeHassan(admin) && !hasPermission(admin.role, 'canManageShortcuts'))) {
        const error = 'إدارة الاختصارات محصورة بطاقم الإدارة أو الرتب المصرح لها.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }

      const chatShortcuts = deps.getChatShortcuts();
      const item = chatShortcuts.find((s) => s.id === shortcutId);
      if (!item) {
        if (typeof ack === 'function') ack({ ok: false, error: 'الاختصار المطلوب غير موجود.' });
        return;
      }
      const updated = chatShortcuts.filter((s) => s.id !== shortcutId);
      deps.setChatShortcuts(updated);
      saveShortcuts();
      io.emit('shortcutsUpdated', updated);
      logMonitorEvent('security', `حذف المشرف [${admin.username}] الاختصار: [${item.trigger}]`, admin.username);
      socket.emit('systemAlert', `تم حذف الاختصار [${item.trigger}] بنجاح.`);
      if (typeof ack === 'function') ack({ ok: true, id: shortcutId });
    }
  );

  socket.on(
    'updateShortcut',
    (
      { id, trigger, replacement }: { id: string; trigger: string; replacement: string },
      ack?: (res: { ok: boolean; error?: string; id?: string }) => void
    ) => {
      const admin = findSocketUser(socket.id);
      if (!admin || (!isSupremeHassan(admin) && !hasPermission(admin.role, 'canManageShortcuts'))) {
        const error = 'إدارة وتعديل الاختصارات محصورة بطاقم الإدارة أو الرتب المصرح لها.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }

      const cleanTrigger = sanitizeText(trigger)?.trim().slice(0, 32);
      const cleanReplacement = sanitizeText(replacement)?.trim().slice(0, 300);

      if (!cleanTrigger || !cleanReplacement) {
        const error = 'يرجى إدخال رمز الاختصار والجملة البديلة كاملة.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }

      const chatShortcuts = deps.getChatShortcuts();
      const item = chatShortcuts.find((s) => s.id === id);
      if (!item) {
        if (typeof ack === 'function') ack({ ok: false, error: 'الاختصار المطلوب غير موجود.' });
        return;
      }
      item.trigger = cleanTrigger;
      item.replacement = cleanReplacement;
      item.createdBy = admin.username;
      item.createdAt = Date.now();
      saveShortcuts();
      io.emit('shortcutsUpdated', chatShortcuts);
      logMonitorEvent('security', `عدل المشرف [${admin.username}] الاختصار: [${cleanTrigger}] ➔ "${cleanReplacement}"`, admin.username);
      socket.emit('systemAlert', `تم تعديل الاختصار [${cleanTrigger}] بنجاح ⚡`);
      if (typeof ack === 'function') ack({ ok: true, id });
    }
  );

  // Keep-Alive Heartbeat Responder
  socket.on('keepAlivePing', (data?: { timestamp?: number; background?: boolean; keepOnline?: boolean; visibilityState?: string; source?: string }) => {
    const now = Date.now();
    for (const s of activeSessions.values()) {
      if (s.currentSocketId === socket.id) {
        s.lastActiveTime = now;
        break;
      }
    }
    const activeU = users.find((u) => u.id === socket.id);
    if (activeU) {
      activeU.lastActiveTime = now;
      const uLower = activeU.username.toLowerCase();
      if (pendingAwayTimers.has(uLower)) {
        clearTimeout(pendingAwayTimers.get(uLower)!);
        pendingAwayTimers.delete(uLower);
      }
      if (pendingClosingTimers?.has(uLower)) {
        clearTimeout(pendingClosingTimers.get(uLower)!);
        pendingClosingTimers.delete(uLower);
      }
      const wantsOnline = data?.keepOnline !== false;
      if (activeU.presenceState === 'offline' || (wantsOnline && activeU.presenceState !== 'online')) {
        const nextState: 'online' | 'away' = wantsOnline ? 'online' : data?.background ? 'away' : 'online';
        if (activeU.presenceState !== nextState) {
          activeU.presenceState = nextState;
          io.emit('userPresenceUpdated', { userId: activeU.id, username: activeU.username, state: nextState });
          emitRoomPresenceDelta(activeU.room, 'update', activeU);
          emitPresenceDelta('update', activeU);
        }
      }
    }
    socket.emit('keepAlivePong', {
      timestamp: now,
      clientTimestamp: data?.timestamp,
      background: Boolean(data?.background)
    });
  });

  // Restore Session
  socket.on(
    'restoreSession',
    ({
      sessionToken,
      username,
      room,
      deviceFingerprint,
      isIncognito,
      presenceState,
      cachedVersions,
      isAdminPanel
    }: {
      sessionToken?: string;
      username?: string;
      room?: string;
      deviceFingerprint?: string;
      isIncognito?: boolean;
      presenceState?: 'online' | 'away';
      cachedVersions?: Record<string, string>;
      isAdminPanel?: boolean;
    } = {}) => {
      cleanExpiredBans();

      const handshakeCookies = parseCookies(socket.handshake.headers.cookie as string);
      const cookieToken = (handshakeCookies.token || '').trim();
      const cookieUserId = (handshakeCookies.userId || '').trim();
      const resolvedToken = (typeof sessionToken === 'string' && sessionToken.trim()) || cookieToken;

      if (!resolvedToken) {
        socket.emit('sessionRestoreFailed', { reason: 'رمز الجلسة مفقود، يرجى تسجيل الدخول.' });
        return;
      }

      if (revokedSessionTokens.has(resolvedToken)) {
        socket.emit('sessionRestoreFailed', { reason: 'انتهت صلاحية الجلسة أو تم تسجيل الخروج منها.' });
        return;
      }

      let session = activeSessions.get(resolvedToken);
      const cookieResolvedUsername = cookieUserId ? resolveUsernameFromUid(cookieUserId) : null;
      const expectedIdentity = username?.trim() || cookieResolvedUsername || undefined;

      if (session && expectedIdentity && session.user.username.toLowerCase() !== expectedIdentity.toLowerCase()) {
        socket.emit('sessionRestoreFailed', { reason: 'بيانات الجلسة لا تطابق المستخدم.' });
        return;
      }

      if (session && cookieUserId && getOpaqueUserId(session.user.username) !== cookieUserId) {
        socket.emit('sessionRestoreFailed', { reason: 'بيانات الجلسة لا تطابق معرف المستخدم.' });
        return;
      }

      if (session) {
        const minVer = getMemberTokenVersion(session.user.username);
        const sessVer = typeof session.tokenVersion === 'number' && session.tokenVersion >= 1 ? session.tokenVersion : 1;
        if (sessVer < minVer) {
          activeSessions.delete(resolvedToken);
          revokedSessionTokens.set(resolvedToken, Date.now() + 7 * 24 * 60 * 60 * 1000);
          persistActiveSessions();
          saveSessionRevocations();
          session = undefined;
        }
      }

      if (!session) {
        const verifiedPayload = verifySignedSessionTokenPayload(resolvedToken, expectedIdentity);
        if (verifiedPayload && (!cookieUserId || getOpaqueUserId(verifiedPayload.username) === cookieUserId)) {
          const regRes = getRegisteredMember(verifiedPayload.username);
          if (regRes) {
            const foundKey = regRes.key;
            const member = regRes.member;
            if (pruneExpiredMemberPerks(member).changed) saveMembers();
            const resolvedRole = member.role || 'member';
            const canGhost = Boolean(isSupremeHassan(resolvedRole) || hasPermission(resolvedRole, 'canGhostLogin'));
            const restoredUser: ConnectedUser = {
              id: socket.id,
              username: foundKey,
              displayName: member.displayName || foundKey,
              room: room || 'الغرفة العامة',
              avatarSeed: foundKey,
              avatarUrl: member.avatarUrl,
              avatarFrame: member.avatarFrame,
              statusQuote: member.statusQuote || 'عضو في حسان برو',
              flag: member.flag || '🇾🇪',
              flagNumber: assignOrGetFlagNumber(foundKey, member.flag || '🇾🇪'),
              role: resolvedRole,
              likes: member.likes || 0,
              points: member.points || 0,
              isVoice: false,
              micSlot: null,
              isMuted: Boolean(member.isJailed),
              isTextMuted: Boolean(member.isJailed),
              isSpeaking: false,
              presenceState: presenceState === 'away' ? 'away' : 'online',
              ipAddress: clientIp,
              deviceInfo: member.deviceInfo || parseDeviceInfo(socket.handshake.headers['user-agent'] as string),
              deviceFingerprint: normalizeDeviceFingerprint(deviceFingerprint) || normalizeDeviceFingerprint(member.deviceFingerprint) || undefined,
              honorBadge: member.honorBadge,
              nameColor: member.nameColor,
              textColor: member.textColor,
              statusColor: member.statusColor,
              nameGradient: member.nameGradient,
              theme: member.theme,
              fontFamily: member.fontFamily,
              fontWeight: member.fontWeight,
              wallpaper: member.wallpaper,
              bubbleStyle: member.bubbleStyle,
              fontSize: member.fontSize,
              ...(typeof member.uiScalePercent === 'number'
                ? { uiScalePercent: Math.max(1, Math.min(100, Math.round(member.uiScalePercent))) }
                : {}),
              profileBg: member.profileBg || member.memberBg,
              memberBg: member.memberBg || member.profileBg,
              memberBgAspect: member.memberBgAspect,
              nameBannerUrl: member.nameBannerUrl,
              giftBadges: member.giftBadges || [],
              isGhost: Boolean(member.isGhost && canGhost),
              isIncognito: typeof isIncognito === 'boolean' ? isIncognito : member.isIncognito,
              isJailed: member.isJailed,
              isPmDisabled: Boolean(member.isPmDisabled || member.pmPrivacyMode === 'none'),
              royalEntryEnabled: Boolean(member.royalEntryEnabled),
              ...(member.pmPrivacyMode ? { pmPrivacyMode: member.pmPrivacyMode } : {}),
              ...(typeof member.hideTypingAndRead === 'boolean' ? { hideTypingAndRead: member.hideTypingAndRead } : {}),
              ...(typeof member.batterySaver === 'boolean' ? { batterySaver: member.batterySaver } : {}),
              ...(typeof member.entranceEffectEnabled === 'boolean' ? { entranceEffectEnabled: member.entranceEffectEnabled } : {}),
              ...(typeof member.liveGiftOverlayEnabled === 'boolean' ? { liveGiftOverlayEnabled: member.liveGiftOverlayEnabled } : {}),
              joinedAt: Date.now(),
              sessionToken: resolvedToken,
              lastActiveTime: Date.now(),
              engagement: member.engagement
            };
            session = {
              sessionToken: resolvedToken,
              user: restoredUser,
              currentSocketId: socket.id,
              lastActiveTime: Date.now(),
              isExplicitlyLoggedOut: false,
              tokenVersion: getMemberTokenVersion(foundKey)
            };
            registerActiveSession(session);
            persistActiveSessions();
            console.log(`[Session Recovery] Verified signed cookie token and recovered session for [${foundKey}].`);
          }
        }
      }

      if (session && !session.isExplicitlyLoggedOut) {
        const serverSecurity = deps.getServerSecurity();
        const globalAppearance = deps.getGlobalAppearance();
        const generalWelcomeSettings = deps.getGeneralWelcomeSettings();
        const likesSettings = deps.getLikesSettings();
        const rolesConfig = deps.getRolesConfig();
        const chatShortcuts = deps.getChatShortcuts();
        const chatQualitySettings = deps.getChatQualitySettings();

        const uName = session.user.username;
        const lowerUName = uName.toLowerCase();
        const regMemberForRole = getRegisteredMember(uName)?.member;
        const effectiveSessionRole = regMemberForRole?.role || session.user.role;
        const isSessionSupremeHassan = isSupremeHassan(effectiveSessionRole);
        if (isSessionSupremeHassan && session.user.role !== effectiveSessionRole) {
          session.user.role = effectiveSessionRole;
        }
        if (!isSessionSupremeHassan && !hasPermission(effectiveSessionRole, 'canGhostLogin')) {
          session.user.isGhost = false;
        } else if (session.user.isGhost === undefined && regMemberForRole?.isGhost) {
          session.user.isGhost = true;
        }

        const currentClientIp = getRealClientIp(socket);
        const incomingFp =
          normalizeDeviceFingerprint(deviceFingerprint) ||
          normalizeDeviceFingerprint(session.user.deviceFingerprint) ||
          normalizeDeviceFingerprint(regMemberForRole?.deviceFingerprint);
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

        if (!isSessionSupremeHassan) {
          const nowBanCheck = Date.now();
          const matchedRecord = Array.from(bannedRecords.values()).find((r) => {
            const ipStillActive = !r.ipExpiresAt || r.ipExpiresAt > nowBanCheck;
            if ((ipStillActive && (r.ip === currentClientIp || getAllBanRecordIps(r).includes(currentClientIp))) || r.username.toLowerCase() === lowerUName)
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
          const isFpBanned = Boolean(
            (incomingFp && bannedDeviceFingerprints.has(incomingFp)) ||
              (incomingUid && bannedDeviceFingerprints.has(`UID:${incomingUid}`)) ||
              (!isCoreSharedWithInnocent && incomingCore && bannedDeviceFingerprints.has(incomingCore)) ||
              (!isCrossHwSharedWithInnocent && incomingCrossHw && bannedDeviceFingerprints.has(`HW:${incomingCrossHw}`))
          );
          const isActiveIpBanned =
            bannedIps.has(currentClientIp) &&
            Array.from(bannedRecords.values()).some(
              (r) =>
                (!r.ipExpiresAt || r.ipExpiresAt > nowBanCheck) &&
                (r.ip === currentClientIp || getAllBanRecordIps(r).includes(currentClientIp))
            );
          const isBanned = Boolean(matchedRecord) || bannedUsers.has(lowerUName) || isActiveIpBanned || isFpBanned;

          if (isBanned) {
            if (!matchedRecord?.expiresAt) {
              bannedUsers.add(lowerUName);
              recordBanBypassAttempt(matchedRecord, currentClientIp, incomingFp, lowerUName);
              saveBans();
            }
            session.isExplicitlyLoggedOut = true;
            activeSessions.delete(session.sessionToken);
            usernameToSessionMap.delete(lowerUName);
            persistActiveSessions();
            socket.emit('sessionRestoreFailed', {
              reason: '🚫 تم حظر جهازك نهائياً من دخول حسان برو بقرار إداري صارم (تم التعرف على بصمة الجهاز حتى مع تغيير الـ IP أو استخدام VPN).'
            });
            return;
          }
        }

        const kickUntil = kickedCooldownMap.get(lowerUName) || kickedCooldownMap.get(currentClientIp);
        if (!isSessionSupremeHassan && kickUntil && kickUntil > Date.now()) {
          const remainingSecs = Math.ceil((kickUntil - Date.now()) / 1000);
          socket.emit('sessionRestoreFailed', { reason: `⚠️ تم طردك مؤقتاً بقرار إداري. يرجى الانتظار ${remainingSecs} ثانية قبل إعادة الدخول.` });
          return;
        }

        if (serverSecurity.emergencyLockdown) {
          if (!isStaffUser(session.user)) {
            socket.emit('sessionRestoreFailed', { reason: '🔒 وضع الطوارئ الإداري مفعل حالياً. الدخول محصور بالإدارة والمشرفين.' });
            return;
          }
        }

        const isUserJailed =
          jailedUsernames.has(lowerUName) ||
          jailedIps.has(currentClientIp) ||
          Boolean(session.user.isJailed || getRegisteredMember(uName)?.member.isJailed);

        const sessionMuteMatch = findActiveMuteMatch(uName, currentClientIp, incomingFp);
        if (sessionMuteMatch.isMuted) {
          syncMuteRecordOnReentry(uName, currentClientIp, incomingFp, sessionMuteMatch);
        }
        const effSessionTextMuted = Boolean(isUserJailed || sessionMuteMatch.muteText);
        const effSessionVoiceMuted = Boolean(isUserJailed || sessionMuteMatch.muteVoice);
        const effSessionMuted = Boolean(effSessionTextMuted || effSessionVoiceMuted);

        const sessionRoomCanonical = resolveCanonicalRoomId(session.user.room) || 'الغرفة العامة';
        let targetRoom = 'الغرفة العامة';
        if (isUserJailed) {
          targetRoom = 'سجن حسان برو';
        } else if (session.user.isInWaitingRoom) {
          targetRoom = WAITING_ROOM_ID;
        } else {
          const candidateInput = room || session.user.room || 'الغرفة العامة';
          if (candidateInput === 'خارج الغرف') {
            targetRoom = 'خارج الغرف';
          } else {
            const requestedDef = findRoomDefinition(candidateInput);
            if (!requestedDef) {
              targetRoom = sessionRoomCanonical === 'خارج الغرف' ? 'الغرفة العامة' : sessionRoomCanonical;
            } else if (
              requestedDef.id !== sessionRoomCanonical &&
              requestedDef.isPasswordProtected &&
              requestedDef.password &&
              !isSupremeHassan(session.user) &&
              session.user.role !== 'admin' &&
              getRoleLevel(session.user.role) < getRoleLevel('admin')
            ) {
              targetRoom = sessionRoomCanonical;
            } else {
              targetRoom = requestedDef.id;
            }
          }
        }

        if (isAdminPanel) {
          const memberRegAdmin = getRegisteredMember(uName)?.member;
          if (memberRegAdmin) {
            session.user.displayName = memberRegAdmin.displayName || session.user.displayName || session.user.username;
            session.user.nameBannerUrl = memberRegAdmin.nameBannerUrl;
            session.user.giftBadges = memberRegAdmin.giftBadges;
            session.user.role = memberRegAdmin.role || session.user.role;
          }
          session.lastActiveTime = Date.now();
          adminPanelUsers.set(socket.id, session.user);
          (socket as AnnotatedSocket).__isAdminPanelSocket = true;

          socket.emit('sessionRestored', {
            user: toPublicConnectedUser(session.user, { includePii: true }),
            room: targetRoom
          });

          const adminRoomSettings = roomSettingsMap[targetRoom] || { isChatLocked: false, slowModeSeconds: 0, isVoiceLocked: false };
          const reqVerAdmin = cachedVersions && typeof cachedVersions === 'object' ? cachedVersions : {};
          const currentVerAdmin = getConfigVersionsSnapshot();
          socket.emit('chatConfigSync', {
            ...(reqVerAdmin.rooms !== currentVerAdmin.rooms ? { rooms: getChatRoomsWithLiveCounts() } : {}),
            roomSettings: adminRoomSettings,
            versions: currentVerAdmin,
            ...(reqVerAdmin.appearance !== currentVerAdmin.appearance
              ? {
                  globalAppearance,
                  generalWelcome: generalWelcomeSettings,
                  likesSettings
                }
              : {}),
            ...(reqVerAdmin.emblems !== currentVerAdmin.emblems ? { emblemsConfig } : {}),
            ...(reqVerAdmin.membershipCatalog !== currentVerAdmin.membershipCatalog ? { membershipDesignCatalog } : {}),
            ...(reqVerAdmin.roles !== currentVerAdmin.roles
              ? {
                  rolesConfig,
                  rolePermissions
                }
              : {}),
            ...(reqVerAdmin.shortcuts !== currentVerAdmin.shortcuts ? { shortcuts: chatShortcuts } : {}),
            ...(reqVerAdmin.retentionLimits !== currentVerAdmin.retentionLimits ? { messageRetentionLimits } : {}),
            ...(reqVerAdmin.quality !== currentVerAdmin.quality ? { chatQualitySettings } : {}),
            serverSecurity: isStaffUser(session.user)
              ? serverSecurity
              : {
                  marqueeTicker: serverSecurity.marqueeTicker,
                  guestsAllowed: serverSecurity.guestsAllowed,
                  emergencyLockdown: serverSecurity.emergencyLockdown,
                  blockExternalLinks: serverSecurity.blockExternalLinks,
                  offlineGraceSeconds: serverSecurity.offlineGraceSeconds ?? 60,
                  micGraceSeconds: serverSecurity.micGraceSeconds ?? 90,
                  awayDelaySeconds: serverSecurity.awayDelaySeconds ?? 120,
                  reconnectBannerDelaySeconds: serverSecurity.reconnectBannerDelaySeconds ?? 10,
                  likeCooldownSeconds: serverSecurity.likeCooldownSeconds ?? 60,
                  waitingRoomMode: serverSecurity.waitingRoomMode || 'off',
                  waitingRoomWelcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
                  waitingRoomAutoApproveSeconds: serverSecurity.waitingRoomAutoApproveSeconds || 0
                }
          });

          return;
        }

        if (pendingAwayTimers.has(lowerUName)) {
          clearTimeout(pendingAwayTimers.get(lowerUName)!);
          pendingAwayTimers.delete(lowerUName);
        }
        if (pendingMicGraceTimers.has(lowerUName)) {
          clearTimeout(pendingMicGraceTimers.get(lowerUName)!);
          pendingMicGraceTimers.delete(lowerUName);
        }
        if (pendingClosingTimers?.has(lowerUName)) {
          clearTimeout(pendingClosingTimers.get(lowerUName)!);
          pendingClosingTimers.delete(lowerUName);
        }

        const oldSocketId = session.currentSocketId;
        const prevSessionRoom = session.user.room;
        session.currentSocketId = socket.id;
        session.lastActiveTime = Date.now();
        session.user.id = socket.id;
        session.user.presenceState = presenceState === 'away' ? 'away' : 'online';
        session.user.room = targetRoom;
        if (prevSessionRoom && prevSessionRoom !== targetRoom) {
          cleanupWatchTogetherHost(session.user.username, prevSessionRoom);
        }

        let supersededOldSocket: AnnotatedSocket | null = null;
        const reconnectedBroadcasts: RoomLiveBroadcast[] = [];
        if (oldSocketId && oldSocketId !== socket.id) {
          for (const [rId, live] of Array.from(activeLiveBroadcasts.entries())) {
            if (live.broadcasterId === oldSocketId) {
              if (rId === targetRoom) {
                live.broadcasterId = socket.id;
                reconnectedBroadcasts.push(live);
                void sharedClusterStore.syncClusterLiveBroadcast(rId, live);
              } else {
                activeLiveBroadcasts.delete(rId);
                void sharedClusterStore.deleteClusterLiveBroadcast(rId, live.broadcasterUsername);
                io.to(rId).emit('liveBroadcastEnded', { room: rId, broadcasterUsername: live.broadcasterUsername });
              }
            }
            if (live.viewers.includes(oldSocketId)) {
              if (rId === targetRoom) {
                live.viewers = live.viewers.map((id) => (id === oldSocketId ? socket.id : id));
                void sharedClusterStore.syncClusterLiveBroadcast(rId, live);
              } else {
                live.viewers = live.viewers.filter((id) => id !== oldSocketId);
                void sharedClusterStore.publishClusterLiveViewerEvent('viewerLeave', rId, oldSocketId, live);
                io.to(rId).emit('liveViewerCountUpdated', { room: rId, count: live.viewers.length });
                if (live.broadcasterId) {
                  io.to(live.broadcasterId).emit('liveViewerLeft', { viewerId: oldSocketId });
                }
              }
            }
          }
          const existingUserEntry = users.find((u) => u.id === oldSocketId);
          if (existingUserEntry) {
            existingUserEntry.id = socket.id;
          }
          supersededOldSocket = (io.sockets.sockets.get(oldSocketId) as AnnotatedSocket | undefined) || null;
          if (supersededOldSocket) {
            supersededOldSocket.__supersededBySessionRestore = true;
          }
        }

        for (const activeCall of activePrivateCalls.values()) {
          const isRestoredCaller = activeCall.callerUsername.toLowerCase() === lowerUName;
          const isRestoredCallee = activeCall.calleeUsername.toLowerCase() === lowerUName;
          if (isRestoredCaller || isRestoredCallee) {
            if (activeCall.disconnectTimer) {
              clearTimeout(activeCall.disconnectTimer);
              activeCall.disconnectTimer = undefined;
            }
            if (isRestoredCaller) activeCall.callerSocketId = socket.id;
            if (isRestoredCallee) activeCall.calleeSocketId = socket.id;
            void sharedClusterStore.syncClusterPrivateCall({
              callId: activeCall.callId,
              callerSocketId: activeCall.callerSocketId,
              callerUsername: activeCall.callerUsername,
              calleeSocketId: activeCall.calleeSocketId,
              calleeUsername: activeCall.calleeUsername,
              callType: activeCall.callType,
              accepted: activeCall.accepted,
              createdAt: activeCall.createdAt,
              acceptedAt: activeCall.acceptedAt
            });
            const peerSockId = isRestoredCaller ? activeCall.calleeSocketId : activeCall.callerSocketId;
            const peerUsername = isRestoredCaller ? activeCall.calleeUsername : activeCall.callerUsername;
            const peerLive =
              users.find((u) => u.username.toLowerCase() === peerUsername.toLowerCase()) ||
              (peerSockId ? users.find((u) => u.id === peerSockId) : undefined) ||
              sharedClusterStore
                .getRemotePresenceUsers<ConnectedUser>()
                .find(
                  (u) =>
                    (typeof u.username === 'string' && u.username.toLowerCase() === peerUsername.toLowerCase()) ||
                    (peerSockId && u.id === peerSockId)
                );
            if (peerLive && activeCall.accepted) {
              io.to(peerLive.id).emit('pmCallSignal', {
                fromId: socket.id,
                fromUsername: session.user.username,
                data: { callId: activeCall.callId, type: 'peer-reconnected' }
              });
            }
          }
        }
        session.user.isJailed = isUserJailed;
        session.user.isTextMuted = effSessionTextMuted;
        session.user.isVoiceMutedByAdmin = effSessionVoiceMuted;
        session.user.isMuted = effSessionMuted;

        if (targetRoom && targetRoom !== 'خارج الغرف') {
          socket.join(targetRoom);
        }

        const memberReg = getRegisteredMember(uName)?.member;
        if (memberReg) {
          if (pruneExpiredMemberPerks(memberReg, session.user).changed) saveMembers();
          session.user.displayName = memberReg.displayName || session.user.displayName || session.user.username;
          if (memberReg.avatarUrl !== undefined) session.user.avatarUrl = memberReg.avatarUrl;
          if (memberReg.statusQuote !== undefined) session.user.statusQuote = memberReg.statusQuote;
          if (typeof memberReg.likes === 'number') session.user.likes = memberReg.likes;
          if (typeof memberReg.points === 'number') session.user.points = memberReg.points;
          session.user.honorBadge = memberReg.honorBadge;
          if (memberReg.engagement) session.user.engagement = memberReg.engagement;
          session.user.profileBg = memberReg.profileBg || memberReg.memberBg;
          session.user.memberBg = memberReg.memberBg || memberReg.profileBg;
          session.user.memberBgAspect = memberReg.memberBgAspect;
          session.user.royalEntryEnabled = Boolean(memberReg.royalEntryEnabled);
          session.user.nameBannerUrl = memberReg.nameBannerUrl;
          session.user.giftBadges = memberReg.giftBadges;
          session.user.role = memberReg.role || session.user.role;
          session.user.nameGradient = memberReg.nameGradient;
          session.user.avatarFrame = memberReg.avatarFrame;
          if (memberReg.nameColor !== undefined) session.user.nameColor = memberReg.nameColor;
          if (memberReg.textColor !== undefined) session.user.textColor = memberReg.textColor;
          if (memberReg.statusColor !== undefined) session.user.statusColor = memberReg.statusColor;
          if (memberReg.theme) session.user.theme = memberReg.theme;
          if (memberReg.fontFamily) session.user.fontFamily = memberReg.fontFamily;
          if (memberReg.fontWeight) session.user.fontWeight = memberReg.fontWeight;
          if (memberReg.wallpaper !== undefined) session.user.wallpaper = memberReg.wallpaper;
          if (memberReg.bubbleStyle) session.user.bubbleStyle = memberReg.bubbleStyle;
          if (memberReg.fontSize) session.user.fontSize = memberReg.fontSize;
          if (typeof memberReg.uiScalePercent === 'number') {
            session.user.uiScalePercent = Math.max(1, Math.min(100, Math.round(memberReg.uiScalePercent)));
          }
          session.user.isPmDisabled = Boolean(memberReg.isPmDisabled || memberReg.pmPrivacyMode === 'none');
          if (memberReg.pmPrivacyMode) session.user.pmPrivacyMode = memberReg.pmPrivacyMode;
          if (typeof memberReg.hideTypingAndRead === 'boolean') session.user.hideTypingAndRead = memberReg.hideTypingAndRead;
          if (typeof memberReg.batterySaver === 'boolean') session.user.batterySaver = memberReg.batterySaver;
          if (typeof memberReg.entranceEffectEnabled === 'boolean') session.user.entranceEffectEnabled = memberReg.entranceEffectEnabled;
          if (typeof memberReg.liveGiftOverlayEnabled === 'boolean') session.user.liveGiftOverlayEnabled = memberReg.liveGiftOverlayEnabled;
        }
        session.user.flagNumber = assignOrGetFlagNumber(session.user.username, session.user.flag || memberReg?.flag || '🇾🇪');

        const clientUserAgent = (socket.handshake.headers['user-agent'] as string) || '';
        const clientDevice = parseDeviceInfo(clientUserAgent);
        session.user.ipAddress = currentClientIp;
        session.user.deviceInfo = clientDevice;
        if (incomingFp) session.user.deviceFingerprint = incomingFp;
        if (typeof isIncognito === 'boolean') {
          session.user.isIncognito = isIncognito;
          if (memberReg) memberReg.isIncognito = isIncognito;
        }
        recordMemberAuditConnection(session.user.username, currentClientIp, clientDevice, session.user.flag || '🇾🇪', incomingFp || undefined);

        let foundExisting = false;
        for (let i = users.length - 1; i >= 0; i--) {
          if (users[i].username.toLowerCase() === lowerUName) {
            if (!foundExisting) {
              users[i].id = socket.id;
              users[i].room = targetRoom;
              users[i].presenceState = presenceState === 'away' ? 'away' : 'online';
              users[i].lastActiveTime = Date.now();
              users[i].ipAddress = currentClientIp;
              users[i].deviceInfo = clientDevice;
              if (incomingFp) users[i].deviceFingerprint = incomingFp;
              if (typeof isIncognito === 'boolean') users[i].isIncognito = isIncognito;
              users[i].displayName = session.user.displayName || session.user.username;
              users[i].avatarUrl = session.user.avatarUrl;
              users[i].statusQuote = session.user.statusQuote;
              users[i].likes = session.user.likes;
              users[i].points = session.user.points;
              users[i].honorBadge = session.user.honorBadge;
              users[i].engagement = session.user.engagement;
              users[i].profileBg = session.user.profileBg;
              users[i].memberBg = session.user.memberBg;
              users[i].memberBgAspect = session.user.memberBgAspect;
              users[i].royalEntryEnabled = session.user.royalEntryEnabled;
              users[i].nameBannerUrl = session.user.nameBannerUrl;
              users[i].giftBadges = session.user.giftBadges;
              users[i].role = session.user.role;
              users[i].nameColor = session.user.nameColor;
              users[i].textColor = session.user.textColor;
              users[i].statusColor = session.user.statusColor;
              users[i].nameGradient = session.user.nameGradient;
              users[i].avatarFrame = session.user.avatarFrame;
              users[i].theme = session.user.theme;
              users[i].fontFamily = session.user.fontFamily;
              users[i].fontWeight = session.user.fontWeight;
              users[i].wallpaper = session.user.wallpaper;
              users[i].bubbleStyle = session.user.bubbleStyle;
              users[i].fontSize = session.user.fontSize;
              users[i].uiScalePercent = session.user.uiScalePercent;
              users[i].flagNumber = session.user.flagNumber;
              users[i].isJailed = isUserJailed;
              users[i].isTextMuted = effSessionTextMuted;
              users[i].isVoiceMutedByAdmin = effSessionVoiceMuted;
              users[i].isMuted = effSessionMuted;
              session.user = users[i];
              foundExisting = true;
            } else {
              users.splice(i, 1);
            }
          }
        }
        if (!foundExisting) {
          users.unshift(session.user);
        }

        if (supersededOldSocket) {
          try {
            supersededOldSocket.disconnect(true);
          } catch {}
        }

        if (session.user.micSlot !== null && !isUserJailed && targetRoom && targetRoom !== 'خارج الغرف') {
          const slots = getMicSlotsForRoom(targetRoom);
          const slot = slots.find((s) => s.slotNumber === session!.user.micSlot);
          if (slot) {
            slot.user = toPublicConnectedUser(session.user);
            broadcastRoomMicSlots(targetRoom);
            broadcastRoomsUpdate();
          }
        } else if (isUserJailed && session.user.micSlot !== null) {
          releaseUserMic(session.user);
        }

        socket.emit('sessionRestored', {
          user: toPublicConnectedUser(session.user, { includePii: true }),
          room: targetRoom
        });

        if (effSessionTextMuted || effSessionVoiceMuted) {
          socket.emit('forceVoiceMuteState', {
            muted: Boolean(effSessionVoiceMuted || effSessionTextMuted),
            textMuted: effSessionTextMuted,
            voiceMuted: effSessionVoiceMuted,
            by: sessionMuteMatch.matchedRecord?.mutedBy || 'النظام الأمني'
          });
        }

        const restoredRoomSettings = roomSettingsMap[targetRoom] || { isChatLocked: false, slowModeSeconds: 0, isVoiceLocked: false };
        const reqVer = cachedVersions && typeof cachedVersions === 'object' ? cachedVersions : {};
        const currentVer = getConfigVersionsSnapshot();
        socket.emit('chatConfigSync', {
          ...(reqVer.rooms !== currentVer.rooms ? { rooms: getChatRoomsWithLiveCounts() } : {}),
          roomSettings: restoredRoomSettings,
          versions: currentVer,
          ...(reqVer.appearance !== currentVer.appearance
            ? {
                globalAppearance,
                generalWelcome: generalWelcomeSettings,
                likesSettings
              }
            : {}),
          ...(reqVer.emblems !== currentVer.emblems ? { emblemsConfig } : {}),
          ...(reqVer.membershipCatalog !== currentVer.membershipCatalog ? { membershipDesignCatalog } : {}),
          ...(reqVer.roles !== currentVer.roles
            ? {
                rolesConfig,
                rolePermissions
              }
            : {}),
          ...(reqVer.shortcuts !== currentVer.shortcuts ? { shortcuts: chatShortcuts } : {}),
          ...(reqVer.retentionLimits !== currentVer.retentionLimits ? { messageRetentionLimits } : {}),
          ...((!targetRoom || targetRoom === 'خارج الغرف') && reqVer.recentLogins !== currentVer.recentLogins ? { recentLogins: getRecentLogins() } : {}),
          ...(reqVer.quality !== currentVer.quality ? { chatQualitySettings } : {}),
          ...(reqVer.serverSecurity !== currentVer.serverSecurity
            ? {
                serverSecurity: {
                  marqueeTicker: serverSecurity.marqueeTicker,
                  guestsAllowed: serverSecurity.guestsAllowed,
                  emergencyLockdown: serverSecurity.emergencyLockdown,
                  blockExternalLinks: serverSecurity.blockExternalLinks,
                  offlineGraceSeconds: serverSecurity.offlineGraceSeconds ?? 60,
                  micGraceSeconds: serverSecurity.micGraceSeconds ?? 90,
                  awayDelaySeconds: serverSecurity.awayDelaySeconds ?? 120,
                  reconnectBannerDelaySeconds: serverSecurity.reconnectBannerDelaySeconds ?? 10,
                  likeCooldownSeconds: serverSecurity.likeCooldownSeconds ?? 60,
                  waitingRoomMode: serverSecurity.waitingRoomMode || 'off',
                  waitingRoomWelcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
                  waitingRoomAutoApproveSeconds: serverSecurity.waitingRoomAutoApproveSeconds || 0
                }
              }
            : {})
        });

        const pendingPmList = offlinePrivateMessages.get(lowerUName);
        if (pendingPmList && pendingPmList.length > 0) {
          socket.emit('offlinePrivateMessages', pendingPmList);
          offlinePrivateMessages.delete(lowerUName);
          saveOfflinePrivateMessages({ usernameLower: lowerUName });
        }

        deliverPendingWarningsToSocket(socket, session.user.username);

        for (const call of activePrivateCalls.values()) {
          const restoredLower = session.user.username.toLowerCase();
          if (call.callerUsername.toLowerCase() === restoredLower) {
            call.callerSocketId = socket.id;
          }
          if (call.calleeUsername.toLowerCase() === restoredLower) {
            call.calleeSocketId = socket.id;
            if (!call.accepted) {
              const callerLive =
                users.find((u) => u.username.toLowerCase() === call.callerUsername.toLowerCase()) ||
                users.find((u) => u.id === call.callerSocketId);
              if (callerLive) {
                socket.emit('pmIncomingCall', {
                  callId: call.callId,
                  fromUser: {
                    id: callerLive.id,
                    username: callerLive.username,
                    displayName: callerLive.displayName || callerLive.username,
                    avatarUrl: callerLive.avatarUrl,
                    flag: callerLive.flag
                  },
                  callType: call.callType
                });
              }
            }
          }
        }

        const regMemberData = getRegisteredMember(session.user.username)?.member;
        socket.emit('userMemberDataSync', {
          ignoredUsers: regMemberData?.ignoredUsers || [],
          starredMessages: regMemberData?.starredMessages || [],
          friends: regMemberData?.friends || [],
          pmPinnedUsers: regMemberData?.pmPinnedUsers || [],
          pmMutedUsers: regMemberData?.pmMutedUsers || [],
          pmArchivedUsers: regMemberData?.pmArchivedUsers || [],
          dailyStreak: Number(regMemberData?.dailyStreak) || 0,
          lastDailyRewardDate: String(regMemberData?.lastDailyRewardDate || '')
        });

        io.emit('userPresenceUpdated', { userId: socket.id, username: session.user.username, state: session.user.presenceState || 'online' });
        if (session.user.isInWaitingRoom && !isUserJailed) {
          socket.emit('roomUsers', { room: WAITING_ROOM_ID, users: [] });
          socket.emit('currentLiveBroadcast', null);
          socket.emit('waitingRoomEntered', {
            targetRoom: session.user.waitingRoomTargetRoom || 'الغرفة العامة',
            reason: session.user.waitingRoomReason || 'قيد المراجعة الإدارية',
            welcomeMessage: serverSecurity.waitingRoomWelcomeMessage || '',
            enteredAt: session.user.waitingRoomEnteredAt || Date.now()
          });
          broadcastWaitingRoomToStaff();
        } else if (targetRoom && targetRoom !== 'خارج الغرف') {
          sendRoomUsersSnapshot(socket, targetRoom);
          emitRoomPresenceDelta(targetRoom, foundExisting ? 'update' : 'join', session.user, socket.id);
          emitRoomContextSync(socket, targetRoom);
          emitRecentRoomHistoryToSocket(socket, targetRoom, session.user, { isRestore: true });
        } else {
          socket.emit('roomUsers', { room: 'خارج الغرف', users: [] });
          socket.emit('currentLiveBroadcast', null);
          socket.emit('roomHistoryMeta', { room: 'خارج الغرف', hasMore: false, isRestore: true });
          socket.emit('chatHistory', []);
        }
        emitPresenceDelta(foundExisting ? 'update' : 'join', session.user);
        broadcastRoomsUpdate();

        for (const live of reconnectedBroadcasts) {
          live.viewers.forEach((viewerId) => {
            if (viewerId !== socket.id) {
              io.to(viewerId).emit('liveBroadcasterReconnected', { broadcasterId: socket.id, room: live.room });
              const viewerUser = users.find((u) => u.id === viewerId);
              socket.emit('liveViewerJoined', {
                viewerId,
                viewerUsername: viewerUser?.username || 'مشاهد'
              });
            }
          });
        }

        if (!session.user.isInWaitingRoom && targetRoom && targetRoom !== 'خارج الغرف') {
          users
            .filter((u) => u.room === targetRoom && u.isVoice && u.id !== socket.id)
            .forEach((speaker) => {
              io.to(speaker.id).emit('voiceNewListener', {
                id: socket.id,
                username: session!.user.username
              });
            });

          if (session.user.isVoice && session.user.micSlot !== null) {
            const otherRoomPeers = users
              .filter((u) => u.room === targetRoom && u.id !== socket.id)
              .map((u) => ({ id: u.id, username: u.username, isVoice: Boolean(u.isVoice) }));
            socket.emit('voiceRoomUsers', otherRoomPeers);
            socket.broadcast.to(targetRoom).emit('userJoinedVoice', toPublicConnectedUser(session.user));
          }
        }

        if (isStaffUser(session.user)) {
          socket.emit('filterAlertsCountUpdated', { count: filterAlerts.length });
        }
        broadcastActiveSessionsUpdate(session.user.username);
      } else {
        socket.emit('sessionRestoreFailed', { reason: 'انتهت صلاحية الجلسة أو تم تسجيل الدخول من جهاز آخر.' });
      }
    }
  );

  // Explicit Logout
  socket.on('explicitLogout', ({ sessionToken }: { sessionToken?: string } = {}) => {
    const cookieMap = parseCookies(socket.handshake.headers.cookie as string);
    const cookieToken = cookieMap.token;
    const effectiveToken = (typeof sessionToken === 'string' && sessionToken.trim()) || cookieToken || undefined;
    let session = effectiveToken ? activeSessions.get(effectiveToken) : undefined;
    if (!session) {
      for (const s of activeSessions.values()) {
        if (s.currentSocketId === socket.id) {
          session = s;
          break;
        }
      }
    }

    const uName =
      session?.user?.username ||
      findSocketUser(socket.id)?.username ||
      resolveUsernameFromUid(cookieMap.userId || cookieMap.uid) ||
      undefined;
    if (uName) {
      for (const [aid, au] of adminPanelUsers.entries()) {
        if (aid === socket.id || au.username.toLowerCase() === uName.toLowerCase()) {
          adminPanelUsers.delete(aid);
          if (aid !== socket.id) {
            const otherAdminSock = io.sockets.sockets.get(aid) as AnnotatedSocket | undefined;
            if (otherAdminSock) {
              otherAdminSock.__explicitTermination = true;
              otherAdminSock.emit('kickedByAdmin', { reason: 'تم تسجيل الخروج من هذا الحساب.', by: uName });
              try { otherAdminSock.disconnect(true); } catch {}
            }
          }
        }
      }
    } else {
      adminPanelUsers.delete(socket.id);
    }
    if (uName) {
      const uLow = uName.toLowerCase();
      if (pendingAwayTimers.has(uLow)) {
        clearTimeout(pendingAwayTimers.get(uLow)!);
        pendingAwayTimers.delete(uLow);
      }
      if (pendingMicGraceTimers.has(uLow)) {
        clearTimeout(pendingMicGraceTimers.get(uLow)!);
        pendingMicGraceTimers.delete(uLow);
      }
      if (pendingClosingTimers?.has(uLow)) {
        clearTimeout(pendingClosingTimers.get(uLow)!);
        pendingClosingTimers.delete(uLow);
      }
      const regEntry = getRegisteredMember(uName)?.member;
      if (regEntry) {
        regEntry.lastSeen = Date.now();
      }
      const clearedRooms = clearUserRaiseHandEverywhere(uName);
      clearedRooms.forEach((r) => io.to(r).emit('raiseHandQueueUpdated', { room: r, queue: getRaiseHandQueue(r) }));
      cleanupWatchTogetherHost(uName);
    }

    endActivePrivateCallForUser(socket.id, uName, 'تم تسجيل الخروج');
    clearVoiceFallbackForUser(socket.id, io);

    if (session || uName) {
      forceDisconnectUserSessions({
        sessionToken: session?.sessionToken || effectiveToken,
        username: session?.user?.username || uName,
        excludeSocketId: socket.id,
        event: 'forceLogout',
        reason: 'تم تسجيل الخروج من هذا الحساب.',
        by: session?.user?.username || uName || 'النظام',
        bumpVersion: Boolean(session)
      });
    }

    if (uName) {
      clearWaitingRoomTimer(uName);
    }

    const idx = users.findIndex((u) => u.id === socket.id || (uName && u.username.toLowerCase() === uName.toLowerCase()));
    cleanupUserLiveState(socket.id, undefined, uName);
    if (idx !== -1) {
      const user = users.splice(idx, 1)[0];
      const wasInWaitingRoom = Boolean(user.isInWaitingRoom);
      if (user.id && user.id !== socket.id) {
        endActivePrivateCallForUser(user.id, user.username, 'تم تسجيل الخروج');
        clearVoiceFallbackForUser(user.id, io);
        cleanupUserLiveState(user.id, undefined, user.username);
      }
      if (user.micSlot !== null || user.isVoice) {
        releaseUserMic(user, user.room);
      }
      logMonitorEvent('leave', `سجل ${user.username} خروجاً رسمياً من الدردشة${user.isGhost ? ' (دخول مخفي 👻)' : ''}`, user.username);
      if (user.room && user.room !== 'خارج الغرف' && user.room !== WAITING_ROOM_ID) {
        if (!user.isGhost) {
          const farewellMessage: StoredMessage = {
            id: `logout-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            room: user.room,
            username: user.username,
            displayName: user.displayName || user.username,
            avatarUrl: user.avatarUrl,
            nameBannerUrl: user.nameBannerUrl,
            flag: user.flag,
            badge: 'تسجيل خروج 🌹',
            badgeColor: 'text-rose-400',
            text: `سجل ${user.username} خروجه من الدردشة، في أمان الله 🌹`,
            time: getCurrentTimeString(),
            timestamp: Date.now()
          };
          chatHistory.push(farewellMessage);
          publishRoomChatUpsert(farewellMessage);
          pruneRoomChatHistory(user.room);
          saveHistory();
          io.to(user.room).emit('message', farewellMessage);
        }
        emitRoomPresenceDelta(user.room, 'leave', user, socket.id);
      }
      if (wasInWaitingRoom) {
        broadcastWaitingRoomToStaff();
      }
      emitPresenceDelta('leave', user);
      broadcastRoomsUpdate();
      io.emit('roomStatsUpdated', getRoomStatistics());
    }

    // Leave all Socket.IO rooms so logged-out client does not keep receiving room chat/media events
    for (const joinedRoom of Array.from(socket.rooms)) {
      if (joinedRoom !== socket.id) {
        try {
          socket.leave(joinedRoom);
        } catch {}
      }
    }

    broadcastActiveSessionsUpdate(uName);
    socket.emit('recentLoginsUpdated', getRecentLogins());
    socket.emit('loggedOutSuccess');
  });

  // User Presence State Change
  socket.on('userPresenceChange', ({ state }: { state: 'online' | 'away' | 'offline' }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;

    if (pendingAwayTimers.has(user.username.toLowerCase())) {
      clearTimeout(pendingAwayTimers.get(user.username.toLowerCase())!);
      pendingAwayTimers.delete(user.username.toLowerCase());
    }

    user.presenceState = state;
    if (state === 'online') {
      user.lastActiveTime = Date.now();
    }
    if (state === 'offline' && user.micSlot !== null) {
      const slots = getMicSlotsForRoom(user.room);
      const slot = slots.find((s) => s.slotNumber === user.micSlot);
      if (slot) slot.user = null;
      user.micSlot = null;
      user.isVoice = false;
      broadcastRoomMicSlots(user.room);
    }

    io.emit('userPresenceUpdated', { userId: user.id, username: user.username, state });
    emitRoomPresenceDelta(user.room, state === 'offline' ? 'leave' : 'update', user);
    emitPresenceDelta(state === 'offline' ? 'leave' : 'update', user);
  });

  // Sync Room Messages (tail messages + edits/reactions + deletions since reconnect)
  socket.on(
    'syncRoomMessages',
    ({ roomId, lastTimestamp, lastSyncAt }: { roomId: string; lastTimestamp?: number; lastSyncAt?: number }, callback) => {
      const reqUser = users.find((u) => u.id === socket.id);
      if (!reqUser || !reqUser.room || reqUser.room === 'خارج الغرف') {
        if (typeof callback === 'function') {
          callback({ messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        } else {
          socket.emit('syncedRoomMessages', { roomId: roomId || '', messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        }
        return;
      }

      if (typeof lastTimestamp !== 'number' || lastTimestamp <= 0) {
        if (typeof callback === 'function') {
          callback({ messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        } else {
          socket.emit('syncedRoomMessages', { roomId: reqUser.room, messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        }
        return;
      }

      if (messageRetentionLimits.ephemeralRoomsMode !== false && lastTimestamp < Date.now() - 5 * 60_000) {
        if (typeof callback === 'function') {
          callback({ messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        } else {
          socket.emit('syncedRoomMessages', { roomId: reqUser.room, messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        }
        return;
      }

      const requestedRoomId = resolveCanonicalRoomId(roomId || reqUser.room) || reqUser.room;
      if (requestedRoomId !== reqUser.room) {
        if (typeof callback === 'function') {
          callback({ messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        } else {
          socket.emit('syncedRoomMessages', { roomId: reqUser.room, messages: [], updatedMessages: [], deletedIds: [], serverSyncAt: Date.now() });
        }
        return;
      }

      const isAdminViewer = isSupremeHassan(reqUser) || hasPermission(reqUser.role, 'canDeleteMessage');
      const roomCfg = getRoomSettings(reqUser.room);
      const canSeeDeleted = isAdminViewer && Boolean(roomCfg.showDeletedNotice);
      const targetRoomLower = reqUser.room.trim().toLowerCase();
      const allRoomMsgs = chatHistory.filter(
        (m) => resolveCanonicalRoomId(m.room) === reqUser.room || m.room.trim().toLowerCase() === targetRoomLower
      );
      const roomLimit = messageRetentionLimits.roomMaxMessages || 200;
      const missed = allRoomMsgs
        .filter((m) => (!m.isDeleted || canSeeDeleted) && m.timestamp > lastTimestamp)
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
        .slice(-roomLimit)
        .map(sanitizeRoomMessageForClient);

      const syncCursor = typeof lastSyncAt === 'number' && lastSyncAt > 0 ? lastSyncAt : lastTimestamp;
      const updatedMessages = allRoomMsgs
        .filter(
          (m) =>
            m.timestamp <= lastTimestamp &&
            typeof m.updatedAt === 'number' &&
            m.updatedAt > syncCursor &&
            (!m.isDeleted || canSeeDeleted)
        )
        .map(sanitizeRoomMessageForClient);

      const deletedIds = Array.from(
        new Set([
          ...getRoomDeletedMessageIdsSince(reqUser.room, syncCursor),
          ...(canSeeDeleted
            ? []
            : allRoomMsgs
                .filter((m) => m.isDeleted && (m.deletedAt || m.updatedAt || 0) > syncCursor)
                .map((m) => m.id))
        ])
      );
      const serverSyncAt = Date.now();

      if (typeof callback === 'function') {
        callback({ messages: missed, updatedMessages, deletedIds, serverSyncAt });
      } else {
        socket.emit('syncedRoomMessages', {
          roomId: reqUser.room,
          messages: missed,
          updatedMessages,
          deletedIds,
          serverSyncAt
        });
      }
    }
  );
}
