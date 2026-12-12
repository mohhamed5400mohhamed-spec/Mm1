import crypto from 'crypto';
import { sharedClusterStore } from '../cluster/sharedClusterStore.ts';

export interface RaiseHandEntry {
  userId: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  requestedAt: number;
}

export interface WatchTogetherState {
  room?: string;
  videoId: string;
  url?: string;
  title: string;
  mediaType?: 'youtube' | 'audio';
  youtubeId?: string;
  isPlaying: boolean;
  positionSeconds: number;
  positionSec?: number;
  updatedBy: string;
  hostUsername?: string;
  hostDisplayName?: string;
  updatedAt?: number;
}

export interface RoomMicTimerInfo {
  slotNumber: number;
  username: string;
  startedAt: number;
  maxDurationSeconds: number;
  expiresAt: number | null;
}

// LiveKit SFU configuration (if configured in environment, enables large-room SFU scaling; otherwise seamless Mesh fallback)
export function getSfuCapabilities() {
  const livekitUrl = String(process.env.LIVEKIT_URL || '').trim();
  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  const enabled = Boolean(livekitUrl && apiKey && apiSecret);
  return {
    sfuEnabled: enabled,
    provider: enabled ? 'livekit' : 'webrtc-mesh',
    maxRecommendedMeshListeners: 14,
    maxPcmFallbackSubscribersPerRoom: 8,
    livekitUrl: enabled ? livekitUrl : undefined
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function createLiveKitRoomToken(params: {
  roomName: string;
  identity: string;
  displayName?: string;
  canPublish: boolean;
  ttlSeconds?: number;
}): { token: string; url: string } | null {
  const livekitUrl = String(process.env.LIVEKIT_URL || '').trim();
  const apiKey = String(process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = String(process.env.LIVEKIT_API_SECRET || '').trim();
  if (!livekitUrl || !apiKey || !apiSecret) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(86400, params.ttlSeconds || 7200));

  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: apiKey,
      sub: params.identity,
      name: params.displayName || params.identity,
      nbf: nowSec - 10,
      exp: nowSec + ttl,
      video: {
        room: params.roomName,
        roomJoin: true,
        canPublish: params.canPublish,
        canSubscribe: true,
        canPublishData: true
      }
    })
  );
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest()
  );

  return {
    token: `${header}.${payload}.${signature}`,
    url: livekitUrl
  };
}

// Per-room Raise Hand Queue
const roomRaiseHandQueues = new Map<string, RaiseHandEntry[]>();

export function getRaiseHandQueue(roomId: string): RaiseHandEntry[] {
  return [...(roomRaiseHandQueues.get(roomId) || [])];
}

export function setRaiseHandQueueState(roomId: string, entries: RaiseHandEntry[] | null | undefined): RaiseHandEntry[] {
  const next = Array.isArray(entries) ? entries.slice(0, 30) : [];
  if (next.length === 0) roomRaiseHandQueues.delete(roomId);
  else roomRaiseHandQueues.set(roomId, next);
  return getRaiseHandQueue(roomId);
}

export function getAllRaiseHandQueues(): Record<string, RaiseHandEntry[]> {
  const out: Record<string, RaiseHandEntry[]> = {};
  for (const [roomId, list] of roomRaiseHandQueues.entries()) {
    if (list && list.length > 0) out[roomId] = [...list];
  }
  return out;
}

export function addRaiseHandRequest(roomId: string, entry: RaiseHandEntry): RaiseHandEntry[] {
  const list = roomRaiseHandQueues.get(roomId) || [];
  if (!list.some((e) => e.username.toLowerCase() === entry.username.toLowerCase())) {
    list.push(entry);
    const next = list.slice(0, 30);
    roomRaiseHandQueues.set(roomId, next);
    void sharedClusterStore.syncClusterRaiseHandQueue(
      roomId,
      next as unknown as Array<Record<string, unknown>>
    );
  }
  return getRaiseHandQueue(roomId);
}

export function removeRaiseHandRequest(roomId: string, usernameOrId: string): RaiseHandEntry[] {
  const list = roomRaiseHandQueues.get(roomId) || [];
  const clean = String(usernameOrId || '').trim().toLowerCase();
  const next = list.filter((e) => e.username.toLowerCase() !== clean && e.userId !== usernameOrId);
  if (next.length === 0) roomRaiseHandQueues.delete(roomId);
  else roomRaiseHandQueues.set(roomId, next);
  if (next.length !== list.length) {
    void sharedClusterStore.syncClusterRaiseHandQueue(
      roomId,
      next as unknown as Array<Record<string, unknown>>
    );
  }
  return getRaiseHandQueue(roomId);
}

export function clearUserRaiseHandEverywhere(usernameOrId: string): string[] {
  const affected: string[] = [];
  const clean = String(usernameOrId || '').trim().toLowerCase();
  for (const [roomId, list] of roomRaiseHandQueues.entries()) {
    const next = list.filter((e) => e.username.toLowerCase() !== clean && e.userId !== usernameOrId);
    if (next.length !== list.length) {
      affected.push(roomId);
      if (next.length === 0) roomRaiseHandQueues.delete(roomId);
      else roomRaiseHandQueues.set(roomId, next);
      void sharedClusterStore.syncClusterRaiseHandQueue(
        roomId,
        next as unknown as Array<Record<string, unknown>>
      );
    }
  }
  return affected;
}

// Per-room Watch Together Synchronized Playback
const roomWatchTogetherMap = new Map<string, WatchTogetherState>();

export function getWatchTogetherState(roomId: string): WatchTogetherState | null {
  return roomWatchTogetherMap.get(roomId) || null;
}

export function setWatchTogetherState(roomId: string, state: WatchTogetherState | null): WatchTogetherState | null {
  if (!state) {
    roomWatchTogetherMap.delete(roomId);
    return null;
  }
  roomWatchTogetherMap.set(roomId, state);
  return state;
}

export function clearWatchTogetherHost(hostUsername: string, onlyRoom?: string): string[] {
  const cleanHost = String(hostUsername || '').trim().toLowerCase();
  if (!cleanHost) return [];
  const clearedRooms: string[] = [];
  for (const [roomId, st] of roomWatchTogetherMap.entries()) {
    if (onlyRoom && roomId !== onlyRoom) continue;
    if (st && st.videoId && st.hostUsername && st.hostUsername.trim().toLowerCase() === cleanHost) {
      roomWatchTogetherMap.delete(roomId);
      clearedRooms.push(roomId);
    }
  }
  return clearedRooms;
}

export function exportWatchTogetherStates(): Record<string, WatchTogetherState> {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  const out: Record<string, WatchTogetherState> = {};
  for (const [roomId, st] of roomWatchTogetherMap.entries()) {
    if (!st || !st.videoId) continue;
    if (typeof st.updatedAt === 'number' && st.updatedAt < cutoff) continue;
    out[roomId] = st;
  }
  return out;
}

export function hydrateWatchTogetherStates(data: Record<string, WatchTogetherState> | null | undefined): void {
  roomWatchTogetherMap.clear();
  if (!data || typeof data !== 'object') return;
  const now = Date.now();
  const cutoff = now - 12 * 60 * 60 * 1000;
  for (const [roomId, st] of Object.entries(data)) {
    if (!st || typeof st !== 'object' || !st.videoId) continue;
    const updatedAt = typeof st.updatedAt === 'number' ? st.updatedAt : now;
    if (updatedAt < cutoff) continue;
    const basePos = Math.max(0, Number(st.positionSeconds ?? st.positionSec ?? 0) || 0);
    const elapsedSec = st.isPlaying ? Math.max(0, (now - updatedAt) / 1000) : 0;
    const adjustedPos = Math.round((basePos + elapsedSec) * 10) / 10;
    roomWatchTogetherMap.set(roomId, {
      ...st,
      room: st.room || roomId,
      positionSeconds: adjustedPos,
      positionSec: adjustedPos,
      updatedAt: now
    });
  }
}

