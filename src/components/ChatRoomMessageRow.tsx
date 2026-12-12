import React from 'react';
import {
  AlertTriangle,
  Copy,
  Edit3,
  MessageSquare,
  Pin,
  Play,
  Reply,
  Star,
  Trash2,
  User as UserIcon,
  Video,
  Volume2,
  X,
  Languages,
  MessageCircle
} from 'lucide-react';
import type { Message } from '../types/chat';
import { APP_SESSION_KEYS, readMigratedStorage } from '../utils/storageKeys';
import {
  AVAILABLE_REACTIONS,
  getAutoContrastMessageTextColor,
  getThemeLuminance,
  resolveNameGradientCss,
  type ThemeFullStyle
} from '../constants/themeStyles';
import { VoicePlayer } from './VoiceNoteModule';
import {
  getCloudinaryBlurredPreviewUrl,
  getCloudinaryFullImageUrl,
  getCloudinaryVideoThumbnailUrl,
  isVideoMediaUrl,
  normalizePlayableVideoUrl,
  optimizeCloudinaryImageUrl
} from '../utils/mediaUrl';
import { renderFormattedMessageText } from '../utils/messageFormatting';
import { ResilientMediaImage } from './ResilientMediaImage';
import { getApiBaseUrl } from '../utils/apiBase';

export interface ChatRoomMessageRowProps {
  msg: Message;
  timeLabel: string;
  currentUsername?: string;
  currentUserRole?: string;
  userCanDeleteMessage: boolean;
  canPinMessage?: boolean;
  canEditAnyMessage?: boolean;
  isAdminViewer: boolean;
  isMenuOpen: boolean;
  isEditing: boolean;
  editingText: string;
  isStarred: boolean;
  companionGiftUrl?: string;
  senderBannerUrl?: string;
  senderDisplayName: string;
  replyBannerUrl?: string;
  replyDisplayName?: string;
  allowBanners?: boolean;
  memberBannerScale?: number;
  memberAvatarScale?: number;
  activeWallpaper: string;
  bubbleStyle: string;
  isNightMode: boolean;
  isHighContrastMode: boolean;
  chatFontSize: string;
  curTheme: ThemeFullStyle;
  falconIcon: string;
  onOpenUserProfileByName: (username: string) => void;
  onToggleMenu: (msgId: string) => void;
  onCloseMenu: () => void;
  onReact: (msgId: string, emoji: string) => void;
  onReply: (msg: Message) => void;
  onCopy: (text: string) => void;
  onSpeak: (text: string) => void;
  onToggleStar: (msg: Message) => void;
  onOpenPm: (msg: Message) => void;
  onStartEdit: (msg: Message) => void;
  onChangeEditingText: (val: string) => void;
  onSaveEdit: (msgId: string, text: string) => void;
  onCancelEdit: () => void;
  onPin: (msgId: string) => void;
  onDelete: (msgId: string) => void;
  onReport: (msg: Message) => void;
  onOpenMedia: (viewer: { url: string; type: 'image' | 'video'; title: string }) => void;
  onOpenThread?: (msg: Message) => void;
  onClickHashtag?: (tag: string) => void;
  onQuickWelcomeGreet?: (memberName: string) => void;
  onOpenGamesHub?: () => void;
}

export const ChatRoomMessageRow: React.FC<ChatRoomMessageRowProps> = React.memo(
  ({
    msg,
    timeLabel,
    currentUsername,
    currentUserRole,
    userCanDeleteMessage,
    canPinMessage,
    canEditAnyMessage,
    isAdminViewer,
    isMenuOpen,
    isEditing,
    editingText,
    isStarred,
    companionGiftUrl,
    senderBannerUrl,
    senderDisplayName,
    replyBannerUrl,
    replyDisplayName,
    allowBanners = true,
    memberBannerScale = 100,
    memberAvatarScale = 100,
    activeWallpaper,
    bubbleStyle,
    isNightMode,
    isHighContrastMode,
    chatFontSize,
    curTheme,
    falconIcon,
    onOpenUserProfileByName,
    onToggleMenu,
    onCloseMenu,
    onReact,
    onReply,
    onCopy,
    onSpeak,
    onToggleStar,
    onOpenPm,
    onStartEdit,
    onChangeEditingText,
    onSaveEdit,
    onCancelEdit,
    onPin,
    onDelete,
    onReport,
    onOpenMedia,
    onOpenThread,
    onClickHashtag,
    onQuickWelcomeGreet,
    onOpenGamesHub
  }) => {
    const [translatedText, setTranslatedText] = React.useState<string | null>(null);
    const [isTranslating, setIsTranslating] = React.useState(false);
    const [confirmDelete, setConfirmDelete] = React.useState(false);
    const previewFallbackUrls = React.useMemo(
      () =>
        msg.mediaUrl
          ? [optimizeCloudinaryImageUrl(msg.mediaUrl, { maxWidth: 240, quality: 'low' }), msg.mediaUrl]
          : undefined,
      [msg.mediaUrl]
    );
    const safeBannerScale = Math.min(240, Math.max(60, Number(memberBannerScale) || 100));
    const safeAvatarScale = Math.min(240, Math.max(60, Number(memberAvatarScale) || 100));
    const avatarMaxWidth = Math.max(44, Math.round((44 * safeAvatarScale) / 100));
    const avatarQuality = safeAvatarScale > 115 ? 'good' : 'low';
    const bannerMaxWidth = Math.max(150, Math.round((220 * safeBannerScale) / 100));
    const bannerQuality = safeBannerScale > 115 ? 'good' : 'low';

    React.useEffect(() => {
      if (!confirmDelete) return;
      const timer = setTimeout(() => setConfirmDelete(false), 3000);
      return () => clearTimeout(timer);
    }, [confirmDelete]);

    const handleTranslateMessage = async () => {
      if (!msg.text || isTranslating) return;
      if (translatedText) {
        setTranslatedText(null);
        return;
      }
      setIsTranslating(true);
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        };
        try {
          const tok = readMigratedStorage('session', APP_SESSION_KEYS.SESSION_TOKEN);
          if (tok) headers['x-session-token'] = tok;
        } catch {}
        const res = await fetch(`${getApiBaseUrl()}/api/translate`, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify({ text: msg.text, targetLang: 'العربية' })
        });
        const data = await res.json();
        const translated = data?.translatedText || data?.text;
        if (data?.ok && translated) {
          setTranslatedText(translated);
        } else {
          setTranslatedText(data?.error || data?.errorMessage || 'تعذر الترجمة حالياً.');
        }
      } catch {
        setTranslatedText('تعذر الاتصال بخدمة الترجمة.');
      } finally {
        setIsTranslating(false);
      }
    };

    const hasLightWallpaper = activeWallpaper.startsWith('light-');
    const hasDarkWallpaper = Boolean(activeWallpaper && activeWallpaper !== 'default' && !hasLightWallpaper);
    const isLightSurface = !isNightMode && (hasLightWallpaper || (!hasDarkWallpaper && getThemeLuminance(curTheme) > 0.45));
    const isLightThemeBubble = !isNightMode && getThemeLuminance(curTheme) > 0.45;

    if (msg.isDeleted) {
      if (!isAdminViewer) return null;
      const deleterLabel =
        msg.deletedByRole === 'super'
          ? 'مدير النظام'
          : msg.deletedByRole === 'admin'
          ? 'المشرف'
          : msg.deletedBy === msg.username
          ? 'صاحب الرسالة'
          : 'المشرف';
      return (
        <div
          id={`msg-${msg.id}`}
          className={`flex items-center justify-between gap-1.5 py-1 px-2.5 rounded-lg text-[10px] italic select-none transition-all ${
            isLightSurface
              ? 'bg-slate-200/60 text-slate-700 border border-slate-300/70'
              : 'bg-slate-800/45 text-slate-400 border border-slate-700/50'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <Trash2 className="w-3 h-3 text-rose-400/80 flex-shrink-0" />
            <span className="truncate">
              تم حذف هذه الرسالة من قبل {deleterLabel}
              {msg.deletedBy ? ` (${msg.deletedBy})` : ''}
              {msg.username ? ` — كانت لـ @${msg.username}` : ''}
            </span>
          </div>
          <span className="text-[9px] font-mono opacity-70 flex-shrink-0">{timeLabel}</span>
        </div>
      );
    }

    const isPendingDelivery = msg.deliveryState === 'sending' || msg.deliveryState === 'queued';
    const isMe = Boolean(currentUsername && msg.username === currentUsername);
    const isMeCaseInsensitive = Boolean(
      currentUsername && msg.username.toLowerCase() === currentUsername.toLowerCase()
    );
    const viewerRoleLower = (currentUserRole || '').trim().toLowerCase();
    const isTopEditor = Boolean(
      canEditAnyMessage ??
        (viewerRoleLower === 'hassan' || viewerRoleLower === 'admin')
    );
    const canEditMessage = Boolean((isMeCaseInsensitive || isTopEditor) && !msg.voiceNote && !msg.mediaUrl);
    const canDeleteMessage = Boolean(isMeCaseInsensitive || userCanDeleteMessage);
    const canPinRoomMsg = Boolean(
      canPinMessage ??
        (viewerRoleLower === 'hassan' || viewerRoleLower === 'admin' || viewerRoleLower === 'super')
    );
    const isAlertMessage = Boolean(
      msg.badge && (msg.badge.includes('إشعار عام') || msg.badge.includes('إعلان'))
    );
    const isMentioned = Boolean(
      currentUsername &&
        msg.username !== currentUsername &&
        msg.text &&
        (msg.text.includes(`@${currentUsername}`) ||
          msg.text.toLowerCase().includes(`@${currentUsername.toLowerCase()}`))
    );
    const safeNameColor = (() => {
      const raw = msg.nameColor?.trim();
      const lower = raw?.toLowerCase();
      if (!raw || lower === 'transparent' || lower === 'inherit') {
        return isLightSurface ? (curTheme.recommendedNameColor || '#0f172a') : '#f8fafc';
      }
      return raw;
    })();
    const resolvedNameGradient = resolveNameGradientCss(msg.nameGradient);
    const meLightBubbleColors = `${curTheme.subHeaderBg || 'bg-amber-50/90'} ${curTheme.subHeaderText || 'text-slate-900'} border ${curTheme.subHeaderBorder || 'border-amber-200/90'}`;
    const otherLightBubbleColors = `${curTheme.cardBg || 'bg-white'} text-slate-900 border ${curTheme.cardBorder || 'border-slate-200/90'}`;
    const hasLightBubbleBg = isAlertMessage || isMentioned
      ? !isNightMode
      : bubbleStyle === 'transparent'
      ? isLightSurface
      : bubbleStyle === 'neon' || bubbleStyle === 'royal-gold'
      ? false
      : bubbleStyle === 'glass'
      ? !isNightMode
      : isLightThemeBubble;
    const popoverActionBtnClass = isLightSurface
      ? 'px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300/90 flex items-center gap-1.5 font-medium transition-all active:scale-95 cursor-pointer flex-shrink-0'
      : 'px-2 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 hover:text-white text-slate-200 border border-slate-700/80 flex items-center gap-1.5 font-medium transition-all active:scale-95 cursor-pointer flex-shrink-0';

    return (
      <div
        id={`msg-${msg.id}`}
        className={`chat-message-row group relative flex items-start gap-1 sm:gap-1.5 text-right py-0.5 sm:py-1 px-1 sm:px-1.5 rounded-lg transition-all max-w-full min-w-0 ${
          isMenuOpen ? 'z-50' : 'z-0'
        } ${isPendingDelivery ? 'opacity-75' : ''} ${
          isAlertMessage
            ? 'bg-amber-50/90 border-r-4 border-amber-500 shadow-xs my-0.5'
            : isMentioned
            ? 'mention-pink-flash border-r-4 border-rose-500 ring-2 ring-pink-300/80 shadow-md my-0.5'
            : isLightSurface
            ? 'border-b border-slate-200/70 last:border-b-0 hover:bg-black/5'
            : 'border-b border-slate-800/40 last:border-b-0 hover:bg-white/5'
        }`}
      >
        <img
          src={optimizeCloudinaryImageUrl(msg.avatarUrl, { isAvatar: true, maxWidth: avatarMaxWidth, quality: avatarQuality }) || msg.avatarUrl || falconIcon}
          alt={msg.username}
          loading="lazy"
          decoding="async"
          onClick={() => onOpenUserProfileByName(msg.username)}
          className="chat-member-avatar-room rounded-md object-cover border border-slate-300 shadow-2xs flex-shrink-0 mt-0.5 cursor-pointer hover:opacity-80"
        />

        <div className={`flex-1 min-w-0 relative ${isMenuOpen ? 'z-50' : ''}`}>
          <div className="flex items-center justify-between flex-wrap text-[11px] mb-0.5 gap-1 leading-tight">
            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap min-w-0 max-w-full">
              {msg.badge && !['🦅 الإدارة العليا', 'الإدارة', 'سوبر', 'عضو'].includes(msg.badge.trim()) && (
                <span className={`px-1 py-0.2 rounded text-[9px] font-bold ${msg.badgeColor || 'bg-red-600 text-white'}`}>
                  {msg.badge}
                </span>
              )}
              {companionGiftUrl && companionGiftUrl.trim() && (
                <img
                  src={optimizeCloudinaryImageUrl(companionGiftUrl.trim(), { maxWidth: 36, quality: 'low' }) || companionGiftUrl.trim()}
                  alt="هدية"
                  title="هدية تكريمية مرافقة للاسم"
                  loading="lazy"
                  decoding="async"
                  onClick={() => onOpenUserProfileByName(msg.username)}
                  className="w-4 h-4 sm:w-5 sm:h-5 max-w-[1.25rem] max-h-[1.25rem] object-contain inline-block drop-shadow-sm select-none shrink-0 align-middle hover:scale-125 transition-transform cursor-pointer"
                />
              )}
              {senderBannerUrl && allowBanners ? (
                <span
                  onClick={() => onOpenUserProfileByName(msg.username)}
                  title={msg.username}
                  className="inline-flex items-center cursor-pointer select-none min-w-0 max-w-full"
                >
                  <img
                    src={optimizeCloudinaryImageUrl(senderBannerUrl, { maxWidth: bannerMaxWidth, quality: bannerQuality }) || senderBannerUrl}
                    alt={msg.username}
                    title={msg.username}
                    className="chat-member-banner-room object-contain drop-shadow-xs rounded inline-block align-middle hover:opacity-90 transition-opacity"
                    loading="lazy"
                    decoding="async"
                  />
                </span>
              ) : (
                <span
                  onClick={() => onOpenUserProfileByName(msg.username)}
                  style={
                    resolvedNameGradient
                      ? {
                          backgroundImage: resolvedNameGradient,
                          WebkitBackgroundClip: 'text',
                          color: 'transparent',
                          ...(isLightSurface ? { filter: 'drop-shadow(0 0.5px 0.75px rgba(15,23,42,0.45))' } : {})
                        }
                      : { color: safeNameColor }
                  }
                  className="font-bold cursor-pointer hover:underline text-[11px] sm:text-xs truncate max-w-[8.25rem] sm:max-w-none"
                >
                  {senderDisplayName}
                </span>
              )}
              {isMentioned && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-200/90 text-rose-800 text-[9px] font-black flex items-center gap-1 shadow-2xs border border-rose-300 animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-ping" />
                  <span>@ إشارة خاصة بك</span>
                </span>
              )}
            </div>

            {/* Consolidated Actions: Time + Delivery state + Quick Actions (Reply, Edit, Delete) + Dropdown Menu (⋮) */}
            <div className="flex items-center gap-0.5 sm:gap-1 flex-shrink-0 relative mr-auto">
              {msg.deliveryState === 'queued' ? (
                <span className={`text-[9px] font-sans font-bold select-none ${isLightSurface ? 'text-amber-700' : 'text-amber-300'}`}>
                  بانتظار الاتصال ⏳
                </span>
              ) : msg.deliveryState === 'sending' ? (
                <span className={`text-[9px] font-sans select-none ${isLightSurface ? 'text-amber-700' : 'text-amber-400/90'}`}>
                  جاري الإرسال...
                </span>
              ) : null}
              <span
                className={`text-[10px] font-mono font-medium select-none ml-0.5 ${isLightSurface ? 'text-slate-600' : 'text-slate-400'}`}
                title={msg.timestamp ? new Date(msg.timestamp).toLocaleString('ar-EG') : undefined}
              >
                {timeLabel}
              </span>

              {!isPendingDelivery && (
                <div className="flex items-center gap-0.5 sm:gap-1 sm:opacity-70 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseMenu();
                      onReply(msg);
                    }}
                    className={`w-5 h-5 sm:w-6 sm:h-6 rounded-md flex items-center justify-center transition-all cursor-pointer active:scale-95 border ${
                      isLightSurface
                        ? 'bg-white/90 hover:bg-amber-50 text-amber-700 border-slate-300/90 hover:border-amber-400'
                        : 'bg-slate-800/85 hover:bg-amber-600/25 text-amber-400 border-slate-700/80 hover:border-amber-500/60'
                    }`}
                    title="رد على الرسالة"
                    aria-label="رد على الرسالة"
                  >
                    <Reply className="w-3 h-3 sm:w-3.5 sm:h-3.5 rotate-180" />
                  </button>

                  {canEditMessage && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseMenu();
                        onStartEdit(msg);
                      }}
                      className={`w-5 h-5 sm:w-6 sm:h-6 rounded-md flex items-center justify-center transition-all cursor-pointer active:scale-95 border ${
                        isLightSurface
                          ? 'bg-white/90 hover:bg-sky-50 text-sky-700 border-slate-300/90 hover:border-sky-400'
                          : 'bg-slate-800/85 hover:bg-sky-600/25 text-sky-400 border-slate-700/80 hover:border-sky-500/60'
                      }`}
                      title="تعديل الرسالة"
                      aria-label="تعديل الرسالة"
                    >
                      <Edit3 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    </button>
                  )}

                  {canDeleteMessage && (
                    <>
                      <span
                        className={`w-px h-3.5 mx-0.5 ${isLightSurface ? 'bg-slate-300/80' : 'bg-slate-700/80'}`}
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseMenu();
                          if (!confirmDelete) {
                            setConfirmDelete(true);
                            return;
                          }
                          setConfirmDelete(false);
                          onDelete(msg.id);
                        }}
                        className={`h-5 sm:h-6 rounded-md flex items-center justify-center transition-all cursor-pointer active:scale-95 border ${
                          confirmDelete
                            ? 'px-1.5 gap-0.5 bg-rose-600 hover:bg-rose-700 text-white border-rose-500 font-bold text-[9px] shadow-xs animate-pulse'
                            : isLightSurface
                            ? 'w-5 sm:w-6 bg-white/90 hover:bg-rose-50 text-rose-600 border-slate-300/90 hover:border-rose-400'
                            : 'w-5 sm:w-6 bg-slate-800/85 hover:bg-rose-600/25 text-rose-400 border-slate-700/80 hover:border-rose-500/60'
                        }`}
                        title={confirmDelete ? 'اضغط مجدداً لتأكيد حذف الرسالة' : 'حذف الرسالة'}
                        aria-label={confirmDelete ? 'تأكيد حذف الرسالة' : 'حذف الرسالة'}
                      >
                        <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 flex-shrink-0" />
                        {confirmDelete && <span>تأكيد؟</span>}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDelete(false);
                      onToggleMenu(msg.id);
                    }}
                    className={`msg-action-btn relative z-20 w-5 h-5 sm:w-6 sm:h-6 rounded-md flex items-center justify-center text-xs font-bold transition-all cursor-pointer shadow-2xs active:scale-95 border ${
                      isMenuOpen
                        ? 'bg-amber-500 text-slate-950 border-amber-400 font-black scale-105 ring-2 ring-amber-400/50'
                        : isLightSurface
                        ? 'bg-white/95 hover:bg-slate-200 text-slate-800 border-slate-300'
                        : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700/80'
                    }`}
                    title="خيارات وإجراءات إضافية للرسالة (تفاعل، نسخ، نطق، ترجمة، مفضلة، خاص، بروفايل، تثبيت، إبلاغ)"
                    aria-label="خيارات إضافية للرسالة"
                  >
                    ⋮
                  </button>
                </div>
              )}

              {isMenuOpen && !isPendingDelivery && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  className={`msg-action-panel absolute top-full mt-2 left-0 z-50 p-2 border-2 rounded-2xl shadow-2xl backdrop-blur-md w-[86vw] max-w-[340px] sm:max-w-[380px] overflow-hidden transition-all duration-200 ease-out transform opacity-100 scale-100 animate-in fade-in zoom-in-95 slide-in-from-top-2 ${
                    isLightSurface
                      ? 'bg-white/95 text-slate-900 border-slate-300 ring-2 ring-slate-900/10'
                      : 'bg-slate-900/95 text-slate-100 border-amber-500/80 ring-2 ring-amber-500/30'
                  }`}
                >
                  {/* Upper Row: Quick Emojis + Close Button */}
                  <div className={`flex items-center justify-between gap-1 pb-1.5 mb-1.5 border-b ${isLightSurface ? 'border-slate-200' : 'border-slate-800/90'}`}>
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
                      <span className={`text-[11px] font-bold ml-1 select-none flex-shrink-0 ${isLightSurface ? 'text-amber-700' : 'text-amber-400'}`}>
                        تفاعل:
                      </span>
                      {AVAILABLE_REACTIONS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => {
                            onCloseMenu();
                            onReact(msg.id, em);
                          }}
                          className={`w-7 h-7 rounded-full flex items-center justify-center text-sm hover:scale-130 transition-transform active:scale-95 cursor-pointer flex-shrink-0 ${
                            isLightSurface ? 'hover:bg-slate-200' : 'hover:bg-slate-800'
                          }`}
                          title={`تفاعل بـ ${em}`}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={onCloseMenu}
                      className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-colors cursor-pointer ${
                        isLightSurface
                          ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                      title="إغلاق خيارات الرسالة"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Lower Row: Action Buttons */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 text-xs">

                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenu();
                        onCopy(msg.text || msg.mediaUrl || '');
                      }}
                      className={popoverActionBtnClass}
                      title="نسخ النص أو الرابط"
                    >
                      <Copy className={`w-3.5 h-3.5 ${isLightSurface ? 'text-slate-600' : 'text-slate-300'}`} />
                      <span>نسخ</span>
                    </button>

                    {msg.text && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseMenu();
                            onSpeak(msg.text);
                          }}
                          className={popoverActionBtnClass}
                          title="قراءة صوتية (نطق)"
                        >
                          <Volume2 className={`w-3.5 h-3.5 ${isLightSurface ? 'text-indigo-600' : 'text-indigo-400'}`} />
                          <span>نطق</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onCloseMenu();
                            handleTranslateMessage();
                          }}
                          className={popoverActionBtnClass}
                          title="ترجمة فورية للرسالة"
                        >
                          <Languages className={`w-3.5 h-3.5 ${isLightSurface ? 'text-emerald-600' : 'text-emerald-400'}`} />
                          <span>{translatedText ? 'إخفاء الترجمة' : 'ترجمة'}</span>
                        </button>
                      </>
                    )}
                    {onOpenThread && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseMenu();
                          onOpenThread(msg);
                        }}
                        className={popoverActionBtnClass}
                        title="فتح سلسلة الردود المتفرعة"
                      >
                        <MessageCircle className={`w-3.5 h-3.5 ${isLightSurface ? 'text-sky-600' : 'text-sky-400'}`} />
                        <span>سلسلة الردود</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenu();
                        onToggleStar(msg);
                      }}
                      className={popoverActionBtnClass}
                      title={isStarred ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
                    >
                      <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-amber-400 text-amber-500' : isLightSurface ? 'text-slate-500' : 'text-slate-400'}`} />
                      <span>{isStarred ? 'إلغاء المفضلة' : 'مفضلة'}</span>
                    </button>

                    {currentUsername && !isMeCaseInsensitive && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseMenu();
                          onOpenPm(msg);
                        }}
                        className={popoverActionBtnClass}
                        title="محادثة خاصة مع العضو"
                      >
                        <MessageSquare className={`w-3.5 h-3.5 ${isLightSurface ? 'text-emerald-600' : 'text-emerald-400'}`} />
                        <span>خاص</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onCloseMenu();
                        onOpenUserProfileByName(msg.username);
                      }}
                      className={popoverActionBtnClass}
                      title="عرض الملف الشخصي"
                    >
                      <UserIcon className={`w-3.5 h-3.5 ${isLightSurface ? 'text-sky-600' : 'text-sky-400'}`} />
                      <span>بروفايل</span>
                    </button>

                    {canPinRoomMsg && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseMenu();
                          onPin(msg.id);
                        }}
                        className={popoverActionBtnClass}
                        title="تثبيت في الروم"
                      >
                        <Pin className={`w-3.5 h-3.5 ${isLightSurface ? 'text-amber-600' : 'text-amber-400'}`} />
                        <span>تثبيت</span>
                      </button>
                    )}

                    {currentUsername && !isMeCaseInsensitive && (
                      <button
                        type="button"
                        onClick={() => {
                          onCloseMenu();
                          onReport(msg);
                        }}
                        className={popoverActionBtnClass}
                        title="إبلاغ عن مخالفة"
                      >
                        <AlertTriangle className={`w-3.5 h-3.5 ${isLightSurface ? 'text-orange-600' : 'text-orange-400'}`} />
                        <span>إبلاغ</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Snug Message Bubble */}
          <div
            className={`block w-full max-w-full text-right px-2 py-0.5 sm:px-2.5 sm:py-1 transition-all [overflow-wrap:anywhere] break-words shadow-2xs ${
              isAlertMessage
                ? isNightMode
                  ? 'rounded-xl bg-amber-950/80 text-amber-200 border border-amber-600/70 shadow-xs'
                  : 'rounded-xl bg-amber-100/95 text-amber-950 border border-amber-300 shadow-2xs'
                : isMentioned
                ? isNightMode
                  ? 'rounded-xl bg-rose-950/80 text-rose-200 border border-rose-500/60 ring-1 ring-rose-500/30 shadow-xs'
                  : 'rounded-xl bg-rose-50 text-rose-950 border border-rose-300 ring-1 ring-rose-200 shadow-2xs'
                : bubbleStyle === 'transparent'
                ? 'bg-transparent border-0 border-transparent shadow-none px-1 py-0.5'
                : bubbleStyle === 'pill'
                ? isMe
                  ? isNightMode
                    ? 'rounded-xl sm:rounded-2xl shadow-xs px-3 py-1 sm:px-3.5 sm:py-1.5 bg-[#241a12] text-amber-100 border border-amber-600/50'
                    : `rounded-xl sm:rounded-2xl shadow-2xs px-3 py-1 sm:px-3.5 sm:py-1.5 ${meLightBubbleColors}`
                  : isNightMode
                  ? 'rounded-xl sm:rounded-2xl shadow-xs px-3 py-1 sm:px-3.5 sm:py-1.5 bg-[#161f33] text-slate-100 border border-slate-700/80'
                  : `rounded-xl sm:rounded-2xl shadow-2xs px-3 py-1 sm:px-3.5 sm:py-1.5 ${otherLightBubbleColors}`
                : bubbleStyle === 'classic'
                ? isMe
                  ? isNightMode
                    ? 'rounded-xs border-2 border-amber-500/70 shadow-xs font-medium bg-[#241a12] text-amber-100'
                    : `rounded-xs border-2 shadow-2xs font-medium ${meLightBubbleColors}`
                  : isNightMode
                  ? 'rounded-xs border-2 border-slate-700 shadow-xs font-medium bg-[#161f33] text-slate-100'
                  : `rounded-xs border-2 shadow-2xs font-medium ${otherLightBubbleColors}`
                : bubbleStyle === 'glass'
                ? isMe
                  ? isNightMode
                    ? 'rounded-xl backdrop-blur-md bg-amber-950/50 border border-amber-500/50 text-amber-100 shadow-xs'
                    : 'rounded-xl backdrop-blur-md bg-white/85 border border-slate-300/80 text-slate-900 shadow-xs'
                  : isNightMode
                  ? 'rounded-xl backdrop-blur-md bg-slate-900/80 border border-slate-700/60 text-slate-100 shadow-xs'
                  : 'rounded-xl backdrop-blur-md bg-white/80 border border-white/70 text-slate-900 shadow-xs'
                : bubbleStyle === 'sharp'
                ? isMe
                  ? isNightMode
                    ? 'rounded-tl-xl rounded-br-xl rounded-tr-xs rounded-bl-xs border-r-3 border-amber-500 bg-[#241a12] text-amber-100 shadow-xs'
                    : `rounded-tl-xl rounded-br-xl rounded-tr-xs rounded-bl-xs border-r-3 shadow-2xs ${meLightBubbleColors}`
                  : isNightMode
                  ? 'rounded-tl-xl rounded-br-xl rounded-tr-xs rounded-bl-xs border-r-3 border-slate-600 bg-[#161f33] text-slate-100 shadow-xs'
                  : `rounded-tl-xl rounded-br-xl rounded-tr-xs rounded-bl-xs border-r-3 shadow-2xs ${otherLightBubbleColors}`
                : bubbleStyle === 'speech'
                ? isMe
                  ? isNightMode
                    ? 'rounded-xl rounded-tr-xs shadow-xs bg-[#241a12] text-amber-100 border border-amber-600/50'
                    : `rounded-xl rounded-tr-xs shadow-2xs ${meLightBubbleColors}`
                  : isNightMode
                  ? 'rounded-xl rounded-tl-xs shadow-xs bg-[#161f33] text-slate-100 border border-slate-700/80'
                  : `rounded-xl rounded-tl-xs shadow-2xs ${otherLightBubbleColors}`
                : bubbleStyle === 'neon'
                ? isMe
                  ? 'rounded-xl shadow-xs shadow-amber-500/25 border-2 border-amber-500/80 bg-[#241a12] text-amber-100'
                  : 'rounded-xl shadow-xs shadow-indigo-500/20 border-2 border-indigo-400/70 bg-[#161f33] text-slate-100'
                : bubbleStyle === 'compact'
                ? isMe
                  ? isNightMode
                    ? 'rounded-md shadow-xs py-0.5 px-1.5 text-xs border border-amber-600/50 bg-[#241a12] text-amber-100'
                    : `rounded-md shadow-2xs py-0.5 px-1.5 text-xs ${meLightBubbleColors}`
                  : isNightMode
                  ? 'rounded-md shadow-xs py-0.5 px-1.5 text-xs border border-slate-700 bg-[#161f33] text-slate-100'
                  : `rounded-md shadow-2xs py-0.5 px-1.5 text-xs ${otherLightBubbleColors}`
                : bubbleStyle === 'royal-gold'
                ? isMe
                  ? 'rounded-xl shadow-xs border-2 border-amber-400 bg-gradient-to-r from-amber-950/80 to-yellow-950/70 text-amber-100 font-medium'
                  : 'rounded-xl shadow-xs border-2 border-amber-500/60 bg-gradient-to-r from-slate-900/90 to-amber-950/60 text-amber-100 font-medium'
                : isMe
                ? isNightMode
                  ? 'rounded-xl rounded-tr-xs shadow-xs bg-[#241a12] text-amber-100 border border-amber-600/50'
                  : `rounded-xl rounded-tr-xs shadow-2xs ${meLightBubbleColors}`
                : isNightMode
                ? 'rounded-xl rounded-tl-xs shadow-xs bg-[#161f33] text-slate-100 border border-slate-700/80'
                : `rounded-xl rounded-tl-xs shadow-2xs ${otherLightBubbleColors}`
            }`}
          >
            {msg.replyTo && (
              <div
                onClick={() => {
                  const targetEl = document.getElementById(`msg-${msg.replyTo?.id}`);
                  if (targetEl) {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    targetEl.classList.add('ring-2', 'ring-amber-500');
                    setTimeout(() => targetEl.classList.remove('ring-2', 'ring-amber-500'), 2200);
                  }
                }}
                className="mb-1 px-2 py-0.5 bg-amber-100/80 border-r-3 border-amber-500 rounded-md text-[10px] cursor-pointer hover:bg-amber-200/70 transition-colors flex flex-col gap-0.5 shadow-2xs"
                title="انقر للذهاب إلى الرسالة الأصلية المردود عليها"
              >
                <div className="font-bold text-amber-900 flex items-center gap-1 text-[10px]">
                  <Reply className="w-3 h-3 rotate-180 text-amber-700" />
                  <span>رد على:</span>
                  {replyBannerUrl && allowBanners ? (
                    <img
                      src={optimizeCloudinaryImageUrl(replyBannerUrl, { maxWidth: 120, quality: 'low' }) || replyBannerUrl}
                      alt={msg.replyTo.username}
                      title={msg.replyTo.username}
                      className="h-4 max-h-[1.125rem] max-w-[7.5rem] object-contain rounded inline-block"
                    />
                  ) : (
                    <span>@{replyDisplayName || msg.replyTo.username}</span>
                  )}
                </div>
                <div className="text-slate-600 truncate max-w-full sm:max-w-md text-[10px]">
                  {msg.replyTo.text || 'مرفق وسائط / صوت 📎'}
                </div>
              </div>
            )}

            {msg.voiceNote && (
              <div className="my-0.5">
                <VoicePlayer
                  audioUrl={msg.voiceNote.audioUrl}
                  duration={msg.voiceNote.duration}
                  isMe={isMe}
                  senderName={msg.username}
                />
              </div>
            )}

            {isEditing ? (
              <div className="my-1.5 p-2 bg-white/95 border border-blue-400 rounded-xl space-y-2 shadow-sm text-right">
                <textarea
                  rows={2}
                  value={editingText}
                  onChange={(e) => onChangeEditingText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      onSaveEdit(msg.id, editingText);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      onCancelEdit();
                    }
                  }}
                  className="w-full p-2 text-xs text-slate-800 bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-blue-500 resize-none font-medium"
                  autoFocus
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSaveEdit(msg.id, editingText)}
                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-[10px] font-bold cursor-pointer shadow-xs"
                  >
                    حفظ التعديل
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-md text-[10px] font-bold cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            ) : msg.isGiftAnnouncement && msg.giftInfo ? (
              <div className="my-1.5 p-2 sm:p-2.5 rounded-xl bg-gradient-to-r from-amber-500/20 via-yellow-500/15 to-amber-600/20 border-2 border-amber-400 shadow-md text-right">
                <div className="flex items-center gap-2 sm:gap-3">
                  {msg.giftInfo.giftUrl?.trim() && (
                    <div className="relative shrink-0">
                      <img
                        src={optimizeCloudinaryImageUrl(msg.giftInfo.giftUrl.trim(), { maxWidth: 64, quality: 'low' }) || msg.giftInfo.giftUrl.trim()}
                        alt="هدية"
                        className="w-10 h-10 sm:w-12 sm:h-12 object-contain drop-shadow-md select-none animate-bounce duration-1000"
                      />
                      <span className="absolute -top-1 -right-1 text-xs">✨</span>
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className={`font-black text-xs sm:text-sm flex items-center gap-1.5 flex-wrap ${hasLightBubbleBg ? 'text-amber-900' : 'text-amber-200'}`}>
                      <span>🎁 أهدى [{msg.giftInfo.fromUsername}]</span>
                      <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 text-[10px] sm:text-[11px] font-black shadow-xs">
                        {msg.giftInfo.giftTitle}
                      </span>
                      <span>إلى [{msg.giftInfo.toUsername}] 💎</span>
                    </div>
                    {msg.giftInfo.giftMessage && (
                      <div className={`text-[11px] sm:text-xs mt-1 italic font-medium px-2 py-1 rounded-lg border border-amber-400/30 ${
                        hasLightBubbleBg ? 'text-slate-700 bg-black/5' : 'text-slate-200 bg-white/10'
                      }`}>
                        💌 "{msg.giftInfo.giftMessage}"
                      </div>
                    )}
                    <div className={`text-[9px] sm:text-[10px] font-bold mt-1 flex items-center gap-1 ${hasLightBubbleBg ? 'text-emerald-700' : 'text-emerald-300'}`}>
                      <span>✓</span>
                      <span>تم تثبيت الهدية كمرافقة لاسم العضو بجانب صورته الشخصية في كل مكان بالشات ✨</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              msg.text && (
                <div
                  style={{
                    color: getAutoContrastMessageTextColor({
                      textColor: msg.textColor,
                      isMe,
                      isNight: !isLightSurface && (isNightMode || bubbleStyle === 'transparent'),
                      bubbleStyle,
                      curTheme,
                      isMentioned,
                      isAlert: isAlertMessage,
                      forceHighContrast: isHighContrastMode
                    })
                  }}
                  dir="auto"
                  className={`${
                    chatFontSize === 'sm'
                      ? 'text-xs'
                      : chatFontSize === 'lg'
                      ? 'text-base'
                      : chatFontSize === 'xl'
                      ? 'text-lg'
                      : 'text-sm'
                  } leading-snug font-normal break-words [overflow-wrap:anywhere] whitespace-pre-wrap select-text`}
                >
                  {renderFormattedMessageText(msg.text, undefined, undefined, {
                    onClickMention: onOpenUserProfileByName,
                    onClickHashtag
                  })}
                  {msg.isEdited && (
                    <span className="text-[10px] text-slate-400 font-normal mr-1.5 select-none">(معدلة ✏️)</span>
                  )}
                  {(isTranslating || translatedText) && (
                    <div className={`mt-1 px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-medium ${
                      hasLightBubbleBg ? 'text-emerald-800' : 'text-emerald-300'
                    }`}>
                      {isTranslating ? 'جاري الترجمة...' : `🌐 ${translatedText}`}
                    </div>
                  )}
                </div>
              )
            )}

            {msg.welcomeCard && (
              <div className="mt-1.5 p-2.5 rounded-xl bg-gradient-to-l from-amber-500/15 via-emerald-500/10 to-sky-500/15 border border-amber-400/50 text-right space-y-1.5 shadow-2xs">
                <div className={`flex items-center justify-between gap-2 text-[11px] font-black ${hasLightBubbleBg ? 'text-amber-800' : 'text-amber-300'}`}>
                  <span>✨ بطاقة ترحيب رسمية — {msg.welcomeCard.roomName}</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-[9px] font-bold">@{msg.welcomeCard.memberName}</span>
                </div>
                <p className={`text-[10px] leading-relaxed ${hasLightBubbleBg ? 'text-slate-700' : 'text-slate-200'}`}>
                  {msg.welcomeCard.rulesSummary}
                </p>
                {(onQuickWelcomeGreet || onOpenGamesHub) && (
                  <div className="flex items-center flex-wrap gap-1.5 pt-1 border-t border-amber-400/25">
                    {onQuickWelcomeGreet && (
                      <button
                        type="button"
                        onClick={() => onQuickWelcomeGreet(msg.welcomeCard!.memberName)}
                        className={`px-2 py-0.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-[10px] font-bold cursor-pointer transition-colors ${
                          hasLightBubbleBg ? 'text-emerald-800' : 'text-emerald-200'
                        }`}
                      >
                        👋 رحّب بالعضو
                      </button>
                    )}
                    {onOpenGamesHub && (
                      <button
                        type="button"
                        onClick={onOpenGamesHub}
                        className={`px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-[10px] font-bold cursor-pointer transition-colors ${
                          hasLightBubbleBg ? 'text-amber-900' : 'text-amber-200'
                        }`}
                      >
                        🎮 المسابقات والألعاب
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {msg.mediaUrl && (
              <div className="mt-1.5">
                {msg.mediaType === 'sticker' ? (
                  <span className="text-3xl sm:text-4xl">{msg.mediaUrl}</span>
                ) : isVideoMediaUrl(msg.mediaUrl, msg.mediaType) ? (() => {
                  const videoThumb = getCloudinaryVideoThumbnailUrl(msg.mediaUrl);
                  return (
                    <div
                      onClick={() =>
                        onOpenMedia({
                          url: normalizePlayableVideoUrl(msg.mediaUrl!),
                          type: 'video',
                          title: `فيديو من @${msg.username}`
                        })
                      }
                      className="relative rounded-xl overflow-hidden border border-slate-300 bg-slate-950 cursor-pointer group h-44 max-h-56 w-64 max-w-full shadow-md"
                      title="انقر لتحميل وتشغيل الفيديو"
                    >
                      {videoThumb ? (
                        <ResilientMediaImage
                          src={videoThumb}
                          rawOriginalUrl={msg.mediaUrl}
                          alt={`فيديو من @${msg.username}`}
                          loading="lazy"
                          decoding="async"
                          compactFallback
                          fallbackLabel="معاينة الفيديو غير متاحة"
                          className="h-full w-full object-cover opacity-85"
                        />
                      ) : (
                        <div className="h-full w-full bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950" />
                      )}
                      <div className="absolute inset-0 bg-black/40 group-hover:bg-black/25 transition-colors flex flex-col items-center justify-center gap-1.5">
                        <div className="w-12 h-12 rounded-full bg-amber-500/95 flex items-center justify-center text-white shadow-lg group-hover:scale-110 transition-transform">
                          <Play className="w-6 h-6 fill-white ml-0.5" />
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-black/75 text-[10px] text-white font-bold">
                          تحميل وتشغيل الفيديو
                        </span>
                      </div>
                      <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] text-white font-mono flex items-center gap-1">
                        <Video className="w-3 h-3 text-amber-400" />
                        <span>فيديو</span>
                      </div>
                    </div>
                  );
                })() : (() => {
                  const previewImgSrc = (
                    getCloudinaryBlurredPreviewUrl(msg.mediaUrl) ||
                    optimizeCloudinaryImageUrl(msg.mediaUrl, { maxWidth: 96, quality: 'low' }) ||
                    msg.mediaUrl ||
                    ''
                  ).trim();
                  if (!previewImgSrc) return null;
                  return (
                    <div
                      onClick={() =>
                        onOpenMedia({
                          url: getCloudinaryFullImageUrl(msg.mediaUrl!) || msg.mediaUrl!,
                          type: 'image',
                          title: `صورة من @${msg.username}`
                        })
                      }
                      className="relative cursor-pointer group rounded-xl overflow-hidden w-fit max-w-full"
                      title="انقر لفتح الصورة كاملة الجودة"
                    >
                      <ResilientMediaImage
                        src={previewImgSrc}
                        rawOriginalUrl={msg.mediaUrl}
                        fallbackUrls={previewFallbackUrls}
                        alt="وسائط"
                        loading="lazy"
                        decoding="async"
                        compactFallback
                        fallbackLabel="تعذر تحميل الصورة"
                        className="max-h-56 max-w-full rounded-xl border border-slate-300 object-cover shadow-sm blur-[2px] scale-[1.02] group-hover:scale-[1.03] transition-transform"
                      />
                      <div className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded bg-black/70 text-[10px] text-white font-bold">
                        🔍 اضغط لعرض الصورة كاملة
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {Array.isArray(msg.mediaAlbum) && msg.mediaAlbum.length > 0 && (
              <div className={`mt-1.5 grid gap-1.5 max-w-sm ${msg.mediaAlbum.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                {msg.mediaAlbum.slice(0, 4).map((albumItem, idx) => {
                  const albumUrl = typeof albumItem === 'string' ? albumItem : albumItem?.url || '';
                  if (!albumUrl) return null;
                  const isVid =
                    (typeof albumItem === 'object' && albumItem?.mediaType === 'video') ||
                    isVideoMediaUrl(albumUrl);
                  return (
                    <div
                      key={`${msg.id}-alb-${idx}`}
                      onClick={() =>
                        onOpenMedia({
                          url: isVid ? normalizePlayableVideoUrl(albumUrl) : (getCloudinaryFullImageUrl(albumUrl) || albumUrl),
                          type: isVid ? 'video' : 'image',
                          title: `ألبوم وسائط من @${msg.username}`
                        })
                      }
                      className="relative aspect-square rounded-xl overflow-hidden border border-slate-300/70 bg-slate-900 cursor-pointer group"
                    >
                      {isVid ? (
                        <div className="w-full h-full flex items-center justify-center bg-slate-950 text-white">
                          <Play className="w-6 h-6 text-amber-400" />
                        </div>
                      ) : (
                        <ResilientMediaImage
                          src={optimizeCloudinaryImageUrl(albumUrl, { maxWidth: 150, quality: 'low' }) || albumUrl}
                          rawOriginalUrl={albumUrl}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          compactFallback
                          className="w-full h-full object-cover group-hover:scale-105 transition"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {msg.reactions && Object.entries(msg.reactions).length > 0 && (
              <div className="flex flex-wrap items-center gap-1 mt-1.5 pt-1 border-t border-slate-100/60">
                {Object.entries(msg.reactions).map(([emoji, rawVal]) => {
                  const count = typeof rawVal === 'number' ? rawVal : Number(rawVal?.count || 0);
                  if (count <= 0) return null;
                  const usersList = typeof rawVal === 'object' && Array.isArray(rawVal?.users) ? rawVal.users : [];
                  const reactedByMe = Boolean(
                    currentUsername && usersList.some((u) => u.toLowerCase() === currentUsername.toLowerCase())
                  );
                  return (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => onReact(msg.id, emoji)}
                      title={usersList.length > 0 ? usersList.join('، ') : undefined}
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-0.5 border transition-colors cursor-pointer ${
                        reactedByMe
                          ? `bg-amber-400/25 border-amber-500 ${hasLightBubbleBg ? 'text-amber-800' : 'text-amber-200'}`
                          : hasLightBubbleBg
                          ? 'bg-slate-100/80 hover:bg-amber-100/80 border-slate-200/80 text-slate-700'
                          : 'bg-slate-800/80 hover:bg-slate-700 border-slate-600/80 text-slate-200'
                      }`}
                    >
                      <span>{emoji}</span>
                      <span className="font-mono">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {onOpenThread && Boolean(msg.threadCount && msg.threadCount > 0) && (
              <button
                type="button"
                onClick={() => onOpenThread(msg)}
                className={`mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[10px] font-bold cursor-pointer ${
                  hasLightBubbleBg ? 'text-sky-700' : 'text-sky-300'
                }`}
              >
                <MessageCircle className="w-3 h-3" />
                <span>عرض {msg.threadCount} رد في السلسلة</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);
ChatRoomMessageRow.displayName = 'ChatRoomMessageRow';
