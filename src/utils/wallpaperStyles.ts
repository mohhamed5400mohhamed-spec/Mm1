import type { ThemeFullStyle } from '../constants/themeStyles';

const WALLPAPER_CLASS_MAP: Record<string, string> = {
  'light-pure': 'bg-gradient-to-b from-slate-100 via-white to-slate-200 text-slate-800',
  'light-paper': 'bg-[#faf6ee] bg-[radial-gradient(#d6cbb5_1px,transparent_1px)] [background-size:14px_14px] text-stone-900',
  'light-clouds': 'bg-gradient-to-br from-sky-100 via-blue-50 to-indigo-100 text-slate-800',
  'light-sand': 'bg-gradient-to-tr from-amber-100 via-orange-50 to-yellow-100 text-amber-950',
  'light-mint': 'bg-gradient-to-b from-emerald-100 via-teal-50 to-green-100 text-emerald-950',
  'light-lavender': 'bg-gradient-to-tr from-purple-100 via-pink-50 to-indigo-100 text-purple-950',
  'light-geometric': 'bg-slate-100 bg-[linear-gradient(to_right,#cbd5e1_1px,transparent_1px),linear-gradient(to_bottom,#cbd5e1_1px,transparent_1px)] bg-[size:16px_16px] text-slate-800',
  'light-rose': 'bg-gradient-to-b from-rose-100 via-pink-50 to-stone-100 text-rose-950',
  'light-pearl-silk': 'bg-gradient-to-b from-[#f8fafc] via-[#f1f5f9] to-[#e0e7ff] text-[#0f172a]',
  'light-ivory-botanical': 'bg-[#faf8f3] bg-[radial-gradient(#cbd5c0_1px,transparent_1px)] [background-size:18px_18px] text-[#102119]',
  'light-sky-horizon': 'bg-gradient-to-br from-[#f0f9ff] via-[#f8fdff] to-[#ecfeff] text-[#082f49]',
  'light-damask-rose': 'bg-gradient-to-b from-[#fff5f7] via-[#fdfafb] to-[#fdf2f8] text-[#2e0b16]',
  'light-champagne-marble': 'bg-gradient-to-tr from-[#fefaf0] via-[#fbf9f5] to-[#fef3c7]/60 text-[#271306]',
  stars: 'bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950 via-slate-900 to-black text-slate-100',
  desert: 'bg-[radial-gradient(ellipse_at_bottom,_var(--tw-gradient-stops))] from-amber-950/40 via-stone-900 to-slate-950 text-slate-100',
  arabesque: 'bg-slate-950 bg-[radial-gradient(#475569_1px,transparent_1px)] [background-size:16px_16px] text-slate-100',
  'luxury-wood': 'bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-stone-900 via-stone-950 to-black text-slate-100',
  'cyber-grid': 'bg-slate-950 bg-[linear-gradient(to_right,#1e293b_1px,transparent_1px),linear-gradient(to_bottom,#1e293b_1px,transparent_1px)] bg-[size:24px_24px] text-slate-100',
  'dark-obsidian': 'bg-[#09080d] bg-[radial-gradient(ellipse_at_top,_#451a03_0%,transparent_70%)] text-slate-100',
  'dark-emerald': 'bg-[#02150d] bg-[radial-gradient(ellipse_at_bottom,_#064e3b_0%,transparent_70%)] text-slate-100',
  'dark-sapphire': 'bg-[#030c18] bg-[radial-gradient(ellipse_at_center,_#1e3a8a_0%,transparent_70%)] text-slate-100',
  'dark-dam-ghazal': 'bg-[#180309] bg-[radial-gradient(ellipse_at_top,_#881337_0%,transparent_70%)] text-slate-100'
};

export function getWallpaperContainerClass(
  activeWallpaper: string,
  curTheme: Pick<ThemeFullStyle, 'chatBg' | 'appText'>,
  fallbackChatBg = 'bg-slate-950/40'
): string {
  return WALLPAPER_CLASS_MAP[activeWallpaper] || `${curTheme.chatBg || fallbackChatBg} ${curTheme.appText || 'text-slate-100'}`;
}
