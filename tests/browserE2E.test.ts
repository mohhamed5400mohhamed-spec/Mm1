import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';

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
      if (text.includes('Content Security Policy') || text.includes('Refused to apply inline style') || text.includes('Refused to execute inline script')) {
        pageErrors.push(`csp-console: ${text}`);
      }
    }
  });
  void page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (ev: SecurityPolicyViolationEvent) => {
      throw new Error(`CSP Violation [${ev.effectiveDirective}]: ${ev.blockedURI || ev.violatedDirective}`);
    });
  });
}

async function registerMemberInBrowser(
  page: Page,
  baseUrl: string,
  username: string,
  password: string
): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const registerTab = page.locator('button:has-text("تسجيل عضويه")');
  await registerTab.waitFor({ state: 'visible', timeout: 15000 });
  await registerTab.click();

  const usernameField = page.locator('form input[maxlength="30"]');
  await usernameField.fill(username);

  const passwordField = page.locator('form input[placeholder*="كلمة المرور"]');
  await passwordField.fill(password);

  const submitBtn = page.locator('form button[type="submit"]:has-text("دخول")');
  await submitBtn.click();

  await page.locator('#chat_room_text_freeform').waitFor({ state: 'visible', timeout: 15000 });
}

test('Real Headless Browser E2E: Login, Rooms, PM Drawer & Admin Panel', { timeout: 90000 }, async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hassan-pro-browser-e2e-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  const backupsDir = path.join(tempRoot, 'backups');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  // Ensure built frontend assets exist for production static server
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
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (server) {
      await server.stop().catch(() => {});
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  const adminPassword = 'E2E_AdminPass!2026';
  const member1Name = 'e2eBrowserUser1';
  const member2Name = 'e2eBrowserUser2';
  const memberPassword = 'E2E_MemberPass!2026';

  let member1Context: BrowserContext | null = null;
  let member1Page: Page | null = null;
  const member1Errors: string[] = [];

  await t.test('1. First-boot admin claim, member registration, and sending a public room message', async () => {
    assert.ok(server && browser, 'Isolated server and Chromium browser must be initialized');

    member1Context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    openContexts.push(member1Context);
    member1Page = await member1Context.newPage();
    attachPageDiagnostics(member1Page, member1Errors);

    await member1Page.goto(server.baseUrl, { waitUntil: 'domcontentloaded' });

    // Claim initial supreme admin password through UI
    const claimInput = member1Page.locator('input[placeholder*="كلمة مرور الإدارة الجديدة"]');
    await claimInput.waitFor({ state: 'visible', timeout: 15000 });
    await claimInput.fill(adminPassword);
    await member1Page.locator('button[type="submit"]:has-text("تعيين وتأمين")').click();

    // Wait for claim banner to disappear cleanly
    await claimInput.waitFor({ state: 'hidden', timeout: 10000 });

    // Register member1 and enter Public Room
    await registerMemberInBrowser(member1Page, server.baseUrl, member1Name, memberPassword);

    const roomComposer = member1Page.locator('#chat_room_text_freeform');
    await roomComposer.fill('رسالة E2E متصفح حقيقية في الغرفة العامة');
    await member1Page.locator('button[title="إرسال الرسالة للغرفة"]').click();

    await member1Page
      .getByText('رسالة E2E متصفح حقيقية في الغرفة العامة', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(member1Errors, [], `Unexpected page errors on member1: ${member1Errors.join('; ')}`);
  });

  await t.test('2. Open Rooms drawer, switch room, and send room-isolated message', async () => {
    assert.ok(member1Page, 'member1 page must exist');

    const roomsNavBtn = member1Page.locator('nav[aria-label="التنقل السفلي"] button:has-text("الغرف")');
    await roomsNavBtn.click();

    await member1Page.getByText('غرف الدردشه :', { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    const saudiRoomItem = member1Page.getByText('Room | السعودية', { exact: false }).first();
    await saudiRoomItem.waitFor({ state: 'visible', timeout: 10000 });
    await saudiRoomItem.click();

    // Wait until header / active room indicator shows السعودية or drawer closes
    await member1Page.getByText('Room | السعودية', { exact: false }).first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});

    const roomComposer = member1Page.locator('#chat_room_text_freeform');
    await roomComposer.fill('رسالة داخل غرفة السعودية E2E');
    await member1Page.locator('button[title="إرسال الرسالة للغرفة"]').click();

    await member1Page
      .getByText('رسالة داخل غرفة السعودية E2E', { exact: false })
      .first()
      .waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(member1Errors, [], `Unexpected page errors during room switch: ${member1Errors.join('; ')}`);
  });

  await t.test('3. Multi-context private chat (PM) send from member1 and live delivery to member2', async () => {
    assert.ok(server && browser && member1Page, 'Server, browser, and member1Page must exist');

    const member2Context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    openContexts.push(member2Context);
    const member2Page = await member2Context.newPage();
    const member2Errors: string[] = [];
    attachPageDiagnostics(member2Page, member2Errors);

    await registerMemberInBrowser(member2Page, server.baseUrl, member2Name, memberPassword);

    // Open online users roster in member1
    const usersNavBtn = member1Page.locator('nav[aria-label="التنقل السفلي"] button[title^="المتصلون حالياً"]');
    await usersNavBtn.click();

    const searchInput = member1Page.locator('input[placeholder="ابحث بالاسم أو الحالة أو الغرفة..."]');
    await searchInput.waitFor({ state: 'visible', timeout: 10000 });
    await searchInput.fill(member2Name);

    const pmTrigger = member1Page.locator(`button[aria-label="محادثة خاصة مع ${member2Name}"]`).first();
    await pmTrigger.waitFor({ state: 'visible', timeout: 12000 });
    await pmTrigger.click();

    const pmComposer = member1Page.locator('#chat_pm_text_freeform');
    await pmComposer.waitFor({ state: 'visible', timeout: 10000 });
    const pmSecretText = 'رسالة خاصة E2E عبر المتصفح';
    await pmComposer.fill(pmSecretText);
    await pmComposer.press('Enter');

    await member1Page.getByText(pmSecretText, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    // Open PM drawer on member2 and open conversation with member1
    const member2PmBtn = member2Page.locator('nav[aria-label="التنقل السفلي"] button:has-text("خاص")');
    await member2PmBtn.click();

    await member2Page.getByText(member1Name, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });
    await member2Page.getByText(member1Name, { exact: false }).first().click();

    await member2Page.getByText(pmSecretText, { exact: false }).first().waitFor({ state: 'visible', timeout: 10000 });

    assert.deepEqual(member1Errors, [], `Unexpected page errors on member1 PM: ${member1Errors.join('; ')}`);
    assert.deepEqual(member2Errors, [], `Unexpected page errors on member2 PM: ${member2Errors.join('; ')}`);
  });

  await t.test('4. Standalone Admin Portal (/admin.html) login & interactive dashboard tabs', async () => {
    assert.ok(server && browser, 'Server and browser must exist');

    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    openContexts.push(adminContext);
    const adminPage = await adminContext.newPage();
    const adminErrors: string[] = [];
    attachPageDiagnostics(adminPage, adminErrors);

    await adminPage.goto(`${server.baseUrl}/admin.html`, { waitUntil: 'domcontentloaded' });

    await adminPage.locator('h1:has-text("بوابة الإدارة المستقلة")').waitFor({ state: 'visible', timeout: 15000 });

    const adminUserField = adminPage.locator('input[placeholder="أدخل اسم حساب الإدارة..."]');
    await adminUserField.fill('admin');
    await adminPage.locator('input[autocomplete="current-password"]').fill(adminPassword);

    const adminSubmitBtn = adminPage.locator('button[type="submit"]:has-text("دخول إلى لوحة الإدارة")');
    await adminPage.waitForFunction(
      () => {
        const btn = document.querySelector('button[type="submit"]');
        return Boolean(btn && !(btn as HTMLButtonElement).disabled);
      },
      { timeout: 15000 }
    );
    await adminSubmitBtn.click();

    // Verify AdminControlSuite renders cleanly with navigation tabs
    await adminPage.getByText('الإدارة المستقلة', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });

    const roomControlsTab = adminPage.locator('button:has-text("إدارة الروم")').first();
    await roomControlsTab.waitFor({ state: 'visible', timeout: 10000 });
    await roomControlsTab.click();

    const securityTab = adminPage.locator('button:has-text("الأمان")').first();
    await securityTab.waitFor({ state: 'visible', timeout: 10000 });
    await securityTab.click();

    const bansTab = adminPage.locator('button:has-text("المحظورون")').first();
    await bansTab.waitFor({ state: 'visible', timeout: 10000 });
    await bansTab.click();

    // Ensure RootErrorBoundary did not trigger
    const errorBoundaryText = await adminPage.getByText('حدث خطأ غير متوقع', { exact: false }).count();
    assert.equal(errorBoundaryText, 0, 'Admin ErrorBoundary should not be triggered');
    assert.deepEqual(adminErrors, [], `Unexpected page errors in Admin Portal: ${adminErrors.join('; ')}`);
  });
});
