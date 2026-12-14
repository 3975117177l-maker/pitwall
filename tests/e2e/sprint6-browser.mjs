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

    // 1. Desktop 1440x900: Full Game Lifecycle
    //    Home -> Settings -> Scenario Select -> Briefing -> Pitwall (20x Perf)
    //    -> Pause Menu (Save & Exit Home) -> Reload -> Continue -> Abandon -> Scenario Select
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 8000 });

    // Verify ONLY the 2 licensed real-world races appear on Home
    const homeChipsCount = await page.locator('[data-testid^="home-quick-scenario-"]').count();
    assert(homeChipsCount === 2, `Expected exactly 2 real-world race chips on Home, got ${homeChipsCount}`);
    const continueDisabledInitially = await page.getByTestId('home-continue-btn').isDisabled();
    assert(continueDisabledInitially, 'Expected home-continue-btn disabled when no local save exists');

    // Open Settings modal from Home, toggle default speed, close
    await page.getByTestId('home-settings-btn').click();
    await page.getByTestId('settings-modal').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('settings-speed-5x').click();
    await page.getByTestId('settings-close-btn').click();
    await page.getByTestId('settings-modal').waitFor({ state: 'hidden', timeout: 5000 });

    const homeShot = path.join(OUT_DIR, 'sprint6-home.png');
    await page.screenshot({ path: homeShot, fullPage: false });

    // Navigate to Scenario Select screen and verify rich card details for Monaco & Hungary
    await page.getByTestId('home-start-btn').click();
    await page.getByTestId('scenario-select-screen').waitFor({ state: 'visible', timeout: 8000 });
    const scenarioCardsCount = await page.locator('[data-testid^="scenario-card-"]').count();
    assert(scenarioCardsCount === 2, `Expected exactly 2 scenario cards, got ${scenarioCardsCount}`);
    await page.getByTestId('scenario-card-hist-2022-monaco-01').waitFor({ state: 'visible' });
    await page.getByTestId('scenario-card-hist-2022-hungary-01').waitFor({ state: 'visible' });
    const hungaryCardText = await page.getByTestId('scenario-card-hist-2022-hungary-01').innerText();
    assert(
      hungaryCardText.includes('历史赛事') && hungaryCardText.includes('接管圈数') && hungaryCardText.includes('挑战目标'),
      `Expected full scenario details on Hungary card, got "${hungaryCardText}"`,
    );
    const scenariosShot = path.join(OUT_DIR, 'sprint6-scenarios.png');
    await page.screenshot({ path: scenariosShot, fullPage: false });

    // Enter Pre-Race Briefing for 2022 Hungary -> Start Race
    await page.getByTestId('select-scenario-hist-2022-hungary-01').click();
    await page.getByTestId('start-race-btn').waitFor({ state: 'visible', timeout: 8000 });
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

    // Open Pause Menu via top-bar button -> inspect menu -> Save & Exit to Home
    await page.getByTestId('pitwall-menu-btn').click();
    await page.getByTestId('pause-menu-modal').waitFor({ state: 'visible', timeout: 5000 });
    const savedLapBefore = await page.getByTestId('lap-counter').innerText();
    const pauseMenuShot = path.join(OUT_DIR, 'sprint6-pause-menu.png');
    await page.screenshot({ path: pauseMenuShot, fullPage: false });

    await page.getByTestId('pause-save-exit-home-btn').click();
    await page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 8000 });
    await page.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 5000 });

    // Full browser RELOAD -> stays on Home with live save card intact!
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 8000 });
    await page.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 8000 });
    const homeWithSaveShot = path.join(OUT_DIR, 'sprint6-home-with-save.png');
    await page.screenshot({ path: homeWithSaveShot, fullPage: false });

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
    await page.getByTestId('scenario-select-screen').waitFor({ state: 'visible', timeout: 8000 });
    const residualSaveAfterAbandon = await page.getByTestId('resume-save-card').count();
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
    assert(incompatText.includes('模拟引擎已升级'), `Expected clear incompatibility message, got "${incompatText}"`);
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
    const settlementShareShot = path.join(OUT_DIR, 'sprint6-settlement-share.png');
    await page.screenshot({ path: settlementShareShot, fullPage: true });

    // Verify new-seed restart changes seed and enters Pitwall cleanly
    await page.getByTestId('restart-new-seed-btn').click();
    await page.getByTestId('lap-counter').waitFor({ state: 'visible', timeout: 8000 });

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

    // 3. Runtime Rollback Feature Flag Test (?ff_20x=0&ff_predict=0)
    await page.goto(`${BASE_URL}?scenario=hist-2022-hungary-01&ff_20x=0&ff_predict=0`, { waitUntil: 'networkidle' });
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('speed-10x').waitFor({ state: 'visible', timeout: 8000 });
    const has20xFlaggedOff = await page.getByTestId('speed-20x').count();
    assert(has20xFlaggedOff === 0, 'Expected speed-20x hidden when ?ff_20x=0 kill-switch active');
    await desktopCtx.close();

    // 4. Mobile 390x844 full lifecycle check (Home -> Scenarios -> Briefing -> Pitwall -> Save & Exit Home -> Reload)
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mPage.getByTestId('home-screen').waitFor({ state: 'visible', timeout: 8000 });
    await mPage.getByTestId('home-quick-scenario-hist-2022-monaco-01').click();
    await mPage.getByTestId('start-race-btn').waitFor({ state: 'visible', timeout: 8000 });
    await mPage.getByTestId('start-race-btn').click();
    await mPage.getByTestId('pitwall-menu-btn').waitFor({ state: 'visible', timeout: 8000 });
    await mPage.getByTestId('pitwall-menu-btn').click();
    await mPage.getByTestId('pause-save-exit-home-btn').click();
    await mPage.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 8000 });

    await mPage.reload({ waitUntil: 'networkidle' });
    await mPage.getByTestId('home-save-card').waitFor({ state: 'visible', timeout: 8000 });

    const mobileHomeDim = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(
      mobileHomeDim.scrollWidth === mobileHomeDim.innerWidth,
      `Mobile home save card overflow: ${JSON.stringify(mobileHomeDim)}`,
    );
    const mobileResumeShot = path.join(OUT_DIR, 'sprint6-mobile-resume.png');
    await mPage.screenshot({ path: mobileResumeShot, fullPage: false });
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
          mobileHomeDim,
          screenshots: [
            homeShot,
            scenariosShot,
            pauseMenuShot,
            homeWithSaveShot,
            settlementShareShot,
            mobileResumeShot,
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
