import {
  AIR_CATHODE_MFC_PRESET,
  DEFAULT_MFC_CONFIG,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../data/presets.ts';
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
const PLAY_ANALYTICS_INTERVAL_MS = 500; // Throttled live analytics refresh during playback

let config: SimulationConfig = { ...DEFAULT_MFC_CONFIG, geometry: { ...DEFAULT_MFC_CONFIG.geometry } };
let state: SimulationState = createInitialState(config);
let history: HistoryPoint[] = [];
let running = false;
let speedMultiplier = 3600; // 1 simulated hour per real second by default
let timerId: ReturnType<typeof setInterval> | null = null;
let generation = 0;
let lastAnalyticsEmitMs = 0;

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

function emitSnapshot(snapshot: SimulationSnapshot, requestId: number): void {
  const message: WorkerMessage = {
    type: 'snapshot',
    snapshot,
    history: [...history],
    running,
    speedMultiplier,
    config: { ...config, geometry: { ...config.geometry } },
    generation,
    requestId,
  };
  self.postMessage(message);
}

function emitAnalytics(requestId: number): void {
  const points = computePolarizationCurve(state, config);
  const sensitivity = computeSensitivityTornado(state, config);
  lastAnalyticsEmitMs = Date.now();
  const msg: WorkerMessage = {
    type: 'analytics',
    points,
    sensitivity,
    generation,
    requestId,
    stateTimeS: state.timeS,
  };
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
    generation += 1;
    emitSnapshot(snap, 0);
    if (Date.now() - lastAnalyticsEmitMs >= PLAY_ANALYTICS_INTERVAL_MS) {
      emitAnalytics(0);
    }
  }, TICK_INTERVAL_MS);
}

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const cmd = event.data;
  const reqId = cmd.requestId ?? 0;
  try {
    switch (cmd.type) {
      case 'init': {
        const candidate: SimulationConfig = { ...cmd.config, geometry: { ...cmd.config.geometry } };
        const check = validateConfig(candidate);
        if (!check.valid) {
          const errMsg: WorkerMessage = {
            type: 'error',
            message: check.errors.join('; '),
            requestId: reqId,
          };
          self.postMessage(errMsg);
          return;
        }
        stopLoop();
        running = false;
        config = candidate;
        state = createInitialState(config);
        const snap = buildSnapshot(state, config);
        history = [toHistoryPoint(snap)];
        generation += 1;
        emitSnapshot(snap, reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'play': {
        running = true;
        generation += 1;
        startLoop();
        emitSnapshot(buildSnapshot(state, config), reqId);
        break;
      }
      case 'pause': {
        running = false;
        stopLoop();
        generation += 1;
        emitSnapshot(buildSnapshot(state, config), reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'reset': {
        const candidate: SimulationConfig = cmd.config
          ? { ...cmd.config, geometry: { ...cmd.config.geometry } }
          : { ...config, geometry: { ...config.geometry } };
        const check = validateConfig(candidate);
        if (!check.valid) {
          const errMsg: WorkerMessage = {
            type: 'error',
            message: check.errors.join('; '),
            requestId: reqId,
          };
          self.postMessage(errMsg);
          return;
        }
        stopLoop();
        running = false;
        config = candidate;
        state = createInitialState(config);
        const snap = buildSnapshot(state, config);
        history = [toHistoryPoint(snap)];
        generation += 1;
        emitSnapshot(snap, reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'step': {
        state = stepSimulation(state, config, cmd.dtSeconds);
        const snap = buildSnapshot(state, config);
        appendHistory(snap);
        generation += 1;
        emitSnapshot(snap, reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'seekToTime': {
        stopLoop();
        running = false;
        const target = Math.max(0, Math.min(365 * 86400, cmd.targetTimeS));
        state = createInitialState(config);
        let snap = buildSnapshot(state, config);
        history = [toHistoryPoint(snap)];
        if (target > 0) {
          const sampleSteps = 48;
          const dtChunk = target / sampleSteps;
          for (let i = 0; i < sampleSteps; i++) {
            state = stepSimulation(state, config, dtChunk);
            snap = buildSnapshot(state, config);
            appendHistory(snap);
          }
        }
        generation += 1;
        emitSnapshot(snap, reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'setSpeed': {
        if (Number.isFinite(cmd.speedMultiplier) && cmd.speedMultiplier > 0) {
          speedMultiplier = cmd.speedMultiplier;
        }
        generation += 1;
        emitSnapshot(buildSnapshot(state, config), reqId);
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
            requestId: reqId,
          };
          self.postMessage(errMsg);
          return;
        }

        // D1 conservation guard: changing reactor working volume mid-run, initial COD at any time,
        // or initial biomass at t = 0 alters initial mass/state; reset cleanly so COD mass conservation holds.
        const volumeChanged = Math.abs(candidate.anodeVolumeM3 - config.anodeVolumeM3) > 1e-12;
        const initialCodChanged =
          Math.abs(candidate.initialCodKgPerM3 - config.initialCodKgPerM3) > 1e-12;
        const initialBiomassChanged =
          Math.abs(candidate.initialBiomassKgPerM3 - config.initialBiomassKgPerM3) > 1e-12;
        const mustResetState =
          (volumeChanged && state.timeS > 0) ||
          initialCodChanged ||
          (initialBiomassChanged && state.timeS === 0);

        config = candidate;
        let snap: SimulationSnapshot;
        if (mustResetState) {
          stopLoop();
          running = false;
          state = createInitialState(config);
          snap = buildSnapshot(state, config);
          history = [toHistoryPoint(snap)];
        } else {
          snap = buildSnapshot(state, config);
          if (state.timeS === 0 && history.length <= 1) {
            history = [toHistoryPoint(snap)];
          }
        }
        generation += 1;
        emitSnapshot(snap, reqId);
        emitAnalytics(reqId);
        break;
      }
      case 'runPolarization': {
        const points = computePolarizationCurve(state, config);
        const msg: WorkerMessage = {
          type: 'polarization',
          points,
          generation,
          requestId: reqId,
          stateTimeS: state.timeS,
        };
        self.postMessage(msg);
        break;
      }
      case 'runAnalytics': {
        emitAnalytics(reqId);
        break;
      }
      case 'runQuickPairCompare': {
        const days = Math.max(0, Math.min(365, cmd.days ?? 5));
        const hcellConfig: SimulationConfig = {
          ...DUAL_CHAMBER_HCELL_PRESET,
          geometry: { ...DUAL_CHAMBER_HCELL_PRESET.geometry },
        };
        const airConfig: SimulationConfig = {
          ...AIR_CATHODE_MFC_PRESET,
          geometry: { ...AIR_CATHODE_MFC_PRESET.geometry },
        };
        const hcellState = stepSimulation(createInitialState(hcellConfig), hcellConfig, days * 86400);
        const airState = stepSimulation(createInitialState(airConfig), airConfig, days * 86400);

        const msg: WorkerMessage = {
          type: 'quickPairResult',
          result: {
            days,
            hcellConfig,
            hcellSnapshot: buildSnapshot(hcellState, hcellConfig),
            hcellPolarization: computePolarizationCurve(hcellState, hcellConfig),
            airConfig,
            airSnapshot: buildSnapshot(airState, airConfig),
            airPolarization: computePolarizationCurve(airState, airConfig),
          },
          requestId: reqId,
        };
        self.postMessage(msg);
        break;
      }
    }
  } catch (err) {
    const msg: WorkerMessage = {
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
      requestId: reqId,
    };
    self.postMessage(msg);
  }
};
