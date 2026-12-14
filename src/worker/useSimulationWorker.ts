import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_MFC_CONFIG, getPresetForTopology } from '../data/presets.ts';
import { migrateSimulationConfig } from '../simulation/serialization.ts';
import {
  classifyDominantLoss,
  diffExperimentConfig,
  evaluateStabilization,
  runPhysicsSanityChecks,
} from '../simulation/analytics.ts';
import {
  buildSnapshot,
  circuitOutputToPolarizationPoint,
  cloneConfig,
  computeGeometryVolumeM3,
  createDevelopedReferenceState,
  createExperimentInitialState,
  resolveElectrodeAreas,
  snapshotToHistoryPoint,
  validateConfig,
} from '../simulation/engine.ts';
import type {
  CalibrationProgress,
  CalibrationReport,
  CalibrationTier,
} from '../simulation/calibration.ts';
import type { ComputeWorkerCommand, ComputeWorkerMessage } from './compute.worker.ts';
import type {
  ObservationDataset,
  SplitStrategy,
} from '../simulation/experimentalData.ts';
import type { ExperimentProtocolManifest } from '../simulation/protocolManifest.ts';
import type {
  ConfigDiffResult,
  ExperimentDurationDays,
  InoculumConditionId,
  LimitingMechanismDiagnosis,
  LimitingRegimeId,
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  PolarizationAnalysis,
  SimulationConfig,
  SimulationSnapshot,
  UnavailableMechanismId,
} from '../simulation/types.ts';
import type {
  ExperimentDomainState,
  QuickPairComparisonResult,
  ReferenceDomainState,
  WorkerCommand,
  WorkerMessage,
} from './protocol.ts';

function normalizeIncomingConfig(config: SimulationConfig): SimulationConfig {
  const cloned = cloneConfig(config);
  const ver = cloned.schemaVersion as string | undefined;
  if (
    ver === '0.2.0' ||
    ver === '0.3.0' ||
    ver === '0.4.0' ||
    ver === '0.5.0' ||
    ver === '0.6.0' ||
    ver === '0.8.0'
  ) {
    const fallback = getPresetForTopology(
      cloned.topology === 'dual-chamber-hcell' ? 'dual-chamber-hcell' : 'air-cathode-mfc'
    );
    return migrateSimulationConfig(cloned, fallback);
  }
  return cloned;
}

const BOOTSTRAP_UNAVAILABLE_BY_FIDELITY: Readonly<
  Record<SimulationConfig['fidelity'], readonly UnavailableMechanismId[]>
> = {
  L0: [
    'l0_electrochemistry_and_biology',
    'anode_porous_transport',
    'local_biofilm_ph_gradient',
    'cathode_oh_gradient',
  ],
  L1: [
    'anode_porous_transport',
    'local_biofilm_ph_gradient',
    'cathode_oh_gradient',
    'dynamic_bulk_ph_drift',
  ],
  L2: [
    'local_biofilm_ph_gradient',
    'cathode_oh_gradient',
    'dynamic_bulk_ph_drift',
  ],
};

function inferBootstrapPrimaryMechanism(
  cfg: SimulationConfig,
  snapshot: SimulationSnapshot,
  dominant: ReturnType<typeof classifyDominantLoss>
): LimitingRegimeId {
  const { outputs } = snapshot;
  if (outputs.solverStatus === 'open_circuit' || !Number.isFinite(cfg.externalResistanceOhm)) {
    return 'open_circuit';
  }
  if (cfg.fidelity === 'L0') return 'circuit_internal_resistance_limited';
  if (outputs.solverStatus === 'supply_limited') return 'bio_or_cod_supply_limited';
  if (outputs.solverStatus === 'transport_limited') return 'cathode_o2_transport_limited';
  switch (dominant.mechanism) {
    case 'cathode_activation':
      return 'cathode_orr_kinetic_limited';
    case 'anode_activation':
      return 'anode_activation_or_biofilm_limited';
    case 'concentration':
      return 'cathode_o2_transport_limited';
    case 'ohmic':
    default:
      return 'ohmic_limited';
  }
}

/**
 * Lightweight single-point main-thread bootstrap seed (1 `buildSnapshot` solve only — ZERO
 * synchronous polarization sweeps, sensitivity tornados, or counterfactual solves on startup).
 * Immediately upgraded to full worker-computed analytics when `simulation.worker.ts` replies to `init`.
 */
function createInitialReferenceDomain(config: SimulationConfig): ReferenceDomainState {
  const cfg = cloneConfig(config);
  const st = createDevelopedReferenceState(cfg);
  const snapshot = buildSnapshot(st, cfg, 'reference');
  const { outputs } = snapshot;
  const fixedLoadPoint = circuitOutputToPolarizationPoint(cfg.externalResistanceOhm, outputs);
  const isL0 = cfg.fidelity === 'L0';
  const isOpenCircuit =
    outputs.solverStatus === 'open_circuit' || !Number.isFinite(cfg.externalResistanceOhm);
  const fixedPowerMW = fixedLoadPoint.powerDensityWpm2 * 1000;
  const optimalResistanceOhm =
    fixedLoadPoint.powerDensityWpm2 > 1e-12 && Number.isFinite(cfg.externalResistanceOhm)
      ? cfg.externalResistanceOhm
      : null;

  const polarizationAnalysis: PolarizationAnalysis = {
    fixedLoadPoint,
    peakPowerPoint: fixedLoadPoint,
    optimalResistanceOhm,
    fixedLoadPowerDensityMWpm2: fixedPowerMW,
    peakPowerDensityMWpm2: fixedPowerMW,
    loadMatchingFraction: fixedPowerMW > 1e-9 ? 1 : 0,
    cathodeTafel: {
      available: !isL0,
      unavailableReason: isL0 ? 'l0_circuit_model' : null,
      tafelSlopeMvPerDec: isL0 ? null : outputs.cathodeTafelSlopeMvPerDec,
      limitingCurrentDensityApm2: isL0 ? null : outputs.cathodeLimitingCurrentDensityApm2,
      log10LimitingCurrentDensity:
        !isL0 && outputs.cathodeLimitingCurrentDensityApm2 > 1e-12
          ? Math.log10(outputs.cathodeLimitingCurrentDensityApm2)
          : null,
      operatingPoint: null,
      points: [],
      asymptoteLine: null,
    },
  };

  const dominantLoss = classifyDominantLoss(snapshot);
  const { cathodeAreaM2 } = resolveElectrodeAreas(cfg);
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

  const limitingDiagnosis: LimitingMechanismDiagnosis = {
    fidelity: cfg.fidelity,
    solverStatus: outputs.solverStatus,
    observedLossLedger: {
      reversibleVoltageV: outputs.lossBreakdown.reversibleVoltageV,
      availableExternalDropV: outputs.voltageV,
      anodeActivationLossV: outputs.anodeActivationLossV,
      cathodeActivationLossV: outputs.cathodeActivationLossV,
      ohmicLossV: outputs.ohmicLossV,
      concentrationLossV: outputs.concentrationLossV,
      voltageBalanceResidualV: outputs.lossBreakdown.voltageBalanceResidualV,
      unavailableMechanisms: BOOTSTRAP_UNAVAILABLE_BY_FIDELITY[cfg.fidelity],
    },
    bounds: {
      electronSupplyUtilization,
      oxygenTransportUtilization,
      loadToOptimumRatio: null,
      loadMatchingFraction: polarizationAnalysis.loadMatchingFraction,
      isOpenCircuit,
      currentA: outputs.currentA,
      electronSupplyBoundA,
      oxygenTransportBoundA,
      optimalResistanceOhm,
      externalResistanceOhm: cfg.externalResistanceOhm,
    },
    sensitivities: {
      matchOptimalLoadDeltaPct: null,
      ohmicRelief10PctDeltaPct: null,
      cathodeKineticRelief10PctDeltaPct: null,
      anodeKineticRelief10PctDeltaPct: null,
      gdlTransportRelief10PctDeltaPct: null,
      bioSupplyRelief10PctDeltaPct: null,
      anodePorousTransportRelief10PctDeltaPct: null,
    },
    primaryMechanism: inferBootstrapPrimaryMechanism(cfg, snapshot, dominantLoss),
    secondaryMechanism: null,
    evidenceMetrics: {
      fixedLoadPowerMWpm2: fixedPowerMW,
      peakPowerMWpm2: fixedPowerMW,
      optimalResistanceOhm,
      loadMatchingFraction: polarizationAnalysis.loadMatchingFraction,
      loadToOptimumRatio: null,
      electronSupplyUtilization,
      oxygenTransportUtilization,
      totalOhmicOhm: outputs.effectiveInternalResistanceOhm,
      reversibleVoltageMv: outputs.reversibleVoltageV * 1000,
      terminalVoltageMv: outputs.voltageV * 1000,
    },
    insensitivityFactors: [],
  };

  return {
    config: cfg,
    snapshot,
    polarization: [fixedLoadPoint],
    polarizationAnalysis,
    sensitivity: [],
    dominantLoss,
    limitingDiagnosis,
    sanityChecks: runPhysicsSanityChecks(snapshot, cfg),
    generation: 0,
  };
}

function createInitialExperimentDomain(
  config: SimulationConfig,
  initialCondition: InoculumConditionId = 'fresh',
  durationDays: ExperimentDurationDays = 30
): ExperimentDomainState {
  const cfg = cloneConfig(config);
  const st = createExperimentInitialState(cfg, initialCondition);
  const snapshot = buildSnapshot(st, cfg, 'experiment');
  const history = [snapshotToHistoryPoint(snapshot)];
  return {
    config: cfg,
    initialConfig: cloneConfig(cfg),
    initialCondition,
    initialState: { ...st },
    durationDays,
    snapshot,
    history,
    events: [],
    appliedEventCount: 0,
    stabilization: evaluateStabilization(history, cfg),
    sanityChecks: runPhysicsSanityChecks(snapshot, cfg),
    runState: 'ready',
    running: false,
    speedMultiplier: 43200,
    generation: 0,
  };
}

function mergeLiveConfigPatch(
  base: SimulationConfig,
  patch: Partial<SimulationConfig>
): SimulationConfig {
  const mergedGeometry = patch.geometry
    ? { ...base.geometry, ...patch.geometry }
    : { ...base.geometry };
  const candidate: SimulationConfig = {
    ...base,
    ...patch,
    geometry: mergedGeometry,
  };
  if (patch.electrodeAreaM2 !== undefined) {
    if (patch.anodeAreaM2 === undefined) {
      candidate.anodeAreaM2 = patch.electrodeAreaM2;
    }
    if (patch.cathodeAreaM2 === undefined) {
      candidate.cathodeAreaM2 = patch.electrodeAreaM2;
    }
    delete candidate.electrodeAreaM2;
  }
  if (patch.geometry && patch.anodeVolumeM3 === undefined) {
    candidate.anodeVolumeM3 = computeGeometryVolumeM3(mergedGeometry);
  }
  return candidate;
}

export interface SimulationController {
  /** Authoritative live laboratory config driving Domain A (Reference) */
  liveConfig: SimulationConfig;
  /** Domain A: Live developed-biofilm reference predictions (never affected by experiment clock) */
  reference: ReferenceDomainState;
  /** Domain B: Independent optional time-dependent experiment */
  experiment: ExperimentDomainState;
  /** Structural vs operating difference between liveConfig and experiment.config */
  configDiff: ConfigDiffResult;
  /** True while a live Domain A reference solve or coalesced edit is in flight */
  isLiveUpdating: boolean;
  error: string | null;

  // Domain A actions
  updateLiveConfig: (patch: Partial<SimulationConfig>) => void;
  setLiveConfig: (newConfig: SimulationConfig) => void;
  refreshReferenceAnalytics: () => void;

  // Domain B actions
  expPlay: () => void;
  expPause: () => void;
  expStep: (dtSeconds: number) => void;
  expSeek: (targetTimeS: number) => void;
  expSetSpeed: (multiplier: number) => void;
  expSetInitialCondition: (condition: InoculumConditionId) => void;
  expSetDuration: (days: ExperimentDurationDays) => void;
  expReset: (options?: {
    syncFromLive?: boolean;
    initialCondition?: InoculumConditionId;
    durationDays?: ExperimentDurationDays;
    speedMultiplier?: number;
    autoPlay?: boolean;
  }) => void;
  expReplayProtocol: (options?: { autoPlay?: boolean }) => void;
  expLoadProtocolManifest: (
    manifest: ExperimentProtocolManifest,
    options?: { replayToEnd?: boolean; autoPlay?: boolean }
  ) => void;
  expApplyIntervention: (label?: string) => void;

  // Worker utilities
  runQuickPairCompare: (
    onResult: (result: QuickPairComparisonResult) => void,
    options?: { days?: number; mode?: 'reference' | 'experiment' }
  ) => void;
  runMatchedMaterialCompare: (
    options: {
      kind: MatchedMaterialCompareKind;
      compareMaterialId: string;
      baseMaterialId?: string;
    },
    onResult: (result: MatchedMaterialCompareResult) => void,
    onError?: (message: string) => void
  ) => number;
  runExperimentalCalibration: (
    options: {
      dataset: ObservationDataset;
      tier: CalibrationTier;
      splitStrategy: SplitStrategy;
      autoDropJLimO2?: boolean;
    },
    onResult: (report: CalibrationReport) => void,
    onError?: (message: string) => void,
    onProgress?: (progress: CalibrationProgress) => void
  ) => number;
  cancelExperimentalCalibration: (targetRequestId?: number) => void;
}

export function useSimulationWorker(
  initialConfig: SimulationConfig = DEFAULT_MFC_CONFIG
): SimulationController {
  const workerRef = useRef<Worker | null>(null);
  const calibrationWorkerRef = useRef<Worker | null>(null);
  const activeCalibrationReqIdRef = useRef<number | null>(null);
  const liveConfigRef = useRef<SimulationConfig>(cloneConfig(initialConfig));
  const nextRequestIdRef = useRef(1);
  const latestLiveReqIdRef = useRef(0);
  const inFlightLiveReqIdRef = useRef<number | null>(null);
  const pendingLiveConfigRef = useRef<SimulationConfig | null>(null);
  const errorReqIdRef = useRef<number | null>(null);
  const latestRefGenRef = useRef(0);
  const latestExpGenRef = useRef(0);
  const quickPairCallbacksRef = useRef<Map<number, (result: QuickPairComparisonResult) => void>>(
    new Map()
  );
  const matchedCompareCallbacksRef = useRef<
    Map<
      number,
      {
        onResult: (result: MatchedMaterialCompareResult) => void;
        onError?: (message: string) => void;
      }
    >
  >(new Map());
  const calibrationCallbacksRef = useRef<
    Map<
      number,
      {
        onResult: (report: CalibrationReport) => void;
        onError?: (message: string) => void;
        onProgress?: (progress: CalibrationProgress) => void;
      }
    >
  >(new Map());

  const [liveConfig, setLiveConfigState] = useState<SimulationConfig>(() =>
    cloneConfig(initialConfig)
  );
  const [reference, setReference] = useState<ReferenceDomainState>(() =>
    createInitialReferenceDomain(initialConfig)
  );
  const [experiment, setExperiment] = useState<ExperimentDomainState>(() =>
    createInitialExperimentDomain(initialConfig)
  );
  const [isLiveUpdating, setIsLiveUpdating] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const post = useCallback((command: WorkerCommand): number => {
    const requestId = nextRequestIdRef.current++;
    workerRef.current?.postMessage({ ...command, requestId });
    return requestId;
  }, []);

  const dispatchOrCoalesceLiveConfig = useCallback(
    (validatedConfig: SimulationConfig) => {
      if (inFlightLiveReqIdRef.current !== null) {
        // Coalesce rapid slider bursts (latest-wins) so intermediate drags never flood the worker queue
        pendingLiveConfigRef.current = validatedConfig;
        setIsLiveUpdating(true);
        return;
      }
      const reqId = post({ type: 'setLiveConfig', config: validatedConfig });
      inFlightLiveReqIdRef.current = reqId;
      latestLiveReqIdRef.current = reqId;
      setIsLiveUpdating(true);
    },
    [post]
  );

  useEffect(() => {
    const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    latestRefGenRef.current = 0;
    latestExpGenRef.current = 0;
    inFlightLiveReqIdRef.current = null;
    pendingLiveConfigRef.current = null;
    errorReqIdRef.current = null;
    const callbacksMap = quickPairCallbacksRef.current;
    const matchedCallbacksMap = matchedCompareCallbacksRef.current;
    const calCallbacksMap = calibrationCallbacksRef.current;

    const clearErrorIfScoped = (requestId: number) => {
      if (
        errorReqIdRef.current !== null &&
        requestId > 0 &&
        requestId >= errorReqIdRef.current
      ) {
        errorReqIdRef.current = null;
        setError(null);
      }
    };

    const flushPendingLiveConfigIfReady = () => {
      if (inFlightLiveReqIdRef.current !== null) return false;
      const queued = pendingLiveConfigRef.current;
      if (!queued || !workerRef.current) return false;
      pendingLiveConfigRef.current = null;
      const reqId = nextRequestIdRef.current++;
      inFlightLiveReqIdRef.current = reqId;
      latestLiveReqIdRef.current = reqId;
      setIsLiveUpdating(true);
      workerRef.current.postMessage({
        type: 'setLiveConfig',
        config: queued,
        requestId: reqId,
      } satisfies WorkerCommand);
      return true;
    };

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'referenceResult') {
        if (
          inFlightLiveReqIdRef.current !== null &&
          msg.requestId >= inFlightLiveReqIdRef.current
        ) {
          inFlightLiveReqIdRef.current = null;
        }
        const flushedNewer = flushPendingLiveConfigIfReady();

        if (msg.reference.generation < latestRefGenRef.current) return;
        latestRefGenRef.current = msg.reference.generation;

        // Stale-snapshot race guard: never let an intermediate slider reply overwrite newer pending edits
        const isAuthoritativeForLatest =
          (msg.requestId === 0 &&
            !flushedNewer &&
            pendingLiveConfigRef.current === null &&
            inFlightLiveReqIdRef.current === null) ||
          (!flushedNewer &&
            pendingLiveConfigRef.current === null &&
            msg.requestId >= latestLiveReqIdRef.current);

        if (isAuthoritativeForLatest) {
          setReference(msg.reference);
          liveConfigRef.current = msg.reference.config;
          setLiveConfigState(msg.reference.config);
          setIsLiveUpdating(false);
          clearErrorIfScoped(msg.requestId);
        }
      } else if (msg.type === 'experimentSnapshot') {
        if (msg.experiment.generation < latestExpGenRef.current) return;
        latestExpGenRef.current = msg.experiment.generation;
        setExperiment(msg.experiment);
        clearErrorIfScoped(msg.requestId);
      } else if (msg.type === 'quickPairResult') {
        const cb = callbacksMap.get(msg.requestId);
        if (cb) {
          callbacksMap.delete(msg.requestId);
          cb(msg.result);
        }
      } else if (msg.type === 'matchedMaterialCompareResult') {
        const entry = matchedCallbacksMap.get(msg.requestId);
        if (entry) {
          matchedCallbacksMap.delete(msg.requestId);
          entry.onResult(msg.result);
        }
      } else if (msg.type === 'calibrationProgress') {
        const calEntry = calCallbacksMap.get(msg.requestId);
        calEntry?.onProgress?.(msg.progress);
      } else if (msg.type === 'calibrationResult') {
        const calEntry = calCallbacksMap.get(msg.requestId);
        if (calEntry) {
          calCallbacksMap.delete(msg.requestId);
          calEntry.onResult(msg.report);
        }
      } else if (msg.type === 'error') {
        if (
          inFlightLiveReqIdRef.current !== null &&
          msg.requestId >= inFlightLiveReqIdRef.current
        ) {
          inFlightLiveReqIdRef.current = null;
          if (!flushPendingLiveConfigIfReady()) {
            setIsLiveUpdating(false);
          }
        }
        callbacksMap.delete(msg.requestId);
        const matchedEntry = matchedCallbacksMap.get(msg.requestId);
        if (matchedEntry) {
          matchedCallbacksMap.delete(msg.requestId);
          matchedEntry.onError?.(msg.message);
        }
        const calEntry = calCallbacksMap.get(msg.requestId);
        if (calEntry) {
          calCallbacksMap.delete(msg.requestId);
          calEntry.onError?.(msg.message);
        }
        errorReqIdRef.current = msg.requestId > 0 ? msg.requestId : nextRequestIdRef.current;
        setError(msg.message);
      }
    };

    worker.onerror = (ev) => {
      const message = ev.message || 'Simulation worker error';
      const pendingMatched = Array.from(matchedCallbacksMap.values());
      const pendingCal = Array.from(calCallbacksMap.values());
      callbacksMap.clear();
      matchedCallbacksMap.clear();
      calCallbacksMap.clear();
      inFlightLiveReqIdRef.current = null;
      pendingLiveConfigRef.current = null;
      errorReqIdRef.current = nextRequestIdRef.current;
      setIsLiveUpdating(false);
      setError(message);
      for (const entry of pendingMatched) {
        entry.onError?.(message);
      }
      for (const entry of pendingCal) {
        entry.onError?.(message);
      }
    };

    const initReqId = nextRequestIdRef.current++;
    latestLiveReqIdRef.current = initReqId;
    inFlightLiveReqIdRef.current = initReqId;
    worker.postMessage({
      type: 'init',
      config: cloneConfig(initialConfig),
      initialCondition: 'fresh',
      durationDays: 30,
      speedMultiplier: 43200,
      requestId: initReqId,
    } satisfies WorkerCommand);

    return () => {
      callbacksMap.clear();
      matchedCallbacksMap.clear();
      calCallbacksMap.clear();
      inFlightLiveReqIdRef.current = null;
      pendingLiveConfigRef.current = null;
      if (calibrationWorkerRef.current) {
        calibrationWorkerRef.current.terminate();
        calibrationWorkerRef.current = null;
      }
      activeCalibrationReqIdRef.current = null;
      worker.terminate();
      workerRef.current = null;
    };
  }, [initialConfig]);

  const updateLiveConfig = useCallback(
    (patch: Partial<SimulationConfig>) => {
      // Pure computation & validation OUTSIDE setState updater (StrictMode-safe; never posts invalid patches!)
      const candidate = mergeLiveConfigPatch(liveConfigRef.current, patch);
      const check = validateConfig(candidate);
      if (!check.valid) {
        errorReqIdRef.current = nextRequestIdRef.current;
        setError(check.errors.join('; '));
        return;
      }
      if (errorReqIdRef.current !== null) {
        errorReqIdRef.current = null;
        setError(null);
      }
      liveConfigRef.current = candidate;
      setLiveConfigState(candidate);
      dispatchOrCoalesceLiveConfig(candidate);
    },
    [dispatchOrCoalesceLiveConfig]
  );

  const setLiveConfig = useCallback(
    (newConfig: SimulationConfig) => {
      const normalized = normalizeIncomingConfig(newConfig);
      const check = validateConfig(normalized);
      if (!check.valid) {
        errorReqIdRef.current = nextRequestIdRef.current;
        setError(check.errors.join('; '));
        return;
      }
      if (errorReqIdRef.current !== null) {
        errorReqIdRef.current = null;
        setError(null);
      }
      liveConfigRef.current = normalized;
      setLiveConfigState(normalized);
      dispatchOrCoalesceLiveConfig(normalized);
    },
    [dispatchOrCoalesceLiveConfig]
  );

  const refreshReferenceAnalytics = useCallback(() => {
    const reqId = post({ type: 'refreshReferenceAnalytics' });
    inFlightLiveReqIdRef.current = reqId;
    latestLiveReqIdRef.current = reqId;
    setIsLiveUpdating(true);
  }, [post]);

  const expPlay = useCallback(() => {
    post({ type: 'expPlay' });
  }, [post]);

  const expPause = useCallback(() => {
    post({ type: 'expPause' });
  }, [post]);

  const expStep = useCallback(
    (dtSeconds: number) => {
      post({ type: 'expStep', dtSeconds });
    },
    [post]
  );

  const expSeek = useCallback(
    (targetTimeS: number) => {
      post({ type: 'expSeek', targetTimeS });
    },
    [post]
  );

  const expSetSpeed = useCallback(
    (multiplier: number) => {
      post({ type: 'expSetSpeed', speedMultiplier: multiplier });
    },
    [post]
  );

  const expSetInitialCondition = useCallback(
    (condition: InoculumConditionId) => {
      post({ type: 'expSetInitialCondition', initialCondition: condition });
    },
    [post]
  );

  const expSetDuration = useCallback(
    (days: ExperimentDurationDays) => {
      post({ type: 'expSetDuration', durationDays: days });
    },
    [post]
  );

  const expReset = useCallback(
    (options?: {
      syncFromLive?: boolean;
      initialCondition?: InoculumConditionId;
      durationDays?: ExperimentDurationDays;
      speedMultiplier?: number;
      autoPlay?: boolean;
    }) => {
      post({ type: 'expReset', ...options });
    },
    [post]
  );

  const expReplayProtocol = useCallback(
    (options?: { autoPlay?: boolean }) => {
      post({ type: 'expReplayProtocol', autoPlay: options?.autoPlay });
    },
    [post]
  );

  const expLoadProtocolManifest = useCallback(
    (
      manifest: ExperimentProtocolManifest,
      options?: { replayToEnd?: boolean; autoPlay?: boolean }
    ) => {
      post({
        type: 'expLoadProtocolManifest',
        manifest,
        replayToEnd: options?.replayToEnd,
        autoPlay: options?.autoPlay,
      });
    },
    [post]
  );

  const expApplyIntervention = useCallback(
    (label?: string) => {
      post({ type: 'expApplyIntervention', ...(label ? { label } : {}) });
    },
    [post]
  );

  const runQuickPairCompare = useCallback(
    (
      onResult: (result: QuickPairComparisonResult) => void,
      options?: { days?: number; mode?: 'reference' | 'experiment' }
    ) => {
      const reqId = post({
        type: 'runQuickPairCompare',
        days: options?.days,
        mode: options?.mode ?? 'reference',
      });
      quickPairCallbacksRef.current.set(reqId, onResult);
    },
    [post]
  );

  const runMatchedMaterialCompare = useCallback(
    (
      options: {
        kind: MatchedMaterialCompareKind;
        compareMaterialId: string;
        baseMaterialId?: string;
      },
      onResult: (result: MatchedMaterialCompareResult) => void,
      onError?: (message: string) => void
    ): number => {
      const reqId = post({
        type: 'runMatchedMaterialCompare',
        kind: options.kind,
        compareMaterialId: options.compareMaterialId,
        baseMaterialId: options.baseMaterialId,
      });
      matchedCompareCallbacksRef.current.set(reqId, { onResult, onError });
      return reqId;
    },
    [post]
  );

  const terminateCalibrationWorker = useCallback(() => {
    if (calibrationWorkerRef.current) {
      calibrationWorkerRef.current.terminate();
      calibrationWorkerRef.current = null;
    }
    activeCalibrationReqIdRef.current = null;
  }, []);

  /**
   * Executes bounded LM calibration in a dedicated terminable Web Worker (`compute.worker.ts`)
   * so `simulation.worker.ts` (Band 1 sliders and active Band 2 time experiments) NEVER blocks,
   * and `cancelExperimentalCalibration` performs immediate OS-level worker termination (< 1 ms).
   */
  const runExperimentalCalibration = useCallback(
    (
      options: {
        dataset: ObservationDataset;
        tier: CalibrationTier;
        splitStrategy: SplitStrategy;
        autoDropJLimO2?: boolean;
      },
      onResult: (report: CalibrationReport) => void,
      onError?: (message: string) => void,
      onProgress?: (progress: CalibrationProgress) => void
    ): number => {
      terminateCalibrationWorker();
      calibrationCallbacksRef.current.clear();

      const reqId = nextRequestIdRef.current++;
      activeCalibrationReqIdRef.current = reqId;
      calibrationCallbacksRef.current.set(reqId, { onResult, onError, onProgress });

      const calWorker = new Worker(new URL('./compute.worker.ts', import.meta.url), {
        type: 'module',
      });
      calibrationWorkerRef.current = calWorker;

      calWorker.onmessage = (event: MessageEvent<ComputeWorkerMessage>) => {
        const msg = event.data;
        if (msg.jobId !== reqId || activeCalibrationReqIdRef.current !== reqId) return;
        const entry = calibrationCallbacksRef.current.get(reqId);
        if (!entry) return;

        if (msg.type === 'calibrationProgress') {
          entry.onProgress?.(msg.progress);
        } else if (msg.type === 'calibrationResult') {
          calibrationCallbacksRef.current.delete(reqId);
          terminateCalibrationWorker();
          entry.onResult(msg.report);
        } else if (msg.type === 'error') {
          calibrationCallbacksRef.current.delete(reqId);
          terminateCalibrationWorker();
          entry.onError?.(msg.message);
        } else if (msg.type === 'cancelled') {
          calibrationCallbacksRef.current.delete(reqId);
          terminateCalibrationWorker();
        }
      };

      calWorker.onerror = (ev) => {
        if (activeCalibrationReqIdRef.current !== reqId) return;
        const entry = calibrationCallbacksRef.current.get(reqId);
        calibrationCallbacksRef.current.delete(reqId);
        terminateCalibrationWorker();
        entry?.onError?.(ev.message || 'Calibration worker error');
      };

      const cmd: ComputeWorkerCommand = {
        type: 'runExperimentalCalibration',
        jobId: reqId,
        dataset: options.dataset,
        baseConfig: cloneConfig(liveConfigRef.current),
        tier: options.tier,
        splitStrategy: options.splitStrategy,
        autoDropJLimO2: options.autoDropJLimO2,
      };
      calWorker.postMessage(cmd);
      return reqId;
    },
    [terminateCalibrationWorker]
  );

  const cancelExperimentalCalibration = useCallback(
    (targetRequestId?: number) => {
      if (targetRequestId !== undefined) {
        calibrationCallbacksRef.current.delete(targetRequestId);
        if (activeCalibrationReqIdRef.current === targetRequestId) {
          terminateCalibrationWorker();
        }
      } else {
        calibrationCallbacksRef.current.clear();
        terminateCalibrationWorker();
      }
    },
    [terminateCalibrationWorker]
  );

  const configDiff = useMemo(
    () => diffExperimentConfig(liveConfig, experiment.config),
    [liveConfig, experiment.config]
  );

  return useMemo(
    () => ({
      liveConfig,
      reference,
      experiment,
      configDiff,
      isLiveUpdating,
      error,
      updateLiveConfig,
      setLiveConfig,
      refreshReferenceAnalytics,
      expPlay,
      expPause,
      expStep,
      expSeek,
      expSetSpeed,
      expSetInitialCondition,
      expSetDuration,
      expReset,
      expReplayProtocol,
      expLoadProtocolManifest,
      expApplyIntervention,
      runQuickPairCompare,
      runMatchedMaterialCompare,
      runExperimentalCalibration,
      cancelExperimentalCalibration,
    }),
    [
      liveConfig,
      reference,
      experiment,
      configDiff,
      isLiveUpdating,
      error,
      updateLiveConfig,
      setLiveConfig,
      refreshReferenceAnalytics,
      expPlay,
      expPause,
      expStep,
      expSeek,
      expSetSpeed,
      expSetInitialCondition,
      expSetDuration,
      expReset,
      expReplayProtocol,
      expLoadProtocolManifest,
      expApplyIntervention,
      runQuickPairCompare,
      runMatchedMaterialCompare,
      runExperimentalCalibration,
      cancelExperimentalCalibration,
    ]
  );
}
