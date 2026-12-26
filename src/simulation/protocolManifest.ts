import {
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../data/catalogs/customComponents.ts';
import { validateCustomAnodeProfile } from '../data/catalogs/customMaterials.ts';
import { CATALOG_SCHEMA_VERSION } from '../data/catalogs/materials.ts';
import type {
  CatalogSchemaVersion,
  ExperimentParameterOverride,
  ManifestCatalogProvenance,
} from '../data/catalogs/provenance.ts';
import { getPresetForTopology } from '../data/presets.ts';
import { evaluateStabilization } from './analytics.ts';
import {
  buildManifestCatalogProvenance,
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
  createExperimentInitialState,
  snapshotToHistoryPoint,
  stepSimulation,
  validateConfig,
} from './engine.ts';
import {
  CURRENT_MODEL_VERSION,
  CURRENT_SOLVER_VERSION,
  isPlainObject,
  migrateSimulationConfig,
  parseSimulationJson,
  SUPPORTED_CONFIG_SCHEMA_VERSIONS,
  validateStrictCurrentSimulationConfig,
  validateUntrustedOverrides,
} from './serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ConfigDiffField,
  type ExperimentDurationDays,
  type ExperimentEvent,
  type HistoryPoint,
  type InoculumConditionId,
  type SimulationConfig,
  type SimulationSnapshot,
  type SimulationState,
  type StabilizationAssessment,
} from './types.ts';

export const PROTOCOL_MANIFEST_SCHEMA_VERSION = '0.8.0' as const;
export type ProtocolManifestSchemaVersion = typeof PROTOCOL_MANIFEST_SCHEMA_VERSION;

// 0.9.0: separator thickness law + A_mem = A_c (Air-Cathode), Nafion 117 k_O2 corrected to Kim et al. 2007 (Issue #23)
export const MODEL_VERSION = CURRENT_MODEL_VERSION;
export const SOLVER_VERSION = CURRENT_SOLVER_VERSION;
export const EVENT_TIME_EPS_S = 1e-6;

export const OPERATING_INTERVENTION_KEYS: ReadonlySet<string> = new Set([
  'externalResistanceOhm',
  'temperatureK',
  'ph',
  'catholytePh',
  'flowRateM3PerS',
  'influentCodKgPerM3',
  'airSideRelativeHumidity',
  'airSideOxygenMoleFraction',
]);

const VALID_INOCULUM: ReadonlySet<string> = new Set(['fresh', 'partial', 'mature']);
const VALID_DURATIONS: ReadonlySet<number> = new Set([7, 14, 30, 60]);
const SUPPORTED_LEGACY_SCHEMAS: ReadonlySet<string> = new Set([
  '0.2.0',
  '0.3.0',
  '0.4.0',
  '0.5.0',
  '0.6.0',
  '0.7.0',
]);

export interface ProtocolIntervention extends ExperimentEvent {
  /** Optional human-readable intervention annotation */
  label?: string;
}

export interface ProtocolSamplingPolicy {
  readonly maxHistoryPoints: number;
  readonly seekSamplesPerDay: number;
  readonly seekMinSamples: number;
  readonly seekMaxSamples: number;
  readonly tickIntervalMs: number;
}

export interface ProtocolTolerances {
  readonly maxSubstepS: number;
  readonly l2MaxSubstepS: number;
  readonly closureTolV: number;
  readonly eventTimeEpsS?: number;
}

export const DEFAULT_PROTOCOL_SAMPLING_POLICY: ProtocolSamplingPolicy = {
  maxHistoryPoints: 480,
  seekSamplesPerDay: 4,
  seekMinSamples: 48,
  seekMaxSamples: 180,
  tickIntervalMs: 100,
} as const;

export const DEFAULT_PROTOCOL_TOLERANCES: ProtocolTolerances = {
  maxSubstepS: 300,
  l2MaxSubstepS: 1800,
  closureTolV: 1e-6,
  eventTimeEpsS: EVENT_TIME_EPS_S,
} as const;

export type ProtocolManifestKind = 'experiment_protocol' | 'live_reference';

/**
 * Versioned v0.8.0 reproducible experiment protocol manifest capturing exact t=0
 * initialConfig, initialState, ordered operating interventions, tolerances,
 * sampling policy, catalog provenance, overrides, and bounded trajectory history.
 */
export interface ExperimentProtocolManifest {
  readonly schemaVersion: ProtocolManifestSchemaVersion;
  readonly modelVersion: string;
  readonly solverVersion: string;
  readonly catalogSchemaVersion: CatalogSchemaVersion;
  readonly units: 'SI_canonical';
  readonly seed: number;
  readonly kind: ProtocolManifestKind;
  readonly exportedAt: string;
  readonly initialConfig: SimulationConfig;
  readonly initialCondition: InoculumConditionId;
  readonly initialState: SimulationState;
  readonly durationDays: ExperimentDurationDays;
  readonly samplingPolicy: ProtocolSamplingPolicy;
  readonly tolerances: ProtocolTolerances;
  readonly interventions: ProtocolIntervention[];
  readonly finalConfig: SimulationConfig;
  readonly latestSnapshot: SimulationSnapshot;
  readonly stabilization?: StabilizationAssessment;
  readonly warnings: readonly string[];
  readonly catalogProvenance: ManifestCatalogProvenance;
  readonly parameterOverrides?: readonly ExperimentParameterOverride[];
  readonly history: HistoryPoint[];
}

export interface ManifestSourceVersions {
  readonly schemaVersion: string | null;
  readonly modelVersion: string | null;
  readonly solverVersion: string | null;
  readonly catalogSchemaVersion: string | null;
}

export interface ProtocolManifestValidationResult {
  readonly ok: boolean;
  readonly manifest?: ExperimentProtocolManifest;
  readonly migratedFrom: string | null;
  readonly sourceVersions?: ManifestSourceVersions;
  readonly migrationNotes: readonly string[];
  readonly errors: readonly string[];
}

export function cloneSimulationState(state: SimulationState): SimulationState {
  return { ...state };
}

export function cloneInterventions(
  interventions: readonly ProtocolIntervention[]
): ProtocolIntervention[] {
  return interventions.map((ev) => ({
    id: ev.id,
    timeS: ev.timeS,
    ...(ev.label !== undefined ? { label: ev.label } : {}),
    changes: ev.changes.map((ch) => ({ ...ch })),
  }));
}

export interface DurationShorteningImpact {
  readonly targetDurationDays: ExperimentDurationDays;
  readonly maxTimeS: number;
  readonly affectedInterventions: readonly ProtocolIntervention[];
  readonly retainedInterventions: readonly ProtocolIntervention[];
  readonly requiresConfirmation: boolean;
  readonly latestAffectedTimeS: number | null;
}

/**
 * Evaluates whether shortening experiment duration to `targetDurationDays` would leave
 * logged interventions scheduled past the new protocol horizon (`ev.timeS > maxTimeS + timeEps`).
 * Shared single source of truth across worker enforcement and Band 2 UI (Issue #54).
 */
export function assessDurationShorteningImpact(
  interventions: readonly ProtocolIntervention[],
  targetDurationDays: ExperimentDurationDays,
  timeEps: number = EVENT_TIME_EPS_S
): DurationShorteningImpact {
  const maxTimeS = targetDurationDays * 86400;
  const affected: ProtocolIntervention[] = [];
  const retained: ProtocolIntervention[] = [];
  let latestAffectedTimeS: number | null = null;

  for (const ev of interventions) {
    if (ev.timeS > maxTimeS + timeEps) {
      affected.push(ev);
      if (latestAffectedTimeS === null || ev.timeS > latestAffectedTimeS) {
        latestAffectedTimeS = ev.timeS;
      }
    } else {
      retained.push(ev);
    }
  }

  return {
    targetDurationDays,
    maxTimeS,
    affectedInterventions: cloneInterventions(affected),
    retainedInterventions: cloneInterventions(retained),
    requiresConfirmation: affected.length > 0,
    latestAffectedTimeS,
  };
}

/**
 * Deterministically prunes interventions occurring after `targetDurationDays * 86400 + timeEps`
 * after explicit user confirmation so emitted/exported protocol manifests always validate (Issue #54).
 */
export function pruneInterventionsForDuration(
  interventions: readonly ProtocolIntervention[],
  targetDurationDays: ExperimentDurationDays,
  timeEps: number = EVENT_TIME_EPS_S
): ProtocolIntervention[] {
  return assessDurationShorteningImpact(interventions, targetDurationDays, timeEps)
    .retainedInterventions.map((ev) => ({
      id: ev.id,
      timeS: ev.timeS,
      ...(ev.label !== undefined ? { label: ev.label } : {}),
      changes: ev.changes.map((ch) => ({ ...ch })),
    }))
    .sort((a, b) => a.timeS - b.timeS);
}

/**
 * Applies strictly operating-category changes from a single intervention onto a config clone.
 */
export function applyInterventionToConfig(
  cfg: SimulationConfig,
  intervention: ExperimentEvent
): SimulationConfig {
  const next = cloneConfig(cfg);
  for (const ch of intervention.changes) {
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

/**
 * Computes the active SimulationConfig at `timeS` from frozen `initialConfig` +
 * all interventions scheduled at `ev.timeS <= timeS + timeEps` (preserving original order for ties).
 */
export function resolveConfigAtTime(
  initialConfig: SimulationConfig,
  interventions: readonly ProtocolIntervention[],
  timeS: number,
  timeEps: number = EVENT_TIME_EPS_S
): SimulationConfig {
  const ordered = interventions
    .map((ev, idx) => ({ ev, idx }))
    .filter(({ ev }) => ev.timeS <= timeS + timeEps)
    .sort((a, b) => (a.ev.timeS !== b.ev.timeS ? a.ev.timeS - b.ev.timeS : a.idx - b.idx));

  let active = cloneConfig(initialConfig);
  for (const { ev } of ordered) {
    active = applyInterventionToConfig(active, ev);
  }
  return active;
}

export interface StepWithInterventionsResult {
  readonly state: SimulationState;
  readonly activeConfig: SimulationConfig;
  readonly crossedInterventions: readonly ProtocolIntervention[];
}

/**
 * Advances `state` by `dtSeconds` (clamped to `maxTimeS`), splitting RK4/L2 integration
 * EXACTLY at every scheduled `intervention.timeS` inside `(tStart + eps, tEnd + eps]`.
 *
 * Guarantees playback-speed invariance (`1x`..`43200x`) and exact `expSeek` agreement
 * across intervention boundaries (< 1e-5 relative drift).
 */
export function stepSimulationWithInterventions(params: {
  state: SimulationState;
  initialConfig: SimulationConfig;
  interventions: readonly ProtocolIntervention[];
  dtSeconds: number;
  maxTimeS?: number;
  timeEps?: number;
  onEventBoundary?: (
    preSnap: SimulationSnapshot,
    postSnap: SimulationSnapshot,
    intervention: ProtocolIntervention
  ) => void;
}): StepWithInterventionsResult {
  const timeEps = params.timeEps ?? EVENT_TIME_EPS_S;
  const tStart = params.state.timeS;
  const rawEnd = tStart + Math.max(0, params.dtSeconds);
  const tEnd = params.maxTimeS !== undefined ? Math.min(params.maxTimeS, rawEnd) : rawEnd;

  let activeConfig = resolveConfigAtTime(params.initialConfig, params.interventions, tStart, timeEps);
  let st = cloneSimulationState(params.state);

  if (!Number.isFinite(params.dtSeconds) || tEnd - tStart <= 1e-12) {
    return { state: st, activeConfig, crossedInterventions: [] };
  }

  // Gather scheduled interventions strictly after tStart + timeEps and up to tEnd + timeEps
  const upcoming = params.interventions
    .map((ev, idx) => ({ ev, idx }))
    .filter(({ ev }) => ev.timeS > tStart + timeEps && ev.timeS <= tEnd + timeEps)
    .sort((a, b) => (a.ev.timeS !== b.ev.timeS ? a.ev.timeS - b.ev.timeS : a.idx - b.idx));

  const crossed: ProtocolIntervention[] = [];

  for (const { ev } of upcoming) {
    const boundaryT = Math.min(tEnd, Math.max(st.timeS, ev.timeS));
    const dtToBoundary = boundaryT - st.timeS;
    if (dtToBoundary > 1e-12) {
      st = stepSimulation(st, activeConfig, dtToBoundary);
      st = { ...st, timeS: boundaryT };
    }
    const preSnap = buildSnapshot(st, activeConfig, 'experiment');
    activeConfig = applyInterventionToConfig(activeConfig, ev);
    const postSnap = buildSnapshot(st, activeConfig, 'experiment');
    crossed.push(ev);
    params.onEventBoundary?.(preSnap, postSnap, ev);
  }

  const remainingDt = tEnd - st.timeS;
  if (remainingDt > 1e-12) {
    st = stepSimulation(st, activeConfig, remainingDt);
    st = { ...st, timeS: tEnd };
  }

  return {
    state: st,
    activeConfig,
    crossedInterventions: crossed,
  };
}

export interface DeterministicReplayResult {
  readonly state: SimulationState;
  readonly activeConfig: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly history: HistoryPoint[];
  readonly appliedEventCount: number;
}

/**
 * Deterministically replays a protocol from `t = 0` to `targetTimeS` WITHOUT mutating or
 * deleting future scheduled interventions beyond `targetTimeS` (fixes ARCH-04).
 */
export function replayProtocolDeterministic(params: {
  initialConfig: SimulationConfig;
  initialCondition: InoculumConditionId;
  initialState?: SimulationState;
  interventions: readonly ProtocolIntervention[];
  targetTimeS: number;
  maxTimeS: number;
  samplingPolicy?: ProtocolSamplingPolicy;
}): DeterministicReplayResult {
  const policy = params.samplingPolicy ?? DEFAULT_PROTOCOL_SAMPLING_POLICY;
  const target = Math.max(0, Math.min(params.maxTimeS, params.targetTimeS));

  const orderedEvents = params.interventions
    .map((ev, idx) => ({ ev, idx }))
    .sort((a, b) => (a.ev.timeS !== b.ev.timeS ? a.ev.timeS - b.ev.timeS : a.idx - b.idx))
    .map(({ ev }) => ev);

  let activeCfg = cloneConfig(params.initialConfig);
  let st = params.initialState
    ? cloneSimulationState(params.initialState)
    : createExperimentInitialState(activeCfg, params.initialCondition);
  st = { ...st, timeS: 0 };

  let snap = buildSnapshot(st, activeCfg, 'experiment');
  const history: HistoryPoint[] = [snapshotToHistoryPoint(snap)];
  let appliedEventCount = 0;

  // Apply any t = 0 interventions cleanly before advancing
  const t0Events = orderedEvents.filter((ev) => ev.timeS <= EVENT_TIME_EPS_S);
  for (const ev of t0Events) {
    activeCfg = applyInterventionToConfig(activeCfg, ev);
    appliedEventCount += 1;
    snap = buildSnapshot(st, activeCfg, 'experiment');
    history.push(snapshotToHistoryPoint(snap));
  }

  if (target > EVENT_TIME_EPS_S) {
    const totalSamples = Math.max(
      policy.seekMinSamples,
      Math.min(policy.seekMaxSamples, Math.round((target / 86400) * policy.seekSamplesPerDay))
    );
    const baseStep = target / totalSamples;

    for (let i = 1; i <= totalSamples; i++) {
      const nextT = i === totalSamples ? target : Math.min(target, i * baseStep);
      const dt = nextT - st.timeS;
      if (dt <= 1e-12) continue;

      const stepped = stepSimulationWithInterventions({
        state: st,
        initialConfig: params.initialConfig,
        interventions: orderedEvents,
        dtSeconds: dt,
        maxTimeS: nextT,
        onEventBoundary: (preSnap, postSnap) => {
          history.push(snapshotToHistoryPoint(preSnap));
          history.push(snapshotToHistoryPoint(postSnap));
        },
      });
      st = stepped.state;
      activeCfg = stepped.activeConfig;
      appliedEventCount += stepped.crossedInterventions.length;
      snap = buildSnapshot(st, activeCfg, 'experiment');

      // Avoid duplicating an exact post-event sample when sample boundary coincides with an event
      const lastPt = history[history.length - 1];
      if (
        !lastPt ||
        Math.abs(lastPt.timeS - snap.state.timeS) > 1e-6 ||
        Math.abs(lastPt.voltageV - snap.outputs.voltageV) > 1e-9
      ) {
        history.push(snapshotToHistoryPoint(snap));
      }
    }
  }

  return {
    state: st,
    activeConfig: activeCfg,
    snapshot: snap,
    history,
    appliedEventCount,
  };
}

/**
 * Decimates bounded history while always preserving t=0, latest point, and intervention timestamps.
 */
export function boundProtocolHistory(
  history: readonly HistoryPoint[],
  interventions: readonly ProtocolIntervention[],
  maxPoints: number = DEFAULT_PROTOCOL_SAMPLING_POLICY.maxHistoryPoints
): HistoryPoint[] {
  if (history.length <= maxPoints) {
    return [...history];
  }
  const protectedTimes = new Set(interventions.map((e) => Math.round(e.timeS)));
  let working = [...history];
  while (working.length > maxPoints) {
    const decimated: HistoryPoint[] = [working[0]];
    for (let i = 1; i < working.length - 1; i++) {
      const h = working[i];
      if (i % 2 === 1 || protectedTimes.has(Math.round(h.timeS))) {
        decimated.push(h);
      }
    }
    decimated.push(working[working.length - 1]);
    if (decimated.length >= working.length) break;
    working = decimated;
  }
  return working;
}

/**
 * Builds a canonical v0.8.0 ExperimentProtocolManifest from active Band 2 or Band 1 state.
 */
export function buildProtocolManifest(params: {
  kind: ProtocolManifestKind;
  initialConfig: SimulationConfig;
  finalConfig: SimulationConfig;
  initialCondition: InoculumConditionId;
  initialState?: SimulationState;
  durationDays: ExperimentDurationDays;
  interventions: readonly ProtocolIntervention[];
  latestSnapshot: SimulationSnapshot;
  stabilization?: StabilizationAssessment;
  history: readonly HistoryPoint[];
  samplingPolicy?: ProtocolSamplingPolicy;
  tolerances?: ProtocolTolerances;
  exportedAt?: string;
  modelVersion?: string;
  solverVersion?: string;
  catalogSchemaVersion?: CatalogSchemaVersion;
}): ExperimentProtocolManifest {
  const initCfg = cloneConfig(params.initialConfig);
  const finCfg = cloneConfig(params.finalConfig);
  const initState = params.initialState
    ? cloneSimulationState(params.initialState)
    : params.kind === 'live_reference'
      ? createDevelopedReferenceState(initCfg)
      : createExperimentInitialState(initCfg, params.initialCondition);
  const samplingPolicy = params.samplingPolicy ?? DEFAULT_PROTOCOL_SAMPLING_POLICY;
  const tolerances = params.tolerances ?? DEFAULT_PROTOCOL_TOLERANCES;
  const orderedInterventions = cloneInterventions(params.interventions).sort(
    (a, b) => a.timeS - b.timeS
  );
  const history = boundProtocolHistory(
    params.history,
    orderedInterventions,
    samplingPolicy.maxHistoryPoints
  );

  const mergedWarnings = Array.from(
    new Set([...(params.latestSnapshot.warnings ?? []), ...validateConfig(initCfg).warnings])
  );

  return {
    schemaVersion: PROTOCOL_MANIFEST_SCHEMA_VERSION,
    modelVersion: params.modelVersion ?? MODEL_VERSION,
    solverVersion: params.solverVersion ?? SOLVER_VERSION,
    catalogSchemaVersion: params.catalogSchemaVersion ?? CATALOG_SCHEMA_VERSION,
    units: 'SI_canonical',
    seed: initCfg.seed,
    kind: params.kind,
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    initialConfig: initCfg,
    initialCondition: params.initialCondition,
    initialState: initState,
    durationDays: params.durationDays,
    samplingPolicy,
    tolerances,
    interventions: orderedInterventions,
    finalConfig: finCfg,
    latestSnapshot: params.latestSnapshot,
    ...(params.stabilization ? { stabilization: params.stabilization } : {}),
    warnings: mergedWarnings,
    catalogProvenance: buildManifestCatalogProvenance(initCfg),
    ...(initCfg.researchOverrides && initCfg.researchOverrides.length > 0
      ? { parameterOverrides: initCfg.researchOverrides }
      : {}),
    history,
  };
}

const VALID_SOLVER_STATUSES: ReadonlySet<string> = new Set([
  'ok',
  'open_circuit',
  'supply_limited',
  'transport_limited',
  'no_feasible_solution',
]);

const VALID_STABILIZATION_STATUSES: ReadonlySet<string> = new Set([
  'too_early',
  'evolving',
  'stabilized',
  'depleted',
]);

const KNOWN_LEGACY_MODEL_VERSION_RE = /^mfc-lab-model-0\.[2-8]\.\d+$/;
const KNOWN_LEGACY_SOLVER_VERSION_RE = /^rk4-l1(?:-fvm\d+-l2)?-v0\.[2-8]\.\d+$/;

export function validateSimulationState(
  raw: unknown,
  label = 'initialState'
): { valid: boolean; errors: string[]; state?: SimulationState } {
  const errors: string[] = [];
  if (!isPlainObject(raw)) {
    return { valid: false, errors: [`${label} must be a plain object`] };
  }
  const nonNegativeFields: ReadonlyArray<keyof SimulationState> = [
    'timeS',
    'codKgPerM3',
    'biomassKgPerM3',
    'suspendedBiomassKgPerM3',
    'attachedActiveBiofilmKgPerM2',
    'attachedInactiveBiofilmKgPerM2',
    'cumulativeCodInKg',
    'cumulativeCodOutKg',
    'cumulativeCodConsumedKg',
    'cumulativeCodElectrogenicKg',
    'cumulativeCodFaradaicKg',
    'cumulativeCodGrowthKg',
    'cumulativeCodAerobicKg',
    'cumulativeCodNonEetKg',
    'cumulativeChargeC',
    'cumulativeEnergyJ',
  ];

  for (const field of nonNegativeFields) {
    const val = raw[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      errors.push(`${label}.${field} must be a finite number >= 0`);
    }
  }
  const acclim = raw.acclimationFraction;
  if (typeof acclim !== 'number' || !Number.isFinite(acclim) || acclim < 0 || acclim > 1) {
    errors.push(`${label}.acclimationFraction must be within [0, 1]`);
  }
  const rawAccAc = raw.accumulatedAcetateCodKgPerM3;
  if (rawAccAc !== undefined) {
    const codMax = typeof raw.codKgPerM3 === 'number' && Number.isFinite(raw.codKgPerM3) ? raw.codKgPerM3 : 0;
    if (
      typeof rawAccAc !== 'number' ||
      !Number.isFinite(rawAccAc) ||
      rawAccAc < 0 ||
      rawAccAc > codMax + 1e-12
    ) {
      errors.push(`${label}.accumulatedAcetateCodKgPerM3 must be a finite number within [0, codKgPerM3]`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  const cloned = cloneSimulationState(raw as unknown as SimulationState);
  if (cloned.accumulatedAcetateCodKgPerM3 === undefined) {
    cloned.accumulatedAcetateCodKgPerM3 = 0;
  }
  return {
    valid: true,
    errors: [],
    state: cloned,
  };
}

function validateSimulationSnapshot(
  raw: unknown,
  strictCurrent: boolean,
  label = 'latestSnapshot'
): { valid: boolean; errors: string[]; snapshot?: SimulationSnapshot } {
  if (!isPlainObject(raw)) {
    return { valid: false, errors: [`${label} must be a plain object`] };
  }
  const errors: string[] = [];

  if (raw.snapshotKind !== 'reference' && raw.snapshotKind !== 'experiment') {
    errors.push(`${label}.snapshotKind must be "reference" or "experiment"`);
  }

  const stateRes = validateSimulationState(raw.state, `${label}.state`);
  if (!stateRes.valid) {
    errors.push(...stateRes.errors);
  }

  if (!isPlainObject(raw.outputs)) {
    errors.push(`${label}.outputs must be a plain object`);
  } else {
    const out = raw.outputs;
    const requiredOutputNums = [
      'voltageV',
      'currentA',
      'currentDensityApm2',
      'powerW',
      'powerDensityWpm2',
      'instantaneousCe',
      'effectiveInternalResistanceOhm',
      'reversibleVoltageV',
      'ohmicLossV',
      'anodeActivationLossV',
      'cathodeActivationLossV',
      'concentrationLossV',
    ] as const;
    for (const key of requiredOutputNums) {
      const v = out[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(`${label}.outputs.${key} must be a finite number`);
      }
    }
    if (typeof out.solverStatus !== 'string' || !VALID_SOLVER_STATUSES.has(out.solverStatus)) {
      errors.push(`${label}.outputs.solverStatus is invalid: "${String(out.solverStatus)}"`);
    }
    if (!isPlainObject(out.lossBreakdown)) {
      errors.push(`${label}.outputs.lossBreakdown must be a plain object`);
    } else {
      for (const k of [
        'reversibleVoltageV',
        'terminalVoltageV',
        'anodeActivationLossV',
        'cathodeActivationLossV',
        'ohmicLossV',
        'concentrationLossV',
        'voltageBalanceResidualV',
      ] as const) {
        if (typeof out.lossBreakdown[k] !== 'number' || !Number.isFinite(out.lossBreakdown[k])) {
          errors.push(`${label}.outputs.lossBreakdown.${k} must be a finite number`);
        }
      }
    }
    if (!isPlainObject(out.ohmicBreakdown)) {
      errors.push(`${label}.outputs.ohmicBreakdown must be a plain object`);
    } else {
      for (const k of [
        'electrolyteOhm',
        'membraneOhm',
        'electrodesOhm',
        'contactsOhm',
        'totalOhmicOhm',
      ] as const) {
        if (typeof out.ohmicBreakdown[k] !== 'number' || !Number.isFinite(out.ohmicBreakdown[k])) {
          errors.push(`${label}.outputs.ohmicBreakdown.${k} must be a finite number`);
        }
      }
    }
  }

  const requiredSnapNums = [
    'powerDensityMWPerM2',
    'codRemovalFraction',
    'coulombicEfficiency',
    'massBalanceResidualKg',
    'voltageBalanceResidualV',
    'biofilmCoverage',
    'biofilmThicknessM',
    'biofilmThicknessUm',
    'suspendedBiomassMgPerL',
    'attachedActiveBiofilmGPerM2',
    'attachedInactiveBiofilmGPerM2',
    'acclimationFraction',
    'substrateCompatibilityFactor',
    'codFluxElectrogenicKgPerS',
    'codFluxAerobicCrossoverKgPerS',
    'codFluxCompetingAnaerobicKgPerS',
    'instantaneousYieldFraction',
  ] as const;

  for (const key of requiredSnapNums) {
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${label}.${key} must be a finite number`);
    }
  }

  if (raw.warnings !== undefined) {
    if (!Array.isArray(raw.warnings) || !raw.warnings.every((w) => typeof w === 'string')) {
      errors.push(`${label}.warnings must be an array of strings`);
    }
  } else if (strictCurrent) {
    errors.push(`${label}.warnings must be an array of strings`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, errors: [], snapshot: raw as unknown as SimulationSnapshot };
}

const STRICT_HISTORY_FIELDS: readonly (keyof HistoryPoint)[] = [
  'timeS',
  'voltageV',
  'currentA',
  'currentDensityApm2',
  'powerW',
  'powerDensityWpm2',
  'codKgPerM3',
  'codRemovalFraction',
  'biomassKgPerM3',
  'biofilmCoverage',
  'biofilmThicknessUm',
  'suspendedBiomassMgPerL',
  'attachedActiveBiofilmGPerM2',
  'attachedInactiveBiofilmGPerM2',
  'acclimationFraction',
  'substrateCompatibilityFactor',
  'codFluxElectrogenicKgPerS',
  'codFluxAerobicCrossoverKgPerS',
  'codFluxCompetingAnaerobicKgPerS',
  'instantaneousYieldFraction',
  'coulombicEfficiency',
  'instantaneousCe',
  'cumulativeChargeC',
  'cumulativeEnergyJ',
] as const;

const LEGACY_CORE_HISTORY_FIELDS: readonly (keyof HistoryPoint)[] = [
  'timeS',
  'voltageV',
  'currentA',
  'powerW',
  'codKgPerM3',
  'biomassKgPerM3',
] as const;

function validateHistoryPoints(
  raw: unknown,
  strictCurrent: boolean,
  label = 'history'
): { valid: boolean; errors: string[]; history: HistoryPoint[] } {
  if (!Array.isArray(raw)) {
    return { valid: false, errors: [`${label} must be an array`], history: [] };
  }
  const errors: string[] = [];
  const requiredFields = strictCurrent ? STRICT_HISTORY_FIELDS : LEGACY_CORE_HISTORY_FIELDS;
  const validated: HistoryPoint[] = [];

  for (let i = 0; i < raw.length; i++) {
    const pt = raw[i];
    if (!isPlainObject(pt)) {
      errors.push(`${label}[${i}] must be a plain object`);
      continue;
    }
    let ptOk = true;
    for (const field of requiredFields) {
      const val = pt[field];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        errors.push(`${label}[${i}].${field} must be a finite number`);
        ptOk = false;
      }
    }
    if (typeof pt.timeS === 'number' && Number.isFinite(pt.timeS) && pt.timeS < 0) {
      errors.push(`${label}[${i}].timeS must be >= 0`);
      ptOk = false;
    }
    if (!strictCurrent && ptOk) {
      // Ensure any additional present numeric fields are finite numbers (no malformed strings/objects)
      for (const field of STRICT_HISTORY_FIELDS) {
        if (pt[field] !== undefined && (typeof pt[field] !== 'number' || !Number.isFinite(pt[field]))) {
          errors.push(`${label}[${i}].${field} must be a finite number when provided`);
          ptOk = false;
        }
      }
    }
    if (ptOk) {
      validated.push({ ...(pt as unknown as HistoryPoint) });
    }
  }

  return { valid: errors.length === 0, errors, history: validated };
}

function validateStabilizationAssessment(
  raw: unknown,
  label = 'stabilization'
): { valid: boolean; errors: string[]; stabilization?: StabilizationAssessment } {
  if (!isPlainObject(raw)) {
    return { valid: false, errors: [`${label} must be a plain object`] };
  }
  const errors: string[] = [];

  if (typeof raw.status !== 'string' || !VALID_STABILIZATION_STATUSES.has(raw.status)) {
    errors.push(`${label}.status is invalid: "${String(raw.status)}"`);
  }
  if (typeof raw.windowHours !== 'number' || !Number.isFinite(raw.windowHours) || raw.windowHours <= 0) {
    errors.push(`${label}.windowHours must be a positive finite number`);
  }

  const nullableNums = [
    'stabilizedAtTimeS',
    'voltageDriftPct',
    'powerDriftPct',
    'biomassDriftPct',
    'codDriftPct',
    'maxRelativeDriftPct',
  ] as const;
  for (const field of nullableNums) {
    const val = raw[field];
    if (val !== null && (typeof val !== 'number' || !Number.isFinite(val))) {
      errors.push(`${label}.${field} must be null or a finite number`);
    }
  }

  if (!isPlainObject(raw.criteria)) {
    errors.push(`${label}.criteria must be a plain object`);
  } else {
    const crit = raw.criteria;
    for (const k of [
      'minHours',
      'windowHours',
      'maxVoltageDriftPct',
      'maxBiomassDriftPct',
      'maxPowerDriftPct',
      'maxCodDriftPct',
      'depletedCodFraction',
    ] as const) {
      if (typeof crit[k] !== 'number' || !Number.isFinite(crit[k])) {
        errors.push(`${label}.criteria.${k} must be a finite number`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, errors: [], stabilization: raw as unknown as StabilizationAssessment };
}

/**
 * Strictly validates an array of protocol interventions, rejecting negative timestamps,
 * out-of-duration times, unsorted sequences, malformed changes, structural keys, or
 * operating parameter values that violate physical domain bounds.
 */
export function validateProtocolInterventions(
  rawInterventions: unknown,
  durationDays: ExperimentDurationDays,
  initialConfig: SimulationConfig
): { valid: boolean; errors: string[]; interventions: ProtocolIntervention[] } {
  const errors: string[] = [];
  if (!Array.isArray(rawInterventions)) {
    return { valid: false, errors: ['interventions must be an array'], interventions: [] };
  }

  const maxTimeS = durationDays * 86400;
  const validated: ProtocolIntervention[] = [];
  let prevTimeS = -1;
  let simCfg = cloneConfig(initialConfig);

  for (let i = 0; i < rawInterventions.length; i++) {
    const item = rawInterventions[i];
    if (!isPlainObject(item)) {
      errors.push(`interventions[${i}] must be a plain object`);
      continue;
    }
    const ev = item;
    if (ev.id !== undefined && typeof ev.id !== 'string') {
      errors.push(`interventions[${i}].id must be a string when provided`);
      continue;
    }
    if (ev.label !== undefined && typeof ev.label !== 'string') {
      errors.push(`interventions[${i}].label must be a string when provided`);
      continue;
    }
    const id = typeof ev.id === 'string' && ev.id.trim().length > 0 ? ev.id.trim() : `evt-${i + 1}`;
    const timeS = ev.timeS;
    if (typeof timeS !== 'number' || !Number.isFinite(timeS)) {
      errors.push(`interventions[${i}].timeS must be a finite number`);
      continue;
    }
    if (timeS < 0) {
      errors.push(`interventions[${i}].timeS (${timeS}) cannot be negative`);
      continue;
    }
    if (timeS > maxTimeS + EVENT_TIME_EPS_S) {
      errors.push(`interventions[${i}].timeS (${timeS}s) exceeds protocol duration (${maxTimeS}s)`);
      continue;
    }
    if (prevTimeS >= 0 && timeS + EVENT_TIME_EPS_S < prevTimeS) {
      errors.push(
        `interventions[${i}].timeS (${timeS}s) must be ordered monotonically (>= ${prevTimeS}s)`
      );
      continue;
    }
    if (!Array.isArray(ev.changes) || ev.changes.length === 0) {
      errors.push(`interventions[${i}].changes must be a non-empty array`);
      continue;
    }

    const cleanChanges: ConfigDiffField[] = [];
    let hasChangeError = false;
    for (let c = 0; c < ev.changes.length; c++) {
      const ch = ev.changes[c];
      if (!isPlainObject(ch)) {
        errors.push(`interventions[${i}].changes[${c}] must be a plain object`);
        hasChangeError = true;
        continue;
      }
      const key = typeof ch.key === 'string' ? ch.key : '';
      const category = ch.category;
      if (category === 'structural' || !OPERATING_INTERVENTION_KEYS.has(key)) {
        errors.push(
          `interventions[${i}].changes[${c}] key "${key}" is structural or unsupported for mid-run interventions`
        );
        hasChangeError = true;
        continue;
      }
      const currVal = ch.currentValue;
      const isValidVal =
        typeof currVal === 'number' &&
        (Number.isFinite(currVal) ||
          (key === 'externalResistanceOhm' && currVal === Number.POSITIVE_INFINITY));
      if (!isValidVal) {
        errors.push(`interventions[${i}].changes[${c}] (${key}) has invalid numeric currentValue`);
        hasChangeError = true;
        continue;
      }
      const prevVal =
        typeof ch.previousValue === 'number' ||
        typeof ch.previousValue === 'string' ||
        typeof ch.previousValue === 'boolean'
          ? ch.previousValue
          : (simCfg[key as keyof SimulationConfig] as string | number | boolean);

      cleanChanges.push({
        key,
        category: 'operating',
        previousValue: prevVal,
        currentValue: currVal,
      });
    }

    if (hasChangeError) continue;

    const cleanEv: ProtocolIntervention = {
      id,
      timeS,
      ...(typeof ev.label === 'string' && ev.label.trim().length > 0 ? { label: ev.label.trim() } : {}),
      changes: cleanChanges,
    };

    const nextCfg = applyInterventionToConfig(simCfg, cleanEv);
    const cfgCheck = validateConfig(nextCfg);
    if (!cfgCheck.valid) {
      errors.push(`interventions[${i}] produces invalid config: ${cfgCheck.errors.join('; ')}`);
      continue;
    }
    simCfg = nextCfg;
    prevTimeS = timeS;
    validated.push(cleanEv);
  }

  return {
    valid: errors.length === 0,
    errors,
    interventions: validated,
  };
}

/**
 * Parses, migrates (v0.2.0–v0.7.0 -> v0.8.0), and strictly validates an ExperimentProtocolManifest.
 * Rejects malformed JSON, invalid configs, invalid overrides, negative/unsorted/structural
 * interventions, or out-of-domain initialState without mutating active workspace state.
 */
export function validateAndMigrateProtocolManifest(
  rawJson: string,
  _fallbackConfig: SimulationConfig
): ProtocolManifestValidationResult {
  try {
    let parsed: Record<string, unknown>;
    try {
      const val = parseSimulationJson<unknown>(rawJson);
      if (!isPlainObject(val)) {
        return {
          ok: false,
          migratedFrom: null,
          migrationNotes: [],
          errors: ['manifest root must be a JSON object'],
        };
      }
      parsed = val;
    } catch {
      return {
        ok: false,
        migratedFrom: null,
        migrationNotes: [],
        errors: ['malformed JSON payload'],
      };
    }

    const errors: string[] = [];
    const migrationNotes: string[] = [];

    if (parsed.schemaVersion !== undefined && typeof parsed.schemaVersion !== 'string') {
      return {
        ok: false,
        migratedFrom: null,
        migrationNotes: [],
        errors: [`unsupported manifest schemaVersion: ${JSON.stringify(parsed.schemaVersion)}`],
      };
    }

    const rawSchema = typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : null;
    const isV08 = rawSchema === PROTOCOL_MANIFEST_SCHEMA_VERSION;
    const isLegacy = rawSchema === null || SUPPORTED_LEGACY_SCHEMAS.has(rawSchema);

    const sourceVersions: ManifestSourceVersions = {
      schemaVersion: rawSchema,
      modelVersion: typeof parsed.modelVersion === 'string' ? parsed.modelVersion : null,
      solverVersion: typeof parsed.solverVersion === 'string' ? parsed.solverVersion : null,
      catalogSchemaVersion:
        typeof parsed.catalogSchemaVersion === 'string' ? parsed.catalogSchemaVersion : null,
    };

    if (!isV08 && !isLegacy) {
      return {
        ok: false,
        migratedFrom: rawSchema,
        sourceVersions,
        migrationNotes: [],
        errors: [`unsupported manifest schemaVersion: "${String(rawSchema)}"`],
      };
    }

    // Strict physics / solver / catalog version identity validation (Issue #38):
    // NEVER silently overwrite unsupported/future versions with current versions!
    let validatedModelVersion: string = MODEL_VERSION;
    let validatedSolverVersion: string = SOLVER_VERSION;
    let validatedCatalogSchemaVersion: CatalogSchemaVersion = CATALOG_SCHEMA_VERSION;

    if (isV08) {
      if (parsed.modelVersion !== MODEL_VERSION) {
        errors.push(
          `unsupported or missing modelVersion: ${JSON.stringify(parsed.modelVersion)} (expected "${MODEL_VERSION}")`
        );
      } else {
        validatedModelVersion = parsed.modelVersion;
      }

      if (parsed.solverVersion !== SOLVER_VERSION) {
        errors.push(
          `unsupported or missing solverVersion: ${JSON.stringify(parsed.solverVersion)} (expected "${SOLVER_VERSION}")`
        );
      } else {
        validatedSolverVersion = parsed.solverVersion;
      }

      if (parsed.catalogSchemaVersion !== CATALOG_SCHEMA_VERSION) {
        errors.push(
          `unsupported or missing catalogSchemaVersion: ${JSON.stringify(parsed.catalogSchemaVersion)} (expected "${CATALOG_SCHEMA_VERSION}")`
        );
      } else {
        validatedCatalogSchemaVersion = parsed.catalogSchemaVersion;
      }

      if (parsed.units !== 'SI_canonical') {
        errors.push(
          `unsupported or missing units contract: ${JSON.stringify(parsed.units)} (expected "SI_canonical")`
        );
      }

      if (parsed.kind !== 'experiment_protocol' && parsed.kind !== 'live_reference') {
        errors.push(
          `invalid or missing protocol manifest kind: ${JSON.stringify(parsed.kind)}`
        );
      }

      if (typeof parsed.exportedAt !== 'string' || parsed.exportedAt.trim().length === 0) {
        errors.push('v0.8.0 protocol manifest requires non-empty string exportedAt');
      }
    } else {
      // Legacy manifest (v0.2.0–v0.7.0): reject unknown/future physics versions explicitly;
      // disclose non-equivalent replay under current solver if legacy lacked or had older versions.
      if (parsed.modelVersion !== undefined) {
        if (
          typeof parsed.modelVersion !== 'string' ||
          (parsed.modelVersion !== MODEL_VERSION &&
            !KNOWN_LEGACY_MODEL_VERSION_RE.test(parsed.modelVersion))
        ) {
          errors.push(`unsupported legacy modelVersion: ${JSON.stringify(parsed.modelVersion)}`);
        } else if (parsed.modelVersion !== MODEL_VERSION) {
          migrationNotes.push(
            `Original modelVersion "${parsed.modelVersion}" differs from current "${MODEL_VERSION}" (re-evaluated non-equivalently under current physics).`
          );
        }
      }
      if (parsed.solverVersion !== undefined) {
        if (
          typeof parsed.solverVersion !== 'string' ||
          (parsed.solverVersion !== SOLVER_VERSION &&
            !KNOWN_LEGACY_SOLVER_VERSION_RE.test(parsed.solverVersion))
        ) {
          errors.push(`unsupported legacy solverVersion: ${JSON.stringify(parsed.solverVersion)}`);
        } else if (parsed.solverVersion !== SOLVER_VERSION) {
          migrationNotes.push(
            `Original solverVersion "${parsed.solverVersion}" differs from current "${SOLVER_VERSION}".`
          );
        }
      }
      if (parsed.catalogSchemaVersion !== undefined) {
        if (parsed.catalogSchemaVersion !== CATALOG_SCHEMA_VERSION) {
          errors.push(
            `unsupported catalogSchemaVersion: ${JSON.stringify(parsed.catalogSchemaVersion)} (expected "${CATALOG_SCHEMA_VERSION}")`
          );
        }
      }
    }

    // Validate top-level parameterOverrides strictly as unknown (never calls .trim() on non-strings)
    let topOverrides: ExperimentParameterOverride[] | undefined;
    if (parsed.parameterOverrides !== undefined) {
      const ovRes = validateUntrustedOverrides(parsed.parameterOverrides, 'parameterOverrides');
      if (!ovRes.valid) {
        errors.push(...ovRes.errors);
      } else {
        topOverrides = ovRes.overrides;
      }
    }

    // Extract & validate t=0 initialConfig:
    // - Current v0.8.0: STRICT validation with ZERO live-workspace fallback inheritance!
    // - Legacy v0.2.0–v0.7.0: Deterministic topology-preset migration (never inherits live workspace)!
    let initialConfig: SimulationConfig | undefined;
    let initCfgValid = false;

    if (isV08) {
      if (!isPlainObject(parsed.initialConfig)) {
        errors.push('v0.8.0 manifest requires plain object initialConfig');
      } else {
        const strictInit = validateStrictCurrentSimulationConfig(
          parsed.initialConfig,
          topOverrides,
          'initialConfig'
        );
        if (!strictInit.valid || !strictInit.config) {
          errors.push(...strictInit.errors);
        } else {
          initialConfig = strictInit.config;
          initCfgValid = true;
        }
      }

      if (parsed.finalConfig !== undefined) {
        const strictFinal = validateStrictCurrentSimulationConfig(
          parsed.finalConfig,
          topOverrides,
          'finalConfig'
        );
        if (!strictFinal.valid) {
          errors.push(...strictFinal.errors);
        }
      }
    } else {
      const rawInitialCfg = isPlainObject(parsed.initialConfig)
        ? parsed.initialConfig
        : isPlainObject(parsed.config)
          ? parsed.config
          : null;

      if (!rawInitialCfg) {
        return {
          ok: false,
          migratedFrom: rawSchema,
          sourceVersions,
          migrationNotes,
          errors: [...errors, 'manifest missing initialConfig / config object'],
        };
      }

      if (
        rawInitialCfg.schemaVersion !== undefined &&
        (typeof rawInitialCfg.schemaVersion !== 'string' ||
          !SUPPORTED_CONFIG_SCHEMA_VERSIONS.has(rawInitialCfg.schemaVersion))
      ) {
        errors.push(
          `unsupported config schemaVersion: ${JSON.stringify(rawInitialCfg.schemaVersion)}`
        );
      }

      const isCurrentConfigSchema =
        rawInitialCfg.schemaVersion === CURRENT_SCHEMA_VERSION ||
        rawSchema === CURRENT_SCHEMA_VERSION;

      if (isCurrentConfigSchema) {
        // Current-schema (v0.7.0) configs MUST NOT silently backfill missing fields!
        const strictCurrentCfg = validateStrictCurrentSimulationConfig(
          rawInitialCfg,
          topOverrides,
          parsed.initialConfig !== undefined ? 'initialConfig' : 'config'
        );
        if (!strictCurrentCfg.valid || !strictCurrentCfg.config) {
          errors.push(...strictCurrentCfg.errors);
        } else {
          initialConfig = strictCurrentCfg.config;
          initCfgValid = true;
        }
      } else {
        const sanitizedRaw: Record<string, unknown> = { ...rawInitialCfg };
        if (rawInitialCfg.geometry !== undefined && !isPlainObject(rawInitialCfg.geometry)) {
          errors.push('initialConfig.geometry must be a plain object when provided');
          delete sanitizedRaw.geometry;
        }
        if (
          rawInitialCfg.customAnodeProfile !== undefined &&
          rawInitialCfg.customAnodeProfile !== null
        ) {
          const customCheck = validateCustomAnodeProfile(rawInitialCfg.customAnodeProfile, {
            fidelity:
              rawInitialCfg.fidelity === 'L0' ||
              rawInitialCfg.fidelity === 'L1' ||
              rawInitialCfg.fidelity === 'L2'
                ? rawInitialCfg.fidelity
                : 'L1',
            verifyContentHash: true,
          });
          if (!customCheck.valid) {
            errors.push(...customCheck.errors.map((e) => `initialConfig.customAnodeProfile: ${e}`));
            delete sanitizedRaw.customAnodeProfile;
          }
        }
        if (
          rawInitialCfg.customCathodeProfile !== undefined &&
          rawInitialCfg.customCathodeProfile !== null
        ) {
          const catCheck = validateCustomCathodeProfile(rawInitialCfg.customCathodeProfile, {
            verifyContentHash: true,
          });
          if (!catCheck.valid) {
            errors.push(...catCheck.errors.map((e) => `initialConfig.customCathodeProfile: ${e}`));
            delete sanitizedRaw.customCathodeProfile;
          }
        }
        if (
          rawInitialCfg.customMembraneProfile !== undefined &&
          rawInitialCfg.customMembraneProfile !== null
        ) {
          const memCheck = validateCustomMembraneProfile(rawInitialCfg.customMembraneProfile, {
            verifyContentHash: true,
          });
          if (!memCheck.valid) {
            errors.push(...memCheck.errors.map((e) => `initialConfig.customMembraneProfile: ${e}`));
            delete sanitizedRaw.customMembraneProfile;
          }
        }
        if (rawInitialCfg.researchOverrides !== undefined) {
          const cfgOvRes = validateUntrustedOverrides(
            rawInitialCfg.researchOverrides,
            'initialConfig.researchOverrides'
          );
          if (!cfgOvRes.valid) {
            errors.push(...cfgOvRes.errors);
            delete sanitizedRaw.researchOverrides;
          } else {
            sanitizedRaw.researchOverrides = cfgOvRes.overrides;
          }
        }

        const legacyTopology =
          rawInitialCfg.topology === 'dual-chamber-hcell' ? 'dual-chamber-hcell' : 'air-cathode-mfc';
        const deterministicLegacyFallback = getPresetForTopology(legacyTopology);

        if (errors.length === 0) {
          const migratedCfg = migrateSimulationConfig(
            sanitizedRaw as Partial<SimulationConfig>,
            deterministicLegacyFallback,
            topOverrides
          );
          const initCfgCheck = validateConfig(migratedCfg);
          if (!initCfgCheck.valid) {
            errors.push(...initCfgCheck.errors);
          } else {
            initialConfig = migratedCfg;
            initCfgValid = true;
          }
        }
      }
    }

    // Validate initialCondition, durationDays, seed
    const rawCondition = parsed.initialCondition;
    let initialCondition: InoculumConditionId = 'fresh';
    if (typeof rawCondition === 'string' && VALID_INOCULUM.has(rawCondition)) {
      initialCondition = rawCondition as InoculumConditionId;
    } else if (isV08 || rawCondition !== undefined) {
      errors.push(`invalid or missing initialCondition: ${JSON.stringify(rawCondition)}`);
    }

    const rawDuration = parsed.durationDays;
    let durationDays: ExperimentDurationDays = 30;
    if (typeof rawDuration === 'number' && VALID_DURATIONS.has(rawDuration)) {
      durationDays = rawDuration as ExperimentDurationDays;
    } else if (isV08 || rawDuration !== undefined) {
      errors.push(
        `invalid or missing durationDays: ${JSON.stringify(rawDuration)} (expected 7, 14, 30, or 60)`
      );
    }

    const rawSeed = parsed.seed;
    if (isV08 && (typeof rawSeed !== 'number' || !Number.isFinite(rawSeed))) {
      errors.push('v0.8.0 manifest requires a finite numeric seed');
    } else if (rawSeed !== undefined && (typeof rawSeed !== 'number' || !Number.isFinite(rawSeed))) {
      errors.push('seed must be a finite number when provided');
    } else if (typeof rawSeed === 'number' && Number.isFinite(rawSeed) && initialConfig) {
      initialConfig.seed = Math.round(rawSeed);
    }

    // Extract raw interventions early so legacy manifests without explicit t=0 initialConfig
    // can reconstruct t=0 operating values BEFORE creating initialState and validating interventions!
    const rawInterventions =
      parsed.interventions !== undefined
        ? parsed.interventions
        : parsed.events !== undefined
          ? parsed.events
          : [];

    if (
      !isV08 &&
      !parsed.initialConfig &&
      initCfgValid &&
      initialConfig &&
      Array.isArray(rawInterventions) &&
      rawInterventions.length > 0
    ) {
      const sortableEntries = rawInterventions
        .filter((ev): ev is Record<string, unknown> => isPlainObject(ev))
        .slice()
        .sort((a, b) => {
          const ta =
            typeof a.timeS === 'number' && Number.isFinite(a.timeS)
              ? a.timeS
              : Number.POSITIVE_INFINITY;
          const tb =
            typeof b.timeS === 'number' && Number.isFinite(b.timeS)
              ? b.timeS
              : Number.POSITIVE_INFINITY;
          return ta - tb;
        });
      const seenKeys = new Set<string>();
      let reconstructedAny = false;
      for (const ev of sortableEntries) {
        if (!Array.isArray(ev.changes)) continue;
        for (const ch of ev.changes) {
          if (!isPlainObject(ch)) continue;
          const key = typeof ch.key === 'string' ? ch.key : '';
          if (!key || seenKeys.has(key) || !OPERATING_INTERVENTION_KEYS.has(key)) continue;
          seenKeys.add(key);
          const rawPrev = ch.previousValue;
          const prevVal =
            rawPrev === 'Infinity' || rawPrev === '∞' ? Number.POSITIVE_INFINITY : rawPrev;
          if (
            typeof prevVal === 'number' &&
            (Number.isFinite(prevVal) ||
              (key === 'externalResistanceOhm' && prevVal === Number.POSITIVE_INFINITY))
          ) {
            const patched = applyInterventionToConfig(initialConfig, {
              id: 'reconstruct',
              timeS: 0,
              changes: [
                {
                  key: key as ProtocolIntervention['changes'][number]['key'],
                  category: 'operating',
                  previousValue: prevVal,
                  currentValue: prevVal,
                },
              ],
            });
            if (validateConfig(patched).valid) {
              Object.assign(initialConfig, patched);
              reconstructedAny = true;
            }
          }
        }
      }
      if (reconstructedAny) {
        migrationNotes.push(
          'Legacy manifest lacked explicit t=0 initialConfig; reconstructed t=0 operating values from earliest intervention records before initializing t=0 state and validating interventions.'
        );
      }
    }

    // Validate initialState when present (required on v0.8 experiment_protocol; reconstructed on legacy from t=0 initialConfig)
    let initialState: SimulationState | undefined;
    if (parsed.initialState !== undefined) {
      const stCheck = validateSimulationState(parsed.initialState, 'initialState');
      if (!stCheck.valid) {
        errors.push(...stCheck.errors);
      } else {
        initialState = stCheck.state;
      }
    } else if (isV08 && parsed.kind === 'experiment_protocol') {
      errors.push('v0.8.0 experiment_protocol manifest requires explicit initialState');
    } else if (initCfgValid && initialConfig) {
      initialState =
        parsed.kind === 'reference' || parsed.kind === 'live_reference'
          ? createDevelopedReferenceState(initialConfig)
          : createExperimentInitialState(initialConfig, initialCondition);
      migrationNotes.push(`Reconstructed t=0 initialState for inoculum "${initialCondition}".`);
    }

    // Validate interventions / legacy events against t=0 initialConfig
    let interventions: ProtocolIntervention[] = [];
    if (initCfgValid && initialConfig) {
      const ivCheck = validateProtocolInterventions(rawInterventions, durationDays, initialConfig);
      if (!ivCheck.valid) {
        errors.push(...ivCheck.errors);
      } else {
        interventions = ivCheck.interventions;
      }
    }

    // Validate optional tolerances (strict Number.isFinite checks reject NaN/Infinity!)
    let tolerances: ProtocolTolerances = DEFAULT_PROTOCOL_TOLERANCES;
    if (parsed.tolerances !== undefined) {
      if (!isPlainObject(parsed.tolerances)) {
        errors.push('tolerances must be a plain object');
      } else {
        const tol = parsed.tolerances;
        const okMaxSub =
          typeof tol.maxSubstepS === 'number' &&
          Number.isFinite(tol.maxSubstepS) &&
          tol.maxSubstepS > 0;
        const okL2Sub =
          typeof tol.l2MaxSubstepS === 'number' &&
          Number.isFinite(tol.l2MaxSubstepS) &&
          tol.l2MaxSubstepS > 0;
        const okClosure =
          typeof tol.closureTolV === 'number' &&
          Number.isFinite(tol.closureTolV) &&
          tol.closureTolV > 0;
        const okEps =
          tol.eventTimeEpsS === undefined ||
          (typeof tol.eventTimeEpsS === 'number' &&
            Number.isFinite(tol.eventTimeEpsS) &&
            tol.eventTimeEpsS > 0);
        if (!okMaxSub || !okL2Sub || !okClosure || !okEps) {
          errors.push(
            'tolerances must provide positive finite maxSubstepS, l2MaxSubstepS, closureTolV'
          );
        } else {
          tolerances = {
            maxSubstepS: tol.maxSubstepS as number,
            l2MaxSubstepS: tol.l2MaxSubstepS as number,
            closureTolV: tol.closureTolV as number,
            eventTimeEpsS:
              typeof tol.eventTimeEpsS === 'number' ? tol.eventTimeEpsS : EVENT_TIME_EPS_S,
          };
        }
      }
    }

    // Validate optional samplingPolicy (strictly reject malformed nested fields instead of silently coercing!)
    let samplingPolicy: ProtocolSamplingPolicy = DEFAULT_PROTOCOL_SAMPLING_POLICY;
    if (parsed.samplingPolicy !== undefined) {
      if (!isPlainObject(parsed.samplingPolicy)) {
        errors.push('samplingPolicy must be a plain object');
      } else {
        const sp = parsed.samplingPolicy;
        const spErrors: string[] = [];

        if (
          typeof sp.maxHistoryPoints !== 'number' ||
          !Number.isFinite(sp.maxHistoryPoints) ||
          sp.maxHistoryPoints < 10
        ) {
          spErrors.push('samplingPolicy.maxHistoryPoints must be a finite number >= 10');
        }

        let seekSamplesPerDay = DEFAULT_PROTOCOL_SAMPLING_POLICY.seekSamplesPerDay;
        if (sp.seekSamplesPerDay !== undefined) {
          if (
            typeof sp.seekSamplesPerDay !== 'number' ||
            !Number.isFinite(sp.seekSamplesPerDay) ||
            sp.seekSamplesPerDay <= 0
          ) {
            spErrors.push('samplingPolicy.seekSamplesPerDay must be a positive finite number');
          } else {
            seekSamplesPerDay = sp.seekSamplesPerDay;
          }
        }

        let seekMinSamples = DEFAULT_PROTOCOL_SAMPLING_POLICY.seekMinSamples;
        if (sp.seekMinSamples !== undefined) {
          if (
            typeof sp.seekMinSamples !== 'number' ||
            !Number.isFinite(sp.seekMinSamples) ||
            sp.seekMinSamples < 2
          ) {
            spErrors.push('samplingPolicy.seekMinSamples must be a finite number >= 2');
          } else {
            seekMinSamples = Math.round(sp.seekMinSamples);
          }
        }

        let seekMaxSamples = DEFAULT_PROTOCOL_SAMPLING_POLICY.seekMaxSamples;
        if (sp.seekMaxSamples !== undefined) {
          if (
            typeof sp.seekMaxSamples !== 'number' ||
            !Number.isFinite(sp.seekMaxSamples) ||
            sp.seekMaxSamples < 2
          ) {
            spErrors.push('samplingPolicy.seekMaxSamples must be a finite number >= 2');
          } else {
            seekMaxSamples = Math.round(sp.seekMaxSamples);
          }
        }

        let tickIntervalMs = DEFAULT_PROTOCOL_SAMPLING_POLICY.tickIntervalMs;
        if (sp.tickIntervalMs !== undefined) {
          if (
            typeof sp.tickIntervalMs !== 'number' ||
            !Number.isFinite(sp.tickIntervalMs) ||
            sp.tickIntervalMs < 16
          ) {
            spErrors.push('samplingPolicy.tickIntervalMs must be a finite number >= 16');
          } else {
            tickIntervalMs = sp.tickIntervalMs;
          }
        }

        if (spErrors.length === 0 && seekMinSamples > seekMaxSamples) {
          spErrors.push('samplingPolicy.seekMinSamples must be <= samplingPolicy.seekMaxSamples');
        }

        if (spErrors.length > 0) {
          errors.push(...spErrors);
        } else {
          samplingPolicy = {
            maxHistoryPoints: Math.min(2000, Math.round(sp.maxHistoryPoints as number)),
            seekSamplesPerDay,
            seekMinSamples,
            seekMaxSamples,
            tickIntervalMs,
          };
        }
      }
    }

    // Validate optional warnings
    if (parsed.warnings !== undefined) {
      if (!Array.isArray(parsed.warnings) || !parsed.warnings.every((w) => typeof w === 'string')) {
        errors.push('warnings must be an array of strings when provided');
      }
    }

    // Validate latestSnapshot strictly BEFORE calling snapshotToHistoryPoint!
    let validatedSnapshot: SimulationSnapshot | undefined;
    if (parsed.latestSnapshot !== undefined) {
      const snapCheck = validateSimulationSnapshot(parsed.latestSnapshot, isV08, 'latestSnapshot');
      if (!snapCheck.valid) {
        errors.push(...snapCheck.errors);
      } else {
        validatedSnapshot = snapCheck.snapshot;
      }
    } else if (isV08) {
      errors.push('v0.8.0 protocol manifest requires a valid latestSnapshot');
    }

    // Validate history strictly BEFORE calling evaluateStabilization / boundProtocolHistory!
    let incomingHistory: HistoryPoint[] = [];
    if (parsed.history !== undefined) {
      const histCheck = validateHistoryPoints(parsed.history, isV08, 'history');
      if (!histCheck.valid) {
        errors.push(...histCheck.errors);
      } else {
        incomingHistory = histCheck.history;
      }
    } else if (isV08) {
      errors.push('v0.8.0 protocol manifest requires a history array');
    }

    // Validate stabilization strictly if present
    let validatedStabilization: StabilizationAssessment | undefined;
    if (parsed.stabilization !== undefined) {
      const stabCheck = validateStabilizationAssessment(parsed.stabilization, 'stabilization');
      if (!stabCheck.valid) {
        errors.push(...stabCheck.errors);
      } else {
        validatedStabilization = stabCheck.stabilization;
      }
    }

    if (errors.length > 0 || !initialState || !initialConfig) {
      return {
        ok: false,
        migratedFrom: isV08 ? null : rawSchema,
        sourceVersions,
        migrationNotes,
        errors,
      };
    }

    if (!isV08) {
      migrationNotes.unshift(
        `Migrated legacy v${rawSchema ?? 'unknown'} manifest to protocol schema v${PROTOCOL_MANIFEST_SCHEMA_VERSION} using deterministic topology preset defaults (re-evaluated under model ${MODEL_VERSION}, solver ${SOLVER_VERSION}).`
      );
    }

    const finalConfig = resolveConfigAtTime(
      initialConfig,
      interventions,
      durationDays * 86400,
      tolerances.eventTimeEpsS ?? EVENT_TIME_EPS_S
    );

    const kind: ProtocolManifestKind =
      parsed.kind === 'live_reference' || parsed.kind === 'reference'
        ? 'live_reference'
        : 'experiment_protocol';

    const latestSnapshot: SimulationSnapshot =
      validatedSnapshot ??
      buildSnapshot(
        initialState,
        initialConfig,
        kind === 'live_reference' ? 'reference' : 'experiment'
      );

    const stabilization: StabilizationAssessment | undefined =
      validatedStabilization ??
      (incomingHistory.length >= 2
        ? evaluateStabilization(
            incomingHistory,
            finalConfig,
            undefined,
            interventions.length > 0 ? interventions[interventions.length - 1].timeS : 0
          )
        : undefined);

    const manifest = buildProtocolManifest({
      kind,
      initialConfig,
      finalConfig,
      initialCondition,
      initialState,
      durationDays,
      interventions,
      latestSnapshot,
      stabilization,
      history:
        incomingHistory.length > 0 ? incomingHistory : [snapshotToHistoryPoint(latestSnapshot)],
      samplingPolicy,
      tolerances,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
      modelVersion: validatedModelVersion,
      solverVersion: validatedSolverVersion,
      catalogSchemaVersion: validatedCatalogSchemaVersion,
    });

    return {
      ok: true,
      manifest,
      migratedFrom: isV08 ? null : (rawSchema ?? 'legacy'),
      sourceVersions,
      migrationNotes,
      errors: [],
    };
  } catch (err) {
    return {
      ok: false,
      migratedFrom: null,
      migrationNotes: [],
      errors: [err instanceof Error ? err.message : 'unexpected manifest validation error'],
    };
  }
}
