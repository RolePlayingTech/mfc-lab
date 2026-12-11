# `src/worker/` — Web Worker Simulation Host

## Boundary & Rules
- Executes `src/simulation/` off the main UI thread.
- Typed command/snapshot message protocol (`init`, `play`, `pause`, `step`, `seek`, `scheduleEvent`, `runPolarizationSweep`, `reset`).
- **Deterministic simulation clock:** decoupled from `requestAnimationFrame` frame rate; speed multipliers (`1×` to `43,200×` / 30 days in 60 s) advance solver steps deterministically and split exact timestamps at scheduled interventions.
- Bounded sample buffers and cancellable execution loops with backpressure so the UI stays responsive.
- Produces immutable timestamped snapshots consumed by both `src/scene/` and `src/features/*`.
