import {
  type ExperimentParameterOverride,
  validateExperimentParameterOverride,
} from '../data/catalogs/provenance.ts';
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
 * Parses and validates an imported JSON manifest with full backward compatibility for
 * legacy v0.2.0 / v0.3.0 manifests lacking `catalogSchemaVersion` or `catalogProvenance`.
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
      parameterOverrides?: unknown;
    }>(rawJson);

    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, errors: ['manifest root must be a JSON object'] };
    }
    const incomingCfg = parsed.config;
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

    const migratedSchema =
      incomingCfg.schemaVersion === '0.2.0' || incomingCfg.schemaVersion === '0.3.0'
        ? CURRENT_SCHEMA_VERSION
        : fallbackConfig.schemaVersion;

    const candidate: SimulationConfig = {
      ...fallbackConfig,
      ...incomingCfg,
      schemaVersion: migratedSchema,
      geometry: {
        ...fallbackConfig.geometry,
        ...(incomingCfg.geometry ?? {}),
      },
    };

    const check = validateConfig(candidate);
    if (!check.valid) {
      errors.push(...check.errors);
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    return {
      ok: true,
      config: candidate,
      ...(typeof parsed.catalogSchemaVersion === 'string'
        ? { catalogSchemaVersion: parsed.catalogSchemaVersion }
        : {}),
      ...(overrides ? { parameterOverrides: overrides } : {}),
      errors: [],
    };
  } catch {
    return { ok: false, errors: ['malformed JSON payload'] };
  }
}
