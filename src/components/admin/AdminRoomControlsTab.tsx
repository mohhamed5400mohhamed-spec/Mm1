import React, { useEffect, useState } from 'react';
import {
  Shield,
  Lock,
  Unlock,
  Mic,
  Trash2,
  Clock,
  Users,
  Key,
  Globe,
  PlusCircle,
  Edit3,
  X
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { RoomBannerCard } from '../RoomBannerCard';
import { evaluateRolePermission, type RolePermissionsMatrix } from '../../utils/permissions';
import type { ChatRoom } from '../../types/chat';
import type { OpenConfirmDialogFn, RoleDefinition, User } from './adminTypes';
import { UnifiedRoomSettingsForm, type LiveRoomSettingsValues } from '../UnifiedRoomSettingsForm';
import type { UnifiedRoomUpdatePayload } from '../../utils/roomSettingsPayload';

export interface AdminRoomControlsTabProps {
  currentUser: User;
  rosterUsers: User[];
  roomsList: ChatRoom[];
  roomSettings: {
    isChatLocked: boolean;
    slowModeSeconds: number;
    isVoiceLocked: boolean;
    showDeletedNotice?: boolean;
    pinnedTopic?: string;
    welcomeMessage?: string;
    welcomeEnabled?: boolean;
  };
  rolesConfig: RoleDefinition[];
  rolePermissions?: RolePermissionsMatrix;
  onAdminAction: (action: string, targetUsername?: string, value?: unknown, reason?: string) => void;
  onUpdateRoomDetails?: (data: UnifiedRoomUpdatePayload | Record<string, unknown>) => void;
  onSwitchRoom: (roomId: string) => void;
  openConfirmDialog: OpenConfirmDialogFn;
  socket?: Socket | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminRoomControlsTab: React.FC<AdminRoomControlsTabProps> = ({
  currentUser,
  rosterUsers,
  roomsList,
  roomSettings,
  rolesConfig,
  rolePermissions,
  onAdminAction,
  onUpdateRoomDetails,
  onSwitchRoom,
  openConfirmDialog,
  socket,
  showToast
}) => {
  const [roomPasswordInput, setRoomPasswordInput] = useState('');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [editingRoom, setEditingRoom] = useState<ChatRoom | null>(null);
  const [remoteRoomSettingsMap, setRemoteRoomSettingsMap] = useState<Record<string, LiveRoomSettingsValues>>({});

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

  const isSupremeHassan = (currentUser?.role || '').trim().toLowerCase() === 'hassan';
  const hasPerm = (permKey: string): boolean =>
    isSupremeHassan || evaluateRolePermission(currentUser?.role, permKey, rolePermissions, rolesConfig);
  const canLockChat = hasPerm('canLockRoom');
  const canLockVoice = hasPerm('canLockVoice');
  const canSetSlowMode = hasPerm('canSetSlowMode');
  const canClearRoomChat = hasPerm('canClearRoomChat');
  const canMoveUsers = hasPerm('canMoveUsers');
  const canChangeRoomSettings = hasPerm('canChangeRoomSettings');
  const canEditRoomBanner = hasPerm('canEditRoomBanner');
  const canEditAnyRoom = canChangeRoomSettings || canEditRoomBanner;

  const liveEditingRoom = editingRoom
    ? roomsList.find((r) => r.id === editingRoom.id) || editingRoom
    : null;
  const isEditingCurrentRoom = Boolean(
    liveEditingRoom && (liveEditingRoom.id === currentUser.room || liveEditingRoom.name === currentUser.room)
  );
  const effectiveLiveSettings: LiveRoomSettingsValues | undefined = liveEditingRoom
    ? isEditingCurrentRoom
      ? roomSettings
      : remoteRoomSettingsMap[liveEditingRoom.id]
    : undefined;

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      {/* Current Room Status Card */}
      <div className="p-3 rounded-2xl bg-amber-50 text-black border border-amber-300 shadow-xs flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Shield className="w-4 h-4 text-emerald-700" />
            <span className="font-bold text-sm text-black">{currentUser.room}</span>
          </div>
          <p className="text-[10px] text-slate-700">
            لوحة الرقابة والتحكم اللحظي في إعدادات الغرفة الحالية وكافة الغرف
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
          {rosterUsers.filter((u) => u.room === currentUser.room).length} عضو متواجد
        </span>
      </div>

      {/* Quick Room Switches */}
      {(canLockChat || canLockVoice) && (
        <div className="grid grid-cols-2 gap-2">
          {canLockChat && (
            <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex flex-col justify-between">
              <div>
                <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-1">
                  <Lock className="w-3.5 h-3.5 text-amber-700" />
                  <span>قفل الشات العام مؤقتاً</span>
                </h5>
                <p className="text-[10px] text-slate-600 mb-2">منع غير المشرفين من إرسال رسائل نصية</p>
              </div>
              <button
                type="button"
                onClick={() => onAdminAction('lockRoomChat', '', !roomSettings.isChatLocked)}
                className={`w-full py-1.5 rounded-lg font-black text-[11px] transition-all cursor-pointer ${
                  roomSettings.isChatLocked
                    ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {roomSettings.isChatLocked ? '🔒 مقفل (اضغط للفتح)' : '🔓 مفتوح (اضغط للقفل)'}
              </button>
            </div>
          )}

          {canLockVoice && (
            <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex flex-col justify-between">
              <div>
                <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-1">
                  <Mic className="w-3.5 h-3.5 text-rose-700" />
                  <span>حصر المايكات للإدارة</span>
                </h5>
                <p className="text-[10px] text-slate-600 mb-2">قفل مقاعد الصوت ومنع صعود الأعضاء</p>
              </div>
              <button
                type="button"
                onClick={() => onAdminAction('lockRoomVoice', '', !roomSettings.isVoiceLocked)}
                className={`w-full py-1.5 rounded-lg font-black text-[11px] transition-all cursor-pointer ${
                  roomSettings.isVoiceLocked
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-slate-200 hover:bg-slate-300 text-black'
                }`}
              >
                {roomSettings.isVoiceLocked ? '🎙️🔒 مقفل للإدارة' : '🎙️🔓 متاح للجميع'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Show Deleted Message Notice */}
      {canChangeRoomSettings && (
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5 mb-0.5">
              <Trash2 className="w-3.5 h-3.5 text-rose-700 flex-shrink-0" />
              <span>إشعار الرسائل المحذوفة (للإداريين فقط)</span>
            </h5>
            <p className="text-[10px] text-slate-600">
              إظهار إشعار خفيف مكان الرسالة المحذوفة للإداريين بدلاً من اختفائها تماماً
            </p>
          </div>
          <button
            type="button"
            onClick={() => onAdminAction('toggleDeletedNotice', '', !roomSettings.showDeletedNotice)}
            className={`px-3 py-1.5 rounded-lg font-black text-[11px] transition-all cursor-pointer flex-shrink-0 ${
              roomSettings.showDeletedNotice
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'bg-slate-200 hover:bg-slate-300 text-black'
            }`}
          >
            {roomSettings.showDeletedNotice ? '🗑️ مفعل للإداريين' : '👻 معطل (اختفاء تام)'}
          </button>
        </div>
      )}

      {/* Slow Mode */}
      {canSetSlowMode && (
        <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
          <div className="flex items-center justify-between">
            <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-indigo-700" />
              <span>وضع الدردشة البطيء (Slow Mode)</span>
            </h5>
            <span className="text-[10px] font-mono font-bold text-indigo-900 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200">
              {roomSettings.slowModeSeconds > 0 ? `${roomSettings.slowModeSeconds} ثواني` : 'معطل'}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {[
              { label: 'إيقاف ✕', sec: 0 },
              { label: '5 ثواني', sec: 5 },
              { label: '10 ثواني', sec: 10 },
              { label: '30 ثانية', sec: 30 }
            ].map((opt) => (
              <button
                key={opt.sec}
                type="button"
                onClick={() => onAdminAction('setSlowMode', '', opt.sec)}
                className={`py-1.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                  roomSettings.slowModeSeconds === opt.sec
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-100 text-black border-slate-300 hover:bg-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Global Clear Chat & Pull All */}
      {(canClearRoomChat || canMoveUsers) && (
        <div className="grid grid-cols-2 gap-2">
          {canClearRoomChat && (
            <button
              type="button"
              onClick={() => {
                openConfirmDialog(
                  'مسح شات الغرفة',
                  'هل أنت متأكد من مسح شات الغرفة كاملاً لجميع المتواجدين؟',
                  () => {
                    onAdminAction('globalClearChat', '');
                  }
                );
              }}
              className="p-3 bg-red-50 hover:bg-red-100 text-red-900 border border-red-300 rounded-xl flex items-center justify-center gap-2 font-bold cursor-pointer transition-colors shadow-2xs"
            >
              <Trash2 className="w-4 h-4 text-red-700" />
              <span>مسح شات الغرفة للجميع 🧹</span>
            </button>
          )}

          {canMoveUsers && (
            <button
              type="button"
              onClick={() => {
                openConfirmDialog(
                  'سحب جميع الأعضاء',
                  `هل أنت متأكد من سحب جميع الأعضاء المتواجدين بالسيرفر إلى [${currentUser.room}]؟`,
                  () => {
                    onAdminAction('pullAllUsers', '');
                  }
                );
              }}
              className="p-3 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-xl flex items-center justify-center gap-2 font-bold cursor-pointer transition-colors shadow-2xs"
            >
              <Users className="w-4 h-4 text-amber-700" />
              <span>سحب جميع الأعضاء لغرفتي 🚀</span>
            </button>
          )}
        </div>
      )}

      {/* Room Password Manager */}
      {canChangeRoomSettings && (() => {
        const currentRoomObj = roomsList.find((r) => r.id === currentUser.room || r.name === currentUser.room);
        const isCurrentProtected = Boolean(currentRoomObj?.isPasswordProtected);
        return (
          <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
                <Key className="w-3.5 h-3.5 text-amber-700" />
                <span>إدارة كلمة مرور الغرفة الحالية</span>
              </h5>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                  !currentRoomObj
                    ? 'bg-slate-100 text-slate-700 border-slate-300'
                    : isCurrentProtected
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {!currentRoomObj
                  ? 'خارج الغرف'
                  : isCurrentProtected
                    ? '🔒 محمية بكلمة مرور'
                    : '🔓 مفتوحة للجميع'}
              </span>
            </div>
            {!currentRoomObj ? (
              <p className="text-[11px] text-slate-600 font-medium">
                أنت غير متواجد داخل غرفة حالياً. اختر غرفة من دليل الغرف أدناه واضغط أيقونة التعديل لإدارة كلمة مرورها.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  placeholder="اكتب كلمة مرور جديدة للغرفة الحالية..."
                  value={roomPasswordInput}
                  onChange={(e) => setRoomPasswordInput(e.target.value)}
                  className="flex-1 min-w-[160px] p-2 rounded-xl text-xs bg-white border border-slate-300 focus:border-amber-500 outline-none text-black placeholder-slate-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = roomPasswordInput.trim();
                    if (!trimmed) {
                      showToast('يرجى كتابة كلمة المرور أولاً، أو استخدم زر "إزالة كلمة المرور" لإلغاء الحماية', 'info');
                      return;
                    }
                    onAdminAction('setRoomPassword', '', trimmed);
                    setRoomPasswordInput('');
                  }}
                  className="px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] cursor-pointer shrink-0"
                >
                  تعيين كلمة المرور
                </button>
                {isCurrentProtected && (
                  <button
                    type="button"
                    data-testid="admin-current-remove-room-password-btn"
                    onClick={() => {
                      onAdminAction('setRoomPassword', '', '');
                      setRoomPasswordInput('');
                    }}
                    className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                  >
                    <Unlock className="w-3 h-3" />
                    <span>إزالة كلمة المرور</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Rooms Directory & Create New Room */}
      <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
          <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
            <Globe className="w-4 h-4 text-cyan-700" />
            <span>دليل الغرف وإضافة غرف جديدة ({roomsList.length})</span>
          </h5>
          {canChangeRoomSettings && (
            <button
              onClick={() => {
                setEditingRoom(null);
                setIsCreatingRoom(!isCreatingRoom);
              }}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>غرفة جديدة</span>
            </button>
          )}
        </div>

        {isCreatingRoom && (
          <div className="p-3 bg-slate-50 rounded-xl border border-emerald-300 space-y-2">
            <div className="flex items-center justify-between">
              <h6 className="font-bold text-emerald-900 text-xs">إنشاء غرفة دردشة وصوت جديدة:</h6>
              <button
                type="button"
                onClick={() => setIsCreatingRoom(false)}
                className="text-slate-600 hover:text-black cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <UnifiedRoomSettingsForm
              mode="create"
              variant="light"
              canManageRoomSettings={canChangeRoomSettings}
              canEditRoomBanner={canEditRoomBanner || canChangeRoomSettings}
              submitLabel="إنشاء الغرفة ✅"
              onCreateSubmit={(payload) => {
                onAdminAction('createRoom', undefined, payload);
                setIsCreatingRoom(false);
              }}
              onCancel={() => setIsCreatingRoom(false)}
              showToast={showToast}
            />
          </div>
        )}

        {liveEditingRoom && (
          <div className="p-3 bg-amber-50 rounded-xl border border-amber-300 space-y-2">
            <div className="flex items-center justify-between">
              <h6 className="font-bold text-black text-xs">تعديل إعدادات الغرفة وبنرها: [{liveEditingRoom.name}]</h6>
              <button
                type="button"
                onClick={() => setEditingRoom(null)}
                className="text-slate-600 hover:text-black cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <UnifiedRoomSettingsForm
              mode="edit"
              variant="light"
              room={liveEditingRoom}
              includeLiveControls={Boolean(effectiveLiveSettings)}
              isLoadingLiveControls={!isEditingCurrentRoom && !remoteRoomSettingsMap[liveEditingRoom.id]}
              liveRoomSettings={effectiveLiveSettings}
              canManageRoomSettings={canChangeRoomSettings}
              canEditRoomBanner={canEditRoomBanner}
              canLockChat={canLockChat}
              canLockVoice={canLockVoice}
              canSetSlowMode={canSetSlowMode}
              removePasswordTestId="admin-edit-remove-room-password-btn"
              submitLabel="حفظ التعديل 💾"
              onRemovePassword={(roomId) => {
                if (onUpdateRoomDetails) {
                  onUpdateRoomDetails({ roomId, isPasswordProtected: false, password: '' });
                } else {
                  onAdminAction('editRoom', undefined, { roomId, isPasswordProtected: false, password: '' });
                }
                setEditingRoom((prev) => (prev ? { ...prev, isPasswordProtected: false } : null));
                showToast('تمت إزالة كلمة مرور الغرفة وأصبحت مفتوحة للجميع 🔓', 'success');
              }}
              onUpdateSubmit={(payload) => {
                if (onUpdateRoomDetails) {
                  onUpdateRoomDetails(payload);
                } else if (canChangeRoomSettings) {
                  onAdminAction('editRoom', undefined, payload);
                } else {
                  showToast('تعديل إعدادات الغرفة يتطلب صلاحية إدارة الغرف 🔒', 'error');
                }
                setEditingRoom(null);
              }}
              onCancel={() => setEditingRoom(null)}
              showToast={showToast}
            />
          </div>
        )}

        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          {roomsList.map((room) => {
            const occupants = rosterUsers.filter((u) => u.room === room.id || u.room === room.name).length;
            const maxCap = Number(room.maxMembers || 0);
            const isRoomFull = maxCap > 0 && occupants >= maxCap;
            const isCurrent = currentUser.room === room.id || currentUser.room === room.name;
            const isProtectedCore = room.id === 'الغرفة العامة' || room.id === 'سجن حسان برو';
            const canEditThisRoom = canEditAnyRoom;
            const hasBanner = Boolean(room.bannerUrl);

            const roomActionsContent = (
              <>
                <div className="min-w-0">
                  <div className={`font-bold text-xs flex items-center gap-1.5 ${hasBanner ? 'text-white drop-shadow' : 'text-black'}`}>
                    <span>{room.name}</span>
                    {room.isPasswordProtected && <Lock className={`w-3 h-3 ${hasBanner ? 'text-amber-300' : 'text-amber-700'}`} />}
                    {isCurrent && (
                      <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold border ${hasBanner ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50' : 'bg-emerald-50 text-emerald-800 border-emerald-300'}`}>
                        غرفتك الحالية
                      </span>
                    )}
                  </div>
                  <div className={`text-[10px] truncate max-w-[220px] ${hasBanner ? 'text-slate-200 drop-shadow' : 'text-slate-600'}`}>
                    {room.desc}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded font-mono border ${
                      isRoomFull
                        ? 'text-white bg-rose-600 border-rose-500 font-bold'
                        : hasBanner
                          ? 'text-slate-100 bg-slate-900/80 border-slate-700'
                          : 'text-black bg-slate-100 border-slate-300'
                    }`}
                    title={maxCap > 0 ? `السعة القصوى: ${maxCap} عضو` : 'الغرفة مفتوحة بدون حد أقصى'}
                  >
                    {maxCap > 0 ? `${occupants}/${maxCap}` : occupants} عضو
                  </span>
                  {!isCurrent && (
                    <button
                      onClick={() => onSwitchRoom(room.id)}
                      className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer border ${hasBanner ? 'bg-slate-800/90 hover:bg-slate-700 text-amber-300 border-slate-700' : 'bg-amber-50 hover:bg-amber-100 text-black border-amber-300'}`}
                    >
                      دخول
                    </button>
                  )}
                  {canEditThisRoom && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingRoom(false);
                        setEditingRoom(room);
                        if (room.id !== currentUser.room && room.name !== currentUser.room) {
                          socket?.emit('getRoomSettings', { room: room.id });
                        }
                      }}
                      className={`p-1 rounded cursor-pointer border ${hasBanner ? 'bg-slate-800/90 hover:bg-amber-600 hover:text-black text-amber-300 border-slate-700' : 'bg-slate-100 hover:bg-amber-100 text-amber-800 border-slate-300'}`}
                      title="تعديل الغرفة والبنر"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canChangeRoomSettings && !isProtectedCore && (
                    <button
                      onClick={() => {
                        openConfirmDialog(
                          'حذف الغرفة',
                          `هل أنت متأكد من حذف الغرفة [${room.name}]؟ سيتم نقل روادها إلى الغرفة العامة.`,
                          () => {
                            onAdminAction('deleteRoom', undefined, room.id);
                          }
                        );
                      }}
                      className={`p-1 rounded cursor-pointer border ${hasBanner ? 'bg-slate-800/90 hover:bg-red-900/60 text-red-300 border-slate-700' : 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200'}`}
                      title="حذف الغرفة"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </>
            );

            if (room.bannerUrl) {
              return (
                <RoomBannerCard
                  key={room.id}
                  bannerUrl={room.bannerUrl}
                  roomName={room.name}
                  maxHeight={144}
                  className="rounded-xl bg-slate-900 border border-slate-300"
                >
                  {roomActionsContent}
                </RoomBannerCard>
              );
            }

            return (
              <div
                key={room.id}
                className="rounded-xl bg-white border border-slate-200 px-2.5 pt-2.5 pb-3 flex items-start justify-between gap-2 shadow-2xs"
              >
                {roomActionsContent}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
