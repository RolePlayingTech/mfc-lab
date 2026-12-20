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
import type { WorkerHealth } from './protocol.ts';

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
  readonly workerHealth: WorkerHealth;
  readonly restartWorker: () => void;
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
 * live Band 1 sliders or Band 2 time stepping in `simulation.worker.ts` (ARCH-01),
 * with explicit fatal-error termination, single-fire error reporting, and clean restart (Issue #32).
 */
export function useComputeWorker(): ComputeWorkerController {
  const workerRef = useRef<Worker | null>(null);
  const workerEpochRef = useRef(0);
  const fatalHandledEpochRef = useRef(0);
  const nextJobIdRef = useRef(1);
  const activeJobIdRef = useRef<number | null>(null);
  const callbacksRef = useRef<Map<number, PendingCallbacks>>(new Map());

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ComputeProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workerHealth, setWorkerHealth] = useState<WorkerHealth>('healthy');

  const handleFatalWorkerError = useCallback(
    (message: string, deadWorker: Worker | null, epoch: number) => {
      if (workerEpochRef.current !== epoch || fatalHandledEpochRef.current === epoch) {
        return;
      }
      fatalHandledEpochRef.current = epoch;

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

      const pending = Array.from(callbacksRef.current.values());
      callbacksRef.current.clear();
      activeJobIdRef.current = null;
      setBusy(false);
      setProgress(null);
      setWorkerHealth('fatal');
      setError(message);

      for (const entry of pending) {
        entry.onError?.(message);
      }
    },
    []
  );

  const ensureWorker = useCallback(():
    | { ok: true; worker: Worker; epoch: number }
    | { ok: false; message: string } => {
    if (workerRef.current) {
      return { ok: true, worker: workerRef.current, epoch: workerEpochRef.current };
    }
    workerEpochRef.current += 1;
    const epoch = workerEpochRef.current;

    let worker: Worker;
    try {
      worker = new Worker(new URL('./compute.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? `Failed to start compute worker: ${err.message}`
          : 'Failed to start compute worker';
      handleFatalWorkerError(message, null, epoch);
      return { ok: false, message };
    }

    worker.onmessage = (ev: MessageEvent<ComputeWorkerMessage>) => {
      if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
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

      // Ignore late/stale replies for jobs that were already cancelled or superseded
      const hasEntry = callbacksRef.current.has(msg.jobId);
      const isActive = activeJobIdRef.current === msg.jobId;
      if (!hasEntry && !isActive) return;

      const entry = callbacksRef.current.get(msg.jobId);
      callbacksRef.current.delete(msg.jobId);
      if (isActive) {
        activeJobIdRef.current = null;
        setBusy(false);
        setProgress(null);
      }

      if (msg.type === 'result') {
        setError(null);
        setWorkerHealth('healthy');
        entry?.onResult(msg.result);
      } else if (msg.type === 'cancelled') {
        entry?.onCancel?.();
      } else if (msg.type === 'error') {
        setError(msg.message);
        setWorkerHealth('degraded');
        entry?.onError?.(msg.message);
      }
    };

    worker.onerror = (ev) => {
      if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
      const message = ev.message || 'Compute worker error';
      handleFatalWorkerError(message, worker, epoch);
    };

    worker.onmessageerror = () => {
      if (workerEpochRef.current !== epoch || workerRef.current !== worker) return;
      handleFatalWorkerError('Compute worker message deserialization error', worker, epoch);
    };

    workerRef.current = worker;
    setWorkerHealth('healthy');
    return { ok: true, worker, epoch };
  }, [handleFatalWorkerError]);

  const restartWorker = useCallback(() => {
    const prevWorker = workerRef.current;
    workerRef.current = null;
    workerEpochRef.current += 1;
    if (prevWorker) {
      try {
        prevWorker.terminate();
      } catch {
        // ignore terminate errors
      }
    }
    callbacksRef.current.clear();
    activeJobIdRef.current = null;
    setBusy(false);
    setProgress(null);
    setError(null);

    ensureWorker();
  }, [ensureWorker]);

  useEffect(() => {
    const cbMap = callbacksRef.current;
    return () => {
      workerEpochRef.current += 1;
      cbMap.clear();
      if (workerRef.current) {
        try {
          workerRef.current.terminate();
        } catch {
          // ignore
        }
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
      const jobId = nextJobIdRef.current++;
      const handle = ensureWorker();
      if (!handle.ok) {
        onError?.(handle.message);
        return jobId;
      }

      activeJobIdRef.current = jobId;
      callbacksRef.current.set(jobId, {
        kind,
        onResult: onResult as (r: ResultMap[ComputeJobKind]) => void,
        onError,
      });
      setBusy(true);
      setError(null);
      setProgress({ jobId, kind, completed: 0, total: 1 });

      try {
        handle.worker.postMessage(buildCmd(jobId));
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? `Compute worker postMessage failed: ${err.message}`
            : 'Compute worker postMessage failed';
        handleFatalWorkerError(message, handle.worker, handle.epoch);
      }
      return jobId;
    },
    [ensureWorker, handleFatalWorkerError]
  );

  const cancelJob = useCallback(
    (jobId?: number) => {
      const targetId = jobId ?? activeJobIdRef.current;
      if (targetId === null || targetId === undefined) return;
      const wasTracked =
        callbacksRef.current.has(targetId) || activeJobIdRef.current === targetId;
      callbacksRef.current.delete(targetId);
      if (activeJobIdRef.current === targetId) {
        activeJobIdRef.current = null;
        setBusy(false);
        setProgress(null);
      }
      const worker = workerRef.current;
      if (!wasTracked || !worker) return;
      const epoch = workerEpochRef.current;
      try {
        worker.postMessage({
          type: 'cancelJob',
          jobId: targetId,
        } satisfies ComputeWorkerCommand);
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? `Compute worker cancel failed: ${err.message}`
            : 'Compute worker cancel failed';
        handleFatalWorkerError(message, worker, epoch);
      }
    },
    [handleFatalWorkerError]
  );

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
      workerHealth,
      restartWorker,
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
      workerHealth,
      restartWorker,
      runSweep1D,
      runSweep2D,
      runControlledBatchMatrix,
      runUncertainty,
      runSyncDualCompare,
      cancelJob,
    ]
  );
}
