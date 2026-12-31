#!/usr/bin/env node
/**
 * Standalone Production Static HTTP Smoke Verification (NOT vite preview).
 *
 * Serves a freshly built dist/ directory with a minimal Node HTTP server enforcing
 * production MIME types, gzip encoding, strict zero-'unsafe-inline' CSP, cache headers,
 * path-traversal protection, and 404 blocking for *.map files.
 *
 * Verifies:
 *   1. Entry HTML (200, text/html, no-cache, strict CSP & security headers)
 *   2. Every referenced JS/CSS/modulepreload chunk & favicon.svg (200, exact MIME, immutable cache on /assets/*)
 *   3. ES Module Web Worker asset extraction & HTTP 200 delivery
 *   4. Zero `//# sourceMappingURL=` exposure in served JS bundles (sourcemap: 'hidden')
 *   5. Zero `eval(` / `new Function(` / credential-like patterns in served JS bundles
 *   6. Source map (.map) HTTP 404 blocking & path traversal rejection
 *   7. Optional `--browser` flag: boots Playwright Chromium against the static server and verifies
 *      0 CSP violations, 0 external network requests, 0 console/page errors, worker 30-day seek,
 *      and 2D fallback toggle.
 *
 * Usage:
 *   node scripts/smoke-static.mjs [--dir dist] [--base /] [--browser] [--require-docs]
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const distDir = path.resolve(process.cwd(), getArg('--dir', 'dist'));
const hasCustomDir = args.includes('--dir');
const rawBase = getArg('--base', '/');
const basePath = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
const runBrowser = args.includes('--browser');
const requireDocs = args.includes('--require-docs');
const requireSeo = args.includes('--require-seo');

const CANONICAL_ORIGIN = 'https://mfc-lab.roleplayingtech.com';
const EXPECTED_OG_IMAGE_WIDTH = 1200;
const EXPECTED_OG_IMAGE_HEIGHT = 630;
const MIN_OG_IMAGE_BYTES = 4096;
const MAX_OG_IMAGE_BYTES = 512 * 1024;
const MAX_EAGER_GZIP_BYTES = 600 * 1024;

const STRICT_CSP = [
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

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const NON_ASSET_LINK_RELS = new Set(['canonical', 'alternate']);

function getTagAttr(tagText, attrName) {
  const rx = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tagText.match(rx);
  return m ? (m[1] ?? m[2] ?? '').trim() : null;
}

function extractHtmlScriptRefs(html) {
  const refs = [];
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = getTagAttr(m[0], 'src');
    if (src) refs.push(src);
  }
  return refs;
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

function extractHtmlResourceRefs(html) {
  const refs = new Set();
  for (const m of html.matchAll(/<(?:script|img|iframe|source|audio|video|embed)\b[^>]*>/gi)) {
    const src = getTagAttr(m[0], 'src');
    if (src) refs.add(src);
  }
  for (const m of html.matchAll(/<object\b[^>]*>/gi)) {
    const data = getTagAttr(m[0], 'data');
    if (data) refs.add(data);
  }
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const relRaw = getTagAttr(m[0], 'rel') ?? '';
    const relTokens = relRaw.toLowerCase().split(/\s+/).filter(Boolean);
    if (relTokens.length > 0 && relTokens.every((tok) => NON_ASSET_LINK_RELS.has(tok))) {
      continue;
    }
    const href = getTagAttr(m[0], 'href');
    if (href) refs.add(href);
  }
  return refs;
}

const SECRET_PATTERNS = [
  /\bsmm_[A-Za-z0-9_-]{12,}/,
  /\bsk-[A-Za-z0-9]{16,}/,
  /\bgh[po]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

function extractMetaContent(html, attrName, attrValue) {
  const target = attrValue.toLowerCase();
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = getTagAttr(m[0], attrName);
    if (key && key.toLowerCase() === target) {
      return getTagAttr(m[0], 'content');
    }
  }
  return null;
}

function extractCanonicalHref(html) {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (getTagAttr(m[0], 'rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (rel.includes('canonical')) {
      return getTagAttr(m[0], 'href');
    }
  }
  return null;
}

function extractHtmlLang(html) {
  const m = html.match(/<html\b[^>]*>/i);
  return m ? getTagAttr(m[0], 'lang') : null;
}

function extractFirstH1Text(html) {
  const m = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return null;
  return m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractVisibleBodyText(html) {
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : html;
  return body
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasAnchorHref(html, expectedHref) {
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = getTagAttr(m[0], 'href');
    if (href === expectedHref) return true;
  }
  return false;
}

function assertZeroInlineCode(label, html) {
  assert.equal(/<style[\s>]/i.test(html), false, `${label} must not contain inline <style> (strict CSP)`);
  assert.equal(
    /<script(?![^>]*\bsrc=)[^>]*>/i.test(html),
    false,
    `${label} must not contain inline <script> without src= (strict CSP forbids inline scripts including JSON-LD)`
  );
  assert.equal(/\sstyle\s*=/i.test(html), false, `${label} must not contain inline style= attributes (strict CSP)`);
}

function mapFirstPartyCanonicalAssetToLocal(label, rawUrl, baseUrl) {
  assert.ok(rawUrl && rawUrl.length > 0, `${label} missing required URL`);
  let pathname;
  if (rawUrl.startsWith('/')) {
    pathname = rawUrl.split(/[?#]/)[0];
  } else {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      assert.fail(`${label} has malformed URL "${rawUrl}"`);
    }
    assert.equal(
      parsed.origin,
      CANONICAL_ORIGIN,
      `${label} must point to first-party origin ${CANONICAL_ORIGIN}, got "${rawUrl}"`
    );
    pathname = parsed.pathname;
  }
  assert.ok(pathname && pathname !== '/', `${label} must point to a concrete asset path, got "${rawUrl}"`);
  return {
    pathname,
    localUrl: new URL(pathname.replace(/^\/+/, ''), baseUrl).href,
  };
}

function parsePngDimensions(buf) {
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const signatureOk = buf.length >= 24 && buf.subarray(0, 8).equals(pngSig);
  const ihdrOk = buf.length >= 24 && buf.subarray(12, 16).toString('ascii') === 'IHDR';
  return {
    signatureOk,
    ihdrOk,
    width: buf.length >= 24 ? buf.readUInt32BE(16) : 0,
    height: buf.length >= 24 ? buf.readUInt32BE(20) : 0,
  };
}

async function verifySharePngAsset(label, rawUrl, baseUrl, fetchLocal) {
  const { pathname, localUrl } = mapFirstPartyCanonicalAssetToLocal(label, rawUrl, baseUrl);
  const res = await fetchLocal(localUrl);
  assert.equal(res.status, 200, `${label} (${pathname}) returned HTTP ${res.status}`);
  const ctype = res.headers.get('content-type') ?? '';
  assert.equal(ctype, 'image/png', `${label} (${pathname}) expected image/png MIME, got "${ctype}"`);
  assert.equal(res.headers.get('content-security-policy'), STRICT_CSP);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('cache-control') ?? '', /no-cache/);

  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(
    buf.length >= MIN_OG_IMAGE_BYTES,
    `${label} (${pathname}) PNG is trivially small (${buf.length} bytes < ${MIN_OG_IMAGE_BYTES})`
  );
  assert.ok(
    buf.length <= MAX_OG_IMAGE_BYTES,
    `${label} (${pathname}) PNG exceeds budget (${buf.length} bytes > ${MAX_OG_IMAGE_BYTES})`
  );
  const png = parsePngDimensions(buf);
  assert.ok(png.signatureOk && png.ihdrOk, `${label} (${pathname}) is not a valid PNG binary`);
  assert.equal(
    png.width,
    EXPECTED_OG_IMAGE_WIDTH,
    `${label} (${pathname}) expected width ${EXPECTED_OG_IMAGE_WIDTH}, got ${png.width}`
  );
  assert.equal(
    png.height,
    EXPECTED_OG_IMAGE_HEIGHT,
    `${label} (${pathname}) expected height ${EXPECTED_OG_IMAGE_HEIGHT}, got ${png.height}`
  );
  return {
    path: pathname,
    status: res.status,
    bytes: buf.length,
    width: png.width,
    height: png.height,
    ctype,
  };
}

async function verifyRouteDiscoverability({
  label,
  html,
  expectedCanonical,
  expectedLinkHref,
  baseUrl,
  fetchLocal,
}) {
  assertZeroInlineCode(label, html);

  const lang = extractHtmlLang(html);
  assert.equal(lang, 'en', `${label} must declare <html lang="en"> matching primary metadata (got "${lang}")`);
  assert.equal(
    /<link\b[^>]*\brel="alternate"[^>]*\bhreflang=/i.test(html),
    false,
    `${label} must not emit fake hreflang alternates for single-canonical routes`
  );

  const canonical = extractCanonicalHref(html);
  assert.equal(canonical, expectedCanonical, `${label} canonical mismatch: expected "${expectedCanonical}", got "${canonical}"`);

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].trim() : '';
  assert.ok(titleText.length >= 10, `${label} must have a non-empty <title>`);

  const description = extractMetaContent(html, 'name', 'description') ?? '';
  assert.ok(description.length >= 50, `${label} must have a substantive <meta name="description">`);

  const h1Text = extractFirstH1Text(html);
  assert.ok(h1Text && h1Text.length >= 6, `${label} initial raw HTML must contain a coherent <h1>`);

  const visibleText = extractVisibleBodyText(html);
  assert.ok(
    visibleText.length >= 150,
    `${label} initial raw HTML body must expose substantive readable text (got ${visibleText.length} chars)`
  );
  assert.ok(
    hasAnchorHref(html, expectedLinkHref),
    `${label} initial raw HTML must include a direct <a href="${expectedLinkHref}"> link`
  );

  const ogImage = extractMetaContent(html, 'property', 'og:image');
  assert.ok(ogImage, `${label} must define <meta property="og:image">`);
  assert.equal(
    extractMetaContent(html, 'property', 'og:image:width'),
    String(EXPECTED_OG_IMAGE_WIDTH),
    `${label} must declare og:image:width="${EXPECTED_OG_IMAGE_WIDTH}"`
  );
  assert.equal(
    extractMetaContent(html, 'property', 'og:image:height'),
    String(EXPECTED_OG_IMAGE_HEIGHT),
    `${label} must declare og:image:height="${EXPECTED_OG_IMAGE_HEIGHT}"`
  );
  const ogAlt = extractMetaContent(html, 'property', 'og:image:alt') ?? '';
  assert.ok(ogAlt.length >= 15, `${label} must declare descriptive og:image:alt`);
  assert.equal(
    extractMetaContent(html, 'name', 'twitter:card'),
    'summary_large_image',
    `${label} must declare twitter:card="summary_large_image"`
  );
  const twitterImage = extractMetaContent(html, 'name', 'twitter:image');
  assert.equal(twitterImage, ogImage, `${label} twitter:image must match og:image`);

  const ogAsset = await verifySharePngAsset(`${label} og:image`, ogImage, baseUrl, fetchLocal);
  return {
    lang,
    h1Text,
    visibleChars: visibleText.length,
    ogAsset,
  };
}

function startStaticServer(rootDir, mountBase) {
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (!pathname.startsWith(mountBase)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const securityHeaders = {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': STRICT_CSP,
    };

    const rawRel = pathname.slice(mountBase.length);
    const rawTarget = path.resolve(resolvedRoot, rawRel);
    if (!rawTarget.startsWith(resolvedRoot + path.sep) && rawTarget !== resolvedRoot) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
      res.end('Forbidden');
      return;
    }

    // Mirror Nginx `try_files $uri $uri/ =404`: directory without trailing slash -> 301 to `<path>/<query>`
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
        'Cache-Control': 'no-cache, must-revalidate',
        'Content-Type': 'text/html; charset=utf-8',
        ...securityHeaders,
      });
      res.end('Moved Permanently');
      return;
    }

    let rel = rawRel;
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';

    const target = path.resolve(resolvedRoot, rel);
    if (!target.startsWith(resolvedRoot + path.sep) && target !== resolvedRoot) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
      res.end('Forbidden');
      return;
    }

    // Never expose source maps or Cloudflare _headers metadata publicly
    if (target.toLowerCase().endsWith('.map') || path.basename(target).toLowerCase() === '_headers') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
      res.end('Not Found');
      return;
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...securityHeaders });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isHashedAsset =
      rel.startsWith('assets/') && /-[A-Za-z0-9_-]{8,}\./.test(path.basename(target));

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, must-revalidate',
      ...securityHeaders,
      Vary: 'Accept-Encoding',
    };

    const raw = fs.readFileSync(target);
    const acceptEncoding = req.headers['accept-encoding'] ?? '';
    if (acceptEncoding.includes('gzip') && raw.length > 256) {
      const gz = zlib.gzipSync(raw);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gz.length);
      res.writeHead(200, headers);
      res.end(gz);
    } else {
      headers['Content-Length'] = String(raw.length);
      res.writeHead(200, headers);
      res.end(raw);
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to bind static smoke server'));
        return;
      }
      resolve({
        server,
        origin: `http://127.0.0.1:${address.port}`,
        baseUrl: `http://127.0.0.1:${address.port}${mountBase}`,
      });
    });
  });
}

function assertCleanBundleText(label, text) {
  assert.equal(
    /\/\/#\s*sourceMappingURL=/.test(text),
    false,
    `${label} must not contain public sourceMappingURL comment`
  );
  assert.equal(/\beval\s*\(/.test(text), false, `${label} must not contain eval()`);
  assert.equal(/\bnew\s+Function\s*\(/.test(text), false, `${label} must not contain new Function()`);
  for (const rx of SECRET_PATTERNS) {
    assert.equal(rx.test(text), false, `${label} matched secret-like pattern ${rx}`);
  }
}

async function runBrowserSmoke(baseUrl, { hasDocsIndex = false, enforceDiscoverability = false } = {}) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  try {
    const origin = new URL(baseUrl).origin;

    // Phase A: Strict no-JS verification (initial HTML, H1, /docs/ link, mobile touch/overflow, reduced motion)
    if (enforceDiscoverability) {
      const noJsFailed = [];
      const noJsExternal = [];
      const noJsCtx = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
      });
      noJsCtx.on('request', (req) => {
        const u = req.url();
        if ((u.startsWith('http://') || u.startsWith('https://')) && new URL(u).origin !== origin) {
          noJsExternal.push(u);
        }
      });
      const noJsPage = await noJsCtx.newPage();
      noJsPage.on('response', (res) => {
        if (res.status() >= 400) noJsFailed.push({ url: res.url(), status: res.status() });
      });

      const rootNoJsRes = await noJsPage.goto(baseUrl, { waitUntil: 'load', timeout: 25_000 });
      assert.equal(rootNoJsRes?.status(), 200, `No-JS GET / returned ${rootNoJsRes?.status()}`);
      assert.equal(
        rootNoJsRes?.headers()['content-security-policy'],
        STRICT_CSP,
        'No-JS GET / CSP header mismatch'
      );
      await noJsPage.waitForSelector('[data-initial-entry="root"]', { timeout: 10_000 });
      const noJsH1 = (await noJsPage.locator('[data-initial-entry="root"] h1').first().textContent())?.trim();
      assert.ok(noJsH1 && noJsH1.length >= 6, 'Expected visible <h1> on / with JS disabled');
      assert.ok(
        (await noJsPage.locator('[data-initial-entry="root"] a[href="/docs/"]').count()) >= 1,
        'Expected link to /docs/ on / with JS disabled'
      );
      assert.ok(
        await noJsPage.locator('[data-initial-entry="root"] .initial-entry-noscript').first().isVisible(),
        'Expected <noscript> guidance to be visible when JS is disabled'
      );

      // Keyboard Tab check in no-JS mode
      await noJsPage.keyboard.press('Tab');
      assert.ok(
        (await noJsPage.locator('[data-initial-entry="root"] a:focus').count()) >= 1,
        'Expected keyboard Tab to focus an interactive entry link in no-JS mode'
      );

      // Desktop & compact mobile (360x740) zero horizontal overflow + >=44px touch target check
      for (const vp of [
        { width: 1440, height: 900, label: 'no-JS / desktop' },
        { width: 360, height: 740, label: 'no-JS / mobile-compact' },
      ]) {
        await noJsPage.setViewportSize({ width: vp.width, height: vp.height });
        const overflow = await noJsPage.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        assert.ok(overflow <= 1, `Horizontal overflow in ${vp.label}: ${overflow}px`);
      }
      const primaryBtnBox = await noJsPage
        .locator('[data-initial-entry="root"] .initial-entry-btn-primary')
        .first()
        .boundingBox();
      assert.ok(
        primaryBtnBox && primaryBtnBox.height >= 44,
        `Expected >=44px touch target on primary no-JS action link, got ${primaryBtnBox?.height}`
      );

      if (hasDocsIndex) {
        const docsNoJsRes = await noJsPage.goto(new URL('docs/', baseUrl).href, {
          waitUntil: 'load',
          timeout: 25_000,
        });
        assert.equal(docsNoJsRes?.status(), 200, `No-JS GET /docs/ returned ${docsNoJsRes?.status()}`);
        await noJsPage.waitForSelector('[data-initial-entry="docs"]', { timeout: 10_000 });
        assert.ok(
          (await noJsPage.locator('[data-initial-entry="docs"] a[href="/"]').count()) >= 1,
          'Expected link back to / on /docs/ with JS disabled'
        );
        const docsNoJsOverflow = await noJsPage.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        assert.ok(docsNoJsOverflow <= 1, `Horizontal overflow in no-JS /docs/ 360x740: ${docsNoJsOverflow}px`);
      }

      assert.deepEqual(noJsFailed, [], `Unexpected no-JS HTTP >= 400 responses: ${JSON.stringify(noJsFailed)}`);
      assert.deepEqual(noJsExternal, [], `Unexpected no-JS external requests: ${JSON.stringify(noJsExternal)}`);
      await noJsCtx.close();
    }

    // Phase B: Live JS-enabled verification under strict CSP
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const externalRequests = [];
    const failedResponses = [];
    const consoleErrors = [];
    const pageErrors = [];
    const allCspViolations = [];
    const requestedPathsOnRoot = [];
    let workerStatus = null;

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push({
          directive: e.effectiveDirective,
          blockedURI: e.blockedURI,
        });
      });
    });

    const drainCspViolations = async (routeLabel) => {
      const batch = await page.evaluate(() => {
        const items = Array.isArray(window.__cspViolations) ? window.__cspViolations.slice() : [];
        window.__cspViolations = [];
        return items;
      });
      for (const item of batch) {
        allCspViolations.push({ route: routeLabel, ...item });
      }
    };

    context.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith('http://') || u.startsWith('https://')) && new URL(u).origin !== origin) {
        externalRequests.push(u);
      } else if (u.startsWith(origin)) {
        requestedPathsOnRoot.push(new URL(u).pathname);
      }
    });
    page.on('response', (res) => {
      if (res.url().includes('simulation.worker-')) {
        workerStatus = res.status();
      }
      if (res.status() >= 400) {
        failedResponses.push({ url: res.url(), status: res.status() });
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.waitForTimeout(500);

    // Verify React cleanly replaced initial fallback inside #root (zero duplicate/doorway DOM)
    if (enforceDiscoverability) {
      assert.equal(
        await page.locator('[data-initial-entry]').count(),
        0,
        'Initial HTML fallback must be cleanly unmounted/replaced once React mounts #root'
      );
      assert.equal(
        requestedPathsOnRoot.some((p) => p.endsWith('/og-share.png')),
        false,
        'Interactive lab startup should not eagerly download social share image /og-share.png'
      );
    }

    const canvasCount = await page.locator('canvas').count();
    assert.ok(canvasCount > 0, 'Expected WebGL canvas to render on standalone static server');
    assert.equal(workerStatus, 200, `Expected worker HTTP 200, got ${workerStatus}`);

    // Verify Band 1 Live Reference stays independent when Band 2 Experiment seeks to Day 30
    const refPowerBefore = (
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').textContent()
    )?.trim();
    assert.ok(refPowerBefore && refPowerBefore.length > 0, 'Expected Band 1 Live Reference power density');

    const endMilestone = page.locator('#dynamic-experiment button[data-exp-milestone="end"]');
    assert.ok((await endMilestone.count()) === 1, 'Expected Band 2 Experiment End milestone seek button');
    await endMilestone.click();
    await page.waitForTimeout(450);

    const clockText = (await page.locator('[data-testid="exp-clock"]').textContent()) ?? '';
    assert.ok(clockText.includes('30'), `Expected 30-day Band 2 experiment clock update, got "${clockText}"`);

    const refPowerAfter = (
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').textContent()
    )?.trim();
    assert.equal(
      refPowerAfter,
      refPowerBefore,
      `Band 1 Live Reference power drifted after Band 2 seek: "${refPowerBefore}" -> "${refPowerAfter}"`
    );

    // Verify 2D fallback toggle works under strict CSP (mandatory check)
    const toggle2D = page.locator('header.top-bar button', { hasText: /^2D$/ });
    assert.ok((await toggle2D.count()) > 0, 'Expected 2D fallback toggle button in header.top-bar');
    await toggle2D.click();
    await page.waitForTimeout(200);
    assert.ok((await page.locator('.fallback-2d-svg').count()) > 0, '2D fallback did not render');

    // Keyboard, reduced-motion, and compact mobile (360x740) sanity check on live workspace
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    assert.notEqual(focusedTag, 'BODY', 'Expected keyboard Tab to reach a focusable control on live /');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.waitForTimeout(150);
    const liveMobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    assert.ok(liveMobileOverflow <= 1, `Horizontal overflow on live / at 360x740: ${liveMobileOverflow}px`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // Collect CSP violations on `/` BEFORE navigating away (addInitScript resets window.__cspViolations on goto)
    await drainCspViolations('/');

    // Verify public /docs/ direct entry and legacy /?mode=docs under strict CSP when docs route is built
    if (hasDocsIndex) {
      const docsUrl = new URL('docs/', baseUrl).href;
      const docsRes = await page.goto(docsUrl, { waitUntil: 'networkidle', timeout: 30_000 });
      assert.equal(docsRes?.status(), 200, `Direct navigation to ${docsUrl} returned ${docsRes?.status()}`);
      await page.waitForSelector('[data-testid="scientific-docs-page"]', { timeout: 25_000 });
      if (enforceDiscoverability) {
        assert.equal(
          await page.locator('[data-initial-entry]').count(),
          0,
          'Initial /docs/ fallback must be cleanly replaced once React mounts ScientificDocsPage'
        );
      }
      const docsHeading = (
        await page.locator('[data-testid="scientific-docs-page"] h1').first().textContent()
      )?.trim();
      assert.ok(docsHeading && docsHeading.length > 0, 'Expected rendered heading on /docs/');
      assert.ok((await page.locator('#sec-overview').count()) > 0, 'Expected #sec-overview section on /docs/');
      await drainCspViolations('/docs/');

      const legacyDocsUrl = new URL('?mode=docs', baseUrl).href;
      const legacyRes = await page.goto(legacyDocsUrl, { waitUntil: 'networkidle', timeout: 30_000 });
      assert.equal(legacyRes?.status(), 200, `Legacy navigation to ${legacyDocsUrl} returned ${legacyRes?.status()}`);
      await page.waitForSelector('[data-testid="scientific-docs-page"]', { timeout: 25_000 });
      const legacyHeading = (
        await page.locator('[data-testid="scientific-docs-page"] h1').first().textContent()
      )?.trim();
      assert.ok(legacyHeading && legacyHeading.length > 0, 'Expected rendered heading on /?mode=docs');
      assert.ok((await page.locator('#sec-overview').count()) > 0, 'Expected #sec-overview section on /?mode=docs');
      await drainCspViolations('/?mode=docs');
    }

    assert.deepEqual(allCspViolations, [], `Unexpected CSP violations: ${JSON.stringify(allCspViolations)}`);
    assert.deepEqual(failedResponses, [], `Unexpected HTTP >= 400 responses: ${JSON.stringify(failedResponses)}`);
    assert.deepEqual(externalRequests, [], `Unexpected external requests: ${JSON.stringify(externalRequests)}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${JSON.stringify(consoleErrors)}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${JSON.stringify(pageErrors)}`);

    await context.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), `Missing ${path.join(distDir, 'index.html')} — run npm run build first`);

  const { server, baseUrl } = await startStaticServer(distDir, basePath);
  const localOrigin = new URL(baseUrl).origin;
  // The standalone smoke process must not fetch external assets or follow redirects.
  // Browser CSP alone cannot protect the Node HTTP integrity scan.
  const fetchLocal = (reference, { redirect = 'error' } = {}) => {
    const url = new URL(reference, baseUrl);
    assert.equal(url.origin, localOrigin, `External asset reference rejected: ${url.href}`);
    assert.ok(!url.username && !url.password, 'Credential-bearing asset URL rejected');
    return fetch(url, { redirect });
  };
  try {
    // 1. Entry HTML check
    const htmlRes = await fetchLocal(baseUrl);
    assert.equal(htmlRes.status, 200, `GET ${baseUrl} returned ${htmlRes.status}`);
    assert.equal(htmlRes.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(htmlRes.headers.get('cache-control') ?? '', /no-cache/);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('content-security-policy'), STRICT_CSP);

    const html = await htmlRes.text();
    const isFullHtmlDoc = /<(?:!doctype\s+html|html|body)\b/i.test(html);
    const enforceDiscoverability = requireSeo || runBrowser || !hasCustomDir || isFullHtmlDoc;
    let rootDiscoverability = null;
    let docsDiscoverability = null;
    let ogImageVerified = null;

    if (enforceDiscoverability) {
      rootDiscoverability = await verifyRouteDiscoverability({
        label: 'index.html',
        html,
        expectedCanonical: `${CANONICAL_ORIGIN}/`,
        expectedLinkHref: '/docs/',
        baseUrl,
        fetchLocal,
      });
      ogImageVerified = rootDiscoverability.ogAsset;
    } else {
      const optionalOg = extractMetaContent(html, 'property', 'og:image');
      if (optionalOg) {
        ogImageVerified = await verifySharePngAsset('index.html og:image', optionalOg, baseUrl, fetchLocal);
      }
    }

    let eagerRawBytes = Buffer.byteLength(html, 'utf8');
    let eagerGzipBytes = zlib.gzipSync(Buffer.from(html, 'utf8')).length;
    let eagerAssetCount = 1;

    // 2. Discover all referenced resource assets in index.html & enforce ADR-0001 lazy 3D split
    const refs = extractHtmlResourceRefs(html);
    assert.ok(refs.size >= 3, `Expected JS, CSS, and favicon references in index.html, found ${refs.size}`);
    for (const forbiddenLazy of ['vendor-three', 'vendor-r3f', 'StudioScene', 'STLExporter', 'OBJExporter']) {
      assert.equal(
        html.includes(forbiddenLazy),
        false,
        `index.html must not eagerly preload lazy 3D/exporter chunk "${forbiddenLazy}"`
      );
    }

    const checkedAssets = [];
    const checkedAssetPaths = new Set();
    const discoveredWorkers = new Set();
    const rootScriptRefs = extractHtmlScriptRefs(html);
    const primaryEntryJsRef = selectPrimaryEntryJsRef(rootScriptRefs);
    const expectedEntryJsUrl = primaryEntryJsRef ? new URL(primaryEntryJsRef, baseUrl).href : null;
    let entryJsUrl = null;

    for (const ref of refs) {
      const assetUrl = new URL(ref, baseUrl).href;
      const res = await fetchLocal(assetUrl);
      assert.equal(res.status, 200, `Asset ${ref} (${assetUrl}) returned HTTP ${res.status}`);
      const ctype = res.headers.get('content-type') ?? '';
      const cache = res.headers.get('cache-control') ?? '';

      if (ref.endsWith('.js')) {
        assert.equal(ctype, 'text/javascript; charset=utf-8', `Wrong JS MIME for ${ref}: ${ctype}`);
        assert.match(cache, /immutable/, `Expected immutable Cache-Control for hashed JS ${ref}`);
        const text = await res.text();
        assertCleanBundleText(ref, text);
        const rawBytes = Buffer.byteLength(text, 'utf8');
        eagerRawBytes += rawBytes;
        eagerGzipBytes += zlib.gzipSync(Buffer.from(text, 'utf8')).length;
        eagerAssetCount += 1;
        if (expectedEntryJsUrl && assetUrl === expectedEntryJsUrl) entryJsUrl = assetUrl;
        for (const wm of text.matchAll(/simulation\.worker-[A-Za-z0-9_-]+\.js/g)) {
          discoveredWorkers.add(wm[0]);
        }
        checkedAssetPaths.add(path.basename(ref));
        checkedAssets.push({ ref, status: res.status, bytes: rawBytes, ctype });
      } else if (ref.endsWith('.css')) {
        assert.equal(ctype, 'text/css; charset=utf-8', `Wrong CSS MIME for ${ref}: ${ctype}`);
        assert.match(cache, /immutable/, `Expected immutable Cache-Control for hashed CSS ${ref}`);
        const text = await res.text();
        const rawBytes = Buffer.byteLength(text, 'utf8');
        eagerRawBytes += rawBytes;
        eagerGzipBytes += zlib.gzipSync(Buffer.from(text, 'utf8')).length;
        eagerAssetCount += 1;
        checkedAssets.push({ ref, status: res.status, bytes: rawBytes, ctype });
      } else if (ref.endsWith('.svg')) {
        assert.equal(ctype, 'image/svg+xml', `Wrong SVG MIME for ${ref}: ${ctype}`);
        const text = await res.text();
        assert.ok(text.includes('<svg'), `Invalid SVG payload for ${ref}`);
        const rawBytes = Buffer.byteLength(text, 'utf8');
        eagerRawBytes += rawBytes;
        eagerGzipBytes += zlib.gzipSync(Buffer.from(text, 'utf8')).length;
        eagerAssetCount += 1;
        checkedAssets.push({ ref, status: res.status, bytes: rawBytes, ctype });
      }
    }

    if (ogImageVerified) {
      checkedAssets.push({
        ref: ogImageVerified.path.replace(/^\/+/, ''),
        status: ogImageVerified.status,
        bytes: ogImageVerified.bytes,
        ctype: ogImageVerified.ctype,
      });
    }

    if (enforceDiscoverability) {
      assert.ok(
        eagerGzipBytes <= MAX_EAGER_GZIP_BYTES,
        `Initial eager transfer budget exceeded: ${eagerGzipBytes} gzipped bytes > ${MAX_EAGER_GZIP_BYTES}`
      );
    }

    // 3. Verify hashed Web Worker asset resolves & serves cleanly
    assert.ok(discoveredWorkers.size >= 1, 'No hashed simulation.worker-*.js reference found in built JS chunks');
    for (const workerFile of discoveredWorkers) {
      const workerUrl = new URL(`assets/${workerFile}`, baseUrl).href;
      const wRes = await fetchLocal(workerUrl);
      assert.equal(wRes.status, 200, `Worker ${workerUrl} returned HTTP ${wRes.status}`);
      assert.equal(wRes.headers.get('content-type'), 'text/javascript; charset=utf-8');
      assert.match(wRes.headers.get('cache-control') ?? '', /immutable/);
      const wText = await wRes.text();
      assertCleanBundleText(workerFile, wText);
      checkedAssetPaths.add(workerFile);
      checkedAssets.push({ ref: `assets/${workerFile}`, status: wRes.status, bytes: Buffer.byteLength(wText, 'utf8'), ctype: wRes.headers.get('content-type') });
    }

    // 3b. Scan ALL remaining lazy JS chunks in dist/assets/*.js (StudioScene, vendor-r3f, vendor-three, exporters)
    const assetsDir = path.join(distDir, 'assets');
    const diskJsFiles = fs.existsSync(assetsDir)
      ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')).sort()
      : [];
    assert.ok(diskJsFiles.length >= 6, `Expected lazy 3D/exporter JS chunks in dist/assets/, found ${diskJsFiles.length}`);
    for (const jsFile of diskJsFiles) {
      if (checkedAssetPaths.has(jsFile)) continue;
      const jsUrl = new URL(`assets/${jsFile}`, baseUrl).href;
      const res = await fetchLocal(jsUrl);
      assert.equal(res.status, 200, `Lazy chunk ${jsFile} returned HTTP ${res.status}`);
      assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
      assert.match(res.headers.get('cache-control') ?? '', /immutable/);
      const text = await res.text();
      assertCleanBundleText(jsFile, text);
      checkedAssetPaths.add(jsFile);
      checkedAssets.push({
        ref: `assets/${jsFile}`,
        lazy: true,
        status: res.status,
        bytes: Buffer.byteLength(text, 'utf8'),
        ctype: res.headers.get('content-type'),
      });
    }

    // 3c. Verify static /docs/ route (Nginx try_files 301 on /docs -> /docs/, 200 on /docs/, 404 on unknown)
    const docsIndexOnDisk = path.join(distDir, 'docs', 'index.html');
    const hasDocsIndex = fs.existsSync(docsIndexOnDisk) && fs.statSync(docsIndexOnDisk).isFile();
    let docsEntryJsUrl = null;
    if (requireDocs) {
      assert.ok(hasDocsIndex, `Missing ${docsIndexOnDisk} (--require-docs enforced)`);
    }
    if (hasDocsIndex) {
      const docsRedirectRes = await fetchLocal(new URL('docs', baseUrl).href, { redirect: 'manual' });
      assert.equal(docsRedirectRes.status, 301, `GET docs expected 301 redirect, got ${docsRedirectRes.status}`);
      assert.equal(docsRedirectRes.headers.get('location'), `${basePath}docs/`);
      assert.equal(docsRedirectRes.headers.get('content-security-policy'), STRICT_CSP);
      assert.match(docsRedirectRes.headers.get('cache-control') ?? '', /no-cache/);

      const docsQueryRedirectRes = await fetchLocal(new URL('docs?lang=en', baseUrl).href, {
        redirect: 'manual',
      });
      assert.equal(
        docsQueryRedirectRes.status,
        301,
        `GET docs?lang=en expected 301 redirect, got ${docsQueryRedirectRes.status}`
      );
      assert.equal(docsQueryRedirectRes.headers.get('location'), `${basePath}docs/?lang=en`);

      const docsUrl = new URL('docs/', baseUrl).href;
      const docsRes = await fetchLocal(docsUrl);
      assert.equal(docsRes.status, 200, `GET ${docsUrl} returned ${docsRes.status}`);
      assert.equal(docsRes.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.match(docsRes.headers.get('cache-control') ?? '', /no-cache/);
      assert.equal(docsRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(docsRes.headers.get('content-security-policy'), STRICT_CSP);

      const docsHtml = await docsRes.text();
      if (enforceDiscoverability) {
        docsDiscoverability = await verifyRouteDiscoverability({
          label: 'docs/index.html',
          html: docsHtml,
          expectedCanonical: `${CANONICAL_ORIGIN}/docs/`,
          expectedLinkHref: '/',
          baseUrl,
          fetchLocal,
        });
      }
      const docsRefs = extractHtmlResourceRefs(docsHtml);
      assert.ok(docsRefs.size >= 1, 'Expected JS/CSS/icon references in docs/index.html');
      const docsScriptRefs = extractHtmlScriptRefs(docsHtml);
      const docsEntryJsRef = selectPrimaryEntryJsRef(docsScriptRefs);
      assert.ok(
        docsEntryJsRef,
        'docs/index.html must reference a primary entry JS chunk (main-*.js or index-*.js)'
      );
      const expectedDocsEntryJsUrl = new URL(docsEntryJsRef, docsUrl).href;
      for (const forbiddenLazy of ['vendor-three', 'vendor-r3f', 'StudioScene', 'STLExporter', 'OBJExporter']) {
        assert.equal(
          docsHtml.includes(forbiddenLazy),
          false,
          `docs/index.html must not eagerly preload lazy 3D/exporter chunk "${forbiddenLazy}"`
        );
      }
      for (const ref of docsRefs) {
        const assetUrl = new URL(ref, docsUrl).href;
        const aRes = await fetchLocal(assetUrl);
        assert.equal(aRes.status, 200, `docs/index.html asset ${ref} (${assetUrl}) returned HTTP ${aRes.status}`);
        assert.equal(aRes.headers.get('content-security-policy'), STRICT_CSP);
        const ctype = aRes.headers.get('content-type') ?? '';
        const cache = aRes.headers.get('cache-control') ?? '';
        if (ref.endsWith('.js')) {
          assert.equal(ctype, 'text/javascript; charset=utf-8', `Wrong JS MIME for docs asset ${ref}: ${ctype}`);
          assert.match(cache, /immutable/, `Expected immutable Cache-Control for docs hashed JS ${ref}`);
          const text = await aRes.text();
          assertCleanBundleText(`docs:${ref}`, text);
          if (assetUrl === expectedDocsEntryJsUrl) docsEntryJsUrl = assetUrl;
        } else if (ref.endsWith('.css')) {
          assert.equal(ctype, 'text/css; charset=utf-8', `Wrong CSS MIME for docs asset ${ref}: ${ctype}`);
          assert.match(cache, /immutable/, `Expected immutable Cache-Control for docs hashed CSS ${ref}`);
        } else if (ref.endsWith('.svg')) {
          assert.equal(ctype, 'image/svg+xml', `Wrong SVG MIME for docs asset ${ref}: ${ctype}`);
        }
      }
      assert.ok(docsEntryJsUrl, `docs/index.html entry JS chunk "${docsEntryJsRef}" was not verified`);

      const legacyDocsRes = await fetchLocal(new URL('?mode=docs', baseUrl).href);
      assert.equal(legacyDocsRes.status, 200, `GET ?mode=docs returned ${legacyDocsRes.status}`);
      assert.equal(legacyDocsRes.headers.get('content-security-policy'), STRICT_CSP);

      const docsMissingRes = await fetchLocal(new URL('docs/nonexistent-check', baseUrl).href);
      assert.equal(
        docsMissingRes.status,
        404,
        `Expected 404 for unknown /docs/ subroute, got ${docsMissingRes.status}`
      );
      checkedAssets.push({
        ref: 'docs/index.html',
        status: docsRes.status,
        bytes: Buffer.byteLength(docsHtml, 'utf8'),
        ctype: docsRes.headers.get('content-type'),
      });
    }

    // 3d. Verify static SEO metadata files (required when discoverability is enforced)
    const robotsOnDisk = path.join(distDir, 'robots.txt');
    const hasRobots = fs.existsSync(robotsOnDisk) && fs.statSync(robotsOnDisk).isFile();
    if (enforceDiscoverability) {
      assert.ok(hasRobots, `Missing ${robotsOnDisk} (robots.txt required for discoverability gate)`);
    }
    if (hasRobots) {
      const rRes = await fetchLocal(new URL('robots.txt', baseUrl).href);
      assert.equal(rRes.status, 200, `GET robots.txt returned ${rRes.status}`);
      assert.equal(rRes.headers.get('content-type'), 'text/plain; charset=utf-8');
      assert.match(rRes.headers.get('cache-control') ?? '', /no-cache/);
      assert.equal(rRes.headers.get('content-security-policy'), STRICT_CSP);
      const rText = await rRes.text();
      if (enforceDiscoverability) {
        assert.ok(rText.includes('User-agent: *'), 'robots.txt must declare User-agent: *');
        assert.ok(rText.includes('Allow: /'), 'robots.txt must allow crawling /');
        assert.ok(
          rText.includes(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`),
          `robots.txt must point to ${CANONICAL_ORIGIN}/sitemap.xml`
        );
      }
      checkedAssets.push({
        ref: 'robots.txt',
        status: rRes.status,
        bytes: Buffer.byteLength(rText, 'utf8'),
        ctype: rRes.headers.get('content-type'),
      });
    }

    const sitemapOnDisk = path.join(distDir, 'sitemap.xml');
    const hasSitemap = fs.existsSync(sitemapOnDisk) && fs.statSync(sitemapOnDisk).isFile();
    if (enforceDiscoverability) {
      assert.ok(hasSitemap, `Missing ${sitemapOnDisk} (sitemap.xml required for discoverability gate)`);
    }
    if (hasSitemap) {
      const sRes = await fetchLocal(new URL('sitemap.xml', baseUrl).href);
      assert.equal(sRes.status, 200, `GET sitemap.xml returned ${sRes.status}`);
      assert.equal(sRes.headers.get('content-type'), 'application/xml; charset=utf-8');
      assert.match(sRes.headers.get('cache-control') ?? '', /no-cache/);
      assert.equal(sRes.headers.get('content-security-policy'), STRICT_CSP);
      const sText = await sRes.text();
      assert.ok(sText.includes('<urlset'), 'sitemap.xml must contain <urlset');
      if (enforceDiscoverability) {
        assert.ok(
          sText.includes(`<loc>${CANONICAL_ORIGIN}/</loc>`),
          `sitemap.xml must list ${CANONICAL_ORIGIN}/`
        );
        assert.ok(
          sText.includes(`<loc>${CANONICAL_ORIGIN}/docs/</loc>`),
          `sitemap.xml must list ${CANONICAL_ORIGIN}/docs/`
        );
      }
      checkedAssets.push({
        ref: 'sitemap.xml',
        status: sRes.status,
        bytes: Buffer.byteLength(sText, 'utf8'),
        ctype: sRes.headers.get('content-type'),
      });
    }

    // 4. Verify source maps, _headers, and unknown routes are NOT publicly served (404) and path traversal is rejected
    const missingRouteRes = await fetchLocal(new URL('nonexistent-route-check', baseUrl).href);
    assert.equal(missingRouteRes.status, 404, `Expected 404 for unknown route, got ${missingRouteRes.status}`);
    assert.ok(entryJsUrl, 'Primary entry JS chunk (main-*.js or index-*.js) not found');
    const mapFiles = new Set([
      ...diskJsFiles.map((name) => `${name}.map`),
      ...fs.readdirSync(assetsDir).filter((name) => name.toLowerCase().endsWith('.map')),
    ]);
    for (const mapFile of mapFiles) {
      const mapRes = await fetchLocal(new URL(`assets/${encodeURIComponent(mapFile)}`, baseUrl).href);
      assert.equal(mapRes.status, 404, `Expected 404 for public source map ${mapFile}, got ${mapRes.status}`);
    }

    const headersFileRes = await fetchLocal(new URL('_headers', baseUrl).href);
    assert.equal(headersFileRes.status, 404, `Expected 404 for _headers metadata file, got ${headersFileRes.status}`);

    const traversalRes = await fetchLocal(`${baseUrl}%2e%2e/package.json`);
    assert.ok(
      traversalRes.status === 403 || traversalRes.status === 404,
      `Expected 403/404 for path traversal, got ${traversalRes.status}`
    );

    // 5. Verify public/_headers policy file was copied into dist/ with strict CSP & clean cache override
    const headersOnDisk = path.join(distDir, '_headers');
    assert.ok(fs.existsSync(headersOnDisk), `Missing ${headersOnDisk} — public/_headers was not copied into dist/`);
    const rawHeaders = fs.readFileSync(headersOnDisk, 'utf8');
    const activeHeaderLines = rawHeaders
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
      .join('\n');
    const cspLines = activeHeaderLines.split('\n').map((line) => line.trim())
      .filter((line) => /^Content-Security-Policy:/i.test(line));
    assert.deepEqual(cspLines.map((line) => line.slice(line.indexOf(':') + 1).trim()), [STRICT_CSP],
      '_headers CSP must exactly match the standalone production policy');
    assert.equal(activeHeaderLines.includes('unsafe-inline'), false, '_headers must not contain unsafe-inline');
    assert.equal(activeHeaderLines.includes('unsafe-eval'), false, '_headers must not contain unsafe-eval');
    assert.equal(/Cross-Origin-(Opener|Embedder)-Policy/i.test(activeHeaderLines), false, '_headers must not enable COOP/COEP');
    const blocks = new Map();
    let scope;
    for (const line of activeHeaderLines.split('\n')) {
      if (!/^\s/.test(line)) {
        scope = line.trim();
        assert.ok(!blocks.has(scope), `Duplicate _headers scope ${scope}`);
        blocks.set(scope, []);
      } else {
        assert.ok(scope, 'Header without path scope');
        blocks.get(scope).push(line.trim());
      }
    }
    assert.deepEqual([...blocks.keys()].sort(), ['/*', '/assets/*'], '_headers must scope policy to all paths and caching to assets');
    assert.deepEqual(blocks.get('/*').sort(), [
      'X-Content-Type-Options: nosniff',
      'X-Frame-Options: DENY',
      'Referrer-Policy: strict-origin-when-cross-origin',
      'Permissions-Policy: camera=(), microphone=(), geolocation=()',
      `Content-Security-Policy: ${STRICT_CSP}`,
      'Cache-Control: no-cache, must-revalidate',
    ].sort(), '_headers global security/cache policy mismatch');
    assert.deepEqual(blocks.get('/assets/*'), [
      '! Cache-Control', 'Cache-Control: public, max-age=31536000, immutable',
    ], '_headers asset cache override mismatch');

    // 6. Optional real-browser verification against the standalone static server
    if (runBrowser) {
      await runBrowserSmoke(baseUrl, { hasDocsIndex, enforceDiscoverability });
    }

    console.log(
      JSON.stringify(
        {
          status: 'ok',
          distDir: path.relative(process.cwd(), distDir) || '.',
          basePath,
          entryJs: path.basename(new URL(entryJsUrl).pathname),
          docsEntryJs: docsEntryJsUrl ? path.basename(new URL(docsEntryJsUrl).pathname) : null,
          docsVerified: hasDocsIndex,
          discoverabilityVerified: enforceDiscoverability,
          rootInitialHtmlChars: rootDiscoverability?.visibleChars ?? null,
          docsInitialHtmlChars: docsDiscoverability?.visibleChars ?? null,
          ogImageVerified,
          initialBudget: {
            eagerAssetCount,
            eagerRawBytes,
            eagerGzipBytes,
            maxEagerGzipBytes: MAX_EAGER_GZIP_BYTES,
          },
          browserVerified: runBrowser,
          cspVerified: STRICT_CSP,
          sourceMapsBlocked: true,
          checkedAssets,
        },
        null,
        2
      )
    );
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
}

main().catch((err) => {
  console.error('[smoke:static] FAILED:', err);
  process.exit(1);
});
