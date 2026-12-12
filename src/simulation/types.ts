import type {
  CatalogSchemaVersion,
  ExperimentParameterOverride,
  ManifestCatalogProvenance,
} from '../data/catalogs/provenance.ts';

export type ModelFidelity = 'L0' | 'L1';

export type SchemaVersion = '0.2.0' | '0.3.0' | '0.4.0' | '0.5.0';

export const CURRENT_SCHEMA_VERSION: SchemaVersion = '0.5.0';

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
  cathodeMaterialId: string;
  surfaceTreatmentId: string;
  membraneMaterialId: string;
  microbeId: string;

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

  /** L1 kinetic & electrochemical parameters (illustrative baseline) */
  maxUptakeRatePerS: number; // q_max [kg COD / (kg biomass · s)]
  halfSaturationCodKgPerM3: number; // K_S [kg COD/m³]
  biomassYield: number; // Y [kg biomass / kg COD]
  biomassDecayRatePerS: number; // b_d [1/s]
  maxBiomassKgPerM3: number; // carrying capacity proxy [kg COD-eq/m³]
  effectiveCoulombicFraction: number; // CE_eff upper fraction before O2 crossover [-]
  exchangeCurrentDensityApm2: number; // fallback i_0 [A/m²]
  limitingCurrentDensityApm2: number; // i_lim [A/m²]
}

export interface SimulationState {
  /** Simulated elapsed time t [s] */
  timeS: number;
  /** Current biodegradable COD concentration S [kg O2-eq/m³] */
  codKgPerM3: number;
  /** Current active biomass concentration X [kg COD-eq/m³] */
  biomassKgPerM3: number;
  /** Cumulative biodegradable COD introduced via influent [kg O2-eq] */
  cumulativeCodInKg: number;
  /** Cumulative biodegradable COD leaving via effluent [kg O2-eq] */
  cumulativeCodOutKg: number;
  /** Cumulative COD oxidized/consumed by microbes [kg O2-eq] */
  cumulativeCodConsumedKg: number;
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
  anodeActivationLossV: number;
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
  activationLossV: number;
  anodeActivationLossV: number;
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
  /** Aerobic COD sink consumed by crossover oxygen min(r_COD·V, M_O2·ṅ_O2,cross) [kg COD/s] */
  aerobicCodSinkKgPerS: number;
  /** Anaerobic COD available after deducting crossover oxygen sink [kg COD/s] */
  anaerobicCodAvailableKgPerS: number;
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
  effectiveInternalResistanceOhm: number;
  ohmicBreakdown: DerivedOhmicBreakdown;
  lossBreakdown: LossBreakdown;
  effectiveCeCeiling: number;
  /** Instantaneous faradaic recovery I / (4F/0.032 * r_COD * V) [0..1] */
  instantaneousCe: number;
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
  /** Normalized biofilm thickness proxy [0..1] for deterministic visual mapping */
  biofilmCoverage: number;
  /** Area-to-volume ratio A_a/V [m²/m³] */
  areaToVolumeRatioPerM: number;
  warnings: string[];
}

export interface PolarizationPoint {
  externalResistanceOhm: number;
  currentA: number;
  currentDensityApm2: number;
  voltageV: number;
  powerW: number;
  powerDensityWpm2: number;
}

export interface HistoryPoint {
  timeS: number;
  voltageV: number;
  currentA: number;
  currentDensityApm2: number;
  powerW: number;
  powerDensityWpm2: number;
  codKgPerM3: number;
  codRemovalFraction: number;
  biomassKgPerM3: number;
  biofilmCoverage: number;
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
