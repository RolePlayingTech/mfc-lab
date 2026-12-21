/**
 * Experimental Observation CSV Importer, Unit/Area Normalization & Physical Consistency Validator.
 *
 * Pure TypeScript module (ZERO React/Three/DOM imports).
 * Canonical internal units: SI (V, A, W, Ω, s, m, m², m³, K, kg COD/m³, S/m, V vs SHE).
 *
 * Scientific integrity invariants (AGENTS.md §3, Issue #9):
 * - Immutable `rawRows` are preserved verbatim separately from canonical SI observations,
 *   replicate summaries, and simulated predictions.
 * - Area/volume normalization basis (`anode_projected` | `cathode_projected` | `cell_volume`)
 *   is explicit and never silently conflated when A_a !== A_c.
 * - Physically inconsistent rows (NaN, non-positive geometry/R, >25% P != V*I or I != V/R_ext,
 *   unmapped half-cell reference electrode, unacknowledged negative V/I, conflicting duplicates)
 *   are strictly rejected (`accepted: false`).
 */

import { agAgClPotentialVsSheV, PHYSICAL_CONSTANTS } from './constants.ts';
import type { ReactorTopology } from './types.ts';

export type ObservationDatasetKind = 'polarization' | 'time_series' | 'summary_condition_table';

export type AreaNormalizationBasis = 'anode_projected' | 'cathode_projected' | 'cell_volume';

export type ObservationProvenanceKind =
  | 'user_local_experimental'
  | 'open_repository_raw_csv'
  | 'published_table_exact'
  | 'digitized_from_figure'
  | 'synthetic_verification_fixture';

export type ReferenceElectrodeKind =
  | 'none'
  | 'Ag_AgCl_sat_KCl'
  | 'Ag_AgCl_3M_KCl'
  | 'SCE'
  | 'SHE';

export type SplitRole = 'calibration' | 'validation' | 'excluded';
export type SplitStrategy = 'alternating_loads' | 'holdout_condition' | 'manual';

export type VoltageUnit = 'V' | 'mV';
export type ResistanceUnit = 'mohm' | 'ohm' | 'kohm' | 'Mohm';
export type CurrentUnit =
  | 'A'
  | 'mA'
  | 'uA'
  | 'A/m2'
  | 'mA/m2'
  | 'mA/cm2'
  | 'uA/cm2'
  | 'A/m3';
export type PowerUnit =
  | 'W'
  | 'mW'
  | 'uW'
  | 'W/m2'
  | 'mW/m2'
  | 'mW/cm2'
  | 'W/m3'
  | 'mW/L';
export type TimeUnit = 's' | 'min' | 'h' | 'd';
export type CodUnit = 'mg/L' | 'g/L' | 'kg/m3';
export type TemperatureUnit = 'C' | 'K';
export type ConductivityUnit = 'S/m' | 'mS/cm' | 'uS/cm';
export type LengthUnit = 'm' | 'cm' | 'mm';
export type CeUnit = 'fraction' | 'percent';

export interface ObservationMetadata {
  readonly datasetId: string;
  readonly schemaVersion: 1;
  readonly title: string;
  readonly kind: ObservationDatasetKind;
  readonly provenance: ObservationProvenanceKind;
  readonly privacyScope: 'local_only' | 'public_open_license';
  readonly citation?: string;
  readonly doi?: string;
  readonly license?: string;
  readonly sha256?: string;
  readonly digitizationUncertaintyPct?: number;

  // Reactor & normalization basis (REQUIRED)
  readonly topology: ReactorTopology;
  readonly areaBasis: AreaNormalizationBasis;
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly volumeM3: number;
  readonly referenceElectrode: ReferenceElectrodeKind;

  // Operating condition metadata (SI)
  readonly temperatureK?: number;
  readonly ph?: number;
  readonly conductivitySpm?: number;
  readonly electrodeSpacingM?: number;
  readonly substrateName?: string;
  readonly initialCodKgPerM3?: number;
  readonly stabilizationProtocol?: string;
  readonly sweepDirection?: 'high_to_low_R' | 'low_to_high_R' | 'random' | 'unknown';
  readonly notes?: string;
}

export interface CsvColumnMapping {
  readonly delimiter?: ',' | ';' | 'auto';
  readonly voltageColumn?: string;
  readonly voltageUnit?: VoltageUnit;
  readonly resistanceColumn?: string;
  readonly resistanceUnit?: ResistanceUnit;
  readonly currentColumn?: string;
  readonly currentUnit?: CurrentUnit;
  readonly powerColumn?: string;
  readonly powerUnit?: PowerUnit;
  readonly timeColumn?: string;
  readonly timeUnit?: TimeUnit;
  readonly codColumn?: string;
  readonly codUnit?: CodUnit;
  readonly anodePotentialColumn?: string;
  readonly cathodePotentialColumn?: string;
  readonly halfCellVoltageUnit?: VoltageUnit;
  readonly temperatureColumn?: string;
  readonly temperatureUnit?: TemperatureUnit;
  readonly phColumn?: string;
  readonly conductivityColumn?: string;
  readonly conductivityUnit?: ConductivityUnit;
  readonly spacingColumn?: string;
  readonly spacingUnit?: LengthUnit;
  readonly ceColumn?: string;
  readonly ceUnit?: CeUnit;
  readonly conditionColumn?: string;
  readonly replicateColumn?: string;
  readonly splitColumn?: string;
  /** Explicit user acknowledgment for reversed voltmeter leads (never silently Math.abs!) */
  readonly flipPolarity?: boolean;
  /** Explicit opt-in to aggregate repeated loads/times as replicates when no replicateId column exists */
  readonly treatRepeatedLoadsAsReplicates?: boolean;
  /** Header columns flagged as unit-ambiguous during auto-inference until user confirms explicit unit */
  readonly ambiguousUnitColumns?: readonly string[];
}

export interface RawObservationRow {
  readonly rowIndex: number; // 1-based data row number in original CSV
  readonly rawFields: Readonly<Record<string, string>>;
}

export interface CanonicalObservationPoint {
  readonly rowIndex: number;
  readonly conditionId: string;
  readonly replicateId?: string;
  readonly splitRole: SplitRole;

  readonly externalResistanceOhm?: number; // Infinity allowed for OCV rows
  readonly timeS?: number;

  readonly cellVoltageV: number;
  readonly currentA: number;
  readonly currentDensityApm2: number; // on anodeAreaM2 or cathodeAreaM2 per areaBasis (anode fallback for cell_volume)
  readonly anodeCurrentDensityApm2: number;
  readonly cathodeCurrentDensityApm2: number;
  readonly importedPowerW?: number;
  readonly consistentPowerW: number;
  readonly consistentPowerDensityWpm2: number; // on declared areaBasis (anode fallback for cell_volume)
  readonly anodePowerDensityWpm2: number;
  readonly cathodePowerDensityWpm2: number;
  readonly consistentPowerDensityWpm3: number;

  readonly anodePotentialVsSheV?: number;
  readonly cathodePotentialVsSheV?: number;

  readonly codKgPm3?: number;
  readonly ph?: number;
  readonly temperatureK?: number;
  readonly conductivitySpm?: number;
  readonly electrodeSpacingM?: number;
  readonly coulombicEfficiencyFrac?: number;

  readonly powerMismatchRel?: number;
  readonly ohmsLawMismatchRel?: number;
  readonly polarityFlipped?: boolean;
}

export interface ReplicateGroup {
  readonly groupKey: string;
  readonly conditionId: string;
  readonly externalResistanceOhm?: number;
  readonly timeS?: number;
  readonly splitRole: SplitRole;
  readonly n: number;
  /** Independent valid sample counts per observable for WLS weights & DoF (Issue #39) */
  readonly nCell: number;
  readonly nAnode: number;
  readonly nCathode: number;
  readonly rowIndices: readonly number[];

  readonly voltageMeanV: number;
  readonly voltageSdV: number;
  readonly voltageMinV: number;
  readonly voltageMaxV: number;

  readonly currentMeanA: number;
  readonly currentSdA: number;
  readonly currentDensityMeanApm2: number;
  readonly currentDensitySdApm2: number;

  readonly powerMeanW: number;
  readonly powerSdW: number;
  readonly powerDensityMeanWpm2: number;
  readonly powerDensitySdWpm2: number;
  readonly volumetricPowerMeanWpm3: number;
  readonly volumetricPowerSdWpm3: number;

  readonly anodePotentialMeanSheV?: number;
  readonly anodePotentialSdSheV?: number;
  readonly cathodePotentialMeanSheV?: number;
  readonly cathodePotentialSdSheV?: number;

  readonly codMeanKgPm3?: number;
  readonly codSdKgPm3?: number;

  readonly temperatureK?: number;
  readonly ph?: number;
  readonly conductivitySpm?: number;
  readonly electrodeSpacingM?: number;
}

export type ValidationIssueCode =
  | 'MALFORMED_CSV'
  | 'MISSING_REQUIRED_COLUMN'
  | 'INVALID_METADATA_GEOMETRY'
  | 'INVALID_PROVENANCE_METADATA'
  | 'NAN_OR_NON_FINITE'
  | 'NEGATIVE_RESISTANCE_OR_TIME'
  | 'NEGATIVE_VOLTAGE_OR_CURRENT'
  | 'CONFLICTING_DUPLICATE_ROW'
  | 'POWER_VI_MISMATCH'
  | 'OHMS_LAW_MISMATCH'
  | 'MISSING_REFERENCE_ELECTRODE_FOR_HALFCELL'
  | 'SWEEP_HYSTERESIS_RISK'
  | 'UNDER_CONSTRAINED_LOAD_RANGE'
  | 'REPLICATE_COVARIATE_MISMATCH'
  | 'UNIT_AMBIGUOUS'
  | 'POLARITY_FLIPPED'
  | 'INVALID_SPLIT_ROLE'
  | 'MIXED_SPLIT_ROLE_CONFLICT';

export interface ObservationValidationIssue {
  readonly severity: 'error' | 'warning';
  readonly code: ValidationIssueCode;
  readonly rowIndex?: number;
  readonly column?: string;
  readonly message: string;
}

export interface ObservationDataset {
  readonly metadata: ObservationMetadata;
  readonly headers: readonly string[];
  readonly delimiterUsed: ',' | ';';
  readonly rawRows: readonly RawObservationRow[];
  readonly canonicalPoints: readonly CanonicalObservationPoint[];
  readonly replicateGroups: readonly ReplicateGroup[];
  readonly issues: readonly ObservationValidationIssue[];
  readonly accepted: boolean;
  readonly contentHash: string;
  /** True when the CSV explicitly specified calibration/validation split roles */
  readonly hasExplicitSplitRoles: boolean;
  /** Number of rows explicitly excluded via splitRole === 'excluded' before replicate aggregation */
  readonly excludedRowCount: number;
  /** Immutable snapshot of the exact column/unit mapping used to parse this dataset */
  readonly mappingSnapshot?: CsvColumnMapping;
}

export interface ParsedCsvGrid {
  readonly ok: boolean;
  readonly delimiter: ',' | ';';
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly issues: readonly ObservationValidationIssue[];
}

const OCV_TOKENS = new Set(['ocv', 'open', 'open_circuit', 'open-circuit', 'inf', 'infinity', '∞']);

/**
 * Synchronous deterministic 64-bit FNV-1a hex content hash (pure TS, no Web Crypto dependency)
 * for reproducible manifest provenance of browser-local CSV datasets.
 */
export function computeDeterministicHashHex(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Converts a half-cell electrode potential measured against a declared reference electrode [V]
 * to the Standard Hydrogen Electrode (SHE) scale [V vs SHE] at operating temperatureK [K].
 */
export function convertReferenceToSheV(
  measuredPotentialV: number,
  reference: ReferenceElectrodeKind,
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): number {
  const dT = temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K;
  switch (reference) {
    case 'SHE':
      return measuredPotentialV;
    case 'Ag_AgCl_sat_KCl':
      return measuredPotentialV + agAgClPotentialVsSheV(temperatureK);
    case 'Ag_AgCl_3M_KCl':
      return measuredPotentialV + (0.209 - 6.6e-4 * dT);
    case 'SCE':
      return measuredPotentialV + (0.241 - 7.6e-4 * dT);
    case 'none':
      return Number.NaN;
  }
}

/**
 * Returns reference electrode potential vs SHE [V] at temperatureK [K] (NaN when 'none').
 */
export function referenceElectrodeOffsetVsSheV(
  reference: ReferenceElectrodeKind,
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): number {
  return convertReferenceToSheV(0, reference, temperatureK);
}

function detectDelimiter(headerLine: string): ',' | ';' {
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
    }
  }
  return semis > commas ? ';' : ',';
}

/**
 * Strict RFC 4180 CSV parser supporting UTF-8 BOM, CRLF/LF, quoted fields, escaped quotes,
 * and auto-detection between `,` and `;`. Rejects unclosed quotes and ragged column counts.
 */
export function parseRfc4180Csv(
  rawText: string,
  delimiterOption: ',' | ';' | 'auto' = 'auto'
): ParsedCsvGrid {
  const issues: ObservationValidationIssue[] = [];
  const cleaned = rawText.replace(/^\uFEFF/, '');
  if (cleaned.trim().length === 0) {
    return {
      ok: false,
      delimiter: ',',
      headers: [],
      rows: [],
      issues: [
        {
          severity: 'error',
          code: 'MALFORMED_CSV',
          message: 'CSV payload is empty.',
        },
      ],
    };
  }

  const firstNewline = cleaned.search(/\r?\n/);
  const firstLine = firstNewline >= 0 ? cleaned.slice(0, firstNewline) : cleaned;
  const delimiter: ',' | ';' =
    delimiterOption === 'auto' ? detectDelimiter(firstLine) : delimiterOption;

  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldJustClosedQuote = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          fieldJustClosedQuote = true;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"' && field.length === 0 && !fieldJustClosedQuote) {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
        fieldJustClosedQuote = false;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && cleaned[i + 1] === '\n') i++;
        row.push(field.trim());
        field = '';
        fieldJustClosedQuote = false;
        if (row.some((cell) => cell.length > 0)) {
          records.push(row);
        }
        row = [];
      } else if (fieldJustClosedQuote && (ch === ' ' || ch === '\t')) {
        // Allow trailing spaces after closing quote before delimiter/newline
      } else if (fieldJustClosedQuote) {
        issues.push({
          severity: 'error',
          code: 'MALFORMED_CSV',
          rowIndex: Math.max(1, records.length),
          message: `Unexpected character "${ch}" after closing quote in CSV.`,
        });
        return { ok: false, delimiter, headers: [], rows: [], issues };
      } else {
        field += ch;
      }
    }
  }

  if (inQuotes) {
    issues.push({
      severity: 'error',
      code: 'MALFORMED_CSV',
      rowIndex: Math.max(1, records.length),
      message: 'Unclosed double quote detected in CSV.',
    });
    return { ok: false, delimiter, headers: [], rows: [], issues };
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      records.push(row);
    }
  }

  if (records.length < 2) {
    issues.push({
      severity: 'error',
      code: 'MALFORMED_CSV',
      message: 'CSV must contain a header row and at least one data row.',
    });
    return { ok: false, delimiter, headers: records[0] ?? [], rows: [], issues };
  }

  const headers = records[0];
  const expectedCols = headers.length;
  if (expectedCols < 2 || headers.some((h) => h.length === 0)) {
    issues.push({
      severity: 'error',
      code: 'MALFORMED_CSV',
      message: 'CSV header must contain at least two non-empty column names.',
    });
    return { ok: false, delimiter, headers, rows: [], issues };
  }

  const dataRows: string[][] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.length !== expectedCols) {
      issues.push({
        severity: 'error',
        code: 'MALFORMED_CSV',
        rowIndex: r,
        message: `Row ${r} has ${rec.length} columns; expected ${expectedCols} to match header.`,
      });
    } else {
      dataRows.push(rec);
    }
  }

  return {
    ok: issues.length === 0,
    delimiter,
    headers,
    rows: dataRows,
    issues,
  };
}

/**
 * Boundary-anchored, strictly CASE-SENSITIVE SI unit token matcher on raw CSV headers.
 * Requires a unit delimiter before the token (never matching a bare quantity symbol like "V" or "I")
 * and prevents 10^9x prefix confusion (MW vs mW, MA vs mA, MS vs mS, MOhm vs mOhm) as well as
 * unanchored substring false positives (e.g. "mm" inside "summary" or "s/m" inside "mS/m").
 */
function hasCaseSensitiveUnitToken(raw: string, unitRegexSource: string): boolean {
  return new RegExp(`[\\s_(\\[\\-]${unitRegexSource}(?:$|[\\s_)\\]])`).test(raw);
}

/**
 * Matches standalone (non-density) unit tokens while rejecting compound denominators
 * immediately following an underscore (e.g., rejects matching bare "mA" in "j_mA_L" or "uA" in "j_uA_m2").
 */
function hasStandaloneUnitToken(raw: string, unitRegexSource: string): boolean {
  return new RegExp(
    `[\\s_(\\[\\-]${unitRegexSource}(?:$|[\\s)\\]]|_(?!(?:[cm]?m[2²3³]|L\\b|l\\b|cm\\b|m\\b|s\\b)))`
  ).test(raw);
}

function hasWordUnitToken(raw: string, wordRegexSource: string): boolean {
  return new RegExp(`[\\s_(\\[\\-]${wordRegexSource}(?:$|[\\s_)\\]])`, 'i').test(raw);
}

/**
 * Suggests column mapping and explicit units from CSV headers without silently guessing
 * ambiguous bare headers or case-folded SI prefixes (flags them in `ambiguousUnitColumns`
 * so callers/UI must confirm an explicit unit before acceptance).
 */
export function inferCsvColumnMapping(headers: readonly string[]): CsvColumnMapping {
  const ambiguous: string[] = [];
  let voltageColumn: string | undefined;
  let voltageUnit: VoltageUnit | undefined;
  let resistanceColumn: string | undefined;
  let resistanceUnit: ResistanceUnit | undefined;
  let currentColumn: string | undefined;
  let currentUnit: CurrentUnit | undefined;
  let powerColumn: string | undefined;
  let powerUnit: PowerUnit | undefined;
  let timeColumn: string | undefined;
  let timeUnit: TimeUnit | undefined;
  let codColumn: string | undefined;
  let codUnit: CodUnit | undefined;
  let anodePotentialColumn: string | undefined;
  let cathodePotentialColumn: string | undefined;
  let halfCellVoltageUnit: VoltageUnit | undefined;
  let halfCellUnitAmbiguous = false;
  let temperatureColumn: string | undefined;
  let temperatureUnit: TemperatureUnit | undefined;
  let phColumn: string | undefined;
  let conductivityColumn: string | undefined;
  let conductivityUnit: ConductivityUnit | undefined;
  let spacingColumn: string | undefined;
  let spacingUnit: LengthUnit | undefined;
  let ceColumn: string | undefined;
  let ceUnit: CeUnit | undefined;
  let conditionColumn: string | undefined;
  let replicateColumn: string | undefined;
  let splitColumn: string | undefined;

  const parseVoltageUnitCaseSensitive = (raw: string): VoltageUnit | undefined => {
    // Reject unsupported mega/kilo/giga/micro/ambiguous casing explicitly
    if (hasCaseSensitiveUnitToken(raw, '(?:MV|kV|GV|uV|[µμ]V|mv)')) {
      return undefined;
    }
    if (hasCaseSensitiveUnitToken(raw, 'mV') || hasWordUnitToken(raw, 'millivolts?')) {
      return 'mV';
    }
    if (hasCaseSensitiveUnitToken(raw, 'V') || hasWordUnitToken(raw, 'volts?')) {
      return 'V';
    }
    return undefined;
  };

  for (const h of headers) {
    const raw = h.trim();
    const norm = raw.toLowerCase().replace(/\s+/g, '_');

    // Condition / Replicate / Split
    if (!conditionColumn && /^(condition|condition_id|cond|group|case|series)$/.test(norm)) {
      conditionColumn = h;
      continue;
    }
    if (!replicateColumn && /^(replicate|replicate_id|rep|run|trial)$/.test(norm)) {
      replicateColumn = h;
      continue;
    }
    if (!splitColumn && /^(split|split_role|role|fold|set)$/.test(norm)) {
      splitColumn = h;
      continue;
    }

    // Half-cell potentials (check before whole-cell voltage!; strict case-sensitive SI prefix)
    if (!anodePotentialColumn && /(e_an|anode_pot|e_anode|vanode)/.test(norm)) {
      anodePotentialColumn = h;
      const inferredUnit = parseVoltageUnitCaseSensitive(raw);
      if (inferredUnit) {
        if (!halfCellUnitAmbiguous) {
          if (halfCellVoltageUnit !== undefined && halfCellVoltageUnit !== inferredUnit) {
            halfCellUnitAmbiguous = true;
            halfCellVoltageUnit = undefined;
            ambiguous.push(h);
          } else {
            halfCellVoltageUnit = inferredUnit;
          }
        }
      } else {
        halfCellUnitAmbiguous = true;
        halfCellVoltageUnit = undefined;
        ambiguous.push(h);
      }
      continue;
    }
    if (!cathodePotentialColumn && /(e_cat|cathode_pot|e_cathode|vcathode)/.test(norm)) {
      cathodePotentialColumn = h;
      const inferredUnit = parseVoltageUnitCaseSensitive(raw);
      if (inferredUnit) {
        if (!halfCellUnitAmbiguous) {
          if (halfCellVoltageUnit !== undefined && halfCellVoltageUnit !== inferredUnit) {
            halfCellUnitAmbiguous = true;
            halfCellVoltageUnit = undefined;
            ambiguous.push(h);
          } else {
            halfCellVoltageUnit = inferredUnit;
          }
        }
      } else {
        halfCellUnitAmbiguous = true;
        halfCellVoltageUnit = undefined;
        ambiguous.push(h);
      }
      continue;
    }

    // Cell voltage (strict case-sensitive SI prefix: mV vs unsupported MV/kV/uV; boundary-anchored column name)
    if (!voltageColumn && /^(?:v|v_cell|voltage|cell_voltage|u|e_cell)(?:$|[\s_([-])/.test(norm)) {
      voltageColumn = h;
      const inferredUnit = parseVoltageUnitCaseSensitive(raw);
      if (inferredUnit) voltageUnit = inferredUnit;
      else ambiguous.push(h);
      continue;
    }

    // External resistance (strict case-sensitive SI prefix check on raw header to prevent 10^9x mOhm/MOhm error!)
    if (!resistanceColumn && /^(?:r|r_ext|rext|resistance|load|r_load)(?:$|[\s_([-])/.test(norm)) {
      resistanceColumn = h;
      if (
        hasCaseSensitiveUnitToken(raw, '(?:G|u|[µμ]|K)(?:Ω|[Oo]hm)') ||
        /(?:^|[\s_([/-])(?:G|u|[µμ]|K)(?:Ω|Ohm|ohm)(?:$|[\s_)\]/])/.test(raw)
      ) {
        ambiguous.push(h);
      } else if (
        /(?:^|[\s_([/-])M(?:Ω|Ohm|ohm|[_-]?[Oo]hm)(?:$|[\s_)\]/])/.test(raw) ||
        /mega[_-]?ohm/i.test(raw)
      ) {
        resistanceUnit = 'Mohm';
      } else if (
        /(?:^|[\s_([/-])m(?:Ω|Ohm|[_-]?Ohm)(?:$|[\s_)\]/])/.test(raw) ||
        /milli[_-]?ohm/i.test(raw)
      ) {
        resistanceUnit = 'mohm';
      } else if (/(?:^|[\s_([/-])[mM][_-]?(?:[oO][hH][mM])(?:$|[\s_)\]/])/.test(raw)) {
        // Any remaining m/M-prefixed ohm casing (e.g. "mohm", "MOHM", "mOHM") is ambiguous between mΩ and MΩ
        ambiguous.push(h);
      } else if (
        /(?:^|[\s_([/-])k(?:Ω|Ohm|ohm|[_-]?[Oo]hm)(?:$|[\s_)\]/])/.test(raw) ||
        /kilo[_-]?ohm/i.test(raw)
      ) {
        resistanceUnit = 'kohm';
      } else if (/(?:^|[\s_([/-])(?:Ω|Ohm|ohm)(?:$|[\s_)\]/])/.test(raw)) {
        resistanceUnit = 'ohm';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // Current or current density (strict case-sensitive SI prefix check on raw; supports u / µ U+00B5 / μ U+03BC)
    if (
      !currentColumn &&
      /^(?:i|i_cell|current|j|j_an|j_cat|current_density)(?:$|[\s_([-])/.test(norm)
    ) {
      currentColumn = h;
      // Reject unsupported mega/giga/kilo current & current-density units (MA, MA/m2, MA/cm2, kA, etc.) explicitly
      if (
        /(?:^|[\s_([/-])[MGk]A(?:[/_](?:c?m(?:2|²|\^2)|m(?:3|³|\^3)|[Ll]))?(?:$|[\s_)\]])/.test(
          raw
        )
      ) {
        ambiguous.push(h);
      } else if (hasCaseSensitiveUnitToken(raw, '(?:u|[µμ])A[/_]cm(?:2|²|\\^2)')) {
        currentUnit = 'uA/cm2';
      } else if (hasCaseSensitiveUnitToken(raw, 'mA[/_]cm(?:2|²|\\^2)')) {
        currentUnit = 'mA/cm2';
      } else if (hasCaseSensitiveUnitToken(raw, 'mA[/_]m(?:2|²|\\^2)')) {
        currentUnit = 'mA/m2';
      } else if (hasCaseSensitiveUnitToken(raw, 'A[/_]m(?:3|³|\\^3)')) {
        currentUnit = 'A/m3';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'A[/_]m(?:2|²|\\^2)') ||
        hasCaseSensitiveUnitToken(raw, 'Apm2')
      ) {
        currentUnit = 'A/m2';
      } else if (
        // Reject unsupported micro/milli density variants (e.g. uA/m2, mA/L, mA/m3) before bare-unit match
        hasCaseSensitiveUnitToken(raw, '(?:u|[µμ]|m)?A[/_](?:c?m(?:2|²|\\^2)|m(?:3|³|\\^3)|[Ll])')
      ) {
        ambiguous.push(h);
      } else if (hasStandaloneUnitToken(raw, '(?:u|[µμ])A')) {
        currentUnit = 'uA';
      } else if (hasStandaloneUnitToken(raw, 'mA')) {
        currentUnit = 'mA';
      } else if (hasStandaloneUnitToken(raw, 'A')) {
        currentUnit = 'A';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // Power or power density (strict case-sensitive SI prefix check on raw: MW != mW, supports uW/µW/μW)
    if (
      !powerColumn &&
      /^(?:p|p_cell|power|p_dens|power_density)(?:$|[\s_([-])/.test(norm)
    ) {
      powerColumn = h;
      // Reject unsupported mega/giga/kilo power & density units (MW, MW/m2, MW/cm2, MW/L, kW, etc.) explicitly
      if (
        /(?:^|[\s_([/-])[MGk]W(?:[/_](?:c?m(?:2|²|\^2)|m(?:3|³|\^3)|[Ll]))?(?:$|[\s_)\]])/.test(
          raw
        )
      ) {
        ambiguous.push(h);
      } else if (hasCaseSensitiveUnitToken(raw, 'mW[/_]cm(?:2|²|\\^2)')) {
        powerUnit = 'mW/cm2';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'mW[/_]m(?:2|²|\\^2)') ||
        hasCaseSensitiveUnitToken(raw, 'mWpm2')
      ) {
        powerUnit = 'mW/m2';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'W[/_]m(?:2|²|\\^2)') ||
        hasCaseSensitiveUnitToken(raw, 'Wpm2')
      ) {
        powerUnit = 'W/m2';
      } else if (hasCaseSensitiveUnitToken(raw, 'mW[/_][Ll]')) {
        powerUnit = 'mW/L';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'W[/_]m(?:3|³|\\^3)') ||
        hasCaseSensitiveUnitToken(raw, 'Wpm3')
      ) {
        powerUnit = 'W/m3';
      } else if (
        // Reject unsupported power density forms (uW/m2, uW/cm2, mW/m3, W/cm2, W/L, etc.) before bare-unit match
        hasCaseSensitiveUnitToken(raw, '(?:u|[µμ]|m)?W[/_](?:c?m(?:2|²|\\^2)|m(?:3|³|\\^3)|[Ll])')
      ) {
        ambiguous.push(h);
      } else if (hasStandaloneUnitToken(raw, '(?:u|[µμ])W')) {
        powerUnit = 'uW';
      } else if (hasStandaloneUnitToken(raw, 'mW')) {
        powerUnit = 'mW';
      } else if (hasStandaloneUnitToken(raw, 'W')) {
        powerUnit = 'W';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // Temperature (check BEFORE time so "temp", "temperature", "T_C", "T_K", "T (°C)", "T (K)" never match "t"!)
    if (
      !temperatureColumn &&
      (/^(?:temp|temperature|t_c|t_k)(?:$|[\s_([-])/.test(norm) ||
        /^T[\s_([-]*(?:°?C|degC|K)(?:$|[\s_)\]])/.test(raw))
    ) {
      temperatureColumn = h;
      if (hasCaseSensitiveUnitToken(raw, 'K')) temperatureUnit = 'K';
      else if (hasCaseSensitiveUnitToken(raw, '°?C') || hasCaseSensitiveUnitToken(raw, 'degC'))
        temperatureUnit = 'C';
      else ambiguous.push(h);
      continue;
    }

    // Time (case-sensitive sub-second prefix guard: ms/µs/μs rejected as unsupported)
    if (!timeColumn && /^(?:t|time|elapsed)(?:$|[\s_([-])/.test(norm)) {
      timeColumn = h;
      if (hasCaseSensitiveUnitToken(raw, '(?:m|u|[µμ]|M)s')) {
        ambiguous.push(h);
      } else if (hasCaseSensitiveUnitToken(raw, 'd') || hasWordUnitToken(raw, 'days?')) {
        timeUnit = 'd';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'h') ||
        hasCaseSensitiveUnitToken(raw, 'hr') ||
        hasWordUnitToken(raw, 'hours?')
      ) {
        timeUnit = 'h';
      } else if (hasCaseSensitiveUnitToken(raw, 'min') || hasWordUnitToken(raw, 'minutes?')) {
        timeUnit = 'min';
      } else if (
        hasCaseSensitiveUnitToken(raw, 's') ||
        hasCaseSensitiveUnitToken(raw, 'sec') ||
        hasWordUnitToken(raw, 'seconds?')
      ) {
        timeUnit = 's';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // COD (strict case-sensitive mass prefixes: reject Mg/L, ug/L, µg/L, μg/L)
    if (!codColumn && /^(?:cod|s_cod|substrate)(?:$|[\s_([-])/.test(norm)) {
      codColumn = h;
      if (hasCaseSensitiveUnitToken(raw, '(?:M|u|[µμ])g[/_][Ll]')) {
        ambiguous.push(h);
      } else if (
        hasCaseSensitiveUnitToken(raw, 'mg[/_][Ll]') ||
        hasCaseSensitiveUnitToken(raw, 'mgL')
      ) {
        codUnit = 'mg/L';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'g[/_][Ll]') ||
        hasCaseSensitiveUnitToken(raw, 'gL')
      ) {
        codUnit = 'g/L';
      } else if (hasCaseSensitiveUnitToken(raw, 'kg[/_]m(?:3|³|\\^3)')) {
        codUnit = 'kg/m3';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // pH
    if (!phColumn && /^(ph|anolyte_ph|bulk_ph)$/.test(norm)) {
      phColumn = h;
      continue;
    }

    // Conductivity (strict case-sensitive SI prefix: MS/cm != mS/cm, mS/m != S/m, supports uS/µS/μS per cm)
    if (!conductivityColumn && /(cond|sigma)/.test(norm)) {
      conductivityColumn = h;
      if (
        hasCaseSensitiveUnitToken(raw, '(?:M|G|k)S[/_](?:cm|m)') ||
        hasCaseSensitiveUnitToken(raw, '(?:m|u|[µμ])S[/_]m') ||
        hasCaseSensitiveUnitToken(raw, 'S[/_]cm')
      ) {
        ambiguous.push(h);
      } else if (hasCaseSensitiveUnitToken(raw, 'mS[/_]cm')) {
        conductivityUnit = 'mS/cm';
      } else if (hasCaseSensitiveUnitToken(raw, '(?:u|[µμ])S[/_]cm')) {
        conductivityUnit = 'uS/cm';
      } else if (
        hasCaseSensitiveUnitToken(raw, 'S[/_]m') ||
        hasCaseSensitiveUnitToken(raw, 'Spm')
      ) {
        conductivityUnit = 'S/m';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // Electrode spacing (strictly boundary-anchored & case-sensitive: "summary" != mm, "(M)" != m, "µm" != m)
    if (!spacingColumn && /(spacing|distance|d_ac|gap)/.test(norm)) {
      spacingColumn = h;
      if (hasCaseSensitiveUnitToken(raw, '(?:u|[µμ]|n|k|M|d)m') || hasCaseSensitiveUnitToken(raw, 'M')) {
        ambiguous.push(h);
      } else if (hasCaseSensitiveUnitToken(raw, 'mm')) {
        spacingUnit = 'mm';
      } else if (hasCaseSensitiveUnitToken(raw, 'cm')) {
        spacingUnit = 'cm';
      } else if (hasCaseSensitiveUnitToken(raw, 'm')) {
        spacingUnit = 'm';
      } else {
        ambiguous.push(h);
      }
      continue;
    }

    // Coulombic efficiency (require explicit percent or fraction indicator; flag bare "CE" as UNIT_AMBIGUOUS)
    if (!ceColumn && /^(?:ce|coulombic_eff)(?:$|[\s_([-])/.test(norm)) {
      ceColumn = h;
      if (/(?:pct|%|percent)/i.test(raw)) {
        ceUnit = 'percent';
      } else if (/(?:frac|fraction|ratio|0[\s_-]*1|\[1\]|\(1\)|_1$)/i.test(raw)) {
        ceUnit = 'fraction';
      } else {
        ambiguous.push(h);
      }
      continue;
    }
  }

  return {
    delimiter: 'auto',
    voltageColumn,
    voltageUnit,
    resistanceColumn,
    resistanceUnit,
    currentColumn,
    currentUnit,
    powerColumn,
    powerUnit,
    timeColumn,
    timeUnit,
    codColumn,
    codUnit,
    anodePotentialColumn,
    cathodePotentialColumn,
    halfCellVoltageUnit,
    temperatureColumn,
    temperatureUnit,
    phColumn,
    conductivityColumn,
    conductivityUnit,
    spacingColumn,
    spacingUnit,
    ceColumn,
    ceUnit,
    conditionColumn,
    replicateColumn,
    splitColumn,
    ...(ambiguous.length > 0 ? { ambiguousUnitColumns: ambiguous } : {}),
  };
}

function parseNumericToken(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return Number.NaN;
  const val = Number(trimmed);
  return Number.isFinite(val) ? val : Number.NaN;
}

function parseResistanceToken(raw: string, unit: ResistanceUnit): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return Number.NaN;
  if (OCV_TOKENS.has(trimmed.toLowerCase())) {
    return Number.POSITIVE_INFINITY;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return Number.NaN;
  const scale = unit === 'Mohm' ? 1e6 : unit === 'kohm' ? 1e3 : unit === 'mohm' ? 1e-3 : 1;
  return num * scale;
}

function convertVoltageToV(val: number, unit: VoltageUnit): number {
  return unit === 'mV' ? val * 1e-3 : val;
}

function isAreaBasedCurrentUnit(unit: CurrentUnit): boolean {
  return unit === 'A/m2' || unit === 'mA/m2' || unit === 'mA/cm2' || unit === 'uA/cm2';
}

function isAreaBasedPowerUnit(unit: PowerUnit): boolean {
  return unit === 'W/m2' || unit === 'mW/m2' || unit === 'mW/cm2';
}

function convertCurrentToA(
  val: number,
  unit: CurrentUnit,
  areaBasisM2: number,
  volumeM3: number
): number {
  switch (unit) {
    case 'A':
      return val;
    case 'mA':
      return val * 1e-3;
    case 'uA':
      return val * 1e-6;
    case 'A/m2':
      return val * areaBasisM2;
    case 'mA/m2':
      return val * 1e-3 * areaBasisM2;
    case 'mA/cm2':
      return val * 10 * areaBasisM2;
    case 'uA/cm2':
      return val * 1e-2 * areaBasisM2;
    case 'A/m3':
      return val * volumeM3;
  }
}

function convertPowerToW(
  val: number,
  unit: PowerUnit,
  areaBasisM2: number,
  volumeM3: number
): number {
  switch (unit) {
    case 'W':
      return val;
    case 'mW':
      return val * 1e-3;
    case 'uW':
      return val * 1e-6;
    case 'W/m2':
      return val * areaBasisM2;
    case 'mW/m2':
      return val * 1e-3 * areaBasisM2;
    case 'mW/cm2':
      return val * 10 * areaBasisM2;
    case 'W/m3':
    case 'mW/L':
      return val * volumeM3;
  }
}

function convertTimeToS(val: number, unit: TimeUnit): number {
  switch (unit) {
    case 's':
      return val;
    case 'min':
      return val * 60;
    case 'h':
      return val * 3600;
    case 'd':
      return val * 86400;
  }
}

function convertCodToKgPerM3(val: number, unit: CodUnit): number {
  return unit === 'mg/L' ? val * 1e-3 : val;
}

function convertConductivityToSpm(val: number, unit: ConductivityUnit): number {
  switch (unit) {
    case 'S/m':
      return val;
    case 'mS/cm':
      return val * 0.1;
    case 'uS/cm':
      return val * 1e-4;
  }
}

function convertLengthToM(val: number, unit: LengthUnit): number {
  switch (unit) {
    case 'm':
      return val;
    case 'cm':
      return val * 1e-2;
    case 'mm':
      return val * 1e-3;
  }
}

function resistanceKey(rOhm: number | undefined): string {
  if (rOhm === undefined) return 'none';
  if (!Number.isFinite(rOhm)) return 'OCV';
  return rOhm.toPrecision(8);
}

function timeKey(timeS: number | undefined): string {
  if (timeS === undefined) return 'none';
  return timeS.toPrecision(8);
}

function sampleMeanAndSd(values: readonly number[]): {
  mean: number;
  sd: number;
  min: number;
  max: number;
} {
  const n = values.length;
  if (n === 0) return { mean: 0, sd: 0, min: 0, max: 0 };
  let sum = 0;
  let min = values[0];
  let max = values[0];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / n;
  if (n < 2) return { mean, sd: 0, min, max };
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sumSq += d * d;
  }
  return { mean, sd: Math.sqrt(sumSq / (n - 1)), min, max };
}

/**
 * Aggregates accepted canonical SI points sharing identical (conditionId, externalResistanceOhm, timeS)
 * into replicate groups with exact sample mean, sample SD (n-1), min, max, immutable rowIndices,
 * and independent per-observable sample counts (nCell, nAnode, nCathode).
 *
 * Scientific integrity invariants (Issue #39, AGENTS.md §3):
 * - Explicitly `excluded` rows are filtered OUT BEFORE replicate aggregation, statistics, and covariate checks
 *   (while preserved verbatim in `rawRows` and `canonicalPoints`).
 * - Groups mixing `calibration` and `validation` rows at the exact same (conditionId, R_ext, timeS)
 *   emit a severity-'error' `MIXED_SPLIT_ROLE_CONFLICT` AND are strictly segregated by role so validation
 *   observations can NEVER leak into calibration statistics.
 */
export function aggregateReplicates(
  points: readonly CanonicalObservationPoint[],
  issuesOut?: ObservationValidationIssue[]
): ReplicateGroup[] {
  // Filter explicitly excluded rows BEFORE any replicate grouping, statistics, or covariate averaging.
  const activePoints = points.filter((pt) => pt.splitRole !== 'excluded');

  const buckets = new Map<string, CanonicalObservationPoint[]>();
  const keyOrder: string[] = [];

  for (const pt of activePoints) {
    const key = `${pt.conditionId}|R=${resistanceKey(pt.externalResistanceOhm)}|t=${timeKey(pt.timeS)}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.push(pt);
    } else {
      buckets.set(key, [pt]);
      keyOrder.push(key);
    }
  }

  const aggregateCovariate = (
    list: readonly CanonicalObservationPoint[],
    groupKey: string,
    label: string,
    unit: string,
    getter: (p: CanonicalObservationPoint) => number | undefined,
    absTol: number,
    relTol = 0
  ): number | undefined => {
    const vals: number[] = [];
    for (const p of list) {
      const v = getter(p);
      if (v !== undefined && Number.isFinite(v)) vals.push(v);
    }
    if (vals.length === 0) return undefined;
    const stat = sampleMeanAndSd(vals);
    const spread = stat.max - stat.min;
    const tol = Math.max(absTol, relTol * Math.abs(stat.mean));
    const partialMissing = vals.length < list.length;
    if (issuesOut && (spread > tol || partialMissing)) {
      issuesOut.push({
        severity: 'warning',
        code: 'REPLICATE_COVARIATE_MISMATCH',
        rowIndex: list[0].rowIndex,
        message: partialMissing
          ? `Replicate group "${groupKey}" has partially missing ${label} (${vals.length}/${list.length} rows populated); using mean ${stat.mean.toPrecision(4)} ${unit}.`
          : `Replicate group "${groupKey}" has conflicting ${label} values (${stat.min.toPrecision(4)}–${stat.max.toPrecision(4)} ${unit}); using mean ${stat.mean.toPrecision(4)} ${unit}.`,
      });
    }
    return stat.mean;
  };

  const buildGroupFromList = (
    groupKey: string,
    list: readonly CanonicalObservationPoint[],
    splitRole: SplitRole
  ): ReplicateGroup => {
    const first = list[0];
    const vStat = sampleMeanAndSd(list.map((p) => p.cellVoltageV));
    const iStat = sampleMeanAndSd(list.map((p) => p.currentA));
    const jStat = sampleMeanAndSd(list.map((p) => p.currentDensityApm2));
    const pStat = sampleMeanAndSd(list.map((p) => p.consistentPowerW));
    const pdStat = sampleMeanAndSd(list.map((p) => p.consistentPowerDensityWpm2));
    const pvStat = sampleMeanAndSd(list.map((p) => p.consistentPowerDensityWpm3));

    const anPots = list
      .map((p) => p.anodePotentialVsSheV)
      .filter((v): v is number => v !== undefined);
    const catPots = list
      .map((p) => p.cathodePotentialVsSheV)
      .filter((v): v is number => v !== undefined);
    const cods = list.map((p) => p.codKgPm3).filter((v): v is number => v !== undefined);

    const anStat = anPots.length > 0 ? sampleMeanAndSd(anPots) : null;
    const catStat = catPots.length > 0 ? sampleMeanAndSd(catPots) : null;
    const codStat = cods.length > 0 ? sampleMeanAndSd(cods) : null;

    const temperatureK = aggregateCovariate(
      list,
      groupKey,
      'temperature',
      'K',
      (p) => p.temperatureK,
      0.5
    );
    const ph = aggregateCovariate(list, groupKey, 'pH', 'pH', (p) => p.ph, 0.1);
    const conductivitySpm = aggregateCovariate(
      list,
      groupKey,
      'conductivity',
      'S/m',
      (p) => p.conductivitySpm,
      1e-4,
      0.05
    );
    const electrodeSpacingM = aggregateCovariate(
      list,
      groupKey,
      'electrode spacing',
      'm',
      (p) => p.electrodeSpacingM,
      1e-4
    );

    return {
      groupKey,
      conditionId: first.conditionId,
      externalResistanceOhm: first.externalResistanceOhm,
      timeS: first.timeS,
      splitRole,
      n: list.length,
      nCell: list.length,
      nAnode: anPots.length,
      nCathode: catPots.length,
      rowIndices: list.map((p) => p.rowIndex),

      voltageMeanV: vStat.mean,
      voltageSdV: vStat.sd,
      voltageMinV: vStat.min,
      voltageMaxV: vStat.max,

      currentMeanA: iStat.mean,
      currentSdA: iStat.sd,
      currentDensityMeanApm2: jStat.mean,
      currentDensitySdApm2: jStat.sd,

      powerMeanW: pStat.mean,
      powerSdW: pStat.sd,
      powerDensityMeanWpm2: pdStat.mean,
      powerDensitySdWpm2: pdStat.sd,
      volumetricPowerMeanWpm3: pvStat.mean,
      volumetricPowerSdWpm3: pvStat.sd,

      ...(anStat ? { anodePotentialMeanSheV: anStat.mean, anodePotentialSdSheV: anStat.sd } : {}),
      ...(catStat
        ? { cathodePotentialMeanSheV: catStat.mean, cathodePotentialSdSheV: catStat.sd }
        : {}),
      ...(codStat ? { codMeanKgPm3: codStat.mean, codSdKgPm3: codStat.sd } : {}),

      temperatureK,
      ph,
      conductivitySpm,
      electrodeSpacingM,
    };
  };

  const groups: ReplicateGroup[] = [];
  for (const key of keyOrder) {
    const list = buckets.get(key)!;
    const calRows = list.filter((p) => p.splitRole === 'calibration');
    const valRows = list.filter((p) => p.splitRole === 'validation');

    if (calRows.length > 0 && valRows.length > 0) {
      if (issuesOut) {
        issuesOut.push({
          severity: 'error',
          code: 'MIXED_SPLIT_ROLE_CONFLICT',
          rowIndex: valRows[0].rowIndex,
          message: `Replicate group "${key}" mixes calibration (rows ${calRows.map((p) => p.rowIndex).join(', ')}) and validation (rows ${valRows.map((p) => p.rowIndex).join(', ')}) roles at the same condition/load/time; assign a single consistent split role per replicate group to prevent train/validation leakage.`,
        });
      }
      // Keep segregated by role so validation rows can NEVER leak into calibration statistics
      groups.push(buildGroupFromList(`${key}|split=calibration`, calRows, 'calibration'));
      groups.push(buildGroupFromList(`${key}|split=validation`, valRows, 'validation'));
    } else if (valRows.length > 0) {
      groups.push(buildGroupFromList(key, valRows, 'validation'));
    } else if (calRows.length > 0) {
      groups.push(buildGroupFromList(key, calRows, 'calibration'));
    }
  }

  return groups;
}

/**
 * Deterministically assigns calibration vs held-out validation splits on replicate groups:
 * - `'alternating_loads'`: within each condition, sorts finite-resistance groups descending, keeps
 *   highest and lowest finite load anchors in calibration, and holds out ~35% of interior points
 *   (indices 1, 4, 7... or alternating odd ranks when small) so held-out points test genuine
 *   interpolation across the polarization curve. OCV rows remain in calibration/reference check.
 * - `'holdout_condition'`: when >= 2 conditions exist, calibrates on the primary (first) condition
 *   and holds out all secondary condition(s) completely untouched! Falls back to `'alternating_loads'`
 *   if only 1 condition is present.
 * - `'manual'`: preserves existing `splitRole` assignments from the imported CSV.
 */
export function assignCalibrationValidationSplit(
  groups: readonly ReplicateGroup[],
  strategy: SplitStrategy
): ReplicateGroup[] {
  if (groups.length === 0 || strategy === 'manual') {
    return groups.map((g) => ({ ...g }));
  }

  const conditions = Array.from(new Set(groups.map((g) => g.conditionId)));
  if (strategy === 'holdout_condition' && conditions.length >= 2) {
    const primaryCond = conditions[0];
    return groups.map((g) => ({
      ...g,
      splitRole:
        g.splitRole === 'excluded'
          ? 'excluded'
          : g.conditionId === primaryCond
            ? 'calibration'
            : 'validation',
    }));
  }

  // Deterministic alternating interior-load hold-out (~30-40% validation) per condition
  const roleByKey = new Map<string, SplitRole>();
  for (const cond of conditions) {
    const condGroups = groups.filter(
      (g) => g.conditionId === cond && g.splitRole !== 'excluded'
    );
    const ocvGroups = condGroups.filter(
      (g) => g.externalResistanceOhm !== undefined && !Number.isFinite(g.externalResistanceOhm)
    );
    const finiteGroups = condGroups
      .filter((g) => g.externalResistanceOhm === undefined || Number.isFinite(g.externalResistanceOhm))
      .sort((a, b) => {
        if (a.externalResistanceOhm !== undefined && b.externalResistanceOhm !== undefined) {
          return b.externalResistanceOhm - a.externalResistanceOhm;
        }
        return (a.timeS ?? 0) - (b.timeS ?? 0);
      });

    for (const g of ocvGroups) {
      roleByKey.set(g.groupKey, 'calibration');
    }

    const n = finiteGroups.length;
    if (n <= 4) {
      finiteGroups.forEach((g, idx) => {
        roleByKey.set(g.groupKey, idx === Math.floor(n / 2) && n >= 3 ? 'validation' : 'calibration');
      });
    } else {
      // Hold out ~35% of interior points while anchoring first (high-R) and last (low-R) in calibration
      const targetVal = Math.max(2, Math.round(n * 0.35));
      const interiorIndices: number[] = [];
      for (let i = 1; i < n - 1; i++) interiorIndices.push(i);
      const valIndices = new Set<number>();
      for (let k = 0; k < targetVal && k < interiorIndices.length; k++) {
        const pos = Math.round(((k + 0.5) * interiorIndices.length) / targetVal) - 1;
        const clamped = Math.max(0, Math.min(interiorIndices.length - 1, pos));
        // Walk to nearest unused interior index if rounding collides
        let pick = clamped;
        while (valIndices.has(interiorIndices[pick]) && pick + 1 < interiorIndices.length) pick++;
        while (valIndices.has(interiorIndices[pick]) && pick - 1 >= 0) pick--;
        valIndices.add(interiorIndices[pick]);
      }
      finiteGroups.forEach((g, idx) => {
        roleByKey.set(g.groupKey, valIndices.has(idx) ? 'validation' : 'calibration');
      });
    }
  }

  return groups.map((g) => ({
    ...g,
    splitRole: g.splitRole === 'excluded' ? 'excluded' : (roleByKey.get(g.groupKey) ?? 'calibration'),
  }));
}

/**
 * Parses, normalizes to canonical SI, validates physical consistency (P = V*I, Ohm's law,
 * reference electrode, duplicate conflicts, sign conventions), and aggregates replicates
 * while preserving immutable `rawRows`.
 */
export function parseObservationCsv(
  csvText: string,
  mapping: CsvColumnMapping,
  metadata: ObservationMetadata,
  defaultSplitStrategy: SplitStrategy = 'alternating_loads'
): ObservationDataset {
  const contentHash = computeDeterministicHashHex(csvText);
  const issues: ObservationValidationIssue[] = [];

  // 1. Validate metadata geometry & provenance invariants strictly
  if (
    !Number.isFinite(metadata.anodeAreaM2) ||
    metadata.anodeAreaM2 <= 0 ||
    !Number.isFinite(metadata.cathodeAreaM2) ||
    metadata.cathodeAreaM2 <= 0 ||
    !Number.isFinite(metadata.volumeM3) ||
    metadata.volumeM3 <= 0
  ) {
    issues.push({
      severity: 'error',
      code: 'INVALID_METADATA_GEOMETRY',
      message: 'Anode area, cathode area, and reactor volume must all be finite and strictly > 0.',
    });
  }

  if (
    metadata.provenance === 'digitized_from_figure' &&
    (!Number.isFinite(metadata.digitizationUncertaintyPct) ||
      (metadata.digitizationUncertaintyPct ?? 0) <= 0)
  ) {
    issues.push({
      severity: 'error',
      code: 'INVALID_PROVENANCE_METADATA',
      message: 'Digitized datasets must declare a positive digitizationUncertaintyPct.',
    });
  }

  // 2. Parse RFC 4180 CSV grid
  const grid = parseRfc4180Csv(csvText, mapping.delimiter ?? 'auto');
  issues.push(...grid.issues);

  const mappingSnapshot: CsvColumnMapping = Object.freeze({
    ...mapping,
    ...(mapping.ambiguousUnitColumns
      ? { ambiguousUnitColumns: Object.freeze([...mapping.ambiguousUnitColumns]) }
      : {}),
  });

  if (!grid.ok) {
    return {
      metadata,
      headers: grid.headers,
      delimiterUsed: grid.delimiter,
      rawRows: [],
      canonicalPoints: [],
      replicateGroups: [],
      issues,
      accepted: false,
      contentHash,
      hasExplicitSplitRoles: false,
      excludedRowCount: 0,
      mappingSnapshot,
    };
  }

  const headerIndex = new Map<string, number>();
  grid.headers.forEach((h, idx) => headerIndex.set(h, idx));

  // Preserve immutable rawRows verbatim before any parsing/normalization
  const rawRows: RawObservationRow[] = grid.rows.map((cells, idx) => {
    const rawFields: Record<string, string> = {};
    for (let c = 0; c < grid.headers.length; c++) {
      rawFields[grid.headers[c]] = cells[c] ?? '';
    }
    return Object.freeze({
      rowIndex: idx + 1,
      rawFields: Object.freeze(rawFields),
    });
  });

  // 3. Validate column mapping & explicit unit contracts
  const checkColExists = (col: string | undefined, label: string, required: boolean): number => {
    if (!col) {
      if (required) {
        issues.push({
          severity: 'error',
          code: 'MISSING_REQUIRED_COLUMN',
          column: label,
          message: `Required column mapping "${label}" is missing.`,
        });
      }
      return -1;
    }
    const idx = headerIndex.get(col);
    if (idx === undefined) {
      issues.push({
        severity: 'error',
        code: 'MISSING_REQUIRED_COLUMN',
        column: col,
        message: `Mapped column "${col}" was not found in CSV headers.`,
      });
      return -1;
    }
    return idx;
  };

  if (mapping.ambiguousUnitColumns && mapping.ambiguousUnitColumns.length > 0) {
    for (const col of mapping.ambiguousUnitColumns) {
      issues.push({
        severity: 'error',
        code: 'UNIT_AMBIGUOUS',
        column: col,
        message: `Column "${col}" has an ambiguous unit; select an explicit SI/lab unit before importing.`,
      });
    }
  }

  const vIdx = checkColExists(
    mapping.voltageColumn,
    'voltageColumn',
    metadata.kind === 'polarization' || metadata.kind === 'time_series'
  );
  if (vIdx >= 0 && !mapping.voltageUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.voltageColumn,
      message: 'Voltage unit (V or mV) must be specified explicitly.',
    });
  }

  const rIdx = checkColExists(mapping.resistanceColumn, 'resistanceColumn', false);
  if (rIdx >= 0 && !mapping.resistanceUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.resistanceColumn,
      message: 'External resistance unit (Ω, kΩ, or MΩ) must be specified explicitly.',
    });
  }

  const iIdx = checkColExists(mapping.currentColumn, 'currentColumn', false);
  if (iIdx >= 0 && !mapping.currentUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.currentColumn,
      message: 'Current or current-density unit must be specified explicitly.',
    });
  }

  if (metadata.kind === 'polarization' && rIdx < 0 && iIdx < 0) {
    issues.push({
      severity: 'error',
      code: 'MISSING_REQUIRED_COLUMN',
      message:
        'Polarization datasets require either an external resistance column (R_ext) or a current/current-density column.',
    });
  }

  const pIdx = checkColExists(mapping.powerColumn, 'powerColumn', false);
  if (pIdx >= 0 && !mapping.powerUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.powerColumn,
      message: 'Power or power-density unit must be specified explicitly.',
    });
  }

  // Prevent silent mixing of area-density units with volumetric areaBasis
  if (
    metadata.areaBasis === 'cell_volume' &&
    ((iIdx >= 0 && mapping.currentUnit && isAreaBasedCurrentUnit(mapping.currentUnit)) ||
      (pIdx >= 0 && mapping.powerUnit && isAreaBasedPowerUnit(mapping.powerUnit)))
  ) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      message:
        'Area-based current/power density units require areaBasis "anode_projected" or "cathode_projected", not "cell_volume".',
    });
  }

  const tIdx = checkColExists(
    mapping.timeColumn,
    'timeColumn',
    metadata.kind === 'time_series'
  );
  if (tIdx >= 0 && !mapping.timeUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.timeColumn,
      message: 'Time unit (s, min, h, or d) must be specified explicitly.',
    });
  }

  const codIdx = checkColExists(mapping.codColumn, 'codColumn', false);
  if (codIdx >= 0 && !mapping.codUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.codColumn,
      message: 'COD unit (mg/L, g/L, or kg/m³) must be specified explicitly.',
    });
  }
  const anPotIdx = checkColExists(mapping.anodePotentialColumn, 'anodePotentialColumn', false);
  const catPotIdx = checkColExists(mapping.cathodePotentialColumn, 'cathodePotentialColumn', false);

  if ((anPotIdx >= 0 || catPotIdx >= 0) && metadata.referenceElectrode === 'none') {
    issues.push({
      severity: 'error',
      code: 'MISSING_REFERENCE_ELECTRODE_FOR_HALFCELL',
      message:
        'Half-cell potential columns require an explicit reference electrode (SHE, Ag/AgCl sat. KCl, Ag/AgCl 3M KCl, or SCE).',
    });
  }
  if ((anPotIdx >= 0 || catPotIdx >= 0) && !mapping.halfCellVoltageUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.anodePotentialColumn ?? mapping.cathodePotentialColumn,
      message: 'Half-cell potential unit (V or mV) must be specified explicitly.',
    });
  }

  const tempIdx = checkColExists(mapping.temperatureColumn, 'temperatureColumn', false);
  if (tempIdx >= 0 && !mapping.temperatureUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.temperatureColumn,
      message: 'Temperature unit (°C or K) must be specified explicitly.',
    });
  }
  const phIdx = checkColExists(mapping.phColumn, 'phColumn', false);
  const condIdx = checkColExists(mapping.conductivityColumn, 'conductivityColumn', false);
  if (condIdx >= 0 && !mapping.conductivityUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.conductivityColumn,
      message: 'Conductivity unit (S/m, mS/cm, or µS/cm) must be specified explicitly.',
    });
  }
  const spacingIdx = checkColExists(mapping.spacingColumn, 'spacingColumn', false);
  if (spacingIdx >= 0 && !mapping.spacingUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.spacingColumn,
      message: 'Electrode spacing unit (m, cm, or mm) must be specified explicitly.',
    });
  }
  const ceIdx = checkColExists(mapping.ceColumn, 'ceColumn', false);
  if (ceIdx >= 0 && !mapping.ceUnit) {
    issues.push({
      severity: 'error',
      code: 'UNIT_AMBIGUOUS',
      column: mapping.ceColumn,
      message: 'Coulombic efficiency unit (percent or fraction) must be specified explicitly.',
    });
  }
  const condIdIdx = checkColExists(mapping.conditionColumn, 'conditionColumn', false);
  const repIdx = checkColExists(mapping.replicateColumn, 'replicateColumn', false);
  const splitIdx = checkColExists(mapping.splitColumn, 'splitColumn', false);

  // Scan explicit split roles BEFORE early return on unit errors so ambiguous-unit CSVs
  // with an explicit `split` column (e.g. "V,R,rep,split") preserve 'manual' split default
  // once the user confirms units (#39 + #6).
  let hasExplicitSplitColumnValues = false;
  if (splitIdx >= 0) {
    for (let idx = 0; idx < grid.rows.length; idx++) {
      const token = (grid.rows[idx][splitIdx] ?? '').toLowerCase().replace(/[\s-]+/g, '_');
      if (
        token === 'validation' ||
        token === 'val' ||
        token === 'test' ||
        token === 'held_out' ||
        token === 'holdout' ||
        token === 'calibration' ||
        token === 'cal' ||
        token === 'train'
      ) {
        hasExplicitSplitColumnValues = true;
        break;
      }
    }
  }

  if (issues.some((i) => i.severity === 'error')) {
    return {
      metadata,
      headers: grid.headers,
      delimiterUsed: grid.delimiter,
      rawRows,
      canonicalPoints: [],
      replicateGroups: [],
      issues,
      accepted: false,
      contentHash,
      hasExplicitSplitRoles: hasExplicitSplitColumnValues,
      excludedRowCount: 0,
      mappingSnapshot,
    };
  }

  const areaBasisM2 =
    metadata.areaBasis === 'cathode_projected' ? metadata.cathodeAreaM2 : metadata.anodeAreaM2;

  const canonicalPoints: CanonicalObservationPoint[] = [];
  const seenDuplicateKeyToVoltage = new Map<string, { rowIndex: number; voltageV: number }>();
  let anyPolarityFlipped = false;
  let excludedRowCount = 0;

  for (let idx = 0; idx < grid.rows.length; idx++) {
    const cells = grid.rows[idx];
    const rowIndex = idx + 1;
    let rowHasError = false;

    const conditionId =
      condIdIdx >= 0 && cells[condIdIdx].length > 0 ? cells[condIdIdx] : 'default';
    const replicateId =
      repIdx >= 0 && cells[repIdx].length > 0 ? cells[repIdx] : undefined;

    let splitRole: SplitRole = 'calibration';
    if (splitIdx >= 0 && cells[splitIdx].length > 0) {
      const sNorm = cells[splitIdx].toLowerCase().replace(/[\s-]+/g, '_');
      if (
        sNorm === 'validation' ||
        sNorm === 'val' ||
        sNorm === 'test' ||
        sNorm === 'held_out' ||
        sNorm === 'holdout'
      ) {
        splitRole = 'validation';
        hasExplicitSplitColumnValues = true;
      } else if (sNorm === 'excluded' || sNorm === 'exclude' || sNorm === 'ignore') {
        splitRole = 'excluded';
      } else if (sNorm === 'calibration' || sNorm === 'cal' || sNorm === 'train') {
        splitRole = 'calibration';
        hasExplicitSplitColumnValues = true;
      } else {
        issues.push({
          severity: 'error',
          code: 'INVALID_SPLIT_ROLE',
          rowIndex,
          column: mapping.splitColumn,
          message: `Row ${rowIndex}: unrecognized split role "${cells[splitIdx]}". Use calibration/train, validation/held_out, or excluded.`,
        });
        rowHasError = true;
      }
    }

    // Explicitly excluded rows remain preserved verbatim in `rawRows`, are counted in
    // `excludedRowCount`, and are excluded BEFORE analytic validation, duplicate checks,
    // replicate statistics, and fitting so flagged bad/duplicate lab rows cannot poison valid data (#39).
    if (splitRole === 'excluded') {
      excludedRowCount += 1;
      continue;
    }

    // Parse voltage
    const rawV = vIdx >= 0 ? parseNumericToken(cells[vIdx]) : Number.NaN;
    if (!Number.isFinite(rawV)) {
      issues.push({
        severity: 'error',
        code: 'NAN_OR_NON_FINITE',
        rowIndex,
        column: mapping.voltageColumn,
        message: `Row ${rowIndex}: non-finite voltage "${vIdx >= 0 ? cells[vIdx] : ''}".`,
      });
      rowHasError = true;
    }
    let cellVoltageV = convertVoltageToV(rawV, mapping.voltageUnit ?? 'V');

    // Parse resistance (Infinity allowed for OCV)
    let externalResistanceOhm: number | undefined;
    if (rIdx >= 0) {
      const rParsed = parseResistanceToken(cells[rIdx], mapping.resistanceUnit ?? 'ohm');
      if (Number.isNaN(rParsed)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.resistanceColumn,
          message: `Row ${rowIndex}: invalid external resistance "${cells[rIdx]}".`,
        });
        rowHasError = true;
      } else if (rParsed <= 0) {
        issues.push({
          severity: 'error',
          code: 'NEGATIVE_RESISTANCE_OR_TIME',
          rowIndex,
          column: mapping.resistanceColumn,
          message: `Row ${rowIndex}: external resistance must be > 0 or OCV/Infinity (got ${cells[rIdx]}).`,
        });
        rowHasError = true;
      } else {
        externalResistanceOhm = rParsed;
      }
    }

    // Parse current if mapped
    let currentA: number | undefined;
    if (iIdx >= 0) {
      const rawI = parseNumericToken(cells[iIdx]);
      if (!Number.isFinite(rawI)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.currentColumn,
          message: `Row ${rowIndex}: non-finite current "${cells[iIdx]}".`,
        });
        rowHasError = true;
      } else {
        currentA = convertCurrentToA(
          rawI,
          mapping.currentUnit ?? 'A',
          areaBasisM2,
          metadata.volumeM3
        );
      }
    }

    // Parse imported power if mapped
    let importedPowerW: number | undefined;
    if (pIdx >= 0) {
      const rawP = parseNumericToken(cells[pIdx]);
      if (!Number.isFinite(rawP)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.powerColumn,
          message: `Row ${rowIndex}: non-finite power "${cells[pIdx]}".`,
        });
        rowHasError = true;
      } else {
        importedPowerW = convertPowerToW(
          rawP,
          mapping.powerUnit ?? 'W',
          areaBasisM2,
          metadata.volumeM3
        );
      }
    }

    // Parse time if mapped
    let timeS: number | undefined;
    if (tIdx >= 0) {
      const rawT = parseNumericToken(cells[tIdx]);
      if (!Number.isFinite(rawT)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.timeColumn,
          message: `Row ${rowIndex}: non-finite time "${cells[tIdx]}".`,
        });
        rowHasError = true;
      } else if (rawT < 0) {
        issues.push({
          severity: 'error',
          code: 'NEGATIVE_RESISTANCE_OR_TIME',
          rowIndex,
          column: mapping.timeColumn,
          message: `Row ${rowIndex}: time must be >= 0 (got ${cells[tIdx]}).`,
        });
        rowHasError = true;
      } else {
        timeS = convertTimeToS(rawT, mapping.timeUnit ?? 's');
      }
    }

    // Polarity handling: reject negative cell V or I unless explicit flipPolarity opted in
    let polarityFlipped = false;
    if (!rowHasError) {
      const negV = cellVoltageV < 0;
      const negI = currentA !== undefined && currentA < 0;
      if (negV || negI) {
        if (mapping.flipPolarity) {
          cellVoltageV = -cellVoltageV;
          if (currentA !== undefined) currentA = -currentA;
          if (importedPowerW !== undefined && importedPowerW < 0) importedPowerW = -importedPowerW;
          polarityFlipped = true;
          anyPolarityFlipped = true;
          if (cellVoltageV < 0 || (currentA !== undefined && currentA < 0)) {
            issues.push({
              severity: 'error',
              code: 'NEGATIVE_VOLTAGE_OR_CURRENT',
              rowIndex,
              message: `Row ${rowIndex}: opposite signs between V and I remain negative even after polarity flip.`,
            });
            rowHasError = true;
          }
        } else {
          issues.push({
            severity: 'error',
            code: 'NEGATIVE_VOLTAGE_OR_CURRENT',
            rowIndex,
            message: `Row ${rowIndex}: negative cell voltage or current detected. Enable explicit polarity flip only if voltmeter leads were reversed.`,
          });
          rowHasError = true;
        }
      }
    }

    // Derive missing current or resistance consistently when finite
    let ohmsLawMismatchRel: number | undefined;
    if (!rowHasError) {
      if (currentA === undefined) {
        if (externalResistanceOhm !== undefined) {
          currentA = Number.isFinite(externalResistanceOhm)
            ? cellVoltageV / externalResistanceOhm
            : 0;
        } else {
          currentA = 0;
        }
      } else if (externalResistanceOhm !== undefined) {
        if (!Number.isFinite(externalResistanceOhm)) {
          if (Math.abs(currentA) > 1e-6) {
            ohmsLawMismatchRel = 1;
            issues.push({
              severity: 'error',
              code: 'OHMS_LAW_MISMATCH',
              rowIndex,
              message: `Row ${rowIndex}: OCV row reports non-zero current (${(currentA * 1e3).toFixed(3)} mA).`,
            });
            rowHasError = true;
          } else {
            ohmsLawMismatchRel = 0;
          }
        } else {
          const expectedI = cellVoltageV / externalResistanceOhm;
          ohmsLawMismatchRel = Math.abs(currentA - expectedI) / Math.max(expectedI, 1e-9);
          if (ohmsLawMismatchRel > 0.25) {
            issues.push({
              severity: 'error',
              code: 'OHMS_LAW_MISMATCH',
              rowIndex,
              message: `Row ${rowIndex}: Ohm's law mismatch ${(ohmsLawMismatchRel * 100).toFixed(1)}% (>25%): I=${(currentA * 1e3).toFixed(3)} mA vs V/R=${(expectedI * 1e3).toFixed(3)} mA.`,
            });
            rowHasError = true;
          } else if (ohmsLawMismatchRel > 0.03) {
            issues.push({
              severity: 'warning',
              code: 'OHMS_LAW_MISMATCH',
              rowIndex,
              message: `Row ${rowIndex}: Ohm's law discrepancy ${(ohmsLawMismatchRel * 100).toFixed(1)}% (>3% resistor/contact tolerance).`,
            });
          }
        }
      } else if (currentA > 1e-12 && cellVoltageV >= 0) {
        externalResistanceOhm = cellVoltageV / currentA;
      } else if (currentA === 0 && cellVoltageV > 0) {
        externalResistanceOhm = Number.POSITIVE_INFINITY;
      }
    }

    // Consistent power & P = V * I audit
    const consistentPowerW =
      !rowHasError && currentA !== undefined
        ? externalResistanceOhm !== undefined && !Number.isFinite(externalResistanceOhm)
          ? 0
          : cellVoltageV * currentA
        : 0;

    let powerMismatchRel: number | undefined;
    if (!rowHasError && importedPowerW !== undefined) {
      if (consistentPowerW <= 1e-12 && Math.abs(importedPowerW) <= 1e-9) {
        powerMismatchRel = 0;
      } else {
        powerMismatchRel =
          Math.abs(importedPowerW - consistentPowerW) / Math.max(consistentPowerW, 1e-9);
      }
      if (powerMismatchRel > 0.25) {
        issues.push({
          severity: 'error',
          code: 'POWER_VI_MISMATCH',
          rowIndex,
          column: mapping.powerColumn,
          message: `Row ${rowIndex}: P != V*I mismatch ${(powerMismatchRel * 100).toFixed(1)}% (>25% — check unit or area basis).`,
        });
        rowHasError = true;
      } else if (powerMismatchRel > 0.02) {
        issues.push({
          severity: 'warning',
          code: 'POWER_VI_MISMATCH',
          rowIndex,
          column: mapping.powerColumn,
          message: `Row ${rowIndex}: imported power differs from V*I by ${(powerMismatchRel * 100).toFixed(1)}% (>2%); consistent V*I is used.`,
        });
      }
    }

    // Optional covariates
    let temperatureK = metadata.temperatureK;
    if (tempIdx >= 0 && cells[tempIdx].length > 0) {
      const rawTemp = parseNumericToken(cells[tempIdx]);
      if (!Number.isFinite(rawTemp)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.temperatureColumn,
          message: `Row ${rowIndex}: non-finite temperature "${cells[tempIdx]}".`,
        });
        rowHasError = true;
      } else {
        temperatureK = (mapping.temperatureUnit ?? 'C') === 'K' ? rawTemp : rawTemp + 273.15;
        if (temperatureK < 273.15 || temperatureK > 343.15) {
          issues.push({
            severity: 'error',
            code: 'NAN_OR_NON_FINITE',
            rowIndex,
            column: mapping.temperatureColumn,
            message: `Row ${rowIndex}: temperature ${temperatureK.toFixed(2)} K outside physical domain [273.15, 343.15] K.`,
          });
          rowHasError = true;
        }
      }
    }

    const effectiveTempK = temperatureK ?? PHYSICAL_CONSTANTS.STANDARD_TEMP_K;

    // Half-cell potentials converted to V vs SHE
    let anodePotentialVsSheV: number | undefined;
    if (anPotIdx >= 0 && cells[anPotIdx].length > 0) {
      const rawAn = parseNumericToken(cells[anPotIdx]);
      if (!Number.isFinite(rawAn)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.anodePotentialColumn,
          message: `Row ${rowIndex}: non-finite anode potential "${cells[anPotIdx]}".`,
        });
        rowHasError = true;
      } else {
        const anV = convertVoltageToV(rawAn, mapping.halfCellVoltageUnit ?? 'V');
        anodePotentialVsSheV = convertReferenceToSheV(
          anV,
          metadata.referenceElectrode,
          effectiveTempK
        );
      }
    }

    let cathodePotentialVsSheV: number | undefined;
    if (catPotIdx >= 0 && cells[catPotIdx].length > 0) {
      const rawCat = parseNumericToken(cells[catPotIdx]);
      if (!Number.isFinite(rawCat)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.cathodePotentialColumn,
          message: `Row ${rowIndex}: non-finite cathode potential "${cells[catPotIdx]}".`,
        });
        rowHasError = true;
      } else {
        const catV = convertVoltageToV(rawCat, mapping.halfCellVoltageUnit ?? 'V');
        cathodePotentialVsSheV = convertReferenceToSheV(
          catV,
          metadata.referenceElectrode,
          effectiveTempK
        );
      }
    }

    let codKgPm3: number | undefined;
    if (codIdx >= 0 && cells[codIdx].length > 0) {
      const rawCod = parseNumericToken(cells[codIdx]);
      if (!Number.isFinite(rawCod) || rawCod < 0) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.codColumn,
          message: `Row ${rowIndex}: COD must be finite and >= 0 (got "${cells[codIdx]}").`,
        });
        rowHasError = true;
      } else {
        codKgPm3 = convertCodToKgPerM3(rawCod, mapping.codUnit ?? 'mg/L');
      }
    }

    let ph = metadata.ph;
    if (phIdx >= 0 && cells[phIdx].length > 0) {
      const rawPh = parseNumericToken(cells[phIdx]);
      if (!Number.isFinite(rawPh) || rawPh < 0 || rawPh > 14) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.phColumn,
          message: `Row ${rowIndex}: invalid pH "${cells[phIdx]}".`,
        });
        rowHasError = true;
      } else {
        ph = rawPh;
      }
    }

    let conductivitySpm = metadata.conductivitySpm;
    if (condIdx >= 0 && cells[condIdx].length > 0) {
      const rawCond = parseNumericToken(cells[condIdx]);
      if (!Number.isFinite(rawCond) || rawCond <= 0) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.conductivityColumn,
          message: `Row ${rowIndex}: conductivity must be > 0 (got "${cells[condIdx]}").`,
        });
        rowHasError = true;
      } else {
        conductivitySpm = convertConductivityToSpm(rawCond, mapping.conductivityUnit ?? 'S/m');
      }
    }

    let electrodeSpacingM = metadata.electrodeSpacingM;
    if (spacingIdx >= 0 && cells[spacingIdx].length > 0) {
      const rawSp = parseNumericToken(cells[spacingIdx]);
      if (!Number.isFinite(rawSp) || rawSp <= 0) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.spacingColumn,
          message: `Row ${rowIndex}: spacing must be > 0 (got "${cells[spacingIdx]}").`,
        });
        rowHasError = true;
      } else {
        electrodeSpacingM = convertLengthToM(rawSp, mapping.spacingUnit ?? 'cm');
      }
    }

    let coulombicEfficiencyFrac: number | undefined;
    if (ceIdx >= 0 && cells[ceIdx].length > 0) {
      const rawCe = parseNumericToken(cells[ceIdx]);
      if (!Number.isFinite(rawCe)) {
        issues.push({
          severity: 'error',
          code: 'NAN_OR_NON_FINITE',
          rowIndex,
          column: mapping.ceColumn,
          message: `Row ${rowIndex}: non-finite CE "${cells[ceIdx]}".`,
        });
        rowHasError = true;
      } else {
        const frac = (mapping.ceUnit ?? 'fraction') === 'percent' ? rawCe / 100 : rawCe;
        if (frac < 0 || frac > 1.05) {
          issues.push({
            severity: 'error',
            code: 'NAN_OR_NON_FINITE',
            rowIndex,
            column: mapping.ceColumn,
            message: `Row ${rowIndex}: Coulombic efficiency ${(frac * 100).toFixed(1)}% outside physical range [0, 105]%.`,
          });
          rowHasError = true;
        } else {
          coulombicEfficiencyFrac = frac;
        }
      }
    }

    // Conflicting duplicate row check
    if (!rowHasError) {
      const isReplicateAllowed =
        replicateId !== undefined || Boolean(mapping.treatRepeatedLoadsAsReplicates);
      const dupKey = isReplicateAllowed
        ? `${conditionId}|rep=${replicateId ?? `auto_${rowIndex}`}|R=${resistanceKey(externalResistanceOhm)}|t=${timeKey(timeS)}`
        : `${conditionId}|norep|R=${resistanceKey(externalResistanceOhm)}|t=${timeKey(timeS)}`;

      const prev = seenDuplicateKeyToVoltage.get(dupKey);
      if (prev) {
        issues.push({
          severity: 'error',
          code: 'CONFLICTING_DUPLICATE_ROW',
          rowIndex,
          message:
            replicateId !== undefined
              ? `Row ${rowIndex} duplicates replicateId "${replicateId}" from row ${prev.rowIndex} at identical condition/load/time (distinct replicates must carry unique replicateIds).`
              : `Row ${rowIndex} conflicts with row ${prev.rowIndex} at identical condition/load/time without distinct replicateId.`,
        });
        rowHasError = true;
      } else {
        seenDuplicateKeyToVoltage.set(dupKey, { rowIndex, voltageV: cellVoltageV });
      }
    }

    if (!rowHasError && currentA !== undefined) {
      canonicalPoints.push({
        rowIndex,
        conditionId,
        ...(replicateId !== undefined ? { replicateId } : {}),
        splitRole,
        ...(externalResistanceOhm !== undefined ? { externalResistanceOhm } : {}),
        ...(timeS !== undefined ? { timeS } : {}),
        cellVoltageV,
        currentA,
        currentDensityApm2: currentA / areaBasisM2,
        anodeCurrentDensityApm2: currentA / metadata.anodeAreaM2,
        cathodeCurrentDensityApm2: currentA / metadata.cathodeAreaM2,
        ...(importedPowerW !== undefined ? { importedPowerW } : {}),
        consistentPowerW,
        consistentPowerDensityWpm2: consistentPowerW / areaBasisM2,
        anodePowerDensityWpm2: consistentPowerW / metadata.anodeAreaM2,
        cathodePowerDensityWpm2: consistentPowerW / metadata.cathodeAreaM2,
        consistentPowerDensityWpm3: consistentPowerW / metadata.volumeM3,
        ...(anodePotentialVsSheV !== undefined ? { anodePotentialVsSheV } : {}),
        ...(cathodePotentialVsSheV !== undefined ? { cathodePotentialVsSheV } : {}),
        ...(codKgPm3 !== undefined ? { codKgPm3 } : {}),
        ...(ph !== undefined ? { ph } : {}),
        ...(temperatureK !== undefined ? { temperatureK } : {}),
        ...(conductivitySpm !== undefined ? { conductivitySpm } : {}),
        ...(electrodeSpacingM !== undefined ? { electrodeSpacingM } : {}),
        ...(coulombicEfficiencyFrac !== undefined ? { coulombicEfficiencyFrac } : {}),
        ...(powerMismatchRel !== undefined ? { powerMismatchRel } : {}),
        ...(ohmsLawMismatchRel !== undefined ? { ohmsLawMismatchRel } : {}),
        ...(polarityFlipped ? { polarityFlipped: true } : {}),
      });
    }
  }

  if (anyPolarityFlipped) {
    issues.push({
      severity: 'warning',
      code: 'POLARITY_FLIPPED',
      message: 'Sign convention inverted via explicit polarity-flip toggle (reversed voltmeter leads).',
    });
  }

  // Polarization-specific scientific advisory warnings
  if (metadata.kind === 'polarization' && canonicalPoints.length > 0) {
    if (!metadata.stabilizationProtocol || metadata.sweepDirection === 'low_to_high_R') {
      issues.push({
        severity: 'warning',
        code: 'SWEEP_HYSTERESIS_RISK',
        message:
          'Stabilization protocol unspecified or low-to-high resistance sweep: capacitive power overshoot (Watson & Logan 2011) may bias polarization peaks.',
      });
    }
  }

  const rawGroups = aggregateReplicates(canonicalPoints, issues);
  const splitGroups = assignCalibrationValidationSplit(
    rawGroups,
    hasExplicitSplitColumnValues ? 'manual' : defaultSplitStrategy
  );

  if (
    excludedRowCount > 0 &&
    canonicalPoints.length === 0 &&
    !issues.some((i) => i.severity === 'error')
  ) {
    issues.push({
      severity: 'error',
      code: 'MALFORMED_CSV',
      message: 'All observation rows were marked excluded; at least one active calibration/validation row is required.',
    });
  }

  if (metadata.kind === 'polarization' && splitGroups.length > 0) {
    const finiteLoads = splitGroups
      .filter((g) => g.splitRole !== 'excluded')
      .map((g) => g.externalResistanceOhm)
      .filter((r): r is number => r !== undefined && Number.isFinite(r) && r > 0);
    if (finiteLoads.length < 5) {
      issues.push({
        severity: 'warning',
        code: 'UNDER_CONSTRAINED_LOAD_RANGE',
        message: `Only ${finiteLoads.length} distinct finite load(s) detected; >= 5 loads across >= 2 decades are recommended for identifiable Tier 1A calibration.`,
      });
    } else {
      const minR = Math.min(...finiteLoads);
      const maxR = Math.max(...finiteLoads);
      if (maxR / Math.max(1e-12, minR) < 10) {
        issues.push({
          severity: 'warning',
          code: 'UNDER_CONSTRAINED_LOAD_RANGE',
          message: `Load resistance ratio max/min = ${(maxR / minR).toFixed(1)}× (< 10×); activation, ohmic, and concentration regimes may be weakly separated.`,
        });
      }
    }
  }

  const accepted =
    !issues.some((i) => i.severity === 'error') &&
    canonicalPoints.length > 0 &&
    splitGroups.length > 0;

  return {
    metadata,
    headers: grid.headers,
    delimiterUsed: grid.delimiter,
    rawRows,
    canonicalPoints,
    replicateGroups: splitGroups,
    issues,
    accepted,
    contentHash,
    hasExplicitSplitRoles: hasExplicitSplitColumnValues,
    excludedRowCount,
    mappingSnapshot,
  };
}
