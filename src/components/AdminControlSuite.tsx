import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import {
  Users,
  Shield,
  ShieldAlert,
  UserX,
  Megaphone,
  PieChart,
  FileText,
  Filter,
  Award,
  Key,
  Sparkles,
  Zap,
  Palette,
  Bot,
  Menu,
  X
} from 'lucide-react';
import { evaluateRolePermission, getRoleLevelFromConfig } from '../utils/permissions';
import { DEFAULT_EMBLEMS_CONFIG } from '../utils/emblemsSystem';
import { useEscapeKey } from '../utils/useEscapeKey';
import {
  ALL_COUNTRIES_DATA,
  DEFAULT_ROLES_CONFIG,
  type AdminControlSuiteProps,
  type AdminTabId,
  type RoleDefinition,
  type User,
  type LikesThresholdSettings,
  type MessageRetentionLimits,
  type ServerSecuritySettings,
  type StaffMemo,
  type BannedRecord,
  type MutedRecord,
  type FilterAlertItem,
  type RegisteredMemberItem,
  type ChatRoom,
  type MonitorEvent
} from './admin/adminTypes';
import { getRoleBadge } from './admin/adminUtils';

export { ALL_COUNTRIES_DATA };
export type {
  RoleDefinition,
  User,
  LikesThresholdSettings,
  MessageRetentionLimits,
  ServerSecuritySettings,
  StaffMemo,
  BannedRecord,
  MutedRecord,
  FilterAlertItem,
  RegisteredMemberItem,
  ChatRoom,
  MonitorEvent
};

const BotAdminPanel = lazy(() => import('./BotAdminPanel').then((m) => ({ default: m.BotAdminPanel })));
const AdminQualityPanel = lazy(() => import('./AdminQualityPanel').then((m) => ({ default: m.AdminQualityPanel })));
const RoomStatsPieChart = lazy(() => import('./RoomStatsPieChart').then((m) => ({ default: m.RoomStatsPieChart })));
const AdminModerationTab = lazy(() => import('./admin/AdminModerationTab').then((m) => ({ default: m.AdminModerationTab })));
const AdminRoomControlsTab = lazy(() => import('./admin/AdminRoomControlsTab').then((m) => ({ default: m.AdminRoomControlsTab })));
const AdminSecurityTab = lazy(() => import('./admin/AdminSecurityTab').then((m) => ({ default: m.AdminSecurityTab })));
const AdminBansTab = lazy(() => import('./admin/AdminBansTab').then((m) => ({ default: m.AdminBansTab })));
const AdminBroadcastTab = lazy(() => import('./admin/AdminBroadcastTab').then((m) => ({ default: m.AdminBroadcastTab })));
const AdminMemosTab = lazy(() => import('./admin/AdminMemosTab').then((m) => ({ default: m.AdminMemosTab })));
const AdminWordsTab = lazy(() => import('./admin/AdminWordsTab').then((m) => ({ default: m.AdminWordsTab })));
const AdminShortcutsTab = lazy(() => import('./admin/AdminShortcutsTab').then((m) => ({ default: m.AdminShortcutsTab })));
const AdminLogsTab = lazy(() => import('./admin/AdminLogsTab').then((m) => ({ default: m.AdminLogsTab })));
const AdminMatrixTab = lazy(() => import('./admin/AdminMatrixTab').then((m) => ({ default: m.AdminMatrixTab })));
const AdminWelcomeTab = lazy(() => import('./admin/AdminWelcomeTab').then((m) => ({ default: m.AdminWelcomeTab })));
const AdminEmblemsTab = lazy(() => import('./admin/AdminEmblemsTab').then((m) => ({ default: m.AdminEmblemsTab })));
const AdminColorsTab = lazy(() => import('./admin/AdminColorsTab').then((m) => ({ default: m.AdminColorsTab })));

const TAB_FALLBACK = <div className="p-6 text-center text-xs text-slate-400">جاري تحميل القسم...</div>;

interface AdminNavItem {
  id: AdminTabId;
  label: string;
  title: string;
  icon: React.ReactNode;
  activeClass: string;
  badgeCount?: number;
  badgeClass?: string;
}

export const AdminControlSuite: React.FC<AdminControlSuiteProps> = ({
  currentUser,
  rosterUsers,
  allRegisteredMembers = [],
  roomsList,
  roomStatsData,
  bannedList,
  mutedList = [],
  roomSettings,
  serverSecurity,
  staffMemos,
  monitorLogs,
  monitoredWordsList,
  filterAlerts = [],
  shortcuts = [],
  likesSettings,
  messageLimits,
  onUpdateMessageLimits,
  generalWelcome,
  onUpdateGeneralWelcome,
  rolePermissions,
  onUpdateRolePermissions,
  rolesConfig = DEFAULT_ROLES_CONFIG,
  onSaveRole,
  onDeleteRole,
  onApplyGlobalAppearance,
  emblemsConfig = DEFAULT_EMBLEMS_CONFIG,
  falconChatBanner,
  falconAvatarIcon,
  onUpdateFalconAssets,
  onAddEmblem,
  onAddEmblemsBatch,
  onDeleteEmblem,
  onUpdateEmojiSize,
  onAssignMemberBanner,
  onGrantMemberGift,
  onRemoveMemberGift,
  socket,
  customThemes = [],
  onSaveCustomTheme,
  onDeleteCustomTheme,
  chatFontWeight = 'default',
  onChangeFontWeight,
  memberBannerScale = 100,
  memberAvatarScale = 100,
  onChangeMemberMediaScale,
  onAdminAction,
  onManualBan,
  onUpdateSecurity,
  onUpdateRoomDetails,
  onUpdateLikesSettings,
  onAddStaffMemo,
  onDeleteStaffMemo,
  onAddMonitoredWord,
  onRemoveMonitoredWord,
  onClearMonitorLogs,
  onClearFilterAlerts,
  onRevealNicks,
  onOpenUserProfile,
  onSwitchRoom,
  onRefreshRoomStats,
  onAddShortcut,
  onDeleteShortcut,
  onUpdateShortcut,
  initialTab,
  initialThemeToEdit,
  onTabChange,
  onRequestRegisteredMembers,
  registeredMembersCount,
  onLoadMoreLogs,
  chatQualitySettings,
  onUpdateChatQuality,
  waitingRoomUsers = [],
  onApproveWaitingUser,
  onApproveAllWaiting,
  onRejectWaitingUser,
  onClose,
  showToast
}) => {
  const [tabState, setTabState] = useState<{
    syncTab?: AdminTabId;
    syncTheme?: string;
    selected: AdminTabId;
  }>(() => ({
    syncTab: initialTab,
    syncTheme: initialThemeToEdit,
    selected: initialThemeToEdit ? 'colors' : (initialTab || 'moderation')
  }));
  const activeTab: AdminTabId =
    initialThemeToEdit !== tabState.syncTheme && initialThemeToEdit
      ? 'colors'
      : initialTab !== tabState.syncTab && initialTab
      ? initialTab
      : tabState.selected;
  const setActiveTab = (next: AdminTabId) => {
    setTabState({
      syncTab: initialTab,
      syncTheme: initialThemeToEdit,
      selected: next
    });
  };
  const onTabChangeRef = useRef(onTabChange);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [focusedMemberRequest, setFocusedMemberRequest] = useState<{ query: string; nonce: number } | null>(null);

  const [adminDialog, setAdminDialog] = useState<{
    type: 'confirm' | 'prompt';
    title: string;
    message: string;
    placeholder?: string;
    defaultValue?: string;
    inputType?: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const [adminDialogInput, setAdminDialogInput] = useState('');

  useEscapeKey(Boolean(adminDialog), () => setAdminDialog(null));

  const openConfirmDialog = (title: string, message: string, onConfirm: () => void) => {
    setAdminDialogInput('');
    setAdminDialog({ type: 'confirm', title, message, onConfirm: () => onConfirm() });
  };

  const openPromptDialog = (
    title: string,
    message: string,
    defaultValue: string,
    onConfirm: (val: string) => void,
    placeholder?: string,
    inputType = 'text'
  ) => {
    setAdminDialogInput(defaultValue);
    setAdminDialog({ type: 'prompt', title, message, defaultValue, placeholder, inputType, onConfirm });
  };

  useEffect(() => {
    onTabChangeRef.current = onTabChange;
  }, [onTabChange]);

  useEffect(() => {
    onTabChangeRef.current?.(activeTab);
  }, [activeTab]);

  const getRoleLevel = (role: string) => getRoleLevelFromConfig(role, rolesConfig);
  const hasPerm = (permKey: string): boolean =>
    evaluateRolePermission(currentUser?.role, permKey, rolePermissions, rolesConfig);
  const isSupremeHassan = (currentUser.role || '').trim().toLowerCase() === 'hassan';
  const onlineStaff = rosterUsers.filter(
    (u) =>
      (u.role || '').trim().toLowerCase() === 'hassan' ||
      evaluateRolePermission(u.role, 'canAccessControlPanel', rolePermissions, rolesConfig)
  );
  const isTopAdmin =
    isSupremeHassan ||
    currentUser.role === 'admin' ||
    getRoleLevel(currentUser.role) >= getRoleLevel('admin');

  const canSeeRoomControls =
    isSupremeHassan ||
    hasPerm('canChangeRoomSettings') ||
    hasPerm('canEditRoomBanner') ||
    hasPerm('canLockRoom') ||
    hasPerm('canLockVoice') ||
    hasPerm('canSetSlowMode') ||
    hasPerm('canClearRoomChat') ||
    hasPerm('canMoveUsers');
  const canSeeBans = isSupremeHassan || hasPerm('canBan') || hasPerm('canUnban') || hasPerm('canTempBan') || hasPerm('canMute');
  const canSeeLogs = isSupremeHassan || hasPerm('canViewAuditLogs') || hasPerm('canClearAuditLogs');
  const canSeeWords = isSupremeHassan || hasPerm('canFilter') || hasPerm('canManageFilterWords');
  const canSeeBroadcast = isSupremeHassan || hasPerm('canBroadcast');
  const canSeeShortcuts = isSupremeHassan || hasPerm('canManageShortcuts');
  const canSeeColors = isSupremeHassan || hasPerm('canChangeGlobalTheme');
  const canSeeMatrix = isSupremeHassan || hasPerm('canManagePermissions') || hasPerm('canManageRoles');
  const canSeeSecurity = isSupremeHassan || hasPerm('canManageWaitingRoom') || isTopAdmin;

  const adminNavGroups: { groupTitle: string; items: AdminNavItem[] }[] = [
    {
      groupTitle: 'الإدارة والرقابة',
      items: [
        {
          id: 'moderation' as AdminTabId,
          label: 'الأعضاء',
          title: 'إدارة الأعضاء والزوار والعقوبات',
          icon: <Users className="w-4 h-4 text-amber-700 shrink-0" />,
          activeClass: 'bg-amber-100 text-black border-amber-400'
        },
        ...(canSeeRoomControls
          ? [
              {
                id: 'roomControls' as AdminTabId,
                label: 'إدارة الروم',
                title: 'إدارة الغرف وقفل الشات والميكروفونات',
                icon: <Shield className="w-4 h-4 text-emerald-700 shrink-0" />,
                activeClass: 'bg-emerald-100 text-black border-emerald-400'
              }
            ]
          : []),
        ...(canSeeSecurity
          ? [
              {
                id: 'security' as AdminTabId,
                label: 'الأمان',
                title: 'الأمان، غرفة الانتظار، والنسخ الاحتياطي',
                icon: <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />,
                activeClass: 'bg-red-100 text-black border-red-400',
                ...(waitingRoomUsers.length > 0
                  ? {
                      badgeCount: waitingRoomUsers.length,
                      badgeClass: 'bg-amber-100 text-amber-950 border border-amber-300'
                    }
                  : {})
              }
            ]
          : []),
        ...(canSeeBans
          ? [
              {
                id: 'bans' as AdminTabId,
                label: 'المحظورون',
                title: 'سجل المحظورين وإضافة حظر يدوي',
                icon: <UserX className="w-4 h-4 text-rose-700 shrink-0" />,
                activeClass: 'bg-rose-100 text-black border-rose-400'
              }
            ]
          : []),
        {
          id: 'memos' as AdminTabId,
          label: 'طاقم الإدارة',
          title: 'طاقم الإدارة ومذكرات المشرفين السرية',
          icon: <Award className="w-4 h-4 text-amber-700 shrink-0" />,
          activeClass: 'bg-amber-100 text-black border-amber-400'
        },
        ...(canSeeLogs
          ? [
              {
                id: 'logs' as AdminTabId,
                label: 'السجل',
                title: 'سجل المراقبة والعمليات الإدارية',
                icon: <FileText className="w-4 h-4 text-cyan-700 shrink-0" />,
                activeClass: 'bg-cyan-100 text-black border-cyan-400'
              }
            ]
          : [])
      ]
    },
    {
      groupTitle: 'التخصيص والمحتوى',
      items: [
        ...(canSeeBroadcast
          ? [
              {
                id: 'broadcast' as AdminTabId,
                label: 'بث عاجل',
                title: 'بث إشعار عام منبثق لكافة الغرف',
                icon: <Megaphone className="w-4 h-4 text-amber-700 shrink-0" />,
                activeClass: 'bg-amber-100 text-black border-amber-400'
              }
            ]
          : []),
        ...(isTopAdmin
          ? [
              {
                id: 'emblems' as AdminTabId,
                label: 'الرموز 🎨',
                title: 'إدارة الرموز، السوابر، الهدايا، الستيكرات والفيسات',
                icon: <Palette className="w-4 h-4 text-purple-700 shrink-0" />,
                activeClass: 'bg-purple-100 text-black border-purple-400',
                badgeCount: emblemsConfig?.items?.length || 0,
                badgeClass: 'bg-purple-100 text-purple-950 border border-purple-300'
              },
              {
                id: 'welcome' as AdminTabId,
                label: 'الترحيب 💬',
                title: 'إدارة الرسائل الترحيبية العامة للشات',
                icon: <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />,
                activeClass: 'bg-emerald-100 text-black border-emerald-400'
              }
            ]
          : []),
        ...(canSeeShortcuts
          ? [
              {
                id: 'shortcuts' as AdminTabId,
                label: 'الاختصارات ⚡',
                title: 'قائمة الاختصارات الذكية للشات',
                icon: <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />,
                activeClass: 'bg-amber-100 text-black border-amber-400',
                badgeCount: shortcuts?.length || 0,
                badgeClass: 'bg-amber-100 text-amber-950 border border-amber-300'
              }
            ]
          : []),
        ...(canSeeWords
          ? [
              {
                id: 'words' as AdminTabId,
                label: 'الفلتر',
                title: 'إدارة الكلمات المحظورة بالفلتر',
                icon: <Filter className="w-4 h-4 text-amber-700 shrink-0" />,
                activeClass: 'bg-amber-100 text-black border-amber-400'
              }
            ]
          : []),
        ...(canSeeColors
          ? [
              {
                id: 'colors' as AdminTabId,
                label: 'الألوان',
                title: 'استوديو الألوان والقوالب المخصصة',
                icon: <Palette className="w-4 h-4 text-pink-700 shrink-0" />,
                activeClass: 'bg-pink-100 text-black border-pink-400'
              }
            ]
          : [])
      ]
    },
    {
      groupTitle: 'التحليلات والنظام',
      items: [
        {
          id: 'stats' as AdminTabId,
          label: 'الإحصائيات',
          title: 'المخطط البياني الدائري للغرف',
          icon: <PieChart className="w-4 h-4 text-indigo-700 shrink-0" />,
          activeClass: 'bg-indigo-100 text-black border-indigo-400'
        },
        ...(canSeeMatrix
          ? [
              {
                id: 'matrix' as AdminTabId,
                label: 'الصلاحيات',
                title: 'مصفوفة وقواعد الصلاحيات الهرمية',
                icon: <Key className="w-4 h-4 text-amber-700 shrink-0" />,
                activeClass: 'bg-amber-100 text-black border-amber-400'
              }
            ]
          : []),
        ...(isTopAdmin
          ? [
              {
                id: 'quality' as AdminTabId,
                label: 'الجودة ⚡',
                title: 'التحكم الموحد بجودة الصوت والفيديو والصور والإنترنت الضعيف والسيرفر',
                icon: <Zap className="w-4 h-4 text-cyan-700 shrink-0" />,
                activeClass: 'bg-cyan-100 text-black border-cyan-400'
              },
              {
                id: 'bots' as AdminTabId,
                label: 'إدارة البوتات 🤖',
                title: 'إدارة البوتات الذكية والردود التلقائية',
                icon: <Bot className="w-4 h-4 text-emerald-700 shrink-0" />,
                activeClass: 'bg-emerald-100 text-black border-emerald-400'
              }
            ]
          : [])
      ]
    }
  ].filter((g) => g.items.length > 0);

  const visibleTabIds = adminNavGroups.flatMap((g) => g.items.map((i) => i.id));
  const resolvedActiveTab: AdminTabId = visibleTabIds.includes(activeTab) ? activeTab : (visibleTabIds[0] || 'moderation');

  const activeNavItem =
    adminNavGroups.flatMap((g) => g.items).find((item) => item.id === resolvedActiveTab) ||
    adminNavGroups[0].items[0];

  return (
    <div dir="rtl" className="flex flex-col h-full bg-white text-black overflow-hidden select-text font-sans">
      {/* Top Header */}
      <div className="bg-white px-3 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 shadow-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen((v) => !v)}
            aria-label={isMobileSidebarOpen ? 'طي قائمة الأقسام' : 'فتح قائمة الأقسام'}
            aria-expanded={isMobileSidebarOpen}
            className="md:hidden w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 flex items-center justify-center text-black shrink-0 transition-colors cursor-pointer"
            title="قائمة أقسام لوحة التحكم"
          >
            {isMobileSidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-300 hidden sm:flex items-center justify-center text-amber-700 shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="font-black text-xs sm:text-sm text-black flex items-center gap-1.5 truncate">
              <span className="truncate">لوحة التحكم والصلاحيات الإدارية الشاملة</span>
              <span className="text-[10px] bg-red-600 text-white font-mono px-1.5 py-0.2 rounded-full shrink-0">PRO</span>
            </h3>
            <p className="text-[10px] text-slate-600 truncate">
              [{getRoleBadge(currentUser.role, rolesConfig).short}] {currentUser.username} • {onlineStaff.length} مشرف متواجد • القسم:{' '}
              <span className="text-black font-bold">{activeNavItem.label}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-black border border-slate-300 transition-colors cursor-pointer shrink-0"
          title="إغلاق لوحة التحكم"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Two-Pane RTL Workspace */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {isMobileSidebarOpen && (
          <div
            aria-hidden="true"
            onClick={() => setIsMobileSidebarOpen(false)}
            className="md:hidden absolute inset-0 z-30 bg-black/40 backdrop-blur-[1px]"
          />
        )}

        <aside
          aria-label="أقسام لوحة التحكم"
          className={`absolute inset-y-0 right-0 z-40 w-[260px] max-w-[84vw] md:static md:w-[244px] lg:w-[260px] shrink-0 bg-slate-50 border-l border-slate-200 flex flex-col min-h-0 transition-transform duration-200 ease-out shadow-2xl md:shadow-none ${
            isMobileSidebarOpen
              ? 'translate-x-0 pointer-events-auto'
              : 'translate-x-full pointer-events-none md:translate-x-0 md:pointer-events-auto'
          }`}
        >
          <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between md:hidden shrink-0 bg-white">
            <span className="text-xs font-black text-black">أقسام لوحة التحكم</span>
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(false)}
              className="p-1 rounded-lg bg-slate-100 text-slate-700 hover:text-black cursor-pointer"
              aria-label="إغلاق القائمة"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3">
            {adminNavGroups.map((group) => (
              <div key={group.groupTitle} className="space-y-1">
                <div className="px-2.5 py-1 text-[10px] font-black tracking-wide text-slate-500 uppercase">
                  {group.groupTitle}
                </div>
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const isActive = resolvedActiveTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setIsMobileSidebarOpen(false);
                        }}
                        title={item.title}
                        aria-current={isActive ? 'page' : undefined}
                        className={`w-full min-h-[40px] px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                          isActive
                            ? `${item.activeClass} font-black shadow-xs`
                            : 'border-transparent text-slate-800 hover:text-black hover:bg-slate-200/70'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {item.icon}
                          <span className="whitespace-nowrap truncate">{item.label}</span>
                        </span>
                        {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-md font-mono tabular-nums shrink-0 ${
                              item.badgeClass || 'bg-slate-200 text-black'
                            }`}
                          >
                            {item.badgeCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        {/* Left Workspace Pane */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white">
          {resolvedActiveTab === 'moderation' && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminModerationTab
                currentUser={currentUser}
                rosterUsers={rosterUsers}
                allRegisteredMembers={allRegisteredMembers}
                registeredMembersCount={registeredMembersCount}
                bannedList={bannedList}
                mutedList={mutedList}
                roomsList={roomsList}
                rolesConfig={rolesConfig}
                rolePermissions={rolePermissions}
                socket={socket}
                onAdminAction={onAdminAction}
                onRevealNicks={onRevealNicks}
                onOpenUserProfile={onOpenUserProfile}
                onAssignMemberBanner={onAssignMemberBanner}
                onRequestRegisteredMembers={onRequestRegisteredMembers}
                externalFocusRequest={focusedMemberRequest}
                openConfirmDialog={openConfirmDialog}
                openPromptDialog={openPromptDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'roomControls' && canSeeRoomControls && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminRoomControlsTab
                currentUser={currentUser}
                rosterUsers={rosterUsers}
                roomsList={roomsList}
                roomSettings={roomSettings}
                rolesConfig={rolesConfig}
                rolePermissions={rolePermissions}
                onAdminAction={onAdminAction}
                onUpdateRoomDetails={onUpdateRoomDetails}
                onSwitchRoom={onSwitchRoom}
                openConfirmDialog={openConfirmDialog}
                socket={socket}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'security' && canSeeSecurity && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminSecurityTab
                serverSecurity={serverSecurity}
                likesSettings={likesSettings}
                messageLimits={messageLimits}
                waitingRoomUsers={waitingRoomUsers}
                onAdminAction={onAdminAction}
                onUpdateSecurity={onUpdateSecurity}
                onUpdateLikesSettings={onUpdateLikesSettings}
                onUpdateMessageLimits={onUpdateMessageLimits}
                onApproveWaitingUser={onApproveWaitingUser}
                onApproveAllWaiting={onApproveAllWaiting}
                onRejectWaitingUser={onRejectWaitingUser}
                openConfirmDialog={openConfirmDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'bans' && canSeeBans && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminBansTab
                bannedList={bannedList}
                mutedList={mutedList}
                onManualBan={onManualBan}
                onAdminAction={onAdminAction}
                openConfirmDialog={openConfirmDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'broadcast' && canSeeBroadcast && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminBroadcastTab
                onAdminAction={onAdminAction}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'stats' && (
            <Suspense fallback={TAB_FALLBACK}>
              <RoomStatsPieChart
                stats={roomStatsData}
                currentRoomId={currentUser.room}
                onRefresh={() => {
                  if (onRefreshRoomStats) {
                    onRefreshRoomStats();
                  } else {
                    onAdminAction('getRoomStats');
                  }
                  showToast('تم تحديث إحصائيات الغرف فورياً 🔄', 'info');
                }}
                onSwitchRoom={(roomId) => onSwitchRoom(roomId)}
                onOpenUserProfile={(targetUsername) => {
                  const target = rosterUsers.find((u) => u.username === targetUsername);
                  setFocusedMemberRequest({ query: targetUsername, nonce: Date.now() });
                  setActiveTab('moderation');
                  if (target) {
                    onOpenUserProfile(target);
                  } else {
                    showToast(`تم تحديد العضو [${targetUsername}] في قسم إدارة الأعضاء 🔍`, 'info');
                  }
                }}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'memos' && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminMemosTab
                onlineStaff={onlineStaff}
                rosterUsers={rosterUsers}
                allRegisteredMembers={allRegisteredMembers}
                staffMemos={staffMemos}
                rolesConfig={rolesConfig}
                onAddStaffMemo={onAddStaffMemo}
                onDeleteStaffMemo={onDeleteStaffMemo}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'words' && canSeeWords && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminWordsTab
                rosterUsers={rosterUsers}
                allRegisteredMembers={allRegisteredMembers}
                monitoredWordsList={monitoredWordsList}
                filterAlerts={filterAlerts}
                onAddMonitoredWord={onAddMonitoredWord}
                onRemoveMonitoredWord={onRemoveMonitoredWord}
                onClearFilterAlerts={onClearFilterAlerts}
                onAdminAction={onAdminAction}
                onRevealNicks={onRevealNicks}
                openConfirmDialog={openConfirmDialog}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'shortcuts' && canSeeShortcuts && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminShortcutsTab
                shortcuts={shortcuts}
                onAddShortcut={onAddShortcut}
                onDeleteShortcut={onDeleteShortcut}
                onUpdateShortcut={onUpdateShortcut}
                openConfirmDialog={openConfirmDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'logs' && canSeeLogs && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminLogsTab
                currentUser={currentUser}
                rolesConfig={rolesConfig}
                rolePermissions={rolePermissions}
                monitorLogs={monitorLogs}
                onClearMonitorLogs={onClearMonitorLogs}
                onLoadMoreLogs={onLoadMoreLogs}
                openConfirmDialog={openConfirmDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'matrix' && canSeeMatrix && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminMatrixTab
                currentUser={currentUser}
                rolesConfig={rolesConfig}
                rolePermissions={rolePermissions}
                onSaveRole={onSaveRole}
                onDeleteRole={onDeleteRole}
                onUpdateRolePermissions={onUpdateRolePermissions}
                openConfirmDialog={openConfirmDialog}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'welcome' && isTopAdmin && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminWelcomeTab
                generalWelcome={generalWelcome}
                onUpdateGeneralWelcome={onUpdateGeneralWelcome}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'emblems' && isTopAdmin && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminEmblemsTab
                emblemsConfig={emblemsConfig}
                falconChatBanner={falconChatBanner}
                falconAvatarIcon={falconAvatarIcon}
                allRegisteredMembers={allRegisteredMembers}
                onUpdateFalconAssets={onUpdateFalconAssets}
                onAddEmblem={onAddEmblem}
                onAddEmblemsBatch={onAddEmblemsBatch}
                onDeleteEmblem={onDeleteEmblem}
                onUpdateEmojiSize={onUpdateEmojiSize}
                onAssignMemberBanner={onAssignMemberBanner}
                onGrantMemberGift={onGrantMemberGift}
                onRemoveMemberGift={onRemoveMemberGift}
                onAdminAction={onAdminAction}
                openPromptDialog={openPromptDialog}
                memberBannerScale={memberBannerScale}
                memberAvatarScale={memberAvatarScale}
                onChangeMemberMediaScale={onChangeMemberMediaScale}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'colors' && canSeeColors && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminColorsTab
                customThemes={customThemes}
                onSaveCustomTheme={onSaveCustomTheme}
                onDeleteCustomTheme={onDeleteCustomTheme}
                onApplyGlobalAppearance={onApplyGlobalAppearance}
                chatFontWeight={chatFontWeight}
                onChangeFontWeight={onChangeFontWeight}
                memberBannerScale={memberBannerScale}
                memberAvatarScale={memberAvatarScale}
                onChangeMemberMediaScale={onChangeMemberMediaScale}
                initialThemeToEdit={initialThemeToEdit}
                showToast={showToast}
              />
            </Suspense>
          )}

          {resolvedActiveTab === 'bots' && isTopAdmin && (
            <Suspense fallback={TAB_FALLBACK}>
              <BotAdminPanel socket={socket} roomsList={roomsList} showToast={showToast} />
            </Suspense>
          )}

          {resolvedActiveTab === 'quality' && isTopAdmin && (
            <Suspense fallback={TAB_FALLBACK}>
              <AdminQualityPanel
                chatQualitySettings={chatQualitySettings}
                onUpdateChatQuality={onUpdateChatQuality}
                showToast={showToast}
              />
            </Suspense>
          )}
        </section>
      </div>

      {adminDialog && (
        <div
          className="fixed inset-0 z-[10060] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setAdminDialog(null)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-300 rounded-2xl shadow-2xl overflow-hidden text-right text-black"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h4 className="font-black text-sm text-black">{adminDialog.title}</h4>
              <button
                type="button"
                onClick={() => setAdminDialog(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-600 hover:text-black cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-800 whitespace-pre-line leading-relaxed">{adminDialog.message}</p>
              {adminDialog.type === 'prompt' && (
                <input
                  type={adminDialog.inputType || 'text'}
                  value={adminDialogInput}
                  onChange={(e) => setAdminDialogInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const val = adminDialogInput;
                      const cb = adminDialog.onConfirm;
                      setAdminDialog(null);
                      cb(val);
                    }
                  }}
                  placeholder={adminDialog.placeholder || ''}
                  autoFocus
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-black text-xs outline-none focus:border-amber-500"
                />
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAdminDialog(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-black border border-slate-300 text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const val = adminDialogInput;
                    const cb = adminDialog.onConfirm;
                    setAdminDialog(null);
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
  );
};
