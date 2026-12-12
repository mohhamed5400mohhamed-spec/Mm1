import { Socket } from 'socket.io-client';
import {
  encodeDownsampledWavBase64,
  getRuntimeIceServers,
  optimizeSdpForWeakNetworks,
  refreshIceServersFromApi
} from './audioMesh';
import {
  getEffectiveQualityProfile,
  reportWebRtcNetworkHealth,
  subscribeQualityProfile
} from './networkQualityEngine';
import type { MediaElementWithPlaysInline } from '../types/domExtensions';

type LiveSignalPayload =
  | RTCSessionDescriptionInit
  | { type?: 'offer' | 'answer'; sdp?: string; candidate?: RTCIceCandidateInit };

interface RtcStatsEntryLike {
  type?: string;
  nominated?: boolean;
  state?: string;
  currentRoundTripTime?: number;
  fractionLost?: number;
}

/**
 * Dual-Layer Real-Time Audio Engine for Live Room Broadcasts
 * ----------------------------------------------------------
 * Guarantees Live Broadcaster audio reaches every Live Viewer:
 * 1. Primary: WebRTC Opus peer audio over STUN/TURN (24kbps FEC+DTX, port 443 TLS)
 * 2. Automatic VPN/Firewall Fallback: Downsampled 16kHz PCM-WAV chunks relayed over HTTPS WebSocket
 *    whenever a viewer's WebRTC connection fails, stalls, or disconnects behind strict VPN/NAT.
 */
export class LiveBroadcastAudioManager {
  private socket: Socket;
  private room = 'الغرفة العامة';
  private role: 'idle' | 'broadcaster' | 'viewer' = 'idle';

  // Broadcaster state
  private localStream: MediaStream | null = null;
  private isMicMuted = false;
  private viewerPeers: Map<string, RTCPeerConnection> = new Map();
  private restartTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private pendingBroadcasterCandidates: Map<string, RTCIceCandidateInit[]> = new Map();
  private pcmCtx: AudioContext | null = null;
  private pcmSource: MediaStreamAudioSourceNode | null = null;
  private pcmProcessor: ScriptProcessorNode | null = null;
  private pcmWorkletNode: AudioWorkletNode | null = null;
  private pcmWorkletLoadedCtx: WeakSet<AudioContext> = new WeakSet();
  private pcmWorkletLoadPromises: WeakMap<AudioContext, Promise<void>> = new WeakMap();
  private pcmFallbackEpoch = 0;
  private pcmSilentGain: GainNode | null = null;
  private pcmBuffer: Float32Array[] = [];
  private pcmTotalSamples = 0;
  private isFallbackStreaming = false;
  private pcmFallbackExpireTimer: ReturnType<typeof setTimeout> | null = null;

  // Viewer state
  private broadcasterId: string | null = null;
  private viewerPc: RTCPeerConnection | null = null;
  private viewerRemoteFingerprint: string | null = null;
  private pendingViewerCandidates: RTCIceCandidateInit[] = [];
  private remoteStream: MediaStream | null = null;
  private remoteAudioEl: HTMLAudioElement | null = null;
  private playbackCtx: AudioContext | null = null;
  private nextFallbackPlayTime = 0;
  private fallbackPlayChain: Promise<void> = Promise.resolve();
  private viewerFallbackCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private viewerWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastFallbackRequestAt = 0;
  private liveLifecycleEpoch = 0;
  private videoFallbackDemand = false;
  public isViewerMuted = false;
  public autoplayBlocked = false;

  public onAutoplayBlocked?: (blocked: boolean) => void;
  public onRemoteVideoStream?: (stream: MediaStream | null) => void;
  public onVideoFallbackDemandChange?: (needed: boolean) => void;

  private listeners: Array<{ event: string; fn: (...args: unknown[]) => void }> = [];
  private unsubscribeQuality: (() => void) | null = null;
  private broadcasterStatsTimer: ReturnType<typeof setInterval> | null = null;

  constructor(socket: Socket) {
    this.socket = socket;
    this.attachSocketListeners();
    this.unsubscribeQuality = subscribeQualityProfile(() => {
      this.applyAdaptiveAudioBitrate();
    });
  }

  public isVideoFallbackNeeded(): boolean {
    return this.videoFallbackDemand;
  }

  private applyAdaptiveAudioBitrate() {
    if (this.role !== 'broadcaster' || this.viewerPeers.size === 0) return;
    const profile = getEffectiveQualityProfile();
    const targetAudioBps = Math.max(18000, Math.min(96000, profile.micAudioBitrateKbps * 1000));
    const targetVideoBps = Math.max(120000, Math.min(900000, profile.privateCallVideoMaxKbps * 1000));
    for (const pc of this.viewerPeers.values()) {
      pc.getSenders().forEach((sender) => {
        if (!sender.track) return;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
          if (sender.track.kind === 'audio') {
            params.encodings[0].maxBitrate = targetAudioBps;
          } else if (sender.track.kind === 'video') {
            params.encodings[0].maxBitrate = targetVideoBps;
          }
          sender.setParameters(params).catch(() => {});
        } catch {}
      });
    }
  }

  private on<T>(event: string, fn: (payload: T) => void) {
    const wrapped = (...args: unknown[]) => {
      fn(args[0] as T);
    };
    this.socket.on(event, wrapped);
    this.listeners.push({ event, fn: wrapped });
  }

  private attachSocketListeners() {
    this.on('liveViewerJoined', ({ viewerId }: { viewerId: string }) => {
      if (this.role !== 'broadcaster' || !viewerId || viewerId === this.socket.id) return;
      this.createBroadcasterPeerOffer(viewerId);
    });

    this.on('liveViewerLeft', ({ viewerId }: { viewerId: string }) => {
      if (this.role !== 'broadcaster' || !viewerId) return;
      this.closeBroadcasterPeer(viewerId);
    });

    this.on('enableLiveAudioFallback', () => {
      if (this.role === 'broadcaster' && this.localStream) {
        if (!this.isFallbackStreaming) {
          this.startPcmFallbackStreaming();
        }
        this.touchPcmFallbackTimer();
      }
    });

    this.on('disableLiveAudioFallback', () => {
      if (this.role === 'broadcaster') {
        this.stopPcmFallback();
      }
    });

    this.on('liveVideoFallbackDemand', ({ needed }: { needed?: boolean }) => {
      if (this.role === 'broadcaster') {
        this.videoFallbackDemand = Boolean(needed);
        this.onVideoFallbackDemandChange?.(this.videoFallbackDemand);
      }
    });

    this.on('liveBroadcasterReconnected', ({ broadcasterId }: { broadcasterId: string }) => {
      if (this.role === 'viewer' && broadcasterId) {
        this.closeViewerPeer();
        this.broadcasterId = broadcasterId;
        this.nextFallbackPlayTime = 0;
        this.requestFallback();
      }
    });

    this.on('liveSignal', async ({ senderId, signal }: { senderId: string; signal: LiveSignalPayload }) => {
      if (!senderId || senderId === this.socket.id || !signal) return;
      try {
        const sdpSignal = signal as RTCSessionDescriptionInit;
        const candSignal = signal as { candidate?: RTCIceCandidateInit };
        if (this.role === 'viewer' && sdpSignal.type === 'offer') {
          await this.handleViewerOffer(senderId, sdpSignal);
        } else if (this.role === 'broadcaster' && sdpSignal.type === 'answer') {
          const pc = this.viewerPeers.get(senderId);
          if (pc && pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(sdpSignal));
            const queued = this.pendingBroadcasterCandidates.get(senderId);
            if (queued?.length) {
              for (const c of queued) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              this.pendingBroadcasterCandidates.delete(senderId);
            }
          }
        } else if (candSignal.candidate) {
          if (this.role === 'viewer') {
            if (this.viewerPc && this.viewerPc.remoteDescription) {
              await this.viewerPc.addIceCandidate(new RTCIceCandidate(candSignal.candidate)).catch(() => {});
            } else {
              this.pendingViewerCandidates.push(candSignal.candidate);
            }
          } else if (this.role === 'broadcaster') {
            const pc = this.viewerPeers.get(senderId);
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(candSignal.candidate)).catch(() => {});
            } else {
              const list = this.pendingBroadcasterCandidates.get(senderId) || [];
              list.push(candSignal.candidate);
              this.pendingBroadcasterCandidates.set(senderId, list);
            }
          }
        }
      } catch {}
    });

    this.on('liveAudioChunk', ({ chunk }: { chunk: string }) => {
      if (this.role !== 'viewer' || !chunk || this.isViewerMuted) return;
      if (this.hasConnectedViewerWebRtc()) return;
      this.playFallbackChunk(chunk);
    });
  }

  public startBroadcaster(room: string, stream: MediaStream, micMuted = false): void {
    this.stop();
    this.role = 'broadcaster';
    this.room = room || 'الغرفة العامة';
    this.localStream = stream;
    this.isMicMuted = micMuted;
    refreshIceServersFromApi().catch(() => {});
    if (this.broadcasterStatsTimer) clearInterval(this.broadcasterStatsTimer);
    this.broadcasterStatsTimer = setInterval(() => {
      if (this.role !== 'broadcaster' || this.viewerPeers.size === 0) return;
      const samplePc = Array.from(this.viewerPeers.values()).find(
        (p) => p.connectionState === 'connected' || p.iceConnectionState === 'connected'
      );
      if (!samplePc) return;
      samplePc.getStats().then((report) => {
        let rttMs: number | null = null;
        let lossPct: number | null = null;
        report.forEach((rawStat) => {
          const stat = rawStat as RtcStatsEntryLike;
          if (stat.type === 'candidate-pair' && (stat.nominated || stat.state === 'succeeded') && typeof stat.currentRoundTripTime === 'number') {
            rttMs = Math.round(stat.currentRoundTripTime * 1000);
          } else if (stat.type === 'remote-inbound-rtp' && typeof stat.fractionLost === 'number') {
            lossPct = Number((stat.fractionLost * 100).toFixed(1));
          }
        });
        if (rttMs !== null || lossPct !== null) {
          reportWebRtcNetworkHealth({ rttMs, packetLossPct: lossPct });
          this.applyAdaptiveAudioBitrate();
        }
      }).catch(() => {});
    }, 4000);
  }

  public setBroadcasterMicMuted(muted: boolean): void {
    this.isMicMuted = muted;
  }

  public async updateBroadcasterStream(newStream: MediaStream): Promise<void> {
    this.localStream = newStream;
    if (this.role !== 'broadcaster') return;

    const newAudioTrack = newStream.getAudioTracks()[0] || null;
    const newVideoTrack = newStream.getVideoTracks()[0] || null;
    for (const pc of this.viewerPeers.values()) {
      const senders = pc.getSenders();
      const audioSender = senders.find((s) => s.track?.kind === 'audio');
      const videoSender = senders.find((s) => s.track?.kind === 'video');
      if (audioSender && newAudioTrack) {
        await audioSender.replaceTrack(newAudioTrack).catch(() => {});
      }
      if (videoSender && newVideoTrack) {
        await videoSender.replaceTrack(newVideoTrack).catch(() => {});
      } else if (!videoSender && newVideoTrack) {
        try {
          pc.addTrack(newVideoTrack, newStream);
        } catch {}
      }
    }

    if (this.isFallbackStreaming) {
      this.stopPcmFallback();
      this.startPcmFallbackStreaming();
    }
  }

  private extractSdpFingerprint(sdp?: string): string | null {
    if (!sdp) return null;
    const match = sdp.match(/^a=fingerprint:([^\r\n]+)/m);
    return match?.[1]?.trim() || null;
  }

  private async createBroadcasterPeerOffer(viewerId: string): Promise<void> {
    const epochAtStart = this.liveLifecycleEpoch;
    this.closeBroadcasterPeer(viewerId);
    const pc = new RTCPeerConnection(getRuntimeIceServers());
    this.viewerPeers.set(viewerId, pc);

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && this.role === 'broadcaster' && this.liveLifecycleEpoch === epochAtStart) {
        this.socket.emit('liveSignal', {
          targetId: viewerId,
          signal: { candidate: e.candidate }
        });
      }
    };

    let restartTries = 0;
    let isRestarting = false;
    const onState = () => {
      const state = pc.iceConnectionState;
      const conn = pc.connectionState;
      if (state === 'connected' || state === 'completed' || conn === 'connected') {
        restartTries = 0;
        isRestarting = false;
        const rt = this.restartTimers.get(viewerId);
        if (rt) {
          clearTimeout(rt);
          this.restartTimers.delete(viewerId);
        }
        this.applyAdaptiveAudioBitrate();
        return;
      }
      if ((state === 'failed' || state === 'disconnected' || conn === 'failed') && !isRestarting && restartTries < 2 && this.role === 'broadcaster') {
        if (this.restartTimers.has(viewerId)) return;
        restartTries += 1;
        const t = setTimeout(() => {
          this.restartTimers.delete(viewerId);
          if (this.role !== 'broadcaster' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPeers.get(viewerId) !== pc) return;
          if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed' || pc.connectionState === 'connected') return;
          isRestarting = true;
          pc.createOffer({ iceRestart: true })
            .then(async (raw) => {
              if (this.liveLifecycleEpoch !== epochAtStart || this.viewerPeers.get(viewerId) !== pc) return;
              const offer = raw.sdp ? { type: raw.type, sdp: optimizeSdpForWeakNetworks(raw.sdp) } : raw;
              await pc.setLocalDescription(offer);
              if (this.liveLifecycleEpoch !== epochAtStart || this.viewerPeers.get(viewerId) !== pc) return;
              this.socket.emit('liveSignal', { targetId: viewerId, signal: offer });
            })
            .catch(() => {})
            .finally(() => {
              isRestarting = false;
            });
        }, state === 'disconnected' ? 1600 : 100);
        this.restartTimers.set(viewerId, t);
      }
    };
    pc.oniceconnectionstatechange = onState;
    pc.onconnectionstatechange = onState;

    try {
      let offer = await pc.createOffer();
      if (this.role !== 'broadcaster' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPeers.get(viewerId) !== pc) {
        return;
      }
      if (offer.sdp) {
        offer = { type: offer.type, sdp: optimizeSdpForWeakNetworks(offer.sdp) };
      }
      await pc.setLocalDescription(offer);
      if (this.role !== 'broadcaster' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPeers.get(viewerId) !== pc) {
        return;
      }
      this.socket.emit('liveSignal', { targetId: viewerId, signal: offer });
    } catch {}
  }

  private closeBroadcasterPeer(viewerId: string) {
    const rt = this.restartTimers.get(viewerId);
    if (rt) {
      clearTimeout(rt);
      this.restartTimers.delete(viewerId);
    }
    this.pendingBroadcasterCandidates.delete(viewerId);
    const pc = this.viewerPeers.get(viewerId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {}
      this.viewerPeers.delete(viewerId);
    }
  }

  private async startPcmFallbackStreaming() {
    if (!this.localStream || this.role !== 'broadcaster' || this.isFallbackStreaming) return;
    if (this.localStream.getAudioTracks().length === 0) return;
    const epochAtStart = ++this.pcmFallbackEpoch;

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (typeof AudioCtx !== 'function') return;
      const ctx = this.pcmCtx && this.pcmCtx.state !== 'closed' ? this.pcmCtx : new AudioCtx();
      this.pcmCtx = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const source = ctx.createMediaStreamSource(this.localStream);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      this.pcmSource = source;
      this.pcmSilentGain = silentGain;
      this.pcmBuffer = [];
      this.pcmTotalSamples = 0;
      this.isFallbackStreaming = true;

      const liveProfile = getEffectiveQualityProfile();
      const targetChunkSamples = Math.round(ctx.sampleRate * (liveProfile.pcmFallbackChunkMs / 1000));
      let hangoverChunks = 0;
      const handleSamples = (input: Float32Array) => {
        if (this.role !== 'broadcaster' || this.isMicMuted || !this.isFallbackStreaming || this.pcmFallbackEpoch !== epochAtStart) return;
        const copy = new Float32Array(input.length);
        copy.set(input);
        this.pcmBuffer.push(copy);
        this.pcmTotalSamples += copy.length;

        if (this.pcmTotalSamples >= targetChunkSamples) {
          const merged = new Float32Array(this.pcmTotalSamples);
          let pos = 0;
          for (const b of this.pcmBuffer) {
            merged.set(b, pos);
            pos += b.length;
          }
          this.pcmBuffer = [];
          this.pcmTotalSamples = 0;

          let maxAmp = 0;
          for (let i = 0; i < merged.length; i += 4) {
            const abs = Math.abs(merged[i]);
            if (abs > maxAmp) maxAmp = abs;
          }
          if (maxAmp > 0.0015) {
            hangoverChunks = 2;
          } else if (hangoverChunks > 0) {
            hangoverChunks--;
          } else {
            return;
          }
          const currentProf = getEffectiveQualityProfile();
          const chunk = encodeDownsampledWavBase64(merged, ctx.sampleRate, currentProf.pcmFallbackSampleRate);
          this.socket.emit('liveAudioChunk', { room: this.room, chunk });
        }
      };

      let workletConnected = false;
      if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
        try {
          if (!this.pcmWorkletLoadedCtx.has(ctx)) {
            let loadPromise = this.pcmWorkletLoadPromises.get(ctx);
            if (!loadPromise) {
              const processorCode = `
                class LivePcmCaptureProcessor extends AudioWorkletProcessor {
                  process(inputs) {
                    const input = inputs[0] && inputs[0][0];
                    if (input && input.length) {
                      this.port.postMessage(new Float32Array(input));
                    }
                    return true;
                  }
                }
                registerProcessor('hassan-live-pcm-capture', LivePcmCaptureProcessor);
              `;
              const blob = new Blob([processorCode], { type: 'application/javascript' });
              const url = URL.createObjectURL(blob);
              loadPromise = ctx.audioWorklet
                .addModule(url)
                .then(() => {
                  this.pcmWorkletLoadedCtx.add(ctx);
                })
                .finally(() => {
                  URL.revokeObjectURL(url);
                  this.pcmWorkletLoadPromises.delete(ctx);
                });
              this.pcmWorkletLoadPromises.set(ctx, loadPromise);
            }
            await loadPromise;
          }
          if (this.role !== 'broadcaster' || !this.isFallbackStreaming || this.pcmFallbackEpoch !== epochAtStart) {
            try { source.disconnect(); } catch {}
            try { silentGain.disconnect(); } catch {}
            return;
          }
          const workletNode = new AudioWorkletNode(ctx, 'hassan-live-pcm-capture');
          workletNode.port.onmessage = (ev) => {
            if (ev.data instanceof Float32Array) {
              handleSamples(ev.data);
            }
          };
          this.pcmWorkletNode = workletNode;
          source.connect(workletNode);
          workletNode.connect(silentGain);
          silentGain.connect(ctx.destination);
          workletConnected = true;
        } catch {
          workletConnected = false;
        }
      }

      if (!workletConnected) {
        if (this.role !== 'broadcaster' || !this.isFallbackStreaming || this.pcmFallbackEpoch !== epochAtStart) {
          try { source.disconnect(); } catch {}
          try { silentGain.disconnect(); } catch {}
          return;
        }
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        this.pcmProcessor = processor;
        processor.onaudioprocess = (e) => {
          handleSamples(e.inputBuffer.getChannelData(0));
        };
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
      }

      this.touchPcmFallbackTimer();
    } catch {
      if (this.pcmFallbackEpoch === epochAtStart) {
        this.isFallbackStreaming = false;
      }
    }
  }

  private touchPcmFallbackTimer() {
    if (this.pcmFallbackExpireTimer) {
      clearTimeout(this.pcmFallbackExpireTimer);
    }
    this.pcmFallbackExpireTimer = setTimeout(() => {
      this.pcmFallbackExpireTimer = null;
      this.stopPcmFallback();
    }, 12000);
  }

  private stopPcmFallback() {
    this.pcmFallbackEpoch++;
    if (this.pcmFallbackExpireTimer) {
      clearTimeout(this.pcmFallbackExpireTimer);
      this.pcmFallbackExpireTimer = null;
    }
    this.isFallbackStreaming = false;
    this.pcmBuffer = [];
    this.pcmTotalSamples = 0;
    try {
      if (this.pcmWorkletNode) {
        this.pcmWorkletNode.port.onmessage = null;
        this.pcmWorkletNode.disconnect();
      }
      if (this.pcmProcessor) {
        this.pcmProcessor.onaudioprocess = null;
        this.pcmProcessor.disconnect();
      }
      this.pcmSource?.disconnect();
      this.pcmSilentGain?.disconnect();
    } catch {}
    this.pcmWorkletNode = null;
    this.pcmProcessor = null;
    this.pcmSource = null;
    this.pcmSilentGain = null;
  }

  // ==================== VIEWER SIDE ====================

  public startViewer(room: string, broadcasterId?: string): void {
    this.stop();
    this.role = 'viewer';
    this.room = room || 'الغرفة العامة';
    this.broadcasterId = broadcasterId || null;
    this.isViewerMuted = false;
    this.autoplayBlocked = false;
    refreshIceServersFromApi().catch(() => {});
    this.unlockPlayback().catch(() => {});

    // Give WebRTC ICE 2.5s before falling back to WebSocket PCM/frame relay
    this.viewerFallbackCheckTimer = setTimeout(() => {
      if (this.role === 'viewer') {
        this.requestFallback();
      }
    }, 2500);

    // Continuous watchdog every 5s in case VPN toggles mid-stream
    this.viewerWatchdogTimer = setInterval(() => {
      if (this.role === 'viewer' && (!this.hasConnectedViewerWebRtc() || !this.hasConnectedViewerVideo())) {
        this.requestFallback();
      }
    }, 5000);
  }

  private requestFallback() {
    const now = Date.now();
    if (now - this.lastFallbackRequestAt < 5000) return;
    this.lastFallbackRequestAt = now;
    if (!this.hasConnectedViewerWebRtc()) {
      this.socket.emit('requestLiveAudioFallback', { room: this.room });
    }
    if (!this.hasConnectedViewerVideo()) {
      this.socket.emit('requestLiveVideoFallback', { room: this.room });
    }
  }

  private async handleViewerOffer(broadcasterId: string, offer: RTCSessionDescriptionInit): Promise<void> {
    const epochAtStart = this.liveLifecycleEpoch;
    const incomingFingerprint = this.extractSdpFingerprint(offer?.sdp);
    const sameRemoteFingerprint =
      !incomingFingerprint ||
      !this.viewerRemoteFingerprint ||
      incomingFingerprint === this.viewerRemoteFingerprint;

    const canReusePeer = Boolean(
      this.viewerPc &&
        this.broadcasterId === broadcasterId &&
        sameRemoteFingerprint &&
        this.viewerPc.signalingState !== 'closed' &&
        this.viewerPc.iceConnectionState !== 'closed' &&
        this.viewerPc.connectionState !== 'closed'
    );

    let pc: RTCPeerConnection;
    if (canReusePeer && this.viewerPc) {
      pc = this.viewerPc;
    } else {
      this.broadcasterId = broadcasterId;
      this.closeViewerPeer();
      this.viewerRemoteFingerprint = incomingFingerprint;

      pc = new RTCPeerConnection(getRuntimeIceServers());
      this.viewerPc = pc;

      pc.ontrack = (e) => {
        const stream = e.streams?.[0] || this.remoteStream || new MediaStream();
        if (!e.streams?.[0] && e.track && !stream.getTracks().includes(e.track)) {
          stream.addTrack(e.track);
        }
        this.remoteStream = stream;
        if (stream.getAudioTracks().length > 0) {
          this.attachViewerAudio(stream);
          this.nextFallbackPlayTime = 0;
          this.socket.emit('cancelLiveAudioFallback', { room: this.room });
        }
        if (stream.getVideoTracks().length > 0) {
          this.onRemoteVideoStream?.(stream);
          this.socket.emit('cancelLiveVideoFallback', { room: this.room });
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate && this.role === 'viewer' && this.liveLifecycleEpoch === epochAtStart && this.viewerPc === pc) {
          this.socket.emit('liveSignal', {
            targetId: broadcasterId,
            signal: { candidate: e.candidate }
          });
        }
      };

      const handleState = () => {
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;
        if ((ice === 'connected' || ice === 'completed' || conn === 'connected') && this.liveLifecycleEpoch === epochAtStart) {
          if (this.hasConnectedViewerWebRtc()) {
            this.nextFallbackPlayTime = 0;
            this.socket.emit('cancelLiveAudioFallback', { room: this.room });
          }
          if (this.hasConnectedViewerVideo()) {
            if (this.remoteStream) this.onRemoteVideoStream?.(this.remoteStream);
            this.socket.emit('cancelLiveVideoFallback', { room: this.room });
          }
        } else if ((ice === 'failed' || ice === 'disconnected' || conn === 'failed' || conn === 'disconnected') && this.liveLifecycleEpoch === epochAtStart) {
          this.requestFallback();
        }
      };
      pc.oniceconnectionstatechange = handleState;
      pc.onconnectionstatechange = handleState;
    }

    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    if (this.role !== 'viewer' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPc !== pc) return;
    if (incomingFingerprint) {
      this.viewerRemoteFingerprint = incomingFingerprint;
    }

    if (this.pendingViewerCandidates.length > 0) {
      for (const c of this.pendingViewerCandidates) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      this.pendingViewerCandidates = [];
    }

    if (pc.getTransceivers().length === 0) {
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
    }

    let answer = await pc.createAnswer();
    if (this.role !== 'viewer' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPc !== pc) return;
    if (answer.sdp) {
      answer = { type: answer.type, sdp: optimizeSdpForWeakNetworks(answer.sdp) };
    }
    await pc.setLocalDescription(answer);
    if (this.role !== 'viewer' || this.liveLifecycleEpoch !== epochAtStart || this.viewerPc !== pc) return;
    this.socket.emit('liveSignal', { targetId: broadcasterId, signal: answer });
  }

  private attachViewerAudio(stream: MediaStream) {
    if (typeof document === 'undefined') return;
    if (!this.remoteAudioEl) {
      const el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', 'true');
      el.setAttribute('webkit-playsinline', 'true');
      (el as MediaElementWithPlaysInline).playsInline = true;
      el.style.display = 'none';
      document.body.appendChild(el);
      this.remoteAudioEl = el;
    }
    const hadSameStream = this.remoteAudioEl.srcObject === stream;
    if (!hadSameStream) {
      this.remoteAudioEl.srcObject = stream;
    }
    this.remoteAudioEl.muted = this.isViewerMuted;
    if (!hadSameStream || this.remoteAudioEl.paused) {
      this.remoteAudioEl
        .play()
        .then(() => {
          this.autoplayBlocked = false;
          this.onAutoplayBlocked?.(false);
        })
        .catch(() => {
          this.autoplayBlocked = true;
          this.onAutoplayBlocked?.(true);
        });
    }
  }

  public hasConnectedViewerWebRtc(): boolean {
    if (!this.viewerPc) return false;
    const stateOk =
      this.viewerPc.connectionState === 'connected' ||
      this.viewerPc.iceConnectionState === 'connected' ||
      this.viewerPc.iceConnectionState === 'completed';
    const hasLiveAudio = Boolean(this.remoteStream?.getAudioTracks().some((t) => t.readyState === 'live'));
    return stateOk && hasLiveAudio;
  }

  public hasConnectedViewerVideo(): boolean {
    if (!this.viewerPc) return false;
    const stateOk =
      this.viewerPc.connectionState === 'connected' ||
      this.viewerPc.iceConnectionState === 'connected' ||
      this.viewerPc.iceConnectionState === 'completed';
    const hasLiveVideo = Boolean(this.remoteStream?.getVideoTracks().some((t) => t.readyState === 'live'));
    return stateOk && hasLiveVideo;
  }

  public setViewerMuted(muted: boolean): void {
    this.isViewerMuted = muted;
    if (this.remoteAudioEl) {
      this.remoteAudioEl.muted = muted;
      if (!muted && this.remoteStream && this.remoteAudioEl.paused) {
        this.remoteAudioEl.play().catch(() => {});
      }
    }
    if (!muted) {
      this.unlockPlayback().catch(() => {});
    }
  }

  public async unlockPlayback(): Promise<void> {
    let blocked = false;
    if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.playbackCtx = new AudioCtx();
    }
    if (this.playbackCtx && this.playbackCtx.state === 'suspended') {
      try {
        await this.playbackCtx.resume();
      } catch {
        blocked = true;
      }
    }
    if (this.remoteAudioEl && this.remoteStream) {
      this.remoteAudioEl.muted = this.isViewerMuted;
      if (this.remoteAudioEl.paused) {
        try {
          await this.remoteAudioEl.play();
        } catch {
          blocked = true;
        }
      }
    }
    this.autoplayBlocked = blocked;
    this.onAutoplayBlocked?.(blocked);
  }

  private playFallbackChunk(chunkDataUri: string): Promise<void> {
    if (this.isViewerMuted || this.hasConnectedViewerWebRtc()) return Promise.resolve();
    const epochAtStart = this.liveLifecycleEpoch;
    const nextChain = this.fallbackPlayChain.then(async () => {
      if (this.isViewerMuted || this.hasConnectedViewerWebRtc() || this.liveLifecycleEpoch !== epochAtStart) return;
      try {
        if (!this.playbackCtx || this.playbackCtx.state === 'closed') {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (typeof AudioCtx !== 'function') return;
          this.playbackCtx = new AudioCtx();
        }
        const ctx = this.playbackCtx;
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {
            this.autoplayBlocked = true;
            this.onAutoplayBlocked?.(true);
          });
        }
        if (ctx.state !== 'running') {
          this.autoplayBlocked = true;
          this.onAutoplayBlocked?.(true);
          return;
        }

        const b64Index = chunkDataUri.indexOf('base64,');
        if (b64Index === -1) return;
        const binaryStr = atob(chunkDataUri.slice(b64Index + 7));
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);

        const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
        if (this.isViewerMuted || this.hasConnectedViewerWebRtc() || this.liveLifecycleEpoch !== epochAtStart) return;

        const now = ctx.currentTime;
        const prev = this.nextFallbackPlayTime || 0;
        if (prev > now + 0.75) return;

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        const scheduledAt = Math.max(now + 0.02, prev);
        const endAt = scheduledAt + audioBuffer.duration;

        if (typeof ctx.createGain === 'function') {
          const env = ctx.createGain();
          const fadeSec = Math.min(0.004, Math.max(0.001, audioBuffer.duration * 0.1));
          if (typeof env.gain?.setValueAtTime === 'function' && typeof env.gain?.linearRampToValueAtTime === 'function') {
            env.gain.setValueAtTime(0.001, scheduledAt);
            env.gain.linearRampToValueAtTime(1.0, scheduledAt + fadeSec);
            env.gain.setValueAtTime(1.0, Math.max(scheduledAt + fadeSec, endAt - fadeSec));
            env.gain.linearRampToValueAtTime(0.001, endAt);
          } else {
            env.gain.value = 1.0;
          }
          source.connect(env);
          env.connect(ctx.destination);
        } else {
          source.connect(ctx.destination);
        }

        source.start(scheduledAt);
        this.nextFallbackPlayTime = endAt;
      } catch {
        this.nextFallbackPlayTime = 0;
      }
    });
    this.fallbackPlayChain = nextChain;
    return nextChain;
  }

  private closeViewerPeer() {
    this.pendingViewerCandidates = [];
    this.viewerRemoteFingerprint = null;
    this.remoteStream = null;
    this.onRemoteVideoStream?.(null);
    if (this.viewerPc) {
      try {
        this.viewerPc.ontrack = null;
        this.viewerPc.onicecandidate = null;
        this.viewerPc.oniceconnectionstatechange = null;
        this.viewerPc.onconnectionstatechange = null;
        this.viewerPc.close();
      } catch {}
      this.viewerPc = null;
    }
    if (this.remoteAudioEl) {
      try {
        this.remoteAudioEl.pause();
        this.remoteAudioEl.srcObject = null;
        this.remoteAudioEl.remove();
      } catch {}
      this.remoteAudioEl = null;
    }
  }

  public stop(): void {
    this.liveLifecycleEpoch += 1;
    this.role = 'idle';
    this.localStream = null;
    this.broadcasterId = null;
    this.viewerRemoteFingerprint = null;
    this.nextFallbackPlayTime = 0;
    this.fallbackPlayChain = Promise.resolve();
    this.videoFallbackDemand = false;
    this.onRemoteVideoStream?.(null);

    if (this.broadcasterStatsTimer) {
      clearInterval(this.broadcasterStatsTimer);
      this.broadcasterStatsTimer = null;
    }

    if (this.viewerFallbackCheckTimer) {
      clearTimeout(this.viewerFallbackCheckTimer);
      this.viewerFallbackCheckTimer = null;
    }
    if (this.viewerWatchdogTimer) {
      clearInterval(this.viewerWatchdogTimer);
      this.viewerWatchdogTimer = null;
    }

    this.stopPcmFallback();
    if (this.pcmCtx && this.pcmCtx.state !== 'closed') {
      this.pcmCtx.close().catch(() => {});
      this.pcmCtx = null;
    }

    for (const viewerId of Array.from(this.viewerPeers.keys())) {
      this.closeBroadcasterPeer(viewerId);
    }
    this.closeViewerPeer();

    if (this.playbackCtx && this.playbackCtx.state !== 'closed') {
      this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
  }

  public destroy(): void {
    if (this.unsubscribeQuality) {
      this.unsubscribeQuality();
      this.unsubscribeQuality = null;
    }
    this.stop();
    for (const { event, fn } of this.listeners) {
      this.socket.off(event, fn);
    }
    this.listeners = [];
    this.onAutoplayBlocked = undefined;
    this.onRemoteVideoStream = undefined;
    this.onVideoFallbackDemandChange = undefined;
  }
}
