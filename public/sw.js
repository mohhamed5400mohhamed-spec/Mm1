// Service Worker for Chathassan Pro (شات حسان برو)
// Strategy: Background Socket & Presence Persistence + Background/Periodic Sync + Notifications

const SW_CACHE_VERSION = 'chathassan-shell-v17';
const SW_FONT_CACHE = 'chathassan-fonts-v2';
const SW_ALLOWED_CACHES = new Set([SW_CACHE_VERSION, SW_FONT_CACHE]);
const MAX_SHELL_CACHE_ENTRIES = 8;
const MAX_SHELL_CACHE_BYTES = 128 * 1024; // Only tiny shell/manifest/icon docs (<128 KB); let HTTP cache handle JS/CSS/media
const MAX_FONT_CACHE_ENTRIES = 8;
const MAX_FONT_CACHE_BYTES = 128 * 1024;
const IDB_NAME = 'chathassan_sw_db';
const IDB_VERSION = 1;
const IDB_STORE = 'session';
const SESSION_KEY = 'active';
const PRESENCE_SYNC_TAG = 'chathassan-presence-sync';
const PERIODIC_SYNC_TAG = 'chathassan-presence-keepalive';

const swChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('chathassan_sw_channel') : null;

let cachedSession = null;
let activeLeasePromise = null;
let leaseAbortRequested = false;

function openSessionDb() {
  return new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

async function readStoredSession() {
  if (cachedSession && cachedSession.hasActiveSession) {
    return cachedSession;
  }
  try {
    const db = await openSessionDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(SESSION_KEY);
      req.onsuccess = () => {
        const val = req.result || null;
        cachedSession = val;
        resolve(val);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
      };
    });
  } catch {
    return cachedSession;
  }
}

async function writeStoredSession(patch) {
  const existing = (await readStoredSession()) || {};
  const next = {
    ...existing,
    ...patch,
    key: SESSION_KEY,
    updatedAt: Date.now()
  };
  cachedSession = next;
  try {
    const db = await openSessionDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(next);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
      tx.onerror = () => resolve();
    });
  } catch {}
  return next;
}

async function clearStoredSession() {
  cachedSession = null;
  leaseAbortRequested = true;
  try {
    const db = await openSessionDb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(SESSION_KEY);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
      tx.onerror = () => resolve();
    });
  } catch {}
}

async function broadcastToClients(message) {
  if (swChannel) {
    try {
      swChannel.postMessage(message);
    } catch {}
  }
  try {
    const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (let i = 0; i < clientsList.length; i++) {
      try {
        clientsList[i].postMessage(message);
      } catch {}
    }
  } catch {}
}

async function performPresenceHeartbeat(source = 'sw') {
  const session = await readStoredSession();
  if (!session || !session.hasActiveSession || !session.username) {
    return { ok: false, noSession: true };
  }

  const origin = (session.apiOrigin || self.location.origin || '').replace(/\/$/, '');
  const endpoint = `${origin}/api/presence-heartbeat`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (self.registration && self.registration.sync) {
      try {
        await self.registration.sync.register(PRESENCE_SYNC_TAG);
      } catch {}
    }
    return { ok: false, offline: true };
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      cache: 'no-store',
      keepalive: true,
      body: JSON.stringify({
        username: session.username,
        room: session.room || 'الغرفة العامة',
        keepOnline: session.keepOnline !== false,
        socketConnected: Boolean(session.socketConnected),
        source
      })
    });

    if (!response.ok) {
      return { ok: false, status: response.status };
    }

    const data = await response.json().catch(() => ({}));
    if (data && data.loggedOut) {
      await clearStoredSession();
      return { ok: false, loggedOut: true };
    }

    await writeStoredSession({ lastHeartbeatAt: Date.now() });

    // If a window client is still open in the background/suspended state and the server
    // reports the socket dropped, wake the client so it immediately reconnects Socket.IO.
    if (data && data.activeSocketAlive === false) {
      await broadcastToClients({
        type: 'SW_RECONNECT_SOCKET',
        source,
        ts: Date.now()
      });
    }

    return { ok: true, ...data };
  } catch {
    // Offline or flaky radio: schedule Background Sync to retry as soon as network returns
    if (self.registration && self.registration.sync) {
      try {
        await self.registration.sync.register(PRESENCE_SYNC_TAG);
      } catch {}
    }
    return { ok: false, networkError: true };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function performPresenceClosing(source = 'sw-closing', fallbackData) {
  const session = await readStoredSession();
  const origin = (
    (session && session.apiOrigin) ||
    (fallbackData && fallbackData.apiOrigin) ||
    self.location.origin ||
    ''
  ).replace(/\/$/, '');
  const username = (session && session.username) || (fallbackData && fallbackData.username) || '';
  if (!username) {
    return { ok: false, noSession: true };
  }
  const endpoint = `${origin}/api/presence-closing`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, offline: true };
  }
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      cache: 'no-store',
      keepalive: true,
      body: JSON.stringify({
        username,
        source
      })
    });
    if (!response.ok) return { ok: false, status: response.status };
    return await response.json().catch(() => ({ ok: true }));
  } catch {
    return { ok: false, networkError: true };
  }
}

async function handleAppClosingCheck(source = 'sw-closing', data) {
  await writeStoredSession({
    appVisible: false,
    socketConnected: false,
    ...(data && data.room ? { room: data.room } : {}),
    ...(data && data.apiOrigin ? { apiOrigin: data.apiOrigin } : {}),
    ...(data && data.username ? { username: data.username } : {})
  });

  // Wait briefly so normal F5 / Ctrl+R reloads re-create a window client cleanly
  await sleep(3500);

  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (clientsList.length > 0) {
    // Either user reloaded the page OR another chat tab is still open
    const hasVisibleClient = clientsList.some((c) => c.visibilityState === 'visible');
    if (!hasVisibleClient) {
      return runExtendedBackgroundLease('sw-background');
    }
    return { ok: true, reloadOrOtherTabOpen: true };
  }

  // Zero open window clients remain -> browser/tab was genuinely closed
  leaseAbortRequested = true;
  await writeStoredSession({
    hasActiveSession: false,
    appVisible: false,
    socketConnected: false
  });
  return performPresenceClosing(source, data);
}

/**
 * Maintains an extendable waitUntil lease ONLY while at least one window client exists
 * in the background (e.g. mobile screen lock / app switch).
 */
function runExtendedBackgroundLease(source = 'sw-lease') {
  if (activeLeasePromise) {
    return activeLeasePromise;
  }
  leaseAbortRequested = false;

  activeLeasePromise = (async () => {
    try {
      const initialClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (initialClients.length === 0) return;

      const firstResult = await performPresenceHeartbeat(source);
      if (firstResult && firstResult.loggedOut) return;

      // Pulse within OS-permitted SW execution window (up to ~4.5 mins max per wake cycle)
      const maxCycles = 9;
      for (let i = 0; i < maxCycles; i++) {
        if (leaseAbortRequested) break;
        await sleep(30000);
        if (leaseAbortRequested) break;

        const sess = await readStoredSession();
        if (!sess || !sess.hasActiveSession || sess.keepOnline === false) break;

        const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (clientsList.length === 0) {
          break;
        }
        const hasVisibleClient = clientsList.some((c) => c.visibilityState === 'visible');
        if (hasVisibleClient && sess.socketConnected) {
          break;
        }

        // If a background tab still has an active WebSocket connected, halve HTTP wake frequency (~60s)
        // since the Worker + audio keep-alive already drives socket keepAlivePing every 22s.
        if (clientsList.length > 0 && sess.socketConnected && i % 2 === 0) {
          continue;
        }

        const res = await performPresenceHeartbeat(`${source}-tick-${i + 1}`);
        if (res && res.loggedOut) break;
      }
    } finally {
      activeLeasePromise = null;
    }
  })();

  return activeLeasePromise;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SW_CACHE_VERSION)
      .then((cache) =>
        cache.addAll(['/', '/manifest.webmanifest', '/favicon.svg', '/pwa-192x192.png']).catch(() => {})
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => !SW_ALLOWED_CACHES.has(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => pruneCacheIfNeeded(SW_CACHE_VERSION, MAX_SHELL_CACHE_ENTRIES))
      .then(() => {
        try {
          if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
            indexedDB.deleteDatabase('chathassan_byte_budget_v1');
          }
        } catch {}
      })
      .then(() => readStoredSession())
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const type = data.type;

  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (type === 'REGISTER_SESSION') {
    leaseAbortRequested = false;
    event.waitUntil(
      writeStoredSession({
        hasActiveSession: true,
        username: data.username,
        room: data.room || 'الغرفة العامة',
        apiOrigin: data.apiOrigin || self.location.origin,
        keepOnline: data.keepOnline !== false,
        socketConnected: data.socketConnected !== false,
        appVisible: data.appVisible !== false
      }).then(() => performPresenceHeartbeat('register'))
    );
    return;
  }

  if (type === 'UPDATE_SESSION_PRESENCE') {
    event.waitUntil(
      writeStoredSession({
        ...(data.room ? { room: data.room } : {}),
        ...(typeof data.keepOnline === 'boolean' ? { keepOnline: data.keepOnline } : {}),
        ...(typeof data.socketConnected === 'boolean' ? { socketConnected: data.socketConnected } : {}),
        ...(typeof data.appVisible === 'boolean' ? { appVisible: data.appVisible } : {})
      })
    );
    return;
  }

  if (type === 'CLEAR_SESSION') {
    event.waitUntil(clearStoredSession());
    return;
  }

  if (type === 'KEEP_ALIVE_PING') {
    event.waitUntil(
      (async () => {
        if (typeof data.socketConnected === 'boolean' || data.room || typeof data.appVisible === 'boolean') {
          await writeStoredSession({
            ...(data.room ? { room: data.room } : {}),
            ...(typeof data.socketConnected === 'boolean' ? { socketConnected: data.socketConnected } : {}),
            ...(typeof data.appVisible === 'boolean' ? { appVisible: data.appVisible } : {})
          });
        }
        if (!data.force && data.socketConnected === true && data.appVisible !== false) {
          const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          const hasVisibleClient = clientsList.some((c) => c.visibilityState === 'visible');
          if (hasVisibleClient) {
            if (event.ports && event.ports[0]) {
              try {
                event.ports[0].postMessage({ ok: true, skipped: true, ts: Date.now() });
              } catch {}
            }
            return;
          }
        }
        const result = await performPresenceHeartbeat(data.source || 'keepalive-ping');
        if (event.ports && event.ports[0]) {
          try {
            event.ports[0].postMessage({ ...result, ts: Date.now() });
          } catch {}
        }
      })()
    );
    return;
  }

  if (type === 'APP_BACKGROUNDED') {
    event.waitUntil(
      writeStoredSession({
        appVisible: false,
        socketConnected: Boolean(data.socketConnected),
        ...(data.room ? { room: data.room } : {})
      }).then(() => runExtendedBackgroundLease('sw-background'))
    );
    return;
  }

  if (type === 'APP_CLOSING') {
    event.waitUntil(handleAppClosingCheck('sw-closing', data));
  }
});

if (swChannel) {
  swChannel.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === 'REGISTER_SESSION') {
      leaseAbortRequested = false;
      writeStoredSession({
        hasActiveSession: true,
        username: data.username,
        room: data.room || 'الغرفة العامة',
        apiOrigin: data.apiOrigin || self.location.origin,
        keepOnline: data.keepOnline !== false,
        socketConnected: data.socketConnected !== false
      }).then(() => performPresenceHeartbeat('bc-register'));
    } else if (data.type === 'CLEAR_SESSION') {
      leaseAbortRequested = true;
      clearStoredSession();
    } else if (data.type === 'APP_BACKGROUNDED') {
      runExtendedBackgroundLease('bc-background');
    } else if (data.type === 'APP_CLOSING') {
      handleAppClosingCheck('bc-closing', data);
    }
  };
}

// Background Sync: Fires when connectivity stabilizes or OS wakes background tasks
self.addEventListener('sync', (event) => {
  if (event.tag === PRESENCE_SYNC_TAG) {
    event.waitUntil(runExtendedBackgroundLease('bg-sync'));
  }
});

// Periodic Background Sync: Fires only while at least one window client is still open
self.addEventListener('periodicsync', (event) => {
  if (event.tag === PERIODIC_SYNC_TAG) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
        if (clientsList.length === 0) return;
        return performPresenceHeartbeat('periodic-sync');
      })
    );
  }
});

async function pruneCacheIfNeeded(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const removeCount = keys.length - maxEntries;
      await Promise.all(keys.slice(0, removeCount).map((key) => cache.delete(key)));
    }
  } catch {}
}

function isSafeCacheableResponse(res, maxBytes) {
  if (!res || !res.ok || res.status !== 200 || res.type === 'opaque') {
    return false;
  }
  const lenHeader = res.headers && res.headers.get('content-length');
  if (lenHeader) {
    const bytes = Number(lenHeader);
    if (Number.isFinite(bytes) && bytes > maxBytes) {
      return false;
    }
  }
  return true;
}

// Ultra-lightweight Fetch Policy (keeps Site Data < 1-2 MB like major mobile chats):
// - JS/CSS bundles, Google Fonts, uploads, avatars & Cloudinary images rely on native browser HTTP Cache
//   (never duplicated into persistent Cache Storage).
// - Service Worker caches only tiny HTML navigation shell & manifest (<128 KB total) for PWA compliance.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Only cache core UI fonts (Cairo/Inter + fonts.css); secondary decorative fonts rely on native HTTP cache
  const isCoreFontAsset =
    url.pathname === '/fonts/fonts.css' ||
    /^\/fonts\/(?:cairo|inter)-[a-z0-9_-]+\.woff2$/i.test(url.pathname);
  if (isCoreFontAsset) {
    event.respondWith(
      caches.open(SW_FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) {
          return cached;
        }
        try {
          const res = await fetch(req);
          if (isSafeCacheableResponse(res, MAX_FONT_CACHE_BYTES) && res.type === 'basic') {
            await cache.put(req, res.clone());
            void pruneCacheIfNeeded(SW_FONT_CACHE, MAX_FONT_CACHE_ENTRIES);
          }
          return res;
        } catch {
          return new Response('', { status: 503, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  const shouldCacheDoc =
    req.mode === 'navigate' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/pwa-192x192.png' ||
    url.pathname === '/apple-touch-icon.png';
  if (!shouldCacheDoc) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (isSafeCacheableResponse(res, MAX_SHELL_CACHE_BYTES) && res.type === 'basic') {
          const clone = res.clone();
          caches
            .open(SW_CACHE_VERSION)
            .then((cache) => cache.put(req, clone))
            .then(() => pruneCacheIfNeeded(SW_CACHE_VERSION, MAX_SHELL_CACHE_ENTRIES))
            .catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const fallbackRoot = await caches.match('/');
          if (fallbackRoot) return fallbackRoot;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || 'شات حسان برو 💬';
  const pushType = payload?.data?.type || 'message';
  const defaultActions = pushType === 'call'
    ? [
        { action: 'answer_call', title: '📞 الرد على المكالمة' },
        { action: 'reject', title: 'رفض' }
      ]
    : [
        { action: 'open', title: '💬 فتح المحادثة' },
        { action: 'dismiss', title: 'إغلاق' }
      ];

  const options = {
    body: payload.body || 'لديك إشعار جديد في الدردشة',
    icon: payload.icon || '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag || `chathassan-push-${Date.now()}`,
    renotify: payload.renotify !== false,
    requireInteraction: pushType === 'call',
    vibrate: pushType === 'call' ? [250, 120, 250, 120, 250] : [140, 60, 140],
    actions: Array.isArray(payload.actions) ? payload.actions : defaultActions,
    data: payload.data || { url: '/' }
  };
  event.waitUntil(
    Promise.all([
      performPresenceHeartbeat('push'),
      self.registration.showNotification(title, options)
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const data = event.notification.data || {};
  const resolvedAction = event.action || data.action || 'open';
  let targetUrl = data.url || '/';
  try {
    const parsedUrl = new URL(targetUrl, self.location.origin);
    if (data.type) parsedUrl.searchParams.set('notif_type', String(data.type));
    if (data.fromUsername) parsedUrl.searchParams.set('notif_from', String(data.fromUsername));
    if (data.room) parsedUrl.searchParams.set('notif_room', String(data.room));
    if (data.callId) parsedUrl.searchParams.set('notif_call_id', String(data.callId));
    if (data.callType) parsedUrl.searchParams.set('notif_call_type', String(data.callType));
    if (resolvedAction) parsedUrl.searchParams.set('notif_action', String(resolvedAction));
    targetUrl = parsedUrl.toString();
  } catch {}

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          try {
            await client.focus();
          } catch {}
          try {
            client.postMessage({
              type: 'NOTIFICATION_CLICKED',
              action: resolvedAction,
              data: {
                ...data,
                action: resolvedAction
              }
            });
          } catch {}
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
