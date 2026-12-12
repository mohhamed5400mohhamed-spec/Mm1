import React, { useEffect, useRef } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  LogOut,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { User, RoomLiveBroadcastState } from '../types/chat';
import type { LiveBroadcastAudioManager } from '../utils/liveBroadcastMedia';
import type { FloatingMediaItem } from './FloatingMediaPlayer';
import { optimizeCloudinaryImageUrl } from '../utils/mediaUrl';

interface LiveBroadcastPanelsProps {
  currentUser: User;
  falconIcon: string;
  bannersReady: boolean;
  socket: Socket | null;
  isBroadcastingLive: boolean;
  isLiveMinimized: boolean;
  setIsLiveMinimized: React.Dispatch<React.SetStateAction<boolean>>;
  liveMediaStream: MediaStream | null;
  liveViewerCount: number;
  isLiveCameraOff: boolean;
  isLiveScreenSharing: boolean;
  isLiveMicMuted: boolean;
  liveFloatingReactions: Array<{ id: string; emoji: string; left: number }>;
  localLiveVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  captureLiveVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  handleStopLiveBroadcast: () => void;
  handleFlipLiveCamera: () => void;
  handleToggleLiveScreenShare: () => void;
  handleToggleLiveCamera: () => void;
  handleToggleLiveMic: () => void;
  isWatchingLive: boolean;
  activeRoomLiveBroadcast: RoomLiveBroadcastState | null;
  isLiveViewerMuted: boolean;
  setIsLiveViewerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  liveAudioBlocked: boolean;
  setLiveAudioBlocked: React.Dispatch<React.SetStateAction<boolean>>;
  setIsWatchingLive: React.Dispatch<React.SetStateAction<boolean>>;
  liveRemoteVideoFrame: string | null;
  liveRemoteVideoStream: MediaStream | null;
  liveAudioManagerRef: React.MutableRefObject<LiveBroadcastAudioManager | null>;
  keepAlivePlayerEnabled: boolean;
  floatingVideoStateRef: React.MutableRefObject<FloatingMediaItem | null>;
  handleSendLiveReaction: (emoji: string) => void;
  getUserBanner: (username?: string, fallback?: string) => string | undefined;
  getUserDisplayName: (username?: string, fallback?: string) => string;
}

export const LiveBroadcastPanels: React.FC<LiveBroadcastPanelsProps> = ({
  currentUser,
  falconIcon,
  bannersReady,
  socket: _socket,
  isBroadcastingLive,
  isLiveMinimized,
  setIsLiveMinimized,
  liveMediaStream,
  liveViewerCount,
  isLiveCameraOff,
  isLiveScreenSharing,
  isLiveMicMuted,
  liveFloatingReactions,
  localLiveVideoRef,
  captureLiveVideoRef,
  handleStopLiveBroadcast,
  handleFlipLiveCamera,
  handleToggleLiveScreenShare,
  handleToggleLiveCamera,
  handleToggleLiveMic,
  isWatchingLive,
  activeRoomLiveBroadcast,
  isLiveViewerMuted,
  setIsLiveViewerMuted,
  liveAudioBlocked,
  setLiveAudioBlocked,
  setIsWatchingLive: _setIsWatchingLive,
  liveRemoteVideoFrame,
  liveRemoteVideoStream,
  liveAudioManagerRef,
  keepAlivePlayerEnabled: _keepAlivePlayerEnabled,
  floatingVideoStateRef: _floatingVideoStateRef,
  handleSendLiveReaction,
  getUserBanner,
  getUserDisplayName
}) => {
  const remoteLiveVideoRef = useRef<HTMLVideoElement | null>(null);
  const hasWebRtcVideo = Boolean(
    liveRemoteVideoStream &&
      liveRemoteVideoStream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Ensure lazy mount / mode toggle always attaches liveMediaStream to video elements
  useEffect(() => {
    if (!liveMediaStream) return;
    if (localLiveVideoRef.current && localLiveVideoRef.current.srcObject !== liveMediaStream) {
      localLiveVideoRef.current.srcObject = liveMediaStream;
      localLiveVideoRef.current.play().catch(() => {});
    }
    if (captureLiveVideoRef.current && captureLiveVideoRef.current.srcObject !== liveMediaStream) {
      captureLiveVideoRef.current.srcObject = liveMediaStream;
      captureLiveVideoRef.current.play().catch(() => {});
    }
  }, [liveMediaStream, isBroadcastingLive, isLiveMinimized, localLiveVideoRef, captureLiveVideoRef]);

  useEffect(() => {
    const el = remoteLiveVideoRef.current;
    if (!el) return;
    if (el.srcObject !== liveRemoteVideoStream) {
      el.srcObject = liveRemoteVideoStream;
    }
    if (liveRemoteVideoStream) {
      el.play().catch(() => {});
    }
  }, [liveRemoteVideoStream, isWatchingLive]);

  return (
    <>
      {isBroadcastingLive && (
        <>
          <video
            ref={captureLiveVideoRef}
            autoPlay
            playsInline
            muted
            className="fixed bottom-0 right-0 w-8 h-8 opacity-[0.01] pointer-events-none -z-10"
          />
          {!isLiveMinimized ? (
            <div className="mx-2 mt-2 z-30 bg-slate-950/95 border-2 border-red-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-white animate-in slide-in-from-top-3 duration-200">
              <div className="bg-gradient-to-r from-red-600 via-rose-600 to-red-700 px-3 py-2 flex items-center justify-between shadow-md">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-white ring-2 ring-rose-300/70" />
                  <span className="font-black text-xs">🔴 بثك مباشر الآن للغرفة</span>
                  <span className="bg-black/40 px-2 py-0.5 rounded-full text-[10px] font-mono text-amber-300 flex items-center gap-1">
                    <Eye className="w-3 h-3" />
                    <span>{liveViewerCount}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsLiveMinimized(true)}
                    className="p-1 rounded-lg bg-black/30 hover:bg-black/50 text-white cursor-pointer transition-colors"
                    title="تصغير إلى نافذة عائمة ومتابعة الدردشة"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleStopLiveBroadcast}
                    className="px-2 py-0.5 bg-black/40 hover:bg-black/60 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors flex items-center gap-1"
                    title="إنهاء البث"
                  >
                    <span>إنهاء ⏹️</span>
                  </button>
                </div>
              </div>

              <div className="relative w-full h-48 sm:h-56 bg-black flex items-center justify-center overflow-hidden">
                <video
                  ref={localLiveVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${isLiveCameraOff ? 'hidden' : 'block'}`}
                />
                {isLiveCameraOff && (
                  <div className="flex flex-col items-center justify-center gap-2 text-slate-400 p-4 text-center">
                    <Camera className="w-10 h-10 text-slate-500" />
                    <span className="text-xs font-bold">الكاميرا مغلقة مؤقتاً</span>
                  </div>
                )}

                <div className="absolute inset-0 pointer-events-none overflow-hidden">
                  {liveFloatingReactions.map((r) => (
                    <div
                      key={r.id}
                      style={{ left: `${r.left}%` }}
                      className="absolute bottom-2 text-2xl animate-float-up pointer-events-none drop-shadow-lg"
                    >
                      {r.emoji}
                    </div>
                  ))}
                </div>

                <div className="absolute top-2 right-2 bg-black/60 backdrop-blur-xs px-2 py-0.5 rounded-full text-[10px] text-amber-300 font-bold border border-amber-500/40">
                  مباشر 🔴 {currentUser.username}
                </div>
              </div>

              <div className="p-2 bg-slate-900 border-t border-slate-800 flex items-center justify-around gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={handleFlipLiveCamera}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold flex flex-col items-center gap-0.5 flex-1 cursor-pointer transition-colors"
                  title="تبديل الكاميرا (أمامية / خلفية)"
                >
                  <Camera className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-[9px]">تبديل</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleLiveScreenShare}
                  className={`p-1.5 rounded-xl font-bold flex flex-col items-center gap-0.5 flex-1 cursor-pointer transition-colors ${
                    isLiveScreenSharing ? 'bg-indigo-600 text-white border border-indigo-400' : 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                  }`}
                  title="مشاركة شاشة الجهاز في البث المباشر"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span className="text-[9px]">{isLiveScreenSharing ? 'الكاميرا' : 'شاشة'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleLiveCamera}
                  className={`p-1.5 rounded-xl font-bold flex flex-col items-center gap-0.5 flex-1 cursor-pointer transition-colors ${
                    isLiveCameraOff ? 'bg-red-950 text-red-300 border border-red-700' : 'bg-slate-800 hover:bg-slate-700 text-white'
                  }`}
                  title="إيقاف / تشغيل الكاميرا"
                >
                  {isLiveCameraOff ? <EyeOff className="w-3.5 h-3.5 text-red-400" /> : <Eye className="w-3.5 h-3.5 text-emerald-400" />}
                  <span className="text-[9px]">{isLiveCameraOff ? 'فتح الكاميرا' : 'كتم الكاميرا'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleLiveMic}
                  className={`p-1.5 rounded-xl font-bold flex flex-col items-center gap-0.5 flex-1 cursor-pointer transition-colors ${
                    isLiveMicMuted ? 'bg-red-950 text-red-300 border border-red-700' : 'bg-slate-800 hover:bg-slate-700 text-white'
                  }`}
                  title="كتم / تشغيل المايك"
                >
                  {isLiveMicMuted ? <MicOff className="w-3.5 h-3.5 text-red-400" /> : <Mic className="w-3.5 h-3.5 text-emerald-400" />}
                  <span className="text-[9px]">{isLiveMicMuted ? 'تفعيل الصوت' : 'كتم المايك'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleStopLiveBroadcast}
                  className="p-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black flex flex-col items-center gap-0.5 flex-1 cursor-pointer transition-colors"
                  title="إنهاء البث"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="text-[9px]">إنهاء</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              onClick={() => setIsLiveMinimized(false)}
              className="fixed bottom-16 right-4 z-40 w-24 h-32 bg-black rounded-2xl border-2 border-red-500 shadow-2xl overflow-hidden cursor-pointer flex flex-col animate-in zoom-in-95 group hover:scale-105 transition-transform"
              title="انقر لتوسيع البث المباشر"
            >
              <video
                ref={localLiveVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${isLiveCameraOff ? 'hidden' : 'block'}`}
              />
              {isLiveCameraOff && (
                <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-300 gap-1 px-1">
                  <EyeOff className="w-5 h-5 text-red-400" />
                  <span className="text-[9px] font-bold text-center leading-tight">الكاميرا مغلقة</span>
                </div>
              )}
              <div className="absolute top-1 right-1 bg-red-600 text-white px-1.5 py-0.2 rounded-full text-[9px] font-black flex items-center gap-0.5">
                <span>🔴</span>
                <span>بثي</span>
              </div>
              <div className="absolute bottom-1 inset-x-1 bg-black/75 text-center text-[9px] text-amber-300 font-bold rounded py-0.5">
                👁️ {liveViewerCount}
              </div>
            </div>
          )}
        </>
      )}

      {isWatchingLive && activeRoomLiveBroadcast && (
        <div className="mx-2 mt-2 z-30 bg-slate-950/95 border-2 border-amber-500 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-white animate-in slide-in-from-top-3 duration-200">
          <div className="bg-gradient-to-r from-red-700 via-rose-700 to-amber-700 px-3 py-2 flex items-center justify-between shadow-md">
            <div className="flex items-center gap-2">
              <img
                src={optimizeCloudinaryImageUrl(activeRoomLiveBroadcast.broadcasterAvatar, { isAvatar: true }) || activeRoomLiveBroadcast.broadcasterAvatar || falconIcon}
                alt={activeRoomLiveBroadcast.broadcasterUsername}
                className="w-7 h-7 rounded-full object-cover border border-amber-400"
              />
              <div>
                <div className="font-bold text-xs flex items-center gap-1">
                  {(() => {
                    const bBanner = bannersReady ? getUserBanner(activeRoomLiveBroadcast.broadcasterUsername) : null;
                    if (bBanner) {
                      return (
                        <img
                          src={optimizeCloudinaryImageUrl(bBanner, { maxWidth: 150, quality: 'low' }) || bBanner}
                          alt={activeRoomLiveBroadcast.broadcasterUsername}
                          className="h-5 max-h-[22px] max-w-[130px] object-contain rounded inline-block"
                        />
                      );
                    }
                    return <span>{getUserDisplayName(activeRoomLiveBroadcast.broadcasterUsername, activeRoomLiveBroadcast.broadcasterDisplayName)}</span>;
                  })()}
                  {activeRoomLiveBroadcast.broadcasterFlag && <span>{activeRoomLiveBroadcast.broadcasterFlag}</span>}
                  <span className="bg-red-600 text-white text-[9px] px-1 rounded font-black">🔴 مباشر</span>
                </div>
                <div className="text-[10px] text-amber-200/80 flex items-center gap-1 font-mono">
                  <Eye className="w-3 h-3 text-amber-400" />
                  <span>{liveViewerCount} يشاهدون</span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const next = !isLiveViewerMuted;
                  setIsLiveViewerMuted(next);
                  liveAudioManagerRef.current?.setViewerMuted(next);
                  if (!next) setLiveAudioBlocked(false);
                }}
                className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                  isLiveViewerMuted
                    ? 'bg-red-600/80 hover:bg-red-600 text-white'
                    : 'bg-black/40 hover:bg-black/60 text-amber-300'
                }`}
                title={isLiveViewerMuted ? 'تشغيل صوت البث' : 'كتم صوت البث'}
              >
                {isLiveViewerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleStopLiveBroadcast}
                className="w-7 h-7 rounded-lg bg-black/40 hover:bg-black/60 text-white flex items-center justify-center cursor-pointer transition-colors"
                title="إغلاق شاشة البث"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="relative w-full h-52 sm:h-60 bg-black flex items-center justify-center overflow-hidden">
            {hasWebRtcVideo ? (
              <video
                ref={remoteLiveVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain bg-black"
              />
            ) : liveRemoteVideoFrame ? (
              <img
                src={liveRemoteVideoFrame}
                alt="بث مباشر"
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 text-amber-200/70 p-4 text-center">
                <div className="w-8 h-8 rounded-full border-2 border-red-500 border-t-transparent animate-spin" />
                <span className="text-xs font-bold">جاري استقبال إشارة البث المباشر 🔴...</span>
              </div>
            )}

            {liveAudioBlocked && !isLiveViewerMuted && (
              <button
                type="button"
                onClick={() => {
                  liveAudioManagerRef.current?.unlockPlayback().catch(() => {});
                }}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black shadow-xl flex items-center gap-1.5 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>اضغط هنا لتفعيل صوت البث المباشر 🔊</span>
              </button>
            )}

            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              {liveFloatingReactions.map((r) => (
                <div
                  key={r.id}
                  style={{ left: `${r.left}%` }}
                  className="absolute bottom-2 text-2xl animate-float-up pointer-events-none drop-shadow-lg"
                >
                  {r.emoji}
                </div>
              ))}
            </div>
          </div>

          <div className="p-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between gap-1.5 overflow-x-auto">
            <span className="text-[10px] text-amber-300 font-bold shrink-0">تفاعل:</span>
            <div className="flex items-center gap-1.5 flex-1 justify-around">
              {['❤️', '🔥', '👏', '🦅', '👑', '🌹', '😍', '🎉'].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleSendLiveReaction(emoji)}
                  className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 active:scale-125 transition-transform flex items-center justify-center text-base cursor-pointer shadow-xs"
                  title={`إرسال ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
