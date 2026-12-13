import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4178;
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

try {
  // Part A: Public Build (Riviera GP 1440x900, 840x900 medium breakpoint, 390x844 mobile)
  const partAResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'false' }, async (browser) => {
    // 1. Desktop 1440x900
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[desktop-1440] ${m.text()}`);
    });
    page.on('pageerror', (e) => pageErrors.push(`[desktop-1440] ${e.message}`));

    await page.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="dual-car-prediction-card"]').waitFor({ state: 'visible' });

    // Wait for initial dual-car worker prediction (no fake fallback)
    await page.waitForFunction(
      () => {
        const a = document.querySelector('[data-testid="pred-card-A"]')?.textContent ?? '';
        const b = document.querySelector('[data-testid="pred-card-B"]')?.textContent ?? '';
        const conflict = document.querySelector('[data-testid="dual-conflict-bar"]')?.textContent ?? '';
        return a.includes('出站') && b.includes('出站') && conflict.length > 10 && !a.includes('推演...');
      },
      null,
      { timeout: 10000 },
    );

    const cardAText = await page.locator('[data-testid="pred-card-A"]').innerText();
    const cardBText = await page.locator('[data-testid="pred-card-B"]').innerText();
    const conflictText = await page.locator('[data-testid="dual-conflict-bar"]').innerText();
    assert(cardAText.includes('VAN →') && cardBText.includes('SAT →'), `Dual cards missing VAN/SAT: ${cardAText} | ${cardBText}`);

    // Run 10x briefly so simulated completed laps appear for Race Trace, Race Pace, and Stints
    await page.locator('[data-testid="speed-10x"]').click();
    await page.waitForTimeout(3200);
    await page.locator('[data-testid="pause-toggle-btn"]').click();

    const desktopSize = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));
    assert(
      desktopSize.scrollWidth <= desktopSize.innerWidth && desktopSize.scrollHeight <= desktopSize.innerHeight,
      `Desktop overflow on upgraded UI: ${JSON.stringify(desktopSize)}`,
    );

    const shotPitwallDefault = path.join(OUT_DIR, 'sprint4-upgrade-desktop-riviera-pitwall.png');
    await page.screenshot({ path: shotPitwallDefault, fullPage: false });

    // Exercise all 5 analytical tabs
    await page.locator('[data-testid="analytics-tab-trace"]').click();
    await page.locator('[data-testid="race-trace-chart"]').waitFor({ state: 'visible' });
    const shotTrace = path.join(OUT_DIR, 'sprint4-upgrade-desktop-riviera-trace.png');
    await page.screenshot({ path: shotTrace, fullPage: false });

    await page.locator('[data-testid="analytics-tab-pace"]').click();
    await page.locator('[data-testid="race-pace-chart"]').waitFor({ state: 'visible' });

    await page.locator('[data-testid="analytics-tab-stints"]').click();
    await page.locator('[data-testid="stint-history-chart"]').waitFor({ state: 'visible' });
    const shotStints = path.join(OUT_DIR, 'sprint4-upgrade-desktop-riviera-stints.png');
    await page.screenshot({ path: shotStints, fullPage: false });

    await page.locator('[data-testid="analytics-tab-window"]').click();
    await page.locator('[data-testid="pit-window-matrix"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="analytics-tab-degradation"]').click();

    // Open & capture Expanded Analytics Modal
    await page.locator('[data-testid="expand-analytics-btn"]').click();
    await page.locator('[data-testid="expanded-analytics-modal"]').waitFor({ state: 'visible' });
    const shotModal = path.join(OUT_DIR, 'sprint4-upgrade-desktop-modal.png');
    await page.screenshot({ path: shotModal, fullPage: false });
    await page.locator('[data-testid="close-analytics-btn"]').click();
    await ctx.close();

    // 2. Medium desktop breakpoint 840x900 (ensuring prediction isn't suppressed at 769-900px)
    const medCtx = await browser.newContext({ viewport: { width: 840, height: 900 } });
    const medPage = await medCtx.newPage();
    medPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[med-840] ${m.text()}`);
    });
    medPage.on('pageerror', (e) => pageErrors.push(`[med-840] ${e.message}`));
    await medPage.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
    await medPage.locator('[data-testid="start-race-btn"]').click();
    await medPage.waitForFunction(
      () => {
        const a = document.querySelector('[data-testid="pred-card-A"]')?.textContent ?? '';
        return a.includes('出站') && !a.includes('推演...');
      },
      null,
      { timeout: 10000 },
    );
    await medCtx.close();

    // 3. Mobile 390x844
    const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const mPage = await mobCtx.newPage();
    mPage.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[mobile-390] ${m.text()}`);
    });
    mPage.on('pageerror', (e) => pageErrors.push(`[mobile-390] ${e.message}`));
    await mPage.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
    await mPage.locator('[data-testid="start-race-btn"]').click();
    await mPage.locator('[data-testid="mobile-tab-strategy"]').click();
    await mPage.locator('[data-testid="pred-card-B"]').waitFor({ state: 'visible' });
    await mPage.waitForFunction(
      () => {
        const a = document.querySelector('[data-testid="pred-card-A"]')?.textContent ?? '';
        return a.includes('出站') && !a.includes('推演');
      },
      null,
      { timeout: 10000 },
    );
    await mPage.locator('[data-testid="analytics-tab-trace"]').click();
    await mPage.locator('[data-testid="race-trace-chart"]').waitFor({ state: 'visible' });
    const mobileDim = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(mobileDim.scrollWidth <= mobileDim.innerWidth, `Mobile strategy overflow: ${JSON.stringify(mobileDim)}`);
    const shotMobile = path.join(OUT_DIR, 'sprint4-upgrade-mobile-strategy.png');
    await mPage.screenshot({ path: shotMobile, fullPage: false });
    await mobCtx.close();

    return {
      desktopSize,
      mobileDim,
      conflictText,
      screenshots: [shotPitwallDefault, shotTrace, shotStints, shotModal, shotMobile],
    };
  });

  // Part B: Preview Build with MIT GeoJSON Monaco + Red Flag free swap prediction validity
  const partBResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'true' }, async (browser) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(`[monaco-preview] ${m.text()}`);
    });
    page.on('pageerror', (e) => pageErrors.push(`[monaco-preview] ${e.message}`));
    await page.goto(`${BASE_URL}?scenario=hist-2022-monaco-01`, { waitUntil: 'networkidle' });
    const subtitle = await page.locator('.briefing-subtitle').innerText();
    const cardText = await page.locator('.briefing-card').innerText();
    assert(subtitle.includes('MIT GeoJSON'), `Expected MIT GeoJSON circuit title, got ${subtitle}`);
    assert(!cardText.includes('7 台半雨胎起步'), 'Stale inaccurate phrasing leaked into briefing card');
    assert(cardText.includes('中游 7 车已率先切入半雨胎'), 'Expected factual Monaco briefing copy');

    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="pred-card-A"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    const shotMonacoMap = path.join(OUT_DIR, 'sprint4-upgrade-desktop-monaco-pitwall.png');
    await page.screenshot({ path: shotMonacoMap, fullPage: false });
    await ctx.close();
    return { subtitle, shotMonacoMap };
  });

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log(JSON.stringify({ status: 'PASSED', partA: partAResult, partB: partBResult }, null, 2));
} finally {
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'false' },
    stdio: 'pipe',
  });
}
