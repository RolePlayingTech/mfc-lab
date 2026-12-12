# MFC Lab

> **English** | **[Polski (README.pl.md)](README.pl.md)**

**An interactive 3D laboratory for turning wastewater into electricity — and understanding why it works.**

MFC Lab is a browser-first, local-first virtual laboratory for microbial fuel cells (MFCs). It combines interactive scientific visualization with a reproducible, unit-aware, progressively validated simulation engine — accessible for curious visitors and transparent enough for researchers to inspect.

**Status (`2026-12-12`, P0 & P1 milestones complete):** All **3 P0 issues** (`#1`, `#2`, `#15`) and **8 P1 issues** (`#3`, `#4`, `#5`, `#6`, `#7`, `#8`, `#9`, `#13`) are implemented, independently verified, and closed; remaining open roadmap items are P2 (`#10`, `#11`, `#12`) and P3 (`#14`). Built-in presets remain **illustrative** until calibrated and validated against held-out experimental datasets; untested environments (**Firefox**, **Safari/WebKit**, **physical mobile devices**, and **remote TLS/HTTPS staging**) are explicitly disclosed.

## Quick start

```bash
npm ci                    # clean lockfile install (Node >=22.12 || >=24, 0 npm audit vulnerabilities)
npm run dev               # local dev server (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (118 unit tests) + Vite 7 build
npm run smoke:static      # standalone Node HTTP static-hosting & strict CSP verification (not vite preview)
npm run test:e2e          # Playwright end-to-end & visual verification (14 tests)
npm run perf:baseline     # dual-profile Hardware GPU + SwiftShader frame-time, bundle & WebGL leak check
```

## Implemented capabilities

- **Two-band laboratory workflow (`EN` / `PL`):**
  - **Band 1 — Live Developed-Biofilm Reference Lab:** immediate voltage, current density, power density (`P/A_a`, `P/A_c`, `P/V`), instantaneous CE, polarization, diagnostics, and synchronized 3D/2D reactor updates on every parameter edit (explicitly labeled as a developed-biofilm reference snapshot, not a computed steady state).
  - **Band 2 — Optional Time-Dependent Experiment:** frozen configuration snapshot with selectable `fresh` / `partial` / `mature` inocula, `7/14/30/60 d` durations, speed-invariant RK4 playback (`Run`/`Pause`/`+1h`/`+1d`/`Reset`/`Seek`), logged operating interventions without silently rewriting past history, documented stabilization criterion, and matched trajectory overlays.
- **Simulation kernel (`L0` / `L1` / `L2`, 100% pure TypeScript `Float64` in Web Worker):**
  - **Topologies:** Single-chamber **Air-Cathode MFC** and **Dual-Chamber H-Cell (PEM)**.
  - **Fidelity ladder:** `L0` analytic circuit benchmark, `L1` coupled well-mixed MFC, and **`L2` 1D porous-anode finite-volume reaction-diffusion/potential solver** (`N = 40`, `Float64Array`, 4×4 block-Thomas Newton–Raphson with live computed `S(x)`, `O₂(x)`, and `j_F(x)` profiles).
  - **Evidence-backed catalogs & physics:** versioned SI provenance schema (`catalogSchemaVersion 1.0.0`, no BET `sqrt(SSA)` distortion), `n_rds = 1` cathode ORR kinetics & diminishing-utilization loading curves, two-film gas/liquid GDL O₂ transport & flooding, independent anode/cathode projected areas, Arrhenius `σ(T)` / `i₀(T)` (`conductivityBasis`), half-cell `SHE` / `Ag/AgCl` Nernst thermodynamics, split H-Cell `catholytePh`, unclamped COD Nernst, coupled 3-pathway COD closure, 4-state biofilm startup (`δ_b µm`), and substrate–microbe compatibility.
- **Diagnostics, calibration & validation (`Analyze` & `Validate` tabs):**
  - Half-cell polarization (`SHE | Ag/AgCl`), cathode ORR Tafel plot, counterfactual limiting-mechanism & insensitivity explainer, and off-thread matched-condition material/catalyst overlays.
  - Local-only experimental CSV import (data never uploaded), DOI-cited `published_table_exact` literature benchmarks (segregated from synthetic fixtures), bounded Levenberg–Marquardt calibration with Fisher `κ_F` identifiability gating, exact Student-`t` 95% CIs, held-out validation scorecards, locked 30-day biology disclosure, and reproducible JSON/CSV/STL/OBJ exports.
- **Production architecture & measured quality gates:**
  - Single-package **Vite 7 + React + TypeScript + Three.js/R3F WebGL2 + accessible 2D SVG fallback**, `React.lazy` 3D and on-demand STL/OBJ code splitting, `sourcemap: 'hidden'`, strict zero-`unsafe-inline` CSP headers (`public/_headers`), `WebGLErrorBoundary` + `WEBGL_lose_context` recovery.
  - Verified locally: **`118/118` unit tests**, **`14/14` Playwright E2E tests**, **0 `npm audit` vulnerabilities**, **`515.0 kB` gzip** total runtime bundle (budget `5,000 kB`), **60 FPS locked (`p50/p95 = 16.7 ms`)** on Hardware GPU (`AMD Radeon 760M D3D11`, `-50.7%` draw calls to `102`/`97` draws/frame), **`95–98 ms`** 30d/60d worker seek, and **0 WebGL resource leaks** across repeated topology/reset cycles.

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
