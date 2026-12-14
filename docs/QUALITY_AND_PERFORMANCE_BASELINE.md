# Quality, Cross-Browser & Performance Baseline (Issue #13)

- **Status:** Operationalized baseline (implements [GitHub Issue #13](https://github.com/RolePlayingTech/mfc-lab/issues/13) and `AGENTS.md` §6)
- **Date:** `2026-12-12`
- **Audited `main` Baseline:** `7b04ad8` (`fix(lab): harden worker seek/frozen-config invariants, WCAG SVG contrast, chart legends, and lazy chunk smoke (#2)`)
- **Automated Harnesses Added:**
  - `tests/e2e/quality-regression.spec.ts` — 5 focused cross-cutting Playwright regression tests complementing `tests/e2e/lab.spec.ts`
  - `scripts/perf-baseline.mjs` (`npm run perf:baseline`) — standalone static-server performance, draw-call, live-browser worker throughput, and post-GC memory/WebGL disposal harness

---

## 1. Test Environment, Hardware & Browser Coverage Matrix

### Host Hardware & Runtime
| Component | Observed Value |
|---|---|
| **OS** | Microsoft Windows 11 Pro (`Windows_NT 10.0.26300`, x64) |
| **CPU** | AMD Ryzen 5 7640HS w/ Radeon 760M Graphics (6 physical cores / 12 logical threads, 4.30 GHz) |
| **System RAM** | `15.19 GiB` usable (`15,927,668 KB`) |
| **Integrated GPU (Tested)** | AMD Radeon(TM) 760M (driver `32.0.11026.1`) via ANGLE Direct3D11 |
| **Discrete GPU (Not Selected)** | NVIDIA GeForce RTX 4050 Laptop GPU (driver `32.0.15.8186`, 4 GB VRAM) — not selected by default headless ANGLE adapter |
| **Node.js / npm** | `v22.14.0` / `10.9.2` |
| **Toolchain** | TypeScript `5.9.3`, Vite `7.3.8`, ESLint `10.16.0`, Vitest `5.1.2`, Playwright `@playwright/test 1.66.0` |

### Browser & Renderer Matrix (Honest Disclosure per `AGENTS.md` §6.3 & §6.5)

| Browser / Renderer | Status | Exact `WEBGL_debug_renderer_info` / Executable Evidence | Coverage |
|---|---|---|---|
| **Chromium `160.0.8195.19` (SwiftShader Vulkan — Software WebGL2)** | **TESTED** | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` (`isSoftwareRenderer: true`) | Full E2E (`6/6`), static browser smoke, perf & 5× leak baseline. **Software rasterizer — NOT real GPU evidence.** |
| **Chromium `160.0.8195.19` (AMD Radeon 760M — Hardware GPU)** | **TESTED** | `ANGLE (AMD, AMD Radeon(TM) 760M (0x000015BF) Direct3D11 vs_5_0 ps_5_0, D3D11)` (`isSoftwareRenderer: false`) | Cold 2D/3D load, idle/orbit/playback frame-time `p50`/`p95`, draw calls, live-browser 30d/60d worker seek, 5× topology+reset post-GC heap & WebGL disposal (`npm run perf:baseline`). |
| **Firefox** | **NOT TESTED (Unavailable)** | `%LOCALAPPDATA%\ms-playwright\firefox-1586\firefox\firefox.exe` absent on host | Do not claim Firefox compatibility until installed and verified. |
| **Safari / WebKit** | **NOT TESTED (Unavailable)** | `%LOCALAPPDATA%\ms-playwright\webkit-2405\Playwright.exe` absent; macOS/iOS Safari unavailable on Windows host | Do not claim Safari/WebKit compatibility until tested on WebKit/macOS/iOS. |
| **Physical Mobile Devices (iOS / Android)** | **NOT TESTED** | Verified via Chromium `390×844` viewport emulation only | Touch gestures, mobile GPU thermal throttling, and Safari iOS WebGL limits remain untested. |
| **Discrete Laptop GPU (RTX 4050)** | **NOT TESTED** | Headless ANGLE D3D11 bound the integrated AMD Radeon 760M adapter | Integrated Radeon 760M represents the conservative lower-tier desktop GPU bound on this machine. |

---

## 2. Exact Verification Gate Results (`7b04ad8` + Issue #13 Harnesses)

All local quality gates run cleanly without any CI-only dependencies:

| Command | Result | Exact Measured Output |
|---|---|---|
| `npm ci` | **PASS (exit 0)** | `255` packages installed, `256` audited, **`0 vulnerabilities`**, `17 s` |
| `npm run verify` | **PASS (exit 0)** | `tsc --noEmit` (`0` errors); `eslint src tests` (`0` errors/warnings under ESLint `10.16.0`); `vitest run tests/unit` (**`5/5` files, `39/39` tests passed** in `1.13 s`); `vite build` (`643` modules, `3.81 s`, `0` chunk warnings) |
| `npm run smoke:static` | **PASS (exit 0)** | Standalone Node HTTP server verified `10` eager+lazy runtime assets (`HTTP 200`), strict zero-`unsafe-inline` CSP, `immutable` vs `no-cache` headers, `sourceMapsBlocked: true` (`404` on `*.map` & `_headers`), path-traversal rejected |
| `node scripts/smoke-static.mjs --browser` | **PASS (exit 0)** | `browserVerified: true`, `0` CSP violations, `0` external network requests, `0` console/page errors, ES Module Web Worker `HTTP 200`, 30-day seek Band 1 invariance & 2D toggle verified |
| `npm run test:e2e` | **PASS (exit 0)** | **`6/6` tests passed** in `43.4 s` (`tests/e2e/lab.spec.ts` `41.5 s`, 30d seek `522 ms` + `tests/e2e/quality-regression.spec.ts` `5` suites: `1.2 s`, `4.7 s`, `3.3 s`, `14.0 s`, `1.3 s`), `0` console/page errors |
| `npx playwright test --workers=1` | **PASS (exit 0)** | **`6/6` tests passed** (`lab.spec.ts` solo `29.8 s`, 30d seek `499 ms`, SwiftShader `p50=150.0 ms`, `p95=166.6 ms`) |
| `npm run perf:baseline` | **PASS (exit 0)** | Both `swiftshader` (software) and `hardware` (AMD Radeon 760M D3D11) profiles passed all bundle, error, CSP, lazy-split, and post-GC leak gates (`0` console/page/CSP errors) |

### Focused Regression Suite Added (`tests/e2e/quality-regression.spec.ts`)
1. **Forced No-WebGL Fallback:** Mocks `HTMLCanvasElement.prototype.getContext` (`webgl2`/`webgl`/`experimental-webgl` → `null`) before app bootstrap; verifies automatic 2D SVG fallback (`canvas` count `0`), **zero** lazy 3D/exporter chunk network requests (`StudioScene`, `vendor-three`, `vendor-r3f`, `STLExporter`, `OBJExporter`), immediate Band 1 live-reference + 2D SVG updates without Play, Band 2 30-day seek with Band 1 invariance, Scene Source switching, Air-Cathode → H-Cell 2D rendering, and zero errors.
2. **Invalid Manifest Rejection & OCV (`∞ Ω`) Round-Trip:** Rejects malformed JSON, negative `externalResistanceOhm`, unknown `topology`, raw `null` OCV (corrupted `JSON.stringify(Infinity)`), and cathode-scoped `gdl` treatment on anode with user-facing validation messages and zero state corruption; exports an Air-Cathode `OCV (∞ Ω)` + `1600 mg/L` + `MnO₂` manifest, asserts `"externalResistanceOhm": "Infinity"`, mutates to H-Cell finite load, re-imports, and verifies exact restoration of OCV, topology, COD, and catalyst.
3. **Rapid `R_ext` Slider Sweeps & Stale-State Safety:** Freezes Band 2 at Day 10, fires a tight 12-value rapid resistance sweep ending at `650 Ω`, verifies zero snap-back across double settle windows, checks Ohm's-law consistency (`V / (j·A) ≈ 650 Ω` and `P ≈ V·j`) plus exact match against an isolated settle, and asserts Band 2 remains strictly frozen with drift banner visible.
4. **Dual-Reactor, Dual-Locale (`EN` ↔ `PL`) & Repeated Run/Reset Cleanup:** Verifies `<html lang="en">` / `<html lang="pl">` sync, Polish Band 2 playback/pause/reset (`Trwa` / `Wstrzymany` / `Gotowy`), 3 full Air-Cathode ↔ H-Cell + seek/play/pause/reset cycles (`6/6` physics sanity checks), and bounded DOM node count (`Δ ≤ 20`).
5. **Mobile `390×844` Responsive Layout, Accessibility & Keyboard 2D Inspection:** Asserts zero horizontal overflow (`scrollWidth <= clientWidth + 1`) across EN Band 1 (2D), Band 2, Explore mode, and PL; checks `aria-label` on header icon buttons (`Light Studio`, `Dark Graphite`, `Switch to 3D reactor view`), boolean `aria-pressed` on `.segmented` controls, and keyboard `Enter`/`Space` inspection + close of 2D SVG reactor components. (Note: `quality-regression.spec.ts` disables WebGL2 to avoid launching a second competing SwiftShader CPU rasterizer in parallel with `lab.spec.ts`; full 3D WebGL2 rendering, topology switches, and resource disposal are tested in `lab.spec.ts`, `smoke-static.mjs --browser`, and `scripts/perf-baseline.mjs`.)

---

## 3. Production `dist/` Bundle Breakdown (`vite@7.3.8`)

Measured directly from built `dist/` files with level-9 gzip (`scripts/perf-baseline.mjs`, decimal `kB`):

| Group / Asset | Raw Size | Gzip Size | Delivery Policy |
|---|---:|---:|---|
| **Eager Initial Shell (5 files)** | **`349.28 kB`** | **`100.44 kB`** | Loaded on every page visit |
| — `index.html` | `0.59 kB` | `0.36 kB` | `no-cache, must-revalidate` |
| — `favicon.svg` | `1.07 kB` | `0.53 kB` | `no-cache` |
| — `assets/index-DthMl5-5.css` | `24.40 kB` | `5.11 kB` | `immutable` |
| — `assets/index-DShg7apz.js` | `176.19 kB` | `46.72 kB` | `immutable` |
| — `assets/vendor-react-B6j6r59V.js` | `147.03 kB` | `47.71 kB` | `immutable` |
| **Web Worker (1 file)** | **`62.59 kB`** | **`16.97 kB`** | ES Module worker (`immutable`) |
| — `assets/simulation.worker-B1v0N0yy.js` | `62.59 kB` | `16.97 kB` | `immutable` |
| **Lazy 3D Studio Stack (3 files)** | **`926.22 kB`** | **`252.70 kB`** | **Skipped entirely in No-WebGL 2D fallback** |
| — `assets/StudioScene-CmGFQzsd.js` | `34.87 kB` | `9.15 kB` | `immutable` |
| — `assets/vendor-r3f-DGQqNCGp.js` | `142.64 kB` | `46.73 kB` | `immutable` |
| — `assets/vendor-three-M3dGWqBU.js` | `748.71 kB` | `196.82 kB` | `immutable` |
| **Lazy CAD Exporters (2 files)** | **`3.70 kB`** | **`1.64 kB`** | Loaded on demand on Export STL / OBJ click |
| — `assets/STLExporter-DS4PVGao.js` | `1.63 kB` | `0.81 kB` | `immutable` |
| — `assets/OBJExporter-C_3lhqLo.js` | `2.07 kB` | `0.84 kB` | `immutable` |
| **Total 2D / No-WebGL Initial Payload** | **`411.87 kB`** | **`117.41 kB`** | Verified `0` lazy 3D fetches |
| **Total 3D Studio Initial Payload** | **`1,338.09 kB`** | **`370.10 kB`** | `7.4%` of `5,000 kB` Roadmap budget |
| **All Runtime Assets Combined** | **`1,341.79 kB`** | **`371.75 kB`** | **PASS** (`13.4×` under `5,000 kB` budget) |
| *Hidden Source Maps (`8` `.js.map` files)* | *`4,232.04 kB`* | *`958.69 kB`* | *`sourcemap: 'hidden'`; blocked with HTTP `404`* |

---

## 4. Measured Runtime Performance: Hardware GPU vs Software SwiftShader

Measured via `npm run perf:baseline` against a standalone local static HTTP server (`1440×900`, `45` frames per scenario, `40` frames during active orbit drag, canvas scrolled strictly on-screen during playback).

### 4.1 Cold Load Timing
| Metric | SwiftShader (Software) | AMD Radeon 760M (Hardware D3D11) |
|---|---:|---:|
| Cold 2D No-WebGL ready (`.fallback-2d-svg` visible) | `141.6 ms` (`4` assets, `0` 3D chunks) | `144.1 ms` (`4` assets, `0` 3D chunks) |
| Cold 3D Studio canvas mounted (`networkidle` + `<canvas>`) | `695.8 ms` (`DCL 29 ms`) | `1,188.8 ms` (`DCL 76 ms`, includes cold D3D11 ANGLE init) |
| Lazy 3D chunk transfer (`StudioScene` + `r3f` + `three`) | `254.2 kB` (`21.0 ms` max fetch) | `254.2 kB` (`18.9 ms` max fetch) |

### 4.2 Frame-Time (`p50` / `p95`), Draw Calls & Triangle Load

| Scenario (Canvas On-Screen) | Hardware GPU `p50 / p95` (FPS) | Software SwiftShader `p50 / p95` (FPS) | Draw Calls / Frame `p50` (`p95`) | Main / Offscreen / Instanced Draws (`p50`) | Triangles / Frame (`p50`) | Roadmap Budget (`≤ 20 ms` p95 Desktop) |
|---|---:|---:|---:|---:|---:|---|
| **Air-Cathode Idle** (Flow) | **`16.7 / 16.7 ms`** (`59.9 / 59.9 fps`) | `150.0 / 150.1 ms` (`6.7 / 6.7 fps`) | `207` (`207`) | `70` / `137` / `14` | `243,838` | **PASS on Hardware GPU** *(software N/A)* |
| **Air-Cathode Orbit Drag** | **`16.7 / 16.7 ms`** (`59.9 / 59.9 fps`) | `149.9 / 150.1 ms` (`6.7 / 6.7 fps`) | `207` (`207`) | `70` / `137` / `14` | `243,838` | **PASS on Hardware GPU** |
| **Air-Cathode Band 2 Playback** (`10 Hz`) | **`16.7 / 16.7 ms`** (`59.9 / 59.9 fps`) | `166.7 / 183.4 ms` (`6.0 / 5.5 fps`) | `207` (`226` HW / `250` SW) | `70` / `137` HW (`180` SW) / `14` | `243,838` (`244,114` SW) | **PASS on Hardware GPU** *(see Bottleneck #2)* |
| **H-Cell Idle** (Flow) | **`16.7 / 16.7 ms`** (`59.9 / 59.9 fps`) | `150.0 / 166.7 ms` (`6.7 / 6.0 fps`) | `197` (`197`) | `66` / `131` / `12` | `223,790` | **PASS on Hardware GPU** |
| **H-Cell Band 2 Playback** (`10 Hz`) | **`16.7 / 16.7 ms`** (`59.9 / 59.9 fps`) | `166.7 / 200.0 ms` (`6.0 / 5.0 fps`) | `197` (`216` HW / `240` SW) | `66` / `131` HW (`174` SW) / `12` | `223,790` (`224,066` SW) | **PASS on Hardware GPU** |

### 4.3 Live-Browser Web Worker Seek Latency & Throughput (3 runs each, full UI round-trip)

| Topology & Horizon | Hardware GPU Latency `p50` (mean) | Hardware GPU Throughput | SwiftShader Latency `p50` (mean) | SwiftShader Throughput | Roadmap Budget (`30d ≤ 60 s`) |
|---|---:|---:|---:|---:|---|
| **Air-Cathode 30-day seek** | **`130.6 ms`** (`130.9 ms`) | **`229.7 sim-days/s`** | `624.2 ms` (`597.7 ms`) | `48.1 sim-days/s` | **PASS** (`459×` headroom on GPU) |
| **Air-Cathode 60-day seek** | **`178.6 ms`** (`174.4 ms`) | **`336.0 sim-days/s`** | `619.0 ms` (`617.8 ms`) | `96.9 sim-days/s` | **PASS** |
| **H-Cell 30-day seek** | **`127.6 ms`** (`117.0 ms`) | **`235.1 sim-days/s`** | `513.1 ms` (`510.1 ms`) | `58.5 sim-days/s` | **PASS** (`470×` headroom on GPU) |
| **H-Cell 60-day seek** | **`178.1 ms`** (`169.4 ms`) | **`336.9 sim-days/s`** | `651.5 ms` (`650.4 ms`) | `92.1 sim-days/s` | **PASS** |

*Key insight:* Under SwiftShader software rasterization, continuous CPU rendering saturates host threads and slows live-browser worker seek round-trips by **3.5×–4.8×** compared to running with Hardware GPU (`130.6 ms` vs `624.2 ms`), even though the solver runs inside a dedicated Web Worker.

---

## 5. Long-Run Memory, DOM & WebGL2 Resource Disposal Verification

After 1 warmup switch cycle (caching shared shader programs and geometries for both reactors), `scripts/perf-baseline.mjs` executed **5 full cycles** of `Air-Cathode ↔ H-Cell` topology switching, 30-day seeks, live Band 2 playback, and experiment resets, triggering `HeapProfiler.collectGarbage` before sampling CDP `Performance.getMetrics` and live WebGL2 object handles:

| Resource / Metric | Post-Warmup Baseline (HW) | After Cycle 5 (HW) | Cumulative Churn (HW) | Post-Warmup Δ (HW) | Post-Warmup Δ (SW) | Gate Budget | Status |
|---|---:|---:|---:|---:|---:|---:|---|
| `JSHeapUsedSize` (post-GC) | `12.649 MB` | `13.058 MB` | — | **`+0.409 MB`** | **`+0.379 MB`** | `≤ 15.0 MB` | **PASS** |
| DOM `Nodes` | `1,459` | `1,459` | — | **`0`** | `-40` | `≤ +50` | **PASS** |
| `JSEventListeners` | `265` | `265` | — | **`0`** | `-2` | `≤ +80` | **PASS** |
| WebGL2 `liveBuffers` | `325` | `325` | `5,486` created / `5,161` deleted | **`0`** | **`0`** | `≤ +10` | **PASS** |
| WebGL2 `liveVaos` | `186` | `186` | `3,569` created / `3,383` deleted | **`0`** | **`0`** | `≤ +10` | **PASS** |
| WebGL2 `livePrograms` | `17` | `17` | `73` created / `56` deleted | **`0`** | **`0`** | `≤ +2` | **PASS** |
| WebGL2 `liveTextures` | `10` | `10` | `10` created / `0` deleted | **`0`** | **`0`** | `≤ +4` | **PASS** |
| WebGL2 `liveFramebuffers` / `Renderbuffers` | `11` / `9` | `11` / `9` | `11` / `9` created | **`0` / `0`** | **`0` / `0`** | bounded | **PASS** |

Every extruded frame, tube wire, silicone tubing geometry, and R3F mesh buffer/VAO created across topology switches is disposed cleanly (`0` leaked GPU handles across `~3,255` post-warmup buffer allocations and `~2,070` VAO allocations).

---

## 6. Visual & UX Screenshot Inspection (`7b04ad8`)

All 7 Playwright visual checkpoints were captured from `7b04ad8` (`MFC_SCREENSHOT_DIR`) and inspected directly pixel-by-pixel:

1. **Band 1 Air-Cathode (`EN`, Light Studio, Legend open):** Crisp PBR acrylic walls, stainless tie rods, open-air PTFE/mesh cathode window, cyan e⁻ markers strictly on external wire, blue O₂ markers restricted to cathode exterior, 12-item legend unclipped, clear `Developed-biofilm reference state (65% X_max, feed COD) — snapshot, not steady state` disclosure and `Dominant constraint: Ohmic loss (79.2 mV)`.
2. **Band 2 Time Experiment (`EN`, Mature + E1 Day 8 intervention + 30d Fresh dashed overlay):** All 3 synchronized charts (`Electrical Output`, `Substrate & Biology`, `Efficiency & Cumulative Energy`) render cleanly with high-contrast legends, legible `E1` vertical intervention markers, conservation residuals (`-1.14e-15 kg`, `0.00 mV`), and `6/6` passing physics checks.
3. **Dark Graphite Cutaway H-Cell + Runs & Compare A/B:** High legibility on dark studio backdrop, clear PEM separator and aeration bubbles restricted to aerobic cathode chamber, clear A/B polarization curves and delta table.
4. **Polish (`PL`) Air-Cathode + Legend + Compare A/B:** Complete natural Polish strings (`Referencja na żywo`, `Straty omowe`, `wyłącznie przewód zewnętrzny`, `kationy (schematycznie)`), zero untranslated labels.
5. **Desktop 2D Fallback (`EN`, keyboard-selected component):** Clean accessible SVG diagram synchronized with Band 1 metrics (`635.5 mV · 4.24 mA · 1077.0 mW/m²`) and Part Inspector card.
6. **Mobile `390×844` Band 1 (2D) & Band 2:** Zero horizontal overflow, legible 2-column KPI grid, wrapped segmented controls, clean spacing and scroll layout.

---

## 7. Measured Bottlenecks, Defects & Actionable Follow-Ups

The following concrete findings were identified during baseline profiling, stress testing, and screenshot inspection (logged here for follow-up slices without modifying `src/` during Issue #13):

1. **[Perf — High Impact — RESOLVED] `ContactShadows` ran every frame (`frames={Infinity}` default) (`src/scene/StudioScene.tsx`):**
   - **Before (`a4f816b`):** `137` of `207` draw calls/frame (`66%`) on Air-Cathode (`131` of `197` on H-Cell) were offscreen shadow/FBO passes because both `<directionalLight castShadow>` and `<ContactShadows>` re-rendered every animation frame (`243,838` / `223,790` triangles/frame).
   - **Fix Implemented:** Extracted `React.memo`'d `StudioContactShadows` using `<ContactShadows frames={1}>` keyed strictly on static structural/layout properties (`topology`, `cameraPreset`, `visualMode`, `anodeMaterialId`, `geometry.{shape,widthM,heightM,depthM}`, `electrodeAreaM2`, `electrodeSpacingM`, `studioTheme`) — never on per-tick simulation snapshots. Re-renders in place (without unmounting via React `key`) so `@react-three/drei`'s internal `WebGLRenderTarget`s are reused with zero GPU texture/FBO leaks while baking one fresh contact shadow after each layout change.
   - **Measured Result:** Total draw calls dropped **`-50.7%`** on Air-Cathode (`207 → 102`) and **`-50.8%`** on H-Cell (`197 → 97`); offscreen draws dropped **`-76.6%`** (`137 → 32`) / **`-76.3%`** (`131 → 31`); triangles/frame dropped **`-50.0%`** (`243,838 → 121,916` / `223,790 → 111,892`) with `0` WebGL resource leaks.
2. **[Perf — Medium Impact — RESOLVED] `<Environment frames={1}>` re-baked cubemap on 10 Hz playback ticks (`src/scene/StudioScene.tsx`):**
   - **Before (`a4f816b`):** During Band 2 live playback, draw calls jumped by `+19` (Hardware `p95: 207 → 226` / `197 → 216`) to `+43` offscreen draws/frame (SwiftShader `p50: 207 → 250` / `197 → 240`, frame time `166.7 / 183.3–183.4 ms`) because inline `<Lightformer>` children triggered `<Environment>` re-renders when `StudioScene` received new snapshots.
   - **Fix Implemented:** Extracted `React.memo`'d `StudioEnvironment` accepting only the primitive `theme` prop with stable static `<Lightformer>` children.
   - **Measured Result:** Playback draw calls are now strictly flat across all 45 sampled frames (**`min = p50 = p95 = max = 102`** on Air-Cathode and **`97`** on H-Cell — **`0`** PMREM/cubemap re-bakes during playback; **`-82.2%`** offscreen playback draws on SwiftShader).
3. **[Resilience — Medium — RESOLVED] Unprotected Manual `3D` Button & Probe Context Cleanup in No-WebGL Mode (`src/app/App.tsx`, `src/scene/WebGLErrorBoundary.tsx`):**
   - **Before (`a4f816b`):** Automatic initial No-WebGL fallback to 2D SVG worked, but the header `3D` button remained enabled when `!isWebGLAvailable()`, `<LazyStudioScene>` lacked an ErrorBoundary, and `isWebGLAvailable()` did not release its temporary probe context.
   - **Fix Implemented:** `isWebGLAvailable()` now explicitly calls `ctx.getExtension('WEBGL_lose_context')?.loseContext()`; the header `3D` toggle is disabled (`disabled`, `aria-disabled="true"`, localized `t.warnings.webglFallbackActive` tooltip and status banner) when WebGL2 is unavailable; `<LazyStudioScene>` is wrapped in `WebGLErrorBoundary` (`src/scene/WebGLErrorBoundary.tsx`) recovering cleanly to `<Reactor2DFallback>` on runtime context failures. Covered by 2 Playwright regressions in `tests/e2e/quality-regression.spec.ts`.
4. **[Test Harness — Medium — PARTIALLY RESOLVED] `playwright.config.ts` Port `4173` Reuse & Parallel SwiftShader Contention:**
   - **Fix Implemented:** `playwright.config.ts` now supports `PLAYWRIGHT_PORT` (defaulting to `4173`) and sets `reuseExistingServer: !process.env.CI && !process.env.PLAYWRIGHT_PORT`, preventing cross-worktree preview server collisions. (Note: SwiftShader single-worker pinning remains optional via `--workers=1` when diagnosing contention.)
5. **[Visual / UX — Minor Polish]:**
   - `RunsCompareTab` narrow `Δ (B − A)` column wraps `%)` onto a second line (`+606.1 (+129` / `%)`) — add `white-space: nowrap` around percentage badges.
   - Polish `viewport-toolbar` wraps onto 2 rows at `1440px` due to longer labels (legible, slightly reduces above-the-fold KPI clearance).
   - Keyboard focus ring on the 2D SVG `<path>` external wire renders a wide rectangular browser outline spanning the chamber top; consider custom focus styling (`:focus-visible` stroke highlight).
   - Sanitize near-zero residual display (`Math.abs(v) < 1e-6 ? 0 : v`) in conservation ledgers so IEEE `-0.00 mV` cannot appear after floating-point cancellations.

---

## 8. Remaining Gaps & Honest Scope Limits

- **Cross-browser verification:** Firefox and Safari/WebKit have **not** been executed locally because their Playwright browser binaries (and macOS/iOS Safari) are not installed on this Windows host. Install with `npx playwright install firefox webkit` (and run Safari on macOS/iOS) before claiming cross-browser compatibility.
- **Physical mobile & discrete GPU verification:** Mobile responsiveness (`390×844`) is verified in headless Chromium emulation only; real Android/iOS GPU frame pacing (`p95 ≤ 40 ms` @ 30 fps) and discrete GPU profiling remain future gates.
- **Scientific model scope:** This baseline verifies code quality, solver conservation residuals, UI/worker invariants, and rendering/memory performance for the existing **illustrative L0/L1 model**; it does **not** constitute experimental calibration or validation (tracked in Issues #8 and #9).

---

## 9. 3D Rendering Optimization & No-WebGL Hardening — BEFORE (`a4f816b`) vs AFTER

Measured back-to-back in the same worktree on the same host (AMD Ryzen 5 7640HS, Windows 11 Pro, Node `v22.14.0`, Chromium `160.0.8195.19`) via `npm run perf:baseline` before and after optimizing `StudioScene.tsx` (`StudioContactShadows` `frames={1}` + `StudioEnvironment` `React.memo`), hardening `App.tsx` + `WebGLErrorBoundary.tsx`, and adding `PLAYWRIGHT_PORT` support in `playwright.config.ts`.

### 9.1 Frame-Time, Draw-Call & Triangle Comparison (Hardware GPU vs Software SwiftShader)

| Scenario (Canvas On-Screen) | Profile | Frame Time `p50 / p95` (BEFORE → AFTER) | Draws / Frame `p50 / p95 / max` (BEFORE → AFTER) | Main / Offscreen / Instanced `p50` (BEFORE → AFTER) | Triangles / Frame `p50` (BEFORE → AFTER) | Delta Summary |
|---|---|---:|---:|---:|---:|---|
| **Air-Cathode Idle** | Hardware (Radeon 760M D3D11) | `16.7 / 16.8` → **`16.7 / 16.7 ms`** | `207 / 207 / 207` → **`102 / 102 / 102`** | `70 / 137 / 14` → **`70 / 32 / 7`** | `243,838` → **`121,916`** | **`-50.7%` draws, `-76.6%` offscreen, `-50.0%` tris** |
| **Air-Cathode Orbit** | Hardware (Radeon 760M D3D11) | `16.7 / 16.7` → **`16.7 / 16.7 ms`** | `207 / 207 / 207` → **`102 / 102 / 102`** | `70 / 137 / 14` → **`70 / 32 / 7`** | `243,838` → **`121,916`** | **`-50.7%` draws, 60 FPS locked** |
| **Air-Cathode Playback** (`10 Hz`) | Hardware (Radeon 760M D3D11) | `16.7 / 16.7` → **`16.7 / 16.7 ms`** | `207 / 226 / 226` → **`102 / 102 / 102`** | `70 / 137 / 14` → **`70 / 32 / 7`** | `243,838` → **`121,916`** | **`-54.9%` peak draws, `0` PMREM re-bakes** |
| **H-Cell Idle** | Hardware (Radeon 760M D3D11) | `16.7 / 16.7` → **`16.7 / 16.8 ms`** | `197 / 197 / 197` → **`97 / 97 / 97`** | `66 / 131 / 12` → **`66 / 31 / 6`** | `223,790` → **`111,892`** | **`-50.8%` draws, `-76.3%` offscreen, `-50.0%` tris** |
| **H-Cell Playback** (`10 Hz`) | Hardware (Radeon 760M D3D11) | `16.7 / 16.7` → **`16.7 / 16.7 ms`** | `197 / 216 / 216` → **`97 / 97 / 97`** | `66 / 131 / 12` → **`66 / 31 / 6`** | `223,790` → **`111,892`** | **`-55.1%` peak draws, `0` PMREM re-bakes** |
| **Air-Cathode Idle** | Software (SwiftShader Vulkan) | `150.0 / 150.0` → **`116.6 / 116.7 ms`** | `207 / 207 / 207` → **`102 / 102 / 102`** | `70 / 137 / 14` → **`70 / 32 / 7`** | `243,838` → **`121,916`** | **`-22.3%` p50 frame time (`6.7 → 8.6 fps`)** |
| **Air-Cathode Orbit** | Software (SwiftShader Vulkan) | `149.9 / 150.1` → **`100.1 / 116.7 ms`** | `207 / 207 / 207` → **`102 / 102 / 102`** | `70 / 137 / 14` → **`70 / 32 / 7`** | `243,838` → **`121,916`** | **`-33.2%` p50 frame time (`6.7 → 10.0 fps`)** |
| **Air-Cathode Playback** (`10 Hz`) | Software (SwiftShader Vulkan) | `166.7 / 183.3` → **`116.7 / 133.4 ms`** | `250 / 250 / 250` → **`102 / 102 / 102`** | `70 / 180 / 14` → **`70 / 32 / 7`** | `244,114` → **`121,916`** | **`-59.2%` draws, `-82.2%` offscreen, `-30.0%` p50 FT** |
| **H-Cell Idle** | Software (SwiftShader Vulkan) | `150.0 / 283.4` → **`116.7 / 133.4 ms`** | `197 / 197 / 197` → **`97 / 97 / 97`** | `66 / 131 / 12` → **`66 / 31 / 6`** | `223,790` → **`111,892`** | **`-22.2%` p50 / `-52.9%` p95 frame time** |
| **H-Cell Playback** (`10 Hz`) | Software (SwiftShader Vulkan) | `166.7 / 183.4` → **`133.3 / 133.4 ms`** | `240 / 240 / 240` → **`97 / 97 / 97`** | `66 / 174 / 12` → **`66 / 31 / 6`** | `224,066` → **`111,892`** | **`-59.6%` draws, `-82.2%` offscreen, `-27.3%` p95 FT** |

### 9.2 Memory, WebGL2 Disposal (5× Switch + Reset Cycles), Bundle & Visual Parity

| Metric | BEFORE (`a4f816b`) | AFTER (Optimized) | Gate / Status |
|---|---:|---:|---|
| Hardware 5× Post-Warmup `JSHeapUsed` / `DOM` / `Listeners` Δ | `+0.414 MB` / `0` / `0` | **`+0.417 MB` / `0` / `0`** | **PASS** (`≤ 15 MB` / `≤ 50` / `≤ 80`) |
| Hardware 5× WebGL2 `buffers` / `textures` / `programs` / `VAOs` / `FBOs` Δ | `0 / 0 / 0 / 0 / 0` | **`0 / 0 / 0 / -3 / 0`** | **PASS** (`0` leaks; `liveVaos` flat at `183` across cycles 1–5) |
| SwiftShader 5× Post-Warmup `JSHeapUsed` / `DOM` / `Listeners` Δ | `+0.316 MB` / `-40` / `-2` | **`+0.150 MB` / `0` / `0`** | **PASS** |
| SwiftShader 5× WebGL2 `buffers` / `textures` / `programs` / `VAOs` / `FBOs` Δ | `0 / 0 / 0 / 0 / 0` | **`0 / 0 / 0 / -3 / 0`** | **PASS** (`0` leaks) |
| Bundle Gzip: 2D Initial / 3D Initial / All Runtime | `146.15` / `398.85` / `400.49 kB` | **`146.41` / `399.28` / `400.92 kB`** | **PASS** (`+0.43 kB` gzip; `12.5×` under `5,000 kB` budget) |
| Visual Parity (`Air-Cathode Light` & `H-Cell Dark Exploded` screenshots) | Baseline reference | **Identical contact shadows & PBR softbox reflections** | **PASS** (verified pixel-by-pixel; contact shadow re-bakes cleanly on H-Cell Exploded switch) |
| Console / Page / CSP Errors | `0 / 0 / 0` | **`0 / 0 / 0`** | **PASS** |

---

## 10. Post-P2, Scientific Audit, Showcase Mode & Issue #20 Reconciliation Verification (`2026-12-13`)

Measured on the same host (Windows 11 Pro, AMD Ryzen 5 7640HS, Chromium `160.0.8195.19`) after reconciling `origin/main` (`734e038`) with Issues `#10`, `#11`, `#12`, `#16`–`#19` and landing Issue `#20` fixes (off-thread terminable calibration & validation-preview workers, convergence/stale-report apply gating, weak held-out validation disclosure, and `AGENTS.md` remote-accessibility gate):

| Gate / Metric | Post-P1 Baseline (`6c3bb15`) | Post-P2, Showcase & Issue #20 (`main`) | Status / Delta |
|---|---|---|---|
| **Unit Tests (`vitest`)** | `118/118` (`12` files) | **`147/147` (`15` files)** | **PASS** (`+29` tests: `SCI-01`–`10`, Sweeps/LHS, Protocol v0.8, Issue #20 calibration/WLS/stale gates) |
| **Playwright E2E (`npm run test:e2e`)** | `14/14` | **`19/19` (`2.4 m`, `workers: 1`)** | **PASS** (`+5` P2, Showcase & Issue #20 off-thread calibration/preview E2E suites incl. No-WebGL guard) |
| **Strict Zero-`unsafe-inline` CSP** | Lab verified (`0` violations) | **Lab + Sweeps + LHS + Sync Dual + Band 2 + Showcase Ch 1–6 (`0` violations)** | **PASS** (`0` console/page/CSP errors) |
| **`npm audit --audit-level=low`** | `0` vulnerabilities | **`0` vulnerabilities** | **PASS** |
| **All-Runtime Gzip Bundle** | `515.0 kB` (budget `5,000 kB`) | **`667.27 kB`** (`2D-init 369.76 kB`, `3D-init 665.63 kB`) | **PASS** (`7.5×` under `5,000 kB` budget; includes `compute.worker` calibration/preview + lazy Showcase) |
| **Hardware GPU Air-Cathode Idle** (`AMD Radeon 760M D3D11`) | `16.7 / 16.7 ms` · `102` draws · `121,916` tris | **`16.7 / 16.7 ms` (60 FPS) · `100` draws (`71` main / `29` offscreen) · `88,912` tris** | **PASS** (`-27.1%` tris, `-2` draws despite PBR + hardware upgrade) |
| **Hardware GPU H-Cell Idle** (`AMD Radeon 760M D3D11`) | `16.7 / 16.8 ms` · `97` draws · `111,892` tris | **`16.7 / 16.8 ms` (60 FPS) · `106` draws (`78` main / `28` offscreen) · `75,170` tris** | **PASS** (`-32.8%` tris, 60 FPS locked) |
| **Software SwiftShader Air-Cathode Idle** *(auto-`eco`)* | `116.6 / 116.7 ms` · `102` draws · `121,916` tris | **`50.1 / 66.7 ms` (~20 FPS) · `70` draws (`0` offscreen) · `55,590` tris** | **PASS** (`-57.0%` p50 frame time on software rasterizer) |
| **Hardware Live-Browser Seek (`30d` / `60d`)** | `130.6 ms` / `178.6 ms` | **`126.36 ms` (`237.4 d/s`) / `148.58 ms` (`403.8 d/s`)** | **PASS** (`475×` under `60 s` budget) |
| **5× Switch+Reset Post-GC Leaks (HW & SW)** | `heap +0.417 MB`, `0` GPU leaks | **HW `heap +0.467 MB` · SW `+0.274 MB` · `DOM -24/-6`, `listeners 0`, `buffers/textures/programs/VAOs/FBOs = 0`** | **PASS** (`0` WebGL resource leaks) |
| **Untested Environments (Disclosed)** | Firefox, Safari/WebKit, physical mobile, remote HTTPS | **Unchanged — still untested locally** | Disclosed honestly |

---

## 11. 2026-12-14 Production Linux Host Baseline: Scientific Hardening, L2 Solver Speedup, Zero-Leak WebGL & Issue #25 Mobile Lab

Measured on the live production Linux host (`Linux 6.8.0-90-generic` x64, **2 vCPU**, **3.7 GiB RAM** + 8 GiB swap, Virtio virtual GPU, Node `v24.19.0`, Playwright Chromium `1259` headless **SwiftShader software WebGL2**) comparing pre-sprint `cb07a59` baseline against integrated `main` (`27c1aec`). Live production static HTTPS hosting is now active at **`https://mfc-lab.roleplayingtech.com/`** (HTTP/2, Let's Encrypt TLS, HSTS, strict zero-`unsafe-inline` CSP, atomic releases/rollback — see [`docs/OPERATIONS_DEPLOY.md`](OPERATIONS_DEPLOY.md)).

> **Honest environment & hardware disclosure:** All measurements in §11 use **2-vCPU Linux + SwiftShader software WebGL2** (NOT real GPU evidence) and **Playwright Chromium viewport/touch emulation** for `1024×768`, `768×1024`, `390×844`, and `360×740` (NOT physical iOS/Android hardware). **Firefox** (`firefox-1586`) and **WebKit** (`webkit-2405`) binaries are unavailable on this host, and physical-device GPU/thermal/battery checks for Issue `#25` remain explicitly pending.

### 11.1 Headless L2 Solver Speedup (Node `v24.19.0`, 2 vCPU, `carbon-felt` 8 mm, `N=40`, `R_ext=100 Ω`, warm JIT)

Zero accuracy loss: warm-start vs cold-start voltage parity verified **`≤ 8.6 × 10⁻¹³ V`** across `R_ext = 5..5000 Ω`.

| Workload | Baseline (`cb07a59`) | Optimized (`main`) | Speedup |
|---|---:|---:|---:|
| Single L2 solve (`includeProfile: true` cold / `false` warm 1% pert.) | `7.17 ms` | **`2.60 ms` / `1.09 ms`** | **`2.8×` / `6.6×`** |
| 21-pt L2 polarization + peak load refinement | `581.2 ms` | **`56.8 ms`** | **`10.2×`** |
| 7-day fresh L2 dynamic trajectory (`86,400 s × 7`) | `4,075.8 ms` *(local `4,377.7 ms`)* | **`615.2 ms`** | **`6.6×–7.1×`** |
| L2 Tier 1A calibration (`experimental-calibration.test.ts`) | `5,543 ms` *(5 s timeout)* | **`1,415 ms`** | **`3.9×`** |
| L2 Tier 1B calibration (`sci-audit-regressions.test.ts`) | `5,996 ms` *(5 s timeout)* | **`1,546 ms`** | **`3.9×`** |

### 11.2 Verification Gates, Bundle Split & 5× WebGL Disposal (`cb07a59` → `27c1aec`)

| Gate / Metric | Pre-Sprint Baseline (`cb07a59`, Linux 2 vCPU) | Integrated `main` (`27c1aec`, Linux 2 vCPU) | Status / Delta |
|---|---|---|---|
| **Unit Tests (`vitest --maxWorkers=1`, Node 24)** | `170/172` *(2 L2 calibration 5 s timeouts, 44.4 s)* | **`192/192` (`17/17` files, `25.67 s`, 0 timeouts)** | **PASS** (`+20` scientific/worker/i18n tests) |
| **Desktop E2E (`desktop-chromium`, 0 `.nth()`)** | `19/20` *(1 Analyze timeout)* | **`20/21` at `27c1aec`** *(test 1/21 mega-test hit 90 s at L318; timeout raised to 150 s for full gate rerun)* | Pending full rerun on updated SHA |
| **Emulated Mobile & Tablet E2E (`4` projects)** | `1` mobile-only test (`390×844`) | **`5/5` PASS (`1.2 m`)** across `tablet-landscape`, `tablet-portrait`, `mobile-portrait`, `mobile-compact` | **PASS** *(emulation only, NOT real hardware)* |
| **Strict Zero-`unsafe-inline` CSP & `npm audit`** | `0` CSP violations · `0` vulnerabilities | **`0` CSP violations · `0` vulnerabilities** | **PASS** |
| **Eager App Entry (`index-*.js`)** | `680.4 kB` raw / `186.1 kB` gzip | **`448.5 kB` raw / `133.1 kB` gzip** | **PASS (`-34.1%` raw / `-28.5%` gzip)** |
| **2D / No-WebGL Initial Payload (eager + workers)** | `382.8 kB` gzip | **`329.5 kB` gzip** (`0 B` `vendor-three` in Lab & No-WebGL Showcase) | **PASS (`-13.9%` gzip)** |
| **3D Initial / All-Runtime Gzip Payload** | `678.9 kB` / `680.6 kB` gzip | **`632.6 kB` / `717.5 kB` gzip** (budget `5,000 kB`) | **PASS (`7.0×` under budget)** |
| **Air-Cathode Idle (`frameloop="demand"`, SwiftShader)** | `p50=350 ms`, `p95=700 ms`, `70` draws | **`p50=16.7 ms`, `p95=16.7 ms`, `0` draws, `0` tris** | **PASS** (zero idle GPU churn) |
| **5× Switch+Reset WebGL Leak Gate (post-GC)** | **FAIL**: `buffers +263`, `programs +13`, `VAOs +69` (`7,259` buffers created) | **PASS**: **`buffers 0`, `textures 0`, `programs 0`, `VAOs 0`, `FBOs 0`**, `DOM 0`, `listeners 0`, `heap +0.612 MB` (`4,343` buffers created, **`-40.2%`**) | **PASS (`0` WebGL resource leaks)** |
| **Visual Inspection (13 + 5 v2 Screenshots)** | Clipped mobile labels, Ch3 overlap, blind mobile sliders, dot decimals in PL | Desktop EN/PL, Tablet `1024×768` 2-col split, Mobile `390×844`/`360×740` sticky KPI + unobstructed 3D peek, Showcase Ch3 6-chapter fit & PL decimal commas verified via `read_file` | **PASS** (0 console/page errors) |

### 11.3 Remaining Scientific & Platform Caveats (Honest Disclosure)

- **Scientific model scope:** Built-in presets remain **illustrative** until calibrated & validated on external wet-lab CSV datasets. Unmodeled mechanisms remain explicitly disclosed in the UI and [`docs/SCIENCE.md`](SCIENCE.md): separator cation-transport / pH-splitting power drop vs Liu & Logan (2004) (`F15`), global `4e⁻` / `1.229 V` thermodynamic reference for `2e⁻`/H₂O₂ & mixed ORR catalysts, *Shewanella* incomplete `4e⁻` lactate-to-acetate oxidation approximated by `12e⁻` complete oxidation, and `CO₂(aq)`/`HCO₃⁻` speciation shifts below `pH ~6.35`.
- **Platform & hardware coverage:** Live HTTPS production (`https://mfc-lab.roleplayingtech.com/`) is operational, while **Firefox**, **Safari/WebKit**, **physical iOS/Android mobile hardware** (`#25` real-device thermal/battery/touch checklist), and **real desktop GPU profiling on the latest commit** remain explicitly untested locally.
