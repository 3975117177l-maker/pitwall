import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const PORT = 4174;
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

  // 1. Desktop 1440x900 dual-scenario switching & dry high-speed race run
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="scenario-tab-syn-dry-highspeed-01"]').click();
  await page.locator('[data-testid="mandatory-dry-badge"]').waitFor({ state: 'visible' });
  assert(
    page.url().includes('scenario=syn-dry-highspeed-01'),
    `Expected URL query to contain dry scenario, got ${page.url()}`,
  );

  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });

  // Verify dry compound rule badge & zero wetness on dry track
  const trackMeta = await page.locator('[data-testid="track-map-meta"]').innerText();
  assert(
    trackMeta.includes('湿度 0%') || trackMeta.includes('均湿 0%'),
    `Expected 0% wetness on dry scenario, got: ${trackMeta}`,
  );

  const desktopCmds = page.locator('.desktop-dual-commands');
  const dryRuleText = await desktopCmds.locator('[data-testid="dry-rule-drv-van"]').innerText();
  assert(dryRuleText.includes('1/2'), `Expected dry compound counter 1/2, got: ${dryRuleText}`);

  // Schedule BOX to M for VAN, then run at 10x to observe local yellow / VSC and finish
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-van-M"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-van"]').click();
  await page.locator('[data-testid="speed-10x"]').click();

  // Wait for either local yellow or VSC to appear, then wait for finish
  await page.waitForFunction(
    () =>
      document.body.innerText.includes('黄旗') ||
      document.body.innerText.includes('VSC') ||
      Boolean(document.querySelector('[data-testid="settlement-screen"]')),
    { timeout: 45000 },
  );

  const midPitwallShot = path.join(OUT_DIR, 'sprint1-desktop-dry-pitwall.png');
  if (!(await page.locator('[data-testid="settlement-screen"]').isVisible())) {
    await page.screenshot({ path: midPitwallShot, fullPage: false });
  }

  await page.locator('[data-testid="settlement-screen"]').waitFor({ state: 'visible', timeout: 75000 });
  const drySettlementShot = path.join(OUT_DIR, 'sprint1-desktop-dry-settlement.png');
  await page.screenshot({ path: drySettlementShot, fullPage: true });

  // Switch back to wet street scenario from Briefing to verify clean state reset
  await page.getByRole('button', { name: '返回简报' }).click();
  await page.locator('[data-testid="scenario-tab-syn-wet-street-01"]').click();
  await page.locator('[data-testid="start-race-btn"]').click();
  const wetMeta = await page.locator('[data-testid="track-map-meta"]').innerText();
  assert(
    wetMeta.includes('湿度 54%') || wetMeta.includes('均湿 54%'),
    `Expected wet scenario reset to 54% wetness, got: ${wetMeta}`,
  );

  const desktopOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    desktopOverflow.scrollWidth <= desktopOverflow.innerWidth,
    `Desktop overflow: ${JSON.stringify(desktopOverflow)}`,
  );
  await desktopCtx.close();

  // 2. Mobile 390x844 on dry high-speed scenario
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

  await mPage.goto(`${URL}?scenario=syn-dry-highspeed-01`, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('[data-testid="mobile-tab-timing"]').click();
  await mPage.locator('.timing-table').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="mobile-tab-map"]').click();

  const mobileCmds = mPage.locator('.mobile-commands');
  await mobileCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await mobileCmds.locator('[data-testid="tyre-drv-van-M"]').click();
  await mobileCmds.locator('[data-testid="box-btn-drv-van"]').click();

  const mobileOverflow = await mPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    mobileOverflow.scrollWidth <= mobileOverflow.innerWidth,
    `Mobile overflow: ${JSON.stringify(mobileOverflow)}`,
  );
  const mobileShot = path.join(OUT_DIR, 'sprint1-mobile-dry-pitwall.png');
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
        consoleErrorCount: consoleErrors.length,
        pageErrorCount: pageErrors.length,
        screenshots: [midPitwallShot, drySettlementShot, mobileShot],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  serverProc.kill('SIGTERM');
}
