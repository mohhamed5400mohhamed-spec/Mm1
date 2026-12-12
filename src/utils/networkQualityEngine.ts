import type { ChatQualitySettings, QualityPresetMode } from '../types/chat';
import type { NavigatorWithExtensions } from '../types/domExtensions';

export const DEFAULT_CHAT_QUALITY_SETTINGS: ChatQualitySettings = {
  preset: 'auto',
  autoAdaptWeakNet: true,
  compressionLevel: 90,
  imageMaxDim: 640,
  imageQuality: 0.5,
  cloudinaryDeliveryMode: 'low',
  micAudioBitrateKbps: 28,
  musicBitrateKbps: 36,
  liveVideoWidth: 240,
  liveVideoMaxFps: 7,
  liveVideoQuality: 0.44,
  privateCallAudioBitrateKbps: 24,
  privateCallVideoMaxKbps: 240,
  privateCallMaxWidth: 360,
  privateCallMaxFps: 14,
  broadcastThrottleMs: 140,
  dbBatchWriteMs: 1600
};

export interface CompressionScalingMetrics {
  compressionLevel: number;
  byteScale: number;
  widthScale: number;
  suggestedCloudinaryMode: ChatQualitySettings['cloudinaryDeliveryMode'];
  suggestedImageMaxDim: number;
  suggestedImageQuality: number;
}

/**
 * Converts admin compressionLevel (10 = lightest/HD .. 90 = ultra-saving baseline .. 100 = extreme)
 * into deterministic client/server byte & dimension multipliers.
 */
export function computeCompressionScaling(rawLevel?: number | null): CompressionScalingMetrics {
  const level = Math.round(clampNum(rawLevel, 10, 100, 90));
  const byteScale =
    level >= 90
      ? Number((1 - ((level - 90) / 10) * 0.25).toFixed(3))
      : Number((1 + ((90 - level) / 80) * 2.2).toFixed(3));
  const widthScale =
    level >= 90
      ? Number((1 - ((level - 90) / 10) * 0.18).toFixed(3))
      : Number((1 + ((90 - level) / 80) * 1.1).toFixed(3));

  const suggestedCloudinaryMode: ChatQualitySettings['cloudinaryDeliveryMode'] =
    level >= 78 ? 'low' : level >= 52 ? 'eco' : level >= 28 ? 'good' : 'best';
  const suggestedImageMaxDim = Math.round(
    clampNum(Math.round((640 * widthScale) / 40) * 40, 360, 1600, 640)
  );
  const suggestedImageQuality = Number(
    clampNum(0.92 - ((level - 10) / 90) * 0.56, 0.32, 0.92, 0.5).toFixed(2)
  );

  return {
    compressionLevel: level,
    byteScale,
    widthScale,
    suggestedCloudinaryMode,
    suggestedImageMaxDim,
    suggestedImageQuality
  };
}

export const QUALITY_PRESET_TEMPLATES: Record<QualityPresetMode, Omit<ChatQualitySettings, 'updatedAt' | 'updatedBy'>> = {
  auto: { ...DEFAULT_CHAT_QUALITY_SETTINGS, preset: 'auto', autoAdaptWeakNet: true, compressionLevel: 85, cloudinaryDeliveryMode: 'auto' },
  high: {
    preset: 'high',
    autoAdaptWeakNet: false,
    compressionLevel: 25,
    imageMaxDim: 1200,
    imageQuality: 0.8,
    cloudinaryDeliveryMode: 'best',
    micAudioBitrateKbps: 36,
    musicBitrateKbps: 52,
    liveVideoWidth: 360,
    liveVideoMaxFps: 10,
    liveVideoQuality: 0.58,
    privateCallAudioBitrateKbps: 32,
    privateCallVideoMaxKbps: 480,
    privateCallMaxWidth: 520,
    privateCallMaxFps: 18,
    broadcastThrottleMs: 80,
    dbBatchWriteMs: 800
  },
  balanced: {
    preset: 'balanced',
    autoAdaptWeakNet: true,
    compressionLevel: 60,
    imageMaxDim: 880,
    imageQuality: 0.62,
    cloudinaryDeliveryMode: 'eco',
    micAudioBitrateKbps: 28,
    musicBitrateKbps: 36,
    liveVideoWidth: 240,
    liveVideoMaxFps: 7,
    liveVideoQuality: 0.45,
    privateCallAudioBitrateKbps: 24,
    privateCallVideoMaxKbps: 260,
    privateCallMaxWidth: 360,
    privateCallMaxFps: 14,
    broadcastThrottleMs: 120,
    dbBatchWriteMs: 1400
  },
  weak: {
    preset: 'weak',
    autoAdaptWeakNet: true,
    compressionLevel: 96,
    imageMaxDim: 480,
    imageQuality: 0.38,
    cloudinaryDeliveryMode: 'low',
    micAudioBitrateKbps: 20,
    musicBitrateKbps: 24,
    liveVideoWidth: 160,
    liveVideoMaxFps: 3,
    liveVideoQuality: 0.32,
    privateCallAudioBitrateKbps: 18,
    privateCallVideoMaxKbps: 120,
    privateCallMaxWidth: 240,
    privateCallMaxFps: 10,
    broadcastThrottleMs: 180,
    dbBatchWriteMs: 2200
  }
};

export function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function clampChatQualitySettings(input: Partial<ChatQualitySettings> | undefined | null, base: ChatQualitySettings = DEFAULT_CHAT_QUALITY_SETTINGS): ChatQualitySettings {
  const raw = input && typeof input === 'object' ? input : {};
  const presetRaw = String(raw.preset ?? base.preset);
  const preset: QualityPresetMode =
    presetRaw === 'high' || presetRaw === 'balanced' || presetRaw === 'weak' || presetRaw === 'auto'
      ? presetRaw
      : base.preset;
  const cdRaw = String(raw.cloudinaryDeliveryMode ?? base.cloudinaryDeliveryMode);
  const cloudinaryDeliveryMode: ChatQualitySettings['cloudinaryDeliveryMode'] =
    cdRaw === 'auto' || cdRaw === 'low' || cdRaw === 'eco' || cdRaw === 'good' || cdRaw === 'best'
      ? cdRaw
      : base.cloudinaryDeliveryMode;

  return {
    preset,
    autoAdaptWeakNet: typeof raw.autoAdaptWeakNet === 'boolean' ? raw.autoAdaptWeakNet : base.autoAdaptWeakNet,
    compressionLevel: Math.round(clampNum(raw.compressionLevel, 10, 100, base.compressionLevel ?? 90)),
    imageMaxDim: Math.round(clampNum(raw.imageMaxDim, 360, 1600, base.imageMaxDim)),
    imageQuality: Number(clampNum(raw.imageQuality, 0.32, 0.92, base.imageQuality).toFixed(2)),
    cloudinaryDeliveryMode,
    micAudioBitrateKbps: Math.round(clampNum(raw.micAudioBitrateKbps, 16, 64, base.micAudioBitrateKbps)),
    musicBitrateKbps: Math.round(clampNum(raw.musicBitrateKbps, 20, 96, base.musicBitrateKbps)),
    liveVideoWidth: Math.round(clampNum(raw.liveVideoWidth, 160, 480, base.liveVideoWidth)),
    liveVideoMaxFps: Math.round(clampNum(raw.liveVideoMaxFps, 2, 15, base.liveVideoMaxFps)),
    liveVideoQuality: Number(clampNum(raw.liveVideoQuality, 0.3, 0.85, base.liveVideoQuality).toFixed(2)),
    privateCallAudioBitrateKbps: Math.round(clampNum(raw.privateCallAudioBitrateKbps, 14, 48, base.privateCallAudioBitrateKbps)),
    privateCallVideoMaxKbps: Math.round(clampNum(raw.privateCallVideoMaxKbps, 100, 950, base.privateCallVideoMaxKbps)),
    privateCallMaxWidth: Math.round(clampNum(raw.privateCallMaxWidth, 240, 720, base.privateCallMaxWidth)),
    privateCallMaxFps: Math.round(clampNum(raw.privateCallMaxFps, 8, 24, base.privateCallMaxFps)),
    broadcastThrottleMs: Math.round(clampNum(raw.broadcastThrottleMs, 0, 300, base.broadcastThrottleMs)),
    dbBatchWriteMs: Math.round(clampNum(raw.dbBatchWriteMs, 300, 3000, base.dbBatchWriteMs)),
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : base.updatedAt ? { updatedAt: base.updatedAt } : {}),
    ...(typeof raw.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : base.updatedBy ? { updatedBy: base.updatedBy } : {})
  };
}

export interface NetworkConnectionSnapshot {
  effectiveType: 'slow-2g' | '2g' | '3g' | '4g' | 'unknown';
  downlinkMbps: number | null;
  rttMs: number | null;
  saveData: boolean;
  tier: 'fast' | 'medium' | 'slow';
}

export interface EffectiveQualityProfile {
  effectiveMode: 'high' | 'balanced' | 'weak';
  preset: QualityPresetMode;
  network: NetworkConnectionSnapshot;
  userLocalOverride: 'inherit' | 'weak';
  compressionLevel: number;
  compressionByteScale: number;
  compressionWidthScale: number;
  imageMaxDim: number;
  imageQuality: number;
  cloudinaryQualityToken: 'q_auto:low' | 'q_auto:eco' | 'q_auto:good' | 'q_auto:best';
  cloudinaryImageMaxWidth: number;
  cloudinaryAvatarMaxWidth: number;
  videoMaxWidth: number;
  videoQualityToken: 'q_auto:low' | 'q_auto:eco' | 'q_auto:good';
  fullImageMaxWidth: number;
  fullImageQualityToken: 'q_auto:low' | 'q_auto:eco' | 'q_auto:good' | 'q_auto:best';
  videoThumbWidth: number;
  micAudioBitrateKbps: number;
  musicBitrateKbps: number;
  pcmFallbackSampleRate: number;
  pcmFallbackChunkMs: number;
  liveVideoWidth: number;
  liveVideoHeight: number;
  liveVideoMaxFps: number;
  liveVideoQuality: number;
  privateCallAudioBitrateKbps: number;
  privateCallVideoMaxKbps: number;
  privateCallMaxWidth: number;
  privateCallMaxHeight: number;
  privateCallMaxFps: number;
}

const LOCAL_OVERRIDE_STORAGE_KEY = 'hassan_local_weak_net_mode';

let serverQualitySettings: ChatQualitySettings = { ...DEFAULT_CHAT_QUALITY_SETTINGS };
let userLocalOverride: 'inherit' | 'weak' = (() => {
  if (typeof window === 'undefined') return 'inherit';
  try {
    return localStorage.getItem(LOCAL_OVERRIDE_STORAGE_KEY) === 'weak' ? 'weak' : 'inherit';
  } catch {
    return 'inherit';
  }
})();

// Dynamic runtime telemetry feedback reported by WebRTC connections & Socket RTT pings
let telemetryWeakUntil = 0;
let telemetryModerateUntil = 0;
let lastMeasuredSocketRttMs: number | null = null;
let networkListenerAttached = false;
let telemetryRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
const subscribers = new Set<(profile: EffectiveQualityProfile) => void>();

function scheduleTelemetryRecovery(): void {
  if (typeof window === 'undefined') return;
  if (telemetryRecoveryTimer) {
    clearTimeout(telemetryRecoveryTimer);
    telemetryRecoveryTimer = null;
  }
  const now = Date.now();
  const nextExpiry = Math.min(
    telemetryWeakUntil > now ? telemetryWeakUntil : Infinity,
    telemetryModerateUntil > now ? telemetryModerateUntil : Infinity
  );
  if (!Number.isFinite(nextExpiry)) return;
  const waitMs = Math.max(250, nextExpiry - now + 60);
  telemetryRecoveryTimer = setTimeout(() => {
    telemetryRecoveryTimer = null;
    const t = Date.now();
    if (t >= telemetryWeakUntil && t >= telemetryModerateUntil && lastMeasuredSocketRttMs !== null && lastMeasuredSocketRttMs >= 180) {
      lastMeasuredSocketRttMs = null;
    }
    notifyQualitySubscribers();
    if (t < telemetryWeakUntil || t < telemetryModerateUntil) {
      scheduleTelemetryRecovery();
    }
  }, waitMs);
}

export function getNetworkConnectionSnapshot(): NetworkConnectionSnapshot {
  if (typeof navigator === 'undefined') {
    return { effectiveType: 'unknown', downlinkMbps: null, rttMs: lastMeasuredSocketRttMs, saveData: false, tier: 'medium' };
  }
  const nav = navigator as NavigatorWithExtensions;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (!conn) {
    // Browsers without Network Information API (e.g., iOS Safari, Firefox): default to fast and adapt smoothly down if RTT spikes
    let tier: 'fast' | 'medium' | 'slow' = 'fast';
    if (lastMeasuredSocketRttMs !== null) {
      if (lastMeasuredSocketRttMs >= 420) tier = 'slow';
      else if (lastMeasuredSocketRttMs >= 180) tier = 'medium';
      else tier = 'fast';
    }
    return { effectiveType: 'unknown', downlinkMbps: null, rttMs: lastMeasuredSocketRttMs, saveData: false, tier };
  }

  const effectiveTypeRaw = String(conn.effectiveType || 'unknown').toLowerCase();
  const effectiveType: NetworkConnectionSnapshot['effectiveType'] =
    effectiveTypeRaw === 'slow-2g' || effectiveTypeRaw === '2g' || effectiveTypeRaw === '3g' || effectiveTypeRaw === '4g'
      ? effectiveTypeRaw
      : 'unknown';
  const downlinkMbps = typeof conn.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null;
  const connRtt = typeof conn.rtt === 'number' && Number.isFinite(conn.rtt) && conn.rtt > 0 ? conn.rtt : null;
  const rttMs = connRtt ?? lastMeasuredSocketRttMs;
  const saveData = Boolean(conn.saveData);

  let tier: 'fast' | 'medium' | 'slow' = 'fast';
  if (
    saveData ||
    effectiveType === 'slow-2g' ||
    effectiveType === '2g' ||
    (downlinkMbps !== null && downlinkMbps < 1.1) ||
    (rttMs !== null && rttMs >= 420)
  ) {
    tier = 'slow';
  } else if (
    effectiveType === '3g' ||
    (downlinkMbps !== null && downlinkMbps < 3.0) ||
    (rttMs !== null && rttMs >= 180)
  ) {
    tier = 'medium';
  }

  return { effectiveType, downlinkMbps, rttMs, saveData, tier };
}

function attachNetworkListenerOnce() {
  if (networkListenerAttached || typeof navigator === 'undefined') return;
  networkListenerAttached = true;
  const nav = navigator as NavigatorWithExtensions;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (conn && typeof conn.addEventListener === 'function') {
    conn.addEventListener('change', () => notifyQualitySubscribers());
  }
}

export function getServerChatQualitySettings(): ChatQualitySettings {
  return serverQualitySettings;
}

export function setServerChatQualitySettings(next: Partial<ChatQualitySettings> | undefined | null): ChatQualitySettings {
  serverQualitySettings = clampChatQualitySettings(next, DEFAULT_CHAT_QUALITY_SETTINGS);
  notifyQualitySubscribers();
  return serverQualitySettings;
}

export function getUserLocalWeakNetOverride(): 'inherit' | 'weak' {
  return userLocalOverride;
}

export function setUserLocalWeakNetOverride(mode: 'inherit' | 'weak'): void {
  userLocalOverride = mode === 'weak' ? 'weak' : 'inherit';
  if (typeof window !== 'undefined') {
    try {
      if (userLocalOverride === 'weak') {
        localStorage.setItem(LOCAL_OVERRIDE_STORAGE_KEY, 'weak');
      } else {
        localStorage.removeItem(LOCAL_OVERRIDE_STORAGE_KEY);
      }
    } catch {}
  }
  notifyQualitySubscribers();
}

export function reportSocketRttLatency(rttMs: number): void {
  if (!Number.isFinite(rttMs) || rttMs <= 0) return;
  const prevTier = getNetworkConnectionSnapshot().tier;
  lastMeasuredSocketRttMs = Math.round(rttMs);
  const now = Date.now();
  const prevWeak = now < telemetryWeakUntil;
  const prevMod = now < telemetryModerateUntil;

  if (rttMs >= 480) {
    telemetryWeakUntil = now + 20000;
    scheduleTelemetryRecovery();
  } else if (rttMs >= 220) {
    telemetryWeakUntil = 0;
    telemetryModerateUntil = now + 15000;
    scheduleTelemetryRecovery();
  } else if (prevWeak || prevMod) {
    telemetryWeakUntil = 0;
    telemetryModerateUntil = 0;
  }

  const nextTier = getNetworkConnectionSnapshot().tier;
  const nextWeak = Date.now() < telemetryWeakUntil;
  const nextMod = Date.now() < telemetryModerateUntil;
  if (nextTier !== prevTier || nextWeak !== prevWeak || nextMod !== prevMod) {
    notifyQualitySubscribers();
  }
}

export function reportLiveFrameBackpressure(highCongestion: boolean): void {
  if (!highCongestion) return;
  const now = Date.now();
  const prevWeak = now < telemetryWeakUntil;
  telemetryWeakUntil = now + 15000;
  scheduleTelemetryRecovery();
  if (!prevWeak) {
    notifyQualitySubscribers();
  }
}

export function reportWebRtcNetworkHealth(stats: { packetLossPct?: number | null; rttMs?: number | null }): void {
  const now = Date.now();
  const loss = typeof stats.packetLossPct === 'number' ? stats.packetLossPct : 0;
  const rtt = typeof stats.rttMs === 'number' ? stats.rttMs : 0;
  const prevWeak = now < telemetryWeakUntil;
  const prevMod = now < telemetryModerateUntil;

  if (loss >= 5 || rtt >= 420) {
    telemetryWeakUntil = now + 20000;
    scheduleTelemetryRecovery();
  } else if (loss >= 2.2 || rtt >= 220) {
    telemetryModerateUntil = now + 15000;
    scheduleTelemetryRecovery();
  }

  const nextWeak = Date.now() < telemetryWeakUntil;
  const nextMod = Date.now() < telemetryModerateUntil;
  if (nextWeak !== prevWeak || nextMod !== prevMod) {
    notifyQualitySubscribers();
  }
}

export function getEffectiveQualityProfile(): EffectiveQualityProfile {
  attachNetworkListenerOnce();
  const net = getNetworkConnectionSnapshot();
  const now = Date.now();
  const cfg = serverQualitySettings;

  let effectiveMode: 'high' | 'balanced' | 'weak' = 'balanced';
  if (userLocalOverride === 'weak' || cfg.preset === 'weak') {
    effectiveMode = 'weak';
  } else if (cfg.preset === 'high') {
    effectiveMode = cfg.autoAdaptWeakNet && (net.tier === 'slow' || now < telemetryWeakUntil) ? 'weak' : 'high';
  } else if (cfg.preset === 'balanced') {
    effectiveMode = cfg.autoAdaptWeakNet && (net.tier === 'slow' || now < telemetryWeakUntil) ? 'weak' : 'balanced';
  } else {
    // 'auto'
    if (net.tier === 'slow' || now < telemetryWeakUntil) {
      effectiveMode = 'weak';
    } else if (net.tier === 'medium' || now < telemetryModerateUntil) {
      effectiveMode = 'balanced';
    } else {
      effectiveMode = 'high';
    }
  }

  const weakRef = QUALITY_PRESET_TEMPLATES.weak;
  const balRef = QUALITY_PRESET_TEMPLATES.balanced;

  const pick = (serverVal: number, weakCap: number, highFloor?: number): number => {
    if (effectiveMode === 'weak') return Math.min(serverVal, weakCap);
    if (effectiveMode === 'high' && typeof highFloor === 'number') return Math.max(serverVal, highFloor);
    return serverVal;
  };

  const blendBalanced = (adminVal: number, balDefault: number, decimals = 0): number => {
    const next = adminVal <= balDefault ? adminVal : balDefault + (adminVal - balDefault) * 0.5;
    if (decimals > 0) return Number(next.toFixed(decimals));
    return Math.round(next);
  };

  // In explicit 'auto' preset, adapt live to network tier while always respecting admin slider bounds
  const baseCfg =
    cfg.preset === 'auto'
      ? effectiveMode === 'weak'
        ? {
            ...cfg,
            imageMaxDim: Math.min(cfg.imageMaxDim, weakRef.imageMaxDim),
            imageQuality: Math.min(cfg.imageQuality, weakRef.imageQuality),
            micAudioBitrateKbps: Math.min(cfg.micAudioBitrateKbps, weakRef.micAudioBitrateKbps),
            musicBitrateKbps: Math.min(cfg.musicBitrateKbps, weakRef.musicBitrateKbps),
            liveVideoWidth: Math.min(cfg.liveVideoWidth, weakRef.liveVideoWidth),
            liveVideoMaxFps: Math.min(cfg.liveVideoMaxFps, weakRef.liveVideoMaxFps),
            liveVideoQuality: Math.min(cfg.liveVideoQuality, weakRef.liveVideoQuality),
            privateCallAudioBitrateKbps: Math.min(cfg.privateCallAudioBitrateKbps, weakRef.privateCallAudioBitrateKbps),
            privateCallVideoMaxKbps: Math.min(cfg.privateCallVideoMaxKbps, weakRef.privateCallVideoMaxKbps),
            privateCallMaxWidth: Math.min(cfg.privateCallMaxWidth, weakRef.privateCallMaxWidth),
            privateCallMaxFps: Math.min(cfg.privateCallMaxFps, weakRef.privateCallMaxFps)
          }
        : effectiveMode === 'high'
          ? cfg
          : {
              ...cfg,
              imageMaxDim: blendBalanced(cfg.imageMaxDim, balRef.imageMaxDim),
              imageQuality: blendBalanced(cfg.imageQuality, balRef.imageQuality, 2),
              micAudioBitrateKbps: blendBalanced(cfg.micAudioBitrateKbps, balRef.micAudioBitrateKbps),
              musicBitrateKbps: blendBalanced(cfg.musicBitrateKbps, balRef.musicBitrateKbps),
              liveVideoWidth: blendBalanced(cfg.liveVideoWidth, balRef.liveVideoWidth),
              liveVideoMaxFps: blendBalanced(cfg.liveVideoMaxFps, balRef.liveVideoMaxFps),
              liveVideoQuality: blendBalanced(cfg.liveVideoQuality, balRef.liveVideoQuality, 2),
              privateCallAudioBitrateKbps: blendBalanced(cfg.privateCallAudioBitrateKbps, balRef.privateCallAudioBitrateKbps),
              privateCallVideoMaxKbps: blendBalanced(cfg.privateCallVideoMaxKbps, balRef.privateCallVideoMaxKbps),
              privateCallMaxWidth: blendBalanced(cfg.privateCallMaxWidth, balRef.privateCallMaxWidth),
              privateCallMaxFps: blendBalanced(cfg.privateCallMaxFps, balRef.privateCallMaxFps)
            }
      : cfg;

  const liveVideoWidth = pick(baseCfg.liveVideoWidth, 200);
  const liveVideoHeight = Math.round((liveVideoWidth * 3) / 4);
  const privateCallMaxWidth = pick(baseCfg.privateCallMaxWidth, 280);
  const privateCallMaxHeight = Math.round((privateCallMaxWidth * 3) / 4);

  const rawCompressionLevel = Math.round(clampNum(cfg.compressionLevel, 10, 100, 90));
  const effectiveCompressionLevel =
    userLocalOverride === 'weak' || (cfg.autoAdaptWeakNet && effectiveMode === 'weak')
      ? Math.max(rawCompressionLevel, 88)
      : rawCompressionLevel;
  const scaling = computeCompressionScaling(effectiveCompressionLevel);

  let cloudinaryQualityToken: EffectiveQualityProfile['cloudinaryQualityToken'];
  if (userLocalOverride === 'weak' || (cfg.autoAdaptWeakNet && effectiveMode === 'weak')) {
    cloudinaryQualityToken = 'q_auto:low';
  } else if (cfg.cloudinaryDeliveryMode === 'low') {
    cloudinaryQualityToken = 'q_auto:low';
  } else if (cfg.cloudinaryDeliveryMode === 'eco') {
    cloudinaryQualityToken = 'q_auto:eco';
  } else if (cfg.cloudinaryDeliveryMode === 'best') {
    cloudinaryQualityToken = 'q_auto:best';
  } else if (cfg.cloudinaryDeliveryMode === 'good') {
    cloudinaryQualityToken = 'q_auto:good';
  } else {
    // 'auto': combine compressionLevel slider with live network tier
    cloudinaryQualityToken =
      effectiveMode === 'weak'
        ? 'q_auto:low'
        : effectiveMode === 'balanced' && effectiveCompressionLevel < 55
          ? 'q_auto:eco'
          : scaling.suggestedCloudinaryMode === 'auto'
            ? 'q_auto:low'
            : (`q_auto:${scaling.suggestedCloudinaryMode}` as EffectiveQualityProfile['cloudinaryQualityToken']);
  }

  const videoMaxWidth = Math.max(320, Math.min(1080, Math.round(480 * scaling.widthScale)));
  const videoQualityToken: EffectiveQualityProfile['videoQualityToken'] =
    cloudinaryQualityToken === 'q_auto:low'
      ? 'q_auto:low'
      : cloudinaryQualityToken === 'q_auto:eco'
        ? 'q_auto:eco'
        : 'q_auto:good';
  const fullImageMaxWidth = Math.max(600, Math.min(1800, Math.round(840 * scaling.widthScale)));
  const fullImageQualityToken: EffectiveQualityProfile['fullImageQualityToken'] =
    cloudinaryQualityToken === 'q_auto:low'
      ? (effectiveCompressionLevel >= 92 ? 'q_auto:low' : 'q_auto:eco')
      : cloudinaryQualityToken;
  const videoThumbWidth = Math.max(160, Math.min(480, Math.round(220 * scaling.widthScale)));

  const cloudinaryBaseDim = pick(baseCfg.imageMaxDim, 420);
  return {
    effectiveMode,
    preset: cfg.preset,
    network: net,
    userLocalOverride,
    compressionLevel: effectiveCompressionLevel,
    compressionByteScale: scaling.byteScale,
    compressionWidthScale: scaling.widthScale,
    imageMaxDim: pick(baseCfg.imageMaxDim, 540),
    imageQuality: Number(pick(baseCfg.imageQuality, 0.44).toFixed(2)),
    cloudinaryQualityToken,
    cloudinaryImageMaxWidth: Math.max(
      320,
      Math.min(1440, Math.round(cloudinaryBaseDim * (effectiveMode === 'weak' ? 0.72 : 0.8125)))
    ),
    cloudinaryAvatarMaxWidth: Math.max(36, Math.min(96, Math.round(56 * scaling.widthScale))),
    videoMaxWidth,
    videoQualityToken,
    fullImageMaxWidth,
    fullImageQualityToken,
    videoThumbWidth,
    micAudioBitrateKbps: pick(baseCfg.micAudioBitrateKbps, 20),
    musicBitrateKbps: pick(baseCfg.musicBitrateKbps, 24),
    pcmFallbackSampleRate: effectiveMode === 'weak' ? 11025 : 16000,
    pcmFallbackChunkMs: effectiveMode === 'weak' ? 280 : 240,
    liveVideoWidth,
    liveVideoHeight,
    liveVideoMaxFps: pick(baseCfg.liveVideoMaxFps, 3),
    liveVideoQuality: Number(pick(baseCfg.liveVideoQuality, 0.36).toFixed(2)),
    privateCallAudioBitrateKbps: pick(baseCfg.privateCallAudioBitrateKbps, 16),
    privateCallVideoMaxKbps: pick(baseCfg.privateCallVideoMaxKbps, 140),
    privateCallMaxWidth,
    privateCallMaxHeight,
    privateCallMaxFps: pick(baseCfg.privateCallMaxFps, 10)
  };
}

export function subscribeQualityProfile(cb: (profile: EffectiveQualityProfile) => void): () => void {
  attachNetworkListenerOnce();
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

export function notifyQualitySubscribers(): void {
  const profile = getEffectiveQualityProfile();
  subscribers.forEach((cb) => {
    try {
      cb(profile);
    } catch {}
  });
}
