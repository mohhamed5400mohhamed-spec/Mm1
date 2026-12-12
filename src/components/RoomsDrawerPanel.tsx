import React, { useEffect, useState } from 'react';
import { Lock, Mic, Edit3, X } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { User, ChatRoom, MicSlot, RoomStatData } from '../types/chat';
import type { ThemeFullStyle } from '../constants/themeStyles';
import { useEscapeKey } from '../utils/useEscapeKey';
import { RoomBannerCard } from './RoomBannerCard';
import { UnifiedRoomSettingsForm, type LiveRoomSettingsValues } from './UnifiedRoomSettingsForm';

interface RoomsDrawerPanelProps {
  curTheme: ThemeFullStyle;
  isLightTheme: boolean;
  currentUser: User;
  roomsList: ChatRoom[];
  micSlots: MicSlot[];
  roomStatsData: RoomStatData[];
  allConnectedUsers: User[];
  socket: Socket | null;
  getRoleLevel: (roleId?: string) => number;
  canCreateRoom: boolean;
  userCanManageRoomSettings: boolean;
  userCanEditRoomBanner: boolean;
  canLockChat?: boolean;
  canLockVoice?: boolean;
  canSetSlowMode?: boolean;
  roomSettings: LiveRoomSettingsValues;
  pinnedTopic: string;
  setPinnedTopic: (v: string) => void;
  showCreateRoomModal: boolean;
  setShowCreateRoomModal: React.Dispatch<React.SetStateAction<boolean>>;
  editingDrawerRoom: ChatRoom | null;
  setEditingDrawerRoom: React.Dispatch<React.SetStateAction<ChatRoom | null>>;
  setPasswordPromptRoom: React.Dispatch<React.SetStateAction<ChatRoom | null>>;
  setRoomPasswordInput: React.Dispatch<React.SetStateAction<string>>;
  setShowRoomPasswordText: React.Dispatch<React.SetStateAction<boolean>>;
  setRoomPasswordError: React.Dispatch<React.SetStateAction<string | null>>;
  requestRoomSwitch: (room: ChatRoom) => void;
  onClose: () => void;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const RoomsDrawerPanel: React.FC<RoomsDrawerPanelProps> = ({
  curTheme,
  isLightTheme,
  currentUser,
  roomsList,
  micSlots,
  roomStatsData,
  allConnectedUsers,
  socket,
  getRoleLevel,
  canCreateRoom,
  userCanManageRoomSettings,
  userCanEditRoomBanner,
  canLockChat = false,
  canLockVoice = false,
  canSetSlowMode = false,
  roomSettings,
  pinnedTopic,
  setPinnedTopic,
  showCreateRoomModal,
  setShowCreateRoomModal,
  editingDrawerRoom,
  setEditingDrawerRoom,
  setPasswordPromptRoom,
  setRoomPasswordInput,
  setShowRoomPasswordText,
  setRoomPasswordError,
  requestRoomSwitch,
  onClose,
  showToast
}) => {
  const [remoteRoomSettingsMap, setRemoteRoomSettingsMap] = useState<Record<string, LiveRoomSettingsValues>>({});

  useEscapeKey(true, () => {
    if (showCreateRoomModal) setShowCreateRoomModal(false);
    else if (editingDrawerRoom) setEditingDrawerRoom(null);
    else onClose();
  });

  useEffect(() => {
    if (!socket) return;
    const handleRemoteRoomSettings = (payload: { room?: string; settings?: LiveRoomSettingsValues }) => {
      if (payload?.room && payload?.settings && typeof payload.settings === 'object') {
        setRemoteRoomSettingsMap((prev) => ({
          ...prev,
          [payload.room!]: payload.settings!
        }));
      }
    };
    socket.on('roomSettingsUpdated', handleRemoteRoomSettings);
    return () => {
      socket.off('roomSettingsUpdated', handleRemoteRoomSettings);
    };
  }, [socket]);

  const liveEditingDrawerRoom = editingDrawerRoom
    ? roomsList.find((r) => r.id === editingDrawerRoom.id) || editingDrawerRoom
    : null;

  const isEditingCurrentRoom = Boolean(
    liveEditingDrawerRoom &&
      (liveEditingDrawerRoom.id === currentUser.room || liveEditingDrawerRoom.name === currentUser.room)
  );

  const effectiveLiveSettings: LiveRoomSettingsValues | undefined = liveEditingDrawerRoom
    ? isEditingCurrentRoom
      ? {
          ...roomSettings,
          pinnedTopic: pinnedTopic || roomSettings?.pinnedTopic || ''
        }
      : remoteRoomSettingsMap[liveEditingDrawerRoom.id]
    : undefined;

  return (
    <div className={`absolute inset-y-0 right-0 w-[86%] sm:w-[84%] max-w-md h-full ${curTheme.drawerBg} ${isLightTheme ? 'text-slate-900' : 'text-slate-100'} z-40 shadow-2xl border-l ${curTheme.cardBorder} flex flex-col min-h-0 overflow-hidden animate-in slide-in-from-right duration-200`}>
      {/* Header */}
      <div className={`shrink-0 ${curTheme.drawerHeaderBg || curTheme.headerBg} ${curTheme.accentText} p-2 flex items-center justify-between border-b ${curTheme.headerBorder}`}>
        <div className="flex items-center gap-2 font-bold text-sm">
          <span>غرف الدردشه : {roomsList.length}</span>
          {canCreateRoom && (
            <button
              onClick={() => {
                setEditingDrawerRoom(null);
                setShowCreateRoomModal(true);
              }}
              className="px-2 py-0.5 bg-[#48a942] hover:bg-emerald-600 text-white rounded text-[11px] font-bold cursor-pointer"
            >
              ➕ غرفه جديدة
            </button>
          )}
        </div>
        <button
          onClick={onClose}
          className="w-7 h-7 bg-red-600 hover:bg-red-700 text-white flex items-center justify-center rounded font-bold cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Unified Create Room Sub-panel */}
      {showCreateRoomModal && (
        <div className={`shrink-0 p-3 ${curTheme.cardBg} border-b ${curTheme.cardBorder} text-xs space-y-2 max-h-[65vh] overflow-y-auto modal-scroll-container overscroll-contain`}>
          <div className="flex items-center justify-between">
            <div className={`font-bold ${curTheme.accentText}`}>إنشاء غرفة جديدة:</div>
            <button
              type="button"
              onClick={() => setShowCreateRoomModal(false)}
              className={`cursor-pointer ${isLightTheme ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <UnifiedRoomSettingsForm
            mode="create"
            variant="drawer"
            curTheme={curTheme}
            isLightTheme={isLightTheme}
            canManageRoomSettings={canCreateRoom}
            canEditRoomBanner={userCanEditRoomBanner || canCreateRoom}
            submitLabel="حفظ وإنشاء الغرفة ✅"
            onCreateSubmit={(payload) => {
              if (!socket?.connected) {
                showToast('لا يوجد اتصال حالياً بالخادم', 'error');
                return;
              }
              socket.emit('createRoom', payload);
              setShowCreateRoomModal(false);
            }}
            onCancel={() => setShowCreateRoomModal(false)}
            showToast={showToast}
          />
        </div>
      )}

      {/* Unified Edit Room Sub-panel */}
      {liveEditingDrawerRoom && (
        <div className={`shrink-0 p-3 ${curTheme.cardBg} border-b ${curTheme.cardBorder} text-xs space-y-2 max-h-[65vh] overflow-y-auto modal-scroll-container overscroll-contain`}>
          <div className="flex items-center justify-between">
            <div className={`font-bold ${curTheme.accentText}`}>إعدادات الغرفة: {liveEditingDrawerRoom.name}</div>
            <button
              type="button"
              onClick={() => setEditingDrawerRoom(null)}
              className={`cursor-pointer ${isLightTheme ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <UnifiedRoomSettingsForm
            mode="edit"
            variant="drawer"
            curTheme={curTheme}
            isLightTheme={isLightTheme}
            room={liveEditingDrawerRoom}
            includeLiveControls={Boolean(effectiveLiveSettings)}
            isLoadingLiveControls={!isEditingCurrentRoom && !remoteRoomSettingsMap[liveEditingDrawerRoom.id]}
            liveRoomSettings={effectiveLiveSettings}
            canManageRoomSettings={userCanManageRoomSettings}
            canEditRoomBanner={userCanEditRoomBanner}
            canLockChat={canLockChat}
            canLockVoice={canLockVoice}
            canSetSlowMode={canSetSlowMode}
            removePasswordTestId="drawer-remove-room-password-btn"
            submitLabel="حفظ وتطبيق التعديلات 💾"
            onRemovePassword={(roomId) => {
              if (!socket?.connected) {
                showToast('لا يوجد اتصال حالياً بالخادم', 'error');
                return;
              }
              socket.emit('updateRoomDetails', {
                roomId,
                isPasswordProtected: false,
                password: ''
              });
              setEditingDrawerRoom((prev) => (prev ? { ...prev, isPasswordProtected: false } : null));
              showToast('تمت إزالة كلمة مرور الغرفة وأصبحت مفتوحة للجميع 🔓', 'success');
            }}
            onUpdateSubmit={(payload) => {
              if (!socket?.connected) {
                showToast('لا يوجد اتصال حالياً بالخادم', 'error');
                return;
              }
              socket.emit('updateRoomDetails', payload);
              if (isEditingCurrentRoom && userCanManageRoomSettings && payload.pinnedTopic !== undefined) {
                setPinnedTopic(payload.pinnedTopic);
              }
              setEditingDrawerRoom(null);
              showToast('تم حفظ وتحديث الغرفة وإعداداتها وبنرها لجميع الأعضاء ✔️', 'success');
            }}
            onCancel={() => setEditingDrawerRoom(null)}
            showToast={showToast}
          />
        </div>
      )}

      {/* Rooms List */}
      <div className={`flex-1 min-h-0 overflow-y-auto modal-scroll-container overscroll-contain divide-y ${isLightTheme ? 'divide-slate-200/80' : 'divide-slate-800/40'}`}>
        {roomsList.map((r) => {
          const getRoomActiveVoiceCount = () => {
            if (currentUser && (currentUser.room === r.id || currentUser.room === r.name)) {
              return micSlots.filter((s) => Boolean(s.user)).length;
            }
            const stat = roomStatsData.find((s) => s.id === r.id || s.name === r.name);
            if (stat && typeof stat.voiceCount === 'number') {
              return stat.voiceCount;
            }
            const liveCount = allConnectedUsers.filter((u) =>
              (u.room === r.id || u.room === r.name) && (u.isVoice || (u.micSlot !== null && u.micSlot !== undefined))
            ).length;
            if (liveCount > 0) return liveCount;
            return r.activeVoiceCount || 0;
          };

          const activeVoices = getRoomActiveVoiceCount();
          const maxVoiceSlots = Math.max(1, Math.min(5, r.voiceLimit || 5));
          const totalInRoom = roomStatsData.find((s) => s.id === r.id || s.name === r.name)?.count ?? allConnectedUsers.filter((u) => u.room === r.id || u.room === r.name).length;
          const maxCap = Number(r.maxMembers || 0);
          const isRoomFull = maxCap > 0 && totalInRoom >= maxCap;
          const hasRoomBanner = Boolean(r.bannerUrl && r.bannerUrl.trim());
          const canEditThisRoom = userCanManageRoomSettings || userCanEditRoomBanner;

          const joinThisRoom = () => {
            if (currentUser.room === r.id || currentUser.room === r.name) {
              onClose();
              showToast(`أنت متواجد بالفعل في [${r.name}]`, 'info');
              return;
            }
            const viewerRoleLower = (currentUser.role || '').trim().toLowerCase();
            const canBypassRoomPass =
              viewerRoleLower === 'hassan' ||
              viewerRoleLower === 'admin' ||
              getRoleLevel(currentUser.role) >= getRoleLevel('admin');
            if (r.isPasswordProtected && !canBypassRoomPass) {
              setPasswordPromptRoom(r);
              setRoomPasswordInput('');
              setShowRoomPasswordText(false);
              setRoomPasswordError(null);
              return;
            }
            requestRoomSwitch(r);
          };

          const openRoomEditor = (e: React.MouseEvent) => {
            e.stopPropagation();
            if (!canEditThisRoom) {
              showToast('ليس لديك صلاحية تعديل هذه الغرفة 🔒', 'error');
              return;
            }
            setShowCreateRoomModal(false);
            setEditingDrawerRoom(r);
            if (r.id !== currentUser.room && r.name !== currentUser.room) {
              socket?.emit('getRoomSettings', { room: r.id });
            }
          };

          if (hasRoomBanner) {
            return (
              <RoomBannerCard
                key={r.id}
                bannerUrl={r.bannerUrl!}
                roomName={r.name}
                maxHeight={160}
                onClick={joinThisRoom}
                className={`cursor-pointer transition-colors ${
                  currentUser.room === r.id || currentUser.room === r.name ? 'border-r-4 border-amber-500 ring-1 ring-inset ring-amber-400/50' : ''
                }`}
              >
                <div className="min-w-0 text-right">
                  <div className="font-black text-sm text-white drop-shadow flex items-center gap-1.5">
                    <span className="truncate">{r.name}</span>
                    {r.isPasswordProtected && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                  </div>
                  {r.desc && (
                    <div className="text-xs text-slate-200/90 drop-shadow-xs truncate max-w-[190px] mt-0.5">{r.desc}</div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {canEditThisRoom && (
                    <button
                      type="button"
                      onClick={openRoomEditor}
                      className="p-1.5 rounded bg-slate-900/80 hover:bg-amber-500 text-amber-300 hover:text-black border border-amber-400/40 transition-colors cursor-pointer"
                      title="تعديل الغرفة والبنر"
                    >
                      <Edit3 className="w-3 h-3" />
                    </button>
                  )}
                  {(totalInRoom > 0 || maxCap > 0) && (
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium flex items-center gap-0.5 ${
                        isRoomFull
                          ? 'bg-rose-600/90 border-rose-400/60 text-white font-bold'
                          : 'bg-slate-900/80 border-white/15 text-white'
                      }`}
                      title={
                        maxCap > 0
                          ? (isRoomFull ? `الغرفة ممتلئة (${totalInRoom}/${maxCap} عضو)` : `المتواجدون ${totalInRoom} من أصل ${maxCap} عضو كحد أقصى`)
                          : 'عدد المتواجدين في هذه الغرفة'
                      }
                    >
                      👥 {maxCap > 0 ? `${totalInRoom}/${maxCap}` : totalInRoom}
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded text-white text-[10px] font-bold flex items-center gap-1 shadow-sm transition-colors ${
                      activeVoices > 0 ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}
                    title={`المتحدثون على المايك: ${activeVoices} من أصل ${maxVoiceSlots}`}
                  >
                    <Mic className="w-2.5 h-2.5" />
                    {activeVoices}/{maxVoiceSlots}
                  </span>
                </div>
              </RoomBannerCard>
            );
          }

          return (
            <div
              key={r.id}
              onClick={joinThisRoom}
              className={`p-2 transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                isLightTheme ? 'hover:bg-slate-100' : 'hover:bg-white/5'
              } ${
                currentUser.room === r.id || currentUser.room === r.name ? 'bg-amber-500/15 border-r-4 border-amber-500' : ''
              }`}
            >
              <div className="min-w-0 text-right">
                <div className={`font-bold text-sm ${curTheme.accentText} flex items-center gap-1.5`}>
                  <span>{r.name}</span>
                  {r.isPasswordProtected && <Lock className="w-3.5 h-3.5 text-amber-500" />}
                </div>
                <div className={`text-xs truncate max-w-[190px] ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`}>{r.desc}</div>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                {canEditThisRoom && (
                  <button
                    type="button"
                    onClick={openRoomEditor}
                    className={`p-1 rounded transition-colors cursor-pointer ${
                      isLightTheme
                        ? 'bg-slate-200 hover:bg-amber-500 text-amber-800 hover:text-black'
                        : 'bg-slate-800 hover:bg-amber-500 text-amber-300 hover:text-black'
                    }`}
                    title="تعديل الغرفة والبنر"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                )}
                {(totalInRoom > 0 || maxCap > 0) && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-0.5 ${
                      isRoomFull
                        ? 'bg-rose-600 text-white font-bold'
                        : isLightTheme
                          ? 'bg-slate-200 text-slate-800'
                          : 'bg-slate-800 text-slate-300'
                    }`}
                    title={
                      maxCap > 0
                        ? (isRoomFull ? `الغرفة ممتلئة (${totalInRoom}/${maxCap} عضو)` : `المتواجدون ${totalInRoom} من أصل ${maxCap} عضو كحد أقصى`)
                        : 'عدد المتواجدين في هذه الغرفة'
                    }
                  >
                    👥 {maxCap > 0 ? `${totalInRoom}/${maxCap}` : totalInRoom}
                  </span>
                )}
                <span
                  className={`px-2 py-0.5 rounded text-white text-[10px] font-bold flex items-center gap-1 shadow-sm transition-colors ${
                    activeVoices > 0 ? 'bg-emerald-600' : 'bg-rose-600'
                  }`}
                  title={`المتحدثون على المايك: ${activeVoices} من أصل ${maxVoiceSlots}`}
                >
                  <Mic className="w-2.5 h-2.5" />
                  {activeVoices}/{maxVoiceSlots}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
