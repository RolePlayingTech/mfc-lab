/**
 * Bounded Identifiable Calibration, Goodness-of-Fit Metrics & Held-Out Validation Engine.
 *
 * Pure TypeScript module (ZERO React/Three/DOM imports).
 * Evaluates strictly against the authoritative simulation engine (`evaluateCircuit`,
 * `createDevelopedReferenceState`, `computePolarizationCurve`) — zero duplicate equations.
 *
 * Scientific honesty & identifiability rules (AGENTS.md §3, Issue #9):
 * - Fits ONLY identifiable parameter subsets matched to imported observations:
 *     - Tier 1A (whole-cell polarization): [log10(i0_c), R_contact, j_lim,O2]
 *       (auto-reduces to 2-param [log10(i0_c), R_contact] if no high-current knee exists).
 *     - Tier 1B (with half-cell potentials vs declared reference): adds log10(i0_a).
 * - Explicitly locks 30-day biological kinetics (q_max, K_S, Y, b_d, attachment/detachment)
 *   on polarization-only datasets.
 * - Computes scaled Fisher Information condition number κ_F (<100 pass, 100–1000 warn,
 *   >1000 or singular block), parameter correlation matrix, exact small-sample Student-t
 *   95% confidence intervals, separate calibration vs held-out validation metrics, and
 *   an explicit applicability domain envelope.
 */

import type { PublishedLiteratureBenchmark } from '../data/benchmarks/publishedBenchmarks.ts';
import { createL2Workspace, type L2Workspace } from './l2PorousAnode.ts';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getDefaultGdlForTopology,
  getGdl,
  hasGdl,
} from '../data/catalogs/materials.ts';
import type { ExperimentParameterOverride } from '../data/catalogs/provenance.ts';
import { analyzePolarizationCurve } from './analytics.ts';
import {
  buildSnapshot,
  CATHODE_RESEARCH_OVERRIDE_SPECS,
  type CathodeResearchOverridePath,
  cloneConfig,
  computeCathodeO2Transport,
  computePolarizationCurve,
  createDevelopedReferenceState,
  DEFAULT_L2_MESH_NODES,
  evaluateCircuit,
  resolveCanonicalOverridePath,
  resolveResearchOverrides,
} from './engine.ts';
import {
  type AreaNormalizationBasis,
  assignCalibrationValidationSplit,
  type ObservationDataset,
  type ObservationMetadata,
  type ReplicateGroup,
  type SplitRole,
  type SplitStrategy,
} from './experimentalData.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ModelFidelity,
  type ReactorTopology,
  type SimulationConfig,
  type SimulationState,
} from './types.ts';

export type CalibrationTier = 'tier_1a_whole_cell' | 'tier_1b_half_cell';

export type CalibrationParameterId =
  | 'log10_cathode_i0'
  | 'cathode_contact_ohm'
  | 'cathode_jlim_o2'
  | 'log10_anode_i0';

export type IdentifiabilityVerdict =
  | 'well_conditioned'
  | 'moderately_collinear'
  | 'ill_conditioned_or_non_identifiable';

export interface LockedParameterNotice {
  readonly parameterId: string;
  readonly symbol: string;
  readonly reasonCode: 'polarization_cannot_identify_biology' | 'needs_half_cell_reference';
}

export const LOCKED_BIOLOGY_PARAMETERS: readonly LockedParameterNotice[] = [
  {
    parameterId: 'maxUptakeRatePerS',
    symbol: 'q_max',
    reasonCode: 'polarization_cannot_identify_biology',
  },
  {
    parameterId: 'halfSaturationCodKgPerM3',
    symbol: 'K_S',
    reasonCode: 'polarization_cannot_identify_biology',
  },
  {
    parameterId: 'biomassYield',
    symbol: 'Y',
    reasonCode: 'polarization_cannot_identify_biology',
  },
  {
    parameterId: 'biomassDecayRatePerS',
    symbol: 'b_d',
    reasonCode: 'polarization_cannot_identify_biology',
  },
  {
    parameterId: 'attachmentDetachment',
    symbol: 'k_att / k_det',
    reasonCode: 'polarization_cannot_identify_biology',
  },
] as const;

export interface PointResidualRecord {
  readonly groupKey: string;
  readonly conditionId: string;
  readonly externalResistanceOhm?: number;
  readonly splitRole: SplitRole;
  readonly nReplicates: number;
  readonly currentDensityApm2: number; // on dataset areaBasis
  readonly observedVoltageV: number;
  readonly voltageSdV: number;
  readonly predictedVoltageV: number;
  readonly voltageResidualV: number; // predicted - observed
  readonly normalizedResidualZ: number;
  readonly observedPowerMWPerM2: number; // on dataset areaBasis
  readonly powerSdMWPerM2: number;
  readonly predictedPowerMWPerM2: number;
  readonly powerResidualMWPerM2: number; // predicted - observed
  readonly observedAnodeSheV?: number;
  readonly predictedAnodeSheV?: number;
  readonly observedCathodeSheV?: number;
  readonly predictedCathodeSheV?: number;
}

export interface FitMetricsSummary {
  readonly n: number;
  readonly maeV: number;
  readonly rmseV: number;
  readonly nrmseVPct: number | null;
  readonly r2V: number | null;
  readonly biasV: number;
  readonly maxAbsResidualV: number;
  readonly maePowerMWPerM2: number;
  readonly rmsePowerMWPerM2: number;
  readonly nrmsePowerPct: number | null;
  readonly r2Power: number | null;
  readonly biasPowerMWPerM2: number;
  readonly maxAbsResidualPowerMWPerM2: number;
}

export interface FittedParameterEstimate {
  readonly id: CalibrationParameterId;
  readonly overridePath: CathodeResearchOverridePath;
  readonly symbol: string;
  readonly unit: string;
  readonly physicalUnit: string;
  readonly initialValue: number;
  readonly fittedValue: number;
  readonly fittedPhysicalValue: number;
  readonly lowerBound: number;
  readonly upperBound: number;
  readonly standardError: number;
  readonly ci95HalfWidth: number;
  readonly ci95Lower: number;
  readonly ci95Upper: number;
  readonly hitLowerBound: boolean;
  readonly hitUpperBound: boolean;
}

export interface ApplicabilityDomainEnvelope {
  readonly topology: ReactorTopology;
  readonly fidelity: ModelFidelity;
  readonly areaBasis: AreaNormalizationBasis;
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly rExtMinOhm: number;
  readonly rExtMaxOhm: number; // Infinity allowed (serialized via serialization.ts!)
  readonly currentDensityMinApm2: number;
  readonly currentDensityMaxApm2: number;
  readonly temperatureKMin: number;
  readonly temperatureKMax: number;
  readonly phMin: number;
  readonly phMax: number;
  readonly spacingMMin: number;
  readonly spacingMMax: number;
  readonly conditionsCovered: readonly string[];
  readonly schemaVersion: string;
  readonly datasetContentHash: string;
}

export interface CalibrationProgress {
  readonly phase: 'starting' | 'optimizing' | 'evaluating' | 'done';
  readonly startIndex: number;
  readonly totalStarts: number;
  readonly iteration: number;
  readonly maxIterations: number;
  readonly bestRmseMv: number;
}

export interface CalibrationOptions {
  readonly tier: CalibrationTier;
  readonly splitStrategy: SplitStrategy;
  readonly autoDropJLimO2?: boolean;
  readonly maxIterations?: number;
  readonly shouldAbort?: () => boolean;
  readonly onProgress?: (progress: CalibrationProgress) => void;
}

export interface CalibrationReport {
  readonly ok: boolean;
  readonly errorCode?:
    | 'L0_UNSUPPORTED'
    | 'DATASET_REJECTED'
    | 'NON_POLARIZATION_DATASET'
    | 'INSUFFICIENT_CALIBRATION_POINTS'
    | 'MISSING_HALF_CELL_DATA'
    | 'CANCELLED';
  readonly errorMessage?: string;

  readonly tier: CalibrationTier;
  readonly splitStrategyUsed: SplitStrategy;
  readonly autoDroppedJLimO2: boolean;
  readonly multiStartCount: number;
  readonly multimodalWarning: boolean;
  readonly converged: boolean;
  readonly iterations: number;

  readonly degreesOfFreedom: number;
  readonly studentTCritical95: number;
  readonly fisherConditionNumber: number;
  readonly fisherEigenvalues: readonly number[];
  readonly maxAbsCorrelation: number;
  readonly collinearPairs: readonly string[];
  readonly identifiabilityVerdict: IdentifiabilityVerdict;
  readonly canApplyOverrides: boolean;
  readonly weakValidationWarning?: boolean;
  readonly calibratedConfigSignature?: string;

  readonly fittedParameters: readonly FittedParameterEstimate[];
  readonly lockedParameters: readonly LockedParameterNotice[];
  readonly recommendedOverrides: readonly ExperimentParameterOverride[];

  readonly baselineMetrics: {
    readonly calibration: FitMetricsSummary;
    readonly validation: FitMetricsSummary;
    readonly all: FitMetricsSummary;
  };
  readonly calibratedMetrics: {
    readonly calibration: FitMetricsSummary;
    readonly validation: FitMetricsSummary;
    readonly all: FitMetricsSummary;
  };
  readonly residuals: readonly PointResidualRecord[];
  readonly applicabilityDomain: ApplicabilityDomainEnvelope | null;
  readonly warnings: readonly string[];
  readonly createdAt: string;
  readonly datasetId: string;
  readonly datasetTitle: string;
  readonly datasetProvenance: ObservationMetadata['provenance'];
}

export interface CalibrationExportManifest {
  readonly schemaVersion: string;
  readonly manifestType: 'mfc-lab-calibration-report';
  readonly exportedAt: string;
  readonly includeRawObservations: boolean;
  readonly baseConfig: SimulationConfig;
  readonly datasetMetadata: ObservationMetadata;
  readonly report: CalibrationReport;
  readonly rawRows?: ObservationDataset['rawRows'];
}

export interface PublishedBenchmarkConditionResult {
  readonly conditionId: string;
  readonly labelEn: string;
  readonly labelPl: string;
  readonly reportedMaxPowerMWPerM2: number | null;
  readonly reportedMaxPowerSdMWPerM2?: number;
  readonly predictedMaxPowerMWPerM2: number;
  readonly powerErrorMWPerM2: number | null;
  readonly reportedVolumetricPowerWPerM3?: number | null;
  readonly predictedVolumetricPowerWPerM3: number;
  readonly reportedCePct?: number | null;
  readonly predictedCePct: number;
  readonly reportedKO2MPerS?: number | null;
  readonly predictedKO2MPerS: number;
  readonly evaluatedFidelity: ModelFidelity;
}

export interface PublishedBenchmarkEvaluation {
  readonly benchmarkId: string;
  readonly doi: string;
  readonly provenance: 'published_table_exact';
  readonly rows: readonly PublishedBenchmarkConditionResult[];
  readonly matchedPowerCount: number;
  readonly maePowerMWPerM2: number | null;
  readonly rmsePowerMWPerM2: number | null;
}

// ============================================================================
// Exact Small-Sample Statistics & Float64 Linear Algebra
// ============================================================================

const STUDENT_T_95_TABLE: Readonly<Record<number, number>> = {
  1: 12.7062,
  2: 4.3027,
  3: 3.1824,
  4: 2.7764,
  5: 2.5706,
  6: 2.4469,
  7: 2.3646,
  8: 2.306,
  9: 2.2622,
  10: 2.2281,
  11: 2.201,
  12: 2.1788,
  13: 2.1604,
  14: 2.1448,
  15: 2.1314,
  16: 2.1199,
  17: 2.1098,
  18: 2.1009,
  19: 2.093,
  20: 2.086,
  25: 2.0595,
  30: 2.0423,
};

/**
 * Exact two-sided 95% Student-t critical value t_{0.975, dof} for small degrees of freedom,
 * with accurate asymptotic expansion for dof > 30 (never silently substitutes 1.96!).
 */
export function studentT95(dof: number): number {
  if (!Number.isFinite(dof) || dof < 1) return Number.NaN;
  const rounded = Math.round(dof);
  if (STUDENT_T_95_TABLE[rounded] !== undefined) {
    return STUDENT_T_95_TABLE[rounded];
  }
  if (dof > 30) {
    return 1.95996 + 2.372 / dof + 2.82 / (dof * dof);
  }
  const keys = Object.keys(STUDENT_T_95_TABLE)
    .map(Number)
    .sort((a, b) => a - b);
  for (let i = 0; i < keys.length - 1; i++) {
    if (dof > keys[i] && dof < keys[i + 1]) {
      const f = (dof - keys[i]) / (keys[i + 1] - keys[i]);
      return STUDENT_T_95_TABLE[keys[i]] * (1 - f) + STUDENT_T_95_TABLE[keys[i + 1]] * f;
    }
  }
  return 1.95996;
}

function solveLinearNxN(A: readonly (readonly number[])[], b: readonly number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (!Number.isFinite(M[piv][col]) || Math.abs(M[piv][col]) < 1e-18) return null;
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
    if (!Number.isFinite(x[r])) return null;
  }
  return x;
}

function invertMatrix(A: readonly (readonly number[])[]): number[][] | null {
  const n = A.length;
  const inv: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let c = 0; c < n; c++) {
    const e = new Array<number>(n).fill(0);
    e[c] = 1;
    const col = solveLinearNxN(A, e);
    if (!col) return null;
    for (let r = 0; r < n; r++) inv[r][c] = col[r];
  }
  return inv;
}

/**
 * Jacobi symmetric eigenvalue solver returning eigenvalues sorted descending (exact for p <= 8).
 */
export function symmetricEigenvalues(M: readonly (readonly number[])[]): number[] {
  const n = M.length;
  if (n === 0) return [];
  if (n === 1) return [M[0][0]];
  const A = M.map((row) => [...row]);
  for (let sweep = 0; sweep < 60; sweep++) {
    let maxOff = 0;
    let p = 0;
    let q = 1;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const v = Math.abs(A[i][j]);
        if (v > maxOff) {
          maxOff = v;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-15) break;
    const theta = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const akp = c * A[k][p] - s * A[k][q];
        const akq = s * A[k][p] + c * A[k][q];
        A[k][p] = akp;
        A[p][k] = akp;
        A[k][q] = akq;
        A[q][k] = akq;
      }
    }
    const app = c * c * A[p][p] - 2 * s * c * A[p][q] + s * s * A[q][q];
    const aqq = s * s * A[p][p] + 2 * s * c * A[p][q] + c * c * A[q][q];
    A[p][p] = app;
    A[q][q] = aqq;
    A[p][q] = 0;
    A[q][p] = 0;
  }
  return A.map((row, idx) => row[idx]).sort((a, b) => b - a);
}

// ============================================================================
// Parameter Mapping Between Optimizer Vector θ and Engine Research Overrides
// ============================================================================

interface CalibrationParamDef {
  readonly id: CalibrationParameterId;
  readonly overridePath: CathodeResearchOverridePath;
  readonly symbol: string;
  readonly unit: string;
  readonly physicalUnit: string;
  readonly bounds: readonly [number, number];
  readonly toPhysical: (thetaVal: number) => number;
  readonly fromConfig: (config: SimulationConfig) => number;
}

const CALIBRATION_PARAM_DEFS: Readonly<Record<CalibrationParameterId, CalibrationParamDef>> = {
  log10_cathode_i0: {
    id: 'log10_cathode_i0',
    overridePath: 'cathode.exchangeCurrentDensityApm2',
    symbol: 'log₁₀(i₀,c)',
    unit: 'log₁₀(A/m²)',
    physicalUnit: 'A/m²',
    bounds: [-6.0, 0.0],
    toPhysical: (x) => Math.pow(10, x),
    fromConfig: (cfg) => {
      const ov = resolveResearchOverrides(cfg.researchOverrides);
      const cat = getCathodeMaterial(cfg.cathodeMaterialId);
      const val =
        ov.cathodeExchangeCurrentDensityApm2 ??
        cat.exchangeCurrentDensityApm2.value ??
        cfg.exchangeCurrentDensityApm2;
      return Math.min(-0.05, Math.max(-5.95, Math.log10(Math.max(1e-6, val))));
    },
  },
  cathode_contact_ohm: {
    id: 'cathode_contact_ohm',
    overridePath: 'cathode.contactResistanceOhm',
    symbol: 'R_contact',
    unit: 'Ω',
    physicalUnit: 'Ω',
    bounds: [0.0, 200.0],
    toPhysical: (x) => x,
    fromConfig: (cfg) => {
      const ov = resolveResearchOverrides(cfg.researchOverrides);
      const def = cfg.topology === 'dual-chamber-hcell' ? 12 : 8;
      return Math.min(198, Math.max(0.5, ov.cathodeContactResistanceOhm ?? def));
    },
  },
  cathode_jlim_o2: {
    id: 'cathode_jlim_o2',
    overridePath: 'cathode.limitingCurrentDensityApm2',
    symbol: 'j_lim,O₂',
    unit: 'A/m²',
    physicalUnit: 'A/m²',
    bounds: [0.5, 45.0],
    toPhysical: (x) => x,
    fromConfig: (cfg) => {
      const tr = computeCathodeO2Transport(cfg);
      return Math.min(44.0, Math.max(0.6, tr.jLimO2Apm2));
    },
  },
  log10_anode_i0: {
    id: 'log10_anode_i0',
    overridePath: 'anode.exchangeCurrentDensityApm2',
    symbol: 'log₁₀(i₀,a)',
    unit: 'log₁₀(A/m²)',
    physicalUnit: 'A/m²',
    bounds: [-6.0, 1.0],
    toPhysical: (x) => Math.pow(10, x),
    fromConfig: (cfg) => {
      const ov = resolveResearchOverrides(cfg.researchOverrides);
      const an = getAnodeMaterial(cfg.anodeMaterialId);
      const val =
        ov.anodeExchangeCurrentDensityApm2 ??
        an.exchangeCurrentDensityApm2.value ??
        cfg.exchangeCurrentDensityApm2;
      return Math.min(0.95, Math.max(-5.95, Math.log10(Math.max(1e-6, val))));
    },
  },
};

function mergeOverridesIntoConfig(
  baseConfig: SimulationConfig,
  newOverrides: readonly ExperimentParameterOverride[]
): SimulationConfig {
  const next = cloneConfig(baseConfig);
  const replacedPaths = new Set(
    newOverrides.map((o) => resolveCanonicalOverridePath(o.parameterPath) ?? o.parameterPath)
  );
  const kept = (next.researchOverrides ?? []).filter((ov) => {
    const canon = resolveCanonicalOverridePath(ov.parameterPath) ?? ov.parameterPath;
    return !replacedPaths.has(canon);
  });
  next.researchOverrides = [...kept, ...newOverrides];
  return next;
}

function buildOverridesFromTheta(
  paramDefs: readonly CalibrationParamDef[],
  theta: readonly number[],
  sourceLabel: string
): ExperimentParameterOverride[] {
  return paramDefs.map((def, idx) => {
    const spec = CATHODE_RESEARCH_OVERRIDE_SPECS[def.overridePath];
    const physVal = def.toPhysical(theta[idx]);
    const clampedPhys = Math.min(spec.validRange[1], Math.max(spec.validRange[0], physVal));
    return {
      parameterPath: def.overridePath,
      overrideValue: clampedPhys,
      unit: spec.unit,
      validRange: spec.validRange,
      status: 'fitted',
      source: sourceLabel,
    };
  });
}

/**
 * Adapts a SimulationConfig to match an imported dataset's physical geometry and a specific
 * replicate group's experimental operating covariates without mutating the base config.
 * Safely reconciles topology-coupled GDL and membrane records when dataset topology differs
 * from the active session topology so evaluation never crashes on cross-topology imports.
 */
export function buildGroupEvaluationConfig(
  baseConfig: SimulationConfig,
  metadata: ObservationMetadata,
  group?: ReplicateGroup
): SimulationConfig {
  const cfg = cloneConfig(baseConfig);
  const topologyChanged = cfg.topology !== metadata.topology;
  cfg.topology = metadata.topology;

  // Reconcile topology-coupled GDL, membrane, and cathode assembly preset invariants
  const gdlRecord = hasGdl(cfg.gdlId) ? getGdl(cfg.gdlId) : null;
  const gdlIncompatible =
    !gdlRecord ||
    (cfg.topology === 'dual-chamber-hcell' && gdlRecord.architecture !== 'submerged-aqueous') ||
    (cfg.topology === 'air-cathode-mfc' && gdlRecord.architecture === 'submerged-aqueous');
  if (topologyChanged || gdlIncompatible) {
    cfg.gdlId = getDefaultGdlForTopology(cfg.topology).id;
    cfg.cathodeAssemblyPresetId = null;
  }
  if (topologyChanged && cfg.topology === 'air-cathode-mfc') {
    cfg.membraneMaterialId = 'membraneless';
    cfg.membraneThicknessM = null;
  } else if (cfg.topology === 'dual-chamber-hcell' && cfg.membraneMaterialId === 'membraneless') {
    cfg.membraneMaterialId = 'nafion-117';
    cfg.membraneThicknessM = null;
  }

  cfg.anodeAreaM2 = metadata.anodeAreaM2;
  cfg.cathodeAreaM2 = metadata.cathodeAreaM2;
  cfg.anodeVolumeM3 = metadata.volumeM3;

  if (group?.electrodeSpacingM !== undefined) {
    cfg.electrodeSpacingM = group.electrodeSpacingM;
    cfg.gapConvention = 'hold_surface_gap_constant';
  } else if (metadata.electrodeSpacingM !== undefined) {
    cfg.electrodeSpacingM = metadata.electrodeSpacingM;
    cfg.gapConvention = 'hold_surface_gap_constant';
  }

  if (group?.temperatureK !== undefined) {
    cfg.temperatureK = group.temperatureK;
  } else if (metadata.temperatureK !== undefined) {
    cfg.temperatureK = metadata.temperatureK;
  }

  if (group?.ph !== undefined) {
    cfg.ph = group.ph;
    if (cfg.topology === 'air-cathode-mfc') cfg.catholytePh = group.ph;
  } else if (metadata.ph !== undefined) {
    cfg.ph = metadata.ph;
    if (cfg.topology === 'air-cathode-mfc') cfg.catholytePh = metadata.ph;
  }

  if (group?.conductivitySpm !== undefined) {
    cfg.electrolyteConductivitySPerM = group.conductivitySpm;
    cfg.conductivityBasis = 'measured_at_operating_T';
  } else if (metadata.conductivitySpm !== undefined) {
    cfg.electrolyteConductivitySPerM = metadata.conductivitySpm;
    cfg.conductivityBasis = 'measured_at_operating_T';
  }

  if (metadata.initialCodKgPerM3 !== undefined && metadata.initialCodKgPerM3 > 0) {
    cfg.initialCodKgPerM3 = metadata.initialCodKgPerM3;
    cfg.influentCodKgPerM3 = metadata.initialCodKgPerM3;
  }

  if (group?.externalResistanceOhm !== undefined) {
    cfg.externalResistanceOhm = group.externalResistanceOhm;
  }

  return cfg;
}

interface PrecomputedGroupEval {
  readonly group: ReplicateGroup;
  readonly baseEvalCfg: SimulationConfig;
  readonly refState: SimulationState;
  readonly l2Workspace?: L2Workspace;
  readonly wV: number;
  readonly wAn: number;
  readonly wCat: number;
}

/**
 * Computes statistically consistent inverse-variance WLS weights across replicate groups.
 * Uses pooled within-dataset replicate variance as the fallback for `n === 1` rows (SCI-06)
 * so single-replicate points are weighted ~1/3× of n=3 groups instead of ~1/200,000×!
 */
function computeGroupWlsWeights(
  groups: readonly ReplicateGroup[]
): Array<{ readonly wV: number; readonly wAn: number; readonly wCat: number }> {
  const DEFAULT_SIGMA_V = 0.005; // 5 mV fallback when no replicate SD exists
  const FLOOR_VAR = 4e-6; // (2 mV)^2 instrument precision floor

  let ssV = 0;
  let dofV = 0;
  let ssAn = 0;
  let dofAn = 0;
  let ssCat = 0;
  let dofCat = 0;

  for (const g of groups) {
    if (g.n >= 2) {
      const df = g.n - 1;
      if (Number.isFinite(g.voltageSdV)) {
        ssV += df * g.voltageSdV * g.voltageSdV;
        dofV += df;
      }
      if (g.anodePotentialSdSheV !== undefined && Number.isFinite(g.anodePotentialSdSheV)) {
        ssAn += df * g.anodePotentialSdSheV * g.anodePotentialSdSheV;
        dofAn += df;
      }
      if (g.cathodePotentialSdSheV !== undefined && Number.isFinite(g.cathodePotentialSdSheV)) {
        ssCat += df * g.cathodePotentialSdSheV * g.cathodePotentialSdSheV;
        dofCat += df;
      }
    }
  }

  const pooledVarV = dofV > 0 ? ssV / dofV : DEFAULT_SIGMA_V * DEFAULT_SIGMA_V;
  const pooledVarAn = dofAn > 0 ? ssAn / dofAn : pooledVarV;
  const pooledVarCat = dofCat > 0 ? ssCat / dofCat : pooledVarV;

  return groups.map((g) => {
    const varV = g.n >= 2 ? (g.voltageSdV * g.voltageSdV) / g.n : pooledVarV;
    const varAn =
      g.n >= 2 && g.anodePotentialSdSheV !== undefined
        ? (g.anodePotentialSdSheV * g.anodePotentialSdSheV) / g.n
        : pooledVarAn;
    const varCat =
      g.n >= 2 && g.cathodePotentialSdSheV !== undefined
        ? (g.cathodePotentialSdSheV * g.cathodePotentialSdSheV) / g.n
        : pooledVarCat;

    return {
      wV: 1 / (varV + FLOOR_VAR),
      wAn: 1 / (varAn + FLOOR_VAR),
      wCat: 1 / (varCat + FLOOR_VAR),
    };
  });
}

function precomputeGroupEvals(
  groups: readonly ReplicateGroup[],
  metadata: ObservationMetadata,
  baseConfig: SimulationConfig
): PrecomputedGroupEval[] {
  const weights = computeGroupWlsWeights(groups);
  const isL2 = baseConfig.fidelity === 'L2';
  return groups.map((g, idx) => {
    const baseEvalCfg = buildGroupEvaluationConfig(baseConfig, metadata, g);
    const refState = createDevelopedReferenceState(baseEvalCfg);
    const { wV, wAn, wCat } = weights[idx];
    return {
      group: g,
      baseEvalCfg,
      refState,
      ...(isL2 ? { l2Workspace: createL2Workspace(DEFAULT_L2_MESH_NODES) } : {}),
      wV,
      wAn,
      wCat,
    };
  });
}

function predictGroupOutput(
  baseConfig: SimulationConfig,
  metadata: ObservationMetadata,
  group: ReplicateGroup,
  l2Workspace?: L2Workspace
) {
  const evalCfg = buildGroupEvaluationConfig(baseConfig, metadata, group);
  const refState = createDevelopedReferenceState(evalCfg);
  return evaluateCircuit(refState, evalCfg, undefined, {
    includeL2Profile: false,
    ...(l2Workspace ? { l2Workspace } : {}),
  });
}

// ============================================================================
// Goodness-of-Fit & Residual Series Computation
// ============================================================================

export function computeFitMetricsFromResiduals(
  records: readonly PointResidualRecord[]
): FitMetricsSummary {
  const n = records.length;
  if (n === 0) {
    return {
      n: 0,
      maeV: Number.NaN,
      rmseV: Number.NaN,
      nrmseVPct: null,
      r2V: null,
      biasV: Number.NaN,
      maxAbsResidualV: Number.NaN,
      maePowerMWPerM2: Number.NaN,
      rmsePowerMWPerM2: Number.NaN,
      nrmsePowerPct: null,
      r2Power: null,
      biasPowerMWPerM2: Number.NaN,
      maxAbsResidualPowerMWPerM2: Number.NaN,
    };
  }

  let sumAbsV = 0;
  let sumSqV = 0;
  let sumBiasV = 0;
  let maxAbsV = 0;
  let sumObsV = 0;
  let minObsV = records[0].observedVoltageV;
  let maxObsV = records[0].observedVoltageV;

  let sumAbsP = 0;
  let sumSqP = 0;
  let sumBiasP = 0;
  let maxAbsP = 0;
  let sumObsP = 0;
  let minObsP = records[0].observedPowerMWPerM2;
  let maxObsP = records[0].observedPowerMWPerM2;

  for (let i = 0; i < n; i++) {
    const r = records[i];
    const rv = r.voltageResidualV;
    const rp = r.powerResidualMWPerM2;
    const absV = Math.abs(rv);
    const absP = Math.abs(rp);
    sumAbsV += absV;
    sumSqV += rv * rv;
    sumBiasV += rv;
    if (absV > maxAbsV) maxAbsV = absV;
    sumObsV += r.observedVoltageV;
    if (r.observedVoltageV < minObsV) minObsV = r.observedVoltageV;
    if (r.observedVoltageV > maxObsV) maxObsV = r.observedVoltageV;

    sumAbsP += absP;
    sumSqP += rp * rp;
    sumBiasP += rp;
    if (absP > maxAbsP) maxAbsP = absP;
    sumObsP += r.observedPowerMWPerM2;
    if (r.observedPowerMWPerM2 < minObsP) minObsP = r.observedPowerMWPerM2;
    if (r.observedPowerMWPerM2 > maxObsP) maxObsP = r.observedPowerMWPerM2;
  }

  const meanObsV = sumObsV / n;
  const meanObsP = sumObsP / n;
  let ssTotV = 0;
  let ssTotP = 0;
  for (let i = 0; i < n; i++) {
    const dv = records[i].observedVoltageV - meanObsV;
    const dp = records[i].observedPowerMWPerM2 - meanObsP;
    ssTotV += dv * dv;
    ssTotP += dp * dp;
  }

  const rmseV = Math.sqrt(sumSqV / n);
  const rmseP = Math.sqrt(sumSqP / n);
  const spanV = maxObsV - minObsV;
  const spanP = maxObsP - minObsP;

  return {
    n,
    maeV: sumAbsV / n,
    rmseV,
    nrmseVPct: spanV > 1e-9 ? (rmseV / spanV) * 100 : null,
    r2V: ssTotV > 1e-12 ? 1 - sumSqV / ssTotV : null,
    biasV: sumBiasV / n,
    maxAbsResidualV: maxAbsV,
    maePowerMWPerM2: sumAbsP / n,
    rmsePowerMWPerM2: rmseP,
    nrmsePowerPct: spanP > 1e-9 ? (rmseP / spanP) * 100 : null,
    r2Power: ssTotP > 1e-12 ? 1 - sumSqP / ssTotP : null,
    biasPowerMWPerM2: sumBiasP / n,
    maxAbsResidualPowerMWPerM2: maxAbsP,
  };
}

/**
 * Evaluates all replicate groups against a SimulationConfig, returning per-point residuals
 * (predicted - observed) and separate goodness-of-fit summaries for calibration, validation, and all.
 */
export function evaluateDatasetAgainstConfig(
  groups: readonly ReplicateGroup[],
  metadata: ObservationMetadata,
  config: SimulationConfig
): {
  readonly residuals: PointResidualRecord[];
  readonly calibration: FitMetricsSummary;
  readonly validation: FitMetricsSummary;
  readonly all: FitMetricsSummary;
} {
  const areaBasisM2 =
    metadata.areaBasis === 'cathode_projected' ? metadata.cathodeAreaM2 : metadata.anodeAreaM2;

  const rawRecords: Array<{
    group: ReplicateGroup;
    predV: number;
    predPowerMWPerM2: number;
    predAnSheV: number;
    predCatSheV: number;
  }> = [];

  for (const g of groups) {
    if (g.splitRole === 'excluded') continue;
    const out = predictGroupOutput(config, metadata, g);
    const predPowerMWPerM2 = (out.powerW / areaBasisM2) * 1000;
    rawRecords.push({
      group: g,
      predV: out.voltageV,
      predPowerMWPerM2,
      predAnSheV: out.anodeOperatingPotentialSheV,
      predCatSheV: out.cathodeOperatingPotentialSheV,
    });
  }

  // Compute pooled residual SD fallback for normalized z_i when n === 1
  const resVList = rawRecords.map((r) => r.predV - r.group.voltageMeanV);
  const pooledSdV =
    resVList.length > 1
      ? Math.sqrt(resVList.reduce((acc, v) => acc + v * v, 0) / Math.max(1, resVList.length - 1))
      : 0.005;
  const sigmaFloor = Math.max(1e-3, pooledSdV);

  const residuals: PointResidualRecord[] = rawRecords.map((r) => {
    const g = r.group;
    const voltageResidualV = r.predV - g.voltageMeanV;
    const seV = g.n >= 2 ? g.voltageSdV / Math.sqrt(g.n) : sigmaFloor;
    const sigma = Math.max(seV, 1e-3);
    const obsPowerMWPerM2 = g.powerDensityMeanWpm2 * 1000;
    const powerResidualMWPerM2 = r.predPowerMWPerM2 - obsPowerMWPerM2;

    return {
      groupKey: g.groupKey,
      conditionId: g.conditionId,
      externalResistanceOhm: g.externalResistanceOhm,
      splitRole: g.splitRole,
      nReplicates: g.n,
      currentDensityApm2: g.currentDensityMeanApm2,
      observedVoltageV: g.voltageMeanV,
      voltageSdV: g.voltageSdV,
      predictedVoltageV: r.predV,
      voltageResidualV,
      normalizedResidualZ: voltageResidualV / sigma,
      observedPowerMWPerM2: obsPowerMWPerM2,
      powerSdMWPerM2: g.powerDensitySdWpm2 * 1000,
      predictedPowerMWPerM2: r.predPowerMWPerM2,
      powerResidualMWPerM2,
      ...(g.anodePotentialMeanSheV !== undefined
        ? {
            observedAnodeSheV: g.anodePotentialMeanSheV,
            predictedAnodeSheV: r.predAnSheV,
          }
        : {}),
      ...(g.cathodePotentialMeanSheV !== undefined
        ? {
            observedCathodeSheV: g.cathodePotentialMeanSheV,
            predictedCathodeSheV: r.predCatSheV,
          }
        : {}),
    };
  });

  const calRecs = residuals.filter((r) => r.splitRole === 'calibration');
  const valRecs = residuals.filter((r) => r.splitRole === 'validation');

  return {
    residuals,
    calibration: computeFitMetricsFromResiduals(calRecs),
    validation: computeFitMetricsFromResiduals(valRecs),
    all: computeFitMetricsFromResiduals(residuals),
  };
}

// ============================================================================
// High-Current Knee Detector (Tier 1A Auto 2-Parameter Guard)
// ============================================================================

function detectHighCurrentKnee(
  calGroups: readonly ReplicateGroup[],
  metadata: ObservationMetadata,
  baseConfig: SimulationConfig
): boolean {
  const finite = calGroups
    .filter((g) => g.externalResistanceOhm !== undefined && Number.isFinite(g.externalResistanceOhm))
    .sort((a, b) => a.currentMeanA - b.currentMeanA);
  if (finite.length < 4) return false;

  const evalCfg = buildGroupEvaluationConfig(baseConfig, metadata, finite[0]);
  const jLimBase = computeCathodeO2Transport(evalCfg).jLimO2Apm2;
  const maxCatJ = Math.max(...finite.map((g) => g.currentMeanA / metadata.cathodeAreaM2));
  if (maxCatJ >= 0.42 * jLimBase) return true;

  // Also detect steep downward concentration bend even if true j_lim < catalog j_lim
  const midLo = finite[Math.floor(finite.length * 0.25)];
  const midHi = finite[Math.floor(finite.length * 0.65)];
  const endLo = finite[finite.length - 2];
  const endHi = finite[finite.length - 1];
  const dJMid = (midHi.currentMeanA - midLo.currentMeanA) / metadata.cathodeAreaM2;
  const dJEnd = (endHi.currentMeanA - endLo.currentMeanA) / metadata.cathodeAreaM2;
  const dVEnd = endLo.voltageMeanV - endHi.voltageMeanV;
  // Near-vertical transport saturation wall (voltage drops sharply with nearly zero current gain)
  if (dVEnd >= 0.025 && dJEnd <= 0.08 && maxCatJ >= 0.2 * jLimBase) {
    return true;
  }
  if (dJMid > 0.1) {
    const slopeMid = (midLo.voltageMeanV - midHi.voltageMeanV) / dJMid;
    if (slopeMid > 1e-4) {
      if (dJEnd > 1e-4) {
        const slopeEnd = dVEnd / dJEnd;
        if (slopeEnd / slopeMid >= 1.35) return true;
      }
      if (finite.length >= 5) {
        const tailLo = finite[finite.length - 3];
        const dJTail = (endHi.currentMeanA - tailLo.currentMeanA) / metadata.cathodeAreaM2;
        if (dJTail > 1e-4) {
          const slopeTail = (tailLo.voltageMeanV - endHi.voltageMeanV) / dJTail;
          if (slopeTail / slopeMid >= 1.35) return true;
        }
      }
    }
  }
  return false;
}

// ============================================================================
// Identifiability & Scaled Fisher Information Diagnostic
// ============================================================================

export interface IdentifiabilityDiagnosticResult {
  readonly fisherConditionNumber: number;
  readonly fisherEigenvalues: readonly number[];
  readonly maxAbsCorrelation: number;
  readonly collinearPairs: readonly string[];
  readonly standardErrors: readonly number[];
  readonly verdict: IdentifiabilityVerdict;
  readonly degreesOfFreedom: number;
  readonly studentTCritical95: number;
}

function classifyIdentifiability(
  condNum: number,
  maxAbsCorr: number,
  anyBoundHit: boolean,
  dof: number
): IdentifiabilityVerdict {
  if (!Number.isFinite(condNum) || condNum > 1000 || dof < 1) {
    return 'ill_conditioned_or_non_identifiable';
  }
  if (condNum >= 100 || maxAbsCorr >= 0.9 || anyBoundHit) {
    return 'moderately_collinear';
  }
  return 'well_conditioned';
}

export interface CustomParameterProbe {
  readonly symbol: string;
  readonly bounds: readonly [number, number];
  readonly value: number;
  readonly applyToConfig: (cfg: SimulationConfig, value: number) => SimulationConfig;
}

/**
 * Evaluates scaled Fisher Information κ_F, eigenvalues, correlation matrix, and identifiability
 * verdict for any candidate parameter subset against the actual `evaluateCircuit` engine.
 * Used both internally by bounded calibration and in unit tests proving structural non-identifiability
 * (e.g., adding i0_a without half-cell ref or adding biological q_max on polarization-only data).
 */
export function evaluateParameterSubsetIdentifiability(
  calGroups: readonly ReplicateGroup[],
  metadata: ObservationMetadata,
  baseConfig: SimulationConfig,
  probes: readonly CustomParameterProbe[],
  includeHalfCellResiduals = false
): IdentifiabilityDiagnosticResult {
  const m = probes.length;
  const theta = probes.map((p) => p.value);
  const bounds = probes.map((p) => p.bounds);

  const groupWeights = computeGroupWlsWeights(calGroups);
  const groupWorkspaces =
    baseConfig.fidelity === 'L2'
      ? calGroups.map(() => createL2Workspace(DEFAULT_L2_MESH_NODES))
      : null;

  const evalResidualVector = (th: readonly number[]): { residuals: number[]; weights: number[] } => {
    let cfg = cloneConfig(baseConfig);
    for (let k = 0; k < m; k++) {
      cfg = probes[k].applyToConfig(cfg, th[k]);
    }
    const residuals: number[] = [];
    const weights: number[] = [];
    for (let gi = 0; gi < calGroups.length; gi++) {
      const g = calGroups[gi];
      const gw = groupWeights[gi];
      const out = predictGroupOutput(cfg, metadata, g, groupWorkspaces?.[gi]);
      residuals.push(out.voltageV - g.voltageMeanV);
      weights.push(gw.wV);
      if (
        includeHalfCellResiduals &&
        g.anodePotentialMeanSheV !== undefined &&
        g.cathodePotentialMeanSheV !== undefined
      ) {
        residuals.push(out.anodeOperatingPotentialSheV - g.anodePotentialMeanSheV);
        weights.push(gw.wAn);
        residuals.push(out.cathodeOperatingPotentialSheV - g.cathodePotentialMeanSheV);
        weights.push(gw.wCat);
      }
    }
    return { residuals, weights };
  };

  const baseEval = evalResidualVector(theta);
  const nObs = baseEval.residuals.length;
  const weights = baseEval.weights;

  const J: number[][] = Array.from({ length: nObs }, () => new Array<number>(m).fill(0));
  for (let k = 0; k < m; k++) {
    const span = bounds[k][1] - bounds[k][0];
    const eps = 1e-4 * Math.max(1e-3, span);
    const tP = [...theta];
    tP[k] = Math.min(bounds[k][1], theta[k] + eps);
    const tM = [...theta];
    tM[k] = Math.max(bounds[k][0], theta[k] - eps);
    const denom = Math.max(1e-14, tP[k] - tM[k]);
    const rP = evalResidualVector(tP).residuals;
    const rM = evalResidualVector(tM).residuals;
    for (let i = 0; i < nObs; i++) {
      J[i][k] = (rP[i] - rM[i]) / denom;
    }
  }

  const JtWJ = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const FNorm = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < nObs; i++) {
    const w = weights[i];
    for (let a = 0; a < m; a++) {
      const sa = bounds[a][1] - bounds[a][0];
      for (let b = 0; b < m; b++) {
        const sb = bounds[b][1] - bounds[b][0];
        JtWJ[a][b] += w * J[i][a] * J[i][b];
        FNorm[a][b] += w * (J[i][a] * sa) * (J[i][b] * sb);
      }
    }
  }

  const eigNorm = symmetricEigenvalues(FNorm);
  const maxEig = eigNorm[0] ?? 0;
  const minEig = eigNorm[eigNorm.length - 1] ?? 0;
  const condNum =
    maxEig > 1e-18 && minEig > 1e-15 * maxEig ? maxEig / minEig : Number.POSITIVE_INFINITY;

  const dof = nObs - m;
  const weightedSse = baseEval.residuals.reduce((acc, r, i) => acc + weights[i] * r * r, 0);
  const s2 = dof >= 1 ? weightedSse / dof : Number.NaN;
  const cov = Number.isFinite(condNum) ? invertMatrix(JtWJ) : null;
  const se =
    cov && Number.isFinite(s2)
      ? cov.map((row, k) => Math.sqrt(Math.max(0, s2 * row[k])))
      : probes.map(() => Number.NaN);

  let maxAbsCorr = 0;
  const collinearPairs: string[] = [];
  if (cov) {
    for (let a = 0; a < m; a++) {
      for (let b = a + 1; b < m; b++) {
        const denom = Math.sqrt(Math.max(0, cov[a][a] * cov[b][b]));
        const rho = denom > 1e-18 ? Math.abs(cov[a][b] / denom) : 1;
        if (rho > maxAbsCorr) maxAbsCorr = rho;
        if (rho >= 0.9) {
          collinearPairs.push(`${probes[a].symbol} ↔ ${probes[b].symbol} (|ρ|=${rho.toFixed(2)})`);
        }
      }
    }
  } else {
    maxAbsCorr = 1;
  }

  const anyBoundHit = theta.some((v, k) => {
    const span = bounds[k][1] - bounds[k][0];
    return v - bounds[k][0] <= 1e-3 * span || bounds[k][1] - v <= 1e-3 * span;
  });

  const verdict = classifyIdentifiability(condNum, maxAbsCorr, anyBoundHit, dof);

  return {
    fisherConditionNumber: condNum,
    fisherEigenvalues: eigNorm,
    maxAbsCorrelation: maxAbsCorr,
    collinearPairs,
    standardErrors: se,
    verdict,
    degreesOfFreedom: dof,
    studentTCritical95: studentT95(dof),
  };
}

// ============================================================================
// Applicability Domain Envelope & Extrapolation Guard
// ============================================================================

export function buildApplicabilityDomain(
  calGroups: readonly ReplicateGroup[],
  metadata: ObservationMetadata,
  config: SimulationConfig,
  contentHash: string
): ApplicabilityDomainEnvelope {
  const rVals = calGroups
    .map((g) => g.externalResistanceOhm)
    .filter((v): v is number => v !== undefined);
  const finiteR = rVals.filter((v) => Number.isFinite(v));
  const hasOcv = rVals.some((v) => !Number.isFinite(v));

  const jVals = calGroups.map((g) => g.currentDensityMeanApm2);
  const tVals = calGroups.map((g) => g.temperatureK ?? metadata.temperatureK ?? config.temperatureK);
  const phVals = calGroups.map((g) => g.ph ?? metadata.ph ?? config.ph);
  const spVals = calGroups.map(
    (g) => g.electrodeSpacingM ?? metadata.electrodeSpacingM ?? config.electrodeSpacingM
  );

  return {
    topology: metadata.topology,
    fidelity: config.fidelity,
    areaBasis: metadata.areaBasis,
    anodeAreaM2: metadata.anodeAreaM2,
    cathodeAreaM2: metadata.cathodeAreaM2,
    rExtMinOhm: finiteR.length > 0 ? Math.min(...finiteR) : 0,
    rExtMaxOhm: hasOcv ? Number.POSITIVE_INFINITY : finiteR.length > 0 ? Math.max(...finiteR) : 0,
    currentDensityMinApm2: jVals.length > 0 ? Math.min(...jVals) : 0,
    currentDensityMaxApm2: jVals.length > 0 ? Math.max(...jVals) : 0,
    temperatureKMin: tVals.length > 0 ? Math.min(...tVals) : config.temperatureK,
    temperatureKMax: tVals.length > 0 ? Math.max(...tVals) : config.temperatureK,
    phMin: phVals.length > 0 ? Math.min(...phVals) : config.ph,
    phMax: phVals.length > 0 ? Math.max(...phVals) : config.ph,
    spacingMMin: spVals.length > 0 ? Math.min(...spVals) : config.electrodeSpacingM,
    spacingMMax: spVals.length > 0 ? Math.max(...spVals) : config.electrodeSpacingM,
    conditionsCovered: Array.from(new Set(calGroups.map((g) => g.conditionId))),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    datasetContentHash: contentHash,
  };
}

export function checkConfigInApplicabilityDomain(
  config: SimulationConfig,
  domain: ApplicabilityDomainEnvelope
): { readonly inside: boolean; readonly violations: readonly string[] } {
  const violations: string[] = [];
  if (config.topology !== domain.topology) {
    violations.push(`topology (${config.topology} ≠ ${domain.topology})`);
  }
  if (config.fidelity !== domain.fidelity) {
    violations.push(`fidelity (${config.fidelity} ≠ ${domain.fidelity})`);
  }
  if (config.temperatureK < domain.temperatureKMin - 1.5 || config.temperatureK > domain.temperatureKMax + 1.5) {
    violations.push(
      `T (${(config.temperatureK - 273.15).toFixed(1)} °C outside ${(domain.temperatureKMin - 273.15).toFixed(1)}–${(domain.temperatureKMax - 273.15).toFixed(1)} °C)`
    );
  }
  if (config.ph < domain.phMin - 0.3 || config.ph > domain.phMax + 0.3) {
    violations.push(
      `pH (${config.ph.toFixed(1)} outside ${domain.phMin.toFixed(1)}–${domain.phMax.toFixed(1)})`
    );
  }
  if (
    Number.isFinite(config.externalResistanceOhm) &&
    domain.rExtMinOhm > 0 &&
    (config.externalResistanceOhm < domain.rExtMinOhm * 0.8 ||
      (Number.isFinite(domain.rExtMaxOhm) && config.externalResistanceOhm > domain.rExtMaxOhm * 1.25))
  ) {
    violations.push(`R_ext (${config.externalResistanceOhm.toFixed(0)} Ω)`);
  }
  if (
    config.electrodeSpacingM < domain.spacingMMin * 0.85 ||
    config.electrodeSpacingM > domain.spacingMMax * 1.15
  ) {
    violations.push(
      `spacing (${(config.electrodeSpacingM * 100).toFixed(1)} cm outside ${(domain.spacingMMin * 100).toFixed(1)}–${(domain.spacingMMax * 100).toFixed(1)} cm)`
    );
  }
  return { inside: violations.length === 0, violations };
}

// ============================================================================
// Bounded Multi-Start Levenberg-Marquardt Calibration Engine
// ============================================================================

function makeFailedReport(
  dataset: ObservationDataset,
  tier: CalibrationTier,
  splitStrategy: SplitStrategy,
  errorCode: NonNullable<CalibrationReport['errorCode']>,
  errorMessage: string
): CalibrationReport {
  const emptyMetrics = computeFitMetricsFromResiduals([]);
  return {
    ok: false,
    errorCode,
    errorMessage,
    tier,
    splitStrategyUsed: splitStrategy,
    autoDroppedJLimO2: false,
    multiStartCount: 0,
    multimodalWarning: false,
    converged: false,
    iterations: 0,
    degreesOfFreedom: 0,
    studentTCritical95: Number.NaN,
    fisherConditionNumber: Number.POSITIVE_INFINITY,
    fisherEigenvalues: [],
    maxAbsCorrelation: 1,
    collinearPairs: [],
    identifiabilityVerdict: 'ill_conditioned_or_non_identifiable',
    canApplyOverrides: false,
    fittedParameters: [],
    lockedParameters: LOCKED_BIOLOGY_PARAMETERS,
    recommendedOverrides: [],
    baselineMetrics: { calibration: emptyMetrics, validation: emptyMetrics, all: emptyMetrics },
    calibratedMetrics: { calibration: emptyMetrics, validation: emptyMetrics, all: emptyMetrics },
    residuals: [],
    applicabilityDomain: null,
    warnings: [errorMessage],
    createdAt: new Date().toISOString(),
    datasetId: dataset.metadata.datasetId,
    datasetTitle: dataset.metadata.title,
    datasetProvenance: dataset.metadata.provenance,
  };
}

/**
 * Runs bounded, multi-start damped Levenberg-Marquardt calibration on an accepted polarization
 * ObservationDataset against the active L1/L2 engine, returning full Fisher identifiability,
 * exact Student-t 95% CIs, calibration vs held-out validation metrics, residuals, and domain.
 */
export function runBoundedCalibration(
  dataset: ObservationDataset,
  baseConfig: SimulationConfig,
  options: CalibrationOptions
): CalibrationReport {
  const { tier, splitStrategy, autoDropJLimO2 = true, maxIterations = 50, shouldAbort, onProgress } =
    options;

  if (baseConfig.fidelity === 'L0') {
    return makeFailedReport(
      dataset,
      tier,
      splitStrategy,
      'L0_UNSUPPORTED',
      'Calibration requires L1 or L2 electrochemical model (L0 is a material-independent linear circuit benchmark).'
    );
  }
  if (!dataset.accepted) {
    return makeFailedReport(
      dataset,
      tier,
      splitStrategy,
      'DATASET_REJECTED',
      'Cannot calibrate on a dataset with unresolved validation errors.'
    );
  }
  if (dataset.metadata.kind !== 'polarization') {
    return makeFailedReport(
      dataset,
      tier,
      splitStrategy,
      'NON_POLARIZATION_DATASET',
      'Tier 1A/1B electrochemical calibration applies strictly to polarization datasets (summary condition tables are for benchmark envelope comparison only).'
    );
  }

  const splitGroups = assignCalibrationValidationSplit(dataset.replicateGroups, splitStrategy);
  const calGroups = splitGroups.filter((g) => g.splitRole === 'calibration');
  const valGroups = splitGroups.filter((g) => g.splitRole === 'validation');

  const hasHalfCell =
    dataset.metadata.referenceElectrode !== 'none' &&
    calGroups.filter(
      (g) => g.anodePotentialMeanSheV !== undefined && g.cathodePotentialMeanSheV !== undefined
    ).length >= 4;

  if (tier === 'tier_1b_half_cell' && !hasHalfCell) {
    return makeFailedReport(
      dataset,
      tier,
      splitStrategy,
      'MISSING_HALF_CELL_DATA',
      'Tier 1B half-cell calibration requires mapped anode & cathode potentials against a declared reference electrode on >= 4 calibration loads.'
    );
  }

  // Determine identifiable parameter subset
  const warnings: string[] = [];
  let autoDropped = false;
  let paramIds: CalibrationParameterId[];
  if (tier === 'tier_1b_half_cell') {
    const hasKnee = detectHighCurrentKnee(calGroups, dataset.metadata, baseConfig);
    if (!hasKnee && autoDropJLimO2) {
      autoDropped = true;
      paramIds = ['log10_cathode_i0', 'log10_anode_i0', 'cathode_contact_ohm'];
      warnings.push(
        'No clear high-current O₂ transport knee detected; j_lim,O₂ kept fixed at catalog value to preserve identifiability.'
      );
    } else {
      paramIds = ['log10_cathode_i0', 'log10_anode_i0', 'cathode_contact_ohm', 'cathode_jlim_o2'];
    }
  } else {
    const hasKnee = detectHighCurrentKnee(calGroups, dataset.metadata, baseConfig);
    if (!hasKnee && autoDropJLimO2) {
      autoDropped = true;
      paramIds = ['log10_cathode_i0', 'cathode_contact_ohm'];
      warnings.push(
        'No high-current concentration knee detected; automatically switched to 2-parameter Tier 1A subset [log₁₀(i₀,c), R_contact].'
      );
    } else {
      paramIds = ['log10_cathode_i0', 'cathode_contact_ohm', 'cathode_jlim_o2'];
    }
  }

  // When a coated cathode formulation has zero catalyst loading (L_cat === 0), f_load(0) === 0 so only
  // the uncatalyzed carbon support contributes to ORR; log10(i0_c) has zero Jacobian and must be omitted.
  const cathodeMat = getCathodeMaterial(baseConfig.cathodeMaterialId);
  const isZeroLoadingCoated =
    cathodeMat.referenceLoadingMgPerCm2.value !== null &&
    cathodeMat.referenceLoadingMgPerCm2.value > 0 &&
    baseConfig.catalystLoadingMgPerCm2 !== null &&
    baseConfig.catalystLoadingMgPerCm2 <= 0;
  if (isZeroLoadingCoated && paramIds.includes('log10_cathode_i0')) {
    paramIds = paramIds.filter((id) => id !== 'log10_cathode_i0');
    warnings.push(
      `Coated cathode catalyst loading is 0 mg/cm² (f_load = 0, bare carbon support only); omitted structurally unidentifiable log₁₀(i₀,c) from calibration subset.`
    );
  }

  const m = paramIds.length;
  const includeHalfCellResiduals = tier === 'tier_1b_half_cell';
  const effectiveObsCount = includeHalfCellResiduals ? calGroups.length * 3 : calGroups.length;

  if (calGroups.length < m + 1 || effectiveObsCount < m + 2) {
    return makeFailedReport(
      dataset,
      tier,
      splitStrategy,
      'INSUFFICIENT_CALIBRATION_POINTS',
      `Need at least ${m + 1} calibration load points for ${m} fitted parameters (got ${calGroups.length}).`
    );
  }

  if (valGroups.length < 2) {
    warnings.push(
      `Only ${valGroups.length} held-out validation point(s); generalization uncertainty is high.`
    );
  }

  const paramDefs = paramIds.map((id) => CALIBRATION_PARAM_DEFS[id]);
  const bounds = paramDefs.map((d) => d.bounds);
  const initBaselineTheta = paramDefs.map((d) => d.fromConfig(baseConfig));
  const isCrossTopology = dataset.metadata.topology !== baseConfig.topology;
  if (isCrossTopology) {
    warnings.push(
      `Dataset topology (${dataset.metadata.topology}) differs from active session topology (${baseConfig.topology}); evaluated under matched ${dataset.metadata.topology} defaults and blocked from applying overrides to the active ${baseConfig.topology} session.`
    );
  }

  const baselineEval = evaluateDatasetAgainstConfig(splitGroups, dataset.metadata, baseConfig);

  const clampTheta = (th: readonly number[]): number[] =>
    th.map((v, k) => Math.min(bounds[k][1], Math.max(bounds[k][0], v)));

  // Precompute group configs & developed-reference states ONCE outside the LM loop
  const precomputedCal = precomputeGroupEvals(calGroups, dataset.metadata, baseConfig);
  const replacedPaths = new Set<string>(paramDefs.map((d) => d.overridePath));
  const baseKeptOverrides = (baseConfig.researchOverrides ?? []).filter((ov) => {
    const canon = resolveCanonicalOverridePath(ov.parameterPath) ?? ov.parameterPath;
    return !replacedPaths.has(canon);
  });

  // Residual vector and exact WLS weights on precomputed calibration points (zero redundant clone/validate!)
  const evalCalResiduals = (th: readonly number[]): { r: number[]; w: number[]; sse: number } => {
    const ov = buildOverridesFromTheta(paramDefs, th, 'Local calibration trial');
    const mergedOverrides = [...baseKeptOverrides, ...ov];
    const r: number[] = [];
    const w: number[] = [];
    let sse = 0;
    for (let i = 0; i < precomputedCal.length; i++) {
      const pre = precomputedCal[i];
      const g = pre.group;
      const out = evaluateCircuit(
        pre.refState,
        {
          ...pre.baseEvalCfg,
          researchOverrides: mergedOverrides,
        },
        undefined,
        {
          includeL2Profile: false,
          ...(pre.l2Workspace ? { l2Workspace: pre.l2Workspace } : {}),
        }
      );
      const rv = out.voltageV - g.voltageMeanV;
      r.push(rv);
      w.push(pre.wV);
      sse += pre.wV * rv * rv;

      if (
        includeHalfCellResiduals &&
        g.anodePotentialMeanSheV !== undefined &&
        g.cathodePotentialMeanSheV !== undefined
      ) {
        const rAn = out.anodeOperatingPotentialSheV - g.anodePotentialMeanSheV;
        const rCat = out.cathodeOperatingPotentialSheV - g.cathodePotentialMeanSheV;
        r.push(rAn, rCat);
        w.push(pre.wAn, pre.wCat);
        sse += pre.wAn * rAn * rAn + pre.wCat * rCat * rCat;
      }
    }
    return { r, w, sse };
  };

  // For L2 1D porous-anode FVM, warm-start cathode/contact parameters from a fast L1 pre-fit (~25 ms)
  // while ALWAYS starting `log10_anode_i0` from the L2 catalog baseline (SCI-01: never transfer L1 anode
  // kinetics into L2 porous anode!), plus a 2nd perturbed start to verify multimodality.
  const isL2 = baseConfig.fidelity === 'L2';
  const effectiveMaxIter = isL2 ? Math.min(maxIterations, 20) : maxIterations;
  const startFracsA = [0.28, 0.22, 0.25, 0.3];
  const startFracsB = [0.72, 0.55, 0.68, 0.72];
  let startPoints: number[][];
  if (isL2) {
    const l1WarmReport = runBoundedCalibration(
      dataset,
      { ...cloneConfig(baseConfig), fidelity: 'L1' },
      {
        tier: 'tier_1a_whole_cell',
        splitStrategy,
        autoDropJLimO2,
        maxIterations: 35,
        shouldAbort,
      }
    );
    const l2InitTheta = clampTheta(
      paramDefs.map((def, idx) => {
        if (def.id === 'log10_anode_i0') {
          return initBaselineTheta[idx];
        }
        return (
          (l1WarmReport.ok
            ? l1WarmReport.fittedParameters.find((fp) => fp.id === def.id)?.fittedValue
            : undefined) ?? initBaselineTheta[idx]
        );
      })
    );
    startPoints = [
      l2InitTheta,
      clampTheta(
        l2InitTheta.map((v, k) => {
          const span = bounds[k][1] - bounds[k][0];
          return v + (k % 2 === 0 ? 0.06 : -0.06) * span;
        })
      ),
    ];
  } else {
    startPoints = [
      clampTheta(initBaselineTheta),
      bounds.map(([lo, hi], k) => lo + startFracsA[k % startFracsA.length] * (hi - lo)),
      bounds.map(([lo, hi], k) => lo + startFracsB[k % startFracsB.length] * (hi - lo)),
    ];
  }

  interface SingleStartOutcome {
    theta: number[];
    sse: number;
    converged: boolean;
    iterations: number;
  }

  const outcomes: SingleStartOutcome[] = [];
  const totalStarts = startPoints.length;

  for (let sIdx = 0; sIdx < totalStarts; sIdx++) {
    if (shouldAbort?.()) {
      return makeFailedReport(
        dataset,
        tier,
        splitStrategy,
        'CANCELLED',
        'Calibration was cancelled.'
      );
    }

    let theta = [...startPoints[sIdx]];
    let cur = evalCalResiduals(theta);
    let lambda = 1e-2;
    let converged = false;
    let itersUsed = 0;

    onProgress?.({
      phase: 'optimizing',
      startIndex: sIdx + 1,
      totalStarts,
      iteration: 0,
      maxIterations: effectiveMaxIter,
      bestRmseMv: Math.sqrt(cur.sse / Math.max(1, cur.w.reduce((a, b) => a + b, 0))) * 1000,
    });

    for (let iter = 0; iter < effectiveMaxIter; iter++) {
      if (shouldAbort?.()) {
        return makeFailedReport(
          dataset,
          tier,
          splitStrategy,
          'CANCELLED',
          'Calibration was cancelled.'
        );
      }
      itersUsed = iter + 1;
      const nObs = cur.r.length;
      const J: number[][] = Array.from({ length: nObs }, () => new Array<number>(m).fill(0));

      // Forward-difference Jacobian during LM iterations (1 + m evals instead of 1 + 2m;
      // exact central-difference Jacobian is still computed at the optimum for Fisher κ_F & Student-t CIs!)
      for (let k = 0; k < m; k++) {
        const span = bounds[k][1] - bounds[k][0];
        const eps = 1e-4 * Math.max(1e-3, span);
        const stepForward = theta[k] + eps <= bounds[k][1];
        const tStep = [...theta];
        tStep[k] = stepForward
          ? Math.min(bounds[k][1], theta[k] + eps)
          : Math.max(bounds[k][0], theta[k] - eps);
        const delta = tStep[k] - theta[k];
        if (Math.abs(delta) < 1e-14) continue;
        const rStep = evalCalResiduals(tStep).r;
        for (let i = 0; i < nObs; i++) {
          J[i][k] = (rStep[i] - cur.r[i]) / delta;
        }
      }

      const JtWJ = Array.from({ length: m }, () => new Array<number>(m).fill(0));
      const JtWr = new Array<number>(m).fill(0);
      for (let i = 0; i < nObs; i++) {
        const wi = cur.w[i];
        for (let a = 0; a < m; a++) {
          JtWr[a] -= wi * J[i][a] * cur.r[i];
          for (let b = 0; b < m; b++) {
            JtWJ[a][b] += wi * J[i][a] * J[i][b];
          }
        }
      }

      let acceptedStep = false;
      const maxDampTries = isL2 ? 5 : 8;
      for (let dampTry = 0; dampTry < maxDampTries; dampTry++) {
        const damped = JtWJ.map((row, a) =>
          row.map((v, b) => (a === b ? v + lambda * Math.max(1e-6, v) : v))
        );
        const step = solveLinearNxN(damped, JtWr);
        if (!step) {
          lambda = Math.min(1e7, lambda * 10);
          continue;
        }
        const cand = clampTheta(theta.map((v, k) => v + step[k]));
        const maxScaledStep = Math.max(
          ...cand.map((v, k) => Math.abs(v - theta[k]) / Math.max(1e-9, bounds[k][1] - bounds[k][0]))
        );
        const candEval = evalCalResiduals(cand);
        if (candEval.sse < cur.sse) {
          const relDrop = (cur.sse - candEval.sse) / Math.max(1e-15, cur.sse);
          theta = cand;
          cur = candEval;
          lambda = Math.max(1e-7, lambda * 0.3);
          acceptedStep = true;
          if (relDrop < (isL2 ? 1e-7 : 1e-10) || maxScaledStep < (isL2 ? 1e-4 : 1e-6)) {
            converged = true;
          }
          break;
        }
        if (
          maxScaledStep < (isL2 ? 1e-5 : 1e-7) &&
          candEval.sse <= cur.sse * (1 + 1e-12)
        ) {
          acceptedStep = true;
          converged = true;
          break;
        }
        lambda = Math.min(1e7, lambda * 5);
      }

      if (iter % 5 === 0 || converged) {
        onProgress?.({
          phase: 'optimizing',
          startIndex: sIdx + 1,
          totalStarts,
          iteration: itersUsed,
          maxIterations: effectiveMaxIter,
          bestRmseMv: Math.sqrt(cur.sse / Math.max(1, cur.w.reduce((a, b) => a + b, 0))) * 1000,
        });
      }

      // A stalled LM step at lambda_max is NOT converged (SCI-06)
      if (converged || (!acceptedStep && lambda >= 1e7)) {
        break;
      }
    }

    outcomes.push({ theta, sse: cur.sse, converged, iterations: itersUsed });
  }

  outcomes.sort((a, b) => a.sse - b.sse);
  const best = outcomes[0];

  // Check multi-start consistency (flag multimodal optimum if similar cost but >5% bound divergence)
  let multimodalWarning = false;
  for (let i = 1; i < outcomes.length; i++) {
    const alt = outcomes[i];
    if (alt.sse <= best.sse * 1.02) {
      const maxRelDiff = Math.max(
        ...best.theta.map(
          (v, k) => Math.abs(v - alt.theta[k]) / Math.max(1e-9, bounds[k][1] - bounds[k][0])
        )
      );
      if (maxRelDiff > 0.05) {
        multimodalWarning = true;
      }
    }
  }
  if (multimodalWarning) {
    warnings.push(
      'Multi-start check found distinct parameter combinations with nearly identical residual error (multimodal/flat valley).'
    );
  }

  // Exact Fisher identifiability & Student-t 95% CI at best optimum
  const probes: CustomParameterProbe[] = paramDefs.map((def, idx) => ({
    symbol: def.symbol,
    bounds: def.bounds,
    value: best.theta[idx],
    applyToConfig: (cfg, val) => {
      const ov = buildOverridesFromTheta([def], [val], 'Fisher probe');
      return mergeOverridesIntoConfig(cfg, ov);
    },
  }));

  const ident = evaluateParameterSubsetIdentifiability(
    calGroups,
    dataset.metadata,
    baseConfig,
    probes,
    includeHalfCellResiduals
  );

  const fittedParameters: FittedParameterEstimate[] = paramDefs.map((def, k) => {
    const val = best.theta[k];
    const span = def.bounds[1] - def.bounds[0];
    const se = ident.standardErrors[k];
    const halfW =
      Number.isFinite(se) && Number.isFinite(ident.studentTCritical95)
        ? ident.studentTCritical95 * se
        : Number.NaN;
    return {
      id: def.id,
      overridePath: def.overridePath,
      symbol: def.symbol,
      unit: def.unit,
      physicalUnit: def.physicalUnit,
      initialValue: initBaselineTheta[k],
      fittedValue: val,
      fittedPhysicalValue: def.toPhysical(val),
      lowerBound: def.bounds[0],
      upperBound: def.bounds[1],
      standardError: se,
      ci95HalfWidth: halfW,
      ci95Lower: Number.isFinite(halfW) ? val - halfW : Number.NaN,
      ci95Upper: Number.isFinite(halfW) ? val + halfW : Number.NaN,
      hitLowerBound: val - def.bounds[0] <= 1e-3 * span,
      hitUpperBound: def.bounds[1] - val <= 1e-3 * span,
    };
  });

  if (fittedParameters.some((p) => p.hitLowerBound || p.hitUpperBound)) {
    warnings.push(
      'One or more fitted parameters reached their physical box bound; inspect model assumptions or data normalization.'
    );
  }
  if (!best.converged) {
    warnings.push(
      'Levenberg–Marquardt optimizer did not converge within the iteration/damping budget; calibrated overrides are blocked from auto-application.'
    );
  }
  if (ident.verdict === 'ill_conditioned_or_non_identifiable') {
    warnings.push(
      `Fisher matrix ill-conditioned (κ_F = ${Number.isFinite(ident.fisherConditionNumber) ? ident.fisherConditionNumber.toExponential(2) : '∞'}); calibrated overrides are blocked from auto-application.`
    );
  }

  const sourceDesc = `Local ${tier === 'tier_1b_half_cell' ? 'Tier 1B' : 'Tier 1A'} calibration (${dataset.metadata.title}, κ_F=${Number.isFinite(ident.fisherConditionNumber) ? ident.fisherConditionNumber.toFixed(1) : 'Inf'})`;
  const recommendedOverrides = buildOverridesFromTheta(paramDefs, best.theta, sourceDesc);
  const calibratedConfig = mergeOverridesIntoConfig(baseConfig, recommendedOverrides);

  const calibratedEval = evaluateDatasetAgainstConfig(
    splitGroups,
    dataset.metadata,
    calibratedConfig
  );
  const valR2V = calibratedEval.validation.r2V;
  const weakValidationWarning =
    calibratedEval.validation.n >= 2 &&
    ((valR2V !== null && Number.isFinite(valR2V) && valR2V < 0.5) ||
      calibratedEval.validation.rmseV >
        Math.max(0.05, 2.5 * Math.max(0.005, calibratedEval.calibration.rmseV)));
  if (weakValidationWarning) {
    const r2Str = valR2V !== null && Number.isFinite(valR2V) ? valR2V.toFixed(2) : 'N/A';
    warnings.push(
      `Weak held-out validation fit (R²_V = ${r2Str}, RMSE_V = ${(calibratedEval.validation.rmseV * 1000).toFixed(1)} mV vs calibration ${(calibratedEval.calibration.rmseV * 1000).toFixed(1)} mV); do not interpret fitted overrides as predictive outside this dataset.`
    );
  }
  const applicabilityDomain = buildApplicabilityDomain(
    calGroups,
    dataset.metadata,
    calibratedConfig,
    dataset.contentHash
  );

  const lockedParameters: LockedParameterNotice[] = [
    ...(tier === 'tier_1a_whole_cell'
      ? [
          {
            parameterId: 'anode.exchangeCurrentDensityApm2',
            symbol: 'i₀,a',
            reasonCode: 'needs_half_cell_reference' as const,
          },
        ]
      : []),
    ...LOCKED_BIOLOGY_PARAMETERS,
  ];

  onProgress?.({
    phase: 'done',
    startIndex: totalStarts,
    totalStarts,
    iteration: best.iterations,
    maxIterations,
    bestRmseMv: calibratedEval.calibration.rmseV * 1000,
  });

  return {
    ok: true,
    tier,
    splitStrategyUsed: splitStrategy,
    autoDroppedJLimO2: autoDropped,
    multiStartCount: totalStarts,
    multimodalWarning,
    converged: best.converged,
    iterations: best.iterations,
    degreesOfFreedom: ident.degreesOfFreedom,
    studentTCritical95: ident.studentTCritical95,
    fisherConditionNumber: ident.fisherConditionNumber,
    fisherEigenvalues: ident.fisherEigenvalues,
    maxAbsCorrelation: ident.maxAbsCorrelation,
    collinearPairs: ident.collinearPairs,
    identifiabilityVerdict: ident.verdict,
    canApplyOverrides:
      best.converged &&
      ident.verdict !== 'ill_conditioned_or_non_identifiable' &&
      !isCrossTopology,
    weakValidationWarning,
    calibratedConfigSignature: buildCalibrationConfigSignature(baseConfig),
    fittedParameters,
    lockedParameters,
    recommendedOverrides,
    baselineMetrics: {
      calibration: baselineEval.calibration,
      validation: baselineEval.validation,
      all: baselineEval.all,
    },
    calibratedMetrics: {
      calibration: calibratedEval.calibration,
      validation: calibratedEval.validation,
      all: calibratedEval.all,
    },
    residuals: calibratedEval.residuals,
    applicabilityDomain,
    warnings,
    createdAt: new Date().toISOString(),
    datasetId: dataset.metadata.datasetId,
    datasetTitle: dataset.metadata.title,
    datasetProvenance: dataset.metadata.provenance,
  };
}

/**
 * Builds a reproducible JSON calibration manifest preserving local privacy (rawRows excluded
 * by default unless includeRawObservations === true).
 */
export function buildCalibrationExportManifest(
  baseConfig: SimulationConfig,
  dataset: ObservationDataset,
  report: CalibrationReport,
  includeRawObservations = false
): CalibrationExportManifest {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    manifestType: 'mfc-lab-calibration-report',
    exportedAt: new Date().toISOString(),
    includeRawObservations,
    baseConfig: cloneConfig(baseConfig),
    datasetMetadata: dataset.metadata,
    report,
    ...(includeRawObservations ? { rawRows: dataset.rawRows } : {}),
  };
}

export function buildCalibrationConfigSignature(config: SimulationConfig): string {
  return [
    config.topology,
    config.fidelity,
    config.anodeMaterialId,
    config.cathodeMaterialId,
    config.surfaceTreatmentId,
    config.membraneMaterialId,
    config.membraneThicknessM ?? 'ref',
    config.gdlId,
    config.catalystLoadingMgPerCm2 ?? 'null',
    config.microbeId,
    config.substrateType,
    config.anodeThicknessM.toFixed(6),
    config.anodeThicknessState ?? 'wet_uncompressed',
    config.anodeActiveFaces,
    config.anodeCollectorGeometry,
    config.gapConvention,
    config.electrodeSpacingM.toFixed(5),
    config.anodeAreaM2.toFixed(6),
    config.cathodeAreaM2.toFixed(6),
    config.anodeVolumeM3.toExponential(4),
    config.temperatureK.toFixed(2),
    config.ph.toFixed(2),
    config.catholytePh.toFixed(2),
    config.electrolyteConductivitySPerM.toFixed(4),
    config.conductivityBasis,
    config.initialCodKgPerM3.toFixed(4),
    (config.airSideOxygenMoleFraction ?? 0.2095).toFixed(4),
    (config.airSideRelativeHumidity ?? 0.5).toFixed(3),
    String(config.deriveInternalResistance),
    config.internalResistanceOhm.toFixed(4),
  ].join('|');
}

export function isCalibrationReportStaleForConfig(
  report: CalibrationReport | null,
  config: SimulationConfig
): boolean {
  if (!report || !report.ok) return false;
  if (report.applicabilityDomain) {
    if (
      report.applicabilityDomain.topology !== config.topology ||
      report.applicabilityDomain.fidelity !== config.fidelity
    ) {
      return true;
    }
  }
  if (
    report.calibratedConfigSignature &&
    report.calibratedConfigSignature !== buildCalibrationConfigSignature(config)
  ) {
    return true;
  }
  return false;
}

/**
 * Evaluates a published matched literature condition benchmark (`summary_condition_table`)
 * against the active simulation engine at each condition's matched geometry and materials.
 */
export function evaluatePublishedLiteratureBenchmark(
  benchmark: PublishedLiteratureBenchmark,
  baseConfig: SimulationConfig
): PublishedBenchmarkEvaluation {
  const rows: PublishedBenchmarkConditionResult[] = [];
  const powerErrors: number[] = [];

  for (const cond of benchmark.conditions) {
    const condCfg: SimulationConfig = {
      ...cloneConfig(baseConfig),
      ...cond.configPatch,
      // Respect user fidelity unless benchmark condition explicitly requires L2 or active is L0
      fidelity:
        baseConfig.fidelity === 'L0'
          ? 'L0'
          : (cond.configPatch.fidelity ?? baseConfig.fidelity),
      geometry: {
        ...baseConfig.geometry,
        ...(cond.configPatch.geometry ?? {}),
      },
      // Published literature baseline benchmarks remain strictly independent of session-local overrides
      researchOverrides: undefined,
      // ...and of the session's separator thickness (benchmarks use the catalogue reference unless
      // the condition itself specifies one), so a user-adjusted Nafion cannot leak into published rows.
      membraneThicknessM: cond.configPatch.membraneThicknessM ?? null,
    };

    const refState = createDevelopedReferenceState(condCfg);
    const sweep = computePolarizationCurve(refState, condCfg);
    const analysis = analyzePolarizationCurve(refState, condCfg, sweep);
    const peakCfg: SimulationConfig = {
      ...condCfg,
      externalResistanceOhm: analysis.optimalResistanceOhm ?? condCfg.externalResistanceOhm,
    };
    const peakSnap = buildSnapshot(refState, peakCfg, 'reference');
    const o2Trans = computeCathodeO2Transport(peakCfg);

    const predictedMaxPowerMWPerM2 =
      benchmark.areaBasis === 'cathode_projected'
        ? peakSnap.cathodePowerDensityMWPerM2
        : peakSnap.powerDensityMWPerM2;
    const powerErrorMWPerM2 =
      cond.reportedMaxPowerMWPerM2 !== null
        ? predictedMaxPowerMWPerM2 - cond.reportedMaxPowerMWPerM2
        : null;
    if (powerErrorMWPerM2 !== null) {
      powerErrors.push(powerErrorMWPerM2);
    }

    rows.push({
      conditionId: cond.conditionId,
      labelEn: cond.labelEn,
      labelPl: cond.labelPl,
      reportedMaxPowerMWPerM2: cond.reportedMaxPowerMWPerM2,
      reportedMaxPowerSdMWPerM2: cond.reportedMaxPowerSdMWPerM2,
      predictedMaxPowerMWPerM2,
      powerErrorMWPerM2,
      reportedVolumetricPowerWPerM3: cond.reportedVolumetricPowerWPerM3,
      predictedVolumetricPowerWPerM3: peakSnap.volumetricPowerDensityWPerM3,
      reportedCePct: cond.reportedCePct,
      predictedCePct: peakSnap.outputs.instantaneousCe * 100,
      reportedKO2MPerS: cond.reportedKO2MPerS,
      predictedKO2MPerS: o2Trans.kCrossoverMPerS,
      evaluatedFidelity: condCfg.fidelity,
    });
  }

  const matchedPowerCount = powerErrors.length;
  const maePowerMWPerM2 =
    matchedPowerCount > 0
      ? powerErrors.reduce((s, e) => s + Math.abs(e), 0) / matchedPowerCount
      : null;
  const rmsePowerMWPerM2 =
    matchedPowerCount > 0
      ? Math.sqrt(powerErrors.reduce((s, e) => s + e * e, 0) / matchedPowerCount)
      : null;

  return {
    benchmarkId: benchmark.id,
    doi: benchmark.doi,
    provenance: benchmark.provenance,
    rows,
    matchedPowerCount,
    maePowerMWPerM2,
    rmsePowerMWPerM2,
  };
}
