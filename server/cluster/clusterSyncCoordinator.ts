import type { Server as SocketIOServer } from 'socket.io';
import {
  sharedClusterStore,
  type ClusterModerationSnapshot
} from './sharedClusterStore.ts';
import {
  setRaiseHandQueueState,
  setWatchTogetherState,
  type RaiseHandEntry,
  type WatchTogetherState
} from '../audio/sfuAdapter.ts';
import {
  setActiveLiveRoomQuizFromCluster,
  setChallenge1v1FromCluster,
  type LiveRoomQuizRound,
  type RoomChallenge1v1
} from '../games/serverGamesEngine.ts';
import { dataManager } from '../data/dataAdapter.ts';

export interface ClusterCoordinatorUser {
  id: string;
  username: string;
  displayName?: string;
  role: string;
  room: string;
  likes: number;
  ipAddress?: string;
  deviceFingerprint?: string;
  isJailed?: boolean;
  isTextMuted?: boolean;
  isVoiceMutedByAdmin?: boolean;
  micSlot?: number | null;
  isVoice?: boolean;
  sessionToken?: string;
  [key: string]: unknown;
}

export interface ClusterCoordinatorSession {
  sessionToken: string;
  user: ClusterCoordinatorUser;
  isExplicitlyLoggedOut?: boolean;
  [key: string]: unknown;
}

export interface ClusterCoordinatorPoll {
  id: string;
  room: string;
  question: string;
  createdBy: string;
  createdAt: number;
  expiresAt?: number;
  isClosed?: boolean;
  options: Array<{ id: string; text: string; voters: string[] }>;
}

export interface ClusterCoordinatorPinnedEntry {
  id: string;
  username: string;
  displayName?: string;
  text: string;
  pinnedBy?: string;
  time?: string;
  timestamp?: number;
  pinnedAt: number;
}

export interface ClusterCoordinatorPrivateCall {
  callId: string;
  callerSocketId: string;
  callerUsername: string;
  calleeSocketId: string;
  calleeUsername: string;
  callType: 'audio' | 'video';
  accepted: boolean;
  createdAt: number;
  acceptedAt?: number;
  ringTimer?: ReturnType<typeof setTimeout>;
  disconnectTimer?: ReturnType<typeof setTimeout>;
}

export interface ClusterSyncCoordinatorDeps {
  io: SocketIOServer;
  users: ClusterCoordinatorUser[];
  activeSessions: Map<string, ClusterCoordinatorSession>;
  usernameToSessionMap: Map<string, string>;
  revokedSessionTokens: Map<string, number>;
  roomMicSlots: Record<string, Array<{ slotNumber: number; user: ClusterCoordinatorUser | null }>>;
  chatHistory: Array<{ id: string; room: string; text?: string; timestamp?: number; [key: string]: unknown }>;
  activeLiveBroadcasts: Map<string, Record<string, unknown> & { broadcasterId: string; viewers: string[] }>;
  watchTogetherPullCooldown: Map<string, number>;
  activePrivateCalls: Map<string, ClusterCoordinatorPrivateCall>;
  loggedCallIds: Set<string>;
  roomPollsMap: Map<string, ClusterCoordinatorPoll[]>;
  roomPinnedMessages: Record<string, { id: string; username: string; text: string } | null>;
  roomPinnedMessagesMulti: Record<string, ClusterCoordinatorPinnedEntry[]>;
  roomSettingsMap: Record<string, Record<string, unknown>>;
  offlinePrivateMessages: Map<string, Array<Record<string, unknown>>>;
  privateChatHistory: Map<string, Array<{ id: string; toUsername: string; text?: string; status?: string; readAt?: number; isEdited?: boolean; [key: string]: unknown }>>;
  userLikeCooldownMap: Map<string, number>;
  kickedCooldownMap: Map<string, number>;
  registeredMembers: Record<string, { likes?: number; [key: string]: unknown }>;
  getChatRooms: () => Array<Record<string, unknown>>;
  setChatRooms: (rooms: Array<Record<string, unknown>>) => void;
  revokeUserSessionTokens: (opts: {
    sessionToken?: string;
    username?: string;
    bumpVersion?: boolean;
    excludeToken?: string;
    skipClusterBroadcast?: boolean;
  }) => void;
  broadcastAllUsers: () => void;
  broadcastRoomsUpdate: () => void;
  broadcastRoomMicSlots: (room: string, opts?: { skipClusterSync?: boolean }) => void;
  getChatRoomsWithLiveCounts: () => unknown[];
  getRoomStatistics: () => unknown;
  pruneRoomChatHistory: (room: string) => void;
  prunePrivateChatHistory: (pairKey?: string) => void;
  saveHistory: (opts?: { skipClusterSync?: boolean }) => void;
  saveWatchTogetherStates: () => void;
  saveRoomPolls: (opts?: { skipClusterSync?: boolean }) => void;
  saveRoomPinnedMessages: (opts?: { roomId?: string; skipClusterSync?: boolean }) => void;
  saveRoomSettings: (opts?: { roomId?: string; skipClusterSync?: boolean }) => void;
  saveOfflinePrivateMessages: (opts?: { usernameLower?: string; skipClusterSync?: boolean }) => void;
  savePrivateChatHistory: () => void;
  bumpWatchTogetherRoomSeq: (roomId?: string) => number;
  clearPrivateCallSession: (callId: string, opts?: { skipClusterSync?: boolean }) => unknown;
  clearRoomQuizExpiryTimer: (roomId: string) => void;
  applyClusterModerationSnapshot: (snapshot: ClusterModerationSnapshot) => void;
  scheduleClusterPresenceSync: () => void;
}

export function registerClusterSyncSubscriptions(deps: ClusterSyncCoordinatorDeps): void {
  const { io, users, activeSessions, usernameToSessionMap, revokedSessionTokens } = deps;

  sharedClusterStore.onSessionRevocation((evt) => {
    deps.revokeUserSessionTokens({
      sessionToken: evt.sessionToken,
      username: evt.username,
      bumpVersion: evt.bumpVersion,
      excludeToken: evt.excludeToken,
      skipClusterBroadcast: true
    });
  });

  sharedClusterStore.onClusterSessionSync((evt) => {
    if (!evt.sessionToken) return;
    if (evt.op === 'delete') {
      const existing = activeSessions.get(evt.sessionToken);
      activeSessions.delete(evt.sessionToken);
      if (existing?.user?.username) {
        const lower = existing.user.username.trim().toLowerCase();
        if (usernameToSessionMap.get(lower) === evt.sessionToken) {
          usernameToSessionMap.delete(lower);
        }
      }
      return;
    }
    if (evt.op === 'upsert' && evt.session) {
      const remoteSess = evt.session as unknown as ClusterCoordinatorSession;
      if (
        remoteSess?.sessionToken &&
        remoteSess?.user?.username &&
        !remoteSess.isExplicitlyLoggedOut &&
        !revokedSessionTokens.has(remoteSess.sessionToken)
      ) {
        activeSessions.set(remoteSess.sessionToken, remoteSess);
        usernameToSessionMap.set(remoteSess.user.username.trim().toLowerCase(), remoteSess.sessionToken);
      }
    }
  });

  sharedClusterStore.onClusterPresenceSync(() => {
    deps.broadcastAllUsers();
    deps.broadcastRoomsUpdate();
  });

  sharedClusterStore.onClusterRoomsSync((remoteRooms) => {
    if (!Array.isArray(remoteRooms) || remoteRooms.length === 0) return;
    deps.setChatRooms(remoteRooms);
    dataManager.saveChatRooms(remoteRooms);
    io.emit('roomsUpdated', deps.getChatRoomsWithLiveCounts());
    io.emit('roomStatsUpdated', deps.getRoomStatistics());
  });

  sharedClusterStore.onClusterVoiceSlotsSync((evt) => {
    if (!evt.room) return;
    if (!Array.isArray(evt.slots) || evt.slots.length === 0) {
      delete deps.roomMicSlots[evt.room];
    } else {
      deps.roomMicSlots[evt.room] = evt.slots.map((slot) => ({
        slotNumber: Number(slot.slotNumber),
        user: slot.user ? (slot.user as unknown as ClusterCoordinatorUser) : null
      }));
    }
    deps.broadcastRoomMicSlots(evt.room, { skipClusterSync: true });
    deps.broadcastRoomsUpdate();
  });

  sharedClusterStore.onClusterRoomMessageEvent((evt) => {
    if (!evt || !evt.room || !evt.op) return;
    if (evt.op === 'upsert' && evt.message) {
      const incomingMsg = evt.message as { id: string; room: string; [key: string]: unknown };
      if (incomingMsg.id && !deps.chatHistory.some((m) => m.id === incomingMsg.id)) {
        deps.chatHistory.push(incomingMsg);
        deps.pruneRoomChatHistory(evt.room);
        deps.saveHistory({ skipClusterSync: true });
      }
      return;
    }
    if (evt.op === 'edit' && evt.messageId && typeof evt.newText === 'string') {
      const msg = deps.chatHistory.find((m) => m.id === evt.messageId);
      if (msg) {
        msg.text = evt.newText;
        msg.isEdited = evt.isEdited !== false;
        msg.updatedAt = typeof evt.ts === 'number' ? evt.ts : Date.now();
        deps.saveHistory({ skipClusterSync: true });
      }
      return;
    }
    if (evt.op === 'delete' && evt.messageId) {
      const idx = deps.chatHistory.findIndex((m) => m.id === evt.messageId);
      if (idx !== -1) {
        if (evt.showNotice) {
          const msg = deps.chatHistory[idx];
          const now = typeof evt.ts === 'number' ? evt.ts : Date.now();
          msg.isDeleted = true;
          msg.deletedAt = now;
          msg.updatedAt = now;
          msg.deletedBy = evt.deletedBy;
          msg.deletedByRole = evt.deletedByRole;
          msg.text = '';
          delete msg.mediaUrl;
          delete msg.mediaType;
          delete msg.mediaAlbum;
          delete msg.voiceNote;
          delete msg.replyTo;
          delete msg.reactions;
          delete msg.reactionUsers;
        } else {
          deps.chatHistory.splice(idx, 1);
        }
        deps.saveHistory({ skipClusterSync: true });
      }
      return;
    }
    if (evt.op === 'reaction' && evt.messageId) {
      const msg = deps.chatHistory.find((m) => m.id === evt.messageId);
      if (msg) {
        if (evt.reactions) msg.reactions = evt.reactions;
        if (evt.reactionUsers) msg.reactionUsers = evt.reactionUsers;
        msg.updatedAt = typeof evt.ts === 'number' ? evt.ts : Date.now();
        deps.saveHistory({ skipClusterSync: true });
      }
      return;
    }
    if (evt.op === 'clearRoom') {
      let removed = false;
      for (let i = deps.chatHistory.length - 1; i >= 0; i--) {
        if (deps.chatHistory[i].room === evt.room) {
          deps.chatHistory.splice(i, 1);
          removed = true;
        }
      }
      if (removed) {
        deps.saveHistory({ skipClusterSync: true });
      }
    }
  });

  sharedClusterStore.onClusterLiveBroadcastSync((evt) => {
    if (!evt || !evt.room || !evt.op) return;
    if (evt.op === 'upsert' && evt.broadcast) {
      deps.activeLiveBroadcasts.set(evt.room, evt.broadcast as unknown as Record<string, unknown> & { broadcasterId: string; viewers: string[] });
      return;
    }
    if (evt.op === 'delete') {
      deps.activeLiveBroadcasts.delete(evt.room);
      return;
    }
    const existing = deps.activeLiveBroadcasts.get(evt.room);
    if (!existing || !evt.viewerId) return;
    if (evt.op === 'viewerJoin') {
      if (!existing.viewers.includes(evt.viewerId)) {
        existing.viewers.push(evt.viewerId);
      }
      return;
    }
    if (evt.op === 'viewerLeave') {
      existing.viewers = existing.viewers.filter((id) => id !== evt.viewerId);
    }
  });

  sharedClusterStore.onClusterWatchTogetherSync((evt) => {
    if (!evt || !evt.op) return;
    if (evt.op === 'pullCooldown') {
      if (evt.usernameLower && typeof evt.until === 'number') {
        deps.watchTogetherPullCooldown.set(evt.usernameLower, evt.until);
      }
      return;
    }
    if (!evt.room) return;
    deps.bumpWatchTogetherRoomSeq(evt.room);
    if (evt.op === 'delete') {
      setWatchTogetherState(evt.room, null);
      deps.saveWatchTogetherStates();
      return;
    }
    if (evt.op === 'upsert' && evt.state) {
      setWatchTogetherState(evt.room, evt.state as unknown as WatchTogetherState);
      deps.saveWatchTogetherStates();
    }
  });

  sharedClusterStore.onClusterPrivateCallSync((evt) => {
    if (!evt || !evt.callId || !evt.op) return;
    if (evt.op === 'callLogged') {
      deps.loggedCallIds.add(evt.callId);
      if (deps.loggedCallIds.size > 2000) {
        const oldest = deps.loggedCallIds.values().next().value;
        if (oldest !== undefined) deps.loggedCallIds.delete(oldest);
      }
      return;
    }
    if (evt.op === 'delete') {
      deps.clearPrivateCallSession(evt.callId, { skipClusterSync: true });
      return;
    }
    if (evt.op === 'upsert' && evt.call) {
      const existing = deps.activePrivateCalls.get(evt.callId);
      if (existing) {
        existing.callerSocketId = evt.call.callerSocketId;
        existing.callerUsername = evt.call.callerUsername;
        existing.calleeSocketId = evt.call.calleeSocketId;
        existing.calleeUsername = evt.call.calleeUsername;
        existing.callType = evt.call.callType;
        existing.accepted = Boolean(evt.call.accepted);
        if (typeof evt.call.acceptedAt === 'number') {
          existing.acceptedAt = evt.call.acceptedAt;
        }
        if (existing.accepted) {
          if (existing.ringTimer) {
            clearTimeout(existing.ringTimer);
            existing.ringTimer = undefined;
          }
          if (existing.disconnectTimer) {
            clearTimeout(existing.disconnectTimer);
            existing.disconnectTimer = undefined;
          }
        }
      } else {
        deps.activePrivateCalls.set(evt.callId, {
          callId: evt.call.callId,
          callerSocketId: evt.call.callerSocketId,
          callerUsername: evt.call.callerUsername,
          calleeSocketId: evt.call.calleeSocketId,
          calleeUsername: evt.call.calleeUsername,
          callType: evt.call.callType,
          accepted: Boolean(evt.call.accepted),
          createdAt: evt.call.createdAt,
          ...(typeof evt.call.acceptedAt === 'number' ? { acceptedAt: evt.call.acceptedAt } : {})
        });
      }
    }
  });

  sharedClusterStore.onClusterRaiseHandSync((evt) => {
    if (!evt.room) return;
    setRaiseHandQueueState(evt.room, (evt.data || []) as unknown as RaiseHandEntry[]);
  });

  sharedClusterStore.onClusterRoomPollsSync((evt) => {
    if (!evt.room) return;
    const list = Array.isArray(evt.data) ? (evt.data as unknown as ClusterCoordinatorPoll[]) : [];
    if (list.length === 0) deps.roomPollsMap.delete(evt.room);
    else deps.roomPollsMap.set(evt.room, list);
    deps.saveRoomPolls({ skipClusterSync: true });
  });

  sharedClusterStore.onClusterRoomPinnedSync((evt) => {
    if (!evt.room) return;
    const list = Array.isArray(evt.data) ? (evt.data as unknown as ClusterCoordinatorPinnedEntry[]) : [];
    if (list.length === 0) {
      delete deps.roomPinnedMessagesMulti[evt.room];
      deps.roomPinnedMessages[evt.room] = null;
    } else {
      deps.roomPinnedMessagesMulti[evt.room] = list;
      const top = list[0];
      deps.roomPinnedMessages[evt.room] = top ? { id: top.id, username: top.username, text: top.text } : null;
    }
    deps.saveRoomPinnedMessages({ roomId: evt.room, skipClusterSync: true });
  });

  sharedClusterStore.onClusterRoomSettingsSync((evt) => {
    if (!evt.room) return;
    if (!evt.data) {
      delete deps.roomSettingsMap[evt.room];
    } else {
      deps.roomSettingsMap[evt.room] = { ...(deps.roomSettingsMap[evt.room] || {}), ...evt.data };
    }
    deps.saveRoomSettings({ skipClusterSync: true });
  });

  sharedClusterStore.onClusterRoomQuizSync((evt) => {
    if (!evt.room) return;
    const round = evt.data ? (evt.data as unknown as LiveRoomQuizRound) : null;
    if (!round || round.winnerUsername) {
      deps.clearRoomQuizExpiryTimer(evt.room);
    }
    setActiveLiveRoomQuizFromCluster(evt.room, round);
  });

  sharedClusterStore.onClusterChallenge1v1Sync((evt) => {
    if (!evt.challengeId) return;
    if (evt.op === 'delete') {
      setChallenge1v1FromCluster(evt.challengeId, null);
    } else if (evt.challenge) {
      setChallenge1v1FromCluster(evt.challengeId, evt.challenge as unknown as RoomChallenge1v1);
    }
  });

  sharedClusterStore.onClusterModerationSync((evt) => {
    if (evt?.snapshot) {
      deps.applyClusterModerationSnapshot(evt.snapshot);
    }
  });

  sharedClusterStore.onClusterPrivateSocialSync((evt) => {
    if (!evt || !evt.op) return;
    if (evt.op === 'offlinePm' && evt.usernameLower) {
      const msgs = Array.isArray(evt.messages) ? evt.messages : [];
      if (msgs.length === 0) deps.offlinePrivateMessages.delete(evt.usernameLower);
      else deps.offlinePrivateMessages.set(evt.usernameLower, msgs);
      deps.saveOfflinePrivateMessages({ skipClusterSync: true });
      return;
    }
    if (evt.op === 'pmHistoryAdd' && evt.pairKey && evt.message) {
      const msg = evt.message as { id: string; toUsername: string; [key: string]: unknown };
      if (!msg.id) return;
      if (!deps.privateChatHistory.has(evt.pairKey)) {
        deps.privateChatHistory.set(evt.pairKey, []);
      }
      const list = deps.privateChatHistory.get(evt.pairKey)!;
      if (!list.some((m) => m.id === msg.id)) {
        list.push(msg);
        deps.prunePrivateChatHistory(evt.pairKey);
        deps.savePrivateChatHistory();
      }
      return;
    }
    if (evt.op === 'pmHistoryEdit' && evt.messageId && typeof evt.newText === 'string') {
      for (const list of deps.privateChatHistory.values()) {
        const target = list.find((m) => m.id === evt.messageId);
        if (target) {
          target.text = evt.newText;
          target.isEdited = true;
          deps.savePrivateChatHistory();
          break;
        }
      }
      return;
    }
    if (evt.op === 'pmHistoryDelete' && evt.messageId) {
      for (const list of deps.privateChatHistory.values()) {
        const idx = list.findIndex((m) => m.id === evt.messageId);
        if (idx !== -1) {
          list.splice(idx, 1);
          deps.savePrivateChatHistory();
          break;
        }
      }
      return;
    }
    if (evt.op === 'pmHistoryRead' && evt.pairKey && evt.readerUsername) {
      const list = deps.privateChatHistory.get(evt.pairKey);
      if (list) {
        const readerLow = evt.readerUsername.toLowerCase();
        let changed = false;
        list.forEach((m) => {
          if (m.toUsername?.toLowerCase() === readerLow && m.status !== 'read') {
            m.status = 'read';
            m.readAt = evt.ts;
            changed = true;
          }
        });
        if (changed) deps.savePrivateChatHistory();
      }
      return;
    }
    if (evt.op === 'userLikes' && evt.username && typeof evt.likes === 'number') {
      if (evt.cooldownKey && typeof evt.cooldownTs === 'number') {
        deps.userLikeCooldownMap.set(evt.cooldownKey, evt.cooldownTs);
      }
      const targetLow = evt.username.trim().toLowerCase();
      users.forEach((u) => {
        if (u.username.trim().toLowerCase() === targetLow) {
          u.likes = evt.likes!;
        }
      });
      for (const [k, m] of Object.entries(deps.registeredMembers)) {
        if (k.toLowerCase() === targetLow && m) {
          m.likes = evt.likes;
        }
      }
    }
  });
}

export async function hydrateAllClusterStates(deps: ClusterSyncCoordinatorDeps): Promise<void> {
  const [
    clusterRooms,
    clusterSessions,
    clusterVoiceSlots,
    clusterRecentMessages,
    clusterLiveBroadcasts,
    clusterWatchTogether,
    clusterPrivateCalls,
    clusterRaiseHand,
    clusterRoomPolls,
    clusterRoomPinned,
    clusterRoomSettings,
    clusterRoomQuizzes,
    clusterChallenges,
    clusterModeration,
    clusterOfflinePms,
    clusterLikeCooldowns
  ] = await Promise.all([
    sharedClusterStore.hydrateClusterRooms<Record<string, unknown>>(),
    sharedClusterStore.hydrateClusterSessions<ClusterCoordinatorSession>(),
    sharedClusterStore.hydrateClusterVoiceSlots<{ slotNumber: number; user: ClusterCoordinatorUser | null }>(),
    sharedClusterStore.hydrateClusterRecentMessages<{ id: string; room: string; timestamp?: number; [key: string]: unknown }>(),
    sharedClusterStore.hydrateClusterLiveBroadcasts<Record<string, unknown> & { broadcasterId: string; viewers: string[] }>(),
    sharedClusterStore.hydrateClusterWatchTogether<WatchTogetherState>(),
    sharedClusterStore.hydrateClusterPrivateCalls(),
    sharedClusterStore.hydrateClusterRaiseHandQueues<RaiseHandEntry[]>(),
    sharedClusterStore.hydrateClusterRoomPolls<ClusterCoordinatorPoll[]>(),
    sharedClusterStore.hydrateClusterRoomPinned<ClusterCoordinatorPinnedEntry[]>(),
    sharedClusterStore.hydrateClusterRoomSettings<Record<string, unknown>>(),
    sharedClusterStore.hydrateClusterRoomQuizzes<LiveRoomQuizRound>(),
    sharedClusterStore.hydrateClusterChallenges1v1<RoomChallenge1v1>(),
    sharedClusterStore.hydrateClusterModerationSnapshot(),
    sharedClusterStore.hydrateClusterOfflinePms<Array<Record<string, unknown>>>(),
    sharedClusterStore.hydrateClusterLikeCooldowns()
  ]);

  if (Array.isArray(clusterRooms) && clusterRooms.length > 0) {
    deps.setChatRooms(clusterRooms);
  }
  if (clusterSessions && typeof clusterSessions === 'object') {
    for (const sess of Object.values(clusterSessions)) {
      if (
        sess &&
        sess.sessionToken &&
        sess.user?.username &&
        !sess.isExplicitlyLoggedOut &&
        !deps.revokedSessionTokens.has(sess.sessionToken) &&
        !deps.activeSessions.has(sess.sessionToken)
      ) {
        deps.activeSessions.set(sess.sessionToken, sess);
        deps.usernameToSessionMap.set(sess.user.username.trim().toLowerCase(), sess.sessionToken);
      }
    }
  }
  if (clusterVoiceSlots && typeof clusterVoiceSlots === 'object') {
    for (const [roomKey, slots] of Object.entries(clusterVoiceSlots)) {
      if (Array.isArray(slots) && slots.length > 0) {
        deps.roomMicSlots[roomKey] = slots.map((s) => ({
          slotNumber: Number(s.slotNumber),
          user: s.user || null
        }));
      }
    }
  }
  if (Array.isArray(clusterRecentMessages) && clusterRecentMessages.length > 0) {
    const existingIds = new Set(deps.chatHistory.map((m) => m.id));
    let mergedCount = 0;
    for (const msg of clusterRecentMessages) {
      if (msg && msg.id && !existingIds.has(msg.id)) {
        deps.chatHistory.push(msg);
        existingIds.add(msg.id);
        mergedCount++;
      }
    }
    if (mergedCount > 0) {
      deps.chatHistory.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    }
  }
  if (clusterLiveBroadcasts && typeof clusterLiveBroadcasts === 'object') {
    for (const [roomKey, broadcast] of Object.entries(clusterLiveBroadcasts)) {
      if (broadcast && broadcast.broadcasterId) {
        deps.activeLiveBroadcasts.set(roomKey, broadcast);
      }
    }
  }
  if (clusterWatchTogether && typeof clusterWatchTogether === 'object') {
    for (const [roomKey, wtState] of Object.entries(clusterWatchTogether)) {
      if (wtState && wtState.videoId) {
        setWatchTogetherState(roomKey, wtState);
      }
    }
  }
  if (clusterPrivateCalls && typeof clusterPrivateCalls === 'object') {
    for (const [callIdKey, callRec] of Object.entries(clusterPrivateCalls)) {
      if (callRec && callRec.callId && !deps.activePrivateCalls.has(callIdKey)) {
        deps.activePrivateCalls.set(callIdKey, {
          callId: callRec.callId,
          callerSocketId: callRec.callerSocketId,
          callerUsername: callRec.callerUsername,
          calleeSocketId: callRec.calleeSocketId,
          calleeUsername: callRec.calleeUsername,
          callType: callRec.callType,
          accepted: Boolean(callRec.accepted),
          createdAt: callRec.createdAt,
          ...(typeof callRec.acceptedAt === 'number' ? { acceptedAt: callRec.acceptedAt } : {})
        });
      }
    }
  }
  for (const [roomKey, queue] of Object.entries(clusterRaiseHand || {})) {
    if (Array.isArray(queue) && queue.length > 0) {
      setRaiseHandQueueState(roomKey, queue);
    }
  }
  for (const [roomKey, polls] of Object.entries(clusterRoomPolls || {})) {
    if (Array.isArray(polls) && polls.length > 0) {
      deps.roomPollsMap.set(roomKey, polls);
    }
  }
  for (const [roomKey, pinnedList] of Object.entries(clusterRoomPinned || {})) {
    if (Array.isArray(pinnedList) && pinnedList.length > 0) {
      deps.roomPinnedMessagesMulti[roomKey] = pinnedList;
      const top = pinnedList[0];
      deps.roomPinnedMessages[roomKey] = top ? { id: top.id, username: top.username, text: top.text } : null;
    }
  }
  for (const [roomKey, settings] of Object.entries(clusterRoomSettings || {})) {
    if (settings && typeof settings === 'object') {
      deps.roomSettingsMap[roomKey] = { ...(deps.roomSettingsMap[roomKey] || {}), ...settings };
    }
  }
  for (const [roomKey, round] of Object.entries(clusterRoomQuizzes || {})) {
    if (round && round.id) {
      setActiveLiveRoomQuizFromCluster(roomKey, round);
    }
  }
  for (const [challengeId, ch] of Object.entries(clusterChallenges || {})) {
    if (ch && ch.id) {
      setChallenge1v1FromCluster(challengeId, ch);
    }
  }
  if (clusterModeration) {
    deps.applyClusterModerationSnapshot(clusterModeration);
  }
  for (const [userKey, msgs] of Object.entries(clusterOfflinePms || {})) {
    if (Array.isArray(msgs) && msgs.length > 0) {
      deps.offlinePrivateMessages.set(userKey, msgs);
    }
  }
  for (const [cooldownKey, ts] of Object.entries(clusterLikeCooldowns || {})) {
    const existingTs = deps.userLikeCooldownMap.get(cooldownKey) || 0;
    if (ts > existingTs) {
      deps.userLikeCooldownMap.set(cooldownKey, ts);
    }
  }

  deps.scheduleClusterPresenceSync();
}
