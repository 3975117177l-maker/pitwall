import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4179;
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

const partAResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'false' }, async (browser) => {
  // 1. Desktop 1440x900 on public syn-danube-gp-01
  const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await desktopCtx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[danube-desktop] ${msg.text()}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`[danube-desktop] ${err.message}`));

  await page.goto(`${BASE_URL}?scenario=syn-danube-gp-01`, { waitUntil: 'networkidle' });
  const tabsCount = await page.locator('.scenario-tab').count();
  assert(tabsCount === 6, `Expected 6 public tabs (4 synthetic + licensed Monaco & Hungary), got ${tabsCount}`);
  const licensedHistCount = await page.locator('.scenario-tab:has-text("摩纳哥"), .scenario-tab:has-text("匈牙利")').count();
  assert(licensedHistCount === 2, `Expected licensed Monaco & Hungary tabs in public UI, got ${licensedHistCount}`);

  await page.locator('[data-testid="start-race-btn"]').click();
  await page.locator('[data-testid="timing-table"]').waitFor({ state: 'visible' });
  await page.waitForTimeout(450);

  // Verify default V0.5 UI: TopBar DRS badge, TrackMap DRS zones, Rival DRS status, ERS & Fuel chips, unified 磨损 X% on right, clean bottom driver bar
  await page.locator('[data-testid="drs-global-badge"]').waitFor({ state: 'visible' });
  const mapDrsCount = await page.locator('[data-testid="map-drs-zone"]').count();
  assert(mapDrsCount >= 2, `Expected >=2 DRS zones rendered on TrackMap, got ${mapDrsCount}`);
  await page.locator('[data-testid="rival-drs-status"]').waitFor({ state: 'visible' });
  const rightCardAText = await page.locator('[data-testid="tyre-card-A"]').innerText();
  assert(/磨损\d+%/.test(rightCardAText) && !/余\d+%/.test(rightCardAText), `Expected 磨损 X% on right tyre-card-A, got "${rightCardAText}"`);
  const initErsTextA = (await page.locator('.desktop-dual-commands [data-testid="ers-pct-drv-van"]').textContent())?.trim();
  const initFuelTextA = (await page.locator('.desktop-dual-commands [data-testid="fuel-delta-drv-van"]').textContent())?.trim();
  assert(
    initErsTextA === '72%' && /预计富余\s+\d+\.\d+\s+圈/.test(initFuelTextA ?? ''),
    `Expected ERS 72% & Fuel "预计富余 X.X 圈" on bottom bar, got ERS=${initErsTextA}, Fuel=${initFuelTextA}`,
  );
  const bottomRedundantThermal = await page.locator('.desktop-dual-commands [data-testid^="cmd-thermal-"]').count();
  assert(bottomRedundantThermal === 0, 'Bottom driver bar still contains redundant thermal badge');

  // Verify top-left "赛控广播" strip removed & merged into unified 车队无线电 timeline with 赛控 tag
  const oldAlertStripCount = await page.locator('.alert-strip').count();
  assert(oldAlertStripCount === 0, `Expected top-left .alert-strip to be removed, found ${oldAlertStripCount}`);
  const initRadioText = await page.locator('[data-testid="radio-list"]').innerText();
  assert(initRadioText.includes('赛控'), `Expected merged 赛控 broadcast inside radio-list, got "${initRadioText}"`);
  await page.locator('[data-testid="radio-filter-race_control"]').click();
  const rcFilteredText = await page.locator('[data-testid="radio-list"]').innerText();
  assert(rcFilteredText.includes('赛控'), `Expected 赛控 filter to show merged race-control broadcasts, got "${rcFilteredText}"`);
  await page.locator('[data-testid="radio-filter-all"]').click();

  // Verify "路面湿度适胎" is collapsed by default, no hover tooltip, floating popover does not shift charts below, and stays closed on updates
  const wetToggle = page.locator('[data-testid="wetness-crossover-toggle"]');
  const wetToggleText = ((await wetToggle.textContent()) ?? '').trim();
  const wetToggleTitle = await wetToggle.getAttribute('title');
  assert(
    wetToggleText.includes('湿度 0%') && wetToggleText.includes('干胎区') && wetToggleTitle === null,
    `Expected collapsed single-line "湿度 0% · 干胎区 ▾" with no hover title, got text="${wetToggleText}", title="${wetToggleTitle}"`,
  );
  assert(
    (await page.locator('[data-testid="wetness-crossover-popover"]').count()) === 0,
    'Wetness popover must be collapsed by default',
  );
  const analyticsBoxBefore = await page.locator('[data-testid="strategy-analytics-suite"]').boundingBox();
  await wetToggle.click();
  await page.locator('[data-testid="wetness-crossover-popover"]').waitFor({ state: 'visible' });
  const wetPopoverText = await page.locator('[data-testid="wetness-crossover-popover"]').innerText();
  assert(
    wetPopoverText.includes('干胎') && wetPopoverText.includes('半雨胎') && wetPopoverText.includes('全雨胎'),
    `Expected dry/inter/wet bands & thresholds inside wetness popover, got "${wetPopoverText}"`,
  );
  const analyticsBoxWhileOpen = await page.locator('[data-testid="strategy-analytics-suite"]').boundingBox();
  assert(
    Math.abs(analyticsBoxBefore.y - analyticsBoxWhileOpen.y) <= 0.5 &&
      Math.abs(analyticsBoxBefore.height - analyticsBoxWhileOpen.height) <= 0.5,
    `Wetness floating popover squeezed analytics card below! before=${JSON.stringify(analyticsBoxBefore)} open=${JSON.stringify(analyticsBoxWhileOpen)}`,
  );
  await wetToggle.click();
  await page.locator('[data-testid="wetness-crossover-popover"]').waitFor({ state: 'hidden' });

  // Verify default-screen tyre chart comparison labels + right-panel zero clipping before clicking tabs
  await page.locator('[data-testid="tyre-label-current-lap"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="tyre-label-stay"]').waitFor({ state: 'visible' });
  await page.locator('[data-testid="tyre-label-pit"]').waitFor({ state: 'visible' });
  const defaultDanubeShot = path.join(OUT_DIR, 'sprint5-desktop-danube-default.png');
  await page.screenshot({ path: defaultDanubeShot, fullPage: false });

  // Zero scroll check at 1440x900
  const dim = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  assert(
    dim.scrollWidth <= dim.innerWidth && dim.scrollHeight <= dim.innerHeight,
    `Desktop Danube overflow: ${JSON.stringify(dim)}`,
  );

  // Verify initial cold tyre badges + real lap-time impact on Danube start (25.0C, temp=0.85 -> 偏冷)
  const initThermalA = (await page.locator('[data-testid="tyre-thermal-badge-A"]').textContent())?.trim();
  const initImpactA = (await page.locator('[data-testid="tyre-thermal-impact-A"]').textContent())?.trim();
  assert(
    initThermalA === '偏冷' && (initImpactA ?? '').includes('慢'),
    `Expected initial cold badge + lap-time impact on Danube A, got badge="${initThermalA}" impact="${initImpactA}"`,
  );

  // Acceptance check: put Car A (VAN) and Car B (SAT) into DIFFERENT thermal states (push -> 过热 vs save -> 理想)
  // and verify both while RUNNING and while PAUSED!
  const cmdArea = page.locator('.desktop-dual-commands');
  await cmdArea.locator('[data-testid="pace-drv-van-push"]').click();
  await cmdArea.locator('[data-testid="pace-drv-sat-save"]').click();
  await page.locator('[data-testid="speed-10x"]').click();

  await page.waitForFunction(
    () => {
      const a = document.querySelector('[data-testid="tyre-card-A"]')?.getAttribute('data-thermal-state');
      const b = document.querySelector('[data-testid="tyre-card-B"]')?.getAttribute('data-thermal-state');
      return a === 'hot' && b === 'optimal';
    },
    null,
    { timeout: 15000 },
  );

  const runningThermalDiff = await page.evaluate(() => ({
    badgeA: document.querySelector('[data-testid="tyre-thermal-badge-A"]')?.textContent?.trim(),
    impactA: document.querySelector('[data-testid="tyre-thermal-impact-A"]')?.textContent?.trim(),
    badgeB: document.querySelector('[data-testid="tyre-thermal-badge-B"]')?.textContent?.trim(),
    impactB: document.querySelector('[data-testid="tyre-thermal-impact-B"]')?.textContent?.trim(),
  }));
  assert(
    runningThermalDiff.badgeA === '过热' &&
      (runningThermalDiff.impactA ?? '').includes('慢') &&
      runningThermalDiff.badgeB === '理想',
    `Expected running thermal contrast (A=过热 with lap-time impact, B=理想), got ${JSON.stringify(runningThermalDiff)}`,
  );
  const thermalRunningShot = path.join(OUT_DIR, 'sprint5-thermal-diff-running.png');
  await page.screenshot({ path: thermalRunningShot, fullPage: false });

  // Pause and verify the exact same problem diagnosis remains immediately readable while paused
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  await page.waitForTimeout(200);
  const pausedThermalDiff = await page.evaluate(() => ({
    pauseBtn: document.querySelector('[data-testid="pause-toggle-btn"]')?.textContent?.trim(),
    badgeA: document.querySelector('[data-testid="tyre-thermal-badge-A"]')?.textContent?.trim(),
    impactA: document.querySelector('[data-testid="tyre-thermal-impact-A"]')?.textContent?.trim(),
    badgeB: document.querySelector('[data-testid="tyre-thermal-badge-B"]')?.textContent?.trim(),
  }));
  assert(
    pausedThermalDiff.pauseBtn === '继续' &&
      pausedThermalDiff.badgeA === '过热' &&
      (pausedThermalDiff.impactA ?? '').includes('慢') &&
      pausedThermalDiff.badgeB === '理想',
    `Expected paused thermal contrast (A=过热, B=理想), got ${JSON.stringify(pausedThermalDiff)}`,
  );
  const thermalPausedShot = path.join(OUT_DIR, 'sprint5-thermal-diff-paused.png');
  await page.screenshot({ path: thermalPausedShot, fullPage: false });

  // Verify equal-width, group-aligned A/B bottom dock layout, readable full labels, no clipping, and direct A/B clicks
  const dockLayout = await page.evaluate(() => {
    const dock = document.querySelector('.command-dock');
    const cardA = document.querySelector('.desktop-dual-commands [data-testid="car-card-drv-van"]');
    const cardB = document.querySelector('.desktop-dual-commands [data-testid="car-card-drv-sat"]');
    const rDock = dock.getBoundingClientRect();
    const rA = cardA.getBoundingClientRect();
    const rB = cardB.getBoundingClientRect();

    const groupsA = Array.from(cardA.querySelectorAll('.mode-group-box')).map((el) => el.getBoundingClientRect());
    const groupsB = Array.from(cardB.querySelectorAll('.mode-group-box')).map((el) => el.getBoundingClientRect());

    const checkButtons = (card) =>
      Array.from(card.querySelectorAll('button')).map((btn) => {
        const br = btn.getBoundingClientRect();
        return {
          testid: btn.getAttribute('data-testid'),
          text: (btn.textContent ?? '').trim(),
          width: Math.round(br.width),
          clippedX: btn.scrollWidth > btn.clientWidth + 1,
          outsideViewport: br.right > window.innerWidth + 0.5 || br.bottom > window.innerHeight + 0.5 || br.left < -0.5,
          outsideCard: br.right > card.getBoundingClientRect().right + 1 || br.left < card.getBoundingClientRect().left - 1,
        };
      });

    return {
      dockBottom: Math.round(rDock.bottom),
      dockRight: Math.round(rDock.right),
      widthA: Math.round(rA.width),
      widthB: Math.round(rB.width),
      topDiff: Math.round(Math.abs(rA.top - rB.top)),
      groupCountA: groupsA.length,
      groupCountB: groupsB.length,
      groupWidthDiffs: groupsA.map((g, idx) => Math.round(Math.abs(g.width - (groupsB[idx]?.width ?? 0)))),
      groupTopDiffs: groupsA.map((g, idx) => Math.round(Math.abs(g.top - (groupsB[idx]?.top ?? 0)))),
      btnsA: checkButtons(cardA),
      btnsB: checkButtons(cardB),
    };
  });
  assert(
    Math.abs(dockLayout.widthA - dockLayout.widthB) <= 1 && dockLayout.topDiff <= 1,
    `Expected equal-width A/B command cards, got ${JSON.stringify(dockLayout)}`,
  );
  assert(
    dockLayout.groupCountA === 3 &&
      dockLayout.groupCountB === 3 &&
      dockLayout.groupWidthDiffs.every((d) => d <= 2) &&
      dockLayout.groupTopDiffs.every((d) => d <= 1),
    `Expected 3 equal-aligned mode groups (轮胎/ERS/燃油) on A & B, got ${JSON.stringify(dockLayout)}`,
  );
  assert(
    dockLayout.dockBottom <= 900 && dockLayout.dockRight <= 1440,
    `Bottom command dock clipped outside 1440x900 viewport: ${JSON.stringify(dockLayout)}`,
  );

  // Verify standalone action-feedback strip is removed from command-dock, P20 row is 100% unclipped, and all 3 columns balance vertical height
  const verticalMetrics = await page.evaluate(() => {
    const dock = document.querySelector('.command-dock');
    const standaloneFeedback = dock?.querySelectorAll('[data-testid="action-feedback"]').length ?? 0;
    const workspace = document.querySelector('.pitwall-workspace');
    const timingWrap = document.querySelector('.timing-table-wrap');
    const rows = Array.from(document.querySelectorAll('.timing-table tbody tr.timing-row, .timing-table tbody tr:not(.mobile-expand-row)'));
    const lastRow = rows[rows.length - 1];
    const timingWrapRect = timingWrap?.getBoundingClientRect();
    const lastRowRect = lastRow?.getBoundingClientRect();
    const rivalRect = document.querySelector('.rival-panel')?.getBoundingClientRect();
    const mapRect = document.querySelector('.map-slot')?.getBoundingClientRect();
    const radioRect = document.querySelector('.radio-slot')?.getBoundingClientRect();
    const stratPanel = document.querySelector('.strategy-panel');
    const traceSvg = document.querySelector('.deg-svg-trace')?.getBoundingClientRect();
    const degSvg = document.querySelector('.deg-svg')?.getBoundingClientRect();
    return {
      standaloneFeedback,
      dockHeight: Math.round(dock?.getBoundingClientRect().height ?? 0),
      workspaceHeight: Math.round(workspace?.getBoundingClientRect().height ?? 0),
      rowCount: rows.length,
      p20ClippedPx:
        timingWrapRect && lastRowRect ? Math.round((lastRowRect.bottom - timingWrapRect.bottom) * 10) / 10 : null,
      timingUnusedBottomPx:
        timingWrapRect && lastRowRect ? Math.round((timingWrapRect.bottom - lastRowRect.bottom) * 10) / 10 : null,
      timingScrollOverflowPx: timingWrap ? timingWrap.scrollHeight - timingWrap.clientHeight : null,
      rivalHeight: Math.round(rivalRect?.height ?? 0),
      mapHeight: Math.round(mapRect?.height ?? 0),
      radioHeight: Math.round(radioRect?.height ?? 0),
      stratOverflowPx: stratPanel ? stratPanel.scrollHeight - stratPanel.clientHeight : null,
      degHeight: Math.round(degSvg?.height ?? 0),
      traceHeight: Math.round(traceSvg?.height ?? 0),
    };
  });
  console.log('VERTICAL_LAYOUT_METRICS', JSON.stringify(verticalMetrics));
  assert(
    verticalMetrics.standaloneFeedback === 0,
    `Expected standalone .action-feedback removed from command-dock, got ${verticalMetrics.standaloneFeedback}`,
  );
  assert(
    verticalMetrics.rowCount === 20 &&
      verticalMetrics.p20ClippedPx !== null &&
      verticalMetrics.p20ClippedPx <= 0.5 &&
      verticalMetrics.timingScrollOverflowPx <= 2,
    `Expected all 20 TimingTower rows fully visible without P20 clipping, got ${JSON.stringify(verticalMetrics)}`,
  );
  assert(
    verticalMetrics.stratOverflowPx <= 2 && verticalMetrics.radioHeight >= 200 && verticalMetrics.traceHeight >= 135,
    `Expected balanced right/center panel vertical allocation, got ${JSON.stringify(verticalMetrics)}`,
  );
  for (const b of [...dockLayout.btnsA, ...dockLayout.btnsB]) {
    assert(!b.clippedX && !b.outsideViewport && !b.outsideCard, `Clipped button in bottom dock: ${JSON.stringify(b)}`);
  }
  const btnTextMapA = Object.fromEntries(dockLayout.btnsA.map((b) => [b.testid, b.text]));
  const btnTextMapB = Object.fromEntries(dockLayout.btnsB.map((b) => [b.testid, b.text]));
  assert(
    btnTextMapA['pace-drv-van-save'] === '省胎' &&
      btnTextMapA['pace-drv-van-push'] === '推进' &&
      btnTextMapA['ers-drv-van-harvest'] === '回收' &&
      btnTextMapA['ers-drv-van-deploy'] === '放电' &&
      btnTextMapA['fuel-drv-van-save'] === '省油' &&
      btnTextMapA['fuel-drv-van-push'] === '推进' &&
      btnTextMapB['ers-drv-sat-deploy'] === '放电' &&
      btnTextMapB['fuel-drv-sat-push'] === '推进',
    `Expected full readable mode button labels on A & B, got A=${JSON.stringify(btnTextMapA)} B=${JSON.stringify(btnTextMapB)}`,
  );

  // Verify A/B BOTH directly click BOX, ERS 放电, and 燃油推进 cleanly
  await cmdArea.locator('[data-testid="ers-drv-van-deploy"]').click();
  await cmdArea.locator('[data-testid="fuel-drv-van-push"]').click();
  await cmdArea.locator('[data-testid="box-btn-drv-van"]').click();
  await cmdArea.locator('[data-testid="cancel-btn-drv-van"]').click();
  await cmdArea.locator('[data-testid="ers-drv-sat-deploy"]').click();
  await cmdArea.locator('[data-testid="fuel-drv-sat-push"]').click();
  assert(
    (await cmdArea.locator('[data-testid="ers-drv-sat-deploy"]').getAttribute('aria-pressed')) === 'true' &&
      (await cmdArea.locator('[data-testid="fuel-drv-sat-push"]').getAttribute('aria-pressed')) === 'true',
    'Expected Car B ERS 放电 & 燃油推进 to clearly show selected state',
  );
  // Restore Car B to balanced ERS & save fuel so fuel divergence test runs cleanly
  await cmdArea.locator('[data-testid="ers-drv-sat-balanced"]').click();
  await cmdArea.locator('[data-testid="fuel-drv-sat-save"]').click();

  // Resume, pit Car B (SAT) via "下次用胎 ▾" dropdown menu & independent BOX button -> verify A=过热 vs B=升温中 live!
  await page.locator('[data-testid="pause-toggle-btn"]').click();
  await cmdArea.locator('[data-testid="tyre-picker-toggle-drv-sat"]').click();
  await cmdArea.locator('[data-testid="tyre-picker-menu-drv-sat"]').waitFor({ state: 'visible' });
  await cmdArea.locator('[data-testid="tyre-drv-sat-S"]').click();
  await cmdArea.locator('[data-testid="tyre-picker-menu-drv-sat"]').waitFor({ state: 'hidden' });
  await cmdArea.locator('[data-testid="box-btn-drv-sat"]').click();
  await page.locator('[data-testid="speed-20x"]').click();

  await page.waitForFunction(
    () => {
      const a = document.querySelector('[data-testid="tyre-card-A"]')?.getAttribute('data-thermal-state');
      const b = document.querySelector('[data-testid="tyre-card-B"]')?.getAttribute('data-thermal-state');
      const ersPct = parseInt(
        document.querySelector('.desktop-dual-commands [data-testid="ers-pct-drv-van"]')?.textContent ?? '72',
        10,
      );
      return a === 'hot' && b === 'warming' && ersPct < 60;
    },
    null,
    { timeout: 15000 },
  );
  const v05Metrics = await page.evaluate(() => ({
    ersVan: document.querySelector('.desktop-dual-commands [data-testid="ers-pct-drv-van"]')?.textContent?.trim(),
    fuelVan: document.querySelector('.desktop-dual-commands [data-testid="fuel-delta-drv-van"]')?.textContent?.trim(),
    fuelSat: document.querySelector('.desktop-dual-commands [data-testid="fuel-delta-drv-sat"]')?.textContent?.trim(),
  }));
  const parseFuel = (txt) => {
    const val = Number((txt ?? '').replace(/[^0-9.]/g, ''));
    return (txt ?? '').includes('缺') ? -val : val;
  };
  assert(
    (v05Metrics.fuelVan ?? '').includes('预计') &&
      (v05Metrics.fuelVan ?? '').includes('圈') &&
      parseInt(v05Metrics.ersVan ?? '72', 10) < 60 &&
      parseFuel(v05Metrics.fuelVan) < parseFuel(v05Metrics.fuelSat),
    `Expected ERS deploy battery drop and Fuel push < save delta with 预计富余/缺 X.X 圈 phrasing, got ${JSON.stringify(v05Metrics)}`,
  );
  const hotVsWarmingShot = path.join(OUT_DIR, 'sprint5-thermal-hot-vs-warming.png');
  await page.screenshot({ path: hotVsWarmingShot, fullPage: false });
  assert(
    (await page.locator('[data-testid="wetness-crossover-popover"]').count()) === 0,
    'Wetness popover must remain closed during race updates',
  );

  // Verify W02 rubber telemetry + 20x speed + total clock
  const trackMeta = await page.locator('[data-testid="track-map-meta"]').innerText();
  assert(trackMeta.includes('橡胶'), `Missing W02 rubber readout: ${trackMeta}`);
  await page.locator('[data-testid="total-clock-countdown"]').waitFor({ state: 'visible' });

  // Verify S02 team orders via single collapsed entry (HOLD + SWAP)
  await cmdArea.locator('[data-testid="order-picker-toggle-drv-sat"]').click();
  await cmdArea.locator('[data-testid="order-picker-menu-drv-sat"]').waitFor({ state: 'visible' });
  await cmdArea.locator('[data-testid="order-drv-sat-hold"]').click();
  await cmdArea.locator('[data-testid="order-picker-menu-drv-sat"]').waitFor({ state: 'hidden' });
  const satOrderLabel = (await cmdArea.locator('[data-testid="order-picker-toggle-drv-sat"]').textContent()) ?? '';
  assert(satOrderLabel.includes('保持'), `Expected SAT single team-order entry to display 保持, got ${satOrderLabel}`);

  await cmdArea.locator('[data-testid="order-picker-toggle-drv-van"]').click();
  await cmdArea.locator('[data-testid="order-picker-menu-drv-van"]').waitFor({ state: 'visible' });
  await cmdArea.locator('[data-testid="order-drv-van-swap"]').click();
  await cmdArea.locator('[data-testid="order-picker-menu-drv-van"]').waitFor({ state: 'hidden' });
  const vanOrderLabel = (await cmdArea.locator('[data-testid="order-picker-toggle-drv-van"]').textContent()) ?? '';
  assert(vanOrderLabel.includes('换位'), `Expected VAN single team-order entry to display 换位, got ${vanOrderLabel}`);

  // Verify Danube synthetic L1-L35 pre-takeover stints, L36 boundary & planned/predicted future bars
  await page.locator('[data-testid="takeover-boundary-stints"]').first().waitFor({ state: 'visible' });
  const danStintText = await page.locator('[data-testid="stint-history-chart"]').innerText();
  assert(danStintText.includes('L36接管'), `Expected L36 takeover marker on Danube: ${danStintText}`);
  const danPreBars = await page.locator('.stint-bar.is-pretakeover').count();
  assert(danPreBars >= 6, `Expected >=6 pre-takeover stint bars on Danube, got ${danPreBars}`);
  const danFutureBars = await page.locator('[data-testid="stint-future-bar"]').count();
  assert(danFutureBars >= 1, `Expected >=1 future stint bar on Danube, got ${danFutureBars}`);

  // Verify Multi-Stop Planning tab
  await page.locator('[data-testid="tyre-tab-plans"]').click();
  await page.locator('[data-testid="multi-stop-plans"]').waitFor({ state: 'visible' });
  const multiStopText = await page.locator('[data-testid="multi-stop-plans"]').innerText();
  assert(multiStopText.includes('硬胎 (H)') && multiStopText.includes('VAN') && multiStopText.includes('SAT'), `Unexpected multi-stop panel: ${multiStopText}`);

  // Verify Pro Mode hides subjective recommendation badges & toggles auto-pause off
  await page.locator('[data-testid="mode-toggle-btn"]').click();
  const proFlag = await page.locator('[data-pro-mode="true"]').count();
  assert(proFlag === 1, 'StrategySuite did not enter data-pro-mode="true"');
  const bestCellsInPro = await page.locator('.pit-win-cell.is-best, .multi-stop-row.is-best').count();
  assert(bestCellsInPro === 0, `Pro mode leaked ${bestCellsInPro} subjective recommendation highlights`);

  // Ensure smooth 20x animation
  await page.evaluate(() => window.__resetPitwallAnimStats?.());
  await page.waitForTimeout(1400);
  const anim20x = await page.evaluate(() => window.__pitwallAnimStats);
  assert(
    anim20x && anim20x.avgFrameMs <= 25 && anim20x.stallsOver250ms === 0,
    `20x anim failed: ${JSON.stringify(anim20x)}`,
  );

  // Also check auto-pause button works cleanly
  await page.locator('[data-testid="auto-pause-toggle"]').click();
  const pauseToggleText = await page.locator('[data-testid="auto-pause-toggle"]').innerText();
  assert(pauseToggleText.includes('开'), `Auto pause toggle failed: ${pauseToggleText}`);

  const desktopShot = path.join(OUT_DIR, 'sprint5-desktop-danube-pro.png');
  await page.screenshot({ path: desktopShot, fullPage: false });
  await desktopCtx.close();

  // 2. Mobile 390x844 on syn-danube-gp-01
  const mobileCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const mPage = await mobileCtx.newPage();
  mPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[danube-mobile] ${msg.text()}`);
  });
  mPage.on('pageerror', (err) => pageErrors.push(`[danube-mobile] ${err.message}`));

  await mPage.goto(`${BASE_URL}?scenario=syn-danube-gp-01`, { waitUntil: 'networkidle' });
  await mPage.locator('[data-testid="start-race-btn"]').click();
  await mPage.locator('.track-svg').waitFor({ state: 'visible' });
  await mPage.locator('[data-testid="mobile-tab-strategy"]').click();
  await mPage.locator('[data-testid="tyre-tab-plans"]').click();
  await mPage.locator('[data-testid="multi-stop-plans"]').waitFor({ state: 'visible' });

  const mobileDim = await mPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(mobileDim.scrollWidth <= mobileDim.innerWidth, `Mobile overflow: ${JSON.stringify(mobileDim)}`);

  const mobileShot = path.join(OUT_DIR, 'sprint5-mobile-danube.png');
  await mPage.screenshot({ path: mobileShot, fullPage: false });
  await mobileCtx.close();

  // 3. Acceptance check: Zero-player-input dual-car Auto-DRS on syn-riviera-gp-01 (player & rival both auto-open DRS without any command!)
  const drsCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const drsPage = await drsCtx.newPage();
  drsPage.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[auto-drs] ${msg.text()}`);
  });
  drsPage.on('pageerror', (err) => pageErrors.push(`[auto-drs] ${err.message}`));

  await drsPage.goto(`${BASE_URL}?scenario=syn-riviera-gp-01`, { waitUntil: 'networkidle' });
  await drsPage.locator('[data-testid="start-race-btn"]').click();
  await drsPage.locator('[data-testid="speed-20x"]').click();

  let sawRivalAutoDrs = false;
  let sawPlayerAutoDrs = false;
  for (let i = 0; i < 240; i += 1) {
    const obsDrs = await drsPage.evaluate(() => {
      const vanMapActive = document.querySelector('[data-testid="map-car-drv-van"]')?.getAttribute('data-drs-active') === 'true';
      const satMapActive = document.querySelector('[data-testid="map-car-drv-sat"]')?.getAttribute('data-drs-active') === 'true';
      const vanBadge = document.querySelector('.desktop-dual-commands [data-testid="drs-badge-drv-van"]')?.textContent?.trim() ?? '';
      const rivalActive = Array.from(document.querySelectorAll('[data-testid^="map-car-"][data-drs-active="true"]')).some(
        (el) => {
          const id = el.getAttribute('data-testid');
          return id !== 'map-car-drv-van' && id !== 'map-car-drv-sat';
        },
      );
      return {
        playerActive: vanMapActive || satMapActive || vanBadge === 'DRS 开',
        rivalActive,
      };
    });
    if (obsDrs.rivalActive) sawRivalAutoDrs = true;
    if (obsDrs.playerActive) {
      sawPlayerAutoDrs = true;
      break;
    }
    await drsPage.waitForTimeout(100);
  }
  assert(
    sawRivalAutoDrs && sawPlayerAutoDrs,
    `Expected zero-input Auto-DRS for both rival (${sawRivalAutoDrs}) and player (${sawPlayerAutoDrs}) on syn-riviera-gp-01`,
  );
  const autoDrsShot = path.join(OUT_DIR, 'sprint5-auto-drs-zero-input.png');
  await drsPage.screenshot({ path: autoDrsShot, fullPage: false });
  await drsCtx.close();

  return { dim, trackMeta, anim20x, mobileDim, sawRivalAutoDrs, sawPlayerAutoDrs, desktopShot, mobileShot, autoDrsShot };
});

let partBResult;
try {
  partBResult = await runWithPreview({ VITE_ENABLE_PENDING_SCENARIOS: 'true' }, async (browser) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[hungary-preview] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(`[hungary-preview] ${err.message}`));

    await page.goto(`${BASE_URL}?scenario=hist-2022-hungary-01`, { waitUntil: 'networkidle' });
    const allTabsCount = await page.locator('.scenario-tab').count();
    assert(allTabsCount === 6, `Expected 6 total scenarios in preview build, got ${allTabsCount}`);

    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="lap-counter"]').waitFor({ state: 'visible' });
    const lapText = await page.locator('[data-testid="lap-counter"]').innerText();
    assert(lapText.endsWith('/70'), `Expected 70 laps for 2022 Hungary, got ${lapText}`);

    // Verify takeover boundary markers and real pre-takeover stints/history render on Hungary L38
    await page.locator('[data-testid="takeover-boundary-trace"]').first().waitFor({ state: 'attached' });
    const hunTraceMeta = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="race-trace-chart"] svg')?.getBoundingClientRect();
      const tk = document.querySelector('[data-testid="trace-takeover-axis-label"]');
      const tkRect = tk?.getBoundingClientRect();
      const endLabels = Array.from(document.querySelectorAll('[data-testid="trace-end-label"]')).map((el) => {
        const r = el.getBoundingClientRect();
        return { text: (el.textContent ?? '').trim(), centerY: (r.top + r.bottom) / 2 };
      });
      const legend = document.querySelector('[data-testid="race-trace-chart"] .curve-legend')?.textContent ?? '';
      return {
        tkText: (tk?.textContent ?? '').trim(),
        tkRelY: tkRect && svg ? (tkRect.top + tkRect.bottom) / 2 - svg.top : 0,
        svgH: svg?.height ?? 0,
        endLabels,
        legend,
      };
    });
    assert(
      hunTraceMeta.tkText === '第38圈接管' && hunTraceMeta.tkRelY >= hunTraceMeta.svgH * 0.78,
      `Expected "第38圈接管" on bottom x-axis of Hungary RaceTraceChart, got ${JSON.stringify(hunTraceMeta)}`,
    );
    assert(
      hunTraceMeta.endLabels.length >= 3 &&
        hunTraceMeta.endLabels.every((l) => /^[+−-]?\d+\.\ds$/.test(l.text)),
      `Expected gap-only end labels without LEC/RUS/SAI on Hungary RaceTraceChart, got ${JSON.stringify(hunTraceMeta.endLabels)}`,
    );
    const hunSortedY = [...hunTraceMeta.endLabels].sort((a, b) => a.centerY - b.centerY);
    for (let i = 1; i < hunSortedY.length; i += 1) {
      assert(
        hunSortedY[i].centerY - hunSortedY[i - 1].centerY >= 9,
        `Expected staggered Hungary trace end labels (>=9px apart), got ${JSON.stringify(hunSortedY)}`,
      );
    }
    assert(
      hunTraceMeta.legend.includes('LEC') && hunTraceMeta.legend.includes('SAI'),
      `Expected driver abbreviations in Hungary trace legend, got "${hunTraceMeta.legend}"`,
    );
    await page.locator('[data-testid="takeover-boundary-stints"]').first().waitFor({ state: 'visible' });
    const stintSubText = await page.locator('[data-testid="stint-history-chart"]').innerText();
    assert(stintSubText.includes('L38接管'), `Expected L38 takeover marker in StintHistoryChart: ${stintSubText}`);
    const hunPreBars = await page.locator('.stint-bar.is-pretakeover').count();
    assert(hunPreBars >= 6, `Expected >=6 pre-takeover stint bars rendered, got ${hunPreBars}`);
    const hunFutureBars = await page.locator('[data-testid="stint-future-bar"]').count();
    assert(hunFutureBars >= 1, `Expected >=1 planned/predicted future stint bar on Hungary, got ${hunFutureBars}`);

    // Verify authentic FIA L38 LEC inventory via "下次用胎 ▾" menu (M exhausted -> disabled with 0, valid default S card)
    await page.locator('.desktop-dual-commands [data-testid="tyre-picker-toggle-drv-lec"]').click();
    await page.locator('.desktop-dual-commands [data-testid="tyre-picker-menu-drv-lec"]').waitFor({ state: 'visible' });
    const lecMedDisabled = await page.locator('.desktop-dual-commands [data-testid="tyre-drv-lec-M"]').isDisabled();
    assert(lecMedDisabled, 'Expected LEC Medium tyre button disabled on L38 Hungary (0 M remaining)');
    await page.locator('.desktop-dual-commands [data-testid="tyre-picker-toggle-drv-lec"]').click();
    await page.locator('.desktop-dual-commands [data-testid="tyre-picker-menu-drv-lec"]').waitFor({ state: 'hidden' });
    const predCardAText = await page.locator('[data-testid="pred-card-A"]').innerText();
    assert(predCardAText.includes('LEC → S'), `Expected Hungary LEC default prediction card on S, got: ${predCardAText}`);

    await page.locator('[data-testid="tyre-tab-table"]').click();
    const tableText = await page.locator('[data-testid="compound-strategy-table"]').innerText();
    assert(tableText.includes('0 套(耗尽)'), `Expected exhausted M row in compound table: ${tableText}`);

    await page.locator('[data-testid="tyre-tab-plans"]').click();
    const hunMultiText = await page.locator('[data-testid="multi-stop-plans"]').innerText();
    assert(hunMultiText.includes('25.5°C'), `Expected 25.5°C cold warning in Hungary: ${hunMultiText}`);

    const hungaryShot = path.join(OUT_DIR, 'sprint5-desktop-hungary.png');
    await page.screenshot({ path: hungaryShot, fullPage: false });

    // Also verify Monaco L16 takeover line & history render cleanly
    await page.goto(`${BASE_URL}?scenario=hist-2022-monaco-01`, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="takeover-boundary-trace"]').first().waitFor({ state: 'attached' });
    const monacoTakeoverLabel = (await page.locator('[data-testid="trace-takeover-axis-label"]').textContent())?.trim();
    assert(
      monacoTakeoverLabel === '第16圈接管',
      `Expected "第16圈接管" on Monaco RaceTraceChart x-axis, got "${monacoTakeoverLabel}"`,
    );
    await page.locator('[data-testid="takeover-boundary-stints"]').first().waitFor({ state: 'visible' });
    await ctx.close();

    return { allTabsCount, lapText, hunPreBars, hungaryShot };
  });
} finally {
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
      partA_publicDanube: partAResult,
      partB_previewHungary: partBResult,
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
    },
    null,
    2,
  ),
);
