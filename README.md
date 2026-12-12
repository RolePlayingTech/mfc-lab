# MFC Lab

> **English** | **[Polski (README.pl.md)](README.pl.md)**

**An interactive 3D laboratory for turning wastewater into electricity — and understanding why it works.**

MFC Lab is a browser-first, local-first virtual laboratory for microbial fuel cells (MFCs). It combines interactive scientific visualization with a reproducible, unit-aware, progressively validated simulation engine — accessible for curious visitors and transparent enough for researchers to inspect.

**Status (`2026-12-12`, P0, P1 & P2 milestones complete):** All **P0** (`#1`, `#2`, `#15`, `#16`), **P1** (`#3`–`#9`, `#13`, `#17`), and **P2** (`#10`, `#11`, `#12`, `#18`, `#19`) issues are implemented, independently verified, and closed; deferred **P3** (`#14`) remains open. Built-in presets remain **illustrative** until calibrated and validated against held-out experimental datasets; untested environments (**Firefox**, **Safari/WebKit**, **physical mobile devices**, and **remote TLS/HTTPS staging**) are explicitly disclosed.

## Quick start

```bash
npm ci                    # clean lockfile install (Node >=22.12 || >=24, 0 npm audit vulnerabilities)
npm run dev               # local dev server (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (143 unit tests) + Vite 7 build
npm run smoke:static      # standalone Node HTTP static-hosting & strict CSP verification (not vite preview)
npm run test:e2e          # Playwright end-to-end & visual verification (18 tests)
npm run perf:baseline     # dual-profile Hardware GPU + SwiftShader frame-time, bundle & WebGL leak check
```

## Implemented capabilities

- **Three modes sharing one deterministic simulation core (`Explore` | `Research` | `Showcase`, `EN` / `PL`):**
  - **Band 1 — Live Developed-Biofilm Reference Lab:** immediate voltage, current density, power density (`P/A_a`, `P/A_c`, `P/V`), instantaneous CE, polarization, diagnostics, and synchronized 3D/2D reactor updates on every parameter edit (explicitly labeled as a developed-biofilm reference snapshot, not a computed steady state).
  - **Band 2 — Optional Time-Dependent Experiment (`schemaVersion: '0.8.0'`):** frozen configuration snapshot with selectable `fresh` / `partial` / `mature` inocula, `7/14/30/60 d` durations, speed-invariant RK4 playback (`< 1e-5` across `1×..43200×` & seek with exact event-boundary splitting), immutable future intervention schedules across backward seek, distinct **Replay Protocol** vs **Reset (Same Settings)**, and reproducible v0.8 Protocol JSON export/import.
  - **Dedicated Showcase / Presentation Mode (`Showcase` / `?mode=showcase`):** strictly lazy-loaded fullscreen presentation mode reusing the single persistent `StudioScene` WebGL canvas & simulation worker across 6 bilingual (`EN`/`PL`) story chapters — Hero Overview, Exploded/Cutaway Anatomy, Macro-to-Micro EET Journey (explicitly badged qualitative schematic view), 3D Spatial Voltage-Loss Callouts with live `R_ext` matching, Live L2 1D Porous-Anode Cross-Section, and real-worker 30-Day Biofilm Startup Timelapse — plus Clean Slide (`H`), Fullscreen (`F`), and opt-in Exhibition Auto-Loop.
- **Simulation kernel (`L0` / `L1` / `L2`, 100% pure TypeScript `Float64` in dual Web Workers):**
  - **Topologies:** Single-chamber **Air-Cathode MFC** (membraneless or optional hot-pressed separator/PEM) and **Dual-Chamber H-Cell (PEM)**.
  - **Fidelity ladder:** `L0` analytic circuit benchmark, `L1` coupled well-mixed MFC, and **`L2` 1D porous-anode finite-volume reaction-diffusion/potential solver** (`N = 40`, `Float64Array`, 4×4 block-Thomas Newton–Raphson with live computed `S(x)`, `O₂(x)`, `j_F(x)`, `φ_s(x)`, and `φ_l(x)` profiles, conserved biofilm mass across $L_a$, exposed outer-face reaction, and propagated anode surface treatments).
  - **Evidence-backed catalogs & physics:** versioned SI provenance schema (`catalogSchemaVersion 1.0.0`, no BET `sqrt(SSA)` distortion), unified `n = 1` anodic & `n_rds = 1` cathodic ORR Butler–Volmer kinetics, diminishing-utilization loading curves, two-film gas/liquid GDL O₂ transport & flooding, independent anode/cathode projected areas, Arrhenius `σ(T)` / `i₀(T)` (`conductivityBasis`), shared literature-cited substrate-specific Nernst thermodynamics (`acetate`, `lactate`, `glucose`, `wastewater`), half-cell `SHE` / `Ag/AgCl` closure, split H-Cell `catholytePh`, live `maxUptakeRatePerS`, stoichiometrically closed 3-pathway COD balance (`codFluxFaradaic + codFluxBiofilmGrowth === codFluxElectrogenic`), and 4-state biofilm startup (`δ_b µm`).
- **Diagnostics, sweeps, uncertainty, calibration & validation (`Analyze`, `Validate` & `Runs & A/B` tabs):**
  - Half-cell polarization (`SHE | Ag/AgCl`), cathode ORR Tafel plot, counterfactual limiting-mechanism & insensitivity explainer, and off-thread matched-condition material/catalyst overlays.
  - **Comparative Research Suite (dedicated chunked cancellable `compute.worker.ts`):** 1D sweeps, 2D interaction heatmaps (including Spacing × Anode Thickness), controlled 2–8 item Material/Catalyst/Microbe/Substrate matrices, seeded `Triangular(min, nominal, max)` Latin Hypercube Uncertainty strictly over catalog `ProvenancedQuantity.range` bounds + Spearman `ρ_S` sensitivity (with mandatory *"Propagated literature range — not experimental confidence interval"* disclosure), Synchronized Dual-Reactor 2D Compare, and Publication SVG/CSV/Provenance JSON export.
  - Local-only experimental CSV import (data never uploaded), DOI-cited `published_table_exact` literature benchmarks (Cheng 2006 `10.1016/j.elecom.2006.01.010`, Liu & Logan 2004, Ahn & Logan 2013), bounded Levenberg–Marquardt calibration (L1 & L2 Tier 1A/1B) with Fisher `κ_F` identifiability gating, exact Student-`t` 95% CIs, held-out validation scorecards, and STL/OBJ CAD exports.
- **Museum-grade 3D visualization & measured quality gates:**
  - Single-package **Vite 7 + React + TypeScript + Three.js/R3F WebGL2 + accessible 2D SVG fallback**, offline procedural PBR material library (`cloth`, `felt`, `brush`, `planar`, perforated metallic `stainless-mesh`, Voronoi `foam`, `granular`, `paper`), CNC PMMA acrylic panels, OLED precision load module, EPS biofilm & dynamic `cm`/`mm`/`µm` scale bar, live **1D Computed L2 Profile** cutaway slice, adaptive quality tiers (`HQ`/`Bal`/`Eco`), strict zero-`unsafe-inline` CSP (`public/_headers`), `WebGLErrorBoundary` + `WEBGL_lose_context` recovery, and compact mobile chrome.
  - Verified locally: **`143/143` unit tests (`15` files)**, **`18/18` Playwright E2E tests**, **`0` `npm audit` vulnerabilities**, **`0` strict CSP violations** across Lab, Sweeps, Uncertainty & Showcase, **`651.89 kB` gzip** all-runtime bundle (budget `5,000 kB`), **60 FPS locked (`p50 = 16.7 ms`, `p95 = 16.7–16.8 ms`)** on Hardware GPU (`AMD Radeon 760M D3D11`, `100`/`106` draws/frame, `-27–33%` triangles vs P1 baseline), **`112.8–128.8 ms`** live-browser 30d/60d worker seek, and **0 WebGL resource leaks** across 5× topology/reset cycles.

## Start here

- [Product vision, visual direction and roadmap](docs/ROADMAP.md)
- [Scientific model and validation plan](docs/SCIENCE.md)
- [Biological model: microorganisms, biofilms and mixed consortia](docs/MICROBIOLOGY_MODEL.md)
- [Air-cathode anode-thickness model specification](docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md)
- [Architecture, MESS-Simulations audit and dual-mode decisions](docs/ARCHITECTURE_AND_DECISIONS.md)
- [ADR-0001: Production architecture, dependency lifecycle and static hosting](docs/adr/0001-production-architecture-and-hosting.md)
- [Issue #1 audit: parameter sensitivity, controls and solver consistency](docs/audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md)
- [Quality baseline, E2E regressions and hardware/software performance evidence](docs/QUALITY_AND_PERFORMANCE_BASELINE.md)
- [Research and technical references](docs/RESEARCH.md)
- [Polish documentation hub (`docs/pl/`)](README.pl.md)
- [Third-party license notices](THIRD_PARTY_NOTICES.md)
- [Agent development harness and quality gates](AGENTS.md)

## Principles

A simulation is not an experiment. Values from built-in demonstration presets remain labelled as illustrative; no real wastewater or material performance is claimed without scoped calibration and independent held-out experimental validation. Private experimental datasets remain strictly local in the browser unless explicitly shared with permission. Third-party code, textures and datasets carry verified licenses and attribution in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md); project license is to be decided by the maintainer.

English is the default technical documentation language for international collaboration, with complete bilingual UI (`EN` / `PL`) and Polish documentation mirrors in [`docs/pl/`](README.pl.md).
