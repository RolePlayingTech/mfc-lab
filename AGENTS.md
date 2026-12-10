# Agent development harness
Read README.md and docs/ROADMAP.md, docs/SCIENCE.md, docs/RESEARCH.md before modifying code. These documents describe intent and hypotheses, not a frozen architecture. Use initiative and challenge weak assumptions. Keep the product browser-first, scientifically transparent and visually exceptional.

## First assignment
Research and build the smallest polished vertical slice from ROADMAP.md. Start with a short decision note comparing candidate renderers and scientific models. Inspect MESS-Simulations at a pinned revision and verify file licenses, units, quality and fit; reuse only sound, attributable code. Implement one reactor and a deterministic headless model coupled to the scene and charts. Prefer one completed user journey over disconnected demos. Do not require manual approval for routine reversible design decisions; record decisions and blockers. Do not commit private lab data, secrets, or unsupported scientific claims.

## Engineering discipline
- Strict TypeScript; clear boundaries between simulation, worker, view and assets. Avoid giant components, duplicate equations, global mutable state, speculative plugin architecture, premature WASM/CFD/backend and dependencies without evidence.
- Every input/state/output has a definition and unit; document equation assumptions, source, applicable conditions and solver tolerances. Reject invalid configs, report numerical failures; no fake data disguised as measurements, no invented field gradients, no silently corrected scientific results.
- Source and asset provenance, SPDX/third-party notices when applicable. Lock dependencies, don't change project license without maintainer decision. No unnecessary external services or tracking.
- Keep numerical and visual time separate; deterministic seeds; immutable snapshot protocol; bounded memory, cancelable worker; disposal of WebGL resources. No per-frame React state churn. Visual accessibility and 2D fallback.
- First scaffold should expose npm scripts: dev, build, lint, typecheck, test, test:e2e and a documented combined verify. Use npm or another agreed package manager with one lockfile. No GitHub Actions required initially; local checks must be runnable by any agent.

## Quality gates for every implementation PR
1. Run clean install (lockfile), lint, typecheck, unit tests, production build. Log commands and results. Add property/analytic/numerical fixtures for changed equations and independently check units.
2. Run Playwright end-to-end: initial scene, component selection, sliders and outcomes, run/pause/reset/seek/speed invariance, chart/scene sync, exports/imports, invalid config, mobile viewport, unsupported GPU/2D fallback. Test real browsers where available and name gaps.
3. Freeze seed, simulated time, viewport and camera for screenshot regression; inspect actual screenshots and compare visual reference. Check text contrast, layout, clipping and transparency, scale legends, motion, and the absence of fake effects. Capture before/after and a short interaction recording for major visuals.
4. Profile reference device/browser (frame-time p50/p95, load size/time, draw calls, worker throughput, long-run memory, reset cleanup); distinguish software renderer/CI evidence from hardware. Record actual metrics, avoid claims without measurement.
5. Independent review pass: scientific equations/units/mass and charge balances; architecture/maintainability; UX and visual craft. Fix significant findings and rerun affected checks. Never mark unchecked tests as passed. 
6. Update docs, model/version and source registry when assumptions or behavior change; note limitations and follow-up tasks. Keep commits scoped, readable and reproducible. Don't overwrite concurrent work or force push.

## Definition of done
A runnable experience, coherent science at the declared fidelity, all relevant tests passed or explicitly documented blockers, reproducible run manifest, screenshots reviewed and performance evidence recorded. No research-grade or predictive claim without appropriate calibration, held-out validation and scientific review. An attractive mockup without a working model is not a finished experiment.
