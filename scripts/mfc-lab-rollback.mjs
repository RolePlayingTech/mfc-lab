#!/usr/bin/env node
/**
 * Canonical fail-closed atomic rollback script for MFC Lab (Issue #48).
 *
 * Self-contained (zero external npm dependencies, zero relative imports) so it can be run
 * directly from `scripts/mfc-lab-rollback.mjs` or installed via `sudo install` to
 * `/usr/local/lib/mfc-lab/mfc-lab-rollback.mjs` with a Node-24-pinned wrapper at
 * `/usr/local/bin/mfc-lab-rollback` (`root:root 0755`).
 *
 * Guarantees:
 *   1. Enforces `engines.node` (`^22.12.0 || >=24.0.0`) on startup.
 *   2. Requires an explicit known-good target: `--to previous` or `--to <release-id>`.
 *   3. Validates that the resolved target is a direct child directory of `<serve-root>/releases/`,
 *      contains zero symlinks or leaked `*.map`/`_headers` files, has a valid non-empty
 *      `index.html` (and `docs/index.html` when present) whose referenced local assets all exist
 *      as non-empty regular files inside the release, includes verified hashed entry JS and
 *      hashed Web Worker JS assets (compatible with genuine Dec 14 legacy releases and #48+),
 *      and (when present) has a strictly schema-valid `release-info.json` matching its directory
 *      release ID (and `--expected-sha` if given).
 *   4. Preflights `<serve-root>` symlinks and writable regular audit log BEFORE mutating any symlink.
 *   5. Refuses no-op rollbacks where the target is already active on `current`, and validates
 *      prior `current` before updating `previous`.
 *   6. Defaults `--base-url` to `https://mfc-lab.roleplayingtech.com` so live post-rollback
 *      HTTP/HTTPS verification (strict CSP, security headers, manifest schema/identity, entry +
 *      worker assets, `/docs` & `/docs/` when present, and 404 guards) runs automatically unless
 *      explicitly disabled with `--skip-http-verify`.
 *   7. Handles every post-swap audit-log or verification error without masking failures.
 */

import crypto from 'node:crypto';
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

export const DEFAULT_BASE_URL = 'https://mfc-lab.roleplayingtech.com';
export const RELEASE_INFO_SCHEMA = 'mfc-lab-release-info-v1';

const DEFAULT_NODE_ENGINE = '^22.12.0 || >=24.0.0';
const SHA40_RE = /^[0-9a-f]{40}$/;
const SAFE_RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ASSET_LINK_RELS = new Set([
  'stylesheet',
  'modulepreload',
  'preload',
  'icon',
  'apple-touch-icon',
  'manifest',
]);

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

export function parseRollbackArgs(argv) {
  const opts = {
    to: null,
    serveRoot: '/srv/mfc-lab',
    baseUrl: DEFAULT_BASE_URL,
    skipHttpVerify: false,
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
  const boolFlags = new Set(['--skip-http-verify', '-h', '--help']);
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (boolFlags.has(flag)) {
      if (seen.has(flag)) throw new Error(`Duplicate option: ${flag}`);
      seen.add(flag);
      if (flag === '-h' || flag === '--help') opts.help = true;
      if (flag === '--skip-http-verify') opts.skipHttpVerify = true;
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
  if (opts.skipHttpVerify && seen.has('--base-url')) {
    throw new Error('--skip-http-verify and --base-url are mutually exclusive');
  }
  if (opts.skipHttpVerify) {
    opts.baseUrl = null;
  } else {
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

function walkFilesStrict(dir, relBase = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      throw new Error(`Symbolic link inside release directory is forbidden: ${rel}`);
    }
    if (entry.isDirectory()) {
      out.push(...walkFilesStrict(abs, rel));
    } else if (entry.isFile()) {
      out.push({ abs, rel });
    } else {
      throw new Error(`Non-regular file entry inside release directory is forbidden: ${rel}`);
    }
  }
  return out;
}

function getTagAttr(tagText, attrName) {
  const rx = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tagText.match(rx);
  return m ? (m[1] ?? m[2] ?? '').trim() : null;
}

export function extractHtmlAssetRefs(html) {
  const refs = [];
  for (const m of String(html).matchAll(/<script\b[^>]*>/gi)) {
    const src = getTagAttr(m[0], 'src');
    if (src) refs.push({ kind: 'script', ref: src });
  }
  for (const m of String(html).matchAll(/<link\b[^>]*>/gi)) {
    const relRaw = getTagAttr(m[0], 'rel') ?? '';
    const relTokens = relRaw.toLowerCase().split(/\s+/).filter(Boolean);
    if (!relTokens.some((tok) => ASSET_LINK_RELS.has(tok))) continue;
    const href = getTagAttr(m[0], 'href');
    if (href) refs.push({ kind: relTokens.includes('stylesheet') ? 'stylesheet' : 'link', ref: href });
  }
  return refs;
}

function resolveLocalReleaseAsset(releaseDirReal, htmlRelDir, rawRef) {
  const trimmed = String(rawRef ?? '').trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return { ok: false, reason: `empty or hash-only asset ref "${rawRef}"` };
  }
  if (/^(?:https?:)?\/\//i.test(trimmed) || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return { ok: false, reason: `external/non-local asset ref is forbidden: "${trimmed}"` };
  }
  const cleanRef = trimmed.split(/[?#]/)[0];
  if (!cleanRef) {
    return { ok: false, reason: `malformed asset ref "${rawRef}"` };
  }

  const baseDir = cleanRef.startsWith('/')
    ? releaseDirReal
    : path.resolve(releaseDirReal, htmlRelDir);
  const relCandidate = cleanRef.startsWith('/') ? cleanRef.slice(1) : cleanRef;
  const resolved = path.resolve(baseDir, relCandidate);
  if (!resolved.startsWith(releaseDirReal + path.sep)) {
    return { ok: false, reason: `asset ref escapes release directory: "${rawRef}"` };
  }
  let lstat;
  try {
    lstat = fs.lstatSync(resolved);
  } catch {
    return { ok: false, reason: `referenced asset is missing: "${rawRef}"` };
  }
  if (lstat.isSymbolicLink()) {
    return { ok: false, reason: `referenced asset must not be a symlink: "${rawRef}"` };
  }
  if (!lstat.isFile() || lstat.size <= 0) {
    return { ok: false, reason: `referenced asset is empty or not a regular file: "${rawRef}"` };
  }
  return { ok: true, abs: resolved, rel: path.relative(releaseDirReal, resolved).replace(/\\/g, '/') };
}

export function validateReleaseManifest(parsed, expectedManifest = null, expectedReleaseId = null) {
  const errors = [];
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const kind = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
    return { ok: false, errors: [`release-info.json must be a JSON object (got ${kind})`] };
  }

  if (parsed.schema !== RELEASE_INFO_SCHEMA) {
    errors.push(
      `release-info.json schema mismatch (expected "${RELEASE_INFO_SCHEMA}", got ${JSON.stringify(parsed.schema)})`
    );
  }
  if (typeof parsed.sha !== 'string' || !SHA40_RE.test(parsed.sha)) {
    errors.push(`release-info.json has invalid sha (${JSON.stringify(parsed.sha)})`);
  }
  const expectedShort =
    typeof parsed.sha === 'string' && SHA40_RE.test(parsed.sha) ? parsed.sha.slice(0, 7) : null;
  if (
    typeof parsed.shortSha !== 'string' ||
    (expectedShort ? parsed.shortSha !== expectedShort : !/^[0-9a-f]{7}$/.test(parsed.shortSha))
  ) {
    errors.push(`release-info.json has invalid shortSha (${JSON.stringify(parsed.shortSha)})`);
  }
  if (typeof parsed.releaseId !== 'string' || !SAFE_RELEASE_ID_RE.test(parsed.releaseId)) {
    errors.push(`release-info.json has invalid releaseId (${JSON.stringify(parsed.releaseId)})`);
  } else if (expectedReleaseId !== null && parsed.releaseId !== expectedReleaseId) {
    errors.push(
      `release-info.json releaseId mismatch (expected "${expectedReleaseId}", got "${parsed.releaseId}")`
    );
  }
  if (
    typeof parsed.deployedAtUtc !== 'string' ||
    !ISO_UTC_RE.test(parsed.deployedAtUtc) ||
    !Number.isFinite(Date.parse(parsed.deployedAtUtc))
  ) {
    errors.push(`release-info.json has invalid deployedAtUtc (${JSON.stringify(parsed.deployedAtUtc)})`);
  }
  if (
    typeof parsed.gateRunId !== 'string' ||
    parsed.gateRunId.trim().length === 0 ||
    /[\r\n\t\0]/.test(parsed.gateRunId) ||
    parsed.gateRunId.length > 128
  ) {
    errors.push(`release-info.json has invalid gateRunId (${JSON.stringify(parsed.gateRunId)})`);
  }

  if (expectedManifest !== null && expectedManifest !== undefined) {
    if (typeof expectedManifest !== 'object' || Array.isArray(expectedManifest)) {
      errors.push('expectedManifest must be a plain object');
    } else {
      if (expectedManifest.schema && parsed.schema !== expectedManifest.schema) {
        errors.push(
          `release-info.json schema mismatch: expected ${expectedManifest.schema}, got ${parsed.schema}`
        );
      }
      if (expectedManifest.sha && parsed.sha !== expectedManifest.sha) {
        errors.push(`release-info.json sha mismatch: expected ${expectedManifest.sha}, got ${parsed.sha}`);
      }
      const expShort =
        expectedManifest.shortSha ??
        (typeof expectedManifest.sha === 'string' ? expectedManifest.sha.slice(0, 7) : null);
      if (expShort && parsed.shortSha !== expShort) {
        errors.push(`release-info.json shortSha mismatch: expected ${expShort}, got ${parsed.shortSha}`);
      }
      if (expectedManifest.releaseId && parsed.releaseId !== expectedManifest.releaseId) {
        errors.push(
          `release-info.json releaseId mismatch: expected ${expectedManifest.releaseId}, got ${parsed.releaseId}`
        );
      }
      if (expectedManifest.gateRunId && parsed.gateRunId !== expectedManifest.gateRunId) {
        errors.push(
          `release-info.json gateRunId mismatch: expected ${expectedManifest.gateRunId}, got ${parsed.gateRunId}`
        );
      }
      if (expectedManifest.deployedAtUtc && parsed.deployedAtUtc !== expectedManifest.deployedAtUtc) {
        errors.push(
          `release-info.json deployedAtUtc mismatch: expected ${expectedManifest.deployedAtUtc}, got ${parsed.deployedAtUtc}`
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function selectPrimaryEntryJsRef(scriptRefs) {
  return (
    scriptRefs.find((r) => /(?:^|\/)assets\/(?:main|index)-[A-Za-z0-9_-]+\.js(?:[?#].*)?$/.test(r)) ??
    scriptRefs.find((r) => {
      const m = r.match(/(?:^|\/)assets\/([^"'/?#]+)\.js(?:[?#].*)?$/);
      return Boolean(m && !m[1].startsWith('vendor-'));
    }) ??
    scriptRefs.find((r) => /(?:^|\/)assets\/[^"'?#]+\.js(?:[?#].*)?$/.test(r)) ??
    null
  );
}

function collectReleaseAssets(targetReal, indexHtml) {
  const rootEntries = extractHtmlAssetRefs(indexHtml);
  const rootScriptRefs = rootEntries.filter((r) => r.kind === 'script').map((r) => r.ref);
  const rootCssRefs = rootEntries.filter((r) => r.kind === 'stylesheet').map((r) => r.ref);
  const entryJsRef = selectPrimaryEntryJsRef(rootScriptRefs);
  const entryCssRef =
    rootCssRefs.find((r) => /(?:^|\/)assets\/[^"'?#]+\.css(?:[?#].*)?$/.test(r)) ?? null;

  const assetsDir = path.join(targetReal, 'assets');
  const assetFiles = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir)
        .filter((f) => {
          const st = fs.lstatSync(path.join(assetsDir, f));
          return !st.isSymbolicLink() && st.isFile() && st.size > 0;
        })
    : [];

  const jsAssets = assetFiles.filter((f) => f.endsWith('.js')).sort();
  const workerSet = new Set(
    jsAssets.filter((f) => /^[A-Za-z0-9_.-]+\.worker-[A-Za-z0-9_-]+\.js$/.test(f))
  );
  for (const jsName of jsAssets) {
    const text = fs.readFileSync(path.join(assetsDir, jsName), 'utf8');
    for (const m of text.matchAll(/[A-Za-z0-9_.-]+\.worker-[A-Za-z0-9_-]+\.js/g)) {
      if (assetFiles.includes(m[0])) workerSet.add(m[0]);
    }
  }

  const cleanBase = (ref) => (ref ? path.basename(ref.split(/[?#]/)[0]) : null);
  const candEntryJs = cleanBase(entryJsRef);
  const candEntryCss = cleanBase(entryCssRef);
  const entryJsFile = candEntryJs && assetFiles.includes(candEntryJs) ? candEntryJs : null;
  const entryCssFile = candEntryCss && assetFiles.includes(candEntryCss) ? candEntryCss : null;
  const scriptFileSet = new Set();
  for (const ref of rootScriptRefs) {
    const base = cleanBase(ref);
    if (base && base.endsWith('.js') && assetFiles.includes(base)) scriptFileSet.add(base);
  }
  const workerFiles = [...workerSet].sort();

  const hasFavicon =
    fs.existsSync(path.join(targetReal, 'favicon.svg')) &&
    fs.statSync(path.join(targetReal, 'favicon.svg')).isFile();
  const docsIndexPath = path.join(targetReal, 'docs', 'index.html');
  const hasDocsIndex = fs.existsSync(docsIndexPath) && fs.statSync(docsIndexPath).isFile();
  let docsEntryJsFile = null;
  let docsEntryCssFile = null;
  if (hasDocsIndex) {
    const docsHtml = fs.readFileSync(docsIndexPath, 'utf8');
    const docsEntries = extractHtmlAssetRefs(docsHtml);
    const docsScriptRefs = docsEntries.filter((r) => r.kind === 'script').map((r) => r.ref);
    const docsCssRefs = docsEntries.filter((r) => r.kind === 'stylesheet').map((r) => r.ref);
    const dJsRef = selectPrimaryEntryJsRef(docsScriptRefs);
    const dCssRef =
      docsCssRefs.find((r) => /(?:^|\/)assets\/[^"'?#]+\.css(?:[?#].*)?$/.test(r)) ?? null;
    const candDocsJs = cleanBase(dJsRef);
    const candDocsCss = cleanBase(dCssRef);
    docsEntryJsFile = candDocsJs && assetFiles.includes(candDocsJs) ? candDocsJs : null;
    docsEntryCssFile = candDocsCss && assetFiles.includes(candDocsCss) ? candDocsCss : null;
    for (const ref of docsScriptRefs) {
      const base = cleanBase(ref);
      if (base && base.endsWith('.js') && assetFiles.includes(base)) scriptFileSet.add(base);
    }
  }
  const scriptFiles = [...scriptFileSet].sort();
  const hasRobotsTxt =
    fs.existsSync(path.join(targetReal, 'robots.txt')) &&
    fs.statSync(path.join(targetReal, 'robots.txt')).isFile();
  const hasSitemapXml =
    fs.existsSync(path.join(targetReal, 'sitemap.xml')) &&
    fs.statSync(path.join(targetReal, 'sitemap.xml')).isFile();

  return {
    entryJsFile,
    entryCssFile,
    scriptFiles,
    workerFiles,
    hasFavicon,
    hasDocsIndex,
    docsEntryJsFile,
    docsEntryCssFile,
    hasRobotsTxt,
    hasSitemapXml,
  };
}

function validateReleaseDirectoryStrict(serveRoot, rawTargetPath, label, expectedSha = null) {
  const releasesRoot = path.join(serveRoot, 'releases');
  if (!fs.existsSync(releasesRoot) || !fs.statSync(releasesRoot).isDirectory()) {
    throw new Error(`Releases directory does not exist: ${releasesRoot}`);
  }
  const releasesReal = fs.realpathSync(releasesRoot);

  let targetReal;
  try {
    targetReal = fs.realpathSync(rawTargetPath);
  } catch (err) {
    throw new Error(`Unable to resolve rollback target "${label}": ${err.message}`);
  }

  if (path.dirname(targetReal) !== releasesReal) {
    throw new Error(`Rollback target resolves outside ${releasesReal}: ${targetReal}`);
  }
  if (!fs.statSync(targetReal).isDirectory()) {
    throw new Error(`Rollback target is not a directory: ${targetReal}`);
  }

  const releaseId = path.basename(targetReal);
  const allFiles = walkFilesStrict(targetReal);

  const forbidden = allFiles.filter(
    (f) => f.rel.toLowerCase().endsWith('.map') || path.basename(f.rel).toLowerCase() === '_headers'
  );
  if (forbidden.length > 0) {
    throw new Error(
      `Rollback target "${releaseId}" contains forbidden files: ${forbidden.map((f) => f.rel).join(', ')}`
    );
  }

  const indexPath = path.join(targetReal, 'index.html');
  if (!fs.existsSync(indexPath) || !fs.statSync(indexPath).isFile()) {
    throw new Error(`Rollback target "${releaseId}" is missing index.html`);
  }
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  if (indexHtml.trim().length === 0 || !/<(?:!doctype\s+html|html|script|link|div)\b/i.test(indexHtml)) {
    throw new Error(`Rollback target "${releaseId}" has empty or malformed index.html`);
  }

  const rootRefs = extractHtmlAssetRefs(indexHtml);
  if (rootRefs.length === 0) {
    throw new Error(`Rollback target "${releaseId}" index.html references no app script/style assets`);
  }
  for (const item of rootRefs) {
    const check = resolveLocalReleaseAsset(targetReal, '', item.ref);
    if (!check.ok) {
      throw new Error(`Rollback target "${releaseId}" index.html ${check.reason}`);
    }
  }

  const docsIndexPath = path.join(targetReal, 'docs', 'index.html');
  if (fs.existsSync(docsIndexPath)) {
    const docsHtml = fs.readFileSync(docsIndexPath, 'utf8');
    if (docsHtml.trim().length === 0 || !/<(?:!doctype\s+html|html|script|link|div)\b/i.test(docsHtml)) {
      throw new Error(`Rollback target "${releaseId}" has empty or malformed docs/index.html`);
    }
    const docsRefs = extractHtmlAssetRefs(docsHtml);
    if (docsRefs.length === 0) {
      throw new Error(`Rollback target "${releaseId}" docs/index.html references no app script/style assets`);
    }
    for (const item of docsRefs) {
      const check = resolveLocalReleaseAsset(targetReal, 'docs', item.ref);
      if (!check.ok) {
        throw new Error(`Rollback target "${releaseId}" docs/index.html ${check.reason}`);
      }
    }
  }

  const assets = collectReleaseAssets(targetReal, indexHtml);
  if (!assets.entryJsFile) {
    throw new Error(`Rollback target "${releaseId}" is missing verified entry JS asset under assets/`);
  }
  if (assets.workerFiles.length === 0) {
    throw new Error(`Rollback target "${releaseId}" is missing hashed Web Worker JS asset under assets/`);
  }

  const manifestPath = path.join(targetReal, 'release-info.json');
  let manifest = null;
  if (fs.existsSync(manifestPath)) {
    const mstat = fs.lstatSync(manifestPath);
    if (mstat.isSymbolicLink() || !mstat.isFile()) {
      throw new Error(`Rollback target "${releaseId}" has non-regular release-info.json`);
    }
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      throw new Error(`Rollback target "${releaseId}" has corrupt release-info.json: ${err.message}`);
    }
    const check = validateReleaseManifest(manifest, null, releaseId);
    if (!check.ok) {
      throw new Error(
        `Rollback target "${releaseId}" invalid release-info.json: ${check.errors.join('; ')}`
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

  return { targetReal, releaseId, manifest, indexHtml, assets };
}

export function validateRollbackTarget(serveRoot, targetSpec, expectedSha = null) {
  const releasesRoot = path.join(serveRoot, 'releases');
  if (!fs.existsSync(releasesRoot) || !fs.statSync(releasesRoot).isDirectory()) {
    throw new Error(`Releases directory does not exist: ${releasesRoot}`);
  }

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

  return validateReleaseDirectoryStrict(serveRoot, rawTargetPath, targetSpec, expectedSha);
}

function isKnownGoodReleaseDir(serveRoot, dirPath) {
  try {
    validateReleaseDirectoryStrict(serveRoot, dirPath, path.basename(dirPath), null);
    return true;
  } catch {
    return false;
  }
}

function resolveCurrentReleaseDir(serveRoot) {
  const currentLink = path.join(serveRoot, 'current');
  try {
    if (!fs.existsSync(currentLink)) return null;
    const real = fs.realpathSync(currentLink);
    const releasesReal = fs.realpathSync(path.join(serveRoot, 'releases'));
    if (path.dirname(real) !== releasesReal) return null;
    if (!fs.statSync(real).isDirectory()) return null;
    return real;
  } catch {
    return null;
  }
}

function preflightServeRootForSwap(serveRoot, logFile) {
  if (!fs.existsSync(serveRoot) || !fs.statSync(serveRoot).isDirectory()) {
    throw new Error(`Serve root is not a valid directory: ${serveRoot}`);
  }
  fs.accessSync(serveRoot, fs.constants.W_OK | fs.constants.X_OK);

  for (const name of ['current', 'previous']) {
    const linkPath = path.join(serveRoot, name);
    try {
      const st = fs.lstatSync(linkPath);
      if (!st.isSymbolicLink()) {
        throw new Error(`Expected ${linkPath} to be a symlink before atomic rollback swap`);
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }
  }

  const logsDir = path.dirname(logFile);
  fs.mkdirSync(logsDir, { recursive: true });
  const logsStat = fs.lstatSync(logsDir);
  if (logsStat.isSymbolicLink() || !logsStat.isDirectory()) {
    throw new Error(`Rollback log directory must be a regular directory: ${logsDir}`);
  }

  let logExists = false;
  try {
    const logStat = fs.lstatSync(logFile);
    logExists = true;
    if (logStat.isSymbolicLink() || !logStat.isFile()) {
      throw new Error(`Rollback audit log path must be a regular file (not directory/symlink): ${logFile}`);
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  if (logExists) {
    let fd;
    try {
      fd = fs.openSync(logFile, 'a');
    } catch (err) {
      throw new Error(`Rollback audit log is not writable (${logFile}): ${err.message}`);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  } else {
    try {
      fs.accessSync(logsDir, fs.constants.W_OK | fs.constants.X_OK);
    } catch (err) {
      throw new Error(`Rollback log directory is not writable (${logsDir}): ${err.message}`);
    }
  }
}

function atomicSymlink(targetDir, linkPath) {
  const parent = path.dirname(linkPath);
  const nonce = crypto.randomBytes(4).toString('hex');
  const tmpLink = path.join(parent, `.${path.basename(linkPath)}.next.${process.pid}.${Date.now()}.${nonce}`);
  fs.rmSync(tmpLink, { force: true });
  fs.symlinkSync(targetDir, tmpLink);
  fs.renameSync(tmpLink, linkPath);
}

function appendRollbackLog(logFile, line) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.appendFileSync(logFile, `${line}\n`, 'utf8');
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

export async function verifyPostRollbackHttp({
  baseUrl,
  targetReal,
  manifest,
  indexHtml,
  timeoutMs = 10_000,
}) {
  const failures = [];
  const checked = [];
  const expectHttps = baseUrl.startsWith('https://');

  let assets;
  try {
    assets = collectReleaseAssets(targetReal, indexHtml);
  } catch (err) {
    return {
      ok: false,
      failures: [`Failed to inspect rollback target assets: ${err instanceof Error ? err.message : String(err)}`],
      checked,
    };
  }

  if (!assets.entryJsFile) {
    failures.push('Rollback target contains no verified entry JS asset under assets/');
  }
  if (assets.workerFiles.length === 0) {
    failures.push('Rollback target contains no hashed Web Worker JS asset under assets/');
  }

  const jsTargets = [
    ...new Set(
      [assets.entryJsFile, assets.docsEntryJsFile, ...(assets.scriptFiles ?? []), ...assets.workerFiles].filter(Boolean)
    ),
  ];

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
      if (assets.entryJsFile && !res.text.includes(assets.entryJsFile)) {
        failures.push(`/ HTML does not reference expected entry asset "${assets.entryJsFile}"`);
      }
    }
  } catch (err) {
    failures.push(`/ request failed: ${err.message}`);
  }

  // 1b. /favicon.svg if present in target release
  if (assets.hasFavicon) {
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

  // 2. /release-info.json if target release has one (strict fail-closed plain-object & schema validation)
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
        let live;
        let jsonOk = false;
        try {
          live = JSON.parse(res.text);
          jsonOk = true;
        } catch (err) {
          failures.push(`/release-info.json is not valid JSON: ${err.message}`);
        }
        if (jsonOk) {
          const check = validateReleaseManifest(live, manifest);
          if (!check.ok) {
            for (const msg of check.errors) {
              failures.push(`/${msg}`);
            }
          }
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
  const cssTargets = [...new Set([assets.entryCssFile, assets.docsEntryCssFile].filter(Boolean))];
  for (const cssFile of cssTargets) {
    const cssRel = `assets/${cssFile}`;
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

  // 3c. Static /docs route verification when target release contains docs/index.html
  if (assets.hasDocsIndex) {
    try {
      const resRedirect = await httpRequest(`${baseUrl}/docs`, { timeoutMs });
      checked.push({ path: '/docs', kind: 'docs-redirect', status: resRedirect.status });
      if (resRedirect.status !== 301 && resRedirect.status !== 308) {
        failures.push(`/docs returned HTTP ${resRedirect.status} (expected 301/308 redirect to /docs/)`);
      } else {
        const loc = String(resRedirect.headers.location ?? '');
        let locUrl = null;
        try {
          locUrl = new URL(loc, `${baseUrl}/`);
        } catch {
          locUrl = null;
        }
        const expectedDocsPathname = `${new URL(`${baseUrl}/`).pathname.replace(/\/+$/, '')}/docs/`;
        if (!locUrl || locUrl.origin !== new URL(baseUrl).origin || locUrl.pathname !== expectedDocsPathname) {
          failures.push(`/docs redirect Location "${loc}" does not point to "${expectedDocsPathname}"`);
        }
        failures.push(
          ...checkSecurityHeaders(resRedirect.headers, {
            label: '/docs',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
      }
    } catch (err) {
      failures.push(`/docs request failed: ${err.message}`);
    }

    try {
      const resDocs = await httpRequest(`${baseUrl}/docs/`, { timeoutMs });
      checked.push({ path: '/docs/', kind: 'docs-html', status: resDocs.status });
      if (resDocs.status !== 200) {
        failures.push(`/docs/ returned HTTP ${resDocs.status} (expected 200)`);
      } else {
        const ctype = String(resDocs.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('text/html')) {
          failures.push(`/docs/ returned unexpected Content-Type "${ctype}" (expected text/html)`);
        }
        failures.push(
          ...checkSecurityHeaders(resDocs.headers, {
            label: '/docs/',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
        const expectedDocsJs = assets.docsEntryJsFile ?? assets.entryJsFile;
        if (expectedDocsJs && !resDocs.text.includes(expectedDocsJs)) {
          failures.push(`/docs/ HTML does not reference expected entry asset "${expectedDocsJs}"`);
        }
      }
    } catch (err) {
      failures.push(`/docs/ request failed: ${err.message}`);
    }
  }

  if (assets.hasRobotsTxt) {
    try {
      const res = await httpRequest(`${baseUrl}/robots.txt`, { timeoutMs });
      checked.push({ path: '/robots.txt', status: res.status });
      if (res.status !== 200) {
        failures.push(`/robots.txt returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('text/plain')) {
          failures.push(`/robots.txt: unexpected Content-Type "${ctype}" (expected text/plain)`);
        }
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: '/robots.txt',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
      }
    } catch (err) {
      failures.push(`/robots.txt request failed: ${err.message}`);
    }
  }

  if (assets.hasSitemapXml) {
    try {
      const res = await httpRequest(`${baseUrl}/sitemap.xml`, { timeoutMs });
      checked.push({ path: '/sitemap.xml', status: res.status });
      if (res.status !== 200) {
        failures.push(`/sitemap.xml returned HTTP ${res.status} (expected 200)`);
      } else {
        const ctype = String(res.headers['content-type'] ?? '').toLowerCase();
        if (!ctype.includes('xml')) {
          failures.push(`/sitemap.xml: unexpected Content-Type "${ctype}" (expected xml)`);
        }
        failures.push(
          ...checkSecurityHeaders(res.headers, {
            label: '/sitemap.xml',
            expectHttps,
            expectedCache: 'no-cache',
          })
        );
      }
    } catch (err) {
      failures.push(`/sitemap.xml request failed: ${err.message}`);
    }
  }

  // 4. Negative 404 guards
  const negativePaths = ['/_headers', '/assets/test.js.map', '/nonexistent-route-404-check'];
  if (assets.hasDocsIndex) negativePaths.push('/docs/nonexistent-doc-404-check');
  if (assets.entryJsFile) negativePaths.push(`/assets/${assets.entryJsFile}.map`);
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

export async function executeRollback(opts, deps = {}) {
  enforceNodeEngine(DEFAULT_NODE_ENGINE);

  const appendLogFn = deps.appendLog ?? appendRollbackLog;
  const verifyHttpFn = deps.verifyHttp ?? verifyPostRollbackHttp;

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

    const logFile = path.join(opts.serveRoot, 'logs', 'deploy-history.log');
    // Preflight symlinks and writable regular log file BEFORE touching any symlink
    preflightServeRootForSwap(opts.serveRoot, logFile);

    const currentLink = path.join(opts.serveRoot, 'current');
    const previousLink = path.join(opts.serveRoot, 'previous');
    const priorCurrentIsKnownGood = Boolean(
      currentReal && currentReal !== targetReal && isKnownGoodReleaseDir(opts.serveRoot, currentReal)
    );

    // Atomic symlink swap
    atomicSymlink(targetReal, currentLink);
    let previousUpdated = false;
    if (priorCurrentIsKnownGood) {
      atomicSymlink(currentReal, previousLink);
      previousUpdated = true;
    } else {
      try {
        if (fs.existsSync(previousLink)) {
          const prevReal = fs.realpathSync(previousLink);
          if (prevReal === targetReal || !isKnownGoodReleaseDir(opts.serveRoot, prevReal)) {
            fs.rmSync(previousLink, { force: true });
          }
        }
      } catch {
        fs.rmSync(previousLink, { force: true });
      }
    }

    // Protected post-swap transaction: never mask log or verification failures
    let logError = null;
    try {
      const utc = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      const shaLabel = manifest?.sha ?? 'legacy';
      appendLogFn(
        logFile,
        `${utc} ROLLBACK target=${releaseId} sha=${shaLabel} current=${targetReal} prev=${currentReal ?? 'none'}`
      );
    } catch (err) {
      logError = err instanceof Error ? err.message : String(err);
    }

    const liveVerificationSkipped = Boolean(opts.skipHttpVerify || !opts.baseUrl);
    let verification = null;
    if (!liveVerificationSkipped) {
      try {
        verification = await verifyHttpFn({
          baseUrl: opts.baseUrl,
          targetReal,
          manifest,
          indexHtml,
          timeoutMs: opts.verifyTimeoutMs,
        });
        if (!verification || verification.ok !== true) {
          const failures =
            Array.isArray(verification?.failures) && verification.failures.length > 0
              ? verification.failures
              : ['Post-rollback verifier returned non-passing result without failure details'];
          verification = {
            ok: false,
            failures,
            checked: Array.isArray(verification?.checked) ? verification.checked : [],
          };
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        verification = { ok: false, failures: [msg], checked: [] };
      }
    }

    const httpFailed = Boolean(verification && !verification.ok);
    if (logError || httpFailed) {
      const parts = [];
      if (logError) parts.push(`Post-swap audit log write failed: ${logError}`);
      if (httpFailed) {
        parts.push(
          `Post-rollback HTTP verification failed for "${releaseId}":\n  - ${verification.failures.join('\n  - ')}`
        );
      }
      const err = new Error(parts.join('\n'));
      err.rollbackResult = {
        status: 'failed',
        swapped: true,
        releaseId,
        sha: manifest?.sha ?? null,
        priorReleaseId: currentReal ? path.basename(currentReal) : null,
        previousUpdated,
        liveVerificationSkipped,
        logError,
        verification,
      };
      throw err;
    }

    return {
      status: 'ok',
      swapped: true,
      releaseId,
      sha: manifest?.sha ?? null,
      priorReleaseId: currentReal ? path.basename(currentReal) : null,
      previousUpdated,
      liveVerificationSkipped,
      logError: null,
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
      `  --base-url <url>            Live URL for post-rollback HTTP/header verification (default: ${DEFAULT_BASE_URL})`,
      '  --skip-http-verify          Explicitly skip live HTTP verification (offline fixtures / emergency only)',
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
    if (result.liveVerificationSkipped) {
      process.stderr.write(
        '[rollback] WARNING: Live HTTP verification was explicitly skipped (--skip-http-verify).\n'
      );
    }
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
