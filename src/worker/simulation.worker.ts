import {
  AIR_CATHODE_MFC_PRESET,
  DEFAULT_MFC_CONFIG,
  DUAL_CHAMBER_HCELL_PRESET,
  getPresetForTopology,
} from '../data/presets.ts';
import { runBoundedCalibration } from '../simulation/calibration.ts';
import { migrateSimulationConfig } from '../simulation/serialization.ts';
import {
  analyzePolarizationCurve,
  classifyDominantLoss,
  computeMatchedMaterialComparison,
  computeSensitivityTornado,
  diagnoseLimitingMechanism,
  diffExperimentConfig,
  evaluateStabilization,
  extractOperatingPatch,
  runPhysicsSanityChecks,
} from '../simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeGeometryVolumeM3,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
  createInitialState,
  snapshotToHistoryPoint,
  stepSimulation,
  validateConfig,
} from '../simulation/engine.ts';
import type {
  ExperimentDurationDays,
  ExperimentEvent,
  ExperimentRunState,
  HistoryPoint,
  InoculumConditionId,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
} from '../simulation/types.ts';
import type {
  ExperimentDomainState,
  ReferenceDomainState,
  WorkerCommand,
  WorkerMessage,
} from './protocol.ts';

const MAX_HISTORY_POINTS = 480;
const TICK_INTERVAL_MS = 100; // 10 Hz snapshot updates to UI (no per-frame React churn)
const VALID_INOCULUM: ReadonlySet<string> = new Set(['fresh', 'partial', 'mature']);
const VALID_DURATIONS: ReadonlySet<number> = new Set([7, 14, 30, 60]);

// --- Domain A: Live Developed-Biofilm Reference (100% independent of experiment clock) ---
let liveConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let referenceGeneration = 0;

// --- Domain B: Independent Time-Dependent Experiment ---
let experimentInitialConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let experimentConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let experimentInitialCondition: InoculumConditionId = 'fresh';
let experimentDurationDays: ExperimentDurationDays = 30;
let experimentState: SimulationState = createExperimentInitialState(
  experimentConfig,
  experimentInitialCondition
);
let experimentHistory: HistoryPoint[] = [
  snapshotToHistoryPoint(buildSnapshot(experimentState, experimentConfig, 'experiment')),
];
let experimentEvents: ExperimentEvent[] = [];
let experimentRunning = false;
let experimentSpeedMultiplier = 43200; // 30d/60s default for responsive day-scale evolution
let experimentGeneration = 0;
let eventCounter = 1;
let timerId: ReturnType<typeof setInterval> | null = null;
let activeCalibrationRequestId = 0;

function maxExperimentTimeS(): number {
  return experimentDurationDays * 86400;
}

function getRunState(): ExperimentRunState {
  if (experimentRunning) return 'running';
  if (experimentState.timeS >= maxExperimentTimeS() - 1e-6) return 'completed';
  if (experimentState.timeS > 0 || experimentEvents.length > 0) return 'paused';
  return 'ready';
}

function lastInterventionTimeS(): number {
  return experimentEvents.length > 0
    ? experimentEvents[experimentEvents.length - 1].timeS
    : 0;
}

function appendExperimentHistory(snap: SimulationSnapshot): void {
  const pt = snapshotToHistoryPoint(snap);
  experimentHistory.push(pt);
  if (experimentHistory.length > MAX_HISTORY_POINTS) {
    const protectedTimes = new Set(experimentEvents.map((e) => Math.round(e.timeS)));
    const decimated: HistoryPoint[] = [experimentHistory[0]];
    for (let i = 1; i < experimentHistory.length - 1; i++) {
      const h = experimentHistory[i];
      if (i % 2 === 1 || protectedTimes.has(Math.round(h.timeS))) {
        decimated.push(h);
      }
    }
    decimated.push(experimentHistory[experimentHistory.length - 1]);
    experimentHistory = decimated;
  }
}

function buildReferencePayload(): ReferenceDomainState {
  const refState = createDevelopedReferenceState(liveConfig);
  const snapshot = buildSnapshot(refState, liveConfig, 'reference');
  const polarization = computePolarizationCurve(refState, liveConfig);
  const polarizationAnalysis = analyzePolarizationCurve(refState, liveConfig, polarization);
  const sensitivity = computeSensitivityTornado(refState, liveConfig);
  const dominantLoss = classifyDominantLoss(snapshot);
  const limitingDiagnosis = diagnoseLimitingMechanism(liveConfig, refState, snapshot, polarization);
  const sanityChecks = runPhysicsSanityChecks(snapshot, liveConfig);

  return {
    config: cloneConfig(liveConfig),
    snapshot,
    polarization,
    polarizationAnalysis,
    sensitivity,
    dominantLoss,
    limitingDiagnosis,
    sanityChecks,
    generation: referenceGeneration,
  };
}

function emitReference(requestId: number): void {
  const msg: WorkerMessage = {
    type: 'referenceResult',
    reference: buildReferencePayload(),
    requestId,
  };
  self.postMessage(msg);
}

function buildExperimentPayload(snapshot: SimulationSnapshot): ExperimentDomainState {
  const stabilization = evaluateStabilization(
    experimentHistory,
    experimentConfig,
    undefined,
    lastInterventionTimeS()
  );
  const sanityChecks = runPhysicsSanityChecks(snapshot, experimentConfig);
  return {
    config: cloneConfig(experimentConfig),
    initialConfig: cloneConfig(experimentInitialConfig),
    initialCondition: experimentInitialCondition,
    durationDays: experimentDurationDays,
    snapshot,
    history: [...experimentHistory],
    events: [...experimentEvents],
    stabilization,
    sanityChecks,
    runState: getRunState(),
    running: experimentRunning,
    speedMultiplier: experimentSpeedMultiplier,
    generation: experimentGeneration,
  };
}

function emitExperiment(snapshot: SimulationSnapshot, requestId: number): void {
  const msg: WorkerMessage = {
    type: 'experimentSnapshot',
    experiment: buildExperimentPayload(snapshot),
    requestId,
  };
  self.postMessage(msg);
}

function emitError(message: string, requestId: number): void {
  const msg: WorkerMessage = {
    type: 'error',
    message,
    requestId,
  };
  self.postMessage(msg);
}

function stopLoop(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function resetExperimentDomain(sourceConfig: SimulationConfig): SimulationSnapshot {
  stopLoop();
  experimentRunning = false;
  experimentInitialConfig = cloneConfig(sourceConfig);
  experimentConfig = cloneConfig(sourceConfig);
  experimentState = createExperimentInitialState(experimentConfig, experimentInitialCondition);
  experimentEvents = [];
  const snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
  experimentHistory = [snapshotToHistoryPoint(snap)];
  return snap;
}

function applyEventChanges(cfg: SimulationConfig, ev: ExperimentEvent): SimulationConfig {
  const next = cloneConfig(cfg);
  for (const ch of ev.changes) {
    if (ch.category !== 'operating') continue;
    switch (ch.key) {
      case 'externalResistanceOhm':
        next.externalResistanceOhm = Number(ch.currentValue);
        break;
      case 'temperatureK':
        next.temperatureK = Number(ch.currentValue);
        break;
      case 'ph':
        next.ph = Number(ch.currentValue);
        break;
      case 'catholytePh':
        next.catholytePh = Number(ch.currentValue);
        break;
      case 'flowRateM3PerS':
        next.flowRateM3PerS = Number(ch.currentValue);
        break;
      case 'influentCodKgPerM3':
        next.influentCodKgPerM3 = Number(ch.currentValue);
        break;
      case 'airSideRelativeHumidity':
        next.airSideRelativeHumidity = Number(ch.currentValue);
        break;
      case 'airSideOxygenMoleFraction':
        next.airSideOxygenMoleFraction = Number(ch.currentValue);
        break;
      default:
        break;
    }
  }
  return next;
}

function seekExperimentDeterministic(targetTimeS: number): SimulationSnapshot {
  stopLoop();
  experimentRunning = false;
  const maxT = maxExperimentTimeS();
  const target = Math.max(0, Math.min(maxT, targetTimeS));
  const TIME_EPS = 1e-6;

  // Replay deterministically from t = 0 using frozen experimentInitialConfig + events <= target + TIME_EPS
  const activeEvents = experimentEvents
    .filter((ev) => ev.timeS <= target + TIME_EPS)
    .sort((a, b) => a.timeS - b.timeS);
  experimentEvents = activeEvents;

  let activeCfg = cloneConfig(experimentInitialConfig);
  let st = createExperimentInitialState(activeCfg, experimentInitialCondition);
  let snap = buildSnapshot(st, activeCfg, 'experiment');
  experimentHistory = [snapshotToHistoryPoint(snap)];

  if (target <= TIME_EPS) {
    // Apply any t = 0 interventions consistently even when seeking to 0
    for (const ev of activeEvents) {
      activeCfg = applyEventChanges(activeCfg, ev);
      snap = buildSnapshot(st, activeCfg, 'experiment');
      appendExperimentHistory(snap);
    }
  } else {
    // 4 samples/day (min 48, max 180) so trailing 24h stabilization window always has dense points
    const totalSamples = Math.max(48, Math.min(180, Math.round((target / 86400) * 4)));
    const baseStep = target / totalSamples;

    const breakpoints: Array<{ timeS: number; event?: ExperimentEvent }> = [];
    for (let i = 1; i <= totalSamples; i++) {
      breakpoints.push({ timeS: Math.min(target, i * baseStep) });
    }
    for (const ev of activeEvents) {
      breakpoints.push({ timeS: Math.max(0, Math.min(target, ev.timeS)), event: ev });
    }
    breakpoints.sort((a, b) => {
      if (Math.abs(a.timeS - b.timeS) > TIME_EPS) return a.timeS - b.timeS;
      // Non-event sample before event so pre-intervention value is captured cleanly
      return (a.event ? 1 : 0) - (b.event ? 1 : 0);
    });

    for (const bp of breakpoints) {
      const dt = bp.timeS - st.timeS;
      if (dt > 1e-9) {
        st = stepSimulation(st, activeCfg, dt);
        snap = buildSnapshot(st, activeCfg, 'experiment');
        appendExperimentHistory(snap);
      }
      if (bp.event) {
        activeCfg = applyEventChanges(activeCfg, bp.event);
        snap = buildSnapshot(st, activeCfg, 'experiment');
        appendExperimentHistory(snap);
      }
    }
  }

  experimentConfig = activeCfg;
  experimentState = st;
  return snap;
}

function advanceExperimentBy(dtSeconds: number, requestId: number): void {
  const maxT = maxExperimentTimeS();
  const remaining = maxT - experimentState.timeS;
  if (remaining <= 1e-9) {
    experimentRunning = false;
    stopLoop();
    experimentGeneration += 1;
    emitExperiment(buildSnapshot(experimentState, experimentConfig, 'experiment'), requestId);
    return;
  }

  const dt = Math.min(dtSeconds, remaining);
  experimentState = stepSimulation(experimentState, experimentConfig, dt);
  if (experimentState.timeS >= maxT - 1e-6) {
    experimentState = { ...experimentState, timeS: maxT };
    experimentRunning = false;
    stopLoop();
  }
  const snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
  appendExperimentHistory(snap);
  experimentGeneration += 1;
  emitExperiment(snap, requestId);
}

function startLoop(): void {
  stopLoop();
  timerId = setInterval(() => {
    if (!experimentRunning) return;
    const dtSimulated = (TICK_INTERVAL_MS / 1000) * experimentSpeedMultiplier;
    advanceExperimentBy(dtSimulated, 0);
  }, TICK_INTERVAL_MS);
}

function isExperimentIdleAtZero(): boolean {
  return (
    experimentState.timeS === 0 &&
    !experimentRunning &&
    experimentEvents.length === 0 &&
    !diffExperimentConfig(liveConfig, experimentConfig).hasDiff
  );
}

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

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const cmd = event.data;
  const reqId = cmd.requestId ?? 0;

  try {
    switch (cmd.type) {
      case 'init': {
        const candidate = normalizeIncomingConfig(cmd.config);
        const check = validateConfig(candidate);
        if (!check.valid) {
          emitError(check.errors.join('; '), reqId);
          return;
        }
        if (cmd.initialCondition && VALID_INOCULUM.has(cmd.initialCondition)) {
          experimentInitialCondition = cmd.initialCondition;
        }
        if (cmd.durationDays && VALID_DURATIONS.has(cmd.durationDays)) {
          experimentDurationDays = cmd.durationDays;
        }
        if (
          typeof cmd.speedMultiplier === 'number' &&
          Number.isFinite(cmd.speedMultiplier) &&
          cmd.speedMultiplier > 0
        ) {
          experimentSpeedMultiplier = cmd.speedMultiplier;
        }

        liveConfig = candidate;
        referenceGeneration += 1;

        const expSnap = resetExperimentDomain(liveConfig);
        experimentGeneration += 1;

        emitReference(reqId);
        emitExperiment(expSnap, reqId);
        break;
      }

      case 'updateLiveConfig': {
        const mergedGeometry = cmd.patch.geometry
          ? { ...liveConfig.geometry, ...cmd.patch.geometry }
          : { ...liveConfig.geometry };
        const candidate: SimulationConfig = {
          ...liveConfig,
          ...cmd.patch,
          geometry: mergedGeometry,
        };
        // Backward-compatible legacy shared-area patch support
        if (cmd.patch.electrodeAreaM2 !== undefined) {
          if (cmd.patch.anodeAreaM2 === undefined) {
            candidate.anodeAreaM2 = cmd.patch.electrodeAreaM2;
          }
          if (cmd.patch.cathodeAreaM2 === undefined) {
            candidate.cathodeAreaM2 = cmd.patch.electrodeAreaM2;
          }
          delete candidate.electrodeAreaM2;
        }
        if (cmd.patch.geometry && cmd.patch.anodeVolumeM3 === undefined) {
          candidate.anodeVolumeM3 = computeGeometryVolumeM3(mergedGeometry);
        }
        const check = validateConfig(candidate);
        if (!check.valid) {
          emitError(check.errors.join('; '), reqId);
          return;
        }

        const shouldAutoSync = isExperimentIdleAtZero();
        liveConfig = candidate;
        referenceGeneration += 1;
        emitReference(reqId);

        // Auto-sync experiment ONLY while idle at t = 0 AND previously synced with liveConfig;
        // once active or intentionally kept frozen, NEVER silently overwrite experimentConfig!
        if (shouldAutoSync) {
          const expSnap = resetExperimentDomain(liveConfig);
          experimentGeneration += 1;
          emitExperiment(expSnap, reqId);
        }
        break;
      }

      case 'setLiveConfig': {
        const candidate = normalizeIncomingConfig(cmd.config);
        const check = validateConfig(candidate);
        if (!check.valid) {
          emitError(check.errors.join('; '), reqId);
          return;
        }

        const shouldAutoSync = isExperimentIdleAtZero();
        liveConfig = candidate;
        referenceGeneration += 1;
        emitReference(reqId);

        if (shouldAutoSync) {
          const expSnap = resetExperimentDomain(liveConfig);
          experimentGeneration += 1;
          emitExperiment(expSnap, reqId);
        }
        break;
      }

      case 'refreshReferenceAnalytics': {
        referenceGeneration += 1;
        emitReference(reqId);
        break;
      }

      case 'expPlay': {
        if (experimentState.timeS >= maxExperimentTimeS() - 1e-6) {
          // Restart cleanly from t = 0 under the frozen experimentInitialConfig if already completed
          resetExperimentDomain(experimentInitialConfig);
        }
        experimentRunning = true;
        experimentGeneration += 1;
        startLoop();
        emitExperiment(buildSnapshot(experimentState, experimentConfig, 'experiment'), reqId);
        break;
      }

      case 'expPause': {
        experimentRunning = false;
        stopLoop();
        experimentGeneration += 1;
        emitExperiment(buildSnapshot(experimentState, experimentConfig, 'experiment'), reqId);
        break;
      }

      case 'expStep': {
        if (!Number.isFinite(cmd.dtSeconds) || cmd.dtSeconds <= 0) {
          emitError('expStep requires finite dtSeconds > 0', reqId);
          return;
        }
        advanceExperimentBy(cmd.dtSeconds, reqId);
        break;
      }

      case 'expSeek': {
        if (!Number.isFinite(cmd.targetTimeS) || cmd.targetTimeS < 0) {
          emitError('expSeek requires finite targetTimeS >= 0', reqId);
          return;
        }
        const snap = seekExperimentDeterministic(cmd.targetTimeS);
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expSetSpeed': {
        if (!Number.isFinite(cmd.speedMultiplier) || cmd.speedMultiplier <= 0) {
          emitError('expSetSpeed requires finite speedMultiplier > 0', reqId);
          return;
        }
        experimentSpeedMultiplier = cmd.speedMultiplier;
        experimentGeneration += 1;
        emitExperiment(buildSnapshot(experimentState, experimentConfig, 'experiment'), reqId);
        break;
      }

      case 'expSetInitialCondition': {
        if (!VALID_INOCULUM.has(cmd.initialCondition)) {
          emitError(`invalid initialCondition: ${String(cmd.initialCondition)}`, reqId);
          return;
        }
        experimentInitialCondition = cmd.initialCondition;
        const sourceCfg = isExperimentIdleAtZero() ? liveConfig : experimentInitialConfig;
        const snap = resetExperimentDomain(sourceCfg);
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expSetDuration': {
        if (!VALID_DURATIONS.has(cmd.durationDays)) {
          emitError(`invalid durationDays: ${String(cmd.durationDays)}`, reqId);
          return;
        }
        experimentDurationDays = cmd.durationDays;
        const maxT = maxExperimentTimeS();
        let snap: SimulationSnapshot;
        if (experimentState.timeS > maxT) {
          snap = seekExperimentDeterministic(maxT);
        } else {
          if (experimentState.timeS >= maxT - 1e-6) {
            experimentRunning = false;
            stopLoop();
          }
          snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
        }
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expReset': {
        if (cmd.initialCondition && VALID_INOCULUM.has(cmd.initialCondition)) {
          experimentInitialCondition = cmd.initialCondition;
        }
        if (cmd.durationDays && VALID_DURATIONS.has(cmd.durationDays)) {
          experimentDurationDays = cmd.durationDays;
        }
        if (
          typeof cmd.speedMultiplier === 'number' &&
          Number.isFinite(cmd.speedMultiplier) &&
          cmd.speedMultiplier > 0
        ) {
          experimentSpeedMultiplier = cmd.speedMultiplier;
        }
        const sourceCfg = cmd.syncFromLive ? liveConfig : experimentInitialConfig;
        const snap = resetExperimentDomain(sourceCfg);
        if (cmd.autoPlay) {
          experimentRunning = true;
          startLoop();
        }
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expApplyIntervention': {
        const diff = diffExperimentConfig(liveConfig, experimentConfig);
        if (!diff.hasDiff) {
          experimentGeneration += 1;
          emitExperiment(buildSnapshot(experimentState, experimentConfig, 'experiment'), reqId);
          return;
        }
        if (!diff.canApplyAsIntervention) {
          emitError(
            'Structural configuration changes cannot be applied mid-run without violating conservation; restart experiment from t=0.',
            reqId
          );
          return;
        }
        const operatingPatch = extractOperatingPatch(liveConfig, experimentConfig);
        const candidate: SimulationConfig = {
          ...cloneConfig(experimentConfig),
          ...operatingPatch,
        };
        const check = validateConfig(candidate);
        if (!check.valid) {
          emitError(check.errors.join('; '), reqId);
          return;
        }

        const loggedEvent: ExperimentEvent = {
          id: `evt-${eventCounter++}`,
          timeS: experimentState.timeS,
          changes: diff.fields,
        };
        experimentConfig = candidate;
        experimentEvents = [...experimentEvents, loggedEvent];

        // Preserve all past history intact; append post-intervention reading at current t
        const snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
        appendExperimentHistory(snap);
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'runQuickPairCompare': {
        const mode = cmd.mode ?? (cmd.days && cmd.days > 0 ? 'experiment' : 'reference');
        const days = mode === 'reference' ? 0 : Math.max(0, Math.min(365, cmd.days ?? 5));
        const hcellConfig = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
        const airConfig = cloneConfig(AIR_CATHODE_MFC_PRESET);

        const hcellState =
          mode === 'reference'
            ? createDevelopedReferenceState(hcellConfig)
            : stepSimulation(createInitialState(hcellConfig), hcellConfig, days * 86400);
        const airState =
          mode === 'reference'
            ? createDevelopedReferenceState(airConfig)
            : stepSimulation(createInitialState(airConfig), airConfig, days * 86400);

        const snapKind = mode === 'reference' ? 'reference' : 'experiment';
        const msg: WorkerMessage = {
          type: 'quickPairResult',
          result: {
            days,
            mode,
            hcellConfig,
            hcellSnapshot: buildSnapshot(hcellState, hcellConfig, snapKind),
            hcellPolarization: computePolarizationCurve(hcellState, hcellConfig),
            airConfig,
            airSnapshot: buildSnapshot(airState, airConfig, snapKind),
            airPolarization: computePolarizationCurve(airState, airConfig),
          },
          requestId: reqId,
        };
        self.postMessage(msg);
        break;
      }

      case 'runMatchedMaterialCompare': {
        if (cmd.kind !== 'anode' && cmd.kind !== 'cathode') {
          emitError(`Invalid matched material compare kind: ${String(cmd.kind)}`, reqId);
          return;
        }
        const result = computeMatchedMaterialComparison(
          liveConfig,
          cmd.kind,
          cmd.compareMaterialId,
          referenceGeneration,
          cmd.baseMaterialId
        );
        const msg: WorkerMessage = {
          type: 'matchedMaterialCompareResult',
          result,
          requestId: reqId,
        };
        self.postMessage(msg);
        break;
      }

      case 'cancelExperimentalCalibration': {
        if (
          cmd.targetRequestId === undefined ||
          cmd.targetRequestId === activeCalibrationRequestId
        ) {
          activeCalibrationRequestId = 0;
        }
        break;
      }

      case 'runExperimentalCalibration': {
        activeCalibrationRequestId = reqId;
        const report = runBoundedCalibration(cmd.dataset, liveConfig, {
          tier: cmd.tier,
          splitStrategy: cmd.splitStrategy,
          autoDropJLimO2: cmd.autoDropJLimO2,
          shouldAbort: () => activeCalibrationRequestId !== reqId,
          onProgress: (progress) => {
            if (activeCalibrationRequestId !== reqId) return;
            const progMsg: WorkerMessage = {
              type: 'calibrationProgress',
              progress,
              requestId: reqId,
            };
            self.postMessage(progMsg);
          },
        });
        if (activeCalibrationRequestId === reqId) {
          activeCalibrationRequestId = 0;
          const msg: WorkerMessage = {
            type: 'calibrationResult',
            report,
            requestId: reqId,
          };
          self.postMessage(msg);
        }
        break;
      }
    }
  } catch (err) {
    emitError(err instanceof Error ? err.message : String(err), reqId);
  }
};
