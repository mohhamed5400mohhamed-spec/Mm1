import type express from 'express';

export interface PublicRoomSeoSummary {
  id: string;
  name: string;
  desc?: string;
  isPasswordProtected?: boolean;
}

export interface OnlineUserSeoSummary {
  room?: string;
  isGhost?: boolean;
  isInWaitingRoom?: boolean;
}

export interface SeoAndDiscoveryDeps {
  getChatRooms: () => PublicRoomSeoSummary[];
  getOnlineUsers: () => OnlineUserSeoSummary[];
}

interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

let cachedDynamicTurnServers: IceServerConfig[] = [];
let cachedDynamicTurnExpiresAt = 0;

async function fetchDynamicTurnIceServers(): Promise<IceServerConfig[]> {
  const now = Date.now();
  if (cachedDynamicTurnServers.length > 0 && now < cachedDynamicTurnExpiresAt) {
    return cachedDynamicTurnServers;
  }

  const meteredKey = (process.env.METERED_TURN_API_KEY || '').trim();
  const meteredDomain = (process.env.METERED_TURN_DOMAIN || 'global.metered.live')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (meteredKey && meteredDomain) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3000);
      const r = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
        { signal: controller.signal }
      );
      clearTimeout(t);
      if (r.ok) {
        const list = (await r.json()) as IceServerConfig[];
        if (Array.isArray(list) && list.length > 0) {
          cachedDynamicTurnServers = list.filter((item) => Boolean(item && item.urls));
          cachedDynamicTurnExpiresAt = now + 5 * 60_000;
          return cachedDynamicTurnServers;
        }
      }
    } catch {}
  }

  const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID || '').trim();
  const cfToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
  if (cfKeyId && cfToken) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3000);
      const r = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ ttl: 3600 }),
          signal: controller.signal
        }
      );
      clearTimeout(t);
      if (r.ok) {
        const data = (await r.json()) as { iceServers?: IceServerConfig[] };
        if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
          cachedDynamicTurnServers = data.iceServers;
          cachedDynamicTurnExpiresAt = now + 5 * 60_000;
          return cachedDynamicTurnServers;
        }
      }
    } catch {}
  }

  return [];
}

function getRequestOrigin(req: express.Request): string {
  const configured = (
    process.env.APP_URL ||
    process.env.PUBLIC_SERVER_URL ||
    process.env.SERVER_PUBLIC_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) return configured;
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = protoHeader === 'http' ? 'http' : 'https';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  const safeHost = rawHost.replace(/[^a-zA-Z0-9.:-]/g, '');
  return `${proto}://${safeHost}`;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function registerSeoAndDiscoveryRoutes(app: express.Express, deps: SeoAndDiscoveryDeps): void {
  // Ultra-lightweight keepalive endpoint for background Web Worker & navigator.sendBeacon (POST) to keep mobile TCP radio alive
  app.all('/api/keepalive', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Connection', 'keep-alive');
    if (_req.method === 'HEAD' || _req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    res.status(200).json({ ok: true, ts: Date.now() });
  });

  // Runtime ICE / STUN / TURN configuration endpoint
  app.get('/api/ice-servers', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const turnUrl = (process.env.TURN_SERVER_URL || process.env.VITE_TURN_SERVER_URL || '').trim();
    const turnUser = (process.env.TURN_USERNAME || process.env.VITE_TURN_USERNAME || '').trim();
    const turnPass = (process.env.TURN_CREDENTIAL || process.env.VITE_TURN_CREDENTIAL || '').trim();

    const iceServers: IceServerConfig[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ];

    let turnConfigured = false;
    if (turnUrl) {
      const parsedUrls = turnUrl
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);
      if (parsedUrls.length > 0) {
        iceServers.unshift({
          urls: parsedUrls,
          ...(turnUser ? { username: turnUser } : {}),
          ...(turnPass ? { credential: turnPass } : {})
        });
        turnConfigured = true;
      }
    }

    const dynamicTurn = await fetchDynamicTurnIceServers();
    if (dynamicTurn.length > 0) {
      iceServers.unshift(...dynamicTurn);
      turnConfigured = true;
    }

    res.status(200).json({ iceServers, turnConfigured });
  });

  app.get('/robots.txt', (req, res) => {
    const origin = getRequestOrigin(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /admin',
        'Disallow: /socket.io/',
        `Sitemap: ${origin}/sitemap.xml`
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = getRequestOrigin(req);
    const nowIso = new Date().toISOString();
    const rooms = deps.getChatRooms();
    const publicRooms = (Array.isArray(rooms) ? rooms : []).filter(
      (r) => r && !r.isPasswordProtected && r.id !== 'سجن حسان برو'
    );
    const urls = [
      `<url><loc>${escapeXml(origin)}/</loc><lastmod>${nowIso}</lastmod><changefreq>always</changefreq><priority>1.0</priority></url>`,
      ...publicRooms.map(
        (r) =>
          `<url><loc>${escapeXml(`${origin}/?room=${encodeURIComponent(r.id)}`)}</loc><lastmod>${nowIso}</lastmod><changefreq>hourly</changefreq><priority>0.8</priority></url>`
      )
    ];
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`
    );
  });

  app.get('/api/seo/rooms', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const rooms = deps.getChatRooms();
    const onlineUsers = deps.getOnlineUsers();
    const publicRooms = (Array.isArray(rooms) ? rooms : [])
      .filter((r) => r && !r.isPasswordProtected && r.id !== 'سجن حسان برو')
      .map((r) => ({
        id: r.id,
        name: r.name,
        desc: r.desc,
        onlineCount: onlineUsers.filter((u) => u.room === r.id && !u.isGhost && !u.isInWaitingRoom).length
      }));
    return res.json({
      ok: true,
      siteName: 'شات حسان برو',
      onlineTotal: onlineUsers.filter((u) => !u.isGhost && !u.isInWaitingRoom).length,
      rooms: publicRooms
    });
  });
}
