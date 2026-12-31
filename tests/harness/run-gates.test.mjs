import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('../../scripts/run-gates.mjs', import.meta.url));

function execute(exe, args, cwd, env = process.env) {
  const result = spawnSync(exe, args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  return result;
}

function git(cwd, ...args) {
  const res = execute('git', args, cwd);
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim();
}

// Real disposable Git repository + bare local origin. npm, smoke and Playwright
// are intentionally stubs: these assertions test the gate runner, not the lab.
function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-gates-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'checkout');
  const remote = path.join(tmp, 'origin.git');
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(root);
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.mkdirSync(path.join(root, 'node_modules', '@playwright', 'test'), { recursive: true });
  fs.copyFileSync(runner, path.join(root, 'scripts', 'run-gates.mjs'));
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\ngate-logs/\n');
  fs.writeFileSync(path.join(root, 'package.json'), '{"engines":{"node":"^22.12.0 || >=24.0.0"}}');
  fs.writeFileSync(path.join(root, 'fixture.txt'), 'original\n');
  fs.writeFileSync(path.join(root, 'scripts', 'smoke-static.mjs'), 'process.exitCode = 0;');
  fs.writeFileSync(path.join(root, 'node_modules', '@playwright', 'test', 'index.mjs'),
    'const type = { executablePath: () => process.execPath }; export const chromium = type, firefox = type, webkit = type;');
  fs.writeFileSync(path.join(root, 'node_modules', '@playwright', 'test', 'cli.js'), `
    const fs = require('node:fs');
    const argv = process.argv.slice(2);
    const project = argv.find(x => x.startsWith('--project=')).slice(10);
    if (process.env.MFC_FIXTURE_GREP) {
      if (argv[argv.indexOf('--grep') + 1] !== process.env.MFC_FIXTURE_GREP) process.exit(9);
    }
    const mode = project === 'tablet-portrait' ? process.env.MFC_FIXTURE_MODE : '';
    if (mode === 'missing-report') process.exit(0);
    const tests = mode === 'empty-mobile' ? [] : [{ projectName: mode === 'wrong-project' ? 'wrong' : project,
      status: mode === 'skipped-project' ? 'skipped' : mode === 'flaky-project' ? 'flaky' : 'expected',
      results:[{status: mode === 'skipped-project' ? 'skipped' : mode === 'expected-failure' ? 'failed' : 'passed'}] }];
    fs.writeFileSync(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE, JSON.stringify({suites:[{specs:[{tests}]}]}));
  `);
  const npmStub = path.join(bin, 'npm-stub.cjs');
  fs.writeFileSync(npmStub, `
    const fs = require('node:fs');
    const { execFileSync } = require('node:child_process');
    if (process.argv.slice(2).join(' ') === 'run verify') {
      if (process.env.MFC_FIXTURE_MODE === 'changed-head') {
        fs.writeFileSync('fixture.txt','different commit\\n');
        execFileSync('git',['add','fixture.txt']);
        execFileSync('git',['commit','-m','concurrent change']);
      }
      if (process.env.MFC_FIXTURE_MODE === 'changed-tree') fs.writeFileSync('fixture.txt','dirty\\n');
    }
    if (process.env.MFC_FIXTURE_MODE === 'failed-verify' && process.argv.slice(2).join(' ') === 'run verify') process.exit(9);
  `);
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(bin, 'npm.cmd'), `@echo off\r\n"${process.execPath}" "${npmStub}" %*\r\n`);
  } else {
    fs.writeFileSync(path.join(bin, 'npm'), '#!/usr/bin/env node\nrequire(' + JSON.stringify(npmStub) + ');\n', { mode: 0o755 });
    // The stub must receive npm argv (no extra fixture argument).
  }
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Gate fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'baseline');
  const start = git(root, 'rev-parse', 'HEAD');
  git(tmp, 'init', '--bare', remote);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', 'origin', 'main');
  function run(args = [], mode = '', envPatch = {}) {
    const res = execute(process.execPath, ['scripts/run-gates.mjs', ...args], root,
      { ...process.env, PATH: bin + path.delimiter + process.env.PATH, MFC_FIXTURE_MODE: mode, ...envPatch });
    const latest = path.join(root, 'gate-logs', 'LATEST');
    const summary = fs.existsSync(latest) ? JSON.parse(fs.readFileSync(path.join(root, 'gate-logs', fs.readFileSync(latest, 'utf8'), 'summary.json'), 'utf8')) : null;
    return { ...res, summary };
  }
  function change() {
    fs.writeFileSync(path.join(root, 'fixture.txt'), 'verified candidate\n');
    git(root, 'add', 'fixture.txt');
    git(root, 'commit', '-m', 'candidate');
    return git(root, 'rev-parse', 'HEAD');
  }
  const remoteHead = (ref = 'main') => git(remote, 'rev-parse', `refs/heads/${ref}`);
  return { root, remote, start, run, change, remoteHead };
}

test('publishes the verified SHA atomically to main and feature branch', (t) => {
  const f = fixture(t);
  git(f.root, 'checkout', '-b', 'feature');
  const candidate = f.change();
  const r = f.run(['--publish']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.summary.verifiedSha, candidate);
  assert.equal(r.summary.publishedSha, candidate);
  assert.equal(f.remoteHead(), candidate);
  assert.equal(f.remoteHead('feature'), candidate);
  assert.equal(r.summary.results.filter((x) => x.coverage).length, 5);
});

test('rejects git HEAD and working-tree mutation even if stub gates pass', (t) => {
  for (const mode of ['changed-head', 'changed-tree']) {
    const f = fixture(t);
    const candidate = f.change();
    const r = f.run(['--publish'], mode);
    assert.notEqual(r.status, 0, r.stdout);
    assert.equal(r.summary.candidateSha, candidate);
    assert.equal(r.summary.verifiedSha, null);
    assert.equal(r.summary.published, false);
    assert.equal(r.summary.identityChanged, true);
    assert.equal(f.remoteHead(), f.start);
  }
});

test('dirty initial checkout and failed gate cannot publish', (t) => {
  for (const mode of ['dirty', 'failed-verify']) {
    const f = fixture(t);
    f.change();
    if (mode === 'dirty') fs.writeFileSync(path.join(f.root, 'untracked.txt'), 'unverified');
    const r = f.run(['--publish'], mode);
    assert.notEqual(r.status, 0);
    assert.equal(r.summary.verifiedSha, null);
    assert.equal(r.summary.published, false);
    assert.equal(f.remoteHead(), f.start);
  }
});

test('failed remote push returns nonzero despite passing gates', (t) => {
  const f = fixture(t);
  const candidate = f.change();
  const hook = path.join(f.remote, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const r = f.run(['--publish']);
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.verifiedSha, candidate);
  assert.equal(r.summary.publication, 'failed');
  assert.equal(r.summary.published, false);
  assert.equal(f.remoteHead(), f.start);
});

test('remote SHA mismatch after push fails verification', (t) => {
  const f = fixture(t);
  f.change();
  fs.writeFileSync(path.join(f.remote, 'hooks', 'post-receive'),
    `#!/bin/sh\ngit update-ref refs/heads/main ${f.start}\n`, { mode: 0o755 });
  const r = f.run(['--publish']);
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.publication, 'failed');
  assert.equal(r.summary.published, false);
  assert.match(r.summary.publicationReason, /remote SHA/);
});

test('refuses a project with no tests and avoids misleading full coverage', (t) => {
  for (const mode of ['empty-mobile', 'missing-report', 'wrong-project', 'skipped-project', 'flaky-project', 'expected-failure']) {
    const f = fixture(t);
    const r = f.run([], mode);
    assert.notEqual(r.status, 0, mode);
    assert.equal(r.summary.allRequiredPassed, false);
    assert.equal(r.summary.results.find(x => x.id === 'e2e-tablet-portrait').status, 'FAIL', mode);
  }
});

test('strict argv and literal grep: partial run cannot be published', (t) => {
  const f = fixture(t);
  for (const argv of [['--grep'], ['--typo'], ['--publish','--desktop-only'], ['--publish','--skip-ci'], ['--mobile','--desktop-only']]) {
    assert.equal(f.run(argv).status, 2, argv.join(' '));
  }
  const grep = '$(touch SHOULD_NOT_EXIST) | "test"';
  const r = f.run(['--grep', grep], '', { MFC_FIXTURE_GREP: grep });
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.partialE2e, true);
  assert.equal(r.summary.results.find(x => x.id === 'e2e-chromium').status, 'PASS');
  assert.equal(fs.existsSync(path.join(f.root, 'SHOULD_NOT_EXIST')), false);
});

test('rejects a candidate when origin/main has advanced concurrently', (t) => {
  const f = fixture(t);
  const candidate = f.change();
  const other = path.join(path.dirname(f.root), 'other');
  git(f.root, 'clone', '-b', 'main', f.remote, other);
  git(other, 'config', 'user.name', 'Other fixture');
  git(other, 'config', 'user.email', 'other@example.invalid');
  fs.writeFileSync(path.join(other, 'fixture.txt'), 'concurrent remote change\n');
  git(other, 'add', 'fixture.txt');
  git(other, 'commit', '-m', 'remote advance');
  git(other, 'push', 'origin', 'main');
  const remoteSha = f.remoteHead();
  const r = f.run(['--publish']);
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.verifiedSha, candidate);
  assert.match(r.summary.publicationReason, /fast-forward/);
  assert.equal(f.remoteHead(), remoteSha);
});

test('missing Git identity and competing runner lock fail closed', (t) => {
  const f = fixture(t);
  fs.renameSync(path.join(f.root, '.git'), path.join(path.dirname(f.root), 'saved-git'));
  const r = f.run(['--publish']);
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.verifiedSha, null);
  assert.equal(r.summary.published, false);
  fs.mkdirSync(path.join(f.root, 'gate-logs', '.run-lock'));
  const locked = f.run();
  assert.notEqual(locked.status, 0);
  assert.match(locked.stderr, /exclusive gate-run lock/);
});

test('static smoke verifies all assets, rejects external refs, and requires exact CSP', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-static-fixture-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const assets = path.join(tmp, 'assets');
  fs.mkdirSync(assets);
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const smoke = path.join(repo, 'scripts', 'smoke-static.mjs');
  const header = fs.readFileSync(path.join(repo, 'public', '_headers'), 'utf8');
  const index = '<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/index-aaaaaaaa.css"><script type="module" src="/assets/index-aaaaaaaa.js"></script>';
  fs.writeFileSync(path.join(tmp, 'index.html'), index);
  fs.writeFileSync(path.join(tmp, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(path.join(tmp, '_headers'), header);
  fs.writeFileSync(path.join(assets, 'index-aaaaaaaa.css'), 'body{}');
  fs.writeFileSync(path.join(assets, 'index-aaaaaaaa.js'), 'const worker="simulation.worker-bbbbbbbb.js";');
  fs.writeFileSync(path.join(assets, 'simulation.worker-bbbbbbbb.js'), 'const ok=true;');
  for (const id of ['cccccccc', 'dddddddd', 'eeeeeeee', 'ffffffff']) {
    fs.writeFileSync(path.join(assets, `chunk-${id}.js`), 'const ok=true;');
  }
  fs.writeFileSync(path.join(assets, 'chunk-cccccccc.js.MAP'), '{}');
  const run = () => execute(process.execPath, [smoke, '--dir', tmp], repo);
  const good = run();
  assert.equal(good.status, 0, good.stdout + good.stderr);
  fs.writeFileSync(path.join(tmp, 'index.html'), index + '<script src="https://example.invalid/external.js"></script>');
  const external = run();
  assert.notEqual(external.status, 0);
  assert.match(external.stderr, /External asset reference rejected/);
  fs.writeFileSync(path.join(tmp, 'index.html'), index);
  fs.writeFileSync(path.join(tmp, '_headers'), header.replace("connect-src 'self'", "connect-src *"));
  const csp = run();
  assert.notEqual(csp.status, 0);
  assert.match(csp.stderr, /CSP must exactly match/);
  fs.writeFileSync(path.join(tmp, '_headers'), header.replace(/^\/\*\r?\n/m, '/wrong\n'));
  assert.match(run().stderr, /scope policy to all paths/);
});

test('static smoke supports Nginx-exact /docs 301->/docs/, --require-docs, SEO files, and canonical links without weakening external-asset checks', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-static-docs-fixture-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const assets = path.join(tmp, 'assets');
  fs.mkdirSync(assets);
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const smoke = path.join(repo, 'scripts', 'smoke-static.mjs');
  const header = fs.readFileSync(path.join(repo, 'public', '_headers'), 'utf8');
  const rootIndex =
    '<link rel="canonical" href="https://mfc-lab.roleplayingtech.com/">' +
    '<link rel="alternate" hreflang="en" href="https://mfc-lab.roleplayingtech.com/?lang=en">' +
    '<link rel="icon" href="/favicon.svg">' +
    '<link rel="stylesheet" href="/assets/index-aaaaaaaa.css">' +
    '<script type="module" src="/assets/index-aaaaaaaa.js"></script>';
  fs.writeFileSync(path.join(tmp, 'index.html'), rootIndex);
  fs.writeFileSync(path.join(tmp, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(path.join(tmp, '_headers'), header);
  fs.writeFileSync(path.join(assets, 'index-aaaaaaaa.css'), 'body{}');
  fs.writeFileSync(path.join(assets, 'index-aaaaaaaa.js'), 'const worker="simulation.worker-bbbbbbbb.js";');
  fs.writeFileSync(path.join(assets, 'simulation.worker-bbbbbbbb.js'), 'const ok=true;');
  for (const id of ['cccccccc', 'dddddddd', 'eeeeeeee', 'ffffffff']) {
    fs.writeFileSync(path.join(assets, `chunk-${id}.js`), 'const ok=true;');
  }

  // Without docs/index.html: default succeeds (docsVerified: false), --require-docs fails closed
  const noDocsDefault = execute(process.execPath, [smoke, '--dir', tmp], repo);
  assert.equal(noDocsDefault.status, 0, noDocsDefault.stdout + noDocsDefault.stderr);
  assert.equal(JSON.parse(noDocsDefault.stdout).docsVerified, false);

  const noDocsRequired = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.notEqual(noDocsRequired.status, 0);
  assert.match(noDocsRequired.stderr, /--require-docs/);

  // With docs/index.html, robots.txt, sitemap.xml: --require-docs passes and verifies 301/200/404/MIME
  fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
  const docsIndex =
    '<link rel="canonical" href="https://mfc-lab.roleplayingtech.com/docs/">' +
    '<link rel="icon" href="/favicon.svg">' +
    '<link rel="stylesheet" href="/assets/index-aaaaaaaa.css">' +
    '<script type="module" src="/assets/index-aaaaaaaa.js"></script>';
  fs.writeFileSync(path.join(tmp, 'docs', 'index.html'), docsIndex);
  fs.writeFileSync(path.join(tmp, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  fs.writeFileSync(
    path.join(tmp, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
  );

  const withDocs = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.equal(withDocs.status, 0, withDocs.stdout + withDocs.stderr);
  const parsedOut = JSON.parse(withDocs.stdout);
  assert.equal(parsedOut.docsVerified, true);
  assert.equal(parsedOut.checkedAssets.some((a) => a.ref === 'docs/index.html'), true);
  assert.equal(parsedOut.checkedAssets.some((a) => a.ref === 'robots.txt'), true);
  assert.equal(parsedOut.checkedAssets.some((a) => a.ref === 'sitemap.xml'), true);

  // External stylesheet in docs/index.html must STILL be rejected fail-closed
  fs.writeFileSync(
    path.join(tmp, 'docs', 'index.html'),
    docsIndex + '<link rel="stylesheet" href="https://example.invalid/evil.css">'
  );
  const externalDocsCss = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.notEqual(externalDocsCss.status, 0);
  assert.match(externalDocsCss.stderr, /External asset reference rejected/);
});

test('static smoke handles multi-entry vendor-react + main-*.js + docs/index.html and gates enforce --require-docs', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-static-multi-entry-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const assets = path.join(tmp, 'assets');
  fs.mkdirSync(assets);
  fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  const smoke = path.join(repo, 'scripts', 'smoke-static.mjs');
  const header = fs.readFileSync(path.join(repo, 'public', '_headers'), 'utf8');

  const multiScripts =
    '<script type="module" crossorigin src="/assets/vendor-react-11111111.js"></script>' +
    '<script type="module" crossorigin src="/assets/main-22222222.js"></script>' +
    '<link rel="stylesheet" crossorigin href="/assets/main-22222222.css">';
  fs.writeFileSync(
    path.join(tmp, 'index.html'),
    '<link rel="canonical" href="https://mfc-lab.roleplayingtech.com/"><link rel="icon" href="/favicon.svg">' +
      multiScripts
  );
  fs.writeFileSync(
    path.join(tmp, 'docs', 'index.html'),
    '<link rel="canonical" href="https://mfc-lab.roleplayingtech.com/docs/"><link rel="icon" href="/favicon.svg">' +
      multiScripts
  );
  fs.writeFileSync(path.join(tmp, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(path.join(tmp, '_headers'), header);
  fs.writeFileSync(path.join(tmp, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  fs.writeFileSync(
    path.join(tmp, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'
  );
  fs.writeFileSync(path.join(assets, 'vendor-react-11111111.js'), 'export const react=1;');
  fs.writeFileSync(path.join(assets, 'main-22222222.js'), 'const worker="simulation.worker-bbbbbbbb.js";');
  fs.writeFileSync(path.join(assets, 'main-22222222.css'), 'body{}');
  fs.writeFileSync(path.join(assets, 'simulation.worker-bbbbbbbb.js'), 'const ok=true;');
  for (const id of ['cccccccc', 'dddddddd', 'eeeeeeee']) {
    fs.writeFileSync(path.join(assets, `chunk-${id}.js`), 'const ok=true;');
  }
  fs.writeFileSync(path.join(assets, 'main-22222222.js.map'), '{}');

  const res = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.entryJs, 'main-22222222.js', 'must select main-*.js ahead of vendor-react-*.js');
  assert.equal(parsed.docsEntryJs, 'main-22222222.js', 'docs/index.html must share verified main-*.js entry');
  assert.equal(parsed.docsVerified, true);

  // Non-vendor fallback: custom app-*.js after vendor-react-*.js must still skip vendor-*
  fs.writeFileSync(path.join(assets, 'app-33333333.js'), 'const worker="simulation.worker-bbbbbbbb.js";');
  const fallbackScripts =
    '<script type="module" crossorigin src="/assets/vendor-react-11111111.js"></script>' +
    '<script type="module" crossorigin src="/assets/app-33333333.js"></script>' +
    '<link rel="stylesheet" crossorigin href="/assets/main-22222222.css">';
  fs.writeFileSync(path.join(tmp, 'index.html'), '<link rel="icon" href="/favicon.svg">' + fallbackScripts);
  fs.writeFileSync(path.join(tmp, 'docs', 'index.html'), '<link rel="icon" href="/favicon.svg">' + fallbackScripts);
  const resFallback = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.equal(resFallback.status, 0, resFallback.stdout + resFallback.stderr);
  const parsedFallback = JSON.parse(resFallback.stdout);
  assert.equal(parsedFallback.entryJs, 'app-33333333.js');
  assert.equal(parsedFallback.docsEntryJs, 'app-33333333.js');

  // docs/index.html without any script entry JS must fail closed
  fs.writeFileSync(
    path.join(tmp, 'docs', 'index.html'),
    '<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/main-22222222.css">'
  );
  const missingDocsScript = execute(process.execPath, [smoke, '--dir', tmp, '--require-docs'], repo);
  assert.notEqual(missingDocsScript.status, 0);
  assert.match(missingDocsScript.stderr, /docs\/index\.html must reference a primary entry JS chunk/);

  // Canonical gate config (package.json + scripts/run-gates.mjs) must permanently enforce --require-docs
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['smoke:static'], /--require-docs/);
  const runGatesSrc = fs.readFileSync(path.join(repo, 'scripts', 'run-gates.mjs'), 'utf8');
  assert.match(runGatesSrc, /scripts\/smoke-static\.mjs['"],\s*['"]--browser['"],\s*['"]--require-docs['"]/);
});

test('perf runner rejects invalid renderer instead of silently running zero profiles', () => {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  for (const args of [['--renderer'], ['--renderer', 'typo']]) {
    const r = execute(process.execPath, ['scripts/perf-baseline.mjs', ...args], repo);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Invalid --renderer/);
  }
});

test('rejects index flags that conceal working-tree changes', (t) => {
  const f = fixture(t);
  git(f.root, 'update-index', '--assume-unchanged', 'fixture.txt');
  fs.writeFileSync(path.join(f.root, 'fixture.txt'), 'hidden change');
  const r = f.run(['--publish']);
  assert.notEqual(r.status, 0);
  assert.equal(r.summary.verifiedSha, null);
  assert.equal(f.remoteHead(), f.start);
});
