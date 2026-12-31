import { mapCustomStatusToCatalogStatus } from '../data/catalogs/customMaterials.ts';
import {
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  getMembraneMaterial,
  hasGdl,
  resolveAnodeMaterial,
} from '../data/catalogs/materials.ts';
import { getMicrobe } from '../data/catalogs/microbes.ts';
import type {
  ExperimentParameterOverride,
  ProvenancedQuantity,
  ValueProvenanceStatus,
} from '../data/catalogs/provenance.ts';
import {
  ELECTROCHEMISTRY_PROVENANCE,
  PHYSICAL_CONSTANTS,
} from './constants.ts';
import {
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  DEFAULT_L2_MESH_NODES,
  evaluateCircuit,
  resolveCanonicalOverridePath,
} from './engine.ts';
import { createL2Workspace, type L2Workspace } from './l2PorousAnode.ts';
import { analyzePolarizationCurve } from './analytics.ts';
import type { SimulationConfig, SimulationState } from './types.ts';

export const UNCERTAINTY_MANDATORY_DISCLOSURE_EN =
  'Propagated literature parameter range — NOT an experimental confidence interval or predictive validation.';

export const UNCERTAINTY_MANDATORY_DISCLOSURE_PL =
  'Propagowany literaturowy zakres parametrów — NIE jest eksperymentalnym przedziałem ufności ani walidacją predykcyjną.';

export type SourcedUncertaintyParamId =
  | 'cathode.transferCoefficientAlpha'
  | 'gdl.porosity'
  | 'gdl.tortuosity'
  | 'gdl.thicknessM'
  | 'gdl.waterSaturation'
  | 'gdl.catalystLiquidFilmM'
  | 'gdl.contactAsrOhmM2'
  | 'membrane.areaSpecificResistanceOhmM2'
  | 'electrolyte.conductivityEaJPerMol'
  | 'anode.porosity'
  | 'anode.tortuosity'
  | 'anode.volumetricSurfaceAreaM2PerM3'
  | 'anode.effectivePorousConductivitySPerM'
  | 'anode.exchangeCurrentDensityApm2'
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

  const resolvedAnode = resolveAnodeMaterial(config);
  const anode = resolvedAnode.record;
  const cathode = getCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile);
  const gdl = hasGdl(config.gdlId) ? getGdl(config.gdlId) : getDefaultGdlForTopology(config.topology);
  const membrane = getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);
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
      basis: 'electrolyte_ionic',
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

  // 6. Anode catalog / custom-profile ranged properties (L2 porous + L1/L2 kinetic i_0,a)
  const auditAnodeRangedQty = (params: {
    id:
      | 'anode.porosity'
      | 'anode.tortuosity'
      | 'anode.volumetricSurfaceAreaM2PerM3'
      | 'anode.effectivePorousConductivitySPerM'
      | 'anode.exchangeCurrentDensityApm2';
    overridePath: CathodeResearchOverridePath;
    label: string;
    activeAtFidelity: boolean;
    qty: {
      readonly value: number | null;
      readonly unit: string;
      readonly range?: readonly [number, number];
      readonly status: ValueProvenanceStatus;
      readonly source: string;
      readonly basis: string;
    };
  }) => {
    const { id, overridePath, label, activeAtFidelity, qty } = params;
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
    if (qty.range[1] <= qty.range[0] + 1e-12) {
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
    if (!activeAtFidelity) {
      excluded.push({
        id,
        label,
        unit: qty.unit,
        status: qty.status,
        reason: 'inactive_at_current_fidelity',
        source: qty.source,
      });
      return;
    }
    const clamped = clampRangeToSpec(qty.range, overridePath);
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

  auditAnodeRangedQty({
    id: 'anode.porosity',
    overridePath: 'anode.porosity',
    label: `Anode Porosity ε_a (${anode.name})`,
    activeAtFidelity: isL2,
    qty: anode.porosity,
  });

  auditAnodeRangedQty({
    id: 'anode.volumetricSurfaceAreaM2PerM3',
    overridePath: 'anode.volumetricAreaM2PerM3',
    label: `Anode Volumetric Area a_s (${anode.name})`,
    activeAtFidelity: isL2,
    qty: anode.volumetricSurfaceAreaM2PerM3,
  });

  auditAnodeRangedQty({
    id: 'anode.effectivePorousConductivitySPerM',
    overridePath: 'anode.effectiveConductivitySPerM',
    label: `Anode Effective Porous Conductivity σ_eff (${anode.name})`,
    activeAtFidelity: isL2,
    qty: anode.effectivePorousConductivitySPerM,
  });

  if (resolvedAnode.isCustom && resolvedAnode.customProfile) {
    const tortRaw = resolvedAnode.customProfile.solverParameters.tortuosity;
    auditAnodeRangedQty({
      id: 'anode.tortuosity',
      overridePath: 'anode.tortuosity',
      label: `Anode Pore Tortuosity τ_a (${anode.name})`,
      activeAtFidelity: isL2,
      qty: {
        value: tortRaw.value,
        unit: tortRaw.unit,
        ...(tortRaw.range ? { range: tortRaw.range } : {}),
        status: mapCustomStatusToCatalogStatus(tortRaw.status),
        source: tortRaw.source || anode.reference,
        basis: tortRaw.basis,
      },
    });
  }

  auditAnodeRangedQty({
    id: 'anode.exchangeCurrentDensityApm2',
    overridePath: 'anode.exchangeCurrentDensityApm2',
    label: `Anode Exchange Current i_0,a (${anode.name})`,
    activeAtFidelity: true,
    qty: anode.exchangeCurrentDensityApm2,
  });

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

  // 7b. Cathode ORR transfer coefficient α_c (neutral-pH Tafel slope uncertainty when catalog-ranged)
  if (
    cathode.transferCoefficientAlpha.value !== null &&
    cathode.transferCoefficientAlpha.range &&
    cathode.transferCoefficientAlpha.range[1] > cathode.transferCoefficientAlpha.range[0] + 1e-12
  ) {
    const clampedAlpha = clampRangeToSpec(
      cathode.transferCoefficientAlpha.range,
      'cathode.transferCoefficientAlpha'
    );
    if (clampedAlpha) {
      sampled.push({
        id: 'cathode.transferCoefficientAlpha',
        label: `Cathode ORR Transfer Coeff α_c / Tafel (${cathode.name})`,
        unit: cathode.transferCoefficientAlpha.unit,
        nominal: cathode.transferCoefficientAlpha.value,
        range: clampedAlpha,
        status: cathode.transferCoefficientAlpha.status,
        source: cathode.transferCoefficientAlpha.source,
        basis: cathode.transferCoefficientAlpha.basis,
      });
    } else {
      excluded.push({
        id: 'cathode.transferCoefficientAlpha',
        label: `Cathode ORR Transfer Coeff α_c / Tafel (${cathode.name})`,
        unit: cathode.transferCoefficientAlpha.unit,
        status: cathode.transferCoefficientAlpha.status,
        reason: 'degenerate_zero_width_range',
        source: cathode.transferCoefficientAlpha.source,
      });
    }
  } else {
    excluded.push({
      id: 'cathode.transferCoefficientAlpha',
      label: `Cathode ORR Transfer Coeff α_c / Tafel (${cathode.name})`,
      unit: cathode.transferCoefficientAlpha.unit,
      status: cathode.transferCoefficientAlpha.status,
      reason:
        cathode.transferCoefficientAlpha.value === null
          ? 'unknown_value'
          : 'no_catalog_range_reported',
      source: cathode.transferCoefficientAlpha.source,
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
        reason: qty.range ? 'degenerate_zero_width_range' : 'no_catalog_range_reported',
        source: qty.source,
      });
    } else {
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
    'cathode.exchangeCurrentDensityApm2',
    `Cathode ORR Exchange Current i_0,c (${cathode.name})`,
    cathode.exchangeCurrentDensityApm2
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

function toOverrideStatus(
  status: ValueProvenanceStatus | undefined
): Exclude<ValueProvenanceStatus, 'unknown'> {
  if (
    status === 'measured' ||
    status === 'literature_range' ||
    status === 'fitted' ||
    status === 'illustrative'
  ) {
    return status;
  }
  return 'illustrative';
}

function upsertOverrideInList(
  list: ExperimentParameterOverride[],
  path: CathodeResearchOverridePath,
  value: number,
  status: Exclude<ValueProvenanceStatus, 'unknown'>,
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
    status,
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
 * keeping all sampled parameters physically self-consistent with `evaluateCircuit`
 * and preserving each parameter's exact catalog/custom provenance status.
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

  const valMap = new Map<SourcedUncertaintyParamId, number>();
  const paramMap = new Map<SourcedUncertaintyParamId, SourcedUncertaintyParameter>();
  for (let i = 0; i < params.length; i++) {
    valMap.set(params[i].id, sampleValues[i]);
    paramMap.set(params[i].id, params[i]);
  }

  const applySampledOverride = (
    paramId: SourcedUncertaintyParamId,
    overridePath: CathodeResearchOverridePath,
    fallbackLabel: string
  ) => {
    const val = valMap.get(paramId);
    if (val === undefined) return;
    const p = paramMap.get(paramId);
    upsertOverrideInList(
      overrides,
      overridePath,
      val,
      toOverrideStatus(p?.status),
      p?.source ? `LHS sample (${p.source})` : fallbackLabel
    );
  };

  // Apply direct single-resolver overrides (zero duplicated O2 transport or ASR math, preserving provenance status)
  applySampledOverride(
    'cathode.transferCoefficientAlpha',
    'cathode.transferCoefficientAlpha',
    'LHS sourced cathode ORR transfer coefficient range'
  );
  applySampledOverride('gdl.porosity', 'gdl.porosity', 'LHS sourced GDL porosity range');
  applySampledOverride('gdl.tortuosity', 'gdl.tortuosity', 'LHS sourced GDL tortuosity range');
  applySampledOverride('gdl.thicknessM', 'gdl.thicknessM', 'LHS sourced GDL thickness range');
  applySampledOverride(
    'gdl.waterSaturation',
    'gdl.waterSaturation',
    'LHS sourced GDL water saturation range'
  );
  applySampledOverride(
    'gdl.catalystLiquidFilmM',
    'gdl.catalystLiquidFilmM',
    'LHS sourced catalyst liquid film range'
  );

  // Direct single-resolver ASR overrides routed through computeOhmicBreakdown & resolveMembraneSeparator
  applySampledOverride(
    'gdl.contactAsrOhmM2',
    'gdl.contactAsrOhmM2',
    'LHS sourced GDL contact ASR range'
  );
  applySampledOverride(
    'membrane.areaSpecificResistanceOhmM2',
    'membrane.areaSpecificResistanceOhmM2',
    'LHS sourced membrane ASR range'
  );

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

  // L2 porous & L1/L2 kinetic anode sourced overrides (built-in and custom anodes)
  applySampledOverride('anode.porosity', 'anode.porosity', 'LHS sourced anode porosity range');
  applySampledOverride(
    'anode.tortuosity',
    'anode.tortuosity',
    'LHS sourced anode tortuosity range'
  );
  applySampledOverride(
    'anode.volumetricSurfaceAreaM2PerM3',
    'anode.volumetricAreaM2PerM3',
    'LHS sourced anode volumetric area range'
  );
  applySampledOverride(
    'anode.effectivePorousConductivitySPerM',
    'anode.effectiveConductivitySPerM',
    'LHS sourced anode effective porous conductivity range'
  );
  applySampledOverride(
    'anode.exchangeCurrentDensityApm2',
    'anode.exchangeCurrentDensityApm2',
    'LHS sourced anode exchange current density range'
  );

  // Microbe activity multiplier routed directly through engine resolver so BOTH i0_anode kinetics AND q_max supply scale self-consistently
  applySampledOverride(
    'microbe.activityMultiplier',
    'microbe.activityMultiplier',
    'LHS sourced microbe electrogenic activity range'
  );

  if (overrides.length > 0) {
    cfg.researchOverrides = overrides;
  }
  return cfg;
}

export const RIBBON_LOAD_GRID_OHM: readonly number[] = [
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

const HIGH_LOAD_EXTENSION_OHM: readonly number[] = [30000, 100000, 300000, 1000000];
const LOW_LOAD_EXTENSION_OHM: readonly number[] = [2.5, 1.0, 0.5, 0.2];

export interface UncertaintySampleAccumulator {
  readonly paramColumns: number[][];
  readonly powerSamples: number[];
  readonly peakPowerSamples: number[];
  readonly voltageSamples: number[];
  readonly currentDensitySamples: number[];
  readonly ceSamples: number[];
  readonly ohmicSamples: number[];
  readonly ribbonJ: number[][];
  readonly ribbonV: number[][];
  readonly ribbonP: number[][];
}

export function createUncertaintySampleAccumulator(
  paramCount: number
): UncertaintySampleAccumulator {
  return {
    paramColumns: Array.from({ length: paramCount }, () => []),
    powerSamples: [],
    peakPowerSamples: [],
    voltageSamples: [],
    currentDensitySamples: [],
    ceSamples: [],
    ohmicSamples: [],
    ribbonJ: RIBBON_LOAD_GRID_OHM.map(() => []),
    ribbonV: RIBBON_LOAD_GRID_OHM.map(() => []),
    ribbonP: RIBBON_LOAD_GRID_OHM.map(() => []),
  };
}

/**
 * Evaluates one LHS sample draw, appending KPIs, polarization ribbon points, and
 * golden-section-refined peak power (eliminating coarse-grid negative bias even when R_opt < 5 Ω).
 * Shared directly by both `runSourcedUncertaintyAnalysis` and `compute.worker.ts` (zero duplication).
 */
export function evaluateUncertaintySampleInto(
  baseConfig: SimulationConfig,
  sampledParams: readonly SourcedUncertaintyParameter[],
  unitRow: readonly number[],
  includeRibbon: boolean,
  acc: UncertaintySampleAccumulator,
  l2Workspace?: L2Workspace
): void {
  const drawValues = sampledParams.map((p, col) => {
    const [lo, hi] = p.range;
    return mapUnitToSourcedSample(unitRow[col], lo, p.nominal, hi);
  });

  const sampleCfg = buildUncertaintySampleConfig(baseConfig, sampledParams, drawValues);
  const sampleState: SimulationState = createDevelopedReferenceState(sampleCfg);
  const evalOpts = { includeL2Profile: false, l2Workspace } as const;
  const out = evaluateCircuit(sampleState, sampleCfg, undefined, evalOpts);

  for (let col = 0; col < sampledParams.length; col++) {
    acc.paramColumns[col].push(drawValues[col]);
  }
  acc.powerSamples.push(out.powerDensityWpm2 * 1000);
  acc.voltageSamples.push(out.voltageV * 1000);
  acc.currentDensitySamples.push(out.currentDensityApm2);
  acc.ceSamples.push(out.instantaneousCe * 100);
  acc.ohmicSamples.push(out.effectiveInternalResistanceOhm);

  if (!includeRibbon) return;

  const evalValidLoadMw = (rLoad: number): number | null => {
    const res = evaluateCircuit(
      sampleState,
      { ...sampleCfg, externalResistanceOhm: rLoad },
      undefined,
      evalOpts
    );
    if (res.solverStatus === 'no_feasible_solution' || !Number.isFinite(res.powerDensityWpm2)) {
      return null;
    }
    return res.powerDensityWpm2 * 1000;
  };

  // Track (R, P) pairs sorted descending by R so peak bracketing & high/low-load extension are exact
  const finitePairs: Array<{ r: number; p: number }> = [];
  for (let li = 0; li < RIBBON_LOAD_GRID_OHM.length; li++) {
    const rLoad = RIBBON_LOAD_GRID_OHM[li];
    const loadOut = evaluateCircuit(
      sampleState,
      { ...sampleCfg, externalResistanceOhm: rLoad },
      undefined,
      evalOpts
    );
    const pMw =
      loadOut.solverStatus === 'no_feasible_solution' ? 0 : loadOut.powerDensityWpm2 * 1000;
    acc.ribbonJ[li].push(loadOut.currentDensityApm2);
    acc.ribbonV[li].push(loadOut.voltageV);
    acc.ribbonP[li].push(pMw);
    if (Number.isFinite(rLoad) && loadOut.solverStatus !== 'no_feasible_solution') {
      finitePairs.push({ r: rLoad, p: pMw });
    }
  }

  // Extend above 10 kΩ if power is still climbing at the highest finite ribbon load (#62)
  if (finitePairs.length >= 2 && finitePairs[0].p >= finitePairs[1].p) {
    let prevP = finitePairs[0].p;
    for (const rExt of HIGH_LOAD_EXTENSION_OHM) {
      const pExt = evalValidLoadMw(rExt);
      if (pExt === null) break;
      finitePairs.push({ r: rExt, p: pExt });
      if (pExt < prevP) break;
      prevP = pExt;
    }
    finitePairs.sort((a, b) => b.r - a.r);
  }

  // Extend below 5 Ω if power is still climbing at the lowest coarse grid point (e.g. large-area 120 cm² cells)
  if (
    finitePairs.length >= 2 &&
    finitePairs[finitePairs.length - 1].p >= finitePairs[finitePairs.length - 2].p
  ) {
    for (const rExt of LOW_LOAD_EXTENSION_OHM) {
      const pExt = evalValidLoadMw(rExt);
      if (pExt === null) break;
      const prevP = finitePairs[finitePairs.length - 1].p;
      finitePairs.push({ r: rExt, p: pExt });
      if (pExt < prevP) break;
    }
  }

  // Also include the sample's operating load if finite and valid
  if (
    Number.isFinite(sampleCfg.externalResistanceOhm) &&
    sampleCfg.externalResistanceOhm > 0 &&
    out.solverStatus !== 'no_feasible_solution'
  ) {
    finitePairs.push({ r: sampleCfg.externalResistanceOhm, p: out.powerDensityWpm2 * 1000 });
    finitePairs.sort((a, b) => b.r - a.r);
  }

  let bestIdx = 0;
  let maxSamplePower =
    finitePairs[0]?.p ??
    (out.solverStatus === 'no_feasible_solution' ? 0 : out.powerDensityWpm2 * 1000);
  for (let i = 1; i < finitePairs.length; i++) {
    if (finitePairs[i].p > maxSamplePower) {
      maxSamplePower = finitePairs[i].p;
      bestIdx = i;
    }
  }

  // 8-step golden-section refinement in log-R around coarse peak bracket (eliminates coarse-grid negative bias!)
  if (finitePairs.length >= 3) {
    const hiR = finitePairs[Math.max(0, bestIdx - 1)].r;
    const loR = finitePairs[Math.min(finitePairs.length - 1, bestIdx + 1)].r;
    if (hiR > loR * 1.005) {
      let logLo = Math.log(loR);
      let logHi = Math.log(hiR);
      const invPhi = (Math.sqrt(5) - 1) * 0.5;
      const invPhi2 = 1 - invPhi;
      let x1 = logLo + invPhi2 * (logHi - logLo);
      let x2 = logLo + invPhi * (logHi - logLo);
      let p1 = evalValidLoadMw(Math.exp(x1)) ?? -1;
      let p2 = evalValidLoadMw(Math.exp(x2)) ?? -1;
      if (p1 > maxSamplePower) maxSamplePower = p1;
      if (p2 > maxSamplePower) maxSamplePower = p2;
      for (let it = 0; it < 8; it++) {
        if (p1 < p2) {
          logLo = x1;
          x1 = x2;
          p1 = p2;
          x2 = logLo + invPhi * (logHi - logLo);
          p2 = evalValidLoadMw(Math.exp(x2)) ?? -1;
          if (p2 > maxSamplePower) maxSamplePower = p2;
        } else {
          logHi = x2;
          x2 = x1;
          p2 = p1;
          x1 = logLo + invPhi2 * (logHi - logLo);
          p1 = evalValidLoadMw(Math.exp(x1)) ?? -1;
          if (p1 > maxSamplePower) maxSamplePower = p1;
        }
      }
    }
  }

  acc.peakPowerSamples.push(maxSamplePower);
}

export function finalizeUncertaintyAnalysis(params: {
  readonly baseConfig: SimulationConfig;
  readonly baseState: SimulationState;
  readonly baseOut: ReturnType<typeof evaluateCircuit>;
  readonly basePeak: number | null;
  readonly audit: UncertaintyParameterAudit;
  readonly sampleCount: number;
  readonly seed: number;
  readonly includeRibbon: boolean;
  readonly acc: UncertaintySampleAccumulator;
  readonly aborted: boolean;
  readonly elapsedMs: number;
}): UncertaintyAnalysisResult {
  const {
    baseConfig,
    baseState,
    baseOut,
    basePeak,
    audit,
    sampleCount,
    seed,
    includeRibbon,
    acc,
    aborted,
    elapsedMs,
  } = params;

  const completedSamples = acc.powerSamples.length;
  const polarizationRibbon: PolarizationRibbonPoint[] = [];

  if (includeRibbon && completedSamples >= 2) {
    const l2Ws = baseConfig.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
    for (let li = 0; li < RIBBON_LOAD_GRID_OHM.length; li++) {
      const rLoad = RIBBON_LOAD_GRID_OHM[li];
      const baseLoadOut = evaluateCircuit(
        baseState,
        { ...baseConfig, externalResistanceOhm: rLoad },
        undefined,
        { includeL2Profile: false, l2Workspace: l2Ws }
      );
      polarizationRibbon.push({
        externalResistanceOhm: rLoad,
        currentDensityP10Apm2: computeQuantile(acc.ribbonJ[li], 0.1),
        currentDensityP50Apm2: computeQuantile(acc.ribbonJ[li], 0.5),
        currentDensityP90Apm2: computeQuantile(acc.ribbonJ[li], 0.9),
        voltageP10V: computeQuantile(acc.ribbonV[li], 0.1),
        voltageP50V: computeQuantile(acc.ribbonV[li], 0.5),
        voltageP90V: computeQuantile(acc.ribbonV[li], 0.9),
        powerDensityP10MWPerM2: computeQuantile(acc.ribbonP[li], 0.1),
        powerDensityP50MWPerM2: computeQuantile(acc.ribbonP[li], 0.5),
        powerDensityP90MWPerM2: computeQuantile(acc.ribbonP[li], 0.9),
        baselineCurrentDensityApm2: baseLoadOut.currentDensityApm2,
        baselineVoltageV: baseLoadOut.voltageV,
        baselinePowerDensityMWPerM2: baseLoadOut.powerDensityWpm2 * 1000,
      });
    }
    polarizationRibbon.sort((a, b) => a.currentDensityP50Apm2 - b.currentDensityP50Apm2);
  }

  const spearmanSensitivity: SpearmanSensitivityEntry[] = audit.sampled
    .map((param, col) => {
      const rhoPower = computeSpearmanRankCorrelation(acc.paramColumns[col], acc.powerSamples);
      const rhoVoltage = computeSpearmanRankCorrelation(acc.paramColumns[col], acc.voltageSamples);
      const rhoCe = computeSpearmanRankCorrelation(acc.paramColumns[col], acc.ceSamples);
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
    fidelity: baseConfig.fidelity,
    topology: baseConfig.topology,
    sampledParameters: audit.sampled,
    excludedParameters: audit.excluded,
    kpis: {
      powerDensityMWPerM2: summarizeQuantiles(acc.powerSamples, baseOut.powerDensityWpm2 * 1000),
      peakPowerMWPerM2:
        includeRibbon && acc.peakPowerSamples.length > 0 && basePeak !== null
          ? summarizeQuantiles(acc.peakPowerSamples, basePeak)
          : null,
      voltageMv: summarizeQuantiles(acc.voltageSamples, baseOut.voltageV * 1000),
      currentDensityApm2: summarizeQuantiles(acc.currentDensitySamples, baseOut.currentDensityApm2),
      cePercent: summarizeQuantiles(acc.ceSamples, baseOut.instantaneousCe * 100),
      ohmicResistanceOhm: summarizeQuantiles(acc.ohmicSamples, baseOut.effectiveInternalResistanceOhm),
    },
    polarizationRibbon,
    spearmanSensitivity,
    aborted,
    elapsedMs,
  };
}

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
  const baseOut = evaluateCircuit(baseState, request.baseConfig, undefined, {
    includeL2Profile: false,
  });
  const basePol = includeRibbon
    ? computePolarizationCurve(baseState, request.baseConfig, request.baseConfig.fidelity === 'L2' ? 12 : 24)
    : [];
  // Refine baseline peak with the same low-load coverage if R_opt lies below 2 Ω
  let basePeak: number | null =
    includeRibbon && basePol.length > 0
      ? analyzePolarizationCurve(baseState, request.baseConfig, basePol).peakPowerDensityMWpm2
      : null;
  if (includeRibbon && basePeak !== null) {
    for (const rLow of LOW_LOAD_EXTENSION_OHM) {
      const pLow =
        evaluateCircuit(
          baseState,
          { ...request.baseConfig, externalResistanceOhm: rLow },
          undefined,
          { includeL2Profile: false }
        ).powerDensityWpm2 * 1000;
      if (pLow > basePeak) basePeak = pLow;
    }
  }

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
  const acc = createUncertaintySampleAccumulator(audit.sampled.length);
  const l2Workspace =
    request.baseConfig.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;

  let aborted = false;
  for (let i = 0; i < sampleCount; i++) {
    if (hooks?.shouldAbort?.()) {
      aborted = true;
      break;
    }
    evaluateUncertaintySampleInto(
      request.baseConfig,
      audit.sampled,
      lhsUnit[i],
      includeRibbon,
      acc,
      l2Workspace
    );
    hooks?.onProgress?.(i + 1, sampleCount);
  }

  return finalizeUncertaintyAnalysis({
    baseConfig: request.baseConfig,
    baseState,
    baseOut,
    basePeak,
    audit,
    sampleCount,
    seed,
    includeRibbon,
    acc,
    aborted,
    elapsedMs: Date.now() - t0,
  });
}
