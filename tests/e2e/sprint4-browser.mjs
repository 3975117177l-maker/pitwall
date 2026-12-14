import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4177;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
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

async function runWithPreview(buildEnv, fn) {
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, ...buildEnv },
    stdio: 'pipe',
  });

  const serverProc = spawn(
    'npx',
    ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { cwd: path.resolve(process.cwd(), 'apps/web'), stdio: 'pipe' },
  );

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  try {
    await waitForServer(BASE_URL);
    return await fn(browser);
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
  }
}

const consoleErrors = [];
const pageErrors = [];

// Part A: Standard Public Build (pending historical scenario gated out, syn-riviera-gp-01 live)
const partAResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'false' }, async (browser) => {
  // 1. Desktop 1440x900 on official public substitute challenge syn-riviera-gp-01
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[riviera-desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[riviera-desktop] ${err.message}`));

  await page.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
  const tabsCount = await page.locator('.scenario-tab').count();
  assert(tabsCount === 4, `Expected exactly 4 public scenarios in standard build, got ${tabsCount}`);
  const monacoTabVisible = await page.locator('.scenario-tab:has-text("摩纳哥")').count();
  const hungaryTabVisible = await page.locator('.scenario-tab:has-text("匈牙利")').count();
  assert(monacoTabVisible === 0 && hungaryTabVisible === 0, 'Pending-license historical scenario leaked into public build!');

  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="timing-table"]').waitFor({ state: 'visible' });

  const rowCount = await page.locator('[data-testid="timing-table"] tbody tr').count();
  assert(rowCount === 20, `Expected 20 cars in Riviera GP, got ${rowCount}`);

  const desktopSize = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  assert(
    desktopSize.scrollWidth <= desktopSize.innerWidth &&
      desktopSize.scrollHeight <= desktopSize.innerHeight,
    `Desktop Riviera overflow: ${JSON.stringify(desktopSize)}`,
  );

  // Check 1x & 10x 60fps smoothness
  await page.locator('[data-testid="speed-1x"]').click();
  await page.evaluate(() => window.__resetPitwallAnimStats?.());
  await page.waitForTimeout(1600);
  const anim1x = await page.evaluate(() => window.__pitwallAnimStats);
  assert(
    anim1x && anim1x.avgFrameMs <= 25 && anim1x.stallsOver250ms === 0,
    `Riviera 1x anim failed: ${JSON.stringify(anim1x)}`,
  );

  await page.locator('[data-testid="speed-10x"]').click();
  const desktopCmds = page.locator('.desktop-dual-commands');
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-van"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-van-I"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-van"]').click();
  await page.evaluate(() => window.__resetPitwallAnimStats?.());
  await page.waitForTimeout(1500);
  const anim10x = await page.evaluate(() => window.__pitwallAnimStats);
  assert(
    anim10x && anim10x.avgFrameMs <= 25 && anim10x.stallsOver250ms === 0,
    `Riviera 10x anim failed: ${JSON.stringify(anim10x)}`,
  );

  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-sat"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-sat-I"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-sat"]').click();
  await page.waitForTimeout(3000);

  const rivieraPitwallShot = path.join(OUT_DIR, 'sprint4-desktop-riviera-pitwall.png');
  if (!(await page.locator('[data-testid="settlement-screen"]').isVisible())) {
    await page.screenshot({ path: rivieraPitwallShot, fullPage: false });
  }

  // Wait for finish & verify Strategy Review UI cards
  await page.locator('[data-testid="settlement-screen"]').waitFor({ state: 'visible', timeout: 90000 });
  await page.locator('[data-testid="review-reference-card"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="review-lap-chart"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="review-pit-table"]').waitFor({ state: 'visible' });
  const finishBadge = await page.locator('[data-testid="finish-reason-badge"]').innerText();
  assert(finishBadge.includes('完成计划赛程收车'), `Unexpected finish badge: ${finishBadge}`);
  const pitRows = await page.locator('[data-testid="review-pit-table"] tbody tr').count();
  assert(pitRows >= 2, `Expected >=2 recorded pit stops in review table, got ${pitRows}`);

  const rivieraSettlementShot = path.join(OUT_DIR, 'sprint4-desktop-riviera-settlement.png');
  await page.screenshot({ path: rivieraSettlementShot, fullPage: true });
  await desktopCtx.close();

  // 2. Mobile 390x844 on syn-riviera-gp-01 (live + settlement zero-overflow)
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const mPage = await mobileCtx.newPage();
  mPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[riviera-mobile] ${msg.text()}`);
  });
  mPage.on('pageerror', (err) => pageErrors.push(`[riviera-mobile] ${err.message}`));

  await mPage.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('.track-svg').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="speed-10x"]').click();

  const checkMobileWidth = async (tag) => {
    const dim = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(dim.scrollWidth <= dim.innerWidth, `Mobile overflow on ${tag}: ${JSON.stringify(dim)}`);
    return dim;
  };
  await checkMobileWidth('map');
  const rivMobilePitShot = path.join(OUT_DIR, 'sprint4-mobile-riviera-pitwall.png');
  await mPage.screenshot({ path: rivMobilePitShot, fullPage: false });

  await mPage.locator('[data-testid="settlement-screen"]').waitFor({ state: 'visible', timeout: 90000 });
  const mobileSettlementDim = await checkMobileWidth('settlement');
  const rivMobileSettleShot = path.join(OUT_DIR, 'sprint4-mobile-riviera-settlement.png');
  await mPage.screenshot({ path: rivMobileSettleShot, fullPage: true });
  await mobileCtx.close();

  return {
    desktopSize,
    anim1x,
    anim10x,
    pitRows,
    mobileSettlementDim,
    screenshots: [
      rivieraPitwallShot,
      rivieraSettlementShot,
      rivMobilePitShot,
      rivMobileSettleShot,
    ],
  };
});

// Part B: Preview Build with Pending Monaco 78-lap FIA L16 Clock + Causal Incident Check
let partBResult;
try {
  partBResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'true' }, async (browser) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[monaco-preview] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[monaco-preview] ${err.message}`));

    await page.goto(`${BASE_URL}?scenario=hist-2022-monaco-01`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });
    const lapCounter = await page.locator('[data-testid="lap-counter"]').innerText();
    assert(lapCounter.endsWith('/78'), `Expected 78 scheduled laps for Monaco, got ${lapCounter}`);
    await page.locator('[data-testid="total-clock-countdown"]').waitFor({ state: 'visible' });
    const totalWindowText = await page.locator('[data-testid="total-clock-countdown"]').innerText();

    // Advance past old L19 fixed red-flag time at 20x confirming no premature scripted red flag
    await page.locator('[data-testid="speed-20x"]').click();
    await page.waitForTimeout(4500);
    const flagBadgeText = await page.locator('[data-testid="flag-badge"]').innerText();
    assert(!flagBadgeText.includes('红旗'), `Monaco triggered premature L19 red flag: ${flagBadgeText}`);

    const monacoPitwallShot = path.join(OUT_DIR, 'sprint4-desktop-monaco-calibrated.png');
    await page.screenshot({ path: monacoPitwallShot, fullPage: false });
    await ctx.close();

    return { lapCounter, totalWindowText, flagBadgeText, monacoPitwallShot };
  });
} finally {
  // Always restore clean public production build without pending scenarios
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'false' },
    stdio: 'pipe',
  });
}

assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

console.log(
  JSON.stringify(
    {
      status: 'PASSED',
      partA_publicSubstitute: partAResult,
      partB_gatedMonaco: partBResult,
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
    },
    null,
    2,
  ),
);
