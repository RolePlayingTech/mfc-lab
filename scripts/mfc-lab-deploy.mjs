#!/usr/bin/env node
/**
 * Canonical exact-SHA, fail-closed production deployment script for MFC Lab (Issue #48).
 *
 * Self-contained (zero external npm dependencies, zero relative imports) so it can be run
 * directly from `scripts/mfc-lab-deploy.mjs` or installed via `sudo install` to
 * `/usr/local/bin/mfc-lab-deploy` (`root:root 0755`).
 *
 * Guarantees:
 *   1. Requires explicit `--sha <40-hex>` and `--summary <exact-summary.json-path>` (never `LATEST`).
 *   2. Rejects dirty repos (including untracked files & hidden git index flags), mismatched `HEAD`,
 *      or mismatched freshly fetched `<remote>/<branch>`.
 *   3. Validates full local gate `summary.json`: `allRequiredPassed`, exact `verifiedSha` &
 *      `candidateSha`, `dirtyTree: false`, `identityChanged: false`, zero diagnostic bypass flags
 *      (`--skip-ci`, `--desktop-only`, `--grep`), all 5 required Chromium projects with
 *      `passed > 0 && failed === 0`, and mandatory device-coverage disclosures.
 *   4. Builds & smoke-tests strictly inside a clean isolated temporary `git worktree` checked out
 *      at exact `<sha>` (never packages mutable working-tree `dist/`).
 *   5. Stages an immutable release under `<serve-root>/releases/<UTC-stamp>-<shortSha>` excluding
 *      `*.map` and `_headers`, writes non-secret `release-info.json`, pre-compresses assets >1024 B
 *      for Nginx `gzip_static on`, and performs an atomic symlink swap on `current` / `previous`.
 *   6. Verifies live served `/release-info.json`, `/`, hashed JS/CSS & Web Worker assets, strict
 *      CSP & security headers matching `public/_headers`, and HTTP 404 on `/_headers` & `*.map`.
 *   7. On post-deploy verification failure, atomically rolls back to the verified prior release
 *      (unless `--no-auto-rollback` is set) and exits non-zero.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const CANONICAL_STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "worker-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const CANONICAL_GLOBAL_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': CANONICAL_STRICT_CSP,
  'cache-control': 'no-cache, must-revalidate',
});

export const CANONICAL_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export const REQUIRED_E2E_PROJECTS = Object.freeze([
  'desktop-chromium',
  'tablet-landscape',
  'tablet-portrait',
  'mobile-portrait',
  'mobile-compact',
]);

export const REQUIRED_CORE_GATE_STEPS = Object.freeze([
  'npm-ci',
  'verify',
  'smoke-static',
  'smoke-static-browser',
]);

export const REQUIRED_DISCLOSURE_KEYS = Object.freeze([
  'desktopChromium',
  'mobileTabletEmulated',
  'firefox',
  'webkit',
  'physicalMobileDevices',
  'hardwareGpu',
]);

const SHA40_RE = /^[0-9a-f]{40}$/;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const COMPRESSIBLE_EXTS = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.html']);
const DEFAULT_NODE_ENGINE = '^22.12.0 || >=24.0.0';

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

export function satisfiesNodeEngine(nodeVersion, rangeExpr = DEFAULT_NODE_ENGINE) {
  const ver = parseSemver(nodeVersion);
  if (!ver) return false;
  return String(rangeExpr)
    .split('||')
    .some((clause) => {
      const tokens = clause.trim().split(/\s+/).filter(Boolean);
      return tokens.length > 0 && tokens.every((tok) => satisfiesComparator(ver, tok));
    });
}

function enforceNodeEngine(rangeExpr = DEFAULT_NODE_ENGINE) {
  if (satisfiesNodeEngine(process.versions.node, rangeExpr)) return;
  throw new Error(
    `Unsupported Node.js runtime ${process.version} (${process.execPath}); required engines.node: ${rangeExpr}. ` +
      'Prepend Node 24 to PATH (e.g. export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH") and re-run.'
  );
}

export function parseDeployArgs(argv) {
  const defaults = {
    sha: null,
    summary: null,
    repo: '/var/www/mfc-lab',
    serveRoot: '/srv/mfc-lab',
    baseUrl: 'https://mfc-lab.roleplayingtech.com',
    remote: 'origin',
    branch: 'main',
    keepReleases: 5,
    verifyTimeoutMs: 10_000,
    worktreeParent: os.tmpdir(),
    linkNodeModules: null,
    autoRollback: true,
    help: false,
  };

  const valueFlags = new Set([
    '--sha',
    '--summary',
    '--repo',
    '--serve-root',
    '--base-url',
    '--remote',
    '--branch',
    '--keep-releases',
    '--verify-timeout-ms',
    '--worktree-parent',
    '--link-node-modules',
  ]);
  const boolFlags = new Set(['--no-auto-rollback', '-h', '--help']);
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (boolFlags.has(flag)) {
      if (seen.has(flag)) throw new Error(`Duplicate option: ${flag}`);
      seen.add(flag);
      if (flag === '-h' || flag === '--help') defaults.help = true;
      if (flag === '--no-auto-rollback') defaults.autoRollback = false;
      continue;
    }
    if (!valueFlags.has(flag)) {
      throw new Error(`Unknown option: ${flag}`);
    }
    if (seen.has(flag)) {
      throw new Error(`Duplicate option: ${flag}`);
    }
    seen.add(flag);
    const val = argv[++i];
    if (val === undefined || val === '' || val.startsWith('--')) {
      throw new Error(`${flag} requires a value`);
    }
    switch (flag) {
      case '--sha':
        defaults.sha = val;
        break;
      case '--summary':
        defaults.summary = val;
        break;
      case '--repo':
        defaults.repo = path.resolve(val);
        break;
      case '--serve-root':
        defaults.serveRoot = path.resolve(val);
        break;
      case '--base-url':
        defaults.baseUrl = val;
        break;
      case '--remote':
        defaults.remote = val;
        break;
      case '--branch':
        defaults.branch = val;
        break;
      case '--keep-releases': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 2) {
          throw new Error('--keep-releases must be an integer >= 2');
        }
        defaults.keepReleases = n;
        break;
      }
      case '--verify-timeout-ms': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 500 || n > 120_000) {
          throw new Error('--verify-timeout-ms must be an integer between 500 and 120000');
        }
        defaults.verifyTimeoutMs = n;
        break;
      }
      case '--worktree-parent':
        defaults.worktreeParent = path.resolve(val);
        break;
      case '--link-node-modules':
        defaults.linkNodeModules = path.resolve(val);
        break;
    }
  }

  if (defaults.help) return defaults;

  if (!defaults.sha) {
    throw new Error('Missing required --sha <40-hex> option');
  }
  if (!SHA40_RE.test(defaults.sha)) {
    throw new Error(`Malformed --sha "${defaults.sha}": expected exact 40-character lowercase hex commit SHA`);
  }
  if (!defaults.summary) {
    throw new Error('Missing required --summary <exact-summary.json-path> option (never defaults to LATEST)');
  }
  const summarySegments = defaults.summary.split(/[/\\]+/).filter(Boolean);
  if (
    summarySegments.some((seg) => /^latest(?:\.json)?$/i.test(seg)) ||
    !defaults.summary.toLowerCase().endsWith('.json')
  ) {
    throw new Error(
      `Invalid --summary "${defaults.summary}": must be an exact immutable summary.json path (mutable LATEST is forbidden)`
    );
  }
  defaults.summary = path.resolve(defaults.summary);

  if (!SAFE_GIT_REF_RE.test(defaults.remote) || defaults.remote.includes('..')) {
    throw new Error(`Invalid --remote "${defaults.remote}"`);
  }
  if (!SAFE_GIT_REF_RE.test(defaults.branch) || defaults.branch.includes('..')) {
    throw new Error(`Invalid --branch "${defaults.branch}"`);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(defaults.baseUrl);
  } catch {
    throw new Error(`Invalid --base-url "${defaults.baseUrl}"`);
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`Unsupported --base-url protocol "${parsedUrl.protocol}": expected http: or https:`);
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error('--base-url must not contain embedded credentials');
  }
  defaults.baseUrl = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/+$/, '')}`;

  // Restrict --link-node-modules strictly to loopback test URLs (never production!)
  if (defaults.linkNodeModules !== null) {
    const host = parsedUrl.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    if (!isLoopback) {
      throw new Error(
        `--link-node-modules is restricted to loopback --base-url fixtures (got host "${parsedUrl.hostname}"); production deploys must run clean npm ci`
      );
    }
  }

  return defaults;
}

export function validateGateSummary(summary, requestedSha) {
  const errors = [];
  if (!SHA40_RE.test(String(requestedSha ?? ''))) {
    errors.push(`requestedSha must be a 40-char lowercase hex SHA, got "${requestedSha}"`);
  }
  if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
    return { ok: false, errors: ['summary.json must be a JSON object'], gateRunId: null };
  }

  if (summary.allRequiredPassed !== true) {
    errors.push(`summary.allRequiredPassed must be true (got ${JSON.stringify(summary.allRequiredPassed)})`);
  }
  if (summary.candidateSha !== requestedSha) {
    errors.push(`summary.candidateSha (${summary.candidateSha}) does not match requested SHA (${requestedSha})`);
  }
  if (summary.verifiedSha !== requestedSha) {
    errors.push(`summary.verifiedSha (${summary.verifiedSha}) does not match requested SHA (${requestedSha})`);
  }
  if (summary.dirtyTree !== false) {
    errors.push(`summary.dirtyTree must be false (got ${JSON.stringify(summary.dirtyTree)})`);
  }
  if (summary.identityChanged !== false) {
    errors.push(`summary.identityChanged must be false (got ${JSON.stringify(summary.identityChanged)})`);
  }
  if (summary.partialE2e !== false) {
    errors.push(`summary.partialE2e must be false (got ${JSON.stringify(summary.partialE2e)})`);
  }

  const gateRunId = typeof summary.stamp === 'string' && summary.stamp.trim() ? summary.stamp.trim() : null;
  if (!gateRunId) {
    errors.push('summary.stamp (gateRunId) must be a non-empty string');
  } else if (/[\r\n\t\0]/.test(gateRunId) || gateRunId.length > 128) {
    errors.push('summary.stamp (gateRunId) contains invalid control characters or exceeds 128 chars');
  }

  // Diagnostic bypass flag checks (both run-gates `args` array and explicit fields)
  if (!Array.isArray(summary.args)) {
    errors.push('summary.args must be an array of recorded gate-runner arguments');
  } else {
    for (const arg of summary.args) {
      const s = String(arg);
      if (s === '--skip-ci' || s === '--desktop-only' || s === '--grep' || s.startsWith('--grep=')) {
        errors.push(`diagnostic bypass flag "${s}" is forbidden for deployment`);
      }
    }
  }
  if (summary.skipCi === true || summary.flags?.skipCi === true) {
    errors.push('diagnostic bypass flag skipCi is forbidden for deployment');
  }
  if (summary.desktopOnly === true || summary.flags?.desktopOnly === true) {
    errors.push('diagnostic bypass flag desktopOnly is forbidden for deployment');
  }
  if (
    (typeof summary.grep === 'string' && summary.grep.trim().length > 0) ||
    summary.grep === true ||
    (typeof summary.flags?.grep === 'string' && summary.flags.grep.trim().length > 0) ||
    summary.flags?.grep === true
  ) {
    errors.push('diagnostic bypass flag grep is forbidden for deployment');
  }

  // Candidate identity checks audit (mandatory: require clean initial + final checkpoints)
  if (!Array.isArray(summary.identityChecks) || summary.identityChecks.length < 2) {
    errors.push('summary.identityChecks must be an array with at least initial and final integrity checkpoints');
  } else {
    let sawInitial = false;
    let sawFinal = false;
    for (const chk of summary.identityChecks) {
      if (!chk || typeof chk !== 'object') {
        errors.push('summary.identityChecks contains an invalid entry');
        continue;
      }
      if (chk.ok !== true || chk.dirty !== false || chk.sha !== requestedSha) {
        errors.push(
          `summary.identityChecks entry "${chk.label ?? 'unknown'}" failed integrity verification`
        );
      }
      if (chk.label === 'initial' && chk.ok === true && chk.dirty === false && chk.sha === requestedSha) {
        sawInitial = true;
      }
      if (chk.label === 'final' && chk.ok === true && chk.dirty === false && chk.sha === requestedSha) {
        sawFinal = true;
      }
    }
    if (!sawInitial) {
      errors.push('summary.identityChecks is missing a valid clean "initial" checkpoint matching requested SHA');
    }
    if (!sawFinal) {
      errors.push('summary.identityChecks is missing a valid clean "final" checkpoint matching requested SHA');
    }
  }

  // Gate step results verification
  if (!Array.isArray(summary.results) || summary.results.length === 0) {
    errors.push('summary.results must be a non-empty array');
  } else {
    for (const step of summary.results) {
      if (!step || typeof step !== 'object') {
        errors.push('summary.results contains an invalid step entry');
        continue;
      }
      if (!step.optional && (step.status !== 'PASS' || step.code !== 0)) {
        errors.push(
          `required gate step "${step.id}" did not pass cleanly (status=${step.status}, code=${step.code})`
        );
      }
    }

    for (const stepId of REQUIRED_CORE_GATE_STEPS) {
      const found = summary.results.find((r) => r && r.id === stepId);
      if (!found) {
        errors.push(`missing required gate step "${stepId}" in summary.results`);
      } else {
        if (found.optional === true) {
          errors.push(`required gate step "${stepId}" must not be marked optional`);
        }
        if (found.status !== 'PASS' || found.code !== 0) {
          errors.push(
            `required gate step "${stepId}" did not pass cleanly (status=${found.status}, code=${found.code})`
          );
        }
      }
    }

    for (const project of REQUIRED_E2E_PROJECTS) {
      const match = summary.results.find(
        (r) => r && r.coverage && r.coverage.project === project
      );
      if (!match) {
        errors.push(`missing required Playwright project "${project}" in summary.results`);
        continue;
      }
      if (match.optional === true) {
        errors.push(`required Playwright project "${project}" must not be marked optional`);
      }
      if (match.status !== 'PASS' || match.code !== 0) {
        errors.push(
          `required Playwright project "${project}" did not pass cleanly (status=${match.status}, code=${match.code})`
        );
      }
      const cov = match.coverage;
      const passed = cov.passed;
      const total = cov.total;
      const unexpected = cov.unexpected;
      const flaky = cov.flaky;
      const skipped = cov.skipped ?? 0;
      const expectedFailures = cov.expectedFailures ?? 0;

      if (!Number.isInteger(passed) || passed <= 0) {
        errors.push(`required Playwright project "${project}" must have integer passed > 0 (got ${passed})`);
      }
      if (!Number.isInteger(total) || total <= 0) {
        errors.push(`required Playwright project "${project}" must have integer total > 0 (got ${total})`);
      }
      if (!Number.isInteger(unexpected) || unexpected !== 0) {
        errors.push(`required Playwright project "${project}" must have integer unexpected === 0 (got ${unexpected})`);
      }
      if (!Number.isInteger(flaky) || flaky !== 0) {
        errors.push(`required Playwright project "${project}" must have integer flaky === 0 (got ${flaky})`);
      }
      if (cov.failed !== undefined && (!Number.isInteger(cov.failed) || cov.failed !== 0)) {
        errors.push(`required Playwright project "${project}" must have integer failed === 0 (got ${cov.failed})`);
      }
      if (!Number.isInteger(skipped) || skipped < 0 || !Number.isInteger(expectedFailures) || expectedFailures < 0) {
        errors.push(`required Playwright project "${project}" has invalid skipped/expectedFailures counts`);
      } else if (
        Number.isInteger(passed) &&
        Number.isInteger(total) &&
        passed + skipped + expectedFailures !== total
      ) {
        errors.push(
          `required Playwright project "${project}" coverage totals do not sum cleanly (passed=${passed} + skipped=${skipped} + expectedFailures=${expectedFailures} !== total=${total})`
        );
      }
    }
  }

  // Mandatory device-coverage disclosures
  const disc = summary.coverageDisclosure;
  if (!disc || typeof disc !== 'object' || Array.isArray(disc)) {
    errors.push('summary.coverageDisclosure is missing or invalid');
  } else {
    for (const key of REQUIRED_DISCLOSURE_KEYS) {
      if (typeof disc[key] !== 'string' || disc[key].trim().length === 0) {
        errors.push(`summary.coverageDisclosure.${key} is required and must be a non-empty string`);
      }
    }
    if (
      typeof disc.mobileTabletEmulated === 'string' &&
      !/emulat|not physical/i.test(disc.mobileTabletEmulated)
    ) {
      errors.push(
        'summary.coverageDisclosure.mobileTabletEmulated must explicitly disclose viewport/touch emulation (not physical devices)'
      );
    }
  }

  return { ok: errors.length === 0, errors, gateRunId };
}

export function parseHeadersPolicy(rawText) {
  const activeLines = String(rawText)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));

  const blocks = new Map();
  let scope = null;
  for (const line of activeLines) {
    if (!/^\s/.test(line)) {
      scope = line.trim();
      if (blocks.has(scope)) throw new Error(`Duplicate _headers scope "${scope}"`);
      blocks.set(scope, []);
    } else {
      if (!scope) throw new Error('Header rule without path scope in _headers');
      blocks.get(scope).push(line.trim());
    }
  }

  const globalHeaders = {};
  for (const entry of blocks.get('/*') ?? []) {
    const sep = entry.indexOf(':');
    if (sep <= 0) throw new Error(`Malformed _headers line "${entry}"`);
    const name = entry.slice(0, sep).trim().toLowerCase();
    const value = entry.slice(sep + 1).trim();
    globalHeaders[name] = value;
  }

  let assetCacheControl = CANONICAL_ASSET_CACHE_CONTROL;
  for (const entry of blocks.get('/assets/*') ?? []) {
    if (entry.startsWith('!')) continue;
    const sep = entry.indexOf(':');
    if (sep > 0 && entry.slice(0, sep).trim().toLowerCase() === 'cache-control') {
      assetCacheControl = entry.slice(sep + 1).trim();
    }
  }

  // Verify parsed policy preserves strict CSP and zero unsafe directives
  const csp = globalHeaders['content-security-policy'] ?? '';
  if (csp !== CANONICAL_STRICT_CSP) {
    throw new Error(`public/_headers CSP mismatch: got "${csp}"`);
  }
  if (/unsafe-inline|unsafe-eval/i.test(csp)) {
    throw new Error('public/_headers CSP must not contain unsafe-inline or unsafe-eval');
  }
  for (const [k, expectedVal] of Object.entries(CANONICAL_GLOBAL_HEADERS)) {
    if (globalHeaders[k] !== expectedVal) {
      throw new Error(`public/_headers "${k}" mismatch: expected "${expectedVal}", got "${globalHeaders[k]}"`);
    }
  }
  if (assetCacheControl !== CANONICAL_ASSET_CACHE_CONTROL) {
    throw new Error(
      `public/_headers /assets/* Cache-Control mismatch: expected "${CANONICAL_ASSET_CACHE_CONTROL}", got "${assetCacheControl}"`
    );
  }

  return { globalHeaders, assetCacheControl };
}

function runCommand(exe, argv, cwd, extraEnv = {}) {
  const res = spawnSync(exe, argv, {
    cwd,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    shell: false,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    throw new Error(`Failed to execute ${exe} ${argv.join(' ')}: ${res.error.message}`);
  }
  return res;
}

function runGit(cwd, argv, extraEnv = {}) {
  return runCommand('git', argv, cwd, { GIT_TERMINAL_PROMPT: '0', ...extraEnv });
}

function runNpm(cwd, argv, extraEnv = {}) {
  const nodeBinDir = path.dirname(process.execPath);
  const currentPath = process.env.PATH ?? '';
  const pathParts = currentPath.split(path.delimiter).filter(Boolean);
  const effectivePath = pathParts.includes(nodeBinDir)
    ? currentPath
    : `${nodeBinDir}${currentPath ? path.delimiter + currentPath : ''}`;
  const env = {
    ...extraEnv,
    PATH: effectivePath,
    CI: '1',
    FORCE_COLOR: '0',
  };
  if (process.platform === 'win32') {
    return runCommand('cmd.exe', ['/d', '/s', '/c', `npm.cmd ${argv.join(' ')}`], cwd, env);
  }
  return runCommand('npm', argv, cwd, env);
}

function assertCleanGitIdentity(repoDir, requestedSha, label = 'repo') {
  if (!fs.existsSync(repoDir) || !fs.statSync(repoDir).isDirectory()) {
    throw new Error(`Repository directory does not exist: ${repoDir}`);
  }

  const top = runGit(repoDir, ['rev-parse', '--show-toplevel']);
  if (top.status !== 0) {
    throw new Error(`Not a valid Git repository (${label}): ${top.stderr.trim()}`);
  }
  if (fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(repoDir)) {
    throw new Error(`--repo must point to the repository root (${top.stdout.trim()})`);
  }

  const statusRes = runGit(repoDir, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignore-submodules=none',
  ]);
  if (statusRes.status !== 0) {
    throw new Error(`git status failed (${label}): ${statusRes.stderr.trim()}`);
  }
  if (statusRes.stdout.length !== 0) {
    const preview = statusRes.stdout.split('\0').filter(Boolean).slice(0, 10).join(', ');
    throw new Error(`Dirty working tree rejected (${label}): ${preview}`);
  }

  const lsRes = runGit(repoDir, ['ls-files', '-v', '-z']);
  if (lsRes.status !== 0) {
    throw new Error(`git ls-files failed (${label}): ${lsRes.stderr.trim()}`);
  }
  const hidden = lsRes.stdout.split('\0').filter((entry) => /^[a-zS] /.test(entry));
  if (hidden.length > 0) {
    throw new Error(
      `Git index contains assume-unchanged or skip-worktree entries (${label}): ${hidden.slice(0, 5).join(', ')}`
    );
  }

  const headRes = runGit(repoDir, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (headRes.status !== 0) {
    throw new Error(`Unable to resolve HEAD commit (${label}): ${headRes.stderr.trim()}`);
  }
  const headSha = headRes.stdout.trim();
  if (headSha !== requestedSha) {
    throw new Error(`HEAD (${headSha}) does not match requested --sha (${requestedSha})`);
  }

  const typeRes = runGit(repoDir, ['cat-file', '-t', requestedSha]);
  if (typeRes.status !== 0 || typeRes.stdout.trim() !== 'commit') {
    throw new Error(`Requested SHA ${requestedSha} is not a valid commit object`);
  }
}

function verifyFreshRemoteMatchesSha(repoDir, remote, branch, requestedSha) {
  const refspec = `refs/heads/${branch}:refs/remotes/${remote}/${branch}`;
  const fetchRes = runGit(repoDir, ['fetch', '--no-tags', remote, refspec]);
  if (fetchRes.status !== 0) {
    throw new Error(`Failed to fetch ${remote}/${branch}: ${fetchRes.stderr.trim()}`);
  }

  const remoteRefRes = runGit(repoDir, [
    'rev-parse',
    '--verify',
    `refs/remotes/${remote}/${branch}^{commit}`,
  ]);
  if (remoteRefRes.status !== 0) {
    throw new Error(`Unable to resolve refs/remotes/${remote}/${branch}: ${remoteRefRes.stderr.trim()}`);
  }
  const remoteSha = remoteRefRes.stdout.trim();
  if (remoteSha !== requestedSha) {
    throw new Error(
      `Freshly fetched ${remote}/${branch} (${remoteSha}) does not match requested --sha (${requestedSha})`
    );
  }
}

function copyDistFiltered(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const name = entry.name;
    // Exclude hidden sourcemaps, Cloudflare _headers metadata, and dotfiles
    if (name.startsWith('.') || name.toLowerCase() === '_headers' || name.toLowerCase().endsWith('.map')) {
      continue;
    }
    const srcPath = path.join(srcDir, name);
    const dstPath = path.join(dstDir, name);
    if (entry.isDirectory()) {
      copyDistFiltered(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function walkFiles(dir, relBase = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkFiles(abs, rel));
    } else if (entry.isFile()) {
      out.push({ abs, rel });
    }
  }
  return out;
}

function normalizePosixPermissions(dir) {
  if (process.platform === 'win32') return;
  fs.chmodSync(dir, 0o755);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      normalizePosixPermissions(abs);
    } else if (entry.isFile()) {
      fs.chmodSync(abs, 0o644);
    }
  }
}

function precompressAssets(releaseDir) {
  const compressed = [];
  for (const file of walkFiles(releaseDir)) {
    const ext = path.extname(file.abs).toLowerCase();
    if (!COMPRESSIBLE_EXTS.has(ext)) continue;
    const raw = fs.readFileSync(file.abs);
    if (raw.length <= 1024) continue;
    const gz = zlib.gzipSync(raw, { level: 9 });
    fs.writeFileSync(`${file.abs}.gz`, gz);
    compressed.push(file.rel);
  }
  return compressed;
}

export function collectReleaseAssets(releaseDir) {
  const indexPath = path.join(releaseDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Staged release missing index.html: ${releaseDir}`);
  }
  const html = fs.readFileSync(indexPath, 'utf8');

  const refs = [];
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    refs.push(m[1]);
  }
  const entryJsRef =
    refs.find((r) => /assets\/index-[A-Za-z0-9_-]+\.js$/.test(r)) ??
    refs.find((r) => /assets\/[^"']+\.js$/.test(r)) ??
    null;
  const entryCssRef = refs.find((r) => /assets\/[^"']+\.css$/.test(r)) ?? null;

  const assetsDir = path.join(releaseDir, 'assets');
  const assetFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => fs.statSync(path.join(assetsDir, f)).isFile())
    : [];

  const jsAssets = assetFiles.filter((f) => f.endsWith('.js')).sort();
  const workerSet = new Set(
    jsAssets.filter((f) => /^(?:simulation|compute)\.worker-[A-Za-z0-9_-]+\.js$/.test(f))
  );

  // Also scan entry JS (and any other JS) for referenced hashed worker filenames
  for (const jsName of jsAssets) {
    const text = fs.readFileSync(path.join(assetsDir, jsName), 'utf8');
    for (const m of text.matchAll(/[A-Za-z0-9_.-]+\.worker-[A-Za-z0-9_-]+\.js/g)) {
      if (assetFiles.includes(m[0])) workerSet.add(m[0]);
    }
  }

  const entryJsFile = entryJsRef ? path.basename(entryJsRef) : jsAssets[0] ?? null;
  const entryCssFile = entryCssRef ? path.basename(entryCssRef) : null;
  const workerFiles = [...workerSet].sort();
  const hasFavicon = fs.existsSync(path.join(releaseDir, 'favicon.svg'));

  return {
    entryJsFile,
    entryCssFile,
    workerFiles,
    hasFavicon,
    hasGzFor(relAsset) {
      return fs.existsSync(path.join(releaseDir, `${relAsset}.gz`));
    },
  };
}

export function httpRequest(urlStr, { headers = {}, timeoutMs = 10_000 } = {}) {
  const url = new URL(urlStr);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new Error(`Unsupported URL protocol: ${url.protocol}`));
  }
  if (url.username || url.password) {
    return Promise.reject(new Error('Credential-bearing URL is forbidden'));
  }

  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const rawBuffer = Buffer.concat(chunks);
          const contentEncoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
          let decodedBuffer = rawBuffer;
          try {
            if (contentEncoding.includes('gzip') && rawBuffer.length > 0) {
              decodedBuffer = zlib.gunzipSync(rawBuffer);
            } else if (contentEncoding.includes('deflate') && rawBuffer.length > 0) {
              decodedBuffer = zlib.inflateSync(rawBuffer);
            } else if (contentEncoding.includes('br') && rawBuffer.length > 0) {
              decodedBuffer = zlib.brotliDecompressSync(rawBuffer);
            }
          } catch (err) {
            reject(new Error(`Failed to decompress ${urlStr} (${contentEncoding}): ${err.message}`));
            return;
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            rawBuffer,
            text: decodedBuffer.toString('utf8'),
          });
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms: ${urlStr}`));
    });
    req.on('error', reject);
    req.end();
  });
}

function assertSecurityHeaders(resHeaders, expectedPolicy, { label, expectHttps, expectedCacheControl }) {
  const failures = [];
  for (const [name, expectedValue] of Object.entries(expectedPolicy.globalHeaders)) {
    if (name === 'cache-control') continue;
    const actual = resHeaders[name];
    if (actual !== expectedValue) {
      failures.push(`${label}: header "${name}" mismatch (expected "${expectedValue}", got "${actual ?? 'missing'}")`);
    }
  }
  const actualCsp = String(resHeaders['content-security-policy'] ?? '');
  if (/unsafe-inline|unsafe-eval/i.test(actualCsp)) {
    failures.push(`${label}: CSP contains forbidden unsafe-inline/unsafe-eval`);
  }
  if (expectHttps) {
    const hsts = String(resHeaders['strict-transport-security'] ?? '');
    if (!/max-age=\d+/i.test(hsts)) {
      failures.push(`${label}: missing Strict-Transport-Security on HTTPS endpoint`);
    }
  }
  const actualCache = String(resHeaders['cache-control'] ?? '');
  if (expectedCacheControl === 'immutable') {
    if (!actualCache.includes('immutable')) {
      failures.push(`${label}: expected immutable Cache-Control, got "${actualCache || 'missing'}"`);
    }
  } else if (expectedCacheControl === 'no-cache') {
    if (!actualCache.includes('no-cache')) {
      failures.push(`${label}: expected no-cache Cache-Control, got "${actualCache || 'missing'}"`);
    }
  }
  return failures;
}

export async function verifyServedDeployment({
  baseUrl,
  releaseDir,
  expectedManifest,
  headersPolicy,
  timeoutMs = 10_000,
  requireManifest = true,
  requireWorker = true,
}) {
  const failures = [];
  const checked = [];
  const expectHttps = baseUrl.startsWith('https://');
  const assets = collectReleaseAssets(releaseDir);

  if (!assets.entryJsFile) {
    failures.push('Release contains no entry JS asset under assets/');
  }
  if (requireWorker && assets.workerFiles.length === 0) {
    failures.push('Release contains no hashed Web Worker JS asset under assets/');
  }

  // 1. Verify /release-info.json matches exact SHA & releaseId (required for #48+ releases)
  if (requireManifest || expectedManifest) {
    try {
      const manifestUrl = `${baseUrl}/release-info.json`;
      const res = await httpRequest(manifestUrl, { timeoutMs });
      checked.push({ path: '/release-info.json', status: res.status });
      if (res.status !== 200) {
        failures.push(`/release-info.json returned HTTP ${res.status} (expected 200)`);
      } else {
        failures.push(
          ...assertSecurityHeaders(res.headers, headersPolicy, {
            label: '/release-info.json',
            expectHttps,
            expectedCacheControl: 'no-cache',
          })
        );
        let parsed;
        try {
          parsed = JSON.parse(res.text);
        } catch (err) {
          failures.push(`/release-info.json is not valid JSON: ${err.message}`);
        }
        if (parsed && expectedManifest) {
          if (parsed.sha !== expectedManifest.sha) {
            failures.push(
              `/release-info.json sha mismatch: expected ${expectedManifest.sha}, got ${parsed.sha}`
            );
          }
          if (parsed.releaseId !== expectedManifest.releaseId) {
            failures.push(
              `/release-info.json releaseId mismatch: expected ${expectedManifest.releaseId}, got ${parsed.releaseId}`
            );
          }
          if (expectedManifest.shortSha && parsed.shortSha !== expectedManifest.shortSha) {
            failures.push(
              `/release-info.json shortSha mismatch: expected ${expectedManifest.shortSha}, got ${parsed.shortSha}`
            );
          }
          if (expectedManifest.gateRunId && parsed.gateRunId !== expectedManifest.gateRunId) {
            failures.push(
              `/release-info.json gateRunId mismatch: expected ${expectedManifest.gateRunId}, got ${parsed.gateRunId}`
            );
          }
        }
      }
    } catch (err) {
      failures.push(`/release-info.json request failed: ${err.message}`);
    }
  }

  // 2. Verify root / HTML + headers + expected entry asset reference
  try {
    const rootUrl = `${baseUrl}/`;
    const res = await httpRequest(rootUrl, { timeoutMs });
    checked.push({ path: '/', status: res.status });
    if (res.status !== 200) {
      failures.push(`/ returned HTTP ${res.status} (expected 200)`);
    } else {
      const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
      if (!ctype.includes('text/html')) {
        failures.push(`/ returned unexpected Content-Type "${ctype}" (expected text/html)`);
      }
      failures.push(
        ...assertSecurityHeaders(res.headers, headersPolicy, {
          label: '/',
          expectHttps,
          expectedCacheControl: 'no-cache',
        })
      );
      if (assets.entryJsFile && !res.text.includes(assets.entryJsFile)) {
        failures.push(`/ HTML does not reference expected entry asset "${assets.entryJsFile}"`);
      }
    }
  } catch (err) {
    failures.push(`/ request failed: ${err.message}`);
  }

  // 2b. Verify /favicon.svg when present in staged release (parity with legacy host deploy check)
  if (assets.hasFavicon) {
    try {
      const res = await httpRequest(`${baseUrl}/favicon.svg`, { timeoutMs });
      checked.push({ path: '/favicon.svg', kind: 'favicon', status: res.status });
      if (res.status !== 200) {
        failures.push(`/favicon.svg returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('image/svg+xml')) {
          failures.push(`/favicon.svg: unexpected Content-Type "${ctype}" (expected image/svg+xml)`);
        }
        failures.push(
          ...assertSecurityHeaders(res.headers, headersPolicy, {
            label: '/favicon.svg',
            expectHttps,
            expectedCacheControl: 'no-cache',
          })
        );
      }
    } catch (err) {
      failures.push(`/favicon.svg request failed: ${err.message}`);
    }
  }

  // 3. Verify hashed entry JS asset (+ CSS if present) & Web Worker JS assets
  const jsTargets = [];
  if (assets.entryJsFile) jsTargets.push({ kind: 'entry-js', rel: `assets/${assets.entryJsFile}` });
  for (const wf of assets.workerFiles) {
    jsTargets.push({ kind: 'worker-js', rel: `assets/${wf}` });
  }

  for (const target of jsTargets) {
    try {
      const url = `${baseUrl}/${target.rel}`;
      const res = await httpRequest(url, {
        headers: { 'Accept-Encoding': 'gzip' },
        timeoutMs,
      });
      checked.push({ path: `/${target.rel}`, kind: target.kind, status: res.status });
      if (res.status !== 200) {
        failures.push(`/${target.rel} (${target.kind}) returned HTTP ${res.status} (expected 200)`);
        continue;
      }
      const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
      if (!ctype.includes('javascript')) {
        failures.push(`/${target.rel}: unexpected Content-Type "${ctype}" (expected javascript)`);
      }
      failures.push(
        ...assertSecurityHeaders(res.headers, headersPolicy, {
          label: `/${target.rel}`,
          expectHttps,
          expectedCacheControl: 'immutable',
        })
      );
      if (assets.hasGzFor(target.rel)) {
        const ce = String(res.headers['content-encoding'] ?? '').toLowerCase();
        if (!ce.includes('gzip')) {
          failures.push(`/${target.rel}: expected gzip Content-Encoding for pre-compressed asset, got "${ce || 'none'}"`);
        }
        const vary = String(res.headers['vary'] ?? '').toLowerCase();
        if (!vary.includes('accept-encoding')) {
          failures.push(`/${target.rel}: expected Vary: Accept-Encoding for compressed asset, got "${vary || 'missing'}"`);
        }
      }
      if (/\/\/#\s*sourceMappingURL=/.test(res.text)) {
        failures.push(`/${target.rel}: contains forbidden public sourceMappingURL comment`);
      }
    } catch (err) {
      failures.push(`/${target.rel} request failed: ${err.message}`);
    }
  }

  if (assets.entryCssFile) {
    const cssRel = `assets/${assets.entryCssFile}`;
    try {
      const res = await httpRequest(`${baseUrl}/${cssRel}`, {
        headers: { 'Accept-Encoding': 'gzip' },
        timeoutMs,
      });
      checked.push({ path: `/${cssRel}`, kind: 'entry-css', status: res.status });
      if (res.status !== 200) {
        failures.push(`/${cssRel} returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('text/css')) {
          failures.push(`/${cssRel}: unexpected Content-Type "${ctype}" (expected text/css)`);
        }
        failures.push(
          ...assertSecurityHeaders(res.headers, headersPolicy, {
            label: `/${cssRel}`,
            expectHttps,
            expectedCacheControl: 'immutable',
          })
        );
      }
    } catch (err) {
      failures.push(`/${cssRel} request failed: ${err.message}`);
    }
  }

  // 4. Negative security 404 guards: /_headers and /assets/*.js.map MUST return HTTP 404
  const negativePaths = ['/_headers', '/assets/test.js.map'];
  if (assets.entryJsFile) {
    negativePaths.push(`/assets/${assets.entryJsFile}.map`);
  }
  for (const negPath of negativePaths) {
    try {
      const res = await httpRequest(`${baseUrl}${negPath}`, { timeoutMs });
      checked.push({ path: negPath, kind: 'negative-404', status: res.status });
      if (res.status !== 404) {
        failures.push(`${negPath} returned HTTP ${res.status} (expected 404)`);
      }
    } catch (err) {
      failures.push(`${negPath} negative-404 probe failed: ${err.message}`);
    }
  }

  return { ok: failures.length === 0, failures, checked };
}

/**
 * Strictly validate that a release symlink/path resolves to an identified known-good release
 * inside `<serveRoot>/releases/` (valid HTML, zero leaked `.map`/`_headers`, valid `release-info.json` if present).
 */
export function validateKnownGoodReleaseDir(serveRoot, linkOrDirPath) {
  try {
    if (!fs.existsSync(linkOrDirPath)) return null;
    const real = fs.realpathSync(linkOrDirPath);
    const releasesDir = fs.existsSync(path.join(serveRoot, 'releases'))
      ? fs.realpathSync(path.join(serveRoot, 'releases'))
      : path.resolve(serveRoot, 'releases');
    if (!real.startsWith(releasesDir + path.sep)) return null;
    if (!fs.statSync(real).isDirectory()) return null;

    const releaseId = path.basename(real);
    const indexPath = path.join(real, 'index.html');
    if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) return null;
    const indexHtml = fs.readFileSync(indexPath, 'utf8');
    if (indexHtml.trim().length === 0 || !/<(?:!doctype\s+html|html|script|link|div)\b/i.test(indexHtml)) {
      return null;
    }

    const forbidden = walkFiles(real).filter(
      (f) => f.rel.toLowerCase().endsWith('.map') || path.basename(f.rel).toLowerCase() === '_headers'
    );
    if (forbidden.length > 0) return null;

    let manifest = null;
    const manifestPath = path.join(real, 'release-info.json');
    if (fs.existsSync(manifestPath)) {
      if (!fs.statSync(manifestPath).isFile()) return null;
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (!SHA40_RE.test(String(parsed.sha ?? ''))) return null;
      if (typeof parsed.releaseId !== 'string' || parsed.releaseId !== releaseId) return null;
      manifest = parsed;
    }

    return { dir: real, releaseId, manifest };
  } catch {
    return null;
  }
}

function resolveValidReleaseDir(serveRoot, linkPath) {
  return validateKnownGoodReleaseDir(serveRoot, linkPath)?.dir ?? null;
}

function acquireServeRootLock(serveRoot, operation) {
  fs.mkdirSync(serveRoot, { recursive: true });
  const lockDir = path.join(serveRoot, '.deploy-lock');
  try {
    fs.mkdirSync(lockDir);
    fs.writeFileSync(
      path.join(lockDir, 'owner.json'),
      JSON.stringify({ pid: process.pid, operation, startedAtUtc: new Date().toISOString() }) + '\n',
      'utf8'
    );
  } catch (err) {
    throw new Error(
      `Could not acquire exclusive serve-root lock at ${lockDir} (${err.message}). ` +
        'Another deploy or rollback may be running; remove a stale lock only after confirming its owner PID is inactive.'
    );
  }
  return () => {
    fs.rmSync(lockDir, { recursive: true, force: true });
  };
}

function atomicSymlink(targetDir, linkPath) {
  const parent = path.dirname(linkPath);
  const tmpLink = path.join(parent, `.${path.basename(linkPath)}.next.${process.pid}.${Date.now()}`);
  fs.rmSync(tmpLink, { force: true });
  fs.symlinkSync(targetDir, tmpLink);
  fs.renameSync(tmpLink, linkPath);
}

function appendDeployLog(logFile, line) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, `${line}\n`, 'utf8');
}

function pruneOldReleases(serveRoot, keepReleases) {
  const releasesDir = path.join(serveRoot, 'releases');
  if (!fs.existsSync(releasesDir)) return [];
  const curReal = resolveValidReleaseDir(serveRoot, path.join(serveRoot, 'current'));
  const prevReal = resolveValidReleaseDir(serveRoot, path.join(serveRoot, 'previous'));

  const entries = fs
    .readdirSync(releasesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => {
      const abs = fs.realpathSync(path.join(releasesDir, e.name));
      return { name: e.name, abs, mtimeMs: fs.statSync(abs).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));

  const pruned = [];
  for (let idx = keepReleases; idx < entries.length; idx++) {
    const rel = entries[idx];
    if (rel.abs === curReal || rel.abs === prevReal) continue;
    fs.rmSync(rel.abs, { recursive: true, force: true });
    pruned.push(rel.name);
  }
  return pruned;
}

function formatUtcStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export async function deployRelease(opts) {
  enforceNodeEngine(DEFAULT_NODE_ENGINE);

  // 1. Validate immutable gate summary.json BEFORE touching repo or serveRoot (reject symlinks!)
  let summaryLstat;
  try {
    summaryLstat = fs.lstatSync(opts.summary);
  } catch {
    throw new Error(`Summary file not found: ${opts.summary}`);
  }
  if (summaryLstat.isSymbolicLink()) {
    throw new Error(`--summary must not be a symlink: ${opts.summary}`);
  }
  if (!summaryLstat.isFile()) {
    throw new Error(`--summary must be a regular file: ${opts.summary}`);
  }
  try {
    if (fs.lstatSync(path.dirname(opts.summary)).isSymbolicLink()) {
      throw new Error(`--summary parent directory must not be a symlink: ${path.dirname(opts.summary)}`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('must not be a symlink')) throw err;
  }
  const resolvedSummaryReal = fs.realpathSync(opts.summary);
  if (resolvedSummaryReal.split(/[/\\]+/).some((seg) => /^latest(?:\.json)?$/i.test(seg))) {
    throw new Error(`Resolved --summary path passes through mutable LATEST (${resolvedSummaryReal})`);
  }
  let parsedSummary;
  try {
    parsedSummary = JSON.parse(fs.readFileSync(opts.summary, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to parse summary JSON (${opts.summary}): ${err.message}`);
  }
  const summaryCheck = validateGateSummary(parsedSummary, opts.sha);
  if (!summaryCheck.ok) {
    throw new Error(`Gate summary validation failed:\n  - ${summaryCheck.errors.join('\n  - ')}`);
  }
  const gateRunId = summaryCheck.gateRunId;

  // 2. Verify clean repo, matching HEAD, and freshly fetched <remote>/<branch>
  assertCleanGitIdentity(opts.repo, opts.sha, 'source repo');
  verifyFreshRemoteMatchesSha(opts.repo, opts.remote, opts.branch, opts.sha);

  // Acquire exclusive <serve-root>/.deploy-lock to prevent concurrent deploy/rollback races
  const releaseLock = acquireServeRootLock(opts.serveRoot, 'deploy');

  // 3. Build & static-smoke strictly from a clean isolated temporary git worktree at exact <sha>
  fs.mkdirSync(opts.worktreeParent, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(opts.worktreeParent, 'mfc-lab-deploy-'));
  const worktreeDir = path.join(tempRoot, 'worktree');
  const releasesDir = path.join(opts.serveRoot, 'releases');
  const logsDir = path.join(opts.serveRoot, 'logs');
  const logFile = path.join(logsDir, 'deploy-history.log');

  let stagingDir = null;
  let releaseDir = null;
  let releaseId = null;
  let releaseInfo = null;
  let headersPolicy = {
    globalHeaders: { ...CANONICAL_GLOBAL_HEADERS },
    assetCacheControl: CANONICAL_ASSET_CACHE_CONTROL,
  };
  let compressedFiles = [];

  try {
    try {
      const wtAdd = runGit(opts.repo, ['worktree', 'add', '--detach', worktreeDir, opts.sha]);
      if (wtAdd.status !== 0) {
        throw new Error(`Failed to create isolated git worktree at ${opts.sha}: ${wtAdd.stderr.trim()}`);
      }

      assertCleanGitIdentity(worktreeDir, opts.sha, 'isolated worktree');

      // Enforce repo's declared engines.node
      const pkgPath = path.join(worktreeDir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (typeof pkg?.engines?.node === 'string' && pkg.engines.node.trim()) {
          enforceNodeEngine(pkg.engines.node.trim());
        }
      }

      // Parse & verify canonical public/_headers inside exact checked-out commit
      const headersPath = path.join(worktreeDir, 'public', '_headers');
      if (!fs.existsSync(headersPath)) {
        throw new Error('Checked-out commit is missing public/_headers');
      }
      headersPolicy = parseHeadersPolicy(fs.readFileSync(headersPath, 'utf8'));

      // Dependency installation inside isolated worktree
      if (opts.linkNodeModules) {
        if (!fs.existsSync(opts.linkNodeModules) || !fs.statSync(opts.linkNodeModules).isDirectory()) {
          throw new Error(`--link-node-modules target is not a valid directory: ${opts.linkNodeModules}`);
        }
        fs.symlinkSync(opts.linkNodeModules, path.join(worktreeDir, 'node_modules'));
      } else {
        const ciRes = runNpm(worktreeDir, ['ci', '--no-audit', '--no-fund']);
        if (ciRes.status !== 0) {
          throw new Error(`npm ci failed in isolated worktree (exit ${ciRes.status}):\n${ciRes.stderr || ciRes.stdout}`);
        }
      }

      const buildRes = runNpm(worktreeDir, ['run', 'build']);
      if (buildRes.status !== 0) {
        throw new Error(`npm run build failed in isolated worktree (exit ${buildRes.status}):\n${buildRes.stderr || buildRes.stdout}`);
      }

      const distDir = path.join(worktreeDir, 'dist');
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        throw new Error('Isolated worktree build did not produce dist/index.html');
      }

      const smokeRes = runNpm(worktreeDir, ['run', 'smoke:static']);
      if (smokeRes.status !== 0) {
        throw new Error(
          `npm run smoke:static failed in isolated worktree (exit ${smokeRes.status}):\n${smokeRes.stderr || smokeRes.stdout}`
        );
      }

      // 4. Stage immutable release directory (excluding *.map and _headers)
      fs.mkdirSync(releasesDir, { recursive: true });
      fs.mkdirSync(logsDir, { recursive: true });

      const now = new Date();
      const shortSha = opts.sha.slice(0, 7);
      let candidateRelId = `${formatUtcStamp(now)}-${shortSha}`;
      let counter = 1;
      while (fs.existsSync(path.join(releasesDir, candidateRelId))) {
        candidateRelId = `${formatUtcStamp(now)}-${shortSha}-${counter++}`;
      }
      releaseId = candidateRelId;
      releaseDir = path.join(releasesDir, releaseId);
      stagingDir = path.join(releasesDir, `.staging-${releaseId}-${process.pid}`);
      fs.rmSync(stagingDir, { recursive: true, force: true });

      copyDistFiltered(distDir, stagingDir);

      releaseInfo = {
        schema: 'mfc-lab-release-info-v1',
        sha: opts.sha,
        shortSha,
        releaseId,
        deployedAtUtc: now.toISOString(),
        gateRunId,
      };
      fs.writeFileSync(
        path.join(stagingDir, 'release-info.json'),
        `${JSON.stringify(releaseInfo, null, 2)}\n`,
        'utf8'
      );

      compressedFiles = precompressAssets(stagingDir);
      normalizePosixPermissions(stagingDir);

      // Double-check zero forbidden files leaked into staged release
      const leaked = walkFiles(stagingDir).filter(
        (f) => f.rel.toLowerCase().endsWith('.map') || path.basename(f.rel).toLowerCase() === '_headers'
      );
      if (leaked.length > 0) {
        throw new Error(`Forbidden files leaked into staged release: ${leaked.map((f) => f.rel).join(', ')}`);
      }

      // Confirm staged release has entry JS + hashed worker asset before swap
      const stagedAssets = collectReleaseAssets(stagingDir);
      if (!stagedAssets.entryJsFile) {
        throw new Error('Staged release is missing hashed entry JS asset');
      }
      if (stagedAssets.workerFiles.length === 0) {
        throw new Error('Staged release is missing hashed Web Worker JS asset');
      }

      // Re-verify BOTH local repo cleanliness/HEAD AND freshly fetched remote branch right before swap (prevents TOCTOU race!)
      assertCleanGitIdentity(opts.repo, opts.sha, 'source repo pre-swap');
      verifyFreshRemoteMatchesSha(opts.repo, opts.remote, opts.branch, opts.sha);

      fs.renameSync(stagingDir, releaseDir);
      stagingDir = null;
    } catch (err) {
      if (stagingDir) fs.rmSync(stagingDir, { recursive: true, force: true });
      throw err;
    } finally {
      runGit(opts.repo, ['worktree', 'remove', '--force', worktreeDir]);
      fs.rmSync(tempRoot, { recursive: true, force: true });
      runGit(opts.repo, ['worktree', 'prune']);
    }

    // 5. Atomic symlink swap compatible with /srv/mfc-lab/{current,previous}
    const currentLink = path.join(opts.serveRoot, 'current');
    const previousLink = path.join(opts.serveRoot, 'previous');
    const priorCurrentInfo = validateKnownGoodReleaseDir(opts.serveRoot, currentLink);
    const priorPreviousInfo = validateKnownGoodReleaseDir(opts.serveRoot, previousLink);
    const priorCurrent = priorCurrentInfo?.dir ?? null;
    const priorPrevious = priorPreviousInfo?.dir ?? null;

    if (priorCurrent && priorCurrent !== releaseDir) {
      atomicSymlink(priorCurrent, previousLink);
    }
    atomicSymlink(releaseDir, currentLink);

    const swapUtc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    appendDeployLog(
      logFile,
      `${swapUtc} DEPLOY release=${releaseId} sha=${opts.sha} gateRunId=${gateRunId} prev=${priorCurrent ?? 'none'}`
    );

    // 6. Post-deploy live HTTP/HTTPS verification
    const verification = await verifyServedDeployment({
      baseUrl: opts.baseUrl,
      releaseDir,
      expectedManifest: releaseInfo,
      headersPolicy,
      timeoutMs: opts.verifyTimeoutMs,
      requireManifest: true,
      requireWorker: true,
    });

    if (!verification.ok) {
      let rolledBack = false;
      let rollbackError = null;
      let rollbackVerified = false;
      let rollbackVerification = null;

      if (opts.autoRollback && priorCurrent) {
        // Re-validate prior release right before rolling back (rollback ONLY to verified known-good release)
        const verifiedPrior = validateKnownGoodReleaseDir(opts.serveRoot, priorCurrent);
        if (!verifiedPrior) {
          rollbackError = `Prior release "${priorCurrent}" failed known-good integrity check; refusing unsafe auto-rollback`;
        } else {
          try {
            atomicSymlink(verifiedPrior.dir, currentLink);
            if (priorPrevious && priorPrevious !== verifiedPrior.dir) {
              atomicSymlink(priorPrevious, previousLink);
            } else {
              fs.rmSync(previousLink, { force: true });
            }
            const rbUtc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
            appendDeployLog(
              logFile,
              `${rbUtc} ROLLBACK_AUTO failedRelease=${releaseId} restored=${verifiedPrior.dir}`
            );
            rolledBack = true;

            // Full fail-closed post-rollback HTTP verification (CSP/headers, assets, workers, 404 guards, manifest if present)
            rollbackVerification = await verifyServedDeployment({
              baseUrl: opts.baseUrl,
              releaseDir: verifiedPrior.dir,
              expectedManifest: verifiedPrior.manifest,
              headersPolicy,
              timeoutMs: opts.verifyTimeoutMs,
              requireManifest: Boolean(verifiedPrior.manifest),
              requireWorker: false,
            });
            rollbackVerified = rollbackVerification.ok;
          } catch (err) {
            rollbackError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      const result = {
        status: 'failed',
        phase: 'post-deploy-verification',
        releaseId,
        sha: opts.sha,
        gateRunId,
        verification,
        autoRollbackAttempted: Boolean(opts.autoRollback && priorCurrent),
        rolledBack,
        restoredReleaseId: rolledBack ? path.basename(priorCurrent) : null,
        rollbackVerified,
        rollbackVerification,
        rollbackError,
      };
      const error = new Error(
        `Post-deploy verification failed for ${releaseId}:\n  - ${verification.failures.join('\n  - ')}` +
          (rolledBack
            ? `\nAutomatically rolled back current -> ${path.basename(priorCurrent)} (verified=${rollbackVerified}).`
            : opts.autoRollback
              ? `\nAuto-rollback unavailable (no verified prior release).${rollbackError ? ` Error: ${rollbackError}` : ''}`
              : '\nAuto-rollback disabled (--no-auto-rollback). Run mfc-lab-rollback --to previous immediately.')
      );
      error.deployResult = result;
      throw error;
    }

    // 7. Prune old releases ONLY after post-deploy verification passes
    const pruned = pruneOldReleases(opts.serveRoot, opts.keepReleases);

    return {
      status: 'ok',
      releaseId,
      sha: opts.sha,
      shortSha: releaseInfo.shortSha,
      gateRunId,
      deployedAtUtc: releaseInfo.deployedAtUtc,
      priorReleaseId: priorCurrent ? path.basename(priorCurrent) : null,
      installMode: opts.linkNodeModules ? 'linked-node-modules' : 'npm-ci',
      compressedCount: compressedFiles.length,
      prunedReleases: pruned,
      verification,
    };
  } finally {
    releaseLock();
  }
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: mfc-lab-deploy --sha <40-hex> --summary <exact-summary.json> [options]',
      '',
      'Required:',
      '  --sha <40-hex>                 Exact 40-char lowercase Git commit SHA to deploy',
      '  --summary <path/summary.json>  Exact gate-logs/<run-id>/summary.json (never LATEST)',
      '',
      'Options:',
      '  --repo <dir>                   Source git repository (default: /var/www/mfc-lab)',
      '  --serve-root <dir>             Static release root (default: /srv/mfc-lab)',
      '  --base-url <url>               Live URL for post-deploy checks (default: https://mfc-lab.roleplayingtech.com)',
      '  --remote <name>                Git remote to fetch & match (default: origin)',
      '  --branch <name>                Git remote branch to match (default: main)',
      '  --keep-releases <n>            Number of retained releases >= 2 (default: 5)',
      '  --verify-timeout-ms <ms>       HTTP verification timeout (default: 10000)',
      '  --worktree-parent <dir>        Temp directory parent for isolated worktree',
      '  --link-node-modules <dir>      Offline test-fixture only: symlink node_modules instead of npm ci',
      '  --no-auto-rollback             Do not automatically roll back on post-deploy verification failure',
      '  -h, --help                     Show this help message',
    ].join('\n') + '\n'
  );
}

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
  }
}

async function main() {
  let opts;
  try {
    opts = parseDeployArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`[deploy] ARGUMENT ERROR: ${err.message}\n`);
    process.exit(2);
  }
  if (opts.help) {
    printHelp();
    return;
  }

  try {
    const result = await deployRelease(opts);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.stderr.write(
      `[deploy] SUCCESS: ${opts.baseUrl} is live on ${result.releaseId} (sha=${result.sha}, gateRunId=${result.gateRunId}).\n`
    );
  } catch (err) {
    if (err && err.deployResult) {
      process.stdout.write(`${JSON.stringify(err.deployResult, null, 2)}\n`);
    }
    process.stderr.write(`[deploy] FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}

if (isMainModule(import.meta.url)) {
  await main();
}
