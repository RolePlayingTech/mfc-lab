/**
 * Literature Corpus Reference Ranges (p10 / p50 median / p90) for MFCs
 *
 * Source: Messai-io/MESS-Parameters (extracted-parameter-data.csv, paper-parameter-values.csv,
 *         local-corpus-values.csv)
 * Pinned Commit: 884827a65b6c0ea60c45273f352c37ac538aaf43
 * License: CC BY 4.0 (Copyright (c) 2025 MESSAI Community)
 *
 * Processing note: Filtered to MFC rows with likely_garbage = false and explicit unit
 * normalization to canonical lab units. Machine-extracted literature distributions carry
 * heterogeneity and reporting bias (see upstream SCIENTIFIC_INTEGRITY.md); treat as
 * contextual reference bands rather than hard physical bounds.
 */

export interface CorpusRange {
  readonly key: string;
  readonly unit: string;
  readonly n: number;
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly source: 'mess-parameters-corpus' | 'literature-fallback';
}

export const CORPUS_RANGES = {
  temperatureC: {
    key: 'temperatureC',
    unit: '°C',
    n: 401,
    p10: 15,
    p50: 28,
    p90: 45,
    source: 'mess-parameters-corpus',
  },
  ph: {
    key: 'ph',
    unit: 'pH',
    n: 262,
    p10: 4,
    p50: 7,
    p90: 10,
    source: 'mess-parameters-corpus',
  },
  voltageV: {
    key: 'voltageV',
    unit: 'V',
    n: 491,
    p10: 0.043,
    p50: 0.42,
    p90: 0.948,
    source: 'mess-parameters-corpus',
  },
  powerDensityMWpm2: {
    key: 'powerDensityMWpm2',
    unit: 'mW/m²',
    n: 310,
    p10: 1.998,
    p50: 66.51,
    p90: 1352,
    source: 'mess-parameters-corpus',
  },
  currentDensityApm2: {
    key: 'currentDensityApm2',
    unit: 'A/m²',
    n: 23,
    p10: 0.01,
    p50: 0.125,
    p90: 2.721,
    source: 'mess-parameters-corpus',
  },
  coulombicEfficiencyPct: {
    key: 'coulombicEfficiencyPct',
    unit: '%',
    n: 251,
    p10: 2,
    p50: 8.4,
    p90: 84,
    source: 'mess-parameters-corpus',
  },
  codMgL: {
    key: 'codMgL',
    unit: 'mg/L',
    n: 324,
    p10: 100,
    p50: 990,
    p90: 3614.6,
    source: 'mess-parameters-corpus',
  },
  codRemovalPct: {
    key: 'codRemovalPct',
    unit: '%',
    n: 162,
    p10: 41.4,
    p50: 85,
    p90: 96,
    source: 'mess-parameters-corpus',
  },
  internalResistanceOhm: {
    key: 'internalResistanceOhm',
    unit: 'Ω',
    n: 69,
    p10: 10,
    p50: 100,
    p90: 808,
    source: 'mess-parameters-corpus',
  },
  externalResistanceOhm: {
    key: 'externalResistanceOhm',
    unit: 'Ω',
    n: 0,
    p10: 100,
    p50: 1000,
    p90: 2000,
    source: 'literature-fallback',
  },
  electrodeAreaCm2: {
    key: 'electrodeAreaCm2',
    unit: 'cm²',
    n: 35,
    p10: 3.14,
    p50: 20,
    p90: 100,
    source: 'mess-parameters-corpus',
  },
  electrodeSpacingCm: {
    key: 'electrodeSpacingCm',
    unit: 'cm',
    n: 50,
    p10: 1,
    p50: 1,
    p90: 9.1,
    source: 'mess-parameters-corpus',
  },
  reactorVolumeMl: {
    key: 'reactorVolumeMl',
    unit: 'mL',
    n: 860,
    p10: 20,
    p50: 240,
    p90: 1000,
    source: 'mess-parameters-corpus',
  },
} as const satisfies Record<string, CorpusRange>;

export type CorpusRangeKey = keyof typeof CORPUS_RANGES;
