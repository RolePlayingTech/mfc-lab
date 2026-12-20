# MFC Lab — Production Operations, Deployment & Rollback Runbook

- **Production URL:** `https://mfc-lab.roleplayingtech.com/`
- **Architecture Basis:** Static HTTPS SPA (`dist/`) per [ADR-0001](adr/0001-production-architecture-and-hosting.md) and [`public/_headers`](../public/_headers)
- **Canonical Repo Tooling (Issue #48):** [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs), [`scripts/mfc-lab-rollback.mjs`](../scripts/mfc-lab-rollback.mjs)
- **Mandatory Gates:** [`AGENTS.md`](../AGENTS.md) §6–§7 (`node scripts/run-gates.mjs`)
- **Last Verified Against Live Host:** `2026-12-14` (`main` `cb07a59`) — *production deployment requires an approved deployment window; do not deploy outside one.*

> **Operational scope & safety:** This runbook documents the verified static-SPA hosting topology and release procedures for MFC Lab only. Never embed secrets, tokens, or private credentials in repository files, `release-info.json`, or logs, and never modify unrelated host services (for example, `monitor-mfc.roleplayingtech.com` on the same server runs an independent stack and is strictly out of scope).

---

## 1. Verified Production Topology

| Layer | Configuration / Location | Notes |
|---|---|---|
| **Public Endpoint** | `https://mfc-lab.roleplayingtech.com/` | HTTP (`80`) redirects `301` → HTTPS (`443`, HTTP/2). ACME webroot `/.well-known/acme-challenge/` maps to `/var/lib/mfc-lab-acme`. |
| **Web Server** | `nginx.service` | Pure static SPA (`try_files $uri $uri/ =404`). No Node.js, PM2, or Docker runtime serves MFC Lab. |
| **Nginx Config** | `/etc/nginx/sites-available/mfc-lab.roleplayingtech.com` (enabled via `/etc/nginx/sites-enabled/`) + `/etc/nginx/conf.d/mfc-lab-cache-map.conf` | Enforces TLS, HSTS, strict zero-`unsafe-inline` CSP, immutable `/assets/*` caching, `no-cache` on root/manifests, `gzip_static on`, and `404` on `/_headers` & `*.map`. |
| **TLS & Renewal** | `/etc/letsencrypt/live/mfc-lab.roleplayingtech.com/fullchain.pem` (Let's Encrypt ECDSA) | Auto-renewed via `certbot.timer` (`webroot` + `renew_hook = systemctl reload nginx`). |
| **Active Serve Root** | `/srv/mfc-lab/current` → `/srv/mfc-lab/releases/<UTC-stamp>-<short-sha>` | Owned by `admin:www-data`; contains `dist/` minus `*.map` and `_headers`, non-secret `release-info.json`, plus pre-compressed `.gz` assets (`> 1024` bytes). |
| **Rollback Symlink** | `/srv/mfc-lab/previous` → prior release directory | Atomically maintained on every release swap after the first release; last `5` releases are retained under `/srv/mfc-lab/releases/`. |
| **Deploy Audit Log** | `/srv/mfc-lab/logs/deploy-history.log` | Appends UTC timestamp, release ID, commit SHA, gate run ID, and prior target per deploy or rollback. |
| **Source Checkout** | `/var/www/mfc-lab` (`main` tracking `origin/main`) | Single-owner directory for integration builds and deploys (parallel agents use isolated `git worktree`s). |
| **Host Hardware** | Linux x64, 2 vCPU, 3.7 GiB RAM (+8 GiB swap), virtual GPU | No hardware 3D GPU; Playwright Chromium runs with SwiftShader software WebGL2 (NOT real GPU evidence). |
| **Node.js Runtime** | `/home/admin/.local/node-v24.19.0/bin` (`v24.19.0`) | **Mandatory.** System `/usr/bin/node` (`v20.20.2`) violates `package.json` `engines.node` (`^22.12.0 \|\| >=24.0.0`) and breaks Vite 7 / Vitest 5. |
| **Deploy / Rollback Tools** | Repo canonical: `scripts/mfc-lab-deploy.mjs`, `scripts/mfc-lab-rollback.mjs`<br>Host installed: `/usr/local/bin/mfc-lab-deploy`, `/usr/local/bin/mfc-lab-rollback` (`root:root 0755`) | Host `/usr/local/bin/*` binaries are outside git and must be installed/updated by root/maintainer via `sudo install` (see §2.1). |

### Expected Live HTTP Headers & Negative Security Rules

Every production deployment must preserve parity with [`public/_headers`](../public/_headers) and [`scripts/smoke-static.mjs`](../scripts/smoke-static.mjs):

- **`GET /` (`index.html`) and `GET /release-info.json`:**
  - `HTTP/2 200`
  - `cache-control: no-cache, must-revalidate`
  - `strict-transport-security: max-age=31536000; includeSubDomains`
  - `x-content-type-options: nosniff`
  - `x-frame-options: DENY`
  - `referrer-policy: strict-origin-when-cross-origin`
  - `permissions-policy: camera=(), microphone=(), geolocation=()`
  - `content-security-policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; worker-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` (strict zero-`unsafe-inline`, zero-`unsafe-eval`)
- **`GET /assets/<hashed>.js` (including Web Workers `simulation.worker-*.js` / `compute.worker-*.js`) & `/assets/<hashed>.css`:**
  - `HTTP/2 200`
  - `cache-control: public, max-age=31536000, immutable`
  - `vary: Accept-Encoding` (serves pre-compressed `.gz` via `gzip_static on` when `Accept-Encoding: gzip` is sent)
  - All strict global security headers above (inherited from Nginx `server` block)
- **Blocked sensitive/metadata paths (must return `HTTP/2 404`):**
  - `/_headers`
  - `/assets/*.map` (`vite.config.ts` emits `sourcemap: 'hidden'`, `mfc-lab-deploy.mjs` excludes `*.map` during staging, and Nginx regex blocks `*.map`)

### Static Release Manifest (`release-info.json`)

Every release staged by [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs) writes a non-secret static JSON manifest at `<release-dir>/release-info.json` (served at `https://mfc-lab.roleplayingtech.com/release-info.json` with `no-cache, must-revalidate`):

```json
{
  "schema": "mfc-lab-release-info-v1",
  "sha": "<40-char-lowercase-git-commit-sha>",
  "shortSha": "<7-char-short-sha>",
  "releaseId": "<YYYYMMDDTHHMMSSZ>-<short-sha>",
  "deployedAtUtc": "<ISO-8601 UTC timestamp>",
  "gateRunId": "<gate-logs run stamp>"
}
```

It contains **zero host filesystem paths, usernames, tokens, or secrets**.

---

## 2. Host Runtime Setup & Updating `/usr/local/bin/mfc-lab-*`

Always activate Node 24 before running `npm`, `node`, `vitest`, `playwright`, or deployment scripts on the Linux host:

```bash
export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"
node -v   # must satisfy package.json engines.node (^22.12.0 || >=24.0.0)
```

[`scripts/run-gates.mjs`](../scripts/run-gates.mjs) and [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs) both enforce `package.json` `engines.node` immediately at startup and abort with remediation instructions if launched under `/usr/bin/node` (v20).

### 2.1 Updating Host `/usr/local/bin/mfc-lab-deploy` and `/usr/local/bin/mfc-lab-rollback` (`root:root 0755`)

> **Important status note:** The legacy bash helpers currently installed at `/usr/local/bin/mfc-lab-deploy` and `/usr/local/bin/mfc-lab-rollback` are owned by `root:root` (`0755`) outside git. Unprivileged agents do **not** modify `/usr/local/bin/*`. Until root/maintainer updates them, invoke `node /var/www/mfc-lab/scripts/mfc-lab-deploy.mjs` and `node /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs` directly.

Both [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs) and [`scripts/mfc-lab-rollback.mjs`](../scripts/mfc-lab-rollback.mjs) are **completely self-contained** (Node built-ins only, zero npm dependencies, zero relative imports) so root/maintainer can install them cleanly in either of two ways:

#### Option A — Direct `sudo install` (requires Node 24 first on `PATH`)
```bash
sudo install -o root -g root -m 0755 \
  /var/www/mfc-lab/scripts/mfc-lab-deploy.mjs \
  /usr/local/bin/mfc-lab-deploy

sudo install -o root -g root -m 0755 \
  /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs \
  /usr/local/bin/mfc-lab-rollback
```
*(Node 24 executes extensionless ESM files via `#!/usr/bin/env node`; ensure `/home/admin/.local/node-v24.19.0/bin` precedes `/usr/bin` in `PATH` because `/usr/bin/node` is v20.20.2.)*

#### Option B — `sudo install` to `/usr/local/lib/mfc-lab/` with Node-24 pinned wrappers (PATH-independent)
```bash
sudo install -d -o root -g root -m 0755 /usr/local/lib/mfc-lab
sudo install -o root -g root -m 0644 \
  /var/www/mfc-lab/scripts/mfc-lab-deploy.mjs \
  /usr/local/lib/mfc-lab/mfc-lab-deploy.mjs
sudo install -o root -g root -m 0644 \
  /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs \
  /usr/local/lib/mfc-lab/mfc-lab-rollback.mjs

sudo tee /usr/local/bin/mfc-lab-deploy >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
export PATH="/home/admin/.local/node-v24.19.0/bin:${PATH}"
exec /home/admin/.local/node-v24.19.0/bin/node /usr/local/lib/mfc-lab/mfc-lab-deploy.mjs "$@"
EOF

sudo tee /usr/local/bin/mfc-lab-rollback >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
export PATH="/home/admin/.local/node-v24.19.0/bin:${PATH}"
exec /home/admin/.local/node-v24.19.0/bin/node /usr/local/lib/mfc-lab/mfc-lab-rollback.mjs "$@"
EOF

sudo chmod 0755 /usr/local/bin/mfc-lab-deploy /usr/local/bin/mfc-lab-rollback
sudo chown root:root /usr/local/bin/mfc-lab-deploy /usr/local/bin/mfc-lab-rollback
```

Verify installation (read-only `--help` check):
```bash
ls -la /usr/local/bin/mfc-lab-deploy /usr/local/bin/mfc-lab-rollback
/usr/local/bin/mfc-lab-deploy --help
/usr/local/bin/mfc-lab-rollback --help
```

---

## 3. Pre-Deploy Checklist (Mandatory)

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
   echo "candidate_sha=$candidate_sha"
   ```
2. **Confirm no competing builds, previews, or test runners are active on `/var/www/mfc-lab`:**
   - Ensure no parallel agent or background task is writing to `dist/`, `node_modules/`, `gate-logs/`, or holding port `4173`.
3. **Run full local quality gates on the exact commit to deploy:**
   ```bash
   node scripts/run-gates.mjs
   # Add --xbrowser when Firefox/WebKit binaries are installed (explicit request requires both).
   # For performance profiling on a headless software-only host, run `npm run perf:baseline:sw`
   # separately (`scripts/perf-baseline.mjs` in default `--renderer both` or `--renderer hardware`
   # mode fails closed when no real hardware GPU is present — Issue #47).
   ```
   - Capture the **exact `summary.json` path** from the run directory printed on completion (e.g. `summary_json="/var/www/mfc-lab/gate-logs/2026-12-20T16-00-00-000Z-abc123/summary.json"`).
   - **NEVER** pass `gate-logs/LATEST` — [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs) explicitly rejects `LATEST` paths.
4. **Verify disk space and current release symlinks:**
   ```bash
   df -h /srv/mfc-lab
   ls -la /srv/mfc-lab/current /srv/mfc-lab/previous 2>&1 || true
   ls -lt /srv/mfc-lab/releases | head -n 8
   ```

---

## 4. Deployment Procedure (Exact-SHA Fail-Closed)

Execute as `admin` (no `sudo` required) during an approved deployment window, passing the exact 40-char commit SHA and the exact immutable `summary.json` path:

```bash
export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"

node /var/www/mfc-lab/scripts/mfc-lab-deploy.mjs \
  --sha "$candidate_sha" \
  --summary "$summary_json" \
  --repo /var/www/mfc-lab \
  --serve-root /srv/mfc-lab \
  --base-url https://mfc-lab.roleplayingtech.com
```

Once root/maintainer has installed the hardened scripts to `/usr/local/bin/mfc-lab-deploy` (§2.1), the equivalent short command uses the same defaults (`--repo /var/www/mfc-lab`, `--serve-root /srv/mfc-lab`, `--base-url https://mfc-lab.roleplayingtech.com`, `--remote origin`, `--branch main`, `--keep-releases 5`):

```bash
/usr/local/bin/mfc-lab-deploy \
  --sha "$candidate_sha" \
  --summary "$summary_json"
```

### What `scripts/mfc-lab-deploy.mjs` enforces (fail closed)
1. **Strict CLI & Node Engine Check:** Verifies Node satisfies `engines.node` (`^22.12.0 || >=24.0.0`), requires exact 40-char lowercase hex `--sha` and exact non-symlinked immutable `--summary` `.json` path (rejecting `LATEST` and symlinked summary files/dirs), and rejects `--link-node-modules` on any non-loopback URL.
2. **Full Gate Evidence Validation (`summary.json`):** Rejects deployment unless:
   - `allRequiredPassed === true`, `verifiedSha === <sha>`, `candidateSha === <sha>`, `dirtyTree === false`, `identityChanged === false`, `partialE2e === false`, and `identityChecks` includes clean `initial` + `final` checkpoints matching `<sha>`;
   - zero diagnostic bypass flags (`--skip-ci`, `--desktop-only`, `--grep`);
   - required core steps (`npm-ci`, `verify`, `smoke-static`, `smoke-static-browser`) and **all 5 required Chromium projects** (`desktop-chromium`, `tablet-landscape`, `tablet-portrait`, `mobile-portrait`, `mobile-compact`) all passed non-optionally (`code === 0`) with integer `passed > 0`, `unexpected === 0`, `flaky === 0`, and valid totals;
   - all mandatory device-coverage disclosures (`desktopChromium`, `mobileTabletEmulated`, `firefox`, `webkit`, `physicalMobileDevices`, `hardwareGpu`) are present and explicitly disclose emulation vs physical hardware.
3. **Repository, Remote Integrity & Serve-Root Lock:** Rejects any modified/staged/untracked file (`git status --porcelain=v1 -z --untracked-files=all`), hidden git index flags (`assume-unchanged`/`skip-worktree`), `HEAD` mismatch, or freshly fetched `origin/main` mismatch against `<sha>` — both before build **and** immediately before atomic swap (preventing TOCTOU races). Acquires an exclusive `<serve-root>/.deploy-lock` (shared with `scripts/mfc-lab-rollback.mjs` and released in `finally`) to prevent concurrent deploys/rollbacks.
4. **Clean Isolated Temporary `git worktree` Build:** Checks out exact `<sha>` into a fresh temporary `git worktree` (never packaging mutable working-tree `dist/`), validates `public/_headers`, runs clean `npm ci --no-audit --no-fund`, `npm run build`, and `npm run smoke:static`, and always removes the temporary worktree in `finally`.
5. **Immutable Staging & Atomic Swap:** Copies `dist/` excluding `*.map`, `_headers`, and dotfiles into `/srv/mfc-lab/releases/<UTC-stamp>-<shortSha>`, writes non-secret `release-info.json`, pre-compresses compressible assets `> 1024` bytes into `.gz` siblings, enforces `0755`/`0644` permissions, double-checks zero leaked `.map`/`_headers`, atomically swaps `/srv/mfc-lab/current` (and updates `/srv/mfc-lab/previous`), and appends to `/srv/mfc-lab/logs/deploy-history.log`.
6. **Live Post-Deploy HTTP/HTTPS Verification:** Verifies against `--base-url`:
   - `GET /release-info.json` → HTTP `200`, exact `sha`, `shortSha`, `releaseId`, `gateRunId`, `no-cache`, strict security headers;
   - `GET /` (and `/favicon.svg` when present) → HTTP `200`, exact MIME, `no-cache`, exact security headers matching `public/_headers` + HSTS (on `https://`), HTML references expected hashed entry JS;
   - `GET /assets/<entry>.js` (+ CSS) and every hashed Web Worker `/assets/*.worker-*.js` → HTTP `200`, `immutable` cache, `gzip` + `Vary: Accept-Encoding` on pre-compressed assets, strict security headers, zero `//# sourceMappingURL=`;
   - `GET /_headers` and `GET /assets/*.js.map` → HTTP `404`.
7. **Automatic Atomic Rollback on Verification Failure:** If any post-deploy check fails, re-validates the prior release as known-good (valid HTML, zero `.map`/`_headers`, valid `release-info.json` if present), atomically swaps `current` back to it (restoring `previous` cleanly so it never points to the failed release), logs `ROLLBACK_AUTO`, runs full post-rollback HTTP/header/CSP/asset/404 verification (`rollbackVerified: false` if server faults persist), and exits **non-zero**. Pass `--no-auto-rollback` only if you want manual rollback handling.
8. **Release Retention Pruning:** Only after live verification passes, prunes releases older than `--keep-releases` (`5`), never deleting `current` or `previous`.

### Immediate Post-Swap Check
```bash
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous
tail -n 5 /srv/mfc-lab/logs/deploy-history.log
```

---

## 5. Post-Deploy Verification Checklist

Complete **both** the live HTTPS `curl` verification (supplementing the deploy script's automated checks with HTTP→HTTPS redirect inspection) and the live Playwright browser check before marking deployment complete.

### A. Live HTTPS `curl` Verification (TLS, Release Manifest, Headers, Compression & 404 Guards)

```bash
BASE="https://mfc-lab.roleplayingtech.com"

# 1. HTTP -> HTTPS 301 redirect
curl -sI http://mfc-lab.roleplayingtech.com/ | head -n 5

# 2. Live release manifest identity (must match exact deployed SHA & releaseId)
curl -fsS "$BASE/release-info.json"

# 3. Root HTML status, no-cache, HSTS, security headers & strict zero-unsafe-inline CSP
curl -sI "$BASE/"

# 4. Extract active hashed entry JS asset from live HTML and verify immutable cache + gzip
ENTRY_JS=$(curl -s "$BASE/" | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' | head -n 1)
echo "ENTRY_JS=$ENTRY_JS"
curl -sI -H 'Accept-Encoding: gzip' "${BASE}${ENTRY_JS}"

# 5. Negative checks — both MUST return HTTP/2 404
curl -sI "$BASE/_headers" | head -n 1
curl -sI "${BASE}${ENTRY_JS}.map" | head -n 1
```

Expected pass criteria:
- HTTP redirects with `301` to `https://mfc-lab.roleplayingtech.com/`.
- `/release-info.json` returns `HTTP/2 200` with exact deployed `sha`, `releaseId`, and `gateRunId`.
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
- Mismatched or missing `/release-info.json`
- Non-200 status on `/` or any referenced `/assets/*` or Web Worker chunk
- Any `securitypolicyviolation` CSP error or missing security header
- Any uncaught runtime `pageerror` / console error or WebGL crash without 2D recovery
- Broken Band 1 Live Reference or Band 2 Dynamic Experiment calculation
- Severe layout breakage or inaccessible primary controls on desktop or mobile

### Instant Atomic Rollback (`scripts/mfc-lab-rollback.mjs`)

[`scripts/mfc-lab-rollback.mjs`](../scripts/mfc-lab-rollback.mjs) rolls back **only** to an explicitly identified known-good release (`--to previous` or `--to <release-id>`). Before modifying any symlink, it verifies the target resolves strictly inside `/srv/mfc-lab/releases/`, has a valid non-empty `index.html`, contains zero `.map` or `_headers` files, and (when present) has a valid `release-info.json` matching its release ID (while remaining backwards-compatible with pre-#48 releases on `/srv/mfc-lab/releases/` that predate `release-info.json`).

Executable by `admin` without `sudo`:

```bash
export PATH="/home/admin/.local/node-v24.19.0/bin:$PATH"

# 1. Inspect current, previous, and retained releases
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous
ls -lt /srv/mfc-lab/releases

# 2. Roll back to `previous` with live post-rollback HTTPS/header verification
node /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs \
  --to previous \
  --serve-root /srv/mfc-lab \
  --base-url https://mfc-lab.roleplayingtech.com

# Or roll back to a specific older retained release ID (with optional --expected-sha <40-hex>):
node /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs \
  --to <chosen-release-id> \
  --serve-root /srv/mfc-lab \
  --base-url https://mfc-lab.roleplayingtech.com

# 3. Verify active target switched and confirm audit log entry
readlink -f /srv/mfc-lab/current
readlink -f /srv/mfc-lab/previous
tail -n 5 /srv/mfc-lab/logs/deploy-history.log
```

*(Once `/usr/local/bin/mfc-lab-rollback` is updated via §2.1, invoke `/usr/local/bin/mfc-lab-rollback --to previous --base-url https://mfc-lab.roleplayingtech.com`. The existing legacy `/usr/local/bin/mfc-lab-rollback` also remains symlink-compatible with `/srv/mfc-lab/{current,previous}` until replaced.)*

Re-run Section 5B (live Playwright smoke) immediately after any rollback, and record the incident and faulty SHA in a GitHub issue before preparing a forward fix.

### Rollback Drill Procedure

Run a low-risk rollback drill after a new production release lands (note: a fresh single-release host does not have `/srv/mfc-lab/previous` until at least two releases have been deployed):

1. Record pre-drill targets:
   ```bash
   BEFORE_CUR=$(readlink -f /srv/mfc-lab/current)
   BEFORE_PREV=$(readlink -f /srv/mfc-lab/previous)
   echo "current=$BEFORE_CUR previous=$BEFORE_PREV"
   ```
   Abort the drill if `/srv/mfc-lab/previous` does not exist.
2. Execute verified rollback to `previous`:
   ```bash
   node /var/www/mfc-lab/scripts/mfc-lab-rollback.mjs \
     --to previous \
     --base-url https://mfc-lab.roleplayingtech.com
   ```
3. Verify `readlink -f /srv/mfc-lab/current` equals `$BEFORE_PREV`, and confirm `curl -fsS https://mfc-lab.roleplayingtech.com/release-info.json` (for #48+ releases) and `curl -sI https://mfc-lab.roleplayingtech.com/` serve the prior release cleanly.
4. Restore the latest release by rolling back to `previous` a second time (swapping `current` ↔ `previous` back to `$BEFORE_CUR`) with `--base-url https://mfc-lab.roleplayingtech.com`.
5. Confirm `readlink -f /srv/mfc-lab/current` equals `$BEFORE_CUR`, re-run Section 5 (`curl` + live Playwright smoke), and confirm `/srv/mfc-lab/logs/deploy-history.log` recorded both drill swaps cleanly.

---

## 7. Related Files & References

- [`AGENTS.md`](../AGENTS.md) — Mandatory agent harness, parallel-swarm isolation, mobile/touch, scientific/i18n, and production deployment gates
- [`docs/adr/0001-production-architecture-and-hosting.md`](adr/0001-production-architecture-and-hosting.md) — Static SPA hosting, CSP, and dependency lifecycle ADR
- [`public/_headers`](../public/_headers) — Canonical security & cache header policy
- [`scripts/run-gates.mjs`](../scripts/run-gates.mjs) — Local mandatory quality-gate runner with Node engine guard, low-core worker cap, and browser/device coverage disclosure
- [`scripts/mfc-lab-deploy.mjs`](../scripts/mfc-lab-deploy.mjs) — Exact-SHA fail-closed deployment script (isolated worktree build, `release-info.json`, live HTTP/CSP/worker verification, automatic atomic rollback)
- [`scripts/mfc-lab-rollback.mjs`](../scripts/mfc-lab-rollback.mjs) — Fail-closed atomic rollback script (`--to previous|<release-id>`, target integrity validation, post-rollback HTTP verification)
- [`scripts/smoke-static.mjs`](../scripts/smoke-static.mjs) — Standalone static HTTP + strict-CSP browser smoke verifier
- [`scripts/perf-baseline.mjs`](../scripts/perf-baseline.mjs) — Fail-closed WebGL2 renderer & multi-context resource-leak baseline harness (`--renderer hardware`/`both` fail closed without verified hardware GPU; `--renderer swiftshader` for software-only hosts)
- [`tests/harness/deploy-script.test.mjs`](../tests/harness/deploy-script.test.mjs) — Dependency-free end-to-end negative & positive tests for deploy & rollback tooling
- [`tests/harness/perf-baseline.test.mjs`](../tests/harness/perf-baseline.test.mjs) — Deterministic fixture tests for fail-closed renderer classification and retired-context / sustained-growth leak detection
- [`playwright.config.ts`](../playwright.config.ts) — Multi-device (`desktop-chromium`, `tablet-*`, `mobile-*`) and optional cross-browser (`firefox`, `webkit`) Playwright configuration
