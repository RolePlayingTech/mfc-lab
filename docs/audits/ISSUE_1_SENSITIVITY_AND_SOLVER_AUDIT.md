# Issue #1 Audit — Parameter Sensitivity, Control Causality & Solver Consistency

> **Issue:** GitHub Issue #1 (*P0 · Audit parameter sensitivity, controls and solver consistency*)  
> **Baseline Audited:** `main` @ `96ce423` (v0.2 Studio preview; `Air-Cathode MFC` + `Dual-Chamber H-Cell`, L0/L1 Float64 Web Worker)  
> **Date:** 2026-12-11  
> **Status:** Audit completed; scoped correctness, labeling, validation, worker-sync, and numerical consistency fixes implemented in this slice. Scientific model extensions (catalysis, ORR/GDL, anode thickness, temperature/pH electrochemistry, coupled biology) remain strictly scoped to Issues #3–#8 without artificial sensitivity inflation.

---

## 1. Executive Summary & Build Parity

The maintainer's observations in Issue #1 (*"external resistance dominates; anode material, pH within a band, thickness and catalyst often have small effects"*) were reproduced quantitatively against the TypeScript simulation kernel (`src/simulation/engine.ts`, `src/simulation/analytics.ts`).

- **Build parity:** Local `dist/` matched current `src/`; GitHub Pages is not enabled (`404`) and GitHub Deployments count is `0`. No stale deployed-vs-local divergence exists; all observed behavior originates directly from the L1 equations, default presets, and UI/worker wiring on `main`.
- **Four distinct causes separate genuine physical bottlenecks from model limitations and code defects:**
  1. **One-way biological coupling (`r_COD → I_supply` ceiling only):** In `evaluateCircuit()`, biological COD uptake `r_COD` is computed independently of electrical current `I` and anode potential, entering the circuit only as an upper cap `I ≤ electronSupplyBoundA`. At default presets, supply headroom is `2.33×` (Air-Cathode `t=0`, `3.29×` at `d10`) and `4.96×` (H-Cell `t=0`, `5.58×` at `d10`). Whenever `I_circuit < I_supply` (`solverStatus === 'ok'`), **`pH`, most microbes, and chamber volume have strictly `0.000%` effect on instantaneous `V`, `I`, and `P`**, while over `0..60 d` runs, slowing `r_COD` (cold `15 °C`, sub-optimal `pH`, weak microbe) paradoxically **increases** cumulative batch energy (`+14%` to `+88%`) and Coulombic efficiency.
  2. **Preset external load mismatch (genuine load dominance):** Default `R_ext` (`150 Ω` Air-Cathode vs `R_ohmic = 18.7 Ω`, `R_opt = 50.0 Ω`; `250 Ω` H-Cell vs `R_ohmic = 59.0 Ω`, `R_opt = 67.6 Ω`) places `70–79%` of reversible voltage across the external load resistor, naturally attenuating internal kinetic/ohmic sensitivity.
  3. **Known reduced-order L1 approximations & missing mechanisms (deferred honestly to Issues #3–#8):**
     - Cathode activation loss uses symmetric Butler–Volmer (`α = 0.5`) with stoichiometric `n = 4` (`29.9 mV/dec` Tafel slope vs `90–150 mV/dec` in catalog, unused), underestimating ORR overpotential by `3–5×` (`pt-c` `14.2 mV`, `plain-carbon` `73.5 mV`).
     - BET `specificSurfaceArea` is applied via `sqrt(SSA)`, inflating high-BET carbons by `19–39×` so 4 non-PGM cathodes exceed `Pt/C` by `2.65–3.37×`, `activated-carbon` differs from `Pt/C` by only `-0.55%`, and low-conductivity `biochar` (`conductivity = 2`, unused) outperforms `graphite-brush` (`+5.1%`).
     - Temperature enters `RT/nF` overpotentials without Arrhenius scaling of `i0` or ionic conductivity `σ`, producing an inverted negative slope (`dP/dT < 0`, `-1.0%` from `15→30 °C`) in non-supply-limited operation.
     - Nernst substrate activity is clamped at `Math.min(10, S/K_S)`, yielding exact `0.000%` instantaneous COD response above `1200 mg/L` in non-supply-limited states.
     - `anodeThickness` does not exist in UI, config, solver, or 3D geometry (specified for L2 in [AIR_CATHODE_ANODE_THICKNESS_MODEL.md](../AIR_CATHODE_ANODE_THICKNESS_MODEL.md) / Issue #4).
  4. **Concrete code, balance, validation, and worker defects (D1–D10, fixed in Issue #1):** Mid-run geometry mutation breaking COD mass balance (`D1`), cathode-scoped treatments applied to the anode (`D2`), hidden constrained-branch voltage residuals and misclassified transport limits (`D3`), stale worker analytics after Play/Pause and main-thread A/B execution (`D4`), abiotic `X_0 = 0` resurrection to mature biofilm (`D5`), short-HRT Euler overshoot/mass violation and speed-dependent substep drift (`D6–D7`), incomplete config validation & L0 UI/warning leakage (`D8`), and polarization peak miss (`-7.71%`) + depleted-COD phantom tornado swing + A/B chart peak label bug (`D10`).

---

## 2. Complete Control-to-Solver Trace Matrix (Baseline Audit)

Classification: **Active** (coupled physics), **Conditional** (coupled only in specific regimes/modes/time), **Geometry-only** (3D/CAD only), **Display-only** (UI/camera/theme), **Ignored/Dead**, **Mismatched** (UI/worker/solver/scene bug), **Not Implemented**.

| # | UI Control & Location | Config / State Path | Solver Path | Charts / Metrics | 3D & 2D Scene | Baseline Classification & Issue #1 Disposition |
|---|---|---|---|---|---|---|
| 1 | Reactor Topology (`App.tsx`) | `reset(getPresetForTopology)` | Ohmic, GDL boost, O₂ crossover, OCV shift | All reset & update | Swaps Air-Cathode ↔ H-Cell (3D & 2D) | **Active** |
| 2 | Mode (`Explore` \| `Research`) | Local React state | None (preserves worker) | Swaps panel | Same scene | **Display-only** |
| 3 | Theme (`Light` \| `Dark`) | Local React state | None | CSS tokens | Studio lighting & 2D palette | **Display-only** |
| 4 | Language (`PL` \| `EN`) | Local React state | None | Dictionaries | Labels & 2D text | **Display-only** (expanded EN/PL keys for new warnings/labels) |
| 5 | 2D / 3D Toggle | Local React state | None | Unchanged | `StudioScene` ↔ `Reactor2DFallback` | **Display-only / Mismatched** (2D omits chamber dims/area/colors; visual parity tracked in #2/#12) |
| 6 | Visual Mode (`Static`/`Biofilm`/`Flow`) | Local React state | None | None | Particle flow, fluid opacity, biofilm highlight | **Display-only** |
| 7 | Camera Presets & Reset | Local React state | None | None | `CameraRig`, cutaway, explode | **Display-only** (dead imperative `resetCamera` noted; camera polish in #2/#12) |
| 8 | Export STL / OBJ | `sceneRef` export | None | CAD download | Active Three.js group | **Geometry-only** |
| 9 | Quick A/B Compare (`A/B`) | `handleQuickPairCompare` | **Baseline bypassed worker** (sync 5d loop on UI thread) | Populates Runs A/B | Unchanged | **Mismatched → Fixed in #1 (D4)** (moved into Web Worker) |
| 10 | Part Legend / Click | Local `selectedPart` | None | Anatomy card in Explore only | Part tint `#0ea5e9` | **Display-only** |
| 11 | Play / Pause | Worker `play`/`pause` | `setInterval(100 ms)` → `stepSimulation` | **Baseline left Polarization & Tornado stale** | Updates biofilm, fluid, pulses | **Active / Mismatched → Fixed in #1 (D4)** (throttled play + pause analytics emission) |
| 12 | Step `+1h` / `+1d`, Reset, Phase Seek | Worker `step`/`reset`/`seekToTime` | `stepSimulation` + `emitAnalytics` | All update | Updates | **Active** (fixed-grid CFL-safe stepping in D6–D7) |
| 13 | Speed (`1×`, `1h/s`, `30d/60s`) | Worker `setSpeed` | **Baseline changed Euler `h`** (`0.1/360/540/600 s`) | `0.04–0.09%` 10d drift | Indirect | **Active / Minor mismatch → Fixed in #1 (D7)** (strict speed invariance `< 1e-6`) |
| 14 | Fidelity `L0` \| `L1` | `reset({ fidelity })` | `L0`: linear `E_oc/(R_int+R_ext)`; `L1`: nonlinear | **Baseline left 13 L1 controls enabled & ran microbe checks in L0** | Updates currents | **Active / Mismatched → Fixed in #1 (D8)** (L1 controls disabled/labeled & microbe warnings suppressed in L0) |
| 15 | Batch \| Continuous | `updateConfig({ flowRateM3PerS })` | Time-only (`stepSimulation`); `0%` frozen effect | Trajectories only | Tubing tracers (`Q > 0`) | **Conditional (time-only) / Mismatched → Fixed in #1** (Continuous restores preset 16 h HRT rather than arbitrary `1.5e-8 m³/s`) |
| 16 | External Load Resistance (`10–3000 Ω` / Explore `20–2000 Ω`) | `updateConfig({ externalResistanceOhm })` | Active in L0 & L1 (`I·R_ext`) | Dominant (`e = -0.69` Air, `-0.53` H-Cell) | Pulse speed (3D resistor bands decorative) | **Active → Enhanced in #1 (D8)** (explicit `OCV (∞ Ω)` toggle added) |
| 17 | Operating Temperature (`10–45 °C`) | `updateConfig({ temperatureK })` | L1: `tempFactor` (supply bound), `E_rev`, `η_act`/`η_conc` (`+RT/nF`); dead in L0 | **Inverted `dP/dT < 0`** in `ok` regime; cliff `>30 °C` | None | **Conditional** (electrochemical `T`-dependence scoped to Issue #6; disabled in L0) |
| 18 | Anolyte pH (`4.5–9.5`) | `updateConfig({ ph })` | L1: ONLY `phFactor → r_COD → I_supply`; dead in L0 | **`0.000%` V/I/P** in supply headroom (`6.0–7.5` Air `t=0`; **all `4.5–9.5`** H-Cell `d10`) | None | **Conditional** (pH electrochemistry scoped to Issue #6; disabled in L0) |
| 19 | Initial Biodegradable COD (`100–4000 mg/L`) | `reset` (`initialCod` + `influentCod`) | L1: `monod → I_supply`, Nernst clamped `>1200 mg/L`; dead in L0 | `+4.2%` `100–1200 mg/L`, **`0.000%` `>1200 mg/L`** in `ok` regime | Anolyte tint & 2D text | **Conditional** (Nernst/feed coupling in #6/#7; disabled in L0) |
| 20 | Electrolyte Conductivity (`0.15–2.5 S/m`) | `updateConfig({ electrolyteConductivitySPerM })` | L1 derived-R: `electrolyteOhm ∝ 1/σ`; dead in L0 / manual-R / fixed-load constrained | `span 45%` Air, `81%` H-Cell (`ok`) | None | **Active (L1 derived-R `ok`) / Conditional** |
| 21 | Anode Material (19) | `updateConfig({ anodeMaterialId })` | L1: `i0`, `sqrt(SSA)`, `ASR`, `surfaceBioFactor`, `i_lim`; `conductivity`/`α`/`Tafel` unused; dead in L0 | `span 36.3%` Air, `37.5%` H-Cell (BET `sqrt(SSA)` distortion) | 3D color + brush mesh (Air-Cathode only) | **Active (distorted)** (catalog provenance & BET fix in #3; `anodeMat.warnings` surfaced in #1) |
| 22 | Anode Surface Treatment (11 → 7 anode-scoped) | `updateConfig({ surfaceTreatmentId })` | **Baseline applied 4 cathode treatments to anode (`gdl` 100% dead, `waterproofing` `-30%` anode bio)** | `span 5.5%` fixed / `38%` peak Air `t=0` | None | **Mismatched / Partially Dead → Fixed in #1 (D2)** (filtered to `scope !== 'cathode'` + engine guard; cathode treatments move to #5) |
| 23 | Cathode Catalyst (12) | `updateConfig({ cathodeMaterialId })` | L1: `i0·sqrt(SSA)·10·gdlBoost`, `ASR`; `α`/`Tafel` unused; `n=4` Tafel `30 mV/dec` | `span 20.0%` Air `t=0`, **`0.0%` in fixed-load constrained**; 4 non-PGM beat `Pt/C` | 3D cathode color only | **Conditional / Distorted** (ORR/GDL kinetics scoped to #5) |
| 24 | Separator / Membrane (4, H-Cell only) | `updateConfig({ membraneMaterialId })` | H-Cell L1 only (`membraneOhm` + O₂ crossover); Air-Cathode hardcodes `'membraneless'` | `span 3.2%` fixed / `7.8%` peak H-Cell `t=0`; `22.6%` supply-limited | 3D H-Cell membrane color/opacity | **Conditional (H-Cell L1 only)** |
| 25 | Dominant Electrogen (16) | `updateConfig({ microbeId })` | L1: `activityMultiplier`, `ceBonus`, T/pH windows → `r_COD`/`I_supply` only; `midpointPotentialV`/`eetDirection` unused | **`0.000%` V/I/P** for `12/16` (Air `t=0`) & `15/16` (H-Cell `t=0`) | None | **Conditional** (mechanistic profiles scoped to #7) |
| 26 | Electrode Spacing (`0.8–10 cm`) | `updateConfig({ electrodeSpacingM })` | L1: `electrolyteOhm ∝ d` & O₂ crossover `∝ 1/d`; dead in L0 | `span 42%` Air / `56%` H-Cell; Air `P_max` peaks near `~2 cm` | 3D spacing & Air-Cathode 2D label | **Active (L1) / Conditional** |
| 27 | Projected Electrode Area (`4–120 cm²`) | `updateConfig({ electrodeAreaM2 })` | L1: shared anode=cathode area; L0: divides `I/A` & `P/A` only | `P_total` rises (`1.25→3.40 mW`), `P/A` drops `11×` (`e = -0.78`) | 3D electrode height/width | **Active** (independent anode/cathode areas scoped to #4/#5) |
| 28 | Chamber Width / Height / Depth (`4–14 cm`) | `updateConfig({ geometry })` → `anodeVolumeM3` | L1: bulk volume `V` (`I_supply` & dynamic COD/HRT); **`0.000%` fixed-load effect** at defaults; **baseline broke COD mass balance at `t>0`!** | **`0.000%`** fixed-load Air/H-Cell & H-Cell `P_max`; `e = +2.0` when supply-limited | 3D box framing (clamped on Air-Cathode depth) | **Conditional / Mismatched → Fixed in #1 (D1)** (resets run state when `t>0` so mass balance stays exact + explicit physical-scope note) |
| 29 | Derive Ohmic R Checkbox | `updateConfig({ deriveInternalResistance })` | L1: derived vs fallback `internalResistanceOhm`; **ignored in L0**; **baseline had no manual `R_int` input** | Jumps `18.7→25 Ω` Air / `59→85 Ω` H-Cell | None | **Conditional / Mismatched → Fixed in #1 (D8)** (explicit manual `R_int` slider exposed when unchecked or in L0; checkbox disabled in L0) |
| 30 | `anodeThickness` (Issue #1 request) | **Absent** | **Absent** | **Absent** | Fixed mesh thickness | **Not Implemented** (L2 porous electrode model scoped to Issue #4) |

---

## 3. Quantitative Sensitivity Matrix (Baseline `main` @ `96ce423`)

### 3.1 Baseline Operating Regimes (Both Reactors, Fixed-Load vs Peak Power)

| Regime | $R_{\text{ext}}$ [Ω] | $R_{\Omega}$ [Ω] | $E_{\text{rev}}$ [mV] | $V_{\text{term}}$ [mV] | $\eta_a$ [mV] | $\eta_c$ [mV] | $\eta_{\Omega}$ [mV] | $\eta_m$ [mV] | $\Delta V_{\text{res}}$ [mV] | $I$ [mA] | $I_{\text{sup}}$ [mA] | $I_{\text{sup}}/I$ | $P_{\text{fix}}$ [mW/m²] | $P_{\max}$ [mW/m²] (@ $R_{\text{opt}}$) | Status (Baseline → Post-#1) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `air_t0` (default) | 150 | 18.70 | 803.8 | 635.5 | 72.7 | 14.2 | 79.2 | 2.0 | `0.0` | 4.237 | 9.888 | `2.33×` | 1077.0 | 1957.0 @ 50.0 Ω | `ok` |
| `air_dev10d` (cont.) | 150 | 18.70 | 799.9 | 632.3 | 72.6 | 14.2 | 78.8 | 2.0 | `0.0` | 4.215 | 13.879 | `3.29×` | 1066.2 | 2222.3 @ 28.8 Ω | `ok` |
| `hcell_t0` (default) | 250 | 59.01 | 773.6 | 542.5 | 88.0 | 13.3 | 128.1 | 1.8 | `0.0` | 2.170 | 10.765 | `4.96×` | 470.9 | 683.9 @ 67.6 Ω | `ok` |
| `hcell_dev10d` (cont.) | 250 | 59.01 | 772.2 | 541.4 | 87.9 | 13.3 | 127.8 | 1.8 | `0.0` | 2.166 | 12.075 | `5.58×` | 469.0 | 680.9 @ 67.7 Ω | `ok` |
| `air_ohmic` (0.15 S/m, 8 cm) | 40 | 232.20 | 803.8 | 107.5 | 61.1 | 10.0 | 624.0 | 1.3 | `0.0` | 2.687 | 13.066 | `4.86×` | 115.6 | 241.7 @ 252.2 Ω | `ok` |
| `hcell_ohmic` (0.15 S/m, 8 cm) | 40 | 484.34 | 773.6 | 52.5 | 75.1 | 8.8 | 636.1 | 1.1 | `0.0` | 1.313 | 11.048 | `8.41×` | 27.6 | 103.6 @ 527.9 Ω | `ok` |
| `air_act` (bare plate/C, 60 Ω) | 60 | 11.31 | 803.8 | 308.7 | 141.5 | 77.1 | 58.2 | 4.0 | `214.3` | 5.146 | 5.146 | `1.00×` | 635.5 | 1076.6 @ 101.7 Ω | `supply_limited` |
| `hcell_act` (bare plate/C, 60 Ω) | 60 | 21.53 | 773.6 | 391.6 | 146.1 | 87.0 | 140.5 | 8.5 | `0.0` | 6.526 | 8.443 | `1.29×` | 1022.1 | 1135.6 @ 39.8 Ω | `ok` |
| `air_supply` (80 mg/L, X=0.06) | 40 | 18.70 | 787.4 | 40.9 | 37.3 | 4.1 | 19.1 | 0.5 | `685.6` | 1.022 | 1.022 | `1.00×` | 16.7 | 297.0 @ 710.6 Ω | `supply_limited` |
| `hcell_supply` (80 mg/L, X=0.06) | 40 | 59.01 | 757.4 | 48.2 | 73.0 | 8.2 | 71.2 | 1.0 | `555.9` | 1.206 | 1.206 | `1.00×` | 23.3 | 291.4 @ 501.1 Ω | `supply_limited` |
| `air_mass` (8 cm², 5 Ω, high COD/X) | 5 | 14.00 | 804.9 | 38.6 | 144.6 | 35.3 | 108.1 | 119.5 | `358.8` | 7.722 | 17.385 | `2.25×` | 372.7 | 4458.5 @ 64.5 Ω | `supply_limited` → **`transport_limited`** |
| `hcell_mass` (8 cm², 5 Ω, high COD/X) | 5 | 23.75 | 774.8 | 26.6 | 140.3 | 37.7 | 126.5 | 118.3 | `325.3` | 5.325 | 19.376 | `3.64×` | 177.3 | 2783.9 @ 85.9 Ω | `supply_limited` → **`transport_limited`** |

### 3.2 Continuous Normalized Elasticities $e = (\partial P/\partial x)(x/P)$ & Full UI-Range Spans

| Input [UI Range] | `air_t0` Fixed $e$ (Span%) | `air_t0` Peak $e$ (Span%) | `hcell_dev10d` Fixed $e$ (Span%) | `hcell_dev10d` Peak $e$ (Span%) | `air_ohmic` Fixed $e$ | `air_supply` Fixed $e$ | `air_mass` Fixed $e$ | Dominant Mechanism |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `R_ext` [10–3000 Ω] | `-0.688` (88.2%) | — | `-0.532` (108.0%) | — | `+0.69` | `+1.000` | `+1.000` | Load voltage divider; linear $P = I_{\text{cap}}^2 R_{\text{ext}}/A$ when capped |
| `electrodeArea` [4–120 cm²] | `-0.778` (264%) | `-0.695` (141%) | `-0.606` (135%) | `-0.177` (61%) | `+0.39` | `-1.000` | `+1.000` | $P_{\text{total}}$ rises with $A$, while $P/A$ falls due to fixed $R_{\text{ext}}$, fixed `contactsOhm`, volumetric $I_{\text{sup}}$ |
| `conductivity` [0.15–2.5 S/m] | `+0.118` (45.0%) | `+0.210` (74.6%) | `+0.270` (81.1%) | `+0.650` (156%) | `+1.26` | `0.000` | `0.000` | Inactive when current is pinned by supply/transport cap |
| `spacing` [0.8–10 cm] | `-0.118` (42.0%) | `+0.020` (58.2%) | `-0.270` (56.4%) | `-0.650` (162%) | `-1.26` | `+0.857` | `0.000` | Ohmic vs O₂-crossover trade-off (`P_max` peaks near `2.0 cm` in Air-Cathode) |
| `temperature` [10–45 °C] | `-0.019` (99.2%) | `+0.814` (94.9%) | `-0.022` (62.4%) | `-0.031` (54.0%) | `-0.02` | `+3.120` | `0.000` | Inverted `dP/dT < 0` in `ok` regime ($+RT/nF$ overpotential, constant $i_0, \sigma$) |
| `pH` [4.5–9.5] | `0.000` (100%*) | `-1.650` (102%) | `0.000` (0.0%) | `0.000` (31.0%) | `0.000` | `-6.084` | `0.000` | Zero inside supply headroom (`[6.0, 7.5]` Air `t=0`; full `[4.5, 9.5]` H-Cell `d10`) |
| `COD` [100–4000 mg/L] | `+0.017` (4.2%) | `+0.071` (43.0%) | `+0.018` (4.5%) | `+0.019` (4.7%) | `+0.02` | `+1.200` | `0.000` | Clamped to `0.000%` above `1200 mg/L` (`Math.min(10, S/K_S)`) in `ok` regime |
| `chamber W/H/D` [4–14 cm] | `0.000` (0.0%) | `+0.536` (35–51%) | `0.000` (0.0%) | `0.000` (0.0%) | `0.000` | `+2.000` | `0.000` | Enters $I_{\text{sup}} \propto V$ and dynamic retention only |

*\*Span reflects extreme pH (`4.5`/`9.5`) crashing `I_supply`; local sensitivity across `pH ∈ [6.0, 7.5]` is strictly `0.0000`.*

### 3.3 Categorical Catalog Spans (% of Baseline Power Density) & Time Evolution (`0..60 d`)

| Regime | Anodes (19) Fix/Pk | Cathodes (12) Fix/Pk | Treatments (11) Fix/Pk | Membranes (4) Fix/Pk | Microbes (16) Fix/Pk |
|---|---:|---:|---:|---:|---:|
| `air_t0` | `36.3%` / `56.2%` | `20.0%` / `16.9%` | `5.5%` / `38.0%` | `0.0%` / `0.0%` | `98.5%` / `94.2%` (`12/16` identical) |
| `hcell_t0` | `37.5%` / `44.7%` | `20.9%` / `23.3%` | `5.9%` / `6.2%` | `3.2%` / `7.8%` | `91.6%` / `75.1%` (`15/16` identical) |
| `air_act` | `255.5%` / `118.2%` | `0.0%` / `15.4%` | `185.6%` / `68.8%` | `0.0%` / `0.0%` | `108.9%` / `96.7%` |
| `air_supply` | `88.0%` / `56.3%` | `0.0%` / `8.9%` | `107.0%` / `56.9%` | `0.0%` / `0.0%` | `108.9%` / `98.6%` |
| `hcell_supply` | `202.7%` / `89.3%` | `0.0%` / `12.0%` | `207.0%` / `70.8%` | `22.6%` / `9.3%` | `137.7%` / `106.8%` |

**0..60 d Dynamic Behavior (Air-Cathode & H-Cell, Batch & Continuous):**
- **Air-Cathode Continuous (`HRT = 16 h`):** reaches steady state around `d20–d30` (`COD = 525 mg/L`, `X = 424 mg/L`, `P = 1065 mW/m²`, `CE = 14.2%`, `E_60d = 3837 mWh`).
- **Air-Cathode Batch (`Q = 0`):** depletes `1000 mg/L` COD to `0` by `d3–d4` (`E_30d = 142.1 mWh`, `CE = 22.8%`). Because `r_COD` is decoupled from `I`, stressed/slower biology yields higher batch energy (`T=15 °C`: `267.3 mWh` `+88.1%`; `pH=7.8`: `228.7 mWh` `+60.9%`; `pH=6.2`: `194.0 mWh` `+36.5%`; `Clostridium`: `171.7 mWh` `+20.9%`; `graphite-plate`: `162.4 mWh` `+14.3%`). Fixing this inversion requires mechanistic electrogenic vs non-electrogenic COD coupling (Issue #7), not an ad-hoc multiplier.
- **2-Way Interactions:** `pH × R_ext` dead band shrinks from `[5.4, 8.2]` (`1000 Ω`) to `[6.0, 7.5]` (`150 Ω`) to zero (`≤ 50 Ω`). `T × R_ext` flips from physical positive `dP/dT` (`10→30 °C` at `20 Ω`, `92.7→975.9 mW/m²`) to inverted negative `dP/dT` (`15→30 °C` at `150 Ω`, `1086.4→1075.6 mW/m²`).

---

## 4. Unused Catalog / Config Fields & Empirical Multipliers Audit

- **Unused `ElectrodeMaterialEntry` fields (`src/data/catalogs/materials.ts`):** `popularity`, `conductivity` (`2–6000` ignored by solver), `embodiedCarbon`, `recyclability`, `transferCoefficientAlpha`, `tafelSlopeMvPerDecade`, `peakPowerDensityMWPerM2`. (`anodeMat.warnings` was previously unrendered in UI; now rendered.)
- **Unused `SurfaceTreatmentEntry` fields:** `scope` (now enforced by D2 filter/guard), `costDelta`.
- **Unused `MicrobeEntry` fields (`src/data/catalogs/microbes.ts`):** `eetDirection`, `midpointPotentialV` (`electrogenStrength`, `eetMechanism` display-only).
- **Unused `SimulationConfig` field:** `exchangeCurrentDensityApm2` (overridden by catalog anode/cathode `i0`).
- **Unverified multipliers/clamps retained explicitly as illustrative L1 (documented for Issues #3–#7):** `bridgeFactor = 2.2 | 1.05`, `membraneAreaFactor = 0.65 | 1.0`, `contactsOhm = 12 | 8`, `i0Anode` `× 25`, `i0Cathode` `× 10 × cathodeGdlBoost (1.8)`, `effectiveLimitingApm2` `× 1.45 × anode.SSA^0.15`, `Math.max(0.5, SSA)`, `Math.min(10, S/K_S)`, `tempFactor ∈ [0.05, 1.6]`, `spacingPenalty ≤ 0.42`, `effectiveCeCeiling ∈ [0.08, 0.92]`.

---

## 5. Defects D1–D10 & Clean Scope Boundary with Issues #2–#8

### Defects Remediated in Issue #1
- **D1 (`simulation.worker.ts`, `ResearchPanel.tsx`):** Geometry edits (`width`/`height`/`depth`) when `timeS > 0` reset simulation state cleanly so `massBalanceResidualKg` stays `0` (`< 1e-15 kg`, down from `8.25e-5 kg`), paired with explicit UI note explaining bulk-volume vs frozen fixed-load scope.
- **D2 (`materials.ts`, `engine.ts`, `ResearchPanel.tsx`):** Anode surface treatment selector filtered to `scope !== 'cathode'` (7 valid options); `validateConfig` rejects cathode-scoped treatments on the anode and `engine.ts` defensively falls back to untreated if bypassed. Catalog retains all 11 records for Issue #5.
- **D3 (`types.ts`, `engine.ts`, `analytics.ts`, `MiniCharts.tsx`):** Added `'transport_limited'` to `CircuitOutputs['solverStatus']` when `iTransportMaxA < electronSupplyBoundA`; exposed `voltageBalanceResidualV` on `SimulationSnapshot`, plotted unclosed voltage surplus + status badge in `LossBreakdownChart`, and added a `voltage_balance` sanity check in `runPhysicsSanityChecks`.
- **D4 (`protocol.ts`, `simulation.worker.ts`, `useSimulationWorker.ts`, `App.tsx`):** Added monotonic `requestId` / generation guards, throttled analytics during `play()`, guaranteed analytics emission on `pause()` and all state-changing commands, eliminated duplicate `buildSnapshot()` calls, and moved `Quick A/B` 5-day comparison into the Web Worker.
- **D5 (`engine.ts`):** Preserved sterile abiotic controls (`X_0 === 0` stays strictly `0` over 60+ days instead of resurrecting to `399.7 mg/L` / `1066 mW/m²`).
- **D6–D7 (`engine.ts`):** Replaced variable-step explicit Euler with CFL-safe (`h ≤ min(MAX_SUBSTEP_S, 0.25·V/Q)`) conservative midpoint RK2 stepping, eliminating short-HRT (`300 s`, `S_in = 0`) overshoot & mass violation (`-3.09e-4 kg → < 1e-16 kg`) and achieving strict playback speed invariance (`< 1e-6` relative COD/voltage difference across `1×–43200×` and `seekToTime`).
- **D8 (`engine.ts`, `analytics.ts`, `ResearchPanel.tsx`, `App.tsx`, `i18n/*`):** Completed `validateConfig` (`influentCod >= 0`, `maxBiomass > 0`, `biomassYield >= 0`, `biomassDecayRate >= 0`, `limitingCurrentDensity > 0`, catalog ID existence); suppressed L1 microbe warnings/checks and disabled/labeled L1-only controls in `L0`; exposed manual `R_int (Ω)` slider when `deriveInternalResistance` is unchecked or in `L0`; added explicit `OCV (∞ Ω)` toggle; rendered distinct localized warning banners per warning code plus `anodeMat.warnings`.
- **D10 (`engine.ts`, `analytics.ts`, `MiniCharts.tsx`, `RunsCompareTab.tsx`, `i18n/*`):** Refined `computePolarizationCurve` grid (dense log sweep + local `R_opt` refinement + active `R_ext` operating point) reducing Air-Cathode `P_max` miss from `-7.71%` to `< 0.5%`; fixed depleted-COD (`S = 0`) phantom tornado swings and renamed parameter label to current bulk COD (`S`); fixed `-0` tornado display and Run A vs Run B peak power label in A/B `PolarizationChart`.

### Scope Boundary with Issues #2–#8 (Not Changed Here)
- **Issue #2:** Two-band live developed-biofilm reference lab vs below-the-fold optional 0..60 d dynamic experiment (inoculum presets, logged interventions, stabilization criteria, full multi-chart trajectories).
- **Issue #3:** Material/catalyst catalog provenance, SI normalization, and replacing BET `sqrt(SSA)` with verified surface-area semantics.
- **Issue #4:** Independent anode/cathode projected areas and 1D finite-volume porous anode thickness (`L2`).
- **Issue #5:** Catalogue-first cathode catalyst formulation, loading (`mg/cm²`), `n_rds = 1` / `α` ORR Tafel kinetics, GDL oxygen transport/flooding, and cathode surface treatments.
- **Issue #6:** Evidence-backed temperature dependence of `i0` & electrolyte conductivity `σ` (resolving inverted `dP/dT < 0`), Nernst substrate/pH electrochemistry (removing `10·K_S` clamp).
- **Issue #7:** Mechanistic pure-culture/consortium microbiology, coupled electrogenic vs non-electrogenic COD allocation (resolving batch-energy inversion & `Y + CE ≤ 1` closure).
- **Issue #8:** Scientific bottleneck explainer panel, anode/cathode half-cell reference polarization curves, and fixed-load vs `P_max` diagnostic overlays.

---

## 6. Verified Before/After Quantitative Remediation Metrics (Issue #1 Slice)

| Check / Defect | Baseline (`main` @ `96ce423`) | Post-Issue #1 Fix | Verification |
|---|---|---|---|
| **D1** Mid-run geometry edit (`width` `7.5→12 cm` at `d10`) `massBalanceResidualKg` | `8.25e-5 kg` (`mass_conservation` **FAIL**) | `< 1e-15 kg` (clean `t=0` reset, **PASS**) | `tests/unit/worker.test.ts`, `tests/e2e/lab.spec.ts` |
| **D2** Cathode treatments (`gdl`, `waterproofing`, etc.) in anode dropdown & engine | 11 options (4 cathode-only misapplied; `gdl` 0% dead; `waterproofing` `-30%` `r_COD`) | 7 anode/both options; `validateConfig` rejects cathode scope; engine guard matches untreated (`< 1e-12`) | `tests/unit/sensitivity-audit.test.ts`, `tests/e2e/lab.spec.ts` |
| **D3** Transport-limited (`air_mass`/`hcell_mass`) status & voltage residual | Mislabeled `supply_limited`; `325–359 mV` residual hidden in chart & sanity checks | Distinct `transport_limited` status; `voltageBalanceResidualV` exposed on snapshot, `LossBreakdownChart` & `voltage_balance` sanity check | `tests/unit/sensitivity-audit.test.ts`, `MiniCharts.tsx` |
| **D4** Stale analytics on Play/Pause & main-thread Quick A/B | `startLoop`/`pause` never emitted analytics; `handleQuickPairCompare` ran 5d sims on UI thread | Throttled `play` + guaranteed `pause` analytics, monotonic `generation`/`requestId`, worker-executed `runQuickPairCompare` | `tests/unit/worker.test.ts`, `tests/e2e/lab.spec.ts` |
| **D5** Sterile abiotic control (`X_0 = 0`) at `d60` | Resurrected to `399.7 mg/L`, `1066.0 mW/m²` | Strictly `0.0 mg/L`, `0.0 mW/m²`, `biofilmCoverage = 0` | `tests/unit/sensitivity-audit.test.ts` |
| **D6** Short-HRT (`300 s`, `S_in = 0`) washout mass residual & step-up overshoot | `-3.09e-4 kg` (`-100%` error); `S = 1.80 > S_in = 1.0` overshoot | `5.42e-20 kg` residual; `S ≤ S_in` strictly bounded | `tests/unit/sensitivity-audit.test.ts` |
| **D7** Playback speed invariance (`1×..43200×` & `seekToTime`) max relative drift | `9.46e-4` (batch 10d COD), `6.89e-4` (cont. 1d COD) | `2.03e-7` (batch 10d COD), `2.24e-7` (cont. 1d COD), `1.97e-9` (voltage), `2.75e-8` (energy) | `tests/unit/sensitivity-audit.test.ts` |
| **D8** Validation & L0 isolation | Accepted negative `influentCod`/`yield`, `maxBiomass=0` (`NaN`), unknown IDs; L0 enabled 13 L1 controls & ran microbe warnings | Full validation; L0 disables/labels L1 controls & suppresses organism warnings/check; explicit `OCV (∞ Ω)` toggle & manual `R_int` slider; distinct localized warnings + `anodeMat.warnings` | `tests/unit/sensitivity-audit.test.ts`, `tests/e2e/lab.spec.ts` |
| **D10** Polarization `P_max` accuracy (Air-Cathode `25 cm²` sharp knee) | `-7.71%` (`1806.1` vs `1957.0 mW/m²`) | **`-0.0014%`** (`1956.97` vs `1957.00 mW/m²`; max error across 6 combos `0.0014%`) | `tests/unit/sensitivity-audit.test.ts` |
| **D10** Depleted batch (`d30`) tornado COD swing & A/B chart labels | `+198.4 mW/m²` phantom swing; `-0` display; Run A label showed Run B max | `0.0 mW/m²` honest swing; zero `-0`; Run A & Run B show independent peaks | `tests/unit/sensitivity-audit.test.ts`, `tests/e2e/lab.spec.ts` |

