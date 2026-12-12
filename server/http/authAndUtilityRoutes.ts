import express, { type Express } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import type { SharedClusterStore } from '../cluster/sharedClusterStore.ts';
import type { DataManager } from '../data/dataAdapter.ts';
import type { StorageManager } from '../storage/storageAdapter.ts';
import { extractSessionAuthFromRequest, getRequestClientIp } from './authCookieHelpers.ts';
import {
  getVapidPublicKey,
  registerUserPushSubscription,
  unregisterUserPushSubscription
} from '../push/webPushService.ts';
import { createLiveKitRoomToken, getSfuCapabilities } from '../audio/sfuAdapter.ts';
import { consumeAiQuota, translateMessageText } from '../../botAi.ts';

export interface AuthRouteUserSession {
  sessionToken: string;
  user: {
    username: string;
    displayName?: string;
    role: string;
    room?: string;
    micSlot?: number | null;
    isVoice?: boolean;
    isJailed?: boolean;
  };
  isExplicitlyLoggedOut?: boolean;
  tokenVersion?: number;
}

export interface AuthMemberRecord {
  password: string;
  role: string;
  flag?: string;
  statusQuote?: string;
  avatarUrl?: string;
  likes?: number;
  points?: number;
  honorBadge?: string;
  nameBannerUrl?: string;
  giftBadges?: unknown[];
  tokenVersion?: number;
  securityQuestion?: string;
  securityAnswerHash?: string;
}

export interface AuthAndUtilityRoutesDeps {
  getIo: () => SocketIOServer;
  dataManager: DataManager;
  storageManager: StorageManager;
  clusterStore: SharedClusterStore;
  getPendingCookieGrants: () => Map<string, { sessionToken: string; username: string; expiresAt: number }>;
  getRegisteredMembers: () => Record<string, AuthMemberRecord>;
  getRegisteredMember: (username?: string) => { key: string; member: AuthMemberRecord } | null;
  getConnectedUsers: () => Array<{ id: string; username: string }>;
  getAdminPanelUsers: () => Map<string, { username?: string }>;
  resolveVerifiedHttpSession: (token: string, expectedUsername?: string, expectedCookieUserId?: string) => AuthRouteUserSession | null;
  resolveVerifiedHttpSessionClusterAware?: (
    token: string,
    expectedUsername?: string,
    expectedCookieUserId?: string
  ) => Promise<AuthRouteUserSession | null>;
  isValidSameOriginMutation: (req: express.Request) => boolean;
  setAuthCookies: (req: express.Request, res: express.Response, sessionToken: string, username: string) => void;
  clearAuthCookies: (req: express.Request, res: express.Response) => void;
  getOpaqueUserId: (username: string) => string;
  isStaffUser: (user?: { role?: string } | null) => boolean;
  isAdminClaimRequired: () => boolean;
  hashPassword: (plain: string) => string;
  verifyPassword: (plain: string, hash: string) => boolean;
  saveMembers: () => void;
  revokeUserSessionTokens: (options: {
    sessionToken?: string;
    username?: string;
    bumpVersion?: boolean;
    excludeToken?: string;
    skipClusterBroadcast?: boolean;
  }) => void;
  forceDisconnectUserSessions: (options: {
    username?: string;
    sessionToken?: string;
    excludeToken?: string;
    excludeSocketId?: string;
    event?: 'kickedByAdmin' | 'sessionRestoreFailed' | 'forceLogout';
    reason?: string;
    by?: string;
    bumpVersion?: boolean;
    skipBroadcastSessions?: boolean;
  }) => number;
  broadcastActiveSessionsUpdate: (affectedUsername?: string) => void;
  sanitizeText: (str?: string | null) => string;
  verifySignedSessionTokenPayload?: (token: string, expectedUsername?: string) => boolean;
  isUserBanned?: (username: string, role?: string) => boolean;
}

export function registerAuthAndUtilityRoutes(app: Express, deps: AuthAndUtilityRoutesDeps): void {
  const resolveSessionClusterAware = async (
    token: string,
    expectedUsername?: string,
    expectedCookieUserId?: string
  ): Promise<AuthRouteUserSession | null> => {
    if (deps.resolveVerifiedHttpSessionClusterAware) {
      return deps.resolveVerifiedHttpSessionClusterAware(token, expectedUsername, expectedCookieUserId);
    }
    const local = deps.resolveVerifiedHttpSession(token, expectedUsername, expectedCookieUserId);
    if (local) return local;
    if (token && deps.clusterStore.getStatus().clusterMode === 'redis') {
      const remote = await deps.clusterStore.getClusterSession<AuthRouteUserSession>(token);
      if (remote && !remote.isExplicitlyLoggedOut && remote.user?.username) {
        if (expectedUsername && remote.user.username.toLowerCase() !== expectedUsername.trim().toLowerCase()) {
          return null;
        }
        if (expectedCookieUserId && deps.getOpaqueUserId(remote.user.username) !== expectedCookieUserId) {
          return null;
        }
        if (deps.verifySignedSessionTokenPayload && !deps.verifySignedSessionTokenPayload(token, remote.user.username)) {
          return null;
        }
        const effectiveRole = deps.getRegisteredMember(remote.user.username)?.member.role || remote.user.role;
        if (deps.isUserBanned && deps.isUserBanned(remote.user.username, effectiveRole)) {
          return null;
        }
        return remote;
      }
    }
    return null;
  };

  // Storage & Database Health / Status Endpoint
  app.get('/api/system/storage-status', async (req, res) => {
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = await resolveSessionClusterAware(token, undefined, cookieUserId || undefined);
    const isAuthorizedStaff = Boolean(sess && deps.isStaffUser(sess.user));
    const dataStatus = deps.dataManager.getStatus();

    if (!isAuthorizedStaff) {
      return res.json({
        success: true,
        data: {
          driver: dataStatus.driver,
          isCloudConnected: dataStatus.isCloudConnected
        },
        storage: {
          provider: deps.storageManager.getProviderName(),
          isExternal: deps.storageManager.isExternal()
        }
      });
    }

    return res.json({
      success: true,
      data: dataStatus,
      storage: {
        provider: deps.storageManager.getProviderName(),
        isExternal: deps.storageManager.isExternal(),
        endpoint: deps.storageManager.getConfig().endpoint || 'cloudinary',
        bucket: deps.storageManager.getConfig().bucket || 'cloudinary'
      }
    });
  });

  // Auth Cookie Exchange, Inspection & Logout Endpoints (<1KB HttpOnly + Secure token & userId cookies)
  app.post('/api/auth/session', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const grant = typeof req.body?.grant === 'string' ? req.body.grant.trim() : '';
    if (!grant) {
      return res.status(400).json({ ok: false, error: 'Missing session grant' });
    }
    const pendingCookieGrants = deps.getPendingCookieGrants();
    const entry = pendingCookieGrants.get(grant);
    pendingCookieGrants.delete(grant);
    if (!entry || entry.expiresAt < Date.now()) {
      return res.status(401).json({ ok: false, error: 'Invalid or expired session grant' });
    }
    const sess = await resolveSessionClusterAware(entry.sessionToken, entry.username);
    if (!sess) {
      return res.status(401).json({ ok: false, error: 'Session no longer active' });
    }
    deps.setAuthCookies(req, res, entry.sessionToken, sess.user.username);
    return res.json({ ok: true, userId: deps.getOpaqueUserId(sess.user.username) });
  });

  app.get('/api/auth/session', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    if (!token) {
      return res.status(401).json({ ok: false, authenticated: false });
    }
    const sess = await resolveSessionClusterAware(token, undefined, cookieUserId || undefined);
    if (!sess) {
      return res.status(401).json({ ok: false, authenticated: false });
    }
    return res.json({
      ok: true,
      authenticated: true,
      userId: deps.getOpaqueUserId(sess.user.username),
      username: sess.user.username,
      displayName: sess.user.displayName || sess.user.username,
      role: sess.user.role,
      isStaff: deps.isStaffUser(sess.user)
    });
  });

  app.post('/api/auth/logout', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const bodyObj = req.body && typeof req.body === 'object' ? (req.body as { excludeSocketId?: unknown }) : {};
    const requestedExcludeSocketId =
      typeof bodyObj.excludeSocketId === 'string' && bodyObj.excludeSocketId.trim()
        ? bodyObj.excludeSocketId.trim()
        : undefined;
    const ioInst = deps.getIo();
    const excludedSock = requestedExcludeSocketId ? ioInst?.sockets?.sockets?.get(requestedExcludeSocketId) : undefined;
    const excludeSocketAlive = Boolean(excludedSock?.connected);
    if (excludedSock && excludeSocketAlive) {
      (excludedSock as { __explicitLogoutPending?: boolean }).__explicitLogoutPending = true;
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    if (token) {
      const sess = await resolveSessionClusterAware(token, undefined, cookieUserId || undefined);
      deps.forceDisconnectUserSessions({
        sessionToken: token,
        username: sess?.user?.username,
        excludeSocketId: excludeSocketAlive ? requestedExcludeSocketId : undefined,
        event: 'forceLogout',
        reason: 'تم تسجيل الخروج من هذا الحساب.',
        by: sess?.user?.username || 'النظام',
        bumpVersion: true
      });
    }
    deps.clearAuthCookies(req, res);
    return res.json({ ok: true });
  });

  // Standalone Admin Panel Session Verification Endpoint
  app.get('/api/admin/verify-session', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    if (!token) {
      return res.status(401).json({ ok: false, authorized: false, reason: 'missing_token' });
    }
    const sess = await resolveSessionClusterAware(token, undefined, cookieUserId || undefined);
    if (!sess) {
      return res.status(401).json({ ok: false, authorized: false, reason: 'invalid_session' });
    }
    const authorized = deps.isStaffUser(sess.user);
    if (!authorized) {
      return res.status(403).json({ ok: false, authorized: false, reason: 'insufficient_role' });
    }
    return res.json({
      ok: true,
      authorized: true,
      username: sess.user.username,
      role: sess.user.role
    });
  });

  // First-run Supreme Admin Bootstrap Status & One-Time Claim Endpoints
  app.get('/api/auth/admin-bootstrap-status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, needsAdminSetup: deps.isAdminClaimRequired() });
  });

  app.post('/api/auth/claim-admin', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const reqIp = getRequestClientIp(req);
    if (!(await deps.clusterStore.checkRateLimit('claim-admin', reqIp, 5, 15 * 60_000))) {
      return res.status(429).json({
        ok: false,
        error: 'تم تجاوز عدد محاولات التهيئة المسموح بها، يرجى الانتظار 15 دقيقة.'
      });
    }
    if (!deps.isAdminClaimRequired()) {
      return res.status(403).json({
        ok: false,
        error: 'تم تعيين كلمة مرور الإدارة العليا مسبقاً أو تم ضبطها عبر متغيرات البيئة.'
      });
    }
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (rawPassword.length < 6) {
      return res.status(400).json({
        ok: false,
        error: 'يجب أن تتكون كلمة مرور الإدارة العليا من 6 أحرف أو أرقام على الأقل.'
      });
    }
    if (rawPassword === '123456' || rawPassword === 'password' || rawPassword === 'admin123') {
      return res.status(400).json({
        ok: false,
        error: 'يرجى اختيار كلمة مرور أقوى وغير شائعة لحماية حساب الإدارة العليا.'
      });
    }

    const registeredMembers = deps.getRegisteredMembers();
    if (!registeredMembers['admin']) {
      registeredMembers['admin'] = {
        password: '',
        role: 'hassan',
        flag: '👑',
        statusQuote: 'مدير عام شات حسان برو 🦅',
        avatarUrl: '',
        likes: 10000,
        points: 2000000,
        honorBadge: '👑 المدير التنفيذي',
        nameBannerUrl: '',
        giftBadges: [],
        tokenVersion: 1
      };
    }
    registeredMembers['admin'].role = 'hassan';
    registeredMembers['admin'].password = deps.hashPassword(rawPassword);
    registeredMembers['admin'].tokenVersion = Math.max(1, registeredMembers['admin'].tokenVersion || 1) + 1;
    deps.saveMembers();
    deps.getIo().emit('adminBootstrapStatus', { needsAdminSetup: false });
    return res.json({ ok: true });
  });

  // Web Push (VAPID) Endpoints
  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, publicKey: getVapidPublicKey() });
  });

  app.post('/api/push/subscribe', async (req, res) => {
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = token ? await resolveSessionClusterAware(token, undefined, cookieUserId || undefined) : null;
    if (!sess) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const ok = registerUserPushSubscription(sess.user.username, req.body?.subscription);
    return res.status(ok ? 200 : 400).json({ ok });
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = token ? await resolveSessionClusterAware(token, undefined, cookieUserId || undefined) : null;
    if (!sess) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined;
    unregisterUserPushSubscription(sess.user.username, endpoint);
    return res.json({ ok: true });
  });

  // LiveKit SFU Status & Token Endpoints
  app.get('/api/sfu/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, ...getSfuCapabilities() });
  });

  app.post('/api/sfu/token', async (req, res) => {
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = token ? await resolveSessionClusterAware(token, undefined, cookieUserId || undefined) : null;
    if (!sess) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const rawRoom =
      typeof req.body?.room === 'string' && req.body.room.trim()
        ? req.body.room.trim()
        : typeof req.body?.roomName === 'string' && req.body.roomName.trim()
          ? req.body.roomName.trim()
          : '';
    const roomName = rawRoom ? rawRoom.slice(0, 80) : sess.user.room || 'الغرفة العامة';
    const canPublish = Boolean((typeof sess.user.micSlot === 'number' && sess.user.micSlot > 0) || sess.user.isVoice);
    const sfuToken = createLiveKitRoomToken({
      roomName,
      identity: sess.user.username,
      displayName: sess.user.displayName || sess.user.username,
      canPublish
    });
    return res.json({ ok: Boolean(sfuToken), canPublish, ...(sfuToken || { mode: 'mesh' }) });
  });

  // On-Demand AI Message Translation
  app.post('/api/translate', async (req, res) => {
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = token ? await resolveSessionClusterAware(token, undefined, cookieUserId || undefined) : null;
    if (!sess) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const quota = consumeAiQuota(sess.user.username, sess.user.role);
    if (!quota.allowed) {
      return res.status(429).json({ ok: false, error: quota.reason });
    }
    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang.slice(0, 32) : 'العربية';
    const result = await translateMessageText(rawText, targetLang);
    return res.status(result.ok ? 200 : 503).json({
      ok: Boolean(result.ok),
      translatedText: result.text || '',
      text: result.text || '',
      error: result.errorMessage || ''
    });
  });

  // Self-Service Account Security Question & Password Recovery
  app.get('/api/auth/security-question', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const reqIp = getRequestClientIp(req);
    if (!(await deps.clusterStore.checkRateLimit('sec-question', reqIp, 20, 10 * 60_000))) {
      return res.status(429).json({ ok: false, error: 'محاولات كثيرة جداً، يرجى الانتظار قليلاً.' });
    }
    const uname = typeof req.query.username === 'string' ? req.query.username.trim() : '';
    if (!uname) return res.status(400).json({ ok: false, error: 'اسم المستخدم مطلوب' });
    const reg = deps.getRegisteredMember(uname)?.member;
    if (!reg || !reg.securityQuestion) {
      return res.status(404).json({ ok: false, error: 'لا يوجد سؤال أمان مهيأ لهذا الحساب.' });
    }
    return res.json({ ok: true, question: reg.securityQuestion });
  });

  app.post('/api/auth/security-question', async (req, res) => {
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const { token, cookieUserId } = extractSessionAuthFromRequest(req);
    const sess = token ? await resolveSessionClusterAware(token, undefined, cookieUserId || undefined) : null;
    if (!sess || sess.user.role === 'guest') {
      return res.status(401).json({ ok: false, error: 'متاح للأعضاء المسجلين فقط.' });
    }
    const regFound = deps.getRegisteredMember(sess.user.username);
    if (!regFound) return res.status(404).json({ ok: false, error: 'الحساب غير موجود' });
    const question = deps.sanitizeText(req.body?.question).slice(0, 120);
    const answer = deps.sanitizeText(req.body?.answer).toLowerCase().slice(0, 120);
    if (question.length < 5 || answer.length < 2) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال سؤال أمان وإجابة صالحة.' });
    }
    regFound.member.securityQuestion = question;
    regFound.member.securityAnswerHash = deps.hashPassword(answer);
    deps.saveMembers();
    return res.json({ ok: true, question });
  });

  app.post('/api/auth/recover-password', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!deps.isValidSameOriginMutation(req)) {
      return res.status(403).json({ ok: false, error: 'Forbidden origin' });
    }
    const reqIp = getRequestClientIp(req);
    if (!(await deps.clusterStore.checkRateLimit('recover-pw', reqIp, 5, 15 * 60_000))) {
      return res.status(429).json({ ok: false, error: 'محاولات استعادة كثيرة جداً، انتظر 15 دقيقة.' });
    }
    const username = deps.sanitizeText(req.body?.username).slice(0, 60);
    const answer = deps.sanitizeText(req.body?.answer).toLowerCase().slice(0, 120);
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    if (!username || !answer || newPassword.length < 6) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال كافة الحقول (كلمة المرور 6 أحرف فأكثر).' });
    }
    const regFound = deps.getRegisteredMember(username);
    const reg = regFound?.member;
    if (reg && deps.isUserBanned && deps.isUserBanned(regFound.key, reg.role)) {
      return res.status(403).json({ ok: false, error: 'هذا الحساب محظور ولا يمكن استعادة كلمة المرور.' });
    }
    const lowerRole = String(reg?.role || '').trim().toLowerCase();
    if (lowerRole === 'hassan' || lowerRole === 'admin') {
      return res.status(403).json({ ok: false, error: 'الحسابات الإدارية لا تدعم إعادة التعيين التلقائي؛ يرجى التواصل مع المالك.' });
    }
    if (!reg || !reg.securityAnswerHash || !deps.verifyPassword(answer, reg.securityAnswerHash)) {
      return res.status(401).json({ ok: false, error: 'إجابة سؤال الأمان غير صحيحة.' });
    }
    reg.password = deps.hashPassword(newPassword);
    reg.tokenVersion = Math.max(1, Number(reg.tokenVersion) || 1) + 1;
    deps.saveMembers();
    deps.forceDisconnectUserSessions({
      username: regFound!.key,
      event: 'sessionRestoreFailed',
      reason: '🔑 تم تغيير كلمة مرور حسابك عبر استعادة الحساب. يرجى تسجيل الدخول مجدداً بكلمة المرور الجديدة.',
      bumpVersion: false
    });
    return res.json({ ok: true, message: 'تم تحديث كلمة المرور بنجاح، يمكنك تسجيل الدخول الآن.' });
  });
}
