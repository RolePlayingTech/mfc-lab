# `tests/unit/` — Unit, Numerical & Contract Tests

## Scope (per `AGENTS.md`)
- Analytic `L0` checks ($I = E_{\text{oc}}/(R_{\text{int}}+R_{\text{ext}})$, $P_{\max} = E_{\text{oc}}^2/(4 R_{\text{int}})$, OCV/short limits).
- `L1` mass (COD), biomass, charge, and energy conservation residuals under step-size refinement and 30-day runs.
- Unit conversions (including regression check for `amperePerM2ToMicroAmperePerCm2`) and invalid-config rejection.
- Bilingual `src/i18n/` dictionary key parity (`en` vs `pl`) and non-empty translations.
