import {
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  getMembraneMaterial,
  getSurfaceTreatment,
  hasAnodeMaterial,
  hasCathodeAssemblyPreset,
  hasCathodeMaterial,
  hasGdl,
  hasMembraneMaterial,
  hasSurfaceTreatment,
  isAnodeSurfaceTreatment,
} from '../data/catalogs/materials.ts';
import { getMicrobe, hasMicrobe } from '../data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
  type ManifestCatalogProvenance,
  validateExperimentParameterOverride,
} from '../data/catalogs/provenance.ts';
import {
  agAgClPotentialVsSheV,
  GasLiquidTransport,
  Kinetics,
  PHYSICAL_CONSTANTS,
  sheToAgAgClV,
} from './constants.ts';
import type {
  ChamberGeometry,
  CircuitCounterfactualRelief,
  CircuitOutputs,
  ConfigValidationResult,
  DerivedOhmicBreakdown,
  HistoryPoint,
  InoculumConditionId,
  PolarizationPoint,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
  SnapshotKind,
  SolverStatus,
} from './types.ts';

const MAX_SUBSTEP_S = 180; // 3-minute canonical max ODE substep for strict speed invariance (< 1e-6)
const MAX_CFL_DILUTION_STEP = 0.25; // Ensures Q/V * h <= 0.25 (zero washout overshoot or mass violation)
const TRANSPORT_PLATEAU_FRACTION = 0.999; // 99.9% of j_lim,O2 marks the O2 mass-transport ceiling
const BULK_O2_DISPERSION_M2_PER_S = 3.0e-7; // Reduced-order L1 bulk electrolyte O2 dispersion (mild natural convection)
const FALLBACK_ROLLED_GDL_KO2_M_PER_S = 1.8e-5; // Illustrative fallback when GDL measured k_O2 is unknown

// Exact precomputed ln(Q_ref) so acetate/bicarbonate half-cell reproduces Logan et al. (2006)
// E_an,eq = -0.296 V vs SHE identically at 25 °C (298.15 K), pH 7.0, S = 1.0 kg COD/m³ (1 g/L).
const NERNST_SLOPE_25C_V_PER_PH =
  (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * PHYSICAL_CONSTANTS.STANDARD_TEMP_K) /
  PHYSICAL_CONSTANTS.FARADAY;
const ACETATE_LN_Q_REF =
  (PHYSICAL_CONSTANTS.E0_ACETATE_SHE_25C_V -
    1.125 * NERNST_SLOPE_25C_V_PER_PH * 7.0 -
    PHYSICAL_CONSTANTS.E_ANODE_ACETATE_REF_SHE_25C_V) /
  ((PHYSICAL_CONSTANTS.GAS_CONSTANT * PHYSICAL_CONSTANTS.STANDARD_TEMP_K) /
    (8 * PHYSICAL_CONSTANTS.FARADAY));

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

/**
 * Computes explicit half-cell Nernst equilibrium potentials vs SHE and sat. KCl Ag/AgCl:
 * - Anode (acetate/bicarbonate reference convention per Logan et al. 2006, NIST ΔS°):
 *     2 HCO3- + 9 H+ + 8 e- <-> CH3COO- + 4 H2O, E_an,eq(25 °C, pH 7, 1 g/L) = -0.296 V vs SHE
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
}): HalfCellThermodynamics {
  const { temperatureK, anolytePh, catholytePh, codKgPerM3, pO2Pa } = params;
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

  // Anode acetate/bicarbonate reference vs SHE (unclamped smooth substrate Nernst activity)
  const e0An =
    PHYSICAL_CONSTANTS.E0_ACETATE_SHE_25C_V + PHYSICAL_CONSTANTS.D_E0_ACETATE_DT_V_PER_K * dT;
  const substrateDepletedFloorActive = codKgPerM3 <= 1e-9;
  const sEff = Math.max(PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_FLOOR_KG_PER_M3, codKgPerM3);
  const anodeEquilibriumPotentialSheV =
    e0An -
    1.125 * nernstSlopeVPerPh * anolytePh -
    ((PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) / (8 * PHYSICAL_CONSTANTS.FARADAY)) *
      (ACETATE_LN_Q_REF + Math.log(sEff / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3));

  const referenceElectrodeAgAgClSheV = agAgClPotentialVsSheV(temperatureK);
  const anodeEquilibriumPotentialAgAgClV = sheToAgAgClV(
    anodeEquilibriumPotentialSheV,
    temperatureK
  );
  const cathodeEquilibriumPotentialAgAgClV = sheToAgAgClV(
    cathodeEquilibriumPotentialSheV,
    temperatureK
  );
  const thermodynamicEmfV = Math.max(
    0,
    cathodeEquilibriumPotentialSheV - anodeEquilibriumPotentialSheV
  );

  return {
    anodeEquilibriumPotentialSheV,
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

export type CathodeResearchOverridePath =
  | 'cathode.transferCoefficientAlpha'
  | 'gdl.porosity'
  | 'gdl.waterSaturation'
  | 'cathode.contactResistanceOhm'
  | 'gdl.thicknessM'
  | 'gdl.tortuosity'
  | 'cathode.exchangeCurrentDensityApm2';

export interface ResearchOverrideSpec {
  readonly canonicalPath: CathodeResearchOverridePath;
  readonly aliases: readonly string[];
  readonly unit: string;
  readonly validRange: readonly [number, number];
}

export const CATHODE_RESEARCH_OVERRIDE_SPECS: Readonly<
  Record<CathodeResearchOverridePath, ResearchOverrideSpec>
> = {
  'cathode.transferCoefficientAlpha': {
    canonicalPath: 'cathode.transferCoefficientAlpha',
    aliases: ['cathodeTransferCoefficientAlpha'],
    unit: '1',
    validRange: [0.15, 0.85],
  },
  'gdl.porosity': {
    canonicalPath: 'gdl.porosity',
    aliases: ['gdlPorosity'],
    unit: '1',
    validRange: [0.1, 0.95],
  },
  'gdl.waterSaturation': {
    canonicalPath: 'gdl.waterSaturation',
    aliases: ['gdlWaterSaturation'],
    unit: '1',
    validRange: [0.0, 0.95],
  },
  'cathode.contactResistanceOhm': {
    canonicalPath: 'cathode.contactResistanceOhm',
    aliases: ['cathodeContactResistanceOhm'],
    unit: 'Ω',
    validRange: [0, 200],
  },
  'gdl.thicknessM': {
    canonicalPath: 'gdl.thicknessM',
    aliases: ['gdlThicknessM'],
    unit: 'm',
    validRange: [5e-5, 5e-3],
  },
  'gdl.tortuosity': {
    canonicalPath: 'gdl.tortuosity',
    aliases: ['gdlTortuosity'],
    unit: '1',
    validRange: [1.0, 10.0],
  },
  'cathode.exchangeCurrentDensityApm2': {
    canonicalPath: 'cathode.exchangeCurrentDensityApm2',
    aliases: ['cathodeExchangeCurrentDensityApm2'],
    unit: 'A/m²',
    validRange: [1e-6, 1.0],
  },
} as const;

const OVERRIDE_ALIAS_TO_CANONICAL = new Map<string, CathodeResearchOverridePath>();
for (const spec of Object.values(CATHODE_RESEARCH_OVERRIDE_SPECS)) {
  OVERRIDE_ALIAS_TO_CANONICAL.set(spec.canonicalPath, spec.canonicalPath);
  for (const alias of spec.aliases) {
    OVERRIDE_ALIAS_TO_CANONICAL.set(alias, spec.canonicalPath);
  }
}

export function resolveCanonicalOverridePath(
  path: string
): CathodeResearchOverridePath | null {
  return OVERRIDE_ALIAS_TO_CANONICAL.get(path.trim()) ?? null;
}

export interface ResolvedResearchOverrides {
  readonly cathodeTransferCoefficientAlpha?: number;
  readonly gdlPorosity?: number;
  readonly gdlWaterSaturation?: number;
  readonly cathodeContactResistanceOhm?: number;
  readonly gdlThicknessM?: number;
  readonly gdlTortuosity?: number;
  readonly cathodeExchangeCurrentDensityApm2?: number;
}

export function resolveResearchOverrides(
  overrides?: readonly ExperimentParameterOverride[]
): ResolvedResearchOverrides {
  if (!Array.isArray(overrides) || overrides.length === 0) return {};
  const resolved: {
    cathodeTransferCoefficientAlpha?: number;
    gdlPorosity?: number;
    gdlWaterSaturation?: number;
    cathodeContactResistanceOhm?: number;
    gdlThicknessM?: number;
    gdlTortuosity?: number;
    cathodeExchangeCurrentDensityApm2?: number;
  } = {};

  for (const ov of overrides) {
    if (!ov || typeof ov !== 'object' || !Number.isFinite(ov.overrideValue)) continue;
    const canonical = resolveCanonicalOverridePath(ov.parameterPath);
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
      case 'cathode.contactResistanceOhm':
        resolved.cathodeContactResistanceOhm = ov.overrideValue;
        break;
      case 'gdl.thicknessM':
        resolved.gdlThicknessM = ov.overrideValue;
        break;
      case 'gdl.tortuosity':
        resolved.gdlTortuosity = ov.overrideValue;
        break;
      case 'cathode.exchangeCurrentDensityApm2':
        resolved.cathodeExchangeCurrentDensityApm2 = ov.overrideValue;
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
export function computeCathodeO2Transport(config: SimulationConfig): CathodeO2TransportDiagnostics {
  const tempK = config.temperatureK;
  const yO2 = config.airSideOxygenMoleFraction ?? PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION;
  const rh = config.airSideRelativeHumidity ?? 0.5;
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);
  const overrides = resolveResearchOverrides(config.researchOverrides);

  const pO2Pa = GasLiquidTransport.humidAirO2PartialPressurePa(tempK, yO2, rh);
  const cGasMolPerM3 = pO2Pa / (PHYSICAL_CONSTANTS.GAS_CONSTANT * tempK);
  const henryHcc = GasLiquidTransport.henryDimensionlessO2(tempK);
  const cSatLiqMolPerM3 = henryHcc * cGasMolPerM3;
  const dO2AirM2PerS = GasLiquidTransport.dO2AirM2PerS(tempK);
  const dO2WaterM2PerS = GasLiquidTransport.dO2WaterM2PerS(tempK);

  const deltaClM = Math.max(1e-7, gdl.catalystLiquidFilmM.value ?? 6.0e-6);

  if (config.topology === 'dual-chamber-hcell' || gdl.architecture === 'submerged-aqueous') {
    const deltaBlM = Math.max(1e-6, gdl.catalystLiquidFilmM.value ?? 6.0e-5);
    const kOrrMPerS = dO2WaterM2PerS / deltaBlM;
    const jLimO2Apm2 =
      PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 *
      PHYSICAL_CONSTANTS.FARADAY *
      kOrrMPerS *
      cSatLiqMolPerM3;

    const membrane = getMembraneMaterial(config.membraneMaterialId);
    const kCrossRaw =
      membrane.id === 'membraneless'
        ? 1 / (1 / 3.3e-5 + Math.max(1e-4, config.electrodeSpacingM) / BULK_O2_DISPERSION_M2_PER_S)
        : (membrane.oxygenPermeabilityMPerS.value ?? 2.0e-6);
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

  const kOrrMPerS = 1 / (rGasLiqEqSPerM + rLiqFilmSPerM);
  const jLimO2Apm2 =
    PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 *
    PHYSICAL_CONSTANTS.FARADAY *
    kOrrMPerS *
    cSatLiqMolPerM3;

  // Parasitic O2 crossover into anode chamber (series: GDL k_O2 + bulk electrolyte spacing dispersion)
  const kGdlMeasured = gdl.measuredOxygenTransferCoeffMPerS.value ?? FALLBACK_ROLLED_GDL_KO2_M_PER_S;
  const kCrossRaw =
    1 / (1 / Math.max(1e-9, kGdlMeasured) + Math.max(1e-4, config.electrodeSpacingM) / BULK_O2_DISPERSION_M2_PER_S);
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

/**
 * Explicitly declared developed-biofilm reference biomass fraction (65% of X_max).
 * This defines a transparent snapshot reference state — NOT a computed steady state.
 */
export const DEVELOPED_REFERENCE_BIOMASS_FRACTION = 0.65;

/**
 * Independent initial biomass fractions for the optional time-dependent experiment.
 * - fresh (4%): early inoculation; OCV remains non-zero per Nernst baseline while loaded I is supply-limited.
 * - partial (30%): partially colonized anode.
 * - mature (65%): aligns with developed-biofilm reference for transparent t=0 comparison.
 */
export const INOCULUM_BIOMASS_FRACTIONS: Record<InoculumConditionId, number> = {
  fresh: 0.04,
  partial: 0.3,
  mature: DEVELOPED_REFERENCE_BIOMASS_FRACTION,
};

/**
 * Deep-clones a SimulationConfig (preserving nested geometry and researchOverrides immutability).
 */
export function cloneConfig(config: SimulationConfig): SimulationConfig {
  return {
    ...config,
    geometry: { ...config.geometry },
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
  const anode = getAnodeMaterial(config.anodeMaterialId);
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const cathode = getCathodeMaterial(config.cathodeMaterialId);
  const membrane =
    config.topology === 'air-cathode-mfc'
      ? getMembraneMaterial('membraneless')
      : getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);

  return {
    catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
    anodeMaterial: {
      id: anode.id,
      name: anode.name,
      source: anode.reference,
      license: anode.license,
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
        activityMultiplier: microbe.activityMultiplier.status,
        ceBonus: microbe.ceBonus.status,
        maxSpecificGrowthRatePerS: microbe.maxSpecificGrowthRatePerS.status,
        halfSaturationCodKgPerM3: microbe.halfSaturationCodKgPerM3.status,
      },
    },
    gdlCatalogueNote: `Active two-film GDL transport record "${gdl.id}" (${gdl.name}); ${gdl.ptfeDiffusionLayers} PTFE diffusion layer(s).`,
  };
}

/**
 * Computes chamber working volume [m³] from parametric chamber geometry.
 */
export function computeGeometryVolumeM3(geometry: ChamberGeometry): number {
  if (geometry.shape === 'cylindrical') {
    const r = geometry.widthM * 0.5;
    return Math.PI * r * r * geometry.heightM;
  }
  return geometry.widthM * geometry.heightM * geometry.depthM;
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

  const anode = getAnodeMaterial(config.anodeMaterialId);
  const cathode = getCathodeMaterial(config.cathodeMaterialId);
  const bareCarbon = getCathodeMaterial('plain-carbon');
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const membrane =
    config.topology === 'air-cathode-mfc'
      ? getMembraneMaterial('membraneless')
      : getMembraneMaterial(config.membraneMaterialId);

  const areas = resolveElectrodeAreas(config);
  const anodeArea = Math.max(1e-6, areas.anodeAreaM2);
  const cathodeArea = Math.max(1e-6, areas.cathodeAreaM2);
  const effectiveCrossSectionM2 = Math.sqrt(anodeArea * cathodeArea);
  const conductivity = computeEffectiveElectrolyteConductivitySPerM(config);

  // Dual-chamber H-cell has an electrolyte bridge constriction factor; single-chamber air-cathode has open cross-section.
  const bridgeFactor = config.topology === 'dual-chamber-hcell' ? 2.2 : 1.05;
  const electrolyteOhm =
    (bridgeFactor * config.electrodeSpacingM) / (conductivity * effectiveCrossSectionM2);

  // Membrane/separator ionic resistance scales with min(A_a, A_c) and aqueous ion mobility Arrhenius(T)
  const membraneAreaFactor = config.topology === 'dual-chamber-hcell' ? 0.65 : 1.0;
  const membraneAsr25 = membrane.areaSpecificResistanceOhmM2.value ?? 0;
  const membraneMobilityFactor = Kinetics.arrheniusFactor(
    config.temperatureK,
    PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL,
    PHYSICAL_CONSTANTS.STANDARD_TEMP_K
  );
  const membraneAsr = membraneAsr25 / Math.max(0.1, membraneMobilityFactor);
  const membraneOhm = membraneAsr / (Math.min(anodeArea, cathodeArea) * membraneAreaFactor);

  // Electrode substrate + catalyst + GDL projected-area resistance (each normalized to its own projected area)
  const anodeAsrBase = anode.areaSpecificResistanceOhmM2.value ?? 0.0005;
  const treatmentResistanceFactor = Math.max(0.25, treatment.resistanceFactor.value ?? 1.0);
  const anodeAsr = anodeAsrBase * treatmentResistanceFactor;

  const refLoading = cathode.referenceLoadingMgPerCm2.value;
  const isZeroLoadingCoated =
    refLoading !== null &&
    refLoading > 0 &&
    config.catalystLoadingMgPerCm2 !== null &&
    config.catalystLoadingMgPerCm2 <= 0;
  const cathodeCatAsr = isZeroLoadingCoated
    ? (bareCarbon.areaSpecificResistanceOhmM2.value ?? 0.0002)
    : (cathode.areaSpecificResistanceOhmM2.value ?? 0.0002);
  const gdlContactAsr = gdl.contactAsrOhmM2.value ?? 1.5e-4;
  const electrodesOhm = anodeAsr / anodeArea + (cathodeCatAsr + gdlContactAsr) / cathodeArea;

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

const VALID_TOPOLOGIES = new Set<string>(['air-cathode-mfc', 'dual-chamber-hcell']);
const VALID_FIDELITIES = new Set<string>(['L0', 'L1']);
const VALID_PROVENANCES = new Set<string>(['illustrative', 'literature', 'calibrated']);
const VALID_CHAMBER_SHAPES = new Set<string>(['rectangular', 'cylindrical']);
const VALID_CONDUCTIVITY_BASES = new Set<string>(['reference_25C', 'measured_at_operating_T']);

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
  if (!Number.isFinite(config.biomassYield) || config.biomassYield < 0) {
    errors.push('biomassYield must be >= 0');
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
  if (!Number.isFinite(config.limitingCurrentDensityApm2) || config.limitingCurrentDensityApm2 <= 0) {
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

  // Catalog integrity validation (reject unknown IDs or cathode-only treatments on the anode)
  if (!hasAnodeMaterial(config.anodeMaterialId)) {
    errors.push(`unknown anodeMaterialId: ${config.anodeMaterialId}`);
  }
  if (!hasCathodeMaterial(config.cathodeMaterialId)) {
    errors.push(`unknown cathodeMaterialId: ${config.cathodeMaterialId}`);
  }
  if (!hasSurfaceTreatment(config.surfaceTreatmentId)) {
    errors.push(`unknown surfaceTreatmentId: ${config.surfaceTreatmentId}`);
  } else if (!isAnodeSurfaceTreatment(config.surfaceTreatmentId)) {
    errors.push(`surfaceTreatmentId "${config.surfaceTreatmentId}" is cathode-scoped and cannot be applied to the anode`);
  }
  if (!hasMembraneMaterial(config.membraneMaterialId)) {
    errors.push(`unknown membraneMaterialId: ${config.membraneMaterialId}`);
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

  // Empirical & organism validity warnings apply only to L1 (L0 is biology- and spacing-independent)
  if (config.fidelity === 'L1') {
    const microbe = getMicrobe(config.microbeId);
    const tempC = config.temperatureK - 273.15;
    if (tempC < microbe.tempMinC || tempC > microbe.tempMaxC) {
      warnings.push('temperature_out_of_organism_range');
    }
    if (config.ph < microbe.phMin || config.ph > microbe.phMax) {
      warnings.push('ph_out_of_organism_range');
    }
    if (config.topology === 'air-cathode-mfc' && config.electrodeSpacingM < 0.01) {
      warnings.push('tight_spacing_oxygen_crossover');
    }
    if (hasCathodeMaterial(config.cathodeMaterialId) && config.catalystLoadingMgPerCm2 !== null && config.catalystLoadingMgPerCm2 > 0) {
      const cat = getCathodeMaterial(config.cathodeMaterialId);
      if (cat.validLoadingRangeMgPerCm2) {
        const [minLoad, maxLoad] = cat.validLoadingRangeMgPerCm2;
        if (config.catalystLoadingMgPerCm2 < minLoad || config.catalystLoadingMgPerCm2 > maxLoad) {
          warnings.push('catalyst_loading_out_of_range');
        }
      }
    }
    if (config.topology === 'air-cathode-mfc' && hasGdl(config.gdlId)) {
      const resolvedOv = resolveResearchOverrides(config.researchOverrides);
      const gdl = getGdl(config.gdlId);
      const sW = resolvedOv.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12;
      if (sW >= 0.7) {
        warnings.push('gdl_flooding_risk');
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function createInitialState(config: SimulationConfig): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    biomassKgPerM3: config.initialBiomassKgPerM3,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
    cumulativeChargeC: 0,
    cumulativeEnergyJ: 0,
  };
}

/**
 * Creates the explicitly declared developed-biofilm reference state for live primary-lab predictions:
 * 65% X_max active biomass proxy and bulk feed COD = initialCodKgPerM3, independent of experiment clock.
 */
export function createDevelopedReferenceState(config: SimulationConfig): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    biomassKgPerM3: DEVELOPED_REFERENCE_BIOMASS_FRACTION * config.maxBiomassKgPerM3,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
    cumulativeChargeC: 0,
    cumulativeEnergyJ: 0,
  };
}

/**
 * Creates an independent t = 0 state for the optional time-dependent experiment
 * using the selected inoculum condition ('fresh' | 'partial' | 'mature').
 */
export function createExperimentInitialState(
  config: SimulationConfig,
  condition: InoculumConditionId
): SimulationState {
  const check = validateConfig(config);
  if (!check.valid) {
    throw new Error(`Invalid MFC configuration: ${check.errors.join('; ')}`);
  }
  const fraction = INOCULUM_BIOMASS_FRACTIONS[condition];
  return {
    timeS: 0,
    codKgPerM3: config.initialCodKgPerM3,
    biomassKgPerM3: fraction * config.maxBiomassKgPerM3,
    cumulativeCodInKg: 0,
    cumulativeCodOutKg: 0,
    cumulativeCodConsumedKg: 0,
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
    codRemovalFraction: snap.codRemovalFraction,
    biomassKgPerM3: snap.state.biomassKgPerM3,
    biofilmCoverage: snap.biofilmCoverage,
    coulombicEfficiency: snap.coulombicEfficiency,
    instantaneousCe: snap.outputs.instantaneousCe,
    cumulativeChargeC: snap.state.cumulativeChargeC,
    cumulativeEnergyJ: snap.state.cumulativeEnergyJ,
  };
}

/**
 * Evaluates instantaneous electrical outputs, mechanistic losses, cathode ORR kinetics,
 * two-film GDL O2 transport, decoupled O2 crossover balance, and biological uptake rate.
 */
export function evaluateCircuit(
  state: SimulationState,
  config: SimulationConfig,
  relief?: CircuitCounterfactualRelief
): CircuitOutputs {
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeArea = Math.max(1e-6, anodeAreaM2);
  const cathodeArea = Math.max(1e-6, cathodeAreaM2);
  const volumeM3 = Math.max(1e-9, config.anodeVolumeM3);
  const ohmicScale = relief?.ohmicScale ?? 1;
  const cathodeActScale = relief?.cathodeActivationScale ?? 1;
  const anodeActScale = relief?.anodeActivationScale ?? 1;
  const o2TransScale = relief?.o2TransportScale ?? 1;
  const supplyScale = relief?.electronSupplyScale ?? 1;

  const rawOhmicBreakdown = computeOhmicBreakdown(config);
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

  // L0: Linear equivalent circuit analytic benchmark (100% independent of biology, cathode ORR, GDL & cathode area)
  if (config.fidelity === 'L0') {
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
        ohmicBreakdown,
        lossBreakdown: {
          reversibleVoltageV: config.openCircuitVoltageV,
          terminalVoltageV: config.openCircuitVoltageV,
          anodeActivationLossV: 0,
          cathodeActivationLossV: 0,
          ohmicLossV: 0,
          concentrationLossV: 0,
          voltageBalanceResidualV: 0,
        },
        effectiveCeCeiling: config.effectiveCoulombicFraction,
        instantaneousCe: 0,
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
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: config.openCircuitVoltageV,
        terminalVoltageV: voltageV,
        anodeActivationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV,
        concentrationLossV: 0,
        voltageBalanceResidualV: config.openCircuitVoltageV - (voltageV + ohmicLossV),
      },
      effectiveCeCeiling: config.effectiveCoulombicFraction,
      instantaneousCe: 0,
      solverStatus: 'ok',
    };
  }

  // L1: Well-mixed biological uptake + material/microbe/cathode-ORR/GDL coupled nonlinear electrochemistry
  const anode = getAnodeMaterial(config.anodeMaterialId);
  const cathode = getCathodeMaterial(config.cathodeMaterialId);
  const bareCarbon = getCathodeMaterial('plain-carbon');
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const microbe = getMicrobe(config.microbeId);
  const overrides = resolveResearchOverrides(config.researchOverrides);

  const monod = Kinetics.monod(state.codKgPerM3, config.halfSaturationCodKgPerM3);

  // Organism-informed temperature response: Arrhenius rise up to tempOptC, thermal denaturation above tempOptC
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

  // Imposed chamber pH: single-chamber Air-Cathode shares bulk pH; H-Cell separates anolyte & catholyte pH.
  // Biological pH activity tracks strictly anolyte pH (where the anodic biofilm resides).
  const { anolytePh, catholytePh } = resolveEffectiveChamberPh(config);
  const phHalfSpan = Math.max(0.6, (microbe.phMax - microbe.phMin) * 0.45);
  const phFactor = Kinetics.phGaussianFactor(anolytePh, microbe.phOpt, phHalfSpan);
  const effectiveConductivity = computeEffectiveElectrolyteConductivitySPerM(config);

  // Surface biocompatibility and biofilm-accessible macro/mesoporous area modestly modulate effective uptake
  // Strictly uses provenanced bioAccessibleAreaFactor — NEVER N₂ BET specificSurfaceArea or cathode catalyst!
  const anodeBioAccess = Math.max(0.5, anode.bioAccessibleAreaFactor.value ?? 1.0);
  const treatmentBioFactor = treatment.attachmentBiocompatFactor.value ?? 1.0;
  const surfaceBioFactor = Math.min(
    1.8,
    Math.max(0.6, treatmentBioFactor * Math.pow(anodeBioAccess, 0.12))
  );

  const microbeActivity = microbe.activityMultiplier.value ?? 1.0;
  const codUptakeRateKgPerM3S =
    config.maxUptakeRatePerS *
    microbeActivity *
    surfaceBioFactor *
    state.biomassKgPerM3 *
    monod *
    tempFactor *
    phFactor *
    supplyScale;
  const rCodTotalKgPerS = codUptakeRateKgPerM3S * volumeM3;

  // Two-film gas/liquid GDL oxygen transport & decoupled crossover conductance
  const transport = computeCathodeO2Transport(config);
  const jLimO2Apm2 = transport.jLimO2Apm2 * o2TransScale;

  // Anaerobic electrogenic recovery fraction f_an,e <= 1 - Y_net (zero double-counting: NO spacingPenalty multiplier!)
  const coulombsPerKgCod =
    (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
    PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;
  const microbeCeBonus = microbe.ceBonus.value ?? 1.0;
  const yNet = Math.min(0.9, Math.max(0, config.biomassYield));
  const fAnEet = Math.min(
    1 - yNet,
    Math.max(0.08, config.effectiveCoulombicFraction * microbeCeBonus)
  );

  /**
   * Decoupled O2 balance at a candidate cell current I [A]:
   * - Cathode ORR consumes ṅ_O2,ORR = I / (4F) [mol/s]
   * - Parasitic crossover enters anode chamber at ṅ_O2,cross = k_O2,cross * C_O2,sat * max(0, 1 - j_c/j_lim) * A_c
   * - Aerobic COD sink M_O2 * ṅ_O2,cross is deducted ONCE from total biological COD uptake before f_an,e
   */
  const calcO2AndSupply = (iA: number) => {
    const jC = iA / cathodeArea;
    const cClRatio = Math.max(0, 1 - jC / Math.max(1e-12, jLimO2Apm2));
    const nO2Orr = iA / (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY);
    const nO2Cross = transport.kCrossoverMPerS * transport.cSatLiqMolPerM3 * cClRatio * cathodeArea;
    const codAerobicKgPerS = Math.min(rCodTotalKgPerS, PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG * nO2Cross);
    const codAnaerobicKgPerS = Math.max(0, rCodTotalKgPerS - codAerobicKgPerS);
    const iSupplyA = Math.max(0, fAnEet * coulombsPerKgCod * codAnaerobicKgPerS);
    const ceCeiling =
      rCodTotalKgPerS > 1e-15 ? fAnEet * (codAnaerobicKgPerS / rCodTotalKgPerS) : fAnEet;
    return { nO2Orr, nO2Cross, codAerobicKgPerS, codAnaerobicKgPerS, iSupplyA, ceCeiling };
  };

  // Explicit half-cell Nernst thermodynamics vs SHE & Ag/AgCl (Logan et al. 2006; unclamped COD activity)
  const halfCell = computeHalfCellThermodynamics({
    temperatureK: config.temperatureK,
    anolytePh,
    catholytePh,
    codKgPerM3: state.codKgPerM3,
    pO2Pa: transport.pO2Pa,
  });
  const eRev = halfCell.thermodynamicEmfV;

  // Cathode ORR kinetics (n_rds = 1, single α_c slope knob, Arrhenius i0_c(T), parallel support + catalyst loading)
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

  if (!Number.isFinite(config.externalResistanceOhm)) {
    const o2Zero = calcO2AndSupply(0);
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
      codUptakeRateKgPerM3S,
      electronSupplyBoundA: o2Zero.iSupplyA,
      activationLossV: 0,
      anodeActivationLossV: 0,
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
      reversibleVoltageV: eRev,
      anodeEquilibriumPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeEquilibriumPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeOperatingPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      referenceElectrodeAgAgClSheV: halfCell.referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRev,
        terminalVoltageV: eRev,
        anodeActivationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        voltageBalanceResidualV: 0,
      },
      effectiveCeCeiling: o2Zero.ceCeiling,
      instantaneousCe: 0,
      solverStatus: 'open_circuit',
    };
  }

  // Anode effective exchange current density [A/m²]:
  // Strictly provenanced bioAccessibleAreaFactor (NEVER √BET) + thermally-bounded Arrhenius activation
  // capped by enzyme thermal denaturation above organism T_opt.
  const treatmentAreaMultiplier = treatment.accessibleAreaMultiplier.value ?? 1.0;
  const anodeAccessibleFactor = anodeBioAccess * treatmentAreaMultiplier;
  const anodeI0Base = anode.exchangeCurrentDensityApm2.value ?? config.exchangeCurrentDensityApm2;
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
  const i0AnodeApm2 = Math.max(
    1e-6,
    anodeI0Base * anodeAccessibleFactor * 25 * anodeThermalActivation
  );

  // Cathodic O2 transport limiting current [A] scales strictly with cathodeAreaM2 (NEVER anode area or BET!)
  const iTransportMaxA = jLimO2Apm2 * cathodeArea * TRANSPORT_PLATEAU_FRACTION;

  // Exact O(1) closed-form fixed point of I_supply(I) = max(0, I_bio - I_cross,0 + L * I) on [0, I_trans]:
  // Since k_cross <= k_ORR and f_an,e <= 1 - Y_net < 1, slope L = f_an,e * (k_cross / k_ORR) < 1 strictly.
  // Eliminates Picard convergence lag under flooded GDL regimes (L -> f_an,e), closing currentA <= electronSupplyBoundA
  // and instantaneousCe <= effectiveCeCeiling to machine precision (< 1e-15).
  const iBioMaxA = fAnEet * coulombsPerKgCod * rCodTotalKgPerS;
  const iLimRawA = jLimO2Apm2 * cathodeArea;
  const iCrossZeroA =
    iLimRawA > 0
      ? fAnEet *
        PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 *
        PHYSICAL_CONSTANTS.FARADAY *
        transport.kCrossoverMPerS *
        transport.cSatLiqMolPerM3 *
        cathodeArea
      : 0;
  const slopeL = iLimRawA > 0 ? iCrossZeroA / iLimRawA : 0;
  const iSupplyFixedA =
    iBioMaxA <= iCrossZeroA
      ? 0
      : slopeL < 1 - 1e-12
        ? (iBioMaxA - iCrossZeroA) / (1 - slopeL)
        : Number.POSITIVE_INFINITY;
  const isTransportBound = iTransportMaxA <= iSupplyFixedA;
  let iUpperA = Math.min(iTransportMaxA, iSupplyFixedA);
  // Guard IEEE-754 last-bit rounding so solved current never exceeds electronSupplyBoundA even by 1 ULP
  if (!isTransportBound && iUpperA > 0) {
    const supAtUpper = calcO2AndSupply(iUpperA).iSupplyA;
    if (iUpperA > supAtUpper) {
      iUpperA = Math.max(0, iUpperA * (1 - 1e-15));
    }
  }

  if (iUpperA <= 1e-12 || eRev <= 1e-9) {
    const o2Zero = calcO2AndSupply(0);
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
      codUptakeRateKgPerM3S,
      electronSupplyBoundA: o2Zero.iSupplyA,
      activationLossV: 0,
      anodeActivationLossV: 0,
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
      reversibleVoltageV: eRev,
      anodeEquilibriumPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeEquilibriumPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeOperatingPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      referenceElectrodeAgAgClSheV: halfCell.referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRev,
        terminalVoltageV: 0,
        anodeActivationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        voltageBalanceResidualV: eRev,
      },
      effectiveCeCeiling: o2Zero.ceCeiling,
      instantaneousCe: 0,
      solverStatus: cappedStatus,
    };
  }

  const computeLosses = (iA: number) => {
    const jAnode = iA / anodeArea;
    const jCathode = iA / cathodeArea;
    const etaAnode =
      Kinetics.activationOverpotential(jAnode, i0AnodeApm2, config.temperatureK, 2) * anodeActScale;
    const rawEtaCathode = isCoatedCatalyst
      ? Kinetics.invertParallelCathodeButlerVolmer(
          jCathode,
          supportI0Eff,
          supportAlphaEff,
          catI0Eff,
          catAlphaEff,
          fLoad,
          config.temperatureK
        )
      : Kinetics.invertAsymmetricButlerVolmer(
          jCathode,
          catI0Eff,
          catAlphaEff,
          config.temperatureK
        );
    const etaCathode = rawEtaCathode * cathodeActScale;
    const etaOhm = iA * rOhmic;
    const ratioO2 = Math.min(TRANSPORT_PLATEAU_FRACTION, jCathode / Math.max(1e-12, jLimO2Apm2));
    const etaConc =
      -((PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) /
        (effectiveCathodeAlpha * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(1 - ratioO2);
    return { etaAnode, etaCathode, rawEtaCathode, etaOhm, etaConc };
  };

  // Residual f(I) = E_rev - losses(I) - I * R_ext. Strictly decreasing in I.
  const residual = (iA: number): number => {
    const { etaAnode, etaCathode, etaOhm, etaConc } = computeLosses(iA);
    return eRev - etaAnode - etaCathode - etaOhm - etaConc - iA * config.externalResistanceOhm;
  };

  const f0 = residual(0);
  if (f0 < 0) {
    const o2Zero = calcO2AndSupply(0);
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
      codUptakeRateKgPerM3S,
      electronSupplyBoundA: o2Zero.iSupplyA,
      activationLossV: 0,
      anodeActivationLossV: 0,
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
      reversibleVoltageV: eRev,
      anodeEquilibriumPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeEquilibriumPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      anodeOperatingPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
      cathodeOperatingPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
      referenceElectrodeAgAgClSheV: halfCell.referenceElectrodeAgAgClSheV,
      effectiveElectrolyteConductivitySPerM: effectiveConductivity,
      biologicalPhActivityFactor: phFactor,
      biologicalTempActivityFactor: tempFactor,
      effectiveInternalResistanceOhm: rOhmic,
      ohmicBreakdown,
      lossBreakdown: {
        reversibleVoltageV: eRev,
        terminalVoltageV: 0,
        anodeActivationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        voltageBalanceResidualV: eRev,
      },
      effectiveCeCeiling: o2Zero.ceCeiling,
      instantaneousCe: 0,
      solverStatus: 'no_feasible_solution',
    };
  }

  const fUpper = residual(iUpperA);
  let solvedI: number;
  let status: SolverStatus = 'ok';

  if (fUpper >= 0) {
    solvedI = iUpperA;
    status = isTransportBound ? 'transport_limited' : 'supply_limited';
  } else {
    // Safeguarded Newton-Raphson with exact analytic derivative d(residual)/dI (< 8 iterations to 1e-13 V)
    const fThermo = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK);
    const invFThermo = 1 / fThermo;
    const concPrefactor = invFThermo / effectiveCathodeAlpha;
    const rTotalLinear = rOhmic + config.externalResistanceOhm;
    const i0CatEffScaled = isCoatedCatalyst ? fLoad * catI0Eff : catI0Eff;

    let lo = 0;
    let hi = iUpperA;
    // Start from linear ohmic estimate clipped strictly inside (lo, hi)
    let curr = Math.min(hi * 0.5, Math.max(lo, (eRev * 0.5) / Math.max(1e-6, rTotalLinear)));
    if (!(curr > lo && curr < hi)) curr = 0.5 * (lo + hi);

    for (let iter = 0; iter < 48; iter++) {
      const { etaAnode, etaCathode, rawEtaCathode, etaOhm, etaConc } = computeLosses(curr);
      const rVal = eRev - etaAnode - etaCathode - etaOhm - etaConc - curr * config.externalResistanceOhm;
      if (Math.abs(rVal) <= 1e-13 * Math.max(1, eRev)) {
        lo = curr;
        hi = curr;
        break;
      }
      if (rVal > 0) {
        lo = curr;
      } else {
        hi = curr;
      }
      if (hi - lo <= 1e-13 * Math.max(1, hi)) break;

      // Exact analytic derivative df/dI < 0
      const jA = curr / anodeArea;
      const dEtaAdI = (invFThermo / (anodeArea * Math.hypot(jA, 2 * i0AnodeApm2))) * anodeActScale;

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
      const denomConc = Math.max(1e-12, jLimO2Apm2 * (1 - Math.min(TRANSPORT_PLATEAU_FRACTION, jC / Math.max(1e-12, jLimO2Apm2))));
      const dEtaConcDI = concPrefactor / (cathodeArea * denomConc);

      const dfdI = -(dEtaAdI + dEtaCdI + dEtaConcDI + rTotalLinear);
      const next = curr - rVal / dfdI;
      curr = next > lo && next < hi ? next : 0.5 * (lo + hi);
    }
    solvedI = 0.5 * (lo + hi);
  }

  const { etaAnode, etaCathode, etaOhm, etaConc } = computeLosses(solvedI);
  const terminalV = Math.max(0, solvedI * config.externalResistanceOhm);
  const powerW = terminalV * solvedI;
  const voltageBalanceResidualV = eRev - (terminalV + etaAnode + etaCathode + etaOhm + etaConc);
  const o2Solved = calcO2AndSupply(solvedI);

  const theoreticalCurrentA = coulombsPerKgCod * rCodTotalKgPerS;
  const instantaneousCe =
    theoreticalCurrentA > 1e-12 ? Math.min(1, Math.max(0, solvedI / theoreticalCurrentA)) : 0;

  const jAnode = solvedI / anodeArea;
  const jCathode = solvedI / cathodeArea;
  // Operating half-cell potentials vs SHE (eta_conc_a = 0 in L1; cathodic concentration enters cathode only)
  const anodeOperatingPotentialSheV = halfCell.anodeEquilibriumPotentialSheV + etaAnode;
  const cathodeOperatingPotentialSheV =
    halfCell.cathodeEquilibriumPotentialSheV - etaCathode - etaConc;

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
    codUptakeRateKgPerM3S,
    electronSupplyBoundA: o2Solved.iSupplyA,
    activationLossV: etaAnode + etaCathode,
    anodeActivationLossV: etaAnode,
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
    reversibleVoltageV: eRev,
    anodeEquilibriumPotentialSheV: halfCell.anodeEquilibriumPotentialSheV,
    cathodeEquilibriumPotentialSheV: halfCell.cathodeEquilibriumPotentialSheV,
    anodeOperatingPotentialSheV,
    cathodeOperatingPotentialSheV,
    referenceElectrodeAgAgClSheV: halfCell.referenceElectrodeAgAgClSheV,
    effectiveElectrolyteConductivitySPerM: effectiveConductivity,
    biologicalPhActivityFactor: phFactor,
    biologicalTempActivityFactor: tempFactor,
    effectiveInternalResistanceOhm: rOhmic,
    ohmicBreakdown,
    lossBreakdown: {
      reversibleVoltageV: eRev,
      terminalVoltageV: terminalV,
      anodeActivationLossV: etaAnode,
      cathodeActivationLossV: etaCathode,
      ohmicLossV: etaOhm,
      concentrationLossV: etaConc,
      voltageBalanceResidualV,
    },
    effectiveCeCeiling: o2Solved.ceCeiling,
    instantaneousCe,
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
  if (config.fidelity === 'L1' && state.codKgPerM3 <= 1e-9) {
    warnings.push('substrate_depleted_nernst_floor');
  }

  const V = config.anodeVolumeM3;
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

  const biofilmCoverage =
    state.biomassKgPerM3 <= 0
      ? 0
      : Math.min(1, Math.max(0, state.biomassKgPerM3 / Math.max(1e-6, config.maxBiomassKgPerM3)));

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
    areaToVolumeRatioPerM,
    warnings,
  };
}

/**
 * Deterministically advances the simulation by dtSeconds using CFL-safe conservative
 * midpoint (RK2) substeps so playback speed and seek chunks agree within < 1e-6.
 */
export function stepSimulation(
  currentState: SimulationState,
  config: SimulationConfig,
  dtSeconds: number
): SimulationState {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return currentState;
  }

  const V = config.anodeVolumeM3;
  const Q = config.flowRateM3PerS;
  if (!Number.isFinite(V) || V <= 0 || !Number.isFinite(Q) || Q < 0) {
    throw new Error('stepSimulation requires finite anodeVolumeM3 > 0 and flowRateM3PerS >= 0');
  }
  const dilutionRate = Q / V;
  const hCfl = dilutionRate > 1e-12 ? MAX_CFL_DILUTION_STEP / dilutionRate : MAX_SUBSTEP_S;
  const hMax = Math.min(MAX_SUBSTEP_S, hCfl);
  const substeps = Math.max(1, Math.ceil(dtSeconds / hMax));
  const h = dtSeconds / substeps;

  let next: SimulationState = { ...currentState };

  for (let i = 0; i < substeps; i++) {
    const out1 = evaluateCircuit(next, config);

    if (config.fidelity === 'L0') {
      next = {
        ...next,
        timeS: next.timeS + h,
        cumulativeChargeC: next.cumulativeChargeC + out1.currentA * h,
        cumulativeEnergyJ: next.cumulativeEnergyJ + out1.powerW * h,
      };
      continue;
    }

    // L1 Stage 1 (midpoint predictor at t + h/2)
    const halfH = 0.5 * h;
    const codMassStart = next.codKgPerM3 * V;
    const codInHalf = Q * config.influentCodKgPerM3 * halfH;
    const codOutHalf = Math.min(Q * next.codKgPerM3 * halfH, codMassStart + codInHalf);
    const availHalf = Math.max(0, codMassStart + codInHalf - codOutHalf);
    const consHalf = Math.min(out1.codUptakeRateKgPerM3S * V * halfH, availHalf);
    const midCodKgPerM3 = Math.max(0, availHalf - consHalf) / V;

    let midBiomass = 0;
    if (next.biomassKgPerM3 > 0) {
      const growthHalf =
        ((config.biomassYield * consHalf) / V) *
        Math.max(0, 1 - next.biomassKgPerM3 / config.maxBiomassKgPerM3);
      const decayHalf = (config.biomassDecayRatePerS + dilutionRate * 0.05) * next.biomassKgPerM3 * halfH;
      midBiomass = Math.max(0, next.biomassKgPerM3 + growthHalf - decayHalf);
    }

    const midState: SimulationState = {
      ...next,
      timeS: next.timeS + halfH,
      codKgPerM3: midCodKgPerM3,
      biomassKgPerM3: midBiomass,
    };

    // L1 Stage 2 (conservative midpoint flux update over full substep h)
    const out2 = evaluateCircuit(midState, config);
    const codInKg = Q * config.influentCodKgPerM3 * h;
    const codOutKg = Math.min(Q * midCodKgPerM3 * h, codMassStart + codInKg);
    const availableCodKg = Math.max(0, codMassStart + codInKg - codOutKg);
    const rawConsumedKg = out2.codUptakeRateKgPerM3S * V * h;
    const actualConsumedKg = Math.min(rawConsumedKg, availableCodKg);
    const nextCodKg = Math.max(0, availableCodKg - actualConsumedKg);
    const nextCodKgPerM3 = nextCodKg / V;

    // Preserve sterile abiotic controls strictly (X_0 === 0 stays 0)
    let nextBiomass = 0;
    if (next.biomassKgPerM3 > 0) {
      const growthFactor = Math.max(0, 1 - midBiomass / config.maxBiomassKgPerM3);
      const dBiomassGrowth = ((config.biomassYield * actualConsumedKg) / V) * growthFactor;
      const dBiomassDecay = config.biomassDecayRatePerS * midBiomass * h;
      const dBiomassWashout = dilutionRate * 0.05 * midBiomass * h;
      nextBiomass = Math.max(0, next.biomassKgPerM3 + dBiomassGrowth - dBiomassDecay - dBiomassWashout);
    }

    const stepScale = rawConsumedKg > 1e-15 ? actualConsumedKg / rawConsumedKg : 1;
    const effectiveI = out2.currentA * stepScale;
    const effectiveP = out2.powerW * stepScale;

    next = {
      timeS: next.timeS + h,
      codKgPerM3: nextCodKgPerM3,
      biomassKgPerM3: nextBiomass,
      cumulativeCodInKg: next.cumulativeCodInKg + codInKg,
      cumulativeCodOutKg: next.cumulativeCodOutKg + codOutKg,
      cumulativeCodConsumedKg: next.cumulativeCodConsumedKg + actualConsumedKg,
      cumulativeChargeC: next.cumulativeChargeC + effectiveI * h,
      cumulativeEnergyJ: next.cumulativeEnergyJ + effectiveP * h,
    };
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
 * Uses a log-spaced grid spanning [2 Ω, 50 kΩ], adaptively refines the peak-power load R_opt
 * (capturing sharp supply/transport-limited knees to < 0.5% error), and includes the active R_ext.
 */
export function computePolarizationCurve(
  state: SimulationState,
  config: SimulationConfig,
  sampleCount = 48
): PolarizationPoint[] {
  const count = Math.max(4, sampleCount);
  const logMax = Math.log10(50000);
  const logMin = Math.log10(2);

  const resistances: number[] = [];
  for (let i = 0; i < count; i++) {
    const frac = i / Math.max(1, count - 1);
    resistances.push(Math.pow(10, logMax - frac * (logMax - logMin)));
  }

  // Coarse scan to bracket the true peak-power resistance (including supply/transport knee)
  let bestIdx = 0;
  let bestPower = -1;
  for (let i = 0; i < resistances.length; i++) {
    const out = evaluateCircuit(state, { ...config, externalResistanceOhm: resistances[i] });
    if (out.powerDensityWpm2 > bestPower) {
      bestPower = out.powerDensityWpm2;
      bestIdx = i;
    }
  }

  // Local ternary refinement around the coarse peak
  const hiBracket = resistances[Math.max(0, bestIdx - 1)];
  const loBracket = resistances[Math.min(resistances.length - 1, bestIdx + 1)];
  let lo = Math.min(loBracket, hiBracket);
  let hi = Math.max(loBracket, hiBracket);
  for (let iter = 0; iter < 20; iter++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const p1 = evaluateCircuit(state, { ...config, externalResistanceOhm: m1 }).powerDensityWpm2;
    const p2 = evaluateCircuit(state, { ...config, externalResistanceOhm: m2 }).powerDensityWpm2;
    if (p1 < p2) {
      lo = m1;
    } else {
      hi = m2;
    }
  }
  const rOpt = 0.5 * (lo + hi);

  // Inject rOpt and active externalResistanceOhm into nearest non-endpoint slots while preserving count
  const injectResistance = (targetR: number, protectedIdx: number | null): number => {
    if (!Number.isFinite(targetR) || targetR <= 0) return -1;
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
    }
    return nearestIdx;
  };

  const optSlot = injectResistance(rOpt, null);
  if (
    Number.isFinite(config.externalResistanceOhm) &&
    config.externalResistanceOhm >= 2 &&
    config.externalResistanceOhm <= 50000
  ) {
    const alreadyCloseToOpt =
      Math.abs(Math.log10(config.externalResistanceOhm) - Math.log10(rOpt)) < 0.01;
    if (!alreadyCloseToOpt) {
      injectResistance(config.externalResistanceOhm, optSlot);
    }
  }

  const points: PolarizationPoint[] = [];
  const ocvOut = evaluateCircuit(state, {
    ...config,
    externalResistanceOhm: Number.POSITIVE_INFINITY,
  });
  points.push(circuitOutputToPolarizationPoint(Number.POSITIVE_INFINITY, ocvOut));

  for (const rExt of resistances) {
    const out = evaluateCircuit(state, { ...config, externalResistanceOhm: rExt });
    points.push(circuitOutputToPolarizationPoint(rExt, out));
  }

  return points.sort((a, b) => a.currentA - b.currentA || b.voltageV - a.voltageV);
}
