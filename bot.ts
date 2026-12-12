/**
 * نظام البوتات الاحترافي — المحرك الأساسي (bot.ts)
 * يعمل كأعضاء حقيقيين في الشات مع مزامنة فورية عبر Socket.IO وحفظ دائم في MongoDB.
 */

import {
  hydrateConversationMemory,
  deleteBotMemories
} from './botAi.ts';
import {
  type BotStatus,
  type BotPersonality,
  type BotHopMode,
  type BotSettings,
  type BotReplyRule,
  type BotRecord,
  type BotPublicState,
  type BotEngineUser,
  type BotMonitorEventType,
  type BotEngineRegisteredMember,
  type BotEngineRoom,
  type BotEngineMessage,
  type BotEnginePrivateMessage,
  type BotEngineDataManager,
  type BotEngineContext,
  type CreateBotPayload,
  type UpdateBotPayload,
  type BotEngineInstance,
  type RoomQueueEntry,
  type PmQueueEntry,
  type RoomTypingPayload,
  type ActiveTriviaRound,
  DEFAULT_BOT_SETTINGS,
  DEFAULT_BOT_REPLIES,
  DEFAULT_FALLBACK_BOT_AVATAR,
  RESERVED_BOT_NAMES,
  BOT_TRIVIA_BANK,
  sanitizeBotText,
  sanitizeBotAvatarUrl,
  isWithinBotQuietHours
} from './server/bot/botMatchingAndContent.ts';
import { createBotPresenceAndTyping, type BotEngineRuntime } from './server/bot/botPresenceAndTyping.ts';
import { createBotMessageProcessors } from './server/bot/botMessageProcessors.ts';

export type {
  BotStatus,
  BotPersonality,
  BotHopMode,
  BotSettings,
  BotReplyRule,
  BotRecord,
  BotPublicState,
  BotEngineUser,
  BotMonitorEventType,
  BotEngineRegisteredMember,
  BotEngineRoom,
  BotEngineMessage,
  BotEnginePrivateMessage,
  BotEngineDataManager,
  BotEngineContext,
  CreateBotPayload,
  UpdateBotPayload,
  BotEngineInstance
};
export { DEFAULT_BOT_SETTINGS, DEFAULT_BOT_REPLIES };

export function createBotEngine(ctx: BotEngineContext): BotEngineInstance {
  const {
    dataManager,
    users,
    registeredMembers,
    chatRooms,
    saveMembers,
    logMonitorEvent
  } = ctx;

  let bots: BotRecord[] = [];
  let botSettings: BotSettings = { ...DEFAULT_BOT_SETTINGS };
  let botReplies: BotReplyRule[] = [];

  const perBotHopTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const perBotRejoinTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const welcomeTimers = new Set<ReturnType<typeof setTimeout>>();
  const kickedBotsPendingRejoin = new Set<string>();

  const roomLastBotHopArrivalAt = new Map<string, number>();
  const welcomeCooldowns = new Map<string, number>();
  const replyCooldowns = new Map<string, number>();
  const activeConversations = new Map<string, { botId: string; updatedAt: number }>();
  const ambientSilenceUntil = new Map<string, number>();
  const roomAmbientLastReplyAt = new Map<string, number>();
  const roomLastAmbientBotIdx = new Map<string, number>();
  const roomQueues = new Map<string, RoomQueueEntry>();
  const pmQueues = new Map<string, PmQueueEntry>();
  const activeRoomTypingTimers = new Map<
    string,
    { interval: ReturnType<typeof setInterval>; botMeta: RoomTypingPayload; roomId: string }
  >();
  const activePmTypingTimers = new Map<
    string,
    { interval: ReturnType<typeof setInterval>; botRecord: BotRecord; sender: BotEngineUser }
  >();
  const ACTIVE_CONVERSATION_TTL_MS = 10 * 60 * 1000;
  const TYPING_HEARTBEAT_MS = 2400;
  const MIN_TYPING_PREVIEW_MS = 850;
  const AMBIENT_ROOM_COOLDOWN_MS = 10000;
  const botDailyReplyCounts = new Map<string, number>();

  const activeBotTriviaByRoom = new Map<string, ActiveTriviaRound>();
  let lastAutoTriviaAt = 0;

  function consumeBotReplyBudget(botRecord: BotRecord | undefined): boolean {
    if (!botRecord) return false;
    const cap = Number(botRecord?.dailyReplyCap || 0);
    if (!Number.isFinite(cap) || cap <= 0) return true;
    const today = new Date().toISOString().slice(0, 10);
    const key = `${today}::${botRecord.id}`;
    const used = botDailyReplyCounts.get(key) || 0;
    if (used >= cap) return false;
    botDailyReplyCounts.set(key, used + 1);
    return true;
  }

  const stateChangeListeners = new Set<(state: BotPublicState) => void>();

  function getPublicState(): BotPublicState {
    return {
      settings: { ...botSettings },
      bots: bots.map((b) => ({ ...b })),
      botReplies: botReplies.map((r) => ({ ...r }))
    };
  }

  function onStateChanged(cb: (state: BotPublicState) => void): () => void {
    stateChangeListeners.add(cb);
    return () => stateChangeListeners.delete(cb);
  }

  function notifyStateChanged(): void {
    for (const cb of stateChangeListeners) {
      try {
        cb(getPublicState());
      } catch (err) {
        console.error('[BotEngine] Error in state listener:', err);
      }
    }
  }

  const runtime: BotEngineRuntime = {
    ctx,
    getBots: () => bots,
    setBots: (next) => {
      bots = next;
    },
    getSettings: () => botSettings,
    setSettings: (next) => {
      botSettings = next;
    },
    getReplies: () => botReplies,
    setReplies: (next) => {
      botReplies = next;
    },
    perBotHopTimers,
    perBotRejoinTimers,
    welcomeTimers,
    kickedBotsPendingRejoin,
    roomLastBotHopArrivalAt,
    welcomeCooldowns,
    replyCooldowns,
    activeConversations,
    ambientSilenceUntil,
    roomAmbientLastReplyAt,
    roomLastAmbientBotIdx,
    roomQueues,
    pmQueues,
    activeRoomTypingTimers,
    activePmTypingTimers,
    botDailyReplyCounts,
    activeBotTriviaByRoom,
    ACTIVE_CONVERSATION_TTL_MS,
    TYPING_HEARTBEAT_MS,
    MIN_TYPING_PREVIEW_MS,
    AMBIENT_ROOM_COOLDOWN_MS,
    notifyStateChanged,
    consumeBotReplyBudget
  };

  const presenceHelpers = createBotPresenceAndTyping(runtime);
  const {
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
    stopAllTypingForBot,
    sendBotMessage,
    getActiveBotUsersInRoom
  } = presenceHelpers;

  const {
    onUserJoinedRoom,
    onRoomMessage,
    onPrivateMessage
  } = createBotMessageProcessors(runtime, presenceHelpers);

  function onBotKicked(botUsername: string, kickedFromRoom?: string): boolean {
    const bot = bots.find((b) => b.username.toLowerCase() === String(botUsername || '').trim().toLowerCase());
    if (!bot) return false;

    clearBotHopTimer(bot.id);
    clearBotRejoinTimer(bot.id);
    stopAllTypingForBot(bot);
    const affectedRooms = removeLiveUserForBot(bot.id);
    if (kickedFromRoom) affectedRooms.push(kickedFromRoom);
    broadcastPresenceForRooms(new Set(affectedRooms));

    if (botSettings.globalEnabled && bot.enabled && botSettings.autoRejoinOnKick) {
      const returnRoom = resolveValidRoom(kickedFromRoom || bot.currentRoom || bot.defaultRoom);
      const waitSeconds = Math.max(1, Number(botSettings.kickRejoinDelaySeconds ?? 10));
      kickedBotsPendingRejoin.add(bot.id);

      const timer = setTimeout(() => {
        perBotRejoinTimers.delete(bot.id);
        kickedBotsPendingRejoin.delete(bot.id);

        const latestBot = bots.find((b) => b.id === bot.id);
        if (!latestBot || !botSettings.globalEnabled || !latestBot.enabled) {
          return;
        }

        latestBot.currentRoom = returnRoom;
        latestBot.updatedAt = Date.now();
        saveBots();
        upsertRegisteredMemberForBot(latestBot);
        syncBotLiveUser(latestBot);
        broadcastPresenceForRooms(new Set([returnRoom]));

        const liveBot = users.find((u) => u.id === getBotLiveId(latestBot.id));
        if (liveBot && !liveBot.isGhost) {
          emitBotEnterMessage(latestBot, returnRoom);
        }

        notifyStateChanged();
      }, waitSeconds * 1000);
      timer.unref?.();

      perBotRejoinTimers.set(bot.id, timer);
    }

    notifyStateChanged();
    return true;
  }

  function isBotUsername(username?: string): boolean {
    if (!username) return false;
    const clean = String(username).trim().toLowerCase();
    return bots.some((b) => b.username.trim().toLowerCase() === clean);
  }

  function createBot(payload: CreateBotPayload): BotRecord {
    if (!payload || typeof payload !== 'object') {
      throw new Error('بيانات البوت غير صالحة.');
    }
    const cleanName = sanitizeBotText(payload.username, 40);
    const avatarUrl = sanitizeBotAvatarUrl(payload.avatarUrl);
    const status = payload.status;
    const statusQuote = sanitizeBotText(payload.statusQuote, 160);
    const defaultRoom = resolveValidRoom(payload.defaultRoom);
    const personality = payload.personality;
    const note = sanitizeBotText(payload.note, 300);

    if (!cleanName || !avatarUrl || !status || !statusQuote || !defaultRoom || !personality) {
      throw new Error('جميع الحقول إجبارية ويجب أن يكون رابط الصورة صالحاً.');
    }
    if (RESERVED_BOT_NAMES.has(cleanName.toLowerCase())) {
      throw new Error('لا يمكن استخدام اسم محجوز للنظام كاسم بوت.');
    }
    if (!['online', 'offline', 'away', 'hidden'].includes(status)) {
      throw new Error('حالة البوت غير صالحة.');
    }
    if (!['ودود', 'رسمي', 'مرح', 'ذكي'].includes(personality)) {
      throw new Error('شخصية البوت غير صالحة.');
    }

    const collisionMember = Object.keys(registeredMembers).find((k) => k.toLowerCase() === cleanName.toLowerCase());
    if (collisionMember && !isBotUsername(cleanName)) {
      throw new Error(`الاسم [${cleanName}] مستخدم بالفعل لعضو حقيقي في الشات.`);
    }
    if (bots.some((b) => b.username.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error(`يوجد بوت بنفس الاسم [${cleanName}] بالفعل.`);
    }

    const flag = sanitizeBotText(payload.flag || '🇸🇦', 12) || '🇸🇦';
    const quietHoursStart = /^\d{2}:\d{2}$/.test(String(payload.quietHoursStart || '').trim())
      ? String(payload.quietHoursStart).trim()
      : '';
    const quietHoursEnd = /^\d{2}:\d{2}$/.test(String(payload.quietHoursEnd || '').trim())
      ? String(payload.quietHoursEnd).trim()
      : '';
    const dailyReplyCap = Math.max(0, Math.min(1000, Math.floor(Number(payload.dailyReplyCap) || 0)));

    const newBot: BotRecord = {
      id: `b-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      username: cleanName,
      avatarUrl,
      status,
      statusQuote,
      defaultRoom,
      currentRoom: defaultRoom,
      personality,
      note,
      flag,
      quietHoursStart,
      quietHoursEnd,
      dailyReplyCap,
      enabled: payload.enabled !== false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    bots.push(newBot);
    saveBots();
    upsertRegisteredMemberForBot(newBot);
    syncBotLiveUser(newBot);
    broadcastPresenceForRooms(new Set([newBot.currentRoom]));
    if (botSettings.globalEnabled && newBot.enabled) {
      emitBotEnterMessage(newBot, newBot.currentRoom);
    }
    notifyStateChanged();
    return newBot;
  }

  function updateBot(botId: string, payload: UpdateBotPayload): BotRecord {
    if (!payload || typeof payload !== 'object') {
      throw new Error('بيانات تحديث البوت غير صالحة.');
    }
    const idx = bots.findIndex((b) => b.id === botId);
    if (idx === -1) throw new Error('البوت غير موجود.');

    const prev = bots[idx];
    const cleanName = payload.username !== undefined ? sanitizeBotText(payload.username, 40) : prev.username;
    const avatarUrl = payload.avatarUrl !== undefined ? sanitizeBotAvatarUrl(payload.avatarUrl) : prev.avatarUrl;
    const status = payload.status ?? prev.status;
    const statusQuote = payload.statusQuote !== undefined ? sanitizeBotText(payload.statusQuote, 160) : prev.statusQuote;
    const defaultRoom = resolveValidRoom(payload.defaultRoom ?? prev.defaultRoom);
    const personality = payload.personality ?? prev.personality;
    const note = payload.note !== undefined ? sanitizeBotText(payload.note, 300) : prev.note || '';
    const flag = payload.flag !== undefined ? sanitizeBotText(payload.flag, 12) || '🇸🇦' : prev.flag || '🇸🇦';

    if (!cleanName || !avatarUrl || !status || !statusQuote || !defaultRoom || !personality) {
      throw new Error('جميع الحقول إجبارية ويجب أن يكون رابط الصورة صالحاً.');
    }
    if (RESERVED_BOT_NAMES.has(cleanName.toLowerCase())) {
      throw new Error('لا يمكن استخدام اسم محجوز للنظام كاسم بوت.');
    }
    if (!['online', 'offline', 'away', 'hidden'].includes(status)) {
      throw new Error('حالة البوت غير صالحة.');
    }
    if (!['ودود', 'رسمي', 'مرح', 'ذكي'].includes(personality)) {
      throw new Error('شخصية البوت غير صالحة.');
    }

    if (cleanName.toLowerCase() !== prev.username.toLowerCase()) {
      const collisionMember = Object.keys(registeredMembers).find((k) => k.toLowerCase() === cleanName.toLowerCase());
      if (collisionMember) {
        throw new Error(`الاسم [${cleanName}] مستخدم بالفعل.`);
      }
      if (bots.some((b) => b.id !== botId && b.username.toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`يوجد بوت آخر بنفس الاسم [${cleanName}].`);
      }
    }

    const oldRoom = prev.currentRoom;
    const nextRoom =
      payload.defaultRoom && payload.defaultRoom !== prev.defaultRoom ? defaultRoom : prev.currentRoom || defaultRoom;

    const quietHoursStart =
      payload.quietHoursStart !== undefined
        ? /^\d{2}:\d{2}$/.test(String(payload.quietHoursStart || '').trim())
          ? String(payload.quietHoursStart).trim()
          : ''
        : prev.quietHoursStart || '';
    const quietHoursEnd =
      payload.quietHoursEnd !== undefined
        ? /^\d{2}:\d{2}$/.test(String(payload.quietHoursEnd || '').trim())
          ? String(payload.quietHoursEnd).trim()
          : ''
        : prev.quietHoursEnd || '';
    const dailyReplyCap =
      payload.dailyReplyCap !== undefined
        ? Math.max(0, Math.min(1000, Math.floor(Number(payload.dailyReplyCap) || 0)))
        : Number(prev.dailyReplyCap) || 0;

    const updated: BotRecord = {
      ...prev,
      username: cleanName,
      avatarUrl,
      status,
      statusQuote,
      defaultRoom,
      currentRoom: nextRoom,
      personality,
      note,
      flag,
      quietHoursStart,
      quietHoursEnd,
      dailyReplyCap,
      enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : prev.enabled,
      updatedAt: Date.now()
    };

    stopAllTypingForBot(updated);
    bots[idx] = updated;
    saveBots();
    upsertRegisteredMemberForBot(updated, prev.username);
    syncBotLiveUser(updated);
    if (botSettings.globalEnabled && updated.enabled && oldRoom && updated.currentRoom && oldRoom !== updated.currentRoom) {
      emitBotLeaveMessage(updated, oldRoom, updated.currentRoom);
    }
    broadcastPresenceForRooms(new Set([oldRoom, updated.currentRoom]));
    if (botSettings.globalEnabled && updated.enabled && oldRoom && updated.currentRoom && oldRoom !== updated.currentRoom) {
      emitBotEnterMessage(updated, updated.currentRoom);
    }
    notifyStateChanged();
    return updated;
  }

  function deleteBot(botId: string): BotRecord {
    const idx = bots.findIndex((b) => b.id === botId);
    if (idx === -1) throw new Error('البوت غير موجود.');

    const removed = bots.splice(idx, 1)[0];
    clearBotHopTimer(botId);
    clearBotRejoinTimer(botId);
    stopAllTypingForBot(removed);

    const affectedRooms = removeLiveUserForBot(botId);
    if (removed.currentRoom) affectedRooms.push(removed.currentRoom);

    const regKey = Object.keys(registeredMembers).find((k) => k.toLowerCase() === removed.username.toLowerCase());
    if (regKey && registeredMembers[regKey]?.isBot) {
      delete registeredMembers[regKey];
      saveMembers();
    }

    saveBots();
    deleteBotMemories(botId);
    for (const [k, v] of activeConversations.entries()) {
      if (v?.botId === botId) activeConversations.delete(k);
    }
    saveBotConversations();
    if (botSettings.globalEnabled && removed.enabled) {
      emitBotLeaveMessage(removed, removed.currentRoom);
    }
    broadcastPresenceForRooms(new Set(affectedRooms));
    notifyStateChanged();
    return removed;
  }

  function toggleBotEnabled(botId: string, nextEnabled?: boolean): BotRecord {
    const bot = bots.find((b) => b.id === botId);
    if (!bot) throw new Error('البوت غير موجود.');

    const wasEnabled = Boolean(bot.enabled);
    bot.enabled = typeof nextEnabled === 'boolean' ? nextEnabled : !bot.enabled;
    bot.updatedAt = Date.now();
    if (!bot.enabled) {
      clearBotHopTimer(bot.id);
      clearBotRejoinTimer(bot.id);
      stopAllTypingForBot(bot);
    }

    saveBots();
    const { oldRoom, newRoom } = syncBotLiveUser(bot);
    if (botSettings.globalEnabled && wasEnabled && !bot.enabled) {
      emitBotLeaveMessage(bot, bot.currentRoom);
    }
    broadcastPresenceForRooms(new Set([oldRoom, newRoom, bot.currentRoom]));
    if (botSettings.globalEnabled && !wasEnabled && bot.enabled) {
      emitBotEnterMessage(bot, bot.currentRoom);
    }
    notifyStateChanged();
    return bot;
  }

  function updateSettings(partial: Partial<BotSettings>): BotSettings {
    const wasGlobalEnabled = Boolean(botSettings.globalEnabled);
    const next: BotSettings = { ...botSettings };
    if (typeof partial.globalEnabled === 'boolean') next.globalEnabled = partial.globalEnabled;
    if (typeof partial.autoHopEnabled === 'boolean') next.autoHopEnabled = partial.autoHopEnabled;
    if (typeof partial.autoRejoinOnKick === 'boolean') next.autoRejoinOnKick = partial.autoRejoinOnKick;
    if (partial.kickRejoinDelaySeconds !== undefined) {
      next.kickRejoinDelaySeconds = Math.max(1, Math.min(3600, Number(partial.kickRejoinDelaySeconds) || 10));
    }
    if (typeof partial.autoRepliesEnabled === 'boolean') next.autoRepliesEnabled = partial.autoRepliesEnabled;
    if (typeof partial.privateRepliesEnabled === 'boolean') next.privateRepliesEnabled = partial.privateRepliesEnabled;
    if (typeof partial.smartQaEnabled === 'boolean') next.smartQaEnabled = partial.smartQaEnabled;
    if (typeof partial.welcomeEnabled === 'boolean') next.welcomeEnabled = partial.welcomeEnabled;
    if (typeof partial.delayedReplyEnabled === 'boolean') next.delayedReplyEnabled = partial.delayedReplyEnabled;
    if (partial.replyDelaySeconds !== undefined) {
      next.replyDelaySeconds = Math.max(0, Math.min(60, Number(partial.replyDelaySeconds) || 2));
    }
    if (partial.hopMode === 'random' || partial.hopMode === 'selected') {
      next.hopMode = partial.hopMode;
    }
    if (partial.hopIntervalMinutes !== undefined) {
      next.hopIntervalMinutes = Math.max(1, Math.min(1440, Number(partial.hopIntervalMinutes) || 5));
    }
    if (Array.isArray(partial.selectedHopRooms)) {
      next.selectedHopRooms = partial.selectedHopRooms.filter((r): r is string => typeof r === 'string');
    }
    if (typeof partial.autoTriviaEnabled === 'boolean') next.autoTriviaEnabled = partial.autoTriviaEnabled;
    if (partial.autoTriviaIntervalMinutes !== undefined) {
      next.autoTriviaIntervalMinutes = Math.max(2, Math.min(180, Number(partial.autoTriviaIntervalMinutes) || 12));
    }
    if (typeof partial.servicesCommandsEnabled === 'boolean') next.servicesCommandsEnabled = partial.servicesCommandsEnabled;

    botSettings = next;
    saveBotSettings();

    if (!botSettings.globalEnabled) {
      if (wasGlobalEnabled) {
        for (const bot of bots) {
          if (bot.enabled) emitBotLeaveMessage(bot, bot.currentRoom);
        }
      }
      clearAllTimers();
    }
    syncAllBotsToChat();
    if (!wasGlobalEnabled && botSettings.globalEnabled) {
      for (const bot of bots) {
        if (bot.enabled) emitBotEnterMessage(bot, bot.currentRoom);
      }
    }
    notifyStateChanged();
    return botSettings;
  }

  function addBotReply(keyword: string, reply: string): BotReplyRule {
    const cleanKw = sanitizeBotText(keyword, 80);
    const cleanReply = sanitizeBotText(reply, 500);
    if (!cleanKw || !cleanReply) {
      throw new Error('يرجى إدخال الكلمة والرد.');
    }

    const item: BotReplyRule = {
      id: `br-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      keyword: cleanKw,
      reply: cleanReply
    };
    botReplies.unshift(item);
    saveBotReplies();
    notifyStateChanged();
    return item;
  }

  function updateBotReply(id: string, keyword: string, reply: string): BotReplyRule {
    const item = botReplies.find((r) => r.id === id);
    if (!item) throw new Error('الرد غير موجود.');
    const cleanKw = sanitizeBotText(keyword, 80);
    const cleanReply = sanitizeBotText(reply, 500);
    if (!cleanKw || !cleanReply) {
      throw new Error('يرجى إدخال الكلمة والرد.');
    }
    item.keyword = cleanKw;
    item.reply = cleanReply;
    saveBotReplies();
    notifyStateChanged();
    return item;
  }

  function deleteBotReply(id: string): BotReplyRule {
    const idx = botReplies.findIndex((r) => r.id === id);
    if (idx === -1) throw new Error('الرد غير موجود.');
    const removed = botReplies.splice(idx, 1)[0];
    saveBotReplies();
    notifyStateChanged();
    return removed;
  }

  function rehydrateFromStorage(isBoot = false): void {
    try {
      clearAllTimers();

      const loadedSettings = dataManager.loadSync<Partial<BotSettings> | null>('bot_settings', null);
      if (loadedSettings && typeof loadedSettings === 'object') {
        botSettings = { ...DEFAULT_BOT_SETTINGS, ...loadedSettings };
      }

      const loadedBots = dataManager.loadSync<unknown>('bots', null);
      if (Array.isArray(loadedBots)) {
        const sanitizedBots: BotRecord[] = [];
        let repairedAny = false;

        for (const rawItem of loadedBots) {
          if (!rawItem || typeof rawItem !== 'object') {
            repairedAny = true;
            continue;
          }
          const raw = rawItem as Record<string, unknown>;
          const resolvedUsername = String(raw.username || raw.name || '').trim();
          if (!resolvedUsername) {
            repairedAny = true;
            continue;
          }
          if (!raw.username || !raw.id) repairedAny = true;

          const statusVal = String(raw.status || '');
          const personalityVal = String(raw.personality || '');

          sanitizedBots.push({
            ...(raw as Partial<BotRecord>),
            id: typeof raw.id === 'string' && raw.id ? raw.id : `b-legacy-${resolvedUsername.toLowerCase().replace(/\s+/g, '_')}`,
            username: resolvedUsername,
            avatarUrl: typeof raw.avatarUrl === 'string' && raw.avatarUrl ? raw.avatarUrl : DEFAULT_FALLBACK_BOT_AVATAR,
            status: (['online', 'offline', 'away', 'hidden'].includes(statusVal) ? statusVal : 'online') as BotStatus,
            statusQuote: String(raw.statusQuote || 'أهلاً بكم في الشات').trim(),
            defaultRoom: resolveValidRoom(typeof raw.defaultRoom === 'string' ? raw.defaultRoom : typeof raw.currentRoom === 'string' ? raw.currentRoom : undefined),
            currentRoom: resolveValidRoom(typeof raw.currentRoom === 'string' ? raw.currentRoom : typeof raw.defaultRoom === 'string' ? raw.defaultRoom : undefined),
            personality: (['ودود', 'رسمي', 'مرح', 'ذكي'].includes(personalityVal) ? personalityVal : 'ودود') as BotPersonality,
            flag: String(raw.flag || '🇸🇦').trim() || '🇸🇦',
            note: raw.note ? String(raw.note) : '',
            enabled: raw.enabled !== false
          });
        }

        bots = sanitizedBots;
        if (repairedAny && !isBoot) {
          saveBots();
        }
      }

      const loadedReplies = dataManager.loadSync<unknown>('botReplies', null);
      if (Array.isArray(loadedReplies)) {
        botReplies = loadedReplies.filter(
          (r): r is BotReplyRule =>
            Boolean(r && typeof r === 'object' && typeof (r as BotReplyRule).keyword === 'string' && typeof (r as BotReplyRule).reply === 'string')
        );
      } else if (isBoot || botReplies.length === 0) {
        botReplies = DEFAULT_BOT_REPLIES.map((item) => ({ ...item }));
        saveBotReplies();
      }

      const loadedConversations = dataManager.loadSync<{
        sessions?: Record<string, { botId?: string; updatedAt?: number }>;
        memories?: unknown;
      } | null>('bot_conversations', null);
      if (loadedConversations && typeof loadedConversations === 'object') {
        const now = Date.now();
        activeConversations.clear();
        if (loadedConversations.sessions && typeof loadedConversations.sessions === 'object') {
          for (const [k, v] of Object.entries(loadedConversations.sessions)) {
            if (v && v.botId && now - (Number(v.updatedAt) || 0) <= ACTIVE_CONVERSATION_TTL_MS) {
              activeConversations.set(k, { botId: v.botId, updatedAt: Number(v.updatedAt) });
            }
          }
        }
        if (loadedConversations.memories && typeof loadedConversations.memories === 'object') {
          hydrateConversationMemory(loadedConversations.memories);
        }
      }

      syncAllBotsToChat();
      notifyStateChanged();
      if (!isBoot) {
        console.log(`🤖 [BotEngine] Rehydrated ${bots.length} bots and ${botReplies.length} replies from storage.`);
      }
    } catch (err) {
      console.error('[BotEngine] Error rehydrating from storage:', err);
    }
  }

  function onRoomDeleted(deletedRoomId: string): void {
    const cleanDeleted = String(deletedRoomId || '').trim();
    if (!cleanDeleted) return;

    if (Array.isArray(botSettings.selectedHopRooms) && botSettings.selectedHopRooms.includes(cleanDeleted)) {
      botSettings.selectedHopRooms = botSettings.selectedHopRooms.filter((r) => r !== cleanDeleted);
      saveBotSettings();
    }

    const affectedRooms = new Set<string>();
    let botsChanged = false;
    const fallbackRoom = resolveValidRoom('الغرفة العامة');

    for (const bot of bots) {
      if (!bot) continue;
      const hadDeletedDefault = bot.defaultRoom === cleanDeleted;
      const hadDeletedCurrent = bot.currentRoom === cleanDeleted;
      if (!hadDeletedDefault && !hadDeletedCurrent) continue;

      botsChanged = true;
      stopAllTypingForBot(bot);
      if (hadDeletedDefault) {
        bot.defaultRoom = fallbackRoom;
      }
      if (hadDeletedCurrent) {
        const dest = resolveValidRoom(bot.defaultRoom);
        bot.currentRoom = dest;
        bot.updatedAt = Date.now();
        affectedRooms.add(dest);
        syncBotLiveUser(bot);
        if (botSettings.globalEnabled && bot.enabled && !kickedBotsPendingRejoin.has(bot.id)) {
          emitBotEnterMessage(bot, dest);
        }
      }
    }

    if (botsChanged) {
      saveBots();
      broadcastPresenceForRooms(affectedRooms);
      notifyStateChanged();
    }
  }

  function pruneStaleBotMaps(): void {
    const now = Date.now();
    for (const [k, ts] of welcomeCooldowns.entries()) {
      if (now - ts > 15 * 60 * 1000) welcomeCooldowns.delete(k);
    }
    for (const [k, ts] of replyCooldowns.entries()) {
      if (now - ts > 15 * 60 * 1000) replyCooldowns.delete(k);
    }
    for (const [k, until] of ambientSilenceUntil.entries()) {
      if (now >= until) ambientSilenceUntil.delete(k);
    }
    for (const [k, ts] of roomAmbientLastReplyAt.entries()) {
      if (now - ts > 10 * 60 * 1000) roomAmbientLastReplyAt.delete(k);
    }
    for (const [k, ts] of roomLastBotHopArrivalAt.entries()) {
      if (now - ts > 10 * 60 * 1000) roomLastBotHopArrivalAt.delete(k);
    }
    const todayPrefix = `${new Date().toISOString().slice(0, 10)}::`;
    for (const k of botDailyReplyCounts.keys()) {
      if (!k.startsWith(todayPrefix)) botDailyReplyCounts.delete(k);
    }
    for (const [k, conv] of activeConversations.entries()) {
      if (!conv || now - (Number(conv.updatedAt) || 0) > ACTIVE_CONVERSATION_TTL_MS) {
        activeConversations.delete(k);
      }
    }

    if (botSettings.globalEnabled && botSettings.autoTriviaEnabled !== false) {
      const intervalMs = Math.max(2, Number(botSettings.autoTriviaIntervalMinutes) || 12) * 60 * 1000;
      if (now - lastAutoTriviaAt >= intervalMs) {
        lastAutoTriviaAt = now;
        for (const roomObj of chatRooms) {
          const roomId = roomObj.id;
          if (!roomId || activeBotTriviaByRoom.has(roomId)) continue;
          const humansInRoom = users.filter((u) => !u.isBot && u.room === roomId && u.presenceState !== 'offline');
          if (humansInRoom.length === 0) continue;
          const activeRoomBots = getActiveBotUsersInRoom(roomId);
          if (activeRoomBots.length === 0) continue;
          const hostBot = activeRoomBots[0];
          const botRec = bots.find((b) => getBotLiveId(b.id) === hostBot.id);
          if (!botRec || isWithinBotQuietHours(botRec)) continue;
          const item = BOT_TRIVIA_BANK[Math.floor(Math.random() * BOT_TRIVIA_BANK.length)];
          const roundTimer = setTimeout(() => {
            const cur = activeBotTriviaByRoom.get(roomId);
            if (cur && cur.startedAt) {
              activeBotTriviaByRoom.delete(roomId);
              sendBotMessage(hostBot, roomId, `⏰ انتهى وقت السؤال! الإجابة الصحيحة هي: **${item.a[0]}** 🦅`);
            }
          }, 45_000);
          roundTimer.unref?.();
          activeBotTriviaByRoom.set(roomId, {
            question: item.q,
            answers: item.a,
            reward: item.reward,
            botId: hostBot.id,
            botUsername: hostBot.username,
            startedAt: now,
            timer: roundTimer
          });
          sendBotMessage(
            hostBot,
            roomId,
            `🎯 **مسابقة الغرفة السريعة** (+${item.reward} نقطة):\n❓ ${item.q}\n⏱️ اكتب الإجابة في الدردشة خلال 45 ثانية!`
          );
          break;
        }
      }
    }
  }

  const botCleanupInterval = setInterval(pruneStaleBotMaps, 60 * 1000);
  botCleanupInterval.unref?.();

  rehydrateFromStorage(true);

  return {
    getPublicState,
    rehydrateFromStorage,
    createBot,
    updateBot,
    deleteBot,
    toggleBotEnabled,
    updateSettings,
    addBotReply,
    updateBotReply,
    deleteBotReply,
    onUserJoinedRoom,
    onRoomMessage,
    onPrivateMessage,
    onBotKicked,
    onRoomDeleted,
    isBotUsername,
    onStateChanged,
    logMonitorEvent
  };
}
