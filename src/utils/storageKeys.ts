export const APP_SESSION_KEYS = {
  SESSION_TOKEN: 'hassanpro_session_token',
  SESSION_USERNAME: 'hassanpro_session_username',
  CURRENT_USER: 'hassanpro_current_user',
  ROOM_MESSAGES: 'hassanpro_room_messages',
  PRIVATE_MESSAGES: 'hassanpro_private_messages',
  UNREAD_PM: 'hassanpro_unread_pm',
  NOTIF_BANNER_DISMISSED: 'hassanpro_notif_banner_dismissed',
  SYS_FONTS_V1: 'hassanpro_sys_fonts_v1',
  DEV_UID: 'hassanpro_dev_uid'
} as const;

export const APP_LOCAL_KEYS = {
  LAST_SEEN_WALL: 'hassanpro_last_seen_wall',
  IGNORED_USERS: 'hassanpro_ignored_users',
  STARRED_MESSAGES: 'hassanpro_starred_messages',
  NOTIFICATIONS_GRANTED: 'hassanpro_notifications_granted',
  DEV_UID: 'hassanpro_dev_uid',
  PHONE_FP_ID: 'hassanpro_phone_fp_id',
  MASTER_VOLUME: 'hassanpro_master_volume',
  MSG_SOUND: 'hassanpro_msg_sound',
  JOIN_SOUND: 'hassanpro_join_sound',
  PRIVATE_SOUND: 'hassanpro_private_sound',
  MENTION_SOUND: 'hassanpro_mention_sound',
  ALERT_SOUND: 'hassanpro_alert_sound',
  SOUNDS_MUTED: 'hassanpro_sounds_muted',
  USER_FLAG_LEGACY: 'hassanpro_user_flag'
} as const;

function getStorageSafe(kind: 'local' | 'session'): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readMigratedStorage(kind: 'local' | 'session', modernKey: string): string | null {
  const store = getStorageSafe(kind);
  if (!store) return null;
  try {
    return store.getItem(modernKey);
  } catch {
    return null;
  }
}

export function writeMigratedStorage(kind: 'local' | 'session', modernKey: string, value: string): void {
  const store = getStorageSafe(kind);
  if (!store) return;
  try {
    store.setItem(modernKey, value);
  } catch {}
}

export function removeMigratedStorage(kind: 'local' | 'session', modernKey: string): void {
  const store = getStorageSafe(kind);
  if (!store) return;
  try {
    store.removeItem(modernKey);
  } catch {}
}

export function cleanupLegacyStorageKeysOnce(): void {
  // All storage keys use the unified hassanpro_* namespace directly.
}
