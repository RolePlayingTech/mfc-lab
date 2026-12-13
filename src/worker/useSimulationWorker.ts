import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_MFC_CONFIG, getPresetForTopology } from '../data/presets.ts';
import { migrateSimulationConfig } from '../simulation/serialization.ts';
import {
  analyzePolarizationCurve,
  classifyDominantLoss,
  computeSensitivityTornado,
  diagnoseLimitingMechanism,
  diffExperimentConfig,
  evaluateStabilization,
  runPhysicsSanityChecks,
} from '../simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeGeometryVolumeM3,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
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
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  SimulationConfig,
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
  if (
    cloned.schemaVersion === '0.2.0' ||
    cloned.schemaVersion === '0.3.0' ||
    cloned.schemaVersion === '0.4.0' ||
    cloned.schemaVersion === '0.5.0' ||
    cloned.schemaVersion === '0.6.0'
  ) {
    const fallback = getPresetForTopology(
      cloned.topology === 'dual-chamber-hcell' ? 'dual-chamber-hcell' : 'air-cathode-mfc'
    );
    return migrateSimulationConfig(cloned, fallback);
  }
  return cloned;
}

function createInitialReferenceDomain(config: SimulationConfig): ReferenceDomainState {
  const cfg = cloneConfig(config);
  const st = createDevelopedReferenceState(cfg);
  const snapshot = buildSnapshot(st, cfg, 'reference');
  const polarization = computePolarizationCurve(st, cfg);
  return {
    config: cfg,
    snapshot,
    polarization,
    polarizationAnalysis: analyzePolarizationCurve(st, cfg, polarization),
    sensitivity: computeSensitivityTornado(st, cfg),
    dominantLoss: classifyDominantLoss(snapshot),
    limitingDiagnosis: diagnoseLimitingMechanism(cfg, st, snapshot, polarization),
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

export interface SimulationController {
  /** Authoritative live laboratory config driving Domain A (Reference) */
  liveConfig: SimulationConfig;
  /** Domain A: Live developed-biofilm reference predictions (never affected by experiment clock) */
  reference: ReferenceDomainState;
  /** Domain B: Independent optional time-dependent experiment */
  experiment: ExperimentDomainState;
  /** Structural vs operating difference between liveConfig and experiment.config */
  configDiff: ConfigDiffResult;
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
  const [error, setError] = useState<string | null>(null);

  const post = useCallback((command: WorkerCommand): number => {
    const requestId = nextRequestIdRef.current++;
    workerRef.current?.postMessage({ ...command, requestId });
    return requestId;
  }, []);

  useEffect(() => {
    const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    latestRefGenRef.current = 0;
    latestExpGenRef.current = 0;
    const callbacksMap = quickPairCallbacksRef.current;
    const matchedCallbacksMap = matchedCompareCallbacksRef.current;
    const calCallbacksMap = calibrationCallbacksRef.current;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'referenceResult') {
        if (msg.reference.generation < latestRefGenRef.current) return;
        latestRefGenRef.current = msg.reference.generation;
        setReference(msg.reference);
        if (msg.requestId === 0 || msg.requestId >= latestLiveReqIdRef.current) {
          liveConfigRef.current = msg.reference.config;
          setLiveConfigState(msg.reference.config);
        }
        if (msg.requestId > 0) setError(null);
      } else if (msg.type === 'experimentSnapshot') {
        if (msg.experiment.generation < latestExpGenRef.current) return;
        latestExpGenRef.current = msg.experiment.generation;
        setExperiment(msg.experiment);
        if (msg.requestId > 0) setError(null);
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
        setError(msg.message);
      }
    };

    worker.onerror = (ev) => {
      setError(ev.message || 'Simulation worker error');
    };

    const initReqId = nextRequestIdRef.current++;
    latestLiveReqIdRef.current = initReqId;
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
      setLiveConfigState((prev) => {
        const mergedGeometry = patch.geometry
          ? { ...prev.geometry, ...patch.geometry }
          : { ...prev.geometry };
        const candidate: SimulationConfig = {
          ...prev,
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
        if (validateConfig(candidate).valid) {
          liveConfigRef.current = candidate;
          return candidate;
        }
        return prev;
      });
      const reqId = post({ type: 'updateLiveConfig', patch });
      latestLiveReqIdRef.current = reqId;
    },
    [post]
  );

  const setLiveConfig = useCallback(
    (newConfig: SimulationConfig) => {
      const normalized = normalizeIncomingConfig(newConfig);
      if (validateConfig(normalized).valid) {
        liveConfigRef.current = normalized;
        setLiveConfigState(normalized);
      }
      const reqId = post({ type: 'setLiveConfig', config: normalized });
      latestLiveReqIdRef.current = reqId;
    },
    [post]
  );

  const refreshReferenceAnalytics = useCallback(() => {
    post({ type: 'refreshReferenceAnalytics' });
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
