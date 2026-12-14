import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ControlledMatrixRequest,
  ControlledMatrixResult,
  Sweep1DRequest,
  Sweep1DResult,
  Sweep2DRequest,
  Sweep2DResult,
  SweepAxisId,
  SweepParameterId,
  SyncDualCompareRequest,
  SyncDualCompareResult,
} from '../simulation/sweeps.ts';
import type {
  UncertaintyAnalysisRequest,
  UncertaintyAnalysisResult,
} from '../simulation/uncertainty.ts';
import type {
  ComputeJobKind,
  ComputeWorkerCommand,
  ComputeWorkerMessage,
} from './compute.worker.ts';

export interface ComputeProgressState {
  readonly jobId: number;
  readonly kind: ComputeJobKind;
  readonly completed: number;
  readonly total: number;
}

type ResultMap = {
  sweep1d: Sweep1DResult<SweepAxisId>;
  sweep2d: Sweep2DResult<SweepAxisId, SweepAxisId>;
  batchMatrix: ControlledMatrixResult;
  uncertainty: UncertaintyAnalysisResult;
  syncDual: SyncDualCompareResult;
};

interface PendingCallbacks {
  readonly kind: ComputeJobKind;
  readonly onResult: (result: ResultMap[ComputeJobKind]) => void;
  readonly onError?: (message: string) => void;
  readonly onCancel?: () => void;
}

export interface ComputeWorkerController {
  readonly busy: boolean;
  readonly progress: ComputeProgressState | null;
  readonly error: string | null;
  readonly runSweep1D: <P extends SweepAxisId = SweepParameterId>(
    request: Sweep1DRequest<P>,
    onResult: (result: Sweep1DResult<P>) => void,
    onError?: (message: string) => void
  ) => number;
  readonly runSweep2D: <
    PX extends SweepAxisId = SweepParameterId,
    PY extends SweepAxisId = SweepParameterId,
  >(
    request: Sweep2DRequest<PX, PY>,
    onResult: (result: Sweep2DResult<PX, PY>) => void,
    onError?: (message: string) => void
  ) => number;
  readonly runControlledBatchMatrix: (
    request: ControlledMatrixRequest,
    onResult: (result: ControlledMatrixResult) => void,
    onError?: (message: string) => void
  ) => number;
  readonly runUncertainty: (
    request: UncertaintyAnalysisRequest,
    onResult: (result: UncertaintyAnalysisResult) => void,
    onError?: (message: string) => void
  ) => number;
  readonly runSyncDualCompare: (
    request: SyncDualCompareRequest,
    onResult: (result: SyncDualCompareResult) => void,
    onError?: (message: string) => void
  ) => number;
  readonly cancelJob: (jobId?: number) => void;
}

/**
 * Manages the dedicated chunked cancellable Compute Worker (`compute.worker.ts`)
 * so heavy 1D/2D sweeps, controlled batch matrices, and LHS uncertainty NEVER block
 * live Band 1 sliders or Band 2 time stepping in `simulation.worker.ts` (ARCH-01).
 */
export function useComputeWorker(): ComputeWorkerController {
  const workerRef = useRef<Worker | null>(null);
  const nextJobIdRef = useRef(1);
  const activeJobIdRef = useRef<number | null>(null);
  const callbacksRef = useRef<Map<number, PendingCallbacks>>(new Map());

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ComputeProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ensureWorker = useCallback((): Worker => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL('./compute.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (ev: MessageEvent<ComputeWorkerMessage>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        if (activeJobIdRef.current === msg.jobId) {
          setProgress({
            jobId: msg.jobId,
            kind: msg.kind,
            completed: msg.completed,
            total: msg.total,
          });
        }
        return;
      }

      const entry = callbacksRef.current.get(msg.jobId);
      callbacksRef.current.delete(msg.jobId);
      if (activeJobIdRef.current === msg.jobId) {
        activeJobIdRef.current = null;
        setBusy(false);
        setProgress(null);
      }

      if (msg.type === 'result') {
        setError(null);
        entry?.onResult(msg.result);
      } else if (msg.type === 'cancelled') {
        entry?.onCancel?.();
      } else if (msg.type === 'error') {
        setError(msg.message);
        entry?.onError?.(msg.message);
      }
    };
    worker.onerror = (ev) => {
      const message = ev.message || 'Compute worker error';
      const pending = Array.from(callbacksRef.current.values());
      callbacksRef.current.clear();
      activeJobIdRef.current = null;
      setBusy(false);
      setProgress(null);
      setError(message);
      for (const entry of pending) {
        entry.onError?.(message);
      }
    };
    workerRef.current = worker;
    return worker;
  }, []);

  useEffect(() => {
    const cbMap = callbacksRef.current;
    return () => {
      cbMap.clear();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      activeJobIdRef.current = null;
    };
  }, []);

  const dispatchJob = useCallback(
    <K extends ComputeJobKind>(
      kind: K,
      buildCmd: (jobId: number) => ComputeWorkerCommand,
      onResult: (result: ResultMap[K]) => void,
      onError?: (message: string) => void
    ): number => {
      const worker = ensureWorker();
      const jobId = nextJobIdRef.current++;
      activeJobIdRef.current = jobId;
      callbacksRef.current.set(jobId, {
        kind,
        onResult: onResult as (r: ResultMap[ComputeJobKind]) => void,
        onError,
      });
      setBusy(true);
      setError(null);
      setProgress({ jobId, kind, completed: 0, total: 1 });
      worker.postMessage(buildCmd(jobId));
      return jobId;
    },
    [ensureWorker]
  );

  const cancelJob = useCallback((jobId?: number) => {
    const targetId = jobId ?? activeJobIdRef.current;
    if (targetId === null || targetId === undefined) return;
    callbacksRef.current.delete(targetId);
    if (activeJobIdRef.current === targetId) {
      activeJobIdRef.current = null;
      setBusy(false);
      setProgress(null);
    }
    workerRef.current?.postMessage({ type: 'cancelJob', jobId: targetId } satisfies ComputeWorkerCommand);
  }, []);

  const runSweep1D = useCallback(
    <P extends SweepAxisId = SweepParameterId>(
      request: Sweep1DRequest<P>,
      onResult: (result: Sweep1DResult<P>) => void,
      onError?: (message: string) => void
    ) =>
      dispatchJob(
        'sweep1d',
        (jobId) => ({ type: 'runSweep1D', jobId, request }),
        onResult as (result: Sweep1DResult<SweepAxisId>) => void,
        onError
      ),
    [dispatchJob]
  );

  const runSweep2D = useCallback(
    <PX extends SweepAxisId = SweepParameterId, PY extends SweepAxisId = SweepParameterId>(
      request: Sweep2DRequest<PX, PY>,
      onResult: (result: Sweep2DResult<PX, PY>) => void,
      onError?: (message: string) => void
    ) =>
      dispatchJob(
        'sweep2d',
        (jobId) => ({ type: 'runSweep2D', jobId, request }),
        onResult as (result: Sweep2DResult<SweepAxisId, SweepAxisId>) => void,
        onError
      ),
    [dispatchJob]
  );

  const runControlledBatchMatrix = useCallback(
    (
      request: ControlledMatrixRequest,
      onResult: (result: ControlledMatrixResult) => void,
      onError?: (message: string) => void
    ) =>
      dispatchJob(
        'batchMatrix',
        (jobId) => ({ type: 'runControlledBatchMatrix', jobId, request }),
        onResult,
        onError
      ),
    [dispatchJob]
  );

  const runUncertainty = useCallback(
    (
      request: UncertaintyAnalysisRequest,
      onResult: (result: UncertaintyAnalysisResult) => void,
      onError?: (message: string) => void
    ) =>
      dispatchJob(
        'uncertainty',
        (jobId) => ({ type: 'runUncertainty', jobId, request }),
        onResult,
        onError
      ),
    [dispatchJob]
  );

  const runSyncDualCompare = useCallback(
    (
      request: SyncDualCompareRequest,
      onResult: (result: SyncDualCompareResult) => void,
      onError?: (message: string) => void
    ) =>
      dispatchJob(
        'syncDual',
        (jobId) => ({ type: 'runSyncDualCompare', jobId, request }),
        onResult,
        onError
      ),
    [dispatchJob]
  );

  return useMemo(
    () => ({
      busy,
      progress,
      error,
      runSweep1D,
      runSweep2D,
      runControlledBatchMatrix,
      runUncertainty,
      runSyncDualCompare,
      cancelJob,
    }),
    [
      busy,
      progress,
      error,
      runSweep1D,
      runSweep2D,
      runControlledBatchMatrix,
      runUncertainty,
      runSyncDualCompare,
      cancelJob,
    ]
  );
}
