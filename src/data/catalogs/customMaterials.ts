/**
 * Local-First Custom Electrode Material Workbench Contract (GitHub Issue #45, AGENTS.md §3)
 *
 * Scientific & reproducibility guarantees:
 * 1. Immutable revisions: every edit mints a new revision with monotonic `revisionNumber`,
 *    deterministic `contentHash`, `revisionId`, `parentRevisionId`, and `createdAtUtc`.
 *    Editing or archiving a profile NEVER rewrites historical runs, manifests, or calibration reports.
 * 2. Strict `unknown !== 0`: solver-active parameters marked `status: 'unknown'` MUST have
 *    `value: null`. Without an explicit user-chosen `fallbackReferenceAnodeId`, missing solver-active
 *    parameters fail validation explicitly instead of silently evaluating as 0. When a fallback
 *    reference is explicitly selected, every inherited unknown parameter is disclosed by name.
 * 3. Strict characterization quarantine: precursor/feedstock, pyrolysis temperature/atmosphere,
 *    activation treatment, N₂ BET surface area [m²/g], Raman I_D/I_G, elemental composition,
 *    wettability, and lab notes are strictly information-only and NEVER couple into solver outputs.
 * 4. Local-first privacy: stored only in browser localStorage (with safe fallback in Workers/SSR/tests).
 *    Zero backend uploads and zero private lab data committed.
 */

import type { ValueProvenanceStatus } from './provenance.ts';

export const CUSTOM_MATERIAL_SCHEMA_VERSION = '1.0.0' as const;
export type CustomMaterialSchemaVersion = typeof CUSTOM_MATERIAL_SCHEMA_VERSION;

export const CUSTOM_MATERIAL_EXPORT_TYPE = 'mfc-lab-custom-anode-library' as const;
export const CUSTOM_ANODE_STORAGE_KEY = 'mfc-lab-custom-anodes-v1';
export const CUSTOM_ANODE_ID_PREFIX = 'custom-anode:';

export const CUSTOM_ANODE_THICKNESS_MIN_M = 0.00015; // 0.15 mm (encompasses 0.19 mm carbon paper)
export const CUSTOM_ANODE_THICKNESS_MAX_M = 0.03; // 30 mm

export type CustomAnodeStructureClass =
  | 'planar'
  | 'cloth'
  | 'felt'
  | 'paper'
  | 'brush'
  | 'granular'
  | 'foam'
  | 'coated';

export const VALID_CUSTOM_STRUCTURE_CLASSES: readonly CustomAnodeStructureClass[] = [
  'planar',
  'cloth',
  'felt',
  'paper',
  'brush',
  'granular',
  'foam',
  'coated',
] as const;

export type CustomAnodeThicknessBasis =
  | 'dry_nominal'
  | 'wet_uncompressed'
  | 'compressed_in_cell';

export const VALID_CUSTOM_THICKNESS_BASES: readonly CustomAnodeThicknessBasis[] = [
  'dry_nominal',
  'wet_uncompressed',
  'compressed_in_cell',
] as const;

export type CustomAnodeThicknessMode = 'fixed' | 'adjustable';

export type CustomParameterStatus =
  | 'measured'
  | 'fitted'
  | 'assumed'
  | 'illustrative'
  | 'unknown';

export const VALID_CUSTOM_PARAMETER_STATUSES: readonly CustomParameterStatus[] = [
  'measured',
  'fitted',
  'assumed',
  'illustrative',
  'unknown',
] as const;

/**
 * Exact set of built-in anode IDs in ANODE_MATERIALS (verified by catalog-provenance.test.ts
 * to stay 100% synchronized with `src/data/catalogs/materials.ts` without circular imports).
 */
export const BUILT_IN_ANODE_MATERIAL_IDS: readonly string[] = [
  'carbon-cloth',
  'graphite-brush',
  'carbon-felt',
  'gac',
  'carbon-paper',
  'graphite-plate',
  'stainless-mesh',
  'cnt-mat',
  'graphene-foam',
  'nickel-silicide-nanowire',
  'mxene-tic',
  'biochar',
  'pedot-pss',
  'pani-cnt-sponge',
  'pda-fe3o4-cf',
  'durian-shell-ppy',
  'nickel-foam',
  'iron-oxide',
  'graphene-oxide',
] as const;

const BUILT_IN_ANODE_ID_SET: ReadonlySet<string> = new Set(BUILT_IN_ANODE_MATERIAL_IDS);

export function isBuiltInAnodeId(id: string): boolean {
  return BUILT_IN_ANODE_ID_SET.has(id);
}

export function isCustomAnodeId(id: string): boolean {
  return typeof id === 'string' && id.startsWith(CUSTOM_ANODE_ID_PREFIX);
}

export interface CustomAnodeQuantity<TUnit extends string = string> {
  /** Numeric value in canonical SI unit, or strictly `null` when `status === 'unknown'`. */
  readonly value: number | null;
  /** Canonical case-sensitive SI unit string. */
  readonly unit: TUnit;
  /** Explicit epistemic status distinguishing measured, fitted, assumed, illustrative, and unknown. */
  readonly status: CustomParameterStatus;
  /** Physical measurement / normalization basis (never conflates BET, projected area, or bulk σ). */
  readonly basis: string;
  /** Source reference, lab log entry, or justification (required when status !== 'unknown'). */
  readonly source: string;
  /** Measurement or estimation method (e.g. 'EIS', 'CV', '4-point probe', 'Micrometer'). */
  readonly method?: string;
  /** Measurement conditions (temperature, pH, electrolyte, compression). */
  readonly conditions?: string;
  /** Optional ± standard uncertainty in the same unit. */
  readonly uncertainty?: number;
  /** Optional documented [min, max] range in the same unit (wired into L2 uncertainty LHS if present). */
  readonly range?: readonly [number, number];
  /** Optional note or caveat. */
  readonly note?: string;
}

export type CustomAnodeSolverParamKey =
  | 'exchangeCurrentDensityApm2'
  | 'transferCoefficientAlpha'
  | 'bioAccessibleAreaFactor'
  | 'areaSpecificResistanceOhmM2'
  | 'contactResistanceOhmM2'
  | 'porosity'
  | 'tortuosity'
  | 'volumetricSurfaceAreaM2PerM3'
  | 'effectiveSolidConductivitySPerM'
  | 'referenceThicknessM';

export interface CustomAnodeSolverParamDomain {
  readonly key: CustomAnodeSolverParamKey;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly basis: string;
  readonly activeInL1: boolean;
  readonly activeInL2: boolean;
}

export const CUSTOM_ANODE_SOLVER_PARAM_DOMAINS: Readonly<
  Record<CustomAnodeSolverParamKey, CustomAnodeSolverParamDomain>
> = {
  exchangeCurrentDensityApm2: {
    key: 'exchangeCurrentDensityApm2',
    unit: 'A/m²',
    min: 1e-6,
    max: 10.0,
    basis: 'projected_area',
    activeInL1: true,
    activeInL2: true,
  },
  transferCoefficientAlpha: {
    key: 'transferCoefficientAlpha',
    unit: '1',
    min: 0.05,
    max: 0.95,
    basis: 'kinetic_apparent',
    activeInL1: true,
    activeInL2: true,
  },
  bioAccessibleAreaFactor: {
    key: 'bioAccessibleAreaFactor',
    unit: '1',
    min: 0.5,
    max: 12.0,
    basis: 'bio_accessible_ratio',
    activeInL1: true,
    activeInL2: true,
  },
  areaSpecificResistanceOhmM2: {
    key: 'areaSpecificResistanceOhmM2',
    unit: 'Ω·m²',
    min: 1e-6,
    max: 0.05,
    basis: 'projected_area',
    activeInL1: true,
    activeInL2: true,
  },
  contactResistanceOhmM2: {
    key: 'contactResistanceOhmM2',
    unit: 'Ω·m²',
    min: 0,
    max: 0.05,
    basis: 'projected_area',
    activeInL1: true,
    activeInL2: true,
  },
  porosity: {
    key: 'porosity',
    unit: '1',
    min: 0,
    max: 0.99,
    basis: 'porous_void_fraction',
    activeInL1: false,
    activeInL2: true,
  },
  tortuosity: {
    key: 'tortuosity',
    unit: '1',
    min: 1.0,
    max: 10.0,
    basis: 'porous_void_fraction',
    activeInL1: false,
    activeInL2: true,
  },
  volumetricSurfaceAreaM2PerM3: {
    key: 'volumetricSurfaceAreaM2PerM3',
    unit: 'm²/m³',
    min: 0,
    max: 100000,
    basis: 'volumetric_electrode',
    activeInL1: false,
    activeInL2: true,
  },
  effectiveSolidConductivitySPerM: {
    key: 'effectiveSolidConductivitySPerM',
    unit: 'S/m',
    min: 0.05,
    max: 50000,
    basis: 'effective_porous_wet',
    activeInL1: false,
    activeInL2: true,
  },
  referenceThicknessM: {
    key: 'referenceThicknessM',
    unit: 'm',
    min: CUSTOM_ANODE_THICKNESS_MIN_M,
    max: CUSTOM_ANODE_THICKNESS_MAX_M,
    basis: 'wet_uncompressed',
    activeInL1: true,
    activeInL2: true,
  },
} as const;

export const CUSTOM_ANODE_SOLVER_PARAM_KEYS: readonly CustomAnodeSolverParamKey[] = Object.keys(
  CUSTOM_ANODE_SOLVER_PARAM_DOMAINS
) as CustomAnodeSolverParamKey[];

export interface CustomAnodeSolverParameters {
  readonly exchangeCurrentDensityApm2: CustomAnodeQuantity<'A/m²'>;
  readonly transferCoefficientAlpha: CustomAnodeQuantity<'1'>;
  readonly bioAccessibleAreaFactor: CustomAnodeQuantity<'1'>;
  readonly areaSpecificResistanceOhmM2: CustomAnodeQuantity<'Ω·m²'>;
  readonly contactResistanceOhmM2: CustomAnodeQuantity<'Ω·m²'>;
  readonly porosity: CustomAnodeQuantity<'1'>;
  readonly tortuosity: CustomAnodeQuantity<'1'>;
  readonly volumetricSurfaceAreaM2PerM3: CustomAnodeQuantity<'m²/m³'>;
  readonly effectiveSolidConductivitySPerM: CustomAnodeQuantity<'S/m'>;
  readonly referenceThicknessM: CustomAnodeQuantity<'m'>;
  readonly thicknessMode: CustomAnodeThicknessMode;
  readonly thicknessBasis: CustomAnodeThicknessBasis;
  readonly adjustableThicknessRangeM: readonly [number, number] | null;
}

/**
 * Strictly information-only material characterization metadata.
 * NEVER read by L0, L1, L2, sweeps, or uncertainty solvers (zero invented BET or precursor coupling!).
 */
export interface CustomAnodeCharacterizationMetadata {
  readonly precursor?: string;
  readonly batchId?: string;
  readonly variantLabel?: string;
  readonly pyrolysisTempC?: number | null;
  readonly pyrolysisAtmosphere?: string;
  readonly activationTreatment?: string;
  /** Informational N₂ BET area [m²/g] — strictly quarantined from solver equations. */
  readonly betSpecificAreaM2PerG?: CustomAnodeQuantity<'m²/g'>;
  readonly ramanIdIgRatio?: number | null;
  readonly elementalComposition?: string;
  readonly wettabilityContactAngleDeg?: number | null;
  readonly bulkDensityKgPerM3?: number | null;
  readonly measurementConditions?: string;
  readonly sourceCitationOrLink?: string;
  readonly labNotes?: string;
}

/**
 * Immutable revision of a user-defined Air-Cathode custom anode profile.
 * Embedded inline on `SimulationConfig.customAnodeProfile` so historical runs, manifests,
 * workers, and calibration signatures stay 100% immutable even after subsequent edits or archiving.
 */
export interface CustomAnodeProfileRevision {
  readonly schemaVersion: CustomMaterialSchemaVersion;
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly contentHash: string;
  readonly parentRevisionId: string | null;
  readonly createdAtUtc: string;
  readonly archived: boolean;
  readonly name: string;
  readonly sampleCode?: string;
  readonly structureClass: CustomAnodeStructureClass;
  readonly color: string;
  readonly isIllustrativeTemplate?: boolean;
  /**
   * Explicit opt-in built-in reference anode ID for inheriting any solver parameter marked `unknown`.
   * `null` enforces strict blocking: unknown solver parameters cannot run (unknown !== 0).
   */
  readonly fallbackReferenceAnodeId: string | null;
  readonly solverParameters: CustomAnodeSolverParameters;
  readonly characterization: CustomAnodeCharacterizationMetadata;
}

export interface CustomAnodeProfileDraft {
  readonly name: string;
  readonly sampleCode?: string;
  readonly structureClass: CustomAnodeStructureClass;
  readonly color: string;
  readonly isIllustrativeTemplate?: boolean;
  readonly fallbackReferenceAnodeId: string | null;
  readonly solverParameters: CustomAnodeSolverParameters;
  readonly characterization: CustomAnodeCharacterizationMetadata;
}

export interface CustomAnodeProfileHistory {
  readonly profileId: string;
  readonly archived: boolean;
  readonly latestRevisionId: string;
  readonly revisions: readonly CustomAnodeProfileRevision[];
}

export interface CustomAnodeLibraryStore {
  readonly schemaVersion: CustomMaterialSchemaVersion;
  readonly profiles: Readonly<Record<string, CustomAnodeProfileHistory>>;
}

export interface CustomInheritedParameterDisclosure {
  readonly key: CustomAnodeSolverParamKey;
  readonly inheritedValue: number;
  readonly unit: string;
  readonly fromReferenceId: string;
  readonly fromReferenceName: string;
}

export interface CustomAnodeValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly missingUnknownParams: readonly CustomAnodeSolverParamKey[];
  readonly inheritedUnknownParams: readonly CustomAnodeSolverParamKey[];
}

export function mapCustomStatusToCatalogStatus(
  status: CustomParameterStatus
): ValueProvenanceStatus {
  if (status === 'assumed') return 'illustrative';
  return status;
}

export function makeCustomUnknownQuantity<TUnit extends string>(
  unit: TUnit,
  basis: string,
  note = 'Unknown — not measured yet (unknown is never treated as 0).'
): CustomAnodeQuantity<TUnit> {
  return {
    value: null,
    unit,
    status: 'unknown',
    basis,
    source: '',
    note,
  };
}

export function makeCustomQuantity<TUnit extends string>(params: {
  value: number;
  unit: TUnit;
  status: Exclude<CustomParameterStatus, 'unknown'>;
  basis: string;
  source: string;
  method?: string;
  conditions?: string;
  uncertainty?: number;
  range?: readonly [number, number];
  note?: string;
}): CustomAnodeQuantity<TUnit> {
  return {
    value: params.value,
    unit: params.unit,
    status: params.status,
    basis: params.basis,
    source: params.source,
    ...(params.method !== undefined && params.method.trim().length > 0
      ? { method: params.method }
      : {}),
    ...(params.conditions !== undefined && params.conditions.trim().length > 0
      ? { conditions: params.conditions }
      : {}),
    ...(params.uncertainty !== undefined ? { uncertainty: params.uncertainty } : {}),
    ...(params.range !== undefined ? { range: [params.range[0], params.range[1]] as const } : {}),
    ...(params.note !== undefined && params.note.trim().length > 0 ? { note: params.note } : {}),
  };
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && Object.is(value, -0)) return 0;
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForHash(item));
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      out[key] = canonicalizeForHash(v);
    }
  }
  return out;
}

/**
 * Deterministic 64-bit hex content hash (dual FNV-1a 32-bit lanes) over canonical sorted JSON.
 * Pure, synchronous, zero external crypto dependency (works identically in browser, Worker, Node).
 */
export function computeDeterministicHexHash(payload: unknown): string {
  const str = JSON.stringify(canonicalizeForHash(payload));
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}

export function computeCustomAnodeContentHash(draft: CustomAnodeProfileDraft): string {
  return computeDeterministicHexHash({
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    name: draft.name.trim(),
    sampleCode: draft.sampleCode?.trim() || undefined,
    structureClass: draft.structureClass,
    color: draft.color.trim().toLowerCase(),
    isIllustrativeTemplate: Boolean(draft.isIllustrativeTemplate),
    fallbackReferenceAnodeId: draft.fallbackReferenceAnodeId ?? null,
    solverParameters: draft.solverParameters,
    characterization: draft.characterization,
  });
}

function slugifyProfileId(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base.length > 0 ? base : 'material';
}

function cloneQuantity<TUnit extends string>(
  q: CustomAnodeQuantity<TUnit>
): CustomAnodeQuantity<TUnit> {
  return {
    ...q,
    ...(q.range ? { range: [q.range[0], q.range[1]] as const } : {}),
  };
}

export function cloneCustomAnodeProfile(
  profile: CustomAnodeProfileRevision
): CustomAnodeProfileRevision {
  const sp = profile.solverParameters;
  const ch = profile.characterization;
  return {
    ...profile,
    solverParameters: {
      exchangeCurrentDensityApm2: cloneQuantity(sp.exchangeCurrentDensityApm2),
      transferCoefficientAlpha: cloneQuantity(sp.transferCoefficientAlpha),
      bioAccessibleAreaFactor: cloneQuantity(sp.bioAccessibleAreaFactor),
      areaSpecificResistanceOhmM2: cloneQuantity(sp.areaSpecificResistanceOhmM2),
      contactResistanceOhmM2: cloneQuantity(sp.contactResistanceOhmM2),
      porosity: cloneQuantity(sp.porosity),
      tortuosity: cloneQuantity(sp.tortuosity),
      volumetricSurfaceAreaM2PerM3: cloneQuantity(sp.volumetricSurfaceAreaM2PerM3),
      effectiveSolidConductivitySPerM: cloneQuantity(sp.effectiveSolidConductivitySPerM),
      referenceThicknessM: cloneQuantity(sp.referenceThicknessM),
      thicknessMode: sp.thicknessMode,
      thicknessBasis: sp.thicknessBasis,
      adjustableThicknessRangeM: sp.adjustableThicknessRangeM
        ? [sp.adjustableThicknessRangeM[0], sp.adjustableThicknessRangeM[1]]
        : null,
    },
    characterization: {
      ...ch,
      ...(ch.betSpecificAreaM2PerG
        ? { betSpecificAreaM2PerG: cloneQuantity(ch.betSpecificAreaM2PerG) }
        : {}),
    },
  };
}

/**
 * Mints Revision 1 of a new custom Air-Cathode anode profile with a stable unique ID
 * (`custom-anode:<slug>-<hash8>`) and deterministic revision hash.
 */
export function createCustomAnodeProfile(
  draft: CustomAnodeProfileDraft,
  options?: { readonly profileId?: string; readonly createdAtUtc?: string }
): CustomAnodeProfileRevision {
  const normalizedDraft: CustomAnodeProfileDraft = {
    name: draft.name.trim(),
    ...(draft.sampleCode?.trim() ? { sampleCode: draft.sampleCode.trim() } : {}),
    structureClass: draft.structureClass,
    color: draft.color.trim().toLowerCase(),
    ...(draft.isIllustrativeTemplate ? { isIllustrativeTemplate: true } : {}),
    fallbackReferenceAnodeId: draft.fallbackReferenceAnodeId ?? null,
    solverParameters: draft.solverParameters,
    characterization: draft.characterization,
  };
  const contentHash = computeCustomAnodeContentHash(normalizedDraft);
  const createdAtUtc = options?.createdAtUtc ?? new Date().toISOString();
  const profileId =
    options?.profileId && isCustomAnodeId(options.profileId)
      ? options.profileId
      : `${CUSTOM_ANODE_ID_PREFIX}${slugifyProfileId(normalizedDraft.name)}-${contentHash.slice(0, 6)}`;
  const revisionNumber = 1;
  const revisionId = `rev-${revisionNumber}-${contentHash.slice(0, 8)}`;

  return cloneCustomAnodeProfile({
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    profileId,
    revisionId,
    revisionNumber,
    contentHash,
    parentRevisionId: null,
    createdAtUtc,
    archived: false,
    ...normalizedDraft,
  });
}

/**
 * Mints a new immutable revision from `previous` without mutating `previous`.
 */
export function createCustomAnodeRevision(
  previous: CustomAnodeProfileRevision,
  nextDraft: CustomAnodeProfileDraft,
  options?: { readonly createdAtUtc?: string }
): CustomAnodeProfileRevision {
  const normalizedDraft: CustomAnodeProfileDraft = {
    name: nextDraft.name.trim(),
    ...(nextDraft.sampleCode?.trim() ? { sampleCode: nextDraft.sampleCode.trim() } : {}),
    structureClass: nextDraft.structureClass,
    color: nextDraft.color.trim().toLowerCase(),
    ...(nextDraft.isIllustrativeTemplate ? { isIllustrativeTemplate: true } : {}),
    fallbackReferenceAnodeId: nextDraft.fallbackReferenceAnodeId ?? null,
    solverParameters: nextDraft.solverParameters,
    characterization: nextDraft.characterization,
  };
  const contentHash = computeCustomAnodeContentHash(normalizedDraft);
  const revisionNumber = previous.revisionNumber + 1;
  const revisionId = `rev-${revisionNumber}-${contentHash.slice(0, 8)}`;
  const createdAtUtc = options?.createdAtUtc ?? new Date().toISOString();

  return cloneCustomAnodeProfile({
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    profileId: previous.profileId,
    revisionId,
    revisionNumber,
    contentHash,
    parentRevisionId: previous.revisionId,
    createdAtUtc,
    archived: previous.archived,
    ...normalizedDraft,
  });
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function validateCustomQuantityStrict(
  raw: unknown,
  label: string,
  expectedUnit: string,
  min: number,
  max: number
): string[] {
  const errors: string[] = [];
  if (!isPlainRecord(raw)) {
    return [`${label} must be an object`];
  }
  const status = raw.status;
  if (
    typeof status !== 'string' ||
    !VALID_CUSTOM_PARAMETER_STATUSES.includes(status as CustomParameterStatus)
  ) {
    errors.push(`${label}.status is invalid: ${JSON.stringify(status)}`);
  }
  const unit = raw.unit;
  if (unit !== expectedUnit) {
    errors.push(
      `${label}.unit must be exact SI "${expectedUnit}" (got ${JSON.stringify(unit)}; case-sensitive)`
    );
  }
  if (typeof raw.basis !== 'string' || raw.basis.trim().length === 0) {
    errors.push(`${label}.basis must be a non-empty string`);
  }
  if (status === 'unknown') {
    if (raw.value !== null) {
      errors.push(
        `${label}: status is "unknown" so value must be null (unknown is not 0; got ${JSON.stringify(raw.value)})`
      );
    }
  } else if (
    typeof status === 'string' &&
    VALID_CUSTOM_PARAMETER_STATUSES.includes(status as CustomParameterStatus)
  ) {
    if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) {
      errors.push(`${label}: status "${status}" requires a finite numeric value`);
    } else if (raw.value < min - 1e-12 || raw.value > max + 1e-12) {
      errors.push(
        `${label}: value ${raw.value} ${expectedUnit} is outside valid domain [${min}, ${max}] ${expectedUnit}`
      );
    }
    if (typeof raw.source !== 'string' || raw.source.trim().length === 0) {
      errors.push(`${label}.source must be non-empty when status is "${status}"`);
    }
  }
  if (
    raw.uncertainty !== undefined &&
    (typeof raw.uncertainty !== 'number' || !Number.isFinite(raw.uncertainty) || raw.uncertainty < 0)
  ) {
    errors.push(`${label}.uncertainty must be a finite number >= 0 when provided`);
  }
  if (raw.range !== undefined) {
    if (
      !Array.isArray(raw.range) ||
      raw.range.length !== 2 ||
      typeof raw.range[0] !== 'number' ||
      typeof raw.range[1] !== 'number' ||
      !Number.isFinite(raw.range[0]) ||
      !Number.isFinite(raw.range[1]) ||
      raw.range[0] > raw.range[1]
    ) {
      errors.push(`${label}.range must be a [min, max] pair of finite numbers with min <= max`);
    } else {
      const [rLo, rHi] = raw.range as [number, number];
      if (rLo < min - 1e-12 || rHi > max + 1e-12) {
        errors.push(`${label}.range [${rLo}, ${rHi}] falls outside physical domain [${min}, ${max}]`);
      }
      if (typeof raw.value === 'number' && Number.isFinite(raw.value)) {
        if (raw.value < rLo - 1e-12 || raw.value > rHi + 1e-12) {
          errors.push(`${label}: value ${raw.value} falls outside declared range [${rLo}, ${rHi}]`);
        }
      }
    }
  }
  return errors;
}

export interface ValidateCustomAnodeOptions {
  /** Active simulation fidelity; defaults to 'L2' (strictest check) when omitted. */
  readonly fidelity?: 'L0' | 'L1' | 'L2';
  /** When true (default), verify `contentHash` matches canonical draft content. */
  readonly verifyContentHash?: boolean;
  /** When true, require all solver parameters (both L1 and L2) to be resolvable. */
  readonly requireAllFidelities?: boolean;
}

/**
 * Strictly validates a CustomAnodeProfileRevision (safe on untrusted imported JSON as `unknown`).
 * Enforces `unknown !== 0`: any solver-required parameter with `status: 'unknown'` and
 * `fallbackReferenceAnodeId === null` fails validation explicitly, naming every missing parameter.
 */
export function validateCustomAnodeProfile(
  raw: unknown,
  options: ValidateCustomAnodeOptions = {}
): CustomAnodeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const missingUnknownParams: CustomAnodeSolverParamKey[] = [];
  const inheritedUnknownParams: CustomAnodeSolverParamKey[] = [];

  if (!isPlainRecord(raw)) {
    return {
      valid: false,
      errors: ['customAnodeProfile must be a plain object'],
      warnings: [],
      missingUnknownParams: [],
      inheritedUnknownParams: [],
    };
  }

  if (raw.schemaVersion !== CUSTOM_MATERIAL_SCHEMA_VERSION) {
    errors.push(
      `unsupported customAnodeProfile schemaVersion: ${JSON.stringify(raw.schemaVersion)} (expected "${CUSTOM_MATERIAL_SCHEMA_VERSION}")`
    );
  }
  if (typeof raw.profileId !== 'string' || !isCustomAnodeId(raw.profileId)) {
    errors.push(
      `customAnodeProfile.profileId must start with "${CUSTOM_ANODE_ID_PREFIX}" (got ${JSON.stringify(raw.profileId)})`
    );
  } else if (isBuiltInAnodeId(raw.profileId)) {
    errors.push(`customAnodeProfile.profileId "${raw.profileId}" collides with built-in catalog`);
  }
  if (typeof raw.revisionId !== 'string' || raw.revisionId.trim().length === 0) {
    errors.push('customAnodeProfile.revisionId must be a non-empty string');
  }
  if (
    typeof raw.revisionNumber !== 'number' ||
    !Number.isInteger(raw.revisionNumber) ||
    raw.revisionNumber < 1
  ) {
    errors.push('customAnodeProfile.revisionNumber must be an integer >= 1');
  }
  if (typeof raw.contentHash !== 'string' || !/^[0-9a-f]{16}$/.test(raw.contentHash)) {
    errors.push('customAnodeProfile.contentHash must be a 16-char lowercase hex digest');
  }
  if (raw.parentRevisionId !== null && typeof raw.parentRevisionId !== 'string') {
    errors.push('customAnodeProfile.parentRevisionId must be string or null');
  }
  if (typeof raw.createdAtUtc !== 'string' || raw.createdAtUtc.trim().length === 0) {
    errors.push('customAnodeProfile.createdAtUtc must be an ISO timestamp string');
  }
  if (typeof raw.archived !== 'boolean') {
    errors.push('customAnodeProfile.archived must be a boolean');
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length < 2) {
    errors.push('customAnodeProfile.name must be at least 2 characters');
  }
  if (
    typeof raw.structureClass !== 'string' ||
    !VALID_CUSTOM_STRUCTURE_CLASSES.includes(raw.structureClass as CustomAnodeStructureClass)
  ) {
    errors.push(`invalid customAnodeProfile.structureClass: ${JSON.stringify(raw.structureClass)}`);
  }
  if (typeof raw.color !== 'string' || !HEX_COLOR_RE.test(raw.color)) {
    errors.push('customAnodeProfile.color must be a 6-digit hex color (e.g. "#2a2520")');
  }

  const fallbackId = raw.fallbackReferenceAnodeId;
  if (fallbackId !== null) {
    if (typeof fallbackId !== 'string' || !isBuiltInAnodeId(fallbackId)) {
      errors.push(
        `customAnodeProfile.fallbackReferenceAnodeId must be null or a valid built-in anode ID (got ${JSON.stringify(fallbackId)})`
      );
    }
  }

  if (!isPlainRecord(raw.solverParameters)) {
    errors.push('customAnodeProfile.solverParameters must be an object');
  } else {
    const sp = raw.solverParameters;
    for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
      const dom = CUSTOM_ANODE_SOLVER_PARAM_DOMAINS[key];
      errors.push(
        ...validateCustomQuantityStrict(
          sp[key],
          `solverParameters.${key}`,
          dom.unit,
          dom.min,
          dom.max
        )
      );
    }

    if (sp.thicknessMode !== 'fixed' && sp.thicknessMode !== 'adjustable') {
      errors.push(
        `solverParameters.thicknessMode must be "fixed" or "adjustable" (got ${JSON.stringify(sp.thicknessMode)})`
      );
    }
    if (
      typeof sp.thicknessBasis !== 'string' ||
      !VALID_CUSTOM_THICKNESS_BASES.includes(sp.thicknessBasis as CustomAnodeThicknessBasis)
    ) {
      errors.push(
        `solverParameters.thicknessBasis is invalid: ${JSON.stringify(sp.thicknessBasis)}`
      );
    }
    if (sp.thicknessMode === 'fixed') {
      if (sp.adjustableThicknessRangeM !== null) {
        errors.push('solverParameters.adjustableThicknessRangeM must be null when thicknessMode is "fixed"');
      }
    } else if (sp.thicknessMode === 'adjustable') {
      const rng = sp.adjustableThicknessRangeM;
      if (
        !Array.isArray(rng) ||
        rng.length !== 2 ||
        typeof rng[0] !== 'number' ||
        typeof rng[1] !== 'number' ||
        !Number.isFinite(rng[0]) ||
        !Number.isFinite(rng[1]) ||
        rng[0] >= rng[1]
      ) {
        errors.push(
          'solverParameters.adjustableThicknessRangeM must be [min, max] with min < max when thicknessMode is "adjustable"'
        );
      } else {
        const [lo, hi] = rng as [number, number];
        if (lo < CUSTOM_ANODE_THICKNESS_MIN_M - 1e-12 || hi > CUSTOM_ANODE_THICKNESS_MAX_M + 1e-12) {
          errors.push(
            `solverParameters.adjustableThicknessRangeM [${lo}, ${hi}] must lie within [${CUSTOM_ANODE_THICKNESS_MIN_M}, ${CUSTOM_ANODE_THICKNESS_MAX_M}] m`
          );
        }
        const refQ = sp.referenceThicknessM;
        if (isPlainRecord(refQ) && typeof refQ.value === 'number' && Number.isFinite(refQ.value)) {
          if (refQ.value < lo - 1e-12 || refQ.value > hi + 1e-12) {
            errors.push(
              `solverParameters.referenceThicknessM (${refQ.value} m) must lie inside adjustableThicknessRangeM [${lo}, ${hi}] m`
            );
          }
        }
      }
    }

    // Strict `unknown !== 0` enforcement for active solver parameters
    const fidelity = options.fidelity ?? 'L2';
    const checkAll = options.requireAllFidelities ?? false;
    if (fidelity !== 'L0' || checkAll) {
      for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
        const dom = CUSTOM_ANODE_SOLVER_PARAM_DOMAINS[key];
        const q = sp[key];
        if (!isPlainRecord(q)) continue;
        const isUnknown = q.status === 'unknown' || q.value === null;
        if (!isUnknown) continue;
        const requiredHere =
          checkAll || (fidelity === 'L2' ? dom.activeInL2 : dom.activeInL1);
        if (!requiredHere) continue;

        if (typeof fallbackId === 'string' && isBuiltInAnodeId(fallbackId)) {
          inheritedUnknownParams.push(key);
        } else {
          missingUnknownParams.push(key);
        }
      }
    }
  }

  // Information-only characterization validation (never coupled into solver!)
  if (!isPlainRecord(raw.characterization)) {
    errors.push('customAnodeProfile.characterization must be an object');
  } else {
    const ch = raw.characterization;
    if (ch.betSpecificAreaM2PerG !== undefined) {
      errors.push(
        ...validateCustomQuantityStrict(
          ch.betSpecificAreaM2PerG,
          'characterization.betSpecificAreaM2PerG',
          'm²/g',
          0,
          5000
        )
      );
    }
    if (
      ch.pyrolysisTempC !== undefined &&
      ch.pyrolysisTempC !== null &&
      (typeof ch.pyrolysisTempC !== 'number' ||
        !Number.isFinite(ch.pyrolysisTempC) ||
        ch.pyrolysisTempC < 100 ||
        ch.pyrolysisTempC > 3000)
    ) {
      errors.push('characterization.pyrolysisTempC must be null or within [100, 3000] °C');
    }
    if (
      ch.ramanIdIgRatio !== undefined &&
      ch.ramanIdIgRatio !== null &&
      (typeof ch.ramanIdIgRatio !== 'number' ||
        !Number.isFinite(ch.ramanIdIgRatio) ||
        ch.ramanIdIgRatio < 0 ||
        ch.ramanIdIgRatio > 20)
    ) {
      errors.push('characterization.ramanIdIgRatio must be null or within [0, 20]');
    }
    if (
      ch.wettabilityContactAngleDeg !== undefined &&
      ch.wettabilityContactAngleDeg !== null &&
      (typeof ch.wettabilityContactAngleDeg !== 'number' ||
        !Number.isFinite(ch.wettabilityContactAngleDeg) ||
        ch.wettabilityContactAngleDeg < 0 ||
        ch.wettabilityContactAngleDeg > 180)
    ) {
      errors.push('characterization.wettabilityContactAngleDeg must be null or within [0, 180] deg');
    }
    if (
      ch.bulkDensityKgPerM3 !== undefined &&
      ch.bulkDensityKgPerM3 !== null &&
      (typeof ch.bulkDensityKgPerM3 !== 'number' ||
        !Number.isFinite(ch.bulkDensityKgPerM3) ||
        ch.bulkDensityKgPerM3 <= 0 ||
        ch.bulkDensityKgPerM3 > 25000)
    ) {
      errors.push('characterization.bulkDensityKgPerM3 must be null or within (0, 25000] kg/m³');
    }
  }

  if (missingUnknownParams.length > 0) {
    errors.push(
      `custom anode "${String(raw.name ?? raw.profileId)}" has unknown solver parameter(s) without an explicit fallbackReferenceAnodeId (unknown is not 0): ${missingUnknownParams.join(', ')}`
    );
  }
  if (inheritedUnknownParams.length > 0) {
    warnings.push('custom_anode_inherited_unknown_parameters');
  }

  // Verify immutable revision contentHash matches canonical scientific content
  if (errors.length === 0 && (options.verifyContentHash ?? true)) {
    const typed = raw as unknown as CustomAnodeProfileRevision;
    const recomputed = computeCustomAnodeContentHash({
      name: typed.name,
      ...(typed.sampleCode ? { sampleCode: typed.sampleCode } : {}),
      structureClass: typed.structureClass,
      color: typed.color,
      ...(typed.isIllustrativeTemplate ? { isIllustrativeTemplate: true } : {}),
      fallbackReferenceAnodeId: typed.fallbackReferenceAnodeId,
      solverParameters: typed.solverParameters,
      characterization: typed.characterization,
    });
    if (recomputed !== typed.contentHash) {
      errors.push(
        `customAnodeProfile.contentHash mismatch (expected ${recomputed}, got ${typed.contentHash})`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    missingUnknownParams,
    inheritedUnknownParams,
  };
}

// ============================================================================
// Blank Draft & Clearly Badged Illustrative Waste-Derived Carbon Templates
// ============================================================================

/**
 * Blank draft where EVERY solver-active parameter starts honestly as `status: 'unknown'` (`value: null`)
 * and `fallbackReferenceAnodeId: null` (enforcing explicit data entry or explicit baseline opt-in).
 */
export function createBlankCustomAnodeDraft(name = 'New Custom Anode'): CustomAnodeProfileDraft {
  return {
    name,
    sampleCode: '',
    structureClass: 'granular',
    color: '#2c241d',
    isIllustrativeTemplate: false,
    fallbackReferenceAnodeId: null,
    solverParameters: {
      exchangeCurrentDensityApm2: makeCustomUnknownQuantity('A/m²', 'projected_area'),
      transferCoefficientAlpha: makeCustomUnknownQuantity('1', 'kinetic_apparent'),
      bioAccessibleAreaFactor: makeCustomUnknownQuantity('1', 'bio_accessible_ratio'),
      areaSpecificResistanceOhmM2: makeCustomUnknownQuantity('Ω·m²', 'projected_area'),
      contactResistanceOhmM2: makeCustomUnknownQuantity('Ω·m²', 'projected_area'),
      porosity: makeCustomUnknownQuantity('1', 'porous_void_fraction'),
      tortuosity: makeCustomUnknownQuantity('1', 'porous_void_fraction'),
      volumetricSurfaceAreaM2PerM3: makeCustomUnknownQuantity('m²/m³', 'volumetric_electrode'),
      effectiveSolidConductivitySPerM: makeCustomUnknownQuantity('S/m', 'effective_porous_wet'),
      referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
      thicknessMode: 'adjustable',
      thicknessBasis: 'wet_uncompressed',
      adjustableThicknessRangeM: [0.0005, 0.02],
    },
    characterization: {
      precursor: '',
      batchId: '',
      variantLabel: '',
      pyrolysisTempC: null,
      pyrolysisAtmosphere: '',
      activationTreatment: '',
      betSpecificAreaM2PerG: makeCustomUnknownQuantity(
        'm²/g',
        'BET_N2',
        'Informational N₂ BET only — NEVER coupled into solver kinetics or active area.'
      ),
      ramanIdIgRatio: null,
      elementalComposition: '',
      wettabilityContactAngleDeg: null,
      bulkDensityKgPerM3: null,
      measurementConditions: '',
      sourceCitationOrLink: '',
      labNotes: '',
    },
  };
}

export interface IllustrativeCustomAnodeTemplate {
  readonly id: string;
  readonly labelEn: string;
  readonly labelPl: string;
  readonly summaryEn: string;
  readonly summaryPl: string;
  readonly buildDraft: (locale?: 'en' | 'pl') => CustomAnodeProfileDraft;
}

const ILLUSTRATIVE_TEMPLATE_SOURCE =
  'Hypothetical illustrative template (Issue #45 — NOT measured laboratory data)';

/**
 * Clearly badged hypothetical waste-derived carbonaceous electrode documentation templates.
 * Precursor, pyrolysis, and BET fields are strictly informational and NEVER drive solver outputs.
 */
export const ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES: readonly IllustrativeCustomAnodeTemplate[] = [
  {
    id: 'apple-pomace-biochar',
    labelEn: 'Illustrative template: Apple pomace biochar (pyrolyzed 700 °C)',
    labelPl: 'Szablon poglądowy: Biowęgiel z wytłoków jabłkowych (piroliza 700 °C)',
    summaryEn:
      'Hypothetical documentation template illustrating a porous biomass char with explicit illustrative solver bounds and info-only precursor/BET metadata.',
    summaryPl:
      'Hipotetyczny szablon dokumentacyjny porowatego biowęgla z jawnymi poglądowymi parametrami solvera i wyłącznie informacyjnymi metadanymi prekursora/BET.',
    buildDraft: (locale = 'en') => ({
      name:
        locale === 'pl'
          ? 'Wytłoki jabłkowe – biowęgiel 700 °C (szablon)'
          : 'Apple pomace biochar 700 °C (template)',
      sampleCode: 'AP-700-ILLUST',
      structureClass: 'granular',
      color: '#2b2018',
      isIllustrativeTemplate: true,
      fallbackReferenceAnodeId: 'biochar',
      solverParameters: {
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.00075,
          unit: 'A/m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          method: 'Illustrative placeholder (replace with CV/EIS half-cell fit)',
          conditions: '25 °C, pH 7, 50 mM PBS',
        }),
        transferCoefficientAlpha: makeCustomQuantity({
          value: 0.5,
          unit: '1',
          status: 'assumed',
          basis: 'kinetic_apparent',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          method: 'Symmetric n_rds = 1 assumption',
        }),
        bioAccessibleAreaFactor: makeCustomQuantity({
          value: 2.3,
          unit: '1',
          status: 'illustrative',
          basis: 'bio_accessible_ratio',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          note: 'Macropore-accessible biofilm area proxy; strictly independent of N₂ BET.',
        }),
        areaSpecificResistanceOhmM2: makeCustomQuantity({
          value: 0.0016,
          unit: 'Ω·m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        contactResistanceOhmM2: makeCustomQuantity({
          value: 0.0002,
          unit: 'Ω·m²',
          status: 'assumed',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          note: 'Assumed carbon-binder to collector contact ASR.',
        }),
        porosity: makeCustomQuantity({
          value: 0.58,
          unit: '1',
          status: 'illustrative',
          basis: 'porous_void_fraction',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          range: [0.45, 0.7],
        }),
        tortuosity: makeCustomQuantity({
          value: 2.3,
          unit: '1',
          status: 'assumed',
          basis: 'porous_void_fraction',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        volumetricSurfaceAreaM2PerM3: makeCustomQuantity({
          value: 3400,
          unit: 'm²/m³',
          status: 'illustrative',
          basis: 'volumetric_electrode',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          range: [2200, 4800],
        }),
        effectiveSolidConductivitySPerM: makeCustomQuantity({
          value: 5.5,
          unit: 'S/m',
          status: 'illustrative',
          basis: 'effective_porous_wet',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        referenceThicknessM: makeCustomQuantity({
          value: 0.005,
          unit: 'm',
          status: 'illustrative',
          basis: 'wet_uncompressed',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        thicknessMode: 'adjustable',
        thicknessBasis: 'wet_uncompressed',
        adjustableThicknessRangeM: [0.001, 0.015],
      },
      characterization: {
        precursor: locale === 'pl' ? 'Wytłoki jabłkowe' : 'Apple pomace',
        batchId: 'DEMO-AP-01',
        variantLabel: locale === 'pl' ? 'Piroliza N₂ 700 °C (bez aktywacji)' : 'N₂ pyrolysis 700 °C (unmodified)',
        pyrolysisTempC: 700,
        pyrolysisAtmosphere: 'N₂',
        activationTreatment: locale === 'pl' ? 'Brak (stan po pirolizie)' : 'None (as-pyrolyzed)',
        betSpecificAreaM2PerG: makeCustomQuantity({
          value: 380,
          unit: 'm²/g',
          status: 'illustrative',
          basis: 'BET_N2',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          note: 'Info-only microstructure; NEVER coupled into solver.',
        }),
        ramanIdIgRatio: 1.05,
        elementalComposition: 'C ~81 wt%, O ~14 wt%, ash ~5 wt% (hypothetical)',
        wettabilityContactAngleDeg: 68,
        bulkDensityKgPerM3: 420,
        measurementConditions: 'Dry powder N₂ 77 K / hypothetical template',
        sourceCitationOrLink: 'MFC Lab Issue #45 illustrative documentation fixture',
        labNotes:
          locale === 'pl'
            ? 'Przykładowe wartości poglądowe — zastąp własnymi wynikami pomiarów laboratoryjnych.'
            : 'Hypothetical illustrative values — replace with your own laboratory measurements.',
      },
    }),
  },
  {
    id: 'bsg-activated-carbon',
    labelEn: "Illustrative template: Brewer's spent grain porous carbon (KOH-activated 850 °C)",
    labelPl: 'Szablon poglądowy: Węgiel z młóta browarnianego (aktywacja KOH 850 °C)',
    summaryEn:
      'Hypothetical activated biomass carbon template demonstrating higher effective conductivity & unknown tortuosity inherited explicitly from Carbon felt.',
    summaryPl:
      'Hipotetyczny szablon aktywowanego węgla z biomasy demonstrujący wyższą σ_eff oraz jawne dziedziczenie nieznanej krętości τ z filcu węglowego.',
    buildDraft: (locale = 'en') => ({
      name:
        locale === 'pl'
          ? 'Młóto browarniane – węgiel KOH 850 °C (szablon)'
          : "Brewer's spent grain – KOH 850 °C (template)",
      sampleCode: 'BSG-850-KOH-ILLUST',
      structureClass: 'foam',
      color: '#1f1c1a',
      isIllustrativeTemplate: true,
      fallbackReferenceAnodeId: 'carbon-felt',
      solverParameters: {
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.0012,
          unit: 'A/m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        transferCoefficientAlpha: makeCustomQuantity({
          value: 0.5,
          unit: '1',
          status: 'assumed',
          basis: 'kinetic_apparent',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        bioAccessibleAreaFactor: makeCustomQuantity({
          value: 3.1,
          unit: '1',
          status: 'illustrative',
          basis: 'bio_accessible_ratio',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        areaSpecificResistanceOhmM2: makeCustomQuantity({
          value: 0.0007,
          unit: 'Ω·m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        contactResistanceOhmM2: makeCustomQuantity({
          value: 0.0001,
          unit: 'Ω·m²',
          status: 'assumed',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        porosity: makeCustomQuantity({
          value: 0.82,
          unit: '1',
          status: 'illustrative',
          basis: 'porous_void_fraction',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          range: [0.74, 0.88],
        }),
        tortuosity: makeCustomUnknownQuantity(
          '1',
          'porous_void_fraction',
          'Intentionally unknown in template — explicitly inherited from Carbon felt baseline.'
        ),
        volumetricSurfaceAreaM2PerM3: makeCustomQuantity({
          value: 6200,
          unit: 'm²/m³',
          status: 'illustrative',
          basis: 'volumetric_electrode',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          range: [4500, 7800],
        }),
        effectiveSolidConductivitySPerM: makeCustomQuantity({
          value: 18,
          unit: 'S/m',
          status: 'illustrative',
          basis: 'effective_porous_wet',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        referenceThicknessM: makeCustomQuantity({
          value: 0.006,
          unit: 'm',
          status: 'illustrative',
          basis: 'wet_uncompressed',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        thicknessMode: 'adjustable',
        thicknessBasis: 'wet_uncompressed',
        adjustableThicknessRangeM: [0.001, 0.02],
      },
      characterization: {
        precursor: locale === 'pl' ? 'Młóto browarniane' : "Brewer's spent grain",
        batchId: 'DEMO-BSG-02',
        variantLabel: locale === 'pl' ? 'Aktywacja KOH 850 °C' : 'KOH-activated 850 °C',
        pyrolysisTempC: 850,
        pyrolysisAtmosphere: 'N₂',
        activationTreatment: 'KOH 1:2 impregnation, HCl wash (hypothetical)',
        betSpecificAreaM2PerG: makeCustomQuantity({
          value: 1150,
          unit: 'm²/g',
          status: 'illustrative',
          basis: 'BET_N2',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          note: 'High micropore N₂ BET is strictly info-only — NEVER drives biofilm active area.',
        }),
        ramanIdIgRatio: 0.94,
        elementalComposition: 'C ~86 wt%, O ~9 wt%, N ~2.5 wt%, ash ~2.5 wt% (hypothetical)',
        wettabilityContactAngleDeg: 42,
        bulkDensityKgPerM3: 260,
        measurementConditions: 'Hypothetical template',
        sourceCitationOrLink: 'MFC Lab Issue #45 illustrative documentation fixture',
        labNotes:
          locale === 'pl'
            ? 'Krętość porów pozostawiona jako nieznana, aby zademonstrować jawne dziedziczenie bazowe.'
            : 'Pore tortuosity left unknown to demonstrate explicit reference-baseline inheritance disclosure.',
      },
    }),
  },
  {
    id: 'coffee-grounds-carbon',
    labelEn: 'Illustrative template: Spent coffee grounds carbon sheet (heat-treated 800 °C)',
    labelPl: 'Szablon poglądowy: Warstwa węglowa z fusów kawowych (wyżarzana 800 °C)',
    summaryEn:
      'Hypothetical fixed-thickness coated carbon sheet template demonstrating fixed thickness law enforcement.',
    summaryPl:
      'Hipotetyczny szablon powlekanej warstwy węglowej o stałej grubości demonstrujący egzekwowanie stałej grubości.',
    buildDraft: (locale = 'en') => ({
      name:
        locale === 'pl'
          ? 'Fusy kawowe – powłoka 800 °C (szablon)'
          : 'Spent coffee grounds coated sheet 800 °C (template)',
      sampleCode: 'SCG-800-ILLUST',
      structureClass: 'coated',
      color: '#231b16',
      isIllustrativeTemplate: true,
      fallbackReferenceAnodeId: 'carbon-cloth',
      solverParameters: {
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.001,
          unit: 'A/m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        transferCoefficientAlpha: makeCustomQuantity({
          value: 0.5,
          unit: '1',
          status: 'assumed',
          basis: 'kinetic_apparent',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        bioAccessibleAreaFactor: makeCustomQuantity({
          value: 2.4,
          unit: '1',
          status: 'illustrative',
          basis: 'bio_accessible_ratio',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        areaSpecificResistanceOhmM2: makeCustomQuantity({
          value: 0.00055,
          unit: 'Ω·m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        contactResistanceOhmM2: makeCustomQuantity({
          value: 0,
          unit: 'Ω·m²',
          status: 'assumed',
          basis: 'projected_area',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        porosity: makeCustomQuantity({
          value: 0.72,
          unit: '1',
          status: 'illustrative',
          basis: 'porous_void_fraction',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        tortuosity: makeCustomQuantity({
          value: 1.9,
          unit: '1',
          status: 'assumed',
          basis: 'porous_void_fraction',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        volumetricSurfaceAreaM2PerM3: makeCustomQuantity({
          value: 4600,
          unit: 'm²/m³',
          status: 'illustrative',
          basis: 'volumetric_electrode',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        effectiveSolidConductivitySPerM: makeCustomQuantity({
          value: 45,
          unit: 'S/m',
          status: 'illustrative',
          basis: 'effective_porous_wet',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        referenceThicknessM: makeCustomQuantity({
          value: 0.0006,
          unit: 'm',
          status: 'illustrative',
          basis: 'wet_uncompressed',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
        }),
        thicknessMode: 'fixed',
        thicknessBasis: 'wet_uncompressed',
        adjustableThicknessRangeM: null,
      },
      characterization: {
        precursor: locale === 'pl' ? 'Zużyte fusy kawowe' : 'Spent coffee grounds',
        batchId: 'DEMO-SCG-03',
        variantLabel: locale === 'pl' ? 'Wyżarzanie 800 °C na tkaninie' : '800 °C heat-treated coating',
        pyrolysisTempC: 800,
        pyrolysisAtmosphere: 'Ar',
        activationTreatment: locale === 'pl' ? 'Kwasowe płukanie HCl' : 'Acid-washed (HCl)',
        betSpecificAreaM2PerG: makeCustomQuantity({
          value: 620,
          unit: 'm²/g',
          status: 'illustrative',
          basis: 'BET_N2',
          source: ILLUSTRATIVE_TEMPLATE_SOURCE,
          note: 'Info-only N₂ BET; zero coupling to solver.',
        }),
        ramanIdIgRatio: 0.98,
        elementalComposition: 'C ~84 wt%, O ~10 wt%, N ~3.5 wt%, ash ~2.5 wt% (hypothetical)',
        wettabilityContactAngleDeg: 55,
        bulkDensityKgPerM3: 390,
        measurementConditions: 'Hypothetical template',
        sourceCitationOrLink: 'MFC Lab Issue #45 illustrative documentation fixture',
        labNotes:
          locale === 'pl'
            ? 'Szablon o stałej grubości 0,60 mm — brak domeny regulacji grubości.'
            : 'Fixed 0.60 mm coated-sheet template — thickness adjustment disabled.',
      },
    }),
  },
] as const;

// ============================================================================
// Local-First Browser Storage Store (Safe in Workers / SSR / Restricted Storage)
// ============================================================================

export function createEmptyCustomAnodeLibrary(): CustomAnodeLibraryStore {
  return {
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    profiles: {},
  };
}

function getSafeStorage(storageOverride?: Pick<Storage, 'getItem' | 'setItem'> | null): Pick<
  Storage,
  'getItem' | 'setItem'
> | null {
  if (storageOverride !== undefined) return storageOverride;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadCustomAnodeLibrary(
  storageOverride?: Pick<Storage, 'getItem' | 'setItem'> | null
): CustomAnodeLibraryStore {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return createEmptyCustomAnodeLibrary();
  try {
    const raw = storage.getItem(CUSTOM_ANODE_STORAGE_KEY);
    if (!raw) return createEmptyCustomAnodeLibrary();
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || parsed.schemaVersion !== CUSTOM_MATERIAL_SCHEMA_VERSION) {
      return createEmptyCustomAnodeLibrary();
    }
    if (!isPlainRecord(parsed.profiles)) {
      return createEmptyCustomAnodeLibrary();
    }
    const cleanProfiles: Record<string, CustomAnodeProfileHistory> = {};
    for (const [profileId, rawHist] of Object.entries(parsed.profiles)) {
      if (!isCustomAnodeId(profileId) || !isPlainRecord(rawHist)) continue;
      if (!Array.isArray(rawHist.revisions) || rawHist.revisions.length === 0) continue;
      const validRevs: CustomAnodeProfileRevision[] = [];
      for (const rev of rawHist.revisions) {
        const check = validateCustomAnodeProfile(rev, { fidelity: 'L0', verifyContentHash: true });
        if (check.valid) {
          const typedRev = rev as CustomAnodeProfileRevision;
          if (typedRev.profileId === profileId) {
            validRevs.push(cloneCustomAnodeProfile(typedRev));
          }
        }
      }
      if (validRevs.length === 0) continue;
      validRevs.sort((a, b) => a.revisionNumber - b.revisionNumber);
      const latest = validRevs[validRevs.length - 1];
      cleanProfiles[profileId] = {
        profileId,
        archived: typeof rawHist.archived === 'boolean' ? rawHist.archived : latest.archived,
        latestRevisionId: latest.revisionId,
        revisions: validRevs,
      };
    }
    return {
      schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
      profiles: cleanProfiles,
    };
  } catch {
    return createEmptyCustomAnodeLibrary();
  }
}

export function saveCustomAnodeLibrary(
  store: CustomAnodeLibraryStore,
  storageOverride?: Pick<Storage, 'getItem' | 'setItem'> | null
): { ok: boolean; error?: string } {
  const storage = getSafeStorage(storageOverride);
  if (!storage) return { ok: false, error: 'localStorage is unavailable in this environment' };
  try {
    storage.setItem(CUSTOM_ANODE_STORAGE_KEY, JSON.stringify(store));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save custom materials to localStorage',
    };
  }
}

/**
 * Pure immutable insert/append of a revision into the library store (never mutates existing revisions).
 */
export function upsertCustomAnodeRevisionInStore(
  store: CustomAnodeLibraryStore,
  revision: CustomAnodeProfileRevision
): CustomAnodeLibraryStore {
  const existing = store.profiles[revision.profileId];
  const revClone = cloneCustomAnodeProfile(revision);

  if (!existing) {
    return {
      schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
      profiles: {
        ...store.profiles,
        [revision.profileId]: {
          profileId: revision.profileId,
          archived: revClone.archived,
          latestRevisionId: revClone.revisionId,
          revisions: [revClone],
        },
      },
    };
  }

  const alreadyHasSame = existing.revisions.some(
    (r) => r.revisionId === revClone.revisionId && r.contentHash === revClone.contentHash
  );
  const nextRevs = alreadyHasSame
    ? [...existing.revisions]
    : [...existing.revisions, revClone].sort((a, b) => a.revisionNumber - b.revisionNumber);
  const latest = nextRevs[nextRevs.length - 1];

  return {
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    profiles: {
      ...store.profiles,
      [revision.profileId]: {
        profileId: revision.profileId,
        archived: existing.archived,
        latestRevisionId: latest.revisionId,
        revisions: nextRevs,
      },
    },
  };
}

/**
 * Pure immutable archive/unarchive toggle in the library (never mutates historical revisions or saved runs).
 */
export function setCustomAnodeArchivedInStore(
  store: CustomAnodeLibraryStore,
  profileId: string,
  archived: boolean
): CustomAnodeLibraryStore {
  const existing = store.profiles[profileId];
  if (!existing) return store;
  return {
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    profiles: {
      ...store.profiles,
      [profileId]: {
        ...existing,
        archived,
      },
    },
  };
}

export function getLatestCustomAnodeRevisions(
  store: CustomAnodeLibraryStore,
  options?: { readonly includeArchived?: boolean }
): CustomAnodeProfileRevision[] {
  const includeArchived = options?.includeArchived ?? false;
  const list: CustomAnodeProfileRevision[] = [];
  for (const hist of Object.values(store.profiles)) {
    if (!includeArchived && hist.archived) continue;
    const latest =
      hist.revisions.find((r) => r.revisionId === hist.latestRevisionId) ??
      hist.revisions[hist.revisions.length - 1];
    if (latest) {
      list.push(latest.archived === hist.archived ? latest : { ...latest, archived: hist.archived });
    }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export function getCustomAnodeRevisionById(
  store: CustomAnodeLibraryStore,
  profileId: string,
  revisionId?: string
): CustomAnodeProfileRevision | null {
  const hist = store.profiles[profileId];
  if (!hist || hist.revisions.length === 0) return null;
  if (revisionId) {
    return hist.revisions.find((r) => r.revisionId === revisionId) ?? null;
  }
  return (
    hist.revisions.find((r) => r.revisionId === hist.latestRevisionId) ??
    hist.revisions[hist.revisions.length - 1]
  );
}

// ============================================================================
// Validated Versioned JSON & CSV Export / Import
// ============================================================================

export interface CustomAnodeExportEnvelope {
  readonly exportType: typeof CUSTOM_MATERIAL_EXPORT_TYPE;
  readonly schemaVersion: CustomMaterialSchemaVersion;
  readonly exportedAtUtc: string;
  readonly profiles: readonly CustomAnodeProfileRevision[];
}

export interface CustomAnodeImportResult {
  readonly ok: boolean;
  readonly imported: readonly CustomAnodeProfileRevision[];
  readonly skippedDuplicates: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function exportCustomAnodesJson(
  revisions: readonly CustomAnodeProfileRevision[],
  exportedAtUtc = new Date().toISOString()
): string {
  const payload: CustomAnodeExportEnvelope = {
    exportType: CUSTOM_MATERIAL_EXPORT_TYPE,
    schemaVersion: CUSTOM_MATERIAL_SCHEMA_VERSION,
    exportedAtUtc,
    profiles: revisions.map((r) => cloneCustomAnodeProfile(r)),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Validates and imports a versioned custom anode JSON file (either an export envelope or
 * a single `CustomAnodeProfileRevision`). Rejects unsupported schema versions, tampered
 * `contentHash`, out-of-range values, `unknown` with non-null values, and ID/revision hash collisions.
 */
export function importCustomAnodesJson(
  rawJson: string,
  existingStore?: CustomAnodeLibraryStore
): CustomAnodeImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: ['Malformed JSON syntax in custom materials file.'],
      warnings: [],
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: ['Custom materials JSON root must be an object.'],
      warnings: [],
    };
  }

  let rawList: unknown[];
  if (parsed.exportType !== undefined || parsed.profiles !== undefined) {
    if (parsed.exportType !== CUSTOM_MATERIAL_EXPORT_TYPE) {
      return {
        ok: false,
        imported: [],
        skippedDuplicates: 0,
        errors: [
          `Unsupported exportType: ${JSON.stringify(parsed.exportType)} (expected "${CUSTOM_MATERIAL_EXPORT_TYPE}").`,
        ],
        warnings: [],
      };
    }
    if (parsed.schemaVersion !== CUSTOM_MATERIAL_SCHEMA_VERSION) {
      return {
        ok: false,
        imported: [],
        skippedDuplicates: 0,
        errors: [
          `Unsupported schemaVersion: ${JSON.stringify(parsed.schemaVersion)} (expected "${CUSTOM_MATERIAL_SCHEMA_VERSION}").`,
        ],
        warnings: [],
      };
    }
    if (!Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
      return {
        ok: false,
        imported: [],
        skippedDuplicates: 0,
        errors: ['Custom materials JSON contains an empty or invalid profiles array.'],
        warnings: [],
      };
    }
    rawList = parsed.profiles;
  } else {
    rawList = [parsed];
  }

  const errors: string[] = [];
  const warnings: string[] = [];
  const imported: CustomAnodeProfileRevision[] = [];
  let skippedDuplicates = 0;

  const seenInFile = new Map<string, string>();

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    // Validate structure, SI units, physical bounds, and immutable contentHash
    const check = validateCustomAnodeProfile(item, {
      fidelity: 'L0',
      verifyContentHash: true,
    });
    if (!check.valid) {
      errors.push(...check.errors.map((e) => `profile[${i}]: ${e}`));
      continue;
    }

    const rev = cloneCustomAnodeProfile(item as CustomAnodeProfileRevision);
    const key = `${rev.profileId}@${rev.revisionId}`;
    const prevHashInFile = seenInFile.get(key);
    if (prevHashInFile !== undefined) {
      if (prevHashInFile !== rev.contentHash) {
        errors.push(`profile[${i}]: conflicting contentHash for duplicate identity ${key}`);
      } else {
        skippedDuplicates += 1;
      }
      continue;
    }
    seenInFile.set(key, rev.contentHash);

    // Check against existing local library for exact revision identity collision
    const existingHist = existingStore?.profiles[rev.profileId];
    if (existingHist) {
      const match = existingHist.revisions.find(
        (r) => r.revisionId === rev.revisionId || r.revisionNumber === rev.revisionNumber
      );
      if (match) {
        if (match.contentHash === rev.contentHash && match.revisionId === rev.revisionId) {
          skippedDuplicates += 1;
          continue;
        }
        errors.push(
          `profile[${i}]: revision identity collision on "${rev.profileId}" (rev ${rev.revisionNumber} / ${rev.revisionId}) with different contentHash`
        );
        continue;
      }
    }

    const l2Check = validateCustomAnodeProfile(rev, { fidelity: 'L2', verifyContentHash: false });
    if (l2Check.missingUnknownParams.length > 0) {
      warnings.push(
        `"${rev.name}" has unknown solver parameter(s) (${l2Check.missingUnknownParams.join(', ')}) without a fallback baseline — complete them or opt in to a fallback before running.`
      );
    }

    imported.push(rev);
  }

  return {
    ok: errors.length === 0,
    imported,
    skippedDuplicates,
    errors,
    warnings,
  };
}

const CSV_COLUMNS = [
  'profile_id',
  'name',
  'sample_code',
  'structure_class',
  'color',
  'fallback_reference_anode_id',
  'exchange_current_A_m2',
  'exchange_current_status',
  'transfer_coeff_alpha_1',
  'transfer_coeff_alpha_status',
  'bio_accessible_factor_1',
  'bio_accessible_factor_status',
  'asr_ohm_m2',
  'asr_status',
  'contact_asr_ohm_m2',
  'contact_asr_status',
  'porosity_1',
  'porosity_status',
  'tortuosity_1',
  'tortuosity_status',
  'volumetric_area_m2_m3',
  'volumetric_area_status',
  'effective_conductivity_S_m',
  'effective_conductivity_status',
  'reference_thickness_mm',
  'reference_thickness_status',
  'thickness_mode',
  'thickness_basis',
  'thickness_min_mm',
  'thickness_max_mm',
  'source_ref',
  'precursor_info_only',
  'batch_info_only',
  'variant_info_only',
  'pyrolysis_temp_C_info_only',
  'pyrolysis_atmosphere_info_only',
  'activation_treatment_info_only',
  'bet_m2_g_info_only',
  'raman_id_ig_info_only',
  'elemental_composition_info_only',
  'contact_angle_deg_info_only',
  'notes_info_only',
] as const;

function csvEscape(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\r\n;]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function parseCsvRows(
  text: string,
  delimiter: ',' | ';'
): { rows: string[][]; unclosedQuote: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return { rows, unclosedQuote: inQuotes };
}

export function exportCustomAnodesCsv(revisions: readonly CustomAnodeProfileRevision[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const rev of revisions) {
    const sp = rev.solverParameters;
    const ch = rev.characterization;
    const fmtVal = (q: CustomAnodeQuantity, scale = 1): string =>
      q.status === 'unknown' || q.value === null ? 'unknown' : String(q.value * scale);

    const rowValues: Array<string | number | null | undefined> = [
      rev.profileId,
      rev.name,
      rev.sampleCode ?? '',
      rev.structureClass,
      rev.color,
      rev.fallbackReferenceAnodeId ?? '',
      fmtVal(sp.exchangeCurrentDensityApm2),
      sp.exchangeCurrentDensityApm2.status,
      fmtVal(sp.transferCoefficientAlpha),
      sp.transferCoefficientAlpha.status,
      fmtVal(sp.bioAccessibleAreaFactor),
      sp.bioAccessibleAreaFactor.status,
      fmtVal(sp.areaSpecificResistanceOhmM2),
      sp.areaSpecificResistanceOhmM2.status,
      fmtVal(sp.contactResistanceOhmM2),
      sp.contactResistanceOhmM2.status,
      fmtVal(sp.porosity),
      sp.porosity.status,
      fmtVal(sp.tortuosity),
      sp.tortuosity.status,
      fmtVal(sp.volumetricSurfaceAreaM2PerM3),
      sp.volumetricSurfaceAreaM2PerM3.status,
      fmtVal(sp.effectiveSolidConductivitySPerM),
      sp.effectiveSolidConductivitySPerM.status,
      fmtVal(sp.referenceThicknessM, 1000),
      sp.referenceThicknessM.status,
      sp.thicknessMode,
      sp.thicknessBasis,
      sp.adjustableThicknessRangeM ? sp.adjustableThicknessRangeM[0] * 1000 : '',
      sp.adjustableThicknessRangeM ? sp.adjustableThicknessRangeM[1] * 1000 : '',
      sp.exchangeCurrentDensityApm2.source ||
        sp.porosity.source ||
        sp.referenceThicknessM.source ||
        'Imported CSV',
      ch.precursor ?? '',
      ch.batchId ?? '',
      ch.variantLabel ?? '',
      ch.pyrolysisTempC ?? '',
      ch.pyrolysisAtmosphere ?? '',
      ch.activationTreatment ?? '',
      ch.betSpecificAreaM2PerG ? fmtVal(ch.betSpecificAreaM2PerG) : '',
      ch.ramanIdIgRatio ?? '',
      ch.elementalComposition ?? '',
      ch.wettabilityContactAngleDeg ?? '',
      ch.labNotes ?? '',
    ];
    lines.push(rowValues.map(csvEscape).join(','));
  }
  return lines.join('\n');
}

function parseCsvQuantityCell<TUnit extends string>(
  rawVal: string | undefined,
  rawStatus: string | undefined,
  unit: TUnit,
  basis: string,
  source: string,
  scaleToSi: number,
  label: string,
  errors: string[]
): CustomAnodeQuantity<TUnit> {
  const valStr = (rawVal ?? '').trim();
  const statusStr = (rawStatus ?? '').trim().toLowerCase();

  if (valStr.length === 0 || valStr.toLowerCase() === 'unknown' || statusStr === 'unknown') {
    if (
      valStr.length > 0 &&
      valStr.toLowerCase() !== 'unknown' &&
      statusStr === 'unknown'
    ) {
      errors.push(`${label}: status is "unknown" but numeric cell "${valStr}" is non-empty`);
    }
    return makeCustomUnknownQuantity(unit, basis);
  }

  const num = Number(valStr.replace(',', '.'));
  if (!Number.isFinite(num)) {
    errors.push(`${label}: invalid numeric value "${valStr}"`);
    return makeCustomUnknownQuantity(unit, basis);
  }
  if (statusStr.length === 0) {
    errors.push(
      `${label}: missing provenance status for numeric value "${valStr}" (must explicitly specify measured, fitted, assumed, or illustrative; never silently assumed measured)`
    );
    return makeCustomUnknownQuantity(unit, basis);
  }
  if (
    statusStr !== 'measured' &&
    statusStr !== 'fitted' &&
    statusStr !== 'assumed' &&
    statusStr !== 'illustrative'
  ) {
    errors.push(
      `${label}: invalid provenance status "${(rawStatus ?? '').trim()}" (must be measured, fitted, assumed, illustrative, or unknown)`
    );
    return makeCustomUnknownQuantity(unit, basis);
  }
  const status: Exclude<CustomParameterStatus, 'unknown'> = statusStr;

  return makeCustomQuantity({
    value: num * scaleToSi,
    unit,
    status,
    basis,
    source: source.trim().length > 0 ? source.trim() : 'CSV import',
  });
}

function parseOptionalFiniteNumber(
  rawVal: string | undefined,
  label: string,
  errors: string[]
): number | null {
  const s = (rawVal ?? '').trim();
  if (s.length === 0 || s.toLowerCase() === 'unknown') return null;
  const n = Number(s.replace(',', '.'));
  if (!Number.isFinite(n)) {
    errors.push(`${label}: invalid numeric value "${s}"`);
    return null;
  }
  return n;
}

/**
 * Parses and strictly validates tabular custom-anode CSV files with case-sensitive SI unit headers.
 * Empty cells or `"unknown"` strictly map to `status: 'unknown', value: null` (NEVER 0).
 */
export function importCustomAnodesCsv(
  csvText: string,
  existingStore?: CustomAnodeLibraryStore
): CustomAnodeImportResult {
  const trimmed = csvText.replace(/^\uFEFF/, '').trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: ['CSV file is empty.'],
      warnings: [],
    };
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  const delimiter: ',' | ';' =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const parsedCsv = parseCsvRows(trimmed, delimiter);
  if (parsedCsv.unclosedQuote) {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: ['Malformed CSV: unclosed double-quoted field.'],
      warnings: [],
    };
  }
  const rows = parsedCsv.rows;
  if (rows.length < 2) {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: ['CSV file must contain a header row and at least one material row.'],
      warnings: [],
    };
  }

  // Case-sensitive exact header mapping so unit prefixes (e.g. S_m vs mS_m, mm vs um) are never silently conflated!
  const header = rows[0];
  const colIdx = new Map<string, number>();
  for (let i = 0; i < header.length; i++) {
    colIdx.set(header[i].trim(), i);
  }

  if (!colIdx.has('name') || !colIdx.has('structure_class')) {
    return {
      ok: false,
      imported: [],
      skippedDuplicates: 0,
      errors: [
        'CSV missing required canonical headers "name" and "structure_class" (export a template CSV from My materials for exact case-sensitive SI column names).',
      ],
      warnings: [],
    };
  }

  // Reject any case-corrupted OR prefix-mismatched SI unit headers explicitly (AGENTS.md §3 SI gate)
  const knownCsvHeaders = new Set<string>(CSV_COLUMNS);
  const expectedUnitHeaders = [
    'exchange_current_A_m2',
    'asr_ohm_m2',
    'contact_asr_ohm_m2',
    'volumetric_area_m2_m3',
    'effective_conductivity_S_m',
    'reference_thickness_mm',
    'thickness_min_mm',
    'thickness_max_mm',
    'bet_m2_g_info_only',
  ];
  const siUnitHeaderPrefixes: ReadonlyArray<readonly [string, string]> = [
    ['exchange_current_', 'exchange_current_A_m2'],
    ['asr_', 'asr_ohm_m2'],
    ['contact_asr_', 'contact_asr_ohm_m2'],
    ['volumetric_area_', 'volumetric_area_m2_m3'],
    ['effective_conductivity_', 'effective_conductivity_S_m'],
    ['reference_thickness_', 'reference_thickness_mm'],
    ['thickness_min_', 'thickness_min_mm'],
    ['thickness_max_', 'thickness_max_mm'],
    ['bet_', 'bet_m2_g_info_only'],
  ];
  for (const h of header) {
    const trimmedH = h.trim();
    for (const expected of expectedUnitHeaders) {
      if (trimmedH.toLowerCase() === expected.toLowerCase() && trimmedH !== expected) {
        return {
          ok: false,
          imported: [],
          skippedDuplicates: 0,
          errors: [
            `Case-sensitive SI unit header mismatch: "${trimmedH}" must match "${expected}" exactly.`,
          ],
          warnings: [],
        };
      }
    }
    if (!knownCsvHeaders.has(trimmedH)) {
      const lowerH = trimmedH.toLowerCase();
      for (const [prefix, expected] of siUnitHeaderPrefixes) {
        if (lowerH.startsWith(prefix)) {
          return {
            ok: false,
            imported: [],
            skippedDuplicates: 0,
            errors: [
              `Unsupported SI unit header "${trimmedH}": expected exact canonical header "${expected}" (unit prefixes are strictly case-sensitive and never auto-converted).`,
            ],
            warnings: [],
          };
        }
      }
    }
  }

  const getCell = (row: string[], col: string): string => {
    const idx = colIdx.get(col);
    return idx !== undefined ? (row[idx] ?? '') : '';
  };

  const errors: string[] = [];
  const warnings: string[] = [];
  const imported: CustomAnodeProfileRevision[] = [];
  let skippedDuplicates = 0;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const rowLabel = `row ${r + 1}`;
    const rowErrors: string[] = [];

    const name = getCell(row, 'name').trim();
    const rawStructure = getCell(row, 'structure_class').trim() as CustomAnodeStructureClass;
    const rawColor = getCell(row, 'color').trim() || '#2c241d';
    const rawFallback = getCell(row, 'fallback_reference_anode_id').trim();
    const fallbackReferenceAnodeId = rawFallback.length > 0 ? rawFallback : null;
    const rawSource = getCell(row, 'source_ref').trim() || 'CSV import';

    const rawThickMode = (getCell(row, 'thickness_mode').trim() || 'adjustable') as CustomAnodeThicknessMode;
    const rawThickBasis = (getCell(row, 'thickness_basis').trim() || 'wet_uncompressed') as CustomAnodeThicknessBasis;

    const minThickMm = parseOptionalFiniteNumber(
      getCell(row, 'thickness_min_mm'),
      `${rowLabel}.thickness_min_mm`,
      rowErrors
    );
    const maxThickMm = parseOptionalFiniteNumber(
      getCell(row, 'thickness_max_mm'),
      `${rowLabel}.thickness_max_mm`,
      rowErrors
    );
    const adjustableThicknessRangeM: readonly [number, number] | null =
      rawThickMode === 'adjustable'
        ? minThickMm !== null && maxThickMm !== null
          ? [minThickMm / 1000, maxThickMm / 1000]
          : [0.0005, 0.02]
        : null;

    const betRaw = getCell(row, 'bet_m2_g_info_only').trim();
    const betQty =
      betRaw.length > 0
        ? parseCsvQuantityCell(
            betRaw,
            'measured',
            'm²/g',
            'BET_N2',
            rawSource,
            1,
            `${rowLabel}.bet_m2_g_info_only`,
            rowErrors
          )
        : makeCustomUnknownQuantity('m²/g', 'BET_N2');

    const draft: CustomAnodeProfileDraft = {
      name,
      sampleCode: getCell(row, 'sample_code').trim() || undefined,
      structureClass: rawStructure,
      color: rawColor,
      fallbackReferenceAnodeId,
      solverParameters: {
        exchangeCurrentDensityApm2: parseCsvQuantityCell(
          getCell(row, 'exchange_current_A_m2'),
          getCell(row, 'exchange_current_status'),
          'A/m²',
          'projected_area',
          rawSource,
          1,
          `${rowLabel}.exchange_current_A_m2`,
          rowErrors
        ),
        transferCoefficientAlpha: parseCsvQuantityCell(
          getCell(row, 'transfer_coeff_alpha_1'),
          getCell(row, 'transfer_coeff_alpha_status'),
          '1',
          'kinetic_apparent',
          rawSource,
          1,
          `${rowLabel}.transfer_coeff_alpha_1`,
          rowErrors
        ),
        bioAccessibleAreaFactor: parseCsvQuantityCell(
          getCell(row, 'bio_accessible_factor_1'),
          getCell(row, 'bio_accessible_factor_status'),
          '1',
          'bio_accessible_ratio',
          rawSource,
          1,
          `${rowLabel}.bio_accessible_factor_1`,
          rowErrors
        ),
        areaSpecificResistanceOhmM2: parseCsvQuantityCell(
          getCell(row, 'asr_ohm_m2'),
          getCell(row, 'asr_status'),
          'Ω·m²',
          'projected_area',
          rawSource,
          1,
          `${rowLabel}.asr_ohm_m2`,
          rowErrors
        ),
        contactResistanceOhmM2: parseCsvQuantityCell(
          getCell(row, 'contact_asr_ohm_m2'),
          getCell(row, 'contact_asr_status'),
          'Ω·m²',
          'projected_area',
          rawSource,
          1,
          `${rowLabel}.contact_asr_ohm_m2`,
          rowErrors
        ),
        porosity: parseCsvQuantityCell(
          getCell(row, 'porosity_1'),
          getCell(row, 'porosity_status'),
          '1',
          'porous_void_fraction',
          rawSource,
          1,
          `${rowLabel}.porosity_1`,
          rowErrors
        ),
        tortuosity: parseCsvQuantityCell(
          getCell(row, 'tortuosity_1'),
          getCell(row, 'tortuosity_status'),
          '1',
          'porous_void_fraction',
          rawSource,
          1,
          `${rowLabel}.tortuosity_1`,
          rowErrors
        ),
        volumetricSurfaceAreaM2PerM3: parseCsvQuantityCell(
          getCell(row, 'volumetric_area_m2_m3'),
          getCell(row, 'volumetric_area_status'),
          'm²/m³',
          'volumetric_electrode',
          rawSource,
          1,
          `${rowLabel}.volumetric_area_m2_m3`,
          rowErrors
        ),
        effectiveSolidConductivitySPerM: parseCsvQuantityCell(
          getCell(row, 'effective_conductivity_S_m'),
          getCell(row, 'effective_conductivity_status'),
          'S/m',
          'effective_porous_wet',
          rawSource,
          1,
          `${rowLabel}.effective_conductivity_S_m`,
          rowErrors
        ),
        referenceThicknessM: parseCsvQuantityCell(
          getCell(row, 'reference_thickness_mm'),
          getCell(row, 'reference_thickness_status'),
          'm',
          rawThickBasis,
          rawSource,
          1e-3,
          `${rowLabel}.reference_thickness_mm`,
          rowErrors
        ),
        thicknessMode: rawThickMode,
        thicknessBasis: rawThickBasis,
        adjustableThicknessRangeM,
      },
      characterization: {
        precursor: getCell(row, 'precursor_info_only').trim() || undefined,
        batchId: getCell(row, 'batch_info_only').trim() || undefined,
        variantLabel: getCell(row, 'variant_info_only').trim() || undefined,
        pyrolysisTempC: parseOptionalFiniteNumber(
          getCell(row, 'pyrolysis_temp_C_info_only'),
          `${rowLabel}.pyrolysis_temp_C_info_only`,
          rowErrors
        ),
        pyrolysisAtmosphere: getCell(row, 'pyrolysis_atmosphere_info_only').trim() || undefined,
        activationTreatment: getCell(row, 'activation_treatment_info_only').trim() || undefined,
        betSpecificAreaM2PerG: betQty,
        ramanIdIgRatio: parseOptionalFiniteNumber(
          getCell(row, 'raman_id_ig_info_only'),
          `${rowLabel}.raman_id_ig_info_only`,
          rowErrors
        ),
        elementalComposition: getCell(row, 'elemental_composition_info_only').trim() || undefined,
        wettabilityContactAngleDeg: parseOptionalFiniteNumber(
          getCell(row, 'contact_angle_deg_info_only'),
          `${rowLabel}.contact_angle_deg_info_only`,
          rowErrors
        ),
        labNotes: getCell(row, 'notes_info_only').trim() || undefined,
      },
    };

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    const rawProfileId = getCell(row, 'profile_id').trim();
    const existingHist =
      rawProfileId && existingStore?.profiles[rawProfileId]
        ? existingStore.profiles[rawProfileId]
        : null;
    const latestExisting = existingHist
      ? existingHist.revisions[existingHist.revisions.length - 1]
      : null;

    let rev: CustomAnodeProfileRevision;
    if (latestExisting) {
      const nextHash = computeCustomAnodeContentHash(draft);
      if (nextHash === latestExisting.contentHash) {
        skippedDuplicates += 1;
        continue;
      }
      rev = createCustomAnodeRevision(latestExisting, draft);
    } else {
      rev = createCustomAnodeProfile(draft, {
        profileId: rawProfileId && isCustomAnodeId(rawProfileId) ? rawProfileId : undefined,
      });
    }

    const check = validateCustomAnodeProfile(rev, { fidelity: 'L0', verifyContentHash: true });
    if (!check.valid) {
      errors.push(...check.errors.map((e) => `${rowLabel}: ${e}`));
      continue;
    }

    const l2Check = validateCustomAnodeProfile(rev, { fidelity: 'L2', verifyContentHash: false });
    if (l2Check.missingUnknownParams.length > 0) {
      warnings.push(
        `"${rev.name}" has unknown solver parameter(s) (${l2Check.missingUnknownParams.join(', ')}) without a fallback baseline.`
      );
    }

    imported.push(rev);
  }

  return {
    ok: errors.length === 0,
    imported,
    skippedDuplicates,
    errors,
    warnings,
  };
}
