import React, { useState } from 'react';
import {
  Key,
  PlusCircle,
  X,
  Check,
  Edit3,
  Trash2,
  Lock,
  Award
} from 'lucide-react';
import { evaluateRolePermission, getRoleLevelFromConfig, type RolePermissionsMatrix } from '../../utils/permissions';
import type { OpenConfirmDialogFn, RoleDefinition, User } from './adminTypes';

export interface AdminMatrixTabProps {
  currentUser: User;
  rolesConfig: RoleDefinition[];
  rolePermissions?: RolePermissionsMatrix;
  onSaveRole?: (role: RoleDefinition, permissions?: Record<string, boolean>) => void;
  onDeleteRole?: (roleId: string) => void;
  onUpdateRolePermissions?: (role: string, permissions: Record<string, boolean>) => void;
  openConfirmDialog: OpenConfirmDialogFn;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const GRANULAR_PERMISSION_GROUPS = [
  {
    id: 'chat_rooms',
    title: '💬 الدردشة العامة والغرف',
    badge: '10 صلاحيات',
    items: [
      { key: 'canSendText', label: 'إرسال الرسائل النصية', desc: 'إمكانية إرسال الرسائل والكتابة في الشات العام' },
      { key: 'canSendMedia', label: 'إرسال الصور والوسائط', desc: 'إمكانية إرسال الصور والفيديوهات والملصقات بالعام' },
      { key: 'canSendVoiceNotes', label: 'إرسال البصمات الصوتية', desc: 'تسجيل وبث الرسائل الصوتية (Voice Notes) بالغرفة' },
      { key: 'canDeleteMessage', label: 'حذف رسائل الشات العام', desc: 'إمكانية إزالة وحذف أي رسالة مخالفة لجميع المتواجدين' },
      { key: 'canPinMessage', label: 'تثبيت رسائل الشات', desc: 'تثبيت رسالة مهمة في أعلى شريط الدردشة لجميع الأعضاء' },
      { key: 'canClearRoomChat', label: 'مسح شات الغرفة كاملاً', desc: 'تفريغ ومسح سجل محادثات الغرفة فوراً للجميع' },
      { key: 'canLockRoom', label: 'قفل وفتح الشات العام', desc: 'إغلاق أو فتح إرسال الرسائل في الغرفة بقرار إداري' },
      { key: 'canSetSlowMode', label: 'وضع التباطؤ (Slow Mode)', desc: 'تحديد مهلة زمنية بالثواني بين كل رسالة وأخرى' },
      { key: 'canChangeRoomSettings', label: 'تعديل إعدادات الغرفة', desc: 'تغيير اسم ووصف وخلفية ورسالة ترحيب الغرفة الحالية' },
      { key: 'canEditRoomBanner', label: 'تغيير بنر وخلفية الغرفة', desc: 'رفع وتعيين صورة بنر للغرفة لتظهر في قائمة الغرف' }
    ]
  },
  {
    id: 'mic_audio',
    title: '🎙️ المايكروفون والبث الصوتي والمرئي',
    badge: '7 صلاحيات',
    items: [
      { key: 'canTakeMic', label: 'الصعود للمايك والتحدث', desc: 'حجز مقعد مايك صوتي والتحدث مباشرة مع المتواجدين' },
      { key: 'canPullMic', label: 'سحب المايك من المتحدثين', desc: 'تنزيل وسحب المايك قسراً من أي متحدث مخالف' },
      { key: 'canMuteVoice', label: 'كتم المايك الصوتي', desc: 'كتم صوت مايك العضو ومنعه من التحدث' },
      { key: 'canLockVoice', label: 'قفل المايكات للإدارة', desc: 'حصر مقاعد المايكات على الإدارة والمشرفين فقط' },
      { key: 'canStartLive', label: 'بدء البث المباشر (Live)', desc: 'فتح كاميرا وصوت وبدء بث مرئي مباشر للغرفة' },
      { key: 'canWatchTogether', label: 'تشغيل المشاهدة الجماعية المتزامنة 📺', desc: 'فتح مشغّل يوتيوب والبحث وبث مقطع صوتي/مرئي متزامن لجميع أعضاء الغرفة' },
      { key: 'canPullWatchTogether', label: 'سحب بث المشاهدة الجماعية 🛑', desc: 'قطع وسحب بث المشاهدة الجماعية المتزامنة قسراً من العضو الباثّ في الغرفة' }
    ]
  },
  {
    id: 'moderation',
    title: '⚖️ العقوبات والضبط الإداري',
    badge: '8 صلاحيات',
    items: [
      { key: 'canWarn', label: 'إرسال تنبيه رسمي للعضو', desc: 'إشعار تحذيري رسمي أحمر يصل لشاشة العضو بالسبب' },
      { key: 'canMute', label: 'الإسكات الكتابي (كتم الشات)', desc: 'فرض الكتم المؤقت على المخالفين ومنعهم من الكتابة' },
      { key: 'canKick', label: 'طرد المستخدمين من الغرفة', desc: 'طرد المخالف من الغرفة وإشعاره بالسبب مع مهلة دقيقتين' },
      { key: 'canTempBan', label: 'الباند المؤقت بالدقائق', desc: 'حظر مؤقت للعضو لفترة محددة بالدقائق' },
      { key: 'canBan', label: 'الباند والحظر النهائي بالـ IP', desc: 'حظر شامل للحساب وعنوان الـ IP وشبكة الجهاز نهائياً' },
      { key: 'canUnban', label: 'رفع الحظر وفك الباند', desc: 'إلغاء الحظر وفك الباند عن الأعضاء والآيبيهات المحظورة' },
      { key: 'canJail', label: 'سجن واحتجاز المخالفين', desc: 'إيداع العضو بسجن حسان برو وعزله عن الغرف' },
      { key: 'canUnjail', label: 'فك السجن وإطلاق السراح', desc: 'إخراج العضو من السجن وإعادته للغرف العامة' }
    ]
  },
  {
    id: 'members',
    title: '👤 إدارة الأعضاء والملفات',
    badge: '15 صلاحية',
    items: [
      { key: 'canEditMemberProfile', label: 'تعديل اسم وحالة العضو', desc: 'تعديل زخرفة الاسم والرسالة الشخصية للعضو' },
      { key: 'canDeleteAvatar', label: 'حذف الصورة الشخصية المخالفة', desc: 'إزالة الصورة الرمزية للعضو فوراً لمخالفتها الآداب' },
      { key: 'canEditLikes', label: 'تعديل رصيد لايكات الأعضاء', desc: 'زيادة أو إنقاص وتعيين رصيد القلوب واللايكات للعضو' },
      { key: 'canEditPoints', label: 'تعديل رصيد النقاط', desc: 'تعديل نقاط العضو التفاعلية في حسابه' },
      { key: 'canAssignBanner', label: 'تثبيت البنر المصور (500x50)', desc: 'تعيين وحفظ لقب البنر المصور للعضو بجانب اسمه' },
      { key: 'canAssignBadge', label: 'منح الهدايا والأوسمة الشرفية', desc: 'إضافة وسام شرفي أو هدية تظهر بجانب اسم العضو' },
      { key: 'canManageRoyalEntry', label: 'تفعيل وسحب الدخول الملكي للأعضاء 👑', desc: 'الدخول إلى ملف العضو وتفعيل أو سحب ميزة الدخول الملكي له بشكل دائم' },
      { key: 'canUseAvatarFrame', label: 'استخدام إطار الصورة الشخصية', desc: 'اختيار إطار متحرك أو رفع إطار خاص من الهاتف على الصورة' },
      { key: 'canUseMemberBg', label: 'تغيير خلفية العضوية والبروفايل', desc: 'اختيار أو رفع خلفية للبروفايل وتظهر ببطاقة العضو في القائمة' },
      { key: 'canManageMembershipCatalog', label: 'رفع وحذف إطارات وخلفيات العضوية', desc: 'رفع إطارات وخلفيات من الهاتف للمكتبة العامة وحذف الإطارات والخلفيات السابقة أو المرفوعة' },
      { key: 'canChangeMemberPassword', label: 'تغيير كلمة المرور عند النسيان', desc: 'تعيين باسورد جديد للعضو عند نسيان كلمة المرور' },
      { key: 'canMoveUsers', label: 'نقل الأعضاء بين الغرف', desc: 'نقل وسحب الأعضاء قسراً من غرفة إلى غرفة أخرى' },
      { key: 'canChangeRoles', label: 'ترقية وتعيين رتب الأعضاء', desc: 'تغيير رتبة ومجموعة العضو وترقيته في النظام' },
      { key: 'canManagePermissions', label: 'إدارة الرتب والصلاحيات', desc: 'إضافة وتعديل الرتب وتحديد الصلاحيات الهرمية' },
      { key: 'canDeleteAccounts', label: 'حذف العضويات والحسابات نهائياً', desc: 'حذف حساب العضو نهائياً من قاعدة البيانات' }
    ]
  },
  {
    id: 'security_filter',
    title: '🛡️ الرقابة والأمان ولوحة التحكم',
    badge: '7 صلاحيات',
    items: [
      { key: 'canAccessControlPanel', label: 'دخول لوحة التحكم الشاملة', desc: 'إمكانية فتح واستخدام لوحة التحكم والإدارة' },
      { key: 'canManageWaitingRoom', label: 'إدارة غرفة الانتظار الذكية ⏳', desc: 'قبول أو رفض الزوار والأعضاء في غرفة الانتظار والتحكم بها' },
      { key: 'canFilter', label: 'جرس وتنبيهات الفلتر الأمني', desc: 'الاطلاع على جرس الكلمات المحظورة والرسائل الملتقطة' },
      { key: 'canManageFilterWords', label: 'إدارة كلمات الفلتر المحظورة', desc: 'إضافة وتعديل وحذف الكلمات من قائمة الحظر التلقائي' },
      { key: 'canRevealNicks', label: 'كشف النكات والآي بي وبصمة الجهاز', desc: 'كشف العضويات والآي بي الحقيقي واسم الهاتف والبصمة' },
      { key: 'canViewAuditLogs', label: 'الاطلاع على سجل المراقبة', desc: 'مشاهدة سجل الإجراءات الإدارية والعقوبات بالتوقيت' },
      { key: 'canClearAuditLogs', label: 'مسح سجل المراقبة', desc: 'تفريغ ومسح سجل الرقابة الأمنية بالكامل' }
    ]
  },
  {
    id: 'features_wall',
    title: '🌐 الميزات العامة والحائط والخاص',
    badge: '8 صلاحيات',
    items: [
      { key: 'canBroadcast', label: 'إرسال إشعار عام ملكي', desc: 'إرسال تنبيه ملكي عائم وإطلاق صافرة الإدارة للغرفة' },
      { key: 'canGhostLogin', label: 'صلاحية الدخول المخفي (Ghost)', desc: 'الدخول المتخفي دون إشعار دخول وبنقطة زرقاء للإدارة' },
      { key: 'canManageShortcuts', label: 'إدارة الاختصارات الذكية', desc: 'إضافة وتعديل اختصارات الشات واستبدال الكلمات التلقائي' },
      { key: 'canChangeGlobalTheme', label: 'تعميم الثيم والخط العام', desc: 'تطبيق الثيم والخط والخلفية على كافة المتواجدين بالشات' },
      { key: 'canPostWall', label: 'النشر على حائط الدردشة', desc: 'كتابة ونشر المنشورات والخواطر على حائط الشات' },
      { key: 'canDeleteWallPost', label: 'حذف منشورات الحائط المخالفة', desc: 'إمكانية إزالة أي منشور أو تعليق مخالف بالحائط' },
      { key: 'canPrivateChat', label: 'المحادثات الخاصة (PM)', desc: 'فتح وإرسال الرسائل في الخاص بين الأعضاء' },
      { key: 'canPrivateCall', label: 'المكالمات الخاصة (صوت وفيديو)', desc: 'إجراء واستقبال المكالمات الصوتية والمرئية في الخاص' }
    ]
  }
];

export const AdminMatrixTab: React.FC<AdminMatrixTabProps> = ({
  currentUser,
  rolesConfig,
  rolePermissions,
  onSaveRole,
  onDeleteRole,
  onUpdateRolePermissions,
  openConfirmDialog,
  showToast
}) => {
  const [selectedRoleForPerms, setSelectedRoleForPerms] = useState<string>('super');
  const [isAddingRole, setIsAddingRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleLevel, setNewRoleLevel] = useState<number>(60);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [editRoleName, setEditRoleName] = useState('');
  const [editRoleLevel, setEditRoleLevel] = useState<number>(60);

  const isSupremeHassan = (currentUser?.role || '').trim().toLowerCase() === 'hassan';
  const getRoleLevel = (role: string) => getRoleLevelFromConfig(role, rolesConfig);

  const actorLevel = isSupremeHassan ? 999999 : getRoleLevel(currentUser?.role);
  const targetRoleDef = rolesConfig.find((x) => x.id === selectedRoleForPerms);
  const targetLevel = targetRoleDef ? targetRoleDef.level : getRoleLevel(selectedRoleForPerms);
  const isOwnRole = currentUser?.role?.toLowerCase() === selectedRoleForPerms?.toLowerCase();
  const isHassanRole = selectedRoleForPerms?.toLowerCase() === 'hassan';
  const isTargetProtected = !isSupremeHassan && (targetLevel >= actorLevel || isOwnRole || isHassanRole);
  const permsForRole = rolePermissions?.[selectedRoleForPerms] || {};

  const totalPermsCount = GRANULAR_PERMISSION_GROUPS.reduce((acc, g) => acc + g.items.length, 0);
  const grantedCount = GRANULAR_PERMISSION_GROUPS.reduce(
    (acc, g) => acc + g.items.filter((item) => Boolean(permsForRole[item.key])).length,
    0
  );

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between border-b border-slate-200 pb-2.5 gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-center text-amber-700">
              <Key className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-black text-sm text-black">إدارة محتوى وصلاحيات الرتب ديناميكياً ⚙️</h4>
              <p className="text-[10px] text-slate-600">
                التحكم التفصيلي بمنح (✓) أو منع الصلاحيات بدقة متناهية مع حماية هرمية صارمة
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const actorLvl = isSupremeHassan ? 999999 : getRoleLevel(currentUser?.role);
                const canCreateRole =
                  isSupremeHassan ||
                  evaluateRolePermission(currentUser?.role, 'canManagePermissions', rolePermissions, rolesConfig);
                if (!canCreateRole || actorLvl <= 10) {
                  showToast('ليست لديك صلاحية إنشاء رتب جديدة.', 'error');
                  return;
                }
                setIsAddingRole(!isAddingRole);
                setEditingRoleId(null);
                setNewRoleLevel(isSupremeHassan ? 100 : Math.max(1, actorLvl - 5));
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>إضافة رتبة جديدة</span>
            </button>
            <span className="text-[10px] bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-bold">
              حفظ فوري ومباشر بالسيرفر
            </span>
          </div>
        </div>

        {isAddingRole && (
          <div className="p-3 bg-slate-50 border border-amber-300 rounded-xl space-y-2.5 animate-fadeIn">
            <div className="flex items-center justify-between text-xs font-bold text-black">
              <span className="flex items-center gap-1">
                <PlusCircle className="w-4 h-4 text-amber-700" />
                إضافة رتبة جديدة وتحديد مستواها الهرمي
              </span>
              <button
                type="button"
                onClick={() => setIsAddingRole(false)}
                className="text-slate-600 hover:text-black p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-black font-bold mb-1">اسم الرتبة (مثال: مستشار، مراقب عام):</label>
                <input
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="أدخل اسم الرتبة..."
                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-black placeholder-slate-400 text-xs focus:outline-hidden focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-black font-bold mb-1">
                  رقم الرتبة (المستوى: الأكبر = أعلى سلطة):
                </label>
                <input
                  type="number"
                  min="1"
                  max="999"
                  value={newRoleLevel}
                  onChange={(e) => setNewRoleLevel(Number(e.target.value) || 0)}
                  placeholder="مثال: 60 أو 85"
                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-black placeholder-slate-400 text-xs focus:outline-hidden focus:border-amber-500"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsAddingRole(false)}
                className="px-3 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-black text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!newRoleName.trim()) {
                    showToast('يرجى كتابة اسم الرتبة', 'error');
                    return;
                  }
                  const actorLvl = isSupremeHassan ? 999999 : getRoleLevel(currentUser?.role);
                  const requestedLvl = Number(newRoleLevel) || 50;
                  if (!isSupremeHassan && requestedLvl >= actorLvl) {
                    showToast(`⛔ لا يمكنك إنشاء رتبة برقم (${requestedLvl}) مساوٍ أو أعلى من رقم رتبتك (${actorLvl}). يجب أن تكون أقل منها!`, 'error');
                    return;
                  }
                  const newRoleId = 'role_' + Date.now().toString(36);
                  if (onSaveRole) {
                    onSaveRole({
                      id: newRoleId,
                      name: newRoleName.trim(),
                      level: requestedLvl,
                      badgeColor: 'bg-indigo-600 text-white',
                      isSystem: false
                    });
                    setSelectedRoleForPerms(newRoleId);
                    setNewRoleName('');
                    setNewRoleLevel(60);
                    setIsAddingRole(false);
                    showToast(`تمت إضافة الرتبة [${newRoleName.trim()}] برقم [${requestedLvl}] بنجاح ✓`, 'success');
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1 shadow-sm cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>حفظ الرتبة</span>
              </button>
            </div>
          </div>
        )}

        {editingRoleId && (
          <div className="p-3 bg-sky-50 border border-sky-300 rounded-xl space-y-2.5 animate-fadeIn">
            <div className="flex items-center justify-between text-xs font-bold text-black">
              <span className="flex items-center gap-1">
                <Edit3 className="w-4 h-4 text-sky-700" />
                تعديل الرتبة (الاسم والرقم الهرمي)
              </span>
              <button
                type="button"
                onClick={() => setEditingRoleId(null)}
                className="text-slate-600 hover:text-black p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-black font-bold mb-1">اسم الرتبة:</label>
                <input
                  type="text"
                  value={editRoleName}
                  onChange={(e) => setEditRoleName(e.target.value)}
                  placeholder="اسم الرتبة..."
                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-black placeholder-slate-400 text-xs focus:outline-hidden focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-black font-bold mb-1">
                  رقم الرتبة (كلما كان أكبر كان أعلى سلطة):
                </label>
                <input
                  type="number"
                  min="1"
                  max="999"
                  value={editRoleLevel}
                  onChange={(e) => setEditRoleLevel(Number(e.target.value) || 0)}
                  className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-black placeholder-slate-400 text-xs focus:outline-hidden focus:border-sky-500"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingRoleId(null)}
                className="px-3 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-black text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!editRoleName.trim()) {
                    showToast('يرجى إدخال اسم للرتبة', 'error');
                    return;
                  }
                  const actorLvl = isSupremeHassan ? 999999 : getRoleLevel(currentUser?.role);
                  const requestedLvl = Number(editRoleLevel) || 50;
                  const existingRole = rolesConfig.find((r) => r.id === editingRoleId);
                  if (!isSupremeHassan) {
                    if ((editingRoleId || '').trim().toLowerCase() === (currentUser?.role || '').trim().toLowerCase() || (editingRoleId || '').trim().toLowerCase() === 'hassan' || (existingRole && existingRole.level >= actorLvl)) {
                      showToast('⛔ غير مسموح: لا يمكنك تعديل رتبتك الشخصية أو رتبة مساوية أو أعلى منك رقماً!', 'error');
                      return;
                    }
                    if (requestedLvl >= actorLvl) {
                      showToast(`⛔ لا يمكنك رفع رقم الرتبة (${requestedLvl}) ليكون مساوياً أو أعلى من رقم رتبتك (${actorLvl}).`, 'error');
                      return;
                    }
                  }
                  if (onSaveRole && existingRole) {
                    onSaveRole({
                      ...existingRole,
                      name: editRoleName.trim(),
                      level: requestedLvl
                    });
                    setEditingRoleId(null);
                    showToast(`تم تحديث الرتبة [${editRoleName.trim()}] برقم [${requestedLvl}] بنجاح ✓`, 'success');
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1 shadow-sm cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>حفظ التعديلات</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-black flex items-center justify-between">
            <span>اختر الرتبة لعرض وتعديل صلاحياتها:</span>
            <span className="text-[10px] text-amber-800">مرتبة تنازلياً حسب المستوى الهرمي</span>
          </div>
          <div className="flex flex-wrap gap-1.5 p-1.5 bg-slate-100 rounded-xl border border-slate-200">
            {[...rolesConfig]
              .sort((a, b) => b.level - a.level)
              .map((r) => {
                const isSelected = selectedRoleForPerms === r.id;
                const actorLvl = getRoleLevel(currentUser?.role);
                const canEditThisRole = isSupremeHassan || ((r.id || '').trim().toLowerCase() !== (currentUser?.role || '').trim().toLowerCase() && r.level < actorLvl);
                return (
                  <div
                    key={r.id}
                    className={`flex items-center rounded-lg transition-all text-xs font-bold border ${
                      isSelected
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-white text-black border-slate-300 hover:bg-slate-200/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedRoleForPerms(r.id)}
                      className="px-3 py-1.5 text-right flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{r.name}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                          isSelected ? 'bg-amber-800 text-amber-100' : 'bg-slate-100 text-amber-800'
                        }`}
                        title="رقم الرتبة ومستواها الهرمي"
                      >
                        #{r.level}
                      </span>
                    </button>
                    {isSelected && canEditThisRole && (
                      <div className="flex items-center pl-1.5 gap-1 border-r border-amber-400 pr-1 mr-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingRoleId(r.id);
                            setEditRoleName(r.name);
                            setEditRoleLevel(r.level);
                            setIsAddingRole(false);
                          }}
                          title="تعديل اسم ورقم الرتبة"
                          className="p-1 hover:bg-amber-700 rounded text-amber-100 hover:text-white cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {!r.isSystem && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openConfirmDialog(
                                'حذف الرتبة',
                                `هل أنت متأكد من حذف الرتبة [${r.name}]؟`,
                                () => {
                                  if (onDeleteRole) {
                                    onDeleteRole(r.id);
                                    setSelectedRoleForPerms('super');
                                    showToast(`تم حذف الرتبة بنجاح`, 'info');
                                  }
                                }
                              );
                            }}
                            title="حذف الرتبة المخصصة"
                            className="p-1 hover:bg-rose-700 rounded text-rose-100 hover:text-white cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>

        {/* Permissions Granular Manager with Hierarchy Protection */}
        <div className="space-y-3 pt-1">
          {isTargetProtected && (
            <div className="p-3 bg-red-50 border-2 border-red-400 rounded-2xl text-red-950 flex items-start gap-3 shadow-sm animate-in fade-in">
              <div className="w-9 h-9 rounded-xl bg-red-100 border border-red-300 flex items-center justify-center shrink-0 text-red-700">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="font-black text-sm text-red-900 flex items-center gap-2 flex-wrap">
                  <span>🔒 رتبة محمية هرمياً (ممنوع التعديل)</span>
                  <span className="text-[10px] bg-white text-red-900 border border-red-300 px-2 py-0.5 rounded font-mono font-bold">
                    رتبتك: #{actorLevel} vs الرتبة: #{targetLevel}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-red-900 font-medium">
                  {isOwnRole
                    ? `أنت تشغل حالياً رتبة [${targetRoleDef?.name || selectedRoleForPerms}]. وفقاً لقواعد الأمان الهرمي الصارمة، يُمنع تماماً أن يقوم أي عضو بتعديل أو منح أو سحب صلاحيات رتبته الشخصية، ويحق فقط لمن هو أعلى منك رتبة ومستوى القيام بذلك.`
                    : `هذه الرتبة مساوية أو أعلى منك في الهرم الإداري (#${targetLevel} مقابل رتبتك #${actorLevel}). لا يملك صلاحية تعديلها أو منحها أو سحب صلاحياتها سوى من هم أعلى منها في الرقم الهرمي.`}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between p-2.5 bg-slate-50 rounded-xl border border-slate-200 gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-xs text-black">
                صلاحيات [{targetRoleDef?.name || selectedRoleForPerms}] (#{targetLevel}):
              </span>
              <span className="text-[10px] bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full font-bold font-mono">
                {grantedCount} / {totalPermsCount} ممنوحة
              </span>
            </div>

            {!isTargetProtected && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (onUpdateRolePermissions) {
                      const allGranted: Record<string, boolean> = {};
                      GRANULAR_PERMISSION_GROUPS.forEach((g) => {
                        g.items.forEach((item) => {
                          allGranted[item.key] = true;
                        });
                      });
                      onUpdateRolePermissions(selectedRoleForPerms, allGranted);
                      showToast(`تم منح جميع الصلاحيات الـ (${totalPermsCount}) للرتبة بنجاح ✓`, 'success');
                    }
                  }}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>منح الكل ({totalPermsCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onUpdateRolePermissions) {
                      const allRevoked: Record<string, boolean> = {};
                      GRANULAR_PERMISSION_GROUPS.forEach((g) => {
                        g.items.forEach((item) => {
                          allRevoked[item.key] = false;
                        });
                      });
                      onUpdateRolePermissions(selectedRoleForPerms, allRevoked);
                      showToast(`تم سحب جميع الصلاحيات من الرتبة ✗`, 'info');
                    }
                  }}
                  className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold flex items-center gap-1 shadow-2xs cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>سحب الكل</span>
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3">
            {GRANULAR_PERMISSION_GROUPS.map((group) => {
              const groupGrantedCount = group.items.filter((item) => Boolean(permsForRole[item.key])).length;
              return (
                <div key={group.id} className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-xs text-black">{group.title}</span>
                      <span className="text-[10px] bg-white text-amber-900 border border-slate-300 px-2 py-0.2 rounded-full font-bold">
                        {groupGrantedCount} / {group.items.length} مفعلة
                      </span>
                    </div>

                    {!isTargetProtected && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (onUpdateRolePermissions) {
                              const updates: Record<string, boolean> = {};
                              group.items.forEach((item) => {
                                updates[item.key] = true;
                              });
                              onUpdateRolePermissions(selectedRoleForPerms, updates);
                              showToast(`تم منح صلاحيات [${group.title}] بنجاح ✓`, 'success');
                            }
                          }}
                          className="text-[9px] px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded font-bold cursor-pointer"
                          title="منح كل صلاحيات هذا القسم"
                        >
                          منح القسم
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onUpdateRolePermissions) {
                              const updates: Record<string, boolean> = {};
                              group.items.forEach((item) => {
                                updates[item.key] = false;
                              });
                              onUpdateRolePermissions(selectedRoleForPerms, updates);
                              showToast(`تم سحب صلاحيات [${group.title}] ✗`, 'info');
                            }
                          }}
                          className="text-[9px] px-1.5 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 rounded font-bold cursor-pointer"
                          title="سحب كل صلاحيات هذا القسم"
                        >
                          سحب القسم
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {group.items.map((p) => {
                      const isChecked = Boolean(permsForRole[p.key]);
                      return (
                        <label
                          key={p.key}
                          className={`p-2 rounded-xl border flex items-start gap-2.5 transition-all ${
                            isTargetProtected ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer hover:border-amber-400'
                          } ${
                            isChecked
                              ? 'bg-amber-50 border-amber-400 text-black shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                          onClick={(e) => {
                            if (isTargetProtected) {
                              e.preventDefault();
                              showToast('⛔ غير مسموح: لا يمكنك تعديل صلاحيات رتبتك أو رتبة مساوية أو أعلى منك رقماً!', 'error');
                            }
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isTargetProtected}
                            onChange={(e) => {
                              if (isTargetProtected) return;
                              const checked = e.target.checked;
                              if (onUpdateRolePermissions) {
                                onUpdateRolePermissions(selectedRoleForPerms, { [p.key]: checked });
                                showToast(
                                  checked
                                    ? `تم منح صلاحية [${p.label}] بنجاح ✓`
                                    : `تم سحب صلاحية [${p.label}] ✗`,
                                  'success'
                                );
                              }
                            }}
                            className={`mt-0.5 w-4 h-4 rounded text-amber-600 focus:ring-amber-500 border-slate-400 accent-amber-600 shrink-0 ${
                              isTargetProtected ? 'cursor-not-allowed' : 'cursor-pointer'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-black flex items-center gap-1.5">
                              <span>{p.label}</span>
                              {isChecked ? (
                                <span className="text-[10px] text-emerald-700 font-bold">✓ ممنوحة</span>
                              ) : (
                                <span className="text-[10px] text-slate-500">فارغة (ممنوعة)</span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-600 line-clamp-1">{p.desc}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-300 p-3 rounded-xl text-amber-950 leading-relaxed space-y-1.5">
        <div className="font-bold text-sm flex items-center gap-1.5 text-black">
          <Award className="w-4 h-4 text-amber-700" />
          <span>نظام وقواعد الحماية الهرمية الصارمة والدخول المخفي</span>
        </div>
        <div className="text-[11px] text-amber-950 space-y-1">
          <p>
            👑 <strong>قاعدة التحكم الهرمي:</strong> كلما كان رقم الرتبة أكبر، كان صاحبها أعلى مكانة؛ ويستطيع فقط التحكم بمن هم <strong>أقل منه رقماً</strong>. ولا يمكن لأي رتبة معاقبة أو تعديل رتبة مساوية لها أو أعلى منها رقماً (باستثناء الإدارة العليا المطلقة).
          </p>
          <p>
            🔵 <strong>قاعدة الدخول المخفي:</strong> عندما يدخل العضو بوضع &quot;مخفي&quot;، فإن الأعضاء الأقل منه رتبة لا يرونه نهائياً في القائمة. أما الأعضاء الذين هم في نفس رتبته أو أعلى منها فيرونه، وتكون النقطة التي على صورته زرقاء 🔵 بدلاً من الخضراء 🟢 ليدركوا أنه متواجد ولكن بوضع مخفي.
          </p>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-x-auto shadow-2xs bg-white">
        <table className="w-full min-w-[460px] text-right text-xs">
          <thead className="bg-slate-100 text-black text-[11px] border-b border-slate-200">
            <tr>
              <th className="p-2.5 text-right">الخاصية / الإجراء الإداري</th>
              <th className="p-2.5 text-center text-red-700">👑 المدير (Admin)</th>
              <th className="p-2.5 text-center text-amber-800">🛡️ السوبر (Super)</th>
              <th className="p-2.5 text-center text-indigo-800">🎖️ العضو (Member)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-[11px]">
            <tr>
              <td className="p-2.5 font-bold text-black">قفل الطوارئ العام وإيقاف الدردشة</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ محصور</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr className="bg-slate-50">
              <td className="p-2.5 font-bold text-black">الباند والحظر الدائم بالـ IP</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ محصور</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr>
              <td className="p-2.5 font-bold text-black">سجن واحتجاز المخالفين</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-emerald-700 font-bold">✔️ للأعضاء والزوار</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr className="bg-slate-50">
              <td className="p-2.5 font-bold text-black">طرد وإسكات المستخدمين (نصي وصوتي)</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-emerald-700 font-bold">✔️ للأعضاء والزوار</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr>
              <td className="p-2.5 font-bold text-black">إنشاء وحذف الغرف الأساسية</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ محصور</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr className="bg-slate-50">
              <td className="p-2.5 font-bold text-black">ترقية وتعيين الرتب والألقاب</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ محصور</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr>
              <td className="p-2.5 font-bold text-black">إطلاق صافرات الإنذار الإداري</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-emerald-700 font-bold">✔️ متاح</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
            <tr className="bg-slate-50">
              <td className="p-2.5 font-bold text-black">إفراغ سجل المراقبة كاملاً</td>
              <td className="p-2.5 text-center text-emerald-700 font-black">✔️ كامل</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ محصور</td>
              <td className="p-2.5 text-center text-rose-700 font-bold">❌ غير متاح</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};
