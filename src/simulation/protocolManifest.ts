import { CATALOG_SCHEMA_VERSION } from '../data/catalogs/materials.ts';
import type {
  CatalogSchemaVersion,
  ExperimentParameterOverride,
  ManifestCatalogProvenance,
} from '../data/catalogs/provenance.ts';
import { validateExperimentParameterOverride } from '../data/catalogs/provenance.ts';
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
import { migrateSimulationConfig, parseSimulationJson } from './serialization.ts';
import type {
  ConfigDiffField,
  ExperimentDurationDays,
  ExperimentEvent,
  HistoryPoint,
  InoculumConditionId,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
  StabilizationAssessment,
} from './types.ts';

export const PROTOCOL_MANIFEST_SCHEMA_VERSION = '0.8.0' as const;
export type ProtocolManifestSchemaVersion = typeof PROTOCOL_MANIFEST_SCHEMA_VERSION;

// 0.9.0: separator thickness law + A_mem = A_c (Air-Cathode), Nafion 117 k_O2 corrected to Kim et al. 2007 (Issue #23)
export const MODEL_VERSION = 'mfc-lab-model-0.9.0' as const;
export const SOLVER_VERSION = 'rk4-l1-fvm40-l2-v0.8.0' as const;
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

export interface ProtocolManifestValidationResult {
  readonly ok: boolean;
  readonly manifest?: ExperimentProtocolManifest;
  readonly migratedFrom: string | null;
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
    modelVersion: MODEL_VERSION,
    solverVersion: SOLVER_VERSION,
    catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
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

function validateSimulationState(raw: unknown): { valid: boolean; errors: string[]; state?: SimulationState } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['initialState must be an object'] };
  }
  const s = raw as Record<string, unknown>;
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
    const val = s[field];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      errors.push(`initialState.${field} must be a finite number >= 0`);
    }
  }
  const acclim = s.acclimationFraction;
  if (typeof acclim !== 'number' || !Number.isFinite(acclim) || acclim < 0 || acclim > 1) {
    errors.push('initialState.acclimationFraction must be within [0, 1]');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return { valid: true, errors: [], state: cloneSimulationState(s as unknown as SimulationState) };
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
    if (!item || typeof item !== 'object') {
      errors.push(`interventions[${i}] must be an object`);
      continue;
    }
    const ev = item as Record<string, unknown>;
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
      const ch = ev.changes[c] as Record<string, unknown> | null;
      if (!ch || typeof ch !== 'object') {
        errors.push(`interventions[${i}].changes[${c}] must be an object`);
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
  fallbackConfig: SimulationConfig
): ProtocolManifestValidationResult {
  let parsed: Record<string, unknown>;
  try {
    const val = parseSimulationJson<unknown>(rawJson);
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      return {
        ok: false,
        migratedFrom: null,
        migrationNotes: [],
        errors: ['manifest root must be a JSON object'],
      };
    }
    parsed = val as Record<string, unknown>;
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
  const rawSchema = typeof parsed.schemaVersion === 'string' ? parsed.schemaVersion : null;

  const isV08 = rawSchema === PROTOCOL_MANIFEST_SCHEMA_VERSION;
  const isLegacy = rawSchema === null || SUPPORTED_LEGACY_SCHEMAS.has(rawSchema);

  if (!isV08 && !isLegacy) {
    return {
      ok: false,
      migratedFrom: rawSchema,
      migrationNotes: [],
      errors: [`unsupported manifest schemaVersion: "${String(rawSchema)}"`],
    };
  }

  if (isV08) {
    if (parsed.units !== undefined && parsed.units !== 'SI_canonical') {
      errors.push(`unsupported units contract: "${String(parsed.units)}" (expected "SI_canonical")`);
    }
    if (
      parsed.kind !== undefined &&
      parsed.kind !== 'experiment_protocol' &&
      parsed.kind !== 'live_reference'
    ) {
      errors.push(`invalid protocol manifest kind: "${String(parsed.kind)}"`);
    }
  }

  // Validate top-level parameterOverrides if present
  let topOverrides: ExperimentParameterOverride[] | undefined;
  if (parsed.parameterOverrides !== undefined) {
    if (!Array.isArray(parsed.parameterOverrides)) {
      errors.push('parameterOverrides must be an array when provided');
    } else {
      topOverrides = [];
      for (const ov of parsed.parameterOverrides) {
        const ovErrs = validateExperimentParameterOverride(ov as ExperimentParameterOverride);
        if (ovErrs.length > 0) {
          errors.push(...ovErrs);
        } else {
          topOverrides.push(ov as ExperimentParameterOverride);
        }
      }
    }
  }

  // Extract t=0 initialConfig (preferring explicit initialConfig; falling back to legacy config)
  const rawInitialCfg =
    parsed.initialConfig && typeof parsed.initialConfig === 'object'
      ? (parsed.initialConfig as Partial<SimulationConfig>)
      : parsed.config && typeof parsed.config === 'object'
        ? (parsed.config as Partial<SimulationConfig>)
        : null;

  if (!rawInitialCfg) {
    return {
      ok: false,
      migratedFrom: isV08 ? null : rawSchema,
      migrationNotes: [],
      errors: ['manifest missing initialConfig / config object'],
    };
  }

  const initialConfig = migrateSimulationConfig(rawInitialCfg, fallbackConfig, topOverrides);
  const initCfgCheck = validateConfig(initialConfig);
  if (!initCfgCheck.valid) {
    errors.push(...initCfgCheck.errors);
  }

  const rawCondition = parsed.initialCondition;
  const initialCondition: InoculumConditionId =
    typeof rawCondition === 'string' && VALID_INOCULUM.has(rawCondition)
      ? (rawCondition as InoculumConditionId)
      : 'fresh';
  if (rawCondition !== undefined && (typeof rawCondition !== 'string' || !VALID_INOCULUM.has(rawCondition))) {
    errors.push(`invalid initialCondition: "${String(rawCondition)}"`);
  }

  const rawDuration = parsed.durationDays;
  const durationDays: ExperimentDurationDays =
    typeof rawDuration === 'number' && VALID_DURATIONS.has(rawDuration)
      ? (rawDuration as ExperimentDurationDays)
      : 30;
  if (rawDuration !== undefined && (typeof rawDuration !== 'number' || !VALID_DURATIONS.has(rawDuration))) {
    errors.push(`invalid durationDays: "${String(rawDuration)}" (expected 7, 14, 30, or 60)`);
  }

  const rawSeed = parsed.seed;
  if (rawSeed !== undefined && (typeof rawSeed !== 'number' || !Number.isFinite(rawSeed))) {
    errors.push('seed must be a finite number when provided');
  } else if (typeof rawSeed === 'number' && Number.isFinite(rawSeed)) {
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

  if (!isV08 && !parsed.initialConfig && initCfgCheck.valid && Array.isArray(rawInterventions) && rawInterventions.length > 0) {
    const sortableEntries = rawInterventions
      .filter((ev): ev is Record<string, unknown> => Boolean(ev) && typeof ev === 'object')
      .slice()
      .sort((a, b) => {
        const ta = typeof a.timeS === 'number' && Number.isFinite(a.timeS) ? a.timeS : Number.POSITIVE_INFINITY;
        const tb = typeof b.timeS === 'number' && Number.isFinite(b.timeS) ? b.timeS : Number.POSITIVE_INFINITY;
        return ta - tb;
      });
    const seenKeys = new Set<string>();
    let reconstructedAny = false;
    for (const ev of sortableEntries) {
      if (!Array.isArray(ev.changes)) continue;
      for (const ch of ev.changes) {
        if (!ch || typeof ch !== 'object') continue;
        const rec = ch as Record<string, unknown>;
        const key = typeof rec.key === 'string' ? rec.key : '';
        if (!key || seenKeys.has(key) || !OPERATING_INTERVENTION_KEYS.has(key)) continue;
        seenKeys.add(key);
        const rawPrev = rec.previousValue;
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
    const stCheck = validateSimulationState(parsed.initialState);
    if (!stCheck.valid) {
      errors.push(...stCheck.errors);
    } else {
      initialState = stCheck.state;
    }
  } else if (isV08 && parsed.kind === 'experiment_protocol') {
    errors.push('v0.8.0 experiment_protocol manifest requires explicit initialState');
  } else if (initCfgCheck.valid) {
    initialState =
      parsed.kind === 'reference' || parsed.kind === 'live_reference'
        ? createDevelopedReferenceState(initialConfig)
        : createExperimentInitialState(initialConfig, initialCondition);
    migrationNotes.push(`Reconstructed t=0 initialState for inoculum "${initialCondition}".`);
  }

  // Validate interventions / legacy events against the reconstructed t=0 initialConfig
  let interventions: ProtocolIntervention[] = [];
  if (initCfgCheck.valid) {
    const ivCheck = validateProtocolInterventions(rawInterventions, durationDays, initialConfig);
    if (!ivCheck.valid) {
      errors.push(...ivCheck.errors);
    } else {
      interventions = ivCheck.interventions;
    }
  }

  // Validate optional tolerances
  let tolerances: ProtocolTolerances = DEFAULT_PROTOCOL_TOLERANCES;
  if (parsed.tolerances !== undefined) {
    const tol = parsed.tolerances as Record<string, unknown> | null;
    if (
      !tol ||
      typeof tol !== 'object' ||
      typeof tol.maxSubstepS !== 'number' ||
      tol.maxSubstepS <= 0 ||
      typeof tol.l2MaxSubstepS !== 'number' ||
      tol.l2MaxSubstepS <= 0 ||
      typeof tol.closureTolV !== 'number' ||
      tol.closureTolV <= 0
    ) {
      errors.push('tolerances must provide positive finite maxSubstepS, l2MaxSubstepS, closureTolV');
    } else {
      tolerances = {
        maxSubstepS: tol.maxSubstepS,
        l2MaxSubstepS: tol.l2MaxSubstepS,
        closureTolV: tol.closureTolV,
        eventTimeEpsS:
          typeof tol.eventTimeEpsS === 'number' && tol.eventTimeEpsS > 0
            ? tol.eventTimeEpsS
            : EVENT_TIME_EPS_S,
      };
    }
  }

  // Validate optional samplingPolicy
  let samplingPolicy: ProtocolSamplingPolicy = DEFAULT_PROTOCOL_SAMPLING_POLICY;
  if (parsed.samplingPolicy !== undefined) {
    const sp = parsed.samplingPolicy as Record<string, unknown> | null;
    if (
      !sp ||
      typeof sp !== 'object' ||
      typeof sp.maxHistoryPoints !== 'number' ||
      sp.maxHistoryPoints < 10
    ) {
      errors.push('samplingPolicy.maxHistoryPoints must be >= 10');
    } else {
      samplingPolicy = {
        maxHistoryPoints: Math.min(2000, Math.round(sp.maxHistoryPoints)),
        seekSamplesPerDay:
          typeof sp.seekSamplesPerDay === 'number' && sp.seekSamplesPerDay > 0
            ? sp.seekSamplesPerDay
            : DEFAULT_PROTOCOL_SAMPLING_POLICY.seekSamplesPerDay,
        seekMinSamples:
          typeof sp.seekMinSamples === 'number' && sp.seekMinSamples >= 2
            ? Math.round(sp.seekMinSamples)
            : DEFAULT_PROTOCOL_SAMPLING_POLICY.seekMinSamples,
        seekMaxSamples:
          typeof sp.seekMaxSamples === 'number' && sp.seekMaxSamples >= 2
            ? Math.round(sp.seekMaxSamples)
            : DEFAULT_PROTOCOL_SAMPLING_POLICY.seekMaxSamples,
        tickIntervalMs:
          typeof sp.tickIntervalMs === 'number' && sp.tickIntervalMs >= 16
            ? sp.tickIntervalMs
            : DEFAULT_PROTOCOL_SAMPLING_POLICY.tickIntervalMs,
      };
    }
  }

  if (errors.length > 0 || !initialState) {
    return {
      ok: false,
      migratedFrom: isV08 ? null : rawSchema,
      migrationNotes,
      errors,
    };
  }

  if (!isV08) {
    migrationNotes.unshift(
      `Migrated legacy v${rawSchema ?? 'unknown'} manifest to protocol schema v${PROTOCOL_MANIFEST_SCHEMA_VERSION}.`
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

  const incomingHistory = Array.isArray(parsed.history)
    ? (parsed.history as HistoryPoint[])
    : [];

  const latestSnapshot: SimulationSnapshot =
    parsed.latestSnapshot && typeof parsed.latestSnapshot === 'object'
      ? (parsed.latestSnapshot as SimulationSnapshot)
      : buildSnapshot(
          initialState,
          initialConfig,
          kind === 'live_reference' ? 'reference' : 'experiment'
        );

  const stabilization: StabilizationAssessment | undefined =
    parsed.stabilization && typeof parsed.stabilization === 'object'
      ? (parsed.stabilization as StabilizationAssessment)
      : incomingHistory.length >= 2
        ? evaluateStabilization(
            incomingHistory,
            finalConfig,
            undefined,
            interventions.length > 0 ? interventions[interventions.length - 1].timeS : 0
          )
        : undefined;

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
  });

  return {
    ok: true,
    manifest,
    migratedFrom: isV08 ? null : (rawSchema ?? 'legacy'),
    migrationNotes,
    errors: [],
  };
}
