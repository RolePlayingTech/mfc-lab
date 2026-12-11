# ADR-0001: Production Architecture, Dependency Lifecycle & Static Hosting Readiness

- **Status:** Accepted (implements [GitHub Issue #15](https://github.com/RolePlayingTech/mfc-lab/issues/15))
- **Date:** 2026-12-11
- **Baseline Audited:** `main` at `96ce4236c5d7d58f2cb44c546c6d190f76e8fff7`
- **Benchmark Hardware & Runtime:** Windows 11 x64, AMD Ryzen 5 7640HS (6C/12T, 4.30 GHz) w/ Radeon 760M Graphics, 16.3 GB RAM, Node.js `v22.14.0`, npm `10.9.2`, Playwright Chromium `1.66.0` (rev 1259, headless SwiftShader Vulkan WebGL2).
- **Untested Environments (Explicit Caveat per `AGENTS.md` §6.3/§6.5):** Real hardware GPU desktop/mobile WebGL frame profiling, Firefox (not installed locally), Safari/WebKit (not installed locally), physical mobile devices, and remote TLS/HTTPS staging (no public deployment or paid infrastructure provisioned by this ADR).

---

## 1. Context & Decision Summary

MFC Lab is a browser-first, local-first interactive Microbial Fuel Cell laboratory serving research, education, and exhibition audiences (`EN` / `PL`). Before expanding into higher-fidelity Air-Cathode physics (L2 porous-anode reaction-diffusion, cathode ORR/GDL coupling, validation), Issue #15 required an evidence-based verification of the production stack, dependency security lifecycle, headless solver throughput, renderer strategy, and real static-hosting readiness.

| Layer | Decision | Evidence-Backed Rationale |
|---|---|---|
| **Frontend Build & Framework** | **Retain Vite SPA + React + strict TypeScript** (single package) | Vite is a build tool, not a runtime. Zero SSR value for an interactive WebGL2 + Web Worker workbench; verified sub-second cold load (`709–846 ms`) across `/`, `/mfc-lab/`, and `./` static deployments with strict zero-`unsafe-inline` CSP. |
| **Simulation Core** | **Retain Pure TypeScript `Float64` in Web Worker** (NO Rust/C++ WASM for L0–L2) | `src/simulation/*` has 0 React/Three/DOM imports and bit-identical 60-day chunking (`Δ = 0.0`). L1 60-day seek runs in **80–98 ms**; coupled 4-field L2 1D FVM prototype ($N=40$, `<0.014%` current error) runs in **0.35 ms** per operating point, **12.7 ms** per 30-pt polarization curve, and **2.72 s** for 60 days implicit — 10×–200× inside interactive budgets with `~1e-15` conservation. |
| **3D Renderer** | **Retain Three.js + R3F WebGL2 + 2D SVG fallback** | Universal browser & CI coverage; WebGPU/TSL stays a gated v0.3+ spike; Babylon.js rejected (high rewrite cost, zero physics gain); `vtk.js` reserved strictly for future L3/L4 imported volumetric CFD meshes. |
| **Dependencies & Security** | **Staged isolated upgrades (zero alpha/rc deps)** | Prod runtime had 0 CVEs; dev tooling had **6 `npm audit` vulnerabilities** (2 critical `tinypool`/`vitest`, 1 high `vite`, 3 moderate `esbuild`/`@vitest/mocker`/`vite-node`). **Stage 1A (landed):** `vite@^7.3.8`, `@vitejs/plugin-react@^5.2.0`, `vitest@^5.1.2`, `@types/node@^22.15.0`, `typescript@~5.9.3`, `engines` → **0 vulnerabilities**, stays on Rollup 4. **Stage 1B (landed):** `eslint@^10.16.0` toolchain removes deprecated `eslint@9.39.5`. **Stage 2** (React 19 / R3F 9 / Drei 10 / Three 0.187) deferred post-#1/#2 per §2.2. |
| **Production Static Hosting** | **Host-agnostic static HTTPS (`dist/`), NEVER `vite preview`** | Hardened with `sourcemap: 'hidden'`, Rollup `manualChunks` (`vendor-three`, `vendor-r3f`, `vendor-react`), `public/favicon.svg`, `public/_headers`, and `npm run smoke:static` standalone Node HTTP verification. Recommended targets: **Cloudflare Workers Static Assets** (public demos) or **Caddy / Nginx** (institutional/museum kiosks). |

---

## 2. Dependency Lifecycle, Licenses & Security Audit

### 2.1 Baseline Lockfile & Security Findings (`96ce423`)
- **Resolved footprint:** `326` lockfile packages (`83` prod, `243` dev); all permissive licenses (MIT, Apache-2.0, ISC, BSD-2/3-Clause, BlueOak-1.0.0, Python-2.0, CC-BY-4.0; `webgl-constants@1.1.1` has an unspecified lockfile license field and should retain its upstream MIT notice). Zero copyleft (GPL/AGPL) packages.
- **Production runtime (`npm audit --omit=dev`):** **0 vulnerabilities.**
- **Baseline dev tooling (`npm audit`):** **6 vulnerabilities (2 critical, 1 high, 3 moderate):**
  1. `tinypool@1.1.1` (Critical, via `vitest@2.1.9`): `GHSA-5gmw-xhrv-c9v3`, `GHSA-85c8-ppgw-ccpr` (prototype pollution gadget → RCE in worker/run options, `<=2.1.1`).
  2. `vitest@2.1.9` & `@vitest/mocker` (Critical + Moderate): `GHSA-5xrq-8626-4rwp` (CVSS 9.8, Vitest UI server arbitrary file read/exec, `<3.2.6`), `GHSA-82fw-gwwq-j7x9`, `GHSA-qxg6-89mg-rqv8` (`<4.1.12`).
  3. `vite@5.4.21` (High + Moderate + Low): `GHSA-587h-7wmj-h5pm` (High, `launch-editor` Windows `fs.existsSync` bypass, `<=6.4.3`), `GHSA-4w7w-66w2-5vf9`, `GHSA-v6wh-96g9-6wx3`, `GHSA-698v-4r3x-3vcv`, `GHSA-r825-w8mm-5pxw`, `GHSA-fx2h-pf6j-xcff`, `GHSA-rq7h-c2jc-7f22`, `GHSA-9jrq-w75r-8gcw`.
  4. `esbuild@0.21.5` (Moderate, via `vite@5.4.21`): `GHSA-67mh-4wv8-2f99` (CVSS 5.3, dev server CORS request leakage, `<=0.24.2`).
- **Additional lifecycle findings:** `eslint@9.39.5` is officially deprecated (maintenance-ended); `three-mesh-bvh@0.7.8` (transitive prod via `@react-three/drei@9.122.0`) is deprecated; 3 separate `zustand` major versions (`3.7.2`, `4.5.7`, `5.1.0`) coexist in the React 18 / R3F 8 tree; `package.json` lacked `engines` and declared `@types/node@^26.6.12` ahead of Node 22 LTS.

### 2.2 Peer-Compatibility Matrix & Staged Upgrade Plan (Zero Alpha/RC Policy)

| Stage | Packages | Rationale & Peer Constraints | Rollback |
|---|---|---|---|
| **Stage 1A (Implemented)** | `vite@^7.3.8`, `@vitejs/plugin-react@^5.2.0`, `vitest@^5.1.2`, `@types/node@^22.15.0`, `typescript@~5.9.3`, `engines: "^22.12.0 \|\| >=24.0.0"` | Resolves **6/6** `npm audit` advisories (`npm audit` → 0). `vite@7.3.8` retains mature Rollup 4 + esbuild `^0.27` (avoiding `vite@8` Rolldown migration risk). `vitest@5.1.2` removes `tinypool` and uses stable `std-env@^4.3.0` (whereas `vitest@4.1.12` pulls prerelease `std-env@^4.0.0-rc.1`). Pinning `typescript@~5.9.3` avoids breaking `typescript-eslint@8.75.0` (`peerDependencies: typescript >=4.8.4 <6.1.0`). | `git revert` + `npm ci` |
| **Stage 1B (Implemented)** | `eslint@^10.16.0`, `@eslint/js@^10.0.1`, `eslint-plugin-react-hooks@^7.1.1`, `globals@^17.15.0`, `typescript-eslint@^8.75.0` | Replaces deprecated `eslint@9.39.5` in an isolated commit with zero peer warnings, zero new prerelease packages, and clean `eslint src tests` pass without source changes. | `git revert` + `npm ci` |
| **Stage 2 (Deferred post-#1/#2)** | Atomic `react@^19.3.1`, `react-dom@^19.3.1`, `@types/react@^19.3.3`, `@types/react-dom@^19.3.0`, `@react-three/fiber@^9.8.2`, `@react-three/drei@^10.7.9`, `three@^0.187.0`, `@types/three@^0.187.0` | R3F 8 / Drei 9 are strictly locked to React 18 (`>=18 <19`), while R3F 9.8.2 / Drei 10.7.9 are locked to React 19 (`>=19 <19.4`). Reject alpha tracks (`R3F 10-alpha`, `Drei 11-alpha`). Resolves deprecated `three-mesh-bvh@0.7.8` and collapses duplicate `zustand` copies. Deferred until P0 scientific work (#1, #2) lands; requires full visual screenshot diff pass across both reactors and themes. | `git revert` + `npm ci` |
| **Stage 3 (Future)** | `vite@8` (Rolldown), `typescript@7` | Evaluate only after `typescript-eslint` supports TS 7 and Rolldown worker bundling matures. | N/A |

---

## 3. Frontend Framework Evaluation

| Criterion | **Vite SPA (Retained)** | **React Router v7** | **Next.js (App Router / Export)** | **Astro (Islands)** |
|---|---|---|---|---|
| **Static `dist/` portability** | Native; works at `/`, `/subpath/`, or `./` | Declarative mode identical to Vite; Framework mode adds SSR adapter | `output: 'export'` disables SSR/API/Image opt, adds `_next/` runtime overhead | Great for content sites; awkward for one stateful workbench |
| **3D Canvas + Web Worker** | First-class (`new Worker(new URL(..., import.meta.url), { type: 'module' })`), no hydration bugs | Same in SPA mode; Framework mode needs client guards | `'use client'` boundaries + SSR crashes on WebGL2/Worker | Single giant `client:only="react"` island (overhead without benefit) |
| **Code splitting** | Native Rollup `manualChunks` + `React.lazy()` | Route-based splitting (useful only with multiple top-level pages) | Automatic route splitting (~90 KB gz framework baseline) | Partial hydration per island (ideal for docs/SEO) |
| **Future Auth / API** | Clean static SPA calling any separate REST/JSON API | Same | Couples host to Node/Vercel/OpenNext | Clean static or server endpoints |
| **Migration cost** | **Zero** | Low (incremental declarative router if needed) | High | Medium |

**Decision:** Keep Vite SPA + React + TypeScript as a single package. Never SSR the 3D canvas merely for SEO. Add declarative `react-router` only if multi-route deep links are needed; publish public educational/SEO landing pages separately (e.g., static Astro site) if ever required.

---

## 4. Headless Solver Purity & L1 / L2 Performance Benchmarks

### 4.1 Solver Purity, Determinism & Worker Boundary Findings
- **Headless purity (`src/simulation/*`):** Verified **zero** imports of React, Three.js, DOM, or Worker globals, and **zero** calls to `Math.random()`, `Date.now()`, `fetch()`, `eval()`, or `new Function()`.
- **Determinism:** 60-day L1 integration (`8,640` substeps at `MAX_SUBSTEP_S = 600 s`) yields bit-identical final COD and biomass (`Δ = 0.0`) across `1`, `48`, and `1,440` chunks, with `|massBalanceResidualKg| ≤ 6.7e-15 kg` and `|voltageBalanceResidualV| ≤ 1.1e-10 V`.
- **Worker protocol refinements tracked for Issues #1 / #2 / L2:**
  1. Add `protocolVersion` and monotonic `requestId` / generation tokens to `src/worker/protocol.ts` to discard stale async replies during rapid slider edits.
  2. Replace full 360-point history re-cloning on every 100 ms tick (`95.4 KB` JSON, `structuredClone` `p50 = 0.79 ms`, `p95 = 4.82 ms`) with incremental delta appends or transferable `Float64Array` columns when L2 spatial fields and 60-day dense trajectories land.
  3. Move `handleQuickPairCompare()` (`src/app/App.tsx:110`) off the main UI thread into the Web Worker.

### 4.2 Real L1 Solver Benchmarks (Production `src/simulation/engine.ts`)
Bundled via `esbuild` and executed solo on Node `v22.14.0 --expose-gc` (Ryzen 5 7640HS, V8 JIT warmed):

| Benchmark | Air-Cathode Preset | H-Cell Preset | Target / Assessment |
|---|---:|---:|---|
| `evaluateCircuit()` (50,000 calls) | **19.6 µs/call** (`51,023/s`) | **10.9 µs/call** (`92,008/s`) | Instantaneous |
| `computePolarizationCurve()` (31 pts, n=1000) | **p50 0.086 ms** (p95 0.72 ms) | **p50 0.106 ms** (p95 1.27 ms) | ~150× faster than 16.6 ms frame |
| `computeSensitivityTornado()` (15 evals, n=1000) | **p50 0.054 ms** (p95 0.45 ms) | **p50 0.053 ms** (p95 0.25 ms) | ~300× faster than 16.6 ms frame |
| 30-day seek (4,320 substeps, 48 chunks) | **mean 72.7 ms** (p50 65.1 ms) | **mean 37.3 ms** (p50 28.3 ms) | **~825× faster** than 60 s budget |
| 60-day seek (8,640 substeps, 48 chunks) | **mean 80.2 ms** (`748 sim-d/s`) | **mean 98.2 ms** (`611 sim-d/s`) | Sub-100 ms full 60-day run |
| 60-day dense hourly (1,440 chunks) | **mean 123.2 ms** (p50 102.2 ms) | **mean 180.8 ms** (p50 160.5 ms) | Interactive |
| 100-config factorial sweep (4,700 solves) | **66.6 ms total** (p50 0.17 ms/cfg, heap Δ after GC `+0.001 MB`) | — | Zero memory leak |
| 10 consecutive 60-day runs (360-pt history) | **165 ms/run** (heap Δ after GC `+0.073 MB`, RSS `52.5 MB`) | — | Bounded memory |

### 4.3 Standalone L2 1D Porous-Anode Reaction-Diffusion Prototype Benchmarks
To evaluate TS-in-Worker vs Rust/C++ WASM objectively, we benchmarked a standalone 1D finite-volume prototype matching `docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md` §4–§5: 4 coupled nonlinear fields across carbon-felt thickness $L_a = 6.4\text{ mm}$ — substrate $S(x,t)$, dissolved crossover oxygen $C_{O_2}(x,t)$, solid potential $\phi_s(x)$, and pore-electrolyte potential $\phi_l(x)$ — solved via implicit Backward Euler + damped Newton-Raphson + $O(N)$ 4×4 block-tridiagonal Thomas algorithm over pre-allocated IEEE 754 `Float64Array` buffers, coupled to air-cathode ORR polarization and external load $R_{\text{ext}} = 150\,\Omega$.

| Mesh $N$ | $\Delta x$ [mm] | Rel. Err vs $N=320$ ($I$ / $P$) | Obs. Order $p$ | Warm Steady p50 / p95 | 30-pt Coupled Polarization | Implicit Step (`dt=600s`, 1k steps) p50 / mean | Proj. 30d / 60d Wall Time | Charge / Mass Rel. Err | TypedArray RAM / Heap Δ (post-GC) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 0.40 | `0.0190%` / `0.0381%` | — | **0.19** / 0.41 ms | — | — | — | `2.1e-16` / `7.5e-16` | — |
| 20 | 0.32 | `0.0189%` / `0.0378%` | — | **0.16** / 0.54 ms | 40.4 ms *(cold)* | **0.20** / 0.30 ms | **1.30 s** / **2.60 s** | `4.2e-16` / `9.2e-16` | `13.1 KB` / `+0.023 MB` |
| **40** | **0.16** | **`0.0137%` / `0.0274%`** | — | **0.35** / 0.68 ms | **12.7 ms** | **0.26** / 0.31 ms | **1.36 s** / **2.72 s** | **`0.0` / `8.6e-15`** | **`26.3 KB` / `+0.003 MB`** |
| 80 | 0.08 | `0.0042%` / `0.0084%` | `1.70` | **1.01** / 1.76 ms | **29.7 ms** | **0.56** / 0.63 ms | **2.70 s** / **5.40 s** | `2.1e-16` / `5.1e-15` | `52.5 KB` / `+0.024 MB` |
| 160 | 0.04 | `0.0008%` / `0.0016%` | `2.38` | **1.68** / 2.29 ms | **44.3 ms** | **1.12** / 1.23 ms | **5.30 s** / **10.59 s** | `2.1e-16` / `3.0e-15` | `105.0 KB` / **`0.000 MB`** |
| 320 | 0.02 | `0.0000%` (ref) | — | **3.03** / 5.49 ms | — | — | — | `4.2e-16` / `1.7e-15` | — |

*(Non-monotonic thickness sanity check at $N=40$: $L_a = 1.0, 3.2, 6.4, 12.7, 25.0\text{ mm}$ produced $735.2, 955.6, 1005.8, 1023.7, 1021.7\text{ mW/m}^2$ as deep-pore substrate depleted from $0.898$ to $0.0001\text{ kg/m}^3$.)*

### 4.4 Pure TypeScript Float64 vs Rust/C++ WASM vs GPU Compute Decision
- **Do NOT introduce Rust/C++ WASM for L0, L1, or L2.** Optimized TypeScript `Float64Array` in a Web Worker already achieves `<0.014%` discretization error ($N=40$), **0.35 ms** live slider updates (285× under 100 ms UX budget), **12.7 ms** 30-pt polarization sweeps, and **2.72 s** 60-day implicit runs with `~1e-15` conservation and zero GC leaks — while keeping one language, one build pipeline, and zero JS↔WASM marshaling overhead.
- **Trigger to revisit WASM:** Only if L3 (2D/3D PDE grids with `>5,000` coupled cells requiring sparse direct/Krylov solvers) or L4 (multi-thousand-run Monte Carlo / Bayesian calibration) causes optimized JS `Float64Array` worker execution to exceed **`>200 ms` per interactive update** or **`>15 s` per standard sweep**.
- **GPU Compute:** WGSL targets `f32` without universal cross-device `f64` support; keep GPU compute strictly optional for visualization (v0.3+ dense particles / ray-marched slices), never for authoritative Float64 conservation physics.

---

## 5. 3D Renderer Strategy

| Option | Browser & CI Support | Fit for MFC Lab | Verdict |
|---|---|---|---|
| **Three.js + R3F WebGL2 + 2D SVG fallback** | Universal desktop/mobile Chromium, Firefox, Safari, enterprise GPUs, headless Playwright SwiftShader | Matches parametric benchtop hardware, PBR acrylic/steel/carbon-felt, cutaway/exploded/microscope views, STL/OBJ export, accessible 2D fallback | **KEEP as default** |
| **Three.js `WebGPURenderer` + TSL** | Chrome 113+/Android 121+, Safari 26+, Firefox 141+ Windows/Apple Silicon (Linux & Firefox Android rolling/flagged; software CI lacks parity) | Useful only for dense GPU particles / 3D volumetric ray-marching beyond L1/1D-L2 | **DEFER to gated v0.3+ spike** (require real-GPU benchmark + browser parity) |
| **Babylon.js** | Comparable WebGL2/WebGPU | Full rewrite of `src/scene/` with zero scientific gain | **REJECT** |
| **vtk.js** | WebGL2 volumetric mesh viewer | Purpose-built for `.vti`/`.vtu`/ParaView CFD fields; poor fit for benchtop CAD reactor | **DEFER strictly to L3/L4** as optional secondary field viewer if CFD grids are imported |

---

## 6. Production Static Hosting Readiness & Hardening

### 6.1 Build Hardening & Bundle Split Results
Baseline monolithic `index-*.js` was **`1,183.54 kB` raw (`330.66 kB` gzip; Vite decimal `kB`)**, exceeding Vite's `900 kB` chunk warning, and `sourcemap: true` exposed **`3,924.34 kB` (`3.92 MB`)** of public `.map` files with `//# sourceMappingURL=` comments. Source-map attribution showed **84.3%** of `index-*.js` was the 3D stack (`three` 60.0%, `three-stdlib` 8.5%, `@react-three/fiber` + `react-reconciler` 8.7%, `src/scene` 3.0%, `@monogrid/gainmap-js` 2.8%, `@react-three/drei` 1.3%).

**Hardening applied in this ADR's implementation:**
1. **`vite.config.ts`:** Switched `build.sourcemap` from `true` to `'hidden'` (emits maps for optional private archival without embedding `sourceMappingURL` in public bundles) and added Rollup `manualChunks` separating `vendor-react`, `vendor-r3f`, and `vendor-three` (eliminating the `>900 kB` chunk warning and enabling immutable CDN caching of 3D libraries across app updates). *(Follow-up after parallel #1/#2 merge: wrap `StudioScene` in `React.lazy()` and lazy-import `STLExporter`/`OBJExporter` in `src/app/App.tsx` so 2D-fallback/mobile clients skip downloading `vendor-three` altogether.)*
2. **`public/favicon.svg` + `index.html`:** Added a lightweight relative-path SVG icon (`./favicon.svg`) to prevent `/favicon.ico` 404s on static hosts.
3. **`public/_headers`:** Added portable strict CSP & caching policy (no `COOP`/`COEP` since `SharedArrayBuffer` is unused; avoids breaking cross-origin museum/LMS embeds).
4. **`scripts/smoke-static.mjs` (`npm run smoke:static`):** Standalone Node HTTP static server (NOT `vite preview`) verifying HTTP 200, MIME types, hashed worker delivery, `immutable`/`no-cache` headers, zero `sourceMappingURL` leaks, zero `eval`/`new Function`/secrets, `404` on `*.map`/`_headers`, path-traversal rejection, and optional `--browser` Playwright strict-CSP check.

*(Exact measured post-hardening chunk sizes and verification outputs are recorded in §8.)*

### 6.2 Hosting Comparison & Deployment Recipes

| Dimension | **Cloudflare Workers Static Assets / CDN** | **Caddy / Nginx (Institutional / Museum Server)** |
|---|---|---|
| **Cost** | **$0/mo free tier**: unlimited static requests & bandwidth (up to 20,000 files, 25 MiB/file); $5/mo paid only if Worker scripts exceed 100k req/day | $0 marginal on existing lab/university server or ~$4–10/mo VPS |
| **TLS & Compression** | Automatic global edge TLS, HTTP/3, Brotli | Caddy: automatic Let's Encrypt HTTPS + HTTP/3 + zstd/gzip; Nginx: ACME/Certbot + gzip/brotli |
| **Headers & CSP** | `public/_headers` (do **not** set `run_worker_first` on static assets so requests stay free & unlimited) | Native `Caddyfile` / `nginx.conf` rules; explicitly return `404` for `*.map` and `_headers` |
| **Rollback** | Instant version rollback via Wrangler / Cloudflare Versions | Atomic symlink swap (`releases/<sha>` → `current`) or container image tag rollback |
| **Best Fit** | Public educational/exhibition demos | University intranets, air-gapped museum kiosks, or private lab hosting |

**Important deployment rule:** Never run `vite preview` as a public production server. Exclude `dist/**/*.map` from public CDN uploads (or block `*.map` with HTTP 404 at the web server) while keeping `.map` files privately archived if needed for error triage.

#### Caddy Reference (`Caddyfile`)
```caddyfile
mfc-lab.example.org {
  root * /srv/mfc-lab/current
  encode zstd gzip
  @blocked path *.map /_headers
  respond @blocked 404
  @immutable path /assets/*
  header @immutable Cache-Control "public, max-age=31536000, immutable"
  header {
    ?Cache-Control "no-cache, must-revalidate"
    X-Content-Type-Options "nosniff"
    X-Frame-Options "DENY"
    Referrer-Policy "strict-origin-when-cross-origin"
    Permissions-Policy "camera=(), microphone=(), geolocation=()"
    Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; worker-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  }
  file_server
}
```
*(In Caddy v2, the `?` prefix on `?Cache-Control` sets the default only when not already set by `@immutable`, preserving immutable caching on `/assets/*`.)*

#### Nginx Reference (`http` + `server` blocks)
```nginx
# Define in http {} so server-level add_header directives are inherited by all locations
map $uri $mfc_cache_control {
  ~^/assets/ "public, max-age=31536000, immutable";
  default    "no-cache, must-revalidate";
}

server {
  listen 443 ssl http2;
  server_name mfc-lab.example.org;
  root /srv/mfc-lab/current;
  index index.html;

  location ~* (\.map$|^/_headers$) { return 404; }

  add_header Cache-Control $mfc_cache_control always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header X-Frame-Options "DENY" always;
  add_header Referrer-Policy "strict-origin-when-cross-origin" always;
  add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; worker-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" always;

  location ^~ /assets/ {
    try_files $uri =404;
  }

  location / {
    try_files $uri $uri/ =404;
  }
}
```
*(In Nginx, placing `add_header` inside a `location` block cancels inheritance of all `server`-level `add_header` directives; driving `Cache-Control` via `map` at the `server` level guarantees all security headers apply on every response.)*

---

## 7. Architecture Evolution Triggers

Keep the frontend static and local-first until concrete product requirements justify each boundary:

1. **Local Research Persistence (IndexedDB):** *Trigger:* Saved runs, imported experimental CSV curves, or L2 spatial datasets approach `localStorage`'s ~5 MB ceiling (currently capped at 20 runs). *Action:* Add versioned IndexedDB behind a `RunStorageAdapter` interface while keeping portable JSON/CSV manifest export/import.
2. **Optional Separate Authenticated API + PostgreSQL + Object Storage (S3/R2):** *Trigger:* User accounts, cross-device lab notebooks, multi-researcher sharing, or embargoed/unpublished lab datasets. *Action:* Deploy a separate stateless authenticated API with strict tenant isolation & opt-in publication controls; the Vite SPA stays static and calls the API.
3. **Isolated Server Compute Jobs:** *Trigger:* L3/L4 2D/3D PDE or heavy Bayesian MCMC calibration exceeds browser interactive/memory limits (`>30–60 s`). *Action:* Queue isolated server jobs consuming the exact same versioned manifest schema and headless `src/simulation/` equations (or verified Python/SciPy reference fits) — never duplicate divergent model implementations.

---

## 8. Implementation Verification Record (`2026-12-11`, Stage 1A + Stage 1B + Build Hardening)

### Chunk Size Comparison (Before vs After Hardening, Vite Decimal `kB`)

| Asset | Baseline (`vite@5.4.21`, `sourcemap: true`) | Hardened (`vite@7.3.8`, `sourcemap: 'hidden'` + `manualChunks`) |
|---|---:|---:|
| `index.html` | `0.43 kB` (`0.29 kB` gz) | `0.75 kB` (`0.40 kB` gz) |
| `favicon.svg` | *missing (404 in headed browsers)* | `1.05 kB` (`image/svg+xml`) |
| `assets/index-*.css` | `13.82 kB` (`3.23 kB` gz) | `13.80 kB` (`3.23 kB` gz) |
| `assets/index-*.js` (app entry) | **`1,183.54 kB` (`330.66 kB` gz)** *(>900 kB warning)* | **`139.10 kB` (`37.28 kB` gz)** *(8.5× smaller app entry)* |
| `assets/vendor-react-*.js` | *(bundled in `index-*.js`)* | `145.89 kB` (`47.14 kB` gz) |
| `assets/vendor-r3f-*.js` | *(bundled in `index-*.js`)* | `142.64 kB` (`46.79 kB` gz) |
| `assets/vendor-three-*.js` | *(bundled in `index-*.js`)* | `752.21 kB` (`198.54 kB` gz) |
| `assets/simulation.worker-*.js` | `46.27 kB` raw | `46.32 kB` raw |
| Rollup `>900 kB` warnings | `1` | **`0`** |
| `//# sourceMappingURL=` in served JS | Present (leaked `3.92 MB` public `.map`) | **Absent (`sourcemap: 'hidden'`, `.map` returns `404`)** |

### Exact Verification Gates Executed
- **Lockfile footprint (like-for-like cross-OS `package-lock.json` entries):** baseline `96ce423` **`326`** total (`276` non-optional) → Stage 1A **`315`** total (`262` non-optional; Windows `npm ci`: `266` installed) → Stage 1B **`305`** total (`252` non-optional; Windows `npm ci`: `256` installed).
- `npm ci`: **exit 0** (zero peer-dependency errors, no `--legacy-peer-deps`).
- `npm audit`: **exit 0 — `0 vulnerabilities`** (prod & dev; down from 6 baseline dev advisories).
- Lockfile prerelease audit: **0 production prereleases**, **0 direct prereleases**, **0 newly introduced prereleases** (only the two pre-existing upstream transitive dev packages from `@vitejs/plugin-react` / `@babel/core` present on baseline `96ce423`: `gensync@1.0.0-beta.2` and `@rolldown/pluginutils@1.0.0-rc.3`, updated from `1.0.0-beta.27`).
- `npm run verify`: **exit 0** — `tsc --noEmit` (0 errors), `eslint src tests` (0 errors under ESLint 10.16.0), `vitest run tests/unit` (**2/2 files, 14/14 passed** in `528–537 ms`), `vite build` (`4.70–5.36 s`, 0 chunk warnings).
- `npm run smoke:static`: **exit 0** — standalone Node HTTP static server verified all 7 runtime assets, MIME types, `no-cache` vs `immutable` headers, `public/_headers` CSP & `! Cache-Control` detach rules, zero `sourceMappingURL`/`eval`/`new Function`/secrets, `404` on `.map`/`_headers`, and path-traversal rejection.
- Standalone static server + Playwright Chromium strict-CSP browser checks (`node scripts/smoke-static.mjs --browser`): **exit 0** across **root (`/`)**, **subpath (`--base /mfc-lab/`)**, and **relative (`--base ./` served at `/nested/demo/`)** — 0 CSP violations, 0 external network requests, 0 console/page errors, Web Worker `200`, mandatory 30-day seek & 2D fallback assertions passed.
- `npm run test:e2e`: **exit 0** (**1/1 passed** in `21.4–22.7 s`, 0 console/page errors; headless SwiftShader WebGL `p50 = 150.0 ms`, `p95 = 166.7 ms`).
- **Stage 1B (ESLint 10) status:** **Landed cleanly in Commit 2** (`eslint@^10.16.0`, `@eslint/js@^10.0.1`, `eslint-plugin-react-hooks@^7.1.1`, `globals@^17.15.0`, `typescript-eslint@^8.75.0`), removing the deprecated `eslint@9.39.5` warning with zero edits to `eslint.config.js` or `src/`.

