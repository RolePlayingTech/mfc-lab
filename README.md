# MFC Lab

**An interactive 3D laboratory for turning wastewater into electricity — and understanding why it works.**

MFC Lab is a planned browser-based virtual laboratory for microbial fuel cells (MFCs). Its goal is to combine beautiful, interactive scientific visualization with a reproducible, progressively validated simulation engine. It should be compelling enough for a curious visitor and transparent enough for a researcher to inspect.

**Status:** concept and research foundation. No working simulator or validated predictive model has been released yet.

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
- [Agent development harness and quality gates](AGENTS.md)

## Principles

A simulation is not an experiment. Values from demonstration presets must be labelled as illustrative; no real wastewater or material performance is claimed before validation. Only publish experimental data with appropriate permission. Third-party code, textures and datasets require verified licenses and attribution; project license is to be decided by the maintainer.

English is the default project documentation language to facilitate international collaboration. Polish and other UI languages can be added later. See the roadmap for the proposed first vertical slice.
