import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 4181;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR =
  process.env.PITWALL_SHOTS_DIR ??
  '/Users/ccy/.gemini/antigravity/brain/192b87dc-2de6-4fdd-99d9-ed73673dc334/scratch';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function inZone(z, distM) {
  // Allow +/- 18m tolerance for DOM rounding between render & state snapshot
  const tol = 18;
  if (z.startM <= z.endM) {
    return distM >= z.startM - tol && distM <= z.endM + tol;
  }
  return distM >= z.startM - tol || distM <= z.endM + tol;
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
  execSync('npm run build --workspace=@pitwall/web', {
    cwd: process.cwd(),
    env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'true' },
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'networkidle' });

    const verifyCircuit = async ({
      scenarioId,
      expectedZoneCount,
      expectedDetCount,
      playerIds,
      shotPrefix,
      maxWaitMs,
      beforeRun,
    }) => {
      await page.getByTestId(`scenario-tab-${scenarioId}`).click();
      await page.getByTestId('start-race-btn').click();
      await page.getByTestId('drs-global-badge').waitFor({ state: 'visible', timeout: 10000 });
      if (beforeRun) {
        await beforeRun();
      }

      // Inspect static DRS map geometry & FIA 2022 alignment
      const mapInfo = await page.evaluate(() => {
        const zones = Array.from(document.querySelectorAll('[data-testid="map-drs-zone"]')).map((el) => {
          const pathEl = el.querySelector('path');
          return {
            id: el.getAttribute('data-zone-id'),
            label: el.getAttribute('data-zone-label'),
            startM: Number(el.getAttribute('data-start-m')),
            endM: Number(el.getAttribute('data-end-m')),
            detectionM: Number(el.getAttribute('data-detection-m')),
            crossesSf: el.getAttribute('data-crosses-sf') === 'true',
            stroke: pathEl?.getAttribute('stroke') ?? null,
            pathLen: pathEl ? Math.round(pathEl.getTotalLength()) : 0,
          };
        });
        const detections = Array.from(document.querySelectorAll('[data-testid="map-drs-detection"]')).map((el) => ({
          detectionM: Number(el.getAttribute('data-detection-m')),
          zoneIds: el.getAttribute('data-zone-ids'),
        }));
        const hasSf = Boolean(document.querySelector('[data-testid="map-sf-marker"]'));
        return { zones, detections, hasSf };
      });

      assert(mapInfo.hasSf, `${scenarioId}: S/F marker missing`);
      assert(
        mapInfo.zones.length === expectedZoneCount,
        `${scenarioId}: expected ${expectedZoneCount} DRS zones, got ${mapInfo.zones.length}`,
      );
      assert(
        mapInfo.detections.length === expectedDetCount,
        `${scenarioId}: expected ${expectedDetCount} DRS detection markers, got ${mapInfo.detections.length}`,
      );
      for (const z of mapInfo.zones) {
        assert(z.stroke === '#22C55E', `${scenarioId}: zone ${z.id} stroke expected #22C55E, got ${z.stroke}`);
        assert(z.pathLen > 15 && z.pathLen < 500, `${scenarioId}: zone ${z.id} pathLen out of bounds (${z.pathLen})`);
      }
      assert(mapInfo.zones[0].crossesSf === true, `${scenarioId}: Zone 1 must cross S/F line`);

      // Switch off key-event pause if on and run at 20x with ZERO player car commands
      const keyPauseBtn = page.getByTestId('auto-pause-toggle');
      if (((await keyPauseBtn.textContent()) ?? '').includes('开')) {
        await keyPauseBtn.click();
      }
      await page.getByTestId('speed-20x').click();

      let sawPlayerOpen = false;
      let sawPlayerClose = false;
      let sawRivalOpen = false;
      let sawRivalClose = false;
      let sawActiveShot = false;
      let sawPlayerShot = false;
      let outOfZoneMismatches = 0;
      let missingBadgeMismatches = 0;
      const sampleOpenEvents = [];

      const deadline = Date.now() + maxWaitMs;
      while (Date.now() < deadline && !(sawPlayerOpen && sawPlayerClose && sawRivalOpen && sawRivalClose)) {
        // If auto-paused, resume
        const pauseBtnText = (await page.getByTestId('pause-toggle-btn').textContent()) ?? '';
        if (pauseBtnText.includes('继续')) {
          await page.getByTestId('pause-toggle-btn').click();
        }

        const snap = await page.evaluate((pIds) => {
          const cars = Array.from(document.querySelectorAll('[data-testid^="map-car-"]'))
            .filter((el) => !el.getAttribute('data-testid').startsWith('map-car-drs-badge-'))
            .map((el) => {
              const id = el.getAttribute('data-testid').replace('map-car-', '');
              const drsActive = el.getAttribute('data-drs-active') === 'true';
              const distM = Number(el.getAttribute('data-lap-dist-m'));
              const hasBadge = Boolean(document.querySelector(`[data-testid="map-car-drs-badge-${id}"]`));
              return { id, isPlayer: pIds.includes(id), drsActive, distM, hasBadge };
            });
          const drsBadge = document.querySelector('[data-testid="drs-global-badge"]')?.textContent ?? '';
          return { cars, drsBadge };
        }, playerIds);

        for (const c of snap.cars) {
          if (c.drsActive) {
            if (!c.hasBadge) missingBadgeMismatches += 1;
            const insideAny = mapInfo.zones.some((z) => inZone(z, c.distM));
            if (!insideAny) {
              outOfZoneMismatches += 1;
            }
            if (c.isPlayer) {
              if (!sawPlayerOpen) {
                sawPlayerOpen = true;
                sampleOpenEvents.push({ role: 'player', id: c.id, distM: c.distM, hasBadge: c.hasBadge });
              }
            } else if (!sawRivalOpen) {
              sawRivalOpen = true;
              sampleOpenEvents.push({ role: 'rival', id: c.id, distM: c.distM, hasBadge: c.hasBadge });
            }
          } else {
            if (c.isPlayer && sawPlayerOpen && !mapInfo.zones.some((z) => inZone(z, c.distM))) {
              sawPlayerClose = true;
            }
            if (!c.isPlayer && sawRivalOpen && !mapInfo.zones.some((z) => inZone(z, c.distM))) {
              sawRivalClose = true;
            }
          }
        }

        // Prefer capturing a screenshot when a player car has DRS active on the map (or rival fallback)
        if (
          (!sawActiveShot && snap.cars.some((c) => c.drsActive && c.hasBadge)) ||
          (sawActiveShot && !sawPlayerShot && snap.cars.some((c) => c.isPlayer && c.drsActive && c.hasBadge))
        ) {
          const isPlayerActive = snap.cars.some((c) => c.isPlayer && c.drsActive && c.hasBadge);
          sawActiveShot = true;
          if (isPlayerActive) sawPlayerShot = true;
          await page.getByTestId('pause-toggle-btn').click();
          await page.waitForTimeout(150);
          await page.locator('.map-panel').screenshot({
            path: path.join(OUT_DIR, `${shotPrefix}-map-active.png`),
          });
          await page.screenshot({
            path: path.join(OUT_DIR, `${shotPrefix}-desktop-active.png`),
          });
          await page.getByTestId('pause-toggle-btn').click();
        }

        await page.waitForTimeout(120);
      }

      if (!sawActiveShot) {
        await page.locator('.map-panel').screenshot({
          path: path.join(OUT_DIR, `${shotPrefix}-map-active.png`),
        });
      }

      assert(missingBadgeMismatches === 0, `${scenarioId}: active DRS car missing map DRS badge (${missingBadgeMismatches})`);
      assert(outOfZoneMismatches === 0, `${scenarioId}: DRS active outside green map zones (${outOfZoneMismatches})`);

      // Return to briefing screen for next scenario
      await page.getByRole('button', { name: '简报' }).click();
      await page.getByTestId(`scenario-tab-${scenarioId}`).waitFor({ state: 'visible', timeout: 5000 });

      return {
        scenarioId,
        mapInfo,
        sawPlayerOpen,
        sawPlayerClose,
        sawRivalOpen,
        sawRivalClose,
        sawActiveShot,
        outOfZoneMismatches,
        missingBadgeMismatches,
        sampleOpenEvents,
      };
    };

    const hungary = await verifyCircuit({
      scenarioId: 'hist-2022-hungary-01',
      expectedZoneCount: 2,
      expectedDetCount: 1,
      playerIds: ['drv-lec', 'drv-sai'],
      shotPrefix: 'v05-drs-hungary',
      maxWaitMs: 32000,
      beforeRun: async () => {
        // SAI starts ~1.2s behind RUS; push + ERS deploy lets player close into <1.0s at the T14 detection point
        await page.getByTestId('pace-drv-sai-push').click();
        await page.getByTestId('ers-drv-sai-deploy').click();
      },
    });

    const monaco = await verifyCircuit({
      scenarioId: 'hist-2022-monaco-01',
      expectedZoneCount: 1,
      expectedDetCount: 1,
      playerIds: ['drv-lec', 'drv-sai'],
      shotPrefix: 'v05-drs-monaco',
      maxWaitMs: 48000,
    });

    assert(hungary.sawRivalOpen && hungary.sawRivalClose, 'Hungary: rival must open & close DRS');
    assert(hungary.sawPlayerOpen && hungary.sawPlayerClose, 'Hungary: player must open & close DRS');
    assert(monaco.sawRivalOpen && monaco.sawRivalClose, 'Monaco: rival must open & close DRS');
    assert(monaco.sawPlayerOpen && monaco.sawPlayerClose, 'Monaco: player must open & close DRS');
    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

    console.log(JSON.stringify({ status: 'PASSED', hungary, monaco }, null, 2));
  } finally {
    await browser.close();
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    // Restore public bundle (no pending scenarios leaked)
    execSync('npm run build --workspace=@pitwall/web', {
      cwd: process.cwd(),
      env: { ...process.env, VITE_ENABLE_PENDING_SCENARIOS: 'false' },
      stdio: 'pipe',
    });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
