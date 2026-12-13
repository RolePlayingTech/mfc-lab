# Audit 2026-12-13 — separator thickness, electrode-couple thermodynamics, localization, harness

Baseline: `origin/main` = `99a064b` (verified by `git ls-remote`). Open work reviewed: issues #20, #22, #23; draft PRs #21 (`3628d0a`) and #24 (`c1e944f`), both branched from `99a064b` and merged here without conflicts.

All gate numbers below come from `node scripts/run-gates.mjs` on Windows 10.0.26300, Node 22.14.0, 12 CPUs, Playwright Chromium headless shell (SwiftShader WebGL). Logs live in the git-ignored `gate-logs/<stamp>/` folder of the machine that ran them.

| Run | Commit | npm ci | verify (unit) | smoke:static (+browser) | E2E Chromium | npm audit |
|---|---|---|---|---|---|---|
| Baseline | `99a064b` | pass | pass (147/147) | pass / pass | 19/19 | 0 vulnerabilities |
| Integration | `09bf6e2` | pass | pass (168/168) | pass / pass | 20/20 | 0 vulnerabilities |

Not tested: Firefox, WebKit/Safari, physical mobile devices, hardware-GPU rendering (all E2E runs use SwiftShader). Performance baseline (`npm run perf:baseline`) was not re-run in this iteration.

## Findings and fixes

| # | Finding | Severity | Resolution |
|---|---|---|---|
| F1 | Separator thickness existed only as free text; no thickness law, no reference basis. | P1 (Issue #23) | Typed `thickness` contract per separator; law `ASR(L)=ASR_ref[φ+(1−φ)L/L_ref]`, `k_O2(L)=k_ref·L_ref/L` only where sourced (Nafion 51–183 µm with φ = 0.96 from bulk Na⁺-form conductivity; ceramic 3–8.5 mm, φ = 0); CMI-7000 display-only. |
| F2 | Nafion 117 `k_O2` = 2.0 × 10⁻⁶ m/s cited to Kim et al. 2007, which reports 1.3 × 10⁻⁴ cm/s. | P1 | Corrected to 1.3 × 10⁻⁶ m/s (`measured`). Together with F13, H-Cell preset CE 52.2 → 54.7 %. |
| F3 | Nafion / CMI-7000 ASR tagged `literature_range` without a primary value isolating the membrane. | P2 | Relabelled `illustrative`; Kim 2007 EIS bound recorded in the provenance note. |
| F4 | Air-Cathode separator area used `min(A_a, A_c)`; a separator on the cathode window spans `A_c`. | P2 | `A_mem = A_c` for Air-Cathode; H-Cell bridge convention unchanged. |
| F5 | LHS uncertainty sampled membrane ASR with `√(A_a·A_c)` and no H-Cell factor, unlike the solver. | P2 | Uncertainty now calls the solver's `resolveMembraneSeparator()`; unit test proves equality. |
| F6 | Glucose used the ideal glucose/HCO₃⁻ couple at the anode for every organism (+~0.13 V EMF), predicting glucose > acetate in OCV and power. A unit test enforced that ordering. | P1 | Electrode couple = acetate unless direct glucose oxidation is documented (*R. ferrireducens*). Mixed consortium Pmax: glucose 2972 → 2229 mW/m² (acetate 2273). Warning `glucose_fermentation_mediated_couple`. |
| F7 | PL UI showed English treatment, GDL, preset names/notes and GDL architecture IDs; decimals used points. | P2 (Issue #22) | ID-keyed PL dictionary, locale decimals, matrix names localized, caveat on illustrative treatment multipliers. |
| F8 | E2E used positional `.side-panel select`.nth(2), which silently retargeted after PR #24 moved the separator select. | P2 | Stable `#select-cathode-material`; harness rule added to AGENTS.md. |
| F9 | `simulation.test` energy speed-invariance used an absolute 5 × 10⁻¹³ J bound on ~10³ J (≈ 4 ulp). | P3 | Relative 10⁻¹² bound. |
| F10 | H-Cell selector offered "membraneless", which is not a physical two-chamber cell. | P3 | Option hidden for H-Cell unless a legacy config already holds it (then labelled). |
| F11 | (independent review) Session separator thickness leaked into published-benchmark rows; with a thin Nafion selected, the membraneless Liu & Logan rows threw and broke the validation preview. | P1 | Benchmarks use the catalogue reference unless a condition specifies a thickness; regression test. |
| F12 | (review) Imports merged the live thickness into configs that carry none (legacy/untouched exports), silently changing Nafion imports and rejecting ceramic ones. | P1 | Import sets `membraneThicknessM` from the file only (absent → reference); test. Calibration signature and controlled-matrix `heldConstant` now include the thickness. |
| F13 | (review) H-Cell ionic path used the separator area but O₂ permeation used A_c. | P2 | `k_cross·A_c = k_mem·A_mem`; test. |
| F14 | (review) φ = 0.22 from acid-form Nafion overstated how much thinning lowers neutral-pH ASR (bulk Na⁺-form conduction is ≈ 1.7 of 45 Ω·cm²). | P2 | φ = 0.96 derived from Volkov et al. 2021; acid-form value documented as non-transferable. |
| F15 | (review) Adding a separator raises predicted power, while Liu & Logan (2004) measured −47 % / −81 % with a hot-pressed PEM: the model lacks cation transport / pH splitting at the separator–cathode interface. | P1 (open) | Disclosed in the UI (amber caveat whenever a separator is selected), SCIENCE.md and here; mechanism not yet implemented. |
| F16 | (review) Gate runner: `--grep` subsets and dirty trees could count as a full pass; `CI=''` let Vitest `.only` and Playwright server reuse slip through; unquoted grep. | P2 | Fixed: both now force "NOT A FULL PASS" and block `--publish`; `CI=1`; quoted grep. |

Separator effect at the Air-Cathode preset (*G. sulfurreducens*, acetate, 25 cm², R_ext preset), model 0.9.0:

| Configuration | P (mW/m²) | Pmax (mW/m²) | R_mem (Ω) | O₂ crossover (nmol/s) |
|---|---|---|---|---|
| Membraneless | 1279 | 2132 | 0 | 12.1 |
| Nafion 117, 183 µm | 1342 | 2173 | 1.71 | 0.57 |
| Nafion, 51 µm | 1330 | 2155 | 1.66 | 1.83 |
| CMI-7000, 450 µm | 1332 | 2126 | 2.47 | 0.53 |
| Ceramic, 3 mm | 1316 | 2100 | 2.42 | 2.26 |
| Ceramic, 8.5 mm | 1270 | 1877 | 6.86 | 0.91 |

The small power differences are expected: at this operating point (R_ext = 150 Ω) cathode activation (167 mV) and anode activation (145 mV) exceed the ohmic loss (84 mV), and the separator adds 1.7–6.9 Ω to an 18 Ω membraneless ohmic path (electrolyte 9.9 Ω, lumped contacts 8 Ω). Thinning Nafion lowers power here because the 3.2× higher O₂ crossover inhibits the strict-anaerobe anode more than the small ionic gain helps. The separator raising power over the membraneless cell is the F15 limitation, not a prediction to rely on.

## Issue #20 checklist — independent re-verification on `09bf6e2`

| Item | Classification | Evidence |
|---|---|---|
| 1 L2 i₀,a clipping | Verified fixed | Independent sweep: L2 power strictly increases 604 → 1752 mW/m² for i₀,a = 10⁻⁵ … 1 A/m² (no plateau); `sci-audit-regressions` SCI-01. |
| 2 Acetate-only Nernst | Verified fixed, then **corrected further** | Shared `SUBSTRATE_THERMODYNAMICS` in L1/L2; glucose couple error F6 fixed here. |
| 3 `maxUptakeRatePerS` unused | Verified fixed | Independent check at 5 Ω: j = 0, 0.18, 0.54, 2.00, 7.51 A/m² (L1) and 0, 0.13, 0.39, 1.38, 6.37 A/m² (L2) for q_max = 0 … 3.8 × 10⁻⁴ s⁻¹. |
| 4 LM stall / apply gating | Verified fixed | Stalled steps at λ_max not converged; `canApplyOverrides` requires convergence, identifiability and same topology; unit test "blocks canApplyOverrides on forced nonconvergence". |
| 5 Singleton vs replicate weights | Verified fixed | Pooled-variance σ² for n = 1, σ²/n for replicates in objective and Fisher; dedicated unit test. |
| 6 Calibration cancellation | Verified fixed | Dedicated terminable compute worker (`terminate()` on cancel); E2E "dedicated terminable calibration worker keeping Band 2 live" passes. |
| 7 Backward seek schedule | Verified fixed | Immutable protocol schedule; E2E "backward-seek preservation & Replay vs Reset" passes. |
| 8 Liu & Logan topology | Verified fixed (topology); model gap remains | Modeled as `air-cathode-mfc` with hot-pressed Nafion, `A_mem = A_c` (7 cm²), independent of session thickness (F11). The PEM power penalty is not reproduced (F15). |
| 9 Synchronous useMemo | Verified fixed | Preview computed in a worker; E2E "off-thread L2 validation preview" passes. |
| 11 Gate evidence | Done | Table above (reproduced, not copied from earlier reports). |
| 13 Cross-browser / mobile | Partially verified | Chromium headless + 390 × 844 mobile E2E only; Firefox/WebKit/physical devices untested. |
| 14 Remote-integration gate | Already in AGENTS.md | Strengthened with the gate-runner evidence rule. |

Randomized robustness: 400 seeded admissible configurations (both topologies, L1/L2, all separators incl. random thickness, random organisms/substrates/materials, R_ext incl. open circuit) produced no non-finite, negative or CE ∉ [0, 1] outputs and no `ok` operating point with |voltage residual| > 1 µV.

## Remaining scientific limitations and follow-ups

- **Strict-anaerobe pure cultures:** crossover O₂ inhibits the anode but is not consumed (no scavenging pathway), so CE stays constant (≈ 88 % for *G. sulfurreducens*) regardless of O₂ crossover. Real cultures and abiotic reactions consume O₂ and lower CE.
- **Organism activity multipliers** (1.15 / 0.92 / 0.72) are qualitative buckets from the upstream `electrogenStrength` descriptor and scale both q_max and i₀,a. *Shewanella oneidensis* MR-1 is bucketed "strong" like *G. sulfurreducens*, which pure-culture current densities do not support.
- ***Candidatus* Electronema** is catalogued as `pure_culture` with "strong" anode activity on acetate; *Candidatus* taxa are uncultured by definition and cable bacteria are not established acetate-oxidizing anode respirers. Needs reclassification or removal.
- **Default lumped contact resistance** (8 Ω Air-Cathode, 12 Ω H-Cell) is an unsourced default comparable to the electrolyte resistance; it is a calibration knob, not a measured wiring resistance.
- **Lactate couple:** complete 12 e⁻ oxidation is used; *Shewanella* oxidizes lactate only to acetate (4 e⁻), which has a different couple.
- Separator thickness is not yet a sweep parameter; ceramic ASR does not scale with electrolyte conductivity; Nafion φ is transferred from acid-form data.
- Catalogue provenance notes inside collapsed drawers remain English in the PL UI (citations intentionally unchanged).
