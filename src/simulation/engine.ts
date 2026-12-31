import {
  cloneCustomCathodeProfile,
  cloneCustomMembraneProfile,
  isCustomCathodeId,
  isCustomMembraneId,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../data/catalogs/customComponents.ts';
import {
  cloneCustomAnodeProfile,
  isCustomAnodeId,
  validateCustomAnodeProfile,
} from '../data/catalogs/customMaterials.ts';
import {
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  getSurfaceTreatment,
  hasBuiltInAnodeMaterial,
  hasCathodeAssemblyPreset,
  hasCathodeMaterial,
  hasGdl,
  hasMembraneMaterial,
  hasSurfaceTreatment,
  isAnodeSurfaceTreatment,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
  resolveCathodeMaterial,
  resolveMembraneMaterial,
  type ResolvedAnodeMaterial,
  validateCustomAnodeResolverContract,
} from '../data/catalogs/materials.ts';
import { getMicrobe, hasMicrobe } from '../data/catalogs/microbes.ts';
import {
  type CathodeResearchOverridePath,
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
  type ManifestCatalogProvenance,
  RESEARCH_OVERRIDE_SPECS as CATHODE_RESEARCH_OVERRIDE_SPECS,
  type ResearchOverridePath,
  type ResearchOverrideSpec,
  resolveCanonicalOverridePath,
  stripScopedResearchOverrides,
  validateExperimentParameterOverride,
  type ValueProvenanceStatus,
} from '../data/catalogs/provenance.ts';
import {
  agAgClPotentialVsSheV,
  type AnodeRedoxCoupleId,
  anodeEquilibriumPotentialSheV,
  GasLiquidTransport,
  getSubstrateThermodynamics,
  Kinetics,
  PHYSICAL_CONSTANTS,
  sheToAgAgClV,
} from './constants.ts';
import {
  ANODE_THICKNESS_MAX_M,
  ANODE_THICKNESS_MIN_M,
  computePorousElectrodeGeometry,
  createL2Workspace,
  DEFAULT_L2_MESH_NODES,
  type L2Workspace,
  type PorousElectrodeGeometry,
  type ResolvedAnodePorousProperties,
  resolveAnodePorousProperties,
  solveL2PorousAnodeOperatingPoint,
} from './l2PorousAnode.ts';
import {
  type AnodeCompressionResolution,
  CHAMBER_DEPTH_MAX_M,
  CHAMBER_DEPTH_MIN_M,
  CHAMBER_DIM_MAX_M,
  CHAMBER_DIM_MIN_M,
  computeAccessibleChamberFaceAreaM2,
  computeGeometryVolumeM3,
  DEFAULT_COMPRESSION_THICKNESS_RATIO,
  DEFAULT_COMPRESSION_TORTUOSITY_MULTIPLIER,
  ELECTRODE_AREA_ORDINARY_MAX_M2,
  ELECTRODE_AREA_ORDINARY_MIN_M2,
  type GeometryFitIssue,
  type GeometryFitIssueCode,
  MIN_COMPRESSED_OPEN_POROSITY,
  MIN_LIQUID_VOLUME_FRACTION,
  MIN_SUPPORTED_LIQUID_GAP_M,
  normalizeOperationalAnodeThicknessState,
  ORDINARY_SPACING_MAX_M,
  ORDINARY_SPACING_MIN_M,
  ORDINARY_SPACING_STEP_M,
  resolveAnodeCompressionPhysics,
  type ResolvedReactorGeometry,
  resolveReactorGeometry,
  type ResolveReactorGeometryOptions,
  SWEEP_SPACING_HARD_MAX_M,
  SWEEP_SPACING_HARD_MIN_M,
} from './geometryResolver.ts';
import type {
  CircuitCounterfactualRelief,
  CircuitOutputs,
  ConfigValidationResult,
  DerivedOhmicBreakdown,
  HistoryPoint,
  InoculumConditionId,
  PolarizationPoint,
  SeparatorConductionMechanism,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
  SnapshotKind,
  SolverStatus,
  SubstrateType,
} from './types.ts';
import {
  ANODE_COLLECTOR_GEOMETRIES,
  ANODE_THICKNESS_STATES,
  ELECTRODE_GAP_CONVENTIONS,
  SUBSTRATE_TYPES,
} from './types.ts';

/** Canonical supported finite external load resistance domain [Ω] for UI, sweeps, and adaptive polarization search (#62). */
export const EXTERNAL_LOAD_MIN_OHM = 1;
export const EXTERNAL_LOAD_MAX_OHM = 1_000_000;
export const EXTERNAL_LOAD_STANDARD_PRESETS_OHM: readonly number[] = [
  1, 5, 10, 25, 50, 100, 150, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000,
  500000, 1000000,
] as const;

export {
  ANODE_THICKNESS_MAX_M,
  ANODE_THICKNESS_MIN_M,
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  CHAMBER_DEPTH_MAX_M,
  CHAMBER_DEPTH_MIN_M,
  CHAMBER_DIM_MAX_M,
  CHAMBER_DIM_MIN_M,
  computeAccessibleChamberFaceAreaM2,
  computeGeometryVolumeM3,
  computePorousElectrodeGeometry,
  DEFAULT_COMPRESSION_THICKNESS_RATIO,
  DEFAULT_COMPRESSION_TORTUOSITY_MULTIPLIER,
  DEFAULT_L2_MESH_NODES,
  ELECTRODE_AREA_ORDINARY_MAX_M2,
  ELECTRODE_AREA_ORDINARY_MIN_M2,
  MIN_COMPRESSED_OPEN_POROSITY,
  MIN_LIQUID_VOLUME_FRACTION,
  MIN_SUPPORTED_LIQUID_GAP_M,
  normalizeOperationalAnodeThicknessState,
  ORDINARY_SPACING_MAX_M,
  ORDINARY_SPACING_MIN_M,
  ORDINARY_SPACING_STEP_M,
  resolveAnodeCompressionPhysics,
  resolveAnodeMaterial,
  resolveAnodePorousProperties,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
  resolveCanonicalOverridePath,
  resolveReactorGeometry,
  stripScopedResearchOverrides,
  SWEEP_SPACING_HARD_MAX_M,
  SWEEP_SPACING_HARD_MIN_M,
  type AnodeCompressionResolution,
  type CathodeResearchOverridePath,
  type GeometryFitIssue,
  type GeometryFitIssueCode,
  type PorousElectrodeGeometry,
  type ResearchOverridePath,
  type ResearchOverrideSpec,
  type ResolvedAnodePorousProperties,
  type ResolvedReactorGeometry,
  type ResolveReactorGeometryOptions,
};

const MAX_SUBSTEP_S = 300; // 5-minute canonical max RK4 substep (O(h^4) + C^0 kink split -> < 1e-6 speed invariance)
const L2_MAX_SUBSTEP_S = 1800; // 30-minute CFL-safe conservative RK2 substep for L2 1D FVM dynamic runs
const MAX_CFL_DILUTION_STEP = 0.25; // Ensures Q/V * h <= 0.25 (zero washout overshoot or mass violation)
const TRANSPORT_PLATEAU_FRACTION = 0.999; // 99.9% of j_lim,O2 marks the O2 mass-transport ceiling
const CHENG_2006_REF_GAP_M = 0.04; // 4 cm reference chamber length of Cheng, Liu & Logan (2006) whole-chamber k_O2 measurements
const BULK_O2_DISPERSION_M2_PER_S = 4.0e-6; // Mild natural-convection bulk O2 dispersion adjusting whole-chamber k_O2 around d_ref = 4 cm
const FALLBACK_ROLLED_GDL_KO2_M_PER_S = 1.8e-5; // Illustrative fallback when GDL measured k_O2 is unknown
const BIOFILM_REF_MAX_KG_PER_M2 = 4.0e-3; // 100 µm reference full-coverage biofilm scale at ρ_bio = 40 kg COD/m³
const BASE_AEROBIC_HETEROTROPH_QMAX_PER_S = 1.4e-4; // Illustrative aerobic O2-scavenging uptake (~12 d⁻¹; ASM1 Henze et al. 2000 scale)
const ANODE_CHAMBER_O2_SINK_M_PER_S = 2.75e-4; // Reduced-order L1 anode-chamber O2 dispersion/outgassing sink scale (scaled by V^(2/3), independent of cathodeArea; ~1.26e-6 m³/s at 309 mL)
const SUBSTRATE_NON_EET_MULTIPLIER: Readonly<Record<SubstrateType, number>> = {
  acetate: 0.65,
  lactate: 1.3,
  glucose: 4.5,
  wastewater: 2.0,
};

export interface HalfCellThermodynamics {
  readonly anodeEquilibriumPotentialSheV: number;
  readonly cathodeEquilibriumPotentialSheV: number;
  readonly anodeEquilibriumPotentialAgAgClV: number;
  readonly cathodeEquilibriumPotentialAgAgClV: number;
  readonly referenceElectrodeAgAgClSheV: number;
  readonly thermodynamicEmfV: number;
  readonly effectiveAnolytePh: number;
  readonly effectiveCatholytePh: number;
  readonly nernstSlopeVPerPh: number;
  readonly substrateDepletedFloorActive: boolean;
}

/**
 * Resolves effective imposed anolyte and catholyte pH according to reactor topology:
 * - Single-chamber Air-Cathode shares one bulk electrolyte: pH_a = pH_c = config.ph.
 * - Dual-chamber H-Cell permits independent imposed catholyte pH_c = config.catholytePh.
 */
export function resolveEffectiveChamberPh(config: SimulationConfig): {
  readonly anolytePh: number;
  readonly catholytePh: number;
} {
  const anolytePh = config.ph;
  const catholytePh =
    config.topology === 'dual-chamber-hcell' && Number.isFinite(config.catholytePh)
      ? config.catholytePh
      : anolytePh;
  return { anolytePh, catholytePh };
}

/**
 * Computes effective operating electrolyte ionic conductivity σ(T) [S/m]:
 * - 'reference_25C': Arrhenius/Walden scaling with E_a,σ = 15,000 J/mol (+2.03%/K at 25 °C).
 * - 'measured_at_operating_T' (or L0): uses input conductivity directly with zero double-scaling.
 */
export function computeEffectiveElectrolyteConductivitySPerM(config: SimulationConfig): number {
  const base = Math.max(0.05, config.electrolyteConductivitySPerM);
  const basis = config.conductivityBasis ?? 'reference_25C';
  if (config.fidelity === 'L0' || basis === 'measured_at_operating_T') {
    return base;
  }
  return (
    base *
    Kinetics.arrheniusFactor(
      config.temperatureK,
      PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL,
      PHYSICAL_CONSTANTS.STANDARD_TEMP_K
    )
  );
}

export interface AnodeElectrodeCouple {
  /** Redox couple whose Nernst potential sets E_an,eq at the anode. */
  readonly couple: AnodeRedoxCoupleId;
  /** True when the feed reaches the anode-respiring biofilm only via fermentation products. */
  readonly fermentationMediated: boolean;
  /** True when anaerobic lactate oxidation halts at acetate (4e⁻, 1/3 COD oxidized, 2/3 accumulated acetate; #27). */
  readonly incompleteLactateToAcetate: boolean;
  /** Donor COD consumed per unit electrogenic COD oxidized (3 for 4e⁻ incomplete lactate -> acetate; 1 otherwise). */
  readonly donorCodPerEetCod: number;
}

/**
 * Electron-donor couple that the anode-respiring biofilm actually oxidizes.
 *
 * - Glucose: typical ARB (mixed consortia, fermenters) ferment glucose to acetate before EET, so the
 *   anode follows the acetate couple unless `directGlucoseOxidation` is documented (Rhodoferax T118).
 * - Lactate with incomplete lactate oxidizers (Shewanella oneidensis MR-1, S. putrefaciens,
 *   Shewanella sp. MR-4, Desulfovibrio vulgaris): anaerobic EET proceeds via the 4e⁻ incomplete
 *   lactate -> acetate + HCO₃⁻ couple (1/3 of lactate COD oxidizable anaerobically; 2/3 accumulates
 *   as soluble acetate; Thauer et al. 1977; Lanthier et al. 2008; Watson & Logan 2010; Pinchuk et al. 2011).
 */
export function resolveAnodeElectrodeCouple(config: SimulationConfig): AnodeElectrodeCouple {
  const microbe = getMicrobe(config.microbeId);
  if (config.substrateType === 'glucose') {
    return microbe.directGlucoseOxidation
      ? {
          couple: 'glucose',
          fermentationMediated: false,
          incompleteLactateToAcetate: false,
          donorCodPerEetCod: 1,
        }
      : {
          couple: 'acetate',
          fermentationMediated: true,
          incompleteLactateToAcetate: false,
          donorCodPerEetCod: 1,
        };
  }
  if (config.substrateType === 'lactate' && microbe.incompleteLactateToAcetate) {
    return {
      couple: 'lactate_to_acetate_4e',
      fermentationMediated: false,
      incompleteLactateToAcetate: true,
      donorCodPerEetCod: 3,
    };
  }
  return {
    couple: config.substrateType,
    fermentationMediated: false,
    incompleteLactateToAcetate: false,
    donorCodPerEetCod: 1,
  };
}

/**
 * Computes explicit half-cell Nernst equilibrium potentials vs SHE and sat. KCl Ag/AgCl:
 * - Anode (shared canonical speciated Nernst couple; Logan et al. 2006 / Thauer et al. 1977)
 * - Cathode (4e- ORR, humid-air pO2, pH_c):
 *     O2 + 4 H+ + 4 e- <-> 2 H2O, E_cat,eq(25 °C, pH 7, air) ≈ +0.805 V vs SHE
 * - Unclamped smooth substrate activity ln(max(S, 1e-6) / S_ref) with S_ref = 1.0 kg/m³.
 */
export function computeHalfCellThermodynamics(params: {
  temperatureK: number;
  anolytePh: number;
  catholytePh: number;
  codKgPerM3: number;
  pO2Pa: number;
  substrateType?: AnodeRedoxCoupleId;
  productAcetateCodKgPerM3?: number;
}): HalfCellThermodynamics {
  const {
    temperatureK,
    anolytePh,
    catholytePh,
    codKgPerM3,
    pO2Pa,
    substrateType = 'acetate',
    productAcetateCodKgPerM3 = 0,
  } = params;
  const nernstSlopeVPerPh =
    (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) / PHYSICAL_CONSTANTS.FARADAY;
  const dT = temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K;

  // Cathode 4e- ORR vs SHE
  const e0Cat = PHYSICAL_CONSTANTS.E0_ORR_SHE_25C_V + PHYSICAL_CONSTANTS.D_E0_ORR_DT_V_PER_K * dT;
  const pO2Atm = Math.max(1e-6, pO2Pa / PHYSICAL_CONSTANTS.STANDARD_ATM_PA);
  const cathodeEquilibriumPotentialSheV =
    e0Cat +
    ((PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) /
      (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(pO2Atm) -
    nernstSlopeVPerPh * catholytePh;

  // Shared canonical substrate half-cell Nernst vs SHE (SCI-04 + #27 carbonate/4e⁻ speciation)
  const substrateDepletedFloorActive = codKgPerM3 <= 1e-9;
  const anodeEquilibriumPotentialSheVVal = anodeEquilibriumPotentialSheV(
    substrateType,
    temperatureK,
    anolytePh,
    codKgPerM3,
    productAcetateCodKgPerM3
  );

  const referenceElectrodeAgAgClSheV = agAgClPotentialVsSheV(temperatureK);
  const anodeEquilibriumPotentialAgAgClV = sheToAgAgClV(
    anodeEquilibriumPotentialSheVVal,
    temperatureK
  );
  const cathodeEquilibriumPotentialAgAgClV = sheToAgAgClV(
    cathodeEquilibriumPotentialSheV,
    temperatureK
  );
  const thermodynamicEmfV = Math.max(
    0,
    cathodeEquilibriumPotentialSheV - anodeEquilibriumPotentialSheVVal
  );

  return {
    anodeEquilibriumPotentialSheV: anodeEquilibriumPotentialSheVVal,
    cathodeEquilibriumPotentialSheV,
    anodeEquilibriumPotentialAgAgClV,
    cathodeEquilibriumPotentialAgAgClV,
    referenceElectrodeAgAgClSheV,
    thermodynamicEmfV,
    effectiveAnolytePh: anolytePh,
    effectiveCatholytePh: catholytePh,
    nernstSlopeVPerPh,
    substrateDepletedFloorActive,
  };
}

export type ActiveOverrideProvenanceStatus = Exclude<ValueProvenanceStatus, 'unknown'>;

export interface ResolvedResearchOverrides {
  readonly cathodeTransferCoefficientAlpha?: number;
  readonly gdlPorosity?: number;
  readonly gdlWaterSaturation?: number;
  readonly gdlCatalystLiquidFilmM?: number;
  readonly gdlContactAsrOhmM2?: number;
  readonly cathodeContactResistanceOhm?: number;
  readonly gdlThicknessM?: number;
  readonly gdlTortuosity?: number;
  readonly membraneAreaSpecificResistanceOhmM2?: number;
  readonly microbeActivityMultiplier?: number;
  readonly cathodeExchangeCurrentDensityApm2?: number;
  readonly cathodeLimitingCurrentDensityApm2?: number;
  readonly anodeExchangeCurrentDensityApm2?: number;
  readonly anodePorosity?: number;
  readonly anodePorosityStatus?: ActiveOverrideProvenanceStatus;
  readonly anodeTortuosity?: number;
  readonly anodeTortuosityStatus?: ActiveOverrideProvenanceStatus;
  readonly anodeVolumetricAreaM2PerM3?: number;
  readonly anodeVolumetricAreaStatus?: ActiveOverrideProvenanceStatus;
  readonly anodeEffectiveConductivitySPerM?: number;
  readonly anodeEffectiveConductivityStatus?: ActiveOverrideProvenanceStatus;
  readonly anodeSubstrateDiffusivityM2PerS?: number;
  readonly anodeSubstrateDiffusivityStatus?: ActiveOverrideProvenanceStatus;
  readonly statuses?: Readonly<Partial<Record<ResearchOverridePath, ActiveOverrideProvenanceStatus>>>;
}

const EMPTY_RESEARCH_OVERRIDES: ResolvedResearchOverrides = Object.freeze({});

function normalizeOverrideStatus(status: unknown): ActiveOverrideProvenanceStatus {
  if (
    status === 'measured' ||
    status === 'literature_range' ||
    status === 'fitted' ||
    status === 'illustrative'
  ) {
    return status;
  }
  return 'illustrative';
}

export function resolveResearchOverrides(
  overrides?: readonly ExperimentParameterOverride[]
): ResolvedResearchOverrides {
  if (!Array.isArray(overrides) || overrides.length === 0) return EMPTY_RESEARCH_OVERRIDES;
  const statuses: Partial<Record<ResearchOverridePath, ActiveOverrideProvenanceStatus>> = {};
  const resolved: {
    cathodeTransferCoefficientAlpha?: number;
    gdlPorosity?: number;
    gdlWaterSaturation?: number;
    gdlCatalystLiquidFilmM?: number;
    gdlContactAsrOhmM2?: number;
    cathodeContactResistanceOhm?: number;
    gdlThicknessM?: number;
    gdlTortuosity?: number;
    membraneAreaSpecificResistanceOhmM2?: number;
    microbeActivityMultiplier?: number;
    cathodeExchangeCurrentDensityApm2?: number;
    cathodeLimitingCurrentDensityApm2?: number;
    anodeExchangeCurrentDensityApm2?: number;
    anodePorosity?: number;
    anodePorosityStatus?: ActiveOverrideProvenanceStatus;
    anodeTortuosity?: number;
    anodeTortuosityStatus?: ActiveOverrideProvenanceStatus;
    anodeVolumetricAreaM2PerM3?: number;
    anodeVolumetricAreaStatus?: ActiveOverrideProvenanceStatus;
    anodeEffectiveConductivitySPerM?: number;
    anodeEffectiveConductivityStatus?: ActiveOverrideProvenanceStatus;
    anodeSubstrateDiffusivityM2PerS?: number;
    anodeSubstrateDiffusivityStatus?: ActiveOverrideProvenanceStatus;
    statuses?: Readonly<Partial<Record<ResearchOverridePath, ActiveOverrideProvenanceStatus>>>;
  } = { statuses };

  for (const ov of overrides) {
    if (!ov || typeof ov !== 'object' || !Number.isFinite(ov.overrideValue)) continue;
    const canonical = resolveCanonicalOverridePath(ov.parameterPath);
    if (!canonical) continue;
    const status = normalizeOverrideStatus(ov.status);
    statuses[canonical] = status;
    switch (canonical) {
      case 'cathode.transferCoefficientAlpha':
        resolved.cathodeTransferCoefficientAlpha = ov.overrideValue;
        break;
      case 'gdl.porosity':
        resolved.gdlPorosity = ov.overrideValue;
        break;
      case 'gdl.waterSaturation':
        resolved.gdlWaterSaturation = ov.overrideValue;
        break;
      case 'gdl.catalystLiquidFilmM':
        resolved.gdlCatalystLiquidFilmM = ov.overrideValue;
        break;
      case 'gdl.contactAsrOhmM2':
        resolved.gdlContactAsrOhmM2 = ov.overrideValue;
        break;
      case 'cathode.contactResistanceOhm':
        resolved.cathodeContactResistanceOhm = ov.overrideValue;
        break;
      case 'gdl.thicknessM':
        resolved.gdlThicknessM = ov.overrideValue;
        break;
      case 'gdl.tortuosity':
        resolved.gdlTortuosity = ov.overrideValue;
        break;
      case 'membrane.areaSpecificResistanceOhmM2':
        resolved.membraneAreaSpecificResistanceOhmM2 = ov.overrideValue;
        break;
      case 'microbe.activityMultiplier':
        resolved.microbeActivityMultiplier = ov.overrideValue;
        break;
      case 'cathode.exchangeCurrentDensityApm2':
        resolved.cathodeExchangeCurrentDensityApm2 = ov.overrideValue;
        break;
      case 'cathode.limitingCurrentDensityApm2':
        resolved.cathodeLimitingCurrentDensityApm2 = ov.overrideValue;
        break;
      case 'anode.exchangeCurrentDensityApm2':
        resolved.anodeExchangeCurrentDensityApm2 = ov.overrideValue;
        break;
      case 'anode.porosity':
        resolved.anodePorosity = ov.overrideValue;
        resolved.anodePorosityStatus = status;
        break;
      case 'anode.tortuosity':
        resolved.anodeTortuosity = ov.overrideValue;
        resolved.anodeTortuosityStatus = status;
        break;
      case 'anode.volumetricAreaM2PerM3':
        resolved.anodeVolumetricAreaM2PerM3 = ov.overrideValue;
        resolved.anodeVolumetricAreaStatus = status;
        break;
      case 'anode.effectiveConductivitySPerM':
        resolved.anodeEffectiveConductivitySPerM = ov.overrideValue;
        resolved.anodeEffectiveConductivityStatus = status;
        break;
      case 'anode.substrateDiffusivityM2PerS':
        resolved.anodeSubstrateDiffusivityM2PerS = ov.overrideValue;
        resolved.anodeSubstrateDiffusivityStatus = status;
        break;
      default:
        break;
    }
  }
  return resolved;
}

export interface ResolvedElectrodeAreas {
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
}

/**
 * Resolves independent anode & cathode projected areas [m²], with backward-compatible
 * fallback to legacy `electrodeAreaM2` when loading older configs.
 */
export function resolveElectrodeAreas(config: SimulationConfig): ResolvedElectrodeAreas {
  const anodeAreaM2 = Number.isFinite(config.anodeAreaM2)
    ? config.anodeAreaM2
    : (config.electrodeAreaM2 ?? 0.0025);
  const cathodeAreaM2 = Number.isFinite(config.cathodeAreaM2)
    ? config.cathodeAreaM2
    : (config.electrodeAreaM2 ?? anodeAreaM2);
  return { anodeAreaM2, cathodeAreaM2 };
}

export interface CathodeO2TransportDiagnostics {
  readonly pO2Pa: number;
  readonly cGasMolPerM3: number;
  readonly henryHcc: number;
  readonly cSatLiqMolPerM3: number;
  readonly dO2AirM2PerS: number;
  readonly dO2WaterM2PerS: number;
  readonly dEffGasM2PerS: number;
  readonly kGasMPerS: number;
  readonly rGasLiqEqSPerM: number;
  readonly rLiqFilmSPerM: number;
  readonly kOrrMPerS: number;
  readonly jLimO2Apm2: number;
  /** O₂ crossover conductance normalized to the projected cathode area A_c [m/s]. */
  readonly kCrossoverMPerS: number;
  readonly effectiveThicknessM: number;
  readonly effectivePorosity: number | null;
  readonly effectiveTortuosity: number | null;
  readonly effectiveWaterSaturation: number;
  readonly effectiveCatalystLiquidFilmM: number;
}

/**
 * Computes exact SI two-film gas/liquid GDL oxygen transport (Air-Cathode) or submerged
 * aqueous boundary-layer O2 transport (Dual-Chamber H-Cell), plus decoupled crossover conductance.
 */
function computeCathodeO2TransportInternal(
  config: SimulationConfig,
  overrides: ResolvedResearchOverrides,
  porousGeom: PorousElectrodeGeometry,
  areas: { readonly anodeAreaM2: number; readonly cathodeAreaM2: number },
  separator: ResolvedMembraneSeparator
): CathodeO2TransportDiagnostics {
  const tempK = config.temperatureK;
  const yO2 = config.airSideOxygenMoleFraction ?? PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION;
  const rh = config.airSideRelativeHumidity ?? 0.5;
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);
  const effectiveGapM = porousGeom.effectiveSurfaceGapM;

  const pO2Pa = GasLiquidTransport.humidAirO2PartialPressurePa(tempK, yO2, rh);
  const cGasMolPerM3 = pO2Pa / (PHYSICAL_CONSTANTS.GAS_CONSTANT * tempK);
  const henryHcc = GasLiquidTransport.henryDimensionlessO2(tempK);
  const cSatLiqMolPerM3 = henryHcc * cGasMolPerM3;
  const dO2AirM2PerS = GasLiquidTransport.dO2AirM2PerS(tempK);
  const dO2WaterM2PerS = GasLiquidTransport.dO2WaterM2PerS(tempK);

  const deltaClM = Math.max(
    1e-7,
    overrides.gdlCatalystLiquidFilmM ?? gdl.catalystLiquidFilmM.value ?? 6.0e-6
  );

  if (config.topology === 'dual-chamber-hcell' || gdl.architecture === 'submerged-aqueous') {
    const deltaBlM = Math.max(
      1e-6,
      overrides.gdlCatalystLiquidFilmM ?? gdl.catalystLiquidFilmM.value ?? 6.0e-5
    );
    const derivedKOrrMPerS = dO2WaterM2PerS / deltaBlM;
    const derivedJLimO2Apm2 =
      PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 *
      PHYSICAL_CONSTANTS.FARADAY *
      derivedKOrrMPerS *
      cSatLiqMolPerM3;
    const jLimO2Apm2 = overrides.cathodeLimitingCurrentDensityApm2 ?? derivedJLimO2Apm2;
    const kOrrMPerS =
      overrides.cathodeLimitingCurrentDensityApm2 !== undefined
        ? jLimO2Apm2 /
          Math.max(
            1e-12,
            PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY * cSatLiqMolPerM3
          )
        : derivedKOrrMPerS;

    // kCrossoverMPerS is normalized to the projected cathode area A_c (flux = k·C·A_c downstream);
    // O₂ crosses the H-Cell separator over its own area A_mem, so k_mem is rescaled by A_mem/A_c.
    const cathodeAreaForCross = Math.max(1e-6, areas.cathodeAreaM2);
    const kCrossRaw = !separator.present
      ? 1 / (1 / 3.3e-5 + Math.max(1e-4, effectiveGapM) / BULK_O2_DISPERSION_M2_PER_S)
      : (separator.oxygenTransferMPerS ?? 2.0e-6) * (separator.ionicAreaM2 / cathodeAreaForCross);
    const kCrossoverMPerS = Math.min(kOrrMPerS, Math.max(0, kCrossRaw));

    return {
      pO2Pa,
      cGasMolPerM3,
      henryHcc,
      cSatLiqMolPerM3,
      dO2AirM2PerS,
      dO2WaterM2PerS,
      dEffGasM2PerS: 0,
      kGasMPerS: 0,
      rGasLiqEqSPerM: 0,
      rLiqFilmSPerM: 1 / Math.max(1e-12, kOrrMPerS),
      kOrrMPerS,
      jLimO2Apm2,
      kCrossoverMPerS,
      effectiveThicknessM: gdl.thicknessM.value ?? 0,
      effectivePorosity: gdl.porosity.value,
      effectiveTortuosity: gdl.tortuosity.value,
      effectiveWaterSaturation: gdl.defaultWaterSaturation.value ?? 1.0,
      effectiveCatalystLiquidFilmM: deltaBlM,
    };
  }

  // Air-Cathode: strict two-film series transport (gas-phase GDL pores + wetted catalyst/flooded film)
  const thicknessM = Math.max(5e-5, overrides.gdlThicknessM ?? gdl.thicknessM.value ?? 4.5e-4);
  const porosity = Math.min(0.95, Math.max(0.1, overrides.gdlPorosity ?? gdl.porosity.value ?? 0.6));
  const tortuosity = Math.min(
    10.0,
    Math.max(1.0, overrides.gdlTortuosity ?? gdl.tortuosity.value ?? 2.2)
  );
  const sW = Math.min(
    0.98,
    Math.max(0, overrides.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12)
  );

  const epsOverTau = porosity / tortuosity;
  const dEffGasM2PerS = Math.max(1e-12, dO2AirM2PerS * epsOverTau * Math.pow(1 - sW, 2.5));
  const kGasMPerS = dEffGasM2PerS / thicknessM;
  const rGasLiqEqSPerM = henryHcc / kGasMPerS;

  // Wetted catalyst/ionomer film + flooded GDL liquid pore intrusion (Millington-Quirk effective liquid path)
  const dEffLiqCl = dO2WaterM2PerS * 0.3;
  const dEffLiqFloodedGdl = Math.max(1e-12, dO2WaterM2PerS * epsOverTau);
  const floodedIntrusionM = 0.35 * sW * sW * thicknessM;
  const rLiqFilmSPerM = deltaClM / dEffLiqCl + floodedIntrusionM / dEffLiqFloodedGdl;

  const derivedKOrrMPerS = 1 / (rGasLiqEqSPerM + rLiqFilmSPerM);
  const derivedJLimO2Apm2 =
    PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 *
    PHYSICAL_CONSTANTS.FARADAY *
    derivedKOrrMPerS *
    cSatLiqMolPerM3;
  const jLimO2Apm2 = overrides.cathodeLimitingCurrentDensityApm2 ?? derivedJLimO2Apm2;
  const kOrrMPerS =
    overrides.cathodeLimitingCurrentDensityApm2 !== undefined
      ? jLimO2Apm2 /
        Math.max(
          1e-12,
          PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY * cSatLiqMolPerM3
        )
      : derivedKOrrMPerS;

  // Parasitic O2 crossover into anode chamber (SCI-05):
  // Cheng, Liu & Logan (2006) measured k_O2 across the whole 4 cm chamber (d_ref = 0.04 m),
  // so scale bulk resistance relative to d_ref (avoiding double-counting bulk dispersion at 4 cm!)
  // and add optional hot-pressed PEM/separator O2 resistance in series when membraneMaterialId !== 'membraneless'.
  const kGdlMeasured = gdl.measuredOxygenTransferCoeffMPerS.value ?? FALLBACK_ROLLED_GDL_KO2_M_PER_S;
  const rGdlRef = 1 / Math.max(1e-9, kGdlMeasured);
  const rOpenGapAdjusted = Math.max(
    rGdlRef / 3,
    rGdlRef + (Math.max(1e-4, effectiveGapM) - CHENG_2006_REF_GAP_M) / BULK_O2_DISPERSION_M2_PER_S
  );
  const rMemO2 =
    separator.present && separator.oxygenTransferMPerS !== null
      ? 1 / Math.max(1e-9, separator.oxygenTransferMPerS)
      : 0;
  const kCrossRaw = 1 / (rOpenGapAdjusted + rMemO2);
  // Physical mass-conservation bound: crossover through a flooded GDL cannot exceed k_O2,ORR supply rate
  const kCrossoverMPerS = Math.min(kOrrMPerS, Math.max(0, kCrossRaw));

  return {
    pO2Pa,
    cGasMolPerM3,
    henryHcc,
    cSatLiqMolPerM3,
    dO2AirM2PerS,
    dO2WaterM2PerS,
    dEffGasM2PerS,
    kGasMPerS,
    rGasLiqEqSPerM,
    rLiqFilmSPerM,
    kOrrMPerS,
    jLimO2Apm2,
    kCrossoverMPerS,
    effectiveThicknessM: thicknessM,
    effectivePorosity: porosity,
    effectiveTortuosity: tortuosity,
    effectiveWaterSaturation: sW,
    effectiveCatalystLiquidFilmM: deltaClM,
  };
}

export function computeCathodeO2Transport(config: SimulationConfig): CathodeO2TransportDiagnostics {
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const areas = resolveElectrodeAreas(config);
  const porousGeom = computePorousElectrodeGeometry(config, overrides);
  const separator = resolveMembraneSeparatorInternal(config, overrides, areas);
  return computeCathodeO2TransportInternal(config, overrides, porousGeom, areas, separator);
}

/**
 * Explicitly declared developed-biofilm reference biomass fraction (65% of reference carrying scale = 65 µm).
 * This defines a transparent snapshot reference state — NOT a computed steady state.
 */
export const DEVELOPED_REFERENCE_BIOMASS_FRACTION = 0.65;

/**
 * Documented 4-state biofilm startup initial conditions (SI units):
 * - fresh: dilute suspended inoculum (50 mg/L), thin initial colonizing layer (~2.5 µm), low acclimation (15%);
 *   preserves positive Nernst OCV while loaded current starts supply-limited until biofilm colonizes.
 * - partial: intermediate attached biofilm (~28 µm), 65% acclimation.
 * - mature: developed biofilm (~65 µm, 65% coverage), 100% acclimation — aligns with developed reference.
 */
export interface InoculumStartupProfile {
  readonly suspendedBiomassKgPerM3: number;
  readonly attachedActiveBiofilmKgPerM2: number;
  readonly attachedInactiveBiofilmKgPerM2: number;
  readonly acclimationFraction: number;
}

export const INOCULUM_STARTUP_PROFILES: Readonly<
  Record<InoculumConditionId, InoculumStartupProfile>
> = {
  fresh: {
    suspendedBiomassKgPerM3: 0.05,
    attachedActiveBiofilmKgPerM2: 8.0e-5,
    attachedInactiveBiofilmKgPerM2: 2.0e-5,
    acclimationFraction: 0.15,
  },
  partial: {
    suspendedBiomassKgPerM3: 0.05,
    attachedActiveBiofilmKgPerM2: 8.0e-4,
    attachedInactiveBiofilmKgPerM2: 3.2e-4,
    acclimationFraction: 0.65,
  },
  mature: {
    suspendedBiomassKgPerM3: 0.05,
    attachedActiveBiofilmKgPerM2: 1.85e-3,
    attachedInactiveBiofilmKgPerM2: 7.5e-4,
    acclimationFraction: 1.0,
  },
} as const;

export const DEVELOPED_REFERENCE_ACTIVE_BIOFILM_KG_PER_M2 =
  INOCULUM_STARTUP_PROFILES.mature.attachedActiveBiofilmKgPerM2;

/**
 * Backward-compatible normalized biofilm coverage fractions matching the 4-state startup profiles:
 * - fresh (2.5% = 2.5 µm)
 * - partial (28% = 28 µm)
 * - mature (65% = 65 µm)
 */
export const INOCULUM_BIOMASS_FRACTIONS: Record<InoculumConditionId, number> = {
  fresh:
    (INOCULUM_STARTUP_PROFILES.fresh.attachedActiveBiofilmKgPerM2 +
      INOCULUM_STARTUP_PROFILES.fresh.attachedInactiveBiofilmKgPerM2) /
    BIOFILM_REF_MAX_KG_PER_M2,
  partial:
    (INOCULUM_STARTUP_PROFILES.partial.attachedActiveBiofilmKgPerM2 +
      INOCULUM_STARTUP_PROFILES.partial.attachedInactiveBiofilmKgPerM2) /
    BIOFILM_REF_MAX_KG_PER_M2,
  mature: DEVELOPED_REFERENCE_BIOMASS_FRACTION,
};

/** Physical biofilm thickness δ_b = (X_bio,act + X_bio,inact) / ρ_bio [m] (distinct from electrode thickness L_a). */
export function computeBiofilmThicknessM(
  attachedActiveKgPerM2: number,
  attachedInactiveKgPerM2: number
): number {
  const totalKgPerM2 = Math.max(0, attachedActiveKgPerM2) + Math.max(0, attachedInactiveKgPerM2);
  return totalKgPerM2 / PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3;
}

/** Normalized anode biofilm coverage [0..1] (strictly 0 when abiotic). */
export function computeBiofilmCoverage(
  attachedActiveKgPerM2: number,
  attachedInactiveKgPerM2: number
): number {
  const totalKgPerM2 = Math.max(0, attachedActiveKgPerM2) + Math.max(0, attachedInactiveKgPerM2);
  if (totalKgPerM2 <= 0) return 0;
  return Math.min(1, totalKgPerM2 / BIOFILM_REF_MAX_KG_PER_M2);
}

/** Total equivalent active biomass concentration X_susp + X_bio,act*(A_a/V) [kg COD/m³]. */
export function computeEquivalentActiveBiomassKgPerM3(
  suspendedKgPerM3: number,
  attachedActiveKgPerM2: number,
  anodeAreaM2: number,
  volumeM3: number
): number {
  return (
    Math.max(0, suspendedKgPerM3) +
    (Math.max(0, attachedActiveKgPerM2) * Math.max(0, anodeAreaM2)) / Math.max(1e-9, volumeM3)
  );
}

/**
 * Deep-clones a SimulationConfig (preserving nested geometry, customAnodeProfile,
 * and researchOverrides immutability).
 */
export function cloneConfig(config: SimulationConfig): SimulationConfig {
  return {
    ...config,
    geometry: { ...config.geometry },
    ...(config.customAnodeProfile !== undefined
      ? {
          customAnodeProfile: config.customAnodeProfile
            ? cloneCustomAnodeProfile(config.customAnodeProfile)
            : null,
        }
      : {}),
    ...(config.customCathodeProfile !== undefined
      ? {
          customCathodeProfile: config.customCathodeProfile
            ? cloneCustomCathodeProfile(config.customCathodeProfile)
            : null,
        }
      : {}),
    ...(config.customMembraneProfile !== undefined
      ? {
          customMembraneProfile: config.customMembraneProfile
            ? cloneCustomMembraneProfile(config.customMembraneProfile)
            : null,
        }
      : {}),
    ...(Array.isArray(config.researchOverrides)
      ? {
          researchOverrides: config.researchOverrides.map((ov) =>
            ov && typeof ov === 'object'
              ? {
                  ...ov,
                  ...(ov.validRange
                    ? { validRange: [ov.validRange[0], ov.validRange[1]] as const }
                    : {}),
                }
              : ov
          ),
        }
      : {}),
  };
}

function resolveAnodeTreatment(surfaceTreatmentId: string) {
  const entry = getSurfaceTreatment(surfaceTreatmentId);
  // Defensive guard: cathode-only treatments must never be applied to the anode
  return entry.scope === 'cathode' ? ANODE_SURFACE_TREATMENTS[0] : entry;
}

/**
 * Builds reproducible catalog provenance metadata for exported JSON manifests
 * (Band 1 reference and Band 2 experiment) without mutating simulation state.
 */
export function buildManifestCatalogProvenance(
  config: SimulationConfig
): ManifestCatalogProvenance {
  const resolvedAnode = resolveAnodeMaterial(config);
  const anode = resolvedAnode.record;
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const cathode = resolveCathodeMaterial(config);
  const membrane = resolveMembraneMaterial(config);
  const microbe = getMicrobe(config.microbeId);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);

  return {
    catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
    anodeMaterial: {
      id: anode.id,
      name: anode.name,
      source: anode.reference,
      license: anode.license,
      ...(resolvedAnode.isCustom && resolvedAnode.customProfile
        ? {
            isCustom: true,
            customRevisionId: resolvedAnode.customProfile.revisionId,
            customRevisionNumber: resolvedAnode.customProfile.revisionNumber,
            customContentHash: resolvedAnode.customProfile.contentHash,
            fallbackReferenceAnodeId: resolvedAnode.customProfile.fallbackReferenceAnodeId,
            ...(resolvedAnode.inheritedParameters.length > 0
              ? {
                  inheritedUnknownParameters: resolvedAnode.inheritedParameters.map((p) => p.key),
                }
              : {}),
          }
        : {}),
      keyStatuses: {
        betSpecificAreaM2PerG: anode.betSpecificAreaM2PerG.status,
        bioAccessibleAreaFactor: anode.bioAccessibleAreaFactor.status,
        volumetricSurfaceAreaM2PerM3: anode.volumetricSurfaceAreaM2PerM3.status,
        porosity: anode.porosity.status,
        bulkSolidConductivitySPerM: anode.bulkSolidConductivitySPerM.status,
        effectivePorousConductivitySPerM: anode.effectivePorousConductivitySPerM.status,
        areaSpecificResistanceOhmM2: anode.areaSpecificResistanceOhmM2.status,
        exchangeCurrentDensityApm2: anode.exchangeCurrentDensityApm2.status,
      },
    },
    surfaceTreatment: {
      id: treatment.id,
      name: treatment.name,
      source: treatment.reference,
      license: treatment.license,
      keyStatuses: {
        accessibleAreaMultiplier: treatment.accessibleAreaMultiplier.status,
        resistanceFactor: treatment.resistanceFactor.status,
        attachmentBiocompatFactor: treatment.attachmentBiocompatFactor.status,
      },
    },
    cathodeCatalyst: {
      id: cathode.id,
      name: cathode.formulationName,
      source: cathode.reference,
      license: cathode.license,
      keyStatuses: {
        referenceLoadingMgPerCm2: cathode.referenceLoadingMgPerCm2.status,
        utilizationHalfLoadingMgPerCm2: cathode.utilizationHalfLoadingMgPerCm2.status,
        ecsaM2PerG: cathode.ecsaM2PerG.status,
        betSpecificAreaM2PerG: cathode.betSpecificAreaM2PerG.status,
        exchangeCurrentDensityApm2: cathode.exchangeCurrentDensityApm2.status,
        transferCoefficientAlpha: cathode.transferCoefficientAlpha.status,
        areaSpecificResistanceOhmM2: cathode.areaSpecificResistanceOhmM2.status,
      },
    },
    gdl: {
      id: gdl.id,
      name: gdl.name,
      source: gdl.reference,
      license: gdl.license,
      keyStatuses: {
        thicknessM: gdl.thicknessM.status,
        porosity: gdl.porosity.status,
        tortuosity: gdl.tortuosity.status,
        defaultWaterSaturation: gdl.defaultWaterSaturation.status,
        catalystLiquidFilmM: gdl.catalystLiquidFilmM.status,
        measuredOxygenTransferCoeffMPerS: gdl.measuredOxygenTransferCoeffMPerS.status,
        contactAsrOhmM2: gdl.contactAsrOhmM2.status,
      },
    },
    cathodeAssemblyPresetId: config.cathodeAssemblyPresetId ?? null,
    membraneMaterial: {
      id: membrane.id,
      name: membrane.name,
      source: membrane.reference,
      license: membrane.license,
      keyStatuses: {
        areaSpecificResistanceOhmM2: membrane.areaSpecificResistanceOhmM2.status,
        oxygenPermeabilityMPerS: membrane.oxygenPermeabilityMPerS.status,
        referenceThicknessM: membrane.thickness.reference.status,
        ...(membrane.thickness.scaling
          ? {
              thicknessIndependentAsrFraction:
                membrane.thickness.scaling.thicknessIndependentAsrFraction.status,
            }
          : {}),
      },
    },
    microbe: {
      id: microbe.id,
      name: microbe.scientificName,
      source: microbe.reference,
      license: microbe.license,
      keyStatuses: {
        temperatureWindowC: microbe.temperatureWindowC.status,
        phWindow: microbe.phWindow.status,
        midpointPotentialSheV: microbe.midpointPotentialSheV.status,
        substrateCompatibility:
          microbe.substrateCompatibilityProvenance[config.substrateType]?.status ?? 'illustrative',
        competingNonEetRatePerS: microbe.competingNonEetRatePerS.status,
        aerobicHeterotrophFraction: microbe.aerobicHeterotrophFraction.status,
        attachmentVelocityMPerS: microbe.attachmentVelocityMPerS.status,
        acclimationLagS: microbe.acclimationLagS.status,
        activityMultiplier: microbe.activityMultiplier.status,
        maxSpecificGrowthRatePerS: microbe.maxSpecificGrowthRatePerS.status,
        halfSaturationCodKgPerM3: microbe.halfSaturationCodKgPerM3.status,
      },
    },
    gdlCatalogueNote: `Active two-film GDL transport record "${gdl.id}" (${gdl.name}); ${gdl.ptfeDiffusionLayers} PTFE diffusion layer(s).`,
  };
}

interface OptionalPorousTransportSpec {
  readonly ionicConductionMode?: 'pore_electrolyte' | string;
  readonly openPorosity?: { readonly value: number | null };
  readonly tortuosity?: { readonly value: number | null };
  readonly referenceElectrolyteConductivitySPerM?: { readonly value: number | null };
}

const DEFAULT_CERAMIC_REFERENCE_CONDUCTIVITY_S_PER_M = 0.8;

export interface ResolvedMembraneSeparator {
  readonly membraneId: string;
  /** True when a physical separator is present (any catalogue entry other than 'membraneless'). */
  readonly present: boolean;
  /** Active ionic conduction physics ('porous_electrolyte' for ceramic pores, 'dense_iem' for Nafion/CMI-7000, 'none' for membraneless). */
  readonly conductionMechanism: SeparatorConductionMechanism;
  /** Reference bulk electrolyte conductivity σ_ref [S/m] for porous-electrolyte ceramic scaling (`null` for dense IEM / membraneless). */
  readonly referenceConductivitySPerM: number | null;
  /** Effective operating electrolyte conductivity σ_eff(T) [S/m] used in porous ceramic scaling (`null` for dense IEM / membraneless). */
  readonly effectiveElectrolyteConductivitySPerM: number | null;
  /** Catalogue reference thickness L_ref [m] (null when not applicable). */
  readonly referenceThicknessM: number | null;
  /** Thickness used by the solver [m] (null when not applicable). */
  readonly effectiveThicknessM: number | null;
  /** True when the user-selected thickness differs from the catalogue reference. */
  readonly thicknessAdjusted: boolean;
  /** Whether the catalogue supports a thickness law for this separator. */
  readonly thicknessAdjustable: boolean;
  /** True when a requested thickness was outside the separator's documented domain and not applied. */
  readonly requestedThicknessIgnored: boolean;
  /** Thickness-independent fraction φ of the reference ASR [1] (0 when no thickness law). */
  readonly thicknessIndependentAsrFraction: number;
  /** Area-specific resistance at the effective thickness and base 25 °C conductivity [Ω·m²]. */
  readonly asr25COhmM2: number;
  /** Area-specific resistance at operating temperature and (for porous ceramics) operating σ_eff(T) [Ω·m²]. */
  readonly asrOperatingOhmM2: number;
  /** Separator area for ionic conduction and O₂ permeation [m²]. */
  readonly ionicAreaM2: number;
  /** Separator ionic resistance [Ω]. */
  readonly resistanceOhm: number;
  /** O₂ mass-transfer coefficient at the effective thickness [m/s] (null when unknown / absent). */
  readonly oxygenTransferMPerS: number | null;
}

/**
 * Single source of truth for separator ionic resistance and O₂ transfer (Issues #23 & #62).
 *
 * 1. Dense Ion-Exchange Membranes (`nafion-117`, `ultrex-cmi7000`, dense custom membranes):
 *      ASR_25(L) = ASR_ref · [φ + (1 − φ) · L / L_ref],
 *      ASR(T, L) = ASR_25(L) / f_mob,mem(T),   R_mem = ASR(T, L) / A_mem.
 *    Independent of bulk electrolyte conductivity.
 * 2. Porous Electrolyte-Filled Ceramic Separators (`ceramic-terracotta` or `porousTransport.ionicConductionMode === 'pore_electrolyte'`):
 *      With explicit porous microstructure (ε, τ) and no ASR override:
 *        ASR(L, σ_eff(T)) = L · τ / (ε · σ_eff(T)),   R_mem = L · τ / (ε · σ_eff(T) · A_mem).
 *      With explicit ASR override / uncertainty draw (or reference-electrolyte fallback):
 *        ASR(L, σ_eff(T)) = ASR_ref · [φ + (1 − φ) · L / L_ref] · (σ_ref / σ_eff(T)).
 *    Temperature enters STRICTLY ONCE via σ_eff(T) (respecting `conductivityBasis`: Arrhenius
 *    E_a,σ = 15 kJ/mol for `'reference_25C'`, zero extra T-scaling for `'measured_at_operating_T'`),
 *    NEVER double-counted with polymer membrane mobility f_mob,mem(T)!
 * 3. O₂ transfer: k_O2(L) = k_O2,ref · L_ref / L.
 * 4. Ionic area: Air-Cathode A_mem = A_c; H-Cell A_mem = 0.65 · min(A_a, A_c).
 */
function resolveMembraneSeparatorInternal(
  config: SimulationConfig,
  overrides: ResolvedResearchOverrides,
  areas: { readonly anodeAreaM2: number; readonly cathodeAreaM2: number },
  asrReferenceOverrideOhmM2?: number
): ResolvedMembraneSeparator {
  const membrane = resolveMembraneMaterial(config);
  const present = membrane.id !== 'membraneless';
  const scaling = membrane.thickness.scaling;
  const referenceThicknessM = membrane.thickness.reference.value;
  const requested = config.membraneThicknessM;
  const thicknessAdjustable = present && scaling !== null && referenceThicknessM !== null;
  const hasRequest = typeof requested === 'number' && Number.isFinite(requested);
  // validateConfig rejects out-of-domain requests; direct solver calls never extrapolate silently:
  // the reference thickness is used and the rejection is reported in `requestedThicknessIgnored`.
  const requestInDomain =
    thicknessAdjustable &&
    hasRequest &&
    requested >= scaling.adjustableRangeM[0] - 1e-12 &&
    requested <= scaling.adjustableRangeM[1] + 1e-12;
  const effectiveThicknessM = requestInDomain ? requested : referenceThicknessM;
  const thicknessRatio =
    thicknessAdjustable && effectiveThicknessM !== null && referenceThicknessM !== null
      ? effectiveThicknessM / referenceThicknessM
      : 1;
  const phi = thicknessAdjustable
    ? Math.min(1, Math.max(0, scaling.thicknessIndependentAsrFraction.value ?? 0))
    : 0;

  const porousSpec = (membrane as { readonly porousTransport?: OptionalPorousTransportSpec })
    .porousTransport;
  const isPorousElectrolyte =
    present &&
    (porousSpec?.ionicConductionMode === 'pore_electrolyte' ||
      membrane.id === 'ceramic-terracotta');
  const conductionMechanism: SeparatorConductionMechanism = !present
    ? 'none'
    : isPorousElectrolyte
      ? 'porous_electrolyte'
      : 'dense_iem';

  const hasExplicitAsrOverride =
    asrReferenceOverrideOhmM2 !== undefined ||
    overrides.membraneAreaSpecificResistanceOhmM2 !== undefined;
  const asrRef =
    asrReferenceOverrideOhmM2 ??
    overrides.membraneAreaSpecificResistanceOhmM2 ??
    membrane.areaSpecificResistanceOhmM2.value ??
    0;

  let asr25COhmM2 = 0;
  let asrOperatingOhmM2 = 0;
  let referenceConductivitySPerM: number | null = null;
  let effectiveElectrolyteConductivitySPerM: number | null = null;

  if (present && isPorousElectrolyte) {
    const sigmaRef = Math.max(
      0.05,
      porousSpec?.referenceElectrolyteConductivitySPerM?.value ??
        DEFAULT_CERAMIC_REFERENCE_CONDUCTIVITY_S_PER_M
    );
    const sigmaBase = Math.max(0.05, config.electrolyteConductivitySPerM);
    const sigmaEff = Math.max(0.05, computeEffectiveElectrolyteConductivitySPerM(config));
    referenceConductivitySPerM = sigmaRef;
    effectiveElectrolyteConductivitySPerM = sigmaEff;

    const eps = porousSpec?.openPorosity?.value ?? null;
    const tau = porousSpec?.tortuosity?.value ?? null;
    if (
      !hasExplicitAsrOverride &&
      eps !== null &&
      tau !== null &&
      eps > 0 &&
      tau >= 1 &&
      effectiveThicknessM !== null &&
      effectiveThicknessM > 0
    ) {
      // Exact porous-medium Archie/MacMullin relation: ASR = L * τ / (ε * σ_eff(T))
      asr25COhmM2 = (effectiveThicknessM * tau) / (eps * sigmaBase);
      asrOperatingOhmM2 = (effectiveThicknessM * tau) / (eps * sigmaEff);
    } else {
      // Reference-electrolyte scaling preserving uncertainty/Research Mode ASR overrides & pre-merge compatibility
      const asrAtRefSigma = asrRef * (phi + (1 - phi) * thicknessRatio);
      asr25COhmM2 = asrAtRefSigma * (sigmaRef / sigmaBase);
      asrOperatingOhmM2 = asrAtRefSigma * (sigmaRef / sigmaEff);
    }
  } else if (present) {
    asr25COhmM2 = asrRef * (phi + (1 - phi) * thicknessRatio);
    const mobility = Kinetics.arrheniusFactor(
      config.temperatureK,
      PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL,
      PHYSICAL_CONSTANTS.STANDARD_TEMP_K
    );
    asrOperatingOhmM2 = asr25COhmM2 / Math.max(0.1, mobility);
  }

  const anodeArea = Math.max(1e-6, areas.anodeAreaM2);
  const cathodeArea = Math.max(1e-6, areas.cathodeAreaM2);
  const ionicAreaM2 =
    config.topology === 'dual-chamber-hcell' ? 0.65 * Math.min(anodeArea, cathodeArea) : cathodeArea;
  const resistanceOhm = present ? asrOperatingOhmM2 / ionicAreaM2 : 0;

  const kRef = membrane.oxygenPermeabilityMPerS.value;
  const oxygenTransferMPerS =
    present && kRef !== null ? kRef / Math.max(1e-6, thicknessRatio) : null;

  return {
    membraneId: membrane.id,
    present,
    conductionMechanism,
    referenceConductivitySPerM,
    effectiveElectrolyteConductivitySPerM,
    referenceThicknessM: present ? referenceThicknessM : null,
    effectiveThicknessM: present ? effectiveThicknessM : null,
    thicknessAdjusted: thicknessAdjustable && Math.abs(thicknessRatio - 1) > 1e-12,
    thicknessAdjustable,
    requestedThicknessIgnored: hasRequest && !requestInDomain,
    thicknessIndependentAsrFraction: phi,
    asr25COhmM2,
    asrOperatingOhmM2,
    ionicAreaM2,
    resistanceOhm,
    oxygenTransferMPerS,
  };
}

export function resolveMembraneSeparator(
  config: SimulationConfig,
  options: { readonly asrReferenceOverrideOhmM2?: number } = {}
): ResolvedMembraneSeparator {
  return resolveMembraneSeparatorInternal(
    config,
    resolveResearchOverrides(config.researchOverrides),
    resolveElectrodeAreas(config),
    options.asrReferenceOverrideOhmM2
  );
}

function computeOhmicBreakdownInternal(
  config: SimulationConfig,
  overrides: ResolvedResearchOverrides,
  resolvedAnode: ResolvedAnodeMaterial,
  porousGeom: PorousElectrodeGeometry,
  areas: { readonly anodeAreaM2: number; readonly cathodeAreaM2: number },
  conductivity: number,
  separator: ResolvedMembraneSeparator
): DerivedOhmicBreakdown {
  if (config.fidelity === 'L0' || !config.deriveInternalResistance) {
    return {
      electrolyteOhm: config.internalResistanceOhm,
      membraneOhm: 0,
      electrodesOhm: 0,
      contactsOhm: 0,
      totalOhmicOhm: config.internalResistanceOhm,
    };
  }

  const anode = resolvedAnode.record;
  const cathode = resolveCathodeMaterial(config);
  const bareCarbon = getCathodeMaterial('plain-carbon');
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);

  const anodeArea = Math.max(1e-6, areas.anodeAreaM2);
  const cathodeArea = Math.max(1e-6, areas.cathodeAreaM2);
  const effectiveCrossSectionM2 = Math.sqrt(anodeArea * cathodeArea);

  // Dual-chamber H-cell has an electrolyte bridge constriction factor; single-chamber air-cathode has open cross-section.
  const bridgeFactor = config.topology === 'dual-chamber-hcell' ? 2.2 : 1.05;
  const safeGapM = Math.max(1e-6, porousGeom.effectiveSurfaceGapM);
  const electrolyteOhm =
    (bridgeFactor * safeGapM) / (conductivity * effectiveCrossSectionM2);

  // Separator ionic resistance: catalogue ASR at the effective thickness, Arrhenius(T), separator area
  const membraneOhm = separator.resistanceOhm;

  // Electrode substrate + catalyst + GDL projected-area resistance (each normalized to its own projected area)
  const anodeAsrBase = anode.areaSpecificResistanceOhmM2.value ?? 0.0005;
  const treatmentResistanceFactor = Math.max(0.25, treatment.resistanceFactor.value ?? 1.0);
  const anodeAsr = anodeAsrBase * treatmentResistanceFactor;
  const extraCustomContactAsr = resolvedAnode.extraContactAsrOhmM2;

  const refLoading = cathode.referenceLoadingMgPerCm2.value;
  const isZeroLoadingCoated =
    refLoading !== null &&
    refLoading > 0 &&
    config.catalystLoadingMgPerCm2 !== null &&
    config.catalystLoadingMgPerCm2 <= 0;
  const cathodeCatAsr = isZeroLoadingCoated
    ? (bareCarbon.areaSpecificResistanceOhmM2.value ?? 0.0002)
    : (cathode.areaSpecificResistanceOhmM2.value ?? 0.0002);
  const gdlContactAsr = overrides.gdlContactAsrOhmM2 ?? gdl.contactAsrOhmM2.value ?? 1.5e-4;
  // In L2, porous anode solid/pore conduction is resolved explicitly by the 1D FVM (avoid double-counting anode ASR;
  // explicit external custom collector contact ASR still applies cleanly in both L1 and L2).
  const anodeSheetOhm =
    config.fidelity === 'L2'
      ? extraCustomContactAsr / anodeArea
      : (anodeAsr + extraCustomContactAsr) / anodeArea;
  const electrodesOhm = anodeSheetOhm + (cathodeCatAsr + gdlContactAsr) / cathodeArea;

  // Wire, terminal clip, and current-collector junction resistance (overridable in Research Mode)
  const defaultContactsOhm = config.topology === 'dual-chamber-hcell' ? 12 : 8;
  const contactsOhm =
    overrides.cathodeContactResistanceOhm !== undefined
      ? Math.max(0, overrides.cathodeContactResistanceOhm)
      : defaultContactsOhm;

  const totalOhmicOhm = electrolyteOhm + membraneOhm + electrodesOhm + contactsOhm;

  return {
    electrolyteOhm,
    membraneOhm,
    electrodesOhm,
    contactsOhm,
    totalOhmicOhm,
  };
}

/**
 * Derives physical ohmic resistance breakdown [Ω] from topology, geometry,
 * electrolyte conductivity, independent anode/cathode projected areas,
 * electrode materials, GDL contact ASR, surface treatment, membrane, and local overrides.
 */
export function computeOhmicBreakdown(config: SimulationConfig): DerivedOhmicBreakdown {
  if (config.fidelity === 'L0' || !config.deriveInternalResistance) {
    return {
      electrolyteOhm: config.internalResistanceOhm,
      membraneOhm: 0,
      electrodesOhm: 0,
      contactsOhm: 0,
      totalOhmicOhm: config.internalResistanceOhm,
    };
  }
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const resolvedAnode = resolveAnodeMaterial(config);
  const resolvedThickness = resolveAnodeThickness(config, resolvedAnode);
  const porousProps = resolveAnodePorousProperties(
    config,
    overrides,
    resolvedAnode,
    resolvedThickness
  );
  const porousGeom = computePorousElectrodeGeometry(
    config,
    overrides,
    porousProps,
    resolvedThickness
  );
  const areas = resolveElectrodeAreas(config);
  const conductivity = computeEffectiveElectrolyteConductivitySPerM(config);
  const separator = resolveMembraneSeparatorInternal(config, overrides, areas);
  return computeOhmicBreakdownInternal(
    config,
    overrides,
    resolvedAnode,
    porousGeom,
    areas,
    conductivity,
    separator
  );
}

const VALID_TOPOLOGIES = new Set<string>(['air-cathode-mfc', 'dual-chamber-hcell']);
const VALID_FIDELITIES = new Set<string>(['L0', 'L1', 'L2']);
const VALID_PROVENANCES = new Set<string>(['illustrative', 'literature', 'calibrated']);
const VALID_CHAMBER_SHAPES = new Set<string>(['rectangular', 'cylindrical']);
const VALID_CONDUCTIVITY_BASES = new Set<string>(['reference_25C', 'measured_at_operating_T']);
const VALID_SUBSTRATE_TYPES = new Set<string>(SUBSTRATE_TYPES);
const VALID_THICKNESS_STATES = new Set<string>(ANODE_THICKNESS_STATES);
const VALID_COLLECTOR_GEOMETRIES = new Set<string>(ANODE_COLLECTOR_GEOMETRIES);
const VALID_GAP_CONVENTIONS = new Set<string>(ELECTRODE_GAP_CONVENTIONS);

/**
 * Validates physical bounds and flags out-of-range conditions.
 * Never silently mutates invalid configs.
 */
export function validateConfig(config: SimulationConfig): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!VALID_TOPOLOGIES.has(String(config.topology))) {
    errors.push(`invalid topology: ${String(config.topology)}`);
  }
  if (!VALID_FIDELITIES.has(String(config.fidelity))) {
    errors.push(`invalid fidelity: ${String(config.fidelity)}`);
  }
  if (!VALID_PROVENANCES.has(String(config.provenance))) {
    errors.push(`invalid provenance: ${String(config.provenance)}`);
  }
  if (!Number.isFinite(config.anodeVolumeM3) || config.anodeVolumeM3 <= 0) {
    errors.push('anodeVolumeM3 must be > 0');
  }
  if (!Number.isFinite(config.anodeAreaM2) || config.anodeAreaM2 <= 0) {
    errors.push('anodeAreaM2 must be > 0');
  }
  if (!Number.isFinite(config.cathodeAreaM2) || config.cathodeAreaM2 <= 0) {
    errors.push('cathodeAreaM2 must be > 0');
  }
  if (
    config.electrodeAreaM2 !== undefined &&
    (!Number.isFinite(config.electrodeAreaM2) || config.electrodeAreaM2 <= 0)
  ) {
    errors.push('electrodeAreaM2 must be > 0 when provided');
  }
  if (!Number.isFinite(config.electrodeSpacingM) || config.electrodeSpacingM <= 0) {
    errors.push('electrodeSpacingM must be > 0');
  }
  if (
    !Number.isFinite(config.anodeThicknessM) ||
    config.anodeThicknessM < ANODE_THICKNESS_MIN_M ||
    config.anodeThicknessM > ANODE_THICKNESS_MAX_M
  ) {
    errors.push(
      `anodeThicknessM must be within [${ANODE_THICKNESS_MIN_M}, ${ANODE_THICKNESS_MAX_M}] m (0.15–30 mm)`
    );
  }
  if (!VALID_THICKNESS_STATES.has(String(config.anodeThicknessState))) {
    errors.push(`invalid anodeThicknessState: ${String(config.anodeThicknessState)}`);
  }
  if (config.anodeActiveFaces !== 1 && config.anodeActiveFaces !== 2) {
    errors.push(`invalid anodeActiveFaces: ${String(config.anodeActiveFaces)} (must be 1 or 2)`);
  }
  if (!VALID_COLLECTOR_GEOMETRIES.has(String(config.anodeCollectorGeometry))) {
    errors.push(`invalid anodeCollectorGeometry: ${String(config.anodeCollectorGeometry)}`);
  }
  if (!VALID_GAP_CONVENTIONS.has(String(config.gapConvention))) {
    errors.push(`invalid gapConvention: ${String(config.gapConvention)}`);
  }
  if (!Number.isFinite(config.electrolyteConductivitySPerM) || config.electrolyteConductivitySPerM <= 0) {
    errors.push('electrolyteConductivitySPerM must be > 0');
  }
  if (!VALID_CONDUCTIVITY_BASES.has(String(config.conductivityBasis))) {
    errors.push(`invalid conductivityBasis: ${String(config.conductivityBasis)}`);
  }
  if (
    config.catalystLoadingMgPerCm2 !== null &&
    (!Number.isFinite(config.catalystLoadingMgPerCm2) ||
      config.catalystLoadingMgPerCm2 < 0 ||
      config.catalystLoadingMgPerCm2 > 500)
  ) {
    errors.push('catalystLoadingMgPerCm2 must be null or within [0, 500] mg/cm²');
  }
  if (
    !Number.isFinite(config.airSideRelativeHumidity) ||
    config.airSideRelativeHumidity < 0 ||
    config.airSideRelativeHumidity > 1
  ) {
    errors.push('airSideRelativeHumidity must be within [0, 1]');
  }
  if (
    !Number.isFinite(config.airSideOxygenMoleFraction) ||
    config.airSideOxygenMoleFraction <= 0 ||
    config.airSideOxygenMoleFraction > 1
  ) {
    errors.push('airSideOxygenMoleFraction must be within (0, 1]');
  }
  if (
    !config.geometry ||
    !VALID_CHAMBER_SHAPES.has(String(config.geometry.shape)) ||
    !Number.isFinite(config.geometry.widthM) ||
    config.geometry.widthM <= 0 ||
    !Number.isFinite(config.geometry.heightM) ||
    config.geometry.heightM <= 0 ||
    !Number.isFinite(config.geometry.depthM) ||
    config.geometry.depthM <= 0
  ) {
    errors.push('geometry shape and dimensions must be valid and > 0');
  }
  if (
    config.externalResistanceOhm !== Number.POSITIVE_INFINITY &&
    (!Number.isFinite(config.externalResistanceOhm) || config.externalResistanceOhm <= 0)
  ) {
    errors.push('externalResistanceOhm must be > 0 or Infinity (open circuit)');
  }
  if (!Number.isFinite(config.internalResistanceOhm) || config.internalResistanceOhm <= 0) {
    errors.push('internalResistanceOhm must be > 0');
  }
  if (!Number.isFinite(config.openCircuitVoltageV) || config.openCircuitVoltageV < 0) {
    errors.push('openCircuitVoltageV must be >= 0');
  }
  if (!Number.isFinite(config.initialCodKgPerM3) || config.initialCodKgPerM3 < 0) {
    errors.push('initialCodKgPerM3 must be >= 0');
  }
  if (!Number.isFinite(config.influentCodKgPerM3) || config.influentCodKgPerM3 < 0) {
    errors.push('influentCodKgPerM3 must be >= 0');
  }
  if (!Number.isFinite(config.initialBiomassKgPerM3) || config.initialBiomassKgPerM3 < 0) {
    errors.push('initialBiomassKgPerM3 must be >= 0');
  }
  if (!Number.isFinite(config.maxBiomassKgPerM3) || config.maxBiomassKgPerM3 <= 0) {
    errors.push('maxBiomassKgPerM3 must be > 0');
  }
  if (!Number.isFinite(config.maxUptakeRatePerS) || config.maxUptakeRatePerS < 0) {
    errors.push('maxUptakeRatePerS must be >= 0');
  }
  if (!Number.isFinite(config.halfSaturationCodKgPerM3) || config.halfSaturationCodKgPerM3 <= 0) {
    errors.push('halfSaturationCodKgPerM3 must be > 0');
  }
  if (!Number.isFinite(config.biomassYield) || config.biomassYield < 0 || config.biomassYield > 0.9) {
    errors.push('biomassYield must be within [0, 0.9]');
  }
  if (!Number.isFinite(config.biomassDecayRatePerS) || config.biomassDecayRatePerS < 0) {
    errors.push('biomassDecayRatePerS must be >= 0');
  }
  if (
    !Number.isFinite(config.effectiveCoulombicFraction) ||
    config.effectiveCoulombicFraction < 0 ||
    config.effectiveCoulombicFraction > 1
  ) {
    errors.push('effectiveCoulombicFraction must be within [0, 1]');
  }
  if (
    config.exchangeCurrentDensityApm2 !== undefined &&
    (!Number.isFinite(config.exchangeCurrentDensityApm2) || config.exchangeCurrentDensityApm2 <= 0)
  ) {
    errors.push('exchangeCurrentDensityApm2 must be > 0');
  }
  if (
    config.limitingCurrentDensityApm2 !== undefined &&
    (!Number.isFinite(config.limitingCurrentDensityApm2) || config.limitingCurrentDensityApm2 <= 0)
  ) {
    errors.push('limitingCurrentDensityApm2 must be > 0');
  }
  if (!Number.isFinite(config.flowRateM3PerS) || config.flowRateM3PerS < 0) {
    errors.push('flowRateM3PerS must be >= 0');
  }
  if (!Number.isFinite(config.temperatureK) || config.temperatureK < 273.15 || config.temperatureK > 343.15) {
    errors.push('temperatureK must be within [273.15, 343.15] K (0–70 °C)');
  }
  if (!Number.isFinite(config.ph) || config.ph < 2 || config.ph > 12) {
    errors.push('ph must be within [2, 12]');
  }
  if (!Number.isFinite(config.catholytePh) || config.catholytePh < 2 || config.catholytePh > 12) {
    errors.push('catholytePh must be within [2, 12]');
  }

  // Catalog & custom-anode integrity validation (reject unknown IDs, missing inline custom profiles,
  // unknown solver params without explicit fallback, or cathode-only treatments on the anode)
  let anodeValidForThicknessCheck = false;
  if (isCustomAnodeId(config.anodeMaterialId)) {
    if (!config.customAnodeProfile) {
      errors.push(
        `custom anodeMaterialId "${config.anodeMaterialId}" requires an inline customAnodeProfile revision`
      );
    } else if (config.customAnodeProfile.profileId !== config.anodeMaterialId) {
      errors.push(
        `customAnodeProfile.profileId "${config.customAnodeProfile.profileId}" does not match anodeMaterialId "${config.anodeMaterialId}"`
      );
    } else {
      const customCheck = validateCustomAnodeProfile(config.customAnodeProfile, {
        fidelity: config.fidelity,
        verifyContentHash: true,
      });
      const resolverCheck = validateCustomAnodeResolverContract(config.customAnodeProfile);
      if (!customCheck.valid || !resolverCheck.valid) {
        errors.push(...customCheck.errors, ...resolverCheck.errors);
      } else {
        anodeValidForThicknessCheck = true;
        warnings.push(...customCheck.warnings);
      }
    }
  } else {
    if (!hasBuiltInAnodeMaterial(config.anodeMaterialId)) {
      errors.push(`unknown anodeMaterialId: ${config.anodeMaterialId}`);
    } else {
      anodeValidForThicknessCheck = true;
    }
    if (config.customAnodeProfile !== undefined && config.customAnodeProfile !== null) {
      errors.push(
        `customAnodeProfile was supplied ("${String(config.customAnodeProfile.profileId)}") while anodeMaterialId is built-in "${config.anodeMaterialId}"`
      );
    }
  }

  // Single-resolver anode thickness domain check (AGENTS.md §3, #6 P1 & #45)
  if (
    anodeValidForThicknessCheck &&
    Number.isFinite(config.anodeThicknessM) &&
    config.anodeThicknessM >= ANODE_THICKNESS_MIN_M &&
    config.anodeThicknessM <= ANODE_THICKNESS_MAX_M
  ) {
    const resolvedThickness = resolveAnodeThickness(config);
    if (resolvedThickness.adjustable && resolvedThickness.requestedThicknessIgnored) {
      const [lo, hi] = resolvedThickness.adjustableRangeM ?? [
        ANODE_THICKNESS_MIN_M,
        ANODE_THICKNESS_MAX_M,
      ];
      errors.push(
        `anodeThicknessM (${config.anodeThicknessM} m) must be within [${lo}, ${hi}] m for anode "${config.anodeMaterialId}"`
      );
    } else if (!resolvedThickness.adjustable && resolvedThickness.requestedThicknessIgnored) {
      if (resolvedThickness.isCustom) {
        errors.push(
          `anodeThicknessM is fixed at ${resolvedThickness.referenceThicknessM} m (${(resolvedThickness.referenceThicknessM * 1000).toFixed(2)} mm) for custom anode "${config.anodeMaterialId}"`
        );
      } else if (config.fidelity !== 'L0') {
        warnings.push('fixed_anode_thickness_reference_applied');
      }
    }
  }
  if (isCustomCathodeId(config.cathodeMaterialId)) {
    if (!config.customCathodeProfile) {
      errors.push(
        `custom cathodeMaterialId "${config.cathodeMaterialId}" requires an inline customCathodeProfile revision`
      );
    } else if (config.customCathodeProfile.profileId !== config.cathodeMaterialId) {
      errors.push(
        `customCathodeProfile.profileId "${config.customCathodeProfile.profileId}" does not match cathodeMaterialId "${config.cathodeMaterialId}"`
      );
    } else {
      const catCheck = validateCustomCathodeProfile(config.customCathodeProfile, {
        verifyContentHash: true,
      });
      if (!catCheck.valid) {
        errors.push(...catCheck.errors);
      } else {
        warnings.push(...catCheck.warnings);
      }
    }
  } else {
    if (!hasCathodeMaterial(config.cathodeMaterialId)) {
      errors.push(`unknown cathodeMaterialId: ${config.cathodeMaterialId}`);
    }
    if (config.customCathodeProfile !== undefined && config.customCathodeProfile !== null) {
      errors.push(
        `customCathodeProfile was supplied ("${String(config.customCathodeProfile.profileId)}") while cathodeMaterialId is built-in "${config.cathodeMaterialId}"`
      );
    }
  }
  if (!hasSurfaceTreatment(config.surfaceTreatmentId)) {
    errors.push(`unknown surfaceTreatmentId: ${config.surfaceTreatmentId}`);
  } else if (!isAnodeSurfaceTreatment(config.surfaceTreatmentId)) {
    errors.push(`surfaceTreatmentId "${config.surfaceTreatmentId}" is cathode-scoped and cannot be applied to the anode`);
  }
  let membraneValidForThicknessCheck = false;
  if (isCustomMembraneId(config.membraneMaterialId)) {
    if (!config.customMembraneProfile) {
      errors.push(
        `custom membraneMaterialId "${config.membraneMaterialId}" requires an inline customMembraneProfile revision`
      );
    } else if (config.customMembraneProfile.profileId !== config.membraneMaterialId) {
      errors.push(
        `customMembraneProfile.profileId "${config.customMembraneProfile.profileId}" does not match membraneMaterialId "${config.membraneMaterialId}"`
      );
    } else {
      const memCheck = validateCustomMembraneProfile(config.customMembraneProfile, {
        verifyContentHash: true,
      });
      if (!memCheck.valid) {
        errors.push(...memCheck.errors);
      } else {
        membraneValidForThicknessCheck = true;
        warnings.push(...memCheck.warnings);
      }
    }
  } else {
    if (!hasMembraneMaterial(config.membraneMaterialId)) {
      errors.push(`unknown membraneMaterialId: ${config.membraneMaterialId}`);
    } else {
      membraneValidForThicknessCheck = true;
    }
    if (config.customMembraneProfile !== undefined && config.customMembraneProfile !== null) {
      errors.push(
        `customMembraneProfile was supplied ("${String(config.customMembraneProfile.profileId)}") while membraneMaterialId is built-in "${config.membraneMaterialId}"`
      );
    }
  }
  if (
    membraneValidForThicknessCheck &&
    config.membraneThicknessM !== undefined &&
    config.membraneThicknessM !== null
  ) {
    const scaling = resolveMembraneMaterial(config).thickness.scaling;
    const value = config.membraneThicknessM;
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push('membraneThicknessM must be a finite number [m] or null');
    } else if (scaling === null) {
      errors.push(
        `membraneThicknessM is not adjustable for separator "${config.membraneMaterialId}" (no evidence-backed thickness law); use null for the catalogue reference thickness`
      );
    } else if (value < scaling.adjustableRangeM[0] - 1e-12 || value > scaling.adjustableRangeM[1] + 1e-12) {
      errors.push(
        `membraneThicknessM must be within [${scaling.adjustableRangeM[0]}, ${scaling.adjustableRangeM[1]}] m for separator "${config.membraneMaterialId}"`
      );
    }
  }
  if (!hasGdl(config.gdlId)) {
    errors.push(`unknown gdlId: ${config.gdlId}`);
  } else {
    const gdl = getGdl(config.gdlId);
    if (config.topology === 'dual-chamber-hcell' && gdl.architecture !== 'submerged-aqueous') {
      errors.push(
        `gdlId "${config.gdlId}" (${gdl.architecture}) is incompatible with dual-chamber-hcell topology (requires submerged-aqueous)`
      );
    } else if (
      config.topology === 'air-cathode-mfc' &&
      gdl.architecture === 'submerged-aqueous'
    ) {
      errors.push(
        `gdlId "${config.gdlId}" (submerged-aqueous) is incompatible with air-cathode-mfc topology`
      );
    }
  }
  if (
    config.cathodeAssemblyPresetId !== undefined &&
    config.cathodeAssemblyPresetId !== null &&
    !hasCathodeAssemblyPreset(config.cathodeAssemblyPresetId)
  ) {
    errors.push(`unknown cathodeAssemblyPresetId: ${config.cathodeAssemblyPresetId}`);
  }
  if (!hasMicrobe(config.microbeId)) {
    errors.push(`unknown microbeId: ${config.microbeId}`);
  }
  if (!VALID_SUBSTRATE_TYPES.has(String(config.substrateType))) {
    errors.push(`invalid substrateType: ${String(config.substrateType)}`);
  }
  if (config.researchOverrides !== undefined) {
    if (!Array.isArray(config.researchOverrides)) {
      errors.push('researchOverrides must be an array when provided');
    } else {
      for (const ov of config.researchOverrides) {
        if (!ov || typeof ov !== 'object') {
          errors.push('each researchOverrides entry must be an object');
          continue;
        }
        const baseErrs = validateExperimentParameterOverride(ov);
        if (baseErrs.length > 0) {
          errors.push(...baseErrs);
          continue;
        }
        const canonical = resolveCanonicalOverridePath(ov.parameterPath);
        if (canonical) {
          const [lo, hi] = CATHODE_RESEARCH_OVERRIDE_SPECS[canonical].validRange;
          if (ov.overrideValue < lo || ov.overrideValue > hi) {
            errors.push(
              `${ov.parameterPath}: overrideValue ${ov.overrideValue} outside domain [${lo}, ${hi}]`
            );
          }
        }
      }
    }
  }

  // Canonical topology-/assembly-aware physical geometry, spacing & volume fit validation (#60 & #63)
  const resolvedOvForGeom = resolveResearchOverrides(config.researchOverrides);
  let resolvedGeomForWarnings: ResolvedReactorGeometry | null = null;
  if (
    anodeValidForThicknessCheck &&
    VALID_TOPOLOGIES.has(String(config.topology)) &&
    VALID_GAP_CONVENTIONS.has(String(config.gapConvention)) &&
    VALID_THICKNESS_STATES.has(String(config.anodeThicknessState)) &&
    config.geometry &&
    VALID_CHAMBER_SHAPES.has(String(config.geometry.shape)) &&
    Number.isFinite(config.geometry.widthM) &&
    config.geometry.widthM > 0 &&
    Number.isFinite(config.geometry.heightM) &&
    config.geometry.heightM > 0 &&
    Number.isFinite(config.geometry.depthM) &&
    config.geometry.depthM > 0 &&
    Number.isFinite(config.anodeVolumeM3) &&
    config.anodeVolumeM3 > 0 &&
    Number.isFinite(config.anodeAreaM2) &&
    config.anodeAreaM2 > 0 &&
    Number.isFinite(config.cathodeAreaM2) &&
    config.cathodeAreaM2 > 0 &&
    Number.isFinite(config.electrodeSpacingM) &&
    config.electrodeSpacingM > 0 &&
    Number.isFinite(config.anodeThicknessM) &&
    config.anodeThicknessM >= ANODE_THICKNESS_MIN_M &&
    config.anodeThicknessM <= ANODE_THICKNESS_MAX_M
  ) {
    resolvedGeomForWarnings = resolveReactorGeometry(config, {
      anodePorosityOverride: resolvedOvForGeom.anodePorosity,
    });
    for (const issue of resolvedGeomForWarnings.errors) {
      errors.push(issue.messageEn);
    }
  }

  // Empirical & organism validity warnings apply to L1 and L2 (L0 is biology- and spacing-independent)
  if (config.fidelity !== 'L0') {
    const microbe = getMicrobe(config.microbeId);
    const tempC = config.temperatureK - 273.15;
    if (tempC < microbe.tempMinC || tempC > microbe.tempMaxC) {
      warnings.push('temperature_out_of_organism_range');
    }
    if (config.ph < microbe.phMin || config.ph > microbe.phMax) {
      warnings.push('ph_out_of_organism_range');
    }
    const subCompat = microbe.substrateCompatibility[config.substrateType] ?? 0;
    if (subCompat <= 0.05) {
      warnings.push('substrate_microbe_incompatible');
    } else if (subCompat < 0.45) {
      warnings.push('substrate_microbe_low_compatibility');
    }
    const resolvedCouple = resolveAnodeElectrodeCouple(config);
    if (subCompat > 0.05 && resolvedCouple.fermentationMediated) {
      warnings.push('glucose_fermentation_mediated_couple');
    }
    if (subCompat > 0.05 && resolvedCouple.incompleteLactateToAcetate) {
      warnings.push('incomplete_lactate_to_acetate_4e');
    }
    if (resolvedGeomForWarnings) {
      for (const issue of resolvedGeomForWarnings.warnings) {
        if (!warnings.includes(issue.code)) {
          warnings.push(issue.code);
        }
      }
    }
    if (
      hasCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile) &&
      config.catalystLoadingMgPerCm2 !== null &&
      config.catalystLoadingMgPerCm2 > 0
    ) {
      const cat = resolveCathodeMaterial(config);
      if (cat.validLoadingRangeMgPerCm2) {
        const [minLoad, maxLoad] = cat.validLoadingRangeMgPerCm2;
        if (config.catalystLoadingMgPerCm2 < minLoad || config.catalystLoadingMgPerCm2 > maxLoad) {
          warnings.push('catalyst_loading_out_of_range');
        }
      }
    }
    if (config.topology === 'air-cathode-mfc' && hasGdl(config.gdlId)) {
      const gdl = getGdl(config.gdlId);
      const sW = resolvedOvForGeom.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12;
      if (sW >= 0.7) {
        warnings.push('gdl_flooding_risk');
      }
    }
    if (config.anodeActiveFaces === 2 && config.anodeCollectorGeometry === 'back_plate') {
      warnings.push('back_plate_two_active_faces');
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function createInitialState(config: SimulationConfig): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  const { anodeAreaM2 } = resolveElectrodeAreas(config);
  const solverVolumeM3 =
    config.fidelity === 'L2'
      ? computePorousElectrodeGeometry(config, resolveResearchOverrides(config.researchOverrides))
          .anodeLiquidWorkingVolumeM3
      : config.anodeVolumeM3;
  const isAbiotic = config.initialBiomassKgPerM3 <= 0;
  const refTarget = DEVELOPED_REFERENCE_BIOMASS_FRACTION * config.maxBiomassKgPerM3;
  const scale = isAbiotic ? 0 : config.initialBiomassKgPerM3 / Math.max(1e-6, refTarget);
  const suspendedBiomassKgPerM3 = isAbiotic ? 0 : config.initialBiomassKgPerM3;
  const attachedActiveBiofilmKgPerM2 = isAbiotic
    ? 0
    : scale * INOCULUM_STARTUP_PROFILES.mature.attachedActiveBiofilmKgPerM2;
  const attachedInactiveBiofilmKgPerM2 = isAbiotic
    ? 0
    : scale * INOCULUM_STARTUP_PROFILES.mature.attachedInactiveBiofilmKgPerM2;
  const acclimationFraction = isAbiotic ? 0 : Math.min(1, Math.max(0.25, 0.25 + 0.75 * scale));
  const biomassKgPerM3 = isAbiotic
    ? 0
    : computeEquivalentActiveBiomassKgPerM3(
        suspendedBiomassKgPerM3,
        attachedActiveBiofilmKgPerM2,
        anodeAreaM2,
        solverVolumeM3
      );
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    accumulatedAcetateCodKgPerM3: 0,
    biomassKgPerM3,
    suspendedBiomassKgPerM3,
    attachedActiveBiofilmKgPerM2,
    attachedInactiveBiofilmKgPerM2,
    acclimationFraction,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
    cumulativeCodElectrogenicKg: 0,
    cumulativeCodFaradaicKg: 0,
    cumulativeCodGrowthKg: 0,
    cumulativeCodAerobicKg: 0,
    cumulativeCodNonEetKg: 0,
    cumulativeChargeC: 0,
    cumulativeEnergyJ: 0,
  };
}

/**
 * Creates the explicitly declared developed-biofilm reference state for live primary-lab predictions:
 * ~65 µm developed biofilm (65% coverage, 1.85 g/m² active + 0.75 g/m² inactive EPS, 100% acclimated)
 * and bulk feed COD = initialCodKgPerM3, independent of experiment clock.
 */
export function createDevelopedReferenceState(config: SimulationConfig): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  const { anodeAreaM2 } = resolveElectrodeAreas(config);
  const solverVolumeM3 =
    config.fidelity === 'L2'
      ? computePorousElectrodeGeometry(config, resolveResearchOverrides(config.researchOverrides))
          .anodeLiquidWorkingVolumeM3
      : config.anodeVolumeM3;
  const profile = INOCULUM_STARTUP_PROFILES.mature;
  const biomassKgPerM3 = computeEquivalentActiveBiomassKgPerM3(
    profile.suspendedBiomassKgPerM3,
    profile.attachedActiveBiofilmKgPerM2,
    anodeAreaM2,
    solverVolumeM3
  );
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    accumulatedAcetateCodKgPerM3: 0,
    biomassKgPerM3,
    suspendedBiomassKgPerM3: profile.suspendedBiomassKgPerM3,
    attachedActiveBiofilmKgPerM2: profile.attachedActiveBiofilmKgPerM2,
    attachedInactiveBiofilmKgPerM2: profile.attachedInactiveBiofilmKgPerM2,
    acclimationFraction: profile.acclimationFraction,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
    cumulativeCodElectrogenicKg: 0,
    cumulativeCodFaradaicKg: 0,
    cumulativeCodGrowthKg: 0,
    cumulativeCodAerobicKg: 0,
    cumulativeCodNonEetKg: 0,
    cumulativeChargeC: 0,
    cumulativeEnergyJ: 0,
  };
}

/**
 * Creates an independent t = 0 state for the optional time-dependent experiment
 * using the selected documented 4-state inoculum startup profile ('fresh' | 'partial' | 'mature').
 * Preserves sterile abiotic configurations strictly when initialBiomassKgPerM3 === 0.
 */
export function createExperimentInitialState(
  config: SimulationConfig,
  condition: InoculumConditionId
): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  if (config.initialBiomassKgPerM3 <= 0) {
    return createInitialState(config);
  }
  const { anodeAreaM2 } = resolveElectrodeAreas(config);
  const solverVolumeM3 =
    config.fidelity === 'L2'
      ? computePorousElectrodeGeometry(config, resolveResearchOverrides(config.researchOverrides))
          .anodeLiquidWorkingVolumeM3
      : config.anodeVolumeM3;
  const profile = INOCULUM_STARTUP_PROFILES[condition];
  const biomassKgPerM3 = computeEquivalentActiveBiomassKgPerM3(
    profile.suspendedBiomassKgPerM3,
    profile.attachedActiveBiofilmKgPerM2,
    anodeAreaM2,
    solverVolumeM3
  );
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    accumulatedAcetateCodKgPerM3: 0,
    biomassKgPerM3,
    suspendedBiomassKgPerM3: profile.suspendedBiomassKgPerM3,
    attachedActiveBiofilmKgPerM2: profile.attachedActiveBiofilmKgPerM2,
    attachedInactiveBiofilmKgPerM2: profile.attachedInactiveBiofilmKgPerM2,
    acclimationFraction: profile.acclimationFraction,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
    cumulativeCodElectrogenicKg: 0,
    cumulativeCodFaradaicKg: 0,
    cumulativeCodGrowthKg: 0,
    cumulativeCodAerobicKg: 0,
    cumulativeCodNonEetKg: 0,
    cumulativeChargeC: 0,
    cumulativeEnergyJ: 0,
  };
}

/**
 * Converts a SimulationSnapshot into an expanded time-series HistoryPoint.
 */
export function snapshotToHistoryPoint(snap: SimulationSnapshot): HistoryPoint {
  return {
    timeS: snap.state.timeS,
    voltageV: snap.outputs.voltageV,
    currentA: snap.outputs.currentA,
    currentDensityApm2: snap.outputs.currentDensityApm2,
    powerW: snap.outputs.powerW,
    powerDensityWpm2: snap.outputs.powerDensityWpm2,
    codKgPerM3: snap.state.codKgPerM3,
    accumulatedAcetateCodKgPerM3: snap.accumulatedAcetateCodKgPerM3,
    codRemovalFraction: snap.codRemovalFraction,
    biomassKgPerM3: snap.state.biomassKgPerM3,
    biofilmCoverage: snap.biofilmCoverage,
    biofilmThicknessUm: snap.biofilmThicknessUm,
    suspendedBiomassMgPerL: snap.suspendedBiomassMgPerL,
    attachedActiveBiofilmGPerM2: snap.attachedActiveBiofilmGPerM2,
    attachedInactiveBiofilmGPerM2: snap.attachedInactiveBiofilmGPerM2,
    acclimationFraction: snap.acclimationFraction,
    substrateCompatibilityFactor: snap.substrateCompatibilityFactor,
    codFluxElectrogenicKgPerS: snap.codFluxElectrogenicKgPerS,
    codFluxAerobicCrossoverKgPerS: snap.codFluxAerobicCrossoverKgPerS,
    codFluxCompetingAnaerobicKgPerS: snap.codFluxCompetingAnaerobicKgPerS,
    instantaneousYieldFraction: snap.instantaneousYieldFraction,
    coulombicEfficiency: snap.coulombicEfficiency,
    instantaneousCe: snap.outputs.instantaneousCe,
    cumulativeChargeC: snap.state.cumulativeChargeC,
    cumulativeEnergyJ: snap.state.cumulativeEnergyJ,
  };
}

interface PrecomputedL1Context {
  readonly rawOhmicBreakdown: DerivedOhmicBreakdown;
  readonly transport: CathodeO2TransportDiagnostics;
  readonly porousGeom: PorousElectrodeGeometry;
  readonly porousProps: ResolvedAnodePorousProperties;
  readonly anodeI0Base: number;
  readonly anodeAlpha: number;
  readonly anodeAccessibleFactor: number;
  readonly anodeThermalActivation: number;
  readonly anolytePh: number;
  readonly tempFactor: number;
  readonly phFactor: number;
  readonly fermTempFactor: number;
  readonly fermPhFactor: number;
  readonly effectiveConductivity: number;
  readonly surfaceBioFactor: number;
  readonly treatmentBioFactor: number;
  readonly hasMembraneSeparator: boolean;
  readonly subCompat: number;
  readonly microbeActivity: number;
  readonly xBioMaxKgPerM2: number;
  readonly yE: number;
  readonly aerFrac: number;
  readonly aerSubFactor: number;
  readonly nonEetRateBase: number;
  readonly nonEetSubFactor: number;
  readonly kiO2MolPerM3: number;
  readonly isCoatedCatalyst: boolean;
  readonly fLoad: number;
  readonly supportI0Eff: number;
  readonly catI0Eff: number;
  readonly supportAlphaEff: number;
  readonly catAlphaEff: number;
  readonly effectiveCathodeAlpha: number;
  readonly cathodeTafelSlopeMvPerDec: number;
  readonly electrodeCouple: AnodeElectrodeCouple;
  readonly anodeArea: number;
  readonly cathodeArea: number;
  readonly volumeM3: number;
  readonly o2DenomM3PerS: number;
  readonly cathodeEquilibriumPotentialSheV: number;
  readonly referenceElectrodeAgAgClSheV: number;
  readonly anodeEqAtRefSheV: number;
  readonly anodeNernstRtOverNf: number;
}

function buildPrecomputedL1Context(config: SimulationConfig): PrecomputedL1Context {
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const resolvedAnode = resolveAnodeMaterial(config);
  const anode = resolvedAnode.record;
  const resolvedThickness = resolveAnodeThickness(config, resolvedAnode);
  const porousProps = resolveAnodePorousProperties(
    config,
    overrides,
    resolvedAnode,
    resolvedThickness
  );
  const porousGeom = computePorousElectrodeGeometry(
    config,
    overrides,
    porousProps,
    resolvedThickness
  );
  const areas = resolveElectrodeAreas(config);
  const effectiveConductivity = computeEffectiveElectrolyteConductivitySPerM(config);
  const separator = resolveMembraneSeparatorInternal(config, overrides, areas);
  const rawOhmicBreakdown = computeOhmicBreakdownInternal(
    config,
    overrides,
    resolvedAnode,
    porousGeom,
    areas,
    effectiveConductivity,
    separator
  );
  const cathode = resolveCathodeMaterial(config);
  const bareCarbon = getCathodeMaterial('plain-carbon');
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const microbe = getMicrobe(config.microbeId);

  const tempC = config.temperatureK - 273.15;
  const optTempK = microbe.tempOptC + 273.15;
  const excessSpanC = Math.max(5, microbe.tempMaxC - microbe.tempOptC);
  const thermalDenaturationFactor =
    tempC <= microbe.tempOptC
      ? 1.0
      : Math.max(1e-3, Math.exp(-1.6 * Math.pow((tempC - microbe.tempOptC) / excessSpanC, 2)));
  const tempFactor =
    tempC <= microbe.tempOptC
      ? Math.min(1.6, Math.max(0.05, Kinetics.arrheniusFactor(config.temperatureK, 42000, optTempK)))
      : thermalDenaturationFactor;

  const { anolytePh, catholytePh } = resolveEffectiveChamberPh(config);
  const phHalfSpan = Math.max(0.6, (microbe.phMax - microbe.phMin) * 0.45);
  const phFactor = Kinetics.phGaussianFactor(anolytePh, microbe.phOpt, phHalfSpan);

  const anodeBioAccess = Math.max(0.5, anode.bioAccessibleAreaFactor.value ?? 1.0);
  const treatmentBioFactor = treatment.attachmentBiocompatFactor.value ?? 1.0;
  const surfaceBioFactor = Math.min(
    2.2,
    Math.max(0.6, treatmentBioFactor * Math.pow(anodeBioAccess, 0.25))
  );
  const carryingScale = Math.min(
    2.4,
    Math.max(0.65, treatmentBioFactor * Math.pow(anodeBioAccess, 0.25))
  );
  const xBioMaxKgPerM2 = BIOFILM_REF_MAX_KG_PER_M2 * carryingScale;

  const subCompat = Math.min(
    1,
    Math.max(0, microbe.substrateCompatibility[config.substrateType] ?? 0)
  );
  const microbeActivity = Math.max(
    0.05,
    overrides.microbeActivityMultiplier ?? microbe.activityMultiplier.value ?? 1.0
  );
  const transport = computeCathodeO2TransportInternal(
    config,
    overrides,
    porousGeom,
    areas,
    separator
  );

  const yE = Math.min(0.9, Math.max(0, config.biomassYield));
  const hasMembraneSeparator =
    config.topology === 'dual-chamber-hcell' || config.membraneMaterialId !== 'membraneless';

  const aerFrac = Math.max(0, microbe.aerobicHeterotrophFraction.value ?? 0);
  const aerSubFactor =
    microbe.cultureType === 'mixed_consortium' ? Math.max(0.5, subCompat) : subCompat;
  const nonEetRateBase = Math.max(0, microbe.competingNonEetRatePerS.value ?? 0);
  const nonEetSubMult = SUBSTRATE_NON_EET_MULTIPLIER[config.substrateType] ?? 1.0;
  const nonEetSubFactor =
    microbe.cultureType === 'mixed_consortium' ? nonEetSubMult : subCompat * nonEetSubMult;
  const fermTempFactor =
    tempC <= microbe.tempOptC
      ? Math.min(1.3, Math.max(0.25, Kinetics.arrheniusFactor(config.temperatureK, 18000, optTempK)))
      : thermalDenaturationFactor;
  const fermPhFactor = Kinetics.phGaussianFactor(anolytePh, 7.2, 2.6);
  const kiO2MolPerM3 = Math.max(1e-4, microbe.oxygenInhibitionKiMolPerM3.value ?? 0.015);

  const supportI0Base = bareCarbon.exchangeCurrentDensityApm2.value ?? 2.5e-4;
  const supportAlpha = bareCarbon.transferCoefficientAlpha.value ?? 0.44;
  const refLoading = cathode.referenceLoadingMgPerCm2.value;
  const isCoatedCatalyst = refLoading !== null && refLoading > 0;
  const activeLoading = isCoatedCatalyst
    ? Math.max(0, config.catalystLoadingMgPerCm2 ?? refLoading)
    : 0;
  const halfLoading =
    cathode.utilizationHalfLoadingMgPerCm2.value ?? (isCoatedCatalyst ? refLoading * 0.3 : 1);
  const fLoad = isCoatedCatalyst
    ? Kinetics.catalystLoadingUtilizationFactor(activeLoading, refLoading, halfLoading)
    : 0;

  const pO2RefPa = PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION * PHYSICAL_CONSTANTS.STANDARD_ATM_PA;
  const o2KineticFactor = Math.sqrt(Math.max(1e-6, transport.pO2Pa / pO2RefPa));
  const cathodeArrheniusFactor = Kinetics.arrheniusFactor(
    config.temperatureK,
    PHYSICAL_CONSTANTS.EA_ORR_DEFAULT_J_PER_MOL,
    PHYSICAL_CONSTANTS.STANDARD_TEMP_K
  );

  const supportI0Eff = Math.max(1e-12, supportI0Base * cathodeArrheniusFactor * o2KineticFactor);
  const catI0Base =
    overrides.cathodeExchangeCurrentDensityApm2 ??
    cathode.exchangeCurrentDensityApm2.value ??
    config.exchangeCurrentDensityApm2;
  const catI0Eff = Math.max(1e-12, catI0Base * cathodeArrheniusFactor * o2KineticFactor);

  const catAlphaBase = cathode.transferCoefficientAlpha.value ?? 0.5;
  const catAlphaEff = overrides.cathodeTransferCoefficientAlpha ?? catAlphaBase;
  const supportAlphaEff =
    isCoatedCatalyst && fLoad <= 0 && overrides.cathodeTransferCoefficientAlpha !== undefined
      ? overrides.cathodeTransferCoefficientAlpha
      : supportAlpha;
  const effectiveCathodeAlpha =
    isCoatedCatalyst && fLoad <= 0 ? supportAlphaEff : catAlphaEff;
  const cathodeTafelSlopeMvPerDec = deriveTafelSlopeMvPerDecade(
    effectiveCathodeAlpha,
    config.temperatureK
  );

  const treatmentAreaMultiplier = treatment.accessibleAreaMultiplier.value ?? 1.0;
  const anodeAccessibleFactor = anodeBioAccess * treatmentAreaMultiplier;
  const anodeI0Base =
    overrides.anodeExchangeCurrentDensityApm2 ??
    anode.exchangeCurrentDensityApm2.value ??
    config.exchangeCurrentDensityApm2;
  const anodeAlpha = Math.min(0.95, Math.max(0.05, anode.transferCoefficientAlpha.value ?? 0.5));
  const anodeThermalActivation =
    tempC <= microbe.tempOptC
      ? Kinetics.arrheniusFactor(
          config.temperatureK,
          PHYSICAL_CONSTANTS.EA_ANODE_EET_J_PER_MOL,
          PHYSICAL_CONSTANTS.STANDARD_TEMP_K
        )
      : Kinetics.arrheniusFactor(
          optTempK,
          PHYSICAL_CONSTANTS.EA_ANODE_EET_J_PER_MOL,
          PHYSICAL_CONSTANTS.STANDARD_TEMP_K
        ) * thermalDenaturationFactor;

  const electrodeCouple = resolveAnodeElectrodeCouple(config);
  const anodeArea = Math.max(1e-6, areas.anodeAreaM2);
  const cathodeArea = Math.max(1e-6, areas.cathodeAreaM2);
  const volumeM3 = Math.max(1e-9, config.anodeVolumeM3);
  const o2SinkConductanceM3PerS = Math.max(
    1e-9,
    ANODE_CHAMBER_O2_SINK_M_PER_S * Math.pow(volumeM3, 2 / 3)
  );
  const o2DenomM3PerS = Math.max(
    1e-9,
    transport.kCrossoverMPerS * cathodeArea + o2SinkConductanceM3PerS
  );

  // Precompute temperature/pH/pO2-invariant half-cell Nernst terms (only ln(S/S_ref) depends on state.codKgPerM3)
  const dT = config.temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K;
  const nernstSlopeVPerPh =
    (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) / PHYSICAL_CONSTANTS.FARADAY;
  const e0Cat = PHYSICAL_CONSTANTS.E0_ORR_SHE_25C_V + PHYSICAL_CONSTANTS.D_E0_ORR_DT_V_PER_K * dT;
  const pO2Atm = Math.max(1e-6, transport.pO2Pa / PHYSICAL_CONSTANTS.STANDARD_ATM_PA);
  const cathodeEquilibriumPotentialSheV =
    e0Cat +
    ((PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) /
      (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(pO2Atm) -
    nernstSlopeVPerPh * catholytePh;
  const referenceElectrodeAgAgClSheV = agAgClPotentialVsSheV(config.temperatureK);
  const subThermo = getSubstrateThermodynamics(electrodeCouple.couple);
  const anodeNernstRtOverNf =
    (PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) /
    (subThermo.electronsPerMol * PHYSICAL_CONSTANTS.FARADAY);
  // Route strictly through single canonical resolver (includes carbonate + weak-acid speciation, #27)
  const anodeEqAtRefSheV = anodeEquilibriumPotentialSheV(
    electrodeCouple.couple,
    config.temperatureK,
    anolytePh,
    PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3
  );

  return {
    rawOhmicBreakdown,
    transport,
    porousGeom,
    porousProps,
    anodeI0Base,
    anodeAlpha,
    anodeAccessibleFactor,
    anodeThermalActivation,
    anolytePh,
    tempFactor,
    phFactor,
    fermTempFactor,
    fermPhFactor,
    effectiveConductivity,
    surfaceBioFactor,
    treatmentBioFactor,
    hasMembraneSeparator,
    subCompat,
    microbeActivity,
    xBioMaxKgPerM2,
    yE,
    aerFrac,
    aerSubFactor,
    nonEetRateBase,
    nonEetSubFactor,
    kiO2MolPerM3,
    isCoatedCatalyst,
    fLoad,
    supportI0Eff,
    catI0Eff,
    supportAlphaEff,
    catAlphaEff,
    effectiveCathodeAlpha,
    cathodeTafelSlopeMvPerDec,
    electrodeCouple,
    anodeArea,
    cathodeArea,
    volumeM3,
    o2DenomM3PerS,
    cathodeEquilibriumPotentialSheV,
    referenceElectrodeAgAgClSheV,
    anodeEqAtRefSheV,
    anodeNernstRtOverNf,
  };
}

export interface EvaluateCircuitOptions {
  /** Override 1D FVM mesh node count in L2 (default 40; e.g. 20, 40, 80 for convergence tests) */
  readonly meshNodes?: number;
  /** Optional reusable L2 workspace for zero-GC warm-started parameter sweeps / LM calibration */
  readonly l2Workspace?: L2Workspace;
  /** When false, omits allocating the 6 L2SpatialProfile arrays during sweeps/substeps/calibration (default true) */
  readonly includeL2Profile?: boolean;
  /** When true, computes L2 differential polarization resistance -dV/dI even when `includeL2Profile` is false */
  readonly includeDifferentialResistance?: boolean;
}

/**
 * Evaluates instantaneous electrical outputs, mechanistic losses, cathode ORR kinetics,
 * two-film GDL O2 transport, oxygen-tolerance inhibition, coupled 3-pathway COD balance,
 * and (in L2) the coupled 1D porous-anode finite-volume spatial field solution.
 */
export function evaluateCircuit(
  state: SimulationState,
  config: SimulationConfig,
  relief?: CircuitCounterfactualRelief,
  options?: EvaluateCircuitOptions
): CircuitOutputs {
  return evaluateCircuitWithContext(
    state,
    config,
    relief,
    undefined,
    undefined,
    options?.l2Workspace,
    options?.meshNodes,
    options?.includeL2Profile,
    options?.includeDifferentialResistance
  );
}

interface CircuitWarmStart {
  currentA?: number;
  rawEtaAnodeV?: number;
  rawEtaCathodeV?: number;
}

function computeApparentResistanceOhm(
  reversibleVoltageV: number,
  terminalVoltageV: number,
  currentA: number,
  solverStatus: SolverStatus
): number | null {
  if (
    solverStatus === 'open_circuit' ||
    solverStatus === 'no_feasible_solution' ||
    !(currentA > 1e-12) ||
    !Number.isFinite(reversibleVoltageV) ||
    !Number.isFinite(terminalVoltageV)
  ) {
    return null;
  }
  const rApp = (reversibleVoltageV - terminalVoltageV) / currentA;
  return Number.isFinite(rApp) && rApp >= 0 ? rApp : null;
}

function evaluateCircuitWithContext(
  state: SimulationState,
  config: SimulationConfig,
  relief: CircuitCounterfactualRelief | undefined,
  precomputed: PrecomputedL1Context | undefined,
  warmStart?: CircuitWarmStart,
  l2Workspace?: L2Workspace,
  l2MeshNodes?: number,
  includeL2Profile = true,
  includeDifferentialResistance?: boolean
): CircuitOutputs {
  const ohmicScale = relief?.ohmicScale ?? 1;
  const cathodeActScale = relief?.cathodeActivationScale ?? 1;
  const anodeActScale = relief?.anodeActivationScale ?? 1;
  const o2TransScale = relief?.o2TransportScale ?? 1;
  const supplyScale = relief?.electronSupplyScale ?? 1;

  const rawOhmicBreakdown = precomputed?.rawOhmicBreakdown ?? computeOhmicBreakdown(config);
  const ohmicBreakdown: DerivedOhmicBreakdown =
    ohmicScale === 1
      ? rawOhmicBreakdown
      : {
          electrolyteOhm: rawOhmicBreakdown.electrolyteOhm * ohmicScale,
          membraneOhm: rawOhmicBreakdown.membraneOhm * ohmicScale,
          electrodesOhm: rawOhmicBreakdown.electrodesOhm * ohmicScale,
          contactsOhm: rawOhmicBreakdown.contactsOhm * ohmicScale,
          totalOhmicOhm: rawOhmicBreakdown.totalOhmicOhm * ohmicScale,
        };
  const rOhmic = ohmicBreakdown.totalOhmicOhm;

  // L0: Linear equivalent circuit analytic benchmark (100% independent of biology, substrate, cathode ORR, GDL & cathode area)
  if (config.fidelity === 'L0') {
    const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
    const anodeArea = Math.max(1e-6, anodeAreaM2);
    const cathodeArea = Math.max(1e-6, cathodeAreaM2);
    const volumeM3 = Math.max(1e-9, config.anodeVolumeM3);
    if (!Number.isFinite(config.externalResistanceOhm)) {
      return {
        voltageV: config.openCircuitVoltageV,
        currentA: 0,
        powerW: 0,
        currentDensityApm2: 0,
        anodeCurrentDensityApm2: 0,
        cathodeCurrentDensityApm2: 0,
        powerDensityWpm2: 0,
        cathodePowerDensityWpm2: 0,
        volumetricPowerDensityWPerM3: 0,
        codUptakeRateKgPerM3S: 0,
        electronSupplyBoundA: Number.POSITIVE_INFINITY,
        activationLossV: 0,
        anodeActivationLossV: 0,
        anodeTotalOverpotentialV: 0,
        anodeBvActivationLossV: 0,
        anodePorousMatrixOhmicLossV: 0,
        anodePorousIonicLossV: 0,
        anodePoreConcentrationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        cathodeOverpotentialV: 0,
        cathodeTafelSlopeMvPerDec: 0,
        cathodeLimitingCurrentDensityApm2: 0,
        oxygenOrrFluxMolPerS: 0,
        oxygenCrossoverFluxMolPerS: 0,
        aerobicCodSinkKgPerS: 0,
        anaerobicCodAvailableKgPerS: 0,
        codFluxElectrogenicKgPerS: 0,
        codFluxFaradaicKgPerS: 0,
        codFluxBiofilmGrowthKgPerS: 0,
        codFluxAerobicCrossoverKgPerS: 0,
        codFluxCompetingAnaerobicKgPerS: 0,
        codFluxAcetateAccumulationKgPerS: 0,
        substrateCompatibilityFactor: 1,
        oxygenInhibitionFactor: 1,
        anodeBulkO2MolPerM3: 0,
        instantaneousYieldFraction: 0,
        reversibleVoltageV: config.openCircuitVoltageV,
        anodeEquilibriumPotentialSheV: 0,
        cathodeEquilibriumPotentialSheV: config.openCircuitVoltageV,
        anodeOperatingPotentialSheV: 0,
        cathodeOperatingPotentialSheV: config.openCircuitVoltageV,
        referenceElectrodeAgAgClSheV: PHYSICAL_CONSTANTS.E_AG_AGCL_SAT_25C_V,
        effectiveElectrolyteConductivitySPerM: 0,
        biologicalPhActivityFactor: 1,
        biologicalTempActivityFactor: 1,
        effectiveInternalResistanceOhm: rOhmic,
        ohmicResistanceOhm: rOhmic,
        apparentInternalResistanceOhm: null,
        differentialPolarizationResistanceOhm: null,
        porousAnodeOhmicEquivalentOhm: null,
        ohmicBreakdown,
        lossBreakdown: {
          reversibleVoltageV: config.openCircuitVoltageV,
          terminalVoltageV: config.openCircuitVoltageV,
          anodeActivationLossV: 0,
          anodeTotalOverpotentialV: 0,
          anodeBvActivationLossV: 0,
          anodePorousMatrixOhmicLossV: 0,
          anodePorousIonicLossV: 0,
          anodePoreConcentrationLossV: 0,
          cathodeActivationLossV: 0,
          ohmicLossV: 0,
          concentrationLossV: 0,
          voltageBalanceResidualV: 0,
        },
        effectiveCeCeiling: config.effectiveCoulombicFraction,
        instantaneousCe: 0,
        l2Profile: null,
        solverStatus: 'open_circuit',
      };
    }
    const currentA = config.openCircuitVoltageV / (rOhmic + config.externalResistanceOhm);
    const voltageV = currentA * config.externalResistanceOhm;
    const powerW = voltageV * currentA;
    const ohmicLossV = currentA * rOhmic;
    const jAnode = currentA / anodeArea;
    return {
      voltageV,
      currentA,
      powerW,
      currentDensityApm2: jAnode,
      anodeCurrentDensityApm2: jAnode,
      cathodeCurrentDensityApm2: currentA / cathodeArea,
      powerDensityWpm2: powerW / anodeArea,
      cathodePowerDensityWpm2: powerW / cathodeArea,
      volumetricPowerDensityWPerM3: powerW / volumeM3,
      codUptakeRateKgPerM3S: 0,
      electronSupplyBoundA: Number.POSITIVE_INFINITY,
      activationLossV: 0,
      anodeActivationLossV: 0,
      anodeTotalOverpotentialV: 0,
      anodeBvActivationLossV: 0,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV,
      concentrationLossV: 0,
      cathodeOverpotentialV: 0,
      cathodeTafelSlopeMvPerDec: 0,
      cathodeLimitingCurrentDensityApm2: 0,
      oxygenOrrFluxMolPerS: 0,
      oxygenCrossoverFluxMolPerS: 0,
      aerobicCodSinkKgPerS: 0,
      anaerobicCodAvailableKgPerS: 0,
      codFluxElectrogenicKgPerS: 0,
      codFluxFaradaicKgPerS: 0,
      codFluxBiofilmGrowthKgPerS: 0,
      codFluxAerobicCrossoverKgPerS: 0,
      codFluxCompetingAnaerobicKgPerS: 0,
      codFluxAcetateAccumulationKgPerS: 0,
      substrateCompatibilityFactor: 1,
      oxygenInhibitionFactor: 1,
      anodeBulkO2MolPerM3: 0,
      instantaneousYieldFraction: 0,
      reversibleVoltageV: config.openCircuitVoltageV,
      anodeEquilibriumPotentialSheV: 0,
      cathodeEquilibriumPotentialSheV: config.openCircuitVoltageV,
      anodeOperatingPotentialSheV: 0,
      cathodeOperatingPotentialSheV: config.openCircuitVoltageV,
      referenceElectrodeAgAgClSheV: PHYSICAL_CONSTANTS.E_AG_AGCL_SAT_25C_V,
      effectiveElectrolyteConductivitySPerM: 0,
      biologicalPhActivityFactor: 1,
      biologicalTempActivityFactor: 1,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicResistanceOhm: rOhmic,
      apparentInternalResistanceOhm: computeApparentResistanceOhm(
        config.openCircuitVoltageV,
        voltageV,
        currentA,
        'ok'
      ),
      differentialPolarizationResistanceOhm: rOhmic,
      porousAnodeOhmicEquivalentOhm: null,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: config.openCircuitVoltageV,
        terminalVoltageV: voltageV,
        anodeActivationLossV: 0,
        anodeTotalOverpotentialV: 0,
        anodeBvActivationLossV: 0,
        anodePorousMatrixOhmicLossV: 0,
        anodePorousIonicLossV: 0,
        anodePoreConcentrationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV,
        concentrationLossV: 0,
        voltageBalanceResidualV: config.openCircuitVoltageV - (voltageV + ohmicLossV),
      },
      effectiveCeCeiling: config.effectiveCoulombicFraction,
      instantaneousCe: 0,
      l2Profile: null,
      solverStatus: 'ok',
    };
  }

  // L1 & L2 shared context: 4-state biofilm, 3-pathway COD closure, cathode ORR/GDL, half-cell Nernst
  const ctx = precomputed ?? buildPrecomputedL1Context(config);
  const {
    transport,
    porousGeom,
    porousProps,
    anodeI0Base,
    anodeAlpha,
    anodeAccessibleFactor,
    anodeThermalActivation,
    anolytePh,
    tempFactor,
    phFactor,
    fermTempFactor,
    fermPhFactor,
    effectiveConductivity,
    surfaceBioFactor,
    treatmentBioFactor,
    hasMembraneSeparator,
    subCompat,
    microbeActivity,
    xBioMaxKgPerM2,
    yE,
    aerFrac,
    aerSubFactor,
    nonEetRateBase,
    nonEetSubFactor,
    kiO2MolPerM3,
    isCoatedCatalyst,
    fLoad,
    supportI0Eff,
    catI0Eff,
    supportAlphaEff,
    catAlphaEff,
    effectiveCathodeAlpha,
    cathodeTafelSlopeMvPerDec,
    electrodeCouple,
    anodeArea,
    cathodeArea,
    volumeM3,
    o2DenomM3PerS,
    cathodeEquilibriumPotentialSheV,
    referenceElectrodeAgAgClSheV,
    anodeEqAtRefSheV,
    anodeNernstRtOverNf,
  } = ctx;

  // 2-pool anaerobic incomplete lactate -> acetate separation (#27):
  // Bioavailable donor COD drives anaerobic EET & competing fermentation; total soluble COD
  // (donor + accumulated acetate) is accessible to facultative aerobic O2-crossover respiration (Pinchuk et al. 2011).
  const sTotalKgPerM3 = Math.max(0, state.codKgPerM3);
  const sAcKgPerM3 = electrodeCouple.incompleteLactateToAcetate
    ? Math.min(sTotalKgPerM3, Math.max(0, state.accumulatedAcetateCodKgPerM3 ?? 0))
    : 0;
  const sDonorKgPerM3 = Math.max(0, sTotalKgPerM3 - sAcKgPerM3);
  const monod = Kinetics.monod(sDonorKgPerM3, config.halfSaturationCodKgPerM3);
  const monodAerobic = electrodeCouple.incompleteLactateToAcetate
    ? Kinetics.monod(sTotalKgPerM3, config.halfSaturationCodKgPerM3)
    : monod;
  const nernstProductShiftV = electrodeCouple.incompleteLactateToAcetate
    ? anodeNernstRtOverNf *
      Math.log(
        Math.max(PHYSICAL_CONSTANTS.NERNST_PRODUCT_FLOOR_KG_PER_M3, sAcKgPerM3) /
          PHYSICAL_CONSTANTS.NERNST_PRODUCT_FLOOR_KG_PER_M3
      )
    : 0;
  const xBioActKgPerM2 = Math.max(0, state.attachedActiveBiofilmKgPerM2);
  const xBioInactKgPerM2 = Math.max(0, state.attachedInactiveBiofilmKgPerM2);
  const xSuspKgPerM3 = Math.max(0, state.suspendedBiomassKgPerM3);
  const acclim = Math.min(1, Math.max(0, state.acclimationFraction));
  const growthHeadroom = Math.max(
    0,
    Math.min(1, 1 - (xBioActKgPerM2 + xBioInactKgPerM2) / Math.max(1e-9, xBioMaxKgPerM2))
  );
  // Closed anaerobic Pathway 1 electron balance (SCI-07):
  // f_far + f_growth === 1 strictly within Pathway 1 (f_an,e = 1 - y_eff, f_growth = y_eff).
  // All non-Faradaic COD losses route explicitly through Pathways 2 (aerobic O2) & 3 (competing anaerobic).
  const yEff = Math.min(0.9, Math.max(0, yE * growthHeadroom));
  const fAnEet = 1 - yEff;
  const qMaxPerS = Math.max(0, config.maxUptakeRatePerS);

  const jLimO2Apm2 = transport.jLimO2Apm2 * o2TransScale;

  // Faradaic conversion constant (4F / M_O2 = 1.20607e7 C/kg COD)
  const coulombsPerKgCod =
    (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
    PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;

  // L2: Coupled 1D porous-anode reaction-diffusion-conduction FVM (S, C_O2, φ_s, φ_l) + cathode ORR/GDL + R_ext
  if (config.fidelity === 'L2') {
    const vLiqM3 = Math.max(1e-9, porousGeom.anodeLiquidWorkingVolumeM3);
    const isAbiotic = xSuspKgPerM3 <= 0 && xBioActKgPerM2 <= 0;
    const biofilmThicknessM = isAbiotic
      ? 0
      : computeBiofilmThicknessM(xBioActKgPerM2, xBioInactKgPerM2);
    const activeBiofilmRatio = isAbiotic
      ? 0
      : Math.min(1.5, xBioActKgPerM2 / DEVELOPED_REFERENCE_ACTIVE_BIOFILM_KG_PER_M2);

    const sNernstL2 = Math.max(
      PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_FLOOR_KG_PER_M3,
      sDonorKgPerM3
    );
    const anodeEqSheVL2 =
      anodeEqAtRefSheV -
      anodeNernstRtOverNf *
        Math.log(sNernstL2 / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3) +
      nernstProductShiftV;
    const eRevL2 = Math.max(0, cathodeEquilibriumPotentialSheV - anodeEqSheVL2);

    const l2 = solveL2PorousAnodeOperatingPoint({
      meshNodes: l2MeshNodes,
      // Electrode couple (not the raw feed) sets E_an,eq inside the L2 solver as well.
      substrateType: electrodeCouple.couple,
      productAcetateCodKgPerM3: sAcKgPerM3,
      donorCodStoichFactor: electrodeCouple.donorCodPerEetCod,
      anodeThicknessM: porousGeom.anodeThicknessM,
      anodeActiveFaces: config.anodeActiveFaces ?? 1,
      anodeCollectorGeometry: config.anodeCollectorGeometry ?? 'back_plate',
      anodeAreaM2: anodeArea,
      cathodeAreaM2: cathodeArea,
      effectiveSurfaceGapM: porousGeom.effectiveSurfaceGapM,
      temperatureK: config.temperatureK,
      anolytePh,
      externalResistanceOhm: config.externalResistanceOhm,
      externalOhmicResistanceOhm: rOhmic,
      electrolyteConductivitySPerM: effectiveConductivity,
      bulkCodKgPerM3: sDonorKgPerM3,
      halfSaturationCodKgPerM3: config.halfSaturationCodKgPerM3,
      maxUptakeRatePerS: qMaxPerS,
      attachedActiveBiofilmKgPerM2: xBioActKgPerM2,
      biofilmThicknessM,
      activeBiofilmRatio,
      acclimationFraction: acclim,
      substrateCompatibilityFactor: subCompat,
      microbeActivity,
      surfaceBioFactor,
      treatmentBioFactor,
      tempFactor,
      phFactor,
      anodeI0Base,
      anodeAlpha,
      anodeThermalActivation,
      fAnEet,
      aerobicHeterotrophFraction: aerFrac,
      aerobicSubstrateFactor: aerSubFactor,
      kiO2MolPerM3,
      hasMembraneSeparator,
      isAbiotic,
      anodeEquilibriumPotentialSheV: anodeEqSheVL2,
      cathodeEquilibriumPotentialSheV,
      cSatLiqMolPerM3: transport.cSatLiqMolPerM3,
      kCrossoverMPerS: transport.kCrossoverMPerS,
      jLimO2Apm2: transport.jLimO2Apm2,
      isCoatedCatalyst,
      fLoad,
      supportI0Eff,
      catI0Eff,
      supportAlphaEff,
      catAlphaEff,
      effectiveCathodeAlpha,
      porousProps,
      relief,
      workspace: l2Workspace,
      includeProfile: includeL2Profile,
      includeDifferentialResistance: includeDifferentialResistance ?? includeL2Profile,
    });

    const jAnode = l2.currentA / anodeArea;
    const jCathode = l2.currentA / cathodeArea;
    const cClRatio = Math.max(0, 1 - jCathode / Math.max(1e-12, jLimO2Apm2));
    const nO2Orr = l2.currentA / (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY);
    const nO2CrossCat = transport.kCrossoverMPerS * transport.cSatLiqMolPerM3 * cClRatio * cathodeArea;

    // Exact closed 3-pathway COD balance in L2 (f_far + f_growth === 1 in Pathway 1; CE_inst + Y_inst <= 1)
    const codFaradaicKgPerS = l2.currentA > 0 ? l2.currentA / coulombsPerKgCod : 0;
    const codBiofilmGrowthKgPerS = (yEff / fAnEet) * codFaradaicKgPerS;
    const codElectrogenicKgPerS = codFaradaicKgPerS + codBiofilmGrowthKgPerS;

    const bulkAerCapKgPerS =
      !isAbiotic && aerFrac > 0
        ? BASE_AEROBIC_HETEROTROPH_QMAX_PER_S *
          aerFrac *
          aerSubFactor *
          (xSuspKgPerM3 * vLiqM3) *
          monodAerobic *
          tempFactor *
          phFactor
        : 0;
    const remainingO2CodKgPerS = Math.max(
      0,
      PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG * nO2CrossCat - l2.porousAerobicCodKgPerS
    );
    const codAerobicTotalKgPerS =
      l2.porousAerobicCodKgPerS + Math.min(bulkAerCapKgPerS, remainingO2CodKgPerS);

    const nonEetMassL2Kg = isAbiotic
      ? 0
      : xSuspKgPerM3 * vLiqM3 + xBioActKgPerM2 * anodeArea * 0.25;
    const codNonEetL2KgPerS =
      nonEetRateBase * nonEetSubFactor * nonEetMassL2Kg * monod * fermTempFactor * fermPhFactor;

    const codAnaerobicL2KgPerS = codElectrogenicKgPerS + codNonEetL2KgPerS;
    const codTotalL2KgPerS = codAnaerobicL2KgPerS + codAerobicTotalKgPerS;
    const codUptakeRateL2KgPerM3S = codTotalL2KgPerS / vLiqM3;

    const rCodEetMaxL2KgPerS = l2.electronSupplyBoundA / (fAnEet * coulombsPerKgCod);
    const maxDenomL2KgPerS = rCodEetMaxL2KgPerS + codAerobicTotalKgPerS + codNonEetL2KgPerS;
    const effectiveCeCeilingL2 =
      maxDenomL2KgPerS > 1e-18 ? (fAnEet * rCodEetMaxL2KgPerS) / maxDenomL2KgPerS : fAnEet;

    const instantaneousCeL2 =
      codTotalL2KgPerS > 1e-18
        ? Math.min(1, Math.max(0, codFaradaicKgPerS / codTotalL2KgPerS))
        : 0;
    const instantaneousYieldL2 =
      codTotalL2KgPerS > 1e-18
        ? Math.min(1, Math.max(0, codBiofilmGrowthKgPerS / codTotalL2KgPerS))
        : 0;

    return {
      voltageV: l2.terminalVoltageV,
      currentA: l2.currentA,
      powerW: l2.powerW,
      currentDensityApm2: jAnode,
      anodeCurrentDensityApm2: jAnode,
      cathodeCurrentDensityApm2: jCathode,
      powerDensityWpm2: l2.powerW / anodeArea,
      cathodePowerDensityWpm2: l2.powerW / cathodeArea,
      volumetricPowerDensityWPerM3: l2.powerW / vLiqM3,
      codUptakeRateKgPerM3S: codUptakeRateL2KgPerM3S,
      electronSupplyBoundA: l2.electronSupplyBoundA,
      activationLossV: l2.anodeBvActivationLossV + l2.cathodeActivationLossV,
      anodeActivationLossV: l2.anodeTotalOverpotentialV,
      anodeTotalOverpotentialV: l2.anodeTotalOverpotentialV,
      anodeBvActivationLossV: l2.anodeBvActivationLossV,
      anodePorousMatrixOhmicLossV: l2.anodePorousMatrixOhmicLossV,
      anodePorousIonicLossV: l2.anodePorousIonicLossV,
      anodePoreConcentrationLossV: l2.anodePoreConcentrationLossV,
      cathodeActivationLossV: l2.cathodeActivationLossV,
      ohmicLossV: l2.externalOhmicLossV,
      concentrationLossV: l2.cathodeConcentrationLossV,
      cathodeOverpotentialV: l2.cathodeActivationLossV + l2.cathodeConcentrationLossV,
      cathodeTafelSlopeMvPerDec,
      cathodeLimitingCurrentDensityApm2: jLimO2Apm2,
      oxygenOrrFluxMolPerS: nO2Orr,
      oxygenCrossoverFluxMolPerS: Math.max(nO2CrossCat, l2.porousO2ConsumedMolPerS),
      aerobicCodSinkKgPerS: codAerobicTotalKgPerS,
      anaerobicCodAvailableKgPerS: codAnaerobicL2KgPerS,
      codFluxElectrogenicKgPerS: codElectrogenicKgPerS,
      codFluxFaradaicKgPerS: codFaradaicKgPerS,
      codFluxBiofilmGrowthKgPerS: codBiofilmGrowthKgPerS,
      codFluxAerobicCrossoverKgPerS: codAerobicTotalKgPerS,
      codFluxCompetingAnaerobicKgPerS: codNonEetL2KgPerS,
      codFluxAcetateAccumulationKgPerS:
        (electrodeCouple.donorCodPerEetCod - 1) * codElectrogenicKgPerS,
      substrateCompatibilityFactor: subCompat,
      oxygenInhibitionFactor: l2.meanOxygenInhibitionFactor,
      anodeBulkO2MolPerM3: l2.cO2FaceMolPerM3,
      instantaneousYieldFraction: instantaneousYieldL2,
      reversibleVoltageV: eRevL2,
      anodeEquilibriumPotentialSheV: anodeEqSheVL2,
      cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: l2.anodeOperatingPotentialSheV,
      cathodeOperatingPotentialSheV: l2.cathodeOperatingPotentialSheV,
      referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicResistanceOhm: rOhmic,
      apparentInternalResistanceOhm: computeApparentResistanceOhm(
        eRevL2,
        l2.terminalVoltageV,
        l2.currentA,
        l2.solverStatus
      ),
      differentialPolarizationResistanceOhm: l2.differentialPolarizationResistanceOhm,
      porousAnodeOhmicEquivalentOhm:
        l2.currentA > 1e-12 &&
        l2.solverStatus !== 'open_circuit' &&
        l2.solverStatus !== 'no_feasible_solution'
          ? (l2.anodePorousMatrixOhmicLossV + l2.anodePorousIonicLossV) / l2.currentA
          : null,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRevL2,
        terminalVoltageV: l2.terminalVoltageV,
        anodeActivationLossV: l2.anodeTotalOverpotentialV,
        anodeTotalOverpotentialV: l2.anodeTotalOverpotentialV,
        anodeBvActivationLossV: l2.anodeBvActivationLossV,
        anodePorousMatrixOhmicLossV: l2.anodePorousMatrixOhmicLossV,
        anodePorousIonicLossV: l2.anodePorousIonicLossV,
        anodePoreConcentrationLossV: l2.anodePoreConcentrationLossV,
        cathodeActivationLossV: l2.cathodeActivationLossV,
        ohmicLossV: l2.externalOhmicLossV,
        concentrationLossV: l2.cathodeConcentrationLossV,
        voltageBalanceResidualV: l2.voltageBalanceResidualV,
      },
      effectiveCeCeiling: effectiveCeCeilingL2,
      instantaneousCe: instantaneousCeL2,
      l2Profile: l2.profile,
      solverStatus: l2.solverStatus,
    };
  }

  // Uninhibited attached electrogenic biofilm COD oxidation capacity [kg COD/s] (SCI-03: live config.maxUptakeRatePerS!)
  const rCodEetMaxUninhibitedKgPerS =
    qMaxPerS *
    microbeActivity *
    surfaceBioFactor *
    subCompat *
    acclim *
    xBioActKgPerM2 *
    anodeArea *
    monod *
    tempFactor *
    phFactor *
    supplyScale;

  // Pathway 2 capacity: aerobic heterotrophic O2-crossover scavenging (0 for strict anaerobes)
  const activeTotalMassKg = xSuspKgPerM3 * volumeM3 + xBioActKgPerM2 * anodeArea;
  const rCodAerCapKgPerS =
    aerFrac > 0
      ? BASE_AEROBIC_HETEROTROPH_QMAX_PER_S *
        aerFrac *
        aerSubFactor *
        activeTotalMassKg *
        monodAerobic *
        tempFactor *
        phFactor
      : 0;

  // Pathway 3: Competing anaerobic non-EET COD flux (fermentation / methanogenesis) [kg COD/s]
  const nonEetMassKg = xSuspKgPerM3 * volumeM3 + xBioActKgPerM2 * anodeArea * 0.25;
  const codNonEetKgPerS =
    nonEetRateBase * nonEetSubFactor * nonEetMassKg * monod * fermTempFactor * fermPhFactor;

  /**
   * Stoichiometrically closed 3-pathway COD & O2 balance at a candidate cell current I [A]:
   * - Pathway 1 (Electrogenic EET): ṁ_far = M_O2·I/(4F) (strictly 0 at OCV), ṁ_eet = ṁ_far / fAnEet,
   *   ṁ_growth,e = Y_e · ṁ_eet · headroom (since fAnEet <= 1 - Y_e, CE_inst + Y_inst <= 1 ALWAYS!)
   * - Pathway 2 (Aerobic O2 crossover): ṁ_aer = min(r_aer_cap, M_O2·ṅ_O2,cross) (0 for strict anaerobes;
   *   unscavenged residual O2 inhibits anaerobic electrogens via K_I / (K_I + C_O2,an))
   * - Pathway 3 (Competing anaerobic non-EET): fermentation / methanogenesis in consortium/bulk
   */
  const calcPathwaysAndBounds = (iA: number) => {
    const jC = iA / cathodeArea;
    const cClRatio = Math.max(0, 1 - jC / Math.max(1e-12, jLimO2Apm2));
    const nO2Orr = iA / (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY);
    const nO2Cross = transport.kCrossoverMPerS * transport.cSatLiqMolPerM3 * cClRatio * cathodeArea;

    const codAerobicKgPerS = Math.min(
      rCodAerCapKgPerS,
      PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG * nO2Cross
    );
    const nO2Scavenged = codAerobicKgPerS / PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;
    const nO2Residual = Math.max(0, nO2Cross - nO2Scavenged);
    const anodeBulkO2MolPerM3 = nO2Residual / o2DenomM3PerS;
    const fO2Inh = kiO2MolPerM3 / (kiO2MolPerM3 + anodeBulkO2MolPerM3);

    const rCodEetMaxKgPerS = rCodEetMaxUninhibitedKgPerS * fO2Inh;
    const iSupplyA = Math.max(0, fAnEet * coulombsPerKgCod * rCodEetMaxKgPerS);

    const codFaradaicKgPerS = iA > 0 ? iA / coulombsPerKgCod : 0;
    const codBiofilmGrowthKgPerS = (yEff / fAnEet) * codFaradaicKgPerS;
    const codElectrogenicKgPerS = codFaradaicKgPerS + codBiofilmGrowthKgPerS;

    const codAnaerobicKgPerS = codElectrogenicKgPerS + codNonEetKgPerS;
    const codTotalKgPerS = codAnaerobicKgPerS + codAerobicKgPerS;
    const codUptakeRateKgPerM3S = codTotalKgPerS / volumeM3;

    const maxDenomKgPerS = rCodEetMaxKgPerS + codAerobicKgPerS + codNonEetKgPerS;
    const ceCeiling =
      maxDenomKgPerS > 1e-18 ? (fAnEet * rCodEetMaxKgPerS) / maxDenomKgPerS : fAnEet;
    const instantaneousCe =
      codTotalKgPerS > 1e-18 ? Math.min(1, Math.max(0, codFaradaicKgPerS / codTotalKgPerS)) : 0;
    const instantaneousYieldFraction =
      codTotalKgPerS > 1e-18
        ? Math.min(1, Math.max(0, codBiofilmGrowthKgPerS / codTotalKgPerS))
        : 0;

    return {
      nO2Orr,
      nO2Cross,
      anodeBulkO2MolPerM3,
      fO2Inh,
      rCodEetMaxKgPerS,
      iSupplyA,
      codFaradaicKgPerS,
      codElectrogenicKgPerS,
      codBiofilmGrowthKgPerS,
      codAerobicKgPerS,
      codNonEetKgPerS,
      codAnaerobicKgPerS,
      codTotalKgPerS,
      codUptakeRateKgPerM3S,
      ceCeiling,
      instantaneousCe,
      instantaneousYieldFraction,
    };
  };

  // Explicit half-cell Nernst thermodynamics vs SHE & Ag/AgCl (precomputed T/pH/pO2 terms; zero per-substep GC)
  const sNernstL1 = Math.max(
    PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_FLOOR_KG_PER_M3,
    sDonorKgPerM3
  );
  const anodeEquilibriumPotentialSheVVal =
    anodeEqAtRefSheV -
    anodeNernstRtOverNf *
      Math.log(sNernstL1 / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3) +
    nernstProductShiftV;
  const eRev = Math.max(0, cathodeEquilibriumPotentialSheV - anodeEquilibriumPotentialSheVVal);

  const o2Zero = calcPathwaysAndBounds(0);

  if (!Number.isFinite(config.externalResistanceOhm)) {
    return {
      voltageV: eRev,
      currentA: 0,
      powerW: 0,
      currentDensityApm2: 0,
      anodeCurrentDensityApm2: 0,
      cathodeCurrentDensityApm2: 0,
      powerDensityWpm2: 0,
      cathodePowerDensityWpm2: 0,
      volumetricPowerDensityWPerM3: 0,
      codUptakeRateKgPerM3S: o2Zero.codUptakeRateKgPerM3S,
      electronSupplyBoundA: o2Zero.iSupplyA,
      activationLossV: 0,
      anodeActivationLossV: 0,
      anodeTotalOverpotentialV: 0,
      anodeBvActivationLossV: 0,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV: 0,
      concentrationLossV: 0,
      cathodeOverpotentialV: 0,
      cathodeTafelSlopeMvPerDec,
      cathodeLimitingCurrentDensityApm2: jLimO2Apm2,
      oxygenOrrFluxMolPerS: 0,
      oxygenCrossoverFluxMolPerS: o2Zero.nO2Cross,
      aerobicCodSinkKgPerS: o2Zero.codAerobicKgPerS,
      anaerobicCodAvailableKgPerS: o2Zero.codAnaerobicKgPerS,
      codFluxElectrogenicKgPerS: 0,
      codFluxFaradaicKgPerS: 0,
      codFluxBiofilmGrowthKgPerS: 0,
      codFluxAerobicCrossoverKgPerS: o2Zero.codAerobicKgPerS,
      codFluxCompetingAnaerobicKgPerS: o2Zero.codNonEetKgPerS,
      codFluxAcetateAccumulationKgPerS: 0,
      substrateCompatibilityFactor: subCompat,
      oxygenInhibitionFactor: o2Zero.fO2Inh,
      anodeBulkO2MolPerM3: o2Zero.anodeBulkO2MolPerM3,
      instantaneousYieldFraction: 0,
      reversibleVoltageV: eRev,
      anodeEquilibriumPotentialSheV: anodeEquilibriumPotentialSheVVal,
      cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: anodeEquilibriumPotentialSheVVal,
      cathodeOperatingPotentialSheV: cathodeEquilibriumPotentialSheV,
      referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicResistanceOhm: rOhmic,
      apparentInternalResistanceOhm: null,
      differentialPolarizationResistanceOhm: null,
      porousAnodeOhmicEquivalentOhm: null,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRev,
        terminalVoltageV: eRev,
        anodeActivationLossV: 0,
        anodeTotalOverpotentialV: 0,
        anodeBvActivationLossV: 0,
        anodePorousMatrixOhmicLossV: 0,
        anodePorousIonicLossV: 0,
        anodePoreConcentrationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        voltageBalanceResidualV: 0,
      },
      effectiveCeCeiling: o2Zero.ceCeiling,
      instantaneousCe: 0,
      l2Profile: null,
      solverStatus: 'open_circuit',
    };
  }

  // Anode effective exchange current density base [A/m²] (operating-point f_O2,inh(I) coupled dynamically below):
  // Strictly provenanced bioAccessibleAreaFactor (NEVER √BET) + thermally-bounded Arrhenius activation
  // coupled smoothly to attached active biofilm, acclimation, substrate compatibility, pH, and operating O2 inhibition.
  const biofilmActiveFraction = Math.min(
    1.5,
    Math.max(1e-4, xBioActKgPerM2 / DEVELOPED_REFERENCE_ACTIVE_BIOFILM_KG_PER_M2)
  );
  const bioElectroActivityUninhibited =
    biofilmActiveFraction *
    Math.max(0.05, acclim) *
    Math.max(1e-4, subCompat) *
    microbeActivity *
    phFactor;
  const i0AnodePreBioApm2 =
    anodeI0Base *
    anodeAccessibleFactor *
    PHYSICAL_CONSTANTS.BIOFILM_MULTILAYER_I0_FACTOR *
    anodeThermalActivation;

  // Cathodic O2 transport limiting current [A] scales strictly with cathodeAreaM2 (NEVER anode area or BET!)
  const iTransportMaxA = jLimO2Apm2 * cathodeArea * TRANSPORT_PLATEAU_FRACTION;

  // Exact O(1) closed-form first crossing of I = I_supply(I) = I_max0 * K_I / (K_I + max(0, a - b*I))
  // on [0, iTransportMaxA], closing currentA <= electronSupplyBoundA to machine precision (< 1e-14).
  const iBioUninhibitedMaxA = Math.max(0, fAnEet * coulombsPerKgCod * rCodEetMaxUninhibitedKgPerS);
  const iLimRawA = jLimO2Apm2 * cathodeArea;
  const cO2CrossZeroMolPerM3 =
    (transport.kCrossoverMPerS * transport.cSatLiqMolPerM3 * cathodeArea) / o2DenomM3PerS;
  const cO2ScavCapMolPerM3 =
    rCodAerCapKgPerS / (PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG * o2DenomM3PerS);
  const aO2 = cO2CrossZeroMolPerM3 - cO2ScavCapMolPerM3;
  const bO2 = iLimRawA > 1e-15 ? cO2CrossZeroMolPerM3 / iLimRawA : 0;

  let iSupplyFixedA: number;
  if (iBioUninhibitedMaxA <= 0) {
    iSupplyFixedA = 0;
  } else if (aO2 <= 0) {
    iSupplyFixedA = iBioUninhibitedMaxA;
  } else if (bO2 <= 1e-18) {
    iSupplyFixedA = iBioUninhibitedMaxA * (kiO2MolPerM3 / (kiO2MolPerM3 + aO2));
  } else {
    const iScavA = aO2 / bO2;
    const disc = (kiO2MolPerM3 + aO2) * (kiO2MolPerM3 + aO2) - 4 * bO2 * iBioUninhibitedMaxA * kiO2MolPerM3;
    if (disc >= 0) {
      // Citardauq form avoids catastrophic cancellation as bO2 -> 0
      const iRoot = (2 * iBioUninhibitedMaxA * kiO2MolPerM3) / (kiO2MolPerM3 + aO2 + Math.sqrt(disc));
      if (iRoot >= 0 && iRoot <= Math.min(iTransportMaxA, iScavA)) {
        iSupplyFixedA = iRoot;
      } else {
        iSupplyFixedA = iBioUninhibitedMaxA;
      }
    } else {
      iSupplyFixedA = iBioUninhibitedMaxA;
    }
  }

  const isTransportBound = iTransportMaxA <= iSupplyFixedA;
  let iUpperA = Math.min(iTransportMaxA, iSupplyFixedA);
  // Guard IEEE-754 last-bit rounding so solved current never exceeds electronSupplyBoundA even by 1 ULP
  if (!isTransportBound && iUpperA > 0) {
    const supAtUpper = calcPathwaysAndBounds(iUpperA).iSupplyA;
    if (iUpperA > supAtUpper) {
      iUpperA = Math.max(0, Math.min(supAtUpper, iUpperA * (1 - 1e-14)));
    }
  }

  if (iUpperA <= 1e-12 || eRev <= 1e-9) {
    const cappedStatus: SolverStatus =
      eRev <= 1e-9
        ? 'no_feasible_solution'
        : isTransportBound
          ? 'transport_limited'
          : 'supply_limited';
    return {
      voltageV: 0,
      currentA: 0,
      powerW: 0,
      currentDensityApm2: 0,
      anodeCurrentDensityApm2: 0,
      cathodeCurrentDensityApm2: 0,
      powerDensityWpm2: 0,
      cathodePowerDensityWpm2: 0,
      volumetricPowerDensityWPerM3: 0,
      codUptakeRateKgPerM3S: o2Zero.codUptakeRateKgPerM3S,
      electronSupplyBoundA: o2Zero.iSupplyA,
      activationLossV: 0,
      anodeActivationLossV: 0,
      anodeTotalOverpotentialV: 0,
      anodeBvActivationLossV: 0,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV: 0,
      concentrationLossV: 0,
      cathodeOverpotentialV: 0,
      cathodeTafelSlopeMvPerDec,
      cathodeLimitingCurrentDensityApm2: jLimO2Apm2,
      oxygenOrrFluxMolPerS: 0,
      oxygenCrossoverFluxMolPerS: o2Zero.nO2Cross,
      aerobicCodSinkKgPerS: o2Zero.codAerobicKgPerS,
      anaerobicCodAvailableKgPerS: o2Zero.codAnaerobicKgPerS,
      codFluxElectrogenicKgPerS: 0,
      codFluxFaradaicKgPerS: 0,
      codFluxBiofilmGrowthKgPerS: 0,
      codFluxAerobicCrossoverKgPerS: o2Zero.codAerobicKgPerS,
      codFluxCompetingAnaerobicKgPerS: o2Zero.codNonEetKgPerS,
      codFluxAcetateAccumulationKgPerS: 0,
      substrateCompatibilityFactor: subCompat,
      oxygenInhibitionFactor: o2Zero.fO2Inh,
      anodeBulkO2MolPerM3: o2Zero.anodeBulkO2MolPerM3,
      instantaneousYieldFraction: 0,
      reversibleVoltageV: eRev,
      anodeEquilibriumPotentialSheV: anodeEquilibriumPotentialSheVVal,
      cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: anodeEquilibriumPotentialSheVVal,
      cathodeOperatingPotentialSheV: cathodeEquilibriumPotentialSheV,
      referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicResistanceOhm: rOhmic,
      apparentInternalResistanceOhm: null,
      differentialPolarizationResistanceOhm: null,
      porousAnodeOhmicEquivalentOhm: null,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRev,
        terminalVoltageV: 0,
        anodeActivationLossV: 0,
        anodeTotalOverpotentialV: 0,
        anodeBvActivationLossV: 0,
        anodePorousMatrixOhmicLossV: 0,
        anodePorousIonicLossV: 0,
        anodePoreConcentrationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        voltageBalanceResidualV: eRev,
      },
      effectiveCeCeiling: o2Zero.ceCeiling,
      instantaneousCe: 0,
      l2Profile: null,
      solverStatus: cappedStatus,
    };
  }

  let lastRawEtaAnodeV = warmStart?.rawEtaAnodeV;
  let lastRawEtaCathodeV = warmStart?.rawEtaCathodeV;

  const computeLosses = (iA: number) => {
    const jAnode = iA / anodeArea;
    const jCathode = iA / cathodeArea;
    // Evaluate anode exchange current density at the self-consistent operating O2 inhibition f_O2,inh(I)
    // rather than freezing at OCV (I = 0), so cathode O2 consumption under load relieves anodic O2 inhibition.
    const cO2AtI = Math.max(0, aO2 - bO2 * iA);
    const fO2InhAtI = kiO2MolPerM3 / (kiO2MolPerM3 + cO2AtI);
    const rawBioElectroAtI = bioElectroActivityUninhibited * fO2InhAtI;
    const bioElectroAtI = Math.max(1e-4, rawBioElectroAtI);
    const rawI0AnodeAtI = i0AnodePreBioApm2 * bioElectroAtI;
    const i0AnodeAtI = Math.max(1e-12, rawI0AnodeAtI);
    const i0AnodeO2Active = cO2AtI > 0 && bO2 > 0 && rawBioElectroAtI > 1e-4 && rawI0AnodeAtI > 1e-12;
    const dLnI0AnodeDI = i0AnodeO2Active ? bO2 / (kiO2MolPerM3 + cO2AtI) : 0;

    const rawEtaAnode = Kinetics.invertAsymmetricButlerVolmer(
      jAnode,
      i0AnodeAtI,
      anodeAlpha,
      config.temperatureK,
      lastRawEtaAnodeV
    );
    lastRawEtaAnodeV = rawEtaAnode;
    const etaAnode = rawEtaAnode * anodeActScale;
    const rawEtaCathode = isCoatedCatalyst
      ? Kinetics.invertParallelCathodeButlerVolmer(
          jCathode,
          supportI0Eff,
          supportAlphaEff,
          catI0Eff,
          catAlphaEff,
          fLoad,
          config.temperatureK,
          lastRawEtaCathodeV
        )
      : Kinetics.invertAsymmetricButlerVolmer(
          jCathode,
          catI0Eff,
          catAlphaEff,
          config.temperatureK,
          lastRawEtaCathodeV
        );
    lastRawEtaCathodeV = rawEtaCathode;
    const etaCathode = rawEtaCathode * cathodeActScale;
    const etaOhm = iA * rOhmic;
    const ratioO2 = Math.min(TRANSPORT_PLATEAU_FRACTION, jCathode / Math.max(1e-12, jLimO2Apm2));
    const etaConc =
      -((PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) /
        (effectiveCathodeAlpha * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(1 - ratioO2);
    return {
      etaAnode,
      rawEtaAnode,
      i0AnodeAtI,
      dLnI0AnodeDI,
      etaCathode,
      rawEtaCathode,
      etaOhm,
      etaConc,
    };
  };

  // Residual f(I) = E_rev - losses(I) - I * R_ext. Strictly decreasing in I, with f(0) === eRev > 0.
  const residual = (iA: number): number => {
    const { etaAnode, etaCathode, etaOhm, etaConc } = computeLosses(iA);
    return eRev - etaAnode - etaCathode - etaOhm - etaConc - iA * config.externalResistanceOhm;
  };

  let solvedI: number;
  let status: SolverStatus = 'ok';
  let solvedLosses: { etaAnode: number; etaCathode: number; etaOhm: number; etaConc: number } | null =
    null;

  // Safeguarded Newton-Raphson with warm-start guess & lazy upper-bound check
  // (f(I) is strictly decreasing with f(0) = eRev > 0, so the root in [0, iUpperA] is unique to < 1e-13)
  const fThermo = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK);
  const invFThermo = 1 / fThermo;
  const concPrefactor = invFThermo / effectiveCathodeAlpha;
  const rTotalLinear = rOhmic + config.externalResistanceOhm;
  const i0CatEffScaled = isCoatedCatalyst ? fLoad * catI0Eff : catI0Eff;

  let lo = 0;
  let hi = iUpperA;
  let curr: number;
  let cappedAtUpper = false;
  let hiVerifiedNegative = false;

  const initialCurrentGuessA = warmStart?.currentA;
  if (
    initialCurrentGuessA !== undefined &&
    initialCurrentGuessA > 0 &&
    initialCurrentGuessA < iUpperA
  ) {
    // Start directly at warm-start guess; only evaluate residual(iUpperA) lazily if Newton pushes past iUpperA.
    curr = initialCurrentGuessA;
  } else {
    const fUpper = residual(iUpperA);
    if (fUpper >= 0) {
      cappedAtUpper = true;
      curr = iUpperA;
    } else {
      hiVerifiedNegative = true;
      curr = Math.min(hi * 0.5, Math.max(lo, (eRev * 0.5) / Math.max(1e-6, rTotalLinear)));
      if (!(curr > lo && curr < hi)) curr = 0.5 * (lo + hi);
    }
  }

  if (!cappedAtUpper) {
    for (let iter = 0; iter < 48; iter++) {
      const {
        etaAnode,
        rawEtaAnode,
        i0AnodeAtI,
        dLnI0AnodeDI,
        etaCathode,
        rawEtaCathode,
        etaOhm,
        etaConc,
      } = computeLosses(curr);
      const rVal = eRev - etaAnode - etaCathode - etaOhm - etaConc - curr * config.externalResistanceOhm;
      if (Math.abs(rVal) <= 1e-13 * Math.max(1, eRev)) {
        lo = curr;
        hi = curr;
        solvedLosses = { etaAnode, etaCathode, etaOhm, etaConc };
        break;
      }
      if (rVal > 0) {
        lo = curr;
      } else {
        hi = curr;
        hiVerifiedNegative = true;
      }
      if (hiVerifiedNegative && hi - lo <= 1e-13 * Math.max(1, hi)) break;

      const ePosA = Math.exp(anodeAlpha * fThermo * rawEtaAnode);
      const eNegA = Math.exp(-(1 - anodeAlpha) * fThermo * rawEtaAnode);
      const dJdEtaA = fThermo * i0AnodeAtI * (anodeAlpha * ePosA + (1 - anodeAlpha) * eNegA);
      const jAnodeAtI = curr / anodeArea;
      const dEtaAdI =
        (anodeActScale * (1 / anodeArea - jAnodeAtI * dLnI0AnodeDI)) / Math.max(1e-15, dJdEtaA);

      let dJdEtaC: number;
      if (isCoatedCatalyst && i0CatEffScaled > 0) {
        const ePosS = Math.exp(supportAlphaEff * fThermo * rawEtaCathode);
        const eNegS = Math.exp(-(1 - supportAlphaEff) * fThermo * rawEtaCathode);
        const ePosC = Math.exp(catAlphaEff * fThermo * rawEtaCathode);
        const eNegC = Math.exp(-(1 - catAlphaEff) * fThermo * rawEtaCathode);
        dJdEtaC =
          fThermo *
          (supportI0Eff * (supportAlphaEff * ePosS + (1 - supportAlphaEff) * eNegS) +
            i0CatEffScaled * (catAlphaEff * ePosC + (1 - catAlphaEff) * eNegC));
      } else {
        const activeI0 = isCoatedCatalyst ? supportI0Eff : catI0Eff;
        const activeA = isCoatedCatalyst ? supportAlphaEff : catAlphaEff;
        const ePos = Math.exp(activeA * fThermo * rawEtaCathode);
        const eNeg = Math.exp(-(1 - activeA) * fThermo * rawEtaCathode);
        dJdEtaC = fThermo * activeI0 * (activeA * ePos + (1 - activeA) * eNeg);
      }
      const dEtaCdI = cathodeActScale / Math.max(1e-15, cathodeArea * dJdEtaC);

      const jC = curr / cathodeArea;
      const denomConc = Math.max(
        1e-12,
        jLimO2Apm2 * (1 - Math.min(TRANSPORT_PLATEAU_FRACTION, jC / Math.max(1e-12, jLimO2Apm2)))
      );
      const dEtaConcDI = concPrefactor / (cathodeArea * denomConc);

      const dfdI = -(dEtaAdI + dEtaCdI + dEtaConcDI + rTotalLinear);
      const next = dfdI < -1e-12 ? curr - rVal / dfdI : 0.5 * (lo + hi);

      if (!hiVerifiedNegative && (next >= iUpperA || iter === 2)) {
        const fUpper = residual(iUpperA);
        if (fUpper >= 0) {
          cappedAtUpper = true;
          break;
        }
        hiVerifiedNegative = true;
      }

      curr = next > lo && next < hi ? next : 0.5 * (lo + hi);
    }
  }

  if (cappedAtUpper) {
    solvedI = iUpperA;
    status = isTransportBound ? 'transport_limited' : 'supply_limited';
  } else {
    solvedI = 0.5 * (lo + hi);
  }

  if (warmStart) {
    warmStart.currentA = solvedI > 0 ? solvedI : undefined;
    warmStart.rawEtaAnodeV = lastRawEtaAnodeV;
    warmStart.rawEtaCathodeV = lastRawEtaCathodeV;
  }

  const finalLosses = computeLosses(solvedI);
  const { etaAnode, etaCathode, etaOhm, etaConc } = solvedLosses ?? finalLosses;
  const terminalV = Math.max(0, solvedI * config.externalResistanceOhm);
  const powerW = terminalV * solvedI;
  const voltageBalanceResidualV = eRev - (terminalV + etaAnode + etaCathode + etaOhm + etaConc);
  const o2Solved = calcPathwaysAndBounds(solvedI);

  // Exact analytical differential polarization resistance -dV/dI = R_Ω + dη_an/dI + dη_cat/dI + dη_conc/dI [Ω]
  // Strictly computed at converged interior operating points (`solverStatus === 'ok'`); null at current-capped cliffs.
  let differentialPolarizationResistanceOhm: number | null = null;
  if (status === 'ok' && solvedI > 1e-12) {
    const ePosAFin = Math.exp(anodeAlpha * fThermo * finalLosses.rawEtaAnode);
    const eNegAFin = Math.exp(-(1 - anodeAlpha) * fThermo * finalLosses.rawEtaAnode);
    const dJdEtaAFin =
      fThermo * finalLosses.i0AnodeAtI * (anodeAlpha * ePosAFin + (1 - anodeAlpha) * eNegAFin);
    const dEtaAdIFin =
      (anodeActScale * (1 / anodeArea - (solvedI / anodeArea) * finalLosses.dLnI0AnodeDI)) /
      Math.max(1e-15, dJdEtaAFin);

    let dJdEtaCFin: number;
    if (isCoatedCatalyst && i0CatEffScaled > 0) {
      const ePosS = Math.exp(supportAlphaEff * fThermo * finalLosses.rawEtaCathode);
      const eNegS = Math.exp(-(1 - supportAlphaEff) * fThermo * finalLosses.rawEtaCathode);
      const ePosC = Math.exp(catAlphaEff * fThermo * finalLosses.rawEtaCathode);
      const eNegC = Math.exp(-(1 - catAlphaEff) * fThermo * finalLosses.rawEtaCathode);
      dJdEtaCFin =
        fThermo *
        (supportI0Eff * (supportAlphaEff * ePosS + (1 - supportAlphaEff) * eNegS) +
          i0CatEffScaled * (catAlphaEff * ePosC + (1 - catAlphaEff) * eNegC));
    } else {
      const activeI0 = isCoatedCatalyst ? supportI0Eff : catI0Eff;
      const activeA = isCoatedCatalyst ? supportAlphaEff : catAlphaEff;
      const ePos = Math.exp(activeA * fThermo * finalLosses.rawEtaCathode);
      const eNeg = Math.exp(-(1 - activeA) * fThermo * finalLosses.rawEtaCathode);
      dJdEtaCFin = fThermo * activeI0 * (activeA * ePos + (1 - activeA) * eNeg);
    }
    const dEtaCdIFin = cathodeActScale / Math.max(1e-15, cathodeArea * dJdEtaCFin);

    const jCFin = solvedI / cathodeArea;
    const denomConcFin = Math.max(
      1e-12,
      jLimO2Apm2 * (1 - Math.min(TRANSPORT_PLATEAU_FRACTION, jCFin / Math.max(1e-12, jLimO2Apm2)))
    );
    const dEtaConcDIFin = concPrefactor / (cathodeArea * denomConcFin);
    const rDiff = rOhmic + dEtaAdIFin + dEtaCdIFin + dEtaConcDIFin;
    if (Number.isFinite(rDiff) && rDiff > 0) {
      differentialPolarizationResistanceOhm = rDiff;
    }
  }

  const jAnode = solvedI / anodeArea;
  const jCathode = solvedI / cathodeArea;
  // Operating half-cell potentials vs SHE (eta_conc_a = 0 in L1; cathodic concentration enters cathode only)
  const anodeOperatingPotentialSheV = anodeEquilibriumPotentialSheVVal + etaAnode;
  const cathodeOperatingPotentialSheV = cathodeEquilibriumPotentialSheV - etaCathode - etaConc;

  return {
    voltageV: terminalV,
    currentA: solvedI,
    powerW,
    currentDensityApm2: jAnode,
    anodeCurrentDensityApm2: jAnode,
    cathodeCurrentDensityApm2: jCathode,
    powerDensityWpm2: powerW / anodeArea,
    cathodePowerDensityWpm2: powerW / cathodeArea,
    volumetricPowerDensityWPerM3: powerW / volumeM3,
    codUptakeRateKgPerM3S: o2Solved.codUptakeRateKgPerM3S,
    electronSupplyBoundA: o2Solved.iSupplyA,
    activationLossV: etaAnode + etaCathode,
    anodeActivationLossV: etaAnode,
    anodeTotalOverpotentialV: etaAnode,
    anodeBvActivationLossV: etaAnode,
    anodePorousMatrixOhmicLossV: 0,
    anodePorousIonicLossV: 0,
    anodePoreConcentrationLossV: 0,
    cathodeActivationLossV: etaCathode,
    ohmicLossV: etaOhm,
    concentrationLossV: etaConc,
    cathodeOverpotentialV: etaCathode + etaConc,
    cathodeTafelSlopeMvPerDec,
    cathodeLimitingCurrentDensityApm2: jLimO2Apm2,
    oxygenOrrFluxMolPerS: o2Solved.nO2Orr,
    oxygenCrossoverFluxMolPerS: o2Solved.nO2Cross,
    aerobicCodSinkKgPerS: o2Solved.codAerobicKgPerS,
    anaerobicCodAvailableKgPerS: o2Solved.codAnaerobicKgPerS,
    codFluxElectrogenicKgPerS: o2Solved.codElectrogenicKgPerS,
    codFluxFaradaicKgPerS: o2Solved.codFaradaicKgPerS,
    codFluxBiofilmGrowthKgPerS: o2Solved.codBiofilmGrowthKgPerS,
    codFluxAerobicCrossoverKgPerS: o2Solved.codAerobicKgPerS,
    codFluxCompetingAnaerobicKgPerS: o2Solved.codNonEetKgPerS,
    codFluxAcetateAccumulationKgPerS:
      (electrodeCouple.donorCodPerEetCod - 1) * o2Solved.codElectrogenicKgPerS,
    substrateCompatibilityFactor: subCompat,
    oxygenInhibitionFactor: o2Solved.fO2Inh,
    anodeBulkO2MolPerM3: o2Solved.anodeBulkO2MolPerM3,
    instantaneousYieldFraction: o2Solved.instantaneousYieldFraction,
    reversibleVoltageV: eRev,
    anodeEquilibriumPotentialSheV: anodeEquilibriumPotentialSheVVal,
    cathodeEquilibriumPotentialSheV,
    anodeOperatingPotentialSheV,
    cathodeOperatingPotentialSheV,
    referenceElectrodeAgAgClSheV,
    effectiveElectrolyteConductivitySPerM: effectiveConductivity,
    biologicalPhActivityFactor: phFactor,
    biologicalTempActivityFactor: tempFactor,
    effectiveInternalResistanceOhm: rOhmic,
    ohmicResistanceOhm: rOhmic,
    apparentInternalResistanceOhm: computeApparentResistanceOhm(eRev, terminalV, solvedI, status),
    differentialPolarizationResistanceOhm,
    porousAnodeOhmicEquivalentOhm: null,
    ohmicBreakdown,
    lossBreakdown: {
      reversibleVoltageV: eRev,
      terminalVoltageV: terminalV,
      anodeActivationLossV: etaAnode,
      anodeTotalOverpotentialV: etaAnode,
      anodeBvActivationLossV: etaAnode,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: etaCathode,
      ohmicLossV: etaOhm,
      concentrationLossV: etaConc,
      voltageBalanceResidualV,
    },
    effectiveCeCeiling: o2Solved.ceCeiling,
    instantaneousCe: o2Solved.instantaneousCe,
    l2Profile: null,
    solverStatus: status,
  };
}

/**
 * Builds an immutable snapshot with conservation diagnostics from current state and config.
 */
export function buildSnapshot(
  state: SimulationState,
  config: SimulationConfig,
  snapshotKind: SnapshotKind = 'experiment'
): SimulationSnapshot {
  const outputs = evaluateCircuit(state, config);
  const check = validateConfig(config);
  const warnings = [...check.warnings];
  if (outputs.solverStatus === 'no_feasible_solution') {
    warnings.push('no_feasible_solution');
  } else if (outputs.solverStatus === 'supply_limited') {
    warnings.push('supply_limited');
  } else if (outputs.solverStatus === 'transport_limited') {
    warnings.push('transport_limited');
  }
  const resolvedCouple = resolveAnodeElectrodeCouple(config);
  const accAcKgPerM3 = resolvedCouple.incompleteLactateToAcetate
    ? Math.min(Math.max(0, state.codKgPerM3), Math.max(0, state.accumulatedAcetateCodKgPerM3 ?? 0))
    : 0;
  const donorCodKgPerM3 = Math.max(0, state.codKgPerM3 - accAcKgPerM3);
  if (config.fidelity !== 'L0' && donorCodKgPerM3 <= 1e-9) {
    warnings.push('substrate_depleted_nernst_floor');
  }
  if (config.fidelity === 'L2' && outputs.l2Profile && !outputs.l2Profile.converged) {
    warnings.push('l2_solver_non_converged');
  }

  const porousGeom = computePorousElectrodeGeometry(
    config,
    resolveResearchOverrides(config.researchOverrides)
  );
  // L2 conserves COD strictly over the liquid working volume (V_chamber - V_material);
  // L0/L1 preserve chamber working volume V so anodeThicknessM remains strictly geometry-only in L1.
  const V =
    config.fidelity === 'L2'
      ? Math.max(1e-9, porousGeom.anodeLiquidWorkingVolumeM3)
      : config.anodeVolumeM3;
  const initialCodKg = config.initialCodKgPerM3 * V;
  const totalCodAvailableKg = initialCodKg + state.cumulativeCodInKg;
  const codRemovalFraction =
    totalCodAvailableKg > 1e-12
      ? Math.min(1, Math.max(0, state.cumulativeCodConsumedKg / totalCodAvailableKg))
      : 0;

  const coulombsPerKgCod =
    (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
    PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;
  const theoreticalChargeC = state.cumulativeCodConsumedKg * coulombsPerKgCod;
  const coulombicEfficiency =
    theoreticalChargeC > 1e-9
      ? Math.min(1, Math.max(0, state.cumulativeChargeC / theoreticalChargeC))
      : 0;

  // Mass conservation ledger: (S0*V + COD_in) - (S*V + COD_out + COD_consumed)
  const massBalanceResidualKg =
    initialCodKg +
    state.cumulativeCodInKg -
    (state.codKgPerM3 * V + state.cumulativeCodOutKg + state.cumulativeCodConsumedKg);

  const isAbiotic =
    state.biomassKgPerM3 <= 0 &&
    state.attachedActiveBiofilmKgPerM2 <= 0 &&
    state.attachedInactiveBiofilmKgPerM2 <= 0;
  const biofilmThicknessM = isAbiotic
    ? 0
    : computeBiofilmThicknessM(
        state.attachedActiveBiofilmKgPerM2,
        state.attachedInactiveBiofilmKgPerM2
      );
  const biofilmCoverage = isAbiotic
    ? 0
    : computeBiofilmCoverage(
        state.attachedActiveBiofilmKgPerM2,
        state.attachedInactiveBiofilmKgPerM2
      );

  const { anodeAreaM2 } = resolveElectrodeAreas(config);
  const areaToVolumeRatioPerM = anodeAreaM2 / Math.max(1e-9, V);

  return {
    snapshotKind,
    state: { ...state },
    outputs,
    powerDensityMWPerM2: outputs.powerDensityWpm2 * 1000,
    cathodePowerDensityMWPerM2: outputs.cathodePowerDensityWpm2 * 1000,
    volumetricPowerDensityWPerM3: outputs.volumetricPowerDensityWPerM3,
    anodeCurrentDensityApm2: outputs.anodeCurrentDensityApm2,
    cathodeCurrentDensityApm2: outputs.cathodeCurrentDensityApm2,
    cathodeTafelSlopeMvPerDec: outputs.cathodeTafelSlopeMvPerDec,
    cathodeLimitingCurrentDensityApm2: outputs.cathodeLimitingCurrentDensityApm2,
    oxygenOrrFluxMolPerS: outputs.oxygenOrrFluxMolPerS,
    oxygenCrossoverFluxMolPerS: outputs.oxygenCrossoverFluxMolPerS,
    cathodeOverpotentialV: outputs.cathodeOverpotentialV,
    anodeEquilibriumPotentialSheV: outputs.anodeEquilibriumPotentialSheV,
    cathodeEquilibriumPotentialSheV: outputs.cathodeEquilibriumPotentialSheV,
    anodeOperatingPotentialSheV: outputs.anodeOperatingPotentialSheV,
    cathodeOperatingPotentialSheV: outputs.cathodeOperatingPotentialSheV,
    referenceElectrodeAgAgClSheV: outputs.referenceElectrodeAgAgClSheV,
    effectiveElectrolyteConductivitySPerM: outputs.effectiveElectrolyteConductivitySPerM,
    biologicalPhActivityFactor: outputs.biologicalPhActivityFactor,
    biologicalTempActivityFactor: outputs.biologicalTempActivityFactor,
    codRemovalFraction,
    coulombicEfficiency,
    massBalanceResidualKg,
    voltageBalanceResidualV: outputs.lossBreakdown.voltageBalanceResidualV,
    biofilmCoverage,
    biofilmThicknessM,
    biofilmThicknessUm: biofilmThicknessM * 1e6,
    suspendedBiomassMgPerL: state.suspendedBiomassKgPerM3 * 1000,
    attachedActiveBiofilmGPerM2: state.attachedActiveBiofilmKgPerM2 * 1000,
    attachedInactiveBiofilmGPerM2: state.attachedInactiveBiofilmKgPerM2 * 1000,
    acclimationFraction: state.acclimationFraction,
    substrateCompatibilityFactor: outputs.substrateCompatibilityFactor,
    codFluxElectrogenicKgPerS: outputs.codFluxElectrogenicKgPerS,
    codFluxAerobicCrossoverKgPerS: outputs.codFluxAerobicCrossoverKgPerS,
    codFluxCompetingAnaerobicKgPerS: outputs.codFluxCompetingAnaerobicKgPerS,
    accumulatedAcetateCodKgPerM3: accAcKgPerM3,
    instantaneousYieldFraction: outputs.instantaneousYieldFraction,
    areaToVolumeRatioPerM,
    anodeMaterialVolumeM3: porousGeom.anodeMaterialVolumeM3,
    anodeBulkVolumeM3: porousGeom.anodeBulkVolumeM3,
    effectiveAnodeThicknessM: porousGeom.anodeThicknessM,
    anodeLiquidWorkingVolumeM3: porousGeom.anodeLiquidWorkingVolumeM3,
    effectiveSurfaceGapM: porousGeom.effectiveSurfaceGapM,
    l2Profile: outputs.l2Profile,
    warnings,
  };
}

/**
 * Deterministically advances the simulation by dtSeconds using CFL-safe conservative
 * substeps across bulk COD and all 4 SI biological states while conserving COD mass (< 1e-12 kg):
 * - L1: 4th-order Runge-Kutta (RK4, max substep 300 s) with regime-crossing 12-substep refinement.
 * - L2: 2nd-order midpoint (RK2, max substep 1800 s, warm-started 1D FVM) with regime/depletion 8-substep refinement.
 */
export function stepSimulation(
  currentState: SimulationState,
  config: SimulationConfig,
  dtSeconds: number
): SimulationState {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return currentState;
  }

  // Precompute config-invariant L1/L2 electrochemistry, porous geometry, GDL transport & microbe parameters ONCE per call
  const precomputedCtx = config.fidelity !== 'L0' ? buildPrecomputedL1Context(config) : undefined;
  const V =
    config.fidelity === 'L2' && precomputedCtx
      ? precomputedCtx.porousGeom.anodeLiquidWorkingVolumeM3
      : config.anodeVolumeM3;
  const Q = config.flowRateM3PerS;
  if (!Number.isFinite(V) || V <= 0 || !Number.isFinite(Q) || Q < 0) {
    throw new Error('stepSimulation requires finite anodeVolumeM3 > 0 and flowRateM3PerS >= 0');
  }
  const anodeArea =
    precomputedCtx?.anodeArea ?? Math.max(1e-6, resolveElectrodeAreas(config).anodeAreaM2);
  const dilutionRate = Q / V;
  const baseMaxStepS = config.fidelity === 'L2' ? L2_MAX_SUBSTEP_S : MAX_SUBSTEP_S;
  const hCfl = dilutionRate > 1e-12 ? MAX_CFL_DILUTION_STEP / dilutionRate : baseMaxStepS;
  const hMax = Math.min(baseMaxStepS, hCfl);
  const substeps = Math.max(1, Math.ceil(dtSeconds / hMax));
  const h = dtSeconds / substeps;

  const l2Workspace = config.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
  const microbe = getMicrobe(config.microbeId);
  const surfaceBioFactor = precomputedCtx?.surfaceBioFactor ?? 1.0;
  const xBioMaxKgPerM2 = precomputedCtx?.xBioMaxKgPerM2 ?? BIOFILM_REF_MAX_KG_PER_M2;
  const kAtt = Math.max(0, microbe.attachmentVelocityMPerS.value ?? 1.2e-8);
  const kDet = Math.max(0, microbe.detachmentCoeffPerM2S.value ?? 550.0);
  const tauLag = Math.max(3600, microbe.acclimationLagS.value ?? 48 * 3600);
  const subCompat = precomputedCtx?.subCompat ?? 1.0;
  const isTwoPool = precomputedCtx?.electrodeCouple.incompleteLactateToAcetate ?? false;
  const nuDonor = isTwoPool ? (precomputedCtx?.electrodeCouple.donorCodPerEetCod ?? 3) : 1;

  interface StepRates {
    readonly codOutRateKgPerS: number;
    readonly donorOutRateKgPerS: number;
    readonly acOutRateKgPerS: number;
    readonly codConsRateKgPerS: number;
    readonly codEetRateKgPerS: number;
    readonly codFarRateKgPerS: number;
    readonly codGrowthRateKgPerS: number;
    readonly codAerRateKgPerS: number;
    readonly codAerDonorRateKgPerS: number;
    readonly codAerAcRateKgPerS: number;
    readonly codNonEetRateKgPerS: number;
    readonly currentA: number;
    readonly powerW: number;
    readonly dActDt: number;
    readonly dInactDt: number;
    readonly dSuspDt: number;
    readonly dAcclimDt: number;
    readonly dActGrowthDt: number;
    readonly dSuspGrowthDt: number;
  }

  const getPoolConcentrations = (st: SimulationState) => {
    const sTotal = Math.max(0, st.codKgPerM3);
    const sAc = isTwoPool
      ? Math.min(sTotal, Math.max(0, st.accumulatedAcetateCodKgPerM3 ?? 0))
      : 0;
    const sDonor = Math.max(0, sTotal - sAc);
    return { sTotal, sDonor, sAc };
  };

  const evalRates = (st: SimulationState, out: CircuitOutputs, isAbiotic: boolean): StepRates => {
    const { sTotal, sDonor, sAc } = getPoolConcentrations(st);
    const codOutRateKgPerS = Q * sTotal;
    const donorOutRateKgPerS = Q * sDonor;
    const acOutRateKgPerS = Q * sAc;
    const codConsRateKgPerS = out.codUptakeRateKgPerM3S * V;
    if (isAbiotic) {
      return {
        codOutRateKgPerS,
        donorOutRateKgPerS,
        acOutRateKgPerS,
        codConsRateKgPerS: 0,
        codEetRateKgPerS: 0,
        codFarRateKgPerS: 0,
        codGrowthRateKgPerS: 0,
        codAerRateKgPerS: 0,
        codAerDonorRateKgPerS: 0,
        codAerAcRateKgPerS: 0,
        codNonEetRateKgPerS: 0,
        currentA: 0,
        powerW: 0,
        dActDt: 0,
        dInactDt: 0,
        dSuspDt: 0,
        dAcclimDt: 0,
        dActGrowthDt: 0,
        dSuspGrowthDt: 0,
      };
    }

    const xSusp = Math.max(0, st.suspendedBiomassKgPerM3);
    const xAct = Math.max(0, st.attachedActiveBiofilmKgPerM2);
    const xInact = Math.max(0, st.attachedInactiveBiofilmKgPerM2);
    const acclim = Math.min(1, Math.max(0, st.acclimationFraction));
    const monod = Kinetics.monod(sDonor, config.halfSaturationCodKgPerM3);
    const envFactor = out.biologicalTempActivityFactor * out.biologicalPhActivityFactor;
    const deltaBM = computeBiofilmThicknessM(xAct, xInact);
    const bioHeadroom = Math.max(0, Math.min(1, 1 - (xAct + xInact) / Math.max(1e-9, xBioMaxKgPerM2)));

    // Suspended-to-anode attachment rate [kg/s]
    const rAttKgPerS =
      kAtt * xSusp * subCompat * monod * envFactor * surfaceBioFactor * bioHeadroom * anodeArea;

    // Thickness-squared shear detachment (Marcus et al. 2007) & active decay -> inactive EPS
    const detRatePerS = kDet * deltaBM * deltaBM;
    const detActRateKgPerM2S = detRatePerS * xAct;
    const detInactRateKgPerM2S = detRatePerS * xInact;
    const decayActRateKgPerM2S = config.biomassDecayRatePerS * xAct;
    const inertDecayRateKgPerM2S =
      PHYSICAL_CONSTANTS.BIOFILM_INERT_DECAY_FRACTION * decayActRateKgPerM2S;

    // Non-COD-capped and COD-coupled biomass derivatives (separated so stepScale stays exact at S -> 0)
    const dActGrowthDt = out.codFluxBiofilmGrowthKgPerS / anodeArea;
    const dActNonCodDt = rAttKgPerS / anodeArea - decayActRateKgPerM2S - detActRateKgPerM2S;
    const dInactDt = inertDecayRateKgPerM2S - detInactRateKgPerM2S;

    const suspHeadroom = Math.max(
      0,
      Math.min(1, 1 - xSusp / Math.max(1e-6, config.maxBiomassKgPerM3))
    );
    const dSuspGrowthDt =
      ((PHYSICAL_CONSTANTS.AEROBIC_HETEROTROPH_YIELD * out.codFluxAerobicCrossoverKgPerS +
        PHYSICAL_CONSTANTS.COMPETING_ANAEROBIC_YIELD * out.codFluxCompetingAnaerobicKgPerS) *
        suspHeadroom) /
      V;
    const dSuspNonCodDt =
      (detActRateKgPerM2S * anodeArea - rAttKgPerS) / V -
      (config.biomassDecayRatePerS + dilutionRate) * xSusp;

    const dAcclimDt = ((1 - acclim) / tauLag) * subCompat * monod * envFactor;

    const acFrac = isTwoPool && sTotal > 1e-18 ? sAc / sTotal : 0;
    const codAerDonorRateKgPerS = out.codFluxAerobicCrossoverKgPerS * (1 - acFrac);
    const codAerAcRateKgPerS = out.codFluxAerobicCrossoverKgPerS * acFrac;

    return {
      codOutRateKgPerS,
      donorOutRateKgPerS,
      acOutRateKgPerS,
      codConsRateKgPerS,
      codEetRateKgPerS: out.codFluxElectrogenicKgPerS,
      codFarRateKgPerS: out.codFluxFaradaicKgPerS,
      codGrowthRateKgPerS: out.codFluxBiofilmGrowthKgPerS,
      codAerRateKgPerS: out.codFluxAerobicCrossoverKgPerS,
      codAerDonorRateKgPerS,
      codAerAcRateKgPerS,
      codNonEetRateKgPerS: out.codFluxCompetingAnaerobicKgPerS,
      currentA: out.currentA,
      powerW: out.powerW,
      dActDt: dActNonCodDt,
      dInactDt,
      dSuspDt: dSuspNonCodDt,
      dAcclimDt,
      dActGrowthDt,
      dSuspGrowthDt,
    };
  };

  interface CodPoolStepResult {
    readonly codInKg: number;
    readonly codOutKg: number;
    readonly actualConsumedKg: number;
    readonly nextCodKgPerM3: number;
    readonly nextAcKgPerM3: number;
    readonly dCodEetKg: number;
    readonly dCodFarKg: number;
    readonly dCodGrowthKg: number;
    readonly dCodAerKg: number;
    readonly dCodNonEetKg: number;
    readonly eetScale: number;
    readonly suspGrowthScale: number;
  }

  const advanceCodPools = (
    base: SimulationState,
    r: Pick<
      StepRates,
      | 'codOutRateKgPerS'
      | 'donorOutRateKgPerS'
      | 'acOutRateKgPerS'
      | 'codConsRateKgPerS'
      | 'codEetRateKgPerS'
      | 'codFarRateKgPerS'
      | 'codGrowthRateKgPerS'
      | 'codAerRateKgPerS'
      | 'codAerDonorRateKgPerS'
      | 'codAerAcRateKgPerS'
      | 'codNonEetRateKgPerS'
    >,
    dt: number
  ): CodPoolStepResult => {
    const codInKg = Q * config.influentCodKgPerM3 * dt;
    if (!isTwoPool) {
      const codMassStart = base.codKgPerM3 * V;
      const codOutKg = Math.min(r.codOutRateKgPerS * dt, codMassStart + codInKg);
      const availableCodKg = Math.max(0, codMassStart + codInKg - codOutKg);
      const rawConsumedKg = r.codConsRateKgPerS * dt;
      const actualConsumedKg = Math.min(rawConsumedKg, availableCodKg);
      const stepScale = rawConsumedKg > 1e-24 ? actualConsumedKg / rawConsumedKg : 1;
      const nextCodKg = Math.max(0, availableCodKg - actualConsumedKg);
      return {
        codInKg,
        codOutKg,
        actualConsumedKg,
        nextCodKgPerM3: nextCodKg / V,
        nextAcKgPerM3: 0,
        dCodEetKg: r.codEetRateKgPerS * dt * stepScale,
        dCodFarKg: r.codFarRateKgPerS * dt * stepScale,
        dCodGrowthKg: r.codGrowthRateKgPerS * dt * stepScale,
        dCodAerKg: r.codAerRateKgPerS * dt * stepScale,
        dCodNonEetKg: r.codNonEetRateKgPerS * dt * stepScale,
        eetScale: stepScale,
        suspGrowthScale: stepScale,
      };
    }

    // 2-pool mass-conserving step for anaerobic incomplete 4e⁻ lactate -> acetate (#27):
    // Every 1 kg of EET COD oxidized draws nuDonor (=3) kg of lactate COD and excretes (nuDonor-1) (=2) kg
    // of soluble acetate COD, preserving exact total COD conservation (< 1e-14 kg).
    const { sDonor, sAc } = getPoolConcentrations(base);
    const donorStartKg = sDonor * V;
    const acStartKg = sAc * V;
    const donorOutKg = Math.min(r.donorOutRateKgPerS * dt, donorStartKg + codInKg);
    const acOutKg = Math.min(r.acOutRateKgPerS * dt, acStartKg);
    const codOutKg = donorOutKg + acOutKg;
    const availDonorKg = Math.max(0, donorStartKg + codInKg - donorOutKg);
    const availAcKg = Math.max(0, acStartKg - acOutKg);

    const rawDonorDrawKg =
      (nuDonor * r.codEetRateKgPerS + r.codAerDonorRateKgPerS + r.codNonEetRateKgPerS) * dt;
    const donorScale =
      rawDonorDrawKg > availDonorKg && rawDonorDrawKg > 1e-24 ? availDonorKg / rawDonorDrawKg : 1;

    const dCodEetKg = r.codEetRateKgPerS * dt * donorScale;
    const dCodFarKg = r.codFarRateKgPerS * dt * donorScale;
    const dCodGrowthKg = r.codGrowthRateKgPerS * dt * donorScale;
    const dCodAerDonorKg = r.codAerDonorRateKgPerS * dt * donorScale;
    const dCodNonEetKg = r.codNonEetRateKgPerS * dt * donorScale;
    const dAcProducedKg = (nuDonor - 1) * dCodEetKg;

    const rawAerAcKg = r.codAerAcRateKgPerS * dt;
    const dCodAerAcKg = Math.min(rawAerAcKg, Math.max(0, availAcKg + dAcProducedKg));
    const dCodAerKg = dCodAerDonorKg + dCodAerAcKg;

    const donorConsumedKg = nuDonor * dCodEetKg + dCodAerDonorKg + dCodNonEetKg;
    const nextDonorKg = Math.max(0, availDonorKg - donorConsumedKg);
    const nextAcKg = Math.max(0, availAcKg + dAcProducedKg - dCodAerAcKg);
    const actualConsumedKg = dCodEetKg + dCodAerKg + dCodNonEetKg;

    const rawSuspCodKg = (r.codAerRateKgPerS + r.codNonEetRateKgPerS) * dt;
    const suspGrowthScale =
      rawSuspCodKg > 1e-24 ? (dCodAerKg + dCodNonEetKg) / rawSuspCodKg : donorScale;

    return {
      codInKg,
      codOutKg,
      actualConsumedKg,
      nextCodKgPerM3: (nextDonorKg + nextAcKg) / V,
      nextAcKgPerM3: nextAcKg / V,
      dCodEetKg,
      dCodFarKg,
      dCodGrowthKg,
      dCodAerKg,
      dCodNonEetKg,
      eetScale: donorScale,
      suspGrowthScale,
    };
  };

  const buildTrialState = (
    base: SimulationState,
    r: StepRates,
    dtTrial: number,
    isAbiotic: boolean
  ): SimulationState => {
    const pools = advanceCodPools(base, r, dtTrial);

    if (isAbiotic) {
      return {
        ...base,
        timeS: base.timeS + dtTrial,
        codKgPerM3: pools.nextCodKgPerM3,
        accumulatedAcetateCodKgPerM3: pools.nextAcKgPerM3,
        biomassKgPerM3: 0,
        suspendedBiomassKgPerM3: 0,
        attachedActiveBiofilmKgPerM2: 0,
        attachedInactiveBiofilmKgPerM2: 0,
        acclimationFraction: 0,
      };
    }

    const trialAct = Math.max(
      0,
      base.attachedActiveBiofilmKgPerM2 + (r.dActDt + r.dActGrowthDt * pools.eetScale) * dtTrial
    );
    const trialInact = Math.max(0, base.attachedInactiveBiofilmKgPerM2 + r.dInactDt * dtTrial);
    const trialSusp = Math.max(
      0,
      base.suspendedBiomassKgPerM3 + (r.dSuspDt + r.dSuspGrowthDt * pools.suspGrowthScale) * dtTrial
    );
    const trialAcclim = Math.min(1, Math.max(0, base.acclimationFraction + r.dAcclimDt * dtTrial));

    return {
      ...base,
      timeS: base.timeS + dtTrial,
      codKgPerM3: pools.nextCodKgPerM3,
      accumulatedAcetateCodKgPerM3: pools.nextAcKgPerM3,
      biomassKgPerM3: computeEquivalentActiveBiomassKgPerM3(trialSusp, trialAct, anodeArea, V),
      suspendedBiomassKgPerM3: trialSusp,
      attachedActiveBiofilmKgPerM2: trialAct,
      attachedInactiveBiofilmKgPerM2: trialInact,
      acclimationFraction: trialAcclim,
    };
  };

  const warmStart: CircuitWarmStart = {};

  const advanceSingleRk4Step = (
    startState: SimulationState,
    dtStep: number,
    allowRegimeSplit: boolean
  ): SimulationState => {
    const out1 = evaluateCircuitWithContext(
      startState,
      config,
      undefined,
      precomputedCtx,
      warmStart
    );

    if (config.fidelity === 'L0') {
      return {
        ...startState,
        timeS: startState.timeS + dtStep,
        cumulativeChargeC: startState.cumulativeChargeC + out1.currentA * dtStep,
        cumulativeEnergyJ: startState.cumulativeEnergyJ + out1.powerW * dtStep,
      };
    }

    // Preserve sterile abiotic controls strictly (X_susp === 0 && X_bio,act === 0 stays 0)
    const isAbiotic =
      startState.suspendedBiomassKgPerM3 <= 0 && startState.attachedActiveBiofilmKgPerM2 <= 0;

    // Conservative 4th-order Runge-Kutta (RK4) across COD & 4 SI biological states:
    // Guarantees O(h^4) playback speed invariance (< 1e-7) and exact < 1e-14 kg COD conservation.
    const k1 = evalRates(startState, out1, isAbiotic);
    const s2 = buildTrialState(startState, k1, 0.5 * dtStep, isAbiotic);
    const out2 = evaluateCircuitWithContext(s2, config, undefined, precomputedCtx, warmStart);
    const k2 = evalRates(s2, out2, isAbiotic);
    const s3 = buildTrialState(startState, k2, 0.5 * dtStep, isAbiotic);
    const out3 = evaluateCircuitWithContext(s3, config, undefined, precomputedCtx, warmStart);
    const k3 = evalRates(s3, out3, isAbiotic);
    const s4 = buildTrialState(startState, k3, dtStep, isAbiotic);
    const out4 = evaluateCircuitWithContext(s4, config, undefined, precomputedCtx, warmStart);

    // Refine any step straddling a C^0 regime kink (supply_limited <-> ok, aerobic O2 scavenging
    // saturation, donor exhaustion knee, or biofilm carrying-capacity headroom clamp).
    const o2Reg1 = out1.anodeBulkO2MolPerM3 > 1e-15;
    const o2Reg2 = out2.anodeBulkO2MolPerM3 > 1e-15;
    const o2Reg3 = out3.anodeBulkO2MolPerM3 > 1e-15;
    const o2Reg4 = out4.anodeBulkO2MolPerM3 > 1e-15;
    const cap1 =
      startState.attachedActiveBiofilmKgPerM2 + startState.attachedInactiveBiofilmKgPerM2 >=
      xBioMaxKgPerM2;
    const cap2 =
      s2.attachedActiveBiofilmKgPerM2 + s2.attachedInactiveBiofilmKgPerM2 >= xBioMaxKgPerM2;
    const cap3 =
      s3.attachedActiveBiofilmKgPerM2 + s3.attachedInactiveBiofilmKgPerM2 >= xBioMaxKgPerM2;
    const cap4 =
      s4.attachedActiveBiofilmKgPerM2 + s4.attachedInactiveBiofilmKgPerM2 >= xBioMaxKgPerM2;
    const acc1 = startState.acclimationFraction >= 1 - 1e-12;
    const acc4 = s4.acclimationFraction >= 1 - 1e-12;
    const donor1 = getPoolConcentrations(startState).sDonor;
    const donor4 = getPoolConcentrations(s4).sDonor;
    const donorDepletionKnee =
      isTwoPool &&
      ((donor1 > 0.1 * config.halfSaturationCodKgPerM3 &&
        donor4 < 0.1 * config.halfSaturationCodKgPerM3) ||
        (donor1 > 1e-9 && donor4 <= 1e-9));
    if (
      allowRegimeSplit &&
      dtStep > 15 &&
      (out1.solverStatus !== out4.solverStatus ||
        out1.solverStatus !== out2.solverStatus ||
        out2.solverStatus !== out3.solverStatus ||
        o2Reg1 !== o2Reg4 ||
        o2Reg1 !== o2Reg2 ||
        o2Reg2 !== o2Reg3 ||
        cap1 !== cap4 ||
        cap1 !== cap2 ||
        cap2 !== cap3 ||
        acc1 !== acc4 ||
        donorDepletionKnee)
    ) {
      const splitN = 12;
      const hSplit = dtStep / splitN;
      let sub = startState;
      for (let j = 0; j < splitN; j++) {
        sub = advanceSingleRk4Step(sub, hSplit, false);
      }
      return sub;
    }

    const k4 = evalRates(s4, out4, isAbiotic);

    const avg = (a: number, b: number, c: number, d: number) => (a + 2 * b + 2 * c + d) / 6;

    const avgRates = {
      codOutRateKgPerS: avg(
        k1.codOutRateKgPerS,
        k2.codOutRateKgPerS,
        k3.codOutRateKgPerS,
        k4.codOutRateKgPerS
      ),
      donorOutRateKgPerS: avg(
        k1.donorOutRateKgPerS,
        k2.donorOutRateKgPerS,
        k3.donorOutRateKgPerS,
        k4.donorOutRateKgPerS
      ),
      acOutRateKgPerS: avg(
        k1.acOutRateKgPerS,
        k2.acOutRateKgPerS,
        k3.acOutRateKgPerS,
        k4.acOutRateKgPerS
      ),
      codConsRateKgPerS: avg(
        k1.codConsRateKgPerS,
        k2.codConsRateKgPerS,
        k3.codConsRateKgPerS,
        k4.codConsRateKgPerS
      ),
      codEetRateKgPerS: avg(
        k1.codEetRateKgPerS,
        k2.codEetRateKgPerS,
        k3.codEetRateKgPerS,
        k4.codEetRateKgPerS
      ),
      codFarRateKgPerS: avg(
        k1.codFarRateKgPerS,
        k2.codFarRateKgPerS,
        k3.codFarRateKgPerS,
        k4.codFarRateKgPerS
      ),
      codGrowthRateKgPerS: avg(
        k1.codGrowthRateKgPerS,
        k2.codGrowthRateKgPerS,
        k3.codGrowthRateKgPerS,
        k4.codGrowthRateKgPerS
      ),
      codAerRateKgPerS: avg(
        k1.codAerRateKgPerS,
        k2.codAerRateKgPerS,
        k3.codAerRateKgPerS,
        k4.codAerRateKgPerS
      ),
      codAerDonorRateKgPerS: avg(
        k1.codAerDonorRateKgPerS,
        k2.codAerDonorRateKgPerS,
        k3.codAerDonorRateKgPerS,
        k4.codAerDonorRateKgPerS
      ),
      codAerAcRateKgPerS: avg(
        k1.codAerAcRateKgPerS,
        k2.codAerAcRateKgPerS,
        k3.codAerAcRateKgPerS,
        k4.codAerAcRateKgPerS
      ),
      codNonEetRateKgPerS: avg(
        k1.codNonEetRateKgPerS,
        k2.codNonEetRateKgPerS,
        k3.codNonEetRateKgPerS,
        k4.codNonEetRateKgPerS
      ),
    };
    const pools = advanceCodPools(startState, avgRates, dtStep);

    const effectiveI = avg(k1.currentA, k2.currentA, k3.currentA, k4.currentA) * pools.eetScale;
    const effectiveP = avg(k1.powerW, k2.powerW, k3.powerW, k4.powerW) * pools.eetScale;

    let nextSusp = 0;
    let nextAct = 0;
    let nextInact = 0;
    let nextAcclim = 0;
    let nextBiomass = 0;
    if (!isAbiotic) {
      nextAct = Math.max(
        0,
        startState.attachedActiveBiofilmKgPerM2 +
          (avg(k1.dActDt, k2.dActDt, k3.dActDt, k4.dActDt) +
            avg(k1.dActGrowthDt, k2.dActGrowthDt, k3.dActGrowthDt, k4.dActGrowthDt) *
              pools.eetScale) *
            dtStep
      );
      nextInact = Math.max(
        0,
        startState.attachedInactiveBiofilmKgPerM2 +
          avg(k1.dInactDt, k2.dInactDt, k3.dInactDt, k4.dInactDt) * dtStep
      );
      nextSusp = Math.max(
        0,
        startState.suspendedBiomassKgPerM3 +
          (avg(k1.dSuspDt, k2.dSuspDt, k3.dSuspDt, k4.dSuspDt) +
            avg(k1.dSuspGrowthDt, k2.dSuspGrowthDt, k3.dSuspGrowthDt, k4.dSuspGrowthDt) *
              pools.suspGrowthScale) *
            dtStep
      );
      nextAcclim = Math.min(
        1,
        Math.max(
          0,
          startState.acclimationFraction +
            avg(k1.dAcclimDt, k2.dAcclimDt, k3.dAcclimDt, k4.dAcclimDt) * dtStep
        )
      );
      nextBiomass = computeEquivalentActiveBiomassKgPerM3(nextSusp, nextAct, anodeArea, V);
    }

    return {
      timeS: startState.timeS + dtStep,
      codKgPerM3: pools.nextCodKgPerM3,
      accumulatedAcetateCodKgPerM3: pools.nextAcKgPerM3,
      biomassKgPerM3: nextBiomass,
      suspendedBiomassKgPerM3: nextSusp,
      attachedActiveBiofilmKgPerM2: nextAct,
      attachedInactiveBiofilmKgPerM2: nextInact,
      acclimationFraction: nextAcclim,
      cumulativeCodInKg: startState.cumulativeCodInKg + pools.codInKg,
      cumulativeCodOutKg: startState.cumulativeCodOutKg + pools.codOutKg,
      cumulativeCodConsumedKg: startState.cumulativeCodConsumedKg + pools.actualConsumedKg,
      cumulativeCodElectrogenicKg: startState.cumulativeCodElectrogenicKg + pools.dCodEetKg,
      cumulativeCodFaradaicKg: startState.cumulativeCodFaradaicKg + pools.dCodFarKg,
      cumulativeCodGrowthKg: startState.cumulativeCodGrowthKg + pools.dCodGrowthKg,
      cumulativeCodAerobicKg: startState.cumulativeCodAerobicKg + pools.dCodAerKg,
      cumulativeCodNonEetKg: startState.cumulativeCodNonEetKg + pools.dCodNonEetKg,
      cumulativeChargeC: startState.cumulativeChargeC + effectiveI * dtStep,
      cumulativeEnergyJ: startState.cumulativeEnergyJ + effectiveP * dtStep,
    };
  };

  const advanceSingleL2Step = (
    startState: SimulationState,
    dtStep: number,
    allowRegimeSplit: boolean
  ): SimulationState => {
    const isAbiotic =
      startState.suspendedBiomassKgPerM3 <= 0 && startState.attachedActiveBiofilmKgPerM2 <= 0;
    const out1 = evaluateCircuitWithContext(
      startState,
      config,
      undefined,
      precomputedCtx,
      warmStart,
      l2Workspace,
      undefined,
      false
    );
    const k1 = evalRates(startState, out1, isAbiotic);
    const mid = buildTrialState(startState, k1, 0.5 * dtStep, isAbiotic);
    const outMid = evaluateCircuitWithContext(
      mid,
      config,
      undefined,
      precomputedCtx,
      warmStart,
      l2Workspace,
      undefined,
      false
    );
    const km = evalRates(mid, outMid, isAbiotic);

    const pools = advanceCodPools(startState, km, dtStep);

    // Refine any L2 step straddling a solver regime transition, batch COD/donor exhaustion, or steep Monod knee
    // so L2 dynamic playback speed invariance and batch depletion accuracy hold cleanly.
    const lowCodKnee = 0.1 * config.halfSaturationCodKgPerM3;
    const startDonor = getPoolConcentrations(startState).sDonor;
    const nextDonor = Math.max(0, pools.nextCodKgPerM3 - pools.nextAcKgPerM3);
    const crossedDepletionKnee =
      (startDonor > lowCodKnee && nextDonor < lowCodKnee) ||
      (startDonor > 1e-9 && nextDonor <= 1e-9);
    if (
      allowRegimeSplit &&
      dtStep > 60 &&
      (out1.solverStatus !== outMid.solverStatus ||
        pools.eetScale < 1 - 1e-12 ||
        crossedDepletionKnee)
    ) {
      const splitN = 8;
      const hSplit = dtStep / splitN;
      let sub = startState;
      for (let j = 0; j < splitN; j++) {
        sub = advanceSingleL2Step(sub, hSplit, false);
      }
      return sub;
    }

    const effectiveI = km.currentA * pools.eetScale;
    const effectiveP = km.powerW * pools.eetScale;

    let nextSusp = 0;
    let nextAct = 0;
    let nextInact = 0;
    let nextAcclim = 0;
    let nextBiomass = 0;
    if (!isAbiotic) {
      nextAct = Math.max(
        0,
        startState.attachedActiveBiofilmKgPerM2 +
          (km.dActDt + km.dActGrowthDt * pools.eetScale) * dtStep
      );
      nextInact = Math.max(0, startState.attachedInactiveBiofilmKgPerM2 + km.dInactDt * dtStep);
      nextSusp = Math.max(
        0,
        startState.suspendedBiomassKgPerM3 +
          (km.dSuspDt + km.dSuspGrowthDt * pools.suspGrowthScale) * dtStep
      );
      nextAcclim = Math.min(1, Math.max(0, startState.acclimationFraction + km.dAcclimDt * dtStep));
      nextBiomass = computeEquivalentActiveBiomassKgPerM3(nextSusp, nextAct, anodeArea, V);
    }

    return {
      timeS: startState.timeS + dtStep,
      codKgPerM3: pools.nextCodKgPerM3,
      accumulatedAcetateCodKgPerM3: pools.nextAcKgPerM3,
      biomassKgPerM3: nextBiomass,
      suspendedBiomassKgPerM3: nextSusp,
      attachedActiveBiofilmKgPerM2: nextAct,
      attachedInactiveBiofilmKgPerM2: nextInact,
      acclimationFraction: nextAcclim,
      cumulativeCodInKg: startState.cumulativeCodInKg + pools.codInKg,
      cumulativeCodOutKg: startState.cumulativeCodOutKg + pools.codOutKg,
      cumulativeCodConsumedKg: startState.cumulativeCodConsumedKg + pools.actualConsumedKg,
      cumulativeCodElectrogenicKg: startState.cumulativeCodElectrogenicKg + pools.dCodEetKg,
      cumulativeCodFaradaicKg: startState.cumulativeCodFaradaicKg + pools.dCodFarKg,
      cumulativeCodGrowthKg: startState.cumulativeCodGrowthKg + pools.dCodGrowthKg,
      cumulativeCodAerobicKg: startState.cumulativeCodAerobicKg + pools.dCodAerKg,
      cumulativeCodNonEetKg: startState.cumulativeCodNonEetKg + pools.dCodNonEetKg,
      cumulativeChargeC: startState.cumulativeChargeC + effectiveI * dtStep,
      cumulativeEnergyJ: startState.cumulativeEnergyJ + effectiveP * dtStep,
    };
  };

  let next: SimulationState = { ...currentState };

  for (let i = 0; i < substeps; i++) {
    next =
      config.fidelity === 'L2'
        ? advanceSingleL2Step(next, h, true)
        : advanceSingleRk4Step(next, h, true);
  }

  return next;
}

/**
 * Maps an authoritative `evaluateCircuit` output directly into an extended `PolarizationPoint`
 * (zero duplicate equations; guarantees exact half-cell potential and loss identity).
 */
export function circuitOutputToPolarizationPoint(
  externalResistanceOhm: number,
  out: CircuitOutputs
): PolarizationPoint {
  return {
    externalResistanceOhm,
    currentA: out.currentA,
    currentDensityApm2: out.currentDensityApm2,
    anodeCurrentDensityApm2: out.anodeCurrentDensityApm2,
    cathodeCurrentDensityApm2: out.cathodeCurrentDensityApm2,
    voltageV: out.voltageV,
    powerW: out.powerW,
    powerDensityWpm2: out.powerDensityWpm2,
    cathodePowerDensityWpm2: out.cathodePowerDensityWpm2,
    anodeOperatingPotentialSheV: out.anodeOperatingPotentialSheV,
    cathodeOperatingPotentialSheV: out.cathodeOperatingPotentialSheV,
    anodeActivationLossV: out.anodeActivationLossV,
    cathodeActivationLossV: out.cathodeActivationLossV,
    ohmicLossV: out.ohmicLossV,
    concentrationLossV: out.concentrationLossV,
    voltageBalanceResidualV: out.lossBreakdown.voltageBalanceResidualV,
    solverStatus: out.solverStatus,
  };
}

/**
 * Computes a quasi-steady polarization curve (I–V, P–I, and half-cell E_an / E_cat) at the current frozen state.
 * Uses a log-spaced grid spanning the supported external-load domain [1 Ω, 1 MΩ] (Issue #62),
 * filters out `no_feasible_solution` points, adaptively refines the peak-power load R_opt
 * in log10(R) space via golden-section search, and includes the active finite R_ext + OCV.
 */
export function computePolarizationCurve(
  state: SimulationState,
  config: SimulationConfig,
  sampleCount?: number
): PolarizationPoint[] {
  const count = Math.max(4, sampleCount ?? (config.fidelity === 'L2' ? 20 : 48));
  const logMax = Math.log10(EXTERNAL_LOAD_MAX_OHM);
  const logMin = Math.log10(EXTERNAL_LOAD_MIN_OHM);

  const resistances: number[] = [];
  for (let i = 0; i < count; i++) {
    const frac = i / Math.max(1, count - 1);
    resistances.push(Math.pow(10, logMax - frac * (logMax - logMin)));
  }

  const precomputedCtx = config.fidelity !== 'L0' ? buildPrecomputedL1Context(config) : undefined;
  const l2Workspace = config.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
  const warmStart: CircuitWarmStart = {};
  const evalAtLoad = (rExt: number): CircuitOutputs =>
    evaluateCircuitWithContext(
      state,
      { ...config, externalResistanceOhm: rExt },
      undefined,
      precomputedCtx,
      warmStart,
      l2Workspace,
      undefined,
      false
    );

  const isValidPeakCandidate = (out: CircuitOutputs): boolean =>
    out.solverStatus !== 'no_feasible_solution' &&
    out.solverStatus !== 'open_circuit' &&
    Number.isFinite(out.powerDensityWpm2) &&
    out.powerDensityWpm2 > 0 &&
    Number.isFinite(out.voltageV) &&
    Number.isFinite(out.currentA);

  // Coarse scan along monotonically decreasing R_ext (warm-started) while caching every CircuitOutputs
  // so unchanged grid slots are reused directly without redundant re-evaluation!
  const slotOutputs: (CircuitOutputs | null)[] = new Array<CircuitOutputs | null>(resistances.length);
  let bestIdx = -1;
  let bestPower = -1;
  for (let i = 0; i < resistances.length; i++) {
    const out = evalAtLoad(resistances[i]);
    slotOutputs[i] = out;
    if (isValidPeakCandidate(out) && out.powerDensityWpm2 > bestPower) {
      bestPower = out.powerDensityWpm2;
      bestIdx = i;
    }
  }

  // Adaptive log10(R) golden-section peak refinement strictly over valid candidates (#62)
  let rOpt = Number.NaN;
  let rOptOut: CircuitOutputs | null = null;
  if (bestIdx >= 0) {
    const hiBracketR = resistances[Math.max(0, bestIdx - 1)];
    const loBracketR = resistances[Math.min(resistances.length - 1, bestIdx + 1)];
    let logLo = Math.log10(Math.min(loBracketR, hiBracketR));
    let logHi = Math.log10(Math.max(loBracketR, hiBracketR));
    let bestRefinedR = resistances[bestIdx];
    let bestRefinedOut = slotOutputs[bestIdx]!;

    if (logHi - logLo > 1e-6) {
      const invPhi = (Math.sqrt(5) - 1) * 0.5;
      const invPhi2 = 1 - invPhi;
      const refineIters = config.fidelity === 'L2' ? 16 : 26;
      const score = (out: CircuitOutputs): number =>
        isValidPeakCandidate(out) ? out.powerDensityWpm2 : -1;

      let x1 = logLo + invPhi2 * (logHi - logLo);
      let x2 = logLo + invPhi * (logHi - logLo);
      let r1 = Math.pow(10, x1);
      let r2 = Math.pow(10, x2);
      let out1 = evalAtLoad(r1);
      let out2 = evalAtLoad(r2);
      if (isValidPeakCandidate(out1) && out1.powerDensityWpm2 > bestRefinedOut.powerDensityWpm2) {
        bestRefinedR = r1;
        bestRefinedOut = out1;
      }
      if (isValidPeakCandidate(out2) && out2.powerDensityWpm2 > bestRefinedOut.powerDensityWpm2) {
        bestRefinedR = r2;
        bestRefinedOut = out2;
      }

      for (let iter = 0; iter < refineIters; iter++) {
        if (score(out1) < score(out2)) {
          logLo = x1;
          x1 = x2;
          r1 = r2;
          out1 = out2;
          x2 = logLo + invPhi * (logHi - logLo);
          r2 = Math.pow(10, x2);
          out2 = evalAtLoad(r2);
          if (
            isValidPeakCandidate(out2) &&
            out2.powerDensityWpm2 > bestRefinedOut.powerDensityWpm2
          ) {
            bestRefinedR = r2;
            bestRefinedOut = out2;
          }
        } else {
          logHi = x2;
          x2 = x1;
          r2 = r1;
          out2 = out1;
          x1 = logLo + invPhi2 * (logHi - logLo);
          r1 = Math.pow(10, x1);
          out1 = evalAtLoad(r1);
          if (
            isValidPeakCandidate(out1) &&
            out1.powerDensityWpm2 > bestRefinedOut.powerDensityWpm2
          ) {
            bestRefinedR = r1;
            bestRefinedOut = out1;
          }
        }
      }
    }
    rOpt = bestRefinedR;
    rOptOut = bestRefinedOut;
  }

  // Inject rOpt and active externalResistanceOhm into nearest non-endpoint slots while preserving count
  const injectResistance = (
    targetR: number,
    targetOut: CircuitOutputs | null,
    protectedIdx: number | null
  ): number => {
    if (!Number.isFinite(targetR) || targetR <= 0) return -1;
    // If targetR already matches an endpoint within 0.1%, reuse the endpoint slot directly
    if (Math.abs(Math.log10(targetR) - logMax) < 5e-4) {
      if (targetOut) slotOutputs[0] = targetOut;
      return 0;
    }
    if (Math.abs(Math.log10(targetR) - logMin) < 5e-4) {
      if (targetOut) slotOutputs[resistances.length - 1] = targetOut;
      return resistances.length - 1;
    }
    let nearestIdx = -1;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (let i = 1; i < resistances.length - 1; i++) {
      if (i === protectedIdx) continue;
      const dist = Math.abs(Math.log10(resistances[i]) - Math.log10(targetR));
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = i;
      }
    }
    if (nearestIdx > 0) {
      resistances[nearestIdx] = targetR;
      slotOutputs[nearestIdx] = targetOut;
    }
    return nearestIdx;
  };

  const optSlot =
    Number.isFinite(rOpt) && rOpt > 0 ? injectResistance(rOpt, rOptOut, null) : -1;
  if (
    Number.isFinite(config.externalResistanceOhm) &&
    config.externalResistanceOhm >= EXTERNAL_LOAD_MIN_OHM &&
    config.externalResistanceOhm <= EXTERNAL_LOAD_MAX_OHM
  ) {
    const alreadyCloseToOpt =
      Number.isFinite(rOpt) &&
      rOpt > 0 &&
      Math.abs(Math.log10(config.externalResistanceOhm) - Math.log10(rOpt)) < 0.005;
    if (!alreadyCloseToOpt) {
      injectResistance(config.externalResistanceOhm, null, optSlot);
    }
  }

  const points: PolarizationPoint[] = [];
  for (let i = 0; i < resistances.length; i++) {
    const out = slotOutputs[i] ?? evalAtLoad(resistances[i]);
    points.push(circuitOutputToPolarizationPoint(resistances[i], out));
  }
  const ocvOut = evalAtLoad(Number.POSITIVE_INFINITY);
  points.push(circuitOutputToPolarizationPoint(Number.POSITIVE_INFINITY, ocvOut));

  return points.sort((a, b) => a.currentA - b.currentA || b.voltageV - a.voltageV);
}
