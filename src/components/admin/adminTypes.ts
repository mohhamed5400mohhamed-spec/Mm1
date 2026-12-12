import type { RoomStatData } from '../RoomStatsPieChart';
import type { ChatShortcut } from '../../utils/chatShortcuts';
import type { CustomThemeColors, CustomThemePreset } from '../../constants/themeStyles';
import type { EmblemsConfig, EmblemType, EmojiSizeSetting } from '../../utils/emblemsSystem';
import type {
  ChatQualitySettings,
  LikesThresholdSettings,
  MessageRetentionLimits,
  ServerSecuritySettings,
  StaffMemo,
  BannedRecord,
  MutedRecord,
  FilterAlertItem,
  RegisteredMemberItem,
  ChatRoom,
  MonitorEvent,
  WaitingRoomUserItem
} from '../../types/chat';

import type { Socket } from 'socket.io-client';
import { DEFAULT_ROLES_CONFIG, type RoleDefinition, type RolePermissionsMatrix } from '../../utils/permissions';

export type {
  LikesThresholdSettings,
  MessageRetentionLimits,
  ServerSecuritySettings,
  StaffMemo,
  BannedRecord,
  MutedRecord,
  FilterAlertItem,
  RegisteredMemberItem,
  ChatRoom,
  MonitorEvent,
  RoleDefinition
};
export { DEFAULT_ROLES_CONFIG };

export interface User {
  id: string;
  username: string;
  displayName?: string;
  room: string;
  avatarSeed: string;
  avatarUrl?: string;
  statusQuote: string;
  statusColor?: string;
  flag: string;
  role: 'admin' | 'super' | 'member' | 'guest' | string;
  likes: number;
  points: number;
  isVoice: boolean;
  micSlot: number | null;
  isMuted: boolean;
  isTextMuted: boolean;
  isSpeaking: boolean;
  presenceState?: 'online' | 'away' | 'offline';
  ipAddress?: string;
  deviceInfo?: string;
  deviceFingerprint?: string;
  honorBadge?: string;
  nameBannerUrl?: string;
  isPmDisabled?: boolean;
  isIncognito?: boolean;
  isJailed?: boolean;
  isBot?: boolean;
  joinedAt?: number;
}

export type AdminTabId =
  | 'moderation'
  | 'roomControls'
  | 'security'
  | 'bans'
  | 'broadcast'
  | 'stats'
  | 'memos'
  | 'words'
  | 'shortcuts'
  | 'logs'
  | 'matrix'
  | 'welcome'
  | 'emblems'
  | 'colors'
  | 'bots'
  | 'quality';

export interface AdminControlSuiteProps {
  currentUser: User;
  rosterUsers: User[];
  allRegisteredMembers?: RegisteredMemberItem[];
  roomsList: ChatRoom[];
  roomStatsData: RoomStatData[];
  bannedList: BannedRecord[];
  mutedList?: MutedRecord[];
  roomSettings: {
    isChatLocked: boolean;
    slowModeSeconds: number;
    isVoiceLocked: boolean;
    showDeletedNotice?: boolean;
    pinnedTopic?: string;
    welcomeMessage?: string;
    welcomeEnabled?: boolean;
  };
  serverSecurity: ServerSecuritySettings;
  staffMemos: StaffMemo[];
  monitorLogs: MonitorEvent[];
  monitoredWordsList: string[];
  filterAlerts?: FilterAlertItem[];
  likesSettings?: LikesThresholdSettings;
  messageLimits?: MessageRetentionLimits;
  onUpdateMessageLimits?: (limits: Partial<MessageRetentionLimits>) => void;
  generalWelcome?: { enabled: boolean; message: string; title: string };
  onUpdateGeneralWelcome?: (data: Partial<{ enabled: boolean; message: string; title: string }>) => void;
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  onManualBan: (username: string, ip: string, reason: string) => void;
  onUpdateSecurity: (newSettings: Partial<ServerSecuritySettings>) => void;
  onUpdateLikesSettings?: (newSettings: Partial<LikesThresholdSettings>) => void;
  onUpdateRoomDetails?: (data: import('../../utils/roomSettingsPayload').UnifiedRoomUpdatePayload | Record<string, unknown>) => void;
  onAddStaffMemo: (text: string, priority: 'low' | 'normal' | 'urgent') => void;
  onDeleteStaffMemo: (memoId: string) => void;
  onAddMonitoredWord: (word: string) => void;
  onRemoveMonitoredWord: (word: string) => void;
  onClearMonitorLogs: () => void;
  onClearFilterAlerts?: () => void;
  onRevealNicks?: (username: string) => void;
  onOpenUserProfile: (user: User) => void;
  onSwitchRoom: (roomId: string) => void;
  onRefreshRoomStats?: () => void;
  shortcuts?: ChatShortcut[];
  onAddShortcut?: (trigger: string, replacement: string) => void;
  onDeleteShortcut?: (shortcutId: string) => void;
  onUpdateShortcut?: (id: string, trigger: string, replacement: string) => void;
  rolePermissions?: RolePermissionsMatrix;
  onUpdateRolePermissions?: (role: string, permissions: Record<string, boolean>) => void;
  rolesConfig?: RoleDefinition[];
  onSaveRole?: (role: RoleDefinition, permissions?: Record<string, boolean>) => void;
  onDeleteRole?: (roleId: string) => void;
  onApplyGlobalAppearance?: (themeId: string, fontId?: string, wallpaperId?: string, bubbleStyle?: string) => void;
  customThemes?: CustomThemePreset[];
  onSaveCustomTheme?: (preset: { id?: string; name: string; colors: CustomThemeColors; applyNow?: boolean }) => void;
  onDeleteCustomTheme?: (themeId: string) => void;
  chatFontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
  onChangeFontWeight?: (weight: 'thin' | 'normal' | 'default' | 'bold' | 'black') => void;
  memberBannerScale?: number;
  memberAvatarScale?: number;
  onChangeMemberMediaScale?: (next: { memberBannerScale?: number; memberAvatarScale?: number }) => void;
  emblemsConfig?: EmblemsConfig;
  falconChatBanner?: string;
  falconAvatarIcon?: string;
  onUpdateFalconAssets?: (assets: { falconChatBanner?: string; falconAvatarIcon?: string }) => void;
  onAddEmblem?: (data: { type: EmblemType; title: string; imageUrl: string; targetMember?: string; requiredRole?: string }) => void;
  onAddEmblemsBatch?: (items: Array<{ type: EmblemType; title: string; imageUrl: string; targetMember?: string; requiredRole?: string }>) => void;
  onDeleteEmblem?: (id: string) => void;
  onUpdateEmojiSize?: (size: EmojiSizeSetting) => void;
  onAssignMemberBanner?: (username: string, bannerUrl?: string) => void;
  onGrantMemberGift?: (username: string, giftUrl: string, giftTitle?: string) => void;
  onRemoveMemberGift?: (username: string, giftUrl: string) => void;
  initialTab?: AdminTabId;
  initialThemeToEdit?: string;
  onTabChange?: (tab: AdminTabId) => void;
  onRequestRegisteredMembers?: () => void;
  registeredMembersCount?: number;
  onLoadMoreLogs?: () => void;
  chatQualitySettings?: ChatQualitySettings;
  onUpdateChatQuality?: (next: Partial<ChatQualitySettings>) => Promise<{ ok: boolean; error?: string; settings?: ChatQualitySettings } | void> | void;
  waitingRoomUsers?: WaitingRoomUserItem[];
  onApproveWaitingUser?: (username: string, targetRoom?: string) => void;
  onApproveAllWaiting?: () => void;
  onRejectWaitingUser?: (username: string, ban?: boolean, reason?: string) => void;
  socket?: Socket | null;
  onClose: () => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export type OpenConfirmDialogFn = (title: string, message: string, onConfirm: () => void) => void;

export type OpenPromptDialogFn = (
  title: string,
  message: string,
  defaultValue: string,
  onConfirm: (val: string) => void,
  placeholder?: string,
  inputType?: string
) => void;

export const ALL_COUNTRIES_DATA: Array<{ code: string; name: string; flag: string; isArab: boolean; isGulf: boolean }> = [
  { code: 'SA', name: 'المملكة العربية السعودية', flag: '🇸🇦', isArab: true, isGulf: true },
  { code: 'EG', name: 'جمهورية مصر العربية', flag: '🇪🇬', isArab: true, isGulf: false },
  { code: 'YE', name: 'الجمهورية اليمنية', flag: '🇾🇪', isArab: true, isGulf: false },
  { code: 'IQ', name: 'جمهورية العراق', flag: '🇮🇶', isArab: true, isGulf: false },
  { code: 'SY', name: 'الجمهورية العربية السورية', flag: '🇸🇾', isArab: true, isGulf: false },
  { code: 'AE', name: 'الإمارات العربية المتحدة', flag: '🇦🇪', isArab: true, isGulf: true },
  { code: 'KW', name: 'دولة الكويت', flag: '🇰🇼', isArab: true, isGulf: true },
  { code: 'QA', name: 'دولة قطر', flag: '🇶🇦', isArab: true, isGulf: true },
  { code: 'BH', name: 'مملكة البحرين', flag: '🇧🇭', isArab: true, isGulf: true },
  { code: 'OM', name: 'سلطنة عمان', flag: '🇴🇲', isArab: true, isGulf: true },
  { code: 'JO', name: 'المملكة الأردنية الهاشمية', flag: '🇯🇴', isArab: true, isGulf: false },
  { code: 'LB', name: 'الجمهورية اللبنانية', flag: '🇱🇧', isArab: true, isGulf: false },
  { code: 'PS', name: 'دولة فلسطين', flag: '🇵🇸', isArab: true, isGulf: false },
  { code: 'DZ', name: 'الجمهورية الجزائرية', flag: '🇩🇿', isArab: true, isGulf: false },
  { code: 'MA', name: 'المملكة المغربية', flag: '🇲🇦', isArab: true, isGulf: false },
  { code: 'TN', name: 'الجمهورية التونسية', flag: '🇹🇳', isArab: true, isGulf: false },
  { code: 'LY', name: 'دولة ليبيا', flag: '🇱🇾', isArab: true, isGulf: false },
  { code: 'SD', name: 'جمهورية السودان', flag: '🇸🇩', isArab: true, isGulf: false },
  { code: 'TR', name: 'تركيا', flag: '🇹🇷', isArab: false, isGulf: false },
  { code: 'GB', name: 'المملكة المتحدة', flag: '🇬🇧', isArab: false, isGulf: false },
  { code: 'US', name: 'الولايات المتحدة الأمريكية', flag: '🇺🇸', isArab: false, isGulf: false },
  { code: 'DE', name: 'ألمانيا', flag: '🇩🇪', isArab: false, isGulf: false },
  { code: 'FR', name: 'فرنسا', flag: '🇫🇷', isArab: false, isGulf: false },
  { code: 'CA', name: 'كندا', flag: '🇨🇦', isArab: false, isGulf: false }
];
