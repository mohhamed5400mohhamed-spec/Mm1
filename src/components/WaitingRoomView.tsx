import React from 'react';
import { Clock, LogOut } from 'lucide-react';
import type { User, ServerSecuritySettings } from '../types/chat';

interface WaitingRoomViewProps {
  currentUser: User;
  waitingRoomInfo: {
    targetRoom: string;
    reason: string;
    welcomeMessage?: string;
    enteredAt: number;
  } | null;
  serverSecurity: ServerSecuritySettings;
  toast: { message: string; type: 'success' | 'error' | 'info' } | null;
  onExitChat: () => void;
}

export const WaitingRoomView: React.FC<WaitingRoomViewProps> = ({
  currentUser,
  waitingRoomInfo,
  serverSecurity,
  toast,
  onExitChat
}) => {
  const targetLabel = waitingRoomInfo?.targetRoom || currentUser.waitingRoomTargetRoom || 'الغرفة العامة';
  const welcomeText =
    waitingRoomInfo?.welcomeMessage ||
    serverSecurity.waitingRoomWelcomeMessage ||
    'أهلاً بك في غرفة الانتظار، يرجى الانتظار لحظات حتى تتم مراجعة طلب دخولك من الإدارة.';
  const waitReason = waitingRoomInfo?.reason || currentUser.waitingRoomReason || 'قيد المراجعة الإدارية';

  return (
    <div
      style={{ height: 'var(--app-height, 100dvh)' }}
      className="fixed inset-0 z-10 w-full bg-[#070b13] text-slate-100 flex items-center justify-center p-4 antialiased font-sans"
      dir="rtl"
    >
      {toast && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-[#2d251f] border border-amber-500 text-amber-200 rounded-lg shadow-xl text-xs font-bold">
          {toast.message}
        </div>
      )}
      <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-amber-500/40 shadow-2xl p-6 space-y-5 text-center">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-400">
          <Clock className="w-8 h-8 animate-pulse" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-lg font-black text-white">غرفة الانتظار الذكية ⏳</h1>
          <p className="text-xs text-amber-300 font-bold">
            مرحباً {currentUser.displayName || currentUser.username} — الوجهة المطلوبة: [{targetLabel}]
          </p>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-700/80 text-xs text-slate-200 leading-relaxed">
          {welcomeText}
        </div>

        <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200 space-y-1">
          <div className="font-bold">حالة الطلب: بانتظار موافقة طاقم الإدارة</div>
          <div className="text-amber-300/80">{waitReason}</div>
        </div>

        <div className="flex items-center justify-center gap-2 text-[11px] text-emerald-400 font-bold">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
          <span>متصل — سيتم إدخالك تلقائياً فور الموافقة دون إعادة تحميل</span>
        </div>

        <button
          type="button"
          onClick={onExitChat}
          className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors min-h-[42px]"
        >
          <LogOut className="w-4 h-4" />
          <span>مغادرة والعودة لصفحة الدخول</span>
        </button>
      </div>
    </div>
  );
};
