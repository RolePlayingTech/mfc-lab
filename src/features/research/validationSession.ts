import type { PublishedLiteratureBenchmark } from '../../data/benchmarks/publishedBenchmarks.ts';
import type { ExperimentParameterOverride } from '../../data/catalogs/provenance.ts';
import {
  buildCalibrationConfigSignature,
  buildCalibrationInputIdentity,
  buildDatasetInputIdentity,
  type CalibrationProgress,
  type CalibrationReport,
  type CalibrationTier,
} from '../../simulation/calibration.ts';
import { cloneConfig } from '../../simulation/engine.ts';
import type {
  CsvColumnMapping,
  ObservationDataset,
  ObservationMetadata,
  ReplicateGroup,
  SplitStrategy,
} from '../../simulation/experimentalData.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import type {
  ComputeWorkerCommand,
  ComputeWorkerMessage,
  ValidationPreviewRequest,
  ValidationPreviewResult,
} from '../../worker/compute.worker.ts';

/**
 * Immutable snapshot of the exact inputs dispatched to a calibration job (Issue #36).
 * Preserves provenance for export and prevents current-session inputs from being paired
 * with a stale report produced under different config, dataset, mapping, split, or tier.
 */
export interface CalibrationSourceSnapshot {
  readonly inputIdentityKey: string;
  readonly configSignature: string;
  readonly datasetIdentityKey: string;
  readonly baseConfig: SimulationConfig;
  readonly dataset: ObservationDataset;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly tier: CalibrationTier;
  readonly dispatchedAt: string;
}

export interface ValidationSessionState {
  selectedSourceId: string;
  rawCsvText: string | null;
  csvMapping: CsvColumnMapping | null;
  csvMetadata: ObservationMetadata | null;
  selectedBenchmark: PublishedLiteratureBenchmark | null;
  tier: CalibrationTier;
  splitStrategy: SplitStrategy;
  residualMode: 'voltage' | 'power';
  includeRawInExport: boolean;
  calibrationReport: CalibrationReport | null;
  calibrationSourceSnapshot: CalibrationSourceSnapshot | null;
  calibrationError: string | null;
  appliedOverridesBackup: readonly ExperimentParameterOverride[] | null;
}

export const INITIAL_VALIDATION_SESSION_STATE: ValidationSessionState = {
  selectedSourceId: '',
  rawCsvText: null,
  csvMapping: null,
  csvMetadata: null,
  selectedBenchmark: null,
  tier: 'tier_1a_whole_cell',
  splitStrategy: 'alternating_loads',
  residualMode: 'voltage',
  includeRawInExport: false,
  calibrationReport: null,
  calibrationSourceSnapshot: null,
  calibrationError: null,
  appliedOverridesBackup: null,
};

// ============================================================================
// Immutable Validation / Benchmark Preview Identity & Controller (Issue #31)
// ============================================================================

export type ValidationPreviewStatus = 'idle' | 'pending' | 'ready' | 'error';
export type ValidationPreviewErrorKind = 'worker_error' | 'cancelled';

export interface ValidationPreviewState {
  readonly status: ValidationPreviewStatus;
  readonly requestedIdentityKey: string | null;
  readonly resultIdentityKey: string | null;
  readonly resultJobId: number | null;
  readonly result: ValidationPreviewResult | null;
  readonly errorKind: ValidationPreviewErrorKind | null;
  readonly errorMessage: string | null;
}

export const INITIAL_VALIDATION_PREVIEW_STATE: ValidationPreviewState = {
  status: 'idle',
  requestedIdentityKey: null,
  resultIdentityKey: null,
  resultJobId: null,
  result: null,
  errorKind: null,
  errorMessage: null,
};

export interface ValidationPreviewIdentityParams {
  readonly config: SimulationConfig;
  readonly isL0: boolean;
  readonly selectedBenchmark: PublishedLiteratureBenchmark | null;
  readonly activeDataset: ObservationDataset | null;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly splitGroups: readonly ReplicateGroup[];
  /** Pass null whenever calibrationReport is stale so mismatched overrides cannot affect preview identity */
  readonly effectiveCalibrationReport: CalibrationReport | null;
}

/**
 * Builds the canonical immutable input identity key binding validation/benchmark preview outputs
 * to exact config/fidelity, dataset/mapping/split, benchmark ID, and active calibration report.
 */
export function buildValidationPreviewIdentityKey(
  params: ValidationPreviewIdentityParams
): string {
  const report = params.effectiveCalibrationReport;
  const reportBinding =
    report && report.ok
      ? {
          key: report.inputIdentityKey ?? report.calibratedConfigSignature ?? report.createdAt,
          overrides: report.recommendedOverrides.map((o) => [o.parameterPath, String(o.overrideValue)]),
        }
      : null;

  return JSON.stringify({
    configSignature: buildCalibrationConfigSignature(params.config),
    isL0: params.isL0,
    benchmarkId: params.selectedBenchmark?.id ?? null,
    datasetKey:
      params.activeDataset && params.activeDataset.accepted
        ? buildDatasetInputIdentity(
            params.activeDataset,
            params.mapping,
            params.splitStrategy,
            params.splitGroups
          )
        : null,
    reportBinding,
  });
}

export interface ValidationPreviewView {
  readonly status: ValidationPreviewStatus;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly isCurrent: boolean;
  readonly liveDatasetEvaluation: ValidationPreviewResult['liveDatasetEvaluation'];
  readonly benchmarkEvaluation: ValidationPreviewResult['benchmarkEvaluation'];
  readonly errorKind: ValidationPreviewErrorKind | null;
  readonly errorMessage: string | null;
}

/**
 * Pure synchronous render-time selector guaranteeing prior preview results can NEVER appear
 * under new benchmark/dataset/config labels, even during the debounce window before effects run.
 */
export function selectValidationPreviewView(
  state: ValidationPreviewState,
  currentIdentityKey: string | null,
  hasPreviewWork: boolean
): ValidationPreviewView {
  if (!hasPreviewWork || currentIdentityKey === null) {
    return {
      status: 'idle',
      isPending: false,
      isError: false,
      isCurrent: false,
      liveDatasetEvaluation: null,
      benchmarkEvaluation: null,
      errorKind: null,
      errorMessage: null,
    };
  }

  if (
    state.status === 'ready' &&
    state.resultIdentityKey === currentIdentityKey &&
    state.result !== null
  ) {
    return {
      status: 'ready',
      isPending: false,
      isError: false,
      isCurrent: true,
      liveDatasetEvaluation: state.result.liveDatasetEvaluation,
      benchmarkEvaluation: state.result.benchmarkEvaluation,
      errorKind: null,
      errorMessage: null,
    };
  }

  if (state.status === 'error' && state.requestedIdentityKey === currentIdentityKey) {
    return {
      status: 'error',
      isPending: false,
      isError: true,
      isCurrent: false,
      liveDatasetEvaluation: null,
      benchmarkEvaluation: null,
      errorKind: state.errorKind,
      errorMessage: state.errorMessage,
    };
  }

  // Synchronous pending state whenever identity changed or worker has not completed matching job
  return {
    status: 'pending',
    isPending: true,
    isError: false,
    isCurrent: false,
    liveDatasetEvaluation: null,
    benchmarkEvaluation: null,
    errorKind: null,
    errorMessage: null,
  };
}

export interface PreviewWorkerLike {
  onmessage: ((event: MessageEvent<ComputeWorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage: (cmd: ComputeWorkerCommand) => void;
  terminate: () => void;
}

export interface ValidationPreviewControllerOptions {
  readonly createWorker: () => PreviewWorkerLike;
  readonly onStateChange: (state: ValidationPreviewState) => void;
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface ValidationPreviewController {
  readonly schedule: (
    identityKey: string,
    request: ValidationPreviewRequest,
    debounceMs: number
  ) => void;
  readonly retry: (identityKey: string, request: ValidationPreviewRequest) => void;
  readonly clear: () => void;
  readonly dispose: () => void;
  readonly getState: () => ValidationPreviewState;
}

/**
 * Deterministic, injectable off-thread validation preview controller (Issue #31):
 * - Marks pending synchronously and clears stale results on input identity changes.
 * - Matches replies strictly by latest `(jobId, identityKey)` and drops superseded jobs.
 * - Handles worker constructor throws, postMessage throws, worker error events, and
 *   unexpected latest-job cancellations with an actionable error state + retry.
 */
export function createValidationPreviewController(
  options: ValidationPreviewControllerOptions
): ValidationPreviewController {
  const setTimerFn = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimerFn = options.clearTimer ?? ((h) => globalThis.clearTimeout(h));

  let state: ValidationPreviewState = INITIAL_VALIDATION_PREVIEW_STATE;
  let worker: PreviewWorkerLike | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let activeJobId = 0;
  let activeIdentityKey: string | null = null;
  let disposed = false;

  const emit = (next: ValidationPreviewState): void => {
    state = next;
    if (!disposed) {
      options.onStateChange(next);
    }
  };

  const cancelPendingTimer = (): void => {
    if (pendingTimer !== null) {
      clearTimerFn(pendingTimer);
      pendingTimer = null;
    }
  };

  const terminateWorker = (): void => {
    if (worker) {
      try {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      } catch {
        // Ignore termination failures on already-closed workers
      }
      worker = null;
    }
  };

  const failLatest = (
    jobId: number,
    identityKey: string,
    errorKind: ValidationPreviewErrorKind,
    message: string
  ): void => {
    if (disposed || jobId !== activeJobId || identityKey !== activeIdentityKey) return;
    emit({
      status: 'error',
      requestedIdentityKey: identityKey,
      resultIdentityKey: null,
      resultJobId: null,
      result: null,
      errorKind,
      errorMessage: message,
    });
  };

  const ensureWorker = (): PreviewWorkerLike => {
    if (worker) return worker;
    const created = options.createWorker();
    created.onmessage = (event: MessageEvent<ComputeWorkerMessage>) => {
      if (disposed) return;
      const msg = event.data;
      if (msg.jobId !== activeJobId || activeIdentityKey === null) return;
      const matchedIdentity = activeIdentityKey;
      if (msg.type === 'validationPreviewResult') {
        emit({
          status: 'ready',
          requestedIdentityKey: matchedIdentity,
          resultIdentityKey: matchedIdentity,
          resultJobId: msg.jobId,
          result: msg.result,
          errorKind: null,
          errorMessage: null,
        });
      } else if (msg.type === 'error') {
        failLatest(msg.jobId, matchedIdentity, 'worker_error', msg.message || 'Preview failed');
      } else if (msg.type === 'cancelled') {
        failLatest(msg.jobId, matchedIdentity, 'cancelled', 'Preview job cancelled');
      }
    };
    created.onerror = (errEvent) => {
      const errMsg =
        errEvent && typeof errEvent === 'object' && 'message' in errEvent && errEvent.message
          ? String(errEvent.message)
          : 'Validation preview worker crashed';
      const failedJobId = activeJobId;
      const failedIdentity = activeIdentityKey;
      terminateWorker();
      if (failedIdentity !== null && failedJobId > 0) {
        failLatest(failedJobId, failedIdentity, 'worker_error', errMsg);
      }
    };
    worker = created;
    return created;
  };

  const dispatchNow = (
    jobId: number,
    identityKey: string,
    request: ValidationPreviewRequest
  ): void => {
    if (disposed || jobId !== activeJobId || identityKey !== activeIdentityKey) return;
    try {
      const w = ensureWorker();
      w.postMessage({
        type: 'evaluateValidationPreview',
        jobId,
        request,
      } satisfies ComputeWorkerCommand);
    } catch (err) {
      terminateWorker();
      const message = err instanceof Error ? err.message : String(err);
      failLatest(jobId, identityKey, 'worker_error', message || 'Failed to dispatch preview job');
    }
  };

  const cancelCurrentInWorker = (prevJobId: number): void => {
    if (worker && prevJobId > 0) {
      try {
        worker.postMessage({
          type: 'cancelJob',
          jobId: prevJobId,
        } satisfies ComputeWorkerCommand);
      } catch {
        terminateWorker();
      }
    }
  };

  const schedule = (
    identityKey: string,
    request: ValidationPreviewRequest,
    debounceMs: number
  ): void => {
    if (disposed) return;
    // Skip redundant cancel/re-dispatch when effective preview identity is unchanged
    // (e.g., dragging live R_ext slider which does not alter polarization/benchmark preview).
    if (
      identityKey === activeIdentityKey &&
      (state.status === 'pending' || state.status === 'ready')
    ) {
      return;
    }
    cancelPendingTimer();
    const prevJobId = activeJobId;
    const nextJobId = prevJobId + 1;
    activeJobId = nextJobId;
    activeIdentityKey = identityKey;

    if (prevJobId > 0) {
      cancelCurrentInWorker(prevJobId);
    }

    // Mark pending synchronously and drop any mismatched result immediately
    emit({
      status: 'pending',
      requestedIdentityKey: identityKey,
      resultIdentityKey: null,
      resultJobId: null,
      result: null,
      errorKind: null,
      errorMessage: null,
    });

    if (debounceMs <= 0) {
      dispatchNow(nextJobId, identityKey, request);
      return;
    }

    pendingTimer = setTimerFn(() => {
      pendingTimer = null;
      dispatchNow(nextJobId, identityKey, request);
    }, debounceMs);
  };

  const retry = (identityKey: string, request: ValidationPreviewRequest): void => {
    if (disposed) return;
    terminateWorker();
    activeIdentityKey = null;
    schedule(identityKey, request, 0);
  };

  const clear = (): void => {
    if (disposed) return;
    cancelPendingTimer();
    const prevJobId = activeJobId;
    activeJobId = prevJobId + 1;
    activeIdentityKey = null;
    if (prevJobId > 0) {
      cancelCurrentInWorker(prevJobId);
    }
    emit(INITIAL_VALIDATION_PREVIEW_STATE);
  };

  const dispose = (): void => {
    disposed = true;
    cancelPendingTimer();
    activeJobId += 1;
    activeIdentityKey = null;
    terminateWorker();
  };

  return {
    schedule,
    retry,
    clear,
    dispose,
    getState: () => state,
  };
}

// ============================================================================
// Scoped Calibration Job Coordinator (Issue #36)
// ============================================================================

export type RunCalibrationFn = (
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

export type CancelCalibrationFn = (targetRequestId?: number) => void;

export interface CalibrationDispatchParams {
  readonly config: SimulationConfig;
  readonly dataset: ObservationDataset;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly splitGroups: readonly ReplicateGroup[];
  readonly tier: CalibrationTier;
  readonly autoDropJLimO2?: boolean;
}

export interface CalibrationJobCoordinatorCallbacks {
  readonly onComplete: (report: CalibrationReport, snapshot: CalibrationSourceSnapshot) => void;
  readonly onError: (message: string) => void;
  readonly onProgress: (progress: CalibrationProgress) => void;
  readonly onInvalidated?: () => void;
}

export interface CalibrationJobCoordinator {
  readonly dispatch: (
    params: CalibrationDispatchParams,
    callbacks: CalibrationJobCoordinatorCallbacks
  ) => CalibrationSourceSnapshot;
  readonly invalidateIfInputChanged: (currentInputIdentityKey: string | null) => boolean;
  readonly cancelActive: () => boolean;
  readonly isActive: () => boolean;
  readonly getActiveSnapshot: () => CalibrationSourceSnapshot | null;
}

/**
 * Binds every calibration dispatch to an immutable source snapshot + monotonic generation
 * counter so any edit to config, dataset, mapping, metadata, split, or tier cancels the
 * in-flight worker job immediately and drops superseded late replies (Issue #36).
 */
export function createCalibrationJobCoordinator(
  runFn: RunCalibrationFn,
  cancelFn: CancelCalibrationFn
): CalibrationJobCoordinator {
  let generation = 0;
  let activeReqId: number | null = null;
  let activeSnapshot: CalibrationSourceSnapshot | null = null;
  let activeOnInvalidated: (() => void) | undefined;

  const cancelActive = (): boolean => {
    const hadActive = activeReqId !== null;
    generation += 1;
    if (activeReqId !== null) {
      const toCancel = activeReqId;
      activeReqId = null;
      activeSnapshot = null;
      const notify = activeOnInvalidated;
      activeOnInvalidated = undefined;
      cancelFn(toCancel);
      notify?.();
    } else {
      activeSnapshot = null;
      activeOnInvalidated = undefined;
    }
    return hadActive;
  };

  const dispatch = (
    params: CalibrationDispatchParams,
    callbacks: CalibrationJobCoordinatorCallbacks
  ): CalibrationSourceSnapshot => {
    cancelActive();
    const dispatchGen = ++generation;
    const configSignature = buildCalibrationConfigSignature(params.config);
    const datasetIdentityKey = buildDatasetInputIdentity(
      params.dataset,
      params.mapping,
      params.splitStrategy,
      params.splitGroups
    );
    const inputIdentityKey = buildCalibrationInputIdentity({
      config: params.config,
      dataset: params.dataset,
      mapping: params.mapping,
      splitStrategy: params.splitStrategy,
      splitGroups: params.splitGroups,
      tier: params.tier,
      autoDropJLimO2: params.autoDropJLimO2 ?? true,
    });

    const snapshot: CalibrationSourceSnapshot = Object.freeze({
      inputIdentityKey,
      configSignature,
      datasetIdentityKey,
      baseConfig: cloneConfig(params.config),
      dataset: params.dataset,
      mapping: params.mapping
        ? Object.freeze({
            ...params.mapping,
            ...(params.mapping.ambiguousUnitColumns
              ? { ambiguousUnitColumns: Object.freeze([...params.mapping.ambiguousUnitColumns]) }
              : {}),
          })
        : null,
      splitStrategy: params.splitStrategy,
      tier: params.tier,
      dispatchedAt: new Date().toISOString(),
    });

    activeSnapshot = snapshot;
    activeOnInvalidated = callbacks.onInvalidated;
    let settled = false;

    try {
      const reqId = runFn(
        {
          dataset: params.dataset,
          tier: params.tier,
          splitStrategy: params.splitStrategy,
          autoDropJLimO2: params.autoDropJLimO2 ?? true,
        },
        (report) => {
          if (generation !== dispatchGen || (activeReqId !== null && activeReqId !== reqId)) return;
          settled = true;
          // Reject mismatched late replies whose provenance disagrees with dispatched snapshot
          if (
            report.ok &&
            report.inputIdentityKey &&
            report.inputIdentityKey !== snapshot.inputIdentityKey
          ) {
            activeReqId = null;
            activeSnapshot = null;
            activeOnInvalidated = undefined;
            return;
          }
          activeReqId = null;
          activeSnapshot = null;
          activeOnInvalidated = undefined;
          callbacks.onComplete(report, snapshot);
        },
        (errMsg) => {
          if (generation !== dispatchGen || (activeReqId !== null && activeReqId !== reqId)) return;
          settled = true;
          activeReqId = null;
          activeSnapshot = null;
          activeOnInvalidated = undefined;
          callbacks.onError(errMsg);
        },
        (prog) => {
          if (generation !== dispatchGen || (activeReqId !== null && activeReqId !== reqId)) return;
          callbacks.onProgress(prog);
        }
      );

      // Only set activeReqId if synchronous completion did not already settle or invalidate
      if (!settled && generation === dispatchGen && activeSnapshot === snapshot) {
        activeReqId = reqId;
      }
    } catch (err) {
      activeReqId = null;
      activeSnapshot = null;
      activeOnInvalidated = undefined;
      callbacks.onError(err instanceof Error ? err.message : String(err));
    }

    return snapshot;
  };

  const invalidateIfInputChanged = (currentInputIdentityKey: string | null): boolean => {
    if (activeReqId === null || activeSnapshot === null) return false;
    if (activeSnapshot.inputIdentityKey === currentInputIdentityKey) return false;
    return cancelActive();
  };

  return {
    dispatch,
    invalidateIfInputChanged,
    cancelActive,
    isActive: () => activeReqId !== null,
    getActiveSnapshot: () => activeSnapshot,
  };
}
