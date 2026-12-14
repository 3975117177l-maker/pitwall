import fs from 'node:fs';
import path from 'node:path';
import { computeBundleContentHash, loadScenarioBundle } from '../packages/scenarios/dist/index.js';

const rootDir = process.cwd();
const scenariosRoot = path.join(rootDir, 'content/scenarios');
const REQUIRED_FILES = ['circuit.json', 'season.json', 'drivers.json', 'ruleset.json', 'scenario.json'];

const targetDirArg = process.argv.find((a) => a.startsWith('--dir='));
const dirs = targetDirArg
  ? [path.resolve(rootDir, targetDirArg.slice('--dir='.length))]
  : fs
      .readdirSync(scenariosRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(scenariosRoot, e.name))
      .sort();

const results = [];
const errors = [];

for (const dir of dirs) {
  const folderName = path.basename(dir);
  const missing = REQUIRED_FILES.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length > 0) {
    errors.push(`${folderName}: missing files [${missing.join(', ')}]`);
    continue;
  }

  try {
    const raw = {
      circuit: JSON.parse(fs.readFileSync(path.join(dir, 'circuit.json'), 'utf8')),
      season: JSON.parse(fs.readFileSync(path.join(dir, 'season.json'), 'utf8')),
      drivers: JSON.parse(fs.readFileSync(path.join(dir, 'drivers.json'), 'utf8')),
      ruleset: JSON.parse(fs.readFileSync(path.join(dir, 'ruleset.json'), 'utf8')),
      scenario: JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8')),
    };

    const bundle = loadScenarioBundle(raw);
    const hash = computeBundleContentHash(bundle);

    // Geometry completeness check
    if (!Array.isArray(bundle.circuit.trackPoints) || bundle.circuit.trackPoints.length < 8) {
      errors.push(`${folderName}: circuit.trackPoints must contain at least 8 points`);
    }
    if (!Array.isArray(bundle.circuit.pitPoints) || bundle.circuit.pitPoints.length < 2) {
      errors.push(`${folderName}: circuit.pitPoints must contain at least 2 points`);
    }

    // Provenance & license check
    const prov = bundle.scenario.provenance;
    if (!prov || !['synthetic-internal', 'licensed', 'pending'].includes(prov.licenseStatus)) {
      errors.push(`${folderName}: invalid provenance.licenseStatus`);
    }
    if (!prov || typeof prov.sourceNote !== 'string' || prov.sourceNote.trim().length < 5) {
      errors.push(`${folderName}: provenance.sourceNote must be a non-empty descriptive string`);
    }
    if (!prov || !['synthetic', 'observed', 'estimated', 'simulated', 'forecast'].includes(prov.dataClass)) {
      errors.push(`${folderName}: invalid provenance.dataClass`);
    }
    if (bundle.scenario.synthetic && prov.licenseStatus === 'pending') {
      errors.push(`${folderName}: synthetic scenario should not carry licenseStatus=pending`);
    }
    if (!bundle.scenario.synthetic && prov.licenseStatus === 'synthetic-internal') {
      errors.push(`${folderName}: non-synthetic scenario cannot claim synthetic-internal license`);
    }

    // Mandatory dry compound feasibility check for player cars
    const drySet = new Set(['S', 'M', 'H']);
    if (bundle.ruleset.mandatoryDryCompounds > 0) {
      for (const pid of bundle.scenario.playerDriverIds) {
        const car = bundle.scenario.initialCars.find((c) => c.driverId === pid);
        if (!car) continue;
        const distinctDry = new Set([
          ...(car.usedDryCompounds ?? []),
          ...(drySet.has(car.currentTyre.compound) ? [car.currentTyre.compound] : []),
          ...car.tyreInventory.filter((s) => s.available && drySet.has(s.compound)).map((s) => s.compound),
        ]);
        if (distinctDry.size < bundle.ruleset.mandatoryDryCompounds) {
          errors.push(
            `${folderName}: player "${pid}" only has ${distinctDry.size} dry compounds available, < mandatory ${bundle.ruleset.mandatoryDryCompounds}`,
          );
        }
      }
    }

    // Pre-takeover history consistency check
    const pre = bundle.scenario.preTakeoverHistory;
    if (pre) {
      const takeoverLap = bundle.scenario.takeoverLap ?? 1;
      for (const stint of pre.stints ?? []) {
        if (stint.startLap > stint.endLap || stint.endLap > takeoverLap) {
          errors.push(
            `${folderName}: invalid preTakeoverHistory stint (${stint.driverId} L${stint.startLap}-L${stint.endLap}, takeover L${takeoverLap})`,
          );
        }
      }
    }

    const drsZones = bundle.circuit.overtakingZones.filter((z) => z.drs !== false);
    results.push({
      id: bundle.scenario.id,
      version: bundle.scenario.version,
      licenseStatus: prov.licenseStatus,
      synthetic: bundle.scenario.synthetic,
      cars: bundle.scenario.initialCars.length,
      drsZones: drsZones.length,
      contentHash: hash,
      status: 'OK',
    });
  } catch (err) {
    errors.push(`${folderName}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

if (errors.length > 0) {
  console.error('Scenario validation FAILED:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}

console.log(JSON.stringify({ status: 'PASSED', validatedCount: results.length, scenarios: results }, null, 2));
