import net from 'net';
import * as webpush from 'web-push';
import { dataManager } from '../data/dataAdapter.ts';
import { isPrivateOrReservedIp } from '../../botAi.ts';

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  updatedAt: number;
}

interface StoredVapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const VAPID_COLLECTION = 'vapid_keys';
const SUBS_COLLECTION = 'push_subscriptions';

let vapidKeys: StoredVapidKeys | null = null;
let userSubscriptionsMap = new Map<string, StoredPushSubscription[]>();
let isInitialized = false;

export function sanitizePushEndpoint(url: unknown): string {
  const s = String(url || '').trim();
  if (!s || s.length > 1024) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!hostname) return '';
    if (
      hostname === 'localhost' ||
      hostname === 'metadata.google.internal' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      return '';
    }
    if (net.isIP(hostname) !== 0 && isPrivateOrReservedIp(hostname)) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function initWebPushService(): void {
  if (isInitialized) return;
  isInitialized = true;

  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const envSubj = String(process.env.VAPID_SUBJECT || 'mailto:support@chathassan.local').trim();

  if (envPub && envPriv) {
    vapidKeys = { publicKey: envPub, privateKey: envPriv, subject: envSubj };
  } else {
    const saved = dataManager.loadSync<StoredVapidKeys | null>(VAPID_COLLECTION, null);
    if (saved && saved.publicKey && saved.privateKey) {
      vapidKeys = {
        publicKey: saved.publicKey,
        privateKey: saved.privateKey,
        subject: saved.subject || envSubj
      };
    } else {
      const generated = webpush.generateVAPIDKeys();
      vapidKeys = {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
        subject: envSubj
      };
      dataManager.save(VAPID_COLLECTION, vapidKeys).catch(() => {});
    }
  }

  try {
    webpush.setVapidDetails(vapidKeys.subject, vapidKeys.publicKey, vapidKeys.privateKey);
  } catch (err) {
    console.warn('[WebPush] Failed to configure VAPID details:', err);
  }

  const rawSubs = dataManager.loadSync<Record<string, StoredPushSubscription[]>>(SUBS_COLLECTION, {});
  if (rawSubs && typeof rawSubs === 'object') {
    for (const [key, list] of Object.entries(rawSubs)) {
      if (Array.isArray(list) && list.length > 0) {
        userSubscriptionsMap.set(key.toLowerCase(), list.slice(0, 8));
      }
    }
  }
}

export function reloadWebPushFromStorage(): void {
  const rawSubs = dataManager.loadSync<Record<string, StoredPushSubscription[]>>(SUBS_COLLECTION, {});
  if (rawSubs && typeof rawSubs === 'object') {
    userSubscriptionsMap = new Map();
    for (const [key, list] of Object.entries(rawSubs)) {
      if (Array.isArray(list) && list.length > 0) {
        userSubscriptionsMap.set(key.toLowerCase(), list.slice(0, 8));
      }
    }
  }
}

function persistPushSubscriptions(): void {
  const out: Record<string, StoredPushSubscription[]> = {};
  for (const [k, v] of userSubscriptionsMap.entries()) {
    if (v.length > 0) out[k] = v;
  }
  dataManager.save(SUBS_COLLECTION, out).catch(() => {});
}

export function getPublicVapidKey(): string {
  if (!isInitialized) initWebPushService();
  return vapidKeys?.publicKey || '';
}

export const getVapidPublicKey = getPublicVapidKey;

export function registerUserPushSubscription(
  username: string,
  sub: { endpoint?: string; expirationTime?: number | null; keys?: { p256dh?: string; auth?: string } },
  userAgent?: string
): boolean {
  if (!isInitialized) initWebPushService();
  const key = String(username || '').trim().toLowerCase();
  const endpoint = sanitizePushEndpoint(sub?.endpoint);
  const p256dh = String(sub?.keys?.p256dh || '').trim();
  const auth = String(sub?.keys?.auth || '').trim();
  if (!key || !endpoint || !p256dh || !auth) return false;

  const existing = userSubscriptionsMap.get(key) || [];
  const filtered = existing.filter((s) => s.endpoint !== endpoint);
  filtered.unshift({
    endpoint,
    expirationTime: sub.expirationTime ?? null,
    keys: { p256dh, auth },
    userAgent: String(userAgent || '').slice(0, 140),
    updatedAt: Date.now()
  });
  userSubscriptionsMap.set(key, filtered.slice(0, 6));
  persistPushSubscriptions();
  return true;
}

export function unregisterUserPushSubscription(username: string, endpoint?: string): void {
  const key = String(username || '').trim().toLowerCase();
  if (!key) return;
  if (!endpoint) {
    userSubscriptionsMap.delete(key);
    persistPushSubscriptions();
    return;
  }
  const existing = userSubscriptionsMap.get(key) || [];
  const next = existing.filter((s) => s.endpoint !== endpoint);
  if (next.length === 0) userSubscriptionsMap.delete(key);
  else userSubscriptionsMap.set(key, next);
  persistPushSubscriptions();
}

export function migratePushSubscriptionsUsername(oldUsername: string, newUsername: string): void {
  if (!isInitialized) initWebPushService();
  const oldKey = String(oldUsername || '').trim().toLowerCase();
  const newKey = String(newUsername || '').trim().toLowerCase();
  if (!oldKey || !newKey || oldKey === newKey) return;
  const oldSubs = userSubscriptionsMap.get(oldKey);
  if (!oldSubs || oldSubs.length === 0) return;
  const existingNew = userSubscriptionsMap.get(newKey) || [];
  const merged = [...existingNew];
  for (const sub of oldSubs) {
    if (!merged.some((s) => s.endpoint === sub.endpoint)) {
      merged.push(sub);
    }
  }
  userSubscriptionsMap.delete(oldKey);
  userSubscriptionsMap.set(newKey, merged.slice(0, 8));
  persistPushSubscriptions();
}

export function deleteUserPushSubscriptions(username: string): void {
  unregisterUserPushSubscription(username);
}

export function hasUserPushSubscription(username: string): boolean {
  if (!isInitialized) initWebPushService();
  const key = String(username || '').trim().toLowerCase();
  if (!key) return false;
  const subs = userSubscriptionsMap.get(key);
  return Boolean(subs && subs.length > 0);
}

export interface WebPushPayload {
  title: string;
  body: string;
  tag?: string;
  icon?: string;
  actions?: Array<{ action: string; title: string }>;
  data?: {
    type?: 'pm' | 'mention' | 'call' | 'wall' | 'warning' | 'system';
    fromUsername?: string;
    room?: string;
    url?: string;
    callId?: string;
    callType?: 'audio' | 'video';
    postId?: string;
  };
}

export async function sendWebPushToUser(username: string, payload: WebPushPayload): Promise<number> {
  if (!isInitialized) initWebPushService();
  if (!vapidKeys) return 0;

  const key = String(username || '').trim().toLowerCase();
  const subs = userSubscriptionsMap.get(key);
  if (!subs || subs.length === 0) return 0;

  const bodyStr = JSON.stringify({
    title: payload.title,
    body: payload.body,
    icon: payload.icon || '/pwa-192x192.png',
    tag: payload.tag || `ch-${Date.now()}`,
    renotify: true,
    actions: payload.actions,
    data: {
      url: '/',
      ...(payload.data || {})
    }
  });

  let delivered = 0;
  const deadEndpoints = new Set<string>();

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys
          },
          bodyStr,
          { TTL: 3600, urgency: (payload.data?.type === 'call' || payload.data?.type === 'warning') ? 'high' : 'normal' }
        );
        delivered += 1;
      } catch (err: unknown) {
        const errObj = (err && typeof err === 'object' ? err : {}) as { statusCode?: number; status?: number };
        const status = Number(errObj.statusCode || errObj.status || 0);
        if (status === 404 || status === 410) {
          deadEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (deadEndpoints.size > 0) {
    const alive = subs.filter((s) => !deadEndpoints.has(s.endpoint));
    if (alive.length === 0) userSubscriptionsMap.delete(key);
    else userSubscriptionsMap.set(key, alive);
    persistPushSubscriptions();
  }

  return delivered;
}
