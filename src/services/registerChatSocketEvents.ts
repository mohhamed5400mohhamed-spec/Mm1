import type React from 'react';
import { io, Socket } from 'socket.io-client';
import confetti from '../utils/confetti';
import { AudioMeshManager, type SharedMusicState, type SmartIsolationStatus } from '../utils/audioMesh';
import { LiveBroadcastAudioManager } from '../utils/liveBroadcastMedia';
import { sounds } from '../utils/soundEffects';
import { DEFAULT_AVATAR_SVG } from '../utils/avatarConstants';
import { resolveMemberBgUrl, type MembershipDesignCatalog } from '../constants/membershipDesigns';
import { seedBgAspect } from '../utils/bgDimensionsCache';
import { setServerChatQualitySettings, reportSocketRttLatency } from '../utils/networkQualityEngine';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';
import { getCachedVersions, readDeltaCache, saveDeltaCachePatch } from '../utils/clientDeltaCache';
import { getApiBaseUrl } from '../utils/apiBase';
import { loadUserPrefs, saveUserPrefs } from '../utils/userPrefsStorage';
import { APP_LOCAL_KEYS, APP_SESSION_KEYS, removeMigratedStorage, writeMigratedStorage } from '../utils/storageKeys';
import {
  compactStarredMessagesForStorage,
  compactStringListForStorage,
  IGNORED_USERS_LOCAL_CAP,
  IGNORED_USERS_LOCAL_MAX_BYTES
} from '../utils/compactLocalStorage';
import { DEFAULT_UI_SCALE_PERCENT, clampUiScalePercent } from '../utils/uiScale';
import type { ChatShortcut } from '../utils/chatShortcuts';
import { notifyPrivateMessage, notifyMention, sendBrowserNotification } from '../utils/browserNotifications';
import {
  requestScreenWakeLock,
  startSilentAudioKeepAlive,
  stopSilentAudioKeepAlive,
  isKeepAliveManuallyPaused,
  updateMediaSessionMetadata,
  notifySocketActivity,
  startHeartbeatWorker,
  stopHeartbeatWorker,
  setupVisibilityResync,
  registerBfCacheCallbacks,
  setPresenceAwayDelayMs,
  isPersistOnlineInBackground
} from '../utils/connectionKeepAlive';
import {
  syncServiceWorkerSession,
  updateServiceWorkerPresence,
  handoffToServiceWorkerBackground
} from '../utils/serviceWorkerKeepAlive';
import { mediaSessionManager } from '../utils/mediaSessionManager';
import { generateDeviceFingerprint } from '../utils/countryDetect';
import { DEFAULT_FALCON_CHAT_BANNER, DEFAULT_FALCON_AVATAR_ICON, type EmblemsConfig } from '../utils/emblemsSystem';
import type { CustomThemePreset } from '../constants/themeStyles';
import type { IncomingCallData, ActiveCallState, QueuedCallSignal } from '../components/PrivateCallOverlay';
import type { StoryHighlightItem } from '../components/InstagramStoryViewer';
import type { FloatingMediaItem } from '../components/FloatingMediaPlayer';
import type { RevealedNicksInfo } from '../components/AudioAlertsAndRevealModals';
import type {
  BannedRecord,
  RecentLoginEntry,
  RegisteredMemberSummary,
  RolePermissions,
  StaffMemo,
  StarredMessageItem,
  StoryViewerEntry,
  FilterAlertItem,
  OutboxPendingItem,
  User,
  StoryItem,
  Message,
  TypingUser,
  MicSlot,
  ProfileVisitorRecord,
  RoomLiveBroadcastState,
  WallPost,
  PrivateMessage,
  ChatRoom,
  MonitorEvent,
  RoleDefinition,
  PinnedRoomMessageItem,
  RoomPoll,
  RaiseHandEntry,
  WatchTogetherState,
  RoomStatData,
  LikesThresholdSettings,
  ServerSecuritySettings,
  MessageRetentionLimits,
  ChatQualitySettings
} from '../types/chat';
import { registerSocialAndMediaSocketEvents } from './socket/registerSocialAndMediaSocketEvents';

interface GlobalAppearanceSyncPayload {
  theme?: string;
  fontFamily?: string;
  fontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
  wallpaper?: string;
  bubbleStyle?: string;
  bannerUrl?: string;
  logoUrl?: string;
  customThemes?: CustomThemePreset[];
  memberBannerScale?: number;
  memberAvatarScale?: number;
}

interface RoomSettingsSyncPayload {
  room?: string;
  isChatLocked?: boolean;
  slowModeSeconds?: number;
  isVoiceLocked?: boolean;
  showDeletedNotice?: boolean;
  pinnedTopic?: string;
  settings?: {
    isChatLocked?: boolean;
    slowModeSeconds?: number;
    isVoiceLocked?: boolean;
    showDeletedNotice?: boolean;
    pinnedTopic?: string;
  };
}

interface InitialRosterSocketPayload {
  onlineCount: number;
  users: User[];
  rooms?: ChatRoom[];
  roomStats?: RoomStatData[];
  bannedList?: BannedRecord[];
  serverSecurity?: ServerSecuritySettings;
  staffMemos?: StaffMemo[];
  filterAlerts?: FilterAlertItem[];
  monitoredWords?: string[];
  shortcuts?: ChatShortcut[];
  likesSettings?: LikesThresholdSettings;
  marqueeTicker?: string;
  needsAdminSetup?: boolean;
  registeredMembersCount?: number;
  rolePermissions?: Record<string, RolePermissions>;
  generalWelcome?: { enabled: boolean; message: string; title: string };
  emblemsConfig?: EmblemsConfig;
  membershipDesignCatalog?: MembershipDesignCatalog;
  stories?: StoryItem[];
  wallPosts?: WallPost[];
  wallMeta?: { unreadHintTimestamps?: number[] };
  globalAppearance?: GlobalAppearanceSyncPayload;
  recentLogins?: RecentLoginEntry[];
  rolesConfig?: RoleDefinition[];
  messageRetentionLimits?: MessageRetentionLimits;
  chatQualitySettings?: ChatQualitySettings;
  versions?: Record<string, string | undefined>;
}

interface ChatConfigSyncPayload {
  rooms?: ChatRoom[];
  roomSettings?: RoomSettingsSyncPayload;
  globalAppearance?: GlobalAppearanceSyncPayload;
  emblemsConfig?: EmblemsConfig;
  membershipDesignCatalog?: MembershipDesignCatalog;
  rolesConfig?: RoleDefinition[];
  rolePermissions?: Record<string, RolePermissions>;
  generalWelcome?: { enabled: boolean; message: string; title: string };
  shortcuts?: ChatShortcut[];
  likesSettings?: Partial<LikesThresholdSettings>;
  messageRetentionLimits?: MessageRetentionLimits;
  serverSecurity?: Partial<ServerSecuritySettings>;
  chatQualitySettings?: ChatQualitySettings;
  recentLogins?: RecentLoginEntry[];
  versions?: Record<string, string | undefined>;
}

export interface SocketEventLiveDeps {
  keepAlivePlayerEnabled: boolean;
  triggerAnnouncementDisplay: (durationMs?: number) => void;
  flushPendingMessagesQueue: (targetSocket?: Socket | null) => void;
  pruneMessagesByRoomLimit: (msgs: Message[], roomMax: number) => Message[];
  persistPrivateMessagesSession: (msgs: PrivateMessage[], customLimit?: number) => void;
  getRoleLevel: (roleId?: string) => number;
  hasUserPermission: (user: User | null | undefined, permKey: string) => boolean;
  getRoleBadge: (role: string) => {
    title: string;
    short: string;
    badgeClass: string;
    borderClass: string;
    textClass: string;
    description: string;
  };
  triggerRoomSkeleton: () => void;
  dismissRoomSkeleton: () => void;
  buildKeepAliveMediaInfo: (username?: string, room?: string) => {
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
  };
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  triggerFloatingReaction: (emoji: string) => void;
  preloadPrivateCallOverlay: () => void;
  exchangeCookieGrant: (grant?: string) => Promise<boolean>;
  clearLocalSessionState: (clearMessages?: boolean) => void;
}

export interface RegisterChatSocketEventsParams {
  depsRef: React.MutableRefObject<SocketEventLiveDeps>;
  // Refs
  reconnectBannerDelaySecondsRef: React.MutableRefObject<number>;
  reconnectBannerTimerRef: React.MutableRefObject<number | null>;
  isForcedLoggedOutRef: React.MutableRefObject<boolean>;
  currentUserRef: React.MutableRefObject<User | null>;
  isIncognitoClientRef: React.MutableRefObject<boolean>;
  pendingMessagesQueueRef: React.MutableRefObject<OutboxPendingItem[]>;
  hasConnectedOnceRef: React.MutableRefObject<boolean>;
  messageRetentionLimitsRef: React.MutableRefObject<MessageRetentionLimits>;
  activeDrawerRef: React.MutableRefObject<'none' | 'users' | 'rooms' | 'pm' | 'wall' | 'settings' | 'profile'>;
  lastSeenWallTimeRef: React.MutableRefObject<number>;
  clientWallVersionRef: React.MutableRefObject<string | undefined>;
  wallPostsRef: React.MutableRefObject<WallPost[]>;
  floatingLikeTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  regMembersVersionRef: React.MutableRefObject<string | undefined>;
  allConnectedUsersRef: React.MutableRefObject<User[]>;
  lastWatchVideoKeyRef: React.MutableRefObject<string>;
  liveGiftOverlayEnabledRef: React.MutableRefObject<boolean>;
  batterySaverRef: React.MutableRefObject<boolean>;
  liveGiftOverlayTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  ignoredUsersSetRef: React.MutableRefObject<Set<string>>;
  isNearBottomRef: React.MutableRefObject<boolean>;
  allNotificationsDisabledRef: React.MutableRefObject<boolean>;
  fetchedPmHistoryPartnersRef: React.MutableRefObject<Set<string>>;
  roomEntryTimestampRef: React.MutableRefObject<number>;
  floatingVideoStateRef: React.MutableRefObject<FloatingMediaItem | null>;
  pendingCallActionRef: React.MutableRefObject<{
    type: 'answer' | 'reject';
    callId: string;
    toId?: string;
    toUsername: string;
  } | null>;
  messagesRef: React.MutableRefObject<Message[]>;
  audioManagerRef: React.MutableRefObject<AudioMeshManager | null>;
  selectedPmUserRef: React.MutableRefObject<User | null>;
  pmMutedUsersRef: React.MutableRefObject<string[]>;
  hideTypingAndReadRef: React.MutableRefObject<boolean>;
  rosterUsersRef: React.MutableRefObject<User[]>;
  liveAudioManagerRef: React.MutableRefObject<LiveBroadcastAudioManager | null>;
  liveFrameIntervalRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  liveMediaStreamRef: React.MutableRefObject<MediaStream | null>;
  isSpeakerMutedRef: React.MutableRefObject<boolean>;
  callOverlaySignalReadyRef: React.MutableRefObject<boolean>;
  activeCallRef: React.MutableRefObject<ActiveCallState | null>;
  incomingCallRef: React.MutableRefObject<IncomingCallData | null>;
  earlyCallSignalsRef: React.MutableRefObject<QueuedCallSignal[]>;
  socketRef: React.MutableRefObject<Socket | null>;
  entranceEffectEnabledRef: React.MutableRefObject<boolean>;
  vipEntranceTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>;
  roomMessagesCacheRef: React.MutableRefObject<
    Map<string, { messages: Message[]; hasMore: boolean; cachedAt: number }>
  >;
  roomHistoryMetaHasMoreRef: React.MutableRefObject<Map<string, boolean>>;
  isPendingRestoreHistoryRef: React.MutableRefObject<boolean>;
  lastRoomSyncAtRef: React.MutableRefObject<number>;
  forceRoomScrollBottomRef: React.MutableRefObject<boolean>;
  // State Setters
  setAppearanceReady: React.Dispatch<React.SetStateAction<boolean>>;
  setIsConnected: React.Dispatch<React.SetStateAction<boolean>>;
  setConnectionState: React.Dispatch<React.SetStateAction<'connected' | 'reconnecting' | 'disconnected'>>;
  setLoginError: React.Dispatch<React.SetStateAction<string | null>>;
  setPingLatency: React.Dispatch<React.SetStateAction<number | null>>;
  setIsSubmitting: React.Dispatch<React.SetStateAction<boolean>>;
  setStoriesList: React.Dispatch<React.SetStateAction<StoryItem[]>>;
  setOnlineCount: React.Dispatch<React.SetStateAction<number>>;
  setRosterUsers: React.Dispatch<React.SetStateAction<User[]>>;
  setNeedsAdminSetup: React.Dispatch<React.SetStateAction<boolean>>;
  setRegisteredMembersCount: React.Dispatch<React.SetStateAction<number>>;
  setAllConnectedUsers: React.Dispatch<React.SetStateAction<User[]>>;
  setRoomsList: React.Dispatch<React.SetStateAction<ChatRoom[]>>;
  setRoomStatsData: React.Dispatch<React.SetStateAction<RoomStatData[]>>;
  setServerSecurity: React.Dispatch<React.SetStateAction<ServerSecuritySettings>>;
  setFilterAlertsList: React.Dispatch<React.SetStateAction<FilterAlertItem[]>>;
  setFilterAlertsCount: React.Dispatch<React.SetStateAction<number>>;
  setMonitoredWordsList: React.Dispatch<React.SetStateAction<string[]>>;
  setShortcuts: React.Dispatch<React.SetStateAction<ChatShortcut[]>>;
  setLikesSettings: React.Dispatch<React.SetStateAction<LikesThresholdSettings>>;
  setRolePermissions: React.Dispatch<React.SetStateAction<Record<string, RolePermissions>>>;
  setGeneralWelcome: React.Dispatch<React.SetStateAction<{ enabled: boolean; message: string; title: string }>>;
  setEmblemsConfig: React.Dispatch<React.SetStateAction<EmblemsConfig>>;
  setFalconChatBanner: React.Dispatch<React.SetStateAction<string>>;
  setFalconAvatarIcon: React.Dispatch<React.SetStateAction<string>>;
  setMembershipDesignCatalog: React.Dispatch<React.SetStateAction<MembershipDesignCatalog>>;
  setWallPosts: React.Dispatch<React.SetStateAction<WallPost[]>>;
  setUnreadWallCount: React.Dispatch<React.SetStateAction<number>>;
  setCustomThemes: React.Dispatch<React.SetStateAction<CustomThemePreset[]>>;
  setActiveTheme: React.Dispatch<React.SetStateAction<string>>;
  setFontFamily: React.Dispatch<React.SetStateAction<string>>;
  setChatFontWeight: React.Dispatch<React.SetStateAction<'thin' | 'normal' | 'default' | 'bold' | 'black'>>;
  setMemberBannerScale: React.Dispatch<React.SetStateAction<number>>;
  setMemberAvatarScale: React.Dispatch<React.SetStateAction<number>>;
  setActiveWallpaper: React.Dispatch<React.SetStateAction<string>>;
  setBubbleStyle: React.Dispatch<React.SetStateAction<string>>;
  setRecentLogins: React.Dispatch<React.SetStateAction<RecentLoginEntry[]>>;
  setRolesConfig: React.Dispatch<React.SetStateAction<RoleDefinition[]>>;
  setMessageRetentionLimits: React.Dispatch<React.SetStateAction<MessageRetentionLimits>>;
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setPrivateMessages: React.Dispatch<React.SetStateAction<PrivateMessage[]>>;
  setChatQualitySettings: React.Dispatch<React.SetStateAction<ChatQualitySettings>>;
  setRoomSettings: React.Dispatch<
    React.SetStateAction<{ isChatLocked: boolean; slowModeSeconds: number; isVoiceLocked: boolean; showDeletedNotice?: boolean }>
  >;
  setPinnedTopic: React.Dispatch<React.SetStateAction<string>>;
  setMonitorLogs: React.Dispatch<React.SetStateAction<MonitorEvent[]>>;
  setProfileTargetUser: React.Dispatch<React.SetStateAction<User | null>>;
  setSelectedPmUser: React.Dispatch<React.SetStateAction<User | null>>;
  setSettingName: React.Dispatch<React.SetStateAction<string>>;
  setSettingQuote: React.Dispatch<React.SetStateAction<string>>;
  setSettingNameColor: React.Dispatch<React.SetStateAction<string>>;
  setSettingTextColor: React.Dispatch<React.SetStateAction<string>>;
  setSettingStatusColor: React.Dispatch<React.SetStateAction<string>>;
  setProfileVisitorsList: React.Dispatch<React.SetStateAction<ProfileVisitorRecord[]>>;
  setFloatingLikeAlert: React.Dispatch<
    React.SetStateAction<{ fromUsername: string; fromAvatar?: string; flag?: string; likes: number } | null>
  >;
  setGiftReceivedAlert: React.Dispatch<
    React.SetStateAction<{
      fromUsername: string;
      fromAvatar?: string;
      giftTitle: string;
      giftUrl: string;
      giftMessage?: string;
    } | null>
  >;
  setRevealedNicksData: React.Dispatch<React.SetStateAction<RevealedNicksInfo | null>>;
  setShowRevealedNicksModal: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLoadingRegisteredMembers: React.Dispatch<React.SetStateAction<boolean>>;
  setAllRegisteredMembers: React.Dispatch<React.SetStateAction<RegisteredMemberSummary[]>>;
  setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
  setPinnedChatMessage: React.Dispatch<React.SetStateAction<{ id: string; username: string; text: string } | null>>;
  setPinnedMessagesMulti: React.Dispatch<React.SetStateAction<PinnedRoomMessageItem[]>>;
  setLoadingOlderRoomMsgs: React.Dispatch<React.SetStateAction<boolean>>;
  setHasMoreOlderRoomMsgs: React.Dispatch<React.SetStateAction<boolean>>;
  setRoomPolls: React.Dispatch<React.SetStateAction<RoomPoll[]>>;
  setRaiseHandQueue: React.Dispatch<React.SetStateAction<RaiseHandEntry[]>>;
  setWatchTogetherState: React.Dispatch<React.SetStateAction<WatchTogetherState | null>>;
  setShowWatchTogetherModal: React.Dispatch<React.SetStateAction<boolean>>;
  setWatchTogetherFolded: React.Dispatch<React.SetStateAction<boolean>>;
  setLoadingOlderPm: React.Dispatch<React.SetStateAction<boolean>>;
  setHasMoreOlderPm: React.Dispatch<React.SetStateAction<boolean>>;
  setProfileHighlightsMap: React.Dispatch<React.SetStateAction<Record<string, StoryHighlightItem[]>>>;
  setMyArchivedStories: React.Dispatch<
    React.SetStateAction<
      Array<{
        id: string;
        title: string;
        mediaUrl: string;
        mediaType: 'image' | 'video';
        createdAt: number;
        archivedAt: number;
      }>
    >
  >;
  setBookmarkedWallIds: React.Dispatch<React.SetStateAction<string[]>>;
  setLoadingMoreWallPosts: React.Dispatch<React.SetStateAction<boolean>>;
  setHasMoreWallPosts: React.Dispatch<React.SetStateAction<boolean>>;
  setTypingUsers: React.Dispatch<React.SetStateAction<TypingUser[]>>;
  setPmTypingUsers: React.Dispatch<
    React.SetStateAction<Record<string, { username: string; avatarUrl?: string; nameBannerUrl?: string; lastTypedAt: number }>>
  >;
  setActiveAdminSiren: React.Dispatch<React.SetStateAction<{ from: string; message: string; timestamp: number } | null>>;
  setReceivedOfficialWarning: React.Dispatch<
    React.SetStateAction<{ id?: string; from: string; text: string; createdAt?: number } | null>
  >;
  setPendingWarningsQueue: React.Dispatch<
    React.SetStateAction<Array<{ id?: string; from: string; text: string; createdAt?: number }>>
  >;
  setEditingPmId: React.Dispatch<React.SetStateAction<string | null>>;
  setPmReplyingTo: React.Dispatch<React.SetStateAction<{ id: string; username: string; text: string } | null>>;
  setCriticalBroadcast: React.Dispatch<
    React.SetStateAction<{ id: string; title: string; text: string; sender: string; senderRole: string; time: string } | null>
  >;
  setLiveMediaStream: React.Dispatch<React.SetStateAction<MediaStream | null>>;
  setIsBroadcastingLive: React.Dispatch<React.SetStateAction<boolean>>;
  setIsWatchingLive: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveMinimized: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveCameraOff: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveMicMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setIsLiveScreenSharing: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveRoomLiveBroadcast: React.Dispatch<React.SetStateAction<RoomLiveBroadcastState | null>>;
  setLiveRemoteVideoFrame: React.Dispatch<React.SetStateAction<string | null>>;
  setLiveRemoteVideoStream: React.Dispatch<React.SetStateAction<MediaStream | null>>;
  setIsLiveViewerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveAudioBlocked: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceAutoplayBlocked: React.Dispatch<React.SetStateAction<boolean>>;
  setWaitingRoomInfo: React.Dispatch<
    React.SetStateAction<{ targetRoom: string; reason: string; welcomeMessage?: string; enteredAt: number } | null>
  >;
  setSettingAvatar: React.Dispatch<React.SetStateAction<string>>;
  setNameGradient: React.Dispatch<React.SetStateAction<string>>;
  setChatFontSize: React.Dispatch<React.SetStateAction<'sm' | 'base' | 'lg' | 'xl'>>;
  setUiScalePercent: React.Dispatch<React.SetStateAction<number>>;
  setPmPrivacyMode: React.Dispatch<React.SetStateAction<'all' | 'friends' | 'none'>>;
  setIsPmDisabled: React.Dispatch<React.SetStateAction<boolean>>;
  setHideTypingAndRead: React.Dispatch<React.SetStateAction<boolean>>;
  setBatterySaver: React.Dispatch<React.SetStateAction<boolean>>;
  setEntranceEffectEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveGiftOverlayEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setUnreadPerUser: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  setLiveGiftOverlay: React.Dispatch<
    React.SetStateAction<{
      id: string;
      fromUsername: string;
      toUsername: string;
      giftTitle: string;
      giftUrl: string;
      giftMessage?: string;
    } | null>
  >;
  setUnreadMentionIds: React.Dispatch<React.SetStateAction<string[]>>;
  setUnreadRoomMsgCount: React.Dispatch<React.SetStateAction<number>>;
  setFirstUnreadRoomMsgId: React.Dispatch<React.SetStateAction<string | null>>;
  setMicSlots: React.Dispatch<React.SetStateAction<MicSlot[]>>;
  setMicActionSlot: React.Dispatch<React.SetStateAction<{ slotNumber: number; slotUser: User | null } | null>>;
  setIgnoredUsers: React.Dispatch<React.SetStateAction<string[]>>;
  setStarredMessages: React.Dispatch<React.SetStateAction<Array<{ id: string; username: string; displayName?: string; text: string; time: string }>>>;
  setPmPinnedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  setPmMutedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  setPmArchivedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  setUserFriends: React.Dispatch<React.SetStateAction<string[]>>;
  setDailyStreakCount: React.Dispatch<React.SetStateAction<number>>;
  setDailyRewardClaimedToday: React.Dispatch<React.SetStateAction<boolean>>;
  setNotificationCount: React.Dispatch<React.SetStateAction<number>>;
  setActiveDrawer: React.Dispatch<
    React.SetStateAction<'none' | 'users' | 'rooms' | 'pm' | 'wall' | 'settings' | 'profile'>
  >;
  setLiveViewerCount: React.Dispatch<React.SetStateAction<number>>;
  setForcedLogoutInfo: React.Dispatch<React.SetStateAction<{ show: boolean; message: string; timestamp: number } | null>>;
  setActiveCall: React.Dispatch<React.SetStateAction<ActiveCallState | null>>;
  setIncomingCall: React.Dispatch<React.SetStateAction<IncomingCallData | null>>;
  setSocket: React.Dispatch<React.SetStateAction<Socket | null>>;
  setMicVolume: React.Dispatch<React.SetStateAction<number>>;
  setSharedMusicState: React.Dispatch<React.SetStateAction<SharedMusicState>>;
  setSmartIsolationStatus: React.Dispatch<React.SetStateAction<SmartIsolationStatus>>;
  setAudioManager: React.Dispatch<React.SetStateAction<AudioMeshManager | null>>;
  setMicTurnTimers: React.Dispatch<
    React.SetStateAction<Record<number, { endsAt: number; totalSeconds: number; username: string }>>
  >;
  setVipEntranceBanner: React.Dispatch<
    React.SetStateAction<{ username: string; displayName: string; role: string; avatarUrl?: string; nameGradient?: string } | null>
  >;
  setLiveQuizBanner: React.Dispatch<
    React.SetStateAction<{ question: string; pointsReward: number; winner?: string | null; status: string } | null>
  >;
  setLiveChallengeInvite: React.Dispatch<
    React.SetStateAction<{ id: string; challenger: string; gameType: string } | null>
  >;
  setWallActivityNotifications: React.Dispatch<
    React.SetStateAction<
      Array<{
        id: string;
        type: 'like' | 'comment';
        postId: string;
        actorUsername: string;
        actorDisplayName: string;
        actorAvatar?: string;
        snippet?: string;
        timestamp: number;
        read?: boolean;
      }>
    >
  >;
}

export function registerChatSocketEvents(params: RegisterChatSocketEventsParams): () => void {
  const {
    depsRef,
    reconnectBannerDelaySecondsRef,
    reconnectBannerTimerRef,
    isForcedLoggedOutRef,
    currentUserRef,
    isIncognitoClientRef,
    pendingMessagesQueueRef,
    hasConnectedOnceRef,
    messageRetentionLimitsRef,
    activeDrawerRef,
    lastSeenWallTimeRef,
    clientWallVersionRef,
    wallPostsRef,
    floatingLikeTimerRef,
    regMembersVersionRef,
    allConnectedUsersRef,
    lastWatchVideoKeyRef,
    liveGiftOverlayEnabledRef,
    batterySaverRef,
    liveGiftOverlayTimerRef,
    ignoredUsersSetRef,
    isNearBottomRef,
    allNotificationsDisabledRef,
    fetchedPmHistoryPartnersRef,
    roomEntryTimestampRef,
    floatingVideoStateRef,
    pendingCallActionRef,
    messagesRef,
    audioManagerRef,
    selectedPmUserRef,
    pmMutedUsersRef,
    hideTypingAndReadRef,
    rosterUsersRef,
    liveAudioManagerRef,
    liveFrameIntervalRef,
    liveMediaStreamRef,
    isSpeakerMutedRef,
    activeCallRef,
    incomingCallRef,
    earlyCallSignalsRef,
    setActiveCall,
    setIncomingCall,
    socketRef,
    vipEntranceTimerRef,
    roomMessagesCacheRef,
    roomHistoryMetaHasMoreRef,
    isPendingRestoreHistoryRef,
    lastRoomSyncAtRef,
    forceRoomScrollBottomRef,
    setAppearanceReady,
    setIsConnected,
    setConnectionState,
    setLoginError,
    setPingLatency,
    setIsSubmitting,
    setStoriesList,
    setOnlineCount,
    setRosterUsers,
    setNeedsAdminSetup,
    setRegisteredMembersCount,
    setAllConnectedUsers,
    setRoomsList,
    setRoomStatsData,
    setServerSecurity,
    setFilterAlertsList,
    setFilterAlertsCount,
    setMonitoredWordsList,
    setShortcuts,
    setLikesSettings,
    setRolePermissions,
    setGeneralWelcome,
    setEmblemsConfig,
    setFalconChatBanner,
    setFalconAvatarIcon,
    setMembershipDesignCatalog,
    setWallPosts,
    setUnreadWallCount,
    setCustomThemes,
    setActiveTheme,
    setFontFamily,
    setChatFontWeight,
    setMemberBannerScale,
    setMemberAvatarScale,
    setActiveWallpaper,
    setBubbleStyle,
    setRecentLogins,
    setRolesConfig,
    setMessageRetentionLimits,
    setMessages,
    setPrivateMessages,
    setChatQualitySettings,
    setRoomSettings,
    setPinnedTopic,
    setMonitorLogs,
    setProfileTargetUser,
    setSelectedPmUser,
    setSettingName,
    setSettingQuote,
    setSettingNameColor,
    setSettingTextColor,
    setSettingStatusColor,
    setProfileVisitorsList,
    setFloatingLikeAlert,
    setGiftReceivedAlert,
    setRevealedNicksData,
    setShowRevealedNicksModal,
    setIsLoadingRegisteredMembers,
    setAllRegisteredMembers,
    setCurrentUser,
    setPinnedChatMessage,
    setPinnedMessagesMulti,
    setLoadingOlderRoomMsgs,
    setHasMoreOlderRoomMsgs,
    setRoomPolls,
    setRaiseHandQueue,
    setWatchTogetherState,
    setShowWatchTogetherModal,
    setWatchTogetherFolded,
    setLoadingOlderPm,
    setHasMoreOlderPm,
    setProfileHighlightsMap,
    setMyArchivedStories,
    setBookmarkedWallIds,
    setLoadingMoreWallPosts,
    setHasMoreWallPosts,
    setTypingUsers,
    setPmTypingUsers,
    setActiveAdminSiren,
    setReceivedOfficialWarning,
    setPendingWarningsQueue,
    setEditingPmId,
    setPmReplyingTo,
    setCriticalBroadcast,
    setLiveMediaStream,
    setIsBroadcastingLive,
    setIsWatchingLive,
    setIsLiveMinimized,
    setIsLiveCameraOff,
    setIsLiveMicMuted,
    setIsLiveScreenSharing,
    setActiveRoomLiveBroadcast,
    setLiveRemoteVideoFrame,
    setLiveRemoteVideoStream,
    setIsLiveViewerMuted,
    setLiveAudioBlocked,
    setVoiceAutoplayBlocked,
    setWaitingRoomInfo,
    setSettingAvatar,
    setNameGradient,
    setChatFontSize,
    setUiScalePercent,
    setPmPrivacyMode,
    setIsPmDisabled,
    setHideTypingAndRead,
    setBatterySaver,
    setEntranceEffectEnabled,
    setLiveGiftOverlayEnabled,
    setUnreadPerUser,
    setLiveGiftOverlay,
    setUnreadMentionIds,
    setUnreadRoomMsgCount,
    setFirstUnreadRoomMsgId,
    setMicSlots,
    setMicActionSlot,
    setIgnoredUsers,
    setStarredMessages,
    setPmPinnedUsers,
    setPmMutedUsers,
    setPmArchivedUsers,
    setUserFriends,
    setDailyStreakCount,
    setDailyRewardClaimedToday,
    setNotificationCount,
    setActiveDrawer,
    setSocket,
    setMicVolume,
    setSharedMusicState,
    setSmartIsolationStatus,
    setAudioManager
  } = params;

  const falconIcon = DEFAULT_AVATAR_SVG;

  try {
    localStorage.removeItem('falcon_saved_profile');
  } catch {}

  const remoteServerUrl = getApiBaseUrl() || undefined;
  const socketOptions = {
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 300,
    reconnectionDelayMax: 1500,
    randomizationFactor: 0.1,
    timeout: 12000,
    transports: ['websocket', 'polling'],
    upgrade: true,
    rememberUpgrade: true,
    autoConnect: true,
    withCredentials: true,
    auth: {
      cachedVersions: getCachedVersions()
    }
  };
  const s = remoteServerUrl ? io(remoteServerUrl, socketOptions) : io(socketOptions);

  s.onAny(() => {
    notifySocketActivity();
  });
  const attachEngineActivityListeners = () => {
    try {
      const eng = (
        s.io as unknown as {
          engine?: {
            __activityHooked?: boolean;
            on?: (event: string, listener: () => void) => void;
          };
        }
      )?.engine;
      if (!eng || eng.__activityHooked) return;
      eng.__activityHooked = true;
      eng.on?.('packet', () => notifySocketActivity());
      eng.on?.('heartbeat', () => notifySocketActivity());
    } catch {}
  };

  const appearanceFallbackTimer = window.setTimeout(() => setAppearanceReady(true), 3500);
  let adminSirenTimer: number | null = null;

  s.on('connect', () => {
    notifySocketActivity();
    attachEngineActivityListeners();
    updateServiceWorkerPresence({ socketConnected: true });
    if (reconnectBannerTimerRef.current) {
      window.clearTimeout(reconnectBannerTimerRef.current);
      reconnectBannerTimerRef.current = null;
    }
    setIsConnected(true);
    setConnectionState('connected');
    setLoginError(null);

    if (isForcedLoggedOutRef.current) {
      return;
    }

    if (currentUserRef.current) {
      s.emit('restoreSession', {
        username: currentUserRef.current.username,
        room: currentUserRef.current?.room || 'الغرفة العامة',
        deviceFingerprint: generateDeviceFingerprint().fingerprintId,
        isIncognito: isIncognitoClientRef.current,
        presenceState:
          isPersistOnlineInBackground() || typeof document === 'undefined' || !document.hidden
            ? 'online'
            : 'away',
        cachedVersions: getCachedVersions()
      });
    } else {
      try {
        const pendingAdminRoom = sessionStorage.getItem('hassan_admin_switch_room');
        if (pendingAdminRoom) {
          sessionStorage.removeItem('hassan_admin_switch_room');
          fetch(`${getApiBaseUrl()}/api/auth/session`, { credentials: 'include' })
            .then((res) => (res.ok ? res.json() : null))
            .then((authData) => {
              if (authData?.authenticated && s.connected) {
                s.emit('restoreSession', {
                  username: authData.username || loadUserPrefs().username,
                  room: pendingAdminRoom,
                  deviceFingerprint: generateDeviceFingerprint().fingerprintId,
                  isIncognito: isIncognitoClientRef.current,
                  presenceState: 'online',
                  cachedVersions: getCachedVersions()
                });
              }
            })
            .catch(() => {});
        }
      } catch {}
    }

    if (!currentUserRef.current && pendingMessagesQueueRef.current.length > 0) {
      depsRef.current.flushPendingMessagesQueue(s);
    }

    const isBackgroundReconnect = hasConnectedOnceRef.current && Boolean(currentUserRef.current);
    hasConnectedOnceRef.current = true;

    s.emit('keepAlivePing', { timestamp: Date.now() });
    if (isBackgroundReconnect) {
      s.emit('syncChatConfig', {
        roomId: currentUserRef.current?.room || 'الغرفة العامة',
        cachedVersions: getCachedVersions()
      });
    }
  });

  s.on('keepAlivePong', (data: { timestamp: number; clientTimestamp?: number }) => {
    notifySocketActivity();
    if (data?.clientTimestamp) {
      const latency = Math.max(1, Date.now() - data.clientTimestamp);
      setPingLatency(latency);
      reportSocketRttLatency(latency);
    }
  });

  startHeartbeatWorker(s);

  const scheduleReconnectingBanner = () => {
    if (reconnectBannerTimerRef.current) return;
    const delayMs = Math.max(1, reconnectBannerDelaySecondsRef.current || 10) * 1000;
    reconnectBannerTimerRef.current = window.setTimeout(() => {
      reconnectBannerTimerRef.current = null;
      if (!s.connected && currentUserRef.current && !isForcedLoggedOutRef.current) {
        setConnectionState('reconnecting');
      }
    }, delayMs);
  };

  s.on('connect_error', () => {
    setIsConnected(false);
    setIsSubmitting(false);
    if (currentUserRef.current && !isForcedLoggedOutRef.current) {
      scheduleReconnectingBanner();
    } else {
      setConnectionState('disconnected');
    }
  });

  s.on('storiesUpdated', (stories: StoryItem[]) => {
    const next = stories || [];
    setStoriesList(next);
    saveDeltaCachePatch({
      data: { stories: next }
    });
  });

  s.on('storiesNotModified', (payload?: { version?: string }) => {
    if (payload?.version) {
      saveDeltaCachePatch({ versions: { stories: payload.version } });
    }
  });

  s.on('disconnect', (reason) => {
    setIsConnected(false);
    updateServiceWorkerPresence({ socketConnected: false });
    if (currentUserRef.current && !isForcedLoggedOutRef.current) {
      if (typeof document !== 'undefined' && document.hidden && isPersistOnlineInBackground()) {
        handoffToServiceWorkerBackground('background', false);
      }
      scheduleReconnectingBanner();
    } else {
      setConnectionState('disconnected');
    }
    if (reason === 'io server disconnect' && !isForcedLoggedOutRef.current) {
      s.connect();
    }
  });

  s.on('initialRoster', (data: InitialRosterSocketPayload) => {
    setOnlineCount(
      typeof data.onlineCount === 'number'
        ? data.onlineCount
        : (data.users || []).filter((u) => u.presenceState !== 'offline').length
    );
    setRosterUsers(data.users || []);
    if (typeof data.needsAdminSetup === 'boolean') {
      setNeedsAdminSetup(data.needsAdminSetup);
    }
    if (typeof data.registeredMembersCount === 'number') {
      setRegisteredMembersCount(data.registeredMembersCount);
    }
    if (Array.isArray(data.users)) {
      setAllConnectedUsers(data.users);
    }
    if (Array.isArray(data.rooms)) {
      setRoomsList(data.rooms);
    }
    if (data.roomStats) {
      setRoomStatsData(data.roomStats);
    }
    if (data.serverSecurity) {
      const incomingSecurity = data.serverSecurity;
      setServerSecurity((prev) => ({ ...prev, ...incomingSecurity }));
      if (typeof incomingSecurity.awayDelaySeconds === 'number') {
        setPresenceAwayDelayMs(incomingSecurity.awayDelaySeconds * 1000);
      }
      if (typeof incomingSecurity.reconnectBannerDelaySeconds === 'number') {
        reconnectBannerDelaySecondsRef.current = incomingSecurity.reconnectBannerDelaySeconds;
      }
    }
    if (data.filterAlerts) {
      setFilterAlertsList(data.filterAlerts);
      setFilterAlertsCount(data.filterAlerts.length);
    }
    if (data.monitoredWords) {
      setMonitoredWordsList(data.monitoredWords);
    }
    if (data.shortcuts) {
      setShortcuts(data.shortcuts);
    }
    if (data.likesSettings) {
      setLikesSettings(data.likesSettings);
    }
    if (data.rolePermissions) {
      setRolePermissions(data.rolePermissions);
    }
    if (data.generalWelcome) {
      setGeneralWelcome(data.generalWelcome);
    }
    if (!currentUserRef.current && (data.marqueeTicker || (data.serverSecurity && data.serverSecurity.marqueeTicker))) {
      depsRef.current.triggerAnnouncementDisplay(8000);
    }
    if (data.emblemsConfig) {
      const serverEmblems = data.emblemsConfig;
      setEmblemsConfig(serverEmblems);
      if (serverEmblems.falconChatBanner) {
        setFalconChatBanner(serverEmblems.falconChatBanner);
      }
      if (serverEmblems.falconAvatarIcon) {
        setFalconAvatarIcon(serverEmblems.falconAvatarIcon);
      }
    }
    if (data.membershipDesignCatalog) {
      setMembershipDesignCatalog(data.membershipDesignCatalog);
    }
    if (data.stories) {
      setStoriesList(data.stories);
    }
    if (data.wallPosts && Array.isArray(data.wallPosts)) {
      const wallCap = Math.max(
        1,
        Number(data.messageRetentionLimits?.wallMaxPosts || messageRetentionLimitsRef.current?.wallMaxPosts) || 100
      );
      setWallPosts(data.wallPosts.slice(0, wallCap));
    } else if (data.wallMeta && typeof data.wallMeta === 'object') {
      const wm = data.wallMeta;
      if (activeDrawerRef.current !== 'wall' && Array.isArray(wm.unreadHintTimestamps)) {
        const unread = wm.unreadHintTimestamps.filter((ts) => ts > lastSeenWallTimeRef.current).length;
        setUnreadWallCount(unread);
      }
    }
    if (data.globalAppearance) {
      const ga = data.globalAppearance;
      const curUsr = currentUserRef.current;
      if (Array.isArray(ga.customThemes)) {
        setCustomThemes(ga.customThemes);
      }
      if (ga.theme && !curUsr?.theme) {
        setActiveTheme(ga.theme);
        saveUserPrefs({ theme: ga.theme });
      }
      if (ga.fontFamily && !curUsr?.fontFamily) {
        setFontFamily(ga.fontFamily);
        saveUserPrefs({ fontFamily: ga.fontFamily });
      }
      if (ga.fontWeight && !curUsr?.fontWeight) {
        setChatFontWeight(ga.fontWeight);
        saveUserPrefs({ chatFontWeight: ga.fontWeight });
      }
      if (ga.wallpaper && !curUsr?.wallpaper) {
        setActiveWallpaper(ga.wallpaper);
        saveUserPrefs({ wallpaper: ga.wallpaper });
      }
      if (ga.bubbleStyle && !curUsr?.bubbleStyle) {
        setBubbleStyle(ga.bubbleStyle);
        saveUserPrefs({ bubbleStyle: ga.bubbleStyle });
      }
      if (ga.bannerUrl) {
        setFalconChatBanner(ga.bannerUrl);
      }
      if (ga.logoUrl) {
        setFalconAvatarIcon(ga.logoUrl);
      }
      if (typeof ga.memberBannerScale === 'number' && Number.isFinite(ga.memberBannerScale)) {
        const clampedBanner = Math.min(240, Math.max(60, Math.round(ga.memberBannerScale)));
        setMemberBannerScale(clampedBanner);
        saveUserPrefs({ memberBannerScale: clampedBanner });
      }
      if (typeof ga.memberAvatarScale === 'number' && Number.isFinite(ga.memberAvatarScale)) {
        const clampedAvatar = Math.min(240, Math.max(60, Math.round(ga.memberAvatarScale)));
        setMemberAvatarScale(clampedAvatar);
        saveUserPrefs({ memberAvatarScale: clampedAvatar });
      }
    }
    let mappedRecentLogins: RecentLoginEntry[] | undefined;
    if (data.recentLogins && Array.isArray(data.recentLogins)) {
      const list: RecentLoginEntry[] = data.recentLogins.map((e) => ({
        username: e.username,
        displayName: e.displayName || e.username,
        avatar: e.avatar || e.avatarUrl || falconIcon,
        avatarUrl: e.avatarUrl || e.avatar || falconIcon,
        nameBannerUrl: e.nameBannerUrl,
        nameColor: e.nameColor,
        nameGradient: e.nameGradient,
        statusQuote: e.statusQuote,
        statusColor: e.statusColor,
        flag: e.flag || '🇾🇪',
        flagNumber: typeof e.flagNumber === 'number' ? e.flagNumber : undefined,
        room: e.room || 'الغرفة العامة',
        role: e.role || 'member',
        loginTime: e.loginTime || e.time || 'الآن',
        timestamp: e.timestamp || Date.now()
      }));
      mappedRecentLogins = list;
      setRecentLogins(list);
    }
    if (data.rolesConfig && Array.isArray(data.rolesConfig)) {
      setRolesConfig(data.rolesConfig);
    }
    if (data.rolePermissions) {
      setRolePermissions(data.rolePermissions);
    }
    if (data.messageRetentionLimits) {
      const lim: MessageRetentionLimits = {
        ...data.messageRetentionLimits,
        ephemeralRoomsMode: data.messageRetentionLimits.ephemeralRoomsMode !== false,
        ephemeralPrivateMode: data.messageRetentionLimits.ephemeralPrivateMode !== false
      };
      setMessageRetentionLimits(lim);
      messageRetentionLimitsRef.current = lim;
      if (lim.ephemeralRoomsMode !== false) {
        roomMessagesCacheRef.current.clear();
        roomHistoryMetaHasMoreRef.current.clear();
        setHasMoreOlderRoomMsgs(false);
      }
      if (lim.ephemeralPrivateMode !== false) {
        removeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES);
        setHasMoreOlderPm(false);
      }
      if (typeof lim.roomMaxMessages === 'number' && lim.roomMaxMessages > 0) {
        setMessages((prev) => depsRef.current.pruneMessagesByRoomLimit(prev, lim.roomMaxMessages));
      }
      if (typeof lim.privateMaxMessages === 'number' && lim.privateMaxMessages > 0) {
        const pmCap = Math.max(1, lim.privateMaxMessages);
        setPrivateMessages((prev) => (prev.length > pmCap ? prev.slice(-pmCap) : prev));
      }
      if (typeof lim.wallMaxPosts === 'number' && lim.wallMaxPosts > 0) {
        const wallCap = Math.max(1, lim.wallMaxPosts);
        setWallPosts((prev) => (prev.length > wallCap ? prev.slice(0, wallCap) : prev));
      }
    }
    if (data.chatQualitySettings) {
      const normalizedQuality = setServerChatQualitySettings(data.chatQualitySettings);
      setChatQualitySettings(normalizedQuality);
    }
    const srvVer = data.versions;
    if (srvVer && typeof srvVer === 'object') {
      const hasWallPayload = Array.isArray(data.wallPosts);
      if (hasWallPayload && srvVer.wall) {
        clientWallVersionRef.current = srvVer.wall;
      }
      const { wall: _deferredWallVer, registeredMembers: _deferredRegVer, ...syncableVersions } = srvVer;
      saveDeltaCachePatch({
        versions: hasWallPayload ? srvVer : syncableVersions,
        data: {
          ...(data.shortcuts ? { shortcuts: data.shortcuts } : {}),
          ...(data.emblemsConfig ? { emblemsConfig: data.emblemsConfig } : {}),
          ...(data.membershipDesignCatalog ? { membershipDesignCatalog: data.membershipDesignCatalog } : {}),
          ...(data.rolesConfig ? { rolesConfig: data.rolesConfig } : {}),
          ...(data.rolePermissions ? { rolePermissions: data.rolePermissions } : {}),
          ...(data.globalAppearance ? { globalAppearance: data.globalAppearance } : {}),
          ...(data.generalWelcome ? { generalWelcome: data.generalWelcome } : {}),
          ...(data.likesSettings ? { likesSettings: data.likesSettings } : {}),
          ...(data.stories ? { stories: data.stories } : {}),
          ...(hasWallPayload ? { wallPosts: data.wallPosts } : {}),
          ...(Array.isArray(data.rooms) ? { rooms: data.rooms } : {}),
          ...(data.roomStats ? { roomStats: data.roomStats } : {}),
          ...(data.serverSecurity ? { serverSecurity: data.serverSecurity } : {}),
          ...(mappedRecentLogins ? { recentLogins: mappedRecentLogins } : {}),
          ...(data.messageRetentionLimits ? { messageRetentionLimits: data.messageRetentionLimits } : {}),
          ...(data.chatQualitySettings ? { chatQualitySettings: data.chatQualitySettings } : {})
        }
      });
    }
    setAppearanceReady(true);
  });

  s.on('chatConfigSync', (data: ChatConfigSyncPayload) => {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.rooms)) setRoomsList(data.rooms);
    if (data.roomSettings) {
      const rs = data.roomSettings;
      setRoomSettings((prev) => ({
        ...prev,
        ...(typeof rs.isChatLocked === 'boolean' ? { isChatLocked: rs.isChatLocked } : {}),
        ...(typeof rs.slowModeSeconds === 'number' ? { slowModeSeconds: rs.slowModeSeconds } : {}),
        ...(typeof rs.isVoiceLocked === 'boolean' ? { isVoiceLocked: rs.isVoiceLocked } : {}),
        ...(typeof rs.showDeletedNotice === 'boolean' ? { showDeletedNotice: rs.showDeletedNotice } : {})
      }));
      setPinnedTopic(typeof rs.pinnedTopic === 'string' ? rs.pinnedTopic : '');
    }
    if (data.globalAppearance) {
      const ga = data.globalAppearance;
      const curUsr = currentUserRef.current;
      if (Array.isArray(ga.customThemes)) setCustomThemes(ga.customThemes);
      if (ga.theme && !curUsr?.theme) setActiveTheme(ga.theme);
      if (ga.fontFamily && !curUsr?.fontFamily) setFontFamily(ga.fontFamily);
      if (ga.fontWeight && !curUsr?.fontWeight) setChatFontWeight(ga.fontWeight);
      if (ga.wallpaper && !curUsr?.wallpaper) setActiveWallpaper(ga.wallpaper);
      if (ga.bubbleStyle && !curUsr?.bubbleStyle) setBubbleStyle(ga.bubbleStyle);
      if (ga.bannerUrl) setFalconChatBanner(ga.bannerUrl);
      if (ga.logoUrl) setFalconAvatarIcon(ga.logoUrl);
      if (typeof ga.memberBannerScale === 'number' && Number.isFinite(ga.memberBannerScale)) {
        const clampedBanner = Math.min(240, Math.max(60, Math.round(ga.memberBannerScale)));
        setMemberBannerScale(clampedBanner);
        saveUserPrefs({ memberBannerScale: clampedBanner });
      }
      if (typeof ga.memberAvatarScale === 'number' && Number.isFinite(ga.memberAvatarScale)) {
        const clampedAvatar = Math.min(240, Math.max(60, Math.round(ga.memberAvatarScale)));
        setMemberAvatarScale(clampedAvatar);
        saveUserPrefs({ memberAvatarScale: clampedAvatar });
      }
    }
    if (data.emblemsConfig) {
      setEmblemsConfig(data.emblemsConfig);
      if (data.emblemsConfig.falconChatBanner) setFalconChatBanner(data.emblemsConfig.falconChatBanner);
      if (data.emblemsConfig.falconAvatarIcon) setFalconAvatarIcon(data.emblemsConfig.falconAvatarIcon);
    }
    if (data.membershipDesignCatalog) {
      setMembershipDesignCatalog(data.membershipDesignCatalog);
    }
    if (Array.isArray(data.rolesConfig)) setRolesConfig(data.rolesConfig);
    if (data.rolePermissions) setRolePermissions(data.rolePermissions);
    if (data.generalWelcome) setGeneralWelcome(data.generalWelcome);
    if (Array.isArray(data.shortcuts)) setShortcuts(data.shortcuts);
    if (data.likesSettings) setLikesSettings((prev) => ({ ...prev, ...data.likesSettings }));
    if (data.messageRetentionLimits) {
      const lim: MessageRetentionLimits = {
        ...data.messageRetentionLimits,
        ephemeralRoomsMode: data.messageRetentionLimits.ephemeralRoomsMode !== false,
        ephemeralPrivateMode: data.messageRetentionLimits.ephemeralPrivateMode !== false
      };
      setMessageRetentionLimits(lim);
      messageRetentionLimitsRef.current = lim;
      if (lim.ephemeralRoomsMode !== false) {
        roomMessagesCacheRef.current.clear();
        roomHistoryMetaHasMoreRef.current.clear();
        setHasMoreOlderRoomMsgs(false);
      }
      if (lim.ephemeralPrivateMode !== false) {
        removeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES);
        setHasMoreOlderPm(false);
      }
      if (typeof lim.roomMaxMessages === 'number' && lim.roomMaxMessages > 0) {
        setMessages((prev) => depsRef.current.pruneMessagesByRoomLimit(prev, lim.roomMaxMessages));
      }
      if (typeof lim.privateMaxMessages === 'number' && lim.privateMaxMessages > 0) {
        const pmCap = Math.max(1, lim.privateMaxMessages);
        setPrivateMessages((prev) => (prev.length > pmCap ? prev.slice(-pmCap) : prev));
      }
      if (typeof lim.wallMaxPosts === 'number' && lim.wallMaxPosts > 0) {
        const wallCap = Math.max(1, lim.wallMaxPosts);
        setWallPosts((prev) => (prev.length > wallCap ? prev.slice(0, wallCap) : prev));
      }
    }
    if (data.serverSecurity) {
      const incomingSec = data.serverSecurity;
      setServerSecurity((prev) => ({ ...prev, ...incomingSec }));
      if (typeof incomingSec.awayDelaySeconds === 'number') {
        setPresenceAwayDelayMs(incomingSec.awayDelaySeconds * 1000);
      }
      if (typeof incomingSec.reconnectBannerDelaySeconds === 'number') {
        reconnectBannerDelaySecondsRef.current = incomingSec.reconnectBannerDelaySeconds;
      }
    }
    if (data.chatQualitySettings) {
      const normalizedQuality = setServerChatQualitySettings(data.chatQualitySettings);
      setChatQualitySettings(normalizedQuality);
    }
    let mappedRecentLogins: RecentLoginEntry[] | undefined;
    if (Array.isArray(data.recentLogins)) {
      const list: RecentLoginEntry[] = data.recentLogins.map((e) => ({
        username: e.username,
        displayName: e.displayName || e.username,
        avatar: e.avatar || e.avatarUrl || falconIcon,
        avatarUrl: e.avatarUrl || e.avatar || falconIcon,
        nameBannerUrl: e.nameBannerUrl,
        nameColor: e.nameColor,
        nameGradient: e.nameGradient,
        statusQuote: e.statusQuote,
        statusColor: e.statusColor,
        flag: e.flag || '🇾🇪',
        flagNumber: typeof e.flagNumber === 'number' ? e.flagNumber : undefined,
        room: e.room || 'الغرفة العامة',
        role: e.role || 'member',
        loginTime: e.loginTime || e.time || 'الآن',
        timestamp: e.timestamp || Date.now()
      }));
      mappedRecentLogins = list;
      setRecentLogins(list);
    }
    if (data.versions && typeof data.versions === 'object') {
      saveDeltaCachePatch({
        versions: data.versions,
        data: {
          ...(Array.isArray(data.shortcuts) ? { shortcuts: data.shortcuts } : {}),
          ...(data.emblemsConfig ? { emblemsConfig: data.emblemsConfig } : {}),
          ...(data.membershipDesignCatalog ? { membershipDesignCatalog: data.membershipDesignCatalog } : {}),
          ...(Array.isArray(data.rolesConfig) ? { rolesConfig: data.rolesConfig } : {}),
          ...(data.rolePermissions ? { rolePermissions: data.rolePermissions } : {}),
          ...(data.globalAppearance ? { globalAppearance: data.globalAppearance } : {}),
          ...(data.generalWelcome ? { generalWelcome: data.generalWelcome } : {}),
          ...(data.likesSettings ? { likesSettings: data.likesSettings } : {}),
          ...(Array.isArray(data.rooms) ? { rooms: data.rooms } : {}),
          ...(data.serverSecurity ? { serverSecurity: data.serverSecurity } : {}),
          ...(mappedRecentLogins ? { recentLogins: mappedRecentLogins } : {}),
          ...(data.messageRetentionLimits ? { messageRetentionLimits: data.messageRetentionLimits } : {}),
          ...(data.chatQualitySettings ? { chatQualitySettings: data.chatQualitySettings } : {})
        }
      });
    }
    setAppearanceReady(true);
  });

  s.on('rolesConfigUpdated', (configs: RoleDefinition[]) => {
    if (Array.isArray(configs)) {
      setRolesConfig(configs);
      saveDeltaCachePatch({
        data: { rolesConfig: configs },
        versions: { roles: undefined }
      });
    }
  });

  s.on('recentLoginsUpdated', (list: RecentLoginEntry[]) => {
    if (Array.isArray(list)) {
      const mapped: RecentLoginEntry[] = list.map((e) => ({
        username: e.username,
        displayName: e.displayName || e.username,
        avatar: e.avatar || e.avatarUrl || falconIcon,
        avatarUrl: e.avatarUrl || e.avatar || falconIcon,
        nameBannerUrl: e.nameBannerUrl,
        statusQuote: e.statusQuote,
        statusColor: e.statusColor,
        nameColor: e.nameColor,
        nameGradient: e.nameGradient,
        flag: e.flag || '🇾🇪',
        flagNumber: typeof e.flagNumber === 'number' ? e.flagNumber : undefined,
        room: e.room || 'الغرفة العامة',
        role: e.role || 'member',
        loginTime: e.loginTime || e.time || 'الآن',
        timestamp: e.timestamp || Date.now()
      }));
      setRecentLogins(mapped);
      saveDeltaCachePatch({
        data: { recentLogins: mapped }
      });
    }
  });

  s.on('messageRetentionLimitsUpdated', (limits: MessageRetentionLimits & { version?: string }) => {
    if (limits) {
      const normalizedLimits: MessageRetentionLimits & { version?: string } = {
        ...limits,
        ephemeralRoomsMode: limits.ephemeralRoomsMode !== false,
        ephemeralPrivateMode: limits.ephemeralPrivateMode !== false
      };
      setMessageRetentionLimits(normalizedLimits);
      messageRetentionLimitsRef.current = normalizedLimits;
      saveDeltaCachePatch({
        data: { messageRetentionLimits: normalizedLimits },
        ...(normalizedLimits.version ? { versions: { retentionLimits: normalizedLimits.version } } : {})
      });
      if (normalizedLimits.ephemeralRoomsMode !== false) {
        roomMessagesCacheRef.current.clear();
        roomHistoryMetaHasMoreRef.current.clear();
        setHasMoreOlderRoomMsgs(false);
      }
      if (normalizedLimits.ephemeralPrivateMode !== false) {
        removeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES);
        setHasMoreOlderPm(false);
      }
      if (typeof normalizedLimits.roomMaxMessages === 'number' && normalizedLimits.roomMaxMessages > 0) {
        setMessages((prev) => depsRef.current.pruneMessagesByRoomLimit(prev, normalizedLimits.roomMaxMessages));
      }
      if (typeof normalizedLimits.privateMaxMessages === 'number' && normalizedLimits.privateMaxMessages > 0) {
        const pmCap = Math.max(1, normalizedLimits.privateMaxMessages);
        setPrivateMessages((prev) => {
          const next = prev.length > pmCap ? prev.slice(-pmCap) : prev;
          if (normalizedLimits.ephemeralPrivateMode === false) {
            depsRef.current.persistPrivateMessagesSession(next, pmCap);
          }
          return next;
        });
      }
      if (typeof normalizedLimits.wallMaxPosts === 'number' && normalizedLimits.wallMaxPosts > 0) {
        const wallCap = Math.max(1, normalizedLimits.wallMaxPosts);
        setWallPosts((prev) => {
          const next = prev.length > wallCap ? prev.slice(0, wallCap) : prev;
          saveDeltaCachePatch({ data: { wallPosts: next } });
          return next;
        });
      }
    }
  });

  s.on(
    'adminInitialData',
    (data: {
      bannedList?: BannedRecord[];
      serverSecurity?: ServerSecuritySettings;
      staffMemos?: StaffMemo[];
      filterAlerts?: FilterAlertItem[];
      filterAlertsCount?: number;
      registeredMembersCount?: number;
      monitoredWords?: string[];
      rolePermissions?: Record<string, RolePermissions>;
      monitorLogs?: MonitorEvent[];
      messageRetentionLimits?: MessageRetentionLimits;
    }) => {
      if (data.serverSecurity) setServerSecurity(data.serverSecurity);
      if (typeof data.filterAlertsCount === 'number') setFilterAlertsCount(data.filterAlertsCount);
      if (typeof data.registeredMembersCount === 'number') setRegisteredMembersCount(data.registeredMembersCount);
      if (data.filterAlerts) {
        setFilterAlertsList(data.filterAlerts);
        setFilterAlertsCount(data.filterAlerts.length);
      }
      if (data.monitoredWords) setMonitoredWordsList(data.monitoredWords);
      if (data.rolePermissions) setRolePermissions(data.rolePermissions);
      if (data.monitorLogs) setMonitorLogs(data.monitorLogs);
      if (data.messageRetentionLimits) {
        const lim: MessageRetentionLimits = {
          ...data.messageRetentionLimits,
          ephemeralRoomsMode: data.messageRetentionLimits.ephemeralRoomsMode !== false,
          ephemeralPrivateMode: data.messageRetentionLimits.ephemeralPrivateMode !== false
        };
        setMessageRetentionLimits(lim);
        messageRetentionLimitsRef.current = lim;
        if (typeof lim.roomMaxMessages === 'number' && lim.roomMaxMessages > 0) {
          setMessages((prev) => depsRef.current.pruneMessagesByRoomLimit(prev, lim.roomMaxMessages));
        }
        if (typeof lim.privateMaxMessages === 'number' && lim.privateMaxMessages > 0) {
          const pmCap = Math.max(1, lim.privateMaxMessages);
          setPrivateMessages((prev) => (prev.length > pmCap ? prev.slice(-pmCap) : prev));
        }
        if (typeof lim.wallMaxPosts === 'number' && lim.wallMaxPosts > 0) {
          const wallCap = Math.max(1, lim.wallMaxPosts);
          setWallPosts((prev) => (prev.length > wallCap ? prev.slice(0, wallCap) : prev));
        }
      }
    }
  );

  s.on('emblemsUpdated', (config: EmblemsConfig) => {
    if (config) {
      setEmblemsConfig(config);
      saveDeltaCachePatch({
        data: { emblemsConfig: config }
      });
      if (config.falconChatBanner) {
        setFalconChatBanner(config.falconChatBanner);
      }
      if (config.falconAvatarIcon) {
        setFalconAvatarIcon(config.falconAvatarIcon);
      }
    }
  });

  s.on('membershipDesignCatalogUpdated', (catalogData: MembershipDesignCatalog) => {
    if (catalogData && typeof catalogData === 'object') {
      setMembershipDesignCatalog(catalogData);
      saveDeltaCachePatch({
        data: { membershipDesignCatalog: catalogData }
      });
    }
  });

  s.on(
    'falconAssetsUpdated',
    ({
      falconChatBanner: newBanner,
      falconAvatarIcon: newAvatar
    }: {
      falconChatBanner?: string;
      falconAvatarIcon?: string;
    }) => {
      if (newBanner) {
        setFalconChatBanner(newBanner);
      }
      if (newAvatar) {
        setFalconAvatarIcon(newAvatar);
      }
    }
  );

  s.on('generalWelcomeUpdated', (data: { enabled: boolean; message: string; title: string }) => {
    setGeneralWelcome(data);
    saveDeltaCachePatch({
      data: { generalWelcome: data }
    });
  });

  s.on(
    'globalAppearanceUpdated',
    (data: {
      theme?: string;
      fontFamily?: string;
      fontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
      wallpaper?: string;
      bubbleStyle?: string;
      bannerUrl?: string;
      logoUrl?: string;
      customThemes?: CustomThemePreset[];
      memberBannerScale?: number;
      memberAvatarScale?: number;
    }) => {
      const curUsr = currentUserRef.current;
      if (Array.isArray(data.customThemes)) {
        setCustomThemes(data.customThemes);
      }
      if (data.theme && !curUsr?.theme) {
        setActiveTheme(data.theme);
        saveUserPrefs({ theme: data.theme });
      }
      if (data.fontFamily && !curUsr?.fontFamily) {
        setFontFamily(data.fontFamily);
        saveUserPrefs({ fontFamily: data.fontFamily });
      }
      if (data.fontWeight && !curUsr?.fontWeight) {
        setChatFontWeight(data.fontWeight);
        saveUserPrefs({ chatFontWeight: data.fontWeight });
      }
      if (data.wallpaper && !curUsr?.wallpaper) {
        setActiveWallpaper(data.wallpaper);
        saveUserPrefs({ wallpaper: data.wallpaper });
      }
      if (data.bubbleStyle && !curUsr?.bubbleStyle) {
        setBubbleStyle(data.bubbleStyle);
        saveUserPrefs({ bubbleStyle: data.bubbleStyle });
      }
      if (data.bannerUrl !== undefined) {
        setFalconChatBanner(data.bannerUrl || DEFAULT_FALCON_CHAT_BANNER);
      }
      if (data.logoUrl !== undefined) {
        setFalconAvatarIcon(data.logoUrl || DEFAULT_FALCON_AVATAR_ICON);
      }
      if (typeof data.memberBannerScale === 'number' && Number.isFinite(data.memberBannerScale)) {
        const clampedBanner = Math.min(240, Math.max(60, Math.round(data.memberBannerScale)));
        setMemberBannerScale(clampedBanner);
        saveUserPrefs({ memberBannerScale: clampedBanner });
      }
      if (typeof data.memberAvatarScale === 'number' && Number.isFinite(data.memberAvatarScale)) {
        const clampedAvatar = Math.min(240, Math.max(60, Math.round(data.memberAvatarScale)));
        setMemberAvatarScale(clampedAvatar);
        saveUserPrefs({ memberAvatarScale: clampedAvatar });
      }
      saveDeltaCachePatch({
        data: { globalAppearance: data }
      });
    }
  );

  s.on('rolePermissionsUpdated', (perms: Record<string, RolePermissions>) => {
    if (perms) {
      setRolePermissions(perms);
      saveDeltaCachePatch({
        data: { rolePermissions: perms },
        versions: { roles: undefined }
      });
    }
  });

  s.on(
    'userStyleUpdated',
    (data: {
      userId?: string;
      username: string;
      displayName?: string;
      statusQuote?: string;
      statusColor?: string;
      avatarUrl?: string;
      avatarFrame?: string;
      memberBg?: string;
      memberBgAspect?: number;
      nameColor?: string;
      textColor?: string;
      nameGradient?: string;
      profileBg?: string;
      nameBannerUrl?: string;
      giftBadges?: string[];
      royalEntryEnabled?: boolean;
    }) => {
      const matchName = (un?: string) => un && un.toLowerCase() === data.username.toLowerCase();
      const resolvedStyleBgUrl = resolveMemberBgUrl(data.memberBg || data.profileBg);
      if (resolvedStyleBgUrl && typeof data.memberBgAspect === 'number') {
        seedBgAspect(resolvedStyleBgUrl, data.memberBgAspect);
      }
      const nextAspectFor = (currentAspect?: number) => {
        if (data.memberBgAspect !== undefined) return data.memberBgAspect;
        if (data.memberBg === '' || data.profileBg === '') return undefined;
        return currentAspect;
      };

      setRosterUsers((prev) =>
        prev.some((u) => matchName(u.username))
          ? prev.map((u) =>
              matchName(u.username)
                ? {
                    ...u,
                    displayName: data.displayName !== undefined ? data.displayName : u.displayName,
                    statusQuote: data.statusQuote !== undefined ? data.statusQuote : u.statusQuote,
                    statusColor: data.statusColor !== undefined ? data.statusColor || undefined : u.statusColor,
                    avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : u.avatarUrl,
                    avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : u.avatarFrame,
                    memberBg: data.memberBg !== undefined ? data.memberBg : u.memberBg,
                    memberBgAspect: nextAspectFor(u.memberBgAspect),
                    nameColor: data.nameColor !== undefined ? data.nameColor || undefined : u.nameColor,
                    textColor: data.textColor !== undefined ? data.textColor || undefined : u.textColor,
                    nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : u.nameGradient,
                    profileBg: data.profileBg !== undefined ? data.profileBg : u.profileBg,
                    nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : u.nameBannerUrl,
                    giftBadges: data.giftBadges !== undefined ? data.giftBadges : u.giftBadges,
                    royalEntryEnabled: data.royalEntryEnabled !== undefined ? data.royalEntryEnabled : u.royalEntryEnabled
                  }
                : u
            )
          : prev
      );
      setAllConnectedUsers((prev) =>
        prev.some((u) => matchName(u.username))
          ? prev.map((u) =>
              matchName(u.username)
                ? {
                    ...u,
                    displayName: data.displayName !== undefined ? data.displayName : u.displayName,
                    statusQuote: data.statusQuote !== undefined ? data.statusQuote : u.statusQuote,
                    statusColor: data.statusColor !== undefined ? data.statusColor || undefined : u.statusColor,
                    avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : u.avatarUrl,
                    avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : u.avatarFrame,
                    memberBg: data.memberBg !== undefined ? data.memberBg : u.memberBg,
                    memberBgAspect: nextAspectFor(u.memberBgAspect),
                    nameColor: data.nameColor !== undefined ? data.nameColor || undefined : u.nameColor,
                    textColor: data.textColor !== undefined ? data.textColor || undefined : u.textColor,
                    nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : u.nameGradient,
                    profileBg: data.profileBg !== undefined ? data.profileBg : u.profileBg,
                    nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : u.nameBannerUrl,
                    giftBadges: data.giftBadges !== undefined ? data.giftBadges : u.giftBadges,
                    royalEntryEnabled: data.royalEntryEnabled !== undefined ? data.royalEntryEnabled : u.royalEntryEnabled
                  }
                : u
            )
          : prev
      );
      setAllRegisteredMembers((prev) =>
        prev.some((m) => matchName(m.username))
          ? prev.map((m) =>
              matchName(m.username)
                ? {
                    ...m,
                    displayName: data.displayName !== undefined ? data.displayName : m.displayName,
                    statusQuote: data.statusQuote !== undefined ? data.statusQuote : m.statusQuote,
                    statusColor: data.statusColor !== undefined ? data.statusColor || undefined : m.statusColor,
                    nameColor: data.nameColor !== undefined ? data.nameColor || undefined : m.nameColor,
                    nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : m.nameGradient,
                    avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : m.avatarUrl,
                    avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : m.avatarFrame,
                    memberBg: data.memberBg !== undefined ? data.memberBg : m.memberBg,
                    memberBgAspect: nextAspectFor(m.memberBgAspect),
                    profileBg: data.profileBg !== undefined ? data.profileBg : m.profileBg,
                    nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : m.nameBannerUrl,
                    giftBadges: data.giftBadges !== undefined ? data.giftBadges : m.giftBadges,
                    royalEntryEnabled: data.royalEntryEnabled !== undefined ? data.royalEntryEnabled : m.royalEntryEnabled
                  }
                : m
            )
          : prev
      );
      setCurrentUser((prev) =>
        prev && matchName(prev.username)
          ? {
              ...prev,
              displayName: data.displayName !== undefined ? data.displayName : prev.displayName,
              statusQuote: data.statusQuote !== undefined ? data.statusQuote : prev.statusQuote,
              statusColor: data.statusColor !== undefined ? data.statusColor || undefined : prev.statusColor,
              avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : prev.avatarUrl,
              avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : prev.avatarFrame,
              memberBg: data.memberBg !== undefined ? data.memberBg : prev.memberBg,
              memberBgAspect: nextAspectFor(prev.memberBgAspect),
              nameColor: data.nameColor !== undefined ? data.nameColor || undefined : prev.nameColor,
              textColor: data.textColor !== undefined ? data.textColor || undefined : prev.textColor,
              nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : prev.nameGradient,
              profileBg: data.profileBg !== undefined ? data.profileBg : prev.profileBg,
              nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : prev.nameBannerUrl,
              giftBadges: data.giftBadges !== undefined ? data.giftBadges : prev.giftBadges,
              royalEntryEnabled: data.royalEntryEnabled !== undefined ? data.royalEntryEnabled : prev.royalEntryEnabled
            }
          : prev
      );
      setProfileTargetUser((prev) =>
        prev && matchName(prev.username)
          ? {
              ...prev,
              displayName: data.displayName !== undefined ? data.displayName : prev.displayName,
              statusQuote: data.statusQuote !== undefined ? data.statusQuote : prev.statusQuote,
              statusColor: data.statusColor !== undefined ? data.statusColor || undefined : prev.statusColor,
              nameColor: data.nameColor !== undefined ? data.nameColor || undefined : prev.nameColor,
              textColor: data.textColor !== undefined ? data.textColor || undefined : prev.textColor,
              nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : prev.nameGradient,
              avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : prev.avatarUrl,
              avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : prev.avatarFrame,
              memberBg: data.memberBg !== undefined ? data.memberBg : prev.memberBg,
              memberBgAspect: nextAspectFor(prev.memberBgAspect),
              profileBg: data.profileBg !== undefined ? data.profileBg : prev.profileBg,
              nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : prev.nameBannerUrl,
              giftBadges: data.giftBadges !== undefined ? data.giftBadges : prev.giftBadges,
              royalEntryEnabled: data.royalEntryEnabled !== undefined ? data.royalEntryEnabled : prev.royalEntryEnabled
            }
          : prev
      );
      setSelectedPmUser((prev) =>
        prev && matchName(prev.username)
          ? {
              ...prev,
              displayName: data.displayName !== undefined ? data.displayName : prev.displayName,
              statusQuote: data.statusQuote !== undefined ? data.statusQuote : prev.statusQuote,
              statusColor: data.statusColor !== undefined ? data.statusColor || undefined : prev.statusColor,
              nameColor: data.nameColor !== undefined ? data.nameColor || undefined : prev.nameColor,
              textColor: data.textColor !== undefined ? data.textColor || undefined : prev.textColor,
              nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : prev.nameGradient,
              avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : prev.avatarUrl,
              avatarFrame: data.avatarFrame !== undefined ? data.avatarFrame : prev.avatarFrame,
              memberBg: data.memberBg !== undefined ? data.memberBg : prev.memberBg,
              memberBgAspect: nextAspectFor(prev.memberBgAspect),
              nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : prev.nameBannerUrl,
              giftBadges: data.giftBadges !== undefined ? data.giftBadges : prev.giftBadges
            }
          : prev
      );
      if (matchName(currentUserRef.current?.username)) {
        if (data.displayName !== undefined) setSettingName(data.displayName);
        if (data.statusQuote !== undefined) setSettingQuote(data.statusQuote);
        if (data.nameColor !== undefined) setSettingNameColor(data.nameColor || '');
        if (data.textColor !== undefined) setSettingTextColor(data.textColor || '');
        if (data.statusColor !== undefined) setSettingStatusColor(data.statusColor || '');
        if (data.nameGradient !== undefined) setNameGradient(data.nameGradient || '');
      }

      setRecentLogins((prev) =>
        prev.some((r) => matchName(r.username))
          ? prev.map((r) =>
              matchName(r.username)
                ? {
                    ...r,
                    displayName: data.displayName !== undefined ? data.displayName : r.displayName,
                    statusQuote: data.statusQuote !== undefined ? data.statusQuote : r.statusQuote,
                    statusColor: data.statusColor !== undefined ? data.statusColor || undefined : r.statusColor,
                    nameColor: data.nameColor !== undefined ? data.nameColor || undefined : r.nameColor,
                    nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : r.nameGradient,
                    avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl || falconIcon : r.avatarUrl,
                    avatar: data.avatarUrl !== undefined ? data.avatarUrl || falconIcon : r.avatar,
                    nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : r.nameBannerUrl
                  }
                : r
            )
          : prev
      );

      setMessages((prev) =>
        prev.some((m) => matchName(m.username))
          ? prev.map((m) =>
              matchName(m.username)
                ? {
                    ...m,
                    displayName: data.displayName !== undefined ? data.displayName : m.displayName,
                    nameColor: data.nameColor !== undefined ? data.nameColor || undefined : m.nameColor,
                    textColor: data.textColor !== undefined ? data.textColor || undefined : m.textColor,
                    nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : m.nameGradient,
                    nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl : m.nameBannerUrl,
                    giftBadges: data.giftBadges !== undefined ? data.giftBadges : m.giftBadges
                  }
                : m
            )
          : prev
      );

      if (
        data.nameBannerUrl !== undefined ||
        data.displayName !== undefined ||
        data.nameColor !== undefined ||
        data.textColor !== undefined ||
        data.nameGradient !== undefined
      ) {
        setWallPosts((prev) =>
          prev.some((p) => matchName(p.username) || p.comments?.some((c) => matchName(c.username)))
            ? prev.map((p) => {
                const isAuthor = matchName(p.username);
                const hasMatchedComment = p.comments?.some((c) => matchName(c.username));
                if (!isAuthor && !hasMatchedComment) return p;
                const updatedComments = hasMatchedComment
                  ? p.comments?.map((c) =>
                      matchName(c.username)
                        ? {
                            ...c,
                            displayName: data.displayName !== undefined ? data.displayName : c.displayName,
                            nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : c.nameBannerUrl,
                            nameColor: data.nameColor !== undefined ? data.nameColor || undefined : c.nameColor,
                            textColor: data.textColor !== undefined ? data.textColor || undefined : c.textColor,
                            nameGradient: data.nameGradient !== undefined ? data.nameGradient || undefined : c.nameGradient
                          }
                        : c
                    )
                  : p.comments;
                return {
                  ...p,
                  displayName: isAuthor && data.displayName !== undefined ? data.displayName : p.displayName,
                  nameBannerUrl: isAuthor && data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : p.nameBannerUrl,
                  nameColor: isAuthor && data.nameColor !== undefined ? data.nameColor || undefined : p.nameColor,
                  textColor: isAuthor && data.textColor !== undefined ? data.textColor || undefined : p.textColor,
                  nameGradient: isAuthor && data.nameGradient !== undefined ? data.nameGradient || undefined : p.nameGradient,
                  comments: updatedComments
                };
              })
            : prev
        );
        setStoriesList((prev) =>
          prev.some((st) => matchName(st.username) || st.comments?.some((c) => matchName(c.username)))
            ? prev.map((st) => {
                const isAuthor = matchName(st.username);
                const hasMatchedComment = st.comments?.some((c) => matchName(c.username));
                if (!isAuthor && !hasMatchedComment) return st;
                const updatedComments = hasMatchedComment
                  ? st.comments?.map((c) =>
                      matchName(c.username)
                        ? {
                            ...c,
                            displayName: data.displayName !== undefined ? data.displayName : c.displayName,
                            nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : c.nameBannerUrl
                          }
                        : c
                    )
                  : st.comments;
                return {
                  ...st,
                  displayName: isAuthor && data.displayName !== undefined ? data.displayName : st.displayName,
                  nameBannerUrl: isAuthor && data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : st.nameBannerUrl,
                  comments: updatedComments
                };
              })
            : prev
        );
        setPrivateMessages((prev) =>
          prev.some((pm) => matchName(pm.fromUsername) || matchName(pm.toUsername))
            ? prev.map((pm) =>
                matchName(pm.fromUsername) || matchName(pm.toUsername)
                  ? {
                      ...pm,
                      fromDisplayName: matchName(pm.fromUsername) && data.displayName !== undefined ? data.displayName : pm.fromDisplayName,
                      toDisplayName: matchName(pm.toUsername) && data.displayName !== undefined ? data.displayName : pm.toDisplayName,
                      fromNameBannerUrl:
                        matchName(pm.fromUsername) && data.nameBannerUrl !== undefined
                          ? data.nameBannerUrl || undefined
                          : pm.fromNameBannerUrl,
                      toNameBannerUrl:
                        matchName(pm.toUsername) && data.nameBannerUrl !== undefined
                          ? data.nameBannerUrl || undefined
                          : pm.toNameBannerUrl
                    }
                  : pm
              )
            : prev
        );
        setProfileVisitorsList((prev) =>
          prev.some((v) => matchName(v.username))
            ? prev.map((v) =>
                matchName(v.username)
                  ? {
                      ...v,
                      displayName: data.displayName !== undefined ? data.displayName : v.displayName,
                      nameBannerUrl: data.nameBannerUrl !== undefined ? data.nameBannerUrl || undefined : v.nameBannerUrl
                    }
                  : v
              )
            : prev
        );
      }
    }
  );

  s.on('likesSettingsUpdated', (updatedLikes: LikesThresholdSettings) => {
    if (updatedLikes) {
      setLikesSettings(updatedLikes);
      saveDeltaCachePatch({
        data: { likesSettings: updatedLikes },
        versions: { appearance: undefined }
      });
    }
  });

  s.on('userLikesUpdated', ({ username, likes }: { username: string; likes: number }) => {
    const targetLower = String(username || '').trim().toLowerCase();
    if (!targetLower) return;
    const isTarget = (name?: string) => String(name || '').trim().toLowerCase() === targetLower;
    setRosterUsers((prev) => (prev.some((u) => isTarget(u.username)) ? prev.map((u) => (isTarget(u.username) ? { ...u, likes } : u)) : prev));
    setAllConnectedUsers((prev) => (prev.some((u) => isTarget(u.username)) ? prev.map((u) => (isTarget(u.username) ? { ...u, likes } : u)) : prev));
    setAllRegisteredMembers((prev) => (prev.some((m) => isTarget(m.username)) ? prev.map((m) => (isTarget(m.username) ? { ...m, likes } : m)) : prev));
    setCurrentUser((prev) => (prev && isTarget(prev.username) ? { ...prev, likes } : prev));
    setProfileTargetUser((prev) => (prev && isTarget(prev.username) ? { ...prev, likes } : prev));
  });

  s.on(
    'receivedProfileLike',
    (data: { fromUsername: string; fromAvatar?: string; flag?: string; likes: number; timestamp?: number }) => {
      setFloatingLikeAlert(data);
      sounds.playCrownFanfare();
      confetti({ particleCount: 50, spread: 70 });
      if (floatingLikeTimerRef.current) clearTimeout(floatingLikeTimerRef.current);
      floatingLikeTimerRef.current = setTimeout(() => {
        floatingLikeTimerRef.current = null;
        setFloatingLikeAlert((curr) => (curr?.fromUsername === data.fromUsername ? null : curr));
      }, 7000);
    }
  );

  s.on(
    'giftReceivedAlert',
    (data: {
      fromUsername: string;
      fromAvatar?: string;
      giftTitle: string;
      giftUrl: string;
      giftMessage?: string;
    }) => {
      setGiftReceivedAlert(data);
      sounds.playCrownFanfare();
      try {
        confetti({
          particleCount: 90,
          spread: 85,
          origin: { y: 0.55 }
        });
      } catch {}
      depsRef.current.showToast(`🎁✨ حصلت على هدية فاخرة من [${data.fromUsername}]: ${data.giftTitle}`, 'success');

      if (document.hidden && !allNotificationsDisabledRef.current) {
        sendBrowserNotification({
          title: `🎁 هدية جديدة من ${data.fromUsername}!`,
          body: `أهداك [${data.giftTitle}]: ${data.giftMessage || 'مع أطيب التحيات وخالص التقدير 🌹'}`,
          icon: data.giftUrl,
          tag: `gift-${data.fromUsername}-${Date.now()}`,
          renotify: true
        }).catch(() => {});
      }
    }
  );

  s.on('shortcutsUpdated', (list: ChatShortcut[]) => {
    const next = list || [];
    setShortcuts(next);
    saveDeltaCachePatch({
      data: { shortcuts: next },
      versions: { shortcuts: undefined }
    });
  });

  s.on('revealedNicksResult', (data: RevealedNicksInfo | null) => {
    setRevealedNicksData(data);
    setShowRevealedNicksModal(true);
  });

  s.on('filterAlertsCountUpdated', (payload: { count?: number }) => {
    if (typeof payload?.count === 'number') {
      setFilterAlertsCount(payload.count);
    }
  });

  s.on('filterAlertsList', (list: FilterAlertItem[]) => {
    if (Array.isArray(list)) {
      setFilterAlertsList(list);
      setFilterAlertsCount(list.length);
    }
  });

  s.on('newFilterAlert', (alert: FilterAlertItem) => {
    if (!alert) return;
    setFilterAlertsList((prev) => [alert, ...prev.filter((a) => a.id !== alert.id)].slice(0, 150));
    setFilterAlertsCount((c) => c + 1);
    const currentU = currentUserRef.current;
    if (
      currentU &&
      (currentU.role === 'hassan' ||
        depsRef.current.hasUserPermission(currentU, 'canFilter'))
    ) {
      sounds.playGeneralAlertPing();
      const matched = Array.isArray(alert.matchedWords) ? alert.matchedWords.join(', ') : alert.matchedWords || '';
      depsRef.current.showToast(
        `🚨 تنبيه فلتر: كتب [${alert.username}] كلمة محظورة${matched ? `: "${matched}"` : ''}`,
        'error'
      );
    }
  });

  s.on('onlineCountUpdated', (count: number) => {
    setOnlineCount(count);
  });

  s.on('allUsers', (users: User[]) => {
    const uniqueUsers = new Map<string, User>();
    for (const user of users || []) {
      if (user && user.username) {
        uniqueUsers.set(user.username.trim().toLowerCase(), user);
      }
    }
    const userList = Array.from(uniqueUsers.values());
    setAllConnectedUsers(userList);
  });

  s.on('leftRoomSuccess', () => {
    setCurrentUser((prev) => (prev ? { ...prev, room: 'خارج الغرف', micSlot: null, isVoice: false } : null));
    setRosterUsers([]);
    setAllConnectedUsers((prev) => {
      const cUser = currentUserRef.current;
      if (!cUser) return prev;
      const lowerSelf = cUser.username.toLowerCase();
      const updatedUser: User = {
        ...cUser,
        room: 'خارج الغرف',
        micSlot: null,
        isVoice: false,
        presenceState: cUser.presenceState || 'online'
      };
      const exists = prev.some((u) => u.username.toLowerCase() === lowerSelf);
      if (exists) {
        return prev.map((u) => (u.username.toLowerCase() === lowerSelf ? updatedUser : u));
      }
      return [updatedUser, ...prev];
    });
  });

  s.on('registeredMembersMeta', (meta: { version?: string; count?: number }) => {
    if (meta?.version) regMembersVersionRef.current = meta.version;
    if (typeof meta?.count === 'number') setRegisteredMembersCount(meta.count);
  });

  s.on('registeredMembersCountUpdated', (payload: { count?: number }) => {
    if (typeof payload?.count === 'number') {
      setRegisteredMembersCount(payload.count);
    }
  });

  s.on('registeredMembersNotModified', () => {
    setIsLoadingRegisteredMembers(false);
  });

  s.on('allRegisteredMembers', (members: RegisteredMemberSummary[]) => {
    const list = Array.isArray(members) ? members : [];
    for (const m of list) {
      if (m && typeof m.memberBgAspect === 'number') {
        const url = resolveMemberBgUrl(m.memberBg || m.profileBg);
        if (url) seedBgAspect(url, m.memberBgAspect);
      }
    }
    setAllRegisteredMembers(list);
    setRegisteredMembersCount(list.length);
    setIsLoadingRegisteredMembers(false);
  });

  s.on(
    'registeredMemberDelta',
    (payload: {
      type: 'upsert' | 'delete';
      member?: RegisteredMemberSummary;
      username?: string;
      previousUsername?: string;
      count?: number;
    }) => {
      if (!payload) return;
      if (typeof payload.count === 'number') {
        setRegisteredMembersCount(payload.count);
      }
      if (payload.type === 'delete') {
        const removeLower = String(payload.username || payload.previousUsername || '')
          .trim()
          .toLowerCase();
        if (!removeLower) return;
        setAllRegisteredMembers((prev) => {
          const next = prev.filter((m) => (m.username || '').trim().toLowerCase() !== removeLower);
          return next.length === prev.length ? prev : next;
        });
        return;
      }
      const inc = payload.member;
      if (!inc?.username) return;
      if (typeof inc.memberBgAspect === 'number') {
        const url = resolveMemberBgUrl(inc.memberBg || inc.profileBg);
        if (url) seedBgAspect(url, inc.memberBgAspect);
      }
      const targetLower = inc.username.trim().toLowerCase();
      const prevLower = String(payload.previousUsername || '').trim().toLowerCase();
      setAllRegisteredMembers((prev) => {
        const idx = prev.findIndex((m) => {
          const mLower = (m.username || '').trim().toLowerCase();
          return mLower === targetLower || (prevLower !== '' && mLower === prevLower);
        });
        if (idx !== -1) {
          const next = [...prev];
          next[idx] = { ...prev[idx], ...inc };
          return next;
        }
        return [inc, ...prev];
      });
    }
  );

  s.on('userPresenceUpdated', ({ username, state }: { userId: string; username: string; state: 'online' | 'away' | 'offline' }) => {
    const lowerTarget = (username || '').trim().toLowerCase();
    if (!lowerTarget) return;

    setRosterUsers((prev) => {
      if (state === 'offline') {
        const next = prev.filter((u) => u.username.trim().toLowerCase() !== lowerTarget);
        return next.length === prev.length ? prev : next;
      }
      let changed = false;
      const next = prev.map((u) => {
        if (u.username.trim().toLowerCase() === lowerTarget && u.presenceState !== state) {
          changed = true;
          return { ...u, presenceState: state };
        }
        return u;
      });
      return changed ? next : prev;
    });

    setAllConnectedUsers((prev) => {
      if (state === 'offline') {
        const next = prev.filter((u) => u.username.trim().toLowerCase() !== lowerTarget);
        if (next.length !== prev.length) {
          setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
        }
        return next.length === prev.length ? prev : next;
      }
      let changed = false;
      const next = prev.map((u) => {
        if (u.username.trim().toLowerCase() === lowerTarget && u.presenceState !== state) {
          changed = true;
          return { ...u, presenceState: state };
        }
        return u;
      });
      return changed ? next : prev;
    });

    setAllRegisteredMembers((prev) => {
      let changed = false;
      const next = prev.map((member) => {
        if (member.username.trim().toLowerCase() !== lowerTarget) return member;
        const nextIsOnline = state !== 'offline';
        const nextRoom =
          state === 'offline'
            ? 'خارج الغرف'
            : allConnectedUsersRef.current.find((user) => user.username.trim().toLowerCase() === lowerTarget)?.room ||
              member.currentRoom;
        if (
          member.isOnline === nextIsOnline &&
          member.presenceState === state &&
          member.currentRoom === nextRoom
        ) {
          return member;
        }
        changed = true;
        return {
          ...member,
          isOnline: nextIsOnline,
          presenceState: state,
          currentRoom: nextRoom
        };
      });
      return changed ? next : prev;
    });

    if (currentUserRef.current && currentUserRef.current.username.trim().toLowerCase() === lowerTarget) {
      setCurrentUser((prev) => (prev && prev.presenceState !== state ? { ...prev, presenceState: state } : prev));
    }
  });

  s.on(
    'syncedRoomMessages',
    ({
      roomId,
      messages: newMsgs,
      updatedMessages,
      deletedIds,
      serverSyncAt
    }: {
      roomId: string;
      messages?: Message[];
      updatedMessages?: Message[];
      deletedIds?: string[];
      serverSyncAt?: number;
    }) => {
      if (
        roomId &&
        currentUserRef.current?.room &&
        roomId.trim().toLowerCase() !== currentUserRef.current.room.trim().toLowerCase()
      ) {
        return;
      }
      const hasNew = Array.isArray(newMsgs) && newMsgs.length > 0;
      const hasUpdates = Array.isArray(updatedMessages) && updatedMessages.length > 0;
      const hasDeletes = Array.isArray(deletedIds) && deletedIds.length > 0;
      if (typeof serverSyncAt === 'number' && serverSyncAt > 0) {
        lastRoomSyncAtRef.current = serverSyncAt;
      } else {
        lastRoomSyncAtRef.current = Date.now();
      }
      if (!hasNew && !hasUpdates && !hasDeletes) return;

      const limit = Math.max(1, messageRetentionLimitsRef.current?.roomMaxMessages || 200);
      const role = currentUserRef.current?.role;
      const isAdminViewer =
        role === 'hassan' || depsRef.current.hasUserPermission(currentUserRef.current, 'canDeleteMessage');
      const deleteSet = new Set(Array.isArray(deletedIds) ? deletedIds : []);
      const updatesById = new Map<string, Message>();
      (updatedMessages || []).forEach((u) => {
        if (u?.id) updatesById.set(u.id, { ...u, deliveryState: 'sent' as const });
      });

      setMessages((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        let changed = false;
        const nextList: Message[] = [];
        const seenIds = new Set<string>();
        const seenTempIds = new Set<string>();

        for (const m of safe) {
          if (!m) continue;
          if (deleteSet.has(m.id)) {
            if (isAdminViewer && m.isDeleted) {
              nextList.push(m);
            } else {
              changed = true;
              continue;
            }
          } else if (updatesById.has(m.id)) {
            changed = true;
            nextList.push(updatesById.get(m.id)!);
          } else {
            nextList.push(m);
          }
          if (m.id) seenIds.add(m.id);
          if (m.clientTempId) seenTempIds.add(m.clientTempId);
        }

        for (const inc of newMsgs || []) {
          if (!inc) continue;
          if (inc.id && seenIds.has(inc.id)) continue;
          if (inc.clientTempId && seenTempIds.has(inc.clientTempId)) continue;
          changed = true;
          nextList.push({ ...inc, deliveryState: 'sent' as const });
          if (inc.id) seenIds.add(inc.id);
          if (inc.clientTempId) seenTempIds.add(inc.clientTempId);
        }

        if (!changed) return prev;
        nextList.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        return depsRef.current.pruneMessagesByRoomLimit(nextList, limit);
      });
    }
  );

  s.on('roomStats', (stats: RoomStatData[]) => {
    setRoomStatsData(stats);
    saveDeltaCachePatch({ data: { roomStats: stats } });
  });

  s.on('roomStatsUpdated', (stats: RoomStatData[]) => {
    setRoomStatsData(stats);
    saveDeltaCachePatch({ data: { roomStats: stats } });
  });

  s.on('roomSettingsUpdated', (payload: RoomSettingsSyncPayload) => {
    if (payload?.room && currentUserRef.current?.room && payload.room !== currentUserRef.current.room) {
      return;
    }
    const nextSettings = payload?.settings || payload;
    if (nextSettings && typeof nextSettings === 'object') {
      setRoomSettings((prev) => ({
        ...prev,
        ...(typeof nextSettings.isChatLocked === 'boolean' ? { isChatLocked: nextSettings.isChatLocked } : {}),
        ...(typeof nextSettings.slowModeSeconds === 'number' ? { slowModeSeconds: nextSettings.slowModeSeconds } : {}),
        ...(typeof nextSettings.isVoiceLocked === 'boolean' ? { isVoiceLocked: nextSettings.isVoiceLocked } : {}),
        ...(typeof nextSettings.showDeletedNotice === 'boolean' ? { showDeletedNotice: nextSettings.showDeletedNotice } : {})
      }));
      if (typeof nextSettings.pinnedTopic === 'string') {
        setPinnedTopic(nextSettings.pinnedTopic);
      }
    }
  });

  s.on('roomPinnedMessageUpdated', (pinned: { id: string; username: string; text: string } | null) => {
    setPinnedChatMessage(pinned);
  });

  s.on('roomPinnedMessagesUpdated', (pins: PinnedRoomMessageItem[]) => {
    setPinnedMessagesMulti(Array.isArray(pins) ? pins : []);
  });

  s.on('roomHistoryPageResult', (data: { room?: string; messages?: Message[]; hasMore?: boolean }) => {
    setLoadingOlderRoomMsgs(false);
    if (data?.room && currentUserRef.current?.room && data.room !== currentUserRef.current.room) {
      return;
    }
    setHasMoreOlderRoomMsgs(Boolean(data?.hasMore));
    if (Array.isArray(data?.messages) && data.messages.length > 0) {
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const uniqueOlder = data.messages!.filter((m) => m && !ids.has(m.id));
        return uniqueOlder.length > 0 ? [...uniqueOlder, ...prev] : prev;
      });
    }
  });

  s.on('roomPollsUpdated', (data: { room?: string; polls?: RoomPoll[] }) => {
    if (data?.room && currentUserRef.current?.room && data.room !== currentUserRef.current.room) {
      return;
    }
    setRoomPolls(Array.isArray(data?.polls) ? data.polls : []);
  });

  s.on('raiseHandQueueUpdated', (data: { room?: string; queue?: RaiseHandEntry[] }) => {
    if (data?.room && currentUserRef.current?.room && data.room !== currentUserRef.current.room) {
      return;
    }
    setRaiseHandQueue(Array.isArray(data?.queue) ? data.queue : []);
  });

  s.on('raiseHandApproved', (data: { room?: string; by?: string }) => {
    sounds.playCrownFanfare();
    depsRef.current.showToast(
      `وافق ${data?.by || 'المشرف'} على منحك المايك في ${data?.room || 'الغرفة'}! يمكنك الصعود الآن 🎙️`,
      'success'
    );
  });

  s.on('watchTogetherUpdated', (state: WatchTogetherState | null) => {
    if (state?.room && currentUserRef.current?.room && state.room !== currentUserRef.current.room) {
      return;
    }
    const next = state && state.videoId ? state : null;
    setWatchTogetherState(next);
    if (next?.videoId) {
      const key = `${next.room || ''}:${next.videoId}`;
      const hostLower = (next.hostUsername || next.updatedBy || '').trim().toLowerCase();
      const myLower = (currentUserRef.current?.username || '').trim().toLowerCase();
      const isMeHost = Boolean(hostLower && myLower && hostLower === myLower);
      if (lastWatchVideoKeyRef.current !== key) {
        const hadPrev = Boolean(lastWatchVideoKeyRef.current);
        lastWatchVideoKeyRef.current = key;
        if (!hadPrev) {
          // Host sees the player window; all other room members hear audio in folded bar and can tap to watch!
          setWatchTogetherFolded(!isMeHost);
        }
        setShowWatchTogetherModal(true);
      }
    } else {
      const hadActive = Boolean(lastWatchVideoKeyRef.current);
      lastWatchVideoKeyRef.current = '';
      if (hadActive) {
        setWatchTogetherFolded(false);
        setShowWatchTogetherModal(false);
      }
    }
  });

  s.on('privateChatPageResult', (data: { partnerUsername?: string; messages?: PrivateMessage[]; hasMore?: boolean }) => {
    setLoadingOlderPm(false);
    setHasMoreOlderPm(Boolean(data?.hasMore));
    if (Array.isArray(data?.messages) && data.messages.length > 0) {
      setPrivateMessages((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        const ids = new Set(safe.map((m) => m?.id));
        const add = data.messages!.filter((m) => m && !ids.has(m.id));
        return add.length > 0 ? [...add, ...safe].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)) : prev;
      });
    }
  });

  s.on('storyViewersUpdated', (data: { storyId?: string; viewers?: StoryViewerEntry[] }) => {
    if (!data?.storyId || !Array.isArray(data.viewers)) return;
    setStoriesList((prev) => prev.map((st) => (st.id === data.storyId ? { ...st, viewers: data.viewers } : st)));
  });

  s.on('storyHighlightsUpdated', (data: { username?: string; highlights?: StoryHighlightItem[] }) => {
    if (!data?.username) return;
    setProfileHighlightsMap((prev) => ({
      ...prev,
      [data.username!.trim().toLowerCase()]: Array.isArray(data.highlights) ? data.highlights : []
    }));
  });

  s.on(
    'archivedStoriesUpdated',
    (data: {
      archivedStories?: Array<{
        id: string;
        title: string;
        mediaUrl: string;
        mediaType: 'image' | 'video';
        createdAt: number;
        archivedAt: number;
      }>;
    }) => {
      setMyArchivedStories(Array.isArray(data?.archivedStories) ? data.archivedStories : []);
    }
  );

  s.on('wallBookmarksUpdated', (data: { bookmarkedIds?: string[] }) => {
    if (Array.isArray(data?.bookmarkedIds)) {
      setBookmarkedWallIds(data.bookmarkedIds);
    }
  });

  s.on('wallPostsPageResult', (data: { posts?: WallPost[]; hasMore?: boolean; bookmarkedIds?: string[] }) => {
    setLoadingMoreWallPosts(false);
    setHasMoreWallPosts(Boolean(data?.hasMore));
    if (Array.isArray(data?.bookmarkedIds)) {
      setBookmarkedWallIds(data.bookmarkedIds);
    }
    if (Array.isArray(data?.posts)) {
      setWallPosts((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        const byId = new Map<string, WallPost>();
        safe.forEach((p) => {
          if (p?.id) byId.set(p.id, p);
        });
        let changed = false;
        data.posts!.forEach((p) => {
          if (!p?.id) return;
          const existing = byId.get(p.id);
          if (!existing) {
            byId.set(p.id, p);
            changed = true;
            return;
          }
          const existingCommentsLen = Array.isArray(existing.comments) ? existing.comments.length : 0;
          const incomingCommentsLen = Array.isArray(p.comments) ? p.comments.length : 0;
          const hasChanged =
            (p.updatedAt || 0) > (existing.updatedAt || 0) ||
            (p.likes || 0) !== (existing.likes || 0) ||
            existingCommentsLen !== incomingCommentsLen ||
            p.text !== existing.text ||
            Boolean(p.isEdited) !== Boolean(existing.isEdited);
          if (hasChanged) {
            byId.set(p.id, p);
            changed = true;
          }
        });
        if (!changed) return prev;
        return Array.from(byId.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      });
    }
  });

  s.on(
    'userTyping',
    (data: {
      userId: string;
      username: string;
      displayName?: string;
      avatarUrl?: string;
      flag?: string;
      role?: string;
      nameColor?: string;
      nameGradient?: string;
      room: string;
      isTyping: boolean;
    }) => {
      if (!data || !data.username) return;
      const curU = currentUserRef.current;
      if (curU && (data.userId === curU.id || data.username.toLowerCase() === curU.username.toLowerCase())) {
        return;
      }
      if (curU && curU.room && data.room && data.room !== curU.room) {
        return;
      }

      setTypingUsers((prev) => {
        const withoutUser = prev.filter(
          (u) => u.userId !== data.userId && u.username.toLowerCase() !== data.username.toLowerCase()
        );
        if (!data.isTyping) {
          return withoutUser;
        }
        return [
          ...withoutUser,
          {
            userId: data.userId,
            username: data.username,
            displayName: data.displayName || data.username,
            avatarUrl: data.avatarUrl,
            flag: data.flag,
            role: data.role,
            nameColor: data.nameColor,
            nameGradient: data.nameGradient,
            room: data.room,
            lastTypedAt: Date.now()
          }
        ];
      });
    }
  );

  s.on(
    'userPmTyping',
    (data: {
      fromUserId: string;
      fromUsername: string;
      avatarUrl?: string;
      nameBannerUrl?: string;
      isTyping: boolean;
    }) => {
      if (!data || !data.fromUsername) return;
      const key = data.fromUsername.trim().toLowerCase();
      setPmTypingUsers((prev) => {
        const next = { ...prev };
        if (data.isTyping) {
          next[key] = {
            username: data.fromUsername,
            avatarUrl: data.avatarUrl,
            nameBannerUrl: data.nameBannerUrl,
            lastTypedAt: Date.now()
          };
        } else {
          delete next[key];
        }
        return next;
      });
    }
  );

  s.on('chatMessageReactionUpdated', ({ messageId, reactions }: { messageId: string; reactions: Record<string, number> }) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
  });

  s.on('userPointsUpdated', ({ points, reason, added }: { points: number; reason: string; added: number }) => {
    setCurrentUser((prev) => (prev ? { ...prev, points } : null));
    if (typeof added === 'number' && added < 0) {
      depsRef.current.showToast(`${added} نقطة: ${reason}`, 'info');
    } else {
      depsRef.current.showToast(`+${added} نقطة: ${reason} ⭐`, 'success');
      confetti({ particleCount: 35, spread: 50 });
    }
  });

  s.on('serverSecurityUpdated', (sec: ServerSecuritySettings) => {
    setServerSecurity(sec);
    saveDeltaCachePatch({ data: { serverSecurity: sec } });
    if (typeof sec?.awayDelaySeconds === 'number') {
      setPresenceAwayDelayMs(sec.awayDelaySeconds * 1000);
    }
    if (typeof sec?.reconnectBannerDelaySeconds === 'number') {
      reconnectBannerDelaySecondsRef.current = sec.reconnectBannerDelaySeconds;
    }
  });

  s.on('chatQualityUpdated', (quality: ChatQualitySettings) => {
    if (quality && typeof quality === 'object') {
      const normalizedQuality = setServerChatQualitySettings(quality);
      setChatQualitySettings(normalizedQuality);
      saveDeltaCachePatch({ data: { chatQualitySettings: normalizedQuality } });
    }
  });

  s.on('adminSirenAlert', (data: { from: string; message: string; timestamp: number }) => {
    setActiveAdminSiren(data);
    sounds.playGeneralAlertPing();
    if (adminSirenTimer !== null) {
      window.clearTimeout(adminSirenTimer);
    }
    adminSirenTimer = window.setTimeout(() => {
      adminSirenTimer = null;
      setActiveAdminSiren((prev) => (prev?.timestamp === data.timestamp ? null : prev));
    }, 10000);
  });

  s.on('officialWarning', (data: { id?: string; from: string; text: string; createdAt?: number }) => {
    setReceivedOfficialWarning((prev) => {
      if (!prev) return data;
      setPendingWarningsQueue((q) => {
        if (data.id && (prev.id === data.id || q.some((w) => w.id === data.id))) return q;
        return [...q, data];
      });
      return prev;
    });
    sounds.playGeneralAlertPing();
  });

  s.on('warningReplyReceived', (data: { from: string; avatarUrl?: string; flag?: string; replyText: string; time: string }) => {
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(`📩 وصلك رد من العضو [${data.from}] بخصوص التنبيه: "${data.replyText}"`, 'info');
  });

  s.on(
    'chatMessageDeleted',
    ({ messageId, showNotice, deletedBy, deletedByRole }: { messageId: string; showNotice?: boolean; deletedBy?: string; deletedByRole?: string }) => {
      const role = currentUserRef.current?.role;
      const isAdminUser =
        role === 'hassan' ||
        depsRef.current.hasUserPermission(currentUserRef.current, 'canDeleteMessage');
      if (showNotice && isAdminUser) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  isDeleted: true,
                  deletedBy,
                  deletedByRole,
                  text: '',
                  mediaUrl: undefined,
                  voiceNote: undefined,
                  replyTo: undefined,
                  reactions: undefined
                }
              : m
          )
        );
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      }
    }
  );

  s.on('chatMessageEdited', ({ messageId, newText }: { messageId: string; newText: string }) => {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, text: newText, isEdited: true } : m)));
  });

  s.on('privateMessageDeleted', ({ messageId }: { messageId: string }) => {
    setPrivateMessages((prev) => {
      const next = prev.filter((pm) => pm.id !== messageId);
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      depsRef.current.persistPrivateMessagesSession(next, limit);
      return next;
    });
    setEditingPmId((cur) => (cur === messageId ? null : cur));
    setPmReplyingTo((cur) => (cur && cur.id === messageId ? null : cur));
  });

  s.on('privateMessageEdited', ({ messageId, newText }: { messageId: string; newText: string }) => {
    setPrivateMessages((prev) => {
      const next = prev.map((pm) => (pm.id === messageId ? { ...pm, text: newText, isEdited: true } : pm));
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      depsRef.current.persistPrivateMessagesSession(next, limit);
      return next;
    });
  });

  s.on(
    'privateMessagesRead',
    ({ byUsername, partnerUsername, readAt }: { byUsername: string; partnerUsername?: string; readAt: number }) => {
      setPrivateMessages((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        const byLower = (byUsername || '').trim().toLowerCase();
        const partnerLower = (partnerUsername || '').trim().toLowerCase();
        const myLower = (currentUserRef.current?.username || '').trim().toLowerCase();
        if (!myLower) return safe;
        let changed = false;
        const now = readAt || Date.now();
        const updated = safe.map((pm) => {
          if (!pm || pm.status === 'read') return pm;
          const fromL = (pm.fromUsername || '').trim().toLowerCase();
          const toL = (pm.toUsername || '').trim().toLowerCase();

          const partnerReadMyMsg =
            byLower !== myLower && fromL === myLower && toL === byLower && (!partnerLower || partnerLower === myLower);
          const iReadPartnerMsg =
            byLower === myLower && toL === myLower && (partnerLower ? fromL === partnerLower : false);

          if (partnerReadMyMsg || iReadPartnerMsg) {
            changed = true;
            return { ...pm, status: 'read' as const, readAt: now };
          }
          return pm;
        });
        return changed ? updated : safe;
      });
    }
  );

  s.on('remoteVoiceChunk', (data: { userId: string; username: string; micSlot: number; chunk: string }) => {
    if (isSpeakerMutedRef.current) return;
    if (audioManagerRef.current?.hasConnectedPeer(data.userId)) {
      return;
    }
    audioManagerRef.current?.playFallbackChunk(data.userId, data.chunk);
  });

  s.on('monitorEvent', (event: MonitorEvent) => {
    const safeEvent: MonitorEvent = { ...event, timestamp: event.timestamp || Date.now() };
    setMonitorLogs((prev) => [safeEvent, ...prev.slice(0, 199)]);
  });

  s.on(
    'criticalGlobalBroadcast',
    (data: { id: string; title: string; text: string; sender: string; senderRole: string; time: string }) => {
      setCriticalBroadcast(data);
      sounds.playGeneralAlertPing();
      confetti({ particleCount: 60, spread: 80, origin: { y: 0.3 } });
    }
  );

  const cleanupClientLiveSession = (clearRoomBroadcast = false) => {
    liveAudioManagerRef.current?.stop();
    if (liveFrameIntervalRef.current) {
      clearTimeout(liveFrameIntervalRef.current);
      clearInterval(liveFrameIntervalRef.current);
      liveFrameIntervalRef.current = null;
    }
    if (liveMediaStreamRef.current) {
      liveMediaStreamRef.current.getTracks().forEach((track) => track.stop());
      liveMediaStreamRef.current = null;
      setLiveMediaStream(null);
    }
    mediaSessionManager.deactivateMedia('active-live-broadcast');
    setIsBroadcastingLive(false);
    setIsWatchingLive(false);
    setIsLiveMinimized(false);
    setIsLiveCameraOff(false);
    setIsLiveMicMuted(false);
    setIsLiveScreenSharing(false);
    setIsLiveViewerMuted(false);
    setLiveAudioBlocked(false);
    setLiveRemoteVideoFrame(null);
    setLiveRemoteVideoStream(null);
    if (clearRoomBroadcast) {
      setActiveRoomLiveBroadcast(null);
    }
  };

  s.on('roomJoined', ({ user }: { user: User }) => {
    const prevRoom = currentUserRef.current?.room;
    const prevRoomLower = (prevRoom || '').trim().toLowerCase();
    const nextRoomLower = (user.room || '').trim().toLowerCase();
    const isEphemeralRooms = messageRetentionLimitsRef.current?.ephemeralRoomsMode !== false;
    if (
      !isEphemeralRooms &&
      prevRoomLower &&
      prevRoomLower !== 'خارج الغرف' &&
      prevRoomLower !== nextRoomLower &&
      messagesRef.current.length > 0
    ) {
      roomMessagesCacheRef.current.set(prevRoomLower, {
        messages: messagesRef.current,
        hasMore: Boolean(roomHistoryMetaHasMoreRef.current.get(prevRoomLower)),
        cachedAt: Date.now()
      });
      if (roomMessagesCacheRef.current.size > 15) {
        const oldestKey = roomMessagesCacheRef.current.keys().next().value;
        if (oldestKey) roomMessagesCacheRef.current.delete(oldestKey);
      }
    }
    setCurrentUser(user);
    currentUserRef.current = user;
    if (typeof user.uiScalePercent === 'number') {
      setUiScalePercent(clampUiScalePercent(user.uiScalePercent));
    }
    roomEntryTimestampRef.current = Date.now();
    lastRoomSyncAtRef.current = Date.now();
    forceRoomScrollBottomRef.current = true;
    saveUserPrefs({ lastRoom: user.room || 'الغرفة العامة' });
    audioManagerRef.current?.resetForRoomSwitch();
    audioManagerRef.current?.setAdminMuted(Boolean(user.isVoiceMutedByAdmin));
    mediaSessionManager.deactivateMedia('active-room-mic');
    if (prevRoom && prevRoom !== user.room) {
      cleanupClientLiveSession(true);
      setPinnedChatMessage(null);
      setPinnedMessagesMulti([]);
      setPinnedTopic('');
      setTypingUsers([]);
    }
    if (!liveMediaStreamRef.current) {
      mediaSessionManager.exitCallMode();
    }
    setVoiceAutoplayBlocked(false);
    if (!user.isInWaitingRoom) {
      setWaitingRoomInfo(null);
    }
    if (isEphemeralRooms) {
      roomMessagesCacheRef.current.clear();
      roomHistoryMetaHasMoreRef.current.clear();
      depsRef.current.dismissRoomSkeleton();
      setMessages([]);
      setHasMoreOlderRoomMsgs(false);
    } else {
      const cachedRoom = nextRoomLower ? roomMessagesCacheRef.current.get(nextRoomLower) : undefined;
      if (cachedRoom && cachedRoom.messages.length > 0 && !user.isInWaitingRoom) {
        depsRef.current.dismissRoomSkeleton();
        setMessages(cachedRoom.messages);
        setHasMoreOlderRoomMsgs(cachedRoom.hasMore);
      } else {
        depsRef.current.triggerRoomSkeleton();
        setMessages([]);
        setHasMoreOlderRoomMsgs(false);
      }
    }
  });

  s.on(
    'waitingRoomEntered',
    (payload: { targetRoom: string; reason: string; welcomeMessage?: string; enteredAt: number }) => {
      if (payload) {
        setWaitingRoomInfo(payload);
      }
      setCurrentUser((prev) =>
        prev ? { ...prev, isInWaitingRoom: true, waitingRoomTargetRoom: payload?.targetRoom } : prev
      );
    }
  );

  s.on('waitingRoomApproved', (payload: { room: string; approvedBy?: string }) => {
    setWaitingRoomInfo(null);
    setCurrentUser((prev) => (prev ? { ...prev, isInWaitingRoom: false, room: payload?.room || prev.room } : prev));
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(
      `✅ تمت الموافقة على دخولك إلى [${payload?.room || 'الغرفة العامة'}]${payload?.approvedBy ? ` بواسطة ${payload.approvedBy}` : ''}`,
      'success'
    );
    confetti({ particleCount: 45, spread: 65, origin: { y: 0.7 } });
  });

  s.on('profileUpdated', ({ user }: { user: User }) => {
    setCurrentUser(user);
    currentUserRef.current = user;
    setSettingName(user.displayName || user.username);
    setSettingQuote(user.statusQuote);
    setSettingAvatar(user.avatarUrl || '');
    setSettingNameColor(user.nameColor || '');
    setSettingTextColor(user.textColor || '');
    setSettingStatusColor(user.statusColor || '');
    setNameGradient(user.nameGradient || '');
    saveUserPrefs({
      ...(user.role !== 'guest' ? { username: user.username } : {}),
      displayName: user.displayName || user.username,
      avatarUrl: optimizeCloudinaryImageUrl(user.avatarUrl, { isAvatar: true }) || user.avatarUrl,
      nameColor: user.nameColor || undefined,
      textColor: user.textColor || undefined,
      statusColor: user.statusColor || undefined,
      nameGradient: user.nameGradient || ''
    });
    syncServiceWorkerSession({
      username: user.username,
      room: user.room || 'الغرفة العامة',
      keepOnline: depsRef.current.keepAlivePlayerEnabled,
      socketConnected: Boolean(s.connected)
    }).catch(() => {});
  });

  s.on('loginSuccess', ({ user, cookieGrant }: { user: User; cookieGrant?: string }) => {
    if (cookieGrant) {
      depsRef.current.exchangeCookieGrant(cookieGrant).catch(() => {});
    }
    roomEntryTimestampRef.current = Date.now();
    setCurrentUser(user);
    currentUserRef.current = user;
    setSettingName(user.displayName || user.username);
    setSettingQuote(user.statusQuote);
    setSettingAvatar(user.avatarUrl || '');

    const persistentNameColor = user.nameColor || '';
    const persistentTextColor = user.textColor || '';
    const persistentStatusColor = user.statusColor || '';
    const persistentNameGradient = user.nameGradient || '';
    const fallbackGlobalAppearance = readDeltaCache().data.globalAppearance;
    const resolvedTheme = user.theme || fallbackGlobalAppearance?.theme || 'pearl-gray-calm';
    const resolvedFontFamily = user.fontFamily || fallbackGlobalAppearance?.fontFamily || 'Cairo';
    const resolvedFontWeight = user.fontWeight || fallbackGlobalAppearance?.fontWeight || 'default';
    const resolvedWallpaper = user.wallpaper !== undefined ? (user.wallpaper || 'default') : (fallbackGlobalAppearance?.wallpaper || 'default');
    const resolvedBubbleStyle = user.bubbleStyle || fallbackGlobalAppearance?.bubbleStyle || 'modern';
    const resolvedFontSize = user.fontSize || 'base';
    setSettingNameColor(persistentNameColor);
    setSettingTextColor(persistentTextColor);
    setSettingStatusColor(persistentStatusColor);
    setNameGradient(persistentNameGradient);
    setActiveTheme(resolvedTheme);
    setFontFamily(resolvedFontFamily);
    setChatFontWeight(resolvedFontWeight);
    setActiveWallpaper(resolvedWallpaper);
    setBubbleStyle(resolvedBubbleStyle);
    const fontNumMap: Record<string, number> = { sm: 12, base: 14, lg: 16, xl: 18 };
    setChatFontSize(resolvedFontSize);
    const loginUiScale =
      typeof user.uiScalePercent === 'number'
        ? clampUiScalePercent(user.uiScalePercent)
        : DEFAULT_UI_SCALE_PERCENT;
    setUiScalePercent(loginUiScale);
    setPmPrivacyMode(user.pmPrivacyMode || (user.isPmDisabled ? 'none' : 'all'));
    setIsPmDisabled(Boolean(user.isPmDisabled || user.pmPrivacyMode === 'none'));
    setHideTypingAndRead(Boolean(user.hideTypingAndRead));
    setBatterySaver(Boolean(user.batterySaver));
    setEntranceEffectEnabled(user.entranceEffectEnabled !== false);
    setLiveGiftOverlayEnabled(user.liveGiftOverlayEnabled !== false);
    setBookmarkedWallIds(Array.isArray(user.bookmarkedWallPosts) ? user.bookmarkedWallPosts : []);
    if (user.role === 'guest' || user.role === 'visitor') {
      setIgnoredUsers([]);
      setStarredMessages([]);
      setPmPinnedUsers([]);
      setPmMutedUsers([]);
      setPmArchivedUsers([]);
      setUserFriends([]);
      setDailyStreakCount(0);
      setDailyRewardClaimedToday(false);
      try {
        removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
        removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
        localStorage.removeItem('ch_pm_pinned');
        localStorage.removeItem('ch_pm_muted');
        localStorage.removeItem('ch_pm_archived');
      } catch {}
    }

    setIsSubmitting(false);
    setLoginError(null);
    setMessages([]);
    setHasMoreOlderRoomMsgs(false);
    setPrivateMessages([]);
    roomMessagesCacheRef.current.clear();
    roomHistoryMetaHasMoreRef.current.clear();
    lastRoomSyncAtRef.current = 0;
    isPendingRestoreHistoryRef.current = false;
    fetchedPmHistoryPartnersRef.current.clear();
    setUnreadPerUser({});
    removeMigratedStorage('session', APP_SESSION_KEYS.UNREAD_PM);
    if (messageRetentionLimitsRef.current?.ephemeralRoomsMode !== false) {
      depsRef.current.dismissRoomSkeleton();
    } else {
      depsRef.current.triggerRoomSkeleton();
    }
    saveUserPrefs({
      username: user.role !== 'guest' ? user.username : undefined,
      displayName: user.displayName || user.username,
      avatarUrl: optimizeCloudinaryImageUrl(user.avatarUrl, { isAvatar: true }) || user.avatarUrl,
      lastRoom: user.room || 'الغرفة العامة',
      nameColor: persistentNameColor || undefined,
      textColor: persistentTextColor || undefined,
      statusColor: persistentStatusColor || undefined,
      nameGradient: persistentNameGradient,
      uiScalePercent: loginUiScale,
      chatFontSize: fontNumMap[resolvedFontSize] || 14,
      theme: resolvedTheme,
      fontFamily: resolvedFontFamily,
      chatFontWeight: resolvedFontWeight,
      wallpaper: resolvedWallpaper,
      bubbleStyle: resolvedBubbleStyle,
      ...(typeof user.entranceEffectEnabled === 'boolean'
        ? { entranceEffectEnabled: user.entranceEffectEnabled }
        : {}),
      ...(typeof user.liveGiftOverlayEnabled === 'boolean'
        ? { liveGiftOverlayEnabled: user.liveGiftOverlayEnabled }
        : {})
    });
    syncServiceWorkerSession({
      username: user.username,
      room: user.room || 'الغرفة العامة',
      keepOnline: depsRef.current.keepAlivePlayerEnabled,
      socketConnected: Boolean(s.connected)
    }).catch(() => {});
    requestScreenWakeLock();
    if (depsRef.current.keepAlivePlayerEnabled) {
      startSilentAudioKeepAlive(depsRef.current.buildKeepAliveMediaInfo(user.username, user.room || 'الغرفة العامة'));
    }
    startHeartbeatWorker(s);
    depsRef.current.triggerAnnouncementDisplay(8000);
    if (user.isInWaitingRoom) {
      depsRef.current.showToast('⏳ تم تحويلك إلى غرفة الانتظار بانتظار موافقة الإدارة.', 'info');
    } else {
      depsRef.current.showToast(`أهلاً بك يا ${user.displayName || user.username} في شات حسان برو! 🦅`, 'success');
      confetti({ particleCount: 50, spread: 70, origin: { y: 0.8 } });
    }
  });

  s.on('sessionRestored', ({ user, cookieGrant }: { user: User; cookieGrant?: string }) => {
    if (cookieGrant) {
      depsRef.current.exchangeCookieGrant(cookieGrant).catch(() => {});
    }
    setCurrentUser(user);
    currentUserRef.current = user;
    setSettingName(user.displayName || user.username);
    setSettingQuote(user.statusQuote);
    setSettingAvatar(user.avatarUrl || '');
    if (messagesRef.current.length === 0) {
      isPendingRestoreHistoryRef.current = false;
      forceRoomScrollBottomRef.current = true;
      if (messageRetentionLimitsRef.current?.ephemeralRoomsMode !== false) {
        depsRef.current.dismissRoomSkeleton();
      } else {
        depsRef.current.triggerRoomSkeleton();
      }
    } else {
      isPendingRestoreHistoryRef.current = true;
    }
    fetchedPmHistoryPartnersRef.current.clear();
    if (
      messageRetentionLimitsRef.current?.ephemeralPrivateMode === false &&
      activeDrawerRef.current === 'pm' &&
      selectedPmUserRef.current?.username
    ) {
      const partnerName = selectedPmUserRef.current.username;
      fetchedPmHistoryPartnersRef.current.add(partnerName.trim().toLowerCase());
      s.emit('getPrivateChatHistory', { partnerUsername: partnerName });
    } else if (messageRetentionLimitsRef.current?.ephemeralPrivateMode !== false) {
      setHasMoreOlderPm(false);
    }

    const persistentNameColor = user.nameColor || '';
    const persistentTextColor = user.textColor || '';
    const persistentStatusColor = user.statusColor || '';
    const persistentNameGradient = user.nameGradient || '';
    const fallbackGlobalAppearance = readDeltaCache().data.globalAppearance;
    const resolvedTheme = user.theme || fallbackGlobalAppearance?.theme || 'pearl-gray-calm';
    const resolvedFontFamily = user.fontFamily || fallbackGlobalAppearance?.fontFamily || 'Cairo';
    const resolvedFontWeight = user.fontWeight || fallbackGlobalAppearance?.fontWeight || 'default';
    const resolvedWallpaper = user.wallpaper !== undefined ? (user.wallpaper || 'default') : (fallbackGlobalAppearance?.wallpaper || 'default');
    const resolvedBubbleStyle = user.bubbleStyle || fallbackGlobalAppearance?.bubbleStyle || 'modern';
    const resolvedFontSize = user.fontSize || 'base';
    setSettingNameColor(persistentNameColor);
    setSettingTextColor(persistentTextColor);
    setSettingStatusColor(persistentStatusColor);
    setNameGradient(persistentNameGradient);
    setActiveTheme(resolvedTheme);
    setFontFamily(resolvedFontFamily);
    setChatFontWeight(resolvedFontWeight);
    setActiveWallpaper(resolvedWallpaper);
    setBubbleStyle(resolvedBubbleStyle);
    const fontNumMap: Record<string, number> = { sm: 12, base: 14, lg: 16, xl: 18 };
    setChatFontSize(resolvedFontSize);
    const restoredUiScale =
      typeof user.uiScalePercent === 'number'
        ? clampUiScalePercent(user.uiScalePercent)
        : DEFAULT_UI_SCALE_PERCENT;
    setUiScalePercent(restoredUiScale);
    setPmPrivacyMode(user.pmPrivacyMode || (user.isPmDisabled ? 'none' : 'all'));
    setIsPmDisabled(Boolean(user.isPmDisabled || user.pmPrivacyMode === 'none'));
    setHideTypingAndRead(Boolean(user.hideTypingAndRead));
    setBatterySaver(Boolean(user.batterySaver));
    setEntranceEffectEnabled(user.entranceEffectEnabled !== false);
    setLiveGiftOverlayEnabled(user.liveGiftOverlayEnabled !== false);
    setBookmarkedWallIds(Array.isArray(user.bookmarkedWallPosts) ? user.bookmarkedWallPosts : []);
    if (user.role === 'guest' || user.role === 'visitor') {
      setIgnoredUsers([]);
      setStarredMessages([]);
      setPmPinnedUsers([]);
      setPmMutedUsers([]);
      setPmArchivedUsers([]);
      setUserFriends([]);
      setDailyStreakCount(0);
      setDailyRewardClaimedToday(false);
      try {
        removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
        removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
        localStorage.removeItem('ch_pm_pinned');
        localStorage.removeItem('ch_pm_muted');
        localStorage.removeItem('ch_pm_archived');
      } catch {}
    }

    setIsSubmitting(false);
    setLoginError(null);
    saveUserPrefs({
      username: user.role !== 'guest' ? user.username : undefined,
      displayName: user.displayName || user.username,
      avatarUrl: optimizeCloudinaryImageUrl(user.avatarUrl, { isAvatar: true }) || user.avatarUrl,
      lastRoom: user.room || 'الغرفة العامة',
      nameColor: persistentNameColor || undefined,
      textColor: persistentTextColor || undefined,
      statusColor: persistentStatusColor || undefined,
      nameGradient: persistentNameGradient,
      uiScalePercent: restoredUiScale,
      chatFontSize: fontNumMap[resolvedFontSize] || 14,
      theme: resolvedTheme,
      fontFamily: resolvedFontFamily,
      chatFontWeight: resolvedFontWeight,
      wallpaper: resolvedWallpaper,
      bubbleStyle: resolvedBubbleStyle,
      ...(typeof user.entranceEffectEnabled === 'boolean'
        ? { entranceEffectEnabled: user.entranceEffectEnabled }
        : {}),
      ...(typeof user.liveGiftOverlayEnabled === 'boolean'
        ? { liveGiftOverlayEnabled: user.liveGiftOverlayEnabled }
        : {})
    });
    syncServiceWorkerSession({
      username: user.username,
      room: user.room || 'الغرفة العامة',
      keepOnline: depsRef.current.keepAlivePlayerEnabled,
      socketConnected: Boolean(s.connected)
    }).catch(() => {});
    requestScreenWakeLock();
    if (depsRef.current.keepAlivePlayerEnabled) {
      const info = depsRef.current.buildKeepAliveMediaInfo(user.username, user.room || 'الغرفة العامة');
      const activeKind = mediaSessionManager.getActiveMediaKind();
      const higherMediaActive =
        Boolean(floatingVideoStateRef.current) ||
        mediaSessionManager.isCallModeActive() ||
        (Boolean(activeKind) && activeKind !== 'keepalive');
      if (isKeepAliveManuallyPaused() || higherMediaActive) {
        updateMediaSessionMetadata(info);
      } else {
        startSilentAudioKeepAlive(info);
      }
    }
    startHeartbeatWorker(s);
    depsRef.current.flushPendingMessagesQueue(s);
    if (pendingCallActionRef.current) {
      const callAct = pendingCallActionRef.current;
      pendingCallActionRef.current = null;
      s.emit('pmCallAnswer', {
        callId: callAct.callId,
        toId: callAct.toId,
        toUsername: callAct.toUsername,
        accepted: callAct.type === 'answer'
      });
    }

    const lastMsg = messagesRef.current[messagesRef.current.length - 1];
    const sinceTs = lastMsg?.timestamp || roomEntryTimestampRef.current;
    if (sinceTs) {
      s.emit('syncRoomMessages', {
        roomId: user.room || 'الغرفة العامة',
        lastTimestamp: sinceTs,
        lastSyncAt: lastRoomSyncAtRef.current || sinceTs
      });
    }
    if (typeof document === 'undefined' || !document.hidden) {
      s.emit('userPresenceChange', { state: 'online' });
    }
    audioManagerRef.current?.setAdminMuted(Boolean(user.isVoiceMutedByAdmin));
    if (user.micSlot !== null && !audioManagerRef.current?.isInVoice) {
      s.emit('dropMic');
      setCurrentUser((prev) => (prev ? { ...prev, micSlot: null, isVoice: false, isSpeaking: false } : null));
    }
    if (user.room && user.room !== 'خارج الغرف') {
      s.emit('getLiveBroadcast', { room: user.room });
    }
  });

  s.on('sessionRestoreFailed', (data?: { reason?: string }) => {
    const exitingLower = currentUserRef.current?.username?.trim().toLowerCase() || '';
    audioManagerRef.current?.dropMicSlot();
    audioManagerRef.current?.resetForRoomSwitch();
    cleanupClientLiveSession(true);
    mediaSessionManager.deactivateMedia('active-room-mic');
    mediaSessionManager.exitCallMode();
    setActiveCall(null);
    setIncomingCall(null);
    earlyCallSignalsRef.current = [];
    roomMessagesCacheRef.current.clear();
    roomHistoryMetaHasMoreRef.current.clear();
    lastRoomSyncAtRef.current = 0;
    isPendingRestoreHistoryRef.current = false;
    depsRef.current.clearLocalSessionState(false);
    stopSilentAudioKeepAlive('session-end');
    stopHeartbeatWorker();
    setRosterUsers([]);
    if (exitingLower) {
      setAllConnectedUsers((prev) => {
        const next = prev.filter((u) => u.username.trim().toLowerCase() !== exitingLower);
        setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
        return next;
      });
    }
    if (currentUserRef.current) {
      currentUserRef.current = null;
      setCurrentUser(null);
      const reasonMsg = data?.reason || 'انتهت صلاحية الجلسة أو تم تسجيل الدخول من جهاز آخر.';
      setLoginError(reasonMsg);
      depsRef.current.showToast(reasonMsg, 'error');
      if (s.connected) s.emit('getRecentLogins');
    }
  });

  s.on('loggedOutSuccess', () => {
    const exitingLower = currentUserRef.current?.username?.trim().toLowerCase() || '';
    setIsSubmitting(false);
    stopSilentAudioKeepAlive('session-end');
    stopHeartbeatWorker();
    roomMessagesCacheRef.current.clear();
    roomHistoryMetaHasMoreRef.current.clear();
    lastRoomSyncAtRef.current = 0;
    isPendingRestoreHistoryRef.current = false;
    setRosterUsers([]);
    if (exitingLower) {
      setAllConnectedUsers((prev) => {
        const next = prev.filter((u) => u.username.trim().toLowerCase() !== exitingLower);
        setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
        return next;
      });
    }
    if (currentUserRef.current) {
      currentUserRef.current = null;
      setCurrentUser(null);
    }
    depsRef.current.clearLocalSessionState(true);
    if (s.connected) s.emit('getRecentLogins');
  });

  s.on('adminBootstrapStatus', (d: { needsAdminSetup?: boolean }) => {
    if (typeof d?.needsAdminSetup === 'boolean') {
      setNeedsAdminSetup(d.needsAdminSetup);
    }
  });

  s.on('sessionTokenRefreshed', ({ cookieGrant }: { cookieGrant?: string }) => {
    if (cookieGrant) {
      depsRef.current.exchangeCookieGrant(cookieGrant).catch(() => {});
    }
    const u = currentUserRef.current;
    if (u) {
      syncServiceWorkerSession({
        username: u.username,
        room: u.room || 'الغرفة العامة',
        keepOnline: depsRef.current.keepAlivePlayerEnabled,
        socketConnected: Boolean(s.connected)
      }).catch(() => {});
    }
  });

  s.on('loginError', (msg: string) => {
    if (!currentUserRef.current) {
      stopSilentAudioKeepAlive('session-end');
    }
    sounds.playError();
    setLoginError(msg);
    setIsSubmitting(false);
    depsRef.current.showToast(msg, 'error');
  });

  s.on('roomHistoryMeta', (meta: { room?: string; hasMore?: boolean; isRestore?: boolean }) => {
    if (!meta || typeof meta !== 'object') return;
    const metaRoomLower = (meta.room || currentUserRef.current?.room || '').trim().toLowerCase();
    const curRoomLower = (currentUserRef.current?.room || '').trim().toLowerCase();
    if (metaRoomLower) {
      roomHistoryMetaHasMoreRef.current.set(metaRoomLower, Boolean(meta.hasMore));
    }
    if (typeof meta.isRestore === 'boolean') {
      isPendingRestoreHistoryRef.current = meta.isRestore && messagesRef.current.length > 0;
    }
    if (!metaRoomLower || !curRoomLower || metaRoomLower === curRoomLower) {
      if (!isPendingRestoreHistoryRef.current) {
        setHasMoreOlderRoomMsgs(Boolean(meta.hasMore));
      }
    }
  });

  s.on('chatHistory', (historyPayload: Message[] | { room?: string; messages?: Message[]; hasMore?: boolean }) => {
    depsRef.current.dismissRoomSkeleton();
    const rawList = Array.isArray(historyPayload)
      ? historyPayload
      : Array.isArray(historyPayload?.messages)
      ? historyPayload.messages
      : [];
    const targetRoom = !Array.isArray(historyPayload) && historyPayload?.room ? historyPayload.room : currentUserRef.current?.room || '';
    const roomLower = targetRoom.trim().toLowerCase();
    const limit = Math.max(1, messageRetentionLimitsRef.current?.roomMaxMessages || 200);
    const list = rawList.slice(-limit).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const metaHasMore = !Array.isArray(historyPayload) && typeof historyPayload?.hasMore === 'boolean'
      ? historyPayload.hasMore
      : roomLower && roomHistoryMetaHasMoreRef.current.has(roomLower)
      ? Boolean(roomHistoryMetaHasMoreRef.current.get(roomLower))
      : list.length >= 35;
    const isRestoreMerge = isPendingRestoreHistoryRef.current;
    isPendingRestoreHistoryRef.current = false;
    lastRoomSyncAtRef.current = Date.now();

    if (isRestoreMerge) {
      setMessages((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        const mergedMap = new Map<string, Message>();
        safe.forEach((m) => {
          if (m?.id) mergedMap.set(m.id, m);
        });
        list.forEach((m) => {
          if (m?.id) mergedMap.set(m.id, { ...m, deliveryState: 'sent' as const });
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        const finalMerged = depsRef.current.pruneMessagesByRoomLimit(merged, limit);
        if (roomLower) {
          roomMessagesCacheRef.current.set(roomLower, {
            messages: finalMerged,
            hasMore: metaHasMore,
            cachedAt: Date.now()
          });
        }
        return finalMerged;
      });
      return;
    }

    forceRoomScrollBottomRef.current = true;
    const finalList = list.map((m) => ({ ...m, deliveryState: 'sent' as const }));
    setMessages(finalList);
    setHasMoreOlderRoomMsgs(metaHasMore);
    if (roomLower) {
      roomMessagesCacheRef.current.set(roomLower, {
        messages: finalList,
        hasMore: metaHasMore,
        cachedAt: Date.now()
      });
    }
  });

  s.on('message', (msg: Message) => {
    if (!msg) return;
    depsRef.current.dismissRoomSkeleton();
    setTypingUsers((prev) => prev.filter((u) => u.username.toLowerCase() !== msg.username.toLowerCase()));
    setMessages((prev) => {
      const safe = Array.isArray(prev) ? prev : [];
      let matchedIdx = -1;
      for (let i = safe.length - 1; i >= 0; i--) {
        const m = safe[i];
        if (!m) continue;
        if ((msg.id && m.id === msg.id) || (msg.clientTempId && m.clientTempId === msg.clientTempId)) {
          matchedIdx = i;
          break;
        }
      }
      const limit = Math.max(1, messageRetentionLimitsRef.current?.roomMaxMessages || 200);
      if (matchedIdx !== -1) {
        const next = [...safe];
        next[matchedIdx] = { ...msg, deliveryState: 'sent' as const };
        return depsRef.current.pruneMessagesByRoomLimit(next, limit);
      }
      const updated = [...safe, { ...msg, deliveryState: 'sent' as const }];
      return depsRef.current.pruneMessagesByRoomLimit(updated, limit);
    });
    if (msg.isGiftAnnouncement && msg.giftInfo && liveGiftOverlayEnabledRef.current && !batterySaverRef.current) {
      const giftId = msg.id || `gift-${Date.now()}`;
      setLiveGiftOverlay({
        id: giftId,
        fromUsername: msg.giftInfo.fromUsername,
        toUsername: msg.giftInfo.toUsername,
        giftTitle: msg.giftInfo.giftTitle,
        giftUrl: msg.giftInfo.giftUrl,
        giftMessage: msg.giftInfo.giftMessage
      });
      if (liveGiftOverlayTimerRef.current) clearTimeout(liveGiftOverlayTimerRef.current);
      liveGiftOverlayTimerRef.current = setTimeout(() => {
        liveGiftOverlayTimerRef.current = null;
        setLiveGiftOverlay((curr) => (curr?.id === giftId ? null : curr));
      }, 4800);
    }
    const currentU = currentUserRef.current;
    if (currentU && msg.username !== currentU.username) {
      if (ignoredUsersSetRef.current.has(msg.username.toLowerCase().trim())) {
        return;
      }
      if (!isNearBottomRef.current && msg.id) {
        setUnreadRoomMsgCount((c) => c + 1);
        setFirstUnreadRoomMsgId((prev) => prev || msg.id);
      }

      if (msg.badge && msg.badge.includes('دخل الى')) {
        sounds.playMemberJoin();
      } else {
        const isMentioned = Boolean(
          msg.text &&
            (msg.text.includes(`@${currentU.username}`) ||
              msg.text.toLowerCase().includes(`@${currentU.username.toLowerCase()}`) ||
              new RegExp(`@\\s*${currentU.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,.:;!?،؟]|$)`, 'i').test(
                msg.text
              ))
        );

        if (isMentioned) {
          if (msg.id) {
            setUnreadMentionIds((prev) => (prev.includes(msg.id) ? prev : [...prev, msg.id]));
          }
          sounds.playMentionPing();
          if (!allNotificationsDisabledRef.current) {
            depsRef.current.showToast(`قام @${msg.username} بالإشارة إليك في الدردشة! 🔔`, 'info');
            if (typeof document !== 'undefined' && document.hidden) {
              notifyMention(msg.username, msg.text, currentU.room || 'الغرفة العامة', {
                avatarUrl: msg.avatarUrl
              }).catch(() => {});
            }
          }
        } else if (
          msg.badge &&
          (msg.badge.includes('إشعار عام') ||
            msg.badge.includes('إدارة') ||
            msg.badge.includes('إعلان') ||
            msg.badge.includes('تنبيه'))
        ) {
          sounds.playGeneralAlertPing();
          if (typeof document !== 'undefined' && document.hidden && !allNotificationsDisabledRef.current) {
            sendBrowserNotification({
              title: `📢 إشعار عام من ${msg.username}`,
              body: msg.text || 'إشعار جديد في الغرفة',
              icon: msg.avatarUrl,
              tag: `alert-${msg.id}`,
              renotify: true
            }).catch(() => {});
          }
        } else {
          sounds.playMessagePing();
          if (typeof document !== 'undefined' && document.hidden && !allNotificationsDisabledRef.current) {
            sendBrowserNotification({
              title: `💬 ${msg.username} (${msg.room || currentU.room})`,
              body: msg.text || (msg.voiceNote ? '🎙️ رسالة صوتية' : '📎 مرفق وسائط'),
              icon: msg.avatarUrl,
              tag: `room-msg-${msg.room || 'general'}`,
              renotify: false
            }).catch(() => {});
          }
        }
      }
    }
  });

  s.on('generalAlert', ({ from, text }: { from: string; text: string }) => {
    sounds.playGeneralAlertPing();
    depsRef.current.showToast(`📢 إشعار عام من [${from}]: ${text}`, 'info');
  });

  s.on('micSlotsUpdated', (slots: MicSlot[]) => {
    setMicSlots(slots);
    setMicActionSlot((prev) => {
      if (!prev) return null;
      const matched = slots.find((item) => item.slotNumber === prev.slotNumber);
      return matched && matched.user ? { slotNumber: matched.slotNumber, slotUser: matched.user } : null;
    });
    if (currentUserRef.current) {
      const myLowerName = currentUserRef.current.username.toLowerCase();
      const mySlot = slots.find(
        (slotItem) =>
          slotItem.user && (slotItem.user.id === s.id || slotItem.user.username.toLowerCase() === myLowerName)
      );
      const newSlotNum = mySlot ? mySlot.slotNumber : null;
      const mgr = audioManagerRef.current;
      if (newSlotNum === null && mgr?.isInVoice && !mgr.isTakeMicInFlight() && currentUserRef.current.micSlot !== null) {
        mgr.leaveVoice();
        setMicVolume(0);
        mediaSessionManager.deactivateMedia('active-room-mic');
        if (!activeCallRef.current && !incomingCallRef.current && !liveMediaStreamRef.current) {
          mediaSessionManager.exitCallMode();
        }
      }
      setCurrentUser((prev) =>
        prev
          ? {
              ...prev,
              micSlot: newSlotNum,
              isVoice: newSlotNum !== null,
              isMuted: mySlot?.user ? Boolean(mySlot.user.isMuted) : Boolean(prev.isTextMuted || prev.isVoiceMutedByAdmin),
              isSpeaking: mySlot?.user ? Boolean(mySlot.user.isSpeaking) : false
            }
          : null
      );
    }
  });

  s.on('roomUsers', ({ users: updatedUsers }: { users: User[] }) => {
    setRosterUsers(updatedUsers);
    if (currentUserRef.current) {
      const me = updatedUsers.find((u) => u.id === s.id);
      if (me) setCurrentUser(me);
    }
  });

  s.on(
    'roomPresenceDelta',
    ({ room, type, user }: { room?: string; type: 'join' | 'leave' | 'update'; user: User }) => {
      if (!user) return;
      const activeRoom = currentUserRef.current?.room;
      if (room && activeRoom && room.trim().toLowerCase() !== activeRoom.trim().toLowerCase()) {
        return;
      }
      const targetId = user.id;
      const targetLower = (user.username || '').trim().toLowerCase();
      const isOfflineRemoval = type === 'leave' || (user.presenceState === 'offline' && !user.isBot);
      setRosterUsers((prev) => {
        const safePrev = Array.isArray(prev) ? prev : [];
        if (isOfflineRemoval) {
          return safePrev.filter((u) => u.id !== targetId && (u.username || '').trim().toLowerCase() !== targetLower);
        }
        const idx = safePrev.findIndex((u) => u.id === targetId || (u.username || '').trim().toLowerCase() === targetLower);
        if (idx !== -1) {
          const next = [...safePrev];
          next[idx] = user;
          return next;
        }
        return [user, ...safePrev];
      });
      if (currentUserRef.current && user.id === s.id && !isOfflineRemoval) {
        setCurrentUser(user);
      }
    }
  );

  s.on('roomsUpdated', (rooms: ChatRoom[]) => {
    setRoomsList(rooms);
    saveDeltaCachePatch({ data: { rooms } });
  });

  s.on('offlinePrivateMessages', (messages: PrivateMessage[]) => {
    if (!Array.isArray(messages) || messages.length === 0) return;
    setPrivateMessages((prev) => {
      const safe = Array.isArray(prev) ? prev : [];
      const existingIds = new Set(safe.map((m) => m?.id));
      const newOnes = messages.filter((m) => m && !existingIds.has(m.id));
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      const updated = [...safe, ...newOnes];
      return updated.length > limit ? updated.slice(-limit) : updated;
    });
    sounds.playPrivateMessagePing();
    try {
      navigator.vibrate?.([30, 60, 30]);
    } catch {}
    depsRef.current.showToast(`📬 لديك ${messages.length} رسالة خاصة جديدة في صندوق الوارد!`, 'info');
  });

  s.on(
    'userMemberDataSync',
    ({
      ignoredUsers: serverIgnored,
      starredMessages: serverStarred,
      friends: serverFriends,
      pmPinnedUsers: serverPmPinned,
      pmMutedUsers: serverPmMuted,
      pmArchivedUsers: serverPmArchived,
      dailyStreak: serverDailyStreak,
      lastDailyRewardDate: serverLastDailyRewardDate
    }: {
      ignoredUsers?: string[];
      starredMessages?: StarredMessageItem[];
      friends?: string[];
      pmPinnedUsers?: string[];
      pmMutedUsers?: string[];
      pmArchivedUsers?: string[];
      dailyStreak?: number;
      lastDailyRewardDate?: string;
    }) => {
      if (Array.isArray(serverIgnored)) {
        setIgnoredUsers(serverIgnored);
        const compactedIgnored = compactStringListForStorage(
          serverIgnored,
          IGNORED_USERS_LOCAL_CAP,
          IGNORED_USERS_LOCAL_MAX_BYTES
        );
        if (compactedIgnored.length === 0) {
          removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
        } else {
          writeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS, JSON.stringify(compactedIgnored));
        }
      }
      if (Array.isArray(serverStarred)) {
        setStarredMessages(serverStarred);
        const compactedStarred = compactStarredMessagesForStorage(serverStarred);
        if (compactedStarred.length === 0) {
          removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
        } else {
          writeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES, JSON.stringify(compactedStarred));
        }
      }
      if (Array.isArray(serverFriends)) {
        setUserFriends(serverFriends);
      }
      if (Array.isArray(serverPmPinned)) {
        setPmPinnedUsers(serverPmPinned);
        try {
          const compactedPinned = compactStringListForStorage(serverPmPinned);
          if (compactedPinned.length === 0) localStorage.removeItem('ch_pm_pinned');
          else localStorage.setItem('ch_pm_pinned', JSON.stringify(compactedPinned));
        } catch {}
      }
      if (Array.isArray(serverPmMuted)) {
        setPmMutedUsers(serverPmMuted);
        pmMutedUsersRef.current = serverPmMuted;
        try {
          const compactedMuted = compactStringListForStorage(serverPmMuted);
          if (compactedMuted.length === 0) localStorage.removeItem('ch_pm_muted');
          else localStorage.setItem('ch_pm_muted', JSON.stringify(compactedMuted));
        } catch {}
      }
      if (Array.isArray(serverPmArchived)) {
        setPmArchivedUsers(serverPmArchived);
        try {
          const compactedArchived = compactStringListForStorage(serverPmArchived);
          if (compactedArchived.length === 0) localStorage.removeItem('ch_pm_archived');
          else localStorage.setItem('ch_pm_archived', JSON.stringify(compactedArchived));
        } catch {}
      }
      if (typeof serverDailyStreak === 'number') {
        setDailyStreakCount(serverDailyStreak);
      }
      if (typeof serverLastDailyRewardDate === 'string') {
        const todayKey = new Date().toISOString().slice(0, 10);
        setDailyRewardClaimedToday(serverLastDailyRewardDate === todayKey);
      }
    }
  );

  s.on('dailyRewardResult', (res: { ok?: boolean; claimedToday?: boolean; streak?: number }) => {
    if (!res) return;
    if (typeof res.streak === 'number') {
      setDailyStreakCount(res.streak);
    }
    if (res.claimedToday || res.ok) {
      setDailyRewardClaimedToday(true);
    }
  });

  s.on(
    'privateChatHistory',
    ({ messages: historyMsgs, hasMore }: { partnerUsername: string; messages: PrivateMessage[]; hasMore?: boolean }) => {
      if (typeof hasMore === 'boolean') {
        setHasMoreOlderPm(hasMore);
      } else if (!Array.isArray(historyMsgs) || historyMsgs.length === 0) {
        setHasMoreOlderPm(false);
      }
      if (!Array.isArray(historyMsgs) || historyMsgs.length === 0) return;
      setPrivateMessages((prev) => {
        const safe = Array.isArray(prev) ? prev : [];
        const byKey = new Map<string, PrivateMessage>();
        const tempIdToId = new Map<string, string>();
        for (const m of safe) {
          if (!m) continue;
          const key = m.id || m.clientTempId;
          if (!key) continue;
          byKey.set(key, m);
          if (m.clientTempId && m.id) {
            tempIdToId.set(m.clientTempId, m.id);
          }
        }
        let changed = false;
        for (const inc of historyMsgs) {
          if (!inc) continue;
          const normalized: PrivateMessage = { ...inc, deliveryState: 'sent' as const };
          if (inc.clientTempId && byKey.has(inc.clientTempId) && inc.id && inc.clientTempId !== inc.id) {
            byKey.delete(inc.clientTempId);
            changed = true;
          }
          const lookupKey = inc.id || (inc.clientTempId ? tempIdToId.get(inc.clientTempId) || inc.clientTempId : '');
          if (!lookupKey) continue;
          const existing = byKey.get(lookupKey);
          if (!existing) {
            byKey.set(lookupKey, normalized);
            changed = true;
          } else {
            const hasDiff =
              existing.text !== normalized.text ||
              existing.status !== normalized.status ||
              existing.readAt !== normalized.readAt ||
              Boolean(existing.isEdited) !== Boolean(normalized.isEdited) ||
              Boolean(existing.isDeletedForEveryone) !== Boolean(normalized.isDeletedForEveryone) ||
              existing.deliveryState !== 'sent';
            if (hasDiff) {
              byKey.set(lookupKey, normalized);
              changed = true;
            }
          }
        }
        if (!changed) return prev;
        const merged = Array.from(byKey.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
        const finalMsgs = merged.length > limit ? merged.slice(-limit) : merged;
        if (messageRetentionLimitsRef.current?.ephemeralPrivateMode === false) {
          depsRef.current.persistPrivateMessagesSession(finalMsgs, limit);
        }
        return finalMsgs;
      });
    }
  );

  s.on('newPrivateMessage', (pm: PrivateMessage) => {
    if (!pm) return;
    const senderPmKey = (pm.fromUsername || '').trim().toLowerCase();
    if (senderPmKey) {
      setPmTypingUsers((prev) => {
        if (!prev[senderPmKey]) return prev;
        const next = { ...prev };
        delete next[senderPmKey];
        return next;
      });
    }

    const currentU = currentUserRef.current;
    const myUsername = (currentU?.username || '').trim().toLowerCase();
    const isFromMe = (myUsername && pm.fromUsername.trim().toLowerCase() === myUsername) || pm.fromId === s.id;
    const otherUsername = pm.fromUsername;
    const isDocumentVisible = typeof document !== 'undefined' && document.visibilityState === 'visible';
    const isCurrentlyViewingThisChat =
      !isFromMe &&
      isDocumentVisible &&
      activeDrawerRef.current === 'pm' &&
      Boolean(selectedPmUserRef.current) &&
      selectedPmUserRef.current!.username.trim().toLowerCase() === otherUsername.trim().toLowerCase();

    const pmToStore: PrivateMessage = isCurrentlyViewingThisChat
      ? { ...pm, status: 'read' as const, readAt: Date.now(), deliveryState: 'sent' as const }
      : { ...pm, deliveryState: 'sent' as const };

    setPrivateMessages((prev) => {
      const safe = Array.isArray(prev) ? prev : [];
      const limit = Math.max(1, messageRetentionLimitsRef.current?.privateMaxMessages || 100);
      let matchedIdx = -1;
      for (let i = safe.length - 1; i >= 0; i--) {
        const m = safe[i];
        if (!m) continue;
        if ((pm.id && m.id === pm.id) || (pm.clientTempId && m.clientTempId === pm.clientTempId)) {
          matchedIdx = i;
          break;
        }
      }
      if (matchedIdx !== -1) {
        const next = [...safe];
        next[matchedIdx] = pmToStore;
        return next.length > limit ? next.slice(-limit) : next;
      }
      const updated = [...safe, pmToStore];
      return updated.length > limit ? updated.slice(-limit) : updated;
    });

    if (!isFromMe) {
      if (ignoredUsersSetRef.current.has(pm.fromUsername.toLowerCase().trim())) {
        return;
      }
      const isPartnerMuted = pmMutedUsersRef.current.some(
        (m) => m.toLowerCase().trim() === pm.fromUsername.toLowerCase().trim()
      );

      if (!isPartnerMuted) {
        sounds.playPrivateMessagePing();
        try {
          navigator.vibrate?.([20, 50, 20]);
        } catch {}
      }

      if (isCurrentlyViewingThisChat) {
        if (!hideTypingAndReadRef.current) {
          s.emit('markPrivateMessagesRead', {
            partnerUsername: pm.fromUsername,
            partnerId: pm.fromId
          });
        }
      } else {
        setUnreadPerUser((prev) => {
          const next = {
            ...prev,
            [otherUsername]: (prev[otherUsername] || 0) + 1
          };
          writeMigratedStorage('session', APP_SESSION_KEYS.UNREAD_PM, JSON.stringify(next));
          return next;
        });
        setNotificationCount((c) => c + 1);

        if (!isPartnerMuted && !allNotificationsDisabledRef.current && typeof document !== 'undefined' && document.hidden) {
          notifyPrivateMessage(pm.fromUsername, pm.text, {
            avatarUrl: pm.fromAvatar,
            onOpenPm: () => {
              const partner: User =
                rosterUsersRef.current.find((u) => u.username.toLowerCase() === pm.fromUsername.toLowerCase()) ||
                allConnectedUsersRef.current.find((u) => u.username.toLowerCase() === pm.fromUsername.toLowerCase()) || {
                  id: pm.fromId || `user-${pm.fromUsername}`,
                  username: pm.fromUsername,
                  room: 'الغرفة العامة',
                  avatarSeed: pm.fromUsername,
                  statusQuote: '',
                  flag: '🇸🇦',
                  role: 'member',
                  likes: 0,
                  points: 0,
                  isVoice: false,
                  micSlot: null,
                  isMuted: false,
                  isTextMuted: false,
                  isSpeaking: false,
                  joinedAt: Date.now()
                };
              setSelectedPmUser(partner);
              setActiveDrawer('pm');
            }
          }).catch(() => {});
        }
        if (!isPartnerMuted) {
          depsRef.current.showToast(`رسالة خاصة جديدة من ${pm.fromUsername} 🔒`, 'info');
        }
      }
    }
  });

  s.on('monitoredWordsUpdated', (words: string[]) => {
    setMonitoredWordsList(words);
  });

  const cleanupSocialEvents = registerSocialAndMediaSocketEvents({
    socket: s,
    params,
    cleanupClientLiveSession
  });

  socketRef.current = s;
  setSocket(s);

  const cleanupVisibility = setupVisibilityResync(s, (wasDisconnected, elapsedBgSeconds) => {
    if (!wasDisconnected && elapsedBgSeconds < 10) {
      return;
    }
    const currentRoom = currentUserRef.current?.room || 'الغرفة العامة';
    if (s.connected && currentUserRef.current) {
      const roomMsgs = messagesRef.current.filter(
        (m) => m && m.room && m.room.trim().toLowerCase() === currentRoom.trim().toLowerCase()
      );
      const lastMsg = roomMsgs[roomMsgs.length - 1];
      const isEphemeralRooms = messageRetentionLimitsRef.current?.ephemeralRoomsMode !== false;
      const sinceTs = lastMsg?.timestamp || roomEntryTimestampRef.current;
      if (sinceTs && (!isEphemeralRooms || roomMsgs.length > 0)) {
        s.emit('syncRoomMessages', {
          roomId: currentRoom,
          lastTimestamp: sinceTs,
          lastSyncAt: lastRoomSyncAtRef.current || sinceTs
        });
      }
      if (
        messageRetentionLimitsRef.current?.ephemeralPrivateMode === false &&
        activeDrawerRef.current === 'pm' &&
        selectedPmUserRef.current?.username
      ) {
        s.emit('getPrivateChatHistory', { partnerUsername: selectedPmUserRef.current.username });
      }
      if (activeDrawerRef.current === 'wall') {
        const latestUpdatedAt = wallPostsRef.current.reduce(
          (max, p) => Math.max(max, p.updatedAt || p.timestamp || 0),
          0
        );
        s.emit('getWallPosts', {
          version: clientWallVersionRef.current,
          since: latestUpdatedAt > 0 ? latestUpdatedAt : undefined,
          knownIds: wallPostsRef.current.map((p) => p.id)
        });
      }
      depsRef.current.flushPendingMessagesQueue(s);
    } else if (s.disconnected) {
      s.connect();
    }
  });

  const manager = new AudioMeshManager(s);
  audioManagerRef.current = manager;
  const unregisterBfCache = registerBfCacheCallbacks({
    onHide: () => manager.suspendSfuForBfCache(),
    onShow: () => manager.resumeSfuAfterBfCache()
  });
  manager.onVolumeChange = (vol) => setMicVolume(vol);
  manager.onAutoplayBlocked = (blocked) => setVoiceAutoplayBlocked(blocked);
  manager.onSharedMusicChange = (st) => setSharedMusicState(st);
  manager.onSmartIsolationChange = (iso) => setSmartIsolationStatus(iso);
  manager.onError = (err) => {
    sounds.playError();
    depsRef.current.showToast(err, 'error');
  };
  setSmartIsolationStatus(manager.getSmartIsolationStatus());
  setAudioManager(manager);

  const liveMgr = new LiveBroadcastAudioManager(s);
  liveAudioManagerRef.current = liveMgr;
  liveMgr.onAutoplayBlocked = (blocked) => setLiveAudioBlocked(blocked);
  liveMgr.onRemoteVideoStream = (stream) => setLiveRemoteVideoStream(stream);

  return () => {
    stopHeartbeatWorker();
    window.clearTimeout(appearanceFallbackTimer);
    if (adminSirenTimer !== null) {
      window.clearTimeout(adminSirenTimer);
      adminSirenTimer = null;
    }
    cleanupSocialEvents();
    if (floatingLikeTimerRef.current) {
      clearTimeout(floatingLikeTimerRef.current);
      floatingLikeTimerRef.current = null;
    }
    if (vipEntranceTimerRef.current) {
      clearTimeout(vipEntranceTimerRef.current);
      vipEntranceTimerRef.current = null;
    }
    unregisterBfCache();
    cleanupVisibility();
    socketRef.current = null;
    audioManagerRef.current = null;
    liveAudioManagerRef.current = null;
    manager.destroy();
    liveMgr.destroy();
    s.removeAllListeners();
    s.disconnect();
  };
}
