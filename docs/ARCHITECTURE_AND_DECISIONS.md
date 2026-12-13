# Architecture, MESS-Simulations Audit & Dual-Mode Decisions

## Production architecture direction (2026-12-11, ADR-0001)
Retain Vite + React + TypeScript as the default production frontend, with Three.js/R3F WebGL2 and an accessible 2D fallback, and a portable headless Float64 simulation core behind a typed Web Worker protocol. Vite is a build tool, not a graphics or numerical runtime. Prefer static HTTPS deployment of the production dist artifact, not vite preview. Keep the current single package until a demonstrated need for multiple independently consumed packages. Public educational/SEO pages may be pre-rendered separately; add routing, authentication, persistence or a server-side compute service only when product needs justify them. Do not couple the solver to framework or graphics APIs.

The [Issue #15](https://github.com/RolePlayingTech/mfc-lab/issues/15) architecture, dependency-lifecycle, benchmark, and hosting review is recorded in [**ADR-0001: Production Architecture, Dependency Lifecycle, and Static Hosting**](adr/0001-production-architecture-and-hosting.md). **Stage 1A** (`vite@^7.3.8`, `@vitejs/plugin-react@^5.2.0`, `vitest@^5.1.2`, `typescript@~5.9.3`, `sourcemap: 'hidden'`, Rollup `manualChunks`, `public/favicon.svg`, `public/_headers`, and `npm run smoke:static`) and **Stage 1B** (`eslint@^10.16.0` toolchain) have landed with `0` `npm audit` vulnerabilities; **Stage 2** (`React 19 + R3F 9 + Drei 10 + Three 0.187`) remains deferred behind core scientific work. WebGPU, Rust/C++ WASM, and `vtk.js` remain optional future candidates gated by profiling and regression tests. No production deployment or paid infrastructure is authorized by this decision alone. See `AGENTS.md` for mandatory gates.


> **Polish version:** [`docs/pl/ARCHITEKTURA_I_DECYZJE.md`](./pl/ARCHITEKTURA_I_DECYZJE.md)  
> **Production ADR (Issue #15):** [`docs/adr/0001-production-architecture-and-hosting.md`](./adr/0001-production-architecture-and-hosting.md)  
> **Date:** `2026-12-10` (updated `2026-12-11`) | **Status:** Baseline decision note + ADR-0001

This document fulfills the decision-note requirement in [`AGENTS.md`](../AGENTS.md): it audits the pinned `Messai-io/MESS-Simulations` snapshot, compares candidate renderers and scientific models for the first vertical slice, and defines the dual-audience architecture (**Explore** for curious visitors / education vs. **Research Lab** for scientists / engineers) plus bilingual (`EN` / `PL`) support.

---

## 1. Upstream Audit: `Messai-io/MESS-Simulations`

- **Repository:** `https://github.com/Messai-io/MESS-Simulations`
- **Pinned Commit:** `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`
- **Local Snapshot:** [`vendor/mess-simulations/`](../vendor/mess-simulations/)
- **License:** `MIT` (`Copyright (c) 2025 MESSAI Community`; `CITATION.cff` lists Sam Frons, `@messai-io/mess-simulations` v0.1.0)
- **What it actually is:** A ~59 KB TypeScript **library** (1 math utility file + 14 React Three Fiber primitive-geometry components). It is **not** a runnable web application: there is no Vite/HTML shell, no state/time-stepping ODE solver, no Web Worker, no charts, and its `tsconfig.json` extends a missing upstream monorepo `../../tsconfig.base.json`.

### Verified Upstream Bugs & Scientific/Visual Flaws
1. **Unit Conversion Bug (`1000×` error):** `UnitConversions.amperePerM2ToMicroAmperePerCm2(am2)` computes `am2 / 10` instead of `am2 * 100` (`1 A/m² = 10⁶ μA / 10⁴ cm² = 100 μA/cm²`).
2. **Arrhenius Parameter Ambiguity:** `TemperatureDependence.arrhenius(temperature, activationEnergy = 6000)` computes `Math.exp(-activationEnergy * (1 / T - 1 / T_std))`, omitting the gas constant `R`. Thus `activationEnergy` is actually `Ea / R` in kelvin `[K]` rather than activation energy `Ea` in `J/mol`.
3. **No Dynamic Conservation Engine:** All functions in `scientific-calculations.ts` are stateless helper formulas. There is no COD mass ledger, no charge/electron conservation, no coupled polarization root solver, and `Biofilm.thicknessGrowth` is a closed-form heuristic rather than an integrated biomass state.
4. **3D Scene Issues:**
   - `ElectronFlowParticles.tsx` animates electrons flying directly through the aqueous chambers and proton-exchange membrane instead of strictly along the external circuit wire (contradicting electrochemistry and the visual encoding contract in `docs/ROADMAP.md`).
   - `BiofilmLayer.tsx` invokes `Math.random()` inside `useFrame()` every frame (causing jittering positions and non-deterministic visuals) and uses unseeded placement.
   - `ElectronFlowParticles.tsx` allocates new `THREE.Vector3` instances per particle per frame inside `useFrame()`.
   - `DualChamberReactor.tsx` contains hardcoded English `userData` labels and `as any` material/geometry disposal casts.

### File-by-File Verdict

| Upstream File | Verdict | Action for MFC Lab v0.1 |
| --- | --- | --- |
| `src/core/scientific-calculations.ts` | **Selective port with fixes** | Port `PHYSICAL_CONSTANTS`, `Electrochemistry` (`nernst`, `butlerVolmer`, `tafel`), `MassTransfer` (`monod`, `haldane`, `sherwood`), `pHDependence`, and `TemperatureDependence` into `src/simulation/` with canonical SI units, fixed `amperePerM2ToMicroAmperePerCm2`, explicit `Ea / R` (or `Ea` with `R`) signature, and unit tests. |
| `DualChamberReactor.tsx`, `MFCModel.tsx`, `ExternalCircuit.tsx` | **Structural/dimension reference only** | Rewrite cleanly in `src/scene/` with parametric physical dimensions, cutaway/exploded views, proper glass/fluid/carbon felt materials, localized labels, deterministic seeded geometry, and clean WebGL disposal. |
| `ElectronFlowParticles.tsx`, `BiofilmLayer.tsx`, `ProtonFlowVisualization.tsx` | **Do not reuse directly** | Replace with instanced/shader-driven visuals honoring the visual encoding contract (electrons strictly on external wire, deterministic seeded biofilm/microscope view, no per-frame allocations or `Math.random()`). |
| `AlgaeFuelCell`, `BenchtopReactor`, `MicrofluidicCell`, `NanowireMFCModel`, `StackedFuelCell`, `MECModel`, `MDCModel`, `MESModel` | **Park for post-v0.1 (v0.4+)** | Keep intact in `vendor/mess-simulations/` as future topology references; v0.1 focuses exclusively on one polished dual-chamber MFC. |

---

## 2. Renderer & Scientific Model Decision Note

### A. Renderer Decision: WebGL2 (Three.js + React Three Fiber + Drei) for v0.1
- **Options compared:**
  1. **WebGL2 via Three.js + React Three Fiber + Drei** (chosen for v0.1)
  2. **WebGPURenderer + TSL**
  3. **VTK.js**
- **Rationale:**
  - WebGL2 works reliably across desktop and mobile Chromium, Firefox, and Safari, and supports deterministic headless screenshots in Playwright without experimental browser flags.
  - A dual-chamber lab reactor needs clean PBR materials, cutaway clipping planes, camera focus transitions, instanced biofilm/flow markers, and an accessible 2D SVG/HTML fallback — all well-served by WebGL2 without complex WebGPU compute shaders.
  - Per `docs/RESEARCH.md`, WebGPU/TSL remains a future candidate (v0.3+ field ray-marching) only after a dedicated benchmark proves feature parity and hardware benefit. VTK.js is unnecessary until volumetric CFD grids are imported.

### B. Scientific Model Decision: Pure TS Float64 L0 + L1 Kernel in Web Worker
- **Options compared:**
  1. **Stateless upstream helpers (`MESS-Simulations` as-is)** — rejected: violates conservation laws and cannot simulate 30-day startup/depletion.
  2. **Pure TypeScript `Float64` L0 + L1 ODE/root-solver kernel in a Web Worker** (chosen for v0.1)
  3. **In-browser Rust/WASM or CFD solver** — rejected for v0.1: premature complexity and build overhead for a 2–4 state ODE system.
- **Rationale:**
  - **L0 (Analytic Benchmark):** Constant $E_{\text{oc}}$ and $R_{\text{int}}$ equivalent circuit ($I = E_{\text{oc}}/(R_{\text{int}} + R_{\text{ext}})$). Used for analytic verification tests, teaching basic Ohm's-law load matching ($P_{\max}$ at $R_{\text{ext}} = R_{\text{int}}$), and fast sanity checks.
  - **L1 (Well-Mixed Dual-Chamber MFC):** Deterministic fixed/substepped ODE integration tracking biodegradable COD mass ($S$), active anodic biomass ($X$), cumulative charge ($Q_e$), cumulative energy ($E_J$), and COD mass ledger in canonical SI units (`kg O₂-eq/m³`, `m³`, `m²`, `s`, `K`, `Ω`, `A`, `V`), coupled with a bracketed nonlinear current solver (Nernst + activation/ohmic/concentration overpotentials bounded by electron supply).
  - **Separation of concerns:** `src/simulation/` has zero imports from React, DOM, or Three.js and runs identically in Node (Vitest) and Web Workers. Render consumes immutable timestamped snapshots.

---

## 3. Dual-Audience Experience Architecture (`Explore` vs `Research Lab`)

Both audiences share **one deterministic physics worker** and **one 3D reactor scene** (Single Source of Truth). The educational mode never invents fake numbers or uncoupled particle physics; instead, it curates what is exposed and explains it visually.

| Aspect | Mode 1: **Explore (Tryb Edukacyjny)** | Mode 2: **Research Lab (Laboratorium Naukowe)** |
| --- | --- | --- |
| **Target audience** | Curious visitors, students, museum-style learners | Researchers, engineers, educators designing protocols |
| **Entry & framing** | Guided 4-step visual journey ("Wastewater → Biofilm → Electrons → Power"), plain-language explanations, analogies | Full scientific workbench with explicit SI units, fidelity badge (`L0` / `L1`), equation & assumptions inspector |
| **Controls** | Curated scenarios ("Reactor Startup", "Peak Power", "Feed Depletion") + 3–4 safe macro sliders (wastewater strength, load, temperature) | Full parameter panel, batch/continuous mode, material presets with provenance tags (`illustrative` / `literature`), scheduled timed interventions |
| **Visuals & overlays** | Clickable reactor anatomy cards, guided camera presets (Overview, Cutaway, Microscope Biofilm) | Same 3D scene + engineering overlays (loss breakdown, scale bars, polarization sweep mode, wireframe/cutaway) |
| **Charts & outputs** | Simplified live gauges (Power, Water Cleaned %, Lightbulb/LED analogy) + clean trend chart | Live time-series (`V`, `I`, `P`, `COD`, `X`), quasi-steady polarization curves (`I–V`, `P–I`), COD/charge conservation ledger, JSON manifest + CSV export |
| **Scientific honesty** | Prominent "Illustrative educational simulation" badge | Provenance, valid parameter range warnings, numerical residual/convergence status |

### Switching Modes & Languages (`EN` | `PL`)
- Top app bar provides instant **Mode Switch (`Explore | Research Lab`)** and **Language Switch (`PL | EN`)**.
- Switching between Explore and Research Lab preserves the active simulation state (or maps simplified preset choices cleanly to SI parameters) without resetting the physics unless the user explicitly resets.
- Bilingual support (`src/i18n/`) starts from Day 1 so all UI labels, reactor anatomy tooltips, parameter names, units, and warnings render natively in Polish and English.

---

## 4. Target Directory Layout & Next Milestones

```text
c:\repos\mfc-lab\
├── vendor/mess-simulations/     # Pinned unmodified MIT reference (dfe8c86f0279)
├── docs/
│   ├── ARCHITECTURE_AND_DECISIONS.md
│   ├── RESEARCH.md / ROADMAP.md / SCIENCE.md
│   └── pl/                      # Polish translations & architecture docs
├── src/
│   ├── i18n/                    # EN + PL strict typed dictionaries & locale helpers
│   ├── simulation/              # Pure TS L0/L1 physics kernel (zero DOM/Three deps)
│   ├── worker/                  # Web Worker host & typed snapshot protocol
│   ├── scene/                   # R3F 3D dual-chamber reactor, cutaway, micro view, 2D fallback
│   ├── features/
│   │   ├── explore/             # Educational guided UI
│   │   └── research/            # Scientific workbench UI, polarization & exports
│   ├── data/                    # Versioned presets with provenance metadata
│   └── app/                     # Root app shell, mode & language switcher
└── tests/
    ├── unit/                    # Numerical, unit, conservation & i18n tests
    └── e2e/                     # Playwright functional, visual & mobile tests
```

### Concrete Next Milestones
1. **Milestone A — App & Test Scaffold:** Completed (`package.json`, Vite + React + strict TypeScript + R3F + Drei + Vitest + Playwright + ESLint, single lockfile, `npm run verify` + `npm run test:e2e`).
2. **Milestone B — Pure TS L0 & L1 Engine + Worker:** Completed (`src/simulation/` + `src/worker/`, coupled COD-biofilm-Butler-Volmer L1 model for Dual-Chamber H-Cell & Air-Cathode MFC, mechanistic loss breakdown, sensitivity tornado, `MESS-Methods`-aligned physics checks, deterministic 30-day phase seek).
3. **Milestone C — Studio 3D Hardware + Open Catalogs + Workbench UI:** Completed (`src/scene/StudioScene.tsx`, `AirCathodeAssembly.tsx`, `DualChamberAssembly.tsx`, offline procedural HDRI lighting, Light/Dark Studio themes, `Static / Biofilm / Flow`, `STL`/`OBJ` CAD export, open `Messai-io` catalogs for 19 anodes / 12 cathodes / 10 treatments / 16 microbes / `p10–p90` corpus overlays, `Runs & Compare A/B`, `PL | EN`, 2D fallback).
4. **Milestone D — E2E, Visual Review & Performance Profiling:** Completed initial pass below; next phase focuses on held-out experimental calibration, real-GPU profiling across Firefox/Safari, and v0.3 1D biofilm reaction-diffusion.

---

## 5. v0.2 Studio Verification, Open Data Provenance & Measured Metrics (`2026-12-11`)

### Pinned Open-Source Data Catalogs Ingested
| Catalog | Upstream Repo | Pinned Commit SHA | License | Ingested Scope |
|---|---|---|---|---|
| `src/data/catalogs/materials.ts` | `Messai-io/MESS-Materials` | `98c71d689105f2c869d1dd2cbaf95deed54646f9` | `CC-BY-4.0` (+ Materials Project attribution) | 19 anodes, 12 cathodes, 10 surface treatments (normalized to SI `A/m²` and `Ω·m²`) + 4 membranes |
| `src/data/catalogs/microbes.ts` | `Messai-io/MESS-Microbes` | `fb8b5a50ecda422fc56bb052a4b5bf2482261945` | `MIT` | 15 electroactive anodic species + mixed wastewater consortium (T/pH envelopes & EET mechanisms) |
| `src/data/catalogs/corpusRanges.ts` | `Messai-io/MESS-Parameters` | `884827a65b6c0ea60c45273f352c37ac538aaf43` | `CC-BY-4.0` | Filtered, SI-normalized MFC `p10 / p50 / p90` reference bands (`voltage n=491`, `power density n=310`, `CE n=251`, `COD n=324`, `T n=401`, `pH n=262`) |

### Measured Verification & Performance Evidence
- **`npm run verify`**: `tsc --noEmit` (0 errors), `eslint src tests` (0 errors), `vitest run tests/unit` (**14/14 passed** in 54 ms — including unit-conversion regression, L0 analytic max-power, H-Cell vs Air-Cathode ohmic/catalyst differentiation, exact voltage ledger closure `< 1e-6 V`, 30-day mass balance residual `< 1e-12 kg`, speed-invariance determinism, sensitivity tornado, physics checks, and A/B deltas), `vite build` (5.79 s).
- **Production bundle size**: `index.js` `330.66 kB` gzip + `index.css` `3.23 kB` gzip + `simulation.worker.js` `46.27 kB` raw (~`348 kB` gzipped total vs `5 MB` target budget).
- **`npm run test:e2e` (Playwright Chromium 160 headless, software WebGL / SwiftShader)**: **1/1 full-journey suite passed (29.7 s)** with **0 console/page errors**, verifying both 3D scenes, `STL` binary export (`> 1 KB`), `JSON` manifest export, catalyst change response, `Cutaway`/`Exploded`/Dark theme, `d30` & `d10` deterministic phase seek, `Analyze` (Loss Breakdown, Polarization, 7-bar Tornado, 5/5 Physics checks), `Compare A/B`, `PL`/`EN` + `Explore` mode, and `2D` mobile (`390×844`) fallback.
- **Measured throughput & frame times**:
  - 30-day deterministic worker seek (48 sampled checkpoints + polarization + sensitivity): **`483–567 ms`** wall time (well within `≤ 60 s` budget).
  - Headless **software WebGL (SwiftShader CPU rasterizer)** frame time: `p50 = 166.7 ms`, `p95 = 183.4 ms`. *(Software-renderer CI baseline only; hardware GPU desktop/mobile 60/30 fps profiling across Chromium/Firefox/Safari remains an explicit follow-up gate.)*
- **Limitations & scientific honesty**: L1 electrochemistry and microbe/material scaling remain **illustrative reduced-order models**; no predictive claim for real wastewater performance is made prior to calibration against held-out experimental polarization and time-series datasets. See the [Issue #1 sensitivity, control-causality and solver consistency audit](audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md) for the quantitative baseline matrix, control classification, and D1–D10 remediation record.

---

## 6. UX Note: Model-Fidelity Selector in the Research Lab (2026-12-12)

**Status: selector UI implemented in the dedicated change; runtime verification and integration subject to AGENTS.md quality gates.**

The `L0 / L1 / L2` selector chooses the **model's level of detail and physical scope**, not the operating conditions of the fuel cell. The interface should communicate that distinction explicitly.

### Proposed labels

| Level | UI label | Meaning |
| --- | --- | --- |
| `L0` | **L0 – Simplified Circuit** | Analytical equivalent circuit `E_oc / R_int`; an electrical benchmark without biology, electrode kinetics, or transport. |
| `L1` | **L1 – Biology & Electrochemistry** | A lumped, well-mixed model coupling COD, biomass/biofilm, Monod kinetics, Butler–Volmer kinetics, and electrochemical losses; no spatial fields inside the anode. |
| `L2` | **L2 – 1D Spatial Anode Model** | Extends L1 with finite-volume spatial calculations (FVM): substrate and oxygen profiles, solid- and liquid-phase potentials, and local current density inside the porous anode. |

### UI presentation rules

- Add a visible **“Model level”** label immediately above the L0/L1/L2 selector. Do not blindly rename the entire **“Operating Conditions”** card to “Model Level”: the card also contains batch/continuous mode and external-load resistance. If one shared card heading is preferred, consider **“Model & Operating Conditions”**.
- Add short descriptions or contextual tooltips for each level, explaining both what it includes and its key limitations (especially the absence of spatial gradients in L1).
- Keep parameter provenance visible, but separate it clearly from model fidelity. **“Illustrative” / “Literature” / “Calibrated” describes parameter provenance/status, not an L0/L1/L2 level**; it must not look like another simulation mode.
- Recommended starting point for typical work: **L1**. L0 remains the simple analytical/electrical benchmark, while L2 is the research mode for studying transport and porous-anode geometry.
- Do not imply that a higher level automatically produces a more realistic result. Greater model detail does not replace validation; parameters marked illustrative still produce illustrative results, including in L2.

---

## 7. P2 Research Suite, Procedural 3D & Single-Canvas Showcase Architecture (`2026-12-12`)

- **Dual-Worker Separation (`src/worker/simulation.worker.ts` + `src/worker/compute.worker.ts`):**
  - `simulation.worker.ts` uses self-scheduling `setTimeout` ticks (preventing L2 `setInterval` stacking), preserves future scheduled interventions across backward `expSeek`, splits RK4/L2 integration steps strictly at intervention timestamps (`< 1e-5` speed invariance across `1×..43200×` & seek), and supports `expReplayProtocol` / `expLoadProtocolManifest` (`schemaVersion: '0.8.0'`).
  - Heavy batch workloads (Issue #10 1D/2D sweeps, controlled material matrices, Triangular LHS uncertainty, and synchronized dual-reactor evaluations) run in a dedicated chunked `compute.worker.ts` yielding via `setTimeout(0)` with immediate job cancellation so live Band 1 sliders and Band 2 ticks remain sub-20 ms responsive.
- **Offline Procedural PBR & Live 1D L2 Cross-Section (`src/scene/`):**
  - `ProceduralTexturePool` generates bounded LRU offscreen Canvas albedo/bump/roughness/alpha sets (`high: 512`, `balanced: 256`, `eco: 128`) with strict `.dispose()` lifecycle, differentiating all electrode structure classes (`cloth`, `felt`, `brush`, `planar`, perforated metallic `stainless-mesh`, Voronoi `foam`, `granular`, `paper`) alongside PMMA acrylic panels, OLED precision load box, EPS biofilm layer, dynamic `cm`/`mm`/`µm` scale bar, and `L2FieldSlice3D` mapping exact 40-node solver profiles (`S(x)`, `O₂(x)`, `j_F(x)`, `φ_s`, `φ_l`) without ever fabricating fields in L0/L1.
- **Dedicated Single-Canvas Lazy Showcase Mode (`src/features/showcase/`):**
  - Strictly `React.lazy`-loaded ONLY when `mode === 'showcase'` (verified zero 3D/Showcase chunk fetches in Lab or No-WebGL 2D fallback); reuses the exact same `useSimulationWorker` and persistent `StudioScene` `<Canvas>` via `ShowcaseDirectorState` (`0` duplicate WebGL contexts, `0` duplicated equations) across 6 bilingual (`EN`/`PL`) interactive chapters, clearly badged schematic micro-EET views, 3D spatial loss pins, and real-worker 30-day startup timelapses.
