import {
  cloneCustomCathodeProfile,
  type CustomCathodeProfileRevision,
  isCustomCathodeId,
} from '../data/catalogs/customComponents.ts';
import {
  cloneCustomAnodeProfile,
  type CustomAnodeProfileRevision,
  isCustomAnodeId,
} from '../data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  CATHODE_CATALYST_FORMULATIONS,
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
  hasAnodeMaterial,
  hasCathodeMaterial,
  resolveAnodeMaterial,
  resolveAnodeThicknessDomain,
} from '../data/catalogs/materials.ts';
import { getMicrobe, hasMicrobe, MICROBE_CATALOG } from '../data/catalogs/microbes.ts';
import { stripScopedResearchOverrides } from '../data/catalogs/provenance.ts';
import {
  analyzePolarizationCurve,
  classifyDominantLoss,
  diagnoseLimitingMechanism,
  evaluateStabilization,
} from './analytics.ts';
import { UnitConversions } from './constants.ts';
import {
  buildSnapshot,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
  evaluateCircuit,
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  resolveElectrodeAreas,
  resolveReactorGeometry,
  snapshotToHistoryPoint,
  stepSimulation,
  SWEEP_SPACING_HARD_MAX_M,
  SWEEP_SPACING_HARD_MIN_M,
  validateConfig,
} from './engine.ts';
import {
  type DominantLossMechanism,
  type HistoryPoint,
  type InoculumConditionId,
  type LimitingMechanismDiagnosis,
  type LimitingRegimeId,
  type PolarizationAnalysis,
  type PolarizationPoint,
  type SimulationConfig,
  type SimulationSnapshot,
  type SolverStatus,
  SUBSTRATE_TYPES,
  type SubstrateType,
} from './types.ts';

export type SweepParameterId =
  | 'electrodeSpacingM'
  | 'anodeThicknessM'
  | 'externalResistanceOhm'
  | 'temperatureK'
  | 'ph'
  | 'initialCodKgPerM3'
  | 'electrolyteConductivitySPerM'
  | 'anodeProjectedAreaM2'
  | 'cathodeProjectedAreaM2';

/** Full sweep axis union including Issue #23 `membraneThicknessM` (keeps `SweepParameterId` 100% compatible with existing i18n dictionaries). */
export type SweepAxisId = SweepParameterId | 'membraneThicknessM';

export interface SweepParameterSpec<P extends SweepAxisId = SweepParameterId> {
  readonly id: P;
  readonly canonicalUnit: string;
  readonly displayUnit: string;
  readonly defaultMin: number;
  readonly defaultMax: number;
  readonly hardMin: number;
  readonly hardMax: number;
  readonly recommendedSpacing: 'linear' | 'log';
  readonly toDisplay: (siValue: number) => number;
  readonly fromDisplay: (displayValue: number) => number;
  readonly fallbackLabelEn: string;
  readonly fallbackLabelPl: string;
}

export const SWEEP_PARAMETER_SPECS: Readonly<Record<SweepParameterId, SweepParameterSpec<SweepParameterId>>> = {
  electrodeSpacingM: {
    id: 'electrodeSpacingM',
    canonicalUnit: 'm',
    displayUnit: 'mm',
    defaultMin: 0.002,
    defaultMax: 0.06,
    hardMin: SWEEP_SPACING_HARD_MIN_M,
    hardMax: SWEEP_SPACING_HARD_MAX_M,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v * 1000,
    fromDisplay: (d) => d / 1000,
    fallbackLabelEn: 'Electrode Spacing',
    fallbackLabelPl: 'Odstęp elektrod',
  },
  anodeThicknessM: {
    id: 'anodeThicknessM',
    canonicalUnit: 'm',
    displayUnit: 'mm',
    defaultMin: 0.0005,
    defaultMax: 0.02,
    hardMin: 0.00015,
    hardMax: 0.03,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v * 1000,
    fromDisplay: (d) => d / 1000,
    fallbackLabelEn: 'Anode Thickness',
    fallbackLabelPl: 'Grubość anody',
  },
  externalResistanceOhm: {
    id: 'externalResistanceOhm',
    canonicalUnit: 'Ω',
    displayUnit: 'Ω',
    defaultMin: 10,
    defaultMax: 2500,
    hardMin: EXTERNAL_LOAD_MIN_OHM,
    hardMax: EXTERNAL_LOAD_MAX_OHM,
    recommendedSpacing: 'log',
    toDisplay: (v) => v,
    fromDisplay: (d) => d,
    fallbackLabelEn: 'External Load Resistance',
    fallbackLabelPl: 'Rezystancja obciążenia',
  },
  temperatureK: {
    id: 'temperatureK',
    canonicalUnit: 'K',
    displayUnit: '°C',
    defaultMin: 288.15,
    defaultMax: 313.15,
    hardMin: 278.15,
    hardMax: 333.15,
    recommendedSpacing: 'linear',
    toDisplay: (v) => UnitConversions.kelvinToCelsius(v),
    fromDisplay: (d) => UnitConversions.celsiusToKelvin(d),
    fallbackLabelEn: 'Temperature',
    fallbackLabelPl: 'Temperatura',
  },
  ph: {
    id: 'ph',
    canonicalUnit: 'pH',
    displayUnit: 'pH',
    defaultMin: 5.5,
    defaultMax: 8.5,
    hardMin: 3.5,
    hardMax: 10.5,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v,
    fromDisplay: (d) => d,
    fallbackLabelEn: 'Anolyte pH',
    fallbackLabelPl: 'pH anolitu',
  },
  initialCodKgPerM3: {
    id: 'initialCodKgPerM3',
    canonicalUnit: 'kg/m³',
    displayUnit: 'mg/L',
    defaultMin: 0.2,
    defaultMax: 3.0,
    hardMin: 0.05,
    hardMax: 10.0,
    recommendedSpacing: 'linear',
    toDisplay: (v) => UnitConversions.kgPerM3ToMgPerL(v),
    fromDisplay: (d) => UnitConversions.mgPerLToKgPerM3(d),
    fallbackLabelEn: 'Initial Substrate COD',
    fallbackLabelPl: 'Początkowe ChZT substratu',
  },
  electrolyteConductivitySPerM: {
    id: 'electrolyteConductivitySPerM',
    canonicalUnit: 'S/m',
    displayUnit: 'S/m',
    defaultMin: 0.2,
    defaultMax: 2.5,
    hardMin: 0.05,
    hardMax: 10.0,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v,
    fromDisplay: (d) => d,
    fallbackLabelEn: 'Electrolyte Conductivity',
    fallbackLabelPl: 'Przewodność elektrolitu',
  },
  anodeProjectedAreaM2: {
    id: 'anodeProjectedAreaM2',
    canonicalUnit: 'm²',
    displayUnit: 'cm²',
    defaultMin: 0.0009,
    defaultMax: 0.0064,
    hardMin: 0.0002,
    hardMax: 0.05,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v * 10000,
    fromDisplay: (d) => d / 10000,
    fallbackLabelEn: 'Anode Projected Area',
    fallbackLabelPl: 'Powierzchnia rzutowa anody',
  },
  cathodeProjectedAreaM2: {
    id: 'cathodeProjectedAreaM2',
    canonicalUnit: 'm²',
    displayUnit: 'cm²',
    defaultMin: 0.0009,
    defaultMax: 0.0064,
    hardMin: 0.0002,
    hardMax: 0.05,
    recommendedSpacing: 'linear',
    toDisplay: (v) => v * 10000,
    fromDisplay: (d) => d / 10000,
    fallbackLabelEn: 'Cathode Projected Area',
    fallbackLabelPl: 'Powierzchnia rzutowa katody',
  },
} as const;

export const MEMBRANE_THICKNESS_SWEEP_SPEC: SweepParameterSpec<'membraneThicknessM'> = {
  id: 'membraneThicknessM',
  canonicalUnit: 'm',
  displayUnit: 'µm',
  defaultMin: 51e-6,
  defaultMax: 183e-6,
  hardMin: 51e-6,
  hardMax: 8.5e-3,
  recommendedSpacing: 'linear',
  toDisplay: (v) => v * 1e6,
  fromDisplay: (d) => d * 1e-6,
  fallbackLabelEn: 'Separator Thickness',
  fallbackLabelPl: 'Grubość separatora',
};

export const ALL_SWEEP_PARAMETER_SPECS: Readonly<
  Record<SweepAxisId, SweepParameterSpec<SweepAxisId>>
> = {
  ...SWEEP_PARAMETER_SPECS,
  membraneThicknessM: MEMBRANE_THICKNESS_SWEEP_SPEC,
} as const;

export const SWEEP_PARAMETER_LIST: readonly SweepParameterSpec<SweepParameterId>[] =
  Object.values(SWEEP_PARAMETER_SPECS);

export const ALL_SWEEP_PARAMETER_LIST: readonly SweepParameterSpec<SweepAxisId>[] =
  Object.values(ALL_SWEEP_PARAMETER_SPECS);

export interface ResolvedSweepAxisDomain {
  readonly min: number;
  readonly max: number;
  readonly adjustable: boolean;
  readonly displayUnit: string;
  readonly toDisplay: (siValue: number) => number;
  readonly fromDisplay: (displayValue: number) => number;
}

/**
 * Resolves the physically valid sweep domain & display unit for a config & sweep axis.
 * - `membraneThicknessM`: respects active separator's catalog `adjustableRangeM` and uses
 *   `mm` for millimetre-scale ceramic separators (>= 1 mm) vs `µm` for polymer membranes (#6 §3).
 * - `anodeThicknessM`: routes through canonical `resolveAnodeThicknessDomain` so fixed-thickness
 *   sheets/plates (`carbon-cloth`, `carbon-paper`, `graphite-plate`, fixed custom anodes) report
 *   `adjustable: false` instead of allowing arbitrary thickness sweeps (#6 P1).
 */
export function resolveSweepParameterDomain(
  config: SimulationConfig,
  parameterId: SweepAxisId
): ResolvedSweepAxisDomain {
  if (parameterId === 'membraneThicknessM') {
    const membrane = getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);
    const scaling = membrane.thickness.scaling;
    if (membrane.id !== 'membraneless' && scaling) {
      const [lo, hi] = scaling.adjustableRangeM;
      const useMm = hi >= 1e-3;
      return {
        min: lo,
        max: hi,
        adjustable: true,
        displayUnit: useMm ? 'mm' : 'µm',
        toDisplay: useMm ? (v) => v * 1e3 : (v) => v * 1e6,
        fromDisplay: useMm ? (d) => d * 1e-3 : (d) => d * 1e-6,
      };
    }
    const ref = membrane.thickness.reference.value ?? 0;
    const useMm = ref >= 1e-3;
    return {
      min: ref,
      max: ref,
      adjustable: false,
      displayUnit: useMm ? 'mm' : 'µm',
      toDisplay: useMm ? (v) => v * 1e3 : (v) => v * 1e6,
      fromDisplay: useMm ? (d) => d * 1e-3 : (d) => d * 1e-6,
    };
  }
  if (parameterId === 'anodeThicknessM') {
    const resolvedAnode = resolveAnodeMaterial(config);
    const domain = resolvedAnode.thicknessDomain;
    if (domain.adjustable && domain.adjustableRangeM) {
      return {
        min: domain.adjustableRangeM[0],
        max: domain.adjustableRangeM[1],
        adjustable: true,
        displayUnit: 'mm',
        toDisplay: (v) => v * 1e3,
        fromDisplay: (d) => d * 1e-3,
      };
    }
    return {
      min: domain.referenceThicknessM,
      max: domain.referenceThicknessM,
      adjustable: false,
      displayUnit: 'mm',
      toDisplay: (v) => v * 1e3,
      fromDisplay: (d) => d * 1e-3,
    };
  }
  if (parameterId === 'electrodeSpacingM') {
    const geom = resolveReactorGeometry(config);
    if (config.gapConvention === 'fixed_chamber_depth') {
      return {
        min: geom.effectiveSurfaceGapM,
        max: geom.effectiveSurfaceGapM,
        adjustable: false,
        displayUnit: 'mm',
        toDisplay: (v) => v * 1e3,
        fromDisplay: (d) => d * 1e-3,
      };
    }
    return {
      min: SWEEP_SPACING_HARD_MIN_M,
      max: SWEEP_SPACING_HARD_MAX_M,
      adjustable: true,
      displayUnit: 'mm',
      toDisplay: (v) => v * 1e3,
      fromDisplay: (d) => d * 1e-3,
    };
  }
  if (parameterId === 'anodeProjectedAreaM2' || parameterId === 'cathodeProjectedAreaM2') {
    const spec = SWEEP_PARAMETER_SPECS[parameterId];
    const geom = resolveReactorGeometry(config);
    const maxFeasible =
      parameterId === 'anodeProjectedAreaM2'
        ? geom.maxFeasibleAnodeAreaM2
        : geom.maxFeasibleCathodeAreaM2;
    const boundedMax =
      maxFeasible !== null && Number.isFinite(maxFeasible)
        ? Math.min(spec.hardMax, maxFeasible)
        : spec.hardMax;
    const boundedMin = Math.min(spec.hardMin, boundedMax);
    return {
      min: boundedMin,
      max: boundedMax,
      adjustable: boundedMax > boundedMin + 1e-9,
      displayUnit: spec.displayUnit,
      toDisplay: spec.toDisplay,
      fromDisplay: spec.fromDisplay,
    };
  }
  const spec = ALL_SWEEP_PARAMETER_SPECS[parameterId];
  return {
    min: spec.hardMin,
    max: spec.hardMax,
    adjustable: true,
    displayUnit: spec.displayUnit,
    toDisplay: spec.toDisplay,
    fromDisplay: spec.fromDisplay,
  };
}

export interface SweepComputeHooks {
  readonly shouldAbort?: () => boolean;
  readonly onProgress?: (completed: number, total: number) => void;
}

export function applySweepParameter(
  baseConfig: SimulationConfig,
  parameterId: SweepAxisId,
  value: number
): SimulationConfig {
  const next = cloneConfig(baseConfig);
  const spec = ALL_SWEEP_PARAMETER_SPECS[parameterId];
  const domain = resolveSweepParameterDomain(baseConfig, parameterId);
  const clamped = Math.max(
    Math.max(spec.hardMin, domain.min),
    Math.min(Math.min(spec.hardMax, domain.max), value)
  );

  switch (parameterId) {
    case 'electrodeSpacingM':
      next.electrodeSpacingM = clamped;
      break;
    case 'anodeThicknessM':
      next.anodeThicknessM = domain.adjustable ? clamped : domain.min;
      break;
    case 'externalResistanceOhm':
      next.externalResistanceOhm = clamped;
      break;
    case 'temperatureK':
      next.temperatureK = clamped;
      break;
    case 'ph':
      next.ph = clamped;
      if (next.topology === 'air-cathode-mfc') {
        next.catholytePh = clamped;
      }
      break;
    case 'initialCodKgPerM3': {
      const feedSynced = Math.abs(baseConfig.influentCodKgPerM3 - baseConfig.initialCodKgPerM3) < 1e-9;
      next.initialCodKgPerM3 = clamped;
      if (feedSynced) {
        next.influentCodKgPerM3 = clamped;
      }
      break;
    }
    case 'electrolyteConductivitySPerM':
      next.electrolyteConductivitySPerM = clamped;
      break;
    case 'anodeProjectedAreaM2':
      next.anodeAreaM2 = clamped;
      break;
    case 'cathodeProjectedAreaM2':
      next.cathodeAreaM2 = clamped;
      break;
    case 'membraneThicknessM':
      next.membraneThicknessM = domain.adjustable ? clamped : null;
      break;
  }
  return next;
}

export function buildGridValues(
  min: number,
  max: number,
  steps: number,
  spacing: 'linear' | 'log'
): number[] {
  const n = Math.max(2, Math.round(steps));
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (Math.abs(hi - lo) < 1e-15) {
    return Array.from({ length: n }, () => lo);
  }
  const useLog = spacing === 'log' && lo > 0 && hi > 0;
  const values: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    if (useLog) {
      values.push(Math.exp(Math.log(lo) + f * (Math.log(hi) - Math.log(lo))));
    } else {
      values.push(lo + f * (hi - lo));
    }
  }
  return values;
}

export type SweepMode = 'reference' | 'dynamic';
export type SweepDynamicHorizonDays = 7 | 14 | 30;

export interface Sweep1DRequest<P extends SweepAxisId = SweepParameterId> {
  readonly baseConfig: SimulationConfig;
  readonly parameterId: P;
  readonly min: number;
  readonly max: number;
  readonly steps: number;
  readonly spacing?: 'linear' | 'log';
  readonly mode: SweepMode;
  readonly dynamicHorizonDays?: SweepDynamicHorizonDays;
  readonly initialCondition?: InoculumConditionId;
  readonly computePolarization?: boolean;
}

export interface Sweep1DPoint {
  readonly index: number;
  readonly paramValue: number;
  readonly displayValue: number;
  readonly voltageV: number;
  readonly currentA: number;
  readonly currentDensityApm2: number;
  /** P / A_a [mW/m²] */
  readonly powerDensityMWPerM2: number;
  /** P / A_c [mW/m²] */
  readonly cathodePowerDensityMWPerM2: number;
  /** P / V_liq [W/m³] */
  readonly volumetricPowerDensityWPerM3: number;
  readonly cePercent: number;
  readonly ohmicResistanceOhm: number;
  readonly ohmicLossMv: number;
  readonly solverStatus: SolverStatus;
  readonly dominantLoss: DominantLossMechanism;
  readonly limitingMechanism: LimitingRegimeId;
  readonly peakPowerMWPerM2: number | null;
  readonly optimalResistanceOhm: number | null;
  readonly loadMatchingFraction: number | null;
  readonly cumulativeEnergyMWh: number | null;
  readonly codRemovalPercent: number | null;
  readonly stabilizationStatus: 'too_early' | 'evolving' | 'stabilized' | 'depleted' | null;
  readonly stabilizationTimeDays: number | null;
}

export interface Sweep1DResult<P extends SweepAxisId = SweepParameterId> {
  readonly parameterId: P;
  /** Resolved display unit for the swept axis (e.g. 'mm' for ceramic separator vs 'µm' for Nafion). */
  readonly displayUnit: string;
  readonly mode: SweepMode;
  readonly spacing: 'linear' | 'log';
  readonly dynamicHorizonDays: SweepDynamicHorizonDays | null;
  readonly initialCondition: InoculumConditionId | null;
  readonly fidelity: SimulationConfig['fidelity'];
  readonly topology: SimulationConfig['topology'];
  readonly points: readonly Sweep1DPoint[];
  readonly bestFixedPowerPoint: Sweep1DPoint | null;
  readonly bestPeakPowerPoint: Sweep1DPoint | null;
  readonly aborted: boolean;
  readonly elapsedMs: number;
}

function runDynamicHorizon(
  cfg: SimulationConfig,
  horizonDays: SweepDynamicHorizonDays,
  initialCondition: InoculumConditionId
): {
  snapshot: SimulationSnapshot;
  history: HistoryPoint[];
  stabilization: ReturnType<typeof evaluateStabilization>;
} {
  let st = createExperimentInitialState(cfg, initialCondition);
  const firstSnap = buildSnapshot(st, cfg, 'experiment');
  const history: HistoryPoint[] = [snapshotToHistoryPoint(firstSnap)];

  // 4 samples/day (6 h steps) guarantees accurate trailing 24h stabilization window evaluation
  const steps = Math.max(28, horizonDays * 4);
  const dt = (horizonDays * 86400) / steps;
  let lastSnap = firstSnap;
  for (let i = 1; i <= steps; i++) {
    st = stepSimulation(st, cfg, dt);
    lastSnap = buildSnapshot(st, cfg, 'experiment');
    history.push(snapshotToHistoryPoint(lastSnap));
  }
  const stabilization = evaluateStabilization(history, cfg);
  return { snapshot: lastSnap, history, stabilization };
}

export function evaluateSweep1DPoint<P extends SweepAxisId = SweepParameterId>(
  request: Sweep1DRequest<P>,
  paramValue: number,
  index: number
): Sweep1DPoint {
  const domain = resolveSweepParameterDomain(request.baseConfig, request.parameterId);
  const cfg = applySweepParameter(request.baseConfig, request.parameterId, paramValue);
  const computePol = request.computePolarization ?? request.mode === 'reference';
  const horizonDays: SweepDynamicHorizonDays = request.dynamicHorizonDays ?? 30;
  const initCond: InoculumConditionId = request.initialCondition ?? 'fresh';

  let snap: SimulationSnapshot;
  let cumulativeEnergyMWh: number | null = null;
  let codRemovalPercent: number | null = null;
  let stabilizationStatus: Sweep1DPoint['stabilizationStatus'] = null;
  let stabilizationTimeDays: number | null = null;

  if (request.mode === 'dynamic') {
    const dyn = runDynamicHorizon(cfg, horizonDays, initCond);
    snap = dyn.snapshot;
    cumulativeEnergyMWh = UnitConversions.joulesToWh(snap.state.cumulativeEnergyJ) * 1000;
    codRemovalPercent = snap.codRemovalFraction * 100;
    stabilizationStatus = dyn.stabilization.status;
    stabilizationTimeDays =
      dyn.stabilization.stabilizedAtTimeS !== null
        ? dyn.stabilization.stabilizedAtTimeS / 86400
        : null;
  } else {
    const refState = createDevelopedReferenceState(cfg);
    snap = buildSnapshot(refState, cfg, 'reference');
  }

  let peakPowerMWPerM2: number | null = null;
  let optimalResistanceOhm: number | null = null;
  let loadMatchingFraction: number | null = null;
  let limitingMechanism: LimitingRegimeId;

  const polSamples = cfg.fidelity === 'L2' ? 12 : 24;
  if (computePol) {
    const pol = computePolarizationCurve(snap.state, cfg, polSamples);
    const analysis = analyzePolarizationCurve(snap.state, cfg, pol);
    peakPowerMWPerM2 = analysis.peakPowerDensityMWpm2;
    optimalResistanceOhm = analysis.optimalResistanceOhm;
    loadMatchingFraction = analysis.loadMatchingFraction;
    limitingMechanism = diagnoseLimitingMechanism(cfg, snap.state, snap, pol).primaryMechanism;
  } else {
    const diag = diagnoseLimitingMechanism(cfg, snap.state, snap);
    limitingMechanism = diag.primaryMechanism;
  }

  const dominantLoss = classifyDominantLoss(snap).mechanism;
  const cePercent =
    request.mode === 'dynamic' ? snap.coulombicEfficiency * 100 : snap.outputs.instantaneousCe * 100;

  return {
    index,
    paramValue,
    displayValue: domain.toDisplay(paramValue),
    voltageV: snap.outputs.voltageV,
    currentA: snap.outputs.currentA,
    currentDensityApm2: snap.outputs.currentDensityApm2,
    powerDensityMWPerM2: snap.powerDensityMWPerM2,
    cathodePowerDensityMWPerM2: snap.cathodePowerDensityMWPerM2,
    volumetricPowerDensityWPerM3: snap.volumetricPowerDensityWPerM3,
    cePercent,
    ohmicResistanceOhm: snap.outputs.effectiveInternalResistanceOhm,
    ohmicLossMv: snap.outputs.ohmicLossV * 1000,
    solverStatus: snap.outputs.solverStatus,
    dominantLoss,
    limitingMechanism,
    peakPowerMWPerM2,
    optimalResistanceOhm,
    loadMatchingFraction,
    cumulativeEnergyMWh,
    codRemovalPercent,
    stabilizationStatus,
    stabilizationTimeDays,
  };
}

export function buildSweep1DGrid<P extends SweepAxisId = SweepParameterId>(
  request: Sweep1DRequest<P>
): { readonly grid: number[]; readonly spacing: 'linear' | 'log' } {
  const spec = ALL_SWEEP_PARAMETER_SPECS[request.parameterId];
  const domain = resolveSweepParameterDomain(request.baseConfig, request.parameterId);
  const steps = Math.max(2, Math.min(41, Math.round(request.steps)));
  const spacing = request.spacing ?? spec.recommendedSpacing;
  const boundLo = domain.adjustable ? Math.max(spec.hardMin, domain.min) : domain.min;
  const boundHi = domain.adjustable ? Math.min(spec.hardMax, domain.max) : domain.max;
  const lo = Math.max(boundLo, Math.min(boundHi, request.min));
  const hi = Math.max(boundLo, Math.min(boundHi, request.max));
  return { grid: buildGridValues(lo, hi, steps, spacing), spacing };
}

export function finalizeSweep1DResult<P extends SweepAxisId = SweepParameterId>(
  request: Sweep1DRequest<P>,
  spacing: 'linear' | 'log',
  points: readonly Sweep1DPoint[],
  aborted: boolean,
  elapsedMs: number
): Sweep1DResult<P> {
  let bestFixedPowerPoint: Sweep1DPoint | null = null;
  let bestPeakPowerPoint: Sweep1DPoint | null = null;
  for (const pt of points) {
    if (!bestFixedPowerPoint || pt.powerDensityMWPerM2 > bestFixedPowerPoint.powerDensityMWPerM2) {
      bestFixedPowerPoint = pt;
    }
    if (
      pt.peakPowerMWPerM2 !== null &&
      (!bestPeakPowerPoint ||
        (bestPeakPowerPoint.peakPowerMWPerM2 ?? -1) < pt.peakPowerMWPerM2)
    ) {
      bestPeakPowerPoint = pt;
    }
  }

  const domain = resolveSweepParameterDomain(request.baseConfig, request.parameterId);
  return {
    parameterId: request.parameterId,
    displayUnit: domain.displayUnit,
    mode: request.mode,
    spacing,
    dynamicHorizonDays: request.mode === 'dynamic' ? (request.dynamicHorizonDays ?? 30) : null,
    initialCondition: request.mode === 'dynamic' ? (request.initialCondition ?? 'fresh') : null,
    fidelity: request.baseConfig.fidelity,
    topology: request.baseConfig.topology,
    points,
    bestFixedPowerPoint,
    bestPeakPowerPoint,
    aborted,
    elapsedMs,
  };
}

/**
 * Runs a 1D parametric sweep across any supported operating/geometry parameter in
 * `'reference'` (developed biofilm) or `'dynamic'` (7/14/30 d) mode.
 */
export function runSweep1D<P extends SweepAxisId = SweepParameterId>(
  request: Sweep1DRequest<P>,
  hooks?: SweepComputeHooks
): Sweep1DResult<P> {
  const t0 = Date.now();
  const { grid, spacing } = buildSweep1DGrid(request);

  const points: Sweep1DPoint[] = [];
  let aborted = false;

  for (let i = 0; i < grid.length; i++) {
    if (hooks?.shouldAbort?.()) {
      aborted = true;
      break;
    }
    points.push(evaluateSweep1DPoint(request, grid[i], i));
    hooks?.onProgress?.(i + 1, grid.length);
  }

  return finalizeSweep1DResult(request, spacing, points, aborted, Date.now() - t0);
}

// ============================================================================
// 2D Interaction Heatmap Sweep
// ============================================================================

export type Sweep2DMetricId =
  | 'powerDensityMWPerM2'
  | 'peakPowerMWPerM2'
  | 'voltageV'
  | 'cePercent'
  | 'ohmicLossMv';

export type Sweep2DPresetId =
  | 'spacing_x_anode_thickness'
  | 'temp_x_ph'
  | 'anode_area_x_cathode_area'
  | 'conductivity_x_load';

export interface Sweep2DPreset {
  readonly id: Sweep2DPresetId;
  readonly xParam: SweepParameterId;
  readonly xMin: number;
  readonly xMax: number;
  readonly xSpacing: 'linear' | 'log';
  readonly yParam: SweepParameterId;
  readonly yMin: number;
  readonly yMax: number;
  readonly ySpacing: 'linear' | 'log';
  readonly defaultMetric: Sweep2DMetricId;
  readonly recommendsL2?: boolean;
}

export const SWEEP_2D_PRESETS: readonly Sweep2DPreset[] = [
  {
    id: 'spacing_x_anode_thickness',
    xParam: 'electrodeSpacingM',
    xMin: 0.002,
    xMax: 0.06,
    xSpacing: 'linear',
    yParam: 'anodeThicknessM',
    yMin: 0.001,
    yMax: 0.02,
    ySpacing: 'linear',
    defaultMetric: 'powerDensityMWPerM2',
    recommendsL2: true,
  },
  {
    id: 'temp_x_ph',
    xParam: 'temperatureK',
    xMin: 288.15,
    xMax: 313.15,
    xSpacing: 'linear',
    yParam: 'ph',
    yMin: 5.5,
    yMax: 8.5,
    ySpacing: 'linear',
    defaultMetric: 'powerDensityMWPerM2',
  },
  {
    id: 'anode_area_x_cathode_area',
    xParam: 'anodeProjectedAreaM2',
    xMin: 0.0009,
    xMax: 0.005,
    xSpacing: 'linear',
    yParam: 'cathodeProjectedAreaM2',
    yMin: 0.0009,
    yMax: 0.005,
    ySpacing: 'linear',
    defaultMetric: 'powerDensityMWPerM2',
  },
  {
    id: 'conductivity_x_load',
    xParam: 'electrolyteConductivitySPerM',
    xMin: 0.2,
    xMax: 2.5,
    xSpacing: 'linear',
    yParam: 'externalResistanceOhm',
    yMin: 20,
    yMax: 1500,
    ySpacing: 'log',
    defaultMetric: 'powerDensityMWPerM2',
  },
] as const;

export interface Sweep2DRequest<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
> {
  readonly baseConfig: SimulationConfig;
  readonly xParam: PX;
  readonly xMin: number;
  readonly xMax: number;
  readonly xSteps: number;
  readonly xSpacing?: 'linear' | 'log';
  readonly yParam: PY;
  readonly yMin: number;
  readonly yMax: number;
  readonly ySteps: number;
  readonly ySpacing?: 'linear' | 'log';
  readonly metric: Sweep2DMetricId;
}

export interface Sweep2DCell {
  readonly xi: number;
  readonly yi: number;
  readonly xValue: number;
  readonly yValue: number;
  readonly xDisplay: number;
  readonly yDisplay: number;
  readonly metricValue: number;
  readonly powerDensityMWPerM2: number;
  readonly peakPowerMWPerM2: number | null;
  readonly voltageV: number;
  readonly cePercent: number;
  readonly ohmicLossMv: number;
  readonly solverStatus: SolverStatus;
}

export interface Sweep2DResult<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
> {
  readonly xParam: PX;
  readonly yParam: PY;
  readonly xDisplayUnit: string;
  readonly yDisplayUnit: string;
  readonly metric: Sweep2DMetricId;
  readonly xValues: readonly number[];
  readonly yValues: readonly number[];
  readonly xDisplayValues: readonly number[];
  readonly yDisplayValues: readonly number[];
  readonly cells: readonly Sweep2DCell[];
  readonly minMetric: number;
  readonly maxMetric: number;
  readonly optimalCell: Sweep2DCell | null;
  readonly fidelity: SimulationConfig['fidelity'];
  readonly topology: SimulationConfig['topology'];
  readonly aborted: boolean;
  readonly elapsedMs: number;
}

export function evaluateSweep2DCell<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
>(
  request: Sweep2DRequest<PX, PY>,
  xValue: number,
  yValue: number,
  xi: number,
  yi: number
): Sweep2DCell {
  const xDomain = resolveSweepParameterDomain(request.baseConfig, request.xParam);
  const yDomain = resolveSweepParameterDomain(request.baseConfig, request.yParam);
  const cfg1 = applySweepParameter(request.baseConfig, request.xParam, xValue);
  const cfg = applySweepParameter(cfg1, request.yParam, yValue);
  const refState = createDevelopedReferenceState(cfg);
  const out = evaluateCircuit(refState, cfg, undefined, { includeL2Profile: false });

  const powerDensityMWPerM2 = out.powerDensityWpm2 * 1000;
  const voltageV = out.voltageV;
  const cePercent = out.instantaneousCe * 100;
  const ohmicLossMv = out.ohmicLossV * 1000;
  let peakPowerMWPerM2: number | null = null;

  if (request.metric === 'peakPowerMWPerM2') {
    const pol = computePolarizationCurve(refState, cfg, cfg.fidelity === 'L2' ? 10 : 18);
    peakPowerMWPerM2 = analyzePolarizationCurve(refState, cfg, pol).peakPowerDensityMWpm2;
  }

  let metricValue: number;
  switch (request.metric) {
    case 'peakPowerMWPerM2':
      metricValue = peakPowerMWPerM2 ?? powerDensityMWPerM2;
      break;
    case 'voltageV':
      metricValue = voltageV;
      break;
    case 'cePercent':
      metricValue = cePercent;
      break;
    case 'ohmicLossMv':
      metricValue = ohmicLossMv;
      break;
    case 'powerDensityMWPerM2':
    default:
      metricValue = powerDensityMWPerM2;
      break;
  }

  return {
    xi,
    yi,
    xValue,
    yValue,
    xDisplay: xDomain.toDisplay(xValue),
    yDisplay: yDomain.toDisplay(yValue),
    metricValue,
    powerDensityMWPerM2,
    peakPowerMWPerM2,
    voltageV,
    cePercent,
    ohmicLossMv,
    solverStatus: out.solverStatus,
  };
}

export function buildSweep2DGrids<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
>(
  request: Sweep2DRequest<PX, PY>
): { readonly xValues: number[]; readonly yValues: number[] } {
  const xSpec = ALL_SWEEP_PARAMETER_SPECS[request.xParam];
  const ySpec = ALL_SWEEP_PARAMETER_SPECS[request.yParam];
  const xDomain = resolveSweepParameterDomain(request.baseConfig, request.xParam);
  const yDomain = resolveSweepParameterDomain(request.baseConfig, request.yParam);
  const xSteps = Math.max(2, Math.min(15, Math.round(request.xSteps)));
  const ySteps = Math.max(2, Math.min(15, Math.round(request.ySteps)));
  const xSpacing = request.xSpacing ?? xSpec.recommendedSpacing;
  const ySpacing = request.ySpacing ?? ySpec.recommendedSpacing;

  const xLoBound = xDomain.adjustable ? Math.max(xSpec.hardMin, xDomain.min) : xDomain.min;
  const xHiBound = xDomain.adjustable ? Math.min(xSpec.hardMax, xDomain.max) : xDomain.max;
  const yLoBound = yDomain.adjustable ? Math.max(ySpec.hardMin, yDomain.min) : yDomain.min;
  const yHiBound = yDomain.adjustable ? Math.min(ySpec.hardMax, yDomain.max) : yDomain.max;

  return {
    xValues: buildGridValues(
      Math.max(xLoBound, Math.min(xHiBound, request.xMin)),
      Math.max(xLoBound, Math.min(xHiBound, request.xMax)),
      xSteps,
      xSpacing
    ),
    yValues: buildGridValues(
      Math.max(yLoBound, Math.min(yHiBound, request.yMin)),
      Math.max(yLoBound, Math.min(yHiBound, request.yMax)),
      ySteps,
      ySpacing
    ),
  };
}

export function finalizeSweep2DResult<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
>(
  request: Sweep2DRequest<PX, PY>,
  xValues: readonly number[],
  yValues: readonly number[],
  cells: readonly Sweep2DCell[],
  aborted: boolean,
  elapsedMs: number
): Sweep2DResult<PX, PY> {
  const xDomain = resolveSweepParameterDomain(request.baseConfig, request.xParam);
  const yDomain = resolveSweepParameterDomain(request.baseConfig, request.yParam);
  let minMetric = Number.POSITIVE_INFINITY;
  let maxMetric = Number.NEGATIVE_INFINITY;
  let optimalCell: Sweep2DCell | null = null;
  const minimizeMetric = request.metric === 'ohmicLossMv';

  for (const cell of cells) {
    if (cell.metricValue < minMetric) minMetric = cell.metricValue;
    if (cell.metricValue > maxMetric) maxMetric = cell.metricValue;
    if (!optimalCell) {
      optimalCell = cell;
    } else if (
      minimizeMetric
        ? cell.metricValue < optimalCell.metricValue
        : cell.metricValue > optimalCell.metricValue
    ) {
      optimalCell = cell;
    }
  }

  return {
    xParam: request.xParam,
    yParam: request.yParam,
    xDisplayUnit: xDomain.displayUnit,
    yDisplayUnit: yDomain.displayUnit,
    metric: request.metric,
    xValues,
    yValues,
    xDisplayValues: xValues.map((v) => xDomain.toDisplay(v)),
    yDisplayValues: yValues.map((v) => yDomain.toDisplay(v)),
    cells,
    minMetric: Number.isFinite(minMetric) ? minMetric : 0,
    maxMetric: Number.isFinite(maxMetric) ? maxMetric : 0,
    optimalCell,
    fidelity: request.baseConfig.fidelity,
    topology: request.baseConfig.topology,
    aborted,
    elapsedMs,
  };
}

export function runSweep2D<
  PX extends SweepAxisId = SweepParameterId,
  PY extends SweepAxisId = SweepParameterId,
>(request: Sweep2DRequest<PX, PY>, hooks?: SweepComputeHooks): Sweep2DResult<PX, PY> {
  const t0 = Date.now();
  const { xValues, yValues } = buildSweep2DGrids(request);

  const total = xValues.length * yValues.length;
  const cells: Sweep2DCell[] = [];
  let aborted = false;
  let done = 0;

  for (let yi = 0; yi < yValues.length; yi++) {
    for (let xi = 0; xi < xValues.length; xi++) {
      if (hooks?.shouldAbort?.()) {
        aborted = true;
        break;
      }
      cells.push(evaluateSweep2DCell(request, xValues[xi], yValues[yi], xi, yi));
      done += 1;
      hooks?.onProgress?.(done, total);
    }
    if (aborted) break;
  }

  return finalizeSweep2DResult(request, xValues, yValues, cells, aborted, Date.now() - t0);
}

// ============================================================================
// Controlled Batch Material / Catalyst / Microbe / Substrate Comparison Matrix
// ============================================================================

export type BatchMatrixCategory = 'anode' | 'cathode' | 'microbe' | 'substrate';

export interface ControlledMatrixRequest {
  readonly baseConfig: SimulationConfig;
  readonly category: BatchMatrixCategory;
  readonly itemIds: readonly string[];
  /** Optional inline custom anode profiles available when `category === 'anode'` (#45). */
  readonly customAnodeProfiles?: readonly CustomAnodeProfileRevision[];
  /** Optional inline custom cathode profiles available when `category === 'cathode'` (#45). */
  readonly customCathodeProfiles?: readonly CustomCathodeProfileRevision[];
  readonly includeDynamic?: boolean;
  readonly dynamicHorizonDays?: SweepDynamicHorizonDays;
  readonly initialCondition?: InoculumConditionId;
}

export interface ControlledMatrixRow {
  readonly id: string;
  readonly name: string;
  readonly baselineDisclosure: string;
  readonly evaluatedConfig: SimulationConfig;
  readonly fixedLoadPowerMWPerM2: number;
  readonly cathodePowerMWPerM2: number;
  readonly volumetricPowerWPerM3: number;
  readonly peakPowerMWPerM2: number;
  readonly optimalResistanceOhm: number | null;
  readonly loadMatchingFraction: number;
  readonly voltageV: number;
  readonly currentDensityApm2: number;
  readonly cePercent: number;
  readonly ohmicResistanceOhm: number;
  readonly limitingMechanism: LimitingRegimeId;
  readonly solverStatus: SolverStatus;
  readonly warnings: readonly string[];
  readonly dynamicEnergyMWh: number | null;
  readonly dynamicCodRemovalPct: number | null;
  readonly dynamicFinalPowerMWPerM2: number | null;
  readonly dynamicCePercent: number | null;
  readonly stabilizationStatus: 'too_early' | 'evolving' | 'stabilized' | 'depleted' | null;
  readonly stabilizationTimeDays: number | null;
}

export interface ControlledMatrixHeldConstantSummary {
  readonly topology: SimulationConfig['topology'];
  readonly fidelity: SimulationConfig['fidelity'];
  readonly externalResistanceOhm: number;
  readonly temperatureK: number;
  readonly ph: number;
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly electrodeSpacingM: number;
  readonly anodeThicknessM: number;
  readonly electrolyteConductivitySPerM: number;
  readonly initialCodKgPerM3: number;
  readonly gdlId: string;
  readonly membraneMaterialId: string;
  /** Separator thickness [m]; null = catalogue reference thickness. */
  readonly membraneThicknessM: number | null;
  readonly surfaceTreatmentId: string;
}

export interface ControlledMatrixResult {
  readonly category: BatchMatrixCategory;
  readonly rows: readonly ControlledMatrixRow[];
  readonly heldConstant: ControlledMatrixHeldConstantSummary;
  readonly controlledConditionsNotice: string;
  /** Component-scoped researchOverrides stripped across all candidates to prevent silent corruption (#6 P1). */
  readonly strippedOverrides: readonly string[];
  readonly includeDynamic: boolean;
  readonly dynamicHorizonDays: SweepDynamicHorizonDays | null;
  readonly aborted: boolean;
  readonly elapsedMs: number;
}

const VALID_SUBSTRATE_SET: ReadonlySet<string> = new Set(SUBSTRATE_TYPES);

export function getBatchMatrixCatalogOptions(
  category: BatchMatrixCategory
): readonly { id: string; name: string }[] {
  switch (category) {
    case 'anode':
      return ANODE_MATERIALS.map((m) => ({ id: m.id, name: m.name }));
    case 'cathode':
      return CATHODE_CATALYST_FORMULATIONS.map((c) => ({ id: c.id, name: c.name }));
    case 'microbe':
      return MICROBE_CATALOG.map((m) => ({ id: m.id, name: m.scientificName }));
    case 'substrate':
      return SUBSTRATE_TYPES.map((s) => ({
        id: s,
        name: s.charAt(0).toUpperCase() + s.slice(1),
      }));
  }
}

export function evaluateControlledMatrixRow(
  request: ControlledMatrixRequest,
  itemId: string
): ControlledMatrixRow {
  const cfg = cloneConfig(request.baseConfig);
  // Strip component-scoped researchOverrides for the varied category so active overrides
  // never silently force compared materials/microbes/substrates to share identical kinetics (#6 P1).
  const { kept: isolatedOverrides } = stripScopedResearchOverrides(
    cfg.researchOverrides,
    request.category
  );
  cfg.researchOverrides = isolatedOverrides ? [...isolatedOverrides] : undefined;

  let name = itemId;
  let baselineDisclosure = 'Matched operating, geometry & auxiliary settings held identical.';

  switch (request.category) {
    case 'anode': {
      const customMatch =
        isCustomAnodeId(itemId)
          ? (request.customAnodeProfiles?.find((p) => p.profileId === itemId) ??
            (request.baseConfig.customAnodeProfile?.profileId === itemId
              ? request.baseConfig.customAnodeProfile
              : null))
          : null;
      if (!hasAnodeMaterial(itemId, customMatch)) {
        throw new Error(`Unknown anode material id: ${itemId}`);
      }
      const mat = getAnodeMaterial(itemId, customMatch);
      cfg.anodeMaterialId = mat.id;
      cfg.customAnodeProfile = customMatch ? cloneCustomAnodeProfile(customMatch) : null;
      const domain = resolveAnodeThicknessDomain(mat, cfg.customAnodeProfile);
      let thicknessTag: string;
      if (!domain.adjustable) {
        cfg.anodeThicknessM = domain.referenceThicknessM;
        if (domain.fixedState) {
          cfg.anodeThicknessState = domain.fixedState;
        }
        thicknessTag = `Fixed sheet reference L_a=${(cfg.anodeThicknessM * 1000).toFixed(2)} mm`;
      } else if (
        domain.adjustableRangeM &&
        (cfg.anodeThicknessM < domain.adjustableRangeM[0] ||
          cfg.anodeThicknessM > domain.adjustableRangeM[1])
      ) {
        cfg.anodeThicknessM = Math.min(
          domain.adjustableRangeM[1],
          Math.max(domain.adjustableRangeM[0], cfg.anodeThicknessM)
        );
        thicknessTag = `Domain-clamped L_a=${(cfg.anodeThicknessM * 1000).toFixed(1)} mm`;
      } else {
        thicknessTag = `Shared L_a=${(cfg.anodeThicknessM * 1000).toFixed(1)} mm`;
      }
      name = customMatch ? `${mat.name} (${customMatch.revisionId})` : mat.name;
      baselineDisclosure = `${thicknessTag}, A_a=${(cfg.anodeAreaM2 * 1e4).toFixed(0)} cm², treatment=${cfg.surfaceTreatmentId}`;
      break;
    }
    case 'cathode': {
      const customMatch = isCustomCathodeId(itemId)
        ? (request.customCathodeProfiles?.find((p) => p.profileId === itemId) ??
          (request.baseConfig.customCathodeProfile?.profileId === itemId
            ? request.baseConfig.customCathodeProfile
            : null))
        : null;
      if (!hasCathodeMaterial(itemId, customMatch)) {
        throw new Error(`Unknown cathode catalyst id: ${itemId}`);
      }
      const cat = getCathodeMaterial(itemId, customMatch);
      cfg.cathodeMaterialId = cat.id;
      cfg.customCathodeProfile = customMatch ? cloneCustomCathodeProfile(customMatch) : null;
      cfg.cathodeAssemblyPresetId = null;
      cfg.catalystLoadingMgPerCm2 = cat.referenceLoadingMgPerCm2.value;
      name = customMatch ? `${cat.name} (${customMatch.revisionId})` : cat.name;
      baselineDisclosure =
        cat.referenceLoadingMgPerCm2.value !== null
          ? `Catalog reference loading L_ref=${cat.referenceLoadingMgPerCm2.value} mg/cm² on shared GDL (${cfg.gdlId})`
          : `Monolithic / catalyst-free bare cathode (L_cat=N/A) on shared GDL (${cfg.gdlId})`;
      break;
    }
    case 'microbe': {
      if (!hasMicrobe(itemId)) {
        throw new Error(`Unknown microbe id: ${itemId}`);
      }
      const mic = getMicrobe(itemId);
      cfg.microbeId = mic.id;
      name = mic.scientificName;
      const compat = mic.substrateCompatibility[cfg.substrateType] ?? 0;
      baselineDisclosure = `Held on shared feed=${cfg.substrateType} (compatibility ${Math.round(compat * 100)}%)`;
      break;
    }
    case 'substrate': {
      if (!VALID_SUBSTRATE_SET.has(itemId)) {
        throw new Error(`Unknown substrate type: ${itemId}`);
      }
      const sub = itemId as SubstrateType;
      cfg.substrateType = sub;
      name = sub.charAt(0).toUpperCase() + sub.slice(1);
      const mic = getMicrobe(cfg.microbeId);
      const compat = mic.substrateCompatibility[sub] ?? 0;
      baselineDisclosure = `Held on shared inoculum=${mic.scientificName} (compatibility ${Math.round(compat * 100)}%)`;
      break;
    }
  }

  const check = validateConfig(cfg);
  if (!check.valid) {
    throw new Error(`Controlled matrix candidate "${itemId}" invalid: ${check.errors.join('; ')}`);
  }

  const refState = createDevelopedReferenceState(cfg);
  const snap = buildSnapshot(refState, cfg, 'reference');
  const pol = computePolarizationCurve(refState, cfg, cfg.fidelity === 'L2' ? 14 : 28);
  const polAnalysis = analyzePolarizationCurve(refState, cfg, pol);
  const diag = diagnoseLimitingMechanism(cfg, refState, snap, pol);

  let dynamicEnergyMWh: number | null = null;
  let dynamicCodRemovalPct: number | null = null;
  let dynamicFinalPowerMWPerM2: number | null = null;
  let dynamicCePercent: number | null = null;
  let stabilizationStatus: ControlledMatrixRow['stabilizationStatus'] = null;
  let stabilizationTimeDays: number | null = null;

  if (request.includeDynamic) {
    const dyn = runDynamicHorizon(
      cfg,
      request.dynamicHorizonDays ?? 30,
      request.initialCondition ?? 'fresh'
    );
    dynamicEnergyMWh = UnitConversions.joulesToWh(dyn.snapshot.state.cumulativeEnergyJ) * 1000;
    dynamicCodRemovalPct = dyn.snapshot.codRemovalFraction * 100;
    dynamicFinalPowerMWPerM2 = dyn.snapshot.powerDensityMWPerM2;
    dynamicCePercent = dyn.snapshot.coulombicEfficiency * 100;
    stabilizationStatus = dyn.stabilization.status;
    stabilizationTimeDays =
      dyn.stabilization.stabilizedAtTimeS !== null
        ? dyn.stabilization.stabilizedAtTimeS / 86400
        : null;
  }

  return {
    id: itemId,
    name,
    baselineDisclosure,
    evaluatedConfig: cfg,
    fixedLoadPowerMWPerM2: snap.powerDensityMWPerM2,
    cathodePowerMWPerM2: snap.cathodePowerDensityMWPerM2,
    volumetricPowerWPerM3: snap.volumetricPowerDensityWPerM3,
    peakPowerMWPerM2: polAnalysis.peakPowerDensityMWpm2,
    optimalResistanceOhm: polAnalysis.optimalResistanceOhm,
    loadMatchingFraction: polAnalysis.loadMatchingFraction,
    voltageV: snap.outputs.voltageV,
    currentDensityApm2: snap.outputs.currentDensityApm2,
    cePercent: snap.outputs.instantaneousCe * 100,
    ohmicResistanceOhm: snap.outputs.effectiveInternalResistanceOhm,
    limitingMechanism: diag.primaryMechanism,
    solverStatus: snap.outputs.solverStatus,
    warnings: snap.warnings,
    dynamicEnergyMWh,
    dynamicCodRemovalPct,
    dynamicFinalPowerMWPerM2,
    dynamicCePercent,
    stabilizationStatus,
    stabilizationTimeDays,
  };
}

/**
 * Shared finalizer for controlled batch matrix results (consumed by both `runControlledBatchMatrix`
 * and `compute.worker.ts` — eliminating `#6` §2 worker duplication).
 */
export function finalizeControlledBatchMatrixResult(
  request: ControlledMatrixRequest,
  rows: readonly ControlledMatrixRow[],
  aborted: boolean,
  elapsedMs: number
): ControlledMatrixResult {
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(request.baseConfig);
  const { strippedPaths } = stripScopedResearchOverrides(
    request.baseConfig.researchOverrides,
    request.category
  );

  const heldConstant: ControlledMatrixHeldConstantSummary = {
    topology: request.baseConfig.topology,
    fidelity: request.baseConfig.fidelity,
    externalResistanceOhm: request.baseConfig.externalResistanceOhm,
    temperatureK: request.baseConfig.temperatureK,
    ph: request.baseConfig.ph,
    anodeAreaM2,
    cathodeAreaM2,
    electrodeSpacingM: request.baseConfig.electrodeSpacingM,
    anodeThicknessM: request.baseConfig.anodeThicknessM,
    electrolyteConductivitySPerM: request.baseConfig.electrolyteConductivitySPerM,
    initialCodKgPerM3: request.baseConfig.initialCodKgPerM3,
    gdlId: request.baseConfig.gdlId,
    membraneMaterialId: request.baseConfig.membraneMaterialId,
    membraneThicknessM: request.baseConfig.membraneThicknessM ?? null,
    surfaceTreatmentId: request.baseConfig.surfaceTreatmentId,
  };

  const baseNotice =
    request.category === 'cathode'
      ? 'Strictly controlled comparison: geometry, spacing, anode, GDL, temperature, pH, conductivity, COD, and R_ext are held identical. Each coated catalyst uses its catalog reference loading L_ref (bare cathodes have L_cat=N/A).'
      : 'Strictly controlled comparison: all operating, geometry, electrolyte, and non-varied component parameters are held 100% identical across candidates (fixed-thickness sheets use their documented reference thickness).';

  const controlledConditionsNotice =
    strippedPaths.length > 0
      ? `${baseNotice} Stripped ${request.category}-scoped research overrides so active overrides do not mask candidate differences: ${strippedPaths.join(', ')}.`
      : baseNotice;

  return {
    category: request.category,
    rows,
    heldConstant,
    controlledConditionsNotice,
    strippedOverrides: strippedPaths,
    includeDynamic: Boolean(request.includeDynamic),
    dynamicHorizonDays: request.includeDynamic ? (request.dynamicHorizonDays ?? 30) : null,
    aborted,
    elapsedMs,
  };
}

/**
 * Controlled comparison of 2–8 candidates under strictly identical operating, geometry,
 * electrolyte, and auxiliary parameters (zero hidden differences).
 */
export function runControlledBatchMatrix(
  request: ControlledMatrixRequest,
  hooks?: SweepComputeHooks
): ControlledMatrixResult {
  const t0 = Date.now();
  const uniqueIds = Array.from(new Set(request.itemIds)).slice(0, 8);
  if (uniqueIds.length < 2) {
    throw new Error('Controlled batch matrix requires at least 2 distinct candidates (up to 8).');
  }

  const rows: ControlledMatrixRow[] = [];
  let aborted = false;

  for (let i = 0; i < uniqueIds.length; i++) {
    if (hooks?.shouldAbort?.()) {
      aborted = true;
      break;
    }
    rows.push(evaluateControlledMatrixRow(request, uniqueIds[i]));
    hooks?.onProgress?.(i + 1, uniqueIds.length);
  }

  return finalizeControlledBatchMatrixResult(request, rows, aborted, Date.now() - t0);
}

// ============================================================================
// Synchronized Dual Reactor Compare (Case A vs Case B on shared time & scales)
// ============================================================================

export interface SyncDualCompareCaseInput {
  readonly label: string;
  readonly config: SimulationConfig;
}

export interface SyncDualCompareRequest {
  readonly caseA: SyncDualCompareCaseInput;
  readonly caseB: SyncDualCompareCaseInput;
  readonly mode: SweepMode;
  readonly durationDays?: SweepDynamicHorizonDays;
  readonly initialCondition?: InoculumConditionId;
}

export interface SyncDualCaseEvaluation {
  readonly label: string;
  readonly config: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly polarization: readonly PolarizationPoint[];
  readonly polarizationAnalysis: PolarizationAnalysis;
  readonly limitingDiagnosis: LimitingMechanismDiagnosis;
  readonly history: readonly HistoryPoint[];
  /** Synchronized daily keyframes for twin 2D SVG reactor scrubbing in dynamic mode */
  readonly keyframes: readonly SimulationSnapshot[];
  readonly stabilizationStatus: 'too_early' | 'evolving' | 'stabilized' | 'depleted' | null;
  readonly cumulativeEnergyMWh: number;
}

export interface SyncDualCompareResult {
  readonly mode: SweepMode;
  readonly durationDays: SweepDynamicHorizonDays | null;
  readonly initialCondition: InoculumConditionId | null;
  readonly sharedTimeGridS: readonly number[];
  readonly sharedKeyframeDays: readonly number[];
  readonly caseA: SyncDualCaseEvaluation;
  readonly caseB: SyncDualCaseEvaluation;
  readonly sharedScales: {
    readonly maxCurrentDensityApm2: number;
    readonly maxVoltageMv: number;
    readonly maxPowerDensityMWPerM2: number;
    readonly maxCodMgPerL: number;
    readonly maxBiofilmUm: number;
  };
  readonly deltas: {
    readonly fixedPowerMWPerM2: number;
    readonly fixedPowerPct: number | null;
    readonly peakPowerMWPerM2: number;
    readonly peakPowerPct: number | null;
    readonly voltageMv: number;
    readonly ohmicOhm: number;
    readonly cePctPoints: number;
    readonly energyMWh: number | null;
  };
  readonly aborted: boolean;
  readonly elapsedMs: number;
}

export interface DualCaseChunkStepper {
  readonly totalChunks: number;
  readonly completedChunks: () => number;
  readonly isDone: () => boolean;
  /** Advances one chunk (reference: 1 whole case; dynamic: 1 simulated day of 4×6h steps). */
  readonly stepChunk: () => void;
  readonly finalize: () => SyncDualCaseEvaluation;
}

/**
 * Creates a chunk-preemptable evaluator for one side of a Synchronized Dual Compare run
 * so `compute.worker.ts` can yield to the event loop between days/cases and abort cleanly on `cancelJob`.
 */
export function createDualCaseChunkStepper(
  input: SyncDualCompareCaseInput,
  mode: SweepMode,
  durationDays: SweepDynamicHorizonDays,
  initialCondition: InoculumConditionId
): DualCaseChunkStepper {
  const cfg = cloneConfig(input.config);
  const check = validateConfig(cfg);
  if (!check.valid) {
    throw new Error(`Invalid dual compare config (${input.label}): ${check.errors.join('; ')}`);
  }

  if (mode === 'reference') {
    let result: SyncDualCaseEvaluation | null = null;
    return {
      totalChunks: 1,
      completedChunks: () => (result ? 1 : 0),
      isDone: () => result !== null,
      stepChunk: () => {
        if (result) return;
        const refState = createDevelopedReferenceState(cfg);
        const snap = buildSnapshot(refState, cfg, 'reference');
        const pol = computePolarizationCurve(refState, cfg, cfg.fidelity === 'L2' ? 16 : 36);
        const polAnalysis = analyzePolarizationCurve(refState, cfg, pol);
        const diag = diagnoseLimitingMechanism(cfg, refState, snap, pol);
        result = {
          label: input.label,
          config: cfg,
          snapshot: snap,
          polarization: pol,
          polarizationAnalysis: polAnalysis,
          limitingDiagnosis: diag,
          history: [],
          keyframes: [snap],
          stabilizationStatus: null,
          cumulativeEnergyMWh: 0,
        };
      },
      finalize: () => {
        if (!result) {
          throw new Error(`Dual case "${input.label}" not completed before finalize`);
        }
        return result;
      },
    };
  }

  const subPerDay = 4; // 6-hour uniform steps -> shared grid across A and B
  const dt = 86400 / subPerDay;
  let st = createExperimentInitialState(cfg, initialCondition);
  const snap0 = buildSnapshot(st, cfg, 'experiment');
  const history: HistoryPoint[] = [snapshotToHistoryPoint(snap0)];
  const keyframes: SimulationSnapshot[] = [snap0];
  let latestSnap = snap0;
  let daysDone = 0;

  return {
    totalChunks: durationDays,
    completedChunks: () => daysDone,
    isDone: () => daysDone >= durationDays,
    stepChunk: () => {
      if (daysDone >= durationDays) return;
      for (let sub = 0; sub < subPerDay; sub++) {
        st = stepSimulation(st, cfg, dt);
        latestSnap = buildSnapshot(st, cfg, 'experiment');
        history.push(snapshotToHistoryPoint(latestSnap));
      }
      keyframes.push(latestSnap);
      daysDone += 1;
    },
    finalize: () => {
      const pol = computePolarizationCurve(latestSnap.state, cfg, cfg.fidelity === 'L2' ? 14 : 24);
      const polAnalysis = analyzePolarizationCurve(latestSnap.state, cfg, pol);
      const diag = diagnoseLimitingMechanism(cfg, latestSnap.state, latestSnap, pol);
      const stab = evaluateStabilization(history, cfg);
      return {
        label: input.label,
        config: cfg,
        snapshot: latestSnap,
        polarization: pol,
        polarizationAnalysis: polAnalysis,
        limitingDiagnosis: diag,
        history,
        keyframes,
        stabilizationStatus: stab.status,
        cumulativeEnergyMWh: UnitConversions.joulesToWh(latestSnap.state.cumulativeEnergyJ) * 1000,
      };
    },
  };
}

export function finalizeSyncDualCompareResult(
  request: SyncDualCompareRequest,
  caseA: SyncDualCaseEvaluation,
  caseB: SyncDualCaseEvaluation,
  durationDays: SweepDynamicHorizonDays,
  initCond: InoculumConditionId,
  elapsedMs: number
): SyncDualCompareResult {
  const allPol = [...caseA.polarization, ...caseB.polarization];
  const allHist = [...caseA.history, ...caseB.history];

  const maxCurrentDensityApm2 = Math.max(0.1, ...allPol.map((p) => p.currentDensityApm2));
  const maxVoltageMv = Math.max(
    100,
    ...allPol.map((p) => p.voltageV * 1000),
    ...allHist.map((h) => h.voltageV * 1000)
  );
  const maxPowerDensityMWPerM2 = Math.max(
    1,
    ...allPol.map((p) => p.powerDensityWpm2 * 1000),
    ...allHist.map((h) => h.powerDensityWpm2 * 1000)
  );
  const maxCodMgPerL = Math.max(
    100,
    caseA.config.initialCodKgPerM3 * 1000,
    caseB.config.initialCodKgPerM3 * 1000,
    ...allHist.map((h) => h.codKgPerM3 * 1000)
  );
  const maxBiofilmUm = Math.max(
    20,
    caseA.snapshot.biofilmThicknessUm,
    caseB.snapshot.biofilmThicknessUm,
    ...allHist.map((h) => h.biofilmThicknessUm)
  );

  const pA = caseA.snapshot.powerDensityMWPerM2;
  const pB = caseB.snapshot.powerDensityMWPerM2;
  const pkA = caseA.polarizationAnalysis.peakPowerDensityMWpm2;
  const pkB = caseB.polarizationAnalysis.peakPowerDensityMWpm2;
  const ceA =
    request.mode === 'dynamic'
      ? caseA.snapshot.coulombicEfficiency * 100
      : caseA.snapshot.outputs.instantaneousCe * 100;
  const ceB =
    request.mode === 'dynamic'
      ? caseB.snapshot.coulombicEfficiency * 100
      : caseB.snapshot.outputs.instantaneousCe * 100;

  return {
    mode: request.mode,
    durationDays: request.mode === 'dynamic' ? durationDays : null,
    initialCondition: request.mode === 'dynamic' ? initCond : null,
    sharedTimeGridS: caseA.history.map((h) => h.timeS),
    sharedKeyframeDays: caseA.keyframes.map((k) => k.state.timeS / 86400),
    caseA,
    caseB,
    sharedScales: {
      maxCurrentDensityApm2,
      maxVoltageMv,
      maxPowerDensityMWPerM2,
      maxCodMgPerL,
      maxBiofilmUm,
    },
    deltas: {
      fixedPowerMWPerM2: pB - pA,
      fixedPowerPct: pA > 1e-6 ? ((pB - pA) / pA) * 100 : null,
      peakPowerMWPerM2: pkB - pkA,
      peakPowerPct: pkA > 1e-6 ? ((pkB - pkA) / pkA) * 100 : null,
      voltageMv: (caseB.snapshot.outputs.voltageV - caseA.snapshot.outputs.voltageV) * 1000,
      ohmicOhm:
        caseB.snapshot.outputs.effectiveInternalResistanceOhm -
        caseA.snapshot.outputs.effectiveInternalResistanceOhm,
      cePctPoints: ceB - ceA,
      energyMWh:
        request.mode === 'dynamic'
          ? caseB.cumulativeEnergyMWh - caseA.cumulativeEnergyMWh
          : null,
    },
    aborted: false,
    elapsedMs,
  };
}

function evaluateDualCase(
  input: SyncDualCompareCaseInput,
  mode: SweepMode,
  durationDays: SweepDynamicHorizonDays,
  initialCondition: InoculumConditionId
): SyncDualCaseEvaluation {
  const stepper = createDualCaseChunkStepper(input, mode, durationDays, initialCondition);
  while (!stepper.isDone()) {
    stepper.stepChunk();
  }
  return stepper.finalize();
}

/**
 * Evaluates Case A vs Case B on identical shared time axes and shared chart scales
 * for synchronized twin-reactor inspection.
 */
export function runSynchronizedDualCompare(
  request: SyncDualCompareRequest,
  hooks?: SweepComputeHooks
): SyncDualCompareResult {
  const t0 = Date.now();
  const durationDays: SweepDynamicHorizonDays = request.durationDays ?? 30;
  const initCond: InoculumConditionId = request.initialCondition ?? 'fresh';

  const caseA = evaluateDualCase(request.caseA, request.mode, durationDays, initCond);
  hooks?.onProgress?.(1, 2);
  if (hooks?.shouldAbort?.()) {
    return {
      mode: request.mode,
      durationDays: request.mode === 'dynamic' ? durationDays : null,
      initialCondition: request.mode === 'dynamic' ? initCond : null,
      sharedTimeGridS: caseA.history.map((h) => h.timeS),
      sharedKeyframeDays: caseA.keyframes.map((k) => k.state.timeS / 86400),
      caseA,
      caseB: caseA,
      sharedScales: {
        maxCurrentDensityApm2: 1,
        maxVoltageMv: 1000,
        maxPowerDensityMWPerM2: 100,
        maxCodMgPerL: 1000,
        maxBiofilmUm: 100,
      },
      deltas: {
        fixedPowerMWPerM2: 0,
        fixedPowerPct: 0,
        peakPowerMWPerM2: 0,
        peakPowerPct: 0,
        voltageMv: 0,
        ohmicOhm: 0,
        cePctPoints: 0,
        energyMWh: null,
      },
      aborted: true,
      elapsedMs: Date.now() - t0,
    };
  }

  const caseB = evaluateDualCase(request.caseB, request.mode, durationDays, initCond);
  hooks?.onProgress?.(2, 2);

  return finalizeSyncDualCompareResult(request, caseA, caseB, durationDays, initCond, Date.now() - t0);
}
