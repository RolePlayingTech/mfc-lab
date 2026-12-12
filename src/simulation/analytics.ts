import { getMicrobe } from '../data/catalogs/microbes.ts';
import { evaluateCircuit } from './engine.ts';
import type {
  ConfigDiffField,
  ConfigDiffResult,
  DominantLossSummary,
  HistoryPoint,
  PhysicsCheckItem,
  SavedRun,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
  StabilizationAssessment,
  StabilizationCriteria,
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
  const baseOut = evaluateCircuit(state, config);
  const baseMW = baseOut.powerDensityWpm2 * 1000;

  const evalPowerMW = (
    cfgPatch: Partial<SimulationConfig>,
    statePatch?: Partial<SimulationState>
  ): number => {
    const nextCfg: SimulationConfig = { ...config, ...cfgPatch };
    const nextState: SimulationState = statePatch ? { ...state, ...statePatch } : state;
    return evaluateCircuit(nextState, nextCfg).powerDensityWpm2 * 1000;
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
        ? evalPowerMW({ externalResistanceOhm: Math.max(10, config.externalResistanceOhm * 0.65) })
        : baseMW,
      highPower: Number.isFinite(config.externalResistanceOhm)
        ? evalPowerMW({ externalResistanceOhm: config.externalResistanceOhm * 1.35 })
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
      lowPower: evalPowerMW({ electrodeSpacingM: Math.max(0.005, config.electrodeSpacingM * 0.7) }),
      highPower: evalPowerMW({ electrodeSpacingM: config.electrodeSpacingM * 1.3 }),
    },
    {
      parameterId: 'anodeAreaM2',
      lowLabel: '-25%',
      highLabel: '+25%',
      lowPower: evalPowerMW({ anodeAreaM2: Math.max(0.0002, config.anodeAreaM2 * 0.75) }),
      highPower: evalPowerMW({ anodeAreaM2: config.anodeAreaM2 * 1.25 }),
    },
    {
      parameterId: 'cathodeAreaM2',
      lowLabel: '-25%',
      highLabel: '+25%',
      lowPower: evalPowerMW({ cathodeAreaM2: Math.max(0.0002, config.cathodeAreaM2 * 0.75) }),
      highPower: evalPowerMW({ cathodeAreaM2: config.cathodeAreaM2 * 1.25 }),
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

  const checks: PhysicsCheckItem[] = [
    {
      id: 'power_identity',
      passed: pError <= 1e-12,
      detail: `|P - V·I| = ${pError.toExponential(1)} W`,
    },
    {
      id: 'ce_bound',
      passed: ceValue >= 0 && ceValue <= 1 + 1e-9,
      detail: `${isReference ? 'CE_inst' : 'CE'} = ${(ceValue * 100).toFixed(1)}% ≤ 100%`,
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
  if (config.fidelity === 'L1') {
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
    config.fidelity === 'L1' &&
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
  'gdlId',
  'anodeVolumeM3',
  'anodeAreaM2',
  'cathodeAreaM2',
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
