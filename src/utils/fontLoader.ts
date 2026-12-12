const FONT_STYLESHEETS: Record<string, string> = {
  Almarai: '/fonts/almarai.css',
  Amiri: '/fonts/amiri.css',
  'Aref Ruqaa': '/fonts/aref-ruqaa.css',
  'Noto Naskh Arabic': '/fonts/noto-naskh-arabic.css',
  Tajawal: '/fonts/tajawal.css'
};

const ALL_SECONDARY_FONTS_URL = '/fonts/secondary-fonts.css';

const loadedFontKeys = new Set<string>(['Cairo', 'Inter']);

function injectStylesheet(key: string, href: string) {
  if (typeof document === 'undefined') return;
  if (loadedFontKeys.has(key) || loadedFontKeys.has('__ALL_SECONDARY__')) return;
  if (document.querySelector(`link[data-chathassan-font="${key}"]`)) {
    loadedFontKeys.add(key);
    return;
  }
  loadedFontKeys.add(key);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute('data-chathassan-font', key);
  document.head.appendChild(link);
}

/**
 * Loads a secondary Arabic Google Font stylesheet lazily only when actively selected.
 */
export function ensureFontLoaded(fontId?: string | null): void {
  if (!fontId) return;
  const clean = fontId.trim();
  const href = FONT_STYLESHEETS[clean];
  if (href) {
    injectStylesheet(clean, href);
  }
}

/**
 * Loads all secondary decorative Arabic fonts when the user opens the Theme/Font customization studio.
 */
export function ensureAllDecorativeFontsLoaded(): void {
  injectStylesheet('__ALL_SECONDARY__', ALL_SECONDARY_FONTS_URL);
}
