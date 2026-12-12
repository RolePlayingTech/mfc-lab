# Product vision and implementation roadmap

## Current delivery plan & status (updated 2026-12-12)
The [GitHub Issues backlog](https://github.com/RolePlayingTech/mfc-lab/issues) is the actionable plan. [AGENTS.md](../AGENTS.md) is mandatory for every iteration. The older milestone sequence below is historical design context, not a current completion checklist. Built-in demonstration presets remain **illustrative** until calibrated and validated on held-out experimental data; Air-Cathode MFC is prioritized while preserving full Dual-Chamber H-Cell regression coverage.

All **3 P0 issues** (`#1`, `#2`, `#15`) and **8 P1 issues** (`#3`, `#4`, `#5`, `#6`, `#7`, `#8`, `#9`, `#13`) are implemented, independently verified on local `main` (`85b6f60`: `118/118` unit tests, `14/14` Playwright E2E tests, `0` `npm audit` vulnerabilities, `60 FPS` Hardware GPU `AMD Radeon 760M D3D11` with `-50.7%` draw calls and `0` WebGL leaks), and closed. Untested environments (**Firefox**, **Safari/WebKit**, **physical mobile devices**, and **remote TLS/HTTPS staging**) remain explicit release caveats.

| Order | Issue | Delivery focus | Status |
|---|---|---|---|
| 0 | [#15](https://github.com/RolePlayingTech/mfc-lab/issues/15) | Production architecture review, Vite 7 / Vitest 5 / ESLint 10 hardening & static hosting ([ADR-0001](adr/0001-production-architecture-and-hosting.md)) | **Completed (Closed)** |
| 1 | [#1](https://github.com/RolePlayingTech/mfc-lab/issues/1), [#13](https://github.com/RolePlayingTech/mfc-lab/issues/13) | Control-to-solver sensitivity audit ([Issue #1 audit](audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md)), numerical consistency & quality/perf baseline ([Baseline report](QUALITY_AND_PERFORMANCE_BASELINE.md)) | **Completed (Closed)** |
| 2 | [#2](https://github.com/RolePlayingTech/mfc-lab/issues/2) | Separate instant developed-biofilm live reference (Band 1) and optional time-dependent experiment (Band 2) | **Completed (Closed)** |
| 3 | [#3](https://github.com/RolePlayingTech/mfc-lab/issues/3) | Versioned typed SI material/catalyst/microbe catalogue & provenance (`catalogSchemaVersion 1.0.0`, BET `sqrt(SSA)` removed) | **Completed (Closed)** |
| 4 | [#4](https://github.com/RolePlayingTech/mfc-lab/issues/4), [#5](https://github.com/RolePlayingTech/mfc-lab/issues/5), [#6](https://github.com/RolePlayingTech/mfc-lab/issues/6), [#7](https://github.com/RolePlayingTech/mfc-lab/issues/7) | Independent porous anode geometry & L2 1D FVM solver (`N=40`), `n_rds=1` ORR/GDL transport, Arrhenius `σ(T)`/`i₀(T)` & half-cell SHE/Ag-AgCl Nernst, coupled 3-pathway COD closure & 4-state biofilm startup | **Completed (Closed)** |
| 5 | [#8](https://github.com/RolePlayingTech/mfc-lab/issues/8), [#9](https://github.com/RolePlayingTech/mfc-lab/issues/9) | Half-cell polarization, Tafel & limiting-mechanism diagnostics; local CSV import, DOI benchmarks, bounded LM calibration, Fisher `κ_F` & held-out validation | **Completed (Closed)** |
| 6 | [#10](https://github.com/RolePlayingTech/mfc-lab/issues/10), [#11](https://github.com/RolePlayingTech/mfc-lab/issues/11), [#12](https://github.com/RolePlayingTech/mfc-lab/issues/12) | **Open P2:** Comparative research sweeps/uncertainty, reproducible experiment protocols/replay/exports, and premium 3D visualization & educational experience | **Open (Next)** |
| Deferred | [#14](https://github.com/RolePlayingTech/mfc-lab/issues/14) | **Open P3:** Later extensions only after core validation and quality gates | **Open (Deferred)** |

Issue bodies map the 45 discussion identifiers (MFC-01–45) into 14 work packages; IDs are discussion references, not GitHub issue numbers. Dependencies are not a demand to complete entire large issues before useful smaller vertical slices. Update issues with evidence and remaining work; do not close merely on documentation. Quality gates apply continuously, not only to #13.

## Experience brief: a premium scientific exhibit
The first screen is the lab itself: clean bright/neutral or dark graphite studio backdrop (test both); a convincing physical reactor, readable scientific typography, one accent per physical process, unobtrusive panels. No generic AI gradient cards, fake neon circuits, excessive bloom, motion without meaning or gratuitous visual complexity. 
Desktop layout: large central 3D viewport, left experiment controls with basic/advanced disclosure, right live metrics and graphs, bottom transport timeline (play/pause, elapsed simulated day, speed, step/reset/seek). On narrow screens retain a usable viewport, accessible panel drawer and charts. 
Opening camera shows dual chamber with visible carbon anode, cathode, separator, external circuit and identifiable flow paths. Click/select by keyboard to focus any component. On demand: cross-section, exploded view, physical/diagram modes, microscope view. Show scale bars, dimensions and labeled components. Use spatial audio only if optional and appropriate; no autoplay. Each mode has a purpose.

## Visual encoding contract
| Process | Representation | Scientific meaning |
|---|---|---|
| External electrons | sparse cyan pulses along wire, direction anode to cathode under generation | rate proportional to current, illustrative marker speed |
| Ionic transport | distinct arrows/particles across electrolyte/separator | schematic until species-resolved transport exists; not only H+ in neutral wastewater |
| Feed and outlet | arrows, seeded tracers | mass flow Q, stop when Q=0; flow paths illustrative for L1 |
| Substrate/COD | concentration legend, bulk tint/sampled dots | mapped simulated bulk concentration; not visual water clarity or proof of potable water |
| Biofilm | texture/mesh thickness, microscope colonies | aggregate biomass proxy initially; label no species/individual prediction |
| Oxygen | cathode-side markers only as appropriate for selected topology | imposed condition or modelled field, no invented gradients |
| Losses | on-demand electrode/circuit overlays | calculated overpotentials/resistance only when supported |
| Spatial fields (later) | slice/isosurface/ray-march with scale and units | only from solved/imported data, qualitative overlays explicitly marked |

Use physical and pedagogical modes, accessible colors/shape legends, toggle each layer, reduced motion, sensible camera controls, dynamic parameter labels. Default view should work without postprocessing. 
Future wow experiences: macro-to-microscopy journey; synchronized split-screen two reactors with different materials; time-lapse of biofilm startup and depletion; scripted load/feed intervention; side-by-side polarization and COD trajectories; loss-budget inspector; spatial pH/substrate slices once solver supports them; shareable experiment link/manifest and short video export. Do not introduce all simultaneously.

## First vertical slice (v0.1)
One dual-chamber lab cell with documented schematic geometry; generic wastewater biodegradable COD preset (illustrative). Batch mode first, continuous mode after tests. 
1. Scaffold Vite/TS/React/R3F. Lock dependencies. Create a responsive shell and procedural reactor, orbit/zoom, selectable parts, cutaway and focused macro/micro view. Use original assets or licensed attribution. Prototype two design directions; choose via screenshots and interaction review.
2. Build pure TS L0 and reduced L1 kernel following SCIENCE.md. Use a worker, typed config and snapshots, deterministic clock, explicit units and input validation. Start with a conservative, complete mass/charge accounting model rather than unsupported sliders.
3. Interactive parameters: load, substrate/COD, biomass, volume, temperature/pH only when source-backed model or imposed state makes sense, material/geometry via documented resistance or area parameters. Mark unsupported options, don't implement placebo controls.
4. Time control: pause/resume, reset, single step, 1×/60×/3600× or an explicitly defined simulated-hours/sec control, "30 days in 60 sec" fast preset (43,200×) if benchmark permits, seek via replay/checkpoints, one timed load or feed event. Show simulation timestamp and worker progress.
5. Sync reactor scene, indicators and charts from the same time-stamped snapshot. Plot voltage/current/power vs time, COD/biomass, I–V/P–I with clearly documented sweep semantics, energy and COD removed. Polarization can be a quasi-steady separate calculation at a frozen state; avoid pretending it is simultaneously measured on the running cell.
6. Export/import manifest and CSV; add a small guided scenario explaining maximum power vs voltage, or startup/depletion. Add source/assumptions panel and warnings. Provide accessible text/2D fallback.
7. Test with Vitest and Playwright, document actual GPU/device performance, include screenshot evidence and a short run demonstration. Review for physical coherence, legibility, visual quality and performance. Publish preview only when acceptance criteria hold.

## Proposed structure (do not create empty abstractions)
    src/
      simulation/       # equations, solver, units, state, protocols; no DOM/Three
      worker/           # typed messages, run control and buffers
      scene/            # reactor components, materials, cameras, overlays
      features/lab/     # experiment controls, timeline, metrics/charts
      data/             # versioned sourced/illustrative presets
      app/              # composition
    tests/              # numerical fixtures, end-to-end/visual tests
    docs/               # decisions, science, provenance, design evidence
Prefer a single package initially. Simulation API should run headlessly in Node; pure models must not import graphics libraries. Schema for run config, events and snapshots. Render reads snapshots; no scene callback changes physics without a typed protocol event. Use seeded visual RNG separately from physical RNG.

## Milestones after v0.1
- v0.2: realistic configurable geometry/material catalogue, compare runs, measured curve import, calibration and source provenance, continuous feed.
- v0.3: 1D reaction-diffusion biofilm solver and field view; spatial micro visualization with validated inputs. Add uncertainty and parameter sweeps.
- v0.4: import validated CFD/finite-volume fields, more reactor topologies (single-chamber air cathode, flow-through), higher fidelity mass transport and competition, pilot-scale scenarios where evidence permits.
- Later: optimization, stack modeling, wastewater energy balance, learning challenges, multilingual UI, collaboration and publication features. No backend until needed.

## Acceptance targets for first public preview
Targets are proposed engineering budgets, not measured current performance. Define hardware/browser and measure: desktop 60fps target with p95 frame time <= 20ms under standard scene; mobile/low tier 30fps target with p95 <= 40ms; initial compressed assets budget ~5 MB excluding optional high-detail assets; interactive before optional assets; 30-day run <=60 s on reference laptop, with solver accuracy maintained. If a target is missed, report evidence and degrade graphics first, not solver accuracy. 
No console errors, no unbounded growth of buffers or GPU memory on repeated resets; UI remains interactive during computation. Safari/Chromium/Firefox smoke tests and mobile layout check; do not claim compatibility without testing. 
Controls have visible cause/effect, timing consistent across views, curves have units, reproducible protocol imports, deterministic run and numerical tests, no scientific misrepresentation. 
Capture screenshots for macro hero, cutaway, micro, charts and mobile; manually inspect or use independent visual review, not just snapshot equality. Record video of a parameter change and fast-forward; no screenshot baseline updates without review.
