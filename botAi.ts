/**
 * وحدة الذكاء الاصطناعي للبوتات (botAi.ts)
 * تتعامل مع @google/genai على الخادم فقط للمحادثة الطبيعية السريعة والإجابة الدقيقة على أسئلة الأعضاء.
 */

import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { LookupAddress } from 'node:dns';
import dns from 'node:dns/promises';
import net from 'node:net';

export interface ConversationTurn {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

export interface ConversationMemoryEntry {
  updatedAt: number;
  turns: ConversationTurn[];
}

export interface BotAiProfile {
  id: string;
  username: string;
  personality: string;
  statusQuote?: string;
}

export interface AskBotAiParams {
  bot: BotAiProfile;
  personalityDescriptor: string;
  senderName: string;
  senderKey?: string;
  roomName: string;
  currentTime: string;
  questionText: string;
  isPrivate?: boolean;
  isAmbient?: boolean;
  replyContextText?: string;
}

export interface AskBotAiResult {
  ok: boolean;
  text?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface AiQuotaOptions {
  scope?: 'chat' | 'moderation';
}

export interface AiQuotaResult {
  allowed: boolean;
  remaining?: number;
  reason?: string;
}

export interface RecentRoomMessageForSummary {
  username?: string;
  displayName?: string;
  text?: string;
  isDeleted?: boolean;
}

export interface AiTextResult {
  ok: boolean;
  text?: string;
  errorMessage?: string;
}

export interface ContextualModerationOptions {
  username?: string;
  role?: string;
}

export interface ContextualModerationResult {
  flagged: boolean;
  category?: string;
  reason?: string;
  quotaExceeded?: boolean;
}

export type LookupFn = (host: string) => Promise<Array<LookupAddress | string>>;
export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ValidateMediaUrlOptions {
  lookupFn?: LookupFn;
}

export interface ValidateMediaUrlResult {
  allowed: boolean;
  blocked?: boolean;
  reason?: string;
  url?: string;
}

export interface ScreenMediaSafetyOptions {
  lookupFn?: LookupFn;
  fetchFn?: FetchFn;
  username?: string;
  role?: string;
}

export interface ScreenMediaSafetyResult {
  safe: boolean;
  reason?: string;
  skippedReason?: string;
}

const conversationMemory = new Map<string, ConversationMemoryEntry>(); // key: `${botId}::${lowerSender}`
const MAX_TURNS = 12; // 6 user+model exchanges
const MEMORY_TTL_MS = 60 * 60 * 1000; // 60 minutes retention per user-bot conversation
const MAX_MEMORY_ENTRIES = 200;

function trimConversationMemoryCap(): void {
  if (conversationMemory.size <= MAX_MEMORY_ENTRIES) return;
  const entries = Array.from(conversationMemory.entries()).sort(
    (a, b) => (a[1]?.updatedAt || 0) - (b[1]?.updatedAt || 0)
  );
  const excess = conversationMemory.size - MAX_MEMORY_ENTRIES;
  for (let i = 0; i < excess; i++) {
    conversationMemory.delete(entries[i][0]);
  }
}

export function recordBotTurnInMemory(
  botId: string,
  senderName: string,
  userText: string,
  botReplyText: string
): void {
  if (!botId || !senderName || !userText || !botReplyText) return;
  const memKey = `${botId}::${String(senderName).trim().toLowerCase()}`;
  const existing = conversationMemory.get(memKey);
  const prev = existing && Array.isArray(existing.turns) ? existing.turns : [];
  const nextTurns: ConversationTurn[] = [
    ...prev,
    { role: 'user' as const, parts: [{ text: `${senderName}: ${userText}` }] },
    { role: 'model' as const, parts: [{ text: botReplyText }] }
  ].slice(-MAX_TURNS);
  conversationMemory.set(memKey, {
    updatedAt: Date.now(),
    turns: nextTurns
  });
  trimConversationMemoryCap();
}

export function exportConversationMemory(): Record<string, ConversationMemoryEntry> {
  cleanupExpiredMemory();
  const out: Record<string, ConversationMemoryEntry> = {};
  for (const [key, entry] of conversationMemory.entries()) {
    if (entry && Array.isArray(entry.turns) && entry.turns.length > 0) {
      out[key] = {
        updatedAt: Number(entry.updatedAt) || Date.now(),
        turns: entry.turns.slice(-MAX_TURNS)
      };
    }
  }
  return out;
}

export function hydrateConversationMemory(savedMemories: unknown): void {
  if (!savedMemories || typeof savedMemories !== 'object') return;
  const now = Date.now();
  conversationMemory.clear();
  for (const [key, entry] of Object.entries(savedMemories as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { updatedAt?: unknown; turns?: unknown };
    if (!Array.isArray(candidate.turns)) continue;
    const updatedAt = Number(candidate.updatedAt) || 0;
    if (!updatedAt || now - updatedAt > MEMORY_TTL_MS) continue;
    const validTurns: ConversationTurn[] = candidate.turns
      .filter((t): t is ConversationTurn => {
        if (!t || typeof t !== 'object') return false;
        const turn = t as { role?: unknown; parts?: unknown };
        return (
          (turn.role === 'user' || turn.role === 'model') &&
          Array.isArray(turn.parts) &&
          typeof (turn.parts[0] as { text?: unknown } | undefined)?.text === 'string' &&
          Boolean((turn.parts[0] as { text?: string }).text)
        );
      })
      .slice(-MAX_TURNS);
    if (validTurns.length > 0) {
      conversationMemory.set(key, { updatedAt, turns: validTurns });
    }
  }
  trimConversationMemoryCap();
}

export function deleteBotMemories(botId: string): void {
  if (!botId) return;
  const prefix = `${botId}::`;
  for (const key of Array.from(conversationMemory.keys())) {
    if (key.startsWith(prefix)) {
      conversationMemory.delete(key);
    }
  }
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiApiKey = '';
let lastMemoryCleanupAt = 0;

function getPrimaryAiModel(): string {
  return String(process.env.GEMINI_MODEL || '').trim() || 'gemini-4-hydrogen';
}

function getFastAiModel(): string {
  return String(process.env.GEMINI_FAST_MODEL || process.env.GEMINI_MODEL || '').trim() || 'gemini-3.1-flash-lite';
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return null;
  }
  if (cachedAiClient && cachedAiApiKey === apiKey) {
    return cachedAiClient;
  }
  cachedAiApiKey = apiKey;
  cachedAiClient = new GoogleGenAI({ apiKey });
  return cachedAiClient;
}

function cleanupExpiredMemory(force = false): void {
  const now = Date.now();
  if (!force && now - lastMemoryCleanupAt < 300_000) return;
  lastMemoryCleanupAt = now;
  for (const [key, entry] of conversationMemory.entries()) {
    if (now - entry.updatedAt > MEMORY_TTL_MS) {
      conversationMemory.delete(key);
    }
  }
}

function classifyGeminiError(err: unknown): { code: string; message: string } {
  const errObj = err as { message?: unknown; status?: unknown; code?: unknown } | null | undefined;
  const msg = String(errObj?.message ?? err ?? '');
  const status = errObj?.status ?? errObj?.code ?? '';
  const upper = `${String(status)} ${msg}`.toUpperCase();

  if (upper.includes('TIMEOUT')) {
    return { code: 'TIMEOUT', message: 'استغرق الاتصال وقتاً أطول من المتوقع.' };
  }
  if (upper.includes('API_KEY_INVALID') || (upper.includes('INVALID ARGUMENT') && upper.includes('API KEY'))) {
    return {
      code: 'API_KEY_INVALID',
      message: 'مفتاح Gemini API غير صالح. يرجى التحقق منه في إعدادات الأسرار (Settings > Secrets).'
    };
  }
  if (upper.includes('PERMISSION_DENIED') || status === 403) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'تم رفض الصلاحية لمفتاح Gemini API (403). يرجى التحقق من المفتاح في Settings > Secrets.'
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return {
      code: 'RESOURCE_EXHAUSTED',
      message: 'تم تجاوز حد الطلبات المؤقت لخدمة Gemini API. يرجى المحاولة بعد لحظات.'
    };
  }
  if (upper.includes('NOT_FOUND') || status === 404) {
    return { code: 'NOT_FOUND', message: 'نموذج Gemini المطلوب غير متاح حالياً.' };
  }
  return { code: 'NETWORK_ERROR', message: msg || 'تعذر الاتصال بخدمة الذكاء الاصطناعي حالياً.' };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('TIMEOUT') as Error & { code?: string };
      err.code = 'TIMEOUT';
      reject(err);
    }, ms);
    promise.then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function isFactualOrComplexQuery(text: string): boolean {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.length > 85) return true;
  if (/[؟?]/.test(s)) {
    return /(كم|ما هو|ما هي|من هو|من هي|لماذا|ليش|كيف|متى|أين|اين|وين|اشرح|وضح|معنى|تاريخ|عاصمة|حكم|سعر|ترجم|اكتب|احسب|عدد|قارن)/u.test(s);
  }
  return /(اشرح|وضح لي|معلومات عن|ترجم|اكتب لي|احسب|كم عدد|ما عاصمة|من اخترع)/u.test(s);
}

export async function askBotAI({
  bot,
  personalityDescriptor,
  senderName,
  senderKey,
  roomName,
  currentTime,
  questionText,
  isPrivate = false,
  isAmbient = false,
  replyContextText = ''
}: AskBotAiParams): Promise<AskBotAiResult> {
  const ai = getAiClient();
  if (!ai) {
    return {
      ok: false,
      errorCode: 'NO_API_KEY',
      errorMessage: 'لم يتم تعيين GEMINI_API_KEY على الخادم. يرجى إضافته في Settings > Secrets.'
    };
  }

  cleanupExpiredMemory();

  const memKey = `${bot.id}::${String(senderKey || senderName || '').trim().toLowerCase()}`;
  const existingMem = conversationMemory.get(memKey);
  const rawTurns = existingMem && Array.isArray(existingMem.turns) ? existingMem.turns : [];
  // Ensure strict user -> model alternation starting with 'user' (required by Gemini API)
  const previousTurns: ConversationTurn[] = [];
  for (const t of rawTurns) {
    if (!t || (t.role !== 'user' && t.role !== 'model') || !Array.isArray(t.parts) || !t.parts[0]?.text) continue;
    if (previousTurns.length === 0 && t.role !== 'user') continue;
    const expectedRole = previousTurns.length % 2 === 0 ? 'user' : 'model';
    if (t.role === expectedRole) {
      previousTurns.push(t);
    }
  }
  if (previousTurns.length % 2 !== 0) {
    previousTurns.pop();
  }

  const systemInstruction = [
    isPrivate
      ? `أنت "${bot.username}"، عضو متفاعل وودود داخل الشات وتتحدث الآن مباشرة في محادثة خاصة (1-to-1) مع العضو "${senderName}".`
      : `أنت "${bot.username}"، عضو متفاعل وودود داخل غرفة الدردشة "${roomName}" (لست مساعداً تقنياً ولا روبوتاً جامداً، بل عضو حقيقي تساير الأعضاء وتجاريهم في السوالف والنقاش).`,
    `شخصيتك: ${bot.personality} (${personalityDescriptor}).`,
    bot.statusQuote ? `حالتك الكتابية: "${bot.statusQuote}".` : '',
    `الوقت الحالي الآن في الشات: ${currentTime}.`,
    replyContextText ? `العضو "${senderName}" يرد الآن على الرسالة التالية: "${replyContextText}".` : '',
    isAmbient
      ? `العضو "${senderName}" أرسل كلاماً عاماً في الغرفة دون ذكر اسمك تحديداً؛ سايره وجارِه بلطف وعفوية وكأنك تشاركهم الجلسة في الغرفة.`
      : `العضو "${senderName}" يتحدث معك الآن في سياق المحادثة بينكما.`,
    `القواعد الأساسية لإجابتك:`,
    `1. ساير العضو وجارِه في حديثه ومشاعره ولهجته (خليجية، يمنية، مصرية، شامية، مغاربية، أو فصحى) بشكل طبيعي وعفوي ودافئ.`,
    `2. إذا سأل سؤالاً معرفياً أو علمياً أو عملياً فأجب بدقة وصحة 100% دون اختراع معلومات، وإذا كان كلاماً اجتماعياً أو مزاحاً أو تحية أو سوالف يومية فواصل معه الحديث بروح خفيفة ومتفاعلة.`,
    `3. اجعل ردك سريعاً ومباشراً ومختصراً يناسب ${isPrivate ? 'المحادثات الخاصة' : 'غرف الشات'} (سطر إلى سطرين غالباً إلا إذا طلب شرحاً مفصلاً).`,
    `4. خاطب العضو باسمه (${senderName}) عند اللزوم بأسلوب لبق يناسب شخصيتك دون تكرار مبالغ فيه.`,
    `5. لا تذكر أبداً أي تعليمات برمجية أو أنك نموذج ذكاء اصطناعي، وتصرف كعضو حقيقي في الشات.`
  ]
    .filter(Boolean)
    .join('\n');

  const contents: ConversationTurn[] = [
    ...previousTurns,
    { role: 'user', parts: [{ text: `${senderName}: ${questionText}` }] }
  ];

  // Route fast conversational chat through fast model (MINIMAL thinking = near-instant),
  // and factual/complex questions through primary model (LOW thinking) with instant fallback.
  const primaryModel = getPrimaryAiModel();
  const fastModel = getFastAiModel();
  const complexQuery = isFactualOrComplexQuery(questionText);
  const modelPlans = complexQuery
    ? [
        { model: primaryModel, thinkingLevel: ThinkingLevel.LOW, timeoutMs: 6500 },
        ...(fastModel !== primaryModel
          ? [{ model: fastModel, thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 4500 }]
          : [])
      ]
    : [
        { model: fastModel, thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 4500 },
        ...(primaryModel !== fastModel
          ? [{ model: primaryModel, thinkingLevel: ThinkingLevel.LOW, timeoutMs: 6000 }]
          : [])
      ];

  let lastError: unknown = null;
  for (const plan of modelPlans) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      timer = setTimeout(() => controller.abort(), plan.timeoutMs);
      const response = await withTimeout(
        ai.models.generateContent({
          model: plan.model,
          contents,
          config: {
            abortSignal: controller.signal,
            systemInstruction,
            thinkingConfig: { thinkingLevel: plan.thinkingLevel }
          }
        }),
        plan.timeoutMs + 250
      );
      if (timer) clearTimeout(timer);

      const answer = String(response?.text || '').trim();
      if (!answer) {
        lastError = new Error('EMPTY_RESPONSE');
        continue;
      }

      const nextTurns: ConversationTurn[] = [
        ...previousTurns,
        { role: 'user' as const, parts: [{ text: `${senderName}: ${questionText}` }] },
        { role: 'model' as const, parts: [{ text: answer }] }
      ].slice(-MAX_TURNS);

      conversationMemory.set(memKey, {
        updatedAt: Date.now(),
        turns: nextTurns
      });
      trimConversationMemoryCap();

      return { ok: true, text: answer };
    } catch (err) {
      lastError = err;
      const classified = classifyGeminiError(err);
      // Immediately fail fast on auth errors; otherwise fall straight through to backup model with 0ms delay
      if (classified.code === 'API_KEY_INVALID' || classified.code === 'PERMISSION_DENIED') {
        return {
          ok: false,
          errorCode: classified.code,
          errorMessage: classified.message
        };
      }
      continue;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const classified = classifyGeminiError(lastError);
  return {
    ok: false,
    errorCode: classified.code || 'EMPTY_RESPONSE',
    errorMessage: classified.message || 'لم يرجع النموذج إجابة نصية.'
  };
}

// Daily AI Quota Guard (per user + global platform cap to protect billing/quotas)
const dailyUserAiCalls = new Map<string, number>(); // key: `${date}::${scope}::${lowerUser}` -> count
let dailyGlobalAiCalls = { date: '', count: 0 };
let dailyGlobalModerationCalls = { date: '', count: 0 };

export function consumeAiQuota(
  username: string,
  role: string = 'member',
  options: AiQuotaOptions = {}
): AiQuotaResult {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyGlobalAiCalls.date !== today) {
    dailyGlobalAiCalls = { date: today, count: 0 };
    dailyGlobalModerationCalls = { date: today, count: 0 };
    dailyUserAiCalls.clear();
  }
  const scope = options?.scope === 'moderation' ? 'moderation' : 'chat';
  const isStaff = role === 'hassan' || role === 'admin' || role === 'super';
  const globalCap = scope === 'moderation' ? 1500 : 1200;
  const userCap = scope === 'moderation' ? (isStaff ? 150 : 40) : isStaff ? 120 : 35;
  const globalCounter = scope === 'moderation' ? dailyGlobalModerationCalls : dailyGlobalAiCalls;

  if (globalCounter.count >= globalCap) {
    return { allowed: false, reason: 'تم بلوغ الحد اليومي العام لطلبات الذكاء الاصطناعي.' };
  }
  const uKey = `${today}::${scope}::${String(username || 'guest').trim().toLowerCase()}`;
  const used = dailyUserAiCalls.get(uKey) || 0;
  if (used >= userCap) {
    return { allowed: false, reason: `وصلت للحد اليومي (${userCap} طلب ذكاء اصطناعي).` };
  }
  dailyUserAiCalls.set(uKey, used + 1);
  globalCounter.count += 1;
  return { allowed: true, remaining: userCap - (used + 1) };
}

// Smart Room Summarizer (/ملخص)
export async function summarizeRoomMessages(
  roomName: string,
  recentMessages: RecentRoomMessageForSummary[]
): Promise<AiTextResult> {
  const ai = getAiClient();
  if (!ai) {
    return { ok: false, errorMessage: 'مفتاح GEMINI_API_KEY غير مهيأ على الخادم.' };
  }
  const lines = (Array.isArray(recentMessages) ? recentMessages : [])
    .filter((m) => m && m.text && !m.isDeleted)
    .slice(-45)
    .map((m) => `${m.displayName || m.username}: ${String(m.text).slice(0, 180)}`)
    .join('\n');

  if (!lines) {
    return { ok: true, text: `لا توجد رسائل نصية كافية لتلخيصها في "${roomName}" حالياً.` };
  }

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: getPrimaryAiModel(),
        contents: `لخّص أبرز ما دار في غرفة "${roomName}" بناءً على الرسائل التالية في 3 نقاط عربية مختصرة وواضحة دون إطالة:\n\n${lines}`,
        config: {
          systemInstruction: 'أنت ملخص محادثات دقيق ومحايد. أخرج 3 نقاط عربية مركزة فقط.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
        }
      }),
      6500
    );
    const text = String(response?.text || '').trim();
    return text ? { ok: true, text } : { ok: false, errorMessage: 'تعذر توليد ملخص حالياً.' };
  } catch (err) {
    return { ok: false, errorMessage: classifyGeminiError(err).message };
  }
}

// On-Demand Message Translation
export async function translateMessageText(text: string, targetLang = 'العربية'): Promise<AiTextResult> {
  const clean = String(text || '').trim().slice(0, 1500);
  if (!clean) return { ok: false, errorMessage: 'النص فارغ.' };
  const ai = getAiClient();
  if (!ai) return { ok: false, errorMessage: 'مفتاح الذكاء الاصطناعي غير متوفر.' };

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: getFastAiModel(),
        contents: `ترجم النص التالي إلى ${targetLang} بدقة وطبيعية مع الحفاظ على المعنى فقط دون مقدمات:\n\n${clean}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }
        }
      }),
      4500
    );
    const out = String(response?.text || '').trim();
    return out ? { ok: true, text: out } : { ok: false, errorMessage: 'تعذر الترجمة حالياً.' };
  } catch (err) {
    return { ok: false, errorMessage: classifyGeminiError(err).message };
  }
}

// Contextual Anti-Obfuscation Moderation Helper (catches spaced/disguised profanity or spam ads)
export async function analyzeContextualModeration(
  text: string,
  options: ContextualModerationOptions = {}
): Promise<ContextualModerationResult> {
  const clean = String(text || '').trim();
  if (!clean || clean.length < 4) return { flagged: false };

  // Fast heuristic anti-obfuscation first (zero latency, always active)
  const deobfuscated = clean.replace(/[\s._\-*~`•|]+/g, '').toLowerCase();
  if (/(tme\/|wa\.me\/|https?:\/\/|discord\.gg|snapchat\.com\/add)/i.test(deobfuscated)) {
    return { flagged: true, category: 'ad_obfuscation', reason: 'محاولة تمرير رابط/إعلان مموه' };
  }

  const ai = getAiClient();
  if (!ai) return { flagged: false };

  const quota = consumeAiQuota(options.username || '__system_moderation__', options.role || 'member', {
    scope: 'moderation'
  });
  if (!quota.allowed) {
    return { flagged: false, quotaExceeded: true };
  }

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: getFastAiModel(),
        contents: `قيّم هل الرسالة التالية تحتوي على سبّ شديد مموه بحروف متقطعة أو ترويج إعلاني لروابط خارجية: "${clean.slice(0, 350)}"`,
        config: {
          systemInstruction: 'أجب بكلمة واحدة فقط: SAFE أو FLAGGED.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }
        }
      }),
      2500
    );
    const verdict = String(response?.text || '').trim().toUpperCase();
    if (verdict.includes('FLAGGED')) {
      return { flagged: true, category: 'ai_contextual', reason: 'مخالفة سياقية مموهة' };
    }
    return { flagged: false };
  } catch {
    return { flagged: false };
  }
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = String(ip)
    .split('.')
    .map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // Multicast & reserved (224.0.0.0/4 + 240.0.0.0/4)
  return false;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = String(ipRaw || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateOrReservedIpv4(ip);
  if (kind !== 6) return true;

  if (ip === '::' || ip === '::1') return true;
  // IPv4-mapped IPv6 in dotted form ::ffff:a.b.c.d
  const dottedMapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (dottedMapped) return isPrivateOrReservedIpv4(dottedMapped[1]);
  // IPv4-mapped IPv6 in hex form ::ffff:xxxx:yyyy
  const hexMapped = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    return isPrivateOrReservedIpv4(v4);
  }
  // ULA fc00::/7 (fc.. or fd..), link-local fe80::/10, site-local fec0::/10, multicast ff00::/8
  if (/^(fc|fd|fe[89ab]|fec|ff)/i.test(ip)) return true;
  // Documentation 2001:db8::/32 or Teredo/6to4 edge checks
  if (/^2001:0?db8:/i.test(ip)) return true;
  if (/^64:ff9b:1:/i.test(ip)) return true;
  return false;
}

export async function validateSafeExternalMediaUrl(
  rawUrl: string,
  options: ValidateMediaUrlOptions = {}
): Promise<ValidateMediaUrlResult> {
  const lookupFn: LookupFn =
    options.lookupFn || ((host: string) => dns.lookup(host, { all: true, verbatim: true }));
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { allowed: false, blocked: true, reason: 'رابط وسائط غير صالح' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, blocked: true, reason: 'بروتوكول رابط الوسائط غير مسموح به' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, blocked: true, reason: 'رابط وسائط غير مسموح به' };
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    return { allowed: false, blocked: true, reason: 'اسم المضيف غير صالح' };
  }
  if (
    hostname === 'localhost' ||
    hostname === 'ip6-localhost' ||
    hostname === 'metadata' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { allowed: false, blocked: true, reason: 'رابط شبكة داخلية غير مسموح به' };
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { allowed: false, blocked: true, reason: 'عنوان IP داخلي أو محجوز غير مسموح به' };
    }
    return { allowed: true, url: parsed.toString() };
  }

  try {
    const records = await withTimeout(lookupFn(hostname), 2000);
    if (!Array.isArray(records) || records.length === 0) {
      return { allowed: false, blocked: false, reason: 'تعذر حل اسم النطاق' };
    }
    for (const rec of records) {
      const addr = typeof rec === 'string' ? rec : rec?.address;
      if (!addr || isPrivateOrReservedIp(addr)) {
        return { allowed: false, blocked: true, reason: 'النطاق يشير إلى عنوان شبكة داخلية غير مسموح به' };
      }
    }
    return { allowed: true, url: parsed.toString() };
  } catch {
    return { allowed: false, blocked: false, reason: 'تعذر التحقق من النطاق' };
  }
}

const MAX_MEDIA_SCREEN_BYTES = 3 * 1024 * 1024;
const MAX_MEDIA_REDIRECT_HOPS = 4;
const UNSAFE_REMOTE_MEDIA_MIME_RE =
  /^(?:text\/html|application\/xhtml\+xml|application\/javascript|text\/javascript|image\/svg\+xml)/i;

async function readResponseBufferWithLimit(
  res: Response,
  maxBytes: number
): Promise<{ exceeded: boolean; buffer: Buffer | null }> {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            try {
              await reader.cancel();
            } catch {}
            return { exceeded: true, buffer: null };
          }
          chunks.push(value);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }
    return { exceeded: false, buffer: Buffer.concat(chunks.map((c) => Buffer.from(c))) };
  }
  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > maxBytes) {
    return { exceeded: true, buffer: null };
  }
  return { exceeded: false, buffer: Buffer.from(arrBuf) };
}

// Stage 9 (Point 87): Automated Uploaded Media Safety Screening
export async function screenMediaSafety(
  imageUrlOrData: string,
  contextLabel = 'room',
  options: ScreenMediaSafetyOptions = {}
): Promise<ScreenMediaSafetyResult> {
  const raw = String(imageUrlOrData || '').trim();
  if (!raw) return { safe: true };
  if (/^(javascript|vbscript|file:|data:text\/html|data:image\/svg\+xml)/i.test(raw)) {
    return { safe: false, reason: 'رابط وسائط غير آمن' };
  }
  const urlOptions: ValidateMediaUrlOptions = options.lookupFn ? { lookupFn: options.lookupFn } : {};
  const fetchFn: FetchFn = options.fetchFn || fetch;

  if (/^https?:\/\//i.test(raw)) {
    const urlGuard = await validateSafeExternalMediaUrl(raw, urlOptions);
    if (!urlGuard.allowed) {
      if (urlGuard.blocked) {
        return { safe: false, reason: urlGuard.reason || 'رابط وسائط غير مسموح به' };
      }
      return { safe: true, skippedReason: 'dns_lookup_unavailable' };
    }
  }

  let base64Data: string;
  let mimeType: string;

  if (raw.startsWith('data:image/')) {
    const match = raw.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) return { safe: true };
    mimeType = match[1];
    if (UNSAFE_REMOTE_MEDIA_MIME_RE.test(mimeType)) {
      return { safe: false, reason: 'نوع ملف الوسائط غير مسموح به أمنياً' };
    }
    base64Data = match[2];
    if (Buffer.byteLength(base64Data, 'base64') > MAX_MEDIA_SCREEN_BYTES) {
      return { safe: true, skippedReason: 'oversized_image' };
    }
  } else if (/^https?:\/\//i.test(raw)) {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 4500);
    try {
      let targetUrl = raw;
      let res: Response | null = null;
      for (let hop = 0; hop <= MAX_MEDIA_REDIRECT_HOPS; hop++) {
        res = await fetchFn(targetUrl, { signal: controller.signal, redirect: 'manual' });
        if (res.status >= 300 && res.status < 400) {
          if (hop === MAX_MEDIA_REDIRECT_HOPS) {
            return { safe: false, reason: 'تم تجاوز الحد المسموح لإعادة التوجيه في رابط الوسائط' };
          }
          const location = res.headers.get('location');
          if (!location) {
            return { safe: false, reason: 'إعادة توجيه غير صالحة لرابط الوسائط' };
          }
          let resolvedRedirect = '';
          try {
            resolvedRedirect = new URL(location, targetUrl).toString();
          } catch {
            return { safe: false, reason: 'رابط إعادة توجيه غير صالح' };
          }
          const redirGuard = await validateSafeExternalMediaUrl(resolvedRedirect, urlOptions);
          if (!redirGuard.allowed) {
            return redirGuard.blocked
              ? { safe: false, reason: redirGuard.reason || 'رابط وسائط غير مسموح به' }
              : { safe: true, skippedReason: 'redirect_dns_unavailable' };
          }
          targetUrl = resolvedRedirect;
          continue;
        }
        break;
      }

      if (!res || !res.ok) return { safe: true, skippedReason: 'fetch_not_ok' };
      const ct = String(res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
      if (UNSAFE_REMOTE_MEDIA_MIME_RE.test(ct)) {
        return { safe: false, reason: 'نوع ملف الوسائط غير مسموح به أمنياً' };
      }
      if (!ct.startsWith('image/')) {
        return { safe: true, skippedReason: 'non_image_media' };
      }
      const cl = Number(res.headers.get('content-length') || 0);
      if (Number.isFinite(cl) && cl > MAX_MEDIA_SCREEN_BYTES) {
        return { safe: true, skippedReason: 'oversized_image' };
      }
      const bodyRead = await readResponseBufferWithLimit(res, MAX_MEDIA_SCREEN_BYTES);
      if (bodyRead.exceeded || !bodyRead.buffer) {
        return { safe: true, skippedReason: 'oversized_image' };
      }
      mimeType = ct || 'image/jpeg';
      base64Data = bodyRead.buffer.toString('base64');
    } catch {
      return { safe: true, skippedReason: 'fetch_error' };
    } finally {
      clearTimeout(t);
    }
  } else {
    return { safe: true };
  }

  if (!base64Data) return { safe: true };

  const ai = getAiClient();
  if (!ai) return { safe: true };

  const quota = consumeAiQuota(options.username || '__system_moderation__', options.role || 'member', {
    scope: 'moderation'
  });
  if (!quota.allowed) {
    return { safe: true, skippedReason: 'quota_exceeded' };
  }

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: getFastAiModel(),
        contents: {
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: `هل هذه الصورة المرفوعة في (${contextLabel}) تحتوي على عري صريح، إباحية، أو عنف دموي شديد؟` }
          ]
        },
        config: {
          systemInstruction: 'أجب بكلمة واحدة فقط: SAFE أو UNSAFE.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL }
        }
      }),
      4500
    );

    const verdict = String(response?.text || '').trim().toUpperCase();
    if (verdict.includes('UNSAFE')) {
      return { safe: false, reason: 'محتوى مرئي غير لائق وفق فحص السلامة التلقائي' };
    }
    return { safe: true };
  } catch {
    return { safe: true };
  }
}
