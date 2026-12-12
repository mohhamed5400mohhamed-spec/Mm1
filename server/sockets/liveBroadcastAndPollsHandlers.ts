import type { Server as SocketIOServer, Socket } from 'socket.io';
import { addRaiseHandRequest, removeRaiseHandRequest } from '../audio/sfuAdapter.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface LivePollsSocketUser {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  flag?: string;
  role: string;
  room: string;
  isJailed?: boolean;
  isTextMuted?: boolean;
  isVoiceMutedByAdmin?: boolean;
  micSlot?: number | null;
  isVoice?: boolean;
}

export interface RoomLiveBroadcastRecord {
  broadcasterId: string;
  broadcasterUsername: string;
  broadcasterDisplayName?: string;
  broadcasterAvatar?: string;
  broadcasterFlag?: string;
  room: string;
  title: string;
  startedAt: number;
  viewers: string[];
  audioFallbackViewers?: string[];
  videoFallbackViewers?: string[];
}

export interface StoredRoomPollRecord {
  id: string;
  room: string;
  question: string;
  createdBy: string;
  createdAt: number;
  expiresAt?: number;
  isClosed?: boolean;
  options: Array<{ id: string; text: string; voters: string[] }>;
}

export interface LiveBroadcastAndPollsDeps<
  TUser extends LivePollsSocketUser = LivePollsSocketUser,
  TBroadcast extends RoomLiveBroadcastRecord = RoomLiveBroadcastRecord,
  TPoll extends StoredRoomPollRecord = StoredRoomPollRecord
> {
  io: SocketIOServer;
  users: TUser[];
  activeLiveBroadcasts: Map<string, TBroadcast>;
  roomPollsMap: Map<string, TPoll[]>;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  sanitizeText: (str?: string | null) => string;
  releaseUserMic: (user: TUser, roomId?: string) => unknown;
  serializeLiveBroadcast: (live: TBroadcast | undefined) => unknown;
  resolveCanonicalRoomId: (room?: string) => string | null;
  cleanupUserLiveState: (socketId: string, onlyRoom?: string, usernameHint?: string) => void;
  getActiveCallForUserOrSocket?: (socketId?: string, username?: string) => unknown;
  saveRoomPolls: () => void;
  logMonitorEvent: (
    type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn',
    message: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachLiveBroadcastAndPollsHandlers<
  TUser extends LivePollsSocketUser,
  TBroadcast extends RoomLiveBroadcastRecord,
  TPoll extends StoredRoomPollRecord
>(socket: Socket, deps: LiveBroadcastAndPollsDeps<TUser, TBroadcast, TPoll>): void {
  const { io, users, activeLiveBroadcasts, roomPollsMap } = deps;

  const notifyVideoFallbackDemand = (broadcast: TBroadcast) => {
    if (!broadcast.broadcasterId) return;
    const count = Array.isArray(broadcast.videoFallbackViewers) ? broadcast.videoFallbackViewers.length : 0;
    io.to(broadcast.broadcasterId).emit('liveVideoFallbackDemand', {
      room: broadcast.room,
      needed: count > 0,
      count
    });
  };

  socket.on(
    'startLiveBroadcast',
    (
      { room: _room, title }: { room: string; title?: string },
      callback?: (res: { ok: boolean; error?: string; broadcast?: unknown }) => void
    ) => {
      const user = users.find((u) => u.id === socket.id);
      const fail = (errMsg: string) => {
        socket.emit('liveBroadcastError', errMsg);
        socket.emit('systemAlert', errMsg);
        if (typeof callback === 'function') callback({ ok: false, error: errMsg });
      };

      if (!user) {
        fail('يجب تسجيل الدخول أولاً لبدء البث المباشر.');
        return;
      }
      if (user.isJailed || !user.room || user.room === 'خارج الغرف') {
        fail('لا يمكنك بدء البث المباشر حالياً.');
        return;
      }
      if (!deps.isSupremeHassan(user) && user.role !== 'admin' && user.role !== 'super' && !deps.hasPermission(user.role, 'canStartLive')) {
        fail('عفواً، صلاحية بدء البث المباشر غير متاحة لرتبتك الحالية.');
        return;
      }
      if (deps.getActiveCallForUserOrSocket?.(socket.id, user.username)) {
        fail('أنت في مكالمة خاصة حالياً، قم بإنهاء المكالمة أولاً لبدء البث المباشر 📞');
        return;
      }

      const targetRoom = user.room;
      const existingLive = activeLiveBroadcasts.get(targetRoom);
      if (existingLive && existingLive.broadcasterId !== socket.id) {
        const existingSocketAlive = Boolean(
          io.sockets.sockets.get(existingLive.broadcasterId)?.connected ||
            sharedClusterStore
              .getRemotePresenceUsers<{ id?: string }>()
              .some((u) => u.id === existingLive.broadcasterId)
        );
        const existingHolder =
          users.find((u) => u.id === existingLive.broadcasterId) ||
          sharedClusterStore.getRemotePresenceUsers<TUser>().find((u) => u.id === existingLive.broadcasterId);
        const actorOutranks =
          deps.isSupremeHassan(user) ||
          (existingHolder ? deps.getRoleLevel(user.role) > deps.getRoleLevel(existingHolder.role) : user.role === 'admin');
        if (existingSocketAlive && !actorOutranks) {
          fail(`يوجد بث مباشر نشط حالياً بواسطة [${existingLive.broadcasterUsername}] في هذه الغرفة.`);
          return;
        }
        activeLiveBroadcasts.delete(targetRoom);
        void sharedClusterStore.deleteClusterLiveBroadcast(targetRoom, existingLive.broadcasterUsername);
        io.to(targetRoom).emit('liveBroadcastEnded', {
          room: targetRoom,
          broadcasterUsername: existingLive.broadcasterUsername
        });
      } else if (existingLive && existingLive.broadcasterId === socket.id) {
        activeLiveBroadcasts.delete(targetRoom);
        void sharedClusterStore.deleteClusterLiveBroadcast(targetRoom, existingLive.broadcasterUsername);
        io.to(targetRoom).emit('liveBroadcastEnded', {
          room: targetRoom,
          broadcasterUsername: existingLive.broadcasterUsername
        });
      }

      if (user.micSlot !== null || user.isVoice) {
        deps.releaseUserMic(user, user.room);
      }

      const broadcast: RoomLiveBroadcastRecord = {
        broadcasterId: socket.id,
        broadcasterUsername: user.username,
        broadcasterDisplayName: user.displayName || user.username,
        broadcasterAvatar: user.avatarUrl,
        broadcasterFlag: user.flag,
        room: targetRoom,
        title: deps.sanitizeText(title) || `بث مباشر 🔴 ${user.displayName || user.username}`,
        startedAt: Date.now(),
        viewers: [],
        audioFallbackViewers: [],
        videoFallbackViewers: []
      };

      activeLiveBroadcasts.set(targetRoom, broadcast as TBroadcast);
      void sharedClusterStore.syncClusterLiveBroadcast(targetRoom, broadcast);
      const serialized = deps.serializeLiveBroadcast(broadcast as TBroadcast);
      io.to(targetRoom).emit('liveBroadcastStarted', serialized);
      if (typeof callback === 'function') callback({ ok: true, broadcast: serialized });

      deps.logMonitorEvent('role', `بدأ [${user.username}] بثاً لايف مباشر (فيديو وصوت) في غرفة [${targetRoom}]`, user.username);
    }
  );

  socket.on('endLiveBroadcast', ({ room }: { room?: string } = {}) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const requestedRoom = room ? deps.resolveCanonicalRoomId(room) : undefined;
    const isStaffModerator =
      deps.isSupremeHassan(user) ||
      user.role === 'admin' ||
      user.role === 'super' ||
      deps.hasPermission(user.role, 'canLockVoice') ||
      deps.getRoleLevel(user.role) >= 75;
    const targetRoom = isStaffModerator && requestedRoom ? requestedRoom : user.room;
    if (!targetRoom || targetRoom === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(targetRoom);
    if (
      broadcast &&
      (broadcast.broadcasterId === socket.id ||
        broadcast.broadcasterUsername.toLowerCase() === user.username.toLowerCase() ||
        isStaffModerator)
    ) {
      activeLiveBroadcasts.delete(targetRoom);
      void sharedClusterStore.deleteClusterLiveBroadcast(targetRoom, broadcast.broadcasterUsername);
      io.to(targetRoom).emit('liveBroadcastEnded', { room: targetRoom, broadcasterUsername: broadcast.broadcasterUsername });
    }
  });

  socket.on('getLiveBroadcast', (_payload: { room?: string } = {}) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') {
      socket.emit('currentLiveBroadcast', null);
      return;
    }
    socket.emit('currentLiveBroadcast', deps.serializeLiveBroadcast(activeLiveBroadcasts.get(user.room)));
  });

  socket.on('joinLiveViewer', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') {
      socket.emit('currentLiveBroadcast', null);
      return;
    }
    const targetRoom = viewer.room;
    const broadcast = activeLiveBroadcasts.get(targetRoom);
    if (broadcast) {
      if (!broadcast.viewers.includes(socket.id)) {
        broadcast.viewers.push(socket.id);
        void sharedClusterStore.publishClusterLiveViewerEvent('viewerJoin', targetRoom, socket.id, broadcast);
      }
      if (!Array.isArray(broadcast.audioFallbackViewers)) broadcast.audioFallbackViewers = [];
      if (!Array.isArray(broadcast.videoFallbackViewers)) broadcast.videoFallbackViewers = [];
      io.to(targetRoom).emit('liveViewerCountUpdated', { room: targetRoom, count: broadcast.viewers.length });
      if (broadcast.broadcasterId && broadcast.broadcasterId !== socket.id) {
        io.to(broadcast.broadcasterId).emit('liveViewerJoined', {
          viewerId: socket.id,
          viewerUsername: viewer.username || 'مشاهد'
        });
      }
    } else {
      socket.emit('currentLiveBroadcast', null);
    }
  });

  socket.on('leaveLiveViewer', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') {
      deps.cleanupUserLiveState(socket.id);
      return;
    }
    const targetRoom = viewer.room;
    const broadcast = activeLiveBroadcasts.get(targetRoom);
    if (broadcast) {
      const hadViewer = broadcast.viewers.includes(socket.id);
      const prevAudioCount = Array.isArray(broadcast.audioFallbackViewers) ? broadcast.audioFallbackViewers.length : 0;
      const prevVideoCount = Array.isArray(broadcast.videoFallbackViewers) ? broadcast.videoFallbackViewers.length : 0;
      broadcast.viewers = broadcast.viewers.filter((id) => id !== socket.id);
      if (Array.isArray(broadcast.audioFallbackViewers)) {
        broadcast.audioFallbackViewers = broadcast.audioFallbackViewers.filter((id) => id !== socket.id);
      }
      if (Array.isArray(broadcast.videoFallbackViewers)) {
        broadcast.videoFallbackViewers = broadcast.videoFallbackViewers.filter((id) => id !== socket.id);
      }
      if (hadViewer) {
        void sharedClusterStore.publishClusterLiveViewerEvent('viewerLeave', targetRoom, socket.id, broadcast);
      }
      io.to(targetRoom).emit('liveViewerCountUpdated', { room: targetRoom, count: broadcast.viewers.length });
      if (broadcast.broadcasterId && broadcast.broadcasterId !== socket.id) {
        io.to(broadcast.broadcasterId).emit('liveViewerLeft', { viewerId: socket.id });
        if (prevAudioCount > 0 && (!broadcast.audioFallbackViewers || broadcast.audioFallbackViewers.length === 0)) {
          io.to(broadcast.broadcasterId).emit('disableLiveAudioFallback');
        }
        if (prevVideoCount !== (broadcast.videoFallbackViewers?.length || 0)) {
          notifyVideoFallbackDemand(broadcast);
        }
      }
    }
  });

  socket.on('liveSignal', ({ targetId, signal }: { targetId: string; signal: unknown }) => {
    if (!targetId || !signal) return;
    const sender = users.find((u) => u.id === socket.id);
    if (!sender || !sender.room || sender.room === 'خارج الغرف') return;
    const isAuthorizedLivePeer = Array.from(activeLiveBroadcasts.values()).some(
      (b) =>
        b.room === sender.room &&
        ((b.broadcasterId === socket.id && b.viewers.includes(targetId)) ||
          (b.broadcasterId === targetId && b.viewers.includes(socket.id)))
    );
    if (!isAuthorizedLivePeer) return;
    io.to(targetId).emit('liveSignal', { senderId: socket.id, senderUsername: sender.username, signal });
  });

  socket.on('requestLiveAudioFallback', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(viewer.room);
    if (!broadcast || !broadcast.broadcasterId || broadcast.broadcasterId === socket.id) return;
    if (!Array.isArray(broadcast.audioFallbackViewers)) broadcast.audioFallbackViewers = [];
    if (!broadcast.audioFallbackViewers.includes(socket.id)) {
      broadcast.audioFallbackViewers.push(socket.id);
    }
    io.to(broadcast.broadcasterId).emit('enableLiveAudioFallback', { requesterId: socket.id });
  });

  socket.on('cancelLiveAudioFallback', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(viewer.room);
    if (!broadcast || !Array.isArray(broadcast.audioFallbackViewers)) return;
    broadcast.audioFallbackViewers = broadcast.audioFallbackViewers.filter((id) => id !== socket.id);
    if (broadcast.audioFallbackViewers.length === 0 && broadcast.broadcasterId) {
      io.to(broadcast.broadcasterId).emit('disableLiveAudioFallback');
    }
  });

  socket.on('requestLiveVideoFallback', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(viewer.room);
    if (!broadcast || !broadcast.broadcasterId || broadcast.broadcasterId === socket.id) return;
    if (!Array.isArray(broadcast.videoFallbackViewers)) broadcast.videoFallbackViewers = [];
    if (!broadcast.videoFallbackViewers.includes(socket.id)) {
      broadcast.videoFallbackViewers.push(socket.id);
    }
    notifyVideoFallbackDemand(broadcast);
  });

  socket.on('cancelLiveVideoFallback', (_payload: { room?: string } = {}) => {
    const viewer = users.find((u) => u.id === socket.id);
    if (!viewer || !viewer.room || viewer.room === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(viewer.room);
    if (!broadcast || !Array.isArray(broadcast.videoFallbackViewers)) return;
    broadcast.videoFallbackViewers = broadcast.videoFallbackViewers.filter((id) => id !== socket.id);
    notifyVideoFallbackDemand(broadcast);
  });

  socket.on('liveAudioChunk', ({ chunk }: { room?: string; chunk: string }) => {
    const sender = users.find((u) => u.id === socket.id);
    if (!sender || !chunk || !sender.room || sender.room === 'خارج الغرف') return;
    const broadcast = activeLiveBroadcasts.get(sender.room);
    if (!broadcast || broadcast.broadcasterId !== socket.id) return;
    const targets = Array.isArray(broadcast.audioFallbackViewers) ? broadcast.audioFallbackViewers : [];
    for (const viewerId of targets) {
      if (viewerId !== socket.id) {
        io.to(viewerId).emit('liveAudioChunk', { broadcasterId: socket.id, chunk });
      }
    }
  });

  socket.on('liveVideoFrame', ({ frameData }: { room?: string; frameData: string }) => {
    const sender = users.find((u) => u.id === socket.id);
    if (!sender || !sender.room || sender.room === 'خارج الغرف' || typeof frameData !== 'string' || !frameData || frameData.length > 220000) {
      return;
    }
    const broadcast = activeLiveBroadcasts.get(sender.room);
    if (!broadcast || broadcast.broadcasterId !== socket.id) return;
    const targets = Array.isArray(broadcast.videoFallbackViewers) ? broadcast.videoFallbackViewers : [];
    for (const viewerId of targets) {
      if (viewerId !== socket.id) {
        io.to(viewerId).volatile.emit('liveVideoFrame', { room: sender.room, broadcasterUsername: sender.username, frameData });
      }
    }
  });

  socket.on('liveReaction', ({ emoji }: { room?: string; emoji: string }) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') return;
    if (!activeLiveBroadcasts.has(user.room)) return;
    io.to(user.room).emit('liveReactionReceived', { emoji, username: user.username });
  });

  // Live Room Polls
  socket.on(
    'createRoomPoll',
    async (
      { question, options, durationMinutes }: { question: string; options: string[]; durationMinutes?: number },
      ack?: (res: { ok: boolean; error?: string; poll?: unknown }) => void
    ) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room || user.room === 'خارج الغرف' || user.isJailed || user.isTextMuted) {
        if (typeof ack === 'function') ack({ ok: false, error: 'غير مسموح بإنشاء استطلاع حالياً.' });
        return;
      }
      if (!deps.isSupremeHassan(user) && !deps.hasPermission(user.role, 'canPinMessage')) {
        const error = 'إنشاء استطلاعات الرأي متاح للرتب المصرح لها بتثبيت الرسائل وإدارة الروم.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }
      const cleanQ = deps.sanitizeText(question).slice(0, 140);
      const cleanOpts = (Array.isArray(options) ? options : [])
        .map((o) => deps.sanitizeText(String(o || '')).slice(0, 60))
        .filter(Boolean)
        .slice(0, 4);
      if (!cleanQ || cleanOpts.length < 2) {
        const error = 'يرجى إدخال سؤال وخيارين على الأقل للاستطلاع.';
        socket.emit('systemAlert', error);
        if (typeof ack === 'function') ack({ ok: false, error });
        return;
      }
      const poll: StoredRoomPollRecord = {
        id: `poll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        room: user.room,
        question: cleanQ,
        createdBy: user.username,
        createdAt: Date.now(),
        expiresAt: durationMinutes ? Date.now() + Math.min(120, Math.max(1, Number(durationMinutes))) * 60_000 : undefined,
        isClosed: false,
        options: cleanOpts.map((t, idx) => ({ id: `opt-${idx + 1}`, text: t, voters: [] as string[] }))
      };
      const existing = roomPollsMap.get(user.room) || [];
      const nextPolls = [poll as TPoll, ...existing].slice(0, 3);
      roomPollsMap.set(user.room, nextPolls);
      deps.saveRoomPolls();
      await sharedClusterStore.syncClusterRoomPolls(
        user.room,
        nextPolls as unknown as Array<Record<string, unknown>>
      );
      io.to(user.room).emit('roomPollsUpdated', { room: user.room, polls: nextPolls });
      if (typeof ack === 'function') ack({ ok: true, poll });
    }
  );

  socket.on(
    'voteRoomPoll',
    async (
      { pollId, optionId }: { pollId: string; optionId: string },
      ack?: (res: { ok: boolean; error?: string; poll?: unknown }) => void
    ) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room || user.isJailed) {
        if (typeof ack === 'function') ack({ ok: false, error: 'لا يمكنك التصويت حالياً.' });
        return;
      }
      const polls = roomPollsMap.get(user.room) || [];
      const poll = polls.find((p) => p.id === pollId);
      if (!poll || poll.isClosed || (poll.expiresAt && poll.expiresAt < Date.now())) {
        if (typeof ack === 'function') ack({ ok: false, error: 'الاستطلاع منتهٍ أو غير موجود.' });
        return;
      }
      const voterLower = user.username.toLowerCase();
      poll.options.forEach((o) => {
        o.voters = o.voters.filter((v) => v !== voterLower);
      });
      const targetOpt = poll.options.find((o) => o.id === optionId);
      if (!targetOpt) {
        if (typeof ack === 'function') ack({ ok: false, error: 'خيار التصويت غير موجود.' });
        return;
      }
      targetOpt.voters.push(voterLower);
      deps.saveRoomPolls();
      await sharedClusterStore.syncClusterRoomPolls(
        user.room,
        polls as unknown as Array<Record<string, unknown>>
      );
      io.to(user.room).emit('roomPollsUpdated', { room: user.room, polls });
      if (typeof ack === 'function') ack({ ok: true, poll });
    }
  );

  socket.on(
    'closeRoomPoll',
    async (
      { pollId }: { pollId: string },
      ack?: (res: { ok: boolean; error?: string; poll?: unknown }) => void
    ) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room) {
        if (typeof ack === 'function') ack({ ok: false, error: 'غير مسموح.' });
        return;
      }
      const polls = roomPollsMap.get(user.room) || [];
      const poll = polls.find((p) => p.id === pollId);
      if (!poll) {
        if (typeof ack === 'function') ack({ ok: false, error: 'الاستطلاع غير موجود.' });
        return;
      }
      const canManagePoll =
        poll.createdBy.toLowerCase() === user.username.toLowerCase() ||
        deps.isSupremeHassan(user) ||
        deps.hasPermission(user.role, 'canPinMessage') ||
        deps.hasPermission(user.role, 'canChangeRoomSettings');
      if (!canManagePoll) {
        if (typeof ack === 'function') ack({ ok: false, error: 'ليس لديك صلاحية إغلاق هذا الاستطلاع.' });
        return;
      }
      poll.isClosed = true;
      deps.saveRoomPolls();
      await sharedClusterStore.syncClusterRoomPolls(
        user.room,
        polls as unknown as Array<Record<string, unknown>>
      );
      io.to(user.room).emit('roomPollsUpdated', { room: user.room, polls });
      if (typeof ack === 'function') ack({ ok: true, poll });
    }
  );

  // Mic Raise Hand Queue
  socket.on('requestMicRaiseHand', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف' || user.isJailed || user.isVoiceMutedByAdmin) return;
    const queue = addRaiseHandRequest(user.room, {
      userId: user.id,
      username: user.username,
      displayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl,
      requestedAt: Date.now()
    });
    io.to(user.room).emit('raiseHandQueueUpdated', { room: user.room, queue });
  });

  socket.on('cancelMicRaiseHand', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room) return;
    const queue = removeRaiseHandRequest(user.room, user.username);
    io.to(user.room).emit('raiseHandQueueUpdated', { room: user.room, queue });
  });

  socket.on('approveRaiseHand', ({ targetUsername }: { targetUsername: string }) => {
    const mod = users.find((u) => u.id === socket.id);
    if (!mod || !mod.room || (!deps.isSupremeHassan(mod) && !deps.hasPermission(mod.role, 'canLockVoice') && !deps.hasPermission(mod.role, 'canPullMic'))) {
      return;
    }
    const queue = removeRaiseHandRequest(mod.room, targetUsername);
    io.to(mod.room).emit('raiseHandQueueUpdated', { room: mod.room, queue });
    const targetLower = String(targetUsername || '').toLowerCase();
    const targetUser =
      users.find((u) => u.username.toLowerCase() === targetLower && u.room === mod.room) ||
      sharedClusterStore
        .getRemotePresenceUsers<TUser>()
        .find((u) => typeof u.username === 'string' && u.username.toLowerCase() === targetLower && u.room === mod.room);
    if (targetUser?.id) {
      io.to(targetUser.id).emit('raiseHandApproved', { room: mod.room, by: mod.username });
    }
  });

  socket.on('dismissRaiseHand', ({ targetUsername }: { targetUsername: string }) => {
    const mod = users.find((u) => u.id === socket.id);
    if (!mod || !mod.room || (!deps.isSupremeHassan(mod) && !deps.hasPermission(mod.role, 'canLockVoice') && !deps.hasPermission(mod.role, 'canPullMic'))) {
      return;
    }
    const queue = removeRaiseHandRequest(mod.room, targetUsername);
    io.to(mod.room).emit('raiseHandQueueUpdated', { room: mod.room, queue });
  });
}
