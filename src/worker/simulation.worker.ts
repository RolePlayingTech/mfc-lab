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
import {
  cloneCustomAnodeProfile,
  type CustomAnodeProfileRevision,
  isCustomAnodeId,
  validateCustomAnodeProfile,
} from '../data/catalogs/customMaterials.ts';
import { CATALOG_SCHEMA_VERSION } from '../data/catalogs/materials.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DEFAULT_MFC_CONFIG,
  DUAL_CHAMBER_HCELL_PRESET,
  getPresetForTopology,
} from '../data/presets.ts';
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
import {
  assessDurationShorteningImpact,
  boundProtocolHistory,
  cloneInterventions,
  cloneSimulationState,
  EVENT_TIME_EPS_S,
  MODEL_VERSION,
  PROTOCOL_MANIFEST_SCHEMA_VERSION,
  type ProtocolIntervention,
  pruneInterventionsForDuration,
  replayProtocolDeterministic,
  SOLVER_VERSION,
  stepSimulationWithInterventions,
  validateProtocolInterventions,
  validateSimulationState,
} from '../simulation/protocolManifest.ts';
import {
  migrateSimulationConfig,
  SUPPORTED_CONFIG_SCHEMA_VERSIONS,
  validateUntrustedOverrides,
} from '../simulation/serialization.ts';
import type {
  ExperimentDurationDays,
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
const TICK_INTERVAL_MS = 100; // 10 Hz snapshot updates to UI (self-scheduled setTimeout -> zero tick stacking!)
const VALID_INOCULUM: ReadonlySet<string> = new Set(['fresh', 'partial', 'mature']);
const VALID_DURATIONS: ReadonlySet<number> = new Set([7, 14, 30, 60]);

// --- Domain A: Live Developed-Biofilm Reference (100% independent of experiment clock) ---
let liveConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let liveConfigRevision = 0;
let referenceGeneration = 0;

// --- Domain B: Independent Time-Dependent Experiment ---
let experimentInitialConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let experimentConfig: SimulationConfig = cloneConfig(DEFAULT_MFC_CONFIG);
let experimentInitialCondition: InoculumConditionId = 'fresh';
let experimentDurationDays: ExperimentDurationDays = 30;
let experimentInitialState: SimulationState = createExperimentInitialState(
  experimentConfig,
  experimentInitialCondition
);
let experimentState: SimulationState = cloneSimulationState(experimentInitialState);
let experimentHistory: HistoryPoint[] = [
  snapshotToHistoryPoint(buildSnapshot(experimentState, experimentConfig, 'experiment')),
];
/**
 * Complete protocol intervention schedule (immutable during backward seek; fixes ARCH-04).
 * Truncated ONLY on explicit reset or when a NEW intervention is recorded before future events.
 */
let experimentEvents: ProtocolIntervention[] = [];
let experimentRunning = false;
let experimentSpeedMultiplier = 43200; // 30d/60s default for responsive day-scale evolution
let experimentGeneration = 0;
let eventCounter = 1;
let timerId: ReturnType<typeof setTimeout> | null = null;

function maxExperimentTimeS(): number {
  return experimentDurationDays * 86400;
}

function getAppliedEventCount(): number {
  const t = experimentState.timeS;
  let count = 0;
  for (const ev of experimentEvents) {
    if (ev.timeS <= t + EVENT_TIME_EPS_S) {
      count += 1;
    }
  }
  return count;
}

function getRunState(): ExperimentRunState {
  if (experimentRunning) return 'running';
  if (experimentState.timeS >= maxExperimentTimeS() - EVENT_TIME_EPS_S) return 'completed';
  if (experimentState.timeS > 0 || getAppliedEventCount() > 0) return 'paused';
  return 'ready';
}

function lastAppliedInterventionTimeS(): number {
  const t = experimentState.timeS;
  let latest = 0;
  for (const ev of experimentEvents) {
    if (ev.timeS <= t + EVENT_TIME_EPS_S && ev.timeS > latest) {
      latest = ev.timeS;
    }
  }
  return latest;
}

function appendExperimentHistory(snap: SimulationSnapshot): void {
  const pt = snapshotToHistoryPoint(snap);
  experimentHistory.push(pt);
  if (experimentHistory.length > MAX_HISTORY_POINTS) {
    experimentHistory = boundProtocolHistory(
      experimentHistory,
      experimentEvents,
      MAX_HISTORY_POINTS
    );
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
    liveConfigRevision,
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
    lastAppliedInterventionTimeS()
  );
  const sanityChecks = runPhysicsSanityChecks(snapshot, experimentConfig);
  return {
    config: cloneConfig(experimentConfig),
    initialConfig: cloneConfig(experimentInitialConfig),
    initialCondition: experimentInitialCondition,
    initialState: cloneSimulationState(experimentInitialState),
    durationDays: experimentDurationDays,
    snapshot,
    history: [...experimentHistory],
    events: cloneInterventions(experimentEvents),
    appliedEventCount: getAppliedEventCount(),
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
    clearTimeout(timerId);
    timerId = null;
  }
}

/**
 * Self-scheduling tick loop (ARCH-02 fix): next tick is scheduled strictly AFTER
 * the current step completes so slow L2 ticks NEVER stack or starve incoming commands.
 */
function scheduleNextTick(): void {
  stopLoop();
  if (!experimentRunning) return;
  timerId = setTimeout(() => {
    timerId = null;
    if (!experimentRunning) return;
    const dtSimulated = (TICK_INTERVAL_MS / 1000) * experimentSpeedMultiplier;
    advanceExperimentBy(dtSimulated, 0);
    if (experimentRunning) {
      scheduleNextTick();
    }
  }, TICK_INTERVAL_MS);
}

function resetExperimentDomain(sourceConfig: SimulationConfig): SimulationSnapshot {
  stopLoop();
  experimentRunning = false;
  experimentInitialConfig = cloneConfig(sourceConfig);
  experimentConfig = cloneConfig(sourceConfig);
  experimentInitialState = createExperimentInitialState(
    experimentInitialConfig,
    experimentInitialCondition
  );
  experimentState = cloneSimulationState(experimentInitialState);
  experimentEvents = [];
  const snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
  experimentHistory = [snapshotToHistoryPoint(snap)];
  return snap;
}

/**
 * Deterministically replays from t = 0 to targetTimeS using frozen experimentInitialConfig,
 * experimentInitialState, and immutable experimentEvents (NEVER deleting future scheduled events).
 */
function seekExperimentDeterministic(targetTimeS: number): SimulationSnapshot {
  stopLoop();
  experimentRunning = false;
  const maxT = maxExperimentTimeS();
  const replayed = replayProtocolDeterministic({
    initialConfig: experimentInitialConfig,
    initialCondition: experimentInitialCondition,
    initialState: experimentInitialState,
    interventions: experimentEvents,
    targetTimeS,
    maxTimeS: maxT,
  });

  experimentConfig = replayed.activeConfig;
  experimentState = replayed.state;
  experimentHistory = boundProtocolHistory(
    replayed.history,
    experimentEvents,
    MAX_HISTORY_POINTS
  );
  return replayed.snapshot;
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
  const stepped = stepSimulationWithInterventions({
    state: experimentState,
    initialConfig: experimentInitialConfig,
    interventions: experimentEvents,
    dtSeconds: dt,
    maxTimeS: maxT,
    onEventBoundary: (preSnap, postSnap) => {
      appendExperimentHistory(preSnap);
      appendExperimentHistory(postSnap);
    },
  });

  experimentState = stepped.state;
  experimentConfig = stepped.activeConfig;

  if (experimentState.timeS >= maxT - EVENT_TIME_EPS_S) {
    experimentState = { ...experimentState, timeS: maxT };
    experimentRunning = false;
    stopLoop();
  }
  const snap = buildSnapshot(experimentState, experimentConfig, 'experiment');
  const lastPt = experimentHistory[experimentHistory.length - 1];
  if (
    !lastPt ||
    Math.abs(lastPt.timeS - snap.state.timeS) > 1e-6 ||
    Math.abs(lastPt.voltageV - snap.outputs.voltageV) > 1e-9
  ) {
    appendExperimentHistory(snap);
  }
  experimentGeneration += 1;
  emitExperiment(snap, requestId);
}

function isExperimentIdleAtZero(): boolean {
  return (
    experimentState.timeS === 0 &&
    !experimentRunning &&
    experimentEvents.length === 0 &&
    !diffExperimentConfig(liveConfig, experimentConfig).hasDiff
  );
}

function checkLiveConfigRevisionBarrier(
  expected: number | undefined,
  commandName: string,
  reqId: number
): boolean {
  if (expected === undefined) return true;
  if (!Number.isFinite(expected) || expected !== liveConfigRevision) {
    emitError(
      `${commandName} rejected: liveConfigRevision mismatch (expected ${String(expected)}, worker at ${liveConfigRevision})`,
      reqId
    );
    return false;
  }
  return true;
}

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
  if (config.customAnodeProfile !== undefined && config.customAnodeProfile !== null) {
    const customCheck = validateCustomAnodeProfile(config.customAnodeProfile, {
      fidelity:
        config.fidelity === 'L0' || config.fidelity === 'L1' || config.fidelity === 'L2'
          ? config.fidelity
          : 'L2',
      verifyContentHash: true,
    });
    if (!customCheck.valid) {
      return { ok: false, error: customCheck.errors.join('; ') };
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

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  const cmd = event.data;
  const reqId = cmd.requestId ?? 0;

  try {
    switch (cmd.type) {
      case 'init': {
        const normalized = normalizeIncomingConfig(cmd.config);
        if (!normalized.ok) {
          emitError(normalized.error, reqId);
          return;
        }
        const candidate = normalized.config;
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
        liveConfigRevision =
          typeof cmd.liveConfigRevision === 'number' && Number.isFinite(cmd.liveConfigRevision)
            ? cmd.liveConfigRevision
            : 1;
        referenceGeneration += 1;

        const expSnap = resetExperimentDomain(liveConfig);
        experimentGeneration += 1;

        emitReference(reqId);
        emitExperiment(expSnap, reqId);
        break;
      }

      case 'updateLiveConfig': {
        if (cmd.patch.researchOverrides !== undefined) {
          const ovCheck = validateUntrustedOverrides(
            cmd.patch.researchOverrides,
            'researchOverrides'
          );
          if (!ovCheck.valid) {
            emitError(ovCheck.errors.join('; '), reqId);
            return;
          }
        }
        if (cmd.patch.customAnodeProfile !== undefined && cmd.patch.customAnodeProfile !== null) {
          const nextFidelity = cmd.patch.fidelity ?? liveConfig.fidelity;
          const customCheck = validateCustomAnodeProfile(cmd.patch.customAnodeProfile, {
            fidelity: nextFidelity,
            verifyContentHash: true,
          });
          if (!customCheck.valid) {
            emitError(customCheck.errors.join('; '), reqId);
            return;
          }
        }
        if (cmd.patch.customCathodeProfile !== undefined && cmd.patch.customCathodeProfile !== null) {
          const customCatCheck = validateCustomCathodeProfile(cmd.patch.customCathodeProfile, {
            verifyContentHash: true,
          });
          if (!customCatCheck.valid) {
            emitError(customCatCheck.errors.join('; '), reqId);
            return;
          }
        }
        if (cmd.patch.customMembraneProfile !== undefined && cmd.patch.customMembraneProfile !== null) {
          const customMemCheck = validateCustomMembraneProfile(cmd.patch.customMembraneProfile, {
            verifyContentHash: true,
          });
          if (!customMemCheck.valid) {
            emitError(customMemCheck.errors.join('; '), reqId);
            return;
          }
        }
        const mergedGeometry = cmd.patch.geometry
          ? { ...liveConfig.geometry, ...cmd.patch.geometry }
          : { ...liveConfig.geometry };
        const candidate: SimulationConfig = {
          ...liveConfig,
          ...cmd.patch,
          geometry: mergedGeometry,
        };
        // Keep inline custom anode/cathode/membrane profiles synchronized when switching back to built-in IDs
        if (
          cmd.patch.anodeMaterialId !== undefined &&
          !isCustomAnodeId(cmd.patch.anodeMaterialId) &&
          cmd.patch.customAnodeProfile === undefined
        ) {
          candidate.customAnodeProfile = null;
        } else if (candidate.customAnodeProfile) {
          candidate.customAnodeProfile = cloneCustomAnodeProfile(
            candidate.customAnodeProfile as CustomAnodeProfileRevision
          );
        }
        if (
          cmd.patch.cathodeMaterialId !== undefined &&
          !isCustomCathodeId(cmd.patch.cathodeMaterialId) &&
          cmd.patch.customCathodeProfile === undefined
        ) {
          candidate.customCathodeProfile = null;
        } else if (candidate.customCathodeProfile) {
          candidate.customCathodeProfile = cloneCustomCathodeProfile(
            candidate.customCathodeProfile as CustomCathodeProfileRevision
          );
        }
        if (
          cmd.patch.membraneMaterialId !== undefined &&
          !isCustomMembraneId(cmd.patch.membraneMaterialId) &&
          cmd.patch.customMembraneProfile === undefined
        ) {
          candidate.customMembraneProfile = null;
        } else if (candidate.customMembraneProfile) {
          candidate.customMembraneProfile = cloneCustomMembraneProfile(
            candidate.customMembraneProfile as CustomMembraneProfileRevision
          );
        }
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
        liveConfigRevision =
          typeof cmd.liveConfigRevision === 'number' && Number.isFinite(cmd.liveConfigRevision)
            ? cmd.liveConfigRevision
            : liveConfigRevision + 1;
        referenceGeneration += 1;
        emitReference(reqId);

        if (shouldAutoSync) {
          const expSnap = resetExperimentDomain(liveConfig);
          experimentGeneration += 1;
          emitExperiment(expSnap, reqId);
        }
        break;
      }

      case 'setLiveConfig': {
        const normalized = normalizeIncomingConfig(cmd.config);
        if (!normalized.ok) {
          emitError(normalized.error, reqId);
          return;
        }
        const candidate = normalized.config;
        const check = validateConfig(candidate);
        if (!check.valid) {
          emitError(check.errors.join('; '), reqId);
          return;
        }

        const shouldAutoSync = isExperimentIdleAtZero();
        liveConfig = candidate;
        liveConfigRevision =
          typeof cmd.liveConfigRevision === 'number' && Number.isFinite(cmd.liveConfigRevision)
            ? cmd.liveConfigRevision
            : liveConfigRevision + 1;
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
        if (
          !checkLiveConfigRevisionBarrier(
            cmd.expectedLiveConfigRevision,
            'refreshReferenceAnalytics',
            reqId
          )
        ) {
          return;
        }
        referenceGeneration += 1;
        emitReference(reqId);
        break;
      }

      case 'expPlay': {
        if (experimentState.timeS >= maxExperimentTimeS() - EVENT_TIME_EPS_S) {
          // Replay protocol cleanly from t = 0 keeping frozen initialConfig & scheduled interventions
          seekExperimentDeterministic(0);
        }
        experimentRunning = true;
        experimentGeneration += 1;
        scheduleNextTick();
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
        if (
          !checkLiveConfigRevisionBarrier(
            cmd.expectedLiveConfigRevision,
            'expSetInitialCondition',
            reqId
          )
        ) {
          return;
        }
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
        const policy = cmd.futureInterventionsPolicy ?? 'reject';
        const impact = assessDurationShorteningImpact(
          experimentEvents,
          cmd.durationDays,
          EVENT_TIME_EPS_S
        );
        if (impact.requiresConfirmation && policy !== 'prune_future_interventions') {
          const latestDay =
            impact.latestAffectedTimeS !== null
              ? (impact.latestAffectedTimeS / 86400).toFixed(1)
              : String(cmd.durationDays);
          emitError(
            `Cannot shorten experiment duration to ${cmd.durationDays}d: ${impact.affectedInterventions.length} logged intervention(s) occur after ${cmd.durationDays}d (latest at day ${latestDay}). Confirm pruning future interventions or keep a longer duration.`,
            reqId
          );
          return;
        }
        if (impact.requiresConfirmation && policy === 'prune_future_interventions') {
          experimentEvents = pruneInterventionsForDuration(
            experimentEvents,
            cmd.durationDays,
            EVENT_TIME_EPS_S
          );
        }
        experimentDurationDays = cmd.durationDays;
        const maxT = maxExperimentTimeS();
        let snap: SimulationSnapshot;
        if (
          experimentState.timeS > maxT + EVENT_TIME_EPS_S ||
          experimentHistory.some((pt) => pt.timeS > maxT + EVENT_TIME_EPS_S)
        ) {
          snap = seekExperimentDeterministic(maxT);
        } else {
          if (experimentState.timeS >= maxT - EVENT_TIME_EPS_S) {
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
        if (
          cmd.syncFromLive &&
          !checkLiveConfigRevisionBarrier(cmd.expectedLiveConfigRevision, 'expReset', reqId)
        ) {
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
        const sourceCfg = cmd.syncFromLive ? liveConfig : experimentInitialConfig;
        const snap = resetExperimentDomain(sourceCfg);
        if (cmd.autoPlay) {
          experimentRunning = true;
          scheduleNextTick();
        }
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expReplayProtocol': {
        // Restarts strictly at t = 0 keeping frozen initialConfig, initialState & ALL scheduled interventions intact
        const snap = seekExperimentDeterministic(0);
        if (cmd.autoPlay) {
          experimentRunning = true;
          scheduleNextTick();
        }
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expLoadProtocolManifest': {
        const m = cmd.manifest;
        if (!m || typeof m !== 'object') {
          emitError('expLoadProtocolManifest requires a valid ExperimentProtocolManifest', reqId);
          return;
        }
        if (m.schemaVersion !== PROTOCOL_MANIFEST_SCHEMA_VERSION) {
          emitError(
            `Unsupported protocol manifest schemaVersion: ${JSON.stringify(m.schemaVersion)} (expected "${PROTOCOL_MANIFEST_SCHEMA_VERSION}")`,
            reqId
          );
          return;
        }
        if (m.modelVersion !== MODEL_VERSION) {
          emitError(
            `Unsupported protocol manifest modelVersion: ${JSON.stringify(m.modelVersion)} (expected "${MODEL_VERSION}")`,
            reqId
          );
          return;
        }
        if (m.solverVersion !== SOLVER_VERSION) {
          emitError(
            `Unsupported protocol manifest solverVersion: ${JSON.stringify(m.solverVersion)} (expected "${SOLVER_VERSION}")`,
            reqId
          );
          return;
        }
        if (m.catalogSchemaVersion !== CATALOG_SCHEMA_VERSION) {
          emitError(
            `Unsupported protocol manifest catalogSchemaVersion: ${JSON.stringify(m.catalogSchemaVersion)} (expected "${CATALOG_SCHEMA_VERSION}")`,
            reqId
          );
          return;
        }
        const normalizedInit = normalizeIncomingConfig(m.initialConfig);
        if (!normalizedInit.ok) {
          emitError(`Invalid protocol initialConfig: ${normalizedInit.error}`, reqId);
          return;
        }
        const initCfg = normalizedInit.config;
        const cfgCheck = validateConfig(initCfg);
        if (!cfgCheck.valid) {
          emitError(`Invalid protocol initialConfig: ${cfgCheck.errors.join('; ')}`, reqId);
          return;
        }
        if (!VALID_INOCULUM.has(m.initialCondition)) {
          emitError(`Invalid protocol initialCondition: ${String(m.initialCondition)}`, reqId);
          return;
        }
        if (!VALID_DURATIONS.has(m.durationDays)) {
          emitError(`Invalid protocol durationDays: ${String(m.durationDays)}`, reqId);
          return;
        }
        let validatedInitialState: SimulationState | undefined;
        if (m.initialState !== undefined) {
          const stCheck = validateSimulationState(m.initialState, 'initialState');
          if (!stCheck.valid || !stCheck.state) {
            emitError(`Invalid protocol initialState: ${stCheck.errors.join('; ')}`, reqId);
            return;
          }
          validatedInitialState = stCheck.state;
        }
        const ivCheck = validateProtocolInterventions(
          m.interventions ?? [],
          m.durationDays,
          initCfg
        );
        if (!ivCheck.valid) {
          emitError(`Invalid protocol interventions: ${ivCheck.errors.join('; ')}`, reqId);
          return;
        }

        // Load strictly into Domain B without mutating Band 1 liveConfig!
        stopLoop();
        experimentRunning = false;
        experimentInitialConfig = cloneConfig(initCfg);
        experimentInitialCondition = m.initialCondition;
        experimentDurationDays = m.durationDays;
        experimentInitialState = validatedInitialState
          ? { ...cloneSimulationState(validatedInitialState), timeS: 0 }
          : createExperimentInitialState(experimentInitialConfig, experimentInitialCondition);
        experimentEvents = cloneInterventions(ivCheck.interventions);

        const targetT = cmd.replayToEnd ? maxExperimentTimeS() : 0;
        const snap = seekExperimentDeterministic(targetT);
        if (cmd.autoPlay && !cmd.replayToEnd) {
          experimentRunning = true;
          scheduleNextTick();
        }
        experimentGeneration += 1;
        emitExperiment(snap, reqId);
        break;
      }

      case 'expApplyIntervention': {
        if (
          !checkLiveConfigRevisionBarrier(
            cmd.expectedLiveConfigRevision,
            'expApplyIntervention',
            reqId
          )
        ) {
          return;
        }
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

        const loggedEvent: ProtocolIntervention = {
          id: `evt-${eventCounter++}`,
          timeS: experimentState.timeS,
          ...(cmd.label ? { label: cmd.label } : {}),
          changes: diff.fields,
        };
        experimentConfig = candidate;
        // Branch cleanly ONLY if user records a NEW intervention earlier than previously scheduled future events
        const priorEvents = experimentEvents.filter(
          (ev) => ev.timeS <= experimentState.timeS + EVENT_TIME_EPS_S
        );
        experimentEvents = [...priorEvents, loggedEvent];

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
        if (
          !checkLiveConfigRevisionBarrier(
            cmd.expectedLiveConfigRevision,
            'runMatchedMaterialCompare',
            reqId
          )
        ) {
          return;
        }
        if (cmd.kind !== 'anode' && cmd.kind !== 'cathode') {
          emitError(`Invalid matched material compare kind: ${String(cmd.kind)}`, reqId);
          return;
        }
        const result = computeMatchedMaterialComparison(
          liveConfig,
          cmd.kind,
          cmd.compareMaterialId,
          referenceGeneration,
          cmd.baseMaterialId,
          {
            ...(cmd.compareCustomAnodeProfile !== undefined
              ? { compareCustomProfile: cmd.compareCustomAnodeProfile }
              : {}),
            ...(cmd.compareCustomCathodeProfile !== undefined
              ? { compareCustomCathodeProfile: cmd.compareCustomCathodeProfile }
              : {}),
          }
        );
        const msg: WorkerMessage = {
          type: 'matchedMaterialCompareResult',
          result,
          requestId: reqId,
        };
        self.postMessage(msg);
        break;
      }
    }
  } catch (err) {
    emitError(err instanceof Error ? err.message : String(err), reqId);
  }
};
