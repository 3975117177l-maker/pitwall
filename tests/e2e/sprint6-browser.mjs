import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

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

    // 1. Desktop 1440x900: 20x Performance, Bounded Worker Queue, Save & Reload Resume, Incompatible Save Guard
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    // Verify licensed 2022 Monaco & Hungary are publicly visible in standard production build
    await page.getByTestId('scenario-tab-hist-2022-monaco-01').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('scenario-tab-hist-2022-hungary-01').waitFor({ state: 'visible', timeout: 5000 });
    const monacoTabText = await page.getByTestId('scenario-tab-hist-2022-monaco-01').innerText();
    const hungaryTabText = await page.getByTestId('scenario-tab-hist-2022-hungary-01').innerText();
    assert(monacoTabText.includes('历史赛事') && hungaryTabText.includes('历史赛事'), `Expected licensed 历史赛事 pill on Monaco & Hungary tabs`);
    await page.getByTestId('scenario-tab-syn-danube-gp-01').click();
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('save-race-btn').waitFor({ state: 'visible', timeout: 10000 });

    // Run 20x for ~3s and verify worker queue backpressure (maxQueueDepth <= 1) & fast ticks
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

    // Pause, save manually, capture lap & positions, then RELOAD browser page completely
    await page.getByTestId('pause-toggle-btn').click();
    const savedLapBefore = await page.getByTestId('lap-counter').innerText();
    await page.getByTestId('save-race-btn').click();
    await page.waitForTimeout(300);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('resume-save-card').waitFor({ state: 'visible', timeout: 8000 });
    const resumeShot = path.join(OUT_DIR, 'sprint6-briefing-resume-save.png');
    await page.screenshot({ path: resumeShot, fullPage: false });

    // Click Resume -> verify exact lap restored & smooth play resumes
    await page.getByTestId('resume-save-btn').click();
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

    // Verify incompatible save rejection UX cleanly without crashing
    await page.evaluate(async () => {
      const raw = localStorage.getItem('pitwall_save_envelope_v1');
      if (raw) {
        const env = JSON.parse(raw);
        env.summary.engineVersion = '0.0.1-old';
        localStorage.setItem('pitwall_save_envelope_v1', JSON.stringify(env));
      }
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('pitwall_saves_v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('save-incompatible-notice').waitFor({ state: 'visible', timeout: 8000 });
    const incompatText = await page.getByTestId('save-incompatible-notice').innerText();
    assert(incompatText.includes('模拟引擎已升级'), `Expected clear incompatibility message, got "${incompatText}"`);
    await page.getByTestId('delete-save-btn').click();
    await page.getByTestId('resume-save-card').waitFor({ state: 'hidden', timeout: 5000 });

    // 2. Complete a race on syn-wet-street-01 -> test Result Sharing + New-Seed Restart + Funnel
    await page.getByTestId('scenario-tab-syn-wet-street-01').click();
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('speed-20x').click();
    await page.getByTestId('settlement-screen').waitFor({ state: 'visible', timeout: 65000 });

    await page.getByTestId('share-result-panel').waitFor({ state: 'visible' });
    await page.getByTestId('copy-share-text-btn').click();
    await page.getByTestId('share-preview-box').waitFor({ state: 'visible' });
    const shareText = await page.getByTestId('share-preview-box').innerText();
    assert(
      shareText.includes('Pitwall') && shareText.includes('我方总积分'),
      `Expected structured battle report text, got "${shareText}"`,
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
        funnel.counts.briefing_view >= 1 &&
        funnel.counts.race_start >= 2 &&
        funnel.counts.race_save >= 1 &&
        funnel.counts.race_resume >= 1 &&
        funnel.counts.race_finish >= 1 &&
        funnel.counts.result_share >= 1 &&
        funnel.counts.race_restart >= 1,
      `Expected complete zero-PII funnel counts, got ${JSON.stringify(funnel)}`,
    );

    // 3. Runtime Rollback Feature Flag Test (?ff_20x=0&ff_predict=0)
    await page.goto(`${BASE_URL}?ff_20x=0&ff_predict=0`, { waitUntil: 'networkidle' });
    await page.getByTestId('start-race-btn').click();
    await page.getByTestId('speed-10x').waitFor({ state: 'visible', timeout: 8000 });
    const has20xFlaggedOff = await page.getByTestId('speed-20x').count();
    assert(has20xFlaggedOff === 0, 'Expected speed-20x hidden when ?ff_20x=0 kill-switch active');
    await desktopCtx.close();

    // 4. Mobile 390x844 check (Save button, resume card, zero overflow)
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
    await mPage.getByTestId('scenario-tab-syn-danube-gp-01').click();
    await mPage.getByTestId('start-race-btn').click();
    await mPage.getByTestId('save-race-btn').waitFor({ state: 'visible', timeout: 8000 });
    await mPage.getByTestId('save-race-btn').click();
    await mPage.waitForTimeout(250);
    await mPage.reload({ waitUntil: 'networkidle' });
    await mPage.getByTestId('resume-save-card').waitFor({ state: 'visible', timeout: 8000 });

    const mobileBriefingDim = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(
      mobileBriefingDim.scrollWidth === mobileBriefingDim.innerWidth,
      `Mobile briefing save card overflow: ${JSON.stringify(mobileBriefingDim)}`,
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
          mobileBriefingDim,
          screenshots: [resumeShot, settlementShareShot, mobileResumeShot],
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
