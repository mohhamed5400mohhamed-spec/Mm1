/**
 * نظام البوتات الاحترافي — معالجة رسائل الغرف، الخاص، الترحيب، والذكاء الاصطناعي
 */
import {
  askBotAI,
  consumeAiQuota,
  recordBotTurnInMemory,
  summarizeRoomMessages
} from '../../botAi.ts';
import type {
  AddressedBotMatch,
  BotEngineMessage,
  BotEnginePrivateMessage,
  BotEngineUser,
  BotRecord,
  RoomQueueItem,
  TextCandidate
} from './botMatchingAndContent.ts';
import {
  ARABIC_ATHKAR,
  ARABIC_WISDOM_QUOTES,
  extractAddressedBotFromText,
  formatReplyTemplate,
  generateSmartLocalFallback,
  getPersonalityDescriptor,
  isWithinBotQuietHours,
  normalizeArabicCompact,
  normalizeArabicForMatch,
  textMatchesKeyword
} from './botMatchingAndContent.ts';
import type { BotEngineRuntime, BotPresenceAndTypingHelpers } from './botPresenceAndTyping.ts';

export function createBotMessageProcessors(
  runtime: BotEngineRuntime,
  helpers: BotPresenceAndTypingHelpers
) {
  const {
    ctx,
    getBots,
    getSettings,
    getReplies,
    welcomeCooldowns,
    replyCooldowns,
    activeConversations,
    ambientSilenceUntil,
    roomAmbientLastReplyAt,
    roomLastAmbientBotIdx,
    roomQueues,
    pmQueues,
    activeBotTriviaByRoom,
    ACTIVE_CONVERSATION_TTL_MS,
    MIN_TYPING_PREVIEW_MS,
    AMBIENT_ROOM_COOLDOWN_MS,
    consumeBotReplyBudget
  } = runtime;

  const {
    io,
    users,
    chatRooms,
    chatHistory,
    getCurrentTimeString,
    privateChatHistory,
    getPmPairKey,
    savePrivateChatHistory,
    onAwardTriviaPoints
  } = ctx;

  const {
    getBotLiveId,
    saveBotConversations,
    startRoomBotTyping,
    stopRoomBotTyping,
    startPmBotTyping,
    stopPmBotTyping,
    sendBotMessage,
    sendBotPrivateMessage,
    getActiveBotUsersInRoom
  } = helpers;

  function onUserJoinedRoom(joinedUser: BotEngineUser, roomId: string): void {
    const botSettings = getSettings();
    if (!botSettings.globalEnabled || !botSettings.welcomeEnabled) return;
    if (!joinedUser || joinedUser.isBot || joinedUser.isGhost) return;

    const activeBots = getActiveBotUsersInRoom(roomId);
    if (activeBots.length === 0) return;

    const now = Date.now();
    const lowerMember = joinedUser.username.trim().toLowerCase();
    const bots = getBots();

    const eligibleBot = activeBots.find((b) => {
      if (b.isGhost) return false;
      const botRecord = bots.find((rec) => getBotLiveId(rec.id) === b.id);
      if (!botRecord || !botRecord.enabled || botRecord.status === 'hidden') return false;
      const key = `${botRecord.id}::${lowerMember}`;
      const lastWelcome = welcomeCooldowns.get(key) || 0;
      return now - lastWelcome >= 5 * 60 * 1000;
    });

    if (!eligibleBot) return;

    const botRecord = bots.find((rec) => getBotLiveId(rec.id) === eligibleBot.id);
    if (!botRecord) return;

    welcomeCooldowns.set(`${botRecord.id}::${lowerMember}`, now);
    startRoomBotTyping(eligibleBot, roomId);

    const welcomeTimer = setTimeout(() => {
      runtime.welcomeTimers.delete(welcomeTimer);
      const latestSettings = getSettings();
      if (!latestSettings.globalEnabled || !latestSettings.welcomeEnabled) {
        stopRoomBotTyping(eligibleBot, roomId);
        return;
      }
      const stillBot = users.find((u) => u.id === eligibleBot.id && u.room === roomId);
      const stillMember = users.find(
        (u) => !u.isBot && u.username.trim().toLowerCase() === lowerMember && u.room === roomId
      );
      if (!stillBot || !stillMember) {
        stopRoomBotTyping(eligibleBot, roomId);
        return;
      }

      const roomObj = chatRooms.find((r) => r.id === roomId);
      const roomName = roomObj?.name || roomId;
      const memberDisplay = stillMember.displayName || stillMember.username;
      const isGuestOrNew = stillMember.role === 'guest' || (stillMember.likes || 0) < 10;
      const welcomeMsg = isGuestOrNew
        ? `نورت يا ${memberDisplay} 🌹 أهلاً بك ضيفاً عزيزاً في ${roomName}`
        : `نورت يا ${memberDisplay} 🌹 أهلاً فيك في ${roomName}`;
      const welcomeExtra = isGuestOrNew
        ? {
            welcomeCard: {
              memberName: memberDisplay,
              roomName,
              rulesSummary: roomObj?.desc || 'احترم الجميع، تجنب الروابط الإعلانية، واستمتع بالمحادثة والمسابقات.'
            }
          }
        : undefined;
      activeConversations.set(`${roomId}::${lowerMember}`, { botId: botRecord.id, updatedAt: Date.now() });
      recordBotTurnInMemory(botRecord.id, stillMember.username, 'دخل الغرفة', welcomeMsg);
      saveBotConversations();
      sendBotMessage(stillBot, roomId, welcomeMsg, welcomeExtra);
    }, 1500);
    runtime.welcomeTimers.add(welcomeTimer);
  }

  function messageMentionsOtherHumanInRoom(candidates: TextCandidate[], roomId: string, senderId: string): boolean {
    const otherHumans = users.filter(
      (u) => u.room === roomId && u.id !== senderId && !u.isBot && !u.isGhost && u.username
    );
    if (otherHumans.length === 0) return false;

    for (const human of otherHumans) {
      const namesToCheck = [human.username, human.displayName].filter((v): v is string => Boolean(v));
      for (const rawHumanName of namesToCheck) {
        const hNorm = normalizeArabicForMatch(rawHumanName);
        if (!hNorm || hNorm.length < 2) continue;
        const hWords = hNorm.split(/\s+/).filter(Boolean);
        for (const c of candidates) {
          if (!c?.norm) continue;
          const msgWords = c.norm.split(/\s+/).filter(Boolean);
          for (let i = 0; i <= msgWords.length - hWords.length; i++) {
            let ok = true;
            for (let j = 0; j < hWords.length; j++) {
              if (msgWords[i + j].replace(/^@+/, '') !== hWords[j]) {
                ok = false;
                break;
              }
            }
            if (ok) return true;
          }
        }
      }
    }
    return false;
  }

  function extractAddressedBot(
    candidates: TextCandidate[],
    activeBots: BotEngineUser[],
    roomId: string,
    sender: BotEngineUser
  ): AddressedBotMatch | null {
    const bots = getBots();
    const enabledBots: Array<{ botUser: BotEngineUser; botRecord: BotRecord }> = [];
    for (const botUser of activeBots) {
      const botRecord = bots.find((item) => getBotLiveId(item.id) === botUser.id);
      if (botRecord && botRecord.enabled) {
        enabledBots.push({ botUser, botRecord });
      }
    }
    if (enabledBots.length === 0) return null;

    for (const candidate of candidates) {
      if (!candidate?.raw) continue;
      const hit = extractAddressedBotFromText(candidate.raw, enabledBots);
      if (hit) return hit;
    }

    const lowerSender = String(sender?.username || '').trim().toLowerCase();
    const convKey = `${roomId}::${lowerSender}`;
    const conv = activeConversations.get(convKey);
    if (conv) {
      const now = Date.now();
      if (now - conv.updatedAt > ACTIVE_CONVERSATION_TTL_MS) {
        activeConversations.delete(convKey);
        saveBotConversations();
        return null;
      }

      if (messageMentionsOtherHumanInRoom(candidates, roomId, sender.id)) {
        activeConversations.delete(convKey);
        saveBotConversations();
        return null;
      }

      const activeTarget = enabledBots.find((item) => item.botRecord.id === conv.botId);
      if (!activeTarget) {
        activeConversations.delete(convKey);
        saveBotConversations();
        return null;
      }

      const firstNorm = candidates[0]?.norm || '';
      if (/^(خلاص|اسكت|اسكتي|توقف|توقفي|بس خلاص)$/u.test(firstNorm)) {
        activeConversations.delete(convKey);
        saveBotConversations();
        return null;
      }

      return {
        botUser: activeTarget.botUser,
        botRecord: activeTarget.botRecord,
        questionText: candidates[0]?.raw || '',
        explicitMention: false,
        isFollowUp: true
      };
    }

    return null;
  }

  function selectAmbientBotInRoom(
    activeBots: BotEngineUser[],
    roomId: string
  ): { botUser: BotEngineUser; botRecord: BotRecord } | null {
    if (!activeBots || activeBots.length === 0) return null;
    const bots = getBots();
    const visibleBots = activeBots.filter((b) => {
      if (b.isGhost) return false;
      const rec = bots.find((item) => getBotLiveId(item.id) === b.id);
      return Boolean(rec && rec.enabled && rec.status !== 'offline' && rec.status !== 'hidden');
    });
    if (visibleBots.length === 0) return null;
    const prevIdx = roomLastAmbientBotIdx.get(roomId) ?? -1;
    const nextIdx = (prevIdx + 1) % visibleBots.length;
    roomLastAmbientBotIdx.set(roomId, nextIdx);
    const botUser = visibleBots[nextIdx];
    const botRecord = bots.find((item) => getBotLiveId(item.id) === botUser.id);
    if (!botRecord || !botRecord.enabled || botRecord.status === 'offline' || botRecord.status === 'hidden') return null;
    return { botUser, botRecord };
  }

  async function processRoomMessageBatch(
    sender: BotEngineUser,
    roomId: string,
    items: RoomQueueItem[]
  ): Promise<void> {
    const botSettings = getSettings();
    const bots = getBots();
    const botReplies = getReplies();
    if (!botSettings.globalEnabled || !botSettings.autoRepliesEnabled) return;
    if (!sender || sender.isBot || !items || items.length === 0) return;

    const activeBots = getActiveBotUsersInRoom(roomId);
    if (activeBots.length === 0) return;

    const lastItem = items[items.length - 1];
    const mergedRawText = items.map((i) => i.rawText).filter(Boolean).join('\n').trim();
    const mergedOriginalText = items.map((i) => i.originalText).filter(Boolean).join('\n').trim();
    const effectiveText = mergedRawText || mergedOriginalText || lastItem.effectiveText;
    if (!effectiveText) return;

    const candidates: TextCandidate[] = [effectiveText, mergedOriginalText]
      .filter((t, idx, arr) => Boolean(t) && arr.indexOf(t) === idx)
      .map((t) => ({
        raw: t,
        lower: t.toLowerCase(),
        norm: normalizeArabicForMatch(t),
        compact: normalizeArabicCompact(t)
      }));

    const now = Date.now();
    const lowerSender = sender.username.trim().toLowerCase();
    const convKey = `${roomId}::${lowerSender}`;
    const configuredDelayMs = botSettings.delayedReplyEnabled
      ? Math.max(0, Number(botSettings.replyDelaySeconds ?? 1)) * 1000
      : 0;
    const effectiveTypingDelayMs =
      configuredDelayMs > 0 ? Math.max(configuredDelayMs, MIN_TYPING_PREVIEW_MS) : MIN_TYPING_PREVIEW_MS;
    const senderDisplay = sender.displayName || sender.username;

    let addressed: AddressedBotMatch | null = null;
    let replyContextText = '';
    const replyItem = [...items].reverse().find((i) => i.msg?.replyTo?.username);
    if (replyItem?.msg?.replyTo?.username) {
      const replyTargetLower = String(replyItem.msg.replyTo.username).trim().toLowerCase();
      const targetBotUser = activeBots.find((b) => b.username.trim().toLowerCase() === replyTargetLower);
      if (targetBotUser) {
        const targetBotRec = bots.find((item) => getBotLiveId(item.id) === targetBotUser.id);
        if (targetBotRec && targetBotRec.enabled && targetBotRec.status !== 'offline') {
          replyContextText = String(replyItem.msg.replyTo.text || '').trim();
          addressed = {
            botUser: targetBotUser,
            botRecord: targetBotRec,
            questionText: effectiveText,
            explicitMention: true,
            isFollowUp: false
          };
        }
      } else if (replyTargetLower !== lowerSender) {
        activeConversations.delete(convKey);
        saveBotConversations();
        return;
      }
    }

    if (!addressed) {
      addressed = extractAddressedBot(candidates, activeBots, roomId, sender);
    }

    const firstNorm = candidates[0]?.norm || '';

    const activeTrivia = activeBotTriviaByRoom.get(roomId);
    if (activeTrivia && firstNorm) {
      const compactSenderAns = normalizeArabicCompact(effectiveText);
      const isWinner = activeTrivia.answers.some((ans) => {
        const normAns = normalizeArabicForMatch(ans);
        const compAns = normalizeArabicCompact(ans);
        return firstNorm === normAns || firstNorm.includes(normAns) || (compAns && compactSenderAns.includes(compAns));
      });
      if (isWinner) {
        if (activeTrivia.timer) clearTimeout(activeTrivia.timer);
        activeBotTriviaByRoom.delete(roomId);
        if (typeof onAwardTriviaPoints === 'function') {
          onAwardTriviaPoints(sender.username, activeTrivia.reward, `إجابة صحيحة في مسابقة البوت (${roomId})`);
        }
        const winBot = activeBots.find((b) => b.id === activeTrivia.botId) || activeBots[0];
        if (winBot) {
          sendBotMessage(
            winBot,
            roomId,
            `🎉 أحسنت يا ${senderDisplay}! إجابة صحيحة (${activeTrivia.answers[0]}) — تم منحك +${activeTrivia.reward} نقطة 🏆`
          );
        }
        return;
      }
    }

    const isStopPhrase = /^(خلاص|اسكت|اسكتي|توقف|توقفي|بس خلاص|لا ترد|لا تردي)$/u.test(firstNorm);
    if (isStopPhrase) {
      activeConversations.delete(convKey);
      ambientSilenceUntil.set(convKey, now + 3 * 60 * 1000);
      saveBotConversations();
      return;
    }

    const trimmedRaw = effectiveText.trim();
    const isCoreCmd = /^\/(ملخص|توقيت|حكمة)(\s|$)/u.test(trimmedRaw);
    const isServiceCmd = /^\/(اذكار|أذكار|صلاة|صلاه|طقس)(\s|$)/u.test(trimmedRaw);
    if (isCoreCmd || (isServiceCmd && botSettings.servicesCommandsEnabled !== false)) {
      const responderUser = activeBots.find((b) => {
        const rec = bots.find((item) => getBotLiveId(item.id) === b.id);
        return rec && rec.enabled && rec.status !== 'offline' && !isWithinBotQuietHours(rec);
      });
      if (responderUser) {
        const botRec = bots.find((item) => getBotLiveId(item.id) === responderUser.id);
        if (botRec && consumeBotReplyBudget(botRec)) {
          if (trimmedRaw.startsWith('/توقيت')) {
            const nowStr = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
            sendBotMessage(responderUser, roomId, `🕒 التوقيت الحالي في الشات: ${nowStr} — يومكم سعيد يا ${senderDisplay} 🌹`);
            return;
          }
          if (trimmedRaw.startsWith('/حكمة')) {
            const q = ARABIC_WISDOM_QUOTES[Math.floor(Math.random() * ARABIC_WISDOM_QUOTES.length)];
            sendBotMessage(responderUser, roomId, `📜 حكمة اليوم لـ ${senderDisplay}:\n${q}`);
            return;
          }
          if (/^\/(اذكار|أذكار)(\s|$)/u.test(trimmedRaw)) {
            const thikr = ARABIC_ATHKAR[Math.floor(Math.random() * ARABIC_ATHKAR.length)];
            sendBotMessage(responderUser, roomId, `📿 ذكر لـ ${senderDisplay}:\n${thikr}`);
            return;
          }
          if (/^\/(صلاة|صلاه)(\s|$)/u.test(trimmedRaw)) {
            const cityArg = trimmedRaw.replace(/^\/(صلاة|صلاه)\s*/u, '').trim().slice(0, 60) || 'الرياض';
            startRoomBotTyping(responderUser, roomId);
            try {
              const res = await fetch(
                `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(cityArg)}&country=&method=4`,
                { signal: AbortSignal.timeout(4000) }
              );
              const json = (res.ok ? await res.json() : null) as {
                data?: { timings?: Record<string, string> };
              } | null;
              const timings = json?.data?.timings;
              stopRoomBotTyping(responderUser, roomId);
              if (timings && timings.Fajr) {
                sendBotMessage(
                  responderUser,
                  roomId,
                  `🕌 مواقيت الصلاة في (${cityArg}) لـ ${senderDisplay}:\nالفجر: ${timings.Fajr} | الظهر: ${timings.Dhuhr} | العصر: ${timings.Asr} | المغرب: ${timings.Maghrib} | العشاء: ${timings.Isha}`
                );
              } else {
                sendBotMessage(responderUser, roomId, `⚠️ لم أتمكن من العثور على مواقيت الصلاة لمدينة (${cityArg})، تأكد من اسم المدينة.`);
              }
            } catch {
              stopRoomBotTyping(responderUser, roomId);
              sendBotMessage(responderUser, roomId, `⚠️ تعذر الاتصال بخدمة مواقيت الصلاة لمدينة (${cityArg}) حالياً.`);
            }
            return;
          }
          if (/^\/طقس(\s|$)/u.test(trimmedRaw)) {
            const cityArg = trimmedRaw.replace(/^\/طقس\s*/u, '').trim().slice(0, 60) || 'الرياض';
            startRoomBotTyping(responderUser, roomId);
            try {
              const geoRes = await fetch(
                `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityArg)}&count=1&language=ar&format=json`,
                { signal: AbortSignal.timeout(4000) }
              );
              const geoJson = (geoRes.ok ? await geoRes.json() : null) as {
                results?: Array<{ latitude: number; longitude: number; name?: string }>;
              } | null;
              const place = geoJson?.results?.[0];
              if (!place) {
                stopRoomBotTyping(responderUser, roomId);
                sendBotMessage(responderUser, roomId, `⚠️ لم يتم العثور على المدينة (${cityArg}) في خرائط الطقس.`);
                return;
              }
              const wxRes = await fetch(
                `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`,
                { signal: AbortSignal.timeout(4000) }
              );
              const wxJson = (wxRes.ok ? await wxRes.json() : null) as {
                current?: {
                  temperature_2m?: number;
                  relative_humidity_2m?: number;
                  wind_speed_10m?: number;
                  weather_code?: number;
                };
              } | null;
              stopRoomBotTyping(responderUser, roomId);
              const cur = wxJson?.current;
              if (cur && typeof cur.temperature_2m === 'number') {
                const code = Number(cur.weather_code);
                const cond =
                  code === 0
                    ? 'صحو ☀️'
                    : code <= 3
                    ? 'غائم جزئياً ⛅'
                    : code <= 48
                    ? 'ضباب 🌫️'
                    : code <= 67
                    ? 'أمطار 🌧️'
                    : code <= 77
                    ? 'ثلوج ❄️'
                    : code <= 82
                    ? 'زخات مطر 🌦️'
                    : 'عواصف رعدية ⛈️';
                const resolvedCity = place.name || cityArg;
                sendBotMessage(
                  responderUser,
                  roomId,
                  `🌤️ حالة الطقس في (${resolvedCity}) لـ ${senderDisplay}:\nالحالة: ${cond} | الحرارة: ${Math.round(cur.temperature_2m)}°C | الرطوبة: ${cur.relative_humidity_2m ?? '--'}% | الرياح: ${Math.round(cur.wind_speed_10m ?? 0)} كم/س`
                );
              } else {
                sendBotMessage(responderUser, roomId, `⚠️ تعذر قراءة بيانات الطقس لمدينة (${cityArg}) حالياً.`);
              }
            } catch {
              stopRoomBotTyping(responderUser, roomId);
              sendBotMessage(responderUser, roomId, `⚠️ تعذر الاتصال بخدمة الطقس لمدينة (${cityArg}) حالياً.`);
            }
            return;
          }
          if (trimmedRaw.startsWith('/ملخص')) {
            const quota = consumeAiQuota(sender.username, sender.role);
            if (!quota.allowed) {
              sendBotMessage(responderUser, roomId, `⚠️ ${quota.reason || ''}`);
              return;
            }
            const roomMsgs = chatHistory.filter((m) => m.room === roomId).slice(-45);
            const roomObj = chatRooms.find((r) => r.id === roomId);
            startRoomBotTyping(responderUser, roomId);
            const summaryRes = await summarizeRoomMessages(roomObj?.name || roomId, roomMsgs);
            stopRoomBotTyping(responderUser, roomId);
            if (summaryRes.ok && summaryRes.text) {
              sendBotMessage(responderUser, roomId, `📝 ملخص الغرفة:\n${summaryRes.text}`);
            } else {
              sendBotMessage(responderUser, roomId, `⚠️ ${summaryRes.errorMessage || 'تعذر توليد ملخص الغرفة حالياً.'}`);
            }
            return;
          }
        }
      }
    }

    const mentionsOtherHuman = messageMentionsOtherHumanInRoom(candidates, roomId, sender.id);

    const dispatchSmartBotReply = async (
      botUser: BotEngineUser,
      botRecord: BotRecord,
      questionText: string,
      options: { isAmbient?: boolean } = {}
    ): Promise<void> => {
      if (isWithinBotQuietHours(botRecord) || !consumeBotReplyBudget(botRecord)) {
        return;
      }
      const { isAmbient = false } = options;
      const isFarewell = /(مع السلامه|باي|تصبحون على خير|في امان الله|اشوفك على خير|برب|نوم العوافي)/u.test(firstNorm);

      if (isFarewell) {
        activeConversations.delete(convKey);
        saveBotConversations();
      } else {
        ambientSilenceUntil.delete(convKey);
        activeConversations.set(convKey, { botId: botRecord.id, updatedAt: now });
        if (activeConversations.size > 400) {
          for (const [k, v] of activeConversations.entries()) {
            if (now - v.updatedAt > ACTIVE_CONVERSATION_TTL_MS) activeConversations.delete(k);
          }
        }
      }

      if (!questionText) {
        const mentionKey = `${botRecord.id}::${lowerSender}::mention`;
        if (now - (replyCooldowns.get(mentionKey) || 0) >= 4000) {
          replyCooldowns.set(mentionKey, now);
          const replyMsg = `لبيه يا ${senderDisplay}، أنا هنا! تكلم معي أو اسألني وراح أجاوبك 🌹`;
          recordBotTurnInMemory(botRecord.id, sender.username, effectiveText, replyMsg);
          saveBotConversations();
          startRoomBotTyping(botUser, roomId);
          await new Promise((r) => setTimeout(r, effectiveTypingDelayMs));
          const latestSettings = getSettings();
          if (!latestSettings.globalEnabled || !latestSettings.autoRepliesEnabled) {
            stopRoomBotTyping(botUser, roomId);
            return;
          }
          const liveBot = users.find((u) => u.id === botUser.id && u.room === roomId);
          if (!liveBot) {
            stopRoomBotTyping(botUser, roomId);
            return;
          }
          sendBotMessage(liveBot, roomId, replyMsg);
        }
        return;
      }

      const normQuestionKey = normalizeArabicForMatch(questionText) || questionText.toLowerCase();
      const qaKey = `${botRecord.id}::${lowerSender}::qa::${normQuestionKey}`;
      if (now - (replyCooldowns.get(qaKey) || 0) < 1500) {
        return;
      }
      replyCooldowns.set(qaKey, now);
      if (replyCooldowns.size > 500) {
        for (const [k, ts] of replyCooldowns.entries()) {
          if (now - ts > 10 * 60 * 1000) replyCooldowns.delete(k);
        }
      }

      const sortedRepliesFallback = [...getReplies()]
        .filter((r) => r && r.keyword && r.keyword.trim())
        .sort((a, b) => b.keyword.trim().length - a.keyword.trim().length);

      const qCandidates: TextCandidate[] = [
        {
          raw: questionText,
          lower: questionText.toLowerCase(),
          norm: normalizeArabicForMatch(questionText),
          compact: normalizeArabicCompact(questionText)
        }
      ];

      startRoomBotTyping(botUser, roomId);

      try {
        const currentSettings = getSettings();
        const quota =
          currentSettings.smartQaEnabled !== false ? consumeAiQuota(sender.username, sender.role) : { allowed: false };

        if (currentSettings.smartQaEnabled !== false && quota.allowed) {
          const roomObj = chatRooms.find((r) => r.id === roomId);
          const roomName = roomObj?.name || roomId;
          const startedAt = Date.now();

          const aiRes = await askBotAI({
            bot: botRecord,
            personalityDescriptor: getPersonalityDescriptor(botRecord.personality),
            senderName: senderDisplay,
            senderKey: sender.username,
            roomName,
            currentTime: getCurrentTimeString(),
            questionText,
            isAmbient,
            replyContextText
          });

          const elapsed = Date.now() - startedAt;
          const remainingDelay = Math.max(0, effectiveTypingDelayMs - elapsed);
          if (remainingDelay > 0) {
            await new Promise((r) => setTimeout(r, remainingDelay));
          }

          const latestSettings = getSettings();
          if (!latestSettings.globalEnabled || !latestSettings.autoRepliesEnabled) {
            stopRoomBotTyping(botUser, roomId);
            return;
          }
          const liveBot = users.find((u) => u.id === botUser.id && u.room === roomId);
          if (!liveBot) {
            stopRoomBotTyping(botUser, roomId);
            return;
          }

          if (aiRes.ok && aiRes.text) {
            if (!isFarewell) {
              activeConversations.set(convKey, { botId: botRecord.id, updatedAt: Date.now() });
            }
            saveBotConversations();
            sendBotMessage(liveBot, roomId, aiRes.text);
            return;
          }

          const fallbackRule = sortedRepliesFallback.find((r) => textMatchesKeyword(qCandidates, r.keyword));
          if (fallbackRule) {
            let replyText = formatReplyTemplate(fallbackRule.reply, senderDisplay, botRecord, getCurrentTimeString());
            const normKw = normalizeArabicForMatch(fallbackRule.keyword);
            if (normKw === 'كم الساعه' && !fallbackRule.reply.includes('{الوقت الحقيقي}')) {
              replyText = `${replyText} (${getCurrentTimeString()})`;
            }
            recordBotTurnInMemory(botRecord.id, sender.username, questionText, replyText);
            saveBotConversations();
            sendBotMessage(liveBot, roomId, replyText);
            return;
          }

          console.warn(
            `[BotAI] Fallback triggered for bot "${botRecord.username}" (${aiRes.errorCode}): ${aiRes.errorMessage}`
          );
          const localReply = generateSmartLocalFallback(botRecord, senderDisplay, questionText, false);
          recordBotTurnInMemory(botRecord.id, sender.username, questionText, localReply);
          saveBotConversations();
          sendBotMessage(liveBot, roomId, localReply);
          return;
        }

        const matchedRuleLocal = sortedRepliesFallback.find((r) => textMatchesKeyword(qCandidates, r.keyword));
        const replyText = matchedRuleLocal
          ? formatReplyTemplate(matchedRuleLocal.reply, senderDisplay, botRecord, getCurrentTimeString())
          : generateSmartLocalFallback(botRecord, senderDisplay, questionText, false);
        await new Promise((r) => setTimeout(r, effectiveTypingDelayMs));
        const latestSettings = getSettings();
        if (!latestSettings.globalEnabled || !latestSettings.autoRepliesEnabled) {
          stopRoomBotTyping(botUser, roomId);
          return;
        }
        const liveBot = users.find((u) => u.id === botUser.id && u.room === roomId);
        if (!liveBot) {
          stopRoomBotTyping(botUser, roomId);
          return;
        }
        recordBotTurnInMemory(botRecord.id, sender.username, questionText, replyText);
        saveBotConversations();
        sendBotMessage(liveBot, roomId, replyText);
      } catch (err) {
        stopRoomBotTyping(botUser, roomId);
        console.error('[BotAI] Unhandled async error:', err);
      }
    };

    if (addressed) {
      await dispatchSmartBotReply(addressed.botUser, addressed.botRecord, addressed.questionText, {
        isAmbient: false
      });
      return;
    }

    if (mentionsOtherHuman) {
      return;
    }

    const sortedReplies = [...botReplies]
      .filter((r) => r && r.keyword && r.keyword.trim())
      .sort((a, b) => b.keyword.trim().length - a.keyword.trim().length);

    const matchedRule = sortedReplies.find((r) => textMatchesKeyword(candidates, r.keyword));

    if (matchedRule) {
      const responder = activeBots.find((b) => {
        if (b.isGhost) return false;
        const rec = bots.find((item) => getBotLiveId(item.id) === b.id);
        if (!rec || !rec.enabled || rec.status === 'offline' || rec.status === 'hidden') return false;
        const cKey = `${rec.id}::${lowerSender}::kw::${matchedRule.id}`;
        return now - (replyCooldowns.get(cKey) || 0) >= 5 * 1000;
      });

      if (responder) {
        const botRecord = bots.find((item) => getBotLiveId(item.id) === responder.id);
        if (botRecord) {
          replyCooldowns.set(`${botRecord.id}::${lowerSender}::kw::${matchedRule.id}`, now);

          let replyText = formatReplyTemplate(matchedRule.reply, senderDisplay, botRecord, getCurrentTimeString());
          const normKw = normalizeArabicForMatch(matchedRule.keyword);
          if (normKw === 'كم الساعه' && !matchedRule.reply.includes('{الوقت الحقيقي}')) {
            replyText = `${replyText} (${getCurrentTimeString()})`;
          }
          if (normKw === 'من انت' && !replyText.includes(botRecord.username)) {
            replyText = `أنا ${botRecord.username} (${botRecord.personality}) — ${replyText}`;
          }

          activeConversations.set(convKey, { botId: botRecord.id, updatedAt: now });
          startRoomBotTyping(responder, roomId);

          await new Promise((r) => setTimeout(r, effectiveTypingDelayMs));
          const latestSettings = getSettings();
          if (!latestSettings.globalEnabled || !latestSettings.autoRepliesEnabled) {
            stopRoomBotTyping(responder, roomId);
            return;
          }
          const liveBot = users.find((u) => u.id === responder.id && u.room === roomId);
          if (!liveBot) {
            stopRoomBotTyping(responder, roomId);
            return;
          }
          recordBotTurnInMemory(botRecord.id, sender.username, effectiveText, replyText);
          saveBotConversations();
          sendBotMessage(liveBot, roomId, replyText);
          return;
        }
      }
    }

    if (ambientSilenceUntil.size > 300) {
      for (const [k, until] of ambientSilenceUntil.entries()) {
        if (now >= until) ambientSilenceUntil.delete(k);
      }
    }
    const silencedUntil = ambientSilenceUntil.get(convKey) || 0;
    if (now < silencedUntil) {
      return;
    }

    if (!mergedRawText && !mergedOriginalText) {
      return;
    }

    const lastAmbientAt = roomAmbientLastReplyAt.get(roomId) || 0;
    if (now - lastAmbientAt < AMBIENT_ROOM_COOLDOWN_MS) {
      return;
    }

    const picked = selectAmbientBotInRoom(activeBots, roomId);
    if (picked) {
      roomAmbientLastReplyAt.set(roomId, now);
      await dispatchSmartBotReply(picked.botUser, picked.botRecord, effectiveText, {
        isAmbient: true
      });
    }
  }

  async function drainRoomQueue(queueKey: string, roomId: string): Promise<void> {
    const rq = roomQueues.get(queueKey);
    if (!rq || rq.processing) return;
    rq.processing = true;
    try {
      while (rq.messages.length > 0) {
        const items = rq.messages.splice(0, rq.messages.length);
        await processRoomMessageBatch(rq.sender, roomId, items);
      }
    } finally {
      rq.processing = false;
      if (rq.messages.length === 0 && !rq.timer) {
        roomQueues.delete(queueKey);
      }
    }
  }

  function onRoomMessage(sender: BotEngineUser, msg: BotEngineMessage, rawOriginalText = ''): void {
    const botSettings = getSettings();
    if (!botSettings.globalEnabled || !botSettings.autoRepliesEnabled) return;
    if (!sender || sender.isBot) return;
    if (!msg) return;

    const rawText = typeof msg.text === 'string' ? msg.text.trim() : '';
    const originalText = typeof rawOriginalText === 'string' ? rawOriginalText.trim() : '';
    const hasMediaAttachment = Boolean(msg.mediaUrl || msg.voiceNote);
    if (!rawText && !originalText && !hasMediaAttachment) return;

    const roomId = sender.room;
    const activeBots = getActiveBotUsersInRoom(roomId);
    if (activeBots.length === 0) return;

    const effectiveText =
      rawText || originalText || (msg.voiceNote ? '[أرسل رسالة صوتية]' : '[أرسل صورة أو ملصق]');
    const lowerSender = sender.username.trim().toLowerCase();
    const queueKey = `${roomId}::${lowerSender}`;

    const normCheck = normalizeArabicForMatch(effectiveText);
    if (/^(خلاص|اسكت|اسكتي|توقف|توقفي|بس خلاص|لا ترد|لا تردي)$/u.test(normCheck)) {
      const existingQ = roomQueues.get(queueKey);
      if (existingQ?.timer) {
        clearTimeout(existingQ.timer);
      }
      roomQueues.delete(queueKey);
      activeConversations.delete(queueKey);
      ambientSilenceUntil.set(queueKey, Date.now() + 3 * 60 * 1000);
      saveBotConversations();
      for (const b of activeBots) {
        stopRoomBotTyping(b, roomId);
      }
      return;
    }

    let rq = roomQueues.get(queueKey);
    if (!rq) {
      rq = { messages: [], timer: null, processing: false, sender };
      roomQueues.set(queueKey, rq);
    } else {
      rq.sender = sender;
    }

    rq.messages.push({ rawText, originalText, effectiveText, msg });

    if (rq.timer) {
      clearTimeout(rq.timer);
      rq.timer = null;
    }

    rq.timer = setTimeout(() => {
      if (rq) rq.timer = null;
      void drainRoomQueue(queueKey, roomId);
    }, 240);
  }

  async function processPrivateMessageBatch(
    _queueKey: string,
    batchText: string,
    sender: BotEngineUser,
    botRecord: BotRecord,
    lastPm: BotEnginePrivateMessage | null
  ): Promise<void> {
    if (!consumeBotReplyBudget(botRecord)) {
      stopPmBotTyping(botRecord, sender);
      return;
    }
    const botSettings = getSettings();
    const senderDisplay = sender.displayName || sender.username;

    let questionText = batchText;
    const botNorm = normalizeArabicForMatch(botRecord.username);
    if (botNorm) {
      const escapedBot = botRecord.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const leadingBotRe = new RegExp(`^[@꧁✿★]*\\s*${escapedBot}[\\s:،,\\-!؟?.]*`, 'iu');
      const stripped = batchText.replace(leadingBotRe, '').trim();
      if (stripped) questionText = stripped;
    }

    const configuredDelayMs = botSettings.delayedReplyEnabled
      ? Math.max(0, Number(botSettings.replyDelaySeconds ?? 1)) * 1000
      : 0;
    const effectiveTypingDelayMs =
      configuredDelayMs > 0 ? Math.max(configuredDelayMs, MIN_TYPING_PREVIEW_MS) : MIN_TYPING_PREVIEW_MS;

    startPmBotTyping(botRecord, sender);

    const candidates: TextCandidate[] = [
      {
        raw: questionText,
        lower: questionText.toLowerCase(),
        norm: normalizeArabicForMatch(questionText),
        compact: normalizeArabicCompact(questionText)
      }
    ];
    if (batchText !== questionText) {
      candidates.push({
        raw: batchText,
        lower: batchText.toLowerCase(),
        norm: normalizeArabicForMatch(batchText),
        compact: normalizeArabicCompact(batchText)
      });
    }

    const sortedReplies = [...getReplies()]
      .filter((r) => r && r.keyword && r.keyword.trim())
      .sort((a, b) => b.keyword.trim().length - a.keyword.trim().length);

    try {
      const pmQuota =
        botSettings.smartQaEnabled !== false ? consumeAiQuota(sender.username, sender.role) : { allowed: false };
      if (botSettings.smartQaEnabled !== false && pmQuota.allowed) {
        const startedAt = Date.now();
        const aiRes = await askBotAI({
          bot: botRecord,
          personalityDescriptor: getPersonalityDescriptor(botRecord.personality),
          senderName: senderDisplay,
          senderKey: sender.username,
          roomName: 'المحادثة الخاصة',
          currentTime: getCurrentTimeString(),
          questionText,
          isPrivate: true
        });

        const elapsed = Date.now() - startedAt;
        const remainingDelay = Math.max(0, effectiveTypingDelayMs - elapsed);
        if (remainingDelay > 0) {
          await new Promise((r) => setTimeout(r, remainingDelay));
        }

        const latestSettings = getSettings();
        if (!latestSettings.globalEnabled || !latestSettings.autoRepliesEnabled || latestSettings.privateRepliesEnabled === false) {
          stopPmBotTyping(botRecord, sender);
          return;
        }
        const latestBot = getBots().find((b) => b.id === botRecord.id);
        if (!latestBot || !latestBot.enabled || latestBot.status === 'offline') {
          stopPmBotTyping(botRecord, sender);
          return;
        }

        if (aiRes.ok && aiRes.text) {
          saveBotConversations();
          sendBotPrivateMessage(latestBot, sender, aiRes.text, lastPm);
          return;
        }

        const fallbackRule = sortedReplies.find((r) => textMatchesKeyword(candidates, r.keyword));
        if (fallbackRule) {
          let replyText = formatReplyTemplate(fallbackRule.reply, senderDisplay, latestBot, getCurrentTimeString());
          const normKw = normalizeArabicForMatch(fallbackRule.keyword);
          if (normKw === 'كم الساعه' && !fallbackRule.reply.includes('{الوقت الحقيقي}')) {
            replyText = `${replyText} (${getCurrentTimeString()})`;
          }
          if (normKw === 'من انت' && !replyText.includes(latestBot.username)) {
            replyText = `أنا ${latestBot.username} (${latestBot.personality}) — ${replyText}`;
          }
          recordBotTurnInMemory(latestBot.id, sender.username, questionText, replyText);
          saveBotConversations();
          sendBotPrivateMessage(latestBot, sender, replyText, lastPm);
          return;
        }

        console.warn(
          `[BotAI][PM] Local fallback for bot "${latestBot.username}" (${aiRes.errorCode}): ${aiRes.errorMessage}`
        );
        const localReply = generateSmartLocalFallback(latestBot, senderDisplay, questionText, true);
        recordBotTurnInMemory(latestBot.id, sender.username, questionText, localReply);
        saveBotConversations();
        sendBotPrivateMessage(latestBot, sender, localReply, lastPm);
        return;
      }

      const matchedRule = sortedReplies.find((r) => textMatchesKeyword(candidates, r.keyword));
      let replyText = '';
      if (matchedRule) {
        replyText = formatReplyTemplate(matchedRule.reply, senderDisplay, botRecord, getCurrentTimeString());
        const normKw = normalizeArabicForMatch(matchedRule.keyword);
        if (normKw === 'كم الساعه' && !matchedRule.reply.includes('{الوقت الحقيقي}')) {
          replyText = `${replyText} (${getCurrentTimeString()})`;
        }
        if (normKw === 'من انت' && !replyText.includes(botRecord.username)) {
          replyText = `أنا ${botRecord.username} (${botRecord.personality}) — ${replyText}`;
        }
      } else {
        replyText = generateSmartLocalFallback(botRecord, senderDisplay, questionText, true);
      }

      await new Promise((r) => setTimeout(r, effectiveTypingDelayMs));
      const latestBot = getBots().find((b) => b.id === botRecord.id);
      const latestSettings = getSettings();
      if (
        !latestBot ||
        !latestBot.enabled ||
        latestBot.status === 'offline' ||
        !latestSettings.globalEnabled ||
        !latestSettings.autoRepliesEnabled ||
        latestSettings.privateRepliesEnabled === false
      ) {
        stopPmBotTyping(botRecord, sender);
        return;
      }
      recordBotTurnInMemory(latestBot.id, sender.username, batchText, replyText);
      saveBotConversations();
      sendBotPrivateMessage(latestBot, sender, replyText, lastPm);
    } catch (err) {
      console.error('[BotAI][PM] Unhandled batch error:', err);
      stopPmBotTyping(botRecord, sender);
    }
  }

  async function drainPrivateQueue(queueKey: string): Promise<void> {
    const q = pmQueues.get(queueKey);
    if (!q || q.processing) return;
    q.processing = true;
    try {
      while (q.messages.length > 0) {
        const items = q.messages.splice(0, q.messages.length);
        const batchText = items.map((i) => i.text).filter(Boolean).join('\n');
        const lastItem = items[items.length - 1];
        if (batchText) {
          await processPrivateMessageBatch(queueKey, batchText, lastItem.sender, q.botRecord, lastItem.pm);
        }
      }
    } finally {
      q.processing = false;
      if (q.messages.length === 0 && !q.timer) {
        pmQueues.delete(queueKey);
      }
    }
  }

  function onPrivateMessage(
    sender: BotEngineUser,
    targetBotUsername: string,
    rawText: string,
    incomingPm: BotEnginePrivateMessage | null = null
  ): boolean {
    const botSettings = getSettings();
    const bots = getBots();
    if (!botSettings.globalEnabled || !botSettings.autoRepliesEnabled || botSettings.privateRepliesEnabled === false) {
      return false;
    }
    if (!sender || sender.isBot) return false;

    let text = String(rawText || '').trim();
    if (!text && incomingPm) {
      if (incomingPm.voiceNote) text = '[أرسل رسالة صوتية]';
      else if (incomingPm.mediaUrl) text = '[أرسل صورة أو ملصق]';
    }
    if (!text) return false;

    const cleanTarget = String(targetBotUsername || '').trim().toLowerCase();
    const normTarget = normalizeArabicForMatch(targetBotUsername);
    const botRecord =
      bots.find((b) => b.username.trim().toLowerCase() === cleanTarget) ||
      bots.find((b) => normalizeArabicForMatch(b.username) === normTarget);

    if (!botRecord || !botRecord.enabled || botRecord.status === 'offline') {
      return false;
    }

    const now = Date.now();
    const lowerSender = String(sender.username || '').trim().toLowerCase();

    if (privateChatHistory && getPmPairKey && savePrivateChatHistory) {
      const pairKey = getPmPairKey(sender.username, botRecord.username);
      const historyList = privateChatHistory.get(pairKey);
      if (historyList) {
        let changed = false;
        const botLower = botRecord.username.trim().toLowerCase();
        for (const m of historyList) {
          if (m && String(m.toUsername || '').trim().toLowerCase() === botLower && m.status !== 'read') {
            m.status = 'read';
            m.readAt = now;
            changed = true;
          }
        }
        if (changed) {
          savePrivateChatHistory();
        }
      }
    }

    if (sender.id && io.sockets.sockets.get(sender.id)?.connected) {
      io.to(sender.id).emit('privateMessagesRead', { byUsername: botRecord.username, readAt: now });
    }

    const queueKey = `${botRecord.id}::${lowerSender}`;
    let q = pmQueues.get(queueKey);
    if (!q) {
      q = { messages: [], timer: null, processing: false, botRecord };
      pmQueues.set(queueKey, q);
    } else {
      q.botRecord = botRecord;
    }

    q.messages.push({ text, sender, pm: incomingPm });

    if (q.timer) {
      clearTimeout(q.timer);
      q.timer = null;
    }

    q.timer = setTimeout(() => {
      if (q) q.timer = null;
      void drainPrivateQueue(queueKey);
    }, 320);

    return true;
  }

  return {
    onUserJoinedRoom,
    onRoomMessage,
    onPrivateMessage
  };
}
