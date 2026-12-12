// Device hardware/browser fingerprint parsing & cross-browser matching helpers

// Normalize any incoming deviceFingerprint (string or legacy object) safely to a trimmed string
export function normalizeDeviceFingerprint(fp: unknown): string {
  if (typeof fp === 'string') return fp.trim();
  if (fp && typeof fp === 'object' && typeof (fp as { fingerprintId?: unknown }).fingerprintId === 'string') {
    return String((fp as { fingerprintId: string }).fingerprintId).trim();
  }
  return '';
}

// Extract persistent UID from fingerprint (e.g. '332b64ac' from '...1l301n7|332b64ac.Chrome')
// Remains identical when a user switches between Mobile Browser and Desktop Site on the same device.
export function getPersistentUid(fp?: unknown): string {
  const trimmed = normalizeDeviceFingerprint(fp);
  if (!trimmed || trimmed === 'FP-DEV-STANDARD' || !trimmed.includes('||')) return '';
  const lastPipe = trimmed.lastIndexOf('|');
  if (lastPipe === -1) return '';
  const tail = trimmed.slice(lastPipe + 1);
  const dotIdx = tail.indexOf('.');
  const uid = dotIdx !== -1 ? tail.slice(0, dotIdx) : tail;
  return uid.length >= 6 ? uid : '';
}

// Extract hardware-only core prefix from a device fingerprint (everything before the last '|')
export function getHardwareCore(fp?: unknown): string {
  const trimmed = normalizeDeviceFingerprint(fp);
  if (!trimmed || trimmed === 'FP-DEV-STANDARD') return '';
  if (trimmed.includes('||')) {
    const lastPipe = trimmed.lastIndexOf('|');
    if (lastPipe > 0) {
      return trimmed.slice(0, lastPipe);
    }
  }
  return trimmed;
}

// Extract pure Cross-Browser Hardware & OS Signature (GPU + WebGL Limits + Screen + CPU + Timezone + OS Fonts)
export function getCrossBrowserHwId(fp?: unknown): string {
  const trimmed = normalizeDeviceFingerprint(fp);
  if (!trimmed) return '';
  const dblPipe = trimmed.indexOf('||');
  if (dblPipe === -1) return '';
  const after = trimmed.slice(dblPipe + 2);
  const parts = after.split('|');
  // Format A: canvas|webgl|audio|localeFonts|screen|crossBrowserHw|uid.browser -> parts.length >= 7
  if (parts.length >= 7 && parts[5] && parts[5].length >= 5 && parts[5] !== 'hwerr') {
    return parts[5];
  }
  // Format B: standard 5-hash format from other chats (canvas|webgl|audio|localeFonts|screen|uid.browser)
  if (parts.length >= 6 && parts[1] && parts[4] && parts[1] !== 'wglerr') {
    return `${parts[1]}_${parts[4]}`;
  }
  return '';
}

export interface FingerprintComponents {
  os: string;
  cores: string;
  canvasHash: string;
  webglHash: string;
  audioHash: string;
  localeFontsHash: string;
  screenHash: string;
  crossBrowserHw: string;
  uid: string;
  browser: string;
}

export function parseFingerprintComponents(fp?: unknown): FingerprintComponents | null {
  const trimmed = normalizeDeviceFingerprint(fp);
  if (!trimmed || trimmed === 'FP-DEV-STANDARD') return null;
  const dblPipe = trimmed.indexOf('||');
  if (dblPipe === -1) return null;

  const prefix = trimmed.slice(0, dblPipe);
  const prefixParts = prefix.split('|');
  const os = prefixParts[0] || 'Unknown';
  const cores = prefixParts[1] || '4';

  const after = trimmed.slice(dblPipe + 2);
  const parts = after.split('|');
  if (parts.length < 5) return null;

  const canvasHash = parts[0] || '';
  const webglHash = parts[1] || '';
  const audioHash = parts[2] || '';
  let localeFontsHash = '';
  let screenHash = '';
  let crossBrowserHw = '';
  let lastPart: string;

  if (parts.length >= 7) {
    localeFontsHash = parts[3] || '';
    screenHash = parts[4] || '';
    crossBrowserHw = parts[5] || '';
    lastPart = parts[6] || '';
  } else if (parts.length === 6) {
    screenHash = parts[3] || '';
    crossBrowserHw = parts[4] || '';
    lastPart = parts[5] || '';
  } else {
    lastPart = parts[parts.length - 1] || '';
  }

  const dotIdx = lastPart.indexOf('.');
  const uid = dotIdx !== -1 ? lastPart.slice(0, dotIdx) : lastPart;
  const browser = dotIdx !== -1 ? lastPart.slice(dotIdx + 1) : '';

  return {
    os,
    cores,
    canvasHash,
    webglHash,
    audioHash,
    localeFontsHash,
    screenHash,
    crossBrowserHw,
    uid,
    browser
  };
}

export function areFingerprintsFromSameDevice(fpA?: string, fpB?: string): { match: boolean; confidence: number; reason: string } {
  if (!fpA || !fpB) return { match: false, confidence: 0, reason: '' };
  const a = fpA.trim();
  const b = fpB.trim();
  if (a === 'FP-DEV-STANDARD' || b === 'FP-DEV-STANDARD' || !a || !b) {
    return { match: false, confidence: 0, reason: '' };
  }
  if (a === b) {
    return { match: true, confidence: 100, reason: 'بصمة الجهاز والعتاد متطابقة 100%' };
  }

  const uidA = getPersistentUid(a);
  const uidB = getPersistentUid(b);
  if (uidA && uidB && uidA === uidB) {
    return { match: true, confidence: 100, reason: 'المعرف المادي للهاتف (Device UID) متطابق 100%' };
  }

  const coreA = getHardwareCore(a);
  const coreB = getHardwareCore(b);
  if (coreA && coreB && coreA === coreB) {
    return { match: true, confidence: 100, reason: 'عتاد الهاتف الداخلي متطابق بالكامل (Hardware Core)' };
  }

  const hwA = getCrossBrowserHwId(a);
  const hwB = getCrossBrowserHwId(b);
  if (hwA && hwB && hwA === hwB && hwA !== 'hwerr') {
    return { match: true, confidence: 99, reason: 'بصمة العتاد العابرة للمتصفحات (Cross-Browser HW) متطابقة' };
  }

  const compA = parseFingerprintComponents(a);
  const compB = parseFingerprintComponents(b);
  if (compA && compB) {
    const sameOs = compA.os.toLowerCase() === compB.os.toLowerCase();
    const sameCores = compA.cores === compB.cores;

    if (sameOs && sameCores) {
      const sameGpu = Boolean(compA.webglHash && compB.webglHash && compA.webglHash === compB.webglHash && compA.webglHash !== 'wglerr' && compA.webglHash !== 'nowgl');
      const sameAudio = Boolean(compA.audioHash && compB.audioHash && compA.audioHash === compB.audioHash && compA.audioHash !== 'auderr' && compA.audioHash !== 'noaud');
      const sameScreen = Boolean(compA.screenHash && compB.screenHash && compA.screenHash === compB.screenHash);
      const sameCanvas = Boolean(compA.canvasHash && compB.canvasHash && compA.canvasHash === compB.canvasHash && compA.canvasHash !== 'cnverr');

      if (sameGpu && sameAudio) {
        return { match: true, confidence: 98, reason: 'تطابق كامل لمعالج الرسوميات (GPU) وبطاقة الصوت وعدد الأنوية' };
      }
      if (sameGpu && sameScreen) {
        return { match: true, confidence: 96, reason: 'تطابق كامل لمعالج الرسوميات (GPU) وأبعاد شاشة الهاتف' };
      }
      if (sameAudio && sameScreen) {
        return { match: true, confidence: 95, reason: 'تطابق بطاقة الصوت وشاشة الهاتف ونظام التشغيل' };
      }
      if (sameCanvas && sameGpu) {
        return { match: true, confidence: 97, reason: 'تطابق محرك الرسوميات (Canvas & WebGL GPU)' };
      }
    }
  }

  return { match: false, confidence: 0, reason: '' };
}
