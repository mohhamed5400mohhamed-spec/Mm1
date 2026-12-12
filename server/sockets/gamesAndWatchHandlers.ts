import type { Server as SocketIOServer, Socket } from 'socket.io';
import {
  getWatchTogetherState,
  setWatchTogetherState
} from '../audio/sfuAdapter.ts';
import {
  POINTS_STORE_CATALOG,
  recordPointsLedger,
  getUserPointsLedger,
  getUserDailyQuests,
  claimUserDailyQuest,
  grantExtraSpin,
  spinAuthoritativeWheel,
  computeMemberAchievements,
  startLiveRoomQuiz,
  getActiveLiveRoomQuiz,
  submitLiveQuizAnswer,
  startHostRoomQuiz,
  endHostRoomQuiz,
  awardHostQuizWinner,
  sanitizeQuizForClient,
  create1v1Challenge,
  activate1v1Challenge,
  get1v1Challenge,
  getUser1v1Challenges,
  play1v1Move,
  decline1v1Challenge,
  getSafeChallengeView,
  getHallOfFame
} from '../games/serverGamesEngine.ts';
import { fetchWithTimeout } from '../media/youtubeSearchService.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface GamesWatchSocketUser {
  id: string;
  username: string;
  displayName?: string;
  role: string;
  room: string;
  points?: number;
  likes?: number;
  isJailed?: boolean;
  micSlot?: number | null;
  sessionToken?: string;
  nameGradient?: string;
  avatarFrame?: string;
}

export interface GamesWatchMemberRecord {
  displayName?: string;
  avatarUrl?: string;
  points?: number;
  likes?: number;
  tempPerks?: Array<{ id: string; type: string; value: string; expiresAt: number }>;
  nameGradient?: string;
  avatarFrame?: string;
}

export interface GamesWatchStoredMessage {
  id: string;
  room: string;
  username: string;
  badge?: string;
  badgeColor?: string;
  text: string;
  time: string;
  timestamp: number;
}

export interface GamesWatchWallPost {
  username: string;
  timestamp: number;
  updatedAt?: number;
}

export interface GamesAndWatchDeps<TWallPost extends GamesWatchWallPost = GamesWatchWallPost> {
  io: SocketIOServer;
  users: GamesWatchSocketUser[];
  registeredMembers: Record<string, GamesWatchMemberRecord>;
  chatHistory: GamesWatchStoredMessage[];
  wallPosts: TWallPost[];
  activeSessions: Map<string, { user: GamesWatchSocketUser }>;
  watchTogetherPullCooldown: Map<string, number>;
  watchTogetherRoomSeq: Map<string, number>;
  roomQuizExpiryTimers: Map<string, NodeJS.Timeout>;
  findSocketUser: (socketId: string) => GamesWatchSocketUser | undefined;
  isSupremeHassan: (user?: { role?: string } | null) => boolean;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: GamesWatchMemberRecord } | null;
  sanitizeText: (str?: string | null) => string;
  saveWatchTogetherStates: () => void;
  saveMembers: () => void;
  saveHistory: () => void;
  saveWallPosts: () => void;
  persistActiveSessions: () => void;
  pruneRoomChatHistory: (room: string) => void;
  getCurrentTimeString: () => string;
  logMonitorEvent: (
    type: 'role' | 'room' | 'join' | 'leave' | 'word_filter' | 'security' | 'ban' | 'jail' | 'kick' | 'likes' | 'mic_drop' | 'mic_pull' | 'mic_take' | 'mute' | 'siren' | 'warn',
    message: string,
    actor: string,
    target?: string
  ) => void;
  bumpWatchTogetherRoomSeq: (roomId?: string) => number;
  clearRoomQuizExpiryTimer: (roomId: string) => void;
  broadcastRoomUsers: (room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: GamesWatchSocketUser, excludeSocketId?: string) => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: GamesWatchSocketUser) => void;
  emitRegisteredMemberDelta: (type: 'upsert' | 'delete', targetUsername: string) => void;
  serializeWallPostForClient: (post: TWallPost) => unknown;
}

export function attachGamesAndWatchHandlers<TWallPost extends GamesWatchWallPost>(
  socket: Socket,
  deps: GamesAndWatchDeps<TWallPost>
): void {
  const {
    io,
    users,
    registeredMembers,
    chatHistory,
    wallPosts,
    activeSessions,
    watchTogetherPullCooldown,
    watchTogetherRoomSeq,
    roomQuizExpiryTimers
  } = deps;

  type GamesAck = (res: { ok: boolean; error?: string; [key: string]: unknown }) => void;

  const findUserInCluster = (usernameLower: string): GamesWatchSocketUser | undefined => {
    const local = users.find((u) => u.username.toLowerCase() === usernameLower);
    if (local) return local;
    if (sharedClusterStore.getStatus().redisConnected) {
      return sharedClusterStore
        .getRemotePresenceUsers<GamesWatchSocketUser>()
        .find((u) => typeof u.username === 'string' && u.username.toLowerCase() === usernameLower);
    }
    return undefined;
  };

  socket.on(
    'syncWatchTogether',
    async ({
      videoId,
      title,
      isPlaying,
      positionSeconds
    }: {
      videoId?: string;
      title?: string;
      isPlaying?: boolean;
      positionSeconds?: number;
    }, ack?: GamesAck) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room || user.room === 'خارج الغرف') {
        ack?.({ ok: false, error: 'يجب الدخول إلى غرفة أولاً.' });
        return;
      }

      const existingState = getWatchTogetherState(user.room);
      const hasActiveBroadcast = Boolean(existingState && existingState.videoId);
      const isCurrentHost =
        hasActiveBroadcast &&
        Boolean(existingState?.hostUsername && existingState.hostUsername.toLowerCase() === user.username.toLowerCase());

      if (hasActiveBroadcast && !isCurrentHost) {
        const msg = `المتحكم بالمشاهدة الجماعية حالياً هو [${existingState?.hostDisplayName || existingState?.hostUsername}] فقط، وبقية الأعضاء مشاهدون ومستمعون.`;
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }

      if (!hasActiveBroadcast) {
        if (!deps.isSupremeHassan(user) && !deps.hasPermission(user.role, 'canWatchTogether')) {
          const msg = 'عفواً، ليست لديك صلاحية تشغيل المشاهدة الجماعية المتزامنة.';
          socket.emit('systemAlert', msg);
          ack?.({ ok: false, error: msg });
          return;
        }
        const cooldownUntil = watchTogetherPullCooldown.get(user.username.toLowerCase()) || 0;
        if (cooldownUntil > Date.now() && !deps.isSupremeHassan(user)) {
          const secsLeft = Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000));
          const msg = `⏳ تم سحب بث المشاهدة الجماعية منك إدارياً، يمكنك المحاولة بعد ${secsLeft} ثانية.`;
          socket.emit('systemAlert', msg);
          ack?.({ ok: false, error: msg });
          return;
        }
      }

      const rawCleanVid = deps.sanitizeText(videoId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
      const cleanVid = /^[a-zA-Z0-9_-]{11}$/.test(rawCleanVid) ? rawCleanVid : '';

      if (!cleanVid) {
        deps.bumpWatchTogetherRoomSeq(user.room);
        setWatchTogetherState(user.room, null);
        deps.saveWatchTogetherStates();
        void sharedClusterStore.syncClusterWatchTogether(user.room, null);
        io.to(user.room).emit('watchTogetherUpdated', {
          room: user.room,
          videoId: '',
          title: '',
          isPlaying: false,
          positionSeconds: 0,
          updatedBy: user.username,
          hostUsername: '',
          hostDisplayName: '',
          updatedAt: Date.now()
        });
        ack?.({ ok: true });
        return;
      }

      const seqAtStart = deps.bumpWatchTogetherRoomSeq(user.room);

      let resolvedTitle = deps.sanitizeText(title || '').slice(0, 120);
      if (!resolvedTitle || resolvedTitle === 'مشاهدة جماعية') {
        if (existingState && existingState.videoId === cleanVid && existingState.title) {
          resolvedTitle = existingState.title;
        } else {
          try {
            const oembedRes = await fetchWithTimeout(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${cleanVid}`)}&format=json`,
              { headers: { Accept: 'application/json' } },
              1200
            );
            if (oembedRes.ok) {
              const oembedData = (await oembedRes.json()) as { title?: unknown };
              if (typeof oembedData?.title === 'string' && oembedData.title.trim()) {
                resolvedTitle = deps.sanitizeText(oembedData.title).slice(0, 120);
              }
            }
          } catch {}
        }
      }
      if (!resolvedTitle) resolvedTitle = 'مشاهدة جماعية';

      const roomNow = users.find((u) => u.id === socket.id);
      if (!roomNow || roomNow.room !== user.room) return;
      if ((watchTogetherRoomSeq.get(user.room) || 0) !== seqAtStart) return;

      const latestState = getWatchTogetherState(user.room);
      if (
        latestState &&
        latestState.videoId &&
        latestState.hostUsername &&
        latestState.hostUsername.toLowerCase() !== user.username.toLowerCase()
      ) {
        return;
      }

      const cleanPos = Math.max(0, Number(positionSeconds) || 0);
      const nextState = setWatchTogetherState(user.room, {
        room: user.room,
        videoId: cleanVid,
        youtubeId: cleanVid,
        url: `https://www.youtube.com/watch?v=${cleanVid}`,
        mediaType: 'youtube',
        title: resolvedTitle,
        isPlaying: Boolean(isPlaying),
        positionSeconds: cleanPos,
        positionSec: cleanPos,
        updatedBy: user.username,
        hostUsername: user.username,
        hostDisplayName: user.displayName || user.username,
        updatedAt: Date.now()
      });
      deps.saveWatchTogetherStates();
      void sharedClusterStore.syncClusterWatchTogether(user.room, nextState as unknown as Record<string, unknown>);
      io.to(user.room).emit('watchTogetherUpdated', nextState);
      ack?.({ ok: true });
    }
  );

  socket.on('pullWatchTogether', (ack?: GamesAck) => {
    const admin = deps.findSocketUser(socket.id);
    if (!admin || !admin.room || admin.room === 'خارج الغرف') {
      ack?.({ ok: false, error: 'يجب التواجد في غرفة نشطة.' });
      return;
    }

    if (!deps.isSupremeHassan(admin) && !deps.hasPermission(admin.role, 'canPullWatchTogether')) {
      const msg = 'عفواً، ليست لديك صلاحية سحب بث المشاهدة الجماعية.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const existingState = getWatchTogetherState(admin.room);
    if (!existingState || !existingState.videoId) {
      const msg = 'لا يوجد بث مشاهدة جماعية نشط حالياً في هذه الغرفة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const hostUsername = (existingState.hostUsername || existingState.updatedBy || '').trim();
    const isSelfPull = hostUsername.toLowerCase() === admin.username.toLowerCase();

    if (!deps.isSupremeHassan(admin) && hostUsername && !isSelfPull) {
      const onlineHost =
        users.find((u) => u.username.toLowerCase() === hostUsername.toLowerCase()) ||
        sharedClusterStore
          .getRemotePresenceUsers<GamesWatchSocketUser>()
          .find((u) => typeof u.username === 'string' && u.username.toLowerCase() === hostUsername.toLowerCase());
      const regHost = deps.getRegisteredMember(hostUsername)?.member;
      const hostRole = onlineHost?.role || (regHost as { role?: string } | undefined)?.role || 'guest';
      const actorLevel = deps.getRoleLevel(admin.role);
      const hostLevel = deps.getRoleLevel(hostRole);
      if (hostRole.toLowerCase() === 'hassan' || hostLevel >= actorLevel) {
        const msg = `🚫 لا تملك صلاحية سحب بث المشاهدة الجماعية من رتبة مساوية أو أعلى منك (${hostUsername}).`;
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
    }

    deps.bumpWatchTogetherRoomSeq(admin.room);
    setWatchTogetherState(admin.room, null);
    deps.saveWatchTogetherStates();
    void sharedClusterStore.syncClusterWatchTogether(admin.room, null);

    if (hostUsername && !isSelfPull) {
      const cooldownUntil = Date.now() + 30_000;
      watchTogetherPullCooldown.set(hostUsername.toLowerCase(), cooldownUntil);
      void sharedClusterStore.publishClusterWatchTogetherCooldown(hostUsername.toLowerCase(), cooldownUntil);
      const hostSocketUser =
        users.find((u) => u.username.toLowerCase() === hostUsername.toLowerCase()) ||
        sharedClusterStore
          .getRemotePresenceUsers<GamesWatchSocketUser>()
          .find((u) => typeof u.username === 'string' && u.username.toLowerCase() === hostUsername.toLowerCase());
      if (hostSocketUser?.id) {
        io.to(hostSocketUser.id).emit('systemAlert', `🛑 تم سحب وإيقاف بث المشاهدة الجماعية منك بواسطة [${admin.displayName || admin.username}].`);
      }
    }

    io.to(admin.room).emit('watchTogetherUpdated', {
      room: admin.room,
      videoId: '',
      title: '',
      isPlaying: false,
      positionSeconds: 0,
      updatedBy: admin.username,
      hostUsername: '',
      hostDisplayName: '',
      updatedAt: Date.now()
    });

    const actorLabel = deps.isSupremeHassan(admin) ? 'الإدارة العليا' : admin.role === 'admin' ? 'مدير النظام' : 'المشرف';
    const pullNotice: GamesWatchStoredMessage = {
      id: `wt-pull-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      room: admin.room,
      username: 'إدارة حسان برو',
      badge: 'سحب البث 📺',
      badgeColor: 'text-rose-500',
      text: hostUsername
        ? `تم سحب وإنهاء بث المشاهدة الجماعية من [${existingState.hostDisplayName || hostUsername}] بواسطة ${actorLabel} (${admin.displayName || admin.username}).`
        : `تم إنهاء بث المشاهدة الجماعية في الغرفة بواسطة ${actorLabel} (${admin.displayName || admin.username}).`,
      time: deps.getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(pullNotice);
    deps.pruneRoomChatHistory(admin.room);
    deps.saveHistory();
    io.to(admin.room).emit('message', pullNotice);

    deps.logMonitorEvent(
      'room',
      `سحب وإنهاء بث المشاهدة الجماعية في [${admin.room}] من [${hostUsername || 'غير محدد'}] بواسطة ${admin.username}`,
      admin.username,
      hostUsername || undefined
    );
    socket.emit('systemAlert', 'تم سحب وإيقاف بث المشاهدة الجماعية في الغرفة بنجاح 🛑');
    ack?.({ ok: true });
  });

  // ================= STAGE 6 & 8: AUTHORITATIVE GAMES, QUESTS, LEADERBOARD, STORE & LEDGER =================
  socket.on('getGamesAndEconomyState', () => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) return;
    const reg = deps.getRegisteredMember(user.username)?.member;
    const membersSnapshot = Object.entries(registeredMembers).map(([username, m]) => ({
      username,
      displayName: m?.displayName || username,
      avatarUrl: m?.avatarUrl,
      points: m?.points || 0,
      likes: m?.likes || 0
    }));
    const topPoints = [...membersSnapshot].sort((a, b) => b.points - a.points).slice(0, 12);
    const topLikes = [...membersSnapshot].sort((a, b) => b.likes - a.likes).slice(0, 12);
    socket.emit('gamesAndEconomyState', {
      points: user.points || 0,
      likes: user.likes || 0,
      storeCatalog: POINTS_STORE_CATALOG,
      quests: user.role === 'guest' ? [] : getUserDailyQuests(user.username),
      ledger: user.role === 'guest' ? [] : getUserPointsLedger(user.username),
      achievements: reg ? computeMemberAchievements(reg as Parameters<typeof computeMemberAchievements>[0]) : [],
      hallOfFame: { topPoints, topLikes, archived: getHallOfFame() },
      activeQuiz: user.room ? sanitizeQuizForClient(getActiveLiveRoomQuiz(user.room)) : null,
      challenges: user.role === 'guest' ? [] : getUser1v1Challenges(user.username).map((c) => getSafeChallengeView(c, user.username))
    });
  });

  const scheduleQuizRoundAutoExpiry = (
    roomId: string,
    roundId: string,
    endsAt: number,
    isHostMode: boolean,
    hostDisplayName?: string,
    displayAnswer?: string,
    verbalOnly?: boolean
  ) => {
    deps.clearRoomQuizExpiryTimer(roomId);
    const delayMs = Math.max(1000, endsAt - Date.now() + 250);
    const timer = setTimeout(() => {
      roomQuizExpiryTimers.delete(roomId);
      const current = getActiveLiveRoomQuiz(roomId, { includeJustExpired: true });
      if (current && current.id === roundId && !current.winnerUsername) {
        endHostRoomQuiz(roomId);
        io.to(roomId).emit('roomQuizStateUpdated', null);
        if (isHostMode) {
          io.to(roomId).emit('quizHostBuzzer', {
            kind: 'end',
            room: roomId,
            hostName: hostDisplayName || 'المذيع'
          });
        }
        if (!verbalOnly && displayAnswer) {
          const timeoutMsg: GamesWatchStoredMessage = {
            id: `quiztimeout-${Date.now()}`,
            room: roomId,
            username: 'مذيع المسابقات الذكي 🧠',
            badge: 'انتهى الوقت',
            badgeColor: 'text-slate-400',
            text: `⏱️ انتهى وقت سؤال المسابقة دون إجابة صحيحة! الإجابة الصحيحة كانت: ${displayAnswer}`,
            time: deps.getCurrentTimeString(),
            timestamp: Date.now()
          };
          chatHistory.push(timeoutMsg);
          deps.pruneRoomChatHistory(roomId);
          deps.saveHistory();
          io.to(roomId).emit('message', timeoutMsg);
        }
      }
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    roomQuizExpiryTimers.set(roomId, timer);
  };

  socket.on('startRoomQuiz', ({ category }: { category?: 'trivia' | 'scramble' | 'math' | 'poetry' } = {}, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف' || user.isJailed) {
      ack?.({ ok: false, error: 'تعذر إطلاق المسابقة في هذه الحالة.' });
      return;
    }
    const canHost = deps.isStaffUser(user) || deps.hasPermission(user.role, 'canPinMessage') || (user.points || 0) >= 100;
    if (!canHost) {
      const msg = 'تحتاج 100 نقطة أو صلاحية إشراف لإطلاق مسابقة بالغرفة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const preferredType = category && ['trivia', 'scramble', 'math', 'poetry'].includes(category) ? category : undefined;
    const round = startLiveRoomQuiz(user.room, preferredType);
    scheduleQuizRoundAutoExpiry(user.room, round.id, round.endsAt, false, user.displayName || user.username, round.displayAnswer, round.verbalOnly);
    const safeRound = sanitizeQuizForClient(round);
    io.to(user.room).emit('roomQuizStateUpdated', safeRound);
    const typeLabel =
      round.type === 'poetry' ? 'شعر وأدب' : round.type === 'math' ? 'حساب سريع' : round.type === 'scramble' ? 'ترتيب حروف' : 'ثقافة عامة';
    const qMsg: GamesWatchStoredMessage = {
      id: `quizstart-${Date.now()}`,
      room: user.room,
      username: 'مذيع المسابقات الذكي 🧠',
      badge: typeLabel,
      badgeColor: 'text-indigo-500',
      text: `🎯 سؤال سرعة (${round.rewardPoints} نقطة) أطلقه ${user.displayName || user.username}:\n${round.question}\nاكتب الإجابة مباشرة في الدردشة!`,
      time: deps.getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(qMsg);
    deps.pruneRoomChatHistory(user.room);
    deps.saveHistory();
    io.to(user.room).emit('message', qMsg);
    ack?.({ ok: true, round: safeRound });
  });

  socket.on('submitQuizAnswer', ({ answer }: { answer: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || !answer) {
      ack?.({ ok: false, error: 'بيانات الإجابة غير مكتملة.' });
      return;
    }
    const res = submitLiveQuizAnswer(user.room, user.username, user.displayName || user.username, answer);
    if (res.matched && res.round) {
      deps.clearRoomQuizExpiryTimer(user.room);
      const rewardPts = res.round.rewardPoints || 20;
      const reactionMs = Math.max(500, Date.now() - res.round.startedAt);
      user.points = (user.points || 0) + rewardPts;
      const reg = deps.getRegisteredMember(user.username)?.member;
      if (reg) {
        reg.points = user.points;
        deps.saveMembers();
      }
      if (user.sessionToken && activeSessions.has(user.sessionToken)) {
        activeSessions.get(user.sessionToken)!.user.points = user.points;
        deps.persistActiveSessions();
      }
      recordPointsLedger(user.username, rewardPts, 'game_win', 'فوز في مسابقة الغرفة المباشرة');
      socket.emit('userPointsUpdated', { points: user.points, reason: 'فوز مسابقة الغرفة 🧠', added: rewardPts });
      io.to(user.room).emit('roomQuizStateUpdated', sanitizeQuizForClient(res.round));
      const qWinMsg: GamesWatchStoredMessage = {
        id: `quizwin-${Date.now()}`,
        room: user.room,
        username: 'مذيع المسابقات الذكي 🧠',
        badge: 'إجابة صحيحة',
        badgeColor: 'text-amber-500',
        text: `🏆 أسرع إجابة! [${user.displayName || user.username}] أجاب صح في ${(reactionMs / 1000).toFixed(2)} ثانية وحصد +${rewardPts} نقطة!`,
        time: deps.getCurrentTimeString(),
        timestamp: Date.now()
      };
      chatHistory.push(qWinMsg);
      deps.pruneRoomChatHistory(user.room);
      deps.saveHistory();
      io.to(user.room).emit('message', qWinMsg);
      ack?.({ ok: true, matched: true, rewardPoints: rewardPts });
    } else if (res.tooFast) {
      const msg = 'يرجى الانتظار لحظة قبل الإجابة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
    } else {
      ack?.({ ok: true, matched: false });
    }
  });

  socket.on(
    'startHostQuiz',
    ({
      question,
      answer,
      rewardPoints,
      durationSeconds
    }: {
      question: string;
      answer?: string;
      rewardPoints?: number;
      durationSeconds?: number;
    }, ack?: GamesAck) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room || user.room === 'خارج الغرف' || user.isJailed) {
        ack?.({ ok: false, error: 'تعذر تشغيل مسابقة المذيع حالياً.' });
        return;
      }
      const canHostMode =
        deps.isStaffUser(user) ||
        deps.hasPermission(user.role, 'canPinMessage') ||
        (user.micSlot !== null && user.micSlot !== undefined);
      if (!canHostMode) {
        const msg = 'وضع مذيع المسابقات متاح للمشرفين أو المتحدث على المايك فقط.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      const cleanQuestion = deps.sanitizeText(question || '').slice(0, 220);
      if (!cleanQuestion) {
        const msg = 'يرجى كتابة سؤال المسابقة أولاً.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      const round = startHostRoomQuiz({
        roomId: user.room,
        hostUsername: user.username,
        hostDisplayName: user.displayName || user.username,
        question: cleanQuestion,
        answer: answer ? deps.sanitizeText(answer).slice(0, 120) : undefined,
        rewardPoints,
        durationSeconds
      });
      scheduleQuizRoundAutoExpiry(user.room, round.id, round.endsAt, true, user.displayName || user.username, round.displayAnswer, round.verbalOnly);
      const safeRound = sanitizeQuizForClient(round);
      io.to(user.room).emit('roomQuizStateUpdated', safeRound);
      io.to(user.room).emit('quizHostBuzzer', {
        kind: 'start',
        room: user.room,
        hostName: user.displayName || user.username
      });
      const qMsg: GamesWatchStoredMessage = {
        id: `hostquiz-msg-${Date.now()}`,
        room: user.room,
        username: 'مذيع المسابقة الصوتية 🎙️',
        badge: `${round.durationSeconds || 30}ث`,
        badgeColor: 'text-amber-500',
        text: `🎙️ جولة مباشرة بإدارة (${user.displayName || user.username}) — الجائزة: ${round.rewardPoints} نقطة!\n❓ ${round.question}\n${
          round.verbalOnly ? '🎤 الإجابة صوتياً على المايك أو باختيار المذيع!' : '✍️ اكتب إجابتك بسرعة في الدردشة أو نافذة المسابقات!'
        }`,
        time: deps.getCurrentTimeString(),
        timestamp: Date.now()
      };
      chatHistory.push(qMsg);
      deps.pruneRoomChatHistory(user.room);
      deps.saveHistory();
      io.to(user.room).emit('message', qMsg);
      ack?.({ ok: true, round: safeRound });
    }
  );

  socket.on('hostQuizBuzzer', ({ kind }: { kind?: 'start' | 'end' } = {}, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') {
      ack?.({ ok: false, error: 'يجب التواجد في غرفة.' });
      return;
    }
    const canHostMode =
      deps.isStaffUser(user) ||
      deps.hasPermission(user.role, 'canPinMessage') ||
      (user.micSlot !== null && user.micSlot !== undefined);
    if (!canHostMode) {
      ack?.({ ok: false, error: 'صلاحية المذيع غير متوفرة.' });
      return;
    }
    io.to(user.room).emit('quizHostBuzzer', {
      kind: kind === 'end' ? 'end' : 'start',
      room: user.room,
      hostName: user.displayName || user.username
    });
    ack?.({ ok: true });
  });

  socket.on('awardHostQuizWinner', ({ winnerUsername }: { winnerUsername: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') {
      ack?.({ ok: false, error: 'يجب التواجد في غرفة.' });
      return;
    }
    const canHostMode =
      deps.isStaffUser(user) ||
      deps.hasPermission(user.role, 'canPinMessage') ||
      (user.micSlot !== null && user.micSlot !== undefined);
    if (!canHostMode) {
      ack?.({ ok: false, error: 'صلاحية المذيع غير متوفرة.' });
      return;
    }
    const targetName = String(winnerUsername || '').trim();
    if (!targetName) {
      ack?.({ ok: false, error: 'يرجى تحديد الفائز.' });
      return;
    }
    const targetOnline = findUserInCluster(targetName.toLowerCase());
    const targetDisplay = targetOnline?.displayName || targetName;
    const round = awardHostQuizWinner(user.room, targetOnline?.username || targetName, targetDisplay);
    if (!round) {
      const msg = 'لا توجد جولة نشطة لتتويج فائز لها.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    deps.clearRoomQuizExpiryTimer(user.room);
    const rewardPts = round.rewardPoints || 25;
    if (targetOnline) {
      targetOnline.points = (targetOnline.points || 0) + rewardPts;
      io.to(targetOnline.id).emit('userPointsUpdated', {
        points: targetOnline.points,
        reason: 'فوز بمسابقة المذيع المباشرة 🎙️',
        added: rewardPts
      });
    }
    const reg = deps.getRegisteredMember(targetOnline?.username || targetName)?.member;
    if (reg) reg.points = (reg.points || 0) + rewardPts;
    const finalHostWinPoints = targetOnline?.points ?? reg?.points;
    if (typeof finalHostWinPoints === 'number') {
      const targetLower = (targetOnline?.username || targetName).toLowerCase();
      let hostWinSessDirty = false;
      for (const sess of activeSessions.values()) {
        if (sess.user?.username?.toLowerCase() === targetLower) {
          sess.user.points = finalHostWinPoints;
          hostWinSessDirty = true;
        }
      }
      if (hostWinSessDirty) deps.persistActiveSessions();
    }
    deps.saveMembers();
    recordPointsLedger(targetOnline?.username || targetName, rewardPts, 'game_win', 'فوز بمسابقة المذيع الصوتية');
    io.to(user.room).emit('roomQuizStateUpdated', sanitizeQuizForClient(round));
    io.to(user.room).emit('quizHostBuzzer', {
      kind: 'winner',
      room: user.room,
      hostName: user.displayName || user.username,
      winnerName: targetDisplay
    });
    const winMsg: GamesWatchStoredMessage = {
      id: `hostquiz-win-${Date.now()}`,
      room: user.room,
      username: 'مذيع المسابقة الصوتية 🎙️',
      badge: '🏆 فائز',
      badgeColor: 'text-emerald-500',
      text: `🏆 أعلن المذيع (${user.displayName || user.username}) فوز ${targetDisplay} بجائزة +${rewardPts} نقطة!`,
      time: deps.getCurrentTimeString(),
      timestamp: Date.now()
    };
    chatHistory.push(winMsg);
    deps.pruneRoomChatHistory(user.room);
    deps.saveHistory();
    io.to(user.room).emit('message', winMsg);
    ack?.({ ok: true });
  });

  socket.on('endHostQuiz', (ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !user.room || user.room === 'خارج الغرف') {
      ack?.({ ok: false, error: 'يجب التواجد في غرفة.' });
      return;
    }
    const canHostMode =
      deps.isStaffUser(user) ||
      deps.hasPermission(user.role, 'canPinMessage') ||
      (user.micSlot !== null && user.micSlot !== undefined);
    if (!canHostMode) {
      ack?.({ ok: false, error: 'صلاحية المذيع غير متوفرة.' });
      return;
    }
    deps.clearRoomQuizExpiryTimer(user.room);
    const ended = endHostRoomQuiz(user.room);
    io.to(user.room).emit('roomQuizStateUpdated', null);
    if (ended) {
      io.to(user.room).emit('quizHostBuzzer', {
        kind: 'end',
        room: user.room,
        hostName: user.displayName || user.username
      });
    }
    ack?.({ ok: true });
  });

  socket.on('spinServerWheel', (ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest' || user.isJailed) {
      const msg = 'عجلة الحظ اليومية متاحة للأعضاء المسجلين فقط.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const res = spinAuthoritativeWheel(user.username);
    if (!res.ok) {
      socket.emit('wheelSpinResult', res);
      ack?.({ ok: false, error: (res as { message?: string }).message || 'تعذر تدوير العجلة حالياً.' });
      return;
    }
    if (res.rewardPoints > 0) {
      user.points = (user.points || 0) + res.rewardPoints;
      const reg = deps.getRegisteredMember(user.username)?.member;
      if (reg) reg.points = user.points;
      if (user.sessionToken && activeSessions.has(user.sessionToken)) {
        activeSessions.get(user.sessionToken)!.user.points = user.points;
        deps.persistActiveSessions();
      }
      deps.saveMembers();
      recordPointsLedger(user.username, res.rewardPoints, 'earn', `عجلة الحظ: ${res.label}`);
      socket.emit('userPointsUpdated', { points: user.points, reason: res.label, added: res.rewardPoints });
    }
    socket.emit('wheelSpinResult', { ...res, totalPoints: user.points });
    ack?.({ ok: true, rewardPoints: res.rewardPoints, totalPoints: user.points });
  });

  socket.on('claimDailyQuest', ({ questId }: { questId: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest') {
      ack?.({ ok: false, error: 'المهام اليومية متاحة للأعضاء المسجلين فقط.' });
      return;
    }
    const res = claimUserDailyQuest(user.username, questId);
    if (!res.ok) {
      const msg = res.message || 'تعذر استلام المهمة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    user.points = (user.points || 0) + res.reward;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (reg) reg.points = user.points;
    if (user.sessionToken && activeSessions.has(user.sessionToken)) {
      activeSessions.get(user.sessionToken)!.user.points = user.points;
      deps.persistActiveSessions();
    }
    deps.saveMembers();
    recordPointsLedger(user.username, res.reward, 'quest', 'إنجاز مهمة يومية');
    socket.emit('userPointsUpdated', { points: user.points, reason: 'مكافأة مهمة يومية ✨', added: res.reward });
    socket.emit('dailyQuestClaimed', { questId, rewardPoints: res.reward, quests: res.quests, message: res.message });
    ack?.({ ok: true, rewardPoints: res.reward });
  });

  socket.on('buyStoreItem', ({ itemId }: { itemId: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || user.role === 'guest' || user.isJailed) {
      const msg = 'متجر النقاط متاح للأعضاء المسجلين فقط.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const item = POINTS_STORE_CATALOG.find((i) => i.id === itemId);
    if (!item) {
      ack?.({ ok: false, error: 'العنصر غير موجود في المتجر.' });
      return;
    }
    const currentPoints = user.points || 0;
    if (currentPoints < item.cost) {
      const msg = `رصيدك (${currentPoints}) غير كافٍ، السعر ${item.cost} نقطة.`;
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    user.points = currentPoints - item.cost;
    const reg = deps.getRegisteredMember(user.username)?.member;
    if (reg) {
      reg.points = user.points;
      if (item.category === 'vip_perk') {
        const perkType = item.id.includes('frame') ? 'frame' : 'color';
        if (typeof item.durationHours === 'number' && item.durationHours > 0) {
          if (!Array.isArray(reg.tempPerks)) reg.tempPerks = [];
          const now = Date.now();
          reg.tempPerks = reg.tempPerks.filter((p) => p && p.expiresAt > now && p.type !== perkType);
          reg.tempPerks.push({
            id: item.id,
            type: perkType,
            value: item.value || item.id,
            expiresAt: now + item.durationHours * 60 * 60 * 1000
          });
        }
        if (item.id === 'store-vip-gold-name' || item.id === 'store-vip-royal-emerald') {
          user.nameGradient = item.value || 'linear-gradient(90deg, #f59e0b, #fde047, #d97706)';
          reg.nameGradient = user.nameGradient;
        } else if (item.id === 'store-vip-frame-aura') {
          user.avatarFrame = item.value || 'gold-aura';
          reg.avatarFrame = user.avatarFrame;
        }
      } else if (item.id === 'store-extra-spin') {
        grantExtraSpin(user.username);
      } else if (item.id === 'store-wall-pin-boost') {
        const myPostIdx = wallPosts.findIndex((p) => p.username.toLowerCase() === user.username.toLowerCase());
        if (myPostIdx >= 0) {
          const [boosted] = wallPosts.splice(myPostIdx, 1);
          boosted.timestamp = Date.now();
          boosted.updatedAt = Date.now();
          wallPosts.unshift(boosted);
          deps.saveWallPosts();
          io.emit('wallPostAdded', deps.serializeWallPostForClient(boosted));
        }
      }
      deps.saveMembers();
    }
    if (user.sessionToken && activeSessions.has(user.sessionToken)) {
      const sess = activeSessions.get(user.sessionToken)!;
      sess.user.points = user.points;
      sess.user.nameGradient = user.nameGradient;
      sess.user.avatarFrame = user.avatarFrame;
      deps.persistActiveSessions();
    }
    recordPointsLedger(user.username, -item.cost, 'spend', `شراء من المتجر: ${item.title}`);
    socket.emit('userPointsUpdated', { points: user.points, reason: item.title, added: -item.cost });
    socket.emit('storePurchaseResult', { ok: true, item, points: user.points });
    if (item.category === 'vip_perk') {
      io.emit('userStyleUpdated', {
        username: user.username,
        avatarFrame: user.avatarFrame,
        nameGradient: user.nameGradient
      });
    }
    deps.emitRoomPresenceDelta(user.room, 'update', user);
    deps.emitPresenceDelta('update', user);
    deps.emitRegisteredMemberDelta('upsert', user.username);
    ack?.({ ok: true, points: user.points });
  });

  socket.on(
    'createChallenge1v1',
    ({ gameType, opponentUsername, wagerPoints }: { gameType: 'xo' | 'rps'; opponentUsername: string; wagerPoints?: number }, ack?: GamesAck) => {
      const user = users.find((u) => u.id === socket.id);
      if (!user || !user.room || user.role === 'guest') {
        ack?.({ ok: false, error: 'التحديات متاحة للأعضاء داخل الغرف فقط.' });
        return;
      }
      const opp = findUserInCluster(String(opponentUsername || '').toLowerCase());
      if (!opp || opp.id === user.id || opp.role === 'guest') {
        const msg = 'الخصم غير متصل أو غير مسجل.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      const wager = Math.min(200, Math.max(0, Math.floor(Number(wagerPoints) || 0)));
      if (wager > 0 && ((user.points || 0) < wager || (opp.points || 0) < wager)) {
        const msg = 'رصيد أحد اللاعبين لا يكفي لهذا الرهان.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      const ch = create1v1Challenge({
        gameType: gameType === 'rps' ? 'rps' : 'xo',
        room: user.room,
        challenger: user.username,
        opponent: opp.username,
        wagerPoints: wager
      });
      if (wager === 0 && ch.status !== 'active') activate1v1Challenge(ch.id);
      socket.emit('challenge1v1Updated', getSafeChallengeView(ch, user.username));
      io.to(opp.id).emit('challenge1v1Updated', getSafeChallengeView(ch, opp.username));
      ack?.({ ok: true, challengeId: ch.id });
    }
  );

  socket.on('acceptChallenge1v1', ({ challengeId }: { challengeId: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      ack?.({ ok: false, error: 'الجلسة غير صالحة.' });
      return;
    }
    const ch = get1v1Challenge(challengeId);
    if (!ch || ch.status !== 'pending' || ch.opponent.toLowerCase() !== user.username.toLowerCase()) {
      ack?.({ ok: false, error: 'التحدي غير متاح للقبول.' });
      return;
    }
    const p1 = findUserInCluster(ch.challenger.toLowerCase());
    const p2 = findUserInCluster(ch.opponent.toLowerCase());
    if (ch.wagerPoints > 0) {
      const p1Pts = p1?.points ?? deps.getRegisteredMember(ch.challenger)?.member?.points ?? 0;
      const p2Pts = p2?.points ?? deps.getRegisteredMember(ch.opponent)?.member?.points ?? 0;
      if (p1Pts < ch.wagerPoints || p2Pts < ch.wagerPoints) {
        const res = decline1v1Challenge(challengeId, user.username);
        if (res.challenge) {
          if (p1) io.to(p1.id).emit('challenge1v1Updated', getSafeChallengeView(res.challenge, p1.username));
          if (p2) io.to(p2.id).emit('challenge1v1Updated', getSafeChallengeView(res.challenge, p2.username));
        }
        const msg = 'تعذر قبول التحدي لأن رصيد أحد اللاعبين لم يعد يكفي لقيمة الرهان.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
    }
    activate1v1Challenge(ch.id);
    if (p1) io.to(p1.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p1.username));
    if (p2) io.to(p2.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p2.username));
    ack?.({ ok: true });
  });

  socket.on('declineChallenge1v1', ({ challengeId }: { challengeId: string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user || !challengeId) {
      ack?.({ ok: false, error: 'معرف التحدي غير صالح.' });
      return;
    }
    const res = decline1v1Challenge(challengeId, user.username);
    if (!res.ok || !res.challenge) {
      if (res.error) socket.emit('systemAlert', res.error);
      ack?.({ ok: false, error: res.error || 'تعذر إلغاء التحدي.' });
      return;
    }
    const ch = res.challenge;
    const p1 = findUserInCluster(ch.challenger.toLowerCase());
    const p2 = findUserInCluster(ch.opponent.toLowerCase());
    if (p1) io.to(p1.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p1.username));
    if (p2) io.to(p2.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p2.username));
    ack?.({ ok: true });
  });

  socket.on('playChallenge1v1', ({ challengeId, move }: { challengeId: string; move: number | string }, ack?: GamesAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      ack?.({ ok: false, error: 'الجلسة غير صالحة.' });
      return;
    }
    const payloadMove = typeof move === 'number' ? { cellIndex: move } : { rpsChoice: move as 'rock' | 'paper' | 'scissors' };
    const res = play1v1Move(challengeId, user.username, payloadMove);
    if (!res.ok || !res.challenge) {
      if (res.error) socket.emit('systemAlert', res.error);
      ack?.({ ok: false, error: res.error || 'تعذر تنفيذ الحركة.' });
      return;
    }
    const ch = res.challenge;
    if (ch.status === 'finished') {
      const p1 = findUserInCluster(ch.challenger.toLowerCase());
      const p2 = findUserInCluster(ch.opponent.toLowerCase());
      if (ch.winnerUsername && ch.winnerUsername !== 'draw') {
        const winName = ch.winnerUsername;
        const loseName = winName.toLowerCase() === ch.challenger.toLowerCase() ? ch.opponent : ch.challenger;
        const winUser = findUserInCluster(winName.toLowerCase());
        const loseUser = findUserInCluster(loseName.toLowerCase());
        const loseReg = deps.getRegisteredMember(loseName)?.member;
        const winReg = deps.getRegisteredMember(winName)?.member;
        let actualWagerTransfer = 15;
        if (ch.wagerPoints > 0) {
          const loserBal = loseUser ? loseUser.points || 0 : loseReg?.points || 0;
          actualWagerTransfer = Math.min(ch.wagerPoints, Math.max(0, loserBal));
          if (actualWagerTransfer > 0) {
            const nextLoserPts = Math.max(0, loserBal - actualWagerTransfer);
            if (loseUser) {
              loseUser.points = nextLoserPts;
              io.to(loseUser.id).emit('userPointsUpdated', { points: nextLoserPts, reason: 'نتيجة تحدي 1v1', added: -actualWagerTransfer });
            }
            if (loseReg) loseReg.points = nextLoserPts;
            recordPointsLedger(loseName, -actualWagerTransfer, 'spend', 'خسارة رهان 1v1');
          }
        }
        const winGain = ch.wagerPoints > 0 ? actualWagerTransfer : 15;
        if (winGain > 0) {
          const curWinBal = winUser ? winUser.points || 0 : winReg?.points || 0;
          const nextWinPts = curWinBal + winGain;
          if (winUser) {
            winUser.points = nextWinPts;
            io.to(winUser.id).emit('userPointsUpdated', { points: nextWinPts, reason: 'فوز تحدي 1v1 🎮', added: winGain });
          }
          if (winReg) winReg.points = nextWinPts;
          recordPointsLedger(winName, winGain, 'game_win', `فوز تحدي 1v1 (${ch.gameType.toUpperCase()})`);
        }
        let challengeSessDirty = false;
        const p1Lower = ch.challenger.toLowerCase();
        const p2Lower = ch.opponent.toLowerCase();
        for (const sess of activeSessions.values()) {
          const sLower = sess.user?.username?.toLowerCase();
          if (sLower === p1Lower) {
            const nextPts = deps.getRegisteredMember(ch.challenger)?.member?.points;
            if (typeof nextPts === 'number') {
              sess.user.points = nextPts;
              challengeSessDirty = true;
            }
          } else if (sLower === p2Lower) {
            const nextPts = deps.getRegisteredMember(ch.opponent)?.member?.points;
            if (typeof nextPts === 'number') {
              sess.user.points = nextPts;
              challengeSessDirty = true;
            }
          }
        }
        if (challengeSessDirty) deps.persistActiveSessions();
        deps.saveMembers();
      }
      if (p1) io.to(p1.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p1.username));
      if (p2) io.to(p2.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p2.username));
      ack?.({ ok: true });
      return;
    }
    const p1 = findUserInCluster(ch.challenger.toLowerCase());
    const p2 = findUserInCluster(ch.opponent.toLowerCase());
    if (p1) io.to(p1.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p1.username));
    if (p2) io.to(p2.id).emit('challenge1v1Updated', getSafeChallengeView(ch, p2.username));
    ack?.({ ok: true });
  });
}
