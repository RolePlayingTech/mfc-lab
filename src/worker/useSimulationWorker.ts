import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_MFC_CONFIG } from '../data/presets.ts';
import { computeSensitivityTornado } from '../simulation/analytics.ts';
import {
  buildSnapshot,
  computeGeometryVolumeM3,
  computePolarizationCurve,
  createInitialState,
  validateConfig,
} from '../simulation/engine.ts';
import type {
  HistoryPoint,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
} from '../simulation/types.ts';
import type {
  QuickPairComparisonResult,
  WorkerCommand,
  WorkerMessage,
} from './protocol.ts';

function toInitialHistoryPoint(snap: SimulationSnapshot): HistoryPoint {
  return {
    timeS: snap.state.timeS,
    voltageV: snap.outputs.voltageV,
    currentA: snap.outputs.currentA,
    powerW: snap.outputs.powerW,
    powerDensityWpm2: snap.outputs.powerDensityWpm2,
    codKgPerM3: snap.state.codKgPerM3,
    biomassKgPerM3: snap.state.biomassKgPerM3,
    coulombicEfficiency: snap.coulombicEfficiency,
  };
}

export interface SimulationController {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  history: HistoryPoint[];
  polarization: PolarizationPoint[];
  sensitivity: SensitivityBar[];
  running: boolean;
  speedMultiplier: number;
  error: string | null;
  play: () => void;
  pause: () => void;
  reset: (newConfig?: SimulationConfig) => void;
  step: (dtSeconds: number) => void;
  seekToTime: (targetTimeS: number) => void;
  setSpeed: (multiplier: number) => void;
  updateConfig: (patch: Partial<SimulationConfig>) => void;
  runPolarization: () => void;
  runAnalytics: () => void;
  runQuickPairCompare: (onResult: (result: QuickPairComparisonResult) => void, days?: number) => void;
}

export function useSimulationWorker(
  initialConfig: SimulationConfig = DEFAULT_MFC_CONFIG
): SimulationController {
  const workerRef = useRef<Worker | null>(null);
  const nextRequestIdRef = useRef(1);
  const latestGenerationRef = useRef(0);
  const quickPairCallbacksRef = useRef<Map<number, (result: QuickPairComparisonResult) => void>>(
    new Map()
  );

  const [config, setConfig] = useState<SimulationConfig>(initialConfig);
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() =>
    buildSnapshot(createInitialState(initialConfig), initialConfig)
  );
  const [history, setHistory] = useState<HistoryPoint[]>(() => [
    toInitialHistoryPoint(buildSnapshot(createInitialState(initialConfig), initialConfig)),
  ]);
  const [polarization, setPolarization] = useState<PolarizationPoint[]>(() =>
    computePolarizationCurve(createInitialState(initialConfig), initialConfig)
  );
  const [sensitivity, setSensitivity] = useState<SensitivityBar[]>(() =>
    computeSensitivityTornado(createInitialState(initialConfig), initialConfig)
  );
  const [running, setRunning] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(3600);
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
    latestGenerationRef.current = 0;
    const callbacksMap = quickPairCallbacksRef.current;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'snapshot') {
        if (msg.generation < latestGenerationRef.current) return;
        latestGenerationRef.current = msg.generation;
        setSnapshot(msg.snapshot);
        setHistory(msg.history);
        setRunning(msg.running);
        setSpeedMultiplier(msg.speedMultiplier);
        setConfig(msg.config);
        setError(null);
      } else if (msg.type === 'polarization') {
        if (msg.generation < latestGenerationRef.current) return;
        setPolarization(msg.points);
      } else if (msg.type === 'analytics') {
        if (msg.generation < latestGenerationRef.current) return;
        setPolarization(msg.points);
        setSensitivity(msg.sensitivity);
      } else if (msg.type === 'quickPairResult') {
        const cb = callbacksMap.get(msg.requestId);
        if (cb) {
          callbacksMap.delete(msg.requestId);
          cb(msg.result);
        }
      } else if (msg.type === 'error') {
        callbacksMap.delete(msg.requestId);
        setError(msg.message);
      }
    };

    worker.onerror = (ev) => {
      setError(ev.message || 'Simulation worker error');
    };

    const initReqId = nextRequestIdRef.current++;
    worker.postMessage({
      type: 'init',
      config: initialConfig,
      requestId: initReqId,
    } satisfies WorkerCommand);

    return () => {
      callbacksMap.clear();
      worker.terminate();
      workerRef.current = null;
    };
  }, [initialConfig]);

  const play = useCallback(() => {
    post({ type: 'play' });
  }, [post]);
  const pause = useCallback(() => {
    post({ type: 'pause' });
  }, [post]);
  const reset = useCallback(
    (newConfig?: SimulationConfig) => {
      post({ type: 'reset', config: newConfig });
    },
    [post]
  );
  const step = useCallback(
    (dtSeconds: number) => {
      post({ type: 'step', dtSeconds });
    },
    [post]
  );
  const seekToTime = useCallback(
    (targetTimeS: number) => {
      post({ type: 'seekToTime', targetTimeS });
    },
    [post]
  );
  const setSpeed = useCallback(
    (multiplier: number) => {
      post({ type: 'setSpeed', speedMultiplier: multiplier });
    },
    [post]
  );
  const updateConfig = useCallback(
    (patch: Partial<SimulationConfig>) => {
      setConfig((prev) => {
        const mergedGeometry = patch.geometry
          ? { ...prev.geometry, ...patch.geometry }
          : { ...prev.geometry };
        const candidate: SimulationConfig = {
          ...prev,
          ...patch,
          geometry: mergedGeometry,
        };
        if (patch.geometry && patch.anodeVolumeM3 === undefined) {
          candidate.anodeVolumeM3 = computeGeometryVolumeM3(mergedGeometry);
        }
        return validateConfig(candidate).valid ? candidate : prev;
      });
      post({ type: 'updateConfig', patch });
    },
    [post]
  );
  const runPolarization = useCallback(() => {
    post({ type: 'runPolarization' });
  }, [post]);
  const runAnalytics = useCallback(() => {
    post({ type: 'runAnalytics' });
  }, [post]);
  const runQuickPairCompare = useCallback(
    (onResult: (result: QuickPairComparisonResult) => void, days = 5) => {
      const reqId = post({ type: 'runQuickPairCompare', days });
      quickPairCallbacksRef.current.set(reqId, onResult);
    },
    [post]
  );

  return {
    config,
    snapshot,
    history,
    polarization,
    sensitivity,
    running,
    speedMultiplier,
    error,
    play,
    pause,
    reset,
    step,
    seekToTime,
    setSpeed,
    updateConfig,
    runPolarization,
    runAnalytics,
    runQuickPairCompare,
  };
}
