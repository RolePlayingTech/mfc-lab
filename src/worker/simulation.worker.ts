import { DEFAULT_MFC_CONFIG } from '../data/presets.ts';
import { computeSensitivityTornado } from '../simulation/analytics.ts';
import {
  buildSnapshot,
  computeGeometryVolumeM3,
  computePolarizationCurve,
  createInitialState,
  stepSimulation,
  validateConfig,
} from '../simulation/engine.ts';
import type {
  HistoryPoint,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
} from '../simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from './protocol.ts';

const MAX_HISTORY_POINTS = 360;
const TICK_INTERVAL_MS = 100; // 10 Hz snapshot updates to UI (no per-frame React churn)

let config: SimulationConfig = { ...DEFAULT_MFC_CONFIG, geometry: { ...DEFAULT_MFC_CONFIG.geometry } };
let state: SimulationState = createInitialState(config);
let history: HistoryPoint[] = [];
let running = false;
let speedMultiplier = 3600; // 1 simulated hour per real second by default
let timerId: ReturnType<typeof setInterval> | null = null;

function toHistoryPoint(snap: SimulationSnapshot): HistoryPoint {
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

function appendHistory(snap: SimulationSnapshot): void {
  const pt = toHistoryPoint(snap);
  history.push(pt);
  if (history.length > MAX_HISTORY_POINTS) {
    const decimated: HistoryPoint[] = [history[0]];
    for (let i = 1; i < history.length - 1; i += 2) {
      decimated.push(history[i]);
    }
    decimated.push(history[history.length - 1]);
    history = decimated;
  }
}

function emitSnapshot(): void {
  const snapshot = buildSnapshot(state, config);
  const message: WorkerMessage = {
    type: 'snapshot',
    snapshot,
    history: [...history],
    running,
    speedMultiplier,
    config: { ...config, geometry: { ...config.geometry } },
  };
  self.postMessage(message);
}

function emitAnalytics(): void {
  const points = computePolarizationCurve(state, config);
  const sensitivity = computeSensitivityTornado(state, config);
  const msg: WorkerMessage = { type: 'analytics', points, sensitivity };
  self.postMessage(msg);
}

function stopLoop(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function startLoop(): void {
  stopLoop();
  timerId = setInterval(() => {
    if (!running) return;
    const dtSimulated = (TICK_INTERVAL_MS / 1000) * speedMultiplier;
    state = stepSimulation(state, config, dtSimulated);
    const snap = buildSnapshot(state, config);
    appendHistory(snap);
    emitSnapshot();
  }, TICK_INTERVAL_MS);
}

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const cmd = event.data;
  try {
    switch (cmd.type) {
      case 'init': {
        stopLoop();
        running = false;
        config = { ...cmd.config, geometry: { ...cmd.config.geometry } };
        state = createInitialState(config);
        const snap = buildSnapshot(state, config);
        history = [toHistoryPoint(snap)];
        emitSnapshot();
        emitAnalytics();
        break;
      }
      case 'play': {
        running = true;
        startLoop();
        emitSnapshot();
        break;
      }
      case 'pause': {
        running = false;
        stopLoop();
        emitSnapshot();
        break;
      }
      case 'reset': {
        stopLoop();
        running = false;
        if (cmd.config) {
          config = { ...cmd.config, geometry: { ...cmd.config.geometry } };
        }
        state = createInitialState(config);
        const snap = buildSnapshot(state, config);
        history = [toHistoryPoint(snap)];
        emitSnapshot();
        emitAnalytics();
        break;
      }
      case 'step': {
        state = stepSimulation(state, config, cmd.dtSeconds);
        const snap = buildSnapshot(state, config);
        appendHistory(snap);
        emitSnapshot();
        emitAnalytics();
        break;
      }
      case 'seekToTime': {
        stopLoop();
        running = false;
        const target = Math.max(0, Math.min(365 * 86400, cmd.targetTimeS));
        state = createInitialState(config);
        history = [toHistoryPoint(buildSnapshot(state, config))];
        if (target > 0) {
          const sampleSteps = 48;
          const dtChunk = target / sampleSteps;
          for (let i = 0; i < sampleSteps; i++) {
            state = stepSimulation(state, config, dtChunk);
            appendHistory(buildSnapshot(state, config));
          }
        }
        emitSnapshot();
        emitAnalytics();
        break;
      }
      case 'setSpeed': {
        if (Number.isFinite(cmd.speedMultiplier) && cmd.speedMultiplier > 0) {
          speedMultiplier = cmd.speedMultiplier;
        }
        emitSnapshot();
        break;
      }
      case 'updateConfig': {
        const mergedGeometry = cmd.patch.geometry
          ? { ...config.geometry, ...cmd.patch.geometry }
          : { ...config.geometry };
        const candidate: SimulationConfig = {
          ...config,
          ...cmd.patch,
          geometry: mergedGeometry,
        };
        if (cmd.patch.geometry && cmd.patch.anodeVolumeM3 === undefined) {
          candidate.anodeVolumeM3 = computeGeometryVolumeM3(mergedGeometry);
        }
        const check = validateConfig(candidate);
        if (!check.valid) {
          const errMsg: WorkerMessage = {
            type: 'error',
            message: check.errors.join('; '),
          };
          self.postMessage(errMsg);
          return;
        }
        config = candidate;
        emitSnapshot();
        emitAnalytics();
        break;
      }
      case 'runPolarization': {
        const points = computePolarizationCurve(state, config);
        const msg: WorkerMessage = { type: 'polarization', points };
        self.postMessage(msg);
        break;
      }
      case 'runAnalytics': {
        emitAnalytics();
        break;
      }
    }
  } catch (err) {
    const msg: WorkerMessage = {
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
