# Issue #44 — Quantitative Audit of GDL Flooding/Weeping, Oxygen Transport & Matched Published Benchmark Discrepancies

- **Audit date:** 2026-12-26
- **Audited baseline SHA:** `c42adb5` (`mfc-lab-model-0.9.0`, `rk4-l1-fvm40-l2-v0.8.0`, `catalogSchemaVersion 1.0.0`)
- **Scope:** Reproduce all 13 conditions across the 3 built-in DOI-cited literature summary tables (`Cheng, Liu & Logan 2006`, `Liu & Logan 2004`, `Ahn & Logan 2013`), decompose parameter/calibration mismatch vs. benchmark-evaluation defects vs. true missing physics, evaluate defensible physics options against source evidence, and document exact decisions without arbitrary coefficient tuning.

---

## 1. Executive Summary of Findings

| Finding | Classification | Quantified Evidence on `c42adb5` | Action Taken |
|---|---|---|---|
| **F1 — Cheng et al. (2006) CE discrepancy (`62.7%` vs `19.1%` at 0 DL; `71.8%` vs `32.0%` at 4 DL)** | **Benchmark evaluation methodology bug** (load mismatch: `~115 Ω` peak-power $R_{\text{opt}}$ vs `1000 Ω` fed-batch CE load) | Evaluating at the study's matched **`1000 Ω`** load gives **23.7% inst / 21.9% cycle** vs **19.1%** reported (0 DL) and **30.6% inst / 28.0% cycle** vs **32.0%** reported (4 DL), while reproducing Table 1 $k_{\text{O}_2}$ (`3.3 → 0.6 × 10⁻⁵ m/s`) identically. | **Fixed in code:** added explicit `reportedCeLoadOhm` (`1000 Ω` for Cheng 2006) to `PublishedBenchmarkConditionRow` and `ceEvaluationLoadOhm` to `PublishedBenchmarkConditionResult`, displayed in Lab & `/docs/` tables. |
| **F2 — Systematic ~2.0× power overprediction on 4-DL (`1590 vs 766 mW/m²`), Liu 2004 membraneless (`1535 vs 494 mW/m²`), and Ahn 2013 (`1620–1720 vs 604–1048 mW/m²`)** | **Uncalibrated illustrative kinetic baseline** (NOT overoptimistic GDL $j_{\text{lim,O}_2}$!) | On Cheng 4-DL peak power ($j = 4.26\text{ A/m}^2$ vs $j_{\text{lim,O}_2} = 7.59\text{ A/m}^2$), cathodic concentration loss $\eta_{\text{conc},c}$ is only **`33.1 mV` (`4.6%` of `726.3 mV` total loss)**, and $R_\Omega = 76.9\,\Omega$ closely matches Kim et al. (2007)'s `84 ± 3 Ω`. Overprediction stems primarily from illustrative neutral-pH `pt-c` $i_{0,c} = 0.02\text{ A/m}^2$ (lowering to $2\times 10^{-4}\text{ A/m}^2$ + `40 Ω` contact gives `717.5 mW/m²`) and ideal thermodynamic EMF (`1100 mV`) vs lab mixed-potential OCV (`~750–800 mV`). | **No arbitrary tuning:** keep defaults explicitly tagged `illustrative` pending independent pointwise half-cell calibration (`#43`). |
| **F3 — Bare `0-DL` vs `4-DL` power sign inversion (`1673.4` > `1589.8 mW/m²` predicted vs `538` < `766 mW/m²` reported)** | **True missing physics** (hydrostatic water weeping / catalyst-layer TPB loss + anodic $\text{O}_2$ mixed-potential depression on bare cloth) | Raising GDL saturation $s_w$ on `ptfe-0dl` alone (`0.10 → 0.85`) lowers $P_{\max}$ to `537.5 mW/m²`, **but** chokes $k_{\text{O}_2,\text{ORR}}$ below `3.3e-5 m/s`, clamping $k_{\text{cross}}$ down to `0.99e-5 m/s` (3.3× below Table 1) and falsely inflating `CE(1000 Ω)` to **`64.2%`** (3.4× above reported `19.1%`). | **Deferred honestly (no speculative `s_w` hack):** requires independent half-cell polarization data (`#43`) to separate 0-DL cathode TPB weeping from anodic $\text{O}_2$-poisoning / mixed-potential depression without violating measured $(k_{\text{O}_2}, \text{CE})$. |
| **F4 — Hot-pressed PEM power drop (`Liu & Logan 2004`) and close-spacing SEA reversal (`Ahn & Logan 2013`)** | **True missing physics** (`#26` cation/pH-splitting; close-spacing anodic $\text{O}_2$ poisoning) | Liu 2004 PEM drops predicted $P_{\max}$ by only `-4.9%` (glucose) and `-1.2%` (wastewater) vs reported `-47.0%` and `-80.8%`. Ahn 2013 6.4 mm SEA predicts `+35%` from lower $R_\Omega$ (`65.4 → 12.6 Ω`) vs reported `-10%` (`764 → 689 mW/m²`). | **Documented & cross-linked to `#26` and `#43`;** no hardcoded ordering or unverified penalty term added. |

---

## 2. Exact Reproduced Benchmark Predictions on `c42adb5`

All runs use `createPublishedBenchmarkConditionConfig(cond, bm.recommendedFidelity)` with canonical preset isolation (zero live-session leakage).

### 2.1 Cheng, Liu & Logan (2006) — PTFE Diffusion Layers (0–8 DL, L1, 28 mL, 7 cm², 4 cm, 30 °C, Pt/C 0.5 mg/cm², Glucose)
Source: *Electrochem. Commun.* **8**(3), 489–494 (`10.1016/j.elecom.2006.01.010`). Fed-batch CE measured at $R_{\text{ext}} = 1000\,\Omega$.

| Condition | Reported $P_{\max}$ [mW/m²] | Pred $P_{\max}$ [mW/m²] | $R_{\text{opt}}$ [Ω] | $E_{\text{rev}}$ / $\eta_a$ / $\eta_c$ / $\eta_\Omega$ / $\eta_{\text{conc}}$ [mV] | $j_{\text{lim,O}_2}$ [A/m²] | Reported / Pred $k_{\text{O}_2}$ [×10⁻⁵ m/s] | Reported CE [%] | Pred $\text{CE}_{\text{inst}}(R_{\text{opt}})$ [%] *(old bug)* | Pred $\text{CE}_{\text{inst}}(1000\,\Omega)$ [%] *(fixed)* | Band 2 $\text{CE}_{\text{cum}}(1000\,\Omega)$ [%] |
|---|---:|---:|---:|---|---:|---|---:|---:|---:|---:|
| `ptfe_0dl` | **538** | 1673.4 | 112.3 | 1100 / 269 / 202 / 248 / **17.5** | 13.10 | **3.3 ± 0.5** / 3.30 | **19.1** | 62.7 | **23.7** | **21.9** |
| `ptfe_2dl` | — | 1638.7 | 117.0 | 1100 / 268 / 201 / 241 / **24.1** | 9.91 | **2.9 ± 0.3** / 2.90 | — | 66.7 | 26.2 | 24.1 |
| `ptfe_4dl` | **766** | 1589.8 | 125.2 | 1100 / 265 / 199 / 229 / **33.1** | 7.59 | **2.3 ± 0.2** / 2.30 | **32.0** | 71.8 | **30.6** | **28.0** |
| `ptfe_6dl` | — | 1421.9 | 168.5 | 1100 / 254 / 191 / 187 / **58.0** | 4.55 | **1.5 ± 0.1** / 1.50 | — | 77.6 | 39.7 | 36.0 |
| `ptfe_8dl` | — | 1192.1 | 262.4 | 1100 / 238 / 178 / 138 / **77.7** | 2.98 | **0.6 ± 0.1** / 0.60 | — | 79.1 | 54.8 | 50.3 |

### 2.2 Liu & Logan (2004) — PEM vs. Membraneless & Glucose vs. Wastewater (L1, 28 mL, 7 cm², Carbon Paper)
Source: *Environ. Sci. Technol.* **38**(14), 4040–4046 (`10.1021/es0499344`).

| Condition | Reported $P_{\max}$ [mW/m²] | Pred $P_{\max}$ [mW/m²] | Ratio | $R_\Omega$ [Ω] | $\eta_{\text{conc},c}$ [mV] | Pred $k_{\text{cross}}$ [m/s] |
|---|---:|---:|---:|---:|---:|---:|
| `glucose_membraneless` | 494 ± 21 | 1535.0 | 3.11× | 76.7 | 16.4 | `3.30e-5` |
| `glucose_pem` | 262 ± 10 | 1459.6 | 5.57× | 82.6 | 15.3 | `1.25e-6` |
| `wastewater_membraneless` | 146 ± 8 | 494.3 | 3.39× | 370.9 | 3.9 | `3.30e-5` |
| `wastewater_pem` | 28 ± 3 | 488.4 | 17.44× | 376.8 | 3.8 | `1.25e-6` |

### 2.3 Ahn & Logan (2013) — Carbon-Felt Anode Thickness Series (L2, 1D FVM $N=40$, 4 cm vs SEA)
Source: *Energy Fuels* **27**(1), 271–276 (`10.1021/ef3015553`).

| Condition | Reported $P_{\max}$ [mW/m²] | Pred $P_{\max}$ [mW/m²] | Ratio | $R_\Omega$ [Ω] | $\eta_{\text{an,tot}}$ [mV] | $\eta_{\text{conc},c}$ [mV] |
|---|---:|---:|---:|---:|---:|---:|
| `felt_3_2mm_4cm` | 604 | 1620.0 | 2.68× | 70.8 | 269.8 | 30.1 |
| `felt_6_4mm_4cm` | 764 | 1657.7 | 2.17× | 65.4 | 270.3 | 28.6 |
| `felt_12_7mm_4cm` | 1048 | 1720.1 | 1.64× | 54.7 | 284.3 | 28.9 |
| `felt_6_4mm_sea` (0.2 cm) | 689 | 2240.8 | 3.25× | 12.6 | 329.5 | 36.9 |

---

## 3. Sensitivity Decomposition — Why Naive GDL $s_w$ Tuning Fails Physically

Testing orthogonal parameter variations on `Cheng 2006` `ptfe_0dl` and `ptfe_4dl`:

### 3.1 Varying GDL water saturation $s_w$ on `ptfe_0dl`
| $s_w$ | $P_{\max}$ [mW/m²] | $R_{\text{opt}}$ [Ω] | $j_{\text{lim,O}_2}$ [A/m²] | $k_{\text{cross}}$ [m/s] | $\text{CE}_{\text{inst}}(1000\,\Omega)$ [%] | Physical consistency vs Cheng 2006 |
|---:|---:|---:|---:|---:|---:|---|
| 0.10 *(default)* | 1673.4 | 112 | 13.10 | `3.30e-5` | 23.7% | Matches $k_{\text{O}_2}$ & CE, overpredicts $P_{\max}$ |
| 0.35 | 1388.5 | 180 | 4.22 | `3.30e-5` | 26.6% | Still > 4-DL unless 4-DL calibrated |
| 0.55 | 955.1 | 416 | 2.03 | `2.20e-5` *(clamped)* | 39.7% | **Violates** measured $k_{\text{O}_2} = 3.3\times 10^{-5}$ & CE `19.1%` |
| 0.70 | 708.2 | 700 | 1.31 | `1.43e-5` *(clamped)* | 54.1% | **Violates** measured $k_{\text{O}_2}$ (2.3× low) & CE (2.8× high) |
| 0.85 | 537.5 | 1072 | 0.91 | `0.99e-5` *(clamped)* | 64.2% | Hits `538 mW/m²` only by **destroying** $k_{\text{O}_2}$ & CE |

**Physical explanation:** In `computeCathodeO2TransportInternal()` (`src/simulation/engine.ts`), `kCrossoverMPerS = Math.min(kOrrMPerS, kCrossRaw)` enforces mass conservation when gas pores seal shut. On a real weeping bare 0-DL cloth, water intrudes through macro-pores (`10.2 mL/day` bulk weeping in Cheng 2006), simultaneously degrading the catalyst **three-phase boundary (TPB)** and admitting **high dissolved-$\text{O}_2$ crossover** (`3.3 × 10⁻⁵ m/s`) into the anode chamber. Raising bulk gas-pore $s_w$ alone conflates pore sealing with weeping and therefore **cannot** reproduce low $P_{\max}$, high $k_{\text{O}_2}$, and low CE simultaneously.

### 3.2 Separating Calibration Offset on `ptfe_4dl` (Keeping Measured $k_{\text{O}_2} = 2.3 \times 10^{-5}\text{ m/s}$ Intact)
| Override on `ptfe_4dl` | $P_{\max}$ [mW/m²] | $R_{\text{opt}}$ [Ω] | $\text{CE}_{\text{inst}}(1000\,\Omega)$ [%] |
|---|---:|---:|---:|
| Baseline illustrative (`i_0,c = 0.02 A/m²`, `R_contact = 0`) | 1589.8 | 125 | 30.6% |
| `i_0,c = 1.0e-3 A/m²` | 1091.7 | 129 | 27.1% |
| `i_0,c = 2.0e-4 A/m²` | 884.5 | 133 | 25.3% |
| `i_0,c = 5.0e-5 A/m²` | 732.4 | 138 | 23.8% |
| `R_contact = 60 Ω` alone | 1131.9 | 186 | 29.7% |
| `i_0,c = 2.0e-4 A/m²` + `R_contact = 40 Ω` | **717.5** | **175** | **24.8%** |

---

## 4. Defensible Engineering Decision (Issue #44)

1. **Adopted now:** Fix the genuine CE-load mismatch in `evaluatePublishedLiteratureBenchmark` (`reportedCeLoadOhm: 1000` on Cheng 2006, `ceEvaluationLoadOhm` exposed in Lab & `/docs/` tables), reducing the Cheng 2006 CE error from `+43.6 / +39.8` percentage points down to **`+4.6 / -1.4` percentage points** (Band 1) and **`+2.8 / -4.0` pp** (Band 2 cycle-integrated) with **zero tuning of solver physics**.
2. **Explicitly deferred (keep `#44` open, coordinated with `#43` and `#26`):**
   - Do **not** add an unidentifiable hydrostatic weeping penalty or arbitrarily lower built-in `pt-c` $i_{0,c}$ to match summary maxima without pointwise half-cell polarization curves (`#43`).
   - Future 0-DL weeping physics requires separating (a) catalyst-layer TPB wet-area utilization factor $f_{\text{TPB}}(\text{weeping})$ from (b) abiotic dissolved-$\text{O}_2$ transfer $k_{\text{O}_2}$, and (c) explicit anodic $\text{O}_2$ mixed-potential / biofilm depression, calibrated on held-out half-cell curves across 0 DL and 4 DL.
