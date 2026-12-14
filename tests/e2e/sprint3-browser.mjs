import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4176;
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

// Build preview bundle explicitly with pending historical scenario enabled for local QA
execSync('npm run build --workspace=@pitwall/web', {
  cwd: process.cwd(),
  env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'true' },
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

const consoleErrors = [];
const pageErrors = [];

try {
  await waitForServer(URL);

  // 1. Desktop 1440x900 — 2022 Monaco 20-Car Pro Pitwall + 60fps Map Check
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

  await page.goto(`${URL}?scenario=hist-2022-monaco-01`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="synthetic-badge"]').waitFor({ state: 'visible' });
  const briefingShot = path.join(OUT_DIR, 'sprint3-desktop-briefing.png');
  await page.screenshot({ path: briefingShot, fullPage: true });

  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="timing-table"]').waitFor({ state: 'visible' });

  const rowGeometry = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid="timing-table"] tbody tr'));
    const tableWrap = document.querySelector('.timing-table-wrap');
    const wrapRect = tableWrap?.getBoundingClientRect();
    const outOfViewRows = rows
      .filter((row) => {
        const r = row.getBoundingClientRect();
        return r.bottom > window.innerHeight || (wrapRect && r.bottom > wrapRect.bottom + 2);
      })
      .map((row) => row.getAttribute('data-testid'));
    return { rowCount: rows.length, outOfViewRows };
  });
  assert(
    rowGeometry.rowCount === 20,
    `Expected 20 rows in 2022 Monaco Timing Tower, got ${rowGeometry.rowCount}`,
  );
  assert(
    rowGeometry.outOfViewRows.length === 0,
    `Expected all 20 timing rows visible in 1440x900 viewport, clipped rows: ${JSON.stringify(rowGeometry.outOfViewRows)}`,
  );

  // Verify A/B slot binding consistency across top bar, timing tower, and command dock
  const topSlotA = await page.locator('[data-testid="top-slot-A"]').innerText();
  const topSlotB = await page.locator('[data-testid="top-slot-B"]').innerText();
  assert(topSlotA.startsWith('A LEC'), `Expected TopControlBar slot A bound to LEC, got "${topSlotA}"`);
  assert(topSlotB.startsWith('B SAI'), `Expected TopControlBar slot B bound to SAI, got "${topSlotB}"`);

  const desktopSize = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  assert(
    desktopSize.scrollWidth <= desktopSize.innerWidth,
    `Desktop horizontal overflow: ${JSON.stringify(desktopSize)}`,
  );
  assert(
    desktopSize.scrollHeight <= desktopSize.innerHeight,
    `Desktop vertical scroll detected (expected 100vh zero-scroll at 1440x900): ${JSON.stringify(desktopSize)}`,
  );

  // Check async Strategy Suite prediction reactivity + pit window strip + compound table toggle
  await page.locator('[data-testid="pit-rejoin-card"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="pit-window-strip"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="tyre-strategy-chart"]').waitFor({ state: 'visible' });
  const winCount = await page.locator('[data-testid="pit-window-strip"] .pit-win-cell').count();
  assert(winCount === 3, `Expected 3 pit timing comparison cells, got ${winCount}`);

  // Verify 5-compound comparison table switches cleanly
  await page.locator('[data-testid="tyre-tab-table"]').click();
  await page.locator('[data-testid="compound-strategy-table"]').waitFor({ state: 'visible' });
  const compRows = await page.locator('[data-testid="compound-strategy-table"] tbody tr').count();
  assert(compRows === 5, `Expected 5 compound rows in tyre table, got ${compRows}`);
  await page.locator('[data-testid="tyre-tab-curves"]').click();

  const desktopCmds = page.locator('.desktop-dual-commands');
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-lec"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-lec-I"]').click();
  await page.waitForFunction(
    () => {
      const text = document.querySelector('[data-testid="pit-rejoin-card"]')?.textContent ?? '';
      return text.includes('LEC → I') && !text.includes('正在后台分支推演');
    },
    null,
    { timeout: 5000 },
  );
  const predI = await page.locator('[data-testid="pit-rejoin-card"]').innerText();
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-lec"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-lec-H"]').click();
  await page.waitForFunction(
    () => {
      const text = document.querySelector('[data-testid="pit-rejoin-card"]')?.textContent ?? '';
      return text.includes('LEC → H') && !text.includes('正在后台分支推演');
    },
    null,
    { timeout: 5000 },
  );
  const predH = await page.locator('[data-testid="pit-rejoin-card"]').innerText();
  assert(predI !== predH, 'Expected Pit Rejoin card to update when changing candidate compound I -> H');
  await desktopCmds.locator('[data-testid="tyre-picker-toggle-drv-lec"]').click();
  await desktopCmds.locator('[data-testid="tyre-drv-lec-I"]').click();

  // Check 60fps continuous map interpolation at 1x speed
  await page.locator('[data-testid="speed-1x"]').click();
  await page.evaluate(() => window.__resetPitwallAnimStats?.());
  await page.waitForTimeout(1800);
  const animStats1x = await page.evaluate(() => window.__pitwallAnimStats);
  assert(
    animStats1x && animStats1x.rafFrames >= 45,
    `Expected >=45 rAF frames at 1x, got ${JSON.stringify(animStats1x)}`,
  );
  assert(
    animStats1x.perCarMoves >= 15,
    `Expected >=15 per-car SVG moves at 1x, got ${JSON.stringify(animStats1x)}`,
  );
  assert(
    animStats1x.avgFrameMs <= 25 && animStats1x.stallsOver250ms === 0,
    `Expected smooth 1x frames (avgFrameMs <= 25ms, 0 stalls >= 250ms), got ${JSON.stringify(animStats1x)}`,
  );

  // Check pause freezes SVG marker position with zero drift
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  const transformBefore = await page.locator('[data-testid="map-car-drv-lec"]').getAttribute('transform');
  await page.waitForTimeout(350);
  const transformAfter = await page.locator('[data-testid="map-car-drv-lec"]').getAttribute('transform');
  assert(transformBefore === transformAfter, `Paused map car drifted: ${transformBefore} -> ${transformAfter}`);

  // Resume at 10x, issue BOX onto I for LEC, measure 10x frame smoothness, capture mid-race screenshot & finish
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  await page.locator('[data-testid="speed-10x"]').click();
  await desktopCmds.locator('[data-testid="box-btn-drv-lec"]').click();
  await page.evaluate(() => window.__resetPitwallAnimStats?.());
  await page.waitForTimeout(1500);
  const animStats10x = await page.evaluate(() => window.__pitwallAnimStats);
  assert(
    animStats10x && animStats10x.avgFrameMs <= 28 && animStats10x.stallsOver250ms === 0,
    `Expected smooth 10x frames without long main-thread stalls, got ${JSON.stringify(animStats10x)}`,
  );

  await page.waitForTimeout(3500);
  const radioText = await page.locator('[data-testid="radio-list"]').innerText();
  assert(
    !/完成 S[123]/.test(radioText) && !/完成第 \d+ 圈/.test(radioText),
    `Curated radio must exclude high-frequency sector/lap completion chatter, saw: ${radioText}`,
  );
  const pitwallShot = path.join(OUT_DIR, 'sprint3-desktop-monaco-pitwall.png');
  await page.screenshot({ path: pitwallShot, fullPage: false });

  // Verify calibrated Monaco advances smoothly through L17+ and completes LEC pit stop
  await page.waitForFunction(
    () => {
      const lapEl = document.querySelector('[data-testid="lap-counter"]');
      const lecStat = document.querySelector('[data-testid="pit-status-drv-lec"]');
      return (
        lapEl &&
        /^1[789]|^[2-7]\d/.test(lapEl.textContent || '') &&
        lecStat &&
        lecStat.textContent?.includes('已完成 1 停')
      );
    },
    { timeout: 25000 },
  );
  const lapAfterPit = await page.locator('[data-testid="lap-counter"]').innerText();
  await desktopCtx.close();

  // 2. Mobile 390x844 — 2022 Monaco 4-Tab Zero-Overflow & Panel Containment Check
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

  await mPage.goto(`${URL}?scenario=hist-2022-monaco-01`, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('.track-svg').waitFor({ state: 'visible' });

  const overflowByTab = {};
  const checkMobileContainment = async (tabName) => {
    const res = await mPage.evaluate(() => {
      const dock = document.querySelector('.command-dock')?.getBoundingClientRect();
      const workspaceCol = document.querySelector('.workspace-col.mobile-visible')?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        dockRight: dock ? Math.round(dock.right) : 0,
        dockBottom: dock ? Math.round(dock.bottom) : 0,
        panelRight: workspaceCol ? Math.round(workspaceCol.right) : 0,
        innerHeight: window.innerHeight,
      };
    });
    assert(res.scrollWidth <= res.innerWidth, `Mobile overflow on ${tabName}: ${JSON.stringify(res)}`);
    assert(res.panelRight <= res.innerWidth + 1, `Panel clipped right on ${tabName}: ${JSON.stringify(res)}`);
    assert(
      res.dockRight <= res.innerWidth + 1 && res.dockBottom <= res.innerHeight + 1,
      `Command dock clipped on ${tabName}: ${JSON.stringify(res)}`,
    );
    overflowByTab[tabName] = res;
  };

  await checkMobileContainment('map');
  const mobileMapShot = path.join(OUT_DIR, 'sprint3-mobile-monaco-map.png');
  await mPage.screenshot({ path: mobileMapShot, fullPage: false });

  await mPage.locator('[data-testid="mobile-tab-timing"]').click();
  await mPage.locator('[data-testid="timing-row-drv-lec"]').click();
  await mPage.locator('[data-testid="timing-detail-drv-lec"]').waitFor({ state: 'visible' });
  await checkMobileContainment('timing');
  const mobileTimingShot = path.join(OUT_DIR, 'sprint3-mobile-monaco-timing.png');
  await mPage.screenshot({ path: mobileTimingShot, fullPage: false });

  await mPage.locator('[data-testid="mobile-tab-strategy"]').click();
  await mPage.locator('[data-testid="pit-rejoin-card"]').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="tyre-strategy-chart"]').waitFor({ state: 'visible' });
  await checkMobileContainment('strategy');
  const mobileStrategyShot = path.join(OUT_DIR, 'sprint3-mobile-monaco-strategy.png');
  await mPage.screenshot({ path: mobileStrategyShot, fullPage: false });

  await mPage.locator('[data-testid="mobile-tab-intel"]').click();
  await mPage.locator('[data-testid="radio-list"]').waitFor({ state: 'visible' });
  await checkMobileContainment('intel');

  await mobileCtx.close();

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASSED',
        desktopSize,
        rowCount: rowGeometry.rowCount,
        animStats1x,
        animStats10x,
        overflowByTab,
        lapAfterPit,
        consoleErrorCount: consoleErrors.length,
        pageErrorCount: pageErrors.length,
        screenshots: [
          briefingShot,
          pitwallShot,
          mobileMapShot,
          mobileTimingShot,
          mobileStrategyShot,
        ],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  serverProc.kill('SIGTERM');
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'false' },
    stdio: 'pipe',
  });
}
