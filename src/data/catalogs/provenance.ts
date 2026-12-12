/**
 * Versioned Scientific Data Provenance & SI Unit Contract
 *
 * Establishes strict physical-basis separation across material, catalyst, GDL,
 * separator, and microorganism catalogs (GitHub Issue #3, AGENTS.md §3).
 *
 * Core invariants:
 * - Missing or unverified properties MUST have `value: null` and `status: 'unknown'`.
 * - N₂ adsorption BET area (`BET_N2`), projected geometric area (`projected_area`),
 *   biofilm-accessible macro/mesopore area (`bio_accessible_ratio`), volumetric internal
 *   area (`volumetric_electrode`), and electrochemical active area (`ECSA_CV`) are
 *   strictly distinct physical quantities and must never be conflated.
 * - Headline peak power values from unlike published cells carry `contextOnly: true`
 *   and are forbidden as simulation solver inputs.
 */

export const CATALOG_SCHEMA_VERSION = '1.0.0' as const;
export type CatalogSchemaVersion = typeof CATALOG_SCHEMA_VERSION;

export const UPSTREAM_PROVENANCE = {
  messSimulations: {
    repo: 'Messai-io/MESS-Simulations',
    commit: 'dfe8c86f0279cd74c40213a389bacd2c3ce9921a',
    license: 'MIT',
    attribution: 'Sam Frons / MESSAI Community (2025)',
  },
  messMaterials: {
    repo: 'Messai-io/MESS-Materials',
    commit: '98c71d689105f2c869d1dd2cbaf95deed54646f9',
    license: 'CC-BY-4.0',
    attribution:
      'MESSAI Community (2025), CC-BY-4.0; Materials Project: Jain et al. (2013), APL Materials 1(1), 011002 (10.1063/1.4812323)',
  },
  messMicrobes: {
    repo: 'Messai-io/MESS-Microbes',
    commit: 'fb8b5a50ecda422fc56bb052a4b5bf2482261945',
    license: 'MIT',
    attribution: 'MESSAI Community (2025), MIT',
  },
  messParameters: {
    repo: 'Messai-io/MESS-Parameters',
    commit: '884827a65b6c0ea60c45273f352c37ac538aaf43',
    license: 'CC-BY-4.0',
    attribution: 'MESSAI Community (2025), CC-BY-4.0',
  },
} as const;

export type ValueProvenanceStatus =
  | 'measured'
  | 'literature_range'
  | 'fitted'
  | 'illustrative'
  | 'unknown';

export const VALID_PROVENANCE_STATUSES: readonly ValueProvenanceStatus[] = [
  'measured',
  'literature_range',
  'fitted',
  'illustrative',
  'unknown',
] as const;

export type QuantityPhysicalBasis =
  | 'BET_N2'
  | 'projected_area'
  | 'bio_accessible_ratio'
  | 'volumetric_electrode'
  | 'ECSA_CV'
  | 'bulk_solid'
  | 'effective_porous_wet'
  | 'porous_void_fraction'
  | 'surface_wetting'
  | 'bio_interface'
  | 'context_only_unlike_cells'
  | 'kinetic_apparent'
  | 'gdl_transport'
  | 'membrane_ionic'
  | 'economic_estimate'
  | 'organism_window'
  | 'redox_potential'
  | 'substrate_compatibility'
  | 'biofilm_kinetics';

export interface ProvenancedQuantity<TUnit extends string = string> {
  /** Numeric value in canonical SI/declared unit, or `null` strictly when `status === 'unknown'`. */
  readonly value: number | null;
  /** Canonical unit string (e.g. 'm²/g', 'm²/m³', 'S/m', 'A/m²', 'Ω·m²', 'm', 'm/s', '1', 'deg'). */
  readonly unit: TUnit;
  /** Documented lower and upper bounds in the same unit when available. */
  readonly range?: readonly [number, number];
  /** Reported standard uncertainty (±) in the same unit when available. */
  readonly uncertainty?: number;
  /** Explicit physical normalization / measurement basis so distinct quantities are never conflated. */
  readonly basis: QuantityPhysicalBasis;
  /** Measurement or applicability conditions (electrolyte, pH, temperature, compression, etc.). */
  readonly conditions: string;
  /** Experimental method or estimation basis (e.g. 'N2 BET', 'EIS', 'Geometric fiber calc'). */
  readonly method: string;
  /** Epistemic status distinguishing primary measurements from ranges, fits, illustrations, and unknowns. */
  readonly status: ValueProvenanceStatus;
  /** Primary study citation (Author/Year/DOI) or upstream dataset/commit identifier. */
  readonly source: string;
  /** SPDX license identifier or literature provenance descriptor. */
  readonly license: string;
  /** When true, this value is contextual metadata only and MUST NEVER be used as a solver input. */
  readonly contextOnly?: boolean;
  /** Optional scientific caveat, unit-quarantine explanation, or reconciliation note. */
  readonly note?: string;
}

/**
 * Typed contract for future experiment-local Research Mode parameter overrides
 * (Issue #5 / #6), preserving units, valid domain, and user provenance without
 * mutating the global read-only catalog records.
 */
export interface ExperimentParameterOverride {
  readonly parameterPath: string;
  readonly overrideValue: number;
  readonly unit: string;
  readonly validRange?: readonly [number, number];
  readonly status: Exclude<ValueProvenanceStatus, 'unknown'>;
  readonly source: string;
  readonly reason?: string;
}

export interface ManifestCatalogSelectionSummary {
  readonly id: string;
  readonly name: string;
  readonly source: string;
  readonly license: string;
  readonly keyStatuses: Readonly<Record<string, ValueProvenanceStatus>>;
}

export interface ManifestCatalogProvenance {
  readonly catalogSchemaVersion: CatalogSchemaVersion;
  readonly anodeMaterial: ManifestCatalogSelectionSummary;
  readonly surfaceTreatment: ManifestCatalogSelectionSummary;
  readonly cathodeCatalyst: ManifestCatalogSelectionSummary;
  readonly gdl: ManifestCatalogSelectionSummary;
  readonly cathodeAssemblyPresetId?: string | null;
  readonly membraneMaterial: ManifestCatalogSelectionSummary;
  readonly microbe: ManifestCatalogSelectionSummary;
  readonly gdlCatalogueNote: string;
}

const GAS_CONSTANT_SI = 8.314462618; // J/(mol·K) CODATA 2018
const FARADAY_SI = 96485.33212; // C/mol CODATA 2018

/**
 * Computes the thermodynamically consistent single-electron rate-determining step
 * (n_rds = 1) Tafel slope [mV/decade] from apparent transfer coefficient alpha:
 *   b(T) = ln(10) * R * T / (alpha * F) * 1000
 */
export function deriveTafelSlopeMvPerDecade(alpha: number, temperatureK = 298.15): number {
  if (!Number.isFinite(alpha) || alpha <= 0 || !Number.isFinite(temperatureK) || temperatureK <= 0) {
    return Number.NaN;
  }
  return ((Math.LN10 * GAS_CONSTANT_SI * temperatureK) / (alpha * FARADAY_SI)) * 1000;
}

/**
 * Helper to construct a strictly honest `unknown` (`value: null`) ProvenancedQuantity.
 */
export function unknownQuantity<TUnit extends string>(params: {
  unit: TUnit;
  basis: QuantityPhysicalBasis;
  conditions: string;
  method: string;
  source: string;
  license: string;
  contextOnly?: boolean;
  note?: string;
}): ProvenancedQuantity<TUnit> {
  return {
    value: null,
    unit: params.unit,
    basis: params.basis,
    conditions: params.conditions,
    method: params.method,
    status: 'unknown',
    source: params.source,
    license: params.license,
    ...(params.contextOnly ? { contextOnly: true } : {}),
    ...(params.note ? { note: params.note } : {}),
  };
}

/**
 * Validates all schema and epistemic invariants on a single ProvenancedQuantity.
 * Returns an array of human-readable error strings (empty when valid).
 */
export function validateProvenancedQuantity(
  qty: ProvenancedQuantity,
  label: string
): string[] {
  const errors: string[] = [];
  if (!VALID_PROVENANCE_STATUSES.includes(qty.status)) {
    errors.push(`${label}: invalid provenance status "${String(qty.status)}"`);
  }
  if (qty.status === 'unknown') {
    if (qty.value !== null) {
      errors.push(`${label}: status is "unknown" but value is non-null (${String(qty.value)})`);
    }
  } else {
    if (qty.value === null || !Number.isFinite(qty.value)) {
      errors.push(`${label}: status "${qty.status}" requires a finite numeric value`);
    }
  }
  if (!qty.unit || qty.unit.trim().length === 0) {
    errors.push(`${label}: unit must be non-empty`);
  }
  if (!qty.source || qty.source.trim().length === 0) {
    errors.push(`${label}: source must be non-empty`);
  }
  if (!qty.license || qty.license.trim().length === 0) {
    errors.push(`${label}: license must be non-empty`);
  }
  if (!qty.conditions || qty.conditions.trim().length === 0) {
    errors.push(`${label}: conditions must be non-empty`);
  }
  if (!qty.method || qty.method.trim().length === 0) {
    errors.push(`${label}: method must be non-empty`);
  }
  if (qty.range !== undefined) {
    const [lo, hi] = qty.range;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      errors.push(`${label}: invalid range [${String(lo)}, ${String(hi)}]`);
    } else if (qty.value !== null && (qty.value < lo - 1e-12 || qty.value > hi + 1e-12)) {
      errors.push(`${label}: value ${qty.value} falls outside declared range [${lo}, ${hi}]`);
    }
  }
  if (qty.uncertainty !== undefined && (!Number.isFinite(qty.uncertainty) || qty.uncertainty < 0)) {
    errors.push(`${label}: uncertainty must be finite and >= 0`);
  }
  return errors;
}

/**
 * Validates an ExperimentParameterOverride before storing in a manifest or applying in Research Mode.
 */
export function validateExperimentParameterOverride(
  override: ExperimentParameterOverride
): string[] {
  const errors: string[] = [];
  if (!override || typeof override !== 'object') {
    return ['override entry must be an object'];
  }
  if (typeof override.parameterPath !== 'string' || override.parameterPath.trim().length === 0) {
    errors.push('parameterPath must be non-empty');
  }
  if (!Number.isFinite(override.overrideValue)) {
    errors.push(`${override.parameterPath}: overrideValue must be finite`);
  }
  if (!override.unit || override.unit.trim().length === 0) {
    errors.push(`${override.parameterPath}: unit must be non-empty`);
  }
  if (!override.source || override.source.trim().length === 0) {
    errors.push(`${override.parameterPath}: source/justification must be non-empty`);
  }
  if (
    override.status !== 'measured' &&
    override.status !== 'literature_range' &&
    override.status !== 'fitted' &&
    override.status !== 'illustrative'
  ) {
    errors.push(`${override.parameterPath}: invalid override status "${String(override.status)}"`);
  }
  if (override.validRange !== undefined) {
    const [lo, hi] = override.validRange;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      errors.push(`${override.parameterPath}: invalid validRange`);
    } else if (override.overrideValue < lo || override.overrideValue > hi) {
      errors.push(
        `${override.parameterPath}: overrideValue ${override.overrideValue} outside validRange [${lo}, ${hi}]`
      );
    }
  }
  return errors;
}
