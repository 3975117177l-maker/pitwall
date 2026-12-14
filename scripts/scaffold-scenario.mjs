import fs from 'node:fs';
import path from 'node:path';
import { computeBundleContentHash, loadScenarioBundle } from '../packages/scenarios/dist/index.js';

function getArg(name, fallback = null) {
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return fallback;
}

const id = getArg('id');
if (!id || !/^[a-z0-9-]+$/.test(id)) {
  console.error(
    'Usage: npm run scenarios:scaffold -- --id <slug> --title "<Title>" [--circuit "<Circuit Name>"] [--laps 50] [--pending] [--out <dir>]',
  );
  process.exit(1);
}

const title = getArg('title', `新关卡挑战 (${id})`);
const circuitName = getArg('circuit', `${title}赛道`);
const laps = Math.max(10, Number(getArg('laps', '36')) || 36);
const isPending = process.argv.includes('--pending');
const outBase = getArg('out', path.join(process.cwd(), 'content/scenarios'));
const targetDir = path.resolve(outBase, id);

if (fs.existsSync(targetDir)) {
  console.error(`Target directory already exists: ${targetDir}`);
  process.exit(1);
}

// Clone clean synthetic template (syn-dry-highspeed-01) and re-version IDs & provenance
const tplDir = path.join(process.cwd(), 'content/scenarios/syn-dry-highspeed-01');
const circuit = JSON.parse(fs.readFileSync(path.join(tplDir, 'circuit.json'), 'utf8'));
const season = JSON.parse(fs.readFileSync(path.join(tplDir, 'season.json'), 'utf8'));
const drivers = JSON.parse(fs.readFileSync(path.join(tplDir, 'drivers.json'), 'utf8'));
const ruleset = JSON.parse(fs.readFileSync(path.join(tplDir, 'ruleset.json'), 'utf8'));
const scenario = JSON.parse(fs.readFileSync(path.join(tplDir, 'scenario.json'), 'utf8'));

circuit.id = `circuit-${id}`;
circuit.version = '1.0.0';
circuit.layoutVersion = 'v1';
circuit.name = circuitName;
circuit.provenance = isPending ? 'estimated' : 'synthetic';

season.id = `season-${id}`;
season.version = '1.0.0';
drivers.id = `drivers-${id}`;
drivers.version = '1.0.0';
drivers.seasonId = season.id;
ruleset.id = `ruleset-${id}`;
ruleset.version = '1.0.0';

scenario.id = id;
scenario.version = '1.0.0';
scenario.title = title;
scenario.subtitle = `${circuitName} · ${laps} 圈策略挑战`;
scenario.synthetic = !isPending;
scenario.scheduledLaps = laps;
scenario.refs = {
  circuit: { id: circuit.id, version: circuit.version },
  season: { id: season.id, version: season.version },
  drivers: { id: drivers.id, version: drivers.version },
  ruleset: { id: ruleset.id, version: ruleset.version },
};
scenario.provenance = {
  dataClass: isPending ? 'estimated' : 'synthetic',
  licenseStatus: isPending ? 'pending' : 'synthetic-internal',
  sourceNote: isPending
    ? '待授权历史关卡草稿（仅限本地 pendingScenarios.ts 研发预览，待补充公开赛事数据源与授权审核记录）'
    : 'Pitwall 标准化脚手架生成的独立原创合成模板（可直接进行参数校准与回归校验）',
};

const bundle = loadScenarioBundle({ circuit, season, drivers, ruleset, scenario });
const contentHash = computeBundleContentHash(bundle);

fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(path.join(targetDir, 'circuit.json'), `${JSON.stringify(circuit, null, 2)}\n`);
fs.writeFileSync(path.join(targetDir, 'season.json'), `${JSON.stringify(season, null, 2)}\n`);
fs.writeFileSync(path.join(targetDir, 'drivers.json'), `${JSON.stringify(drivers, null, 2)}\n`);
fs.writeFileSync(path.join(targetDir, 'ruleset.json'), `${JSON.stringify(ruleset, null, 2)}\n`);
fs.writeFileSync(path.join(targetDir, 'scenario.json'), `${JSON.stringify(scenario, null, 2)}\n`);

console.log(
  JSON.stringify(
    {
      status: 'CREATED',
      directory: path.relative(process.cwd(), targetDir),
      scenarioId: id,
      licenseStatus: scenario.provenance.licenseStatus,
      contentHash,
    },
    null,
    2,
  ),
);
