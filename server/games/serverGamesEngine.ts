import crypto from 'crypto';
import { dataManager } from '../data/dataAdapter.ts';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';
import { RETENTION_HARD_CAPS } from '../utils/retentionAndMediaPolicy.ts';

export interface PointsLedgerEntry {
  id: string;
  amount: number;
  type: 'earn' | 'spend' | 'gift_in' | 'gift_out' | 'transfer_in' | 'transfer_out' | 'game_win' | 'quest';
  reason: string;
  timestamp: number;
}

export interface DailyQuestItem {
  id: string;
  title: string;
  progress: number;
  target: number;
  reward: number;
  claimed: boolean;
}

export interface LiveRoomQuizRound {
  id: string;
  room: string;
  type: 'trivia' | 'scramble' | 'math' | 'poetry';
  question: string;
  answerNormalized: string;
  displayAnswer: string;
  options?: string[];
  rewardPoints: number;
  startedAt: number;
  endsAt: number;
  winnerUsername?: string;
  winnerDisplayName?: string;
  answeredBy: string[];
  isHostMode?: boolean;
  hostUsername?: string;
  hostDisplayName?: string;
  durationSeconds?: number;
  verbalOnly?: boolean;
}

export interface RoomChallenge1v1 {
  id: string;
  room: string;
  gameType: 'xo' | 'rps';
  challenger: string;
  opponent: string;
  wagerPoints: number;
  status: 'pending' | 'active' | 'finished' | 'declined';
  board?: Array<string | null>;
  turnUsername?: string;
  choices?: Record<string, 'rock' | 'paper' | 'scissors' | 'hidden'>;
  winnerUsername?: string | 'draw';
  createdAt: number;
}

export interface StoreItemDef {
  id: string;
  title: string;
  desc: string;
  cost: number;
  category: 'vip_perk' | 'gift_boost' | 'wall_boost';
  durationHours?: number;
  value?: string;
}

export const POINTS_STORE_CATALOG: StoreItemDef[] = [
  {
    id: 'store-vip-gold-name',
    title: 'تاج اللون الذهبي للاسم (48 ساعة)',
    desc: 'تفعيل تدرج لوني ذهبي فاخر لاسمك في جميع الغرف والحائط لمدة 48 ساعة.',
    cost: 120,
    category: 'vip_perk',
    durationHours: 48,
    value: 'linear-gradient(90deg, #f59e0b, #fde047, #d97706)'
  },
  {
    id: 'store-vip-royal-emerald',
    title: 'توهج الزمرد الملكي للاسم (48 ساعة)',
    desc: 'لون زمردي متدرج مميز لاسمك في قائمة الأعضاء والغرف.',
    cost: 120,
    category: 'vip_perk',
    durationHours: 48,
    value: 'linear-gradient(90deg, #10b981, #34d399, #059669)'
  },
  {
    id: 'store-vip-frame-aura',
    title: 'إطار الهالة النجمية الحصري',
    desc: 'فتح وتثبيت إطار ذهبي متوهج على صورتك الشخصية.',
    cost: 220,
    category: 'vip_perk',
    value: 'gold-aura'
  },
  {
    id: 'store-wall-pin-boost',
    title: 'تثبيت وتمييز آخر منشور بالحائط',
    desc: 'يرفع آخر منشور لك لأعلى الحائط مع شارة مميزة.',
    cost: 90,
    category: 'wall_boost'
  },
  {
    id: 'store-extra-spin',
    title: 'تدويرة إضافية لعجلة الحظ',
    desc: 'احصل على لفة فورية إضافية في عجلة الحظ الآن.',
    cost: 60,
    category: 'gift_boost'
  }
];

const SERVER_QUIZ_BANK: Array<{
  type: LiveRoomQuizRound['type'];
  question: string;
  answer: string;
  options?: string[];
  reward: number;
}> = [
  { type: 'trivia', question: 'ما هي أكبر قارة في العالم من حيث المساحة؟', answer: 'اسيا', options: ['آسيا', 'أفريقيا', 'أوروبا', 'أمريكا الشمالية'], reward: 25 },
  { type: 'trivia', question: 'كم عدد أركان الإسلام؟', answer: '5', options: ['4', '5', '6', '7'], reward: 20 },
  { type: 'trivia', question: 'من هو الشاعر الملقب بأمير الشعراء؟', answer: 'احمد شوقي', options: ['أحمد شوقي', 'المتنبي', 'نزار قباني', 'حافظ إبراهيم'], reward: 25 },
  { type: 'trivia', question: 'ما هو الكوكب الملقب بالكوكب الأحمر؟', answer: 'المريخ', options: ['الزهرة', 'المريخ', 'المشتري', 'زحل'], reward: 20 },
  { type: 'trivia', question: 'ما هي عاصمة سلطنة عمان؟', answer: 'مسقط', options: ['صلالة', 'مسقط', 'نزوى', 'صحار'], reward: 20 },
  { type: 'trivia', question: 'ما اسم أطول نهر في قارة أفريقيا؟', answer: 'النيل', options: ['النيل', 'الكونغو', 'دجلة', 'النيجر'], reward: 20 },
  { type: 'poetry', question: 'أكمل البيت: إذا الشعب يوماً أراد الحياة...', answer: 'فلا بد ان يستجيب القدر', options: ['فلا بد أن يستجيب القدر', 'فلا تبتئس بما قد مضى', 'تسامى إلى المجد فوق الذرى'], reward: 30 },
  { type: 'poetry', question: 'أكمل البيت: الخيل والليل والبيداء تعرفني...', answer: 'والسيف والرمح والقرطاس والقلم', options: ['والسيف والرمح والقرطاس والقلم', 'والطير في عالي الغصون ترنم', 'والبدر في جنح الدجى يلثم'], reward: 30 },
  { type: 'scramble', question: 'رتب الحروف لتكوين كلمة عربية: ( ر - ص - ق )', answer: 'صقر', reward: 25 },
  { type: 'scramble', question: 'رتب الحروف لتكوين كلمة عربية: ( م - س - ا - د - ق ) — عاصمة عربية', answer: 'دمشق', reward: 25 },
  { type: 'scramble', question: 'رتب الحروف لتكوين كلمة: ( ب - ح - م - ه )', answer: 'محبه', reward: 25 },
  { type: 'math', question: 'احسب بسرعة: (14 × 3) + 18 = ؟', answer: '60', reward: 20 },
  { type: 'math', question: 'احسب بسرعة: (120 ÷ 4) + 25 = ؟', answer: '55', reward: 20 },
  { type: 'math', question: 'احسب بسرعة: (9 × 9) - 11 = ؟', answer: '70', reward: 20 }
];

export function normalizeQuizAnswer(text: unknown): string {
  return String(text || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ة]/g, 'ه')
    .replace(/[ى]/g, 'ي')
    .replace(/[.,!؟?'"()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const LEDGER_COLLECTION = 'points_ledger';
const DAILY_QUESTS_COLLECTION = 'daily_quests_state';
const SPIN_STATE_COLLECTION = 'spin_state';
const ACTIVE_QUIZZES_COLLECTION = 'active_room_quizzes';
const ACTIVE_CHALLENGES_COLLECTION = 'active_1v1_challenges';
const HALL_OF_FAME_COLLECTION = 'hall_of_fame';

let ledgerMap: Record<string, PointsLedgerEntry[]> = {};
let questsMap: Record<string, { date: string; stats: { msgs: number; wall: number; likes: number }; claimed: string[] }> = {};
let spinStateMap: Record<string, { lastDate: string; extraSpins: number }> = {};
let hallOfFameList: Array<{ period: string; username: string; displayName?: string; points: number; badge: string }> = [];

const activeRoomQuizzes = new Map<string, LiveRoomQuizRound>();
const activeChallenges = new Map<string, RoomChallenge1v1>();

let initialized = false;

function saveSpinState(): void {
  dataManager.save(SPIN_STATE_COLLECTION, spinStateMap).catch(() => {});
}

function saveActiveQuizzes(): void {
  const now = Date.now();
  const obj: Record<string, LiveRoomQuizRound> = {};
  for (const [roomId, q] of activeRoomQuizzes.entries()) {
    if (q && now <= (q.endsAt || 0) + 10_000) {
      obj[roomId] = q;
    } else {
      activeRoomQuizzes.delete(roomId);
    }
  }
  dataManager.save(ACTIVE_QUIZZES_COLLECTION, obj).catch(() => {});
}

function saveActiveChallenges(): void {
  pruneStale1v1Challenges();
  const obj: Record<string, RoomChallenge1v1> = {};
  for (const [id, ch] of activeChallenges.entries()) {
    if (ch && ch.status !== 'declined') {
      obj[id] = ch;
    }
  }
  dataManager.save(ACTIVE_CHALLENGES_COLLECTION, obj).catch(() => {});
}

function pruneStaleDailyQuests(): boolean {
  const today = getTodayKey();
  let removed = false;
  for (const [uname, entry] of Object.entries(questsMap)) {
    if (!entry || entry.date !== today) {
      delete questsMap[uname];
      removed = true;
    }
  }
  return removed;
}

function pruneStaleSpinState(): boolean {
  const today = getTodayKey();
  let changed = false;
  for (const [uname, entry] of Object.entries(spinStateMap)) {
    const extra = Math.max(0, Math.floor(Number(entry?.extraSpins) || 0));
    if (!entry || (entry.lastDate !== today && extra <= 0)) {
      delete spinStateMap[uname];
      changed = true;
    } else if (entry.extraSpins !== extra) {
      entry.extraSpins = extra;
      changed = true;
    }
  }
  return changed;
}

function loadPersistedSpinQuizzesChallenges(): void {
  const savedSpin = dataManager.loadSync<typeof spinStateMap>(SPIN_STATE_COLLECTION, {});
  if (savedSpin && typeof savedSpin === 'object') {
    spinStateMap = savedSpin;
    if (pruneStaleSpinState()) {
      saveSpinState();
    }
  }
  const savedQuizzes = dataManager.loadSync<Record<string, LiveRoomQuizRound>>(ACTIVE_QUIZZES_COLLECTION, {});
  activeRoomQuizzes.clear();
  if (savedQuizzes && typeof savedQuizzes === 'object') {
    const now = Date.now();
    for (const [roomId, q] of Object.entries(savedQuizzes)) {
      if (q && now <= (q.endsAt || 0) + 10_000 && !q.winnerUsername) {
        activeRoomQuizzes.set(roomId, q);
      }
    }
  }
  const savedChallenges = dataManager.loadSync<Record<string, RoomChallenge1v1>>(ACTIVE_CHALLENGES_COLLECTION, {});
  activeChallenges.clear();
  if (savedChallenges && typeof savedChallenges === 'object') {
    for (const [id, ch] of Object.entries(savedChallenges)) {
      if (ch && ch.id && ch.challenger && ch.opponent && ch.status !== 'declined') {
        activeChallenges.set(id, ch);
      }
    }
    pruneStale1v1Challenges();
  }
}

function pruneLedgerCap(): boolean {
  const keys = Object.keys(ledgerMap);
  const cap = RETENTION_HARD_CAPS.POINTS_LEDGER_USERS_CAP;
  if (keys.length <= cap) return false;
  keys.sort((a, b) => {
    const aLatest = ledgerMap[a]?.[0]?.timestamp || 0;
    const bLatest = ledgerMap[b]?.[0]?.timestamp || 0;
    return bLatest - aLatest;
  });
  for (const dropKey of keys.slice(cap)) {
    delete ledgerMap[dropKey];
  }
  return true;
}

export function initServerGamesEngine(): void {
  if (initialized) return;
  initialized = true;
  const savedLedger = dataManager.loadSync<Record<string, PointsLedgerEntry[]>>(LEDGER_COLLECTION, {});
  if (savedLedger && typeof savedLedger === 'object') {
    ledgerMap = savedLedger;
    if (pruneLedgerCap()) {
      dataManager.save(LEDGER_COLLECTION, ledgerMap).catch(() => {});
    }
  }
  const savedQuests = dataManager.loadSync<typeof questsMap>(DAILY_QUESTS_COLLECTION, {});
  if (savedQuests && typeof savedQuests === 'object') {
    questsMap = savedQuests;
    if (pruneStaleDailyQuests()) {
      dataManager.save(DAILY_QUESTS_COLLECTION, questsMap).catch(() => {});
    }
  }
  const savedHof = dataManager.loadSync<typeof hallOfFameList>(HALL_OF_FAME_COLLECTION, []);
  if (Array.isArray(savedHof)) hallOfFameList = savedHof;
  loadPersistedSpinQuizzesChallenges();
}

export function reloadServerGamesFromStorage(): void {
  const savedLedger = dataManager.loadSync<Record<string, PointsLedgerEntry[]>>(LEDGER_COLLECTION, {});
  if (savedLedger && typeof savedLedger === 'object') {
    ledgerMap = savedLedger;
    pruneLedgerCap();
  }
  const savedQuests = dataManager.loadSync<typeof questsMap>(DAILY_QUESTS_COLLECTION, {});
  if (savedQuests && typeof savedQuests === 'object') {
    questsMap = savedQuests;
    pruneStaleDailyQuests();
  }
  const savedHof = dataManager.loadSync<typeof hallOfFameList>(HALL_OF_FAME_COLLECTION, []);
  if (Array.isArray(savedHof)) hallOfFameList = savedHof;
  loadPersistedSpinQuizzesChallenges();
}

export function recordPointsLedger(
  username: string,
  amount: number,
  type: PointsLedgerEntry['type'],
  reason: string
): PointsLedgerEntry[] {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return [];
  const list = ledgerMap[key] || [];
  list.unshift({
    id: `led-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    amount,
    type,
    reason: String(reason || '').slice(0, 100),
    timestamp: Date.now()
  });
  ledgerMap[key] = list.slice(0, 40);
  pruneLedgerCap();
  dataManager.save(LEDGER_COLLECTION, ledgerMap).catch(() => {});
  return ledgerMap[key];
}

export function getUserPointsLedger(username: string): PointsLedgerEntry[] {
  initServerGamesEngine();
  return ledgerMap[String(username || '').trim().toLowerCase()] || [];
}

function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function incrementUserQuestProgress(username: string, kind: 'msgs' | 'wall' | 'likes', delta = 1): void {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return;
  const today = getTodayKey();
  const curr = questsMap[key];
  if (!curr || curr.date !== today) {
    questsMap[key] = { date: today, stats: { msgs: 0, wall: 0, likes: 0 }, claimed: [] };
  }
  questsMap[key].stats[kind] = Math.min(500, (questsMap[key].stats[kind] || 0) + delta);
  dataManager.save(DAILY_QUESTS_COLLECTION, questsMap).catch(() => {});
}

export function getUserDailyQuests(username: string): DailyQuestItem[] {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  const today = getTodayKey();
  const curr = questsMap[key];
  const stats = curr && curr.date === today ? curr.stats : { msgs: 0, wall: 0, likes: 0 };
  const claimed = new Set(curr && curr.date === today ? curr.claimed : []);

  return [
    { id: 'q-msgs-10', title: 'أرسل 10 رسائل في الغرف اليوم', progress: Math.min(10, stats.msgs), target: 10, reward: 30, claimed: claimed.has('q-msgs-10') },
    { id: 'q-wall-1', title: 'انشر مشاركة في الحائط اليوم', progress: Math.min(1, stats.wall), target: 1, reward: 35, claimed: claimed.has('q-wall-1') },
    { id: 'q-likes-3', title: 'امنح 3 لايكات لأعضاء آخرين اليوم', progress: Math.min(3, stats.likes), target: 3, reward: 25, claimed: claimed.has('q-likes-3') }
  ];
}

export function claimUserDailyQuest(username: string, questId: string): { ok: boolean; reward: number; message: string; quests: DailyQuestItem[] } {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  const today = getTodayKey();
  if (!questsMap[key] || questsMap[key].date !== today) {
    questsMap[key] = { date: today, stats: { msgs: 0, wall: 0, likes: 0 }, claimed: [] };
  }
  const quests = getUserDailyQuests(username);
  const q = quests.find((item) => item.id === questId);
  if (!q) return { ok: false, reward: 0, message: 'المهمة غير موجودة.', quests };
  if (q.claimed) return { ok: false, reward: 0, message: 'تم استلام مكافأة هذه المهمة اليوم بالفعل.', quests };
  if (q.progress < q.target) return { ok: false, reward: 0, message: 'لم تكمل متطلبات المهمة بعد.', quests };

  questsMap[key].claimed.push(questId);
  dataManager.save(DAILY_QUESTS_COLLECTION, questsMap).catch(() => {});
  return { ok: true, reward: q.reward, message: `تم استلام +${q.reward} نقطة لإنجاز: ${q.title} 🎯`, quests: getUserDailyQuests(username) };
}

export function grantExtraSpin(username: string): void {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return;
  const today = getTodayKey();
  const cur = spinStateMap[key] || { lastDate: '', extraSpins: 0 };
  if (cur.lastDate !== today) {
    spinStateMap[key] = { lastDate: '', extraSpins: cur.extraSpins + 1 };
  } else {
    cur.extraSpins += 1;
    spinStateMap[key] = cur;
  }
  saveSpinState();
}

export function spinAuthoritativeWheel(username: string): { ok: boolean; rewardPoints: number; label: string; remainingExtra: number; message: string } {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  const today = getTodayKey();
  const cur = spinStateMap[key] || { lastDate: '', extraSpins: 0 };
  const hasFree = cur.lastDate !== today;
  if (!hasFree && cur.extraSpins <= 0) {
    return { ok: false, rewardPoints: 0, label: '', remainingExtra: 0, message: 'استخدمت دورتك اليومية المجانية! يمكنك شراء لفة إضافية من متجر النقاط.' };
  }
  if (hasFree) {
    cur.lastDate = today;
  } else {
    cur.extraSpins = Math.max(0, cur.extraSpins - 1);
  }
  spinStateMap[key] = cur;
  saveSpinState();

  const prizes = [
    { pts: 15, label: '15 نقطة 🌟' },
    { pts: 25, label: '25 نقطة ✨' },
    { pts: 40, label: '40 نقطة 💎' },
    { pts: 60, label: '60 نقطة 🔥' },
    { pts: 100, label: '100 نقطة الجائزة الذهبية 👑' },
    { pts: 10, label: '10 نقاط 🍀' }
  ];
  const picked = prizes[crypto.randomInt(0, prizes.length)];
  return {
    ok: true,
    rewardPoints: picked.pts,
    label: picked.label,
    remainingExtra: cur.extraSpins,
    message: `🎉 فزت بـ ${picked.label} من عجلة الحظ!`
  };
}

export function computeMemberAchievements(member: {
  likes?: number;
  points?: number;
  dailyStreak?: number;
  engagement?: { messagesSent?: number; wallPostsCount?: number; micTimeMinutes?: number };
}): string[] {
  const badges: string[] = [];
  const msgs = Number(member.engagement?.messagesSent || 0);
  const mic = Number(member.engagement?.micTimeMinutes || 0);
  const wall = Number(member.engagement?.wallPostsCount || 0);
  const likes = Number(member.likes || 0);
  const streak = Number(member.dailyStreak || 0);

  if (msgs >= 100) badges.push('نجم التفاعل (100+ رسالة)');
  if (msgs >= 1000) badges.push('أسطورة الحوار (1000+ رسالة)');
  if (mic >= 60) badges.push('صوت الغرفة (ساعة+ مايك)');
  if (wall >= 15) badges.push('صانع محتوى الحائط');
  if (likes >= 100) badges.push('محبوب الأعضاء (100+ لايك)');
  if (streak >= 7) badges.push('مواظب 7 أيام متتالية');
  return badges;
}

// Live Room Trivia / Quiz Engine
export function startLiveRoomQuiz(roomId: string, preferredType?: LiveRoomQuizRound['type']): LiveRoomQuizRound {
  initServerGamesEngine();
  const pool = preferredType ? SERVER_QUIZ_BANK.filter((q) => q.type === preferredType) : SERVER_QUIZ_BANK;
  const list = pool.length > 0 ? pool : SERVER_QUIZ_BANK;
  const item = list[crypto.randomInt(0, list.length)];
  const now = Date.now();
  const round: LiveRoomQuizRound = {
    id: `quiz-${now}-${crypto.randomBytes(2).toString('hex')}`,
    room: roomId,
    type: item.type,
    question: item.question,
    answerNormalized: normalizeQuizAnswer(item.answer),
    displayAnswer: item.answer,
    options: item.options,
    rewardPoints: item.reward,
    startedAt: now,
    endsAt: now + 35_000,
    answeredBy: []
  };
  activeRoomQuizzes.set(roomId, round);
  saveActiveQuizzes();
  void sharedClusterStore.syncClusterRoomQuiz(roomId, round as unknown as Record<string, unknown>);
  return round;
}

export function setActiveLiveRoomQuizFromCluster(roomId: string, round: LiveRoomQuizRound | null): void {
  initServerGamesEngine();
  if (!round) {
    activeRoomQuizzes.delete(roomId);
  } else {
    activeRoomQuizzes.set(roomId, round);
  }
}

export function getActiveLiveRoomQuiz(
  roomId: string,
  options?: { includeJustExpired?: boolean }
): LiveRoomQuizRound | null {
  initServerGamesEngine();
  const q = activeRoomQuizzes.get(roomId);
  if (!q) return null;
  const now = Date.now();
  if (q.winnerUsername) {
    if (now > q.endsAt + 10_000) {
      activeRoomQuizzes.delete(roomId);
      saveActiveQuizzes();
      void sharedClusterStore.syncClusterRoomQuiz(roomId, null);
    }
    return null;
  }
  if (now > q.endsAt) {
    if (options?.includeJustExpired && now <= q.endsAt + 10_000) {
      return q;
    }
    activeRoomQuizzes.delete(roomId);
    saveActiveQuizzes();
    void sharedClusterStore.syncClusterRoomQuiz(roomId, null);
    return null;
  }
  return q;
}

const quizSubmissionCooldownMap = new Map<string, number>();

export function submitLiveQuizAnswer(
  roomId: string,
  username: string,
  displayName: string,
  answerText: string
): { matched: boolean; alreadyWon?: boolean; tooFast?: boolean; round?: LiveRoomQuizRound } {
  initServerGamesEngine();
  const round = activeRoomQuizzes.get(roomId);
  if (!round || Date.now() > round.endsAt) return { matched: false };
  if (round.winnerUsername) return { matched: false, alreadyWon: true };
  if (round.verbalOnly) return { matched: false };

  const now = Date.now();
  // Anti-bot human reaction guard (>= 650ms after question emitted)
  if (now - round.startedAt < 650) {
    return { matched: false, tooFast: true };
  }

  const userLower = username.toLowerCase();
  const lastTry = quizSubmissionCooldownMap.get(userLower) || 0;
  if (now - lastTry < 800) {
    return { matched: false, tooFast: true };
  }
  quizSubmissionCooldownMap.set(userLower, now);

  if (round.answeredBy.includes(userLower)) return { matched: false };

  const normInput = normalizeQuizAnswer(answerText);
  if (!normInput) return { matched: false };

  // Direct equality or option match
  if (normInput === round.answerNormalized) {
    round.winnerUsername = username;
    round.winnerDisplayName = displayName;
    round.answeredBy.push(userLower);
    saveActiveQuizzes();
    void sharedClusterStore.syncClusterRoomQuiz(roomId, round as unknown as Record<string, unknown>);
    return { matched: true, round };
  }
  return { matched: false };
}

export function startHostRoomQuiz(params: {
  roomId: string;
  hostUsername: string;
  hostDisplayName: string;
  question: string;
  answer?: string;
  rewardPoints?: number;
  durationSeconds?: number;
}): LiveRoomQuizRound {
  initServerGamesEngine();
  const now = Date.now();
  const clampedSecs = Math.min(180, Math.max(10, Math.round(Number(params.durationSeconds) || 30)));
  const clampedReward = Math.min(100, Math.max(5, Math.round(Number(params.rewardPoints) || 25)));
  const cleanAnswer = String(params.answer || '').trim();
  const round: LiveRoomQuizRound = {
    id: `hostquiz-${now}-${crypto.randomBytes(2).toString('hex')}`,
    room: params.roomId,
    type: 'trivia',
    question: String(params.question || '').trim().slice(0, 220),
    answerNormalized: cleanAnswer ? normalizeQuizAnswer(cleanAnswer) : '',
    displayAnswer: cleanAnswer,
    rewardPoints: clampedReward,
    startedAt: now,
    endsAt: now + clampedSecs * 1000,
    answeredBy: [],
    isHostMode: true,
    hostUsername: params.hostUsername,
    hostDisplayName: params.hostDisplayName,
    durationSeconds: clampedSecs,
    verbalOnly: !cleanAnswer
  };
  activeRoomQuizzes.set(params.roomId, round);
  saveActiveQuizzes();
  void sharedClusterStore.syncClusterRoomQuiz(params.roomId, round as unknown as Record<string, unknown>);
  return round;
}

export function endHostRoomQuiz(roomId: string): LiveRoomQuizRound | null {
  initServerGamesEngine();
  const round = activeRoomQuizzes.get(roomId);
  if (!round) return null;
  round.endsAt = Date.now();
  activeRoomQuizzes.delete(roomId);
  saveActiveQuizzes();
  void sharedClusterStore.syncClusterRoomQuiz(roomId, null);
  return round;
}

export function awardHostQuizWinner(
  roomId: string,
  winnerUsername: string,
  winnerDisplayName: string
): LiveRoomQuizRound | null {
  initServerGamesEngine();
  const round = activeRoomQuizzes.get(roomId);
  if (!round || round.winnerUsername) return null;
  round.winnerUsername = winnerUsername;
  round.winnerDisplayName = winnerDisplayName;
  round.endsAt = Date.now();
  saveActiveQuizzes();
  void sharedClusterStore.syncClusterRoomQuiz(roomId, round as unknown as Record<string, unknown>);
  return round;
}

export function sanitizeQuizForClient(q: LiveRoomQuizRound | null) {
  if (!q) return null;
  return {
    id: q.id,
    room: q.room,
    type: q.type,
    question: q.question,
    options: q.options,
    rewardPoints: q.rewardPoints,
    startedAt: q.startedAt,
    endsAt: q.endsAt,
    winnerUsername: q.winnerUsername,
    winnerDisplayName: q.winnerDisplayName,
    isHostMode: Boolean(q.isHostMode),
    hostUsername: q.hostUsername,
    hostDisplayName: q.hostDisplayName,
    durationSeconds: q.durationSeconds,
    verbalOnly: Boolean(q.verbalOnly)
  };
}

export function pruneStale1v1Challenges(now = Date.now()): void {
  for (const [id, ch] of activeChallenges.entries()) {
    const age = now - (ch.createdAt || 0);
    if (
      (ch.status === 'pending' && age > 30 * 60_000) ||
      ((ch.status === 'finished' || ch.status === 'declined') && age > 15 * 60_000) ||
      (ch.status === 'active' && age > 2 * 60 * 60_000)
    ) {
      activeChallenges.delete(id);
    }
  }
}

export function create1v1Challenge(params: {
  room: string;
  gameType: 'xo' | 'rps';
  challenger: string;
  opponent: string;
  wagerPoints: number;
}): RoomChallenge1v1 {
  initServerGamesEngine();
  pruneStale1v1Challenges();
  const wager = Math.max(0, Math.min(500, Math.floor(params.wagerPoints || 0)));
  const ch: RoomChallenge1v1 = {
    id: `ch-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    room: params.room,
    gameType: params.gameType,
    challenger: params.challenger,
    opponent: params.opponent,
    wagerPoints: wager,
    status: wager === 0 ? 'active' : 'pending',
    board: params.gameType === 'xo' ? Array(9).fill(null) : undefined,
    turnUsername: params.challenger,
    choices: params.gameType === 'rps' ? {} : undefined,
    createdAt: Date.now()
  };
  activeChallenges.set(ch.id, ch);
  saveActiveChallenges();
  void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
  return ch;
}

export function setChallenge1v1FromCluster(challengeId: string, challenge: RoomChallenge1v1 | null): void {
  initServerGamesEngine();
  if (!challenge) {
    activeChallenges.delete(challengeId);
  } else {
    activeChallenges.set(challengeId, challenge);
  }
}

export function activate1v1Challenge(challengeId: string): RoomChallenge1v1 | undefined {
  initServerGamesEngine();
  const ch = activeChallenges.get(challengeId);
  if (!ch) return undefined;
  ch.status = 'active';
  saveActiveChallenges();
  void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
  return ch;
}

export function get1v1Challenge(challengeId: string): RoomChallenge1v1 | undefined {
  initServerGamesEngine();
  return activeChallenges.get(challengeId);
}

export function getUser1v1Challenges(username: string): RoomChallenge1v1[] {
  initServerGamesEngine();
  pruneStale1v1Challenges();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return [];
  const matches: RoomChallenge1v1[] = [];
  for (const ch of activeChallenges.values()) {
    if (ch.status === 'declined') continue;
    if (String(ch.challenger || '').toLowerCase() === key || String(ch.opponent || '').toLowerCase() === key) {
      matches.push(ch);
    }
  }
  return matches.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 8);
}

export function decline1v1Challenge(
  challengeId: string,
  actorUsername: string
): { ok: boolean; error?: string; challenge?: RoomChallenge1v1 } {
  initServerGamesEngine();
  const ch = activeChallenges.get(challengeId);
  if (!ch) return { ok: false, error: 'التحدي غير موجود أو انتهت صلاحيته.' };
  const actorLow = String(actorUsername || '').trim().toLowerCase();
  if (ch.challenger.toLowerCase() !== actorLow && ch.opponent.toLowerCase() !== actorLow) {
    return { ok: false, error: 'أنت لست طرفاً في هذا التحدي.' };
  }
  if (ch.status !== 'pending') {
    return { ok: false, error: 'لا يمكن إلغاء تحدٍ تم بدؤه أو إنهاؤه بالفعل.' };
  }
  ch.status = 'declined';
  activeChallenges.delete(challengeId);
  saveActiveChallenges();
  void sharedClusterStore.deleteClusterChallenge1v1(challengeId);
  return { ok: true, challenge: ch };
}

export function delete1v1Challenge(challengeId: string): void {
  initServerGamesEngine();
  activeChallenges.delete(challengeId);
  saveActiveChallenges();
  void sharedClusterStore.deleteClusterChallenge1v1(challengeId);
}

const XO_WIN_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
];

export function play1v1Move(
  challengeId: string,
  actorUsername: string,
  move: { cellIndex?: number; rpsChoice?: 'rock' | 'paper' | 'scissors' }
): { ok: boolean; error?: string; challenge?: RoomChallenge1v1 } {
  initServerGamesEngine();
  const ch = activeChallenges.get(challengeId);
  if (!ch || ch.status !== 'active') return { ok: false, error: 'التحدي غير نشط حالياً.' };

  const actorLow = actorUsername.toLowerCase();
  const isChallenger = ch.challenger.toLowerCase() === actorLow;
  const isOpponent = ch.opponent.toLowerCase() === actorLow;
  if (!isChallenger && !isOpponent) return { ok: false, error: 'أنت لست طرفاً في هذا التحدي.' };

  if (ch.gameType === 'xo') {
    if ((ch.turnUsername || '').toLowerCase() !== actorLow) {
      return { ok: false, error: 'ليس دورك الآن!' };
    }
    const idx = Number(move.cellIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx > 8 || !ch.board || ch.board[idx] !== null) {
      return { ok: false, error: 'خانة غير صالحة.' };
    }
    const mark = isChallenger ? 'X' : 'O';
    ch.board[idx] = mark;

    for (const [a, b, c] of XO_WIN_LINES) {
      if (ch.board[a] && ch.board[a] === ch.board[b] && ch.board[a] === ch.board[c]) {
        ch.status = 'finished';
        ch.winnerUsername = isChallenger ? ch.challenger : ch.opponent;
        saveActiveChallenges();
        void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
        return { ok: true, challenge: ch };
      }
    }
    if (ch.board.every((cell) => cell !== null)) {
      ch.status = 'finished';
      ch.winnerUsername = 'draw';
      saveActiveChallenges();
      void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
      return { ok: true, challenge: ch };
    }
    ch.turnUsername = isChallenger ? ch.opponent : ch.challenger;
    saveActiveChallenges();
    void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
    return { ok: true, challenge: ch };
  }

  // Rock-Paper-Scissors
  const choice = move.rpsChoice;
  if (choice !== 'rock' && choice !== 'paper' && choice !== 'scissors') {
    return { ok: false, error: 'اختر حجراً أو ورقة أو مقصاً.' };
  }
  if (!ch.choices) ch.choices = {};
  ch.choices[actorLow] = choice;

  const cChoice = ch.choices[ch.challenger.toLowerCase()];
  const oChoice = ch.choices[ch.opponent.toLowerCase()];
  if (cChoice && oChoice) {
    ch.status = 'finished';
    if (cChoice === oChoice) {
      ch.winnerUsername = 'draw';
    } else if (
      (cChoice === 'rock' && oChoice === 'scissors') ||
      (cChoice === 'paper' && oChoice === 'rock') ||
      (cChoice === 'scissors' && oChoice === 'paper')
    ) {
      ch.winnerUsername = ch.challenger;
    } else {
      ch.winnerUsername = ch.opponent;
    }
  }
  saveActiveChallenges();
  void sharedClusterStore.syncClusterChallenge1v1(ch as unknown as Record<string, unknown>);
  return { ok: true, challenge: ch };
}

export function getHallOfFame(): typeof hallOfFameList {
  initServerGamesEngine();
  return hallOfFameList;
}

export function getSafeChallengeView(ch: RoomChallenge1v1, viewerUsername?: string): RoomChallenge1v1 {
  if (ch.gameType !== 'rps' || ch.status === 'finished' || !ch.choices) return ch;
  const viewerLow = String(viewerUsername || '').trim().toLowerCase();
  const masked: Record<string, 'rock' | 'paper' | 'scissors' | 'hidden'> = {};
  for (const [k, v] of Object.entries(ch.choices)) {
    masked[k] = k === viewerLow ? v : 'hidden';
  }
  return { ...ch, choices: masked };
}

export function migrateGamesUsername(oldUsername: string, newUsername: string): void {
  initServerGamesEngine();
  const oldLow = String(oldUsername || '').trim().toLowerCase();
  const newClean = String(newUsername || '').trim();
  const newLow = newClean.toLowerCase();
  if (!oldLow || !newLow || oldLow === newLow) return;

  if (ledgerMap[oldLow]) {
    const merged = [...(ledgerMap[oldLow] || []), ...(ledgerMap[newLow] || [])].slice(0, 40);
    delete ledgerMap[oldLow];
    ledgerMap[newLow] = merged;
    dataManager.save(LEDGER_COLLECTION, ledgerMap).catch(() => {});
  }
  if (questsMap[oldLow]) {
    if (!questsMap[newLow]) {
      questsMap[newLow] = questsMap[oldLow];
    }
    delete questsMap[oldLow];
    dataManager.save(DAILY_QUESTS_COLLECTION, questsMap).catch(() => {});
  }
  if (spinStateMap[oldLow]) {
    const oldSpin = spinStateMap[oldLow];
    const existingNew = spinStateMap[newLow];
    if (existingNew) {
      spinStateMap[newLow] = {
        lastDate: existingNew.lastDate || oldSpin.lastDate || '',
        extraSpins: (existingNew.extraSpins || 0) + (oldSpin.extraSpins || 0)
      };
    } else {
      spinStateMap[newLow] = oldSpin;
    }
    delete spinStateMap[oldLow];
    saveSpinState();
  }
  let hofChanged = false;
  for (const entry of hallOfFameList) {
    if (entry && entry.username && entry.username.toLowerCase() === oldLow) {
      entry.username = newClean;
      hofChanged = true;
    }
  }
  if (hofChanged) {
    dataManager.save(HALL_OF_FAME_COLLECTION, hallOfFameList).catch(() => {});
  }
  let quizzesChanged = false;
  for (const q of activeRoomQuizzes.values()) {
    if (q.winnerUsername && q.winnerUsername.toLowerCase() === oldLow) {
      q.winnerUsername = newClean;
      quizzesChanged = true;
    }
    if (q.hostUsername && q.hostUsername.toLowerCase() === oldLow) {
      q.hostUsername = newClean;
      quizzesChanged = true;
    }
    if (Array.isArray(q.answeredBy)) {
      const idx = q.answeredBy.indexOf(oldLow);
      if (idx !== -1) {
        q.answeredBy[idx] = newLow;
        quizzesChanged = true;
      }
    }
  }
  if (quizzesChanged) saveActiveQuizzes();

  let chChanged = false;
  for (const ch of activeChallenges.values()) {
    if (String(ch.challenger || '').toLowerCase() === oldLow) {
      ch.challenger = newClean;
      chChanged = true;
    }
    if (String(ch.opponent || '').toLowerCase() === oldLow) {
      ch.opponent = newClean;
      chChanged = true;
    }
    if (ch.turnUsername && ch.turnUsername.toLowerCase() === oldLow) {
      ch.turnUsername = newClean;
      chChanged = true;
    }
    if (ch.winnerUsername && ch.winnerUsername !== 'draw' && ch.winnerUsername.toLowerCase() === oldLow) {
      ch.winnerUsername = newClean;
      chChanged = true;
    }
    if (ch.choices && ch.choices[oldLow]) {
      ch.choices[newLow] = ch.choices[oldLow];
      delete ch.choices[oldLow];
      chChanged = true;
    }
  }
  if (chChanged) saveActiveChallenges();
}

export function deleteGamesUserData(username: string): void {
  initServerGamesEngine();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return;
  if (ledgerMap[key]) {
    delete ledgerMap[key];
    dataManager.save(LEDGER_COLLECTION, ledgerMap).catch(() => {});
  }
  if (questsMap[key]) {
    delete questsMap[key];
    dataManager.save(DAILY_QUESTS_COLLECTION, questsMap).catch(() => {});
  }
  if (spinStateMap[key]) {
    delete spinStateMap[key];
    saveSpinState();
  }
  let chChanged = false;
  for (const [id, ch] of activeChallenges.entries()) {
    if (String(ch.challenger || '').toLowerCase() === key || String(ch.opponent || '').toLowerCase() === key) {
      activeChallenges.delete(id);
      chChanged = true;
    }
  }
  if (chChanged) saveActiveChallenges();
}
