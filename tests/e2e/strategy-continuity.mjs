import assert from 'node:assert/strict';
import path from 'node:path';

const carA = 'drv-lec';
const carB = 'drv-sai';

async function setPaused(page, paused) {
  const toggle = page.getByTestId('pause-toggle-btn');
  if (await toggle.getAttribute('data-paused') !== String(paused)) await toggle.click();
  assert.equal(await toggle.getAttribute('data-paused'), String(paused));
}

async function runForLap(page, speed) {
  const lap = Number((await page.getByTestId('lap-counter').innerText()).split('/')[0]);
  await page.getByTestId(`speed-${speed}x`).click();
  await setPaused(page, false);
  await page.waitForFunction((previous) => {
    const lapCounter = document.querySelector('[data-testid="lap-counter"]');
    return Number(lapCounter?.textContent.split('/')[0]) > previous;
  }, lap, { timeout: 30_000 });
  return lap;
}

async function startPaused(page, url, location, waitForLive) {
  await page.goto(`${url}?scenario=hist-2022-${location}-01&ff_save=0`);
  await page.getByTestId('start-race-btn').click();
  await waitForLive(page);
  await setPaused(page, true);
  const autoPause = page.getByTestId('auto-pause-toggle');
  if ((await autoPause.innerText()).trim().endsWith('开')) await autoPause.click();
}

async function selectDockTyre(dock, driver, compound) {
  await dock.getByTestId(`tyre-picker-toggle-${driver}`).click();
  const option = dock.getByTestId(`tyre-${driver}-${compound}`);
  assert(await option.isEnabled(), `${driver} must have a spare ${compound} tyre in this fixture`);
  await option.click();
  await dock.getByTestId(`tyre-picker-menu-${driver}`).waitFor({ state: 'hidden' });
}

async function waitForPrediction(page, tile, compound) {
  await page.locator(`[data-testid="${tile}"][data-predicted-compound="${compound}"]`).waitFor();
}

async function remember(page, ids) {
  await page.evaluate((ids) => {
    window.__continuityNodes = Object.fromEntries(ids.map((id) => [id, document.querySelector(`[data-testid="${id}"]`)]));
  }, ids);
}

async function assertSameNodes(page) {
  const remounted = await page.evaluate(() => Object.entries(window.__continuityNodes).flatMap(([id, node]) =>
    node && document.querySelector(`[data-testid="${id}"]`) === node ? [] : [id],
  ));
  assert.deepEqual(remounted, [], 'Open analysis DOM nodes survive every update');
}

function formatGain(option) {
  if (!option?.valid || option.rejoinPosition === null || option.netGainVsStayOutMs === null) return '—';
  const gain = option.netGainVsStayOutMs;
  if (Math.abs(gain) < 50) return '0.0s';
  return `${gain > 0 ? '省' : '慢'}${Math.abs(gain / 1000).toFixed(1)}s`;
}

async function measureTyreLayout(page) {
  return page.evaluate(() => {
    const stage = document.querySelector('[data-testid="tyre-tab-stage"]');
    const card = document.querySelector('.tyre-strategy-card');
    const trend = document.querySelector('[data-testid="strategy-analytics-suite"]');
    const tableWrap = document.querySelector('.compound-table-wrap');
    return {
      stageH: stage ? stage.getBoundingClientRect().height : 0,
      cardH: card ? card.getBoundingClientRect().height : 0,
      trendTop: trend ? trend.getBoundingClientRect().top : 0,
      tableOverflow: tableWrap ? Math.max(0, tableWrap.scrollHeight - tableWrap.clientHeight) : 0,
    };
  });
}

function assertLayoutSteady(base, current, label) {
  const stageDrift = Math.abs(current.stageH - base.stageH);
  const cardDrift = Math.abs(current.cardH - base.cardH);
  const trendDrift = Math.abs(current.trendTop - base.trendTop);
  assert(stageDrift <= 1, `${label}: tyre-tab-stage height drifted by ${stageDrift.toFixed(2)}px`);
  assert(cardDrift <= 1, `${label}: tyre-strategy-card height drifted by ${cardDrift.toFixed(2)}px`);
  assert(trendDrift <= 1, `${label}: strategy-analytics-suite top drifted by ${trendDrift.toFixed(2)}px`);
  return Math.max(stageDrift, cardDrift, trendDrift);
}

async function desktopComparison(page, baseUrl, outDir, waitForLive) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const probe = { hold: false, release: null, latest: null };
    window.__strategyWorkerProbe = probe;
    window.Worker = class extends NativeWorker {
      set onmessage(handler) {
        super.onmessage = (event) => {
          if (event.data.type === 'PREDICTION') {
            if (probe.hold) {
              probe.release = () => handler.call(this, event);
              return;
            }
            probe.latest = event.data.prediction;
          }
          handler.call(this, event);
        };
      }
    };
  });
  await startPaused(page, baseUrl, 'hungary', waitForLive);
  await waitForPrediction(page, 'pred-card-A', 'S');
  const get = (id) => page.getByTestId(id);
  const dock = page.locator('.desktop-dual-commands');
  const detail = get('tyre-detail-panel');
  const wetness = get('wetness-crossover-popover');
  const weather = get('weather-outlook-detail');
  const status = get('strategy-prediction-status');
  const pitValues = get('pit-window-strip').locator('.pit-win-val');
  const tyreChart = get('tyre-strategy-chart');
  const compoundCurve = tyreChart.locator('polyline[stroke-dasharray="4 2.5"]');
  const trend = get('strategy-analytics-suite');

  await get('tyre-card-A').click();
  const baseLayout = await measureTyreLayout(page);
  assert(baseLayout.stageH >= 138, `Expected unified tyre-tab-stage height >= 138px, got ${baseLayout.stageH}`);
  let maxLayoutDrift = 0;
  await get('tyre-detail-toggle').click();
  maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, await measureTyreLayout(page), 'open tyre detail'));
  await get('wetness-crossover-toggle').click();
  await page.getByText(/^气象预报 · 未来/).click();
  await trend.getByTestId('trace-ref-carA').click();
  await trend.getByTestId('analytics-tab-pace').click();
  await get('radio-filter-player').click();
  await get('timing-row-drv-ver').click();
  const stintBar = trend.getByTestId('stint-history-chart').locator('.stint-bar[title^="LEC"]:not(.is-pretakeover)').first();
  await stintBar.click();
  const stintReadout = trend.getByTestId('stint-detail-readout');
  assert.match(await stintReadout.innerText(), /^LEC /);
  const rival = get('rival-analysis-panel');
  assert.equal(await rival.getAttribute('data-rival-id'), 'drv-ver');
  const persistentIds = ['tyre-detail-panel', 'wetness-crossover-popover', 'weather-outlook-detail',
    'race-pace-chart', 'stint-detail-readout', 'rival-analysis-panel', 'timing-detail-drv-ver', 'radio-list'];
  await remember(page, persistentIds);
  const softCurve = await compoundCurve.getAttribute('points');
  const softNet = await pitValues.allTextContents();
  assert(softNet.some((value) => value !== '—'), 'Soft tyres have a live net time comparison');

  // Hold a real worker result while changing both candidates. The stale result must be
  // visible during the wait, but the newly returned obsolete result must be ignored.
  await page.evaluate(() => { window.__strategyWorkerProbe.hold = true; });
  await selectDockTyre(dock, carA, 'H');
  await page.waitForFunction(() => window.__strategyWorkerProbe.release !== null);
  assert.match(await status.textContent(), /更新中 · 上次 S\/S/);
  assert.equal(await get('pred-card-A').getAttribute('data-candidate-compound'), 'H');
  assert.equal(await get('pred-card-A').getAttribute('data-predicted-compound'), 'S');
  assert.deepEqual(await pitValues.allTextContents(), softNet);
  assert.notEqual(await compoundCurve.getAttribute('points'), softCurve, 'Candidate tyre curve changes before worker delivery');
  assert.match(await detail.textContent(), /H 胎库存/);
  assert.match(await get('candidate-warmup-hint-A').textContent(), /H.*升温/);

  await selectDockTyre(dock, carB, 'H');
  assert.match(await get('tyre-card-A').getAttribute('class'), /\bactive\b/, 'Editing B via dock preserves analysis on A');
  assert.equal(await trend.getByTestId('analytics-tab-pace').getAttribute('aria-selected'), 'true');
  await assertSameNodes(page);
  await page.evaluate(() => {
    window.__strategyWorkerProbe.hold = false;
    window.__strategyWorkerProbe.release();
  });
  await waitForPrediction(page, 'pred-card-A', 'H');
  await waitForPrediction(page, 'pred-card-B', 'H');
  assert((await page.evaluate(() => window.__pitwallPerf.droppedStaleResponses)) > 0, 'Obsolete worker result was discarded');
  const hardNet = await pitValues.allTextContents();
  const workerNet = await page.evaluate(() => window.__strategyWorkerProbe.latest.carA.pitWindowComparison);
  assert.deepEqual(hardNet, workerNet.map(formatGain), 'Fresh net deltas come from the new worker result');
  assert.notDeepEqual(hardNet, softNet, 'Hard and soft give different net deltas');

  await get('tyre-card-B').click();
  assert.match(await tyreChart.getByTestId('tyre-label-pit').textContent(), /\(H\)/);
  assert.match(await get('tyre-card-B').getAttribute('class'), /\bactive\b/);
  await get('tyre-card-A').click();
  const stintBeforeLap = await stintReadout.innerText();
  await runForLap(page, 10);
  await setPaused(page, true);
  assert.notEqual(await stintReadout.innerText(), stintBeforeLap, 'Pinned stint readout follows the same stint into the next lap');
  await get('box-btn-drv-lec').first().click();
  await runForLap(page, 10);
  await page.waitForFunction(() => /已完成 [1-9]\d* 停/.test(
    document.querySelector('.desktop-dual-commands [data-testid="pit-status-drv-lec"]')?.textContent ?? '',
  ), null, { timeout: 30_000 });
  await setPaused(page, true);
  assert.equal(await trend.getByTestId('analytics-tab-pace').getAttribute('aria-selected'), 'true');
  assert.equal(await rival.getAttribute('data-rival-id'), 'drv-ver');
  assert.match(await get('radio-filter-player').getAttribute('class'), /\bactive\b/);
  for (const surface of [detail, wetness, weather, trend.getByTestId('race-pace-chart')]) {
    assert(await surface.isVisible(), 'Analysis stays visible after tyre edits, playback, lap change and pit stop');
  }
  await assertSameNodes(page);
  assert.match(await stintReadout.innerText(), /^LEC /, 'Pinned stint detail survives the live pit stop');
  await stintBar.click();
  await page.mouse.move(5, 5);
  await stintReadout.waitFor({ state: 'hidden' });
  await trend.getByTestId('analytics-tab-trace').click();
  assert.match(await trend.getByTestId('trace-ref-carA').getAttribute('class'), /\bactive\b/);
  const checks = [];
  const preTabLayout = await measureTyreLayout(page);
  maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, preTabLayout, 'before tab switches'));
  for (const [tab, panel, compound] of [['table', 'compound-strategy-table', 'S'], ['plans', 'multi-stop-plans', 'H']]) {
    await get(`tyre-tab-${tab}`).click();
    const afterSwitchLayout = await measureTyreLayout(page);
    maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, afterSwitchLayout, `switch to ${tab}`));
    if (tab === 'table') {
      assert.equal(afterSwitchLayout.tableOverflow, 0, 'All 5 compounds fit inside unified Five-Tyre table without clipping');
    }
    await remember(page, [panel, 'wetness-crossover-popover', 'weather-outlook-detail']);
    await selectDockTyre(dock, carB, compound);
    await waitForPrediction(page, 'pred-card-B', compound);
    assert(await get(panel).isVisible());
    assert.equal(await get(`tyre-tab-${tab}`).getAttribute('aria-selected'), 'true');
    if (tab === 'table') {
      await get('tyre-card-B').click();
      assert.match(await get(panel).locator('.is-target-comp').innerText(), /^S\s/);
    }
    maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, await measureTyreLayout(page), `after ${tab} candidate edit`));
    await assertSameNodes(page);
    checks.push(tab);
  }

  await runForLap(page, 20);
  await get('expand-analytics-btn').click();
  const modal = get('expanded-analytics-modal');
  const modalTyre = modal.getByTestId('analytics-candidate-tyre');
  await modal.getByTestId('analytics-driver-A').click();
  const modalCurve = modal.locator('svg[aria-label^="轮胎圈速变化"] polyline[stroke-dasharray="4 2.5"]');
  await modalTyre.selectOption('S');
  await waitForPrediction(page, 'modal-pred-card-A', 'S');
  assert.match(await modal.getByTestId('tyre-label-pit').textContent(), /\(S\)/);
  const modalSoftCurve = await modalCurve.getAttribute('points');
  await modal.getByTestId('analytics-driver-B').click();
  const modalH = await modalCurve.getAttribute('points');
  assert.notEqual(modalH, modalSoftCurve);
  await remember(page, ['expanded-analytics-modal', 'analytics-candidate-tyre', 'modal-pred-card-B']);
  await modalTyre.selectOption('S');
  await waitForPrediction(page, 'modal-pred-card-B', 'S');
  assert.notEqual(await modalCurve.getAttribute('points'), modalH);
  await modalTyre.selectOption('H');
  await waitForPrediction(page, 'modal-pred-card-B', 'H');
  assert.equal(await modal.getByTestId('analytics-driver-B').getAttribute('aria-pressed'), 'true');
  const modalLap = await modal.locator('h2').textContent();
  await page.waitForFunction((previous) => document.querySelector('#expanded-analytics-title')?.textContent !== previous,
    modalLap, { timeout: 30_000 });
  await assertSameNodes(page);
  assert.match(await modal.getByTestId('trace-ref-carA').getAttribute('class'), /\bactive\b/);
  assert(await modal.getByTestId('stint-rows-scroll').evaluate((element) => element.clientHeight > 0), 'Expanded stint bars are visible');
  const modalShot = path.join(outDir, 'strategy-continuity-hungary-modal.png');
  await page.screenshot({ path: modalShot, animations: 'disabled' });

  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await get('pause-menu-modal').count(), 0, 'Escape dismisses analytics without opening Pause');
  assert.equal(await get('pause-toggle-btn').getAttribute('data-paused'), 'false');
  assert.equal(await get('tyre-tab-plans').getAttribute('aria-selected'), 'true');
  assert(await wetness.isVisible() && await weather.isVisible());
  assert(await get('expand-analytics-btn').evaluate((element) => element === document.activeElement));
  await setPaused(page, true);
  await get('expand-analytics-btn').click();
  await modal.getByTestId('close-analytics-btn').click();
  await modal.waitFor({ state: 'hidden' });
  await get('expand-analytics-btn').click();
  await modal.waitFor();
  await page.mouse.click(5, 5);
  await modal.waitFor({ state: 'hidden' });

  // Escape first closes the dock menu, leaving non-modal analysis intact.
  await dock.getByTestId(`tyre-picker-toggle-${carA}`).click();
  await page.keyboard.press('Escape');
  await dock.getByTestId(`tyre-picker-menu-${carA}`).waitFor({ state: 'hidden' });
  assert(await wetness.isVisible() && await weather.isVisible());
  await get('wetness-crossover-toggle').click();
  await wetness.waitFor({ state: 'hidden' });
  await page.getByText(/^气象预报 · 未来/).click();
  await weather.waitFor({ state: 'hidden' });
  await get('tyre-tab-curves').click();
  maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, await measureTyreLayout(page), 'return to curves'));
  assert(await detail.isVisible(), 'Switching away from Curves retains its open details');
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  maxLayoutDrift = Math.max(maxLayoutDrift, assertLayoutSteady(baseLayout, await measureTyreLayout(page), 'close tyre detail'));
  assert.equal(await get('pause-menu-modal').count(), 0);

  await get('wetness-crossover-toggle').click();
  await get('pitwall-menu-btn').click();
  await get('pause-abandon-btn').click();
  await get('pause-confirm-abandon-home-btn').click();
  await get('race-lobby').waitFor();
  assert.equal(await wetness.count(), 0, 'Leaving the race disposes analysis state');
  return { scenario: 'Hungary', liveSpeeds: [10, 20], pitStop: true, tabs: ['curves', ...checks, 'pace', 'trace'],
    delayedWorker: true, obsoleteWorkerRejected: true, modalClose: ['Escape', 'button', 'backdrop'], modalShot,
    tyreTabStability: { baseStageH: Number(baseLayout.stageH.toFixed(1)), maxDriftPx: Number(maxLayoutDrift.toFixed(2)) } };
}

async function mobileComparison(page, baseUrl, outDir, waitForLive) {
  await startPaused(page, baseUrl, 'monaco', waitForLive);
  const get = (id) => page.getByTestId(id);
  const dock = page.locator('.mobile-commands');
  const weather = get('weather-outlook-detail');
  await page.getByText(/^气象预报 · 未来/).click();
  const initialWeather = await weather.textContent();
  await get('mobile-tab-timing').click();
  await get('timing-row-drv-ver').click();
  const expandedTiming = get('timing-detail-drv-ver');
  await expandedTiming.waitFor();
  await get(`mobile-car-tab-${carB}`).click();
  await selectDockTyre(dock, carB, 'M');
  assert(await expandedTiming.isVisible());
  const rival = get('rival-analysis-panel');
  assert.equal(await rival.getAttribute('data-rival-id'), 'drv-ver');
  await get('mobile-tab-intel').click();
  await get('radio-filter-rival').click();
  await get('mobile-tab-strategy').click();
  await waitForPrediction(page, 'pred-card-B', 'M');
  await get('tyre-detail-toggle').click();
  await get('wetness-crossover-toggle').click();
  await get(`mobile-car-tab-${carA}`).click();
  await selectDockTyre(dock, carA, 'I');
  await selectDockTyre(dock, carA, 'S');
  await waitForPrediction(page, 'pred-card-A', 'S');
  await remember(page, ['tyre-detail-panel', 'wetness-crossover-popover', 'weather-outlook-detail',
    'timing-detail-drv-ver', 'radio-list']);
  await runForLap(page, 20);
  // Rain and track temperature follow the scenario's weather schedule, not lap boundaries.
  await page.waitForFunction((previous) =>
    document.querySelector('[data-testid="weather-outlook-detail"]')?.textContent !== previous,
  initialWeather, { timeout: 30_000 });
  await setPaused(page, true);
  assert.match(await get('tyre-detail-panel').textContent(), /S 胎库存/);
  assert(await get('wetness-crossover-popover').isVisible());
  await assertSameNodes(page);
  await get('mobile-tab-timing').click();
  assert(await expandedTiming.isVisible());
  assert.equal(await rival.getAttribute('data-rival-id'), 'drv-ver');
  await get('mobile-tab-intel').click();
  assert.match(await get('radio-filter-rival').getAttribute('class'), /\bactive\b/);
  await get('mobile-tab-map').click();
  assert(await weather.isVisible());
  assert.notEqual(await weather.textContent(), initialWeather, 'Live weather values update in the open disclosure');
  await get('mobile-tab-strategy').click();
  assert(await get('tyre-detail-panel').isVisible());
  await get('expand-analytics-btn').click();
  const modal = get('expanded-analytics-modal');
  await modal.getByTestId('analytics-driver-B').click();
  await modal.getByTestId('analytics-candidate-tyre').selectOption('I');
  await waitForPrediction(page, 'modal-pred-card-B', 'I');
  assert(await modal.isVisible());
  await modal.evaluate((element) => { element.scrollTop = 380; });
  const closeReachable = await modal.getByTestId('close-analytics-btn').evaluate((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  assert(closeReachable, 'Close and candidate controls stay reachable while the charts scroll');
  const overflow = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    return document.documentElement.scrollWidth - innerWidth + dialog.scrollWidth - dialog.clientWidth;
  });
  assert.equal(overflow, 0, '390px viewport and expanded analysis have no horizontal overflow');
  const modalShot = path.join(outDir, 'strategy-continuity-monaco-mobile-modal.png');
  await page.screenshot({ path: modalShot, animations: 'disabled' });
  await modal.getByTestId('close-analytics-btn').click();
  await modal.waitFor({ state: 'hidden' });
  return { scenario: 'Monaco', liveSpeeds: [20], weatherUpdated: true, timingRowExpanded: true, mobileOverflow: overflow, modalShot };
}

export async function assertStrategyContinuity(browser, baseUrl, outDir, waitForLive, monitorErrors) {
  const results = [];
  for (const [check, options] of [
    [desktopComparison, { viewport: { width: 1440, height: 900 } }],
    [mobileComparison, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }],
  ]) {
    const context = await browser.newContext(options);
    try {
      const page = await context.newPage();
      monitorErrors(page);
      results.push(await check(page, baseUrl, outDir, waitForLive));
    } finally {
      await context.close();
    }
  }
  return results;
}
