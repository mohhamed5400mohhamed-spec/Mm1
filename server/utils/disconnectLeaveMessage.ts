export type DisconnectLeaveReason = 'offline_grace_expired' | 'browser_close' | 'sweep';

export interface DisconnectLeaveUserSnapshot {
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  flag?: string;
  room?: string;
}

export interface DisconnectLeaveMessagePayload {
  id: string;
  room: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  flag?: string;
  badge: string;
  badgeColor: string;
  text: string;
  time: string;
  timestamp: number;
}

export function shouldEmitDisconnectLeaveMessage(params: {
  room?: string | null;
  wasWaiting?: boolean;
  isGhost?: boolean;
  waitingRoomId: string;
}): boolean {
  const room = typeof params.room === 'string' ? params.room.trim() : '';
  if (!room || room === 'خارج الغرف' || room === params.waitingRoomId) {
    return false;
  }
  if (params.wasWaiting || params.isGhost) {
    return false;
  }
  return true;
}

export function buildDisconnectLeaveRoomMessage(params: {
  user: DisconnectLeaveUserSnapshot;
  reason: DisconnectLeaveReason;
  time: string;
  timestamp?: number;
  waitingRoomId: string;
  wasWaiting?: boolean;
  isGhost?: boolean;
}): DisconnectLeaveMessagePayload | null {
  if (
    !shouldEmitDisconnectLeaveMessage({
      room: params.user?.room,
      wasWaiting: params.wasWaiting,
      isGhost: params.isGhost,
      waitingRoomId: params.waitingRoomId
    })
  ) {
    return null;
  }

  const ts = typeof params.timestamp === 'number' && Number.isFinite(params.timestamp) ? params.timestamp : Date.now();
  const room = params.user.room!.trim();
  const username = params.user.username;
  const text =
    params.reason === 'browser_close'
      ? `غادر ${username} الدردشة بإغلاق المتصفح 🚪`
      : `غادر ${username} الدردشة (انقطع الاتصال) 🚪`;

  return {
    id: `disconnect-leave-${ts}-${Math.random().toString(36).substring(2, 6)}`,
    room,
    username,
    displayName: params.user.displayName || username,
    avatarUrl: params.user.avatarUrl,
    nameBannerUrl: params.user.nameBannerUrl,
    flag: params.user.flag,
    badge: 'مغادرة 🚪',
    badgeColor: 'text-rose-400',
    text,
    time: params.time,
    timestamp: ts
  };
}
