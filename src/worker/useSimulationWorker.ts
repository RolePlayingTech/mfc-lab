import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_MFC_CONFIG } from '../data/presets.ts';
import { computeSensitivityTornado } from '../simulation/analytics.ts';
import { buildSnapshot, computePolarizationCurve, createInitialState } from '../simulation/engine.ts';
import type {
  HistoryPoint,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
} from '../simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from './protocol.ts';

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
}

export function useSimulationWorker(
  initialConfig: SimulationConfig = DEFAULT_MFC_CONFIG
): SimulationController {
  const workerRef = useRef<Worker | null>(null);
  const [config, setConfig] = useState<SimulationConfig>(initialConfig);
  const [snapshot, setSnapshot] = useState<SimulationSnapshot>(() =>
    buildSnapshot(createInitialState(initialConfig), initialConfig)
  );
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [polarization, setPolarization] = useState<PolarizationPoint[]>(() =>
    computePolarizationCurve(createInitialState(initialConfig), initialConfig)
  );
  const [sensitivity, setSensitivity] = useState<SensitivityBar[]>(() =>
    computeSensitivityTornado(createInitialState(initialConfig), initialConfig)
  );
  const [running, setRunning] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(3600);
  const [error, setError] = useState<string | null>(null);

  const post = useCallback((command: WorkerCommand) => {
    workerRef.current?.postMessage(command);
  }, []);

  useEffect(() => {
    const worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'snapshot') {
        setSnapshot(msg.snapshot);
        setHistory(msg.history);
        setRunning(msg.running);
        setSpeedMultiplier(msg.speedMultiplier);
        setConfig(msg.config);
        setError(null);
      } else if (msg.type === 'polarization') {
        setPolarization(msg.points);
      } else if (msg.type === 'analytics') {
        setPolarization(msg.points);
        setSensitivity(msg.sensitivity);
      } else if (msg.type === 'error') {
        setError(msg.message);
      }
    };

    worker.onerror = (ev) => {
      setError(ev.message || 'Simulation worker error');
    };

    worker.postMessage({ type: 'init', config: initialConfig } satisfies WorkerCommand);

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [initialConfig]);

  const play = useCallback(() => post({ type: 'play' }), [post]);
  const pause = useCallback(() => post({ type: 'pause' }), [post]);
  const reset = useCallback(
    (newConfig?: SimulationConfig) => {
      post({ type: 'reset', config: newConfig });
    },
    [post]
  );
  const step = useCallback((dtSeconds: number) => post({ type: 'step', dtSeconds }), [post]);
  const seekToTime = useCallback(
    (targetTimeS: number) => post({ type: 'seekToTime', targetTimeS }),
    [post]
  );
  const setSpeed = useCallback(
    (multiplier: number) => post({ type: 'setSpeed', speedMultiplier: multiplier }),
    [post]
  );
  const updateConfig = useCallback(
    (patch: Partial<SimulationConfig>) => {
      post({ type: 'updateConfig', patch });
    },
    [post]
  );
  const runPolarization = useCallback(() => post({ type: 'runPolarization' }), [post]);
  const runAnalytics = useCallback(() => post({ type: 'runAnalytics' }), [post]);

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
  };
}
