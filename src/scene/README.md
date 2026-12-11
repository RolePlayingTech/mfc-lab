# `src/scene/` — 3D Reactor Scene & Visual Contracts

## Boundary & Rules
- React Three Fiber + Three.js (WebGL2 baseline for v0.1), plus an accessible 2D schematic fallback when WebGL is unavailable or reduced-motion/2D mode is selected.
- **Read-only consumer of simulation snapshots:** no scene callback may mutate physics directly without dispatching a typed protocol event to the worker.
- **Visual encoding contract (`docs/ROADMAP.md`):**
  - Electrons travel strictly along the **external circuit wire** (anode → load → cathode), never floating through aqueous chambers or the membrane (correcting the upstream `ElectronFlowParticles` bug).
  - Ionic transport across the electrolyte/PEM is clearly labeled as schematic for L1.
  - Biofilm thickness/density maps from the simulated biomass state using **deterministic seeded placement** (never `Math.random()` inside `useFrame`).
  - No per-frame object allocations or React state updates inside `useFrame`; dispose all Three.js geometries, materials, and textures on unmount/reset.
- Supports Overview, Cutaway, Exploded, and Microscope Biofilm camera views plus localized clickable part labels (`src/i18n/`).
