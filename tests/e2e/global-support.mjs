import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const base = process.env.PITWALL_PREVIEW_URL || 'http://127.0.0.1:4220/';
const out = process.env.PITWALL_SHOTS_DIR || '/tmp/pitwall-support-shots';
fs.mkdirSync(out, { recursive: true });
const launch = () => chromium.launch(process.env.PITWALL_CHROME_PATH ? {
  executablePath: process.env.PITWALL_CHROME_PATH,
  args: ['--single-process', '--no-zygote', '--disable-gpu'],
} : {});
const viewports = [[1440,900,false],[1280,720,false],[1366,1024,true],[1024,768,true],[768,1024,true],[844,390,true],[667,375,true],[390,844,true],[500,850,true]];
const trigger = page => page.getByTestId('support-trigger');
const dialog = page => page.getByTestId('lobby-support-dialog');

async function openSupport(page, label, screenshot) {
  await trigger(page).click();
  await dialog(page).waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 1);
  const img = dialog(page).getByRole('img');
  await img.evaluate(el => el.decode());
  const bounds = await dialog(page).boundingBox();
  const size = page.viewportSize();
  assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width + 1 && bounds.y + bounds.height <= size.height + 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), size.width);
  if (screenshot) await page.screenshot({ path: path.join(out, `${label}.png`) });
}

async function closeSupport(page) {
  await dialog(page).getByRole('button', { name: /关闭/ }).click();
  await dialog(page).waitFor({state:'detached'});
  assert(await trigger(page).evaluate(el => el === document.activeElement));
}

for (const [width,height,touch] of (process.env.PITWALL_SETTLEMENT_ONLY === '1' ? [] : viewports)) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport:{width,height}, isMobile:touch, hasTouch:touch, reducedMotion:'reduce', acceptDownloads:true });
    const errors=[];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if(m.type()==='error') errors.push(m.text()); });
    const label = `${width}x${height}`;
    await page.goto(base);
    await page.getByTestId('race-lobby').waitFor();
    await openSupport(page, `${label}-lobby`, true);
    if (width===390 || width===844) {
      const [download] = await Promise.all([page.waitForEvent('download'), dialog(page).getByRole('link', {name:'保存收款码'}).click()]);
      assert.equal(download.suggestedFilename(), 'Pitwall-收款码.jpg');
      assert.equal(await download.failure(), null);
      const downloaded = fs.readFileSync(await download.path());
      assert(downloaded.equals(fs.readFileSync('apps/web/src/assets/pitwall-support-qr.jpg')));
    }
    await closeSupport(page);
    await page.getByTestId(`select-scenario-hist-2022-${touch?'monaco':'hungary'}-01`).click();
    await openSupport(page, `${label}-briefing`, true);
    await closeSupport(page);
    await page.getByTestId('start-race-btn').click();
    await page.locator('.pitwall-shell[aria-busy="false"]').waitFor();
    const pause=page.getByTestId('pause-toggle-btn');
    if (await pause.getAttribute('data-paused')==='true') await pause.click();
    await page.getByTestId('speed-1x').click();
    await page.screenshot({path:path.join(out, `${label}-race.png`)});
    await openSupport(page, `${label}-race-dialog`, true);
    assert.equal(await pause.getAttribute('data-paused'), 'true');
    const clock=page.locator('.top-clocks strong').first();
    const elapsed=await clock.textContent();
    await page.waitForTimeout(1200);
    assert.equal(await clock.textContent(),elapsed);
    if(width===844){ await page.setViewportSize({width:390,height:844}); assert.equal(await pause.getAttribute('data-paused'),'true'); await page.setViewportSize({width,height}); }
    await closeSupport(page);
    assert.equal(await pause.getAttribute('data-paused'),'false');
    assert.equal(await page.getByTestId('speed-1x').getAttribute('aria-pressed'),'true');
    await pause.click();
    await openSupport(page, label, false);
    if(width===667){ await page.mouse.click(2,2); await dialog(page).waitFor({state:'detached'}); }
    else { await page.keyboard.press('Escape'); await dialog(page).waitFor({state:'detached'}); }
    assert.equal(await pause.getAttribute('data-paused'),'true');
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',label);
  } finally { await browser.close(); }
}

// Finish a real simulated race from a deterministic checkpoint, then exercise the
// same modal from the result screen without changing the finish state.
const { ENGINE_VERSION, SAVE_FORMAT_VERSION } = await import('../../packages/contracts/dist/index.js');
const { getHist2022Hungary01Bundle, computeBundleContentHash } = await import('../../packages/scenarios/dist/index.js');
const { initialize, advanceBranchUntil, FIXED_STEP_MS } = await import('../../packages/simulation/dist/index.js');
const bundle = getHist2022Hungary01Bundle(), seed = 202606;
const state = advanceBranchUntil(initialize(bundle, seed), 9_999_999, {dtMs:FIXED_STEP_MS},
  s => s.cars.some(c => c.completedLaps >= 69) || s.phase === 'finished').state;
const envelope = {
  summary: {slotId:'autosave_latest',saveFormatVersion:SAVE_FORMAT_VERSION,engineVersion:ENGINE_VERSION,
    scenarioId:bundle.scenario.id,scenarioVersion:bundle.scenario.version,rulesetVersion:bundle.ruleset.version,
    circuitVersion:bundle.circuit.version,scenarioTitle:bundle.scenario.title,contentHash:computeBundleContentHash(bundle),
    fixedStepMs:FIXED_STEP_MS,savedAtIso:new Date().toISOString(),seed,difficulty:'casual',
    leaderLap:Math.max(...state.cars.map(c=>c.completedLaps+1)),scheduledLaps:bundle.scenario.scheduledLaps,
    elapsedMs:state.raceClock.elapsedMs,playerPosSummary:'LEC / SAI'},
  state,recentEvents:[],radioMessages:[],selectedCompounds:{'drv-lec':'S','drv-sai':'S'},autoPauseOnCritical:false,
};
const browser = await launch();
try {
  const page = await browser.newPage({viewport:{width:844,height:390},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console', m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(base);
  await page.evaluate(save=>localStorage.setItem('pitwall_save_envelope_v1',JSON.stringify(save)),envelope);
  await page.reload();
  await page.getByTestId('home-continue-btn').click();
  await page.locator('.pitwall-shell[aria-busy="false"]').waitFor();
  await page.getByTestId('speed-20x').click();
  const pause=page.getByTestId('pause-toggle-btn');
  if(await pause.getAttribute('data-paused')==='true') await pause.click();
  await page.getByTestId('settlement-screen').waitFor({timeout:30000});
  for (const [width,height] of [[1440,900],[1024,768],[667,375],[844,390],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>window.scrollTo(0,0));
    await openSupport(page,`${width}x${height}-settlement`,true);
    await closeSupport(page);
    assert(await page.getByTestId('settlement-screen').isVisible());
    console.log('SETTLEMENT PASS',width,height);
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
