import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  BannedRecord,
  ChatRoom,
  ConnectedUser,
  FilterAlert,
  JailedRecord,
  LikesThresholdSettings,
  MessageRetentionLimits,
  MutedRecord,
  PrivateMessage,
  RecentLoginEntry,
  RegisteredMemberInfo,
  RoomSettings,
  ServerSecuritySettings,
  StaffMemo,
  StoredMessage,
  StoryItem,
  UserSession,
  WallPost
} from '../../server.ts';
import type { ChatQualitySettings, WaitingRoomUserItem } from '../../src/types/chat.ts';
import type { RoleDefinition } from '../../src/utils/permissions.ts';

export interface AdminModerationPendingWarning {
  id: string;
  from: string;
  text: string;
  createdAt: number;
}

export interface AdminModerationMonitorEvent {
  id: string;
  type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn';
  description: string;
  actor: string;
  target?: string;
  time: string;
  timestamp: number;
}

export interface AdminActionValueObject {
  roomId?: string;
  name?: string;
  desc?: string;
  password?: string;
  isPasswordProtected?: boolean;
  voiceLimit?: number;
  bannerUrl?: string;
  micMaxDurationSeconds?: number;
  maxMembers?: number;
  durationMinutes?: number;
  reason?: string;
  title?: string;
  text?: string;
}

export interface AdminActionPayload {
  action: string;
  targetUsername?: string;
  value?: string | number | boolean | AdminActionValueObject;
  reason?: string;
}

export interface AdminActionContext {
  socket: Socket;
  deps: AdminModerationDeps;
  admin: ConnectedUser;
  action: string;
  targetUsername?: string;
  cleanTargetUsername: string;
  target: ConnectedUser | undefined;
  offlineMember: RegisteredMemberInfo | undefined;
  resolvedTargetName: string;
  value: AdminActionPayload['value'];
  reason?: string;
  executeRevealNicks: (admin: ConnectedUser | undefined, targetUsername: string) => void;
  executeGlobalBroadcast: (admin: ConnectedUser, title: string | undefined, text: string) => void;
  reportError?: (msg: string) => void;
}

export interface AdminModerationDeps {
  io: SocketIOServer;
  clientIp: string;
  WAITING_ROOM_ID: string;
  users: ConnectedUser[];
  registeredMembers: Record<string, RegisteredMemberInfo>;
  regMemberLowerKeyMap: Map<string, string>;
  adminPanelUsers: Map<string, ConnectedUser>;
  activeSessions: Map<string, UserSession>;
  usernameToSessionMap: Map<string, string>;
  uidToUsernameMap: Map<string, string>;
  bannedUsers: Set<string>;
  bannedIps: Set<string>;
  bannedRecords: Map<string, BannedRecord>;
  jailedUsernames: Set<string>;
  jailedIps: Set<string>;
  jailedRecords: Map<string, JailedRecord>;
  mutedUsers: Set<string>;
  mutedRecords: Map<string, MutedRecord>;
  kickedCooldownMap: Map<string, number>;
  ipToAccountsMap: Map<string, Set<string>>;
  ipToFingerprintMap: Map<string, string>;
  ipToDeviceMap: Map<string, string>;
  ipToCountryMap: Map<string, string>;
  fingerprintToAccountsMap: Map<string, Set<string>>;
  offlinePrivateMessages: Map<string, PrivateMessage[]>;
  pendingSocketWarnings: Map<string, AdminModerationPendingWarning[]>;
  privateChatHistory: Map<string, PrivateMessage[]>;
  wallPosts: WallPost[];
  storiesList: StoryItem[];
  recentLogins: RecentLoginEntry[];
  chatRooms: ChatRoom[];
  roomMicSlots: Record<string, Array<{ slotNumber: number; user: ConnectedUser | null }>>;
  roomSettingsMap: Record<string, RoomSettings>;
  roomPinnedMessages: Record<string, { id: string; username: string; text: string } | null>;
  roomPinnedMessagesMulti: Record<string, Array<{ id: string; username: string; text: string; pinnedBy?: string; pinnedAt: number }>>;
  roomPollsMap: Map<string, unknown[]>;
  activeLiveBroadcasts: Map<string, unknown>;
  chatHistory: StoredMessage[];
  pendingRoomBroadcastTimers: Map<string, NodeJS.Timeout>;
  rolesConfig: RoleDefinition[];
  filterAlerts: FilterAlert[];
  messageRetentionLimits: MessageRetentionLimits;
  getServerSecurity: () => ServerSecuritySettings;
  getChatQualitySettings: () => ChatQualitySettings;
  setChatQualitySettings: (next: ChatQualitySettings) => void;
  getLikesSettings: () => LikesThresholdSettings;
  setLikesSettings: (next: LikesThresholdSettings) => void;
  getStaffMemos: () => StaffMemo[];
  setStaffMemos: (next: StaffMemo[]) => void;
  getMonitoredWords: () => string[];
  setMonitoredWords: (next: string[]) => void;
  getMonitorLogs: () => AdminModerationMonitorEvent[];
  setMonitorLogs: (next: AdminModerationMonitorEvent[]) => void;
  findSocketUser: (socketId: string) => ConnectedUser | undefined;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  isUsernameSupremeHassan: (username?: string | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  getRegisteredMemberByDisplayName: (displayName?: string) => { key: string; member: RegisteredMemberInfo } | null;
  getRegisteredMemberByOriginalUsername: (originalName?: string) => { key: string; member: RegisteredMemberInfo } | null;
  isBotUsername: (username: string) => boolean;
  onBotRoomDeleted: (roomId: string) => void;
  onBotKicked: (username: string, room: string) => void;
  sanitizeText: (str?: string | null) => string;
  sanitizeUrl: (url?: string | null) => string;
  sanitizeCssValue: (val?: string | null) => string | undefined;
  expandShortcuts: (text: string) => string;
  hashPassword: (plain: string) => string;
  toPublicConnectedUser: (user: ConnectedUser, opts?: { includePii?: boolean }) => ConnectedUser;
  getPublicServerSecurity: (sec: ServerSecuritySettings) => Record<string, unknown>;
  emitToAuthorizedStaff: (event: string, payload: unknown, requiredPerm?: string) => void;
  broadcastAllUsers: () => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) => void;
  broadcastRecentLoginsToLobby: () => void;
  broadcastAllRegisteredMembers: () => void;
  emitRegisteredMemberDelta: (type: 'upsert' | 'delete', targetUsername: string, opts?: { previousUsername?: string }) => void;
  broadcastRoomUsers: (room: string) => void;
  sendRoomUsersSnapshot: (targetSocket: Socket, room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: ConnectedUser, excludeSocketId?: string) => void;
  broadcastRoomsUpdate: () => void;
  broadcastRoomMicSlots: (room: string, opts?: { skipClusterSync?: boolean }) => void;
  broadcastWaitingRoomToStaff: () => void;
  getMicSlotsForRoom: (room: string) => Array<{ slotNumber: number; user: ConnectedUser | null }>;
  getRoomSettings: (room: string) => RoomSettings;
  getRoomStatistics: () => unknown;
  findRoomDefinition: (roomId?: string) => ChatRoom | undefined;
  resolveCanonicalRoomId: (room?: string) => string | null;
  getWaitingRoomUsersPayload: () => WaitingRoomUserItem[];
  approveUserFromWaitingRoom: (targetUsername: string, approvedBy: string, overrideRoom?: string) => boolean;
  clearWaitingRoomTimer: (username?: string) => void;
  canPerformModeration: (actor: ConnectedUser, target: { id?: string; username: string; role: string } | undefined, action: string) => { allowed: boolean; reason?: string };
  collectBanTargetIdentity: (primaryUsername: string, extraIp?: string) => {
    liveTarget?: ConnectedUser;
    regTarget?: RegisteredMemberInfo;
    targetIp?: string;
    targetIpsList: string[];
    targetFingerprint?: string;
    targetFingerprintsList: string[];
    associatedAccounts: string[];
  };
  liftComprehensiveBan: (targetIdentifier: string) => { clearedAccounts: string[]; clearedIps: string[]; clearedFingerprintsCount: number };
  findActiveMuteMatch: (username?: string, clientIp?: string, rawFp?: unknown) => { isMuted: boolean; muteText: boolean; muteVoice: boolean };
  applyPersistentMute: (username: string, opts: { muteText: boolean; muteVoice: boolean; reason: string; actorName: string }) => { ok: boolean; error?: string };
  clearPersistentMute: (username: string, opts: { clearText: boolean; clearVoice: boolean; actorName: string }) => { resolvedUsername: string };
  isBannableIp: (ip?: string | null) => boolean;
  addFingerprintToBanSet: (fp?: string) => void;
  assignOrGetFlagNumber: (username: string, flag: string) => number | undefined;
  revokeUserSessionTokens: (options: { sessionToken?: string; username?: string; bumpVersion?: boolean; excludeToken?: string; skipClusterBroadcast?: boolean }) => void;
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
  registerActiveSession: (sess: UserSession) => void;
  persistActiveSessions: () => void;
  getOpaqueSessionId: (token: string) => string;
  getOpaqueUserId: (username: string) => string;
  issueCookieGrant: (sessionToken: string, username: string) => string;
  bumpMemberTokenVersion: (username?: string) => number;
  endActivePrivateCallForUser: (socketId?: string, username?: string, reason?: string) => void;
  cleanupUserLiveState: (socketId: string, onlyRoom?: string, usernameHint?: string) => void;
  releaseUserMic: (user: ConnectedUser, roomId?: string) => number | null;
  moveConnectedUserToRoom: (target: ConnectedUser, targetRoomId: string, options?: { actorUsername?: string; announceRooms?: boolean; customOldRoomText?: string; customNewRoomText?: string }) => void;
  ensureMediaUrlNotBase64: (url: string | undefined, options?: { allowLocalFallback?: boolean; folder?: string }) => Promise<string | undefined>;
  saveBans: () => void;
  saveMutes: () => void;
  saveJailed: () => void;
  syncModerationCluster: () => void;
  saveMembers: () => void;
  saveChatRooms: () => void;
  saveRoomSettings: (opts?: { roomId?: string; skipClusterSync?: boolean }) => void;
  saveRoomPinnedMessages: (opts?: { roomId?: string; skipClusterSync?: boolean }) => void;
  saveServerSecurity: () => void;
  saveChatQualitySettings: () => Promise<void> | void;
  saveLikesSettings: () => void;
  saveStaffMemos: () => void;
  saveMonitoredWords: () => void;
  saveAuditLogs: (immediate?: boolean) => void;
  saveMessageRetentionLimits: () => void;
  saveHistory: () => void;
  saveWallPosts: () => void;
  saveStories: () => void;
  saveRecentLogins: () => void;
  savePrivateChatHistory: () => void;
  saveOfflinePrivateMessages: () => void;
  savePendingSocketWarnings: () => void;
  saveWatchTogetherStates: () => void;
  pruneRoomChatHistory: (room?: string) => void;
  pruneWallPosts: () => void;
  prunePrivateChatHistory: (pairKey?: string) => void;
  getCurrentTimeString: () => string;
  getPmPairKey: (u1: string, u2: string) => string;
  getActiveStories: () => StoryItem[];
  getRecentLogins: () => RecentLoginEntry[];
  rebuildAuditMapsFromMembers: () => void;
  scheduleOrphanMediaCleanup: (urls: string[]) => void;
  checkHttpRateLimitAsync: (scope: string, key: string, maxRequests: number, windowMs: number) => Promise<boolean>;
  publishRoomChatUpsert: (msg: StoredMessage) => void;
  computeVersionHash: (val: unknown) => string;
  signSessionToken: (username: string, tokenVersion?: number) => string;
  syncRenameInCallsAndBroadcasts: (lowerOld: string, newName: string) => void;
  logMonitorEvent: (
    type: AdminModerationMonitorEvent['type'],
    message: string,
    actor: string,
    target?: string
  ) => void;
}
