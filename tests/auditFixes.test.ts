import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateRolePermission,
  getRoleLevelFromConfig,
  SUPER_DEFAULT_PERMISSIONS,
  MEMBER_DEFAULT_PERMISSIONS,
  GUEST_DEFAULT_PERMISSIONS
} from '../src/utils/permissions';
import {
  parseCloudinaryMediaUrl,
  registerMediaRefCollector,
  registerMediaDeleter,
  scheduleOrphanMediaCleanup,
  flushOrphanMediaCleanup
} from '../server/media/orphanMediaGc';
import { getDirectClientMaxBytes, PURPOSE_DIRECT_CLIENT_MAX_BYTES } from '../src/utils/mediaCompressor';
import {
  DEFAULT_UI_SCALE_PERCENT,
  MIN_UI_SCALE_PERCENT,
  MAX_UI_SCALE_PERCENT,
  clampUiScalePercent,
  computeUiScaleFactor
} from '../src/utils/uiScale';
import {
  buildCreateRoomPayload,
  buildUpdateRoomPayload,
  clampMaxMembers,
  clampVoiceLimit,
  type UnifiedRoomFormState
} from '../src/utils/roomSettingsPayload';
import { uploadMediaWithProgress } from '../src/utils/connectionKeepAlive';
import { toSafeHttpOrRelativeUrl } from '../src/utils/mediaUrl';
import { CloudinaryStorageAdapter } from '../server/storage/storageAdapter';

test('getRoleLevelFromConfig resolves defaults and custom roles accurately', () => {
  const roles = [
    { id: 'hassan', level: 100000 },
    { id: 'admin', level: 100 },
    { id: 'super', level: 75 },
    { id: 'vipmod', level: 82 },
    { id: 'member', level: 50 },
    { id: 'guest', level: 10 }
  ];

  assert.equal(getRoleLevelFromConfig('hassan', roles), 100000);
  assert.equal(getRoleLevelFromConfig('admin', roles), 100);
  assert.equal(getRoleLevelFromConfig('vipmod', roles), 82);
  assert.equal(getRoleLevelFromConfig('super', roles), 75);
  assert.equal(getRoleLevelFromConfig('member', roles), 50);
  assert.equal(getRoleLevelFromConfig('guest', roles), 10);
  assert.equal(getRoleLevelFromConfig(undefined, roles), 0);
});

test('evaluateRolePermission enforces super defaults without privilege escalation', () => {
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canTempBan'), true);
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canBan'), false);
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canUnban'), false);
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canDeleteAccounts'), false);
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canManageRoles'), false);
  assert.equal(SUPER_DEFAULT_PERMISSIONS.has('canManagePermissions'), false);

  assert.equal(evaluateRolePermission('super', 'canTempBan'), true);
  assert.equal(evaluateRolePermission('super', 'canBan'), false);
  assert.equal(evaluateRolePermission('super', 'canUnban'), false);
  assert.equal(evaluateRolePermission('super', 'canDeleteAccounts'), false);
  assert.equal(evaluateRolePermission('super', 'canManagePermissions'), false);

  assert.equal(evaluateRolePermission('hassan', 'canDeleteAccounts'), true);
  assert.equal(evaluateRolePermission('admin', 'canBan'), true);

  assert.equal(MEMBER_DEFAULT_PERMISSIONS.has('canPrivateCall'), true);
  assert.equal(evaluateRolePermission('member', 'canPrivateCall'), true);
  assert.equal(evaluateRolePermission('guest', 'canPrivateCall'), false);
  assert.equal(GUEST_DEFAULT_PERMISSIONS.has('canSendText'), true);
});

test('evaluateRolePermission resolves aliases and matrix overrides', () => {
  const matrix = {
    super: {
      canDeleteMessages: false,
      canAssignBanners: true,
      canManageRoles: true
    },
    admin: {
      canBan: false
    },
    hassan: {
      canBan: false
    }
  };
  assert.equal(evaluateRolePermission('super', 'canDeleteMessage', matrix), false);
  assert.equal(evaluateRolePermission('super', 'canAssignBanner', matrix), true);
  assert.equal(evaluateRolePermission('super', 'canManagePermissions', matrix), true);
  assert.equal(evaluateRolePermission('admin', 'canBan', matrix), false);
  assert.equal(evaluateRolePermission('hassan', 'canBan', matrix), true);
});

test('parseCloudinaryMediaUrl validates upload prefixes and ignores core assets', () => {
  const validImg = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/image/upload/v1700000000/hassanpro_media/pic_1.webp'
  );
  assert.deepEqual(validImg, { resourceType: 'image', publicId: 'hassanpro_media/pic_1' });

  const validVideo = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/video/upload/f_mp4,q_auto/wall/clip.mp4'
  );
  assert.deepEqual(validVideo, { resourceType: 'video', publicId: 'wall/clip' });

  const nonAllowedSeed = parseCloudinaryMediaUrl(
    'https://res.cloudinary.com/demo/image/upload/v1700000000/sample_default/logo.png'
  );
  assert.equal(nonAllowedSeed, null);
});

test('orphanMediaGc skips referenced local uploads and deletes unreferenced ones', async () => {
  const deletedUrls: string[] = [];
  registerMediaRefCollector({
    getAllActiveUrls: () => new Set(['/uploads/keep-me.webp'])
  });
  registerMediaDeleter(async (url) => {
    deletedUrls.push(url);
    return true;
  });

  scheduleOrphanMediaCleanup([
    '/uploads/keep-me.webp',
    '/uploads/remove-me.webp',
    'https://external.example.com/random.png'
  ]);

  const result = await flushOrphanMediaCleanup();
  assert.equal(result.skippedReferenced, 1);
  assert.equal(result.deleted, 1);
  assert.deepEqual(deletedUrls, ['/uploads/remove-me.webp']);
});

test('getDirectClientMaxBytes returns matching limits from single source of truth', () => {
  assert.equal(getDirectClientMaxBytes('avatar'), PURPOSE_DIRECT_CLIENT_MAX_BYTES.avatar);
  assert.equal(getDirectClientMaxBytes(' AVATAR '), PURPOSE_DIRECT_CLIENT_MAX_BYTES.avatar);
  assert.equal(getDirectClientMaxBytes('sticker'), PURPOSE_DIRECT_CLIENT_MAX_BYTES.sticker);
  assert.equal(getDirectClientMaxBytes('emblem'), PURPOSE_DIRECT_CLIENT_MAX_BYTES.emblem);
  assert.equal(getDirectClientMaxBytes('unknown-purpose'), null);
  assert.equal(getDirectClientMaxBytes('toString'), null);
});

test('uiScale helpers clamp bounds cleanly and preserve 50% as 1.00x baseline', () => {
  assert.equal(DEFAULT_UI_SCALE_PERCENT, 50);
  assert.equal(MIN_UI_SCALE_PERCENT, 1);
  assert.equal(MAX_UI_SCALE_PERCENT, 100);

  assert.equal(clampUiScalePercent(0), 1);
  assert.equal(clampUiScalePercent(-25), 1);
  assert.equal(clampUiScalePercent(150), 100);
  assert.equal(clampUiScalePercent(Number.NaN), 50);
  assert.equal(clampUiScalePercent(72.6), 73);

  assert.equal(computeUiScaleFactor(50), 1);
  assert.ok(computeUiScaleFactor(1) < 1 && computeUiScaleFactor(1) >= 0.7);
  assert.ok(computeUiScaleFactor(100) > 1 && computeUiScaleFactor(100) <= 1.4);
  assert.ok(computeUiScaleFactor(80) > computeUiScaleFactor(50));
  assert.ok(computeUiScaleFactor(20) < computeUiScaleFactor(50));
});

const baseForm: UnifiedRoomFormState = {
  name: '  مجلس العرب  ',
  desc: '  غرفة تجمع الأحبة  ',
  password: '',
  clearPassword: false,
  bannerUrl: ' https://res.cloudinary.com/demo/image/upload/banner.webp ',
  voiceLimit: 3,
  micMaxDurationSeconds: 180,
  maxMembers: 40,
  pinnedTopic: 'أهلاً بالجميع',
  isChatLocked: true,
  slowModeSeconds: 10,
  isVoiceLocked: true,
  showDeletedNotice: true,
  welcomeMessage: 'مرحباً بكم',
  welcomeEnabled: false
};

test('unified room settings payload builders maintain field parity and permission boundaries', () => {
  assert.equal(clampVoiceLimit(0), 5);
  assert.equal(clampVoiceLimit(99), 5);
  assert.equal(clampVoiceLimit(2.4), 2);
  assert.equal(clampMaxMembers(0), 0);
  assert.equal(clampMaxMembers(-5), 0);
  assert.equal(clampMaxMembers('99999'), 5000);
  assert.equal(clampMaxMembers(25.6), 26);

  // Create requires non-empty name and includes voiceLimit + micMaxDurationSeconds + maxMembers
  assert.equal(buildCreateRoomPayload({ ...baseForm, name: '   ' }), null);
  assert.deepEqual(buildCreateRoomPayload(baseForm), {
    name: 'مجلس العرب',
    desc: 'غرفة تجمع الأحبة',
    password: undefined,
    bannerUrl: 'https://res.cloudinary.com/demo/image/upload/banner.webp',
    voiceLimit: 3,
    micMaxDurationSeconds: 180,
    maxMembers: 40
  });

  // Full manager update with live controls preserves password when password is empty & clearPassword is false
  const fullEdit = buildUpdateRoomPayload({
    roomId: 'room-1',
    fallbackName: 'room-1',
    form: baseForm,
    canManageRoomSettings: true,
    canEditRoomBanner: true,
    includeLiveControls: true
  });
  assert.equal(fullEdit.isPasswordProtected, undefined);
  assert.equal(fullEdit.password, undefined);
  assert.equal(fullEdit.maxMembers, 40);
  assert.equal(fullEdit.pinnedTopic, 'أهلاً بالجميع');
  assert.equal(fullEdit.isChatLocked, true);
  assert.equal(fullEdit.isVoiceLocked, true);
  assert.equal(fullEdit.slowModeSeconds, 10);
  assert.equal(fullEdit.showDeletedNotice, true);
  assert.equal(fullEdit.welcomeMessage, 'مرحباً بكم');
  assert.equal(fullEdit.welcomeEnabled, false);

  // Explicit password clear
  const clearedEdit = buildUpdateRoomPayload({
    roomId: 'room-1',
    form: { ...baseForm, clearPassword: true },
    canManageRoomSettings: true,
    canEditRoomBanner: true,
    includeLiveControls: false
  });
  assert.equal(clearedEdit.isPasswordProtected, false);
  assert.equal(clearedEdit.password, '');
  assert.equal(clearedEdit.pinnedTopic, undefined);

  // Banner + granular permissions only cannot mutate identity fields
  const granularEdit = buildUpdateRoomPayload({
    roomId: 'room-1',
    form: baseForm,
    canManageRoomSettings: false,
    canEditRoomBanner: true,
    includeLiveControls: true,
    canLockChat: true,
    canLockVoice: false,
    canSetSlowMode: true
  });
  assert.deepEqual(granularEdit, {
    roomId: 'room-1',
    bannerUrl: 'https://res.cloudinary.com/demo/image/upload/banner.webp',
    isChatLocked: true,
    slowModeSeconds: 10
  });
});

test('uploadMediaWithProgress rejects immediately with AbortError when signal is already aborted', async () => {
  const controller = new AbortController();
  controller.abort();
  const fakeFile = new File(['hello'], 'frame.png', { type: 'image/png' });
  await assert.rejects(
    () => uploadMediaWithProgress(fakeFile, undefined, { purpose: 'frame' }, controller.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );
});

test('AudioMeshManager co-speaker drop & re-climb creates matching fresh RTCPeerConnections without DTLS mismatch and prevents concurrent stream leaks', async () => {
  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const mockKeys = [
    'window',
    'navigator',
    'RTCPeerConnection',
    'RTCSessionDescription',
    'RTCIceCandidate',
    'AudioContext',
    'MediaStream',
    'requestAnimationFrame',
    'cancelAnimationFrame'
  ];
  for (const key of mockKeys) {
    prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const setGlobal = (key: string, value: unknown) => {
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true
    });
  };

  let nextPcSeq = 0;
  let getUserMediaCalls = 0;
  const createdStreams: Array<{ tracks: FakeTrackLike[] }> = [];

  interface FakeTrackLike {
    kind: string;
    enabled: boolean;
    readyState: string;
    stopped: boolean;
    stop: () => void;
    applyConstraints?: () => Promise<void>;
  }

  interface FakeSenderLike {
    track: FakeTrackLike | null;
    replaceTrack: (nextTrack: FakeTrackLike | null) => Promise<void>;
    getParameters?: () => { encodings: Array<Record<string, unknown>> };
    setParameters?: () => Promise<void>;
  }

  interface FakeTransceiverLike {
    direction: string;
    sender: FakeSenderLike;
    receiver: { track: { kind: string; readyState: string } };
  }

  interface FakeSdpInit {
    type: string;
    sdp?: string;
  }

  type SocketHandler = (...args: unknown[]) => void;

  class FakeMediaStream {
    public tracks: FakeTrackLike[];
    constructor(tracks: FakeTrackLike[] = []) {
      this.tracks = tracks;
    }
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((t) => t.kind === 'audio');
    }
  }

  class FakeRTCPeerConnection {
    public id = ++nextPcSeq;
    public fingerprint = `sha-256 PC-FP-${this.id}`;
    public signalingState = 'stable';
    public connectionState = 'connected';
    public iceConnectionState = 'connected';
    public localDescription: FakeSdpInit | null = null;
    public remoteDescription: FakeSdpInit | null = null;
    public currentRemoteDescription: FakeSdpInit | null = null;
    public transceivers: FakeTransceiverLike[] = [];
    public ontrack: ((ev: unknown) => void) | null = null;
    public onicecandidate: ((ev: unknown) => void) | null = null;
    public oniceconnectionstatechange: (() => void) | null = null;
    public onconnectionstatechange: (() => void) | null = null;

    getTransceivers() {
      return this.transceivers;
    }
    getSenders() {
      return this.transceivers.map((t) => t.sender);
    }
    addTrack(track: FakeTrackLike) {
      const sender: FakeSenderLike = {
        track,
        replaceTrack: async (nextTrack: FakeTrackLike | null) => {
          sender.track = nextTrack;
        },
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {}
      };
      const tr: FakeTransceiverLike = {
        direction: 'sendrecv',
        sender,
        receiver: { track: { kind: 'audio', readyState: 'live' } }
      };
      this.transceivers.push(tr);
      return sender;
    }
    addTransceiver(_kind: string, init?: { direction?: string }) {
      const sender: FakeSenderLike = {
        track: null,
        replaceTrack: async (nextTrack: FakeTrackLike | null) => {
          sender.track = nextTrack;
        }
      };
      const tr: FakeTransceiverLike = {
        direction: init?.direction || 'recvonly',
        sender,
        receiver: { track: { kind: 'audio', readyState: 'live' } }
      };
      this.transceivers.push(tr);
      return tr;
    }
    async createOffer() {
      return {
        type: 'offer',
        sdp: `v=0\r\na=fingerprint:${this.fingerprint}\r\na=rtpmap:111 opus/48000/2\r\n`
      };
    }
    async createAnswer() {
      return {
        type: 'answer',
        sdp: `v=0\r\na=fingerprint:${this.fingerprint}\r\na=rtpmap:111 opus/48000/2\r\n`
      };
    }
    async setLocalDescription(desc: FakeSdpInit | null) {
      if (desc?.type === 'rollback') {
        this.localDescription = null;
        this.signalingState = 'stable';
        return;
      }
      this.localDescription = desc;
      if (desc?.type === 'offer') {
        this.signalingState = 'have-local-offer';
      } else if (desc?.type === 'answer') {
        this.signalingState = 'stable';
      }
    }
    async setRemoteDescription(desc: FakeSdpInit | null) {
      // Simulate browser rejecting answer with mismatched DTLS fingerprint on reused PC
      if (desc?.type === 'answer' && this.remoteDescription?.sdp && this.remoteDescription.sdp !== desc.sdp) {
        const oldFp = this.remoteDescription.sdp.match(/a=fingerprint:([^\r\n]+)/)?.[1];
        const newFp = desc.sdp?.match(/a=fingerprint:([^\r\n]+)/)?.[1];
        if (oldFp && newFp && oldFp !== newFp) {
          throw new Error(`DTLS fingerprint mismatch: expected ${oldFp}, got ${newFp}`);
        }
      }
      this.remoteDescription = desc;
      this.currentRemoteDescription = desc;
      if (desc?.type === 'offer') {
        this.signalingState = 'have-remote-offer';
      } else if (desc?.type === 'answer') {
        this.signalingState = 'stable';
      }
    }
    async addIceCandidate() {}
    close() {
      this.signalingState = 'closed';
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  class FakeSocket {
    public id: string;
    private handlers = new Map<string, SocketHandler[]>();
    public peerSockets = new Map<string, FakeSocket>();
    constructor(id: string) {
      this.id = id;
    }
    on(event: string, fn: SocketHandler) {
      const arr = this.handlers.get(event) || [];
      arr.push(fn);
      this.handlers.set(event, arr);
    }
    off(event: string, fn: SocketHandler) {
      const arr = this.handlers.get(event) || [];
      this.handlers.set(
        event,
        arr.filter((f) => f !== fn)
      );
    }
    trigger(event: string, ...args: unknown[]) {
      const arr = this.handlers.get(event) || [];
      for (const fn of [...arr]) {
        fn(...args);
      }
    }
    emit(event: string, payload?: { slotNumber?: number; targetId?: string; signal?: unknown }, cb?: (res: { ok: boolean; slotNumber?: number }) => void) {
      if (event === 'takeMic') {
        if (typeof cb === 'function') cb({ ok: true, slotNumber: payload?.slotNumber });
      } else if (event === 'voiceSignal' && payload?.targetId) {
        const target = this.peerSockets.get(payload.targetId);
        if (target) {
          queueMicrotask(() => {
            target.trigger('voiceSignal', {
              senderId: this.id,
              senderUsername: this.id,
              signal: payload.signal
            });
          });
        }
      }
    }
  }

  try {
    let audioCtxCreated = 0;
    let audioCtxClosed = 0;
    let audioCtxResumed = 0;
    const audioEvents: string[] = [];

    class FakeAudioNode {
      connect() {
        return this;
      }
      disconnect() {}
    }

    class FakeAudioContext {
      public state: 'suspended' | 'running' | 'closed' = 'suspended';
      public currentTime = 0;
      public sampleRate = 48000;
      constructor() {
        audioCtxCreated++;
        audioEvents.push('ctx:create');
      }
      async resume() {
        audioCtxResumed++;
        this.state = 'running';
        audioEvents.push('ctx:resume');
      }
      async close() {
        audioCtxClosed++;
        this.state = 'closed';
        audioEvents.push('ctx:close');
      }
      createMediaStreamSource() {
        return new FakeAudioNode();
      }
      createMediaStreamDestination() {
        return { stream: new FakeMediaStream([{ kind: 'audio', enabled: true, readyState: 'live', stopped: false, stop() {} }]) };
      }
      createGain() {
        return Object.assign(new FakeAudioNode(), { gain: { value: 1, setValueAtTime() {}, setTargetAtTime() {} } });
      }
      createAnalyser() {
        return Object.assign(new FakeAudioNode(), {
          fftSize: 256,
          frequencyBinCount: 128,
          smoothingTimeConstant: 0.5,
          getByteFrequencyData() {},
          getFloatTimeDomainData() {}
        });
      }
      createBiquadFilter() {
        return Object.assign(new FakeAudioNode(), { type: 'highpass', frequency: { value: 100 }, Q: { value: 0.75 }, gain: { value: 0 } });
      }
      createDynamicsCompressor() {
        return Object.assign(new FakeAudioNode(), {
          threshold: { value: -24 },
          knee: { value: 18 },
          ratio: { value: 4 },
          attack: { value: 0.005 },
          release: { value: 0.15 }
        });
      }
    }

    setGlobal('window', {
      AudioContext: FakeAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {}
    });
    setGlobal('MediaStream', FakeMediaStream);
    setGlobal('RTCPeerConnection', FakeRTCPeerConnection);
    setGlobal('RTCSessionDescription', class {
      type: string;
      sdp: string;
      constructor(init: FakeSdpInit) {
        this.type = init.type;
        this.sdp = init.sdp || '';
      }
    });
    setGlobal('RTCIceCandidate', class {
      constructor(init: Record<string, unknown>) {
        Object.assign(this, init);
      }
    });
    setGlobal('AudioContext', FakeAudioContext);
    setGlobal('requestAnimationFrame', () => 1);
    setGlobal('cancelAnimationFrame', () => {});
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => {
          audioEvents.push('gum:start');
          getUserMediaCalls++;
          await new Promise((r) => setTimeout(r, 15));
          const track = {
            kind: 'audio',
            enabled: true,
            readyState: 'live',
            stopped: false,
            stop() {
              track.stopped = true;
              track.readyState = 'ended';
            },
            applyConstraints: async () => {}
          };
          const stream = new FakeMediaStream([track]);
          createdStreams.push(stream);
          audioEvents.push('gum:resolve');
          return stream;
        }
      }
    });

    const { AudioMeshManager } = await import('../src/utils/audioMesh');

    const sockA = new FakeSocket('sockA');
    const sockB = new FakeSocket('sockB');
    sockA.peerSockets.set('sockB', sockB);
    sockB.peerSockets.set('sockA', sockA);

    let mgrA: InstanceType<typeof AudioMeshManager> | null = null;
    let mgrB: InstanceType<typeof AudioMeshManager> | null = null;

    try {
      mgrA = new AudioMeshManager(sockA as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);
      mgrB = new AudioMeshManager(sockB as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);

      const volumeUpdates: number[] = [];
      mgrA.onVolumeChange = (v) => volumeUpdates.push(v);

      // Prevent concurrent double-tap stream leak on takeMicSlot
      const [r1, r2] = await Promise.all([mgrA.takeMicSlot(1), mgrA.takeMicSlot(1)]);
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, false);
      assert.equal(getUserMediaCalls, 1, 'Concurrent takeMicSlot calls must not acquire duplicate mic streams');

      // AudioContext must be created & resumed BEFORE getUserMedia resolves (preserving user gesture)
      const firstCreateIdx = audioEvents.indexOf('ctx:create');
      const firstResumeIdx = audioEvents.indexOf('ctx:resume');
      const firstGumResolveIdx = audioEvents.indexOf('gum:resolve');
      assert.ok(firstCreateIdx !== -1 && firstResumeIdx !== -1 && firstGumResolveIdx !== -1);
      assert.ok(firstCreateIdx < firstGumResolveIdx && firstResumeIdx < firstGumResolveIdx);

      // Speaker B also climbs mic
      const bTake = await mgrB.takeMicSlot(2);
      assert.equal(bTake.ok, true);
      sockB.trigger('voiceRoomUsers', [{ id: 'sockA', username: 'SpeakerA', isVoice: true }]);
      await new Promise((r) => setTimeout(r, 30));

      const peerABeforeDrop = mgrA.peers.get('sockB');
      const peerBBeforeDrop = mgrB.peers.get('sockA');
      assert.ok(peerABeforeDrop && peerBBeforeDrop);
      const pcIdABefore = (peerABeforeDrop.pc as unknown as FakeRTCPeerConnection).id;
      const pcIdBBefore = (peerBBeforeDrop.pc as unknown as FakeRTCPeerConnection).id;

      // Speaker A drops mic while Speaker B stays on mic
      mgrA.dropMicSlot();
      sockB.trigger('userLeftVoice', { userId: 'sockA' });
      assert.equal(volumeUpdates[volumeUpdates.length - 1], 0, 'leaveVoice must reset volume meter to 0');
      assert.equal(mgrA.getSmartIsolationStatus().hasIsolatedMicBus, false);
      assert.equal(mgrB.peers.get('sockA')?.wasSpeakerLeft, true);
      assert.ok(audioCtxClosed >= 1, 'leaveVoice should close previous AudioContext cleanly');

      // Speaker A climbs back onto mic a second time
      const ctxCountBeforeReclimb = audioCtxCreated;
      const takeA2 = await mgrA.takeMicSlot(3);
      assert.equal(takeA2.ok, true);
      assert.equal(audioCtxCreated, ctxCountBeforeReclimb + 1, '2nd climb should initialize a fresh running AudioContext');
      assert.ok(audioCtxResumed >= 3);

      sockA.trigger('voiceRoomUsers', [{ id: 'sockB', username: 'SpeakerB', isVoice: true }]);
      await new Promise((r) => setTimeout(r, 40));

      const peerAAfterReclimb = mgrA.peers.get('sockB');
      const peerBAfterReclimb = mgrB.peers.get('sockA');
      assert.ok(peerAAfterReclimb && peerBAfterReclimb);

      const pcIdAAfter = (peerAAfterReclimb.pc as unknown as FakeRTCPeerConnection).id;
      const pcIdBAfter = (peerBAfterReclimb.pc as unknown as FakeRTCPeerConnection).id;

      // Both sides MUST create fresh matching PeerConnections with matching remote DTLS fingerprints
      assert.notEqual(pcIdAAfter, pcIdABefore, 'Re-climbing speaker A must create fresh PC instead of stale DTLS mismatch');
      assert.notEqual(pcIdBAfter, pcIdBBefore, 'Co-speaker B must have matching fresh PC on A re-climb');
      assert.equal(
        (peerAAfterReclimb.pc as unknown as FakeRTCPeerConnection).remoteDescription?.sdp,
        (peerBAfterReclimb.pc as unknown as FakeRTCPeerConnection).localDescription?.sdp,
        'A remote description must match B fresh local answer SDP'
      );
      assert.ok(
        peerBAfterReclimb.pc.getSenders().some((s) => s.track && s.track.readyState === 'live'),
        'Co-speaker B must still attach live outgoing mic track on re-climb'
      );
    } finally {
      mgrA?.destroy();
      mgrB?.destroy();
    }
    assert.ok(createdStreams.every((s) => s.tracks.every((t) => t.stopped)), 'All acquired mic tracks must be stopped cleanly');
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    });
  }
});

test('LiveBroadcastAudioManager handles start -> stop -> re-start broadcast and viewer DTLS fingerprint change cleanly', async () => {
  const keysToRestore = [
    'window',
    'document',
    'navigator',
    'MediaStream',
    'RTCPeerConnection',
    'RTCSessionDescription',
    'RTCIceCandidate',
    'AudioContext'
  ];
  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keysToRestore) {
    prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const setGlobal = (key: string, val: unknown) => {
    Object.defineProperty(globalThis, key, {
      value: val,
      writable: true,
      configurable: true,
      enumerable: true
    });
  };

  interface LiveTrackLike {
    kind: string;
    enabled: boolean;
    readyState: string;
    stop: () => void;
  }

  interface LiveSenderLike {
    track: LiveTrackLike | null;
    getParameters: () => { encodings: Array<Record<string, unknown>> };
    setParameters: () => Promise<void>;
    replaceTrack: (nextTrack: LiveTrackLike | null) => Promise<void>;
  }

  interface LiveSdpInit {
    type: string;
    sdp?: string;
  }

  type LiveSocketHandler = (...args: unknown[]) => void;

  let pcSeq = 0;
  class FakeMediaStream {
    public tracks: LiveTrackLike[];
    constructor(tracks: LiveTrackLike[] = []) {
      this.tracks = tracks;
    }
    getTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return this.tracks.filter((t) => t.kind === 'audio');
    }
    getVideoTracks() {
      return this.tracks.filter((t) => t.kind === 'video');
    }
  }

  class FakeRTCPeerConnection {
    public id: number;
    public fingerprint: string;
    public signalingState: 'stable' | 'have-local-offer' | 'have-remote-offer' | 'closed' = 'stable';
    public connectionState: string = 'new';
    public iceConnectionState: string = 'new';
    public localDescription: LiveSdpInit | null = null;
    public remoteDescription: LiveSdpInit | null = null;
    public senders: LiveSenderLike[] = [];
    public ontrack: ((ev: unknown) => void) | null = null;
    public onicecandidate: ((ev: unknown) => void) | null = null;
    public oniceconnectionstatechange: (() => void) | null = null;
    public onconnectionstatechange: (() => void) | null = null;

    constructor() {
      pcSeq += 1;
      this.id = pcSeq;
      this.fingerprint = `sha-256 LIVE-FP-${this.id}`;
    }
    addTrack(track: LiveTrackLike) {
      const sender: LiveSenderLike = {
        track,
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {},
        replaceTrack: async (nextTrack: LiveTrackLike | null) => {
          sender.track = nextTrack;
        }
      };
      this.senders.push(sender);
      return sender;
    }
    addTransceiver() {}
    getTransceivers() {
      return [];
    }
    getSenders() {
      return this.senders;
    }
    async createOffer() {
      return { type: 'offer', sdp: `v=0\r\na=fingerprint:${this.fingerprint}\r\n` };
    }
    async createAnswer() {
      return { type: 'answer', sdp: `v=0\r\na=fingerprint:${this.fingerprint}\r\n` };
    }
    async setLocalDescription(desc: LiveSdpInit | null) {
      this.localDescription = desc;
      this.signalingState = desc?.type === 'offer' ? 'have-local-offer' : 'stable';
    }
    async setRemoteDescription(desc: LiveSdpInit | null) {
      if (this.remoteDescription?.sdp && desc?.sdp) {
        const oldFp = this.remoteDescription.sdp.match(/a=fingerprint:([^\r\n]+)/)?.[1];
        const newFp = desc.sdp.match(/a=fingerprint:([^\r\n]+)/)?.[1];
        if (oldFp && newFp && oldFp !== newFp) {
          throw new Error(`DTLS mismatch: ${oldFp} !== ${newFp}`);
        }
      }
      this.remoteDescription = desc;
      this.signalingState = desc?.type === 'offer' ? 'have-remote-offer' : 'stable';
    }
    async addIceCandidate() {}
    close() {
      this.signalingState = 'closed';
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  class FakeLiveSocket {
    public id: string;
    private handlers = new Map<string, LiveSocketHandler[]>();
    public peerSockets = new Map<string, FakeLiveSocket>();
    public emitted: Array<{ event: string; payload: unknown }> = [];
    constructor(id: string) {
      this.id = id;
    }
    on(event: string, fn: LiveSocketHandler) {
      const list = this.handlers.get(event) || [];
      list.push(fn);
      this.handlers.set(event, list);
    }
    off(event: string, fn: LiveSocketHandler) {
      this.handlers.set(
        event,
        (this.handlers.get(event) || []).filter((f) => f !== fn)
      );
    }
    trigger(event: string, ...args: unknown[]) {
      for (const fn of [...(this.handlers.get(event) || [])]) {
        fn(...args);
      }
    }
    emit(event: string, payload?: { targetId?: string; signal?: unknown }) {
      this.emitted.push({ event, payload });
      if (event === 'liveSignal' && payload?.targetId) {
        const target = this.peerSockets.get(payload.targetId);
        if (target) {
          queueMicrotask(() => {
            target.trigger('liveSignal', {
              senderId: this.id,
              senderUsername: this.id,
              signal: payload.signal
            });
          });
        }
      }
    }
  }

  try {
    setGlobal('window', {
      addEventListener: () => {},
      removeEventListener: () => {}
    });
    setGlobal('MediaStream', FakeMediaStream);
    setGlobal('RTCPeerConnection', FakeRTCPeerConnection);
    setGlobal('RTCSessionDescription', class {
      type: string;
      sdp: string;
      constructor(init: LiveSdpInit) {
        this.type = init.type;
        this.sdp = init.sdp || '';
      }
    });
    setGlobal('RTCIceCandidate', class {
      constructor(init: Record<string, unknown>) {
        Object.assign(this, init);
      }
    });

    const { LiveBroadcastAudioManager } = await import('../src/utils/liveBroadcastMedia');
    type LiveCtorSocket = ConstructorParameters<typeof LiveBroadcastAudioManager>[0];
    interface LiveManagerInternal {
      viewerPc: FakeRTCPeerConnection | null;
      viewerRemoteFingerprint: string | null;
      viewerPeers: Map<string, FakeRTCPeerConnection>;
    }

    const hostSock = new FakeLiveSocket('liveHost');
    const viewerSock = new FakeLiveSocket('liveViewer');
    hostSock.peerSockets.set('liveViewer', viewerSock);
    viewerSock.peerSockets.set('liveHost', hostSock);

    const hostMgr = new LiveBroadcastAudioManager(hostSock as unknown as LiveCtorSocket);
    const viewerMgr = new LiveBroadcastAudioManager(viewerSock as unknown as LiveCtorSocket);

    try {
      const stream1 = new FakeMediaStream([{ kind: 'audio', enabled: true, readyState: 'live', stop() {} }]);
      hostMgr.startBroadcaster('الغرفة العامة', stream1 as unknown as MediaStream, false);
      viewerMgr.startViewer('الغرفة العامة', 'liveHost');
      hostSock.trigger('liveViewerJoined', { viewerId: 'liveViewer' });
      await new Promise((r) => setTimeout(r, 30));

      const viewerInternal = viewerMgr as unknown as LiveManagerInternal;
      const hostInternal = hostMgr as unknown as LiveManagerInternal;
      const viewerPc1 = viewerInternal.viewerPc as FakeRTCPeerConnection;
      assert.ok(viewerPc1, '1st watch should create viewer RTCPeerConnection');
      const fp1 = viewerInternal.viewerRemoteFingerprint;
      assert.ok(fp1 && fp1.includes('LIVE-FP-'));

      // Broadcaster stops live #1 and immediately starts live #2 with a fresh stream
      hostMgr.stop();
      const stream2 = new FakeMediaStream([{ kind: 'audio', enabled: true, readyState: 'live', stop() {} }]);
      hostMgr.startBroadcaster('الغرفة العامة', stream2 as unknown as MediaStream, false);

      // Even BEFORE viewer calls stop() on stale viewerPc1, arriving offer from same broadcasterId with new DTLS fingerprint must recreate viewerPc cleanly
      hostSock.trigger('liveViewerJoined', { viewerId: 'liveViewer' });
      await new Promise((r) => setTimeout(r, 30));

      const viewerPc2 = viewerInternal.viewerPc as FakeRTCPeerConnection;
      const hostPc2 = hostInternal.viewerPeers.get('liveViewer');
      assert.ok(viewerPc2 && hostPc2, '2nd live broadcast must establish fresh PeerConnections');
      assert.notEqual(viewerPc2.id, viewerPc1.id, 'Viewer must replace stale PC when broadcaster restarts with new DTLS fingerprint');
      assert.equal(viewerPc1.signalingState, 'closed');
      assert.equal(
        hostPc2.remoteDescription?.sdp,
        viewerPc2.localDescription?.sdp,
        '2nd live broadcast answer SDP must reach broadcaster PC cleanly'
      );

      // Viewer leaves and re-watches a 2nd time cleanly
      viewerMgr.stop();
      viewerMgr.startViewer('الغرفة العامة', 'liveHost');
      hostSock.trigger('liveViewerJoined', { viewerId: 'liveViewer' });
      await new Promise((r) => setTimeout(r, 30));
      const viewerPc3 = viewerInternal.viewerPc as FakeRTCPeerConnection;
      assert.ok(viewerPc3 && viewerPc3.id !== viewerPc2.id);
    } finally {
      hostMgr.destroy();
      viewerMgr.destroy();
    }
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    });
  }
});

test('consumeAiQuota isolates moderation scope and enforces per-user daily caps', async () => {
  const { consumeAiQuota } = await import('../botAi.ts');
  const uname = `quota_test_${Date.now()}`;

  for (let i = 0; i < 40; i++) {
    const res = consumeAiQuota(uname, 'member', { scope: 'moderation' });
    assert.equal(res.allowed, true, `Expected moderation quota #${i + 1} to be allowed`);
  }
  const blockedMod = consumeAiQuota(uname, 'member', { scope: 'moderation' });
  assert.equal(blockedMod.allowed, false);

  // Exhausting moderation quota must not block explicit user AI chat quota
  const chatRes = consumeAiQuota(uname, 'member', { scope: 'chat' });
  assert.equal(chatRes.allowed, true);
});

test('screenMediaSafety blocks multi-hop SSRF redirects, redirect loops, and unsafe MIME types', async () => {
  const { screenMediaSafety } = await import('../botAi.ts');
  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

  // 2-hop redirect ending in internal metadata IP must be blocked
  let hopCall = 0;
  const ssrfRedirectScreen = await screenMediaSafety('https://cdn.example.com/start.png', 'room', {
    lookupFn: publicLookup,
    fetchFn: async () => {
      hopCall += 1;
      if (hopCall === 1) {
        return new Response(null, { status: 302, headers: { location: 'https://cdn.example.com/hop2.png' } });
      }
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    }
  });
  assert.equal(ssrfRedirectScreen.safe, false);

  // Excessive redirect chain (>4 hops) must be rejected
  const loopScreen = await screenMediaSafety('https://cdn.example.com/loop.png', 'room', {
    lookupFn: publicLookup,
    fetchFn: async () => new Response(null, { status: 302, headers: { location: 'https://cdn.example.com/next.png' } })
  });
  assert.equal(loopScreen.safe, false);

  // Disguised SVG/HTML payloads must be rejected
  const svgMimeScreen = await screenMediaSafety('https://cdn.example.com/avatar.png', 'room', {
    lookupFn: publicLookup,
    fetchFn: async () => new Response('<svg onload="alert(1)"/>', { status: 200, headers: { 'content-type': 'image/svg+xml' } })
  });
  assert.equal(svgMimeScreen.safe, false);
});

test('PWA manifest, service worker, and keep-alive bridge satisfy installability and cleanup invariants', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const manifestRaw = fs.readFileSync(path.resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.prefer_related_applications, false);
  assert.ok(typeof manifest.short_name === 'string' && manifest.short_name.length <= 12);

  const manifestIcons = manifest.icons as Array<{ sizes: string; purpose: string }>;
  const has192Any = manifestIcons.some((i) => i.sizes === '192x192' && i.purpose === 'any');
  const has512Any = manifestIcons.some((i) => i.sizes === '512x512' && i.purpose === 'any');
  const has512Maskable = manifestIcons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable');
  assert.equal(has192Any, true);
  assert.equal(has512Any, true);
  assert.equal(has512Maskable, true);

  for (const iconAsset of ['apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png']) {
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public', iconAsset)), true, `Missing ${iconAsset}`);
  }

  const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  const messageListeners = swSource.match(/self\.addEventListener\(\s*['"]message['"]/g) || [];
  assert.equal(messageListeners.length, 1, 'Expected single consolidated message listener in public/sw.js');
  assert.ok(swSource.includes("type === 'SKIP_WAITING'"));
  assert.ok(swSource.includes("'/pwa-192x192.png'"));

  const keepAliveSource = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/serviceWorkerKeepAlive.ts'), 'utf8');
  assert.equal(keepAliveSource.includes('chathassan-shell-v12'), false);
});

test('SharedClusterStore supports standalone fallback, distributed rate limits, and cross-node Pub/Sub revocation', async () => {
  const { SharedClusterStore } = await import('../server/cluster/sharedClusterStore');

  // 1. Standalone fallback when REDIS_URL is not configured
  const standalone = new SharedClusterStore({ instanceId: 'node-standalone' });
  const connected = await standalone.connect('');
  assert.equal(connected, false);
  assert.equal(standalone.getStatus().clusterMode, 'standalone');
  assert.equal(standalone.getStatus().redisConfigured, false);

  assert.equal(await standalone.checkRateLimit('auth', 'ip-1', 2, 10_000), true);
  assert.equal(await standalone.checkRateLimit('auth', 'ip-1', 2, 10_000), true);
  assert.equal(await standalone.checkRateLimit('auth', 'ip-1', 2, 10_000), false);
  assert.equal(await standalone.publishSessionRevocation({ username: 'ali' }), false);

  // 2. Shared in-memory Redis broker across 2 cluster instances
  const sharedCounters = new Map<string, number>();
  const sharedStrings = new Map<string, string>();
  const sharedHashes = new Map<string, Map<string, string>>();
  const channelSubs = new Map<string, Set<(msg: string, ch: string) => void>>();
  let forceIncrError = false;

  const makeMockRedisClient = () => {
    const subscriptions = new Map<string, (msg: string, ch: string) => void>();
    const client = {
      isOpen: true,
      isReady: true,
      async connect() {
        client.isOpen = true;
        client.isReady = true;
      },
      async quit() {
        for (const [ch, fn] of subscriptions.entries()) {
          channelSubs.get(ch)?.delete(fn);
        }
        subscriptions.clear();
        client.isOpen = false;
        client.isReady = false;
      },
      async incr(key: string) {
        if (forceIncrError) throw new Error('Simulated transient Redis disconnect');
        const next = (sharedCounters.get(key) || 0) + 1;
        sharedCounters.set(key, next);
        return next;
      },
      async pExpire() {
        return 1;
      },
      async set(key: string, value: string) {
        sharedStrings.set(key, value);
        return 'OK';
      },
      async get(key: string) {
        return sharedStrings.get(key) ?? null;
      },
      async hSet(key: string, field: string, value: string) {
        let map = sharedHashes.get(key);
        if (!map) {
          map = new Map<string, string>();
          sharedHashes.set(key, map);
        }
        map.set(field, value);
        return 1;
      },
      async hGet(key: string, field: string) {
        return sharedHashes.get(key)?.get(field) ?? null;
      },
      async hGetAll(key: string) {
        const map = sharedHashes.get(key);
        if (!map) return {};
        return Object.fromEntries(map.entries());
      },
      async hDel(key: string, field: string) {
        const existed = sharedHashes.get(key)?.delete(field) ? 1 : 0;
        return existed;
      },
      async publish(channel: string, message: string) {
        const listeners = channelSubs.get(channel);
        if (!listeners) return 0;
        for (const fn of listeners) {
          fn(message, channel);
        }
        return listeners.size;
      },
      async subscribe(channel: string, listener: (msg: string, ch: string) => void) {
        let set = channelSubs.get(channel);
        if (!set) {
          set = new Set();
          channelSubs.set(channel, set);
        }
        set.add(listener);
        subscriptions.set(channel, listener);
      },
      duplicate() {
        return makeMockRedisClient();
      },
      on() {
        return client;
      }
    };
    return client;
  };

  const nodeA = new SharedClusterStore({
    instanceId: 'node-a',
    createRedisClient: () => makeMockRedisClient()
  });
  const nodeB = new SharedClusterStore({
    instanceId: 'node-b',
    createRedisClient: () => makeMockRedisClient()
  });

  try {
    assert.equal(await nodeA.connect('redis://127.0.0.1:6379'), true);
    assert.equal(await nodeB.connect('redis://127.0.0.1:6379'), true);
    assert.equal(nodeA.getStatus().clusterMode, 'redis');
    assert.equal(nodeB.getStatus().clusterMode, 'redis');

    // Rate limit count is shared across both cluster instances
    assert.equal(await nodeA.checkRateLimit('claim-admin', '10.0.0.1', 3, 60_000), true);
    assert.equal(await nodeB.checkRateLimit('claim-admin', '10.0.0.1', 3, 60_000), true);
    assert.equal(await nodeA.checkRateLimit('claim-admin', '10.0.0.1', 3, 60_000), true);
    assert.equal(await nodeB.checkRateLimit('claim-admin', '10.0.0.1', 3, 60_000), false);

    // Transient Redis error gracefully falls back to local rate-limit window without crashing
    forceIncrError = true;
    assert.equal(await nodeA.checkRateLimit('upload-media', '10.0.0.2', 1, 60_000), true);
    assert.equal(await nodeA.checkRateLimit('upload-media', '10.0.0.2', 1, 60_000), false);
    forceIncrError = false;

    // Cross-node session revocation reaches nodeB and ignores origin nodeA
    const receivedByA: string[] = [];
    const receivedByB: string[] = [];
    nodeA.onSessionRevocation((evt) => receivedByA.push(evt.username || ''));
    nodeB.onSessionRevocation((evt) => receivedByB.push(evt.username || ''));

    assert.equal(await nodeA.publishSessionRevocation({ username: 'LaylaTest', bumpVersion: true }), true);
    assert.deepEqual(receivedByA, []);
    assert.deepEqual(receivedByB, ['LaylaTest']);

    // Cross-node activeSessions Hash + Pub/Sub replication
    const syncedSessionsB: string[] = [];
    nodeB.onClusterSessionSync((evt) => syncedSessionsB.push(`${evt.op}:${evt.sessionToken}`));
    assert.equal(await nodeA.syncClusterSession('tok-shared-1', { sessionToken: 'tok-shared-1', user: { username: 'Tariq' } }), true);
    assert.deepEqual(syncedSessionsB, ['upsert:tok-shared-1']);
    const hydratedSess = await nodeB.getClusterSession<{ user: { username: string } }>('tok-shared-1');
    assert.equal(hydratedSess?.user?.username, 'Tariq');
    assert.equal(await nodeA.deleteClusterSession('tok-shared-1'), true);
    assert.equal(await nodeB.getClusterSession('tok-shared-1'), null);

    // Cross-node live users presence sync
    await nodeA.syncClusterPresence([{ id: 'sock-a1', username: 'Rami', room: 'الغرفة العامة', lastActiveTime: Date.now() }]);
    const remoteUsersOnB = nodeB.getRemotePresenceUsers<{ username: string }>();
    assert.equal(remoteUsersOnB.length, 1);
    assert.equal(remoteUsersOnB[0].username, 'Rami');
    assert.equal(nodeB.getStatus().remoteInstances, 1);
    assert.equal(nodeB.getStatus().remoteUsersCount, 1);

    // Cross-node chatRooms sync
    const roomsOnB: number[] = [];
    nodeB.onClusterRoomsSync((rooms) => roomsOnB.push(rooms.length));
    await nodeA.syncClusterRooms([{ id: 'room-cluster-1', name: 'غرفة الكلستر' }]);
    assert.deepEqual(roomsOnB, [1]);
    const hydratedRooms = await nodeB.hydrateClusterRooms<{ id: string }>();
    assert.equal(hydratedRooms?.[0]?.id, 'room-cluster-1');

    // Distributed SocketFloodGuard cross-node cooldown propagation
    const { SocketFloodGuard } = await import('../server/security/floodGuard');
    const guardA = new SocketFloodGuard(2, 0.1, 5000);
    const guardB = new SocketFloodGuard(2, 0.1, 5000);
    guardA.bindClusterBridge(nodeA);
    guardB.bindClusterBridge(nodeB);
    assert.equal(guardA.isAllowed('u:flooder'), true);
    assert.equal(guardA.isAllowed('u:flooder'), true);
    // Exhaust bucket + trigger 5 bursts to publish distributed penalty
    for (let i = 0; i < 6; i++) guardA.isAllowed('u:flooder');
    assert.equal(guardA.isAllowed('u:flooder'), false);
    assert.equal(guardB.isAllowed('u:flooder'), false);
    guardA.reset('u:flooder');
    assert.equal(guardB.isAllowed('u:flooder'), true);
  } finally {
    await nodeA.shutdown();
    await nodeB.shutdown();
  }
});

test('deviceFingerprint module normalizes inputs, parses components, and matches cross-browser device hardware', async () => {
  const {
    normalizeDeviceFingerprint,
    getPersistentUid,
    getHardwareCore,
    getCrossBrowserHwId,
    parseFingerprintComponents,
    areFingerprintsFromSameDevice
  } = await import('../server/security/deviceFingerprint');

  assert.equal(normalizeDeviceFingerprint('  fp-abc  '), 'fp-abc');
  assert.equal(normalizeDeviceFingerprint({ fingerprintId: ' fp-obj ' }), 'fp-obj');
  assert.equal(normalizeDeviceFingerprint(null), '');

  const fpChrome = 'Android|8||cnv111|gpu222|aud333|loc444|scr555|hw99999|uid887766.Chrome';
  const fpFirefoxSameUid = 'Android|8||cnvAAA|gpuBBB|audCCC|locDDD|scrEEE|hw11111|uid887766.Firefox';
  const fpOtherBrowserSameHw = 'Android|8||cnv000|gpu222|aud333|loc000|scr555|hw77777|uidOTHER1.Safari';
  const fpDifferentDevice = 'Windows|16||cnv999|gpu888|aud777|loc666|scr444|hw33333|uidDIFF99.Edge';

  assert.equal(getPersistentUid(fpChrome), 'uid887766');
  assert.equal(getHardwareCore(fpChrome), 'Android|8||cnv111|gpu222|aud333|loc444|scr555|hw99999');
  assert.equal(getCrossBrowserHwId(fpChrome), 'hw99999');

  const parsed = parseFingerprintComponents(fpChrome);
  assert.ok(parsed);
  assert.equal(parsed.os, 'Android');
  assert.equal(parsed.cores, '8');
  assert.equal(parsed.uid, 'uid887766');
  assert.equal(parsed.browser, 'Chrome');

  assert.equal(areFingerprintsFromSameDevice('FP-DEV-STANDARD', fpChrome).match, false);
  assert.equal(areFingerprintsFromSameDevice(fpChrome, fpFirefoxSameUid).match, true);
  assert.equal(areFingerprintsFromSameDevice(fpChrome, fpOtherBrowserSameHw).match, true);
  assert.equal(areFingerprintsFromSameDevice(fpChrome, fpDifferentDevice).match, false);
});

test('networkQualityEngine maintains anti-stutter audio bitrate floors and defaults missing NetworkInformation to fast tier', async () => {
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/605.1.15' },
      writable: true,
      configurable: true
    });

    const {
      getNetworkConnectionSnapshot,
      getEffectiveQualityProfile,
      setServerChatQualitySettings,
      setUserLocalWeakNetOverride,
      clampChatQualitySettings,
      QUALITY_PRESET_TEMPLATES
    } = await import('../src/utils/networkQualityEngine');

    setUserLocalWeakNetOverride('inherit');
    const snap = getNetworkConnectionSnapshot();
    assert.equal(snap.tier, 'fast', 'Browsers without navigator.connection (Safari/Firefox) should default to fast tier');

    setServerChatQualitySettings(QUALITY_PRESET_TEMPLATES.high);
    const highProfile = getEffectiveQualityProfile();
    assert.ok(highProfile.micAudioBitrateKbps >= 32, `High mic bitrate (${highProfile.micAudioBitrateKbps}) should be >= 32kbps`);

    setServerChatQualitySettings(QUALITY_PRESET_TEMPLATES.weak);
    const weakProfile = getEffectiveQualityProfile();
    assert.ok(weakProfile.micAudioBitrateKbps >= 20, `Weak mic bitrate (${weakProfile.micAudioBitrateKbps}) should be >= 20kbps`);
    assert.equal(weakProfile.pcmFallbackSampleRate, 11025);
    assert.equal(weakProfile.pcmFallbackChunkMs, 280);

    const clampedLowest = clampChatQualitySettings({ micAudioBitrateKbps: 6, musicBitrateKbps: 8, privateCallAudioBitrateKbps: 6 });
    assert.ok(clampedLowest.micAudioBitrateKbps >= 16, 'Mic bitrate must clamp at >= 16kbps');
    assert.ok(clampedLowest.musicBitrateKbps >= 20, 'Music bitrate must clamp at >= 20kbps');
    assert.ok(clampedLowest.privateCallAudioBitrateKbps >= 14, 'Private call bitrate must clamp at >= 14kbps');

    setServerChatQualitySettings(QUALITY_PRESET_TEMPLATES.auto);
  } finally {
    if (prevNavDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

test('AudioMeshManager bypasses Web Audio DSP chain by default and emits cancelVoiceFallback when remote track arrives', async () => {
  const keys = [
    'window',
    'document',
    'navigator',
    'RTCPeerConnection',
    'RTCSessionDescription',
    'RTCIceCandidate',
    'AudioContext',
    'MediaStream',
    'requestAnimationFrame',
    'cancelAnimationFrame'
  ];
  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const k of keys) prevDescriptors.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setGlobal = (k: string, v: unknown) => {
    Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true });
  };

  interface TrackStub {
    kind: string;
    enabled: boolean;
    readyState: string;
    stop: () => void;
    applyConstraints?: () => Promise<void>;
  }

  class StreamStub {
    public tracks: TrackStub[];
    constructor(tracks: TrackStub[] = []) {
      this.tracks = tracks;
    }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
  }

  let lastPc: PeerStub | null = null;
  class PeerStub {
    public signalingState = 'stable';
    public connectionState = 'new';
    public iceConnectionState = 'new';
    public localDescription: RTCSessionDescriptionInit | null = null;
    public remoteDescription: RTCSessionDescriptionInit | null = null;
    public ontrack: ((ev: { streams?: StreamStub[]; track: TrackStub }) => void) | null = null;
    public onicecandidate: ((ev: unknown) => void) | null = null;
    public oniceconnectionstatechange: (() => void) | null = null;
    public onconnectionstatechange: (() => void) | null = null;
    public addedTracks: TrackStub[] = [];
    public transceivers: Array<{ direction: string; sender: { track: TrackStub | null; replaceTrack: (t: TrackStub | null) => Promise<void>; getParameters: () => { encodings: Array<Record<string, unknown>> }; setParameters: () => Promise<void> }; receiver: { track: { kind: string; readyState: string } } }> = [];
    constructor() {
      lastPc = this;
    }
    getTransceivers() { return this.transceivers; }
    getSenders() { return this.transceivers.map((t) => t.sender); }
    addTrack(track: TrackStub) {
      this.addedTracks.push(track);
      const sender = {
        track: track as TrackStub | null,
        replaceTrack: async (t: TrackStub | null) => { sender.track = t; },
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {}
      };
      this.transceivers.push({ direction: 'sendrecv', sender, receiver: { track: { kind: 'audio', readyState: 'live' } } });
      return sender;
    }
    addTransceiver(_kind: string, init?: { direction?: string }) {
      const sender = {
        track: null as TrackStub | null,
        replaceTrack: async (t: TrackStub | null) => { sender.track = t; },
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {}
      };
      const tr = { direction: init?.direction || 'recvonly', sender, receiver: { track: { kind: 'audio', readyState: 'live' } } };
      this.transceivers.push(tr);
      return tr;
    }
    async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\na=rtpmap:111 opus/48000/2\r\n' }; }
    async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\na=rtpmap:111 opus/48000/2\r\n' }; }
    async setLocalDescription(d: RTCSessionDescriptionInit) { this.localDescription = d; }
    async setRemoteDescription(d: RTCSessionDescriptionInit) { this.remoteDescription = d; }
    async addIceCandidate() {}
    close() { this.connectionState = 'closed'; this.iceConnectionState = 'closed'; }
  }

  class CtxNode {
    connect() { return this; }
    disconnect() {}
  }
  class CtxStub {
    public state: 'suspended' | 'running' | 'closed' = 'running';
    public currentTime = 0;
    public sampleRate = 48000;
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    createMediaStreamSource() { return new CtxNode(); }
    createMediaStreamDestination() { return { stream: new StreamStub([]) }; }
    createGain() { return Object.assign(new CtxNode(), { gain: { value: 1, setValueAtTime() {}, setTargetAtTime() {} } }); }
    createAnalyser() { return Object.assign(new CtxNode(), { fftSize: 256, frequencyBinCount: 128, smoothingTimeConstant: 0.5, getByteFrequencyData() {}, getFloatTimeDomainData() {} }); }
    createBiquadFilter() { return Object.assign(new CtxNode(), { type: 'highpass', frequency: { value: 100 }, Q: { value: 0.75 }, gain: { value: 0 } }); }
    createDynamicsCompressor() { return Object.assign(new CtxNode(), { threshold: { value: -24 }, knee: { value: 18 }, ratio: { value: 4 }, attack: { value: 0.005 }, release: { value: 0.15 } }); }
  }

  const emittedEvents: Array<{ event: string; payload: unknown }> = [];
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const fakeSocket = {
    id: 'listener-local',
    on(ev: string, fn: (...args: unknown[]) => void) {
      const list = handlers.get(ev) || [];
      list.push(fn);
      handlers.set(ev, list);
    },
    off(ev: string, fn: (...args: unknown[]) => void) {
      handlers.set(ev, (handlers.get(ev) || []).filter((f) => f !== fn));
    },
    emit(ev: string, payload?: unknown, cb?: (r: { ok: boolean }) => void) {
      emittedEvents.push({ event: ev, payload });
      if (ev === 'takeMic' && typeof cb === 'function') cb({ ok: true });
    },
    trigger(ev: string, payload?: unknown) {
      for (const fn of handlers.get(ev) || []) fn(payload);
    }
  };

  try {
    const fakeBodyChildren: unknown[] = [];
    setGlobal('window', { AudioContext: CtxStub, addEventListener: () => {}, removeEventListener: () => {} });
    setGlobal('document', {
      getElementById: () => null,
      createElement: () => ({
        style: {},
        muted: false,
        paused: false,
        srcObject: null as unknown,
        setAttribute() {},
        play: async () => {},
        pause() {},
        remove() {},
        appendChild(c: unknown) { fakeBodyChildren.push(c); }
      }),
      body: { appendChild(c: unknown) { fakeBodyChildren.push(c); } }
    });
    setGlobal('MediaStream', StreamStub);
    setGlobal('RTCPeerConnection', PeerStub);
    setGlobal('RTCSessionDescription', class { constructor(init: Record<string, unknown>) { Object.assign(this, init); } });
    setGlobal('RTCIceCandidate', class { constructor(init: Record<string, unknown>) { Object.assign(this, init); } });
    setGlobal('AudioContext', CtxStub);
    setGlobal('requestAnimationFrame', () => 1);
    setGlobal('cancelAnimationFrame', () => {});
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => new StreamStub([{ kind: 'audio', enabled: true, readyState: 'live', stop() {}, applyConstraints: async () => {} }])
      }
    });

    const { AudioMeshManager } = await import('../src/utils/audioMesh');
    const mgr = new AudioMeshManager(fakeSocket as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);
    try {
      const defaults = mgr.getStudioSettings();
      assert.equal(defaults.noiseSuppression, false, 'Web Audio noiseFilterEnabled must default false to avoid DSP stutter');
      assert.equal(defaults.echoCancellation, false, 'Web Audio smartEchoIsolationEnabled must default false by default');

      const takeRes = await mgr.takeMicSlot(1);
      assert.equal(takeRes.ok, true);
      assert.equal(mgr.getSmartIsolationStatus().hasIsolatedMicBus, false, 'Normal speech must bypass Web Audio compressor/gate chain');

      // Simulate offer from a remote speaker and incoming ontrack -> listener must emit cancelVoiceFallback
      fakeSocket.trigger('voiceSignal', {
        senderId: 'speaker-remote',
        senderUsername: 'SpeakerRemote',
        signal: { type: 'offer', sdp: 'v=0\r\na=rtpmap:111 opus/48000/2\r\n' }
      });
      await new Promise((r) => setTimeout(r, 20));
      const peerInstance = lastPc as unknown as PeerStub | null;
      assert.ok(peerInstance?.ontrack, 'PeerConnection must register ontrack handler');
      const remoteTrack: TrackStub = { kind: 'audio', enabled: true, readyState: 'live', stop() {} };
      peerInstance!.ontrack!({ streams: [new StreamStub([remoteTrack])], track: remoteTrack });
      assert.ok(
        emittedEvents.some((e) => e.event === 'cancelVoiceFallback' && (e.payload as { speakerId?: string })?.speakerId === 'speaker-remote'),
        'Incoming WebRTC audio track must cancel server PCM fallback'
      );
    } finally {
      mgr.destroy();
    }
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});

test('Service Worker, fonts.css, connectionKeepAlive, and clientDeltaCache enforce lightweight runtime footprint', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = process.cwd();

  const swSource = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  assert.match(swSource, /SW_CACHE_VERSION\s*=\s*'chathassan-shell-v17'/);
  assert.match(swSource, /SW_FONT_CACHE\s*=\s*'chathassan-fonts-v2'/);
  assert.match(swSource, /MAX_FONT_CACHE_ENTRIES\s*=\s*8\b/);
  assert.match(swSource, /MAX_FONT_CACHE_BYTES\s*=\s*128\s*\*\s*1024/);
  assert.match(swSource, /isCoreFontAsset/);
  assert.match(swSource, /!data\.force\s*&&\s*data\.socketConnected\s*===\s*true\s*&&\s*data\.appVisible\s*!==\s*false/);

  const fontsCss = fs.readFileSync(path.join(root, 'public/fonts/fonts.css'), 'utf8');
  assert.doesNotMatch(fontsCss, /unicode-range:\s*U\+0460-052F/i, 'Unused Cyrillic Inter subsets should not be declared');
  assert.doesNotMatch(fontsCss, /unicode-range:\s*U\+1F00-1FFF/i, 'Unused Greek Inter subsets should not be declared');

  const keepAliveSrc = fs.readFileSync(path.join(root, 'src/utils/connectionKeepAlive.ts'), 'utf8');
  assert.match(keepAliveSrc, /VISIBLE_HEARTBEAT_INTERVAL_MS\s*=\s*25000/);
  assert.match(keepAliveSrc, /if\s*\(isHidden\)\s*\{\s*sendKeepAliveHttp\(\);/);

  const { saveDeltaCachePatch, readDeltaCache } = await import('../src/utils/clientDeltaCache');
  const saved = saveDeltaCachePatch({
    versions: { rooms: 'v1' },
    data: {
      rooms: [{ id: 'r1', name: 'General', owner: 'admin' } as never],
      recentLogins: [{ username: 'Guest1', timestamp: Date.now() } as never]
    }
  });
  assert.ok(readDeltaCache().versions.rooms === 'v1');
  assert.ok(JSON.stringify(saved).length <= 96 * 1024);
});

test('AudioMeshManager lowers ICE pool to 3, supports LiveKit SFU publish/subscribe without P2P offers, and server.ts avoids blocking mirror writes', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const serverSource = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSource, /scheduleCompactLocalJsonMirror/);
  assert.doesNotMatch(serverSource, /fs\.writeFileSync\s*\(\s*localFile\s*,\s*JSON\.stringify\s*\([^,]+,\s*null\s*,\s*2\)/);

  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (key: string, val: unknown) => {
    if (!prevDescriptors.has(key)) {
      prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
  };

  class TrackStub {
    kind = 'audio';
    enabled = true;
    readyState = 'live';
    stop() {}
    async applyConstraints() {}
  }
  class StreamStub {
    private tracks: TrackStub[];
    constructor(tracks: TrackStub[] = [new TrackStub()]) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks; }
  }
  let p2pConstructCount = 0;
  class PeerStub {
    constructor() { p2pConstructCount += 1; }
  }
  class CtxStub {
    state = 'running';
    destination = {};
    async resume() {}
    async close() {}
    createAnalyser() { return { fftSize: 256, smoothingTimeConstant: 0.4, frequencyBinCount: 16, getByteFrequencyData() {} }; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createMediaStreamDestination() { return { stream: new StreamStub([]) }; }
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
    createStereoPanner() { return { pan: { value: 0 }, connect() {}, disconnect() {} }; }
    createBiquadFilter() { return { type: 'lowpass', frequency: { value: 1000 }, Q: { value: 1 }, gain: { value: 0 }, connect() {}, disconnect() {} }; }
    createWaveShaper() { return { curve: null, connect() {}, disconnect() {} }; }
    createDelay() { return { delayTime: { value: 0 }, connect() {}, disconnect() {} }; }
    createOscillator() { return { type: 'sine', frequency: { value: 50 }, connect() {}, start() {}, stop() {}, disconnect() {} }; }
  }

  const emittedEvents: Array<{ event: string; payload: unknown }> = [];
  const socketHandlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const fakeSocket = {
    id: 'sfu-local-1',
    on(ev: string, fn: (...args: unknown[]) => void) {
      const list = socketHandlers.get(ev) || [];
      list.push(fn);
      socketHandlers.set(ev, list);
    },
    off(ev: string, fn: (...args: unknown[]) => void) {
      socketHandlers.set(ev, (socketHandlers.get(ev) || []).filter((f) => f !== fn));
    },
    emit(ev: string, payload?: unknown, cb?: (r: { ok: boolean }) => void) {
      emittedEvents.push({ event: ev, payload });
      if (ev === 'takeMic' && typeof cb === 'function') cb({ ok: true });
    },
    trigger(ev: string, payload?: unknown) {
      for (const fn of socketHandlers.get(ev) || []) fn(payload);
    }
  };

  try {
    setGlobal('window', { AudioContext: CtxStub, addEventListener: () => {}, removeEventListener: () => {} });
    setGlobal('document', {
      getElementById: () => null,
      createElement: () => ({
        id: '',
        style: {},
        muted: false,
        paused: false,
        volume: 1,
        srcObject: null as unknown,
        setAttribute() {},
        appendChild() {},
        play: async () => {},
        pause() {},
        remove() {}
      }),
      body: { appendChild() {} }
    });
    setGlobal('MediaStream', StreamStub);
    setGlobal('RTCPeerConnection', PeerStub);
    setGlobal('AudioContext', CtxStub);
    setGlobal('requestAnimationFrame', () => 1);
    setGlobal('cancelAnimationFrame', () => {});
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => new StreamStub([new TrackStub()])
      }
    });

    const { AudioMeshManager, ICE_SERVERS } = await import('../src/utils/audioMesh');
    assert.equal(ICE_SERVERS.iceCandidatePoolSize, 3);

    const mgr = new AudioMeshManager(fakeSocket as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);
    const roomListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const publishedTracks: unknown[] = [];
    let connectArgs: { url?: string; token?: string } = {};
    let disconnected = false;
    let fakeMediaEl: {
      style: Record<string, string>;
      muted: boolean;
      volume: number;
      paused: boolean;
      play: () => Promise<void>;
      pause: () => void;
      remove: () => void;
    } | null = null;

    mgr.setLiveKitLoader(async () => ({
      RoomEvent: {
        TrackSubscribed: 'trackSubscribed',
        TrackUnsubscribed: 'trackUnsubscribed',
        Disconnected: 'disconnected'
      },
      Room: class {
        on(ev: string, fn: (...args: unknown[]) => void) {
          const list = roomListeners.get(ev) || [];
          list.push(fn);
          roomListeners.set(ev, list);
        }
        async connect(url: string, token: string) {
          connectArgs = { url, token };
        }
        async disconnect() {
          disconnected = true;
        }
        localParticipant = {
          publishTrack: async (track: unknown) => { publishedTracks.push(track); },
          unpublishTrack: async () => {}
        };
      }
    }));

    try {
      mgr.setRoomSfuConfig(
        {
          sfuEnabled: true,
          provider: 'livekit',
          url: 'wss://livekit.test.local',
          token: 'lk-jwt-token-listener',
          canPublish: false
        },
        'الغرفة العامة'
      );
      await new Promise((r) => setTimeout(r, 30));

      assert.equal(mgr.isSfuActive(), true);
      assert.equal(connectArgs.url, 'wss://livekit.test.local');
      assert.equal(connectArgs.token, 'lk-jwt-token-listener');

      // Reconnecting with a publish-capable token for the same LiveKit URL must reconnect with the new JWT
      mgr.setRoomSfuConfig(
        {
          sfuEnabled: true,
          provider: 'livekit',
          url: 'wss://livekit.test.local',
          token: 'lk-jwt-token',
          canPublish: true
        },
        'الغرفة العامة'
      );
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(connectArgs.token, 'lk-jwt-token');

      // Simulate LiveKit remote speaker audio track subscribed
      fakeMediaEl = {
        style: {},
        muted: false,
        volume: 1,
        paused: false,
        play: async () => {},
        pause() {},
        remove() {},
        setAttribute() {}
      } as typeof fakeMediaEl & { setAttribute: () => void };
      const fakeRemoteTrack = {
        kind: 'audio',
        attach: () => fakeMediaEl as unknown as HTMLMediaElement,
        detach: () => [fakeMediaEl as unknown as HTMLMediaElement]
      };
      for (const fn of roomListeners.get('trackSubscribed') || []) {
        fn(fakeRemoteTrack, { trackSid: 'tr-1' }, { sid: 'lk-part-1', identity: 'RemoteSfuSpeaker' });
      }
      assert.equal(mgr.hasConnectedPeer(), true);
      assert.ok(
        emittedEvents.some(
          (e) => e.event === 'cancelVoiceFallback' && (e.payload as { speakerId?: string })?.speakerId === 'RemoteSfuSpeaker'
        ),
        'SFU TrackSubscribed must cancel PCM fallback'
      );

      // P2P mesh signaling events must NOT create RTCPeerConnection while SFU is active
      fakeSocket.trigger('voiceRoomUsers', [{ id: 'peer-2', username: 'Peer2', isVoice: false }]);
      fakeSocket.trigger('voiceNewListener', { id: 'peer-3', username: 'Peer3' });
      assert.equal(p2pConstructCount, 0, 'Must skip P2P RTCPeerConnection creation when LiveKit SFU is active');

      // Taking mic must publish track through LiveKit localParticipant
      const takeRes = await mgr.takeMicSlot(1);
      assert.equal(takeRes.ok, true);
      assert.equal(publishedTracks.length, 1, 'takeMicSlot must publish local mic track via LiveKit');
    } finally {
      mgr.destroy();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(disconnected, true, 'destroy() must disconnect LiveKit room cleanly');
    }
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});

test('toSafeHttpOrRelativeUrl allows safe URLs and blocks dangerous URI schemes', () => {
  assert.equal(toSafeHttpOrRelativeUrl('https://youtube.com/watch?v=123'), 'https://youtube.com/watch?v=123');
  assert.equal(toSafeHttpOrRelativeUrl('http://localhost:3000/uploads/a.png'), 'http://localhost:3000/uploads/a.png');
  assert.equal(toSafeHttpOrRelativeUrl('/uploads/hassanpro_chat/test.webp'), '/uploads/hassanpro_chat/test.webp');

  assert.equal(toSafeHttpOrRelativeUrl('javascript:alert(1)'), '#');
  assert.equal(toSafeHttpOrRelativeUrl('  JaVaScRiPt:alert(document.cookie) '), '#');
  assert.equal(toSafeHttpOrRelativeUrl('data:text/html,<script>alert(1)</script>'), '#');
  assert.equal(toSafeHttpOrRelativeUrl('vbscript:msgbox(1)'), '#');
  assert.equal(toSafeHttpOrRelativeUrl('//evil.example/payload'), '#');
  assert.equal(toSafeHttpOrRelativeUrl(''), '#');
});

test('CloudinaryStorageAdapter.deleteFile removes local /uploads fallback files even without Cloudinary keys', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hassan-storage-del-'));
  try {
    const adapter = new CloudinaryStorageAdapter({
      provider: 'cloudinary',
      localUploadsDir: tmpDir
    });
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
    const saved = await adapter.saveBuffer(fakePng, 'avatar.png', 'image/png', 'avatars');
    assert.equal(saved.success, true);
    assert.equal(saved.provider, 'local');
    assert.ok(saved.url.startsWith('/uploads/'));

    const relPart = saved.url.replace(/^\/uploads\//, '');
    const diskFile = path.join(tmpDir, relPart);
    assert.equal(fs.existsSync(diskFile), true);

    const deleted = await adapter.deleteFile(saved.url);
    assert.equal(deleted, true);
    assert.equal(fs.existsSync(diskFile), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AudioMeshManager updates micGain in-place without graph rebuilds, preserves DTLS across failed ICE restart, and smooths WAV downsampling', async () => {
  // 1) Anti-aliased box-averaging in encodeDownsampledWavBase64
  const { encodeDownsampledWavBase64, AudioMeshManager } = await import('../src/utils/audioMesh');
  const nyquistSpikes = new Float32Array(48);
  for (let i = 0; i < nyquistSpikes.length; i++) {
    nyquistSpikes[i] = i % 2 === 0 ? 0.9 : -0.9;
  }
  const wavUri = encodeDownsampledWavBase64(nyquistSpikes, 48000, 16000);
  assert.ok(wavUri.startsWith('data:audio/wav;base64,'));
  const wavBuf = Buffer.from(wavUri.slice('data:audio/wav;base64,'.length), 'base64');
  assert.equal(wavBuf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wavBuf.readUInt32LE(24), 16000);
  // First 3-sample box average of [+0.9, -0.9, +0.9] = +0.3 -> ~9830 (not +29490 full-scale aliasing!)
  assert.ok(Math.abs(wavBuf.readInt16LE(44)) < 12000, 'Downsampler should average sample windows to attenuate Nyquist aliasing');

  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (key: string, value: unknown) => {
    prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };

  type TrackStub = { kind: 'audio'; enabled: boolean; readyState: 'live' | 'ended'; stop: () => void; applyConstraints?: () => Promise<void> };
  class StreamStub {
    private tracks: TrackStub[];
    constructor(tracks: TrackStub[] = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
    addTrack(t: TrackStub) { this.tracks.push(t); }
  }

  let pcConstructCount = 0;
  let replaceTrackCount = 0;
  const createdPcs: PeerStub[] = [];

  class PeerStub {
    public iceConnectionState: RTCIceConnectionState = 'new';
    public connectionState: RTCPeerConnectionState = 'new';
    public signalingState: RTCSignalingState = 'stable';
    public localDescription: RTCSessionDescriptionInit | null = null;
    public remoteDescription: RTCSessionDescriptionInit | null = null;
    public currentRemoteDescription: RTCSessionDescriptionInit | null = null;
    public ontrack: ((e: { streams: StreamStub[]; track: TrackStub }) => void) | null = null;
    public onicecandidate: ((e: { candidate: null }) => void) | null = null;
    public oniceconnectionstatechange: (() => void) | null = null;
    public onconnectionstatechange: (() => void) | null = null;
    private transceivers: Array<{
      direction: string;
      sender: { track: TrackStub | null; replaceTrack: (t: TrackStub) => Promise<void>; getParameters: () => { encodings: Array<Record<string, unknown>> }; setParameters: () => Promise<void> };
      receiver: { track: TrackStub | null };
    }> = [];
    constructor() {
      pcConstructCount += 1;
      createdPcs.push(this);
    }
    getSenders() { return this.transceivers.map((t) => t.sender); }
    getTransceivers() { return this.transceivers; }
    addTrack(track: TrackStub) {
      this.transceivers.push({
        direction: 'sendrecv',
        sender: {
          track,
          replaceTrack: async (next: TrackStub) => {
            replaceTrackCount += 1;
            this.transceivers[0].sender.track = next;
          },
          getParameters: () => ({ encodings: [{}] }),
          setParameters: async () => {}
        },
        receiver: { track: null }
      });
    }
    addTransceiver() {
      const tr = {
        direction: 'recvonly',
        sender: {
          track: null as TrackStub | null,
          replaceTrack: async () => { replaceTrackCount += 1; },
          getParameters: () => ({ encodings: [{}] }),
          setParameters: async () => {}
        },
        receiver: { track: { kind: 'audio' as const, enabled: true, readyState: 'live' as const, stop() {} } }
      };
      this.transceivers.push(tr);
      return tr;
    }
    async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\na=fingerprint:sha-256 11:22:33\r\na=rtpmap:111 opus/48000/2\r\n' }; }
    async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\na=fingerprint:sha-256 44:55:66\r\na=rtpmap:111 opus/48000/2\r\n' }; }
    async setLocalDescription(d: RTCSessionDescriptionInit) { this.localDescription = d; }
    async setRemoteDescription(d: RTCSessionDescriptionInit) {
      this.remoteDescription = d;
      this.currentRemoteDescription = d;
    }
    async addIceCandidate() {}
    close() {
      this.signalingState = 'closed';
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    }
  }

  const createdMasterGains: Array<{ gain: { value: number; setTargetAtTime?: (v: number) => void } }> = [];
  class CtxNode { connect() { return this; } disconnect() {} }
  class CtxStub {
    public state: 'suspended' | 'running' | 'closed' = 'running';
    public currentTime = 0;
    public sampleRate = 48000;
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    createMediaStreamSource() { return new CtxNode(); }
    createMediaStreamDestination() {
      return { stream: new StreamStub([{ kind: 'audio', enabled: true, readyState: 'live', stop() {} }]) };
    }
    createGain() {
      const node = Object.assign(new CtxNode(), {
        gain: {
          value: 1,
          setValueAtTime(v: number) { this.value = v; },
          setTargetAtTime(v: number) { this.value = v; }
        }
      });
      createdMasterGains.push(node);
      return node;
    }
    createAnalyser() { return Object.assign(new CtxNode(), { fftSize: 256, frequencyBinCount: 128, smoothingTimeConstant: 0.5, getByteFrequencyData() {}, getFloatTimeDomainData() {} }); }
    createBiquadFilter() { return Object.assign(new CtxNode(), { type: 'highpass', frequency: { value: 100 }, Q: { value: 0.75 }, gain: { value: 0 } }); }
  }

  const handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  const fakeSocket = {
    id: 'local-peer',
    on(ev: string, fn: (...args: unknown[]) => void) {
      const list = handlers.get(ev) || [];
      list.push(fn);
      handlers.set(ev, list);
    },
    off(ev: string, fn: (...args: unknown[]) => void) {
      handlers.set(ev, (handlers.get(ev) || []).filter((f) => f !== fn));
    },
    emit(ev: string, _payload?: unknown, cb?: (r: { ok: boolean }) => void) {
      if (ev === 'takeMic' && typeof cb === 'function') cb({ ok: true });
    },
    trigger(ev: string, payload?: unknown) {
      for (const fn of handlers.get(ev) || []) fn(payload);
    }
  };

  try {
    setGlobal('window', { AudioContext: CtxStub, addEventListener: () => {}, removeEventListener: () => {} });
    setGlobal('document', {
      getElementById: () => null,
      createElement: () => ({
        style: {}, muted: false, paused: false, srcObject: null,
        setAttribute() {}, play: async () => {}, pause() {}, remove() {}, appendChild() {}
      }),
      body: { appendChild() {} }
    });
    setGlobal('MediaStream', StreamStub);
    setGlobal('RTCPeerConnection', PeerStub);
    setGlobal('RTCSessionDescription', class { constructor(init: Record<string, unknown>) { Object.assign(this, init); } });
    setGlobal('RTCIceCandidate', class { constructor(init: Record<string, unknown>) { Object.assign(this, init); } });
    setGlobal('AudioContext', CtxStub);
    setGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => new StreamStub([{ kind: 'audio', enabled: true, readyState: 'live', stop() {}, applyConstraints: async () => {} }])
      }
    });

    const mgr = new AudioMeshManager(fakeSocket as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);
    try {
      const takeRes = await mgr.takeMicSlot(1);
      assert.equal(takeRes.ok, true);

      // Connect a listener peer so replaceTrack would be observable
      fakeSocket.trigger('voiceNewListener', { id: 'listener-1', username: 'Listener1' });
      await new Promise((r) => setTimeout(r, 15));

      // First non-default micGain builds mixed studio chain once
      mgr.applyStudioSettings({ micGain: 120 });
      const replaceAfterInitialBuild = replaceTrackCount;

      // Subsequent slider drags update gain in-place with zero graph rebuilds or replaceTrack calls
      mgr.applyStudioSettings({ micGain: 135 });
      mgr.applyStudioSettings({ micGain: 150 });
      mgr.applyStudioSettings({ micGain: 165 });
      assert.equal(replaceTrackCount, replaceAfterInitialBuild, 'Dragging micGain must update gain in-place without replaceTrack stutter');

      // Muted user adjusting slider must keep master gain at 0
      mgr.setMutedState(true);
      mgr.applyStudioSettings({ micGain: 185 });
      const activeGainValues = createdMasterGains.map((g) => g.gain.value);
      assert.ok(activeGainValues.includes(0), 'Updating micGain while muted must preserve 0 gain');

      // 3) Listener ICE restart preservation when DTLS fingerprint matches on failed ICE
      const countBeforeOffer = pcConstructCount;
      fakeSocket.trigger('voiceSignal', {
        senderId: 'speaker-ice',
        senderUsername: 'SpeakerIce',
        signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB:CC\r\na=rtpmap:111 opus/48000/2\r\n' }
      });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(pcConstructCount, countBeforeOffer + 1);
      const speakerPeerPc = createdPcs[createdPcs.length - 1];
      speakerPeerPc.iceConnectionState = 'failed';
      speakerPeerPc.connectionState = 'failed';

      // ICE restart offer with SAME DTLS fingerprint must reuse existing PeerConnection
      fakeSocket.trigger('voiceSignal', {
        senderId: 'speaker-ice',
        senderUsername: 'SpeakerIce',
        signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA:BB:CC\r\na=rtpmap:111 opus/48000/2\r\n' }
      });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(pcConstructCount, countBeforeOffer + 1, 'ICE restart with matching DTLS fingerprint must reuse PC to avoid DTLS mismatch');

      // New offer with DIFFERENT DTLS fingerprint (speaker rejoined) must replace PC cleanly
      fakeSocket.trigger('voiceSignal', {
        senderId: 'speaker-ice',
        senderUsername: 'SpeakerIce',
        signal: { type: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 DD:EE:FF\r\na=rtpmap:111 opus/48000/2\r\n' }
      });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(pcConstructCount, countBeforeOffer + 2, 'New speaker session with new DTLS fingerprint must create a fresh PC');
    } finally {
      mgr.destroy();
    }
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});

test('Notification MediaSession uses live duration, bounds keepalive retries, and never hijacks mic/call focus', async () => {
  const prevDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const setGlobal = (key: string, val: unknown) => {
    if (!prevDescriptors.has(key)) {
      prevDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
  };

  const positionStates: Array<MediaPositionState | undefined> = [];
  const actionHandlers = new Map<string, ((details?: unknown) => void) | null>();
  let audioPlayCalls = 0;

  class FakeAudio {
    public src = '';
    public loop = false;
    public volume = 1;
    public paused = true;
    public playsInline = true;
    private listeners = new Map<string, Array<() => void>>();
    constructor(src?: string) {
      if (src) this.src = src;
    }
    setAttribute() {}
    addEventListener(ev: string, fn: () => void) {
      const list = this.listeners.get(ev) || [];
      list.push(fn);
      this.listeners.set(ev, list);
    }
    async play() {
      audioPlayCalls += 1;
      this.paused = false;
    }
    pause() {
      this.paused = true;
    }
  }

  class FakeMediaMetadata {
    public title = '';
    public artist = '';
    public album = '';
    public artwork: unknown[] = [];
    constructor(init: Record<string, unknown>) {
      Object.assign(this, init);
    }
  }

  class FakeAudioCtx {
    public state: 'suspended' | 'running' | 'closed' | 'interrupted' = 'running';
    addEventListener() {}
    async resume() {}
    async close() { this.state = 'closed'; }
  }

  try {
    setGlobal('window', {
      location: { hostname: 'chathassan.test', origin: 'https://chathassan.test' },
      AudioContext: FakeAudioCtx,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      addEventListener: () => {},
      removeEventListener: () => {}
    });
    setGlobal('document', {
      visibilityState: 'visible',
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: () => new FakeAudio()
    });
    setGlobal('Audio', FakeAudio);
    setGlobal('MediaMetadata', FakeMediaMetadata);
    setGlobal('navigator', {
      mediaSession: {
        playbackState: 'none',
        metadata: null,
        setPositionState(state?: MediaPositionState) {
          positionStates.push(state);
        },
        setActionHandler(action: string, handler: ((details?: unknown) => void) | null) {
          actionHandlers.set(action, handler);
        }
      }
    });

    const { mediaSessionManager } = await import('../src/utils/mediaSessionManager');
    const keepAliveMod = await import('../src/utils/connectionKeepAlive');

    // 1. Register keep-alive and verify live Infinity duration (no 12s progress bar jump)
    let keepAlivePlayCount = 0;
    mediaSessionManager.setKeepAliveDescriptor({
      id: 'chat-keepalive',
      kind: 'keepalive',
      title: 'شات حسان',
      artist: 'متصل',
      playbackRate: 1,
      isPlaying: true,
      onPlay: () => {
        keepAlivePlayCount += 1;
      },
      onPause: () => {}
    });
    const lastPos = positionStates[positionStates.length - 1];
    assert.equal(lastPos?.duration, Infinity, 'Keep-alive notification player must advertise live Infinity duration');
    assert.equal(typeof actionHandlers.get('play'), 'function');
    assert.equal(typeof actionHandlers.get('pause'), 'function');

    // 2. While in Call/Mic mode, startSilentAudioKeepAlive must NOT play keep-alive audio elements
    mediaSessionManager.enterCallMode();
    audioPlayCalls = 0;
    keepAliveMod.startSilentAudioKeepAlive({ title: 'الغرفة العامة' });
    assert.equal(audioPlayCalls, 0, 'Keep-alive must yield and never start <audio> playback while Mic/Call mode is active');
    assert.equal(mediaSessionManager.isCallModeActive(), true);

    // Exiting call mode resumes keep-alive cleanly
    mediaSessionManager.exitCallMode();
    assert.equal(mediaSessionManager.isCallModeActive(), false);
    assert.ok(audioPlayCalls >= 1, 'Exiting Mic/Call mode should cleanly restore keep-alive carrier');

    // 3. Unexpected keep-alive pauses under OS focus loss must be bounded to <=3 attempts (no infinite 400ms loop)
    keepAlivePlayCount = 0;
    mediaSessionManager.setKeepAliveDescriptor({
      id: 'chat-keepalive',
      kind: 'keepalive',
      title: 'شات حسان',
      artist: 'متصل',
      playbackRate: 1,
      isPlaying: true,
      onPlay: () => {
        keepAlivePlayCount += 1;
      },
      onPause: () => {}
    });
    const origSetTimeout = globalThis.setTimeout;
    const queuedTimers: Array<() => void> = [];
    setGlobal('setTimeout', ((fn: () => void) => {
      queuedTimers.push(fn);
      return queuedTimers.length as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);
    setGlobal('window', {
      ...(globalThis.window as unknown as Record<string, unknown>),
      setTimeout: globalThis.setTimeout
    });

    for (let i = 0; i < 6; i++) {
      mediaSessionManager.notifyUnexpectedElementPause('chat-keepalive');
      while (queuedTimers.length > 0) {
        queuedTimers.shift()?.();
      }
    }
    setGlobal('setTimeout', origSetTimeout);
    assert.equal(keepAlivePlayCount, 3, 'Keep-alive pause recovery must stop after 3 attempts instead of looping forever');

    // 4. Playing a temporary voice-note while in Mic/Call mode restores active-room-mic without calling mic.onPlay()
    let micOnPlayCalls = 0;
    mediaSessionManager.enterCallMode();
    mediaSessionManager.activateMedia({
      id: 'active-room-mic',
      kind: 'call',
      title: '🎙️ على المايك رقم (1)',
      artist: 'الغرفة العامة',
      isPlaying: false,
      onPlay: () => { micOnPlayCalls += 1; },
      onPause: () => {}
    });
    mediaSessionManager.activateMedia({
      id: 'voice-note-tmp',
      kind: 'voice-note',
      title: 'ملاحظة صوتية',
      artist: 'شات',
      duration: 5,
      isPlaying: true,
      onPlay: () => {},
      onPause: () => {}
    });
    assert.equal(mediaSessionManager.getActiveMediaId(), 'voice-note-tmp');
    mediaSessionManager.deactivateMedia('voice-note-tmp');
    assert.equal(mediaSessionManager.getActiveMediaId(), 'active-room-mic', 'Mic descriptor must restore after temporary voice note ends');
    assert.equal(micOnPlayCalls, 0, 'Restoring mic descriptor must not invoke onPlay and accidentally unmute a muted mic');
    mediaSessionManager.deactivateMedia('active-room-mic');
    mediaSessionManager.exitCallMode();

    // Clean up module singleton state
    keepAliveMod.stopSilentAudioKeepAlive('session-end');
    mediaSessionManager.setKeepAliveDescriptor(null);
  } finally {
    prevDescriptors.forEach((desc, key) => {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});




