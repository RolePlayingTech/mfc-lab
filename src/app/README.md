# `src/app/` — Root Composition Shell

## Responsibilities
- Hosts the top laboratory header with:
  - **Workspace Mode Switcher:** `Explore` (`Tryb Edukacyjny`) ↔ `Research Lab` (`Laboratorium Naukowe`) preserving active simulation state.
  - **Language Switcher:** `PL | EN` backed by `src/i18n/`.
  - Fidelity & illustrative-status badge.
- Manages responsive layout (central 3D viewport + side/drawer controls & charts on mobile/desktop) and error boundaries / WebGL 2D fallback detection.
