import {
  computeGeometryVolumeM3,
  INOCULUM_BIOMASS_FRACTIONS,
} from '../simulation/engine.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ExperimentDurationDays,
  type InoculumConditionId,
  type ReactorTopology,
  type SimulationConfig,
} from '../simulation/types.ts';

const HCELL_GEOMETRY = {
  shape: 'rectangular' as const,
  widthM: 0.08,
  heightM: 0.08,
  depthM: 0.078,
};

const AIR_CATHODE_GEOMETRY = {
  shape: 'rectangular' as const,
  widthM: 0.075,
  heightM: 0.075,
  depthM: 0.055,
};

/**
 * Flagship Preset 1: Dual-Chamber H-Cell / Plate-Frame MFC
 * Anaerobic anode + PEM membrane (Nafion 117) + aerobic cathode chamber.
 * Values are explicitly marked as illustrative (not lab-calibrated).
 */
export const DUAL_CHAMBER_HCELL_PRESET: SimulationConfig = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  topology: 'dual-chamber-hcell',
  fidelity: 'L1',
  seed: 42,
  provenance: 'illustrative',

  anodeMaterialId: 'carbon-cloth',
  cathodeMaterialId: 'pt-c',
  surfaceTreatmentId: 'none',
  membraneMaterialId: 'nafion-117',
  microbeId: 'mixed-wastewater-consortium',
  substrateType: 'wastewater',

  cathodeAssemblyPresetId: 'hcell-ptc-submerged',
  catalystLoadingMgPerCm2: 0.5, // mg Pt/cm² projected cathode area
  gdlId: 'submerged-aqueous',
  airSideRelativeHumidity: 0.5,
  airSideOxygenMoleFraction: 0.2095,

  geometry: { ...HCELL_GEOMETRY },

  externalResistanceOhm: 250, // Ω
  anodeVolumeM3: computeGeometryVolumeM3(HCELL_GEOMETRY), // ~500 mL
  anodeAreaM2: 0.0025, // 25 cm² projected anode area
  cathodeAreaM2: 0.0025, // 25 cm² projected cathode area
  electrodeSpacingM: 0.04, // 4 cm
  anodeThicknessM: 0.00035, // 0.35 mm canonical woven carbon cloth reference thickness
  anodeThicknessState: 'wet_uncompressed',
  anodeActiveFaces: 1,
  anodeCollectorGeometry: 'back_plate',
  gapConvention: 'hold_surface_gap_constant',
  electrolyteConductivitySPerM: 0.8, // 8 mS/cm (typical 50 mM PBS / municipal wastewater at 25 °C)
  conductivityBasis: 'reference_25C',
  deriveInternalResistance: true,

  temperatureK: 298.15, // 25 °C
  ph: 7.0,
  catholytePh: 7.0,
  flowRateM3PerS: computeGeometryVolumeM3(HCELL_GEOMETRY) / (16 * 3600), // Continuous flow (HRT = 16 h)

  initialCodKgPerM3: 1.0, // 1000 mg/L biodegradable COD
  influentCodKgPerM3: 1.0,
  initialBiomassKgPerM3: 0.24, // active biofilm proxy

  openCircuitVoltageV: 0.76, // V
  internalResistanceOhm: 85, // fallback when deriveInternalResistance = false

  // Active electrogenic biofilm specific COD uptake rate (~32.8 d⁻¹; Marcus et al. 2007 scale), live in L1 & L2
  maxUptakeRatePerS: 3.8e-4,
  halfSaturationCodKgPerM3: 0.12, // 120 mg/L
  biomassYield: 0.18,
  biomassDecayRatePerS: 3.5e-7, // ~0.03 d⁻¹
  maxBiomassKgPerM3: 0.65,
  effectiveCoulombicFraction: 0.65,
  exchangeCurrentDensityApm2: 0.08,
  limitingCurrentDensityApm2: 6.0,
};

/**
 * Flagship Preset 2: Single-Chamber Membraneless Air-Cathode MFC
 * Graphite brush anode + PTFE/Pt/C air-breathing cathode exposed directly to ambient O2.
 * Lower ohmic resistance & higher peak power density, with explicit spacing-dependent O2 crossover.
 */
export const AIR_CATHODE_MFC_PRESET: SimulationConfig = {
  ...DUAL_CHAMBER_HCELL_PRESET,
  topology: 'air-cathode-mfc',

  anodeMaterialId: 'graphite-brush',
  cathodeMaterialId: 'pt-c',
  surfaceTreatmentId: 'heat-450',
  membraneMaterialId: 'membraneless',
  microbeId: 'geobacter_sulfurreducens_pca',
  substrateType: 'acetate',

  cathodeAssemblyPresetId: 'air-ptc-05-4dl',
  catalystLoadingMgPerCm2: 0.5, // mg Pt/cm² projected cathode area (Cheng & Logan 2006)
  gdlId: 'ptfe-4dl',
  airSideRelativeHumidity: 0.5,
  airSideOxygenMoleFraction: 0.2095,

  geometry: { ...AIR_CATHODE_GEOMETRY },
  anodeVolumeM3: computeGeometryVolumeM3(AIR_CATHODE_GEOMETRY), // ~309 mL
  flowRateM3PerS: computeGeometryVolumeM3(AIR_CATHODE_GEOMETRY) / (16 * 3600), // Continuous flow (HRT = 16 h)
  anodeAreaM2: 0.0025, // 25 cm² projected anode area
  cathodeAreaM2: 0.0025, // 25 cm² projected cathode area
  electrodeSpacingM: 0.02, // 2 cm
  anodeThicknessM: 0.0064, // 6.4 mm porous anode depth (Ahn & Logan 2013 middle felt / brush reference)
  anodeThicknessState: 'wet_uncompressed',
  anodeActiveFaces: 1,
  anodeCollectorGeometry: 'titanium_core_spine',
  gapConvention: 'hold_surface_gap_constant',
  externalResistanceOhm: 150, // Ω
  temperatureK: 301.15, // 28 °C (near corpus median)
  initialBiomassKgPerM3: 0.26,
  openCircuitVoltageV: 0.76,
  internalResistanceOhm: 25,
};

export const DEFAULT_MFC_CONFIG: SimulationConfig = AIR_CATHODE_MFC_PRESET;

export function getPresetForTopology(topology: ReactorTopology): SimulationConfig {
  return topology === 'air-cathode-mfc'
    ? { ...AIR_CATHODE_MFC_PRESET, geometry: { ...AIR_CATHODE_MFC_PRESET.geometry } }
    : { ...DUAL_CHAMBER_HCELL_PRESET, geometry: { ...DUAL_CHAMBER_HCELL_PRESET.geometry } };
}

export interface InoculumConditionPreset {
  id: InoculumConditionId;
  biomassFractionOfMax: number;
}

export const INOCULUM_CONDITIONS: readonly InoculumConditionPreset[] = [
  { id: 'fresh', biomassFractionOfMax: INOCULUM_BIOMASS_FRACTIONS.fresh },
  { id: 'partial', biomassFractionOfMax: INOCULUM_BIOMASS_FRACTIONS.partial },
  { id: 'mature', biomassFractionOfMax: INOCULUM_BIOMASS_FRACTIONS.mature },
] as const;

export const EXPERIMENT_DURATIONS: readonly ExperimentDurationDays[] = [7, 14, 30, 60] as const;

export interface ExperimentSpeedOption {
  id: '1x' | '1h' | '6h' | '30d60s' | '1d';
  multiplier: number;
}

export const EXPERIMENT_SPEED_OPTIONS: readonly ExperimentSpeedOption[] = [
  { id: '1x', multiplier: 1 },
  { id: '1h', multiplier: 3600 },
  { id: '6h', multiplier: 21600 },
  { id: '30d60s', multiplier: 43200 },
  { id: '1d', multiplier: 86400 },
] as const;

export interface ExploreScenario {
  id: 'startup' | 'peak_power' | 'depletion' | 'air_vs_hcell';
  targetBand: 'reference' | 'experiment';
  initialCondition?: InoculumConditionId;
  durationDays?: ExperimentDurationDays;
  speedMultiplier: number;
  configOverrides: Partial<SimulationConfig>;
}

export const EXPLORE_SCENARIOS: readonly ExploreScenario[] = [
  {
    id: 'startup',
    targetBand: 'experiment',
    initialCondition: 'fresh',
    durationDays: 30,
    speedMultiplier: 43200, // 30 days in ~60 s
    configOverrides: {
      fidelity: 'L1',
      initialCodKgPerM3: 1.2,
      influentCodKgPerM3: 1.2,
      externalResistanceOhm: 220,
      flowRateM3PerS: computeGeometryVolumeM3(AIR_CATHODE_GEOMETRY) / (16 * 3600),
    },
  },
  {
    id: 'peak_power',
    targetBand: 'reference',
    speedMultiplier: 3600,
    configOverrides: {
      topology: 'air-cathode-mfc',
      fidelity: 'L1',
      anodeMaterialId: 'graphite-brush',
      cathodeMaterialId: 'pt-c',
      surfaceTreatmentId: 'heat-450',
      initialCodKgPerM3: 1.5,
      influentCodKgPerM3: 1.5,
      externalResistanceOhm: 100,
      electrodeSpacingM: 0.018,
    },
  },
  {
    id: 'depletion',
    targetBand: 'experiment',
    initialCondition: 'mature',
    durationDays: 30,
    speedMultiplier: 43200,
    configOverrides: {
      fidelity: 'L1',
      initialCodKgPerM3: 0.65,
      influentCodKgPerM3: 0.65,
      externalResistanceOhm: 180,
      flowRateM3PerS: 0,
    },
  },
  {
    id: 'air_vs_hcell',
    targetBand: 'reference',
    speedMultiplier: 3600,
    configOverrides: {
      topology: 'dual-chamber-hcell',
      fidelity: 'L1',
      anodeMaterialId: 'carbon-cloth',
      cathodeMaterialId: 'mno2',
      cathodeAssemblyPresetId: null,
      catalystLoadingMgPerCm2: 3.0,
      gdlId: 'submerged-aqueous',
      membraneMaterialId: 'nafion-117',
      initialCodKgPerM3: 1.0,
      influentCodKgPerM3: 1.0,
      externalResistanceOhm: 250,
    },
  },
] as const;

export function getExperimentMilestoneDays(durationDays: ExperimentDurationDays): number[] {
  const candidates = [0, 1, 3, 7, 14, 30, 60];
  return candidates.filter((d) => d <= durationDays);
}
