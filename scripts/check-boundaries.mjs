import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const rootDir = process.cwd();
const errors = [];

function walkFiles(dir, exts = ['.ts', '.tsx', '.js', '.mjs']) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      results.push(fullPath);
    }
  }
  return results;
}

// 1. Root package.json must not include tools/data-pipeline in workspaces
const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
for (const ws of pkgJson.workspaces ?? []) {
  if (ws.includes('data-pipeline') || ws.includes('tools/')) {
    errors.push(`Root package.json workspace "${ws}" violates Python offline tool isolation.`);
  }
}

// 2. packages/contracts must not import sibling packages or browser/UI libraries
for (const file of walkFiles(path.join(rootDir, 'packages/contracts/src'))) {
  const content = fs.readFileSync(file, 'utf8');
  if (/@pitwall\/(simulation|scenarios|web|strategy-analysis|replay)/.test(content)) {
    errors.push(`contracts must not import sibling packages: ${path.relative(rootDir, file)}`);
  }
}

// 3. packages/simulation must be pure TS (no React/DOM/Date.now/Math.random/scenarios/real-event hardcoding)
const simFiles = walkFiles(path.join(rootDir, 'packages/simulation/src')).filter(
  (f) => !f.endsWith('.test.ts'),
);
const forbiddenSimPatterns = [
  { re: /from\s+['"]react/, msg: 'simulation must not import React' },
  { re: /from\s+['"]@pitwall\/scenarios/, msg: 'simulation must not import @pitwall/scenarios' },
  { re: /from\s+['"]@pitwall\/strategy-analysis/, msg: 'simulation must not import @pitwall/strategy-analysis' },
  { re: /\b(window|document|localStorage|indexedDB)\b/, msg: 'simulation must not access DOM/browser globals' },
  { re: /\bDate\.now\s*\(/, msg: 'simulation must not call Date.now()' },
  { re: /\bMath\.random\s*\(/, msg: 'simulation must not call Math.random()' },
  {
    re: /\b(monaco|ferrari|leclerc|sainz|verstappen|hamilton)\b/i,
    msg: 'simulation must not contain hardcoded real event or driver names',
  },
  {
    re: /syn-wet-street-01|syn-dry-highspeed-01|syn-riviera-gp-01|hist-2022-monaco-01/,
    msg: 'simulation must not hardcode scenario IDs',
  },
];

for (const file of simFiles) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rule of forbiddenSimPatterns) {
    if (rule.re.test(content)) {
      errors.push(`${rule.msg}: ${path.relative(rootDir, file)}`);
    }
  }
}

// 3b. packages/strategy-analysis must remain isolated from UI/browser/hidden schedules
const stratFiles = walkFiles(path.join(rootDir, 'packages/strategy-analysis/src')).filter(
  (f) => !f.endsWith('.test.ts'),
);
const forbiddenStratPatterns = [
  { re: /from\s+['"]react/, msg: 'strategy-analysis must not import React' },
  { re: /from\s+['"]@pitwall\/scenarios/, msg: 'strategy-analysis must not import @pitwall/scenarios' },
  { re: /\b(window|document|localStorage|indexedDB)\b/, msg: 'strategy-analysis must not access DOM/browser globals' },
  { re: /\b(Date\.now|Math\.random)\s*\(/, msg: 'strategy-analysis must not call Date.now() or Math.random()' },
  {
    re: /\.(weatherSchedule|raceControlSchedule|historicalReference|rngState)\b/,
    msg: 'strategy-analysis must not directly read hidden schedules or rngState',
  },
];
for (const file of stratFiles) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rule of forbiddenStratPatterns) {
    if (rule.re.test(content)) {
      errors.push(`${rule.msg}: ${path.relative(rootDir, file)}`);
    }
  }
}

// 3c. apps/web non-test source must never import internal synthetic test fixtures
// or the eager synchronous root @pitwall/scenarios registry (must use /web or /loader)
const webFiles = walkFiles(path.join(rootDir, 'apps/web/src')).filter((f) => !f.endsWith('.test.ts'));
for (const file of webFiles) {
  const content = fs.readFileSync(file, 'utf8');
  if (/@pitwall\/scenarios\/fixtures/.test(content)) {
    errors.push(`apps/web runtime must not import internal test fixtures: ${path.relative(rootDir, file)}`);
  }
  if (/from\s+['"]@pitwall\/scenarios['"]/.test(content)) {
    errors.push(
      `apps/web runtime must import @pitwall/scenarios/web or @pitwall/scenarios/loader instead of eager root @pitwall/scenarios: ${path.relative(rootDir, file)}`,
    );
  }
}

// 4. PROJECT_STATUS.md sprint links must resolve to existing files
const statusPath = path.join(rootDir, 'PROJECT_STATUS.md');
if (fs.existsSync(statusPath)) {
  const statusText = fs.readFileSync(statusPath, 'utf8');
  const sprintMatches = statusText.matchAll(/\((docs\/sprints\/[A-Za-z0-9_.-]+\.md)\)/g);
  for (const m of sprintMatches) {
    const target = path.join(rootDir, m[1]);
    if (!fs.existsSync(target)) {
      errors.push(`PROJECT_STATUS.md links missing sprint file: ${m[1]}`);
    }
  }
}

// 5. Git must not track raw/cache/output/venv directories under tools/data-pipeline
try {
  const tracked = execSync('git ls-files tools/data-pipeline', { cwd: rootDir, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  for (const file of tracked) {
    if (/tools\/data-pipeline\/(raw|cache|output|tmp|\.cache|\.venv|venv)\//.test(file)) {
      errors.push(`Forbidden raw/cache/env file tracked by git: ${file}`);
    }
  }
} catch {
  // Ignore if git is unavailable in some archive environment
}

if (errors.length > 0) {
  console.error('Boundary check failed:');
  for (const err of errors) {
    console.error(' -', err);
  }
  process.exit(1);
}

console.log('All module, purity, isolation, and link boundary checks passed.');
