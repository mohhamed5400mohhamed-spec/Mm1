import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { registerSeoAndDiscoveryRoutes } from '../server/http/seoAndDiscoveryRoutes';
import { AudioMeshManager, fetchSfuRoomConfig } from '../src/utils/audioMesh';
import {
  markAuthCookieSynced,
  trackAuthCookieExchange,
  waitForAuthCookieExchange
} from '../src/utils/apiBase';
import { generateDeviceFingerprint } from '../src/utils/countryDetect';

function createTempGlobals(overrides: Record<string, unknown>) {
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    Object.defineProperty(globalThis, k, {
      configurable: true,
      writable: true,
      value: v
    });
  }
  return () => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else Reflect.deleteProperty(globalThis, k);
    }
  };
}

test('Keepalive HTTP endpoint accepts GET, POST (sendBeacon), HEAD, and OPTIONS without 404', async () => {
  const app = express();
  registerSeoAndDiscoveryRoutes(app, {
    getChatRooms: () => [],
    getOnlineUsers: () => []
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const getRes = await fetch(`${baseUrl}/api/keepalive`, { method: 'GET' });
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as { ok?: boolean };
    assert.equal(getJson.ok, true);

    const postRes = await fetch(`${baseUrl}/api/keepalive`, { method: 'POST' });
    assert.equal(postRes.status, 200);
    const postJson = (await postRes.json()) as { ok?: boolean };
    assert.equal(postJson.ok, true);

    const headRes = await fetch(`${baseUrl}/api/keepalive`, { method: 'HEAD' });
    assert.equal(headRes.status, 204);

    const optRes = await fetch(`${baseUrl}/api/keepalive`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('fetchSfuRoomConfig waits for in-flight auth cookie exchange before calling /api/sfu/token', async () => {
  const callOrder: string[] = [];
  let releaseCookie!: () => void;
  const cookieBarrier = new Promise<void>((resolve) => {
    releaseCookie = () => {
      callOrder.push('cookie-done');
      resolve();
    };
  });

  const restore = createTempGlobals({
    window: {
      location: { origin: 'https://chat.example.com', protocol: 'https:', hostname: 'chat.example.com' }
    },
    fetch: async (input: string) => {
      if (input.endsWith('/api/sfu/status')) {
        callOrder.push('sfu-status');
        return new Response(
          JSON.stringify({ sfuEnabled: true, provider: 'livekit', maxRecommendedMeshListeners: 14 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (input.endsWith('/api/sfu/token')) {
        callOrder.push('sfu-token');
        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'livekit',
            token: 'sfu-jwt-123',
            url: 'wss://lk.example.com',
            canPublish: true
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }
  });

  try {
    markAuthCookieSynced(false);
    void trackAuthCookieExchange(cookieBarrier);

    const cfgPromise = fetchSfuRoomConfig('الغرفة العامة', true);
    await new Promise((r) => setTimeout(r, 25));
    // Must not request /api/sfu/token until cookie exchange finishes
    assert.equal(callOrder.includes('sfu-token'), false);

    releaseCookie();
    const cfg = await cfgPromise;
    await waitForAuthCookieExchange();

    assert.equal(cfg.sfuEnabled, true);
    assert.equal(cfg.token, 'sfu-jwt-123');
    const cookieIdx = callOrder.indexOf('cookie-done');
    const tokenIdx = callOrder.indexOf('sfu-token');
    assert.ok(cookieIdx !== -1 && tokenIdx !== -1 && cookieIdx < tokenIdx);
  } finally {
    markAuthCookieSynced(false);
    restore();
  }
});

test('AudioMeshManager prevents removeTrack during disconnect, supports BFCache suspend/resume, and skips redundant SFU reconnect', async () => {
  const restore = createTempGlobals({
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
      AudioContext: class BrokenAudioContext {
        constructor() {
          throw new Error('The AudioContext encountered an error from the audio device or the WebAudio renderer.');
        }
      }
    },
    navigator: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ kind: 'audio', enabled: true, stop: () => {} }],
          getAudioTracks: () => [{ kind: 'audio', enabled: true, stop: () => {}, applyConstraints: async () => {} }]
        })
      }
    }
  });

  let connectCalls = 0;
  let disconnectCalls = 0;
  let unpublishDuringDisconnectCalls = 0;
  let disconnectStarted = false;
  let capturedRoomOpts: Record<string, unknown> | undefined;
  let logLevelSet: unknown = null;

  const fakeSocket = {
    id: 'sock-reg-1',
    connected: true,
    on: () => {},
    off: () => {},
    emit: () => {}
  };

  const mgr = new AudioMeshManager(fakeSocket as unknown as ConstructorParameters<typeof AudioMeshManager>[0]);
  mgr.setLiveKitLoader(async () => ({
    setLogLevel: (lvl: unknown) => {
      logLevelSet = lvl;
    },
    LogLevel: { error: 4 },
    RoomEvent: {
      TrackSubscribed: 'trackSubscribed',
      TrackUnsubscribed: 'trackUnsubscribed',
      Disconnected: 'disconnected',
      Reconnected: 'reconnected'
    },
    Room: class {
      state = 'connected';
      constructor(opts?: Record<string, unknown>) {
        capturedRoomOpts = opts;
      }
      on() {}
      async connect() {
        connectCalls++;
      }
      async disconnect() {
        disconnectStarted = true;
        disconnectCalls++;
      }
      localParticipant = {
        publishTrack: async () => {},
        unpublishTrack: async () => {
          if (disconnectStarted) unpublishDuringDisconnectCalls++;
        }
      };
    }
  }));

  try {
    const cfg = {
      sfuEnabled: true,
      provider: 'livekit' as const,
      url: 'wss://lk.example.com',
      token: 'tok-listener',
      canPublish: false
    };
    mgr.setRoomSfuConfig(cfg, 'الغرفة العامة');
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(connectCalls, 1);
    assert.equal(logLevelSet, 4);
    assert.equal(capturedRoomOpts?.stopLocalTrackOnUnpublish, false);

    // Calling setRoomSfuConfig again with unchanged room/url/canPublish must reuse the connection
    mgr.setRoomSfuConfig({ ...cfg, token: 'tok-refreshed-same-role' }, 'الغرفة العامة');
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(connectCalls, 1);

    // Joining voice while AudioContext throws hardware error must still succeed safely
    const joined = await mgr.joinVoice(true);
    assert.equal(joined, true);

    // Entering BFCache disconnects SFU cleanly WITHOUT calling unpublishTrack right before disconnect
    mgr.suspendSfuForBfCache();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(disconnectCalls, 1);
    assert.equal(unpublishDuringDisconnectCalls, 0);
    assert.equal(mgr.isSfuActive(), false);

    // Restoring from BFCache reconnects SFU cleanly
    mgr.resumeSfuAfterBfCache();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(connectCalls, 2);
    assert.equal(mgr.isSfuActive(), true);
  } finally {
    mgr.destroy();
    await new Promise((r) => setTimeout(r, 20));
    restore();
  }
});

test('generateDeviceFingerprint defers AudioContext before user activation and avoids synchronous close()', async () => {
  let audioConstructs = 0;
  let closedSynchronously = false;
  let closeCalls = 0;
  let insideGenerate = false;

  const restore = createTempGlobals({
    window: {
      AudioContext: class MockAudioContext {
        sampleRate = 48000;
        baseLatency = 0.01;
        state = 'running';
        destination = { maxChannelCount: 2 };
        constructor() {
          audioConstructs++;
        }
        close() {
          if (insideGenerate) closedSynchronously = true;
          closeCalls++;
          this.state = 'closed';
          return Promise.resolve();
        }
      },
      screen: { width: 1080, height: 2400, colorDepth: 24 },
      devicePixelRatio: 2
    },
    navigator: {
      userAgent: 'Mozilla/5.0',
      language: 'ar-SA',
      languages: ['ar-SA'],
      platform: 'Linux armv8l',
      hardwareConcurrency: 8,
      maxTouchPoints: 5,
      userActivation: { hasBeenActive: false }
    }
  });

  try {
    // Before user gesture: AudioContext must NOT be instantiated
    const preAct = generateDeviceFingerprint();
    assert.equal(audioConstructs, 0);
    assert.ok(preAct.fingerprintId.includes('|preact|'));

    // After user gesture: AudioContext IS instantiated and closed asynchronously, never synchronously
    (globalThis.navigator as unknown as { userActivation: { hasBeenActive: boolean } }).userActivation.hasBeenActive = true;
    insideGenerate = true;
    generateDeviceFingerprint();
    insideGenerate = false;

    assert.equal(audioConstructs, 1);
    assert.equal(closedSynchronously, false);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(closeCalls, 1);
  } finally {
    restore();
  }
});

test('livekit-client/core exposes CoreRoom, RoomEvent, setLogLevel, and LogLevel cleanly for SFU audio', async () => {
  const core = await import('livekit-client/core');
  assert.equal(typeof core.CoreRoom, 'function');
  assert.equal(typeof core.setLogLevel, 'function');
  assert.ok(core.LogLevel && core.LogLevel.error !== undefined);
  assert.ok(core.RoomEvent.TrackSubscribed);
  assert.ok(core.RoomEvent.TrackUnsubscribed);
  assert.ok(core.RoomEvent.Disconnected);
  assert.ok(core.RoomEvent.Reconnected);

  const room = new core.CoreRoom({
    adaptiveStream: true,
    dynacast: true,
    stopLocalTrackOnUnpublish: false,
    disconnectOnPageLeave: true,
    audioCaptureDefaults: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });
  assert.equal(typeof room.connect, 'function');
  assert.equal(typeof room.disconnect, 'function');
  assert.equal(typeof room.localParticipant?.publishTrack, 'function');
  assert.equal(typeof room.localParticipant?.unpublishTrack, 'function');
  await room.dispose();
});

