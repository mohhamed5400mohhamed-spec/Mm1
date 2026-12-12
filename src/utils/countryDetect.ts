// Client-side automatic country & flag detection based on Timezone & Locale
import { APP_LOCAL_KEYS, APP_SESSION_KEYS, readMigratedStorage, writeMigratedStorage } from './storageKeys';
import { getAudioContextConstructor } from '../types/domExtensions';

export interface DetectedCountry {
  flag: string;
  name: string;
  code: string;
}

export function detectRealCountry(): DetectedCountry {
  try {
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').toLowerCase();
    const lang = (navigator.language || '').toLowerCase();

    // 1. Timezone-based exact detection
    if (tz.includes('riyadh')) return { flag: '🇸🇦', name: 'المملكة العربية السعودية', code: 'SA' };
    if (tz.includes('cairo')) return { flag: '🇪🇬', name: 'جمهورية مصر العربية', code: 'EG' };
    if (tz.includes('baghdad')) return { flag: '🇮🇶', name: 'جمهورية العراق', code: 'IQ' };
    if (tz.includes('damascus')) return { flag: '🇸🇾', name: 'الجمهورية العربية السورية', code: 'SY' };
    if (tz.includes('aden') || tz.includes('sanaa')) return { flag: '🇾🇪', name: 'الجمهورية اليمنية', code: 'YE' };
    if (tz.includes('kuwait')) return { flag: '🇰🇼', name: 'دولة الكويت', code: 'KW' };
    if (tz.includes('dubai') || tz.includes('abu_dhabi')) return { flag: '🇦🇪', name: 'الإمارات العربية المتحدة', code: 'AE' };
    if (tz.includes('algiers')) return { flag: '🇩🇿', name: 'الجمهورية الجزائرية', code: 'DZ' };
    if (tz.includes('casablanca')) return { flag: '🇲🇦', name: 'المملكة المغربية', code: 'MA' };
    if (tz.includes('amman')) return { flag: '🇯🇴', name: 'المملكة الأردنية الهاشمية', code: 'JO' };
    if (tz.includes('muscat')) return { flag: '🇴🇲', name: 'سلطنة عمان', code: 'OM' };
    if (tz.includes('qatar')) return { flag: '🇶🇦', name: 'دولة قطر', code: 'QA' };
    if (tz.includes('bahrain')) return { flag: '🇧🇭', name: 'مملكة البحرين', code: 'BH' };
    if (tz.includes('tunis')) return { flag: '🇹🇳', name: 'الجمهورية التونسية', code: 'TN' };
    if (tz.includes('tripoli')) return { flag: '🇱🇾', name: 'دولة ليبيا', code: 'LY' };
    if (tz.includes('khartoum')) return { flag: '🇸🇩', name: 'جمهورية السودان', code: 'SD' };
    if (tz.includes('beirut')) return { flag: '🇱🇧', name: 'الجمهورية اللبنانية', code: 'LB' };
    if (tz.includes('gaza') || tz.includes('hebron') || tz.includes('jerusalem')) return { flag: '🇵🇸', name: 'دولة فلسطين', code: 'PS' };
    if (tz.includes('london')) return { flag: '🇬🇧', name: 'المملكة المتحدة', code: 'GB' };
    if (tz.includes('new_york') || tz.includes('chicago') || tz.includes('los_angeles')) return { flag: '🇺🇸', name: 'الولايات المتحدة الأمريكية', code: 'US' };
    if (tz.includes('toronto') || tz.includes('vancouver')) return { flag: '🇨🇦', name: 'كندا', code: 'CA' };
    if (tz.includes('istanbul')) return { flag: '🇹🇷', name: 'تركيا', code: 'TR' };
    if (tz.includes('berlin')) return { flag: '🇩🇪', name: 'ألمانيا', code: 'DE' };
    if (tz.includes('paris')) return { flag: '🇫🇷', name: 'فرنسا', code: 'FR' };

    // 2. Language/Locale match
    if (lang.includes('sa')) return { flag: '🇸🇦', name: 'المملكة العربية السعودية', code: 'SA' };
    if (lang.includes('eg')) return { flag: '🇪🇬', name: 'مصر', code: 'EG' };
    if (lang.includes('iq')) return { flag: '🇮🇶', name: 'العراق', code: 'IQ' };
    if (lang.includes('sy')) return { flag: '🇸🇾', name: 'سوريا', code: 'SY' };
    if (lang.includes('ye')) return { flag: '🇾🇪', name: 'اليمن', code: 'YE' };
    if (lang.includes('kw')) return { flag: '🇰🇼', name: 'الكويت', code: 'KW' };
    if (lang.includes('ae')) return { flag: '🇦🇪', name: 'الإمارات', code: 'AE' };
    if (lang.includes('dz')) return { flag: '🇩🇿', name: 'الجزائر', code: 'DZ' };
    if (lang.includes('ma')) return { flag: '🇲🇦', name: 'المغرب', code: 'MA' };
    if (lang.includes('jo')) return { flag: '🇯🇴', name: 'الأردن', code: 'JO' };
    if (lang.includes('om')) return { flag: '🇴🇲', name: 'عمان', code: 'OM' };
    if (lang.includes('qa')) return { flag: '🇶🇦', name: 'قطر', code: 'QA' };
    if (lang.includes('bh')) return { flag: '🇧🇭', name: 'البحرين', code: 'BH' };
    if (lang.includes('tn')) return { flag: '🇹🇳', name: 'تونس', code: 'TN' };
    if (lang.includes('ly')) return { flag: '🇱🇾', name: 'ليبيا', code: 'LY' };
    if (lang.includes('sd')) return { flag: '🇸🇩', name: 'السودان', code: 'SD' };
    if (lang.includes('lb')) return { flag: '🇱🇧', name: 'لبنان', code: 'LB' };

    return { flag: '🇸🇦', name: 'المملكة العربية السعودية', code: 'SA' };
  } catch {
    return { flag: '🇸🇦', name: 'المملكة العربية السعودية', code: 'SA' };
  }
}

// Arabic country name resolver from flag
export function getCountryNameFromFlag(flag?: string): string {
  if (!flag) return '';
  const clean = flag.trim();
  const map: Record<string, string> = {
    '🇸🇦': 'السعودية',
    '🇪🇬': 'مصر',
    '🇾🇪': 'اليمن',
    '🇮🇶': 'العراق',
    '🇸🇾': 'سوريا',
    '🇩🇿': 'الجزائر',
    '🇲🇦': 'المغرب',
    '🇦🇪': 'الإمارات',
    '🇰🇼': 'الكويت',
    '🇯🇴': 'الأردن',
    '🇴🇲': 'عمان',
    '🇶🇦': 'قطر',
    '🇧🇭': 'البحرين',
    '🇹🇳': 'تونس',
    '🇱🇾': 'ليبيا',
    '🇸🇩': 'السودان',
    '🇱🇧': 'لبنان',
    '🇵🇸': 'فلسطين',
    '🇹🇷': 'تركيا',
    '🇬🇧': 'بريطانيا',
    '🇺🇸': 'أمريكا',
    '🇩🇪': 'ألمانيا',
    '🇫🇷': 'فرنسا',
    '🇨🇦': 'كندا',
    '👑': 'الإدارة',
    '🦅': 'الصقور',
    '⭐': 'VIP'
  };
  return map[clean] || '';
}

// Helper: 32-bit FNV-1a hash encoded in base36 (compact alphanumeric like 6wcphf)
function hashBase36(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function getCanvasFingerprintHash(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'nocnv';
    ctx.textBaseline = 'top';
    ctx.font = '14px "Arial", "Cairo", sans-serif';
    ctx.fillStyle = '#f60';
    ctx.fillRect(125, 1, 62, 20);
    ctx.fillStyle = '#069';
    ctx.fillText('HassanPro🦅2026!@#', 2, 15);
    ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
    ctx.fillText('HassanPro🦅2026!@#', 4, 17);
    ctx.beginPath();
    ctx.arc(50, 40, 12, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.fill();
    return hashBase36(canvas.toDataURL());
  } catch {
    return 'cnverr';
  }
}

interface WebGLSnapshot {
  vendor: string;
  renderer: string;
  maxTex: number;
  maxVp: string;
  maxRb: number;
  maxVa: number;
  maxComb: number;
  exts: string;
}

let cachedWebGLSnapshot: WebGLSnapshot | null | undefined = undefined;

function getWebGLInfo(): WebGLSnapshot | null {
  if (cachedWebGLSnapshot !== undefined) return cachedWebGLSnapshot;
  let gl: WebGLRenderingContext | null = null;
  try {
    const canvas = document.createElement('canvas');
    gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      cachedWebGLSnapshot = null;
      return null;
    }
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = String((debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)) || '');
    const renderer = String((debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '');
    const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0);
    const maxVpRaw = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const maxVp = maxVpRaw ? String(maxVpRaw) : '';
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 0);
    const maxVa = Number(gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 0);
    const maxComb = Number(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) || 0);
    const exts = (gl.getSupportedExtensions() || []).slice(0, 12).join(',');
    cachedWebGLSnapshot = { vendor, renderer, maxTex, maxVp, maxRb, maxVa, maxComb, exts };
    return cachedWebGLSnapshot;
  } catch {
    cachedWebGLSnapshot = null;
    return null;
  } finally {
    if (gl) {
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
    }
  }
}

function getWebGLFingerprintHash(): string {
  try {
    const info = getWebGLInfo();
    if (!info) return 'nowgl';
    return hashBase36(`${info.vendor}|${info.renderer}|${info.maxTex}|${info.maxVp}|${info.exts}`);
  } catch {
    return 'wglerr';
  }
}

function getAudioHardwareHash(): { hash: string; provisional: boolean } {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.userActivation &&
      !navigator.userActivation.hasBeenActive
    ) {
      return { hash: 'preact', provisional: true };
    }
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return { hash: 'noaud', provisional: false };
    const ctx = new AudioCtx();
    const props = `${ctx.sampleRate}|${ctx.destination?.maxChannelCount || 2}|${ctx.baseLatency || 0}`;
    setTimeout(() => {
      try {
        if (ctx.state !== 'closed') {
          ctx.close().catch(() => {});
        }
      } catch {}
    }, 250);
    return { hash: hashBase36(props), provisional: false };
  } catch {
    return { hash: 'auderr', provisional: false };
  }
}

let cachedSystemFontsHash: string | null = null;

// Probe OS-level installed system fonts (identical across Chrome, Firefox, Edge, Samsung, Opera on the same device)
function getInstalledSystemFontsHash(): string {
  if (cachedSystemFontsHash) return cachedSystemFontsHash;
  try {
    const ss = readMigratedStorage('session', APP_SESSION_KEYS.SYS_FONTS_V1);
    if (ss) {
      cachedSystemFontsHash = ss;
      return ss;
    }
  } catch {}
  try {
    if (typeof document === 'undefined' || !document.body) return 'nofonts';
    const baseFonts = ['monospace', 'sans-serif', 'serif'];
    const testFonts = [
      'Roboto', 'Noto Sans Arabic', 'Droid Sans', 'SamsungOne', 'MIUI',
      'San Francisco', 'Helvetica Neue', 'Segoe UI', 'Tahoma', 'Arial',
      'Courier New', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS',
      'Impact', 'Comic Sans MS', 'Palatino', 'Garamond', 'Bookman',
      'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI Emoji', 'DejaVu Sans'
    ];
    const probeText = 'mmmmmmmmmmlli1234567890ابجدهوز';
    const wrapper = document.createElement('div');
    wrapper.style.position = 'fixed';
    wrapper.style.left = '-9999px';
    wrapper.style.top = '-9999px';
    wrapper.style.visibility = 'hidden';
    wrapper.style.pointerEvents = 'none';
    wrapper.style.fontSize = '72px';
    wrapper.style.lineHeight = 'normal';
    wrapper.style.whiteSpace = 'nowrap';

    const baseSpans: Record<string, HTMLSpanElement> = {};
    for (const base of baseFonts) {
      const s = document.createElement('span');
      s.style.fontFamily = base;
      s.textContent = probeText;
      baseSpans[base] = s;
      wrapper.appendChild(s);
    }

    const testSpans: Array<Record<string, HTMLSpanElement>> = [];
    for (const font of testFonts) {
      const entry: Record<string, HTMLSpanElement> = {};
      for (const base of baseFonts) {
        const s = document.createElement('span');
        s.style.fontFamily = `'${font}', ${base}`;
        s.textContent = probeText;
        entry[base] = s;
        wrapper.appendChild(s);
      }
      testSpans.push(entry);
    }

    document.body.appendChild(wrapper);

    const defaultWidths: Record<string, number> = {};
    for (const base of baseFonts) {
      defaultWidths[base] = baseSpans[base].offsetWidth;
    }

    let detectedMask = '';
    for (let i = 0; i < testSpans.length; i++) {
      const entry = testSpans[i];
      let matched = false;
      for (const base of baseFonts) {
        if (entry[base].offsetWidth !== defaultWidths[base]) {
          matched = true;
          break;
        }
      }
      detectedMask += matched ? '1' : '0';
    }

    document.body.removeChild(wrapper);
    const hash = hashBase36(detectedMask);
    cachedSystemFontsHash = hash;
    writeMigratedStorage('session', APP_SESSION_KEYS.SYS_FONTS_V1, hash);
    return hash;
  } catch {
    return 'fonterr';
  }
}

// Pure Cross-Browser Hardware & OS Signature (GPU Chip + WebGL Limits + Screen + CPU + Timezone + OS Fonts)
function getCrossBrowserHardwareHash(): string {
  try {
    const info = getWebGLInfo();
    const gpuInfo = info
      ? `${info.vendor.trim()}|${info.renderer.trim()}|${info.maxTex}|${info.maxRb}|${info.maxVa}|${info.maxComb}`
      : 'nogpu';

    const screenGeom = `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 24}@${window.devicePixelRatio || 1}|${navigator.maxTouchPoints || 0}`;
    const cpuCores = navigator.hardwareConcurrency || 4;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const fontsHash = getInstalledSystemFontsHash();

    return hashBase36(`${gpuInfo}||${screenGeom}||${cpuCores}||${tz}||${fontsHash}`);
  } catch {
    return 'hwerr';
  }
}

function getOrCreatePersistentDeviceId(): string {
  const STORAGE_KEY = APP_LOCAL_KEYS.DEV_UID;
  let uid = '';
  try {
    uid = readMigratedStorage('local', STORAGE_KEY) || readMigratedStorage('session', APP_SESSION_KEYS.DEV_UID) || '';
  } catch {}

  if (!uid) {
    const rand = Math.floor(0x10000000 + Math.random() * 0xefffffff).toString(16);
    const timePart = (Date.now() & 0xffff).toString(16).padStart(4, '0');
    uid = `${rand.slice(0, 4)}${timePart}`.toLowerCase();
  }

  writeMigratedStorage('local', STORAGE_KEY, uid);
  writeMigratedStorage('session', APP_SESSION_KEYS.DEV_UID, uid);
  try {
    if (typeof document !== 'undefined' && document.cookie.includes(`${STORAGE_KEY}=`)) {
      document.cookie = `${STORAGE_KEY}=; max-age=0; path=/`;
    }
  } catch {}
  try {
    if (typeof indexedDB !== 'undefined') {
      const req = indexedDB.open('hassanpro_fp_db', 1);
      req.onupgradeneeded = () => {
        try {
          req.result.createObjectStore('fp');
        } catch {}
      };
      req.onsuccess = () => {
        const db = req.result;
        const closeDb = () => {
          try {
            db.close();
          } catch {}
        };
        try {
          const tx = db.transaction('fp', 'readwrite');
          tx.oncomplete = closeDb;
          tx.onerror = closeDb;
          tx.onabort = closeDb;
          const store = tx.objectStore('fp');
          const getReq = store.get(STORAGE_KEY);
          getReq.onsuccess = () => {
            if (getReq.result && typeof getReq.result === 'string' && getReq.result !== uid) {
              writeMigratedStorage('local', STORAGE_KEY, getReq.result);
              writeMigratedStorage('session', APP_SESSION_KEYS.DEV_UID, getReq.result);
            } else {
              store.put(uid, STORAGE_KEY);
            }
          };
        } catch {
          closeDb();
        }
      };
    }
  } catch {}

  return uid;
}

let cachedFingerprintResult: {
  fingerprintId: string;
  hardwareString: string;
  osType: string;
} | null = null;

// Generate unique device/phone hardware fingerprint (بصمة الهاتف والجهاز)
export function generateDeviceFingerprint(): {
  fingerprintId: string;
  hardwareString: string;
  osType: string;
} {
  if (cachedFingerprintResult) return cachedFingerprintResult;
  try {
    const ua = navigator.userAgent || '';
    const lowerUa = ua.toLowerCase();
    const screenRes = `${window.screen?.width || 360}x${window.screen?.height || 640}@${window.screen?.colorDepth || 24}`;
    const touchPoints = navigator.maxTouchPoints || 0;
    const navWithMem = navigator as Navigator & { deviceMemory?: number };
    const memory = navWithMem.deviceMemory || 'auto';
    const cores = navigator.hardwareConcurrency || 4;
    const platform = navigator.platform || 'Linux';
    const lang = navigator.language || 'ar';
    const langs = (navigator.languages || [lang]).join(',');
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Riyadh';

    let osShort = 'Linux';
    let osType = 'هاتف ذكي';
    if (lowerUa.includes('iphone')) {
      osShort = 'iOS';
      osType = 'iPhone (iOS)';
    } else if (lowerUa.includes('ipad')) {
      osShort = 'iPadOS';
      osType = 'iPad (iPadOS)';
    } else if (lowerUa.includes('samsung')) {
      osShort = 'Android';
      osType = 'Samsung Galaxy (Android)';
    } else if (lowerUa.includes('xiaomi') || lowerUa.includes('redmi')) {
      osShort = 'Android';
      osType = 'Xiaomi (Android)';
    } else if (lowerUa.includes('huawei') || lowerUa.includes('honor')) {
      osShort = 'Android';
      osType = 'Huawei (Android)';
    } else if (lowerUa.includes('android')) {
      osShort = 'Android';
      osType = 'هاتف أندرويد (Android)';
    } else if (lowerUa.includes('windows')) {
      osShort = 'Windows';
      osType = 'كمبيوتر (Windows)';
    } else if (lowerUa.includes('mac')) {
      osShort = 'MacOS';
      osType = 'ماك (Macintosh)';
    } else if (lowerUa.includes('linux')) {
      osShort = 'Linux';
      osType = 'لينكس (Linux)';
    }

    let browserShort = 'Chrome';
    if (lowerUa.includes('edg/')) browserShort = 'Edge';
    else if (lowerUa.includes('opr/') || lowerUa.includes('opera')) browserShort = 'Opera';
    else if (lowerUa.includes('samsungbrowser')) browserShort = 'Samsung';
    else if (lowerUa.includes('firefox') || lowerUa.includes('fxios')) browserShort = 'Firefox';
    else if (lowerUa.includes('safari') && !lowerUa.includes('chrome') && !lowerUa.includes('crios')) browserShort = 'Safari';

    const canvasHash = getCanvasFingerprintHash();
    const webglHash = getWebGLFingerprintHash();
    const audioResult = getAudioHardwareHash();
    const audioHash = audioResult.hash;
    const localeFontsHash = hashBase36(`${tz}|${langs}|${platform}|${memory}`);
    const screenHash = hashBase36(`${screenRes}|${window.devicePixelRatio || 1}|${touchPoints}`);
    const crossBrowserHwHash = getCrossBrowserHardwareHash();
    const persistentUid = getOrCreatePersistentDeviceId();

    const fingerprintId = `${osShort}|${cores}||${canvasHash}|${webglHash}|${audioHash}|${localeFontsHash}|${screenHash}|${crossBrowserHwHash}|${persistentUid}.${browserShort}`;
    if (!audioResult.provisional) {
      writeMigratedStorage('local', APP_LOCAL_KEYS.PHONE_FP_ID, fingerprintId);
    }

    const hardwareString = `${osType} • الشاشة: ${screenRes} • اللمس: ${touchPoints > 0 ? 'نعم' : 'لا'} • معالج: ${cores} نوى`;
    const result = {
      fingerprintId,
      hardwareString,
      osType
    };
    if (!audioResult.provisional) {
      cachedFingerprintResult = result;
    }
    return result;
  } catch {
    const fallback = 'Linux|4||000000|000000|000000|000000|000000|' + Math.random().toString(36).substring(2, 10) + '.Chrome';
    return {
      fingerprintId: fallback,
      hardwareString: 'هاتف ذكي',
      osType: 'هاتف ذكي'
    };
  }
}

let fingerprintWarmScheduled = false;

// Pre-warm device fingerprint during browser idle time so login submission has 0ms main-thread block
export function warmDeviceFingerprintIdle(): void {
  if (typeof window === 'undefined' || cachedFingerprintResult || fingerprintWarmScheduled) return;
  fingerprintWarmScheduled = true;
  const run = () => {
    try {
      generateDeviceFingerprint();
    } catch {}
  };
  const winWithIdle = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof winWithIdle.requestIdleCallback === 'function') {
    winWithIdle.requestIdleCallback(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 450);
  }
}

// Detect incognito / private browsing mode (كشف وضع التصفح المتخفي عتادياً)
export async function detectIncognitoMode(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    // 1. Chrome / Chromium storage quota check (in incognito, quota is capped to <= 120MB or < 300MB)
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      const { quota } = await navigator.storage.estimate();
      if (quota && quota < 300 * 1024 * 1024) {
        return true;
      }
    }
  } catch {}

  try {
    // 2. Safari private browsing
    const isSafari = /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
    const winWithWebSql = window as Window & { openDatabase?: (...args: unknown[]) => unknown };
    if (isSafari && typeof winWithWebSql.openDatabase === 'function') {
      try {
        winWithWebSql.openDatabase(null, null, null, null);
      } catch {
        return true;
      }
    }
  } catch {}

  try {
    // 3. Firefox private browsing
    const isFirefox = /Firefox/.test(navigator.userAgent);
    if (isFirefox && typeof indexedDB !== 'undefined') {
      const db = indexedDB.open('__test_incognito_probe__');
      return new Promise<boolean>((resolve) => {
        db.onerror = () => resolve(true);
        db.onsuccess = () => {
          try {
            db.result.close();
            indexedDB.deleteDatabase('__test_incognito_probe__');
          } catch {}
          resolve(false);
        };
      });
    }
  } catch {}

  return false;
}
