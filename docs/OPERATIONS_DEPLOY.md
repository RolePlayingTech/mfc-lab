# MFC Lab — Production Operations, Deployment & Rollback Runbook

- **Production URL:** `https://mfc-lab.roleplayingtech.com/`
- **Architecture Basis:** Static HTTPS SPA (`dist/`) per [ADR-0001](adr/0001-production-architecture-and-hosting.md) and [`public/_headers`](../public/_headers)
- **Mandatory Gates:** [`AGENTS.md`](../AGENTS.md) §6–§7 (`node scripts/run-gates.mjs`)
- **Last Verified Against Live Host:** `2026-12-14` (`main` `cb07a59`)

> **Operational scope & safety:** This runbook documents the verified static-SPA hosting topology and release procedures for MFC Lab only. Never embed secrets, tokens, or private credentials in repository files or logs, and never modify unrelated host services (for example, `monitor-mfc.roleplayingtech.com` on the same server runs an independent stack and is strictly out of scope).

---

## 1. Verified Production Topology

| Layer | Configuration / Location | Notes |
|---|---|---|
| **Public Endpoint** | `https://mfc-lab.roleplayingtech.com/` | HTTP (`80`) redirects `301` → HTTPS (`443`, HTTP/2). ACME webroot `/.well-known/acme-challenge/` maps to `/var/lib/mfc-lab-acme`. |
| **Web Server** | `nginx.service` | Pure static SPA (`try_files $uri $uri/ =404`). No Node.js, PM2, or Docker runtime serves MFC Lab. |
| **Nginx Config** | `/etc/nginx/sites-available/mfc-lab.roleplayingtech.com` (enabled via `/etc/nginx/sites-enabled/`) + `/etc/nginx/conf.d/mfc-lab-cache-map.conf` | Enforces TLS, HSTS, strict zero-`unsafe-inline` CSP, immutable `/assets/*` caching, `gzip_static on`, and `404` on `/_headers` & `*.map`. |
| **TLS & Renewal** | `/etc/letsencrypt/live/mfc-lab.roleplayingtech.com/fullchain.pem` (Let's Encrypt ECDSA) | Auto-renewed via `certbot.timer` (`webroot` + `renew_hook = systemctl reload nginx`). |
| **Active Serve Root** | `/srv/mfc-lab/current` → `/srv/mfc-lab/releases/<UTC-stamp>-<short-sha>` | Owned by `admin:www-data`; contains `dist/` minus `*.map` and `_headers`, plus pre-compressed `.gz` assets (`> 1024` bytes). |
| **Rollback Symlink** | `/srv/mfc-lab/previous` → prior release directory | Automatically maintained on every release swap after the first release; last `5` releases are retained under `/srv/mfc-lab/releases/`. |
| **Deploy Audit Log** | `/srv/mfc-lab/logs/deploy-history.log` | Appends timestamp, release ID, and commit SHA per deploy/rollback. |
| **Source Checkout** | `/var/www/mfc-lab` (`main` tracking `origin/main`) | Single-owner directory for integration builds and deploys (parallel agents use isolated `git worktree`s). |
| **Host Hardware** | Linux x64, 2 vCPU, 3.7 GiB RAM (+8 GiB swap), virtual GPU | No hardware 3D GPU; Playwright Chromium runs with SwiftShader software WebGL2 (NOT real GPU evidence). |
| **Node.js Runtime** | `/home/admin/.local/node-v24.19.0/bin` (`v24.19.0`) | **Mandatory.** System `/usr/bin/node` (`v20.20.2`) violates `package.json` `engines.node` (`^22.12.0 \|\| >=24.0.0`) and breaks Vite 7 / Vitest 5. |
| **Deploy / Rollback Tools** | `/usr/local/bin/mfc-lab-deploy`, `/usr/local/bin/mfc-lab-rollback` | Executable by `admin` without `sudo`. |

### Expected Live HTTP Headers & Negative Security Rules

Every production deployment must preserve parity with [`public/_headers`](../public/_headers) and [`scripts/smoke-static.mjs`](../scripts/smoke-static.mjs):

- **`GET /` (`index.html`):**
  - `HTTP/2 200`
  - `cache-control: no-cache, must-revalidate`
  - `strict-transport-security: max-age=31536000; includeSubDomains`
  - `x-content-type-options: nosniff`
  - `x-frame-options: DENY`
  - `referrer-policy: strict-origin-when-cross-origin`
  - `permissions-policy: camera=(), microphone=(), geolocation=()`
  - `content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; worker-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` (strict zero-`unsafe-inline`, zero-`unsafe-eval`)
- **`GET /assets/<hashed>.js` & `/assets/<hashed>.css`:**
  - `HTTP/2 200`
  - `cache-control: public, max-age=31536000, immutable`
  - `vary: Accept-Encoding` (serves pre-compressed `.gz` via `gzip_static on` when `Accept-Encoding: gzip` is sent)
- **Blocked sensitive/metadata paths (must return `HTTP/2 404`):**
  - `/_headers`
  - `/assets/*.map` (`vite.config.ts` emits `sourcemap: 'hidden'`, `mfc-lab-deploy` excludes `*.map` during rsync, and Nginx regex blocks `*.map`)

---

## 2. Host Runtime Setup

Always activate Node 24 before running `npm`, `node`, `vitest`, or `playwright` on the Linux host:

```bash
export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"
node -v   # must satisfy package.json engines.node (^22.12.0 || >=24.0.0)
```

[`scripts/run-gates.mjs`](../scripts/run-gates.mjs) checks `process.versions.node` against `package.json` `engines.node` immediately at startup and aborts with exact remediation instructions if launched under `/usr/bin/node` (v20). The canonical gate runner calls `npm run verify`, which uses `npm run test:ci` with `--maxWorkers=1` on all hosts and runs dependency-free harness regression tests as well (while `npm run test` retains Vitest's multi-core default on developer machines).

---

## 3. Pre-Deploy Checklist (Mandatory)

> **Known `mfc-lab-deploy` limitations:** `/usr/local/bin/mfc-lab-deploy` lives outside git, does **not** abort on a dirty working tree (it appends `-dirty` to the release ID), and does **not** run Playwright E2E tests. The operator **must** enforce the gates below before invoking it.

1. **Confirm clean `main` synchronized with `origin/main`:**
   ```bash
   set -euo pipefail
   cd /var/www/mfc-lab
   export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"
   git fetch origin
   test -z "$(git status --porcelain=v1 --untracked-files=all)"
   test "$(git rev-parse --abbrev-ref HEAD)" = main
   candidate_sha="$(git rev-parse HEAD)"
   test "$candidate_sha" = "$(git rev-parse origin/main)"
   ```
2. **Confirm no competing builds, previews, or test runners are active on `/var/www/mfc-lab`:**
   - Ensure no parallel agent or background task is writing to `dist/`, `node_modules/`, `gate-logs/`, or holding port `4173`.
3. **Run full local quality gates on the exact commit to deploy:**
   ```bash
   node scripts/run-gates.mjs
   # Add --perf when 3D scene, worker scheduling, or bundle splitting changed.
   # Add --xbrowser when Firefox/WebKit binaries are installed. Explicit request requires both.
   ```
   - Use the **exact run directory printed on completion** (do not trust a stale/concurrently updated `LATEST`). Inspect summary.md and summary.json: all required gates passed, verifiedSha equals candidate_sha, dirtyTree=false, identityChanged=false; each desktop/mobile project has a nonzero executed pass count. Requested Firefox/WebKit/performance gates must also pass; emulated tests are not physical-device evidence.
   - Before calling the deployment script, re-fetch and fail closed (same shell, exclusive checkout):
     ```bash
     # Pass the exact summary.json path printed by the successful runner.
     node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if (!s.allRequiredPassed || s.verifiedSha!==process.argv[2] || s.dirtyTree || s.identityChanged) process.exit(1)' "$summary_json" "$candidate_sha"
     git fetch origin
     test "$(git rev-parse HEAD)" = "$candidate_sha"
     test "$(git rev-parse origin/main)" = "$candidate_sha"
     test -z "$(git status --porcelain=v1 --untracked-files=all)"
     ```
   - Set `summary_json` to the exact successful run's absolute summary.json path before this check. On any failure stop, investigate and repeat verification on the new candidate; do not deploy. The host-installed deploy script is outside this repository; these are mandatory operator guards, not a claim that the external script has already been updated.
4. **Verify disk space and current release symlinks:**
   ```bash
   df -h /srv/mfc-lab
   ls -la /srv/mfc-lab/current /srv/mfc-lab/previous 2>&1 || true
   ls -lt /srv/mfc-lab/releases | head -n 8
   ```
   - Confirm ample free disk space and note the current release target (which will become `/srv/mfc-lab/previous` on swap).

---

## 4. Deployment Procedure

Run the host deployment script as `admin` (no `sudo` required):

```bash
/usr/local/bin/mfc-lab-deploy
```

### What `/usr/local/bin/mfc-lab-deploy` performs
1. Prepends `/home/admin/.local/node-v24.19.0/bin` to `PATH`.
2. Runs `typecheck`, `lint`, and `vitest --maxWorkers=1` (skipped only if `--skip-verify` is explicitly passed — use `--skip-verify` **only** immediately after a clean full `node scripts/run-gates.mjs` pass on the identical unmodified `HEAD`), and **always** runs `npm run build` (`vite build`) and `npm run smoke:static` before syncing `dist/`.
3. Rsyncs `dist/` into a new immutable release directory `/srv/mfc-lab/releases/<UTC-stamp>-<short-sha>`, excluding `*.map` and `_headers`.
4. Pre-compresses assets larger than `1024` bytes into `.gz` siblings for Nginx `gzip_static on`.
5. Atomically swaps `/srv/mfc-lab/current` to the new release, updates `/srv/mfc-lab/previous` to the prior release, and retains the most recent `5` releases.
6. Runs a basic live HTTPS smoke check and appends the release entry to `/srv/mfc-lab/logs/deploy-history.log`.

### Immediate Post-Swap Check
```bash
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous
tail -n 5 /srv/mfc-lab/logs/deploy-history.log
```
Verify:
- `/srv/mfc-lab/current` ends with the exact target short SHA (and **never** `-dirty`).
- `/srv/mfc-lab/previous` exists and points to the prior known-good release (enabling instant rollback).

---

## 5. Post-Deploy Verification Checklist

Complete **both** the `curl` header/security verification and the live Playwright browser check before marking deployment complete.

### A. Live HTTPS `curl` Verification (TLS, Headers, Compression & 404 Guards)

```bash
BASE="https://mfc-lab.roleplayingtech.com"

# 1. HTTP -> HTTPS 301 redirect
curl -sI http://mfc-lab.roleplayingtech.com/ | head -n 5

# 2. Root HTML status, no-cache, HSTS, security headers & strict zero-unsafe-inline CSP
curl -sI "$BASE/"

# 3. Extract active hashed entry JS asset from live HTML and verify immutable cache + gzip
ENTRY_JS=$(curl -s "$BASE/" | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' | head -n 1)
echo "ENTRY_JS=$ENTRY_JS"
curl -sI -H 'Accept-Encoding: gzip' "${BASE}${ENTRY_JS}"

# 4. Negative checks — both MUST return HTTP/2 404
curl -sI "$BASE/_headers" | head -n 1
curl -sI "${BASE}${ENTRY_JS}.map" | head -n 1
```

Expected pass criteria:
- HTTP redirects with `301` to `https://mfc-lab.roleplayingtech.com/`.
- Root `/` returns `HTTP/2 200`, `cache-control: no-cache, must-revalidate`, `strict-transport-security`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, and strict CSP with **no** `unsafe-inline` or `unsafe-eval`.
- `${ENTRY_JS}` returns `HTTP/2 200`, `cache-control: public, max-age=31536000, immutable`, `content-encoding: gzip`, and `vary: Accept-Encoding`.
- `/_headers` and `${ENTRY_JS}.map` both return `HTTP/2 404`.

### B. Live Production Playwright Browser Verification (Read-Only)

Run a read-only Playwright smoke check against `https://mfc-lab.roleplayingtech.com/` using Node 24 from `/var/www/mfc-lab`:

```bash
cd /var/www/mfc-lab
export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"
node --input-type=module <<'EOF'
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const url = 'https://mfc-lab.roleplayingtech.com/';
const origin = new URL(url).origin;
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const consoleErrors = [], pageErrors = [], externalReqs = [];
  let workerStatus = null;
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push({ directive: e.effectiveDirective, blockedURI: e.blockedURI })
    );
  });
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('request', (r) => {
    const u = r.url();
    if (/^https?:\/\//.test(u) && !u.startsWith(origin)) externalReqs.push(u);
  });
  page.on('response', (res) => { if (res.url().includes('simulation.worker-')) workerStatus = res.status(); });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.waitForSelector('header.top-bar', { timeout: 15_000 });
  await page.waitForSelector('canvas', { timeout: 15_000 });
  await page.waitForFunction(
    () => (document.querySelector('[data-metric-id="powerDensity"] .prediction-value')?.textContent ?? '').trim().length > 0,
    { timeout: 15_000 }
  );
  assert.equal(workerStatus, 200, 'Expected simulation worker HTTP 200');
  assert.ok((await page.locator('canvas').count()) > 0, 'Expected WebGL canvas');

  const pBefore = (await page.locator('[data-metric-id="powerDensity"] .prediction-value').textContent())?.trim();
  assert.ok(pBefore && pBefore.length > 0, 'Missing Band 1 power density');

  await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="exp-clock"]')?.textContent ?? '').includes('30'),
    { timeout: 20_000 }
  );
  const clock = (await page.getByTestId('exp-clock').textContent())?.trim() ?? '';
  const pAfter = (await page.locator('[data-metric-id="powerDensity"] .prediction-value').textContent())?.trim();
  assert.equal(pAfter, pBefore, 'Band 1 drifted during Band 2 seek');

  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.locator('header.top-bar button', { hasText: /^2D$/ }).click();
  await page.waitForSelector('.fallback-2d-svg', { timeout: 10_000 });

  // Emulated mobile viewport horizontal-overflow sanity check (NOT physical mobile hardware)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.innerWidth === 390, { timeout: 5_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, 'Horizontal overflow on 390x844: ' + overflow + 'px');

  const csp = await page.evaluate(() => window.__csp ?? []);
  assert.deepEqual(csp, [], 'CSP violations: ' + JSON.stringify(csp));
  assert.deepEqual(externalReqs, [], 'External requests: ' + JSON.stringify(externalReqs));
  assert.deepEqual(consoleErrors, [], 'Console errors: ' + JSON.stringify(consoleErrors));
  assert.deepEqual(pageErrors, [], 'Page errors: ' + JSON.stringify(pageErrors));
  console.log(JSON.stringify({ status: 'ok', url, workerStatus, pBefore, clock, overflowPx: overflow }));
  await ctx.close();
} finally {
  await browser.close();
}
EOF
```

> **Honest verification disclosure:** Live Playwright verification on this Linux host validates desktop Chromium (SwiftShader software WebGL2) and Chromium `390×844` viewport emulation only. Physical iOS Safari, Android Chrome, desktop Firefox/Safari, and hardware GPU frame pacing must be verified separately and reported honestly when untested.

---

## 6. Rollback Procedure & Rollback Drill

### Immediate Rollback Triggers
Roll back immediately if post-deploy verification or live traffic reveals:
- Non-200 status on `/` or any referenced `/assets/*` or Web Worker chunk
- Any `securitypolicyviolation` CSP error or missing security header
- Any uncaught runtime `pageerror` / console error or WebGL crash without 2D recovery
- Broken Band 1 Live Reference or Band 2 Dynamic Experiment calculation
- Severe layout breakage or inaccessible primary controls on desktop or mobile

### Instant Atomic Rollback (`/usr/local/bin/mfc-lab-rollback`)

Executable by `admin` without `sudo`:

```bash
# 1. Confirm rollback target exists
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous

# 2. Atomically swap current <-> previous (zero Nginx restart required)
/usr/local/bin/mfc-lab-rollback

# 3. Verify active target switched and re-run Section 5 live HTTPS + Playwright checks
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous
tail -n 5 /srv/mfc-lab/logs/deploy-history.log
```

### Rolling Back to an Older Retained Release (Beyond `previous`)

Up to `5` prior releases are retained in `/srv/mfc-lab/releases/`:

```bash
ls -lt /srv/mfc-lab/releases
TARGET="/srv/mfc-lab/releases/<chosen-release-dir>"
test -f "$TARGET/index.html" && ln -sfn "$TARGET" /srv/mfc-lab/.current.next && mv -Tf /srv/mfc-lab/.current.next /srv/mfc-lab/current
readlink -f /srv/mfc-lab/current
```

Re-run Section 5 (`curl` + Playwright smoke) immediately after any manual symlink change, and record the incident and faulty SHA in a GitHub issue before preparing a forward fix.

### Rollback Drill Procedure

Run a low-risk rollback drill after a new production release lands (note: a fresh single-release host does not have `/srv/mfc-lab/previous` until at least two releases have been deployed):

1. Record pre-drill targets:
   ```bash
   BEFORE_CUR=$(readlink -f /srv/mfc-lab/current)
   BEFORE_PREV=$(readlink -f /srv/mfc-lab/previous)
   echo "current=$BEFORE_CUR previous=$BEFORE_PREV"
   ```
   Abort the drill if `/srv/mfc-lab/previous` does not exist.
2. Execute rollback:
   ```bash
   /usr/local/bin/mfc-lab-rollback
   ```
3. Verify `readlink -f /srv/mfc-lab/current` equals `$BEFORE_PREV`, and confirm `curl -sI https://mfc-lab.roleplayingtech.com/` returns `HTTP/2 200` with the prior entry bundle hash.
4. Restore the latest release by running `/usr/local/bin/mfc-lab-rollback` a second time (which swaps `current` ↔ `previous` back to `$BEFORE_CUR`).
5. Confirm `readlink -f /srv/mfc-lab/current` equals `$BEFORE_CUR`, re-run Section 5 (`curl` + live Playwright smoke), and confirm `/srv/mfc-lab/logs/deploy-history.log` recorded both drill swaps cleanly.

---

## 7. Related Files & References

- [`AGENTS.md`](../AGENTS.md) — Mandatory agent harness, parallel-swarm isolation, mobile/touch, scientific/i18n, and production deployment gates
- [`docs/adr/0001-production-architecture-and-hosting.md`](adr/0001-production-architecture-and-hosting.md) — Static SPA hosting, CSP, and dependency lifecycle ADR
- [`public/_headers`](../public/_headers) — Canonical security & cache header policy
- [`scripts/run-gates.mjs`](../scripts/run-gates.mjs) — Local mandatory quality-gate runner with Node engine guard, low-core worker cap, and browser/device coverage disclosure
- [`scripts/smoke-static.mjs`](../scripts/smoke-static.mjs) — Standalone static HTTP + strict-CSP browser smoke verifier
- [`playwright.config.ts`](../playwright.config.ts) — Multi-device (`desktop-chromium`, `tablet-*`, `mobile-*`) and optional cross-browser (`firefox`, `webkit`) Playwright configuration
