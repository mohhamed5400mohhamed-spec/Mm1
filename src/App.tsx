import React, { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense, useMemo, useCallback } from 'react';
import type { Socket } from 'socket.io-client';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Volume2,
  VolumeX,
  Send,
  Users,
  Eye,
  EyeOff,
  RotateCw,
  Settings,
  MessageCircle,
  Hash,
  Shield,
  ShieldCheck,
  Sliders,
  Crown,
  Video,
  X,
  Sparkles,
  AlertTriangle,
  AlertCircle,
  Lock,
  Search,
  Gift,
  BellRing,
  Megaphone,
  Music,
  Gamepad2,
  Reply,
  Edit3,
  Hand,
  Tv,
  BarChart3,
  Layers
} from 'lucide-react';
import { AudioMeshManager, SharedMusicState, SmartIsolationStatus, fetchSfuRoomConfig } from './utils/audioMesh';
import { LiveBroadcastAudioManager } from './utils/liveBroadcastMedia';
import type {
  RoomStatData,
  LikesThresholdSettings,
  ServerSecuritySettings,
  MessageRetentionLimits
} from './types/chat';
import type { IncomingCallData, CallPartner, ActiveCallState, QueuedCallSignal } from './components/PrivateCallOverlay';
import {
  sounds,
  MessageSoundId,
  JoinSoundId,
  PrivateSoundId,
  MentionSoundId,
  AlertSoundId
} from './utils/soundEffects';
import { useEscapeKey } from './utils/useEscapeKey';
import { DEFAULT_AVATAR_SVG } from './utils/avatarConstants';
import type { RoomChatComposerHandle } from './components/RoomChatComposer';
import type { PmChatComposerHandle } from './components/PmChatComposer';
import {
  DEFAULT_MEMBERSHIP_DESIGN_CATALOG,
  type MembershipDesignCatalog,
  resolveMemberBgUrl
} from './constants/membershipDesigns';
import { seedBgAspect } from './utils/bgDimensionsCache';
import type { ChatQualitySettings } from './types/chat';
import {
  DEFAULT_CHAT_QUALITY_SETTINGS,
  getEffectiveQualityProfile,
  subscribeQualityProfile,
  setServerChatQualitySettings,
  getUserLocalWeakNetOverride,
  setUserLocalWeakNetOverride
} from './utils/networkQualityEngine';
import {
  normalizePlayableVideoUrl,
  optimizeCloudinaryImageUrl
} from './utils/mediaUrl';
import {
  readDeltaCache,
  getCachedVersions,
  saveDeltaCachePatch
} from './utils/clientDeltaCache';
import { RoomMessagesSkeleton } from './components/RoomMessagesSkeleton';
import { MicSlotsBar, getLatestMicVolume, publishMicVolume } from './components/MicSlotsBar';
import {
  getApiBaseUrl,
  markAuthCookieSynced,
  trackAuthCookieExchange
} from './utils/apiBase';
import { DEFAULT_ROLES_CONFIG } from './utils/permissions';
import {
  loadUserPrefs,
  saveUserPrefs,
  clearSessionUserPrefs
} from './utils/userPrefsStorage';
import {
  APP_LOCAL_KEYS,
  APP_SESSION_KEYS,
  readMigratedStorage,
  writeMigratedStorage,
  removeMigratedStorage,
  cleanupLegacyStorageKeysOnce
} from './utils/storageKeys';
import {
  compactStarredMessagesForStorage,
  compactStringListForStorage,
  IGNORED_USERS_LOCAL_CAP,
  IGNORED_USERS_LOCAL_MAX_BYTES
} from './utils/compactLocalStorage';
import { DEFAULT_UI_SCALE_PERCENT, computeUiScaleFactor } from './utils/uiScale';
import {
  setSharedEmblemsConfig,
  formatAppRelativeTime as sharedFormatAppRelativeTime,
  formatMessageRelativeTime,
  formatCompactWallTime
} from './utils/messageFormatting';
import { type ChatShortcut } from './utils/chatShortcuts';
import {
  isNotificationSupported,
  getNotificationPermission,
  requestNotificationPermission,
  sendTestNotification,
  listenToNotificationClicks,
  consumePendingNotificationActionFromUrl,
  registerNotificationServiceWorker
} from './utils/browserNotifications';
import {
  startSilentAudioKeepAlive,
  unlockKeepAliveAudioOnGesture,
  stopSilentAudioKeepAlive,
  pauseKeepAliveAudio,
  resumeKeepAliveAudio,
  isKeepAliveAudioPlaying,
  isKeepAliveManuallyPaused,
  subscribeKeepAliveUiState,
  updateMediaSessionMetadata,
  stopHeartbeatWorker,
  setPersistOnlineInBackground,
  uploadMediaWithProgress,
  formatUploadDestinationNotice,
  getUploadDestinationLabel
} from './utils/connectionKeepAlive';
import {
  initServiceWorkerKeepAlive,
  syncServiceWorkerSession,
  clearServiceWorkerSession
} from './utils/serviceWorkerKeepAlive';
import { mediaSessionManager } from './utils/mediaSessionManager';
import { getCountryNameFromFlag, generateDeviceFingerprint, warmDeviceFingerprintIdle, detectIncognitoMode } from './utils/countryDetect';
import {
  EmblemsConfig,
  DEFAULT_EMBLEMS,
  DEFAULT_EMBLEMS_CONFIG,
  DEFAULT_FALCON_CHAT_BANNER,
  DEFAULT_FALCON_AVATAR_ICON
} from './utils/emblemsSystem';
import type {
  User,
  MemberEngagement,
  StoryComment,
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
  RecentLoginEntry,
  FilterAlertItem,
  OutboxPendingItem
} from './types/chat';
import type { DocumentWithPictureInPicture } from './types/domExtensions';
import type { RevealedNicksInfo } from './components/AudioAlertsAndRevealModals';
import type { YouTubeVideoInfo } from './utils/youtube';
import {
  getFontFamilyStyle,
  FONTS_LIST,
  resolveReadableNameColor,
  type ThemeFullStyle
} from './constants/themeStyles';

export type { RecentLoginEntry };

const falconIcon = DEFAULT_AVATAR_SVG;

// Helper for resilient dynamic imports with automatic retries on network drops / server reloads
function lazyWithRetry<T extends React.ComponentType<never>>(
  factory: () => Promise<{ default: T }>,
  retries = 3,
  interval = 800
): T {
  const loader = (() =>
    new Promise<{ default: T }>((resolve, reject) => {
      const attempt = (remaining: number) => {
        factory()
          .then(resolve)
          .catch((error) => {
            if (remaining <= 0) {
              reject(error);
            } else {
              setTimeout(() => attempt(remaining - 1), interval);
            }
          });
      };
      attempt(retries);
    })) as unknown as Parameters<typeof lazy>[0];
  return lazy(loader) as unknown as T;
}

// Lazy-loaded modal suites for instant initial page loading & resilient network caching
const AudioEqualizerAndEffects = lazyWithRetry(() => import('./components/AudioEqualizerAndEffects').then(m => ({ default: m.AudioEqualizerAndEffects })));
const IdentityProfileStudio = lazyWithRetry(() => import('./components/IdentityProfileStudio').then(m => ({ default: m.IdentityProfileStudio })));
const ThemeAndWallpaperCenter = lazyWithRetry(() => import('./components/ThemeAndWallpaperCenter').then(m => ({ default: m.ThemeAndWallpaperCenter })));
const SystemDiagnosticsModal = lazyWithRetry(() => import('./components/SystemDiagnosticsModal').then(m => ({ default: m.SystemDiagnosticsModal })));
const PrivateCallOverlay = lazyWithRetry(() => import('./components/PrivateCallOverlay').then(m => ({ default: m.PrivateCallOverlay })));
const MembershipDesignModal = lazyWithRetry(() => import('./components/MembershipDesignModal').then(m => ({ default: m.MembershipDesignModal })));
const MusicShareMiniPlayer = lazyWithRetry(() => import('./components/MusicShareMiniPlayer').then(m => ({ default: m.MusicShareMiniPlayer })));
const MembersRosterDrawer = lazyWithRetry(() => import('./components/MembersRosterDrawer').then(m => ({ default: m.MembersRosterDrawer })));
const SettingsDrawer = lazyWithRetry(() => import('./components/SettingsDrawer').then(m => ({ default: m.SettingsDrawer })));
const AccountSecurityModal = lazyWithRetry(() => import('./components/AccountSecurityModal').then(m => ({ default: m.AccountSecurityModal })));
const GamesAndEconomyHub = lazyWithRetry(() => import('./components/GamesAndEconomyHub').then(m => ({ default: m.GamesAndEconomyHub })));
import type { GamesHubTab } from './components/GamesAndEconomyHub';

import {
  SWUpdateBanner,
  OfflineStatusBanner,
  PushPermissionPromptBanner,
  subscribeToWebPush
} from './utils/pwaPushClient';
import { useSwipeNavigation } from './utils/useSwipeNavigation';
import type { BottomSheetActionItem } from './components/MobileBottomSheet';
import { hasPmPinEnabled } from './utils/pmPinStorage';
import type { StoryHighlightItem } from './components/InstagramStoryViewer';

const MobileBottomSheet = lazyWithRetry(() => import('./components/MobileBottomSheet').then(m => ({ default: m.MobileBottomSheet })));
const MultiPinnedBar = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.MultiPinnedBar })));
const RoomSearchModal = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.RoomSearchModal })));
const RoomThreadDrawer = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.RoomThreadDrawer })));
const RoomPollsModal = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.RoomPollsModal })));
const RaiseHandQueueModal = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.RaiseHandQueueModal })));
const WatchTogetherModal = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.WatchTogetherModal })));
const PreFlightMicCheckModal = lazyWithRetry(() => import('./components/RoomEnhancementsModals').then(m => ({ default: m.PreFlightMicCheckModal })));
const PmPinLockGate = lazyWithRetry(() => import('./components/PmEnhancementsSuite').then(m => ({ default: m.PmPinLockGate })));
const PmMediaVaultModal = lazyWithRetry(() => import('./components/PmEnhancementsSuite').then(m => ({ default: m.PmMediaVaultModal })));
const PmPrivacyAndLockModal = lazyWithRetry(() => import('./components/PmEnhancementsSuite').then(m => ({ default: m.PmPrivacyAndLockModal })));
const PmDeleteChoiceModal = lazyWithRetry(() => import('./components/PmEnhancementsSuite').then(m => ({ default: m.PmDeleteChoiceModal })));
const PerChatPmPinModal = lazyWithRetry(() => import('./components/PmEnhancementsSuite').then(m => ({ default: m.PerChatPmPinModal })));
const InstagramStoryViewer = lazyWithRetry(() => import('./components/InstagramStoryViewer').then(m => ({ default: m.InstagramStoryViewer })));
const SoundAlertsModal = lazyWithRetry(() => import('./components/AudioAlertsAndRevealModals').then(m => ({ default: m.SoundAlertsModal })));
const BroadcastAlertModal = lazyWithRetry(() => import('./components/AudioAlertsAndRevealModals').then(m => ({ default: m.BroadcastAlertModal })));
const RevealedNicksModal = lazyWithRetry(() => import('./components/AudioAlertsAndRevealModals').then(m => ({ default: m.RevealedNicksModal })));
const MicActionModal = lazyWithRetry(() => import('./components/AudioAlertsAndRevealModals').then(m => ({ default: m.MicActionModal })));
const MediaLightboxModal = lazyWithRetry(() => import('./components/AudioAlertsAndRevealModals').then(m => ({ default: m.MediaLightboxModal })));
const FilterAlertsModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.FilterAlertsModal })));
const InRoomSettingsModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.InRoomSettingsModal })));
const ProfileVisitorsModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.ProfileVisitorsModal })));
const StartLiveConfirmModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.StartLiveConfirmModal })));
const BannerPickerModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.BannerPickerModal })));
const GiftSelectionModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.GiftSelectionModal })));
const GiftReceivedModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.GiftReceivedModal })));
const StoryCreationModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.StoryCreationModal })));
const ConnectionDetailsModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.ConnectionDetailsModal })));
const ExitConfirmModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.ExitConfirmModal })));
const MiniProfileCardModal = lazyWithRetry(() => import('./components/RoomAndMemberModals').then(m => ({ default: m.MiniProfileCardModal })));
const WallDrawerPanel = lazyWithRetry(() => import('./components/WallDrawerPanel').then(m => ({ default: m.WallDrawerPanel })));
const MemberProfileDrawer = lazyWithRetry(() => import('./components/MemberProfileDrawer').then(m => ({ default: m.MemberProfileDrawer })));
import { useModerationAndRoles } from './hooks/useModerationAndRoles';
import { useAppearancePreferences } from './hooks/useAppearancePreferences';
import { useFloatingMediaPlayer } from './hooks/useFloatingMediaPlayer';
import { useTypingIndicators } from './hooks/useTypingIndicators';
import { useLiveBroadcastController } from './hooks/useLiveBroadcastController';
import { useVoiceMicController } from './hooks/useVoiceMicController';
import { useRoomAndMessageActions } from './hooks/useRoomAndMessageActions';
import { useCallAndSocialActions } from './hooks/useCallAndSocialActions';
import { LoginScreen } from './components/LoginScreen';
import { registerChatSocketEvents, type SocketEventLiveDeps } from './services/registerChatSocketEvents';
import type { PmThreadSharedProps } from './components/PrivateChatDrawerPanel';

const WaitingRoomView = lazyWithRetry(() => import('./components/WaitingRoomView').then(m => ({ default: m.WaitingRoomView })));
const FloatingMediaPlayer = lazyWithRetry(() => import('./components/FloatingMediaPlayer').then(m => ({ default: m.FloatingMediaPlayer })));
const LiveBroadcastPanels = lazyWithRetry(() => import('./components/LiveBroadcastPanels').then(m => ({ default: m.LiveBroadcastPanels })));
const ChatComposerPopovers = lazyWithRetry(() => import('./components/ChatComposerPopovers').then(m => ({ default: m.ChatComposerPopovers })));
const RoomsDrawerPanel = lazyWithRetry(() => import('./components/RoomsDrawerPanel').then(m => ({ default: m.RoomsDrawerPanel })));
const PrivateChatDrawerPanel = lazyWithRetry(() => import('./components/PrivateChatDrawerPanel').then(m => ({ default: m.PrivateChatDrawerPanel })));
const PmActiveThreadContent = lazyWithRetry(() => import('./components/PrivateChatDrawerPanel').then(m => ({ default: m.PmActiveThreadContent })));
const ChatRoomMessageRow = lazyWithRetry(() => import('./components/ChatRoomMessageRow').then(m => ({ default: m.ChatRoomMessageRow })));
const RoomChatComposer = lazyWithRetry(() => import('./components/RoomChatComposer').then(m => ({ default: m.RoomChatComposer })));
const ChatPowerToolsBar = lazyWithRetry(() => import('./components/ChatPowerToolsBar').then(m => ({ default: m.ChatPowerToolsBar })));
const VoiceRecorder = lazyWithRetry(() => import('./components/VoiceNoteModule').then(m => ({ default: m.VoiceRecorder })));

export { DEFAULT_ROLES_CONFIG };

export type {
  User,
  MemberEngagement,
  StoryComment,
  StoryItem,
  TypingUser,
  ProfileVisitorRecord,
  RoomLiveBroadcastState,
  ThemeFullStyle
};

const exchangeCookieGrant = (grant?: string): Promise<boolean> => {
  if (!grant) return Promise.resolve(false);
  const reqPromise = (async () => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/session`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ grant })
      });
      if (res.ok) {
        markAuthCookieSynced(true);
        if (isNotificationSupported() && Notification.permission === 'granted') {
          subscribeToWebPush().catch(() => {});
        }
      }
      return res.ok;
    } catch {
      return false;
    }
  })();
  return trackAuthCookieExchange(reqPromise);
};

interface RegisteredLookupEntry {
  username: string;
  displayName?: string;
  role: string;
  flag: string;
  flagNumber?: number;
  statusQuote: string;
  statusColor?: string;
  nameColor?: string;
  nameGradient?: string;
  avatarUrl?: string;
  avatarFrame?: string;
  memberBg?: string;
  memberBgAspect?: number;
  profileBg?: string;
  nameBannerUrl?: string;
  giftBadges?: string[];
  royalEntryEnabled?: boolean;
  likes?: number;
  points?: number;
  honorBadge?: string;
  isOnline: boolean;
  currentRoom?: string;
  lastSeen?: number;
  presenceState?: 'online' | 'away' | 'offline';
}

function buildUserLookupIndex(
  allRegisteredMembers: RegisteredLookupEntry[],
  allConnectedUsers: User[],
  rosterUsers: User[],
  selfUsername: string | undefined,
  selfNameBannerUrl: string | undefined,
  selfAvatarUrl: string | undefined,
  selfDisplayName: string | undefined,
  selfGiftBadges: string[] | undefined,
  selfFlagNumber: number | undefined,
  selfNameColor: string | undefined,
  selfTextColor: string | undefined,
  selfNameGradient: string | undefined
) {
  const bannerMap = new Map<string, string>();
  const avatarMap = new Map<string, string>();
  const displayNameMap = new Map<string, string>();
  const giftBadgesMap = new Map<string, string[]>();
  const flagNumberMap = new Map<string, number>();
  const styleMap = new Map<string, { nameColor?: string; textColor?: string; nameGradient?: string }>();
  const regMemberMap = new Map<string, RegisteredLookupEntry>();
  const rosterByLowerMap = new Map<string, User>();
  const connectedByLowerMap = new Map<string, User>();

  for (let i = 0; i < allRegisteredMembers.length; i++) {
    const m = allRegisteredMembers[i];
    if (!m.username) continue;
    const key = m.username.trim().toLowerCase();
    regMemberMap.set(key, m);
    if (m.nameBannerUrl) bannerMap.set(key, m.nameBannerUrl);
    if (m.avatarUrl) avatarMap.set(key, m.avatarUrl);
    displayNameMap.set(key, m.displayName || m.username);
    if (m.giftBadges && m.giftBadges.length > 0) giftBadgesMap.set(key, m.giftBadges);
    if (typeof m.flagNumber === 'number' && m.flagNumber > 0) flagNumberMap.set(key, m.flagNumber);
    if (m.nameColor || m.nameGradient) {
      styleMap.set(key, { nameColor: m.nameColor, nameGradient: m.nameGradient });
    }
  }

  for (let i = 0; i < allConnectedUsers.length; i++) {
    const u = allConnectedUsers[i];
    if (!u.username) continue;
    const key = u.username.trim().toLowerCase();
    connectedByLowerMap.set(key, u);
    if (u.nameBannerUrl) bannerMap.set(key, u.nameBannerUrl);
    if (u.avatarUrl) avatarMap.set(key, u.avatarUrl);
    displayNameMap.set(key, u.displayName || u.username);
    if (u.giftBadges && u.giftBadges.length > 0) giftBadgesMap.set(key, u.giftBadges);
    if (typeof u.flagNumber === 'number' && u.flagNumber > 0) flagNumberMap.set(key, u.flagNumber);
    styleMap.set(key, {
      nameColor: u.nameColor,
      textColor: u.textColor,
      nameGradient: u.nameGradient
    });
  }

  for (let i = 0; i < rosterUsers.length; i++) {
    const u = rosterUsers[i];
    if (!u.username) continue;
    const key = u.username.trim().toLowerCase();
    rosterByLowerMap.set(key, u);
    if (u.nameBannerUrl) bannerMap.set(key, u.nameBannerUrl);
    if (u.avatarUrl) avatarMap.set(key, u.avatarUrl);
    displayNameMap.set(key, u.displayName || u.username);
    if (u.giftBadges && u.giftBadges.length > 0) giftBadgesMap.set(key, u.giftBadges);
    if (typeof u.flagNumber === 'number' && u.flagNumber > 0) flagNumberMap.set(key, u.flagNumber);
    styleMap.set(key, {
      nameColor: u.nameColor,
      textColor: u.textColor,
      nameGradient: u.nameGradient
    });
  }

  if (selfUsername) {
    const key = selfUsername.trim().toLowerCase();
    if (selfNameBannerUrl) bannerMap.set(key, selfNameBannerUrl);
    if (selfAvatarUrl) avatarMap.set(key, selfAvatarUrl);
    displayNameMap.set(key, selfDisplayName || selfUsername);
    if (selfGiftBadges && selfGiftBadges.length > 0) giftBadgesMap.set(key, selfGiftBadges);
    if (typeof selfFlagNumber === 'number' && selfFlagNumber > 0) flagNumberMap.set(key, selfFlagNumber);
    styleMap.set(key, {
      nameColor: selfNameColor,
      textColor: selfTextColor,
      nameGradient: selfNameGradient
    });
  }

  return {
    bannerMap,
    avatarMap,
    displayNameMap,
    giftBadgesMap,
    flagNumberMap,
    styleMap,
    regMemberMap,
    rosterByLowerMap,
    connectedByLowerMap
  };
}

// Formatted Arabic Text, Relative Time & SelfDestructCountdown are shared via ./utils/messageFormatting
const clearLocalSessionState = (clearMessages = false) => {
  markAuthCookieSynced(false);
  clearSessionUserPrefs();
  try {
    localStorage.removeItem('falcon_saved_profile');
    removeMigratedStorage('session', APP_SESSION_KEYS.SESSION_TOKEN);
    removeMigratedStorage('session', APP_SESSION_KEYS.SESSION_USERNAME);
    removeMigratedStorage('session', APP_SESSION_KEYS.CURRENT_USER);
    if (clearMessages) {
      removeMigratedStorage('session', APP_SESSION_KEYS.ROOM_MESSAGES);
      removeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES);
      removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
      removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
      localStorage.removeItem('ch_pm_pinned');
      localStorage.removeItem('ch_pm_muted');
      localStorage.removeItem('ch_pm_archived');
      localStorage.removeItem('ch_battery_saver');
      localStorage.removeItem('ch_hide_typing_read');
    }
  } catch {}
  clearServiceWorkerSession();
};

interface ModalErrorBoundaryProps {
  children: React.ReactNode;
}

interface ModalErrorBoundaryState {
  hasError: boolean;
}

class ModalErrorBoundary extends React.Component<ModalErrorBoundaryProps, ModalErrorBoundaryState> {
  constructor(props: ModalErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ModalErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[ModalErrorBoundary] Error loading modal chunk:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs text-right" dir="rtl">
          <div className="bg-slate-900 border border-amber-500/50 rounded-2xl p-5 max-w-sm w-full text-center space-y-3 shadow-2xl">
            <p className="text-xs font-bold text-amber-200">تعذر تحميل النافذة المطلوبة بسبب ضعف اتصال الشبكة</p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false })}
                className="px-4 py-2 bg-gradient-to-r from-amber-500 to-yellow-500 text-slate-950 font-black rounded-xl text-xs cursor-pointer shadow-md active:scale-95 transition-all"
              >
                إعادة المحاولة 🔄
              </button>
              <button
                type="button"
                onClick={() => this.setState({ hasError: false })}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs cursor-pointer border border-slate-700 active:scale-95 transition-all"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  // Socket & Connection
  const [socket, setSocket] = useState<Socket | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionState, setConnectionState] = useState<'connected' | 'reconnecting' | 'disconnected'>('connected');
  const reconnectBannerDelaySecondsRef = useRef<number>(10);
  const reconnectBannerTimerRef = useRef<number | null>(null);
  const hasConnectedOnceRef = useRef<boolean>(false);
  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const isForcedLoggedOutRef = useRef<boolean>(false);
  const [forcedLogoutInfo, setForcedLogoutInfo] = useState<{ show: boolean; message: string; timestamp: number } | null>(null);
  const [showConnectionDetailsModal, setShowConnectionDetailsModal] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const currentUserRef = useRef<User | null>(null);
  const roomEntryTimestampRef = useRef<number>(Date.now());
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStatusText, setUploadStatusText] = useState<string>('');
  const mainUploadAbortRef = useRef<AbortController | null>(null);
  const wallUploadAbortRef = useRef<AbortController | null>(null);
  const storyUploadAbortRef = useRef<AbortController | null>(null);
  const initialCompactPrefs = useMemo(() => loadUserPrefs(), []);
  const [isWeakNetwork, setIsWeakNetwork] = useState<boolean>(() => getEffectiveQualityProfile().effectiveMode === 'weak');
  useEffect(() => {
    const syncProfile = () => {
      setIsWeakNetwork(getEffectiveQualityProfile().effectiveMode === 'weak');
    };
    syncProfile();
    return subscribeQualityProfile((profile) => {
      setIsWeakNetwork(profile.effectiveMode === 'weak');
    });
  }, []);
  const loginBannerReady = true;
  const [bannersReady, setBannersReady] = useState<boolean>(() => getEffectiveQualityProfile().effectiveMode !== 'weak');
  const [showRoomSkeleton, setShowRoomSkeleton] = useState<boolean>(false);
  const roomSkeletonTimerRef = useRef<number | null>(null);
  const triggerRoomSkeleton = useCallback(() => {
    if (roomSkeletonTimerRef.current) {
      window.clearTimeout(roomSkeletonTimerRef.current);
      roomSkeletonTimerRef.current = null;
    }
    setShowRoomSkeleton(true);
    roomSkeletonTimerRef.current = window.setTimeout(() => {
      setShowRoomSkeleton(false);
      roomSkeletonTimerRef.current = null;
    }, 1000);
  }, []);
  const dismissRoomSkeleton = useCallback(() => {
    if (roomSkeletonTimerRef.current) {
      window.clearTimeout(roomSkeletonTimerRef.current);
      roomSkeletonTimerRef.current = null;
    }
    setShowRoomSkeleton(false);
  }, []);

  // Login Screen State: Default to member login tab, with auto-fill from last username only
  const [activeTab, setActiveTab] = useState<'visitor' | 'member' | 'register'>('member');
  const [usernameInput, setUsernameInput] = useState<string>(() => initialCompactPrefs.username || '');
  const [passwordInput, setPasswordInput] = useState<string>('');
  const [detectedFlag, setDetectedFlag] = useState<string>('🇾🇪');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [adminClaimPassword, setAdminClaimPassword] = useState('');
  const [isClaimingAdmin, setIsClaimingAdmin] = useState(false);
  const [adminClaimError, setAdminClaimError] = useState<string | null>(null);

  // Ghost Login State (الدخول المخفي)
  const [isGhostLogin, setIsGhostLogin] = useState(false);
  const [canUseGhostLogin, setCanUseGhostLogin] = useState(false);
  const usernameInputRef = useRef(usernameInput);
  useEffect(() => {
    usernameInputRef.current = usernameInput;
  }, [usernameInput]);

  // Pre-warm hardware fingerprint & core room UI chunks during browser idle time while on LoginScreen
  useEffect(() => {
    warmDeviceFingerprintIdle();
    const safePreload = (loader: () => Promise<unknown>) => {
      loader().catch(() => {
        window.setTimeout(() => {
          loader().catch(() => {});
        }, 1800);
      });
    };
    const preloadCoreRoomChunks = () => {
      safePreload(() => import('./components/RoomChatComposer'));
      safePreload(() => import('./components/ChatRoomMessageRow'));
      safePreload(() => import('./components/ChatPowerToolsBar'));
      safePreload(() => import('./components/VoiceNoteModule'));
    };
    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof winWithIdle.requestIdleCallback === 'function') {
      const idleId = winWithIdle.requestIdleCallback(preloadCoreRoomChunks, { timeout: 2200 });
      return () => {
        winWithIdle.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(preloadCoreRoomChunks, 900);
    return () => window.clearTimeout(timer);
  }, []);

  // Check ghost login permission whenever username or socket connectivity changes (debounced)
  useEffect(() => {
    const clean = usernameInput.trim();
    if (!clean || activeTab === 'visitor') {
      setCanUseGhostLogin(false);
      setIsGhostLogin(false);
      return;
    }

    if (!socket || !isConnected || !socket.connected) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled || !socket.connected) return;
      socket.emit('checkGhostPermission', { username: clean }, (res: { allowed: boolean }) => {
        if (!cancelled && res && typeof res.allowed === 'boolean') {
          setCanUseGhostLogin(res.allowed);
          if (!res.allowed) setIsGhostLogin(false);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [usernameInput, activeTab, socket, isConnected]);

  useEffect(() => {
    if (!socket) return;
    const handleGhostResult = ({ username, allowed }: { username: string; allowed: boolean }) => {
      if (usernameInputRef.current.trim().toLowerCase() === (username || '').toLowerCase()) {
        setCanUseGhostLogin(Boolean(allowed));
        if (!allowed) setIsGhostLogin(false);
      }
    };
    socket.on('ghostPermissionResult', handleGhostResult);
    return () => {
      socket.off('ghostPermissionResult', handleGhostResult);
    };
  }, [socket]);

  // Last 10 Logins & Active list tab on login screen
  const [recentLogins, setRecentLogins] = useState<RecentLoginEntry[]>(
    () => readDeltaCache().data.recentLogins || []
  );
  const [loginListTab, setLoginListTab] = useState<'online' | 'members' | 'recent'>('online');

  // Message Ceilings & Auto-Pruning Retention Limits (الغرف، الحائط، والخاص)
  const [messageRetentionLimits, setMessageRetentionLimits] = useState<MessageRetentionLimits>(() => {
    const cached = readDeltaCache().data.messageRetentionLimits;
    return {
      roomMaxMessages: cached?.roomMaxMessages || 200,
      wallMaxPosts: cached?.wallMaxPosts || 100,
      privateMaxMessages: cached?.privateMaxMessages || 100,
      ephemeralRoomsMode: cached?.ephemeralRoomsMode !== false,
      ephemeralPrivateMode: cached?.ephemeralPrivateMode !== false
    };
  });
  const messageRetentionLimitsRef = useRef<MessageRetentionLimits>(messageRetentionLimits);
  useEffect(() => {
    messageRetentionLimitsRef.current = messageRetentionLimits;
  }, [messageRetentionLimits]);

  const pruneMessagesByRoomLimit = useCallback((msgs: Message[], roomMax: number): Message[] => {
    const limit = Math.max(1, Number(roomMax) || 200);
    if (!Array.isArray(msgs) || msgs.length === 0) return msgs;
    const countByRoom: Record<string, number> = {};
    const keep = new Array<boolean>(msgs.length).fill(true);
    let removed = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m) {
        keep[i] = false;
        removed++;
        continue;
      }
      const r = (m.room || 'الغرفة العامة').trim().toLowerCase();
      countByRoom[r] = (countByRoom[r] || 0) + 1;
      if (countByRoom[r] > limit) {
        keep[i] = false;
        removed++;
      }
    }
    return removed > 0 ? msgs.filter((_, idx) => keep[idx]) : msgs;
  }, []);

  // Periodic 60s ticker while tab is visible (keeps timestamps live in both LoginScreen and active chat)
  const [, setRelativeTimeTicker] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setRelativeTimeTicker((t) => (t + 1) % 1000000);
    }, 60000);
    return () => clearInterval(timer);
  }, []);

  // Render LoginScreen immediately using cached/default theme while /api/initial-appearance & initialRoster sync seamlessly
  const [, setAppearanceReady] = useState<boolean>(true);
  const [falconChatBanner, setFalconChatBanner] = useState<string>(
    () =>
      readDeltaCache().data.globalAppearance?.bannerUrl ||
      readDeltaCache().data.emblemsConfig?.falconChatBanner ||
      DEFAULT_FALCON_CHAT_BANNER
  );
  const [falconAvatarIcon, setFalconAvatarIcon] = useState<string>(
    () =>
      readDeltaCache().data.globalAppearance?.logoUrl ||
      readDeltaCache().data.emblemsConfig?.falconAvatarIcon ||
      DEFAULT_FALCON_AVATAR_ICON
  );

  useEffect(() => {
    document.body.classList.remove('app-booting');
  }, []);

  // Clean Room Mode: Messages start clean and empty on room entry/switch (No past messages backfill)
  const [messages, setMessages] = useState<Message[]>([]);
  const messagesRef = useRef<Message[]>(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const roomComposerRef = useRef<RoomChatComposerHandle | null>(null);

  // Mobile Back Button & Manual Logout Confirmation Modal
  const [showExitConfirmModal, setShowExitConfirmModal] = useState<boolean>(false);
  const [exitConfirmSource, setExitConfirmSource] = useState<'back' | 'manual'>('back');
  const showExitConfirmModalRef = useRef<boolean>(showExitConfirmModal);
  useEffect(() => {
    showExitConfirmModalRef.current = showExitConfirmModal;
  }, [showExitConfirmModal]);

  const [micSlots, setMicSlots] = useState<MicSlot[]>([
    { slotNumber: 1, user: null },
    { slotNumber: 2, user: null },
    { slotNumber: 3, user: null },
    { slotNumber: 4, user: null },
    { slotNumber: 5, user: null }
  ]);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [voiceAutoplayBlocked, setVoiceAutoplayBlocked] = useState(false);
  const isSpeakerMutedRef = useRef<boolean>(false);
  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showPmEmojiPicker, setShowPmEmojiPicker] = useState(false);
  const [showWallEmojiPicker, setShowWallEmojiPicker] = useState(false);
  const [showWallCommentEmojiPicker, setShowWallCommentEmojiPicker] = useState(false);
  const [showMediaPicker, setShowMediaPicker] = useState(false);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [, setNotificationCount] = useState(0);

  // Emblems & Custom Emojis State (إدارة الرموز، السوابر، الهدايا، الستيكرات والفيسات)
  const [emblemsConfig, setEmblemsConfig] = useState<EmblemsConfig>(
    () => readDeltaCache().data.emblemsConfig || DEFAULT_EMBLEMS_CONFIG
  );
  const [membershipDesignCatalog, setMembershipDesignCatalog] = useState<MembershipDesignCatalog>(
    () => readDeltaCache().data.membershipDesignCatalog || DEFAULT_MEMBERSHIP_DESIGN_CATALOG
  );
  useEffect(() => {
    setSharedEmblemsConfig(emblemsConfig);
  }, [emblemsConfig]);
  useEffect(() => {
    if (membershipDesignCatalog?.customBgs?.length) {
      for (const bg of membershipDesignCatalog.customBgs) {
        if (bg.imageUrl && typeof bg.aspectRatio === 'number') {
          seedBgAspect(bg.imageUrl, bg.aspectRatio);
        }
      }
    }
  }, [membershipDesignCatalog]);
  const [showBannerPickerModal, setShowBannerPickerModal] = useState<boolean>(false);
  const [bannerPickerTargetUser, setBannerPickerTargetUser] = useState<User | null>(null);
  const [customBannerUrlInput, setCustomBannerUrlInput] = useState<string>('');
  const [emojiPickerTab, setEmojiPickerTab] = useState<'custom' | 'stickers' | 'vintage'>('custom');

  // Member Gifting System State (نظام إهداء الهدايا الفاخرة وتثبيتها كمرافقة للاسم بجانب الصورة)
  const [giftModalTarget, setGiftModalTarget] = useState<User | null>(null);
  const [selectedGiftId, setSelectedGiftId] = useState<string>('');
  const [giftDedicationMessage, setGiftDedicationMessage] = useState<string>('مع أطيب التحيات وخالص التقدير 🌹');
  const [giftReceivedAlert, setGiftReceivedAlert] = useState<{
    fromUsername: string;
    fromAvatar?: string;
    giftTitle: string;
    giftUrl: string;
    giftMessage?: string;
  } | null>(null);

  // SIDE MODALS / PANELS (Matches screenshots: they take ~78% width, leaving background chat visible!)
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'users' | 'rooms' | 'pm' | 'wall' | 'settings' | 'profile'>('none');
  const activeDrawerRef = useRef(activeDrawer);
  useEffect(() => {
    activeDrawerRef.current = activeDrawer;
  }, [activeDrawer]);

  const buildStandaloneAdminUrl = (
    tab: 'moderation' | 'roomControls' | 'security' | 'bans' | 'broadcast' | 'stats' | 'memos' | 'words' | 'shortcuts' | 'logs' | 'matrix' | 'welcome' | 'emblems' | 'colors' | 'bots' | 'quality' = 'moderation',
    themeId?: string
  ) => {
    const params = new URLSearchParams();
    params.set('tab', tab);
    params.set('from', 'chat');
    if (themeId) params.set('theme', themeId);
    return `/admin?${params.toString()}`;
  };

  const openStandaloneAdminPanel = (
    tab: 'moderation' | 'roomControls' | 'security' | 'bans' | 'broadcast' | 'stats' | 'memos' | 'words' | 'shortcuts' | 'logs' | 'matrix' | 'welcome' | 'emblems' | 'colors' | 'bots' | 'quality' = 'moderation',
    themeId?: string
  ) => {
    try {
      sessionStorage.setItem('hassan_admin_initial_tab', tab);
      if (themeId) {
        sessionStorage.setItem('hassan_admin_initial_theme', themeId);
      } else {
        sessionStorage.removeItem('hassan_admin_initial_theme');
      }
    } catch {}
    const adminUrl = buildStandaloneAdminUrl(tab, themeId);
    const link = document.createElement('a');
    link.href = adminUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenColorStudioWithTheme = (themeId: string) => {
    setShowThemesModal(false);
    openStandaloneAdminPanel('colors', themeId);
  };
  const [searchUserQuery, setSearchUserQuery] = useState('');
  const [rosterUsers, setRosterUsers] = useState<User[]>([]);
  const [allConnectedUsers, setAllConnectedUsers] = useState<User[]>([]);
  const rosterUsersRef = useRef<User[]>([]);
  const allConnectedUsersRef = useRef<User[]>([]);
  useEffect(() => {
    rosterUsersRef.current = rosterUsers;
  }, [rosterUsers]);
  useEffect(() => {
    allConnectedUsersRef.current = allConnectedUsers;
  }, [allConnectedUsers]);
  const [allRegisteredMembers, setAllRegisteredMembers] = useState<Array<{
    username: string;
    displayName?: string;
    role: string;
    flag: string;
    flagNumber?: number;
    statusQuote: string;
    statusColor?: string;
    nameColor?: string;
    nameGradient?: string;
    avatarUrl?: string;
    avatarFrame?: string;
    memberBg?: string;
    memberBgAspect?: number;
    profileBg?: string;
    nameBannerUrl?: string;
    giftBadges?: string[];
    royalEntryEnabled?: boolean;
    likes?: number;
    points?: number;
    honorBadge?: string;
    isOnline: boolean;
    currentRoom?: string;
    lastSeen?: number;
    presenceState?: 'online' | 'away' | 'offline';
  }>>([]);
  const [registeredMembersCount, setRegisteredMembersCount] = useState<number>(0);
  const [isLoadingRegisteredMembers, setIsLoadingRegisteredMembers] = useState<boolean>(false);
  const regMembersVersionRef = useRef<string | undefined>(undefined);
  const [rolesConfig, setRolesConfig] = useState<RoleDefinition[]>(
    () => readDeltaCache().data.rolesConfig || DEFAULT_ROLES_CONFIG
  );

  // Toast / System Alerts
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);
  const recentToastRef = useRef<{ message: string; ts: number }>({ message: '', ts: 0 });
  const showToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    recentToastRef.current = { message, ts: Date.now() };
    if (toastTimeoutRef.current !== null) {
      window.clearTimeout(toastTimeoutRef.current);
    }
    setToast({ message, type });
    toastTimeoutRef.current = window.setTimeout(() => {
      toastTimeoutRef.current = null;
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);
  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current !== null) {
        window.clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  const {
    setRolePermissions,
    hasUserPermission,
    getRoleLevel,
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
  } = useModerationAndRoles({ rolesConfig, currentUser });

  const isAdminViewer = useMemo(
    () => Boolean(currentUser && (currentUser.role === 'hassan' || userCanDeleteMessage)),
    [currentUser, userCanDeleteMessage]
  );
  const canEditAnyMessage = useMemo(
    () =>
      Boolean(
        currentUser &&
          ((currentUser.role || '').trim().toLowerCase() === 'hassan' ||
            getRoleLevel(currentUser.role) >= getRoleLevel('admin'))
      ),
    [currentUser, getRoleLevel]
  );

  const {
    chatFontSize,
    setChatFontSize,
    eyeComfort,
    setEyeComfort,
    isNightMode,
    isHighContrastMode,
    activeTheme,
    setActiveTheme,
    activeWallpaper,
    setActiveWallpaper,
    fontFamily,
    setFontFamily,
    chatFontWeight,
    setChatFontWeight,
    memberBannerScale,
    setMemberBannerScale,
    memberAvatarScale,
    setMemberAvatarScale,
    uiScalePercent,
    setUiScalePercent,
    bubbleStyle,
    setBubbleStyle,
    customThemes,
    setCustomThemes,
    settingNameColor,
    setSettingNameColor,
    settingTextColor,
    setSettingTextColor,
    settingStatusColor,
    setSettingStatusColor,
    nameGradient,
    setNameGradient,
    curTheme,
    isLightTheme,
    toggleNightMode,
    toggleHighContrastMode,
    handleUpdateTheme,
    handleUpdateFontFamily,
    handleUpdateFontSize,
    handleUpdateFontWeight,
    handleUpdateUiScalePercent,
    handleUpdateWallpaper,
    handleUpdateBubbleStyle,
    handleUpdateNameColor,
    handleUpdateTextColor,
    handleUpdateStatusColor,
    handleUpdateNameGradient,
    handleApplyGlobalAppearance,
    handleApplyThemeBundle,
    cancelPendingStyleTimers
  } = useAppearancePreferences({
    initialCompactPrefs,
    currentUser,
    setCurrentUser,
    socket,
    showToast,
    getRoleLevel,
    canBroadcastGlobalAppearance
  });

  // Fast pre-fetch of approved banner, logo, wallpaper and theme only if not cached yet (Zero Flash on First Load)
  useEffect(() => {
    if (readDeltaCache().versions.appearance) return;
    let active = true;
    fetch(`${getApiBaseUrl()}/api/initial-appearance`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || !data.success) return;
        if (data.bannerUrl) {
          setFalconChatBanner(data.bannerUrl);
        }
        if (data.logoUrl) {
          setFalconAvatarIcon(data.logoUrl);
        }
        if (data.theme) {
          setActiveTheme(data.theme);
          saveUserPrefs({ theme: data.theme });
        }
        if (data.wallpaper) {
          setActiveWallpaper(data.wallpaper);
          saveUserPrefs({ wallpaper: data.wallpaper });
        }
        if (data.fontFamily) {
          setFontFamily(data.fontFamily);
          saveUserPrefs({ fontFamily: data.fontFamily });
        }
        if (data.fontWeight) {
          setChatFontWeight(data.fontWeight);
          saveUserPrefs({ chatFontWeight: data.fontWeight });
        }
        if (data.bubbleStyle) {
          setBubbleStyle(data.bubbleStyle);
          saveUserPrefs({ bubbleStyle: data.bubbleStyle });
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
        if (data.chatQualitySettings) {
          const normalizedQuality = setServerChatQualitySettings(data.chatQualitySettings);
          setChatQualitySettings(normalizedQuality);
        }
        saveDeltaCachePatch({
          data: {
            globalAppearance: {
              ...(data.theme ? { theme: data.theme } : {}),
              ...(data.fontFamily ? { fontFamily: data.fontFamily } : {}),
              ...(data.fontWeight ? { fontWeight: data.fontWeight } : {}),
              ...(data.wallpaper ? { wallpaper: data.wallpaper } : {}),
              ...(data.bubbleStyle ? { bubbleStyle: data.bubbleStyle } : {}),
              ...(data.bannerUrl ? { bannerUrl: data.bannerUrl } : {}),
              ...(data.logoUrl ? { logoUrl: data.logoUrl } : {}),
              ...(typeof data.memberBannerScale === 'number' ? { memberBannerScale: data.memberBannerScale } : {}),
              ...(typeof data.memberAvatarScale === 'number' ? { memberAvatarScale: data.memberAvatarScale } : {})
            },
            ...(data.chatQualitySettings ? { chatQualitySettings: data.chatQualitySettings } : {})
          }
        });
        setAppearanceReady(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [setActiveTheme, setActiveWallpaper, setBubbleStyle, setChatFontWeight, setFontFamily, setMemberAvatarScale, setMemberBannerScale]);

  const [onlineCount, setOnlineCount] = useState(1);
  const [roomsList, setRoomsList] = useState<ChatRoom[]>(
    () => readDeltaCache().data.rooms || []
  );
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const [showMembershipDesignModal, setShowMembershipDesignModal] = useState(false);
  const [editingDrawerRoom, setEditingDrawerRoom] = useState<ChatRoom | null>(null);

  // Revealed Nicks State (كشف النكات والآي بي واسم الجهاز وبصمة الهاتف وتعداد العضويات)
  const [revealedNicksData, setRevealedNicksData] = useState<RevealedNicksInfo | null>(null);
  const [showRevealedNicksModal, setShowRevealedNicksModal] = useState(false);

  // Client Incognito / Private Browsing mode detection probe
  const [isIncognitoClient, setIsIncognitoClient] = useState<boolean>(false);
  const isIncognitoClientRef = useRef<boolean>(false);
  useEffect(() => {
    isIncognitoClientRef.current = isIncognitoClient;
  }, [isIncognitoClient]);
  useEffect(() => {
    detectIncognitoMode().then((isIncog) => {
      if (isIncog) setIsIncognitoClient(true);
    });
  }, []);

  // Unread Wall Posts Counter State (عداد رسائل ومنشورات الحائط الجديدة)
  const [unreadWallCount, setUnreadWallCount] = useState<number>(0);
  const lastSeenWallTimeRef = useRef<number>(
    typeof window !== 'undefined'
      ? Number(readMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL)) || Date.now()
      : Date.now()
  );

  // Automatically mark wall posts as seen and clear badge whenever wall is opened
  useEffect(() => {
    cleanupLegacyStorageKeysOnce();
  }, []);

  useEffect(() => {
    if (activeDrawer === 'wall') {
      const now = Date.now();
      lastSeenWallTimeRef.current = now;
      writeMigratedStorage('local', APP_LOCAL_KEYS.LAST_SEEN_WALL, String(now));
      setUnreadWallCount(0);
    }
  }, [activeDrawer]);

  // Announcement Bar Display Timing (يظهر لعدة ثوانٍ عند الدخول ثم يختفي تلقائياً)
  const [showAnnouncementBar, setShowAnnouncementBar] = useState<boolean>(true);
  const announcementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const archivedStoriesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (announcementTimerRef.current) {
        clearTimeout(announcementTimerRef.current);
        announcementTimerRef.current = null;
      }
      if (archivedStoriesTimerRef.current) {
        clearTimeout(archivedStoriesTimerRef.current);
        archivedStoriesTimerRef.current = null;
      }
    };
  }, []);
  const triggerAnnouncementDisplay = (durationMs = 8000) => {
    setShowAnnouncementBar(true);
    if (announcementTimerRef.current) clearTimeout(announcementTimerRef.current);
    announcementTimerRef.current = setTimeout(() => {
      setShowAnnouncementBar(false);
    }, durationMs);
  };

  // General Welcome Settings State (إدارة الرسائل الترحيبية العامة للشات من لوحة التحكم)
  const [, setGeneralWelcome] = useState<{
    enabled: boolean;
    message: string;
    title: string;
  }>(
    () =>
      readDeltaCache().data.generalWelcome || {
        enabled: true,
        message: 'أهلاً وسهلاً بكم في شات حسان برو! نتمنى لكم أسعد الأوقات وأجمل المحادثات في غرفنا الصوتية والكتابية 🦅✨',
        title: 'إدارة حسان برو 🦅'
      }
  );

  // Centered Media Lightbox Viewer (عرض وتكبير وتحميل الفيديوهات والصور المتحركة والصور)
  const [activeMediaViewer, setActiveMediaViewer] = useState<{
    url: string;
    type: 'image' | 'video';
    title?: string;
    initialTime?: number;
    postId?: string;
  } | null>(null);
  const [isFullscreenMedia, setIsFullscreenMedia] = useState(false);
  const [lightboxMediaError, setLightboxMediaError] = useState(false);
  useEffect(() => {
    setLightboxMediaError(false);
  }, [activeMediaViewer?.url]);

  const [isWallRecordingVoice, setIsWallRecordingVoice] = useState<boolean>(false);
  const [brokenWallMediaIds, setBrokenWallMediaIds] = useState<Record<string, boolean>>({});

  const [warningReplyInput, setWarningReplyInput] = useState('');
  const [expandedCommentsPostId, setExpandedCommentsPostId] = useState<string | null>(null);
  const [wallCommentInput, setWallCommentInput] = useState('');

  // Filter Alerts State (سجل تنبيهات الفلتر مع اسم العضو والرسالة الكاملة)
  const [filterAlertsList, setFilterAlertsList] = useState<FilterAlertItem[]>([]);
  const [filterAlertsCount, setFilterAlertsCount] = useState<number>(0);

  // Mic Slot Action Modal State (خيارات المايك: سحب المايك أو كتم المايك)
  const [micActionSlot, setMicActionSlot] = useState<{ slotNumber: number; slotUser: User | null } | null>(null);

  // Connection Stability & Background Queuing (طابور الرسائل المعلقة أثناء الانقطاع اللحظي أو بالخلفية للغرف والخاص والحائط)
  const pendingMessagesQueueRef = useRef<OutboxPendingItem[]>([]);

  // Message Single Action Menu State (قائمة الإجراءات المنسدلة للرسائل ⋮)
  const [activeMsgMenuId, setActiveMsgMenuId] = useState<string | null>(null);

  // 24-Hour Stories / Khwater States (نظام الخواطر والحالات 24 ساعة)
  const [storiesList, setStoriesList] = useState<StoryItem[]>(
    () => readDeltaCache().data.stories || []
  );
  const [activeStoryViewer, setActiveStoryViewer] = useState<StoryItem | null>(null);
  const activeStoryViewerRef = useRef<StoryItem | null>(activeStoryViewer);
  useEffect(() => {
    activeStoryViewerRef.current = activeStoryViewer;
  }, [activeStoryViewer]);
  const [isCreatingStory, setIsCreatingStory] = useState(false);
  const [storyMediaUrl, setStoryMediaUrl] = useState('');
  const [storyMediaType, setStoryMediaType] = useState<'image' | 'video'>('image');
  const [storyCaption, setStoryCaption] = useState('');
  const [isStoryUploading, setIsStoryUploading] = useState(false);
  const [storyUploadProgress, setStoryUploadProgress] = useState(0);
  const [, setShowStoryComments] = useState(false);

  // Wall State
  const [wallPosts, setWallPosts] = useState<WallPost[]>(
    () => readDeltaCache().data.wallPosts || []
  );
  const wallPostsRef = useRef<WallPost[]>(wallPosts);
  const clientWallVersionRef = useRef<string | undefined>(readDeltaCache().versions.wall);
  useEffect(() => {
    wallPostsRef.current = wallPosts;
  }, [wallPosts]);
  const [wallTab, setWallTab] = useState<'posts' | 'quick'>('posts');
  const [wallTextInput, setWallTextInput] = useState('');
  const wallInputRef = useRef<HTMLTextAreaElement | null>(null);
  const wallCommentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [isWallUploading, setIsWallUploading] = useState(false);
  const [wallUploadProgress, setWallUploadProgress] = useState<number | null>(null);

  // YouTube in Wall State (البحث والمشاركة والتشغيل المباشر لفيديوهات يوتيوب بالحائط)
  const [showYouTubeSearchModal, setShowYouTubeSearchModal] = useState(false);
  const [ytSearchQuery, setYtSearchQuery] = useState('');
  const [ytSearchResults, setYtSearchResults] = useState<YouTubeVideoInfo[]>([]);
  const [isYtSearching, setIsYtSearching] = useState(false);
  const [ytSearchError, setYtSearchError] = useState<string | null>(null);
  const [, setPlayingYouTubePostId] = useState<string | null>(null);

  // Private Messages State - On-demand per-partner history hydration (latest 35 on open + cursor pagination)
  const [privateMessages, setPrivateMessages] = useState<PrivateMessage[]>([]);
  const privateMessagesRef = useRef<PrivateMessage[]>(privateMessages);
  useEffect(() => {
    privateMessagesRef.current = privateMessages;
  }, [privateMessages]);
  const [selectedPmUser, setSelectedPmUser] = useState<User | null>(null);
  const selectedPmUserRef = useRef<User | null>(null);
  const [pmWindowMode, setPmWindowMode] = useState<'split' | 'full'>('split');
  const pmComposerRef = useRef<PmChatComposerHandle | null>(null);
  const [unreadPerUser, setUnreadPerUser] = useState<Record<string, number>>({});

  useEffect(() => {
    selectedPmUserRef.current = selectedPmUser;
    if (selectedPmUser?.username) {
      // Clear unread badge when opening this partner conversation
      setUnreadPerUser((prev) => {
        if (!prev[selectedPmUser.username]) return prev;
        const updated = { ...prev };
        const cleared = updated[selectedPmUser.username] || 0;
        delete updated[selectedPmUser.username];
        setNotificationCount((c) => Math.max(0, c - cleared));
        return updated;
      });
    }
  }, [selectedPmUser]);
  const [pmReplyingTo, setPmReplyingTo] = useState<{ id: string; username: string; text: string } | null>(null);
  const [isPmRecordingVoice, setIsPmRecordingVoice] = useState(false);
  const [pmSelfDestructSeconds, setPmSelfDestructSeconds] = useState<number>(0);
  const [showPmSelfDestructMenu, setShowPmSelfDestructMenu] = useState(false);
  const [, setShowPmEncryptionModal] = useState(false);
  const [appDialog, setAppDialog] = useState<{
    type: 'confirm' | 'prompt';
    title: string;
    message: string;
    placeholder?: string;
    defaultValue?: string;
    inputType?: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const [appDialogInput, setAppDialogInput] = useState('');
  const openAppConfirm = (title: string, message: string, onConfirm: () => void) => {
    setAppDialogInput('');
    setAppDialog({ type: 'confirm', title, message, onConfirm: () => onConfirm() });
  };
  const openAppPrompt = (
    title: string,
    message: string,
    defaultValue: string,
    onConfirm: (val: string) => void,
    placeholder?: string,
    inputType = 'text'
  ) => {
    setAppDialogInput(defaultValue);
    setAppDialog({ type: 'prompt', title, message, defaultValue, placeholder, inputType, onConfirm });
  };

  const hasSelfDestructPm = useMemo(
    () => privateMessages.some((pm) => Boolean(pm?.selfDestructAt)),
    [privateMessages]
  );

  // Automatic client expiration for self-destruct messages (only runs interval when needed)
  useEffect(() => {
    if (!hasSelfDestructPm) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setPrivateMessages((prev) => {
        if (!Array.isArray(prev)) return [];
        const hasExpired = prev.some((pm) => pm && pm.selfDestructAt && pm.selfDestructAt <= now);
        if (!hasExpired) return prev;
        return prev.filter((pm) => !(pm && pm.selfDestructAt && pm.selfDestructAt <= now));
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasSelfDestructPm]);

  const fetchedPmHistoryPartnersRef = useRef<Set<string>>(new Set());

  const clearUnreadForPartner = useCallback((partnerUsername?: string) => {
    const cleanLower = (partnerUsername || '').trim().toLowerCase();
    if (!cleanLower) return;
    setUnreadPerUser((prev) => {
      let removedCount = 0;
      let changed = false;
      const next: Record<string, number> = {};
      Object.entries(prev).forEach(([k, v]) => {
        if (k.trim().toLowerCase() === cleanLower) {
          removedCount += v || 0;
          changed = true;
        } else {
          next[k] = v;
        }
      });
      if (!changed) return prev;
      if (removedCount > 0) {
        setNotificationCount((c) => Math.max(0, c - removedCount));
      }
      if (Object.keys(next).length === 0) {
        removeMigratedStorage('session', APP_SESSION_KEYS.UNREAD_PM);
      } else {
        writeMigratedStorage('session', APP_SESSION_KEYS.UNREAD_PM, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  // Mark incoming private messages as read, fetch persistent PM history, and stop typing on switch/close
  const selectedPmUsername = selectedPmUser?.username || '';
  const selectedPmId = selectedPmUser?.id || '';
  useEffect(() => {
    if (activeDrawer !== 'pm' || !selectedPmUsername) {
      return;
    }
    const partnerRaw = selectedPmUsername;
    const partnerClean = partnerRaw.trim().toLowerCase();

    clearUnreadForPartner(partnerRaw);

    if (messageRetentionLimitsRef.current?.ephemeralPrivateMode === false) {
      if (socket?.connected && partnerRaw && !fetchedPmHistoryPartnersRef.current.has(partnerClean)) {
        fetchedPmHistoryPartnersRef.current.add(partnerClean);
        socket.emit('getPrivateChatHistory', { partnerUsername: partnerRaw });
      }
    } else {
      setHasMoreOlderPm(false);
    }

    if (socket && !hideTypingAndReadRef.current) {
      socket.emit('markPrivateMessagesRead', {
        partnerUsername: selectedPmUsername,
        partnerId: selectedPmId
      });
    }

    setPrivateMessages((prev) => {
      if (!Array.isArray(prev)) return [];
      let changed = false;
      const now = Date.now();
      const updated = prev.map((pm) => {
        if (pm && pm.fromUsername.trim().toLowerCase() === partnerClean && pm.status !== 'read') {
          changed = true;
          return { ...pm, status: 'read' as const, readAt: pm.readAt || now };
        }
        return pm;
      });
      return changed ? updated : prev;
    });
  }, [activeDrawer, selectedPmUsername, selectedPmId, socket, privateMessages.length, clearUnreadForPartner]);

  // Message Reply & Voice Recording States
  const [replyingTo, setReplyingTo] = useState<{ id: string; username: string; text: string; mediaUrl?: string } | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);

  // Message Editing States (تعديل الرسائل في الغرف، الحائط، والخاص)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [editingWallPostId, setEditingWallPostId] = useState<string | null>(null);
  const [editingWallPostText, setEditingWallPostText] = useState('');
  const [editingPmId, setEditingPmId] = useState<string | null>(null);
  const [editingPmText, setEditingPmText] = useState('');

  // Private 1-on-1 Call States (اتصال خاص صوت وفيديو)
  const [incomingCall, setIncomingCall] = useState<IncomingCallData | null>(null);
  const incomingCallRef = useRef<IncomingCallData | null>(null);
  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const activeCallRef = useRef<ActiveCallState | null>(null);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  const earlyCallSignalsRef = useRef<QueuedCallSignal[]>([]);
  const callOverlaySignalReadyRef = useRef<boolean>(false);
  const consumeEarlyCallSignals = useCallback((): QueuedCallSignal[] => {
    if (earlyCallSignalsRef.current.length === 0) return [];
    return earlyCallSignalsRef.current.splice(0, earlyCallSignalsRef.current.length);
  }, []);
  const handleCallOverlaySignalListenerChange = useCallback((attached: boolean) => {
    callOverlaySignalReadyRef.current = attached;
  }, []);
  const preloadPrivateCallOverlay = useCallback(() => {
    void import('./components/PrivateCallOverlay').catch(() => {});
  }, []);

  // Coordinate Private Call audio focus with MediaSessionManager & room speaker isolation
  const wasSpeakerDeafenedBeforeCallRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (activeCall || incomingCall) {
      mediaSessionManager.enterCallMode();
    } else if (
      !audioManagerRef.current?.isInVoice &&
      mediaSessionManager.getActiveMediaId() !== 'active-live-broadcast' &&
      mediaSessionManager.getActiveMediaId() !== 'active-room-mic'
    ) {
      mediaSessionManager.exitCallMode();
    }
  }, [activeCall, incomingCall]);

  const hasActiveCall = Boolean(activeCall);
  useEffect(() => {
    const mgr = audioManagerRef.current;
    if (hasActiveCall) {
      if (mgr && wasSpeakerDeafenedBeforeCallRef.current === null) {
        wasSpeakerDeafenedBeforeCallRef.current = mgr.isDeafened;
        if (!mgr.isDeafened) {
          mgr.setDeafenedState(true);
          setIsSpeakerMuted(true);
        }
      }
    } else if (wasSpeakerDeafenedBeforeCallRef.current !== null) {
      const prevDeaf = wasSpeakerDeafenedBeforeCallRef.current;
      wasSpeakerDeafenedBeforeCallRef.current = null;
      if (mgr && mgr.isDeafened !== prevDeaf) {
        mgr.setDeafenedState(prevDeaf);
        setIsSpeakerMuted(prevDeaf);
      }
    }
  }, [hasActiveCall]);

  // Dynamic Monitored Filter Words State
  const [, setMonitoredWordsList] = useState<string[]>([]);

  // Live Broadcast Video & Audio (بث لايف فيديو وصوت حقيقي للغرفة)
  const [isBroadcastingLive, setIsBroadcastingLive] = useState(false);
  const [isWatchingLive, setIsWatchingLive] = useState(false);
  const [activeRoomLiveBroadcast, setActiveRoomLiveBroadcast] = useState<RoomLiveBroadcastState | null>(null);
  const [liveViewerCount, setLiveViewerCount] = useState(0);
  const [liveMediaStream, setLiveMediaStream] = useState<MediaStream | null>(null);
  const [isLiveCameraOff, setIsLiveCameraOff] = useState(false);
  const [isLiveMicMuted, setIsLiveMicMuted] = useState(false);
  const [liveFacingMode, setLiveFacingMode] = useState<'user' | 'environment'>('user');
  const [isLiveScreenSharing, setIsLiveScreenSharing] = useState(false);
  const [liveRemoteVideoFrame, setLiveRemoteVideoFrame] = useState<string | null>(null);
  const [liveRemoteVideoStream, setLiveRemoteVideoStream] = useState<MediaStream | null>(null);
  const [liveFloatingReactions, setLiveFloatingReactions] = useState<Array<{ id: string; emoji: string; left: number }>>([]);
  const [isLiveMinimized, setIsLiveMinimized] = useState(false);
  const [showStartLiveConfirm, setShowStartLiveConfirm] = useState(false);
  const [isLiveViewerMuted, setIsLiveViewerMuted] = useState(false);
  const [liveAudioBlocked, setLiveAudioBlocked] = useState(false);

  // Profile Visitors System (زائري ملفي الشخصي)
  const [profileVisitorsList, setProfileVisitorsList] = useState<ProfileVisitorRecord[]>([]);
  const [showProfileVisitorsModal, setShowProfileVisitorsModal] = useState(false);

  const localLiveVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureLiveVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveMediaStreamRef = useRef<MediaStream | null>(null);
  const liveAudioManagerRef = useRef<LiveBroadcastAudioManager | null>(null);
  const isLiveScreenSharingRef = useRef<boolean>(false);
  useEffect(() => {
    isLiveScreenSharingRef.current = isLiveScreenSharing;
  }, [isLiveScreenSharing]);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveFrameIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startingLiveRef = useRef<boolean>(false);

  // Chat Shortcuts State (الاختصارات الذكية للشات)
  const [shortcuts, setShortcuts] = useState<ChatShortcut[]>(
    () => readDeltaCache().data.shortcuts || []
  );
  const [, setChatQualitySettings] = useState<ChatQualitySettings>(() => {
    const cached = readDeltaCache().data.chatQualitySettings;
    return cached ? setServerChatQualitySettings(cached) : { ...DEFAULT_CHAT_QUALITY_SETTINGS };
  });
  const [localWeakNetMode, setLocalWeakNetMode] = useState<boolean>(
    () => getUserLocalWeakNetOverride() === 'weak'
  );


  const [warningModalTarget, setWarningModalTarget] = useState<User | null>(null);
  const [customWarningText, setCustomWarningText] = useState('');

  // Customizable Sound Effects State (Event-specific tones)
  const [selectedMsgSound, setSelectedMsgSound] = useState<MessageSoundId>(sounds.getMessageSound());
  const [selectedJoinSound, setSelectedJoinSound] = useState<JoinSoundId>(sounds.getJoinSound());
  const [selectedPrivateSound, setSelectedPrivateSound] = useState<PrivateSoundId>(sounds.getPrivateSound());
  const [selectedMentionSound, setSelectedMentionSound] = useState<MentionSoundId>(sounds.getMentionSound());
  const [selectedAlertSound, setSelectedAlertSound] = useState<AlertSoundId>(sounds.getAlertSound());
  const [soundsMuted, setSoundsMuted] = useState<boolean>(sounds.isMuted());

  // Settings: Member options for disabling PMs and Muting/Disabling all notifications
  const [isPmDisabled, setIsPmDisabled] = useState<boolean>(() => Boolean(currentUser?.isPmDisabled));
  const [allNotificationsDisabled, setAllNotificationsDisabled] = useState<boolean>(
    () => Boolean(initialCompactPrefs.notificationsDisabled)
  );
  const allNotificationsDisabledRef = useRef(allNotificationsDisabled);
  useEffect(() => {
    allNotificationsDisabledRef.current = allNotificationsDisabled;
    if (allNotificationsDisabled) {
      sounds.setMuted(true);
      setSoundsMuted(true);
    }
  }, [allNotificationsDisabled]);

  useEffect(() => {
    if (currentUser?.isPmDisabled !== undefined) {
      setIsPmDisabled(Boolean(currentUser.isPmDisabled));
    }
  }, [currentUser?.isPmDisabled]);

  // Mobile Media Player Keep-Alive & Notification Bar Integration
  const [keepAlivePlayerEnabled, setKeepAlivePlayerEnabled] = useState<boolean>(
    () => initialCompactPrefs.keepalivePlayer !== false
  );
  const [isKeepAlivePlayingState, setIsKeepAlivePlayingState] = useState<boolean>(true);
  const pendingNotificationActionRef = useRef<{
    type: string;
    fromUsername?: string;
    room?: string;
    action?: string;
    view?: 'rooms' | 'pm' | 'wall';
    callId?: string;
    callType?: 'audio' | 'video';
  } | null>(
    consumePendingNotificationActionFromUrl()
  );
  const pendingCallActionRef = useRef<{
    type: 'answer' | 'reject';
    callId: string;
    toId?: string;
    toUsername: string;
  } | null>(null);

  const buildKeepAliveMediaInfo = useCallback((username?: string, room?: string) => {
    const cleanRoom = (room || 'الغرفة العامة').trim();
    const cleanUser = (username || 'عضو').trim();
    return {
      title: `شات حسان برو | ${cleanRoom} 💬`,
      artist: `${cleanUser} • متصل ونشط في الخلفية 🟢 • انقر للعودة`,
      album: typeof window !== 'undefined' ? (window.location.hostname || 'شات حسان برو') : 'شات حسان برو',
      artworkUrl: '/pwa-192x192.png'
    };
  }, []);

  const {
    floatingVideo,
    setFloatingVideo,
    isFloatingVideoMuted,
    setIsFloatingVideoMuted,
    isFloatingVideoPlaying,
    setIsFloatingVideoPlaying,
    isFloatingVideoMinimized,
    setIsFloatingVideoMinimized,
    isFloatingVideoMinimizedRef,
    floatingAudioBlocked,
    setFloatingAudioBlocked,
    floatingVideoError,
    setFloatingVideoError,
    floatingProgress,
    setFloatingProgress,
    wallAutoPlayNext,
    setWallAutoPlayNext,
    floatingPos,
    floatingVideoRef,
    floatingAudioRef,
    youtubeIframeRef,
    floatingVideoStateRef,
    isFloatingVideoPlayingRef,
    isFloatingManualPauseRef,
    isSyncingMediaRef,
    suppressVisualSyncUntilRef,
    bgAudioFallbackTriedRef,
    floatingSilentVideoMode,
    setFloatingSilentVideoMode,
    floatingSilentVideoModeRef,
    floatingVideoFallbackTriedRef,
    formatMediaClock,
    handleFloatingDragStart,
    handleFloatingDragMove,
    handleFloatingDragEnd,
    playAdjacentWallMedia,
    handlePlayFloatingMedia,
    handlePauseFloatingMedia,
    handleTogglePiP,
    handleStopFloatingVideo,
    handleStartFloatingVideo
  } = useFloatingMediaPlayer({
    wallPostsRef,
    currentUserRef,
    keepAlivePlayerEnabled,
    buildKeepAliveMediaInfo,
    setPlayingYouTubePostId,
    activeMediaViewerType: activeMediaViewer?.type,
    activeStoryViewerMediaType: activeStoryViewer?.mediaType,
    showToast
  });

  useEffect(() => {
    return subscribeKeepAliveUiState(({ enabled, playing, reason }) => {
      setIsKeepAlivePlayingState(playing);
      if (!enabled && currentUserRef.current && (reason === 'user-toggle' || reason === 'notification-stop')) {
        setKeepAlivePlayerEnabled((prev) => {
          if (!prev) return prev;
          if (reason === 'user-toggle') {
            saveUserPrefs({ keepalivePlayer: false });
          }
          return false;
        });
      }
    });
  }, []);

  const keepAliveUsername = currentUser?.username || '';
  const keepAliveRoom = currentUser?.room || 'الغرفة العامة';
  const isSocketConnectedNow = Boolean(socket?.connected);
  useEffect(() => {
    setPersistOnlineInBackground(keepAlivePlayerEnabled);
    if (keepAliveUsername) {
      syncServiceWorkerSession({
        username: keepAliveUsername,
        room: keepAliveRoom,
        keepOnline: keepAlivePlayerEnabled,
        socketConnected: isSocketConnectedNow
      }).catch(() => {});
    }
    if (keepAliveUsername && keepAlivePlayerEnabled) {
      const info = buildKeepAliveMediaInfo(keepAliveUsername, keepAliveRoom);
      const activeKind = mediaSessionManager.getActiveMediaKind();
      const higherMediaActive =
        mediaSessionManager.isCallModeActive() ||
        (Boolean(activeKind) && activeKind !== 'keepalive');
      if (isKeepAliveAudioPlaying() || isKeepAliveManuallyPaused() || higherMediaActive) {
        updateMediaSessionMetadata(info);
        setIsKeepAlivePlayingState(
          !higherMediaActive && isKeepAliveAudioPlaying() && !isKeepAliveManuallyPaused()
        );
      } else {
        startSilentAudioKeepAlive(info);
        setIsKeepAlivePlayingState(isKeepAliveAudioPlaying());
      }
    } else if (!keepAlivePlayerEnabled) {
      stopSilentAudioKeepAlive('session-end');
      setIsKeepAlivePlayingState(false);
    }
  }, [keepAliveUsername, keepAliveRoom, isSocketConnectedNow, keepAlivePlayerEnabled, buildKeepAliveMediaInfo]);

  // Dedicated Sound Center Modal & Test Sequencer (مركز التنبيهات الصوتية المخصصة)
  const [showSoundModal, setShowSoundModal] = useState<boolean>(false);
  const [testingSequence, setTestingSequence] = useState<boolean>(false);
  const [activePlayingSound, setActivePlayingSound] = useState<'alert' | 'private' | 'mention' | 'msg' | 'join' | null>(null);

  // Web Notifications API States (نظام تنبيهات المتصفح في الخلفية وعند إغلاق الشاشة)
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() => getNotificationPermission());
  const [showNotificationBanner, setShowNotificationBanner] = useState<boolean>(() => {
    try {
      if (readMigratedStorage('session', APP_SESSION_KEYS.NOTIF_BANNER_DISMISSED) === 'true') return false;
    } catch {}
    return isNotificationSupported() && getNotificationPermission() === 'default';
  });

  // Broadcast Alert Modal (إشعار عام للغرفة)
  const [showBroadcastModal, setShowBroadcastModal] = useState<boolean>(false);
  const [broadcastAlertText, setBroadcastAlertText] = useState<string>('');

  // Consolidated Floating Quick Tools Menu (دمج الأزرار العائمة في أيقونة صغيرة واحدة للحفاظ على مساحة المراسلة)
  const [showCompactToolsMenu, setShowCompactToolsMenu] = useState<boolean>(false);
  // Dedicated In-Room Settings Modal (إعدادات الغرفة الحالية من الضبط)
  const [isRoomSettingsModalOpen, setIsRoomSettingsModalOpen] = useState<boolean>(false);
  // Filter Alerts Modal (عرض رسائل الفلتر الملتقطة عند النقر على أيقونة الجرس)
  const [showFilterAlertsModal, setShowFilterAlertsModal] = useState<boolean>(false);

  // Ignore / Block Users State (قائمة الأعضاء المتجاهلين)
  const [ignoredUsers, setIgnoredUsers] = useState<string[]>(() => {
    try {
      const saved = readMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      const compacted = Array.isArray(parsed)
        ? compactStringListForStorage(parsed, IGNORED_USERS_LOCAL_CAP, IGNORED_USERS_LOCAL_MAX_BYTES)
        : [];
      const compactJson = compacted.length > 0 ? JSON.stringify(compacted) : '';
      if (compacted.length === 0) {
        removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
      } else if (compactJson !== saved) {
        writeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS, compactJson);
      }
      return compacted;
    } catch {
      return [];
    }
  });

  const ignoredUsersSet = useMemo(() => {
    return new Set(ignoredUsers.map((u) => u.toLowerCase().trim()));
  }, [ignoredUsers]);
  const ignoredUsersSetRef = useRef<Set<string>>(ignoredUsersSet);
  useEffect(() => {
    ignoredUsersSetRef.current = ignoredUsersSet;
  }, [ignoredUsersSet]);

  const isUserIgnored = (username?: string) => {
    if (!username) return false;
    return ignoredUsersSet.has(username.toLowerCase().trim());
  };

  // Friends List & Daily Streak State (synced from server via userMemberDataSync)
  const [userFriends, setUserFriends] = useState<string[]>([]);
  const [dailyStreakCount, setDailyStreakCount] = useState<number>(0);
  const [dailyRewardClaimedToday, setDailyRewardClaimedToday] = useState<boolean>(false);

  const isUserFriend = (username?: string) => {
    if (!username) return false;
    return userFriends.some((f) => f.toLowerCase().trim() === username.toLowerCase().trim());
  };

  // Room & Member UI States
  const [pinnedTopic, setPinnedTopic] = useState<string>('');
  const [userMood, setUserMood] = useState<string>(() => initialCompactPrefs.userMood || 'مروق ☕');
  const [userFrame, setUserFrame] = useState<string>(() => initialCompactPrefs.userFrame || 'frame:royal-gold-glitter');
  const [filterOnlyMentions, setFilterOnlyMentions] = useState<boolean>(false);
  const [showChatPowerTools, setShowChatPowerTools] = useState<boolean>(false);
  const userLikeCooldownsRef = useRef<Record<string, number>>({});
  const floatingLikeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [floatingLikeAlert, setFloatingLikeAlert] = useState<{
    fromUsername: string;
    fromAvatar?: string;
    flag?: string;
    likes: number;
  } | null>(null);

  // Likes Threshold Requirements State (شروط عدد اللايكات المطلوبة للإرسال)
  const [, setLikesSettings] = useState<LikesThresholdSettings>(
    () => ({
      roomTextLikes: 0,
      roomMediaLikes: 0,
      wallTextLikes: 0,
      wallMediaLikes: 0,
      pmTextLikes: 0,
      pmMediaLikes: 0,
      micLikes: 0,
      callLikes: 0,
      ...(readDeltaCache().data.likesSettings || {})
    })
  );

  // Studio & Utility Modal States
  const [showAudioStudio, setShowAudioStudio] = useState<boolean>(false);
  const [showIdentityStudio, setShowIdentityStudio] = useState<boolean>(false);
  const [showThemesModal, setShowThemesModal] = useState<boolean>(false);
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState<boolean>(false);
  const [isPoetryMode, setIsPoetryMode] = useState<boolean>(false);
  const [chatSearchQuery, setChatSearchQuery] = useState<string>('');

  // Memoized current room messages with performance windowing (prevents sluggish typing & input lag)
  const displayRoomMessages = useMemo(() => {
    const currentRoom = currentUser?.room ? currentUser.room.trim().toLowerCase() : null;
    const searchQ = chatSearchQuery.trim().toLowerCase();
    const currentUsername = currentUser?.username ? currentUser.username.toLowerCase() : null;

    const filtered = messages.filter((msg) => {
      if (!msg) return false;
      if (ignoredUsersSet.has(msg.username.toLowerCase().trim())) return false;
      if (currentRoom && msg.room && msg.room.trim().toLowerCase() !== currentRoom) {
        return false;
      }
      if (filterOnlyMentions && currentUsername) {
        const textLower = msg.text ? msg.text.toLowerCase() : '';
        if (!textLower.includes(`@${currentUsername}`)) return false;
      }
      if (searchQ) {
        const textMatch = msg.text && msg.text.toLowerCase().includes(searchQ);
        const userMatch = msg.username.toLowerCase().includes(searchQ);
        if (!textMatch && !userMatch) return false;
      }
      return true;
    });

    const roomLimit = Math.max(1, messageRetentionLimits.roomMaxMessages || 200);
    return filtered.length > roomLimit ? filtered.slice(filtered.length - roomLimit) : filtered;
  }, [messages, currentUser?.room, currentUser?.username, chatSearchQuery, filterOnlyMentions, ignoredUsersSet, messageRetentionLimits.roomMaxMessages]);
  const [pinnedChatMessage, setPinnedChatMessage] = useState<{ id: string; username: string; text: string } | null>(null);
  const [pinnedMessagesMulti, setPinnedMessagesMulti] = useState<PinnedRoomMessageItem[]>([]);
  const [roomPolls, setRoomPolls] = useState<RoomPoll[]>([]);
  const [showRoomSearchModal, setShowRoomSearchModal] = useState(false);
  const [activeThreadRoot, setActiveThreadRoot] = useState<Message | null>(null);
  const [showRoomPollsModal, setShowRoomPollsModal] = useState(false);
  const [hasMoreOlderRoomMsgs, setHasMoreOlderRoomMsgs] = useState(false);
  const [loadingOlderRoomMsgs, setLoadingOlderRoomMsgs] = useState(false);
  const [raiseHandQueue, setRaiseHandQueue] = useState<RaiseHandEntry[]>([]);
  const [showRaiseHandModal, setShowRaiseHandModal] = useState(false);
  const [watchTogetherState, setWatchTogetherState] = useState<WatchTogetherState | null>(null);
  const [showWatchTogetherModal, setShowWatchTogetherModal] = useState(false);
  const [watchTogetherFolded, setWatchTogetherFolded] = useState(false);
  const lastWatchVideoKeyRef = useRef<string>('');
  const [showPreFlightMicModal, setShowPreFlightMicModal] = useState(false);
  const [pendingMicSlotForCheck, setPendingMicSlotForCheck] = useState<number | null>(null);
  const [showMobileBottomSheet, setShowMobileBottomSheet] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);
  const [batterySaver, setBatterySaver] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ch_battery_saver') === '1';
    } catch {
      return false;
    }
  });
  const batterySaverRef = useRef(batterySaver);
  useEffect(() => {
    batterySaverRef.current = batterySaver;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.batterySaver = batterySaver ? 'true' : 'false';
      document.documentElement.dataset.qualityMode = isWeakNetwork || batterySaver ? 'weak' : 'normal';
    }
    try {
      if (batterySaver) localStorage.setItem('ch_battery_saver', '1');
      else localStorage.removeItem('ch_battery_saver');
    } catch {}
  }, [batterySaver, isWeakNetwork]);
  const [pmUnlockedSession, setPmUnlockedSession] = useState(false);
  const [showPmPrivacyModal, setShowPmPrivacyModal] = useState(false);
  const [showPmMediaVaultModal, setShowPmMediaVaultModal] = useState(false);
  const [pendingPmDeleteMsg, setPendingPmDeleteMsg] = useState<PrivateMessage | null>(null);
  const [pmPrivacyMode, setPmPrivacyMode] = useState<'all' | 'friends' | 'none'>('all');
  const [hideTypingAndRead, setHideTypingAndRead] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ch_hide_typing_read') === '1';
    } catch {
      return false;
    }
  });
  const hideTypingAndReadRef = useRef(hideTypingAndRead);
  useEffect(() => {
    hideTypingAndReadRef.current = hideTypingAndRead;
    try {
      if (hideTypingAndRead) localStorage.setItem('ch_hide_typing_read', '1');
      else localStorage.removeItem('ch_hide_typing_read');
    } catch {}
  }, [hideTypingAndRead]);
  const {
    typingUsers,
    setTypingUsers,
    notifyTyping,
    pmTypingUsers,
    setPmTypingUsers,
    notifyPmTyping,
    stopPmTypingForTarget
  } = useTypingIndicators({
    socket,
    currentUser,
    selectedPmUser,
    hideTypingAndReadRef
  });
  const pmTypingTargetId = selectedPmUser?.id || '';
  const pmTypingTargetUsername = selectedPmUser?.username || '';
  useEffect(() => {
    if (activeDrawer !== 'pm' || !pmTypingTargetUsername) return;
    return () => {
      stopPmTypingForTarget(pmTypingTargetId, pmTypingTargetUsername);
    };
  }, [activeDrawer, pmTypingTargetId, pmTypingTargetUsername, stopPmTypingForTarget]);
  const [hasMoreOlderPm, setHasMoreOlderPm] = useState(false);
  const [loadingOlderPm, setLoadingOlderPm] = useState(false);
  const [showGamesEconomyHub, setShowGamesEconomyHub] = useState(false);
  const [gamesHubInitialTab, setGamesHubInitialTab] = useState<GamesHubTab>('quiz');
  const [unreadMentionIds, setUnreadMentionIds] = useState<string[]>([]);
  const [vipEntranceBanner, setVipEntranceBanner] = useState<{
    username: string;
    displayName: string;
    role: string;
    avatarUrl?: string;
    nameGradient?: string;
  } | null>(null);
  const vipEntranceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [entranceEffectEnabled, setEntranceEffectEnabled] = useState<boolean>(
    () => initialCompactPrefs.entranceEffectEnabled !== false
  );
  const entranceEffectEnabledRef = useRef(entranceEffectEnabled);
  useEffect(() => {
    entranceEffectEnabledRef.current = entranceEffectEnabled;
  }, [entranceEffectEnabled]);
  const [liveGiftOverlayEnabled, setLiveGiftOverlayEnabled] = useState<boolean>(
    () => initialCompactPrefs.liveGiftOverlayEnabled !== false
  );
  const liveGiftOverlayEnabledRef = useRef(liveGiftOverlayEnabled);
  useEffect(() => {
    liveGiftOverlayEnabledRef.current = liveGiftOverlayEnabled;
  }, [liveGiftOverlayEnabled]);
  const [liveGiftOverlay, setLiveGiftOverlay] = useState<{
    id: string;
    fromUsername: string;
    toUsername: string;
    giftTitle: string;
    giftUrl: string;
    giftMessage?: string;
  } | null>(null);
  const liveGiftOverlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [micTurnTimers, setMicTurnTimers] = useState<
    Record<number, { endsAt: number; totalSeconds: number; username: string }>
  >({});
  const [liveQuizBanner, setLiveQuizBanner] = useState<{
    question: string;
    pointsReward: number;
    winner?: string | null;
    status: string;
  } | null>(null);
  const [liveChallengeInvite, setLiveChallengeInvite] = useState<{
    id: string;
    challenger: string;
    gameType: string;
  } | null>(null);
  const [wallActivityNotifications, setWallActivityNotifications] = useState<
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
  >([]);
  const [showWallNotifsPopover, setShowWallNotifsPopover] = useState(false);
  const [miniProfileUser, setMiniProfileUser] = useState<User | null>(null);
  const [pmSearchQuery, setPmSearchQuery] = useState('');
  const [pmPinnedUsers, setPmPinnedUsers] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('ch_pm_pinned');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? compactStringListForStorage(parsed) : [];
    } catch {
      return [];
    }
  });
  const [pmMutedUsers, setPmMutedUsers] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('ch_pm_muted');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? compactStringListForStorage(parsed) : [];
    } catch {
      return [];
    }
  });
  const [pmArchivedUsers, setPmArchivedUsers] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('ch_pm_archived');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? compactStringListForStorage(parsed) : [];
    } catch {
      return [];
    }
  });
  const [pmShowArchived, setPmShowArchived] = useState(false);
  const pmPinnedUsersRef = useRef<string[]>(pmPinnedUsers);
  const pmMutedUsersRef = useRef<string[]>(pmMutedUsers);
  const pmArchivedUsersRef = useRef<string[]>(pmArchivedUsers);
  useEffect(() => {
    pmMutedUsersRef.current = pmMutedUsers;
    try {
      const compacted = compactStringListForStorage(pmMutedUsers);
      if (compacted.length === 0) localStorage.removeItem('ch_pm_muted');
      else localStorage.setItem('ch_pm_muted', JSON.stringify(compacted));
    } catch {}
  }, [pmMutedUsers]);
  useEffect(() => {
    pmPinnedUsersRef.current = pmPinnedUsers;
    try {
      const compacted = compactStringListForStorage(pmPinnedUsers);
      if (compacted.length === 0) localStorage.removeItem('ch_pm_pinned');
      else localStorage.setItem('ch_pm_pinned', JSON.stringify(compacted));
    } catch {}
  }, [pmPinnedUsers]);
  useEffect(() => {
    pmArchivedUsersRef.current = pmArchivedUsers;
    try {
      const compacted = compactStringListForStorage(pmArchivedUsers);
      if (compacted.length === 0) localStorage.removeItem('ch_pm_archived');
      else localStorage.setItem('ch_pm_archived', JSON.stringify(compacted));
    } catch {}
  }, [pmArchivedUsers]);

  const normalizePmFolderList = useCallback((items: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of items) {
      if (typeof entry !== 'string') continue;
      const clean = entry.trim().slice(0, 64);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push(clean);
      if (out.length >= 200) break;
    }
    return out;
  }, []);

  const handleSetPmPinnedUsers = useCallback<React.Dispatch<React.SetStateAction<string[]>>>(
    (updater) => {
      const next = normalizePmFolderList(
        typeof updater === 'function' ? updater(pmPinnedUsersRef.current) : updater
      );
      pmPinnedUsersRef.current = next;
      setPmPinnedUsers(next);
      socketRef.current?.emit('updateUserPreferences', { pmPinnedUsers: next, silent: true });
    },
    [normalizePmFolderList]
  );

  const handleSetPmMutedUsers = useCallback<React.Dispatch<React.SetStateAction<string[]>>>(
    (updater) => {
      const next = normalizePmFolderList(
        typeof updater === 'function' ? updater(pmMutedUsersRef.current) : updater
      );
      pmMutedUsersRef.current = next;
      setPmMutedUsers(next);
      socketRef.current?.emit('updateUserPreferences', { pmMutedUsers: next, silent: true });
    },
    [normalizePmFolderList]
  );

  const handleSetPmArchivedUsers = useCallback<React.Dispatch<React.SetStateAction<string[]>>>(
    (updater) => {
      const next = normalizePmFolderList(
        typeof updater === 'function' ? updater(pmArchivedUsersRef.current) : updater
      );
      pmArchivedUsersRef.current = next;
      setPmArchivedUsers(next);
      socketRef.current?.emit('updateUserPreferences', { pmArchivedUsers: next, silent: true });
    },
    [normalizePmFolderList]
  );
  const [firstUnreadRoomMsgId, setFirstUnreadRoomMsgId] = useState<string | null>(null);
  const [unreadRoomMsgCount, setUnreadRoomMsgCount] = useState(0);
  const isNearBottomRef = useRef(true);
  const isPmNearBottomRef = useRef(true);
  const prevRoomScrollTopRef = useRef(0);
  const roomPinLockUntilRef = useRef(0);
  const isPrependingRoomRef = useRef(false);
  const prevPmScrollTopRef = useRef(0);
  const pmPinLockUntilRef = useRef(0);
  const isPrependingPmRef = useRef(false);
  const [pmMountTick, setPmMountTick] = useState(0);
  const roomMessagesCacheRef = useRef<
    Map<string, { messages: Message[]; hasMore: boolean; cachedAt: number }>
  >(new Map());
  const roomHistoryMetaHasMoreRef = useRef<Map<string, boolean>>(new Map());
  const isPendingRestoreHistoryRef = useRef<boolean>(false);
  const lastRoomSyncAtRef = useRef<number>(0);
  const forceRoomScrollBottomRef = useRef<boolean>(false);
  const prevRoomScrollStateRef = useRef<{
    room: string;
    len: number;
    firstKey?: string;
    lastKey?: string;
    prevScrollHeight: number;
  }>({ room: '', len: 0, prevScrollHeight: 0 });
  const prevPmScrollStateRef = useRef<{
    partner: string;
    drawerOpen: boolean;
    mode?: 'split' | 'full';
    hadEl?: boolean;
    len: number;
    firstKey?: string;
    lastKey?: string;
    prevScrollHeight: number;
  }>({ partner: '', drawerOpen: false, hadEl: false, len: 0, prevScrollHeight: 0 });
  const wallLoadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const [showAccountSecurityModal, setShowAccountSecurityModal] = useState(false);
  const [wallFilter, setWallFilter] = useState<'all' | 'media' | 'following' | 'saved'>('all');
  const [wallTagFilter, setWallTagFilter] = useState('');
  const [bookmarkedWallIds, setBookmarkedWallIds] = useState<string[]>([]);
  const [hasMoreWallPosts, setHasMoreWallPosts] = useState(true);
  const [loadingMoreWallPosts, setLoadingMoreWallPosts] = useState(false);
  const [profileHighlightsMap, setProfileHighlightsMap] = useState<Record<string, StoryHighlightItem[]>>({});
  const [myArchivedStories, setMyArchivedStories] = useState<Array<{
    id: string;
    title: string;
    mediaUrl: string;
    mediaType: 'image' | 'video';
    createdAt: number;
    archivedAt: number;
  }>>([]);
  const [showArchivedStoriesPanel, setShowArchivedStoriesPanel] = useState(false);
  const [unlockedPmChats, setUnlockedPmChats] = useState<Record<string, boolean>>({});
  const [pmPinVersion, setPmPinVersion] = useState(0);
  const [pmChatPinModal, setPmChatPinModal] = useState<{
    mode: 'set' | 'unlock' | 'manage';
    partner: User;
  } | null>(null);
  const [particlesEnabled, setParticlesEnabled] = useState<boolean>(() => initialCompactPrefs.particles !== false);
  const [soundVolume, setSoundVolume] = useState<number>(() =>
    typeof initialCompactPrefs.soundVolume === 'number' ? initialCompactPrefs.soundVolume : 80
  );

  // Starred Messages (الرسائل المحفوظة في المفضلة)
  const [starredMessages, setStarredMessages] = useState<Array<{ id: string; username: string; displayName?: string; text: string; time: string }>>(() => {
    try {
      const saved = readMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      const compacted = Array.isArray(parsed) ? compactStarredMessagesForStorage(parsed) : [];
      const compactJson = compacted.length > 0 ? JSON.stringify(compacted) : '';
      if (compacted.length === 0) {
        removeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES);
      } else if (compactJson !== saved) {
        writeMigratedStorage('local', APP_LOCAL_KEYS.STARRED_MESSAGES, compactJson);
      }
      return compacted;
    } catch {
      return [];
    }
  });

  const starredMessageIdsSet = useMemo(() => new Set(starredMessages.map((m) => m.id)), [starredMessages]);

  // Selected Profile for Viewing / Moderation (Screenshots 10 & 11)
  const [profileTargetUser, setProfileTargetUser] = useState<User | null>(null);
  const profileTargetUserRef = useRef<User | null>(profileTargetUser);
  useEffect(() => {
    profileTargetUserRef.current = profileTargetUser;
  }, [profileTargetUser]);
  const [profileEditName, setProfileEditName] = useState('');
  const [profileEditLikes, setProfileEditLikes] = useState('');
  const [profileEditQuote, setProfileEditQuote] = useState('');
  const [profileEditPoints, setProfileEditPoints] = useState('');
  const [profileEditRole, setProfileEditRole] = useState<string>('member');
  const [profileMoveRoom, setProfileMoveRoom] = useState('الغرفة العامة');

  // Settings State (Screenshots 5 & 6)
  const [settingName, setSettingName] = useState(() => initialCompactPrefs.displayName || '');
  const [settingQuote, setSettingQuote] = useState('');
  const [settingAvatar, setSettingAvatar] = useState(() => initialCompactPrefs.avatarUrl || '');
  const [, setMonitorLogs] = useState<MonitorEvent[]>([]);

  // WebRTC Audio Mesh
  const [audioManager, setAudioManager] = useState<AudioMeshManager | null>(null);
  const audioManagerRef = useRef<AudioMeshManager | null>(null);
  const takingMicRef = useRef<boolean>(false);
  const setMicVolume = useCallback<React.Dispatch<React.SetStateAction<number>>>((next) => {
    const resolved = typeof next === 'function' ? next(getLatestMicVolume()) : next;
    publishMicVolume(resolved);
  }, []);
  const handleSelectOccupiedMicSlot = useCallback((slotNumber: number, slotUser: User | null) => {
    setMicActionSlot({ slotNumber, slotUser });
  }, []);
  const musicFileInputRef = useRef<HTMLInputElement | null>(null);
  const [sharedMusicState, setSharedMusicState] = useState<SharedMusicState>({
    isActive: false,
    isPlaying: false,
    trackName: '',
    currentTime: 0,
    duration: 0,
    volume: 75
  });
  const [smartIsolationStatus, setSmartIsolationStatus] = useState<SmartIsolationStatus>({
    enabled: false,
    localMonitorMuted: false,
    isBlockingBleed: false,
    micLevel: 0,
    musicMonitorLevel: 0,
    hasIsolatedMicBus: false,
    hasSeparateMusicBus: false
  });

  const [roomStatsData, setRoomStatsData] = useState<RoomStatData[]>(
    () => readDeltaCache().data.roomStats || []
  );
  const [roomSettings, setRoomSettings] = useState<{
    isChatLocked: boolean;
    slowModeSeconds: number;
    isVoiceLocked: boolean;
    showDeletedNotice?: boolean;
    pinnedTopic?: string;
    welcomeMessage?: string;
    welcomeEnabled?: boolean;
  }>({
    isChatLocked: false,
    slowModeSeconds: 0,
    isVoiceLocked: false,
    showDeletedNotice: false
  });
  const [serverSecurity, setServerSecurity] = useState<ServerSecuritySettings>(() => ({
    emergencyLockdown: false,
    guestsAllowed: true,
    blockExternalLinks: true,
    floodControlRate: 3,
    marqueeTicker: '🦅 مرحباً بكم في شات حسان برو | شات العرب الصوتي والكتابي الأرقى | أهلاً وسهلاً بجميع الإخوة والأخوات 🌹',
    autoIpBanEnabled: true,
    autoIpBanThreshold: 3,
    autoIpBanWindowMinutes: 10,
    autoIpBanDurationMinutes: 60,
    geoRestrictionEnabled: false,
    geoRestrictionMode: 'blacklist',
    geoRestrictedCountries: [],
    geoBlockedCustomMessage: '🚫 نعتذر، الدخول غير متاح حالياً من منطقتك الجغرافية وفقاً لسياسة الأمان المتبعة في الدردشة.',
    ...(readDeltaCache().data.serverSecurity || {})
  }));
  const [activeAdminSiren, setActiveAdminSiren] = useState<{ from: string; message: string; timestamp: number } | null>(null);
  const [waitingRoomInfo, setWaitingRoomInfo] = useState<{
    targetRoom: string;
    reason: string;
    welcomeMessage?: string;
    enteredAt: number;
  } | null>(null);
  const [receivedOfficialWarning, setReceivedOfficialWarning] = useState<{ id?: string; from: string; text: string; createdAt?: number } | null>(null);
  const [pendingWarningsQueue, setPendingWarningsQueue] = useState<Array<{ id?: string; from: string; text: string; createdAt?: number }>>([]);
  const [criticalBroadcast, setCriticalBroadcast] = useState<{ id: string; title: string; text: string; sender: string; senderRole: string; time: string } | null>(null);
  const [passwordPromptRoom, setPasswordPromptRoom] = useState<ChatRoom | null>(null);
  const [roomPasswordInput, setRoomPasswordInput] = useState('');
  const [showRoomPasswordText, setShowRoomPasswordText] = useState(false);
  const [roomPasswordError, setRoomPasswordError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const roomScrollContentRef = useRef<HTMLDivElement>(null);
  const pmMessagesEndRef = useRef<HTMLDivElement>(null);
  const pmChatContainerRef = useRef<HTMLDivElement>(null);
  const pmScrollContentRef = useRef<HTMLDivElement>(null);
  const storyFileInputRef = useRef<HTMLInputElement>(null);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);

  // Live adaptive mic network quality / jitter telemetry pill (Stage 4 Point 40)
  const [liveMicNetQuality, setLiveMicNetQuality] = useState<{
    label: string;
    tone: 'good' | 'fair' | 'poor';
    jitterMs: number | null;
    lossPct: number | null;
    pingMs: number | null;
  } | null>(null);

  useEffect(() => {
    const onMic = currentUser?.micSlot !== null && currentUser?.micSlot !== undefined;
    if (!onMic) {
      setLiveMicNetQuality(null);
      return;
    }
    let cancelled = false;
    const sampleStats = async () => {
      const mgr = audioManagerRef.current;
      if (!mgr) return;
      try {
        const st = await mgr.getNetworkQualityStats();
        if (cancelled) return;
        if (!st || st.activePeers === 0) {
          setLiveMicNetQuality(null);
          return;
        }
        const jitter = st.jitterMs;
        const loss = st.packetLossPct;
        const ping = st.pingMs;
        const isPoor = (jitter !== null && jitter > 60) || (loss !== null && loss > 3) || (ping !== null && ping > 280);
        const isFair = !isPoor && ((jitter !== null && jitter > 25) || (loss !== null && loss > 0.8) || (ping !== null && ping > 140));
        setLiveMicNetQuality({
          label: isPoor ? 'ضعيف' : isFair ? 'متوسط' : 'ممتاز',
          tone: isPoor ? 'poor' : isFair ? 'fair' : 'good',
          jitterMs: jitter,
          lossPct: loss,
          pingMs: ping
        });
      } catch {
        // Ignore transient stats error
      }
    };
    const initTimer = window.setTimeout(sampleStats, 1200);
    const interval = window.setInterval(sampleStats, 4000);
    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [currentUser?.micSlot]);

  // Room messages virtualization when stream exceeds 60 messages (Stage 1 Point 3)
  const isRoomVirtualized = displayRoomMessages.length > 60;
  const roomVirtualizer = useVirtualizer({
    count: isRoomVirtualized ? displayRoomMessages.length : 0,
    getScrollElement: () => chatContainerRef.current,
    getItemKey: (index) => {
      const m = displayRoomMessages[index];
      return m ? m.clientTempId || m.id || index : index;
    },
    estimateSize: (index) => {
      const m = displayRoomMessages[index];
      const factor = computeUiScaleFactor(uiScalePercent);
      if (!m) return Math.round(68 * factor);
      if (m.mediaUrl || (m.mediaAlbum && m.mediaAlbum.length > 0)) return Math.round(220 * factor);
      if (m.voiceNote) return Math.round(94 * factor);
      if (m.welcomeCard || m.isGiftAnnouncement) return Math.round(110 * factor);
      return Math.round(68 * factor);
    },
    overscan: 10
  });

  useEffect(() => {
    if (!isRoomVirtualized) return;
    roomVirtualizer.measure();
  }, [isRoomVirtualized, uiScalePercent, chatFontSize, memberBannerScale, memberAvatarScale, roomVirtualizer]);

  // visualViewport API for mobile virtual keyboard alignment & smooth chat scrolling
  const [, setViewportHeight] = useState<number>(() => {
    if (typeof window !== 'undefined' && window.visualViewport) {
      return Math.round(window.visualViewport.height);
    }
    return typeof window !== 'undefined' ? window.innerHeight : 800;
  });

  // Strip Base64 data URIs and cap sessionStorage PM cache cleanly within 20 items & 24 KB
  const compactPrivateMessagesForSession = useCallback((msgs: PrivateMessage[], customLimit?: number): PrivateMessage[] => {
    const limit = Math.min(20, Math.max(1, Number(customLimit ?? messageRetentionLimitsRef.current?.privateMaxMessages) || 20));
    const sliced = (Array.isArray(msgs) ? msgs : []).slice(-limit);
    const cleaned = sliced.map((m) => {
      const hasInlineMedia = typeof m.mediaUrl === 'string' && m.mediaUrl.startsWith('data:');
      const hasInlineVoice = typeof m.voiceNote?.audioUrl === 'string' && m.voiceNote.audioUrl.startsWith('data:');
      const hasInlineFromAvatar = typeof m.fromAvatar === 'string' && m.fromAvatar.startsWith('data:');
      if (!hasInlineMedia && !hasInlineVoice && !hasInlineFromAvatar) return m;
      return {
        ...m,
        ...(hasInlineMedia ? { mediaUrl: undefined } : {}),
        ...(hasInlineFromAvatar ? { fromAvatar: undefined } : {}),
        ...(hasInlineVoice && m.voiceNote ? { voiceNote: { ...m.voiceNote, audioUrl: '' } } : {})
      };
    });
    const MAX_PM_SESSION_BYTES = 24 * 1024;
    while (cleaned.length > 1) {
      try {
        if (JSON.stringify(cleaned).length <= MAX_PM_SESSION_BYTES) break;
      } catch {
        break;
      }
      cleaned.shift();
    }
    return cleaned;
  }, []);

  const persistPrivateMessagesSession = useCallback(
    (msgs: PrivateMessage[], customLimit?: number) => {
      try {
        if (messageRetentionLimitsRef.current?.ephemeralPrivateMode !== false) {
          removeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES);
          return;
        }
        const compact = compactPrivateMessagesForSession(msgs, customLimit);
        writeMigratedStorage('session', APP_SESSION_KEYS.PRIVATE_MESSAGES, JSON.stringify(compact));
      } catch {}
    },
    [compactPrivateMessagesForSession]
  );

  const generateClientTempId = (prefix: 'msg' | 'pm' | 'post') =>
    `tmp-${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

  const enqueuePendingOutboxItem = useCallback((item: OutboxPendingItem) => {
    if (pendingMessagesQueueRef.current.some((q) => q.clientTempId === item.clientTempId)) return;
    pendingMessagesQueueRef.current.push(item);
    setPendingOutboxCount(pendingMessagesQueueRef.current.length);
  }, []);

  const markOptimisticDeliveryState = useCallback(
    (
      event: 'chatMessage' | 'privateMessage' | 'newWallPost',
      clientTempId: string,
      state: 'queued' | 'sent',
      realId?: string
    ) => {
      if (event === 'chatMessage') {
        setMessages((prev) => {
          const safe = Array.isArray(prev) ? prev : [];
          const hasRealBroadcast = Boolean(realId && safe.some((m) => m && m.id === realId && m.clientTempId !== clientTempId));
          if (hasRealBroadcast) {
            return safe.filter((m) => m && m.clientTempId !== clientTempId);
          }
          let changed = false;
          const next = safe.map((m) => {
            if (!m || m.clientTempId !== clientTempId) return m;
            if (m.deliveryState === state && (!realId || m.id === realId)) return m;
            changed = true;
            return {
              ...m,
              deliveryState: state,
              ...(realId && m.id !== realId ? { id: realId } : {})
            };
          });
          return changed ? next : prev;
        });
      } else if (event === 'privateMessage') {
        setPrivateMessages((prev) => {
          const safe = Array.isArray(prev) ? prev : [];
          const hasRealBroadcast = Boolean(realId && safe.some((pm) => pm && pm.id === realId && pm.clientTempId !== clientTempId));
          if (hasRealBroadcast) {
            return safe.filter((pm) => pm && pm.clientTempId !== clientTempId);
          }
          let changed = false;
          const next = safe.map((pm) => {
            if (!pm || pm.clientTempId !== clientTempId) return pm;
            if (pm.deliveryState === state && (!realId || pm.id === realId)) return pm;
            changed = true;
            return {
              ...pm,
              deliveryState: state,
              ...(realId && pm.id !== realId ? { id: realId } : {})
            };
          });
          return changed ? next : prev;
        });
      } else {
        setWallPosts((prev) => {
          const safe = Array.isArray(prev) ? prev : [];
          const hasRealBroadcast = Boolean(realId && safe.some((p) => p && p.id === realId && p.clientTempId !== clientTempId));
          if (hasRealBroadcast) {
            return safe.filter((p) => p && p.clientTempId !== clientTempId);
          }
          let changed = false;
          const next = safe.map((p) => {
            if (!p || p.clientTempId !== clientTempId) return p;
            if (p.deliveryState === state && (!realId || p.id === realId)) return p;
            changed = true;
            return {
              ...p,
              deliveryState: state,
              ...(realId && p.id !== realId ? { id: realId } : {})
            };
          });
          return changed ? next : prev;
        });
      }
    },
    []
  );

  const rollbackOptimisticDelivery = useCallback(
    (event: 'chatMessage' | 'privateMessage' | 'newWallPost', clientTempId: string) => {
      pendingMessagesQueueRef.current = pendingMessagesQueueRef.current.filter((q) => q.clientTempId !== clientTempId);
      setPendingOutboxCount(pendingMessagesQueueRef.current.length);
      if (event === 'chatMessage') {
        setMessages((prev) => prev.filter((m) => m?.clientTempId !== clientTempId));
      } else if (event === 'privateMessage') {
        setPrivateMessages((prev) => prev.filter((pm) => pm?.clientTempId !== clientTempId));
      } else {
        setWallPosts((prev) => prev.filter((p) => p?.clientTempId !== clientTempId));
      }
    },
    []
  );

  const emitResilientEvent = useCallback(
    (
      event: 'chatMessage' | 'privateMessage' | 'newWallPost',
      payload: Record<string, unknown>,
      clientTempId: string,
      targetSocket?: Socket | null
    ) => {
      const s = targetSocket ?? socketRef.current;
      if (!s || !s.connected) {
        enqueuePendingOutboxItem({ clientTempId, event, payload });
        markOptimisticDeliveryState(event, clientTempId, 'queued');
        return false;
      }

      s.timeout(6000).emit(
        event,
        payload,
        (err: Error | null, res?: { ok?: boolean; id?: string; clientTempId?: string; error?: string }) => {
          if (err) {
            enqueuePendingOutboxItem({ clientTempId, event, payload });
            markOptimisticDeliveryState(event, clientTempId, 'queued');
            return;
          }
          if (res && res.ok === false) {
            rollbackOptimisticDelivery(event, clientTempId);
            if (res.error) {
              const recent = recentToastRef.current;
              const isDuplicateAlert = recent.message === res.error && Date.now() - recent.ts < 1500;
              if (!isDuplicateAlert) {
                showToast(res.error, 'error');
              }
            }
            return;
          }
          pendingMessagesQueueRef.current = pendingMessagesQueueRef.current.filter(
            (q) => q.clientTempId !== clientTempId
          );
          setPendingOutboxCount(pendingMessagesQueueRef.current.length);
          markOptimisticDeliveryState(event, clientTempId, 'sent', res?.id);
        }
      );
      return true;
    },
    [enqueuePendingOutboxItem, markOptimisticDeliveryState, rollbackOptimisticDelivery, showToast]
  );

  const flushPendingMessagesQueue = useCallback(
    (targetSocket?: Socket | null) => {
      const s = targetSocket ?? socketRef.current;
      if (!s || !s.connected || pendingMessagesQueueRef.current.length === 0) return;
      const queued = [...pendingMessagesQueueRef.current];
      pendingMessagesQueueRef.current = [];
      setPendingOutboxCount(0);
      queued.forEach((item) => {
        emitResilientEvent(item.event, item.payload, item.clientTempId, s);
      });
      showToast('تمت استعادة الاتصال وإرسال جميع الرسائل المعلقة تلقائياً بنجاح 🚀', 'success');
    },
    [emitResilientEvent, showToast]
  );

  // Reusable Arabic relative time formatter delegated to shared messageFormatting module
  const formatAppRelativeTime = sharedFormatAppRelativeTime;

  // Reliable helper to format room and private message time
  const formatMessageTime = formatMessageRelativeTime;

  // Compact time formatting for Wall posts & comments
  const formatWallTime = (timestamp?: number, fallbackTime?: string, id?: string) => {
    return formatCompactWallTime(timestamp, fallbackTime, id);
  };

  // 100% Reliable Auto-Scroll to latest messages (Direct scrollTop without outer window jumping)
  const scrollToBottom = (instant = false) => {
    const el = chatContainerRef.current;
    if (!el) return;
    roomPinLockUntilRef.current = Date.now() + 450;
    isNearBottomRef.current = true;
    setShowScrollBottomBtn(false);
    if (isRoomVirtualized && displayRoomMessages.length > 0) {
      try {
        roomVirtualizer.scrollToIndex(displayRoomMessages.length - 1, {
          align: 'end',
          behavior: instant ? 'auto' : 'smooth'
        });
      } catch {}
    }
    if (instant) {
      el.scrollTop = el.scrollHeight;
      prevRoomScrollTopRef.current = el.scrollTop;
      prevRoomScrollStateRef.current.prevScrollHeight = el.scrollHeight;
      requestAnimationFrame(() => {
        const container = chatContainerRef.current;
        if (container && (isNearBottomRef.current || Date.now() < roomPinLockUntilRef.current)) {
          container.scrollTop = container.scrollHeight;
          prevRoomScrollTopRef.current = container.scrollTop;
          prevRoomScrollStateRef.current.prevScrollHeight = container.scrollHeight;
        }
      });
    } else {
      try {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } catch {
        el.scrollTop = el.scrollHeight;
      }
      prevRoomScrollTopRef.current = el.scrollTop;
      prevRoomScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    }
  };
  const scrollToBottomRef = useRef(scrollToBottom);
  useEffect(() => {
    scrollToBottomRef.current = scrollToBottom;
  });

  const scrollPmToBottom = useCallback((instant = true) => {
    const el = pmChatContainerRef.current;
    if (!el) return;
    pmPinLockUntilRef.current = Date.now() + 450;
    isPmNearBottomRef.current = true;
    if (instant) {
      el.scrollTop = el.scrollHeight;
      prevPmScrollTopRef.current = el.scrollTop;
      prevPmScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    } else {
      try {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } catch {
        el.scrollTop = el.scrollHeight;
      }
      prevPmScrollTopRef.current = el.scrollTop;
      prevPmScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    }
  }, []);
  const scrollPmToBottomRef = useRef(scrollPmToBottom);
  useEffect(() => {
    scrollPmToBottomRef.current = scrollPmToBottom;
  }, [scrollPmToBottom]);

  const handleChatScroll = () => {
    if (!chatContainerRef.current) return;
    const el = chatContainerRef.current;
    const currentTop = el.scrollTop;
    const scrolledUpByUser = currentTop < prevRoomScrollTopRef.current - 4;
    prevRoomScrollTopRef.current = currentTop;
    prevRoomScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    const { scrollHeight, clientHeight } = el;
    const isNearBottom = scrollHeight - currentTop - clientHeight < 140;
    if (!isNearBottom && !scrolledUpByUser && Date.now() < roomPinLockUntilRef.current) {
      el.scrollTop = scrollHeight;
      prevRoomScrollTopRef.current = el.scrollTop;
      isNearBottomRef.current = true;
      setShowScrollBottomBtn(false);
      return;
    }
    if (scrolledUpByUser) {
      roomPinLockUntilRef.current = 0;
    }
    isNearBottomRef.current = isNearBottom;
    setShowScrollBottomBtn(!isNearBottom);
    if (isNearBottom) {
      if (unreadRoomMsgCount > 0) setUnreadRoomMsgCount(0);
      if (firstUnreadRoomMsgId) setFirstUnreadRoomMsgId(null);
    }
    if (
      currentTop <= 40 &&
      hasMoreOlderRoomMsgs &&
      !loadingOlderRoomMsgs &&
      displayRoomMessages.length > 0 &&
      currentUserRef.current?.room
    ) {
      setLoadingOlderRoomMsgs(true);
      socketRef.current?.emit('getRoomHistoryPage', {
        room: currentUserRef.current.room,
        beforeTimestamp: displayRoomMessages[0]?.timestamp || messages[0]?.timestamp,
        limit: 35
      });
    }
  };

  // Observe room message stream & container size changes (lazy Suspense load, media images, virtualizer measurements, split PM / keyboard resize)
  const hasCurrentUserForObserver = Boolean(currentUser);
  useEffect(() => {
    if (!hasCurrentUserForObserver || typeof ResizeObserver === 'undefined') return;
    const containerEl = chatContainerRef.current;
    const contentEl = roomScrollContentRef.current;
    if (!containerEl && !contentEl) return;

    const ro = new ResizeObserver(() => {
      if (isPrependingRoomRef.current) return;
      if (!isNearBottomRef.current && Date.now() >= roomPinLockUntilRef.current) return;
      const el = chatContainerRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      prevRoomScrollTopRef.current = el.scrollTop;
      prevRoomScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    });

    if (containerEl) ro.observe(containerEl);
    if (contentEl) ro.observe(contentEl);
    return () => ro.disconnect();
  }, [hasCurrentUserForObserver, currentUser?.username, currentUser?.room]);

  // Smart scroll anchoring: jump on room open/switch, anchor offset on older pagination, follow tail only when near bottom or self-sent
  useLayoutEffect(() => {
    const el = chatContainerRef.current;
    const roomKey = (currentUser?.room || '').trim().toLowerCase();
    const len = displayRoomMessages.length;
    const firstMsg = len > 0 ? displayRoomMessages[0] : undefined;
    const lastMsg = len > 0 ? displayRoomMessages[len - 1] : undefined;
    const firstKey = firstMsg ? firstMsg.clientTempId || firstMsg.id || '0' : undefined;
    const lastKey = lastMsg ? lastMsg.clientTempId || lastMsg.id || String(len - 1) : undefined;
    const prev = prevRoomScrollStateRef.current;

    if (!el) {
      prevRoomScrollStateRef.current = { room: '', len: 0, prevScrollHeight: 0 };
      return;
    }

    const roomChanged = roomKey !== prev.room;
    const forceBottom = forceRoomScrollBottomRef.current;
    const prepended =
      !roomChanged &&
      !forceBottom &&
      len > prev.len &&
      firstKey !== prev.firstKey &&
      lastKey === prev.lastKey;
    const appendedAtTail =
      !roomChanged &&
      !prepended &&
      len > 0 &&
      lastKey !== prev.lastKey &&
      (len >= prev.len || firstKey !== prev.firstKey);
    const lastMsgIsSelf = Boolean(
      lastMsg &&
        currentUser?.username &&
        lastMsg.username?.trim().toLowerCase() === currentUser.username.trim().toLowerCase()
    );

    if (prepended) {
      isPrependingRoomRef.current = true;
      const currentScrollHeight = el.scrollHeight;
      const delta = currentScrollHeight - prev.prevScrollHeight;
      if (delta > 0) {
        el.scrollTop += delta;
        prevRoomScrollTopRef.current = el.scrollTop;
      }
      prevRoomScrollStateRef.current = {
        room: roomKey,
        len,
        firstKey,
        lastKey,
        prevScrollHeight: currentScrollHeight
      };
      requestAnimationFrame(() => {
        isPrependingRoomRef.current = false;
      });
      return;
    }

    let nextScrollHeight = el.scrollHeight;
    let rafId: number | null = null;
    if (roomChanged || (forceBottom && len > 0) || (appendedAtTail && (lastMsgIsSelf || isNearBottomRef.current))) {
      if (len > 0) {
        forceRoomScrollBottomRef.current = false;
      }
      roomPinLockUntilRef.current = Date.now() + 450;
      isNearBottomRef.current = true;
      setShowScrollBottomBtn(false);
      if (isRoomVirtualized && len > 0) {
        try {
          roomVirtualizer.scrollToIndex(len - 1, { align: 'end', behavior: 'auto' });
        } catch {}
        nextScrollHeight = el.scrollHeight;
      }
      el.scrollTop = nextScrollHeight;
      prevRoomScrollTopRef.current = el.scrollTop;
      rafId = requestAnimationFrame(() => {
        const container = chatContainerRef.current;
        if (container && (isNearBottomRef.current || Date.now() < roomPinLockUntilRef.current)) {
          const containerHeight = container.scrollHeight;
          container.scrollTop = containerHeight;
          prevRoomScrollTopRef.current = container.scrollTop;
          prevRoomScrollStateRef.current.prevScrollHeight = containerHeight;
        }
      });
    }

    prevRoomScrollStateRef.current = {
      room: roomKey,
      len,
      firstKey,
      lastKey,
      prevScrollHeight: nextScrollHeight
    };

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [displayRoomMessages, currentUser?.room, currentUser?.username, isRoomVirtualized, roomVirtualizer]);

  // Handle click outside to close active message options menu
  useEffect(() => {
    if (!activeMsgMenuId) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('.msg-action-panel') && !target.closest('.msg-action-btn')) {
        setActiveMsgMenuId(null);
      }
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [activeMsgMenuId]);

  // Live Broadcast MediaStream attachment to local & always-mounted capture video elements
  useEffect(() => {
    liveMediaStreamRef.current = liveMediaStream;
    if (localLiveVideoRef.current && liveMediaStream) {
      localLiveVideoRef.current.srcObject = liveMediaStream;
      localLiveVideoRef.current.play().catch(() => {});
    }
    if (captureLiveVideoRef.current && liveMediaStream) {
      captureLiveVideoRef.current.srcObject = liveMediaStream;
      captureLiveVideoRef.current.play().catch(() => {});
    }
  }, [liveMediaStream, isBroadcastingLive, isLiveMinimized]);

  // Handle window.visualViewport resize (when on-screen keyboard shows/hides on real mobile devices)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleViewportChange = () => {
      const vv = window.visualViewport;
      const height = vv ? Math.round(vv.height) : window.innerHeight;
      setViewportHeight(height);
      document.documentElement.style.setProperty('--app-height', `${height}px`);
      if (document.body) {
        document.body.style.setProperty('--app-height', `${height}px`);
      }

      // Always keep window scroll at (0,0) to prevent browser panning & gap below input
      window.scrollTo(0, 0);

      // Keep chat & active PM pinned to bottom on keyboard open/close only if viewer was already near the bottom
      if (isNearBottomRef.current) {
        scrollToBottomRef.current(true);
        setTimeout(() => {
          if (isNearBottomRef.current) scrollToBottomRef.current(true);
        }, 60);
        setTimeout(() => {
          if (isNearBottomRef.current) scrollToBottomRef.current(false);
        }, 200);
      }
      if (activeDrawerRef.current === 'pm' && isPmNearBottomRef.current) {
        scrollPmToBottomRef.current(true);
        setTimeout(() => {
          if (isPmNearBottomRef.current) scrollPmToBottomRef.current(true);
        }, 80);
      }
    };

    handleViewportChange();

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', handleViewportChange);
      window.visualViewport.addEventListener('scroll', handleViewportChange);
    }
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);

    return () => {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', handleViewportChange);
        window.visualViewport.removeEventListener('scroll', handleViewportChange);
      }
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
    };
  }, []);

  // Mobile Back Button accidental exit interceptor (تأكيد مغادرة الشات وإغلاق النوافذ عند الضغط على زر الرجوع بالهاتف)
  useEffect(() => {
    if (!currentUser) return;

    try {
      if (!window.history.state || window.history.state.app !== 'chat') {
        window.history.pushState({ app: 'chat', screen: 'main' }, '');
      }
    } catch {}

    const handlePopState = () => {
      // 1. If the Exit Confirmation modal is open, back button simply dismisses it
      if (showExitConfirmModalRef.current) {
        setShowExitConfirmModal(false);
        try { window.history.pushState({ app: 'chat', screen: 'main' }, ''); } catch {}
        return;
      }

      // 2. If any side drawer (users, rooms, pm, wall, settings, monitor, profile) is open, close it first
      if (activeDrawerRef.current !== 'none') {
        setActiveDrawer('none');
        try { window.history.pushState({ app: 'chat', screen: 'main' }, ''); } catch {}
        return;
      }

      // 3. If member profile modal is open, close it
      if (profileTargetUserRef.current) {
        setProfileTargetUser(null);
        try { window.history.pushState({ app: 'chat', screen: 'main' }, ''); } catch {}
        return;
      }

      // 4. If story viewer is open, close it
      if (activeStoryViewerRef.current) {
        setActiveStoryViewer(null);
        try { window.history.pushState({ app: 'chat', screen: 'main' }, ''); } catch {}
        return;
      }

      // 5. User is at chat root: prevent accidental exit from the chat, maintain state, and ask confirmation!
      try { window.history.pushState({ app: 'chat', screen: 'main' }, ''); } catch {}
      setExitConfirmSource('back');
      setShowExitConfirmModal(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [currentUser]);

  // Browser/Tab close and reload protection (إشعار تأكيد المغادرة عند تحديث الصفحة أو إغلاق المتصفح)
  useEffect(() => {
    if (!currentUser) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'هل تريد مغادرة الشات؟';
      return 'هل تريد مغادرة الشات؟';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [currentUser]);

  // Detect Real Country Flag automatically based on IP geo / timezone
  useEffect(() => {
    let isCancelled = false;
    const detectRealFlag = async () => {
      // Clear any manual flag override so flag is strictly authoritative from real IP
      removeMigratedStorage('local', APP_LOCAL_KEYS.USER_FLAG_LEGACY);

      // 1. Direct browser IP Geolocation (originates from user's actual phone / connection in Yemen)
      try {
        const geoRes = await fetch('https://api.country.is/');
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          if (!isCancelled && geoData.country && geoData.country.length === 2) {
            const codePoints = geoData.country
              .toUpperCase()
              .split('')
              .map((c: string) => 127397 + c.charCodeAt(0));
            const flagEmoji = String.fromCodePoint(...codePoints);
            if (flagEmoji) {
              setDetectedFlag(flagEmoji);
              return;
            }
          }
        }
      } catch {}

      // 3. Fallback client IP Geolocation
      try {
        const ipRes = await fetch('https://freeipapi.com/api/json');
        if (ipRes.ok) {
          const ipData = await ipRes.json();
          if (!isCancelled && ipData.countryCode && ipData.countryCode.length === 2) {
            const codePoints = ipData.countryCode
              .toUpperCase()
              .split('')
              .map((c: string) => 127397 + c.charCodeAt(0));
            const flagEmoji = String.fromCodePoint(...codePoints);
            if (flagEmoji) {
              setDetectedFlag(flagEmoji);
              return;
            }
          }
        }
      } catch {}

      // 4. Server cloud headers if available
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/geo-flag`);
        if (res.ok) {
          const data = await res.json();
          if (!isCancelled && data.flag) {
            setDetectedFlag(data.flag);
            return;
          }
        }
      } catch {}

      // 5. Browser Locale and Timezone signals
      try {
        const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').toLowerCase();
        const langs = (navigator.languages || [navigator.language]).map((l) => (l || '').toLowerCase());
        const isYemenLocale = langs.some((l) => l.includes('-ye') || l.includes('_ye'));

        if (isYemenLocale || tz.includes('aden') || tz.includes('sanaa') || tz.includes('yemen')) setDetectedFlag('🇾🇪');
        else if (tz.includes('riyadh')) setDetectedFlag('🇸🇦');
        else if (tz.includes('cairo') || tz.includes('egypt')) setDetectedFlag('🇪🇬');
        else if (tz.includes('baghdad') || tz.includes('iraq')) setDetectedFlag('🇮🇶');
        else if (tz.includes('damascus') || tz.includes('syria')) setDetectedFlag('🇸🇾');
        else if (tz.includes('algiers') || tz.includes('algeria')) setDetectedFlag('🇩🇿');
        else if (tz.includes('casablanca') || tz.includes('morocco')) setDetectedFlag('🇲🇦');
        else if (tz.includes('amman') || tz.includes('jordan')) setDetectedFlag('🇯🇴');
        else if (tz.includes('kuwait')) setDetectedFlag('🇰🇼');
        else if (tz.includes('dubai') || tz.includes('uae')) setDetectedFlag('🇦🇪');
        else if (tz.includes('qatar')) setDetectedFlag('🇶🇦');
        else if (tz.includes('bahrain')) setDetectedFlag('🇧🇭');
        else if (tz.includes('muscat') || tz.includes('oman')) setDetectedFlag('🇴🇲');
        else if (tz.includes('tunis') || tz.includes('tunisia')) setDetectedFlag('🇹🇳');
        else if (tz.includes('tripoli') || tz.includes('libya')) setDetectedFlag('🇱🇾');
        else if (tz.includes('khartoum') || tz.includes('sudan')) setDetectedFlag('🇸🇩');
        else if (tz.includes('beirut') || tz.includes('lebanon')) setDetectedFlag('🇱🇧');
        else if (tz.includes('gaza') || tz.includes('jerusalem') || tz.includes('hebron')) setDetectedFlag('🇵🇸');
        else setDetectedFlag('🇾🇪');
      } catch {
        setDetectedFlag('🇾🇪');
      }
    };
    detectRealFlag();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Clear legacy saved profile key at startup while preserving compact hassanpro_user_prefs
  useEffect(() => {
    try {
      localStorage.removeItem('falcon_saved_profile');
    } catch {}
  }, []);

  const prepareHardwareForPrivateCallRef = useRef<(() => void) | null>(null);

  // Unconditional Service Worker Strategy + Web Notifications Click Dispatcher
  useEffect(() => {
    initServiceWorkerKeepAlive({
      onReconnectRequested: () => {
        const sock = socketRef.current;
        if (sock && !sock.connected && currentUserRef.current && !isForcedLoggedOutRef.current) {
          try {
            sock.connect();
          } catch {}
        }
      }
    }).catch(() => {});

    if (!isNotificationSupported()) return;
    registerNotificationServiceWorker().catch(() => {});
    setNotificationPermission(getNotificationPermission());

    const handleNotificationAction = (data: {
      type: string;
      fromUsername?: string;
      room?: string;
      action?: string;
      view?: 'rooms' | 'pm' | 'wall';
      callId?: string;
      callType?: 'audio' | 'video';
    }) => {
      const liveIncoming = incomingCallRef.current;
      const matchesIncoming = Boolean(
        liveIncoming &&
          (!data.callId || liveIncoming.callId === data.callId) &&
          (!data.fromUsername || liveIncoming.fromUser.username.toLowerCase() === data.fromUsername.toLowerCase())
      );

      if (data.action === 'reject' && ((liveIncoming && matchesIncoming) || (data.type === 'call' && data.callId && data.fromUsername))) {
        const rejectCallId = liveIncoming?.callId || data.callId!;
        const rejectUsername = liveIncoming?.fromUser.username || data.fromUsername!;
        const rejectPayload = {
          callId: rejectCallId,
          toId: liveIncoming?.fromUser.id,
          toUsername: rejectUsername,
          accepted: false
        };
        if (socketRef.current?.connected) {
          socketRef.current.emit('pmCallAnswer', rejectPayload);
        } else {
          pendingCallActionRef.current = {
            type: 'reject',
            callId: rejectCallId,
            toId: rejectPayload.toId,
            toUsername: rejectUsername
          };
        }
        earlyCallSignalsRef.current = [];
        incomingCallRef.current = null;
        setIncomingCall(null);
        return;
      }

      if (
        (data.action === 'answer_call' || data.action === 'answer') &&
        ((liveIncoming && matchesIncoming) || (data.type === 'call' && data.callId && data.fromUsername))
      ) {
        preloadPrivateCallOverlay();
        prepareHardwareForPrivateCallRef.current?.();
        const targetUsername = liveIncoming?.fromUser.username || data.fromUsername!;
        const targetCallId = liveIncoming?.callId || data.callId!;
        const matchedUser =
          rosterUsersRef.current.find((u) => u.username.toLowerCase() === targetUsername.toLowerCase()) ||
          allConnectedUsersRef.current.find((u) => u.username.toLowerCase() === targetUsername.toLowerCase());
        const resolvedPartner: CallPartner = liveIncoming?.fromUser || {
          id: matchedUser?.id || `notif-${targetUsername}`,
          username: matchedUser?.username || targetUsername,
          displayName: matchedUser?.displayName || targetUsername,
          avatarUrl: matchedUser?.avatarUrl,
          flag: matchedUser?.flag || '🇾🇪'
        };
        const resolvedToId = resolvedPartner.id.startsWith('notif-') ? undefined : resolvedPartner.id;
        if (socketRef.current?.connected && currentUserRef.current) {
          socketRef.current.emit('pmCallAnswer', {
            callId: targetCallId,
            toId: resolvedToId,
            toUsername: resolvedPartner.username,
            accepted: true
          });
        } else {
          pendingCallActionRef.current = {
            type: 'answer',
            callId: targetCallId,
            toId: resolvedToId,
            toUsername: resolvedPartner.username
          };
        }
        const nextActive: ActiveCallState = {
          sessionKey: `call-sess-${targetCallId || Date.now()}`,
          callId: targetCallId,
          partner: resolvedPartner,
          callType: liveIncoming?.callType || data.callType || 'audio',
          isInitiator: false,
          acceptedByPeer: true
        };
        activeCallRef.current = nextActive;
        setActiveCall(nextActive);
        incomingCallRef.current = null;
        setIncomingCall(null);
        const partner: User = {
          id: resolvedPartner.id,
          username: resolvedPartner.username,
          displayName: resolvedPartner.displayName,
          avatarUrl: resolvedPartner.avatarUrl,
          room: 'الغرفة العامة',
          avatarSeed: resolvedPartner.username,
          statusQuote: '',
          flag: resolvedPartner.flag || '🇾🇪',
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
        setSelectedPmUser(matchedUser || partner);
        setActiveDrawer('pm');
        return;
      }

      if (data.action === 'mark_read' && data.fromUsername) {
        const key = data.fromUsername;
        setUnreadPerUser((prev) => {
          const updated = { ...prev };
          const count = updated[key] || 0;
          delete updated[key];
          setNotificationCount((c) => Math.max(0, c - count));
          return updated;
        });
        if (!hideTypingAndReadRef.current) {
          socketRef.current?.emit('markPrivateMessagesRead', { partnerUsername: data.fromUsername });
        }
        return;
      }

      if (data.view === 'rooms') {
        setActiveDrawer('rooms');
        return;
      }
      if (data.view === 'wall') {
        setActiveDrawer('wall');
        return;
      }
      if (data.view === 'pm' && !data.fromUsername) {
        setActiveDrawer('pm');
        return;
      }

      if ((data.type === 'pm' || data.type === 'call') && data.fromUsername) {
        if (data.type === 'call') preloadPrivateCallOverlay();
        const partner: User =
          rosterUsersRef.current.find((u) => u.username.toLowerCase() === data.fromUsername?.toLowerCase()) ||
          allConnectedUsersRef.current.find((u) => u.username.toLowerCase() === data.fromUsername?.toLowerCase()) || {
            id: `notif-${data.fromUsername}`,
            username: data.fromUsername,
            room: 'الغرفة العامة',
            avatarSeed: data.fromUsername,
            statusQuote: '',
            flag: '🇾🇪',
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
      } else if (data.type === 'mention') {
        if (data.room && currentUserRef.current && data.room !== currentUserRef.current.room && socketRef.current?.connected) {
          socketRef.current.emit('switchRoom', { room: data.room }, (res?: { ok: boolean; error?: string }) => {
            if (!res?.ok) {
              showToast(res?.error || 'تعذر الانتقال إلى الغرفة المطلوبة', 'error');
            }
          });
        }
        setActiveDrawer('none');
        scrollToBottomRef.current(true);
      } else if (data.type === 'wall') {
        setActiveDrawer('wall');
      }
    };

    const unsubscribe = listenToNotificationClicks(handleNotificationAction);
    return () => {
      unsubscribe();
    };
  }, [preloadPrivateCallOverlay, showToast]);

  const pendingNotifUsername = currentUser?.username || '';
  const pendingNotifRoom = currentUser?.room || '';
  useEffect(() => {
    if (!pendingNotifUsername || !pendingNotificationActionRef.current) return;
    const action = pendingNotificationActionRef.current;
    pendingNotificationActionRef.current = null;
    if (action.view === 'rooms') {
      setActiveDrawer('rooms');
    } else if (action.view === 'wall') {
      setActiveDrawer('wall');
    } else if (action.view === 'pm' && !action.fromUsername) {
      setActiveDrawer('pm');
    } else if (action.action === 'mark_read' && action.fromUsername) {
      const targetName = action.fromUsername;
      setUnreadPerUser((prev) => {
        const updated = { ...prev };
        const count = updated[targetName] || 0;
        delete updated[targetName];
        setNotificationCount((c) => Math.max(0, c - count));
        return updated;
      });
      if (!hideTypingAndReadRef.current) {
        socketRef.current?.emit('markPrivateMessagesRead', { partnerUsername: targetName });
      }
    } else if ((action.type === 'pm' || action.type === 'call') && action.fromUsername) {
      const targetName = action.fromUsername;
      const liveIncoming = incomingCallRef.current;
      const matchedUser =
        rosterUsersRef.current.find((u) => u.username.toLowerCase() === targetName.toLowerCase()) ||
        allConnectedUsersRef.current.find((u) => u.username.toLowerCase() === targetName.toLowerCase());
      const partner = matchedUser || {
        id: `notif-${targetName}`,
        username: targetName,
        room: 'الغرفة العامة',
        avatarSeed: targetName,
        statusQuote: '',
        flag: '🇾🇪',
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

      if (action.type === 'call') {
        preloadPrivateCallOverlay();
        const targetCallId = liveIncoming?.callId || action.callId;
        if (action.action === 'reject' && targetCallId) {
          const rejectPayload = {
            callId: targetCallId,
            toId: liveIncoming?.fromUser.id,
            toUsername: liveIncoming?.fromUser.username || targetName,
            accepted: false
          };
          if (socketRef.current?.connected) {
            socketRef.current.emit('pmCallAnswer', rejectPayload);
          } else {
            pendingCallActionRef.current = {
              type: 'reject',
              callId: targetCallId,
              toId: rejectPayload.toId,
              toUsername: rejectPayload.toUsername
            };
          }
          earlyCallSignalsRef.current = [];
          incomingCallRef.current = null;
          setIncomingCall(null);
          return;
        }
        if ((action.action === 'answer_call' || action.action === 'answer') && targetCallId) {
          prepareHardwareForPrivateCallRef.current?.();
          const resolvedPartner: CallPartner = liveIncoming?.fromUser || {
            id: partner.id,
            username: partner.username,
            displayName: partner.displayName || partner.username,
            avatarUrl: partner.avatarUrl,
            flag: partner.flag
          };
          const resolvedToId = resolvedPartner.id.startsWith('notif-') ? undefined : resolvedPartner.id;
          if (socketRef.current?.connected) {
            socketRef.current.emit('pmCallAnswer', {
              callId: targetCallId,
              toId: resolvedToId,
              toUsername: resolvedPartner.username,
              accepted: true
            });
          } else {
            pendingCallActionRef.current = {
              type: 'answer',
              callId: targetCallId,
              toId: resolvedToId,
              toUsername: resolvedPartner.username
            };
          }
          const nextActive: ActiveCallState = {
            sessionKey: `call-sess-${targetCallId || Date.now()}`,
            callId: targetCallId,
            partner: resolvedPartner,
            callType: liveIncoming?.callType || action.callType || 'audio',
            isInitiator: false,
            acceptedByPeer: true
          };
          activeCallRef.current = nextActive;
          setActiveCall(nextActive);
          incomingCallRef.current = null;
          setIncomingCall(null);
        }
      }
      setSelectedPmUser(partner);
      setActiveDrawer('pm');
    } else if (action.type === 'mention') {
      if (action.room && action.room !== pendingNotifRoom && socketRef.current?.connected) {
        socketRef.current.emit('switchRoom', { room: action.room }, (res?: { ok: boolean; error?: string }) => {
          if (!res?.ok) {
            showToast(res?.error || 'تعذر الانتقال إلى الغرفة المطلوبة', 'error');
          }
        });
      }
      setActiveDrawer('none');
      scrollToBottomRef.current(true);
    } else if (action.type === 'wall') {
      setActiveDrawer('wall');
    }
  }, [pendingNotifUsername, pendingNotifRoom, preloadPrivateCallOverlay, showToast]);

  useEffect(() => {
    if (!currentUser?.room || currentUser.room === 'خارج الغرف') return;
    let active = true;
    fetchSfuRoomConfig(currentUser.room)
      .then((cfg) => {
        if (active) {
          audioManagerRef.current?.setRoomSfuConfig(cfg, currentUser.room);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentUser?.room]);

  useEffect(() => {
    if (activeDrawer !== 'wall') return;
    const sentinel = wallLoadMoreSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMoreWallPosts && !loadingMoreWallPosts && wallPosts.length >= 10) {
          setLoadingMoreWallPosts(true);
          socketRef.current?.emit('getWallPostsPage', {
            beforeTimestamp: wallPosts[wallPosts.length - 1]?.timestamp,
            filter: wallFilter,
            tag: wallTagFilter.replace(/^#/, '').trim() || undefined,
            limit: isWeakNetwork ? 10 : 20
          });
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeDrawer, hasMoreWallPosts, loadingMoreWallPosts, wallPosts, wallFilter, wallTagFilter, isWeakNetwork]);

  useEffect(() => {
    if (activeDrawer !== 'wall' || !socket?.connected) return;
    if (wallFilter !== 'all' || wallTagFilter.trim() !== '') return;
    const latestUpdatedAt = wallPostsRef.current.reduce(
      (max, p) => Math.max(max, p.updatedAt || p.timestamp || 0),
      0
    );
    socket.emit('getWallPosts', {
      version: clientWallVersionRef.current,
      since: latestUpdatedAt > 0 ? latestUpdatedAt : undefined,
      knownIds: wallPostsRef.current.map((p) => p.id)
    });
  }, [activeDrawer, socket, wallFilter, wallTagFilter]);

  const socketDepsRef = useRef<SocketEventLiveDeps>({} as SocketEventLiveDeps);

  useEffect(() => {
    return registerChatSocketEvents({
      depsRef: socketDepsRef,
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
      callOverlaySignalReadyRef,
      activeCallRef,
      incomingCallRef,
      earlyCallSignalsRef,
      socketRef,
      entranceEffectEnabledRef,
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
      setLiveViewerCount,
      setForcedLogoutInfo,
      setActiveCall,
      setIncomingCall,
      setSocket,
      setMicVolume,
      setSharedMusicState,
      setSmartIsolationStatus,
      setAudioManager,
      setMicTurnTimers,
      setVipEntranceBanner,
      setLiveQuizBanner,
      setLiveChallengeInvite,
      setWallActivityNotifications
    });
  }, [
    floatingVideoStateRef,
    setActiveTheme,
    setActiveWallpaper,
    setBubbleStyle,
    setChatFontSize,
    setChatFontWeight,
    setCustomThemes,
    setFontFamily,
    setMemberAvatarScale,
    setMemberBannerScale,
    setMicVolume,
    setNameGradient,
    setPmTypingUsers,
    setRolePermissions,
    setSettingNameColor,
    setSettingTextColor,
    setSettingStatusColor,
    setTypingUsers,
    setUiScalePercent
  ]);

  // Sync activeStoryViewer when storiesList is updated
  useEffect(() => {
    if (activeStoryViewer) {
      const updated = storiesList.find((s) => s.id === activeStoryViewer.id);
      if (updated) {
        if (updated !== activeStoryViewer) {
          setActiveStoryViewer(updated);
        }
      } else {
        setActiveStoryViewer(null);
      }
    }
  }, [storiesList, activeStoryViewer]);

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const pwd = adminClaimPassword.trim();
    if (pwd.length < 6) {
      setAdminClaimError('يجب أن تكون كلمة مرور الإدارة 6 أحرف على الأقل.');
      return;
    }
    setIsClaimingAdmin(true);
    setAdminClaimError(null);
    try {
      const apiBase =
        (import.meta.env.VITE_SERVER_URL as string)?.trim() ||
        (import.meta.env.VITE_API_URL as string)?.trim() ||
        '';
      const url = apiBase ? `${apiBase.replace(/\/+$/, '')}/api/auth/claim-admin` : '/api/auth/claim-admin';
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ password: pwd })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setAdminClaimError(json?.error || 'تعذّر تعيين كلمة مرور الإدارة.');
        setIsClaimingAdmin(false);
        return;
      }
      setNeedsAdminSetup(false);
      setAdminClaimPassword('');
      setActiveTab('member');
      setUsernameInput('admin');
      setPasswordInput(pwd);
      setIsClaimingAdmin(false);
      showToast('تم تفعيل وتأمين حساب الإدارة الأعلى (admin) بنجاح! يمكنك الدخول الآن.', 'success');
    } catch {
      setAdminClaimError('تعذّر الاتصال بالخادم لتعيين كلمة مرور الإدارة.');
      setIsClaimingAdmin(false);
    }
  };

  // Automatic Login directly into "الغرفة العامة"
  const handleLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!socket) return;

    if (!usernameInput.trim()) {
      setLoginError('يرجى إدخال اسم المستخدم');
      return;
    }

    // Reset any previous force-logout state so user can reclaim or start session
    isForcedLoggedOutRef.current = false;
    setForcedLogoutInfo(null);

    // Synchronously unlock AudioContext & Keep-Alive playback inside the user tap gesture
    // so Android Chrome / iOS Safari never block background playback after async login roundtrip.
    if (keepAlivePlayerEnabled) {
      unlockKeepAliveAudioOnGesture(buildKeepAliveMediaInfo(usernameInput.trim(), 'الغرفة العامة'));
    }

    // Auto-Await Socket Connection:
    // If the socket is still establishing its connection, wait smoothly and proceed automatically
    const activeSocket = socket;
    if (!activeSocket || !activeSocket.connected) {
      if (activeSocket) {
        activeSocket.connect();
      }
      setIsSubmitting(true);
      setLoginError(null);

      const isConnectedNow = await new Promise<boolean>((resolve) => {
        if (activeSocket?.connected) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => {
          resolve(Boolean(activeSocket?.connected));
        }, 3500);

        if (activeSocket) {
          activeSocket.once('connect', () => {
            clearTimeout(timer);
            resolve(true);
          });
        }
      });

      if (!isConnectedNow && (!activeSocket || !activeSocket.connected)) {
        if (!currentUserRef.current) {
          stopSilentAudioKeepAlive('session-end');
        }
        setLoginError('جاري الاتصال بسيرفر الدردشة... يرجى الانتظار ثوانٍ قليلة حتى يكتمل الاتصال ثم إعادة المحاولة.');
        setIsSubmitting(false);
        return;
      }
    }

    setIsSubmitting(true);
    setLoginError(null);

    const cleanupLoginListeners = () => {
      socket.off('loginSuccess', onLoginDone);
      socket.off('loginError', onLoginDone);
      socket.off('disconnect', onLoginDisconnect);
    };
    const onLoginDone = () => {
      clearTimeout(loginTimeoutTimer);
      cleanupLoginListeners();
    };
    const onLoginDisconnect = () => {
      clearTimeout(loginTimeoutTimer);
      cleanupLoginListeners();
      if (!currentUserRef.current) {
        stopSilentAudioKeepAlive('session-end');
      }
      setIsSubmitting(false);
    };
    const loginTimeoutTimer = setTimeout(() => {
      cleanupLoginListeners();
      if (!currentUserRef.current) {
        stopSilentAudioKeepAlive('session-end');
      }
      setIsSubmitting((prev) => {
        if (prev) {
          setLoginError('انتهت مهلة استجابة السيرفر. يرجى التحقق من اتصال الإنترنت وإعادة المحاولة.');
          return false;
        }
        return false;
      });
    }, 12000);

    socket.once('loginSuccess', onLoginDone);
    socket.once('loginError', onLoginDone);
    socket.once('disconnect', onLoginDisconnect);

    const defaultQuote = activeTab === 'visitor' ? 'زائر' : undefined;
    const clientFingerprint = generateDeviceFingerprint().fingerprintId;

    if (activeTab === 'member' || activeTab === 'register') {
      saveUserPrefs({ username: usernameInput.trim() });
    }

    let targetEntryRoom = 'الغرفة العامة';
    try {
      const pendingRoom = sessionStorage.getItem('hassan_admin_switch_room');
      if (pendingRoom && pendingRoom.trim()) {
        targetEntryRoom = pendingRoom.trim();
        sessionStorage.removeItem('hassan_admin_switch_room');
      } else {
        const savedRoom = loadUserPrefs().lastRoom;
        if (savedRoom && savedRoom.trim() && savedRoom.trim() !== 'خارج الغرف') {
          targetEntryRoom = savedRoom.trim();
        }
      }
    } catch {}

    socket.emit('joinRoom', {
      username: usernameInput.trim(),
      room: targetEntryRoom,
      loginType: activeTab,
      password: passwordInput,
      flag: detectedFlag,
      statusQuote: defaultQuote,
      deviceFingerprint: clientFingerprint,
      isGhost: Boolean(isGhostLogin && canUseGhostLogin),
      isIncognito: isIncognitoClient
    });
  };

  const resetLocalSessionState = useCallback(
    (clearMessages = false) => {
      cancelPendingStyleTimers();
      clearLocalSessionState(clearMessages);
      if (clearMessages) {
        roomMessagesCacheRef.current.clear();
        roomHistoryMetaHasMoreRef.current.clear();
        lastRoomSyncAtRef.current = 0;
        isPendingRestoreHistoryRef.current = false;
        forceRoomScrollBottomRef.current = false;
      }
      setUiScalePercent(DEFAULT_UI_SCALE_PERCENT);
    },
    [cancelPendingStyleTimers, setUiScalePercent]
  );

  // Exit chat room and completely clear previous conversations session (Explicit Logout)
  const handleExitChat = () => {
    isForcedLoggedOutRef.current = false;
    setForcedLogoutInfo(null);
    mainUploadAbortRef.current?.abort();
    wallUploadAbortRef.current?.abort();
    storyUploadAbortRef.current?.abort();
    setUploadProgress(null);
    setUploadStatusText('');
    setIsStoryUploading(false);
    setStoryUploadProgress(0);
    setIsCreatingStory(false);
    if (audioManager) {
      audioManager.stopSharedMusic({ destroyElement: true });
      audioManager.dropMicSlot();
      audioManager.resetForRoomSwitch();
    }
    mediaSessionManager.deactivateMedia('active-live-broadcast');
    mediaSessionManager.deactivateMedia('active-room-mic');
    mediaSessionManager.exitCallMode();
    handleStopLiveBroadcast();
    handleStopFloatingVideo();
    setIsWatchingLive(false);
    setIsBroadcastingLive(false);
    setActiveRoomLiveBroadcast(null);
    setActiveCall(null);
    setIncomingCall(null);
    earlyCallSignalsRef.current = [];
    setSelectedPmUser(null);
    setProfileTargetUser(null);
    setActiveStoryViewer(null);
    setActiveMediaViewer(null);
    setShowAccountSecurityModal(false);
    pendingMessagesQueueRef.current = [];
    setPendingOutboxCount(0);
    const exitingUsernameLower = currentUser?.username?.trim().toLowerCase() || '';
    socket?.emit('explicitLogout', {});
    fetch(`${getApiBaseUrl()}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ excludeSocketId: socket?.id || undefined })
    }).catch(() => {});
    currentUserRef.current = null;
    setCurrentUser(null);
    setWaitingRoomInfo(null);
    setRosterUsers([]);
    if (exitingUsernameLower) {
      setAllConnectedUsers((prev) => {
        const next = prev.filter((u) => u.username.trim().toLowerCase() !== exitingUsernameLower);
        setOnlineCount(next.filter((u) => u.presenceState !== 'offline').length);
        return next;
      });
      setAllRegisteredMembers((prev) =>
        prev.map((m) =>
          m.username.trim().toLowerCase() === exitingUsernameLower
            ? { ...m, isOnline: false, presenceState: 'offline', currentRoom: 'خارج الغرف', lastSeen: Date.now() }
            : m
        )
      );
    }
    stopSilentAudioKeepAlive('session-end');
    stopHeartbeatWorker();
    resetLocalSessionState(true);
    notifyTyping(false);
    setTypingUsers([]);
    setPmTypingUsers({});
    setMessages([]);
    setPrivateMessages([]);
    setUnreadPerUser({});
    fetchedPmHistoryPartnersRef.current.clear();
    roomMessagesCacheRef.current.clear();
    roomHistoryMetaHasMoreRef.current.clear();
    lastRoomSyncAtRef.current = 0;
    isPendingRestoreHistoryRef.current = false;
    forceRoomScrollBottomRef.current = false;
    setPinnedChatMessage(null);
    setPinnedMessagesMulti([]);
    setPinnedTopic('');
    setRoomPolls([]);
    setRaiseHandQueue([]);
    setWatchTogetherState(null);
    setShowWatchTogetherModal(false);
    setPasswordPromptRoom(null);
    setRoomPasswordInput('');
    setRoomPasswordError(null);
    setCriticalBroadcast(null);
    setWarningModalTarget(null);
    setCustomWarningText('');
    setActiveThreadRoot(null);
    setIgnoredUsers([]);
    setStarredMessages([]);
    setUserFriends([]);
    setDailyStreakCount(0);
    setDailyRewardClaimedToday(false);
    setPmPinnedUsers([]);
    setPmMutedUsers([]);
    setPmArchivedUsers([]);
    setUnlockedPmChats({});
    setPmUnlockedSession(false);
    setPmChatPinModal(null);
    setPmPrivacyMode('all');
    setIsPmDisabled(false);
    setPmSearchQuery('');
    setPmShowArchived(false);
    setEditingPmId(null);
    setPmReplyingTo(null);
    setPendingPmDeleteMsg(null);
    setBookmarkedWallIds([]);
    setWallActivityNotifications([]);
    setShowWallNotifsPopover(false);
    setWallFilter('all');
    setWallTagFilter('');
    setProfileVisitorsList([]);
    setProfileHighlightsMap({});
    setMyArchivedStories([]);
    setShowArchivedStoriesPanel(false);
    setMiniProfileUser(null);
    setFloatingLikeAlert(null);
    setGiftReceivedAlert(null);
    setRevealedNicksData(null);
    setLiveGiftOverlay(null);
    setLiveQuizBanner(null);
    setLiveChallengeInvite(null);
    setVipEntranceBanner(null);
    setMicTurnTimers({});
    setUnreadMentionIds([]);
    setUnreadRoomMsgCount(0);
    setFirstUnreadRoomMsgId(null);
    setChatSearchQuery('');
    setFilterOnlyMentions(false);
    setMonitorLogs([]);
    setFilterAlertsList([]);
    setFilterAlertsCount(0);
    setActiveAdminSiren(null);
    setReceivedOfficialWarning(null);
    setPendingWarningsQueue([]);
    setIsRoomSettingsModalOpen(false);
    setShowSoundModal(false);
    setShowThemesModal(false);
    setShowIdentityStudio(false);
    setShowMembershipDesignModal(false);
    setShowGamesEconomyHub(false);
    setShowAudioStudio(false);
    setShowDiagnosticsModal(false);
    setShowBroadcastModal(false);
    setShowFilterAlertsModal(false);
    setShowRevealedNicksModal(false);
    setShowBannerPickerModal(false);
    setShowProfileVisitorsModal(false);
    setShowRoomSearchModal(false);
    setShowRoomPollsModal(false);
    setShowRaiseHandModal(false);
    setShowPreFlightMicModal(false);
    setShowMobileBottomSheet(false);
    setShowExitConfirmModal(false);
    setActiveDrawer('none');
    setUsernameInput('');
    setPasswordInput('');
    setLoginError(null);
    setIsSubmitting(false);
    setCanUseGhostLogin(false);
    setIsGhostLogin(false);
    setActiveTab('member');
    showToast('تم تسجيل الخروج بنجاح وإنهاء جلستك 🧹', 'info');
  };

  const requestExitConfirmation = () => {
    setExitConfirmSource('manual');
    setShowExitConfirmModal(true);
  };

  // Admin Actions Dispatcher with Permission Checks
  const handleAdminAction = (
    action: string,
    targetUsername: string,
    value?: unknown,
    reason?: string
  ) => {
    if (!socket || !currentUser) return;

    const targetUser = rosterUsers.find((u) => u.username === targetUsername);
    const check = canActorModerate(currentUser, targetUser || null, action);
    if (!check.allowed) {
      sounds.playError();
      showToast(check.reason || 'ليست لديك الصلاحية لتنفيذ هذا الإجراء.', 'error');
      return;
    }

    if (action === 'revealNicks') {
      socket.emit('revealNicks', { targetUsername });
      return;
    }

    socket.emit('adminAction', {
      action,
      targetUsername,
      value,
      reason
    });
  };

  const {
    handleTakeMic,
    handleDropMic,
    handleOpenMusicPicker,
    handleMusicFileSelected,
    handleToggleMicMuteUnified,
    handleToggleSmartEchoIsolation,
    handleToggleLocalMusicMonitorMute,
    handleToggleSpeaker
  } = useVoiceMicController({
    socket,
    currentUser,
    currentUserRef,
    audioManager,
    audioManagerRef,
    micSlots,
    sharedMusicState,
    smartIsolationStatus,
    isBroadcastingLive,
    liveMediaStreamRef,
    takingMicRef,
    musicFileInputRef,
    activeCall,
    incomingCall,
    activeCallRef,
    incomingCallRef,
    userCanPullMic,
    openAppConfirm,
    onPullMic: (occupiedUsername) => handleAdminAction('pullMic', occupiedUsername),
    showToast,
    setPendingMicSlotForCheck,
    setShowPreFlightMicModal,
    setMicVolume,
    setSharedMusicState,
    setCurrentUser,
    setSmartIsolationStatus,
    setIsSpeakerMuted,
    setVoiceAutoplayBlocked
  });

  const {
    triggerFloatingReaction,
    canCurrentUserStartLive,
    handleWatchLiveBroadcast,
    handleStartLiveBroadcast,
    handleStopLiveBroadcast,
    handleToggleLiveCamera,
    handleToggleLiveMic,
    handleFlipLiveCamera,
    handleToggleLiveScreenShare,
    handleSendLiveReaction
  } = useLiveBroadcastController({
    socket,
    currentUser,
    currentUserRef,
    activeRoomLiveBroadcast,
    isBroadcastingLive,
    isWatchingLive,
    isLiveCameraOff,
    isLiveMicMuted,
    isLiveViewerMuted,
    isLiveScreenSharing,
    liveFacingMode,
    liveMediaStream,
    liveViewerCount,
    keepAlivePlayerEnabled,
    audioManager,
    audioManagerRef,
    liveMediaStreamRef,
    isLiveScreenSharingRef,
    liveAudioManagerRef,
    liveFrameIntervalRef,
    localLiveVideoRef,
    captureLiveVideoRef,
    liveCanvasRef,
    startingLiveRef,
    floatingVideoStateRef,
    activeCall,
    incomingCall,
    hasUserPermission,
    showToast,
    handleDropMic,
    setLiveFloatingReactions,
    setShowStartLiveConfirm,
    setLiveRemoteVideoFrame,
    setLiveRemoteVideoStream,
    setIsLiveViewerMuted,
    setLiveAudioBlocked,
    setIsWatchingLive,
    setIsBroadcastingLive,
    setIsLiveMinimized,
    setIsLiveCameraOff,
    setIsLiveMicMuted,
    setIsLiveScreenSharing,
    setLiveMediaStream,
    setLiveFacingMode
  });

  const {
    toggleStarMessage,
    speakMessage,
    handleClearLocalChat,
    handleExportChat,
    handleLeaveCurrentRoom,
    handleDeleteChatMessage,
    handleReportChatMessage,
    handleSaveEditChatMessage,
    requestRoomSwitch,
    handleConfirmRoomPassword,
    handleSendMessage,
    handleInsertFormat,
    handleReactToMessage,
    handlePinChatMessage,
    handleUnpinChatMessage,
    handleSendSticker,
    handleSendBroadcastAlert,
    insertMention,
    handlePlayToneSequence,
    handleSendAlbumFiles
  } = useRoomAndMessageActions({
    socket,
    socketRef,
    currentUser,
    audioManager,
    liveAudioManagerRef,
    liveMediaStreamRef,
    isBroadcastingLive,
    isWatchingLive,
    handleStopLiveBroadcast,
    roomComposerRef,
    messages,
    shortcuts,
    isPoetryMode,
    replyingTo,
    settingNameColor,
    settingTextColor,
    messageRetentionLimitsRef,
    passwordPromptRoom,
    roomPasswordInput,
    broadcastAlertText,
    selectedAlertSound,
    selectedPrivateSound,
    selectedMentionSound,
    testingSequence,
    mainUploadAbortRef,
    notifyTyping,
    generateClientTempId,
    emitResilientEvent,
    pruneMessagesByRoomLimit,
    openAppConfirm,
    showToast,
    starredMessages,
    setStarredMessages,
    setMessages,
    setActiveDrawer,
    setVoiceAutoplayBlocked,
    setActiveRoomLiveBroadcast,
    setLiveRemoteVideoFrame,
    setPinnedChatMessage,
    setPinnedMessagesMulti,
    setPinnedTopic,
    setRoomPolls,
    setRaiseHandQueue,
    setWatchTogetherState,
    setShowWatchTogetherModal,
    setActiveThreadRoot,
    setTypingUsers,
    setCurrentUser,
    setRosterUsers,
    setAllConnectedUsers,
    setEditingMsgId,
    setEditingMsgText,
    setPasswordPromptRoom,
    setRoomPasswordInput,
    setRoomPasswordError,
    setReplyingTo,
    setIsRecordingVoice,
    setShowEmojiPicker,
    setShowMediaPicker,
    setShowPlusMenu,
    setBroadcastAlertText,
    setShowBroadcastModal,
    setTestingSequence,
    setActivePlayingSound,
    setUploadProgress,
    setUploadStatusText
  });

  const {
    toggleIgnoreUser,
    executeDeletePrivateMessage,
    handleDeletePrivateMessage,
    handleSaveEditPrivateMessage,
    handleDeleteWallPost,
    handleSaveEditWallPost,
    handleDeleteWallComment,
    handleAddWallComment,
    dismissCurrentOfficialWarning,
    handleSendWarningReply,
    handleDownloadMedia,
    sendPrivateMessageResilient,
    sendWallPostResilient,
    handleLikeUserProfile,
    prepareHardwareForPrivateCall,
    handleStartPmCall,
    handleAcceptIncomingCall,
    handleRejectIncomingCall,
    handleEndActiveCall,
    handleFileUpload,
    handleWallMediaUpload,
    handleSearchYouTube,
    handlePostYouTubeVideo,
    handleSendWallPost,
    handleStoryFileSelect,
    handlePublishStory
  } = useCallAndSocialActions({
    socket,
    socketRef,
    currentUser,
    selectedPmUser,
    privateMessages,
    allConnectedUsersRef,
    rosterUsersRef,
    messageRetentionLimitsRef,
    userLikeCooldownsRef,
    audioManager,
    isBroadcastingLive,
    isWatchingLive,
    liveMediaStreamRef,
    activeCall,
    incomingCall,
    activeCallRef,
    incomingCallRef,
    earlyCallSignalsRef,
    receivedOfficialWarning,
    pendingWarningsQueue,
    warningReplyInput,
    shortcuts,
    wallTextInput,
    wallTab,
    ytSearchQuery,
    storyMediaUrl,
    storyMediaType,
    storyCaption,
    mainUploadAbortRef,
    wallUploadAbortRef,
    storyUploadAbortRef,
    handleDropMic,
    handleStopLiveBroadcast,
    preloadPrivateCallOverlay,
    persistPrivateMessagesSession,
    generateClientTempId,
    emitResilientEvent,
    showToast,
    ignoredUsers,
    setIgnoredUsers,
    setPrivateMessages,
    setPendingPmDeleteMsg,
    setEditingPmId,
    setEditingPmText,
    setWallPosts,
    setEditingWallPostId,
    setEditingWallPostText,
    setWallCommentInput,
    setPendingWarningsQueue,
    setReceivedOfficialWarning,
    setWarningReplyInput,
    setActiveCall,
    setIncomingCall,
    setUploadProgress,
    setUploadStatusText,
    setIsWallUploading,
    setWallUploadProgress,
    setWallTextInput,
    setIsYtSearching,
    setYtSearchError,
    setYtSearchResults,
    setShowYouTubeSearchModal,
    setIsStoryUploading,
    setStoryUploadProgress,
    setStoryMediaUrl,
    setStoryMediaType,
    setIsCreatingStory,
    setStoryCaption
  });

  useEffect(() => {
    prepareHardwareForPrivateCallRef.current = prepareHardwareForPrivateCall;
  }, [prepareHardwareForPrivateCall]);

  // Open Profile Modal for any user (Screenshots 10 & 11)
  const openUserProfile = (user: User) => {
    const cleanTarget = user.username.trim().toLowerCase();
    const isMe = Boolean(currentUser && user.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase());
    const liveConnected = allConnectedUsers.find((u) => u.username.trim().toLowerCase() === cleanTarget);
    const regMatch = allRegisteredMembers.find((m) => m.username.trim().toLowerCase() === cleanTarget);
    const baseUser = liveConnected ? { ...user, ...liveConnected } : user;
    const mergedRoyal = Boolean(
      liveConnected?.royalEntryEnabled ??
        user.royalEntryEnabled ??
        regMatch?.royalEntryEnabled ??
        (isMe ? currentUser?.royalEntryEnabled : false)
    );
    const targetUser: User = isMe && currentUser
      ? { ...baseUser, ...currentUser, room: currentUser.room, royalEntryEnabled: mergedRoyal }
      : { ...baseUser, royalEntryEnabled: mergedRoyal };
    setProfileTargetUser(targetUser);
    setProfileEditName(targetUser.displayName || targetUser.username);
    setProfileEditLikes(String(targetUser.likes));
    setProfileEditQuote(targetUser.statusQuote || '');
    setProfileEditPoints(String(targetUser.points ?? 0));
    setProfileEditRole(targetUser.role || 'member');
    setProfileMoveRoom((targetUser.room && targetUser.room !== 'خارج الغرف') ? targetUser.room : (roomsList[0]?.id || 'الغرفة العامة'));
    setActiveDrawer('profile');
    if (isMe && currentUser && currentUser.role !== 'guest') {
      if (archivedStoriesTimerRef.current) {
        clearTimeout(archivedStoriesTimerRef.current);
        archivedStoriesTimerRef.current = null;
      }
      if (isWeakNetwork) {
        archivedStoriesTimerRef.current = setTimeout(() => {
          archivedStoriesTimerRef.current = null;
          if (socket?.connected) {
            socket.emit('getArchivedStories');
          }
        }, 280);
      } else if (socket?.connected) {
        socket.emit('getArchivedStories');
      }
    }
    if (currentUser && targetUser.username !== currentUser.username) {
      socket?.emit('recordProfileVisit', { targetUsername: targetUser.username });
    }
  };

  const selfLookupUsername = currentUser?.username;
  const selfLookupNameBannerUrl = currentUser?.nameBannerUrl;
  const selfLookupAvatarUrl = currentUser?.avatarUrl;
  const selfLookupDisplayName = currentUser?.displayName;
  const selfLookupGiftBadges = currentUser?.giftBadges;
  const selfLookupFlagNumber = currentUser?.flagNumber;
  const selfLookupNameColor = currentUser?.nameColor;
  const selfLookupTextColor = currentUser?.textColor;
  const selfLookupNameGradient = currentUser?.nameGradient;

  // Single-pass consolidated O(1) indexed maps for instant user lookups (prevents redundant loops across roster/messages)
  const userLookupIndex = useMemo(
    () =>
      buildUserLookupIndex(
        allRegisteredMembers,
        allConnectedUsers,
        rosterUsers,
        selfLookupUsername,
        selfLookupNameBannerUrl,
        selfLookupAvatarUrl,
        selfLookupDisplayName,
        selfLookupGiftBadges,
        selfLookupFlagNumber,
        selfLookupNameColor,
        selfLookupTextColor,
        selfLookupNameGradient
      ),
    [
      allRegisteredMembers,
      allConnectedUsers,
      rosterUsers,
      selfLookupUsername,
      selfLookupNameBannerUrl,
      selfLookupAvatarUrl,
      selfLookupDisplayName,
      selfLookupGiftBadges,
      selfLookupFlagNumber,
      selfLookupNameColor,
      selfLookupTextColor,
      selfLookupNameGradient
    ]
  );

  const userBannerMap = userLookupIndex.bannerMap;
  const userAvatarMap = userLookupIndex.avatarMap;
  const userDisplayNameMap = userLookupIndex.displayNameMap;
  const userGiftBadgesMap = userLookupIndex.giftBadgesMap;
  const userFlagNumberMap = userLookupIndex.flagNumberMap;
  const userStyleMap = userLookupIndex.styleMap;

  // Helper to resolve a member's banner anywhere across the app (O(1) instant lookup)
  const getUserBanner = useCallback(
    (username?: string, fallbackUrl?: string): string | undefined => {
      const cleanFallback = fallbackUrl?.trim() || undefined;
      if (!username) return cleanFallback;
      const clean = username.trim().toLowerCase();
      const found = userBannerMap.get(clean)?.trim();
      return found || cleanFallback;
    },
    [userBannerMap]
  );

  // Helper to resolve a member's decorative display name when no banner is set (O(1) instant lookup)
  const getUserDisplayName = useCallback(
    (username?: string, fallbackDisplayName?: string): string => {
      if (!username) return fallbackDisplayName || '';
      const clean = username.trim().toLowerCase();
      return userDisplayNameMap.get(clean) || fallbackDisplayName || username;
    },
    [userDisplayNameMap]
  );

  // Helper to resolve a member's avatar photo anywhere across the app (100x100 Cloudinary resize)
  const getUserAvatar = useCallback(
    (username?: string, fallbackUrl?: string): string => {
      const cleanFallback = fallbackUrl?.trim();
      const mapped = username ? userAvatarMap.get(username.trim().toLowerCase())?.trim() : undefined;
      const raw = mapped || cleanFallback || falconIcon;
      return optimizeCloudinaryImageUrl(raw, { isAvatar: true }) || raw;
    },
    [userAvatarMap]
  );

  const getUserFlagNumber = useCallback(
    (username?: string, explicitNum?: number): number | undefined => {
      if (typeof explicitNum === 'number' && explicitNum > 0) return explicitNum;
      if (!username) return undefined;
      return userFlagNumberMap.get(username.trim().toLowerCase());
    },
    [userFlagNumberMap]
  );

  const getUserStyle = useCallback(
    (username?: string): { nameColor?: string; textColor?: string; nameGradient?: string } | undefined => {
      if (!username) return undefined;
      return userStyleMap.get(username.trim().toLowerCase());
    },
    [userStyleMap]
  );

  // Memoized active PM thread messages (computed in single pass only when PM drawer is open)
  const activePmTargetLower = (selectedPmUser?.username || '').trim().toLowerCase();
  const activeSelfUsernameLower = (currentUser?.username || '').trim().toLowerCase();
  const activePmThreadMessages = useMemo(() => {
    if (activeDrawer !== 'pm' || !activePmTargetLower || !activeSelfUsernameLower) return [];
    const list = Array.isArray(privateMessages) ? privateMessages : [];
    return list.filter((pm) => {
      if (!pm || !pm.fromUsername || !pm.toUsername) return false;
      const fromL = pm.fromUsername.trim().toLowerCase();
      const toL = pm.toUsername.trim().toLowerCase();
      return (
        (fromL === activePmTargetLower && toL === activeSelfUsernameLower) ||
        (fromL === activeSelfUsernameLower && toL === activePmTargetLower)
      );
    });
  }, [activeDrawer, activePmTargetLower, activeSelfUsernameLower, privateMessages]);

  const handlePmContainerReady = useCallback(() => {
    setPmMountTick((t) => t + 1);
  }, []);

  const handlePmContainerScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const currentTop = el.scrollTop;
    const scrolledUpByUser = currentTop < prevPmScrollTopRef.current - 4;
    prevPmScrollTopRef.current = currentTop;
    prevPmScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    const near = el.scrollHeight - currentTop - el.clientHeight < 140;
    if (!near && !scrolledUpByUser && Date.now() < pmPinLockUntilRef.current) {
      el.scrollTop = el.scrollHeight;
      prevPmScrollTopRef.current = el.scrollTop;
      isPmNearBottomRef.current = true;
      return;
    }
    if (scrolledUpByUser) {
      pmPinLockUntilRef.current = 0;
    }
    isPmNearBottomRef.current = near;
  }, []);

  const handlePmInputFocusScroll = useCallback(() => {
    window.scrollTo(0, 0);
    if (isPmNearBottomRef.current) {
      scrollPmToBottomRef.current(true);
      setTimeout(() => {
        if (isPmNearBottomRef.current) scrollPmToBottomRef.current(true);
      }, 60);
      setTimeout(() => {
        if (isPmNearBottomRef.current) scrollPmToBottomRef.current(true);
      }, 200);
    }
  }, []);

  const getIsPmNearBottom = useCallback(() => isPmNearBottomRef.current, []);

  // Observe PM non-virtualized container & inner stream resizes (media/sticker/banner load, split/full, keyboard)
  const hasSelectedPmUserForObserver = Boolean(selectedPmUser);
  useEffect(() => {
    if (activeDrawer !== 'pm' || !hasSelectedPmUserForObserver || activePmThreadMessages.length > 50) return;
    if (typeof ResizeObserver === 'undefined') return;
    const containerEl = pmChatContainerRef.current;
    const contentEl = pmScrollContentRef.current;
    if (!containerEl && !contentEl) return;

    const ro = new ResizeObserver(() => {
      if (isPrependingPmRef.current) return;
      if (!isPmNearBottomRef.current && Date.now() >= pmPinLockUntilRef.current) return;
      const el = pmChatContainerRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
      prevPmScrollTopRef.current = el.scrollTop;
      prevPmScrollStateRef.current.prevScrollHeight = el.scrollHeight;
    });

    if (containerEl) ro.observe(containerEl);
    if (contentEl) ro.observe(contentEl);
    return () => ro.disconnect();
  }, [
    activeDrawer,
    hasSelectedPmUserForObserver,
    selectedPmUser?.username,
    pmWindowMode,
    pmUnlockedSession,
    unlockedPmChats,
    pmMountTick,
    activePmThreadMessages.length
  ]);

  // Smart PM scroll anchoring (non-virtualized path <= 50 messages; > 50 uses VirtualizedSimpleList internal scroll anchoring)
  useLayoutEffect(() => {
    const partnerLower = (selectedPmUser?.username || '').trim().toLowerCase();
    const drawerOpen = activeDrawer === 'pm' && Boolean(partnerLower);
    const len = activePmThreadMessages.length;
    const firstMsg = len > 0 ? activePmThreadMessages[0] : undefined;
    const lastMsg = len > 0 ? activePmThreadMessages[len - 1] : undefined;
    const firstKey = firstMsg ? firstMsg.clientTempId || firstMsg.id || '0' : undefined;
    const lastKey = lastMsg ? lastMsg.clientTempId || lastMsg.id || String(len - 1) : undefined;
    const prev = prevPmScrollStateRef.current;

    if (!drawerOpen) {
      prevPmScrollStateRef.current = {
        partner: '',
        drawerOpen: false,
        mode: pmWindowMode,
        hadEl: false,
        len: 0,
        prevScrollHeight: 0
      };
      return;
    }

    if (len > 50) {
      prevPmScrollStateRef.current = {
        partner: partnerLower,
        drawerOpen: true,
        mode: pmWindowMode,
        hadEl: false,
        len,
        firstKey,
        lastKey,
        prevScrollHeight: 0
      };
      return;
    }

    const el = pmChatContainerRef.current;
    if (!el) {
      prevPmScrollStateRef.current = {
        partner: prev.partner,
        drawerOpen: prev.drawerOpen,
        mode: prev.mode,
        hadEl: false,
        len,
        firstKey,
        lastKey,
        prevScrollHeight: 0
      };
      return;
    }

    const partnerChanged = partnerLower !== prev.partner || !prev.drawerOpen;
    const containerJustMounted = !prev.hadEl || prev.mode !== pmWindowMode;
    const prepended =
      !partnerChanged &&
      !containerJustMounted &&
      len > prev.len &&
      firstKey !== prev.firstKey &&
      lastKey === prev.lastKey;
    const appendedAtTail =
      !partnerChanged &&
      !prepended &&
      len > 0 &&
      lastKey !== prev.lastKey &&
      (len >= prev.len || firstKey !== prev.firstKey);
    const lastMsgIsSelf = Boolean(
      lastMsg &&
        currentUser?.username &&
        lastMsg.fromUsername?.trim().toLowerCase() === currentUser.username.trim().toLowerCase()
    );

    if (prepended) {
      isPrependingPmRef.current = true;
      const currentScrollHeight = el.scrollHeight;
      const delta = currentScrollHeight - prev.prevScrollHeight;
      if (delta > 0) {
        el.scrollTop += delta;
        prevPmScrollTopRef.current = el.scrollTop;
      }
      prevPmScrollStateRef.current = {
        partner: partnerLower,
        drawerOpen: true,
        mode: pmWindowMode,
        hadEl: true,
        len,
        firstKey,
        lastKey,
        prevScrollHeight: currentScrollHeight
      };
      requestAnimationFrame(() => {
        isPrependingPmRef.current = false;
      });
      return;
    }

    const currentScrollHeight = el.scrollHeight;
    let rafId: number | null = null;
    if (
      partnerChanged ||
      (containerJustMounted && isPmNearBottomRef.current) ||
      (appendedAtTail && (lastMsgIsSelf || isPmNearBottomRef.current))
    ) {
      pmPinLockUntilRef.current = Date.now() + 450;
      isPmNearBottomRef.current = true;
      el.scrollTop = currentScrollHeight;
      prevPmScrollTopRef.current = el.scrollTop;
      rafId = requestAnimationFrame(() => {
        const container = pmChatContainerRef.current;
        if (container && (isPmNearBottomRef.current || Date.now() < pmPinLockUntilRef.current)) {
          container.scrollTop = container.scrollHeight;
          prevPmScrollTopRef.current = container.scrollTop;
          prevPmScrollStateRef.current.prevScrollHeight = container.scrollHeight;
        }
      });
    }

    prevPmScrollStateRef.current = {
      partner: partnerLower,
      drawerOpen: true,
      mode: pmWindowMode,
      hadEl: true,
      len,
      firstKey,
      lastKey,
      prevScrollHeight: currentScrollHeight
    };

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [
    activePmThreadMessages,
    selectedPmUser?.username,
    activeDrawer,
    currentUser?.username,
    pmWindowMode,
    pmUnlockedSession,
    unlockedPmChats,
    pmMountTick
  ]);

  // Memoized roster drawer lists with O(1) Set membership checks (computed only when drawer is open)
  const rosterDrawerLists = useMemo(() => {
    if (activeDrawer !== 'users' || !currentUser) {
      return {
        isCurrentUserOutside: true,
        currentRoomUsers: [] as User[],
        otherConnectedUsers: [] as User[],
        offlineMembers: [] as typeof allRegisteredMembers
      };
    }

    const searchLower = searchUserQuery.trim().toLowerCase();
    const myLower = currentUser.username.trim().toLowerCase();
    const matchesSearchQuery = (entry: {
      username: string;
      displayName?: string;
      statusQuote?: string;
      room?: string;
    }) => {
      if (!searchLower) return true;
      const uname = entry.username.trim().toLowerCase();
      const dname = getUserDisplayName(entry.username, entry.displayName).trim().toLowerCase();
      const quote = (entry.statusQuote || '').trim().toLowerCase();
      const rm = (entry.room || '').trim().toLowerCase();
      return (
        uname.includes(searchLower) ||
        dname.includes(searchLower) ||
        quote.includes(searchLower) ||
        rm.includes(searchLower)
      );
    };

    const sortByRole = <T extends { role?: string; username: string }>(users: T[]) =>
      [...users].sort((a, b) => {
        const roleDifference = getRoleLevel(b.role) - getRoleLevel(a.role);
        return roleDifference || a.username.localeCompare(b.username, 'ar');
      });

    const isCurrentUserOutside =
      !currentUser.room || currentUser.room === 'خارج الغرف' || currentUser.room.trim() === '';

    const currentRoomUsers = isCurrentUserOutside
      ? []
      : sortByRole(
          rosterUsers.filter(
            (u) => (u.presenceState !== 'offline' || Boolean(u.isBot)) && canViewerSeeUser(u) && matchesSearchQuery(u)
          )
        );

    const currentRoomUserSet = new Set<string>();
    for (let i = 0; i < currentRoomUsers.length; i++) {
      currentRoomUserSet.add(currentRoomUsers[i].username.trim().toLowerCase());
    }

    let hasSelfInConnected = false;
    for (let i = 0; i < allConnectedUsers.length; i++) {
      if (allConnectedUsers[i].username.trim().toLowerCase() === myLower) {
        hasSelfInConnected = true;
        break;
      }
    }

    const baseAllConnected: User[] = hasSelfInConnected
      ? allConnectedUsers
      : [
          {
            ...currentUser,
            room: currentUser.room || 'خارج الغرف',
            presenceState: currentUser.presenceState || 'online'
          },
          ...allConnectedUsers
        ];

    const seenOtherUsernames = new Set<string>();
    const otherFiltered: User[] = [];
    for (let i = 0; i < baseAllConnected.length; i++) {
      const u = baseAllConnected[i];
      const lowerName = u.username.trim().toLowerCase();
      if (!canViewerSeeUser(u)) continue;
      if (!isCurrentUserOutside && currentRoomUserSet.has(lowerName)) continue;
      if (u.presenceState === 'offline' && !u.isBot) continue;
      if (seenOtherUsernames.has(lowerName)) continue;
      seenOtherUsernames.add(lowerName);
      if (!matchesSearchQuery(u)) continue;
      otherFiltered.push(u);
    }

    const presenceRank = (presence?: User['presenceState']) =>
      presence === 'online' ? 2 : presence === 'away' ? 1 : 0;

    const otherConnectedUsers = otherFiltered.sort((a, b) => {
      if (isCurrentUserOutside) {
        const isASelf = a.username.trim().toLowerCase() === myLower;
        const isBSelf = b.username.trim().toLowerCase() === myLower;
        if (isASelf && !isBSelf) return -1;
        if (!isASelf && isBSelf) return 1;
      }
      return (
        presenceRank(b.presenceState) - presenceRank(a.presenceState) ||
        getRoleLevel(b.role) - getRoleLevel(a.role) ||
        a.username.localeCompare(b.username, 'ar')
      );
    });

    const offlineMembers = sortByRole(
      allRegisteredMembers.filter((m) => {
        if (m.isOnline || !canViewerSeeUser(m)) return false;
        const lowerName = m.username.trim().toLowerCase();
        if (lowerName === myLower) return false;
        if (currentRoomUserSet.has(lowerName) || seenOtherUsernames.has(lowerName)) return false;
        return matchesSearchQuery({
          username: m.username,
          displayName: m.displayName,
          statusQuote: m.statusQuote,
          room: m.currentRoom
        });
      })
    );

    return {
      isCurrentUserOutside,
      currentRoomUsers,
      otherConnectedUsers,
      offlineMembers
    };
  }, [
    activeDrawer,
    currentUser,
    searchUserQuery,
    rosterUsers,
    allConnectedUsers,
    allRegisteredMembers,
    canViewerSeeUser,
    getRoleLevel,
    getUserDisplayName
  ]);

  // On-demand lazy subscription for registered members list (only when users drawer or login members tab is open)
  const isLoggedInUser = Boolean(currentUser);
  useEffect(() => {
    if (!socket || !isConnected) return;
    const needsMembers = activeDrawer === 'users' || (!isLoggedInUser && loginListTab === 'members');
    if (!needsMembers) return;
    setIsLoadingRegisteredMembers(true);
    socket.emit('getRegisteredMembers', { version: regMembersVersionRef.current });
  }, [socket, isConnected, activeDrawer, isLoggedInUser, loginListTab]);

  // Keep recentLogins synced whenever returning to or viewing the login screen
  useEffect(() => {
    if (!socket || !isConnected || isLoggedInUser) return;
    socket.emit('getRecentLogins');
  }, [socket, isConnected, isLoggedInUser]);

  // Open profile modal by username directly (O(1) map lookup)
  const openUserProfileByName = (username: string) => {
    if (!username) return;
    const clean = username.trim().toLowerCase();
    if (currentUser && currentUser.username.trim().toLowerCase() === clean) {
      openUserProfile(currentUser);
      return;
    }
    const inRoster = userLookupIndex.rosterByLowerMap.get(clean);
    if (inRoster) {
      openUserProfile(inRoster);
      return;
    }
    const inAll = userLookupIndex.connectedByLowerMap.get(clean);
    if (inAll) {
      openUserProfile(inAll);
      return;
    }
    const inReg = userLookupIndex.regMemberMap.get(clean);
    if (inReg) {
      const simUser: User = {
        id: `reg-${inReg.username}`,
        username: inReg.username,
        displayName: inReg.displayName || inReg.username,
        room: inReg.currentRoom || 'خارج الغرف',
        avatarSeed: inReg.username,
        avatarUrl: inReg.avatarUrl,
        avatarFrame: inReg.avatarFrame,
        memberBg: inReg.memberBg,
        memberBgAspect: inReg.memberBgAspect,
        profileBg: inReg.profileBg,
        nameBannerUrl: inReg.nameBannerUrl,
        statusQuote: inReg.statusQuote || '',
        statusColor: inReg.statusColor,
        flag: inReg.flag || '🇸🇦',
        flagNumber: inReg.flagNumber,
        role: inReg.role || 'member',
        likes: inReg.likes || 0,
        points: inReg.points || 0,
        giftBadges: inReg.giftBadges || [],
        royalEntryEnabled: Boolean(inReg.royalEntryEnabled),
        isVoice: false,
        micSlot: null,
        isMuted: false,
        isTextMuted: false,
        isSpeaking: false,
        joinedAt: Date.now()
      };
      openUserProfile(simUser);
      return;
    }
    const fallbackUser: User = {
      id: `sim-${username}`,
      username: username,
      room: 'الغرفة العامة',
      avatarSeed: username,
      avatarUrl: undefined,
      nameBannerUrl: getUserBanner(username),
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
    openUserProfile(fallbackUser);
  };

  // Stable callback ref bridge so React.memo message rows never re-render when unrelated UI state changes
  interface RowHandlersBridge {
    openUserProfileByName: (username: string) => void;
    handleReactToMessage: (messageId: string, emoji: string) => void;
    handleDeleteChatMessage: (messageId: string) => void;
    handleReportChatMessage: (msg: Message) => void;
    handleSaveEditChatMessage: (messageId: string, newText: string) => void;
    handlePinChatMessage: (messageId: string) => void;
    toggleStarMessage: (msg: {
      id: string;
      username: string;
      displayName?: string;
      text: string;
      time: string;
      mediaUrl?: string;
      voiceNote?: unknown;
    }) => void;
    speakMessage: (text: string) => void;
    handleDeletePrivateMessage: (messageId: string) => void;
    handleSaveEditPrivateMessage: (messageId: string, newText: string) => void;
    showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
    currentUser: User | null;
    rosterUsers: User[];
    editingMsgId: string | null;
    editingPmId: string | null;
  }
  const rowHandlersRef = useRef<RowHandlersBridge>({
    openUserProfileByName,
    handleReactToMessage,
    handleDeleteChatMessage,
    handleReportChatMessage,
    handleSaveEditChatMessage,
    handlePinChatMessage,
    toggleStarMessage,
    speakMessage,
    handleDeletePrivateMessage,
    handleSaveEditPrivateMessage,
    showToast,
    currentUser,
    rosterUsers,
    editingMsgId,
    editingPmId
  });
  rowHandlersRef.current = {
    openUserProfileByName,
    handleReactToMessage,
    handleDeleteChatMessage,
    handleReportChatMessage,
    handleSaveEditChatMessage,
    handlePinChatMessage,
    toggleStarMessage,
    speakMessage,
    handleDeletePrivateMessage,
    handleSaveEditPrivateMessage,
    showToast,
    currentUser,
    rosterUsers,
    editingMsgId,
    editingPmId
  };

  const handleRowOpenUserProfileByName = useCallback((username: string) => {
    rowHandlersRef.current.openUserProfileByName(username);
  }, []);

  const handleRowToggleMenu = useCallback((msgId: string) => {
    setActiveMsgMenuId((prev) => (prev === msgId ? null : msgId));
  }, []);

  const handleRowCloseMenu = useCallback(() => {
    setActiveMsgMenuId(null);
  }, []);

  const handleRowReact = useCallback((msgId: string, emoji: string) => {
    rowHandlersRef.current.handleReactToMessage(msgId, emoji);
  }, []);

  const handleRowReply = useCallback((msg: Message) => {
    setReplyingTo({
      id: msg.id,
      username: msg.username,
      text: msg.text || (msg.voiceNote ? 'تسجيل مقطع صوتي 🎙️' : 'مرفق وسائط 📸'),
      mediaUrl: msg.mediaUrl
    });
    roomComposerRef.current?.focus();
    rowHandlersRef.current.showToast(`الرد على @${msg.username} ↩️`, 'info');
  }, []);

  const handleRowCopy = useCallback((textToCopy: string) => {
    navigator.clipboard
      ?.writeText(textToCopy)
      .then(() => rowHandlersRef.current.showToast('تم نسخ المحتوى بنجاح ✔️', 'info'))
      .catch(() => rowHandlersRef.current.showToast('تعذر النسخ التلقائي للحافظة', 'error'));
  }, []);

  const handleRowSpeak = useCallback((text: string) => {
    rowHandlersRef.current.speakMessage(text);
  }, []);

  const handleRowToggleStar = useCallback((msg: Message) => {
    rowHandlersRef.current.toggleStarMessage(msg);
  }, []);

  const handleRowOpenPm = useCallback((msg: Message) => {
    const cu: User | null = rowHandlersRef.current.currentUser;
    const roster: User[] = rowHandlersRef.current.rosterUsers || [];
    const target = roster.find((u) => u.username === msg.username);
    if (target) {
      setSelectedPmUser(target);
      setActiveDrawer('pm');
    } else if (cu) {
      setSelectedPmUser({
        id: msg.username,
        username: msg.username,
        room: cu.room,
        avatarSeed: msg.username,
        avatarUrl: msg.avatarUrl,
        statusQuote: '',
        flag: msg.flag || '🇸🇦',
        role: 'member',
        likes: 0,
        points: 0,
        isVoice: false,
        micSlot: null,
        isMuted: false,
        isTextMuted: false,
        isSpeaking: false
      });
      setActiveDrawer('pm');
    }
  }, []);

  const handleRowStartEdit = useCallback((msg: Message) => {
    const curId = rowHandlersRef.current.editingMsgId;
    setEditingMsgId(curId === msg.id ? null : msg.id);
    setEditingMsgText(msg.text);
  }, []);

  const handleRowCancelEdit = useCallback(() => {
    setEditingMsgId(null);
  }, []);

  const handleRowSaveEdit = useCallback((msgId: string, newText: string) => {
    rowHandlersRef.current.handleSaveEditChatMessage(msgId, newText);
  }, []);

  const handleRowPin = useCallback((msgId: string) => {
    rowHandlersRef.current.handlePinChatMessage(msgId);
  }, []);

  const handleRowDelete = useCallback((msgId: string) => {
    rowHandlersRef.current.handleDeleteChatMessage(msgId);
  }, []);

  const handleRowReport = useCallback((msg: Message) => {
    rowHandlersRef.current.handleReportChatMessage(msg);
  }, []);

  const handleRowOpenMedia = useCallback(
    (viewer: { url: string; type: 'image' | 'video'; title: string }) => {
      setActiveMediaViewer(viewer);
    },
    []
  );

  const handlePmRowReply = useCallback((pm: PrivateMessage) => {
    setPmReplyingTo({
      id: pm.id,
      username: pm.fromUsername,
      text: pm.text || (pm.voiceNote ? 'تسجيل صوتي 🎙️' : 'وسائط مرفقة 📸')
    });
  }, []);

  const handlePmRowStartEdit = useCallback((pm: PrivateMessage) => {
    const curId = rowHandlersRef.current.editingPmId;
    setEditingPmId(curId === pm.id ? null : pm.id);
    setEditingPmText(pm.text);
  }, []);

  const handlePmRowCancelEdit = useCallback(() => {
    setEditingPmId(null);
  }, []);

  const handlePmRowSaveEdit = useCallback((pmId: string, newText: string) => {
    rowHandlersRef.current.handleSaveEditPrivateMessage(pmId, newText);
  }, []);

  const handlePmRowDelete = useCallback((pmId: string) => {
    rowHandlersRef.current.handleDeletePrivateMessage(pmId);
  }, []);

  const handleRowOpenThread = useCallback((msg: Message) => {
    setActiveThreadRoot(msg);
  }, []);

  const handleRowClickHashtag = useCallback((tag: string) => {
    setWallTagFilter(tag);
    setActiveDrawer('wall');
  }, []);

  const handleRowQuickWelcomeGreet = useCallback((memberName: string) => {
    if (!socketRef.current?.connected) {
      showToast('الاتصال بالخادم غير متاح حالياً لإرسال الترحيب.', 'error');
      return;
    }
    socketRef.current.emit('chatMessage', { text: `يا هلا وغلا بـ @${memberName}، نورت الغرفة 🌹` });
  }, [showToast]);

  const handleRowOpenGamesHub = useCallback(() => {
    setGamesHubInitialTab('quiz');
    setShowGamesEconomyHub(true);
  }, []);

  const handleDismissForcedLogout = useCallback(() => {
    setForcedLogoutInfo(null);
    isForcedLoggedOutRef.current = false;
  }, []);

  const jumpToMessageById = useCallback((msgId: string) => {
    const highlightEl = (el: HTMLElement) => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-amber-400');
      window.setTimeout(() => el.classList.remove('ring-2', 'ring-amber-400'), 1800);
    };
    const el = document.getElementById(`msg-${msgId}`);
    if (el) {
      highlightEl(el);
      return;
    }
    const targetIdx = displayRoomMessages.findIndex((m) => m.id === msgId);
    if (targetIdx !== -1 && isRoomVirtualized) {
      roomVirtualizer.scrollToIndex(targetIdx, { align: 'center' });
      window.setTimeout(() => {
        const mounted = document.getElementById(`msg-${msgId}`);
        if (mounted) highlightEl(mounted);
      }, 90);
    } else {
      showToast('الرسالة غير ظاهرة في السجل الحالي — جرب تحميل رسائل أقدم', 'info');
    }
  }, [displayRoomMessages, isRoomVirtualized, roomVirtualizer, showToast]);

  const handleToggleBatterySaver = useCallback(() => {
    setBatterySaver((prev) => {
      const next = !prev;
      socketRef.current?.emit('updateUserPreferences', { batterySaver: next });
      showToast(next ? 'تم تفعيل وضع توفير البطارية 🔋' : 'تم إيقاف وضع توفير البطارية', 'info');
      return next;
    });
  }, [showToast]);

  const handleToggleEntranceEffect = useCallback(() => {
    setEntranceEffectEnabled((prev) => {
      const next = !prev;
      saveUserPrefs({ entranceEffectEnabled: next });
      socketRef.current?.emit('updateUserPreferences', { entranceEffectEnabled: next });
      showToast(next ? 'تم تفعيل تأثيرات الدخوليات الملكية 👑' : 'تم إيقاف تأثيرات الدخوليات الملكية', 'info');
      return next;
    });
  }, [showToast]);

  const handleToggleLiveGiftOverlay = useCallback(() => {
    setLiveGiftOverlayEnabled((prev) => {
      const next = !prev;
      saveUserPrefs({ liveGiftOverlayEnabled: next });
      socketRef.current?.emit('updateUserPreferences', { liveGiftOverlayEnabled: next });
      if (!next) setLiveGiftOverlay(null);
      showToast(next ? 'تم تفعيل تأثير الهدايا الحية داخل الغرفة 🎁' : 'تم إيقاف تأثير الهدايا الحية داخل الغرفة', 'info');
      return next;
    });
  }, [showToast]);

  const swipeNavHandlers = useSwipeNavigation({
    onSwipeLeft: () => {
      if (currentUser && activeDrawer === 'none') setActiveDrawer('rooms');
    },
    onSwipeRight: () => {
      if (currentUser && activeDrawer === 'none') setActiveDrawer('users');
    }
  });

  useEffect(() => {
    if (!isWeakNetwork) {
      setBannersReady(true);
      return;
    }
    setBannersReady(false);
    const timer = window.setTimeout(() => setBannersReady(true), 550);
    return () => window.clearTimeout(timer);
  }, [isWeakNetwork, currentUser?.room, activeDrawer]);

  useEffect(() => {
    if (activeDrawer === 'profile' && profileTargetUser?.username && socket) {
      if (!isWeakNetwork) {
        socket.emit('getStoryHighlights', { username: profileTargetUser.username });
        return;
      }
      const targetName = profileTargetUser.username;
      const timer = window.setTimeout(() => {
        socket.emit('getStoryHighlights', { username: targetName });
      }, 280);
      return () => window.clearTimeout(timer);
    }
  }, [activeDrawer, profileTargetUser?.username, socket, isWeakNetwork]);

  useEffect(() => {
    const roomLower = (currentUser?.room || '').trim().toLowerCase();
    if (messageRetentionLimitsRef.current?.ephemeralRoomsMode !== false) {
      setHasMoreOlderRoomMsgs(false);
    } else {
      const cached = roomLower ? roomMessagesCacheRef.current.get(roomLower) : undefined;
      if (cached) {
        setHasMoreOlderRoomMsgs(cached.hasMore);
      } else if (roomLower && roomHistoryMetaHasMoreRef.current.has(roomLower)) {
        setHasMoreOlderRoomMsgs(Boolean(roomHistoryMetaHasMoreRef.current.get(roomLower)));
      } else {
        setHasMoreOlderRoomMsgs(false);
      }
    }
    setPinnedMessagesMulti([]);
    setRoomPolls([]);
    setRaiseHandQueue([]);
    setWatchTogetherState(null);
    setShowWatchTogetherModal(false);
    setWatchTogetherFolded(false);
    lastWatchVideoKeyRef.current = '';
  }, [currentUser?.room]);

  useEscapeKey(Boolean(passwordPromptRoom), () => {
    setPasswordPromptRoom(null);
    setRoomPasswordInput('');
    setRoomPasswordError(null);
  });
  useEscapeKey(Boolean(criticalBroadcast), () => setCriticalBroadcast(null));
  useEscapeKey(Boolean(receivedOfficialWarning), () => dismissCurrentOfficialWarning());
  useEscapeKey(Boolean(warningModalTarget), () => {
    setWarningModalTarget(null);
    setCustomWarningText('');
  });
  useEscapeKey(Boolean(forcedLogoutInfo?.show), () => {
    setForcedLogoutInfo(null);
    isForcedLoggedOutRef.current = false;
  });
  useEscapeKey(Boolean(showExitConfirmModal), () => setShowExitConfirmModal(false));

  useEffect(() => {
    if (activeDrawer === 'wall' && socket && (wallFilter !== 'all' || wallTagFilter.trim())) {
      setLoadingMoreWallPosts(true);
      socket.emit('getWallPostsPage', {
        filter: wallFilter,
        tag: wallTagFilter.trim() || undefined,
        limit: isWeakNetwork ? 10 : 20
      });
    }
  }, [activeDrawer, wallFilter, wallTagFilter, socket, isWeakNetwork]);

  // Save Settings from Settings Modal (حفظ وتثبيت التعديلات على الملف الشخصي - الزخرفة تتغير فقط ويبقى الاسم الأصلي ثابتاً)
  const handleSaveSettings = () => {
    if (!socket || !currentUser) return;
    cancelPendingStyleTimers();
    const nextDisplayName = (settingName || '').trim() || currentUser.username;
    socket.emit('updateProfile', {
      displayName: nextDisplayName,
      statusQuote: settingQuote,
      avatarUrl: settingAvatar,
      flag: currentUser.flag,
      nameColor: settingNameColor,
      textColor: settingTextColor,
      statusColor: settingStatusColor,
      silent: true
    });
    socket.emit('updateUserPreferences', {
      nameColor: settingNameColor,
      textColor: settingTextColor,
      statusColor: settingStatusColor,
      uiScalePercent,
      silent: true
    });
    saveUserPrefs({
      username: currentUser.username,
      displayName: nextDisplayName,
      avatarUrl: optimizeCloudinaryImageUrl(settingAvatar, { isAvatar: true }) || settingAvatar,
      nameColor: settingNameColor || undefined,
      textColor: settingTextColor || undefined,
      statusColor: settingStatusColor || undefined,
      uiScalePercent
    });
    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            displayName: nextDisplayName,
            statusQuote: settingQuote,
            avatarUrl: settingAvatar,
            nameColor: settingNameColor || undefined,
            textColor: settingTextColor || undefined,
            statusColor: settingStatusColor || undefined,
            uiScalePercent
          }
        : null
    );
    showToast('تم حفظ الزخرفة وألوان الاسم والخط والحالة وحجم العرض بنجاح 💾', 'success');
    setActiveDrawer('none');
  };

  socketDepsRef.current = {
    keepAlivePlayerEnabled,
    triggerAnnouncementDisplay,
    flushPendingMessagesQueue,
    pruneMessagesByRoomLimit,
    persistPrivateMessagesSession,
    getRoleLevel,
    hasUserPermission,
    getRoleBadge,
    triggerRoomSkeleton,
    dismissRoomSkeleton,
    buildKeepAliveMediaInfo,
    showToast,
    triggerFloatingReaction,
    preloadPrivateCallOverlay,
    exchangeCookieGrant,
    clearLocalSessionState: resetLocalSessionState
  };

  // =========================================================================
  // VIEW 1: HOME LOGIN SCREEN (Matching Screenshot 1)
  // =========================================================================
  if (!currentUser) {
    return (
      <LoginScreen
        curTheme={curTheme}
        forcedLogoutInfo={forcedLogoutInfo}
        onDismissForcedLogout={handleDismissForcedLogout}
        toast={toast}
        showToast={showToast}
        falconAvatarIcon={falconAvatarIcon}
        falconChatBanner={falconChatBanner}
        loginBannerReady={loginBannerReady}
        pendingOutboxCount={pendingOutboxCount}
        onlineCount={onlineCount}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        usernameInput={usernameInput}
        setUsernameInput={setUsernameInput}
        passwordInput={passwordInput}
        setPasswordInput={setPasswordInput}
        loginError={loginError}
        setLoginError={setLoginError}
        isSubmitting={isSubmitting}
        handleLogin={handleLogin}
        needsAdminSetup={needsAdminSetup}
        adminClaimPassword={adminClaimPassword}
        setAdminClaimPassword={setAdminClaimPassword}
        isClaimingAdmin={isClaimingAdmin}
        adminClaimError={adminClaimError}
        setAdminClaimError={setAdminClaimError}
        handleClaimAdmin={handleClaimAdmin}
        canUseGhostLogin={canUseGhostLogin}
        isGhostLogin={isGhostLogin}
        setIsGhostLogin={setIsGhostLogin}
        notificationPermission={notificationPermission}
        setNotificationPermission={setNotificationPermission}
        loginListTab={loginListTab}
        setLoginListTab={setLoginListTab}
        allConnectedUsers={allConnectedUsers}
        allRegisteredMembers={allRegisteredMembers}
        registeredMembersCount={registeredMembersCount}
        isLoadingRegisteredMembers={isLoadingRegisteredMembers}
        recentLogins={recentLogins}
        canViewerSeeUser={canViewerSeeUser}
        isConnected={isConnected}
        marqueeTicker={serverSecurity?.marqueeTicker}
        guestsAllowed={serverSecurity?.guestsAllowed !== false}
        emergencyLockdown={Boolean(serverSecurity?.emergencyLockdown)}
        getUserAvatar={getUserAvatar}
        getUserBanner={getUserBanner}
        getUserDisplayName={getUserDisplayName}
        getUserFlagNumber={getUserFlagNumber}
        formatAppRelativeTime={formatAppRelativeTime}
      />
    );
  }

  const pmThreadProps: PmThreadSharedProps = {
    currentUser,
    selectedPmUser,
    setSelectedPmUser,
    setActiveDrawer,
    pmWindowMode,
    setPmWindowMode,
    curTheme,
    isLightTheme,
    activeWallpaper,
    bubbleStyle,
    isNightMode,
    isHighContrastMode,
    bannersReady,
    isWeakNetwork,
    falconIcon,
    socket,
    allConnectedUsers,
    rosterUsers,
    allRegisteredMembers,
    canViewerSeeUser,
    getUserBanner,
    getUserDisplayName,
    getUserAvatar,
    memberBannerScale,
    memberAvatarScale,
    openUserProfile,
    smartIsolationStatus,
    handleToggleSmartEchoIsolation,
    handleToggleMicMuteUnified,
    handleDropMic,
    setShowPmMediaVaultModal,
    setShowPmPrivacyModal,
    setPmUnlockedSession,
    setShowPmEncryptionModal,
    handleStartPmCall,
    pmPinVersion,
    unlockedPmChats,
    setPmChatPinModal,
    pmChatContainerRef,
    pmScrollContentRef,
    pmMessagesEndRef,
    pmUnlockedSession,
    onPmContainerReady: handlePmContainerReady,
    onPmContainerScroll: handlePmContainerScroll,
    onPmInputFocusScroll: handlePmInputFocusScroll,
    getIsPmNearBottom,
    onPmNearBottomChange: (near: boolean) => {
      isPmNearBottomRef.current = near;
    },
    hasMoreOlderPm,
    loadingOlderPm,
    setLoadingOlderPm,
    activePmThreadMessages,
    editingPmId,
    editingPmText,
    setEditingPmText,
    formatMessageTime,
    handleRowOpenUserProfileByName,
    handlePmRowReply,
    handlePmRowStartEdit,
    handlePmRowSaveEdit,
    handlePmRowCancelEdit,
    handlePmRowDelete,
    handleRowOpenMedia,
    pmReplyingTo,
    setPmReplyingTo,
    pmSelfDestructSeconds,
    setPmSelfDestructSeconds,
    showPmSelfDestructMenu,
    setShowPmSelfDestructMenu,
    pmTypingUsers,
    isPmRecordingVoice,
    setIsPmRecordingVoice,
    pmComposerRef,
    notifyPmTyping,
    shortcuts,
    sendPrivateMessageResilient,
    handleFileUpload,
    showPmEmojiPicker,
    setShowPmEmojiPicker,
    emblemsConfig,
    showToast
  };

  if (currentUser?.isInWaitingRoom) {
    return (
      <ModalErrorBoundary>
        <Suspense fallback={<div className="min-h-screen w-full bg-[#070b13]" />}>
          <WaitingRoomView
            currentUser={currentUser}
            waitingRoomInfo={waitingRoomInfo}
            serverSecurity={serverSecurity}
            toast={toast}
            onExitChat={handleExitChat}
          />
        </Suspense>
      </ModalErrorBoundary>
    );
  }

  // =========================================================================
  // VIEW 2: INSIDE CHAT ROOM (Screenshots 2 - 13)
  // =========================================================================
  return (
    <div
      style={{
        height: 'var(--app-height, 100dvh)',
        maxHeight: 'var(--app-height, 100dvh)',
        top: 0,
        left: 0,
        right: 0,
        bottom: 'auto'
      }}
      className="fixed inset-x-0 top-0 z-10 w-full bg-[#070b13] text-[#e2e8f0] flex flex-col items-center justify-start antialiased font-sans select-text overflow-hidden"
    >
      {/* Toast Alert */}
      {toast && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-[#2d251f] border border-amber-500 text-amber-200 rounded-lg shadow-xl text-xs font-bold animate-pulse">
          {toast.message}
        </div>
      )}

      {/* Realtime Floating Like Alert (إشعار عائم فوري يظهر عند استلام لايك بالاسم والصورة) */}
      {floatingLikeAlert && (
        <div
          onClick={() => setFloatingLikeAlert(null)}
          className="fixed top-4 left-1/2 -translate-x-1/2 z-55 max-w-sm w-[92%] sm:w-auto bg-gradient-to-r from-amber-950 via-[#231812] to-rose-950 border-2 border-amber-400 rounded-2xl shadow-2xl p-3 flex items-center gap-3 animate-in slide-in-from-top duration-300 cursor-pointer text-right"
          dir="rtl"
          title="انقر لإغلاق التنبيه"
        >
          <div className="relative shrink-0">
            <img
              src={floatingLikeAlert.fromAvatar || falconIcon}
              alt={floatingLikeAlert.fromUsername}
              className="w-11 h-11 rounded-full object-cover border-2 border-amber-400 shadow-md"
            />
            <span className="absolute -bottom-1 -left-1 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] shadow">
              ❤️
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black text-amber-300">إعجاب جديد لملفك الشخصي! ✨</span>
            </div>
            <div className="text-xs text-white font-bold truncate">
              أهدى لك <span className="text-amber-400 underline decoration-amber-500 font-black">[{floatingLikeAlert.fromUsername}]</span> لايك للملف الشخصي ❤️
            </div>
            <div className="text-[10px] text-amber-200/80 font-mono mt-0.5">
              رصيدك الحالي: {floatingLikeAlert.likes} إعجاب 👍
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setFloatingLikeAlert(null);
            }}
            className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white flex items-center justify-center text-xs shrink-0 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* 🎬 PERSISTENT FLOATING MINI-PLAYER & DRAGGABLE CAPSULE */}
      {floatingVideo && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <FloatingMediaPlayer
              floatingVideo={floatingVideo}
              floatingPos={floatingPos}
              isFloatingVideoMinimized={isFloatingVideoMinimized}
              setIsFloatingVideoMinimized={setIsFloatingVideoMinimized}
              isFloatingVideoPlaying={isFloatingVideoPlaying}
              setIsFloatingVideoPlaying={setIsFloatingVideoPlaying}
              isFloatingVideoMuted={isFloatingVideoMuted}
              setIsFloatingVideoMuted={setIsFloatingVideoMuted}
              floatingAudioBlocked={floatingAudioBlocked}
              setFloatingAudioBlocked={setFloatingAudioBlocked}
              floatingVideoError={floatingVideoError}
              setFloatingVideoError={setFloatingVideoError}
              floatingSilentVideoMode={floatingSilentVideoMode}
              floatingProgress={floatingProgress}
              setFloatingProgress={setFloatingProgress}
              wallAutoPlayNext={wallAutoPlayNext}
              setWallAutoPlayNext={setWallAutoPlayNext}
              floatingVideoRef={floatingVideoRef}
              floatingAudioRef={floatingAudioRef}
              youtubeIframeRef={youtubeIframeRef}
              floatingVideoStateRef={floatingVideoStateRef}
              isSyncingMediaRef={isSyncingMediaRef}
              suppressVisualSyncUntilRef={suppressVisualSyncUntilRef}
              isFloatingManualPauseRef={isFloatingManualPauseRef}
              floatingSilentVideoModeRef={floatingSilentVideoModeRef}
              floatingVideoFallbackTriedRef={floatingVideoFallbackTriedRef}
              handleFloatingDragStart={handleFloatingDragStart}
              handleFloatingDragMove={handleFloatingDragMove}
              handleFloatingDragEnd={handleFloatingDragEnd}
              handlePlayFloatingMedia={handlePlayFloatingMedia}
              handlePauseFloatingMedia={handlePauseFloatingMedia}
              handleTogglePiP={handleTogglePiP}
              handleStopFloatingVideo={handleStopFloatingVideo}
              playAdjacentWallMedia={playAdjacentWallMedia}
              formatMediaClock={formatMediaClock}
              onExpandVideoToLightbox={(info) => {
                setActiveMediaViewer(info);
                setFloatingVideo(null);
                setFloatingAudioBlocked(false);
              }}
              onOpenWallDrawer={() => setActiveDrawer('wall')}
              showToast={showToast}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}



      {/* Admin/Supervisor Warning Dispatch Modal */}
      {warningModalTarget && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setWarningModalTarget(null);
              setCustomWarningText('');
            }
          }}
          className="fixed inset-0 z-[9990] bg-black/70 flex items-center justify-center p-4 backdrop-blur-xs text-right animate-in fade-in duration-200"
        >
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border-2 border-amber-500 overflow-hidden text-slate-900">
            <div className="bg-[#241a12] text-amber-200 p-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                <span>إرسال تنبيه إداري لـ [{warningModalTarget.username}]</span>
              </div>
              <button
                onClick={() => {
                  setWarningModalTarget(null);
                  setCustomWarningText('');
                }}
                className="w-7 h-7 bg-red-600 hover:bg-red-700 text-white rounded font-bold flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="text-slate-600 font-bold">اختر نص تنبيه رسمي معتمد أو اكتب نصك الخاص:</div>
              <div className="space-y-1.5">
                {[
                  'يرجى احترام المتواجدين والالتزام بآداب الحديث.',
                  'ممنوع نشر الروابط والإعلانات أو الترويج في الشات.',
                  'يمنع استخدام الألفاظ غير اللائقة أو السب والقذف.',
                  'تنبيه إداري أخير: الالتزام بقواعد الشات تجنباً لتطبيق عقوبة الطرد أو الباند.'
                ].map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setCustomWarningText(preset)}
                    className="w-full text-right p-2 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-950 text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    ⚠️ {preset}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">نص التنبيه:</label>
                <textarea
                  value={customWarningText}
                  onChange={(e) => setCustomWarningText(e.target.value)}
                  placeholder="اكتب نص التنبيه المخصص هنا..."
                  rows={2}
                  className="w-full p-2 border border-slate-300 rounded-lg text-xs outline-none focus:border-amber-500 font-medium"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const textToSend = customWarningText.trim() || 'يرجى الالتزام بقوانين حسان برو واحترام المتواجدين.';
                    handleAdminAction('warn', warningModalTarget.username, textToSend);
                    setWarningModalTarget(null);
                    setCustomWarningText('');
                  }}
                  className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl shadow transition-all cursor-pointer text-xs"
                >
                  إرسال التنبيه الآن ⚠️
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWarningModalTarget(null);
                    setCustomWarningText('');
                  }}
                  className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🎵 CUSTOM AUDIO ALERTS CENTER MODAL (مركز التنبيهات الصوتية المخصصة) */}
      {showSoundModal && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <SoundAlertsModal
              onClose={() => setShowSoundModal(false)}
              soundsMuted={soundsMuted}
              setSoundsMuted={setSoundsMuted}
              testingSequence={testingSequence}
              handlePlayToneSequence={handlePlayToneSequence}
              activePlayingSound={activePlayingSound}
              setActivePlayingSound={setActivePlayingSound}
              selectedAlertSound={selectedAlertSound}
              setSelectedAlertSound={setSelectedAlertSound}
              selectedPrivateSound={selectedPrivateSound}
              setSelectedPrivateSound={setSelectedPrivateSound}
              selectedMentionSound={selectedMentionSound}
              setSelectedMentionSound={setSelectedMentionSound}
              selectedMsgSound={selectedMsgSound}
              setSelectedMsgSound={setSelectedMsgSound}
              selectedJoinSound={selectedJoinSound}
              setSelectedJoinSound={setSelectedJoinSound}
              notificationPermission={notificationPermission}
              setNotificationPermission={setNotificationPermission}
              showToast={showToast}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {/* 📢 BROADCAST GENERAL ALERT MODAL (إرسال إشعار عام للغرفة) */}
      {showBroadcastModal && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <BroadcastAlertModal
              onClose={() => {
                setShowBroadcastModal(false);
                setBroadcastAlertText('');
              }}
              broadcastAlertText={broadcastAlertText}
              setBroadcastAlertText={setBroadcastAlertText}
              handleSendBroadcastAlert={handleSendBroadcastAlert}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {/* 🔍 MODAL: REVEAL NICKS, IP, & ACCOUNT COUNT (كشف النكات والآي بي والعضويات) */}
      {showRevealedNicksModal && revealedNicksData && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <RevealedNicksModal
              data={revealedNicksData}
              onClose={() => setShowRevealedNicksModal(false)}
              onRevealTarget={(targetUsername) => socket?.emit('revealNicks', { targetUsername })}
              onAdminAction={(action, targetUsername, reason) => {
                if (action === 'kick') {
                  handleAdminAction('kick', targetUsername, undefined, reason);
                } else {
                  handleAdminAction('ban', targetUsername, undefined, reason);
                }
              }}
              showToast={showToast}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {/* 🎙️ MODAL: MIC MANAGEMENT (سحب المايك أو كتم المايك أو إفلات المايك) */}
      {micActionSlot && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <MicActionModal
              micActionSlot={micActionSlot}
              currentUser={currentUser}
              audioManager={audioManager}
              smartIsolationStatus={smartIsolationStatus}
              sharedMusicState={sharedMusicState}
              canPullMic={Boolean(
                currentUser.role === 'hassan' ||
                userCanPullMic
              )}
              canMuteVoice={Boolean(
                currentUser.role === 'hassan' ||
                hasUserPermission(currentUser, 'canMuteVoice')
              )}
              onClose={() => setMicActionSlot(null)}
              onDropMic={handleDropMic}
              onAdminAction={(action, targetUsername) => handleAdminAction(action, targetUsername)}
              onToggleMicMuteUnified={handleToggleMicMuteUnified}
              onToggleSmartEchoIsolation={handleToggleSmartEchoIsolation}
              onOpenMusicPicker={handleOpenMusicPicker}
              onOpenUserProfile={openUserProfile}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {/* 🎬 CENTERED MEDIA LIGHTBOX VIEWER (فتح الفيديو أو الصورة وسط المكان مع زر توسيع وزر تحميل) */}
      {activeMediaViewer && (
        <ModalErrorBoundary>
          <Suspense fallback={null}>
            <MediaLightboxModal
              activeMediaViewer={activeMediaViewer}
              isFullscreenMedia={isFullscreenMedia}
              setIsFullscreenMedia={setIsFullscreenMedia}
              lightboxMediaError={lightboxMediaError}
              setLightboxMediaError={setLightboxMediaError}
              onClose={() => setActiveMediaViewer(null)}
              onStartFloatingVideo={handleStartFloatingVideo}
              onDownloadMedia={(url, filename) => handleDownloadMedia(url, filename)}
              showToast={showToast}
            />
          </Suspense>
        </ModalErrorBoundary>
      )}

      {/* Main Responsive Chat Shell (Adapts across Mobile, Tablet & Desktop with Locked Viewport) */}
      <div
        {...swipeNavHandlers}
        style={
          {
            height: 'var(--app-height, 100dvh)',
            maxHeight: 'var(--app-height, 100dvh)',
            fontFamily: FONTS_LIST.find((f) => f.id === fontFamily)?.family || getFontFamilyStyle(fontFamily),
            '--theme-accent': curTheme.accentColor || '#d97706',
            '--theme-bg': curTheme.bgColorHex || '#140c06'
          } as React.CSSProperties & Record<'--theme-accent' | '--theme-bg', string>
        }
        className={`w-full max-w-full sm:max-w-xl md:max-w-3xl lg:max-w-5xl mx-auto ${curTheme.appBg} ${curTheme.appText || 'text-slate-100'} flex flex-col relative shadow-2xl sm:border-x ${curTheme.headerBorder} overflow-hidden h-full`}
      >
        <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
        
        {/* 1. TOP-DOCKED SPLIT PM WINDOW (Docks from the very top, covering mics/header for maximum space!) */}
        {activeDrawer === 'pm' && selectedPmUser && pmWindowMode === 'split' ? (
          <div className={`h-[50%] flex-shrink-0 ${curTheme.drawerBg || 'bg-slate-900'} border-b-2 ${curTheme.headerBorder || 'border-amber-500'} shadow-2xl flex flex-col min-h-0 overflow-hidden relative z-30 text-right animate-in slide-in-from-top duration-150`}>
            {hasPmPinEnabled(currentUser.username) && !pmUnlockedSession ? (
              <Suspense fallback={null}>
                <PmPinLockGate
                  username={currentUser.username}
                  onUnlocked={() => setPmUnlockedSession(true)}
                  onClose={() => {
                    setSelectedPmUser(null);
                    setActiveDrawer('none');
                  }}
                />
              </Suspense>
            ) : (
              <ModalErrorBoundary>
                <Suspense fallback={null}>
                  <PmActiveThreadContent {...pmThreadProps} isSplit={true} />
                </Suspense>
              </ModalErrorBoundary>
            )}
          </div>
        ) : (
          <>
            {/* TOP BAR: FIXED - Green Speaker + Sound Alerts Button + The 5 Mic Slots + LIVE Button */}
            <header className={`flex-shrink-0 z-20 ${curTheme?.headerBg || 'bg-[#1f1811]'} ${curTheme?.headerAccent || (isLightTheme ? 'text-slate-900' : 'text-white')} px-1 py-0.5 border-b ${curTheme?.headerBorder || 'border-[#3e2c1c]'} flex items-center justify-between gap-0.5 sm:gap-1 shadow-md`}>
          {/* Green Speaker Toggle */}
          <button
            onClick={handleToggleSpeaker}
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 ${
              isSpeakerMuted ? 'bg-rose-600 text-white' : 'bg-[#32ba51] text-white hover:bg-emerald-600'
            }`}
            title={isSpeakerMuted ? 'تفعيل الصوت' : 'كتم الصوت'}
          >
            {isSpeakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          {/* Quick Sound Center Modal Button */}
          <button
            type="button"
            onClick={() => setShowSoundModal(true)}
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 border ${
              isLightTheme
                ? 'bg-white/95 hover:bg-slate-100 text-amber-700 border-slate-300'
                : 'bg-[#2d241c] hover:bg-[#3d3228] text-amber-300 border-amber-600/40'
            }`}
            title="تخصيص نغمات التنبيهات (عام، خاص، منشن)"
          >
            <BellRing className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
          </button>

          {/* Quick Night Mode Toggle Button 🌙 / ☀️ */}
          <button
            type="button"
            onClick={toggleNightMode}
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 border ${
              isNightMode
                ? 'bg-indigo-950 hover:bg-indigo-900 text-yellow-300 border-yellow-400/50 shadow-yellow-500/20'
                : isLightTheme
                ? 'bg-white/95 hover:bg-slate-100 text-amber-700 border-slate-300'
                : 'bg-[#2d241c] hover:bg-[#3d3228] text-amber-300 border-amber-600/40'
            }`}
            title={isNightMode ? 'الوضع الليلي مفعّل 🌙 - انقر للتبديل للوضع النهاري ☀️' : 'الوضع النهاري ☀️ - انقر لتفعيل الوضع الليلي 🌙'}
          >
            <span className="text-[11px] leading-none">{isNightMode ? '🌙' : '☀️'}</span>
          </button>

          {/* THE 5 MICROPHONE SLOTS (مع صورة العضو المتحدث وخيارات سحب/كتم/إفلات المايك) */}
          <MicSlotsBar
            micSlots={micSlots}
            micTurnTimers={micTurnTimers}
            currentUserId={currentUser.id}
            currentUserUsername={currentUser.username}
            sharedMusicIsActive={Boolean(sharedMusicState.isActive)}
            sharedMusicIsPlaying={Boolean(sharedMusicState.isPlaying)}
            isLightTheme={isLightTheme}
            bannersReady={bannersReady}
            falconIcon={falconIcon}
            getUserBanner={getUserBanner}
            getUserDisplayName={getUserDisplayName}
            onSelectOccupiedSlot={handleSelectOccupiedMicSlot}
            onTakeMic={handleTakeMic}
          />

          {/* Real LIVE Video Button (بث مباشر فيديو وصوت حقيقي) */}
          <button
            onClick={() => {
              if (isBroadcastingLive) {
                setIsLiveMinimized(false);
              } else if (activeRoomLiveBroadcast) {
                handleWatchLiveBroadcast();
              } else if (canCurrentUserStartLive) {
                setShowStartLiveConfirm(true);
              } else {
                sounds.playError();
                showToast('عفواً، صلاحية بدء البث المباشر غير متاحة لرتبتك الحالية.', 'error');
              }
            }}
            className={`h-6 sm:h-7 px-1.5 rounded-md text-white text-[9px] sm:text-[10px] font-black flex items-center gap-0.5 shadow cursor-pointer flex-shrink-0 transition-all ${
              isBroadcastingLive
                ? 'bg-red-600 hover:bg-red-700 ring-1 ring-red-400'
                : activeRoomLiveBroadcast
                ? 'bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 ring-1 ring-rose-400'
                : 'bg-[#6d28d9] hover:bg-purple-700'
            }`}
            title={
              isBroadcastingLive
                ? 'أنت في بث مباشر الآن - انقر للتحكم بالبث'
                : activeRoomLiveBroadcast
                ? `مشاهدة بث [${getUserDisplayName(activeRoomLiveBroadcast.broadcasterUsername, activeRoomLiveBroadcast.broadcasterDisplayName)}] المباشر 🔴`
                : 'بدء بث فيديو مباشر (لايف)'
            }
          >
            <Video className="w-3 h-3" />
            <span>
              {isBroadcastingLive
                ? 'بثي 🔴'
                : activeRoomLiveBroadcast
                ? '🔴 LIVE'
                : 'LIVE'}
            </span>
          </button>

          {/* Raise Hand Queue Trigger */}
          <button
            type="button"
            onClick={() => setShowRaiseHandModal(true)}
            className={`relative w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 border ${
              raiseHandQueue.length > 0
                ? 'bg-amber-500 text-slate-950 border-amber-300'
                : isLightTheme
                ? 'bg-white/95 hover:bg-slate-100 text-amber-700 border-slate-300'
                : 'bg-[#2d241c] hover:bg-[#3d3228] text-amber-300 border-amber-600/40'
            }`}
            title="طابور طلب المايك ورفع اليد ✋"
          >
            <Hand className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            {raiseHandQueue.length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-rose-600 text-white text-[8px] font-black flex items-center justify-center">
                {raiseHandQueue.length}
              </span>
            )}
          </button>

          {/* Watch Together Trigger */}
          {(Boolean(watchTogetherState?.videoId) ||
            currentUser.role === 'hassan' ||
            hasUserPermission(currentUser, 'canWatchTogether')) && (
            <button
              type="button"
              onClick={() => {
                setWatchTogetherFolded(false);
                setShowWatchTogetherModal(true);
              }}
              className={`relative w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 border ${
                watchTogetherState?.videoId
                  ? 'bg-rose-600 text-white border-rose-400'
                  : isLightTheme
                  ? 'bg-white/95 hover:bg-slate-100 text-rose-600 border-slate-300'
                  : 'bg-[#2d241c] hover:bg-[#3d3228] text-rose-300 border-rose-500/40'
              }`}
              title={
                watchTogetherState?.videoId
                  ? `المشاهدة الجماعية المتزامنة (${watchTogetherState.title || 'بث نشط'}) 📺`
                  : 'المشاهدة الجماعية المتزامنة 📺'
              }
            >
              <Tv className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              {watchTogetherState?.videoId && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-white/80" />
              )}
            </button>
          )}

          {/* Mobile Quick Bottom Sheet Trigger */}
          <button
            type="button"
            onClick={() => setShowMobileBottomSheet(true)}
            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md flex items-center justify-center shadow transition-all cursor-pointer flex-shrink-0 border ${
              isLightTheme
                ? 'bg-white/95 hover:bg-slate-100 text-indigo-700 border-slate-300'
                : 'bg-[#2d241c] hover:bg-[#3d3228] text-indigo-300 border-indigo-500/40'
            }`}
            title="القائمة والأدوات السريعة ⚡"
          >
            <Layers className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
          </button>

          {/* Ghost Mode Indicator for Current User */}
          {currentUser?.isGhost && (
            <span
              className="h-7 px-1.5 rounded-md bg-purple-900/90 text-purple-200 border border-purple-500/70 text-[10px] font-black flex items-center gap-0.5 shadow flex-shrink-0"
              title="أنت متصل بالوضع المخفي (لا تظهر للمستخدمين العاديين ولا ترسل إشعار دخول)"
            >
              👻
            </span>
          )}
        </header>

        <OfflineStatusBanner queuedCount={pendingOutboxCount} />
        <SWUpdateBanner />
        {!showNotificationBanner && <PushPermissionPromptBanner isLoggedIn />}

        {/* Real-time Connection Suspension & Auto-Recovery Banner (شريط استعادة الاتصال وحفظ الجلسة) */}
        {connectionState === 'reconnecting' && currentUser && !isForcedLoggedOutRef.current && (
          <div className="bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-700 text-white px-2.5 py-1 flex items-center justify-between text-[11px] font-bold border-b border-amber-300 shadow-lg flex-shrink-0 z-30 animate-in fade-in">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="w-2 h-2 rounded-full bg-white ring-2 ring-amber-200/70 flex-shrink-0" />
              <span className="font-black text-amber-100 truncate">
                جاري استعادة جلستك الحالية تلقائياً...
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (socket) {
                  if (!socket.connected) socket.connect();
                  socket.emit('restoreSession', {
                    username: currentUser?.username,
                    room: currentUser?.room || 'الغرفة العامة',
                    deviceFingerprint: generateDeviceFingerprint().fingerprintId,
                    cachedVersions: getCachedVersions()
                  });
                }
              }}
              className="px-2 py-0.5 bg-black/40 hover:bg-black/60 text-white rounded text-[10px] font-black border border-white/30 cursor-pointer flex-shrink-0 transition-all flex items-center gap-1 mr-1.5"
            >
              <RotateCw className="w-2.5 h-2.5 animate-spin" />
              <span>استعادة</span>
            </button>
          </div>
        )}

        {/* Web Notifications Permission Prompt Banner */}
        {showNotificationBanner && notificationPermission === 'default' && (
          <div className="bg-gradient-to-r from-amber-900 via-yellow-900 to-amber-900 text-amber-100 px-2.5 py-1 flex items-center justify-between text-[11px] font-bold border-b border-yellow-500/50 shadow-sm flex-shrink-0 animate-in fade-in z-20">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <BellRing className="w-3.5 h-3.5 text-amber-300 flex-shrink-0" />
              <span className="truncate text-[10.5px] text-amber-200">
                تفعيل إشعارات المتصفح للخاص والمنشن (@)
              </span>
            </div>
            <div className="flex items-center gap-1 flex-shrink-0 mr-1.5">
              <button
                type="button"
                onClick={() => {
                  requestNotificationPermission().then((perm) => {
                    setNotificationPermission(perm);
                    setShowNotificationBanner(false);
                    if (perm === 'granted') {
                      subscribeToWebPush().catch(() => {});
                      showToast('تم تفعيل إشعارات المتصفح بنجاح! 🔔', 'success');
                      sendTestNotification().catch(() => {});
                    } else if (perm === 'denied') {
                      showToast('تم رفض إذن الإشعارات بالمتصفح', 'info');
                    }
                  });
                }}
                className="px-2 py-0.5 bg-amber-400 hover:bg-amber-300 text-amber-950 rounded font-black text-[10px] cursor-pointer shadow-xs active:scale-95 transition-all"
              >
                تفعيل 🔔
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNotificationBanner(false);
                  writeMigratedStorage('session', APP_SESSION_KEYS.NOTIF_BANNER_DISMISSED, 'true');
                }}
                className="p-0.5 text-amber-300/80 hover:text-white cursor-pointer"
                title="إخفاء"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Active Room Live Broadcast Banner (شريط إشعار البث المباشر النشط في الغرفة) */}
        {activeRoomLiveBroadcast && !isBroadcastingLive && (
          <div
            onClick={handleWatchLiveBroadcast}
            className="bg-gradient-to-r from-red-600 via-rose-600 to-red-700 text-white px-2.5 py-1 flex items-center justify-between cursor-pointer shadow-md text-[11px] font-bold animate-in fade-in z-25 hover:opacity-95 transition-opacity flex-shrink-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-white ring-2 ring-rose-300/70 shrink-0" />
              <span className="font-black text-amber-200 shrink-0">🔴 بث:</span>
              <span className="truncate max-w-[170px] sm:max-w-xs">
                [{getUserDisplayName(activeRoomLiveBroadcast.broadcasterUsername, activeRoomLiveBroadcast.broadcasterDisplayName)}] يبث الآن
              </span>
            </div>
            <div className="flex items-center gap-1 bg-black/30 px-1.5 py-0.5 rounded-full text-[10px] text-amber-300 font-black shrink-0">
              <Eye className="w-3 h-3" />
              <span>{liveViewerCount}</span>
              <span>مشاهدة ▶</span>
            </div>
          </div>
        )}

        {/* Scrolling News Ticker Marquee (يظهر لعدة ثوانٍ للعضو الجديد ثم يختفي تلقائياً) */}
        {serverSecurity?.marqueeTicker && showAnnouncementBar && (
          <div className={`transition-all duration-700 ${curTheme.subHeaderBg} ${curTheme.subHeaderText || curTheme.accentText} py-1 px-2.5 border-b ${curTheme.subHeaderBorder} text-[11px] font-bold overflow-hidden flex items-center gap-1.5 flex-shrink-0 shadow-inner animate-in fade-in`}>
            <span className="text-[9.5px] bg-amber-500/20 text-amber-400 border border-amber-500/40 px-1.5 py-0.2 rounded font-black flex-shrink-0">
              🦅 إعلان
            </span>
            <div className="overflow-hidden whitespace-nowrap flex-1">
              <span className="inline-block">{serverSecurity.marqueeTicker}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowAnnouncementBar(false)}
              className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
              title="إخفاء الإعلان"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Floating Upload Progress Banner (Never Congests Socket & Always Above Modals) */}
        {uploadProgress !== null && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 w-[min(92vw,420px)] rounded-xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-3 py-2 border border-indigo-400/60 shadow-2xl z-[10055] animate-in fade-in" dir="rtl">
            <div className="flex items-center justify-between gap-2 text-[11px] font-bold mb-1">
              <span className="flex items-center gap-1.5 text-indigo-300 min-w-0 truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                <span className="truncate">{uploadStatusText || 'جاري رفع الملف...'}</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono text-amber-300 font-black tabular-nums">{uploadProgress}%</span>
                <button
                  type="button"
                  onClick={() => {
                    mainUploadAbortRef.current?.abort();
                    setUploadProgress(null);
                    setUploadStatusText('');
                  }}
                  aria-label="إلغاء الرفع"
                  title="إلغاء الرفع"
                  className="px-2 py-0.5 rounded-md bg-rose-600/90 hover:bg-rose-500 text-white text-[10px] font-black flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>إلغاء الرفع</span>
                </button>
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 via-purple-500 to-amber-500 transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Urgent Emergency Siren Banner */}
        {activeAdminSiren && (
          <div className="bg-red-600 text-white px-2.5 py-1.5 flex items-center justify-between text-[11px] font-black shadow-lg z-30 flex-shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-base shrink-0">🚨</span>
              <div className="min-w-0">
                <span className="text-yellow-200 block text-[10px]">إنذار إداري من {activeAdminSiren.from}:</span>
                <span className="text-[11px] truncate block">{activeAdminSiren.message}</span>
              </div>
            </div>
            <button
              onClick={() => setActiveAdminSiren(null)}
              className="text-white hover:text-yellow-200 text-xs font-bold px-1.5 py-0.5 cursor-pointer shrink-0"
            >
              ✕
            </button>
          </div>
        )}

        {/* If user is holding a mic slot: quick control bar */}
        {currentUser.micSlot !== null && (
          <div className="bg-emerald-700 text-white px-2.5 py-1 flex flex-wrap items-center justify-between gap-1 text-[11px] font-bold shadow shrink-0">
            <span className="flex items-center gap-1.5 min-w-0 truncate">
              <span className="w-2.5 h-2.5 rounded-full bg-white shrink-0" />
              <span className="truncate">أنت على المايك رقم ({currentUser.micSlot})</span>
              {liveMicNetQuality && (
                <span
                  title={`الجودة: ${liveMicNetQuality.label}${liveMicNetQuality.jitterMs !== null ? ` • تذبذب ${Math.round(liveMicNetQuality.jitterMs)}ms` : ''}${liveMicNetQuality.lossPct !== null ? ` • فقدان ${liveMicNetQuality.lossPct.toFixed(1)}%` : ''}`}
                  className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-black border shrink-0 ${
                    liveMicNetQuality.tone === 'poor'
                      ? 'bg-rose-600 text-white border-rose-300'
                      : liveMicNetQuality.tone === 'fair'
                      ? 'bg-amber-400 text-slate-950 border-amber-200'
                      : 'bg-emerald-950/70 text-emerald-200 border-emerald-400/50'
                  }`}
                >
                  📶 {liveMicNetQuality.label}
                  {liveMicNetQuality.jitterMs !== null ? ` (${Math.round(liveMicNetQuality.jitterMs)}ms)` : ''}
                </span>
              )}
              {liveMicNetQuality?.tone === 'poor' && !localWeakNetMode && (
                <button
                  type="button"
                  onClick={() => {
                    setLocalWeakNetMode(true);
                    setUserLocalWeakNetOverride('weak');
                    showToast('تم تفعيل وضع الإنترنت الضعيف لتحسين ثبات المايك 📶', 'info');
                  }}
                  className="px-1.5 py-0.2 rounded bg-amber-300 hover:bg-amber-200 text-slate-950 text-[9.5px] font-black cursor-pointer shrink-0"
                >
                  تخفيف الشبكة
                </button>
              )}
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={handleToggleSmartEchoIsolation}
                data-smart-isolation={smartIsolationStatus.enabled ? 'on' : 'off'}
                data-blocking-bleed={smartIsolationStatus.isBlockingBleed ? 'true' : 'false'}
                className={`px-2 py-0.5 rounded text-[11px] font-black flex items-center gap-1 cursor-pointer transition-colors border ${
                  smartIsolationStatus.enabled
                    ? 'bg-emerald-950/80 hover:bg-emerald-900 text-emerald-200 border-emerald-300/60'
                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200 border-slate-500/60'
                }`}
                title="عزل الصوت الذكي (Echo & Noise Suppression) — يفصل مسار المايك عن الموسيقى ويمنع التقاط الصدى"
              >
                <Shield className={`w-3 h-3 ${smartIsolationStatus.isBlockingBleed ? 'text-amber-300 animate-pulse' : ''}`} />
                <span>
                  {smartIsolationStatus.enabled
                    ? smartIsolationStatus.isBlockingBleed
                      ? 'عزل ذكي (يحجب الصدى)'
                      : 'عزل الصوت الذكي ✓'
                    : 'عزل الصوت: معطّل'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleOpenMusicPicker}
                className="px-2 py-0.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded text-[11px] font-black flex items-center gap-1 cursor-pointer transition-colors"
                title="مشاركة أو استبدال صوت موسيقى من جهازك"
              >
                <Music className="w-3 h-3" />
                <span>{sharedMusicState.isActive ? 'استبدال' : 'موسيقى'}</span>
              </button>
              <button
                type="button"
                onClick={handleToggleMicMuteUnified}
                className="px-2 py-0.5 bg-emerald-900 rounded text-[11px] hover:bg-black cursor-pointer"
              >
                {audioManager?.isMuted || currentUser.isMuted ? 'تفعيل المايك' : 'كتم'}
              </button>
              <button
                type="button"
                onClick={handleDropMic}
                className="px-2 py-0.5 bg-rose-600 rounded text-[11px] hover:bg-rose-700 cursor-pointer"
              >
                ترك المايك
              </button>
            </div>
          </div>
        )}
          </>
        )}

        {/* AUTOPLAY UNLOCK BANNER FOR IOS/ANDROID BROWSERS WHEN REMOTE ROOM AUDIO IS BLOCKED */}
        {voiceAutoplayBlocked && !isSpeakerMuted && (
          <button
            type="button"
            onClick={() => {
              audioManager?.unlockAudioPlayback().catch(() => {});
              setVoiceAutoplayBlocked(false);
            }}
            className="flex-shrink-0 w-full bg-amber-600 hover:bg-amber-500 text-white px-3 py-1.5 flex items-center justify-center gap-2 text-xs font-black shadow cursor-pointer transition-colors z-30"
          >
            <Volume2 className="w-4 h-4" />
            <span>اضغط هنا لتفعيل صوت الغرفة والمايكات 🔊</span>
          </button>
        )}

        {/* VIP / Staff Grand Entrance Floating Banner */}
        {vipEntranceBanner && (
          <div className="flex-shrink-0 mx-2 mt-1 px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-600 via-yellow-500 to-amber-600 text-slate-950 shadow-lg border border-yellow-200 flex items-center justify-between gap-2 z-30 animate-in slide-in-from-top-2 duration-300">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={optimizeCloudinaryImageUrl(vipEntranceBanner.avatarUrl, { isAvatar: true }) || vipEntranceBanner.avatarUrl || falconIcon}
                alt={vipEntranceBanner.username}
                className="w-6 h-6 rounded-full object-cover border border-white shadow shrink-0"
              />
              <Crown className="w-4 h-4 text-slate-900 shrink-0" />
              <span className="text-[11px] font-black truncate">
                دخول ملكي: {vipEntranceBanner.displayName || vipEntranceBanner.username} ({getRoleBadge(vipEntranceBanner.role).short}) ✨
              </span>
            </div>
            <button
              type="button"
              onClick={() => setVipEntranceBanner(null)}
              className="text-slate-900 hover:text-black p-0.5 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Live Gift Celebration Floating Overlay (لا يحجب الرسائل أو مربع الكتابة) */}
        {liveGiftOverlay && (
          <div className="flex-shrink-0 mx-2 mt-1 px-3 py-2 rounded-xl bg-gradient-to-r from-rose-700 via-amber-600 to-rose-700 text-white shadow-xl border border-amber-200/80 flex items-center justify-between gap-2 z-30 animate-in slide-in-from-top-2 duration-300 pointer-events-auto">
            <div className="flex items-center gap-2 min-w-0">
              {liveGiftOverlay.giftUrl && (
                <img
                  src={optimizeCloudinaryImageUrl(liveGiftOverlay.giftUrl, { maxWidth: 56, quality: 'low' }) || liveGiftOverlay.giftUrl}
                  alt={liveGiftOverlay.giftTitle}
                  className="w-8 h-8 rounded-lg object-contain bg-white/15 p-0.5 border border-white/40 shrink-0"
                />
              )}
              <div className="min-w-0 leading-tight">
                <div className="text-[11px] font-black flex items-center gap-1 truncate">
                  <Gift className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                  <span className="truncate">
                    أهدى {liveGiftOverlay.fromUsername} «{liveGiftOverlay.giftTitle}» إلى {liveGiftOverlay.toUsername} ✨
                  </span>
                </div>
                {liveGiftOverlay.giftMessage && (
                  <div className="text-[10px] text-amber-100/95 truncate mt-0.5">
                    💌 {liveGiftOverlay.giftMessage}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLiveGiftOverlay(null)}
              className="text-white/90 hover:text-white p-0.5 cursor-pointer shrink-0"
              aria-label="إغلاق بطاقة الهدية"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Live Quiz Interactive Notification Banner */}
        {liveQuizBanner && (
          <div className="flex-shrink-0 mx-2 mt-1 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-indigo-900 via-purple-900 to-indigo-900 text-white border border-amber-400/60 shadow-md flex items-center justify-between gap-2 z-30 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span className="font-bold truncate">
                {liveQuizBanner.status === 'active'
                  ? `🧠 مسابقة مباشرة (${liveQuizBanner.pointsReward} نقطة): ${liveQuizBanner.question}`
                  : liveQuizBanner.winner
                  ? `🏆 انتهت المسابقة! الفائز: ${liveQuizBanner.winner}`
                  : 'انتهت جولة المسابقة'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {liveQuizBanner.status === 'active' && (
                <button
                  type="button"
                  onClick={() => {
                    setGamesHubInitialTab('quiz');
                    setShowGamesEconomyHub(true);
                  }}
                  className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] cursor-pointer"
                >
                  شارك الآن
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveQuizBanner(null)}
                className="text-slate-300 hover:text-white p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Live 1v1 Challenge Invite Banner */}
        {liveChallengeInvite && (
          <div className="flex-shrink-0 mx-2 mt-1 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-900 to-teal-900 text-white border border-emerald-400/60 shadow-md flex items-center justify-between gap-2 z-30 text-[11px]">
            <span className="font-bold truncate">
              🎮 دعاك [{liveChallengeInvite.challenger}] إلى تحدي 1v1 ({liveChallengeInvite.gameType === 'rps' ? 'حجر ورقة مقص' : 'إكس أو XO'})!
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setGamesHubInitialTab('challenges');
                  setShowGamesEconomyHub(true);
                  setLiveChallengeInvite(null);
                }}
                className="px-2 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] cursor-pointer"
              >
                فتح التحدي
              </button>
              <button
                type="button"
                onClick={() => setLiveChallengeInvite(null)}
                className="text-slate-300 hover:text-white p-0.5 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* PUBLIC ROOM MESSAGES CONTAINER (takes remaining 50% in split mode, full height in normal mode) */}
        <div className="flex-1 flex flex-col min-h-0 relative">

          {(isBroadcastingLive || isWatchingLive) && (
            <ModalErrorBoundary>
              <Suspense fallback={null}>
                <LiveBroadcastPanels
                  currentUser={currentUser}
                  falconIcon={falconIcon}
                  bannersReady={bannersReady}
                  socket={socket}
                  isBroadcastingLive={isBroadcastingLive}
                  isLiveMinimized={isLiveMinimized}
                  setIsLiveMinimized={setIsLiveMinimized}
                  liveMediaStream={liveMediaStream}
                  liveViewerCount={liveViewerCount}
                  isLiveCameraOff={isLiveCameraOff}
                  isLiveScreenSharing={isLiveScreenSharing}
                  isLiveMicMuted={isLiveMicMuted}
                  liveFloatingReactions={liveFloatingReactions}
                  localLiveVideoRef={localLiveVideoRef}
                  captureLiveVideoRef={captureLiveVideoRef}
                  handleStopLiveBroadcast={handleStopLiveBroadcast}
                  handleFlipLiveCamera={handleFlipLiveCamera}
                  handleToggleLiveScreenShare={handleToggleLiveScreenShare}
                  handleToggleLiveCamera={handleToggleLiveCamera}
                  handleToggleLiveMic={handleToggleLiveMic}
                  isWatchingLive={isWatchingLive}
                  activeRoomLiveBroadcast={activeRoomLiveBroadcast}
                  isLiveViewerMuted={isLiveViewerMuted}
                  setIsLiveViewerMuted={setIsLiveViewerMuted}
                  liveAudioBlocked={liveAudioBlocked}
                  setLiveAudioBlocked={setLiveAudioBlocked}
                  setIsWatchingLive={setIsWatchingLive}
                  liveRemoteVideoFrame={liveRemoteVideoFrame}
                  liveRemoteVideoStream={liveRemoteVideoStream}
                  liveAudioManagerRef={liveAudioManagerRef}
                  keepAlivePlayerEnabled={keepAlivePlayerEnabled}
                  floatingVideoStateRef={floatingVideoStateRef}
                  handleSendLiveReaction={handleSendLiveReaction}
                  getUserBanner={getUserBanner}
                  getUserDisplayName={getUserDisplayName}
                />
              </Suspense>
            </ModalErrorBoundary>
          )}

          {pinnedMessagesMulti.length > 0 && (
            <div className={isLightTheme ? 'bg-slate-900/95 text-white shrink-0 z-20' : 'shrink-0 z-20'}>
              <Suspense fallback={null}>
                <MultiPinnedBar
                  pins={pinnedMessagesMulti}
                  canManage={Boolean(
                    (currentUser.role || '').trim().toLowerCase() === 'hassan' ||
                      userCanPinMessage
                  )}
                  onJumpToMessage={jumpToMessageById}
                  onUnpin={(id) => socket?.emit('pinRoomMessage', { messageId: id, unpin: true })}
                />
              </Suspense>
            </div>
          )}

          {/* CHAT MESSAGES STREAM - Ultra Compact Flush Top Layout */}
          <div
            ref={chatContainerRef}
            onScroll={handleChatScroll}
            className={`flex-1 overflow-y-auto px-1 sm:px-1.5 pt-0.5 pb-1 space-y-0.5 sm:space-y-1 relative transition-all ${
              // Light Wallpapers (خلفيات فاتحة مريحة)
              activeWallpaper === 'light-pure'
                ? 'bg-gradient-to-b from-slate-100 via-white to-slate-200 text-slate-800'
                : activeWallpaper === 'light-paper'
                ? 'bg-[#faf6ee] bg-[radial-gradient(#d6cbb5_1px,transparent_1px)] [background-size:14px_14px] text-stone-900'
                : activeWallpaper === 'light-clouds'
                ? 'bg-gradient-to-br from-sky-100 via-blue-50 to-indigo-100 text-slate-800'
                : activeWallpaper === 'light-sand'
                ? 'bg-gradient-to-tr from-amber-100 via-orange-50 to-yellow-100 text-amber-950'
                : activeWallpaper === 'light-mint'
                ? 'bg-gradient-to-b from-emerald-100 via-teal-50 to-green-100 text-emerald-950'
                : activeWallpaper === 'light-lavender'
                ? 'bg-gradient-to-tr from-purple-100 via-pink-50 to-indigo-100 text-purple-950'
                : activeWallpaper === 'light-geometric'
                ? 'bg-slate-100 bg-[linear-gradient(to_right,#cbd5e1_1px,transparent_1px),linear-gradient(to_bottom,#cbd5e1_1px,transparent_1px)] bg-[size:16px_16px] text-slate-800'
                : activeWallpaper === 'light-rose'
                ? 'bg-gradient-to-b from-rose-100 via-pink-50 to-stone-100 text-rose-950'
                : activeWallpaper === 'light-pearl-silk'
                ? 'bg-gradient-to-b from-[#f8fafc] via-[#f1f5f9] to-[#e0e7ff] text-[#0f172a]'
                : activeWallpaper === 'light-ivory-botanical'
                ? 'bg-[#faf8f3] bg-[radial-gradient(#cbd5c0_1px,transparent_1px)] [background-size:18px_18px] text-[#102119]'
                : activeWallpaper === 'light-sky-horizon'
                ? 'bg-gradient-to-br from-[#f0f9ff] via-[#f8fdff] to-[#ecfeff] text-[#082f49]'
                : activeWallpaper === 'light-damask-rose'
                ? 'bg-gradient-to-b from-[#fff5f7] via-[#fdfafb] to-[#fdf2f8] text-[#2e0b16]'
                : activeWallpaper === 'light-champagne-marble'
                ? 'bg-gradient-to-tr from-[#fefaf0] via-[#fbf9f5] to-[#fef3c7]/60 text-[#271306]'
                // Dark Wallpapers (خلفيات غامقة وملكية)
                : activeWallpaper === 'stars'
                ? 'bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950 via-slate-900 to-black text-slate-100'
                : activeWallpaper === 'desert'
                ? 'bg-[radial-gradient(ellipse_at_bottom,_var(--tw-gradient-stops))] from-amber-950/40 via-stone-900 to-slate-950 text-slate-100'
                : activeWallpaper === 'arabesque'
                ? 'bg-slate-950 bg-[radial-gradient(#475569_1px,transparent_1px)] [background-size:16px_16px] text-slate-100'
                : activeWallpaper === 'luxury-wood'
                ? 'bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-stone-900 via-stone-950 to-black text-slate-100'
                : activeWallpaper === 'cyber-grid'
                ? 'bg-slate-950 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:24px_24px] text-slate-100'
                : activeWallpaper === 'dark-obsidian'
                ? 'bg-[#09080d] bg-[radial-gradient(ellipse_at_top,_#451a03_0%,transparent_70%)] text-slate-100'
                : activeWallpaper === 'dark-emerald'
                ? 'bg-[#02150d] bg-[radial-gradient(ellipse_at_bottom,_#064e3b_0%,transparent_70%)] text-slate-100'
                : activeWallpaper === 'dark-sapphire'
                ? 'bg-[#030c18] bg-[radial-gradient(ellipse_at_center,_#1e3a8a_0%,transparent_70%)] text-slate-100'
                : activeWallpaper === 'dark-dam-ghazal'
                ? 'bg-[#180309] bg-[radial-gradient(ellipse_at_top,_#881337_0%,transparent_70%)] text-slate-100'
                : `${curTheme.chatBg} ${curTheme.appText || 'text-slate-100'}`
            } ${eyeComfort ? 'eye-comfort-filter' : ''}`}
            style={{ fontFamily: FONTS_LIST.find((f) => f.id === fontFamily)?.family || 'Cairo, sans-serif' }}
          >
          {hasMoreOlderRoomMsgs && displayRoomMessages.length > 0 && (
            <div className="flex justify-center py-1">
              <button
                type="button"
                disabled={loadingOlderRoomMsgs}
                onClick={() => {
                  setLoadingOlderRoomMsgs(true);
                  socket?.emit('getRoomHistoryPage', {
                    room: currentUser.room,
                    beforeTimestamp: displayRoomMessages[0]?.timestamp || messages[0]?.timestamp,
                    limit: 35
                  });
                }}
                className={`px-3 py-1 rounded-full text-[10px] font-bold border transition-colors cursor-pointer disabled:opacity-60 ${
                  isLightTheme
                    ? 'bg-white/95 hover:bg-slate-100 text-slate-800 border-slate-300 shadow-xs'
                    : 'bg-slate-900/85 hover:bg-slate-800 text-amber-200 border-amber-500/40'
                }`}
              >
                {loadingOlderRoomMsgs ? 'جاري تحميل الأقدم...' : 'تحميل رسائل أقدم ⬆️'}
              </button>
            </div>
          )}
          {/* Instant Room Entry Skeleton Loading (1s max or dismissed on first incoming message) */}
          {showRoomSkeleton && displayRoomMessages.length === 0 && (
            <RoomMessagesSkeleton nightMode={isNightMode} />
          )}
          {/* Message Stream (React.memo + O(1) lookups + Virtualization > 60 msgs) */}
          <div ref={roomScrollContentRef} className="space-y-0.5 sm:space-y-1">
          <Suspense fallback={<RoomMessagesSkeleton nightMode={isNightMode} />}>
          {(() => {
            const renderRoomMsgEntry = (msg: Message, idx: number) => {
              const cleanSender = (msg.username || '').trim().toLowerCase();
              const companionGiftUrl =
                msg.giftBadges && msg.giftBadges.length > 0
                  ? msg.giftBadges[0]
                  : userGiftBadgesMap.get(cleanSender)?.[0];
              const senderBannerUrl = getUserBanner(msg.username, msg.nameBannerUrl);
              const senderDisplayName = getUserDisplayName(msg.username, msg.displayName);
              const replyBannerUrl = msg.replyTo ? getUserBanner(msg.replyTo.username) : undefined;
              const replyDisplayName = msg.replyTo
                ? getUserDisplayName(msg.replyTo.username, msg.replyTo.displayName)
                : undefined;
              const isRowEditing = editingMsgId === msg.id;
              const prevMsg = idx > 0 ? displayRoomMessages[idx - 1] : null;
              const curDate = msg.timestamp ? new Date(msg.timestamp) : null;
              const prevDate = prevMsg?.timestamp ? new Date(prevMsg.timestamp) : null;
              const nowForDay = new Date();
              const isTodayMsg = Boolean(
                curDate &&
                  curDate.getFullYear() === nowForDay.getFullYear() &&
                  curDate.getMonth() === nowForDay.getMonth() &&
                  curDate.getDate() === nowForDay.getDate()
              );
              const showDayDivider = Boolean(
                curDate &&
                  ((prevDate &&
                    (curDate.getFullYear() !== prevDate.getFullYear() ||
                      curDate.getMonth() !== prevDate.getMonth() ||
                      curDate.getDate() !== prevDate.getDate())) ||
                    (!prevDate && !isTodayMsg))
              );
              const dayLabel = (() => {
                if (!curDate) return '';
                const now = new Date();
                const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
                const yest = new Date(now.getTime() - 86400000);
                const yestKey = `${yest.getFullYear()}-${yest.getMonth()}-${yest.getDate()}`;
                const msgKey = `${curDate.getFullYear()}-${curDate.getMonth()}-${curDate.getDate()}`;
                if (msgKey === todayKey) return 'اليوم';
                if (msgKey === yestKey) return 'أمس';
                return curDate.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
              })();
              const showUnreadSeparator = Boolean(firstUnreadRoomMsgId && msg.id === firstUnreadRoomMsgId);
              return (
                <>
                  {showDayDivider && dayLabel && (
                    <div className="flex items-center justify-center my-0.5">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[9.5px] font-bold border ${
                          isLightTheme
                            ? 'bg-white/90 text-slate-600 border-slate-300'
                            : 'bg-slate-900/80 text-amber-200/80 border-slate-700'
                        }`}
                      >
                        {dayLabel}
                      </span>
                    </div>
                  )}
                  {showUnreadSeparator && (
                    <div className="flex items-center gap-2 my-1 px-2">
                      <div className="flex-1 h-px bg-rose-500/60" />
                      <span className="text-[9.5px] font-black text-rose-500 bg-rose-500/10 px-2 py-0.5 rounded-full border border-rose-500/40">
                        رسائل جديدة غير مقروءة
                      </span>
                      <div className="flex-1 h-px bg-rose-500/60" />
                    </div>
                  )}
                  <ChatRoomMessageRow
                    msg={msg}
                    timeLabel={formatMessageTime(msg)}
                    currentUsername={currentUser?.username}
                    currentUserRole={currentUser?.role}
                    userCanDeleteMessage={userCanDeleteMessage}
                    canPinMessage={userCanPinMessage}
                    canEditAnyMessage={canEditAnyMessage}
                    isAdminViewer={isAdminViewer}
                    isMenuOpen={activeMsgMenuId === msg.id}
                    isEditing={isRowEditing}
                    editingText={isRowEditing ? editingMsgText : ''}
                    isStarred={starredMessageIdsSet.has(msg.id)}
                    companionGiftUrl={companionGiftUrl}
                    senderBannerUrl={senderBannerUrl}
                    senderDisplayName={senderDisplayName}
                    replyBannerUrl={replyBannerUrl}
                    replyDisplayName={replyDisplayName}
                    activeWallpaper={activeWallpaper}
                    bubbleStyle={bubbleStyle}
                    isNightMode={isNightMode}
                    isHighContrastMode={isHighContrastMode}
                    chatFontSize={chatFontSize}
                    curTheme={curTheme}
                    falconIcon={falconIcon}
                    allowBanners={bannersReady}
                    memberBannerScale={memberBannerScale}
                    memberAvatarScale={memberAvatarScale}
                    onOpenUserProfileByName={handleRowOpenUserProfileByName}
                    onToggleMenu={handleRowToggleMenu}
                    onCloseMenu={handleRowCloseMenu}
                    onReact={handleRowReact}
                    onReply={handleRowReply}
                    onCopy={handleRowCopy}
                    onSpeak={handleRowSpeak}
                    onToggleStar={handleRowToggleStar}
                    onOpenPm={handleRowOpenPm}
                    onStartEdit={handleRowStartEdit}
                    onChangeEditingText={setEditingMsgText}
                    onSaveEdit={handleRowSaveEdit}
                    onCancelEdit={handleRowCancelEdit}
                    onPin={handleRowPin}
                    onDelete={handleRowDelete}
                    onReport={handleRowReport}
                    onOpenMedia={handleRowOpenMedia}
                    onOpenThread={handleRowOpenThread}
                    onClickHashtag={handleRowClickHashtag}
                    onQuickWelcomeGreet={handleRowQuickWelcomeGreet}
                    onOpenGamesHub={handleRowOpenGamesHub}
                  />
                </>
              );
            };

            if (isRoomVirtualized) {
              return (
                <div
                  style={{
                    height: `${roomVirtualizer.getTotalSize()}px`,
                    width: '100%',
                    position: 'relative'
                  }}
                >
                  {roomVirtualizer.getVirtualItems().map((vRow) => {
                    const msg = displayRoomMessages[vRow.index];
                    if (!msg) return null;
                    const rowKey = msg.clientTempId ? `msg-${msg.clientTempId}` : msg.id ? `msg-${msg.id}` : `msg-idx-${vRow.index}`;
                    return (
                      <div
                        key={rowKey}
                        data-index={vRow.index}
                        ref={roomVirtualizer.measureElement}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${vRow.start}px)`,
                          zIndex: activeMsgMenuId === msg.id ? 50 : undefined
                        }}
                        className="pb-0.5 sm:pb-1"
                      >
                        {renderRoomMsgEntry(msg, vRow.index)}
                      </div>
                    );
                  })}
                </div>
              );
            }

            return displayRoomMessages.map((msg, idx) => (
              <React.Fragment key={msg.clientTempId ? `msg-${msg.clientTempId}` : msg.id ? `msg-${msg.id}` : `msg-idx-${idx}`}>
                {renderRoomMsgEntry(msg, idx)}
              </React.Fragment>
            ));
          })()}
          </Suspense>
          <div ref={messagesEndRef} />
          </div>
        </div>
        {/* Floating Unread @Mentions Jump Button */}
        {unreadMentionIds.length > 0 && (
          <button
            type="button"
            onClick={() => {
              const targetId = unreadMentionIds[0];
              setUnreadMentionIds((prev) => prev.slice(1));
              jumpToMessageById(targetId);
            }}
            className="absolute bottom-3 right-3 z-25 bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 rounded-full shadow-xl flex items-center gap-1 text-[11px] font-black cursor-pointer border border-rose-300"
            title="الانتقال إلى آخر إشارة (@)"
          >
            <span>@ إشارة جديدة ({unreadMentionIds.length})</span>
          </button>
        )}
        {/* Floating Jump to Latest Messages Button */}
        {showScrollBottomBtn && (
          <button
            type="button"
            onClick={() => {
              setUnreadRoomMsgCount(0);
              setFirstUnreadRoomMsgId(null);
              scrollToBottom(true);
            }}
            className={`absolute bottom-3 left-1/2 -translate-x-1/2 z-25 border px-3.5 py-1.5 rounded-full shadow-2xl flex items-center gap-1.5 text-xs font-black cursor-pointer backdrop-blur-xs transition-all ${
              isLightTheme
                ? 'bg-white/95 hover:bg-slate-50 text-slate-900 border-slate-300'
                : 'bg-[#241a12]/95 hover:bg-black text-amber-300 border-amber-500/80'
            }`}
          >
            <span>
              الانتقال لآخر الرسائل
              {unreadRoomMsgCount > 0 ? ` (${unreadRoomMsgCount})` : ''}
            </span>
            <span>↓</span>
          </button>
        )}
      </div>

        {/* BOTTOM INPUT BAR (Screenshot 2: [⮑] [😊] [اكتب رسالتك، واستخدم @ للمنشن] [⚡] [🔔] [+] [إرسال ✈]) */}
        <div className={`flex-shrink-0 z-20 ${curTheme.inputBarBg || curTheme.bottomBarBg} border-t ${curTheme.inputBarBorder || curTheme.bottomBarBorder} px-1 py-0.5 relative`}>

          {(showCompactToolsMenu || showEmojiPicker || showMediaPicker || showPlusMenu) && (
            <ModalErrorBoundary>
              <Suspense fallback={null}>
                <ChatComposerPopovers
                  currentUser={currentUser}
                  isLightTheme={isLightTheme}
                  socket={socket}
                  messages={messages}
                  starredMessagesCount={starredMessages.length}
                  emblemsConfig={emblemsConfig}
                  raiseHandQueueCount={raiseHandQueue.length}
                  batterySaver={batterySaver}
                  isNightMode={isNightMode}
                  isHighContrastMode={isHighContrastMode}
                  filterOnlyMentions={filterOnlyMentions}
                  setFilterOnlyMentions={setFilterOnlyMentions}
                  showCompactToolsMenu={showCompactToolsMenu}
                  setShowCompactToolsMenu={setShowCompactToolsMenu}
                  showEmojiPicker={showEmojiPicker}
                  setShowEmojiPicker={setShowEmojiPicker}
                  emojiPickerTab={emojiPickerTab}
                  setEmojiPickerTab={setEmojiPickerTab}
                  showMediaPicker={showMediaPicker}
                  setShowMediaPicker={setShowMediaPicker}
                  showPlusMenu={showPlusMenu}
                  setShowPlusMenu={setShowPlusMenu}
                  showChatPowerTools={showChatPowerTools}
                  setShowChatPowerTools={setShowChatPowerTools}
                  toggleNightMode={toggleNightMode}
                  toggleHighContrastMode={toggleHighContrastMode}
                  setGamesHubInitialTab={setGamesHubInitialTab}
                  setShowGamesEconomyHub={setShowGamesEconomyHub}
                  setShowAudioStudio={setShowAudioStudio}
                  setShowIdentityStudio={setShowIdentityStudio}
                  setShowThemesModal={setShowThemesModal}
                  setShowDiagnosticsModal={setShowDiagnosticsModal}
                  setShowSoundModal={setShowSoundModal}
                  setShowMobileBottomSheet={setShowMobileBottomSheet}
                  setShowRoomSearchModal={setShowRoomSearchModal}
                  setShowRoomPollsModal={setShowRoomPollsModal}
                  setShowRaiseHandModal={setShowRaiseHandModal}
                  setShowWatchTogetherModal={setShowWatchTogetherModal}
                  onOpenWatchTogether={() => {
                    setWatchTogetherFolded(false);
                    setShowWatchTogetherModal(true);
                  }}
                  setShowBroadcastModal={setShowBroadcastModal}
                  handleToggleBatterySaver={handleToggleBatterySaver}
                  canBroadcastGlobalTheme={canBroadcastGlobalAppearance(currentUser)}
                  canOpenWatchTogether={
                    Boolean(watchTogetherState?.videoId) ||
                    currentUser.role === 'hassan' ||
                    hasUserPermission(currentUser, 'canWatchTogether')
                  }
                  userCanManageRoomSettings={userCanManageRoomSettings}
                  userCanEditRoomBanner={userCanEditRoomBanner}
                  userCanClearRoomChat={userCanClearRoomChat}
                  userCanLockRoom={userCanLockRoom}
                  userCanLockVoice={userCanLockVoice}
                  userCanAccessControlPanel={userCanAccessControlPanel}
                  roomSettings={roomSettings}
                  setIsRoomSettingsModalOpen={setIsRoomSettingsModalOpen}
                  hasUserPermission={hasUserPermission}
                  openAppConfirm={openAppConfirm}
                  handleAdminAction={handleAdminAction}
                  buildStandaloneAdminUrl={buildStandaloneAdminUrl}
                  roomComposerRef={roomComposerRef}
                  handleSendMessage={handleSendMessage}
                  handleSendSticker={handleSendSticker}
                  handleFileUpload={handleFileUpload}
                  handleSendAlbumFiles={handleSendAlbumFiles}
                  showToast={showToast}
                />
              </Suspense>
            </ModalErrorBoundary>
          )}

          {/* Chat Power Tools Toolbar (يظهر فقط عند اختياره من علامة الزائد +) */}
          {showChatPowerTools && (
            <div className="mb-2 relative animate-in fade-in duration-150">
              <div className={`flex items-center justify-between px-2 py-0.5 text-[10px] rounded-t-lg border-x border-t ${
                isLightTheme
                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                  : 'bg-slate-950 text-slate-400 border-slate-800'
              }`}>
                <span className={`font-bold flex items-center gap-1 ${isLightTheme ? 'text-amber-800' : 'text-amber-400'}`}>
                  <Sliders className="w-3 h-3" />
                  <span>شريط أدوات الكتابة والتنسيق والشعر</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowChatPowerTools(false)}
                  className={`${isLightTheme ? 'hover:text-black' : 'hover:text-white'} p-0.5 cursor-pointer`}
                  title="إخفاء الشريط"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <Suspense fallback={null}>
                <ChatPowerToolsBar
                  isLight={isLightTheme}
                  onInsertFormat={handleInsertFormat}
                  onSendQuickGreeting={(greeting) => {
                    handleSendMessage(undefined, undefined, undefined, undefined, greeting);
                  }}
                  searchQuery={chatSearchQuery}
                  onSearchChange={setChatSearchQuery}
                  pinnedMessage={pinnedMessagesMulti.length === 0 ? pinnedChatMessage : null}
                  onUnpinMessage={currentUser?.role === 'hassan' || userCanPinMessage ? handleUnpinChatMessage : undefined}
                  isPoetryMode={isPoetryMode}
                  onTogglePoetryMode={() => {
                    setIsPoetryMode(!isPoetryMode);
                    showToast(!isPoetryMode ? 'تم تفعيل وضع القصائد: اكتب الشطر الأول ثم | ثم الشطر الثاني' : 'تم تعطيل وضع القصائد', 'info');
                  }}
                  onQuickSummarize={() => {
                    if (!socket?.connected) {
                      showToast('الاتصال بالخادم غير متاح حالياً لطلب الملخص.', 'error');
                      return;
                    }
                    socket.emit('chatMessage', { text: '/ملخص' });
                    showToast('تم طلب ملخص الغرفة الذكي ✨', 'info');
                  }}
                  onShowToast={showToast}
                />
              </Suspense>
            </div>
          )}

          {/* Universal Reply Banner (ميزة الرد بكل مكان) */}
          {replyingTo && (
            <div className="mb-1 px-2 py-1 bg-amber-50 border border-amber-300 rounded-lg flex items-center justify-between text-[11px] text-amber-950 shadow-xs animate-in fade-in">
              <div className="flex items-center gap-1.5 min-w-0">
                <Reply className="w-3.5 h-3.5 text-amber-700 flex-shrink-0 rotate-180" />
                <div className="font-bold text-amber-900 text-[11px] flex items-center gap-1">
                  <span>الرد على:</span>
                  {(() => {
                    const banner = bannersReady ? getUserBanner(replyingTo.username) : undefined;
                    if (banner) {
                      return (
                        <img
                          src={optimizeCloudinaryImageUrl(banner, { maxWidth: 120, quality: 'low' }) || banner}
                          alt={replyingTo.username}
                          title={replyingTo.username}
                          className="h-3.5 max-h-[16px] max-w-[110px] object-contain rounded inline-block"
                        />
                      );
                    }
                    return <span>@{getUserDisplayName(replyingTo.username)}</span>;
                  })()}
                </div>
                <span className="truncate text-slate-600 max-w-[180px] sm:max-w-md text-[11px]">{replyingTo.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                className="p-0.5 text-slate-400 hover:text-red-600 rounded-full hover:bg-white cursor-pointer transition-colors"
                title="إلغاء الرد"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <Suspense fallback={null}>
            <RoomChatComposer
              ref={roomComposerRef}
              currentUser={currentUser}
              rosterUsers={rosterUsers}
              shortcuts={shortcuts}
              curTheme={curTheme}
              falconIcon={falconIcon}
              isRecordingVoice={isRecordingVoice}
              isEmojiPickerOpen={showEmojiPicker}
              isMediaPickerOpen={showMediaPicker}
              isPlusMenuOpen={showPlusMenu}
              isCompactToolsOpen={showCompactToolsMenu}
              showFilterBell={userCanFilter}
              filterAlertsCount={Math.max(filterAlertsCount, filterAlertsList.length)}
              onNotifyTyping={notifyTyping}
              onSendMessageText={(textVal) => handleSendMessage(undefined, undefined, undefined, undefined, textVal)}
              onLeaveCurrentRoom={handleLeaveCurrentRoom}
              onToggleEmojiPicker={() => setShowEmojiPicker((v) => !v)}
              onToggleMediaPicker={() => setShowMediaPicker((v) => !v)}
              onStartVoiceRecording={() => setIsRecordingVoice(true)}
              onTogglePlusMenu={() => setShowPlusMenu((v) => !v)}
              onToggleCompactTools={() => setShowCompactToolsMenu((v) => !v)}
              onOpenFilterAlerts={() => {
                setShowFilterAlertsModal(true);
                socket?.emit('getFilterAlerts');
              }}
              onInputFocusScroll={() => {
                window.scrollTo(0, 0);
                document.body.scrollTop = 0;
                if (isNearBottomRef.current) {
                  scrollToBottom(true);
                  setTimeout(() => {
                    window.scrollTo(0, 0);
                    if (isNearBottomRef.current) scrollToBottom(true);
                  }, 50);
                  setTimeout(() => {
                    window.scrollTo(0, 0);
                    if (isNearBottomRef.current) scrollToBottom(true);
                  }, 200);
                }
              }}
              middleSlot={
                typingUsers.length > 0 ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`mb-1 px-2 py-1 rounded-xl flex items-center justify-between text-[11px] shadow-sm backdrop-blur-md animate-typing-bubble transition-all select-none border ${
                      isLightTheme
                        ? 'bg-gradient-to-r from-amber-500/15 via-amber-100/90 to-amber-500/15 border-amber-400/50 text-amber-950'
                        : 'bg-gradient-to-r from-amber-950/70 via-slate-900/85 to-amber-950/70 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="relative flex items-center justify-center shrink-0">
                        <div className={`w-5 h-5 rounded-full bg-amber-500/20 flex items-center justify-center border border-amber-400/50 ${
                          isLightTheme ? 'text-amber-700' : 'text-amber-300'
                        }`}>
                          <Edit3 className="w-2.5 h-2.5" />
                        </div>
                      </div>

                      {/* Overlapping member avatars */}
                      <div className="flex items-center -space-x-1.5 rtl:space-x-reverse shrink-0">
                        {typingUsers.slice(0, 3).map((u) => (
                          <img
                            key={u.userId}
                            src={optimizeCloudinaryImageUrl(u.avatarUrl, { isAvatar: true }) || u.avatarUrl || falconIcon}
                            alt={u.username}
                            className="w-4.5 h-4.5 rounded-full object-cover border border-amber-300/80 shadow-2xs"
                          />
                        ))}
                      </div>

                      {/* Member names + text */}
                      <div className={`truncate text-xs font-semibold flex items-center gap-1 ${isLightTheme ? 'text-slate-800' : 'text-amber-100'}`}>
                        {typingUsers.length === 1 ? (
                          <>
                            <span className="shrink-0">{typingUsers[0].flag || '🇸🇦'}</span>
                            {(() => {
                              const tBanner = bannersReady ? getUserBanner(typingUsers[0].username) : undefined;
                              if (tBanner) {
                                return (
                                  <img
                                    src={optimizeCloudinaryImageUrl(tBanner, { maxWidth: 130, quality: 'low' }) || tBanner}
                                    alt={typingUsers[0].username}
                                    className="h-4 max-h-[18px] max-w-[120px] object-contain rounded inline-block"
                                  />
                                );
                              }
                              return (
                                <span
                                  className={`font-bold truncate max-w-[130px] sm:max-w-[200px] ${isLightTheme ? 'text-amber-900' : 'text-amber-300'}`}
                                  style={resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) ? { color: resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) } : undefined}
                                >
                                  {getUserDisplayName(typingUsers[0].username, typingUsers[0].displayName)}
                                </span>
                              );
                            })()}
                            <span className={`font-normal text-[11px] sm:text-xs ${isLightTheme ? 'text-slate-600' : 'text-slate-300'}`}>
                              يكتب الآن
                            </span>
                          </>
                        ) : typingUsers.length === 2 ? (
                          <>
                            {(() => {
                              const b1 = bannersReady ? getUserBanner(typingUsers[0].username) : undefined;
                              return b1 ? (
                                <img src={optimizeCloudinaryImageUrl(b1, { maxWidth: 96, quality: 'low' }) || b1} alt={typingUsers[0].username} className="h-3.5 max-h-[16px] max-w-[80px] object-contain rounded inline-block" />
                              ) : (
                                <span
                                  className={`font-bold truncate max-w-[90px] ${isLightTheme ? 'text-amber-900' : 'text-amber-300'}`}
                                  style={resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) ? { color: resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) } : undefined}
                                >
                                  {getUserDisplayName(typingUsers[0].username, typingUsers[0].displayName)}
                                </span>
                              );
                            })()}
                            <span className={`text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>و</span>
                            {(() => {
                              const b2 = bannersReady ? getUserBanner(typingUsers[1].username) : undefined;
                              return b2 ? (
                                <img src={optimizeCloudinaryImageUrl(b2, { maxWidth: 96, quality: 'low' }) || b2} alt={typingUsers[1].username} className="h-3.5 max-h-[16px] max-w-[80px] object-contain rounded inline-block" />
                              ) : (
                                <span
                                  className={`font-bold truncate max-w-[90px] ${isLightTheme ? 'text-amber-900' : 'text-amber-300'}`}
                                  style={resolveReadableNameColor(typingUsers[1].nameColor, isLightTheme) ? { color: resolveReadableNameColor(typingUsers[1].nameColor, isLightTheme) } : undefined}
                                >
                                  {getUserDisplayName(typingUsers[1].username, typingUsers[1].displayName)}
                                </span>
                              );
                            })()}
                            <span className={`font-normal text-[11px] sm:text-xs ${isLightTheme ? 'text-slate-600' : 'text-slate-300'}`}>
                              يكتبان الآن
                            </span>
                          </>
                        ) : (
                          <>
                            {(() => {
                              const b1 = bannersReady ? getUserBanner(typingUsers[0].username) : undefined;
                              return b1 ? (
                                <img src={optimizeCloudinaryImageUrl(b1, { maxWidth: 96, quality: 'low' }) || b1} alt={typingUsers[0].username} className="h-3.5 max-h-[16px] max-w-[80px] object-contain rounded inline-block" />
                              ) : (
                                <span
                                  className={`font-bold truncate max-w-[80px] ${isLightTheme ? 'text-amber-900' : 'text-amber-300'}`}
                                  style={resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) ? { color: resolveReadableNameColor(typingUsers[0].nameColor, isLightTheme) } : undefined}
                                >
                                  {getUserDisplayName(typingUsers[0].username, typingUsers[0].displayName)}
                                </span>
                              );
                            })()}
                            <span className={`text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>و</span>
                            <span className={`font-normal text-[11px] sm:text-xs ${isLightTheme ? 'text-slate-600' : 'text-slate-300'}`}>
                              {typingUsers.length - 1} آخرون يكتبون الآن
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 3 bouncing wave dots */}
                    <div className={`flex items-center gap-1 px-2 py-0.5 rounded-full border border-amber-400/40 shrink-0 ${
                      isLightTheme ? 'bg-amber-500/15' : 'bg-amber-400/10'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full typing-dot-1 ${isLightTheme ? 'bg-amber-600' : 'bg-amber-400'}`} />
                      <span className={`w-1.5 h-1.5 rounded-full typing-dot-2 ${isLightTheme ? 'bg-amber-600' : 'bg-amber-400'}`} />
                      <span className={`w-1.5 h-1.5 rounded-full typing-dot-3 ${isLightTheme ? 'bg-amber-600' : 'bg-amber-400'}`} />
                    </div>
                  </div>
                ) : null
              }
              voiceRecorderNode={
                isRecordingVoice ? (
                  <div className="flex items-center justify-center py-0.5">
                    <Suspense fallback={null}>
                      <VoiceRecorder
                        onSendVoice={(voiceData) => {
                          handleSendMessage(undefined, undefined, undefined, voiceData);
                          const destLabel = getUploadDestinationLabel(voiceData);
                          showToast(`تم إرسال التسجيل الصوتي (${destLabel})`, voiceData.storageLocation === 'local' ? 'info' : 'success');
                        }}
                        onCancel={() => setIsRecordingVoice(false)}
                        onError={(msg) => showToast(msg, 'error')}
                      />
                    </Suspense>
                  </div>
                ) : null
              }
            />
          </Suspense>
        </div>

        {/* =========================================================================
            SIDE MODALS & PANELS (DO NOT COVER FULL SCREEN! TAKES ~84% WIDTH)
            Flush to the top border of the bottom navigation bar without covering it
           ========================================================================= */}

        {/* Semi-transparent backdrop overlay: reveals the chat underneath and closes on click */}
        {activeDrawer !== 'none' && !(activeDrawer === 'pm' && selectedPmUser && pmWindowMode === 'split') && (
          <div
            onClick={() => setActiveDrawer('none')}
            className="absolute inset-0 bg-black/50 z-30 cursor-pointer"
            title="انقر هنا لإغلاق النافذة والعودة للشات"
          />
        )}

        {/* 1. ROOMS DRAWER */}
        {activeDrawer === 'rooms' && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <RoomsDrawerPanel
                curTheme={curTheme}
                isLightTheme={isLightTheme}
                currentUser={currentUser}
                roomsList={roomsList}
                micSlots={micSlots}
                roomStatsData={roomStatsData}
                allConnectedUsers={allConnectedUsers}
                socket={socket}
                getRoleLevel={getRoleLevel}
                canCreateRoom={currentUser.role === 'hassan' || hasUserPermission(currentUser, 'canChangeRoomSettings')}
                userCanManageRoomSettings={userCanManageRoomSettings}
                userCanEditRoomBanner={userCanEditRoomBanner}
                canLockChat={userCanLockRoom}
                canLockVoice={userCanLockVoice}
                canSetSlowMode={hasUserPermission(currentUser, 'canSetSlowMode')}
                roomSettings={roomSettings}
                pinnedTopic={pinnedTopic}
                setPinnedTopic={setPinnedTopic}
                showCreateRoomModal={showCreateRoomModal}
                setShowCreateRoomModal={setShowCreateRoomModal}
                editingDrawerRoom={editingDrawerRoom}
                setEditingDrawerRoom={setEditingDrawerRoom}
                setPasswordPromptRoom={setPasswordPromptRoom}
                setRoomPasswordInput={setRoomPasswordInput}
                setShowRoomPasswordText={setShowRoomPasswordText}
                setRoomPasswordError={setRoomPasswordError}
                requestRoomSwitch={requestRoomSwitch}
                onClose={() => setActiveDrawer('none')}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 2. USERS DRAWER (قائمة الأعضاء المتواجدين والمسجلين) */}
        {activeDrawer === 'users' && (
          <Suspense fallback={null}>
            <MembersRosterDrawer
              onClose={() => setActiveDrawer('none')}
              currentUser={currentUser}
              curTheme={curTheme}
              falconIcon={falconIcon}
              searchQuery={searchUserQuery}
              onSearchChange={setSearchUserQuery}
              isCurrentUserOutside={rosterDrawerLists.isCurrentUserOutside}
              currentRoomUsers={rosterDrawerLists.currentRoomUsers}
              otherConnectedUsers={rosterDrawerLists.otherConnectedUsers}
              offlineMembers={rosterDrawerLists.offlineMembers}
              isLoadingMembers={isLoadingRegisteredMembers}
              totalOfflineCount={Math.max(0, (registeredMembersCount || allRegisteredMembers.length) - allConnectedUsers.length)}
              allowBanners={bannersReady}
              isWeakNetwork={isWeakNetwork}
              getUserBanner={getUserBanner}
              getUserDisplayName={getUserDisplayName}
              getUserFlagNumber={getUserFlagNumber}
              getCountryNameFromFlag={getCountryNameFromFlag}
              getRoleLevel={getRoleLevel}
              hasUserPermission={hasUserPermission}
              isUserIgnored={isUserIgnored}
              onOpenUserProfile={(targetUser) => setMiniProfileUser(targetUser)}
              onOpenPrivateChat={(targetUser) => {
                setSelectedPmUser(targetUser);
                setActiveDrawer('pm');
              }}
              onInsertMention={(username) => {
                insertMention(username);
                setActiveDrawer('none');
                showToast(`تمت إضافة منشن @${username} لحقل الكتابة`, 'info');
              }}
              onRevealNicks={(targetUsername) => {
                socket?.emit('revealNicks', { targetUsername });
              }}
            />
          </Suspense>
        )}

        {/* 3. WALL / الحائط DRAWER (Lazy-loaded) */}
        {activeDrawer === 'wall' && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <WallDrawerPanel
                curTheme={curTheme}
                isLightTheme={isLightTheme}
                currentUser={currentUser}
                socket={socket}
                falconIcon={falconIcon}
                bannersReady={bannersReady}
                isWeakNetwork={isWeakNetwork}
                batterySaver={batterySaver}
                shortcuts={shortcuts}
                emblemsConfig={emblemsConfig}
                showToast={showToast}
                showWallNotifsPopover={showWallNotifsPopover}
                setShowWallNotifsPopover={setShowWallNotifsPopover}
                wallActivityNotifications={wallActivityNotifications}
                setWallActivityNotifications={setWallActivityNotifications}
                onClose={() => setActiveDrawer('none')}
                storyFileInputRef={storyFileInputRef}
                handleStoryFileSelect={handleStoryFileSelect}
                storiesList={storiesList}
                setActiveStoryViewer={setActiveStoryViewer}
                wallTab={wallTab}
                setWallTab={setWallTab}
                wallPosts={wallPosts}
                wallFilter={wallFilter}
                setWallFilter={setWallFilter}
                wallTagFilter={wallTagFilter}
                setWallTagFilter={setWallTagFilter}
                bookmarkedWallIds={bookmarkedWallIds}
                isUserFriend={isUserFriend}
                getUserDisplayName={getUserDisplayName}
                getUserBanner={getUserBanner}
                getUserAvatar={getUserAvatar}
                getUserStyle={getUserStyle}
                memberBannerScale={memberBannerScale}
                memberAvatarScale={memberAvatarScale}
                openUserProfileByName={openUserProfileByName}
                formatWallTime={formatWallTime}
                formatMediaClock={formatMediaClock}
                editingWallPostId={editingWallPostId}
                setEditingWallPostId={setEditingWallPostId}
                editingWallPostText={editingWallPostText}
                setEditingWallPostText={setEditingWallPostText}
                handleDeleteWallPost={handleDeleteWallPost}
                handleSaveEditWallPost={handleSaveEditWallPost}
                floatingVideo={floatingVideo}
                setFloatingVideo={setFloatingVideo}
                setIsFloatingVideoMinimized={setIsFloatingVideoMinimized}
                handleStopFloatingVideo={handleStopFloatingVideo}
                handleStartFloatingVideo={handleStartFloatingVideo}
                setPlayingYouTubePostId={setPlayingYouTubePostId}
                floatingAudioRef={floatingAudioRef}
                floatingVideoRef={floatingVideoRef}
                setActiveMediaViewer={setActiveMediaViewer}
                handleDownloadMedia={handleDownloadMedia}
                brokenWallMediaIds={brokenWallMediaIds}
                setBrokenWallMediaIds={setBrokenWallMediaIds}
                expandedCommentsPostId={expandedCommentsPostId}
                setExpandedCommentsPostId={setExpandedCommentsPostId}
                handleDeleteWallComment={handleDeleteWallComment}
                wallCommentInput={wallCommentInput}
                setWallCommentInput={setWallCommentInput}
                showWallCommentEmojiPicker={showWallCommentEmojiPicker}
                setShowWallCommentEmojiPicker={setShowWallCommentEmojiPicker}
                wallCommentInputRef={wallCommentInputRef}
                handleAddWallComment={handleAddWallComment}
                hasMoreWallPosts={hasMoreWallPosts}
                loadingMoreWallPosts={loadingMoreWallPosts}
                setLoadingMoreWallPosts={setLoadingMoreWallPosts}
                wallLoadMoreSentinelRef={wallLoadMoreSentinelRef}
                isWallUploading={isWallUploading}
                setIsWallUploading={setIsWallUploading}
                wallUploadProgress={wallUploadProgress}
                setWallUploadProgress={setWallUploadProgress}
                wallUploadAbortRef={wallUploadAbortRef}
                wallTextInput={wallTextInput}
                setWallTextInput={setWallTextInput}
                isWallRecordingVoice={isWallRecordingVoice}
                setIsWallRecordingVoice={setIsWallRecordingVoice}
                sendWallPostResilient={sendWallPostResilient}
                handleWallMediaUpload={handleWallMediaUpload}
                showWallEmojiPicker={showWallEmojiPicker}
                setShowWallEmojiPicker={setShowWallEmojiPicker}
                wallInputRef={wallInputRef}
                handleSendWallPost={handleSendWallPost}
                showYouTubeSearchModal={showYouTubeSearchModal}
                setShowYouTubeSearchModal={setShowYouTubeSearchModal}
                ytSearchQuery={ytSearchQuery}
                setYtSearchQuery={setYtSearchQuery}
                ytSearchResults={ytSearchResults}
                isYtSearching={isYtSearching}
                ytSearchError={ytSearchError}
                setYtSearchError={setYtSearchError}
                handleSearchYouTube={handleSearchYouTube}
                handlePostYouTubeVideo={handlePostYouTubeVideo}
                canDeleteWallPost={Boolean(
                  currentUser.role === 'hassan' ||
                    hasUserPermission(currentUser, 'canDeleteWallPost')
                )}
                canEditAnyWallPost={Boolean(
                  currentUser.role === 'hassan' ||
                    getRoleLevel(currentUser.role) >= getRoleLevel('admin')
                )}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 4. PRIVATE MESSAGES / المحادثات الخاصة (محادثات منفرده لكل شخص مع عداد غير المقروء) */}
        {activeDrawer === 'pm' && !(selectedPmUser && pmWindowMode === 'split') && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <PrivateChatDrawerPanel
                {...pmThreadProps}
                pmUnlockedSession={pmUnlockedSession}
                privateMessages={privateMessages}
                unreadPerUser={unreadPerUser}
                setUnreadPerUser={setUnreadPerUser}
                setNotificationCount={setNotificationCount}
                clearUnreadForPartner={clearUnreadForPartner}
                isUserIgnored={isUserIgnored}
                pmSearchQuery={pmSearchQuery}
                setPmSearchQuery={setPmSearchQuery}
                pmShowArchived={pmShowArchived}
                setPmShowArchived={setPmShowArchived}
                pmArchivedUsers={pmArchivedUsers}
                setPmArchivedUsers={handleSetPmArchivedUsers}
                pmPinnedUsers={pmPinnedUsers}
                setPmPinnedUsers={handleSetPmPinnedUsers}
                pmMutedUsers={pmMutedUsers}
                setPmMutedUsers={handleSetPmMutedUsers}
                getUserFlagNumber={getUserFlagNumber}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}
        {/* 6. SETTINGS DRAWER / الإعدادات */}
        {activeDrawer === 'settings' && (
          <Suspense fallback={null}>
            <SettingsDrawer
            onClose={() => setActiveDrawer('none')}
            curTheme={curTheme}
            currentUser={currentUser}
            falconIcon={falconIcon}
            profileVisitorsCount={profileVisitorsList.length}
            onOpenProfileVisitors={() => {
              socket?.emit('getProfileVisitors');
              setShowProfileVisitorsModal(true);
            }}
            onOpenMembershipDesign={() => setShowMembershipDesignModal(true)}
            isMembershipLocked={!userCanUseAvatarFrame && !userCanUseMemberBg && !userCanManageMembershipCatalog}
            hasActiveMembershipStyle={Boolean(currentUser.avatarFrame || currentUser.memberBg || currentUser.profileBg)}
            canManageCurrentRoom={Boolean(userCanManageRoomSettings || userCanEditRoomBanner)}
            onOpenRoomSettings={() => {
              setIsRoomSettingsModalOpen(true);
            }}
            settingName={settingName}
            onChangeSettingName={setSettingName}
            settingQuote={settingQuote}
            onChangeSettingQuote={setSettingQuote}
            settingNameColor={settingNameColor}
            onChangeNameColor={handleUpdateNameColor}
            settingTextColor={settingTextColor}
            onChangeTextColor={handleUpdateTextColor}
            settingStatusColor={settingStatusColor}
            onChangeStatusColor={handleUpdateStatusColor}
            uiScalePercent={uiScalePercent}
            onChangeUiScalePercent={handleUpdateUiScalePercent}
            settingAvatar={settingAvatar}
            onChangeSettingAvatar={setSettingAvatar}
            onUploadAvatar={(e) =>
              handleFileUpload(
                e,
                (dataUrl) => {
                  setSettingAvatar(dataUrl);
                  showToast('تم تحميل صورتك بنجاح! اضغط حفظ لتثبيتها', 'success');
                },
                { purpose: 'avatar' }
              )
            }
            onRemoveAvatar={() => {
              setSettingAvatar('');
              socket?.emit('updateProfile', { avatarUrl: '' });
              showToast('تم حذف صورتك الشخصية والعودة للصورة الافتراضية بنجاح 🗑️', 'info');
            }}
            onSaveSettings={handleSaveSettings}
            isPmDisabled={isPmDisabled}
            onTogglePmDisabled={() => {
              const nextState = !isPmDisabled;
              const nextPrivacyMode: 'all' | 'friends' | 'none' = nextState ? 'none' : 'all';
              setIsPmDisabled(nextState);
              setPmPrivacyMode(nextPrivacyMode);
              if (currentUser) {
                setCurrentUser({ ...currentUser, isPmDisabled: nextState, pmPrivacyMode: nextPrivacyMode });
              }
              socket?.emit('updateProfile', { isPmDisabled: nextState });
              socket?.emit('updateUserPreferences', { pmPrivacyMode: nextPrivacyMode, hideTypingAndRead });
              showToast(
                nextState
                  ? '🔒 تم تعطيل وقفل استلام المحادثات الخاصة بنجاح.'
                  : '🔓 تم تفعيل استلام المحادثات الخاصة بنجاح.',
                nextState ? 'info' : 'success'
              );
            }}
            allNotificationsDisabled={allNotificationsDisabled}
            onToggleAllNotifications={() => {
              const nextState = !allNotificationsDisabled;
              setAllNotificationsDisabled(nextState);
              allNotificationsDisabledRef.current = nextState;
              saveUserPrefs({ notificationsDisabled: nextState });
              sounds.setMuted(nextState);
              setSoundsMuted(nextState);
              showToast(
                nextState
                  ? '🔕 تم تعطيل كافة التنبيهات والأصوات والإشعارات بالكامل (صامت تام).'
                  : '🔔 تم تفعيل التنبيهات والأصوات والإشعارات بنجاح.',
                nextState ? 'info' : 'success'
              );
            }}
            keepAlivePlayerEnabled={keepAlivePlayerEnabled}
            isKeepAlivePlayingState={isKeepAlivePlayingState}
            isKeepAlivePaused={isKeepAliveManuallyPaused()}
            onToggleKeepAliveEnabled={() => {
              const nextState = !keepAlivePlayerEnabled;
              setKeepAlivePlayerEnabled(nextState);
              saveUserPrefs({ keepalivePlayer: nextState });
              if (nextState) {
                startSilentAudioKeepAlive(
                  buildKeepAliveMediaInfo(currentUser?.username, currentUser?.room)
                );
                const nowPlaying = isKeepAliveAudioPlaying();
                setIsKeepAlivePlayingState(nowPlaying);
                showToast(
                  nowPlaying
                    ? 'تم تفعيل مشغل الشات وإبقاء الاتصال حياً في شريط الإشعارات 📱🟢'
                    : 'تم تفعيل مشغل الخلفية وسيعمل تلقائياً فور انتهاء المايك أو الوسائط الحالية 📱🟢',
                  'success'
                );
              } else {
                stopSilentAudioKeepAlive('user-toggle');
                setIsKeepAlivePlayingState(false);
                showToast('تم إيقاف مشغل الشات في شريط الإشعارات ⏹️', 'info');
              }
            }}
            onToggleKeepAlivePause={() => {
              if (isKeepAlivePlayingState) {
                pauseKeepAliveAudio(true);
                setIsKeepAlivePlayingState(false);
                showToast('تم إيقاف المشغل مؤقتاً ⏸️', 'info');
              } else if (mediaSessionManager.isCallModeActive()) {
                resumeKeepAliveAudio(true);
                showToast('المشغل جاهز وسيعمل تلقائياً فور النزول من المايك أو انتهاء المكالمة 🎙️', 'info');
              } else {
                resumeKeepAliveAudio(true);
                setIsKeepAlivePlayingState(isKeepAliveAudioPlaying());
                showToast('تم استئناف المشغل في شريط الإشعارات ▶️', 'success');
              }
            }}
            localWeakNetMode={localWeakNetMode}
            onToggleWeakNetMode={() => {
              const next = !localWeakNetMode;
              setLocalWeakNetMode(next);
              setUserLocalWeakNetOverride(next ? 'weak' : 'inherit');
              showToast(
                next
                  ? 'تم تفعيل وضع الإنترنت الضعيف وتوفير البيانات على جهازك 📶'
                  : 'تم الرجوع إلى الوضع التلقائي المعتمد في الشات ⚡',
                'info'
              );
            }}
            soundsMuted={soundsMuted}
            onToggleSoundsMuted={() => {
              const nextMute = !soundsMuted;
              setSoundsMuted(nextMute);
              sounds.setMuted(nextMute);
              showToast(nextMute ? 'تم كتم جميع التنبيهات الصوتية 🔇' : 'تم تفعيل الأصوات 🔔', 'info');
            }}
            testingSequence={testingSequence}
            onPlayToneSequence={handlePlayToneSequence}
            selectedAlertSound={selectedAlertSound}
            onChangeAlertSound={(sId) => {
              setSelectedAlertSound(sId);
              sounds.setAlertSound(sId);
              sounds.previewAlertSound(sId);
              showToast('تم حفظ نغمة الإشعار العام 📢', 'success');
            }}
            onPreviewAlertSound={(sId) => sounds.previewAlertSound(sId)}
            selectedPrivateSound={selectedPrivateSound}
            onChangePrivateSound={(sId) => {
              setSelectedPrivateSound(sId);
              sounds.setPrivateSound(sId);
              sounds.previewPrivateSound(sId);
              showToast('تم حفظ نغمة الرسائل الخاصة 💬', 'success');
            }}
            onPreviewPrivateSound={(sId) => sounds.previewPrivateSound(sId)}
            selectedMentionSound={selectedMentionSound}
            onChangeMentionSound={(sId) => {
              setSelectedMentionSound(sId);
              sounds.setMentionSound(sId);
              sounds.previewMentionSound(sId);
              showToast('تم حفظ نغمة الإشارة @ بالاسم 🔔', 'success');
            }}
            onPreviewMentionSound={(sId) => sounds.previewMentionSound(sId)}
            selectedMsgSound={selectedMsgSound}
            onChangeMsgSound={(sId) => {
              setSelectedMsgSound(sId);
              sounds.setMessageSound(sId);
              sounds.previewMessageSound(sId);
              showToast('تم حفظ نغمة رسائل الغرفة 🔔', 'success');
            }}
            onPreviewMsgSound={(sId) => sounds.previewMessageSound(sId)}
            selectedJoinSound={selectedJoinSound}
            onChangeJoinSound={(sId) => {
              setSelectedJoinSound(sId);
              sounds.setJoinSound(sId);
              sounds.previewJoinSound(sId);
              showToast('تم حفظ نغمة دخول الأعضاء بنجاح', 'success');
            }}
            onPreviewJoinSound={(sId) => sounds.previewJoinSound(sId)}
            ignoredUsers={ignoredUsers}
            onClearIgnoredUsers={() => {
              setIgnoredUsers([]);
              removeMigratedStorage('local', APP_LOCAL_KEYS.IGNORED_USERS);
              socket?.emit('updateIgnoredUsers', { ignoredUsers: [] });
              showToast('تم إفراغ قائمة التجاهل بالكامل ✔️', 'info');
            }}
            onUnignoreUser={toggleIgnoreUser}
            onOpenChangePassword={() => {
              if (currentUser?.role === 'guest') {
                showToast('الزوار لا يملكون كلمة مرور.', 'error');
                return;
              }
              openAppPrompt(
                'التحقق من كلمة المرور الحالية',
                'أدخل كلمة المرور الحالية لحسابك أولاً:',
                '',
                (currP) => {
                  const trimmedCurr = (currP || '').trim();
                  if (!trimmedCurr) {
                    showToast('يجب إدخال كلمة المرور الحالية للمتابعة.', 'error');
                    return;
                  }
                  openAppPrompt(
                    'تغيير كلمة المرور',
                    'أدخل كلمة المرور الجديدة لحسابك (6 أحرف على الأقل):',
                    '',
                    (newP) => {
                      const trimmedNew = (newP || '').trim();
                      if (trimmedNew.length >= 6) {
                        if (!socket?.connected) {
                          showToast('الاتصال بالخادم غير متاح حالياً لتغيير كلمة المرور.', 'error');
                          return;
                        }
                        socket.emit(
                          'updateProfile',
                          { currentPassword: trimmedCurr, password: trimmedNew, silent: true },
                          (res?: { ok?: boolean; error?: string }) => {
                            if (res?.ok) {
                              showToast('تم تغيير كلمة المرور بنجاح 🔒', 'success');
                            } else {
                              showToast(res?.error || 'تعذر تغيير كلمة المرور، تحقق من كلمة المرور الحالية.', 'error');
                            }
                          }
                        );
                      } else if (trimmedNew.length > 0) {
                        showToast('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل', 'error');
                      }
                    },
                    'كلمة المرور الجديدة',
                    'password'
                  );
                },
                'كلمة المرور الحالية',
                'password'
              );
            }}
            roleInfo={getRoleBadge(currentUser.role)}
            isSupremeHassan={currentUser.role === 'hassan'}
            onSwitchTestRole={(role) => handleAdminAction('updateRole', currentUser.username, role)}
            canOpenAdminPanel={
              currentUser.role === 'hassan' ||
              userCanAccessControlPanel
            }
            adminUrl={buildStandaloneAdminUrl('moderation')}
            onExitChat={requestExitConfirmation}
            batterySaver={batterySaver}
            onToggleBatterySaver={handleToggleBatterySaver}
            entranceEffectEnabled={entranceEffectEnabled}
            onToggleEntranceEffect={handleToggleEntranceEffect}
            liveGiftOverlayEnabled={liveGiftOverlayEnabled}
            onToggleLiveGiftOverlay={handleToggleLiveGiftOverlay}
            onOpenPmPrivacy={() => setShowPmPrivacyModal(true)}
            onOpenAccountSecurity={() => setShowAccountSecurityModal(true)}
          />
          </Suspense>
        )}

        {/* 7. MEMBER PROFILE MODAL (Lazy-loaded) */}
        {activeDrawer === 'profile' && profileTargetUser && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <MemberProfileDrawer
                curTheme={curTheme}
                isLightTheme={isLightTheme}
                currentUser={currentUser}
                profileTargetUser={profileTargetUser}
                setProfileTargetUser={setProfileTargetUser}
                falconIcon={falconIcon}
                bannersReady={bannersReady}
                isWeakNetwork={isWeakNetwork}
                socket={socket}
                onClose={() => setActiveDrawer('none')}
                getUserDisplayName={getUserDisplayName}
                getUserFlagNumber={getUserFlagNumber}
                getRoleBadge={getRoleBadge}
                getRoleLevel={getRoleLevel}
                hasUserPermission={hasUserPermission}
                profileHighlightsMap={profileHighlightsMap}
                showArchivedStoriesPanel={showArchivedStoriesPanel}
                setShowArchivedStoriesPanel={setShowArchivedStoriesPanel}
                myArchivedStories={myArchivedStories}
                setActiveMediaViewer={setActiveMediaViewer}
                handleLikeUserProfile={handleLikeUserProfile}
                onOpenPmWithUser={(user) => {
                  setSelectedPmUser(user);
                  setActiveDrawer('pm');
                }}
                onMentionUser={(username) => {
                  insertMention(username);
                  setActiveDrawer('none');
                  showToast(`تمت إضافة منشن @${username} لحقل الكتابة 🔔`, 'info');
                }}
                onOpenGiftModal={(user) => {
                  setGiftModalTarget(user);
                  const gifts = emblemsConfig.items.filter((i) => i.type === 'gift');
                  const fallback = DEFAULT_EMBLEMS.filter((i) => i.type === 'gift');
                  const firstGift = gifts[0] || fallback[0];
                  if (firstGift) setSelectedGiftId(firstGift.id);
                }}
                isUserFriend={isUserFriend}
                onToggleFriend={(targetUName) => {
                  setUserFriends((prev) => {
                    const exists = prev.some((f) => f.toLowerCase() === targetUName.toLowerCase());
                    const next = exists ? prev.filter((f) => f.toLowerCase() !== targetUName.toLowerCase()) : [...prev, targetUName];
                    socket?.emit('updateFriendsList', { friends: next });
                    showToast(
                      exists ? `تمت إزالة [${targetUName}] من قائمة أصدقائك.` : `تمت إضافة [${targetUName}] لقائمة أصدقائك المقربين VIP ⭐`,
                      'success'
                    );
                    return next;
                  });
                }}
                isUserIgnored={isUserIgnored}
                toggleIgnoreUser={toggleIgnoreUser}
                showToast={showToast}
                handleAdminAction={handleAdminAction}
                onOpenWarningModal={(user) => {
                  setWarningModalTarget(user);
                  setCustomWarningText('');
                }}
                openAppPrompt={openAppPrompt}
                openAppConfirm={openAppConfirm}
                onOpenBannerPicker={(user) => {
                  setBannerPickerTargetUser(user);
                  setCustomBannerUrlInput(user.nameBannerUrl || '');
                  setShowBannerPickerModal(true);
                }}
                profileEditName={profileEditName}
                setProfileEditName={setProfileEditName}
                profileEditQuote={profileEditQuote}
                setProfileEditQuote={setProfileEditQuote}
                profileEditLikes={profileEditLikes}
                setProfileEditLikes={setProfileEditLikes}
                profileEditPoints={profileEditPoints}
                setProfileEditPoints={setProfileEditPoints}
                profileMoveRoom={profileMoveRoom}
                setProfileMoveRoom={setProfileMoveRoom}
                profileEditRole={profileEditRole}
                setProfileEditRole={setProfileEditRole}
                roomsList={roomsList}
                rolesConfig={rolesConfig}
                handleFileUpload={handleFileUpload}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        </div>

        {/* BOTTOM TAB BAR: COMPACT HALF-HEIGHT WITH INDIVIDUAL 4-SIDED FRAMES (Always visible below drawers) */}
        <nav
          aria-label="التنقل السفلي"
          className={`flex-shrink-0 relative z-50 ${curTheme.bottomBarBg} ${curTheme.bottomBarText} border-t ${curTheme.bottomBarBorder} px-1 py-0.5 text-center text-[9.5px] sm:text-[10.5px] leading-none font-bold grid grid-cols-5 gap-1 overflow-visible shadow-2xl`}
        >
          {(() => {
            const inactiveFrameClass = isLightTheme
              ? 'border border-slate-400/80 bg-white/80 text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.12),inset_0_1px_0_rgba(255,255,255,0.85)] hover:bg-white hover:border-amber-600/80 hover:text-slate-950'
              : 'border border-white/25 bg-white/[0.06] text-slate-200 shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-white/[0.12] hover:border-amber-300/60 hover:text-white';
            const activeFrameClass = isLightTheme
              ? 'border-2 border-amber-600 bg-amber-500/20 text-slate-950 font-black shadow-[0_0_6px_rgba(217,119,6,0.28),inset_0_0_6px_rgba(217,119,6,0.16)]'
              : 'border-2 border-amber-400 bg-amber-500/22 text-amber-200 font-black shadow-[0_0_8px_rgba(251,191,36,0.35),inset_0_0_6px_rgba(251,191,36,0.2)]';
            const totalUnreadPmCount = Object.values(unreadPerUser).reduce((acc, count) => acc + (count || 0), 0);
            const unreadSendersCount = Object.keys(unreadPerUser).filter((userKey) => (unreadPerUser[userKey] || 0) > 0).length;
            const hasUnreadPm = totalUnreadPmCount > 0;

            const uniqueOnlineNames = new Set<string>();
            if (Array.isArray(allConnectedUsers)) {
              allConnectedUsers.forEach((u) => {
                if (u?.username && u.presenceState !== 'offline') uniqueOnlineNames.add(u.username.toLowerCase());
              });
            }
            if (Array.isArray(rosterUsers)) {
              rosterUsers.forEach((u) => {
                if (u?.username && u.presenceState !== 'offline') uniqueOnlineNames.add(u.username.toLowerCase());
              });
            }
            if (currentUser?.username) {
              uniqueOnlineNames.add(currentUser.username.toLowerCase());
            }
            const realOnlineCount = uniqueOnlineNames.size > 0 ? uniqueOnlineNames.size : (onlineCount || 1);

            return (
              <>
                <button
                  type="button"
                  onClick={() => setActiveDrawer(activeDrawer === 'settings' ? 'none' : 'settings')}
                  className={`h-[24px] min-h-0 px-0.5 sm:px-1.5 py-0 rounded-md flex flex-row items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap overflow-visible transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    activeDrawer === 'settings' ? activeFrameClass : inactiveFrameClass
                  }`}
                >
                  <Settings className="w-3 h-3 shrink-0" />
                  <span>الضبط</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = activeDrawer === 'wall' ? 'none' : 'wall';
                    setActiveDrawer(next);
                  }}
                  className={`h-[24px] min-h-0 px-0.5 sm:px-1.5 py-0 rounded-md flex flex-row items-center justify-center gap-0.5 sm:gap-1 relative whitespace-nowrap overflow-visible transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    activeDrawer === 'wall' ? activeFrameClass : inactiveFrameClass
                  }`}
                >
                  <div className="relative shrink-0">
                    {unreadWallCount > 0 && (
                      <span className="absolute -inset-0.5 rounded-full bg-gradient-to-r from-emerald-400 via-amber-500 to-emerald-400 opacity-80 blur-xs animate-pulse" />
                    )}
                    <MessageCircle
                      className={`w-3 h-3 relative z-10 transition-transform ${
                        unreadWallCount > 0
                          ? `${isLightTheme ? 'text-emerald-600' : 'text-emerald-300'} drop-shadow-[0_0_8px_rgba(16,185,129,0.95)] animate-pulse scale-105`
                          : ''
                      }`}
                    />
                    {unreadWallCount > 0 && (
                      <span
                        title={`منشورات ورسائل حائط جديدة: ${unreadWallCount}`}
                        className="absolute -top-2 -right-2 z-20 min-w-[13px] h-[13px] px-0.5 rounded-full bg-emerald-600 text-white text-[8px] font-black flex items-center justify-center border border-emerald-300 shadow-sm tabular-nums"
                      >
                        {unreadWallCount > 99 ? '99+' : unreadWallCount}
                      </span>
                    )}
                  </div>
                  <span
                    className={`relative z-10 flex items-center ${
                      unreadWallCount > 0
                        ? `${isLightTheme ? 'text-emerald-700' : 'text-emerald-300'} font-black`
                        : ''
                    }`}
                  >
                    <span>الحائط</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveDrawer(activeDrawer === 'rooms' ? 'none' : 'rooms')}
                  className={`h-[24px] min-h-0 px-0.5 sm:px-1.5 py-0 rounded-md flex flex-row items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap overflow-visible transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    activeDrawer === 'rooms' ? activeFrameClass : inactiveFrameClass
                  }`}
                >
                  <Hash className="w-3 h-3 shrink-0" />
                  <span>الغرف</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (activeDrawer === 'pm') {
                      setActiveDrawer('none');
                    } else {
                      setSelectedPmUser(null);
                      setActiveDrawer('pm');
                    }
                  }}
                  className={`h-[24px] min-h-0 px-0.5 sm:px-1.5 py-0 rounded-md flex flex-row items-center justify-center gap-0.5 sm:gap-1 relative whitespace-nowrap overflow-visible transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    activeDrawer === 'pm' ? activeFrameClass : inactiveFrameClass
                  }`}
                >
                  <div className="relative shrink-0">
                    {hasUnreadPm && (
                      <span className="absolute -inset-0.5 rounded-full bg-gradient-to-r from-rose-500 via-amber-400 to-rose-500 opacity-90 blur-xs animate-pulse" />
                    )}
                    <MessageCircle
                      className={`w-3 h-3 relative z-10 transition-transform ${
                        hasUnreadPm
                          ? `${isLightTheme ? 'text-rose-600' : 'text-rose-400'} drop-shadow-[0_0_8px_rgba(244,63,94,0.95)] animate-pulse scale-105`
                          : ''
                      }`}
                    />
                    {hasUnreadPm && (
                      <span
                        title={`رسائل خاصة غير مقروءة: ${totalUnreadPmCount} (من ${unreadSendersCount} شخص)`}
                        className="absolute -top-2 -right-2 z-20 min-w-[13px] h-[13px] px-0.5 rounded-full bg-rose-600 text-white text-[8px] font-black flex items-center justify-center border border-amber-300 shadow-sm tabular-nums"
                      >
                        {totalUnreadPmCount > 99 ? '99+' : totalUnreadPmCount}
                      </span>
                    )}
                  </div>
                  <span
                    className={`relative z-10 flex items-center justify-center ${
                      hasUnreadPm
                        ? `${isLightTheme ? 'text-rose-700' : 'text-rose-300'} font-black`
                        : ''
                    }`}
                  >
                    <span>خاص</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveDrawer(activeDrawer === 'users' ? 'none' : 'users')}
                  className={`h-[24px] min-h-0 px-0.5 sm:px-1.5 py-0 rounded-md flex flex-row items-center justify-center gap-0.5 sm:gap-1 whitespace-nowrap overflow-visible transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    activeDrawer === 'users' ? activeFrameClass : inactiveFrameClass
                  }`}
                  title={`المتصلون حالياً: ${realOnlineCount} عضو`}
                >
                  <Users className="w-3 h-3 shrink-0" />
                  <span className="tabular-nums">{realOnlineCount}</span>
                </button>
              </>
            );
          })()}
        </nav>

        {/* Urgent Critical Broadcast Popup Modal (لجميع الغرف) */}
        {criticalBroadcast && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setCriticalBroadcast(null);
            }}
            className="fixed inset-0 z-[9995] bg-black/85 flex items-center justify-center p-4 animate-in fade-in"
          >
            <div className="bg-gradient-to-b from-[#2a1313] via-[#1a0c0c] to-[#2a1313] border-2 border-red-500 rounded-3xl w-full max-w-sm p-5 text-center space-y-4 shadow-2xl text-slate-100">
              <div className="w-16 h-16 rounded-full bg-red-600/30 border-2 border-red-500 flex items-center justify-center mx-auto text-red-400">
                <Megaphone className="w-9 h-9 animate-pulse" />
              </div>
              <div>
                <h3 className="text-base font-black text-red-300 flex items-center justify-center gap-1.5">
                  <span>📢 {criticalBroadcast.title}</span>
                </h3>
                <p className="text-[11px] text-amber-300 font-bold mt-1">
                  مرسل من [{getRoleBadge(criticalBroadcast.senderRole).short}]: {criticalBroadcast.sender} • {criticalBroadcast.time}
                </p>
              </div>
              <div className="p-3.5 bg-red-950/50 border border-red-700/60 rounded-2xl text-xs text-white leading-relaxed font-bold shadow-inner">
                {criticalBroadcast.text}
              </div>
              <button
                type="button"
                onClick={() => setCriticalBroadcast(null)}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-600 hover:from-red-700 hover:to-rose-700 text-white font-black text-xs shadow-lg cursor-pointer"
              >
                حسناً، فهمت التوجيه الإداري 🦅
              </button>
            </div>
          </div>
        )}

        {/* Private 1-on-1 Audio/Video Call Overlay (شاشة ومودال الاتصال الخاص) */}
        {(incomingCall || activeCall) && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <PrivateCallOverlay
                socket={socket}
                incomingCall={incomingCall}
                activeCall={activeCall}
                onAcceptIncoming={handleAcceptIncomingCall}
                onRejectIncoming={handleRejectIncomingCall}
                onEndActiveCall={handleEndActiveCall}
                consumeEarlySignals={consumeEarlyCallSignals}
                onSignalListenerChange={handleCallOverlaySignalListenerChange}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* Received Official Warning Modal with Manual Written Reply */}
        {receivedOfficialWarning && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) dismissCurrentOfficialWarning();
            }}
            className="fixed inset-0 z-[9995] bg-black/85 flex items-center justify-center p-4 animate-in fade-in"
          >
            <div className="bg-[#241a12] border-2 border-red-500 rounded-3xl w-full max-w-sm p-5 text-center space-y-3.5 shadow-2xl text-slate-100">
              <div className="w-16 h-16 rounded-full bg-red-600/20 border-2 border-red-500 flex items-center justify-center mx-auto text-red-500">
                <AlertTriangle className="w-10 h-10 animate-bounce" />
              </div>
              <div>
                <h3 className="text-base font-black text-red-400">⚠️ إنذار وتنبيه إداري رسمي</h3>
                <p className="text-xs text-slate-300 mt-1">صادر من المشرف: {receivedOfficialWarning.from}</p>
                {pendingWarningsQueue.length > 0 && (
                  <p className="text-[11px] text-amber-300 font-bold mt-0.5">
                    لديك {pendingWarningsQueue.length} تنبيه إداري إضافي في الانتظار
                  </p>
                )}
              </div>
              <div className="p-3 bg-red-950/40 border border-red-700/60 rounded-xl text-xs text-red-200 leading-relaxed font-bold">
                {receivedOfficialWarning.text}
              </div>

              {/* Manual Written Reply Input (الرد على التنبيه بكتابة يدوية) */}
              <div className="space-y-2 text-right">
                <label className="text-xs font-bold text-amber-300 block">
                  الرد والتوضيح للإدارة (كتابة يدوية):
                </label>
                <textarea
                  name="official_warning_reply"
                  id="official_warning_reply"
                  autoComplete="off"
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  spellCheck={true}
                  data-form-type="other"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  value={warningReplyInput}
                  onChange={(e) => setWarningReplyInput(e.target.value)}
                  placeholder="اكتب ردك وتوضيحك هنا ليتم إرساله فوراً للمشرف..."
                  rows={2}
                  className="w-full p-2 text-xs bg-black/60 border border-amber-600/50 rounded-xl text-white outline-none focus:border-amber-400 resize-none font-medium"
                />
                <button
                  type="button"
                  disabled={!warningReplyInput.trim()}
                  onClick={handleSendWarningReply}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 shadow transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>إرسال ردك وتوضيحك للإدارة ✉️</span>
                </button>
              </div>

              <button
                type="button"
                onClick={dismissCurrentOfficialWarning}
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer border border-slate-700"
              >
                إغلاق والتعهد بالالتزام 🤝
              </button>
            </div>
          </div>
        )}

        {/* Password Protected Room Entry Modal */}
        {passwordPromptRoom && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPasswordPromptRoom(null);
                setRoomPasswordInput('');
                setRoomPasswordError(null);
              }
            }}
            className="fixed inset-0 z-[9990] bg-black/80 flex items-center justify-center p-4 backdrop-blur-xs animate-in fade-in"
          >
            <div className="w-full max-w-sm bg-slate-900 border border-amber-500/50 rounded-2xl p-5 shadow-2xl text-right space-y-4 text-slate-100">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-black text-sm text-amber-300">غرفة محمية برمز سري</h3>
                    <p className="text-[11px] text-slate-400 font-bold">{passwordPromptRoom.name}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordPromptRoom(null);
                    setRoomPasswordInput('');
                    setRoomPasswordError(null);
                  }}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-xs cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 block">
                  أدخل كلمة المرور لدخول الغرفة:
                </label>
                <div className="relative">
                  <input
                    type={showRoomPasswordText ? 'text' : 'password'}
                    autoFocus
                    value={roomPasswordInput}
                    onChange={(e) => {
                      setRoomPasswordInput(e.target.value);
                      if (roomPasswordError) setRoomPasswordError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleConfirmRoomPassword();
                    }}
                    placeholder="كلمة المرور..."
                    className="w-full bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-xl px-3 py-2 text-xs text-white outline-none pl-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRoomPasswordText(!showRoomPasswordText)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showRoomPasswordText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {roomPasswordError && (
                  <p className="text-[11px] text-rose-400 font-bold flex items-center gap-1 mt-1">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>{roomPasswordError}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleConfirmRoomPassword}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 font-black text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>دخول الغرفة 🚀</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordPromptRoom(null);
                    setRoomPasswordInput('');
                    setRoomPasswordError(null);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition-all cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 1. HQ Audio Equalizer, Modulators & Voice Studio */}
        {showAudioStudio && (
          <ModalErrorBoundary>
            <Suspense fallback={<div className="fixed inset-0 z-[9985] flex items-center justify-center bg-black/70 backdrop-blur-xs text-amber-300 text-xs font-bold animate-in fade-in" dir="rtl">جاري فتح استوديو الصوت... 🎙️</div>}>
              <AudioEqualizerAndEffects
                isOpen={showAudioStudio}
                onClose={() => setShowAudioStudio(false)}
                isVoiceActive={currentUser?.micSlot !== null}
                onToggleVoice={() => {
                  if (currentUser?.micSlot !== null) {
                    handleDropMic();
                  } else {
                    const freeSlot = micSlots.find((s) => !s.user)?.slotNumber || 1;
                    handleTakeMic(freeSlot);
                  }
                }}
                onShowToast={showToast}
                onApplyAudioSettings={(settings) => {
                  audioManagerRef.current?.applyStudioSettings({
                    effect: settings.effect,
                    micGain: settings.micGain,
                    spatialPan: settings.spatialPan,
                    djDuckMode: settings.djDuckMode,
                    noiseSuppression: settings.noiseSuppression,
                    echoCancellation: settings.echoCancellation
                  });
                  setSmartIsolationStatus((prev) => ({
                    ...prev,
                    enabled: Boolean(settings.echoCancellation && settings.noiseSuppression)
                  }));
                }}
                onSetMicMuted={(muted) => {
                  const actualMuted = audioManagerRef.current?.setMutedState(muted) ?? muted;
                  setCurrentUser((prev) => (prev ? { ...prev, isMuted: actualMuted } : null));
                }}
                activeMicSpeakers={micSlots.filter((s) => s.user).map((s) => s.user!.displayName || s.user!.username)}
                raiseHandQueue={raiseHandQueue}
                isHandRaised={Boolean(
                  currentUser &&
                    raiseHandQueue.some((q) => q.username.toLowerCase() === currentUser.username.toLowerCase())
                )}
                onToggleRaiseHand={() => {
                  if (!socket || !currentUser) return;
                  const raised = raiseHandQueue.some(
                    (q) => q.username.toLowerCase() === currentUser.username.toLowerCase()
                  );
                  socket.emit(raised ? 'cancelMicRaiseHand' : 'requestMicRaiseHand');
                }}
                externalSmartIsolation={smartIsolationStatus.enabled}
                initialStudioSettings={audioManagerRef.current?.getStudioSettings()}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 2. Identity, Profile, Frames, Badges & Streaks Studio */}
        {showIdentityStudio && (
          <ModalErrorBoundary>
            <Suspense fallback={<div className="fixed inset-0 z-[9985] flex items-center justify-center bg-black/70 backdrop-blur-xs text-amber-300 text-xs font-bold animate-in fade-in" dir="rtl">جاري فتح استوديو الملف الشخصي... 🖼️</div>}>
              <IdentityProfileStudio
                isOpen={showIdentityStudio}
                onClose={() => setShowIdentityStudio(false)}
                currentUser={currentUser || { id: '', username: 'زائر', role: 'guest', likes: 0, points: 0, statusQuote: '', flag: '🇾🇪' }}
                activeFrame={currentUser?.avatarFrame || userFrame}
                onChangeFrame={(nextFrame) => {
                  setUserFrame(nextFrame);
                  saveUserPrefs({ userFrame: nextFrame });
                  if (socket && userCanUseAvatarFrame) {
                    socket.emit('updateMembershipDesign', { avatarFrame: nextFrame });
                  }
                }}
                userMood={userMood}
                onChangeMood={setUserMood}
                nameGradient={nameGradient}
                onChangeNameGradient={handleUpdateNameGradient}
                onUpdateStatusQuote={(q) => {
                  setSettingQuote(q);
                  if (socket) socket.emit('updateProfile', { statusQuote: q });
                }}
                statusColor={settingStatusColor}
                onChangeStatusColor={(c) => handleUpdateStatusColor(c, { immediate: true })}
                onShowToast={showToast}
                socket={socket}
                friends={userFriends}
                dailyStreak={dailyStreakCount}
                dailyRewardClaimedToday={dailyRewardClaimedToday}
                designCatalog={membershipDesignCatalog}
                rolesConfig={rolesConfig}
                roleLabel={currentUser ? getRoleBadge(currentUser.role).short : undefined}
                onUpdateFriends={(next) => {
                  setUserFriends(next);
                  socket?.emit('updateFriendsList', { friends: next });
                }}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 4. Themes, Wallpapers & Typography Center */}
        {showThemesModal && (
          <ModalErrorBoundary>
            <Suspense fallback={<div className="fixed inset-0 z-[9985] flex items-center justify-center bg-black/70 backdrop-blur-xs text-amber-300 text-xs font-bold animate-in fade-in" dir="rtl">جاري فتح الثيمات والخلفيات... 🎨</div>}>
              <ThemeAndWallpaperCenter
                isOpen={showThemesModal}
                onClose={() => setShowThemesModal(false)}
                activeTheme={activeTheme}
                customThemes={customThemes}
                onChangeTheme={handleUpdateTheme}
                activeWallpaper={activeWallpaper}
                onChangeWallpaper={handleUpdateWallpaper}
                fontFamily={fontFamily}
                onChangeFontFamily={handleUpdateFontFamily}
                chatFontSize={chatFontSize}
                onChangeFontSize={handleUpdateFontSize}
                chatFontWeight={chatFontWeight}
                onChangeFontWeight={handleUpdateFontWeight}
                bubbleStyle={bubbleStyle}
                onChangeBubbleStyle={handleUpdateBubbleStyle}
                nameColor={settingNameColor}
                onChangeNameColor={handleUpdateNameColor}
                textColor={settingTextColor}
                onChangeTextColor={handleUpdateTextColor}
                statusColor={settingStatusColor}
                onChangeStatusColor={handleUpdateStatusColor}
                eyeComfort={eyeComfort}
                onToggleEyeComfort={() => {
                  const next = !eyeComfort;
                  setEyeComfort(next);
                  saveUserPrefs({ eyeComfort: next });
                }}
                isNightMode={isNightMode}
                onToggleNightMode={toggleNightMode}
                isHighContrastMode={isHighContrastMode}
                onToggleHighContrastMode={toggleHighContrastMode}
                soundVolume={soundVolume}
                onChangeSoundVolume={(v) => {
                  setSoundVolume(v);
                  sounds.setMasterVolume(v / 100);
                  saveUserPrefs({ soundVolume: v });
                }}
                particlesEnabled={particlesEnabled}
                onToggleParticles={() => {
                  const next = !particlesEnabled;
                  setParticlesEnabled(next);
                  saveUserPrefs({ particles: next });
                }}
                currentUserRole={currentUser?.role}
                canBroadcastGlobal={canBroadcastGlobalAppearance(currentUser)}
                canManageColorStudio={Boolean(
                  currentUser &&
                    (currentUser.role === 'hassan' || hasUserPermission(currentUser, 'canManageColors'))
                )}
                onEditThemeInStudio={handleOpenColorStudioWithTheme}
                onApplyGlobalAppearance={handleApplyGlobalAppearance}
                onApplyThemeBundle={handleApplyThemeBundle}
                onShowToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 5. System Diagnostics & Realtime Latency Monitor */}
        {showDiagnosticsModal && (
          <ModalErrorBoundary>
            <Suspense fallback={<div className="fixed inset-0 z-[9985] flex items-center justify-center bg-black/70 backdrop-blur-xs text-amber-300 text-xs font-bold animate-in fade-in" dir="rtl">جاري فحص مؤشرات النظام... 📊</div>}>
              <SystemDiagnosticsModal
                isOpen={showDiagnosticsModal}
                onClose={() => setShowDiagnosticsModal(false)}
                onlineCount={onlineCount}
                currentRoom={currentUser?.room || 'الغرفة العامة'}
                socketConnected={isConnected}
                pingLatency={pingLatency}
                onShowToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 6. Filter Alerts Modal (يفتح عند النقر على أيقونة الجرس للمصرح لهم فقط) */}
        {showFilterAlertsModal && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <FilterAlertsModal
                onClose={() => setShowFilterAlertsModal(false)}
                filterAlertsList={filterAlertsList}
                setFilterAlertsList={setFilterAlertsList}
                setFilterAlertsCount={setFilterAlertsCount}
                socket={socket}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* Membership Design Modal (تصميم العضوية: الإطارات المتحركة وخلفيات العضوية والبروفايل) */}
        {currentUser && showMembershipDesignModal && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <MembershipDesignModal
                isOpen={showMembershipDesignModal}
                onClose={() => setShowMembershipDesignModal(false)}
                username={currentUser.username}
                displayName={currentUser.displayName}
                avatarUrl={settingAvatar || currentUser.avatarUrl || falconIcon}
                statusQuote={currentUser.statusQuote}
                statusColor={settingStatusColor}
                flag={currentUser.flag}
                currentFrame={currentUser.avatarFrame || ''}
                currentBg={currentUser.memberBg || currentUser.profileBg || ''}
                canUseAvatarFrame={userCanUseAvatarFrame}
                canUseMemberBg={userCanUseMemberBg}
                canManageCatalog={userCanManageMembershipCatalog}
                catalog={membershipDesignCatalog}
                userPoints={currentUser.points || 0}
                userRole={currentUser.role}
                onUploadImage={async (file, options) => {
                  try {
                    const purpose = options?.purpose || 'avatar';
                    const res = await uploadMediaWithProgress(file, undefined, { purpose }, options?.signal);
                    if (res?.url && !options?.silent) {
                      const label =
                        purpose === 'frame' ? 'الإطار' : purpose === 'memberBg' ? 'الخلفية' : 'الصورة';
                      const notice = formatUploadDestinationNotice(res, label);
                      showToast(notice.text, notice.type);
                    }
                    return res?.url
                      ? {
                          url: res.url,
                          originalSize: res.originalSize,
                          size: res.size,
                          wasCompressed: res.wasCompressed
                        }
                      : null;
                  } catch (err: unknown) {
                    if (err instanceof Error && err.name === 'AbortError') {
                      throw err;
                    }
                    if (!options?.silent) {
                      showToast(err instanceof Error && err.message ? err.message : 'فشل الرفع، حاول بعد قليل', 'error');
                    }
                    return null;
                  }
                }}
                onSaveFrame={(frameValue) => {
                  if (!userCanUseAvatarFrame) {
                    showToast('ليس لديك صلاحية استخدام أو تغيير إطار الصورة الشخصية 🔒', 'error');
                    return;
                  }
                  socket?.emit('updateMembershipDesign', { avatarFrame: frameValue });
                }}
                onSaveBg={(bgValue, aspectRatio) => {
                  if (!userCanUseMemberBg) {
                    showToast('ليس لديك صلاحية تغيير خلفية العضوية والبروفايل 🔒', 'error');
                    return;
                  }
                  const resolved = resolveMemberBgUrl(bgValue);
                  if (resolved && typeof aspectRatio === 'number') {
                    seedBgAspect(resolved, aspectRatio);
                  }
                  socket?.emit('updateMembershipDesign', { memberBg: bgValue, memberBgAspect: aspectRatio });
                }}
                onAddCatalogFrame={(name, imageUrl, applyToSelf) => {
                  socket?.emit('addCatalogFrame', { name, imageUrl, applyToSelf });
                }}
                onAddCatalogFramesBatch={(items, applyToSelf) => {
                  socket?.emit('addCatalogFramesBatch', { items, applyToSelf });
                }}
                onAddCatalogBg={(name, imageUrl, applyToSelf, aspectRatio) => {
                  if (imageUrl && typeof aspectRatio === 'number') {
                    seedBgAspect(imageUrl, aspectRatio);
                  }
                  socket?.emit('addCatalogBg', { name, imageUrl, applyToSelf, aspectRatio });
                }}
                onAddCatalogBgsBatch={(items, applyToSelf) => {
                  items.forEach((it) => {
                    if (it.imageUrl && typeof it.aspectRatio === 'number') {
                      seedBgAspect(it.imageUrl, it.aspectRatio);
                    }
                  });
                  socket?.emit('addCatalogBgsBatch', { items, applyToSelf });
                }}
                onDeleteCatalogFrame={(id) => {
                  socket?.emit('deleteCatalogFrame', { id });
                }}
                onDeleteCatalogBg={(id) => {
                  socket?.emit('deleteCatalogBg', { id });
                }}
                onRestoreDefaultPresets={(kind) => {
                  socket?.emit('restoreDefaultCatalogPresets', { kind });
                }}
                onShowToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 7. Dedicated In-Room Settings Modal (تعديل إعدادات الغرفة الحالية بالكامل وبنر الغرفة) */}
        {isRoomSettingsModalOpen && (userCanManageRoomSettings || userCanEditRoomBanner || userCanLockRoom || userCanLockVoice || hasUserPermission(currentUser, 'canSetSlowMode')) && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <InRoomSettingsModal
                onClose={() => setIsRoomSettingsModalOpen(false)}
                currentUser={currentUser}
                roomsList={roomsList}
                roomSettings={roomSettings}
                pinnedTopic={pinnedTopic}
                userCanManageRoomSettings={userCanManageRoomSettings}
                userCanEditRoomBanner={userCanEditRoomBanner}
                canLockChat={userCanLockRoom}
                canLockVoice={userCanLockVoice}
                canSetSlowMode={hasUserPermission(currentUser, 'canSetSlowMode')}
                socket={socket}
                setPinnedTopic={setPinnedTopic}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* PROFILE VISITORS MODAL */}
        {showProfileVisitorsModal && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <ProfileVisitorsModal
                onClose={() => setShowProfileVisitorsModal(false)}
                curTheme={curTheme}
                profileVisitorsList={profileVisitorsList}
                allConnectedUsers={allConnectedUsers}
                rosterUsers={rosterUsers}
                bannersReady={bannersReady}
                getUserBanner={getUserBanner}
                getUserDisplayName={getUserDisplayName}
                openUserProfile={openUserProfile}
                onOpenPm={(visitorUser) => {
                  setSelectedPmUser(visitorUser);
                  setActiveDrawer('pm');
                }}
                socket={socket}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* START LIVE BROADCAST CONFIRMATION MODAL */}
        {showStartLiveConfirm && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <StartLiveConfirmModal
                onClose={() => setShowStartLiveConfirm(false)}
                curTheme={curTheme}
                currentRoom={currentUser?.room}
                liveFacingMode={liveFacingMode}
                setLiveFacingMode={setLiveFacingMode}
                handleStartLiveBroadcast={handleStartLiveBroadcast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* BANNER / NAME LOGO SELECTION MODAL */}
        {showBannerPickerModal && bannerPickerTargetUser && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <BannerPickerModal
                onClose={() => setShowBannerPickerModal(false)}
                curTheme={curTheme}
                targetUser={bannerPickerTargetUser}
                setBannerPickerTargetUser={setBannerPickerTargetUser}
                setProfileTargetUser={setProfileTargetUser}
                emblemsConfig={emblemsConfig}
                customBannerUrlInput={customBannerUrlInput}
                setCustomBannerUrlInput={setCustomBannerUrlInput}
                handleFileUpload={handleFileUpload}
                socket={socket}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* MEMBER GIFT SELECTION MODAL */}
        {giftModalTarget && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <GiftSelectionModal
                onClose={() => setGiftModalTarget(null)}
                curTheme={curTheme}
                giftModalTarget={giftModalTarget}
                emblemsConfig={emblemsConfig}
                selectedGiftId={selectedGiftId}
                setSelectedGiftId={setSelectedGiftId}
                giftDedicationMessage={giftDedicationMessage}
                setGiftDedicationMessage={setGiftDedicationMessage}
                socket={socket}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* GIFT RECEIVED POPUP CELEBRATION */}
        {giftReceivedAlert && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <GiftReceivedModal
                giftReceivedAlert={giftReceivedAlert}
                onClose={() => setGiftReceivedAlert(null)}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* Story Upload Progress Overlay */}
        {isStoryUploading && (
          <div className="fixed inset-0 z-[9990] bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center text-white p-4">
            <div className="relative bg-slate-900 border border-amber-500/60 p-5 rounded-2xl max-w-xs w-full text-center space-y-3 shadow-2xl">
              <button
                type="button"
                onClick={() => {
                  storyUploadAbortRef.current?.abort();
                  setIsStoryUploading(false);
                  setStoryUploadProgress(0);
                }}
                aria-label="إلغاء الرفع"
                title="إلغاء الرفع"
                className="absolute top-2.5 left-2.5 w-7 h-7 rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <Sparkles className="w-8 h-8 text-amber-400 mx-auto animate-spin" />
              <div className="font-bold text-sm text-amber-300">جاري رفع ونشر الخاطرة / الحالة...</div>
              <div className="w-full bg-slate-800 h-2.5 rounded-full overflow-hidden border border-slate-700">
                <div
                  className="bg-gradient-to-r from-amber-500 to-yellow-400 h-full transition-all duration-200"
                  style={{ width: `${storyUploadProgress}%` }}
                />
              </div>
              <div className="text-xs text-slate-400 font-mono">{storyUploadProgress}%</div>
              <div className="text-[10px] text-amber-200/80">ستبقى معروضة لجميع الأعضاء لمدة 24 ساعة ⏳</div>
            </div>
          </div>
        )}

        {/* Story Creation / Preview Modal */}
        {isCreatingStory && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <StoryCreationModal
                storyMediaUrl={storyMediaUrl}
                storyMediaType={storyMediaType}
                storyCaption={storyCaption}
                setStoryCaption={setStoryCaption}
                onCancel={() => {
                  setIsCreatingStory(false);
                  setStoryMediaUrl('');
                  setStoryCaption('');
                }}
                onPublish={handlePublishStory}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 24-Hour Instagram-Style Story Viewer Modal */}
        {Boolean(activeStoryViewer) && (
          <Suspense fallback={null}>
            <InstagramStoryViewer
              isOpen={true}
              stories={storiesList}
              initialStoryId={activeStoryViewer?.id || null}
              currentUsername={currentUser.username}
              onClose={() => {
                setActiveStoryViewer(null);
                setShowStoryComments(false);
              }}
              onLikeStory={(storyId) => socket?.emit('likeStory', { storyId })}
              onMarkViewed={(storyId) => socket?.emit('markStoryViewed', { storyId })}
              onSaveHighlight={(storyId, title) => {
                socket?.emit('saveStoryHighlight', { storyId, title });
                showToast('تم حفظ الخاطرة في الأرشيف المميز ⭐', 'success');
              }}
              onQuickReplyPm={(targetUsername, text, story) => {
                const target =
                  rosterUsers.find((u) => u.username.toLowerCase() === targetUsername.toLowerCase()) ||
                  allConnectedUsers.find((u) => u.username.toLowerCase() === targetUsername.toLowerCase()) || {
                    id: `story-${targetUsername}`,
                    username: targetUsername,
                    displayName: story.displayName || targetUsername,
                    room: currentUser.room,
                    avatarSeed: targetUsername,
                    statusQuote: '',
                    flag: story.flag || '🇸🇦',
                    role: 'member' as const,
                    likes: 0,
                    points: 0,
                    isVoice: false,
                    micSlot: null,
                    isMuted: false,
                    isTextMuted: false,
                    isSpeaking: false,
                    joinedAt: Date.now()
                  };
                sendPrivateMessageResilient(target, { text: `[رد على قصتك]: ${text}` });
                showToast('تم إرسال الرد السريع للخاص ✅', 'success');
              }}
              canModerate={Boolean(
                currentUser &&
                  (currentUser.role === 'hassan' ||
                    hasUserPermission(currentUser, 'canDeleteWallPost'))
              )}
              onDeleteStory={(storyId) => {
                openAppConfirm('حذف الخاطرة', 'هل أنت متأكد من حذف هذه الخاطرة نهائياً؟', () => {
                  socket?.emit('deleteStory', { storyId });
                  setActiveStoryViewer(null);
                  showToast('تم حذف الخاطرة بنجاح 🗑️', 'info');
                });
              }}
              onDownloadStory={(st) =>
                handleDownloadMedia(
                  st.mediaUrl,
                  `story-${st.username}-${st.mediaType === 'video' ? 'video.mp4' : 'image.jpg'}`
                )
              }
            />
          </Suspense>
        )}

        {/* 8. Connection & Session Diagnostics Modal */}
        {showConnectionDetailsModal && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <ConnectionDetailsModal
                onClose={() => setShowConnectionDetailsModal(false)}
                connectionState={connectionState}
                pingLatency={pingLatency}
                currentUser={currentUser}
                socket={socket}
                onExitChat={() => {
                  setShowConnectionDetailsModal(false);
                  requestExitConfirmation();
                }}
                showToast={showToast}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* Mobile Back Button / Manual Logout Confirmation Modal */}
        {showExitConfirmModal && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <ExitConfirmModal
                triggerSource={exitConfirmSource}
                onStay={() => setShowExitConfirmModal(false)}
                onConfirmExit={() => {
                  setShowExitConfirmModal(false);
                  handleExitChat();
                }}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {/* 🎵 HIDDEN DEVICE STORAGE PICKER & FLOATING SHARED MUSIC PLAYER FOR MIC HOLDERS */}
        <input
          ref={musicFileInputRef}
          type="file"
          accept="audio/*,video/*"
          onChange={handleMusicFileSelected}
          className="hidden"
        />
        {currentUser.micSlot !== null && sharedMusicState.isActive && (
          <Suspense fallback={null}>
            <MusicShareMiniPlayer
              musicState={sharedMusicState}
              isMicMuted={Boolean(audioManager?.isMuted || currentUser.isMuted)}
              smartIsolationEnabled={smartIsolationStatus.enabled}
              isBlockingBleed={smartIsolationStatus.isBlockingBleed}
              localMonitorMuted={smartIsolationStatus.localMonitorMuted}
              onTogglePlayPause={() => audioManager?.toggleSharedMusicPause()}
              onStop={() => {
                audioManager?.stopSharedMusic();
                showToast('تم إيقاف مشاركة الموسيقى وإغلاق المشغل 🎵', 'info');
              }}
              onSeek={(sec) => audioManager?.seekSharedMusic(sec)}
              onVolumeChange={(vol) => audioManager?.setSharedMusicVolume(vol)}
              onReplaceTrack={handleOpenMusicPicker}
              onToggleMicMute={handleToggleMicMuteUnified}
              onToggleSmartIsolation={handleToggleSmartEchoIsolation}
              onToggleLocalMonitorMute={handleToggleLocalMusicMonitorMute}
            />
          </Suspense>
        )}

        {/* 🎵 ULTRA-RESILIENT BACKGROUND AUDIO ENGINE (مشغل الصوت بالخلفية دائم التثبيت في الـ DOM ومربوط بـ MediaSessionManager) */}
        <audio
          ref={floatingAudioRef}
          id="persistent-wall-audio"
          playsInline
          preload="metadata"
          muted={isFloatingVideoMuted}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            const cur = floatingVideoStateRef.current;
            if (cur && el.duration && isFinite(el.duration)) {
              const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;
              setFloatingProgress({ currentTime: el.currentTime || 0, duration: el.duration });
              mediaSessionManager.updateMediaState(mediaId, { duration: el.duration });
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const cur = floatingVideoStateRef.current;
            if (cur) {
              const dur = el.duration && isFinite(el.duration) ? el.duration : 0;
              setFloatingProgress({ currentTime: el.currentTime, duration: dur });
              if (dur > 0) {
                const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;
                mediaSessionManager.updateMediaState(mediaId, {
                  currentTime: el.currentTime,
                  duration: dur,
                  playbackRate: el.playbackRate || 1
                });
              }
              // Audio is Master Clock: sync visible <video> smoothly only if visible or in PiP
              if (
                cur.type === 'video' &&
                floatingVideoRef.current &&
                (!isFloatingVideoMinimizedRef.current || Boolean((document as DocumentWithPictureInPicture).pictureInPictureElement))
              ) {
                const diff = Math.abs(floatingVideoRef.current.currentTime - el.currentTime);
                if (diff > 0.45) {
                  isSyncingMediaRef.current = true;
                  suppressVisualSyncUntilRef.current = Date.now() + 300;
                  floatingVideoRef.current.currentTime = el.currentTime;
                  setTimeout(() => {
                    isSyncingMediaRef.current = false;
                  }, 120);
                }
              }
            }
          }}
          onPlay={() => {
            isFloatingManualPauseRef.current = false;
            isFloatingVideoPlayingRef.current = true;
            setIsFloatingVideoPlaying(true);
            setFloatingAudioBlocked(false);
            const cur = floatingVideoStateRef.current;
            if (cur) {
              const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;
              mediaSessionManager.updateMediaState(mediaId, { isPlaying: true });
            }
          }}
          onPause={(e) => {
            const el = e.currentTarget;
            isFloatingVideoPlayingRef.current = false;
            setIsFloatingVideoPlaying(false);
            const cur = floatingVideoStateRef.current;
            if (cur && !isFloatingManualPauseRef.current && !el.ended) {
              const mediaId = `floating-${cur.postId || cur.youtubeId || 'video'}`;
              mediaSessionManager.notifyUnexpectedElementPause(mediaId);
            }
            isFloatingManualPauseRef.current = false;
          }}
          onStalled={(e) => {
            const el = e.currentTarget;
            if (
              floatingVideoStateRef.current &&
              isFloatingVideoPlayingRef.current &&
              !isFloatingManualPauseRef.current &&
              el.paused &&
              !el.ended
            ) {
              setTimeout(() => {
                if (
                  floatingVideoStateRef.current &&
                  !isFloatingManualPauseRef.current &&
                  el.paused &&
                  !el.ended
                ) {
                  el.play().catch(() => {});
                }
              }, 800);
            }
          }}
          onEnded={() => {
            if (playAdjacentWallMedia('auto-next')) {
              return;
            }
            const endedType = floatingVideoStateRef.current?.type;
            showToast(endedType === 'audio' ? 'انتهى تشغيل المقطع الصوتي 🎧' : 'انتهى تشغيل الفيديو 🎬', 'info');
            handleStopFloatingVideo();
          }}
          onError={(e) => {
            const el = e.currentTarget;
            const cur = floatingVideoStateRef.current;
            if (cur?.type === 'video' && !bgAudioFallbackTriedRef.current && cur.url) {
              const rawFallback = normalizePlayableVideoUrl(cur.url);
              if (rawFallback && el.src !== rawFallback) {
                bgAudioFallbackTriedRef.current = true;
                el.src = rawFallback;
                el.play().catch(() => {});
                return;
              }
            }
            if (cur?.type === 'video') {
              // Video may be silent (no audio track) — keep <video> playing directly instead of failing the player!
              floatingSilentVideoModeRef.current = true;
              setFloatingSilentVideoMode(true);
              setFloatingAudioBlocked(false);
              el.pause();
              el.removeAttribute('src');
              if (floatingVideoRef.current) {
                floatingVideoRef.current.muted = isFloatingVideoMuted;
                if (isFloatingVideoPlayingRef.current && floatingVideoRef.current.paused) {
                  floatingVideoRef.current.play().catch(() => {});
                }
              }
              return;
            }
            if (cur?.type === 'audio' && el.getAttribute('src')) {
              setFloatingVideoError(true);
            }
          }}
          style={{
            position: 'fixed',
            width: '2px',
            height: '2px',
            bottom: '0px',
            right: '0px',
            opacity: 0.01,
            pointerEvents: 'none',
            zIndex: -1
          }}
        />

        {/* Room Search, Threads, Polls, Raise Hand, Watch Together, Pre-Flight Mic & Mobile Bottom Sheet */}
        <Suspense fallback={null}>
          {showRoomSearchModal && (
            <RoomSearchModal
              isOpen={showRoomSearchModal}
              onClose={() => setShowRoomSearchModal(false)}
              messages={displayRoomMessages}
              onSelectMessage={(m) => jumpToMessageById(m.id)}
            />
          )}

          {Boolean(activeThreadRoot) && (
            <RoomThreadDrawer
              rootMessage={activeThreadRoot}
              allMessages={messages}
              onClose={() => setActiveThreadRoot(null)}
              onSendThreadReply={(text, root) => {
                const clientTempId = generateClientTempId('msg');
                const replyObj = {
                  id: root.id,
                  username: root.username,
                  displayName: root.displayName,
                  text: root.text
                };
                emitResilientEvent(
                  'chatMessage',
                  { text, replyTo: replyObj, replyThreadId: root.id, clientTempId },
                  clientTempId
                );
              }}
            />
          )}

          {showRoomPollsModal && (
            <RoomPollsModal
              isOpen={showRoomPollsModal}
              onClose={() => setShowRoomPollsModal(false)}
              polls={roomPolls}
              currentUsername={currentUser.username}
              canCreate={Boolean(
                currentUser.role === 'hassan' ||
                  userCanPinMessage
              )}
              canCloseAny={Boolean(
                currentUser.role === 'hassan' ||
                  userCanPinMessage ||
                  hasUserPermission(currentUser, 'canChangeRoomSettings')
              )}
              onCreatePoll={(question, options) => socket?.emit('createRoomPoll', { question, options })}
              onVote={(pollId, optionId) => socket?.emit('voteRoomPoll', { pollId, optionId })}
              onClosePoll={(pollId) => socket?.emit('closeRoomPoll', { pollId })}
            />
          )}

          {showRaiseHandModal && (
            <RaiseHandQueueModal
              isOpen={showRaiseHandModal}
              onClose={() => setShowRaiseHandModal(false)}
              queue={raiseHandQueue}
              myUsername={currentUser.username}
              canApprove={Boolean(
                currentUser.role === 'hassan' ||
                  userCanLockVoice ||
                  userCanPullMic
              )}
              onRequestHand={() => socket?.emit('requestMicRaiseHand')}
              onCancelHand={() => socket?.emit('cancelMicRaiseHand')}
              onApprove={(targetUsername) => socket?.emit('approveRaiseHand', { targetUsername })}
              onDismiss={(targetUsername) => socket?.emit('dismissRaiseHand', { targetUsername })}
            />
          )}

          {showWatchTogetherModal && (() => {
            const canStartWatch = Boolean(
              currentUser.role === 'hassan' || hasUserPermission(currentUser, 'canWatchTogether')
            );
            const wtHostLower = (watchTogetherState?.hostUsername || watchTogetherState?.updatedBy || '').trim().toLowerCase();
            const wtHostOnline = wtHostLower
              ? allConnectedUsers.find((u) => u.username.toLowerCase() === wtHostLower) ||
                rosterUsers.find((u) => u.username.toLowerCase() === wtHostLower)
              : undefined;
            const canPullWatch = Boolean(
              watchTogetherState?.videoId &&
                wtHostLower !== currentUser.username.trim().toLowerCase() &&
                (currentUser.role === 'hassan' ||
                  (hasUserPermission(currentUser, 'canPullWatchTogether') &&
                    (!wtHostOnline || getRoleLevel(currentUser.role) > getRoleLevel(wtHostOnline.role))))
            );
            return (
              <WatchTogetherModal
                isOpen={showWatchTogetherModal}
                onClose={() => {
                  setShowWatchTogetherModal(false);
                  setWatchTogetherFolded(false);
                }}
                state={watchTogetherState}
                currentUsername={currentUser.username}
                canStart={canStartWatch}
                canPull={canPullWatch}
                isFolded={watchTogetherFolded}
                onSetFolded={setWatchTogetherFolded}
                onSync={(payload) => socket?.emit('syncWatchTogether', payload)}
                onPullBroadcast={() => socket?.emit('pullWatchTogether')}
              />
            );
          })()}

          {showPreFlightMicModal && (
            <PreFlightMicCheckModal
              isOpen={showPreFlightMicModal}
              onClose={() => {
                setShowPreFlightMicModal(false);
                setPendingMicSlotForCheck(null);
              }}
              onProceedToMic={() => {
                try {
                  localStorage.setItem('ch_mic_checked', '1');
                  sessionStorage.setItem('ch_mic_checked', '1');
                } catch {}
                const slot = pendingMicSlotForCheck;
                setPendingMicSlotForCheck(null);
                if (slot) handleTakeMic(slot, true);
              }}
            />
          )}

          {showMobileBottomSheet && (
            <MobileBottomSheet
              isOpen={showMobileBottomSheet}
              onClose={() => setShowMobileBottomSheet(false)}
              batterySaver={batterySaver}
              onToggleBatterySaver={handleToggleBatterySaver}
              actions={[
                {
                  id: 'room-search',
                  label: 'البحث في الغرفة',
                  subtitle: 'ابحث بالكلمة أو باسم العضو',
                  icon: <Search className="w-4 h-4 text-sky-400" />,
                  tone: 'indigo',
                  onClick: () => setShowRoomSearchModal(true)
                },
                {
                  id: 'room-polls',
                  label: 'استطلاعات الغرفة',
                  subtitle: 'تصويت مباشر للأعضاء',
                  icon: <BarChart3 className="w-4 h-4 text-indigo-400" />,
                  badge: roomPolls.filter((p) => !p.isClosed).length || undefined,
                  tone: 'indigo',
                  onClick: () => setShowRoomPollsModal(true)
                },
                {
                  id: 'raise-hand',
                  label: 'طابور طلب المايك',
                  subtitle: 'ارفع يدك أو أدر المتحدثين',
                  icon: <Hand className="w-4 h-4 text-amber-400" />,
                  badge: raiseHandQueue.length || undefined,
                  tone: 'amber',
                  onClick: () => setShowRaiseHandModal(true)
                },
                ...(Boolean(watchTogetherState?.videoId) ||
                currentUser.role === 'hassan' ||
                hasUserPermission(currentUser, 'canWatchTogether')
                  ? [
                      {
                        id: 'watch-together',
                        label: 'المشاهدة الجماعية',
                        subtitle: watchTogetherState?.videoId ? 'فتح البث المتزامن الحالي' : 'مزامنة فيديو يوتيوب للغرفة',
                        icon: <Tv className="w-4 h-4 text-rose-400" />,
                        tone: 'rose' as const,
                        onClick: () => {
                          setWatchTogetherFolded(false);
                          setShowWatchTogetherModal(true);
                        }
                      }
                    ]
                  : []),
                {
                  id: 'games-economy',
                  label: 'الألعاب والاقتصاد',
                  subtitle: 'المهام، العجلة، المتجر واللوحة',
                  icon: <Gamepad2 className="w-4 h-4 text-emerald-400" />,
                  tone: 'emerald',
                  onClick: () => setShowGamesEconomyHub(true)
                },
                {
                  id: 'pm-privacy',
                  label: 'خصوصية الخاص وPIN',
                  subtitle: 'قفل الرسائل وإخفاء القراءة',
                  icon: <Shield className="w-4 h-4 text-amber-300" />,
                  tone: 'default',
                  onClick: () => setShowPmPrivacyModal(true)
                },
                {
                  id: 'account-security',
                  label: 'أمان الحساب والجلسات',
                  subtitle: 'الجلسات النشطة وسؤال الأمان',
                  icon: <ShieldCheck className="w-4 h-4 text-emerald-300" />,
                  tone: 'emerald',
                  onClick: () => setShowAccountSecurityModal(true)
                }
              ] satisfies BottomSheetActionItem[]}
            />
          )}

          {showPmMediaVaultModal && (
            <PmMediaVaultModal
              isOpen={showPmMediaVaultModal}
              onClose={() => setShowPmMediaVaultModal(false)}
              partnerName={
                selectedPmUser
                  ? getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)
                  : ''
              }
              messages={activePmThreadMessages}
              onPreviewMedia={(url, type) =>
                setActiveMediaViewer({
                  url,
                  type,
                  title: selectedPmUser?.username || 'الخاص'
                })
              }
            />
          )}

          {showPmPrivacyModal && (
            <PmPrivacyAndLockModal
              isOpen={showPmPrivacyModal}
              onClose={() => setShowPmPrivacyModal(false)}
              username={currentUser.username}
              pmPrivacyMode={pmPrivacyMode}
              hideTypingAndRead={hideTypingAndRead}
              onSavePreferences={({ pmPrivacyMode: nextMode, hideTypingAndRead: nextHide }) => {
                const nextDisabled = nextMode === 'none';
                setPmPrivacyMode(nextMode);
                setIsPmDisabled(nextDisabled);
                setHideTypingAndRead(nextHide);
                setCurrentUser((prev) => (prev ? { ...prev, isPmDisabled: nextDisabled, pmPrivacyMode: nextMode } : prev));
                socket?.emit('updateUserPreferences', {
                  pmPrivacyMode: nextMode,
                  hideTypingAndRead: nextHide
                });
                showToast('تم حفظ إعدادات خصوصية الخاص 🔒', 'success');
              }}
            />
          )}

          {pmChatPinModal && (
            <PerChatPmPinModal
              isOpen={true}
              mode={pmChatPinModal.mode}
              myUsername={currentUser.username}
              partnerUsername={pmChatPinModal.partner.username}
              partnerDisplayName={getUserDisplayName(pmChatPinModal.partner.username, pmChatPinModal.partner.displayName)}
              onUnlocked={() => {
                const partner = pmChatPinModal.partner;
                const lowKey = partner.username.trim().toLowerCase();
                setUnlockedPmChats((prev) => ({ ...prev, [lowKey]: true }));
                setSelectedPmUser(partner);
                clearUnreadForPartner(partner.username);
              }}
              onPinChanged={() => {
                setPmPinVersion((v) => v + 1);
                showToast('تم تحديث قفل المحادثة بنجاح 🔒', 'success');
              }}
              onClose={() => setPmChatPinModal(null)}
            />
          )}

          {Boolean(pendingPmDeleteMsg) && (
            <PmDeleteChoiceModal
              isOpen={true}
              canDeleteForEveryone={Boolean(
                pendingPmDeleteMsg &&
                  (pendingPmDeleteMsg.fromUsername.toLowerCase() ===
                    currentUser.username.toLowerCase() ||
                    currentUser.role === 'hassan')
              )}
              onClose={() => setPendingPmDeleteMsg(null)}
              onDeleteForSelf={() =>
                pendingPmDeleteMsg && executeDeletePrivateMessage(pendingPmDeleteMsg, true)
              }
              onDeleteForEveryone={() =>
                pendingPmDeleteMsg && executeDeletePrivateMessage(pendingPmDeleteMsg, false)
              }
            />
          )}
        </Suspense>

        <Suspense fallback={null}>
          {showGamesEconomyHub && (
            <GamesAndEconomyHub
              isOpen={showGamesEconomyHub}
              onClose={() => setShowGamesEconomyHub(false)}
              socket={socket}
              currentUser={currentUser}
              roomUsers={rosterUsers}
              initialTab={gamesHubInitialTab}
              starredMessages={starredMessages}
              onToggleStarMessage={toggleStarMessage}
              onSendChatMessage={(text) => {
                if (!socket?.connected) {
                  showToast('الاتصال بالخادم غير متاح حالياً لإرسال الرسالة.', 'error');
                  return;
                }
                socket.emit('chatMessage', { text });
              }}
              onClearLocalChat={handleClearLocalChat}
              onExportChat={handleExportChat}
              onShowToast={showToast}
            />
          )}
          {showAccountSecurityModal && (
            <AccountSecurityModal
              isOpen={showAccountSecurityModal}
              onClose={() => setShowAccountSecurityModal(false)}
              socket={socket}
              username={currentUser.username}
            />
          )}
        </Suspense>

        {/* Quick Mini Profile Card Modal */}
        {miniProfileUser && (
          <ModalErrorBoundary>
            <Suspense fallback={null}>
              <MiniProfileCardModal
                miniProfileUser={miniProfileUser}
                onClose={() => setMiniProfileUser(null)}
                getUserDisplayName={getUserDisplayName}
                getRoleBadge={getRoleBadge}
                isUserFriend={isUserFriend}
                onOpenPm={(u) => {
                  setSelectedPmUser(u);
                  setActiveDrawer('pm');
                }}
                onMention={(uname) => {
                  insertMention(uname);
                  setActiveDrawer('none');
                  showToast(`تمت إضافة @${uname} 🔔`, 'info');
                }}
                onLikeProfile={handleLikeUserProfile}
                onOpenGift={(u) => {
                  setGiftModalTarget(u);
                  const gifts = emblemsConfig.items.filter((i) => i.type === 'gift');
                  const fallback = DEFAULT_EMBLEMS.filter((i) => i.type === 'gift');
                  const firstGift = gifts[0] || fallback[0];
                  if (firstGift) setSelectedGiftId(firstGift.id);
                }}
                onToggleFriend={(targetUName) => {
                  setUserFriends((prev) => {
                    const exists = prev.some((f) => f.toLowerCase() === targetUName.toLowerCase());
                    const next = exists
                      ? prev.filter((f) => f.toLowerCase() !== targetUName.toLowerCase())
                      : [...prev, targetUName];
                    socket?.emit('updateFriendsList', { friends: next });
                    showToast(exists ? `تمت إزالة [${targetUName}] من أصدقائك` : `تمت إضافة [${targetUName}] كصديق ⭐`, 'success');
                    return next;
                  });
                }}
                onOpenFullProfile={openUserProfile}
              />
            </Suspense>
          </ModalErrorBoundary>
        )}

        {appDialog && (
          <div
            className="fixed inset-0 z-[10060] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setAppDialog(null)}
          >
            <div
              className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden text-right"
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
                <h4 className="font-black text-sm text-white">{appDialog.title}</h4>
                <button
                  type="button"
                  onClick={() => setAppDialog(null)}
                  className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3">
                <p className="text-xs text-slate-200 whitespace-pre-line leading-relaxed">{appDialog.message}</p>
                {appDialog.type === 'prompt' && (
                  <input
                    type={appDialog.inputType || 'text'}
                    value={appDialogInput}
                    onChange={(e) => setAppDialogInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const val = appDialogInput;
                        const cb = appDialog.onConfirm;
                        setAppDialog(null);
                        cb(val);
                      }
                    }}
                    placeholder={appDialog.placeholder || ''}
                    autoFocus
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs outline-none focus:border-amber-500"
                  />
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAppDialog(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const val = appDialogInput;
                      const cb = appDialog.onConfirm;
                      setAppDialog(null);
                      cb(val);
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black cursor-pointer"
                  >
                    تأكيد
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
