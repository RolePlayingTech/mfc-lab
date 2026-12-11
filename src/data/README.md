# `src/data/` — Presets, Material Properties & Provenance

## Rules
- Every preset must include: `id`, `name` (localized via `src/i18n/` or bilingual metadata), `provenanceStatus` (`illustrative` | `literature` | `calibrated`), `sourceCitation`, `validRange`, and explicit SI units.
- Never claim measured wastewater or electrode performance without cited experimental data and permission.
- v0.1 baseline includes one well-documented illustrative municipal/synthetic biodegradable wastewater dual-chamber preset (`L0`/`L1`).
