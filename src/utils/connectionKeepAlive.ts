/**
 * Persistent WebSocket & Background Keep-Alive Engine (Native App Grade)
 * ---------------------------------------------------------------------
 * Guarantees continuous Socket.IO connectivity when:
 * 1. Screen is locked / phone goes to sleep
 * 2. User switches to other apps (WhatsApp, calls, etc.)
 * 3. Uploading large videos (via dedicated HTTP binary pipeline)
 *
 * Strategy:
 * - Dual-layer Hidden MediaStream (AudioContext -> MediaStreamAudioDestinationNode -> <audio>)
 *   with 60s silent PCM WAV fallback, integrated cleanly with UnifiedMediaSessionManager
 * - Dedicated Background Web Worker Heartbeat (unthrottled OS thread)
 * - Zombie-Socket Pong Watchdog (detects silent half-open mobile carrier TCP drops within ~18s)
 * - Smart Presence Lifecycle (green -> yellow after 2 mins in background, real-time events uninterrupted)
 */

import { Socket } from 'socket.io-client';
import { mediaSessionManager } from './mediaSessionManager';
import {
  handoffToServiceWorkerBackground,
  pingServiceWorkerKeepAlive,
  updateServiceWorkerPresence
} from './serviceWorkerKeepAlive';
import {
  compressImageToFile,
  formatMediaByteSize,
  getDirectClientMaxBytes,
  getPurposeMaxBytes,
  isAnimatedWebpFile,
  type ImageUploadCompressionOptions
} from './mediaCompressor';
import type {
  MediaElementWithPlaysInline,
  NavigatorWithExtensions,
  WakeLockSentinelLike
} from '../types/domExtensions';

const KEEPALIVE_MEDIA_ID = 'chat-keepalive';
const SILENT_AUDIO_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

let silentAudioEl: HTMLAudioElement | null = null;
let streamAudioEl: HTMLAudioElement | null = null;
let mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
let silentOscillator: OscillatorNode | null = null;
let silentGainNode: GainNode | null = null;

let wakeLockSentinel: WakeLockSentinelLike | null = null;
let heartbeatWorker: Worker | null = null;
let fallbackTimer: ReturnType<typeof setInterval> | null = null;
let hiddenPingTimer: ReturnType<typeof setInterval> | null = null;
let webLockAbortController: AbortController | null = null;
let activeSocket: Socket | null = null;
let cachedSilentBlobUrl: string | null = null;
let cachedKeepAliveUrl = '/api/keepalive';

export type KeepAliveStopReason = 'user-toggle' | 'notification-stop' | 'session-end';

let isKeepAliveActive = false;
let isManuallyPaused = false;
let isTransientFocusPaused = false;
let isYouTubeBgStreamActive = false;
let isAppHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;
let lastServerActivityAt = Date.now();
let lastZombieReconnectAt = 0;
let zombieProbeSentAt = 0;
let lastTickAt = Date.now();
let lastForcedPingAt = 0;
let bfCachePausedSocket = false;
const bfCacheListeners = new Set<{ onHide?: () => void; onShow?: () => void }>();

export function registerBfCacheCallbacks(callbacks: { onHide?: () => void; onShow?: () => void }): () => void {
  bfCacheListeners.add(callbacks);
  return () => {
    bfCacheListeners.delete(callbacks);
  };
}

const keepAliveUiListeners = new Set<
  (state: { enabled: boolean; playing: boolean; reason?: KeepAliveStopReason }) => void
>();

export function subscribeKeepAliveUiState(
  listener: (state: { enabled: boolean; playing: boolean; reason?: KeepAliveStopReason }) => void
): () => void {
  keepAliveUiListeners.add(listener);
  return () => {
    keepAliveUiListeners.delete(listener);
  };
}

function emitKeepAliveUiState(reason?: KeepAliveStopReason): void {
  const snapshot = {
    enabled: isKeepAliveActive,
    playing: isKeepAliveActive && !isManuallyPaused && !isTransientFocusPaused && isKeepAliveAudioPlaying(),
    reason
  };
  keepAliveUiListeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {}
  });
}

export function isKeepAliveManuallyPaused(): boolean {
  return isManuallyPaused;
}

const VISIBLE_HEARTBEAT_INTERVAL_MS = 25000;
const HIDDEN_HEARTBEAT_INTERVAL_MS = 22000;
const MIN_FORCED_PING_GAP_MS = 20000;

export interface MediaSessionInfo {
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
}

let currentMediaInfo: MediaSessionInfo = {
  title: 'شات حسان برو الصوتي | للجوال',
  artist: 'اتصال مباشر ونشط في الخلفية 🟢 • انقر للعودة',
  album:
    typeof window !== 'undefined' ? window.location.hostname || 'chathassan2031' : 'chathassan2031',
  artworkUrl: '/pwa-192x192.png'
};

function canPlayKeepAliveCarrierNow(): boolean {
  if (!isKeepAliveActive || isManuallyPaused || isTransientFocusPaused) return false;
  if (mediaSessionManager.isCallModeActive()) return false;
  const activeKind = mediaSessionManager.getActiveMediaKind();
  return !activeKind || activeKind === 'keepalive';
}

/**
 * Generates a valid 30-second seamless PCM WAV audio Blob URL at 8000Hz
 * (exact 1/6 integer ratio of 48kHz hardware mixers and 540 full 18Hz cycles = zero loop click).
 */
function getOrCreateSilentWavBlobUrl(): string {
  if (cachedSilentBlobUrl) return cachedSilentBlobUrl;
  try {
    const sampleRate = 8000;
    const durationSeconds = 30;
    const numChannels = 1;
    const bytesPerSample = 2;
    const totalSamples = sampleRate * durationSeconds;
    const dataSize = totalSamples * bytesPerSample;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    view.setUint8(0, 0x52); view.setUint8(1, 0x49); view.setUint8(2, 0x46); view.setUint8(3, 0x46);
    view.setUint32(4, 36 + dataSize, true);
    view.setUint8(8, 0x57); view.setUint8(9, 0x41); view.setUint8(10, 0x56); view.setUint8(11, 0x45);
    view.setUint8(12, 0x66); view.setUint8(13, 0x6d); view.setUint8(14, 0x74); view.setUint8(15, 0x20);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
    view.setUint16(32, numChannels * bytesPerSample, true);
    view.setUint16(34, 16, true);
    view.setUint8(36, 0x64); view.setUint8(37, 0x61); view.setUint8(38, 0x74); view.setUint8(39, 0x61);
    view.setUint32(40, dataSize, true);

    // Write an inaudible 18Hz sub-bass sine wave (peak +/-36 out of 32767) with volume 0.04
    // so post-mixer PCM energy stays strictly non-zero while avoiding audible speaker noise or battery overhead.
    for (let i = 0; i < totalSamples; i++) {
      const sample = Math.round(Math.sin((2 * Math.PI * 18 * i) / sampleRate) * 36);
      view.setInt16(44 + i * 2, sample, true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    cachedSilentBlobUrl = URL.createObjectURL(blob);
    return cachedSilentBlobUrl;
  } catch {
    return SILENT_AUDIO_URI;
  }
}

let gestureRevivalAttached = false;
function attachPersistentGestureRevival(): void {
  if (gestureRevivalAttached || typeof window === 'undefined') return;
  gestureRevivalAttached = true;

  const reviveOnGesture = () => {
    if (!canPlayKeepAliveCarrierNow()) return;
    const ctx = mediaSessionManager.ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!isKeepAliveAudioPlaying()) {
      playUnderlyingKeepAliveElements();
    }
  };

  window.addEventListener('pointerdown', reviveOnGesture, { passive: true });
  window.addEventListener('touchstart', reviveOnGesture, { passive: true });
  window.addEventListener('keydown', reviveOnGesture, { passive: true });
}

/**
 * Starts the Hidden MediaStream (AudioContext -> MediaStreamDestination -> <audio>)
 * so mobile OSes maintain an active background media pipeline & detect phone call interruptions.
 */
function ensureHiddenMediaStreamStarted(): boolean {
  try {
    const ctx = mediaSessionManager.ensureAudioContext();
    if (!ctx || typeof ctx.createMediaStreamDestination !== 'function') {
      return false;
    }

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    if (!mediaStreamDest) {
      mediaStreamDest = ctx.createMediaStreamDestination();
      silentOscillator = ctx.createOscillator();
      silentGainNode = ctx.createGain();
      silentOscillator.type = 'sine';
      silentOscillator.frequency.value = 20; // Sub-audible 20Hz carrier
      silentGainNode.gain.value = 0.004; // Inaudible (-48dB before volume), post-volume ~ -70dB non-zero PCM
      silentOscillator.connect(silentGainNode);
      silentGainNode.connect(mediaStreamDest);
      silentOscillator.start();
    }

    if (!streamAudioEl) {
      streamAudioEl = document.createElement('audio');
      streamAudioEl.setAttribute('playsinline', 'true');
      streamAudioEl.setAttribute('webkit-playsinline', 'true');
      streamAudioEl.loop = true;
      streamAudioEl.volume = 0.04;
      streamAudioEl.srcObject = mediaStreamDest.stream;

      streamAudioEl.addEventListener('playing', () => {
        emitKeepAliveUiState();
      });

      streamAudioEl.addEventListener('pause', () => {
        emitKeepAliveUiState();
        if (!isKeepAliveActive || isManuallyPaused || isTransientFocusPaused) return;
        const activeKind = mediaSessionManager.getActiveMediaKind();
        if (activeKind === 'keepalive' || activeKind === 'wall-youtube') {
          mediaSessionManager.notifyUnexpectedElementPause(
            activeKind === 'keepalive' ? KEEPALIVE_MEDIA_ID : mediaSessionManager.getActiveMediaId() || KEEPALIVE_MEDIA_ID
          );
        }
      });
    }

    if (streamAudioEl.paused) {
      streamAudioEl.play().then(() => emitKeepAliveUiState()).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

function ensureSilentWavElementStarted(): boolean {
  try {
    const blobUrl = getOrCreateSilentWavBlobUrl();
    if (!silentAudioEl) {
      silentAudioEl = new Audio(blobUrl);
      silentAudioEl.loop = true;
      silentAudioEl.volume = 0.04;
      (silentAudioEl as MediaElementWithPlaysInline).playsInline = true;
      silentAudioEl.setAttribute('playsinline', 'true');
      silentAudioEl.setAttribute('webkit-playsinline', 'true');
      silentAudioEl.setAttribute('x-webkit-airplay', 'allow');

      silentAudioEl.addEventListener('ended', () => {
        if (isKeepAliveActive && !isManuallyPaused) {
          silentAudioEl?.play().catch(() => {});
        }
      });

      silentAudioEl.addEventListener('playing', () => {
        emitKeepAliveUiState();
      });

      silentAudioEl.addEventListener('pause', () => {
        emitKeepAliveUiState();
        if (!isKeepAliveActive || isManuallyPaused || isTransientFocusPaused) return;
        if (mediaSessionManager.getActiveMediaKind() === 'keepalive') {
          mediaSessionManager.notifyUnexpectedElementPause(KEEPALIVE_MEDIA_ID);
        }
      });
    } else if (silentAudioEl.src !== blobUrl) {
      silentAudioEl.src = blobUrl;
    }

    if (silentAudioEl.paused) {
      silentAudioEl.play().then(() => emitKeepAliveUiState()).catch(() => {
        const playOnGesture = () => {
          mediaSessionManager.ensureAudioContext();
          if (canPlayKeepAliveCarrierNow() || isYouTubeBgStreamActive) {
            silentAudioEl?.play().then(() => emitKeepAliveUiState()).catch(() => {});
          }
          window.removeEventListener('click', playOnGesture);
          window.removeEventListener('touchstart', playOnGesture);
          window.removeEventListener('pointerdown', playOnGesture);
        };
        window.addEventListener('click', playOnGesture, { once: true, passive: true });
        window.addEventListener('touchstart', playOnGesture, { once: true, passive: true });
        window.addEventListener('pointerdown', playOnGesture, { once: true, passive: true });
      });
    }
    return true;
  } catch {
    return false;
  }
}

function playUnderlyingKeepAliveElements(): void {
  if (mediaSessionManager.isCallModeActive()) return;
  const activeKind = mediaSessionManager.getActiveMediaKind();
  if (activeKind && activeKind !== 'keepalive' && !isYouTubeBgStreamActive) {
    return;
  }
  // Prefer hardware-backed HTML5 WAV element so Android screen-lock suspension of WebAudio
  // never kills the keep-alive carrier; initialize AudioContext once user activation has occurred.
  const navWithActivation =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } })
      : null;
  if (!navWithActivation?.userActivation || navWithActivation.userActivation.hasBeenActive) {
    mediaSessionManager.ensureAudioContext();
  }
  const startedWav = ensureSilentWavElementStarted();
  if (startedWav) {
    if (streamAudioEl && !streamAudioEl.paused && !isYouTubeBgStreamActive) {
      try { streamAudioEl.pause(); } catch {}
    }
    return;
  }
  ensureHiddenMediaStreamStarted();
}

function pauseUnderlyingKeepAliveElements(): void {
  if (silentAudioEl && !silentAudioEl.paused) {
    try {
      silentAudioEl.pause();
    } catch {}
  }
  if (streamAudioEl && !streamAudioEl.paused) {
    try {
      streamAudioEl.pause();
    } catch {}
  }
}

/**
 * 1. Request Screen WakeLock to prevent automatic screen sleeping while visible
 */
export async function requestScreenWakeLock(): Promise<boolean> {
  const extNav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithExtensions) : null;
  if (extNav?.wakeLock) {
    try {
      if (wakeLockSentinel) return true;
      wakeLockSentinel = await extNav.wakeLock.request('screen');
      wakeLockSentinel.addEventListener?.('release', () => {
        wakeLockSentinel = null;
      });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Update Keep-Alive MediaSession metadata without overriding higher-priority media
 * (such as an active Wall Video, YouTube clip, or Voice Note).
 */
export function updateMediaSessionMetadata(info?: Partial<MediaSessionInfo>): void {
  if (info) {
    currentMediaInfo = { ...currentMediaInfo, ...info };
  }
  const siteHost =
    typeof window !== 'undefined' ? window.location.hostname || 'chathassan2031' : 'chathassan2031';

  const title = currentMediaInfo.title || 'شات حسان برو الصوتي | للجوال';
  const artist = currentMediaInfo.artist || 'اتصال مباشر ونشط في الخلفية 🟢 • انقر للعودة';
  const album = currentMediaInfo.album || siteHost;
  const artworkUrl = currentMediaInfo.artworkUrl || '/pwa-192x192.png';

  if (isKeepAliveActive) {
    mediaSessionManager.setKeepAliveDescriptor({
      id: KEEPALIVE_MEDIA_ID,
      kind: 'keepalive',
      title,
      artist,
      album,
      artworkUrl,
      playbackRate: 1,
      isPlaying: !isManuallyPaused,
      onPlay: () => {
        isManuallyPaused = false;
        isTransientFocusPaused = false;
        playUnderlyingKeepAliveElements();
        emitKeepAliveUiState();
      },
      onPause: () => {
        isManuallyPaused = true;
        isTransientFocusPaused = false;
        pauseUnderlyingKeepAliveElements();
        emitKeepAliveUiState();
      },
      onStop: () => {
        stopSilentAudioKeepAlive('notification-stop');
      },
      onInterruptPause: () => {
        isTransientFocusPaused = true;
        pauseUnderlyingKeepAliveElements();
        emitKeepAliveUiState();
      },
      onInterruptResume: () => {
        isTransientFocusPaused = false;
        if (isKeepAliveActive && !isManuallyPaused) {
          playUnderlyingKeepAliveElements();
        }
        emitKeepAliveUiState();
      }
    });
  }
}

export function unlockKeepAliveAudioOnGesture(info?: Partial<MediaSessionInfo>): void {
  try {
    attachPersistentGestureRevival();
    isKeepAliveActive = true;
    isManuallyPaused = false;
    const activeKind = mediaSessionManager.getActiveMediaKind();
    const blockedByHigherFocus =
      mediaSessionManager.isCallModeActive() || (Boolean(activeKind) && activeKind !== 'keepalive');
    isTransientFocusPaused = blockedByHigherFocus;
    if (info) {
      currentMediaInfo = { ...currentMediaInfo, ...info };
    }
    updateMediaSessionMetadata();
    if (!blockedByHigherFocus) {
      const ctx = mediaSessionManager.ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      playUnderlyingKeepAliveElements();
    }
    emitKeepAliveUiState();
  } catch {}
}

/**
 * 2. Start Persistent Background Keep-Alive Audio/MediaStream Loop
 * Keeps WebSocket un-throttled in mobile background while cleanly yielding
 * to phone calls, Mic, Wall Videos, and Voice Notes via UnifiedMediaSessionManager.
 */
export function startSilentAudioKeepAlive(info?: Partial<MediaSessionInfo>): void {
  try {
    attachPersistentGestureRevival();
    isKeepAliveActive = true;
    isManuallyPaused = false;
    const activeKind = mediaSessionManager.getActiveMediaKind();
    const blockedByHigherFocus =
      mediaSessionManager.isCallModeActive() || (Boolean(activeKind) && activeKind !== 'keepalive');
    isTransientFocusPaused = blockedByHigherFocus;
    if (info) {
      currentMediaInfo = { ...currentMediaInfo, ...info };
    }
    updateMediaSessionMetadata();
    if (!blockedByHigherFocus) {
      playUnderlyingKeepAliveElements();
    }
    emitKeepAliveUiState();
  } catch {}
}

/**
 * Ensures a hidden silent stream/WAV carrier stays running underneath a cross-origin
 * YouTube iframe without altering Keep-Alive enablement or pause preference.
 */
export function ensureBackgroundStreamForYouTube(): void {
  isYouTubeBgStreamActive = true;
  if (!ensureSilentWavElementStarted()) {
    ensureHiddenMediaStreamStarted();
  }
}

export function stopBackgroundStreamForYouTube(): void {
  isYouTubeBgStreamActive = false;
  if (!isKeepAliveActive || isManuallyPaused || isTransientFocusPaused) {
    pauseUnderlyingKeepAliveElements();
  }
}

export function pauseKeepAliveAudio(manual = false): void {
  if (manual) {
    isManuallyPaused = true;
    isTransientFocusPaused = false;
    pauseUnderlyingKeepAliveElements();
    mediaSessionManager.updateMediaState(KEEPALIVE_MEDIA_ID, { isPlaying: false });
    emitKeepAliveUiState();
    return;
  }
  // Transient audio-focus yield (Voice Note, Wall Video, Live Broadcast, Private Call):
  // Pause underlying <audio> elements WITHOUT overwriting keepAliveDescriptor.isPlaying = false,
  // so MediaSessionManager automatically resumes Keep-Alive when that clip/call ends.
  isTransientFocusPaused = true;
  pauseUnderlyingKeepAliveElements();
  emitKeepAliveUiState();
}

export function resumeKeepAliveAudio(manual = false): void {
  if (!isKeepAliveActive) {
    if (manual) {
      startSilentAudioKeepAlive();
    }
    return;
  }
  if (isManuallyPaused && !manual) {
    return;
  }
  const activeKind = mediaSessionManager.getActiveMediaKind();
  const blockedByHigherFocus =
    mediaSessionManager.isCallModeActive() || (Boolean(activeKind) && activeKind !== 'keepalive');
  isManuallyPaused = false;
  isTransientFocusPaused = blockedByHigherFocus;
  if (!blockedByHigherFocus) {
    playUnderlyingKeepAliveElements();
    mediaSessionManager.updateMediaState(KEEPALIVE_MEDIA_ID, { isPlaying: true });
  }
  emitKeepAliveUiState();
}

export function isKeepAliveAudioPlaying(): boolean {
  return (
    (!!streamAudioEl && !streamAudioEl.paused) ||
    (!!silentAudioEl && !silentAudioEl.paused)
  );
}

export function stopSilentAudioKeepAlive(reason: KeepAliveStopReason = 'session-end'): void {
  isKeepAliveActive = false;
  isManuallyPaused = false;
  isTransientFocusPaused = false;
  isYouTubeBgStreamActive = false;
  mediaSessionManager.setKeepAliveDescriptor(null);
  emitKeepAliveUiState(reason);

  if (silentAudioEl) {
    try {
      silentAudioEl.pause();
      silentAudioEl.src = '';
    } catch {}
    silentAudioEl = null;
  }

  if (streamAudioEl) {
    try {
      streamAudioEl.pause();
      streamAudioEl.srcObject = null;
    } catch {}
    streamAudioEl = null;
  }

  if (silentOscillator) {
    try {
      silentOscillator.stop();
      silentOscillator.disconnect();
    } catch {}
    silentOscillator = null;
  }

  if (silentGainNode) {
    try {
      silentGainNode.disconnect();
    } catch {}
    silentGainNode = null;
  }
  if (cachedSilentBlobUrl) {
    try {
      URL.revokeObjectURL(cachedSilentBlobUrl);
    } catch {}
    cachedSilentBlobUrl = null;
  }
  mediaStreamDest = null;
}

export let PRESENCE_AWAY_DELAY_MS = 2 * 60 * 1000;
export function setPresenceAwayDelayMs(ms: number): void {
  if (typeof ms === 'number' && ms >= 5000) {
    PRESENCE_AWAY_DELAY_MS = ms;
  }
}
export function getPresenceAwayDelayMs(): number {
  return PRESENCE_AWAY_DELAY_MS;
}

let persistOnlineInBackground = true;
export function setPersistOnlineInBackground(enabled: boolean): void {
  persistOnlineInBackground = enabled;
  updateServiceWorkerPresence({ keepOnline: enabled });
  if (enabled && activeSocket?.connected && typeof document !== 'undefined' && document.hidden) {
    activeSocket.emit('userPresenceChange', { state: 'online' });
  }
}
export function isPersistOnlineInBackground(): boolean {
  return persistOnlineInBackground;
}

let backgroundStartTime: number | null = null;
let hasEmittedAway = false;
let awayTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Call whenever any Socket.IO packet/pong arrives from the server so the
 * Zombie-Socket Watchdog knows the TCP connection is genuinely alive.
 */
export function notifySocketActivity(): void {
  lastServerActivityAt = Date.now();
  zombieProbeSentAt = 0;
}

function getKeepAliveUrl(): string {
  const apiBase = ((import.meta.env.VITE_SERVER_URL as string) || '').replace(/\/$/, '');
  cachedKeepAliveUrl = apiBase
    ? `${apiBase}/api/keepalive`
    : typeof window !== 'undefined'
    ? `${window.location.origin}/api/keepalive`
    : '/api/keepalive';
  return cachedKeepAliveUrl;
}

function acquireBackgroundWebLock(): void {
  const extNav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithExtensions) : null;
  if (!extNav?.locks || webLockAbortController) return;
  try {
    const controller = new AbortController();
    webLockAbortController = controller;
    (extNav.locks as {
      request: <T>(
        name: string,
        options: { mode?: 'exclusive' | 'shared'; signal?: AbortSignal },
        callback: (lock: unknown) => Promise<T> | T
      ) => Promise<T>;
    })
      .request(
        'chathassan_bg_keepalive',
        { mode: 'exclusive', signal: controller.signal },
        () =>
          new Promise<void>((resolve) => {
            controller.signal.addEventListener('abort', () => resolve(), { once: true });
          })
      )
      .catch(() => {
        if (webLockAbortController === controller) {
          webLockAbortController = null;
        }
      });
  } catch {
    webLockAbortController = null;
  }
}

function releaseBackgroundWebLock(): void {
  if (webLockAbortController) {
    try {
      webLockAbortController.abort();
    } catch {}
    webLockAbortController = null;
  }
}

/**
 * Forces a Socket.IO keepAlivePing immediately (with optional deduplication floor)
 * and reinforces audio/media background pipelines so aggressive mobile OSes keep the socket alive.
 */
export function forceSocketPing(
  source: 'worker' | 'hidden-timer' | 'visibility' | 'freeze' | 'foreground' = 'worker',
  bypassThrottle = false
): boolean {
  if (!activeSocket) return false;
  const now = Date.now();
  if (!bypassThrottle && now - lastForcedPingAt < MIN_FORCED_PING_GAP_MS) {
    return false;
  }
  lastForcedPingAt = now;
  isAppHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : isAppHidden;

  if (activeSocket.connected) {
    activeSocket.emit('keepAlivePing', {
      timestamp: now,
      background: isAppHidden,
      keepOnline: persistOnlineInBackground,
      visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
      source
    });
  } else if (activeSocket.disconnected && !bfCachePausedSocket) {
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      activeSocket.connect();
    }
  }

  // Keep Service Worker warm & send /api/presence-heartbeat only when hidden, disconnected, or explicitly forced
  if (isAppHidden || !activeSocket.connected || bypassThrottle) {
    pingServiceWorkerKeepAlive(Boolean(activeSocket.connected), source, bypassThrottle);
  }

  if (canPlayKeepAliveCarrierNow() && !isKeepAliveAudioPlaying()) {
    if (!isAppHidden) {
      const ctx = mediaSessionManager.ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    }
    playUnderlyingKeepAliveElements();
  }

  return true;
}

function startHiddenPingLoop(): void {
  isAppHidden = true;
  acquireBackgroundWebLock();
  handoffToServiceWorkerBackground('background', Boolean(activeSocket?.connected));
  if (heartbeatWorker) {
    try {
      heartbeatWorker.postMessage({ type: 'visibility', hidden: true });
    } catch {}
  }

  forceSocketPing('visibility', true);

  if (hiddenPingTimer) return;
  hiddenPingTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
      stopHiddenPingLoop();
      return;
    }
    // Act strictly as a safety fallback if the Web Worker missed a tick; prevents double-burst pings
    if (Date.now() - lastForcedPingAt >= HIDDEN_HEARTBEAT_INTERVAL_MS + 3000) {
      forceSocketPing('hidden-timer', false);
    }
  }, HIDDEN_HEARTBEAT_INTERVAL_MS);
}

function stopHiddenPingLoop(): void {
  isAppHidden = false;
  releaseBackgroundWebLock();
  if (hiddenPingTimer) {
    clearInterval(hiddenPingTimer);
    hiddenPingTimer = null;
  }
  if (heartbeatWorker) {
    try {
      heartbeatWorker.postMessage({ type: 'visibility', hidden: false });
    } catch {}
  }
}

/**
 * 3. Background Web Worker Heartbeat + Hidden-State 10s Ping + Zombie-Socket Watchdog
 * Runs on an independent OS thread so mobile browsers don't throttle it.
 */
export function startHeartbeatWorker(socket: Socket): void {
  activeSocket = socket;
  lastServerActivityAt = Date.now();
  lastTickAt = Date.now();
  zombieProbeSentAt = 0;
  const keepAliveUrl = getKeepAliveUrl();
  isAppHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false;

  if (isAppHidden) {
    startHiddenPingLoop();
  }

  if (heartbeatWorker) return;

  const workerCode = `
    let timer = null;
    let tickCount = 0;
    let keepAliveUrl = '/api/keepalive';
    let isHidden = false;
    let visibleMs = ${VISIBLE_HEARTBEAT_INTERVAL_MS};
    let hiddenMs = ${HIDDEN_HEARTBEAT_INTERVAL_MS};

    function sendKeepAliveHttp() {
      try {
        fetch(keepAliveUrl, { method: 'GET', cache: 'no-store', keepalive: true }).catch(function(){});
      } catch(e){}
    }

    function scheduleTimer() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      const intervalMs = isHidden ? hiddenMs : visibleMs;
      timer = setInterval(function() {
        tickCount++;
        self.postMessage({ type: 'tick', hidden: isHidden });
        if (isHidden) {
          sendKeepAliveHttp();
        }
      }, intervalMs);
    }

    self.onmessage = function(e) {
      const data = e.data;
      if (data === 'start' || (data && data.type === 'start')) {
        if (data && data.url) keepAliveUrl = data.url;
        if (data && typeof data.hidden === 'boolean') isHidden = data.hidden;
        scheduleTimer();
        if (isHidden) {
          self.postMessage({ type: 'tick', hidden: true });
          sendKeepAliveHttp();
        }
      } else if (data && data.type === 'visibility') {
        const nextHidden = Boolean(data.hidden);
        if (nextHidden !== isHidden) {
          isHidden = nextHidden;
          scheduleTimer();
          if (isHidden) {
            self.postMessage({ type: 'tick', hidden: true });
            sendKeepAliveHttp();
          }
        }
      } else if (data === 'stop' || (data && data.type === 'stop')) {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      }
    };
  `;

  const runTick = () => {
    if (!activeSocket) return;
    const now = Date.now();
    const tickGap = now - lastTickAt;
    lastTickAt = now;
    isAppHidden = typeof document !== 'undefined' ? document.visibilityState === 'hidden' : isAppHidden;

    if (activeSocket.connected) {
      // Skip redundant visible keepAlivePing if any server traffic arrived within VISIBLE_HEARTBEAT_INTERVAL_MS
      if (isAppHidden || now - lastServerActivityAt >= VISIBLE_HEARTBEAT_INTERVAL_MS) {
        forceSocketPing('worker', isAppHidden);
      }

      // Conservative Zombie-Socket Watchdog:
      // Only recycle an apparently-connected socket if it has had ZERO server traffic
      // for >65s AND fails an explicit probe across >15s while the browser is online.
      // Never kill a socket immediately after OS background timer sleep (tickGap > 28s).
      if (tickGap > 28000) {
        zombieProbeSentAt = now;
        forceSocketPing('worker', true);
      } else if (now - lastServerActivityAt > 65000) {
        if (zombieProbeSentAt === 0) {
          zombieProbeSentAt = now;
          forceSocketPing('worker', true);
        } else if (
          now - zombieProbeSentAt > 15000 &&
          lastServerActivityAt < zombieProbeSentAt &&
          now - lastZombieReconnectAt > 25000 &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          lastZombieReconnectAt = now;
          zombieProbeSentAt = 0;
          try {
            activeSocket.disconnect();
            activeSocket.connect();
          } catch {}
        }
      }
    } else if (activeSocket.disconnected) {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        activeSocket.connect();
      }
    }

    // Maintain 'online' in background when persistOnlineInBackground is enabled;
    // only transition to 'away' (yellow) if background 'online' persistence is explicitly disabled.
    if (
      !persistOnlineInBackground &&
      typeof document !== 'undefined' &&
      document.hidden &&
      backgroundStartTime !== null &&
      !hasEmittedAway
    ) {
      const elapsed = now - backgroundStartTime;
      if (elapsed >= PRESENCE_AWAY_DELAY_MS) {
        hasEmittedAway = true;
        if (activeSocket.connected) {
          activeSocket.emit('userPresenceChange', { state: 'away' });
        }
      }
    }
  };

  try {
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    heartbeatWorker = new Worker(blobUrl);
    URL.revokeObjectURL(blobUrl);

    heartbeatWorker.onmessage = (e) => {
      if (e.data === 'tick' || e.data?.type === 'tick') {
        runTick();
      }
    };
    heartbeatWorker.postMessage({ type: 'start', url: keepAliveUrl, hidden: isAppHidden });
  } catch {
    if (fallbackTimer) clearInterval(fallbackTimer);
    fallbackTimer = setInterval(runTick, HIDDEN_HEARTBEAT_INTERVAL_MS);
  }
}

export function stopHeartbeatWorker(): void {
  stopHiddenPingLoop();
  if (heartbeatWorker) {
    try {
      heartbeatWorker.postMessage({ type: 'stop' });
      heartbeatWorker.terminate();
    } catch {}
    heartbeatWorker = null;
  }
  if (fallbackTimer) {
    clearInterval(fallbackTimer);
    fallbackTimer = null;
  }
}

/**
 * 4. Visibility & Screen Unlock Handlers
 * - Keeps WebSocket live & receiving real-time events in background.
 * - Marks presence green -> yellow after PRESENCE_AWAY_DELAY_MS, and back to green immediately on return.
 * - Avoids redundant history reloads if socket never disconnected.
 */
export function setupVisibilityResync(
  socket: Socket,
  onWake?: (wasDisconnected: boolean, elapsedBgSeconds: number) => void
): () => void {
  activeSocket = socket;
  let lastWakeSyncAt = 0;
  let hadDisconnectInBg = false;

  const onSocketDisconnect = () => {
    hadDisconnectInBg = true;
  };
  socket.on('disconnect', onSocketDisconnect);

  let wakeVerifyTimer: ReturnType<typeof setTimeout> | null = null;
  let stallReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const triggerOnlineForeground = () => {
    stopHiddenPingLoop();

    if (awayTimer) {
      clearTimeout(awayTimer);
      awayTimer = null;
    }
    const elapsedBgSeconds =
      backgroundStartTime !== null
        ? Math.max(0, Math.floor((Date.now() - backgroundStartTime) / 1000))
        : 0;
    backgroundStartTime = null;
    hasEmittedAway = false;

    requestScreenWakeLock().catch(() => {});

    // Keep keep-alive audio context healthy upon foreground return (only if Mic/Calls/higher-priority media aren't active)
    if (canPlayKeepAliveCarrierNow()) {
      const ctx = mediaSessionManager.ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (!isKeepAliveAudioPlaying()) {
        playUnderlyingKeepAliveElements();
      }
    }

    if (activeSocket) {
      const wasDisconnected = !activeSocket.connected || hadDisconnectInBg;
      hadDisconnectInBg = false;

      if (!activeSocket.connected) {
        if (activeSocket.disconnected) {
          activeSocket.connect();
        }
        // If reconnect attempt is stalled on a dead mobile handshake, recycle cleanly after 4s
        if (stallReconnectTimer) clearTimeout(stallReconnectTimer);
        stallReconnectTimer = setTimeout(() => {
          stallReconnectTimer = null;
          if (
            activeSocket &&
            !activeSocket.connected &&
            (typeof navigator === 'undefined' || navigator.onLine !== false)
          ) {
            try {
              activeSocket.disconnect();
              activeSocket.connect();
            } catch {}
          }
        }, 4000);
      } else {
        const nowTs = Date.now();
        lastTickAt = nowTs;
        forceSocketPing('foreground', true);
        activeSocket.emit('userPresenceChange', { state: 'online' });

        // Conservative two-stage half-open TCP probe upon returning from >=10s in background:
        // Do NOT disconnect on a slow mobile radio wake after 3.5s; first re-probe at 4.5s
        // and only recycle at 9s total if zero packets/pongs arrived across both probes.
        if (wakeVerifyTimer) {
          clearTimeout(wakeVerifyTimer);
          wakeVerifyTimer = null;
        }
        if (elapsedBgSeconds >= 10) {
          const probeStartedAt = nowTs;
          wakeVerifyTimer = setTimeout(() => {
            if (
              !activeSocket ||
              !activeSocket.connected ||
              lastServerActivityAt >= probeStartedAt ||
              typeof document === 'undefined' ||
              document.visibilityState !== 'visible'
            ) {
              wakeVerifyTimer = null;
              return;
            }
            forceSocketPing('foreground', true);
            wakeVerifyTimer = setTimeout(() => {
              wakeVerifyTimer = null;
              if (
                activeSocket &&
                activeSocket.connected &&
                lastServerActivityAt < probeStartedAt &&
                (typeof navigator === 'undefined' || navigator.onLine !== false) &&
                typeof document !== 'undefined' &&
                document.visibilityState === 'visible'
              ) {
                try {
                  activeSocket.disconnect();
                  activeSocket.connect();
                } catch {}
              }
            }, 4500);
          }, 4500);
        }
      }

      const now = Date.now();
      if (onWake && now - lastWakeSyncAt > 2500) {
        lastWakeSyncAt = now;
        onWake(wasDisconnected, elapsedBgSeconds);
      }
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      updateServiceWorkerPresence({ appVisible: true, socketConnected: Boolean(activeSocket?.connected) });
      triggerOnlineForeground();
    } else if (document.visibilityState === 'hidden') {
      if (awayTimer) clearTimeout(awayTimer);
      backgroundStartTime = Date.now();
      lastTickAt = Date.now();
      hasEmittedAway = false;
      updateServiceWorkerPresence({ appVisible: false, socketConnected: Boolean(activeSocket?.connected) });

      // Switch heartbeat into aggressive 10-second hidden mode immediately + handoff to Service Worker
      startHiddenPingLoop();

      if (!persistOnlineInBackground) {
        awayTimer = setTimeout(() => {
          if (document.hidden && activeSocket?.connected && !hasEmittedAway) {
            hasEmittedAway = true;
            activeSocket.emit('userPresenceChange', { state: 'away' });
          }
        }, PRESENCE_AWAY_DELAY_MS);
      }
    }
  };

  const handleFreeze = () => {
    forceSocketPing('freeze', true);
    handoffToServiceWorkerBackground('background', Boolean(activeSocket?.connected));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const url = getKeepAliveUrl();
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(url);
      } else {
        fetch(url, { cache: 'no-store', keepalive: true }).catch(() => {});
      }
    } catch {}
  };

  const handlePageHide = (e: PageTransitionEvent) => {
    handoffToServiceWorkerBackground(e?.persisted ? 'background' : 'closing', Boolean(activeSocket?.connected));
    if (e?.persisted) {
      if (activeSocket?.connected) {
        bfCachePausedSocket = true;
        try {
          activeSocket.disconnect();
        } catch {}
      }
      bfCacheListeners.forEach((cb) => {
        try {
          cb.onHide?.();
        } catch {}
      });
    }
  };

  const handleResume = () => {
    triggerOnlineForeground();
  };

  const handleFocus = () => {
    if (document.visibilityState === 'visible') {
      triggerOnlineForeground();
    }
  };

  const handlePageShow = (e: PageTransitionEvent) => {
    const restoredFromBfCache = bfCachePausedSocket || Boolean(e?.persisted);
    bfCachePausedSocket = false;
    if (restoredFromBfCache) {
      if (activeSocket?.disconnected && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          activeSocket.connect();
        } catch {}
      }
      bfCacheListeners.forEach((cb) => {
        try {
          cb.onShow?.();
        } catch {}
      });
    }
    if (document.visibilityState === 'hidden') {
      startHiddenPingLoop();
    } else {
      triggerOnlineForeground();
    }
  };

  const handleOnline = () => {
    hadDisconnectInBg = true;
    triggerOnlineForeground();
  };

  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    startHiddenPingLoop();
  }

  document.addEventListener('visibilitychange', handleVisibilityChange);
  document.addEventListener('freeze', handleFreeze);
  document.addEventListener('resume', handleResume);
  window.addEventListener('focus', handleFocus);
  window.addEventListener('pageshow', handlePageShow);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('online', handleOnline);

  return () => {
    stopHiddenPingLoop();
    if (awayTimer) {
      clearTimeout(awayTimer);
      awayTimer = null;
    }
    if (wakeVerifyTimer) {
      clearTimeout(wakeVerifyTimer);
      wakeVerifyTimer = null;
    }
    if (stallReconnectTimer) {
      clearTimeout(stallReconnectTimer);
      stallReconnectTimer = null;
    }
    socket.off('disconnect', onSocketDisconnect);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.removeEventListener('freeze', handleFreeze);
    document.removeEventListener('resume', handleResume);
    window.removeEventListener('focus', handleFocus);
    window.removeEventListener('pageshow', handlePageShow);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('online', handleOnline);
  };
}

/**
 * 5. Robust Media Upload Pipeline (HTTP Binary Progress Pipeline)
 * Completely bypasses WebSocket frames so Socket.IO heartbeats NEVER stall.
 */
export interface UploadMediaResult {
  url: string;
  mediaType: 'image' | 'video' | 'audio';
  originalName: string;
  size: number;
  originalSize?: number;
  wasCompressed?: boolean;
  provider?: string;
  storageLocation?: 'cloudinary' | 'local';
  fallbackUsed?: boolean;
}

export function getUploadDestinationLabel(
  result?: { provider?: string; storageLocation?: string; fallbackUsed?: boolean } | null
): string {
  const isLocal =
    result?.storageLocation === 'local' ||
    result?.provider === 'local' ||
    Boolean(result?.fallbackUsed);
  return isLocal ? 'محلياً مؤقتاً 💾' : 'Cloudinary ☁️';
}

export function formatUploadDestinationNotice(
  result?: {
    provider?: string;
    storageLocation?: string;
    fallbackUsed?: boolean;
    size?: number;
    originalSize?: number;
    wasCompressed?: boolean;
  } | null,
  itemLabel = 'الملف'
): { text: string; type: 'success' | 'info' } {
  const isLocal =
    result?.storageLocation === 'local' ||
    result?.provider === 'local' ||
    Boolean(result?.fallbackUsed);

  if (
    result?.wasCompressed &&
    typeof result.originalSize === 'number' &&
    typeof result.size === 'number' &&
    result.originalSize > result.size
  ) {
    const origText = formatMediaByteSize(result.originalSize);
    const compText = formatMediaByteSize(result.size);
    return {
      text: `تم ضغط الصورة من ${origText} إلى ${compText} بنفس الشكل الأصلي`,
      type: isLocal ? 'info' : 'success'
    };
  }

  if (isLocal) {
    return {
      text: `تعذر الرفع إلى Cloudinary — تم رفع ${itemLabel} محلياً مؤقتاً 💾`,
      type: 'info'
    };
  }
  return {
    text: `تم رفع ${itemLabel} بنجاح إلى Cloudinary ☁️`,
    type: 'success'
  };
}

function createAbortError(): Error {
  const err = new Error('تم إلغاء الرفع');
  err.name = 'AbortError';
  return err;
}

interface DirectUploadSignatureResponse {
  success?: boolean;
  directSupported?: boolean;
  uploadUrl?: string;
  apiKey?: string;
  timestamp?: number;
  signature?: string;
  folder?: string;
  publicId?: string;
  resourceType?: string;
  allowedFormats?: string;
  eager?: string;
  eagerAsync?: boolean;
}

async function tryDirectCloudinaryUpload(
  file: File,
  mediaType: 'image' | 'video' | 'audio',
  uploadPurpose: string,
  userOriginalSize: number,
  apiBase: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<UploadMediaResult | null> {
  if (signal?.aborted) throw createAbortError();

  // If image has a strict server purpose ceiling and client couldn't compress it under limit,
  // route through server sharp/gifsicle pipeline so exact KB targets are guaranteed.
  const purposeLimit = getDirectClientMaxBytes(uploadPurpose);
  if (mediaType === 'image' && purposeLimit && file.size > purposeLimit) {
    return null;
  }

  let sigData: DirectUploadSignatureResponse | null = null;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
    if (signal && controller) {
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const res = await fetch(`${apiBase}/api/upload-signature`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        filename: file.name,
        mediaType,
        purpose: uploadPurpose
      }),
      signal: controller?.signal
    });
    if (timeoutId) clearTimeout(timeoutId);
    if (!res.ok) return null;
    sigData = (await res.json()) as DirectUploadSignatureResponse;
  } catch (err: unknown) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw createAbortError();
    return null;
  }

  if (
    !sigData ||
    !sigData.directSupported ||
    !sigData.uploadUrl ||
    !sigData.apiKey ||
    !sigData.signature ||
    !sigData.timestamp ||
    !sigData.publicId ||
    !sigData.folder
  ) {
    return null;
  }

  return new Promise<UploadMediaResult | null>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanupSignal = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      try {
        xhr.abort();
      } catch {}
      reject(createAbortError());
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.open('POST', sigData!.uploadUrl!, true);
    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (settled || signal?.aborted) return;
        if (e.lengthComputable && e.total > 0) {
          onProgress(Math.min(98, Math.round((e.loaded / e.total) * 100)));
        }
      };
    }

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject(createAbortError());
    };

    xhr.onload = () => {
      if (settled || signal?.aborted) return;
      settled = true;
      cleanupSignal();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const cloudRes = JSON.parse(xhr.responseText);
          const secureUrl = cloudRes?.secure_url || cloudRes?.url;
          if (secureUrl) {
            if (onProgress) onProgress(100);
            const finalSize = typeof cloudRes.bytes === 'number' && cloudRes.bytes > 0 ? cloudRes.bytes : file.size;
            resolve({
              url: secureUrl,
              mediaType,
              originalName: file.name,
              size: finalSize,
              originalSize: userOriginalSize,
              wasCompressed: finalSize < userOriginalSize,
              provider: 'cloudinary',
              storageLocation: 'cloudinary',
              fallbackUsed: false
            });
            return;
          }
        } catch {}
      }
      // Fall back seamlessly to server binary upload if direct Cloudinary upload was rejected/blocked
      resolve(null);
    };

    xhr.onerror = () => {
      if (settled || signal?.aborted) return;
      settled = true;
      cleanupSignal();
      resolve(null);
    };

    const form = new FormData();
    form.append('file', file);
    form.append('api_key', sigData!.apiKey!);
    form.append('timestamp', String(sigData!.timestamp!));
    form.append('signature', sigData!.signature!);
    form.append('folder', sigData!.folder!);
    form.append('public_id', sigData!.publicId!);
    if (sigData!.allowedFormats) {
      form.append('allowed_formats', sigData!.allowedFormats);
    }
    if (sigData!.eager) {
      form.append('eager', sigData!.eager);
      form.append('eager_async', 'true');
    }
    xhr.send(form);
  });
}

export async function uploadMediaWithProgress(
  file: File,
  onProgress?: (percent: number) => void,
  compressionOptions?: ImageUploadCompressionOptions,
  signal?: AbortSignal
): Promise<UploadMediaResult> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  const lowerName = (file.name || '').toLowerCase();
  const isVideo = file.type.startsWith('video') || /\.(mp4|mov|m4v|webm|3gp|mkv|avi)$/i.test(lowerName);
  const isAudio = file.type.startsWith('audio') || /\.(mp3|m4a|aac|wav|ogg|opus)$/i.test(lowerName);
  const mediaType: 'image' | 'video' | 'audio' = isVideo ? 'video' : isAudio ? 'audio' : 'image';
  const uploadPurpose = compressionOptions?.purpose || 'chat';
  const userOriginalSize = file.size;

  const processedFile =
    mediaType === 'image' && !compressionOptions?.skipCompression
      ? await compressImageToFile(file, compressionOptions)
      : file;

  if (signal?.aborted) {
    throw createAbortError();
  }

  const apiBase = ((import.meta.env.VITE_SERVER_URL as string) || '').replace(/\/$/, '');

  const purposeMaxBytes = mediaType === 'image' ? getPurposeMaxBytes(uploadPurpose) : null;
  const isAnimatedOversized =
    mediaType === 'image' &&
    !compressionOptions?.skipCompression &&
    purposeMaxBytes !== null &&
    processedFile.size > purposeMaxBytes &&
    (processedFile.type === 'image/gif' ||
      /\.gif$/i.test(processedFile.name || '') ||
      (await isAnimatedWebpFile(processedFile)));

  // Attempt Direct-to-Cloudinary signed upload first (zero double-hop through Node server & supports eager H.264 transcoding)
  // Oversized animated GIF/WebP files go through the server Sharp pipeline so server compression limits apply accurately.
  const directResult = isAnimatedOversized
    ? null
    : await tryDirectCloudinaryUpload(
        processedFile,
        mediaType,
        uploadPurpose,
        userOriginalSize,
        apiBase,
        onProgress,
        signal
      );
  if (directResult) {
    return directResult;
  }

  if (signal?.aborted) {
    throw createAbortError();
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanupSignal = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      try {
        xhr.abort();
      } catch {}
      reject(createAbortError());
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    xhr.open('POST', `${apiBase}/api/upload-media-binary`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', processedFile.type || 'application/octet-stream');
    xhr.setRequestHeader('x-filename', encodeURIComponent(processedFile.name));
    xhr.setRequestHeader('x-mediatype', mediaType);
    xhr.setRequestHeader('x-purpose', uploadPurpose);

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (settled || signal?.aborted) return;
        if (e.lengthComputable && e.total > 0) {
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          onProgress(percent);
        }
      };
    }

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject(createAbortError());
    };

    xhr.onload = () => {
      if (settled || signal?.aborted) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const res = JSON.parse(xhr.responseText);
          if (res.success && res.url) {
            settled = true;
            cleanupSignal();
            if (onProgress) onProgress(100);
            let finalUrl = res.url;
            if (finalUrl && finalUrl.startsWith('/') && apiBase) {
              finalUrl = `${apiBase}${finalUrl}`;
            }
            const finalSize = typeof res.size === 'number' && res.size > 0 ? res.size : processedFile.size;
            const wasCompressed = Boolean(
              res.wasCompressed || (processedFile !== file && finalSize < userOriginalSize)
            );
            resolve({
              url: finalUrl,
              mediaType: res.mediaType || mediaType,
              originalName: processedFile.name,
              size: finalSize,
              originalSize: userOriginalSize,
              wasCompressed,
              provider: res.provider,
              storageLocation: res.storageLocation || (res.provider === 'local' ? 'local' : 'cloudinary'),
              fallbackUsed: Boolean(res.fallbackUsed || res.provider === 'local')
            });
            return;
          }
          if (res.error) {
            settled = true;
            cleanupSignal();
            reject(new Error(res.error));
            return;
          }
        } catch {}
      }

      let serverErrMsg = '';
      try {
        const errJson = JSON.parse(xhr.responseText);
        if (errJson?.error) serverErrMsg = errJson.error;
      } catch {}

      const isClientReject = xhr.status >= 400 && xhr.status < 500;
      if (isClientReject || processedFile.size > 12 * 1024 * 1024) {
        settled = true;
        cleanupSignal();
        reject(new Error(serverErrMsg || 'فشل الرفع، حاول بعد قليل'));
        return;
      }

      cleanupSignal();
      settled = true;
      fallbackUpload(
        processedFile,
        mediaType,
        uploadPurpose,
        userOriginalSize,
        onProgress,
        resolve,
        reject,
        apiBase,
        signal
      );
    };

    xhr.onerror = () => {
      if (settled || signal?.aborted) return;
      if (processedFile.size > 12 * 1024 * 1024) {
        settled = true;
        cleanupSignal();
        reject(new Error('فشل الرفع، حاول بعد قليل'));
        return;
      }
      cleanupSignal();
      settled = true;
      fallbackUpload(
        processedFile,
        mediaType,
        uploadPurpose,
        userOriginalSize,
        onProgress,
        resolve,
        reject,
        apiBase,
        signal
      );
    };

    xhr.send(processedFile);
  });
}

function fallbackUpload(
  file: File,
  mediaType: 'image' | 'video' | 'audio',
  purpose: string,
  userOriginalSize: number,
  onProgress?: (percent: number) => void,
  resolve?: (val: UploadMediaResult) => void,
  reject?: (err: Error) => void,
  apiBase: string = '',
  signal?: AbortSignal
) {
  if (signal?.aborted) {
    reject && reject(createAbortError());
    return;
  }

  const reader = new FileReader();
  let activeXhr: XMLHttpRequest | null = null;
  let settled = false;

  const cleanupSignal = () => {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  };

  const onAbort = () => {
    if (settled) return;
    settled = true;
    cleanupSignal();
    try {
      if (reader.readyState === FileReader.LOADING) reader.abort();
    } catch {}
    try {
      activeXhr?.abort();
    } catch {}
    reject && reject(createAbortError());
  };

  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  reader.onerror = () => {
    if (settled) return;
    settled = true;
    cleanupSignal();
    reject && reject(new Error('فشل الرفع، حاول بعد قليل'));
  };
  reader.onabort = () => {
    if (settled) return;
    settled = true;
    cleanupSignal();
    reject && reject(createAbortError());
  };
  reader.onload = () => {
    if (settled || signal?.aborted) return;
    const dataUrl = reader.result as string;
    const xhr = new XMLHttpRequest();
    activeXhr = xhr;
    xhr.open('POST', `${apiBase}/api/upload-media`, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', 'application/json');

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (settled || signal?.aborted) return;
        if (e.lengthComputable) {
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          onProgress(percent);
        }
      };
    }

    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject && reject(createAbortError());
    };

    xhr.onload = () => {
      if (settled || signal?.aborted) return;
      settled = true;
      cleanupSignal();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const res = JSON.parse(xhr.responseText);
          if (res.success && res.url) {
            if (onProgress) onProgress(100);
            let finalUrl = res.url;
            if (finalUrl && finalUrl.startsWith('/') && apiBase) {
              finalUrl = `${apiBase}${finalUrl}`;
            }
            const finalSize = typeof res.size === 'number' && res.size > 0 ? res.size : file.size;
            const wasCompressed = Boolean(res.wasCompressed || finalSize < userOriginalSize);
            resolve &&
              resolve({
                url: finalUrl,
                mediaType: res.mediaType || mediaType,
                originalName: file.name,
                size: finalSize,
                originalSize: userOriginalSize,
                wasCompressed,
                provider: res.provider,
                storageLocation: res.storageLocation || (res.provider === 'local' ? 'local' : 'cloudinary'),
                fallbackUsed: Boolean(res.fallbackUsed || res.provider === 'local')
              });
            return;
          }
          if (res.error) {
            reject && reject(new Error(res.error));
            return;
          }
        } catch {}
      }
      let errMsg = 'فشل الرفع، حاول بعد قليل';
      try {
        const parsed = JSON.parse(xhr.responseText);
        if (parsed?.error) errMsg = parsed.error;
      } catch {}
      reject && reject(new Error(errMsg));
    };

    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanupSignal();
      reject && reject(new Error('فشل الرفع، حاول بعد قليل'));
    };

    xhr.send(JSON.stringify({ dataUrl, filename: file.name, mediaType, purpose }));
  };
  reader.readAsDataURL(file);
}
