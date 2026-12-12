import React from 'react';
import {
  Activity,
  BarChart3,
  BatteryCharging,
  Camera,
  Crown,
  Gamepad2,
  Hand,
  Image as ImageIcon,
  Layers,
  Lock,
  Megaphone,
  Mic,
  Palette,
  Search,
  Settings,
  Shield,
  Sliders,
  Smile,
  Sparkles,
  Star,
  Trash2,
  Tv,
  Volume2,
  X,
  Zap
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { User, Message } from '../types/chat';
import type { EmblemsConfig } from '../utils/emblemsSystem';
import type { UploadImagePurpose } from '../utils/mediaCompressor';
import type { RoomChatComposerHandle } from './RoomChatComposer';
import type { GamesHubTab } from './GamesAndEconomyHub';
import { VINTAGE_STICKERS } from '../constants/themeStyles';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';

interface ChatComposerPopoversProps {
  currentUser: User;
  isLightTheme: boolean;
  socket: Socket | null;
  messages: Message[];
  starredMessagesCount: number;
  emblemsConfig: EmblemsConfig;
  raiseHandQueueCount: number;
  batterySaver: boolean;
  isNightMode: boolean;
  isHighContrastMode: boolean;
  filterOnlyMentions: boolean;
  setFilterOnlyMentions: React.Dispatch<React.SetStateAction<boolean>>;
  showCompactToolsMenu: boolean;
  setShowCompactToolsMenu: React.Dispatch<React.SetStateAction<boolean>>;
  showEmojiPicker: boolean;
  setShowEmojiPicker: React.Dispatch<React.SetStateAction<boolean>>;
  emojiPickerTab: 'custom' | 'stickers' | 'vintage';
  setEmojiPickerTab: React.Dispatch<React.SetStateAction<'custom' | 'stickers' | 'vintage'>>;
  showMediaPicker: boolean;
  setShowMediaPicker: React.Dispatch<React.SetStateAction<boolean>>;
  showPlusMenu: boolean;
  setShowPlusMenu: React.Dispatch<React.SetStateAction<boolean>>;
  showChatPowerTools: boolean;
  setShowChatPowerTools: React.Dispatch<React.SetStateAction<boolean>>;
  toggleNightMode: () => void;
  toggleHighContrastMode: () => void;
  setGamesHubInitialTab: React.Dispatch<React.SetStateAction<GamesHubTab>>;
  setShowGamesEconomyHub: React.Dispatch<React.SetStateAction<boolean>>;
  setShowAudioStudio: React.Dispatch<React.SetStateAction<boolean>>;
  setShowIdentityStudio: React.Dispatch<React.SetStateAction<boolean>>;
  setShowThemesModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowDiagnosticsModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowSoundModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowMobileBottomSheet: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRoomSearchModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRoomPollsModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRaiseHandModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowWatchTogetherModal: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenWatchTogether?: () => void;
  setShowBroadcastModal: React.Dispatch<React.SetStateAction<boolean>>;
  handleToggleBatterySaver: () => void;
  canBroadcastGlobalTheme: boolean;
  canOpenWatchTogether: boolean;
  userCanManageRoomSettings: boolean;
  userCanEditRoomBanner: boolean;
  userCanClearRoomChat: boolean;
  userCanLockRoom: boolean;
  userCanLockVoice: boolean;
  userCanAccessControlPanel: boolean;
  roomSettings: {
    isChatLocked: boolean;
    slowModeSeconds: number;
    isVoiceLocked: boolean;
    showDeletedNotice?: boolean;
  };
  setIsRoomSettingsModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  hasUserPermission: (user: User | null | undefined, permKey: string) => boolean;
  openAppConfirm: (title: string, message: string, onConfirm: () => void) => void;
  handleAdminAction: (action: string, targetUsername: string, value?: unknown, reason?: string) => void;
  buildStandaloneAdminUrl: (
    tab?: 'moderation' | 'roomControls' | 'security' | 'bans' | 'broadcast' | 'stats' | 'memos' | 'words' | 'shortcuts' | 'logs' | 'matrix' | 'welcome' | 'emblems' | 'colors' | 'bots' | 'quality',
    themeId?: string
  ) => string;
  roomComposerRef: React.MutableRefObject<RoomChatComposerHandle | null>;
  handleSendMessage: (
    e?: React.FormEvent,
    customMedia?: string,
    customType?: 'image' | 'video' | 'sticker' | 'audio'
  ) => void;
  handleSendSticker: (sticker: string) => void;
  handleFileUpload: (
    e: React.ChangeEvent<HTMLInputElement>,
    cb: (url: string) => void,
    options?: { purpose?: UploadImagePurpose }
  ) => void;
  handleSendAlbumFiles: (e: React.ChangeEvent<HTMLInputElement>) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const ChatComposerPopovers: React.FC<ChatComposerPopoversProps> = ({
  currentUser,
  isLightTheme,
  socket,
  messages,
  starredMessagesCount,
  emblemsConfig,
  raiseHandQueueCount,
  batterySaver,
  isNightMode,
  isHighContrastMode,
  filterOnlyMentions,
  setFilterOnlyMentions,
  showCompactToolsMenu,
  setShowCompactToolsMenu,
  showEmojiPicker,
  setShowEmojiPicker,
  emojiPickerTab,
  setEmojiPickerTab,
  showMediaPicker,
  setShowMediaPicker,
  showPlusMenu,
  setShowPlusMenu,
  showChatPowerTools,
  setShowChatPowerTools,
  toggleNightMode,
  toggleHighContrastMode,
  setGamesHubInitialTab,
  setShowGamesEconomyHub,
  setShowAudioStudio,
  setShowIdentityStudio,
  setShowThemesModal,
  setShowDiagnosticsModal,
  setShowSoundModal,
  setShowMobileBottomSheet,
  setShowRoomSearchModal,
  setShowRoomPollsModal,
  setShowRaiseHandModal,
  setShowWatchTogetherModal,
  onOpenWatchTogether,
  setShowBroadcastModal,
  handleToggleBatterySaver,
  canBroadcastGlobalTheme,
  canOpenWatchTogether,
  userCanManageRoomSettings,
  userCanEditRoomBanner,
  userCanClearRoomChat,
  userCanLockRoom,
  userCanLockVoice,
  userCanAccessControlPanel,
  roomSettings,
  setIsRoomSettingsModalOpen,
  hasUserPermission,
  openAppConfirm,
  handleAdminAction,
  buildStandaloneAdminUrl,
  roomComposerRef,
  handleSendMessage,
  handleSendSticker,
  handleFileUpload,
  handleSendAlbumFiles,
  showToast
}) => {
  return (
    <>
      {/* Compact Tools Dropdown Menu */}
      {showCompactToolsMenu && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px]"
            onClick={() => setShowCompactToolsMenu(false)}
          />
          <div
            className={`absolute bottom-12 left-2 w-[275px] sm:w-72 max-h-[calc(var(--app-height,100dvh)-200px)] min-h-[160px] overflow-y-auto modal-scroll-container overscroll-contain border-2 rounded-2xl shadow-2xl p-2.5 pb-4 space-y-2 text-right text-xs z-50 animate-in fade-in zoom-in-95 duration-150 compact-tools-scroll ${
              isLightTheme
                ? 'bg-white border-slate-300 text-slate-900'
                : 'bg-[#1a140f] border-amber-500/80 text-slate-100'
            }`}
            style={{
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y'
            }}
          >
            <div className={`px-1.5 py-1 border-b text-[11px] font-black flex items-center justify-between sticky top-0 backdrop-blur-xs z-10 -mx-1 -mt-1 rounded-t-xl mb-1 ${
              isLightTheme
                ? 'bg-slate-50/95 border-slate-200 text-amber-800'
                : 'bg-[#1a140f]/95 border-[#3e2c1c] text-amber-400'
            }`}>
              <span className="flex items-center gap-1.5">
                <Zap className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>أدوات وميزات حسان برو ⚡</span>
              </span>
              <button onClick={() => setShowCompactToolsMenu(false)} className={`${isLightTheme ? 'text-slate-500 hover:text-black' : 'text-slate-400 hover:text-white'} p-0.5 cursor-pointer`}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* القسم 1: فلترة الدردشة والإشارات */}
            <div className="space-y-1">
              <div className={`text-[10px] font-bold px-1 ${isLightTheme ? 'text-amber-800' : 'text-amber-300/70'}`}>💬 تصفية وعرض الرسائل:</div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setFilterOnlyMentions(false);
                    setShowCompactToolsMenu(false);
                  }}
                  className={`p-1.5 rounded-lg text-center font-bold text-[11px] transition-colors cursor-pointer ${
                    !filterOnlyMentions
                      ? 'bg-amber-500 text-slate-950 font-black'
                      : isLightTheme
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                      : 'bg-white/5 hover:bg-white/10 text-slate-300'
                  }`}
                >
                  الكل 💬
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFilterOnlyMentions(true);
                    setShowCompactToolsMenu(false);
                  }}
                  className={`p-1.5 rounded-lg text-center font-bold text-[11px] transition-colors flex items-center justify-center gap-1 cursor-pointer ${
                    filterOnlyMentions
                      ? 'bg-rose-600 text-white font-black'
                      : isLightTheme
                      ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300'
                      : 'bg-rose-950/40 hover:bg-rose-900/40 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  <span>@ إشاراتي</span>
                  {currentUser && (
                    <span className="w-3.5 h-3.5 rounded-full bg-rose-200 text-rose-900 text-[8px] font-black flex items-center justify-center">
                      {messages.filter((m) => m.text && m.text.toLowerCase().includes(`@${currentUser.username.toLowerCase()}`)).length}
                    </span>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setGamesHubInitialTab('tools');
                  setShowGamesEconomyHub(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg border font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isLightTheme
                    ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                    : 'bg-amber-950/50 hover:bg-amber-900/50 border-amber-500/30 text-amber-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Star className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600 fill-amber-500' : 'text-amber-400 fill-amber-400'}`} />
                  <span>الرسائل المفضلة</span>
                </span>
                <span className={`text-[10px] font-mono font-black ${isLightTheme ? 'text-amber-800' : 'text-amber-300'}`}>({starredMessagesCount})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleNightMode();
                  setShowCompactToolsMenu(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg border font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isNightMode
                    ? 'bg-indigo-950/70 hover:bg-indigo-900/70 border-indigo-500/50 text-indigo-200'
                    : isLightTheme
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'
                    : 'bg-slate-800/60 hover:bg-slate-700/60 border-slate-700 text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-sm">{isNightMode ? '🌙' : '☀️'}</span>
                  <span>الوضع الليلي (Night Mode)</span>
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${isNightMode ? 'bg-indigo-500 text-white' : isLightTheme ? 'bg-slate-200 text-slate-800' : 'bg-slate-700 text-slate-300'}`}>
                  {isNightMode ? 'مفعّل 🌙' : 'موقف ☀️'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleHighContrastMode();
                  setShowCompactToolsMenu(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg border font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isHighContrastMode
                    ? isLightTheme
                      ? 'bg-amber-100 hover:bg-amber-200 border-amber-400 text-amber-950'
                      : 'bg-amber-950/70 hover:bg-amber-900/70 border-amber-500/50 text-amber-200'
                    : isLightTheme
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'
                    : 'bg-slate-800/60 hover:bg-slate-700/60 border-slate-700 text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-sm">⚡</span>
                  <span>وضع التباين العالي (Luminance)</span>
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${isHighContrastMode ? 'bg-amber-500 text-slate-950' : isLightTheme ? 'bg-slate-200 text-slate-800' : 'bg-slate-700 text-slate-300'}`}>
                  {isHighContrastMode ? 'مفعّل ⚡' : 'تلقائي 👁️'}
                </span>
              </button>
            </div>

            {/* القسم 2: الألعاب والاقتصاد والأدوات */}
            <div className={`space-y-1 pt-1 border-t ${isLightTheme ? 'border-slate-200' : 'border-[#3e2c1c]'}`}>
              <div className={`text-[10px] font-bold px-1 ${isLightTheme ? 'text-amber-800' : 'text-amber-300/70'}`}>🦅 الأجنحة الإبداعية والميزات:</div>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setGamesHubInitialTab('quiz');
                  setShowGamesEconomyHub(true);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 via-amber-600 to-amber-700 hover:from-amber-400 hover:to-amber-600 text-slate-950 font-black flex items-center justify-between transition-all shadow-md cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5 text-slate-950" />
                  <span>مركز الألعاب والاقتصاد والهدايا 🪙</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setGamesHubInitialTab('tools');
                  setShowGamesEconomyHub(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Sparkles className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>أدوات النص والزخرفة والسجل ✍️</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowAudioStudio(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Mic className={`w-3.5 h-3.5 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
                <span>استوديو هندسة الصوت والمايك</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowIdentityStudio(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Crown className={`w-3.5 h-3.5 ${isLightTheme ? 'text-purple-600' : 'text-purple-400'}`} />
                <span>استوديو الهوية، الإطارات والأوسمة</span>
              </button>

              {canBroadcastGlobalTheme && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompactToolsMenu(false);
                    setShowThemesModal(true);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isLightTheme ? 'hover:bg-amber-50 text-amber-900' : 'hover:bg-white/10 text-amber-200'
                  }`}
                >
                  <Palette className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                  <span>تعميم الاستايل والثيم للشات (خاص بالإدارة) 🎨</span>
                </button>
              )}
            </div>

            {/* القسم 3: أدوات النظام والغرفة والإدارة */}
            <div className={`space-y-1 pt-1 border-t ${isLightTheme ? 'border-slate-200' : 'border-[#3e2c1c]'}`}>
              <div className={`text-[10px] font-bold px-1 ${isLightTheme ? 'text-amber-800' : 'text-amber-300/70'}`}>⚡ أدوات النظام والغرفة:</div>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowDiagnosticsModal(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Activity className={`w-3.5 h-3.5 ${isLightTheme ? 'text-emerald-600' : 'text-emerald-400'}`} />
                  <span>فحص جودة الاتصال</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowSoundModal(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Volume2 className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>مركز نغمات التنبيهات</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowMobileBottomSheet(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Layers className={`w-3.5 h-3.5 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
                <span>الأدوات السريعة الشاملة (Bottom Sheet)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowRoomSearchModal(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Search className={`w-3.5 h-3.5 ${isLightTheme ? 'text-sky-600' : 'text-sky-400'}`} />
                <span>البحث المتقدم في الغرفة</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowRoomPollsModal(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <BarChart3 className={`w-3.5 h-3.5 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
                <span>استطلاعات الغرفة المباشرة</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  setShowRaiseHandModal(true);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Hand className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                  <span>طابور المايك ورفع اليد</span>
                </span>
                {raiseHandQueueCount > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 font-black">
                    {raiseHandQueueCount}
                  </span>
                )}
              </button>

              {canOpenWatchTogether && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompactToolsMenu(false);
                    if (onOpenWatchTogether) {
                      onOpenWatchTogether();
                    } else {
                      setShowWatchTogetherModal(true);
                    }
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                  }`}
                >
                  <Tv className={`w-3.5 h-3.5 ${isLightTheme ? 'text-rose-600' : 'text-rose-400'}`} />
                  <span>المشاهدة الجماعية (Watch Together)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowCompactToolsMenu(false);
                  if (!socket?.connected) {
                    showToast('الاتصال بالخادم غير متاح حالياً لطلب الملخص.', 'error');
                    return;
                  }
                  socket.emit('chatMessage', { text: '/ملخص' });
                  showToast('تم طلب ملخص الغرفة الذكي ✨', 'info');
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <Sparkles className={`w-3.5 h-3.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>تلخيص الغرفة الذكي ✨</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleToggleBatterySaver();
                  setShowCompactToolsMenu(false);
                }}
                className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <BatteryCharging className={`w-3.5 h-3.5 ${isLightTheme ? 'text-emerald-600' : 'text-emerald-400'}`} />
                  <span>توفير البطارية</span>
                </span>
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${batterySaver ? 'bg-emerald-500 text-slate-950' : isLightTheme ? 'bg-slate-200 text-slate-800' : 'bg-slate-700 text-slate-300'}`}>
                  {batterySaver ? 'مفعل' : 'متوقف'}
                </span>
              </button>

              {(userCanManageRoomSettings || userCanEditRoomBanner) && currentUser.room && currentUser.room !== 'خارج الغرف' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompactToolsMenu(false);
                    setIsRoomSettingsModalOpen(true);
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isLightTheme ? 'hover:bg-slate-100 text-slate-900' : 'hover:bg-white/10 text-slate-200'
                  }`}
                >
                  <Settings className={`w-3.5 h-3.5 ${isLightTheme ? 'text-emerald-600' : 'text-emerald-400'}`} />
                  <span>إعدادات الغرفة الحالية</span>
                </button>
              )}

              {(() => {
                const viewerRoleLower = (currentUser.role || '').trim().toLowerCase();
                const canClearChat = viewerRoleLower === 'hassan' || userCanClearRoomChat;
                const canLockChat = viewerRoleLower === 'hassan' || userCanLockRoom;
                const canLockMic = viewerRoleLower === 'hassan' || userCanLockVoice;
                const canOpenPanel = viewerRoleLower === 'hassan' || userCanAccessControlPanel;
                if (!canClearChat && !canLockChat && !canLockMic && !canOpenPanel) return null;
                return (
                  <div className={`p-2 rounded-xl border space-y-1.5 shadow-md ${
                    isLightTheme
                      ? 'bg-rose-50 border-rose-200 text-slate-900'
                      : 'bg-gradient-to-r from-red-950/60 via-slate-900 to-amber-950/60 border-red-500/40 text-amber-200'
                  }`}>
                    <div className="flex items-center justify-between">
                      <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-mono font-black">STAFF</span>
                      <span className={`text-[10px] font-bold ${isLightTheme ? 'text-rose-900' : 'text-amber-300'}`}>إجراءات سريعة للإدارة:</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[10px]">
                      {canClearChat && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCompactToolsMenu(false);
                            openAppConfirm(
                              'مسح شات الغرفة',
                              'مسح شات الغرفة كاملاً لجميع المتواجدين؟',
                              () => {
                                handleAdminAction('globalClearChat', '');
                              }
                            );
                          }}
                          className={`px-2 py-1.5 rounded border flex items-center justify-center gap-1 cursor-pointer font-bold ${
                            isLightTheme
                              ? 'bg-white hover:bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-red-950/80 hover:bg-red-900 text-red-200 border-red-700/50'
                          }`}
                          title="مسح شات الغرفة"
                        >
                          <Trash2 className={`w-3 h-3 ${isLightTheme ? 'text-rose-600' : 'text-red-400'}`} />
                          <span>مسح شات</span>
                        </button>
                      )}
                      {canLockChat && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCompactToolsMenu(false);
                            handleAdminAction('lockRoomChat', '', !roomSettings.isChatLocked);
                          }}
                          className={`px-2 py-1.5 rounded border flex items-center justify-center gap-1 cursor-pointer font-bold ${
                            roomSettings.isChatLocked
                              ? 'bg-rose-600 text-white border-rose-500'
                              : isLightTheme
                              ? 'bg-white hover:bg-slate-100 text-slate-900 border-slate-300'
                              : 'bg-slate-800 text-slate-200 border-slate-700'
                          }`}
                          title={roomSettings.isChatLocked ? 'فتح الشات' : 'قفل الشات'}
                        >
                          <Lock className="w-3 h-3" />
                          <span>{roomSettings.isChatLocked ? 'فتح' : 'قفل'}</span>
                        </button>
                      )}
                      {canLockMic && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCompactToolsMenu(false);
                            handleAdminAction('lockRoomVoice', '', !roomSettings.isVoiceLocked);
                          }}
                          className={`px-2 py-1.5 rounded border flex items-center justify-center gap-1 cursor-pointer font-bold ${
                            roomSettings.isVoiceLocked
                              ? 'bg-amber-600 text-white border-amber-500'
                              : isLightTheme
                              ? 'bg-white hover:bg-slate-100 text-slate-900 border-slate-300'
                              : 'bg-slate-800 text-slate-200 border-slate-700'
                          }`}
                          title="قفل أو فك المايكات"
                        >
                          <Mic className="w-3 h-3" />
                          <span>{roomSettings.isVoiceLocked ? 'فك مايك' : 'سد مايك'}</span>
                        </button>
                      )}
                      {canOpenPanel && (
                        <a
                          href={buildStandaloneAdminUrl('moderation')}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setShowCompactToolsMenu(false)}
                          className="px-2 py-1.5 rounded bg-amber-500 hover:bg-amber-600 text-slate-950 font-black flex items-center justify-center gap-1 cursor-pointer shadow-xs"
                          title="فتح لوحة التحكم في نافذة جديدة دون مغادرة الشات"
                        >
                          <Shield className="w-3 h-3" />
                          <span>لوحة التحكم</span>
                        </a>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </>
      )}

      {/* Multi-Tab Emoji & Sticker Picker */}
      {showEmojiPicker && (
        <>
          <div className="fixed inset-0 z-25" onClick={() => setShowEmojiPicker(false)} />
          <div className={`absolute bottom-16 right-3 p-3 border-2 rounded-2xl shadow-2xl z-30 w-80 sm:w-96 text-right backdrop-blur-md animate-in zoom-in-95 ${
            isLightTheme
              ? 'bg-white border-slate-300 text-slate-900'
              : 'bg-slate-900 border-amber-500/70 text-slate-100'
          }`}>
            <div className={`flex items-center justify-between pb-2 border-b mb-2 ${isLightTheme ? 'border-slate-200' : 'border-slate-700/80'}`}>
              <div className={`flex items-center gap-1.5 font-bold text-xs ${isLightTheme ? 'text-amber-800' : 'text-amber-300'}`}>
                <Smile className={`w-4 h-4 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>الرموز التعبيرية والفيسات والملصقات</span>
              </div>
              <button
                type="button"
                onClick={() => setShowEmojiPicker(false)}
                className={`w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer ${
                  isLightTheme ? 'bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-black' : 'bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className={`grid grid-cols-3 gap-1 p-1 rounded-xl mb-3 border text-[11px] font-bold ${
              isLightTheme ? 'bg-slate-100 border-slate-200' : 'bg-slate-950/80 border-slate-800'
            }`}>
              <button
                type="button"
                onClick={() => setEmojiPickerTab('custom')}
                className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  emojiPickerTab === 'custom'
                    ? 'bg-purple-600 text-white shadow-md'
                    : isLightTheme
                    ? 'text-slate-600 hover:text-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>🎨</span>
                <span>فيسات (ف1)</span>
              </button>
              <button
                type="button"
                onClick={() => setEmojiPickerTab('stickers')}
                className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  emojiPickerTab === 'stickers'
                    ? 'bg-amber-600 text-white shadow-md'
                    : isLightTheme
                    ? 'text-slate-600 hover:text-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>🖼️</span>
                <span>ستيكرات</span>
              </button>
              <button
                type="button"
                onClick={() => setEmojiPickerTab('vintage')}
                className={`py-1.5 px-2 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  emojiPickerTab === 'vintage'
                    ? 'bg-emerald-600 text-white shadow-md'
                    : isLightTheme
                    ? 'text-slate-600 hover:text-black'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>😊</span>
                <span>شعبية</span>
              </button>
            </div>

            {emojiPickerTab === 'custom' && (
              <div className="space-y-2">
                <div className={`flex items-center justify-between text-[10px] px-1 ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                  <span>انقر على الفيس لإدراج كوده بالرسالة تلقائياً:</span>
                  <span className={`font-mono font-bold ${isLightTheme ? 'text-purple-700' : 'text-purple-300'}`}>
                    {emblemsConfig.items.filter((i) => i.type === 'emoji').length} فيس متاح
                  </span>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-60 overflow-y-auto p-1">
                  {emblemsConfig.items
                    .filter((i) => i.type === 'emoji' && Boolean(i.imageUrl?.trim()))
                    .sort((a, b) => (a.codeNumber || 0) - (b.codeNumber || 0))
                    .map((emoji) => (
                      <button
                        key={emoji.id}
                        type="button"
                        onClick={() => {
                          if (emoji.shortcut) {
                            roomComposerRef.current?.appendToken(emoji.shortcut);
                            roomComposerRef.current?.focus();
                            showToast(`تم إدراج كود الفيس [${emoji.shortcut}] ⚡`, 'info');
                          }
                        }}
                        className={`p-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all group cursor-pointer hover:scale-105 ${
                          isLightTheme
                            ? 'bg-slate-50 border-slate-200 hover:border-purple-400 hover:bg-purple-50'
                            : 'bg-slate-950/70 border-slate-800 hover:border-purple-400 hover:bg-purple-950/30'
                        }`}
                        title={`${emoji.title} (${emoji.shortcut})`}
                      >
                        <img
                          src={optimizeCloudinaryImageUrl(emoji.imageUrl.trim(), { maxWidth: 44, quality: 'low' }) || emoji.imageUrl.trim()}
                          alt={emoji.shortcut || emoji.title}
                          className="w-8 h-8 object-contain drop-shadow-sm group-hover:scale-110 transition-transform"
                          loading="lazy"
                        />
                        <span className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] font-black border ${
                          isLightTheme
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        }`}>
                          {emoji.shortcut}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {emojiPickerTab === 'stickers' && (
              <div className="space-y-2">
                <div className={`flex items-center justify-between text-[10px] px-1 ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                  <span>انقر لإرسال الستيكر كصورة تعبيرية فوراً:</span>
                  <span className={`font-mono font-bold ${isLightTheme ? 'text-amber-700' : 'text-amber-300'}`}>
                    {emblemsConfig.items.filter((i) => i.type === 'sticker' && Boolean(i.imageUrl?.trim())).length} ستيكر
                  </span>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-60 overflow-y-auto p-1">
                  {emblemsConfig.items
                    .filter((i) => i.type === 'sticker' && Boolean(i.imageUrl?.trim()))
                    .map((stk) => (
                      <button
                        key={stk.id}
                        type="button"
                        onClick={() => {
                          handleSendMessage(undefined, stk.imageUrl, 'image');
                          setShowEmojiPicker(false);
                        }}
                        className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all group cursor-pointer hover:scale-105 ${
                          isLightTheme
                            ? 'bg-slate-50 border-slate-200 hover:border-amber-400 hover:bg-amber-50'
                            : 'bg-slate-950/70 border-slate-800 hover:border-amber-400 hover:bg-amber-950/30'
                        }`}
                        title={stk.title}
                      >
                        <img
                          src={optimizeCloudinaryImageUrl(stk.imageUrl.trim(), { maxWidth: 72, quality: 'low' }) || stk.imageUrl.trim()}
                          alt={stk.title}
                          className="w-12 h-12 object-contain drop-shadow-md group-hover:scale-110 transition-transform"
                          loading="lazy"
                        />
                        <span className={`text-[10px] font-bold truncate max-w-full ${isLightTheme ? 'text-slate-800' : 'text-slate-300'}`}>
                          {stk.title}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {emojiPickerTab === 'vintage' && (
              <div className="space-y-2">
                <div className={`text-[10px] px-1 ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                  الابتسامات الشعبية الكلاسيكية:
                </div>
                <div className="grid grid-cols-6 gap-2 text-2xl max-h-60 overflow-y-auto p-1">
                  {VINTAGE_STICKERS.map((stk) => (
                    <button
                      key={stk}
                      type="button"
                      onClick={() => handleSendSticker(stk)}
                      className={`p-1 rounded-lg text-center cursor-pointer hover:scale-125 transition-transform ${
                        isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
                      }`}
                    >
                      {stk}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Media / Photo Upload Picker */}
      {showMediaPicker && (
        <>
          <div className="fixed inset-0 z-25" onClick={() => setShowMediaPicker(false)} />
          <div className={`absolute bottom-16 right-16 p-3 border rounded-xl shadow-2xl z-30 w-72 text-right backdrop-blur-md ${
            isLightTheme
              ? 'bg-white border-slate-300 text-slate-900'
              : 'bg-slate-900 border-amber-500/60 text-slate-100'
          }`}>
            <div className={`text-xs font-bold pb-2 border-b mb-2 flex items-center justify-between ${
              isLightTheme ? 'text-slate-800 border-slate-200' : 'text-amber-200 border-slate-700/80'
            }`}>
              <span>إرسال فيديو أو صورة متحركة أو صورة 🎥📸</span>
              <button
                type="button"
                onClick={() => setShowMediaPicker(false)}
                className={`cursor-pointer ${isLightTheme ? 'text-slate-400 hover:text-slate-700' : 'text-slate-400 hover:text-white'}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className={`mb-2 py-1.5 px-3 border rounded flex items-center justify-center gap-1.5 cursor-pointer font-bold text-xs transition-colors ${
              isLightTheme
                ? 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200'
                : 'bg-indigo-950/60 hover:bg-indigo-900/70 text-indigo-200 border-indigo-500/40'
            }`}>
              <Camera className="w-3.5 h-3.5" />
              <span>رفع فيديو أو صورة من جهازك 📁</span>
              <input
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  const isVid = (file?.type || '').startsWith('video');
                  handleFileUpload(e, (dataUrl) => {
                    handleSendMessage(undefined, dataUrl, isVid ? 'video' : 'image');
                    setShowMediaPicker(false);
                  }, { purpose: 'chat' });
                }}
              />
            </label>

            <label className={`mb-2 py-1.5 px-3 border rounded flex items-center justify-center gap-1.5 cursor-pointer font-bold text-xs transition-colors ${
              isLightTheme
                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                : 'bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 border-emerald-500/40'
            }`}>
              <ImageIcon className="w-3.5 h-3.5" />
              <span>رفع ألبوم صور/فيديو (حتى 4 ملفات) 🖼️</span>
              <input
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={handleSendAlbumFiles}
              />
            </label>

            <div className={`p-2 mb-2 border rounded-lg text-center text-xs ${
              isLightTheme
                ? 'bg-slate-50 border-slate-200 text-slate-600'
                : 'bg-slate-950/70 border-slate-800 text-slate-300'
            }`}>
              <div className={`font-bold mb-0.5 ${isLightTheme ? 'text-slate-800' : 'text-slate-100'}`}>رفع وسائط حية ومباشرة 📁</div>
              <div className={`text-[11px] ${isLightTheme ? 'text-slate-500' : 'text-slate-400'}`}>اختر صورة أو فيديو من جهازك بالزر أعلاه أو أدخل رابطه المباشر بالأسفل</div>
            </div>

            <input
              type="text"
              placeholder="أو الصق رابط فيديو أو صورة متحركة أو صورة..."
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.currentTarget.value) {
                  const val = e.currentTarget.value.trim();
                  const isVid = val.endsWith('.mp4') || val.endsWith('.webm') || val.includes('youtube') || val.includes('video');
                  handleSendMessage(undefined, val, isVid ? 'video' : 'image');
                  e.currentTarget.value = '';
                  setShowMediaPicker(false);
                }
              }}
              className={`w-full text-xs p-1.5 border rounded outline-none ${
                isLightTheme
                  ? 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-amber-500'
                  : 'bg-slate-950 border-slate-700 text-slate-100 placeholder-slate-400 focus:border-amber-500'
              }`}
            />
          </div>
        </>
      )}

      {/* Plus Menu */}
      {showPlusMenu && (
        <>
          <div className="fixed inset-0 z-25" onClick={() => setShowPlusMenu(false)} />
          <div className={`absolute bottom-16 left-12 p-3 border rounded-xl shadow-2xl z-30 space-y-2 text-xs font-bold w-52 animate-in fade-in zoom-in-95 duration-150 backdrop-blur-md ${
            isLightTheme
              ? 'bg-white border-slate-300 text-slate-800'
              : 'bg-slate-900 border-amber-500/60 text-slate-100'
          }`}>
            <button
              type="button"
              onClick={() => {
                setShowChatPowerTools(!showChatPowerTools);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 border rounded flex items-center justify-between font-black cursor-pointer ${
                isLightTheme
                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                  : 'bg-amber-950/60 hover:bg-amber-900/70 text-amber-200 border-amber-500/50'
              }`}
            >
              <span className="flex items-center gap-2">
                <Sliders className={`w-4 h-4 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                <span>شريط التنسيق والشعر ⚡</span>
              </span>
              <span className="text-[9px] bg-amber-500 text-white px-1.5 py-0.2 rounded">
                {showChatPowerTools ? 'إخفاء' : 'إظهار'}
              </span>
            </button>

            <button
              onClick={() => {
                setShowMediaPicker(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-indigo-700' : 'hover:bg-slate-800 text-indigo-300'
              }`}
            >
              <ImageIcon className="w-4 h-4" />
              <span>إرسال صورة / وسائط</span>
            </button>
            <button
              onClick={() => {
                roomComposerRef.current?.setText((prev) => prev + ' [وردة لك 🌹] ');
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
              }`}
            >
              <span>🌹 إرسال باقة ورد</span>
            </button>
            <button
              onClick={() => {
                roomComposerRef.current?.setText((prev) => prev + ' [ألف لايك وهدية 🎁] ');
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-slate-800'
              }`}
            >
              <span>🎁 إرسال هدية</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSoundModal(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-amber-800' : 'hover:bg-slate-800 text-amber-300'
              }`}
            >
              <Volume2 className={`w-4 h-4 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
              <span>نغمات التنبيهات المخصصة 🎵</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowRoomSearchModal(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-sky-700' : 'hover:bg-slate-800 text-sky-300'
              }`}
            >
              <Search className={`w-4 h-4 ${isLightTheme ? 'text-sky-600' : 'text-sky-400'}`} />
              <span>البحث في الغرفة</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowRoomPollsModal(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-indigo-700' : 'hover:bg-slate-800 text-indigo-300'
              }`}
            >
              <BarChart3 className={`w-4 h-4 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
              <span>استطلاعات الغرفة</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowGamesEconomyHub(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-amber-700' : 'hover:bg-slate-800 text-amber-300'
              }`}
            >
              <Gamepad2 className={`w-4 h-4 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
              <span>ميدان الألعاب والاقتصاد 🪙</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowMobileBottomSheet(true);
                setShowPlusMenu(false);
              }}
              className={`w-full text-right p-1.5 rounded flex items-center gap-2 cursor-pointer ${
                isLightTheme ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-slate-800 text-slate-200'
              }`}
            >
              <Layers className={`w-4 h-4 ${isLightTheme ? 'text-slate-600' : 'text-slate-300'}`} />
              <span>الأدوات السريعة</span>
            </button>

            {((currentUser.role || '').trim().toLowerCase() === 'hassan' || hasUserPermission(currentUser, 'canBroadcast')) && (
              <button
                type="button"
                onClick={() => {
                  setShowBroadcastModal(true);
                  setShowPlusMenu(false);
                }}
                className={`w-full text-right p-1.5 rounded flex items-center gap-2 font-bold cursor-pointer ${
                  isLightTheme ? 'hover:bg-slate-100 text-rose-700' : 'hover:bg-slate-800 text-rose-300'
                }`}
              >
                <Megaphone className={`w-4 h-4 ${isLightTheme ? 'text-rose-600' : 'text-rose-400'}`} />
                <span>إرسال إشعار عام للغرفة 📢</span>
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
};
