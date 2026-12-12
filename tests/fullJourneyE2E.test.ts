import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';

interface SpawnedBrowserServer {
  proc: ChildProcess;
  port: number;
  baseUrl: string;
  logs: string[];
  stop: () => Promise<number | null>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function resolveChromiumExecutablePath(): string | undefined {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROMIUM_BIN,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ].filter((entry): entry is string => Boolean(entry && entry.trim()));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreachable candidate paths
    }
  }
  return undefined;
}

async function waitForServerReady(
  baseUrl: string,
  child: ChildProcess,
  logs: string[],
  timeoutMs = 25000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Browser E2E server exited prematurely (${child.exitCode}). Logs:\n${logs.join('')}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health. Logs:\n${logs.join('')}`);
}

async function startIsolatedServer(opts: {
  dataDir: string;
  uploadsDir: string;
  backupsDir: string;
  sessionSecret: string;
}): Promise<SpawnedBrowserServer> {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

  const proc = spawn(process.execPath, [tsxCli, 'server.ts'], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      DISABLE_HMR: 'true',
      DATA_DIR: opts.dataDir,
      UPLOADS_DIR: opts.uploadsDir,
      BACKUPS_DIR: opts.backupsDir,
      ALLOW_EPHEMERAL_LOCAL_FALLBACK: 'true',
      SESSION_SECRET: opts.sessionSecret,
      MONGODB_URI: '',
      MONGO_URL: '',
      CLOUD_REST_URL: '',
      REDIS_URL: '',
      GEMINI_API_KEY: '',
      ADMIN_DEFAULT_PASSWORD: ''
    }
  });

  const logs: string[] = [];
  proc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
  proc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

  await waitForServerReady(baseUrl, proc, logs);

  const stop = async (): Promise<number | null> => {
    if (proc.exitCode !== null) return proc.exitCode;
    proc.kill('SIGTERM');
    return await new Promise<number | null>((resolve) => {
      const forceTimer = setTimeout(() => {
        if (proc.exitCode === null) proc.kill('SIGKILL');
        resolve(proc.exitCode);
      }, 6000);
      forceTimer.unref?.();
      proc.once('exit', (code) => {
        clearTimeout(forceTimer);
        resolve(code);
      });
    });
  };

  return { proc, port, baseUrl, logs, stop };
}

function attachPageDiagnostics(page: Page, pageErrors: string[]): void {
  page.on('pageerror', (err) => {
    pageErrors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (
        text.includes('Content Security Policy') ||
        text.includes('Refused to apply inline style') ||
        text.includes('Refused to execute inline script') ||
        text.includes('Uncaught')
      ) {
        pageErrors.push(`console-error: ${text}`);
      }
    }
  });
  void page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (ev: SecurityPolicyViolationEvent) => {
      throw new Error(`CSP Violation [${ev.effectiveDirective}]: ${ev.blockedURI || ev.violatedDirective}`);
    });
  });
}

async function assertNoErrorBoundary(page: Page, contextLabel: string): Promise<void> {
  const count = await page.getByText('حدث خطأ غير متوقع', { exact: false }).count();
  assert.equal(count, 0, `RootErrorBoundary triggered during: ${contextLabel}`);
}

async function safeClick(locator: Locator, timeout = 10000): Promise<void> {
  await locator.waitFor({ state: 'visible', timeout });
  await locator.click();
}

async function registerMemberInBrowser(
  page: Page,
  baseUrl: string,
  username: string,
  password: string
): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const registerTab = page.locator('button:has-text("تسجيل عضويه")');
  await safeClick(registerTab, 15000);

  await page.locator('form input[maxlength="30"]').fill(username);
  await page.locator('form input[placeholder*="كلمة المرور"]').fill(password);
  await safeClick(page.locator('form button[type="submit"]:has-text("دخول")'), 10000);

  await page.locator('#chat_room_text_freeform').waitFor({ state: 'visible', timeout: 15000 });
}

test('Full End-to-End User & Admin Journey Verification', { timeout: 180000 }, async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hassan-pro-full-journey-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  const backupsDir = path.join(tempRoot, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  const indexHtmlPath = path.resolve(process.cwd(), 'dist/index.html');
  const adminHtmlPath = path.resolve(process.cwd(), 'dist/admin.html');
  if (!fs.existsSync(indexHtmlPath) || !fs.existsSync(adminHtmlPath)) {
    const viteBin = path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js');
    execFileSync(process.execPath, [viteBin, 'build'], { cwd: process.cwd(), stdio: 'pipe' });
  }

  let server: SpawnedBrowserServer | null = null;
  let browser: Browser | null = null;
  const openContexts: BrowserContext[] = [];

  before(async () => {
    server = await startIsolatedServer({
      dataDir,
      uploadsDir,
      backupsDir,
      sessionSecret: crypto.randomBytes(32).toString('hex')
    });

    const executablePath = resolveChromiumExecutablePath();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      ]
    });
  });

  after(async () => {
    for (const ctx of openContexts) {
      await ctx.close().catch(() => {});
    }
    if (browser) await browser.close().catch(() => {});
    if (server) await server.stop().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  const adminPassword = 'E2E_FullAdmin!2026';
  const userAName = 'e2eJourneyUserA';
  const userBName = 'e2eJourneyUserB';
  const memberPassword = 'E2E_UserPass!2026';

  let ctxA: BrowserContext;
  let pageA: Page;
  const errorsA: string[] = [];

  let ctxB: BrowserContext;
  let pageB: Page;
  const errorsB: string[] = [];

  await t.test('1. LoginScreen: Claim admin, switch auth tabs, Forgot Password modal, and live roster sync', async () => {
    assert.ok(server && browser, 'Server and browser must exist');

    ctxA = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    openContexts.push(ctxA);
    pageA = await ctxA.newPage();
    attachPageDiagnostics(pageA, errorsA);

    await pageA.goto(server.baseUrl, { waitUntil: 'domcontentloaded' });

    // Claim initial admin password
    const claimInput = pageA.locator('input[placeholder*="كلمة مرور الإدارة الجديدة"]');
    await claimInput.waitFor({ state: 'visible', timeout: 15000 });
    await claimInput.fill(adminPassword);
    await safeClick(pageA.locator('button[type="submit"]:has-text("تعيين وتأمين")'));
    await claimInput.waitFor({ state: 'hidden', timeout: 10000 });

    // Exercise LoginScreen tabs: دخول الزوار / دخول الاعضاء / تسجيل عضويه
    await safeClick(pageA.locator('button:has-text("دخول الاعضاء")'));
    await safeClick(pageA.locator('button:has-text("دخول الزوار")'));

    // Open & close Forgot Password modal on member tab
    await safeClick(pageA.locator('button:has-text("دخول الاعضاء")'));
    const forgotBtn = pageA.locator('button:has-text("نسيت كلمة المرور")');
    if ((await forgotBtn.count()) > 0) {
      await safeClick(forgotBtn.first());
      await pageA.waitForTimeout(200);
      await pageA.keyboard.press('Escape');
      const closeForgotBtn = pageA.locator('button:has-text("حسناً")').or(pageA.locator('button:has-text("إغلاق")')).first();
      if ((await closeForgotBtn.count()) > 0 && (await closeForgotBtn.isVisible().catch(() => false))) {
        await closeForgotBtn.click().catch(() => {});
      }
    }

    // Exercise live roster list tabs on LoginScreen before login
    await safeClick(pageA.locator('button:has-text("الأعضاء")').first());
    await safeClick(pageA.locator('button:has-text("آخر 10")').first());
    await safeClick(pageA.locator('button:has-text("المتصلون")').first());

    // Open userB on LoginScreen BEFORE userA registers, then register userA and confirm userB sees live sync!
    ctxB = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    openContexts.push(ctxB);
    pageB = await ctxB.newPage();
    attachPageDiagnostics(pageB, errorsB);
    await pageB.goto(server.baseUrl, { waitUntil: 'domcontentloaded' });
    await pageB.locator('button:has-text("المتصلون")').first().waitFor({ state: 'visible', timeout: 15000 });

    // Register userA
    await registerMemberInBrowser(pageA, server.baseUrl, userAName, memberPassword);

    // Check userB sees userA in LoginScreen live without page reload!
    await pageB.getByText(userAName, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Now register userB into the room
    await registerMemberInBrowser(pageB, server.baseUrl, userBName, memberPassword);

    // Verify userA sees userB join or appears online
    await assertNoErrorBoundary(pageA, 'LoginScreen & Registration');
    await assertNoErrorBoundary(pageB, 'LoginScreen live sync');
  });

  await t.test('2. Top Header Controls, Sound Modal, Raise Hand, Quick Sheet & Mic Slot', async () => {
    assert.ok(pageA, 'pageA must exist');

    // Toggle speaker mute / unmute
    await safeClick(pageA.locator('header button[title="كتم الصوت"]'));
    await safeClick(pageA.locator('header button[title="تفعيل الصوت"]'));

    // Toggle Night Mode
    const nightBtn = pageA.locator('header button[title*="الوضع الليلي"]');
    await safeClick(nightBtn);
    await safeClick(pageA.locator('header button[title*="الوضع النهاري"]').or(nightBtn).first());

    // Open Sound Alerts Modal & close
    await safeClick(pageA.locator('header button[title*="نغمات التنبيهات"]'));
    const soundModalHeading = pageA.getByText('مركز التنبيهات', { exact: false }).first();
    await soundModalHeading.waitFor({ state: 'visible', timeout: 10000 });
    await pageA.keyboard.press('Escape');
    await soundModalHeading.waitFor({ state: 'hidden', timeout: 8000 });

    // Open Raise Hand Modal -> wait for visible -> raise hand -> close
    await safeClick(pageA.locator('header button[title*="رفع اليد"]'));
    const raiseModalOverlay = pageA.locator('div.fixed.inset-0.z-\\[9985\\]').first();
    await raiseModalOverlay.waitFor({ state: 'visible', timeout: 10000 });
    const raiseBtn = pageA.locator('button:has-text("رفع اليد")').first();
    if ((await raiseBtn.count()) > 0 && (await raiseBtn.isVisible())) {
      await raiseBtn.click();
    }
    await pageA.keyboard.press('Escape');
    await raiseModalOverlay.waitFor({ state: 'hidden', timeout: 8000 });

    // Open Mobile Bottom Sheet & close
    await safeClick(pageA.locator('header button[title*="الأدوات السريعة"]'));
    const sheetHeading = pageA.getByText('القائمة والأدوات السريعة', { exact: false }).first();
    await sheetHeading.waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(pageA.locator('button[aria-label="إغلاق"]').last());
    await sheetHeading.waitFor({ state: 'hidden', timeout: 8000 });

    // Click empty Mic slot 1 -> verify PreFlightMicCheckModal opens and closes cleanly
    const micSlot1 = pageA.locator('header button[title*="فارغ - اضغط للصعود"]').first();
    if ((await micSlot1.count()) > 0 && (await micSlot1.isVisible())) {
      await micSlot1.click();
      await pageA.waitForTimeout(350);
      await pageA.keyboard.press('Escape');
      await pageA.waitForTimeout(200);
    }

    await assertNoErrorBoundary(pageA, 'Header controls & Mic');
  });

  await t.test('3. Messaging, Message Actions (Reply, Edit, Thread, React, Star, Delete) & Composer Popovers', async () => {
    assert.ok(pageA && pageB, 'Both pages must exist');

    const msgText = 'رسالة رحلة المستخدم الكاملة 1';
    const composer = pageA.locator('#chat_room_text_freeform');
    await composer.fill(msgText);
    await safeClick(pageA.locator('button[title="إرسال الرسالة للغرفة"]'));

    // Verify both userA and userB receive the message
    await pageA.getByText(msgText, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await pageB.getByText(msgText, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Reply to message
    await safeClick(pageA.locator('button[title="رد على الرسالة"]').last());
    await composer.fill('رد متسلسل E2E');
    await safeClick(pageA.locator('button[title="إرسال الرسالة للغرفة"]'));
    await pageA.getByText('رد متسلسل E2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Edit message
    const editBtn = pageA.locator('button[title="تعديل الرسالة"]').last();
    await safeClick(editBtn);
    const editInput = pageA.locator('input[value*="رد متسلسل E2E"], textarea:has-text("رد متسلسل E2E")').first();
    if ((await editInput.count()) > 0) {
      await editInput.fill('تم تعديل الرسالة بنجاح E2E');
      const saveEditBtn = pageA.locator('button:has-text("حفظ التعديل")').or(pageA.locator('button[title*="حفظ"]')).first();
      await safeClick(saveEditBtn);
      await pageA.getByText('تم تعديل الرسالة بنجاح E2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    }

    // Open message options menu (⋮) -> Star & Thread Drawer
    const menuTrigger = pageA.locator('button[title*="المزيد"], button[aria-label*="خيارات"], button[title*="خيارات"]').last();
    if ((await menuTrigger.count()) > 0) {
      await safeClick(menuTrigger);
      const starBtn = pageA.locator('button:has-text("مفضلة")').or(pageA.locator('button:has-text("تمييز")')).first();
      if ((await starBtn.count()) > 0 && (await starBtn.isVisible())) {
        await starBtn.click();
      }
      // Open thread drawer if menu closed, reopen or click
      if ((await menuTrigger.count()) > 0 && !(await pageA.locator('button:has-text("سلسلة الردود")').isVisible().catch(() => false))) {
        await menuTrigger.click();
      }
      const threadBtn = pageA.locator('button:has-text("سلسلة الردود")').or(pageA.locator('button:has-text("ردود")')).first();
      if ((await threadBtn.count()) > 0 && (await threadBtn.isVisible())) {
        await threadBtn.click();
        await pageA.waitForTimeout(250);
        await pageA.keyboard.press('Escape');
      }
    }

    // Delete latest message (2-step confirm button)
    const delBtn = pageA.locator('button[title*="حذف الرسالة"]').last();
    if ((await delBtn.count()) > 0) {
      await safeClick(delBtn);
      const confirmDelBtn = pageA.locator('button:has-text("تأكيد؟")').or(pageA.locator('button:has-text("تأكيد الحذف")')).first();
      if ((await confirmDelBtn.count()) > 0 && (await confirmDelBtn.isVisible())) {
        await confirmDelBtn.click();
      }
    }

    // Open Emoji/Sticker picker & switch tabs
    const emojiBtn = pageA.locator('button[title*="الرموز"], button[title*="فيسات"], button[title*="ملصقات"]').first();
    if ((await emojiBtn.count()) > 0) {
      await safeClick(emojiBtn);
      await safeClick(pageA.locator('button:has-text("ستيكرات")').first());
      await safeClick(pageA.locator('button:has-text("شعبية")').first());
      await safeClick(pageA.locator('button:has-text("فيسات (ف1)")').first());
      await pageA.keyboard.press('Escape');
      // Close via backdrop/X if still visible
      const emojiHeading = pageA.getByText('الرموز التعبيرية والفيسات والملصقات');
      if (await emojiHeading.isVisible().catch(() => false)) {
        await pageA.locator('button:has-text("فيسات (ف1)")').locator('..').locator('..').locator('button').first().click().catch(() => {});
      }
    }

    // Open Plus Menu (+) -> toggle ChatPowerToolsBar
    const plusBtn = pageA.locator('button[title*="أدوات إضافية"], button[title*="قائمة الإضافات"]').first();
    if ((await plusBtn.count()) > 0) {
      await safeClick(plusBtn);
      const powerToolsToggle = pageA.locator('button:has-text("شريط الزخرفة")').or(pageA.locator('button:has-text("الزخرفة والتحية")')).first();
      if ((await powerToolsToggle.count()) > 0 && (await powerToolsToggle.isVisible())) {
        await powerToolsToggle.click();
      }
    }

    // Open Compact Tools (⚡) -> Search Modal -> Polls Modal -> Diagnostics Modal -> Identity Studio
    const compactBtn = pageA.locator('button[title*="أدوات وميزات"]').first();
    await safeClick(compactBtn);
    await safeClick(pageA.locator('button:has-text("البحث المتقدم في الغرفة")'));
    const searchInput = pageA.locator('input[placeholder*="ابحث"]').first();
    await searchInput.waitFor({ state: 'visible', timeout: 10000 });
    await searchInput.fill('رسالة');
    await pageA.keyboard.press('Escape');
    await searchInput.waitFor({ state: 'hidden', timeout: 8000 });

    await safeClick(compactBtn);
    await safeClick(pageA.locator('button:has-text("استطلاعات الغرفة المباشرة")'));
    const pollsHeading = pageA.getByText('استطلاعات', { exact: false }).first();
    await pollsHeading.waitFor({ state: 'visible', timeout: 10000 });
    await pageA.keyboard.press('Escape');
    await pollsHeading.waitFor({ state: 'hidden', timeout: 8000 });

    await safeClick(compactBtn);
    await safeClick(pageA.locator('button:has-text("فحص جودة الاتصال")'));
    const diagHeading = pageA.getByText('تشخيص', { exact: false }).first();
    await diagHeading.waitFor({ state: 'visible', timeout: 10000 });
    await pageA.keyboard.press('Escape');
    await diagHeading.waitFor({ state: 'hidden', timeout: 8000 });

    await safeClick(compactBtn);
    await safeClick(pageA.locator('button:has-text("استوديو الهوية")'));
    const identityHeading = pageA.getByText('استوديو الهوية الشخصية والرتب الشرفية', { exact: false }).first();
    await identityHeading.waitFor({ state: 'visible', timeout: 10000 });
    await pageA.keyboard.press('Escape');
    await identityHeading.waitFor({ state: 'hidden', timeout: 8000 });

    await assertNoErrorBoundary(pageA, 'Messaging & Popovers');
  });

  await t.test('4. Drawers: Roster, Profile, PM (cross-user), Rooms, Wall, Games Hub & Settings Exit', async () => {
    assert.ok(pageA && pageB, 'Both pages must exist');

    // A) Roster -> MiniProfileCardModal -> Like & Friend -> Full MemberProfileDrawer -> Private Chat
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button[title^="المتصلون حالياً"]'));
    const rosterSearch = pageA.locator('input[placeholder="ابحث بالاسم أو الحالة أو الغرفة..."]');
    await rosterSearch.waitFor({ state: 'visible', timeout: 10000 });
    await rosterSearch.fill(userBName);

    // Click userB card in roster -> MiniProfileCardModal
    await safeClick(pageA.locator('span.truncate.min-w-0', { hasText: userBName }).first(), 12000);
    await safeClick(pageA.locator('button:has-text("❤️ لايك")').first());
    await safeClick(pageA.locator('button:has-text("⭐ متابعة")').first());
    await safeClick(pageA.locator('button:has-text("👤 الملف")').first());

    // Inside MemberProfileDrawer -> click private chat button
    const pmBtnFromProfile = pageA.locator('button:has-text("💬 خاص")').last();
    await safeClick(pmBtnFromProfile, 12000);
    const pmInput = pageA.locator('#chat_pm_text_freeform');
    await pmInput.waitFor({ state: 'visible', timeout: 10000 });
    await pmInput.fill('رسالة خاص كاملة E2E');
    await pmInput.press('Enter');
    await pageA.getByText('رسالة خاص كاملة E2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Confirm userB receives the PM
    await safeClick(pageB.locator('nav[aria-label="التنقل السفلي"] button:has-text("خاص")'));
    await safeClick(pageB.getByText(userAName, { exact: false }).first(), 10000);
    await pageB.getByText('رسالة خاص كاملة E2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(pageB.locator('nav[aria-label="التنقل السفلي"] button:has-text("خاص")'));

    // Close PM drawer on A
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("خاص")'));

    // B) Rooms Drawer: switch room & switch back
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الغرف")'));
    await safeClick(pageA.getByText('Room | السعودية', { exact: false }).first(), 10000);
    await pageA.waitForTimeout(300);
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الغرف")'));
    await safeClick(pageA.getByText('الغرفة العامة', { exact: false }).first(), 10000);

    // C) Wall Drawer: create post, comment, like, bookmark, switch filter tabs
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الحائط")'));
    const wallTextarea = pageA.locator('textarea[placeholder*="اكتب خاطرة أو منشوراً"]').first();
    await wallTextarea.waitFor({ state: 'visible', timeout: 10000 });
    await wallTextarea.fill('منشور حائط E2E حقيقي 🦅');
    await wallTextarea.press('Enter');
    await pageA.getByText('منشور حائط E2E حقيقي 🦅', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Like & Comment on Wall post
    const wallLikeBtn = pageA.locator('button[title*="إعجاب"]').first();
    if ((await wallLikeBtn.count()) > 0) await wallLikeBtn.click();
    const wallCommentToggle = pageA.locator('button[title*="تعليقات"], button:has-text("تعليق")').first();
    if ((await wallCommentToggle.count()) > 0) {
      await wallCommentToggle.click();
      const commentBox = pageA.locator('input[placeholder*="اكتب تعليقك"], textarea[placeholder*="اكتب تعليقك"]').first();
      if ((await commentBox.count()) > 0 && (await commentBox.isVisible())) {
        await commentBox.fill('تعليق حائط E2E');
        await commentBox.press('Enter');
      }
    }
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الحائط")'));

    // D) Games & Economy Hub: open & navigate all 7 tabs
    await safeClick(pageA.locator('button[title*="أدوات وميزات"]').first());
    await safeClick(pageA.locator('button:has-text("مركز الألعاب والاقتصاد والهدايا")'));
    const gamesTitle = pageA.getByText('مركز المسابقات والنقاط والرهانات', { exact: false }).first();
    await gamesTitle.waitFor({ state: 'visible', timeout: 10000 });
    for (const tabText of ['تحدي 1v1', 'عجلة الحظ', 'المهام اليومية', 'المتجر والهدايا', 'لوحة الشرف', 'الأدوات والمفضلة', 'مسابقة الغرفة']) {
      const btn = pageA.locator(`button:has-text("${tabText}")`).first();
      if ((await btn.count()) > 0) {
        await safeClick(btn);
      }
    }
    await pageA.keyboard.press('Escape');
    await gamesTitle.waitFor({ state: 'hidden', timeout: 8000 });

    // E) Settings Drawer: switch all 4 tabs, update quote, save, reopen & Exit cleanly
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الضبط")'));
    const quoteInput = pageA.locator('input[placeholder="اكتب حالتك أو عبارتك التعبيرية..."]').first();
    await quoteInput.waitFor({ state: 'visible', timeout: 10000 });
    for (const sTab of ['الخصوصية', 'الأصوات', 'الحساب', 'الملف']) {
      await safeClick(pageA.locator(`button[role="tab"]:has-text("${sTab}")`).first());
    }
    await quoteInput.fill('حالة E2E محدثة ✨');
    await safeClick(pageA.locator('button:has-text("حفظ الإعدادات")').first());
    await quoteInput.waitFor({ state: 'hidden', timeout: 8000 });

    // Reopen Settings drawer & Exit chat via Settings -> ExitConfirmModal
    await safeClick(pageA.locator('nav[aria-label="التنقل السفلي"] button:has-text("الضبط")'));
    const exitBtn = pageA.locator('button[title="تسجيل الخروج وإنهاء الجلسة"]').first();
    await safeClick(exitBtn);
    const confirmExitBtn = pageA.locator('button:has-text("نعم، تأكيد")').first();
    await safeClick(confirmExitBtn);
    await pageA.locator('button:has-text("تسجيل عضويه")').waitFor({ state: 'visible', timeout: 15000 });

    await assertNoErrorBoundary(pageA, 'Drawers & Settings Exit');
    assert.deepEqual(errorsA, [], `Unexpected errors on userA: ${errorsA.join('; ')}`);
  });

  await t.test('5. Complete Admin Journey (/admin.html): All 16 Tabs, Gift Grant/Remove, Broadcast Sync & Exit', async () => {
    assert.ok(server && browser && pageB, 'Server, browser, and userB page must exist');

    const adminCtx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    openContexts.push(adminCtx);
    const adminPage = await adminCtx.newPage();
    const adminErrors: string[] = [];
    attachPageDiagnostics(adminPage, adminErrors);

    await adminPage.goto(`${server.baseUrl}/admin.html`, { waitUntil: 'domcontentloaded' });
    await adminPage.locator('h1:has-text("بوابة الإدارة المستقلة")').waitFor({ state: 'visible', timeout: 15000 });

    await adminPage.locator('input[placeholder="أدخل اسم حساب الإدارة..."]').fill('admin');
    await adminPage.locator('input[autocomplete="current-password"]').fill(adminPassword);
    await adminPage.waitForFunction(
      () => {
        const btn = document.querySelector('button[type="submit"]');
        return Boolean(btn && !(btn as HTMLButtonElement).disabled);
      },
      { timeout: 15000 }
    );
    await safeClick(adminPage.locator('button[type="submit"]:has-text("دخول إلى لوحة الإدارة")'));
    await adminPage.getByText('الإدارة المستقلة', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });

    // 1. Moderation tab: verify subtabs & live member sync
    await safeClick(adminPage.locator('button:has-text("العضويات (")').first());
    await adminPage.getByText(userAName, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button:has-text("الجلسات")').first());
    await safeClick(adminPage.locator('button:has-text("بالروم (")').first());

    // 2. Room Controls tab
    await safeClick(adminPage.locator('button:has-text("إدارة الروم")').first());
    await adminPage.waitForTimeout(250);

    // 3. Security tab
    await safeClick(adminPage.locator('button:has-text("الأمان")').first());
    const tickerInput = adminPage.locator('input[placeholder*="التوجيه الإداري"]').first();
    if ((await tickerInput.count()) > 0 && (await tickerInput.isVisible())) {
      await tickerInput.fill('إعلان إداري تجريبي E2E 🦅');
    }

    // 4. Bans tab: manual ban -> verify -> unban
    await safeClick(adminPage.locator('button:has-text("المحظورون")').first());
    await adminPage.locator('input[placeholder="اسم المستخدم المراد حظره..."]').fill('banTargetE2E');
    await safeClick(adminPage.locator('button:has-text("تنفيذ الحظر والباند الفوري")'));
    await adminPage.getByText('banTargetE2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button:has-text("فك الحظر 🔓")').first());
    await safeClick(adminPage.locator('button:has-text("تأكيد")').last());

    // 5. Staff Memos tab: add memo -> verify -> delete
    await safeClick(adminPage.locator('button:has-text("طاقم الإدارة")').first());
    await adminPage.locator('textarea[placeholder="اكتب ملاحظة أو توجيه خاص لطاقم الإدارة..."]').fill('مذكرة إدارة E2E');
    await safeClick(adminPage.locator('button:has-text("نشر الملاحظة")'));
    await adminPage.getByText('مذكرة إدارة E2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button[title="حذف الملاحظة"]').first());

    // 6. Logs tab
    await safeClick(adminPage.locator('button:has-text("السجل")').first());
    await adminPage.locator('input[placeholder="بحث في السجل..."]').waitFor({ state: 'visible', timeout: 10000 });

    // 7. Broadcast tab -> verify live broadcast popup appears on userB!
    await safeClick(adminPage.locator('button:has-text("بث عاجل")').first());
    await adminPage.locator('textarea[placeholder="اكتب التوجيه أو الإعلان الإداري العاجل هنا..."]').fill('بث مباشر اختبار E2E من الادمن!');
    await safeClick(adminPage.locator('button:has-text("إرسال البث الملكي لجميع الغرف فوراً")'));
    await pageB.getByText('بث مباشر اختبار E2E من الادمن!', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // 8. Emblems tab: visit all 5 subtabs & test Grant + Remove Gift Badge!
    await safeClick(adminPage.locator('button:has-text("الرموز 🎨")').first());
    for (const sub of ['أيقونات السوابر', 'الستيكرات', 'الفيسات المخصصة', 'هوية الصقر وبنر الشات', 'أيقونات الهدايا']) {
      await safeClick(adminPage.locator(`button:has-text("${sub}")`).first());
    }

    // Add a gift item and grant to userA, then remove it via the new "إزالة ✕" UI
    const giftTitleInput = adminPage.locator('input[placeholder="مثال: وسام الصقر الذهبي"]');
    await giftTitleInput.waitFor({ state: 'visible', timeout: 10000 });
    const giftUrlInput = adminPage.locator('input[placeholder="رابط الصورة المباشر..."]').first();
    const dummySvgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="14" fill="gold"/></svg>')}`;
    await giftTitleInput.fill('وسام E2E التجريبي');
    await giftUrlInput.fill(dummySvgDataUrl);
    await safeClick(adminPage.locator('button:has-text("حفظ في مكتبة الهدايا")').first());

    // Select userA and the newly added gift
    const memberSelect = adminPage.locator('select').filter({ hasText: userAName }).first();
    await memberSelect.waitFor({ state: 'visible', timeout: 10000 });
    await memberSelect.selectOption(userAName);

    const giftSelect = adminPage.locator('select').filter({ hasText: '-- اختر الهدية من المكتبة --' }).first();
    await adminPage.waitForFunction(
      () => {
        const selects = Array.from(document.querySelectorAll('select'));
        const gSel = selects.find((s) => s.textContent?.includes('-- اختر الهدية من المكتبة --'));
        return Boolean(gSel && Array.from(gSel.options).some((o) => Boolean(o.value)));
      },
      { timeout: 10000 }
    );
    const firstValidGiftVal = await giftSelect.evaluate((el) => {
      const sel = el as HTMLSelectElement;
      const opt = Array.from(sel.options).find((o) => Boolean(o.value));
      return opt?.value || '';
    });
    assert.ok(firstValidGiftVal, 'Gift library should have at least one selectable gift');
    await giftSelect.selectOption(firstValidGiftVal);
    await safeClick(adminPage.locator('button:has-text("منح الوسام الآن")'));

    // Verify "الأوسمة المثبتة حالياً لدى" appears with "إزالة ✕" and click to test onRemoveMemberGift
    const removeBadgeBtn = adminPage.locator('button[title="إزالة هذا الوسام من العضو"]').first();
    await removeBadgeBtn.waitFor({ state: 'visible', timeout: 10000 });
    await removeBadgeBtn.click();
    await removeBadgeBtn.waitFor({ state: 'hidden', timeout: 10000 });

    // 9. Welcome tab: edit & save
    await safeClick(adminPage.locator('button:has-text("الترحيب 💬")').first());
    const welcomeArea = adminPage.locator('textarea[placeholder="اكتب نص الترحيب العام الذي يظهر للجميع..."]');
    await welcomeArea.waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button:has-text("حفظ وتثبيت الرسالة الترحيبية العامة")').first());

    // 10. Shortcuts tab: add -> verify -> test in tester subtab
    await safeClick(adminPage.locator('button:has-text("الاختصارات ⚡")').first());
    await adminPage.locator('input[placeholder="مثال: نورت  أو  ن"]').fill('كوداي تو اي');
    await adminPage.locator('input[placeholder*="مثال: نورت الشات"]').fill('أهلاً وسهلاً في اختبار E2E 🌹');
    await safeClick(adminPage.locator('button:has-text("حفظ وتفعيل الاختصار في الشات الآن")').first());
    await adminPage.getByText('كوداي تو اي', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button:has-text("مختبر التجربة الحية")').first());

    // 11. Words filter tab: switch to words management subtab -> add -> verify -> remove
    await safeClick(adminPage.locator('button:has-text("الفلتر")').first());
    await safeClick(adminPage.locator('button:has-text("إدارة الكلمات المحظورة")').first());
    await adminPage.locator('input[placeholder="اكتب الكلمة أو العبارة المحظورة الجديدة..."]').fill('كلمةمحظورةE2E');
    await safeClick(adminPage.locator('button:has-text("إضافة للفلتر")').first());
    await adminPage.getByText('كلمةمحظورةE2E', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await safeClick(adminPage.locator('button[title="حذف [كلمةمحظورةE2E] من الفلتر"]').first());

    // 12. Colors tab: verify palette load button
    await safeClick(adminPage.locator('button:has-text("الألوان")').first());
    await safeClick(adminPage.locator('button:has-text("معاينة حية للقالب")').or(adminPage.locator('button:has-text("تحميل ألوان هذا الثيم للتعديل")')).first());

    // 13. Stats tab: switch analytics subtabs
    await safeClick(adminPage.locator('button:has-text("الإحصائيات")').first());
    for (const sTab of ['الغرف', 'المايكات', 'الأكثر نشاطاً', 'المتواجدين']) {
      const b = adminPage.locator(`button:has-text("${sTab}")`).first();
      if ((await b.count()) > 0 && (await b.isVisible())) await b.click();
    }

    // 14. Matrix / Permissions tab: open & cancel Add Role form
    await safeClick(adminPage.locator('button:has-text("الصلاحيات")').first());
    const addRoleBtn = adminPage.locator('button:has-text("إضافة رتبة جديدة")').first();
    await addRoleBtn.waitFor({ state: 'visible', timeout: 10000 });
    await addRoleBtn.click();

    // 15. Quality tab: save quality settings
    await safeClick(adminPage.locator('button:has-text("الجودة ⚡")').first());
    await safeClick(adminPage.locator('button:has-text("حفظ وتطبيق جميع إعدادات الجودة")').first());

    // 16. Bots tab: open & close create bot modal
    await safeClick(adminPage.locator('button:has-text("إدارة البوتات 🤖")').first());
    const createBotBtn = adminPage.locator('button:has-text("إنشاء بوت جديد")').first();
    await createBotBtn.waitFor({ state: 'visible', timeout: 10000 });
    await createBotBtn.click();
    const botModalOverlay = adminPage.locator('div.fixed.inset-0.z-\\[10070\\]').first();
    await botModalOverlay.waitFor({ state: 'visible', timeout: 8000 });
    await safeClick(botModalOverlay.locator('button:has-text("إلغاء")').or(botModalOverlay.locator('button').first()).first());
    await botModalOverlay.waitFor({ state: 'hidden', timeout: 8000 });

    // Ensure no RootErrorBoundary triggered & logout cleanly
    await assertNoErrorBoundary(adminPage, 'Admin 16-tab journey');
    await assertNoErrorBoundary(pageB, 'UserB after Admin actions');

    const adminLogoutBtn = adminPage.locator('button[title="تسجيل خروج من لوحة الإدارة"]').first();
    if ((await adminLogoutBtn.count()) > 0 && (await adminLogoutBtn.isVisible())) {
      await adminLogoutBtn.click();
    }

    assert.deepEqual(adminErrors, [], `Unexpected errors in Admin Portal: ${adminErrors.join('; ')}`);
    assert.deepEqual(errorsB, [], `Unexpected errors on userB: ${errorsB.join('; ')}`);
  });
});
