import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  X,
  Sparkles,
  Star,
  Heart,
  Gift,
  MessageCircle,
  AtSign,
  UserX,
  Shield,
  ShieldCheck,
  Crown,
  AlertTriangle,
  Trash2,
  VolumeX,
  Mic,
  MicOff,
  Lock,
  Palette,
  Key
} from 'lucide-react';
import type { User, ChatRoom, RoleDefinition } from '../types/chat';
import type { ThemeFullStyle } from '../constants/themeStyles';
import {
  resolveNameGradientCss,
  resolveReadableNameColor,
  resolveReadableStatusColor
} from '../constants/themeStyles';
import { resolveMemberBgUrl } from '../constants/membershipDesigns';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';
import { getCountryNameFromFlag } from '../utils/countryDetect';
import type { UploadImagePurpose } from '../utils/mediaCompressor';
import { AvatarWithFrame } from './AvatarWithFrame';
import type { StoryHighlightItem } from './InstagramStoryViewer';
import type { ActiveMediaViewerInfo } from './WallDrawerPanel';
import { useEscapeKey } from '../utils/useEscapeKey';

const StoryHighlightsStrip = lazy(() =>
  import('./InstagramStoryViewer').then((m) => ({ default: m.StoryHighlightsStrip }))
);

export interface ArchivedStoryEntry {
  id: string;
  title: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  createdAt: number;
  archivedAt: number;
}

export interface MemberProfileDrawerProps {
  curTheme: ThemeFullStyle;
  isLightTheme: boolean;
  currentUser: User;
  profileTargetUser: User;
  setProfileTargetUser: React.Dispatch<React.SetStateAction<User | null>>;
  falconIcon: string;
  bannersReady: boolean;
  isWeakNetwork?: boolean;
  socket: Socket | null;
  onClose: () => void;
  getUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  getUserFlagNumber: (username?: string, explicitNum?: number) => number | undefined;
  getRoleBadge: (role: string) => { title: string; short?: string; badgeClass: string };
  getRoleLevel: (roleId?: string) => number;
  hasUserPermission: (user: User | null | undefined, permKey: string) => boolean;
  profileHighlightsMap: Record<string, StoryHighlightItem[]>;
  showArchivedStoriesPanel: boolean;
  setShowArchivedStoriesPanel: React.Dispatch<React.SetStateAction<boolean>>;
  myArchivedStories: ArchivedStoryEntry[];
  setActiveMediaViewer: (viewer: ActiveMediaViewerInfo | null) => void;
  handleLikeUserProfile: (targetUsername: string) => void;
  onOpenPmWithUser: (user: User) => void;
  onMentionUser: (username: string) => void;
  onOpenGiftModal: (user: User) => void;
  isUserFriend: (username?: string) => boolean;
  onToggleFriend: (targetUsername: string) => void;
  isUserIgnored: (username?: string) => boolean;
  toggleIgnoreUser: (username: string) => void;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  handleAdminAction: (action: string, targetUsername: string, value?: unknown, reason?: string) => void;
  onOpenWarningModal: (user: User) => void;
  openAppPrompt: (
    title: string,
    message: string,
    defaultValue: string,
    onConfirm: (val: string) => void,
    placeholder?: string,
    inputType?: string
  ) => void;
  openAppConfirm: (title: string, message: string, onConfirm: () => void) => void;
  onOpenBannerPicker: (user: User) => void;
  profileEditName: string;
  setProfileEditName: (val: string) => void;
  profileEditQuote: string;
  setProfileEditQuote: (val: string) => void;
  profileEditLikes: string;
  setProfileEditLikes: (val: string) => void;
  profileEditPoints: string;
  setProfileEditPoints: (val: string) => void;
  profileMoveRoom: string;
  setProfileMoveRoom: (val: string) => void;
  profileEditRole: string;
  setProfileEditRole: (val: string) => void;
  roomsList: ChatRoom[];
  rolesConfig: RoleDefinition[];
  handleFileUpload: (
    e: React.ChangeEvent<HTMLInputElement>,
    callback: (url: string) => void,
    compressionOptions?: { purpose?: UploadImagePurpose }
  ) => Promise<void> | void;
}

export const MemberProfileDrawer: React.FC<MemberProfileDrawerProps> = ({
  curTheme,
  isLightTheme,
  currentUser,
  profileTargetUser,
  setProfileTargetUser,
  falconIcon,
  bannersReady,
  isWeakNetwork = false,
  socket,
  onClose,
  getUserDisplayName,
  getUserFlagNumber,
  getRoleBadge,
  getRoleLevel,
  hasUserPermission,
  profileHighlightsMap,
  showArchivedStoriesPanel,
  setShowArchivedStoriesPanel,
  myArchivedStories,
  setActiveMediaViewer,
  handleLikeUserProfile,
  onOpenPmWithUser,
  onMentionUser,
  onOpenGiftModal,
  isUserFriend,
  onToggleFriend,
  isUserIgnored,
  toggleIgnoreUser,
  showToast,
  handleAdminAction,
  onOpenWarningModal,
  openAppPrompt,
  openAppConfirm,
  onOpenBannerPicker,
  profileEditName,
  setProfileEditName,
  profileEditQuote,
  setProfileEditQuote,
  profileEditLikes,
  setProfileEditLikes,
  profileEditPoints,
  setProfileEditPoints,
  profileMoveRoom,
  setProfileMoveRoom,
  profileEditRole,
  setProfileEditRole,
  roomsList,
  rolesConfig,
  handleFileUpload
}) => {
  const [showPointsLedgerPanel, setShowPointsLedgerPanel] = useState(false);
  const [pointsLedgerEntries, setPointsLedgerEntries] = useState<
    Array<{ id: string; amount: number; reason: string; timestamp: number }>
  >([]);
  const [loadingPointsLedger, setLoadingPointsLedger] = useState(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');

  useEffect(() => {
    if (!socket || !showPointsLedgerPanel) return;
    const handleEconomyState = (data: { ledger?: Array<{ id: string; amount: number; reason: string; timestamp: number }> }) => {
      setLoadingPointsLedger(false);
      if (Array.isArray(data?.ledger)) {
        setPointsLedgerEntries(data.ledger.slice(0, 30));
      }
    };
    socket.on('gamesAndEconomyState', handleEconomyState);
    return () => {
      socket.off('gamesAndEconomyState', handleEconomyState);
    };
  }, [socket, showPointsLedgerPanel]);

  useEscapeKey(true, () => {
    if (showArchivedStoriesPanel) setShowArchivedStoriesPanel(false);
    else if (showPointsLedgerPanel) setShowPointsLedgerPanel(false);
    else onClose();
  });

  return (
    <div
      className={`absolute inset-y-0 right-0 w-[92%] sm:w-[86%] max-w-md h-full ${curTheme.drawerBg} ${
        isLightTheme ? 'text-slate-900' : 'text-slate-100'
      } z-40 shadow-2xl border-l ${curTheme.cardBorder} flex flex-col min-h-0 overflow-hidden animate-in slide-in-from-right duration-200 text-right box-border`}
    >
      {/* Header bar with user's name decoration and Close button */}
      <div
        className={`shrink-0 ${curTheme.drawerHeaderBg || curTheme.headerBg} ${
          curTheme.accentText
        } pt-[max(0.625rem,env(safe-area-inset-top))] px-3 py-2.5 flex items-center justify-between border-b ${curTheme.headerBorder}`}
      >
        <span className="font-bold text-sm truncate max-w-[200px]">
          {getUserDisplayName(profileTargetUser.username, profileTargetUser.displayName)}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 shrink-0 bg-red-600 hover:bg-red-700 active:scale-95 text-white flex items-center justify-center rounded-lg font-bold shadow-md cursor-pointer transition-all"
          title="إغلاق الملف الشخصي"
        >
          <X className="w-4 h-4 stroke-[3]" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden modal-scroll-container overscroll-contain max-w-full box-border">
        {/* Cover with Member / Profile Background */}
        {(() => {
          const rawProfileCoverBg = resolveMemberBgUrl(profileTargetUser.memberBg || profileTargetUser.profileBg);
          const profileCoverBg = !isWeakNetwork || bannersReady ? rawProfileCoverBg : undefined;
          return (
            <div
              className={`relative border-b ${curTheme.cardBorder} text-center max-w-full overflow-hidden ${
                profileCoverBg
                  ? 'bg-slate-900'
                  : isLightTheme
                  ? 'bg-gradient-to-b from-slate-200 to-white p-3 sm:p-4'
                  : 'bg-gradient-to-b from-slate-900 to-slate-950 p-3 sm:p-4'
              }`}
            >
              {profileCoverBg && (
                <>
                  <img
                    src={optimizeCloudinaryImageUrl(profileCoverBg, { maxWidth: 280, quality: 'low' }) || profileCoverBg}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-b from-slate-950/55 via-slate-950/65 to-slate-950/90 pointer-events-none"
                  />
                </>
              )}
              <div className={profileCoverBg ? 'relative z-10 p-3 sm:p-4' : 'relative z-10'}>
                <div className="relative inline-block mb-2">
                  <AvatarWithFrame
                    src={profileTargetUser.avatarUrl || falconIcon}
                    alt={profileTargetUser.username}
                    frame={profileTargetUser.avatarFrame}
                    size="lg"
                    isVoice={profileTargetUser.isVoice}
                  />
                </div>

                <div
                  className={`font-bold text-base flex flex-col items-center justify-center gap-1.5 max-w-full px-1 ${
                    profileCoverBg ? 'text-white' : isLightTheme ? 'text-slate-900' : 'text-slate-100'
                  }`}
                >
                  {(() => {
                    const resolvedDisplay = getUserDisplayName(profileTargetUser.username, profileTargetUser.displayName);
                    const hasDifferentOrigin = resolvedDisplay !== profileTargetUser.username;
                    return bannersReady && profileTargetUser.nameBannerUrl?.trim() ? (
                      <div className="flex flex-col items-center gap-1 max-w-full">
                        <img
                          src={
                            optimizeCloudinaryImageUrl(profileTargetUser.nameBannerUrl.trim(), {
                              maxWidth: 160,
                              quality: 'low'
                            }) || profileTargetUser.nameBannerUrl.trim()
                          }
                          alt={resolvedDisplay}
                          title={resolvedDisplay}
                          className="h-8 max-h-[38px] max-w-[240px] sm:max-w-[260px] w-auto object-contain drop-shadow-md rounded"
                        />
                        <span
                          className={`text-[11px] font-bold ${
                            profileCoverBg ? 'text-amber-200' : isLightTheme ? 'text-slate-600' : 'text-amber-300'
                          }`}
                        >
                          ({resolvedDisplay})
                        </span>
                        {hasDifferentOrigin && (
                          <span
                            className={`text-[10px] font-semibold ${
                              profileCoverBg ? 'text-slate-300' : isLightTheme ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          >
                            الاسم الأصلي للدخول: {profileTargetUser.username}
                          </span>
                        )}
                      </div>
                    ) : (
                      (() => {
                        const profileLightSurface = profileCoverBg ? false : isLightTheme;
                        const profileNameGradient = resolveNameGradientCss(profileTargetUser.nameGradient);
                        const profileNameColor = resolveReadableNameColor(profileTargetUser.nameColor, profileLightSurface);
                        return (
                          <div className="flex flex-col items-center gap-0.5 max-w-full">
                            <span
                              className={`font-black truncate max-w-full ${
                                profileCoverBg ? 'text-white drop-shadow' : isLightTheme ? 'text-slate-900' : 'text-slate-100'
                              }`}
                              style={
                                profileNameGradient
                                  ? {
                                      backgroundImage: profileNameGradient,
                                      WebkitBackgroundClip: 'text',
                                      color: 'transparent',
                                      ...(profileLightSurface ? { filter: 'drop-shadow(0 0.5px 0.75px rgba(15,23,42,0.45))' } : {})
                                    }
                                  : profileNameColor
                                  ? { color: profileNameColor }
                                  : undefined
                              }
                            >
                              {resolvedDisplay}
                            </span>
                        {hasDifferentOrigin && (
                          <span
                            className={`text-[10px] font-semibold ${
                              profileCoverBg ? 'text-slate-300' : isLightTheme ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          >
                            الاسم الأصلي للدخول: {profileTargetUser.username}
                          </span>
                        )}
                      </div>
                        );
                      })()
                    );
                  })()}

                  <div className="flex items-center justify-center gap-1.5 flex-wrap max-w-full">
                    {profileTargetUser.giftBadges && profileTargetUser.giftBadges.some((b) => Boolean(b?.trim())) && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border shadow-2xs ${
                          profileCoverBg || !isLightTheme ? 'bg-amber-950/70 border-amber-500/40' : 'bg-amber-50 border-amber-300'
                        }`}
                      >
                        {profileTargetUser.giftBadges.map((badgeUrl, bIdx) => {
                          const safeBadge = badgeUrl?.trim();
                          if (!safeBadge) return null;
                          return (
                            <img
                              key={bIdx}
                              src={optimizeCloudinaryImageUrl(safeBadge, { maxWidth: 44, quality: 'low' }) || safeBadge}
                              alt="وسام"
                              title="وسام شرفي وهدية تكريمية"
                              className="w-5 h-5 object-contain inline-block drop-shadow-xs"
                            />
                          );
                        })}
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border ${
                        profileCoverBg || !isLightTheme
                          ? 'bg-amber-950/70 text-amber-200 border-amber-500/40'
                          : 'bg-amber-100 text-amber-900 border-amber-300'
                      }`}
                    >
                      <span>{profileTargetUser.flag}</span>
                      {getUserFlagNumber(profileTargetUser.username, profileTargetUser.flagNumber) && (
                        <span
                          className={`font-black text-[10px] px-1 rounded font-mono ${
                            profileCoverBg || !isLightTheme ? 'bg-amber-800/80 text-amber-100' : 'bg-amber-200/80 text-amber-900'
                          }`}
                        >
                          #{getUserFlagNumber(profileTargetUser.username, profileTargetUser.flagNumber)}
                        </span>
                      )}
                      {getCountryNameFromFlag(profileTargetUser.flag) && (
                        <span className="font-bold">{getCountryNameFromFlag(profileTargetUser.flag)}</span>
                      )}
                    </span>
                  </div>
                </div>
                {(() => {
                  const customStatusColor = resolveReadableStatusColor(
                    profileTargetUser.statusColor,
                    profileCoverBg ? false : isLightTheme
                  );
                  return (
                    <div
                      className={`text-xs mt-0.5 line-clamp-2 px-2 ${
                        profileCoverBg
                          ? 'text-slate-200 [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]'
                          : isLightTheme
                            ? 'text-slate-600'
                            : 'text-slate-300'
                      }`}
                      style={customStatusColor ? { color: customStatusColor } : undefined}
                    >
                      {profileTargetUser.statusQuote}
                    </div>
                  );
                })()}

                {/* Target Role Badge */}
                <div className="flex items-center justify-center gap-1.5 my-1.5">
                  <span className={`px-2.5 py-0.5 rounded text-xs font-bold shadow-xs ${getRoleBadge(profileTargetUser.role).badgeClass}`}>
                    {getRoleBadge(profileTargetUser.role).title}
                  </span>
                </div>

                {/* Golden Stars Engagement Progression System */}
                {(() => {
                  const eng = profileTargetUser.engagement || {
                    activeTimeMinutes: 0,
                    messagesSent: 0,
                    wallPostsCount: 0,
                    micTimeMinutes: 0,
                    starsLevel: 0,
                    progressPercent: 0
                  };
                  const currentLevel = typeof eng.starsLevel === 'number' ? eng.starsLevel : 0;
                  const progressPct = typeof eng.progressPercent === 'number' ? eng.progressPercent : 0;
                  const darkBox = Boolean(profileCoverBg || !isLightTheme);

                  return (
                    <div
                      className={`my-2 p-2.5 border border-amber-500/30 rounded-xl space-y-1.5 shadow-xs max-w-full ${
                        profileCoverBg
                          ? 'bg-slate-950/60 backdrop-blur-xs'
                          : darkBox
                          ? 'bg-slate-900/75'
                          : 'bg-gradient-to-b from-amber-500/10 via-amber-500/5 to-transparent'
                      }`}
                    >
                      <div
                        className={`flex items-center justify-between text-[11px] font-bold ${
                          darkBox ? 'text-amber-200' : 'text-amber-900'
                        }`}
                      >
                        <span className="flex items-center gap-1">
                          <Sparkles className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                          <span>رتبة التفاعل والنشاط:</span>
                        </span>
                        <span className="bg-amber-500 text-slate-950 px-2 py-0.2 rounded-full text-[10px] font-black">
                          {currentLevel.toFixed(1)} / 5.0 ⭐
                        </span>
                      </div>

                      <div className="flex items-center justify-center gap-1.5 py-1">
                        {[1, 2, 3, 4, 5].map((starIdx) => {
                          const isFullyFilled = currentLevel >= starIdx;
                          const isPartiallyFilled = !isFullyFilled && currentLevel > starIdx - 1;
                          const fillRatio = isPartiallyFilled
                            ? Math.round((currentLevel - (starIdx - 1)) * 100)
                            : isFullyFilled
                            ? 100
                            : 0;

                          return (
                            <div
                              key={starIdx}
                              className="relative flex items-center justify-center group"
                              title={`نجمة التفاعل ${starIdx} (${fillRatio}%)`}
                            >
                              <Star className={`w-5 h-5 ${darkBox ? 'text-slate-700 fill-slate-800' : 'text-slate-300 fill-slate-200/60'}`} />
                              {fillRatio > 0 && (
                                <div className="absolute inset-0 overflow-hidden" style={{ width: `${fillRatio}%` }}>
                                  <Star className="w-5 h-5 text-amber-500 fill-amber-400 drop-shadow-xs gold-star-glow" />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="space-y-1">
                        <div className={`w-full h-1.5 rounded-full overflow-hidden shadow-inner ${darkBox ? 'bg-slate-800' : 'bg-slate-200'}`}>
                          <div
                            className="bg-gradient-to-r from-amber-500 to-yellow-400 h-full rounded-full transition-all duration-300"
                            style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
                          />
                        </div>
                        <div className={`flex items-center justify-between text-[9px] font-medium px-0.5 ${darkBox ? 'text-slate-300' : 'text-slate-500'}`}>
                          <span>التقدم نحو النجمة التالية: {progressPct}%</span>
                          <span>المستوى {Math.min(5, Math.floor(currentLevel) + 1)}</span>
                        </div>
                      </div>

                      <div className={`grid grid-cols-2 gap-1 pt-1 text-[10px] font-semibold text-center w-full ${darkBox ? 'text-slate-200' : 'text-slate-600'}`}>
                        <span
                          className={`border rounded px-1 py-0.5 truncate ${darkBox ? 'bg-slate-800/80 border-slate-700' : 'bg-white/85 border-slate-200'}`}
                          title="دقائق التواجد النشط في الشات"
                        >
                          ⏱️ التواجد: {eng.activeTimeMinutes || 0} د
                        </span>
                        <span
                          className={`border rounded px-1 py-0.5 truncate ${darkBox ? 'bg-slate-800/80 border-slate-700' : 'bg-white/85 border-slate-200'}`}
                          title="عدد الرسائل المرسلة"
                        >
                          💬 الرسائل: {eng.messagesSent || 0}
                        </span>
                        <span
                          className={`border rounded px-1 py-0.5 truncate ${darkBox ? 'bg-slate-800/80 border-slate-700' : 'bg-white/85 border-slate-200'}`}
                          title="المنشورات والخواطر على الحائط"
                        >
                          📝 الحائط: {eng.wallPostsCount || 0}
                        </span>
                        <span
                          className={`border rounded px-1 py-0.5 truncate ${darkBox ? 'bg-slate-800/80 border-slate-700' : 'bg-white/85 border-slate-200'}`}
                          title="دقائق التحدث أو الصعود على المايك"
                        >
                          🎙️ المايك: {eng.micTimeMinutes || 0} د
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Points & Stats Banner */}
                <div
                  className={`flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-xs font-bold max-w-full px-1 ${
                    profileCoverBg ? 'text-white' : isLightTheme ? 'text-slate-700' : 'text-slate-200'
                  }`}
                >
                  <span
                    className={`flex items-center gap-1 shrink-0 ${
                      profileCoverBg || !isLightTheme ? 'text-rose-300 bg-rose-950/70 px-2 py-0.5 rounded-md border border-rose-500/40' : 'text-rose-600'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${profileCoverBg || !isLightTheme ? 'fill-rose-400 text-rose-400' : 'fill-rose-600'}`} />
                    {profileTargetUser.likes} لايك
                  </span>
                  {!profileTargetUser.room || profileTargetUser.room === 'خارج الغرف' || profileTargetUser.room.trim() === '' ? (
                    <span
                      className={`font-bold border px-2 py-0.5 rounded-md flex items-center gap-1 shadow-2xs shrink-0 ${
                        profileCoverBg || !isLightTheme
                          ? 'text-emerald-300 bg-emerald-950/70 border-emerald-500/40'
                          : 'text-emerald-700 bg-emerald-50 border-emerald-200'
                      }`}
                    >
                      <span>التواجد:</span>
                      <span>في بهو الشات 📋</span>
                    </span>
                  ) : (
                    <span
                      className={`font-bold border px-2 py-0.5 rounded-md flex items-center gap-1 shadow-2xs max-w-[170px] truncate shrink-0 ${
                        profileCoverBg || !isLightTheme ? 'text-slate-200 bg-slate-900/80 border-slate-700' : 'text-slate-700 bg-slate-100 border-slate-200'
                      }`}
                    >
                      <span>الغرفة:</span>
                      <span className={`font-black truncate ${profileCoverBg || !isLightTheme ? 'text-indigo-300' : 'text-indigo-700'}`}>
                        {profileTargetUser.room}
                      </span>
                    </span>
                  )}
                  <span
                    className={`font-mono shrink-0 ${
                      profileCoverBg || !isLightTheme
                        ? 'text-amber-300 bg-slate-950/70 px-2 py-0.5 rounded-md border border-amber-500/40'
                        : 'text-indigo-600'
                    }`}
                  >
                    {(profileTargetUser.points ?? 0).toLocaleString('en-US')} نقطة
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Story Highlights Strip */}
        {(profileHighlightsMap[profileTargetUser.username.trim().toLowerCase()] || []).length > 0 && (
          <div className="px-3 pt-2">
            <Suspense fallback={null}>
              <StoryHighlightsStrip
                highlights={profileHighlightsMap[profileTargetUser.username.trim().toLowerCase()] || []}
                onSelect={(h) =>
                  setActiveMediaViewer({
                    url: h.mediaUrl,
                    type: h.mediaType,
                    title: h.title
                  })
                }
              />
            </Suspense>
          </div>
        )}

        {/* Automatic 24h Expired Story Archive (Self Profile Only, Registered Members) */}
        {currentUser &&
          currentUser.role !== 'guest' &&
          profileTargetUser.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase() && (
            <div className="px-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  const next = !showArchivedStoriesPanel;
                  setShowArchivedStoriesPanel(next);
                  if (next) socket?.emit('getArchivedStories');
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer touch-target-44 ${
                  isLightTheme
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
                    : 'bg-slate-800/70 hover:bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                <span>📦 أرشيف القصص المنتهية (24 ساعة) ({myArchivedStories.length})</span>
                <span>{showArchivedStoriesPanel ? '▲' : '▼'}</span>
              </button>
              {showArchivedStoriesPanel && (
                <div
                  className={`mt-2 p-2.5 rounded-xl border space-y-2 ${
                    isLightTheme ? 'bg-white border-slate-200' : 'bg-slate-900/70 border-slate-800'
                  }`}
                >
                  {myArchivedStories.length === 0 ? (
                    <p className="text-[11px] text-center py-3 text-slate-400">
                      لا توجد قصص منتهية في الأرشيف حالياً. تُحفظ القصص تلقائياً هنا بعد انتهاء 24 ساعة.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {myArchivedStories.map((a) => (
                        <div
                          key={a.id}
                          className={`rounded-xl overflow-hidden border flex flex-col ${
                            isLightTheme ? 'bg-slate-50 border-slate-200' : 'bg-slate-800/80 border-slate-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setActiveMediaViewer({
                                url: a.mediaUrl,
                                type: a.mediaType,
                                title: a.title || 'قصة مؤرشفة'
                              })
                            }
                            className="relative aspect-square w-full bg-slate-900 overflow-hidden cursor-pointer"
                          >
                            {a.mediaType === 'video' ? (
                              <div className="w-full h-full flex items-center justify-center text-white text-xs">🎬 فيديو</div>
                            ) : (
                              <img
                                src={optimizeCloudinaryImageUrl(a.mediaUrl, { isAvatar: true }) || a.mediaUrl}
                                alt={a.title}
                                className="w-full h-full object-cover"
                                loading="lazy"
                              />
                            )}
                          </button>
                          <div className="p-1.5 space-y-1">
                            <p className="text-[10px] font-bold truncate" title={a.title}>
                              {a.title || 'قصة مؤرشفة'}
                            </p>
                            <p className="text-[9px] text-slate-400">
                              {new Date(a.createdAt || a.archivedAt).toLocaleDateString('ar-EG')}
                            </p>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  socket?.emit('promoteArchivedStoryToHighlight', {
                                    storyId: a.id,
                                    title: a.title
                                  })
                                }
                                className="flex-1 py-1 px-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 text-[9px] font-bold cursor-pointer"
                                title="تثبيت في الأرشيف المميز (Highlights)"
                              >
                                ⭐ تثبيت
                              </button>
                              <button
                                type="button"
                                onClick={() => socket?.emit('deleteArchivedStory', { storyId: a.id })}
                                className="py-1 px-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 text-[9px] font-bold cursor-pointer"
                                title="حذف من الأرشيف"
                              >
                                🗑️
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Transparent Points & Gifts Ledger (Last 30 Transactions, Self Profile Only) */}
        {currentUser &&
          currentUser.role !== 'guest' &&
          profileTargetUser.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase() && (
            <div className="px-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  const next = !showPointsLedgerPanel;
                  setShowPointsLedgerPanel(next);
                  if (next && socket) {
                    setLoadingPointsLedger(true);
                    socket.emit('getGamesAndEconomyState');
                  }
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer touch-target-44 ${
                  isLightTheme
                    ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-950'
                    : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-200'
                }`}
              >
                <span>💎 سجل حركات النقاط والهدايا (آخر 30 حركة)</span>
                <span>{showPointsLedgerPanel ? '▲' : '▼'}</span>
              </button>
              {showPointsLedgerPanel && (
                <div
                  className={`mt-2 p-2.5 rounded-xl border space-y-1.5 max-h-60 overflow-y-auto modal-scroll-container ${
                    isLightTheme ? 'bg-white border-slate-200' : 'bg-slate-900/70 border-slate-800'
                  }`}
                >
                  {loadingPointsLedger && pointsLedgerEntries.length === 0 ? (
                    <p className="text-[11px] text-center py-3 text-slate-400">جاري تحميل سجل النقاط...</p>
                  ) : pointsLedgerEntries.length === 0 ? (
                    <p className="text-[11px] text-center py-3 text-slate-400">
                      لا توجد حركات مسجلة في سجل النقاط بعد.
                    </p>
                  ) : (
                    pointsLedgerEntries.slice(0, 30).map((entry) => {
                      const isPositive = entry.amount >= 0;
                      return (
                        <div
                          key={entry.id}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                            isLightTheme ? 'bg-slate-50 border-slate-200 text-slate-800' : 'bg-slate-800/70 border-slate-700/60 text-slate-200'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold truncate">{entry.reason}</div>
                            <div className="text-[9px] text-slate-400 tabular-nums">
                              {new Date(entry.timestamp).toLocaleString('ar-EG', {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </div>
                          </div>
                          <span
                            className={`font-black font-mono tabular-nums shrink-0 ${
                              isPositive ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {isPositive ? `+${entry.amount}` : entry.amount}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

        {/* Universal Like Profile Button */}
        {currentUser && currentUser.username.trim().toLowerCase() !== profileTargetUser.username.trim().toLowerCase() && (
          <div className="px-3 pt-3">
            <button
              type="button"
              onClick={() => handleLikeUserProfile(profileTargetUser.username)}
              className="w-full py-2.5 px-3 bg-gradient-to-r from-rose-500 via-pink-600 to-rose-500 hover:from-rose-600 hover:to-pink-700 text-white font-black text-xs rounded-xl shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 group"
            >
              <Heart className="w-4 h-4 fill-white group-hover:scale-125 transition-transform" />
              <span>إعجاب بالملف الشخصي ❤️ (+1 لايك • مرة بالدقيقة)</span>
            </button>
          </div>
        )}

        {/* ACTION BUTTONS & FORMS GOVERNED BY ROLE PERMISSIONS */}
        <div className="p-3 space-y-3 max-w-full box-border">
          {(() => {
            const isSelf = profileTargetUser.username.trim().toLowerCase() === currentUser.username.trim().toLowerCase();
            const viewerRoleLower = (currentUser.role || '').trim().toLowerCase();
            const actorLevel = getRoleLevel(currentUser.role);
            const targetLevel = getRoleLevel(profileTargetUser.role);
            const isViewerAdmin =
              viewerRoleLower === 'hassan' || viewerRoleLower === 'admin' || actorLevel >= getRoleLevel('admin');
            const isTargetProtected = viewerRoleLower !== 'hassan' && !isSelf && targetLevel >= actorLevel;

            const canKick = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canKick'));
            const canMute =
              isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canMute') || hasUserPermission(currentUser, 'canMuteText'));
            const canTempBan =
              isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canTempBan') || hasUserPermission(currentUser, 'canBan'));
            const canBan = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canBan'));
            const canWarn = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canWarn'));
            const canDeleteAvatar = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canDeleteAvatar'));
            const canJail = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canJail'));
            const canPullMic = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canPullMic'));
            const canMuteVoice = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canMuteVoice'));
            const canRevealNicks = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canRevealNicks'));
            const canEditProfile = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canEditMemberProfile'));
            const canEditLikes = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canEditLikes'));
            const canEditPoints = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canEditPoints'));
            const canChangeRoles = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canChangeRoles'));
            const canChangePassword = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canChangeMemberPassword'));
            const canMoveUsers = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canMoveUsers'));
            const canAssignBanner =
              isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canAssignBanner') || hasUserPermission(currentUser, 'canAssignBanners'));
            const canManageRoyalEntry = isViewerAdmin || Boolean(hasUserPermission(currentUser, 'canManageRoyalEntry'));

            const hasAnyModPower =
              canKick ||
              canMute ||
              canMuteVoice ||
              canTempBan ||
              canBan ||
              canWarn ||
              canDeleteAvatar ||
              canJail ||
              canPullMic ||
              canEditProfile ||
              canEditLikes ||
              canEditPoints ||
              canChangeRoles ||
              canChangePassword ||
              canMoveUsers ||
              canAssignBanner ||
              canManageRoyalEntry;

            return (
              <div className="space-y-3">
                {/* Received Gifts & Companion Badge Selection */}
                {profileTargetUser.giftBadges && profileTargetUser.giftBadges.length > 0 && (
                  <div
                    className={`p-2.5 sm:p-3 border rounded-xl space-y-2 text-right ${
                      isLightTheme
                        ? 'bg-gradient-to-b from-amber-500/10 to-amber-500/5 border-amber-400/40'
                        : 'bg-amber-950/35 border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className={`font-bold text-xs flex items-center gap-1.5 ${isLightTheme ? 'text-amber-900' : 'text-amber-200'}`}>
                        <Gift className={`w-4 h-4 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                        <span>الهدايا التكريمية المستلمة ({profileTargetUser.giftBadges.length}):</span>
                      </span>
                      <span className={`text-[10px] font-medium ${isLightTheme ? 'text-amber-700' : 'text-amber-300'}`}>
                        {isSelf ? 'انقر على أي هدية لتثبيتها كمرافقة لاسمك ✨' : 'هدايا تم إهداؤها لهذا العضو 🎁'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                      {profileTargetUser.giftBadges.map((badgeUrl, bIdx) => {
                        const isActiveCompanion = bIdx === 0;
                        return (
                          <div
                            key={bIdx}
                            onClick={() => {
                              if (isSelf || isViewerAdmin) {
                                socket?.emit('setActiveMemberGift', {
                                  username: profileTargetUser.username,
                                  giftUrl: badgeUrl
                                });
                                showToast('تم تحديد وتثبيت الهدية المرافقة لاسمك بنجاح ✨', 'success');
                              }
                            }}
                            className={`relative p-1.5 rounded-xl border flex flex-col items-center justify-center shrink-0 cursor-pointer transition-all ${
                              isActiveCompanion
                                ? isLightTheme
                                  ? 'bg-amber-100 border-amber-500 ring-2 ring-amber-400/60 shadow-sm scale-105'
                                  : 'bg-amber-900/50 border-amber-400 ring-2 ring-amber-400/50 shadow-sm scale-105'
                                : isLightTheme
                                ? 'bg-white/80 border-slate-200 hover:border-amber-300 hover:bg-amber-50/50'
                                : 'bg-slate-900/80 border-slate-700 hover:border-amber-400/60 hover:bg-slate-800'
                            }`}
                            title={
                              isActiveCompanion
                                ? 'الهدية النشطة المرافقة للاسم حالياً'
                                : isSelf || isViewerAdmin
                                ? 'انقر لتفعيل هذه الهدية كمرافقة للاسم'
                                : 'هدية تكريمية'
                            }
                          >
                            {badgeUrl?.trim() && (
                              <img
                                src={optimizeCloudinaryImageUrl(badgeUrl.trim(), { maxWidth: 56, quality: 'low' }) || badgeUrl.trim()}
                                alt="هدية"
                                className="w-8 h-8 object-contain drop-shadow-xs"
                              />
                            )}
                            {isActiveCompanion && (
                              <span className="mt-1 text-[8px] font-black text-amber-950 bg-amber-300 px-1 rounded-full">
                                مرافقة للاسم ✓
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Social Actions (Available for all members) */}
                <div className="space-y-1.5">
                  <div className={`text-xs font-bold ${isLightTheme ? 'text-slate-700' : 'text-slate-200'}`}>تفاعل اجتماعي:</div>
                  <div className="grid grid-cols-3 gap-1.5 text-[10.5px] sm:text-xs font-bold text-center w-full min-w-0">
                    <button
                      onClick={() => onOpenPmWithUser(profileTargetUser)}
                      className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                        isLightTheme
                          ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                          : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                      }`}
                    >
                      <MessageCircle className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
                      <span className="truncate">💬 خاص</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onMentionUser(profileTargetUser.username)}
                      className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 font-bold cursor-pointer min-w-0 truncate ${
                        isLightTheme
                          ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
                          : 'bg-amber-950/50 hover:bg-amber-900/60 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      <AtSign className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                      <span className="truncate">🔔 منشن</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleLikeUserProfile(profileTargetUser.username)}
                      className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 font-black cursor-pointer min-w-0 truncate ${
                        isLightTheme
                          ? 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-600'
                          : 'bg-rose-950/50 hover:bg-rose-900/60 border-rose-500/40 text-rose-300'
                      }`}
                    >
                      <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500 shrink-0" />
                      <span className="truncate">❤️ لايك</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenGiftModal(profileTargetUser)}
                      className={`p-2 sm:p-2.5 rounded-lg border-2 border-amber-400 flex items-center justify-center gap-1 font-black cursor-pointer min-w-0 truncate shadow-2xs active:scale-95 transition-all ${
                        isLightTheme
                          ? 'bg-gradient-to-r from-amber-500/15 via-yellow-500/20 to-amber-500/15 hover:from-amber-500/25 hover:to-amber-500/25 text-amber-900'
                          : 'bg-amber-950/60 hover:bg-amber-900/70 text-amber-200'
                      }`}
                      title="إهداء هدية فاخرة وتثبيتها مرافقة للاسم"
                    >
                      <Gift className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                      <span className="truncate">💎 إهداء هدية</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFriend(profileTargetUser.username)}
                      className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate font-bold text-xs ${
                        isUserFriend(profileTargetUser.username)
                          ? 'bg-amber-500 text-black border-amber-400 shadow-sm'
                          : isLightTheme
                          ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                          : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                      }`}
                    >
                      <span className="truncate">{isUserFriend(profileTargetUser.username) ? '⭐ صديق VIP' : '⭐ إضافة صديق'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        socket?.emit('chatMessage', {
                          text: `💌 أرسل [${currentUser.username}] بطاقة تحية ومودة إلى [${profileTargetUser.username}] 🌹`
                        });
                        showToast(`تم إرسال بطاقة تحية ومودة إلى ${profileTargetUser.username} 💌`, 'success');
                      }}
                      className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                        isLightTheme
                          ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                          : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                      }`}
                    >
                      <span className="truncate">✉ تحية</span>
                    </button>

                    {canRevealNicks ? (
                      <button
                        type="button"
                        onClick={() => {
                          socket?.emit('revealNicks', { targetUsername: profileTargetUser.username });
                        }}
                        className={`p-2 sm:p-2.5 rounded-lg border font-bold flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                          isLightTheme
                            ? 'bg-amber-100 hover:bg-amber-200 border-amber-400 text-amber-950'
                            : 'bg-amber-950/60 hover:bg-amber-900/70 border-amber-500/50 text-amber-200'
                        }`}
                        title="كشف النكات وعنوان الآي بي والجهاز"
                      >
                        <span className="truncate">🔍 كشف النكات</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          showToast(
                            `المعلومات: مسجل بحسان برو • الدولة: ${profileTargetUser.flag} • الحالة: ${
                              profileTargetUser.statusQuote || 'عضو مميز'
                            }`,
                            'info'
                          )
                        }
                        className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                          isLightTheme
                            ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                            : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                        }`}
                      >
                        <span className="truncate">🔍 معلومات</span>
                      </button>
                    )}

                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => toggleIgnoreUser(profileTargetUser.username)}
                        className={`p-2 sm:p-2.5 rounded-lg border flex items-center justify-center gap-1 font-bold transition-all cursor-pointer min-w-0 truncate ${
                          isUserIgnored(profileTargetUser.username)
                            ? isLightTheme
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border-emerald-500/40'
                            : isLightTheme
                            ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-300'
                            : 'bg-rose-950/50 hover:bg-rose-900/60 text-rose-300 border-rose-500/40'
                        }`}
                        title={isUserIgnored(profileTargetUser.username) ? 'إلغاء تجاهل العضو' : 'تجاهل العضو ومنع ظهور رسائله'}
                      >
                        <UserX className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{isUserIgnored(profileTargetUser.username) ? 'إلغاء التجاهل' : '🚫 تجاهل'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Hierarchy Protection Banner */}
                {isTargetProtected && (
                  <div
                    className={`p-3 border rounded-xl text-xs flex items-start gap-2 shadow-xs ${
                      isLightTheme ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                    }`}
                  >
                    <Shield className={`w-4 h-4 shrink-0 mt-0.5 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                    <div>
                      <strong className="block mb-0.5 font-bold">
                        رتبة محمية بنظام التدرج الإداري ({getRoleBadge(profileTargetUser.role).title}):
                      </strong>
                      لا تملك صلاحية تعديل بيانات أو معاقبة رتبة مساوية أو أعلى منك (مستوى رتبتك: #{actorLevel} • مستوى المستهدف: #{targetLevel}). الإجراءات متاحة فقط لمن هم أقل منك رتبة.
                    </div>
                  </div>
                )}

                {/* Moderation Actions Grid */}
                {hasAnyModPower && !isTargetProtected && (
                  <div className={`space-y-3 pt-2 border-t ${curTheme.cardBorder}`}>
                    <div className={`font-bold text-xs flex items-center justify-between ${isLightTheme ? 'text-slate-800' : 'text-slate-100'}`}>
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck className={`w-4 h-4 ${isLightTheme ? 'text-indigo-600' : 'text-indigo-400'}`} />
                        <span>إجراءات الإشراف والضبط (وفق صلاحيات رتبتك):</span>
                      </span>
                      <span
                        className={`text-[10px] font-bold border px-2 py-0.5 rounded ${
                          isLightTheme ? 'text-indigo-700 bg-indigo-50 border-indigo-200' : 'text-indigo-300 bg-indigo-950/60 border-indigo-500/40'
                        }`}
                      >
                        {getRoleBadge(currentUser.role).short} (#{actorLevel})
                      </span>
                    </div>

                    {canManageRoyalEntry && (
                      <label
                        className={`p-2.5 rounded-xl border-2 flex items-center justify-between gap-2.5 cursor-pointer transition-all select-none ${
                          profileTargetUser.royalEntryEnabled
                            ? isLightTheme
                              ? 'bg-gradient-to-r from-amber-50 via-yellow-50 to-amber-50 border-amber-500 text-amber-950 shadow-xs'
                              : 'bg-gradient-to-r from-amber-950/70 via-yellow-950/50 to-amber-950/70 border-amber-400 text-amber-100 shadow-xs'
                            : isLightTheme
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
                            : 'bg-slate-900/80 hover:bg-slate-800 border-slate-700 text-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Crown className={`w-4 h-4 shrink-0 ${profileTargetUser.royalEntryEnabled ? 'text-amber-500' : 'text-slate-400'}`} />
                          <div className="min-w-0 text-right">
                            <div className="text-xs font-black truncate">تفعيل الدخول الملكي لهذا العضو 👑</div>
                            <div className={`text-[10px] font-medium truncate ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>
                              {profileTargetUser.royalEntryEnabled
                                ? 'مفعّل دائماً لهذا العضو — أزل علامة الصح لسحب الدخول الملكي'
                                : 'غير مفعّل — ضع علامة صح لتفعيل الدخول الملكي وحفظه دائماً'}
                            </div>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(profileTargetUser.royalEntryEnabled)}
                          onChange={(e) => {
                            const nextChecked = e.target.checked;
                            setProfileTargetUser((prev) => (prev ? { ...prev, royalEntryEnabled: nextChecked } : null));
                            handleAdminAction('toggleRoyalEntry', profileTargetUser.username, nextChecked);
                          }}
                          className="w-5 h-5 accent-amber-500 rounded cursor-pointer shrink-0"
                        />
                      </label>
                    )}

                    <div className="grid grid-cols-3 gap-1.5 text-[10.5px] sm:text-xs font-bold text-center w-full min-w-0">
                      {canWarn && (
                        <button
                          type="button"
                          onClick={() => onOpenWarningModal(profileTargetUser)}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 font-bold cursor-pointer min-w-0 truncate ${
                            isLightTheme
                              ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900'
                              : 'bg-amber-950/50 hover:bg-amber-900/60 border-amber-500/40 text-amber-200'
                          }`}
                        >
                          <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                          <span className="truncate">✉ تنبيه</span>
                        </button>
                      )}

                      {canDeleteAvatar && (
                        <button
                          type="button"
                          onClick={() => {
                            handleAdminAction('deleteAvatar', profileTargetUser.username);
                            setProfileTargetUser((prev) => (prev ? { ...prev, avatarUrl: undefined } : null));
                          }}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 font-bold cursor-pointer min-w-0 truncate ${
                            isLightTheme
                              ? 'bg-slate-100 hover:bg-rose-50 border-slate-200 text-rose-600'
                              : 'bg-slate-800/85 hover:bg-rose-950/60 border-slate-700 text-rose-400'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">🚫 حذف الصورة</span>
                        </button>
                      )}

                      {canMute && (
                        <button
                          type="button"
                          onClick={() => handleAdminAction('mute', profileTargetUser.username)}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                            profileTargetUser.isTextMuted
                              ? isLightTheme
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                : 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40'
                              : isLightTheme
                              ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-rose-600'
                              : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-rose-400'
                          }`}
                        >
                          <VolumeX className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{profileTargetUser.isTextMuted ? 'إلغاء الإسكات' : '🚫 إسكات'}</span>
                        </button>
                      )}

                      {canMuteVoice && !isSelf && (
                        <button
                          type="button"
                          onClick={() => {
                            const isVoiceMuted = Boolean(profileTargetUser.isVoiceMutedByAdmin || profileTargetUser.isMuted);
                            handleAdminAction(isVoiceMuted ? 'unmuteVoice' : 'muteVoice', profileTargetUser.username);
                          }}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                            profileTargetUser.isVoiceMutedByAdmin || profileTargetUser.isMuted
                              ? isLightTheme
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                : 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40'
                              : isLightTheme
                              ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-rose-600'
                              : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-rose-400'
                          }`}
                        >
                          {profileTargetUser.isVoiceMutedByAdmin || profileTargetUser.isMuted ? (
                            <Mic className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <MicOff className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span className="truncate">
                            {profileTargetUser.isVoiceMutedByAdmin || profileTargetUser.isMuted ? 'فك كتم المايك' : '🔇 كتم المايك'}
                          </span>
                        </button>
                      )}

                      {canKick && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const targetName = profileTargetUser.username;
                              openAppPrompt(
                                'طرد من الشات',
                                `أدخل سبب طرد [${targetName}] من الشات:`,
                                '',
                                (r) => {
                                  handleAdminAction('kick', targetName, undefined, r.trim() || 'مخالفة القوانين');
                                },
                                'سبب الطرد...'
                              );
                            }}
                            className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                              isLightTheme
                                ? 'bg-rose-100 hover:bg-rose-200 border-rose-300 text-rose-700'
                                : 'bg-rose-950/60 hover:bg-rose-900/70 border-rose-500/40 text-rose-300'
                            }`}
                          >
                            <UserX className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">🚫 طرد</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const targetName = profileTargetUser.username;
                              openAppPrompt(
                                'طرد مؤقت',
                                `مدة الطرد المؤقت بالدقائق للعضو [${targetName}] (مثال: 15):`,
                                '15',
                                (mins) => {
                                  if (mins && mins.trim()) {
                                    handleAdminAction('kick', targetName, undefined, `طرد مؤقت ${mins.trim()} دقيقة`);
                                  }
                                },
                                '15',
                                'number'
                              );
                            }}
                            className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                              isLightTheme
                                ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                                : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                            }`}
                          >
                            <span className="truncate">⏰ طرد مؤقت</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleAdminAction('kickFromRoom', profileTargetUser.username, undefined, 'طرد من الغرفة')}
                            className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                              isLightTheme
                                ? 'bg-rose-50 hover:bg-rose-100 border-rose-200 text-rose-700'
                                : 'bg-rose-950/50 hover:bg-rose-900/60 border-rose-500/40 text-rose-300'
                            }`}
                          >
                            <span className="truncate">👤 طرد من الغرفة</span>
                          </button>
                        </>
                      )}

                      {canJail && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetName = profileTargetUser.username;
                            openAppPrompt(
                              'سجن العضو',
                              `سبب سجن [${targetName}] وحجزه:`,
                              '',
                              (reason) => {
                                handleAdminAction('jailUser', targetName, undefined, reason.trim() || 'سجن إداري');
                              },
                              'سبب السجن...'
                            );
                          }}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 font-bold cursor-pointer min-w-0 truncate ${
                            isLightTheme
                              ? 'bg-amber-900/10 hover:bg-amber-900/20 border-amber-800/30 text-amber-950'
                              : 'bg-amber-950/60 hover:bg-amber-900/70 border-amber-500/40 text-amber-200'
                          }`}
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">🔒 سجن العضو</span>
                        </button>
                      )}

                      {canTempBan && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetName = profileTargetUser.username;
                            openAppPrompt(
                              'باند مؤقت',
                              `مدة الباند المؤقت بالدقائق للعضو [${targetName}] (مثال: 30):`,
                              '30',
                              (mins) => {
                                const parsed = Math.floor(Number((mins || '').trim()));
                                if (Number.isFinite(parsed) && parsed >= 1) {
                                  handleAdminAction('tempBan', targetName, parsed, `باند مؤقت ${parsed} دقيقة`);
                                }
                              },
                              '30',
                              'number'
                            );
                          }}
                          className={`p-2 rounded-lg border flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                            isLightTheme
                              ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-800'
                              : 'bg-slate-800/85 hover:bg-slate-700 border-slate-700 text-slate-100'
                          }`}
                        >
                          <span className="truncate">⏰ باند مؤقت</span>
                        </button>
                      )}

                      {canBan && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetName = profileTargetUser.username;
                            openAppConfirm('فرض باند دائم', `هل أنت متأكد من فرض باند دائم على [${targetName}]؟`, () => {
                              handleAdminAction('ban', targetName);
                            });
                          }}
                          className="p-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold flex items-center justify-center gap-1 min-w-0 truncate cursor-pointer"
                        >
                          <span className="truncate">🚫 باند دائم</span>
                        </button>
                      )}

                      {canAssignBanner && (
                        <button
                          type="button"
                          onClick={() => onOpenBannerPicker(profileTargetUser)}
                          className={`p-2 rounded-lg border font-bold flex items-center justify-center gap-1 cursor-pointer min-w-0 truncate ${
                            isLightTheme
                              ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
                              : 'bg-amber-950/60 hover:bg-amber-900/70 border-amber-500/40 text-amber-200'
                          }`}
                          title="تعيين وتثبيت البنر المصور للعضو (500x50)"
                        >
                          <Palette className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`} />
                          <span className="truncate">★ البنر</span>
                        </button>
                      )}

                      {canPullMic && profileTargetUser.micSlot !== null && (
                        <button
                          type="button"
                          onClick={() => handleAdminAction('pullMic', profileTargetUser.username)}
                          className="col-span-3 p-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-black flex items-center justify-center gap-1 shadow-xs cursor-pointer"
                        >
                          <MicOff className="w-4 h-4 shrink-0" />
                          <span className="truncate">
                            🎙️ سحب المايك من {getUserDisplayName(profileTargetUser.username, profileTargetUser.displayName)} فوراً
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Data Editing Section */}
                    <div className={`pt-2 border-t ${curTheme.cardBorder} space-y-2.5 text-xs w-full min-w-0`}>
                      <div className={`font-bold text-xs ${isLightTheme ? 'text-slate-800' : 'text-slate-100'}`}>تعديل بيانات وملف العضو:</div>

                      {canEditProfile && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>الزخرفة:</span>
                          <input
                            type="text"
                            value={profileEditName}
                            onChange={(e) => setProfileEditName(e.target.value)}
                            className={`flex-1 min-w-0 p-2 border-2 rounded-lg text-xs font-bold outline-none focus:border-amber-500 ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')} ${
                              curTheme.fieldBorder || (isLightTheme ? 'border-slate-300' : 'border-slate-700')
                            } placeholder-slate-400`}
                            placeholder="اسم الزخرفة للعضو"
                          />
                          <button
                            type="button"
                            onClick={() => handleAdminAction('updateDisplayName', profileTargetUser.username, profileEditName)}
                            className="shrink-0 px-3 py-2 bg-[#2a241e] text-amber-200 font-bold rounded-lg cursor-pointer"
                          >
                            تغيير
                          </button>
                        </div>
                      )}

                      {canEditProfile && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>الحالة:</span>
                          <input
                            type="text"
                            value={profileEditQuote}
                            onChange={(e) => setProfileEditQuote(e.target.value)}
                            className={`flex-1 min-w-0 p-2 border-2 rounded-lg text-xs font-bold outline-none focus:border-amber-500 ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')} ${
                              curTheme.fieldBorder || (isLightTheme ? 'border-slate-300' : 'border-slate-700')
                            } placeholder-slate-400`}
                            placeholder="حالة العضو..."
                          />
                          <button
                            type="button"
                            onClick={() => handleAdminAction('updateQuote', profileTargetUser.username, profileEditQuote)}
                            className="shrink-0 px-3 py-2 bg-[#48a942] text-white font-bold rounded-lg cursor-pointer"
                          >
                            ✔ حفظ
                          </button>
                        </div>
                      )}

                      {canEditProfile && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>الصورة📷:</span>
                          <input
                            type="text"
                            value={profileTargetUser.avatarUrl || ''}
                            onChange={(e) => setProfileTargetUser({ ...profileTargetUser, avatarUrl: e.target.value })}
                            className={`flex-1 min-w-0 p-2 border-2 rounded-lg text-xs font-bold truncate outline-none focus:border-amber-500 ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')} ${
                              curTheme.fieldBorder || (isLightTheme ? 'border-slate-300' : 'border-slate-700')
                            }`}
                            placeholder="رابط الصورة أو اختر ملف"
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <label
                              className={`px-2.5 py-2 font-bold rounded-lg cursor-pointer text-xs ${
                                isLightTheme ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                              }`}
                            >
                              رفع
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) =>
                                  handleFileUpload(
                                    e,
                                    (dataUrl) => {
                                      handleAdminAction('updateAvatar', profileTargetUser.username, dataUrl);
                                      setProfileTargetUser({ ...profileTargetUser, avatarUrl: dataUrl });
                                    },
                                    { purpose: 'avatar' }
                                  )
                                }
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => handleAdminAction('updateAvatar', profileTargetUser.username, profileTargetUser.avatarUrl)}
                              className="px-3 py-2 bg-[#48a942] text-white font-bold rounded-lg cursor-pointer"
                            >
                              ✔ حفظ
                            </button>
                          </div>
                        </div>
                      )}

                      {canEditLikes && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-rose-600' : 'text-rose-400'}`}>اللايكات❤️:</span>
                          <input
                            type="number"
                            value={profileEditLikes}
                            onChange={(e) => setProfileEditLikes(e.target.value)}
                            className={`flex-1 min-w-0 p-2 border-2 rounded-lg text-xs font-black font-mono outline-none focus:border-amber-500 ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')} ${
                              curTheme.fieldBorder || (isLightTheme ? 'border-slate-300' : 'border-slate-700')
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => handleAdminAction('updateLikes', profileTargetUser.username, profileEditLikes)}
                            className="shrink-0 px-3 py-2 bg-[#48a942] text-white font-bold rounded-lg cursor-pointer"
                          >
                            ✔ حفظ
                          </button>
                        </div>
                      )}

                      {canEditPoints && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-amber-600' : 'text-amber-400'}`}>النقاط🪙:</span>
                          <input
                            type="number"
                            value={profileEditPoints}
                            onChange={(e) => setProfileEditPoints(e.target.value)}
                            className={`flex-1 min-w-0 p-2 border-2 rounded-lg text-xs font-black font-mono outline-none focus:border-amber-500 ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')} ${
                              curTheme.fieldBorder || (isLightTheme ? 'border-slate-300' : 'border-slate-700')
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => handleAdminAction('updatePoints', profileTargetUser.username, profileEditPoints)}
                            className="shrink-0 px-3 py-2 bg-[#48a942] text-white font-bold rounded-lg cursor-pointer"
                          >
                            ✔ حفظ
                          </button>
                        </div>
                      )}

                      {canMoveUsers && (
                        <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                          <span className={`w-14 shrink-0 font-black text-xs ${isLightTheme ? 'text-slate-800' : 'text-slate-200'}`}>نقل لغرفة:</span>
                          <select
                            value={profileMoveRoom}
                            onChange={(e) => setProfileMoveRoom(e.target.value)}
                            className={`flex-1 min-w-0 p-2 border-2 border-amber-500/80 rounded-lg font-black text-xs outline-none focus:border-amber-600 truncate ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')}`}
                          >
                            {roomsList.map((r) => (
                              <option
                                key={r.id}
                                value={r.id}
                                className={`${isLightTheme ? 'bg-white text-slate-950' : 'bg-slate-900 text-slate-100'} font-bold py-1`}
                              >
                                {r.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleAdminAction('moveRoom', profileTargetUser.username, profileMoveRoom)}
                            className="shrink-0 px-3 py-2 bg-[#2a241e] text-amber-200 font-bold rounded-lg cursor-pointer"
                          >
                            ✔ نقل
                          </button>
                        </div>
                      )}

                      {canChangeRoles && (
                        <div
                          className={`p-3 ${curTheme.cardBg} border-2 ${
                            isLightTheme ? 'border-indigo-200' : 'border-indigo-500/40'
                          } rounded-xl space-y-2 shadow-xs w-full min-w-0`}
                        >
                          <div className={`font-black text-xs flex items-center justify-between ${isLightTheme ? 'text-slate-900' : 'text-slate-100'}`}>
                            <span>المجموعة والرتبة:</span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                                isLightTheme ? 'text-indigo-700 bg-indigo-50' : 'text-indigo-300 bg-indigo-950/60 border border-indigo-500/40'
                              }`}
                            >
                              {isViewerAdmin ? 'صلاحية كاملة' : `أقل من رتبتك (#${actorLevel})`}
                            </span>
                          </div>
                          <select
                            value={profileEditRole}
                            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setProfileEditRole(e.target.value)}
                            className={`w-full min-w-0 p-2.5 border-2 border-indigo-500 rounded-lg font-black text-xs outline-none focus:border-indigo-600 shadow-xs cursor-pointer truncate ${
                              curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                            } ${curTheme.fieldText || (isLightTheme ? 'text-slate-950' : 'text-slate-100')}`}
                          >
                            {[...rolesConfig]
                              .filter((r) => isViewerAdmin || r.level < actorLevel)
                              .sort((a, b) => b.level - a.level)
                              .map((r) => (
                                <option
                                  key={r.id}
                                  value={r.id}
                                  className={`${isLightTheme ? 'bg-white text-slate-950' : 'bg-slate-900 text-slate-100'} font-bold py-1`}
                                >
                                  {r.name} (#{r.level})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleAdminAction('updateRole', profileTargetUser.username, profileEditRole)}
                            className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-lg shadow-xs cursor-pointer"
                          >
                            ✔ حفظ الرتبة والترقية
                          </button>
                        </div>
                      )}

                      {canChangePassword && (
                        <div
                          className={`p-2.5 border rounded-xl space-y-1.5 shadow-xs w-full min-w-0 ${
                            isLightTheme ? 'bg-amber-50/90 border-amber-300' : 'bg-amber-950/40 border-amber-500/40'
                          }`}
                        >
                          <div className={`font-bold flex items-center justify-between text-xs ${isLightTheme ? 'text-amber-950' : 'text-amber-200'}`}>
                            <span className="flex items-center gap-1.5">
                              <Key className={`w-3.5 h-3.5 shrink-0 ${isLightTheme ? 'text-amber-700' : 'text-amber-400'}`} />
                              <span>تغيير كلمة المرور للعضو (عند النسيان):</span>
                            </span>
                          </div>
                          <div className="flex flex-wrap sm:flex-nowrap gap-1.5 items-center w-full min-w-0">
                            <input
                              type="text"
                              id={`admin_user_pass_${profileTargetUser.username}`}
                              value={adminPasswordInput}
                              onChange={(e) => setAdminPasswordInput(e.target.value)}
                              placeholder="كلمة المرور الجديدة..."
                              className={`flex-1 min-w-0 p-1.5 border rounded text-xs font-mono font-bold outline-none focus:border-amber-500 ${
                                curTheme.fieldBg || (isLightTheme ? 'bg-white' : 'bg-slate-900')
                              } ${curTheme.fieldText || (isLightTheme ? 'text-slate-900' : 'text-slate-100')} ${
                                isLightTheme ? 'border-amber-300' : 'border-amber-500/40'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const p = adminPasswordInput.trim();
                                if (!p || p.length < 6) {
                                  showToast('يجب أن تتكون كلمة المرور من 6 خانات على الأقل', 'error');
                                  return;
                                }
                                handleAdminAction('updatePassword', profileTargetUser.username, p);
                                showToast(`تم تغيير وتعيين كلمة المرور لـ [${profileTargetUser.username}] بنجاح 🔑`, 'success');
                                setAdminPasswordInput('');
                              }}
                              className="shrink-0 px-3 py-1.5 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-bold rounded text-xs cursor-pointer shadow-xs flex items-center gap-1"
                            >
                              <Key className="w-3 h-3" />
                              <span>تعيين 🔑</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {!hasAnyModPower && !isSelf && (
                  <div
                    className={`p-2.5 border rounded-lg text-[11px] leading-relaxed flex items-start gap-2 max-w-full ${
                      isLightTheme ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-slate-900/70 border-slate-800 text-slate-300'
                    }`}
                  >
                    <Lock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      الخصائص الإشرافية والإدارية (مثل الطرد والإسكات وتعديل البيانات) تُمنح حسب صلاحيات الرتب المعتمدة من قبل إدارة الدردشة.
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
