/**
 * Local-First Custom Cathode & Custom Membrane / Separator Profiles (AGENTS.md §3)
 *
 * Mirrors the immutable revision, strict SI unit, provenance, and `unknown !== 0`
 * guarantees of `customMaterials.ts` (Issue #45) for user-defined cathodes and separators:
 * 1. Immutable revisions with deterministic `contentHash`, `revisionId`, `revisionNumber`,
 *    and `createdAtUtc` — editing or archiving never rewrites historical runs.
 * 2. Strict SI canonical units with explicit physical basis & measurement-method guidance.
 * 3. Local-first privacy: stored solely in browser `localStorage` with safe fallback in
 *    Workers/SSR/tests; zero remote uploads.
 * 4. Single-resolver consumption: `resolveCathodeMaterial` and `resolveMembraneMaterial`
 *    in `materials.ts` are the ONLY path used by L1/L2 solvers, uncertainty, sweeps, 3D scene,
 *    and UI.
 */

import type { CustomParameterStatus } from './customMaterials.ts';
import {
  CUSTOM_LIBRARY_STORAGE_KEYS,
  type CustomLibraryPersistResult,
  persistCustomLibraryPayload,
  readCustomLibraryRawPayload,
  type StorageLike,
} from './customPersistence.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ProvenancedQuantity,
  type ValueProvenanceStatus,
} from './provenance.ts';

export const CUSTOM_COMPONENT_SCHEMA_VERSION = '1.0.0' as const;
export const CUSTOM_CATHODE_STORAGE_KEY = CUSTOM_LIBRARY_STORAGE_KEYS.cathode;
export const CUSTOM_MEMBRANE_STORAGE_KEY = CUSTOM_LIBRARY_STORAGE_KEYS.membrane;
export const CUSTOM_CATHODE_ID_PREFIX = 'custom-cathode:';
export const CUSTOM_MEMBRANE_ID_PREFIX = 'custom-membrane:';

export type CustomCathodeChemistryClass =
  | 'pgm'
  | 'metal_oxide'
  | 'm_n_c'
  | 'carbon'
  | 'biocathode'
  | 'bare_metal';

export type CustomMembraneThicknessState = 'dry_nominal' | 'as_supplied';
export type CustomMembraneThicknessMode = 'fixed' | 'adjustable';

export interface CustomComponentQuantity<TUnit extends string = string> {
  readonly value: number | null;
  readonly unit: TUnit;
  readonly status: CustomParameterStatus;
  readonly basis: string;
  readonly source: string;
  readonly method?: string;
  readonly note?: string;
}

export interface CustomCathodeSolverParameters {
  /** Apparent projected-area ORR exchange current density i_0,c [A/m²] at 25 °C, pH 7, air */
  readonly exchangeCurrentDensityApm2: CustomComponentQuantity<'A/m²'>;
  /** Apparent cathodic transfer coefficient α_c [1] (n_rds = 1; b = 59.16/α_c mV/dec at 25 °C) */
  readonly transferCoefficientAlpha: CustomComponentQuantity<'1'>;
  /** Projected-area catalyst-layer / cathode sheet resistance ASR [Ω·m²] */
  readonly areaSpecificResistanceOhmM2: CustomComponentQuantity<'Ω·m²'>;
  /** Whether catalyst is coated on a carbon support (parallel BV) or monolithic/bare */
  readonly coated: boolean;
  /** Reference catalyst loading L_ref [mg/cm²] when coated === true; null when monolithic/bare */
  readonly referenceLoadingMgPerCm2: CustomComponentQuantity<'mg/cm²'>;
  /** Optional valid loading range [min, max] in mg/cm² when coated */
  readonly validLoadingRangeMgPerCm2: readonly [number, number] | null;
  /** Half-saturation catalyst loading L_half [mg/cm²] when coated */
  readonly utilizationHalfLoadingMgPerCm2: CustomComponentQuantity<'mg/cm²'>;
}

export interface CustomCathodeProfileDraft {
  readonly name: string;
  readonly sampleCode?: string;
  readonly chemistryClass: CustomCathodeChemistryClass;
  readonly orrElectronPathway: 2 | 4 | 'mixed_2_4' | 'unknown';
  readonly supportMaterial: string;
  readonly preparationMethod: string;
  readonly color: string;
  readonly labNotes?: string;
  readonly solverParameters: CustomCathodeSolverParameters;
}

export interface CustomCathodeProfileRevision extends CustomCathodeProfileDraft {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly parentRevisionId: string | null;
  readonly createdAtUtc: string;
  readonly contentHash: string;
  readonly archived: boolean;
}

export interface CustomMembraneSolverParameters {
  /** Reference separator thickness L_ref [m] at which ASR_ref and k_O2,ref apply */
  readonly referenceThicknessM: CustomComponentQuantity<'m'>;
  readonly thicknessState: CustomMembraneThicknessState;
  readonly thicknessMode: CustomMembraneThicknessMode;
  readonly adjustableRangeM: readonly [number, number] | null;
  /** Interfacial/fixed ASR share φ ∈ [0, 1] when thicknessMode === 'adjustable' */
  readonly thicknessIndependentAsrFraction: CustomComponentQuantity<'1'>;
  /** Separator ionic area-specific resistance at L_ref and 25 °C [Ω·m²] */
  readonly areaSpecificResistanceOhmM2: CustomComponentQuantity<'Ω·m²'>;
  /** Dissolved-O₂ mass-transfer coefficient k_O2,mem at L_ref [m/s]; null when status === 'unknown' */
  readonly oxygenPermeabilityMPerS: CustomComponentQuantity<'m/s'>;
}

export interface CustomMembraneProfileDraft {
  readonly name: string;
  readonly sampleCode?: string;
  readonly color: string;
  readonly labNotes?: string;
  readonly solverParameters: CustomMembraneSolverParameters;
}

export interface CustomMembraneProfileRevision extends CustomMembraneProfileDraft {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly parentRevisionId: string | null;
  readonly createdAtUtc: string;
  readonly contentHash: string;
  readonly archived: boolean;
}

export interface CustomCathodeLibraryStore {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly profiles: Readonly<Record<string, readonly CustomCathodeProfileRevision[]>>;
}

export interface CustomMembraneLibraryStore {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly profiles: Readonly<Record<string, readonly CustomMembraneProfileRevision[]>>;
}

export interface CustomComponentValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export const CUSTOM_CATHODE_DOMAINS = {
  exchangeCurrentDensityApm2: { min: 1e-8, max: 5.0, unit: 'A/m²' as const },
  transferCoefficientAlpha: { min: 0.1, max: 0.9, unit: '1' as const },
  areaSpecificResistanceOhmM2: { min: 1e-6, max: 0.1, unit: 'Ω·m²' as const },
  referenceLoadingMgPerCm2: { min: 0.01, max: 200, unit: 'mg/cm²' as const },
  utilizationHalfLoadingMgPerCm2: { min: 0.005, max: 100, unit: 'mg/cm²' as const },
} as const;

export const CUSTOM_MEMBRANE_DOMAINS = {
  referenceThicknessM: { min: 1e-5, max: 0.025, unit: 'm' as const }, // 10 µm – 25 mm
  areaSpecificResistanceOhmM2: { min: 1e-5, max: 1.0, unit: 'Ω·m²' as const }, // 0.1 – 10,000 Ω·cm²
  oxygenPermeabilityMPerS: { min: 1e-9, max: 5e-4, unit: 'm/s' as const },
  thicknessIndependentAsrFraction: { min: 0, max: 1, unit: '1' as const },
} as const;

export function isCustomCathodeId(id: string): boolean {
  return typeof id === 'string' && id.startsWith(CUSTOM_CATHODE_ID_PREFIX);
}

export function isCustomMembraneId(id: string): boolean {
  return typeof id === 'string' && id.startsWith(CUSTOM_MEMBRANE_ID_PREFIX);
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
}

function slugifyId(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return base || 'material';
}

function mapCustomStatus(status: CustomParameterStatus): ValueProvenanceStatus {
  switch (status) {
    case 'measured':
      return 'measured';
    case 'fitted':
      return 'fitted';
    case 'unknown':
      return 'unknown';
    case 'assumed':
    case 'illustrative':
      return 'illustrative';
  }
}

export function computeCustomCathodeContentHash(draft: CustomCathodeProfileDraft): string {
  const sp = draft.solverParameters;
  const canonical = JSON.stringify({
    name: draft.name.trim(),
    sampleCode: (draft.sampleCode ?? '').trim(),
    chemistryClass: draft.chemistryClass,
    orrElectronPathway: draft.orrElectronPathway,
    supportMaterial: draft.supportMaterial.trim(),
    preparationMethod: draft.preparationMethod.trim(),
    color: draft.color.trim(),
    labNotes: (draft.labNotes ?? '').trim(),
    solverParameters: {
      exchangeCurrentDensityApm2: sp.exchangeCurrentDensityApm2,
      transferCoefficientAlpha: sp.transferCoefficientAlpha,
      areaSpecificResistanceOhmM2: sp.areaSpecificResistanceOhmM2,
      coated: sp.coated,
      referenceLoadingMgPerCm2: sp.referenceLoadingMgPerCm2,
      validLoadingRangeMgPerCm2: sp.validLoadingRangeMgPerCm2,
      utilizationHalfLoadingMgPerCm2: sp.utilizationHalfLoadingMgPerCm2,
    },
  });
  return fnv1aHex(canonical);
}

export function computeCustomMembraneContentHash(draft: CustomMembraneProfileDraft): string {
  const sp = draft.solverParameters;
  const canonical = JSON.stringify({
    name: draft.name.trim(),
    sampleCode: (draft.sampleCode ?? '').trim(),
    color: draft.color.trim(),
    labNotes: (draft.labNotes ?? '').trim(),
    solverParameters: {
      referenceThicknessM: sp.referenceThicknessM,
      thicknessState: sp.thicknessState,
      thicknessMode: sp.thicknessMode,
      adjustableRangeM: sp.adjustableRangeM,
      thicknessIndependentAsrFraction: sp.thicknessIndependentAsrFraction,
      areaSpecificResistanceOhmM2: sp.areaSpecificResistanceOhmM2,
      oxygenPermeabilityMPerS: sp.oxygenPermeabilityMPerS,
    },
  });
  return fnv1aHex(canonical);
}

export function createCustomCathodeProfile(
  draft: CustomCathodeProfileDraft,
  createdAtUtc = new Date().toISOString()
): CustomCathodeProfileRevision {
  const contentHash = computeCustomCathodeContentHash(draft);
  const slug = slugifyId(draft.name);
  const profileId = `${CUSTOM_CATHODE_ID_PREFIX}${slug}-${contentHash.slice(0, 6)}`;
  return {
    ...cloneCustomCathodeDraft(draft),
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profileId,
    revisionId: `rev-1-${contentHash.slice(0, 8)}`,
    revisionNumber: 1,
    parentRevisionId: null,
    createdAtUtc,
    contentHash,
    archived: false,
  };
}

export function createCustomCathodeRevision(
  base: CustomCathodeProfileRevision,
  draft: CustomCathodeProfileDraft,
  createdAtUtc = new Date().toISOString()
): CustomCathodeProfileRevision {
  const contentHash = computeCustomCathodeContentHash(draft);
  const revisionNumber = base.revisionNumber + 1;
  return {
    ...cloneCustomCathodeDraft(draft),
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profileId: base.profileId,
    revisionId: `rev-${revisionNumber}-${contentHash.slice(0, 8)}`,
    revisionNumber,
    parentRevisionId: base.revisionId,
    createdAtUtc,
    contentHash,
    archived: false,
  };
}

export function createCustomMembraneProfile(
  draft: CustomMembraneProfileDraft,
  createdAtUtc = new Date().toISOString()
): CustomMembraneProfileRevision {
  const contentHash = computeCustomMembraneContentHash(draft);
  const slug = slugifyId(draft.name);
  const profileId = `${CUSTOM_MEMBRANE_ID_PREFIX}${slug}-${contentHash.slice(0, 6)}`;
  return {
    ...cloneCustomMembraneDraft(draft),
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profileId,
    revisionId: `rev-1-${contentHash.slice(0, 8)}`,
    revisionNumber: 1,
    parentRevisionId: null,
    createdAtUtc,
    contentHash,
    archived: false,
  };
}

export function createCustomMembraneRevision(
  base: CustomMembraneProfileRevision,
  draft: CustomMembraneProfileDraft,
  createdAtUtc = new Date().toISOString()
): CustomMembraneProfileRevision {
  const contentHash = computeCustomMembraneContentHash(draft);
  const revisionNumber = base.revisionNumber + 1;
  return {
    ...cloneCustomMembraneDraft(draft),
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profileId: base.profileId,
    revisionId: `rev-${revisionNumber}-${contentHash.slice(0, 8)}`,
    revisionNumber,
    parentRevisionId: base.revisionId,
    createdAtUtc,
    contentHash,
    archived: false,
  };
}

function cloneQty<T extends string>(q: CustomComponentQuantity<T>): CustomComponentQuantity<T> {
  return {
    value: q.value,
    unit: q.unit,
    status: q.status,
    basis: q.basis,
    source: q.source,
    ...(q.method !== undefined ? { method: q.method } : {}),
    ...(q.note !== undefined ? { note: q.note } : {}),
  };
}

export function cloneCustomCathodeDraft(draft: CustomCathodeProfileDraft): CustomCathodeProfileDraft {
  const sp = draft.solverParameters;
  return {
    name: draft.name.trim(),
    ...(draft.sampleCode !== undefined ? { sampleCode: draft.sampleCode.trim() } : {}),
    chemistryClass: draft.chemistryClass,
    orrElectronPathway: draft.orrElectronPathway,
    supportMaterial: draft.supportMaterial.trim(),
    preparationMethod: draft.preparationMethod.trim(),
    color: draft.color.trim() || '#64748b',
    ...(draft.labNotes !== undefined ? { labNotes: draft.labNotes.trim() } : {}),
    solverParameters: {
      exchangeCurrentDensityApm2: cloneQty(sp.exchangeCurrentDensityApm2),
      transferCoefficientAlpha: cloneQty(sp.transferCoefficientAlpha),
      areaSpecificResistanceOhmM2: cloneQty(sp.areaSpecificResistanceOhmM2),
      coated: Boolean(sp.coated),
      referenceLoadingMgPerCm2: cloneQty(sp.referenceLoadingMgPerCm2),
      validLoadingRangeMgPerCm2: sp.validLoadingRangeMgPerCm2
        ? [sp.validLoadingRangeMgPerCm2[0], sp.validLoadingRangeMgPerCm2[1]]
        : null,
      utilizationHalfLoadingMgPerCm2: cloneQty(sp.utilizationHalfLoadingMgPerCm2),
    },
  };
}

export function cloneCustomCathodeProfile(
  rev: CustomCathodeProfileRevision
): CustomCathodeProfileRevision {
  return {
    ...cloneCustomCathodeDraft(rev),
    schemaVersion: rev.schemaVersion,
    profileId: rev.profileId,
    revisionId: rev.revisionId,
    revisionNumber: rev.revisionNumber,
    parentRevisionId: rev.parentRevisionId,
    createdAtUtc: rev.createdAtUtc,
    contentHash: rev.contentHash,
    archived: Boolean(rev.archived),
  };
}

export function cloneCustomMembraneDraft(draft: CustomMembraneProfileDraft): CustomMembraneProfileDraft {
  const sp = draft.solverParameters;
  return {
    name: draft.name.trim(),
    ...(draft.sampleCode !== undefined ? { sampleCode: draft.sampleCode.trim() } : {}),
    color: draft.color.trim() || '#0284c7',
    ...(draft.labNotes !== undefined ? { labNotes: draft.labNotes.trim() } : {}),
    solverParameters: {
      referenceThicknessM: cloneQty(sp.referenceThicknessM),
      thicknessState: sp.thicknessState,
      thicknessMode: sp.thicknessMode,
      adjustableRangeM: sp.adjustableRangeM
        ? [sp.adjustableRangeM[0], sp.adjustableRangeM[1]]
        : null,
      thicknessIndependentAsrFraction: cloneQty(sp.thicknessIndependentAsrFraction),
      areaSpecificResistanceOhmM2: cloneQty(sp.areaSpecificResistanceOhmM2),
      oxygenPermeabilityMPerS: cloneQty(sp.oxygenPermeabilityMPerS),
    },
  };
}

export function cloneCustomMembraneProfile(
  rev: CustomMembraneProfileRevision
): CustomMembraneProfileRevision {
  return {
    ...cloneCustomMembraneDraft(rev),
    schemaVersion: rev.schemaVersion,
    profileId: rev.profileId,
    revisionId: rev.revisionId,
    revisionNumber: rev.revisionNumber,
    parentRevisionId: rev.parentRevisionId,
    createdAtUtc: rev.createdAtUtc,
    contentHash: rev.contentHash,
    archived: Boolean(rev.archived),
  };
}

function validateBoundedQty(
  q: unknown,
  label: string,
  min: number,
  max: number,
  expectedUnit: string,
  allowUnknown: boolean,
  errors: string[]
): void {
  if (!q || typeof q !== 'object') {
    errors.push(`${label} must be an object`);
    return;
  }
  const obj = q as CustomComponentQuantity;
  if (obj.unit !== expectedUnit) {
    errors.push(`${label} unit must be "${expectedUnit}"`);
  }
  if (obj.status === 'unknown') {
    if (!allowUnknown) {
      errors.push(`${label} is required by the solver and cannot be unknown`);
    }
    if (obj.value !== null) {
      errors.push(`${label} with status "unknown" must have value === null`);
    }
    return;
  }
  if (typeof obj.value !== 'number' || !Number.isFinite(obj.value)) {
    errors.push(`${label} must be a finite number`);
    return;
  }
  if (obj.value < min || obj.value > max) {
    errors.push(`${label} (${obj.value} ${expectedUnit}) must be within [${min}, ${max}]`);
  }
}

export function validateCustomCathodeProfile(
  candidate: unknown,
  options: { readonly verifyContentHash?: boolean } = {}
): CustomComponentValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!candidate || typeof candidate !== 'object') {
    return { valid: false, errors: ['customCathodeProfile must be an object'], warnings };
  }
  const rev = candidate as CustomCathodeProfileRevision;
  if (rev.schemaVersion !== CUSTOM_COMPONENT_SCHEMA_VERSION) {
    errors.push(`unsupported customCathodeProfile schemaVersion: ${String(rev.schemaVersion)}`);
  }
  if (!isCustomCathodeId(rev.profileId)) {
    errors.push(`profileId must start with "${CUSTOM_CATHODE_ID_PREFIX}"`);
  }
  if (typeof rev.name !== 'string' || rev.name.trim().length < 2) {
    errors.push('custom cathode name must be at least 2 characters');
  }
  if (!rev.solverParameters || typeof rev.solverParameters !== 'object') {
    return { valid: false, errors: [...errors, 'solverParameters is required'], warnings };
  }
  const sp = rev.solverParameters;
  validateBoundedQty(
    sp.exchangeCurrentDensityApm2,
    'exchangeCurrentDensityApm2',
    CUSTOM_CATHODE_DOMAINS.exchangeCurrentDensityApm2.min,
    CUSTOM_CATHODE_DOMAINS.exchangeCurrentDensityApm2.max,
    'A/m²',
    false,
    errors
  );
  validateBoundedQty(
    sp.transferCoefficientAlpha,
    'transferCoefficientAlpha',
    CUSTOM_CATHODE_DOMAINS.transferCoefficientAlpha.min,
    CUSTOM_CATHODE_DOMAINS.transferCoefficientAlpha.max,
    '1',
    false,
    errors
  );
  validateBoundedQty(
    sp.areaSpecificResistanceOhmM2,
    'areaSpecificResistanceOhmM2',
    CUSTOM_CATHODE_DOMAINS.areaSpecificResistanceOhmM2.min,
    CUSTOM_CATHODE_DOMAINS.areaSpecificResistanceOhmM2.max,
    'Ω·m²',
    false,
    errors
  );
  if (sp.coated) {
    validateBoundedQty(
      sp.referenceLoadingMgPerCm2,
      'referenceLoadingMgPerCm2',
      CUSTOM_CATHODE_DOMAINS.referenceLoadingMgPerCm2.min,
      CUSTOM_CATHODE_DOMAINS.referenceLoadingMgPerCm2.max,
      'mg/cm²',
      false,
      errors
    );
    validateBoundedQty(
      sp.utilizationHalfLoadingMgPerCm2,
      'utilizationHalfLoadingMgPerCm2',
      CUSTOM_CATHODE_DOMAINS.utilizationHalfLoadingMgPerCm2.min,
      CUSTOM_CATHODE_DOMAINS.utilizationHalfLoadingMgPerCm2.max,
      'mg/cm²',
      true,
      errors
    );
    if (sp.validLoadingRangeMgPerCm2 !== null) {
      const [lo, hi] = sp.validLoadingRangeMgPerCm2;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || lo >= hi) {
        errors.push('validLoadingRangeMgPerCm2 must satisfy 0 < min < max');
      }
    }
  } else if (sp.referenceLoadingMgPerCm2.value !== null) {
    errors.push('uncoated/monolithic custom cathode must have referenceLoadingMgPerCm2.value === null');
  }

  if (options.verifyContentHash && errors.length === 0) {
    const expected = computeCustomCathodeContentHash(rev);
    if (rev.contentHash !== expected) {
      errors.push('customCathodeProfile contentHash mismatch (tampered or corrupted revision)');
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

export function validateCustomMembraneProfile(
  candidate: unknown,
  options: { readonly verifyContentHash?: boolean } = {}
): CustomComponentValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!candidate || typeof candidate !== 'object') {
    return { valid: false, errors: ['customMembraneProfile must be an object'], warnings };
  }
  const rev = candidate as CustomMembraneProfileRevision;
  if (rev.schemaVersion !== CUSTOM_COMPONENT_SCHEMA_VERSION) {
    errors.push(`unsupported customMembraneProfile schemaVersion: ${String(rev.schemaVersion)}`);
  }
  if (!isCustomMembraneId(rev.profileId)) {
    errors.push(`profileId must start with "${CUSTOM_MEMBRANE_ID_PREFIX}"`);
  }
  if (typeof rev.name !== 'string' || rev.name.trim().length < 2) {
    errors.push('custom membrane name must be at least 2 characters');
  }
  if (!rev.solverParameters || typeof rev.solverParameters !== 'object') {
    return { valid: false, errors: [...errors, 'solverParameters is required'], warnings };
  }
  const sp = rev.solverParameters;
  validateBoundedQty(
    sp.referenceThicknessM,
    'referenceThicknessM',
    CUSTOM_MEMBRANE_DOMAINS.referenceThicknessM.min,
    CUSTOM_MEMBRANE_DOMAINS.referenceThicknessM.max,
    'm',
    false,
    errors
  );
  validateBoundedQty(
    sp.areaSpecificResistanceOhmM2,
    'areaSpecificResistanceOhmM2',
    CUSTOM_MEMBRANE_DOMAINS.areaSpecificResistanceOhmM2.min,
    CUSTOM_MEMBRANE_DOMAINS.areaSpecificResistanceOhmM2.max,
    'Ω·m²',
    false,
    errors
  );
  validateBoundedQty(
    sp.oxygenPermeabilityMPerS,
    'oxygenPermeabilityMPerS',
    CUSTOM_MEMBRANE_DOMAINS.oxygenPermeabilityMPerS.min,
    CUSTOM_MEMBRANE_DOMAINS.oxygenPermeabilityMPerS.max,
    'm/s',
    true,
    errors
  );
  if (sp.oxygenPermeabilityMPerS.status === 'unknown') {
    warnings.push('custom_membrane_ko2_unknown');
  }
  if (sp.thicknessMode === 'adjustable') {
    if (!sp.adjustableRangeM || sp.adjustableRangeM.length !== 2) {
      errors.push('adjustable custom membrane requires adjustableRangeM [min, max]');
    } else {
      const [lo, hi] = sp.adjustableRangeM;
      const refL = sp.referenceThicknessM.value ?? 0;
      if (
        !Number.isFinite(lo) ||
        !Number.isFinite(hi) ||
        lo < CUSTOM_MEMBRANE_DOMAINS.referenceThicknessM.min ||
        hi > CUSTOM_MEMBRANE_DOMAINS.referenceThicknessM.max ||
        lo >= hi
      ) {
        errors.push('adjustableRangeM must be within [10 µm, 25 mm] with min < max');
      } else if (refL < lo - 1e-12 || refL > hi + 1e-12) {
        errors.push('referenceThicknessM must lie inside adjustableRangeM');
      }
    }
    validateBoundedQty(
      sp.thicknessIndependentAsrFraction,
      'thicknessIndependentAsrFraction',
      0,
      1,
      '1',
      false,
      errors
    );
  }

  if (options.verifyContentHash && errors.length === 0) {
    const expected = computeCustomMembraneContentHash(rev);
    if (rev.contentHash !== expected) {
      errors.push('customMembraneProfile contentHash mismatch (tampered or corrupted revision)');
    }
  }
  return { valid: errors.length === 0, errors, warnings };
}

export function toCatalogProvenancedQty<TUnit extends string>(
  q: CustomComponentQuantity<TUnit>,
  fallbackBasis: ProvenancedQuantity<TUnit>['basis'],
  defaultNote?: string
): ProvenancedQuantity<TUnit> {
  const status = mapCustomStatus(q.status);
  return {
    value: status === 'unknown' ? null : q.value,
    unit: q.unit,
    basis: fallbackBasis,
    conditions: 'Local laboratory custom material profile (browser-only)',
    method: q.method?.trim() || 'User-entered / local laboratory characterization',
    status,
    source: q.source.trim() || 'Local laboratory custom material',
    note: q.note ?? defaultNote,
    license: 'Local user profile (browser-only)',
  };
}

export function formatCustomCathodeTafelHint(alphaC: number, tempK = 298.15): number {
  return deriveTafelSlopeMvPerDecade(alphaC, tempK);
}

// ============================================================================
// LOCAL-FIRST STORAGE HELPERS (Browser localStorage with SSR/Worker fallback)
// ============================================================================

export function createEmptyCustomCathodeLibrary(): CustomCathodeLibraryStore {
  return { schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION, profiles: {} };
}

export function createEmptyCustomMembraneLibrary(): CustomMembraneLibraryStore {
  return { schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION, profiles: {} };
}

export function loadCustomCathodeLibrary(
  storageOverride?: StorageLike | null
): CustomCathodeLibraryStore {
  const raw = readCustomLibraryRawPayload(CUSTOM_CATHODE_STORAGE_KEY, storageOverride);
  if (!raw) return createEmptyCustomCathodeLibrary();
  try {
    const parsed = JSON.parse(raw) as CustomCathodeLibraryStore;
    if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object') {
      return createEmptyCustomCathodeLibrary();
    }
    const clean: Record<string, CustomCathodeProfileRevision[]> = {};
    for (const [id, list] of Object.entries(parsed.profiles)) {
      if (!Array.isArray(list)) continue;
      const validList = list
        .filter((r) => validateCustomCathodeProfile(r, { verifyContentHash: true }).valid)
        .map((r) => cloneCustomCathodeProfile(r));
      if (validList.length > 0) clean[id] = validList;
    }
    return { schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION, profiles: clean };
  } catch {
    return createEmptyCustomCathodeLibrary();
  }
}

export function saveCustomCathodeLibrary(
  store: CustomCathodeLibraryStore,
  storageOverride?: StorageLike | null
): CustomLibraryPersistResult {
  return persistCustomLibraryPayload('cathode', CUSTOM_CATHODE_STORAGE_KEY, store, storageOverride);
}

export function upsertCustomCathodeInStore(
  store: CustomCathodeLibraryStore,
  rev: CustomCathodeProfileRevision
): CustomCathodeLibraryStore {
  const existing = store.profiles[rev.profileId] ?? [];
  const nextList = [...existing.filter((r) => r.revisionId !== rev.revisionId), cloneCustomCathodeProfile(rev)].sort(
    (a, b) => a.revisionNumber - b.revisionNumber
  );
  return {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profiles: { ...store.profiles, [rev.profileId]: nextList },
  };
}

export function setCustomCathodeArchivedInStore(
  store: CustomCathodeLibraryStore,
  profileId: string,
  archived: boolean
): CustomCathodeLibraryStore {
  const existing = store.profiles[profileId];
  if (!existing || existing.length === 0) return store;
  const nextList = existing.map((r) => ({ ...cloneCustomCathodeProfile(r), archived }));
  return {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profiles: { ...store.profiles, [profileId]: nextList },
  };
}

export function getLatestCustomCathodeRevisions(
  store: CustomCathodeLibraryStore,
  options: { readonly includeArchived?: boolean } = {}
): readonly CustomCathodeProfileRevision[] {
  const out: CustomCathodeProfileRevision[] = [];
  for (const list of Object.values(store.profiles)) {
    if (!list || list.length === 0) continue;
    const latest = list[list.length - 1];
    if (!options.includeArchived && latest.archived) continue;
    out.push(latest);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function loadCustomMembraneLibrary(
  storageOverride?: StorageLike | null
): CustomMembraneLibraryStore {
  const raw = readCustomLibraryRawPayload(CUSTOM_MEMBRANE_STORAGE_KEY, storageOverride);
  if (!raw) return createEmptyCustomMembraneLibrary();
  try {
    const parsed = JSON.parse(raw) as CustomMembraneLibraryStore;
    if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object') {
      return createEmptyCustomMembraneLibrary();
    }
    const clean: Record<string, CustomMembraneProfileRevision[]> = {};
    for (const [id, list] of Object.entries(parsed.profiles)) {
      if (!Array.isArray(list)) continue;
      const validList = list
        .filter((r) => validateCustomMembraneProfile(r, { verifyContentHash: true }).valid)
        .map((r) => cloneCustomMembraneProfile(r));
      if (validList.length > 0) clean[id] = validList;
    }
    return { schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION, profiles: clean };
  } catch {
    return createEmptyCustomMembraneLibrary();
  }
}

export function saveCustomMembraneLibrary(
  store: CustomMembraneLibraryStore,
  storageOverride?: StorageLike | null
): CustomLibraryPersistResult {
  return persistCustomLibraryPayload('membrane', CUSTOM_MEMBRANE_STORAGE_KEY, store, storageOverride);
}

export function upsertCustomMembraneInStore(
  store: CustomMembraneLibraryStore,
  rev: CustomMembraneProfileRevision
): CustomMembraneLibraryStore {
  const existing = store.profiles[rev.profileId] ?? [];
  const nextList = [...existing.filter((r) => r.revisionId !== rev.revisionId), cloneCustomMembraneProfile(rev)].sort(
    (a, b) => a.revisionNumber - b.revisionNumber
  );
  return {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profiles: { ...store.profiles, [rev.profileId]: nextList },
  };
}

export function setCustomMembraneArchivedInStore(
  store: CustomMembraneLibraryStore,
  profileId: string,
  archived: boolean
): CustomMembraneLibraryStore {
  const existing = store.profiles[profileId];
  if (!existing || existing.length === 0) return store;
  const nextList = existing.map((r) => ({ ...cloneCustomMembraneProfile(r), archived }));
  return {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    profiles: { ...store.profiles, [profileId]: nextList },
  };
}

export function getLatestCustomMembraneRevisions(
  store: CustomMembraneLibraryStore,
  options: { readonly includeArchived?: boolean } = {}
): readonly CustomMembraneProfileRevision[] {
  const out: CustomMembraneProfileRevision[] = [];
  for (const list of Object.values(store.profiles)) {
    if (!list || list.length === 0) continue;
    const latest = list[list.length - 1];
    if (!options.includeArchived && latest.archived) continue;
    out.push(latest);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ============================================================================
// VALIDATED LOCAL JSON EXPORT / IMPORT (#45 CONTRACT)
// ============================================================================

export interface CustomCathodeExportBundle {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly kind: 'mfc-lab-custom-cathodes';
  readonly privacyScope: 'local_only';
  readonly exportedAtUtc: string;
  readonly profiles: Readonly<Record<string, readonly CustomCathodeProfileRevision[]>>;
}

export interface CustomMembraneExportBundle {
  readonly schemaVersion: typeof CUSTOM_COMPONENT_SCHEMA_VERSION;
  readonly kind: 'mfc-lab-custom-membranes';
  readonly privacyScope: 'local_only';
  readonly exportedAtUtc: string;
  readonly profiles: Readonly<Record<string, readonly CustomMembraneProfileRevision[]>>;
}

export interface CustomComponentImportResult<T> {
  readonly ok: boolean;
  readonly revisions: readonly T[];
  readonly errors: readonly string[];
}

export function exportCustomCathodeLibraryJson(store: CustomCathodeLibraryStore): string {
  const bundle: CustomCathodeExportBundle = {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    kind: 'mfc-lab-custom-cathodes',
    privacyScope: 'local_only',
    exportedAtUtc: new Date().toISOString(),
    profiles: store.profiles,
  };
  return JSON.stringify(bundle, null, 2);
}

export function exportCustomMembraneLibraryJson(store: CustomMembraneLibraryStore): string {
  const bundle: CustomMembraneExportBundle = {
    schemaVersion: CUSTOM_COMPONENT_SCHEMA_VERSION,
    kind: 'mfc-lab-custom-membranes',
    privacyScope: 'local_only',
    exportedAtUtc: new Date().toISOString(),
    profiles: store.profiles,
  };
  return JSON.stringify(bundle, null, 2);
}

function collectCandidateRevisionsFromJson(
  parsed: unknown,
  expectedKind: 'mfc-lab-custom-cathodes' | 'mfc-lab-custom-membranes'
): { candidates: unknown[]; errors: string[] } {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { candidates: [], errors: ['JSON root must be an object'] };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== undefined && obj.kind !== expectedKind) {
    return {
      candidates: [],
      errors: [`Unexpected bundle kind "${String(obj.kind)}" (expected "${expectedKind}")`],
    };
  }
  if (obj.schemaVersion !== undefined && obj.schemaVersion !== CUSTOM_COMPONENT_SCHEMA_VERSION) {
    return {
      candidates: [],
      errors: [
        `Unsupported schemaVersion "${String(obj.schemaVersion)}" (expected "${CUSTOM_COMPONENT_SCHEMA_VERSION}")`,
      ],
    };
  }
  if (obj.profiles && typeof obj.profiles === 'object' && !Array.isArray(obj.profiles)) {
    const out: unknown[] = [];
    for (const list of Object.values(obj.profiles as Record<string, unknown>)) {
      if (!Array.isArray(list)) {
        return { candidates: [], errors: ['profiles entries must be arrays of revisions'] };
      }
      out.push(...list);
    }
    if (out.length === 0) {
      return { candidates: [], errors: ['No custom profile revisions found in JSON bundle'] };
    }
    return { candidates: out, errors: [] };
  }
  if (Array.isArray(obj.revisions)) {
    if (obj.revisions.length === 0) {
      return { candidates: [], errors: ['revisions array is empty'] };
    }
    return { candidates: obj.revisions, errors: [] };
  }
  if (typeof obj.profileId === 'string' && typeof obj.revisionId === 'string') {
    return { candidates: [obj], errors: [] };
  }
  return { candidates: [], errors: ['Unrecognized custom material JSON structure'] };
}

export function parseImportedCustomCathodeJson(
  rawText: string
): CustomComponentImportResult<CustomCathodeProfileRevision> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, revisions: [], errors: ['Malformed JSON syntax'] };
  }
  const { candidates, errors: shapeErrors } = collectCandidateRevisionsFromJson(
    parsed,
    'mfc-lab-custom-cathodes'
  );
  if (shapeErrors.length > 0) {
    return { ok: false, revisions: [], errors: shapeErrors };
  }
  const errors: string[] = [];
  const validRevs: CustomCathodeProfileRevision[] = [];
  const seenKeys = new Map<string, string>();
  candidates.forEach((cand, idx) => {
    const check = validateCustomCathodeProfile(cand, { verifyContentHash: true });
    if (!check.valid) {
      errors.push(`Revision #${idx + 1}: ${check.errors.join('; ')}`);
      return;
    }
    const rev = cloneCustomCathodeProfile(cand as CustomCathodeProfileRevision);
    const revKey = `${rev.profileId}#${rev.revisionNumber}`;
    const prevHash = seenKeys.get(revKey);
    if (prevHash !== undefined && prevHash !== rev.contentHash) {
      errors.push(`Conflicting duplicate revision ${revKey} with mismatched contentHash`);
      return;
    }
    seenKeys.set(revKey, rev.contentHash);
    validRevs.push(rev);
  });
  return {
    ok: errors.length === 0 && validRevs.length > 0,
    revisions: errors.length === 0 ? validRevs : [],
    errors,
  };
}

export function parseImportedCustomMembraneJson(
  rawText: string
): CustomComponentImportResult<CustomMembraneProfileRevision> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, revisions: [], errors: ['Malformed JSON syntax'] };
  }
  const { candidates, errors: shapeErrors } = collectCandidateRevisionsFromJson(
    parsed,
    'mfc-lab-custom-membranes'
  );
  if (shapeErrors.length > 0) {
    return { ok: false, revisions: [], errors: shapeErrors };
  }
  const errors: string[] = [];
  const validRevs: CustomMembraneProfileRevision[] = [];
  const seenKeys = new Map<string, string>();
  candidates.forEach((cand, idx) => {
    const check = validateCustomMembraneProfile(cand, { verifyContentHash: true });
    if (!check.valid) {
      errors.push(`Revision #${idx + 1}: ${check.errors.join('; ')}`);
      return;
    }
    const rev = cloneCustomMembraneProfile(cand as CustomMembraneProfileRevision);
    const revKey = `${rev.profileId}#${rev.revisionNumber}`;
    const prevHash = seenKeys.get(revKey);
    if (prevHash !== undefined && prevHash !== rev.contentHash) {
      errors.push(`Conflicting duplicate revision ${revKey} with mismatched contentHash`);
      return;
    }
    seenKeys.set(revKey, rev.contentHash);
    validRevs.push(rev);
  });
  return {
    ok: errors.length === 0 && validRevs.length > 0,
    revisions: errors.length === 0 ? validRevs : [],
    errors,
  };
}
