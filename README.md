# MFC Lab

> **English** | **[Polski (README.pl.md)](README.pl.md)**

**An interactive 3D laboratory for turning wastewater into electricity — and understanding why it works.**

MFC Lab is a planned browser-based virtual laboratory for microbial fuel cells (MFCs). Its goal is to combine beautiful, interactive scientific visualization with a reproducible, progressively validated simulation engine. It should be compelling enough for a curious visitor and transparent enough for a researcher to inspect.

**Status:** runnable local-first v0.2 Studio preview (`Air-Cathode MFC` + `Dual-Chamber H-Cell`, L0/L1 Float64 ODE Web Worker, open `Messai-io` materials/microbes/p10–p90 catalogs, STL/OBJ & JSON/CSV export, Runs & Compare A/B, EN/PL). Models are illustrative and not yet lab-calibrated.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
npm run verify     # typecheck + lint + unit tests + production build
npm run test:e2e   # Playwright end-to-end & visual verification
```

## Experience

Open the lab directly, without an account. Start a realistic dual-chamber wastewater-fed MFC experiment. Orbit, inspect, cut away, or explode the reactor; zoom from the apparatus into its anode biofilm. Change the load, feed, electrode and environmental parameters, then watch the experiment evolve over hours or days using a controllable simulation clock. Compare experiments and export results.

- **Explore:** a guided visual journey, with selectable components, physical explanations and scale labels.
- **Experiment:** configure the cell, start/pause/reset/seek, schedule interventions, monitor voltage/current/power, substrate, biomass and COD balances.
- **Research (later):** measured polarization curves, parameter estimation, validation, uncertainty, sweeps and reproducible manifests.

The visual ambition is closer to a premium interactive science museum exhibit than a generic dashboard. No decorative particle animation should masquerade as computed microscopic behavior.

## Foundation

- Three.js with TypeScript, Vite, React and React Three Fiber as the proposed starting stack; select exact compatible versions through a spike and lock them.
- Independent, deterministic, unit-aware simulation engine; browser Web Worker; visual scene consumes timestamped snapshots, not the other way around.
- One beautifully executed reactor first, rather than many unvalidated reactors.
- Scientific provenance, explicit fidelity levels, uncertainty and testable balances.
- Browser-first, local-first, no backend or GPU compute requirement for v0.1.

## Start here

- [Research and technical references](docs/RESEARCH.md)
- [Product vision, visual direction and delivery plan](docs/ROADMAP.md)
- [Scientific model and validation plan](docs/SCIENCE.md)
- [Biological model: microorganisms, biofilms and mixed consortia](docs/MICROBIOLOGY_MODEL.md)
- [Air-cathode anode-thickness model specification](docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md)
- [Architecture, MESS-Simulations audit and dual-mode decisions](docs/ARCHITECTURE_AND_DECISIONS.md)
- [Polish documentation hub (`docs/pl/`)](README.pl.md)
- [Third-party license notices](THIRD_PARTY_NOTICES.md)
- [Agent development harness and quality gates](AGENTS.md)

## Principles

A simulation is not an experiment. Values from demonstration presets must be labelled as illustrative; no real wastewater or material performance is claimed before validation. Only publish experimental data with appropriate permission. Third-party code, textures and datasets require verified licenses and attribution; project license is to be decided by the maintainer.

English is the default project documentation language to facilitate international collaboration. Polish and other UI languages can be added later. See the roadmap for the proposed first vertical slice.
