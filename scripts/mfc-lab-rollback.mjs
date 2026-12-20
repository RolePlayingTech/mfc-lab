#!/usr/bin/env node
/**
 * Canonical fail-closed atomic rollback script for MFC Lab (Issue #48).
 *
 * Self-contained (zero external npm dependencies, zero relative imports) so it can be run
 * directly from `scripts/mfc-lab-rollback.mjs` or installed via `sudo install` to
 * `/usr/local/bin/mfc-lab-rollback` (`root:root 0755`).
 *
 * Guarantees:
 *   1. Requires an explicit known-good target: `--to previous` or `--to <release-id>`.
 *   2. Validates that the resolved target lives inside `<serve-root>/releases/`, has a valid
 *      non-empty `index.html`, has zero leaked `*.map` or `_headers` files, and (when present)
 *      has a valid `release-info.json` matching its directory release ID (and `--expected-sha` if given).
 *   3. Refuses no-op rollbacks where the target is already active on `current`.
 *   4. Performs an atomic symlink swap on `<serve-root>/current` (and updates `previous`),
 *      compatible with Nginx and legacy `/usr/local/bin/mfc-lab-rollback`.
 *   5. Appends an audit record to `<serve-root>/logs/deploy-history.log`.
 *   6. When `--base-url` is provided, verifies live HTTP/HTTPS headers, strict CSP, entry &
 *      worker assets, `/release-info.json` identity (if present), and 404 guards on `/_headers` & `*.map`.
 */

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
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
});

const SHA40_RE = /^[0-9a-f]{40}$/;
const SAFE_RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function parseRollbackArgs(argv) {
  const opts = {
    to: null,
    serveRoot: '/srv/mfc-lab',
    baseUrl: null,
    expectedSha: null,
    verifyTimeoutMs: 10_000,
    help: false,
  };

  const valueFlags = new Set([
    '--to',
    '--serve-root',
    '--base-url',
    '--expected-sha',
    '--verify-timeout-ms',
  ]);
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '-h' || flag === '--help') {
      opts.help = true;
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
      case '--to':
        opts.to = val;
        break;
      case '--serve-root':
        opts.serveRoot = path.resolve(val);
        break;
      case '--base-url':
        opts.baseUrl = val;
        break;
      case '--expected-sha':
        opts.expectedSha = val;
        break;
      case '--verify-timeout-ms': {
        const n = Number(val);
        if (!Number.isInteger(n) || n < 500 || n > 120_000) {
          throw new Error('--verify-timeout-ms must be an integer between 500 and 120000');
        }
        opts.verifyTimeoutMs = n;
        break;
      }
    }
  }

  if (opts.help) return opts;

  if (!opts.to) {
    throw new Error('Missing required --to <previous|release-id> option');
  }
  if (opts.to !== 'previous') {
    if (
      opts.to.includes('/') ||
      opts.to.includes('\\') ||
      opts.to.includes('..') ||
      !SAFE_RELEASE_ID_RE.test(opts.to)
    ) {
      throw new Error(`Invalid rollback target "${opts.to}": must be "previous" or a safe release directory ID`);
    }
  }
  if (opts.expectedSha !== null && !SHA40_RE.test(opts.expectedSha)) {
    throw new Error(`Invalid --expected-sha "${opts.expectedSha}": expected 40-char lowercase hex SHA`);
  }
  if (opts.baseUrl !== null) {
    let parsed;
    try {
      parsed = new URL(opts.baseUrl);
    } catch {
      throw new Error(`Invalid --base-url "${opts.baseUrl}"`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported --base-url protocol "${parsed.protocol}": expected http: or https:`);
    }
    if (parsed.username || parsed.password) {
      throw new Error('--base-url must not contain embedded credentials');
    }
    opts.baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  }

  return opts;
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

export function validateRollbackTarget(serveRoot, targetSpec, expectedSha = null) {
  const releasesRoot = path.join(serveRoot, 'releases');
  if (!fs.existsSync(releasesRoot) || !fs.statSync(releasesRoot).isDirectory()) {
    throw new Error(`Releases directory does not exist: ${releasesRoot}`);
  }
  const releasesReal = fs.realpathSync(releasesRoot);

  let rawTargetPath;
  if (targetSpec === 'previous') {
    rawTargetPath = path.join(serveRoot, 'previous');
    if (!fs.existsSync(rawTargetPath)) {
      throw new Error(`No previous release symlink found at ${rawTargetPath}`);
    }
  } else {
    rawTargetPath = path.join(releasesRoot, targetSpec);
    if (!fs.existsSync(rawTargetPath)) {
      throw new Error(`Release "${targetSpec}" not found under ${releasesRoot}`);
    }
  }

  let targetReal;
  try {
    targetReal = fs.realpathSync(rawTargetPath);
  } catch (err) {
    throw new Error(`Unable to resolve rollback target "${targetSpec}": ${err.message}`);
  }

  if (!targetReal.startsWith(releasesReal + path.sep)) {
    throw new Error(`Rollback target resolves outside ${releasesReal}: ${targetReal}`);
  }
  if (!fs.statSync(targetReal).isDirectory()) {
    throw new Error(`Rollback target is not a directory: ${targetReal}`);
  }

  const releaseId = path.basename(targetReal);
  const indexPath = path.join(targetReal, 'index.html');
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    throw new Error(`Rollback target "${releaseId}" is missing index.html`);
  }
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  if (indexHtml.trim().length === 0 || !/<(?:!doctype\s+html|html|script|link|div)\b/i.test(indexHtml)) {
    throw new Error(`Rollback target "${releaseId}" has empty or malformed index.html`);
  }

  const forbidden = walkFiles(targetReal).filter(
    (f) => f.rel.toLowerCase().endsWith('.map') || path.basename(f.rel).toLowerCase() === '_headers'
  );
  if (forbidden.length > 0) {
    throw new Error(
      `Rollback target "${releaseId}" contains forbidden files: ${forbidden.map((f) => f.rel).join(', ')}`
    );
  }

  const manifestPath = path.join(targetReal, 'release-info.json');
  let manifest = null;
  if (fs.existsSync(manifestPath)) {
    if (!fs.statSync(manifestPath).isFile()) {
      throw new Error(`Rollback target "${releaseId}" has non-file release-info.json`);
    }
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      throw new Error(`Rollback target "${releaseId}" has corrupt release-info.json: ${err.message}`);
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new Error(`Rollback target "${releaseId}" release-info.json must be a JSON object`);
    }
    if (!SHA40_RE.test(String(manifest.sha ?? ''))) {
      throw new Error(`Rollback target "${releaseId}" release-info.json has invalid sha "${manifest.sha}"`);
    }
    if (typeof manifest.releaseId !== 'string' || manifest.releaseId !== releaseId) {
      throw new Error(
        `Rollback target "${releaseId}" release-info.json releaseId mismatch: got "${manifest.releaseId}"`
      );
    }
  } else if (expectedSha) {
    throw new Error(
      `Rollback target "${releaseId}" has no release-info.json to satisfy --expected-sha ${expectedSha}`
    );
  }

  if (expectedSha && manifest && manifest.sha !== expectedSha) {
    throw new Error(
      `Rollback target "${releaseId}" sha (${manifest.sha}) does not match --expected-sha (${expectedSha})`
    );
  }

  return { targetReal, releaseId, manifest, indexHtml };
}

function resolveCurrentReleaseDir(serveRoot) {
  const currentLink = path.join(serveRoot, 'current');
  try {
    if (!fs.existsSync(currentLink)) return null;
    const real = fs.realpathSync(currentLink);
    const releasesReal = fs.realpathSync(path.join(serveRoot, 'releases'));
    if (!real.startsWith(releasesReal + path.sep)) return null;
    if (!fs.statSync(real).isDirectory()) return null;
    return real;
  } catch {
    return null;
  }
}

function atomicSymlink(targetDir, linkPath) {
  const parent = path.dirname(linkPath);
  const tmpLink = path.join(parent, `.${path.basename(linkPath)}.next.${process.pid}.${Date.now()}`);
  fs.rmSync(tmpLink, { force: true });
  fs.symlinkSync(targetDir, tmpLink);
  fs.renameSync(tmpLink, linkPath);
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
    const req = mod.request(url, { method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const rawBuffer = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let decoded = rawBuffer;
        try {
          if (enc.includes('gzip') && rawBuffer.length > 0) decoded = zlib.gunzipSync(rawBuffer);
          else if (enc.includes('deflate') && rawBuffer.length > 0) decoded = zlib.inflateSync(rawBuffer);
          else if (enc.includes('br') && rawBuffer.length > 0) decoded = zlib.brotliDecompressSync(rawBuffer);
        } catch (err) {
          reject(new Error(`Failed to decompress ${urlStr}: ${err.message}`));
          return;
        }
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          text: decoded.toString('utf8'),
        });
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms: ${urlStr}`));
    });
    req.on('error', reject);
    req.end();
  });
}

function checkSecurityHeaders(resHeaders, { label, expectHttps, expectedCache }) {
  const failures = [];
  for (const [name, expected] of Object.entries(CANONICAL_GLOBAL_HEADERS)) {
    const actual = resHeaders[name];
    if (actual !== expected) {
      failures.push(`${label}: header "${name}" mismatch (expected "${expected}", got "${actual ?? 'missing'}")`);
    }
  }
  const actualCsp = String(resHeaders['content-security-policy'] ?? '');
  if (/unsafe-inline|unsafe-eval/i.test(actualCsp)) {
    failures.push(`${label}: CSP contains forbidden unsafe-inline/unsafe-eval`);
  }
  if (expectHttps && !/max-age=\d+/i.test(String(resHeaders['strict-transport-security'] ?? ''))) {
    failures.push(`${label}: missing Strict-Transport-Security on HTTPS endpoint`);
  }
  const cc = String(resHeaders['cache-control'] ?? '');
  if (expectedCache === 'no-cache' && !cc.includes('no-cache')) {
    failures.push(`${label}: expected no-cache Cache-Control, got "${cc || 'missing'}"`);
  }
  if (expectedCache === 'immutable' && !cc.includes('immutable')) {
    failures.push(`${label}: expected immutable Cache-Control, got "${cc || 'missing'}"`);
  }
  return failures;
}

export async function verifyPostRollbackHttp({ baseUrl, targetReal, manifest, indexHtml, timeoutMs = 10_000 }) {
  const failures = [];
  const checked = [];
  const expectHttps = baseUrl.startsWith('https://');

  const refs = [];
  for (const m of indexHtml.matchAll(/(?:src|href)="([^"]+)"/g)) {
    refs.push(m[1]);
  }
  const entryJsRef =
    refs.find((r) => /assets\/index-[A-Za-z0-9_-]+\.js$/.test(r)) ??
    refs.find((r) => /assets\/[^"']+\.js$/.test(r)) ??
    null;
  const entryCssRef = refs.find((r) => /assets\/[^"']+\.css$/.test(r)) ?? null;

  const assetsDir = path.join(targetReal, 'assets');
  const assetFiles = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => fs.statSync(path.join(assetsDir, f)).isFile())
    : [];
  const jsAssets = assetFiles.filter((f) => f.endsWith('.js')).sort();
  const workerSet = new Set(
    jsAssets.filter((f) => /^(?:simulation|compute)\.worker-[A-Za-z0-9_-]+\.js$/.test(f))
  );
  for (const jsName of jsAssets) {
    const text = fs.readFileSync(path.join(assetsDir, jsName), 'utf8');
    for (const m of text.matchAll(/[A-Za-z0-9_.-]+\.worker-[A-Za-z0-9_-]+\.js/g)) {
      if (assetFiles.includes(m[0])) workerSet.add(m[0]);
    }
  }

  const entryJsFile = entryJsRef ? path.basename(entryJsRef) : jsAssets[0] ?? null;
  const entryCssFile = entryCssRef ? path.basename(entryCssRef) : null;
  const jsTargets = [...new Set([...(entryJsFile ? [entryJsFile] : []), ...[...workerSet].sort()])];

  // 1. Root /
  try {
    const res = await httpRequest(`${baseUrl}/`, { timeoutMs });
    checked.push({ path: '/', status: res.status });
    if (res.status !== 200) {
      failures.push(`/ returned HTTP ${res.status} (expected 200)`);
    } else {
      const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
      if (!ctype.includes('text/html')) {
        failures.push(`/ returned unexpected Content-Type "${ctype}" (expected text/html)`);
      }
      failures.push(...checkSecurityHeaders(res.headers, { label: '/', expectHttps, expectedCache: 'no-cache' }));
      if (entryJsFile && !res.text.includes(entryJsFile)) {
        failures.push(`/ HTML does not reference expected entry asset "${entryJsFile}"`);
      }
    }
  } catch (err) {
    failures.push(`/ request failed: ${err.message}`);
  }

  // 1b. /favicon.svg if present in target release
  if (fs.existsSync(path.join(targetReal, 'favicon.svg'))) {
    try {
      const res = await httpRequest(`${baseUrl}/favicon.svg`, { timeoutMs });
      checked.push({ path: '/favicon.svg', status: res.status });
      if (res.status !== 200) {
        failures.push(`/favicon.svg returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('image/svg+xml')) {
          failures.push(`/favicon.svg: unexpected Content-Type "${ctype}" (expected image/svg+xml)`);
        }
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: '/favicon.svg',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
      }
    } catch (err) {
      failures.push(`/favicon.svg request failed: ${err.message}`);
    }
  }

  // 2. /release-info.json if target release has one
  if (manifest) {
    try {
      const res = await httpRequest(`${baseUrl}/release-info.json`, { timeoutMs });
      checked.push({ path: '/release-info.json', status: res.status });
      if (res.status !== 200) {
        failures.push(`/release-info.json returned HTTP ${res.status} (expected 200)`);
      } else {
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: '/release-info.json',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
        const live = JSON.parse(res.text);
        if (live.sha !== manifest.sha || live.releaseId !== manifest.releaseId) {
          failures.push(
            `/release-info.json mismatch after rollback: expected ${manifest.releaseId}/${manifest.sha}, got ${live.releaseId}/${live.sha}`
          );
        }
      }
    } catch (err) {
      failures.push(`/release-info.json verification failed: ${err.message}`);
    }
  }

  // 3. Entry JS & discovered worker JS assets (MIME, immutable cache, gzip + Vary when pre-compressed, zero sourceMappingURL)
  for (const jsFile of jsTargets) {
    const rel = `assets/${jsFile}`;
    try {
      const res = await httpRequest(`${baseUrl}/${rel}`, {
        headers: { 'Accept-Encoding': 'gzip' },
        timeoutMs,
      });
      checked.push({ path: `/${rel}`, status: res.status });
      if (res.status !== 200) {
        failures.push(`/${rel} returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('javascript')) {
          failures.push(`/${rel}: unexpected Content-Type "${ctype}" (expected javascript)`);
        }
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: `/${rel}`,
            expectHttps,
            expectedCache: 'immutable',
          })
        );
        if (fs.existsSync(path.join(targetReal, `${rel}.gz`))) {
          const ce = String(res.headers['content-encoding'] ?? '').toLowerCase();
          if (!ce.includes('gzip')) {
            failures.push(`/${rel}: expected gzip Content-Encoding for pre-compressed asset, got "${ce || 'none'}"`);
          }
          const vary = String(res.headers['vary'] ?? '').toLowerCase();
          if (!vary.includes('accept-encoding')) {
            failures.push(`/${rel}: expected Vary: Accept-Encoding for compressed asset, got "${vary || 'missing'}"`);
          }
        }
        if (/\/\/#\s*sourceMappingURL=/.test(res.text)) {
          failures.push(`/${rel}: contains forbidden public sourceMappingURL comment`);
        }
      }
    } catch (err) {
      failures.push(`/${rel} request failed: ${err.message}`);
    }
  }

  // 3b. Entry CSS if present
  if (entryCssFile) {
    const cssRel = `assets/${entryCssFile}`;
    try {
      const res = await httpRequest(`${baseUrl}/${cssRel}`, {
        headers: { 'Accept-Encoding': 'gzip' },
        timeoutMs,
      });
      checked.push({ path: `/${cssRel}`, status: res.status });
      if (res.status !== 200) {
        failures.push(`/${cssRel} returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('text/css')) {
          failures.push(`/${cssRel}: unexpected Content-Type "${ctype}" (expected text/css)`);
        }
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: `/${cssRel}`,
            expectHttps,
            expectedCache: 'immutable',
          })
        );
      }
    } catch (err) {
      failures.push(`/${cssRel} request failed: ${err.message}`);
    }
  }

  // 4. Negative 404 guards
  const negativePaths = ['/_headers', '/assets/test.js.map'];
  if (entryJsFile) negativePaths.push(`/assets/${entryJsFile}.map`);
  for (const negPath of negativePaths) {
    try {
      const res = await httpRequest(`${baseUrl}${negPath}`, { timeoutMs });
      checked.push({ path: negPath, status: res.status });
      if (res.status !== 404) {
        failures.push(`${negPath} returned HTTP ${res.status} (expected 404)`);
      }
    } catch (err) {
      failures.push(`${negPath} probe failed: ${err.message}`);
    }
  }

  return { ok: failures.length === 0, failures, checked };
}

export async function executeRollback(opts) {
  const releaseLock = acquireServeRootLock(opts.serveRoot, 'rollback');
  try {
    const { targetReal, releaseId, manifest, indexHtml } = validateRollbackTarget(
      opts.serveRoot,
      opts.to,
      opts.expectedSha
    );

    const currentReal = resolveCurrentReleaseDir(opts.serveRoot);
    if (currentReal && currentReal === targetReal) {
      throw new Error(`Rollback target "${releaseId}" is already the active current release`);
    }

    const currentLink = path.join(opts.serveRoot, 'current');
    const previousLink = path.join(opts.serveRoot, 'previous');

    atomicSymlink(targetReal, currentLink);
    if (currentReal && currentReal !== targetReal && fs.existsSync(path.join(currentReal, 'index.html'))) {
      atomicSymlink(currentReal, previousLink);
    } else {
      try {
        if (fs.existsSync(previousLink) && fs.realpathSync(previousLink) === targetReal) {
          fs.rmSync(previousLink, { force: true });
        }
      } catch {
        // Ignore broken previous symlink cleanup errors
      }
    }

    const logFile = path.join(opts.serveRoot, 'logs', 'deploy-history.log');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const utc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const shaLabel = manifest?.sha ?? 'legacy';
    fs.appendFileSync(
      logFile,
      `${utc} ROLLBACK target=${releaseId} sha=${shaLabel} current=${targetReal} prev=${currentReal ?? 'none'}\n`,
      'utf8'
    );

    let verification = null;
    if (opts.baseUrl) {
      verification = await verifyPostRollbackHttp({
        baseUrl: opts.baseUrl,
        targetReal,
        manifest,
        indexHtml,
        timeoutMs: opts.verifyTimeoutMs,
      });
      if (!verification.ok) {
        const err = new Error(
          `Post-rollback HTTP verification failed for "${releaseId}":\n  - ${verification.failures.join('\n  - ')}`
        );
        err.rollbackResult = {
          status: 'failed',
          releaseId,
          sha: manifest?.sha ?? null,
          priorReleaseId: currentReal ? path.basename(currentReal) : null,
          verification,
        };
        throw err;
      }
    }

    return {
      status: 'ok',
      releaseId,
      sha: manifest?.sha ?? null,
      priorReleaseId: currentReal ? path.basename(currentReal) : null,
      verification,
    };
  } finally {
    releaseLock();
  }
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: mfc-lab-rollback --to <previous|release-id> [options]',
      '',
      'Required:',
      '  --to <previous|release-id>  Known-good target release ("previous" symlink or release dir name)',
      '',
      'Options:',
      '  --serve-root <dir>          Static release root (default: /srv/mfc-lab)',
      '  --base-url <url>            Optional live URL for post-rollback HTTP/header verification',
      '  --expected-sha <40-hex>     Optional guard requiring target release-info.json to match exact SHA',
      '  --verify-timeout-ms <ms>    HTTP verification timeout (default: 10000)',
      '  -h, --help                  Show this help message',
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
    opts = parseRollbackArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`[rollback] ARGUMENT ERROR: ${err.message}\n`);
    process.exit(2);
  }
  if (opts.help) {
    printHelp();
    return;
  }

  try {
    const result = await executeRollback(opts);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.stderr.write(
      `[rollback] SUCCESS: current -> ${result.releaseId} (sha=${result.sha ?? 'legacy'}).\n`
    );
  } catch (err) {
    if (err && err.rollbackResult) {
      process.stdout.write(`${JSON.stringify(err.rollbackResult, null, 2)}\n`);
    }
    process.stderr.write(`[rollback] FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}

if (isMainModule(import.meta.url)) {
  await main();
}
