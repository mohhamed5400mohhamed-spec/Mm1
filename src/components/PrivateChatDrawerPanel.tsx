import React, { lazy, Suspense, useCallback } from 'react';
import {
  Check,
  Flame,
  Image as ImageIcon,
  Lock,
  Maximize2,
  MessageCircle,
  Mic,
  Minimize2,
  Phone,
  Reply,
  Search,
  Shield,
  ShieldCheck,
  Smile,
  Video,
  X
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { PrivateMessage, RegisteredMemberSummary, User } from '../types/chat';
import type { ThemeFullStyle } from '../constants/themeStyles';
import type { EmblemsConfig } from '../utils/emblemsSystem';
import type { SmartIsolationStatus } from '../utils/audioMesh';
import type { ChatShortcut } from '../utils/chatShortcuts';
import type { UploadImagePurpose } from '../utils/mediaCompressor';
import { VINTAGE_STICKERS, resolveReadableStatusColor } from '../constants/themeStyles';
import { optimizeCloudinaryImageUrl, isVideoMediaUrl } from '../utils/mediaUrl';
import { expandClientShortcuts } from '../utils/chatShortcuts';
import { getUploadDestinationLabel } from '../utils/connectionKeepAlive';
import { hasPmPinEnabled, hasPerChatPmPin } from '../utils/pmPinStorage';
import { getWallpaperContainerClass } from '../utils/wallpaperStyles';
import { PrivateMessageRow } from './PrivateMessageRow';
import { VirtualizedSimpleList } from './VirtualizedListWrappers';
import { PmChatComposer, type PmChatComposerHandle } from './PmChatComposer';
import { APP_SESSION_KEYS, removeMigratedStorage } from '../utils/storageKeys';
import { VoiceRecorder, type VoiceNoteData } from './VoiceNoteModule';
import { useEscapeKey } from '../utils/useEscapeKey';

const PmPinLockGate = lazy(() => import('./PmEnhancementsSuite').then((m) => ({ default: m.PmPinLockGate })));
const CustomEmojiPickerPopover = lazy(() =>
  import('./CustomEmojiPickerPopover').then((m) => ({ default: m.CustomEmojiPickerPopover }))
);

export interface PmThreadSharedProps {
  currentUser: User;
  selectedPmUser: User | null;
  setSelectedPmUser: React.Dispatch<React.SetStateAction<User | null>>;
  setActiveDrawer: React.Dispatch<React.SetStateAction<'none' | 'users' | 'rooms' | 'pm' | 'wall' | 'settings' | 'profile'>>;
  pmWindowMode: 'split' | 'full';
  setPmWindowMode: React.Dispatch<React.SetStateAction<'split' | 'full'>>;
  curTheme: ThemeFullStyle;
  isLightTheme: boolean;
  activeWallpaper: string;
  bubbleStyle: string;
  isNightMode: boolean;
  isHighContrastMode: boolean;
  bannersReady: boolean;
  isWeakNetwork?: boolean;
  falconIcon: string;
  socket: Socket | null;
  allConnectedUsers: User[];
  rosterUsers: User[];
  allRegisteredMembers: RegisteredMemberSummary[];
  canViewerSeeUser: (u?: { isGhost?: boolean; role?: string; username?: string } | null) => boolean;
  getUserBanner: (username?: string, fallbackUrl?: string) => string | undefined;
  getUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  getUserAvatar?: (username?: string, fallbackUrl?: string) => string;
  memberBannerScale?: number;
  memberAvatarScale?: number;
  openUserProfile: (u: User) => void;
  smartIsolationStatus: SmartIsolationStatus;
  handleToggleSmartEchoIsolation: () => void;
  handleToggleMicMuteUnified: () => void;
  handleDropMic: () => void;
  setShowPmMediaVaultModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowPmPrivacyModal: React.Dispatch<React.SetStateAction<boolean>>;
  setPmUnlockedSession: React.Dispatch<React.SetStateAction<boolean>>;
  setShowPmEncryptionModal: React.Dispatch<React.SetStateAction<boolean>>;
  handleStartPmCall: (callType: 'audio' | 'video') => void;
  pmPinVersion: number;
  unlockedPmChats: Record<string, boolean>;
  setPmChatPinModal: React.Dispatch<
    React.SetStateAction<{ mode: 'set' | 'unlock' | 'manage'; partner: User } | null>
  >;
  pmChatContainerRef: React.RefObject<HTMLDivElement | null>;
  pmScrollContentRef?: React.RefObject<HTMLDivElement | null>;
  pmMessagesEndRef: React.RefObject<HTMLDivElement | null>;
  pmUnlockedSession?: boolean;
  onPmContainerReady?: () => void;
  onPmContainerScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
  onPmInputFocusScroll?: () => void;
  getIsPmNearBottom?: () => boolean;
  onPmNearBottomChange?: (isNearBottom: boolean) => void;
  hasMoreOlderPm: boolean;
  loadingOlderPm: boolean;
  setLoadingOlderPm: React.Dispatch<React.SetStateAction<boolean>>;
  activePmThreadMessages: PrivateMessage[];
  editingPmId: string | null;
  editingPmText: string;
  setEditingPmText: React.Dispatch<React.SetStateAction<string>>;
  formatMessageTime: (msg: { id?: string; time?: string; timestamp?: number }) => string;
  handleRowOpenUserProfileByName: (username: string) => void;
  handlePmRowReply: (pm: PrivateMessage) => void;
  handlePmRowStartEdit: (pm: PrivateMessage) => void;
  handlePmRowSaveEdit: (pmId: string, newText: string) => void;
  handlePmRowCancelEdit: () => void;
  handlePmRowDelete: (pmId: string) => void;
  handleRowOpenMedia: (viewer: { url: string; type: 'image' | 'video'; title: string }) => void;
  pmReplyingTo: { id: string; username: string; text: string } | null;
  setPmReplyingTo: React.Dispatch<React.SetStateAction<{ id: string; username: string; text: string } | null>>;
  pmSelfDestructSeconds: number;
  setPmSelfDestructSeconds: React.Dispatch<React.SetStateAction<number>>;
  showPmSelfDestructMenu: boolean;
  setShowPmSelfDestructMenu: React.Dispatch<React.SetStateAction<boolean>>;
  pmTypingUsers: Record<string, { username: string; avatarUrl?: string; nameBannerUrl?: string; lastTypedAt: number }>;
  isPmRecordingVoice: boolean;
  setIsPmRecordingVoice: React.Dispatch<React.SetStateAction<boolean>>;
  pmComposerRef: React.MutableRefObject<PmChatComposerHandle | null>;
  notifyPmTyping: (isTyping: boolean) => void;
  shortcuts: ChatShortcut[];
  sendPrivateMessageResilient: (
    targetUser: User,
    opts: {
      text?: string;
      mediaUrl?: string;
      voiceNote?: VoiceNoteData;
      replyTo?: { id: string; username: string; text: string };
      selfDestructSeconds?: number;
      shortcutsExpanded?: boolean;
    }
  ) => void;
  handleFileUpload: (
    e: React.ChangeEvent<HTMLInputElement>,
    cb: (url: string) => void,
    options?: { purpose?: UploadImagePurpose }
  ) => void;
  showPmEmojiPicker: boolean;
  setShowPmEmojiPicker: React.Dispatch<React.SetStateAction<boolean>>;
  emblemsConfig: EmblemsConfig;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const PmActiveThreadContent: React.FC<PmThreadSharedProps & { isSplit: boolean }> = ({
  isSplit,
  currentUser,
  selectedPmUser,
  setSelectedPmUser,
  setActiveDrawer,
  setPmWindowMode,
  pmWindowMode,
  curTheme,
  isLightTheme,
  activeWallpaper,
  bubbleStyle,
  isNightMode,
  isHighContrastMode,
  bannersReady,
  isWeakNetwork = false,
  falconIcon,
  socket,
  allConnectedUsers,
  rosterUsers,
  allRegisteredMembers,
  canViewerSeeUser,
  getUserBanner,
  getUserDisplayName,
  getUserAvatar,
  memberBannerScale = 100,
  memberAvatarScale = 100,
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
  pmUnlockedSession = true,
  onPmContainerReady,
  onPmContainerScroll,
  onPmInputFocusScroll,
  getIsPmNearBottom,
  onPmNearBottomChange,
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
}) => {
  const attachPmScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      pmChatContainerRef.current = node;
      if (node) {
        onPmContainerReady?.();
      }
    },
    [pmChatContainerRef, onPmContainerReady]
  );

  useEscapeKey(Boolean(selectedPmUser), () => {
    if (showPmEmojiPicker) setShowPmEmojiPicker(false);
    else if (showPmSelfDestructMenu) setShowPmSelfDestructMenu(false);
    else {
      setSelectedPmUser(null);
      setActiveDrawer('none');
    }
  });

  if (!selectedPmUser) return null;

  return (
    <div className={`flex-1 min-h-0 flex flex-col overflow-hidden ${curTheme.drawerBg || 'bg-slate-900'} ${isLightTheme ? 'text-slate-900' : 'text-slate-100'}`}>
      {/* Partner Top Bar */}
      <div className={`px-2 py-1 ${curTheme.drawerHeaderBg || curTheme.headerBg} ${isLightTheme ? 'text-slate-900' : 'text-white'} border-b ${curTheme.headerBorder} flex items-center justify-between shadow-xs shrink-0 gap-1`}>
        <div className="flex items-center gap-1 min-w-0">
          <div className="relative shrink-0">
            <img
              src={optimizeCloudinaryImageUrl(selectedPmUser.avatarUrl, { isAvatar: true }) || selectedPmUser.avatarUrl || falconIcon}
              alt={selectedPmUser.username}
              className="w-6 h-6 rounded-full object-cover border border-amber-500/50 shadow-2xs"
            />
            {(() => {
              const matched = allConnectedUsers.find((u) => u.username.toLowerCase() === selectedPmUser.username.toLowerCase()) || rosterUsers.find((u) => u.username.toLowerCase() === selectedPmUser.username.toLowerCase());
              const targetCandidate = matched || selectedPmUser;
              const isGhostUser = Boolean(matched?.isGhost || selectedPmUser.isGhost);
              const canSeeGhost = canViewerSeeUser(targetCandidate);
              const dotBorder = isLightTheme ? 'border-white' : 'border-slate-900';
              if (isGhostUser && !canSeeGhost) {
                return <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-slate-400 border ${dotBorder}`} title="غير متصل ⚪" />;
              }
              if (isGhostUser) {
                return <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-blue-500 border ${dotBorder} shadow-xs`} title="متواجد بوضع مخفي 🔵" />;
              }
              const state = matched?.presenceState || selectedPmUser.presenceState || (matched ? 'online' : 'offline');
              return state === 'away' ? (
                <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400 border ${dotBorder} shadow-xs animate-pulse`} title="في الانتظار 🟡" />
              ) : state === 'offline' ? (
                <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-slate-400 border ${dotBorder}`} title="أوفلاين ⚪" />
              ) : (
                <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 border ${dotBorder} shadow-xs`} title="نشط 🟢" />
              );
            })()}
          </div>
          <div className="min-w-0">
            <div className="font-bold text-xs flex items-center gap-1 leading-tight">
              {(() => {
                const partnerGifts = selectedPmUser.giftBadges || rosterUsers.find((u) => u.username.toLowerCase() === selectedPmUser.username.toLowerCase())?.giftBadges || allRegisteredMembers.find((m) => m.username.toLowerCase() === selectedPmUser.username.toLowerCase())?.giftBadges;
                const primaryGift = partnerGifts?.[0]?.trim();
                if (primaryGift) {
                  return (
                    <img
                      src={optimizeCloudinaryImageUrl(primaryGift, { maxWidth: 36, quality: 'low' }) || primaryGift}
                      alt="هدية"
                      title="هدية تكريمية مرافقة للاسم"
                      className="w-4 h-4 object-contain inline-block shrink-0 drop-shadow-xs"
                    />
                  );
                }
                return null;
              })()}
              {(() => {
                const bannerUrl = bannersReady ? getUserBanner(selectedPmUser.username, selectedPmUser.nameBannerUrl) : undefined;
                if (bannerUrl) {
                  return (
                    <img
                      src={optimizeCloudinaryImageUrl(bannerUrl, { maxWidth: 150, quality: 'low' }) || bannerUrl}
                      alt={selectedPmUser.username}
                      title={selectedPmUser.username}
                      onClick={() => openUserProfile(selectedPmUser)}
                      className="h-4 max-h-[17px] max-w-[100px] sm:max-w-[140px] object-contain rounded inline-block cursor-pointer hover:opacity-90"
                    />
                  );
                }
                return <span className="truncate max-w-[90px] sm:max-w-[130px]">{getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)}</span>;
              })()}
              <span className="text-[10px] shrink-0">{selectedPmUser.flag}</span>
            </div>
            <div className={`text-[9px] flex items-center gap-1 leading-none ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
              {(() => {
                const matched = allConnectedUsers.find((u) => u.username.toLowerCase() === selectedPmUser.username.toLowerCase()) || rosterUsers.find((u) => u.username.toLowerCase() === selectedPmUser.username.toLowerCase());
                const state = matched?.presenceState || selectedPmUser.presenceState || (matched ? 'online' : 'offline');
                const customStatusColor = resolveReadableStatusColor(matched ? matched.statusColor : selectedPmUser.statusColor, isLightTheme);
                return (
                  <>
                    {state === 'away' ? (
                      <span className={`${isLightTheme ? 'text-amber-700' : 'text-amber-400'} font-bold`}>انتظار 🟡</span>
                    ) : state === 'offline' ? (
                      <span className={isLightTheme ? 'text-slate-500' : 'text-slate-400'}>أوفلاين ⚪</span>
                    ) : (
                      <span className={`${isLightTheme ? 'text-emerald-700' : 'text-emerald-400'} font-bold`}>متصل 🟢</span>
                    )}
                    {selectedPmUser.statusQuote && (
                      <span
                        className={`truncate max-w-[60px] sm:max-w-[90px] ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}
                        style={customStatusColor ? { color: customStatusColor } : undefined}
                      >
                        • {selectedPmUser.statusQuote}
                      </span>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>

        {/* User's Active Mic Controls if on mic slot */}
        {currentUser.micSlot !== null && (
          <div className="flex items-center gap-1 bg-emerald-900/90 text-emerald-200 border border-emerald-500/60 px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>مايك ({currentUser.micSlot})</span>
            <button
              type="button"
              onClick={handleToggleSmartEchoIsolation}
              data-smart-isolation={smartIsolationStatus.enabled ? 'on' : 'off'}
              data-blocking-bleed={smartIsolationStatus.isBlockingBleed ? 'true' : 'false'}
              className={`px-1 rounded text-[9px] cursor-pointer transition-colors ${
                smartIsolationStatus.enabled
                  ? 'bg-emerald-500/30 text-emerald-100 border border-emerald-400/50'
                  : 'bg-slate-800/80 text-slate-300 border border-slate-600'
              }`}
              title="عزل الصوت الذكي: فصل مسار المايك عن الموسيقى ومنع الصدى"
            >
              {smartIsolationStatus.enabled ? '🛡️ عزل' : 'عزل ✕'}
            </button>
            <button
              type="button"
              onClick={handleToggleMicMuteUnified}
              className="hover:text-amber-300 text-[9px] cursor-pointer"
            >
              {currentUser.isMuted ? 'تفعيل' : 'كتم'}
            </button>
            <button
              type="button"
              onClick={handleDropMic}
              className="text-rose-300 hover:text-white text-[9px] cursor-pointer"
            >
              ترك
            </button>
          </div>
        )}

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowPmMediaVaultModal(true)}
            className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer shadow-2xs transition-colors ${
              isLightTheme
                ? 'bg-slate-200/80 hover:bg-slate-300 text-slate-800 border border-slate-300'
                : 'bg-white/10 hover:bg-white/20 text-sky-300'
            }`}
            title="خزينة الوسائط المشتركة 🖼️"
          >
            <ImageIcon className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => setShowPmPrivacyModal(true)}
            className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer shadow-2xs transition-colors ${
              isLightTheme
                ? 'bg-slate-200/80 hover:bg-slate-300 text-slate-800 border border-slate-300'
                : 'bg-white/10 hover:bg-white/20 text-amber-300'
            }`}
            title="خصوصية الخاص وقفل PIN 🔒"
          >
            <Shield className="w-3 h-3" />
          </button>

          {hasPmPinEnabled(currentUser.username) && (
            <button
              type="button"
              onClick={() => setPmUnlockedSession(false)}
              className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer shadow-2xs transition-colors ${
                isLightTheme
                  ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border border-amber-300'
                  : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300'
              }`}
              title="قفل الخاص فوراً"
            >
              <Lock className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowPmEncryptionModal(true)}
            className="p-1 bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-500/50 text-emerald-300 text-[9px] font-bold rounded flex items-center gap-0.5 transition-colors cursor-pointer shadow-2xs active:scale-95"
            title="محادثة مشفرة E2EE 🔒"
          >
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span className="hidden sm:inline">E2EE</span>
          </button>

          <button
            type="button"
            onClick={() => handleStartPmCall('audio')}
            className="w-6 h-6 sm:w-auto sm:px-1.5 sm:py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold rounded flex items-center justify-center gap-0.5 transition-colors cursor-pointer shadow-2xs"
            title="مكالمة صوتية خاصة"
          >
            <Phone className="w-3 h-3" />
            <span className="hidden sm:inline">صوت</span>
          </button>

          <button
            type="button"
            onClick={() => handleStartPmCall('video')}
            className="w-6 h-6 sm:w-auto sm:px-1.5 sm:py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-bold rounded flex items-center justify-center gap-0.5 transition-colors cursor-pointer shadow-2xs"
            title="مكالمة فيديو خاصة"
          >
            <Video className="w-3 h-3" />
            <span className="hidden sm:inline">فيديو</span>
          </button>

          {isSplit ? (
            <button
              type="button"
              onClick={() => setPmWindowMode('full')}
              className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer shadow-2xs transition-all ${
                isLightTheme
                  ? 'bg-slate-200/80 hover:bg-slate-300 text-slate-800 border border-slate-300'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title="تكبير للشاشة الكاملة 🗖"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPmWindowMode('split')}
              className={`w-6 h-6 flex items-center justify-center rounded cursor-pointer shadow-2xs transition-all ${
                isLightTheme
                  ? 'bg-slate-200/80 hover:bg-slate-300 text-slate-800 border border-slate-300'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title="تصغير لنصف الشاشة العلوي 🗗"
            >
              <Minimize2 className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSelectedPmUser(null)}
            className={`px-1.5 py-0.5 text-[9px] font-bold rounded cursor-pointer transition-colors ${
              isLightTheme
                ? 'bg-slate-200/80 hover:bg-slate-300 text-slate-800 border border-slate-300'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
            title="الرجوع لقائمة المحادثات الخاصة"
          >
            قائمة
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedPmUser(null);
              setActiveDrawer('none');
            }}
            className="w-6 h-6 bg-red-600 hover:bg-red-700 active:scale-95 text-white flex items-center justify-center rounded font-bold shadow-md cursor-pointer transition-all"
            title="إغلاق نافذة الخاص والعودة للروم كاملاً"
          >
            <X className="w-3.5 h-3.5 stroke-[3]" />
          </button>
        </div>
      </div>

      {/* Per-Chat PIN Gate or Messages Stream & Composer */}
      {(() => {
        void pmPinVersion;
        const activePartnerKey = selectedPmUser.username.trim().toLowerCase();
        const isThreadLocked =
          hasPerChatPmPin(currentUser.username, selectedPmUser.username) &&
          !unlockedPmChats[activePartnerKey];
        if (isThreadLocked) {
          return (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 text-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center">
                <Lock className="w-6 h-6 text-indigo-400" />
              </div>
              <div>
                <h4 className="text-sm font-bold">هذه المحادثة مقفلة برمز سري 🔒</h4>
                <p className={`text-xs mt-1 ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                  أدخل رمز PIN الخاص بهذه المحادثة لعرض الرسائل أو الإرسال.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPmChatPinModal({ mode: 'unlock', partner: selectedPmUser })}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold touch-target-44 cursor-pointer"
                >
                  إدخال رمز PIN لفتح المحادثة
                </button>
                <button
                  type="button"
                  onClick={() => setPmChatPinModal({ mode: 'manage', partner: selectedPmUser })}
                  className={`px-3 py-2 rounded-xl text-xs font-bold touch-target-44 cursor-pointer ${
                    isLightTheme ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                >
                  إدارة القفل
                </button>
              </div>
            </div>
          );
        }
        return null;
      })()}

      {!(hasPerChatPmPin(currentUser.username, selectedPmUser.username) && !unlockedPmChats[selectedPmUser.username.trim().toLowerCase()]) && (
        <>
          <div
            className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-all relative ${getWallpaperContainerClass(activeWallpaper, curTheme, 'bg-slate-950/40')}`}
          >
            {(() => {
              const olderPmButtonNode =
                hasMoreOlderPm && activePmThreadMessages.length > 0 && selectedPmUser ? (
                  <div className="flex justify-center py-1">
                    <button
                      type="button"
                      disabled={loadingOlderPm}
                      onClick={() => {
                        setLoadingOlderPm(true);
                        socket?.emit('getPrivateChatPage', {
                          partnerUsername: selectedPmUser.username,
                          beforeTimestamp: activePmThreadMessages[0]?.timestamp,
                          limit: isWeakNetwork ? 15 : 30
                        });
                      }}
                      className={`px-3 py-1 rounded-full text-[10px] font-bold border transition-colors cursor-pointer disabled:opacity-60 ${
                        isLightTheme
                          ? 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300 shadow-2xs'
                          : 'bg-slate-800/80 hover:bg-slate-700 text-amber-200 border-slate-700'
                      }`}
                    >
                      {loadingOlderPm ? 'جاري تحميل الرسائل الأقدم...' : 'تحميل رسائل أقدم ⬆️'}
                    </button>
                  </div>
                ) : null;

              const renderPmEntry = (pm: PrivateMessage, idx: number) => {
                const isMe = pm.fromUsername.toLowerCase() === currentUser.username.toLowerCase();
                const isRowEditing = editingPmId === pm.id;
                const senderLower = pm.fromUsername.trim().toLowerCase();
                const liveSender = isMe
                  ? currentUser
                  : allConnectedUsers.find((u) => u.username.toLowerCase() === senderLower) ||
                    rosterUsers.find((u) => u.username.toLowerCase() === senderLower);
                const senderNameColor = pm.fromNameColor ?? liveSender?.nameColor;
                const senderTextColor = pm.fromTextColor ?? liveSender?.textColor;
                const senderNameGradient = pm.fromNameGradient ?? liveSender?.nameGradient;
                return (
                  <PrivateMessageRow
                    key={pm.clientTempId ? `pm-${pm.clientTempId}` : pm.id ? `msg-${pm.id}-${idx}` : `pm-${idx}`}
                    pm={pm}
                    isMe={isMe}
                    timeLabel={formatMessageTime(pm)}
                    senderAvatarUrl={getUserAvatar ? getUserAvatar(pm.fromUsername, pm.fromAvatar) : pm.fromAvatar}
                    falconIcon={falconIcon}
                    senderBannerUrl={getUserBanner(pm.fromUsername, pm.fromNameBannerUrl)}
                    senderDisplayName={getUserDisplayName(pm.fromUsername, pm.fromDisplayName)}
                    senderNameColor={senderNameColor}
                    senderTextColor={senderTextColor}
                    senderNameGradient={senderNameGradient}
                    memberBannerScale={memberBannerScale}
                    memberAvatarScale={memberAvatarScale}
                    isEditing={isRowEditing}
                    editingText={isRowEditing ? editingPmText : ''}
                    bubbleStyle={bubbleStyle}
                    curTheme={curTheme}
                    activeWallpaper={activeWallpaper}
                    isNightMode={isNightMode}
                    isHighContrastMode={isHighContrastMode}
                    allowBanners={bannersReady}
                    onOpenUserProfileByName={handleRowOpenUserProfileByName}
                    onReply={handlePmRowReply}
                    onStartEdit={handlePmRowStartEdit}
                    onChangeEditingText={setEditingPmText}
                    onSaveEdit={handlePmRowSaveEdit}
                    onCancelEdit={handlePmRowCancelEdit}
                    onDelete={handlePmRowDelete}
                    onOpenMedia={handleRowOpenMedia}
                  />
                );
              };

              if (activePmThreadMessages.length > 50) {
                const lastPm = activePmThreadMessages[activePmThreadMessages.length - 1];
                const lastPmIsMine = Boolean(
                  lastPm && lastPm.fromUsername?.trim().toLowerCase() === currentUser.username.trim().toLowerCase()
                );
                const lastPmKey = lastPm ? lastPm.clientTempId || lastPm.id || activePmThreadMessages.length : undefined;
                return (
                  <VirtualizedSimpleList
                    items={activePmThreadMessages}
                    estimateHeight={80}
                    className="flex-1 min-h-0 p-1 sm:p-1.5"
                    autoScrollBottomKey={`${selectedPmUser?.username?.trim().toLowerCase() || ''}:${pmWindowMode}:${pmUnlockedSession ? 'u' : 'l'}`}
                    forceScrollTrigger={lastPmIsMine ? lastPmKey : undefined}
                    initialNearBottom={getIsPmNearBottom ? getIsPmNearBottom() : true}
                    getItemKey={(pm, idx) => pm.clientTempId || pm.id || idx}
                    onNearBottomChange={onPmNearBottomChange}
                    onReachTop={() => {
                      if (hasMoreOlderPm && !loadingOlderPm && selectedPmUser) {
                        setLoadingOlderPm(true);
                        socket?.emit('getPrivateChatPage', {
                          partnerUsername: selectedPmUser.username,
                          beforeTimestamp: activePmThreadMessages[0]?.timestamp,
                          limit: isWeakNetwork ? 15 : 30
                        });
                      }
                    }}
                    topContent={olderPmButtonNode}
                    renderItem={(pm, idx) => <div className="pb-1">{renderPmEntry(pm, idx)}</div>}
                  />
                );
              }

              return (
                <div
                  ref={attachPmScrollRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (onPmContainerScroll) {
                      onPmContainerScroll(e);
                    } else {
                      onPmNearBottomChange?.(el.scrollHeight - el.scrollTop - el.clientHeight < 140);
                    }
                    if (
                      el.scrollTop <= 40 &&
                      hasMoreOlderPm &&
                      !loadingOlderPm &&
                      activePmThreadMessages.length > 0 &&
                      selectedPmUser
                    ) {
                      setLoadingOlderPm(true);
                      socket?.emit('getPrivateChatPage', {
                        partnerUsername: selectedPmUser.username,
                        beforeTimestamp: activePmThreadMessages[0]?.timestamp,
                        limit: isWeakNetwork ? 15 : 30
                      });
                    }
                  }}
                  className="flex-1 min-h-0 p-1 sm:p-1.5 overflow-y-auto modal-scroll-container overscroll-contain"
                >
                  <div ref={pmScrollContentRef} className="space-y-0.5 sm:space-y-1">
                    {olderPmButtonNode}
                    {activePmThreadMessages.map((pm, idx) => renderPmEntry(pm, idx))}
                    {activePmThreadMessages.length === 0 && (
                      <div className={`text-center py-6 text-xs ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                        لا توجد رسائل بينك وبين {getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)} بعد.<br />
                        اكتب رسالتك أو سجل مقطعاً صوتياً لبدء المحادثة المنفردة.
                      </div>
                    )}
                    <div ref={pmMessagesEndRef} />
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Bottom PM Input Bar */}
          <div className={`p-1 sm:p-1.5 border-t ${curTheme.cardBorder || 'border-slate-800'} ${curTheme.cardBg || 'bg-[#19130d]'} flex flex-col gap-0.5 shadow-sm shrink-0`}>
            {pmReplyingTo && (
              <div className={`px-1.5 py-0.2 rounded flex items-center justify-between text-[10px] border ${
                isLightTheme
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
              }`}>
                <div className="flex items-center gap-1 min-w-0">
                  <Reply className={`w-2.5 h-2.5 rotate-180 flex-shrink-0 ${isLightTheme ? 'text-amber-700' : 'text-amber-400'}`} />
                  <span className="font-bold text-[9px]">رد على: @{getUserDisplayName(pmReplyingTo.username)}</span>
                  <span className={`truncate text-[9px] max-w-[160px] ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>"{pmReplyingTo.text}"</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPmReplyingTo(null)}
                  className="p-0.5 text-slate-400 hover:text-red-500 rounded-full cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            )}

            {pmSelfDestructSeconds > 0 && (
              <div className={`flex items-center justify-between px-1.5 py-0.2 rounded text-[9px] border ${
                isLightTheme
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-rose-950/80 border-rose-500/50 text-rose-200'
              }`}>
                <div className="flex items-center gap-1 font-bold">
                  <Flame className={`w-2.5 h-2.5 animate-bounce ${isLightTheme ? 'text-rose-600' : 'text-rose-400'}`} />
                  <span>رسالة ذاتية الاختفاء:</span>
                  <span className={`font-mono ${isLightTheme ? 'text-amber-700' : 'text-amber-300'}`}>
                    {pmSelfDestructSeconds < 60 ? `${pmSelfDestructSeconds}ث` : `${Math.floor(pmSelfDestructSeconds / 60)}د`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPmSelfDestructSeconds(0)}
                  className="px-1 text-rose-500 hover:text-rose-700 rounded text-[9px] font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {selectedPmUser && Boolean(pmTypingUsers[selectedPmUser.username.trim().toLowerCase()]) && (
              <div className={`flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-bold animate-pulse border ${
                isLightTheme
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}>
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                <span>{getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)} يكتب الآن... ✍️</span>
              </div>
            )}

            {(() => {
              const partnerLower = selectedPmUser?.username?.trim().toLowerCase() || '';
              const livePartner =
                allConnectedUsers.find((u) => u.username.toLowerCase() === partnerLower) ||
                rosterUsers.find((u) => u.username.toLowerCase() === partnerLower) ||
                selectedPmUser;
              const viewerRoleLower = (currentUser?.role || '').trim().toLowerCase();
              const isLockedForViewer =
                Boolean(livePartner?.isPmDisabled || livePartner?.pmPrivacyMode === 'none') &&
                viewerRoleLower !== 'hassan' &&
                viewerRoleLower !== 'admin' &&
                viewerRoleLower !== 'super';
              return isLockedForViewer;
            })() ? (
              <div className="p-1.5 bg-rose-950/80 border border-rose-500/50 rounded-lg text-center text-[10px] text-rose-200 font-bold flex items-center justify-center gap-1.5">
                <Lock className="w-3 h-3 text-rose-400 shrink-0" />
                <span>قام {getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)} بتعطيل استلام المحادثات الخاصة (الخاص مقفل 🔒)</span>
              </div>
            ) : isPmRecordingVoice ? (
              <div className="flex items-center justify-center py-0.5">
                <VoiceRecorder
                  onSendVoice={(voiceData) => {
                    sendPrivateMessageResilient(selectedPmUser, {
                      text: '',
                      voiceNote: voiceData,
                      replyTo: pmReplyingTo || undefined,
                      selfDestructSeconds: pmSelfDestructSeconds > 0 ? pmSelfDestructSeconds : undefined
                    });
                    setPmReplyingTo(null);
                    setIsPmRecordingVoice(false);
                    const destLabel = getUploadDestinationLabel(voiceData);
                    showToast(`تم إرسال التسجيل الصوتي في الخاص (${destLabel})`, voiceData.storageLocation === 'local' ? 'info' : 'success');
                  }}
                  onCancel={() => setIsPmRecordingVoice(false)}
                  onError={(msg) => showToast(msg, 'error')}
                />
              </div>
            ) : (
              <PmChatComposer
                ref={pmComposerRef}
                placeholder={`رسالة خاصة إلى ${getUserDisplayName(selectedPmUser.username, selectedPmUser.displayName)}...`}
                curTheme={curTheme}
                onNotifyPmTyping={notifyPmTyping}
                onInputFocusScroll={onPmInputFocusScroll}
                onSendPmText={(trimmedText) => {
                  const expandedText = expandClientShortcuts(trimmedText, shortcuts);
                  sendPrivateMessageResilient(selectedPmUser, {
                    text: expandedText,
                    replyTo: pmReplyingTo || undefined,
                    selfDestructSeconds: pmSelfDestructSeconds > 0 ? pmSelfDestructSeconds : undefined,
                    shortcutsExpanded: true
                  });
                  setPmReplyingTo(null);
                }}
                leftToolsSlot={
                  <>
                    <label
                      className={`p-1 cursor-pointer rounded flex-shrink-0 transition-colors ${
                        isLightTheme ? 'text-slate-600 hover:text-indigo-700 hover:bg-slate-200/80' : 'text-slate-400 hover:text-indigo-400 hover:bg-slate-800'
                      }`}
                      title="إرسال صورة أو فيديو"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-rose-500" />
                      <input
                        type="file"
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={(e) =>
                          handleFileUpload(e, (dataUrl) => {
                            sendPrivateMessageResilient(selectedPmUser, {
                              text: '',
                              mediaUrl: dataUrl,
                              replyTo: pmReplyingTo || undefined,
                              selfDestructSeconds: pmSelfDestructSeconds > 0 ? pmSelfDestructSeconds : undefined
                            });
                            setPmReplyingTo(null);
                            showToast('تم إرسال الوسائط في الخاص 🎥📸', 'success');
                          }, { purpose: 'chat' })
                        }
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => setIsPmRecordingVoice(true)}
                      className={`p-1 rounded cursor-pointer transition-colors flex-shrink-0 ${
                        isLightTheme ? 'text-slate-600 hover:text-rose-700 hover:bg-slate-200/80' : 'text-slate-400 hover:text-rose-400 hover:bg-slate-800'
                      }`}
                      title="تسجيل صوتي 🎙️"
                    >
                      <Mic className="w-3.5 h-3.5 text-rose-600" />
                    </button>

                    <div className="relative flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowPmSelfDestructMenu((v) => !v)}
                        className={`p-1 rounded cursor-pointer transition-all flex items-center gap-0.5 ${
                          pmSelfDestructSeconds > 0
                            ? 'bg-rose-950/90 text-rose-400 border border-rose-500/60 shadow-xs'
                            : isLightTheme
                            ? 'text-slate-600 hover:text-rose-700 hover:bg-slate-200/80'
                            : 'text-slate-400 hover:text-rose-400 hover:bg-slate-800'
                        }`}
                        title="مؤقت التدمير الذاتي 🔥"
                      >
                        <Flame className={`w-3 h-3 ${pmSelfDestructSeconds > 0 ? 'text-rose-400 animate-pulse' : 'text-slate-400'}`} />
                        {pmSelfDestructSeconds > 0 && (
                          <span className="text-[8px] font-bold font-mono text-amber-300">
                            {pmSelfDestructSeconds < 60 ? `${pmSelfDestructSeconds}ث` : `${Math.floor(pmSelfDestructSeconds / 60)}د`}
                          </span>
                        )}
                      </button>

                      {showPmSelfDestructMenu && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute bottom-full mb-1 right-0 sm:right-auto sm:left-0 z-50 w-44 bg-[#19130d] border border-rose-500/40 rounded-lg p-1.5 shadow-2xl space-y-0.5 text-right animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md"
                        >
                          <div className="flex items-center justify-between pb-0.5 border-b border-rose-500/20 text-rose-300 text-[9px] font-bold">
                            <span className="flex items-center gap-1">
                              <Flame className="w-2.5 h-2.5 text-rose-400" />
                              <span>مؤقت التدمير الذاتي</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowPmSelfDestructMenu(false)}
                              className="text-slate-400 hover:text-white p-0.5 cursor-pointer text-[9px]"
                            >
                              ✕
                            </button>
                          </div>
                          <div className="grid grid-cols-1 gap-0.5 pt-0.5">
                            {[
                              { sec: 0, label: 'إيقاف (رسالة عادية)', icon: '💬' },
                              { sec: 10, label: '10 ثوانٍ (سريعة)', icon: '⚡' },
                              { sec: 30, label: '30 ثانية (موصى بها)', icon: '⏱️' },
                              { sec: 60, label: '1 دقيقة واحدة', icon: '⏳' },
                              { sec: 300, label: '5 دقائق', icon: '⌛' }
                            ].map((opt) => (
                              <button
                                key={opt.sec}
                                type="button"
                                onClick={() => {
                                  setPmSelfDestructSeconds(opt.sec);
                                  setShowPmSelfDestructMenu(false);
                                  if (opt.sec > 0) {
                                    showToast(`تم تفعيل التدمير الذاتي: ${opt.sec < 60 ? `${opt.sec} ثانية` : `${Math.floor(opt.sec / 60)} دقيقة`} 🔥`, 'info');
                                  } else {
                                    showToast('تم إيقاف مؤقت التدمير الذاتي', 'info');
                                  }
                                }}
                                className={`w-full flex items-center justify-between px-1.5 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                                  pmSelfDestructSeconds === opt.sec
                                    ? 'bg-rose-900/70 text-amber-300 border border-rose-500/50'
                                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                                }`}
                              >
                                <span className="flex items-center gap-1">
                                  <span>{opt.icon}</span>
                                  <span>{opt.label}</span>
                                </span>
                                {pmSelfDestructSeconds === opt.sec && <Check className="w-2.5 h-2.5 text-amber-400" />}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="relative flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowPmEmojiPicker((v) => !v)}
                        className={`p-1 rounded cursor-pointer transition-colors ${
                          showPmEmojiPicker
                            ? isLightTheme
                              ? 'bg-amber-200 text-amber-900 border border-amber-400'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                            : isLightTheme
                            ? 'text-slate-600 hover:text-amber-700 hover:bg-slate-200/80'
                            : 'text-slate-400 hover:text-amber-400 hover:bg-slate-800'
                        }`}
                        title="الفيسات المخصصة والملصقات 😊🎨"
                      >
                        <Smile className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                      </button>

                      {showPmEmojiPicker && (
                        <Suspense fallback={null}>
                          <CustomEmojiPickerPopover
                            items={emblemsConfig.items}
                            vintageStickers={VINTAGE_STICKERS}
                            title="فيسات وملصقات الخاص"
                            alignClassName="bottom-full mb-1.5 right-0"
                            onSelectCustomEmoji={(shortcut) => {
                              pmComposerRef.current?.setText((prev) => (prev ? `${prev} ${shortcut} ` : `${shortcut} `));
                              pmComposerRef.current?.focus();
                              showToast(`تم إدراج كود الفيس [${shortcut}] ⚡`, 'info');
                            }}
                            onSelectSticker={(stk) => {
                              sendPrivateMessageResilient(selectedPmUser, {
                                text: '',
                                mediaUrl: stk.imageUrl,
                                replyTo: pmReplyingTo || undefined,
                                selfDestructSeconds: pmSelfDestructSeconds > 0 ? pmSelfDestructSeconds : undefined
                              });
                              setPmReplyingTo(null);
                            }}
                            onSelectVintage={(emojiChar) => {
                              pmComposerRef.current?.setText((prev) => (prev ? `${prev}${emojiChar}` : emojiChar));
                              pmComposerRef.current?.focus();
                            }}
                            onClose={() => setShowPmEmojiPicker(false)}
                          />
                        </Suspense>
                      )}
                    </div>
                  </>
                }
              />
            )}
          </div>
        </>
      )}
    </div>
  );
};

interface PrivateChatDrawerPanelProps extends PmThreadSharedProps {
  pmUnlockedSession: boolean;
  privateMessages: PrivateMessage[];
  unreadPerUser: Record<string, number>;
  setUnreadPerUser: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  setNotificationCount: React.Dispatch<React.SetStateAction<number>>;
  clearUnreadForPartner: (partnerUsername?: string) => void;
  isUserIgnored: (username?: string) => boolean;
  pmSearchQuery: string;
  setPmSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  pmShowArchived: boolean;
  setPmShowArchived: React.Dispatch<React.SetStateAction<boolean>>;
  pmArchivedUsers: string[];
  setPmArchivedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  pmPinnedUsers: string[];
  setPmPinnedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  pmMutedUsers: string[];
  setPmMutedUsers: React.Dispatch<React.SetStateAction<string[]>>;
  getUserFlagNumber: (username?: string, explicitNum?: number) => number | undefined;
}

export const PrivateChatDrawerPanel: React.FC<PrivateChatDrawerPanelProps> = (props) => {
  const {
    currentUser,
    selectedPmUser,
    setSelectedPmUser,
    setActiveDrawer,
    curTheme,
    isLightTheme,
    bannersReady,
    falconIcon,
    allConnectedUsers,
    rosterUsers,
    canViewerSeeUser,
    getUserBanner,
    getUserDisplayName,
    getUserFlagNumber,
    pmUnlockedSession,
    setPmUnlockedSession,
    setShowPmPrivacyModal,
    privateMessages,
    unreadPerUser,
    setUnreadPerUser,
    setNotificationCount,
    clearUnreadForPartner,
    isUserIgnored,
    pmSearchQuery,
    setPmSearchQuery,
    pmShowArchived,
    setPmShowArchived,
    pmArchivedUsers,
    setPmArchivedUsers,
    pmPinnedUsers,
    setPmPinnedUsers,
    pmMutedUsers,
    setPmMutedUsers,
    pmPinVersion,
    unlockedPmChats,
    setPmChatPinModal,
    formatMessageTime,
    showToast
  } = props;

  useEscapeKey(true, () => {
    setSelectedPmUser(null);
    setActiveDrawer('none');
  });

  return (
    <div className={`absolute inset-y-0 right-0 w-[92%] sm:w-[86%] max-w-md h-full ${curTheme.drawerBg} ${isLightTheme ? 'text-slate-900' : 'text-slate-100'} z-40 shadow-2xl border-l ${curTheme.cardBorder} flex flex-col min-h-0 overflow-hidden animate-in slide-in-from-right duration-200 text-right`}>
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
      ) : !selectedPmUser ? (
        <>
          <div className={`shrink-0 ${curTheme.drawerHeaderBg || curTheme.headerBg} ${curTheme.accentText} pt-[max(0.5rem,env(safe-area-inset-top))] px-2.5 py-1.5 flex items-center justify-between shadow-md border-b ${curTheme.headerBorder}`}>
            <div className="flex items-center gap-1.5 min-w-0">
              <MessageCircle className={`w-4 h-4 shrink-0 ${isLightTheme ? 'text-amber-700' : 'text-amber-400'}`} />
              <span className="font-bold text-xs sm:text-sm truncate max-w-[170px] sm:max-w-[220px]">
                المحادثات الخاصة
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowPmPrivacyModal(true)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 border transition-colors cursor-pointer ${
                  isLightTheme
                    ? 'bg-white/90 hover:bg-slate-100 text-slate-800 border-slate-300'
                    : 'bg-white/10 hover:bg-white/20 text-amber-300 border-white/15'
                }`}
                title="إعدادات خصوصية الخاص وقفل PIN 🔒"
              >
                <Shield className="w-3 h-3" />
                <span>الخصوصية</span>
              </button>
              {Object.values(unreadPerUser).some((c) => c > 0) && (
                <button
                  onClick={() => {
                    setUnreadPerUser({});
                    try {
                      removeMigratedStorage('session', APP_SESSION_KEYS.UNREAD_PM);
                    } catch {}
                    setNotificationCount(0);
                    showToast('تم تحديد جميع المحادثات كمقروءة ✨', 'success');
                  }}
                  className={`px-2 py-0.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                    isLightTheme ? 'text-amber-800' : 'text-amber-200'
                  }`}
                  title="تصفير وتحديد جميع الرسائل الخاصة كمقروءة"
                >
                  تحديد الكل كمقروء
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedPmUser(null);
                  setActiveDrawer('none');
                }}
                className="w-7 h-7 shrink-0 bg-red-600 hover:bg-red-700 active:scale-95 text-white flex items-center justify-center rounded-md font-bold shadow-md cursor-pointer transition-all"
                title="إغلاق نافذة الخاص"
              >
                <X className="w-3.5 h-3.5 stroke-[3]" />
              </button>
            </div>
          </div>

          <div className={`flex-1 min-h-0 flex flex-col overflow-hidden ${curTheme.drawerBg}`}>
            <div className={`px-2 py-1.5 border-b ${curTheme.cardBorder} ${curTheme.cardBg} flex items-center justify-between shrink-0`}>
              <span className={`font-bold text-[11px] ${curTheme.accentText}`}>صندوق الرسائل الخاصة المنفردة:</span>
              <button
                onClick={() => setActiveDrawer('users')}
                className={`text-[10.5px] font-bold cursor-pointer ${isLightTheme ? 'text-indigo-700 hover:text-indigo-900' : 'text-amber-400 hover:text-amber-300'}`}
              >
                + جميع المتواجدين ({rosterUsers.filter((u) => canViewerSeeUser(u)).length})
              </button>
            </div>

            <div className={`px-2 py-1.5 ${curTheme.subHeaderBg} border-b ${curTheme.subHeaderBorder} flex-shrink-0`}>
              <div className={`text-[10.5px] font-bold mb-1 flex items-center justify-between ${isLightTheme ? 'text-slate-800' : 'text-amber-300'}`}>
                <span>بدء محادثة خاصة فورية مع متواجد:</span>
                <span className={`text-[10px] font-semibold ${isLightTheme ? 'text-emerald-700' : 'text-emerald-400'}`}>{rosterUsers.filter((u) => u.id !== currentUser.id && canViewerSeeUser(u)).length} متاح</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {rosterUsers
                  .filter((u) => u.id !== currentUser.id && !isUserIgnored(u.username) && canViewerSeeUser(u))
                  .map((user) => (
                    <button
                      key={user.id}
                      onClick={() => {
                        setSelectedPmUser(user);
                        clearUnreadForPartner(user.username);
                      }}
                      className={`flex flex-col items-center gap-1 p-1 rounded-lg transition-colors cursor-pointer flex-shrink-0 w-14 ${isLightTheme ? 'hover:bg-slate-200/70' : 'hover:bg-white/10'}`}
                    >
                      <div className="relative">
                        <img
                          src={optimizeCloudinaryImageUrl(user.avatarUrl, { isAvatar: true }) || user.avatarUrl || falconIcon}
                          alt={user.username}
                          className="w-10 h-10 rounded-full object-cover border border-indigo-300"
                        />
                        {user.isVoice && (
                          <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white" />
                        )}
                      </div>
                      {(() => {
                        const banner = bannersReady ? getUserBanner(user.username, user.nameBannerUrl) : undefined;
                        if (banner) {
                          return (
                            <img
                              src={optimizeCloudinaryImageUrl(banner, { maxWidth: 80, quality: 'low' }) || banner}
                              alt={user.username}
                              className="h-3 max-w-[52px] object-contain rounded mx-auto"
                            />
                          );
                        }
                        return (
                          <span className={`text-[10px] font-bold truncate w-full text-center ${isLightTheme ? 'text-slate-900' : 'text-slate-200'}`}>
                            {getUserDisplayName(user.username, user.displayName)}
                          </span>
                        );
                      })()}
                    </button>
                  ))}
              </div>
            </div>

            <div className={`px-2 py-1.5 border-b ${curTheme.cardBorder} ${curTheme.cardBg} flex items-center gap-1.5 shrink-0`}>
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pmSearchQuery}
                  onChange={(e) => setPmSearchQuery(e.target.value)}
                  placeholder="بحث في المحادثات..."
                  className={`w-full pr-7 pl-2 py-1 rounded-lg text-[11px] border outline-none ${
                    isLightTheme
                      ? 'bg-white text-slate-900 border-slate-300 focus:border-amber-500'
                      : 'bg-slate-900 text-slate-100 border-slate-700 focus:border-amber-500'
                  }`}
                />
              </div>
              <button
                type="button"
                onClick={() => setPmShowArchived((v) => !v)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer shrink-0 ${
                  pmShowArchived
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : isLightTheme
                    ? 'bg-slate-100 text-slate-700 border-slate-300'
                    : 'bg-slate-800 text-slate-300 border-slate-700'
                }`}
              >
                الأرشيف ({pmArchivedUsers.length})
              </button>
            </div>

            <div className={`flex-1 min-h-0 overflow-y-auto modal-scroll-container overscroll-contain divide-y ${isLightTheme ? 'divide-slate-100' : 'divide-slate-800/80'}`}>
              {(() => {
                const partnersMap: Record<string, { displayKey: string; user?: User; lastMsg?: PrivateMessage; unread: number }> = {};
                const safePrivateMessages = Array.isArray(privateMessages) ? privateMessages : [];
                const myLower = (currentUser.username || '').trim().toLowerCase();

                const getUnreadCaseInsensitive = (targetName: string): number => {
                  const targetLower = targetName.trim().toLowerCase();
                  let total = 0;
                  Object.entries(unreadPerUser).forEach(([k, v]) => {
                    if (k.trim().toLowerCase() === targetLower) total += v || 0;
                  });
                  return total;
                };

                safePrivateMessages.forEach((pm) => {
                  if (!pm || !pm.fromUsername || !pm.toUsername) return;
                  const isSentByMe = pm.fromUsername.trim().toLowerCase() === myLower;
                  const otherUsername = isSentByMe ? pm.toUsername : pm.fromUsername;
                  const otherLower = otherUsername.trim().toLowerCase();
                  if (!otherLower || otherLower === myLower || isUserIgnored(otherUsername)) return;
                  const otherDisplay = isSentByMe ? pm.toDisplayName : pm.fromDisplayName;

                  if (!partnersMap[otherLower]) {
                    const matchedUser =
                      allConnectedUsers.find((u) => u.username.toLowerCase() === otherLower) ||
                      rosterUsers.find((u) => u.username.toLowerCase() === otherLower);
                    partnersMap[otherLower] = {
                      displayKey: matchedUser?.username || otherUsername,
                      user: matchedUser || {
                        id: isSentByMe ? pm.toId : pm.fromId,
                        username: otherUsername,
                        displayName: otherDisplay || otherUsername,
                        room: 'الغرفة العامة',
                        avatarSeed: otherUsername,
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
                        joinedAt: pm.timestamp
                      },
                      lastMsg: pm,
                      unread: getUnreadCaseInsensitive(otherUsername)
                    };
                  } else {
                    if ((pm.timestamp || 0) >= (partnersMap[otherLower].lastMsg?.timestamp || 0)) {
                      partnersMap[otherLower].lastMsg = pm;
                    }
                    partnersMap[otherLower].unread = getUnreadCaseInsensitive(otherUsername);
                  }
                });

                const qLower = pmSearchQuery.trim().toLowerCase();
                const pinnedSet = new Set(pmPinnedUsers.map((u) => u.toLowerCase()));
                const mutedSet = new Set(pmMutedUsers.map((u) => u.toLowerCase()));
                const archivedSet = new Set(pmArchivedUsers.map((u) => u.toLowerCase()));

                const partnersList = Object.entries(partnersMap)
                  .filter(([username, info]) => {
                    const low = username.toLowerCase();
                    const isArch = archivedSet.has(low);
                    if (pmShowArchived ? !isArch : isArch) return false;
                    if (qLower) {
                      const disp = (info.user?.displayName || username).toLowerCase();
                      const lastTxt = (info.lastMsg?.text || '').toLowerCase();
                      return low.includes(qLower) || disp.includes(qLower) || lastTxt.includes(qLower);
                    }
                    return true;
                  })
                  .sort(([aUser, aInfo], [bUser, bInfo]) => {
                    const aPin = pinnedSet.has(aUser.toLowerCase()) ? 1 : 0;
                    const bPin = pinnedSet.has(bUser.toLowerCase()) ? 1 : 0;
                    if (aPin !== bPin) return bPin - aPin;
                    return (bInfo.lastMsg?.timestamp || 0) - (aInfo.lastMsg?.timestamp || 0);
                  });

                if (partnersList.length === 0) {
                  return (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                      <div className={`w-20 h-20 rounded-full flex items-center justify-center text-slate-400 mb-3 shadow-inner ${
                        isLightTheme ? 'bg-slate-200' : 'bg-slate-800/80'
                      }`}>
                        <span className="text-3xl">💬</span>
                      </div>
                      <h3 className={`font-bold text-sm mb-1 ${isLightTheme ? 'text-slate-800' : 'text-slate-100'}`}>
                        {pmShowArchived ? 'لا توجد محادثات مؤرشفة' : 'لا توجد محادثات خاصة بعد'}
                      </h3>
                      <p className={`text-xs mb-4 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>اختر عضواً لبدء محادثة منفردة خاصة بينكما</p>
                      <button
                        onClick={() => setActiveDrawer('users')}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow transition-colors cursor-pointer"
                      >
                        اختيار عضو من المتواجدين ({rosterUsers.length})
                      </button>
                    </div>
                  );
                }

                void pmPinVersion;
                return partnersList.map(([partnerKey, info]) => {
                  const userObj = info.user!;
                  const username = info.displayKey || userObj.username || partnerKey;
                  const unread = info.unread;
                  const lastMsg = info.lastMsg;
                  const lowName = partnerKey.toLowerCase();
                  const isPinned = pinnedSet.has(lowName);
                  const isMuted = mutedSet.has(lowName);
                  const isArchived = archivedSet.has(lowName);
                  const hasChatPin = hasPerChatPmPin(currentUser.username, username);
                  const isChatLocked = hasChatPin && !unlockedPmChats[lowName];
                  const dotBorder = isLightTheme ? 'border-white' : 'border-slate-900';

                  return (
                    <div
                      key={partnerKey}
                      onClick={() => {
                        if (isChatLocked) {
                          setPmChatPinModal({ mode: 'unlock', partner: userObj });
                          return;
                        }
                        setSelectedPmUser(userObj);
                        clearUnreadForPartner(username);
                      }}
                      className={`p-2 flex items-center justify-between cursor-pointer transition-colors ${
                        isPinned
                          ? isLightTheme
                            ? 'bg-amber-50/70 hover:bg-amber-100/70'
                            : 'bg-amber-950/35 hover:bg-amber-950/55'
                          : isLightTheme
                          ? 'bg-white hover:bg-slate-100'
                          : 'bg-transparent hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="relative">
                          <img
                            src={optimizeCloudinaryImageUrl(userObj.avatarUrl, { isAvatar: true }) || userObj.avatarUrl || falconIcon}
                            alt={username}
                            className={`w-9 h-9 rounded-full object-cover border ${isLightTheme ? 'border-slate-300' : 'border-slate-600'}`}
                          />
                          {(() => {
                            const matched = allConnectedUsers.find((u) => u.username.toLowerCase() === username.toLowerCase()) || rosterUsers.find((u) => u.username.toLowerCase() === username.toLowerCase());
                            const targetCandidate = matched || userObj;
                            const isGhostUser = Boolean(matched?.isGhost || userObj.isGhost);
                            const canSeeGhost = canViewerSeeUser(targetCandidate);
                            if (isGhostUser && !canSeeGhost) {
                              return <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-slate-400 border-2 ${dotBorder}`} title="غير متصل ⚪" />;
                            }
                            if (isGhostUser) {
                              return <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-blue-500 border-2 ${dotBorder} shadow-xs ring-1 ring-blue-400`} title="متواجد ولكن بوضع مخفي 🔵" />;
                            }
                            const state = matched?.presenceState || userObj.presenceState || (matched ? 'online' : 'offline');
                            return state === 'away' ? (
                              <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-amber-400 border-2 ${dotBorder} shadow-xs`} title="في الخلفية (بالانتظار) 🟡" />
                            ) : state === 'offline' ? (
                              <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-slate-400 border-2 ${dotBorder}`} title="غير متصل ⚪" />
                            ) : (
                              <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 ${dotBorder} shadow-xs`} title="متواجد ونشط 🟢" />
                            );
                          })()}
                          {unread > 0 && (
                            <span className={`absolute -top-1 -right-1 w-5 h-5 rounded-full bg-rose-600 text-white font-black text-[10px] flex items-center justify-center shadow-md border-2 ${dotBorder}`}>
                              {unread}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className={`font-bold text-xs flex items-center gap-1 ${isLightTheme ? 'text-slate-900' : 'text-slate-100'}`}>
                            {(() => {
                              const partnerBanner = bannersReady ? getUserBanner(username, userObj.nameBannerUrl) : undefined;
                              if (partnerBanner) {
                                return (
                                  <img
                                    src={optimizeCloudinaryImageUrl(partnerBanner, { maxWidth: 150, quality: 'low' }) || partnerBanner}
                                    alt={username}
                                    title={username}
                                    className="h-5 max-h-[22px] max-w-[140px] object-contain rounded inline-block"
                                  />
                                );
                              }
                              return <span>{getUserDisplayName(username, userObj.displayName)}</span>;
                            })()}
                            <span className="inline-flex items-center gap-1">
                              <span>{userObj.flag}</span>
                              {getUserFlagNumber(username, userObj.flagNumber) && (
                                <span className={`text-[9px] font-black px-1 rounded leading-tight font-mono border ${
                                  isLightTheme
                                    ? 'text-amber-700 bg-amber-100 border-amber-300'
                                    : 'text-amber-300 bg-amber-950/60 border-amber-500/40'
                                }`}>
                                  #{getUserFlagNumber(username, userObj.flagNumber)}
                                </span>
                              )}
                            </span>
                          </div>
                          <div className={`text-[11px] truncate max-w-[170px] mt-0.5 ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>
                            {isChatLocked ? (
                              <span className="font-bold text-indigo-400">🔒 محادثة مقفلة برمز سري</span>
                            ) : lastMsg ? (
                              <span>
                                {lastMsg.voiceNote
                                  ? '🎙️ [رسالة صوتية]'
                                  : lastMsg.mediaUrl
                                  ? (lastMsg.mediaType === 'video' || isVideoMediaUrl(lastMsg.mediaUrl) ? '🎥 [فيديو مرفق]' : '📸 [صورة مرفقة]')
                                  : lastMsg.text}
                              </span>
                            ) : (
                              <span>محادثة خاصة منفرده</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 flex-shrink-0 text-left">
                        <span className="text-[10px] text-slate-400 font-mono" title={lastMsg?.timestamp ? new Date(lastMsg.timestamp).toLocaleString('ar-EG') : undefined}>
                          {lastMsg ? formatMessageTime(lastMsg) : ''}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPmPinnedUsers((prev) =>
                                prev.some((x) => x.toLowerCase() === lowName)
                                  ? prev.filter((x) => x.toLowerCase() !== lowName)
                                  : [...prev, username]
                              );
                            }}
                            className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${
                              isPinned
                                ? isLightTheme ? 'bg-amber-200 text-amber-900 font-black' : 'bg-amber-500/30 text-amber-200 font-black'
                                : isLightTheme ? 'text-slate-400 hover:text-slate-700' : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title={isPinned ? 'إلغاء التثبيت' : 'تثبيت المحادثة'}
                          >
                            📌
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPmMutedUsers((prev) =>
                                prev.some((x) => x.toLowerCase() === lowName)
                                  ? prev.filter((x) => x.toLowerCase() !== lowName)
                                  : [...prev, username]
                              );
                            }}
                            className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${
                              isMuted
                                ? isLightTheme ? 'bg-rose-100 text-rose-700 font-black' : 'bg-rose-500/25 text-rose-300 font-black'
                                : isLightTheme ? 'text-slate-400 hover:text-slate-700' : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title={isMuted ? 'إلغاء الكتم' : 'كتم إشعارات المحادثة'}
                          >
                            {isMuted ? '🔕' : '🔔'}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPmArchivedUsers((prev) =>
                                prev.some((x) => x.toLowerCase() === lowName)
                                  ? prev.filter((x) => x.toLowerCase() !== lowName)
                                  : [...prev, username]
                              );
                            }}
                            className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${
                              isArchived
                                ? isLightTheme ? 'bg-indigo-100 text-indigo-700 font-black' : 'bg-indigo-500/25 text-indigo-300 font-black'
                                : isLightTheme ? 'text-slate-400 hover:text-slate-700' : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title={isArchived ? 'إلغاء الأرشفة' : 'أرشفة المحادثة'}
                          >
                            📥
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPmChatPinModal({
                                mode: hasChatPin ? 'manage' : 'set',
                                partner: userObj
                              });
                            }}
                            className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${
                              hasChatPin
                                ? isLightTheme ? 'bg-indigo-100 text-indigo-700 font-black' : 'bg-indigo-500/25 text-indigo-300 font-black'
                                : isLightTheme ? 'text-slate-400 hover:text-slate-700' : 'text-slate-400 hover:text-slate-200'
                            }`}
                            title={hasChatPin ? 'إدارة قفل المحادثة' : 'قفل المحادثة برمز سري'}
                          >
                            {isChatLocked ? '🔒' : hasChatPin ? '🔓' : '🔐'}
                          </button>
                        </div>
                        {unread > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-black shadow-xs">
                            {unread} غير مقروءة
                          </span>
                        ) : (
                          <span className={`text-[10px] font-bold ${isLightTheme ? 'text-indigo-600' : 'text-amber-400'}`}>عرض المحادثة ←</span>
                        )}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </>
      ) : (
        <PmActiveThreadContent {...props} isSplit={false} />
      )}
    </div>
  );
};
