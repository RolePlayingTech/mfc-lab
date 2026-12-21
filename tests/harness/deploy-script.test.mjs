import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  CANONICAL_ASSET_CACHE_CONTROL,
  CANONICAL_GLOBAL_HEADERS,
  CANONICAL_STRICT_CSP,
  RELEASE_INFO_SCHEMA,
  collectReleaseAssets,
  deployRelease,
  inspectKnownGoodReleaseDir,
  parseDeployArgs,
  validateGateSummary,
  validateKnownGoodReleaseDir,
  validateReleaseManifest,
  verifyServedDeployment,
} from '../../scripts/mfc-lab-deploy.mjs';
import {
  DEFAULT_BASE_URL as ROLLBACK_DEFAULT_BASE_URL,
  executeRollback,
  parseRollbackArgs,
  validateRollbackTarget,
  verifyPostRollbackHttp,
} from '../../scripts/mfc-lab-rollback.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DEPLOY_SCRIPT = path.join(REPO_ROOT, 'scripts', 'mfc-lab-deploy.mjs');
const ROLLBACK_SCRIPT = path.join(REPO_ROOT, 'scripts', 'mfc-lab-rollback.mjs');
const REAL_HEADERS_TEXT = fs.readFileSync(path.join(REPO_ROOT, 'public', '_headers'), 'utf8');

function execCmd(exe, argv, cwd, env = process.env) {
  const res = spawnSync(exe, argv, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.ifError(res.error);
  return res;
}

function execCmdAsync(exe, argv, cwd, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, argv, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Timed out running ${exe} ${argv.join(' ')}`));
    }, 60_000);
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

function git(cwd, ...argv) {
  const res = execCmd('git', argv, cwd);
  assert.equal(res.status, 0, `git ${argv.join(' ')} failed: ${res.stderr}`);
  return res.stdout.trim();
}

function makeValidSummary(sha, overrides = {}) {
  const projects = [
    ['e2e-chromium', 'desktop-chromium'],
    ['e2e-tablet-landscape', 'tablet-landscape'],
    ['e2e-tablet-portrait', 'tablet-portrait'],
    ['e2e-mobile-portrait', 'mobile-portrait'],
    ['e2e-mobile-compact', 'mobile-compact'],
  ];

  const base = {
    stamp: '2026-12-20T16-00-00-000Z',
    candidateSha: sha,
    verifiedSha: sha,
    candidateBranch: 'main',
    dirtyTree: false,
    identityChanged: false,
    identityChecks: [
      { label: 'initial', ok: true, sha, branch: 'main', dirty: false },
      { label: 'final', ok: true, sha, branch: 'main', dirty: false },
    ],
    partialE2e: false,
    allRequiredPassed: true,
    args: [],
    results: [
      { id: 'env-node', status: 'PASS', optional: false, code: 0, seconds: 0.1 },
      { id: 'npm-ci', status: 'PASS', optional: false, code: 0, seconds: 2.0 },
      { id: 'verify', status: 'PASS', optional: false, code: 0, seconds: 5.0 },
      { id: 'smoke-static', status: 'PASS', optional: false, code: 0, seconds: 1.0 },
      { id: 'smoke-static-browser', status: 'PASS', optional: false, code: 0, seconds: 3.0 },
      ...projects.map(([id, project]) => ({
        id,
        status: 'PASS',
        optional: false,
        code: 0,
        seconds: 4.0,
        coverage: {
          project,
          total: 8,
          passed: 8,
          failed: 0,
          skipped: 0,
          expectedFailures: 0,
          flaky: 0,
          unexpected: 0,
        },
      })),
      { id: 'npm-audit', status: 'PASS', optional: true, code: 0, seconds: 0.5 },
    ],
    coverageDisclosure: {
      desktopChromium: 'PASS (8 passed) (Playwright Chromium / SwiftShader; not hardware GPU evidence)',
      mobileTabletEmulated:
        'tablet-landscape: PASS; tablet-portrait: PASS; mobile-portrait: PASS; mobile-compact: PASS (viewport/touch emulation, NOT physical devices)',
      firefox: 'NOT RUN',
      webkit: 'NOT RUN',
      physicalMobileDevices: 'NOT TESTED (requires real iOS/Android devices)',
      hardwareGpu: 'NOT TESTED',
    },
  };

  return { ...base, ...overrides };
}

/**
 * Local Nginx-equivalent static server serving dynamically from <serveRoot>/current
 * with configurable fault injection for negative post-deploy/rollback tests.
 */
async function startMockNginxServer(serveRoot) {
  const faults = {
    corruptCsp: false,
    exposeSourceMap: false,
    exposeHeadersFile: false,
    breakWorker: false,
    breakFavicon: false,
    wrongManifestSha: null,
    wrongManifestShaOnlyForSha: null,
    rawManifestBody: null,
    rootStatus: null,
  };

  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/' && faults.rootStatus) {
      res.writeHead(faults.rootStatus, { 'Content-Type': 'text/plain' });
      res.end('Injected root fault');
      return;
    }

    if (pathname === '/_headers') {
      if (faults.exposeHeadersFile) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(REAL_HEADERS_TEXT);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    if (pathname.toLowerCase().endsWith('.map')) {
      if (faults.exposeSourceMap) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"version":3,"mappings":""}');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    if (faults.breakWorker && pathname.includes('.worker-')) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Injected worker failure');
      return;
    }

    if (faults.breakFavicon && pathname === '/favicon.svg') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Injected favicon failure');
      return;
    }

    const currentLink = path.join(serveRoot, 'current');
    if (!fs.existsSync(currentLink)) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('No active release');
      return;
    }
    const rootDir = fs.realpathSync(currentLink);
    const rawRel = pathname.startsWith('/') ? pathname.slice(1) : pathname;
    const rawTarget = path.resolve(rootDir, rawRel);
    if (!rawTarget.startsWith(rootDir + path.sep) && rawTarget !== rootDir) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    const baseSecurityHeaders = {
      'X-Content-Type-Options': CANONICAL_GLOBAL_HEADERS['x-content-type-options'],
      'X-Frame-Options': CANONICAL_GLOBAL_HEADERS['x-frame-options'],
      'Referrer-Policy': CANONICAL_GLOBAL_HEADERS['referrer-policy'],
      'Permissions-Policy': CANONICAL_GLOBAL_HEADERS['permissions-policy'],
      'Content-Security-Policy': faults.corruptCsp
        ? "default-src 'self'; script-src 'self' 'unsafe-inline'"
        : CANONICAL_STRICT_CSP,
    };

    // Match Nginx `try_files $uri $uri/ =404`: directory without trailing slash -> 301 to `<path>/<query>`
    if (
      rawRel !== '' &&
      !rawRel.endsWith('/') &&
      fs.existsSync(rawTarget) &&
      fs.statSync(rawTarget).isDirectory() &&
      fs.existsSync(path.join(rawTarget, 'index.html')) &&
      fs.statSync(path.join(rawTarget, 'index.html')).isFile()
    ) {
      res.writeHead(301, {
        Location: `${pathname}/${reqUrl.search}`,
        'Cache-Control': CANONICAL_GLOBAL_HEADERS['cache-control'],
        'Content-Type': 'text/html; charset=utf-8',
        ...baseSecurityHeaders,
      });
      res.end('Moved Permanently');
      return;
    }

    let rel = rawRel;
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const target = path.resolve(rootDir, rel);
    if (!target.startsWith(rootDir + path.sep) && target !== rootDir) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    if (pathname === '/release-info.json' && faults.rawManifestBody !== null) {
      const payload = Buffer.from(faults.rawManifestBody, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': CANONICAL_GLOBAL_HEADERS['cache-control'],
        ...baseSecurityHeaders,
        'Content-Length': String(payload.length),
      });
      res.end(payload);
      return;
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain', ...baseSecurityHeaders });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const isHashedAsset =
      rel.startsWith('assets/') && /-[A-Za-z0-9_-]{8,}\./.test(path.basename(target));

    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': isHashedAsset
        ? CANONICAL_ASSET_CACHE_CONTROL
        : CANONICAL_GLOBAL_HEADERS['cache-control'],
      ...baseSecurityHeaders,
      Vary: 'Accept-Encoding',
    };

    if (pathname === '/release-info.json' && (faults.wrongManifestSha || faults.wrongManifestShaOnlyForSha)) {
      const orig = JSON.parse(fs.readFileSync(target, 'utf8'));
      const shouldTamper =
        Boolean(faults.wrongManifestSha) ||
        (faults.wrongManifestShaOnlyForSha && orig.sha === faults.wrongManifestShaOnlyForSha);
      if (shouldTamper) {
        const tampered = Buffer.from(
          JSON.stringify({ ...orig, sha: faults.wrongManifestSha ?? 'e'.repeat(40) })
        );
        headers['Content-Length'] = String(tampered.length);
        res.writeHead(200, headers);
        res.end(tampered);
        return;
      }
    }

    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
    const gzTarget = `${target}.gz`;
    if (acceptEncoding.includes('gzip') && fs.existsSync(gzTarget)) {
      const gzBuf = fs.readFileSync(gzTarget);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gzBuf.length);
      res.writeHead(200, headers);
      res.end(gzBuf);
      return;
    }

    const raw = fs.readFileSync(target);
    if (acceptEncoding.includes('gzip') && raw.length > 1024) {
      const gz = zlib.gzipSync(raw);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gz.length);
      res.writeHead(200, headers);
      res.end(gz);
      return;
    }

    headers['Content-Length'] = String(raw.length);
    res.writeHead(200, headers);
    res.end(raw);
  });

  await new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  return {
    server,
    faults,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close() {
      server.closeAllConnections?.();
      server.close();
    },
  };
}

/**
 * Isolated disposable Git repo + bare local origin + serveRoot + npm stub + live HTTP server.
 */
async function createDeployFixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-deploy-fixture-'));
  const repo = path.join(tmp, 'repo');
  const remote = path.join(tmp, 'origin.git');
  const serveRoot = path.join(tmp, 'srv-mfc-lab');
  const binDir = path.join(tmp, 'bin');
  const summariesDir = path.join(tmp, 'summaries');
  const linkedModules = path.join(tmp, 'linked-node-modules');
  const npmLogFile = path.join(tmp, 'npm-invocations.jsonl');

  fs.mkdirSync(path.join(repo, 'public'), { recursive: true });
  fs.mkdirSync(serveRoot, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(summariesDir, { recursive: true });
  fs.mkdirSync(linkedModules, { recursive: true });

  fs.writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify(
      {
        name: 'mfc-lab-deploy-fixture',
        private: true,
        engines: { node: '^22.12.0 || >=24.0.0' },
        scripts: {
          build: 'node build.cjs',
          'smoke:static': 'node smoke.cjs',
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\ndist/\n');
  fs.writeFileSync(path.join(repo, 'public', '_headers'), REAL_HEADERS_TEXT);
  fs.writeFileSync(path.join(repo, 'version.txt'), 'release-v1\n');

  // Realistic offline npm stub: executes build/smoke inside cwd (the isolated worktree!) and logs calls
  const npmStubJs = path.join(binDir, 'npm-stub.cjs');
  fs.writeFileSync(
    npmStubJs,
    `
    const fs = require('node:fs');
    const path = require('node:path');
    const { execFileSync } = require('node:child_process');
    const argv = process.argv.slice(2);
    const cwd = process.cwd();
    const logPath = process.env.MFC_DEPLOY_NPM_LOG;
    if (logPath) {
      fs.appendFileSync(logPath, JSON.stringify({ cwd, argv }) + '\\n');
    }
    const joined = argv.join(' ');
    if (joined.startsWith('ci')) {
      fs.mkdirSync(path.join(cwd, 'node_modules'), { recursive: true });
      if (process.env.MFC_DEPLOY_MUTATE_ON_CI === '1') {
        fs.writeFileSync(path.join(cwd, 'version.txt'), 'mutated-during-npm-ci\\n');
      }
      process.exit(0);
    }
    if (joined === 'run build') {
      if (process.env.MFC_DEPLOY_MUTATE_ON_BUILD === '1') {
        fs.writeFileSync(path.join(cwd, 'version.txt'), 'mutated-during-build\\n');
      }
      if (process.env.MFC_DEPLOY_ADVANCE_REMOTE_DIR) {
        const other = process.env.MFC_DEPLOY_ADVANCE_REMOTE_DIR;
        fs.writeFileSync(path.join(other, 'version.txt'), 'concurrent-remote-advance\\n');
        execFileSync('git', ['add', 'version.txt'], { cwd: other });
        execFileSync('git', ['commit', '-m', 'concurrent remote push during build'], { cwd: other });
        execFileSync('git', ['push', 'origin', 'main'], { cwd: other });
      }
      const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
      const short = sha.slice(0, 8);
      const ver = fs.readFileSync(path.join(cwd, 'version.txt'), 'utf8').trim();
      const dist = path.join(cwd, 'dist');
      const assets = path.join(dist, 'assets');
      fs.mkdirSync(assets, { recursive: true });
      const multiEntry = process.env.MFC_DEPLOY_MULTI_ENTRY === '1';
      const entryBase = multiEntry ? 'main' : 'index';
      const scriptTags = multiEntry
        ? '<script type="module" crossorigin src="/assets/vendor-react-' + short + '.js"></script>' +
          '<script type="module" crossorigin src="/assets/main-' + short + '.js"></script>'
        : '<script type="module" src="/assets/index-' + short + '.js"></script>';
      fs.writeFileSync(
        path.join(dist, 'index.html'),
        '<!doctype html><html><head><link rel="canonical" href="https://mfc-lab.roleplayingtech.com/"><link rel="icon" href="/favicon.svg">' +
          '<link rel="stylesheet" href="/assets/' + entryBase + '-' + short + '.css">' +
          scriptTags +
          '</head><body><div data-built-sha="' + sha + '" data-ver="' + ver + '"></div></body></html>'
      );
      if (process.env.MFC_DEPLOY_EMIT_DOCS === '1' || multiEntry) {
        fs.mkdirSync(path.join(dist, 'docs'), { recursive: true });
        fs.writeFileSync(
          path.join(dist, 'docs', 'index.html'),
          '<!doctype html><html><head><link rel="canonical" href="https://mfc-lab.roleplayingtech.com/docs/"><link rel="icon" href="/favicon.svg">' +
            '<link rel="stylesheet" href="/assets/' + entryBase + '-' + short + '.css">' +
            scriptTags +
            '</head><body><main><h1>MFC Lab Scientific Reference</h1></main></body></html>'
        );
        fs.writeFileSync(
          path.join(dist, 'robots.txt'),
          'User-agent: *\\nAllow: /\\nSitemap: https://mfc-lab.roleplayingtech.com/sitemap.xml\\n'
        );
        fs.writeFileSync(
          path.join(dist, 'sitemap.xml'),
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
            '<url><loc>https://mfc-lab.roleplayingtech.com/</loc></url>' +
            '<url><loc>https://mfc-lab.roleplayingtech.com/docs/</loc></url></urlset>\\n'
        );
      }
      fs.writeFileSync(path.join(dist, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      fs.copyFileSync(path.join(cwd, 'public', '_headers'), path.join(dist, '_headers'));
      const pad = '/* padding */'.repeat(140);
      if (multiEntry) {
        fs.writeFileSync(
          path.join(assets, 'vendor-react-' + short + '.js'),
          'export const reactRuntime = true;\\n' + pad + '\\n'
        );
        fs.writeFileSync(
          path.join(assets, 'vendor-react-' + short + '.js.map'),
          '{"version":3,"file":"vendor-react-' + short + '.js"}'
        );
      }
      fs.writeFileSync(
        path.join(assets, entryBase + '-' + short + '.js'),
        'export const worker="simulation.worker-' + short + '.js";\\n' + pad + '\\n'
      );
      fs.writeFileSync(
        path.join(assets, entryBase + '-' + short + '.js.map'),
        '{"version":3,"file":"' + entryBase + '-' + short + '.js"}'
      );
      fs.writeFileSync(
        path.join(assets, entryBase + '-' + short + '.css'),
        'body{margin:0}\\n' + '/* css */'.repeat(150) + '\\n'
      );
      fs.writeFileSync(
        path.join(assets, 'simulation.worker-' + short + '.js'),
        'self.onmessage = () => {};\\n' + pad + '\\n'
      );
      fs.writeFileSync(
        path.join(assets, 'simulation.worker-' + short + '.js.map'),
        '{"version":3,"file":"simulation.worker-' + short + '.js"}'
      );
      process.exit(0);
    }
    if (joined === 'run smoke:static') {
      if (process.env.MFC_DEPLOY_MUTATE_ON_SMOKE === '1') {
        fs.writeFileSync(path.join(cwd, 'version.txt'), 'mutated-during-smoke\\n');
      }
      if (process.env.MFC_DEPLOY_FAIL_SMOKE === '1') {
        console.error('Injected smoke:static failure');
        process.exit(1);
      }
      if (!fs.existsSync(path.join(cwd, 'dist', 'index.html'))) {
        console.error('Missing dist/index.html');
        process.exit(1);
      }
      process.exit(0);
    }
    console.error('Unexpected npm invocation:', joined);
    process.exit(1);
    `
  );

  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(binDir, 'npm.cmd'), `@echo off\r\n"${process.execPath}" "${npmStubJs}" %*\r\n`);
  } else {
    fs.writeFileSync(
      path.join(binDir, 'npm'),
      `#!/usr/bin/env node\nrequire(${JSON.stringify(npmStubJs)});\n`,
      { mode: 0o755 }
    );
  }

  git(repo, 'init', '-b', 'main');
  git(repo, 'config', 'user.name', 'Deploy Fixture');
  git(repo, 'config', 'user.email', 'deploy-fixture@example.invalid');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'initial release v1');
  const sha1 = git(repo, 'rev-parse', 'HEAD');

  git(tmp, 'init', '--bare', remote);
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', 'origin', 'main');

  const httpSrv = await startMockNginxServer(serveRoot);
  t.after(() => {
    httpSrv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function writeSummary(name, summaryObj) {
    const p = path.join(summariesDir, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(summaryObj, null, 2));
    return p;
  }

  function commitAndPush(label, { push = true } = {}) {
    fs.writeFileSync(path.join(repo, 'version.txt'), `${label}\n`);
    git(repo, 'add', 'version.txt');
    git(repo, 'commit', '-m', label);
    const sha = git(repo, 'rev-parse', 'HEAD');
    if (push) git(repo, 'push', 'origin', 'main');
    return sha;
  }

  function runDeploy(extraArgs = [], envPatch = {}) {
    return execCmdAsync(process.execPath, [DEPLOY_SCRIPT, ...extraArgs], REPO_ROOT, {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
      MFC_DEPLOY_NPM_LOG: npmLogFile,
      ...envPatch,
    });
  }

  function runRollback(extraArgs = []) {
    return execCmdAsync(process.execPath, [ROLLBACK_SCRIPT, ...extraArgs], REPO_ROOT);
  }

  function readNpmLog() {
    if (!fs.existsSync(npmLogFile)) return [];
    return fs
      .readFileSync(npmLogFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  return {
    tmp,
    repo,
    remote,
    serveRoot,
    linkedModules,
    npmLogFile,
    sha1,
    httpSrv,
    writeSummary,
    commitAndPush,
    runDeploy,
    runRollback,
    readNpmLog,
  };
}

test('validateGateSummary rejects stale, diagnostic, identityChanged, and incomplete-project summaries', () => {
  const sha = 'a'.repeat(40);
  const otherSha = 'b'.repeat(40);

  assert.equal(validateGateSummary(makeValidSummary(sha), sha).ok, true);

  // Wrong / stale SHA
  assert.equal(validateGateSummary(makeValidSummary(otherSha), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { verifiedSha: otherSha }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { candidateSha: otherSha }), sha).ok, false);

  // Failed overall / dirty / identityChanged
  assert.equal(validateGateSummary(makeValidSummary(sha, { allRequiredPassed: false }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { dirtyTree: true }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { identityChanged: true }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { partialE2e: true }), sha).ok, false);

  // Diagnostic bypass flags in args or top-level flags
  for (const args of [['--desktop-only'], ['--skip-ci'], ['--grep', 'smoke'], ['--grep=smoke']]) {
    const r = validateGateSummary(makeValidSummary(sha, { args }), sha);
    assert.equal(r.ok, false, `expected diagnostic flag ${args.join(' ')} to fail`);
  }
  assert.equal(validateGateSummary(makeValidSummary(sha, { skipCi: true }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { desktopOnly: true }), sha).ok, false);
  assert.equal(validateGateSummary(makeValidSummary(sha, { grep: 'band2' }), sha).ok, false);

  // Missing one of the 5 required mobile/tablet Chromium projects
  const missingMobile = makeValidSummary(sha);
  missingMobile.results = missingMobile.results.filter((r) => r.coverage?.project !== 'mobile-compact');
  const rMissing = validateGateSummary(missingMobile, sha);
  assert.equal(rMissing.ok, false);
  assert.match(rMissing.errors.join('\n'), /mobile-compact/);

  // Zero passed or non-zero failed/unexpected/flaky in a mobile project
  const zeroPassed = makeValidSummary(sha);
  zeroPassed.results.find((r) => r.coverage?.project === 'tablet-portrait').coverage.passed = 0;
  assert.equal(validateGateSummary(zeroPassed, sha).ok, false);

  const hasFailed = makeValidSummary(sha);
  hasFailed.results.find((r) => r.coverage?.project === 'mobile-portrait').coverage.failed = 1;
  assert.equal(validateGateSummary(hasFailed, sha).ok, false);

  const hasFlaky = makeValidSummary(sha);
  hasFlaky.results.find((r) => r.coverage?.project === 'desktop-chromium').coverage.flaky = 1;
  assert.equal(validateGateSummary(hasFlaky, sha).ok, false);

  // Omitted identityChecks or missing final checkpoint -> fail closed
  const noIdentityChecks = makeValidSummary(sha);
  delete noIdentityChecks.identityChecks;
  assert.equal(validateGateSummary(noIdentityChecks, sha).ok, false);

  const missingFinalIdentity = makeValidSummary(sha, {
    identityChecks: [{ label: 'initial', ok: true, sha, branch: 'main', dirty: false }],
  });
  assert.equal(validateGateSummary(missingFinalIdentity, sha).ok, false);

  // Missing unexpected/flaky or broken total sum -> fail closed
  const missingUnexpected = makeValidSummary(sha);
  delete missingUnexpected.results.find((r) => r.coverage?.project === 'mobile-compact').coverage.unexpected;
  assert.equal(validateGateSummary(missingUnexpected, sha).ok, false);

  const missingFlaky = makeValidSummary(sha);
  delete missingFlaky.results.find((r) => r.coverage?.project === 'mobile-compact').coverage.flaky;
  assert.equal(validateGateSummary(missingFlaky, sha).ok, false);

  const mismatchedTotal = makeValidSummary(sha);
  mismatchedTotal.results.find((r) => r.coverage?.project === 'tablet-landscape').coverage.total = 99;
  assert.equal(validateGateSummary(mismatchedTotal, sha).ok, false);

  // Spoofed optional: true or non-zero exit code on required steps -> fail closed
  const spoofedOptionalCore = makeValidSummary(sha);
  spoofedOptionalCore.results.find((r) => r.id === 'verify').optional = true;
  assert.equal(validateGateSummary(spoofedOptionalCore, sha).ok, false);

  const spoofedOptionalE2e = makeValidSummary(sha);
  spoofedOptionalE2e.results.find((r) => r.coverage?.project === 'desktop-chromium').optional = true;
  assert.equal(validateGateSummary(spoofedOptionalE2e, sha).ok, false);

  const nonZeroCoreCode = makeValidSummary(sha);
  nonZeroCoreCode.results.find((r) => r.id === 'smoke-static').code = 1;
  assert.equal(validateGateSummary(nonZeroCoreCode, sha).ok, false);

  // Missing mandatory device-coverage disclosure
  const noDisclosure = makeValidSummary(sha, {
    coverageDisclosure: {
      ...makeValidSummary(sha).coverageDisclosure,
      physicalMobileDevices: '',
    },
  });
  assert.equal(validateGateSummary(noDisclosure, sha).ok, false);

  const dishonestMobileDisclosure = makeValidSummary(sha, {
    coverageDisclosure: {
      ...makeValidSummary(sha).coverageDisclosure,
      mobileTabletEmulated: 'PASS on mobile devices',
    },
  });
  assert.equal(validateGateSummary(dishonestMobileDisclosure, sha).ok, false);
});

test('deploy CLI rejects missing/malformed --sha, missing --summary, and mutable LATEST paths', async (t) => {
  const f = await createDeployFixture(t);
  const validSummary = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));
  const latestPath = f.writeSummary('LATEST/summary.json', makeValidSummary(f.sha1));

  const badArgSets = [
    [],
    ['--summary', validSummary],
    ['--sha', 'not-a-sha', '--summary', validSummary],
    ['--sha', f.sha1.slice(0, 7), '--summary', validSummary],
    ['--sha', f.sha1],
    ['--sha', f.sha1, '--summary', latestPath],
    ['--sha', f.sha1, '--summary', path.join(f.tmp, 'gate-logs', 'LATEST')],
    ['--sha', f.sha1, '--summary', validSummary, '--unknown-flag'],
    // --link-node-modules must NEVER be allowed against non-loopback production URLs
    [
      '--sha',
      f.sha1,
      '--summary',
      validSummary,
      '--base-url',
      'https://mfc-lab.roleplayingtech.com',
      '--link-node-modules',
      f.linkedModules,
    ],
  ];

  for (const argv of badArgSets) {
    const res = await f.runDeploy(argv);
    assert.equal(res.status, 2, `Expected exit 2 for argv [${argv.join(' ')}], got ${res.status}: ${res.stderr}`);
  }

  // Symlinked summary file and symlinked run directory must be rejected fail-closed
  const symlinkSummary = path.join(f.tmp, 'cur-summary.json');
  fs.symlinkSync(validSummary, symlinkSummary);
  const resSymFile = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    symlinkSummary,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(resSymFile.status, 0);
  assert.match(resSymFile.stderr, /must not be a symlink/);

  const symlinkDir = path.join(f.tmp, 'cur-run');
  fs.symlinkSync(path.dirname(validSummary), symlinkDir);
  const resSymDir = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    path.join(symlinkDir, 'summary.json'),
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(resSymDir.status, 0);
  assert.match(resSymDir.stderr, /must not be a symlink/);

  assert.equal(fs.existsSync(path.join(f.serveRoot, 'current')), false);
});

test('deploy rejects dirty repo, untracked files, HEAD mismatch, and remote origin/main mismatch', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));
  const baseArgs = [
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ];

  // 1. Untracked file in source repo
  const untracked = path.join(f.repo, 'stray-untracked.txt');
  fs.writeFileSync(untracked, 'dirty');
  const resUntracked = await f.runDeploy(baseArgs);
  assert.notEqual(resUntracked.status, 0);
  assert.match(resUntracked.stderr, /Dirty working tree/);
  fs.unlinkSync(untracked);

  // 2. Modified tracked file in source repo
  fs.writeFileSync(path.join(f.repo, 'version.txt'), 'uncommitted-edit\n');
  const resDirty = await f.runDeploy(baseArgs);
  assert.notEqual(resDirty.status, 0);
  assert.match(resDirty.stderr, /Dirty working tree/);
  git(f.repo, 'checkout', '--', 'version.txt');

  // 2b. Hidden git index flag (assume-unchanged) concealing edits
  git(f.repo, 'update-index', '--assume-unchanged', 'version.txt');
  fs.writeFileSync(path.join(f.repo, 'version.txt'), 'hidden-assume-unchanged\n');
  const resAssume = await f.runDeploy(baseArgs);
  assert.notEqual(resAssume.status, 0);
  assert.match(resAssume.stderr, /assume-unchanged/);
  git(f.repo, 'update-index', '--no-assume-unchanged', 'version.txt');
  git(f.repo, 'checkout', '--', 'version.txt');

  // 3. Unpushed local commit: HEAD matches sha2, summary matches sha2, but origin/main is still sha1!
  const sha2 = f.commitAndPush('unpushed-v2', { push: false });
  const summary2 = f.writeSummary('run-2/summary.json', makeValidSummary(sha2));
  const resRemoteMismatch = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(resRemoteMismatch.status, 0);
  assert.match(resRemoteMismatch.stderr, /Freshly fetched origin\/main .* does not match requested --sha/);

  // 4. HEAD mismatch: requesting sha1 while repo HEAD is on sha2
  const resHeadMismatch = await f.runDeploy(baseArgs);
  assert.notEqual(resHeadMismatch.status, 0);
  assert.match(resHeadMismatch.stderr, /HEAD .* does not match requested --sha/);

  assert.equal(fs.existsSync(path.join(f.serveRoot, 'current')), false);
});

test('clean happy-path deploy builds in isolated worktree, writes non-secret release-info.json, verifies live HTTP/CSP/worker/404, and prunes old releases', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));

  // First clean deploy (uses default `npm ci` inside isolated worktree)
  const res1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--keep-releases',
    '2',
  ]);
  assert.equal(res1.status, 0, res1.stdout + res1.stderr);
  const out1 = JSON.parse(res1.stdout);
  assert.equal(out1.status, 'ok');
  assert.equal(out1.sha, f.sha1);
  assert.equal(out1.installMode, 'npm-ci');
  assert.equal(out1.verification.ok, true);
  assert.equal(
    out1.verification.checked.some((c) => c.path === '/favicon.svg' && c.status === 200),
    true,
    'expected /favicon.svg probe when favicon.svg is present'
  );
  assert.equal(fs.existsSync(path.join(f.serveRoot, '.deploy-lock')), false, '.deploy-lock must be released');

  // Confirm npm ci, build, and smoke:static ran strictly inside isolated temp worktree (NEVER f.repo!)
  const npmCalls = f.readNpmLog();
  assert.equal(npmCalls.length, 3);
  assert.deepEqual(
    npmCalls.map((c) => c.argv.join(' ')),
    ['ci --no-audit --no-fund', 'run build', 'run smoke:static']
  );
  for (const call of npmCalls) {
    assert.notEqual(path.resolve(call.cwd), fs.realpathSync(f.repo));
    assert.equal(path.resolve(call.cwd).startsWith(fs.realpathSync(f.repo) + path.sep), false);
    assert.equal(fs.existsSync(call.cwd), false, 'temporary worktree must be cleaned up after deploy');
  }
  assert.equal(fs.existsSync(path.join(f.repo, 'dist')), false, 'source repo must never have dist/ written');

  // Verify release-info.json has zero host paths/secrets and exact identity
  const rel1Dir = fs.realpathSync(path.join(f.serveRoot, 'current'));
  const rel1Info = JSON.parse(fs.readFileSync(path.join(rel1Dir, 'release-info.json'), 'utf8'));
  assert.deepEqual(Object.keys(rel1Info).sort(), [
    'deployedAtUtc',
    'gateRunId',
    'releaseId',
    'schema',
    'sha',
    'shortSha',
  ]);
  assert.equal(rel1Info.sha, f.sha1);
  assert.equal(rel1Info.shortSha, f.sha1.slice(0, 7));
  assert.equal(rel1Info.releaseId, out1.releaseId);
  assert.equal(rel1Info.gateRunId, '2026-12-20T16-00-00-000Z');
  assert.equal(JSON.stringify(rel1Info).includes(f.tmp), false, 'release-info.json must not leak host paths');

  // Verify zero .map or _headers in staged release, and .gz created for >1024 B JS/worker assets
  const rel1Assets = fs.readdirSync(path.join(rel1Dir, 'assets'));
  assert.equal(rel1Assets.some((x) => x.endsWith('.map')), false);
  assert.equal(fs.existsSync(path.join(rel1Dir, '_headers')), false);
  assert.equal(rel1Assets.some((x) => x.endsWith('.js.gz')), true);
  assert.equal(rel1Assets.some((x) => x.includes('simulation.worker-') && x.endsWith('.js.gz')), true);

  // Deploy release 2 & release 3 using --link-node-modules (offline fixture mode) and verify retention
  const sha2 = f.commitAndPush('release-v2');
  const summary2 = f.writeSummary('run-2/summary.json', makeValidSummary(sha2, { stamp: '2026-12-20T16-05-00-000Z' }));
  const res2 = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--keep-releases',
    '2',
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(res2.status, 0, res2.stdout + res2.stderr);
  const out2 = JSON.parse(res2.stdout);
  assert.equal(out2.installMode, 'linked-node-modules');
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out1.releaseId);

  const sha3 = f.commitAndPush('release-v3');
  const summary3 = f.writeSummary('run-3/summary.json', makeValidSummary(sha3, { stamp: '2026-12-20T16-10-00-000Z' }));
  const res3 = await f.runDeploy([
    '--sha',
    sha3,
    '--summary',
    summary3,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--keep-releases',
    '2',
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(res3.status, 0, res3.stdout + res3.stderr);
  const out3 = JSON.parse(res3.stdout);
  assert.equal(out3.prunedReleases.includes(out1.releaseId), true, 'oldest release beyond keepReleases=2 should be pruned');
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out3.releaseId);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out2.releaseId);
});

test('failed post-deploy verification triggers automatic atomic rollback to verified prior release and exits non-zero', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));

  // Release 1 deploys cleanly
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stderr);
  const out1 = JSON.parse(r1.stdout);

  // Case A: Persistent server fault (broken worker + exposed .map + weak CSP stays active during rollback!)
  // Auto-rollback restores current -> release 1, AND rollbackVerified MUST be false (never fails open!)
  const sha2 = f.commitAndPush('release-v2-bad-live-headers');
  const summary2 = f.writeSummary('run-2/summary.json', makeValidSummary(sha2, { stamp: '2026-12-20T16-12-00-000Z' }));

  f.httpSrv.faults.corruptCsp = true;
  f.httpSrv.faults.exposeSourceMap = true;
  f.httpSrv.faults.breakWorker = true;

  const r2 = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);

  assert.notEqual(r2.status, 0, 'failed post-deploy verification must return non-zero');
  const out2 = JSON.parse(r2.stdout);
  assert.equal(out2.status, 'failed');
  assert.equal(out2.rolledBack, true);
  assert.equal(out2.restoredReleaseId, out1.releaseId);
  assert.equal(
    out2.rollbackVerified,
    false,
    'rollbackVerified must be false when CSP/sourceMap/worker faults persist on live server'
  );
  assert.ok(out2.rollbackVerification.failures.length >= 3);

  // Active symlink MUST be back on release 1, and deploy-history.log records ROLLBACK_AUTO
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out1.releaseId);
  const logText = fs.readFileSync(path.join(f.serveRoot, 'logs', 'deploy-history.log'), 'utf8');
  assert.match(logText, /ROLLBACK_AUTO/);

  // Case B: Release-specific failure (only release 2's manifest SHA is corrupted; restoring release 1 is fully healthy!)
  f.httpSrv.faults.corruptCsp = false;
  f.httpSrv.faults.exposeSourceMap = false;
  f.httpSrv.faults.breakWorker = false;
  f.httpSrv.faults.wrongManifestShaOnlyForSha = sha2;

  const r2RelSpecific = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.notEqual(r2RelSpecific.status, 0);
  const outRelSpecific = JSON.parse(r2RelSpecific.stdout);
  assert.equal(outRelSpecific.rolledBack, true);
  assert.equal(outRelSpecific.restoredReleaseId, out1.releaseId);
  assert.equal(
    outRelSpecific.rollbackVerified,
    true,
    'rollbackVerified must be true once clean release 1 is restored and passes full HTTP verification'
  );
  assert.equal(outRelSpecific.rollbackVerification.ok, true);

  // Case C: --no-auto-rollback followed by explicit mfc-lab-rollback --to previous
  f.httpSrv.faults.wrongManifestShaOnlyForSha = null;
  f.httpSrv.faults.wrongManifestSha = 'f'.repeat(40);

  const r2NoAuto = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
    '--no-auto-rollback',
  ]);
  assert.notEqual(r2NoAuto.status, 0);
  const outNoAuto = JSON.parse(r2NoAuto.stdout);
  assert.equal(outNoAuto.rolledBack, false);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), outNoAuto.releaseId);

  // Clear fault and explicitly roll back via scripts/mfc-lab-rollback.mjs --to previous --base-url ...
  f.httpSrv.faults.wrongManifestSha = null;
  const rb = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    f.sha1,
  ]);
  assert.equal(rb.status, 0, rb.stdout + rb.stderr);
  const rbOut = JSON.parse(rb.stdout);
  assert.equal(rbOut.status, 'ok');
  assert.equal(rbOut.releaseId, out1.releaseId);
  assert.equal(rbOut.verification.ok, true);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out1.releaseId);
});

test('mfc-lab-rollback validates targets strictly and supports both manifest and legacy releases', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stderr);
  const out1 = JSON.parse(r1.stdout);

  // Missing --to, unsafe path-traversal targets, and mutually exclusive --skip-http-verify + --base-url -> exit 2
  for (const badArgs of [
    ['--serve-root', f.serveRoot],
    ['--to', '../escape', '--serve-root', f.serveRoot],
    ['--to', 'foo/bar', '--serve-root', f.serveRoot],
    ['--to', 'previous', '--serve-root', f.serveRoot, '--expected-sha', 'short'],
    ['--to', 'previous', '--serve-root', f.serveRoot, '--skip-http-verify', '--base-url', f.httpSrv.baseUrl],
  ]) {
    const res = await f.runRollback(badArgs);
    assert.equal(res.status, 2, `Expected exit 2 for [${badArgs.join(' ')}], got ${res.status}`);
  }

  // Standalone rollback MUST default --base-url to production URL (never silently null!)
  const defaultRollbackOpts = parseRollbackArgs(['--to', 'previous']);
  assert.equal(defaultRollbackOpts.baseUrl, ROLLBACK_DEFAULT_BASE_URL);
  assert.equal(defaultRollbackOpts.skipHttpVerify, false);
  const skippedRollbackOpts = parseRollbackArgs(['--to', 'previous', '--skip-http-verify']);
  assert.equal(skippedRollbackOpts.baseUrl, null);
  assert.equal(skippedRollbackOpts.skipHttpVerify, true);

  // No previous release yet -> exit 1
  const noPrev = await f.runRollback(['--to', 'previous', '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(noPrev.status, 0);
  assert.match(noPrev.stderr, /No previous release symlink/);

  // Rolling back to currently active release -> rejected no-op
  const noop = await f.runRollback(['--to', out1.releaseId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(noop.status, 0);
  assert.match(noop.stderr, /already the active current release/);

  // Non-existent release ID -> exit 1
  const missing = await f.runRollback(['--to', '20260101T000000Z-deadbee', '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(missing.status, 0);

  // Target missing index.html -> exit 1
  const brokenNoIndex = path.join(f.serveRoot, 'releases', '20261214T000000Z-noindex');
  fs.mkdirSync(brokenNoIndex, { recursive: true });
  const rNoIndex = await f.runRollback(['--to', '20261214T000000Z-noindex', '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rNoIndex.status, 0);
  assert.match(rNoIndex.stderr, /missing index\.html/);

  // HTML-only target (zero JS/worker assets) -> REJECTED fail-closed (#48 Defect 3)!
  const htmlOnlyId = '20261214T000000Z-htmlonly';
  const htmlOnlyDir = path.join(f.serveRoot, 'releases', htmlOnlyId);
  fs.mkdirSync(htmlOnlyDir, { recursive: true });
  fs.writeFileSync(path.join(htmlOnlyDir, 'index.html'), '<!doctype html><html><body>only html</body></html>');
  assert.equal(validateKnownGoodReleaseDir(f.serveRoot, htmlOnlyDir), null);
  const rHtmlOnly = await f.runRollback(['--to', htmlOnlyId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rHtmlOnly.status, 0);
  assert.match(rHtmlOnly.stderr, /references no app script\/style assets/);

  // Target with index.html + entry JS but NO worker JS -> REJECTED fail-closed (#48 Defect 3)!
  const noWorkerId = '20261214T000000Z-noworker';
  const noWorkerDir = path.join(f.serveRoot, 'releases', noWorkerId);
  fs.mkdirSync(path.join(noWorkerDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(noWorkerDir, 'index.html'),
    '<!doctype html><html><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(noWorkerDir, 'assets', 'index-12345678.js'), 'console.log("no worker");');
  assert.equal(validateKnownGoodReleaseDir(f.serveRoot, noWorkerDir), null);
  const rNoWorker = await f.runRollback(['--to', noWorkerId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rNoWorker.status, 0);
  assert.match(rNoWorker.stderr, /missing hashed Web Worker JS asset/);

  // Target with index.html referencing missing entry JS file -> REJECTED fail-closed!
  const missingRefId = '20261214T000000Z-missingref';
  const missingRefDir = path.join(f.serveRoot, 'releases', missingRefId);
  fs.mkdirSync(path.join(missingRefDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(missingRefDir, 'index.html'),
    '<!doctype html><html><script type="module" src="/assets/index-missing1.js"></script></html>'
  );
  fs.writeFileSync(path.join(missingRefDir, 'assets', 'simulation.worker-12345678.js'), 'self.onmessage=()=>{};');
  const rMissingRef = await f.runRollback(['--to', missingRefId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rMissingRef.status, 0);
  assert.match(rMissingRef.stderr, /referenced asset is missing/);

  // Target containing symlink inside release tree -> REJECTED fail-closed!
  const symlinkRelId = '20261214T000000Z-symlinkrel';
  const symlinkRelDir = path.join(f.serveRoot, 'releases', symlinkRelId);
  fs.mkdirSync(path.join(symlinkRelDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(symlinkRelDir, 'index.html'),
    '<!doctype html><html><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(symlinkRelDir, 'assets', 'index-12345678.js'), 'console.log(1);');
  fs.writeFileSync(path.join(symlinkRelDir, 'assets', 'simulation.worker-12345678.js'), 'self.onmessage=()=>{};');
  fs.symlinkSync(path.join(symlinkRelDir, 'index.html'), path.join(symlinkRelDir, 'sneaky-link.html'));
  assert.equal(validateKnownGoodReleaseDir(f.serveRoot, symlinkRelDir), null);
  const rSymlink = await f.runRollback(['--to', symlinkRelId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rSymlink.status, 0);
  assert.match(rSymlink.stderr, /Symbolic link inside release directory is forbidden/);

  // Target with broken docs/index.html referencing missing relative ./favicon.svg -> REJECTED fail-closed!
  const brokenDocsId = '20261214T000000Z-brokendocs';
  const brokenDocsDir = path.join(f.serveRoot, 'releases', brokenDocsId);
  fs.mkdirSync(path.join(brokenDocsDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(brokenDocsDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(brokenDocsDir, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(
    path.join(brokenDocsDir, 'index.html'),
    '<!doctype html><html><link rel="icon" href="/favicon.svg"><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(
    path.join(brokenDocsDir, 'docs', 'index.html'),
    '<!doctype html><html><link rel="icon" href="./favicon.svg"><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(brokenDocsDir, 'assets', 'index-12345678.js'), 'console.log(1);');
  fs.writeFileSync(path.join(brokenDocsDir, 'assets', 'simulation.worker-12345678.js'), 'self.onmessage=()=>{};');
  assert.equal(validateKnownGoodReleaseDir(f.serveRoot, brokenDocsDir), null);
  const rBrokenDocs = await f.runRollback(['--to', brokenDocsId, '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rBrokenDocs.status, 0);
  assert.match(rBrokenDocs.stderr, /docs\/index\.html referenced asset is missing/);

  // Target with corrupt release-info.json -> exit 1
  const brokenManifest = path.join(f.serveRoot, 'releases', '20261214T000001Z-badjson');
  fs.mkdirSync(path.join(brokenManifest, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(brokenManifest, 'index.html'),
    '<!doctype html><html><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(brokenManifest, 'assets', 'index-12345678.js'), 'console.log(1);');
  fs.writeFileSync(path.join(brokenManifest, 'assets', 'simulation.worker-12345678.js'), 'self.onmessage=()=>{};');
  fs.writeFileSync(path.join(brokenManifest, 'release-info.json'), '{not-valid-json');
  const rBadJson = await f.runRollback(['--to', '20261214T000001Z-badjson', '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rBadJson.status, 0);
  assert.match(rBadJson.stderr, /corrupt release-info\.json/);

  // Target with leaked .map file -> exit 1
  const leakedMap = path.join(f.serveRoot, 'releases', '20261214T000002Z-leakedm');
  fs.mkdirSync(path.join(leakedMap, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(leakedMap, 'index.html'),
    '<!doctype html><html><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(leakedMap, 'assets', 'index-12345678.js'), 'console.log(1);');
  fs.writeFileSync(path.join(leakedMap, 'assets', 'simulation.worker-12345678.js'), 'self.onmessage=()=>{};');
  fs.writeFileSync(path.join(leakedMap, 'assets', 'index-12345678.js.map'), '{}');
  const rLeaked = await f.runRollback(['--to', '20261214T000002Z-leakedm', '--serve-root', f.serveRoot, '--base-url', f.httpSrv.baseUrl]);
  assert.notEqual(rLeaked.status, 0);
  assert.match(rLeaked.stderr, /forbidden files/);

  // Valid genuine legacy pre-#48 release (complete index.html + entry JS + CSS + worker JS, no release-info.json) -> succeeds!
  const legacyId = '20261214T141710Z-cb07a59';
  const legacyDir = path.join(f.serveRoot, 'releases', legacyId);
  fs.mkdirSync(path.join(legacyDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(legacyDir, 'index.html'),
    '<!doctype html><html><link rel="stylesheet" href="/assets/index-12345678.css"><script type="module" src="/assets/index-12345678.js"></script></html>'
  );
  fs.writeFileSync(path.join(legacyDir, 'assets', 'index-12345678.css'), 'body{margin:0}');
  fs.writeFileSync(
    path.join(legacyDir, 'assets', 'index-12345678.js'),
    'export const w="simulation.worker-12345678.js";'
  );
  fs.writeFileSync(
    path.join(legacyDir, 'assets', 'simulation.worker-12345678.js'),
    'self.onmessage = () => {};'
  );

  const rLegacy = await f.runRollback([
    '--to',
    legacyId,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.equal(rLegacy.status, 0, rLegacy.stdout + rLegacy.stderr);
  const legacyOut = JSON.parse(rLegacy.stdout);
  assert.equal(legacyOut.releaseId, legacyId);
  assert.equal(legacyOut.sha, null);
  assert.equal(legacyOut.liveVerificationSkipped, false);
  assert.equal(legacyOut.verification.ok, true);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), legacyId);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out1.releaseId);

  // Rolling back to legacy release fails if --expected-sha is requested (no release-info.json)
  const rBack = await f.runRollback(['--to', 'previous', '--serve-root', f.serveRoot, '--skip-http-verify']);
  assert.equal(rBack.status, 0);
  const backOut = JSON.parse(rBack.stdout);
  assert.equal(backOut.liveVerificationSkipped, true);

  const rLegacyWithSha = await f.runRollback([
    '--to',
    legacyId,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    f.sha1,
  ]);
  assert.notEqual(rLegacyWithSha.status, 0);
  assert.match(rLegacyWithSha.stderr, /no release-info\.json/);

  // Post-rollback HTTP verification failure returns non-zero (CSP & favicon checks)
  f.httpSrv.faults.corruptCsp = true;
  const rHttpFail = await f.runRollback([
    '--to',
    legacyId,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(rHttpFail.status, 0);
  assert.match(rHttpFail.stderr, /Post-rollback HTTP verification failed/);
  f.httpSrv.faults.corruptCsp = false;
});

test('deploy blocks pre-swap remote TOCTOU advance and both deploy/rollback enforce exclusive .deploy-lock', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));

  // 1. Held .deploy-lock blocks both deploy and rollback fail-closed
  const lockDir = path.join(f.serveRoot, '.deploy-lock');
  fs.mkdirSync(lockDir, { recursive: true });
  const lockedDeploy = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.notEqual(lockedDeploy.status, 0);
  assert.match(lockedDeploy.stderr, /exclusive serve-root lock/);

  const lockedRollback = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(lockedRollback.status, 0);
  assert.match(lockedRollback.stderr, /exclusive serve-root lock/);
  fs.rmSync(lockDir, { recursive: true, force: true });

  // 2. Concurrent push to origin/main DURING build triggers pre-swap TOCTOU rejection (current untouched, lock released!)
  const otherClone = path.join(f.tmp, 'other-clone');
  git(f.tmp, 'clone', '-b', 'main', f.remote, otherClone);
  git(otherClone, 'config', 'user.name', 'Other Author');
  git(otherClone, 'config', 'user.email', 'other@example.invalid');

  const resToctou = await f.runDeploy(
    [
      '--sha',
      f.sha1,
      '--summary',
      summary1,
      '--repo',
      f.repo,
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
      '--link-node-modules',
      f.linkedModules,
    ],
    { MFC_DEPLOY_ADVANCE_REMOTE_DIR: otherClone }
  );
  assert.notEqual(resToctou.status, 0);
  assert.match(resToctou.stderr, /Freshly fetched origin\/main .* does not match requested --sha/);
  assert.equal(fs.existsSync(path.join(f.serveRoot, 'current')), false);
  assert.equal(fs.existsSync(lockDir), false, '.deploy-lock must be released after TOCTOU failure');
});

test('#48 Defect 1: verifyServedDeployment and verifyPostRollbackHttp reject HTTP 200 null, primitives, arrays, and schema-invalid /release-info.json', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stderr);

  const relDir = fs.realpathSync(path.join(f.serveRoot, 'current'));
  const expectedManifest = JSON.parse(fs.readFileSync(path.join(relDir, 'release-info.json'), 'utf8'));
  const indexHtml = fs.readFileSync(path.join(relDir, 'index.html'), 'utf8');
  const headersPolicy = {
    globalHeaders: { ...CANONICAL_GLOBAL_HEADERS },
    assetCacheControl: CANONICAL_ASSET_CACHE_CONTROL,
  };

  // Direct validateReleaseManifest unit checks
  assert.equal(expectedManifest.schema, RELEASE_INFO_SCHEMA);
  assert.equal(validateReleaseManifest(expectedManifest, expectedManifest).ok, true);
  for (const bad of [
    null,
    false,
    0,
    '',
    'string',
    [],
    {},
    { ...expectedManifest, schema: 'wrong-schema' },
    { ...expectedManifest, deployedAtUtc: 'not-a-timestamp' },
    { ...expectedManifest, shortSha: '0000000' },
    { ...expectedManifest, gateRunId: '' },
  ]) {
    assert.equal(validateReleaseManifest(bad, expectedManifest).ok, false);
    assert.equal(validateReleaseManifest(bad, null).ok, false);
  }

  // Loopback HTTP 200 fault injection: literal `null`, primitives, arrays, empty object, bad schema
  const malformedPayloads = [
    'null',
    'false',
    '0',
    '""',
    '[]',
    '{}',
    JSON.stringify({ ...expectedManifest, schema: 'tampered-v0' }),
    JSON.stringify({ ...expectedManifest, shortSha: 'deadbee' }),
    JSON.stringify({ ...expectedManifest, deployedAtUtc: '2026-99-99' }),
    JSON.stringify({ ...expectedManifest, gateRunId: '' }),
  ];

  for (const body of malformedPayloads) {
    f.httpSrv.faults.rawManifestBody = body;

    // Must fail WITH expectedManifest AND WITHOUT expectedManifest (requireManifest: true)
    const depCheckWithExpected = await verifyServedDeployment({
      baseUrl: f.httpSrv.baseUrl,
      releaseDir: relDir,
      expectedManifest,
      headersPolicy,
      requireManifest: true,
      requireWorker: true,
    });
    assert.equal(
      depCheckWithExpected.ok,
      false,
      `verifyServedDeployment accepted malformed /release-info.json body=${body}`
    );
    assert.ok(depCheckWithExpected.failures.length > 0);

    const depCheckWithoutExpected = await verifyServedDeployment({
      baseUrl: f.httpSrv.baseUrl,
      releaseDir: relDir,
      expectedManifest: null,
      headersPolicy,
      requireManifest: true,
      requireWorker: true,
    });
    assert.equal(
      depCheckWithoutExpected.ok,
      false,
      `verifyServedDeployment (expectedManifest=null) accepted malformed body=${body}`
    );

    const rbCheck = await verifyPostRollbackHttp({
      baseUrl: f.httpSrv.baseUrl,
      targetReal: relDir,
      manifest: expectedManifest,
      indexHtml,
    });
    assert.equal(
      rbCheck.ok,
      false,
      `verifyPostRollbackHttp accepted malformed /release-info.json body=${body}`
    );
    assert.ok(rbCheck.failures.length > 0);
  }
  f.httpSrv.faults.rawManifestBody = null;
});

test('#48 Defect 2: preflight rejects EISDIR audit log before symlink swap, and post-swap log/verifier exceptions trigger deterministic auto-rollback without masking', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stderr);
  const out1 = JSON.parse(r1.stdout);

  const sha2 = f.commitAndPush('release-v2-post-swap-safety');
  const summary2 = f.writeSummary('run-2/summary.json', makeValidSummary(sha2, { stamp: '2026-12-20T17-00-00-000Z' }));

  // Case A: Audit log path is a directory (EISDIR) -> preflight rejects BOTH deploy & rollback BEFORE symlink swap!
  const logFile = path.join(f.serveRoot, 'logs', 'deploy-history.log');
  const savedLog = fs.readFileSync(logFile, 'utf8');
  fs.unlinkSync(logFile);
  fs.mkdirSync(logFile);

  const resPreflightDeploy = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.notEqual(resPreflightDeploy.status, 0);
  assert.match(resPreflightDeploy.stderr, /Deploy audit log path must be a regular file/);
  assert.equal(
    path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))),
    out1.releaseId,
    'current symlink must stay untouched when log preflight fails'
  );

  // Also deploy a second release cleanly first so we can test rollback preflight EISDIR on `previous`
  fs.rmSync(logFile, { recursive: true, force: true });
  fs.writeFileSync(logFile, savedLog);

  const r2Clean = await f.runDeploy([
    '--sha',
    sha2,
    '--summary',
    summary2,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r2Clean.status, 0, r2Clean.stderr);
  const out2 = JSON.parse(r2Clean.stdout);

  // Set audit log to directory before standalone rollback -> MUST fail BEFORE switching `current`!
  const savedLog2 = fs.readFileSync(logFile, 'utf8');
  fs.unlinkSync(logFile);
  fs.mkdirSync(logFile);
  const resPreflightRollback = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.notEqual(resPreflightRollback.status, 0);
  assert.match(resPreflightRollback.stderr, /Rollback audit log path must be a regular file/);
  assert.equal(
    path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))),
    out2.releaseId,
    'standalone rollback must NOT mutate current symlink when audit log preflight fails'
  );

  // Restore regular audit log
  fs.rmSync(logFile, { recursive: true, force: true });
  fs.writeFileSync(logFile, savedLog2);

  // Case B: Direct post-swap audit-log throw AFTER symlink swap in deployRelease -> auto-rollback restores current
  // AND STILL runs post-rollback HTTP verification even if rollback log write also fails!
  const sha3 = f.commitAndPush('release-v3-post-swap-log-throw');
  const summary3 = f.writeSummary('run-3/summary.json', makeValidSummary(sha3, { stamp: '2026-12-20T17-05-00-000Z' }));
  const origPath = process.env.PATH;
  process.env.PATH = `${path.join(f.tmp, 'bin')}${path.delimiter}${origPath}`;
  try {
    const opts3 = parseDeployArgs([
      '--sha',
      sha3,
      '--summary',
      summary3,
      '--repo',
      f.repo,
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
      '--link-node-modules',
      f.linkedModules,
    ]);

    let caughtLogThrow = null;
    try {
      await deployRelease(opts3, {
        appendLog() {
          throw new Error('EISDIR: injected post-swap audit log failure');
        },
      });
    } catch (err) {
      caughtLogThrow = err;
    }
    assert.ok(caughtLogThrow, 'deployRelease must reject on post-swap audit log failure');
    assert.ok(caughtLogThrow.deployResult, 'deployRelease must attach structured deployResult');
    assert.equal(caughtLogThrow.deployResult.phase, 'post-swap-audit-log');
    assert.match(caughtLogThrow.deployResult.deployLogError, /EISDIR/);
    assert.equal(caughtLogThrow.deployResult.rolledBack, true);
    assert.equal(caughtLogThrow.deployResult.restoredReleaseId, out2.releaseId);
    assert.match(caughtLogThrow.deployResult.rollbackLogError, /EISDIR/);
    assert.equal(
      caughtLogThrow.deployResult.rollbackVerified,
      true,
      'post-rollback HTTP verification must STILL run and pass even when rollback audit log write fails'
    );
    assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out2.releaseId);
    assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out1.releaseId);

    // Case C: Unexpected verifier exception AFTER symlink swap -> auto-rollback restores current cleanly!
    let caughtVerifyThrow = null;
    try {
      await deployRelease(opts3, {
        async verifyDeployment() {
          throw new Error('Unexpected internal verifier crash');
        },
      });
    } catch (err) {
      caughtVerifyThrow = err;
    }
    assert.ok(caughtVerifyThrow);
    assert.ok(caughtVerifyThrow.deployResult);
    assert.equal(caughtVerifyThrow.deployResult.phase, 'post-swap-exception');
    assert.match(caughtVerifyThrow.message, /Unexpected internal verifier crash/);
    assert.equal(caughtVerifyThrow.deployResult.rolledBack, true);
    assert.equal(caughtVerifyThrow.deployResult.restoredReleaseId, out2.releaseId);
    assert.equal(caughtVerifyThrow.deployResult.rollbackVerified, true);
    assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out2.releaseId);

    // Case D: Post-swap audit log throw inside executeRollback -> structured rollbackResult with swapped=true, logError, and live HTTP verification
    const rbOpts = parseRollbackArgs([
      '--to',
      'previous',
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
    ]);
    let caughtRbThrow = null;
    try {
      await executeRollback(rbOpts, {
        appendLog() {
          throw new Error('EIO: injected post-swap rollback log error');
        },
      });
    } catch (err) {
      caughtRbThrow = err;
    }
    assert.ok(caughtRbThrow);
    assert.ok(caughtRbThrow.rollbackResult);
    assert.equal(caughtRbThrow.rollbackResult.status, 'failed');
    assert.equal(caughtRbThrow.rollbackResult.swapped, true);
    assert.match(caughtRbThrow.rollbackResult.logError, /EIO/);
    assert.equal(caughtRbThrow.rollbackResult.verification.ok, true);
  } finally {
    process.env.PATH = origPath;
  }
});

test('#48 Defect 4: isolated build worktree mutation during npm ci, build, or smoke:static is rejected before packaging', async (t) => {
  const f = await createDeployFixture(t);
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1));

  for (const [label, envKey, expectedPhase] of [
    ['npm ci tracked mutation', 'MFC_DEPLOY_MUTATE_ON_CI', 'isolated worktree after install'],
    ['build tracked mutation', 'MFC_DEPLOY_MUTATE_ON_BUILD', 'isolated worktree after build'],
    ['smoke:static tracked mutation', 'MFC_DEPLOY_MUTATE_ON_SMOKE', 'isolated worktree after smoke:static'],
  ]) {
    const res = await f.runDeploy(
      [
        '--sha',
        f.sha1,
        '--summary',
        summary1,
        '--repo',
        f.repo,
        '--serve-root',
        f.serveRoot,
        '--base-url',
        f.httpSrv.baseUrl,
      ],
      { [envKey]: '1' }
    );
    assert.notEqual(res.status, 0, `${label} must fail closed`);
    assert.match(res.stderr, new RegExp(expectedPhase), `${label}: ${res.stderr}`);
    assert.equal(
      fs.existsSync(path.join(f.serveRoot, 'current')),
      false,
      `${label} must not swap current symlink`
    );
    assert.equal(
      fs.existsSync(path.join(f.serveRoot, '.deploy-lock')),
      false,
      `${label} must release .deploy-lock`
    );
  }
});

test('#48 + #55 full disposable drill: deploy legacy v1 -> deploy /docs/ v2 -> forced-failure v3 auto-rollback -> standalone rollback drill v2<->v1', async (t) => {
  const f = await createDeployFixture(t);

  // 1. Deploy v1 WITHOUT /docs/ (simulates existing 552abb5 release)
  const summary1 = f.writeSummary('run-1/summary.json', makeValidSummary(f.sha1, { stamp: '2026-12-20T18-00-00-000Z' }));
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  const out1 = JSON.parse(r1.stdout);

  // 2. Deploy v2 WITH static /docs/index.html, /robots.txt, /sitemap.xml
  const sha2 = f.commitAndPush('release-v2-with-docs');
  const summary2 = f.writeSummary('run-2/summary.json', makeValidSummary(sha2, { stamp: '2026-12-20T18-05-00-000Z' }));
  const r2 = await f.runDeploy(
    [
      '--sha',
      sha2,
      '--summary',
      summary2,
      '--repo',
      f.repo,
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
      '--link-node-modules',
      f.linkedModules,
    ],
    { MFC_DEPLOY_EMIT_DOCS: '1' }
  );
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  const out2 = JSON.parse(r2.stdout);
  assert.equal(out2.verification.ok, true);
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/docs' && c.status === 301),
    true,
    'expected /docs 301 redirect verification'
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/docs/' && c.status === 200),
    true,
    'expected /docs/ 200 HTML verification'
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/docs/nonexistent-doc-404-check' && c.status === 404),
    true,
    'expected unknown /docs/ subroute 404 verification'
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/robots.txt' && c.status === 200),
    true
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/sitemap.xml' && c.status === 200),
    true
  );

  // Verify release-v2 directory also passes inspectKnownGoodReleaseDir & validateRollbackTarget
  const v2Dir = fs.realpathSync(path.join(f.serveRoot, 'current'));
  assert.equal(inspectKnownGoodReleaseDir(f.serveRoot, v2Dir).ok, true);
  assert.equal(validateRollbackTarget(f.serveRoot, out2.releaseId, sha2).releaseId, out2.releaseId);

  // 3. Deploy v3 with release-specific manifest fault -> auto-rollback restores v2 & re-verifies /docs/!
  const sha3 = f.commitAndPush('release-v3-forced-failure');
  const summary3 = f.writeSummary('run-3/summary.json', makeValidSummary(sha3, { stamp: '2026-12-20T18-10-00-000Z' }));
  f.httpSrv.faults.wrongManifestShaOnlyForSha = sha3;
  const r3 = await f.runDeploy(
    [
      '--sha',
      sha3,
      '--summary',
      summary3,
      '--repo',
      f.repo,
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
      '--link-node-modules',
      f.linkedModules,
    ],
    { MFC_DEPLOY_EMIT_DOCS: '1' }
  );
  f.httpSrv.faults.wrongManifestShaOnlyForSha = null;
  assert.notEqual(r3.status, 0);
  const out3 = JSON.parse(r3.stdout);
  assert.equal(out3.rolledBack, true);
  assert.equal(out3.restoredReleaseId, out2.releaseId);
  assert.equal(out3.rollbackVerified, true);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out2.releaseId);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out1.releaseId);

  // 4. Standalone rollback drill: v2 (with /docs/) -> v1 (no /docs/) -> back to v2 (with /docs/)
  const rbToV1 = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    f.sha1,
  ]);
  assert.equal(rbToV1.status, 0, rbToV1.stdout + rbToV1.stderr);
  const rbV1Out = JSON.parse(rbToV1.stdout);
  assert.equal(rbV1Out.releaseId, out1.releaseId);
  assert.equal(rbV1Out.verification.ok, true);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out1.releaseId);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out2.releaseId);

  const rbBackToV2 = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    sha2,
  ]);
  assert.equal(rbBackToV2.status, 0, rbBackToV2.stdout + rbBackToV2.stderr);
  const rbV2Out = JSON.parse(rbBackToV2.stdout);
  assert.equal(rbV2Out.releaseId, out2.releaseId);
  assert.equal(rbV2Out.verification.ok, true);
  assert.equal(
    rbV2Out.verification.checked.some((c) => c.path === '/docs/' && c.status === 200),
    true
  );
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out2.releaseId);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'previous'))), out1.releaseId);

  // 5. Rolling back away from a corrupted active release must NOT point `previous` to the broken dir
  const corruptActiveId = '20261220T181500Z-corrupt';
  const corruptActiveDir = path.join(f.serveRoot, 'releases', corruptActiveId);
  fs.mkdirSync(corruptActiveDir, { recursive: true });
  fs.writeFileSync(path.join(corruptActiveDir, 'index.html'), '<!doctype html><html>broken</html>');
  fs.rmSync(path.join(f.serveRoot, 'current'), { force: true });
  fs.symlinkSync(corruptActiveDir, path.join(f.serveRoot, 'current'));

  const rbFromCorrupt = await f.runRollback([
    '--to',
    out2.releaseId,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
  ]);
  assert.equal(rbFromCorrupt.status, 0, rbFromCorrupt.stdout + rbFromCorrupt.stderr);
  const rbCorruptOut = JSON.parse(rbFromCorrupt.stdout);
  assert.equal(rbCorruptOut.previousUpdated, false);
  assert.equal(path.basename(fs.realpathSync(path.join(f.serveRoot, 'current'))), out2.releaseId);
});

test('multi-entry Vite main-*.js + vendor-react-*.js + docs/index.html selects main-*.js ahead of vendor-react-*.js across deploy and rollback', async (t) => {
  const f = await createDeployFixture(t);

  // 1. Deploy legacy single-entry index-*.js release without /docs/
  const summary1 = f.writeSummary('run-legacy/summary.json', makeValidSummary(f.sha1, { stamp: '2026-12-21T02-55-00-000Z' }));
  const r1 = await f.runDeploy([
    '--sha',
    f.sha1,
    '--summary',
    summary1,
    '--repo',
    f.repo,
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--link-node-modules',
    f.linkedModules,
  ]);
  assert.equal(r1.status, 0, r1.stdout + r1.stderr);
  const out1 = JSON.parse(r1.stdout);
  const v1Dir = fs.realpathSync(path.join(f.serveRoot, 'current'));
  const v1Assets = collectReleaseAssets(v1Dir);
  assert.equal(v1Assets.entryJsFile, `index-${f.sha1.slice(0, 8)}.js`);
  assert.equal(v1Assets.hasDocsIndex, false);

  // 2. Deploy multi-entry Vite release where <script src="/assets/vendor-react-*.js"> precedes <script src="/assets/main-*.js">
  const sha2 = f.commitAndPush('release-v2-multi-entry-docs');
  const short2 = sha2.slice(0, 8);
  const summary2 = f.writeSummary('run-multi/summary.json', makeValidSummary(sha2, { stamp: '2026-12-21T02-58-00-000Z' }));
  const r2 = await f.runDeploy(
    [
      '--sha',
      sha2,
      '--summary',
      summary2,
      '--repo',
      f.repo,
      '--serve-root',
      f.serveRoot,
      '--base-url',
      f.httpSrv.baseUrl,
      '--link-node-modules',
      f.linkedModules,
    ],
    { MFC_DEPLOY_MULTI_ENTRY: '1' }
  );
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  const out2 = JSON.parse(r2.stdout);
  const v2Dir = fs.realpathSync(path.join(f.serveRoot, 'current'));
  const v2Assets = collectReleaseAssets(v2Dir);
  assert.equal(v2Assets.entryJsFile, `main-${short2}.js`, 'must pick main-*.js ahead of vendor-react-*.js');
  assert.equal(v2Assets.docsEntryJsFile, `main-${short2}.js`, 'docs/index.html must pick main-*.js ahead of vendor-react-*.js');
  assert.equal(v2Assets.scriptFiles.includes(`vendor-react-${short2}.js`), true);
  assert.equal(
    out2.verification.checked.some((c) => c.path === `/assets/main-${short2}.js` && c.kind === 'entry-js' && c.status === 200),
    true
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === `/assets/vendor-react-${short2}.js` && c.kind === 'script-js' && c.status === 200),
    true
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === `/assets/main-${short2}.js.map` && c.kind === 'negative-404' && c.status === 404),
    true
  );
  assert.equal(
    out2.verification.checked.some((c) => c.path === '/docs/' && c.status === 200),
    true
  );

  // 3. Roll back from multi-entry main-*.js + /docs/ to legacy index-*.js (no /docs/), then back to multi-entry
  const rbLegacy = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    f.sha1,
  ]);
  assert.equal(rbLegacy.status, 0, rbLegacy.stdout + rbLegacy.stderr);
  assert.equal(JSON.parse(rbLegacy.stdout).releaseId, out1.releaseId);

  const rbMulti = await f.runRollback([
    '--to',
    'previous',
    '--serve-root',
    f.serveRoot,
    '--base-url',
    f.httpSrv.baseUrl,
    '--expected-sha',
    sha2,
  ]);
  assert.equal(rbMulti.status, 0, rbMulti.stdout + rbMulti.stderr);
  const rbMultiOut = JSON.parse(rbMulti.stdout);
  assert.equal(rbMultiOut.releaseId, out2.releaseId);
  assert.equal(
    rbMultiOut.verification.checked.some((c) => c.path === `/assets/main-${short2}.js` && c.status === 200),
    true
  );
  assert.equal(
    rbMultiOut.verification.checked.some((c) => c.path === `/assets/vendor-react-${short2}.js` && c.status === 200),
    true
  );
  assert.equal(
    rbMultiOut.verification.checked.some((c) => c.path === '/docs/' && c.status === 200),
    true
  );
});
