/**
 * نظام البوتات الاحترافي — التواجد الحي، مؤشرات الكتابة، إرسال الرسائل، والانتقال التلقائي
 */
import type {
  ActiveTriviaRound,
  BotEngineContext,
  BotEngineMessage,
  BotEnginePrivateMessage,
  BotEngineUser,
  BotRecord,
  BotReplyRule,
  BotSettings,
  BotStatus,
  PmQueueEntry,
  RoomQueueEntry,
  RoomTypingPayload
} from './botMatchingAndContent.ts';
import {
  DEFAULT_FALLBACK_BOT_AVATAR
} from './botMatchingAndContent.ts';
import { exportConversationMemory } from '../../botAi.ts';

export interface BotEngineRuntime {
  ctx: BotEngineContext;
  getBots: () => BotRecord[];
  setBots: (next: BotRecord[]) => void;
  getSettings: () => BotSettings;
  setSettings: (next: BotSettings) => void;
  getReplies: () => BotReplyRule[];
  setReplies: (next: BotReplyRule[]) => void;
  perBotHopTimers: Map<string, ReturnType<typeof setTimeout>>;
  perBotRejoinTimers: Map<string, ReturnType<typeof setTimeout>>;
  welcomeTimers: Set<ReturnType<typeof setTimeout>>;
  kickedBotsPendingRejoin: Set<string>;
  roomLastBotHopArrivalAt: Map<string, number>;
  welcomeCooldowns: Map<string, number>;
  replyCooldowns: Map<string, number>;
  activeConversations: Map<string, { botId: string; updatedAt: number }>;
  ambientSilenceUntil: Map<string, number>;
  roomAmbientLastReplyAt: Map<string, number>;
  roomLastAmbientBotIdx: Map<string, number>;
  roomQueues: Map<string, RoomQueueEntry>;
  pmQueues: Map<string, PmQueueEntry>;
  activeRoomTypingTimers: Map<
    string,
    { interval: ReturnType<typeof setInterval>; botMeta: RoomTypingPayload; roomId: string }
  >;
  activePmTypingTimers: Map<
    string,
    { interval: ReturnType<typeof setInterval>; botRecord: BotRecord; sender: BotEngineUser }
  >;
  botDailyReplyCounts: Map<string, number>;
  activeBotTriviaByRoom: Map<string, ActiveTriviaRound>;
  ACTIVE_CONVERSATION_TTL_MS: number;
  TYPING_HEARTBEAT_MS: number;
  MIN_TYPING_PREVIEW_MS: number;
  AMBIENT_ROOM_COOLDOWN_MS: number;
  notifyStateChanged: () => void;
  consumeBotReplyBudget: (botRecord: BotRecord | undefined) => boolean;
}

export function createBotPresenceAndTyping(runtime: BotEngineRuntime) {
  const {
    ctx,
    getBots,
    getSettings,
    perBotHopTimers,
    perBotRejoinTimers,
    kickedBotsPendingRejoin,
    roomLastBotHopArrivalAt,
    activeConversations,
    roomQueues,
    pmQueues,
    activeRoomTypingTimers,
    activePmTypingTimers,
    ACTIVE_CONVERSATION_TTL_MS,
    TYPING_HEARTBEAT_MS
  } = runtime;

  const {
    io,
    dataManager,
    users,
    registeredMembers,
    chatRooms,
    chatHistory,
    getCurrentTimeString,
    saveHistory,
    pruneRoomChatHistory,
    saveMembers,
    broadcastRoomUsers,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastRoomsUpdate,
    hashPassword,
    privateChatHistory,
    getPmPairKey,
    savePrivateChatHistory,
    offlinePrivateMessages,
    saveOfflinePrivateMessages,
    assignOrGetFlagNumber,
    publishRoomChatUpsert
  } = ctx;

  function resolveValidRoom(roomId?: string | null): string {
    if (roomId && Array.isArray(chatRooms) && chatRooms.some((r) => r.id === roomId)) {
      return roomId;
    }
    return chatRooms[0]?.id || 'الغرفة العامة';
  }

  function getBotLiveId(botId: string): string {
    return `bot-${botId}`;
  }

  function clearBotHopTimer(botId: string): void {
    const t = perBotHopTimers.get(botId);
    if (t) {
      clearTimeout(t);
      perBotHopTimers.delete(botId);
    }
  }

  function clearBotRejoinTimer(botId: string): void {
    const t = perBotRejoinTimers.get(botId);
    if (t) {
      clearTimeout(t);
      perBotRejoinTimers.delete(botId);
    }
    kickedBotsPendingRejoin.delete(botId);
  }

  function clearAllTimers(): void {
    for (const id of Array.from(perBotHopTimers.keys())) {
      clearBotHopTimer(id);
    }
    for (const id of Array.from(perBotRejoinTimers.keys())) {
      clearBotRejoinTimer(id);
    }
    for (const entry of activeRoomTypingTimers.values()) {
      clearInterval(entry.interval);
    }
    activeRoomTypingTimers.clear();
    for (const entry of activePmTypingTimers.values()) {
      clearInterval(entry.interval);
    }
    activePmTypingTimers.clear();
    for (const rq of roomQueues.values()) {
      if (rq.timer) clearTimeout(rq.timer);
    }
    roomQueues.clear();
    for (const pq of pmQueues.values()) {
      if (pq.timer) clearTimeout(pq.timer);
    }
    pmQueues.clear();
    for (const wt of runtime.welcomeTimers) {
      clearTimeout(wt);
    }
    runtime.welcomeTimers.clear();
  }

  function saveBots(): void {
    dataManager.save('bots', getBots()).catch((err) => {
      console.error('[BotEngine] Error saving bots:', err);
    });
  }

  function saveBotSettings(): void {
    dataManager.save('bot_settings', getSettings()).catch((err) => {
      console.error('[BotEngine] Error saving bot_settings:', err);
    });
  }

  function saveBotReplies(): void {
    dataManager.save('botReplies', runtime.getReplies()).catch((err) => {
      console.error('[BotEngine] Error saving botReplies:', err);
    });
  }

  function saveBotConversations(): void {
    const now = Date.now();
    const sessions: Record<string, { botId: string; updatedAt: number }> = {};
    for (const [k, v] of activeConversations.entries()) {
      if (v && v.botId && now - (Number(v.updatedAt) || 0) <= ACTIVE_CONVERSATION_TTL_MS) {
        sessions[k] = { botId: v.botId, updatedAt: Number(v.updatedAt) || now };
      } else {
        activeConversations.delete(k);
      }
    }
    const payload = {
      sessions,
      memories: exportConversationMemory()
    };
    dataManager.save('bot_conversations', payload).catch((err) => {
      console.error('[BotEngine] Error saving bot_conversations:', err);
    });
  }

  function mapStatusToPresence(status: BotStatus | string): { presenceState: string; isGhost: boolean } {
    switch (status) {
      case 'away':
        return { presenceState: 'away', isGhost: false };
      case 'offline':
        return { presenceState: 'offline', isGhost: false };
      case 'hidden':
        return { presenceState: 'online', isGhost: true };
      case 'online':
      default:
        return { presenceState: 'online', isGhost: false };
    }
  }

  function emitBotEnterMessage(bot: BotRecord, roomId: string): void {
    if (!bot || !roomId || bot.status === 'hidden') return;
    const entryMessage: BotEngineMessage = {
      id: `enter-bot-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      room: roomId,
      username: bot.username,
      avatarUrl: bot.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR,
      nameBannerUrl: '',
      flag: bot.flag || '🇸🇦',
      badge: `${roomId} Room | دخل الى`,
      badgeColor: 'text-amber-400',
      text: `دخل ${bot.username} إلى ${roomId} أهلاً وسهلاً 🦅`,
      time: getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(entryMessage);
    publishRoomChatUpsert?.(entryMessage);
    pruneRoomChatHistory(roomId);
    saveHistory();
    io.to(roomId).emit('message', entryMessage);
  }

  function emitBotLeaveMessage(bot: BotRecord, oldRoom: string, newRoom: string | null = null): void {
    if (!bot || !oldRoom || bot.status === 'hidden') return;
    const leaveMessage: BotEngineMessage = {
      id: `leave-bot-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      room: oldRoom,
      username: bot.username,
      avatarUrl: bot.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR,
      nameBannerUrl: '',
      flag: bot.flag || '🇸🇦',
      badge: newRoom ? `${newRoom} | انتقل إلى` : 'مغادرة 🚪',
      badgeColor: 'text-amber-400',
      text: newRoom
        ? `غادر ${bot.username} وانتقل إلى غرفة [${newRoom}] 🚪`
        : `غادر ${bot.username} الغرفة 🚪`,
      time: getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(leaveMessage);
    publishRoomChatUpsert?.(leaveMessage);
    pruneRoomChatHistory(oldRoom);
    saveHistory();
    io.to(oldRoom).emit('message', leaveMessage);
  }

  function upsertRegisteredMemberForBot(bot: BotRecord & { name?: string }, oldUsername?: string): void {
    const botUsername = String(bot?.username || bot?.name || '').trim();
    if (!bot || !botUsername) return;
    if (!bot.username) bot.username = botUsername;

    const cleanOld = typeof oldUsername === 'string' ? oldUsername.trim() : '';
    if (cleanOld && cleanOld.toLowerCase() !== botUsername.toLowerCase()) {
      const oldKey = Object.keys(registeredMembers).find((k) => k.toLowerCase() === cleanOld.toLowerCase());
      if (oldKey && registeredMembers[oldKey]?.isBot) {
        delete registeredMembers[oldKey];
      }
    }

    const existingKey = Object.keys(registeredMembers).find((k) => k.toLowerCase() === botUsername.toLowerCase());
    const targetKey = existingKey || botUsername;
    const prev = registeredMembers[targetKey];

    const botFlag = bot.flag || prev?.flag || '🇸🇦';
    const assignedFlagNumber =
      typeof assignOrGetFlagNumber === 'function'
        ? assignOrGetFlagNumber(targetKey, botFlag)
        : prev?.flagNumber || bot.flagNumber;
    if (assignedFlagNumber) {
      bot.flagNumber = assignedFlagNumber;
    }

    registeredMembers[targetKey] = {
      ...(prev || {}),
      password: prev?.password || hashPassword(`bot-secret-${bot.id}`),
      originalUsername: prev?.originalUsername || targetKey,
      registeredAt: prev?.registeredAt || bot.createdAt || Date.now(),
      displayName: bot.username,
      role: 'member',
      flag: botFlag,
      flagNumber: assignedFlagNumber || prev?.flagNumber,
      flagNumbersByFlag: {
        ...(prev?.flagNumbersByFlag || {}),
        ...(assignedFlagNumber ? { [botFlag]: assignedFlagNumber } : {})
      },
      statusQuote: bot.statusQuote || 'أهلاً بكم في الشات',
      avatarUrl: bot.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR,
      likes: prev?.likes ?? 100,
      points: prev?.points ?? 500,
      isBot: true,
      lastSeen: Date.now()
    };
    saveMembers();
  }

  function removeLiveUserForBot(botId: string): string[] {
    const liveId = getBotLiveId(botId);
    const affectedRooms = new Set<string>();
    for (let i = users.length - 1; i >= 0; i--) {
      if (users[i].id === liveId) {
        if (users[i].room) affectedRooms.add(users[i].room);
        users.splice(i, 1);
      }
    }
    return Array.from(affectedRooms);
  }

  function syncBotLiveUser(bot: BotRecord): { oldRoom: string | null; newRoom: string | null; changed: boolean } {
    const botSettings = getSettings();
    const liveId = getBotLiveId(bot.id);
    const shouldBeActive = Boolean(botSettings.globalEnabled && bot.enabled && !kickedBotsPendingRejoin.has(bot.id));

    const existingIdx = users.findIndex((u) => u.id === liveId);
    const oldRoom = existingIdx !== -1 ? users[existingIdx].room : null;

    if (!shouldBeActive) {
      if (existingIdx !== -1) {
        users.splice(existingIdx, 1);
      }
      clearBotHopTimer(bot.id);
      return { oldRoom, newRoom: null, changed: existingIdx !== -1 };
    }

    const targetRoom = resolveValidRoom(bot.currentRoom || bot.defaultRoom);
    if (bot.currentRoom !== targetRoom) {
      bot.currentRoom = targetRoom;
    }

    const { presenceState, isGhost } = mapStatusToPresence(bot.status);
    const regEntry = registeredMembers[bot.username];
    const resolvedFlag = bot.flag || regEntry?.flag || '🇸🇦';
    const resolvedFlagNumber =
      typeof assignOrGetFlagNumber === 'function'
        ? assignOrGetFlagNumber(bot.username, resolvedFlag)
        : bot.flagNumber || regEntry?.flagNumber;
    if (resolvedFlagNumber) {
      bot.flagNumber = resolvedFlagNumber;
    }

    const liveObj: BotEngineUser = {
      id: liveId,
      username: bot.username,
      room: targetRoom,
      avatarSeed: bot.username,
      avatarUrl: bot.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR,
      statusQuote: bot.statusQuote,
      flag: resolvedFlag,
      flagNumber: resolvedFlagNumber,
      role: 'member',
      likes: regEntry?.likes ?? 100,
      points: regEntry?.points ?? 500,
      isVoice: false,
      micSlot: null,
      isMuted: false,
      isTextMuted: false,
      isSpeaking: false,
      presenceState,
      isGhost,
      isBot: true,
      joinedAt: existingIdx !== -1 ? users[existingIdx].joinedAt : Date.now(),
      lastActiveTime: Date.now()
    };

    if (existingIdx !== -1) {
      users[existingIdx] = liveObj;
    } else {
      users.push(liveObj);
    }

    scheduleBotHopTimer(bot);
    return { oldRoom, newRoom: targetRoom, changed: true };
  }

  function broadcastPresenceForRooms(roomsSet: Set<string | null | undefined>): void {
    for (const r of roomsSet) {
      if (r) broadcastRoomUsers(r);
    }
    broadcastAllUsers();
    broadcastRoomsUpdate();
  }

  function syncAllBotsToChat(): void {
    const bots = getBots();
    const affectedRooms = new Set<string | null | undefined>();
    const validLiveIds = new Set(bots.filter((b) => b && b.id && b.username).map((b) => getBotLiveId(b.id)));
    for (let i = users.length - 1; i >= 0; i--) {
      if (users[i]?.isBot && !validLiveIds.has(users[i].id)) {
        if (users[i].room) affectedRooms.add(users[i].room);
        users.splice(i, 1);
      }
    }
    for (const bot of bots) {
      if (!bot || !bot.username) continue;
      try {
        upsertRegisteredMemberForBot(bot);
        const { oldRoom, newRoom } = syncBotLiveUser(bot);
        if (oldRoom) affectedRooms.add(oldRoom);
        if (newRoom) affectedRooms.add(newRoom);
      } catch (err) {
        console.error(`[BotEngine] Error syncing bot "${bot?.username || bot?.id}":`, err);
      }
    }
    broadcastPresenceForRooms(affectedRooms);
  }

  function getBotTypingPayload(
    botUserOrRecord: { id?: string; username?: string; avatarUrl?: string; flag?: string },
    roomId: string,
    isTyping: boolean
  ): RoomTypingPayload {
    const rec = getBots().find(
      (b) =>
        b.id === botUserOrRecord?.id ||
        getBotLiveId(b.id) === botUserOrRecord?.id ||
        b.username.toLowerCase() === String(botUserOrRecord?.username || '').toLowerCase()
    );
    const liveId = rec ? getBotLiveId(rec.id) : botUserOrRecord?.id || `bot-${botUserOrRecord?.username || 'bot'}`;
    const username = rec?.username || botUserOrRecord?.username || 'بوت';
    const avatarUrl = rec?.avatarUrl || botUserOrRecord?.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR;
    const flag = rec?.flag || botUserOrRecord?.flag || '🇸🇦';
    return {
      userId: liveId,
      username,
      displayName: username,
      avatarUrl,
      flag,
      role: 'member',
      room: roomId,
      isTyping: Boolean(isTyping),
      timestamp: Date.now()
    };
  }

  function startRoomBotTyping(
    botUserOrRecord: { id?: string; username?: string; avatarUrl?: string; flag?: string },
    roomId: string
  ): void {
    if (!botUserOrRecord || !roomId) return;
    const payload = getBotTypingPayload(botUserOrRecord, roomId, true);
    const tKey = `${payload.userId}::${roomId}`;
    const existing = activeRoomTypingTimers.get(tKey);
    if (existing) {
      clearInterval(existing.interval);
    }
    io.to(roomId).emit('userTyping', payload);
    const interval = setInterval(() => {
      const stillActive = activeRoomTypingTimers.get(tKey);
      if (!stillActive) return;
      io.to(roomId).emit('userTyping', { ...payload, timestamp: Date.now() });
    }, TYPING_HEARTBEAT_MS);
    interval.unref?.();
    activeRoomTypingTimers.set(tKey, { interval, botMeta: payload, roomId });
  }

  function stopRoomBotTyping(
    botUserOrRecord: { id?: string; username?: string; avatarUrl?: string; flag?: string },
    roomId: string
  ): void {
    if (!botUserOrRecord || !roomId) return;
    const payload = getBotTypingPayload(botUserOrRecord, roomId, false);
    const tKey = `${payload.userId}::${roomId}`;
    const existing = activeRoomTypingTimers.get(tKey);
    if (existing) {
      clearInterval(existing.interval);
      activeRoomTypingTimers.delete(tKey);
    }
    io.to(roomId).emit('userTyping', payload);
  }

  function emitPmTypingFrame(botRecord: BotRecord, sender: BotEngineUser, isTyping: boolean): void {
    if (!botRecord || !sender) return;
    const lowerSender = String(sender.username || '').trim().toLowerCase();
    const liveSender = users.find((u) => !u.isBot && u.username.toLowerCase() === lowerSender);
    const sid = liveSender?.id || sender.id;
    if (!sid || !io.sockets.sockets.get(sid)?.connected) return;
    const botLiveId = getBotLiveId(botRecord.id);
    const botAvatar = botRecord.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR;
    io.to(sid).emit('userPmTyping', {
      fromUserId: botLiveId,
      fromUsername: botRecord.username,
      fromDisplayName: botRecord.username,
      avatarUrl: botAvatar,
      nameBannerUrl: '',
      isTyping: Boolean(isTyping),
      timestamp: Date.now()
    });
  }

  function startPmBotTyping(botRecord: BotRecord, sender: BotEngineUser): void {
    if (!botRecord || !sender) return;
    const lowerSender = String(sender.username || '').trim().toLowerCase();
    const tKey = `${botRecord.id}::${lowerSender}`;
    const existing = activePmTypingTimers.get(tKey);
    if (existing) {
      clearInterval(existing.interval);
    }
    emitPmTypingFrame(botRecord, sender, true);
    const interval = setInterval(() => {
      const entry = activePmTypingTimers.get(tKey);
      if (!entry) return;
      emitPmTypingFrame(entry.botRecord, entry.sender, true);
    }, TYPING_HEARTBEAT_MS);
    interval.unref?.();
    activePmTypingTimers.set(tKey, { interval, botRecord, sender });
  }

  function stopPmBotTyping(botRecord: BotRecord, sender: BotEngineUser): void {
    if (!botRecord || !sender) return;
    const lowerSender = String(sender.username || '').trim().toLowerCase();
    const tKey = `${botRecord.id}::${lowerSender}`;
    const existing = activePmTypingTimers.get(tKey);
    if (existing) {
      clearInterval(existing.interval);
      activePmTypingTimers.delete(tKey);
    }
    emitPmTypingFrame(botRecord, sender, false);
  }

  function stopAllTypingForBot(botOrId: string | BotRecord): void {
    const botId = typeof botOrId === 'string' ? botOrId : botOrId?.id;
    const liveId = botId ? getBotLiveId(botId) : '';
    for (const [key, entry] of Array.from(activeRoomTypingTimers.entries())) {
      if ((liveId && key.startsWith(`${liveId}::`)) || (botId && key.startsWith(`${botId}::`))) {
        clearInterval(entry.interval);
        activeRoomTypingTimers.delete(key);
        io.to(entry.roomId).emit('userTyping', { ...entry.botMeta, isTyping: false, timestamp: Date.now() });
      }
    }
    for (const [key, entry] of Array.from(activePmTypingTimers.entries())) {
      if (botId && key.startsWith(`${botId}::`)) {
        clearInterval(entry.interval);
        activePmTypingTimers.delete(key);
        emitPmTypingFrame(entry.botRecord, entry.sender, false);
      }
    }
  }

  function sendBotMessage(
    botUserOrRecord: { id?: string; username: string; avatarUrl?: string; flag?: string },
    roomId: string,
    text: string,
    extraFields?: Partial<BotEngineMessage>
  ): void {
    if (!text || !roomId) return;
    stopRoomBotTyping(botUserOrRecord, roomId);
    const username = botUserOrRecord.username;
    const avatarUrl = botUserOrRecord.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR;
    const flag = botUserOrRecord.flag || '🇸🇦';
    const messageObj: BotEngineMessage = {
      id: `botmsg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      room: roomId,
      username,
      avatarUrl,
      nameBannerUrl: '',
      flag,
      text,
      time: getCurrentTimeString(),
      timestamp: Date.now(),
      reactions: {},
      giftBadges: [],
      ...(extraFields && typeof extraFields === 'object' ? extraFields : {})
    };

    chatHistory.push(messageObj);
    publishRoomChatUpsert?.(messageObj);
    pruneRoomChatHistory(roomId);
    saveHistory();

    const liveBot = users.find((u) => u.username.toLowerCase() === username.toLowerCase() && u.isBot);
    if (liveBot) {
      liveBot.lastActiveTime = Date.now();
    }

    io.to(roomId).emit('message', messageObj);
  }

  function sendBotPrivateMessage(
    botRecord: BotRecord,
    recipientUser: BotEngineUser,
    text: string,
    replyToPm: BotEnginePrivateMessage | null = null
  ): void {
    if (!botRecord || !recipientUser || !text) return;
    stopPmBotTyping(botRecord, recipientUser);
    const now = Date.now();
    const botUsername = botRecord.username;
    const botLiveId = getBotLiveId(botRecord.id);
    const botAvatar = botRecord.avatarUrl || DEFAULT_FALLBACK_BOT_AVATAR;
    const destUsername = recipientUser.username;

    const liveRecipient = users.find((u) => !u.isBot && u.username.toLowerCase() === destUsername.toLowerCase());
    const recipientSocketId = liveRecipient?.id || recipientUser.id;
    const recipientSock = recipientSocketId ? io.sockets.sockets.get(recipientSocketId) : undefined;
    const isRecipientOnline = Boolean(recipientSock && recipientSock.connected);

    const pm: BotEnginePrivateMessage = {
      id: `pm-bot-${now}-${Math.random().toString(36).substring(2, 7)}`,
      fromId: botLiveId,
      fromUsername: botUsername,
      fromDisplayName: botUsername,
      fromAvatar: botAvatar,
      fromNameBannerUrl: '',
      toId: recipientSocketId || `offline-${destUsername}`,
      toUsername: destUsername,
      toDisplayName: liveRecipient?.displayName || recipientUser.displayName || destUsername,
      toNameBannerUrl: liveRecipient?.nameBannerUrl || recipientUser.nameBannerUrl,
      text,
      replyTo: replyToPm
        ? {
            id: replyToPm.id,
            username: replyToPm.fromUsername || destUsername,
            text: replyToPm.text || ''
          }
        : undefined,
      time: getCurrentTimeString(),
      timestamp: now,
      status: isRecipientOnline ? 'delivered' : 'sent'
    };

    if (privateChatHistory && getPmPairKey && savePrivateChatHistory) {
      const pairKey = getPmPairKey(botUsername, destUsername);
      let list = privateChatHistory.get(pairKey);
      if (!list) {
        list = [];
        privateChatHistory.set(pairKey, list);
      }
      list.push(pm);
      savePrivateChatHistory();
    }

    const liveBot = users.find((u) => u.username.toLowerCase() === botUsername.toLowerCase() && u.isBot);
    if (liveBot) {
      liveBot.lastActiveTime = now;
    }

    if (isRecipientOnline) {
      io.to(recipientSocketId).emit('newPrivateMessage', pm);
    } else if (offlinePrivateMessages && saveOfflinePrivateMessages) {
      const key = destUsername.toLowerCase();
      let list = offlinePrivateMessages.get(key);
      if (!list) {
        list = [];
        offlinePrivateMessages.set(key, list);
      }
      list.push(pm);
      saveOfflinePrivateMessages();
    }
  }

  function scheduleBotHopTimer(bot: BotRecord): void {
    const botSettings = getSettings();
    clearBotHopTimer(bot.id);
    if (!botSettings.globalEnabled || !bot.enabled || !botSettings.autoHopEnabled || kickedBotsPendingRejoin.has(bot.id)) {
      return;
    }

    const minutes = Math.max(1, Number(botSettings.hopIntervalMinutes) || 5);
    const delayMs = minutes * 60 * 1000;

    const timer = setTimeout(() => {
      perBotHopTimers.delete(bot.id);
      attemptBotHop(bot.id);
    }, delayMs);
    timer.unref?.();

    perBotHopTimers.set(bot.id, timer);
  }

  function attemptBotHop(botId: string): void {
    const botSettings = getSettings();
    const bot = getBots().find((b) => b.id === botId);
    if (!bot || !botSettings.globalEnabled || !bot.enabled || !botSettings.autoHopEnabled || kickedBotsPendingRejoin.has(bot.id)) {
      return;
    }

    const liveBot = users.find((u) => u.id === getBotLiveId(bot.id));
    if (!liveBot) return;

    const currentRoom = liveBot.room || bot.currentRoom || bot.defaultRoom;

    const otherMembersInRoom = users.filter((u) => !u.isBot && u.room === currentRoom && u.id !== liveBot.id);
    if (otherMembersInRoom.length < 1) {
      scheduleBotHopTimer(bot);
      return;
    }

    const now = Date.now();
    let pool = Array.isArray(chatRooms) ? chatRooms.filter((r) => r.id !== 'سجن حسان برو' && r.id !== currentRoom) : [];
    if (botSettings.hopMode === 'selected' && Array.isArray(botSettings.selectedHopRooms) && botSettings.selectedHopRooms.length > 0) {
      pool = pool.filter((r) => botSettings.selectedHopRooms.includes(r.id));
    }

    const eligibleRooms = pool.filter((r) => {
      const lastArrival = roomLastBotHopArrivalAt.get(r.id) || 0;
      return now - lastArrival >= 60 * 1000;
    });

    if (eligibleRooms.length === 0) {
      scheduleBotHopTimer(bot);
      return;
    }

    const chosenRoom = eligibleRooms[Math.floor(Math.random() * eligibleRooms.length)];
    const oldRoom = currentRoom;
    const newRoom = chosenRoom.id;

    bot.currentRoom = newRoom;
    bot.updatedAt = now;
    liveBot.room = newRoom;
    liveBot.lastActiveTime = now;
    roomLastBotHopArrivalAt.set(newRoom, now);

    saveBots();
    emitBotLeaveMessage(bot, oldRoom, newRoom);
    if (emitRoomPresenceDelta && emitPresenceDelta) {
      if (oldRoom && oldRoom !== newRoom) {
        emitRoomPresenceDelta(oldRoom, 'leave', { ...liveBot, room: oldRoom });
      }
      emitRoomPresenceDelta(newRoom, 'join', liveBot);
      emitPresenceDelta('update', liveBot);
      broadcastRoomsUpdate();
    } else {
      broadcastPresenceForRooms(new Set([oldRoom, newRoom]));
    }
    emitBotEnterMessage(bot, newRoom);

    if (botSettings.autoRepliesEnabled) {
      sendBotMessage(liveBot, newRoom, 'أهلاً، وصلت، منورين 🌹');
    }

    runtime.notifyStateChanged();
    scheduleBotHopTimer(bot);
  }

  function getActiveBotUsersInRoom(roomId: string): BotEngineUser[] {
    if (!getSettings().globalEnabled || !roomId) return [];
    const bots = getBots();
    return users.filter((u) => {
      if (!u.isBot || u.room !== roomId || u.presenceState === 'offline') return false;
      const rec = bots.find((b) => getBotLiveId(b.id) === u.id);
      return Boolean(rec && rec.enabled && rec.status !== 'offline');
    });
  }

  return {
    resolveValidRoom,
    getBotLiveId,
    clearBotHopTimer,
    clearBotRejoinTimer,
    clearAllTimers,
    saveBots,
    saveBotSettings,
    saveBotReplies,
    saveBotConversations,
    emitBotEnterMessage,
    emitBotLeaveMessage,
    upsertRegisteredMemberForBot,
    removeLiveUserForBot,
    syncBotLiveUser,
    broadcastPresenceForRooms,
    syncAllBotsToChat,
    startRoomBotTyping,
    stopRoomBotTyping,
    startPmBotTyping,
    stopPmBotTyping,
    stopAllTypingForBot,
    sendBotMessage,
    sendBotPrivateMessage,
    scheduleBotHopTimer,
    attemptBotHop,
    getActiveBotUsersInRoom
  };
}

export type BotPresenceAndTypingHelpers = ReturnType<typeof createBotPresenceAndTyping>;
