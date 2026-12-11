# Air-Cathode MFC: anode-thickness model

> **Status:** scientific/technical design specification; proposed, not implemented or calibrated.  
> **Date:** 2026-12-11  
> **Scope:** single-chamber, membraneless air-cathode MFC only. Dual-chamber/H-cell is out of scope.

## 1. Decision summary

Anode thickness must be a physical model parameter, not merely a 3D geometry control. However, current must not be multiplied directly by thickness, and thicker anodes must not be assumed to always produce more power.

Increasing thickness can increase porous-electrode volume and potential biofilm-accessible internal area. It also lengthens transport paths for substrate, ions and electrons. In an air-cathode MFC, it interacts with the spatial distribution of oxygen that crosses from the cathode through the electrolyte. The response therefore depends on material, porosity, geometry, current-collector placement, cathode spacing, wastewater composition and biofilm development.

**Recommendation:** retain the current well-mixed L1 model without spatial predictions. Develop thickness effects as an explicit L2, one-dimensional porous-electrode / reaction-diffusion model. Do not add an arbitrary thickness multiplier to L1 and present it as a physical prediction.

## 2. Audit of the current MFC Lab implementation

On the current `main` branch:

- `SimulationConfig` in `src/simulation/types.ts` has no anode-thickness, porosity, tortuosity or volumetric internal-surface-area fields.
- `electrodeAreaM2` is the projected electrode area [m²].
- `anodeVolumeM3` is the liquid working volume of the anode chamber [m³], not the volume of the anode material.
- `computeOhmicBreakdown()` uses anode area-specific resistance and electrode area, but not anode thickness.
- `evaluateCircuit()` uses the selected anode material, its `exchangeCurrentDensityApm2`, `specificSurfaceArea` and surface-treatment factors. It has no thickness dependence or internal concentration/potential profiles.
- Current L1 treats the reactor biology as well mixed; it does not solve transport inside a porous electrode.
- The Air-Cathode path currently represents GDL effects through fixed topology multipliers, rather than calculations from GDL thickness, porosity, humidity and saturation.

In `src/data/catalogs/materials.ts`, the `specificSurfaceArea` and `conductivity` fields do not have explicit units in their TypeScript interface. Do not use them as BET [m²/g] or conductivity [S/m] in a new model until their units, meaning and source are verified and normalized.

**Conclusion:** if an anode-thickness slider is added before a field exists in `SimulationConfig` and a physical equation exists in the engine, it cannot affect the physical prediction. This is a missing model mechanism, not a UI refresh issue. L0 should also remain thickness-independent because it is only an analytic circuit benchmark.

### 2.1. Cathode coupling and its effect on anode thickness

The cathode is not an independent add-on to the anode model. Both electrodes operate in one circuit: the same current must pass through the anodic reaction, electrolyte and cathodic reaction. A cathode limitation can cap whole-cell current even when the anode has abundant active area and substrate.

| Cathode parameter | Mechanism | Relevance when anode thickness changes |
|---|---|---|
| ORR catalyst activity, loading and ECSA | Oxygen-reduction kinetics and cathodic overpotential | A weak cathode can mask the benefit of extra active anode volume |
| Cathode area relative to anode area | Local current density and cathode loading | A small cathode can become the bottleneck despite a large anode |
| GDL thickness, porosity and tortuosity | Oxygen transport from air to the catalyst layer | Set the maximum current the cathode can support |
| GDL hydrophobicity and water saturation | Flooding blocks gas transport; excessive hydrophobicity can impair ionic contact | Can move the bottleneck from anode to cathode |
| Cathode/current-collector conductivity and contact resistance | Electronic losses and non-uniform potential | Extra anode area will not yield a proportional current increase |
| Cathode–anode spacing and electrolyte conductivity | Ionic resistance and dissolved-oxygen transport | A thicker anode can reduce the electrolyte gap if it grows toward the cathode |
| Air-side oxygen partial pressure, humidity and flow | Oxygen-supply boundary conditions at the GDL | Change cathodic current limitation independently of anodic biofilm |

Keep two phenomena separate:
1. **Cathodic ORR:** oxygen is electrochemically consumed at the cathode.
2. **Oxygen crossover to the anode:** some oxygen enters the electrolyte and reaches the anode, where aerobic pathways may consume it instead of allowing electron recovery.

Crossover must not be inferred solely from catalyst activity or equated with ORR current. A separate oxygen balance is required: gas-side supply, ORR consumption, transfer into the electrolyte and oxygen flux reaching the anode.

**Geometry:** anode material thickness La and distance between active electrode surfaces dac are different parameters. If a thicker anode grows toward the cathode, it reduces the electrolyte gap and changes ionic resistance and oxygen-transport distance. If it grows in the opposite direction, the gap may remain constant. The model must define anode orientation and measure the distance between active surfaces.

#### What the current code does — main audit

The cathode already partially affects L1, but the implementation is highly simplified:

- The selected cathode material affects cathodic exchange current density through exchangeCurrentDensityApm2 and specificSurfaceArea; areaSpecificResistanceOhmM2 also contributes to total electrode resistance.
- For Air-Cathode topology, the engine multiplies cathodic i0 by a fixed cathodeGdlBoost = 1.8. This is a topology constant, not a calculation from actual GDL properties.
- effectiveLimitingApm2 is not calculated from cathode parameters: it uses the shared limitingCurrentDensityApm2, a fixed topology multiplier of 1.45, and anode.specificSurfaceArea. Using anode specific surface area to scale the cathode-side oxygen-transport limit is not physically justified and needs redesign.
- electrodeAreaM2 is shared by both electrodes. Anode and cathode areas cannot be set independently, so their area ratio cannot be studied.
- openCircuitVoltageV is prescribed in config and adjusted by a fixed topology shift and a substrate-dependent term. Changing cathode material does not explicitly change the equilibrium ORR potential.
- The catalogue contains transferCoefficientAlpha and tafelSlopeMvPerDecade, but activationOverpotential() uses a symmetric approximation with alpha = 0.5; those catalogue fields are not currently used in the overpotential calculation.
- The catalogue does not explicitly describe catalyst-layer thickness, catalyst loading, GDL porosity/tortuosity, effective oxygen diffusivity, hydrophobicity or water saturation.
- Oxygen crossover is approximated from the membraneless separator oxygenCrossoverFactor and electrode spacing. There is no computed oxygen concentration profile or oxygen flux at the anode.

The current test showing a difference between Pt/C and plain carbon only confirms that catalyst choice affects the simplified activation-loss term. It does not validate predictions for GDL properties, oxygen limiting current, cathode area or oxygen crossover in a real Air-Cathode MFC.

#### L2 requirements: coupled anode–cathode model

1. **Independent geometry:** anodeAreaM2, cathodeAreaM2, anodeThicknessM, cathodeToAnodeDistanceM, with explicit projected and active area definitions.
2. **Catalyst layer:** catalyst loading, accessible area/ECSA, ORR kinetics, charge-transfer parameters and contact resistance. Do not derive ECSA directly from BET.
3. **GDL:** thickness, porosity, tortuosity, effective gas-phase oxygen diffusivity, hydrophobicity/wetting, water saturation and air-side boundary conditions.
4. **Cathodic oxygen-transport limit:** derive it from actual oxygen flux to the catalyst layer. For a simple diffusion model, j_lim,O2 = 4 F J_O2, where J_O2 follows from D_eff,O2, layer thickness and oxygen concentration/pressure boundary conditions. Use the correct transport phase; do not insert gas concentration into a liquid-phase diffusion equation.
5. **Crossover:** model oxygen transport through the electrolyte from cathode toward anode separately, with a C_O2(x) profile and oxygen consumption by competing anodic pathways.
6. **Shared operating point:** current must satisfy the anodic electron/substrate supply, cathodic ORR and oxygen-supply limits, ionic/electronic conduction and external-circuit equation simultaneously. In simplified form, I <= min(I_anode, I_cathode,O2, I_circuit).
7. **Coupling to thickness:** for each La, recalculate substrate and potential profiles in the anode, oxygen profile in electrolyte/anode, ionic resistance from the actual gap and the shared current from the cathode polarization relation. Do not calculate anode performance independently and then add an arbitrary cathode penalty.

#### Minimum coupling tests

- Changing cathode catalyst changes cathodic overpotential and operating point, but does not directly change biological COD uptake rate.
- Changing GDL thickness, porosity or water saturation changes oxygen supply and cathodic transport limit, not merely a fixed i0 multiplier.
- Changing cathode area while keeping anode area fixed changes cathodic current density and may move the cell bottleneck.
- When oxygen transport at the cathode is limiting, increasing anode thickness should yield progressively smaller gains in external current.
- After cathode improvement, anode-thickness effects may become more visible unless substrate transport, conductivity or oxygen crossover becomes limiting.
- Thickness comparisons must hold the distance between active surfaces constant or explicitly update it from geometry.
- The oxygen balance must distinguish ORR consumption from crossover and must not penalize CE twice for the same oxygen flux.

## 3. Definitions and units

| Quantity | Symbol | SI unit | Meaning |
|---|---:|---:|---|
| Anode material thickness | \(L_a\) | m | Physical thickness of felt, cloth, foam or brush, with measurement/compression state specified |
| Biofilm thickness | \(\delta_b\) | m | Biological layer on internal/external surfaces; distinct from electrode thickness |
| Projected anode area | \(A_{proj}\) | m² | Geometric area used for standard power-density normalization |
| Anode material volume | \(V_e\) | m³ | External geometric volume of the electrode, not reactor liquid volume |
| Porosity | \(\varepsilon\) | – | Pore-volume fraction of the electrode |
| Liquid-filled porosity | \(\varepsilon_l\) | – | Fraction of total electrode volume occupied by liquid electrolyte |
| Volumetric internal specific area | \(a_s\) | m²/m³ electrode | Internal surface area per bulk electrode volume |
| Electrochemically accessible area | \(A_{act}\) | m² | Surface accessible to substrate, electrolyte and active biofilm |
| Transport tortuosity | \(\tau\) | – | Factor describing longer/restricted transport paths; definition must match the selected correlation |
| Effective diffusivity | \(D_{eff}\) | m²/s | Diffusion through the porous structure, not free-solution diffusion |
| Effective electronic conductivity | \(\sigma_{eff}\) | S/m | Electronic conduction through the solid matrix and contacts |
| Effective pore-electrolyte conductivity | \(\kappa_{eff}\) | S/m | Ionic conduction through liquid-filled pores |

Do not equate:
- anode thickness with biofilm thickness;
- BET [m²/g] with \(a_s\) [m²/m³ electrode];
- BET area with electrochemically active area (ECSA);
- anode material volume with reactor liquid volume;
- bulk solid conductivity with effective conductivity of a porous electrode.

Record whether thickness is measured dry, wet or under a specified compression. Felt and brush structures can change dimensions under compression.

## 4. Physical mechanisms

### 4.1. Electrode volume and potential active area

For fixed projected area:

\[
V_e=A_{proj}L_a
\]

If volumetric internal specific area \(a_s\) is known:

\[
A_{int}=a_sV_e
\]

Not all internal area is accessible to bacteria and electrolyte. Separate geometric area from accessible area:

\[
A_{act}=A_{ext}+f_{access}A_{int}
\]

Here \(A_{ext}\) is the external wetted area and \(f_{access}\in[0,1]\) is the calculated or calibrated accessible fraction. External surfaces must not be counted again in \(A_{int}\).

The accessible fraction must not be an arbitrary thickness multiplier. It should depend on substrate availability, pore wetting, biofilm, ionic conduction and electronic conduction.

### 4.2. Substrate transport into the anode

In liquid-filled pores, substrate is transported by diffusion; flow-through electrodes may also require convection. The first L2 implementation can use 1D diffusion if its boundary conditions are explicit.

A candidate relation for effective diffusion is:

\[
D_{eff,S}=D_S\frac{\varepsilon_l}{\tau_S}
\]

This is a structural approximation, not a universal law for every felt. If measured \(D_{eff}\) is available, use it rather than an unverified porosity correlation.

For substrate concentration \(S\) defined per liquid pore volume:

\[
\varepsilon_l\frac{\partial S}{\partial t}
=
\frac{\partial}{\partial x}
\left(D_{eff,S}\frac{\partial S}{\partial x}\right)
-r'''_{COD}
\]

One candidate local biodegradable-COD uptake rate is:

\[
r'''_{COD}
=
q_{max}X_{act}
\frac{S}{K_S+S}
f_Tf_{pH}
\]

Here \(X_{act}\) is active biomass per total electrode volume and \(r'''_{COD}\) has units kg COD-eq/(m³ electrode·s). Values for \(q_{max}\), \(K_S\), \(X_{act}\), \(f_T\) and \(f_{pH}\) require explicit sources or calibration.

Increasing \(L_a\) increases potential active volume, but can create concentration gradients. Deep regions must not automatically be treated as active.

### 4.3. Oxygen arriving from the air cathode

In an air-cathode MFC, oxygen originates on the air side of the cathode, while the anode is submerged in electrolyte. Do not set oxygen concentration inside anode pores equal to oxygen concentration in air.

Oxygen concentration at the anode should follow transport through the cathode, electrolyte and inter-electrode gap, or be an imposed measured boundary condition. A later iteration can solve an oxygen profile in the liquid and anode pores:

\[
\varepsilon_l\frac{\partial C_{O_2}}{\partial t}
=
\frac{\partial}{\partial x}
\left(D_{eff,O_2}\frac{\partial C_{O_2}}{\partial x}\right)
-r'''_{O_2}
\]

Oxygen consumption by competing aerobic pathways should be represented as an alternative electron-equivalent sink. Do not add a second arbitrary Coulombic-efficiency penalty if the same effect is already represented in the substrate/electron balance.

A thicker anode may create deeper low-oxygen regions, but the effect depends on cathode spacing, oxygen transport, porosity and oxygen-consumption rate.

### 4.4. Electronic conduction and current-collector placement

Thickness can change electronic resistance, but resistance must not automatically be assumed to increase linearly with thickness. It depends on current direction, fibre network, compression, effective conductivity and collector location.

For the special case where current actually travels through the electrode thickness:

\[
R_e=\frac{L_a}{\sigma_{eff}A_{cond}}
\]

This expression does not directly apply to edge contact, single-face contact or distributed collectors. The model must know the contact geometry and the relevant directional conductivity (e.g. through-plane vs in-plane).

Keep separate:
- carbon matrix resistance;
- fibre-to-collector contact resistance;
- electrode-to-terminal resistance;
- biofilm electronic conduction, if included in L2.

### 4.5. Biofilm is a separate dimension

Biofilm thickness \(\delta_b\) must not be set equal to electrode thickness. Biofilm can grow on internal and external fibres, and its active fraction depends on substrate, local potential and conductivity.

At minimum, a later biofilm model should distinguish active biomass, inactive/dead biomass, substrate diffusion, biofilm electronic conductivity, growth and detachment/washout where supported.

## 5. Target L2 mathematical model (1D)

### 5.1. Geometry and boundary conditions

The coordinate \(x\) runs through anode thickness. The model must know whether both electrode faces are wetted and exposed to substrate, whether one face is blocked/backed, and where the current collector is located.

- Two exposed faces: transport boundary conditions on both ends; for symmetric geometry, a characteristic diffusion length may be approximately \(L_a/2\).
- One exposed face and an impermeable backing: zero-flux boundary at the backing; characteristic transport length may be \(L_a\).
- Graphite brushes, flow-through electrodes and compressed felt require their own geometry assumptions; do not use one correction for all.

### 5.2. Local electrochemistry and potential distribution

In a porous-electrode model, local Faradaic current density \(j_F(x)\) is defined per active interfacial area. Total anode current is integrated over active area:

\[
I_F=\int_{V_e}a_{s,act}(x)j_F(x)\,dV
+\int_{A_{ext}}j_{F,ext}\,dA
\]

Local overpotential:

\[
\eta(x)=\phi_s(x)-\phi_l(x)-E_{eq}(x)
\]

Candidate 1D conduction equations, with an explicit sign convention:

\[
\frac{d}{dx}\left(\sigma_{eff}\frac{d\phi_s}{dx}\right)
+a_{s,act}j_F=0
\]

\[
\frac{d}{dx}\left(\kappa_{eff}\frac{d\phi_l}{dx}\right)
-a_{s,act}j_F=0
\]

Local kinetics may use Butler–Volmer if parameters and mechanism are defined:

\[
j_F=i_{0,eff}
\left[
\exp\left(\frac{\alpha_a n_{eff}F\eta}{RT}\right)
-
\exp\left(-\frac{\alpha_c n_{eff}F\eta}{RT}\right)
\right]
\]

Do not assume one universal \(n_{eff}\), \(i_0\) or transfer coefficients for every biofilm/material. Parameters must be assigned to a specific mechanism/material and calibrated within the stated applicability range.

### 5.3. Coupling to the whole cell

Anode current is not automatically external-circuit current. It must simultaneously satisfy:
- electron-equivalent balance from oxidized COD;
- substrate and oxygen transport limits;
- electronic and ionic conduction;
- cathodic ORR kinetics and oxygen availability;
- external-load equation and selected resistance.

Avoid double-counting losses or applying multiple CE penalties for the same process. CE should follow a clearly defined charge/COD balance, not several independent multipliers describing the same mechanism.

### 5.4. Numerical solution

Recommended first solver:
- 1D finite-volume method in pure TypeScript / Float64;
- mesh across anode thickness, initially e.g. 16–32 cells, then convergence tests at 64 and finer;
- deterministic solution of transport and potential profiles;
- coupling to the current L1 bulk balance and operating-point solver;
- report non-convergence, negative concentrations and balance violations rather than hiding them with clipping.

If local profiles are treated as quasi-steady at each simulation time, justify this with a timescale comparison. Otherwise integrate their dynamics. Do not assume quasi-steady behaviour only for implementation convenience.

## 6. Expected response to thickness — no assumed monotonicity

| Regime | Expected response as \(L_a\) increases | Dominant mechanism |
|---|---|---|
| Thin electrode, good substrate supply | Current/power may increase | More potential active volume/area |
| Thicker electrode, transport still adequate | Increase may slow | Diminishing useful-area gain |
| Strong substrate diffusion limitation | Plateau or reduced utilization | Substrate gradient |
| Low conductivity / poor collector | Plateau or decline | Potential gradient and electronic losses |
| Significant oxygen crossover | Thickness benefit depends on oxygen profile | Competing aerobic respiration and anoxic interior |
| Excessive biofilm / low porosity | Possible decline | Pore blockage and transport resistance |

Do not define a universal optimum thickness. Any optimum must emerge from the material, collector, porosity, geometry, wastewater and operating conditions.

## 7. Parameters and data provenance

Candidate configuration/catalog fields (working names):

| Field | Unit | Rule |
|---|---|---|
| `anodeThicknessM` | m | Measured thickness with compression/wetting state |
| `anodePorosity` | – | Manufacturer data or measurement |
| `anodeTortuosity` | – | Measurement/literature/explicitly labelled estimate |
| `anodeInternalAreaM2PerM3` | m²/m³ | Internal area per electrode volume; not BET without conversion |
| `anodeEffectiveDiffusivityFactor` | – | Only with a documented correlation |
| `anodeEffectiveElectronicConductivitySPerM` | S/m | Prefer measurement in the relevant direction and compression state |
| `anodeBiofilmThicknessM` | m | Separate biofilm parameter/state |
| `anodeCollectorGeometry` | enum | E.g. `edge`, `single-face`, `through-plane`, `distributed` |
| `anodeWettedFraction` | – | Measured or model-derived wetting, not a free multiplier |

Every parameter needs `provenanceStatus` (`illustrative`, `literature`, `calibrated`), source, valid range, unit, uncertainty and measurement method. If reliable material data are unavailable, show missing/illustrative data rather than false precision.

Do not expose every field as an equal-priority slider. Primary controls: thickness, material, porosity (if known) and collector geometry. Advanced settings belong in Research Lab with provenance and warnings.

## 8. 3D visualization and charts

Three.js must display the same state calculated by the solver:
- physical anode thickness and porous cross-section;
- fibres/pore structure at camera-dependent detail;
- biofilm as a separate layer/coverage, not a change to electrode thickness;
- profiles \(S(x)\), \(C_{O_2}(x)\), \(\phi_s(x)\), \(\phi_l(x)\) and local current density only when returned by the solver;
- legend, units and depth scale in mm;
- transport-limited regions only when computed.

Do not render invented gradients, particles or bacterial activity. When L1 has no spatial profiles, show a schematic and label it as such.

Report at least total current [A], voltage [V], total power [W], current/power density normalized by projected anode area, and optionally power per electrode volume and ECSA with their normalization clearly labelled. Do not silently normalize by internal area.

## 9. Validation and tests

### Numerical/physical tests
1. Thickness changes in L2 must change the physical domain, electrode volume and transport profiles.
2. At high diffusion and conductivity, profiles should approach uniformity and transport limitation should weaken.
3. At low diffusion, deeper regions should show lower substrate availability.
4. With high oxygen crossover, oxygen profile and competing electron-equivalent consumption should change consistently with the balance.
5. Low conductivity should produce a potential gradient/additional loss consistent with collector geometry.
6. Current must not exceed the electron-equivalent supply from consumed COD.
7. COD mass, charge and voltage balances must remain within defined tolerances.
8. Results should converge as the mesh is refined (e.g. 16 → 32 → 64 cells).
9. L0 remains unchanged and thickness-independent; L1 must not claim a physical thickness effect until extended.
10. UI/worker test: thickness change must propagate through config, manifest, worker, result and 3D geometry; changing only the displayed label is a failure.

Do not require power to always increase or always decrease with thickness. Test mechanisms and limits, not a preselected direction.

### Experimental tests
Compare electrodes with different thickness while holding projected area, material, treatment, collector (or its documented difference), inoculum, substrate, pH, temperature, reactor volume, cathode/GDL, electrode spacing and load protocol constant. Record actual thickness before/after wetting/compression, porosity and measurement method, directional conductivity, internal area and method, collector geometry, polarization/power curves, COD in/out, CE, operating time, electrolyte conductivity, pH, temperature and dissolved oxygen near the anode if measured.

Split data into calibration and independent validation sets. Fitting one polarization dataset does not validate predictions for other materials or wastewater.

## 10. Literature and comparison data

1. Ahn, Y. & Logan, B. E. (2013). *Altering Anode Thickness to Improve Power Production in Microbial Fuel Cells with Different Electrode Distances*. Energy & Fuels, 27(1), 271–276. [https://doi.org/10.1021/ef3015553](https://doi.org/10.1021/ef3015553). Carbon-felt anodes of 0.32, 0.64 and 1.27 cm produced 604, 764 and 1048 mW/m², respectively, in a 4 cm electrode-spacing configuration. In separator-electrode assembly (SEA), the benefit of thickness was much smaller; the maximum was 689 mW/m². This demonstrates geometry/oxygen-crossover dependence, not a universal calibration curve.
2. Marcus, A. K., Torres, C. I. & Rittmann, B. E. (2007). *Conduction-based modeling of the biofilm anode of a microbial fuel cell*. Biotechnology and Bioengineering, 98(6), 1171–1182. [https://doi.org/10.1002/bit.21533](https://doi.org/10.1002/bit.21533). A 1D model couples electron-donor transport, local potential and biofilm conductivity; it demonstrates dual limitation by substrate and local potential.
3. Picioreanu, C. et al. (2007). *A computational model for biofilm-based microbial fuel cells*. Water Research, 41(13), 2921–2940. [https://doi.org/10.1016/j.watres.2007.04.009](https://doi.org/10.1016/j.watres.2007.04.009). Multi-population and dissolved-species model with biofilm transport and operating-condition analysis.
4. Logan, B. E. et al. (2006). *Microbial Fuel Cells: Methodology and Technology*. Environmental Science & Technology. [https://doi.org/10.1021/es0605016](https://doi.org/10.1021/es0605016). MFC methodology, polarization, power normalization and CE.

## 11. Implementation stages

**A — Data contract and catalog audit**
- Add explicit units and provenance to material properties.
- Define thickness measurement state (dry/wet/compressed), porosity and surface-area semantics.
- Add fields to experiment schema only with validation and manifest migration.
- Keep liquid reactor volume separate from anode material volume.

**B — Geometry and diagnostics**
- Parametric 3D anode thickness.
- Test UI → config → worker → manifest → scene synchronization.
- Until L2 exists, label thickness as geometry-only, not as an L1 prediction input.

**C — L2 1D solver**
- Substrate and oxygen reaction-diffusion.
- Active area and local biofilm.
- Electronic/ionic conduction and collector boundary conditions.
- Coupling to cathode ORR and external circuit.
- Explicit balances, convergence status and mesh-refinement tests.

**D — Validation and interface**
- Reproduce published data using matching geometry and normalization.
- Validate on independent data.
- Only then expose thickness as a predictive Research Lab parameter and visualize solver-derived profiles.

## 12. Definition of done

Anode thickness is ready only when it has an unambiguous definition/unit; changes the physical domain and relevant equations; propagates through solver, worker, manifest, charts and scene; does not force a monotonic response; passes balance, boundary and convergence tests; and has documented sources, applicability range and validation status.

Until then, do not label thickness effects as validated predictions.
