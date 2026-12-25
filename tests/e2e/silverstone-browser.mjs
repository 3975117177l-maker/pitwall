import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices } from 'playwright-core';

const baseUrl = process.env.PITWALL_PREVIEW_URL ?? 'http://127.0.0.1:48991/';
const shots = process.env.PITWALL_SHOTS_DIR;
const chrome = process.env.PITWALL_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: chrome });
const scenario = 'select-scenario-hist-2022-silverstone-01';
const errors = [];

async function visible(locator) {
  await locator.waitFor({ state: 'visible' });
}
async function capture(page, name) {
  if (shots) await page.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' });
}
async function checkWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
async function checkCover(container) {
  const cover = container.locator('img[src$="/images/silverstone-hero.webp"]');
  await visible(cover);
  assert.ok(await cover.evaluate(async (image) => {
    await image.decode();
    return image.naturalWidth > 0;
  }));
}
async function start(page, mode) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const setInterval = window.setInterval.bind(window);
    window.setInterval = (handler, delay, ...args) => setInterval(handler, delay === 100 ? 20 : delay, ...args);
  });
  await page.goto(baseUrl);
  const card = page.getByTestId(scenario);
  await visible(card);
  await checkCover(card);
  await checkWidth(page);
  await capture(page, mode + '-lobby');
  await card.click();
  await visible(page.getByTestId('briefing-screen'));
  await checkCover(page.locator('.race-briefing-hero'));
  assert.match(await page.getByTestId('briefing-screen').innerText(), /L38\s*\/\s*52/);
  await page.locator(`input[name="race-difficulty"][value="${mode === 'desktop' ? 'pro' : 'casual'}"]`).check();
  await capture(page, mode + '-briefing');
  await page.getByTestId('start-race-btn').click();
  await visible(page.locator('.pitwall-shell[data-launch-worker="ready"][data-launch-frame="committed"]:not([inert])'));
  await page.getByTestId('race-launch-handoff').waitFor({ state: 'hidden' });
  assert.equal(await page.getByTestId('lap-counter').textContent(), '38/52');
  assert.match(await page.getByTestId('mode-toggle-btn').getAttribute('aria-label'), mode === 'desktop' ? /专业/ : /休闲/);
  await checkWidth(page);
}

async function checkMap(page) {
  for (const id of ['map-sf-marker', 'map-car-drv-lec', 'map-car-drv-sai']) await visible(page.getByTestId(id));
  assert.equal(await page.getByTestId('map-drs-zone').count(), 2);
  const locations = await Promise.all(['lec', 'sai'].map((driver) =>
    page.getByTestId('map-car-drv-' + driver).evaluate((marker) => {
      const rect = marker.getBoundingClientRect();
      return [rect.x, rect.y];
    })
  ));
  assert.notDeepEqual(locations[0], locations[1]);
}

async function checkStrategy(page) {
  for (const id of ['race-trace-chart', 'stint-history-chart', 'tyre-strategy-chart', 'pit-rejoin-card']) {
    await visible(page.getByTestId(id));
  }
  await page.getByTestId('tyre-tab-plans').click();
  await visible(page.getByTestId('multi-stop-plans'));
}

async function chooseSoft(page, driver) {
  const car = page.getByTestId('car-card-' + driver).filter({ visible: true });
  await car.getByTestId('tyre-picker-toggle-' + driver).click();
  await car.getByTestId('tyre-' + driver + '-S').click();
  await car.getByTestId('box-btn-' + driver).click();
}

try {
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await start(desktop, 'desktop');
  await checkMap(desktop);
  await visible(desktop.getByTestId('timing-row-drv-lec'));
  await visible(desktop.getByTestId('radio-list'));
  await checkStrategy(desktop);
  await capture(desktop, 'desktop-pitwall');
  const autoPause = desktop.getByTestId('auto-pause-toggle');
  if (await autoPause.getAttribute('aria-pressed') !== 'true') await autoPause.click();
  await desktop.getByTestId('speed-20x').click();
  const play = desktop.getByTestId('pause-toggle-btn');
  if (await play.getAttribute('data-paused') === 'true') await play.click();
  const flag = desktop.getByTestId('flag-badge');
  await desktop.waitForFunction(() => document.querySelector('[data-testid="flag-badge"]')?.textContent?.includes('安全车 SC'), null, { timeout: 30_000 });
  assert.equal(await desktop.getByTestId('lap-counter').textContent(), '39/52');
  assert.match(await desktop.getByTestId('radio-list').innerText(), /奥康|OCO|安全车/);
  await chooseSoft(desktop, 'drv-sai');
  await capture(desktop, 'desktop-safety-car');
  if (await autoPause.getAttribute('aria-pressed') === 'true') await autoPause.click();
  if (await play.getAttribute('data-paused') === 'true') await play.click();
  await flag.waitFor({ state: 'hidden', timeout: 120_000 });
  await visible(desktop.getByTestId('review-reference-card'));
  const stops = desktop.getByTestId('review-pit-table');
  await visible(stops.getByRole('row').filter({ hasText: /SAI\s*模拟\s*L39\s*H → S/ }));
  await checkWidth(desktop);
  await capture(desktop, 'desktop-result');

  const mobile = await browser.newPage({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
  await start(mobile, 'mobile');
  await mobile.getByTestId('mobile-tab-map').tap();
  await checkMap(mobile);
  await capture(mobile, 'mobile-map');
  await mobile.getByTestId('mobile-tab-timing').tap();
  await visible(mobile.getByTestId('timing-row-drv-sai'));
  await mobile.getByTestId('mobile-tab-strategy').tap();
  await checkStrategy(mobile);
  await mobile.getByTestId('mobile-car-tab-drv-sai').tap();
  await chooseSoft(mobile, 'drv-sai');
  await checkWidth(mobile);
  await capture(mobile, 'mobile-strategy');
  await mobile.getByTestId('mobile-tab-intel').tap();
  await visible(mobile.getByTestId('radio-list'));
  assert.deepEqual(errors, []);
  console.log('Silverstone Chromium browser checks passed (1440×900 and 390×664 touch viewport).');
} finally {
  await browser.close();
}
