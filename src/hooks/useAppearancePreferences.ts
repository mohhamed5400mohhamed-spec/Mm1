import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { User } from '../types/chat';
import {
  THEME_STYLES,
  buildThemeFullStyleFromCustom,
  buildNightModeTheme,
  getThemeLuminance,
  type CustomThemePreset
} from '../constants/themeStyles';
import { readDeltaCache } from '../utils/clientDeltaCache';
import { ensureFontLoaded } from '../utils/fontLoader';
import { saveUserPrefs, type CompactUserPrefs } from '../utils/userPrefsStorage';
import {
  DEFAULT_UI_SCALE_PERCENT,
  clampUiScalePercent,
  computeUiScaleFactor
} from '../utils/uiScale';

interface UseAppearancePreferencesParams {
  initialCompactPrefs: CompactUserPrefs;
  currentUser: User | null;
  setCurrentUser: React.Dispatch<React.SetStateAction<User | null>>;
  socket: Socket | null;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  getRoleLevel: (roleId?: string) => number;
  canBroadcastGlobalAppearance: (user?: User | null) => boolean;
}

export function useAppearancePreferences({
  initialCompactPrefs,
  currentUser,
  setCurrentUser,
  socket,
  showToast,
  getRoleLevel: _getRoleLevel,
  canBroadcastGlobalAppearance
}: UseAppearancePreferencesParams) {
  const [chatFontSize, setChatFontSize] = useState<'sm' | 'base' | 'lg' | 'xl'>(() => {
    const saved = initialCompactPrefs.chatFontSize as unknown;
    if (saved === 'sm' || saved === 'base' || saved === 'lg' || saved === 'xl') return saved;
    if (saved === 12) return 'sm';
    if (saved === 16) return 'lg';
    if (saved === 18) return 'xl';
    return 'base';
  });
  const [eyeComfort, setEyeComfort] = useState<boolean>(() => Boolean(initialCompactPrefs.eyeComfort));
  const [isNightMode, setIsNightMode] = useState<boolean>(() => Boolean(initialCompactPrefs.nightMode));
  const [isHighContrastMode, setIsHighContrastMode] = useState<boolean>(() => Boolean(initialCompactPrefs.highContrast));

  const [activeTheme, setActiveTheme] = useState<string>(() => initialCompactPrefs.theme || 'pearl-gray-calm');
  const [activeWallpaper, setActiveWallpaper] = useState<string>(() => initialCompactPrefs.wallpaper || 'default');
  const [fontFamily, setFontFamily] = useState<string>(() => initialCompactPrefs.fontFamily || 'Cairo');
  const [chatFontWeight, setChatFontWeight] = useState<'thin' | 'normal' | 'default' | 'bold' | 'black'>(() => {
    const saved = initialCompactPrefs.chatFontWeight;
    if (saved === 'thin' || saved === 'normal' || saved === 'default' || saved === 'bold' || saved === 'black') {
      return saved;
    }
    return 'default';
  });

  const clampMemberMediaScale = (val: unknown, fallback = 100): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(240, Math.max(60, Math.round(n)));
  };

  const [memberBannerScale, setMemberBannerScale] = useState<number>(() => {
    const cached = readDeltaCache().data.globalAppearance?.memberBannerScale;
    const raw = typeof cached === 'number' ? cached : initialCompactPrefs.memberBannerScale;
    return clampMemberMediaScale(raw, 100);
  });

  const [memberAvatarScale, setMemberAvatarScale] = useState<number>(() => {
    const cached = readDeltaCache().data.globalAppearance?.memberAvatarScale;
    const raw = typeof cached === 'number' ? cached : initialCompactPrefs.memberAvatarScale;
    return clampMemberMediaScale(raw, 100);
  });

  useEffect(() => {
    const root = document.documentElement.style;
    const bannerFactor = clampMemberMediaScale(memberBannerScale, 100) / 100;
    const avatarFactor = clampMemberMediaScale(memberAvatarScale, 100) / 100;
    root.setProperty('--chat-member-banner-scale', String(bannerFactor));
    root.setProperty('--chat-member-avatar-scale', String(avatarFactor));
    return () => {
      root.removeProperty('--chat-member-banner-scale');
      root.removeProperty('--chat-member-avatar-scale');
    };
  }, [memberBannerScale, memberAvatarScale]);

  useEffect(() => {
    if (chatFontWeight && chatFontWeight !== 'default') {
      document.documentElement.setAttribute('data-chat-font-weight', chatFontWeight);
    } else {
      document.documentElement.removeAttribute('data-chat-font-weight');
    }
  }, [chatFontWeight]);

  useEffect(() => {
    ensureFontLoaded(fontFamily);
  }, [fontFamily]);

  const [uiScalePercent, setUiScalePercent] = useState<number>(() =>
    typeof initialCompactPrefs.uiScalePercent === 'number'
      ? clampUiScalePercent(initialCompactPrefs.uiScalePercent)
      : DEFAULT_UI_SCALE_PERCENT
  );
  const uiScaleEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameColorEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textColorEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusColorEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameGradientEmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelPendingStyleTimers = useCallback(() => {
    for (const ref of [
      uiScaleEmitTimerRef,
      nameColorEmitTimerRef,
      textColorEmitTimerRef,
      statusColorEmitTimerRef,
      nameGradientEmitTimerRef
    ]) {
      if (ref.current) {
        clearTimeout(ref.current);
        ref.current = null;
      }
    }
  }, []);

  useEffect(() => {
    const clamped = clampUiScalePercent(uiScalePercent);
    const root = document.documentElement;
    if (clamped === DEFAULT_UI_SCALE_PERCENT) {
      root.removeAttribute('data-ui-scale-active');
      root.style.removeProperty('--user-ui-scale');
    } else {
      root.style.setProperty('--user-ui-scale', String(computeUiScaleFactor(clamped)));
      root.setAttribute('data-ui-scale-active', 'true');
    }
  }, [uiScalePercent]);

  useEffect(() => {
    if (!currentUser) {
      cancelPendingStyleTimers();
    }
  }, [currentUser, cancelPendingStyleTimers]);

  useEffect(() => {
    return () => {
      cancelPendingStyleTimers();
      document.documentElement.removeAttribute('data-ui-scale-active');
      document.documentElement.style.removeProperty('--user-ui-scale');
    };
  }, [cancelPendingStyleTimers]);

  const [bubbleStyle, setBubbleStyle] = useState<string>(() => initialCompactPrefs.bubbleStyle || 'modern');
  const [customThemes, setCustomThemes] = useState<CustomThemePreset[]>(
    () => readDeltaCache().data.globalAppearance?.customThemes || []
  );

  const [settingNameColor, setSettingNameColor] = useState<string>(() => initialCompactPrefs.nameColor || '');
  const [settingTextColor, setSettingTextColor] = useState<string>(() => initialCompactPrefs.textColor || '');
  const [settingStatusColor, setSettingStatusColor] = useState<string>(() => initialCompactPrefs.statusColor || '');
  const [nameGradient, setNameGradient] = useState<string>(() => initialCompactPrefs.nameGradient || '');

  const activeCustomTheme = useMemo(
    () => customThemes.find((ct) => ct.id === activeTheme) || null,
    [customThemes, activeTheme]
  );

  const curTheme = useMemo(() => {
    const base = activeCustomTheme
      ? buildThemeFullStyleFromCustom(activeCustomTheme.colors)
      : THEME_STYLES[activeTheme] || THEME_STYLES['pearl-gray-calm'];
    return isNightMode ? buildNightModeTheme(base) : base;
  }, [activeCustomTheme, activeTheme, isNightMode]);

  const isLightTheme = useMemo(() => getThemeLuminance(curTheme) > 0.45, [curTheme]);

  useEffect(() => {
    if (isNightMode || !isLightTheme) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    if (isNightMode) {
      document.documentElement.setAttribute('data-theme-mode', 'night');
    } else {
      document.documentElement.removeAttribute('data-theme-mode');
    }
  }, [isNightMode, isLightTheme]);

  useEffect(() => {
    const root = document.documentElement.style;
    const customVars = [
      '--ct-app-bg', '--ct-app-text', '--ct-chat-bg', '--ct-header-bg',
      '--ct-header-text', '--ct-header-border', '--ct-subheader-bg',
      '--ct-subheader-text', '--ct-bottom-bg', '--ct-bottom-text',
      '--ct-input-bg', '--ct-field-bg', '--ct-field-text', '--ct-field-border',
      '--ct-bubble-bg', '--ct-bubble-border', '--ct-accent-text',
      '--ct-btn-bg', '--ct-btn-text', '--ct-drawer-bg',
      '--ct-card-bg', '--ct-card-border'
    ];
    if (!activeCustomTheme) {
      customVars.forEach((v) => root.removeProperty(v));
      return;
    }
    const c = activeCustomTheme.colors;
    root.setProperty('--ct-app-bg', c.appBg);
    root.setProperty('--ct-app-text', c.appText);
    root.setProperty('--ct-chat-bg', c.chatBg);
    root.setProperty('--ct-header-bg', c.headerBg);
    root.setProperty('--ct-header-text', c.headerText);
    root.setProperty('--ct-header-border', c.headerBorder);
    root.setProperty('--ct-subheader-bg', c.subHeaderBg);
    root.setProperty('--ct-subheader-text', c.subHeaderText);
    root.setProperty('--ct-bottom-bg', c.bottomBarBg);
    root.setProperty('--ct-bottom-text', c.bottomBarText);
    root.setProperty('--ct-input-bg', c.inputBarBg);
    root.setProperty('--ct-field-bg', c.fieldBg);
    root.setProperty('--ct-field-text', c.fieldText);
    root.setProperty('--ct-field-border', c.fieldBorder);
    root.setProperty('--ct-bubble-bg', c.bubbleBg);
    root.setProperty('--ct-bubble-border', c.bubbleBorder);
    root.setProperty('--ct-accent-text', c.accentText);
    root.setProperty('--ct-btn-bg', c.primaryBtnBg);
    root.setProperty('--ct-btn-text', c.primaryBtnText);
    root.setProperty('--ct-drawer-bg', c.drawerBg);
    root.setProperty('--ct-card-bg', c.cardBg);
    root.setProperty('--ct-card-border', c.cardBorder);
  }, [activeCustomTheme]);

  const toggleNightMode = useCallback(() => {
    setIsNightMode((prev) => {
      const next = !prev;
      saveUserPrefs({ nightMode: next });
      showToast(next ? 'تم تفعيل الوضع الليلي الهادئ 🌙' : 'تم تفعيل الوضع النهاري ☀️', 'info');
      return next;
    });
  }, [showToast]);

  const toggleHighContrastMode = useCallback(() => {
    setIsHighContrastMode((prev) => {
      const next = !prev;
      saveUserPrefs({ highContrast: next });
      showToast(
        next ? 'تم تفعيل وضع التباين العالي (ضبط نصوص أبيض/أسود بحساب السطوع) ⚡' : 'تم العودة إلى وضع التباين الطبيعي 👁️',
        'info'
      );
      return next;
    });
  }, [showToast]);

  const handleUpdateTheme = (themeId: string) => {
    setActiveTheme(themeId);
    saveUserPrefs({ theme: themeId });
    const targetStyle = THEME_STYLES[themeId];
    if (targetStyle && getThemeLuminance(targetStyle) > 0.45 && isNightMode) {
      setIsNightMode(false);
      saveUserPrefs({ nightMode: false });
    }

    setCurrentUser((prev) => (prev ? { ...prev, theme: themeId } : null));

    if (canBroadcastGlobalAppearance(currentUser)) {
      socket?.emit('updateGlobalAppearance', { theme: themeId });
      showToast('تم تطبيق الثيم وتعميمه على كافة المتواجدين والغرف بنجاح! 🎨📢', 'success');
    } else {
      socket?.emit('updateUserPreferences', { theme: themeId });
      showToast('تم تطبيق الثيم الجديد بنجاح! 🎨', 'success');
    }
  };

  const handleUpdateFontFamily = (fontId: string) => {
    setFontFamily(fontId);
    saveUserPrefs({ fontFamily: fontId });
    setCurrentUser((prev) => (prev ? { ...prev, fontFamily: fontId } : null));

    if (canBroadcastGlobalAppearance(currentUser)) {
      socket?.emit('updateGlobalAppearance', { fontFamily: fontId });
      showToast('تم تعميم نوع الخط على كافة المتواجدين والغرف بنجاح! 🖋️📢', 'success');
    } else {
      socket?.emit('updateUserPreferences', { fontFamily: fontId });
      showToast('تم تغيير نوع الخط بنجاح! 🖋️', 'success');
    }
  };

  const handleUpdateFontSize = (size: 'sm' | 'base' | 'lg' | 'xl') => {
    setChatFontSize(size);
    const numMap = { sm: 12, base: 14, lg: 16, xl: 18 } as const;
    saveUserPrefs({ chatFontSize: numMap[size] });
    setCurrentUser((prev) => (prev ? { ...prev, fontSize: size } : null));
    socket?.emit('updateUserPreferences', { fontSize: size });
  };

  const handleUpdateFontWeight = (weight: 'thin' | 'normal' | 'default' | 'bold' | 'black') => {
    setChatFontWeight(weight);
    saveUserPrefs({ chatFontWeight: weight });
    setCurrentUser((prev) => (prev ? { ...prev, fontWeight: weight } : null));
    if (canBroadcastGlobalAppearance(currentUser)) {
      socket?.emit('updateGlobalAppearance', { fontWeight: weight });
    } else if (currentUser) {
      socket?.emit('updateUserPreferences', { fontWeight: weight });
    }
  };

  const handleUpdateWallpaper = (wallpaperId: string) => {
    setActiveWallpaper(wallpaperId);
    saveUserPrefs({ wallpaper: wallpaperId });

    setCurrentUser((prev) => (prev ? { ...prev, wallpaper: wallpaperId } : null));

    if (canBroadcastGlobalAppearance(currentUser)) {
      socket?.emit('updateGlobalAppearance', { wallpaper: wallpaperId });
      showToast('تم تعميم الخلفية على كافة المتواجدين والغرف بنجاح! 🖼️📢', 'success');
    } else {
      socket?.emit('updateUserPreferences', { wallpaper: wallpaperId });
      showToast('تم تغيير خلفية الشات بنجاح! 🖼️', 'success');
    }
  };

  const handleUpdateBubbleStyle = (styleId: string) => {
    setBubbleStyle(styleId);
    saveUserPrefs({ bubbleStyle: styleId });
    setCurrentUser((prev) => (prev ? { ...prev, bubbleStyle: styleId } : null));

    if (canBroadcastGlobalAppearance(currentUser)) {
      socket?.emit('updateGlobalAppearance', { bubbleStyle: styleId });
      showToast('تم تعميم شكل الفقاعات على كافة المتواجدين والغرف بنجاح! 💬📢', 'success');
    } else {
      socket?.emit('updateUserPreferences', { bubbleStyle: styleId });
      showToast('تم تغيير شكل الفقاعات بنجاح! 💬', 'success');
    }
  };

  const handleUpdateNameColor = useCallback(
    (color: string, options?: { immediate?: boolean }) => {
      const normalized = (color || '').trim();
      setSettingNameColor(normalized);
      setNameGradient('');
      saveUserPrefs({ nameColor: normalized || undefined, nameGradient: '' });
      if (currentUser) {
        setCurrentUser((prev) =>
          prev ? { ...prev, nameColor: normalized || undefined, nameGradient: undefined } : null
        );
      }
      if (nameColorEmitTimerRef.current) {
        clearTimeout(nameColorEmitTimerRef.current);
        nameColorEmitTimerRef.current = null;
      }
      if (!socket || !currentUser) return;
      const emitColor = () => {
        socket.emit('updateUserStyle', { nameColor: normalized, nameGradient: '', silent: true });
      };
      if (options?.immediate) {
        emitColor();
      } else {
        nameColorEmitTimerRef.current = setTimeout(() => {
          nameColorEmitTimerRef.current = null;
          emitColor();
        }, 180);
      }
    },
    [socket, currentUser, setCurrentUser]
  );

  const handleUpdateTextColor = useCallback(
    (color: string, options?: { immediate?: boolean }) => {
      const normalized = (color || '').trim();
      setSettingTextColor(normalized);
      saveUserPrefs({ textColor: normalized || undefined });
      if (currentUser) {
        setCurrentUser((prev) => (prev ? { ...prev, textColor: normalized || undefined } : null));
      }
      if (textColorEmitTimerRef.current) {
        clearTimeout(textColorEmitTimerRef.current);
        textColorEmitTimerRef.current = null;
      }
      if (!socket || !currentUser) return;
      const emitColor = () => {
        socket.emit('updateUserStyle', { textColor: normalized, silent: true });
      };
      if (options?.immediate) {
        emitColor();
      } else {
        textColorEmitTimerRef.current = setTimeout(() => {
          textColorEmitTimerRef.current = null;
          emitColor();
        }, 180);
      }
    },
    [socket, currentUser, setCurrentUser]
  );

  const handleUpdateStatusColor = useCallback(
    (color: string, options?: { immediate?: boolean }) => {
      const normalized = (color || '').trim();
      setSettingStatusColor(normalized);
      saveUserPrefs({ statusColor: normalized || undefined });
      if (currentUser) {
        setCurrentUser((prev) => (prev ? { ...prev, statusColor: normalized || undefined } : null));
      }
      if (statusColorEmitTimerRef.current) {
        clearTimeout(statusColorEmitTimerRef.current);
        statusColorEmitTimerRef.current = null;
      }
      if (!socket || !currentUser) return;
      const emitColor = () => {
        socket.emit('updateUserStyle', { statusColor: normalized, silent: true });
      };
      if (options?.immediate) {
        emitColor();
      } else {
        statusColorEmitTimerRef.current = setTimeout(() => {
          statusColorEmitTimerRef.current = null;
          emitColor();
        }, 180);
      }
    },
    [socket, currentUser, setCurrentUser]
  );

  const handleUpdateNameGradient = useCallback(
    (grad: string) => {
      setNameGradient(grad);
      saveUserPrefs({ nameGradient: grad });
      if (currentUser) {
        setCurrentUser((prev) => (prev ? { ...prev, nameGradient: grad } : null));
      }
      if (nameGradientEmitTimerRef.current) {
        clearTimeout(nameGradientEmitTimerRef.current);
        nameGradientEmitTimerRef.current = null;
      }
      if (!socket || !currentUser) return;
      nameGradientEmitTimerRef.current = setTimeout(() => {
        nameGradientEmitTimerRef.current = null;
        socket.emit('updateUserStyle', { nameGradient: grad, silent: true });
        socket.emit('updateUserPreferences', { nameGradient: grad, silent: true });
      }, 120);
    },
    [socket, currentUser, setCurrentUser]
  );

  // Personal per-account zoom/scale (1%-100%). STRICTLY personal: NEVER emits updateGlobalAppearance!
  const handleUpdateUiScalePercent = useCallback(
    (rawPercent: number, options?: { immediate?: boolean }) => {
      const clamped = clampUiScalePercent(rawPercent);
      setUiScalePercent(clamped);
      saveUserPrefs({ uiScalePercent: clamped });
      setCurrentUser((prev) => (prev ? { ...prev, uiScalePercent: clamped } : null));

      if (uiScaleEmitTimerRef.current) {
        clearTimeout(uiScaleEmitTimerRef.current);
        uiScaleEmitTimerRef.current = null;
      }

      if (!socket || !currentUser) return;

      if (options?.immediate) {
        socket.emit('updateUserPreferences', { uiScalePercent: clamped, silent: true });
      } else {
        uiScaleEmitTimerRef.current = setTimeout(() => {
          uiScaleEmitTimerRef.current = null;
          socket.emit('updateUserPreferences', { uiScalePercent: clamped, silent: true });
        }, 180);
      }
    },
    [socket, currentUser, setCurrentUser]
  );

  const handleApplyGlobalAppearance = ({
    theme,
    fontFamily: font,
    fontWeight: weight,
    wallpaper: wall,
    bubbleStyle: bubble
  }: {
    theme?: string;
    fontFamily?: string;
    fontWeight?: 'thin' | 'normal' | 'default' | 'bold' | 'black';
    wallpaper?: string;
    bubbleStyle?: string;
  }) => {
    const targetTheme = theme || activeTheme;
    const targetFont = font || fontFamily;
    const targetWeight = weight || chatFontWeight;
    const targetWall = wall || activeWallpaper;
    const targetBubble = bubble || bubbleStyle;

    setActiveTheme(targetTheme);
    setFontFamily(targetFont);
    setChatFontWeight(targetWeight);
    setActiveWallpaper(targetWall);
    setBubbleStyle(targetBubble);
    saveUserPrefs({
      theme: targetTheme,
      fontFamily: targetFont,
      chatFontWeight: targetWeight,
      wallpaper: targetWall,
      bubbleStyle: targetBubble
    });
    if (socket && canBroadcastGlobalAppearance(currentUser)) {
      socket.emit('updateGlobalAppearance', {
        theme: targetTheme,
        fontFamily: targetFont,
        fontWeight: targetWeight,
        wallpaper: targetWall,
        bubbleStyle: targetBubble
      });
    } else if (socket && currentUser) {
      socket.emit('updateUserPreferences', {
        theme: targetTheme,
        fontFamily: targetFont,
        fontWeight: targetWeight,
        wallpaper: targetWall,
        bubbleStyle: targetBubble
      });
    }
  };

  const handleApplyThemeBundle = ({
    theme: themeId,
    fontFamily: fontId,
    wallpaper: wallpaperId,
    bubbleStyle: bundleBubble,
    textColor,
    nameColor,
    toastMsg
  }: {
    theme: string;
    fontFamily?: string;
    wallpaper?: string;
    bubbleStyle?: string;
    textColor?: string;
    nameColor?: string;
    toastMsg?: string;
  }) => {
    const targetFont = fontId || fontFamily;
    const targetWall = wallpaperId || activeWallpaper;
    const targetBubble = bundleBubble || bubbleStyle;
    const targetThemeStyle = THEME_STYLES[themeId];
    if (targetThemeStyle && getThemeLuminance(targetThemeStyle) > 0.45 && isNightMode) {
      setIsNightMode(false);
    }

    setActiveTheme(themeId);
    if (fontId) setFontFamily(fontId);
    if (wallpaperId) setActiveWallpaper(wallpaperId);
    if (bundleBubble) setBubbleStyle(bundleBubble);
    if (textColor) setSettingTextColor(textColor);
    if (nameColor) setSettingNameColor(nameColor);

    saveUserPrefs({
      theme: themeId,
      fontFamily: targetFont,
      wallpaper: targetWall,
      bubbleStyle: targetBubble,
      ...(targetThemeStyle && getThemeLuminance(targetThemeStyle) > 0.45 ? { nightMode: false } : {}),
      ...(textColor ? { textColor } : {}),
      ...(nameColor ? { nameColor } : {})
    });

    setCurrentUser((prev) =>
      prev
        ? {
            ...prev,
            theme: themeId,
            fontFamily: targetFont,
            wallpaper: targetWall,
            bubbleStyle: targetBubble,
            ...(textColor ? { textColor } : {}),
            ...(nameColor ? { nameColor } : {})
          }
        : null
    );

    const canBroadcastGlobal = canBroadcastGlobalAppearance(currentUser);

    if (socket && canBroadcastGlobal) {
      socket.emit('updateGlobalAppearance', {
        theme: themeId,
        fontFamily: targetFont,
        wallpaper: targetWall,
        bubbleStyle: targetBubble
      });
    } else if (socket && currentUser) {
      socket.emit('updateUserPreferences', {
        theme: themeId,
        fontFamily: targetFont,
        wallpaper: targetWall,
        bubbleStyle: targetBubble,
        ...(textColor ? { textColor } : {}),
        ...(nameColor ? { nameColor } : {})
      });
    }

    if (socket && currentUser && (textColor || nameColor)) {
      socket.emit('updateUserStyle', {
        ...(textColor ? { textColor } : {}),
        ...(nameColor ? { nameColor } : {})
      });
    }

    showToast(
      toastMsg || `تم تفعيل باقة [${themeId}] الكاملة (الخط والخلفية والألوان والفقاعات) ✨🎨`,
      'success'
    );
  };

  return {
    chatFontSize,
    setChatFontSize,
    eyeComfort,
    setEyeComfort,
    isNightMode,
    setIsNightMode,
    isHighContrastMode,
    setIsHighContrastMode,
    activeTheme,
    setActiveTheme,
    activeWallpaper,
    setActiveWallpaper,
    fontFamily,
    setFontFamily,
    chatFontWeight,
    setChatFontWeight,
    memberBannerScale,
    setMemberBannerScale,
    memberAvatarScale,
    setMemberAvatarScale,
    uiScalePercent,
    setUiScalePercent,
    bubbleStyle,
    setBubbleStyle,
    customThemes,
    setCustomThemes,
    settingNameColor,
    setSettingNameColor,
    settingTextColor,
    setSettingTextColor,
    settingStatusColor,
    setSettingStatusColor,
    nameGradient,
    setNameGradient,
    activeCustomTheme,
    curTheme,
    isLightTheme,
    toggleNightMode,
    toggleHighContrastMode,
    handleUpdateTheme,
    handleUpdateFontFamily,
    handleUpdateFontSize,
    handleUpdateFontWeight,
    handleUpdateUiScalePercent,
    handleUpdateWallpaper,
    handleUpdateBubbleStyle,
    handleUpdateNameColor,
    handleUpdateTextColor,
    handleUpdateStatusColor,
    handleUpdateNameGradient,
    handleApplyGlobalAppearance,
    handleApplyThemeBundle,
    cancelPendingStyleTimers
  };
}
