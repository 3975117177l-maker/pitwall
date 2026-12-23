import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ENGINE_VERSION, SAVE_FORMAT_VERSION } from '../../packages/contracts/dist/index.js';
import { computeBundleContentHash, getHist2022Hungary01Bundle } from '../../packages/scenarios/dist/index.js';
import { advanceBranchUntil, FIXED_STEP_MS, initialize } from '../../packages/simulation/dist/index.js';
import { assertStrategyContinuity } from './strategy-continuity.mjs';

const PORT = 4183;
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

async function assertLayout(page, label, aboveFold = [], noVerticalScroll = false) {
  await page.evaluate(async () => {
    const scene = document.querySelector('.race-entry-wrap');
    await Promise.allSettled(scene?.getAnimations().map((animation) => animation.finished) ?? []);
  });
  const viewport = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  assert(viewport.width === viewport.scrollWidth, `${label} overflows horizontally: ${JSON.stringify(viewport)}`);
  if (noVerticalScroll) {
    assert(viewport.scrollHeight <= viewport.height, `${label} scrolls vertically: ${JSON.stringify(viewport)}`);
  }
  for (const locator of aboveFold) {
    const box = await locator.boundingBox();
    assert(
      box && box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height,
      `${label} clips a key control: ${JSON.stringify(box)}`,
    );
  }
  return viewport;
}

async function captureEntry(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.race-entry-visual img')].map((img) => img.decode()));
  });
  const file = path.join(OUT_DIR, `vds-${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled' });
  return file;
}

async function waitForLive(page, worker = 'ready', mode = 'start') {
  try {
    await page.waitForFunction(({ worker, mode }) => {
      const shell = document.querySelector('.pitwall-shell');
      return shell?.getAttribute('aria-busy') === 'false' &&
        shell.dataset.launchWorker === worker &&
        shell.dataset.launchFrame === 'committed' &&
        shell.dataset.launchMode === mode &&
        !shell.inert;
    }, { worker, mode }, { timeout: 8_000, polling: 50 });
  } catch (error) {
    const status = await page.locator('.pitwall-shell').evaluate((el) => ({
      ...el.dataset,
      busy: el.getAttribute('aria-busy'),
      inert: el.inert,
    }));
    throw new Error(`Handoff stalled (expected ${worker}/${mode}): ${JSON.stringify(status)}`, { cause: error });
  }
  await page.getByTestId('race-launch-handoff').waitFor({ state: 'hidden' });
}

async function assertPitwallLayout(page, label) {
  const menu = page.getByTestId('pitwall-menu-btn');
  const viewport = await assertLayout(page, label, [menu, page.getByTestId('lap-counter')], true);
  const timing = await page.evaluate(() => {
    const rect = (element) => element.getBoundingClientRect();
    const table = document.querySelector('.timing-table-wrap');
    const bounds = rect(table);
    const rankRows = [...table.querySelectorAll('[data-testid^="timing-row-"]')];
    const rowsVisible = rankRows.filter((row) => {
      const box = rect(row);
      return box.height > 0 && box.top >= bounds.top && box.bottom <= bounds.top + table.clientHeight;
    });
    const lap = document.querySelector('[data-testid="lap-counter"]');
    const menu = document.querySelector('[data-testid="pitwall-menu-btn"]');
    const strategy = document.querySelector('.strategy-panel');
    const dock = document.querySelector('.command-dock');
    return {
      rankOrder: rankRows.map((row) => Number(row.querySelector('.col-pos').textContent)),
      visibleRows: rowsVisible.length,
      lastRowBottom: rect(rankRows.at(-1)).bottom,
      timingClipBottom: bounds.top + table.clientHeight,
      lapFontPx: parseFloat(getComputedStyle(lap).fontSize),
      menuHeight: rect(menu).height,
      dockHeight: rect(dock).height,
      carWidths: [...dock.querySelectorAll('.desktop-dual-commands .car-cmd-card')].map((card) => rect(card).width),
      strategy: {
        width: strategy.clientWidth,
        scrollWidth: strategy.scrollWidth,
        height: strategy.clientHeight,
        scrollHeight: strategy.scrollHeight,
      },
      oldDriverChips: document.querySelectorAll('.player-rank-mini, [data-testid="top-slot-A"], [data-testid="top-slot-B"]').length,
      oldSaveButton: document.querySelectorAll('[data-testid="save-race-btn"]').length,
    };
  });
  assert(viewport.scrollHeight === 900, `${label} expected exact 900px document height`);
  assert(timing.rankOrder.join(',') === Array.from({ length: 20 }, (_, i) => i + 1).join(','), 'Expected all P1–P20 rows');
  assert(timing.visibleRows === 20, `${label} clips the timing tower: ${JSON.stringify(timing)}`);
  assert(timing.dockHeight >= 92 && timing.dockHeight <= 104, `${label} dock height is ${timing.dockHeight}px`);
  assert(timing.carWidths.length === 2 && Math.abs(timing.carWidths[0] - timing.carWidths[1]) < 1, 'Both cars have equal-width consoles');
  assert(timing.strategy.width === timing.strategy.scrollWidth && timing.strategy.height === timing.strategy.scrollHeight,
    `${label} strategy panel overflows: ${JSON.stringify(timing.strategy)}`);
  assert(timing.lapFontPx >= 28 && timing.menuHeight >= 32, 'Expected prominent lap and menu controls');
  assert(timing.oldDriverChips === 0 && timing.oldSaveButton === 0, 'Old top-bar chrome should be absent');
  assert(await page.getByTestId('drs-global-badge').isVisible(), 'DRS badge remains visible');
  return { ...viewport, ...timing };
}

async function assertTimingColumnAlignment(page) {
  const table = page.getByTestId('timing-table');
  const measure = () => table.evaluate((el) => {
    const headers = [...el.tHead.rows[0].cells];
    const rows = [...el.tBodies[0].querySelectorAll('tr[data-testid^="timing-row-"]')];
    const wrap = el.parentElement;
    let maxEdgeDelta = 0;
    let maxCenterDelta = 0;
    let sectorGroupsAligned = true;
    for (const row of rows) {
      headers.forEach((header, index) => {
        const head = header.getBoundingClientRect();
        const cell = row.cells[index];
        const rect = cell.getBoundingClientRect();
        maxEdgeDelta = Math.max(maxEdgeDelta, Math.abs(head.left - rect.left), Math.abs(head.right - rect.right));
        if (index < 6) return;
        const content = document.createRange();
        content.selectNodeContents(cell);
        const ink = (cell.firstElementChild ?? content).getBoundingClientRect();
        maxCenterDelta = Math.max(maxCenterDelta, Math.abs((ink.left + ink.right - head.left - head.right) / 2));
        if (index < 9) {
          const value = cell.querySelector('.timing-sector-value')?.getBoundingClientRect();
          const bar = cell.querySelector('.mini-sector-bar')?.getBoundingClientRect();
          sectorGroupsAligned &&= Boolean(value && bar && cell.querySelectorAll('.mini-seg').length === 3 &&
            bar.top >= value.bottom && Math.abs((value.left + value.right - bar.left - bar.right) / 2) < 1);
        }
      });
    }
    return {
      labels: headers.slice(6).map((header) => header.textContent.trim()),
      rows: rows.length,
      rowCellCounts: [...new Set(rows.map((row) => row.cells.length))],
      miniSegments: [...new Set(rows.map((row) => row.querySelectorAll('.mini-seg').length))],
      sectorGroupsAligned,
      driverWidth: headers[2].getBoundingClientRect().width,
      maxEdgeDelta,
      maxCenterDelta,
      headerTop: el.tHead.getBoundingClientRect().top,
      scrollTop: wrap.scrollTop,
      scrollLeft: wrap.scrollLeft,
    };
  });
  const check = (layout) => {
    assert(layout.labels.join('|') === 'S1|S2|S3|胎|龄|磨|停|状态', JSON.stringify(layout));
    assert(layout.rows === 20 && layout.rowCellCounts.join() === '14', JSON.stringify(layout));
    assert(layout.miniSegments.join() === '9' && layout.sectorGroupsAligned, JSON.stringify(layout));
    assert(layout.driverWidth >= 45, JSON.stringify(layout));
    assert(layout.maxEdgeDelta < 0.1 && layout.maxCenterDelta < 1, JSON.stringify(layout));
  };

  check(await measure());
  const viewport = page.viewportSize();
  try {
    await page.setViewportSize({ width: 1280, height: 620 });
    for (const zoom of ['1', '1.25', '1.5']) {
      await table.evaluate((el, value) => {
        el.style.zoom = value;
        el.parentElement.scrollTo(0, 0);
      }, zoom);
      const before = await measure();
      check(before);
      await table.evaluate((el) => {
        const wrap = el.parentElement;
        wrap.scrollTo(wrap.scrollWidth, wrap.scrollHeight);
      });
      const after = await measure();
      check(after);
      assert(after.scrollTop > 0 && Math.abs(before.headerTop - after.headerTop) < 1, JSON.stringify({ zoom, before, after }));
      assert(zoom === '1' || after.scrollLeft > 0, JSON.stringify({ zoom, after }));
    }
  } finally {
    await table.evaluate((el) => {
      el.style.removeProperty('zoom');
      el.parentElement.scrollTo(0, 0);
    });
    await page.setViewportSize(viewport);
  }
}

async function assertTyrePopover(page, car, screenshotName) {
  const trigger = car.getByTestId('tyre-picker-toggle-drv-lec');
  const menu = car.getByTestId('tyre-picker-menu-drv-lec');
  if (screenshotName) await trigger.click();
  else await trigger.tap();
  await menu.waitFor();
  const selected = menu.getByRole('option', { selected: true });
  const selectedId = await selected.getAttribute('data-testid');
  const options = await menu.getByRole('option').evaluateAll((rows) => rows.map((row) => ({
    compound: row.querySelector('.tyre-dot').textContent,
    ring: getComputedStyle(row.querySelector('.tyre-dot')).borderTopColor,
    count: Number(row.querySelector('.tyre-pick-stock strong').textContent),
    disabled: row.disabled,
  })));
  assert(options.map((option) => option.compound).join('') === 'SMHIW', 'All five compounds are identified');
  assert(options.map((option) => option.ring).join('|') ===
    ['rgb(239, 68, 68)', 'rgb(234, 179, 8)', 'rgb(229, 231, 235)', 'rgb(34, 197, 94)', 'rgb(56, 189, 248)'].join('|'),
    'Compound rings preserve the canonical colors');
  assert(options.every((option) => (option.count === 0) === option.disabled), 'Only zero-stock options are disabled');
  await menu.evaluate((element) => Promise.allSettled(element.getAnimations().map((animation) => animation.finished)));
  const screenshot = screenshotName ? await captureEntry(page, screenshotName) : undefined;
  const box = await menu.boundingBox();
  const anchor = await trigger.boundingBox();
  const viewport = page.viewportSize();
  assert(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height < anchor.y,
    `Tyre picker should open above its trigger and inside the viewport: ${JSON.stringify(box)}`);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert(await trigger.evaluate((element) => document.activeElement === element), 'Escape returns focus to the tyre trigger');
  assert(await page.getByTestId('pause-menu-modal').count() === 0, 'Escape closes the picker without opening the pause menu');
  if (screenshot) {
    await page.keyboard.press('Enter');
    await menu.waitFor();
    await page.keyboard.press('End');
    const last = menu.locator('button[role="option"]:enabled').last();
    const lastId = await last.getAttribute('data-testid');
    assert(lastId !== selectedId && await last.evaluate((element) => document.activeElement === element),
      'Keyboard moves to a different available tyre');
    await page.keyboard.press('Enter');
    await menu.waitFor({ state: 'hidden' });
    await trigger.click();
    assert(await menu.getByRole('option', { selected: true }).getAttribute('data-testid') === lastId,
      'Selecting a tyre updates the current option');
    await menu.getByTestId(selectedId).click();
    await menu.waitFor({ state: 'hidden' });
  }
  return { screenshot, bounds: box, unavailable: options.filter((option) => option.disabled).map((option) => option.compound) };
}

async function assertLobbyViewports(page, withSave, screenshots) {
  const sizes = [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]];
  const results = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const aboveFold = [
      lobby(page).locator('.race-entry-header'),
      lobby(page).getByRole('heading', { level: 1 }),
      raceCard(page, 'monaco'),
      raceCard(page, 'hungary'),
    ];
    if (withSave) aboveFold.push(page.getByTestId('home-save-card'));
    results.push({ withSave, ...await assertLayout(page, 'Desktop lobby', aboveFold, true) });
    const artWidths = await lobby(page).locator('.race-entry-visual').evaluateAll((visuals) =>
      visuals.map((visual) => [visual.clientWidth, visual.closest('button').clientWidth]),
    );
    assert(artWidths.every(([art, card]) => art === card), `Hero artwork should span its card: ${JSON.stringify(artWidths)}`);
    if (!withSave && (width === 1280 || width === 1440)) {
      screenshots.push(await captureEntry(page, `lobby-${width}x${height}`));
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  return results;
}

function monitorErrors(page, consoleErrors, pageErrors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
}

function lobby(page) {
  return page.getByTestId('race-lobby');
}

function raceCard(page, race) {
  return page.getByTestId(`select-scenario-hist-2022-${race}-01`);
}

async function assertLobby(page) {
  await lobby(page).waitFor();
  assert(new URL(page.url()).searchParams.get('scenario') === null, 'Lobby URL must reload into the lobby');
  const cards = await lobby(page).locator('[data-testid^="select-scenario-"]').count();
  assert(cards === 4, `Expected exactly four races in the lobby, got ${cards}`);
  await raceCard(page, 'monaco').waitFor();
  await raceCard(page, 'hungary').waitFor();
  await raceCard(page, 'silverstone').waitFor();
  await page.getByTestId('select-scenario-hist-2019-germany-01').waitFor();
}

function assertCleanEntry(copy) {
  assert(!/v\d+\.\d+|已授权公开|纯本地|Seed #|策略控制台|#tag/.test(copy), `Unexpected entry clutter: ${copy}`);
}

async function run() {
  // Build strictly in PUBLIC production mode
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'false' },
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
    await waitForServer(BASE_URL);

    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    monitorErrors(page, consoleErrors, pageErrors);
    const screenshots = [];
    const lobbyMetrics = [];
    await page.addInitScript(() => {
      // Pass every job through to the actual Worker. Hold the first requested ack in the browser
      // so the test can observe the workspace painted but still blocked on metadata.
      const OriginalWorker = window.Worker;
      const probe = { hold: false, posted: [], received: [], release: null };
      window.__raceLaunchProbe = probe;
      window.Worker = class extends OriginalWorker {
        postMessage(message, ...options) {
          if (message.type === 'INIT_META') {
            probe.posted.push({
              scenario: message.scenarioId,
              generation: message.raceGeneration,
              hasMeta: Boolean(message.meta?.circuit && message.meta?.ruleset),
            });
          }
          return super.postMessage(message, ...options);
        }
        set onmessage(handler) {
          super.onmessage = (event) => {
            if (event.data.type === 'META_READY') {
              probe.received.push(event.data);
              if (probe.hold) {
                probe.release = () => handler.call(this, event);
                return;
              }
            }
            handler.call(this, event);
          };
        }
      };
    });

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await assertLobby(page);
    assert(await page.getByTestId('home-continue-btn').count() === 0, 'Empty lobby should omit the continue action');
    assertCleanEntry(await lobby(page).innerText());

    await page.getByTestId('home-settings-btn').click();
    await page.getByTestId('settings-modal').waitFor();
    await page.getByTestId('settings-speed-5x').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('settings-modal').waitFor({ state: 'hidden' });
    await page.mouse.click(0, 0);
    lobbyMetrics.push(...await assertLobbyViewports(page, false, screenshots));

    // Keyboard entry should move from the lobby straight to the briefing.
    await raceCard(page, 'monaco').focus();
    await page.keyboard.press('Enter');
    const briefing = page.getByTestId('briefing-screen');
    await briefing.waitFor();
    assert(new URL(page.url()).searchParams.get('scenario') === 'hist-2022-monaco-01', 'Monaco briefing URL');
    const monacoBriefing = await briefing.innerText();
    assertCleanEntry(monacoBriefing);
    for (const word of ['L16', '25.5', '原定剩余 63 圈', '21.8', 'LEC', 'SAI', '全雨', '湿转干']) {
      assert(monacoBriefing.includes(word), `Monaco briefing is missing ${word}`);
    }
    await assertLayout(page, 'Desktop Monaco briefing', [briefing.locator('.race-briefing-metrics'), page.getByTestId('start-race-btn')]);
    screenshots.push(await captureEntry(page, 'briefing-1440x900'));
    await page.getByTestId('briefing-back-lobby-btn').click();
    await assertLobby(page);

    await raceCard(page, 'hungary').click();
    await briefing.waitFor();
    const hungaryBriefing = await briefing.innerText();
    assertCleanEntry(hungaryBriefing);
    for (const word of ['L38', '25.5', '原定剩余 33 圈', '20.8', 'LEC', 'SAI', '中性', '硬胎陷阱']) {
      assert(hungaryBriefing.includes(word), `Hungary briefing is missing ${word}`);
    }
    await page.getByTestId('mandatory-dry-badge').waitFor();
    await assertLayout(page, 'Desktop Hungary briefing', [briefing.locator('.race-briefing-metrics'), page.getByTestId('start-race-btn')]);
    const casual = page.getByRole('radio', { name: /休闲/ });
    await casual.focus();
    await page.keyboard.press('ArrowRight');
    assert(await page.getByRole('radio', { name: /专业/ }).isChecked(), 'ArrowRight should select Pro mode');
    await page.keyboard.press('ArrowLeft');
    assert(await casual.isChecked(), 'ArrowLeft should return to Casual mode');
    await page.evaluate(() => { window.__raceLaunchProbe.hold = true; });
    await page.getByTestId('start-race-btn').click();
    await page.waitForFunction(() => {
      const shell = document.querySelector('.pitwall-shell');
      return window.__raceLaunchProbe.release && shell?.dataset.launchFrame === 'committed';
    }, null, { timeout: 1_800 });
    const gated = await page.evaluate(() => {
      const shell = document.querySelector('.pitwall-shell');
      const probe = window.__raceLaunchProbe;
      return {
        busy: shell.inert,
        worker: shell.dataset.launchWorker,
        overlay: document.querySelector('.race-launch').dataset.active,
        posted: probe.posted,
        received: probe.received,
        lap: document.querySelector('[data-testid="lap-counter"]').textContent,
      };
    });
    assert(gated.busy && gated.worker === 'pending' && gated.overlay === 'true', 'Handoff waits for the real ack');
    assert(gated.lap === '38/70', 'The initialized workspace is already mounted at the takeover lap');
    assert(gated.posted.length === 1 && gated.posted[0].hasMeta, 'Launch posts static metadata once');
    assert(gated.received[0].type === 'META_READY' &&
      gated.received[0].raceGeneration === gated.posted[0].generation &&
      gated.received[0].scenarioId === gated.posted[0].scenario, 'Ack must match current scenario and generation');
    await page.evaluate(() => {
      const probe = window.__raceLaunchProbe;
      probe.hold = false;
      probe.release();
    });
    await waitForLive(page);
    const takeoverSectors = page.getByTestId('timing-row-drv-lec').locator('.timing-sector-value');
    assert((await takeoverSectors.allTextContents()).join('|') === '27.8*|29.4*|24.7*',
      'Hungary shows labelled takeover references before measuring live splits');
    await page.getByTestId('pause-toggle-btn').click();
    await page.waitForFunction(() => window.__pitwallPerf?.completedPredictions > 0);
    const hungaryPitwall = await assertPitwallLayout(page, 'Hungary Pitwall');
    await assertTimingColumnAlignment(page);
    screenshots.push(await captureEntry(page, 'pitwall-hungary-1440x900'));
    await page.getByTestId('pause-toggle-btn').click();
    const desktopTyrePopover = await assertTyrePopover(page, page.locator('.desktop-dual-commands'), 'pitwall-tyre-popover-1440x900');
    screenshots.push(desktopTyrePopover.screenshot);

    // Run 20x for ~2.8s and verify bounded Worker queue + fast batched ticks + 60fps animation
    await page.getByTestId('speed-20x').click();
    await page.waitForTimeout(2800);
    const perf20x = await page.evaluate(() => ({
      perf: window.__pitwallPerf ?? null,
      anim: window.__pitwallAnimStats ?? null,
      lap: document.querySelector('[data-testid="lap-counter"]')?.textContent?.trim(),
    }));
    assert(perf20x.perf?.completedPredictions > 0, 'Expected the real Worker to complete predictions');
    await page.getByTestId('top-saved-indicator').waitFor();
    await assertPitwallLayout(page, 'Hungary Pitwall at 20x');
    assert(
      perf20x.perf.maxQueueDepth <= 1,
      `Expected bounded prediction queue depth <= 1, got ${perf20x.perf.maxQueueDepth}`,
    );
    assert(
      perf20x.perf.lastTickMs < 40,
      `Expected batched 20x tick latency < 40ms, got ${perf20x.perf.lastTickMs}ms`,
    );

    await page.getByTestId('pitwall-menu-btn').click();
    const pause = page.getByTestId('pause-menu-modal');
    await pause.waitFor();
    assert(/L\d+ \/ 70/.test(await pause.innerText()) && /LEC P\d+ · SAI P\d+/.test(await pause.innerText()), 'Pause header shows live lap and both cars');
    assert(await page.getByTestId('pause-resume-btn').evaluate((el) => el === document.activeElement), 'Pause focuses Resume');
    await page.getByTestId('pause-save-btn').click();
    await page.getByTestId('pause-save-status').getByText(/已保存 · \d{2}:\d{2}:\d{2}/).waitFor();
    await page.mouse.move(0, 0);
    screenshots.push(await captureEntry(page, 'pause-menu-1440x900'));
    await page.getByTestId('pause-close-keep-paused-btn').click();
    assert((await page.getByTestId('pause-toggle-btn').innerText()).trim() === '继续', 'Closing the menu keeps playback paused');
    assert(await page.getByTestId('pitwall-menu-btn').evaluate((el) => el === document.activeElement), 'Close restores the menu trigger focus');

    await page.keyboard.press('Escape');
    await page.getByTestId('pause-settings-btn').click();
    await page.getByTestId('settings-modal').waitFor();
    const activeDialogs = await page.locator('dialog[open]').evaluateAll((dialogs) => dialogs.map((el) => el.dataset.testid));
    assert(activeDialogs.join() === 'settings-modal', `Settings replaces Pause as the active dialog: ${activeDialogs}`);
    assert(await page.getByTestId('settings-close-btn').evaluate((el) => el === document.activeElement), 'Settings receives focus');
    assert(await page.getByTestId('settings-speed-5x').getAttribute('aria-pressed') === 'true', 'Settings preference persists');
    screenshots.push(await captureEntry(page, 'settings-modal-1440x900'));
    await page.keyboard.press('Escape');
    await pause.waitFor();
    await page.getByTestId('pause-resume-btn').click();
    await pause.waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await pause.waitFor();
    const savedLapBefore = await page.getByTestId('lap-counter').innerText();
    const savedClockBefore = await page.locator('.top-clocks .mono').first().innerText();

    // Deny both storage backends once. Save & Exit must keep the race and show a retryable error.
    await page.evaluate(() => {
      const open = indexedDB.open;
      const setItem = Storage.prototype.setItem;
      indexedDB.open = () => { throw new DOMException('Storage disabled', 'SecurityError'); };
      Storage.prototype.setItem = function (key, value) {
        if (key === 'pitwall_save_envelope_v1') throw new DOMException('Storage full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      };
      window.__restoreSaveBackends = () => {
        indexedDB.open = open;
        Storage.prototype.setItem = setItem;
      };
    });
    await page.getByTestId('pause-save-exit-home-btn').click();
    await page.getByTestId('pause-save-status').getByText(/保存失败/).waitFor();
    assert(await pause.isVisible(), 'Failed save keeps the player in the race menu');
    await page.evaluate(() => window.__restoreSaveBackends());

    await page.getByTestId('pause-save-exit-home-btn').click();
    await assertLobby(page);
    await page.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 5000 });

    await page.reload({ waitUntil: 'networkidle' });
    await assertLobby(page);
    const saveBar = page.getByTestId('home-save-card');
    await saveBar.waitFor();
    const saveCopy = await saveBar.innerText();
    assert(saveCopy.includes(savedLapBefore) && saveCopy.includes('LEC') && saveCopy.includes('SAI'), 'Expected save progress and dual-car positions');
    assertCleanEntry(saveCopy);
    lobbyMetrics.push(...await assertLobbyViewports(page, true, screenshots));

    // Click Continue Game from Home -> verify exact lap restored & radio notice
    await page.getByTestId('home-continue-btn').click();
    await waitForLive(page, 'ready', 'resume');
    const restoredLap = await page.getByTestId('lap-counter').innerText();
    assert(
      restoredLap === savedLapBefore,
      `Expected restored lap ${savedLapBefore}, got ${restoredLap}`,
    );
    assert(await page.locator('.top-clocks .mono').first().innerText() === savedClockBefore, 'Saved clock is restored exactly');
    const radioAfterResume = await page.getByTestId('radio-list').innerText();
    assert(
      radioAfterResume.includes('已恢复存档'),
      `Expected restore confirmation in radio feed, got "${radioAfterResume}"`,
    );

    // Complete this exact resumed race with the real controller. Only shorten the
    // browser interval for the rest of the race to keep this regression practical.
    await page.evaluate(() => {
      const schedule = window.setInterval;
      window.setInterval = function (callback, delay, ...args) {
        return schedule.call(window, callback, delay === 100 ? 20 : delay, ...args);
      };
      window.__restorePlaybackInterval = () => { window.setInterval = schedule; };
    });
    await page.getByTestId('auto-pause-toggle').click();
    await page.getByTestId('speed-20x').click();
    await page.getByTestId('pause-toggle-btn').click();
    await page.getByTestId('expand-analytics-btn').click();
    await page.getByTestId('expanded-analytics-modal').waitFor();
    await page.getByTestId('settlement-screen').waitFor({ timeout: 90_000 });
    assert(await page.getByTestId('expanded-analytics-modal').count() === 0, 'Settlement disposes open strategy analytics');
    await page.evaluate(() => window.__restorePlaybackInterval());

    await page.getByTestId('share-result-panel').waitFor({ state: 'visible' });
    await page.getByTestId('copy-share-text-btn').click();
    await page.getByTestId('share-preview-box').waitFor({ state: 'visible' });
    const shareText = await page.getByTestId('share-preview-box').innerText();
    assert(
      shareText.includes('Pitwall') && shareText.includes('我方总积分') && shareText.includes('历史经典赛事'),
      `Expected structured licensed battle report text, got "${shareText}"`,
    );
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('download-share-card-btn').click(),
    ]);
    assert(download.suggestedFilename().endsWith('.svg'), 'Expected SVG share card download');

    await page.getByTestId('restart-new-seed-btn').click();
    await waitForLive(page, 'ready', 'restart');
    await page.keyboard.press('Escape');
    const seed = page.getByTestId('pause-seed');
    const restartedSeed = await seed.innerText();
    assert(restartedSeed !== '202604', 'Settlement new-seed restart changes the seed');
    await page.getByTestId('pause-restart-btn').click();
    await page.getByTestId('pause-restart-confirm').getByRole('button', { name: '取消' }).click();
    await pause.waitFor();
    assert(await page.getByTestId('pause-restart-btn').evaluate((el) => el === document.activeElement), 'Cancel returns focus to Restart');
    await page.getByTestId('pause-restart-btn').click();
    await page.getByTestId('pause-confirm-restart-same-btn').click();
    await waitForLive(page, 'ready', 'restart');
    assert(await page.getByTestId('lap-counter').innerText() === '38/70', 'Restart resets the lap');
    await page.keyboard.press('Escape');
    assert(await seed.innerText() === restartedSeed, 'Pause same-seed restart preserves the seed');
    await page.getByTestId('pause-restart-btn').click();
    await page.getByTestId('pause-confirm-restart-new-btn').click();
    await waitForLive(page, 'ready', 'restart');
    await page.keyboard.press('Escape');
    assert(await seed.innerText() !== restartedSeed, 'Pause new-seed restart changes the seed');

    // Abandon the restarted race and verify that its active save is gone after reload.
    await page.getByTestId('top-saved-indicator').waitFor();
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('pause-abandon-btn').click();
    await page.getByTestId('pause-abandon-confirm').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('pause-confirm-abandon-home-btn').click();
    await assertLobby(page);
    await page.reload({ waitUntil: 'networkidle' });
    await assertLobby(page);
    const residualSaveAfterAbandon = await page.getByTestId('home-save-card').count();
    assert(residualSaveAfterAbandon === 0, 'Expected in-progress save cleared after abandoning race');

    // Verify 2022 Monaco enters Pitwall cleanly from Scenario Select -> Briefing
    await page.getByTestId('select-scenario-hist-2022-monaco-01').click();
    await page.getByTestId('start-race-btn').click();
    await waitForLive(page);
    await page.waitForFunction(() => !document.querySelector('.dual-pred-pending'));
    const monacoPitwall = await assertPitwallLayout(page, 'Monaco Pitwall');
    await assertTimingColumnAlignment(page);
    assert(await page.getByTestId('total-clock-countdown').isVisible(), 'Monaco total window is visible');
    const monacoLapText = await page.getByTestId('lap-counter').innerText();
    assert(monacoLapText.endsWith('/78'), `Expected 2022 Monaco 78-lap counter, got "${monacoLapText}"`);
    screenshots.push(await captureEntry(page, 'pitwall-monaco-1440x900'));

    // Verify incompatible save rejection UX cleanly on Home without crashing
    const hungaryBundle = getHist2022Hungary01Bundle();
    const nearFinishState = advanceBranchUntil(
      initialize(hungaryBundle, 202606),
      Date.now() + 9_999_999,
      { dtMs: FIXED_STEP_MS },
      (st) => st.cars.some((c) => c.completedLaps >= 69) || st.phase === 'finished',
    ).state;
    const validNearFinishEnvelope = {
      summary: {
        slotId: 'autosave_latest',
        saveFormatVersion: SAVE_FORMAT_VERSION,
        engineVersion: ENGINE_VERSION,
        scenarioId: hungaryBundle.scenario.id,
        scenarioVersion: hungaryBundle.scenario.version,
        rulesetVersion: hungaryBundle.ruleset.version,
        circuitVersion: hungaryBundle.circuit.version,
        scenarioTitle: hungaryBundle.scenario.title,
        contentHash: computeBundleContentHash(hungaryBundle),
        fixedStepMs: FIXED_STEP_MS,
        savedAtIso: new Date().toISOString(),
        seed: 202606,
        difficulty: 'casual',
        leaderLap: Math.max(...nearFinishState.cars.map((c) => c.completedLaps + 1)),
        scheduledLaps: hungaryBundle.scenario.scheduledLaps,
        elapsedMs: nearFinishState.raceClock.elapsedMs,
        playerPosSummary: 'LEC / SAI',
      },
      state: nearFinishState,
      recentEvents: [],
      radioMessages: [],
      selectedCompounds: { 'drv-lec': 'S', 'drv-sai': 'S' },
      autoPauseOnCritical: false,
    };
    const badEnvelope = structuredClone(validNearFinishEnvelope);
    badEnvelope.summary.engineVersion = '0.0.1-old';

    await page.evaluate(async (env) => {
      localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env));
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('pitwall_saves_v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }, badEnvelope);
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('save-incompatible-notice').waitFor({ state: 'visible', timeout: 8000 });
    const incompatText = await page.getByTestId('save-incompatible-notice').innerText();
    assert(incompatText.includes('存档与当前赛事版本不兼容'), `Expected clear incompatibility message, got "${incompatText}"`);
    assertCleanEntry(incompatText);
    assert(await page.getByTestId('home-continue-btn').count() === 0, 'Incompatible save exposes no resume action');
    await page.getByTestId('delete-save-btn').click();
    await page.getByTestId('home-save-incompatible').waitFor({ state: 'hidden', timeout: 5000 });

    // A new isolated context makes the injected near-finish save independent of the prior race.
    const flaggedCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const flagged = await flaggedCtx.newPage();
    monitorErrors(flagged, consoleErrors, pageErrors);
    await flagged.goto(`${BASE_URL}?ff_save=0&ff_share=0`);
    await flagged.evaluate((env) => localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env)), validNearFinishEnvelope);
    await flagged.reload();
    await assertLobby(flagged);
    assert(await flagged.getByTestId('home-continue-btn').count() === 0, 'ff_save hides Continue even with a valid save');
    await flagged.goto(`${BASE_URL}?scenario=hist-2022-hungary-01&ff_20x=0&ff_predict=0&ff_save=0&ff_share=0`);
    await flagged.getByTestId('briefing-screen').waitFor();
    await flagged.emulateMedia({ reducedMotion: 'reduce' });
    await flagged.evaluate(() => {
      // Hold animation callbacks while Chrome continues rendering so we can isolate
      // the frame gate with prediction disabled.
      const scheduleFrame = window.requestAnimationFrame.bind(window);
      const cancelFrame = window.cancelAnimationFrame.bind(window);
      const held = new Map();
      let nextId = -1;
      window.requestAnimationFrame = (callback) => {
        const id = nextId--;
        held.set(id, callback);
        return id;
      };
      window.cancelAnimationFrame = (id) => id < 0 ? held.delete(id) : cancelFrame(id);
      window.__releaseLaunchFrames = () => {
        window.requestAnimationFrame = scheduleFrame;
        window.cancelAnimationFrame = cancelFrame;
        for (const callback of held.values()) scheduleFrame(callback);
        held.clear();
      };
      document.querySelector('[data-testid="start-race-btn"]').click();
    });
    await flagged.waitForFunction(
      () => document.querySelector('.pitwall-shell')?.dataset.launchFrame === 'pending',
      null,
      { polling: 25 },
    );
    assert(await flagged.locator('.pitwall-shell').getAttribute('aria-busy') === 'true', 'No-worker launch still waits for a frame');
    assert(await flagged.getByTestId('race-launch-handoff').getAttribute('data-active') === 'true', 'Handoff is visible with frames held');
    await flagged.evaluate(() => window.__releaseLaunchFrames());
    await waitForLive(flagged, 'disabled');
    assert(await flagged.getByTestId('speed-20x').count() === 0, 'ff_20x hides 20x');
    assert(await flagged.evaluate(() => (window.__pitwallPerf?.completedPredictions ?? 0)) === 0, 'ff_predict prevents prediction work');
    await flagged.getByTestId('pitwall-menu-btn').click();
    assert(await flagged.getByTestId('pause-save-btn').count() === 0, 'ff_save hides manual Save in Pause');
    assert(await flagged.getByTestId('pause-save-exit-home-btn').count() === 0, 'ff_save hides Save & Exit in Pause');

    await flagged.goto(`${BASE_URL}?ff_share=0`);
    await flagged.getByTestId('home-continue-btn').click();
    await flagged.getByTestId('auto-pause-toggle').click();
    await flagged.getByTestId('speed-20x').click();
    await flagged.getByTestId('pause-toggle-btn').click();
    await flagged.getByTestId('settlement-screen').waitFor({ timeout: 30_000 });
    assert(await flagged.getByTestId('share-result-panel').count() === 0, 'ff_share hides settlement share');
    await flagged.getByTestId('settlement-select-scenarios-btn').click();
    await assertLobby(flagged);

    // Return through the other settlement action too, using the same independent race state.
    await flagged.evaluate((env) => localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env)), validNearFinishEnvelope);
    await flagged.reload();
    await flagged.getByTestId('home-continue-btn').click();
    await flagged.getByTestId('auto-pause-toggle').click();
    await flagged.getByTestId('speed-20x').click();
    await flagged.getByTestId('pause-toggle-btn').click();
    await flagged.getByTestId('settlement-screen').waitFor({ timeout: 30_000 });
    await flagged.getByTestId('settlement-back-home-btn').click();
    await assertLobby(flagged);
    // A silent prediction worker should recover through the same handoff.
    await flagged.addInitScript(() => {
      const OriginalWorker = window.Worker;
      window.Worker = class extends OriginalWorker {
        postMessage(message, ...options) {
          if (message.type !== 'INIT_META') super.postMessage(message, ...options);
        }
      };
    });
    await flagged.goto(`${BASE_URL}?scenario=hist-2022-monaco-01&ff_save=0`);
    await flagged.getByTestId('start-race-btn').click();
    await flagged.getByTestId('race-launch-handoff').getByText('同步中').waitFor();
    await waitForLive(flagged, 'fallback');
    await flagged.getByTestId('pitwall-menu-btn').click();
    await flagged.getByTestId('pause-menu-modal').waitFor();
    await flaggedCtx.close();
    await desktopCtx.close();

    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    monitorErrors(mPage, consoleErrors, pageErrors);
    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await assertLobby(mPage);
    const mobileLobby = await assertLayout(mPage, 'Mobile lobby');
    screenshots.push(await captureEntry(mPage, 'mobile-lobby-390x844'));
    await raceCard(mPage, 'hungary').scrollIntoViewIfNeeded();
    assert(await raceCard(mPage, 'hungary').locator('.race-card-action').isVisible(), 'Mobile Hungary CTA is reachable');
    await raceCard(mPage, 'monaco').scrollIntoViewIfNeeded();
    await raceCard(mPage, 'monaco').tap();
    await mPage.getByTestId('briefing-screen').waitFor();
    const mobileMonacoBriefing = await assertLayout(mPage, 'Mobile Monaco briefing', [mPage.getByTestId('start-race-btn')]);
    await mPage.getByTestId('briefing-back-lobby-btn').tap();
    await raceCard(mPage, 'hungary').tap();
    await mPage.getByTestId('mandatory-dry-badge').waitFor();
    const mobileHungaryBriefing = await assertLayout(mPage, 'Mobile Hungary briefing');
    await mPage.getByTestId('start-race-btn').tap();
    await waitForLive(mPage);
    const mobileViewport = mPage.viewportSize();
    await mPage.setViewportSize({ width: 390, height: 664 });
    await mPage.getByTestId('mobile-tab-timing').tap();
    await mPage.getByTestId('timing-row-drv-lec').getByText('LEC', { exact: true }).tap();
    const mobileTiming = mPage.getByTestId('timing-detail-drv-lec');
    await mobileTiming.waitFor({ state: 'visible' });
    assert(await mobileTiming.locator('.timing-sector').count() === 3, 'Mobile detail shows all three timing sectors');
    assert((await mobileTiming.locator('.timing-sector-value').allTextContents()).join('|') === 'S1 27.8*|S2 29.4*|S3 24.7*',
      'Mobile detail shows the same takeover references as desktop');
    assert(await mobileTiming.getByText('* 关卡参考', { exact: true }).isVisible(),
      'Mobile detail explains the reference marker');
    for (const index of [1, 2, 3]) {
      assert(await mobileTiming.locator(`[data-sector="${index}"] .mini-seg`).count() === 3, 'Mobile mini-sectors stay in their sector groups');
    }
    await mPage.setViewportSize(mobileViewport);
    const mobilePitwall = await assertLayout(mPage, 'Mobile live race');
    const mobileTyrePopover = await assertTyrePopover(mPage, mPage.locator('.mobile-commands'));
    await mPage.getByTestId('pitwall-menu-btn').tap();
    await assertLayout(mPage, 'Mobile pause menu');
    await mPage.getByTestId('pause-save-exit-home-btn').tap();
    await mPage.getByTestId('home-save-card').waitFor();

    await mPage.reload({ waitUntil: 'networkidle' });
    await assertLobby(mPage);
    await mPage.getByTestId('home-save-card').waitFor();
    await assertLayout(mPage, 'Mobile lobby with save');
    await mPage.getByTestId('home-continue-btn').tap();
    await waitForLive(mPage, 'ready', 'resume');
    await mPage.getByTestId('pitwall-menu-btn').tap();
    await mPage.getByTestId('pause-abandon-btn').tap();
    await mPage.getByTestId('pause-confirm-abandon-home-btn').tap();
    await assertLobby(mPage);
    await mPage.getByTestId('home-save-card').waitFor({ state: 'hidden' });
    await mobileCtx.close();

    const strategyContinuity = await assertStrategyContinuity(browser, BASE_URL, OUT_DIR, waitForLive,
      (continuityPage) => monitorErrors(continuityPage, consoleErrors, pageErrors));

    assert(screenshots.length === 9, 'Expected all nine visual design screenshots');
    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          status: 'PASSED',
          perf20x,
          savedLapBefore,
          restoredLap,
          lobbyMetrics,
          pitwallMetrics: { hungary: hungaryPitwall, monaco: monacoPitwall },
          mobileMetrics: { lobby: mobileLobby, monacoBriefing: mobileMonacoBriefing, hungaryBriefing: mobileHungaryBriefing, pitwall: mobilePitwall },
          tyrePopover: { desktop: desktopTyrePopover, mobile: mobileTyrePopover },
          handoff: { workerAckGate: true, frameGateWithPredictionDisabled: true, unresponsiveWorkerFallback: true },
          strategyContinuity,
          screenshots,
          consoleErrorCount: consoleErrors.length,
          pageErrorCount: pageErrors.length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
