import {
  buildGridValues,
  type ControlledMatrixRequest,
  type ControlledMatrixResult,
  type ControlledMatrixRow,
  evaluateControlledMatrixRow,
  evaluateSweep1DPoint,
  evaluateSweep2DCell,
  runSynchronizedDualCompare,
  SWEEP_PARAMETER_SPECS,
  type Sweep1DPoint,
  type Sweep1DRequest,
  type Sweep1DResult,
  type Sweep2DCell,
  type Sweep2DRequest,
  type Sweep2DResult,
  type SyncDualCompareRequest,
  type SyncDualCompareResult,
} from '../simulation/sweeps.ts';
import {
  buildUncertaintySampleConfig,
  computeQuantile,
  computeSpearmanRankCorrelation,
  createMulberry32,
  extractSourcedUncertaintyParameters,
  generateLatinHypercube,
  mapUnitToSourcedSample,
  type PolarizationRibbonPoint,
  type SpearmanSensitivityEntry,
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
  evaluateCircuit,
  resolveCanonicalOverridePath,
  resolveElectrodeAreas,
} from '../simulation/engine.ts';
import type {
  ObservationDataset,
  ReplicateGroup,
  SplitStrategy,
} from '../simulation/experimentalData.ts';
import type { PublishedLiteratureBenchmark } from '../data/benchmarks/publishedBenchmarks.ts';
import type { PolarizationPoint, SimulationConfig } from '../simulation/types.ts';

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
  | { type: 'runSweep1D'; jobId: number; request: Sweep1DRequest }
  | { type: 'runSweep2D'; jobId: number; request: Sweep2DRequest }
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
  | { type: 'result'; jobId: number; kind: 'sweep1d'; result: Sweep1DResult }
  | { type: 'result'; jobId: number; kind: 'sweep2d'; result: Sweep2DResult }
  | { type: 'result'; jobId: number; kind: 'batchMatrix'; result: ControlledMatrixResult }
  | { type: 'result'; jobId: number; kind: 'uncertainty'; result: UncertaintyAnalysisResult }
  | { type: 'result'; jobId: number; kind: 'syncDual'; result: SyncDualCompareResult }
  | { type: 'calibrationProgress'; jobId: number; progress: CalibrationProgress }
  | { type: 'calibrationResult'; jobId: number; report: CalibrationReport }
  | { type: 'validationPreviewResult'; jobId: number; result: ValidationPreviewResult }
  | { type: 'cancelled'; jobId: number }
  | { type: 'error'; jobId: number; message: string };

const cancelledJobs = new Set<number>();
let activeJobId: number | null = null;
let activeTimer: ReturnType<typeof setTimeout> | null = null;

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

function finishCancelled(jobId: number): void {
  cancelledJobs.delete(jobId);
  if (activeJobId === jobId) {
    activeJobId = null;
  }
  post({ type: 'cancelled', jobId });
}

function runChunkedSweep1D(jobId: number, request: Sweep1DRequest): void {
  const t0 = Date.now();
  const spec = SWEEP_PARAMETER_SPECS[request.parameterId];
  const steps = Math.max(2, Math.min(41, Math.round(request.steps)));
  const spacing = request.spacing ?? spec.recommendedSpacing;
  const lo = Math.max(spec.hardMin, Math.min(spec.hardMax, request.min));
  const hi = Math.max(spec.hardMin, Math.min(spec.hardMax, request.max));
  const grid = buildGridValues(lo, hi, steps, spacing);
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

      let bestFixedPowerPoint: Sweep1DPoint | null = null;
      let bestPeakPowerPoint: Sweep1DPoint | null = null;
      for (const pt of points) {
        if (!bestFixedPowerPoint || pt.powerDensityMWPerM2 > bestFixedPowerPoint.powerDensityMWPerM2) {
          bestFixedPowerPoint = pt;
        }
        if (
          pt.peakPowerMWPerM2 !== null &&
          (!bestPeakPowerPoint || (bestPeakPowerPoint.peakPowerMWPerM2 ?? -1) < pt.peakPowerMWPerM2)
        ) {
          bestPeakPowerPoint = pt;
        }
      }

      const result: Sweep1DResult = {
        parameterId: request.parameterId,
        mode: request.mode,
        spacing,
        dynamicHorizonDays: request.mode === 'dynamic' ? (request.dynamicHorizonDays ?? 30) : null,
        initialCondition: request.mode === 'dynamic' ? (request.initialCondition ?? 'fresh') : null,
        fidelity: request.baseConfig.fidelity,
        topology: request.baseConfig.topology,
        points,
        bestFixedPowerPoint,
        bestPeakPowerPoint,
        aborted: false,
        elapsedMs: Date.now() - t0,
      };
      activeJobId = null;
      post({ type: 'result', jobId, kind: 'sweep1d', result });
    } catch (err) {
      activeJobId = null;
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

function runChunkedSweep2D(jobId: number, request: Sweep2DRequest): void {
  const t0 = Date.now();
  const xSpec = SWEEP_PARAMETER_SPECS[request.xParam];
  const ySpec = SWEEP_PARAMETER_SPECS[request.yParam];
  const xSteps = Math.max(2, Math.min(15, Math.round(request.xSteps)));
  const ySteps = Math.max(2, Math.min(15, Math.round(request.ySteps)));
  const xValues = buildGridValues(
    Math.max(xSpec.hardMin, Math.min(xSpec.hardMax, request.xMin)),
    Math.max(xSpec.hardMin, Math.min(xSpec.hardMax, request.xMax)),
    xSteps,
    request.xSpacing ?? xSpec.recommendedSpacing
  );
  const yValues = buildGridValues(
    Math.max(ySpec.hardMin, Math.min(ySpec.hardMax, request.yMin)),
    Math.max(ySpec.hardMin, Math.min(ySpec.hardMax, request.yMax)),
    ySteps,
    request.ySpacing ?? ySpec.recommendedSpacing
  );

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

      let minMetric = Number.POSITIVE_INFINITY;
      let maxMetric = Number.NEGATIVE_INFINITY;
      let optimalCell: Sweep2DCell | null = null;
      const minimizeMetric = request.metric === 'ohmicLossMv';
      for (const cell of cells) {
        if (cell.metricValue < minMetric) minMetric = cell.metricValue;
        if (cell.metricValue > maxMetric) maxMetric = cell.metricValue;
        if (
          !optimalCell ||
          (minimizeMetric
            ? cell.metricValue < optimalCell.metricValue
            : cell.metricValue > optimalCell.metricValue)
        ) {
          optimalCell = cell;
        }
      }

      const result: Sweep2DResult = {
        xParam: request.xParam,
        yParam: request.yParam,
        metric: request.metric,
        xValues,
        yValues,
        xDisplayValues: xValues.map((v) => xSpec.toDisplay(v)),
        yDisplayValues: yValues.map((v) => ySpec.toDisplay(v)),
        cells,
        minMetric: Number.isFinite(minMetric) ? minMetric : 0,
        maxMetric: Number.isFinite(maxMetric) ? maxMetric : 0,
        optimalCell,
        fidelity: request.baseConfig.fidelity,
        topology: request.baseConfig.topology,
        aborted: false,
        elapsedMs: Date.now() - t0,
      };
      activeJobId = null;
      post({ type: 'result', jobId, kind: 'sweep2d', result });
    } catch (err) {
      activeJobId = null;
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
      activeJobId = null;
      post({ type: 'result', jobId, kind: 'batchMatrix', result });
    } catch (err) {
      activeJobId = null;
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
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

function summarizeQ(values: readonly number[], baseline: number) {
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

function runChunkedUncertainty(jobId: number, request: UncertaintyAnalysisRequest): void {
  const t0 = Date.now();
  const sampleCount = Math.max(32, Math.min(160, Math.round(request.sampleCount)));
  const seed = Math.round(request.seed);
  const includeRibbon = request.includePolarizationRibbon ?? true;
  const audit = extractSourcedUncertaintyParameters(request.baseConfig);
  const baseState = createDevelopedReferenceState(request.baseConfig);
  const baseOut = evaluateCircuit(baseState, request.baseConfig);

  if (request.baseConfig.fidelity === 'L0' || audit.sampled.length === 0) {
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
        powerDensityMWPerM2: summarizeQ([], baseOut.powerDensityWpm2 * 1000),
        peakPowerMWPerM2: null,
        voltageMv: summarizeQ([], baseOut.voltageV * 1000),
        currentDensityApm2: summarizeQ([], baseOut.currentDensityApm2),
        cePercent: summarizeQ([], baseOut.instantaneousCe * 100),
        ohmicResistanceOhm: summarizeQ([], baseOut.effectiveInternalResistanceOhm),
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
    ? computePolarizationCurve(baseState, request.baseConfig, request.baseConfig.fidelity === 'L2' ? 12 : 24)
    : [];
  const basePeak =
    includeRibbon && basePol.length > 0
      ? analyzePolarizationCurve(baseState, request.baseConfig, basePol).peakPowerDensityMWpm2
      : null;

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
        const drawValues = audit.sampled.map((p, col) =>
          mapUnitToSourcedSample(lhsUnit[cursor][col], p.range[0], p.nominal, p.range[1])
        );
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
          let maxP = out.powerDensityWpm2 * 1000;
          for (let li = 0; li < RIBBON_LOAD_GRID_OHM.length; li++) {
            const loadOut = evaluateCircuit(sampleState, {
              ...sampleCfg,
              externalResistanceOhm: RIBBON_LOAD_GRID_OHM[li],
            });
            const pMw = loadOut.powerDensityWpm2 * 1000;
            ribbonJ[li].push(loadOut.currentDensityApm2);
            ribbonV[li].push(loadOut.voltageV);
            ribbonP[li].push(pMw);
            if (pMw > maxP) maxP = pMw;
          }
          peakPowerSamples.push(maxP);
        }
      }

      post({ type: 'progress', jobId, kind: 'uncertainty', completed: cursor, total: sampleCount });

      if (cursor < sampleCount) {
        activeTimer = setTimeout(stepChunk, 0);
        return;
      }

      const polarizationRibbon: PolarizationRibbonPoint[] = [];
      if (includeRibbon) {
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

      const result: UncertaintyAnalysisResult = {
        ok: true,
        disclosureEn: UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
        disclosurePl: UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
        seed,
        sampleCount,
        completedSamples: powerSamples.length,
        fidelity: request.baseConfig.fidelity,
        topology: request.baseConfig.topology,
        sampledParameters: audit.sampled,
        excludedParameters: audit.excluded,
        kpis: {
          powerDensityMWPerM2: summarizeQ(powerSamples, baseOut.powerDensityWpm2 * 1000),
          peakPowerMWPerM2:
            includeRibbon && peakPowerSamples.length > 0 && basePeak !== null
              ? summarizeQ(peakPowerSamples, basePeak)
              : null,
          voltageMv: summarizeQ(voltageSamples, baseOut.voltageV * 1000),
          currentDensityApm2: summarizeQ(currentDensitySamples, baseOut.currentDensityApm2),
          cePercent: summarizeQ(ceSamples, baseOut.instantaneousCe * 100),
          ohmicResistanceOhm: summarizeQ(ohmicSamples, baseOut.effectiveInternalResistanceOhm),
        },
        polarizationRibbon,
        spearmanSensitivity,
        aborted: false,
        elapsedMs: Date.now() - t0,
      };
      activeJobId = null;
      post({ type: 'result', jobId, kind: 'uncertainty', result });
    } catch (err) {
      activeJobId = null;
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  };

  activeTimer = setTimeout(stepChunk, 0);
}

function runChunkedSyncDual(jobId: number, request: SyncDualCompareRequest): void {
  activeTimer = setTimeout(() => {
    activeTimer = null;
    if (isCancelled(jobId)) {
      finishCancelled(jobId);
      return;
    }
    try {
      const result = runSynchronizedDualCompare(request, {
        shouldAbort: () => isCancelled(jobId),
        onProgress: (completed, total) => {
          post({ type: 'progress', jobId, kind: 'syncDual', completed, total });
        },
      });
      if (result.aborted || isCancelled(jobId)) {
        finishCancelled(jobId);
        return;
      }
      activeJobId = null;
      post({ type: 'result', jobId, kind: 'syncDual', result });
    } catch (err) {
      activeJobId = null;
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  }, 0);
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
      activeJobId = null;
      post({ type: 'calibrationResult', jobId, report });
    } catch (err) {
      activeJobId = null;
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

      activeJobId = null;
      post({
        type: 'validationPreviewResult',
        jobId,
        result: { liveDatasetEvaluation, benchmarkEvaluation },
      });
    } catch (err) {
      activeJobId = null;
      post({ type: 'error', jobId, message: err instanceof Error ? err.message : String(err) });
    }
  }, 0);
}

self.onmessage = (event: MessageEvent<ComputeWorkerCommand>) => {
  const cmd = event.data;

  if (cmd.type === 'cancelJob') {
    cancelledJobs.add(cmd.jobId);
    if (activeJobId === cmd.jobId) {
      clearActiveTimer();
      finishCancelled(cmd.jobId);
    }
    return;
  }

  // Starting a new compute job supersedes any prior in-flight compute job cleanly
  if (activeJobId !== null && activeJobId !== cmd.jobId) {
    const prevId = activeJobId;
    clearActiveTimer();
    cancelledJobs.add(prevId);
    finishCancelled(prevId);
  }

  cancelledJobs.delete(cmd.jobId);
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
