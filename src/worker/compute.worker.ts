import {
  buildSweep1DGrid,
  buildSweep2DGrids,
  type ControlledMatrixRequest,
  type ControlledMatrixResult,
  type ControlledMatrixRow,
  createDualCaseChunkStepper,
  evaluateControlledMatrixRow,
  evaluateSweep1DPoint,
  evaluateSweep2DCell,
  finalizeSweep1DResult,
  finalizeSweep2DResult,
  finalizeSyncDualCompareResult,
  type Sweep1DPoint,
  type Sweep1DRequest,
  type Sweep1DResult,
  type Sweep2DCell,
  type Sweep2DRequest,
  type Sweep2DResult,
  type SweepAxisId,
  type SweepDynamicHorizonDays,
  type SyncDualCompareRequest,
  type SyncDualCompareResult,
} from '../simulation/sweeps.ts';
import {
  createMulberry32,
  createUncertaintySampleAccumulator,
  evaluateUncertaintySampleInto,
  extractSourcedUncertaintyParameters,
  finalizeUncertaintyAnalysis,
  generateLatinHypercube,
  UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
  UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
  type UncertaintyAnalysisRequest,
  type UncertaintyAnalysisResult,
} from '../simulation/uncertainty.ts';
import { analyzePolarizationCurve } from '../simulation/analytics.ts';
import {
  buildGroupEvaluationConfig,
  type CalibrationProgress,
  type CalibrationReport,
  type CalibrationTier,
  evaluateDatasetAgainstConfig,
  evaluatePublishedLiteratureBenchmark,
  type PublishedBenchmarkEvaluation,
  runBoundedCalibration,
} from '../simulation/calibration.ts';
import {
  computePolarizationCurve,
  createDevelopedReferenceState,
  DEFAULT_L2_MESH_NODES,
  evaluateCircuit,
  resolveCanonicalOverridePath,
  resolveElectrodeAreas,
} from '../simulation/engine.ts';
import { createL2Workspace } from '../simulation/l2PorousAnode.ts';
import type {
  ObservationDataset,
  ReplicateGroup,
  SplitStrategy,
} from '../simulation/experimentalData.ts';
import type { PublishedLiteratureBenchmark } from '../data/benchmarks/publishedBenchmarks.ts';
import type {
  InoculumConditionId,
  PolarizationPoint,
  SimulationConfig,
} from '../simulation/types.ts';

type DatasetEvaluationResult = ReturnType<typeof evaluateDatasetAgainstConfig>;

export interface ValidationPreviewRequest {
  readonly config: SimulationConfig;
  readonly isL0: boolean;
  readonly activeDataset: ObservationDataset | null;
  readonly splitGroups: readonly ReplicateGroup[];
  readonly calibrationReport: CalibrationReport | null;
  readonly selectedBenchmark: PublishedLiteratureBenchmark | null;
}

export interface ValidationPreviewResult {
  readonly liveDatasetEvaluation:
    | (DatasetEvaluationResult & { readonly predictedCurve: readonly PolarizationPoint[] })
    | null;
  readonly benchmarkEvaluation: PublishedBenchmarkEvaluation | null;
}

export type ComputeJobKind =
  | 'sweep1d'
  | 'sweep2d'
  | 'batchMatrix'
  | 'uncertainty'
  | 'syncDual';

export type ComputeWorkerCommand =
  | { type: 'runSweep1D'; jobId: number; request: Sweep1DRequest<SweepAxisId> }
  | { type: 'runSweep2D'; jobId: number; request: Sweep2DRequest<SweepAxisId, SweepAxisId> }
  | { type: 'runControlledBatchMatrix'; jobId: number; request: ControlledMatrixRequest }
  | { type: 'runUncertainty'; jobId: number; request: UncertaintyAnalysisRequest }
  | { type: 'runSyncDualCompare'; jobId: number; request: SyncDualCompareRequest }
  | {
      type: 'runExperimentalCalibration';
      jobId: number;
      dataset: ObservationDataset;
      baseConfig: SimulationConfig;
      tier: CalibrationTier;
      splitStrategy: SplitStrategy;
      autoDropJLimO2?: boolean;
      maxIterations?: number;
    }
  | { type: 'evaluateValidationPreview'; jobId: number; request: ValidationPreviewRequest }
  | { type: 'cancelJob'; jobId: number };

export type ComputeWorkerMessage =
  | { type: 'progress'; jobId: number; kind: ComputeJobKind; completed: number; total: number }
  | { type: 'result'; jobId: number; kind: 'sweep1d'; result: Sweep1DResult<SweepAxisId> }
  | { type: 'result'; jobId: number; kind: 'sweep2d'; result: Sweep2DResult<SweepAxisId, SweepAxisId> }
  | { type: 'result'; jobId: number; kind: 'batchMatrix'; result: ControlledMatrixResult }
  | { type: 'result'; jobId: number; kind: 'uncertainty'; result: UncertaintyAnalysisResult }
  | { type: 'result'; jobId: number; kind: 'syncDual'; result: SyncDualCompareResult }
  | { type: 'calibrationProgress'; jobId: number; progress: CalibrationProgress }
  | { type: 'calibrationResult'; jobId: number; report: CalibrationReport }
  | { type: 'validationPreviewResult'; jobId: number; result: ValidationPreviewResult }
  | { type: 'cancelled'; jobId: number }
  | { type: 'error'; jobId: number; message: string };

const MAX_PENDING_PRE_CANCELLATIONS = 64;
const cancelledJobs = new Set<number>();
let highestSeenJobId = 0;
let activeJobId: number | null = null;
let activeTimer: ReturnType<typeof setTimeout> | null = null;

/** Diagnostic accessor for verifying bounded/zero-tombstone cancellation memory in unit tests. */
export function getPendingCancellationCount(): number {
  return cancelledJobs.size;
}

function clearActiveTimer(): void {
  if (activeTimer !== null) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
}

function isCancelled(jobId: number): boolean {
  return cancelledJobs.has(jobId) || activeJobId !== jobId;
}

function post(msg: ComputeWorkerMessage): void {
  self.postMessage(msg);
}

function completeJob(jobId: number): void {
  cancelledJobs.delete(jobId);
  if (activeJobId === jobId) {
    activeJobId = null;
  }
}

function finishCancelled(jobId: number): void {
  completeJob(jobId);
  post({ type: 'cancelled', jobId });
}

function pruneStalePreCancellations(seenUpTo: number): void {
  for (const id of cancelledJobs) {
    if (id <= seenUpTo) {
      cancelledJobs.delete(id);
    }
  }
}

function recordFuturePreCancellation(jobId: number): void {
  if (cancelledJobs.has(jobId)) return;
  while (cancelledJobs.size >= MAX_PENDING_PRE_CANCELLATIONS) {
    const oldest = cancelledJobs.values().next().value;
    if (oldest === undefined) break;
    cancelledJobs.delete(oldest);
  }
  cancelledJobs.add(jobId);
}

function runChunkedSweep1D(jobId: number, request: Sweep1DRequest<SweepAxisId>): void {
  const t0 = Date.now();
  const { grid, spacing } = buildSweep1DGrid(request);
  const chunkSize = request.mode === 'dynamic' || request.baseConfig.fidelity === 'L2' ? 1 : 4;
  const points: Sweep1DPoint[] = [];
  let cursor = 0;

  const stepChunk = () => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      const end = Math.min(grid.length, cursor + chunkSize);
      for (; cursor < end; cursor++) {
        points.push(evaluateSweep1DPoint(request, grid[cursor], cursor));
      }
      post({ type: 'progress', jobId, kind: 'sweep1d', completed: cursor, total: grid.length });

      if (cursor < grid.length) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const result = finalizeSweep1DResult(request, spacing, points, false, Date.now() - t0);
      completeJob(jobId);
      post({ type: 'result', jobId, kind: 'sweep1d', result });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

function runChunkedSweep2D(
  jobId: number,
  request: Sweep2DRequest<SweepAxisId, SweepAxisId>
): void {
  const t0 = Date.now();
  const { xValues, yValues } = buildSweep2DGrids(request);
  const total = xValues.length * yValues.length;
  const chunkSize =
    request.baseConfig.fidelity === 'L2' || request.metric === 'peakPowerMWPerM2' ? 2 : 10;
  const cells: Sweep2DCell[] = [];
  let cursor = 0;

  const stepChunk = () => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      const end = Math.min(total, cursor + chunkSize);
      for (; cursor < end; cursor++) {
        const yi = Math.floor(cursor / xValues.length);
        const xi = cursor % xValues.length;
        cells.push(evaluateSweep2DCell(request, xValues[xi], yValues[yi], xi, yi));
      }
      post({ type: 'progress', jobId, kind: 'sweep2d', completed: cursor, total });

      if (cursor < total) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const result = finalizeSweep2DResult(request, xValues, yValues, cells, false, Date.now() - t0);
      completeJob(jobId);
      post({ type: 'result', jobId, kind: 'sweep2d', result });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

function runChunkedBatchMatrix(jobId: number, request: ControlledMatrixRequest): void {
  const t0 = Date.now();
  const uniqueIds = Array.from(new Set(request.itemIds)).slice(0, 8);
  if (uniqueIds.length < 2) {
    activeJobId = null;
    post({
      type: 'error',
      jobId,
      message: 'Controlled batch matrix requires at least 2 distinct candidates.',
    });
    return;
  }

  const rows: ControlledMatrixRow[] = [];
  let cursor = 0;

  const stepChunk = () => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      rows.push(evaluateControlledMatrixRow(request, uniqueIds[cursor]));
      cursor += 1;
      post({ type: 'progress', jobId, kind: 'batchMatrix', completed: cursor, total: uniqueIds.length });

      if (cursor < uniqueIds.length) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(request.baseConfig);
      const result: ControlledMatrixResult = {
        category: request.category,
        rows,
        heldConstant: {
          topology: request.baseConfig.topology,
          fidelity: request.baseConfig.fidelity,
          externalResistanceOhm: request.baseConfig.externalResistanceOhm,
          temperatureK: request.baseConfig.temperatureK,
          ph: request.baseConfig.ph,
          anodeAreaM2,
          cathodeAreaM2,
          electrodeSpacingM: request.baseConfig.electrodeSpacingM,
          anodeThicknessM: request.baseConfig.anodeThicknessM,
          electrolyteConductivitySPerM: request.baseConfig.electrolyteConductivitySPerM,
          initialCodKgPerM3: request.baseConfig.initialCodKgPerM3,
          gdlId: request.baseConfig.gdlId,
          membraneMaterialId: request.baseConfig.membraneMaterialId,
          membraneThicknessM: request.baseConfig.membraneThicknessM ?? null,
          surfaceTreatmentId: request.baseConfig.surfaceTreatmentId,
        },
        controlledConditionsNotice:
          request.category === 'cathode'
            ? 'Strictly controlled comparison: geometry, spacing, anode, GDL, temperature, pH, conductivity, COD, and R_ext are held identical. Each coated catalyst uses its catalog reference loading L_ref (bare cathodes have L_cat=N/A).'
            : 'Strictly controlled comparison: all operating, geometry, electrolyte, and non-varied component parameters are held 100% identical across candidates.',
        includeDynamic: Boolean(request.includeDynamic),
        dynamicHorizonDays: request.includeDynamic ? (request.dynamicHorizonDays ?? 30) : null,
        aborted: false,
        elapsedMs: Date.now() - t0,
      };
      completeJob(jobId);
      post({ type: 'result', jobId, kind: 'batchMatrix', result });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

const LOW_LOAD_BASE_CHECK_OHM: readonly number[] = [2.5, 1.0, 0.5, 0.2];

function runChunkedUncertainty(jobId: number, request: UncertaintyAnalysisRequest): void {
  const t0 = Date.now();
  const sampleCount = Math.max(32, Math.min(160, Math.round(request.sampleCount)));
  const seed = Math.round(request.seed);
  const includeRibbon = request.includePolarizationRibbon ?? true;
  const audit = extractSourcedUncertaintyParameters(request.baseConfig);
  const baseState = createDevelopedReferenceState(request.baseConfig);
  const baseOut = evaluateCircuit(baseState, request.baseConfig, undefined, {
    includeL2Profile: false,
  });

  if (request.baseConfig.fidelity === 'L0' || audit.sampled.length === 0) {
    const emptyEnv = (baseline: number) => ({
      p10: baseline,
      p50: baseline,
      p90: baseline,
      min: baseline,
      max: baseline,
      baseline,
    });
    const result: UncertaintyAnalysisResult = {
      ok: false,
      unavailableReason:
        request.baseConfig.fidelity === 'L0'
          ? 'l0_no_catalog_parameters'
          : 'no_sourced_ranges_available',
      disclosureEn: UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
      disclosurePl: UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
      seed,
      sampleCount,
      completedSamples: 0,
      fidelity: request.baseConfig.fidelity,
      topology: request.baseConfig.topology,
      sampledParameters: [],
      excludedParameters: audit.excluded,
      kpis: {
        powerDensityMWPerM2: emptyEnv(baseOut.powerDensityWpm2 * 1000),
        peakPowerMWPerM2: null,
        voltageMv: emptyEnv(baseOut.voltageV * 1000),
        currentDensityApm2: emptyEnv(baseOut.currentDensityApm2),
        cePercent: emptyEnv(baseOut.instantaneousCe * 100),
        ohmicResistanceOhm: emptyEnv(baseOut.effectiveInternalResistanceOhm),
      },
      polarizationRibbon: [],
      spearmanSensitivity: [],
      aborted: false,
      elapsedMs: Date.now() - t0,
    };
    activeJobId = null;
    post({ type: 'result', jobId, kind: 'uncertainty', result });
    return;
  }

  const basePol = includeRibbon
    ? computePolarizationCurve(
        baseState,
        request.baseConfig,
        request.baseConfig.fidelity === 'L2' ? 12 : 24
      )
    : [];
  let basePeak: number | null =
    includeRibbon && basePol.length > 0
      ? analyzePolarizationCurve(baseState, request.baseConfig, basePol).peakPowerDensityMWpm2
      : null;
  if (includeRibbon && basePeak !== null) {
    for (const rLow of LOW_LOAD_BASE_CHECK_OHM) {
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

  const rng = createMulberry32(seed);
  const lhsUnit = generateLatinHypercube(sampleCount, audit.sampled.length, rng);
  const acc = createUncertaintySampleAccumulator(audit.sampled.length);
  const l2Workspace =
    request.baseConfig.fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;

  const chunkSize = request.baseConfig.fidelity === 'L2' ? 1 : 4;
  let cursor = 0;

  const stepChunk = () => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      const end = Math.min(sampleCount, cursor + chunkSize);
      for (; cursor < end; cursor++) {
        evaluateUncertaintySampleInto(
          request.baseConfig,
          audit.sampled,
          lhsUnit[cursor],
          includeRibbon,
          acc,
          l2Workspace
        );
      }

      post({ type: 'progress', jobId, kind: 'uncertainty', completed: cursor, total: sampleCount });

      if (cursor < sampleCount) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const result = finalizeUncertaintyAnalysis({
        baseConfig: request.baseConfig,
        baseState,
        baseOut,
        basePeak,
        audit,
        sampleCount,
        seed,
        includeRibbon,
        acc,
        aborted: false,
        elapsedMs: Date.now() - t0,
      });
      completeJob(jobId);
      post({ type: 'result', jobId, kind: 'uncertainty', result });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

/**
 * Truly chunked, preemptable Synchronized Dual Compare runner:
 * steps Case A then Case B one simulated day (dynamic) or one case (reference) per macrotask
 * so `cancelJob` aborts promptly without waiting for a monolithic 30-day dual run to finish.
 */
function runChunkedSyncDual(jobId: number, request: SyncDualCompareRequest): void {
  const t0 = Date.now();
  const durationDays: SweepDynamicHorizonDays = request.durationDays ?? 30;
  const initCond: InoculumConditionId = request.initialCondition ?? 'fresh';

  let stepperA: ReturnType<typeof createDualCaseChunkStepper>;
  let stepperB: ReturnType<typeof createDualCaseChunkStepper>;
  try {
    stepperA = createDualCaseChunkStepper(request.caseA, request.mode, durationDays, initCond);
    stepperB = createDualCaseChunkStepper(request.caseB, request.mode, durationDays, initCond);
  } catch (err) {
    activeJobId = null;
    post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    return;
  }

  const totalChunks = stepperA.totalChunks + stepperB.totalChunks;

  const stepChunk = () => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      if (!stepperA.isDone()) {
        stepperA.stepChunk();
      } else if (!stepperB.isDone()) {
        stepperB.stepChunk();
      }

      const completed = stepperA.completedChunks() + stepperB.completedChunks();
      post({ type: 'progress', jobId, kind: 'syncDual', completed, total: totalChunks });

      if (!stepperA.isDone() || !stepperB.isDone()) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const caseA = stepperA.finalize();
      if (isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }
      const caseB = stepperB.finalize();
      if (isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }

      const result = finalizeSyncDualCompareResult(
        request,
        caseA,
        caseB,
        durationDays,
        initCond,
        Date.now() - t0
      );
      completeJob(jobId);
      post({ type: 'result', jobId, kind: 'syncDual', result });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

function runOffThreadCalibration(
  jobId: number,
  dataset: ObservationDataset,
  baseConfig: SimulationConfig,
  tier: CalibrationTier,
  splitStrategy: SplitStrategy,
  autoDropJLimO2?: boolean,
  maxIterations?: number
): void {
  activeTimer = setTimeout(() => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      const report = runBoundedCalibration(dataset, baseConfig, {
        tier,
        splitStrategy,
        autoDropJLimO2,
        maxIterations,
        shouldAbort: () => isCancelled(jobId),
        onProgress: (progress) => {
          if (isCancelled(jobId)) return;
          post({ type: 'calibrationProgress', jobId, progress });
        },
      });
      if (isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }
      completeJob(jobId);
      post({ type: 'calibrationResult', jobId, report });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  }, 0);
}

function runOffThreadValidationPreview(jobId: number, request: ValidationPreviewRequest): void {
  activeTimer = setTimeout(() => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      let liveDatasetEvaluation: ValidationPreviewResult['liveDatasetEvaluation'] = null;
      const { activeDataset, splitGroups, config, calibrationReport, isL0, selectedBenchmark } =
        request;

      if (
        activeDataset &&
        activeDataset.accepted &&
        activeDataset.metadata.kind === 'polarization' &&
        splitGroups.length > 0
      ) {
        const primaryCond = splitGroups[0]?.conditionId;
        const primaryGroup = splitGroups.find((g) => g.conditionId === primaryCond);
        let evalConfigSource = config;
        if (
          calibrationReport &&
          calibrationReport.ok &&
          calibrationReport.recommendedOverrides.length > 0 &&
          !isL0
        ) {
          const ovPaths = new Set(
            calibrationReport.recommendedOverrides.map(
              (o) => resolveCanonicalOverridePath(o.parameterPath) ?? o.parameterPath
            )
          );
          const kept = (config.researchOverrides ?? []).filter((ov) => {
            const canon = resolveCanonicalOverridePath(ov.parameterPath) ?? ov.parameterPath;
            return !ovPaths.has(canon);
          });
          evalConfigSource = {
            ...config,
            researchOverrides: [...kept, ...calibrationReport.recommendedOverrides],
          };
        }
        const evalCfg = buildGroupEvaluationConfig(
          evalConfigSource,
          activeDataset.metadata,
          primaryGroup
        );
        const refState = createDevelopedReferenceState(evalCfg);
        const predictedCurve = computePolarizationCurve(refState, evalCfg);
        const evalRes = evaluateDatasetAgainstConfig(
          splitGroups,
          activeDataset.metadata,
          evalConfigSource
        );
        liveDatasetEvaluation = { predictedCurve, ...evalRes };
      }

      if (isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }

      const benchmarkEvaluation = selectedBenchmark
        ? evaluatePublishedLiteratureBenchmark(selectedBenchmark, config)
        : null;

      if (isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }

      completeJob(jobId);
      post({
        type: 'validationPreviewResult',
        jobId,
        result: { liveDatasetEvaluation, benchmarkEvaluation },
      });
    } catch (err) {
      completeJob(jobId);
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  }, 0);
}

self.onmessage = (event: MessageEvent<ComputeWorkerCommand>) => {
  const cmd = event.data;

  if (cmd.type === 'cancelJob') {
    if (activeJobId === cmd.jobId) {
      clearActiveTimer();
      finishCancelled(cmd.jobId);
      return;
    }
    // Issue #32: Never accumulate unbounded tombstones for already-completed, superseded,
    // or non-positive/duplicate job IDs. Only track bounded pre-cancellations for unseen future IDs.
    if (cmd.jobId > highestSeenJobId) {
      recordFuturePreCancellation(cmd.jobId);
    }
    return;
  }

  const wasPreCancelled = cancelledJobs.delete(cmd.jobId);
  if (cmd.jobId > highestSeenJobId) {
    highestSeenJobId = cmd.jobId;
    pruneStalePreCancellations(highestSeenJobId);
  }

  if (wasPreCancelled) {
    post({ type: 'cancelled', jobId: cmd.jobId });
    return;
  }

  // Starting a new compute job supersedes any prior in-flight compute job cleanly
  if (activeJobId !== null && activeJobId !== cmd.jobId) {
    const prevId = activeJobId;
    clearActiveTimer();
    finishCancelled(prevId);
  }

  activeJobId = cmd.jobId;

  switch (cmd.type) {
    case 'runSweep1D':
      runChunkedSweep1D(cmd.jobId, cmd.request);
      break;
    case 'runSweep2D':
      runChunkedSweep2D(cmd.jobId, cmd.request);
      break;
    case 'runControlledBatchMatrix':
      runChunkedBatchMatrix(cmd.jobId, cmd.request);
      break;
    case 'runUncertainty':
      runChunkedUncertainty(cmd.jobId, cmd.request);
      break;
    case 'runSyncDualCompare':
      runChunkedSyncDual(cmd.jobId, cmd.request);
      break;
    case 'runExperimentalCalibration':
      runOffThreadCalibration(
        cmd.jobId,
        cmd.dataset,
        cmd.baseConfig,
        cmd.tier,
        cmd.splitStrategy,
        cmd.autoDropJLimO2,
        cmd.maxIterations
      );
      break;
    case 'evaluateValidationPreview':
      runOffThreadValidationPreview(cmd.jobId, cmd.request);
      break;
  }
};
