# Product vision and implementation roadmap

## Iteration 2026-12-31

**Integrated code SHA:** `220bf80` (followed by this final Markdown wrap-up commit; **not yet deployed** — production deployment follows separately after final release integration). Baseline audited before edits: `2bf11d1` (original static review baseline [3b7d33a](https://github.com/RolePlayingTech/mfc-lab/commit/3b7d33a1ed51a84ff27fcead58d3cb3be99a3459)).

All scoped 2026-12-31 software, scientific-contract, discoverability, and local/cross-browser QA slices (`#59–#65`, `#33`, `#45`, `#28` desktop/Firefox/WebKit) were implemented across isolated worktrees, independently reviewed, merged onto `main`, and verified with **26/26 unit suites PASS**, **22/22 harness tests PASS**, **`npm run smoke:static` + strict-CSP `--browser --require-docs` PASS**, **`117/117` Playwright E2E PASS** across 7 projects (`desktop-chromium` 32/32, `tablet-landscape` 5/5, `tablet-portrait` 5/5, `mobile-portrait` 6/6, `mobile-compact` 5/5, `firefox` 32/32, `webkit` 32/32), and idle-host **AMD Radeon 760M** + **NVIDIA RTX 4050** `VERIFIED_PASS` hardware GPU performance baselines ([`docs/QUALITY_AND_PERFORMANCE_BASELINE.md`](QUALITY_AND_PERFORMANCE_BASELINE.md) §12).

| Scope / Issue | Delivery Status on `main` (`220bf80`) | Verified Evidence & Remaining Criteria |
|---|---|---|
| **#65 → #45** Custom persistence safety & recovery | **Delivered (verified)** | `src/data/catalogs/customPersistence.ts` (`CustomLibraryPersistResult`, strict `ok === true` check), `CustomPersistenceBanner.tsx`, independent per-library failure isolation, retry & JSON recovery export; unit + desktop/`@responsive` Playwright `SecurityError` + `QuotaExceededError` regressions across anode, cathode & membrane. |
| **#63 + #60** Canonical geometry, 1–100 mm spacing, fit validation & compression | **Delivered (core slice); follow-up open** | Single canonical `resolveReactorGeometry` (`src/simulation/geometryResolver.ts`), `1–100 mm` @ `0.1 mm` (zero silent 3 mm floor), `2–500 cm²` planar fit rejection + 1-click restore, `35×14×2 cm` / `490 cm²` support (`Paitier et al. 2022`), solid-volume-conserving compression (`λ=0.75`, felt/foam only), 3D & 2D dimension highlighting. **Follow-up slice:** submillimetre (`< 1.0 mm`) / separator-only MEA contact & wetting model. |
| **#61 + #45** Shared electrode library & bare cathodes | **Delivered (verified)** | `SHARED_ELECTRODE_MATERIALS` (29 canonical materials), 20 anodes (`carbon-foam`), 19 cathodes (7 bare uncatalyzed cathodes incl. `bare-carbon-felt` + `hcell-bare-carbon-felt-submerged`), topology filtering, explicit illustrative ORR & Air-Cathode GDL/wetting caveats (`Asensio et al. 2017`, `Carvalho et al. 2023`), 100% EN/PL parity. |
| **#62** Porous ceramic MacMullin law, resistance definitions & `1 Ω–1 MΩ` load | **Delivered (verified)** | `ceramic-terracotta` pore-electrolyte conduction `R = L·τ/(ε·σ_eff(T)·A)` (`ASR_ref = 0.0568 Ω·m²`, zero Arrhenius double-counting; `Behera & Ghangrekar 2011`, `Winfield et al. 2013`), distinct `R_Ω`/`R_app`/`R_diff`/`R_an,porous`/`R_opt`, `1 Ω–1 MΩ` log slider + exact Ω input + 6 decade presets + OCV + `peakStatus` boundary guard. Kinetics remain explicitly **illustrative** pending `#43`. |
| **#64 + #33** Workspace ergonomics, 2 visual modes & single 3D export menu | **Delivered (verified)** | Plain scientific labels, exact user-entered custom names (zero `rev-` suffix; immutable IDs preserved in storage/manifests/exports), hidden expanded grey Geometry summary + concise collapsed summary, 2 visual modes (`static`/`flow`), compact quality popover, single `Export3DMenu` (STL + OBJ), `DemandFramePump` scheduling; desktop `1440×900` & mobile `360×740` PL/EN screenshots inspected. |
| **#59** Discoverability, CSP-safe initial HTML & OG share asset | **Delivered (verified)** | Substantive bilingual EN/PL initial HTML inside `#root` on `/` and `/docs/` (cleanly unmounted on React mount; zero inline `<style>`/`<script>`), optimized first-party `1200×630` `public/og-share.png`, canonical/OG/Twitter metadata, `robots.txt`/`sitemap.xml`, fail-closed checks in `scripts/smoke-static.mjs`, plus full `/docs/` Wave 2 sync (`c30d6f4`). |
| **#28** Cross-browser & real desktop GPU verification | **Partial — desktop GPUs + Firefox + WebKit verified; native macOS Safari open** | Playwright `firefox` (`32/32 PASS`) & `webkit` (`32/32 PASS`, incl. `tabToLinks` fix `6be4a77`) verified on Windows; real desktop GPUs (`AMD Radeon 760M` + `NVIDIA RTX 4050`) `VERIFIED_PASS` (`16.7/16.7 ms`); fail-closed `perf-baseline.mjs` & `--list` discovery verified. **Remaining:** native macOS Safari check. |
| **#25 / #29** Physical mobile device verification | **Open (hardware-gated)** | Emulated Chromium mobile/tablet projects (`1024×768`, `768×1024`, `390×844`, `360×740`) are `21/21 PASS` with verified `--list` discovery; **physical iOS Safari & Android Chrome device matrix remains `NOT TESTED`**. |
| **#48** Privileged host deploy/rollback wrapper installation | **Open (maintainer-scoped)** | Repo scripts hardened earlier; root-owned `/usr/local/bin` installation on the production server requires maintainer host privileges. |
| **#43, #26, #27, #44** External wet-lab validation & open physics | **Open (evidence-gated)** | Built-in presets remain **illustrative** until calibrated/validated on independent pointwise & longitudinal wet-lab data (`#43`). Open model gaps: PEM cation competition / pH-splitting (`#26`), 2e⁻/H₂O₂ ORR (`#27`), GDL 0-DL hydrostatic weeping/flooding (`#44`). |
| **#34, #14** Cinematic Showcase & P3 extensions | **Open (deferred)** | Intentionally deferred until physical-device sign-off and external validation. |

**Verification note:** Run `node scripts/run-gates.mjs` on clean integrated `HEAD` before any future production deployment (`--perf --xbrowser` when touching rendering, performance, or cross-browser behavior). Documentation edits never imply production deployment status.

### Swarm execution and acceptance (2026-12-31 record)

This iteration supersedes the older "next iteration" headings below. No new product ideas. The existing tickets define acceptance. Recheck comments and current code before assuming work is missing. Do not start #14, #34, #26, #27, #43 or #44. Record dependencies without claiming experimental validation. #48 and #49 are context only. No host changes or deployment in this run.

**Dispatch by ownership, not by ticket count**

| Owner | Parallel start | Integration checkpoint |
| --- | --- | --- |
| Lead | Record base SHA, changed files, active branches, issue matrix, available devices and ports. Assign paths and reviewers. | Own shared contracts, integration worktree, lockfile, release evidence and issue state. Recheck remote before fast-forward. |
| Persistence | #65 and remaining storage requirements of #45. Test adapters and recovery independently. | Supply typed outcomes and fixtures. UI owner wires callbacks. Exercise denied storage, quota, concurrent errors, reload, export and retry. |
| Geometry and model review | #63/#60 and #62. Reproduce current discrepancies, audit units, legacy compatibility and displayed meanings. | One writer for shared engine/types. Review each change independently against ticket criteria. No unsupported accuracy claims. |
| Catalogue | Inventory #61/#45 against implemented profiles. Check identity, compatibility and comparison fixtures. | Coordinate schemas before edits. Demonstrate a legacy saved run and new profiles survive round trips without mutation. |
| Workspace | #64/#33 plus UI portions of #60–63 and #65. Own ResearchPanel, QuickCustomMaterialPanel, App and shared translations/styles. | Use stable interfaces. Verify PL/EN and keyboard, long names, invalid inputs, advanced access, focus and screen sizes. |
| Scene | #64. Own scene subtree and export internals. Capture baseline first. | Check static/flow, reduced motion, tab hide/restore, 2D fallback, repeated toggles, both export formats and consistent frozen state. |
| QA and performance | #25/#29/#28. Own harness scripts, Playwright config and shared E2E files. Reproduce audit findings below first. | Run named tests on integrated candidate. Independent reviewer checks evidence including failures and absent devices. |
| Web | #59. Own initial HTML and share assets. Agree with workspace owner on startup behavior. | Inspect raw HTML with JS off, share metadata, resource status, language and CSP. Check first paint and removal of fallback after startup. |

Combine roles to fit host resources. Reviewers may cross-review unrelated work. If paths overlap, serialize writes or transfer ownership explicitly. Use isolated worktrees, unique ports and separate outputs. Queue heavy benchmarks/builds. Do not benchmark while other agents saturate the host. A blocked hardware check need not idle unrelated authors.

**Additional audit at 04f88f0 — regression work under existing QA issues**

1. scripts/perf-baseline.mjs, evaluateRendererProfileVerdict (around lines 937–995). In isolated Node replay, one valid scene, passing memory flag, no coldLoad2D and only a 60-day seek returned PASS with worker_seek_30d_p95_60s listed. Changing the seek to 30 days at p95 70000 ms correctly failed. The normal collector requests both durations. This is a partial-input verdict defect, not evidence that a specific historical run lacked data. Test missing cold load, missing required topology/duration, incomplete scenes, invalid sample counts and failed memory with empty failure details. Derive required keys from the collector. Reject incomplete evidence, list only evaluated budgets and retain positive controls for complete hardware and software fixtures. Cover the final report exit status too.
2. tests/e2e/custom-materials.spec.ts around line 297. Its existing mobile viewport title missed all three default grep expressions in playwright.config.ts in isolated replay. It also forces 390×844 and disables WebGL. Keep explicit fallback coverage. Add a responsive path using each project's native viewport and touch settings. Run npx playwright test --project=mobile-compact --list without a filename, repeat for mobile-portrait and both tablet projects. Check the actual JSON for passing, non-skipped journeys. Spec arguments can bypass the default filter.
3. StudioScene.tsx:405–443 throttles software draws with a 180 ms timer. Distinguish browser RAF cadence from actual submitted frames. Measure idle invalidations after settling, activity during flow, hide/restore and cleanup on unmount. Confirm behavior before changing scheduling. In useSimulationWorker.ts check bursts, stale responses, reset during work, worker lifetime and responsiveness during pending work. These are inspection targets, not confirmed defects.

**Performance evidence**

- Capture the untouched base before editing. Repeat on the same host/browser/renderer, viewport, fixture and power mode after integration. If instrumentation changes, compare raw measurements using equivalent instrumentation and rerun the baseline where necessary. Record sample counts, median, p95 and variability. Repeat suspicious differences under idle conditions.
- Measure cold 2D load and lazy 3D bytes, time to usable controls, input-to-next-paint and long tasks during rapid edits, panel changes, switching 2D/3D and interaction during worker requests. Separate UI feedback from worker completion. Verify final displayed state matches the latest input. Record heap/contexts, listeners and worker counts across repeated open/reset/close cycles.
- Preserve existing limits in scripts/perf-baseline.mjs (verified desktop GPU frame p95 ≤20 ms and 30-day seek p95 ≤60000 ms). Neither establishes interactive responsiveness. Investigate repeatable slowdown even within budget. Target p95 ≤200 ms for visible input feedback as an iteration diagnostic, disclose sample size and device. Avoid regressions hidden by reduced coverage, changes in fidelity or software rendering. No arbitrary timer sleeps to make tests pass.
- Run node scripts/run-gates.mjs --perf --xbrowser for the full integrated scope. Use npm run perf:baseline:sw for diagnosis only. Record missing GPU, browsers and physical phones separately. Preserve §6–7 publication rules. Report base/candidate/remote SHAs, issue status, reviewer, exact commands, before/after table, evidence paths, blockers and next action per incomplete issue.

## Historical delivery baseline (2026-12-14)
The [GitHub Issues backlog](https://github.com/RolePlayingTech/mfc-lab/issues) is the actionable plan. [AGENTS.md](../AGENTS.md) is mandatory for every iteration. The older milestone sequence below is historical design context, not a current completion checklist. Built-in demonstration presets remain **illustrative** until calibrated and validated on held-out experimental data; Air-Cathode MFC is prioritized while preserving full Dual-Chamber H-Cell regression coverage.

All **P0 issues** (`#1`, `#2`, `#15`, `#16`), **P1 issues** (`#3`–`#9`, `#13`, `#17`), **P2 issues** (`#10`, `#11`, `#12`, `#18`, `#19`), and the `2026-12-14` hardening/localization/separator issues (**`#20`**, **`#22`**, **`#23`**) are implemented, independently verified, and **closed**. Live static HTTPS production hosting is active at [`https://mfc-lab.roleplayingtech.com/`](https://mfc-lab.roleplayingtech.com/) ([`docs/OPERATIONS_DEPLOY.md`](OPERATIONS_DEPLOY.md)). Implementation for **`#25`** (full-fledged mobile/tablet laboratory, adaptive `'auto'` quality, `demand` frameloop, touch charts/tables & `≥ 44 px` targets) is integrated on `main` (see [`docs/QUALITY_AND_PERFORMANCE_BASELINE.md`](QUALITY_AND_PERFORMANCE_BASELINE.md) §11 for verified `2026-12-14` numbers). **Firefox**, **Safari/WebKit**, **physical iOS/Android mobile devices** (required for `#25` physical-device sign-off), and **external wet-lab calibration** remain explicit open caveats; **P3 (`#14`)** stays deferred.

| Order | Issue | Delivery focus | Status |
|---|---|---|---|
| 0 | [#15](https://github.com/RolePlayingTech/mfc-lab/issues/15) | Production architecture review, Vite 7 / Vitest 5 / ESLint 10 hardening & static hosting ([ADR-0001](adr/0001-production-architecture-and-hosting.md)) | **Completed (Closed)** |
| 1 | [#1](https://github.com/RolePlayingTech/mfc-lab/issues/1), [#13](https://github.com/RolePlayingTech/mfc-lab/issues/13) | Control-to-solver sensitivity audit ([Issue #1 audit](audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md)), numerical consistency & quality/perf baseline ([Baseline report](QUALITY_AND_PERFORMANCE_BASELINE.md)) | **Completed (Closed)** |
| 2 | [#2](https://github.com/RolePlayingTech/mfc-lab/issues/2) | Separate instant developed-biofilm live reference (Band 1) and optional time-dependent experiment (Band 2) | **Completed (Closed)** |
| 3 | [#3](https://github.com/RolePlayingTech/mfc-lab/issues/3) | Versioned typed SI material/catalyst/microbe catalogue & provenance (`catalogSchemaVersion 1.0.0`, BET `sqrt(SSA)` removed) | **Completed (Closed)** |
| 4 | [#4](https://github.com/RolePlayingTech/mfc-lab/issues/4), [#5](https://github.com/RolePlayingTech/mfc-lab/issues/5), [#6](https://github.com/RolePlayingTech/mfc-lab/issues/6), [#7](https://github.com/RolePlayingTech/mfc-lab/issues/7) | Independent porous anode geometry & L2 1D FVM solver (`N=40`), `n_rds=1` ORR/GDL transport, Arrhenius `σ(T)`/`i₀(T)` & half-cell SHE/Ag-AgCl Nernst, coupled 3-pathway COD closure & 4-state biofilm startup | **Completed (Closed)** |
| 5 | [#8](https://github.com/RolePlayingTech/mfc-lab/issues/8), [#9](https://github.com/RolePlayingTech/mfc-lab/issues/9) | Half-cell polarization, Tafel & limiting-mechanism diagnostics; local CSV import, DOI benchmarks, bounded LM calibration, Fisher `κ_F` & held-out validation | **Completed (Closed)** |
| 6 | [#16](https://github.com/RolePlayingTech/mfc-lab/issues/16), [#17](https://github.com/RolePlayingTech/mfc-lab/issues/17), [#18](https://github.com/RolePlayingTech/mfc-lab/issues/18) | Forensic scientific & worker audit fixes (`SCI-01`–`SCI-10`, `ARCH-01`–`ARCH-04`): unclamped L2 `i₀,a` & Tier 1B recovery, L1/L2 planar/H-Cell continuity & conserved biofilm mass, live `maxUptakeRatePerS`, substrate-specific Nernst, closed Pathway 1 stoichiometry, corrected Cheng (2006) DOI `10.1016/j.elecom.2006.01.010` & air-cathode PEM, calibration WLS/LM fixes, dedicated `compute.worker.ts` | **Completed (Closed)** |
| 7 | [#10](https://github.com/RolePlayingTech/mfc-lab/issues/10), [#11](https://github.com/RolePlayingTech/mfc-lab/issues/11) | 1D/2D parameter sweeps & heatmaps, controlled material/catalyst/microbe/substrate matrix, sourced Triangular LHS uncertainty + Spearman sensitivity, synchronized dual-reactor 2D compare, publication SVG/CSV/JSON exports, and reproducible `v0.8.0` experiment protocol manifests & event-boundary replay | **Completed (Closed)** |
| 8 | [#12](https://github.com/RolePlayingTech/mfc-lab/issues/12), [#19](https://github.com/RolePlayingTech/mfc-lab/issues/19) | Exhibition-grade procedural PBR electrode library, PMMA acrylic optics, OLED precision load box, EPS biofilm/microscope scale bar, live 1D L2 cutaway field slice (`S(x)`, `O₂(x)`, `i_v(x)`, `φ_s`, `φ_l`), quality scaling (`Auto`/`HQ`/`Bal`/`Eco`), and dedicated 6-chapter Showcase / Presentation Mode (shared single WebGL `<Canvas>` & worker, schematic EET micro-journey, spatial loss pins, 30d timelapse, EN/PL) | **Completed (Closed)** |
| 9 | [#20](https://github.com/RolePlayingTech/mfc-lab/issues/20), [#22](https://github.com/RolePlayingTech/mfc-lab/issues/22), [#23](https://github.com/RolePlayingTech/mfc-lab/issues/23) | Independent review hardening (`#20`: L2 O₂-scavenging conservation, L2 `supply_limited` classification, case-sensitive `mΩ`/`MΩ` CSV parsing, `3.9×–10.2×` L2 solver speedup, worker stale-snapshot coalescing), complete PL catalogue/UI localization & comma decimals (`#22`), Air-Cathode & H-Cell separator selection, evidence-bounded thickness law (`resolveMembraneSeparator`) & `membraneThicknessM` 1D/2D sweeps (`#23`; unmodeled PEM pH-splitting drop `F15` disclosed) | **Completed (Closed 2026-12-14)** |
| 10 | [#25](https://github.com/RolePlayingTech/mfc-lab/issues/25) | Full-fledged mobile/tablet laboratory (`1024×768` split workbench, sticky live KPI + unobstructed 3D peek, `≥ 44×44 px` touch targets, `100dvh`/safe-area, orbit-vs-scroll toggle, touch-accessible charts + data tables), adaptive `'auto'` quality, `frameloop="demand"`, `webglcontextlost` recovery, zero-Three No-WebGL Showcase, and `-34.1%` eager JS bundle split | **Implemented on `main` (Emulated E2E verified; physical iOS/Android & Safari/WebKit sign-off pending)** |
| Deferred | [#14](https://github.com/RolePlayingTech/mfc-lab/issues/14) | **Open P3:** Later extensions only after external experimental validation and cross-browser/device gates | **Open (Deferred)** |

The original issue bodies mapped the historical 45 discussion identifiers (MFC-01–45) into 14 work packages; IDs are discussion references, not GitHub issue numbers. Dependencies are not a demand to complete entire large issues before useful smaller vertical slices. Update issues with evidence and remaining work; do not close merely on documentation. Quality gates apply continuously, not only to #13.

## Previous iteration — 2026-12-20

Owner-approved priorities following the independent review. This is a proposed order and dependency map, **not a statement that the open work is implemented**. GitHub issues are the current source of truth; check their status and current main before starting.

1. **Harness correctness (#35):** bind evidence to the exact clean candidate, run each required project, publish only a verified SHA, preserve parallel-agent isolation. Local-only gates; no GitHub Actions.
2. **Scientific and state correctness (blocking affected research flows):** #30/#31/#32/#37 — ordered worker requests, stale results and atomic config/snapshot identity. #36/#38/#39/#40 — immutable calibration/data/manifest identity, true held-out split, applicability. Add regression tests before each fix; no new model law without evidence.
3. **Approved custom-electrode workbench ([#45](https://github.com/RolePlayingTech/mfc-lab/issues/45)):** first complete local anode slice: versioned profiles with source/units/unknown status, exact L1/L2 input resolution and matched reference comparison, validated saved-run import/export. Then attach measurements and integrate calibration only when the affected correctness gates pass. Example precursors (apple pomace, brewery spent grain, coffee grounds) do not imply any known parameter or superiority. Protect unpublished measurements; no backend or new physics by default.
4. **Device/UX in independent workstreams:** #25/#29 physical-device and deployment-layout verification, #28 cross-browser & real GPU, #33 desktop/mobile workflow. #41/#42 physically honest scale/export tests; #34 cinematic Showcase after correctness and mobile regressions, without reducing fidelity.
5. **Evidence-driven validation & research:** #43 actual external pointwise and held-out datasets (and separately time-series); #26/#27/#44 mechanism research from literature and matched observations, not arbitrary coefficients. Missing dataset is a documented scientific limitation, not permission to synthesize evidence. Do not block generic local custom material profiles on acquisition of a new private dataset. Keep #14 deferred.

Agents may safely reorder independent unblocked slices with rationale, communicate via GitHub issues/PRs, verify exact integrated commits and complete the applicable gates. Do not duplicate issue descriptions in this roadmap; update them with new evidence instead.

### 2026-12-20 iteration status

| Scope | Issues | Status |
|---|---|---|
| Clean-checkout exact-SHA gate harness & regression tests | `#35` | Implemented on `main` (local-only `run-gates.mjs` enforcing desktop + all 4 tablet/mobile projects) |
| Worker revision barriers, fatal recovery UI, atomic scene identity & strict manifests | `#30`, `#32`, `#37`, `#38` | Implemented on `main` (pending final clean-checkout `run-gates.mjs` verification) |
| Calibration/dataset identity, held-out splits, applicability & published benchmarks | `#31`, `#36`, `#39`, `#40` | Implemented on `main` (pending final clean-checkout `run-gates.mjs` verification) |
| Physically honest dynamic scale bar & instanced hardware CAD export | `#41`, `#42` | Implemented on `main` (pending final clean-checkout `run-gates.mjs` verification) |
| Local Air-Cathode custom anode workbench & single-resolver thickness/override hardening | `#45` (+ `#6` P1) | Implemented on `main` (pending final clean-checkout `run-gates.mjs` verification) |
| Fail-closed perf baseline & exact-SHA repo deploy/rollback tooling | `#47`, `#48` (repo tooling) | Implemented on `main` (**open:** host-side root `/usr/local/bin` install for `#48`) |
| Build/viewport diagnostics strip, compact mobile header & chart tables | `#29`, `#33` | Implemented on `main` (pending final clean-checkout `run-gates.mjs` verification; physical-device checks remain open) |
| Physical iOS/Android & Safari/WebKit hardware sign-off | `#25` | **Open (hardware-gated; emulated Chromium passes only)** |
| Firefox, Safari/WebKit cross-browser & real desktop/mobile GPU profiling | `#28` | **Open (hardware/browser-gated; local runs use Chromium SwiftShader)** |
| External wet-lab pointwise/longitudinal datasets & evidence-driven physics | `#43`, `#44`, `#26`, `#27` | **Open (unvalidated; built-in presets remain illustrative)** |
| Cinematic Showcase enhancements & deferred P3 scope | `#34`, `#14` | **Open / Deferred** |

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
