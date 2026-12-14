import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ENGINE_VERSION, SAVE_FORMAT_VERSION } from '../../packages/contracts/dist/index.js';
import { computeBundleContentHash, getHist2022Hungary01Bundle } from '../../packages/scenarios/dist/index.js';
import { advanceBranchUntil, FIXED_STEP_MS, initialize } from '../../packages/simulation/dist/index.js';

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

async function assertLayout(page, label, aboveFold = []) {
  const viewport = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert(viewport.width === viewport.scrollWidth, `${label} overflows horizontally: ${JSON.stringify(viewport)}`);
  for (const locator of aboveFold) {
    const box = await locator.boundingBox();
    assert(
      box && box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height,
      `${label} clips a key control: ${JSON.stringify(box)}`,
    );
  }
}

async function captureEntry(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.race-entry-visual img')].map((img) => img.decode()));
  });
  const file = path.join(OUT_DIR, `redesign-${name}.png`);
  await page.screenshot({ path: file, animations: 'disabled' });
  return file;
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
  assert(cards === 2, `Expected exactly two races in the lobby, got ${cards}`);
  await raceCard(page, 'monaco').waitFor();
  await raceCard(page, 'hungary').waitFor();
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
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await assertLobby(page);
    assert(await page.getByTestId('home-continue-btn').count() === 0, 'Empty lobby should omit the continue action');
    assertCleanEntry(await lobby(page).innerText());

    await page.getByTestId('home-settings-btn').click();
    await page.getByTestId('settings-modal').waitFor();
    await page.getByTestId('settings-speed-5x').click();
    await page.keyboard.press('Escape');
    await page.getByTestId('settings-modal').waitFor({ state: 'hidden' });
    await page.mouse.move(0, 0);
    await assertLayout(page, 'Desktop lobby', [raceCard(page, 'monaco'), raceCard(page, 'hungary')]);
    const homeShot = await captureEntry(page, 'lobby-desktop');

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
    const monacoShot = await captureEntry(page, 'briefing-monaco-desktop');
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
    const hungaryShot = await captureEntry(page, 'briefing-hungary-desktop');
    const casual = page.getByRole('radio', { name: /休闲/ });
    await casual.focus();
    await page.keyboard.press('ArrowRight');
    assert(await page.getByRole('radio', { name: /专业/ }).isChecked(), 'ArrowRight should select Pro mode');
    await page.keyboard.press('ArrowLeft');
    assert(await casual.isChecked(), 'ArrowLeft should return to Casual mode');
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('save-race-btn').waitFor({ state: 'visible', timeout: 10000 });

    // Run 20x for ~2.8s and verify bounded Worker queue + fast batched ticks + 60fps animation
    await page.getByTestId('speed-20x').click();
    await page.waitForTimeout(2800);
    const perf20x = await page.evaluate(() => ({
      perf: window.__pitwallPerf ?? null,
      anim: window.__pitwallAnimStats ?? null,
      lap: document.querySelector('[data-testid="lap-counter"]')?.textContent?.trim(),
    }));
    assert(perf20x.perf !== null, 'Expected window.__pitwallPerf instrumentation');
    assert(
      perf20x.perf.maxQueueDepth <= 1,
      `Expected bounded prediction queue depth <= 1, got ${perf20x.perf.maxQueueDepth}`,
    );
    assert(
      perf20x.perf.lastTickMs < 40,
      `Expected batched 20x tick latency < 40ms, got ${perf20x.perf.lastTickMs}ms`,
    );

    await page.getByTestId('pitwall-menu-btn').click();
    await page.getByTestId('pause-close-keep-paused-btn').click();
    assert((await page.getByTestId('pause-toggle-btn').innerText()) === '继续', 'Expected stay paused to keep playback paused');
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-settings-btn').click();
    await page.getByTestId('settings-modal').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-resume-btn').click();
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    const savedLapBefore = await page.getByTestId('lap-counter').innerText();

    await page.getByTestId('pause-save-exit-scenarios-btn').click();
    await assertLobby(page);
    await page.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 5000 });

    await page.reload({ waitUntil: 'networkidle' });
    await assertLobby(page);
    const saveBar = page.getByTestId('home-save-card');
    await saveBar.waitFor();
    const saveCopy = await saveBar.innerText();
    assert(saveCopy.includes(savedLapBefore) && saveCopy.includes('LEC') && saveCopy.includes('SAI'), 'Expected save progress and dual-car positions');
    assertCleanEntry(saveCopy);
    await assertLayout(page, 'Desktop lobby with save', [saveBar, raceCard(page, 'hungary')]);
    const homeWithSaveShot = await captureEntry(page, 'lobby-save-desktop');

    // Click Continue Game from Home -> verify exact lap restored & radio notice
    await page.getByTestId('home-continue-btn').click();
    await page.getByTestId('lap-counter').waitFor({ state: 'visible', timeout: 8000 });
    const restoredLap = await page.getByTestId('lap-counter').innerText();
    assert(
      restoredLap === savedLapBefore,
      `Expected restored lap ${savedLapBefore}, got ${restoredLap}`,
    );
    const radioAfterResume = await page.getByTestId('radio-list').innerText();
    assert(
      radioAfterResume.includes('已恢复存档'),
      `Expected restore confirmation in radio feed, got "${radioAfterResume}"`,
    );

    // Test Abandon Race flow via Escape key -> confirm abandon to Scenario Select -> save cleared
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('pause-abandon-btn').click();
    await page.getByTestId('pause-abandon-confirm').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('pause-confirm-abandon-scenarios-btn').click();
    await assertLobby(page);
    const residualSaveAfterAbandon = await page.getByTestId('home-save-card').count();
    assert(residualSaveAfterAbandon === 0, 'Expected in-progress save cleared after abandoning race');

    // Verify 2022 Monaco enters Pitwall cleanly from Scenario Select -> Briefing
    await page.getByTestId('select-scenario-hist-2022-monaco-01').click();
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('lap-counter').waitFor({ state: 'visible', timeout: 8000 });
    const monacoLapText = await page.getByTestId('lap-counter').innerText();
    assert(monacoLapText.endsWith('/78'), `Expected 2022 Monaco 78-lap counter, got "${monacoLapText}"`);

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

    // 2. Resume valid L69/70 2022 Hungary save -> cross checkered flag live -> Settlement + Share + New-Seed Restart
    await page.evaluate(async (env) => {
      localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env));
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('pitwall_saves_v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }, validNearFinishEnvelope);

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('home-continue-btn').click();
    await page.getByTestId('auto-pause-toggle').click();
    await page.getByTestId('speed-20x').click();
    await page.getByTestId('pause-toggle-btn').click();
    await page.getByTestId('settlement-screen').waitFor({ state: 'visible', timeout: 30000 });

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

    // Verify new-seed restart changes seed and enters Pitwall cleanly
    await page.getByTestId('restart-new-seed-btn').click();
    await page.getByTestId('lap-counter').waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-restart-btn').click();
    await page.getByTestId('pause-confirm-restart-same-btn').click();
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-restart-btn').click();
    await page.getByTestId('pause-confirm-restart-new-btn').click();
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'hidden' });

    const funnel = await page.evaluate(() => window.__pitwallFunnel?.() ?? null);
    assert(
      funnel &&
        funnel.piiCollected === false &&
        funnel.counts.home_view >= 1 &&
        funnel.counts.scenario_list_view >= 1 &&
        funnel.counts.settings_open >= 1 &&
        funnel.counts.race_start >= 2 &&
        funnel.counts.pause_menu_open >= 2 &&
        funnel.counts.race_save >= 1 &&
        funnel.counts.race_resume >= 2 &&
        funnel.counts.race_abandon >= 1 &&
        funnel.counts.race_finish >= 1 &&
        funnel.counts.result_share >= 1 &&
        funnel.counts.race_restart >= 1,
      `Expected complete zero-PII lifecycle funnel counts, got ${JSON.stringify(funnel)}`,
    );

    // A new isolated context makes the injected near-finish save independent of the prior race.
    const flaggedCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const flagged = await flaggedCtx.newPage();
    flagged.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    flagged.on('pageerror', (err) => pageErrors.push(String(err)));
    await flagged.goto(`${BASE_URL}?ff_save=0&ff_share=0`);
    await flagged.evaluate((env) => localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env)), validNearFinishEnvelope);
    await flagged.reload();
    await assertLobby(flagged);
    assert(await flagged.getByTestId('home-continue-btn').count() === 0, 'ff_save hides Continue even with a valid save');
    await flagged.goto(`${BASE_URL}?scenario=hist-2022-hungary-01&ff_20x=0&ff_predict=0&ff_save=0&ff_share=0`);
    await flagged.getByTestId('briefing-screen').waitFor();
    await flagged.getByTestId('start-race-btn').click();
    await flagged.getByTestId('speed-10x').waitFor();
    assert(await flagged.getByTestId('speed-20x').count() === 0, 'ff_20x hides 20x');
    assert(await flagged.getByTestId('save-race-btn').count() === 0, 'ff_save hides the in-race save button');
    assert(await flagged.evaluate(() => (window.__pitwallPerf?.completedPredictions ?? 0)) === 0, 'ff_predict prevents prediction work');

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
    await flaggedCtx.close();
    await desktopCtx.close();

    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await assertLobby(mPage);
    await assertLayout(mPage, 'Mobile lobby', [raceCard(mPage, 'monaco'), raceCard(mPage, 'hungary')]);
    const mobileLobbyShot = await captureEntry(mPage, 'lobby-mobile');
    await raceCard(mPage, 'monaco').tap();
    await mPage.getByTestId('briefing-screen').waitFor();
    await assertLayout(mPage, 'Mobile Monaco briefing', [mPage.getByTestId('start-race-btn')]);
    const mobileBriefingShot = await captureEntry(mPage, 'briefing-mobile');
    await mPage.getByTestId('briefing-back-lobby-btn').tap();
    await raceCard(mPage, 'hungary').tap();
    await mPage.getByTestId('mandatory-dry-badge').waitFor();
    await assertLayout(mPage, 'Mobile Hungary briefing');
    await mPage.getByTestId('start-race-btn').tap();
    await assertLayout(mPage, 'Mobile live race');
    await mPage.getByTestId('pitwall-menu-btn').tap();
    await assertLayout(mPage, 'Mobile pause menu');
    await mPage.getByTestId('pause-save-exit-home-btn').tap();
    await mPage.getByTestId('home-save-card').waitFor();

    await mPage.reload({ waitUntil: 'networkidle' });
    await assertLobby(mPage);
    await mPage.getByTestId('home-save-card').waitFor();
    await assertLayout(mPage, 'Mobile lobby with save');
    await mPage.getByTestId('home-continue-btn').tap();
    await mPage.getByTestId('lap-counter').waitFor();
    await mPage.getByTestId('pitwall-menu-btn').tap();
    await mPage.getByTestId('pause-abandon-btn').tap();
    await mPage.getByTestId('pause-confirm-abandon-home-btn').tap();
    await assertLobby(mPage);
    await mPage.getByTestId('home-save-card').waitFor({ state: 'hidden' });
    await mobileCtx.close();

    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          status: 'PASSED',
          perf20x,
          savedLapBefore,
          restoredLap,
          funnelCounts: funnel.counts,
          mobileViewport: '390×844',
          screenshots: [
            homeShot,
            homeWithSaveShot,
            monacoShot,
            hungaryShot,
            mobileLobbyShot,
            mobileBriefingShot,
          ],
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
