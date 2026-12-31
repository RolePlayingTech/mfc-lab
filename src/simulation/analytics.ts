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
  getCathodeMaterial,
  hasAnodeMaterial,
  hasCathodeMaterial,
  resolveAnodeMaterial,
  resolveAnodeThicknessDomain,
  resolveCathodeMaterial,
} from '../data/catalogs/materials.ts';
import { getMicrobe } from '../data/catalogs/microbes.ts';
import { stripScopedResearchOverrides } from '../data/catalogs/provenance.ts';
import { sheToAgAgClV } from './constants.ts';
import { createL2Workspace, DEFAULT_L2_MESH_NODES } from './l2PorousAnode.ts';
import {
  buildSnapshot,
  circuitOutputToPolarizationPoint,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  evaluateCircuit,
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  MIN_SUPPORTED_LIQUID_GAP_M,
  resolveElectrodeAreas,
  resolveReactorGeometry,
} from './engine.ts';
import type {
  CathodeTafelDiagnostics,
  CathodeTafelPoint,
  ComputedBoundUtilizations,
  ConfigDiffField,
  ConfigDiffResult,
  CounterfactualReliefSensitivities,
  DominantLossSummary,
  HistoryPoint,
  InsensitivityFactor,
  LimitingEvidenceMetrics,
  LimitingMechanismDiagnosis,
  LimitingRegimeId,
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  MatchedMaterialCompareSide,
  ObservedVoltageLossLedger,
  PhysicsCheckItem,
  PolarizationAnalysis,
  PolarizationPeakStatus,
  PolarizationPoint,
  SavedRun,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
  StabilizationAssessment,
  StabilizationCriteria,
  UnavailableMechanismId,
} from './types.ts';

export const DEFAULT_STABILIZATION_CRITERIA: StabilizationCriteria = {
  minHours: 48,
  windowHours: 24,
  maxVoltageDriftPct: 1.0,
  maxBiomassDriftPct: 1.0,
  maxPowerDriftPct: 2.0,
  maxCodDriftPct: 2.0,
  depletedCodFraction: 0.02,
};

/**
 * Computes a ranked sensitivity tornado chart (±20% or bounded perturbation around
 * the active operating point) for power density [mW/m²].
 */
export function computeSensitivityTornado(
  state: SimulationState,
  config: SimulationConfig
): SensitivityBar[] {
  const l2Workspace = config.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
  const evalOpts = { includeL2Profile: false, l2Workspace } as const;
  const baseOut = evaluateCircuit(state, config, undefined, evalOpts);
  const baseMW = baseOut.powerDensityWpm2 * 1000;
  const geom = resolveReactorGeometry(config);
  const maxAnodeAreaHigh =
    geom.maxFeasibleAnodeAreaM2 !== null
      ? Math.max(config.anodeAreaM2, Math.min(geom.maxFeasibleAnodeAreaM2, config.anodeAreaM2 * 1.25))
      : config.anodeAreaM2 * 1.25;
  const maxCathodeAreaHigh =
    geom.maxFeasibleCathodeAreaM2 !== null
      ? Math.max(
          config.cathodeAreaM2,
          Math.min(geom.maxFeasibleCathodeAreaM2, config.cathodeAreaM2 * 1.25)
        )
      : config.cathodeAreaM2 * 1.25;

  const evalPowerMW = (
    cfgPatch: Partial<SimulationConfig>,
    statePatch?: Partial<SimulationState>
  ): number => {
    const nextCfg: SimulationConfig = { ...config, ...cfgPatch };
    const nextState: SimulationState = statePatch ? { ...state, ...statePatch } : state;
    return evaluateCircuit(nextState, nextCfg, undefined, evalOpts).powerDensityWpm2 * 1000;
  };

  const specs: Array<{
    parameterId: SensitivityBar['parameterId'];
    lowLabel: string;
    highLabel: string;
    lowPower: number;
    highPower: number;
  }> = [
    {
      parameterId: 'externalResistanceOhm',
      lowLabel: '-35%',
      highLabel: '+35%',
      lowPower: Number.isFinite(config.externalResistanceOhm)
        ? evalPowerMW({
            externalResistanceOhm: Math.max(
              EXTERNAL_LOAD_MIN_OHM,
              config.externalResistanceOhm * 0.65
            ),
          })
        : baseMW,
      highPower: Number.isFinite(config.externalResistanceOhm)
        ? evalPowerMW({
            externalResistanceOhm: Math.min(
              EXTERNAL_LOAD_MAX_OHM,
              config.externalResistanceOhm * 1.35
            ),
          })
        : baseMW,
    },
    {
      parameterId: 'temperatureK',
      lowLabel: '-5 °C',
      highLabel: '+5 °C',
      lowPower: evalPowerMW({ temperatureK: Math.max(278.15, config.temperatureK - 5) }),
      highPower: evalPowerMW({ temperatureK: Math.min(338.15, config.temperatureK + 5) }),
    },
    {
      parameterId: 'ph',
      lowLabel: '-0.8 pH',
      highLabel: '+0.8 pH',
      lowPower: evalPowerMW({ ph: Math.max(3.5, config.ph - 0.8) }),
      highPower: evalPowerMW({ ph: Math.min(10.5, config.ph + 0.8) }),
    },
    {
      parameterId: 'electrodeSpacingM',
      lowLabel: '-30%',
      highLabel: '+30%',
      lowPower: evalPowerMW({
        electrodeSpacingM: Math.max(MIN_SUPPORTED_LIQUID_GAP_M, config.electrodeSpacingM * 0.7),
      }),
      highPower: evalPowerMW({ electrodeSpacingM: config.electrodeSpacingM * 1.3 }),
    },
    {
      parameterId: 'anodeAreaM2',
      lowLabel: '-25%',
      highLabel: '+25%',
      lowPower: evalPowerMW({ anodeAreaM2: Math.max(0.0002, config.anodeAreaM2 * 0.75) }),
      highPower: evalPowerMW({ anodeAreaM2: maxAnodeAreaHigh }),
    },
    {
      parameterId: 'cathodeAreaM2',
      lowLabel: '-25%',
      highLabel: '+25%',
      lowPower: evalPowerMW({ cathodeAreaM2: Math.max(0.0002, config.cathodeAreaM2 * 0.75) }),
      highPower: evalPowerMW({ cathodeAreaM2: maxCathodeAreaHigh }),
    },
    {
      parameterId: 'electrolyteConductivitySPerM',
      lowLabel: '-30%',
      highLabel: '+30%',
      lowPower: evalPowerMW({
        electrolyteConductivitySPerM: Math.max(0.08, config.electrolyteConductivitySPerM * 0.7),
      }),
      highPower: evalPowerMW({
        electrolyteConductivitySPerM: config.electrolyteConductivitySPerM * 1.3,
      }),
    },
    {
      parameterId: 'currentCodKgPerM3',
      lowLabel: '-35%',
      highLabel: '+35%',
      lowPower:
        state.codKgPerM3 > 1e-6
          ? evalPowerMW({}, { codKgPerM3: state.codKgPerM3 * 0.65 })
          : baseMW,
      highPower:
        state.codKgPerM3 > 1e-6
          ? evalPowerMW({}, { codKgPerM3: state.codKgPerM3 * 1.35 })
          : baseMW,
    },
  ];

  if (config.fidelity === 'L2') {
    const resolvedAnode = resolveAnodeMaterial(config);
    const tDomain = resolvedAnode.thicknessDomain;
    if (tDomain.adjustable && tDomain.adjustableRangeM) {
      const [loM, hiM] = tDomain.adjustableRangeM;
      specs.push({
        parameterId: 'anodeThicknessM',
        lowLabel: '-50%',
        highLabel: '+80%',
        lowPower: evalPowerMW({
          anodeThicknessM: Math.max(loM, Math.min(hiM, config.anodeThicknessM * 0.5)),
        }),
        highPower: evalPowerMW({
          anodeThicknessM: Math.max(loM, Math.min(hiM, config.anodeThicknessM * 1.8)),
        }),
      });
    }
  }

  return specs
    .map((s) => {
      const deltaLow = s.lowPower - baseMW;
      const deltaHigh = s.highPower - baseMW;
      const minVal = Math.min(0, deltaLow, deltaHigh);
      const maxVal = Math.max(0, deltaLow, deltaHigh);
      return {
        parameterId: s.parameterId,
        lowLabel: s.lowLabel,
        highLabel: s.highLabel,
        baselinePowerDensityMWpm2: baseMW,
        lowPowerDensityMWpm2: s.lowPower,
        highPowerDensityMWpm2: s.highPower,
        deltaLowMWpm2: deltaLow,
        deltaHighMWpm2: deltaHigh,
        totalSwingMWpm2: maxVal - minVal,
      };
    })
    .sort((a, b) => b.totalSwingMWpm2 - a.totalSwingMWpm2);
}

/**
 * Physics-consistency sanity rules adapted from the open Messai-io/MESS-Methods
 * ScientificValidator canon (MIT License): P = V·I, CE <= 100%, V <= E_rev,
 * mass balance closure, and organism operational envelope.
 */
export function runPhysicsSanityChecks(
  snapshot: SimulationSnapshot,
  config: SimulationConfig
): PhysicsCheckItem[] {
  const { outputs } = snapshot;
  const pError = Math.abs(outputs.powerW - outputs.voltageV * outputs.currentA);
  const vResidual = outputs.lossBreakdown.voltageBalanceResidualV;
  const isClosedBranch = outputs.solverStatus === 'ok' || outputs.solverStatus === 'open_circuit';
  const voltageBalanceOk = isClosedBranch && Math.abs(vResidual) <= 1e-5;
  const isReference = snapshot.snapshotKind === 'reference';
  const ceValue = isReference ? outputs.instantaneousCe : snapshot.coulombicEfficiency;
  const cePlusYield = outputs.instantaneousCe + outputs.instantaneousYieldFraction;

  const checks: PhysicsCheckItem[] = [
    {
      id: 'power_identity',
      passed: pError <= 1e-12,
      detail: `|P - V·I| = ${pError.toExponential(1)} W`,
    },
    {
      id: 'ce_bound',
      passed: ceValue >= 0 && ceValue <= 1 + 1e-9 && cePlusYield <= 1 + 1e-9,
      detail: `${isReference ? 'CE_inst' : 'CE'} = ${(ceValue * 100).toFixed(1)}% (CE+Y = ${(cePlusYield * 100).toFixed(1)}% ≤ 100%)`,
    },
    {
      id: 'voltage_ceiling',
      passed: outputs.voltageV <= outputs.reversibleVoltageV + 1e-6,
      detail: `${(outputs.voltageV * 1000).toFixed(1)} mV ≤ ${(outputs.reversibleVoltageV * 1000).toFixed(1)} mV`,
    },
    {
      id: 'voltage_balance',
      passed: voltageBalanceOk,
      detail: isClosedBranch
        ? `|ΔV| = ${(Math.abs(vResidual) * 1000).toFixed(2)} mV`
        : `ΔV = ${(vResidual * 1000).toFixed(1)} mV (${outputs.solverStatus})`,
    },
    {
      id: 'mass_conservation',
      passed: Math.abs(snapshot.massBalanceResidualKg) <= 1e-9,
      detail: `|ΔCOD| = ${Math.abs(snapshot.massBalanceResidualKg).toExponential(1)} kg`,
    },
  ];

  // L0 is an electrical equivalent-circuit benchmark independent of microbiology
  if (config.fidelity !== 'L0') {
    const microbe = getMicrobe(config.microbeId);
    const tempC = config.temperatureK - 273.15;
    const organismOk =
      tempC >= microbe.tempMinC &&
      tempC <= microbe.tempMaxC &&
      config.ph >= microbe.phMin &&
      config.ph <= microbe.phMax;
    checks.push({
      id: 'organism_window',
      passed: organismOk,
      detail: `${microbe.scientificName}: ${microbe.tempMinC}–${microbe.tempMaxC} °C, pH ${microbe.phMin}–${microbe.phMax}`,
    });
  }

  return checks;
}

/**
 * Classifies the dominant modelled voltage loss or active operating constraint
 * directly from solver output without tuning or fabricated rankings.
 */
export function classifyDominantLoss(snapshot: SimulationSnapshot): DominantLossSummary {
  const { outputs } = snapshot;
  const eRev = Math.max(1e-6, outputs.reversibleVoltageV);

  if (outputs.solverStatus === 'open_circuit') {
    return { mechanism: 'open_circuit', lossV: 0, shareOfReversible: 0 };
  }
  if (outputs.solverStatus === 'supply_limited') {
    const surplus = Math.max(0, outputs.lossBreakdown.voltageBalanceResidualV);
    return { mechanism: 'supply_limited', lossV: surplus, shareOfReversible: surplus / eRev };
  }
  if (outputs.solverStatus === 'transport_limited') {
    const surplus = Math.max(0, outputs.lossBreakdown.voltageBalanceResidualV);
    return { mechanism: 'transport_limited', lossV: surplus, shareOfReversible: surplus / eRev };
  }

  const candidates: Array<{ mechanism: DominantLossSummary['mechanism']; lossV: number }> = [
    { mechanism: 'ohmic', lossV: outputs.ohmicLossV },
    { mechanism: 'anode_activation', lossV: outputs.anodeActivationLossV },
    { mechanism: 'cathode_activation', lossV: outputs.cathodeActivationLossV },
    { mechanism: 'concentration', lossV: outputs.concentrationLossV },
  ];

  let best = candidates[0];
  for (const c of candidates) {
    if (c.lossV > best.lossV) best = c;
  }

  if (best.lossV <= 1e-6) {
    return { mechanism: 'none', lossV: 0, shareOfReversible: 0 };
  }

  return {
    mechanism: best.mechanism,
    lossV: best.lossV,
    shareOfReversible: best.lossV / eRev,
  };
}

function relativeWindowDriftPct(values: number[], floor: number): number {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const end = values[values.length - 1];
  const denom = Math.max(Math.abs(end), floor);
  return ((max - min) / denom) * 100;
}

function isWindowStabilized(
  windowPts: HistoryPoint[],
  config: SimulationConfig,
  criteria: StabilizationCriteria
): {
  stabilized: boolean;
  voltageDriftPct: number;
  powerDriftPct: number;
  biomassDriftPct: number;
  codDriftPct: number;
} {
  const last = windowPts[windowPts.length - 1];
  const voltageDriftPct = relativeWindowDriftPct(
    windowPts.map((p) => p.voltageV),
    0.01
  );
  const powerDriftPct = relativeWindowDriftPct(
    windowPts.map((p) => p.powerDensityWpm2),
    1e-4
  );
  const biomassDriftPct =
    config.fidelity === 'L0'
      ? 0
      : relativeWindowDriftPct(
          windowPts.map((p) => p.biomassKgPerM3),
          1e-4
        );
  const codDriftPct =
    config.fidelity === 'L0'
      ? 0
      : relativeWindowDriftPct(
          windowPts.map((p) => p.codKgPerM3),
          1e-4
        );

  const hasActivePotential = last.voltageV > 0.01;
  const stabilized =
    hasActivePotential &&
    voltageDriftPct <= criteria.maxVoltageDriftPct &&
    biomassDriftPct <= criteria.maxBiomassDriftPct &&
    powerDriftPct <= criteria.maxPowerDriftPct &&
    codDriftPct <= criteria.maxCodDriftPct;

  return { stabilized, voltageDriftPct, powerDriftPct, biomassDriftPct, codDriftPct };
}

function extractTrailingWindow(history: HistoryPoint[], endIdx: number, windowSeconds: number): HistoryPoint[] {
  const endTime = history[endIdx].timeS;
  const startCutoff = endTime - windowSeconds;
  let startIdx = endIdx;
  while (startIdx > 0 && history[startIdx].timeS > startCutoff) {
    startIdx -= 1;
  }
  return history.slice(startIdx, endIdx + 1);
}

/**
 * Evaluates time-dependent experiment stabilization using an explicit, documented 24h rolling-window criterion:
 * - Depleted (batch only, L1): S < 2% S_0 (or < 0.01 kg/m³ when S_0 > 0)
 * - Too early: elapsed time < 48 h or < 2 samples spanning the trailing window
 * - Stabilized: t >= 48 h, V > 10 mV, and over trailing 24 h:
 *   |ΔV/V| <= 1%, |ΔX/X| <= 1%, |ΔP/P| <= 2%, |ΔS/S| <= 2%
 * - Evolving: otherwise.
 */
export function evaluateStabilization(
  history: HistoryPoint[],
  config: SimulationConfig,
  criteria: StabilizationCriteria = DEFAULT_STABILIZATION_CRITERIA,
  lastInterventionTimeS = 0
): StabilizationAssessment {
  const windowSeconds = criteria.windowHours * 3600;
  const minSeconds = criteria.minHours * 3600;

  if (history.length === 0) {
    return {
      status: 'too_early',
      windowHours: criteria.windowHours,
      stabilizedAtTimeS: null,
      voltageDriftPct: null,
      powerDriftPct: null,
      biomassDriftPct: null,
      codDriftPct: null,
      maxRelativeDriftPct: null,
      criteria,
    };
  }

  const last = history[history.length - 1];
  const isBatch = config.flowRateM3PerS <= 1e-15;
  if (
    config.fidelity !== 'L0' &&
    isBatch &&
    config.initialCodKgPerM3 > 1e-9 &&
    (last.codKgPerM3 < criteria.depletedCodFraction * config.initialCodKgPerM3 ||
      last.codKgPerM3 < 0.01)
  ) {
    return {
      status: 'depleted',
      windowHours: criteria.windowHours,
      stabilizedAtTimeS: null,
      voltageDriftPct: null,
      powerDriftPct: null,
      biomassDriftPct: null,
      codDriftPct: null,
      maxRelativeDriftPct: null,
      criteria,
    };
  }

  const effectiveElapsed = last.timeS - lastInterventionTimeS;
  if (history.length < 2 || last.timeS < minSeconds || effectiveElapsed < windowSeconds) {
    return {
      status: 'too_early',
      windowHours: criteria.windowHours,
      stabilizedAtTimeS: null,
      voltageDriftPct: null,
      powerDriftPct: null,
      biomassDriftPct: null,
      codDriftPct: null,
      maxRelativeDriftPct: null,
      criteria,
    };
  }

  const trailing = extractTrailingWindow(history, history.length - 1, windowSeconds);
  const trailingSpanS = trailing[trailing.length - 1].timeS - trailing[0].timeS;
  if (trailing.length < 2 || trailingSpanS < windowSeconds * 0.75) {
    return {
      status: 'too_early',
      windowHours: criteria.windowHours,
      stabilizedAtTimeS: null,
      voltageDriftPct: null,
      powerDriftPct: null,
      biomassDriftPct: null,
      codDriftPct: null,
      maxRelativeDriftPct: null,
      criteria,
    };
  }

  const currentEval = isWindowStabilized(trailing, config, criteria);
  const maxRelativeDriftPct = Math.max(
    currentEval.voltageDriftPct,
    currentEval.powerDriftPct,
    currentEval.biomassDriftPct,
    currentEval.codDriftPct
  );

  if (!currentEval.stabilized) {
    return {
      status: 'evolving',
      windowHours: criteria.windowHours,
      stabilizedAtTimeS: null,
      voltageDriftPct: currentEval.voltageDriftPct,
      powerDriftPct: currentEval.powerDriftPct,
      biomassDriftPct: currentEval.biomassDriftPct,
      codDriftPct: currentEval.codDriftPct,
      maxRelativeDriftPct,
      criteria,
    };
  }

  // Locate earliest time >= max(minSeconds, lastInterventionTimeS + windowSeconds) where criterion held
  let stabilizedAtTimeS = last.timeS;
  const earliestEligibleS = Math.max(minSeconds, lastInterventionTimeS + windowSeconds);
  for (let idx = 1; idx < history.length; idx++) {
    if (history[idx].timeS < earliestEligibleS) continue;
    const win = extractTrailingWindow(history, idx, windowSeconds);
    if (win.length >= 2 && win[win.length - 1].timeS - win[0].timeS >= windowSeconds * 0.75) {
      if (isWindowStabilized(win, config, criteria).stabilized) {
        stabilizedAtTimeS = history[idx].timeS;
        break;
      }
    }
  }

  return {
    status: 'stabilized',
    windowHours: criteria.windowHours,
    stabilizedAtTimeS,
    voltageDriftPct: currentEval.voltageDriftPct,
    powerDriftPct: currentEval.powerDriftPct,
    biomassDriftPct: currentEval.biomassDriftPct,
    codDriftPct: currentEval.codDriftPct,
    maxRelativeDriftPct,
    criteria,
  };
}

function valuesEqual(a: string | number | boolean, b: string | number | boolean): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return a === b;
    }
    const scale = Math.max(1, Math.abs(a), Math.abs(b));
    return Math.abs(a - b) <= 1e-10 * scale;
  }
  return a === b;
}

const OPERATING_CONFIG_KEYS = [
  'externalResistanceOhm',
  'temperatureK',
  'ph',
  'catholytePh',
  'flowRateM3PerS',
  'influentCodKgPerM3',
  'airSideRelativeHumidity',
  'airSideOxygenMoleFraction',
] as const;

const STRUCTURAL_CONFIG_KEYS = [
  'topology',
  'fidelity',
  'anodeMaterialId',
  'cathodeMaterialId',
  'surfaceTreatmentId',
  'membraneMaterialId',
  'microbeId',
  'substrateType',
  'gdlId',
  'anodeVolumeM3',
  'anodeAreaM2',
  'cathodeAreaM2',
  'anodeThicknessM',
  'anodeThicknessState',
  'anodeActiveFaces',
  'anodeCollectorGeometry',
  'gapConvention',
  'electrodeSpacingM',
  'electrolyteConductivitySPerM',
  'conductivityBasis',
  'deriveInternalResistance',
  'initialCodKgPerM3',
  'openCircuitVoltageV',
  'internalResistanceOhm',
  'maxUptakeRatePerS',
  'halfSaturationCodKgPerM3',
  'biomassYield',
  'biomassDecayRatePerS',
  'maxBiomassKgPerM3',
  'effectiveCoulombicFraction',
  'limitingCurrentDensityApm2',
] as const;

function serializeOverridesDigest(
  overrides?: SimulationConfig['researchOverrides']
): string {
  if (!overrides || overrides.length === 0) return 'none';
  return [...overrides]
    .sort((a, b) => a.parameterPath.localeCompare(b.parameterPath))
    .map((ov) => `${ov.parameterPath}=${ov.overrideValue}`)
    .join('; ');
}

/**
 * Compares the live laboratory config against an active experiment's frozen config.
 * Classifies differences into operating-only (safe to apply mid-run as a logged intervention
 * without breaking mass conservation) vs structural (requires explicit restart from t = 0).
 */
export function diffExperimentConfig(
  liveConfig: SimulationConfig,
  experimentConfig: SimulationConfig
): ConfigDiffResult {
  const fields: ConfigDiffField[] = [];

  for (const key of OPERATING_CONFIG_KEYS) {
    const prev = experimentConfig[key];
    const curr = liveConfig[key];
    if (!valuesEqual(prev, curr)) {
      fields.push({
        key,
        category: 'operating',
        previousValue: prev,
        currentValue: curr,
      });
    }
  }

  for (const key of STRUCTURAL_CONFIG_KEYS) {
    const prev = experimentConfig[key];
    const curr = liveConfig[key];
    if (!valuesEqual(prev, curr)) {
      fields.push({
        key,
        category: 'structural',
        previousValue: prev,
        currentValue: curr,
      });
    }
  }

  if (liveConfig.geometry.shape !== experimentConfig.geometry.shape) {
    fields.push({
      key: 'geometry.shape',
      category: 'structural',
      previousValue: experimentConfig.geometry.shape,
      currentValue: liveConfig.geometry.shape,
    });
  }
  for (const gKey of ['widthM', 'heightM', 'depthM'] as const) {
    if (!valuesEqual(experimentConfig.geometry[gKey], liveConfig.geometry[gKey])) {
      fields.push({
        key: `geometry.${gKey}`,
        category: 'structural',
        previousValue: experimentConfig.geometry[gKey],
        currentValue: liveConfig.geometry[gKey],
      });
    }
  }

  const prevLoading = experimentConfig.catalystLoadingMgPerCm2;
  const currLoading = liveConfig.catalystLoadingMgPerCm2;
  if (
    (prevLoading === null) !== (currLoading === null) ||
    (prevLoading !== null && currLoading !== null && !valuesEqual(prevLoading, currLoading))
  ) {
    fields.push({
      key: 'catalystLoadingMgPerCm2',
      category: 'structural',
      previousValue: prevLoading === null ? 'N/A' : prevLoading,
      currentValue: currLoading === null ? 'N/A' : currLoading,
    });
  }

  // Separator thickness: null/absent both mean "catalogue reference thickness".
  const prevMemL = experimentConfig.membraneThicknessM ?? null;
  const currMemL = liveConfig.membraneThicknessM ?? null;
  if (
    (prevMemL === null) !== (currMemL === null) ||
    (prevMemL !== null && currMemL !== null && !valuesEqual(prevMemL, currMemL))
  ) {
    fields.push({
      key: 'membraneThicknessM',
      category: 'structural',
      previousValue: prevMemL === null ? 'reference' : prevMemL,
      currentValue: currMemL === null ? 'reference' : currMemL,
    });
  }

  const prevOvSig = serializeOverridesDigest(experimentConfig.researchOverrides);
  const currOvSig = serializeOverridesDigest(liveConfig.researchOverrides);
  if (prevOvSig !== currOvSig) {
    fields.push({
      key: 'researchOverrides',
      category: 'structural',
      previousValue: prevOvSig,
      currentValue: currOvSig,
    });
  }

  const prevCustomSig = experimentConfig.customAnodeProfile
    ? `${experimentConfig.customAnodeProfile.profileId}@${experimentConfig.customAnodeProfile.revisionId}:${experimentConfig.customAnodeProfile.contentHash}`
    : 'none';
  const currCustomSig = liveConfig.customAnodeProfile
    ? `${liveConfig.customAnodeProfile.profileId}@${liveConfig.customAnodeProfile.revisionId}:${liveConfig.customAnodeProfile.contentHash}`
    : 'none';
  if (prevCustomSig !== currCustomSig) {
    fields.push({
      key: 'customAnodeProfile',
      category: 'structural',
      previousValue: prevCustomSig,
      currentValue: currCustomSig,
    });
  }

  const prevCustomCatSig = experimentConfig.customCathodeProfile
    ? `${experimentConfig.customCathodeProfile.profileId}@${experimentConfig.customCathodeProfile.revisionId}:${experimentConfig.customCathodeProfile.contentHash}`
    : 'none';
  const currCustomCatSig = liveConfig.customCathodeProfile
    ? `${liveConfig.customCathodeProfile.profileId}@${liveConfig.customCathodeProfile.revisionId}:${liveConfig.customCathodeProfile.contentHash}`
    : 'none';
  if (prevCustomCatSig !== currCustomCatSig) {
    fields.push({
      key: 'customCathodeProfile',
      category: 'structural',
      previousValue: prevCustomCatSig,
      currentValue: currCustomCatSig,
    });
  }

  const prevCustomMemSig = experimentConfig.customMembraneProfile
    ? `${experimentConfig.customMembraneProfile.profileId}@${experimentConfig.customMembraneProfile.revisionId}:${experimentConfig.customMembraneProfile.contentHash}`
    : 'none';
  const currCustomMemSig = liveConfig.customMembraneProfile
    ? `${liveConfig.customMembraneProfile.profileId}@${liveConfig.customMembraneProfile.revisionId}:${liveConfig.customMembraneProfile.contentHash}`
    : 'none';
  if (prevCustomMemSig !== currCustomMemSig) {
    fields.push({
      key: 'customMembraneProfile',
      category: 'structural',
      previousValue: prevCustomMemSig,
      currentValue: currCustomMemSig,
    });
  }

  if (fields.length === 0) {
    return {
      severity: 'none',
      hasDiff: false,
      fields: [],
      canApplyAsIntervention: false,
    };
  }

  const hasStructural = fields.some((f) => f.category === 'structural');
  return {
    severity: hasStructural ? 'structural' : 'operating',
    hasDiff: true,
    fields,
    canApplyAsIntervention: !hasStructural,
  };
}

/**
 * Extracts only the operating-parameter patch from liveConfig relative to experimentConfig.
 */
export function extractOperatingPatch(
  liveConfig: SimulationConfig,
  experimentConfig: SimulationConfig
): Partial<SimulationConfig> {
  const patch: Partial<SimulationConfig> = {};
  for (const key of OPERATING_CONFIG_KEYS) {
    if (!valuesEqual(experimentConfig[key], liveConfig[key])) {
      patch[key] = liveConfig[key];
    }
  }
  return patch;
}

export interface RunComparisonSummary {
  deltaVoltageMv: number;
  deltaCurrentDensityApm2: number;
  deltaPowerDensityMWpm2: number;
  deltaPowerPct: number | null;
  deltaCePctPoints: number;
  deltaCodRemovalPctPoints: number;
  deltaOhmicOhm: number;
}

function effectiveRunCe(snap: SimulationSnapshot): number {
  return snap.snapshotKind === 'reference' ? snap.outputs.instantaneousCe : snap.coulombicEfficiency;
}

export function compareRuns(runA: SavedRun, runB: SavedRun): RunComparisonSummary {
  const pA = runA.snapshot.outputs.powerDensityWpm2 * 1000;
  const pB = runB.snapshot.outputs.powerDensityWpm2 * 1000;
  return {
    deltaVoltageMv: (runB.snapshot.outputs.voltageV - runA.snapshot.outputs.voltageV) * 1000,
    deltaCurrentDensityApm2:
      runB.snapshot.outputs.currentDensityApm2 - runA.snapshot.outputs.currentDensityApm2,
    deltaPowerDensityMWpm2: pB - pA,
    deltaPowerPct: pA > 1e-6 ? ((pB - pA) / pA) * 100 : null,
    deltaCePctPoints: (effectiveRunCe(runB.snapshot) - effectiveRunCe(runA.snapshot)) * 100,
    deltaCodRemovalPctPoints:
      (runB.snapshot.codRemovalFraction - runA.snapshot.codRemovalFraction) * 100,
    deltaOhmicOhm:
      runB.snapshot.outputs.effectiveInternalResistanceOhm -
      runA.snapshot.outputs.effectiveInternalResistanceOhm,
  };
}

/**
 * Extracts fixed-load point, peak-power (P_max, R_opt) point, load-matching fraction,
 * and Cathode ORR Tafel diagnostics directly from the authoritative `evaluateCircuit` sweep.
 * Marks Cathode ORR Tafel explicitly unavailable in L0 circuit mode.
 */
export function analyzePolarizationCurve(
  state: SimulationState,
  config: SimulationConfig,
  precomputedPolarization?: PolarizationPoint[]
): PolarizationAnalysis {
  const polarization = precomputedPolarization ?? computePolarizationCurve(state, config);
  const fixedOut = evaluateCircuit(state, config, undefined, {
    includeL2Profile: false,
    includeDifferentialResistance: true,
  });
  const fixedLoadPoint = circuitOutputToPolarizationPoint(config.externalResistanceOhm, fixedOut);

  const isValidFinitePeakPoint = (pt: PolarizationPoint): boolean =>
    pt.solverStatus !== 'no_feasible_solution' &&
    pt.solverStatus !== 'open_circuit' &&
    Number.isFinite(pt.externalResistanceOhm) &&
    pt.externalResistanceOhm > 0 &&
    Number.isFinite(pt.powerDensityWpm2) &&
    pt.powerDensityWpm2 > 1e-12;

  let searchMinOhm = Number.POSITIVE_INFINITY;
  let searchMaxOhm = 0;
  for (const pt of polarization) {
    if (
      pt.solverStatus !== 'no_feasible_solution' &&
      Number.isFinite(pt.externalResistanceOhm) &&
      pt.externalResistanceOhm > 0
    ) {
      if (pt.externalResistanceOhm < searchMinOhm) searchMinOhm = pt.externalResistanceOhm;
      if (pt.externalResistanceOhm > searchMaxOhm) searchMaxOhm = pt.externalResistanceOhm;
    }
  }
  if (!Number.isFinite(searchMinOhm) || searchMaxOhm <= 0) {
    searchMinOhm = EXTERNAL_LOAD_MIN_OHM;
    searchMaxOhm = EXTERNAL_LOAD_MAX_OHM;
  }

  let bestValidPoint: PolarizationPoint | null = isValidFinitePeakPoint(fixedLoadPoint)
    ? fixedLoadPoint
    : null;
  for (const pt of polarization) {
    if (!isValidFinitePeakPoint(pt)) continue;
    if (!bestValidPoint || pt.powerDensityWpm2 > bestValidPoint.powerDensityWpm2) {
      bestValidPoint = pt;
    }
  }

  let peakPowerPoint: PolarizationPoint = bestValidPoint ?? fixedLoadPoint;
  let peakStatus: PolarizationPeakStatus;
  let optimalResistanceOhm: number | null;

  if (
    config.fidelity === 'L0' &&
    Number.isFinite(config.internalResistanceOhm) &&
    config.internalResistanceOhm > 0 &&
    config.openCircuitVoltageV > 0
  ) {
    // In L0, analytical global optimum is exact R_opt = R_int
    const l0OptOut = evaluateCircuit(state, {
      ...config,
      externalResistanceOhm: config.internalResistanceOhm,
    });
    const l0OptPt = circuitOutputToPolarizationPoint(config.internalResistanceOhm, l0OptOut);
    if (
      isValidFinitePeakPoint(l0OptPt) &&
      (!bestValidPoint || l0OptPt.powerDensityWpm2 >= bestValidPoint.powerDensityWpm2)
    ) {
      peakPowerPoint = l0OptPt;
      bestValidPoint = l0OptPt;
    }
    peakStatus = bestValidPoint ? 'resolved_interior' : 'no_valid_operating_point';
    optimalResistanceOhm = bestValidPoint ? peakPowerPoint.externalResistanceOhm : null;
  } else if (!bestValidPoint) {
    peakStatus = 'no_valid_operating_point';
    optimalResistanceOhm = null;
  } else {
    peakPowerPoint = bestValidPoint;
    const peakR = bestValidPoint.externalResistanceOhm;
    const atUpperEdge = peakR >= searchMaxOhm * 0.96;
    const atLowerEdge = peakR <= searchMinOhm * 1.04;
    const probeValidPower = (probeR: number): number | null => {
      const probeOut = evaluateCircuit(
        state,
        { ...config, externalResistanceOhm: probeR },
        undefined,
        { includeL2Profile: false }
      );
      if (
        probeOut.solverStatus === 'no_feasible_solution' ||
        probeOut.solverStatus === 'open_circuit' ||
        !Number.isFinite(probeOut.powerDensityWpm2)
      ) {
        return null;
      }
      return probeOut.powerDensityWpm2;
    };

    const pBest = bestValidPoint.powerDensityWpm2;
    if (atUpperEdge) {
      const pUpClose = probeValidPower(searchMaxOhm * 1.05);
      const pUpFar = probeValidPower(searchMaxOhm * 1.5);
      const climbingPastUpper =
        (pUpClose !== null && pUpClose > pBest * (1 + 1e-7)) ||
        (pUpFar !== null && pUpFar > pBest * (1 + 1e-7));
      if (climbingPastUpper) {
        peakStatus = 'unresolved_upper_bound';
        optimalResistanceOhm = null;
      } else {
        peakStatus = 'resolved_interior';
        optimalResistanceOhm = peakR;
      }
    } else if (atLowerEdge) {
      const pDnClose = probeValidPower(Math.max(1e-4, searchMinOhm * 0.95));
      const pDnFar = probeValidPower(Math.max(1e-4, searchMinOhm * 0.65));
      const climbingPastLower =
        (pDnClose !== null && pDnClose > pBest * (1 + 1e-7)) ||
        (pDnFar !== null && pDnFar > pBest * (1 + 1e-7));
      if (climbingPastLower) {
        peakStatus = 'unresolved_lower_bound';
        optimalResistanceOhm = null;
      } else {
        peakStatus = 'resolved_interior';
        optimalResistanceOhm = peakR;
      }
    } else {
      peakStatus = 'resolved_interior';
      optimalResistanceOhm = peakR;
    }
  }

  const fixedLoadPowerDensityMWpm2 =
    fixedLoadPoint.solverStatus === 'no_feasible_solution'
      ? 0
      : fixedLoadPoint.powerDensityWpm2 * 1000;
  const peakPowerDensityMWpm2 = bestValidPoint ? peakPowerPoint.powerDensityWpm2 * 1000 : 0;
  const loadMatchingFraction =
    peakPowerDensityMWpm2 > 1e-9
      ? Math.min(1, Math.max(0, fixedLoadPowerDensityMWpm2 / peakPowerDensityMWpm2))
      : 0;

  let cathodeTafel: CathodeTafelDiagnostics;
  if (config.fidelity === 'L0') {
    cathodeTafel = {
      available: false,
      unavailableReason: 'l0_circuit_model',
      tafelSlopeMvPerDec: null,
      limitingCurrentDensityApm2: null,
      log10LimitingCurrentDensity: null,
      operatingPoint: null,
      points: [],
      asymptoteLine: null,
    };
  } else {
    const rawTafel: CathodeTafelPoint[] = [];
    for (const pt of polarization) {
      if (pt.cathodeCurrentDensityApm2 > 1e-9 && pt.cathodeActivationLossV > 1e-12) {
        rawTafel.push({
          externalResistanceOhm: pt.externalResistanceOhm,
          cathodeCurrentDensityApm2: pt.cathodeCurrentDensityApm2,
          log10CathodeCurrentDensity: Math.log10(pt.cathodeCurrentDensityApm2),
          cathodeActivationLossV: pt.cathodeActivationLossV,
          concentrationLossV: pt.concentrationLossV,
          solverStatus: pt.solverStatus,
        });
      }
    }
    rawTafel.sort((a, b) => a.log10CathodeCurrentDensity - b.log10CathodeCurrentDensity);

    // Deduplicate stacked capped points (e.g. multiple supply_limited loads at identical j_c)
    const tafelPoints: CathodeTafelPoint[] = [];
    for (const pt of rawTafel) {
      const prev = tafelPoints[tafelPoints.length - 1];
      if (
        !prev ||
        Math.abs(pt.log10CathodeCurrentDensity - prev.log10CathodeCurrentDensity) > 1e-5
      ) {
        tafelPoints.push(pt);
      }
    }

    const operatingPoint: CathodeTafelPoint | null =
      fixedLoadPoint.cathodeCurrentDensityApm2 > 1e-9 && fixedLoadPoint.cathodeActivationLossV > 1e-12
        ? {
            externalResistanceOhm: fixedLoadPoint.externalResistanceOhm,
            cathodeCurrentDensityApm2: fixedLoadPoint.cathodeCurrentDensityApm2,
            log10CathodeCurrentDensity: Math.log10(fixedLoadPoint.cathodeCurrentDensityApm2),
            cathodeActivationLossV: fixedLoadPoint.cathodeActivationLossV,
            concentrationLossV: fixedLoadPoint.concentrationLossV,
            solverStatus: fixedLoadPoint.solverStatus,
          }
        : null;

    const slopeMv = fixedOut.cathodeTafelSlopeMvPerDec;
    const jLim = fixedOut.cathodeLimitingCurrentDensityApm2;
    let asymptoteLine: CathodeTafelDiagnostics['asymptoteLine'] = null;
    if (tafelPoints.length >= 2 && slopeMv > 0) {
      const hiPt = tafelPoints[tafelPoints.length - 1];
      const loPt = tafelPoints[0];
      const slopeVPerDec = slopeMv / 1000;
      const xHi = hiPt.log10CathodeCurrentDensity;
      const yHi = hiPt.cathodeActivationLossV;
      const xLo = Math.min(loPt.log10CathodeCurrentDensity, xHi - 0.25);
      const yAtXLo = yHi - slopeVPerDec * (xHi - xLo);
      if (yAtXLo >= 0) {
        asymptoteLine = { startLog10J: xLo, startEtaV: yAtXLo, endLog10J: xHi, endEtaV: yHi };
      } else {
        const xZero = xHi - yHi / slopeVPerDec;
        asymptoteLine = { startLog10J: xZero, startEtaV: 0, endLog10J: xHi, endEtaV: yHi };
      }
    }

    cathodeTafel = {
      available: true,
      unavailableReason: null,
      tafelSlopeMvPerDec: slopeMv,
      limitingCurrentDensityApm2: jLim,
      log10LimitingCurrentDensity: jLim > 1e-12 ? Math.log10(jLim) : null,
      operatingPoint,
      points: tafelPoints,
      asymptoteLine,
    };
  }

  return {
    fixedLoadPoint,
    peakPowerPoint,
    optimalResistanceOhm,
    peakStatus,
    peakSearchBoundsOhm: [searchMinOhm, searchMaxOhm],
    ohmicResistanceOhm: fixedOut.ohmicResistanceOhm,
    apparentInternalResistanceOhm: fixedOut.apparentInternalResistanceOhm,
    differentialPolarizationResistanceOhm: fixedOut.differentialPolarizationResistanceOhm,
    fixedLoadPowerDensityMWpm2,
    peakPowerDensityMWpm2,
    loadMatchingFraction,
    cathodeTafel,
  };
}

const L2_UNAVAILABLE_MECHANISMS: readonly UnavailableMechanismId[] = [
  'local_biofilm_ph_gradient',
  'cathode_oh_gradient',
  'dynamic_bulk_ph_drift',
] as const;

const L1_UNAVAILABLE_MECHANISMS: readonly UnavailableMechanismId[] = [
  'anode_porous_transport',
  'local_biofilm_ph_gradient',
  'cathode_oh_gradient',
  'dynamic_bulk_ph_drift',
] as const;

const L0_UNAVAILABLE_MECHANISMS: readonly UnavailableMechanismId[] = [
  'l0_electrochemistry_and_biology',
  'anode_porous_transport',
  'local_biofilm_ph_gradient',
  'cathode_oh_gradient',
] as const;

/**
 * Pure scientific limiting-mechanism diagnosis strictly separating:
 * 1. Observed voltage-loss ledger [V] directly from solver output (plus unmodeled mechanisms)
 * 2. Computed bound utilizations (I/I_supply, I/I_lim,O2, R_ext/R_opt)
 * 3. Exact counterfactual -10%-relief marginal power sensitivities via `evaluateCircuit`
 * 4. Inferred primary & secondary limiting regime + quantitative parameter-insensitivity factors
 */
export function diagnoseLimitingMechanism(
  config: SimulationConfig,
  state: SimulationState,
  snapshot: SimulationSnapshot,
  precomputedPolarization?: PolarizationPoint[]
): LimitingMechanismDiagnosis {
  const analysis = analyzePolarizationCurve(state, config, precomputedPolarization);
  const { outputs } = snapshot;
  const isL0 = config.fidelity === 'L0';
  const isL2 = config.fidelity === 'L2';
  const isOpenCircuit =
    outputs.solverStatus === 'open_circuit' || !Number.isFinite(config.externalResistanceOhm);
  const { cathodeAreaM2 } = resolveElectrodeAreas(config);

  const observedLossLedger: ObservedVoltageLossLedger = {
    reversibleVoltageV: outputs.lossBreakdown.reversibleVoltageV,
    availableExternalDropV: outputs.voltageV,
    anodeActivationLossV: outputs.anodeActivationLossV,
    cathodeActivationLossV: outputs.cathodeActivationLossV,
    ohmicLossV: outputs.ohmicLossV,
    concentrationLossV: outputs.concentrationLossV,
    voltageBalanceResidualV: outputs.lossBreakdown.voltageBalanceResidualV,
    unavailableMechanisms: isL0
      ? L0_UNAVAILABLE_MECHANISMS
      : isL2
        ? L2_UNAVAILABLE_MECHANISMS
        : L1_UNAVAILABLE_MECHANISMS,
  };

  const electronSupplyBoundA =
    isL0 || !Number.isFinite(outputs.electronSupplyBoundA) ? null : outputs.electronSupplyBoundA;
  const electronSupplyUtilization = isL0
    ? null
    : electronSupplyBoundA !== null && electronSupplyBoundA > 1e-12
      ? Math.min(1, Math.max(0, outputs.currentA / electronSupplyBoundA))
      : outputs.solverStatus === 'supply_limited'
        ? 1
        : 0;

  const oxygenTransportBoundA = isL0
    ? null
    : outputs.cathodeLimitingCurrentDensityApm2 * Math.max(1e-6, cathodeAreaM2);
  const oxygenTransportUtilization = isL0
    ? null
    : oxygenTransportBoundA !== null && oxygenTransportBoundA > 1e-12
      ? Math.min(1, Math.max(0, outputs.currentA / oxygenTransportBoundA))
      : outputs.solverStatus === 'transport_limited'
        ? 1
        : 0;

  const loadToOptimumRatio =
    !isOpenCircuit && analysis.optimalResistanceOhm !== null && analysis.optimalResistanceOhm > 1e-9
      ? config.externalResistanceOhm / analysis.optimalResistanceOhm
      : null;

  const bounds: ComputedBoundUtilizations = {
    electronSupplyUtilization,
    oxygenTransportUtilization,
    loadToOptimumRatio,
    loadMatchingFraction: analysis.loadMatchingFraction,
    isOpenCircuit,
    currentA: outputs.currentA,
    electronSupplyBoundA,
    oxygenTransportBoundA,
    optimalResistanceOhm: analysis.optimalResistanceOhm,
    externalResistanceOhm: config.externalResistanceOhm,
  };

  const baseP = outputs.powerDensityWpm2;
  const canPerturb = !isOpenCircuit && baseP > 1e-12;
  const pctDelta = (nextP: number): number => ((nextP - baseP) / baseP) * 100;
  const l2ReliefWs = isL2 && canPerturb ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
  const reliefEvalOpts = { includeL2Profile: false, l2Workspace: l2ReliefWs } as const;

  const sensitivities: CounterfactualReliefSensitivities = canPerturb
    ? {
        matchOptimalLoadDeltaPct: Math.max(
          0,
          pctDelta(analysis.peakPowerPoint.powerDensityWpm2)
        ),
        ohmicRelief10PctDeltaPct: pctDelta(
          evaluateCircuit(state, config, { ohmicScale: 0.9 }, reliefEvalOpts).powerDensityWpm2
        ),
        cathodeKineticRelief10PctDeltaPct: isL0
          ? null
          : pctDelta(
              evaluateCircuit(
                state,
                config,
                { cathodeActivationScale: 0.9 },
                reliefEvalOpts
              ).powerDensityWpm2
            ),
        anodeKineticRelief10PctDeltaPct: isL0
          ? null
          : pctDelta(
              evaluateCircuit(
                state,
                config,
                { anodeActivationScale: 0.9 },
                reliefEvalOpts
              ).powerDensityWpm2
            ),
        gdlTransportRelief10PctDeltaPct: isL0
          ? null
          : pctDelta(
              evaluateCircuit(
                state,
                config,
                { o2TransportScale: 1 / 0.9 },
                reliefEvalOpts
              ).powerDensityWpm2
            ),
        bioSupplyRelief10PctDeltaPct: isL0
          ? null
          : pctDelta(
              evaluateCircuit(
                state,
                config,
                { electronSupplyScale: 1 / 0.9 },
                reliefEvalOpts
              ).powerDensityWpm2
            ),
        anodePorousTransportRelief10PctDeltaPct: isL2
          ? pctDelta(
              evaluateCircuit(
                state,
                config,
                { porousTransportScale: 1 / 0.9 },
                reliefEvalOpts
              ).powerDensityWpm2
            )
          : null,
      }
    : {
        matchOptimalLoadDeltaPct: null,
        ohmicRelief10PctDeltaPct: null,
        cathodeKineticRelief10PctDeltaPct: null,
        anodeKineticRelief10PctDeltaPct: null,
        gdlTransportRelief10PctDeltaPct: null,
        bioSupplyRelief10PctDeltaPct: null,
        anodePorousTransportRelief10PctDeltaPct: null,
      };

  const internalCandidates: Array<{
    regime: LimitingRegimeId;
    deltaPct: number;
    lossV: number;
  }> = [
    {
      regime: 'ohmic_limited',
      deltaPct: sensitivities.ohmicRelief10PctDeltaPct ?? 0,
      lossV: outputs.ohmicLossV,
    },
    {
      regime: 'cathode_orr_kinetic_limited',
      deltaPct: sensitivities.cathodeKineticRelief10PctDeltaPct ?? 0,
      lossV: outputs.cathodeActivationLossV,
    },
    {
      regime: 'anode_activation_or_biofilm_limited',
      deltaPct: sensitivities.anodeKineticRelief10PctDeltaPct ?? 0,
      lossV: outputs.anodeActivationLossV,
    },
    {
      regime: 'cathode_o2_transport_limited',
      deltaPct: sensitivities.gdlTransportRelief10PctDeltaPct ?? 0,
      lossV: outputs.concentrationLossV,
    },
  ];
  if (isL2 && outputs.l2Profile) {
    internalCandidates.push({
      regime: 'anode_porous_transport_limited',
      deltaPct: sensitivities.anodePorousTransportRelief10PctDeltaPct ?? 0,
      lossV: outputs.l2Profile.solidOhmicDropV + outputs.l2Profile.poreIonicDropV,
    });
  }
  if (!isL0 && Number.isFinite(sensitivities.bioSupplyRelief10PctDeltaPct)) {
    internalCandidates.push({
      regime: 'bio_or_cod_supply_limited',
      deltaPct: sensitivities.bioSupplyRelief10PctDeltaPct ?? 0,
      lossV: 0,
    });
  }
  internalCandidates.sort((a, b) => {
    if (Math.abs(b.deltaPct - a.deltaPct) > 1e-4) return b.deltaPct - a.deltaPct;
    return b.lossV - a.lossV;
  });

  const nonTransportLosses = internalCandidates
    .filter(
      (c) =>
        c.regime !== 'cathode_o2_transport_limited' && c.regime !== 'bio_or_cod_supply_limited'
    )
    .sort((a, b) => {
      if (Math.abs(b.deltaPct - a.deltaPct) > 0.25) return b.deltaPct - a.deltaPct;
      return b.lossV - a.lossV;
    });

  let primaryMechanism: LimitingRegimeId;
  let secondaryMechanism: LimitingRegimeId | null = null;

  if (isOpenCircuit) {
    primaryMechanism = 'open_circuit';
    secondaryMechanism = null;
  } else if (isL0) {
    if (
      loadToOptimumRatio !== null &&
      loadToOptimumRatio > 2.0 &&
      analysis.loadMatchingFraction < 0.8
    ) {
      primaryMechanism = 'external_load_dominated';
      secondaryMechanism = 'circuit_internal_resistance_limited';
    } else {
      primaryMechanism = 'circuit_internal_resistance_limited';
      secondaryMechanism =
        loadToOptimumRatio !== null &&
        loadToOptimumRatio < 0.5 &&
        analysis.loadMatchingFraction < 0.8
          ? 'external_load_dominated'
          : null;
    }
  } else if (
    outputs.solverStatus === 'supply_limited' ||
    (electronSupplyUtilization !== null &&
      electronSupplyUtilization >= 0.92 &&
      (sensitivities.bioSupplyRelief10PctDeltaPct ?? 0) > (internalCandidates[0]?.deltaPct ?? 0)) ||
    (outputs.solverStatus === 'no_feasible_solution' &&
      (state.codKgPerM3 <= 1e-9 ||
        state.biomassKgPerM3 <= 1e-9 ||
        (electronSupplyBoundA !== null && electronSupplyBoundA <= 1e-12)))
  ) {
    primaryMechanism = 'bio_or_cod_supply_limited';
    if (oxygenTransportUtilization !== null && oxygenTransportUtilization >= 0.85) {
      secondaryMechanism = 'cathode_o2_transport_limited';
    } else if (
      loadToOptimumRatio !== null &&
      loadToOptimumRatio < 0.5 &&
      analysis.loadMatchingFraction < 0.8
    ) {
      secondaryMechanism = 'external_load_dominated';
    } else if (
      nonTransportLosses[0] &&
      (nonTransportLosses[0].deltaPct > 0.25 || nonTransportLosses[0].lossV > 0.01)
    ) {
      secondaryMechanism = nonTransportLosses[0].regime;
    }
  } else if (
    outputs.solverStatus === 'transport_limited' ||
    (oxygenTransportUtilization !== null && oxygenTransportUtilization >= 0.85)
  ) {
    primaryMechanism = 'cathode_o2_transport_limited';
    if (electronSupplyUtilization !== null && electronSupplyUtilization >= 0.85) {
      secondaryMechanism = 'bio_or_cod_supply_limited';
    } else {
      const topOther = internalCandidates.find(
        (c) => c.regime !== 'cathode_o2_transport_limited'
      );
      if (topOther && (topOther.deltaPct > 0.25 || topOther.lossV > 0.02)) {
        secondaryMechanism = topOther.regime;
      }
    }
  } else if (
    loadToOptimumRatio !== null &&
    loadToOptimumRatio > 2.0 &&
    analysis.loadMatchingFraction < 0.8
  ) {
    primaryMechanism = 'external_load_dominated';
    secondaryMechanism = internalCandidates[0]?.regime ?? null;
  } else {
    primaryMechanism = internalCandidates[0]?.regime ?? 'ohmic_limited';
    const second = internalCandidates[1];
    if (second && (second.deltaPct > 0.25 || second.lossV > 0.015)) {
      secondaryMechanism = second.regime;
    } else if (
      loadToOptimumRatio !== null &&
      loadToOptimumRatio > 1.5 &&
      analysis.loadMatchingFraction < 0.9
    ) {
      secondaryMechanism = 'external_load_dominated';
    }
  }

  // Quantitative explanations for why certain parameter changes appear small or zero here
  const insensitivityFactors: InsensitivityFactor[] = [];

  if (isOpenCircuit) {
    insensitivityFactors.push({
      id: 'open_circuit_zero_current',
      metrics: {
        reversibleVoltageMv: outputs.reversibleVoltageV * 1000,
      },
    });
  }

  if (isL0) {
    insensitivityFactors.push({
      id: 'l0_material_biology_independent',
      metrics: {
        internalResistanceOhm: outputs.effectiveInternalResistanceOhm,
        reversibleVoltageMv: outputs.reversibleVoltageV * 1000,
      },
    });
  }

  if (
    !isOpenCircuit &&
    loadToOptimumRatio !== null &&
    loadToOptimumRatio > 1.8 &&
    analysis.loadMatchingFraction < 0.85
  ) {
    insensitivityFactors.push({
      id: 'external_load_tail_dominance',
      metrics: {
        externalResistanceOhm: config.externalResistanceOhm,
        optimalResistanceOhm: analysis.optimalResistanceOhm ?? 0,
        loadToOptimumRatio,
        loadMatchingPct: analysis.loadMatchingFraction * 100,
      },
    });
  }

  if (!isL0 && !isOpenCircuit) {
    if (outputs.solverStatus === 'supply_limited') {
      insensitivityFactors.push({
        id: 'bio_supply_cap_masking_electrodes',
        metrics: {
          currentMa: outputs.currentA * 1000,
          supplyBoundMa: (electronSupplyBoundA ?? 0) * 1000,
          surplusMv: Math.max(0, outputs.lossBreakdown.voltageBalanceResidualV) * 1000,
        },
      });
    } else if (
      electronSupplyUtilization !== null &&
      electronSupplyUtilization < 0.65 &&
      outputs.solverStatus === 'ok'
    ) {
      insensitivityFactors.push({
        id: 'biological_supply_headroom',
        metrics: {
          currentMa: outputs.currentA * 1000,
          supplyBoundMa: (electronSupplyBoundA ?? 0) * 1000,
          supplyUtilizationPct: electronSupplyUtilization * 100,
        },
      });
    }

    if (
      outputs.solverStatus === 'transport_limited' ||
      (oxygenTransportUtilization !== null && oxygenTransportUtilization >= 0.8)
    ) {
      insensitivityFactors.push({
        id: 'cathode_o2_transport_masking',
        metrics: {
          cathodeCurrentDensityApm2: outputs.cathodeCurrentDensityApm2,
          jLimO2Apm2: outputs.cathodeLimitingCurrentDensityApm2,
          o2UtilizationPct: (oxygenTransportUtilization ?? 1) * 100,
        },
      });
    }

    if (
      outputs.cathodeActivationLossV > 0.12 &&
      outputs.cathodeActivationLossV > 2.5 * Math.max(1e-4, outputs.anodeActivationLossV)
    ) {
      insensitivityFactors.push({
        id: 'cathode_kinetics_masking_anode',
        metrics: {
          cathodeActMv: outputs.cathodeActivationLossV * 1000,
          anodeActMv: outputs.anodeActivationLossV * 1000,
          ratio: outputs.cathodeActivationLossV / Math.max(1e-4, outputs.anodeActivationLossV),
        },
      });
    }

    const totalActV = outputs.anodeActivationLossV + outputs.cathodeActivationLossV;
    if (outputs.ohmicLossV > 0.1 && outputs.ohmicLossV > 1.5 * Math.max(1e-4, totalActV)) {
      insensitivityFactors.push({
        id: 'ohmic_dominance_masking_kinetics',
        metrics: {
          ohmicMv: outputs.ohmicLossV * 1000,
          totalActMv: totalActV * 1000,
          totalOhmicOhm: outputs.effectiveInternalResistanceOhm,
        },
      });
    }

    if (
      config.topology === 'air-cathode-mfc' &&
      (electronSupplyUtilization === null || electronSupplyUtilization < 0.75)
    ) {
      insensitivityFactors.push({
        id: 'single_chamber_shared_ph',
        metrics: {
          ph: config.ph,
          bioPhActivityPct: outputs.biologicalPhActivityFactor * 100,
        },
      });
    }
  }

  const evidenceMetrics: LimitingEvidenceMetrics = {
    fixedLoadPowerMWpm2: analysis.fixedLoadPowerDensityMWpm2,
    peakPowerMWpm2: analysis.peakPowerDensityMWpm2,
    optimalResistanceOhm: analysis.optimalResistanceOhm,
    loadMatchingFraction: analysis.loadMatchingFraction,
    loadToOptimumRatio,
    electronSupplyUtilization,
    oxygenTransportUtilization,
    totalOhmicOhm: outputs.effectiveInternalResistanceOhm,
    reversibleVoltageMv: outputs.reversibleVoltageV * 1000,
    terminalVoltageMv: outputs.voltageV * 1000,
  };

  return {
    fidelity: config.fidelity,
    solverStatus: outputs.solverStatus,
    observedLossLedger,
    bounds,
    sensitivities,
    primaryMechanism,
    secondaryMechanism,
    evidenceMetrics,
    insensitivityFactors,
  };
}

function applyMatchedAnodeSelection(
  cfg: SimulationConfig,
  materialId: string,
  customProfile?: CustomAnodeProfileRevision | null
): void {
  cfg.anodeMaterialId = materialId;
  if (isCustomAnodeId(materialId) && customProfile && customProfile.profileId === materialId) {
    cfg.customAnodeProfile = cloneCustomAnodeProfile(customProfile);
  } else if (
    isCustomAnodeId(materialId) &&
    cfg.customAnodeProfile &&
    cfg.customAnodeProfile.profileId === materialId
  ) {
    cfg.customAnodeProfile = cloneCustomAnodeProfile(cfg.customAnodeProfile);
  } else {
    cfg.customAnodeProfile = null;
  }

  const domain = resolveAnodeThicknessDomain(materialId, cfg.customAnodeProfile);
  if (!domain.adjustable) {
    cfg.anodeThicknessM = domain.referenceThicknessM;
    if (domain.fixedState) {
      cfg.anodeThicknessState = domain.fixedState;
    }
  } else if (domain.adjustableRangeM) {
    const [lo, hi] = domain.adjustableRangeM;
    if (cfg.anodeThicknessM < lo || cfg.anodeThicknessM > hi) {
      cfg.anodeThicknessM = Math.min(hi, Math.max(lo, cfg.anodeThicknessM));
    }
  }
}

function applyMatchedCathodeSelection(
  cfg: SimulationConfig,
  materialId: string,
  customCathodeProfile: CustomCathodeProfileRevision | null
): void {
  cfg.cathodeMaterialId = materialId;
  cfg.cathodeAssemblyPresetId = null;
  if (isCustomCathodeId(materialId) && customCathodeProfile?.profileId === materialId) {
    cfg.customCathodeProfile = cloneCustomCathodeProfile(customCathodeProfile);
  } else if (isCustomCathodeId(materialId) && cfg.customCathodeProfile?.profileId === materialId) {
    cfg.customCathodeProfile = cloneCustomCathodeProfile(cfg.customCathodeProfile);
  } else {
    cfg.customCathodeProfile = null;
  }
  const cat = getCathodeMaterial(materialId, cfg.customCathodeProfile);
  cfg.catalystLoadingMgPerCm2 = cat.referenceLoadingMgPerCm2.value;
}

function buildMatchedCompareSide(
  cfg: SimulationConfig,
  kind: MatchedMaterialCompareKind
): MatchedMaterialCompareSide {
  const refState = createDevelopedReferenceState(cfg);
  const snapshot = buildSnapshot(refState, cfg, 'reference');
  const polarization = computePolarizationCurve(refState, cfg);
  const polarizationAnalysis = analyzePolarizationCurve(refState, cfg, polarization);
  const limitingDiagnosis = diagnoseLimitingMechanism(cfg, refState, snapshot, polarization);
  const materialId = kind === 'anode' ? cfg.anodeMaterialId : cfg.cathodeMaterialId;
  const resolvedAnode = kind === 'anode' ? resolveAnodeMaterial(cfg) : null;
  const resolvedCathode = kind === 'cathode' ? resolveCathodeMaterial(cfg) : null;
  const isCustomCathode =
    kind === 'cathode' &&
    isCustomCathodeId(materialId) &&
    cfg.customCathodeProfile?.profileId === materialId;
  const materialName =
    kind === 'anode'
      ? resolvedAnode!.record.name
      : resolvedCathode!.name;

  return {
    materialId,
    materialName,
    ...(kind === 'anode' && resolvedAnode?.isCustom && resolvedAnode.customProfile
      ? {
          isCustom: true,
          customRevisionId: resolvedAnode.customProfile.revisionId,
          ...(resolvedAnode.inheritedParameters.length > 0
            ? {
                inheritedUnknownParameters: resolvedAnode.inheritedParameters.map((p) => p.key),
              }
            : {}),
        }
      : isCustomCathode && cfg.customCathodeProfile
        ? {
            isCustom: true,
            customRevisionId: cfg.customCathodeProfile.revisionId,
          }
        : {}),
    catalystLoadingMgPerCm2: kind === 'cathode' ? cfg.catalystLoadingMgPerCm2 : null,
    config: cloneConfig(cfg),
    snapshot,
    polarization,
    polarizationAnalysis,
    limitingDiagnosis,
  };
}

export interface MatchedCompareCustomOptions {
  readonly baseCustomProfile?: CustomAnodeProfileRevision | null;
  readonly compareCustomProfile?: CustomAnodeProfileRevision | null;
  readonly baseCustomCathodeProfile?: CustomCathodeProfileRevision | null;
  readonly compareCustomCathodeProfile?: CustomCathodeProfileRevision | null;
}

/**
 * Evaluates two anode materials (built-in or custom) OR two cathode catalysts (built-in or custom)
 * under identical active configuration and frozen developed-biofilm reference state, stripping
 * component-scoped researchOverrides for the varied component (#6 P1) so active overrides never
 * silently corrupt material comparisons.
 */
export function computeMatchedMaterialComparison(
  baseConfig: SimulationConfig,
  kind: MatchedMaterialCompareKind,
  compareMaterialId: string,
  baseGeneration = 0,
  baseMaterialId?: string,
  customOptions?: MatchedCompareCustomOptions
): MatchedMaterialCompareResult {
  const resolvedBaseCustom =
    customOptions?.baseCustomProfile !== undefined
      ? customOptions.baseCustomProfile
      : baseConfig.customAnodeProfile ?? null;
  const resolvedCompareCustom =
    customOptions?.compareCustomProfile !== undefined
      ? customOptions.compareCustomProfile
      : baseConfig.customAnodeProfile?.profileId === compareMaterialId
        ? baseConfig.customAnodeProfile
        : null;
  const resolvedBaseCustomCathode =
    customOptions?.baseCustomCathodeProfile !== undefined
      ? customOptions.baseCustomCathodeProfile
      : baseConfig.customCathodeProfile ?? null;
  const resolvedCompareCustomCathode =
    customOptions?.compareCustomCathodeProfile !== undefined
      ? customOptions.compareCustomCathodeProfile
      : baseConfig.customCathodeProfile?.profileId === compareMaterialId
        ? baseConfig.customCathodeProfile
        : null;

  if (kind === 'anode') {
    if (!hasAnodeMaterial(compareMaterialId, resolvedCompareCustom)) {
      throw new Error(`Unknown comparison anodeMaterialId: ${compareMaterialId}`);
    }
    if (baseMaterialId !== undefined && !hasAnodeMaterial(baseMaterialId, resolvedBaseCustom)) {
      throw new Error(`Unknown baseline anodeMaterialId: ${baseMaterialId}`);
    }
  } else {
    if (!hasCathodeMaterial(compareMaterialId, resolvedCompareCustomCathode)) {
      throw new Error(`Unknown comparison cathodeMaterialId: ${compareMaterialId}`);
    }
    if (
      baseMaterialId !== undefined &&
      !hasCathodeMaterial(baseMaterialId, resolvedBaseCustomCathode)
    ) {
      throw new Error(`Unknown baseline cathodeMaterialId: ${baseMaterialId}`);
    }
  }

  // Strip component-scoped overrides for the varied component so active overrides never mask material diffs (#6 P1)
  const { kept: isolatedOverrides, strippedPaths } = stripScopedResearchOverrides(
    baseConfig.researchOverrides,
    kind
  );

  const configA = cloneConfig(baseConfig);
  configA.researchOverrides = isolatedOverrides ? [...isolatedOverrides] : undefined;
  if (baseMaterialId !== undefined) {
    if (kind === 'anode') {
      applyMatchedAnodeSelection(configA, baseMaterialId, resolvedBaseCustom);
    } else if (baseMaterialId !== configA.cathodeMaterialId) {
      applyMatchedCathodeSelection(configA, baseMaterialId, resolvedBaseCustomCathode);
    }
  } else if (kind === 'anode' && resolvedBaseCustom && configA.anodeMaterialId === resolvedBaseCustom.profileId) {
    applyMatchedAnodeSelection(configA, configA.anodeMaterialId, resolvedBaseCustom);
  } else if (
    kind === 'cathode' &&
    resolvedBaseCustomCathode &&
    configA.cathodeMaterialId === resolvedBaseCustomCathode.profileId
  ) {
    configA.customCathodeProfile = cloneCustomCathodeProfile(resolvedBaseCustomCathode);
  }

  const configB = cloneConfig(configA);
  if (kind === 'anode') {
    applyMatchedAnodeSelection(configB, compareMaterialId, resolvedCompareCustom);
  } else if (
    compareMaterialId !== configA.cathodeMaterialId ||
    (resolvedCompareCustomCathode &&
      resolvedCompareCustomCathode.contentHash !== configA.customCathodeProfile?.contentHash)
  ) {
    applyMatchedCathodeSelection(configB, compareMaterialId, resolvedCompareCustomCathode);
  }

  const sideA = buildMatchedCompareSide(configA, kind);
  const sideB = buildMatchedCompareSide(configB, kind);

  const pFixA = sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2;
  const pFixB = sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2;
  const pPeakA = sideA.polarizationAnalysis.peakPowerDensityMWpm2;
  const pPeakB = sideB.polarizationAnalysis.peakPowerDensityMWpm2;
  const rOptA = sideA.polarizationAnalysis.optimalResistanceOhm;
  const rOptB = sideB.polarizationAnalysis.optimalResistanceOhm;

  return {
    kind,
    baseGeneration,
    sideA,
    sideB,
    ...(strippedPaths.length > 0 ? { strippedOverrides: strippedPaths } : {}),
    deltaFixedLoadPowerMWpm2: pFixB - pFixA,
    deltaFixedLoadPowerPct: pFixA > 1e-6 ? ((pFixB - pFixA) / pFixA) * 100 : null,
    deltaPeakPowerMWpm2: pPeakB - pPeakA,
    deltaPeakPowerPct: pPeakA > 1e-6 ? ((pPeakB - pPeakA) / pPeakA) * 100 : null,
    deltaFixedLoadVoltageMv:
      (sideB.snapshot.outputs.voltageV - sideA.snapshot.outputs.voltageV) * 1000,
    deltaOptimalResistanceOhm: rOptA !== null && rOptB !== null ? rOptB - rOptA : null,
  };
}

/**
 * Formats a polarization sweep as CSV with explicit reference electrode columns.
 * In L0 circuit mode, L1-only half-cell electrode potential, activation, and concentration
 * columns emit empty cells (`""`) — strictly temperature-independent and never fabricating
 * placeholder `0` / `E_oc` or Ag/AgCl-shifted values.
 */
export function formatPolarizationCsv(
  polarization: readonly PolarizationPoint[],
  config: SimulationConfig,
  refScale: 'SHE' | 'AgAgCl' = 'SHE'
): string {
  const isL0 = config.fidelity === 'L0';
  const refTag = refScale === 'SHE' ? 'V_vs_SHE' : 'V_vs_AgAgCl_satKCl';
  const toRefPotential = (eSheV: number) =>
    refScale === 'SHE' ? eSheV : sheToAgAgClV(eSheV, config.temperatureK);
  const header = `external_resistance_ohm,current_A,anode_current_density_A_m2,cathode_current_density_A_m2,voltage_V,power_W,power_density_W_m2,anode_operating_potential_${refTag},cathode_operating_potential_${refTag},anode_activation_loss_V,cathode_activation_loss_V,ohmic_loss_V,concentration_loss_V,solver_status\n`;
  const rows = polarization
    .map((p) => {
      const rStr = Number.isFinite(p.externalResistanceOhm)
        ? p.externalResistanceOhm.toFixed(2)
        : 'Infinity';
      const eAnStr = isL0 ? '' : toRefPotential(p.anodeOperatingPotentialSheV).toFixed(5);
      const eCatStr = isL0 ? '' : toRefPotential(p.cathodeOperatingPotentialSheV).toFixed(5);
      const etaAnStr = isL0 ? '' : p.anodeActivationLossV.toExponential(5);
      const etaCatStr = isL0 ? '' : p.cathodeActivationLossV.toExponential(5);
      const etaConcStr = isL0 ? '' : p.concentrationLossV.toExponential(5);
      return `${rStr},${p.currentA.toExponential(5)},${p.anodeCurrentDensityApm2.toExponential(5)},${p.cathodeCurrentDensityApm2.toExponential(5)},${p.voltageV.toExponential(5)},${p.powerW.toExponential(5)},${p.powerDensityWpm2.toExponential(5)},${eAnStr},${eCatStr},${etaAnStr},${etaCatStr},${p.ohmicLossV.toExponential(5)},${etaConcStr},${p.solverStatus}`;
    })
    .join('\n');
  return header + rows;
}
