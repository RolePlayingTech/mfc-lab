# MFC Lab

> **English** | **[Polski (README.pl.md)](README.pl.md)**

**An interactive 3D laboratory for turning wastewater into electricity — and understanding why it works.**

MFC Lab is a browser-first, local-first virtual laboratory for microbial fuel cells (MFCs). It combines interactive scientific visualization with a reproducible, unit-aware, progressively validated simulation engine — accessible for curious visitors and transparent enough for researchers to inspect.

**Status (`2026-12-20`, live HTTPS production + correctness, custom anode workbench & mobile/tooling slices):** Live static HTTPS deployment runs at **[`https://mfc-lab.roleplayingtech.com/`](https://mfc-lab.roleplayingtech.com/)** (HTTP/2, Let's Encrypt TLS, HSTS, strict zero-`unsafe-inline` CSP, atomic release/rollback in [`docs/OPERATIONS_DEPLOY.md`](docs/OPERATIONS_DEPLOY.md)). Historical P0–P2 milestones (`#1`–`#13`, `#15`–`#20`, `#22`, `#23`) are **closed** (`#20`/`#22`/`#23` closed `2026-12-14`). On `main`, the `2026-12-20` iteration adds `#35` (clean-checkout exact-SHA gate harness), `#30`/`#31`/`#32`/`#36`/`#37`/`#38`/`#39`/`#40` (worker revision barriers, fatal recovery UI, atomic `{config, snapshot}` scene pairing, immutable calibration/dataset/manifest identity, true held-out splits & applicability), `#41`/`#42` (dynamic scale bar & instanced hardware CAD export), `#45` (+ `#6` P1: local Air-Cathode custom anode workbench with immutable revisions, `unknown !== 0` provenance, zero BET/precursor-to-activity coupling, matched built-in comparison, JSON/CSV import/export & single-resolver thickness/override hardening), `#47`/`#48` (fail-closed perf baseline & exact-SHA repo deploy/rollback tooling), and `#29`/`#33` (build/viewport diagnostics strip, compact mobile header & chart tables), pending final clean-checkout `run-gates.mjs` verification & live release. Explicitly **open / unvalidated / hardware-gated**: `#25` physical iOS/Android & Safari/iOS WebGL sign-off, `#28` Firefox/Safari/WebKit & real desktop/mobile GPU profiling, `#43`/`#44`/`#26`/`#27` external wet-lab datasets & evidence-driven physics (built-in presets remain **illustrative**), `#34` cinematic Showcase mode, `#48` host root `/usr/local/bin` script installation, and deferred P3 (`#14`).

## Quick start

```bash
npm ci                    # clean lockfile install (Node ^22.12.0 || >=24.0.0, 0 npm audit vulnerabilities)
npm run dev               # local dev server (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (--maxWorkers=1) + harness regression tests + Vite 7 build
npm run smoke:static      # standalone Node HTTP static-hosting & strict CSP verification (not vite preview)
npm run test:e2e          # Playwright E2E suite (21 desktop + 5 emulated mobile/tablet runs)
npm run test:e2e:mobile   # Emulated tablet/mobile E2E only (1024×768, 768×1024, 390×844, 360×740)
node scripts/run-gates.mjs   # full evidence-recording gate runner (writes gate-logs/<UTC-stamp>/summary.md)
npm run perf:baseline     # Hardware GPU / SwiftShader frame-time, bundle & 5x WebGL leak check
```

Local quality gates only (no GitHub Actions). The default runner includes desktop and all four mobile/tablet projects; diagnostic flags `--skip-ci`, `--desktop-only` and `--grep` cannot publish. See [next iteration](docs/ROADMAP.md#next-iteration--2026-12-20) and [operational runbook](docs/OPERATIONS_DEPLOY.md).

## Implemented capabilities

- **Three modes sharing one deterministic simulation core (`Explore` | `Research` | `Showcase`, `EN` / `PL`):**
  - **Band 1 — Live Developed-Biofilm Reference Lab:** immediate voltage, current density, power density (`P/A_a`, `P/A_c`, `P/V`), instantaneous CE, polarization, diagnostics, and synchronized 3D/2D reactor updates on every parameter edit (explicitly labeled as a developed-biofilm reference snapshot, not a computed steady state).
  - **Band 2 — Optional Time-Dependent Experiment (`schemaVersion: '0.8.0'`):** frozen configuration snapshot with selectable `fresh` / `partial` / `mature` inocula, `7/14/30/60 d` durations, speed-invariant RK4 playback (`< 1e-5` across `1×..43200×` & seek with exact event-boundary splitting), immutable future intervention schedules across backward seek, distinct **Replay Protocol** vs **Reset (Same Settings)**, and reproducible v0.8 Protocol JSON export/import.
  - **Dedicated Showcase / Presentation Mode (`Showcase` / `?mode=showcase`):** strictly lazy-loaded fullscreen presentation mode reusing the single persistent `StudioScene` WebGL canvas & simulation worker across 6 bilingual (`EN`/`PL`) story chapters — Hero Overview, Exploded/Cutaway Anatomy, Macro-to-Micro EET Journey (explicitly badged qualitative schematic view), 3D Spatial Voltage-Loss Callouts with live `R_ext` matching, Live L2 1D Porous-Anode Cross-Section, and real-worker 30-Day Biofilm Startup Timelapse — plus Clean Slide (`H`), Fullscreen (`F`), and opt-in Exhibition Auto-Loop.
- **Simulation kernel (`L0` / `L1` / `L2`, 100% pure TypeScript `Float64` in dual Web Workers):**
  - **Topologies:** Single-chamber **Air-Cathode MFC** (membraneless or optional hot-pressed separator/PEM) and **Dual-Chamber H-Cell (PEM)**.
  - **Fidelity ladder:** `L0` analytic circuit benchmark, `L1` coupled well-mixed MFC, and **`L2` 1D porous-anode finite-volume reaction-diffusion/potential solver** (`N = 40`, `Float64Array` reused workspace + warm-start propagation with `≤ 8.6e-13 V` warm-vs-cold parity, `3.9×–10.2×` faster than baseline, live computed `S(x)`, `O₂(x)`, `i_v(x) = a_s·j_F(x)`, `φ_s(x)`, and `φ_l(x)` profiles, conserved biofilm & O₂-scavenging mass across $L_a$, exposed outer-face reaction, and propagated anode surface treatments).
  - **Evidence-backed catalogs, local custom anodes, separators & physics:** versioned SI provenance schema (`catalogSchemaVersion 1.0.0`, no BET `sqrt(SSA)` distortion), local-first Air-Cathode custom anode workbench (`#45`: immutable versioned profiles, explicit `measured`/`fitted`/`assumed`/`unknown` statuses where `unknown !== 0`, zero BET/precursor-to-activity coupling, matched built-in reference comparison, validated JSON/CSV import/export), canonical single-resolver anode thickness (`resolveAnodeThicknessDomain`) and separator thickness (`resolveMembraneSeparator()` — Nafion `51–183 µm`, porous ceramic `3–8.5 mm`, display-only CMI-7000, plus `membraneThicknessM` 1D/2D sweeps), unified `n = 1` anodic & `n_rds = 1` cathodic ORR Butler–Volmer kinetics, diminishing-utilization loading curves, two-film gas/liquid GDL O₂ transport & flooding, independent anode/cathode projected areas, Arrhenius `σ(T)` / `i₀(T)` (`conductivityBasis`), electrode-couple substrate Nernst thermodynamics (`acetate`, `lactate`, fermentable `glucose` → acetate couple unless direct oxidation is documented, `wastewater` proxy), single-chamber `HCO₃⁻` pH slope (`+7.4..+14.8 mV/pH`, `pH ~6.5–9.0`), case-sensitive CSV SI prefix parsing (`mΩ` vs `MΩ`), half-cell `SHE` / `Ag/AgCl` closure, split H-Cell `catholytePh`, live `maxUptakeRatePerS`, stoichiometrically closed 3-pathway COD balance, and 4-state biofilm startup (`δ_b µm`).
- **Diagnostics, sweeps, uncertainty, calibration & validation (`Analyze`, `Validate` & `Runs & A/B` tabs):**
  - Half-cell polarization (`SHE | Ag/AgCl`), cathode ORR Tafel plot, counterfactual limiting-mechanism & insensitivity explainer, and off-thread matched-condition material/catalyst overlays.
  - **Comparative Research Suite (dedicated chunked cancellable `compute.worker.ts`):** 1D sweeps & 2D interaction heatmaps (including Spacing × Anode Thickness and Separator Thickness), touch/keyboard interactive charts with accessible data tables, controlled 2–8 item Material/Catalyst/Microbe/Substrate matrices, seeded `Triangular(min, nominal, max)` Latin Hypercube Uncertainty strictly over catalog `ProvenancedQuantity.range` bounds + Spearman `ρ_S` sensitivity (with mandatory *"Propagated literature range — not experimental confidence interval"* disclosure), Synchronized Dual-Reactor 2D Compare, and Publication SVG (theme-safe light ink) / CSV / Provenance JSON export.
  - Local-only experimental CSV import (data never uploaded), DOI-cited `published_table_exact` literature benchmarks (Cheng 2006 `10.1016/j.elecom.2006.01.010`, Liu & Logan 2004, Ahn & Logan 2013), bounded Levenberg–Marquardt calibration (L1 & L2 Tier 1A/1B) with Fisher `κ_F` identifiability gating, exact Student-`t` 95% CIs, held-out validation scorecards, and STL/OBJ CAD exports.
- **Museum-grade 3D visualization, mobile parity & measured quality gates:**
  - Single-package **Vite 7 + React + TypeScript + Three.js/R3F WebGL2 + accessible 2D SVG fallback**, offline procedural PBR material library (`cloth`, `felt`, `brush`, `planar`, perforated metallic `stainless-mesh`, Voronoi `foam`, `granular`, `paper`), diffusing O₂ arrival/crossover plumes & hydrophobic GDL droplets, CNC PMMA acrylic panels, bilingual OLED precision load module, EPS biofilm & dynamic `cm`/`mm`/`µm` scale bar, live **1D Computed L2 Profile** cutaway slice (with 2D fallback parity), adaptive `'auto'` quality tier (`Auto`/`HQ`/`Bal`/`Eco`), `frameloop="demand"` with `IntersectionObserver`/visibility pause, `WebGLErrorBoundary` + `webglcontextlost`/`restored` recovery, strict zero-`unsafe-inline` CSP (`public/_headers` & production Nginx), and full-fledged mobile/tablet workbench (`1024×768` split layout, sticky live-KPI bar + unobstructed 3D peek, `≥ 44×44 px` touch targets, orbit-vs-scroll guard, `100dvh` & safe-area insets).
  - Verified locally (`2026-12-14` baseline on `2-vCPU Linux`, Node `v24.19.0`, Chromium `1259` SwiftShader — software WebGL2, NOT real GPU; mobile/tablet via Chromium emulation, NOT physical hardware; `2026-12-20` baseline refresh pending clean-checkout `run-gates.mjs`): **`192/192` unit tests (`17` files)**, **`21` desktop E2E + `5` emulated mobile/tablet E2E** (zero positional `.nth()` selectors), **`0` `npm audit` vulnerabilities**, **`0` strict CSP violations**, eager `index-*.js` **`448.5 kB` raw / `133.1 kB` gzip** (`-34.1%` raw / `-28.5%` gzip vs prior `680.4 kB`), `2D` initial **`329.5 kB` gzip**, `0 B` `vendor-three` in No-WebGL Showcase, all-runtime **`717.5 kB` gzip** (budget `5,000 kB`), Air-Cathode idle **`p50 = 16.7 ms` / `0` draws** under `demand` frameloop, and **`0` WebGL/DOM/listener leaks** across 5× topology/reset cycles (`liveBuffers/Textures/Programs/VAOs/FBOs Δ = 0`, `buffersCreated -40.2%`).
  - **Honest scientific limitations (explicitly disclosed in UI & [`docs/SCIENCE.md`](docs/SCIENCE.md)):** separator cation-transport / pH-splitting power drop observed in Liu & Logan (2004) (`F15`) is unmodeled; `2e⁻`/H₂O₂ & mixed catalysts use the global `4e⁻` / `1.229 V` ORR thermodynamic reference; *Shewanella* incomplete `4e⁻` lactate-to-acetate oxidation is approximated by complete `12e⁻` oxidation; `CO₂(aq)`/`HCO₃⁻` speciation shifts below `pH ~6.35`; external wet-lab CSV calibration & held-out validation remain pending.

## Start here

- [Product vision, visual direction and roadmap](docs/ROADMAP.md)
- [Scientific model and validation plan](docs/SCIENCE.md)
- [Biological model: microorganisms, biofilms and mixed consortia](docs/MICROBIOLOGY_MODEL.md)
- [Air-cathode anode-thickness model specification](docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md)
- [Architecture, MESS-Simulations audit and dual-mode decisions](docs/ARCHITECTURE_AND_DECISIONS.md)
- [ADR-0001: Production architecture, dependency lifecycle and static hosting](docs/adr/0001-production-architecture-and-hosting.md)
- [Production operations, deployment & rollback runbook](docs/OPERATIONS_DEPLOY.md)
- [Audit 2026-12-13: separator thickness, electrode-couple thermodynamics & harness](docs/audits/AUDIT_2026-12-13_SEPARATOR_THERMO_HARNESS.md)
- [Issue #1 audit: parameter sensitivity, controls and solver consistency](docs/audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md)
- [Quality baseline, E2E regressions and hardware/software performance evidence](docs/QUALITY_AND_PERFORMANCE_BASELINE.md)
- [Research and technical references](docs/RESEARCH.md)
- [Polish documentation hub (`docs/pl/`)](README.pl.md)
- [Third-party license notices](THIRD_PARTY_NOTICES.md)
- [Agent development harness and quality gates](AGENTS.md)

## Principles

A simulation is not an experiment. Values from built-in demonstration presets remain labelled as illustrative; no real wastewater or material performance is claimed without scoped calibration and independent held-out experimental validation. Private experimental datasets remain strictly local in the browser unless explicitly shared with permission. Third-party code, textures and datasets carry verified licenses and attribution in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md); project license is to be decided by the maintainer.

English is the default technical documentation language for international collaboration, with complete bilingual UI (`EN` / `PL`) and Polish documentation mirrors in [`docs/pl/`](README.pl.md).
