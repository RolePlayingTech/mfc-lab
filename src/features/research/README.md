# `src/features/research/` — Laboratorium Naukowe (Research Lab)

## Audience & Purpose
Designed for researchers, engineers, and technical educators who need full scientific transparency, canonical SI units, parameter provenance, and reproducible runs.

## Planned Components
- **Full SI parameter editor** with provenance tags (`illustrative`, `literature`, `calibrated`) and validity-range warnings.
- **Fidelity selector (`L0` / `L1`)** and equations/assumptions inspector linked to `docs/SCIENCE.md`.
- **Transport timeline:** Play/Pause/Reset/Step/Seek, speed control, 30-day fast-forward preset, and scheduled load/feed interventions.
- **Scientific charts & ledgers:** Time-series (`V`, `I`, `P`, `COD`, `X`), quasi-steady polarization curves (`I–V`, `P–I`), and COD/charge/energy conservation balance checks.
- **Reproducibility:** Export/import versioned JSON run manifests (config + events + seed + model version) and CSV time series.
