import type {
  CustomCathodeProfileRevision,
  CustomMembraneProfileRevision,
} from '../data/catalogs/customComponents.ts';
import type { CustomAnodeProfileRevision } from '../data/catalogs/customMaterials.ts';
import type {
  CatalogSchemaVersion,
  ExperimentParameterOverride,
  ManifestCatalogProvenance,
} from '../data/catalogs/provenance.ts';

export type ModelFidelity = 'L0' | 'L1' | 'L2';

export type ReferenceElectrodeScale = 'SHE' | 'AgAgCl_satKCl';

export type SchemaVersion = '0.2.0' | '0.3.0' | '0.4.0' | '0.5.0' | '0.6.0' | '0.7.0';

export const CURRENT_SCHEMA_VERSION: SchemaVersion = '0.7.0';

export type AnodeThicknessState = 'dry_nominal' | 'wet_uncompressed' | 'compressed_in_cell';

/** Simplified everyday operational compression state (`dry_nominal` & `wet_uncompressed` -> `'uncompressed'`). */
export type OperationalAnodeThicknessState = 'uncompressed' | 'compressed';

/** Explicit ionic conduction mechanism of the active separator (#62). */
export type SeparatorConductionMechanism = 'porous_electrolyte' | 'dense_iem' | 'none';

/** Explicit resolution status of the polarization peak-power load R_opt (#62). */
export type PolarizationPeakStatus =
  | 'resolved_interior'
  | 'unresolved_upper_bound'
  | 'unresolved_lower_bound'
  | 'no_valid_operating_point';

export const ANODE_THICKNESS_STATES: readonly AnodeThicknessState[] = [
  'dry_nominal',
  'wet_uncompressed',
  'compressed_in_cell',
] as const;

export type AnodeActiveFaces = 1 | 2;

export type AnodeCollectorGeometry = 'back_plate' | 'titanium_core_spine' | 'edge_frame';

export const ANODE_COLLECTOR_GEOMETRIES: readonly AnodeCollectorGeometry[] = [
  'back_plate',
  'titanium_core_spine',
  'edge_frame',
] as const;

export type ElectrodeGapConvention = 'hold_surface_gap_constant' | 'fixed_chamber_depth';

export const ELECTRODE_GAP_CONVENTIONS: readonly ElectrodeGapConvention[] = [
  'hold_surface_gap_constant',
  'fixed_chamber_depth',
] as const;

export type SubstrateType = 'acetate' | 'lactate' | 'glucose' | 'wastewater';

export const SUBSTRATE_TYPES: readonly SubstrateType[] = [
  'acetate',
  'lactate',
  'glucose',
  'wastewater',
] as const;

export type ConductivityBasis = 'reference_25C' | 'measured_at_operating_T';

export type ProvenanceStatus = 'illustrative' | 'literature' | 'calibrated';

export type ReactorTopology = 'dual-chamber-hcell' | 'air-cathode-mfc';

export type ChamberShape = 'rectangular' | 'cylindrical';

export type SnapshotKind = 'reference' | 'experiment';

export type InoculumConditionId = 'fresh' | 'partial' | 'mature';

export type ExperimentDurationDays = 7 | 14 | 30 | 60;

export type ExperimentRunState = 'ready' | 'running' | 'paused' | 'completed';

export type StabilizationStatus = 'too_early' | 'evolving' | 'stabilized' | 'depleted';

export type DominantLossMechanism =
  | 'ohmic'
  | 'anode_activation'
  | 'cathode_activation'
  | 'concentration'
  | 'supply_limited'
  | 'transport_limited'
  | 'open_circuit'
  | 'none';

export interface DominantLossSummary {
  mechanism: DominantLossMechanism;
  lossV: number;
  shareOfReversible: number;
}

export type ConfigDiffCategory = 'operating' | 'structural';

export type ConfigDiffSeverity = 'none' | 'operating' | 'structural';

export interface ConfigDiffField {
  key: string;
  category: ConfigDiffCategory;
  previousValue: string | number | boolean;
  currentValue: string | number | boolean;
}

export interface ConfigDiffResult {
  severity: ConfigDiffSeverity;
  hasDiff: boolean;
  fields: ConfigDiffField[];
  canApplyAsIntervention: boolean;
}

export interface ExperimentEvent {
  id: string;
  timeS: number;
  changes: ConfigDiffField[];
}

export interface StabilizationCriteria {
  minHours: number;
  windowHours: number;
  maxVoltageDriftPct: number;
  maxBiomassDriftPct: number;
  maxPowerDriftPct: number;
  maxCodDriftPct: number;
  depletedCodFraction: number;
}

export interface StabilizationAssessment {
  status: StabilizationStatus;
  windowHours: number;
  stabilizedAtTimeS: number | null;
  voltageDriftPct: number | null;
  powerDriftPct: number | null;
  biomassDriftPct: number | null;
  codDriftPct: number | null;
  maxRelativeDriftPct: number | null;
  criteria: StabilizationCriteria;
}

export interface ChamberGeometry {
  shape: ChamberShape;
  /** Anode chamber width (or diameter if cylindrical) [m] */
  widthM: number;
  /** Anode chamber height [m] */
  heightM: number;
  /** Anode chamber depth (perpendicular to electrodes; unused when cylindrical) [m] */
  depthM: number;
}

export interface SimulationConfig {
  /** Schema version for manifest reproducibility */
  schemaVersion: SchemaVersion;
  /** Flagship reactor topology */
  topology: ReactorTopology;
  /** Model fidelity level */
  fidelity: ModelFidelity;
  /** Deterministic seed for any stochastic/visual sampling */
  seed: number;
  /** Provenance label of this parameter set */
  provenance: ProvenanceStatus;

  /** Material & biological catalog selections (from open Messai-io catalogs) */
  anodeMaterialId: string;
  /**
   * Inline immutable custom anode revision (GitHub Issue #45).
   * Required whenever `anodeMaterialId` starts with `custom-anode:` so Web Workers,
   * SavedRuns, exported manifests, and calibration signatures stay 100% self-contained
   * and immutable after subsequent edits or archiving in the local library.
   */
  customAnodeProfile?: CustomAnodeProfileRevision | null;
  cathodeMaterialId: string;
  /**
   * Inline immutable custom cathode revision. Required whenever `cathodeMaterialId` starts with
   * `custom-cathode:` so Web Workers, saved runs, and manifests remain self-contained and immutable.
   */
  customCathodeProfile?: CustomCathodeProfileRevision | null;
  surfaceTreatmentId: string;
  membraneMaterialId: string;
  /**
   * Inline immutable custom membrane / separator revision. Required whenever `membraneMaterialId`
   * starts with `custom-membrane:` so all separator laws route through `resolveMembraneSeparator`.
   */
  customMembraneProfile?: CustomMembraneProfileRevision | null;
  /**
   * Separator thickness L_mem [m] on the catalogue reference basis (Issue #23). `null`/absent uses
   * the catalogue reference thickness. Only accepted for separators whose catalogue record carries
   * an evidence-backed thickness law, and only inside its documented adjustable range.
   */
  membraneThicknessM?: number | null;
  microbeId: string;
  /** Feed / electron-donor substrate chemistry (checked against organism compatibility in L1) */
  substrateType: SubstrateType;

  /** Catalogue-first cathode assembly preset (optional; null when customized) */
  cathodeAssemblyPresetId?: string | null;
  /** Deposited catalyst loading L_cat [mg/cm² projected cathode area]; null for bare/monolithic cathodes */
  catalystLoadingMgPerCm2: number | null;
  /** Gas diffusion layer record ID from GDL_CATALOG */
  gdlId: string;
  /** Air-side relative humidity RH [0..1] */
  airSideRelativeHumidity: number;
  /** Dry air-side oxygen mole fraction y_O2 (0..1], default 0.2095 */
  airSideOxygenMoleFraction: number;
  /** Experiment-local Research Mode parameter overrides (never mutates global catalog) */
  researchOverrides?: readonly ExperimentParameterOverride[];

  /** Parametric chamber geometry synced with 3D model and working volume */
  geometry: ChamberGeometry;

  /** External load resistance R_ext [Ω] (Infinity represents open circuit) */
  externalResistanceOhm: number;
  /** Anode chamber working volume V [m³] (e.g. 0.0005 m³ = 500 mL) */
  anodeVolumeM3: number;
  /** Projected anode electrode area A_a [m²] (primary normalization basis, e.g. 0.0025 m² = 25 cm²) */
  anodeAreaM2: number;
  /** Projected cathode electrode area A_c [m²] (independent of A_a, e.g. 0.0025 m² = 25 cm²) */
  cathodeAreaM2: number;
  /**
   * @deprecated Legacy shared projected area alias retained strictly for v0.2.0/v0.3.0 manifest migration.
   * Always prefer `anodeAreaM2` and `cathodeAreaM2` in v0.4.0+.
   */
  electrodeAreaM2?: number;
  /** Electrode spacing [m] (e.g. 0.04 m = 4 cm for H-cell, 0.02 m = 2 cm for Air-Cathode) */
  electrodeSpacingM: number;
  /** Physical anode material thickness L_a [m] (0.00015..0.030 m; strictly distinct from biofilm thickness δ_b) */
  anodeThicknessM: number;
  /** Measurement / compression state of anodeThicknessM */
  anodeThicknessState: AnodeThicknessState;
  /** Number of anode faces exposed to bulk anolyte (1 = cathode-facing only; 2 = double-sided) */
  anodeActiveFaces: AnodeActiveFaces;
  /** Current-collector placement governing electronic conduction path in porous anode */
  anodeCollectorGeometry: AnodeCollectorGeometry;
  /**
   * Inter-electrode gap convention when varying anodeThicknessM:
   * - 'hold_surface_gap_constant' (default): keeps active surface-to-cathode gap fixed at electrodeSpacingM.
   * - 'fixed_chamber_depth': back-anchored anode grows toward cathode, shrinking liquid gap d_ac = depth - L_a.
   */
  gapConvention: ElectrodeGapConvention;
  /** Electrolyte ionic conductivity σ [S/m] (e.g. 0.8 S/m ≈ 8 mS/cm for 50 mM PBS / wastewater) */
  electrolyteConductivitySPerM: number;
  /**
   * Temperature basis of `electrolyteConductivitySPerM`:
   * - 'reference_25C' (default): scales σ(T) via Arrhenius/Walden E_a = 15 kJ/mol (~+2.03%/K at 25 °C).
   * - 'measured_at_operating_T': uses the input σ directly with zero temperature double-scaling.
   */
  conductivityBasis: ConductivityBasis;
  /**
   * When true (default in L1), ohmic resistance is derived physically from spacing,
   * conductivity, electrode area, materials, and membrane. When false, uses explicit internalResistanceOhm.
   */
  deriveInternalResistance: boolean;

  /** Operating temperature T [K] (e.g. 298.15 K = 25 °C) */
  temperatureK: number;
  /** Imposed anolyte pH (or shared bulk electrolyte pH in single-chamber Air-Cathode) [-] */
  ph: number;
  /**
   * Imposed catholyte pH [-] (independent only in Dual-Chamber H-Cell; single-chamber Air-Cathode
   * enforces shared bulk electrolyte pH_c = pH_a = ph).
   */
  catholytePh: number;
  /** Influent volumetric flow rate Q [m³/s] (0 = batch mode) */
  flowRateM3PerS: number;

  /** Initial biodegradable COD concentration S0 [kg O2-eq/m³] (1 kg/m³ = 1000 mg/L) */
  initialCodKgPerM3: number;
  /** Influent biodegradable COD concentration S_in [kg O2-eq/m³] (used when Q > 0) */
  influentCodKgPerM3: number;
  /** Initial active anodic biomass concentration X0 [kg COD-eq/m³] */
  initialBiomassKgPerM3: number;

  /** L0/L1 reversible open-circuit potential baseline E_oc [V] */
  openCircuitVoltageV: number;
  /** Manual ohmic resistance fallback R_int [Ω] (used when fidelity='L0' or deriveInternalResistance=false) */
  internalResistanceOhm: number;

  /** L1/L2 biological kinetic parameters (illustrative baseline) */
  maxUptakeRatePerS: number; // q_max [kg COD / (kg active biofilm · s)] (wired live into L1 & L2)
  halfSaturationCodKgPerM3: number; // K_S [kg COD/m³]
  biomassYield: number; // Y [kg biomass COD / kg substrate COD] within [0, 0.9]
  biomassDecayRatePerS: number; // b_d [1/s]
  maxBiomassKgPerM3: number; // suspended biomass carrying capacity proxy [kg COD-eq/m³]
  /**
   * @deprecated Legacy v0.2 lumped CE cap retained for manifest compatibility & L0 display;
   * L1/L2 enforce closed 3-pathway stoichiometry directly (f_far + f_growth = 1 in Pathway 1).
   */
  effectiveCoulombicFraction: number;
  /**
   * @deprecated Legacy v0.2 scalar fallback exchange current density [A/m²]; superseded by
   * catalog material i_0,a / i_0,c and Research Mode overrides in L1/L2.
   */
  exchangeCurrentDensityApm2: number;
  /**
   * @deprecated Legacy v0.2 scalar limiting current density [A/m²]; superseded by two-film GDL
   * O₂ transport j_lim,O2 and Research Mode overrides in L1/L2.
   */
  limitingCurrentDensityApm2: number;
}

export interface SimulationState {
  /** Simulated elapsed time t [s] */
  timeS: number;
  /** Current biodegradable total soluble COD concentration S = S_donor + S_ac [kg O2-eq/m³] */
  codKgPerM3: number;
  /**
   * Accumulated soluble acetate byproduct COD S_ac [kg O2-eq/m³] produced during anaerobic
   * incomplete 4e⁻ lactate -> acetate oxidation (Shewanella / Desulfovibrio, #27).
   * Strictly 0 for complete-mineralization pathways; bioavailable primary donor COD is
   * S_donor = max(0, codKgPerM3 - accumulatedAcetateCodKgPerM3).
   */
  accumulatedAcetateCodKgPerM3?: number;
  /** Total equivalent active biomass concentration X_susp + X_bio,act*(A_a/V) [kg COD-eq/m³] */
  biomassKgPerM3: number;
  /** Planktonic / suspended biomass concentration X_susp [kg COD-eq/m³] */
  suspendedBiomassKgPerM3: number;
  /** Attached electrogenically active anode biofilm X_bio,act [kg COD-eq/m² projected anode] */
  attachedActiveBiofilmKgPerM2: number;
  /** Attached inactive / dead / EPS biofilm layer X_bio,inact [kg COD-eq/m² projected anode] */
  attachedInactiveBiofilmKgPerM2: number;
  /** Biofilm physiological adaptation / acclimation factor [0..1] */
  acclimationFraction: number;
  /** Cumulative biodegradable COD introduced via influent [kg O2-eq] */
  cumulativeCodInKg: number;
  /** Cumulative biodegradable COD leaving via effluent [kg O2-eq] */
  cumulativeCodOutKg: number;
  /** Cumulative COD oxidized/consumed across all 3 pathways [kg O2-eq] */
  cumulativeCodConsumedKg: number;
  /** Cumulative COD consumed by electrogenic pathway (faradaic + biofilm growth/maint) [kg O2-eq] */
  cumulativeCodElectrogenicKg: number;
  /** Cumulative COD directly converted to external faradaic current [kg O2-eq] */
  cumulativeCodFaradaicKg: number;
  /** Cumulative COD assimilated into attached electrogenic biofilm biomass [kg O2-eq] */
  cumulativeCodGrowthKg: number;
  /** Cumulative COD consumed aerobically by O2 crossover heterotrophs [kg O2-eq] */
  cumulativeCodAerobicKg: number;
  /** Cumulative COD consumed by competing anaerobic non-EET pathways (ferm./meth.) [kg O2-eq] */
  cumulativeCodNonEetKg: number;
  /** Cumulative electric charge transferred through external circuit [C] */
  cumulativeChargeC: number;
  /** Cumulative gross electrical energy delivered to external load [J] */
  cumulativeEnergyJ: number;
}

export interface DerivedOhmicBreakdown {
  electrolyteOhm: number;
  membraneOhm: number;
  electrodesOhm: number;
  contactsOhm: number;
  totalOhmicOhm: number;
}

export interface LossBreakdown {
  reversibleVoltageV: number;
  terminalVoltageV: number;
  /**
   * Total anode polarization drop [V] (equals pure `anodeBvActivationLossV` in L1,
   * and composite `anodeTotalOverpotentialV` in L2 for 4-term Kirchhoff ledger compatibility;
   * inspect `anodeBvActivationLossV`, `anodePorousMatrixOhmicLossV`, `anodePorousIonicLossV`,
   * and `anodePoreConcentrationLossV` for the explicit L2 porous-anode decomposition).
   */
  anodeActivationLossV: number;
  /** Total anode overpotential E_an,op - E_an,eq [V] (equals anodeBvActivationLossV in L1; sum of 4 porous sub-losses in L2). */
  anodeTotalOverpotentialV: number;
  /** Pure Butler-Volmer kinetic activation overpotential evaluated at bulk substrate [V]. */
  anodeBvActivationLossV: number;
  /** L2 porous solid-matrix Joule ohmic loss P_Joule,s / I [V] (0 in L0/L1). */
  anodePorousMatrixOhmicLossV: number;
  /** L2 porous electrolyte ionic Joule loss P_Joule,l / I [V] (0 in L0/L1). */
  anodePorousIonicLossV: number;
  /** L2 pore substrate depletion concentration loss (Nernst shift + local Monod penalty vs S_bulk) [V] (0 in L0/L1). */
  anodePoreConcentrationLossV: number;
  cathodeActivationLossV: number;
  ohmicLossV: number;
  concentrationLossV: number;
  /** Residual E_rev - (V_term + all losses), should be ~0 for converged ok operating points */
  voltageBalanceResidualV: number;
}

export type SolverStatus =
  | 'ok'
  | 'open_circuit'
  | 'supply_limited'
  | 'transport_limited'
  | 'no_feasible_solution';

export interface L2PorousPropertyProvenance {
  readonly porosityStatus: 'measured' | 'literature_range' | 'fitted' | 'illustrative' | 'unknown';
  readonly tortuosityStatus: 'measured' | 'literature_range' | 'fitted' | 'illustrative' | 'unknown';
  readonly volumetricAreaStatus: 'measured' | 'literature_range' | 'fitted' | 'illustrative' | 'unknown';
  readonly effectiveConductivityStatus:
    | 'measured'
    | 'literature_range'
    | 'fitted'
    | 'illustrative'
    | 'unknown';
  readonly substrateDiffusivityStatus:
    | 'measured'
    | 'literature_range'
    | 'fitted'
    | 'illustrative'
    | 'unknown';
}

/**
 * Authoritative 1D porous-anode reaction-diffusion-conduction finite-volume solution
 * across x ∈ [0, L_a] (x = 0 backing / collector side; x = L_a anolyte / cathode-facing side).
 * Strictly populated ONLY when config.fidelity === 'L2'; strictly null in L0 and L1.
 */
export interface L2SpatialProfile {
  readonly meshNodes: number;
  readonly anodeThicknessM: number;
  /** Cell-center positions x_i ∈ (0, L_a) [m] */
  readonly xM: readonly number[];
  /** Local pore biodegradable COD concentration S(x) [kg O₂-eq/m³] */
  readonly substrateKgPerM3: readonly number[];
  /** Local pore dissolved oxygen concentration C_O2(x) [mol/m³] */
  readonly oxygenMolPerM3: readonly number[];
  /** Local solid matrix electronic potential φ_s(x) [V vs SHE] */
  readonly solidPotentialSheV: readonly number[];
  /** Local pore electrolyte ionic potential φ_l(x) relative to bulk interface φ_l(L_a) = 0 [V] */
  readonly electrolytePotentialV: readonly number[];
  /** Local volumetric Faradaic anodic current density a_s·j_F(x) [A/m³] */
  readonly localFaradaicCurrentDensityApm3: readonly number[];
  /** Effective liquid-filled pore porosity ε_l after biofilm pore blockage [-] */
  readonly effectivePorePorosity: number;
  /** Effective porous solid electronic conductivity σ_eff used by solver [S/m] */
  readonly effectiveConductivitySPerM: number;
  /** Effective pore substrate diffusivity D_eff,S = D_S·ε_l/τ_a [m²/s] */
  readonly effectiveSubstrateDiffusivityM2PerS: number;
  /** Solid-phase electronic potential drop across porous matrix max(φ_s) - min(φ_s) [V] */
  readonly solidOhmicDropV: number;
  /** Pore electrolyte ionic potential drop across porous matrix max(φ_l) - min(φ_l) [V] */
  readonly poreIonicDropV: number;
  /** Fraction of porous anode volume under anoxic conditions (C_O2(x) <= K_I,O2) [0..1] */
  readonly anoxicFraction: number;
  /** Global charge-conservation residual max(|I_solid - I_F|, |I_ionic - I_F|) [A] */
  readonly chargeBalanceResidualA: number;
  /** Global substrate mass-conservation residual |J_S,in - ∫ r'''_COD dx| [kg COD/s] */
  readonly massBalanceResidualKgPerS: number;
  /** Whether the coupled block-Thomas Newton + outer circuit solver converged */
  readonly converged: boolean;
  /** Total inner Newton-Raphson iterations accumulated at the converged operating point */
  readonly iterations: number;
  /** Explicit provenance tags for every porous transport coefficient used in this solve */
  readonly porousPropertyProvenance: L2PorousPropertyProvenance;
}

export interface CircuitOutputs {
  voltageV: number;
  currentA: number;
  powerW: number;
  /** Current density normalized to projected anode area I / A_a [A/m²] */
  currentDensityApm2: number;
  /** Explicit alias for I / A_a [A/m²] */
  anodeCurrentDensityApm2: number;
  /** Current density normalized to projected cathode area I / A_c [A/m²] */
  cathodeCurrentDensityApm2: number;
  /** Power density normalized to projected anode area P / A_a [W/m²] (primary convention) */
  powerDensityWpm2: number;
  /** Power density normalized to projected cathode area P / A_c [W/m²] */
  cathodePowerDensityWpm2: number;
  /** Volumetric power density normalized to liquid chamber volume P / V_liq [W/m³] */
  volumetricPowerDensityWPerM3: number;
  codUptakeRateKgPerM3S: number;
  electronSupplyBoundA: number;
  /** Pure combined Butler-Volmer kinetic activation loss (`anodeBvActivationLossV + cathodeActivationLossV`) [V], distinct from legacy 4-term `anodeActivationLossV` (= `anodeTotalOverpotentialV` in L2). */
  activationLossV: number;
  /** Total anode polarization drop [V] (pure BV in L1; composite `anodeTotalOverpotentialV` in L2 for backward compatibility). */
  anodeActivationLossV: number;
  /** Total anode overpotential E_an,op - E_an,eq [V] (equals `anodeBvActivationLossV` in L1; sum of the 4 L2 sub-losses in L2). */
  anodeTotalOverpotentialV: number;
  /** Pure Butler-Volmer kinetic activation overpotential at bulk substrate [V]. */
  anodeBvActivationLossV: number;
  /** L2 porous solid-matrix Joule ohmic loss P_Joule,s / I [V] (0 in L0/L1). */
  anodePorousMatrixOhmicLossV: number;
  /** L2 porous electrolyte ionic Joule loss P_Joule,l / I [V] (0 in L0/L1). */
  anodePorousIonicLossV: number;
  /** L2 pore substrate depletion concentration loss (Nernst shift + local Monod penalty vs S_bulk) [V] (0 in L0/L1). */
  anodePoreConcentrationLossV: number;
  cathodeActivationLossV: number;
  ohmicLossV: number;
  concentrationLossV: number;
  /** Total cathodic overpotential (activation + O₂ concentration) [V] */
  cathodeOverpotentialV: number;
  /** Active cathode Tafel slope derived from α_c at operating T via n_rds = 1 [mV/dec] (0 in L0) */
  cathodeTafelSlopeMvPerDec: number;
  /** Two-film gas/liquid O₂ mass-transfer limiting current density j_lim,O2 [A/m²] (0 in L0) */
  cathodeLimitingCurrentDensityApm2: number;
  /** Cathode electrochemical ORR oxygen consumption flux I / (4F) [mol O₂/s] */
  oxygenOrrFluxMolPerS: number;
  /** Parasitic oxygen crossover flux entering anode chamber [mol O₂/s] */
  oxygenCrossoverFluxMolPerS: number;
  /** Aerobic COD sink consumed by crossover oxygen min(r_aer_cap, M_O2·ṅ_O2,cross) [kg COD/s] */
  aerobicCodSinkKgPerS: number;
  /** Anaerobic COD consumed across electrogenic + competing non-EET pathways [kg COD/s] */
  anaerobicCodAvailableKgPerS: number;
  /** Pathway 1: Total electrogenic COD demand (faradaic + growth + maintenance; strictly 0 at OCV) [kg COD/s] */
  codFluxElectrogenicKgPerS: number;
  /** Pathway 1a: Faradaic COD oxidized directly to external current M_O2·I/(4F) [kg COD/s] */
  codFluxFaradaicKgPerS: number;
  /** Pathway 1b: Net electrogenic biofilm assimilation flux [kg COD/s] */
  codFluxBiofilmGrowthKgPerS: number;
  /** Pathway 2: Aerobic O2-crossover heterotrophic COD flux [kg COD/s] */
  codFluxAerobicCrossoverKgPerS: number;
  /** Pathway 3: Competing anaerobic non-EET (fermentation/methanogenesis) COD flux [kg COD/s] */
  codFluxCompetingAnaerobicKgPerS: number;
  /** Internal lactate -> soluble acetate COD accumulation flux (2·ṁ_EET during 4e⁻ incomplete lactate oxidation; 0 otherwise) [kg COD/s] */
  codFluxAcetateAccumulationKgPerS: number;
  /** Dimensionless organism-substrate compatibility factor [0..1] */
  substrateCompatibilityFactor: number;
  /** Dimensionless anaerobic oxygen-inhibition factor K_I/(K_I + C_O2,an) in (0, 1] */
  oxygenInhibitionFactor: number;
  /** Reduced-order quasi-steady dissolved O2 in anode bulk [mol O2/m³] */
  anodeBulkO2MolPerM3: number;
  /** Instantaneous biofilm biomass yield share ṁ_growth,e / ṁ_COD,total [0..1] (CE_inst + Y_inst <= 1) */
  instantaneousYieldFraction: number;
  reversibleVoltageV: number;
  /** Anode half-cell Nernst equilibrium potential vs SHE [V vs SHE] (acetate/bicarbonate ref, Logan 2006) */
  anodeEquilibriumPotentialSheV: number;
  /** Cathode half-cell Nernst equilibrium potential vs SHE [V vs SHE] (4e- ORR, pO2, pH_c) */
  cathodeEquilibriumPotentialSheV: number;
  /** Anode operating potential vs SHE: E_an,eq + eta_act,a + eta_conc,a [V vs SHE] */
  anodeOperatingPotentialSheV: number;
  /** Cathode operating potential vs SHE: E_cat,eq - eta_act,c - eta_conc,c [V vs SHE] */
  cathodeOperatingPotentialSheV: number;
  /** Saturated KCl Ag/AgCl reference electrode potential vs SHE at operating T [V] */
  referenceElectrodeAgAgClSheV: number;
  /** Effective operating electrolyte ionic conductivity σ(T) [S/m] (respects conductivityBasis) */
  effectiveElectrolyteConductivitySPerM: number;
  /** Dimensionless biological pH activity factor f_bio(pH_a) in (0, 1] */
  biologicalPhActivityFactor: number;
  /** Dimensionless biological temperature activity factor f_bio(T) */
  biologicalTempActivityFactor: number;
  /**
   * Total ohmic internal resistance R_Ω = R_elec + R_mem + R_electrodes + R_contacts [Ω]
   * (retained under this identifier for backward compatibility with manifests/exports;
   * strictly equals `ohmicResistanceOhm` and `ohmicBreakdown.totalOhmicOhm`).
   * Distinct from nonlinear apparent resistance `(E_rev - V)/I`, differential polarization
   * resistance `-dV/dI`, and max-power load `R_opt`.
   */
  effectiveInternalResistanceOhm: number;
  /** Explicit unambiguous total ohmic resistance R_Ω [Ω] (identical to `effectiveInternalResistanceOhm`). */
  ohmicResistanceOhm: number;
  /**
   * Apparent operating-point internal resistance relative to reversible EMF:
   * `(E_rev - V_cell) / I` [Ω] when `I > 1e-12 A` and solver converged/bounded validly.
   * Strictly `null` at open circuit (zero current) or `no_feasible_solution`.
   */
  apparentInternalResistanceOhm: number | null;
  /**
   * Local differential polarization resistance `-dV/dI` [Ω] at the active closed-circuit
   * operating point (`solverStatus === 'ok'`). Strictly `null` at open circuit, current-capped
   * cliffs (`supply_limited` / `transport_limited`), or `no_feasible_solution`.
   */
  differentialPolarizationResistanceOhm: number | null;
  /**
   * L2 porous-anode ohmic equivalent `(anodePorousMatrixOhmicLossV + anodePorousIonicLossV) / I` [Ω]
   * when `fidelity === 'L2'` and `I > 1e-12 A`; strictly `null` in L0/L1 or zero current.
   */
  porousAnodeOhmicEquivalentOhm: number | null;
  ohmicBreakdown: DerivedOhmicBreakdown;
  lossBreakdown: LossBreakdown;
  effectiveCeCeiling: number;
  /** Instantaneous faradaic recovery I / (4F/0.032 * r_COD * V) [0..1] */
  instantaneousCe: number;
  /** Computed 1D porous-anode FVM spatial field profile (strictly null in L0 and L1) */
  l2Profile: L2SpatialProfile | null;
  solverStatus: SolverStatus;
}

export interface SimulationSnapshot {
  /** Whether this snapshot represents the developed-biofilm live reference or a time-dependent experiment */
  snapshotKind: SnapshotKind;
  state: SimulationState;
  outputs: CircuitOutputs;
  /** Primary power density normalized to projected anode area P / A_a [mW/m²] */
  powerDensityMWPerM2: number;
  /** Power density normalized to projected cathode area P / A_c [mW/m²] */
  cathodePowerDensityMWPerM2: number;
  /** Volumetric power density normalized to liquid chamber volume P / V_liq [W/m³] */
  volumetricPowerDensityWPerM3: number;
  /** Anode projected current density I / A_a [A/m²] */
  anodeCurrentDensityApm2: number;
  /** Cathode projected current density I / A_c [A/m²] */
  cathodeCurrentDensityApm2: number;
  /** Active n_rds = 1 cathode Tafel slope b_c(T) [mV/dec] */
  cathodeTafelSlopeMvPerDec: number;
  /** Cathode O₂ transport limiting current density j_lim,O2 [A/m²] */
  cathodeLimitingCurrentDensityApm2: number;
  /** Cathode ORR oxygen consumption rate I / (4F) [mol O₂/s] */
  oxygenOrrFluxMolPerS: number;
  /** Parasitic oxygen crossover flux into anode chamber [mol O₂/s] */
  oxygenCrossoverFluxMolPerS: number;
  /** Total cathodic overpotential (activation + concentration) [V] */
  cathodeOverpotentialV: number;
  /** Anode half-cell Nernst equilibrium potential vs SHE [V vs SHE] */
  anodeEquilibriumPotentialSheV: number;
  /** Cathode half-cell Nernst equilibrium potential vs SHE [V vs SHE] */
  cathodeEquilibriumPotentialSheV: number;
  /** Anode operating potential vs SHE: E_an,eq + eta_act,a + eta_conc,a [V vs SHE] */
  anodeOperatingPotentialSheV: number;
  /** Cathode operating potential vs SHE: E_cat,eq - eta_act,c - eta_conc,c [V vs SHE] */
  cathodeOperatingPotentialSheV: number;
  /** Saturated KCl Ag/AgCl reference electrode potential vs SHE at operating T [V] */
  referenceElectrodeAgAgClSheV: number;
  /** Effective operating electrolyte ionic conductivity σ(T) [S/m] */
  effectiveElectrolyteConductivitySPerM: number;
  /** Dimensionless biological pH activity factor f_bio(pH_a) in (0, 1] */
  biologicalPhActivityFactor: number;
  /** Dimensionless biological temperature activity factor f_bio(T) */
  biologicalTempActivityFactor: number;
  /** Fraction of initial+influent COD consumed/removed [0..1] */
  codRemovalFraction: number;
  /** Integrated Coulombic efficiency based on charge vs consumed COD [0..1] */
  coulombicEfficiency: number;
  /** Mass balance residual [kg O2-eq]: (S0*V + COD_in) - (S*V + COD_out + COD_consumed) */
  massBalanceResidualKg: number;
  /** Voltage balance residual [V]: E_rev - (V_term + all losses), non-zero when constrained/capped */
  voltageBalanceResidualV: number;
  /** Normalized biofilm coverage [0..1] (0 when abiotic X = 0) */
  biofilmCoverage: number;
  /** Derived physical biofilm thickness (X_bio,act + X_bio,inact) / rho_bio [m] (strictly distinct from electrode thickness L_a) */
  biofilmThicknessM: number;
  /** Derived physical biofilm thickness [µm] */
  biofilmThicknessUm: number;
  /** Suspended / planktonic biomass [mg COD/L] */
  suspendedBiomassMgPerL: number;
  /** Attached electrogenically active biofilm loading [g COD/m² projected anode] */
  attachedActiveBiofilmGPerM2: number;
  /** Attached inactive / EPS biofilm loading [g COD/m² projected anode] */
  attachedInactiveBiofilmGPerM2: number;
  /** Biofilm physiological acclimation factor [0..1] */
  acclimationFraction: number;
  /** Dimensionless organism-substrate compatibility factor [0..1] */
  substrateCompatibilityFactor: number;
  /** Pathway 1: Electrogenic COD flux [kg COD/s] (strictly 0 at OCV) */
  codFluxElectrogenicKgPerS: number;
  /** Pathway 2: Aerobic O2-crossover COD flux [kg COD/s] */
  codFluxAerobicCrossoverKgPerS: number;
  /** Pathway 3: Competing anaerobic non-EET COD flux [kg COD/s] */
  codFluxCompetingAnaerobicKgPerS: number;
  /** Accumulated soluble acetate byproduct COD S_ac [kg O2-eq/m³] (0 outside 4e⁻ incomplete lactate -> acetate pathway) */
  accumulatedAcetateCodKgPerM3: number;
  /** Instantaneous electrogenic biofilm yield fraction [0..1] (CE_inst + Y_inst <= 1) */
  instantaneousYieldFraction: number;
  /** Area-to-volume ratio A_a/V [m²/m³] */
  areaToVolumeRatioPerM: number;
  /** Solid anode material displacement volume A_a · L_eff · (1 - ε_eff) [m³] (conserved under compression) */
  anodeMaterialVolumeM3: number;
  /** External geometric anode envelope volume A_a · L_eff [m³] */
  anodeBulkVolumeM3?: number;
  /** Effective in-cell anode thickness L_eff [m] after compression when applicable */
  effectiveAnodeThicknessM?: number;
  /** Liquid anolyte working volume V_chamber - V_material [m³] */
  anodeLiquidWorkingVolumeM3: number;
  /** Effective active-surface-to-cathode liquid gap d_ac [m] under config.gapConvention */
  effectiveSurfaceGapM: number;
  /** Computed 1D porous-anode FVM spatial field profile (strictly null in L0 and L1) */
  l2Profile: L2SpatialProfile | null;
  warnings: string[];
}

export interface CircuitCounterfactualRelief {
  /** Multiplies total ohmic resistance R_ohmic by scale (e.g. 0.9 for -10% ohmic relief) */
  readonly ohmicScale?: number;
  /** Multiplies cathode activation overpotential eta_act,c by scale (e.g. 0.9 for -10% ORR kinetic relief) */
  readonly cathodeActivationScale?: number;
  /** Multiplies anode activation overpotential eta_act,a by scale (e.g. 0.9 for -10% anode kinetic relief) */
  readonly anodeActivationScale?: number;
  /** Multiplies cathode O2 limiting current j_lim,O2 by scale (e.g. 1/0.9 for -10% transport-resistance relief) */
  readonly o2TransportScale?: number;
  /** Multiplies biological COD oxidation / electron supply capacity by scale (e.g. 1/0.9 for -10% supply-cap relief) */
  readonly electronSupplyScale?: number;
  /** Multiplies L2 porous-anode transport & conduction (D_eff, σ_eff, κ_eff) by scale (e.g. 1/0.9 for -10% porous resistance relief) */
  readonly porousTransportScale?: number;
}

export interface PolarizationPoint {
  externalResistanceOhm: number;
  currentA: number;
  /** Primary projected-anode current density I / A_a [A/m²] */
  currentDensityApm2: number;
  /** Explicit alias for I / A_a [A/m²] */
  anodeCurrentDensityApm2: number;
  /** Projected-cathode current density I / A_c [A/m²] */
  cathodeCurrentDensityApm2: number;
  voltageV: number;
  powerW: number;
  /** Primary projected-anode power density P / A_a [W/m²] */
  powerDensityWpm2: number;
  /** Projected-cathode power density P / A_c [W/m²] */
  cathodePowerDensityWpm2: number;
  /** Anode operating potential vs SHE: E_an,eq + eta_act,a [V vs SHE] (0 in L0) */
  anodeOperatingPotentialSheV: number;
  /** Cathode operating potential vs SHE: E_cat,eq - eta_act,c - eta_conc,c [V vs SHE] (E_oc in L0) */
  cathodeOperatingPotentialSheV: number;
  /** Anode activation overpotential eta_act,a [V] */
  anodeActivationLossV: number;
  /** Cathode ORR activation overpotential eta_act,c [V] */
  cathodeActivationLossV: number;
  /** Ohmic voltage drop I * R_ohm [V] */
  ohmicLossV: number;
  /** Cathode O2 mass-transport concentration overpotential eta_conc,c [V] */
  concentrationLossV: number;
  /** Voltage balance residual E_rev - (V_cell + losses) [V] */
  voltageBalanceResidualV: number;
  /** Authoritative solver branch status at this load */
  solverStatus: SolverStatus;
}

export interface CathodeTafelPoint {
  externalResistanceOhm: number;
  cathodeCurrentDensityApm2: number;
  log10CathodeCurrentDensity: number;
  cathodeActivationLossV: number;
  concentrationLossV: number;
  solverStatus: SolverStatus;
}

export interface CathodeTafelDiagnostics {
  /** Strictly false in L0 (circuit model has no electrode ORR kinetics); true in L1 */
  available: boolean;
  unavailableReason: 'l0_circuit_model' | null;
  /** Exact analytical n_rds = 1 Tafel slope b_c(T) = ln(10)*R*T/(alpha_c*F) [mV/dec] (null in L0) */
  tafelSlopeMvPerDec: number | null;
  /** Cathode two-film O2 transport limiting current density j_lim,O2 [A/m²] (null in L0) */
  limitingCurrentDensityApm2: number | null;
  /** log10(j_lim,O2) [log10(A/m²)] (null in L0) */
  log10LimitingCurrentDensity: number | null;
  /** Active fixed-load operating point on the Tafel plane (null in L0 or when I <= 0) */
  operatingPoint: CathodeTafelPoint | null;
  /** Monotonically ordered kinetic points with j_c > 0 */
  points: CathodeTafelPoint[];
  /** Reference analytical Tafel asymptote anchored at the high-current kinetic region */
  asymptoteLine: {
    startLog10J: number;
    startEtaV: number;
    endLog10J: number;
    endEtaV: number;
  } | null;
}

export interface PolarizationAnalysis {
  /** Operating point at active config.externalResistanceOhm */
  fixedLoadPoint: PolarizationPoint;
  /** Highest-power valid point within the searched load domain */
  peakPowerPoint: PolarizationPoint;
  /**
   * Optimal external load resistance at interior global peak power R_opt [Ω].
   * Strictly `null` when `peakStatus !== 'resolved_interior'` (never labels a boundary endpoint as global R_opt!).
   */
  optimalResistanceOhm: number | null;
  /** Explicit resolution status of the peak-power load optimum (#62). */
  peakStatus: PolarizationPeakStatus;
  /** Finite external-load search interval [minOhm, maxOhm] explored for peak detection. */
  peakSearchBoundsOhm: readonly [number, number];
  /** Total ohmic internal resistance R_Ω at this state/config [Ω] (distinct from R_opt). */
  ohmicResistanceOhm: number;
  /** Apparent operating-point resistance `(E_rev - V)/I` [Ω] at active load (`null` at OCV / I=0). */
  apparentInternalResistanceOhm: number | null;
  /** Differential polarization resistance `-dV/dI` [Ω] at active load (`null` at OCV / capped / invalid). */
  differentialPolarizationResistanceOhm: number | null;
  /** Fixed-load anode-normalized power density P_op / A_a [mW/m²] */
  fixedLoadPowerDensityMWpm2: number;
  /** Peak anode-normalized power density P_max / A_a [mW/m²] */
  peakPowerDensityMWpm2: number;
  /** Load-matching fraction P_op / P_max in [0, 1] */
  loadMatchingFraction: number;
  /** Cathode ORR Tafel diagnostic series (unavailable in L0) */
  cathodeTafel: CathodeTafelDiagnostics;
}

export type LimitingRegimeId =
  | 'open_circuit'
  | 'bio_or_cod_supply_limited'
  | 'cathode_o2_transport_limited'
  | 'external_load_dominated'
  | 'ohmic_limited'
  | 'cathode_orr_kinetic_limited'
  | 'anode_activation_or_biofilm_limited'
  | 'anode_porous_transport_limited'
  | 'circuit_internal_resistance_limited';

export type UnavailableMechanismId =
  | 'anode_porous_transport'
  | 'local_biofilm_ph_gradient'
  | 'cathode_oh_gradient'
  | 'dynamic_bulk_ph_drift'
  | 'l0_electrochemistry_and_biology';

export interface ObservedVoltageLossLedger {
  reversibleVoltageV: number;
  /** Terminal cell voltage available across external load R_ext [V] */
  availableExternalDropV: number;
  anodeActivationLossV: number;
  cathodeActivationLossV: number;
  ohmicLossV: number;
  concentrationLossV: number;
  voltageBalanceResidualV: number;
  /** Mechanisms explicitly not calculated in the active model fidelity (never fabricated) */
  unavailableMechanisms: readonly UnavailableMechanismId[];
}

export interface ComputedBoundUtilizations {
  /** I / I_supply in [0, 1] (null in L0) */
  electronSupplyUtilization: number | null;
  /** I / I_lim,O2 in [0, 1] (null in L0) */
  oxygenTransportUtilization: number | null;
  /** R_ext / R_opt (null at open circuit or when R_opt unavailable) */
  loadToOptimumRatio: number | null;
  /** P_op / P_max in [0, 1] */
  loadMatchingFraction: number;
  isOpenCircuit: boolean;
  currentA: number;
  electronSupplyBoundA: number | null;
  oxygenTransportBoundA: number | null;
  optimalResistanceOhm: number | null;
  externalResistanceOhm: number;
}

export interface CounterfactualReliefSensitivities {
  /** % power density change when switching R_ext -> R_opt (null at OCV or P_op = 0) */
  matchOptimalLoadDeltaPct: number | null;
  /** % power density change under exact -10% total ohmic resistance relief */
  ohmicRelief10PctDeltaPct: number | null;
  /** % power density change under exact -10% cathode ORR activation relief (null in L0) */
  cathodeKineticRelief10PctDeltaPct: number | null;
  /** % power density change under exact -10% anode activation relief (null in L0) */
  anodeKineticRelief10PctDeltaPct: number | null;
  /** % power density change under exact -10% O2 mass-transport resistance relief (null in L0) */
  gdlTransportRelief10PctDeltaPct: number | null;
  /** % power density change under exact -10% biological supply-cap relief (null in L0) */
  bioSupplyRelief10PctDeltaPct: number | null;
  /** % power density change under exact -10% L2 porous-anode transport/conduction resistance relief (null in L0/L1) */
  anodePorousTransportRelief10PctDeltaPct: number | null;
}

export type InsensitivityFactorId =
  | 'open_circuit_zero_current'
  | 'l0_material_biology_independent'
  | 'external_load_tail_dominance'
  | 'biological_supply_headroom'
  | 'bio_supply_cap_masking_electrodes'
  | 'cathode_o2_transport_masking'
  | 'cathode_kinetics_masking_anode'
  | 'ohmic_dominance_masking_kinetics'
  | 'single_chamber_shared_ph';

export interface InsensitivityFactor {
  id: InsensitivityFactorId;
  metrics: Readonly<Record<string, number>>;
}

export interface LimitingEvidenceMetrics {
  fixedLoadPowerMWpm2: number;
  peakPowerMWpm2: number;
  optimalResistanceOhm: number | null;
  loadMatchingFraction: number;
  loadToOptimumRatio: number | null;
  electronSupplyUtilization: number | null;
  oxygenTransportUtilization: number | null;
  totalOhmicOhm: number;
  reversibleVoltageMv: number;
  terminalVoltageMv: number;
}

export interface LimitingMechanismDiagnosis {
  fidelity: ModelFidelity;
  solverStatus: SolverStatus;
  /** Strictly observed solver-computed voltage-loss ledger [V] (never inferred bottlenecks) */
  observedLossLedger: ObservedVoltageLossLedger;
  /** Exact solver bound utilizations (null where unmodeled in L0) */
  bounds: ComputedBoundUtilizations;
  /** Exact counterfactual -10%-relief marginal power sensitivities from evaluateCircuit */
  sensitivities: CounterfactualReliefSensitivities;
  /** Inferred primary limiting constraint */
  primaryMechanism: LimitingRegimeId;
  /** Secondary co-limiting constraint when significant, else null */
  secondaryMechanism: LimitingRegimeId | null;
  /** Structured numeric evidence backing the diagnosis */
  evidenceMetrics: LimitingEvidenceMetrics;
  /** Quantified explanations for why specific parameter edits produce small/zero power changes here */
  insensitivityFactors: readonly InsensitivityFactor[];
}

export type MatchedMaterialCompareKind = 'anode' | 'cathode';

export interface MatchedMaterialCompareSide {
  materialId: string;
  materialName: string;
  isCustom?: boolean;
  customRevisionId?: string | null;
  inheritedUnknownParameters?: readonly string[];
  catalystLoadingMgPerCm2: number | null;
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  polarization: PolarizationPoint[];
  polarizationAnalysis: PolarizationAnalysis;
  limitingDiagnosis: LimitingMechanismDiagnosis;
}

export interface MatchedMaterialCompareResult {
  kind: MatchedMaterialCompareKind;
  baseGeneration: number;
  sideA: MatchedMaterialCompareSide;
  sideB: MatchedMaterialCompareSide;
  /** Component-scoped researchOverrides stripped from both sides so overrides never corrupt material comparisons (#6 P1). */
  strippedOverrides?: readonly string[];
  deltaFixedLoadPowerMWpm2: number;
  deltaFixedLoadPowerPct: number | null;
  deltaPeakPowerMWpm2: number;
  deltaPeakPowerPct: number | null;
  deltaFixedLoadVoltageMv: number;
  deltaOptimalResistanceOhm: number | null;
}

export interface HistoryPoint {
  timeS: number;
  voltageV: number;
  currentA: number;
  currentDensityApm2: number;
  powerW: number;
  powerDensityWpm2: number;
  codKgPerM3: number;
  /** Accumulated soluble acetate byproduct COD S_ac [kg O2-eq/m³] (0 outside 4e⁻ incomplete lactate -> acetate pathway) */
  accumulatedAcetateCodKgPerM3?: number;
  codRemovalFraction: number;
  biomassKgPerM3: number;
  biofilmCoverage: number;
  biofilmThicknessUm: number;
  suspendedBiomassMgPerL: number;
  attachedActiveBiofilmGPerM2: number;
  attachedInactiveBiofilmGPerM2: number;
  acclimationFraction: number;
  substrateCompatibilityFactor: number;
  codFluxElectrogenicKgPerS: number;
  codFluxAerobicCrossoverKgPerS: number;
  codFluxCompetingAnaerobicKgPerS: number;
  instantaneousYieldFraction: number;
  coulombicEfficiency: number;
  instantaneousCe: number;
  cumulativeChargeC: number;
  cumulativeEnergyJ: number;
}

export interface SensitivityBar {
  parameterId:
    | 'externalResistanceOhm'
    | 'temperatureK'
    | 'ph'
    | 'electrodeSpacingM'
    | 'anodeAreaM2'
    | 'cathodeAreaM2'
    | 'anodeThicknessM'
    | 'electrolyteConductivitySPerM'
    | 'currentCodKgPerM3';
  lowLabel: string;
  highLabel: string;
  baselinePowerDensityMWpm2: number;
  lowPowerDensityMWpm2: number;
  highPowerDensityMWpm2: number;
  deltaLowMWpm2: number;
  deltaHighMWpm2: number;
  totalSwingMWpm2: number;
}

export interface PhysicsCheckItem {
  id:
    | 'power_identity'
    | 'ce_bound'
    | 'voltage_ceiling'
    | 'voltage_balance'
    | 'mass_conservation'
    | 'organism_window';
  passed: boolean;
  detail: string;
}

export interface SavedRun {
  id: string;
  name: string;
  createdAt: string;
  kind?: SnapshotKind;
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  polarization: PolarizationPoint[];
  initialCondition?: InoculumConditionId;
  durationDays?: ExperimentDurationDays;
  history?: HistoryPoint[];
  events?: ExperimentEvent[];
  stabilization?: StabilizationAssessment;
}

export interface ExperimentManifest {
  schemaVersion: SchemaVersion;
  catalogSchemaVersion?: CatalogSchemaVersion;
  exportedAt: string;
  kind: SnapshotKind;
  config: SimulationConfig;
  catalogProvenance?: ManifestCatalogProvenance;
  parameterOverrides?: readonly ExperimentParameterOverride[];
  latestSnapshot: SimulationSnapshot;
  polarization?: PolarizationPoint[];
  initialCondition?: InoculumConditionId;
  durationDays?: ExperimentDurationDays;
  events?: ExperimentEvent[];
  stabilization?: StabilizationAssessment;
  historyPoints?: number;
  history?: HistoryPoint[];
}

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}
