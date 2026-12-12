import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Download, RefreshCw, Share, WifiOff, X } from 'lucide-react';
import { getApiBaseUrl } from './apiBase';
import { getSharedSwRegistration } from './serviceWorkerKeepAlive';
import { getErrorMessage, type NavigatorWithExtensions } from '../types/domExtensions';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let globalDeferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let globalIsPwaInstalled: boolean =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as NavigatorWithExtensions).standalone === true);
let pwaListenersInitialized = false;
const pwaInstallSubscribers = new Set<() => void>();

function notifyPwaInstallSubscribers() {
  pwaInstallSubscribers.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

function ensurePwaInstallListenersInitialized() {
  if (pwaListenersInitialized || typeof window === 'undefined') return;
  pwaListenersInitialized = true;

  const onBeforeInstall = (e: Event) => {
    e.preventDefault();
    globalDeferredInstallPrompt = e as BeforeInstallPromptEvent;
    notifyPwaInstallSubscribers();
  };

  const onInstalled = () => {
    globalIsPwaInstalled = true;
    globalDeferredInstallPrompt = null;
    notifyPwaInstallSubscribers();
  };

  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  window.addEventListener('appinstalled', onInstalled);

  try {
    const standaloneQuery = window.matchMedia?.('(display-mode: standalone)');
    standaloneQuery?.addEventListener?.('change', (ev) => {
      if (ev.matches) {
        globalIsPwaInstalled = true;
        globalDeferredInstallPrompt = null;
        notifyPwaInstallSubscribers();
      }
    });
  } catch {}
}

ensurePwaInstallListenersInitialized();

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => globalDeferredInstallPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => globalIsPwaInstalled);
  const [isIOS] = useState(() => {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua) && !(window as unknown as { MSStream?: unknown }).MSStream;
  });

  useEffect(() => {
    ensurePwaInstallListenersInitialized();
    const syncState = () => {
      setDeferredPrompt(globalDeferredInstallPrompt);
      setIsInstalled(globalIsPwaInstalled);
    };
    syncState();
    pwaInstallSubscribers.add(syncState);
    return () => {
      pwaInstallSubscribers.delete(syncState);
    };
  }, []);

  const triggerInstall = async (): Promise<boolean> => {
    const promptEvent = globalDeferredInstallPrompt || deferredPrompt;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      return choice.outcome === 'accepted';
    } catch {
      return false;
    } finally {
      globalDeferredInstallPrompt = null;
      notifyPwaInstallSubscribers();
    }
  };

  return {
    canInstall: Boolean(deferredPrompt) && !isInstalled,
    isInstalled,
    isIOS,
    triggerInstall
  };
}

export const PWAInstallButton: React.FC<{ compact?: boolean; className?: string }> = ({
  compact = false,
  className = ''
}) => {
  const { canInstall, isInstalled, isIOS, triggerInstall } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled) return null;
  if (!canInstall && !isIOS) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (canInstall) {
            triggerInstall();
          } else if (isIOS) {
            setShowIosGuide(true);
          }
        }}
        className={`flex items-center rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 font-bold transition whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? 'gap-1 px-1.5 py-0.5 text-[10px] leading-tight'
            : 'gap-1.5 px-3 py-2 text-xs rounded-xl touch-target-44'
        } ${className}`.trim()}
        title="تحميل وتثبيت التطبيق على الشاشة الرئيسية"
      >
        <Download className={compact ? 'w-3 h-3 shrink-0' : 'w-4 h-4 shrink-0'} />
        <span>تثبيت التطبيق</span>
      </button>

      {showIosGuide && (
        <div
          className="fixed inset-0 z-[10050] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          onClick={() => setShowIosGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-700 p-4 text-right text-slate-100 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-amber-400 text-sm">تثبيت حسان برو على الآيفون (iOS)</h3>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              1. اضغط على زر المشاركة <Share className="inline w-3.5 h-3.5 text-sky-400 mx-0.5" /> أسفل متصفح Safari.
              <br />
              2. اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> (Add to Home Screen).
              <br />
              3. اضغط <strong>«إضافة»</strong> ليصبح الشات تطبيقاً مستقلاً مع إشعارات فورية.
            </p>
          </div>
        </div>
      )}
    </>
  );
};

export const SWUpdateBanner: React.FC = () => {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let mounted = true;
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;
    let activeReg: ServiceWorkerRegistration | null = null;

    const handleUpdateFound = () => {
      const newWorker = activeReg?.installing;
      if (!newWorker) return;
      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller && mounted) {
          setWaitingWorker(newWorker);
        }
      });
    };

    getSharedSwRegistration()
      .then((reg) => {
        if (!reg || !mounted) return;
        activeReg = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(reg.waiting);
        }
        reg.addEventListener('updatefound', handleUpdateFound);
      })
      .catch(() => {});

    const onCtrlChange = () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onCtrlChange);
    return () => {
      mounted = false;
      activeReg?.removeEventListener('updatefound', handleUpdateFound);
      navigator.serviceWorker.removeEventListener('controllerchange', onCtrlChange);
    };
  }, []);

  if (!waitingWorker) return null;

  return (
    <div className="fixed bottom-16 left-3 right-3 sm:left-auto sm:right-4 sm:w-80 z-[9980] rounded-2xl bg-slate-900/95 border border-amber-500/40 px-3.5 py-2.5 shadow-xl flex items-center justify-between gap-2 text-xs text-slate-100">
      <div className="flex items-center gap-2 min-w-0">
        <RefreshCw className="w-4 h-4 text-amber-400 shrink-0 animate-spin" />
        <span className="truncate font-semibold">يتوفر تحديث جديد للتطبيق!</span>
      </div>
      <button
        type="button"
        onClick={() => {
          waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        }}
        className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold shrink-0 hover:bg-amber-400"
      >
        تحديث الآن
      </button>
    </div>
  );
};

export const OfflineStatusBanner: React.FC<{ queuedCount?: number }> = ({ queuedCount = 0 }) => {
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  useEffect(() => {
    const up = () => setIsOnline(true);
    const down = () => setIsOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  if (isOnline && queuedCount === 0) return null;

  return (
    <div className="w-full bg-rose-600/95 text-white px-3 py-1.5 text-xs font-bold flex items-center justify-center gap-2 z-[9970] shrink-0">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      {!isOnline ? (
        <span>أنت غير متصل حالياً — {queuedCount > 0 ? `سيتم إرسال (${queuedCount}) رسائل فور عودة الشبكة` : 'جاري انتظار عودة الاتصال'}</span>
      ) : (
        <span>جاري مزامنة {queuedCount} رسائل محفوظة...</span>
      )}
    </div>
  );
};

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToWebPush(): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      return { ok: false, error: 'المتصفح لا يدعم إشعارات الدفع.' };
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return { ok: false, error: 'لم يتم منح إذن الإشعارات.' };
    }
    const apiBase = getApiBaseUrl();
    const keyRes = await fetch(`${apiBase}/api/push/vapid-public-key`, { credentials: 'include' });
    const keyJson = await keyRes.json();
    if (!keyJson?.publicKey) {
      return { ok: false, error: 'مفتاح الإشعارات غير متوفر حالياً.' };
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const appKey = urlBase64ToUint8Array(keyJson.publicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKey.buffer as ArrayBuffer
      });
    }
    const saveRes = await fetch(`${apiBase}/api/push/subscribe`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ subscription: sub.toJSON() })
    });
    const saveJson = await saveRes.json();
    return { ok: Boolean(saveJson?.ok) };
  } catch (err: unknown) {
    return { ok: false, error: getErrorMessage(err, 'فشل تفعيل الإشعارات.') };
  }
}

export async function unsubscribeFromWebPush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch(`${getApiBaseUrl()}/api/push/unsubscribe`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ endpoint: sub.endpoint })
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
  } catch {}
}

export const PushPermissionPromptBanner: React.FC<{ isLoggedIn: boolean }> = ({ isLoggedIn }) => {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isLoggedIn || !('Notification' in window) || !('serviceWorker' in navigator)) return;
    if (Notification.permission === 'default' && localStorage.getItem('ch_push_prompt_dismissed') !== '1') {
      const t = setTimeout(() => setVisible(true), 4500);
      return () => clearTimeout(t);
    }
  }, [isLoggedIn]);

  if (!visible) return null;

  return (
    <div className="fixed bottom-20 left-3 right-3 sm:left-auto sm:right-4 sm:w-96 z-[9975] rounded-2xl bg-slate-900/95 border border-emerald-500/40 p-3 shadow-2xl flex items-center justify-between gap-2 text-xs text-slate-100">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
          <Bell className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-emerald-300">تفعيل التنبيهات الفورية</div>
          <div className="text-[11px] text-slate-300 truncate">استلم رسائل الخاص والإشارات حتى عند إغلاق الشات</div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await subscribeToWebPush();
            setBusy(false);
            setVisible(false);
          }}
          className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
        >
          تفعيل
        </button>
        <button
          type="button"
          onClick={() => {
            localStorage.setItem('ch_push_prompt_dismissed', '1');
            setVisible(false);
          }}
          className="p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
          title="لاحقاً"
        >
          <BellOff className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
