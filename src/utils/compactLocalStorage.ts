/**
 * Pure compaction helpers to keep browser localStorage strictly within a tiny
 * long-term footprint (a few KB total, never bloating across months of chat use).
 */

export const STARRED_MESSAGES_LOCAL_CAP = 20;
export const STARRED_MESSAGES_LOCAL_MAX_BYTES = 4096;
export const STARRED_TEXT_MAX_LEN = 160;

export const BG_ASPECT_MAX_ENTRIES = 80;
export const BG_ASPECT_MAX_BYTES = 4096;

export const PM_FOLDER_LOCAL_CAP = 40;
export const PM_FOLDER_LOCAL_MAX_BYTES = 2048;

export const IGNORED_USERS_LOCAL_CAP = 80;
export const IGNORED_USERS_LOCAL_MAX_BYTES = 3072;

export interface CompactStarredMessage {
  id: string;
  username: string;
  displayName?: string;
  text: string;
  time: string;
}

export function compactStarredMessagesForStorage(
  items: unknown[],
  maxItems = STARRED_MESSAGES_LOCAL_CAP,
  maxBytes = STARRED_MESSAGES_LOCAL_MAX_BYTES
): CompactStarredMessage[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const cap = Math.max(1, maxItems);
  const seen = new Set<string>();
  const out: CompactStarredMessage[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 80) : '';
    const username = typeof rec.username === 'string' ? rec.username.trim().slice(0, 64) : '';
    if (!id || !username || seen.has(id)) continue;
    seen.add(id);

    const rawText = typeof rec.text === 'string' ? rec.text.trim() : '';
    const text =
      rawText.length > STARRED_TEXT_MAX_LEN
        ? `${rawText.slice(0, STARRED_TEXT_MAX_LEN - 1)}…`
        : rawText;
    const time = typeof rec.time === 'string' ? rec.time.trim().slice(0, 32) : '';
    const displayName =
      typeof rec.displayName === 'string' && rec.displayName.trim()
        ? rec.displayName.trim().slice(0, 64)
        : undefined;

    out.push({
      id,
      username,
      ...(displayName && displayName !== username ? { displayName } : {}),
      text,
      time
    });
    if (out.length >= cap) break;
  }

  while (out.length > 0) {
    try {
      if (JSON.stringify(out).length <= maxBytes) break;
    } catch {
      break;
    }
    out.pop();
  }
  return out;
}

export function compactBgDimensionsEntries(
  entries: Iterable<[string, number]>,
  maxEntries = BG_ASPECT_MAX_ENTRIES,
  maxBytes = BG_ASPECT_MAX_BYTES
): Record<string, number> {
  const validPairs: Array<[string, number]> = [];
  for (const [key, val] of entries) {
    if (typeof key !== 'string' || !key || key.startsWith('data:') || key.length > 260) continue;
    if (!Number.isFinite(val) || val <= 0) continue;
    validPairs.push([key, Number(Math.max(0.25, Math.min(12, val)).toFixed(4))]);
  }

  // Keep only the most recent `maxEntries` entries (Map insertion order puts newest at the end)
  const bounded = validPairs.slice(-Math.max(1, maxEntries));
  const out: Record<string, number> = {};
  for (const [k, v] of bounded) {
    out[k] = v;
  }

  const keys = Object.keys(out);
  let startIdx = 0;
  while (startIdx < keys.length) {
    try {
      if (JSON.stringify(out).length <= maxBytes) break;
    } catch {
      break;
    }
    delete out[keys[startIdx]];
    startIdx += 1;
  }
  return out;
}

export function compactStringListForStorage(
  items: unknown[],
  maxEntries = PM_FOLDER_LOCAL_CAP,
  maxBytes = PM_FOLDER_LOCAL_MAX_BYTES
): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const cap = Math.max(1, maxEntries);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of items) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 64);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= cap) break;
  }

  while (out.length > 0) {
    try {
      if (JSON.stringify(out).length <= maxBytes) break;
    } catch {
      break;
    }
    out.pop();
  }
  return out;
}
