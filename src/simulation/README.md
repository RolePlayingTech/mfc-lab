# `src/simulation/` — Pure TypeScript Physics Kernel

## Boundary & Rules
- **Zero DOM, React, or Three.js imports.** Must execute identically in Node (Vitest) and Web Workers.
- **Canonical SI units internally:** `kg O₂-eq/m³` for COD, `m³` for volume, `m²` for electrode area, `s` for time, `K` for temperature (convert °C only at UI/API boundaries), `Ω`, `A`, `V`.
- **Fidelity Levels (v0.1):**
  - `L0`: linear equivalent circuit ($E_{\text{oc}}$, $R_{\text{int}}$) analytic benchmark.
  - `L1`: well-mixed batch/continuous dual-chamber MFC with Monod kinetics, COD/biomass/charge conservation ledger, and bracketed nonlinear circuit root solver.
- **Upstream reference (`vendor/mess-simulations/`):** Port and test corrected equations (`PHYSICAL_CONSTANTS`, `Electrochemistry`, `MassTransfer`, `pHDependence`, `TemperatureDependence`) — explicitly fixing `amperePerM2ToMicroAmperePerCm2` (`* 100`, not `/ 10`) and clarifying Arrhenius `Ea` vs `Ea / R`.
- Reject invalid inputs (negative volume/resistance/concentrations) explicitly; never silently clamp away mass or charge residuals.
