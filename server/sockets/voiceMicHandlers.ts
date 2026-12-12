import type { Server as SocketIOServer, Socket } from 'socket.io';
import type { ConnectedUser, LikesThresholdSettings, StoredMessage } from '../../server.ts';
import type { RoomSettings } from '../../server.ts';
import { getRaiseHandQueue, removeRaiseHandRequest } from '../audio/sfuAdapter.ts';

export interface VoiceMicSlotRecord {
  slotNumber: number;
  user: ConnectedUser | null;
}

export interface VoiceMicRoomDef {
  id: string;
  voiceLimit?: number;
  micMaxDurationSeconds?: number;
}

export interface VoiceMicTurnTimerEntry {
  timer: NodeJS.Timeout;
  warnTimer?: NodeJS.Timeout;
  room: string;
  slotNumber: number;
  username: string;
  endsAt: number;
  totalSeconds: number;
}

export interface VoiceMicDeps {
  io: SocketIOServer;
  users: ConnectedUser[];
  activeLiveBroadcasts: Map<string, { broadcasterId: string }>;
  activeSessions: Map<string, { user: ConnectedUser }>;
  activeMicTurnTimers: Map<string, VoiceMicTurnTimerEntry>;
  WAITING_ROOM_ID: string;
  getLikesSettings: () => LikesThresholdSettings;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoomSettings: (room: string) => RoomSettings;
  getMicSlotsForRoom: (room: string) => VoiceMicSlotRecord[];
  findRoomDefinition: (roomId?: string) => VoiceMicRoomDef | undefined;
  toPublicConnectedUser: (user: ConnectedUser, opts?: { includePii?: boolean }) => ConnectedUser;
  releaseUserMic: (user: ConnectedUser, roomId?: string) => number | null;
  clearMicTurnTimer: (username: string, roomId?: string) => void;
  getActiveCallForUserOrSocket?: (socketId?: string, username?: string) => unknown;
  broadcastRoomMicSlots: (room: string, opts?: { skipClusterSync?: boolean }) => void;
  broadcastRoomsUpdate: () => void;
  emitPresenceDelta: (action: 'join' | 'update' | 'leave', user: ConnectedUser, targetRoom?: string) => void;
  getCurrentTimeString: () => string;
  logMonitorEvent: (
    type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn',
    message: string,
    actor: string,
    target?: string
  ) => void;
}

const speakerFallbackRequesters = new Map<string, Set<string>>();

export function clearVoiceFallbackForUser(socketId: string, io?: SocketIOServer): void {
  if (!socketId) return;
  speakerFallbackRequesters.delete(socketId);
  for (const [speakerId, requesters] of speakerFallbackRequesters.entries()) {
    if (requesters.delete(socketId) && requesters.size === 0) {
      speakerFallbackRequesters.delete(speakerId);
      io?.to(speakerId).emit('disableVoiceFallback');
    }
  }
}

export function attachVoiceMicHandlers(socket: Socket, deps: VoiceMicDeps): void {
  const {
    io,
    users,
    activeLiveBroadcasts,
    activeSessions,
    activeMicTurnTimers,
    WAITING_ROOM_ID
  } = deps;

  // Take Mic slot (1 to 5) with explicit server validation & ack callback
  socket.on('takeMic', (payload: { slotNumber: number }, callback?: (res: { ok: boolean; error?: string; slotNumber?: number }) => void) => {
    const slotNumber = Number(payload?.slotNumber);
    const user = users.find((u) => u.id === socket.id);
    const fail = (errMsg: string) => {
      socket.emit('micError', errMsg);
      if (typeof callback === 'function') callback({ ok: false, error: errMsg });
    };

    if (!user) {
      fail('يجب تسجيل الدخول أولاً للصعود إلى المايك.');
      return;
    }

    if (user.isInWaitingRoom) {
      fail('⏳ أنت في غرفة الانتظار الذكية حالياً، لا يمكنك استخدام المايك حتى توافق الإدارة.');
      return;
    }

    if (user.room === 'خارج الغرف' || user.room === WAITING_ROOM_ID) {
      fail('يجب دخول غرفة أولاً للصعود إلى المايك.');
      return;
    }

    if (user.isJailed) {
      fail('أنت مقيد في السجن الإداري ولا يمكنك استخدام المايك.');
      return;
    }

    const activeBroadcasterInRoom = activeLiveBroadcasts.get(user.room);
    if (activeBroadcasterInRoom && activeBroadcasterInRoom.broadcasterId === socket.id) {
      fail('أنت تبث لايف مباشر حالياً، قم بإنهاء البث المباشر أولاً للصعود إلى المايك.');
      return;
    }

    if (deps.getActiveCallForUserOrSocket?.(socket.id, user.username)) {
      fail('أنت في مكالمة خاصة حالياً، قم بإنهاء المكالمة أولاً للصعود إلى المايك 📞');
      return;
    }

    const canTakeMic = deps.isSupremeHassan(user) || deps.hasPermission(user.role, 'canTakeMic');
    if (!canTakeMic) {
      fail('عفواً، صلاحية الصعود إلى المايك غير متاحة لرتبتك الحالية.');
      return;
    }

    if (user.isTextMuted) {
      fail('أنت خاضع للإسكات من قبل الإدارة، لا يمكنك الصعود إلى المايك.');
      return;
    }

    const likesSettings = deps.getLikesSettings();
    if (!deps.isStaffUser(user) && likesSettings.micLikes > 0 && user.likes < likesSettings.micLikes) {
      fail(`عفواً، يتطلب الصعود إلى المايك ${likesSettings.micLikes} لايك على الأقل. رصيدك الحالي: ${user.likes} 👍`);
      return;
    }

    const roomSettings = deps.getRoomSettings(user.room);
    if (roomSettings.isVoiceLocked && !deps.isStaffUser(user) && !deps.hasPermission(user.role, 'canLockVoice')) {
      fail('المايكات مقفلة ومحصورة حالياً على الإدارة والمشرفين فقط.');
      return;
    }

    const slots = deps.getMicSlotsForRoom(user.room);
    const targetSlot = slots.find((s) => s.slotNumber === slotNumber);
    if (!targetSlot) {
      fail('مقعد المايك المحدد غير صالح.');
      return;
    }

    const roomDefForMic = deps.findRoomDefinition(user.room);
    const effectiveVoiceLimit = Math.max(1, Math.min(5, roomDefForMic?.voiceLimit || 5));
    const currentOccupiedCount = slots.filter((s) => Boolean(s.user) && s.user?.id !== user.id).length;
    if (!targetSlot.user && currentOccupiedCount >= effectiveVoiceLimit) {
      fail(`تم الوصول للحد الأقصى لعدد المايكات المتاحة في هذه الغرفة (${effectiveVoiceLimit}).`);
      return;
    }

    if (targetSlot.user && targetSlot.user.id !== user.id) {
      fail(`المايك رقم ${slotNumber} مشغول حالياً.`);
      return;
    }

    slots.forEach((s) => {
      if (s.user && (s.user.id === user.id || s.user.username.toLowerCase() === user.username.toLowerCase())) {
        s.user = null;
      }
    });

    user.micSlot = slotNumber;
    user.isVoice = true;
    user.isMuted = Boolean(user.isVoiceMutedByAdmin);
    user.isSpeaking = false;
    user.isSharingMusic = false;
    targetSlot.user = deps.toPublicConnectedUser(user);

    for (const sess of activeSessions.values()) {
      if (sess.user && sess.user.username.toLowerCase() === user.username.toLowerCase()) {
        sess.user.micSlot = slotNumber;
        sess.user.isVoice = true;
        sess.user.isMuted = user.isMuted;
        sess.user.isSharingMusic = false;
      }
    }

    const prevRaiseQueue = getRaiseHandQueue(user.room);
    if (prevRaiseQueue.some((e) => e.username.toLowerCase() === user.username.toLowerCase() || e.userId === socket.id)) {
      const nextRaiseQueue = removeRaiseHandRequest(user.room, user.username);
      io.to(user.room).emit('raiseHandQueueUpdated', { room: user.room, queue: nextRaiseQueue });
    }

    deps.logMonitorEvent('mic_take', `صعد ${user.username} إلى المايك (${slotNumber})`, user.username);
    deps.broadcastRoomMicSlots(user.room);
    deps.broadcastRoomsUpdate();
    deps.emitPresenceDelta('update', user);

    deps.clearMicTurnTimer(user.username, user.room);
    const maxMicSecs = Number(roomDefForMic?.micMaxDurationSeconds || 0);
    if (maxMicSecs >= 15 && !deps.isSupremeHassan(user) && user.role !== 'admin') {
      const clampedSecs = Math.min(3600, Math.round(maxMicSecs));
      const endsAt = Date.now() + clampedSecs * 1000;
      const roomAtTake = user.room;
      const uLower = user.username.toLowerCase();
      const warnTimer = clampedSecs > 15 ? setTimeout(() => {
        const activeSpeaker = users.find((u) => u.username.toLowerCase() === uLower && u.room === roomAtTake && u.micSlot === slotNumber);
        if (activeSpeaker) {
          io.to(activeSpeaker.id).emit('systemAlert', '⏳ يتبقى 10 ثوانٍ على انتهاء وقتك المحدد على المايك.');
        }
      }, (clampedSecs - 10) * 1000) : undefined;
      warnTimer?.unref?.();
      const timer = setTimeout(() => {
        activeMicTurnTimers.delete(uLower);
        const activeSpeaker = users.find((u) => u.username.toLowerCase() === uLower && u.room === roomAtTake && u.micSlot === slotNumber);
        if (activeSpeaker) {
          deps.releaseUserMic(activeSpeaker, roomAtTake);
          io.to(activeSpeaker.id).emit('micTurnExpired', { slotNumber, seconds: clampedSecs });
          io.to(activeSpeaker.id).emit('systemAlert', `⏱️ انتهت مدة المايك المحددة في الغرفة (${clampedSecs} ثانية) لإتاحة الفرصة للبقية.`);
          deps.logMonitorEvent('mic_drop', `نزل ${activeSpeaker.username} تلقائياً من المايك (${slotNumber}) لانتهاء المؤقت (${clampedSecs} ث)`, activeSpeaker.username);
        }
      }, clampedSecs * 1000);
      timer.unref?.();
      activeMicTurnTimers.set(uLower, {
        timer,
        warnTimer,
        room: roomAtTake,
        slotNumber,
        username: user.username,
        endsAt,
        totalSeconds: clampedSecs
      });
      io.to(roomAtTake).emit('micTurnTimerUpdated', {
        room: roomAtTake,
        slotNumber,
        username: user.username,
        endsAt,
        totalSeconds: clampedSecs
      });
    }

    const micMsg: StoredMessage = {
      id: `mic-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      room: user.room,
      username: 'نظام المايكات 🎙️',
      badge: `مايك ${slotNumber}`,
      badgeColor: 'text-emerald-500',
      text: `صعد ${user.username} إلى المايك رقم (${slotNumber}) 🎤`,
      time: deps.getCurrentTimeString(),
      timestamp: Date.now()
    };
    io.to(user.room).emit('message', micMsg);

    if (typeof callback === 'function') {
      callback({ ok: true, slotNumber });
    }
    if (user.isVoiceMutedByAdmin) {
      socket.emit('forceVoiceMuteState', { muted: true, by: 'الإدارة' });
    }

    // Send ALL other users in this room (both speakers AND listeners) so WebRTC audio reaches everyone
    const otherRoomPeers = users
      .filter((u) => u.room === user.room && u.id !== socket.id)
      .map((u) => ({ id: u.id, username: u.username, isVoice: Boolean(u.isVoice) }));
    socket.emit('voiceRoomUsers', otherRoomPeers);
    socket.broadcast.to(user.room).emit('userJoinedVoice', deps.toPublicConnectedUser(user));
  });

  // Drop Mic slot
  socket.on('dropMic', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;

    const wasVoice = user.isVoice || user.micSlot !== null;
    const releasedNumber = deps.releaseUserMic(user, user.room);

    if (wasVoice) {
      deps.logMonitorEvent('mic_drop', `نزل ${user.username} من المايك (${releasedNumber || 1})`, user.username);
    }
  });

  socket.on('joinVoice', () => {
    // Handled alongside takeMic; kept for explicit WebRTC readiness ack
  });

  socket.on('leaveVoice', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    if (user.micSlot !== null || user.isVoice) {
      deps.releaseUserMic(user, user.room);
    }
  });

  // Listener requests PCM-WAV fallback streaming from a specific speaker if WebRTC/TURN is blocked
  socket.on('requestVoiceFallback', ({ speakerId }: { speakerId: string }) => {
    const requester = users.find((u) => u.id === socket.id);
    const speaker = users.find((u) => u.id === speakerId && (u.isVoice || u.micSlot !== null));
    if (!requester || !speaker || requester.room !== speaker.room) return;
    let requesters = speakerFallbackRequesters.get(speaker.id);
    if (!requesters) {
      requesters = new Set<string>();
      speakerFallbackRequesters.set(speaker.id, requesters);
    }
    requesters.add(socket.id);
    io.to(speaker.id).emit('enableVoiceFallback', { requesterId: socket.id });
  });

  // Listener cancels PCM-WAV fallback once direct WebRTC audio track connects cleanly
  socket.on('cancelVoiceFallback', ({ speakerId }: { speakerId?: string }) => {
    if (!speakerId) return;
    const requesters = speakerFallbackRequesters.get(speakerId);
    if (!requesters) return;
    requesters.delete(socket.id);
    if (requesters.size === 0) {
      speakerFallbackRequesters.delete(speakerId);
      io.to(speakerId).emit('disableVoiceFallback');
    }
  });

  // WebRTC Signaling (scoped to peers inside the same room)
  socket.on('voiceSignal', ({ targetId, signal }: { targetId: string; signal: Record<string, unknown> }) => {
    const sender = users.find((u) => u.id === socket.id);
    if (!sender || !targetId) return;
    const target = users.find((u) => u.id === targetId && u.room === sender.room);
    if (!target) return;

    io.to(targetId).emit('voiceSignal', {
      senderId: socket.id,
      senderUsername: sender.username,
      signal
    });
  });

  // Voice state
  socket.on('voiceStateUpdate', ({ isMuted, isSpeaking, isSharingMusic }: { isMuted?: boolean; isSpeaking?: boolean; isSharingMusic?: boolean }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || (user.micSlot === null && !user.isVoice)) return;

    if (typeof isMuted === 'boolean') {
      if (user.isVoiceMutedByAdmin && !isMuted) {
        socket.emit('forceVoiceMuteState', { muted: true, by: 'الإدارة' });
        socket.emit('systemAlert', '🔇 المايك مكتوم عنك من قبل الإدارة ولا يمكنك فتحه حالياً.');
        user.isMuted = true;
      } else {
        user.isMuted = isMuted;
      }
    }
    if (typeof isSharingMusic === 'boolean') {
      user.isSharingMusic = Boolean(
        isSharingMusic &&
          (user.micSlot !== null || user.isVoice) &&
          !user.isVoiceMutedByAdmin &&
          !user.isTextMuted
      );
    }
    if (typeof isSpeaking === 'boolean') {
      const canBroadcastAudio = !user.isVoiceMutedByAdmin && !user.isTextMuted && (!user.isMuted || Boolean(user.isSharingMusic));
      user.isSpeaking = canBroadcastAudio ? isSpeaking : false;
    }

    deps.broadcastRoomMicSlots(user.room);
    io.to(user.room).emit('userVoiceStateChanged', {
      userId: user.id,
      isMuted: user.isMuted,
      isSpeaking: user.isSpeaking
    });
  });

  // Phone-to-Phone Targeted Audio Packet Relay (only delivers to listeners that requested fallback)
  socket.on('voiceDataChunk', (data: { chunk?: unknown } | undefined) => {
    const chunk = data?.chunk;
    if (typeof chunk !== 'string' || chunk.length === 0 || chunk.length > 65536) return;
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.micSlot === null || user.isTextMuted || user.isVoiceMutedByAdmin) return;
    if (user.isMuted && !user.isSharingMusic) return;

    const requesters = speakerFallbackRequesters.get(user.id);
    if (!requesters || requesters.size === 0) return;

    const payload = {
      userId: user.id,
      username: user.username,
      micSlot: user.micSlot,
      chunk
    };

    for (const listenerId of Array.from(requesters)) {
      if (listenerId === user.id) {
        requesters.delete(listenerId);
        continue;
      }
      const listener = users.find((u) => u.id === listenerId && u.room === user.room);
      if (!listener) {
        requesters.delete(listenerId);
        continue;
      }
      io.to(listenerId).emit('remoteVoiceChunk', payload);
    }

    if (requesters.size === 0) {
      speakerFallbackRequesters.delete(user.id);
      io.to(user.id).emit('disableVoiceFallback');
    }
  });
}
