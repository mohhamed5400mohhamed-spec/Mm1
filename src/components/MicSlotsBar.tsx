import React, { memo, useEffect, useState } from 'react';
import { Mic, VolumeX } from 'lucide-react';
import type { MicSlot, User } from '../types/chat';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';

let currentMicVolume = 0;
const micVolumeListeners = new Set<(volume: number) => void>();

export function getLatestMicVolume(): number {
  return currentMicVolume;
}

export function publishMicVolume(volume: number): void {
  const next = Number.isFinite(volume) ? volume : 0;
  if (next === currentMicVolume) return;
  currentMicVolume = next;
  micVolumeListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {}
  });
}

export interface MicSlotsBarProps {
  micSlots: MicSlot[];
  micTurnTimers: Record<number, { endsAt: number; totalSeconds: number; username: string }>;
  currentUserId: string;
  currentUserUsername: string;
  sharedMusicIsActive: boolean;
  sharedMusicIsPlaying: boolean;
  isLightTheme: boolean;
  bannersReady: boolean;
  falconIcon: string;
  getUserBanner: (username?: string, fallbackUrl?: string) => string | undefined;
  getUserDisplayName: (username?: string, fallbackDisplayName?: string) => string;
  onSelectOccupiedSlot: (slotNumber: number, slotUser: User | null) => void;
  onTakeMic: (slotNumber: number) => void;
}

export const MicSlotsBar: React.FC<MicSlotsBarProps> = memo(({
  micSlots,
  micTurnTimers,
  currentUserId,
  currentUserUsername,
  sharedMusicIsActive,
  sharedMusicIsPlaying,
  isLightTheme,
  bannersReady,
  falconIcon,
  getUserBanner,
  getUserDisplayName,
  onSelectOccupiedSlot,
  onTakeMic
}) => {
  const [isSelfMicActive, setIsSelfMicActive] = useState<boolean>(() => currentMicVolume > 12);
  const [micClockNow, setMicClockNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const sync = (vol: number) => {
      const next = vol > 12;
      setIsSelfMicActive((prev) => (prev === next ? prev : next));
    };
    micVolumeListeners.add(sync);
    sync(currentMicVolume);
    return () => {
      micVolumeListeners.delete(sync);
    };
  }, []);

  const hasActiveMicTimers = Object.keys(micTurnTimers).length > 0;
  useEffect(() => {
    if (!hasActiveMicTimers) return;
    setMicClockNow(Date.now());
    const id = window.setInterval(() => {
      setMicClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveMicTimers]);

  const isMusicBroadcasting = Boolean(sharedMusicIsActive && sharedMusicIsPlaying);

  return (
    <div className="flex-1 min-w-0 grid grid-cols-5 gap-0.5 sm:gap-1 px-0.5">
      {micSlots.map((slot) => {
        const isOccupied = !!slot.user;
        const isMe =
          isOccupied &&
          (slot.user?.id === currentUserId ||
            (Boolean(currentUserUsername) &&
              slot.user?.username?.toLowerCase() === currentUserUsername.toLowerCase()));
        const isSpeaking = isMe
          ? (isSelfMicActive && !slot.user?.isMuted) || isMusicBroadcasting
          : slot.user?.isSpeaking;

        return (
          <button
            key={slot.slotNumber}
            onClick={() => {
              if (isOccupied) {
                onSelectOccupiedSlot(slot.slotNumber, slot.user);
              } else {
                onTakeMic(slot.slotNumber);
              }
            }}
            title={
              isMe
                ? 'مايكك الخاص - اضغط لكتم/تفعيل الصوت أو إفلات المايك'
                : isOccupied
                ? `مايك ${slot.slotNumber}: ${slot.user?.username} - انقر للخيارات (سحب/كتم المايك)`
                : `مايك ${slot.slotNumber} فارغ - اضغط للصعود`
            }
            className={`h-7 rounded-md border flex flex-col items-center justify-center relative transition-all cursor-pointer overflow-hidden ${
              isMe
                ? 'bg-emerald-700 border-emerald-400 text-white shadow-sm'
                : isOccupied
                ? isSpeaking
                  ? 'bg-amber-600 border-amber-300 text-white ring-2 ring-emerald-400'
                  : isLightTheme
                  ? 'bg-white/95 border-slate-300 text-slate-900 shadow-2xs'
                  : 'bg-[#2a241e] border-amber-600/60 text-amber-200'
                : isLightTheme
                ? 'bg-white/80 border-slate-300 text-slate-600 hover:bg-white hover:border-slate-400'
                : 'bg-[#151b24] border-slate-700 text-slate-400 hover:border-slate-500'
            }`}
          >
            {isOccupied ? (
              <div className="relative w-full h-full flex flex-col items-center justify-center">
                <div className="flex items-center gap-0.5 justify-center">
                  <img
                    src={optimizeCloudinaryImageUrl(slot.user?.avatarUrl, { isAvatar: true }) || slot.user?.avatarUrl || falconIcon}
                    alt={slot.user?.username}
                    className={`w-3.5 h-3.5 rounded-full object-cover border transition-all ${
                      isSpeaking
                        ? 'border-amber-300 ring-2 ring-emerald-400 scale-105'
                        : isMe
                        ? 'border-emerald-300'
                        : 'border-slate-400'
                    }`}
                  />
                  {slot.user?.giftBadges?.[0]?.trim() && (
                    <img
                      src={optimizeCloudinaryImageUrl(slot.user.giftBadges[0].trim(), { maxWidth: 32, quality: 'low' }) || slot.user.giftBadges[0].trim()}
                      alt="هدية"
                      title="هدية مرافقة"
                      className="w-3 h-3 object-contain shrink-0 drop-shadow-xs"
                    />
                  )}
                </div>
                {(() => {
                  const slotBanner = bannersReady && slot.user ? getUserBanner(slot.user.username, slot.user.nameBannerUrl) : undefined;
                  if (slotBanner) {
                    return (
                      <img
                        src={optimizeCloudinaryImageUrl(slotBanner, { maxWidth: 80, quality: 'low' }) || slotBanner}
                        alt={slot.user?.username}
                        className="h-2 max-w-[44px] object-contain rounded"
                      />
                    );
                  }
                  return (
                    <span
                      className={`text-[7px] font-bold truncate max-w-full px-0.5 leading-none ${
                        isMe || isSpeaking || !isLightTheme ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {isMe ? 'مايكك' : Array.from(getUserDisplayName(slot.user?.username, slot.user?.displayName)).slice(0, 5).join('')}
                    </span>
                  );
                })()}
                {isSpeaking && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400 ring-2 ring-emerald-300/60" />
                )}
                {(() => {
                  const timer = micTurnTimers[slot.slotNumber];
                  if (!timer || !timer.endsAt || timer.endsAt <= micClockNow) return null;
                  const rem = Math.max(0, Math.ceil((timer.endsAt - micClockNow) / 1000));
                  const mins = Math.floor(rem / 60);
                  const secs = rem % 60;
                  return (
                    <span
                      className={`absolute top-0 left-0 px-0.5 rounded-br text-[6.5px] font-mono font-black leading-tight ${
                        rem <= 10 ? 'bg-rose-600 text-white ring-1 ring-rose-300' : 'bg-black/70 text-amber-200'
                      }`}
                    >
                      {mins}:{secs < 10 ? `0${secs}` : secs}
                    </span>
                  );
                })()}
                <div className="absolute bottom-0 right-0 p-0.5 rounded-full bg-black/75">
                  {slot.user?.isMuted ? (
                    <VolumeX className="w-2 h-2 text-rose-400" />
                  ) : (
                    <Mic className={`w-2 h-2 ${isSpeaking ? 'text-amber-300' : 'text-emerald-400'}`} />
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-0.5">
                <Mic className={`w-3.5 h-3.5 ${isLightTheme ? 'text-slate-600' : 'text-slate-400'}`} />
                <span className="text-[9px] font-bold leading-none">{slot.slotNumber}</span>
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
});

MicSlotsBar.displayName = 'MicSlotsBar';
