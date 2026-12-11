import { computeGeometryVolumeM3 } from '../simulation/engine.ts';
import type { ReactorTopology, SimulationConfig } from '../simulation/types.ts';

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
  schemaVersion: '0.2.0',
  topology: 'dual-chamber-hcell',
  fidelity: 'L1',
  seed: 42,
  provenance: 'illustrative',

  anodeMaterialId: 'carbon-cloth',
  cathodeMaterialId: 'pt-c',
  surfaceTreatmentId: 'none',
  membraneMaterialId: 'nafion-117',
  microbeId: 'mixed-wastewater-consortium',

  geometry: { ...HCELL_GEOMETRY },

  externalResistanceOhm: 250, // Ω
  anodeVolumeM3: computeGeometryVolumeM3(HCELL_GEOMETRY), // ~500 mL
  electrodeAreaM2: 0.0025, // 25 cm²
  electrodeSpacingM: 0.04, // 4 cm
  electrolyteConductivitySPerM: 0.8, // 8 mS/cm (typical 50 mM PBS / municipal wastewater)
  deriveInternalResistance: true,

  temperatureK: 298.15, // 25 °C
  ph: 7.0,
  flowRateM3PerS: computeGeometryVolumeM3(HCELL_GEOMETRY) / (16 * 3600), // Continuous flow (HRT = 16 h)

  initialCodKgPerM3: 1.0, // 1000 mg/L biodegradable COD
  influentCodKgPerM3: 1.0,
  initialBiomassKgPerM3: 0.24, // active biofilm proxy

  openCircuitVoltageV: 0.76, // V
  internalResistanceOhm: 85, // fallback when deriveInternalResistance = false

  maxUptakeRatePerS: 1.6e-5, // ~1.38 d⁻¹ max specific COD uptake (electrogenic biofilm scale)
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

  geometry: { ...AIR_CATHODE_GEOMETRY },
  anodeVolumeM3: computeGeometryVolumeM3(AIR_CATHODE_GEOMETRY), // ~309 mL
  flowRateM3PerS: computeGeometryVolumeM3(AIR_CATHODE_GEOMETRY) / (16 * 3600), // Continuous flow (HRT = 16 h)
  electrodeAreaM2: 0.0025, // 25 cm²
  electrodeSpacingM: 0.02, // 2 cm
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

export interface ExploreScenario {
  id: 'startup' | 'peak_power' | 'depletion' | 'air_vs_hcell';
  speedMultiplier: number;
  configOverrides: Partial<SimulationConfig>;
}

export const EXPLORE_SCENARIOS: readonly ExploreScenario[] = [
  {
    id: 'startup',
    speedMultiplier: 43200, // 30 days in ~60 s
    configOverrides: {
      fidelity: 'L1',
      initialBiomassKgPerM3: 0.05,
      initialCodKgPerM3: 1.2,
      externalResistanceOhm: 220,
      flowRateM3PerS: 0,
    },
  },
  {
    id: 'peak_power',
    speedMultiplier: 3600,
    configOverrides: {
      topology: 'air-cathode-mfc',
      fidelity: 'L1',
      anodeMaterialId: 'graphite-brush',
      cathodeMaterialId: 'pt-c',
      surfaceTreatmentId: 'heat-450',
      initialBiomassKgPerM3: 0.42,
      initialCodKgPerM3: 1.5,
      externalResistanceOhm: 100,
      electrodeSpacingM: 0.018,
      flowRateM3PerS: 0,
    },
  },
  {
    id: 'depletion',
    speedMultiplier: 43200,
    configOverrides: {
      fidelity: 'L1',
      initialBiomassKgPerM3: 0.45,
      initialCodKgPerM3: 0.65,
      externalResistanceOhm: 180,
      flowRateM3PerS: 0,
    },
  },
  {
    id: 'air_vs_hcell',
    speedMultiplier: 3600,
    configOverrides: {
      topology: 'dual-chamber-hcell',
      fidelity: 'L1',
      anodeMaterialId: 'carbon-cloth',
      cathodeMaterialId: 'mno2',
      membraneMaterialId: 'nafion-117',
      initialBiomassKgPerM3: 0.25,
      initialCodKgPerM3: 1.0,
      externalResistanceOhm: 250,
      flowRateM3PerS: 0,
    },
  },
] as const;

export interface TimelinePhase {
  id: 'inoculation' | 'nucleation' | 'maturation' | 'steady' | 'depletion';
  targetDay: number;
}

export const TIMELINE_PHASES: readonly TimelinePhase[] = [
  { id: 'inoculation', targetDay: 0 },
  { id: 'nucleation', targetDay: 3 },
  { id: 'maturation', targetDay: 10 },
  { id: 'steady', targetDay: 20 },
  { id: 'depletion', targetDay: 30 },
] as const;
