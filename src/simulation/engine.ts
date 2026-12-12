import {
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getMembraneMaterial,
  getSurfaceTreatment,
  hasAnodeMaterial,
  hasCathodeMaterial,
  hasMembraneMaterial,
  hasSurfaceTreatment,
  isAnodeSurfaceTreatment,
} from '../data/catalogs/materials.ts';
import { getMicrobe, hasMicrobe } from '../data/catalogs/microbes.ts';
import type { ManifestCatalogProvenance } from '../data/catalogs/provenance.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from './constants.ts';
import type {
  ChamberGeometry,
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
 * Deep-clones a SimulationConfig (preserving nested geometry immutability).
 */
export function cloneConfig(config: SimulationConfig): SimulationConfig {
  return {
    ...config,
    geometry: { ...config.geometry },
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
  const defaultGdl = getDefaultGdlForTopology(config.topology);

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
        ecsaM2PerG: cathode.ecsaM2PerG.status,
        betSpecificAreaM2PerG: cathode.betSpecificAreaM2PerG.status,
        exchangeCurrentDensityApm2: cathode.exchangeCurrentDensityApm2.status,
        transferCoefficientAlpha: cathode.transferCoefficientAlpha.status,
        areaSpecificResistanceOhmM2: cathode.areaSpecificResistanceOhmM2.status,
      },
    },
    membraneMaterial: {
      id: membrane.id,
      name: membrane.name,
      source: membrane.reference,
      license: membrane.license,
      keyStatuses: {
        areaSpecificResistanceOhmM2: membrane.areaSpecificResistanceOhmM2.status,
        oxygenCrossoverFactor: membrane.oxygenCrossoverFactor.status,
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
    gdlCatalogueNote: `Default topology GDL catalogue record "${defaultGdl.id}" (${defaultGdl.name}) is metadata only in current L1; two-film GDL transport activates in Issue #5.`,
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
 * electrolyte conductivity, electrode materials, surface treatment, and membrane.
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
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const membrane =
    config.topology === 'air-cathode-mfc'
      ? getMembraneMaterial('membraneless')
      : getMembraneMaterial(config.membraneMaterialId);

  const area = Math.max(1e-6, config.electrodeAreaM2);
  const conductivity = Math.max(0.05, config.electrolyteConductivitySPerM);

  // Dual-chamber H-cell has an electrolyte bridge constriction factor; single-chamber air-cathode has open cross-section.
  const bridgeFactor = config.topology === 'dual-chamber-hcell' ? 2.2 : 1.05;
  const electrolyteOhm = (bridgeFactor * config.electrodeSpacingM) / (conductivity * area);

  // Membrane/separator ionic resistance (bridge cross-section ~65% of electrode area in H-cell)
  const membraneAreaFactor = config.topology === 'dual-chamber-hcell' ? 0.65 : 1.0;
  const membraneAsr = membrane.areaSpecificResistanceOhmM2.value ?? 0;
  const membraneOhm = membraneAsr / (area * membraneAreaFactor);

  // Electrode substrate + catalyst projected-area resistance (never uses quarantined upstream conductivity index)
  const anodeAsrBase = anode.areaSpecificResistanceOhmM2.value ?? 0.0005;
  const treatmentResistanceFactor = Math.max(0.25, treatment.resistanceFactor.value ?? 1.0);
  const anodeAsr = anodeAsrBase * treatmentResistanceFactor;
  const cathodeAsr = cathode.areaSpecificResistanceOhmM2.value ?? 0.0002;
  const electrodesOhm = (anodeAsr + cathodeAsr) / area;

  // Wire, terminal clip, and current-collector junction resistance
  const contactsOhm = config.topology === 'dual-chamber-hcell' ? 12 : 8;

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
  if (!Number.isFinite(config.electrodeAreaM2) || config.electrodeAreaM2 <= 0) {
    errors.push('electrodeAreaM2 must be > 0');
  }
  if (!Number.isFinite(config.electrodeSpacingM) || config.electrodeSpacingM <= 0) {
    errors.push('electrodeSpacingM must be > 0');
  }
  if (!Number.isFinite(config.electrolyteConductivitySPerM) || config.electrolyteConductivitySPerM <= 0) {
    errors.push('electrolyteConductivitySPerM must be > 0');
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
  if (!hasMicrobe(config.microbeId)) {
    errors.push(`unknown microbeId: ${config.microbeId}`);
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
 * Evaluates instantaneous electrical outputs, mechanistic losses, and biological uptake rate.
 */
export function evaluateCircuit(state: SimulationState, config: SimulationConfig): CircuitOutputs {
  const area = config.electrodeAreaM2;
  const ohmicBreakdown = computeOhmicBreakdown(config);
  const rOhmic = ohmicBreakdown.totalOhmicOhm;

  // L0: Linear equivalent circuit analytic benchmark
  if (config.fidelity === 'L0') {
    if (!Number.isFinite(config.externalResistanceOhm)) {
      return {
        voltageV: config.openCircuitVoltageV,
        currentA: 0,
        powerW: 0,
        currentDensityApm2: 0,
        powerDensityWpm2: 0,
        codUptakeRateKgPerM3S: 0,
        electronSupplyBoundA: Number.POSITIVE_INFINITY,
        activationLossV: 0,
        anodeActivationLossV: 0,
        cathodeActivationLossV: 0,
        ohmicLossV: 0,
        concentrationLossV: 0,
        reversibleVoltageV: config.openCircuitVoltageV,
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
    return {
      voltageV,
      currentA,
      powerW,
      currentDensityApm2: currentA / area,
      powerDensityWpm2: powerW / area,
      codUptakeRateKgPerM3S: 0,
      electronSupplyBoundA: Number.POSITIVE_INFINITY,
      activationLossV: 0,
      anodeActivationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV,
      concentrationLossV: 0,
      reversibleVoltageV: config.openCircuitVoltageV,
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

  // L1: Well-mixed biological uptake + material/microbe-coupled nonlinear electrochemistry
  const anode = getAnodeMaterial(config.anodeMaterialId);
  const cathode = getCathodeMaterial(config.cathodeMaterialId);
  const treatment = resolveAnodeTreatment(config.surfaceTreatmentId);
  const membrane =
    config.topology === 'air-cathode-mfc'
      ? getMembraneMaterial('membraneless')
      : getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);

  const monod = Kinetics.monod(state.codKgPerM3, config.halfSaturationCodKgPerM3);

  // Organism-informed temperature response: Arrhenius rise up to tempOptC, thermal stress drop above tempMaxC
  const tempC = config.temperatureK - 273.15;
  const optTempK = microbe.tempOptC + 273.15;
  let tempFactor: number;
  if (tempC <= microbe.tempOptC) {
    tempFactor = Math.min(1.6, Math.max(0.05, Kinetics.arrheniusFactor(config.temperatureK, 42000, optTempK)));
  } else {
    const excessSpan = Math.max(5, microbe.tempMaxC - microbe.tempOptC);
    const ratio = (tempC - microbe.tempOptC) / excessSpan;
    tempFactor = Math.max(0.05, Math.exp(-1.6 * ratio * ratio));
  }

  // Organism-informed pH Gaussian window
  const phHalfSpan = Math.max(0.6, (microbe.phMax - microbe.phMin) * 0.45);
  const phFactor = Kinetics.phGaussianFactor(config.ph, microbe.phOpt, phHalfSpan);

  // Surface biocompatibility and biofilm-accessible macro/mesoporous area modestly modulate effective uptake
  // Strictly uses provenanced bioAccessibleAreaFactor — NEVER N₂ BET specificSurfaceArea!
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
    phFactor;

  // Oxygen crossover penalty (more significant in membraneless air-cathode at tight spacing)
  const spacingRefM = 0.025;
  const membraneCrossover = membrane.oxygenCrossoverFactor.value ?? 0.08;
  const spacingPenalty =
    config.topology === 'air-cathode-mfc'
      ? Math.min(0.42, membraneCrossover * Math.min(2.0, spacingRefM / Math.max(0.005, config.electrodeSpacingM)))
      : membraneCrossover * Math.min(1.5, spacingRefM / Math.max(0.008, config.electrodeSpacingM));

  const microbeCeBonus = microbe.ceBonus.value ?? 1.0;
  const effectiveCeCeiling = Math.min(
    0.92,
    Math.max(0.08, config.effectiveCoulombicFraction * microbeCeBonus * (1 - spacingPenalty))
  );

  // Faradaic electron supply bound: I_supply = CE_eff * (4F / 0.032) * r_COD * V
  const coulombsPerKgCod =
    (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
    PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;

  const electronSupplyBoundA = Math.max(
    0,
    effectiveCeCeiling * coulombsPerKgCod * codUptakeRateKgPerM3S * config.anodeVolumeM3
  );

  // Reversible cell voltage: topology baseline (air-cathode has slightly higher O2 availability at GDL)
  // modulated by substrate availability via Nernst-like term
  const topologyOcvShift = config.topology === 'air-cathode-mfc' ? 0.03 : 0.0;
  const substrateActivity = Math.max(
    1e-6,
    state.codKgPerM3 / Math.max(1e-6, config.halfSaturationCodKgPerM3)
  );
  const eRev = Math.max(
    0,
    config.openCircuitVoltageV +
      topologyOcvShift +
      ((PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) / (4 * PHYSICAL_CONSTANTS.FARADAY)) *
        Math.log(Math.min(10, substrateActivity))
  );

  if (!Number.isFinite(config.externalResistanceOhm)) {
    return {
      voltageV: eRev,
      currentA: 0,
      powerW: 0,
      currentDensityApm2: 0,
      powerDensityWpm2: 0,
      codUptakeRateKgPerM3S,
      electronSupplyBoundA,
      activationLossV: 0,
      anodeActivationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV: 0,
      concentrationLossV: 0,
      reversibleVoltageV: eRev,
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
      effectiveCeCeiling,
      instantaneousCe: 0,
      solverStatus: 'open_circuit',
    };
  }

  // Effective anode & cathode exchange current densities [A/m²]:
  // - Anode uses ONLY provenanced bioAccessibleAreaFactor × treatment.accessibleAreaMultiplier (NEVER N₂ BET √SSA!).
  // - Cathode uses ONLY provenanced catalyst exchangeCurrentDensityApm2 (NEVER √BET!).
  // - Air-cathode GDL boost stays as explicit L1 topology placeholder until two-film GDL transport lands in Issue #5.
  const treatmentAreaMultiplier = treatment.accessibleAreaMultiplier.value ?? 1.0;
  const anodeAccessibleFactor = anodeBioAccess * treatmentAreaMultiplier;
  const cathodeGdlBoost = config.topology === 'air-cathode-mfc' ? 1.8 : 1.0;

  const anodeI0Base = anode.exchangeCurrentDensityApm2.value ?? config.exchangeCurrentDensityApm2;
  const cathodeI0Base = cathode.exchangeCurrentDensityApm2.value ?? config.exchangeCurrentDensityApm2;
  const i0AnodeApm2 = Math.max(1e-6, anodeI0Base * anodeAccessibleFactor * 25);
  const i0CathodeApm2 = Math.max(1e-6, cathodeI0Base * 10 * cathodeGdlBoost);

  // Limiting current density depends strictly on topology O₂ supply config (NEVER anode N₂ BET!).
  // Two-film gas/liquid GDL transport replaces this L1 parameter in Issue #5.
  const effectiveLimitingApm2 =
    config.limitingCurrentDensityApm2 * (config.topology === 'air-cathode-mfc' ? 1.45 : 1.0);

  const iTransportMaxA = effectiveLimitingApm2 * area * 0.9999;
  const isTransportBound = iTransportMaxA < electronSupplyBoundA;
  const iUpperA = Math.min(electronSupplyBoundA, iTransportMaxA);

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
      powerDensityWpm2: 0,
      codUptakeRateKgPerM3S,
      electronSupplyBoundA,
      activationLossV: 0,
      anodeActivationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV: 0,
      concentrationLossV: 0,
      reversibleVoltageV: eRev,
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
      effectiveCeCeiling,
      instantaneousCe: 0,
      solverStatus: cappedStatus,
    };
  }

  const computeLosses = (iA: number) => {
    const j = iA / area;
    const etaAnode = Kinetics.activationOverpotential(j, i0AnodeApm2, config.temperatureK, 2);
    const etaCathode = Kinetics.activationOverpotential(j, i0CathodeApm2, config.temperatureK, 4);
    const etaOhm = iA * rOhmic;
    const ratio = Math.min(0.9999, j / effectiveLimitingApm2);
    const etaConc =
      -((PHYSICAL_CONSTANTS.GAS_CONSTANT * config.temperatureK) / (2 * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(1 - ratio);
    return { etaAnode, etaCathode, etaOhm, etaConc };
  };

  // Residual f(I) = E_rev - losses(I) - I * R_ext. Strictly decreasing in I.
  const residual = (iA: number): number => {
    const { etaAnode, etaCathode, etaOhm, etaConc } = computeLosses(iA);
    return eRev - etaAnode - etaCathode - etaOhm - etaConc - iA * config.externalResistanceOhm;
  };

  const f0 = residual(0);
  if (f0 < 0) {
    return {
      voltageV: 0,
      currentA: 0,
      powerW: 0,
      currentDensityApm2: 0,
      powerDensityWpm2: 0,
      codUptakeRateKgPerM3S,
      electronSupplyBoundA,
      activationLossV: 0,
      anodeActivationLossV: 0,
      cathodeActivationLossV: 0,
      ohmicLossV: 0,
      concentrationLossV: 0,
      reversibleVoltageV: eRev,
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
      effectiveCeCeiling,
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
    let lo = 0;
    let hi = iUpperA;
    for (let iter = 0; iter < 64; iter++) {
      const mid = 0.5 * (lo + hi);
      if (residual(mid) > 0) {
        lo = mid;
      } else {
        hi = mid;
      }
      if (hi - lo <= 1e-12 * Math.max(1, hi)) break;
    }
    solvedI = 0.5 * (lo + hi);
  }

  const { etaAnode, etaCathode, etaOhm, etaConc } = computeLosses(solvedI);
  const terminalV = Math.max(0, solvedI * config.externalResistanceOhm);
  const powerW = terminalV * solvedI;
  const voltageBalanceResidualV = eRev - (terminalV + etaAnode + etaCathode + etaOhm + etaConc);

  const theoreticalCurrentA = coulombsPerKgCod * codUptakeRateKgPerM3S * config.anodeVolumeM3;
  const instantaneousCe =
    theoreticalCurrentA > 1e-12 ? Math.min(1, Math.max(0, solvedI / theoreticalCurrentA)) : 0;

  return {
    voltageV: terminalV,
    currentA: solvedI,
    powerW,
    currentDensityApm2: solvedI / area,
    powerDensityWpm2: powerW / area,
    codUptakeRateKgPerM3S,
    electronSupplyBoundA,
    activationLossV: etaAnode + etaCathode,
    anodeActivationLossV: etaAnode,
    cathodeActivationLossV: etaCathode,
    ohmicLossV: etaOhm,
    concentrationLossV: etaConc,
    reversibleVoltageV: eRev,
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
    effectiveCeCeiling,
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

  const areaToVolumeRatioPerM = config.electrodeAreaM2 / Math.max(1e-9, V);

  return {
    snapshotKind,
    state: { ...state },
    outputs,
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
 * Computes a quasi-steady polarization curve (I–V and P–I) at the current frozen state.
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
  points.push({
    externalResistanceOhm: Number.POSITIVE_INFINITY,
    currentA: 0,
    currentDensityApm2: 0,
    voltageV: ocvOut.voltageV,
    powerW: 0,
    powerDensityWpm2: 0,
  });

  for (const rExt of resistances) {
    const out = evaluateCircuit(state, { ...config, externalResistanceOhm: rExt });
    points.push({
      externalResistanceOhm: rExt,
      currentA: out.currentA,
      currentDensityApm2: out.currentDensityApm2,
      voltageV: out.voltageV,
      powerW: out.powerW,
      powerDensityWpm2: out.powerDensityWpm2,
    });
  }

  return points.sort((a, b) => a.currentA - b.currentA || b.voltageV - a.voltageV);
}
