import type express from 'express';
import { YouTube as YouTubeSR } from 'youtube-sr';
import { getRequestClientIp } from '../http/authCookieHelpers.ts';
import type { SharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface YouTubeSearchResultItem {
  id: string;
  title: string;
  thumbnail: string;
  duration: string;
  channelTitle: string;
  views: string;
  uploadedAt: string;
  url: string;
}

const ytSearchCache = new Map<string, { ts: number; results: YouTubeSearchResultItem[] }>();
const YT_CACHE_TTL_MS = 5 * 60 * 1000;

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

export function pruneYouTubeSearchCache(now = Date.now()): void {
  for (const [key, entry] of ytSearchCache.entries()) {
    if (now - entry.ts >= YT_CACHE_TTL_MS) {
      ytSearchCache.delete(key);
    }
  }
}

export function registerYouTubeSearchRoutes(
  app: express.Express,
  deps: { clusterStore: SharedClusterStore }
): void {
  // YouTube Search API Endpoint (البحث المباشر في يوتيوب مع كاش فوري ومصادر احتياطية متوازية)
  app.get('/api/youtube-search', async (req, res) => {
    const reqIp = getRequestClientIp(req);
    const allowed = await deps.clusterStore.checkRateLimit('yt-search', reqIp, 20, 60_000);
    if (!allowed) {
      return res.status(429).json({
        success: false,
        results: [],
        error: 'تم تجاوز حد طلبات البحث المؤقت، يرجى الانتظار دقيقة.'
      });
    }

    const query = (req.query.q as string)?.trim();
    if (!query) {
      return res.status(400).json({ success: false, results: [], error: 'يرجى إدخال كلمة البحث' });
    }

    const nowTs = Date.now();
    const cacheKey = query.toLowerCase();
    const cached = ytSearchCache.get(cacheKey);
    if (cached && nowTs - cached.ts < YT_CACHE_TTL_MS) {
      return res.json({ success: true, results: cached.results });
    }

    const cacheAndRespond = (results: YouTubeSearchResultItem[]) => {
      if (ytSearchCache.size >= 100) {
        const oldestKey = ytSearchCache.keys().next().value;
        if (oldestKey !== undefined) ytSearchCache.delete(oldestKey);
      }
      ytSearchCache.set(cacheKey, { ts: Date.now(), results });
      return res.json({ success: true, results });
    };

    try {
      // Primary Engine: YouTube InnerTube API (JSON-only, fast 3.5s budget)
      try {
        const ytResponse = await fetchWithTimeout(
          'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
            },
            body: JSON.stringify({
              context: {
                client: {
                  clientName: 'WEB',
                  clientVersion: '2.20240201.00.00',
                  hl: 'ar',
                  gl: 'SA'
                }
              },
              query
            })
          },
          3500
        );

        if (ytResponse.ok) {
          const data = (await ytResponse.json()) as {
            contents?: {
              twoColumnSearchResultsRenderer?: {
                primaryContents?: {
                  sectionListRenderer?: {
                    contents?: Array<{
                      itemSectionRenderer?: {
                        contents?: Array<{ videoRenderer?: Record<string, unknown> }>;
                      };
                    }>;
                  };
                };
              };
            };
          };
          const sections =
            data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
          const formatted: YouTubeSearchResultItem[] = [];

          for (const sec of sections) {
            const items = sec.itemSectionRenderer?.contents || [];
            for (const item of items) {
              const v = item.videoRenderer as
                | {
                    videoId?: string;
                    title?: { runs?: Array<{ text?: string }>; simpleText?: string };
                    thumbnail?: { thumbnails?: Array<{ url?: string }> };
                    lengthText?: { simpleText?: string };
                    ownerText?: { runs?: Array<{ text?: string }> };
                    viewCountText?: { simpleText?: string; runs?: Array<{ text?: string }> };
                    publishedTimeText?: { simpleText?: string };
                  }
                | undefined;
              if (v?.videoId && typeof v.videoId === 'string') {
                const videoId = v.videoId;
                const title = v.title?.runs?.map((r) => r.text || '').join('') || v.title?.simpleText || query;
                const thumbnail =
                  v.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
                  `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
                const duration = v.lengthText?.simpleText || '';
                const channelTitle = v.ownerText?.runs?.map((r) => r.text || '').join('') || 'قناة يوتيوب';
                const views =
                  v.viewCountText?.simpleText ||
                  (v.viewCountText?.runs ? v.viewCountText.runs.map((r) => r.text || '').join('') : '');
                const uploadedAt = v.publishedTimeText?.simpleText || '';

                formatted.push({
                  id: videoId,
                  title,
                  thumbnail,
                  duration,
                  channelTitle,
                  views,
                  uploadedAt,
                  url: `https://www.youtube.com/watch?v=${videoId}`
                });
              }
            }
          }

          if (formatted.length > 0) {
            return cacheAndRespond(formatted.slice(0, 25));
          }
        }
      } catch {}

      // Parallel Fallbacks: youtube-sr & Invidious race concurrently so user never waits sequentially
      const searchWithSr = async (): Promise<YouTubeSearchResultItem[]> => {
        const srResults = await withPromiseTimeout(
          YouTubeSR.search(query, { limit: 20, type: 'video', safeSearch: true }),
          4000
        );
        if (!Array.isArray(srResults) || srResults.length === 0) throw new Error('empty');
        const mapped = srResults
          .filter((v) => Boolean(v?.id))
          .map((v) => ({
            id: v.id || '',
            title: v.title || query,
            thumbnail: v.thumbnail?.url || `https://img.youtube.com/vi/${v.id}/hqdefault.jpg`,
            duration: v.durationFormatted || '',
            channelTitle: v.channel?.name || 'قناة يوتيوب',
            views: v.views ? `${Number(v.views).toLocaleString()} مشاهدة` : '',
            uploadedAt: v.uploadedAt || '',
            url: `https://www.youtube.com/watch?v=${v.id}`
          }));
        if (mapped.length === 0) throw new Error('empty');
        return mapped;
      };

      const searchWithInvidious = async (): Promise<YouTubeSearchResultItem[]> => {
        const invidiousRes = await fetchWithTimeout(
          `https://inv.tux.pizza/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
          { headers: { Accept: 'application/json' } },
          4000
        );
        if (!invidiousRes.ok) throw new Error('http_error');
        const invData = (await invidiousRes.json()) as Array<{
          videoId?: string;
          title?: string;
          videoThumbnails?: Array<{ url?: string }>;
          lengthSeconds?: number;
          author?: string;
          viewCount?: number;
          publishedText?: string;
        }>;
        if (!Array.isArray(invData) || invData.length === 0) throw new Error('empty');
        const invResults = invData
          .slice(0, 20)
          .map((v) => ({
            id: v.videoId || '',
            title: v.title || query,
            thumbnail: v.videoThumbnails?.[0]?.url || `https://img.youtube.com/vi/${v.videoId}/hqdefault.jpg`,
            duration: v.lengthSeconds
              ? `${Math.floor(v.lengthSeconds / 60)}:${String(v.lengthSeconds % 60).padStart(2, '0')}`
              : '',
            channelTitle: v.author || 'قناة يوتيوب',
            views: v.viewCount ? `${v.viewCount.toLocaleString()} مشاهدة` : '',
            uploadedAt: v.publishedText || '',
            url: `https://www.youtube.com/watch?v=${v.videoId}`
          }))
          .filter((v) => Boolean(v.id));
        if (invResults.length === 0) throw new Error('empty');
        return invResults;
      };

      try {
        const fastFallback = await Promise.any([searchWithSr(), searchWithInvidious()]);
        return cacheAndRespond(fastFallback);
      } catch {}

      return res.json({ success: true, results: [] });
    } catch (err: unknown) {
      console.error('[YouTube Search] Search error handled safely:', err instanceof Error ? err.message : String(err));
      return res.json({
        success: true,
        results: [],
        warning: 'تعذر الاتصال بخدمة البحث مؤقتاً، يمكنك لصق رابط الفيديو مباشرة في الحائط.'
      });
    }
  });
}
