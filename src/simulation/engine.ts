import {
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
  getSurfaceTreatment,
} from '../data/catalogs/materials.ts';
import { getMicrobe } from '../data/catalogs/microbes.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from './constants.ts';
import type {
  ChamberGeometry,
  CircuitOutputs,
  ConfigValidationResult,
  DerivedOhmicBreakdown,
  PolarizationPoint,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
} from './types.ts';

const MAX_SUBSTEP_S = 600; // 10 minutes max ODE substep for numerical stability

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
  const treatment = getSurfaceTreatment(config.surfaceTreatmentId);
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
  const membraneOhm = membrane.areaSpecificResistanceOhmM2 / (area * membraneAreaFactor);

  // Electrode substrate + catalyst area-specific resistance
  const anodeAsr = anode.areaSpecificResistanceOhmM2 / Math.max(0.5, treatment.conductivityFactor);
  const cathodeAsr = cathode.areaSpecificResistanceOhmM2;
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

/**
 * Validates physical bounds and flags out-of-range conditions.
 * Never silently mutates invalid configs.
 */
export function validateConfig(config: SimulationConfig): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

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
    !Number.isFinite(config.geometry.widthM) ||
    config.geometry.widthM <= 0 ||
    !Number.isFinite(config.geometry.heightM) ||
    config.geometry.heightM <= 0 ||
    !Number.isFinite(config.geometry.depthM) ||
    config.geometry.depthM <= 0
  ) {
    errors.push('geometry dimensions must be > 0');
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
  if (!Number.isFinite(config.initialBiomassKgPerM3) || config.initialBiomassKgPerM3 < 0) {
    errors.push('initialBiomassKgPerM3 must be >= 0');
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

  // Empirical & organism validity warnings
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
  const treatment = getSurfaceTreatment(config.surfaceTreatmentId);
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

  // Surface biocompatibility and porous area accessibility modestly modulate effective uptake
  const surfaceBioFactor = Math.min(1.8, Math.max(0.6, treatment.biocompatFactor * Math.pow(Math.max(0.5, anode.specificSurfaceArea), 0.12)));

  const codUptakeRateKgPerM3S =
    config.maxUptakeRatePerS *
    microbe.activityMultiplier *
    surfaceBioFactor *
    state.biomassKgPerM3 *
    monod *
    tempFactor *
    phFactor;

  // Oxygen crossover penalty (more significant in membraneless air-cathode at tight spacing)
  const spacingRefM = 0.025;
  const spacingPenalty =
    config.topology === 'air-cathode-mfc'
      ? Math.min(0.42, membrane.oxygenCrossoverFactor * Math.min(2.0, spacingRefM / Math.max(0.005, config.electrodeSpacingM)))
      : membrane.oxygenCrossoverFactor * Math.min(1.5, spacingRefM / Math.max(0.008, config.electrodeSpacingM));

  const effectiveCeCeiling = Math.min(
    0.92,
    Math.max(0.08, config.effectiveCoulombicFraction * microbe.ceBonus * (1 - spacingPenalty))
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

  // Effective anode & cathode exchange current densities [A/m²] scaled by accessible roughness
  const anodeRoughness = Math.sqrt(Math.max(0.5, anode.specificSurfaceArea)) * treatment.surfaceAreaFactor;
  const cathodeRoughness = Math.sqrt(Math.max(0.5, cathode.specificSurfaceArea));
  // Air-cathode gas diffusion layer improves cathode oxygen kinetics relative to dissolved O2 in wet H-cell
  const cathodeGdlBoost = config.topology === 'air-cathode-mfc' ? 1.8 : 1.0;

  const i0AnodeApm2 = Math.max(1e-6, anode.exchangeCurrentDensityApm2 * anodeRoughness * 25);
  const i0CathodeApm2 = Math.max(1e-6, cathode.exchangeCurrentDensityApm2 * cathodeRoughness * 10 * cathodeGdlBoost);

  // Limiting current density scales with electrode porous surface & air-cathode O2 supply
  const effectiveLimitingApm2 =
    config.limitingCurrentDensityApm2 *
    (config.topology === 'air-cathode-mfc' ? 1.45 : 1.0) *
    Math.min(2.0, Math.pow(Math.max(0.5, anode.specificSurfaceArea), 0.15));

  const iTransportMaxA = effectiveLimitingApm2 * area * 0.9999;
  const iUpperA = Math.min(electronSupplyBoundA, iTransportMaxA);

  if (iUpperA <= 1e-12 || eRev <= 1e-9) {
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
      solverStatus: 'supply_limited',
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
  let status: CircuitOutputs['solverStatus'] = 'ok';

  if (fUpper >= 0) {
    solvedI = iUpperA;
    status = 'supply_limited';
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
export function buildSnapshot(state: SimulationState, config: SimulationConfig): SimulationSnapshot {
  const outputs = evaluateCircuit(state, config);
  const check = validateConfig(config);
  const warnings = [...check.warnings];
  if (outputs.solverStatus === 'no_feasible_solution') {
    warnings.push('no_feasible_solution');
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

  const biofilmCoverage = Math.min(
    1,
    Math.max(0.05, state.biomassKgPerM3 / Math.max(1e-6, config.maxBiomassKgPerM3))
  );

  const areaToVolumeRatioPerM = config.electrodeAreaM2 / Math.max(1e-9, V);

  return {
    state: { ...state },
    outputs,
    codRemovalFraction,
    coulombicEfficiency,
    massBalanceResidualKg,
    biofilmCoverage,
    areaToVolumeRatioPerM,
    warnings,
  };
}

/**
 * Deterministically advances the simulation by dtSeconds using fixed substeps.
 */
export function stepSimulation(
  currentState: SimulationState,
  config: SimulationConfig,
  dtSeconds: number
): SimulationState {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return currentState;
  }

  const substeps = Math.max(1, Math.ceil(dtSeconds / MAX_SUBSTEP_S));
  const h = dtSeconds / substeps;
  const V = config.anodeVolumeM3;
  const dilutionRate = config.flowRateM3PerS / V;

  let next: SimulationState = { ...currentState };

  for (let i = 0; i < substeps; i++) {
    const outputs = evaluateCircuit(next, config);

    if (config.fidelity === 'L0') {
      next = {
        ...next,
        timeS: next.timeS + h,
        cumulativeChargeC: next.cumulativeChargeC + outputs.currentA * h,
        cumulativeEnergyJ: next.cumulativeEnergyJ + outputs.powerW * h,
      };
      continue;
    }

    // L1: Explicit mass-conserving Euler substep with exact substrate non-negativity accounting
    const codInKg = config.flowRateM3PerS * config.influentCodKgPerM3 * h;
    const codOutKg = config.flowRateM3PerS * next.codKgPerM3 * h;
    const rawConsumedKg = outputs.codUptakeRateKgPerM3S * V * h;

    const availableCodKg = Math.max(0, next.codKgPerM3 * V + codInKg - codOutKg);
    const actualConsumedKg = Math.min(rawConsumedKg, availableCodKg);
    const nextCodKg = Math.max(0, availableCodKg - actualConsumedKg);
    const nextCodKgPerM3 = nextCodKg / V;

    const growthFactor = Math.max(0, 1 - next.biomassKgPerM3 / config.maxBiomassKgPerM3);
    const dBiomassGrowth = ((config.biomassYield * actualConsumedKg) / V) * growthFactor;
    const dBiomassDecay = config.biomassDecayRatePerS * next.biomassKgPerM3 * h;
    const dBiomassWashout = dilutionRate * 0.05 * next.biomassKgPerM3 * h;
    const nextBiomass = Math.max(
      1e-5,
      next.biomassKgPerM3 + dBiomassGrowth - dBiomassDecay - dBiomassWashout
    );

    const stepScale = rawConsumedKg > 1e-15 ? actualConsumedKg / rawConsumedKg : 1;
    const effectiveI = outputs.currentA * stepScale;
    const effectiveP = outputs.powerW * stepScale;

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
 */
export function computePolarizationCurve(
  state: SimulationState,
  config: SimulationConfig,
  sampleCount = 30
): PolarizationPoint[] {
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

  const logMax = Math.log10(50000);
  const logMin = Math.log10(5);

  for (let i = 0; i < sampleCount; i++) {
    const frac = i / Math.max(1, sampleCount - 1);
    const rExt = Math.pow(10, logMax - frac * (logMax - logMin));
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
