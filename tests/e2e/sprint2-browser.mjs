import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 4175;
const URL = process.env.PITWALL_URL ?? `http://127.0.0.1:${PORT}/`;
const OUT_DIR =
  process.env.PITWALL_SHOTS_DIR ??
  '/Users/ccy/.gemini/antigravity/brain/192b87dc-2de6-4fdd-99d9-ed73673dc334/scratch';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Preview server did not become ready at ${url}`);
}

const serverProc = spawn(
  'npx',
  ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: path.resolve(process.cwd(), 'apps/web'), stdio: 'pipe' },
);

const browser = await chromium.launch({
  executablePath: CHROME_PATH,
  headless: true,
});

const consoleErrors = [];
const pageErrors = [];

try {
  await waitForServer(URL);

  // 1. Desktop 1440x900: dry high-speed race with push mode, pit stop, traffic/overtake, settlement
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

  await page.goto(`${URL}?scenario=syn-dry-highspeed-01`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });

  const desktopCmds = page.locator('.desktop-dual-commands');
  await desktopCmds.locator('[data-testid="pace-drv-van-push"]').click();
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-van-M"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-van"]').click();
  await page.locator('[data-testid="speed-10x"]').click();

  // Wait until at least one traffic/flag/lap event renders or finish
  await page.waitForTimeout(3500);
  const pitwallShot = path.join(OUT_DIR, 'sprint2-desktop-pitwall.png');
  if (!(await page.locator('[data-testid="settlement-screen"]').isVisible())) {
    await page.screenshot({ path: pitwallShot, fullPage: false });
  }

  await page.locator('[data-testid="settlement-screen"]').waitFor({ state: 'visible', timeout: 75000 });
  const settlementText = await page.locator('[data-testid="settlement-screen"]').innerText();
  assert(settlementText.includes('超车'), 'Expected overtake count on Sprint 2 Settlement screen');
  assert(settlementText.includes('交通损失'), 'Expected traffic loss readout on Sprint 2 Settlement screen');
  assert(settlementText.includes('干胎规则'), 'Expected mandatory dry rule status on Sprint 2 Settlement screen');

  const settlementShot = path.join(OUT_DIR, 'sprint2-desktop-settlement.png');
  await page.screenshot({ path: settlementShot, fullPage: true });
  await desktopCtx.close();

  // 2. Mobile 390x844: wet street scenario full check
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const mPage = await mobileCtx.newPage();
  mPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[mobile] ${msg.text()}`);
  });
  mPage.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

  await mPage.goto(`${URL}?scenario=syn-wet-street-01`, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('[data-testid="mobile-tab-timing"]').click();
  await mPage.locator('.timing-table').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="speed-10x"]').click();
  await mPage.waitForTimeout(1500);

  const mobileOverflow = await mPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    mobileOverflow.scrollWidth <= mobileOverflow.innerWidth,
    `Mobile overflow: ${JSON.stringify(mobileOverflow)}`,
  );
  const mobileShot = path.join(OUT_DIR, 'sprint2-mobile-timing.png');
  await mPage.screenshot({ path: mobileShot, fullPage: false });
  await mobileCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASSED',
        mobileOverflow,
        consoleErrorCount: consoleErrors.length,
        pageErrorCount: pageErrors.length,
        screenshots: [pitwallShot, settlementShot, mobileShot],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  serverProc.kill('SIGTERM');
}
