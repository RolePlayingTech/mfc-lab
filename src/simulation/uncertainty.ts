import {
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  getMembraneMaterial,
  hasGdl,
} from '../data/catalogs/materials.ts';
import { getMicrobe } from '../data/catalogs/microbes.ts';
import type {
  ExperimentParameterOverride,
  ProvenancedQuantity,
  ValueProvenanceStatus,
} from '../data/catalogs/provenance.ts';
import {
  ELECTROCHEMISTRY_PROVENANCE,
  GasLiquidTransport,
  PHYSICAL_CONSTANTS,
} from './constants.ts';
import {
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  evaluateCircuit,
  resolveCanonicalOverridePath,
  resolveElectrodeAreas,
  resolveResearchOverrides,
} from './engine.ts';
import { analyzePolarizationCurve } from './analytics.ts';
import type { SimulationConfig } from './types.ts';

export const UNCERTAINTY_MANDATORY_DISCLOSURE_EN =
  'Propagated literature parameter range — NOT an experimental confidence interval or predictive validation.';

export const UNCERTAINTY_MANDATORY_DISCLOSURE_PL =
  'Propagowany literaturowy zakres parametrów — NIE jest eksperymentalnym przedziałem ufności ani walidacją predykcyjną.';

export type SourcedUncertaintyParamId =
  | 'gdl.porosity'
  | 'gdl.tortuosity'
  | 'gdl.thicknessM'
  | 'gdl.waterSaturation'
  | 'gdl.catalystLiquidFilmM'
  | 'gdl.contactAsrOhmM2'
  | 'membrane.areaSpecificResistanceOhmM2'
  | 'electrolyte.conductivityEaJPerMol'
  | 'anode.porosity'
  | 'anode.volumetricSurfaceAreaM2PerM3'
  | 'microbe.activityMultiplier';

export interface SourcedUncertaintyParameter {
  readonly id: SourcedUncertaintyParamId;
  readonly label: string;
  readonly unit: string;
  readonly nominal: number;
  readonly range: readonly [number, number];
  readonly status: ValueProvenanceStatus;
  readonly source: string;
  readonly basis: string;
}

export type UncertaintyExclusionReason =
  | 'no_catalog_range_reported'
  | 'unknown_value'
  | 'inactive_at_current_fidelity'
  | 'inactive_for_topology'
  | 'inactive_at_25C_reference'
  | 'degenerate_zero_width_range';

export interface ExcludedUncertaintyParameter {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly status: ValueProvenanceStatus;
  readonly reason: UncertaintyExclusionReason;
  readonly source: string;
}

export interface UncertaintyParameterAudit {
  readonly sampled: readonly SourcedUncertaintyParameter[];
  readonly excluded: readonly ExcludedUncertaintyParameter[];
}

export interface QuantileEnvelope {
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly min: number;
  readonly max: number;
  readonly baseline: number;
}

export interface PolarizationRibbonPoint {
  readonly externalResistanceOhm: number;
  readonly currentDensityP10Apm2: number;
  readonly currentDensityP50Apm2: number;
  readonly currentDensityP90Apm2: number;
  readonly voltageP10V: number;
  readonly voltageP50V: number;
  readonly voltageP90V: number;
  readonly powerDensityP10MWPerM2: number;
  readonly powerDensityP50MWPerM2: number;
  readonly powerDensityP90MWPerM2: number;
  readonly baselineCurrentDensityApm2: number;
  readonly baselineVoltageV: number;
  readonly baselinePowerDensityMWPerM2: number;
}

export interface SpearmanSensitivityEntry {
  readonly parameterId: SourcedUncertaintyParamId;
  readonly label: string;
  readonly unit: string;
  readonly range: readonly [number, number];
  readonly status: ValueProvenanceStatus;
  readonly source: string;
  /** Spearman rank correlation ρ_S with fixed-load power density P/A_a in [-1, 1] */
  readonly rhoPower: number;
  /** Spearman rank correlation ρ_S with cell voltage V in [-1, 1] */
  readonly rhoVoltage: number;
  /** Spearman rank correlation ρ_S with instantaneous CE in [-1, 1] */
  readonly rhoCe: number;
  readonly absRhoPower: number;
}

export interface UncertaintyAnalysisRequest {
  readonly baseConfig: SimulationConfig;
  /** Number of LHS samples clamped strictly to [32, 160] */
  readonly sampleCount: number;
  /** Deterministic PRNG seed (Mulberry32) */
  readonly seed: number;
  /** Whether to compute p10-p50-p90 polarization ribbon across load grid (default true) */
  readonly includePolarizationRibbon?: boolean;
}

export interface UncertaintyAnalysisResult {
  readonly ok: boolean;
  readonly unavailableReason?: 'l0_no_catalog_parameters' | 'no_sourced_ranges_available';
  readonly disclosureEn: string;
  readonly disclosurePl: string;
  readonly seed: number;
  readonly sampleCount: number;
  readonly completedSamples: number;
  readonly fidelity: SimulationConfig['fidelity'];
  readonly topology: SimulationConfig['topology'];
  readonly sampledParameters: readonly SourcedUncertaintyParameter[];
  readonly excludedParameters: readonly ExcludedUncertaintyParameter[];
  readonly kpis: {
    readonly powerDensityMWPerM2: QuantileEnvelope;
    readonly peakPowerMWPerM2: QuantileEnvelope | null;
    readonly voltageMv: QuantileEnvelope;
    readonly currentDensityApm2: QuantileEnvelope;
    readonly cePercent: QuantileEnvelope;
    readonly ohmicResistanceOhm: QuantileEnvelope;
  };
  readonly polarizationRibbon: readonly PolarizationRibbonPoint[];
  readonly spearmanSensitivity: readonly SpearmanSensitivityEntry[];
  readonly aborted: boolean;
  readonly elapsedMs: number;
}

export interface UncertaintyComputeHooks {
  readonly shouldAbort?: () => boolean;
  readonly onProgress?: (completed: number, total: number) => void;
}

/**
 * Deterministic 32-bit Mulberry32 PRNG returning floats in [0, 1).
 */
export function createMulberry32(seed: number): () => number {
  let state = (Math.floor(seed) | 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an N × D Latin Hypercube sample matrix in [0, 1)^D using deterministic RNG.
 */
export function generateLatinHypercube(
  sampleCount: number,
  dimensions: number,
  rng: () => number
): number[][] {
  const n = Math.max(2, Math.round(sampleCount));
  const d = Math.max(0, Math.round(dimensions));
  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(d).fill(0.5));

  for (let col = 0; col < d; col++) {
    const strata = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      strata[i] = (i + rng()) / n;
    }
    // Fisher-Yates shuffle per dimension
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = strata[i];
      strata[i] = strata[j];
      strata[j] = tmp;
    }
    for (let i = 0; i < n; i++) {
      matrix[i][col] = strata[i];
    }
  }
  return matrix;
}

/**
 * Inverse CDF of Triangular(min, nominal, max) mapped from u ∈ [0, 1).
 * Strictly honors catalog bounds [min, max] while centering probability density around
 * the documented nominal value (mode) when physical valid domains are asymmetric.
 */
export function mapUnitToSourcedSample(
  u: number,
  min: number,
  nominal: number,
  max: number
): number {
  const clampedU = Math.max(0, Math.min(1, u));
  if (!(max > min)) return min;
  const mode = Math.max(min, Math.min(max, Number.isFinite(nominal) ? nominal : 0.5 * (min + max)));
  const span = max - min;
  const fc = (mode - min) / span;
  if (fc <= 1e-12) return max - Math.sqrt((1 - clampedU) * span * span);
  if (fc >= 1 - 1e-12) return min + Math.sqrt(clampedU * span * span);
  return clampedU < fc
    ? min + Math.sqrt(clampedU * span * (mode - min))
    : max - Math.sqrt((1 - clampedU) * span * (max - mode));
}

/**
 * Computes linear-interpolated quantile p ∈ [0, 1] from a numeric array.
 */
export function computeQuantile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const clampedP = Math.max(0, Math.min(1, p));
  const idx = clampedP * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function summarizeQuantiles(values: readonly number[], baseline: number): QuantileEnvelope {
  if (values.length === 0) {
    return { p10: baseline, p50: baseline, p90: baseline, min: baseline, max: baseline, baseline };
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {
    p10: computeQuantile(values, 0.1),
    p50: computeQuantile(values, 0.5),
    p90: computeQuantile(values, 0.9),
    min,
    max,
    baseline,
  };
}

function computeAverageRanks(values: readonly number[]): number[] {
  const n = values.length;
  const indexed = values.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && Math.abs(indexed[j + 1].v - indexed[i].v) <= 1e-14) {
      j += 1;
    }
    const avgRank = 0.5 * (i + j) + 1;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].idx] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

/**
 * Exact tie-adjusted Spearman rank correlation ρ_S ∈ [-1, 1] between x and y.
 */
export function computeSpearmanRankCorrelation(x: readonly number[], y: readonly number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 3) return 0;
  const rx = computeAverageRanks(x.slice(0, n));
  const ry = computeAverageRanks(y.slice(0, n));
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    meanX += rx[i];
    meanY += ry[i];
  }
  meanX /= n;
  meanY /= n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = rx[i] - meanX;
    const dy = ry[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom <= 1e-15) return 0;
  return Math.max(-1, Math.min(1, cov / denom));
}

function clampRangeToSpec(
  range: readonly [number, number],
  path: CathodeResearchOverridePath
): readonly [number, number] | null {
  const [specLo, specHi] = CATHODE_RESEARCH_OVERRIDE_SPECS[path].validRange;
  const lo = Math.max(specLo, range[0]);
  const hi = Math.min(specHi, range[1]);
  return hi > lo + 1e-12 ? [lo, hi] : null;
}

/**
 * Audits active catalog records for `config` and extracts ONLY parameters with explicit
 * sourced `ProvenancedQuantity.range` bounds (or `ELECTROCHEMISTRY_PROVENANCE` ranges).
 * Any parameter lacking a sourced range or inactive at the current fidelity/topology is
 * transparently listed under `excluded` — NEVER fabricated with arbitrary ±10% guesses.
 */
export function extractSourcedUncertaintyParameters(
  config: SimulationConfig
): UncertaintyParameterAudit {
  const sampled: SourcedUncertaintyParameter[] = [];
  const excluded: ExcludedUncertaintyParameter[] = [];

  if (config.fidelity === 'L0') {
    return { sampled, excluded };
  }

  const anode = getAnodeMaterial(config.anodeMaterialId);
  const cathode = getCathodeMaterial(config.cathodeMaterialId);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  const microbe = getMicrobe(config.microbeId);
  const isAirCathode = config.topology === 'air-cathode-mfc' && gdl.architecture !== 'submerged-aqueous';
  const isL2 = config.fidelity === 'L2';

  // 1. GDL porous transport parameters (Air-Cathode only)
  const checkGdlQty = (
    id: 'gdl.porosity' | 'gdl.tortuosity' | 'gdl.thicknessM' | 'gdl.waterSaturation',
    label: string,
    qty: ProvenancedQuantity
  ) => {
    if (!isAirCathode) {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'inactive_for_topology',
        source: qty.source,
      });
      return;
    }
    if (qty.value === null || qty.status === 'unknown') {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'unknown_value',
        source: qty.source,
      });
      return;
    }
    if (!qty.range) {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'no_catalog_range_reported',
        source: qty.source,
      });
      return;
    }
    // Note: Keep water saturation bounded to non-catastrophic catalog range within override spec
    const clamped = clampRangeToSpec(qty.range, id);
    if (!clamped) {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'degenerate_zero_width_range',
        source: qty.source,
      });
      return;
    }
    sampled.push({
      id,
      label,
      unit: qty.unit,
      nominal: qty.value,
      range: clamped,
      status: qty.status,
      source: qty.source,
      basis: qty.basis,
    });
  };

  checkGdlQty('gdl.porosity', 'GDL Porosity ε_GDL', gdl.porosity);
  checkGdlQty('gdl.tortuosity', 'GDL Tortuosity τ_GDL', gdl.tortuosity);
  checkGdlQty('gdl.thicknessM', 'GDL Thickness L_GDL', gdl.thicknessM);
  checkGdlQty('gdl.waterSaturation', 'GDL Water Saturation s_w', gdl.defaultWaterSaturation);

  // 2. Catalyst / aqueous boundary liquid film thickness δ_cl,liq (Air-Cathode & H-Cell)
  if (gdl.catalystLiquidFilmM.value !== null && gdl.catalystLiquidFilmM.range) {
    const [lo, hi] = gdl.catalystLiquidFilmM.range;
    if (hi > lo + 1e-12) {
      sampled.push({
        id: 'gdl.catalystLiquidFilmM',
        label: isAirCathode
          ? 'Catalyst Liquid Film δ_cl,liq'
          : 'Submerged Cathode Boundary Layer δ_bl',
        unit: gdl.catalystLiquidFilmM.unit,
        nominal: gdl.catalystLiquidFilmM.value,
        range: [lo, hi],
        status: gdl.catalystLiquidFilmM.status,
        source: gdl.catalystLiquidFilmM.source,
        basis: gdl.catalystLiquidFilmM.basis,
      });
    }
  } else {
    excluded.push({
      id: 'gdl.catalystLiquidFilmM',
      label: 'Catalyst Liquid Film δ_cl,liq',
      unit: gdl.catalystLiquidFilmM.unit,
      status: gdl.catalystLiquidFilmM.status,
      reason: gdl.catalystLiquidFilmM.value === null ? 'unknown_value' : 'no_catalog_range_reported',
      source: gdl.catalystLiquidFilmM.source,
    });
  }

  // 3. GDL / cathode contact ASR (when deriveInternalResistance is true)
  if (config.deriveInternalResistance && gdl.contactAsrOhmM2.value !== null && gdl.contactAsrOhmM2.range) {
    const [lo, hi] = gdl.contactAsrOhmM2.range;
    if (hi > lo + 1e-12) {
      sampled.push({
        id: 'gdl.contactAsrOhmM2',
        label: 'Cathode Backing / Collector Contact ASR',
        unit: gdl.contactAsrOhmM2.unit,
        nominal: gdl.contactAsrOhmM2.value,
        range: [lo, hi],
        status: gdl.contactAsrOhmM2.status,
        source: gdl.contactAsrOhmM2.source,
        basis: gdl.contactAsrOhmM2.basis,
      });
    }
  }

  // 4. Membrane ionic ASR (when membrane !== membraneless and deriveInternalResistance)
  if (membrane.id !== 'membraneless' && config.deriveInternalResistance) {
    if (membrane.areaSpecificResistanceOhmM2.value !== null && membrane.areaSpecificResistanceOhmM2.range) {
      const [lo, hi] = membrane.areaSpecificResistanceOhmM2.range;
      if (hi > lo + 1e-12) {
        sampled.push({
          id: 'membrane.areaSpecificResistanceOhmM2',
          label: `Membrane ASR (${membrane.name})`,
          unit: membrane.areaSpecificResistanceOhmM2.unit,
          nominal: membrane.areaSpecificResistanceOhmM2.value,
          range: [lo, hi],
          status: membrane.areaSpecificResistanceOhmM2.status,
          source: membrane.areaSpecificResistanceOhmM2.source,
          basis: membrane.areaSpecificResistanceOhmM2.basis,
        });
      }
    } else {
      excluded.push({
        id: 'membrane.areaSpecificResistanceOhmM2',
        label: `Membrane ASR (${membrane.name})`,
        unit: membrane.areaSpecificResistanceOhmM2.unit,
        status: membrane.areaSpecificResistanceOhmM2.status,
        reason: 'no_catalog_range_reported',
        source: membrane.areaSpecificResistanceOhmM2.source,
      });
    }
  }

  // 5. Electrolyte Arrhenius activation energy E_a,σ (active when conductivityBasis='reference_25C' & T != 25 °C)
  const eaProv = ELECTROCHEMISTRY_PROVENANCE.conductivityEa;
  if (
    config.deriveInternalResistance &&
    (config.conductivityBasis ?? 'reference_25C') === 'reference_25C' &&
    Math.abs(config.temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K) > 0.05
  ) {
    sampled.push({
      id: 'electrolyte.conductivityEaJPerMol',
      label: 'Electrolyte Conductivity Arrhenius E_a,σ',
      unit: 'J/mol',
      nominal: eaProv.valueJPerMol,
      range: eaProv.rangeJPerMol,
      status: eaProv.status,
      source: eaProv.source,
      basis: 'membrane_ionic',
    });
  } else {
    excluded.push({
      id: 'electrolyte.conductivityEaJPerMol',
      label: 'Electrolyte Conductivity Arrhenius E_a,σ',
      unit: 'J/mol',
      status: eaProv.status,
      reason: 'inactive_at_25C_reference',
      source: eaProv.source,
    });
  }

  // 6. L2 porous anode catalog properties (porosity, volumetric surface area)
  if (anode.porosity.value !== null && anode.porosity.range && anode.porosity.range[1] > anode.porosity.range[0] + 1e-12) {
    if (isL2) {
      const clamped = clampRangeToSpec(anode.porosity.range, 'anode.porosity');
      if (clamped) {
        sampled.push({
          id: 'anode.porosity',
          label: `Anode Porosity ε_a (${anode.name})`,
          unit: anode.porosity.unit,
          nominal: anode.porosity.value,
          range: clamped,
          status: anode.porosity.status,
          source: anode.porosity.source,
          basis: anode.porosity.basis,
        });
      }
    } else {
      excluded.push({
        id: 'anode.porosity',
        label: `Anode Porosity ε_a (${anode.name})`,
        unit: anode.porosity.unit,
        status: anode.porosity.status,
        reason: 'inactive_at_current_fidelity',
        source: anode.porosity.source,
      });
    }
  } else {
    excluded.push({
      id: 'anode.porosity',
      label: `Anode Porosity ε_a (${anode.name})`,
      unit: anode.porosity.unit,
      status: anode.porosity.status,
      reason: anode.porosity.value === null ? 'unknown_value' : 'no_catalog_range_reported',
      source: anode.porosity.source,
    });
  }

  if (
    anode.volumetricSurfaceAreaM2PerM3.value !== null &&
    anode.volumetricSurfaceAreaM2PerM3.range &&
    anode.volumetricSurfaceAreaM2PerM3.range[1] > anode.volumetricSurfaceAreaM2PerM3.range[0] + 1e-12
  ) {
    if (isL2) {
      const clamped = clampRangeToSpec(
        anode.volumetricSurfaceAreaM2PerM3.range,
        'anode.volumetricAreaM2PerM3'
      );
      if (clamped) {
        sampled.push({
          id: 'anode.volumetricSurfaceAreaM2PerM3',
          label: `Anode Volumetric Area a_s (${anode.name})`,
          unit: anode.volumetricSurfaceAreaM2PerM3.unit,
          nominal: anode.volumetricSurfaceAreaM2PerM3.value,
          range: clamped,
          status: anode.volumetricSurfaceAreaM2PerM3.status,
          source: anode.volumetricSurfaceAreaM2PerM3.source,
          basis: anode.volumetricSurfaceAreaM2PerM3.basis,
        });
      }
    } else {
      excluded.push({
        id: 'anode.volumetricSurfaceAreaM2PerM3',
        label: `Anode Volumetric Area a_s (${anode.name})`,
        unit: anode.volumetricSurfaceAreaM2PerM3.unit,
        status: anode.volumetricSurfaceAreaM2PerM3.status,
        reason: 'inactive_at_current_fidelity',
        source: anode.volumetricSurfaceAreaM2PerM3.source,
      });
    }
  } else {
    excluded.push({
      id: 'anode.volumetricSurfaceAreaM2PerM3',
      label: `Anode Volumetric Area a_s (${anode.name})`,
      unit: anode.volumetricSurfaceAreaM2PerM3.unit,
      status: anode.volumetricSurfaceAreaM2PerM3.status,
      reason:
        anode.volumetricSurfaceAreaM2PerM3.value === null
          ? 'unknown_value'
          : 'no_catalog_range_reported',
      source: anode.volumetricSurfaceAreaM2PerM3.source,
    });
  }

  // 7. Microbe electrogenic activity multiplier range (strictly from MICROBE_CATALOG)
  if (
    microbe.activityMultiplier.value !== null &&
    microbe.activityMultiplier.value > 0 &&
    microbe.activityMultiplier.range &&
    microbe.activityMultiplier.range[1] > microbe.activityMultiplier.range[0] + 1e-12
  ) {
    sampled.push({
      id: 'microbe.activityMultiplier',
      label: `Electrogenic Activity Proxy (${microbe.scientificName})`,
      unit: microbe.activityMultiplier.unit,
      nominal: microbe.activityMultiplier.value,
      range: microbe.activityMultiplier.range,
      status: microbe.activityMultiplier.status,
      source: microbe.activityMultiplier.source,
      basis: microbe.activityMultiplier.basis,
    });
  }

  // 8. Explicitly audit un-ranged or unknown key parameters (ZERO fabricated ranges!)
  const auditUnranged = (
    id: string,
    label: string,
    qty: {
      readonly value: number | null;
      readonly unit: string;
      readonly range?: readonly [number, number];
      readonly status: ValueProvenanceStatus;
      readonly source: string;
    }
  ) => {
    if (qty.value === null || qty.status === 'unknown') {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'unknown_value',
        source: qty.source,
      });
    } else if (!qty.range || qty.range[1] <= qty.range[0] + 1e-12) {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'no_catalog_range_reported',
        source: qty.source,
      });
    }
  };

  auditUnranged(
    'anode.exchangeCurrentDensityApm2',
    `Anode Exchange Current i_0,a (${anode.name})`,
    anode.exchangeCurrentDensityApm2
  );
  auditUnranged(
    'anode.effectivePorousConductivitySPerM',
    `Anode Effective Porous Conductivity σ_eff (${anode.name})`,
    anode.effectivePorousConductivitySPerM
  );
  auditUnranged(
    'cathode.exchangeCurrentDensityApm2',
    `Cathode ORR Exchange Current i_0,c (${cathode.name})`,
    cathode.exchangeCurrentDensityApm2
  );
  auditUnranged(
    'cathode.transferCoefficientAlpha',
    `Cathode ORR Transfer Coeff α_c / Tafel (${cathode.name})`,
    cathode.transferCoefficientAlpha
  );
  auditUnranged(
    'gdl.measuredOxygenTransferCoeffMPerS',
    `GDL O₂ Crossover Coeff k_O2 (${gdl.name})`,
    gdl.measuredOxygenTransferCoeffMPerS
  );
  auditUnranged(
    'microbe.maxSpecificGrowthRatePerS',
    `Strain Specific Growth Rate µ_max (${microbe.scientificName})`,
    microbe.maxSpecificGrowthRatePerS
  );

  return { sampled, excluded };
}

function upsertOverrideInList(
  list: ExperimentParameterOverride[],
  path: CathodeResearchOverridePath,
  value: number,
  source: string
): void {
  const spec = CATHODE_RESEARCH_OVERRIDE_SPECS[path];
  const clamped = Math.max(spec.validRange[0], Math.min(spec.validRange[1], value));
  const idx = list.findIndex((ov) => resolveCanonicalOverridePath(ov.parameterPath) === path);
  const entry: ExperimentParameterOverride = {
    parameterPath: path,
    overrideValue: clamped,
    unit: spec.unit,
    validRange: spec.validRange,
    status: 'literature_range',
    source,
  };
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
}

/**
 * Builds a sample-specific SimulationConfig from a single Latin Hypercube draw,
 * keeping all sampled parameters physically self-consistent with `evaluateCircuit`.
 */
export function buildUncertaintySampleConfig(
  baseConfig: SimulationConfig,
  params: readonly SourcedUncertaintyParameter[],
  sampleValues: readonly number[]
): SimulationConfig {
  const cfg = cloneConfig(baseConfig);
  const overrides: ExperimentParameterOverride[] = cfg.researchOverrides
    ? cfg.researchOverrides.map((ov) => ({ ...ov }))
    : [];

  const gdl = hasGdl(cfg.gdlId) ? getGdl(cfg.gdlId) : getDefaultGdlForTopology(cfg.topology);
  const membrane = getMembraneMaterial(cfg.membraneMaterialId);
  const microbe = getMicrobe(cfg.microbeId);
  const resolvedBase = resolveResearchOverrides(cfg.researchOverrides);
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(cfg);
  const isAirCathode = cfg.topology === 'air-cathode-mfc' && gdl.architecture !== 'submerged-aqueous';

  const valMap = new Map<SourcedUncertaintyParamId, number>();
  for (let i = 0; i < params.length; i++) {
    valMap.set(params[i].id, sampleValues[i]);
  }

  // Apply direct GDL overrides
  const sampledPorosity = valMap.get('gdl.porosity');
  const sampledTortuosity = valMap.get('gdl.tortuosity');
  const sampledThickness = valMap.get('gdl.thicknessM');
  const sampledSw = valMap.get('gdl.waterSaturation');
  const sampledDeltaCl = valMap.get('gdl.catalystLiquidFilmM');

  if (sampledPorosity !== undefined) {
    upsertOverrideInList(overrides, 'gdl.porosity', sampledPorosity, 'LHS sourced GDL porosity range');
  }
  if (sampledTortuosity !== undefined) {
    upsertOverrideInList(overrides, 'gdl.tortuosity', sampledTortuosity, 'LHS sourced GDL tortuosity range');
  }
  if (sampledThickness !== undefined) {
    upsertOverrideInList(overrides, 'gdl.thicknessM', sampledThickness, 'LHS sourced GDL thickness range');
  }
  if (sampledSw !== undefined) {
    upsertOverrideInList(overrides, 'gdl.waterSaturation', sampledSw, 'LHS sourced GDL water saturation range');
  }

  // Self-consistent two-film j_lim,O2 propagation when catalyst liquid film δ_cl,liq is sampled
  if (sampledDeltaCl !== undefined && resolvedBase.cathodeLimitingCurrentDensityApm2 === undefined) {
    const tempK = cfg.temperatureK;
    const pO2Pa = GasLiquidTransport.humidAirO2PartialPressurePa(
      tempK,
      cfg.airSideOxygenMoleFraction ?? PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION,
      cfg.airSideRelativeHumidity ?? 0.5
    );
    const cGas = pO2Pa / (PHYSICAL_CONSTANTS.GAS_CONSTANT * tempK);
    const hcc = GasLiquidTransport.henryDimensionlessO2(tempK);
    const cSatLiq = hcc * cGas;
    const dO2Air = GasLiquidTransport.dO2AirM2PerS(tempK);
    const dO2Water = GasLiquidTransport.dO2WaterM2PerS(tempK);

    let kOrr: number;
    if (isAirCathode) {
      const eps = sampledPorosity ?? resolvedBase.gdlPorosity ?? gdl.porosity.value ?? 0.6;
      const tau = sampledTortuosity ?? resolvedBase.gdlTortuosity ?? gdl.tortuosity.value ?? 2.2;
      const thick = sampledThickness ?? resolvedBase.gdlThicknessM ?? gdl.thicknessM.value ?? 4.5e-4;
      const sw = sampledSw ?? resolvedBase.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12;
      const epsOverTau = eps / tau;
      const dEffGas = Math.max(1e-12, dO2Air * epsOverTau * Math.pow(1 - sw, 2.5));
      const rGasLiqEq = hcc / (dEffGas / thick);
      const dEffLiqCl = dO2Water * 0.3;
      const dEffLiqFlood = Math.max(1e-12, dO2Water * epsOverTau);
      const rLiq = sampledDeltaCl / dEffLiqCl + (0.35 * sw * sw * thick) / dEffLiqFlood;
      kOrr = 1 / (rGasLiqEq + rLiq);
    } else {
      kOrr = dO2Water / Math.max(1e-6, sampledDeltaCl);
    }
    const jLimO2 =
      PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY * kOrr * cSatLiq;
    upsertOverrideInList(
      overrides,
      'cathode.limitingCurrentDensityApm2',
      jLimO2,
      'LHS two-film O2 transport with sourced liquid film range'
    );
  }

  // Exact ohmic resistance shift from sourced GDL contact ASR & membrane ASR ranges
  let deltaOhmicOhm = 0;
  const sampledContactAsr = valMap.get('gdl.contactAsrOhmM2');
  if (sampledContactAsr !== undefined && gdl.contactAsrOhmM2.value !== null) {
    deltaOhmicOhm += (sampledContactAsr - gdl.contactAsrOhmM2.value) / Math.max(1e-6, cathodeAreaM2);
  }
  const sampledMemAsr = valMap.get('membrane.areaSpecificResistanceOhmM2');
  if (sampledMemAsr !== undefined && membrane.areaSpecificResistanceOhmM2.value !== null) {
    const geomArea = Math.sqrt(Math.max(1e-9, anodeAreaM2 * cathodeAreaM2));
    const memTempScale = Math.exp(
      (PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL / PHYSICAL_CONSTANTS.GAS_CONSTANT) *
        (1 / cfg.temperatureK - 1 / PHYSICAL_CONSTANTS.STANDARD_TEMP_K)
    );
    deltaOhmicOhm +=
      ((sampledMemAsr - membrane.areaSpecificResistanceOhmM2.value) * memTempScale) / geomArea;
  }
  if (Math.abs(deltaOhmicOhm) > 1e-12) {
    const baseContactR =
      resolvedBase.cathodeContactResistanceOhm ?? (cfg.topology === 'dual-chamber-hcell' ? 12 : 8);
    upsertOverrideInList(
      overrides,
      'cathode.contactResistanceOhm',
      Math.max(0, baseContactR + deltaOhmicOhm),
      'LHS sourced contact/membrane ASR range'
    );
  }

  // Electrolyte Arrhenius Ea shift (exact mathematical equivalent on sigma_25C at operating T)
  const sampledEa = valMap.get('electrolyte.conductivityEaJPerMol');
  if (sampledEa !== undefined) {
    const dEa = sampledEa - PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL;
    const factor = Math.exp(
      -(dEa / PHYSICAL_CONSTANTS.GAS_CONSTANT) *
        (1 / cfg.temperatureK - 1 / PHYSICAL_CONSTANTS.STANDARD_TEMP_K)
    );
    cfg.electrolyteConductivitySPerM = Math.max(0.05, cfg.electrolyteConductivitySPerM * factor);
  }

  // L2 porous anode sourced overrides
  const sampledAnodePorosity = valMap.get('anode.porosity');
  if (sampledAnodePorosity !== undefined) {
    upsertOverrideInList(
      overrides,
      'anode.porosity',
      sampledAnodePorosity,
      'LHS sourced anode porosity range'
    );
  }
  const sampledVolArea = valMap.get('anode.volumetricSurfaceAreaM2PerM3');
  if (sampledVolArea !== undefined) {
    upsertOverrideInList(
      overrides,
      'anode.volumetricAreaM2PerM3',
      sampledVolArea,
      'LHS sourced anode volumetric area range'
    );
  }

  // Microbe activity multiplier sourced range
  const sampledAct = valMap.get('microbe.activityMultiplier');
  if (sampledAct !== undefined && microbe.activityMultiplier.value !== null && microbe.activityMultiplier.value > 0) {
    cfg.maxUptakeRatePerS =
      cfg.maxUptakeRatePerS * (sampledAct / microbe.activityMultiplier.value);
  }

  if (overrides.length > 0) {
    cfg.researchOverrides = overrides;
  }
  return cfg;
}

const RIBBON_LOAD_GRID_OHM: readonly number[] = [
  Number.POSITIVE_INFINITY,
  10000,
  3000,
  1000,
  500,
  300,
  150,
  80,
  40,
  20,
  10,
  5,
];

/**
 * Runs deterministic seeded Latin Hypercube Sampling strictly across catalog-sourced
 * `ProvenancedQuantity.range` parameters, outputting p10/p50/p90 KPI envelopes,
 * polarization uncertainty ribbon, tie-adjusted Spearman rank-correlation sensitivity,
 * full provenance audit, and mandatory scientific honesty disclosure.
 */
export function runSourcedUncertaintyAnalysis(
  request: UncertaintyAnalysisRequest,
  hooks?: UncertaintyComputeHooks
): UncertaintyAnalysisResult {
  const t0 = Date.now();
  const sampleCount = Math.max(32, Math.min(160, Math.round(request.sampleCount)));
  const seed = Math.round(request.seed);
  const includeRibbon = request.includePolarizationRibbon ?? true;

  const audit = extractSourcedUncertaintyParameters(request.baseConfig);
  const baseState = createDevelopedReferenceState(request.baseConfig);
  const baseOut = evaluateCircuit(baseState, request.baseConfig);
  const basePol = includeRibbon
    ? computePolarizationCurve(baseState, request.baseConfig, request.baseConfig.fidelity === 'L2' ? 12 : 24)
    : [];
  const basePeak =
    includeRibbon && basePol.length > 0
      ? analyzePolarizationCurve(baseState, request.baseConfig, basePol).peakPowerDensityMWpm2
      : null;

  const emptyKpis = {
    powerDensityMWPerM2: summarizeQuantiles([], baseOut.powerDensityWpm2 * 1000),
    peakPowerMWPerM2: basePeak !== null ? summarizeQuantiles([], basePeak) : null,
    voltageMv: summarizeQuantiles([], baseOut.voltageV * 1000),
    currentDensityApm2: summarizeQuantiles([], baseOut.currentDensityApm2),
    cePercent: summarizeQuantiles([], baseOut.instantaneousCe * 100),
    ohmicResistanceOhm: summarizeQuantiles([], baseOut.effectiveInternalResistanceOhm),
  };

  if (request.baseConfig.fidelity === 'L0') {
    return {
      ok: false,
      unavailableReason: 'l0_no_catalog_parameters',
      disclosureEn: UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
      disclosurePl: UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
      seed,
      sampleCount,
      completedSamples: 0,
      fidelity: request.baseConfig.fidelity,
      topology: request.baseConfig.topology,
      sampledParameters: [],
      excludedParameters: audit.excluded,
      kpis: emptyKpis,
      polarizationRibbon: [],
      spearmanSensitivity: [],
      aborted: false,
      elapsedMs: Date.now() - t0,
    };
  }

  if (audit.sampled.length === 0) {
    return {
      ok: false,
      unavailableReason: 'no_sourced_ranges_available',
      disclosureEn: UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
      disclosurePl: UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
      seed,
      sampleCount,
      completedSamples: 0,
      fidelity: request.baseConfig.fidelity,
      topology: request.baseConfig.topology,
      sampledParameters: [],
      excludedParameters: audit.excluded,
      kpis: emptyKpis,
      polarizationRibbon: [],
      spearmanSensitivity: [],
      aborted: false,
      elapsedMs: Date.now() - t0,
    };
  }

  const rng = createMulberry32(seed);
  const lhsUnit = generateLatinHypercube(sampleCount, audit.sampled.length, rng);

  const paramColumns: number[][] = audit.sampled.map(() => []);
  const powerSamples: number[] = [];
  const peakPowerSamples: number[] = [];
  const voltageSamples: number[] = [];
  const currentDensitySamples: number[] = [];
  const ceSamples: number[] = [];
  const ohmicSamples: number[] = [];

  const ribbonJ: number[][] = RIBBON_LOAD_GRID_OHM.map(() => []);
  const ribbonV: number[][] = RIBBON_LOAD_GRID_OHM.map(() => []);
  const ribbonP: number[][] = RIBBON_LOAD_GRID_OHM.map(() => []);

  let aborted = false;

  for (let i = 0; i < sampleCount; i++) {
    if (hooks?.shouldAbort?.()) {
      aborted = true;
      break;
    }

    const drawValues = audit.sampled.map((p, col) => {
      const [lo, hi] = p.range;
      return mapUnitToSourcedSample(lhsUnit[i][col], lo, p.nominal, hi);
    });

    const sampleCfg = buildUncertaintySampleConfig(request.baseConfig, audit.sampled, drawValues);
    const sampleState = createDevelopedReferenceState(sampleCfg);
    const out = evaluateCircuit(sampleState, sampleCfg);

    for (let col = 0; col < audit.sampled.length; col++) {
      paramColumns[col].push(drawValues[col]);
    }
    powerSamples.push(out.powerDensityWpm2 * 1000);
    voltageSamples.push(out.voltageV * 1000);
    currentDensitySamples.push(out.currentDensityApm2);
    ceSamples.push(out.instantaneousCe * 100);
    ohmicSamples.push(out.effectiveInternalResistanceOhm);

    if (includeRibbon) {
      let maxSamplePower = out.powerDensityWpm2 * 1000;
      for (let li = 0; li < RIBBON_LOAD_GRID_OHM.length; li++) {
        const rLoad = RIBBON_LOAD_GRID_OHM[li];
        const loadOut = evaluateCircuit(sampleState, {
          ...sampleCfg,
          externalResistanceOhm: rLoad,
        });
        const pMw = loadOut.powerDensityWpm2 * 1000;
        ribbonJ[li].push(loadOut.currentDensityApm2);
        ribbonV[li].push(loadOut.voltageV);
        ribbonP[li].push(pMw);
        if (pMw > maxSamplePower) maxSamplePower = pMw;
      }
      peakPowerSamples.push(maxSamplePower);
    }

    hooks?.onProgress?.(i + 1, sampleCount);
  }

  const completedSamples = powerSamples.length;
  const polarizationRibbon: PolarizationRibbonPoint[] = [];

  if (includeRibbon && completedSamples >= 2) {
    for (let li = 0; li < RIBBON_LOAD_GRID_OHM.length; li++) {
      const rLoad = RIBBON_LOAD_GRID_OHM[li];
      const baseLoadOut = evaluateCircuit(baseState, {
        ...request.baseConfig,
        externalResistanceOhm: rLoad,
      });
      polarizationRibbon.push({
        externalResistanceOhm: rLoad,
        currentDensityP10Apm2: computeQuantile(ribbonJ[li], 0.1),
        currentDensityP50Apm2: computeQuantile(ribbonJ[li], 0.5),
        currentDensityP90Apm2: computeQuantile(ribbonJ[li], 0.9),
        voltageP10V: computeQuantile(ribbonV[li], 0.1),
        voltageP50V: computeQuantile(ribbonV[li], 0.5),
        voltageP90V: computeQuantile(ribbonV[li], 0.9),
        powerDensityP10MWPerM2: computeQuantile(ribbonP[li], 0.1),
        powerDensityP50MWPerM2: computeQuantile(ribbonP[li], 0.5),
        powerDensityP90MWPerM2: computeQuantile(ribbonP[li], 0.9),
        baselineCurrentDensityApm2: baseLoadOut.currentDensityApm2,
        baselineVoltageV: baseLoadOut.voltageV,
        baselinePowerDensityMWPerM2: baseLoadOut.powerDensityWpm2 * 1000,
      });
    }
    polarizationRibbon.sort((a, b) => a.currentDensityP50Apm2 - b.currentDensityP50Apm2);
  }

  const spearmanSensitivity: SpearmanSensitivityEntry[] = audit.sampled
    .map((param, col) => {
      const rhoPower = computeSpearmanRankCorrelation(paramColumns[col], powerSamples);
      const rhoVoltage = computeSpearmanRankCorrelation(paramColumns[col], voltageSamples);
      const rhoCe = computeSpearmanRankCorrelation(paramColumns[col], ceSamples);
      return {
        parameterId: param.id,
        label: param.label,
        unit: param.unit,
        range: param.range,
        status: param.status,
        source: param.source,
        rhoPower,
        rhoVoltage,
        rhoCe,
        absRhoPower: Math.abs(rhoPower),
      };
    })
    .sort((a, b) => b.absRhoPower - a.absRhoPower);

  return {
    ok: true,
    disclosureEn: UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
    disclosurePl: UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
    seed,
    sampleCount,
    completedSamples,
    fidelity: request.baseConfig.fidelity,
    topology: request.baseConfig.topology,
    sampledParameters: audit.sampled,
    excludedParameters: audit.excluded,
    kpis: {
      powerDensityMWPerM2: summarizeQuantiles(powerSamples, baseOut.powerDensityWpm2 * 1000),
      peakPowerMWPerM2:
        includeRibbon && peakPowerSamples.length > 0 && basePeak !== null
          ? summarizeQuantiles(peakPowerSamples, basePeak)
          : null,
      voltageMv: summarizeQuantiles(voltageSamples, baseOut.voltageV * 1000),
      currentDensityApm2: summarizeQuantiles(currentDensitySamples, baseOut.currentDensityApm2),
      cePercent: summarizeQuantiles(ceSamples, baseOut.instantaneousCe * 100),
      ohmicResistanceOhm: summarizeQuantiles(ohmicSamples, baseOut.effectiveInternalResistanceOhm),
    },
    polarizationRibbon,
    spearmanSensitivity,
    aborted,
    elapsedMs: Date.now() - t0,
  };
}
