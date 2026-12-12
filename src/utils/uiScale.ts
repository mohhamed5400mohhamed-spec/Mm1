export const DEFAULT_UI_SCALE_PERCENT = 50;
export const MIN_UI_SCALE_PERCENT = 1;
export const MAX_UI_SCALE_PERCENT = 100;

export function clampUiScalePercent(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_UI_SCALE_PERCENT;
  return Math.max(MIN_UI_SCALE_PERCENT, Math.min(MAX_UI_SCALE_PERCENT, Math.round(n)));
}

/**
 * Maps user percentage (1..100) to CSS root scale factor:
 * - 1%   -> 0.72x (compact, readable)
 * - 50%  -> 1.00x (default native proportions)
 * - 100% -> 1.38x (large accessible zoom across text, images, avatars, and UI)
 */
export function computeUiScaleFactor(rawPercent: unknown): number {
  const p = clampUiScalePercent(rawPercent);
  if (p === DEFAULT_UI_SCALE_PERCENT) return 1;
  if (p < DEFAULT_UI_SCALE_PERCENT) {
    const ratio = (p - MIN_UI_SCALE_PERCENT) / (DEFAULT_UI_SCALE_PERCENT - MIN_UI_SCALE_PERCENT);
    return Number((0.72 + ratio * (1 - 0.72)).toFixed(4));
  }
  const ratio = (p - DEFAULT_UI_SCALE_PERCENT) / (MAX_UI_SCALE_PERCENT - DEFAULT_UI_SCALE_PERCENT);
  return Number((1 + ratio * (1.38 - 1)).toFixed(4));
}

export function getUiScaleDescriptor(rawPercent: unknown): string {
  const p = clampUiScalePercent(rawPercent);
  if (p <= 20) return 'تصغير أقصى';
  if (p < 45) return 'تصغير مريح';
  if (p <= 55) return 'الحجم الطبيعي';
  if (p < 80) return 'تكبير واضح';
  return 'تكبير أقصى';
}
