# Third-Party Notices

This repository includes third-party source code, data snapshots, and derived structured catalogs under the terms of their respective open licenses.

---

## 1. `@messai-io/mess-simulations` (v0.1.0)

- **Source:** `https://github.com/Messai-io/MESS-Simulations`
- **Pinned Commit:** `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`
- **Location in repository:** `vendor/mess-simulations/` (unmodified reference) and adapted audited constants/equations in `src/simulation/constants.ts`
- **SPDX License:** `MIT`
- **Copyright:** `Copyright (c) 2025 MESSAI Community`
- **Citation (`CITATION.cff`):** Sam Frons (MESSAI), *@messai-io/mess-simulations* (v0.1.0), "Physics-based simulation and modeling tools for Microbial Electrochemical Systems"

## 2. `Messai-io/MESS-Microbes`

- **Source:** `https://github.com/Messai-io/MESS-Microbes` (`data/mess-microbes.seed.json`)
- **Pinned Commit:** `fb8b5a50ecda422fc56bb052a4b5bf2482261945`
- **Location in repository:** `src/data/catalogs/microbes.ts` (electroactive anodic organisms subset + schema mapping)
- **SPDX License:** `MIT`
- **Copyright:** `Copyright (c) 2025 MESSAI Community`

## 3. `Messai-io/MESS-Materials`

- **Source:** `https://github.com/Messai-io/MESS-Materials` (`data/electrode-catalog.snapshot.json`)
- **Pinned Commit:** `98c71d689105f2c869d1dd2cbaf95deed54646f9`
- **Location in repository:** `src/data/catalogs/materials.ts` (19 anodes, 12 cathode catalyst formulations, 7 anode surface treatments + 4 separated cathode-layer treatments, typed `catalogSchemaVersion: '1.0.0'` SI provenance records)
- **SPDX License:** `CC-BY-4.0` (Creative Commons Attribution 4.0 International)
- **Copyright:** `Copyright (c) 2025 MESSAI Community`
- **Modifications (Issue #3 provenance & SI normalization):**
  - Converted `exchangeCurrentDensity_A_per_cm2` to `A/m²` (`× 1e4`) and `electrodeAreaSpecificResistance_ohm_cm2` to `Ω·m²` (`× 1e-4`).
  - Separated upstream `specificSurfaceArea` into informational N₂ BET (`betSpecificAreaM2PerG`, never used as a solver input) vs explicitly illustrative `bioAccessibleAreaFactor` and literature-cited volumetric `volumetricSurfaceAreaM2PerM3` / `ecsaM2PerG`.
  - Quarantined upstream uncalibrated non-SI `conductivity` index (`effectivePorousConductivitySPerM` set to `unknown`/`null`; dense solid `bulkSolidConductivitySPerM` populated only from standard metal/graphite resistivity references).
  - Reconciled upstream mutually inconsistent `transferCoefficientAlpha` and `tafelSlopeMvPerDecade` pairs by retaining `transferCoefficientAlpha` with explicit `n_rds = 1` Tafel-slope identity notes.
  - Tagged upstream `peakPowerDensityMWPerM2` as `reportedPeakPowerContextMWPerM2` (`contextOnly: true`, forbidden as a solver input).
  - Added typed `GDL_CATALOG` and `CATHODE_ASSEMBLY_PRESETS` referencing Cheng, Liu & Logan (*Electrochem. Commun.* 2006, 8:489-492) and Dong et al. (*Environ. Sci. Technol.* 2012, 46:13009-13015) as catalogue metadata for Issue #5.
- **Materials Project Attribution (required by upstream `MESS-Materials`):**
  > Jain, A., Ong, S. P., Hautier, G., Chen, W., Richards, W. D., Dacek, S., Cholia, S., Gunter, D., Skinner, D., Ceder, G., & Persson, K. A. (2013). Commentary: The Materials Project: A materials genome approach to accelerating materials innovation. *APL Materials*, 1(1), 011002. https://doi.org/10.1063/1.4812323 (https://materialsproject.org)

## 4. `Messai-io/MESS-Parameters`

- **Source:** `https://github.com/Messai-io/MESS-Parameters` (`extracted-parameter-data.csv`, `paper-parameter-values.csv`, `local-corpus-values.csv`)
- **Pinned Commit:** `884827a65b6c0ea60c45273f352c37ac538aaf43`
- **Location in repository:** `src/data/catalogs/corpusRanges.ts` (precomputed SI-normalized MFC `p10` / `p50` / `p90` literature reference distributions)
- **SPDX License:** `CC-BY-4.0` (Creative Commons Attribution 4.0 International)
- **Copyright:** `Copyright (c) 2025 MESSAI Community`
- **Modifications:** Filtered to MFC rows excluding rows flagged `likely_garbage = t`, normalized to canonical laboratory units, and aggregated into `p10`, `p50`, and `p90` summary statistics.

---

### MIT License Text (`MESS-Simulations`, `MESS-Microbes`)

```text
MIT License

Copyright (c) 2025 MESSAI Community

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Creative Commons Attribution 4.0 International (`MESS-Materials`, `MESS-Parameters`)

Full license text: https://creativecommons.org/licenses/by/4.0/legalcode
