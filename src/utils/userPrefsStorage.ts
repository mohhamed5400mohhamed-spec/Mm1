/**
 * Compact `localStorage` preferences store (`2–5KB` budget).
 * Stores non-sensitive display/UI state:
 * - username, displayName, avatarUrl (HTTP/Cloudinary 100x100 URL only, never data: URIs)
 * - lastRoom, nightMode, theme, font preferences, wallpaper, bubbleStyle, colors, sound/comfort prefs
 *
 * Authentication tokens (`token`, `userId`) are NEVER stored in localStorage;
 * they reside exclusively in `HttpOnly` + `Secure` cookies managed by the server.
 */

const PREFS_KEY = 'hassanpro_user_prefs';
const MAX_PREFS_BYTES = 4600; // Strictly keep under 5KB

export interface CompactUserPrefs {
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  lastRoom?: string;
  nightMode?: boolean;
  theme?: string;
  fontFamily?: string;
  chatFontWeight?: string;
  wallpaper?: string;
  bubbleStyle?: string;
  nameColor?: string;
  textColor?: string;
  statusColor?: string;
  nameGradient?: string;
  chatFontSize?: number;
  userFrame?: string;
  userMood?: string;
  eyeComfort?: boolean;
  highContrast?: boolean;
  keepalivePlayer?: boolean;
  notificationsDisabled?: boolean;
  particles?: boolean;
  soundVolume?: number;
  uiScalePercent?: number;
  entranceEffectEnabled?: boolean;
  liveGiftOverlayEnabled?: boolean;
  memberBannerScale?: number;
  memberAvatarScale?: number;
}

function sanitizeUrlField(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.length > 512) return undefined;
  return trimmed;
}

export function loadUserPrefs(): CompactUserPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as CompactUserPrefs;
      }
    }
    return {};
  } catch {
    return {};
  }
}

export function saveUserPrefs(partial: Partial<CompactUserPrefs>): CompactUserPrefs {
  if (typeof window === 'undefined') return partial as CompactUserPrefs;
  let current: CompactUserPrefs = {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') current = parsed;
    }
  } catch {}

  const next: CompactUserPrefs = { ...current, ...partial };
  if ('avatarUrl' in partial) {
    next.avatarUrl = sanitizeUrlField(partial.avatarUrl);
  }
  if ('wallpaper' in partial) {
    const cleanWp = sanitizeUrlField(partial.wallpaper);
    next.wallpaper =
      cleanWp ??
      (typeof partial.wallpaper === 'string' && !partial.wallpaper.startsWith('data:')
        ? partial.wallpaper.slice(0, 64)
        : undefined);
  }
  if (typeof next.username === 'string') next.username = next.username.slice(0, 64);
  if (typeof next.displayName === 'string') next.displayName = next.displayName.slice(0, 80);
  if (typeof next.lastRoom === 'string') next.lastRoom = next.lastRoom.slice(0, 80);

  (Object.keys(next) as (keyof CompactUserPrefs)[]).forEach((k) => {
    if (next[k] === undefined) delete next[k];
  });

  try {
    let serialized = JSON.stringify(next);
    if (serialized.length > MAX_PREFS_BYTES) {
      delete next.wallpaper;
      delete next.nameGradient;
      serialized = JSON.stringify(next);
    }
    if (serialized.length <= MAX_PREFS_BYTES) {
      localStorage.setItem(PREFS_KEY, serialized);
    }
  } catch {}
  return next;
}

export function clearSessionUserPrefs(): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadUserPrefs();
    delete current.username;
    delete current.displayName;
    delete current.avatarUrl;
    delete current.uiScalePercent;
    localStorage.setItem(PREFS_KEY, JSON.stringify(current));
  } catch {}
}
