import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();

function runStep(label, cmd, extraEnv = {}) {
  const t0 = Date.now();
  const out = execSync(cmd, {
    cwd: rootDir,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { label, durationMs: Date.now() - t0, out: out.trim() };
}

const checks = [];
const failures = [];

try {
  // 1. Incremental TypeScript check
  checks.push(runStep('typecheck', 'npx tsc -b'));

  // 2. Module & purity boundaries
  checks.push(runStep('boundaries', 'node scripts/check-boundaries.mjs'));

  // 3. Fast frontend unit tests
  checks.push(runStep('web_unit_tests', 'npx vitest run apps/web'));

  // 4. Web public production build (pending scenarios strictly disabled)
  checks.push(
    runStep('web_public_build', 'npm -w apps/web run build', {
      VITE_ENABLE_PENDING_SCENARIOS: 'false',
    }),
  );

  // 5. Inspect apps/web/dist for public isolation, bundle budgets, WebP hero covers & lazy Germany chunk
  const assetsDir = path.join(rootDir, 'apps/web/dist/assets');
  const assetFiles = fs.readdirSync(assetsDir);
  const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
  const cssFiles = assetFiles.filter((f) => f.endsWith('.css'));
  const allJs = jsFiles.map((f) => fs.readFileSync(path.join(assetsDir, f), 'utf8')).join('\n');

  const mainJs = jsFiles.find((f) => f.startsWith('index-'));
  const mainJsContent = mainJs ? fs.readFileSync(path.join(assetsDir, mainJs), 'utf8') : '';
  const workerJs = jsFiles.find((f) => f.startsWith('predictionWorker-'));
  const mainCss = cssFiles.find((f) => f.startsWith('index-'));

  const sizes = {
    mainJsBytes: mainJs ? fs.statSync(path.join(assetsDir, mainJs)).size : 0,
    workerJsBytes: workerJs ? fs.statSync(path.join(assetsDir, workerJs)).size : 0,
    mainCssBytes: mainCss ? fs.statSync(path.join(assetsDir, mainCss)).size : 0,
  };

  const pendingIds = [];
  for (const entry of fs.readdirSync(path.join(rootDir, 'content/scenarios'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const scPath = path.join(rootDir, 'content/scenarios', entry.name, 'scenario.json');
    if (!fs.existsSync(scPath)) continue;
    const sc = JSON.parse(fs.readFileSync(scPath, 'utf8'));
    if (sc?.provenance?.licenseStatus === 'pending') {
      pendingIds.push(sc.id);
    }
  }

  const leakedPendingIds = pendingIds.filter((pid) => allJs.includes(pid));
  const syntheticIds = ['syn-wet-street-01', 'syn-dry-highspeed-01', 'syn-riviera-gp-01', 'syn-danube-gp-01'];
  const leakedSyntheticIds = syntheticIds.filter((sid) => allJs.includes(sid));
  const hasPublicMonaco = allJs.includes('hist-2022-monaco-01');
  const hasPublicHungary = allJs.includes('hist-2022-hungary-01');
  const hasPublicSilverstone = allJs.includes('hist-2022-silverstone-01');
  const hasPublicGermany = allJs.includes('hist-2019-germany-01');
  const hasLazyGermanyCircuit = allJs.includes('circuit-2019-hockenheim');
  const germanyCircuitBakedIntoMain = mainJsContent.includes('circuit-2019-hockenheim');

  if (leakedPendingIds.length > 0) {
    failures.push(`Pending-license scenario IDs leaked into public dist: ${leakedPendingIds.join(', ')}`);
  }
  if (leakedSyntheticIds.length > 0) {
    failures.push(`Removed synthetic test fixtures leaked into public dist: ${leakedSyntheticIds.join(', ')}`);
  }
  if (!hasPublicMonaco || !hasPublicHungary || !hasPublicSilverstone || !hasPublicGermany) {
    failures.push('Expected licensed Monaco, Hungary, Silverstone, and Germany scenarios in public dist');
  }
  if (germanyCircuitBakedIntoMain) {
    failures.push('Germany circuit geometry (circuit-2019-hockenheim) must not be baked into main index JS bundle');
  }
  if (!hasLazyGermanyCircuit) {
    failures.push('Expected lazy chunk for Germany circuit geometry (circuit-2019-hockenheim) in public dist');
  }

  const requiredAssets = [
    'images/germany-hero.webp',
    'images/hungary-hero.webp',
    'images/monaco-hero.webp',
    'images/silverstone-hero.webp',
    'licenses/f1-circuits-MIT.txt',
  ];
  for (const file of requiredAssets) {
    if (!fs.existsSync(path.join(rootDir, 'apps/web/dist', file))) {
      failures.push(`Missing required web dist asset: ${file}`);
    }
  }
  const distImagesDir = path.join(rootDir, 'apps/web/dist/images');
  if (fs.existsSync(distImagesDir)) {
    const legacyHeroJpgs = fs.readdirSync(distImagesDir).filter((f) => /-hero\.jpg$/i.test(f));
    if (legacyHeroJpgs.length > 0) {
      failures.push(`Legacy hero JPG files should not ship in dist/images: ${legacyHeroJpgs.join(', ')}`);
    }
  }

  if (sizes.mainJsBytes === 0 || sizes.mainJsBytes > 950_000) {
    failures.push(`Main JS bundle size out of budget (0 < size <= 950000): ${sizes.mainJsBytes} bytes`);
  }
  if (sizes.mainCssBytes === 0 || sizes.mainCssBytes > 100_000) {
    failures.push(`Main CSS bundle size out of budget (0 < size <= 100000): ${sizes.mainCssBytes} bytes`);
  }

  if (failures.length > 0) {
    console.error('WEB GATE FAILED:');
    for (const f of failures) console.error(' -', f);
    process.exit(1);
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASSED',
        publicIsolation: {
          pendingIdsChecked: pendingIds,
          leakedPendingIds,
          leakedSyntheticIds,
          hasPublicMonaco,
          hasPublicHungary,
          hasPublicSilverstone,
          hasPublicGermany,
          hasLazyGermanyCircuit,
          germanyCircuitBakedIntoMain,
        },
        bundleBudgets: sizes,
        steps: checks.map((c) => ({ label: c.label, durationMs: c.durationMs })),
      },
      null,
      2,
    ),
  );
} catch (err) {
  const details =
    err && typeof err === 'object' && 'stdout' in err && 'stderr' in err
      ? `${err.message}\n${String(err.stdout ?? '')}\n${String(err.stderr ?? '')}`
      : err instanceof Error
        ? err.message
        : String(err);
  console.error('Web gate execution error:', details.trim());
  process.exit(1);
}
