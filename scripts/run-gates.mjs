#!/usr/bin/env node
/**
 * Mandatory quality-gate runner (AGENTS.md §6) with durable evidence.
 *
 * Runs the repository gates in order against the CURRENT working tree and records,
 * for every step, the exact command, exit code, wall time and full output in
 * `gate-logs/<UTC-stamp>/`, plus a machine-readable `summary.json` and a short
 * `summary.md` that can be pasted into an issue/PR. It never edits sources, never
 * retries a failing gate and never marks a skipped gate as passed.
 *
 * Usage:
 *   node scripts/run-gates.mjs [--skip-ci] [--perf] [--xbrowser] [--grep <pattern>]
 *     --skip-ci   reuse the installed node_modules instead of `npm ci` (recorded as SKIPPED)
 *     --perf      also run `npm run perf:baseline` (writes gate-logs/<stamp>/perf.json)
 *     --xbrowser  additionally run the Playwright suite in Firefox and WebKit when installed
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

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1] : null;
};

const root = process.cwd();
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.join(root, 'gate-logs', stamp);
fs.mkdirSync(outDir, { recursive: true });

const grep = argValue('--grep');
const steps = [
  { id: 'env-node', cmd: 'node -v' },
  { id: 'env-npm', cmd: 'npm -v' },
  { id: 'git-head', cmd: 'git rev-parse HEAD' },
  { id: 'git-branch', cmd: 'git rev-parse --abbrev-ref HEAD' },
  { id: 'git-status', cmd: 'git status --porcelain' },
  { id: 'npm-ci', cmd: 'npm ci --no-audit --no-fund', skip: has('--skip-ci') ? 'requested --skip-ci' : null },
  { id: 'verify', cmd: 'npm run verify' },
  { id: 'smoke-static', cmd: 'npm run smoke:static' },
  { id: 'smoke-static-browser', cmd: 'node scripts/smoke-static.mjs --browser' },
  {
    id: 'e2e-chromium',
    cmd: `npx playwright test --reporter=line${grep ? ` --grep ${JSON.stringify(grep)}` : ''}`,
    // Screenshots taken by the specs' maybeShot() land next to the logs as visual evidence.
    env: { MFC_SCREENSHOT_DIR: path.join(outDir, 'screens') },
  },
  ...(has('--xbrowser')
    ? [
        { id: 'e2e-firefox', cmd: 'npx playwright test --reporter=line --browser=firefox', optional: true },
        { id: 'e2e-webkit', cmd: 'npx playwright test --reporter=line --browser=webkit', optional: true },
      ]
    : []),
  { id: 'npm-audit', cmd: 'npm audit --omit=dev', optional: true },
  { id: 'npm-audit-all', cmd: 'npm audit', optional: true },
  ...(has('--perf')
    ? [{ id: 'perf-baseline', cmd: `npm run perf:baseline -- --out "${path.join(outDir, 'perf.json')}"` }]
    : []),
];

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

const results = [];
let blocked = false;
for (const [index, step] of steps.entries()) {
  const logFile = path.join(outDir, `${String(index).padStart(2, '0')}-${step.id}.log`);
  // Optional diagnostics (audit, extra browsers) still run after a failure; required gates do not.
  if (step.skip || (blocked && !step.optional)) {
    const reason = step.skip ?? 'not run: an earlier required gate failed';
    fs.writeFileSync(logFile, `$ ${step.cmd}\n# SKIPPED: ${reason}\n`);
    results.push({ ...step, status: 'SKIPPED', reason, code: null, seconds: 0 });
    continue;
  }
  process.stdout.write(`[gates] ${step.id}: ${step.cmd}\n`);
  const { code, seconds, tail } = await run(step.cmd, logFile, step.env);
  const status = code === 0 ? 'PASS' : step.optional ? 'FAIL(optional)' : 'FAIL';
  results.push({ ...step, status, code, seconds, tail: tail.split('\n').slice(-12).join('\n') });
  process.stdout.write(`[gates] ${step.id}: ${status} (${seconds.toFixed(1)} s)\n`);
  if (status === 'FAIL' && !step.id.startsWith('env') && !step.id.startsWith('git')) blocked = true;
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
const summary = {
  stamp,
  dirtyTree,
  partialE2e,
  host: { platform: process.platform, release: os.release(), cpus: os.cpus().length, node: process.version },
  args,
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
      tail: dirty ? 'working tree not clean' : partialE2e ? 'partial E2E (--grep)' : 'required gate failed',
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
  `Host: ${summary.host.platform} ${summary.host.release}, ${summary.host.cpus} CPUs, Node ${summary.host.node}`,
  '',
  `Overall: ${summary.allRequiredPassed ? 'ALL REQUIRED GATES PASSED' : 'NOT A FULL PASS'}${dirtyTree ? ' — working tree was dirty (results do not describe HEAD alone)' : ''}${partialE2e ? ' — partial E2E (--grep)' : ''}`,
  '',
  '| Step | Command | Status | Exit | Time (s) |',
  '|---|---|---|---|---|',
  ...summary.results.map((r) => `| ${r.id} | \`${r.cmd}\` | ${r.status}${r.reason ? ` (${r.reason})` : ''} | ${r.code ?? '–'} | ${r.seconds.toFixed(1)} |`),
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
