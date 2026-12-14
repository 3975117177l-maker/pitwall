import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 4173;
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
  // 1. Desktop 1440x900
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="synthetic-badge"]').waitFor({ state: 'visible' });
  const briefingShot = path.join(OUT_DIR, 'sprint0-desktop-briefing.png');
  await page.screenshot({ path: briefingShot, fullPage: true });

  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });
  await page.locator('.track-svg').waitFor({ state: 'visible' });

  // Pause briefly while verifying BOX & CANCEL interactions deterministically
  const desktopCmds = page.locator('.desktop-dual-commands');
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await desktopCmds.locator('[data-testid="tyre-picker-menu-drv-van"]').waitFor({ state: 'visible' });
  await desktopCmds.locator('[data-testid="tyre-drv-van-I"]').click();
  await desktopCmds.locator('[data-testid="tyre-picker-menu-drv-van"]').waitFor({ state: 'hidden' });
  await desktopCmds.locator('[data-testid="box-btn-drv-van"]').click();

  const vanStatus = await desktopCmds.locator('[data-testid="pit-status-drv-van"]').innerText();
  assert(vanStatus.includes('已排定进站'), `Expected VAN pit scheduled, got: ${vanStatus}`);
  const vanBoxDisabled = await desktopCmds.locator('[data-testid="box-btn-drv-van"]').isDisabled();
  assert(vanBoxDisabled, 'Expected box-btn-drv-van to be disabled after scheduling pit stop');

  // Test BOX then CANCEL on Car 2
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-sat"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-sat-M"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-sat"]').click();
  await desktopCmds.locator('[data-testid="cancel-btn-drv-sat"]').click();
  const satStatus = await desktopCmds.locator('[data-testid="pit-status-drv-sat"]').innerText();
  assert(satStatus.includes('取消'), `Expected SAT pit cancelled, got: ${satStatus}`);

  const desktopOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    desktopOverflow.scrollWidth <= desktopOverflow.innerWidth,
    `Desktop overflow: ${JSON.stringify(desktopOverflow)}`,
  );

  const pitwallShot = path.join(OUT_DIR, 'sprint0-desktop-pitwall.png');
  await page.screenshot({ path: pitwallShot, fullPage: false });

  // Resume & speed up 10x to finish race
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  await page.locator('[data-testid="speed-10x"]').click();
  await page.locator('[data-testid="settlement-screen"]').waitFor({ state: 'visible', timeout: 75000 });

  const settlementText = await page.locator('[data-testid="settlement-screen"]').innerText();
  assert(settlementText.includes('比赛结束'), 'Settlement screen missing finish heading');
  const settlementShot = path.join(OUT_DIR, 'sprint0-desktop-settlement.png');
  await page.screenshot({ path: settlementShot, fullPage: true });

  // Restart same seed
  await page.locator('[data-testid="restart-same-seed-btn"]').click();
  await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });
  await desktopCtx.close();

  // 2. Mobile 390x844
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

  await mPage.goto(URL, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('[data-testid="mobile-tab-timing"]').waitFor({ state: 'visible' });

  await mPage.locator('[data-testid="mobile-tab-timing"]').click();
  await mPage.locator('.timing-table').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="mobile-tab-intel"]').click();
  await mPage.locator('[data-testid="radio-list"]').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="mobile-tab-map"]').click();
  await mPage.locator('.track-svg').waitFor({ state: 'visible' });

  // Test mobile bottom car switcher & BOX command
  const mobileCmds = mPage.locator('.mobile-commands');
  await mobileCmds.locator('[data-testid="mobile-car-tab-drv-sat"]').click();
  await mobileCmds.locator('[data-testid="mobile-car-tab-drv-van"]').click();
  await mobileCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await mobileCmds.locator('[data-testid="tyre-drv-van-I"]').click();
  await mobileCmds.locator('[data-testid="box-btn-drv-van"]').click();

  const mobileOverflow = await mPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    mobileOverflow.scrollWidth <= mobileOverflow.innerWidth,
    `Mobile horizontal overflow: ${JSON.stringify(mobileOverflow)}`,
  );

  const mobileShot = path.join(OUT_DIR, 'sprint0-mobile-pitwall.png');
  await mPage.screenshot({ path: mobileShot, fullPage: false });
  await mobileCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASSED',
        desktopOverflow,
        mobileOverflow,
        vanStatus,
        satStatus,
        consoleErrorCount: consoleErrors.length,
        pageErrorCount: pageErrors.length,
        screenshots: [briefingShot, pitwallShot, settlementShot, mobileShot],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  serverProc.kill('SIGTERM');
}
