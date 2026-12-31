import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cloneCustomAnodeProfile,
  type CustomAnodeProfileRevision,
  isCustomAnodeId,
  validateCustomAnodeProfile,
} from '../data/catalogs/customMaterials.ts';
import { DEFAULT_MFC_CONFIG, getPresetForTopology } from '../data/presets.ts';
import {
  migrateSimulationConfig,
  SUPPORTED_CONFIG_SCHEMA_VERSIONS,
  validateUntrustedOverrides,
} from '../simulation/serialization.ts';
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
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  resolveElectrodeAreas,
  snapshotToHistoryPoint,
  validateConfig,
} from '../simulation/engine.ts';
import {
  cloneCustomCathodeProfile,
  cloneCustomMembraneProfile,
  type CustomCathodeProfileRevision,
  type CustomMembraneProfileRevision,
  isCustomCathodeId,
  isCustomMembraneId,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../data/catalogs/customComponents.ts';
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
import {
  buildProtocolManifest,
  type ExperimentProtocolManifest,
} from '../simulation/protocolManifest.ts';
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
  ReferenceStatus,
  WorkerCommand,
  WorkerHealth,
  WorkerMessage,
} from './protocol.ts';

function normalizeIncomingConfig(
  config: SimulationConfig
): { ok: true; config: SimulationConfig } | { ok: false; error: string } {
  if (!config || typeof config !== 'object') {
    return { ok: false, error: 'config must be an object' };
  }
  const rawVer = (config as { schemaVersion?: unknown }).schemaVersion;
  if (
    rawVer !== undefined &&
    (typeof rawVer !== 'string' ||
      (!SUPPORTED_CONFIG_SCHEMA_VERSIONS.has(rawVer) && rawVer !== '0.8.0'))
  ) {
    return { ok: false, error: `unsupported config schemaVersion: ${JSON.stringify(rawVer)}` };
  }
  if (config.researchOverrides !== undefined) {
    const ovCheck = validateUntrustedOverrides(config.researchOverrides, 'researchOverrides');
    if (!ovCheck.valid) {
      return { ok: false, error: ovCheck.errors.join('; ') };
    }
  }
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
    return { ok: true, config: migrateSimulationConfig(cloned, fallback) };
  }
  return { ok: true, config: cloned };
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
    peakStatus:
      fixedLoadPoint.powerDensityWpm2 > 1e-12 && Number.isFinite(cfg.externalResistanceOhm)
        ? 'resolved_interior'
        : 'no_valid_operating_point',
    peakSearchBoundsOhm: [EXTERNAL_LOAD_MIN_OHM, EXTERNAL_LOAD_MAX_OHM],
    ohmicResistanceOhm: outputs.ohmicResistanceOhm,
    apparentInternalResistanceOhm: outputs.apparentInternalResistanceOhm,
    differentialPolarizationResistanceOhm: outputs.differentialPolarizationResistanceOhm,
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
    liveConfigRevision: 0,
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

export function mergeLiveConfigPatch(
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
  // Mirror simulation.worker.ts: keep inline custom anode/cathode/membrane profiles synchronized
  // when switching back to built-in catalog IDs (or clone active custom revisions cleanly).
  if (
    patch.anodeMaterialId !== undefined &&
    !isCustomAnodeId(patch.anodeMaterialId) &&
    patch.customAnodeProfile === undefined
  ) {
    candidate.customAnodeProfile = null;
  } else if (
    candidate.customAnodeProfile &&
    typeof candidate.customAnodeProfile === 'object' &&
    candidate.customAnodeProfile.solverParameters &&
    candidate.customAnodeProfile.characterization
  ) {
    candidate.customAnodeProfile = cloneCustomAnodeProfile(
      candidate.customAnodeProfile as CustomAnodeProfileRevision
    );
  }
  if (
    patch.cathodeMaterialId !== undefined &&
    !isCustomCathodeId(patch.cathodeMaterialId) &&
    patch.customCathodeProfile === undefined
  ) {
    candidate.customCathodeProfile = null;
  } else if (
    candidate.customCathodeProfile &&
    typeof candidate.customCathodeProfile === 'object' &&
    candidate.customCathodeProfile.solverParameters
  ) {
    candidate.customCathodeProfile = cloneCustomCathodeProfile(
      candidate.customCathodeProfile as CustomCathodeProfileRevision
    );
  }
  if (
    patch.membraneMaterialId !== undefined &&
    !isCustomMembraneId(patch.membraneMaterialId) &&
    patch.customMembraneProfile === undefined
  ) {
    candidate.customMembraneProfile = null;
  } else if (
    candidate.customMembraneProfile &&
    typeof candidate.customMembraneProfile === 'object' &&
    candidate.customMembraneProfile.solverParameters
  ) {
    candidate.customMembraneProfile = cloneCustomMembraneProfile(
      candidate.customMembraneProfile as CustomMembraneProfileRevision
    );
  }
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

type ExperimentRecoveryState =
  | {
      phase: 'awaiting_load_ack';
      epoch: number;
      initReqId: number;
      loadReqId: number;
      targetSeekTimeS: number | null;
      referenceReady: boolean;
    }
  | {
      phase: 'awaiting_seek_ack';
      epoch: number;
      loadReqId: number;
      seekReqId: number;
      referenceReady: boolean;
    }
  | {
      phase: 'failed';
      epoch: number;
      message: string;
    };

const WORKER_UNAVAILABLE_MESSAGE =
  'Simulation worker is unavailable after a fatal error. Restart the worker to recover.';

export interface SimulationController {
  /** Authoritative live laboratory config driving Domain A (Reference) */
  liveConfig: SimulationConfig;
  /** Monotonic revision of accepted liveConfig edits */
  liveConfigRevision: number;
  /** Exact config matching the last completed `reference.snapshot` (atomic scene/result pairing) */
  resolvedLiveConfig: SimulationConfig;
  /** Domain A: Live developed-biofilm reference predictions (never affected by experiment clock) */
  reference: ReferenceDomainState;
  /** Explicit lifecycle status of Domain A live reference solve */
  referenceStatus: ReferenceStatus;
  /** Error scoped specifically to Domain A reference solve or fatal worker failure */
  referenceError: string | null;
  /** True ONLY when worker is healthy, reference is ready, not updating, and matches liveConfigRevision */
  canSaveReference: boolean;
  /** Explicit worker health state distinguishing healthy, degraded, and fatal/terminated */
  workerHealth: WorkerHealth;
  /** Terminates any dead/degraded worker and spawns a clean replacement preserving liveConfig & Band 2 state */
  restartWorker: () => void;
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
  expSetDuration: (
    days: ExperimentDurationDays,
    options?: { futureInterventionsPolicy?: 'reject' | 'prune_future_interventions' }
  ) => void;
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
    options?: { days?: number; mode?: 'reference' | 'experiment' },
    onError?: (message: string) => void
  ) => void;
  runMatchedMaterialCompare: (
    options: {
      kind: MatchedMaterialCompareKind;
      compareMaterialId: string;
      baseMaterialId?: string;
      compareCustomAnodeProfile?: CustomAnodeProfileRevision | null;
      compareCustomCathodeProfile?: CustomCathodeProfileRevision | null;
    },
    onResult: (result: MatchedMaterialCompareResult) => void,
    onError?: (message: string) => void
  ) => number;
  runExperimentalCalibration: (
    options: {
      dataset: ObservationDataset;
      baseConfig?: SimulationConfig;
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
  const workerEpochRef = useRef(0);
  const fatalHandledEpochRef = useRef(0);
  const lastFatalErrorRef = useRef<string | null>(null);

  const calibrationWorkerRef = useRef<Worker | null>(null);
  const activeCalibrationReqIdRef = useRef<number | null>(null);

  const liveConfigRef = useRef<SimulationConfig>(cloneConfig(initialConfig));
  const liveConfigRevisionRef = useRef(1);
  const workerAcceptedLiveRevRef = useRef(0);
  const recoveryStateRef = useRef<ExperimentRecoveryState | null>(null);
  const referenceReadyForHealthRef = useRef(false);
  const nextRequestIdRef = useRef(1);
  const latestLiveReqIdRef = useRef(0);
  const inFlightLiveReqIdRef = useRef<number | null>(null);
  const pendingLiveConfigRef = useRef<{
    config: SimulationConfig;
    revision: number;
    requestId: number;
  } | null>(null);
  const liveReqIdsRef = useRef<Set<number>>(new Set());
  const errorReqIdRef = useRef<number | null>(null);
  const latestRefGenRef = useRef(0);
  const latestExpGenRef = useRef(0);

  const quickPairCallbacksRef = useRef<
    Map<
      number,
      {
        onResult: (result: QuickPairComparisonResult) => void;
        onError?: (message: string) => void;
      }
    >
  >(new Map());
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
  const [liveConfigRevision, setLiveConfigRevision] = useState<number>(1);
  const [reference, setReference] = useState<ReferenceDomainState>(() =>
    createInitialReferenceDomain(initialConfig)
  );
  const [referenceStatus, setReferenceStatus] = useState<ReferenceStatus>('updating');
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [workerHealth, setWorkerHealth] = useState<WorkerHealth>('healthy');
  const [experiment, setExperiment] = useState<ExperimentDomainState>(() =>
    createInitialExperimentDomain(initialConfig)
  );
  const experimentRef = useRef<ExperimentDomainState>(experiment);
  const [isLiveUpdating, setIsLiveUpdating] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const handleFatalWorkerError = useCallback(
    (message: string, deadWorker: Worker | null, epoch: number) => {
      if (workerEpochRef.current !== epoch || fatalHandledEpochRef.current === epoch) {
        return;
      }
      fatalHandledEpochRef.current = epoch;
      lastFatalErrorRef.current = message;

      if (deadWorker === null || workerRef.current === deadWorker) {
        workerRef.current = null;
      }
      if (deadWorker) {
        try {
          deadWorker.terminate();
        } catch {
          // ignore terminate errors on already-failed worker
        }
      }

      const pendingQuick = Array.from(quickPairCallbacksRef.current.values());
      const pendingMatched = Array.from(matchedCompareCallbacksRef.current.values());
      quickPairCallbacksRef.current.clear();
      matchedCompareCallbacksRef.current.clear();
      liveReqIdsRef.current.clear();
      inFlightLiveReqIdRef.current = null;
      pendingLiveConfigRef.current = null;
      workerAcceptedLiveRevRef.current = 0;
      recoveryStateRef.current = null;
      referenceReadyForHealthRef.current = false;
      errorReqIdRef.current = nextRequestIdRef.current;

      setWorkerHealth('fatal');
      setIsLiveUpdating(false);
      setReferenceStatus('error');
      setReferenceError(message);
      setError(message);
      setExperiment((prev) => {
        if (!prev.running) return prev;
        const paused: ExperimentDomainState = {
          ...prev,
          running: false,
          runState: prev.snapshot.state.timeS > 0 || prev.events.length > 0 ? 'paused' : 'ready',
        };
        experimentRef.current = paused;
        return paused;
      });

      for (const entry of pendingQuick) {
        entry.onError?.(message);
      }
      for (const entry of pendingMatched) {
        entry.onError?.(message);
      }
    },
    []
  );

  const safePostToWorker = useCallback(
    (command: WorkerCommand, worker: Worker, epoch: number): boolean => {
      if (workerEpochRef.current !== epoch || workerRef.current !== worker) {
        return false;
      }
      try {
        worker.postMessage(command);
        return true;
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? `Simulation worker postMessage failed: ${err.message}`
            : 'Simulation worker postMessage failed';
        handleFatalWorkerError(msg, worker, epoch);
        return false;
      }
    },
    [handleFatalWorkerError]
  );

  const post = useCallback(
    (command: WorkerCommand): number => {
      const worker = workerRef.current;
      if (!worker) {
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        setError(msg);
        return -1;
      }
      const requestId = nextRequestIdRef.current++;
      const ok = safePostToWorker({ ...command, requestId }, worker, workerEpochRef.current);
      return ok ? requestId : -1;
    },
    [safePostToWorker]
  );

  /**
   * Immediately flushes any main-thread coalesced `pendingLiveConfigRef` — or resynchronizes
   * `liveConfigRef.current` if a prior worker-side error left `workerAcceptedLiveRevRef` behind
   * `liveConfigRevisionRef` — strictly BEFORE a live-consuming command (`expReset`,
   * `expApplyIntervention`, `expSetInitialCondition`, `runMatchedMaterialCompare`,
   * `refreshReferenceAnalytics`) so the worker FIFO queue processes the exact latest accepted
   * `liveConfigRevision` before the command.
   */
  const flushPendingLiveConfigNow = useCallback((): boolean => {
    const worker = workerRef.current;
    if (!worker) {
      const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
      setError(msg);
      return false;
    }
    const queued = pendingLiveConfigRef.current;
    if (queued) {
      pendingLiveConfigRef.current = null;
      const reqId = queued.requestId;
      inFlightLiveReqIdRef.current = reqId;
      latestLiveReqIdRef.current = reqId;
      liveReqIdsRef.current.add(reqId);
      setIsLiveUpdating(true);
      setReferenceStatus('updating');
      setReferenceError(null);

      return safePostToWorker(
        {
          type: 'setLiveConfig',
          config: queued.config,
          liveConfigRevision: queued.revision,
          requestId: reqId,
        },
        worker,
        workerEpochRef.current
      );
    }

    // Resync worker if a previous live request errored inside the worker (nothing in flight,
    // nothing queued, yet workerAcceptedLiveRevRef !== liveConfigRevisionRef).
    if (
      inFlightLiveReqIdRef.current === null &&
      workerAcceptedLiveRevRef.current !== liveConfigRevisionRef.current
    ) {
      const reqId = nextRequestIdRef.current++;
      inFlightLiveReqIdRef.current = reqId;
      latestLiveReqIdRef.current = reqId;
      liveReqIdsRef.current.add(reqId);
      setIsLiveUpdating(true);
      setReferenceStatus('updating');
      setReferenceError(null);

      return safePostToWorker(
        {
          type: 'setLiveConfig',
          config: cloneConfig(liveConfigRef.current),
          liveConfigRevision: liveConfigRevisionRef.current,
          requestId: reqId,
        },
        worker,
        workerEpochRef.current
      );
    }

    return true;
  }, [safePostToWorker]);

  const dispatchOrCoalesceLiveConfig = useCallback(
    (validatedConfig: SimulationConfig, revision: number) => {
      const worker = workerRef.current;
      if (!worker) {
        pendingLiveConfigRef.current = null;
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        setIsLiveUpdating(false);
        setReferenceStatus('error');
        setReferenceError(msg);
        setError(msg);
        return;
      }
      if (inFlightLiveReqIdRef.current !== null) {
        // Coalesce rapid slider bursts (latest-wins) so intermediate drags never flood the worker queue.
        // Allocate requestId at enqueue time so a subsequent local validation error cannot be falsely
        // cleared when this earlier queued edit finishes (ROADMAP Audit #3).
        pendingLiveConfigRef.current = {
          config: validatedConfig,
          revision,
          requestId: nextRequestIdRef.current++,
        };
        setIsLiveUpdating(true);
        setReferenceStatus('updating');
        setReferenceError(null);
        return;
      }
      const reqId = nextRequestIdRef.current++;
      inFlightLiveReqIdRef.current = reqId;
      latestLiveReqIdRef.current = reqId;
      liveReqIdsRef.current.add(reqId);
      setIsLiveUpdating(true);
      setReferenceStatus('updating');
      setReferenceError(null);
      safePostToWorker(
        {
          type: 'setLiveConfig',
          config: validatedConfig,
          liveConfigRevision: revision,
          requestId: reqId,
        },
        worker,
        workerEpochRef.current
      );
    },
    [safePostToWorker]
  );

  const attachAndInitWorker = useCallback(
    (
      worker: Worker,
      epoch: number,
      mode: 'initial' | 'restart',
      onPostFailure: (message: string, deadWorker: Worker, ep: number) => void
    ) => {
      const clearErrorIfScoped = (requestId: number) => {
        if (recoveryStateRef.current?.phase === 'failed') {
          return;
        }
        if (
          errorReqIdRef.current !== null &&
          requestId > 0 &&
          requestId >= errorReqIdRef.current
        ) {
          errorReqIdRef.current = null;
          setError(null);
        }
      };

      const postInitOrFlush = (command: WorkerCommand): boolean => {
        if (workerEpochRef.current !== epoch || workerRef.current !== worker) {
          return false;
        }
        try {
          worker.postMessage(command);
          return true;
        } catch (err) {
          const msg =
            err instanceof Error && err.message
              ? `Simulation worker postMessage failed: ${err.message}`
              : 'Simulation worker postMessage failed';
          onPostFailure(msg, worker, epoch);
          return false;
        }
      };

      const flushPendingLiveConfigIfReady = (): boolean => {
        if (inFlightLiveReqIdRef.current !== null) return false;
        const queued = pendingLiveConfigRef.current;
        if (!queued || workerRef.current !== worker || workerEpochRef.current !== epoch) {
          return false;
        }
        pendingLiveConfigRef.current = null;
        const reqId = queued.requestId;
        inFlightLiveReqIdRef.current = reqId;
        latestLiveReqIdRef.current = reqId;
        liveReqIdsRef.current.add(reqId);
        setIsLiveUpdating(true);
        setReferenceStatus('updating');
        setReferenceError(null);
        return safePostToWorker(
          {
            type: 'setLiveConfig',
            config: queued.config,
            liveConfigRevision: queued.revision,
            requestId: reqId,
          },
          worker,
          epoch
        );
      };

      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
        const msg = event.data;

        if (msg.type === 'referenceResult') {
          liveReqIdsRef.current.delete(msg.requestId);
          workerAcceptedLiveRevRef.current = msg.reference.liveConfigRevision;
          if (
            inFlightLiveReqIdRef.current !== null &&
            msg.requestId >= inFlightLiveReqIdRef.current
          ) {
            inFlightLiveReqIdRef.current = null;
          }
          const flushedNewer = flushPendingLiveConfigIfReady();

          if (msg.reference.generation < latestRefGenRef.current) return;
          latestRefGenRef.current = msg.reference.generation;

          const matchesLatestRevision =
            msg.reference.liveConfigRevision === liveConfigRevisionRef.current;

          // Stale-snapshot race guard: never let an intermediate slider reply overwrite newer pending edits
          const isAuthoritativeForLatest =
            matchesLatestRevision &&
            ((msg.requestId === 0 &&
              !flushedNewer &&
              pendingLiveConfigRef.current === null &&
              inFlightLiveReqIdRef.current === null) ||
              (!flushedNewer &&
                pendingLiveConfigRef.current === null &&
                msg.requestId >= latestLiveReqIdRef.current));

          if (isAuthoritativeForLatest) {
            setReference(msg.reference);
            liveConfigRef.current = msg.reference.config;
            setLiveConfigState(msg.reference.config);
            setIsLiveUpdating(false);
            setReferenceStatus('ready');
            setReferenceError(null);
            referenceReadyForHealthRef.current = true;

            const rec = recoveryStateRef.current;
            if (rec && rec.epoch === epoch) {
              if (rec.phase === 'awaiting_load_ack' || rec.phase === 'awaiting_seek_ack') {
                rec.referenceReady = true;
                // Do NOT mark workerHealth = 'healthy' until experiment restore ACK completes (#54)
              } else {
                setWorkerHealth('degraded');
              }
            } else {
              setWorkerHealth('healthy');
              clearErrorIfScoped(msg.requestId);
            }
          }
        } else if (msg.type === 'experimentSnapshot') {
          const rec = recoveryStateRef.current;
          if (rec && rec.epoch === epoch) {
            if (rec.phase === 'failed') {
              // Never overwrite preserved experimentRef after a failed recovery (#54)
              return;
            }
            if (rec.phase === 'awaiting_load_ack') {
              if (msg.requestId !== rec.loadReqId) {
                // Suppress intermediate blank t=0 init snapshot mid-recovery
                return;
              }
              if (rec.targetSeekTimeS !== null) {
                // Stage 2: dispatch expSeek strictly AFTER expLoadProtocolManifest ACK (#54)
                const seekReqId = nextRequestIdRef.current++;
                recoveryStateRef.current = {
                  phase: 'awaiting_seek_ack',
                  epoch,
                  loadReqId: rec.loadReqId,
                  seekReqId,
                  referenceReady: rec.referenceReady,
                };
                safePostToWorker(
                  {
                    type: 'expSeek',
                    targetTimeS: rec.targetSeekTimeS,
                    requestId: seekReqId,
                  },
                  worker,
                  epoch
                );
                // Keep preserved experimentRef intact while awaiting seek ACK
                return;
              }
              // No seek required (t=0 preserved experiment): validated recovery complete
              recoveryStateRef.current = null;
              if (msg.experiment.generation >= latestExpGenRef.current) {
                latestExpGenRef.current = msg.experiment.generation;
                experimentRef.current = msg.experiment;
                setExperiment(msg.experiment);
              }
              if (
                (rec.referenceReady || referenceReadyForHealthRef.current) &&
                inFlightLiveReqIdRef.current === null &&
                pendingLiveConfigRef.current === null
              ) {
                setWorkerHealth('healthy');
              }
              errorReqIdRef.current = null;
              setError(null);
              return;
            }
            if (rec.phase === 'awaiting_seek_ack') {
              if (msg.requestId !== rec.seekReqId) {
                return;
              }
              // Stage 2 seek ACK received: validated recovery complete
              recoveryStateRef.current = null;
              if (msg.experiment.generation >= latestExpGenRef.current) {
                latestExpGenRef.current = msg.experiment.generation;
                experimentRef.current = msg.experiment;
                setExperiment(msg.experiment);
              }
              if (
                (rec.referenceReady || referenceReadyForHealthRef.current) &&
                inFlightLiveReqIdRef.current === null &&
                pendingLiveConfigRef.current === null
              ) {
                setWorkerHealth('healthy');
              }
              errorReqIdRef.current = null;
              setError(null);
              return;
            }
          }

          if (msg.experiment.generation < latestExpGenRef.current) return;
          latestExpGenRef.current = msg.experiment.generation;
          experimentRef.current = msg.experiment;
          setExperiment(msg.experiment);
          clearErrorIfScoped(msg.requestId);
          if (
            recoveryStateRef.current === null &&
            referenceReadyForHealthRef.current &&
            inFlightLiveReqIdRef.current === null &&
            pendingLiveConfigRef.current === null
          ) {
            setWorkerHealth('healthy');
          }
        } else if (msg.type === 'quickPairResult') {
          const entry = quickPairCallbacksRef.current.get(msg.requestId);
          if (entry) {
            quickPairCallbacksRef.current.delete(msg.requestId);
            entry.onResult(msg.result);
          }
        } else if (msg.type === 'matchedMaterialCompareResult') {
          const entry = matchedCompareCallbacksRef.current.get(msg.requestId);
          if (entry) {
            matchedCompareCallbacksRef.current.delete(msg.requestId);
            entry.onResult(msg.result);
          }
        } else if (msg.type === 'calibrationProgress') {
          const calEntry = calibrationCallbacksRef.current.get(msg.requestId);
          calEntry?.onProgress?.(msg.progress);
        } else if (msg.type === 'calibrationResult') {
          const calEntry = calibrationCallbacksRef.current.get(msg.requestId);
          if (calEntry) {
            calibrationCallbacksRef.current.delete(msg.requestId);
            calEntry.onResult(msg.report);
          }
        } else if (msg.type === 'error') {
          const wasLiveReq = liveReqIdsRef.current.has(msg.requestId);
          liveReqIdsRef.current.delete(msg.requestId);

          let recoveryFailureMsg: string | null = null;
          const rec = recoveryStateRef.current;
          if (rec && rec.epoch === epoch) {
            const isRecoveryLoadErr =
              rec.phase === 'awaiting_load_ack' && msg.requestId === rec.loadReqId;
            const isRecoverySeekErr =
              rec.phase === 'awaiting_seek_ack' && msg.requestId === rec.seekReqId;
            const isRecoveryInitErr =
              rec.phase === 'awaiting_load_ack' && msg.requestId === rec.initReqId;
            if (isRecoveryLoadErr || isRecoverySeekErr || isRecoveryInitErr) {
              recoveryFailureMsg = isRecoveryLoadErr
                ? `Experiment recovery failed (expLoadProtocolManifest rejected: ${msg.message}). Preserved experiment data was kept intact.`
                : isRecoverySeekErr
                  ? `Experiment recovery failed (expSeek failed: ${msg.message}). Preserved experiment data was kept intact.`
                  : `Worker recovery initialization failed (${msg.message}). Preserved experiment data was kept intact.`;
              recoveryStateRef.current = {
                phase: 'failed',
                epoch,
                message: recoveryFailureMsg,
              };
              setWorkerHealth('degraded');
            }
          }

          // Gate clearing inFlightLiveReqIdRef strictly on live requests so non-live errors
          // cannot prematurely clear an in-flight live reference solve.
          if (
            wasLiveReq &&
            inFlightLiveReqIdRef.current !== null &&
            msg.requestId >= inFlightLiveReqIdRef.current
          ) {
            inFlightLiveReqIdRef.current = null;
            if (!flushPendingLiveConfigIfReady()) {
              referenceReadyForHealthRef.current = false;
              setIsLiveUpdating(false);
              setReferenceStatus('error');
              setReferenceError(msg.message);
              setWorkerHealth('degraded');
            }
          } else if (wasLiveReq && msg.requestId >= latestLiveReqIdRef.current) {
            referenceReadyForHealthRef.current = false;
            setIsLiveUpdating(false);
            setReferenceStatus('error');
            setReferenceError(msg.message);
            setWorkerHealth('degraded');
          }

          const quickEntry = quickPairCallbacksRef.current.get(msg.requestId);
          if (quickEntry) {
            quickPairCallbacksRef.current.delete(msg.requestId);
            quickEntry.onError?.(msg.message);
          }
          const matchedEntry = matchedCompareCallbacksRef.current.get(msg.requestId);
          if (matchedEntry) {
            matchedCompareCallbacksRef.current.delete(msg.requestId);
            matchedEntry.onError?.(msg.message);
          }
          const calEntry = calibrationCallbacksRef.current.get(msg.requestId);
          if (calEntry) {
            calibrationCallbacksRef.current.delete(msg.requestId);
            calEntry.onError?.(msg.message);
          }
          if (recoveryFailureMsg !== null) {
            errorReqIdRef.current = Number.POSITIVE_INFINITY;
            setError(recoveryFailureMsg);
          } else if (recoveryStateRef.current?.phase !== 'failed') {
            errorReqIdRef.current = msg.requestId > 0 ? msg.requestId : nextRequestIdRef.current;
            setError(msg.message);
          }
        }
      };

      worker.onerror = (ev) => {
        if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
        const message = ev.message || 'Simulation worker error';
        handleFatalWorkerError(message, worker, epoch);
      };

      worker.onmessageerror = () => {
        if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
        handleFatalWorkerError(
          'Simulation worker message deserialization error',
          worker,
          epoch
        );
      };

      const activeExp = experimentRef.current;
      const hasPreservedExperiment =
        mode === 'restart' &&
        (activeExp.snapshot.state.timeS > 0 ||
          activeExp.events.length > 0 ||
          diffExperimentConfig(liveConfigRef.current, activeExp.initialConfig).hasDiff);
      const needsSeek = hasPreservedExperiment && activeExp.snapshot.state.timeS > 1e-6;

      const initReqId = nextRequestIdRef.current++;
      const loadReqId = hasPreservedExperiment ? nextRequestIdRef.current++ : null;

      // Stage recovery explicitly: await `expLoadProtocolManifest` ACK BEFORE sending `expSeek`,
      // and keep `workerHealth !== 'healthy'` until validated restore finishes (#54).
      recoveryStateRef.current =
        hasPreservedExperiment && loadReqId !== null
          ? {
              phase: 'awaiting_load_ack',
              epoch,
              initReqId,
              loadReqId,
              targetSeekTimeS: needsSeek ? activeExp.snapshot.state.timeS : null,
              referenceReady: false,
            }
          : null;
      latestLiveReqIdRef.current = initReqId;
      inFlightLiveReqIdRef.current = initReqId;
      liveReqIdsRef.current.add(initReqId);

      const postedInit = postInitOrFlush({
        type: 'init',
        config: cloneConfig(liveConfigRef.current),
        initialCondition: mode === 'restart' ? activeExp.initialCondition : 'fresh',
        durationDays: mode === 'restart' ? activeExp.durationDays : 30,
        speedMultiplier: mode === 'restart' ? activeExp.speedMultiplier : 43200,
        liveConfigRevision: liveConfigRevisionRef.current,
        requestId: initReqId,
      });

      if (!postedInit) return;

      // On recovery restart, deterministically restore any non-idle or diverged Band 2 run
      // by sending `expLoadProtocolManifest` FIRST; `expSeek` is dispatched ONLY upon ACK!
      if (hasPreservedExperiment && loadReqId !== null) {
        const backupManifest = buildProtocolManifest({
          kind: 'experiment_protocol',
          initialConfig: activeExp.initialConfig,
          finalConfig: activeExp.config,
          initialCondition: activeExp.initialCondition,
          initialState: activeExp.initialState,
          durationDays: activeExp.durationDays,
          interventions: activeExp.events,
          latestSnapshot: activeExp.snapshot,
          stabilization: activeExp.stabilization,
          history: activeExp.history,
        });
        postInitOrFlush({
          type: 'expLoadProtocolManifest',
          manifest: backupManifest,
          replayToEnd: false,
          autoPlay: false,
          requestId: loadReqId,
        });
      }
    },
    [handleFatalWorkerError, safePostToWorker]
  );

  useEffect(() => {
    const quickMap = quickPairCallbacksRef.current;
    const matchedMap = matchedCompareCallbacksRef.current;
    const calMap = calibrationCallbacksRef.current;
    const liveIds = liveReqIdsRef.current;

    const prevWorker = workerRef.current;
    workerRef.current = null;
    workerEpochRef.current += 1;
    const epoch = workerEpochRef.current;
    if (prevWorker) {
      try {
        prevWorker.terminate();
      } catch {
        // ignore
      }
    }

    quickMap.clear();
    matchedMap.clear();
    liveIds.clear();
    latestRefGenRef.current = 0;
    latestExpGenRef.current = 0;
    inFlightLiveReqIdRef.current = null;
    pendingLiveConfigRef.current = null;
    workerAcceptedLiveRevRef.current = 0;
    recoveryStateRef.current = null;
    referenceReadyForHealthRef.current = false;
    errorReqIdRef.current = null;
    lastFatalErrorRef.current = null;
    liveConfigRef.current = cloneConfig(initialConfig);
    liveConfigRevisionRef.current = 1;

    const scheduleEffectFailure = (msg: string, deadWorker: Worker | null, ep: number) => {
      queueMicrotask(() => {
        handleFatalWorkerError(msg, deadWorker, ep);
      });
    };

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `Failed to start simulation worker: ${err.message}`
          : 'Failed to start simulation worker';
      scheduleEffectFailure(msg, null, epoch);
    }

    if (worker) {
      workerRef.current = worker;
      attachAndInitWorker(worker, epoch, 'initial', scheduleEffectFailure);
    }

    return () => {
      workerEpochRef.current += 1;
      quickMap.clear();
      matchedMap.clear();
      calMap.clear();
      liveIds.clear();
      inFlightLiveReqIdRef.current = null;
      pendingLiveConfigRef.current = null;
      if (calibrationWorkerRef.current) {
        try {
          calibrationWorkerRef.current.terminate();
        } catch {
          // ignore
        }
        calibrationWorkerRef.current = null;
      }
      activeCalibrationReqIdRef.current = null;
      if (workerRef.current) {
        try {
          workerRef.current.terminate();
        } catch {
          // ignore
        }
        workerRef.current = null;
      }
    };
  }, [initialConfig, attachAndInitWorker, handleFatalWorkerError]);

  const restartWorker = useCallback(() => {
    const prevWorker = workerRef.current;
    workerRef.current = null;
    workerEpochRef.current += 1;
    const epoch = workerEpochRef.current;
    if (prevWorker) {
      try {
        prevWorker.terminate();
      } catch {
        // ignore terminate errors
      }
    }

    quickPairCallbacksRef.current.clear();
    matchedCompareCallbacksRef.current.clear();
    liveReqIdsRef.current.clear();
    latestRefGenRef.current = 0;
    latestExpGenRef.current = 0;
    inFlightLiveReqIdRef.current = null;
    pendingLiveConfigRef.current = null;
    workerAcceptedLiveRevRef.current = 0;
    recoveryStateRef.current = null;
    referenceReadyForHealthRef.current = false;
    errorReqIdRef.current = null;
    lastFatalErrorRef.current = null;

    let worker: Worker;
    try {
      worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `Failed to start simulation worker: ${err.message}`
          : 'Failed to start simulation worker';
      handleFatalWorkerError(msg, null, epoch);
      return;
    }

    workerRef.current = worker;
    // Stay degraded until init (and any staged Band 2 restore ACK) completes cleanly (#54)
    setWorkerHealth('degraded');
    setIsLiveUpdating(true);
    setReferenceStatus('updating');
    setReferenceError(null);
    setError(null);
    attachAndInitWorker(worker, epoch, 'restart', handleFatalWorkerError);
  }, [attachAndInitWorker, handleFatalWorkerError]);

  const updateLiveConfig = useCallback(
    (patch: Partial<SimulationConfig>) => {
      if (patch.researchOverrides !== undefined) {
        const ovCheck = validateUntrustedOverrides(patch.researchOverrides, 'researchOverrides');
        if (!ovCheck.valid) {
          errorReqIdRef.current = nextRequestIdRef.current++;
          setError(ovCheck.errors.join('; '));
          return;
        }
      }
      if (patch.customAnodeProfile !== undefined && patch.customAnodeProfile !== null) {
        const nextFidelity = patch.fidelity ?? liveConfigRef.current.fidelity;
        const customCheck = validateCustomAnodeProfile(patch.customAnodeProfile, {
          fidelity: nextFidelity,
          verifyContentHash: true,
        });
        if (!customCheck.valid) {
          errorReqIdRef.current = nextRequestIdRef.current++;
          setError(customCheck.errors.join('; '));
          return;
        }
      }
      if (patch.customCathodeProfile !== undefined && patch.customCathodeProfile !== null) {
        const customCatCheck = validateCustomCathodeProfile(patch.customCathodeProfile, {
          verifyContentHash: true,
        });
        if (!customCatCheck.valid) {
          errorReqIdRef.current = nextRequestIdRef.current++;
          setError(customCatCheck.errors.join('; '));
          return;
        }
      }
      if (patch.customMembraneProfile !== undefined && patch.customMembraneProfile !== null) {
        const customMemCheck = validateCustomMembraneProfile(patch.customMembraneProfile, {
          verifyContentHash: true,
        });
        if (!customMemCheck.valid) {
          errorReqIdRef.current = nextRequestIdRef.current++;
          setError(customMemCheck.errors.join('; '));
          return;
        }
      }
      // Pure computation & validation OUTSIDE setState updater (StrictMode-safe; never posts invalid patches!)
      const candidate = mergeLiveConfigPatch(liveConfigRef.current, patch);
      const check = validateConfig(candidate);
      if (!check.valid) {
        errorReqIdRef.current = nextRequestIdRef.current++;
        setError(check.errors.join('; '));
        return;
      }
      if (
        errorReqIdRef.current !== null &&
        workerRef.current !== null &&
        recoveryStateRef.current?.phase !== 'failed'
      ) {
        errorReqIdRef.current = null;
        setError(null);
      }
      const nextRev = liveConfigRevisionRef.current + 1;
      liveConfigRevisionRef.current = nextRev;
      liveConfigRef.current = candidate;
      setLiveConfigRevision(nextRev);
      setLiveConfigState(candidate);
      dispatchOrCoalesceLiveConfig(candidate, nextRev);
    },
    [dispatchOrCoalesceLiveConfig]
  );

  const setLiveConfig = useCallback(
    (newConfig: SimulationConfig) => {
      const normalized = normalizeIncomingConfig(newConfig);
      if (!normalized.ok) {
        errorReqIdRef.current = nextRequestIdRef.current++;
        setError(normalized.error);
        return;
      }
      const check = validateConfig(normalized.config);
      if (!check.valid) {
        errorReqIdRef.current = nextRequestIdRef.current++;
        setError(check.errors.join('; '));
        return;
      }
      if (
        errorReqIdRef.current !== null &&
        workerRef.current !== null &&
        recoveryStateRef.current?.phase !== 'failed'
      ) {
        errorReqIdRef.current = null;
        setError(null);
      }
      const nextRev = liveConfigRevisionRef.current + 1;
      liveConfigRevisionRef.current = nextRev;
      liveConfigRef.current = normalized.config;
      setLiveConfigRevision(nextRev);
      setLiveConfigState(normalized.config);
      dispatchOrCoalesceLiveConfig(normalized.config, nextRev);
    },
    [dispatchOrCoalesceLiveConfig]
  );

  const refreshReferenceAnalytics = useCallback(() => {
    const worker = workerRef.current;
    if (!worker) {
      const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
      setReferenceStatus('error');
      setReferenceError(msg);
      setError(msg);
      return;
    }
    // If a newer coalesced liveConfig is pending OR the worker fell behind after a worker-side
    // error, flush/resync setLiveConfig directly (computes full fresh reference analytics and
    // preserves latestLiveReqIdRef without clobbering pendingLiveConfigRef or deadlocking on mismatch!).
    if (
      pendingLiveConfigRef.current !== null ||
      (inFlightLiveReqIdRef.current === null &&
        workerAcceptedLiveRevRef.current !== liveConfigRevisionRef.current)
    ) {
      flushPendingLiveConfigNow();
      return;
    }
    const reqId = nextRequestIdRef.current++;
    inFlightLiveReqIdRef.current = reqId;
    latestLiveReqIdRef.current = reqId;
    liveReqIdsRef.current.add(reqId);
    setIsLiveUpdating(true);
    setReferenceStatus('updating');
    setReferenceError(null);
    safePostToWorker(
      {
        type: 'refreshReferenceAnalytics',
        expectedLiveConfigRevision: liveConfigRevisionRef.current,
        requestId: reqId,
      },
      worker,
      workerEpochRef.current
    );
  }, [flushPendingLiveConfigNow, safePostToWorker]);

  const ensureExperimentReady = useCallback((): boolean => {
    const rec = recoveryStateRef.current;
    if (!rec) return true;
    if (rec.phase === 'failed') {
      setError(rec.message);
      return false;
    }
    setError(
      'Experiment recovery is still in progress; wait for restore completion before modifying the run.'
    );
    return false;
  }, []);

  const expPlay = useCallback(() => {
    if (!ensureExperimentReady()) return;
    post({ type: 'expPlay' });
  }, [ensureExperimentReady, post]);

  const expPause = useCallback(() => {
    if (!ensureExperimentReady()) return;
    post({ type: 'expPause' });
  }, [ensureExperimentReady, post]);

  const expStep = useCallback(
    (dtSeconds: number) => {
      if (!ensureExperimentReady()) return;
      post({ type: 'expStep', dtSeconds });
    },
    [ensureExperimentReady, post]
  );

  const expSeek = useCallback(
    (targetTimeS: number) => {
      if (!ensureExperimentReady()) return;
      post({ type: 'expSeek', targetTimeS });
    },
    [ensureExperimentReady, post]
  );

  const expSetSpeed = useCallback(
    (multiplier: number) => {
      if (!ensureExperimentReady()) return;
      post({ type: 'expSetSpeed', speedMultiplier: multiplier });
    },
    [ensureExperimentReady, post]
  );

  const expSetInitialCondition = useCallback(
    (condition: InoculumConditionId) => {
      if (!ensureExperimentReady()) return;
      if (!flushPendingLiveConfigNow()) return;
      post({
        type: 'expSetInitialCondition',
        initialCondition: condition,
        expectedLiveConfigRevision: liveConfigRevisionRef.current,
      });
    },
    [ensureExperimentReady, flushPendingLiveConfigNow, post]
  );

  const expSetDuration = useCallback(
    (
      days: ExperimentDurationDays,
      options?: { futureInterventionsPolicy?: 'reject' | 'prune_future_interventions' }
    ) => {
      if (!ensureExperimentReady()) return;
      post({
        type: 'expSetDuration',
        durationDays: days,
        ...(options?.futureInterventionsPolicy !== undefined
          ? { futureInterventionsPolicy: options.futureInterventionsPolicy }
          : {}),
      });
    },
    [ensureExperimentReady, post]
  );

  const expReset = useCallback(
    (options?: {
      syncFromLive?: boolean;
      initialCondition?: InoculumConditionId;
      durationDays?: ExperimentDurationDays;
      speedMultiplier?: number;
      autoPlay?: boolean;
    }) => {
      const rec = recoveryStateRef.current;
      // Block mid-recovery races while staged load/seek ACK is in flight (#54)
      if (rec && rec.phase !== 'failed') {
        ensureExperimentReady();
        return;
      }
      // Explicit user reset intentionally starts a new Band 2 run and exits recovery-failed state
      if (rec?.phase === 'failed') {
        recoveryStateRef.current = null;
        if (errorReqIdRef.current === Number.POSITIVE_INFINITY) {
          errorReqIdRef.current = nextRequestIdRef.current;
        }
      }
      if (options?.syncFromLive) {
        if (!flushPendingLiveConfigNow()) return;
        post({
          type: 'expReset',
          ...options,
          expectedLiveConfigRevision: liveConfigRevisionRef.current,
        });
        return;
      }
      post({ type: 'expReset', ...options });
    },
    [ensureExperimentReady, flushPendingLiveConfigNow, post]
  );

  const expReplayProtocol = useCallback(
    (options?: { autoPlay?: boolean }) => {
      if (!ensureExperimentReady()) return;
      post({ type: 'expReplayProtocol', autoPlay: options?.autoPlay });
    },
    [ensureExperimentReady, post]
  );

  const expLoadProtocolManifest = useCallback(
    (
      manifest: ExperimentProtocolManifest,
      options?: { replayToEnd?: boolean; autoPlay?: boolean }
    ) => {
      const rec = recoveryStateRef.current;
      // Block mid-recovery races while staged load/seek ACK is in flight (#54)
      if (rec && rec.phase !== 'failed') {
        ensureExperimentReady();
        return;
      }
      // Explicit user manifest load intentionally replaces Band 2 and exits recovery-failed state
      if (rec?.phase === 'failed') {
        recoveryStateRef.current = null;
        if (errorReqIdRef.current === Number.POSITIVE_INFINITY) {
          errorReqIdRef.current = nextRequestIdRef.current;
        }
      }
      post({
        type: 'expLoadProtocolManifest',
        manifest,
        replayToEnd: options?.replayToEnd,
        autoPlay: options?.autoPlay,
      });
    },
    [ensureExperimentReady, post]
  );

  const expApplyIntervention = useCallback(
    (label?: string) => {
      if (!ensureExperimentReady()) return;
      if (!flushPendingLiveConfigNow()) return;
      post({
        type: 'expApplyIntervention',
        ...(label ? { label } : {}),
        expectedLiveConfigRevision: liveConfigRevisionRef.current,
      });
    },
    [ensureExperimentReady, flushPendingLiveConfigNow, post]
  );

  const runQuickPairCompare = useCallback(
    (
      onResult: (result: QuickPairComparisonResult) => void,
      options?: { days?: number; mode?: 'reference' | 'experiment' },
      onError?: (message: string) => void
    ) => {
      const worker = workerRef.current;
      if (!worker) {
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        setError(msg);
        onError?.(msg);
        return;
      }
      const reqId = nextRequestIdRef.current++;
      quickPairCallbacksRef.current.set(reqId, { onResult, onError });
      safePostToWorker(
        {
          type: 'runQuickPairCompare',
          days: options?.days,
          mode: options?.mode ?? 'reference',
          requestId: reqId,
        },
        worker,
        workerEpochRef.current
      );
    },
    [safePostToWorker]
  );

  const runMatchedMaterialCompare = useCallback(
    (
      options: {
        kind: MatchedMaterialCompareKind;
        compareMaterialId: string;
        baseMaterialId?: string;
        compareCustomAnodeProfile?: CustomAnodeProfileRevision | null;
        compareCustomCathodeProfile?: CustomCathodeProfileRevision | null;
      },
      onResult: (result: MatchedMaterialCompareResult) => void,
      onError?: (message: string) => void
    ): number => {
      if (!workerRef.current) {
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        setError(msg);
        onError?.(msg);
        return -1;
      }
      if (!flushPendingLiveConfigNow()) {
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        onError?.(msg);
        return -1;
      }
      const worker = workerRef.current;
      if (!worker) {
        const msg = lastFatalErrorRef.current ?? WORKER_UNAVAILABLE_MESSAGE;
        onError?.(msg);
        return -1;
      }
      const reqId = nextRequestIdRef.current++;
      matchedCompareCallbacksRef.current.set(reqId, { onResult, onError });
      const ok = safePostToWorker(
        {
          type: 'runMatchedMaterialCompare',
          kind: options.kind,
          compareMaterialId: options.compareMaterialId,
          baseMaterialId: options.baseMaterialId,
          ...(options.compareCustomAnodeProfile !== undefined
            ? { compareCustomAnodeProfile: options.compareCustomAnodeProfile }
            : {}),
          ...(options.compareCustomCathodeProfile !== undefined
            ? { compareCustomCathodeProfile: options.compareCustomCathodeProfile }
            : {}),
          expectedLiveConfigRevision: liveConfigRevisionRef.current,
          requestId: reqId,
        },
        worker,
        workerEpochRef.current
      );
      return ok ? reqId : -1;
    },
    [flushPendingLiveConfigNow, safePostToWorker]
  );

  const terminateCalibrationWorker = useCallback(() => {
    if (calibrationWorkerRef.current) {
      try {
        calibrationWorkerRef.current.terminate();
      } catch {
        // ignore
      }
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
        baseConfig?: SimulationConfig;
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

      let settled = false;
      const failOnce = (message: string) => {
        if (settled || activeCalibrationReqIdRef.current !== reqId) return;
        settled = true;
        const entry = calibrationCallbacksRef.current.get(reqId);
        calibrationCallbacksRef.current.delete(reqId);
        terminateCalibrationWorker();
        entry?.onError?.(message);
      };

      let calWorker: Worker;
      try {
        calWorker = new Worker(new URL('./compute.worker.ts', import.meta.url), {
          type: 'module',
        });
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? `Failed to start calibration worker: ${err.message}`
            : 'Failed to start calibration worker';
        failOnce(msg);
        return reqId;
      }

      calibrationWorkerRef.current = calWorker;

      calWorker.onmessage = (event: MessageEvent<ComputeWorkerMessage>) => {
        if (
          settled ||
          calibrationWorkerRef.current !== calWorker ||
          activeCalibrationReqIdRef.current !== reqId
        ) {
          return;
        }
        const msg = event.data;
        if (msg.jobId !== reqId) return;
        const entry = calibrationCallbacksRef.current.get(reqId);
        if (!entry) return;

        if (msg.type === 'calibrationProgress') {
          entry.onProgress?.(msg.progress);
        } else if (msg.type === 'calibrationResult') {
          settled = true;
          calibrationCallbacksRef.current.delete(reqId);
          terminateCalibrationWorker();
          entry.onResult(msg.report);
        } else if (msg.type === 'error') {
          failOnce(msg.message);
        } else if (msg.type === 'cancelled') {
          // Unexpected worker-side cancellation of the active job MUST settle caller UI cleanly (#52)
          failOnce('Calibration job was cancelled unexpectedly by the compute worker.');
        }
      };

      calWorker.onerror = (ev) => {
        if (calibrationWorkerRef.current !== calWorker) return;
        failOnce(ev.message || 'Calibration worker error');
      };

      calWorker.onmessageerror = () => {
        if (calibrationWorkerRef.current !== calWorker) return;
        failOnce('Calibration worker message deserialization error');
      };

      const cmd: ComputeWorkerCommand = {
        type: 'runExperimentalCalibration',
        jobId: reqId,
        dataset: options.dataset,
        // Dispatch the exact frozen snapshot baseConfig when supplied (prevents config-drift races, #52)
        baseConfig: cloneConfig(options.baseConfig ?? liveConfigRef.current),
        tier: options.tier,
        splitStrategy: options.splitStrategy,
        autoDropJLimO2: options.autoDropJLimO2,
      };
      try {
        calWorker.postMessage(cmd);
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? `Calibration worker postMessage failed: ${err.message}`
            : 'Calibration worker postMessage failed';
        failOnce(msg);
      }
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

  const resolvedLiveConfig = reference.config;
  const canSaveReference =
    workerHealth === 'healthy' &&
    referenceStatus === 'ready' &&
    !isLiveUpdating &&
    referenceError === null &&
    reference.liveConfigRevision === liveConfigRevision;

  return useMemo(
    () => ({
      liveConfig,
      liveConfigRevision,
      resolvedLiveConfig,
      reference,
      referenceStatus,
      referenceError,
      canSaveReference,
      workerHealth,
      restartWorker,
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
      liveConfigRevision,
      resolvedLiveConfig,
      reference,
      referenceStatus,
      referenceError,
      canSaveReference,
      workerHealth,
      restartWorker,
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
