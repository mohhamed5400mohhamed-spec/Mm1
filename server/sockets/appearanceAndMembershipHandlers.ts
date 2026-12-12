import type { Server as SocketIOServer, Socket } from 'socket.io';
import type {
  ConnectedUser,
  CustomCatalogBg,
  CustomCatalogFrame,
  GlobalAppearance,
  MembershipDesignCatalog,
  MonitorEvent,
  RegisteredMemberInfo,
  UserSession
} from '../../server.ts';

export interface AppearanceAndMembershipDeps {
  io: SocketIOServer;
  users: ConnectedUser[];
  registeredMembers: Record<string, RegisteredMemberInfo>;
  activeSessions: Map<string, UserSession>;
  getGlobalAppearance: () => GlobalAppearance;
  membershipDesignCatalog: MembershipDesignCatalog;
  findSocketUser: (socketId: string) => ConnectedUser | undefined;
  isSupremeHassan: (userOrRole?: { role?: string } | string | null) => boolean;
  hasPermission: (roleId?: string, permKey?: string) => boolean;
  getRoleLevel: (roleId?: string) => number;
  getRegisteredMember: (username?: string) => { key: string; member: RegisteredMemberInfo } | null;
  sanitizeText: (str?: string | null) => string;
  sanitizeUrl: (url?: string | null) => string;
  sanitizeCssColor: (val?: string | null) => string | undefined;
  sanitizeCssValue: (val?: string | null) => string | undefined;
  sanitizeBgAspect: (value: unknown) => number | undefined;
  ensureMediaUrlNotBase64: (
    url: string | undefined,
    options?: { allowLocalFallback?: boolean; folder?: string }
  ) => Promise<string | undefined>;
  toPublicConnectedUser: (user: ConnectedUser, opts?: { includePii?: boolean }) => ConnectedUser;
  unlinkCatalogUploadIfUnused: (url?: string) => void;
  saveGlobalAppearance: () => Promise<void>;
  saveMembershipDesignCatalog: () => Promise<void>;
  saveMembers: () => void;
  persistActiveSessions: () => void;
  broadcastRoomUsers: (room: string) => void;
  emitRoomPresenceDelta: (room: string, type: 'join' | 'leave' | 'update', targetUser: ConnectedUser, excludeSocketId?: string) => void;
  broadcastAllUsers: () => void;
  emitPresenceDelta: (type: 'join' | 'leave' | 'update', targetUser: ConnectedUser) => void;
  broadcastAllRegisteredMembers: () => void;
  emitRegisteredMemberDelta: (type: 'upsert' | 'delete', targetUsername: string, opts?: { previousUsername?: string }) => void;
  broadcastRecentLoginsToLobby: () => void;
  logMonitorEvent: (
    type: MonitorEvent['type'],
    description: string,
    actor: string,
    target?: string
  ) => void;
}

export function attachAppearanceAndMembershipHandlers(
  socket: Socket,
  deps: AppearanceAndMembershipDeps
): void {
  const {
    io,
    users,
    registeredMembers,
    activeSessions,
    membershipDesignCatalog,
    findSocketUser,
    isSupremeHassan,
    hasPermission,
    getRoleLevel,
    getRegisteredMember,
    sanitizeText,
    sanitizeUrl,
    sanitizeCssColor,
    sanitizeCssValue,
    sanitizeBgAspect,
    ensureMediaUrlNotBase64,
    toPublicConnectedUser,
    unlinkCatalogUploadIfUnused,
    saveGlobalAppearance,
    saveMembershipDesignCatalog,
    saveMembers,
    persistActiveSessions,
    broadcastRoomUsers,
    emitRoomPresenceDelta,
    broadcastAllUsers,
    emitPresenceDelta,
    broadcastAllRegisteredMembers,
    emitRegisteredMemberDelta,
    broadcastRecentLoginsToLobby,
    logMonitorEvent
  } = deps;

  type AppearanceAck = (res: { ok: boolean; error?: string }) => void;

  // Global Appearance Listeners
  socket.on('getGlobalAppearance', () => {
    socket.emit('globalAppearanceUpdated', deps.getGlobalAppearance());
  });

  socket.on(
    'updateGlobalAppearance',
    async ({
      theme,
      fontFamily,
      fontWeight,
      wallpaper,
      bubbleStyle,
      bannerUrl,
      logoUrl,
      memberBannerScale,
      memberAvatarScale
    }: Partial<GlobalAppearance>, ack?: AppearanceAck) => {
      const admin = findSocketUser(socket.id);
      const isScaleOnlyUpdate =
        theme === undefined &&
        fontFamily === undefined &&
        fontWeight === undefined &&
        wallpaper === undefined &&
        bubbleStyle === undefined &&
        bannerUrl === undefined &&
        logoUrl === undefined &&
        (memberBannerScale !== undefined || memberAvatarScale !== undefined);
      const isTopAdmin = admin ? getRoleLevel(admin.role) >= getRoleLevel('admin') : false;
      if (
        !admin ||
        (!isSupremeHassan(admin) &&
          !hasPermission(admin.role, 'canChangeGlobalTheme') &&
          !(isScaleOnlyUpdate && isTopAdmin))
      ) {
        const msg = 'تعميم الثيم والخط للعام محصور بالرتب الممنوحة صلاحية تغيير المظهر العام.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      const globalAppearance = deps.getGlobalAppearance();
      if (typeof theme === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(theme.trim())) {
        globalAppearance.theme = theme.trim();
      }
      if (typeof fontFamily === 'string') {
        const cleanFont = sanitizeCssValue(fontFamily);
        if (cleanFont) globalAppearance.fontFamily = cleanFont.slice(0, 64);
      }
      const allowedFontWeights = ['default', 'thin', 'normal', 'bold', 'black'] as const;
      if (typeof fontWeight === 'string' && (allowedFontWeights as readonly string[]).includes(fontWeight.trim())) {
        globalAppearance.fontWeight = fontWeight.trim() as typeof allowedFontWeights[number];
      }
      if (typeof wallpaper === 'string') {
        const cleanWall =
          wallpaper.trim().startsWith('http') || wallpaper.trim().startsWith('/') || wallpaper.trim().startsWith('data:')
            ? sanitizeUrl(wallpaper)
            : sanitizeCssValue(wallpaper);
        if (cleanWall !== undefined) globalAppearance.wallpaper = cleanWall;
      }
      if (typeof bubbleStyle === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(bubbleStyle.trim())) {
        globalAppearance.bubbleStyle = bubbleStyle.trim();
      }
      if (bannerUrl !== undefined) {
        globalAppearance.bannerUrl = bannerUrl ? sanitizeUrl(bannerUrl) || '' : '';
      }
      if (logoUrl !== undefined) {
        globalAppearance.logoUrl = logoUrl ? sanitizeUrl(logoUrl) || '' : '';
      }
      if (typeof memberBannerScale === 'number' && Number.isFinite(memberBannerScale)) {
        globalAppearance.memberBannerScale = Math.max(60, Math.min(240, Math.round(memberBannerScale)));
      }
      if (typeof memberAvatarScale === 'number' && Number.isFinite(memberAvatarScale)) {
        globalAppearance.memberAvatarScale = Math.max(60, Math.min(240, Math.round(memberAvatarScale)));
      }
      try {
        await saveGlobalAppearance();
      } catch {
        const msg = 'تعذر حفظ إعدادات المظهر في قاعدة البيانات. لم يتم اعتماد التغيير.';
        socket.emit('systemAlert', msg);
        ack?.({ ok: false, error: msg });
        return;
      }
      io.emit('globalAppearanceUpdated', globalAppearance);
      if (isScaleOnlyUpdate) {
        logMonitorEvent(
          'role',
          `ضبط حجم ظهور بنر (${globalAppearance.memberBannerScale ?? 100}%) وصورة (${globalAppearance.memberAvatarScale ?? 100}%) الأعضاء في المحادثات بواسطة ${admin.username}`,
          admin.username
        );
        socket.emit('systemAlert', 'تم حفظ وتعميم حجم بنر وصورة الأعضاء في الغرف والخاص والحائط بنجاح ✅');
      } else {
        logMonitorEvent('role', `تعميم مظهر الشات (ثيم: ${globalAppearance.theme}، خط: ${globalAppearance.fontFamily}) بواسطة ${admin.username}`, admin.username);
        socket.emit('systemAlert', 'تم تعميم وتحديث مظهر الشات على كافة الأعضاء بنجاح 📢');
      }
      ack?.({ ok: true });
    }
  );

  socket.on('saveCustomTheme', async (preset: { id?: string; name: string; colors: Record<string, string>; applyNow?: boolean }, ack?: AppearanceAck) => {
    const admin = findSocketUser(socket.id);
    if (!admin || (!isSupremeHassan(admin) && !hasPermission(admin.role, 'canChangeGlobalTheme'))) {
      const msg = 'حفظ قوالب الألوان المخصصة محصور بالرتب المصرح لها.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const cleanName = sanitizeText(preset?.name || '').trim();
    if (!cleanName || !preset?.colors || typeof preset.colors !== 'object') {
      const msg = 'يرجى إدخال اسم صالح لقالب الألوان.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const safeColors: Record<string, string> = {};
    for (const [k, v] of Object.entries(preset.colors)) {
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || typeof v !== 'string') continue;
      const safeVal = sanitizeCssColor(v);
      if (safeVal) safeColors[k] = safeVal;
    }
    if (Object.keys(safeColors).length === 0) {
      const msg = 'قيم الألوان المدخلة غير صالحة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const globalAppearance = deps.getGlobalAppearance();
    if (!Array.isArray(globalAppearance.customThemes)) {
      globalAppearance.customThemes = [];
    }
    const rawId = preset.id ? preset.id.trim() : '';
    const themeId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawId) ? rawId : `custom-theme-${Date.now()}`;
    const newPreset = {
      id: themeId,
      name: cleanName,
      colors: safeColors,
      createdBy: admin.username,
      createdAt: Date.now()
    };
    const existingIdx = globalAppearance.customThemes.findIndex((t) => t.id === themeId);
    if (existingIdx !== -1) {
      globalAppearance.customThemes[existingIdx] = newPreset;
    } else {
      globalAppearance.customThemes.unshift(newPreset);
      if (globalAppearance.customThemes.length > 30) {
        globalAppearance.customThemes.pop();
      }
    }
    if (preset.applyNow) {
      globalAppearance.theme = themeId;
    }
    try {
      await saveGlobalAppearance();
    } catch {
      const msg = 'تعذر حفظ القالب المخصص في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    io.emit('globalAppearanceUpdated', globalAppearance);
    logMonitorEvent('role', `حفظ قالب ألوان مخصص [${cleanName}] بواسطة ${admin.username}`, admin.username);
    socket.emit('systemAlert', `تم حفظ القالب [${cleanName}] وإضافته إلى قائمة الاستايل والثيمات بنجاح 🎨✨`);
    ack?.({ ok: true });
  });

  socket.on('deleteCustomTheme', async ({ themeId }: { themeId: string }, ack?: AppearanceAck) => {
    const admin = findSocketUser(socket.id);
    if (!admin || (!isSupremeHassan(admin) && !hasPermission(admin.role, 'canChangeGlobalTheme'))) {
      const msg = 'حذف قوالب الألوان المخصصة محصور بالرتب المصرح لها.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const globalAppearance = deps.getGlobalAppearance();
    if (!Array.isArray(globalAppearance.customThemes)) {
      ack?.({ ok: false, error: 'لا توجد قوالب مخصصة.' });
      return;
    }
    globalAppearance.customThemes = globalAppearance.customThemes.filter((t) => t.id !== themeId);
    if (globalAppearance.theme === themeId) {
      globalAppearance.theme = 'pearl-gray-calm';
    }
    try {
      await saveGlobalAppearance();
    } catch {
      ack?.({ ok: false, error: 'تعذر حفظ حذف القالب.' });
      return;
    }
    io.emit('globalAppearanceUpdated', globalAppearance);
    socket.emit('systemAlert', 'تم حذف القالب المخصص بنجاح.');
    ack?.({ ok: true });
  });

  // User Style Updates
  socket.on('updateUserStyle', ({
    nameColor,
    textColor,
    statusColor,
    nameGradient,
    profileBg,
    silent
  }: {
    nameColor?: string;
    textColor?: string;
    statusColor?: string;
    nameGradient?: string;
    profileBg?: string;
    silent?: boolean;
  }, ack?: AppearanceAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      ack?.({ ok: false, error: 'الجلسة غير متصلة.' });
      return;
    }
    if (
      profileBg !== undefined &&
      !isSupremeHassan(user) &&
      user.role !== 'admin' &&
      getRoleLevel(user.role) < getRoleLevel('admin') &&
      !hasPermission(user.role, 'canUseMemberBg')
    ) {
      const msg = 'ليس لديك صلاحية استخدام أو تغيير خلفية العضوية 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const safeNameColor = nameColor !== undefined ? sanitizeCssColor(nameColor) : undefined;
    const safeTextColor = textColor !== undefined ? sanitizeCssColor(textColor) : undefined;
    const safeStatusColor = statusColor !== undefined ? sanitizeCssColor(statusColor) : undefined;
    const safeNameGradient = nameGradient !== undefined ? sanitizeCssValue(nameGradient) : undefined;
    const safeProfileBg =
      profileBg !== undefined
        ? !profileBg
          ? ''
          : profileBg.startsWith('bg:')
            ? sanitizeCssValue(profileBg)
            : sanitizeUrl(profileBg)
        : undefined;

    if (safeNameColor !== undefined) user.nameColor = safeNameColor || undefined;
    if (safeTextColor !== undefined) user.textColor = safeTextColor || undefined;
    if (safeStatusColor !== undefined) user.statusColor = safeStatusColor || undefined;
    if (safeNameGradient !== undefined) user.nameGradient = safeNameGradient || undefined;
    if (safeProfileBg !== undefined) {
      user.profileBg = safeProfileBg || undefined;
      user.memberBg = safeProfileBg || undefined;
    }

    const regStyleFound = getRegisteredMember(user.username);
    if (regStyleFound) {
      if (safeNameColor !== undefined) regStyleFound.member.nameColor = safeNameColor || undefined;
      if (safeTextColor !== undefined) regStyleFound.member.textColor = safeTextColor || undefined;
      if (safeStatusColor !== undefined) regStyleFound.member.statusColor = safeStatusColor || undefined;
      if (safeNameGradient !== undefined) regStyleFound.member.nameGradient = safeNameGradient || undefined;
      if (safeProfileBg !== undefined) {
        regStyleFound.member.profileBg = safeProfileBg || undefined;
        regStyleFound.member.memberBg = safeProfileBg || undefined;
      }
      saveMembers();
    }

    if (user.sessionToken && activeSessions.has(user.sessionToken)) {
      const sessUser = activeSessions.get(user.sessionToken)!.user;
      if (safeNameColor !== undefined) sessUser.nameColor = user.nameColor;
      if (safeTextColor !== undefined) sessUser.textColor = user.textColor;
      if (safeStatusColor !== undefined) sessUser.statusColor = user.statusColor;
      if (safeNameGradient !== undefined) sessUser.nameGradient = user.nameGradient;
      if (safeProfileBg !== undefined) {
        sessUser.profileBg = user.profileBg;
        sessUser.memberBg = user.memberBg;
      }
      persistActiveSessions();
    }

    io.emit('userStyleUpdated', {
      username: user.username,
      displayName: user.displayName || user.username,
      ...(safeNameColor !== undefined ? { nameColor: user.nameColor ?? '' } : {}),
      ...(safeTextColor !== undefined ? { textColor: user.textColor ?? '' } : {}),
      ...(safeStatusColor !== undefined ? { statusColor: user.statusColor ?? '' } : {}),
      ...(safeNameGradient !== undefined ? { nameGradient: user.nameGradient ?? '' } : {}),
      ...(safeProfileBg !== undefined ? { profileBg: user.profileBg, memberBg: user.memberBg } : {}),
      avatarFrame: user.avatarFrame
    });

    if (safeStatusColor !== undefined || safeNameColor !== undefined || safeNameGradient !== undefined) {
      emitRegisteredMemberDelta('upsert', user.username);
      broadcastRecentLoginsToLobby();
    }
    if (user.room) {
      emitRoomPresenceDelta(user.room, 'update', user);
    }
    emitPresenceDelta('update', user);
    if (!silent) {
      socket.emit('systemAlert', 'تم حفظ وتحديث تنسيق اسمك ولون خطك وحالتك للجميع بنجاح ✨');
    }
    ack?.({ ok: true });
  });

  // Membership Design Updates
  socket.on('updateMembershipDesign', async ({
    avatarFrame,
    memberBg,
    memberBgAspect
  }: {
    avatarFrame?: string;
    memberBg?: string;
    memberBgAspect?: number;
  }, ack?: AppearanceAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      ack?.({ ok: false, error: 'الجلسة غير متصلة.' });
      return;
    }

    const isPrivilegedAdmin = isSupremeHassan(user);

    if (avatarFrame !== undefined && !isPrivilegedAdmin && !hasPermission(user.role, 'canUseAvatarFrame')) {
      const msg = 'ليس لديك صلاحية استخدام أو تغيير إطار الصورة الشخصية 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    if (memberBg !== undefined && !isPrivilegedAdmin && !hasPermission(user.role, 'canUseMemberBg')) {
      const msg = 'ليس لديك صلاحية استخدام أو تغيير خلفية العضوية والبروفايل 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    let nextFrame: string | undefined = user.avatarFrame;
    if (avatarFrame !== undefined) {
      const trimmedFrame = String(avatarFrame || '').trim();
      if (!trimmedFrame) {
        nextFrame = undefined;
      } else if (trimmedFrame.startsWith('frame:')) {
        nextFrame = sanitizeText(trimmedFrame).slice(0, 120);
      } else {
        const persisted = await ensureMediaUrlNotBase64(trimmedFrame);
        if (!persisted) {
          const msg = 'رابط أو ملف إطار الصورة الشخصية غير صالح.';
          socket.emit('systemAlert', msg);
          ack?.({ ok: false, error: msg });
          return;
        }
        nextFrame = persisted;
      }
      user.avatarFrame = nextFrame;
    }

    let nextBg: string | undefined = user.memberBg ?? user.profileBg;
    let nextBgAspect: number | undefined = user.memberBgAspect;
    if (memberBg !== undefined) {
      const trimmedBg = String(memberBg || '').trim();
      if (!trimmedBg) {
        nextBg = undefined;
        nextBgAspect = undefined;
      } else if (trimmedBg.startsWith('bg:')) {
        nextBg = sanitizeText(trimmedBg).slice(0, 120);
        nextBgAspect = sanitizeBgAspect(memberBgAspect) ?? Number((600 / 180).toFixed(4));
      } else {
        const persisted = await ensureMediaUrlNotBase64(trimmedBg);
        if (!persisted) {
          const msg = 'رابط أو ملف خلفية العضوية غير صالح.';
          socket.emit('systemAlert', msg);
          ack?.({ ok: false, error: msg });
          return;
        }
        nextBg = persisted;
        const catalogMatch = membershipDesignCatalog.customBgs.find((cb) => cb.imageUrl === persisted);
        nextBgAspect = sanitizeBgAspect(memberBgAspect) ?? catalogMatch?.aspectRatio;
      }
      user.memberBg = nextBg;
      user.profileBg = nextBg;
      user.memberBgAspect = nextBgAspect;
    }

    const regMember = getRegisteredMember(user.username);
    if (regMember) {
      if (avatarFrame !== undefined) regMember.member.avatarFrame = nextFrame;
      if (memberBg !== undefined) {
        regMember.member.memberBg = nextBg;
        regMember.member.profileBg = nextBg;
        regMember.member.memberBgAspect = nextBgAspect;
      }
      saveMembers();
    }

    if (user.sessionToken && activeSessions.has(user.sessionToken)) {
      const sess = activeSessions.get(user.sessionToken)!;
      if (avatarFrame !== undefined) sess.user.avatarFrame = nextFrame;
      if (memberBg !== undefined) {
        sess.user.memberBg = nextBg;
        sess.user.profileBg = nextBg;
        sess.user.memberBgAspect = nextBgAspect;
      }
      persistActiveSessions();
    }

    io.emit('userStyleUpdated', {
      username: user.username,
      displayName: user.displayName || user.username,
      avatarFrame: user.avatarFrame || '',
      memberBg: user.memberBg || '',
      profileBg: user.profileBg || '',
      memberBgAspect: user.memberBgAspect
    });

    if (user.room) {
      emitRoomPresenceDelta(user.room, 'update', user);
    }
    emitPresenceDelta('update', user);
    emitRegisteredMemberDelta('upsert', user.username);
    socket.emit('profileUpdated', { user: toPublicConnectedUser(user, { includePii: true }) });

    if (avatarFrame !== undefined && memberBg === undefined) {
      socket.emit('systemAlert', nextFrame ? 'تم تطبيق إطار العضوية وتحديثه للجميع ✨' : 'تمت إزالة إطار الصورة الشخصية ✓');
    } else if (memberBg !== undefined && avatarFrame === undefined) {
      socket.emit('systemAlert', nextBg ? 'تم تطبيق خلفية العضوية والبروفايل للجميع 🖼️✨' : 'تمت إزالة خلفية العضوية ✓');
    } else {
      socket.emit('systemAlert', 'تم حفظ تصميم عضويتك ومزامنته للجميع بنجاح ✨');
    }
    ack?.({ ok: true });
  });

  // Membership Design Shared Catalog
  socket.on('getMembershipDesignCatalog', () => {
    socket.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
  });

  socket.on('addCatalogFrame', async ({
    name,
    imageUrl,
    applyToSelf
  }: {
    name?: string;
    imageUrl: string;
    applyToSelf?: boolean;
  }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      const msg = 'يجب تسجيل الدخول بحساب مسجل لإضافة الإطارات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية رفع إطارات للمكتبة العامة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const rawUrl = String(imageUrl || '').trim();
    const persistedUrl = await ensureMediaUrlNotBase64(rawUrl);
    if (!persistedUrl) {
      const msg = 'تعذر حفظ صورة الإطار — تأكد من صيغة الصورة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const cleanName = sanitizeText(name) || `إطار مخصص #${membershipDesignCatalog.customFrames.length + 1}`;
    const newItem: CustomCatalogFrame = {
      id: `custom-frame:${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: cleanName.slice(0, 60),
      imageUrl: persistedUrl,
      animated: /\.gif(\?|$)/i.test(persistedUrl) || /\.webp(\?|$)/i.test(persistedUrl),
      createdBy: actor.username,
      createdAt: Date.now()
    };

    membershipDesignCatalog.customFrames.unshift(newItem);
    try {
      await saveMembershipDesignCatalog();
    } catch {
      membershipDesignCatalog.customFrames.shift();
      const msg = 'تعذر حفظ الإطار في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent('security', `رفع إطار عضوية جديد [${newItem.name}] للمكتبة العامة بواسطة [${actor.username}]`, actor.username);

    if (applyToSelf && (isPrivilegedAdmin || hasPermission(actor.role, 'canUseAvatarFrame'))) {
      actor.avatarFrame = persistedUrl;
      const regMember = getRegisteredMember(actor.username);
      if (regMember) {
        regMember.member.avatarFrame = persistedUrl;
        saveMembers();
      }
      if (actor.sessionToken && activeSessions.has(actor.sessionToken)) {
        activeSessions.get(actor.sessionToken)!.user.avatarFrame = persistedUrl;
        persistActiveSessions();
      }
      io.emit('userStyleUpdated', {
        username: actor.username,
        displayName: actor.displayName || actor.username,
        avatarFrame: persistedUrl
      });
      if (actor.room) emitRoomPresenceDelta(actor.room, 'update', actor);
      emitPresenceDelta('update', actor);
      emitRegisteredMemberDelta('upsert', actor.username);
      socket.emit('profileUpdated', { user: toPublicConnectedUser(actor, { includePii: true }) });
    }

    socket.emit('systemAlert', `تم رفع الإطار "${newItem.name}" وإتاحته لجميع الأعضاء في نافذة تصميم العضوية ✨`);
    ack?.({ ok: true });
  });

  socket.on('addCatalogFramesBatch', async ({
    items,
    applyToSelf
  }: {
    items: Array<{ name?: string; imageUrl: string }>;
    applyToSelf?: boolean;
  }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      const msg = 'يجب تسجيل الدخول بحساب مسجل لإضافة الإطارات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية رفع إطارات للمكتبة العامة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    if (!Array.isArray(items) || items.length === 0) {
      const msg = 'لم يتم تحديد أي إطارات للرفع.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const cappedItems = items.slice(0, 100);
    const createdFrames: CustomCatalogFrame[] = [];
    for (let i = 0; i < cappedItems.length; i++) {
      const entry = cappedItems[i];
      const rawUrl = String(entry?.imageUrl || '').trim();
      const persistedUrl = await ensureMediaUrlNotBase64(rawUrl);
      if (!persistedUrl) continue;
      const cleanName =
        sanitizeText(entry?.name || '') ||
        `إطار مخصص #${membershipDesignCatalog.customFrames.length + createdFrames.length + 1}`;
      createdFrames.push({
        id: `custom-frame:${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`,
        name: cleanName.slice(0, 60),
        imageUrl: persistedUrl,
        animated: /\.gif(\?|$)/i.test(persistedUrl) || /\.webp(\?|$)/i.test(persistedUrl),
        createdBy: actor.username,
        createdAt: Date.now() + i
      });
    }

    if (createdFrames.length === 0) {
      const msg = 'تعذر حفظ صور الإطارات — تأكد من صيغ الصور.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    for (let i = createdFrames.length - 1; i >= 0; i--) {
      membershipDesignCatalog.customFrames.unshift(createdFrames[i]);
    }
    try {
      await saveMembershipDesignCatalog();
    } catch {
      membershipDesignCatalog.customFrames.splice(0, createdFrames.length);
      const msg = 'تعذر حفظ الإطارات في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent(
      'security',
      `رفع دفعة من (${createdFrames.length}) إطار عضوية للمكتبة العامة بواسطة [${actor.username}]`,
      actor.username
    );

    if (applyToSelf && (isPrivilegedAdmin || hasPermission(actor.role, 'canUseAvatarFrame'))) {
      const firstUrl = createdFrames[0].imageUrl;
      actor.avatarFrame = firstUrl;
      const regMember = getRegisteredMember(actor.username);
      if (regMember) {
        regMember.member.avatarFrame = firstUrl;
        saveMembers();
      }
      if (actor.sessionToken && activeSessions.has(actor.sessionToken)) {
        activeSessions.get(actor.sessionToken)!.user.avatarFrame = firstUrl;
        persistActiveSessions();
      }
      io.emit('userStyleUpdated', {
        username: actor.username,
        displayName: actor.displayName || actor.username,
        avatarFrame: firstUrl
      });
      if (actor.room) emitRoomPresenceDelta(actor.room, 'update', actor);
      emitPresenceDelta('update', actor);
      emitRegisteredMemberDelta('upsert', actor.username);
      socket.emit('profileUpdated', { user: toPublicConnectedUser(actor, { includePii: true }) });
    }

    socket.emit('systemAlert', `تم رفع وإضافة ${createdFrames.length} إطاراً بنجاح وإتاحتها لجميع الأعضاء ✨`);
    ack?.({ ok: true });
  });

  socket.on('addCatalogBg', async ({
    name,
    imageUrl,
    applyToSelf,
    aspectRatio
  }: {
    name?: string;
    imageUrl: string;
    applyToSelf?: boolean;
    aspectRatio?: number;
  }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      const msg = 'يجب تسجيل الدخول بحساب مسجل لإضافة الخلفيات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية رفع خلفيات للمكتبة العامة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const rawUrl = String(imageUrl || '').trim();
    const persistedUrl = await ensureMediaUrlNotBase64(rawUrl);
    if (!persistedUrl) {
      const msg = 'تعذر حفظ صورة الخلفية — تأكد من صيغة الصورة.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const safeAspect = sanitizeBgAspect(aspectRatio);
    const cleanName = sanitizeText(name) || `خلفية مخصصة #${membershipDesignCatalog.customBgs.length + 1}`;
    const newItem: CustomCatalogBg = {
      id: `custom-bg:${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: cleanName.slice(0, 60),
      imageUrl: persistedUrl,
      ...(safeAspect !== undefined ? { aspectRatio: safeAspect } : {}),
      createdBy: actor.username,
      createdAt: Date.now()
    };

    membershipDesignCatalog.customBgs.unshift(newItem);
    try {
      await saveMembershipDesignCatalog();
    } catch {
      membershipDesignCatalog.customBgs.shift();
      const msg = 'تعذر حفظ الخلفية في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent('security', `رفع خلفية عضوية جديدة [${newItem.name}] للمكتبة العامة بواسطة [${actor.username}]`, actor.username);

    if (applyToSelf && (isPrivilegedAdmin || hasPermission(actor.role, 'canUseMemberBg'))) {
      actor.memberBg = persistedUrl;
      actor.profileBg = persistedUrl;
      actor.memberBgAspect = safeAspect;
      const regMember = getRegisteredMember(actor.username);
      if (regMember) {
        regMember.member.memberBg = persistedUrl;
        regMember.member.profileBg = persistedUrl;
        regMember.member.memberBgAspect = safeAspect;
        saveMembers();
      }
      if (actor.sessionToken && activeSessions.has(actor.sessionToken)) {
        const sess = activeSessions.get(actor.sessionToken)!;
        sess.user.memberBg = persistedUrl;
        sess.user.profileBg = persistedUrl;
        sess.user.memberBgAspect = safeAspect;
        persistActiveSessions();
      }
      io.emit('userStyleUpdated', {
        username: actor.username,
        displayName: actor.displayName || actor.username,
        memberBg: persistedUrl,
        profileBg: persistedUrl,
        memberBgAspect: safeAspect
      });
      if (actor.room) emitRoomPresenceDelta(actor.room, 'update', actor);
      emitPresenceDelta('update', actor);
      emitRegisteredMemberDelta('upsert', actor.username);
      socket.emit('profileUpdated', { user: toPublicConnectedUser(actor, { includePii: true }) });
    }

    socket.emit('systemAlert', `تم رفع الخلفية "${newItem.name}" وإتاحتها لجميع الأعضاء في نافذة تصميم العضوية 🖼️✨`);
    ack?.({ ok: true });
  });

  socket.on('addCatalogBgsBatch', async ({
    items,
    applyToSelf
  }: {
    items: Array<{ name?: string; imageUrl: string; aspectRatio?: number }>;
    applyToSelf?: boolean;
  }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      const msg = 'يجب تسجيل الدخول بحساب مسجل لإضافة الخلفيات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية رفع خلفيات للمكتبة العامة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }
    if (!Array.isArray(items) || items.length === 0) {
      const msg = 'لم يتم تحديد أي خلفيات للرفع.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const cappedItems = items.slice(0, 100);
    const createdBgs: CustomCatalogBg[] = [];
    for (let i = 0; i < cappedItems.length; i++) {
      const entry = cappedItems[i];
      const rawUrl = String(entry?.imageUrl || '').trim();
      const persistedUrl = await ensureMediaUrlNotBase64(rawUrl);
      if (!persistedUrl) continue;
      const safeAspect = sanitizeBgAspect(entry?.aspectRatio);
      const cleanName =
        sanitizeText(entry?.name || '') ||
        `خلفية مخصصة #${membershipDesignCatalog.customBgs.length + createdBgs.length + 1}`;
      createdBgs.push({
        id: `custom-bg:${Date.now()}-${i}-${Math.random().toString(36).substring(2, 6)}`,
        name: cleanName.slice(0, 60),
        imageUrl: persistedUrl,
        ...(safeAspect !== undefined ? { aspectRatio: safeAspect } : {}),
        createdBy: actor.username,
        createdAt: Date.now() + i
      });
    }

    if (createdBgs.length === 0) {
      const msg = 'تعذر حفظ صور الخلفيات — تأكد من صيغ الصور.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    for (let i = createdBgs.length - 1; i >= 0; i--) {
      membershipDesignCatalog.customBgs.unshift(createdBgs[i]);
    }
    try {
      await saveMembershipDesignCatalog();
    } catch {
      membershipDesignCatalog.customBgs.splice(0, createdBgs.length);
      const msg = 'تعذر حفظ الخلفيات في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent(
      'security',
      `رفع دفعة من (${createdBgs.length}) خلفية عضوية للمكتبة العامة بواسطة [${actor.username}]`,
      actor.username
    );

    if (applyToSelf && (isPrivilegedAdmin || hasPermission(actor.role, 'canUseMemberBg'))) {
      const firstBg = createdBgs[0];
      actor.memberBg = firstBg.imageUrl;
      actor.profileBg = firstBg.imageUrl;
      actor.memberBgAspect = firstBg.aspectRatio;
      const regMember = getRegisteredMember(actor.username);
      if (regMember) {
        regMember.member.memberBg = firstBg.imageUrl;
        regMember.member.profileBg = firstBg.imageUrl;
        regMember.member.memberBgAspect = firstBg.aspectRatio;
        saveMembers();
      }
      if (actor.sessionToken && activeSessions.has(actor.sessionToken)) {
        const sess = activeSessions.get(actor.sessionToken)!;
        sess.user.memberBg = firstBg.imageUrl;
        sess.user.profileBg = firstBg.imageUrl;
        sess.user.memberBgAspect = firstBg.aspectRatio;
        persistActiveSessions();
      }
      io.emit('userStyleUpdated', {
        username: actor.username,
        displayName: actor.displayName || actor.username,
        memberBg: firstBg.imageUrl,
        profileBg: firstBg.imageUrl,
        memberBgAspect: firstBg.aspectRatio
      });
      if (actor.room) emitRoomPresenceDelta(actor.room, 'update', actor);
      emitPresenceDelta('update', actor);
      emitRegisteredMemberDelta('upsert', actor.username);
      socket.emit('profileUpdated', { user: toPublicConnectedUser(actor, { includePii: true }) });
    }

    socket.emit('systemAlert', `تم رفع وإضافة ${createdBgs.length} خلفية بنجاح وإتاحتها لجميع الأعضاء 🖼️✨`);
    ack?.({ ok: true });
  });

  socket.on('deleteCatalogFrame', async ({ id }: { id: string }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      ack?.({ ok: false, error: 'يجب تسجيل الدخول أولاً.' });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية حذف الإطارات من المكتبة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const cleanId = String(id || '').trim();
    if (!cleanId) {
      ack?.({ ok: false, error: 'معرف الإطار مطلوب.' });
      return;
    }

    const customMatch = membershipDesignCatalog.customFrames.find((f) => f.id === cleanId || f.imageUrl === cleanId);
    const valuesToClear = new Set<string>([cleanId]);
    let changed = false;

    if (customMatch) {
      valuesToClear.add(customMatch.id);
      valuesToClear.add(customMatch.imageUrl);
      membershipDesignCatalog.customFrames = membershipDesignCatalog.customFrames.filter((f) => f.id !== customMatch.id);
      changed = true;
    } else if (cleanId.startsWith('frame:') && !membershipDesignCatalog.deletedPresetFrameIds.includes(cleanId)) {
      membershipDesignCatalog.deletedPresetFrameIds.push(cleanId);
      changed = true;
    }

    if (!changed) {
      ack?.({ ok: false, error: 'الإطار غير موجود.' });
      return;
    }

    try {
      await saveMembershipDesignCatalog();
    } catch {
      const msg = 'تعذر حفظ حذف الإطار في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    let membersDirty = false;
    let sessionsDirty = false;
    const affectedRooms = new Set<string>();
    const clearedUsernames = new Set<string>();

    users.forEach((u) => {
      if (u.avatarFrame && valuesToClear.has(u.avatarFrame)) {
        u.avatarFrame = undefined;
        if (u.room) affectedRooms.add(u.room);
        clearedUsernames.add(u.username.toLowerCase());
        io.emit('userStyleUpdated', {
          username: u.username,
          displayName: u.displayName || u.username,
          avatarFrame: ''
        });
      }
    });

    Object.entries(registeredMembers).forEach(([memberKey, reg]) => {
      if (reg?.avatarFrame && valuesToClear.has(reg.avatarFrame)) {
        reg.avatarFrame = undefined;
        membersDirty = true;
        const uname = reg.originalUsername || memberKey;
        if (!clearedUsernames.has(uname.toLowerCase()) && !clearedUsernames.has(memberKey.toLowerCase())) {
          io.emit('userStyleUpdated', {
            username: uname,
            displayName: reg.displayName || uname,
            avatarFrame: ''
          });
        }
      }
    });

    activeSessions.forEach((sess) => {
      if (sess?.user?.avatarFrame && valuesToClear.has(sess.user.avatarFrame)) {
        sess.user.avatarFrame = undefined;
        sessionsDirty = true;
      }
    });

    if (membersDirty) saveMembers();
    if (sessionsDirty) persistActiveSessions();
    const affectedLive = users.filter((u) => clearedUsernames.has(u.username.toLowerCase()));
    if (affectedLive.length > 0 && affectedLive.length <= 25) {
      for (const u of affectedLive) {
        if (u.room) emitRoomPresenceDelta(u.room, 'update', u);
        emitPresenceDelta('update', u);
      }
    } else if (affectedRooms.size > 0 || membersDirty) {
      affectedRooms.forEach((roomName) => broadcastRoomUsers(roomName));
      broadcastAllUsers();
    }
    if (membersDirty) {
      const clearedKeys = Object.entries(registeredMembers)
        .filter(([, r]) => r && (clearedUsernames.has((r.originalUsername || '').toLowerCase()) || false))
        .map(([k]) => k);
      if (clearedKeys.length > 0 && clearedKeys.length <= 25) {
        clearedKeys.forEach((k) => emitRegisteredMemberDelta('upsert', k));
      } else {
        broadcastAllRegisteredMembers();
      }
    }

    if (customMatch) {
      unlinkCatalogUploadIfUnused(customMatch.imageUrl);
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent('security', `حذف إطار عضوية [${customMatch?.name || cleanId}] بواسطة [${actor.username}]`, actor.username);
    socket.emit('systemAlert', 'تم حذف الإطار بنجاح 🗑️');
    ack?.({ ok: true });
  });

  socket.on('deleteCatalogBg', async ({ id }: { id: string }, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      ack?.({ ok: false, error: 'يجب تسجيل الدخول أولاً.' });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية حذف الخلفيات من المكتبة 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    const cleanId = String(id || '').trim();
    if (!cleanId) {
      ack?.({ ok: false, error: 'معرف الخلفية مطلوب.' });
      return;
    }

    const customMatch = membershipDesignCatalog.customBgs.find((b) => b.id === cleanId || b.imageUrl === cleanId);
    const valuesToClear = new Set<string>([cleanId]);
    let changed = false;

    if (customMatch) {
      valuesToClear.add(customMatch.id);
      valuesToClear.add(customMatch.imageUrl);
      membershipDesignCatalog.customBgs = membershipDesignCatalog.customBgs.filter((b) => b.id !== customMatch.id);
      changed = true;
    } else if (cleanId.startsWith('bg:') && !membershipDesignCatalog.deletedPresetBgIds.includes(cleanId)) {
      membershipDesignCatalog.deletedPresetBgIds.push(cleanId);
      changed = true;
    }

    if (!changed) {
      ack?.({ ok: false, error: 'الخلفية غير موجودة.' });
      return;
    }

    try {
      await saveMembershipDesignCatalog();
    } catch {
      const msg = 'تعذر حفظ حذف الخلفية في قاعدة البيانات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    let membersDirty = false;
    let sessionsDirty = false;
    const affectedRooms = new Set<string>();
    const clearedUsernames = new Set<string>();

    users.forEach((u) => {
      const current = u.memberBg || u.profileBg;
      if (current && valuesToClear.has(current)) {
        u.memberBg = undefined;
        u.profileBg = undefined;
        u.memberBgAspect = undefined;
        if (u.room) affectedRooms.add(u.room);
        clearedUsernames.add(u.username.toLowerCase());
        io.emit('userStyleUpdated', {
          username: u.username,
          displayName: u.displayName || u.username,
          memberBg: '',
          profileBg: ''
        });
      }
    });

    Object.entries(registeredMembers).forEach(([memberKey, reg]) => {
      const current = reg?.memberBg || reg?.profileBg;
      if (current && valuesToClear.has(current)) {
        reg.memberBg = undefined;
        reg.profileBg = undefined;
        reg.memberBgAspect = undefined;
        membersDirty = true;
        const uname = reg.originalUsername || memberKey;
        if (!clearedUsernames.has(uname.toLowerCase()) && !clearedUsernames.has(memberKey.toLowerCase())) {
          io.emit('userStyleUpdated', {
            username: uname,
            displayName: reg.displayName || uname,
            memberBg: '',
            profileBg: ''
          });
        }
      }
    });

    activeSessions.forEach((sess) => {
      const current = sess?.user?.memberBg || sess?.user?.profileBg;
      if (current && valuesToClear.has(current)) {
        sess.user.memberBg = undefined;
        sess.user.profileBg = undefined;
        sess.user.memberBgAspect = undefined;
        sessionsDirty = true;
      }
    });

    if (membersDirty) saveMembers();
    if (sessionsDirty) persistActiveSessions();
    const affectedLive = users.filter((u) => clearedUsernames.has(u.username.toLowerCase()));
    if (affectedLive.length > 0 && affectedLive.length <= 25) {
      for (const u of affectedLive) {
        if (u.room) emitRoomPresenceDelta(u.room, 'update', u);
        emitPresenceDelta('update', u);
      }
    } else if (affectedRooms.size > 0 || membersDirty) {
      affectedRooms.forEach((roomName) => broadcastRoomUsers(roomName));
      broadcastAllUsers();
    }
    if (membersDirty) {
      const clearedKeys = Object.entries(registeredMembers)
        .filter(([, r]) => r && (clearedUsernames.has((r.originalUsername || '').toLowerCase()) || false))
        .map(([k]) => k);
      if (clearedKeys.length > 0 && clearedKeys.length <= 25) {
        clearedKeys.forEach((k) => emitRegisteredMemberDelta('upsert', k));
      } else {
        broadcastAllRegisteredMembers();
      }
    }

    if (customMatch) {
      unlinkCatalogUploadIfUnused(customMatch.imageUrl);
    }

    io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
    logMonitorEvent('security', `حذف خلفية عضوية [${customMatch?.name || cleanId}] بواسطة [${actor.username}]`, actor.username);
    socket.emit('systemAlert', 'تم حذف الخلفية بنجاح 🗑️');
    ack?.({ ok: true });
  });

  socket.on('restoreDefaultCatalogPresets', async ({ kind }: { kind?: 'frames' | 'bgs' | 'all' } = {}, ack?: AppearanceAck) => {
    const actor = users.find((u) => u.id === socket.id);
    if (!actor || actor.role === 'guest') {
      ack?.({ ok: false, error: 'يجب تسجيل الدخول أولاً.' });
      return;
    }
    const isPrivilegedAdmin = isSupremeHassan(actor);
    if (!isPrivilegedAdmin && !hasPermission(actor.role, 'canManageMembershipCatalog')) {
      const msg = 'ليس لديك صلاحية استعادة الإطارات والخلفيات الافتراضية 🔒';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
      return;
    }

    if (kind === 'frames' || !kind || kind === 'all') {
      membershipDesignCatalog.deletedPresetFrameIds = [];
    }
    if (kind === 'bgs' || !kind || kind === 'all') {
      membershipDesignCatalog.deletedPresetBgIds = [];
    }

    try {
      await saveMembershipDesignCatalog();
      io.emit('membershipDesignCatalogUpdated', membershipDesignCatalog);
      socket.emit('systemAlert', 'تمت استعادة العناصر الافتراضية بنجاح ✨');
      ack?.({ ok: true });
    } catch {
      const msg = 'تعذر حفظ التغييرات.';
      socket.emit('systemAlert', msg);
      ack?.({ ok: false, error: msg });
    }
  });

  // Personal User Appearance Preferences
  socket.on('updateUserPreferences', ({
    theme,
    fontFamily,
    fontWeight,
    wallpaper,
    bubbleStyle,
    fontSize,
    uiScalePercent,
    nameColor,
    textColor,
    statusColor,
    nameGradient,
    batterySaver,
    entranceEffectEnabled,
    liveGiftOverlayEnabled,
    pmPrivacyMode,
    hideTypingAndRead,
    pmPinnedUsers,
    pmMutedUsers,
    pmArchivedUsers,
    silent
  }: {
    theme?: string;
    fontFamily?: string;
    fontWeight?: string;
    wallpaper?: string;
    bubbleStyle?: string;
    fontSize?: string;
    uiScalePercent?: number;
    nameColor?: string;
    textColor?: string;
    statusColor?: string;
    nameGradient?: string;
    batterySaver?: boolean;
    entranceEffectEnabled?: boolean;
    liveGiftOverlayEnabled?: boolean;
    pmPrivacyMode?: 'all' | 'friends' | 'none';
    hideTypingAndRead?: boolean;
    pmPinnedUsers?: string[];
    pmMutedUsers?: string[];
    pmArchivedUsers?: string[];
    silent?: boolean;
  }, ack?: AppearanceAck) => {
    const user = users.find((u) => u.id === socket.id);
    if (!user) {
      ack?.({ ok: false, error: 'الجلسة غير متصلة.' });
      return;
    }

    const sanitizeUniqueStringList = (rawList: unknown, maxItems = 200): string[] | undefined => {
      if (!Array.isArray(rawList)) return undefined;
      const seen = new Set<string>();
      const out: string[] = [];
      for (const entry of rawList) {
        if (typeof entry !== 'string') continue;
        const clean = sanitizeText(entry).trim().slice(0, 64);
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(clean);
        if (out.length >= maxItems) break;
      }
      return out;
    };

    const cleanFontSize = typeof fontSize === 'string' && /^[a-zA-Z0-9_-]{1,20}$/.test(fontSize.trim()) ? fontSize.trim() : undefined;
    const allowedFontWeights = ['default', 'thin', 'normal', 'bold', 'black'] as const;
    const cleanFontWeight =
      typeof fontWeight === 'string' && (allowedFontWeights as readonly string[]).includes(fontWeight.trim())
        ? fontWeight.trim()
        : undefined;
    const rawScale = typeof uiScalePercent === 'number' ? uiScalePercent : typeof uiScalePercent === 'string' ? Number(uiScalePercent) : NaN;
    const cleanUiScalePercent = Number.isFinite(rawScale) ? Math.max(1, Math.min(100, Math.round(rawScale))) : undefined;
    const safeNameColor = nameColor !== undefined ? sanitizeCssColor(nameColor) : undefined;
    const safeTextColor = textColor !== undefined ? sanitizeCssColor(textColor) : undefined;
    const safeStatusColor = statusColor !== undefined ? sanitizeCssColor(statusColor) : undefined;
    const safeNameGradient = nameGradient !== undefined ? sanitizeCssValue(nameGradient) : undefined;
    const cleanTheme = typeof theme === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(theme.trim()) ? theme.trim() : undefined;
    const cleanFontFamily = typeof fontFamily === 'string' ? sanitizeCssValue(fontFamily)?.slice(0, 64) : undefined;
    const cleanWallpaper =
      typeof wallpaper === 'string'
        ? wallpaper.trim().startsWith('http') || wallpaper.trim().startsWith('/') || wallpaper.trim().startsWith('data:')
          ? sanitizeUrl(wallpaper)
          : sanitizeCssValue(wallpaper)
        : undefined;
    const cleanBubbleStyle = typeof bubbleStyle === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(bubbleStyle.trim()) ? bubbleStyle.trim() : undefined;
    const cleanPmPinnedUsers = sanitizeUniqueStringList(pmPinnedUsers);
    const cleanPmMutedUsers = sanitizeUniqueStringList(pmMutedUsers);
    const cleanPmArchivedUsers = sanitizeUniqueStringList(pmArchivedUsers);

    if (cleanTheme) user.theme = cleanTheme;
    if (cleanFontFamily) user.fontFamily = cleanFontFamily;
    if (cleanFontWeight) user.fontWeight = cleanFontWeight;
    if (cleanWallpaper !== undefined) user.wallpaper = cleanWallpaper || undefined;
    if (cleanBubbleStyle) user.bubbleStyle = cleanBubbleStyle;
    if (cleanFontSize) user.fontSize = cleanFontSize;
    if (cleanUiScalePercent !== undefined) user.uiScalePercent = cleanUiScalePercent;
    if (safeNameColor !== undefined) user.nameColor = safeNameColor || undefined;
    if (safeTextColor !== undefined) user.textColor = safeTextColor || undefined;
    if (safeStatusColor !== undefined) user.statusColor = safeStatusColor || undefined;
    if (safeNameGradient !== undefined) user.nameGradient = safeNameGradient || undefined;
    if (typeof batterySaver === 'boolean') user.batterySaver = batterySaver;
    if (typeof entranceEffectEnabled === 'boolean') user.entranceEffectEnabled = entranceEffectEnabled;
    if (typeof liveGiftOverlayEnabled === 'boolean') user.liveGiftOverlayEnabled = liveGiftOverlayEnabled;
    if (pmPrivacyMode && (pmPrivacyMode === 'all' || pmPrivacyMode === 'friends' || pmPrivacyMode === 'none')) {
      user.pmPrivacyMode = pmPrivacyMode;
      user.isPmDisabled = pmPrivacyMode === 'none';
    }
    if (typeof hideTypingAndRead === 'boolean') user.hideTypingAndRead = hideTypingAndRead;

    const regPrefFound = getRegisteredMember(user.username);
    if (regPrefFound) {
      if (cleanTheme) regPrefFound.member.theme = cleanTheme;
      if (cleanFontFamily) regPrefFound.member.fontFamily = cleanFontFamily;
      if (cleanFontWeight) regPrefFound.member.fontWeight = cleanFontWeight;
      if (cleanWallpaper !== undefined) regPrefFound.member.wallpaper = cleanWallpaper || undefined;
      if (cleanBubbleStyle) regPrefFound.member.bubbleStyle = cleanBubbleStyle;
      if (cleanFontSize) regPrefFound.member.fontSize = cleanFontSize;
      if (cleanUiScalePercent !== undefined) regPrefFound.member.uiScalePercent = cleanUiScalePercent;
      if (safeNameColor !== undefined) regPrefFound.member.nameColor = safeNameColor || undefined;
      if (safeTextColor !== undefined) regPrefFound.member.textColor = safeTextColor || undefined;
      if (safeStatusColor !== undefined) regPrefFound.member.statusColor = safeStatusColor || undefined;
      if (safeNameGradient !== undefined) regPrefFound.member.nameGradient = safeNameGradient || undefined;
      if (typeof batterySaver === 'boolean') regPrefFound.member.batterySaver = batterySaver;
      if (typeof entranceEffectEnabled === 'boolean') regPrefFound.member.entranceEffectEnabled = entranceEffectEnabled;
      if (typeof liveGiftOverlayEnabled === 'boolean') regPrefFound.member.liveGiftOverlayEnabled = liveGiftOverlayEnabled;
      if (pmPrivacyMode && (pmPrivacyMode === 'all' || pmPrivacyMode === 'friends' || pmPrivacyMode === 'none')) {
        regPrefFound.member.pmPrivacyMode = pmPrivacyMode;
        regPrefFound.member.isPmDisabled = pmPrivacyMode === 'none';
      }
      if (typeof hideTypingAndRead === 'boolean') regPrefFound.member.hideTypingAndRead = hideTypingAndRead;
      if (cleanPmPinnedUsers !== undefined) regPrefFound.member.pmPinnedUsers = cleanPmPinnedUsers;
      if (cleanPmMutedUsers !== undefined) regPrefFound.member.pmMutedUsers = cleanPmMutedUsers;
      if (cleanPmArchivedUsers !== undefined) regPrefFound.member.pmArchivedUsers = cleanPmArchivedUsers;
      saveMembers();

      if (cleanPmPinnedUsers !== undefined || cleanPmMutedUsers !== undefined || cleanPmArchivedUsers !== undefined) {
        const lowerSelf = user.username.toLowerCase();
        for (const u of users) {
          if (u.id !== socket.id && u.username.toLowerCase() === lowerSelf) {
            io.to(u.id).emit('userMemberDataSync', {
              ...(cleanPmPinnedUsers !== undefined ? { pmPinnedUsers: cleanPmPinnedUsers } : {}),
              ...(cleanPmMutedUsers !== undefined ? { pmMutedUsers: cleanPmMutedUsers } : {}),
              ...(cleanPmArchivedUsers !== undefined ? { pmArchivedUsers: cleanPmArchivedUsers } : {})
            });
          }
        }
      }
    }

    const sessionToken = user.sessionToken;
    if (sessionToken && activeSessions.has(sessionToken)) {
      const sess = activeSessions.get(sessionToken)!;
      if (cleanTheme) sess.user.theme = cleanTheme;
      if (cleanFontFamily) sess.user.fontFamily = cleanFontFamily;
      if (cleanFontWeight) sess.user.fontWeight = cleanFontWeight;
      if (cleanWallpaper !== undefined) sess.user.wallpaper = cleanWallpaper || undefined;
      if (cleanBubbleStyle) sess.user.bubbleStyle = cleanBubbleStyle;
      if (cleanFontSize) sess.user.fontSize = cleanFontSize;
      if (cleanUiScalePercent !== undefined) sess.user.uiScalePercent = cleanUiScalePercent;
      if (safeNameColor !== undefined) sess.user.nameColor = safeNameColor || undefined;
      if (safeTextColor !== undefined) sess.user.textColor = safeTextColor || undefined;
      if (safeStatusColor !== undefined) sess.user.statusColor = safeStatusColor || undefined;
      if (safeNameGradient !== undefined) sess.user.nameGradient = safeNameGradient || undefined;
      if (typeof batterySaver === 'boolean') sess.user.batterySaver = batterySaver;
      if (typeof entranceEffectEnabled === 'boolean') sess.user.entranceEffectEnabled = entranceEffectEnabled;
      if (typeof liveGiftOverlayEnabled === 'boolean') sess.user.liveGiftOverlayEnabled = liveGiftOverlayEnabled;
      if (pmPrivacyMode && (pmPrivacyMode === 'all' || pmPrivacyMode === 'friends' || pmPrivacyMode === 'none')) {
        sess.user.pmPrivacyMode = pmPrivacyMode;
        sess.user.isPmDisabled = pmPrivacyMode === 'none';
      }
      if (typeof hideTypingAndRead === 'boolean') sess.user.hideTypingAndRead = hideTypingAndRead;
      persistActiveSessions();
    }

    socket.emit('preferencesSaved', {
      theme: cleanTheme,
      fontFamily: cleanFontFamily,
      fontWeight: cleanFontWeight,
      wallpaper: cleanWallpaper,
      bubbleStyle: cleanBubbleStyle,
      fontSize: cleanFontSize,
      uiScalePercent: cleanUiScalePercent,
      nameColor: safeNameColor,
      textColor: safeTextColor,
      statusColor: safeStatusColor,
      nameGradient: safeNameGradient,
      batterySaver: typeof batterySaver === 'boolean' ? batterySaver : undefined,
      entranceEffectEnabled: typeof entranceEffectEnabled === 'boolean' ? entranceEffectEnabled : undefined,
      liveGiftOverlayEnabled: typeof liveGiftOverlayEnabled === 'boolean' ? liveGiftOverlayEnabled : undefined,
      pmPrivacyMode: pmPrivacyMode && ['all', 'friends', 'none'].includes(pmPrivacyMode) ? pmPrivacyMode : undefined,
      hideTypingAndRead: typeof hideTypingAndRead === 'boolean' ? hideTypingAndRead : undefined,
      pmPinnedUsers: cleanPmPinnedUsers,
      pmMutedUsers: cleanPmMutedUsers,
      pmArchivedUsers: cleanPmArchivedUsers,
      silent: Boolean(silent)
    });
    ack?.({ ok: true });
  });
}
