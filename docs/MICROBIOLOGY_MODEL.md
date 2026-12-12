# Biological model: microorganisms, biofilms and mixed consortia

**Status:** design specification and model requirements. This document does not claim that the proposed mechanisms are implemented or experimentally validated. The current implementation status is summarized below. The scientific fidelity ladder and validation principles in [SCIENCE.md](SCIENCE.md) remain authoritative.

## 1. Purpose

Microbiology must be a first-class part of MFC Lab, not a decorative dropdown or a single unexplained multiplier. The biological model should explain how the inoculum converts biodegradable substrate into biomass, metabolites and electron equivalents, how part of those electrons reaches the anode, and how the resulting electron supply constrains the electrical operating point.

The model must distinguish three different questions:

1. **Substrate conversion:** how quickly and by which pathways is biodegradable COD consumed?
2. **Electrogenic activity:** what fraction of the available electron equivalents can be transferred to the anode, and by what mechanism/rate?
3. **Biofilm and reactor interaction:** how do attachment, biofilm structure, transport, pH, temperature, oxygen intrusion and electrode properties affect the active population?

These quantities are related, but they are not interchangeable. High COD removal does not automatically mean high current. A strong EET classification does not, by itself, specify a growth rate, current density or coulombic efficiency.

## 2. Current implementation (L1, schema `0.6.0` / Issue #7) — capabilities and boundaries

The L1 engine (`src/simulation/engine.ts`) and versioned microorganism catalogue (`src/data/catalogs/microbes.ts`) now implement a reduced-order 4-state biofilm startup and 3-pathway COD closure model:

- **Catalogue-first inoculum & substrate selection:** `microbeId` selects one of 16 documented entries (`pure_culture` vs `mixed_consortium`, with documented `strict_anaerobe`, `facultative_anaerobe`, or `mixed_aerobic_anaerobic` oxygen physiology); `substrateType` selects `'acetate' | 'lactate' | 'glucose' | 'wastewater'`. Organism–substrate compatibility (`0..1`) is checked explicitly — incompatible pairs (such as *Geobacter sulfurreducens* on `glucose`) emit `substrate_microbe_incompatible` and yield zero electrogenic current and biofilm growth.
- **Explicit 4-state SI biofilm dynamics:** `SimulationState` tracks suspended planktonic biomass `suspendedBiomassKgPerM3`, attached active biofilm `attachedActiveBiofilmKgPerM2`, attached inactive/EPS layer `attachedInactiveBiofilmKgPerM2`, and physiological startup `acclimationFraction` (`[0, 1]`), deriving physical biofilm thickness $\delta_b = (X_{\text{bio,act}} + X_{\text{bio,inact}})/\rho_{\text{bio}}$ ($\rho_{\text{bio}} = 40\text{ kg COD/m}^3$, distinct from anode electrode thickness $L_a$). Startup profiles cover `fresh` ($\approx 2.5\,\mu\text{m}$), `partial` ($\approx 28\,\mu\text{m}$), and `mature` / developed reference ($\approx 65\,\mu\text{m}$), coupled to anode `bioAccessibleAreaFactor` and surface treatment biocompatibility (never BET).
- **Coupled 3-pathway stoichiometrically closed COD balance:** (1) Electrogenic EET strictly coupled to external current $I$ ($\dot{m}_{\text{far}} = M_{\text{O}_2}I/(4F)$, strictly `0` at OCV; net biofilm growth + maintenance bounded so $\text{CE}_{\text{inst}} + Y_{\text{inst}} \le 1.0$ algebraically); (2) aerobic $\text{O}_2$-crossover scavenging for facultative/mixed consortia vs explicit dissolved-$\text{O}_2$ inhibition $K_I/(K_I + C_{\text{O}_2,\text{an}})$ for strict anaerobes; (3) competing anaerobic non-EET sinks (fermentation/methanogenesis) active in mixed consortia and fermenters, eliminating the Issue #1 batch-energy inversion.

**Important L1 scientific boundaries (remain uncalibrated / deferred):**

- Colonization, detachment, acclimation lag, competing non-EET rates, oxygen inhibition constants, `activityMultiplier`, and `ceBonus` are explicitly tagged `illustrative` in the catalogue and MUST NOT be interpreted as calibrated strain rankings.
- Unmeasured strain-specific kinetic constants (`maxSpecificGrowthRatePerS`, `halfSaturationCodKgPerM3`) remain explicitly `unknown` (`value: null`) until calibrated against substrate-matched datasets (Issue #9).
- EET labels (`eetMechanism`, `electrogenStrength`) remain descriptive; distinct direct vs mediated vs nanowire kinetics, 1D porous-electrode spatial biofilm stratification, local biofilm pH gradients, and dynamic multi-guild community succession remain deferred to L2 (Issue #4) and L4.
- L0 remains a strictly electrical equivalent-circuit benchmark 100% independent of microorganism and substrate selection.

Relevant implementation: [microbe catalogue](../src/data/catalogs/microbes.ts), [simulation engine](../src/simulation/engine.ts), [Research panel](../src/features/research/ResearchPanel.tsx), [Dynamic Experiment section](../src/features/experiment/DynamicExperimentSection.tsx).

## 3. Two inoculum modes

The product should support two clearly distinct experiment modes.

### 3.1 Pure Culture

The user selects a specific organism and, where known, a strain. The selected catalogue record supplies the biological parameter set. A species name without a strain identifier must not imply strain-level precision.

A pure-culture profile should progressively capture:

- taxonomic identity and strain identifier;
- substrate(s) demonstrated to be utilized and relevant metabolic pathways;
- EET classification: direct outer-membrane cytochromes, conductive appendages, mediated transfer, or other evidenced mechanism;
- maximum specific growth rate and substrate half-saturation constant, where measured;
- biomass yield, decay/maintenance and detachment parameters;
- temperature and pH response curves, including valid ranges;
- oxygen tolerance/sensitivity and relevant alternative electron acceptors;
- attachment/biofilm formation properties, only where supported by evidence;
- organism-specific EET kinetic parameters and potential window, only where measured or defensibly sourced.

Do not infer all of these values from taxonomy or from a qualitative label such as “strong electrogen”.

### 3.2 Mixed Consortium

Real wastewater-fed MFCs commonly contain communities rather than a single isolated electrogen. Mixed-consortium mode must represent this explicitly.

The user should be able to select a documented reference consortium or define a composition from functional guilds. Candidate guilds include:

- hydrolytic/fermentative organisms that make complex organics more bioavailable and produce fermentation intermediates;
- electrogenic organisms that transfer electrons to the anode;
- syntrophic partners that exchange intermediates with other guilds;
- competing organisms using alternative electron acceptors or pathways, where relevant to the reactor and feed.

The model must not assume that every guild is present in every wastewater. Composition and guild functions require evidence or must be labelled as illustrative assumptions.

For a consortium, record the composition basis (e.g. initial biomass fraction, abundance proxy or calibrated inoculum fraction), the source, uncertainty and whether the fractions are measured. Do not simply average species multipliers and call the result a community model. A credible community model must account for at least substrate partitioning and competition; more advanced fidelity should include interactions, cross-feeding and changes in community composition.

The existing “Mixed Wastewater Consortium” preset is a useful baseline concept, but it must remain explicitly a mixed-culture reference rather than being presented as a single organism.

## 4. Coupled biological–electrochemical–materials model

The intended causal chain is:

`feed / biodegradable COD → substrate conversion and metabolites → active anodic biomass and biofilm → EET to anode → electron supply → external circuit`

The electrical operating point is also constrained by the cathode and the rest of the cell:

- **Anode biology** controls substrate conversion, active biomass and the biological electron supply available to the electrode.
- **Anode material and surface treatment** influence attachment, accessible surface, biocompatibility and charge-transfer conditions. They do not replace the organism's biological kinetics.
- **Cathode ORR** is a separate cathodic electrochemical process. Its kinetics, catalyst loading, gas-diffusion layer, oxygen transport and cathode area must be defined by the selected cathode configuration/material, not by the microorganism dropdown.
- **Reactor transport and operating conditions** (temperature, pH, flow, spacing, oxygen crossover and conductivity) couple the biological and electrochemical subsystems.

The solver must find one physically consistent cell operating point. It must not calculate an unconstrained biological current and then add an unrelated cathode current. Oxygen crossover to the anode, oxygen reduction at the cathode and oxygen consumed by microbes must be represented as distinct pathways to avoid double counting.

## 5. Catalogue-first user experience

The default workflow should be **select an organism or consortium; load its documented parameter profile; then simulate**.

- In ordinary Research mode, users select a named pure culture/strain or a defined consortium. The selection loads its biological properties and provenance.
- Do not expose every internal kinetic parameter as an unexplained generic slider. Parameters such as `mu_max`, `K_s`, EET rate constants and potential windows should be profile-driven.
- An advanced Research/Calibration mode may allow experiment-local overrides. Each override must show units, valid range, uncertainty, source and provenance; it must not silently overwrite the catalogue baseline.
- Keep biological parameters separate from anode material, cathode catalyst/ORR and reactor-geometry parameters.
- Show a concise explanation of why the selected inoculum is expected to behave differently, and warn when the operating temperature, pH, substrate or oxygen condition is outside its documented domain.
- Allow users to compare inocula under identical reactor, feed, electrode and operating conditions (A/B comparison).

A useful selection flow is: **Inoculum type → organism/consortium → substrate compatibility → operating-window check → parameter provenance → run experiment.**

## 6. Model progression

Keep the implementation aligned with the fidelity ladder in [SCIENCE.md](SCIENCE.md):

### L1 — reduced-order biological response

Retain a well-mixed substrate and biomass balance, but replace arbitrary universal multipliers over time with organism-profile parameters that have explicit provenance. Keep the current simple model available as an illustrative fallback until data support a better one. Clearly separate substrate uptake from the fraction of electron equivalents recovered at the anode.

### L2 — spatial biofilm and EET

Introduce a 1D biofilm/porous-anode model with substrate and oxygen transport, active/inactive biomass, biofilm growth/detachment, local pH or imposed-pH assumptions, and an EET/charge-transfer description appropriate to the selected organism. Resolve internal gradients and accessible electrode area rather than applying a single global biofilm multiplier.

### L3 — reactor transport coupling

Couple the biological and electrochemical model to justified transport fields and reactor geometry. Add complexity only where boundary conditions and validation data support it.

### L4 — mixed communities and complex feeds

Introduce multiple functional guilds, competition, cross-feeding, alternative electron sinks and dynamic community composition. Keep the number of guilds and interaction parameters limited to what can be identified or assigned defensible priors.

Do not jump directly to a high-dimensional community model with dozens of unidentifiable parameters.

## 7. Data provenance and parameter policy

Every organism, strain, consortium and parameter must carry provenance. At minimum, record:

- source citation/DOI or dataset identifier;
- organism and strain identity, or explicit consortium definition;
- parameter name, value, SI unit, uncertainty/range and experimental conditions;
- provenance status: `illustrative`, `literature` or `calibrated`;
- applicable substrate, temperature, pH, reactor and electrode conditions;
- whether the value is measured directly, fitted, inferred or assumed.

Rules:

1. Never invent organism-specific kinetic values to make the catalogue look complete.
2. Missing values remain missing/unknown; do not silently substitute precise-looking defaults.
3. Qualitative electrogen-strength labels must not be converted directly into current multipliers without a documented model and calibration.
4. Do not equate COD removal with electron recovery or coulombic efficiency.
5. Do not treat a growth optimum as a hard on/off boundary. Use evidence-based response curves and separately report the validity range.
6. Keep strain-specific evidence distinct from species-level or community-level evidence.
7. Mark every demo profile and output as illustrative until calibrated against suitable experimental data.

## 8. Experimental data needed for calibration

A useful calibration dataset should include, where available:

- inoculum identity, strain or community characterization and acclimation protocol;
- substrate/feed composition, biodegradable COD and concentration;
- reactor topology, volume, electrode material, projected and accessible area conventions, spacing and membrane/GDL details;
- temperature, pH, conductivity, flow/HRT and oxygen conditions;
- external resistance/load protocol and stabilization period;
- time series of voltage/current, polarization and power curves;
- COD measurements and mass-flow information for batch or continuous operation;
- biomass/biofilm observations and, for community models, abundance/composition measurements;
- replicate count, measurement uncertainty and relevant control experiments.

Fit only parameters identifiable from the available measurements. A polarization curve alone cannot validate long-term biomass growth, biofilm evolution or community dynamics. Use independent/held-out conditions and report residuals, uncertainty and the domain over which validation applies.

## 9. Minimum acceptance criteria

A future biology-model implementation is not complete until:

- changing the inoculum in L1 demonstrably changes only the biological terms justified by that profile, and the UI refreshes all dependent outputs;
- L0 remains independent of inoculum selection;
- pure-culture and mixed-consortium modes are visibly distinct;
- the model distinguishes COD uptake, biomass production, alternative electron sinks and electron transfer to the anode;
- charge and COD balances remain within documented numerical tolerances;
- temperature, pH, substrate and oxygen-domain warnings are tested;
- missing/illustrative parameters are visible in the UI and exported manifest;
- identical-condition A/B comparisons are reproducible;
- tests cover zero substrate, zero active biomass, open circuit, no feasible electron supply and out-of-range operating conditions;
- scientific claims are limited to the calibration/validation domain.

## 10. Key design decision

**The user selects the biological system; the catalogue defines its evidence-backed parameter profile; the model computes its consequences.** Advanced users may override parameters for a documented experiment, but the default experience should not ask them to guess kinetic constants. Biology, anode material, cathode ORR and reactor transport remain separate but coupled model layers.
