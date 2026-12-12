import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  Trophy,
  Sparkles,
  ShoppingBag,
  Target,
  Swords,
  Brain,
  Disc,
  History,
  Award,
  CheckCircle2,
  Coins,
  Mic,
  Bell,
  Gift,
  Star,
  Type,
  Copy,
  Check,
  Trash2,
  Download,
  Wrench,
  Send
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type {
  DailyQuestItem,
  LiveRoomQuizRound,
  PointsLedgerEntry,
  RoomChallenge1v1,
  User
} from '../types/chat';
import { useEscapeKey } from '../utils/useEscapeKey';

interface StoreCatalogItem {
  id: string;
  title: string;
  desc: string;
  cost: number;
  category: 'vip_perk' | 'gift_boost' | 'wall_boost';
}

interface HallOfFameSnapshot {
  topPoints: Array<{ username: string; displayName?: string; avatarUrl?: string; points: number; likes: number }>;
  topLikes: Array<{ username: string; displayName?: string; avatarUrl?: string; points: number; likes: number }>;
}

const LUXURY_GIFTS = [
  { id: 'crown', name: 'تاج الملك الذهبي', icon: '👑', cost: 100, desc: 'وسام التاج الفاخر' },
  { id: 'falcon', name: 'الصقر الحر الذهبي', icon: '🦅', cost: 250, desc: 'أرقى هدية في الشات' },
  { id: 'rose', name: 'باقة ورد ملكية', icon: '🌹', cost: 30, desc: 'تحية راقية وتقدير' },
  { id: 'coffee', name: 'دلة القهوة العربية', icon: '☕', cost: 20, desc: 'أصالة الكرم والضيافة' },
  { id: 'car', name: 'سيارة ليموزين فاخرة', icon: '🏎️', cost: 500, desc: 'حضور ملوكي مدهش' },
  { id: 'gem', name: 'ألماسة التميز النادرة', icon: '💎', cost: 150, desc: 'تألق وبريق دائم' }
];

const QUICK_PHRASES = [
  'السلام عليكم ورحمة الله وبركاته 🌹',
  'يسعد مساكم جميعاً يا طيبين ☕',
  'منورين الشات يا هلا والله 🦅',
  'طابت أوقاتكم بكل خير وسرور ✨',
  'في أمان الله وحفظه ورعايته 🌙',
  'ما شاء الله تبارك الرحمن 👑'
];

const DAILY_WISDOM_LIST = [
  'المواقف هي خريف العلاقات، يتساقط منها المزيفون كأوراق الشجر.',
  'من يزرع الطيب في قلوب الناس، يحصد محبة لا تذبل أبداً.',
  'الكلمة الطيبة جواز سفر إلى كل القلوب الصادقة.',
  'الرفيق قبل الطريق، والجار قبل الدار، والاحترام أساس كل مجلس.'
];

function decorateArabicText(input: string, style: number): string {
  const clean = input.trim();
  if (!clean) return '';
  switch (style) {
    case 1: return `꧁༺ ${clean} ༻꧂`;
    case 2: return `★彡 ${clean} 彡★`;
    case 3: return `♛ 『 ${clean} 』 ♛`;
    case 4: return `❖ـ ${clean.split('').join('ـ')} ـ❖`;
    case 5: return `✦【 ${clean} 】✦`;
    default: return `⚡ ${clean} ⚡`;
  }
}

export type GamesHubTab = 'quiz' | 'challenges' | 'wheel' | 'quests' | 'store' | 'hall' | 'tools';

export const GamesAndEconomyHub: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  socket: Socket | null;
  currentUser: User;
  roomUsers: User[];
  initialTab?: GamesHubTab;
  starredMessages?: Array<{ id: string; username: string; displayName?: string; text: string; time: string }>;
  onToggleStarMessage?: (msg: { id: string; username: string; displayName?: string; text: string; time: string }) => void;
  onSendChatMessage?: (text: string) => void;
  onClearLocalChat?: () => void;
  onExportChat?: () => void;
  onShowToast?: (msg: string, type?: 'info' | 'success' | 'error') => void;
}> = ({
  isOpen,
  onClose,
  socket,
  currentUser,
  roomUsers,
  initialTab,
  starredMessages = [],
  onToggleStarMessage,
  onSendChatMessage,
  onClearLocalChat,
  onExportChat,
  onShowToast
}) => {
  const [storeCatalog, setStoreCatalog] = useState<StoreCatalogItem[]>([]);
  const [quests, setQuests] = useState<DailyQuestItem[]>([]);
  const [ledger, setLedger] = useState<PointsLedgerEntry[]>([]);
  const [achievements, setAchievements] = useState<string[]>([]);
  const [hallOfFame, setHallOfFame] = useState<HallOfFameSnapshot>({ topPoints: [], topLikes: [] });
  const [activeQuiz, setActiveQuiz] = useState<LiveRoomQuizRound | null>(null);
  const [quizAnswer, setQuizAnswer] = useState('');
  const [quizCategory, setQuizCategory] = useState<'trivia' | 'scramble' | 'math' | 'poetry'>('trivia');
  const [wheelSpinning, setWheelSpinning] = useState(false);
  const [wheelMessage, setWheelMessage] = useState('');
  const [challenges, setChallenges] = useState<RoomChallenge1v1[]>([]);
  const [opponentUsername, setOpponentUsername] = useState('');
  const [challengeType, setChallengeType] = useState<'xo' | 'rps'>('xo');
  const [wagerPoints, setWagerPoints] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [quizNowMs, setQuizNowMs] = useState(() => Date.now());
  const [hostQuestion, setHostQuestion] = useState('');
  const [hostAnswer, setHostAnswer] = useState('');
  const [hostDuration, setHostDuration] = useState(30);
  const [hostReward, setHostReward] = useState(25);
  const [hostWinnerPick, setHostWinnerPick] = useState('');
  const [selectedGiftId, setSelectedGiftId] = useState<string>('falcon');
  const [giftRecipient, setGiftRecipient] = useState<string>('');
  const [calligraphyInput, setCalligraphyInput] = useState<string>('');
  const [copiedStyleId, setCopiedStyleId] = useState<number | null>(null);

  const tabSyncKey = `${isOpen}:${initialTab || ''}`;
  const [tabState, setTabState] = useState<{ syncKey: string; value: GamesHubTab }>(() => ({
    syncKey: tabSyncKey,
    value: initialTab || 'quiz'
  }));
  const tab: GamesHubTab =
    tabState.syncKey === tabSyncKey
      ? tabState.value
      : isOpen && initialTab
      ? initialTab
      : tabState.value;
  const setTab = (next: GamesHubTab) => setTabState({ syncKey: tabSyncKey, value: next });

  const [pointsOverride, setPointsOverride] = useState<{ propPoints?: number; value: number } | null>(null);
  const points =
    pointsOverride && pointsOverride.propPoints === currentUser.points
      ? pointsOverride.value
      : currentUser.points || 0;
  const setPoints = useCallback(
    (nextPoints: number) =>
      setPointsOverride({ propPoints: currentUser.points, value: nextPoints }),
    [currentUser.points]
  );

  useEffect(() => {
    if (!isOpen || !activeQuiz || activeQuiz.winnerUsername) return;
    const init = window.setTimeout(() => setQuizNowMs(Date.now()), 0);
    const t = window.setInterval(() => setQuizNowMs(Date.now()), 500);
    return () => {
      window.clearTimeout(init);
      window.clearInterval(t);
    };
  }, [isOpen, activeQuiz]);

  useEffect(() => {
    if (!socket) return;

    const onState = (data: {
      points?: number;
      storeCatalog?: StoreCatalogItem[];
      quests?: DailyQuestItem[];
      ledger?: PointsLedgerEntry[];
      achievements?: string[];
      hallOfFame?: HallOfFameSnapshot;
      challenges?: RoomChallenge1v1[];
      activeQuiz?: LiveRoomQuizRound | null;
    }) => {
      if (typeof data?.points === 'number') setPoints(data.points);
      if (Array.isArray(data?.storeCatalog)) setStoreCatalog(data.storeCatalog);
      if (Array.isArray(data?.quests)) setQuests(data.quests);
      if (Array.isArray(data?.ledger)) setLedger(data.ledger);
      if (Array.isArray(data?.achievements)) setAchievements(data.achievements);
      if (data?.hallOfFame) setHallOfFame(data.hallOfFame);
      if (Array.isArray(data?.challenges)) setChallenges(data.challenges);
      setActiveQuiz(data?.activeQuiz || null);
    };

    const onQuiz = (round: LiveRoomQuizRound | null) => {
      setActiveQuiz(round);
    };

    const onWheel = (res: { message?: string; totalPoints?: number }) => {
      setWheelSpinning(false);
      setWheelMessage(res?.message || '');
      if (typeof res?.totalPoints === 'number') setPoints(res.totalPoints);
      socket.emit('getGamesAndEconomyState');
    };

    const onQuestClaimed = (res: { quests?: DailyQuestItem[]; message?: string }) => {
      if (Array.isArray(res?.quests)) setQuests(res.quests);
      if (res?.message) setFeedback(res.message);
      socket.emit('getGamesAndEconomyState');
    };

    const onStoreResult = (res: { points?: number; ok?: boolean; item?: { title?: string } }) => {
      if (typeof res?.points === 'number') setPoints(res.points);
      if (res?.ok && res?.item?.title) {
        setFeedback(`تم شراء: ${res.item.title} ✅`);
        socket.emit('getGamesAndEconomyState');
      }
    };

    const onChallenge = (ch: RoomChallenge1v1) => {
      if (!ch?.id) return;
      if (ch.status === 'declined') {
        setChallenges((prev) => prev.filter((item) => item.id !== ch.id));
        setFeedback('تم إلغاء أو رفض التحدي.');
        return;
      }
      setChallenges((prev) => {
        const filtered = prev.filter((item) => item.id !== ch.id);
        return [ch, ...filtered].slice(0, 8);
      });
    };

    const onWheelFallbackReset = () => {
      setWheelSpinning(false);
    };

    socket.on('gamesAndEconomyState', onState);
    socket.on('roomQuizStateUpdated', onQuiz);
    socket.on('wheelSpinResult', onWheel);
    socket.on('dailyQuestClaimed', onQuestClaimed);
    socket.on('storePurchaseResult', onStoreResult);
    socket.on('challenge1v1Updated', onChallenge);
    socket.on('disconnect', onWheelFallbackReset);
    socket.on('connect_error', onWheelFallbackReset);

    if (isOpen) {
      socket.emit('getGamesAndEconomyState');
    }

    return () => {
      socket.off('gamesAndEconomyState', onState);
      socket.off('roomQuizStateUpdated', onQuiz);
      socket.off('wheelSpinResult', onWheel);
      socket.off('dailyQuestClaimed', onQuestClaimed);
      socket.off('storePurchaseResult', onStoreResult);
      socket.off('challenge1v1Updated', onChallenge);
      socket.off('disconnect', onWheelFallbackReset);
      socket.off('connect_error', onWheelFallbackReset);
    };
  }, [socket, isOpen, setPoints]);

  useEffect(() => {
    if (!wheelSpinning) return;
    const t = window.setTimeout(() => {
      setWheelSpinning(false);
    }, 10000);
    return () => window.clearTimeout(t);
  }, [wheelSpinning]);

  const eligibleOpponents = useMemo(
    () =>
      roomUsers.filter(
        (u) =>
          u.role !== 'guest' &&
          !u.isBot &&
          u.username.toLowerCase() !== currentUser.username.toLowerCase()
      ),
    [roomUsers, currentUser.username]
  );

  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  const isGuest = currentUser.role === 'guest';
  const isHostEligible = Boolean(
    currentUser.role === 'hassan' ||
      currentUser.role === 'admin' ||
      currentUser.role === 'super' ||
      currentUser.role === 'moderator' ||
      (currentUser.micSlot !== null && currentUser.micSlot !== undefined)
  );
  const activeQuizSecondsLeft =
    activeQuiz && !activeQuiz.winnerUsername
      ? Math.max(0, Math.ceil((activeQuiz.endsAt - quizNowMs) / 1000))
      : 0;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9985] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
      dir="rtl"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-l from-indigo-600/15 via-amber-500/10 to-transparent border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-500">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">مركز المسابقات والنقاط والرهانات</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                رصيدك الحالي: <strong className="text-amber-500 tabular-nums">{points}</strong> نقطة
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 touch-target-44">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1.5 px-3 py-2 overflow-x-auto bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-xs">
          {[
            { id: 'quiz', label: 'مسابقة الغرفة', icon: Brain },
            { id: 'challenges', label: 'تحدي 1v1', icon: Swords },
            { id: 'wheel', label: 'عجلة الحظ', icon: Disc },
            { id: 'quests', label: 'المهام اليومية', icon: Target },
            { id: 'store', label: 'المتجر والهدايا', icon: ShoppingBag },
            { id: 'hall', label: 'لوحة الشرف', icon: Award },
            { id: 'tools', label: 'الأدوات والمفضلة', icon: Wrench }
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id as GamesHubTab);
                  setFeedback('');
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold shrink-0 transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {feedback && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
            {feedback}
          </div>
        )}

        {/* Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
          {/* TAB 1: LIVE ROOM QUIZ + QUIZ HOST MODE */}
          {tab === 'quiz' && (
            <div className="space-y-4">
              {activeQuiz && !activeQuiz.winnerUsername ? (
                <div className="p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2.5 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-bold">
                        جائزة: +{activeQuiz.rewardPoints} نقطة
                      </span>
                      {activeQuiz.isHostMode && (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 text-[10px] font-black">
                          🎙️ المذيع: {activeQuiz.hostDisplayName || activeQuiz.hostUsername}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-lg font-mono text-[10px] font-black tabular-nums ${
                          activeQuizSecondsLeft <= 5
                            ? 'bg-rose-600 text-white animate-pulse'
                            : 'bg-slate-800 text-amber-300'
                        }`}
                      >
                        ⏱️ {activeQuizSecondsLeft}ث
                      </span>
                      <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">
                        مباشر الآن في {currentUser.room}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white leading-relaxed">{activeQuiz.question}</p>

                  {activeQuiz.verbalOnly && (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 shrink-0" />
                      <span>هذه الجولة صوتية عبر المايك! يعلن المذيع الفائز فور سماعه الإجابة الصحيحة.</span>
                    </div>
                  )}

                  {activeQuiz.options && activeQuiz.options.length > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {activeQuiz.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => socket?.emit('submitQuizAnswer', { answer: opt })}
                          className="py-2 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-indigo-600 hover:text-white border border-slate-200 dark:border-slate-700 font-bold transition"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}

                  {!activeQuiz.verbalOnly && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!quizAnswer.trim()) return;
                        socket?.emit('submitQuizAnswer', { answer: quizAnswer.trim() });
                        setQuizAnswer('');
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={quizAnswer}
                        autoComplete="off"
                        onPaste={(e) => {
                          e.preventDefault();
                          setFeedback('تم منع اللصق الآلي لضمان عدالة مسابقة السرعة! ✍️');
                        }}
                        onChange={(e) => setQuizAnswer(e.target.value)}
                        placeholder="اكتب إجابتك يدوياً هنا (اللصق ممنوع)..."
                        className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                      />
                      <button type="submit" className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold">
                        إرسال
                      </button>
                    </form>
                  )}

                  {isHostEligible && (
                    <div className="pt-2 border-t border-indigo-500/20 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => socket?.emit('hostQuizBuzzer', { kind: 'start' })}
                          className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Bell className="w-3.5 h-3.5" />
                          <span>دقّ الجرس / الصافرة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => socket?.emit('endHostQuiz')}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                        >
                          ⏹️ إنهاء الجولة
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={hostWinnerPick}
                          onChange={(e) => setHostWinnerPick(e.target.value)}
                          className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
                        >
                          <option value="">اختر فائزاً صوتياً / يدوياً...</option>
                          {roomUsers
                            .filter((u) => !u.isBot && u.username.toLowerCase() !== currentUser.username.toLowerCase())
                            .map((u) => (
                              <option key={u.username} value={u.username}>
                                {u.displayName || u.username} {u.micSlot ? `(مايك ${u.micSlot})` : ''}
                              </option>
                            ))}
                        </select>
                        <button
                          type="button"
                          disabled={!hostWinnerPick}
                          onClick={() => {
                            if (!hostWinnerPick) return;
                            socket?.emit('awardHostQuizWinner', { winnerUsername: hostWinnerPick });
                            setHostWinnerPick('');
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold cursor-pointer"
                        >
                          🏆 تتويج الفائز
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                  <p className="font-bold text-slate-800 dark:text-slate-100">
                    لا توجد مسابقة نشطة في الغرفة حالياً. أطلق سؤال سرعة يتنافس عليه الجميع!
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={quizCategory}
                      onChange={(e) => setQuizCategory(e.target.value as 'trivia' | 'scramble' | 'math' | 'poetry')}
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
                    >
                      <option value="trivia">ثقافة عامة</option>
                      <option value="poetry">شعر وأدب</option>
                      <option value="math">حساب سريع</option>
                      <option value="scramble">ترتيب حروف</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => socket?.emit('startRoomQuiz', { category: quizCategory })}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
                    >
                      إطلاق سؤال بالغرفة 🎯
                    </button>
                  </div>
                </div>
              )}

              {isHostEligible && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <Mic className="w-4 h-4" />
                      <span>استوديو مذيع المسابقة الصوتية (للمشرف والمايك)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => socket?.emit('hostQuizBuzzer', { kind: 'start' })}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-black cursor-pointer"
                    >
                      🔔 صافرة تنبيه للغرفة
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={hostQuestion}
                      onChange={(e) => setHostQuestion(e.target.value)}
                      placeholder="اكتب سؤال المذيع (مباشر أو صوتي)..."
                      className="sm:col-span-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    />
                    <input
                      type="text"
                      value={hostAnswer}
                      onChange={(e) => setHostAnswer(e.target.value)}
                      placeholder="الإجابة النصية (اتركها فارغة للمسابقة الصوتية بالمايك)"
                      className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={hostDuration}
                        onChange={(e) => setHostDuration(Number(e.target.value))}
                        className="flex-1 px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        <option value={15}>15 ثانية</option>
                        <option value={30}>30 ثانية</option>
                        <option value={45}>45 ثانية</option>
                        <option value={60}>60 ثانية</option>
                      </select>
                      <select
                        value={hostReward}
                        onChange={(e) => setHostReward(Number(e.target.value))}
                        className="flex-1 px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
                      >
                        <option value={15}>15 نقطة</option>
                        <option value={25}>25 نقطة</option>
                        <option value={50}>50 نقطة</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!hostQuestion.trim()}
                    onClick={() => {
                      if (!hostQuestion.trim()) return;
                      socket?.emit('startHostQuiz', {
                        question: hostQuestion.trim(),
                        answer: hostAnswer.trim() || undefined,
                        rewardPoints: hostReward,
                        durationSeconds: hostDuration
                      });
                      setHostQuestion('');
                      setHostAnswer('');
                    }}
                    className="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black cursor-pointer"
                  >
                    🎙️ إطلاق جولة المذيع الآن مع العداد والصفارة
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: 1V1 CHALLENGES */}
          {tab === 'challenges' && (
            <div className="space-y-4">
              {isGuest ? (
                <p className="text-center py-8 text-slate-500">التحديات الثنائية متاحة للأعضاء المسجلين فقط.</p>
              ) : (
                <>
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                    <p className="font-bold text-slate-800 dark:text-slate-100">إنشاء تحدي جديد 1 ضد 1</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={opponentUsername}
                        onChange={(e) => setOpponentUsername(e.target.value)}
                        className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      >
                        <option value="">اختر الخصم بالغرفة...</option>
                        {eligibleOpponents.map((u) => (
                          <option key={u.username} value={u.username}>
                            {u.displayName || u.username}
                          </option>
                        ))}
                      </select>
                      <select
                        value={challengeType}
                        onChange={(e) => setChallengeType(e.target.value as 'xo' | 'rps')}
                        className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      >
                        <option value="xo">لعبة XO (إكس أو)</option>
                        <option value="rps">حجر ورقة مقص</option>
                      </select>
                      <select
                        value={wagerPoints}
                        onChange={(e) => setWagerPoints(Number(e.target.value))}
                        className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      >
                        <option value={0}>بدون رهان (+15 نقطة للفائز)</option>
                        <option value={25}>رهان 25 نقطة</option>
                        <option value={50}>رهان 50 نقطة</option>
                        <option value={100}>رهان 100 نقطة</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={!opponentUsername}
                      onClick={() => {
                        socket?.emit('createChallenge1v1', {
                          gameType: challengeType,
                          opponentUsername,
                          wagerPoints
                        });
                      }}
                      className="px-4 py-2 rounded-xl bg-indigo-600 disabled:opacity-50 hover:bg-indigo-500 text-white font-bold"
                    >
                      إرسال التحدي ⚔️
                    </button>
                  </div>

                  {challenges.map((ch) => {
                    const amOpponent = ch.opponent.toLowerCase() === currentUser.username.toLowerCase();
                    return (
                      <div key={ch.id} className="p-3 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold">
                            {ch.challenger} 🆚 {ch.opponent} ({ch.gameType === 'xo' ? 'XO' : 'حجر ورقة مقص'})
                          </span>
                          <span className="text-[11px] font-bold text-amber-500">
                            {ch.status === 'finished'
                              ? ch.winnerUsername === 'draw'
                                ? 'تعادل 🤝'
                                : `الفائز: ${ch.winnerUsername} 🏆`
                              : ch.status === 'pending'
                                ? 'بانتظار القبول'
                                : ch.gameType === 'xo'
                                  ? `الدور: ${ch.turnUsername}`
                                  : 'اختر حركتك'}
                          </span>
                        </div>

                        {ch.status === 'pending' && amOpponent && (
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => socket?.emit('acceptChallenge1v1', { challengeId: ch.id })}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
                            >
                              قبول وبدء التحدي ✅
                            </button>
                            <button
                              type="button"
                              onClick={() => socket?.emit('declineChallenge1v1', { challengeId: ch.id })}
                              className="px-3 py-1.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-rose-500 font-bold"
                            >
                              رفض
                            </button>
                          </div>
                        )}

                        {ch.status === 'pending' && !amOpponent && (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-500">
                              بانتظار رد {ch.opponent}{ch.wagerPoints > 0 ? ` (رهان ${ch.wagerPoints} نقطة)` : ''}...
                            </span>
                            <button
                              type="button"
                              onClick={() => socket?.emit('declineChallenge1v1', { challengeId: ch.id })}
                              className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-rose-500/20 text-rose-500 font-bold text-[11px]"
                            >
                              إلغاء الدعوة
                            </button>
                          </div>
                        )}

                        {ch.status === 'active' && ch.gameType === 'xo' && ch.board && (
                          <div className="grid grid-cols-3 gap-1.5 max-w-[180px] mx-auto">
                            {ch.board.map((cell, i) => (
                              <button
                                key={i}
                                type="button"
                                disabled={Boolean(cell) || ch.turnUsername?.toLowerCase() !== currentUser.username.toLowerCase()}
                                onClick={() => socket?.emit('playChallenge1v1', { challengeId: ch.id, move: i })}
                                className="h-12 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-lg font-extrabold flex items-center justify-center hover:bg-indigo-500/10"
                              >
                                {cell || ''}
                              </button>
                            ))}
                          </div>
                        )}

                        {ch.status === 'active' && ch.gameType === 'rps' && (
                          <div className="flex items-center justify-center gap-2">
                            {[
                              { id: 'rock', label: '🪨 حجر' },
                              { id: 'paper', label: '📄 ورقة' },
                              { id: 'scissors', label: '✂️ مقص' }
                            ].map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => socket?.emit('playChallenge1v1', { challengeId: ch.id, move: opt.id })}
                                className="px-3 py-2 rounded-xl bg-indigo-600/15 hover:bg-indigo-600 hover:text-white font-bold transition"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}

          {/* TAB 3: WHEEL */}
          {tab === 'wheel' && (
            <div className="py-4 text-center space-y-4">
              <div
                className={`w-36 h-36 mx-auto rounded-full border-8 border-amber-400 bg-gradient-to-tr from-indigo-600 via-purple-600 to-amber-500 flex items-center justify-center shadow-xl transition-transform duration-1000 ${
                  wheelSpinning ? 'rotate-[720deg] scale-105' : ''
                }`}
              >
                <Sparkles className="w-12 h-12 text-white" />
              </div>
              <p className="text-slate-600 dark:text-slate-300 max-w-sm mx-auto">
                لك تدويرة مجانية يومية محمية من الخادم، ويمكنك الحصول على لفات إضافية من متجر النقاط!
              </p>
              {wheelMessage && (
                <p className="text-sm font-bold text-emerald-600 dark:text-emerald-400">{wheelMessage}</p>
              )}
              <button
                type="button"
                disabled={isGuest || wheelSpinning}
                onClick={() => {
                  if (!socket?.connected) {
                    setWheelMessage('لا يوجد اتصال حالياً بالخادم.');
                    return;
                  }
                  setWheelSpinning(true);
                  setWheelMessage('');
                  socket.emit('spinServerWheel');
                }}
                className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold shadow-md"
              >
                {wheelSpinning ? 'جاري التدوير...' : 'أدِر عجلة الحظ 🎡'}
              </button>
            </div>
          )}

          {/* TAB 4: DAILY QUESTS */}
          {tab === 'quests' && (
            <div className="space-y-3">
              {isGuest ? (
                <p className="text-center py-8 text-slate-500">المهام اليومية متاحة للأعضاء المسجلين فقط.</p>
              ) : (
                quests.map((q) => {
                  const pct = Math.min(100, Math.round((q.progress / Math.max(1, q.target)) * 100));
                  const ready = q.progress >= q.target && !q.claimed;
                  return (
                    <div key={q.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900 dark:text-white">{q.title}</span>
                        <span className="text-amber-500 font-extrabold">+{q.reward} نقطة</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div className="h-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="tabular-nums">
                          {q.progress} / {q.target}
                        </span>
                        {q.claimed ? (
                          <span className="flex items-center gap-1 text-emerald-500 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> تم الاستلام
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!ready}
                            onClick={() => socket?.emit('claimDailyQuest', { questId: q.id })}
                            className="px-3 py-1 rounded-lg bg-emerald-600 disabled:opacity-40 text-white font-bold"
                          >
                            استلام المكافأة
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 5: STORE & LUXURY GIFTS */}
          {tab === 'store' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {storeCatalog.map((item) => (
                  <div key={item.id} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <h4 className="font-bold text-slate-900 dark:text-white">{item.title}</h4>
                        <span className="flex items-center gap-1 text-amber-600 dark:text-amber-300 font-bold tabular-nums shrink-0">
                          <Coins className="w-3.5 h-3.5" /> {item.cost}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                    </div>
                    <button
                      type="button"
                      disabled={isGuest || points < item.cost}
                      onClick={() => socket?.emit('buyStoreItem', { itemId: item.id })}
                      className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white font-bold cursor-pointer"
                    >
                      شراء وتفعيل فوري
                    </button>
                  </div>
                ))}
              </div>

              {/* Luxury Member Gifts Sender */}
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-200">
                    <Gift className="w-4 h-4 text-amber-500" />
                    <span>إهداء عضو داخل الغرفة</span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">رصيدك: {points}</span>
                </div>
                <select
                  value={giftRecipient}
                  onChange={(e) => setGiftRecipient(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  <option value="">اختر العضو المستلم للهدية...</option>
                  {roomUsers
                    .filter((u) => !u.isBot && u.username.toLowerCase() !== currentUser.username.toLowerCase())
                    .map((u) => (
                      <option key={u.username} value={u.username}>
                        {u.displayName || u.username}
                      </option>
                    ))}
                </select>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {LUXURY_GIFTS.map((g) => {
                    const selected = selectedGiftId === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setSelectedGiftId(g.id)}
                        className={`p-2 rounded-xl border text-right flex items-center gap-2 transition cursor-pointer ${
                          selected
                            ? 'bg-amber-500/20 border-amber-500 text-slate-900 dark:text-white'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="text-xl shrink-0">{g.icon}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-bold truncate text-[11px]">{g.name}</span>
                          <span className="block text-[10px] text-amber-600 dark:text-amber-400 tabular-nums">{g.cost} نقطة</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={isGuest || !giftRecipient}
                  onClick={() => {
                    const gift = LUXURY_GIFTS.find((g) => g.id === selectedGiftId);
                    if (!gift || !giftRecipient) return;
                    if (!socket?.connected) {
                      setFeedback('لا يوجد اتصال حالياً بالخادم.');
                      return;
                    }
                    if (points < gift.cost) {
                      setFeedback(`تحتاج ${gift.cost} نقطة لإرسال ${gift.name}.`);
                      return;
                    }
                    socket.emit('sendMemberGift', {
                      targetUsername: giftRecipient,
                      giftTitle: gift.name,
                      giftIcon: gift.icon,
                      giftCost: gift.cost
                    });
                    setFeedback(`تم إرسال طلب ${gift.icon} ${gift.name} إلى ${giftRecipient}...`);
                  }}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-black cursor-pointer"
                >
                  إرسال الهدية للغرفة 🎁
                </button>
              </div>
            </div>
          )}

          {/* TAB 6: HALL OF FAME + ACHIEVEMENTS + LEDGER */}
          {tab === 'hall' && (
            <div className="space-y-4">
              {achievements.length > 0 && (
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                  <p className="font-bold text-amber-700 dark:text-amber-300 mb-2">أوسمتك وإنجازاتك التلقائية 🎖️</p>
                  <div className="flex flex-wrap gap-1.5">
                    {achievements.map((a) => (
                      <span key={a} className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-[11px] font-bold border border-amber-400/30">
                        {a}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <h4 className="font-bold mb-2 text-amber-500">🏆 متصدرو النقاط</h4>
                  <div className="space-y-1.5">
                    {hallOfFame.topPoints.slice(0, 6).map((m, idx) => (
                      <div key={m.username} className="flex items-center justify-between text-[11px]">
                        <span className="truncate font-semibold">
                          #{idx + 1} {m.displayName || m.username}
                        </span>
                        <span className="font-bold tabular-nums text-amber-500">{m.points}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <h4 className="font-bold mb-2 text-rose-500">❤️ الأكثر إعجاباً</h4>
                  <div className="space-y-1.5">
                    {hallOfFame.topLikes.slice(0, 6).map((m, idx) => (
                      <div key={m.username} className="flex items-center justify-between text-[11px]">
                        <span className="truncate font-semibold">
                          #{idx + 1} {m.displayName || m.username}
                        </span>
                        <span className="font-bold tabular-nums text-rose-500">{m.likes}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {ledger.length > 0 && (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center gap-1.5 font-bold mb-2">
                    <History className="w-4 h-4 text-indigo-500" />
                    <span>سجل عمليات نقاطك</span>
                  </div>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {ledger.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/50 text-[11px]">
                        <span className="truncate">{entry.reason}</span>
                        <span className={`font-bold tabular-nums ${entry.amount >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {entry.amount >= 0 ? `+${entry.amount}` : entry.amount}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 7: UNIFIED TOOLS, CALLIGRAPHY & STARRED MESSAGES */}
          {tab === 'tools' && (
            <div className="space-y-4">
              {/* Starred Messages */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
                    <span>الرسائل المفضلة</span>
                    <span className="text-[11px] text-slate-500 tabular-nums">· {starredMessages.length}</span>
                  </span>
                </div>
                {starredMessages.length === 0 ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 py-3 text-center">
                    لا توجد رسائل محفوظة في المفضلة بعد. اضغط على نجمة أي رسالة لحفظها هنا.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {starredMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[10px] text-slate-500 mb-0.5">
                            <span className="font-bold text-slate-800 dark:text-slate-200">{msg.displayName || msg.username}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{msg.time}</span>
                          </div>
                          <p className="text-[11px] text-slate-800 dark:text-slate-200 leading-relaxed break-words">{msg.text}</p>
                        </div>
                        {onToggleStarMessage && (
                          <button
                            type="button"
                            onClick={() => onToggleStarMessage(msg)}
                            className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                            title="إزالة من المفضلة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Text Calligraphy Decorator */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                  <Type className="w-4 h-4 text-indigo-500" />
                  <span>مزخرف النصوص والأسماء الفوري</span>
                </div>
                <input
                  type="text"
                  value={calligraphyInput}
                  onChange={(e) => setCalligraphyInput(e.target.value)}
                  placeholder="اكتب اسمك أو عبارتك للزخرفة..."
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                />
                <div className="space-y-1.5">
                  {[1, 2, 3, 4, 5, 6].map((styleId) => {
                    const decorated = decorateArabicText(calligraphyInput || currentUser.displayName || currentUser.username || 'حسان برو', styleId);
                    return (
                      <div key={styleId} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                        <span className="font-bold text-slate-800 dark:text-slate-200 truncate">{decorated}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(decorated).then(() => {
                                setCopiedStyleId(styleId);
                                setTimeout(() => setCopiedStyleId(null), 1500);
                                onShowToast?.('تم نسخ النص المزخرف ✔️', 'info');
                              }).catch(() => {});
                            }}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            title="نسخ"
                          >
                            {copiedStyleId === styleId ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          {onSendChatMessage && (
                            <button
                              type="button"
                              onClick={() => {
                                onSendChatMessage(decorated);
                                onShowToast?.('تم إرسال النص المزخرف للغرفة 🚀', 'success');
                              }}
                              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] cursor-pointer inline-flex items-center gap-1"
                            >
                              <Send className="w-3 h-3" />
                              <span>إرسال</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Quick Phrases & Daily Wisdom */}
              {onSendChatMessage && (
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white">العبارات السريعة وحكمة اليوم</span>
                    <button
                      type="button"
                      onClick={() => {
                        const w = DAILY_WISDOM_LIST[new Date().getDate() % DAILY_WISDOM_LIST.length];
                        onSendChatMessage(`📜 حكمة اليوم: « ${w} »`);
                        onShowToast?.('تمت مشاركة حكمة اليوم في الغرفة!', 'info');
                      }}
                      className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      مشاركة حكمة اليوم
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {QUICK_PHRASES.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        onClick={() => {
                          onSendChatMessage(phrase);
                          onShowToast?.('تم إرسال العبارة للغرفة ⚡', 'info');
                        }}
                        className="p-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-indigo-500/10 border border-slate-200 dark:border-slate-700 text-right font-semibold truncate cursor-pointer"
                      >
                        {phrase}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Chat Actions: Export & Clear */}
              {(onClearLocalChat || onExportChat) && (
                <div className="grid grid-cols-2 gap-2">
                  {onClearLocalChat && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearLocalChat();
                        onClose();
                      }}
                      className="py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>مسح الشاشة محلياً</span>
                    </button>
                  )}
                  {onExportChat && (
                    <button
                      type="button"
                      onClick={onExportChat}
                      className="py-2.5 px-3 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>تصدير سجل الشات</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
