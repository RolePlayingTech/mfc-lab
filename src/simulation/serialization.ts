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
