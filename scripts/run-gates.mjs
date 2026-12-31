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
 *   node scripts/run-gates.mjs [--skip-ci] [--mobile|--desktop-only] [--xbrowser] [--perf] [--grep <pattern>] [--publish]
 *     --skip-ci   reuse the installed node_modules instead of `npm ci` (recorded as SKIPPED; blocks full pass)
 *     --mobile    explicit full mobile/tablet coverage (default; retained for compatibility)
 *     --desktop-only  diagnostic run; excludes mobile/tablet, never publishable
 *     --xbrowser  additionally run Playwright Firefox and WebKit projects when installed (marks missing binaries UNAVAILABLE)
 *     --perf      also run `npm run perf:baseline` (writes gate-logs/<stamp>/perf.json)
 *     --grep      forward a Playwright --grep filter (recorded; partial E2E is never a full pass)
 *     --publish   ONLY after all gates pass on a clean, exclusive checkout: atomically push the captured
 *                 verified SHA to origin/main (and the current branch if applicable), never force,
 *                 verify exact remote refs and fail if publication is not verified
 *
 * Double-click helper for Windows Explorer: scripts/run-gates.cmd
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { finished } from 'node:stream/promises';

const args = process.argv.slice(2);
const root = process.cwd();
const has = (flag) => options.flags.has(flag);

function parseArgs(argv) {
  const flags = new Set();
  const allowed = new Set(['--help', '-h', '--skip-ci', '--mobile', '--desktop-only', '--xbrowser', '--perf', '--grep', '--publish']);
  let grep = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!allowed.has(flag)) throw new Error(`Unknown option: ${flag}`);
    if (flags.has(flag)) throw new Error(`Duplicate option: ${flag}`);
    flags.add(flag);
    if (flag === '--grep') {
      grep = argv[++i];
      if (!grep || !grep.trim() || grep.startsWith('--')) throw new Error('--grep requires a nonempty pattern');
    }
  }
  if (flags.has('--mobile') && flags.has('--desktop-only')) throw new Error('--mobile and --desktop-only are mutually exclusive');
  if (flags.has('--publish') && ['--skip-ci', '--grep', '--desktop-only'].some((f) => flags.has(f))) {
    throw new Error('--publish requires a clean install and all desktop/mobile tests, without a grep filter');
  }
  return { flags, grep };
}

let options;
try {
  options = parseArgs(args);
} catch (error) {
  process.stderr.write(`[gates] ${error.message}\n`);
  process.exit(2);
}
if (has('--help') || has('-h')) {
  process.stdout.write([
    'Usage: node scripts/run-gates.mjs [--skip-ci] [--mobile|--desktop-only] [--xbrowser] [--perf] [--grep <pattern>] [--publish]',
    '  Default: clean install, verify, static/browser smoke, desktop + all four mobile/tablet projects.',
    '  --skip-ci, --desktop-only, --grep: diagnostic runs; never a full pass or publishable.',
    '  --xbrowser: additionally require Firefox and WebKit when requested (install binaries first).',
    '  --perf: additionally require the performance baseline.',
    '  --publish: atomically fast-forward the exact verified SHA, then verify remote refs. Never force.',
  ].join('\n') + '\n');
  process.exit(0);
}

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
const cpuCount = os.cpus().length;
const availableParallelism = os.availableParallelism();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidenceDir = path.join(root, 'gate-logs');
fs.mkdirSync(evidenceDir, { recursive: true });
const lockDir = path.join(evidenceDir, '.run-lock');
try {
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, stamp }));
} catch (error) {
  process.stderr.write(`[gates] Could not acquire exclusive gate-run lock: ${error.message}. Check for another runner; remove a stale lock only after confirming its owner is inactive.\n`);
  process.exit(1);
}
const outDir = fs.mkdtempSync(path.join(evidenceDir, `${stamp}-`));
const results = [];
const identityChecks = [];
let browserMatrix = null;

// All dynamic arguments are passed as argv, never shell-interpolated. Windows npm.cmd
// requires cmd.exe; this wrapper accepts ONLY fixed, internally-authored npm arguments.
const cmd = (executable, ...argv) => ({ executable, argv });
const node = (...argv) => cmd(process.execPath, ...argv);
const git = (...argv) => cmd('git', ...argv);
const npm = (...argv) => process.platform === 'win32'
  ? cmd('cmd.exe', '/d', '/s', '/c', `npm.cmd ${argv.join(' ')}`)
  : cmd('npm', ...argv);
const displayCommand = (command) => [command.executable, ...command.argv]
  .map((arg) => /^[A-Za-z0-9_./:=@-]+$/.test(arg) ? arg : JSON.stringify(arg)).join(' ');
const playwright = (project, reportPath) => ({
  command: node('node_modules/@playwright/test/cli.js', 'test', `--project=${project}`,
    '--reporter=line,json', '--forbid-only', `--output=${path.join(outDir, 'playwright', project)}`, ...(options.grep ? ['--grep', options.grep] : [])),
  project,
  reportPath,
  env: { PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath, MFC_SCREENSHOT_DIR: path.join(outDir, 'screens', project),
    ...(project === 'firefox' || project === 'webkit' ? { PLAYWRIGHT_XBROWSER: '1' } : {}) },
});

const MOBILE_TABLET_PROJECTS = ['tablet-landscape', 'tablet-portrait', 'mobile-portrait', 'mobile-compact'];
const projectStep = (id, project, browser) => ({
  id, ...playwright(project, path.join(outDir, `${id}.json`)), requiresBrowser: browser,
});
const steps = [
  { id: 'env-node', command: node('-v') },
  { id: 'env-npm', command: npm('-v') },
  { id: 'npm-ci', command: npm('ci', '--no-audit', '--no-fund'), skip: has('--skip-ci') ? 'requested --skip-ci' : null },
  // npm verify is the canonical single-worker unit + harness + type/lint/build gate on every host.
  { id: 'verify', command: npm('run', 'verify') },
  { id: 'smoke-static', command: npm('run', 'smoke:static') },
  { id: 'smoke-static-browser', command: node('scripts/smoke-static.mjs', '--browser', '--require-docs'), requiresBrowser: 'chromium' },
  projectStep('e2e-chromium', 'desktop-chromium', 'chromium'),
  ...(!has('--desktop-only') ? MOBILE_TABLET_PROJECTS.map((project) => projectStep(`e2e-${project}`, project, 'chromium')) : []),
  ...(has('--xbrowser') ? [
    projectStep('e2e-firefox', 'firefox', 'firefox'),
    projectStep('e2e-webkit', 'webkit', 'webkit'),
  ] : []),
  { id: 'npm-audit', command: npm('audit', '--omit=dev'), optional: true },
  { id: 'npm-audit-all', command: npm('audit'), optional: true },
  ...(has('--perf') ? [{ id: 'perf-baseline', command: node('scripts/perf-baseline.mjs', '--out', path.join(outDir, 'perf.json')), requiresBrowser: 'chromium' }] : []),
];

async function detectPlaywrightBrowsers() {
  const entry = path.join(root, 'node_modules', '@playwright', 'test', 'index.mjs');
  try {
    const pw = await import(pathToFileURL(entry).href);
    const inspect = (type) => {
      try {
        const executablePath = type.executablePath();
        return { installed: Boolean(executablePath && fs.existsSync(executablePath)), executablePath };
      } catch (error) {
        return { installed: false, executablePath: null, error: String(error) };
      }
    };
    return { detected: true, chromium: inspect(pw.chromium), firefox: inspect(pw.firefox), webkit: inspect(pw.webkit) };
  } catch (error) {
    return { detected: false, error: String(error), chromium: { installed: false }, firefox: { installed: false }, webkit: { installed: false } };
  }
}

async function run(command, logFile, extraEnv = {}, capture = false) {
  const started = Date.now();
  const log = fs.createWriteStream(logFile);
  // Register completion/error handler before writing to avoid unhandled stream errors.
  const logDone = finished(log);
  logDone.catch(() => {});
  log.write(`$ ${displayCommand(command)}\n# cwd ${root}\n# started ${new Date(started).toISOString()}\n\n`);
  let tail = '', stdout = '', spawnError = null;
  const code = await new Promise((resolve) => {
    const child = spawn(command.executable, command.argv, {
      cwd: root, shell: false, env: { ...process.env, FORCE_COLOR: '0', CI: '1', ...extraEnv },
    });
    const onData = (buf, isStdout) => {
      const value = buf.toString();
      log.write(value);
      tail = (tail + value).slice(-4000);
      if (capture && isStdout) stdout += value;
    };
    child.stdout.on('data', (buf) => onData(buf, true));
    child.stderr.on('data', (buf) => onData(buf, false));
    child.on('error', (err) => {
      spawnError = err.message;
      log.write(`\n# spawn error: ${spawnError}\n`);
    });
    child.on('close', (exitCode) => resolve(spawnError ? null : exitCode));
  });
  const seconds = (Date.now() - started) / 1000;
  log.end(`\n# exit ${code} after ${seconds.toFixed(1)} s\n`);
  await logDone;
  return { code, seconds, tail, stdout, spawnError };
}

function canonicalPath(p) {
  const resolved = path.resolve(p);
  try {
    return typeof fs.realpathSync.native === 'function'
      ? fs.realpathSync.native(resolved)
      : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

async function checkIdentity(label) {
  const entries = [
    ['root', git('rev-parse', '--show-toplevel')],
    ['sha', git('rev-parse', '--verify', 'HEAD^{commit}')],
    ['branch', git('rev-parse', '--abbrev-ref', 'HEAD')],
    ['status', git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none')],
    ['index', git('ls-files', '-v', '-z')],
  ];
  const values = {};
  for (const [key, command] of entries) {
    const r = await run(command, path.join(outDir, `identity-${label}-${key}.log`), {}, true);
    if (r.code !== 0) {
      const result = { label, ok: false, reason: `git ${key} failed` };
      identityChecks.push(result);
      return result;
    }
    values[key] = r.stdout;
  }
  const sha = values.sha.trim();
  const branch = values.branch.trim();
  const hiddenIndex = values.index.split('\0').some((entry) => /^[a-zS] /.test(entry));
  const rootCanonical = canonicalPath(root);
  const gitRootCanonical = canonicalPath(values.root.trim());
  const sameRoot =
    process.platform === 'win32'
      ? gitRootCanonical.toLowerCase() === rootCanonical.toLowerCase()
      : gitRootCanonical === rootCanonical;
  const valid = !hiddenIndex && /^[0-9a-f]{40,64}$/.test(sha) && branch && sameRoot;
  const result = { label, ok: Boolean(valid), sha, branch, dirty: values.status.length !== 0,
    ...(!valid ? { reason: hiddenIndex ? 'index contains assume-unchanged or skip-worktree entries' : 'run from repository root with a valid commit/branch' } : {}) };
  identityChecks.push(result);
  return result;
}
const matches = (a, b) => a.ok && b.ok && a.sha === b.sha && a.branch === b.branch && !a.dirty && !b.dirty;

function readProjectReport(file, project) {
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const all = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) all.push(test);
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  if (!all.length || all.some((test) => test.projectName !== project)) throw new Error(`missing or mismatched project results for ${project}`);
  const passed = all.filter((test) => test.status === 'expected' && test.results?.some((r) => r.status === 'passed')).length;
  const skipped = all.filter((test) => test.status === 'skipped').length;
  const expectedFailures = all.filter((test) => test.status === 'expected' && !test.results?.some((r) => r.status === 'passed')).length;
  const flaky = all.filter((test) => test.status === 'flaky').length;
  const unexpected = all.filter((test) => test.status === 'unexpected').length;
  if (passed === 0 || unexpected || flaky || passed + skipped + expectedFailures !== all.length) {
    throw new Error(`invalid/incomplete project coverage for ${project}: ${passed} passed, ${skipped} skipped, ${expectedFailures} expected failures, ${unexpected} unexpected, ${flaky} flaky`);
  }
  return { project, total: all.length, passed, skipped, expectedFailures, flaky, unexpected };
}

async function main() {
  const initial = await checkIdentity('initial');
  let blocked = !initial.ok || (has('--publish') && initial.dirty);
  let mutated = false;
  for (const [index, step] of steps.entries()) {
    const logFile = path.join(outDir, `${String(index).padStart(2, '0')}-${step.id}.log`);
    const printable = displayCommand(step.command);
    const record = (r) => results.push({ id: step.id, cmd: printable, optional: Boolean(step.optional), ...r });
    const skipReason = step.skip ?? (blocked && !step.optional ? 'not run: an earlier required gate/identity check failed' : null);
    if (skipReason) {
      fs.writeFileSync(logFile, `$ ${printable}\n# SKIPPED: ${skipReason}\n`);
      record({ status: 'SKIPPED', reason: skipReason, code: null, seconds: 0 });
      continue;
    }
    if (step.requiresBrowser) {
      browserMatrix ??= await detectPlaywrightBrowsers();
      if (!browserMatrix[step.requiresBrowser]?.installed) {
        const reason = `Playwright ${step.requiresBrowser} unavailable: ${browserMatrix[step.requiresBrowser]?.executablePath ?? browserMatrix.error ?? 'binary missing'}`;
        fs.writeFileSync(logFile, `$ ${printable}\n# UNAVAILABLE: ${reason}\n`);
        record({ status: 'UNAVAILABLE', reason, code: null, seconds: 0 });
        blocked = true;
        continue;
      }
    }
    process.stdout.write(`[gates] ${step.id}: ${printable}\n`);
    const runResult = await run(step.command, logFile, step.env);
    let status = runResult.code === 0 ? 'PASS' : step.optional ? 'FAIL(optional)' : 'FAIL';
    let reason = runResult.spawnError ?? undefined;
    let coverage;
    if (status === 'PASS' && step.project) {
      try {
        coverage = readProjectReport(step.reportPath, step.project);
      } catch (error) {
        status = 'FAIL';
        reason = error.message;
      }
    }
    record({ status, reason, code: runResult.code, seconds: runResult.seconds, coverage, tail: runResult.tail.split('\n').slice(-12).join('\n') });
    process.stdout.write(`[gates] ${step.id}: ${status} (${runResult.seconds.toFixed(1)} s)\n`);
    if (status === 'FAIL' && !step.optional) blocked = true;
    if (!step.optional && initial.ok && !initial.dirty) {
      const checkpoint = await checkIdentity(`after-${step.id}`);
      if (!matches(initial, checkpoint)) {
        mutated = true;
        blocked = true;
        process.stderr.write(`[gates] Candidate changed during ${step.id}; refusing full verification.\n`);
      }
    }
  }
  browserMatrix ??= await detectPlaywrightBrowsers();
  const finalIdentity = await checkIdentity('final');
  if (!matches(initial, finalIdentity)) mutated ||= initial.ok && !initial.dirty;
  const partialE2e = Boolean(options.grep) || has('--desktop-only');
  const allRequiredPassed = Boolean(initial.ok && !initial.dirty && matches(initial, finalIdentity) && !mutated &&
    !partialE2e && !has('--skip-ci') && results.every((r) => r.status === 'PASS' || r.optional));
  const summary = {
    stamp, candidateSha: initial.sha ?? null, verifiedSha: allRequiredPassed ? initial.sha : null,
    candidateBranch: initial.branch ?? null, dirtyTree: !initial.ok || initial.dirty || !finalIdentity.ok || finalIdentity.dirty,
    identityChanged: mutated, identityChecks, partialE2e, allRequiredPassed,
    host: { platform: process.platform, release: os.release(), cpus: cpuCount, availableParallelism,
      vitestMaxWorkers: 1, node: process.version, requiredNodeEngine: requiredNodeRange },
    args, browserMatrix, results, published: false, publishedSha: null,
    publication: has('--publish') ? 'refused' : 'not_requested',
  };
  if (has('--publish')) {
    if (allRequiredPassed) await publish(summary, initial);
    else summary.publicationReason = 'required gates, candidate identity or clean-tree conditions not satisfied';
  }
  const browserStatus = (id) => {
    const step = results.find((r) => r.id === id);
    return step ? `${step.status}${step.coverage ? ` (${step.coverage.passed} passed, ${step.coverage.skipped} skipped, ${step.coverage.expectedFailures} expected failures)` : ''}${step.reason ? ` — ${step.reason}` : ''}` : 'NOT RUN';
  };
  summary.coverageDisclosure = {
    desktopChromium: `${browserStatus('e2e-chromium')} (Playwright Chromium / SwiftShader; not hardware GPU evidence)`,
    mobileTabletEmulated: MOBILE_TABLET_PROJECTS.map((p) => `${p}: ${browserStatus(`e2e-${p}`)}`).join('; ') + ' (viewport/touch emulation, NOT physical devices)',
    firefox: browserStatus('e2e-firefox'), webkit: browserStatus('e2e-webkit'),
    physicalMobileDevices: 'NOT TESTED (requires real iOS/Android devices)',
    hardwareGpu: has('--perf') ? 'See perf.json renderer disclosure; software is NOT hardware GPU evidence' : 'NOT TESTED',
  };
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  const md = [
    `# Gate run ${stamp}`, '',
    `Candidate: ${summary.candidateSha ?? 'unavailable'} (${summary.candidateBranch ?? 'unknown'})`,
    `Verified SHA: ${summary.verifiedSha ?? 'NONE'}`,
    `Host: ${summary.host.platform} ${summary.host.release}, ${availableParallelism}/${cpuCount} available/logical CPUs, Node ${process.version}; Vitest maxWorkers=1`, '',
    `Overall: ${summary.allRequiredPassed ? 'ALL REQUIRED GATES PASSED' : 'NOT A FULL PASS'}`,
    `Publication: ${summary.publication}${summary.publishedSha ? ` (${summary.publishedSha})` : ''}${summary.publicationReason ? ` — ${summary.publicationReason}` : ''}`, '',
    '| Step | Command | Status | Exit | Time (s) |', '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | \`${r.cmd.replace(/\|/g, '\\|')}\` | ${r.status}${r.reason ? ` (${r.reason})` : ''} | ${r.code ?? '–'} | ${r.seconds.toFixed(1)} |`), '',
    '## Browser, Device & Hardware Coverage', '',
    ...Object.entries(summary.coverageDisclosure).map(([key, value]) => `- ${key}: ${value}`), '',
    '## Candidate integrity checks', '',
    ...identityChecks.map((c) => `- ${c.label}: ${c.ok ? `${c.sha} / ${c.branch} / ${c.dirty ? 'DIRTY' : 'clean'}` : c.reason}`),
    ...(summary.publish ? ['', '## Publication commands', ...summary.publish.map((p) => `- \`${p.cmd}\`: exit ${p.code ?? '–'}`)] : []),
    ...results.filter((r) => r.tail).map((r) => `<details><summary>${r.id} tail</summary>\n\n\`\`\`\n${r.tail}\n\`\`\`\n</details>`),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'summary.md'), md);
  fs.writeFileSync(path.join(evidenceDir, 'LATEST'), path.basename(outDir));
  process.stdout.write(`[gates] evidence written to ${outDir}\n`);
  process.exitCode = summary.allRequiredPassed && (!has('--publish') || summary.published) ? 0 : 1;
}

// Do not rely on mutable HEAD or accept partial multi-ref publication. Verify from the
// remote after a plain atomic push, and refuse remote races/failed verification.
async function publish(summary, initial) {
  summary.publish = [];
  const pubRun = async (id, command) => {
    const r = await run(command, path.join(outDir, `pub-${id}.log`), { GIT_TERMINAL_PROMPT: '0' }, true);
    summary.publish.push({ id, cmd: displayCommand(command), code: r.code, tail: r.tail.trim() });
    return r;
  };
  const fail = (why) => {
    summary.publication = 'failed';
    summary.publicationReason = why;
  };
  if (!matches(initial, await checkIdentity('before-fetch'))) return fail('candidate changed before publication');
  if ((await pubRun('fetch', git('fetch', '--no-tags', 'origin', 'refs/heads/main:refs/remotes/origin/main'))).code !== 0) return fail('fetch failed');
  if ((await pubRun('ff-check', git('merge-base', '--is-ancestor', 'refs/remotes/origin/main', initial.sha))).code !== 0) return fail('candidate is not a fast-forward of origin/main');
  if (!matches(initial, await checkIdentity('before-push'))) return fail('candidate changed before push');
  const refs = ['refs/heads/main'];
  if (initial.branch !== 'HEAD' && initial.branch !== 'main') refs.push(`refs/heads/${initial.branch}`);
  const pushed = await pubRun('push', git('push', '--atomic', 'origin', ...refs.map((ref) => `${initial.sha}:${ref}`)));
  if (pushed.code !== 0) return fail('atomic fast-forward push failed');
  const remote = await pubRun('remote-heads', git('ls-remote', '--exit-code', 'origin', ...refs));
  const remoteRefs = new Map(remote.stdout.trim().split('\n').map((line) => {
    const [sha, ref] = line.trim().split(/\s+/);
    return [ref, sha];
  }));
  if (remote.code !== 0 || !refs.every((ref) => remoteRefs.get(ref) === initial.sha)) {
    return fail('unable to verify exact remote SHA after push; inspect remote state, do not claim publication');
  }
  summary.published = true;
  summary.publishedSha = initial.sha;
  summary.publication = 'verified';
}

try {
  await main();
} finally {
  fs.rmSync(lockDir, { recursive: true, force: true });
}
