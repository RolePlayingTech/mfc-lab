import {
  cloneCustomCathodeProfile,
  cloneCustomMembraneProfile,
  type CustomCathodeProfileRevision,
  type CustomMembraneProfileRevision,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../data/catalogs/customComponents.ts';
import {
  cloneCustomAnodeProfile,
  type CustomAnodeProfileRevision,
  validateCustomAnodeProfile,
} from '../data/catalogs/customMaterials.ts';
import {
  CATALOG_SCHEMA_VERSION,
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  hasAnodeMaterial,
  hasCathodeMaterial,
  hasGdl,
  resolveAnodeThicknessDomain,
} from '../data/catalogs/materials.ts';
import { getDefaultSubstrateForMicrobe, hasMicrobe } from '../data/catalogs/microbes.ts';
import {
  type ExperimentParameterOverride,
  validateExperimentParameterOverride,
} from '../data/catalogs/provenance.ts';
import { getPresetForTopology } from '../data/presets.ts';
import { PHYSICAL_CONSTANTS } from './constants.ts';
import { validateConfig } from './engine.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ReactorTopology,
  type SchemaVersion,
  type SimulationConfig,
} from './types.ts';

// 0.9.0: separator thickness law + A_mem = A_c (Air-Cathode), Nafion 117 k_O2 corrected to Kim et al. 2007 (Issue #23)
export const CURRENT_MODEL_VERSION = 'mfc-lab-model-0.9.0' as const;
export const CURRENT_SOLVER_VERSION = 'rk4-l1-fvm40-l2-v0.8.0' as const;

export const LEGACY_CONFIG_SCHEMA_VERSIONS: ReadonlySet<string> = new Set([
  '0.2.0',
  '0.3.0',
  '0.4.0',
  '0.5.0',
  '0.6.0',
]);

export const SUPPORTED_CONFIG_SCHEMA_VERSIONS: ReadonlySet<string> = new Set([
  '0.2.0',
  '0.3.0',
  '0.4.0',
  '0.5.0',
  '0.6.0',
  CURRENT_SCHEMA_VERSION,
]);

export const SUPPORTED_MANIFEST_SCHEMA_VERSIONS: ReadonlySet<string> = new Set([
  '0.2.0',
  '0.3.0',
  '0.4.0',
  '0.5.0',
  '0.6.0',
  CURRENT_SCHEMA_VERSION,
  '0.8.0',
]);

const VALID_OVERRIDE_STATUSES: ReadonlySet<string> = new Set([
  'measured',
  'literature_range',
  'fitted',
  'illustrative',
]);

const KNOWN_LEGACY_MODEL_VERSION_RE = /^mfc-lab-model-0\.[2-8]\.\d+$/;
const KNOWN_LEGACY_SOLVER_VERSION_RE = /^rk4-l1(?:-fvm\d+-l2)?-v0\.[2-8]\.\d+$/;

const INFINITY_TOKEN = 'Infinity';

const INFINITY_ALLOWED_KEYS = new Set<string>([
  'externalResistanceOhm',
  'electronSupplyBoundA',
  'previousValue',
  'currentValue',
  'rExtMaxOhm',
  'fisherConditionNumber',
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates an untrusted override array strictly as `unknown` BEFORE calling
 * `validateExperimentParameterOverride` or `validateConfig`, guaranteeing non-string
 * `unit`/`source`, non-iterable `validRange`, or malformed entries return structured
 * errors and NEVER throw TypeError.
 */
export function validateUntrustedOverrides(
  raw: unknown,
  label = 'parameterOverrides'
): { valid: boolean; errors: string[]; overrides: ExperimentParameterOverride[] } {
  if (!Array.isArray(raw)) {
    return { valid: false, errors: [`${label} must be an array when provided`], overrides: [] };
  }

  const errors: string[] = [];
  const overrides: ExperimentParameterOverride[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const itemLabel = `${label}[${i}]`;
    if (!isPlainObject(item)) {
      errors.push(`${itemLabel}: override entry must be a plain object`);
      continue;
    }

    const entryErrors: string[] = [];
    const parameterPath = item.parameterPath;
    if (typeof parameterPath !== 'string' || parameterPath.trim().length === 0) {
      entryErrors.push(`${itemLabel}.parameterPath must be a non-empty string`);
    }

    const overrideValue = item.overrideValue;
    if (typeof overrideValue !== 'number' || !Number.isFinite(overrideValue)) {
      entryErrors.push(`${itemLabel}.overrideValue must be a finite number`);
    }

    const unit = item.unit;
    if (typeof unit !== 'string' || unit.trim().length === 0) {
      entryErrors.push(`${itemLabel}.unit must be a non-empty string`);
    }

    const source = item.source;
    if (typeof source !== 'string' || source.trim().length === 0) {
      entryErrors.push(`${itemLabel}.source must be a non-empty string`);
    }

    const status = item.status;
    if (typeof status !== 'string' || !VALID_OVERRIDE_STATUSES.has(status)) {
      entryErrors.push(`${itemLabel}.status is invalid: "${String(status)}"`);
    }

    let validRange: readonly [number, number] | undefined;
    if (item.validRange !== undefined) {
      if (
        !Array.isArray(item.validRange) ||
        item.validRange.length !== 2 ||
        typeof item.validRange[0] !== 'number' ||
        typeof item.validRange[1] !== 'number' ||
        !Number.isFinite(item.validRange[0]) ||
        !Number.isFinite(item.validRange[1]) ||
        item.validRange[0] > item.validRange[1]
      ) {
        entryErrors.push(`${itemLabel}.validRange must be a [min, max] pair of finite numbers with min <= max`);
      } else {
        validRange = [item.validRange[0], item.validRange[1]];
      }
    }

    if (item.reason !== undefined && typeof item.reason !== 'string') {
      entryErrors.push(`${itemLabel}.reason must be a string when provided`);
    }

    if (entryErrors.length > 0) {
      errors.push(...entryErrors);
      continue;
    }

    const typedOverride: ExperimentParameterOverride = {
      parameterPath: (parameterPath as string).trim(),
      overrideValue: overrideValue as number,
      unit: (unit as string).trim(),
      status: status as ExperimentParameterOverride['status'],
      source: (source as string).trim(),
      ...(validRange !== undefined ? { validRange } : {}),
      ...(typeof item.reason === 'string' ? { reason: item.reason } : {}),
    };

    const contractErrors = validateExperimentParameterOverride(typedOverride);
    if (contractErrors.length > 0) {
      errors.push(...contractErrors);
    } else {
      overrides.push(typedOverride);
    }
  }

  return { valid: errors.length === 0, errors, overrides };
}

/**
 * Serializes simulation configs, manifests, and saved runs to JSON while preserving
 * valid IEEE Infinity fields (e.g. open-circuit externalResistanceOhm = Infinity,
 * L0 electronSupplyBoundA = Infinity) instead of silently coercing them to null.
 */
export function serializeSimulationJson(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (key, val: unknown) => {
      if (val === Number.POSITIVE_INFINITY && INFINITY_ALLOWED_KEYS.has(key)) {
        return INFINITY_TOKEN;
      }
      return val;
    },
    space
  );
}

/**
 * Parses JSON created by serializeSimulationJson, restoring encoded "Infinity"
 * tokens on known open-circuit/unbounded fields while leaving null untouched so
 * malformed payloads still fail validateConfig.
 */
export function parseSimulationJson<T>(raw: string): T {
  return JSON.parse(raw, (key, val: unknown) => {
    if (val === INFINITY_TOKEN && INFINITY_ALLOWED_KEYS.has(key)) {
      return Number.POSITIVE_INFINITY;
    }
    return val;
  }) as T;
}

export interface ManifestImportResult {
  readonly ok: boolean;
  readonly config?: SimulationConfig;
  readonly catalogSchemaVersion?: string;
  readonly parameterOverrides?: readonly ExperimentParameterOverride[];
  readonly errors: readonly string[];
}

const STRICT_REQUIRED_STRING_FIELDS: readonly (keyof SimulationConfig)[] = [
  'topology',
  'fidelity',
  'provenance',
  'anodeMaterialId',
  'cathodeMaterialId',
  'surfaceTreatmentId',
  'membraneMaterialId',
  'microbeId',
  'substrateType',
  'gdlId',
  'anodeThicknessState',
  'anodeCollectorGeometry',
  'gapConvention',
  'conductivityBasis',
] as const;

const STRICT_REQUIRED_FINITE_NUMBER_FIELDS: readonly (keyof SimulationConfig)[] = [
  'seed',
  'airSideRelativeHumidity',
  'airSideOxygenMoleFraction',
  'anodeVolumeM3',
  'anodeAreaM2',
  'cathodeAreaM2',
  'electrodeSpacingM',
  'anodeThicknessM',
  'electrolyteConductivitySPerM',
  'temperatureK',
  'ph',
  'catholytePh',
  'flowRateM3PerS',
  'initialCodKgPerM3',
  'influentCodKgPerM3',
  'initialBiomassKgPerM3',
  'openCircuitVoltageV',
  'internalResistanceOhm',
  'maxUptakeRatePerS',
  'halfSaturationCodKgPerM3',
  'biomassYield',
  'biomassDecayRatePerS',
  'maxBiomassKgPerM3',
  'effectiveCoulombicFraction',
  'exchangeCurrentDensityApm2',
  'limitingCurrentDensityApm2',
] as const;

/**
 * Validates a current-schema (`v0.7.0`) `SimulationConfig` strictly with ZERO
 * live-workspace fallback inheritance. Missing required fields or wrong runtime
 * types are rejected explicitly instead of being silently filled from a live session.
 */
export function validateStrictCurrentSimulationConfig(
  raw: unknown,
  incomingOverrides?: readonly ExperimentParameterOverride[],
  label = 'config'
): { valid: boolean; errors: string[]; config?: SimulationConfig } {
  if (!isPlainObject(raw)) {
    return { valid: false, errors: [`${label} must be a plain object`] };
  }

  const errors: string[] = [];

  if (raw.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    errors.push(
      `${label}.schemaVersion must be "${CURRENT_SCHEMA_VERSION}" (got ${JSON.stringify(raw.schemaVersion)})`
    );
  }

  for (const field of STRICT_REQUIRED_STRING_FIELDS) {
    const val = raw[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`${label}.${field} is required and must be a non-empty string`);
    }
  }

  if (typeof raw.deriveInternalResistance !== 'boolean') {
    errors.push(`${label}.deriveInternalResistance is required and must be a boolean`);
  }

  for (const field of STRICT_REQUIRED_FINITE_NUMBER_FIELDS) {
    const val = raw[field];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`${label}.${field} is required and must be a finite number`);
    }
  }

  if (raw.anodeActiveFaces !== 1 && raw.anodeActiveFaces !== 2) {
    errors.push(`${label}.anodeActiveFaces is required and must be 1 or 2`);
  }

  const rExt = raw.externalResistanceOhm;
  if (
    typeof rExt !== 'number' ||
    (!Number.isFinite(rExt) && rExt !== Number.POSITIVE_INFINITY)
  ) {
    errors.push(`${label}.externalResistanceOhm is required and must be a finite number or Infinity`);
  }

  const catLoad = raw.catalystLoadingMgPerCm2;
  if (catLoad !== null && (typeof catLoad !== 'number' || !Number.isFinite(catLoad))) {
    errors.push(`${label}.catalystLoadingMgPerCm2 is required and must be null or a finite number`);
  }

  if (!isPlainObject(raw.geometry)) {
    errors.push(`${label}.geometry is required and must be a plain object`);
  } else {
    const g = raw.geometry;
    if (typeof g.shape !== 'string' || g.shape.trim().length === 0) {
      errors.push(`${label}.geometry.shape is required and must be a string`);
    }
    if (typeof g.widthM !== 'number' || !Number.isFinite(g.widthM)) {
      errors.push(`${label}.geometry.widthM is required and must be a finite number`);
    }
    if (typeof g.heightM !== 'number' || !Number.isFinite(g.heightM)) {
      errors.push(`${label}.geometry.heightM is required and must be a finite number`);
    }
    if (typeof g.depthM !== 'number' || !Number.isFinite(g.depthM)) {
      errors.push(`${label}.geometry.depthM is required and must be a finite number`);
    }
  }

  if (
    raw.membraneThicknessM !== undefined &&
    raw.membraneThicknessM !== null &&
    (typeof raw.membraneThicknessM !== 'number' || !Number.isFinite(raw.membraneThicknessM))
  ) {
    errors.push(`${label}.membraneThicknessM must be null or a finite number when provided`);
  }

  if (
    raw.cathodeAssemblyPresetId !== undefined &&
    raw.cathodeAssemblyPresetId !== null &&
    typeof raw.cathodeAssemblyPresetId !== 'string'
  ) {
    errors.push(`${label}.cathodeAssemblyPresetId must be null or a string when provided`);
  }

  let validatedCustomAnodeProfile: CustomAnodeProfileRevision | null | undefined;
  if (raw.customAnodeProfile !== undefined) {
    if (raw.customAnodeProfile === null) {
      validatedCustomAnodeProfile = null;
    } else {
      const customCheck = validateCustomAnodeProfile(raw.customAnodeProfile, {
        fidelity:
          raw.fidelity === 'L0' || raw.fidelity === 'L1' || raw.fidelity === 'L2'
            ? raw.fidelity
            : 'L2',
        verifyContentHash: true,
      });
      if (!customCheck.valid) {
        errors.push(...customCheck.errors.map((e) => `${label}.customAnodeProfile: ${e}`));
      } else {
        validatedCustomAnodeProfile = cloneCustomAnodeProfile(
          raw.customAnodeProfile as CustomAnodeProfileRevision
        );
      }
    }
  }

  let validatedCustomCathodeProfile: CustomCathodeProfileRevision | null | undefined;
  if (raw.customCathodeProfile !== undefined) {
    if (raw.customCathodeProfile === null) {
      validatedCustomCathodeProfile = null;
    } else {
      const catCheck = validateCustomCathodeProfile(raw.customCathodeProfile, {
        verifyContentHash: true,
      });
      if (!catCheck.valid) {
        errors.push(...catCheck.errors.map((e) => `${label}.customCathodeProfile: ${e}`));
      } else {
        validatedCustomCathodeProfile = cloneCustomCathodeProfile(
          raw.customCathodeProfile as CustomCathodeProfileRevision
        );
      }
    }
  }

  let validatedCustomMembraneProfile: CustomMembraneProfileRevision | null | undefined;
  if (raw.customMembraneProfile !== undefined) {
    if (raw.customMembraneProfile === null) {
      validatedCustomMembraneProfile = null;
    } else {
      const memCheck = validateCustomMembraneProfile(raw.customMembraneProfile, {
        verifyContentHash: true,
      });
      if (!memCheck.valid) {
        errors.push(...memCheck.errors.map((e) => `${label}.customMembraneProfile: ${e}`));
      } else {
        validatedCustomMembraneProfile = cloneCustomMembraneProfile(
          raw.customMembraneProfile as CustomMembraneProfileRevision
        );
      }
    }
  }

  let validatedConfigOverrides: ExperimentParameterOverride[] | undefined;
  if (raw.researchOverrides !== undefined) {
    const ovCheck = validateUntrustedOverrides(raw.researchOverrides, `${label}.researchOverrides`);
    if (!ovCheck.valid) {
      errors.push(...ovCheck.errors);
    } else {
      validatedConfigOverrides = ovCheck.overrides;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const g = raw.geometry as Record<string, unknown>;
  const effectiveOverrides =
    validatedConfigOverrides !== undefined
      ? validatedConfigOverrides
      : incomingOverrides !== undefined
        ? [...incomingOverrides]
        : undefined;

  const candidate: SimulationConfig = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    topology: raw.topology as SimulationConfig['topology'],
    fidelity: raw.fidelity as SimulationConfig['fidelity'],
    seed: raw.seed as number,
    provenance: raw.provenance as SimulationConfig['provenance'],
    anodeMaterialId: raw.anodeMaterialId as string,
    ...(validatedCustomAnodeProfile !== undefined
      ? { customAnodeProfile: validatedCustomAnodeProfile }
      : {}),
    cathodeMaterialId: raw.cathodeMaterialId as string,
    ...(validatedCustomCathodeProfile !== undefined
      ? { customCathodeProfile: validatedCustomCathodeProfile }
      : {}),
    surfaceTreatmentId: raw.surfaceTreatmentId as string,
    membraneMaterialId: raw.membraneMaterialId as string,
    ...(validatedCustomMembraneProfile !== undefined
      ? { customMembraneProfile: validatedCustomMembraneProfile }
      : {}),
    membraneThicknessM:
      raw.membraneThicknessM === undefined ? null : (raw.membraneThicknessM as number | null),
    microbeId: raw.microbeId as string,
    substrateType: raw.substrateType as SimulationConfig['substrateType'],
    ...(raw.cathodeAssemblyPresetId !== undefined
      ? { cathodeAssemblyPresetId: raw.cathodeAssemblyPresetId as string | null }
      : {}),
    catalystLoadingMgPerCm2: catLoad as number | null,
    gdlId: raw.gdlId as string,
    airSideRelativeHumidity: raw.airSideRelativeHumidity as number,
    airSideOxygenMoleFraction: raw.airSideOxygenMoleFraction as number,
    ...(effectiveOverrides && effectiveOverrides.length > 0
      ? { researchOverrides: effectiveOverrides }
      : {}),
    geometry: {
      shape: g.shape as SimulationConfig['geometry']['shape'],
      widthM: g.widthM as number,
      heightM: g.heightM as number,
      depthM: g.depthM as number,
    },
    externalResistanceOhm: rExt as number,
    anodeVolumeM3: raw.anodeVolumeM3 as number,
    anodeAreaM2: raw.anodeAreaM2 as number,
    cathodeAreaM2: raw.cathodeAreaM2 as number,
    electrodeSpacingM: raw.electrodeSpacingM as number,
    anodeThicknessM: raw.anodeThicknessM as number,
    anodeThicknessState: raw.anodeThicknessState as SimulationConfig['anodeThicknessState'],
    anodeActiveFaces: raw.anodeActiveFaces as SimulationConfig['anodeActiveFaces'],
    anodeCollectorGeometry: raw.anodeCollectorGeometry as SimulationConfig['anodeCollectorGeometry'],
    gapConvention: raw.gapConvention as SimulationConfig['gapConvention'],
    electrolyteConductivitySPerM: raw.electrolyteConductivitySPerM as number,
    conductivityBasis: raw.conductivityBasis as SimulationConfig['conductivityBasis'],
    deriveInternalResistance: raw.deriveInternalResistance as boolean,
    temperatureK: raw.temperatureK as number,
    ph: raw.ph as number,
    catholytePh: raw.catholytePh as number,
    flowRateM3PerS: raw.flowRateM3PerS as number,
    initialCodKgPerM3: raw.initialCodKgPerM3 as number,
    influentCodKgPerM3: raw.influentCodKgPerM3 as number,
    initialBiomassKgPerM3: raw.initialBiomassKgPerM3 as number,
    openCircuitVoltageV: raw.openCircuitVoltageV as number,
    internalResistanceOhm: raw.internalResistanceOhm as number,
    maxUptakeRatePerS: raw.maxUptakeRatePerS as number,
    halfSaturationCodKgPerM3: raw.halfSaturationCodKgPerM3 as number,
    biomassYield: raw.biomassYield as number,
    biomassDecayRatePerS: raw.biomassDecayRatePerS as number,
    maxBiomassKgPerM3: raw.maxBiomassKgPerM3 as number,
    effectiveCoulombicFraction: raw.effectiveCoulombicFraction as number,
    exchangeCurrentDensityApm2: raw.exchangeCurrentDensityApm2 as number,
    limitingCurrentDensityApm2: raw.limitingCurrentDensityApm2 as number,
  };

  const check = validateConfig(candidate);
  if (!check.valid) {
    return { valid: false, errors: check.errors };
  }

  return { valid: true, errors: [], config: candidate };
}

/**
 * Migrates a legacy v0.2.0–v0.6.0 SimulationConfig to current schema v0.7.0 using
 * documented deterministic topology preset defaults (NEVER inheriting live-session
 * settings or overrides from `fallbackConfig`, and NEVER coercing unsupported future
 * schema versions to current):
 * - Maps legacy shared `electrodeAreaM2` -> independent `anodeAreaM2` and `cathodeAreaM2`
 * - Populates topology-appropriate `gdlId`, `catalystLoadingMgPerCm2`, `airSideRelativeHumidity`,
 *   `airSideOxygenMoleFraction`, `conductivityBasis`, `catholytePh`, microbe-appropriate
 *   `substrateType`, and explicit porous-anode geometry fields (`anodeThicknessM`,
 *   `anodeThicknessState`, `anodeActiveFaces`, `anodeCollectorGeometry`, `gapConvention`).
 */
export function migrateSimulationConfig(
  incomingCfg: Partial<SimulationConfig>,
  _fallbackConfig: SimulationConfig,
  incomingOverrides?: readonly ExperimentParameterOverride[]
): SimulationConfig {
  const rawSchema = incomingCfg.schemaVersion as string | undefined;
  const isKnownSchema =
    rawSchema === undefined ||
    SUPPORTED_CONFIG_SCHEMA_VERSIONS.has(rawSchema) ||
    rawSchema === '0.8.0';
  // NEVER silently overwrite unknown/future schemaVersion (e.g. '99.0.0') with current version!
  const migratedSchema: SchemaVersion = isKnownSchema
    ? CURRENT_SCHEMA_VERSION
    : (rawSchema as SchemaVersion);

  // Use documented deterministic canonical topology preset defaults (ZERO live-workspace inheritance!)
  const resolvedBaseTopology: ReactorTopology =
    incomingCfg.topology === 'dual-chamber-hcell' ? 'dual-chamber-hcell' : 'air-cathode-mfc';
  const deterministicBase = getPresetForTopology(resolvedBaseTopology);

  const legacyArea = incomingCfg.electrodeAreaM2;
  const anodeAreaM2 =
    incomingCfg.anodeAreaM2 !== undefined
      ? incomingCfg.anodeAreaM2
      : legacyArea !== undefined
        ? legacyArea
        : deterministicBase.anodeAreaM2;
  const cathodeAreaM2 =
    incomingCfg.cathodeAreaM2 !== undefined
      ? incomingCfg.cathodeAreaM2
      : legacyArea !== undefined
        ? legacyArea
        : deterministicBase.cathodeAreaM2;

  const topology = incomingCfg.topology ?? deterministicBase.topology;
  const gdlId =
    incomingCfg.gdlId !== undefined
      ? incomingCfg.gdlId
      : topology === 'air-cathode-mfc' || topology === 'dual-chamber-hcell'
        ? getDefaultGdlForTopology(topology).id
        : deterministicBase.gdlId;

  const cathodeMaterialId = incomingCfg.cathodeMaterialId ?? deterministicBase.cathodeMaterialId;
  const catalystLoadingMgPerCm2 =
    incomingCfg.catalystLoadingMgPerCm2 !== undefined
      ? incomingCfg.catalystLoadingMgPerCm2
      : hasCathodeMaterial(cathodeMaterialId)
        ? getCathodeMaterial(cathodeMaterialId).referenceLoadingMgPerCm2.value
        : deterministicBase.catalystLoadingMgPerCm2;

  // Resolve experiment-local overrides strictly from the imported manifest — never leak
  // active session overrides, cathode presets, or manual R overrides from live workspace.
  const researchOverrides =
    incomingCfg.researchOverrides !== undefined
      ? incomingCfg.researchOverrides
      : incomingOverrides !== undefined
        ? incomingOverrides
        : undefined;

  const resolvedPh = incomingCfg.ph ?? deterministicBase.ph;
  const catholytePh =
    incomingCfg.catholytePh !== undefined ? incomingCfg.catholytePh : resolvedPh;
  const conductivityBasis =
    incomingCfg.conductivityBasis !== undefined
      ? incomingCfg.conductivityBasis
      : 'reference_25C';

  const resolvedMicrobeId = incomingCfg.microbeId ?? deterministicBase.microbeId;
  const substrateType =
    incomingCfg.substrateType !== undefined
      ? incomingCfg.substrateType
      : hasMicrobe(resolvedMicrobeId)
        ? getDefaultSubstrateForMicrobe(resolvedMicrobeId)
        : deterministicBase.substrateType;

  // Material-appropriate defaults for v0.7.0 porous anode geometry (never leaking session thickness/conventions)
  const customAnodeProfile =
    incomingCfg.customAnodeProfile !== undefined && incomingCfg.customAnodeProfile !== null
      ? cloneCustomAnodeProfile(incomingCfg.customAnodeProfile)
      : incomingCfg.customAnodeProfile === null
        ? null
        : undefined;

  const resolvedAnodeId = incomingCfg.anodeMaterialId ?? deterministicBase.anodeMaterialId;
  const anodeRec = hasAnodeMaterial(resolvedAnodeId, customAnodeProfile)
    ? getAnodeMaterial(resolvedAnodeId, customAnodeProfile)
    : null;
  const thicknessDomain = anodeRec
    ? resolveAnodeThicknessDomain(anodeRec, customAnodeProfile)
    : null;
  const defaultThicknessM = thicknessDomain
    ? thicknessDomain.referenceThicknessM
    : deterministicBase.anodeThicknessM;
  const defaultThicknessState = thicknessDomain
    ? (thicknessDomain.fixedState ?? thicknessDomain.defaultState)
    : 'wet_uncompressed';
  const defaultCollector: SimulationConfig['anodeCollectorGeometry'] =
    anodeRec?.structureClass === 'brush' ? 'titanium_core_spine' : 'back_plate';

  const anodeThicknessM =
    incomingCfg.anodeThicknessM !== undefined ? incomingCfg.anodeThicknessM : defaultThicknessM;
  const anodeThicknessState =
    incomingCfg.anodeThicknessState !== undefined
      ? incomingCfg.anodeThicknessState
      : defaultThicknessState;
  const anodeActiveFaces =
    incomingCfg.anodeActiveFaces !== undefined ? incomingCfg.anodeActiveFaces : 1;
  const anodeCollectorGeometry =
    incomingCfg.anodeCollectorGeometry !== undefined
      ? incomingCfg.anodeCollectorGeometry
      : defaultCollector;
  const gapConvention =
    incomingCfg.gapConvention !== undefined
      ? incomingCfg.gapConvention
      : 'hold_surface_gap_constant';

  // Pre-0.7.0 manifests predated L2: never leak active session L2 fidelity when migrating legacy manifests
  const isLegacyPreL2 =
    rawSchema === undefined || LEGACY_CONFIG_SCHEMA_VERSIONS.has(rawSchema);
  const fidelity: SimulationConfig['fidelity'] =
    incomingCfg.fidelity !== undefined
      ? incomingCfg.fidelity
      : isLegacyPreL2
        ? 'L1'
        : deterministicBase.fidelity;

  // Pre-0.7.0 manifests stored the legacy unwired placeholder q_max = 1.6e-5 s⁻¹;
  // migrate that legacy placeholder to active electrogenic biofilm scale (3.8e-4 s⁻¹)
  // while preserving any custom explicit user q_max values.
  const maxUptakeRatePerS =
    incomingCfg.maxUptakeRatePerS === undefined
      ? deterministicBase.maxUptakeRatePerS
      : isLegacyPreL2 && Math.abs(incomingCfg.maxUptakeRatePerS - 1.6e-5) < 1e-12
        ? PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S
        : incomingCfg.maxUptakeRatePerS;

  // Strip deprecated `electrodeAreaM2` after clean migration into independent anode/cathode areas
  const restIncoming = { ...incomingCfg };
  delete restIncoming.electrodeAreaM2;

  const incomingGeom = isPlainObject(incomingCfg.geometry)
    ? (incomingCfg.geometry as Partial<SimulationConfig['geometry']>)
    : {};

  const candidate: SimulationConfig = {
    ...deterministicBase,
    ...restIncoming,
    schemaVersion: migratedSchema,
    fidelity,
    maxUptakeRatePerS,
    anodeAreaM2,
    cathodeAreaM2,
    anodeThicknessM,
    anodeThicknessState,
    anodeActiveFaces,
    anodeCollectorGeometry,
    gapConvention,
    gdlId: hasGdl(gdlId) ? gdlId : gdlId,
    // Separator thickness belongs to the imported separator: absent (legacy / untouched) means the
    // catalogue reference, never the live session's thickness (which may belong to another material).
    membraneThicknessM: incomingCfg.membraneThicknessM ?? null,
    catalystLoadingMgPerCm2,
    conductivityBasis,
    substrateType,
    ph: resolvedPh,
    catholytePh,
    airSideRelativeHumidity:
      incomingCfg.airSideRelativeHumidity ?? deterministicBase.airSideRelativeHumidity,
    airSideOxygenMoleFraction:
      incomingCfg.airSideOxygenMoleFraction ?? deterministicBase.airSideOxygenMoleFraction,
    deriveInternalResistance:
      incomingCfg.deriveInternalResistance ?? deterministicBase.deriveInternalResistance,
    ...(customAnodeProfile !== undefined ? { customAnodeProfile } : {}),
    geometry: {
      ...deterministicBase.geometry,
      ...incomingGeom,
    },
  };
  delete candidate.electrodeAreaM2;
  if (
    researchOverrides !== undefined &&
    (!Array.isArray(researchOverrides) || researchOverrides.length > 0)
  ) {
    candidate.researchOverrides = researchOverrides;
  } else {
    delete candidate.researchOverrides;
  }
  if (incomingCfg.cathodeAssemblyPresetId === undefined) {
    delete candidate.cathodeAssemblyPresetId;
  }
  return candidate;
}

/**
 * Parses and validates an imported JSON manifest:
 * - Current-schema manifests (`0.7.0` / `0.8.0`): strict full-schema validation with
 *   ZERO live-workspace fallback inheritance and strict version identity validation.
 * - Legacy manifests (`0.2.0`–`0.6.0`): deterministic topology-preset migration
 *   (mapping shared `electrodeAreaM2` -> independent areas, default GDL/loading) with
 *   no live-session override or parameter leakage.
 * - Never throws on malformed/untrusted nested structures.
 */
export function parseImportedManifestConfig(
  rawJson: string,
  fallbackConfig: SimulationConfig
): ManifestImportResult {
  try {
    const parsed = parseSimulationJson<unknown>(rawJson);

    if (!isPlainObject(parsed)) {
      return { ok: false, errors: ['manifest root must be a JSON object'] };
    }

    const errors: string[] = [];

    // 1. Validate top-level schemaVersion strictly (never coerce unknown/future versions)
    const rawTopSchema = parsed.schemaVersion;
    let topSchema: string | null = null;
    if (rawTopSchema !== undefined) {
      if (
        typeof rawTopSchema !== 'string' ||
        !SUPPORTED_MANIFEST_SCHEMA_VERSIONS.has(rawTopSchema)
      ) {
        return {
          ok: false,
          errors: [`unsupported manifest schemaVersion: ${JSON.stringify(rawTopSchema)}`],
        };
      }
      topSchema = rawTopSchema;
    }

    const isV08Protocol = topSchema === '0.8.0';

    // 2. Validate catalogSchemaVersion, modelVersion, solverVersion when provided (or required on v0.8)
    if (parsed.catalogSchemaVersion !== undefined) {
      if (
        typeof parsed.catalogSchemaVersion !== 'string' ||
        parsed.catalogSchemaVersion !== CATALOG_SCHEMA_VERSION
      ) {
        errors.push(
          `unsupported catalogSchemaVersion: ${JSON.stringify(parsed.catalogSchemaVersion)} (expected "${CATALOG_SCHEMA_VERSION}")`
        );
      }
    } else if (isV08Protocol) {
      errors.push(`missing required catalogSchemaVersion (expected "${CATALOG_SCHEMA_VERSION}")`);
    }

    if (parsed.modelVersion !== undefined) {
      const mv = parsed.modelVersion;
      if (typeof mv !== 'string' || mv.trim().length === 0) {
        errors.push(`invalid modelVersion: ${JSON.stringify(mv)}`);
      } else if (isV08Protocol || topSchema === CURRENT_SCHEMA_VERSION) {
        if (mv !== CURRENT_MODEL_VERSION) {
          errors.push(
            `unsupported modelVersion: "${mv}" (expected "${CURRENT_MODEL_VERSION}")`
          );
        }
      } else if (mv !== CURRENT_MODEL_VERSION && !KNOWN_LEGACY_MODEL_VERSION_RE.test(mv)) {
        errors.push(`unsupported modelVersion: "${mv}"`);
      }
    } else if (isV08Protocol) {
      errors.push(`missing required modelVersion (expected "${CURRENT_MODEL_VERSION}")`);
    }

    if (parsed.solverVersion !== undefined) {
      const sv = parsed.solverVersion;
      if (typeof sv !== 'string' || sv.trim().length === 0) {
        errors.push(`invalid solverVersion: ${JSON.stringify(sv)}`);
      } else if (isV08Protocol || topSchema === CURRENT_SCHEMA_VERSION) {
        if (sv !== CURRENT_SOLVER_VERSION) {
          errors.push(
            `unsupported solverVersion: "${sv}" (expected "${CURRENT_SOLVER_VERSION}")`
          );
        }
      } else if (sv !== CURRENT_SOLVER_VERSION && !KNOWN_LEGACY_SOLVER_VERSION_RE.test(sv)) {
        errors.push(`unsupported solverVersion: "${sv}"`);
      }
    } else if (isV08Protocol) {
      errors.push(`missing required solverVersion (expected "${CURRENT_SOLVER_VERSION}")`);
    }

    // 3. Validate top-level parameterOverrides strictly as unknown
    let overrides: ExperimentParameterOverride[] | undefined;
    if (parsed.parameterOverrides !== undefined) {
      const ovRes = validateUntrustedOverrides(parsed.parameterOverrides, 'parameterOverrides');
      if (!ovRes.valid) {
        errors.push(...ovRes.errors);
      } else {
        overrides = ovRes.overrides;
      }
    }

    const incomingRaw = parsed.initialConfig !== undefined ? parsed.initialConfig : parsed.config;
    if (!isPlainObject(incomingRaw)) {
      return {
        ok: false,
        errors: [...errors, 'manifest missing config object'],
      };
    }

    // 4. Validate config.schemaVersion strictly (never coerce unknown/future versions)
    const rawCfgSchema = incomingRaw.schemaVersion;
    let cfgSchema: string | null = null;
    if (rawCfgSchema !== undefined) {
      if (
        typeof rawCfgSchema !== 'string' ||
        !SUPPORTED_CONFIG_SCHEMA_VERSIONS.has(rawCfgSchema)
      ) {
        return {
          ok: false,
          errors: [
            ...errors,
            `unsupported config schemaVersion: ${JSON.stringify(rawCfgSchema)}`,
          ],
        };
      }
      cfgSchema = rawCfgSchema;
    }

    const isCurrentFormat =
      topSchema === CURRENT_SCHEMA_VERSION ||
      topSchema === '0.8.0' ||
      (topSchema === null && cfgSchema === CURRENT_SCHEMA_VERSION);

    let validatedConfig: SimulationConfig | undefined;

    if (isCurrentFormat) {
      // Strict current-schema validation with ZERO live-workspace fallback inheritance!
      const strictRes = validateStrictCurrentSimulationConfig(
        incomingRaw,
        overrides,
        parsed.initialConfig !== undefined ? 'initialConfig' : 'config'
      );
      if (!strictRes.valid || !strictRes.config) {
        errors.push(...strictRes.errors);
      } else {
        validatedConfig = strictRes.config;
      }
    } else {
      // Legacy migration path (v0.2.0–v0.6.0): pre-validate untrusted nested fields before
      // migrating deterministically from canonical topology preset defaults.
      const sanitizedIncoming: Record<string, unknown> = { ...incomingRaw };
      if (incomingRaw.geometry !== undefined && !isPlainObject(incomingRaw.geometry)) {
        errors.push('config.geometry must be a plain object when provided');
        delete sanitizedIncoming.geometry;
      }
      if (incomingRaw.customAnodeProfile !== undefined && incomingRaw.customAnodeProfile !== null) {
        const customCheck = validateCustomAnodeProfile(incomingRaw.customAnodeProfile, {
          fidelity:
            incomingRaw.fidelity === 'L0' ||
            incomingRaw.fidelity === 'L1' ||
            incomingRaw.fidelity === 'L2'
              ? incomingRaw.fidelity
              : 'L1',
          verifyContentHash: true,
        });
        if (!customCheck.valid) {
          errors.push(...customCheck.errors.map((e) => `config.customAnodeProfile: ${e}`));
          delete sanitizedIncoming.customAnodeProfile;
        }
      }
      if (incomingRaw.researchOverrides !== undefined) {
        const cfgOvRes = validateUntrustedOverrides(
          incomingRaw.researchOverrides,
          'config.researchOverrides'
        );
        if (!cfgOvRes.valid) {
          errors.push(...cfgOvRes.errors);
          delete sanitizedIncoming.researchOverrides;
        } else {
          sanitizedIncoming.researchOverrides = cfgOvRes.overrides;
        }
      }

      if (errors.length === 0) {
        const candidate = migrateSimulationConfig(
          sanitizedIncoming as Partial<SimulationConfig>,
          fallbackConfig,
          overrides
        );
        const check = validateConfig(candidate);
        if (!check.valid) {
          errors.push(...check.errors);
        } else {
          validatedConfig = candidate;
        }
      }
    }

    if (errors.length > 0 || !validatedConfig) {
      return { ok: false, errors };
    }

    const effectiveOverrides = validatedConfig.researchOverrides ?? overrides;

    return {
      ok: true,
      config: validatedConfig,
      ...(typeof parsed.catalogSchemaVersion === 'string'
        ? { catalogSchemaVersion: parsed.catalogSchemaVersion }
        : {}),
      ...(effectiveOverrides && effectiveOverrides.length > 0
        ? { parameterOverrides: effectiveOverrides }
        : {}),
      errors: [],
    };
  } catch {
    return { ok: false, errors: ['malformed JSON payload'] };
  }
}
