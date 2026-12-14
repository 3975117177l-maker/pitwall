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
const FORBIDDEN_JARGON = ['同源', '内部日志', '已发生清洁圈', '静默归档', '分支初始化', '断崖'];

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
        return a.includes('出站') && b.includes('出站') && conflict.length > 10 && !a.includes('计算中');
      },
      null,
      { timeout: 10000 },
    );

    const cardAText = await page.locator('[data-testid="pred-card-A"]').innerText();
    const cardBText = await page.locator('[data-testid="pred-card-B"]').innerText();
    const conflictText = await page.locator('[data-testid="dual-conflict-bar"]').innerText();
    assert(cardAText.includes('VAN →') && cardBText.includes('SAT →'), `Dual cards missing VAN/SAT: ${cardAText} | ${cardBText}`);

    // Simultaneous pit windows for BOTH A and B without switching
    const winACount = await page.locator('[data-testid="pit-window-strip"] .pit-win-cell').count();
    const winBCount = await page.locator('[data-testid="pit-window-strip-B"] .pit-win-cell').count();
    assert(winACount === 3 && winBCount === 3, `Expected 3 pit window cells for both cars, got A=${winACount}, B=${winBCount}`);

    // Both Race Trace and Stint History visible immediately without clicking tabs
    await page.locator('[data-testid="race-trace-chart"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="stint-history-chart"]').waitFor({ state: 'visible' });

    // Run 10x briefly so simulated completed laps appear for Race Trace, Race Pace, and Stints
    await page.locator('[data-testid="speed-10x"]').click();
    await page.waitForTimeout(3200);
    await page.locator('[data-testid="pause-toggle-btn"]').click();

    // Verify RadioPanel is directly under TrackMap inside col-map on desktop, timing tower rightmost status column isn't clipped, & no forbidden dev jargon exists
    const layoutGeometry = await page.evaluate(() => {
      const mapEl = document.querySelector('.track-svg')?.getBoundingClientRect();
      const radioEl = document.querySelector('[data-testid="radio-list"]')?.getBoundingClientRect();
      const mapCol = document.querySelector('.col-map')?.getBoundingClientRect();
      const radioCol = document.querySelector('[data-testid="radio-list"]')?.closest('.col-map')?.getBoundingClientRect();
      const timingWrap = document.querySelector('.timing-table-wrap')?.getBoundingClientRect();
      const statusCell = document.querySelector('[data-testid="timing-table"] tbody tr .col-status')?.getBoundingClientRect();
      const stratPanel = document.querySelector('.strategy-panel');
      const degSvgEl = document.querySelector('.deg-svg')?.getBoundingClientRect();
      const degCardEl = document.querySelector('[data-testid="tyre-strategy-chart"]')?.getBoundingClientRect();
      const degPlotEl = document.querySelector('[data-testid="tyre-plot-baseline"]')?.getBoundingClientRect();
      const traceSvgEl = document.querySelector('.deg-svg-trace')?.getBoundingClientRect();
      const traceCardEl = document.querySelector('[data-testid="strategy-analytics-suite"]')?.getBoundingClientRect();
      const tracePlotEl = document.querySelector('[data-testid="trace-plot-baseline"]')?.getBoundingClientRect();
      const stintTrackEl = document.querySelector('.stint-track')?.getBoundingClientRect();
      const tyreCurLabel = document.querySelector('[data-testid="tyre-label-current-lap"]')?.textContent ?? '';
      const tyreStayLabel = document.querySelector('[data-testid="tyre-label-stay"]')?.textContent ?? '';
      const tyrePitLabel = document.querySelector('[data-testid="tyre-label-pit"]')?.textContent ?? '';
      const traceEndLabels = Array.from(document.querySelectorAll('[data-testid="trace-end-label"]')).map((el) => {
        const r = el.getBoundingClientRect();
        return { text: (el.textContent ?? '').trim(), top: r.top, bottom: r.bottom, centerY: (r.top + r.bottom) / 2 };
      });
      const takeoverLabelEl = document.querySelector('[data-testid="trace-takeover-axis-label"]');
      const takeoverLabelRect = takeoverLabelEl?.getBoundingClientRect();
      const traceLegendText = document.querySelector('[data-testid="race-trace-chart"] .curve-legend')?.textContent ?? '';
      const winARect = document.querySelector('[data-testid="pit-window-strip"]')?.getBoundingClientRect();
      const warmupARect = document.querySelector('[data-testid="candidate-warmup-hint-A"]')?.getBoundingClientRect();
      const warmupAText = document.querySelector('[data-testid="candidate-warmup-hint-A"]')?.textContent ?? '';
      const warmupBText = document.querySelector('[data-testid="candidate-warmup-hint-B"]')?.textContent ?? '';
      const tyreBadgeA = document.querySelector('[data-testid="tyre-thermal-badge-A"]')?.textContent?.trim() ?? '';
      const tyreBadgeB = document.querySelector('[data-testid="tyre-thermal-badge-B"]')?.textContent?.trim() ?? '';
      const tyreCardAText = document.querySelector('[data-testid="tyre-card-A"]')?.textContent?.trim() ?? '';
      const bottomCardAText = document.querySelector('.desktop-dual-commands [data-testid="car-card-drv-van"]')?.textContent ?? '';
      const bottomHasThermal = document.querySelectorAll('.desktop-dual-commands [data-testid^="cmd-thermal-"]').length;
      const tyreImpactA = document.querySelector('[data-testid="tyre-thermal-impact-A"]')?.textContent?.trim() ?? '';
      const tyreLegendText = document.querySelector('[data-testid="tyre-strategy-chart"] .curve-legend')?.textContent ?? '';
      const stintScrollEl = document.querySelector('[data-testid="stint-rows-scroll"]');
      const stintRowPositions = Array.from(document.querySelectorAll('[data-testid="stint-rows-scroll"] .stint-driver')).map((el) => {
        const m = (el.textContent ?? '').match(/P(\d+)/);
        return m ? Number(m[1]) : 0;
      });
      const timingPanelRect = document.querySelector('.timing-panel')?.getBoundingClientRect();
      const rivalPanelEl = document.querySelector('[data-testid="rival-analysis-panel"]');
      const rivalPanelRect = rivalPanelEl?.getBoundingClientRect();
      const initialRivalId = rivalPanelEl?.getAttribute('data-rival-id') ?? '';
      const rivalGapText = document.querySelector('[data-testid="rival-kpi-gap"]')?.textContent?.trim() ?? '';
      const rivalPaceText = document.querySelector('[data-testid="rival-kpi-pace"]')?.textContent?.trim() ?? '';
      const rivalCatchText = document.querySelector('[data-testid="rival-kpi-catch"]')?.textContent?.trim() ?? '';
      const rivalTyreText = document.querySelector('[data-testid="rival-tyre-strategy"]')?.textContent?.trim() ?? '';
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        mapBottom: mapEl ? Math.round(mapEl.bottom) : 0,
        radioTop: radioEl ? Math.round(radioEl.top) : 0,
        radioInColMap: Boolean(mapCol && radioCol),
        timingRightClipped: Boolean(timingWrap && statusCell && statusCell.right > timingWrap.right + 2),
        timingWrapRight: timingWrap ? Math.round(timingWrap.right) : 0,
        statusCellRight: statusCell ? Math.round(statusCell.right) : 0,
        stratScrollHeight: stratPanel ? stratPanel.scrollHeight : 0,
        stratClientHeight: stratPanel ? stratPanel.clientHeight : 0,
        degSvgH: degSvgEl ? Math.round(degSvgEl.height) : 0,
        degWidthFill: degSvgEl && degCardEl ? degSvgEl.width / Math.max(1, degCardEl.width) : 0,
        degPlotFill: degPlotEl && degSvgEl ? degPlotEl.width / Math.max(1, degSvgEl.width) : 0,
        traceSvgH: traceSvgEl ? Math.round(traceSvgEl.height) : 0,
        traceWidthFill: traceSvgEl && traceCardEl ? traceSvgEl.width / Math.max(1, traceCardEl.width) : 0,
        tracePlotFill: tracePlotEl && traceSvgEl ? tracePlotEl.width / Math.max(1, traceSvgEl.width) : 0,
        stintTrackH: stintTrackEl ? Math.round(stintTrackEl.height) : 0,
        tyreCurLabel,
        tyreStayLabel,
        tyrePitLabel,
        traceEndLabels,
        takeoverAxisText: (takeoverLabelEl?.textContent ?? '').trim(),
        takeoverAxisRelY:
          takeoverLabelRect && traceSvgEl
            ? (takeoverLabelRect.top + takeoverLabelRect.bottom) / 2 - traceSvgEl.top
            : 0,
        traceLegendText,
        pitWinAboveWarmup: Boolean(winARect && warmupARect && winARect.top < warmupARect.top),
        warmupAText,
        warmupBText,
        tyreBadgeA,
        tyreBadgeB,
        tyreCardAText,
        bottomCardAText,
        bottomHasThermal,
        tyreImpactA,
        tyreLegendText,
        stintRowCount: stintRowPositions.length,
        stintSorted: stintRowPositions.every((p, idx) => idx === 0 || p >= stintRowPositions[idx - 1]),
        stintScrollable: Boolean(stintScrollEl && stintScrollEl.scrollHeight > stintScrollEl.clientHeight + 4),
        rivalBelowTiming: Boolean(timingPanelRect && rivalPanelRect && rivalPanelRect.top >= timingPanelRect.bottom - 2),
        initialRivalId,
        rivalGapText,
        rivalPaceText,
        rivalCatchText,
        rivalTyreText,
        visibleText: document.body.innerText,
      };
    });

    assert(
      layoutGeometry.scrollWidth <= layoutGeometry.innerWidth &&
        layoutGeometry.scrollHeight <= layoutGeometry.innerHeight,
      `Desktop overflow on polished UI: scroll=${layoutGeometry.scrollWidth}x${layoutGeometry.scrollHeight}, inner=${layoutGeometry.innerWidth}x${layoutGeometry.innerHeight}`,
    );
    assert(
      layoutGeometry.stratScrollHeight <= layoutGeometry.stratClientHeight + 2,
      `Right strategy panel vertical clipping: scroll=${layoutGeometry.stratScrollHeight}, client=${layoutGeometry.stratClientHeight}`,
    );
    assert(
      layoutGeometry.degSvgH >= 90 && layoutGeometry.traceSvgH >= 122,
      `Expected taller compact charts (deg>=90, trace>=122), got deg=${layoutGeometry.degSvgH}, trace=${layoutGeometry.traceSvgH}`,
    );
    assert(
      layoutGeometry.stintRowCount === 20 && layoutGeometry.stintSorted && layoutGeometry.stintScrollable,
      `Expected all 20 cars sorted & independently scrollable in StintHistory, got count=${layoutGeometry.stintRowCount}, sorted=${layoutGeometry.stintSorted}, scrollable=${layoutGeometry.stintScrollable}`,
    );
    assert(
      layoutGeometry.rivalBelowTiming &&
        layoutGeometry.initialRivalId &&
        layoutGeometry.rivalGapText.length > 4 &&
        layoutGeometry.rivalPaceText.length > 4 &&
        layoutGeometry.rivalCatchText.length > 4 &&
        layoutGeometry.rivalTyreText.includes('停站'),
      `Expected RivalAnalysisPanel below TimingTower with gap/pace/catch/tyre intel, got ${JSON.stringify({
        below: layoutGeometry.rivalBelowTiming,
        rivalId: layoutGeometry.initialRivalId,
        gap: layoutGeometry.rivalGapText,
        pace: layoutGeometry.rivalPaceText,
        catch: layoutGeometry.rivalCatchText,
        tyre: layoutGeometry.rivalTyreText,
      })}`,
    );
    // Click another competitor row in TimingTower and verify RivalAnalysisPanel switches live!
    const switchTargetId = layoutGeometry.initialRivalId === 'drv-sil' ? 'drv-bec' : 'drv-sil';
    await page.locator(`[data-testid="timing-row-${switchTargetId}"]`).click();
    const switchedRivalId = await page.locator('[data-testid="rival-analysis-panel"]').getAttribute('data-rival-id');
    assert(
      switchedRivalId === switchTargetId,
      `Clicking timing row ${switchTargetId} should switch RivalAnalysisPanel target, got ${switchedRivalId}`,
    );
    // Reset back to nearest rival for clean default screenshot
    await page.locator('[data-testid="rival-reset-auto"]').click();
    assert(
      layoutGeometry.degWidthFill >= 0.92 &&
        layoutGeometry.degPlotFill >= 0.8 &&
        layoutGeometry.traceWidthFill >= 0.92 &&
        layoutGeometry.tracePlotFill >= 0.8,
      `Expected charts to fill card width cleanly, got degFill=${layoutGeometry.degWidthFill.toFixed(2)}/${layoutGeometry.degPlotFill.toFixed(2)}, traceFill=${layoutGeometry.traceWidthFill.toFixed(2)}/${layoutGeometry.tracePlotFill.toFixed(2)}`,
    );
    assert(
      layoutGeometry.stintTrackH >= 19,
      `Expected taller stint track >=19px, got ${layoutGeometry.stintTrackH}`,
    );
    assert(
      layoutGeometry.tyreCurLabel.includes('当前圈') &&
        layoutGeometry.tyreStayLabel.includes('继续用当前胎') &&
        layoutGeometry.tyrePitLabel.includes('现在换胎'),
      `Missing direct on-chart comparison labels: ${layoutGeometry.tyreCurLabel} | ${layoutGeometry.tyreStayLabel} | ${layoutGeometry.tyrePitLabel}`,
    );
    assert(
      layoutGeometry.traceEndLabels.length >= 2 &&
        layoutGeometry.traceEndLabels.every((l) => /^[+−-]?\d+\.\ds$/.test(l.text)),
      `Expected gap-only trace end labels without driver codes, got ${JSON.stringify(layoutGeometry.traceEndLabels)}`,
    );
    const sortedEndY = [...layoutGeometry.traceEndLabels].sort((a, b) => a.centerY - b.centerY);
    for (let i = 1; i < sortedEndY.length; i += 1) {
      assert(
        sortedEndY[i].centerY - sortedEndY[i - 1].centerY >= 9,
        `Expected staggered trace end labels (>=9px apart), got ${JSON.stringify(sortedEndY)}`,
      );
    }
    if (layoutGeometry.takeoverAxisText) {
      assert(
        /^第\d+圈接管$/.test(layoutGeometry.takeoverAxisText) &&
          layoutGeometry.takeoverAxisRelY >= layoutGeometry.traceSvgH * 0.78,
        `Expected takeover label on bottom x-axis, got text="${layoutGeometry.takeoverAxisText}", relY=${layoutGeometry.takeoverAxisRelY}/${layoutGeometry.traceSvgH}`,
      );
    }
    assert(
      layoutGeometry.pitWinAboveWarmup,
      'Expected pit window options (net time delta + rejoin position) to appear above secondary warmup note',
    );
    assert(
      layoutGeometry.warmupAText.includes('升温') && layoutGeometry.warmupBText.includes('升温'),
      `Expected candidate out-lap warmup hint inside A/B pit prediction cards, got A="${layoutGeometry.warmupAText}" B="${layoutGeometry.warmupBText}"`,
    );
    assert(
      !layoutGeometry.tyreLegendText.includes('升温约'),
      `Candidate warmup text should live in pit prediction card, not tyre curve legend: "${layoutGeometry.tyreLegendText}"`,
    );
    assert(
      ['偏冷', '升温中', '理想', '过热'].includes(layoutGeometry.tyreBadgeA) &&
        ['偏冷', '升温中', '理想', '过热'].includes(layoutGeometry.tyreBadgeB),
      `Expected A/B tyre corner thermal badges, got A="${layoutGeometry.tyreBadgeA}" B="${layoutGeometry.tyreBadgeB}"`,
    );
    assert(
      /磨损\d+%/.test(layoutGeometry.tyreCardAText) && !/余\d+%/.test(layoutGeometry.tyreCardAText),
      `Expected right tyre card to show direct 磨损 X% instead of 余 X%, got "${layoutGeometry.tyreCardAText}"`,
    );
    assert(
      layoutGeometry.bottomHasThermal === 0 && !layoutGeometry.bottomCardAText.includes('磨损'),
      `Bottom command bar should stay free of redundant tyre wear/thermal badges, got "${layoutGeometry.bottomCardAText}"`,
    );
    // Verify tap/hover details on tyre curve and stint bars
    await page.locator('[data-testid="tyre-detail-toggle"]').click();
    await page.locator('[data-testid="tyre-detail-panel"]').waitFor({ state: 'visible' });
    const tyreDetailText = await page.locator('[data-testid="tyre-detail-panel"]').innerText();
    assert(
      tyreDetailText.includes('衰减阈值') && tyreDetailText.includes('干湿交叉'),
      `Expected exact thresholds inside tyre detail drawer, got "${tyreDetailText}"`,
    );
    await page.locator('[data-testid="tyre-detail-toggle"]').click();
    const degSvgBox = await page.locator('.deg-svg').boundingBox();
    assert(degSvgBox, 'Missing tyre deg SVG bounding box');
    await page.mouse.move(degSvgBox.x + degSvgBox.width * 0.65, degSvgBox.y + degSvgBox.height * 0.5);
    await page.locator('[data-testid="tyre-hover-tooltip"]').waitFor({ state: 'visible' });
    await page.mouse.move(4, 4);
    await page.locator('[data-testid="stint-history-chart"] .stint-bar').first().click();
    await page.locator('[data-testid="stint-detail-readout"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="stint-history-chart"] .stint-bar').first().click();

    assert(
      /[A-Z]{3}/.test(layoutGeometry.traceLegendText),
      `Expected driver abbreviations in trace legend, got "${layoutGeometry.traceLegendText}"`,
    );
    // Hover over trace chart and verify driver abbreviations appear in hover tooltip & readout
    const traceSvgBox = await page.locator('.deg-svg-trace').boundingBox();
    assert(traceSvgBox, 'Missing trace SVG bounding box');
    await page.mouse.move(traceSvgBox.x + traceSvgBox.width * 0.55, traceSvgBox.y + traceSvgBox.height * 0.45);
    await page.locator('[data-testid="trace-hover-tooltip"]').waitFor({ state: 'visible' });
    const hoverTipText = await page.locator('[data-testid="trace-hover-tooltip"]').textContent();
    assert(/[A-Z]{3}/.test(hoverTipText ?? ''), `Expected driver codes in trace hover tooltip, got "${hoverTipText}"`);
    await page.mouse.move(4, 4);
    assert(
      !layoutGeometry.timingRightClipped,
      `Timing tower rightmost status column clipped: wrapRight=${layoutGeometry.timingWrapRight}, statusRight=${layoutGeometry.statusCellRight}`,
    );
    assert(layoutGeometry.radioInColMap, 'Expected RadioPanel inside center .col-map below TrackMap');
    assert(
      layoutGeometry.radioTop >= layoutGeometry.mapBottom - 8,
      `Expected RadioPanel below TrackMap SVG, got mapBottom=${layoutGeometry.mapBottom}, radioTop=${layoutGeometry.radioTop}`,
    );

    for (const term of FORBIDDEN_JARGON) {
      assert(!layoutGeometry.visibleText.includes(term), `Forbidden dev jargon "${term}" leaked into player UI`);
    }

    const shotPitwallDefault = path.join(OUT_DIR, 'sprint4-polish-desktop-riviera-pitwall.png');
    await page.screenshot({ path: shotPitwallDefault, fullPage: false });

    // Switch Trend chart to Race Pace cleanly, then back to Trace
    await page.locator('[data-testid="analytics-tab-pace"]').click();
    await page.locator('[data-testid="race-pace-chart"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="analytics-tab-trace"]').click();

    // Open & capture Expanded Analytics Modal
    await page.locator('[data-testid="expand-analytics-btn"]').click();
    await page.locator('[data-testid="expanded-analytics-modal"]').waitFor({ state: 'visible' });
    const shotModal = path.join(OUT_DIR, 'sprint4-polish-desktop-modal.png');
    await page.screenshot({ path: shotModal, fullPage: false });
    await page.locator('[data-testid="close-analytics-btn"]').click();
    await ctx.close();

    // 2. Medium desktop breakpoint 840x900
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
        return a.includes('出站') && !a.includes('计算中');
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

    const shotMobileMap = path.join(OUT_DIR, 'sprint4-polish-mobile-map.png');
    await mPage.locator('.track-svg').waitFor({ state: 'visible' });
    await mPage.screenshot({ path: shotMobileMap, fullPage: false });

    await mPage.locator('[data-testid="mobile-tab-intel"]').click();
    await mPage.locator('[data-testid="radio-list"]').waitFor({ state: 'visible' });

    await mPage.locator('[data-testid="mobile-tab-strategy"]').click();
    await mPage.locator('[data-testid="pred-card-B"]').waitFor({ state: 'visible' });
    await mPage.locator('[data-testid="pit-window-strip-B"]').waitFor({ state: 'visible' });
    await mPage.locator('[data-testid="race-trace-chart"]').waitFor({ state: 'visible' });
    await mPage.locator('[data-testid="stint-history-chart"]').waitFor({ state: 'visible' });
    await mPage.waitForFunction(
      () => {
        const a = document.querySelector('[data-testid="pred-card-A"]')?.textContent ?? '';
        return a.includes('出站') && !a.includes('计算中');
      },
      null,
      { timeout: 10000 },
    );

    const mobileDim = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(mobileDim.scrollWidth <= mobileDim.innerWidth, `Mobile strategy overflow: ${JSON.stringify(mobileDim)}`);
    const shotMobileStrategy = path.join(OUT_DIR, 'sprint4-polish-mobile-strategy.png');
    await mPage.screenshot({ path: shotMobileStrategy, fullPage: false });
    await mobCtx.close();

    return {
      desktopSize: {
        scrollWidth: layoutGeometry.scrollWidth,
        innerWidth: layoutGeometry.innerWidth,
        scrollHeight: layoutGeometry.scrollHeight,
        innerHeight: layoutGeometry.innerHeight,
        mapBottom: layoutGeometry.mapBottom,
        radioTop: layoutGeometry.radioTop,
      },
      mobileDim,
      conflictText,
      screenshots: [shotPitwallDefault, shotModal, shotMobileMap, shotMobileStrategy],
    };
  });

  // Part B: Preview Build with rotated MIT GeoJSON Monaco + enlarged track viewport ratio check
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
    assert(subtitle.includes('蒙特卡洛街道赛'), `Expected readable Monaco circuit title, got ${subtitle}`);
    assert(!subtitle.includes('MIT GeoJSON'), `Should not expose raw MIT GeoJSON tag in player subtitle, got ${subtitle}`);
    assert(!cardText.includes('7 台半雨胎起步'), 'Stale inaccurate phrasing leaked into briefing card');
    assert(cardText.includes('中游 7 车已率先切入半雨胎'), 'Expected factual Monaco briefing copy');

    await page.locator('[data-testid="start-race-btn"]').click();
    await page.locator('[data-testid="pred-card-A"]').waitFor({ state: 'visible' });
    await page.waitForTimeout(900);

    const monacoMetrics = await page.evaluate(() => {
      const wrap = document.querySelector('.map-canvas-wrap')?.getBoundingClientRect();
      const paths = Array.from(document.querySelectorAll('.track-svg path'));
      const mainTrackPath = paths[1]?.getBoundingClientRect();
      const svgEl = document.querySelector('.track-svg');
      return {
        viewBox: svgEl?.getAttribute('viewBox'),
        wrapW: wrap ? Math.round(wrap.width) : 0,
        wrapH: wrap ? Math.round(wrap.height) : 0,
        trackW: mainTrackPath ? Math.round(mainTrackPath.width) : 0,
        trackH: mainTrackPath ? Math.round(mainTrackPath.height) : 0,
        fillRatioW: wrap && mainTrackPath ? Number((mainTrackPath.width / wrap.width).toFixed(2)) : 0,
        fillRatioH: wrap && mainTrackPath ? Number((mainTrackPath.height / wrap.height).toFixed(2)) : 0,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      };
    });

    assert(
      monacoMetrics.fillRatioW >= 0.72 || monacoMetrics.fillRatioH >= 0.72,
      `Expected enlarged Monaco track fill ratio >= 0.72 in map viewport, got ${JSON.stringify(monacoMetrics)}`,
    );
    assert(
      monacoMetrics.scrollWidth <= monacoMetrics.innerWidth &&
        monacoMetrics.scrollHeight <= monacoMetrics.innerHeight,
      `Monaco desktop overflow: ${JSON.stringify(monacoMetrics)}`,
    );

    const shotMonacoMap = path.join(OUT_DIR, 'sprint4-polish-desktop-monaco-pitwall.png');
    await page.screenshot({ path: shotMonacoMap, fullPage: false });
    await ctx.close();
    return { subtitle, monacoMetrics, shotMonacoMap };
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
