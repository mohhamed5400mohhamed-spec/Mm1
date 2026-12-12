import React, { useState } from 'react';
import { Award, Edit3, Trash2 } from 'lucide-react';
import { DEFAULT_AVATAR_SVG } from '../../utils/avatarConstants';
import type { RegisteredMemberItem, StaffMemo } from '../../types/chat';
import type { RoleDefinition, User } from './adminTypes';
import { getRoleBadge, resolveAdminDisplayName } from './adminUtils';

export interface AdminMemosTabProps {
  onlineStaff: User[];
  rosterUsers: User[];
  allRegisteredMembers: RegisteredMemberItem[];
  staffMemos: StaffMemo[];
  rolesConfig?: RoleDefinition[];
  onAddStaffMemo: (text: string, priority: 'low' | 'normal' | 'urgent') => void;
  onDeleteStaffMemo: (memoId: string) => void;
}

export const AdminMemosTab: React.FC<AdminMemosTabProps> = ({
  onlineStaff,
  rosterUsers,
  allRegisteredMembers,
  staffMemos,
  rolesConfig,
  onAddStaffMemo,
  onDeleteStaffMemo
}) => {
  const [memoText, setMemoText] = useState('');
  const [memoPriority, setMemoPriority] = useState<'low' | 'normal' | 'urgent'>('normal');

  const resolveDisplayName = (username: string, explicitDisplayName?: string) =>
    resolveAdminDisplayName(username, rosterUsers, allRegisteredMembers, explicitDisplayName);

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs bg-slate-50 text-black">
      {/* Active Staff Attendance */}
      <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
        <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
          <Award className="w-4 h-4 text-amber-700" />
          <span>كشف حضور وتواجد طاقم الإدارة حالياً ({onlineStaff.length})</span>
        </h5>
        <div className="grid grid-cols-2 gap-2">
          {onlineStaff.map((staff) => (
            <div
              key={staff.id}
              className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2"
            >
              <img
                src={staff.avatarUrl || DEFAULT_AVATAR_SVG}
                alt={staff.username}
                className="w-8 h-8 rounded-lg object-cover border border-amber-400"
              />
              <div className="min-w-0">
                <div className="font-bold text-black text-[11px] truncate flex items-center gap-1">
                  <span>{resolveDisplayName(staff.username, staff.displayName)}</span>
                  <span>{staff.flag}</span>
                </div>
                <div className="text-[9px] text-amber-800 font-bold truncate">
                  {getRoleBadge(staff.role, rolesConfig).short} • {staff.room}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Add Secret Memo */}
      <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2">
        <h5 className="font-bold text-black text-xs flex items-center gap-1.5">
          <Edit3 className="w-4 h-4 text-cyan-700" />
          <span>سبورة الملاحظات والتوجيهات الإدارية السرية (Staff Memo Board)</span>
        </h5>
        <textarea
          rows={2}
          placeholder="اكتب ملاحظة أو توجيه خاص لطاقم الإدارة..."
          value={memoText}
          onChange={(e) => setMemoText(e.target.value)}
          className="w-full p-2 rounded-xl text-xs bg-white border border-slate-300 text-black outline-none resize-none"
        />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] text-slate-600">الأولوية:</span>
            {(['low', 'normal', 'urgent'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setMemoPriority(p)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                  memoPriority === p
                    ? p === 'urgent'
                      ? 'bg-red-600 text-white'
                      : p === 'normal'
                      ? 'bg-amber-600 text-white'
                      : 'bg-slate-700 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {p === 'urgent' ? '🔴 عاجل' : p === 'normal' ? '🟡 عادي' : '⚪ توجيه'}
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              if (!memoText.trim()) return;
              onAddStaffMemo(memoText.trim(), memoPriority);
              setMemoText('');
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
          >
            نشر الملاحظة 📝
          </button>
        </div>
      </div>

      {/* Memos List */}
      <div className="space-y-2">
        <h6 className="font-bold text-black text-xs">الملاحظات النشطة:</h6>
        {staffMemos.length === 0 ? (
          <div className="py-6 text-center text-slate-600 text-xs bg-white rounded-xl border border-dashed border-slate-300">
            لا توجد ملاحظات إدارية حالياً.
          </div>
        ) : (
          staffMemos.map((memo) => (
            <div
              key={memo.id}
              className={`p-3 rounded-xl border space-y-1 ${
                memo.priority === 'urgent'
                  ? 'bg-red-50 border-red-300 text-red-950'
                  : memo.priority === 'normal'
                  ? 'bg-amber-50 border-amber-300 text-black'
                  : 'bg-white border-slate-200 text-black'
              }`}
            >
              <div className="flex items-center justify-between text-[10px]">
                <div className="flex items-center gap-1.5 font-bold">
                  <span className={(memo.role || '').trim().toLowerCase() === 'hassan' ? 'text-amber-800' : (memo.role || '').trim().toLowerCase() === 'admin' ? 'text-red-700' : 'text-amber-700'}>
                    [{getRoleBadge(memo.role, rolesConfig).short}] {memo.author}
                  </span>
                  <span>•</span>
                  <span className="text-slate-600">{memo.timeFormatted}</span>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                      memo.priority === 'urgent'
                        ? 'bg-red-600 text-white'
                        : memo.priority === 'normal'
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {memo.priority === 'urgent' ? 'عاجل' : memo.priority === 'normal' ? 'عادي' : 'توجيه'}
                  </span>
                  <button
                    onClick={() => onDeleteStaffMemo(memo.id)}
                    className="text-slate-600 hover:text-red-600 cursor-pointer"
                    title="حذف الملاحظة"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-black">{memo.text}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
