export interface NetworkInformationLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

export type NavigatorWithExtensions = Omit<Navigator, 'wakeLock'> & {
  connection?: NetworkInformationLike;
  mozConnection?: NetworkInformationLike;
  webkitConnection?: NetworkInformationLike;
  standalone?: boolean;
  deviceMemory?: number;
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
  locks?: {
    request: <T>(
      name: string,
      options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
      callback: (lock: unknown) => Promise<T> | T
    ) => Promise<T>;
  };
};

export interface MediaDevicesWithDisplay extends MediaDevices {
  getDisplayMedia: (constraints?: MediaStreamConstraints) => Promise<MediaStream>;
}

export type DocumentWithPictureInPicture = Omit<
  Document,
  'pictureInPictureElement' | 'pictureInPictureEnabled' | 'exitPictureInPicture'
> & {
  pictureInPictureElement?: Element | null;
  pictureInPictureEnabled?: boolean;
  exitPictureInPicture?: () => Promise<void>;
};

export type VideoElementWithPictureInPicture = Omit<HTMLVideoElement, 'requestPictureInPicture'> & {
  requestPictureInPicture?: () => Promise<unknown>;
  autoPictureInPicture?: boolean;
};

export interface MediaElementWithPlaysInline extends HTMLMediaElement {
  playsInline: boolean;
}

export interface WindowWithAudioExtensions extends Window {
  webkitAudioContext?: typeof AudioContext;
  __CHATHASSAN_TURN_URL__?: string;
  __CHATHASSAN_TURN_USER__?: string;
  __CHATHASSAN_TURN_PASS__?: string;
}

export interface SyncManagerLike {
  register: (tag: string) => Promise<void>;
}

export interface PeriodicSyncManagerLike {
  register: (tag: string, options?: { minInterval?: number }) => Promise<void>;
}

export interface ServiceWorkerRegistrationWithSync extends ServiceWorkerRegistration {
  sync?: SyncManagerLike;
  periodicSync?: PeriodicSyncManagerLike;
}

export type MediaSessionWithPositionState = Omit<MediaSession, 'setPositionState'> & {
  setPositionState?: (state?: MediaPositionState) => void;
};

export function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithAudioExtensions;
  return window.AudioContext || win.webkitAudioContext || null;
}

export function getErrorMessage(err: unknown, fallback = 'حدث خطأ غير متوقع'): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg) return msg;
  }
  return fallback;
}
