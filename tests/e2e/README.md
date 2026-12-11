# `tests/e2e/` — Playwright Functional, Visual & Performance Tests

## Scope (per `AGENTS.md`)
- Initial scene render, component selection, parameter sliders and live outcomes.
- Mode switching (`Explore` ↔ `Research Lab`) and language switching (`PL` ↔ `EN`) without losing simulation coherence.
- Timeline invariance (`run`/`pause`/`reset`/`step`/`seek`/speed presets), chart/scene synchronization, manifest/CSV export & import, invalid config handling.
- Mobile viewport responsiveness and 2D fallback when WebGL is unavailable.
- Fixed-seed, fixed-time, fixed-camera screenshot comparisons and device frame-time profiling.
