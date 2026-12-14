#!/usr/bin/env node
/**
 * Mandatory quality-gate runner (AGENTS.md §6) with durable evidence.
 *
 * Runs the repository gates in order against the CURRENT working tree and records,
 * for every step, the exact command, exit code, wall time and full output in
 * `gate-logs/<UTC-stamp>/`, plus a machine-readable `summary.json` and a short
 * `summary.md` that can be pasted into an issue/PR. It never edits sources, never
 * retries a failing gate and never marks a skipped or unavailable gate as passed.
 *
 * Usage:
 *   node scripts/run-gates.mjs [--skip-ci] [--mobile] [--xbrowser] [--perf] [--grep <pattern>] [--publish]
 *     --skip-ci   reuse the installed node_modules instead of `npm ci` (recorded as SKIPPED; blocks full pass)
 *     --mobile    run tablet/mobile Playwright projects (tablet-landscape, tablet-portrait, mobile-portrait, mobile-compact)
 *     --xbrowser  additionally run Playwright Firefox and WebKit projects when installed (marks missing binaries UNAVAILABLE)
 *     --perf      also run `npm run perf:baseline` (writes gate-logs/<stamp>/perf.json)
 *     --grep      forward a Playwright --grep filter (recorded; partial E2E is never a full pass)
 *     --publish   ONLY if every required gate passed on a clean tree: push HEAD to origin under its
 *                 branch name, fast-forward origin/main to HEAD (plain push, never --force; rejected
 *                 unless origin/main is an ancestor of HEAD) and record the remote SHAs afterwards
 *
 * Double-click helper for Windows Explorer: scripts/run-gates.cmd
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1] : null;
};

if (has('--help') || has('-h')) {
  process.stdout.write(
    [
      'Usage: node scripts/run-gates.mjs [--skip-ci] [--mobile] [--xbrowser] [--perf] [--grep <pattern>] [--publish]',
      '  --skip-ci   reuse installed node_modules (recorded as SKIPPED; never a full pass)',
      '  --mobile    also run Playwright tablet/mobile projects (emulated viewport/touch, NOT physical devices)',
      '  --xbrowser  also run Playwright --project=firefox and --project=webkit when binaries are installed',
      '  --perf      also run npm run perf:baseline into gate-logs/<stamp>/perf.json',
      '  --grep      forward Playwright --grep filter (partial E2E; never a full pass)',
      '  --publish   fast-forward push clean verified HEAD to origin/main (never --force)',
    ].join('\n') + '\n'
  );
  process.exit(0);
}

const root = process.cwd();

function parseSemver(version) {
  const match = String(version).trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function satisfiesComparator(ver, token) {
  const m = token.trim().match(/^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!m) return false;
  const op = m[1] ?? '=';
  const major = Number(m[2]);
  const minor = m[3] !== undefined ? Number(m[3]) : 0;
  const patch = m[4] !== undefined ? Number(m[4]) : 0;
  const target = [major, minor, patch];
  const cmp = compareSemver(ver, target);

  if (op === '=') return cmp === 0;
  if (op === '>=') return cmp >= 0;
  if (op === '>') return cmp > 0;
  if (op === '<=') return cmp <= 0;
  if (op === '<') return cmp < 0;
  if (op === '^') {
    if (cmp < 0) return false;
    const upper =
      major > 0 ? [major + 1, 0, 0] : minor > 0 ? [0, minor + 1, 0] : [0, 0, patch + 1];
    return compareSemver(ver, upper) < 0;
  }
  if (op === '~') {
    if (cmp < 0) return false;
    const upper = m[3] !== undefined ? [major, minor + 1, 0] : [major + 1, 0, 0];
    return compareSemver(ver, upper) < 0;
  }
  return false;
}

function satisfiesNodeEngine(nodeVersion, rangeExpr) {
  const ver = parseSemver(nodeVersion);
  if (!ver) return false;
  return String(rangeExpr)
    .split('||')
    .some((clause) => {
      const tokens = clause.trim().split(/\s+/).filter(Boolean);
      return tokens.length > 0 && tokens.every((tok) => satisfiesComparator(ver, tok));
    });
}

function detectLocalNode24Bin() {
  const candidates = ['/home/admin/.local/node-v24.19.0/bin'];
  const home = process.env.HOME || os.homedir();
  if (home) {
    const localDir = path.join(home, '.local');
    try {
      if (fs.existsSync(localDir)) {
        for (const entry of fs.readdirSync(localDir)) {
          if (/^node-v(?:24|22)\./.test(entry)) {
            candidates.push(path.join(localDir, entry, 'bin'));
          }
        }
      }
    } catch {
      // Ignore unreadable home directories
    }
  }
  const binaryName = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, binaryName))) {
      return dir;
    }
  }
  return null;
}

function enforceNodeEngine() {
  const pkgPath = path.join(root, 'package.json');
  let requiredRange = '^22.12.0 || >=24.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (typeof pkg?.engines?.node === 'string' && pkg.engines.node.trim()) {
      requiredRange = pkg.engines.node.trim();
    }
  } catch {
    // Fall back to default range if package.json is unreadable
  }

  if (satisfiesNodeEngine(process.versions.node, requiredRange)) {
    return requiredRange;
  }

  const localNodeBin = detectLocalNode24Bin();
  const lines = [
    `[gates] ERROR: Unsupported Node.js runtime ${process.version} (${process.execPath}).`,
    `[gates] Required by package.json engines.node: ${requiredRange}`,
    '[gates] Vite 7 and Vitest 5 require Node ^22.12.0 or >=24.0.0 (older Node releases fail inside Vitest with missing ES2024 APIs such as Map.groupBy).',
  ];
  if (localNodeBin) {
    lines.push(`[gates] Compatible local Node installation detected at: ${localNodeBin}`);
    lines.push('[gates] Prepend it to PATH and re-run:');
    lines.push(`  export PATH="${localNodeBin}:$PATH"`);
    lines.push(`  node scripts/run-gates.mjs${args.length ? ` ${args.join(' ')}` : ''}`);
  } else {
    lines.push('[gates] Switch to Node 24 LTS (or Node >=22.12.0) via nvm/fnm/asdf or your Node installer, then re-run.');
    lines.push('  Example: nvm use 24 && node scripts/run-gates.mjs');
  }
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exit(1);
}

const requiredNodeRange = enforceNodeEngine();

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(root, 'gate-logs', stamp);
fs.mkdirSync(outDir, { recursive: true });

const cpuCount = os.cpus().length;
const lowCoreHost = cpuCount <= 4;
const vitestMaxWorkers = lowCoreHost ? 1 : 'default';
// On <=4-core hosts cap Vitest to 1 worker (`npm run verify` -> `test:ci` -> `--maxWorkers=1`);
// on >4-core hosts use Vitest's multi-core default via `npm run test` so reporting stays truthful.
const verifyCmd = lowCoreHost
  ? 'npm run typecheck && npm run lint && npx vitest run tests/unit --maxWorkers=1 && npm run build'
  : 'npm run typecheck && npm run lint && npm run test && npm run build';

const MOBILE_TABLET_PROJECTS = [
  'tablet-landscape',
  'tablet-portrait',
  'mobile-portrait',
  'mobile-compact',
];
const mobileProjectFlags = MOBILE_TABLET_PROJECTS.map((p) => `--project=${p}`).join(' ');

const grep = argValue('--grep');
const grepArg = grep ? ` --grep ${JSON.stringify(grep)}` : '';
const runMobile = has('--mobile');
const runXBrowser = has('--xbrowser');

const steps = [
  { id: 'env-node', cmd: 'node -v' },
  { id: 'env-npm', cmd: 'npm -v' },
  { id: 'git-head', cmd: 'git rev-parse HEAD' },
  { id: 'git-branch', cmd: 'git rev-parse --abbrev-ref HEAD' },
  { id: 'git-status', cmd: 'git status --porcelain' },
  { id: 'npm-ci', cmd: 'npm ci --no-audit --no-fund', skip: has('--skip-ci') ? 'requested --skip-ci' : null },
  { id: 'verify', cmd: verifyCmd },
  { id: 'smoke-static', cmd: 'npm run smoke:static' },
  { id: 'smoke-static-browser', cmd: 'node scripts/smoke-static.mjs --browser' },
  {
    id: 'e2e-chromium',
    cmd: `npx playwright test --project=desktop-chromium --reporter=line${grepArg}`,
    // Screenshots taken by the specs' maybeShot() land next to the logs as visual evidence.
    env: { MFC_SCREENSHOT_DIR: path.join(outDir, 'screens') },
    requiresBrowser: 'chromium',
  },
  ...(runMobile
    ? [
        {
          id: 'e2e-mobile-tablet',
          cmd: `npx playwright test ${mobileProjectFlags} --reporter=line${grepArg}`,
          env: { MFC_SCREENSHOT_DIR: path.join(outDir, 'screens') },
          requiresBrowser: 'chromium',
        },
      ]
    : []),
  ...(runXBrowser
    ? [
        {
          id: 'e2e-firefox',
          cmd: `npx playwright test --project=firefox --reporter=line${grepArg}`,
          env: { PLAYWRIGHT_XBROWSER: '1' },
          optional: true,
          requiresBrowser: 'firefox',
        },
        {
          id: 'e2e-webkit',
          cmd: `npx playwright test --project=webkit --reporter=line${grepArg}`,
          env: { PLAYWRIGHT_XBROWSER: '1' },
          optional: true,
          requiresBrowser: 'webkit',
        },
      ]
    : []),
  { id: 'npm-audit', cmd: 'npm audit --omit=dev', optional: true },
  { id: 'npm-audit-all', cmd: 'npm audit', optional: true },
  ...(has('--perf')
    ? [{ id: 'perf-baseline', cmd: `npm run perf:baseline -- --out "${path.join(outDir, 'perf.json')}"` }]
    : []),
];

async function detectPlaywrightBrowsers() {
  const playwrightEntry = path.join(root, 'node_modules', '@playwright', 'test', 'index.mjs');
  try {
    const pw = fs.existsSync(playwrightEntry)
      ? await import(pathToFileURL(playwrightEntry).href)
      : await import('@playwright/test');
    const inspect = (browserType) => {
      try {
        const executablePath = browserType.executablePath();
        return {
          installed: Boolean(executablePath && fs.existsSync(executablePath)),
          executablePath,
        };
      } catch (err) {
        return {
          installed: false,
          executablePath: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };
    return {
      detected: true,
      chromium: inspect(pw.chromium),
      firefox: inspect(pw.firefox),
      webkit: inspect(pw.webkit),
    };
  } catch (err) {
    return {
      detected: false,
      error: err instanceof Error ? err.message : String(err),
      chromium: { installed: false, executablePath: null },
      firefox: { installed: false, executablePath: null },
      webkit: { installed: false, executablePath: null },
    };
  }
}

function run(cmd, logFile, extraEnv = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const log = fs.createWriteStream(logFile);
    log.write(`$ ${cmd}\n# cwd ${root}\n# started ${new Date(started).toISOString()}\n\n`);
    const child = spawn(cmd, { cwd: root, shell: true, env: { ...process.env, FORCE_COLOR: '0', CI: '1', ...extraEnv } });
    let tail = '';
    const onData = (buf) => {
      const text = buf.toString();
      log.write(text);
      tail = (tail + text).slice(-4000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => {
      const seconds = (Date.now() - started) / 1000;
      log.end(`\n# exit ${code} after ${seconds.toFixed(1)} s\n`);
      resolve({ code, seconds, tail });
    });
  });
}

let browserMatrix = null;
const results = [];
let blocked = false;

for (const [index, step] of steps.entries()) {
  const logFile = path.join(outDir, `${String(index).padStart(2, '0')}-${step.id}.log`);

  if (step.requiresBrowser && !browserMatrix) {
    browserMatrix = await detectPlaywrightBrowsers();
  }

  // Optional diagnostics (audit, extra browsers) still run after a failure; required gates do not.
  if (step.skip || (blocked && !step.optional)) {
    const reason = step.skip ?? 'not run: an earlier required gate failed';
    fs.writeFileSync(logFile, `$ ${step.cmd}\n# SKIPPED: ${reason}\n`);
    results.push({ ...step, status: 'SKIPPED', reason, code: null, seconds: 0 });
    continue;
  }

  if (step.requiresBrowser) {
    if (!browserMatrix?.detected) {
      const reason = `Playwright package unavailable in node_modules (${browserMatrix?.error ?? 'not installed'})`;
      fs.writeFileSync(logFile, `$ ${step.cmd}\n# UNAVAILABLE: ${reason}\n`);
      const status = step.optional ? 'UNAVAILABLE' : 'FAIL';
      results.push({ ...step, status, reason, code: null, seconds: 0 });
      process.stdout.write(`[gates] ${step.id}: ${status} (${reason})\n`);
      if (!step.optional) blocked = true;
      continue;
    }
    const browserInfo = browserMatrix[step.requiresBrowser];
    if (browserInfo && !browserInfo.installed) {
      const reason = `Playwright ${step.requiresBrowser} binary not installed (${browserInfo.executablePath ?? 'unknown path'})`;
      fs.writeFileSync(logFile, `$ ${step.cmd}\n# UNAVAILABLE: ${reason}\n`);
      const status = step.optional ? 'UNAVAILABLE' : 'FAIL';
      results.push({ ...step, status, reason, code: null, seconds: 0 });
      process.stdout.write(`[gates] ${step.id}: ${status} (${reason})\n`);
      if (!step.optional) blocked = true;
      continue;
    }
  }

  process.stdout.write(`[gates] ${step.id}: ${step.cmd}\n`);
  const { code, seconds, tail } = await run(step.cmd, logFile, step.env);
  const status = code === 0 ? 'PASS' : step.optional ? 'FAIL(optional)' : 'FAIL';
  results.push({ ...step, status, code, seconds, tail: tail.split('\n').slice(-12).join('\n') });
  process.stdout.write(`[gates] ${step.id}: ${status} (${seconds.toFixed(1)} s)\n`);
  if (status === 'FAIL' && !step.id.startsWith('env') && !step.id.startsWith('git')) blocked = true;
}

if (!browserMatrix) {
  browserMatrix = await detectPlaywrightBrowsers();
}

const statusIndex = steps.findIndex((st) => st.id === 'git-status');
const statusLog = fs.readFileSync(
  path.join(outDir, `${String(statusIndex).padStart(2, '0')}-git-status.log`),
  'utf8'
);
// Any porcelain entry (modified, staged, untracked, renamed, conflicted, type change…) = dirty.
const dirtyTree = statusLog
  .split('\n')
  .some((line) => line.length > 3 && !line.startsWith('$ ') && !line.startsWith('# '));
const partialE2e = Boolean(grep);

const stepById = (id) => results.find((r) => r.id === id);
const formatBrowserStatus = (stepId, browserKey, runFlagHint) => {
  const step = stepById(stepId);
  const installed = browserMatrix?.[browserKey]?.installed ?? false;
  if (!step) {
    return installed
      ? `NOT RUN (binary installed; pass ${runFlagHint} to run)`
      : `UNAVAILABLE (binary not installed; pass ${runFlagHint} after npx playwright install ${browserKey})`;
  }
  if (step.status === 'PASS') return 'PASS';
  if (step.status === 'UNAVAILABLE') return `UNAVAILABLE (${step.reason})`;
  return `${step.status}${step.reason ? ` (${step.reason})` : ''}`;
};

const desktopStep = stepById('e2e-chromium');
const mobileStep = stepById('e2e-mobile-tablet');
const mobileStepIndex = steps.findIndex((st) => st.id === 'e2e-mobile-tablet');
let mobileExecutedProjects = [];
if (mobileStep && mobileStepIndex !== -1 && mobileStep.status !== 'SKIPPED' && mobileStep.status !== 'UNAVAILABLE') {
  try {
    const mobileLog = fs.readFileSync(
      path.join(outDir, `${String(mobileStepIndex).padStart(2, '0')}-e2e-mobile-tablet.log`),
      'utf8'
    );
    mobileExecutedProjects = MOBILE_TABLET_PROJECTS.filter((proj) => mobileLog.includes(`[${proj}]`));
  } catch {
    mobileExecutedProjects = [];
  }
}
const mobileMissingProjects = MOBILE_TABLET_PROJECTS.filter((proj) => !mobileExecutedProjects.includes(proj));
const formatMobileCoverage = () => {
  if (!mobileStep) {
    return `NOT RUN (pass --mobile to run matching specs across ${MOBILE_TABLET_PROJECTS.join(', ')} via Playwright emulation)`;
  }
  if (mobileExecutedProjects.length > 0) {
    const executedNote = `executed matching specs in: ${mobileExecutedProjects.join(', ')}`;
    const emptyNote =
      mobileMissingProjects.length > 0
        ? `; 0 matching specs in: ${mobileMissingProjects.join(', ')}`
        : '';
    return `${mobileStep.status} (Playwright Chromium viewport/touch emulation — ${executedNote}${emptyNote} — NOT physical hardware)`;
  }
  return `${mobileStep.status} (Playwright Chromium viewport/touch emulation across ${MOBILE_TABLET_PROJECTS.join(', ')}; inspect log for matched projects — NOT physical hardware)`;
};
const coverageDisclosure = {
  desktopChromium: desktopStep
    ? `${desktopStep.status} (Playwright headless Chromium / SwiftShader software WebGL2 — NOT hardware GPU evidence)`
    : 'NOT RUN',
  mobileTabletEmulated: formatMobileCoverage(),
  firefox: formatBrowserStatus('e2e-firefox', 'firefox', '--xbrowser'),
  webkit: formatBrowserStatus('e2e-webkit', 'webkit', '--xbrowser'),
  physicalMobileDevices:
    'NOT TESTED (automated Playwright runner uses desktop viewport/touch emulation only; physical iOS Safari / Android Chrome require manual device verification)',
  hardwareGpu: has('--perf')
    ? 'See perf.json webgl.isSoftwareRenderer (software SwiftShader is NOT hardware GPU evidence)'
    : 'NOT TESTED (Playwright E2E uses software SwiftShader WebGL2; run npm run perf:baseline on a GPU host for real GPU profiling)',
};

const summary = {
  stamp,
  dirtyTree,
  partialE2e,
  host: {
    platform: process.platform,
    release: os.release(),
    cpus: cpuCount,
    lowCoreHost,
    vitestMaxWorkers,
    node: process.version,
    requiredNodeEngine: requiredNodeRange,
  },
  args,
  browserMatrix,
  coverageDisclosure,
  results: results.map(({ id, cmd, status, code, seconds, reason }) => ({ id, cmd, status, code, seconds, reason })),
  // A dirty tree or a --grep subset can never count as a full pass of the recorded HEAD.
  allRequiredPassed:
    !dirtyTree &&
    !partialE2e &&
    results.every((r) => r.status === 'PASS' || r.optional || r.id === 'git-status'),
};

// Optional publication of exactly the verified commit (AGENTS.md §7 remote-integration gate).
if (has('--publish')) {
  const statusStep = results.find((r) => r.id === 'git-status');
  const dirty = dirtyTree;
  const publish = [];
  const pubRun = async (id, cmd) => {
    const logFile = path.join(outDir, `pub-${id}.log`);
    process.stdout.write(`[publish] ${id}: ${cmd}\n`);
    const r = await run(cmd, logFile, { GIT_TERMINAL_PROMPT: '0' });
    publish.push({ id, cmd, code: r.code, tail: r.tail.trim().split('\n').slice(-4).join('\n') });
    return r.code === 0;
  };
  if (!summary.allRequiredPassed || !statusStep || dirty) {
    publish.push({
      id: 'refused',
      cmd: '-',
      code: null,
      tail: dirty
        ? 'working tree not clean'
        : partialE2e
          ? 'partial E2E (--grep)'
          : has('--skip-ci')
            ? 'skipped clean lockfile install (--skip-ci)'
            : 'required gate failed',
    });
  } else {
    const branch = results.find((r) => r.id === 'git-branch')?.tail?.trim().split('\n')[0] ?? '';
    const ok =
      (await pubRun('fetch', 'git fetch origin')) &&
      (await pubRun('ff-check', 'git merge-base --is-ancestor origin/main HEAD')) &&
      (branch && branch !== 'HEAD' && branch !== 'main' ? await pubRun('push-branch', `git push origin HEAD:refs/heads/${branch}`) : true) &&
      (await pubRun('push-main', 'git push origin HEAD:refs/heads/main'));
    await pubRun('remote-heads', 'git ls-remote origin refs/heads/main' + (branch && branch !== 'HEAD' ? ` refs/heads/${branch}` : ''));
    await pubRun('local-head', 'git rev-parse HEAD');
    summary.published = ok;
  }
  summary.publish = publish;
}

fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
const md = [
  `# Gate run ${stamp}`,
  '',
  `Host: ${summary.host.platform} ${summary.host.release}, ${summary.host.cpus} CPUs${summary.host.lowCoreHost ? ' (low-core cap: Vitest --maxWorkers=1)' : ''}, Node ${summary.host.node} (engines: \`${summary.host.requiredNodeEngine}\`)`,
  '',
  `Overall: ${summary.allRequiredPassed ? 'ALL REQUIRED GATES PASSED' : 'NOT A FULL PASS'}${dirtyTree ? ' — working tree was dirty (results do not describe HEAD alone)' : ''}${partialE2e ? ' — partial E2E (--grep)' : ''}${has('--skip-ci') ? ' — clean lockfile install skipped (--skip-ci)' : ''}`,
  '',
  '| Step | Command | Status | Exit | Time (s) |',
  '|---|---|---|---|---|',
  ...summary.results.map((r) => `| ${r.id} | \`${r.cmd}\` | ${r.status}${r.reason ? ` (${r.reason})` : ''} | ${r.code ?? '–'} | ${r.seconds.toFixed(1)} |`),
  '',
  '## Browser, Device & Hardware Coverage Disclosure',
  '',
  '| Target | Installed | Status / Scope Disclosure |',
  '|---|---|---|',
  `| Desktop Chromium (\`desktop-chromium\`) | ${browserMatrix.chromium.installed ? 'yes' : 'no'} | ${coverageDisclosure.desktopChromium} |`,
  `| Mobile & Tablet Emulation (\`tablet-*\`, \`mobile-*\`) | ${browserMatrix.chromium.installed ? 'yes (Chromium)' : 'no'} | ${coverageDisclosure.mobileTabletEmulated} |`,
  `| Firefox (\`firefox\`) | ${browserMatrix.firefox.installed ? 'yes' : 'no'} | ${coverageDisclosure.firefox} |`,
  `| WebKit / Safari (\`webkit\`) | ${browserMatrix.webkit.installed ? 'yes' : 'no'} | ${coverageDisclosure.webkit} |`,
  `| Physical Mobile Devices (iOS / Android) | n/a | ${coverageDisclosure.physicalMobileDevices} |`,
  `| Real Hardware GPU | n/a | ${coverageDisclosure.hardwareGpu} |`,
  '',
  ...(summary.publish
    ? ['## Publish', '', ...summary.publish.map((p) => `- ${p.id}: \`${p.cmd}\` → exit ${p.code ?? '–'}\n\n  \`\`\`\n  ${p.tail.replace(/\n/g, '\n  ')}\n  \`\`\``), '']
    : []),
  ...results.filter((r) => r.tail).map((r) => `<details><summary>${r.id} tail</summary>\n\n\`\`\`\n${r.tail}\n\`\`\`\n</details>`),
].join('\n');
fs.writeFileSync(path.join(outDir, 'summary.md'), md);
fs.writeFileSync(path.join(root, 'gate-logs', 'LATEST'), stamp);
process.stdout.write(`[gates] evidence written to ${outDir}\n`);
process.exitCode = summary.allRequiredPassed ? 0 : 1;
