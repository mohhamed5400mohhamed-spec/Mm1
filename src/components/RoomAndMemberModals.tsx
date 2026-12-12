import React from 'react';
import type { Socket } from 'socket.io-client';
import {
  Activity,
  AlertTriangle,
  Bell,
  Camera,
  Download,
  Eye,
  Gift,
  LogOut,
  Palette,
  RotateCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Video,
  X,
  Zap
} from 'lucide-react';
import confetti from '../utils/confetti';
import type { ChatRoom, FilterAlertItem, ProfileVisitorRecord, User } from '../types/chat';
import { getThemeLuminance, resolveReadableStatusColor, type ThemeFullStyle } from '../constants/themeStyles';
import { DEFAULT_EMBLEMS, type EmblemItem, type EmblemsConfig } from '../utils/emblemsSystem';
import { optimizeCloudinaryImageUrl, normalizePlayableVideoUrl } from '../utils/mediaUrl';
import type { UploadImagePurpose } from '../utils/mediaCompressor';
import { generateDeviceFingerprint } from '../utils/countryDetect';
import { getCachedVersions } from '../utils/clientDeltaCache';
import { DEFAULT_AVATAR_SVG } from '../utils/avatarConstants';
import { AvatarWithFrame } from './AvatarWithFrame';
import { UnifiedRoomSettingsForm, type LiveRoomSettingsValues } from './UnifiedRoomSettingsForm';
import { useEscapeKey } from '../utils/useEscapeKey';

const falconIcon = DEFAULT_AVATAR_SVG;

export type FilterAlertRecord = FilterAlertItem;

export interface RoomSettingsFormState {
  name: string;
  desc: string;
  pinnedTopic: string;
  isChatLocked: boolean;
  slowModeSeconds: number;
  isVoiceLocked: boolean;
  showDeletedNotice?: boolean;
  password: string;
  isPasswordProtected?: boolean;
  clearPassword?: boolean;
  wallpaper: string;
  bannerUrl: string;
  welcomeMessage: string;
  welcomeEnabled: boolean;
  voiceLimit?: number;
  micMaxDurationSeconds?: number;
  maxMembers?: number;
}

export interface GiftReceivedInfo {
  fromUsername: string;
  fromAvatar?: string;
  giftTitle: string;
  giftUrl: string;
  giftMessage?: string;
}

export const FilterAlertsModal: React.FC<{
  onClose: () => void;
  filterAlertsList: FilterAlertRecord[];
  setFilterAlertsList: React.Dispatch<React.SetStateAction<FilterAlertRecord[]>>;
  setFilterAlertsCount: React.Dispatch<React.SetStateAction<number>>;
  socket: Socket | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ onClose, filterAlertsList, setFilterAlertsList, setFilterAlertsCount, socket, showToast }) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm animate-fade-in"
    dir="rtl"
  >
    <div className="bg-[#1a140f] border-2 border-amber-500/70 rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col shadow-2xl overflow-hidden text-right">
      <div className="p-3 bg-[#241a12] border-b border-[#3e2c1c] flex items-center justify-between text-amber-200">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-rose-600/30 text-rose-400 border border-rose-500/40 flex items-center justify-center">
            <Bell className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-white flex items-center gap-1.5">
              <span>تنبيهات الفلتر والكلمات المراقبة</span>
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-mono">
                {filterAlertsList.length}
              </span>
            </h3>
            <p className="text-[10px] text-amber-300/70">رصد تلقائي لأي رسائل تضمنت كلمات ممنوعة في الشات</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {filterAlertsList.length > 0 && (
            <button
              onClick={() => {
                socket?.emit('clearFilterAlerts');
                setFilterAlertsList([]);
                setFilterAlertsCount(0);
                showToast('تم مسح جميع تنبيهات الفلتر 🧹', 'info');
              }}
              className="px-2.5 py-1 bg-rose-600/80 hover:bg-rose-600 text-white text-[10px] font-bold rounded-lg cursor-pointer transition-colors"
            >
              مسح الكل
            </button>
          )}
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {filterAlertsList.length === 0 ? (
          <div className="text-center py-12 text-slate-400 space-y-2">
            <div className="text-3xl">🛡️✨</div>
            <div className="text-sm font-bold text-slate-300">سجل الفلتر نظيف تماماً!</div>
            <div className="text-xs text-slate-500">لم يتم التقاط أي كلمات مخالفة حالياً.</div>
          </div>
        ) : (
          filterAlertsList.map((alert, idx) => (
            <div key={alert.id || idx} className="p-3 bg-slate-900/95 border border-slate-700/80 rounded-xl space-y-2 shadow-sm">
              <div className="flex items-center justify-between text-xs gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img src={optimizeCloudinaryImageUrl(alert.avatarUrl, { isAvatar: true }) || alert.avatarUrl || falconIcon} alt="avatar" className="w-8 h-8 rounded-full object-cover border border-amber-500/60 shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-amber-300">{alert.username}</span>
                      {alert.flag && <span>{alert.flag}</span>}
                      <span className={`px-1.5 py-0.2 rounded text-[9px] font-black ${
                        alert.contextType === 'pm'
                          ? 'bg-purple-900/70 text-purple-200 border border-purple-500/40'
                          : alert.contextType === 'wall_post' || alert.contextType === 'wall_comment'
                          ? 'bg-blue-900/70 text-blue-200 border border-blue-500/40'
                          : 'bg-emerald-900/70 text-emerald-200 border border-emerald-500/40'
                      }`}>
                        {alert.contextType === 'pm' ? '💬 بالخاص' : alert.contextType === 'wall_post' ? '📰 منشور حائط' : alert.contextType === 'wall_comment' ? '💬 تعليق حائط' : '👥 بالغرفة'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1">
                      <span className="text-amber-200/80 font-semibold">
                        {alert.targetUser ? `أرسلت إلى: @${alert.targetUser}` : `المكان: ${alert.room}`}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-left shrink-0">
                  <span className="text-[10px] text-slate-400 font-mono bg-black/40 px-2 py-0.5 rounded border border-slate-800">
                    🕒 {alert.time}
                  </span>
                </div>
              </div>
              <div className="p-2.5 bg-black/60 rounded-lg text-slate-200 text-xs border border-rose-950/40 leading-relaxed font-medium">
                "{alert.fullMessage}"
              </div>
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[10px] text-rose-400 font-bold">الكلمات الملتقطة:</span>
                  {alert.matchedWords?.map((w: string, i: number) => (
                    <span key={i} className="px-1.5 py-0.2 bg-rose-500/20 text-rose-300 border border-rose-500/30 rounded text-[9px] font-bold">
                      {w}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      socket?.emit('adminAction', {
                        action: 'mute',
                        targetUsername: alert.username,
                        value: true,
                        reason: `فلتر الكلمات: ${alert.matchedWords?.join(', ')}`
                      });
                      showToast(`تم كتم [${alert.username}] بنجاح 🔇`, 'success');
                    }}
                    className="px-2 py-0.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-[10px] font-bold cursor-pointer"
                  >
                    كتم
                  </button>
                  <button
                    onClick={() => {
                      socket?.emit('adminAction', {
                        action: 'kick',
                        targetUsername: alert.username,
                        reason: `فلتر الكلمات: ${alert.matchedWords?.join(', ')}`
                      });
                      showToast(`تم طرد [${alert.username}] بنجاح 🚪`, 'info');
                    }}
                    className="px-2 py-0.5 bg-rose-600 hover:bg-rose-500 text-white rounded text-[10px] font-bold cursor-pointer"
                  >
                    طرد
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  </div>
  );
};

export const InRoomSettingsModal: React.FC<{
  onClose: () => void;
  currentUser: User;
  roomsList: ChatRoom[];
  roomSettings: LiveRoomSettingsValues;
  pinnedTopic: string;
  userCanManageRoomSettings: boolean;
  userCanEditRoomBanner: boolean;
  canLockChat?: boolean;
  canLockVoice?: boolean;
  canSetSlowMode?: boolean;
  socket: Socket | null;
  setPinnedTopic: (v: string) => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  onClose,
  currentUser,
  roomsList,
  roomSettings,
  pinnedTopic,
  userCanManageRoomSettings,
  userCanEditRoomBanner,
  canLockChat = false,
  canLockVoice = false,
  canSetSlowMode = false,
  socket,
  setPinnedTopic,
  showToast
}) => {
  useEscapeKey(true, onClose);
  const roomName = currentUser?.room || 'الغرفة العامة';
  const currentRoomObj: ChatRoom =
    roomsList.find((r) => r.name === roomName || r.id === roomName) || {
      id: roomName,
      name: roomName,
      desc: '',
      isPasswordProtected: false,
      voiceLimit: 5,
      activeVoiceCount: 0
    };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9985] flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm animate-fade-in"
      dir="rtl"
    >
      <div className="bg-[#1a140f] border-2 border-amber-500/70 rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-right">
        <div className="p-3 bg-[#241a12] border-b border-[#3e2c1c] flex items-center justify-between text-amber-200">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white">إعدادات الغرفة: [{currentUser?.room}]</h3>
              <p className="text-[10px] text-amber-300/70">تعديل كافة خيارات الغرفة وتطبيقها فوراً</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 text-xs">
          <UnifiedRoomSettingsForm
            mode="edit"
            variant="dark"
            room={currentRoomObj}
            includeLiveControls={true}
            liveRoomSettings={{
              ...roomSettings,
              pinnedTopic: pinnedTopic || roomSettings?.pinnedTopic || ''
            }}
            canManageRoomSettings={userCanManageRoomSettings}
            canEditRoomBanner={userCanEditRoomBanner}
            canLockChat={canLockChat}
            canLockVoice={canLockVoice}
            canSetSlowMode={canSetSlowMode}
            removePasswordTestId="inroom-remove-room-password-btn"
            submitLabel="حفظ وتطبيق إعدادات الغرفة الآن 💾"
            onRemovePassword={(roomId) => {
              socket?.emit('updateRoomDetails', {
                roomId,
                isPasswordProtected: false,
                password: ''
              });
              showToast('تمت إزالة كلمة مرور الغرفة وأصبحت مفتوحة للجميع 🔓', 'success');
            }}
            onUpdateSubmit={(payload) => {
              socket?.emit('updateRoomDetails', payload);
              if (userCanManageRoomSettings && payload.pinnedTopic !== undefined) {
                setPinnedTopic(payload.pinnedTopic);
              }
              onClose();
              showToast('تم حفظ وتطبيق إعدادات الغرفة وبنرها بنجاح 💾⚙️', 'success');
            }}
            showToast={showToast}
          />
        </div>
      </div>
    </div>
  );
};

export const ProfileVisitorsModal: React.FC<{
  onClose: () => void;
  curTheme: ThemeFullStyle;
  profileVisitorsList: ProfileVisitorRecord[];
  allConnectedUsers: User[];
  rosterUsers: User[];
  bannersReady: boolean;
  getUserBanner: (username: string, fallback?: string) => string | undefined;
  getUserDisplayName: (username: string, displayName?: string) => string;
  openUserProfile: (u: User) => void;
  onOpenPm: (u: User) => void;
  socket: Socket | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  onClose,
  curTheme,
  profileVisitorsList,
  allConnectedUsers,
  rosterUsers,
  bannersReady,
  getUserBanner,
  getUserDisplayName,
  openUserProfile,
  onOpenPm,
  socket,
  showToast
}) => {
  const isLight = getThemeLuminance(curTheme) > 0.45;
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/85 flex items-center justify-center p-3 backdrop-blur-md animate-in fade-in"
    dir="rtl"
  >
    <div className={`w-full max-w-sm ${curTheme.drawerBg} border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 ${isLight ? 'text-slate-900' : 'text-slate-100'}`}>
      <div className={`p-3.5 ${curTheme.drawerHeaderBg || curTheme.headerBg} border-b ${curTheme.headerBorder} flex items-center justify-between`}>
        <div className="flex items-center gap-2">
          <div className={`w-8 h-8 rounded-full flex items-center justify-center border ${isLight ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-amber-500/20 text-amber-400 border-amber-400/30'}`}>
            <Eye className="w-4 h-4" />
          </div>
          <div>
            <h3 className={`font-black text-sm flex items-center gap-1.5 ${isLight ? 'text-amber-800' : 'text-amber-300'}`}>
              <span>زوار ملفي الشخصي 👁️</span>
              <span className="px-2 py-0.2 rounded-full bg-amber-500 text-slate-950 text-[10px] font-mono font-black">
                {profileVisitorsList.length}
              </span>
            </h3>
            <p className={`text-[10px] ${isLight ? 'text-slate-600' : 'text-amber-200/70'}`}>من نقر على صورتك وتصفح بروفايلك وعدد المرات</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-lg bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className={`flex-1 overflow-y-auto p-3 space-y-2 divide-y ${isLight ? 'divide-slate-200/70' : 'divide-slate-800/40'}`}>
        {profileVisitorsList.length === 0 ? (
          <div className={`py-10 text-center flex flex-col items-center justify-center gap-3 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
            <div className={`w-14 h-14 rounded-full border flex items-center justify-center ${isLight ? 'bg-amber-100 border-amber-300 text-amber-700' : 'bg-amber-500/10 border-amber-500/20 text-amber-400'}`}>
              <Eye className="w-7 h-7" />
            </div>
            <p className={`text-xs font-bold ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>لا يوجد زوار لملفك الشخصي حتى الآن</p>
            <p className={`text-[11px] max-w-[220px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              عندما ينقر أي عضو على صورتك الشخصية لعرض ملفك سيظهر هنا فوراً مع عدد مرات الزيارة!
            </p>
          </div>
        ) : (
          profileVisitorsList.map((v, i) => {
            const visitorUser =
              allConnectedUsers.find((u) => u.username.toLowerCase() === v.username.toLowerCase()) ||
              rosterUsers.find((u) => u.username.toLowerCase() === v.username.toLowerCase());
            return (
              <div
                key={v.username + '-' + i}
                className={`pt-2 first:pt-0 p-2.5 rounded-xl ${curTheme.cardBg} border ${curTheme.cardBorder} flex items-center justify-between gap-2 transition-all hover:border-amber-400/60`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={optimizeCloudinaryImageUrl(v.avatarUrl, { isAvatar: true }) || v.avatarUrl || falconIcon}
                    alt={v.username}
                    onClick={() => {
                      if (visitorUser) {
                        openUserProfile(visitorUser);
                        onClose();
                      }
                    }}
                    className="w-11 h-11 rounded-xl object-cover border-2 border-amber-500/50 shadow-md cursor-pointer hover:opacity-85 flex-shrink-0"
                  />
                  <div className="min-w-0">
                    <div className={`font-black text-xs flex items-center gap-1.5 truncate ${isLight ? 'text-slate-900' : 'text-amber-200'}`}>
                      {(() => {
                        const banner = bannersReady ? getUserBanner(v.username, v.nameBannerUrl) : undefined;
                        if (banner) {
                          return (
                            <img
                              src={optimizeCloudinaryImageUrl(banner, { maxWidth: 150, quality: 'low' }) || banner}
                              alt={v.username}
                              title={v.username}
                              onClick={() => {
                                if (visitorUser) {
                                  openUserProfile(visitorUser);
                                  onClose();
                                }
                              }}
                              className="h-5 max-h-[24px] max-w-[140px] object-contain rounded inline-block cursor-pointer hover:opacity-90"
                            />
                          );
                        }
                        return <span>{getUserDisplayName(v.username, v.displayName)}</span>;
                      })()}
                      {v.flag && <span className="text-sm">{v.flag}</span>}
                    </div>
                    <div className={`text-[10px] flex items-center gap-1 mt-0.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                      <span>آخر زيارة:</span>
                      <span className={`font-mono ${isLight ? 'text-amber-700 font-bold' : 'text-amber-400'}`}>
                        {v.lastVisitTime ? new Date(v.lastVisitTime).toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }) : 'مؤخراً'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                  <span className="px-2.5 py-1 rounded-full bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-black text-xs font-mono shadow-xs flex items-center gap-1">
                    <span>👁️</span>
                    <span>{v.visitCount || 1} مرات</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (visitorUser) {
                          openUserProfile(visitorUser);
                          onClose();
                        } else {
                          showToast(`العضو [${v.username}] غير متصل حالياً`, 'info');
                        }
                      }}
                      className={`px-2 py-0.5 border rounded text-[10px] font-bold cursor-pointer transition-colors ${
                        isLight
                          ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300'
                          : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/40'
                      }`}
                    >
                      الملف
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (visitorUser) {
                          onOpenPm(visitorUser);
                          onClose();
                        } else {
                          showToast(`العضو [${v.username}] غير متصل حالياً للمحادثة الخاصة`, 'info');
                        }
                      }}
                      className={`px-2 py-0.5 border rounded text-[10px] font-bold cursor-pointer transition-colors ${
                        isLight
                          ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border-emerald-300'
                          : 'bg-emerald-600/30 hover:bg-emerald-600/40 text-emerald-300 border-emerald-500/40'
                      }`}
                    >
                      خاص
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className={`p-2.5 ${curTheme.drawerHeaderBg || curTheme.headerBg} border-t ${curTheme.headerBorder} flex items-center justify-between text-xs`}>
        <button
          type="button"
          onClick={() => {
            socket?.emit('getProfileVisitors');
            showToast('تم تحديث قائمة زوار الملف الشخصي 🔄', 'info');
          }}
          className={`px-3 py-1.5 border rounded-lg font-bold flex items-center gap-1 cursor-pointer transition-colors ${
            isLight
              ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300'
              : 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border-amber-500/40'
          }`}
        >
          <RotateCw className="w-3.5 h-3.5" />
          <span>تحديث</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className={`px-4 py-1.5 rounded-lg font-bold cursor-pointer transition-colors ${
            isLight ? 'bg-slate-200 hover:bg-slate-300 text-slate-900' : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          إغلاق
        </button>
      </div>
    </div>
  </div>
  );
};

export const StartLiveConfirmModal: React.FC<{
  onClose: () => void;
  curTheme: ThemeFullStyle;
  currentRoom?: string;
  liveFacingMode: 'user' | 'environment';
  setLiveFacingMode: (v: 'user' | 'environment') => void;
  handleStartLiveBroadcast: () => void;
}> = ({ onClose, curTheme, currentRoom, liveFacingMode, setLiveFacingMode, handleStartLiveBroadcast }) => {
  const isLight = getThemeLuminance(curTheme) > 0.45;
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/85 flex items-center justify-center p-3 backdrop-blur-md animate-in fade-in"
    dir="rtl"
  >
    <div className={`w-full max-w-sm ${curTheme.drawerBg} border-2 border-red-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 ${isLight ? 'text-slate-900' : 'text-slate-100'}`}>
      <div className="p-3.5 bg-gradient-to-r from-red-700 via-rose-700 to-red-800 text-white flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
            <Video className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="font-black text-sm text-white flex items-center gap-1.5">
              <span>بدء بث مباشر (LIVE) 🔴</span>
            </h3>
            <p className="text-[10px] text-rose-100/80">فيديو وصوت حقيقي لجميع أعضاء الغرفة</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-lg bg-black/30 hover:bg-black/50 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-3.5 text-xs">
        <div className={`p-3 border rounded-xl space-y-1.5 ${isLight ? 'bg-red-50 border-red-200' : 'bg-red-950/40 border-red-500/40'}`}>
          <div className={`font-bold flex items-center gap-1.5 ${isLight ? 'text-red-800' : 'text-red-200'}`}>
            <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
            <span>الغرفة المستهدفة: [{currentRoom || 'الغرفة العامة'}]</span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
            سيتم فتح الكاميرا والمايكروفون لبث الفيديو بجودة عالية لجميع المتواجدين في الغرفة، مع إمكانية التفاعل بالرموز التعبيرية والتعليقات الحية!
          </p>
        </div>

        <div className="space-y-1.5">
          <label className={`text-[11px] font-bold block ${isLight ? 'text-amber-800' : 'text-amber-200'}`}>اختيار الكاميرا:</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setLiveFacingMode('user')}
              className={`p-2.5 rounded-xl border flex items-center justify-center gap-1.5 font-bold cursor-pointer transition-all ${
                liveFacingMode === 'user'
                  ? 'bg-red-600 text-white border-red-400 shadow-md ring-2 ring-red-400/50'
                  : isLight
                  ? 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Camera className="w-4 h-4" />
              <span>كاميرا أمامية 🤳</span>
            </button>
            <button
              type="button"
              onClick={() => setLiveFacingMode('environment')}
              className={`p-2.5 rounded-xl border flex items-center justify-center gap-1.5 font-bold cursor-pointer transition-all ${
                liveFacingMode === 'environment'
                  ? 'bg-red-600 text-white border-red-400 shadow-md ring-2 ring-red-400/50'
                  : isLight
                  ? 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Camera className="w-4 h-4" />
              <span>كاميرا خلفية 📸</span>
            </button>
          </div>
        </div>

        <div className="pt-2 space-y-2">
          <button
            type="button"
            onClick={handleStartLiveBroadcast}
            className="w-full py-3 bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:to-rose-600 text-white font-black rounded-xl shadow-lg cursor-pointer transition-all flex items-center justify-center gap-2 text-sm active:scale-[0.98]"
          >
            <Video className="w-4 h-4" />
            <span>ابدأ البث المباشر الآن 🔴</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`w-full py-2 font-bold rounded-xl cursor-pointer transition-colors text-xs ${
              isLight ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
            }`}
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  </div>
  );
};

export const BannerPickerModal: React.FC<{
  onClose: () => void;
  curTheme: ThemeFullStyle;
  targetUser: User;
  setBannerPickerTargetUser: React.Dispatch<React.SetStateAction<User | null>>;
  setProfileTargetUser: React.Dispatch<React.SetStateAction<User | null>>;
  emblemsConfig: EmblemsConfig;
  customBannerUrlInput: string;
  setCustomBannerUrlInput: (v: string) => void;
  handleFileUpload: (
    e: React.ChangeEvent<HTMLInputElement>,
    cb: (url: string) => void,
    options?: { purpose?: UploadImagePurpose }
  ) => void;
  socket: Socket | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  onClose,
  curTheme,
  targetUser,
  setBannerPickerTargetUser,
  setProfileTargetUser,
  emblemsConfig,
  customBannerUrlInput,
  setCustomBannerUrlInput,
  handleFileUpload,
  socket,
  showToast
}) => {
  const isLight = getThemeLuminance(curTheme) > 0.45;
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/85 flex items-center justify-center p-3 sm:p-4 backdrop-blur-md animate-in fade-in"
    dir="rtl"
  >
    <div className={`w-full max-w-lg ${curTheme.drawerBg} border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 ${isLight ? 'text-slate-900' : 'text-slate-100'} text-right`}>
      <div className="p-3.5 bg-gradient-to-r from-purple-900 via-slate-900 to-amber-900 border-b border-amber-500/40 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/40 flex items-center justify-center">
            <Palette className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <h3 className="font-black text-sm text-amber-200 flex items-center gap-1.5">
              <span>تعيين وتثبيت البنر / السوابر المصور للعضو 🎨</span>
            </h3>
            <p className="text-[10px] text-slate-300">
              استبدال الاسم النصي لـ [{targetUser.username}] بلقب مصور مخصص (500x50 PNG/GIF)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-lg bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className={`p-3.5 border-b space-y-2 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-slate-950/60 border-slate-800'}`}>
        <div className="flex items-center justify-between text-xs">
          <span className={`font-bold ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>البنر المثبت حالياً للعضو:</span>
          {targetUser.nameBannerUrl ? (
            <button
              type="button"
              onClick={() => {
                socket?.emit('assignMemberBanner', {
                  username: targetUser.username,
                  bannerUrl: undefined
                });
                setBannerPickerTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: undefined } : null));
                setProfileTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: undefined } : null));
                showToast(`تمت إزالة البنر المصور لـ [${targetUser.username}] والعودة للاسم النصي ✕`, 'info');
              }}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                isLight
                  ? 'bg-rose-100 hover:bg-rose-200 text-rose-800 border-rose-300'
                  : 'bg-rose-900/60 hover:bg-rose-800 text-rose-200 border-rose-500/50'
              }`}
            >
              إزالة البنر والعودة للاسم النصي ✕
            </button>
          ) : (
            <span className={`text-[11px] font-medium ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>اسم نصي عادي (لا يوجد بنر)</span>
          )}
        </div>
        {targetUser.nameBannerUrl?.trim() && (
          <div className="p-2 bg-slate-900/90 rounded-xl border border-amber-500/30 flex items-center justify-center">
            <img
              src={optimizeCloudinaryImageUrl(targetUser.nameBannerUrl.trim(), { maxWidth: 180, quality: 'low' }) || targetUser.nameBannerUrl.trim()}
              alt="البنر المثبت"
              className="max-h-12 w-auto max-w-full object-contain rounded drop-shadow-md"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className={`font-bold text-xs ${isLight ? 'text-amber-800' : 'text-amber-300'}`}>
            اختر من قائمة البنرات المرفوعة مسبقاً ({emblemsConfig.items.filter((i) => i.type === 'banner').length}):
          </span>
          <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>مقاس قياسي 500x50</span>
        </div>

        {emblemsConfig.items.filter((i) => i.type === 'banner').length === 0 ? (
          <div className={`py-8 text-center space-y-2 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
            <p className="text-xs">لا توجد بنرات مرفوعة حالياً في النظام.</p>
            <p className="text-[11px] text-slate-500">
              يمكنك رفع بنرات جديدة من تبويب (الرموز) في لوحة التحكم الإدارية.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {emblemsConfig.items
              .filter((item) => item.type === 'banner')
              .map((banner) => {
                const isCurrentlySelected = targetUser.nameBannerUrl === banner.imageUrl;
                return (
                  <div
                    key={banner.id}
                    className={`p-2.5 rounded-xl border transition-all ${
                      isCurrentlySelected
                        ? isLight
                          ? 'bg-amber-50 border-amber-500 shadow-md ring-1 ring-amber-400'
                          : 'bg-amber-950/40 border-amber-400 shadow-md ring-1 ring-amber-400'
                        : isLight
                        ? 'bg-slate-50 border-slate-200 hover:border-amber-400 hover:bg-amber-50/40'
                        : 'bg-slate-900/80 border-slate-800 hover:border-amber-500/50 hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className={`font-bold text-xs truncate max-w-[250px] ${isLight ? 'text-slate-900' : 'text-amber-200'}`}>
                        {banner.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          socket?.emit('assignMemberBanner', {
                            username: targetUser.username,
                            bannerUrl: banner.imageUrl
                          });
                          setBannerPickerTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: banner.imageUrl } : null));
                          setProfileTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: banner.imageUrl } : null));
                          onClose();
                          showToast(`تم تثبيت البنر [${banner.title}] لـ [${targetUser.username}] بنجاح 🌟`, 'success');
                        }}
                        className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          isCurrentlySelected
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'bg-amber-500 hover:bg-amber-400 text-black shadow'
                        }`}
                      >
                        {isCurrentlySelected ? 'مثبت حالياً ✔️' : 'تثبيت كاسم العضو 📌'}
                      </button>
                    </div>
                    <div className="w-full h-11 bg-slate-900/90 rounded-lg p-1 flex items-center justify-center border border-slate-700/60 overflow-hidden">
                      {banner.imageUrl?.trim() && (
                        <img
                          src={optimizeCloudinaryImageUrl(banner.imageUrl.trim(), { maxWidth: 180, quality: 'low' }) || banner.imageUrl.trim()}
                          alt={banner.title}
                          className="h-full w-auto max-w-full object-contain"
                          loading="lazy"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        <div className={`pt-2 border-t space-y-2 ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
          <label className={`text-[11px] font-bold block ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
            أو رفع وتثبيت بنر خاص مباشرة (PNG / GIF مقاس 500x50):
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="رابط صورة البنر أو GIF مباشرة..."
              value={customBannerUrlInput}
              onChange={(e) => setCustomBannerUrlInput(e.target.value)}
              className={`flex-1 p-2 rounded-xl border text-xs outline-none focus:border-amber-500 font-mono ${
                isLight ? 'bg-white border-slate-300 text-slate-900 placeholder-slate-400' : 'bg-slate-900 border-slate-700 text-white'
              }`}
            />
            <label className={`px-3 py-2 border rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 ${
              isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-amber-800' : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-300'
            }`}>
              <Download className="w-3.5 h-3.5" />
              <span>رفع 📁</span>
              <input
                type="file"
                accept="image/png,image/gif,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  handleFileUpload(e, (dataUrl) => {
                    setCustomBannerUrlInput(dataUrl);
                    showToast('تم تحميل الصورة بنجاح! انقر تثبيت لحفظها', 'info');
                  }, { purpose: 'banner' });
                }}
              />
            </label>
            <button
              type="button"
              disabled={!customBannerUrlInput.trim()}
              onClick={() => {
                if (!customBannerUrlInput.trim()) return;
                socket?.emit('assignMemberBanner', {
                  username: targetUser.username,
                  bannerUrl: customBannerUrlInput.trim()
                });
                setBannerPickerTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: customBannerUrlInput.trim() } : null));
                setProfileTargetUser((prev) => (prev ? { ...prev, nameBannerUrl: customBannerUrlInput.trim() } : null));
                onClose();
                showToast(`تم تثبيت البنر المخصص لـ [${targetUser.username}] بنجاح 🌟`, 'success');
              }}
              className="px-4 py-2 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 disabled:opacity-40 text-black font-black rounded-xl text-xs cursor-pointer shadow-md shrink-0"
            >
              تثبيت ✔️
            </button>
          </div>
        </div>
      </div>

      <div className={`p-3 border-t flex justify-end ${isLight ? 'bg-slate-100 border-slate-200' : 'bg-slate-950/80 border-slate-800'}`}>
        <button
          type="button"
          onClick={onClose}
          className={`px-5 py-2 rounded-xl font-bold text-xs cursor-pointer ${
            isLight ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
          }`}
        >
          إغلاق
        </button>
      </div>
    </div>
  </div>
  );
};

export const GiftSelectionModal: React.FC<{
  onClose: () => void;
  curTheme: ThemeFullStyle;
  giftModalTarget: User;
  emblemsConfig: EmblemsConfig;
  selectedGiftId: string;
  setSelectedGiftId: (v: string) => void;
  giftDedicationMessage: string;
  setGiftDedicationMessage: (v: string) => void;
  socket: Socket | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({
  onClose,
  curTheme,
  giftModalTarget,
  emblemsConfig,
  selectedGiftId,
  setSelectedGiftId,
  giftDedicationMessage,
  setGiftDedicationMessage,
  socket,
  showToast
}) => {
  const isLight = getThemeLuminance(curTheme) > 0.45;
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] bg-black/85 flex items-center justify-center p-3 sm:p-4 backdrop-blur-md animate-in fade-in"
    dir="rtl"
  >
    <div className={`w-full max-w-lg ${curTheme.drawerBg || 'bg-slate-900'} border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 ${isLight ? 'text-slate-900' : 'text-slate-100'} text-right`}>
      <div className="p-3.5 bg-gradient-to-r from-amber-600 via-rose-600 to-amber-700 border-b border-amber-400/40 flex items-center justify-between shadow-md">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-white/20 text-amber-200 border border-white/30 flex items-center justify-center shrink-0 shadow-xs">
            <Gift className="w-6 h-6 text-yellow-300" />
          </div>
          <div>
            <h3 className="font-black text-sm sm:text-base text-white flex items-center gap-1.5">
              <span>إهداء هدية تكريمية فاخرة 🎁✨</span>
            </h3>
            <p className="text-[11px] text-amber-100 font-medium">
              إلى صاحب الحساب المحترم: <strong className="text-yellow-300">[{giftModalTarget.username}]</strong>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 rounded-lg bg-black/40 hover:bg-black/60 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>
      </div>

      <div className="p-3 sm:p-4 overflow-y-auto modal-scroll-container space-y-3.5 flex-1">
        <div className={`p-2.5 border rounded-xl text-xs flex items-start gap-2 ${
          isLight ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-400/30 text-amber-200'
        }`}>
          <Sparkles className={`w-4 h-4 shrink-0 mt-0.5 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
          <div>
            عند إرسال الهدية، ستظهر فوراً كمرافقة لاسم العضو بجانب صورته الشخصية في جميع أرجاء الشات (الرسائل، قائمة المتواجدين، المايك، البروفايل) وستصله في تنبيه خاص.
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <label className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-amber-800' : 'text-amber-300'}`}>
              <span>اختر الهدية من قائمة الرموز التكريمية:</span>
            </label>
            <span className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>(تدار الأيقونات من لوحة التحكم - الرموز)</span>
          </div>

          {(() => {
            const customGifts = emblemsConfig.items.filter((i) => i.type === 'gift');
            const defaultGifts = DEFAULT_EMBLEMS.filter((i) => i.type === 'gift');
            const allGiftsMap = new Map<string, EmblemItem>();
            [...customGifts, ...defaultGifts].forEach((g) => {
              if (!allGiftsMap.has(g.id)) allGiftsMap.set(g.id, g);
            });
            const availableGifts = Array.from(allGiftsMap.values());

            if (availableGifts.length === 0) {
              return (
                <div className={`p-6 text-center text-xs rounded-xl border ${
                  isLight ? 'text-slate-600 bg-slate-100 border-slate-200' : 'text-slate-400 bg-black/30 border-slate-800'
                }`}>
                  لا توجد هدايا متاحة حالياً. يمكنك رفع وإضافة رموز هدايا جديدة من لوحة التحكم.
                </div>
              );
            }

            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {availableGifts.map((gift) => {
                  const isSelected = selectedGiftId === gift.id || (!selectedGiftId && gift === availableGifts[0]);
                  return (
                    <div
                      key={gift.id}
                      onClick={() => setSelectedGiftId(gift.id)}
                      className={`p-2.5 rounded-xl border-2 flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-200 relative group ${
                        isSelected
                          ? isLight
                            ? 'bg-gradient-to-b from-amber-100 to-yellow-50 border-amber-500 ring-2 ring-amber-400/50 shadow-lg scale-102'
                            : 'bg-gradient-to-b from-amber-500/25 to-yellow-500/10 border-amber-400 ring-2 ring-amber-400/50 shadow-lg scale-102'
                          : isLight
                          ? 'bg-slate-50 border-slate-200 hover:border-amber-400 hover:bg-amber-50/40'
                          : 'bg-black/30 border-slate-700/80 hover:border-slate-500 hover:bg-black/50'
                      }`}
                    >
                      <div className="relative w-12 h-12 flex items-center justify-center my-1">
                        {gift.imageUrl?.trim() && (
                          <img
                            src={optimizeCloudinaryImageUrl(gift.imageUrl.trim(), { maxWidth: 64, quality: 'low' }) || gift.imageUrl.trim()}
                            alt={gift.title}
                            className={`w-11 h-11 object-contain drop-shadow-md transition-transform duration-200 group-hover:scale-110 ${
                              isSelected ? 'scale-110' : ''
                            }`}
                          />
                        )}
                        {isSelected && (
                          <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center text-[10px] font-black shadow-xs">
                            ✓
                          </span>
                        )}
                      </div>
                      <span className={`text-[11px] font-bold line-clamp-1 mt-1 ${
                        isSelected
                          ? isLight ? 'text-amber-900 font-black' : 'text-amber-200 font-black'
                          : isLight ? 'text-slate-800' : 'text-slate-300'
                      }`}>
                        {gift.title}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>

        <div className="space-y-1.5 pt-1">
          <label className={`text-xs font-bold block ${isLight ? 'text-slate-800' : 'text-slate-300'}`}>
            💌 كلمة أو إهداء لطيف مع الهدية:
          </label>
          <input
            type="text"
            value={giftDedicationMessage}
            onChange={(e) => setGiftDedicationMessage(e.target.value)}
            placeholder="اكتب عبارة إهداء خاصة تظهر للجميع..."
            maxLength={100}
            className={`w-full p-2.5 rounded-xl border text-xs outline-none focus:border-amber-400 ${
              isLight ? 'bg-white border-slate-300 text-slate-900 placeholder-slate-400' : 'bg-slate-950 border-slate-700 text-white'
            }`}
          />
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            {[
              'مع أطيب التحيات وخالص التقدير 🌹',
              'ألف مبروك التميز والتألق 🌟',
              'تستاهل كل خير وتقدير يا غالي 👑',
              'هدية متواضعة من القلب 💎',
              'صداقة دائمة ومحبة متبادلة ✨'
            ].map((preset, pIdx) => (
              <button
                key={pIdx}
                type="button"
                onClick={() => setGiftDedicationMessage(preset)}
                className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                  isLight
                    ? 'bg-slate-100 hover:bg-amber-100 hover:text-amber-900 text-slate-700 border-slate-300'
                    : 'bg-slate-800 hover:bg-amber-600/30 hover:text-amber-300 text-slate-300 border-slate-700'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`p-3 border-t flex items-center justify-between gap-2 ${
        isLight ? 'bg-slate-100 border-slate-200' : 'bg-slate-950/90 border-slate-800'
      }`}>
        <button
          type="button"
          onClick={onClose}
          className={`px-4 py-2 rounded-xl font-bold text-xs cursor-pointer ${
            isLight ? 'bg-slate-200 hover:bg-slate-300 text-slate-800' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          إلغاء ✖
        </button>

        <button
          type="button"
          onClick={() => {
            const customGifts = emblemsConfig.items.filter((i) => i.type === 'gift');
            const defaultGifts = DEFAULT_EMBLEMS.filter((i) => i.type === 'gift');
            const allGifts = [...customGifts, ...defaultGifts];
            const chosen = allGifts.find((g) => g.id === selectedGiftId) || allGifts[0];

            if (!chosen) {
              showToast('يرجى اختيار هدية من القائمة أولاً', 'error');
              return;
            }
            if (!socket?.connected) {
              showToast('يرجى الاتصال بالخادم أولاً لإرسال الهدايا', 'error');
              return;
            }

            socket.emit('sendMemberGift', {
              targetUsername: giftModalTarget.username,
              giftUrl: chosen.imageUrl,
              giftTitle: chosen.title,
              giftMessage: giftDedicationMessage.trim()
            });

            try {
              confetti({
                particleCount: 60,
                spread: 70,
                origin: { y: 0.6 }
              });
            } catch {}

            onClose();
          }}
          className="px-6 py-2.5 bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:opacity-95 active:scale-95 text-slate-950 font-black rounded-xl text-xs sm:text-sm shadow-md flex items-center gap-2 cursor-pointer transition-all"
        >
          <Gift className="w-4 h-4 fill-slate-950" />
          <span>إرسال وتثبيت الهدية الآن 🎁</span>
        </button>
      </div>
    </div>
  </div>
  );
};

export const GiftReceivedModal: React.FC<{
  giftReceivedAlert: GiftReceivedInfo;
  onClose: () => void;
}> = ({ giftReceivedAlert, onClose }) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9990] bg-black/85 flex items-center justify-center p-4 backdrop-blur-md animate-in fade-in"
    dir="rtl"
  >
    <div className="w-full max-w-sm bg-gradient-to-b from-slate-900 via-slate-900 to-[#1e130c] border-2 border-amber-400 rounded-2xl shadow-2xl overflow-hidden p-5 text-center text-slate-100 relative animate-in zoom-in-95 space-y-4">
      <div className="w-16 h-16 mx-auto rounded-full bg-gradient-to-tr from-amber-500 to-yellow-300 p-1 shadow-lg shadow-amber-500/30 flex items-center justify-center">
        <div className="w-full h-full rounded-full bg-slate-950 flex items-center justify-center">
          {giftReceivedAlert.giftUrl?.trim() && (
            <img
              src={optimizeCloudinaryImageUrl(giftReceivedAlert.giftUrl.trim(), { maxWidth: 64, quality: 'low' }) || giftReceivedAlert.giftUrl.trim()}
              alt={giftReceivedAlert.giftTitle}
              className="w-10 h-10 object-contain drop-shadow-md animate-bounce duration-1000"
            />
          )}
        </div>
      </div>

      <div>
        <span className="text-[11px] font-black text-amber-400 uppercase tracking-widest block mb-1">
          🎉 مبارك! لقد استلمت هدية جديدة 🎉
        </span>
        <h3 className="text-lg font-black text-white">{giftReceivedAlert.giftTitle}</h3>
        <p className="text-xs text-slate-300 mt-1">
          أهداها لك صاحب الحساب المحترم: <strong className="text-amber-300 font-black">[{giftReceivedAlert.fromUsername}]</strong>
        </p>
      </div>

      {giftReceivedAlert.giftMessage && (
        <div className="p-3 rounded-xl bg-white/5 border border-amber-400/30 text-xs italic text-amber-100 font-medium">
          💌 "{giftReceivedAlert.giftMessage}"
        </div>
      )}

      <div className="p-2.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-[11px] text-emerald-300 font-bold">
        ✓ تم تثبيت هذه الهدية فوراً كمرافقة لاسمك بجانب صورتك الشخصية في جميع أرجاء الشات ✨
      </div>

      <button
        type="button"
        onClick={onClose}
        className="w-full py-2.5 bg-gradient-to-r from-amber-500 to-yellow-400 hover:from-amber-400 hover:to-yellow-300 text-slate-950 font-black rounded-xl text-sm shadow-md cursor-pointer transition-all active:scale-95"
      >
        شكراً جزيلاً 💖 (إغلاق)
      </button>
    </div>
  </div>
  );
};

export const StoryCreationModal: React.FC<{
  storyMediaUrl: string;
  storyMediaType: 'image' | 'video';
  storyCaption: string;
  setStoryCaption: (v: string) => void;
  onCancel: () => void;
  onPublish: () => void;
}> = ({ storyMediaUrl, storyMediaType, storyCaption, setStoryCaption, onCancel, onPublish }) => {
  useEscapeKey(true, onCancel);
  return (
  <div className="fixed inset-0 z-[9990] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 text-right">
    <div className="bg-slate-900 border border-amber-500/60 rounded-2xl max-w-sm w-full p-4 space-y-3 shadow-2xl text-white animate-in zoom-in-95 duration-150">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
        <div className="font-bold text-sm text-amber-300 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <span>نشر خاطرة / حالة جديدة (24 ساعة)</span>
        </div>
        <button type="button" onClick={onCancel} className="text-slate-400 hover:text-white p-1">
          <X className="w-4 h-4" />
        </button>
      </div>

      {storyMediaUrl?.trim() && (
        <div className="rounded-xl overflow-hidden bg-black max-h-[45vh] flex items-center justify-center border border-slate-800">
          {storyMediaType === 'video' ? (
            <video src={normalizePlayableVideoUrl(storyMediaUrl.trim()) || storyMediaUrl.trim()} controls autoPlay muted playsInline preload="metadata" className="max-h-[45vh] w-full object-contain" />
          ) : (
            <img src={optimizeCloudinaryImageUrl(storyMediaUrl.trim(), { maxWidth: 300, quality: 'low' }) || storyMediaUrl.trim()} alt="معاينة الخاطرة" className="max-h-[45vh] w-full object-contain" />
          )}
        </div>
      )}

      <div className="space-y-1">
        <label className="text-xs text-amber-200/90 font-bold block">اكتب خاطرة أو وصفاً مع الحالة (اختياري):</label>
        <textarea
          rows={2}
          value={storyCaption}
          onChange={(e) => setStoryCaption(e.target.value)}
          placeholder="...ماذا يدور في خاطرك اليوم؟"
          className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 outline-none focus:border-amber-500 resize-none font-medium"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-800">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
        >
          إلغاء
        </button>
        <button
          type="button"
          onClick={onPublish}
          className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-slate-950 text-xs font-black shadow-lg cursor-pointer flex items-center gap-1.5"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>نشر الخاطرة الآن ✨</span>
        </button>
      </div>
    </div>
  </div>
  );
};

export const ConnectionDetailsModal: React.FC<{
  onClose: () => void;
  connectionState: 'connected' | 'reconnecting' | 'disconnected';
  pingLatency: number | null;
  currentUser: User;
  socket: Socket | null;
  onExitChat: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ onClose, connectionState, pingLatency, currentUser, socket, onExitChat, showToast }) => {
  useEscapeKey(true, onClose);
  return (
  <div
    onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
    className="fixed inset-0 z-[9985] flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm animate-fade-in"
    dir="rtl"
  >
    <div className="bg-[#18110b] border-2 border-amber-500/80 rounded-2xl w-full max-w-sm flex flex-col shadow-2xl overflow-hidden text-right text-white">
      <div className="p-3 bg-[#241a12] border-b border-[#3e2c1c] flex items-center justify-between text-amber-200">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-white">حالة الاتصال والجلسة</h3>
            <p className="text-[10px] text-amber-300/70">مراقبة الجلسة اللحظية وسرعة الخادم</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3.5 space-y-3 text-xs overflow-y-auto max-h-[75vh]">
        <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-700/80 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400 font-bold">حالة الاتصال المباشر:</span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-black flex items-center gap-1.5 ${
                connectionState === 'disconnected'
                  ? 'bg-rose-950 text-rose-300 border border-rose-500/50'
                  : connectionState === 'reconnecting'
                  ? 'bg-amber-950 text-amber-300 border border-amber-500/50'
                  : 'bg-emerald-950 text-emerald-300 border border-emerald-500/50'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  connectionState === 'disconnected'
                    ? 'bg-rose-500'
                    : connectionState === 'reconnecting'
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
              />
              <span>
                {connectionState === 'disconnected'
                  ? 'منقطع الاتصال'
                  : connectionState === 'reconnecting'
                  ? 'جاري استعادة الجلسة'
                  : 'متصل ومستقر'}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-2">
            <span className="text-[11px] text-slate-400 font-bold">سرعة الاستجابة (Ping):</span>
            <span className="font-mono font-black text-xs flex items-center gap-1 text-amber-300">
              <span>{pingLatency !== null ? `${pingLatency} ms` : 'قياس...'}</span>
              <span className="text-[10px] text-slate-400">
                {pingLatency !== null && pingLatency < 75
                  ? '(ممتاز 🟢)'
                  : pingLatency !== null && pingLatency < 180
                  ? '(جيد 🟡)'
                  : '(ضعيف 🔴)'}
              </span>
            </span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 space-y-2 text-right">
          <div className="flex items-center gap-1.5 text-amber-300 font-bold text-xs">
            <ShieldCheck className="w-4 h-4 text-amber-400" />
            <span>نظام الجلسة الواحدة المحمية:</span>
          </div>
          <p className="text-[11px] text-amber-100/80 leading-relaxed">
            • مفعل بنجاح: حسابك مربوط بجلسة واحدة نشطة حالياً.<br />
            • عند انقطاع النت أو ضعف الشبكة: يتم تعليق الاتصال واستعادة نفس الجلسة دون تكرار أو تسجيل دخول جديد.<br />
            • عند فتح حسابك من جهاز أو متصفح آخر: يتم إنهاء هذه الجلسة فوراً واعتماد الجلسة الجديدة فقط.
          </p>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 text-[10px] text-slate-400 space-y-1.5 font-mono">
          <div className="flex justify-between">
            <span>الغرفة الحالية:</span>
            <span className="text-white font-sans font-bold">{currentUser?.room || 'الغرفة العامة'}</span>
          </div>
          <div className="flex justify-between">
            <span>العضو المسجل:</span>
            <span className="text-amber-300 font-sans font-bold">{currentUser?.username || 'زائر'}</span>
          </div>
          <div className="flex justify-between">
            <span>معرف الاتصال (Socket):</span>
            <span className="text-slate-300 truncate max-w-[170px]">{socket?.id || 'غير متصل'}</span>
          </div>
          <div className="flex justify-between">
            <span>حالة التواجد (Presence):</span>
            <span className="text-emerald-400 font-bold font-sans">
              {currentUser?.presenceState === 'away' ? 'في الخلفية 🟡' : 'نشط متصل 🟢'}
            </span>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={() => {
              if (socket && socket.connected) {
                socket.emit('keepAlivePing', { timestamp: Date.now() });
                showToast('تم إرسال إشارة فحص سرعة الاستجابة ⚡', 'info');
              } else {
                showToast('الخادم غير متصل حالياً', 'error');
              }
            }}
            className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-xs"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>فحص سرعة الاتصال الآن (Ping Test)</span>
          </button>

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
                showToast('جاري استعادة ومزامنة الجلسة مع الخادم 🔄', 'info');
              }
            }}
            className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-amber-200 border border-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>إعادة مزامنة واستعادة الجلسة</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onExitChat();
            }}
            className="w-full py-2 bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-800/60 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>تسجيل الخروج الرسمي وإنهاء الجلسة</span>
          </button>
        </div>
      </div>
    </div>
  </div>
  );
};

export const ExitConfirmModal: React.FC<{
  onStay: () => void;
  onConfirmExit: () => void;
  triggerSource?: 'back' | 'manual';
}> = ({ onStay, onConfirmExit, triggerSource = 'back' }) => {
  const isManualLogout = triggerSource === 'manual';
  return (
    <div className="fixed inset-0 z-[9995] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in" dir="rtl">
      <div className="bg-[#18110b] border-2 border-amber-500/80 rounded-2xl w-full max-w-sm p-5 text-center shadow-2xl space-y-4 text-white animate-in zoom-in-95 duration-150">
        <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-amber-500/20 via-rose-500/20 to-amber-500/30 text-amber-400 border-2 border-amber-500/60 flex items-center justify-center mx-auto shadow-lg">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-base font-black text-amber-300">
            {isManualLogout ? 'هل تريد تسجيل الخروج؟' : 'هل تريد مغادرة الشات؟'}
          </h3>
          <p className="text-xs text-slate-300 leading-relaxed font-medium">
            {isManualLogout
              ? 'سيتم إنهاء جلستك الحالية ومسح المحادثات المؤقتة من هذا المتصفح وإغلاق أي تبويب مفتوح لنفس الحساب.'
              : 'لقد ضغطت على زر الرجوع. هل تود البقاء في الدردشة أم تأكيد الخروج وإنهاء جلستك الحالية؟'}
          </p>
        </div>
        <div className="p-3 bg-amber-950/40 border border-amber-500/30 rounded-xl text-[11px] text-amber-200/90 text-right space-y-1">
          <div className="font-bold flex items-center gap-1.5 text-amber-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>{isManualLogout ? 'تأكيد الخروج الآمن:' : 'تنبيه الحماية من الخروج غير المقصود:'}</span>
          </div>
          <div>• يمكنك الضغط على "البقاء في الشات" للاستمرار في محادثاتك دون انقطاع.</div>
        </div>
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={onStay}
            className="w-full py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-black rounded-xl text-xs shadow-lg transition-transform active:scale-95 cursor-pointer flex items-center justify-center gap-2"
          >
            <span>🦅</span>
            <span>البقاء في الشات (إلغاء الخروج)</span>
          </button>
          <button
            type="button"
            onClick={onConfirmExit}
            className="w-full py-2.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-700/60 text-rose-300 hover:text-white font-bold rounded-xl text-xs transition-colors cursor-pointer flex items-center justify-center gap-2"
          >
            <LogOut className="w-3.5 h-3.5 text-rose-400" />
            <span>{isManualLogout ? 'نعم، تأكيد تسجيل الخروج ومسح الجلسة 🚪' : 'نعم، تأكيد الخروج من الشات 🚪'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const MiniProfileCardModal: React.FC<{
  miniProfileUser: User;
  onClose: () => void;
  getUserDisplayName: (username: string, displayName?: string) => string;
  getRoleBadge: (role: User['role']) => { short: string; label?: string; color?: string };
  isUserFriend: (username: string) => boolean;
  onOpenPm: (u: User) => void;
  onMention: (username: string) => void;
  onLikeProfile: (username: string) => void;
  onOpenGift: (u: User) => void;
  onToggleFriend: (username: string) => void;
  onOpenFullProfile: (u: User) => void;
}> = ({
  miniProfileUser,
  onClose,
  getUserDisplayName,
  getRoleBadge,
  isUserFriend,
  onOpenPm,
  onMention,
  onLikeProfile,
  onOpenGift,
  onToggleFriend,
  onOpenFullProfile
}) => {
  useEscapeKey(true, onClose);
  return (
  <div
    className="fixed inset-0 z-[10050] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    onClick={onClose}
  >
    <div
      className="w-full max-w-xs bg-slate-900 border border-amber-500/60 rounded-2xl shadow-2xl overflow-hidden text-right text-white"
      dir="rtl"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="p-3 bg-gradient-to-l from-amber-950/80 via-slate-900 to-slate-950 border-b border-slate-800 flex items-center gap-3">
        <AvatarWithFrame
          src={optimizeCloudinaryImageUrl(miniProfileUser.avatarUrl, { isAvatar: true }) || miniProfileUser.avatarUrl || falconIcon}
          alt={miniProfileUser.username}
          frame={miniProfileUser.avatarFrame}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <div className="font-black text-sm text-amber-200 truncate">
            {getUserDisplayName(miniProfileUser.username, miniProfileUser.displayName)}
          </div>
          <div className="text-[10px] text-slate-300 flex items-center gap-1.5 mt-0.5">
            <span>{miniProfileUser.flag || '🇸🇦'}</span>
            <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold">
              {getRoleBadge(miniProfileUser.role).short}
            </span>
            <span className="font-mono text-rose-300">❤️ {miniProfileUser.likes || 0}</span>
          </div>
          {miniProfileUser.statusQuote && (() => {
            const customStatusColor = resolveReadableStatusColor(miniProfileUser.statusColor, false);
            return (
              <div
                className="text-[10px] text-slate-400 truncate mt-1"
                style={customStatusColor ? { color: customStatusColor } : undefined}
              >
                {miniProfileUser.statusQuote}
              </div>
            );
          })()}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-white p-1 cursor-pointer self-start"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-3 grid grid-cols-3 gap-1.5 text-[11px] font-bold">
        <button
          type="button"
          onClick={() => {
            const u = miniProfileUser;
            onClose();
            onOpenPm(u);
          }}
          className="py-1.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
        >
          💬 خاص
        </button>
        <button
          type="button"
          onClick={() => {
            const uname = miniProfileUser.username;
            onClose();
            onMention(uname);
          }}
          className="py-1.5 px-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
        >
          @ منشن
        </button>
        <button
          type="button"
          onClick={() => onLikeProfile(miniProfileUser.username)}
          className="py-1.5 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
        >
          ❤️ لايك
        </button>
        <button
          type="button"
          onClick={() => {
            const u = miniProfileUser;
            onClose();
            onOpenGift(u);
          }}
          className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/40 cursor-pointer"
        >
          🎁 إهداء
        </button>
        <button
          type="button"
          onClick={() => onToggleFriend(miniProfileUser.username)}
          className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/40 cursor-pointer"
        >
          {isUserFriend(miniProfileUser.username) ? '⭐ صديق' : '⭐ متابعة'}
        </button>
        <button
          type="button"
          onClick={() => {
            const u = miniProfileUser;
            onClose();
            onOpenFullProfile(u);
          }}
          className="py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 cursor-pointer"
        >
          👤 الملف
        </button>
      </div>
    </div>
  </div>
  );
};
