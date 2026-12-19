import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const out = process.env.PITWALL_SHOTS_DIR || '/tmp/pitwall-responsive-shots';
fs.mkdirSync(out,{recursive:true});
const launch = () => chromium.launch(process.env.PITWALL_CHROME_PATH ? {executablePath:process.env.PITWALL_CHROME_PATH,args:['--single-process','--no-zygote','--disable-gpu']} : {});
const cases = [[667,375,true],[844,390,true],[932,430,true],[1024,768,true],[1194,834,true],[1366,1024,true],[768,1024,true],[500,850,true],[1280,720,false],[1440,900,false],[1920,1080,false],[390,844,true]];
const base = process.env.PITWALL_PREVIEW_URL || 'http://127.0.0.1:4220/';
const visible = (page,id) => page.getByTestId(id).filter({visible:true});
for(const [width,height,touch] of cases.filter(([w,h]) => !process.env.PITWALL_VIEWPORT || `${w}x${h}` === process.env.PITWALL_VIEWPORT)){
 const browser = await launch();
 try {
  const page = await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,reducedMotion:'reduce'});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message)); page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(base); await page.screenshot({path:`${out}/${width}x${height}-lobby.png`});
  await page.getByTestId(`select-scenario-hist-2022-${touch?'monaco':'hungary'}-01`).click();
  await page.screenshot({path:`${out}/${width}x${height}-briefing.png`});
  await page.getByTestId('start-race-btn').click();
  await page.locator('.pitwall-shell[aria-busy="false"]').waitFor({timeout:20000});
  const pause=page.getByTestId('pause-toggle-btn'); if(await pause.getAttribute('data-paused')!=='true')await pause.click();
  const metrics=await page.evaluate(()=>{const r=(sel)=>{const e=document.querySelector(sel),b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,bottom:b.bottom,sw:e.scrollWidth,cw:e.clientWidth}};return {width:innerWidth,height:innerHeight,document:document.documentElement.scrollWidth,workspace:r('.pitwall-workspace'),dock:r('.command-dock'),timing:r('.timing-panel')};});
  console.log(`${width}x${height}`,JSON.stringify(metrics));
  assert.equal(metrics.document,width);assert(metrics.dock.bottom<=height+1);assert(metrics.workspace.h>70);assert(metrics.workspace.sw<=metrics.workspace.cw+1);
  await page.screenshot({path:`${out}/${width}x${height}-race.png`});
  if(width<1240){await page.getByTestId('mobile-tab-strategy').click();await page.getByTestId('strategy-prediction-status').filter({hasText:'未来'}).waitFor({timeout:30000});await page.getByTestId('tyre-tab-table').click();await page.getByTestId('compound-strategy-table').waitFor();await page.getByTestId('tyre-tab-plans').click();await page.getByTestId('multi-stop-plans').waitFor();await page.getByTestId('tyre-tab-curves').click();await page.locator('.tyre-curve-view .deg-svg').tap();await page.getByTestId('tyre-hover-tooltip').waitFor();await page.getByTestId('mobile-tab-map').click();await page.getByTestId('mobile-tab-intel').click();await page.getByTestId('radio-list').waitFor();await page.getByTestId('mobile-tab-timing').click(); await page.getByTestId('timing-row-drv-sai').click();await page.getByTestId('timing-detail-drv-sai').waitFor();}
  const driver='drv-sai';if(width<1240)await visible(page,`mobile-car-tab-${driver}`).click();
  const tyre=visible(page,`tyre-picker-toggle-${driver}`);await tyre.click();const menu=visible(page,`tyre-picker-menu-${driver}`);await menu.waitFor();const box=await menu.boundingBox();assert(box.y>=-1 && box.x>=-1 && box.x+box.width<=width+1 && box.y+box.height<=height+1,JSON.stringify(box));await page.screenshot({path:`${out}/${width}x${height}-tyres.png`});await page.keyboard.press('Escape');
  const quick=visible(page,`quick-box-${driver}`);const action=await quick.count()?quick:visible(page,`box-btn-${driver}`);if(await action.isEnabled()){await action.click();await visible(page,`cancel-btn-${driver}`).click();}
  await visible(page,`pace-${driver}-push`).click();await visible(page,`order-picker-toggle-${driver}`).click();await visible(page,`order-${driver}-free`).click();await visible(page,`ers-${driver}-deploy`).click();await visible(page,`fuel-${driver}-save`).click();
  if(width===844){
   const lap=await page.getByTestId('lap-counter').innerText();
   await visible(page,`quick-box-${driver}`).click();
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.getByTestId('lap-counter').innerText(),lap);
   assert.equal(await visible(page,`mobile-car-tab-${driver}`).getAttribute('aria-selected'),'true');
   assert(await visible(page,`cancel-btn-${driver}`).isEnabled());
   assert.equal(await visible(page,`ers-${driver}-deploy`).getAttribute('aria-pressed'),'true');
   assert.equal(await visible(page,`fuel-${driver}-save`).getAttribute('aria-pressed'),'true');
   assert(await page.getByTestId('mobile-tab-timing').evaluate(el=>el.classList.contains('active')));
   await page.setViewportSize({width:844,height:390});
   assert.equal(await pause.getAttribute('data-paused'),'true');
   assert(await visible(page,`cancel-btn-${driver}`).isEnabled());
   await visible(page,`cancel-btn-${driver}`).click();
  }
  if(width===844 || width===1024) {
   await page.getByTestId('pitwall-menu-btn').click();
   const seed=await page.getByTestId('pause-seed').innerText();
   await page.getByTestId('pause-settings-btn').click(); await page.getByTestId('settings-autopause-toggle').waitFor();
   await page.screenshot({path:`${out}/${width}x${height}-settings.png`});
   await page.getByTestId('settings-close-btn').click();
   await page.getByTestId('pause-save-exit-home-btn').click(); await page.getByTestId('home-save-card').waitFor();
   await page.getByTestId('home-continue-btn').click(); await page.locator('.pitwall-shell[aria-busy="false"]').waitFor({timeout:20000});
   await page.getByTestId('pitwall-menu-btn').click(); assert.equal(await page.getByTestId('pause-seed').innerText(),seed);
   await page.getByTestId('pause-close-keep-paused-btn').click();
   await page.getByTestId('speed-20x').click(); if(await pause.getAttribute('data-paused')==='true')await pause.click();
   await page.waitForTimeout(2000); if(await pause.getAttribute('data-paused')!=='true')await pause.click();
   console.log('performance', width, JSON.stringify(await page.evaluate(()=>({perf:window.__pitwallPerf,animation:window.__pitwallAnimStats}))));
  }
  assert.deepEqual(errors,[]);console.log('PASS',width,height);
 } finally {await browser.close();}
}

// Finish a real simulated race from a deterministic near-finish checkpoint and
// inspect that same settlement at representative screen sizes.
if (process.env.PITWALL_SETTLEMENT === '1') {
 const { ENGINE_VERSION, SAVE_FORMAT_VERSION } = await import('../../packages/contracts/dist/index.js');
 const { getHist2022Hungary01Bundle, computeBundleContentHash } = await import('../../packages/scenarios/dist/index.js');
 const { initialize, advanceBranchUntil, FIXED_STEP_MS } = await import('../../packages/simulation/dist/index.js');
 const bundle=getHist2022Hungary01Bundle(), seed=202606;
 const state=advanceBranchUntil(initialize(bundle,seed),9_999_999,{dtMs:FIXED_STEP_MS},s=>s.cars.some(c=>c.completedLaps>=69)||s.phase==='finished').state;
 const envelope={summary:{slotId:'autosave_latest',saveFormatVersion:SAVE_FORMAT_VERSION,engineVersion:ENGINE_VERSION,scenarioId:bundle.scenario.id,scenarioVersion:bundle.scenario.version,rulesetVersion:bundle.ruleset.version,circuitVersion:bundle.circuit.version,scenarioTitle:bundle.scenario.title,contentHash:computeBundleContentHash(bundle),fixedStepMs:FIXED_STEP_MS,savedAtIso:new Date().toISOString(),seed,difficulty:'casual',leaderLap:Math.max(...state.cars.map(c=>c.completedLaps+1)),scheduledLaps:bundle.scenario.scheduledLaps,elapsedMs:state.raceClock.elapsedMs,playerPosSummary:'LEC / SAI'},state,recentEvents:[],radioMessages:[],selectedCompounds:{'drv-lec':'S','drv-sai':'S'},autoPauseOnCritical:false};
 const browser=await launch();
 try {
  const page=await browser.newPage({viewport:{width:844,height:390},isMobile:true,hasTouch:true});
  await page.goto(base);await page.evaluate(env=>localStorage.setItem('pitwall_save_envelope_v1',JSON.stringify(env)),envelope);await page.reload();await page.getByTestId('home-continue-btn').click();await page.locator('.pitwall-shell[aria-busy="false"]').waitFor();await page.getByTestId('speed-20x').click();const play=page.getByTestId('pause-toggle-btn');if(await play.getAttribute('data-paused')==='true')await play.click();await page.getByTestId('settlement-screen').waitFor({timeout:30000});
  for(const [width,height] of [[667,375],[844,390],[1024,768],[768,1024],[500,850],[390,844],[1440,900]]){
   await page.setViewportSize({width,height});await page.screenshot({path:`${out}/${width}x${height}-settlement.png`});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);await page.getByTestId('settlement-back-home-btn').scrollIntoViewIfNeeded();assert(await page.getByTestId('settlement-back-home-btn').isVisible());console.log('SETTLEMENT PASS',width,height);
  }
  await page.getByTestId('settlement-back-home-btn').click();await page.getByTestId('race-lobby').waitFor();
 } finally {await browser.close();}
}
