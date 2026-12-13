import {
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  hasAnodeMaterial,
  hasCathodeMaterial,
  hasGdl,
} from '../data/catalogs/materials.ts';
import { getDefaultSubstrateForMicrobe, hasMicrobe } from '../data/catalogs/microbes.ts';
import {
  type ExperimentParameterOverride,
  validateExperimentParameterOverride,
} from '../data/catalogs/provenance.ts';
import { PHYSICAL_CONSTANTS } from './constants.ts';
import { validateConfig } from './engine.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type SimulationConfig,
} from './types.ts';

const INFINITY_TOKEN = 'Infinity';

const INFINITY_ALLOWED_KEYS = new Set<string>([
  'externalResistanceOhm',
  'electronSupplyBoundA',
  'previousValue',
  'currentValue',
  'rExtMaxOhm',
  'fisherConditionNumber',
]);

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

/**
 * Migrates a partial or legacy v0.2.0–v0.6.0 SimulationConfig to current schema v0.7.0:
 * - Maps legacy shared `electrodeAreaM2` -> independent `anodeAreaM2` and `cathodeAreaM2`
 * - Populates topology-appropriate `gdlId`, `catalystLoadingMgPerCm2`, `airSideRelativeHumidity`,
 *   `airSideOxygenMoleFraction`, `conductivityBasis`, `catholytePh`, microbe-appropriate
 *   `substrateType`, and explicit porous-anode geometry fields (`anodeThicknessM`,
 *   `anodeThicknessState`, `anodeActiveFaces`, `anodeCollectorGeometry`, `gapConvention`)
 *   without fabricating missing values or leaking active session overrides.
 */
export function migrateSimulationConfig(
  incomingCfg: Partial<SimulationConfig>,
  fallbackConfig: SimulationConfig,
  incomingOverrides?: readonly ExperimentParameterOverride[]
): SimulationConfig {
  const migratedSchema =
    incomingCfg.schemaVersion === '0.2.0' ||
    incomingCfg.schemaVersion === '0.3.0' ||
    incomingCfg.schemaVersion === '0.4.0' ||
    incomingCfg.schemaVersion === '0.5.0' ||
    incomingCfg.schemaVersion === '0.6.0' ||
    incomingCfg.schemaVersion === '0.7.0' ||
    (incomingCfg.schemaVersion as string | undefined) === '0.8.0'
      ? CURRENT_SCHEMA_VERSION
      : fallbackConfig.schemaVersion;

  const legacyArea = incomingCfg.electrodeAreaM2;
  const anodeAreaM2 =
    incomingCfg.anodeAreaM2 !== undefined
      ? incomingCfg.anodeAreaM2
      : legacyArea !== undefined
        ? legacyArea
        : fallbackConfig.anodeAreaM2;
  const cathodeAreaM2 =
    incomingCfg.cathodeAreaM2 !== undefined
      ? incomingCfg.cathodeAreaM2
      : legacyArea !== undefined
        ? legacyArea
        : fallbackConfig.cathodeAreaM2;

  const topology = incomingCfg.topology ?? fallbackConfig.topology;
  const gdlId =
    incomingCfg.gdlId !== undefined
      ? incomingCfg.gdlId
      : topology === 'air-cathode-mfc' || topology === 'dual-chamber-hcell'
        ? getDefaultGdlForTopology(topology).id
        : fallbackConfig.gdlId;

  const cathodeMaterialId = incomingCfg.cathodeMaterialId ?? fallbackConfig.cathodeMaterialId;
  const catalystLoadingMgPerCm2 =
    incomingCfg.catalystLoadingMgPerCm2 !== undefined
      ? incomingCfg.catalystLoadingMgPerCm2
      : hasCathodeMaterial(cathodeMaterialId)
        ? getCathodeMaterial(cathodeMaterialId).referenceLoadingMgPerCm2.value
        : fallbackConfig.catalystLoadingMgPerCm2;

  // Resolve experiment-local overrides strictly from the imported manifest — never leak
  // active session overrides, cathode presets, or manual R overrides from fallbackConfig.
  const researchOverrides =
    incomingCfg.researchOverrides !== undefined
      ? incomingCfg.researchOverrides
      : incomingOverrides !== undefined
        ? incomingOverrides
        : undefined;

  const resolvedPh = incomingCfg.ph ?? fallbackConfig.ph;
  const catholytePh =
    incomingCfg.catholytePh !== undefined
      ? incomingCfg.catholytePh
      : resolvedPh;
  const conductivityBasis =
    incomingCfg.conductivityBasis !== undefined
      ? incomingCfg.conductivityBasis
      : 'reference_25C';

  const resolvedMicrobeId = incomingCfg.microbeId ?? fallbackConfig.microbeId;
  const substrateType =
    incomingCfg.substrateType !== undefined
      ? incomingCfg.substrateType
      : hasMicrobe(resolvedMicrobeId)
        ? getDefaultSubstrateForMicrobe(resolvedMicrobeId)
        : fallbackConfig.substrateType;

  // Material-appropriate defaults for v0.7.0 porous anode geometry (never leaking session thickness/conventions)
  const resolvedAnodeId = incomingCfg.anodeMaterialId ?? fallbackConfig.anodeMaterialId;
  const anodeRec = hasAnodeMaterial(resolvedAnodeId) ? getAnodeMaterial(resolvedAnodeId) : null;
  const defaultThicknessM =
    anodeRec?.structureClass === 'brush' ||
    anodeRec?.structureClass === 'felt' ||
    anodeRec?.structureClass === 'foam' ||
    anodeRec?.structureClass === 'granular'
      ? 0.0064
      : anodeRec?.structureClass === 'paper'
        ? 0.0004
        : 0.0012;
  const defaultCollector: SimulationConfig['anodeCollectorGeometry'] =
    anodeRec?.structureClass === 'brush' ? 'titanium_core_spine' : 'back_plate';

  const anodeThicknessM =
    incomingCfg.anodeThicknessM !== undefined ? incomingCfg.anodeThicknessM : defaultThicknessM;
  const anodeThicknessState =
    incomingCfg.anodeThicknessState !== undefined
      ? incomingCfg.anodeThicknessState
      : 'wet_uncompressed';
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
    incomingCfg.schemaVersion === undefined ||
    incomingCfg.schemaVersion === '0.2.0' ||
    incomingCfg.schemaVersion === '0.3.0' ||
    incomingCfg.schemaVersion === '0.4.0' ||
    incomingCfg.schemaVersion === '0.5.0' ||
    incomingCfg.schemaVersion === '0.6.0';
  const fidelity: SimulationConfig['fidelity'] =
    incomingCfg.fidelity !== undefined
      ? incomingCfg.fidelity
      : isLegacyPreL2
        ? 'L1'
        : fallbackConfig.fidelity;

  // Pre-0.7.0 manifests stored the legacy unwired placeholder q_max = 1.6e-5 s⁻¹;
  // migrate that legacy placeholder to active electrogenic biofilm scale (3.8e-4 s⁻¹)
  // while preserving any custom explicit user q_max values.
  const maxUptakeRatePerS =
    incomingCfg.maxUptakeRatePerS === undefined
      ? fallbackConfig.maxUptakeRatePerS
      : isLegacyPreL2 && Math.abs(incomingCfg.maxUptakeRatePerS - 1.6e-5) < 1e-12
        ? PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S
        : incomingCfg.maxUptakeRatePerS;

  // Strip deprecated `electrodeAreaM2` after clean migration into independent anode/cathode areas
  const restIncoming = { ...incomingCfg };
  delete restIncoming.electrodeAreaM2;

  const candidate: SimulationConfig = {
    ...fallbackConfig,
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
      incomingCfg.airSideRelativeHumidity ?? fallbackConfig.airSideRelativeHumidity,
    airSideOxygenMoleFraction:
      incomingCfg.airSideOxygenMoleFraction ?? fallbackConfig.airSideOxygenMoleFraction,
    geometry: {
      ...fallbackConfig.geometry,
      ...(incomingCfg.geometry ?? {}),
    },
  };
  delete candidate.electrodeAreaM2;
  if (researchOverrides !== undefined && (!Array.isArray(researchOverrides) || researchOverrides.length > 0)) {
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
 * Parses and validates an imported JSON manifest with full backward compatibility for
 * legacy v0.2.0 / v0.3.0 manifests (migrating shared `electrodeAreaM2` -> independent
 * `anodeAreaM2` & `cathodeAreaM2`, default GDL & catalyst loading, and validating overrides).
 */
export function parseImportedManifestConfig(
  rawJson: string,
  fallbackConfig: SimulationConfig
): ManifestImportResult {
  try {
    const parsed = parseSimulationJson<{
      schemaVersion?: unknown;
      catalogSchemaVersion?: unknown;
      config?: Partial<SimulationConfig>;
      initialConfig?: Partial<SimulationConfig>;
      parameterOverrides?: unknown;
    }>(rawJson);

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, errors: ['manifest root must be a JSON object'] };
    }
    const incomingCfg = parsed.initialConfig ?? parsed.config;
    if (!incomingCfg || typeof incomingCfg !== 'object') {
      return { ok: false, errors: ['manifest missing config object'] };
    }

    const errors: string[] = [];

    if (
      parsed.catalogSchemaVersion !== undefined &&
      (typeof parsed.catalogSchemaVersion !== 'string' ||
        parsed.catalogSchemaVersion.trim().length === 0)
    ) {
      errors.push('catalogSchemaVersion must be a non-empty string when provided');
    }

    let overrides: ExperimentParameterOverride[] | undefined;
    if (parsed.parameterOverrides !== undefined) {
      if (!Array.isArray(parsed.parameterOverrides)) {
        errors.push('parameterOverrides must be an array when provided');
      } else {
        overrides = [];
        for (const item of parsed.parameterOverrides) {
          if (!item || typeof item !== 'object') {
            errors.push('each parameterOverride must be an object');
            continue;
          }
          const ov = item as ExperimentParameterOverride;
          const ovErrs = validateExperimentParameterOverride(ov);
          if (ovErrs.length > 0) {
            errors.push(...ovErrs);
          } else {
            overrides.push(ov);
          }
        }
      }
    }

    const candidate = migrateSimulationConfig(incomingCfg, fallbackConfig, overrides);

    const check = validateConfig(candidate);
    if (!check.valid) {
      errors.push(...check.errors);
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    const effectiveOverrides = candidate.researchOverrides ?? overrides;

    return {
      ok: true,
      config: candidate,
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
