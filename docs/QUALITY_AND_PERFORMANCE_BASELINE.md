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

1. **[Perf — High Impact] `ContactShadows` runs every frame (`frames={Infinity}` default) (`src/scene/StudioScene.tsx:282`):**
   - **Evidence:** `137` of `207` draw calls/frame (`66%`) on Air-Cathode (`131` of `197` on H-Cell) are offscreen shadow/FBO passes because both `<directionalLight castShadow>` and `<ContactShadows>` re-render every animation frame.
   - **Action:** Set `frames={1}` on `<ContactShadows>` (re-baking via a `key` only when topology/geometry/cameraPreset changes) to cut offscreen draw calls by ~`70` draws/frame and reduce SwiftShader / low-tier mobile GPU load substantially.
2. **[Perf — Medium Impact] `<Environment frames={1}>` re-bakes cubemap on 10 Hz playback ticks (`src/scene/StudioScene.tsx:240`):**
   - **Evidence:** During Band 2 live playback, draw calls jump by `+19` (Hardware `p95: 207 → 226`) to `+43` offscreen draws/frame (SwiftShader `p50: 207 → 250`, frame time `150.0 → 166.7 / 183.4 ms`) because inline `<Lightformer>` children trigger `<Environment>` re-renders when `StudioScene` receives new snapshots.
   - **Action:** Extract `<StudioLightingAndEnvironment />` wrapped in `React.memo` keyed strictly on `studioTheme`.
3. **[Resilience — Medium] Unprotected Manual `3D` Button & Probe Context Cleanup in No-WebGL Mode (`src/app/App.tsx:48-55, 314-323, 465`):**
   - **Evidence:** Automatic initial No-WebGL fallback to 2D SVG works with zero errors and zero 3D chunk fetches, but the header `3D` button remains enabled when `!isWebGLAvailable()` and `<LazyStudioScene>` lacks a React ErrorBoundary (manual click on `3D` in a WebGL-less browser would throw). Additionally, `isWebGLAvailable()` creates a probe `webgl2` context without calling `gl.getExtension('WEBGL_lose_context')?.loseContext()`.
   - **Action:** Disable the `3D` toggle with explanatory tooltip when WebGL2 is unavailable, wrap `<LazyStudioScene>` in a fallback ErrorBoundary reverting cleanly to 2D with `t.warnings.webglFallbackActive`, and explicitly release the probe context.
4. **[Test Harness — Medium] `playwright.config.ts` Port `4173` Reuse & Parallel SwiftShader Contention:**
   - **Evidence:** `reuseExistingServer: true` on hardcoded port `4173` silently reuses unrelated `vite preview` servers across concurrent worktrees. Running 2+ SwiftShader WebGL2 workers simultaneously doubled frame times (`150 → 283 ms`), slowed 30d seeks up to `9×` (`499 → 4,448 ms`), and triggered ~`23 s` Chromium SwiftShader GPU-process stalls across back-to-back 3D contexts.
   - **Action:** Pin `workers: 1` for SwiftShader E2E runs (or isolate 3D specs) and disable cross-process `reuseExistingServer` or use an env-configurable port.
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
