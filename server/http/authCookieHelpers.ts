import type express from 'express';

export function buildAllowedOriginsSet(): Set<string> {
  return new Set(
    [
      process.env.CORS_ORIGIN,
      process.env.FRONTEND_URL,
      process.env.APP_URL,
      process.env.PUBLIC_SERVER_URL,
      process.env.SERVER_PUBLIC_URL,
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined
    ]
      .filter((origin): origin is string => Boolean(origin))
      .map((origin) => origin.trim().replace(/\/$/, ''))
  );
}

export function createOriginValidator(allowedOrigins: Set<string>) {
  const isOriginAllowed = (origin: string | undefined, hostHeader?: string): boolean => {
    if (!origin) return true;
    const normalized = origin.trim().replace(/\/$/, '');
    if (allowedOrigins.has(normalized)) return true;
    try {
      const parsed = new URL(normalized);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
      if (hostHeader) {
        const candidateHosts = hostHeader
          .split(',')
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean);
        if (candidateHosts.includes(parsed.host.toLowerCase())) return true;
      }
      if (process.env.NODE_ENV !== 'production') return true;
    } catch {
      return false;
    }
    return false;
  };

  const isValidSameOriginMutation = (req: express.Request): boolean => {
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const origin = req.headers.origin as string | undefined;
    if (origin) {
      return isOriginAllowed(origin, hostHeader);
    }
    const referer = req.headers.referer as string | undefined;
    if (referer) {
      try {
        const refUrl = new URL(referer);
        return isOriginAllowed(refUrl.origin, hostHeader);
      } catch {
        return false;
      }
    }
    return Boolean(req.headers['x-requested-with']);
  };

  return {
    isOriginAllowed,
    isValidSameOriginMutation
  };
}

export function getRequestClientIp(req: express.Request): string {
  const trustCf = process.env.TRUST_CF_HEADER === 'true' && Boolean(req.headers['cf-ray']);
  return ((trustCf ? (req.headers['cf-connecting-ip'] as string) : undefined) || req.ip || 'unknown').trim();
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isHttpsRequest(req: express.Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  const referer = String(req.headers.referer || '').toLowerCase();
  return Boolean(req.secure || xfProto === 'https' || origin.startsWith('https://') || referer.startsWith('https://'));
}

export function extractSessionAuthFromRequest(req: express.Request): {
  token: string;
  cookieUserId: string;
  fromCookie: boolean;
} {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = (cookies.token || '').trim();
  const cookieUserId = (cookies.userId || '').trim();
  if (cookieToken) {
    return { token: cookieToken, cookieUserId, fromCookie: true };
  }
  const headerToken = (req.headers['x-session-token'] as string) || '';
  const authHeader = (req.headers['authorization'] as string) || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  return { token: (headerToken || bearer).trim(), cookieUserId, fromCookie: false };
}
