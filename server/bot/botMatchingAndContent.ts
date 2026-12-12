/**
 * نظام البوتات الاحترافي — الأنواع، تطبيع النصوص العربية، قواعد الردود التلقائية، والمحتوى
 */
import type { Server } from 'socket.io';

export type BotStatus = 'online' | 'offline' | 'away' | 'hidden';
export type BotPersonality = 'ودود' | 'رسمي' | 'مرح' | 'ذكي';
export type BotHopMode = 'random' | 'selected';

export interface BotSettings {
  globalEnabled: boolean;
  autoHopEnabled: boolean;
  autoRejoinOnKick: boolean;
  kickRejoinDelaySeconds: number;
  autoRepliesEnabled: boolean;
  privateRepliesEnabled: boolean;
  smartQaEnabled: boolean;
  welcomeEnabled: boolean;
  delayedReplyEnabled: boolean;
  replyDelaySeconds: number;
  hopMode: BotHopMode;
  hopIntervalMinutes: number;
  selectedHopRooms: string[];
  autoTriviaEnabled: boolean;
  autoTriviaIntervalMinutes: number;
  servicesCommandsEnabled: boolean;
}

export interface BotReplyRule {
  id: string;
  keyword: string;
  reply: string;
}

export interface BotRecord {
  id: string;
  username: string;
  avatarUrl: string;
  status: BotStatus;
  statusQuote: string;
  defaultRoom: string;
  currentRoom: string;
  personality: BotPersonality;
  note: string;
  flag: string;
  flagNumber?: number;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  dailyReplyCap?: number;
  enabled: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface BotPublicState {
  settings: BotSettings;
  bots: BotRecord[];
  botReplies: BotReplyRule[];
}

export interface BotEngineUser {
  id: string;
  username: string;
  displayName?: string;
  room: string;
  avatarSeed?: string;
  avatarUrl?: string;
  statusQuote?: string;
  flag?: string;
  flagNumber?: number;
  role: string;
  likes?: number;
  points?: number;
  isVoice?: boolean;
  micSlot?: number | null;
  isMuted?: boolean;
  isTextMuted?: boolean;
  isSpeaking?: boolean;
  presenceState?: string;
  isGhost?: boolean;
  isBot?: boolean;
  nameBannerUrl?: string;
  joinedAt?: number;
  lastActiveTime?: number;
}

export type BotMonitorEventType =
  | 'join'
  | 'leave'
  | 'mic_take'
  | 'mic_drop'
  | 'mic_pull'
  | 'warn'
  | 'kick'
  | 'ban'
  | 'mute'
  | 'likes'
  | 'role'
  | 'word_filter'
  | 'security'
  | 'room'
  | 'siren'
  | 'jail';

export interface BotEngineRegisteredMember {
  password: string;
  originalUsername?: string;
  registeredAt?: number;
  displayName?: string;
  role: string;
  flag: string;
  flagNumber?: number;
  flagNumbersByFlag?: Record<string, number>;
  statusQuote: string;
  avatarUrl?: string;
  likes: number;
  points: number;
  isBot?: boolean;
  lastSeen?: number;
}

export interface BotEngineRoom {
  id: string;
  name?: string;
  desc?: string;
}

export interface BotEngineMessage {
  id: string;
  room: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  nameBannerUrl?: string;
  flag?: string;
  badge?: string;
  badgeColor?: string;
  text: string;
  time: string;
  timestamp: number;
  mediaUrl?: string;
  voiceNote?: {
    audioUrl: string;
    duration: number;
  };
  replyTo?: {
    id: string;
    username: string;
    displayName?: string;
    text: string;
    mediaUrl?: string;
  };
  reactions?: Record<string, number>;
  giftBadges?: string[];
  welcomeCard?: {
    memberName: string;
    roomName: string;
    rulesSummary: string;
  };
  isDeleted?: boolean;
}

export interface BotEnginePrivateMessage {
  id: string;
  fromId: string;
  fromUsername: string;
  fromDisplayName?: string;
  fromAvatar?: string;
  fromNameBannerUrl?: string;
  toId: string;
  toUsername: string;
  toDisplayName?: string;
  toNameBannerUrl?: string;
  text: string;
  voiceNote?: {
    audioUrl: string;
    duration: number;
  };
  mediaUrl?: string;
  replyTo?: {
    id: string;
    username: string;
    text: string;
  };
  time: string;
  timestamp: number;
  status?: 'sent' | 'delivered' | 'read';
  readAt?: number;
}

export interface BotEngineDataManager {
  loadSync: <T = unknown>(key: string, defaultVal: T) => T;
  save: (key: string, value: unknown) => Promise<unknown>;
}

export interface BotEngineContext {
  io: Server;
  dataManager: BotEngineDataManager;
  users: BotEngineUser[];
  registeredMembers: Record<string, BotEngineRegisteredMember>;
  chatRooms: BotEngineRoom[];
  chatHistory: BotEngineMessage[];
  getCurrentTimeString: () => string;
  saveHistory: () => void;
  pruneRoomChatHistory: (roomId: string) => void;
  saveMembers: () => void;
  broadcastRoomUsers: (roomId: string) => void;
  emitRoomPresenceDelta?: (roomId: string, type: 'join' | 'leave' | 'update', targetUser: BotEngineUser, excludeSocketId?: string) => void;
  broadcastAllUsers: () => void;
  emitPresenceDelta?: (type: 'join' | 'leave' | 'update', targetUser: BotEngineUser) => void;
  broadcastAllRegisteredMembers: () => void;
  broadcastRoomsUpdate: () => void;
  logMonitorEvent?: (type: BotMonitorEventType, detail: string, actor: string, target?: string) => void;
  hashPassword: (password: string) => string;
  privateChatHistory: Map<string, BotEnginePrivateMessage[]>;
  getPmPairKey: (u1: string, u2: string) => string;
  savePrivateChatHistory: () => void;
  offlinePrivateMessages: Map<string, BotEnginePrivateMessage[]>;
  saveOfflinePrivateMessages: () => void;
  assignOrGetFlagNumber?: (username: string, flag: string) => number | undefined;
  publishRoomChatUpsert?: (msg: BotEngineMessage) => void;
  onAwardTriviaPoints?: (targetUsername: string, pts: number, reason: string) => void;
}

export interface CreateBotPayload {
  username?: string;
  avatarUrl?: string;
  status?: BotStatus;
  statusQuote?: string;
  defaultRoom?: string;
  personality?: BotPersonality;
  note?: string;
  flag?: string;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  dailyReplyCap?: number;
  enabled?: boolean;
}

export interface UpdateBotPayload {
  username?: string;
  avatarUrl?: string;
  status?: BotStatus;
  statusQuote?: string;
  defaultRoom?: string;
  personality?: BotPersonality;
  note?: string;
  flag?: string;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  dailyReplyCap?: number;
  enabled?: boolean;
}

export interface BotEngineInstance {
  getPublicState: () => BotPublicState;
  rehydrateFromStorage: (isBoot?: boolean) => void;
  createBot: (payload: CreateBotPayload) => BotRecord;
  updateBot: (botId: string, payload: UpdateBotPayload) => BotRecord;
  deleteBot: (botId: string) => BotRecord;
  toggleBotEnabled: (botId: string, nextEnabled?: boolean) => BotRecord;
  updateSettings: (partial: Partial<BotSettings>) => BotSettings;
  addBotReply: (keyword: string, reply: string) => BotReplyRule;
  updateBotReply: (id: string, keyword: string, reply: string) => BotReplyRule;
  deleteBotReply: (id: string) => BotReplyRule;
  onUserJoinedRoom: (joinedUser: BotEngineUser, roomId: string) => void;
  onRoomMessage: (sender: BotEngineUser, msg: BotEngineMessage, rawOriginalText?: string) => void;
  onPrivateMessage: (
    sender: BotEngineUser,
    targetBotUsername: string,
    rawText: string,
    incomingPm?: BotEnginePrivateMessage | null
  ) => boolean;
  onBotKicked: (botUsername: string, kickedFromRoom?: string) => boolean;
  onRoomDeleted: (deletedRoomId: string) => void;
  isBotUsername: (username?: string) => boolean;
  onStateChanged: (cb: (state: BotPublicState) => void) => () => void;
  logMonitorEvent?: (type: BotMonitorEventType, detail: string, actor: string, target?: string) => void;
}

export interface TextCandidate {
  raw: string;
  lower: string;
  norm: string;
  compact: string;
}

export interface AddressedBotMatch {
  botUser: BotEngineUser;
  botRecord: BotRecord;
  questionText: string;
  explicitMention: boolean;
  isFollowUp?: boolean;
}

export interface RoomQueueItem {
  rawText: string;
  originalText: string;
  effectiveText: string;
  msg: BotEngineMessage;
}

export interface RoomQueueEntry {
  messages: RoomQueueItem[];
  timer: ReturnType<typeof setTimeout> | null;
  processing: boolean;
  sender: BotEngineUser;
}

export interface PmQueueItem {
  text: string;
  sender: BotEngineUser;
  pm: BotEnginePrivateMessage | null;
}

export interface PmQueueEntry {
  messages: PmQueueItem[];
  timer: ReturnType<typeof setTimeout> | null;
  processing: boolean;
  botRecord: BotRecord;
}

export interface RoomTypingPayload {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  flag: string;
  role: 'member';
  room: string;
  isTyping: boolean;
  timestamp: number;
}

export interface ActiveTriviaRound {
  question: string;
  answers: string[];
  reward: number;
  botId: string;
  botUsername: string;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  globalEnabled: true,
  autoHopEnabled: false,
  autoRejoinOnKick: true,
  kickRejoinDelaySeconds: 10,
  autoRepliesEnabled: true,
  privateRepliesEnabled: true,
  smartQaEnabled: true,
  welcomeEnabled: true,
  delayedReplyEnabled: true,
  replyDelaySeconds: 2,
  hopMode: 'random',
  hopIntervalMinutes: 5,
  selectedHopRooms: [],
  autoTriviaEnabled: true,
  autoTriviaIntervalMinutes: 12,
  servicesCommandsEnabled: true
};

export const DEFAULT_BOT_REPLIES: BotReplyRule[] = [
  { id: 'br-1', keyword: 'السلام عليكم', reply: 'وعليكم السلام ورحمة الله، نورتنا يا {اسم العضو} 🌹' },
  { id: 'br-2', keyword: 'سلام', reply: 'وعليكم السلام يا {اسم العضو}، أهلاً وسهلاً بك ✨' },
  { id: 'br-3', keyword: 'هلا', reply: 'هلا وغلا يا {اسم العضو}، منور الشات بوجودك 🌹' },
  { id: 'br-4', keyword: 'صباح الخير', reply: 'صباح النور والسرور يا {اسم العضو} ☀️ يومك سعيد' },
  { id: 'br-5', keyword: 'مساء الخير', reply: 'مساء الورد والفل يا {اسم العضو} 🌙 منورنا' },
  { id: 'br-6', keyword: 'كيفك', reply: 'الحمد لله بخير يا {اسم العضو}، دامكم بخير أنا بخير 🌹 وأنت كيف حالك؟' },
  { id: 'br-7', keyword: 'منور', reply: 'النور نورك يا {اسم العضو} تسلم ✨🌹' },
  { id: 'br-8', keyword: 'باي', reply: 'في أمان الله يا {اسم العضو}، نشوفك على خير قريب 👋🌹' },
  { id: 'br-9', keyword: 'شكرا', reply: 'العفو يا {اسم العضو}، بالخدمة دائماً 🌹' },
  { id: 'br-10', keyword: 'وينك', reply: 'موجود هنا يا {اسم العضو} متابع معكم أول بأول 👀✨' },
  { id: 'br-11', keyword: 'احبك', reply: 'تسلم يا {اسم العضو} كلك ذوق ومحبة 🌹❤️' },
  { id: 'br-12', keyword: 'كم الساعة', reply: 'الساعة الآن {الوقت الحقيقي} حسب توقيت الشات 🕒' },
  { id: 'br-13', keyword: 'من انت', reply: 'أنا {اسم البوت} ({شخصية البوت})، عضو متفاعل في الشات للترحيب بكم ومشاركتكم الحديث 🌹' },
  { id: 'br-14', keyword: 'نكته', reply: 'مرة واحد سأل صاحبه: ليه الكمبيوتر بردان؟ قاله عشان نسي الويندوز مفتوح! 😂🌹 منور يا {اسم العضو}' },
  { id: 'br-15', keyword: 'زعلان', reply: 'أفا لا تزعل يا {اسم العضو}، الدنيا ما تستاهل، ابتسم وخلينا ننبسط معك 🌹✨' },
  { id: 'br-16', keyword: 'بوت', reply: 'لبيه يا {اسم العضو}، آمرني أنا جاهز 🌹' },
  { id: 'br-17', keyword: 'ايش اخبارك', reply: 'الأخبار كلها طيبة بوجودكم يا {اسم العضو}، وأنت طمّنا عنك 🌹' },
  { id: 'br-18', keyword: 'ارحب', reply: 'البقى يا {اسم العضو}، يا مرحبا ومسهلا بك في الشات 🌹✨' },
  { id: 'br-19', keyword: 'حياك', reply: 'الله يحييك ويبقيك يا {اسم العضو}، تشرفنا بحضورك 🌹' }
];

export const DEFAULT_FALLBACK_BOT_AVATAR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='bg' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%23f59e0b'/%3E%3Cstop offset='100%25' stop-color='%2392400e'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='32' fill='url(%23bg)'/%3E%3Ccircle cx='32' cy='24' r='11' fill='%23fff' opacity='0.95'/%3E%3Cpath d='M14 54c2-11 10-16 18-16s16 5 18 16' fill='%23fff' opacity='0.95'/%3E%3C/svg%3E";

export const RESERVED_BOT_NAMES = new Set(['admin', 'hassan', 'النظام', 'الإدارة', 'إدارة حسان برو', 'نظام الهدايا 🎁']);

export const ARABIC_WISDOM_QUOTES = [
  '«الصديق الحقيقي هو من يمشي إليك عندما يبتعد العالم كله.» ✨',
  '«الكلمة الطيبة صدقة، وجبر الخواطر عبادة لا تُنسى.» 🌹',
  '«من راقب الناس مات همّاً، ومن رضي بقسمة الله عاش قرير العين.» 💫',
  '«العقل زينة، والهدوء في الغضب قوة لا يملكها إلا الكبار.» 🦅',
  '«تفاءل بما تهوى يكن، فحسن الظن بالله يفتح أبواب السعادة.» 🌟'
];

export const BOT_TRIVIA_BANK = [
  { q: 'ما هو أسرع حيوان بري في العالم؟', a: ['الفهد', 'الشيتا'], reward: 25 },
  { q: 'ما هي أكبر دولة عربية من حيث المساحة؟', a: ['الجزائر'], reward: 25 },
  { q: 'كم عدد سور القرآن الكريم؟', a: ['114', '١١٤', 'مائة وأربع عشرة'], reward: 25 },
  { q: 'ما هي عاصمة سلطنة عُمان؟', a: ['مسقط'], reward: 20 },
  { q: 'أكمل المثل العربي: الصديق وقت ...؟', a: ['الضيق'], reward: 20 },
  { q: 'ما هو الكوكب المعروف بالكوكب الأحمر؟', a: ['المريخ'], reward: 25 },
  { q: 'كم عدد أركان الإسلام؟', a: ['5', '٥', 'خمسة', 'خمس'], reward: 20 },
  { q: 'ما هو أطول نهر في العالم؟', a: ['النيل', 'نهر النيل'], reward: 25 }
];

export const ARABIC_ATHKAR = [
  'سبحان الله وبحمده، سبحان الله العظيم 🌿',
  'أستغفر الله العظيم الذي لا إله إلا هو الحي القيوم وأتوب إليه 🤲',
  'اللهم صلِّ وسلّم وبارك على نبينا محمد وعلى آله وصحبه أجمعين ﷺ ✨',
  'لا حول ولا قوة إلا بالله العلي العظيم 💫',
  'لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير 🌙',
  'حسبنا الله سيؤتينا الله من فضله إنا إلى الله راغبون 🌸',
  'اللهم إنك عفوٌ تحب العفو فاعفُ عنّا 🤍'
];

export function normalizeArabicForMatch(text: unknown): string {
  if (!text) return '';
  return String(text)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/(?:\u200D|[\uFE00-\uFE0F]|[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F])/g, '')
    .replace(/[أإآٱٲٳٵ]/g, 'ا')
    .replace(/[ةہۂۀھە]/g, 'ه')
    .replace(/[ىيیئېۑ]/g, 'ي')
    .replace(/[ؤۄۅۆۇۈۉ]/g, 'و')
    .replace(/[كکڪګ]/g, 'ك')
    .replace(/[꧁꧂✿❀❁❃❋★☆✦✧•·~*|'`"«»_،؛؟.,!()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArabicCompact(text: unknown): string {
  const base = normalizeArabicForMatch(text);
  if (!base) return '';
  return base.replace(/(.)\1+/g, '$1').replace(/\s+/g, '');
}

export function getPersonalityDescriptor(personality: BotPersonality | string): string {
  switch (personality) {
    case 'رسمي':
      return 'رسمي ومحترم';
    case 'مرح':
      return 'مرح ومحب للضحك';
    case 'ذكي':
      return 'ذكي وسريع البديهة';
    case 'ودود':
    default:
      return 'ودود ولطيف';
  }
}

export function sanitizeBotText(value: unknown, maxLen = 200): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeBotAvatarUrl(value: unknown): string {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  if (trimmed === DEFAULT_FALLBACK_BOT_AVATAR) return trimmed;
  if (/^(javascript|vbscript|file):/i.test(trimmed)) return '';
  if (/^\/(?!\/)/.test(trimmed) || /^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 1024);
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

export function parseQuietMinutes(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  const raw = String(val).trim();
  if (!raw) return null;
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (hhmm) {
    const h = Number(hhmm[1]);
    const m = Number(hhmm[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return h * 60 + m;
    return null;
  }
  const hOnly = Number(raw);
  if (Number.isFinite(hOnly) && hOnly >= 0 && hOnly <= 23) {
    return Math.floor(hOnly) * 60;
  }
  return null;
}

export function isWithinBotQuietHours(botRecord: BotRecord | undefined): boolean {
  const startMin = parseQuietMinutes(botRecord?.quietHoursStart);
  const endMin = parseQuietMinutes(botRecord?.quietHoursEnd);
  if (startMin === null || endMin === null || startMin === endMin) return false;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

export function formatReplyTemplate(
  template: string,
  senderName: string,
  botRecord: BotRecord,
  currentTime: string
): string {
  const result = String(template || '');
  const personalityText = `${botRecord.personality} (${getPersonalityDescriptor(botRecord.personality)})`;

  return result
    .replace(/\{اسم العضو\}/g, senderName)
    .replace(/\{الوقت الحقيقي\}/g, currentTime)
    .replace(/\{اسم البوت\}/g, botRecord.username)
    .replace(/\{شخصية البوت\}/g, personalityText);
}

export function textMatchesKeyword(candidates: TextCandidate[], keyword: string): boolean {
  const cleanKw = String(keyword || '').trim();
  if (!cleanKw) return false;
  const normKw = normalizeArabicForMatch(cleanKw);
  const compactKw = normalizeArabicCompact(cleanKw);
  if (!normKw) return false;

  const kwWords = normKw.split(/\s+/).filter(Boolean);
  const kwWordCount = kwWords.length;

  for (const candidate of candidates) {
    if (!candidate?.norm) continue;
    const msgWords = candidate.norm.split(/\s+/).filter(Boolean);
    if (msgWords.length < kwWordCount) continue;

    for (let i = 0; i <= msgWords.length - kwWordCount; i++) {
      const slice = msgWords.slice(i, i + kwWordCount);
      const sliceJoined = slice.join(' ');
      if (sliceJoined === normKw) return true;

      if (
        slice[0].length > kwWords[0].length &&
        (slice[0].startsWith('و') || slice[0].startsWith('ف')) &&
        kwWords[0].length >= 2
      ) {
        const strippedFirst = slice[0].slice(1);
        const altSlice = [strippedFirst, ...slice.slice(1)].join(' ');
        if (altSlice === normKw) return true;
      }

      if (compactKw.length >= 2) {
        const sliceCompact = sliceJoined.replace(/(.)\1+/g, '$1').replace(/\s+/g, '');
        if (sliceCompact === compactKw) return true;
        if (
          kwWordCount === 1 &&
          (sliceCompact.startsWith('و') || sliceCompact.startsWith('ف')) &&
          sliceCompact.slice(1) === compactKw
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export function tokenizeWithSpans(text: string): Array<{ text: string; index: number; end: number }> {
  const tokenRegex = /[^\s:،,\-!؟?.~*|"'«»()[\]{}@]+/gu;
  const tokens: Array<{ text: string; index: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(text)) !== null) {
    tokens.push({ text: m[0], index: m.index, end: m.index + m[0].length });
    if (tokens.length >= 40) break;
  }
  return tokens;
}

export function extractAddressedBotFromText(
  rawText: string,
  botCandidates: Array<{ botUser: BotEngineUser; botRecord: BotRecord }>
): AddressedBotMatch | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  const tokens = tokenizeWithSpans(trimmed);
  if (tokens.length === 0) return null;

  const orderedBots = [...botCandidates].sort((a, b) => {
    const lenA = normalizeArabicForMatch(a.botRecord.username).length;
    const lenB = normalizeArabicForMatch(b.botRecord.username).length;
    return lenB - lenA;
  });

  for (const pass of ['start', 'anywhere'] as const) {
    for (const item of orderedBots) {
      const botNorm = normalizeArabicForMatch(item.botRecord.username);
      const botCompact = normalizeArabicCompact(item.botRecord.username);
      if (!botNorm) continue;

      const botWords = botNorm.split(/\s+/).filter(Boolean);
      const wordCount = botWords.length;
      if (wordCount === 0 || tokens.length < wordCount) continue;

      const maxStartIdx = pass === 'start' ? 1 : tokens.length - wordCount;
      for (let startIdx = 0; startIdx <= maxStartIdx; startIdx++) {
        if (pass === 'start' && startIdx === 1) {
          const firstNorm = normalizeArabicForMatch(tokens[0].text);
          if (firstNorm !== 'يا' && firstNorm !== 'ي') continue;
        }
        if (startIdx + wordCount > tokens.length) continue;

        const spanText = tokens
          .slice(startIdx, startIdx + wordCount)
          .map((t) => t.text)
          .join(' ');
        const spanNorm = normalizeArabicForMatch(spanText);
        const spanCompact = normalizeArabicCompact(spanText);

        const isMatch = spanNorm === botNorm || (botCompact.length >= 2 && spanCompact === botCompact);

        if (isMatch) {
          let questionText: string;
          if (pass === 'start') {
            const endPos = tokens[startIdx + wordCount - 1].end;
            questionText = trimmed
              .slice(endPos)
              .replace(/^[\s:،,\-!؟?.~*|"'«»()[\]{}]+/, '')
              .trim();
          } else {
            const before = trimmed.slice(0, tokens[startIdx].index).trim();
            const after = trimmed.slice(tokens[startIdx + wordCount - 1].end).trim();
            const remainingTokens = tokens.length - wordCount;
            questionText = remainingTokens > 0 ? `${before} ${after}`.trim() : '';
          }

          return {
            botUser: item.botUser,
            botRecord: item.botRecord,
            questionText,
            explicitMention: true
          };
        }
      }
    }
  }

  return null;
}

export function generateSmartLocalFallback(
  botRecord: BotRecord | undefined,
  senderName: string,
  rawText: string,
  isPrivate = false
): string {
  const norm = normalizeArabicForMatch(rawText);
  const personality = botRecord?.personality || 'ودود';

  if (!norm) {
    return isPrivate
      ? `وصلت رسالتك يا ${senderName} 🌹 يسعدني تواصلك معي!`
      : `جميل يا ${senderName} ✨ منورين!`;
  }

  if (/(الله يسلمك|يسلمك|تسلم|الله يعافيك|الله يحييك|النور نورك|بنورك|بوجودك)/u.test(norm)) {
    return `يسعدك ربي يا ${senderName} 🌹 كيف حالك اليوم؟`;
  }
  if (/(تمام|الحمد لله|الحمدلله|بخير|طيب|عال العال|كويس|زين)/u.test(norm)) {
    return personality === 'مرح'
      ? `دوم إن شاء الله يا ${senderName} 😄✨ وش خططك اليوم؟`
      : `دائماً بخير يا ${senderName} 🌹 تشرفنا بسوالفك الطيبة.`;
  }
  if (/(طفش|ملل|زهق|ممل|ضايق|زعلان)/u.test(norm)) {
    return `أفا يا ${senderName} لا للطفش معنا! 😄 وش تحب نسولف فيه أو تحب أقولك نكتة تفرفشك؟ 🌹`;
  }
  if (/(هه|لول|ضحك|😂|🤣)/u.test(rawText) || /(هههه|ضحكتني)/u.test(norm)) {
    return `تدوم الضحكة يا ${senderName} 😂🌹`;
  }
  if (/(احد صاحي|احد هنا|وين الناس|في احد|موجودين|صاحين)/u.test(norm)) {
    return `أنا هنا يا ${senderName} صاحي ومنور معك 👀🌹 كيف أقدر أشاركك السوالف؟`;
  }
  if (/(شاي|قهوه|نسكافيه|كوفي)/u.test(norm)) {
    return `بالعافية عليك يا ${senderName} ☕✨ القهوة تعدل المزاج والله!`;
  }
  if (/(تصبح|نوم|بنام|رايح انام)/u.test(norm)) {
    return `نوم العوافي وأحلام سعيدة يا ${senderName} 🌙✨ نشوفك على خير!`;
  }
  if (/[؟?]$/.test(String(rawText || '').trim()) || /^(ايش|وش|ليش|ليه|كيف|متى|وين|هل|ممكن)/u.test(norm)) {
    return isPrivate
      ? `سؤال جميل يا ${senderName} 🤔🌹 خلينا ندردش فيه؛ وش رأيك أنت في الموضوع؟`
      : `سؤال حلو يا ${senderName} ✨ أنا معكم متابع، شاركنا رأيك!`;
  }

  const pool =
    personality === 'مرح'
      ? [
          `يا سلام عليك يا ${senderName} 😄✨ كلامك يفتح النفس!`,
          `منور السوالف يا ${senderName} 🌹 كمل كمل نسمعك!`,
          `والله إنك رهيب يا ${senderName} 😂✨ وش الجديد عندك؟`
        ]
      : personality === 'رسمي'
      ? [
          `أهلاً بك يا ${senderName}، أقدّر مشاركتك الراقية 🌹`,
          `كلام جميل يا ${senderName}، أتمنى لك وقتاً ممتعاً معنا ✨`
        ]
      : [
          `كلامك جميل يا ${senderName} 🌹 وأنا أتابع معك بكل سرور، وش الأخبار؟`,
          `منورنا والله يا ${senderName} ✨ كيف يومك ماشي معك؟`,
          `يا هلا بك يا ${senderName} 🌹 تسعدني سوالفك دائماً!`
        ];
  return pool[Math.floor(Math.random() * pool.length)];
}
