import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getPublishedBenchmarkById,
  getSyntheticVerificationFixtures,
  PUBLISHED_LITERATURE_BENCHMARKS,
} from '../../data/benchmarks/publishedBenchmarks.ts';
import { formatExponentialLocale, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  buildCalibrationExportManifest,
  type CalibrationProgress,
  type CalibrationTier,
  checkConfigInApplicabilityDomain,
  isCalibrationReportStaleForConfig,
  type PointResidualRecord,
} from '../../simulation/calibration.ts';
import { resolveCanonicalOverridePath } from '../../simulation/engine.ts';
import type {
  ComputeWorkerCommand,
  ComputeWorkerMessage,
  ValidationPreviewResult,
} from '../../worker/compute.worker.ts';
import {
  type AreaNormalizationBasis,
  assignCalibrationValidationSplit,
  type CsvColumnMapping,
  type CurrentUnit,
  inferCsvColumnMapping,
  type ObservationDataset,
  type ObservationMetadata,
  parseObservationCsv,
  parseRfc4180Csv,
  type PowerUnit,
  type ReferenceElectrodeKind,
  type ReplicateGroup,
  type ResistanceUnit,
  type SplitStrategy,
  type VoltageUnit,
} from '../../simulation/experimentalData.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type { PolarizationPoint } from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import {
  downloadBlobSafe,
  localizeCalibrationWarning,
  localizeCsvIssueCode,
  localizeCsvValidationIssue,
  MAX_IMPORT_FILE_BYTES,
} from './researchI18n.ts';

import {
  INITIAL_VALIDATION_SESSION_STATE,
  type ValidationSessionState,
} from './validationSession.ts';

export { INITIAL_VALIDATION_SESSION_STATE, type ValidationSessionState };

interface ValidationCalibrationTabProps {
  sim: SimulationController;
  t: TranslationDictionary;
  locale: Locale;
  session: ValidationSessionState;
  onSessionChange: (
    updater:
      | ValidationSessionState
      | ((prev: ValidationSessionState) => ValidationSessionState)
  ) => void;
}

function formatNum(v: number | null | undefined, digits = 2, locale: Locale = 'en'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return formatFixedLocale(v, digits, locale);
}

function formatKappa(k: number, locale: Locale): string {
  if (!Number.isFinite(k)) return '∞';
  if (k >= 1000) return formatExponentialLocale(k, 2, locale);
  return formatFixedLocale(k, 1, locale);
}

function formatResistanceRange(minR: number, maxR: number, locale: Locale): string {
  const lo = Number.isFinite(minR) ? `${formatFixedLocale(minR, 1, locale)} Ω` : '—';
  const hi = !Number.isFinite(maxR) ? 'OCV (∞ Ω)' : `${formatFixedLocale(maxR, 0, locale)} Ω`;
  return `${lo} – ${hi}`;
}

interface MeasuredVsPredictedChartProps {
  predictedCurve: readonly PolarizationPoint[];
  groups: readonly ReplicateGroup[];
  areaBasis: AreaNormalizationBasis;
  t: TranslationDictionary;
}

const MeasuredVsPredictedChart = memo(function MeasuredVsPredictedChart({
  predictedCurve,
  groups,
  areaBasis,
  t,
}: MeasuredVsPredictedChartProps) {
  const tv = t.research.validation;
  const width = 360;
  const height = 176;
  const padLeft = 36;
  const padRight = 38;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const predPoints = predictedCurve.map((p) => ({
    j: areaBasis === 'cathode_projected' ? p.cathodeCurrentDensityApm2 : p.anodeCurrentDensityApm2,
    vMv: p.voltageV * 1000,
    pMw:
      (areaBasis === 'cathode_projected' ? p.cathodePowerDensityWpm2 : p.powerDensityWpm2) * 1000,
  }));

  const obsPoints = groups.filter((g) => g.splitRole !== 'excluded');

  const maxJ = Math.max(
    0.1,
    ...predPoints.map((p) => p.j),
    ...obsPoints.map((g) => g.currentDensityMeanApm2)
  );
  const maxV = Math.max(
    100,
    ...predPoints.map((p) => p.vMv),
    ...obsPoints.map((g) => (g.voltageMeanV + g.voltageSdV) * 1000)
  );
  const maxP = Math.max(
    10,
    ...predPoints.map((p) => p.pMw),
    ...obsPoints.map((g) => (g.powerDensityMeanWpm2 + g.powerDensitySdWpm2) * 1000)
  );

  const toX = (j: number) => padLeft + (Math.max(0, j) / maxJ) * plotW;
  const toYV = (vMv: number) => padTop + plotH - (Math.max(0, vMv) / maxV) * plotH;
  const toYP = (pMw: number) => padTop + plotH - (Math.max(0, pMw) / maxP) * plotH;

  const vPath = predPoints
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.j).toFixed(1)} ${toYV(p.vMv).toFixed(1)}`)
    .join(' ');
  const pPath = predPoints
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.j).toFixed(1)} ${toYP(p.pMw).toFixed(1)}`)
    .join(' ');

  return (
    <div className="chart-box" data-testid="measured-vs-predicted-chart">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> {tv.overlayPredictedV}
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> {tv.overlayPredictedP}
        </span>
        <span className="legend-item">
          <i className="marker-swatch-circle" /> {tv.overlayCalMeasured}
        </span>
        <span className="legend-item">
          <i className="marker-swatch-square" /> {tv.overlayValMeasured}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={tv.overlayChartTitle}
      >
        {[0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padTop + plotH * (1 - frac);
          return (
            <line
              key={frac}
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="var(--chart-axis)"
              strokeOpacity="0.45"
              strokeDasharray="2 3"
            />
          );
        })}

        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="var(--chart-axis)"
        />
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="var(--chart-axis)" />
        <line
          x1={width - padRight}
          y1={padTop}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="var(--chart-axis)"
          strokeOpacity="0.6"
        />

        {/* Left Y ticks (Voltage mV) */}
        <text x={padLeft - 4} y={padTop + 4} textAnchor="end" fill="var(--chart-blue)" fontSize="9.5" fontWeight="600">
          {maxV.toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--chart-blue)" fontSize="9">
          {(maxV * 0.5).toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          0 mV
        </text>

        {/* Right Y ticks (Power mW/m²) */}
        <text x={width - padRight + 4} y={padTop + 4} textAnchor="start" fill="var(--chart-teal)" fontSize="9.5" fontWeight="600">
          {maxP.toFixed(0)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH * 0.5 + 3} textAnchor="start" fill="var(--chart-teal)" fontSize="9">
          {(maxP * 0.5).toFixed(0)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH + 3} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          mW/m²
        </text>

        {/* X ticks */}
        <text x={padLeft} y={height - 7} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          0
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 7} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {(maxJ * 0.5).toFixed(1)} A/m²
        </text>
        <text x={width - padRight} y={height - 7} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {maxJ.toFixed(1)} A/m²
        </text>

        {/* Predicted solid curves */}
        {predPoints.length >= 2 && (
          <>
            <path d={vPath} fill="none" stroke="var(--chart-blue)" strokeWidth="2" />
            <path d={pPath} fill="none" stroke="var(--chart-teal)" strokeWidth="2.1" />
          </>
        )}

        {/* Measured discrete points + ±SD error bars */}
        {obsPoints.map((g) => {
          const cx = toX(g.currentDensityMeanApm2);
          const cyV = toYV(g.voltageMeanV * 1000);
          const cyP = toYP(g.powerDensityMeanWpm2 * 1000);
          const vHi = toYV((g.voltageMeanV + g.voltageSdV) * 1000);
          const vLo = toYV(Math.max(0, g.voltageMeanV - g.voltageSdV) * 1000);
          const pHi = toYP((g.powerDensityMeanWpm2 + g.powerDensitySdWpm2) * 1000);
          const pLo = toYP(Math.max(0, g.powerDensityMeanWpm2 - g.powerDensitySdWpm2) * 1000);
          const isVal = g.splitRole === 'validation';

          return (
            <g key={g.groupKey} data-obs-split={g.splitRole}>
              {g.voltageSdV > 1e-6 && (
                <>
                  <line
                    x1={cx}
                    y1={vHi}
                    x2={cx}
                    y2={vLo}
                    stroke={isVal ? 'var(--chart-amber)' : 'var(--chart-blue)'}
                    strokeWidth="1.2"
                  />
                  <line
                    x1={cx - 2.5}
                    y1={vHi}
                    x2={cx + 2.5}
                    y2={vHi}
                    stroke={isVal ? 'var(--chart-amber)' : 'var(--chart-blue)'}
                    strokeWidth="1.1"
                  />
                  <line
                    x1={cx - 2.5}
                    y1={vLo}
                    x2={cx + 2.5}
                    y2={vLo}
                    stroke={isVal ? 'var(--chart-amber)' : 'var(--chart-blue)'}
                    strokeWidth="1.1"
                  />
                </>
              )}
              {g.powerDensitySdWpm2 > 1e-6 && (
                <line
                  x1={cx}
                  y1={pHi}
                  x2={cx}
                  y2={pLo}
                  stroke={isVal ? 'var(--chart-violet)' : 'var(--chart-teal)'}
                  strokeWidth="1.2"
                />
              )}
              {isVal ? (
                <>
                  <rect
                    x={cx - 3.2}
                    y={cyV - 3.2}
                    width="6.4"
                    height="6.4"
                    fill="var(--surface)"
                    stroke="var(--chart-amber)"
                    strokeWidth="1.7"
                  />
                  <rect
                    x={cx - 3.0}
                    y={cyP - 3.0}
                    width="6.0"
                    height="6.0"
                    fill="var(--surface)"
                    stroke="var(--chart-violet)"
                    strokeWidth="1.7"
                  />
                </>
              ) : (
                <>
                  <circle
                    cx={cx}
                    cy={cyV}
                    r="3.4"
                    fill="var(--chart-blue)"
                    stroke="var(--surface)"
                    strokeWidth="1.2"
                  />
                  <circle
                    cx={cx}
                    cy={cyP}
                    r="3.2"
                    fill="var(--chart-teal)"
                    stroke="var(--surface)"
                    strokeWidth="1.2"
                  />
                </>
              )}
            </g>
          );
        })}
      </svg>
      <div className="chart-caption-strip">{tv.overlayCaption}</div>
    </div>
  );
});

interface CalibrationResidualChartProps {
  residuals: readonly PointResidualRecord[];
  mode: 'voltage' | 'power';
  t: TranslationDictionary;
}

const CalibrationResidualChart = memo(function CalibrationResidualChart({
  residuals,
  mode,
  t,
}: CalibrationResidualChartProps) {
  const tv = t.research.validation;
  const width = 360;
  const height = 148;
  const padLeft = 40;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (residuals.length === 0) {
    return (
      <div className="chart-empty">
        <span>—</span>
      </div>
    );
  }

  const maxJ = Math.max(0.1, ...residuals.map((r) => r.currentDensityApm2));
  const values = residuals.map((r) =>
    mode === 'voltage' ? r.voltageResidualV * 1000 : r.powerResidualMWPerM2
  );
  const maxAbs = Math.max(mode === 'voltage' ? 10 : 15, ...values.map((v) => Math.abs(v))) * 1.15;

  const toX = (j: number) => padLeft + (Math.max(0, j) / maxJ) * plotW;
  const toY = (val: number) => padTop + plotH * 0.5 - (val / maxAbs) * (plotH * 0.5);
  const yZero = toY(0);
  const unitTxt = mode === 'voltage' ? t.units.millivolts : t.units.milliwattsPerM2;

  return (
    <div className="chart-box" data-testid="calibration-residual-chart">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="marker-swatch-circle" /> {tv.residualCalLegend}
        </span>
        <span className="legend-item">
          <i className="marker-swatch-square" /> {tv.residualValLegend}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={tv.residualChartTitle}
      >
        <line
          x1={padLeft}
          y1={yZero}
          x2={width - padRight}
          y2={yZero}
          stroke="var(--muted)"
          strokeDasharray="3 3"
          strokeWidth="1.2"
        />
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="var(--chart-axis)" />
        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="var(--chart-axis)"
        />

        <text x={padLeft - 4} y={padTop + 4} textAnchor="end" fill="var(--muted)" fontSize="9">
          +{maxAbs.toFixed(0)}
        </text>
        <text x={padLeft - 4} y={yZero + 3} textAnchor="end" fill="var(--text)" fontSize="9" fontWeight="600">
          0 {unitTxt}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          −{maxAbs.toFixed(0)}
        </text>

        <text x={padLeft} y={height - 7} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          0
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 7} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {(maxJ * 0.5).toFixed(1)} A/m²
        </text>
        <text x={width - padRight} y={height - 7} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {maxJ.toFixed(1)} A/m²
        </text>

        {residuals.map((r, idx) => {
          const val = values[idx];
          const cx = toX(r.currentDensityApm2);
          const cy = toY(val);
          const isVal = r.splitRole === 'validation';
          const color = isVal ? 'var(--chart-amber)' : 'var(--chart-blue)';
          return (
            <g key={r.groupKey} data-residual-split={r.splitRole}>
              <line x1={cx} y1={yZero} x2={cx} y2={cy} stroke={color} strokeOpacity="0.65" strokeWidth="1.3" />
              {isVal ? (
                <rect
                  x={cx - 3.3}
                  y={cy - 3.3}
                  width="6.6"
                  height="6.6"
                  fill="var(--surface)"
                  stroke={color}
                  strokeWidth="1.8"
                />
              ) : (
                <circle
                  cx={cx}
                  cy={cy}
                  r="3.5"
                  fill={color}
                  stroke="var(--surface)"
                  strokeWidth="1.2"
                />
              )}
            </g>
          );
        })}
      </svg>
      <div className="chart-caption-strip">{tv.residualAxisHint}</div>
    </div>
  );
});

export function ValidationCalibrationTab({
  sim,
  t,
  locale,
  session,
  onSessionChange,
}: ValidationCalibrationTabProps) {
  const tv = t.research.validation;
  const { liveConfig: config, runExperimentalCalibration, cancelExperimentalCalibration } = sim;
  const isL0 = config.fidelity === 'L0';

  const syntheticFixtures = useMemo(() => getSyntheticVerificationFixtures(), []);

  const {
    selectedSourceId,
    rawCsvText,
    csvMapping,
    csvMetadata,
    selectedBenchmark,
    tier,
    splitStrategy,
    residualMode,
    includeRawInExport,
    calibrationReport,
    calibrationError,
    appliedOverridesBackup,
  } = session;

  const patchSession = useCallback(
    (patch: Partial<ValidationSessionState>) => {
      onSessionChange((prev) => ({ ...prev, ...patch }));
    },
    [onSessionChange]
  );

  const [calibrating, setCalibrating] = useState(false);
  const [progress, setProgress] = useState<CalibrationProgress | null>(null);

  const activeCalReqRef = useRef<number | null>(null);
  const csvFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (activeCalReqRef.current !== null) {
        cancelExperimentalCalibration(activeCalReqRef.current);
      }
    };
  }, [cancelExperimentalCalibration]);

  // Re-parse immutable rawCsvText cleanly whenever mapping, metadata, or split changes
  const activeDataset: ObservationDataset | null = useMemo(() => {
    if (!rawCsvText || !csvMapping || !csvMetadata) return null;
    return parseObservationCsv(rawCsvText, csvMapping, csvMetadata, splitStrategy);
  }, [rawCsvText, csvMapping, csvMetadata, splitStrategy]);

  const splitGroups = useMemo(() => {
    if (!activeDataset) return [];
    return assignCalibrationValidationSplit(activeDataset.replicateGroups, splitStrategy);
  }, [activeDataset, splitStrategy]);

  const conditionCount = useMemo(
    () => new Set(splitGroups.map((g) => g.conditionId)).size,
    [splitGroups]
  );

  const hasHalfCellData = useMemo(() => {
    if (!activeDataset || activeDataset.metadata.referenceElectrode === 'none') return false;
    return (
      splitGroups.filter(
        (g) => g.anodePotentialMeanSheV !== undefined && g.cathodePotentialMeanSheV !== undefined
      ).length >= 4
    );
  }, [activeDataset, splitGroups]);

  // Automatically reset tier/split away from disabled options when mapping/metadata changes
  useEffect(() => {
    if (activeDataset && tier === 'tier_1b_half_cell' && !hasHalfCellData) {
      patchSession({ tier: 'tier_1a_whole_cell' });
    }
  }, [activeDataset, tier, hasHalfCellData, patchSession]);

  useEffect(() => {
    if (activeDataset && splitStrategy === 'holdout_condition' && conditionCount < 2) {
      patchSession({ splitStrategy: 'alternating_loads' });
    }
  }, [activeDataset, splitStrategy, conditionCount, patchSession]);

  const effectiveTier: CalibrationTier =
    tier === 'tier_1b_half_cell' && hasHalfCellData ? 'tier_1b_half_cell' : 'tier_1a_whole_cell';
  const effectiveSplitStrategy: SplitStrategy =
    splitStrategy === 'holdout_condition' && conditionCount >= 2
      ? 'holdout_condition'
      : 'alternating_loads';

  // Persistent off-thread worker for debounced validation/benchmark preview:
  // reuses ONE compute.worker.ts instance across edits (zero 250 KB respawn churn) and disposes on unmount.
  const [previewState, setPreviewState] = useState<{
    result: ValidationPreviewResult;
    computing: boolean;
  }>({
    result: { liveDatasetEvaluation: null, benchmarkEvaluation: null },
    computing: false,
  });
  const previewWorkerRef = useRef<Worker | null>(null);
  const previewJobIdRef = useRef(0);

  const disposePreviewWorker = useCallback(() => {
    if (previewWorkerRef.current) {
      previewWorkerRef.current.terminate();
      previewWorkerRef.current = null;
    }
  }, []);

  const ensurePreviewWorker = useCallback((): Worker => {
    if (previewWorkerRef.current) return previewWorkerRef.current;
    const worker = new Worker(new URL('../../worker/compute.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<ComputeWorkerMessage>) => {
      const msg = event.data;
      if (msg.jobId !== previewJobIdRef.current) return;
      if (msg.type === 'validationPreviewResult') {
        setPreviewState({ result: msg.result, computing: false });
      } else if (msg.type === 'error' || msg.type === 'cancelled') {
        setPreviewState((prev) => ({ ...prev, computing: false }));
      }
    };
    worker.onerror = () => {
      setPreviewState((prev) => ({ ...prev, computing: false }));
      disposePreviewWorker();
    };
    previewWorkerRef.current = worker;
    return worker;
  }, [disposePreviewWorker]);

  useEffect(() => {
    return () => {
      previewJobIdRef.current += 1;
      disposePreviewWorker();
    };
  }, [disposePreviewWorker]);

  const hasPreviewWork = Boolean(
    selectedBenchmark ||
      (activeDataset &&
        activeDataset.accepted &&
        activeDataset.metadata.kind === 'polarization' &&
        splitGroups.length > 0)
  );

  useEffect(() => {
    if (!hasPreviewWork) {
      const prevId = previewJobIdRef.current;
      previewJobIdRef.current += 1;
      if (previewWorkerRef.current && prevId > 0) {
        previewWorkerRef.current.postMessage({
          type: 'cancelJob',
          jobId: prevId,
        } satisfies ComputeWorkerCommand);
      }
      return;
    }

    const jobId = ++previewJobIdRef.current;
    const debounceMs = config.fidelity === 'L2' ? 75 : 12;

    const timer = window.setTimeout(() => {
      if (previewJobIdRef.current !== jobId) return;
      setPreviewState((prev) => ({ ...prev, computing: true }));
      const worker = ensurePreviewWorker();
      const cmd: ComputeWorkerCommand = {
        type: 'evaluateValidationPreview',
        jobId,
        request: {
          config,
          isL0,
          activeDataset,
          splitGroups,
          calibrationReport,
          selectedBenchmark,
        },
      };
      worker.postMessage(cmd);
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
      if (previewWorkerRef.current) {
        previewWorkerRef.current.postMessage({
          type: 'cancelJob',
          jobId,
        } satisfies ComputeWorkerCommand);
      }
    };
  }, [
    hasPreviewWork,
    activeDataset,
    splitGroups,
    config,
    calibrationReport,
    isL0,
    selectedBenchmark,
    ensurePreviewWorker,
  ]);

  const previewComputing = hasPreviewWork && previewState.computing;
  const liveDatasetEvaluation = hasPreviewWork ? previewState.result.liveDatasetEvaluation : null;
  const benchmarkEvaluation = hasPreviewWork ? previewState.result.benchmarkEvaluation : null;

  const isReportStale = useMemo(
    () => isCalibrationReportStaleForConfig(calibrationReport, config),
    [calibrationReport, config]
  );

  const canApplyReportNow = Boolean(
    calibrationReport &&
      calibrationReport.ok &&
      calibrationReport.canApplyOverrides &&
      !isReportStale
  );

  const domainCheck = useMemo(() => {
    if (!calibrationReport?.applicabilityDomain) return null;
    return checkConfigInApplicabilityDomain(config, calibrationReport.applicabilityDomain);
  }, [calibrationReport, config]);

  const clearActiveCalibration = () => {
    if (activeCalReqRef.current !== null) {
      cancelExperimentalCalibration(activeCalReqRef.current);
      activeCalReqRef.current = null;
    }
    setCalibrating(false);
    setProgress(null);
    patchSession({ calibrationReport: null, calibrationError: null });
  };

  const handleSelectBuiltin = (sourceId: string) => {
    if (activeCalReqRef.current !== null) {
      cancelExperimentalCalibration(activeCalReqRef.current);
      activeCalReqRef.current = null;
    }
    setCalibrating(false);
    setProgress(null);

    if (!sourceId) {
      patchSession({
        selectedSourceId: '',
        selectedBenchmark: null,
        rawCsvText: null,
        csvMapping: null,
        csvMetadata: null,
        calibrationReport: null,
        calibrationError: null,
      });
      return;
    }

    const pub = getPublishedBenchmarkById(sourceId);
    if (pub) {
      patchSession({
        selectedSourceId: sourceId,
        selectedBenchmark: pub,
        rawCsvText: null,
        csvMapping: null,
        csvMetadata: null,
        calibrationReport: null,
        calibrationError: null,
      });
      return;
    }

    const syn = syntheticFixtures.find((s) => s.id === sourceId);
    if (syn) {
      patchSession({
        selectedSourceId: sourceId,
        selectedBenchmark: null,
        rawCsvText: syn.csvText,
        csvMapping: syn.mapping,
        csvMetadata: syn.metadata,
        tier: syn.metadata.referenceElectrode !== 'none' ? 'tier_1b_half_cell' : 'tier_1a_whole_cell',
        splitStrategy:
          syn.id === 'synthetic_tier1a_multicond' ? 'holdout_condition' : 'alternating_loads',
        calibrationReport: null,
        calibrationError: null,
      });
    }
  };

  const handleImportCsvFile = async (file: File | undefined) => {
    if (!file) return;
    if (activeCalReqRef.current !== null) {
      cancelExperimentalCalibration(activeCalReqRef.current);
      activeCalReqRef.current = null;
    }
    setCalibrating(false);
    setProgress(null);

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      patchSession({
        calibrationReport: null,
        calibrationError: tv.csvTooLargeError,
      });
      return;
    }

    try {
      const text = await file.text();
      const grid = parseRfc4180Csv(text, 'auto');
      const inferred = inferCsvColumnMapping(grid.headers);
      const hasHalfCellHeaders = Boolean(
        inferred.anodePotentialColumn || inferred.cathodePotentialColumn
      );
      const inferredRef: ReferenceElectrodeKind = hasHalfCellHeaders
        ? /ag.?agcl/i.test(
            `${inferred.anodePotentialColumn ?? ''} ${inferred.cathodePotentialColumn ?? ''}`
          )
          ? 'Ag_AgCl_sat_KCl'
          : /sce/i.test(
                `${inferred.anodePotentialColumn ?? ''} ${inferred.cathodePotentialColumn ?? ''}`
              )
            ? 'SCE'
            : /she/i.test(
                  `${inferred.anodePotentialColumn ?? ''} ${inferred.cathodePotentialColumn ?? ''}`
                )
              ? 'SHE'
              : 'none'
        : 'none';

      const meta: ObservationMetadata = {
        datasetId: `local-${Date.now()}`,
        schemaVersion: 1,
        title: file.name,
        kind: 'polarization',
        provenance: 'user_local_experimental',
        privacyScope: 'local_only',
        topology: config.topology,
        areaBasis: 'anode_projected',
        anodeAreaM2: config.anodeAreaM2,
        cathodeAreaM2: config.cathodeAreaM2,
        volumeM3: config.anodeVolumeM3,
        referenceElectrode: inferredRef,
        temperatureK: config.temperatureK,
        ph: config.ph,
        conductivitySpm: config.electrolyteConductivitySPerM,
        electrodeSpacingM: config.electrodeSpacingM,
        initialCodKgPerM3: config.initialCodKgPerM3,
      };

      patchSession({
        selectedSourceId: '',
        selectedBenchmark: null,
        rawCsvText: text,
        csvMapping: inferred,
        csvMetadata: meta,
        tier:
          hasHalfCellHeaders && inferredRef !== 'none'
            ? 'tier_1b_half_cell'
            : 'tier_1a_whole_cell',
        splitStrategy: 'alternating_loads',
        calibrationReport: null,
        calibrationError: null,
      });
    } catch {
      patchSession({
        calibrationReport: null,
        calibrationError: tv.csvReadFailedError,
      });
    }
  };

  const handleRunCalibration = () => {
    if (!activeDataset || !activeDataset.accepted || isL0) return;
    if (activeCalReqRef.current !== null) {
      cancelExperimentalCalibration(activeCalReqRef.current);
      activeCalReqRef.current = null;
    }
    setCalibrating(true);
    setProgress(null);
    patchSession({ calibrationReport: null, calibrationError: null });
    const reqId = runExperimentalCalibration(
      {
        dataset: activeDataset,
        tier: effectiveTier,
        splitStrategy: effectiveSplitStrategy,
        autoDropJLimO2: true,
      },
      (report) => {
        if (activeCalReqRef.current !== reqId) return;
        activeCalReqRef.current = null;
        setCalibrating(false);
        setProgress(null);
        patchSession({
          calibrationReport: report,
          calibrationError: !report.ok && report.errorMessage ? report.errorMessage : null,
        });
      },
      (errMsg) => {
        if (activeCalReqRef.current !== reqId) return;
        activeCalReqRef.current = null;
        setCalibrating(false);
        setProgress(null);
        patchSession({ calibrationError: errMsg });
      },
      (prog) => {
        if (activeCalReqRef.current !== reqId) return;
        setProgress(prog);
      }
    );
    activeCalReqRef.current = reqId;
  };

  const handleApplyOverrides = () => {
    if (!canApplyReportNow || !calibrationReport) return;
    if (appliedOverridesBackup === null) {
      patchSession({
        appliedOverridesBackup: config.researchOverrides ? [...config.researchOverrides] : [],
      });
    }
    const newPaths = new Set(
      calibrationReport.recommendedOverrides.map(
        (o) => resolveCanonicalOverridePath(o.parameterPath) ?? o.parameterPath
      )
    );
    const kept = (config.researchOverrides ?? []).filter((ov) => {
      const canon = resolveCanonicalOverridePath(ov.parameterPath) ?? ov.parameterPath;
      return !newPaths.has(canon);
    });
    sim.updateLiveConfig({
      researchOverrides: [...kept, ...calibrationReport.recommendedOverrides],
    });
  };

  const handleRevertOverrides = () => {
    if (appliedOverridesBackup === null) return;
    sim.updateLiveConfig({
      researchOverrides: appliedOverridesBackup.length > 0 ? [...appliedOverridesBackup] : undefined,
    });
    patchSession({ appliedOverridesBackup: null });
  };

  const handleExportReport = () => {
    if (!activeDataset || !calibrationReport) return;
    const manifest = buildCalibrationExportManifest(
      config,
      activeDataset,
      calibrationReport,
      includeRawInExport
    );
    downloadBlobSafe(
      `mfc-lab-calibration-${activeDataset.metadata.datasetId}.json`,
      serializeSimulationJson(manifest, 2),
      'application/json'
    );
  };

  const updateMapping = (patch: Partial<CsvColumnMapping>) => {
    onSessionChange((prev) => {
      if (!prev.csvMapping) return prev;
      const merged: CsvColumnMapping = { ...prev.csvMapping, ...patch };
      const { ambiguousUnitColumns: existingAmbiguous, ...baseMapping } = merged;
      let next: CsvColumnMapping = merged;
      if (existingAmbiguous && existingAmbiguous.length > 0) {
        const confirmedCols = new Set<string>();
        if (patch.voltageUnit !== undefined && merged.voltageColumn) {
          confirmedCols.add(merged.voltageColumn);
        }
        if (patch.resistanceUnit !== undefined && merged.resistanceColumn) {
          confirmedCols.add(merged.resistanceColumn);
        }
        if (patch.currentUnit !== undefined && merged.currentColumn) {
          confirmedCols.add(merged.currentColumn);
        }
        if (patch.powerUnit !== undefined && merged.powerColumn) {
          confirmedCols.add(merged.powerColumn);
        }
        if (patch.halfCellVoltageUnit !== undefined) {
          if (merged.anodePotentialColumn) confirmedCols.add(merged.anodePotentialColumn);
          if (merged.cathodePotentialColumn) confirmedCols.add(merged.cathodePotentialColumn);
        }
        if (patch.temperatureUnit !== undefined && merged.temperatureColumn) {
          confirmedCols.add(merged.temperatureColumn);
        }
        if (patch.conductivityUnit !== undefined && merged.conductivityColumn) {
          confirmedCols.add(merged.conductivityColumn);
        }
        if (patch.spacingUnit !== undefined && merged.spacingColumn) {
          confirmedCols.add(merged.spacingColumn);
        }
        if (confirmedCols.size > 0) {
          const remaining = existingAmbiguous.filter((col) => !confirmedCols.has(col));
          next =
            remaining.length > 0
              ? { ...baseMapping, ambiguousUnitColumns: remaining }
              : baseMapping;
        }
      }
      return { ...prev, csvMapping: next, calibrationReport: null };
    });
  };

  const updateMetadata = (patch: Partial<ObservationMetadata>) => {
    onSessionChange((prev) =>
      prev.csvMetadata
        ? { ...prev, csvMetadata: { ...prev.csvMetadata, ...patch }, calibrationReport: null }
        : prev
    );
  };

  const displayedResiduals =
    calibrationReport && calibrationReport.ok
      ? calibrationReport.residuals
      : liveDatasetEvaluation?.residuals ?? [];

  const errorCount = activeDataset
    ? activeDataset.issues.filter((i) => i.severity === 'error').length
    : 0;
  const warningCount = activeDataset
    ? activeDataset.issues.filter((i) => i.severity === 'warning').length
    : 0;

  return (
    <div className="panel-stack" data-testid="validation-calibration-tab">
      {/* 1. Data Source & Privacy Card */}
      <section className="card">
        <div className="row-between">
          <h3>{tv.title}</h3>
          <span className="pill prov-local-pill" data-testid="local-privacy-badge">
            {tv.privacyBadge}
          </span>
        </div>
        <p className="catalog-note" style={{ marginTop: 0, marginBottom: 8 }}>
          {tv.subtitle}
        </p>

        <div className="val-source-controls">
          <button
            type="button"
            className="btn-primary"
            data-testid="import-csv-btn"
            onClick={() => csvFileInputRef.current?.click()}
          >
            {tv.importCsvBtn}
          </button>
          <input
            ref={csvFileInputRef}
            type="file"
            accept=".csv,text/csv"
            data-testid="experimental-csv-input"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleImportCsvFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <label className="select-field" style={{ marginTop: 0, flex: 1 }}>
            <span>{tv.benchmarkSelectLabel}</span>
            <select
              data-testid="benchmark-select"
              value={selectedSourceId}
              onChange={(e) => handleSelectBuiltin(e.target.value)}
            >
              <option value="">{tv.benchmarkNoneOption}</option>
              <optgroup label={tv.benchmarkGroupPublished}>
                {PUBLISHED_LITERATURE_BENCHMARKS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {locale === 'pl' ? b.titlePl : b.titleEn}
                  </option>
                ))}
              </optgroup>
              <optgroup label={tv.benchmarkGroupSynthetic}>
                {syntheticFixtures.map((s) => (
                  <option key={s.id} value={s.id}>
                    {locale === 'pl' ? s.titlePl : s.titleEn}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
        </div>

        {(activeDataset || selectedBenchmark) && (
          <div className="val-provenance-strip" data-testid="dataset-provenance-strip">
            <span
              className={`prov-status-badge ${
                selectedBenchmark
                  ? 'prov-status-literature_range'
                  : activeDataset?.metadata.provenance === 'synthetic_verification_fixture'
                    ? 'prov-status-illustrative'
                    : 'prov-status-measured'
              }`}
              data-provenance-kind={
                selectedBenchmark ? selectedBenchmark.provenance : activeDataset?.metadata.provenance
              }
            >
              {
                tv.provenanceBadges[
                  selectedBenchmark
                    ? selectedBenchmark.provenance
                    : activeDataset!.metadata.provenance
                ]
              }
            </span>
            <span className="val-dataset-title">
              {selectedBenchmark
                ? `${selectedBenchmark.shortCitation} · DOI ${selectedBenchmark.doi}`
                : activeDataset!.metadata.title}
            </span>
          </div>
        )}
      </section>

      {!activeDataset && !selectedBenchmark && (
        <section className="card">
          <p className="catalog-note" style={{ margin: 0 }}>
            {tv.emptyStatePrompt}
          </p>
          {calibrationError && (
            <div className="inline-warn" style={{ marginTop: 8 }} role="alert" data-testid="csv-import-error">
              {calibrationError}
            </div>
          )}
        </section>
      )}

      {/* 2A. Published Literature Matched Condition Summary Table */}
      {previewComputing && hasPreviewWork && (
        <div className="inline-info" role="status" data-testid="validation-preview-computing">
          {tv.previewComputingNote}
        </div>
      )}
      {selectedBenchmark && benchmarkEvaluation && (
        <section className="card" data-testid="published-benchmark-table">
          <div className="row-between">
            <h3>{tv.benchmarkTableTitle}</h3>
            <span className="pill">
              {tv.benchmarkDoiLabel}: {selectedBenchmark.doi}
            </span>
          </div>
          <p className="catalog-note" style={{ marginTop: 0 }}>
            {locale === 'pl'
              ? selectedBenchmark.reactorSummaryPl
              : selectedBenchmark.reactorSummaryEn}
          </p>

          <div className="val-table-wrap">
            <table className="compare-table">
              <thead>
                <tr>
                  <th>{tv.benchmarkCondCol}</th>
                  <th>{tv.benchmarkReportedPCol}</th>
                  <th>{tv.benchmarkPredPCol}</th>
                  <th>{tv.benchmarkErrorCol}</th>
                </tr>
              </thead>
              <tbody>
                {benchmarkEvaluation.rows.map((row) => (
                  <tr key={row.conditionId}>
                    <td>
                      <div>{locale === 'pl' ? row.labelPl : row.labelEn}</div>
                      {row.reportedKO2MPerS !== undefined && row.reportedKO2MPerS !== null && (
                        <small className="muted">
                          {tv.benchmarkKO2Col}: {formatNum(row.reportedKO2MPerS * 1e5, 1, locale)} /{' '}
                          {formatNum(row.predictedKO2MPerS * 1e5, 1, locale)} ×10⁻⁵ m/s
                        </small>
                      )}
                      {row.reportedCePct !== undefined && row.reportedCePct !== null && (
                        <small className="muted" style={{ display: 'block' }}>
                          {tv.benchmarkCeCol}: {formatNum(row.reportedCePct, 1, locale)}% /{' '}
                          {formatNum(row.predictedCePct, 1, locale)}%
                        </small>
                      )}
                    </td>
                    <td>
                      {row.reportedMaxPowerMWPerM2 !== null
                        ? `${formatNum(row.reportedMaxPowerMWPerM2, 0, locale)}${row.reportedMaxPowerSdMWPerM2 ? ` ± ${formatNum(row.reportedMaxPowerSdMWPerM2, 0, locale)}` : ''} ${t.units.milliwattsPerM2}`
                        : '—'}
                    </td>
                    <td>
                      {formatNum(row.predictedMaxPowerMWPerM2, 0, locale)} {t.units.milliwattsPerM2}
                    </td>
                    <td
                      className={
                        row.powerErrorMWPerM2 === null
                          ? ''
                          : Math.abs(row.powerErrorMWPerM2) <= 150
                            ? 'delta-pos'
                            : 'delta-neg'
                      }
                    >
                      {row.powerErrorMWPerM2 !== null
                        ? `${row.powerErrorMWPerM2 >= 0 ? '+' : '−'}${formatNum(Math.abs(row.powerErrorMWPerM2), 0, locale)}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {benchmarkEvaluation.matchedPowerCount > 0 && (
            <div className="val-kpi-mini-grid" style={{ marginTop: 8 }}>
              <div className="val-kpi-mini">
                <span>{tv.benchmarkSummaryMae}</span>
                <strong>
                  {formatNum(benchmarkEvaluation.maePowerMWPerM2, 1, locale)}{' '}
                  {t.units.milliwattsPerM2}
                </strong>
              </div>
              <div className="val-kpi-mini">
                <span>{tv.benchmarkSummaryRmse}</span>
                <strong>
                  {formatNum(benchmarkEvaluation.rmsePowerMWPerM2, 1, locale)}{' '}
                  {t.units.milliwattsPerM2}
                </strong>
              </div>
            </div>
          )}

          <div className="inline-info" style={{ marginTop: 8 }}>
            {locale === 'pl' ? selectedBenchmark.caveatPl : selectedBenchmark.caveatEn}{' '}
            {tv.benchmarkNoCalibrationNote}
          </div>
        </section>
      )}

      {/* 2B. Imported CSV Unit / Area Basis Mapper & Integrity Audit */}
      {activeDataset && csvMapping && csvMetadata && (
        <>
          <section className="card" data-testid="csv-validation-audit" data-accepted={String(activeDataset.accepted)}>
            <div className="row-between">
              <h3>{tv.validationSummaryTitle}</h3>
              <span
                className={`prov-status-badge ${
                  activeDataset.accepted ? 'prov-status-measured' : 'prov-status-rejected'
                }`}
                data-testid="csv-accepted-badge"
              >
                {activeDataset.accepted ? tv.acceptedBadge : tv.rejectedBadge}
              </span>
            </div>

            <div className="val-kpi-mini-grid">
              <div className="val-kpi-mini">
                <span>{tv.rawRowsLabel}</span>
                <strong>{activeDataset.rawRows.length}</strong>
              </div>
              <div className="val-kpi-mini">
                <span>{tv.replicateGroupsLabel}</span>
                <strong>{splitGroups.length}</strong>
              </div>
              <div className="val-kpi-mini">
                <span>{tv.calSplitLabel}</span>
                <strong>{splitGroups.filter((g) => g.splitRole === 'calibration').length}</strong>
              </div>
              <div className="val-kpi-mini">
                <span>{tv.valSplitLabel}</span>
                <strong>{splitGroups.filter((g) => g.splitRole === 'validation').length}</strong>
              </div>
            </div>

            {activeDataset.issues.length > 0 && (
              <ul className="val-issues-list" data-testid="csv-issues-list">
                {activeDataset.issues.slice(0, 8).map((iss, idx) => (
                  <li
                    key={`${iss.code}-${iss.rowIndex ?? idx}-${idx}`}
                    className={iss.severity === 'error' ? 'val-issue-err' : 'val-issue-warn'}
                    data-issue-code={iss.code}
                  >
                    <strong>{localizeCsvIssueCode(iss.code, locale)}</strong>:{' '}
                    {localizeCsvValidationIssue(iss, locale)}
                  </li>
                ))}
                {activeDataset.issues.length > 8 && (
                  <li className="muted">
                    +{activeDataset.issues.length - 8} ({errorCount} {tv.errorsCountSuffix},{' '}
                    {warningCount} {tv.warningsCountSuffix})
                  </li>
                )}
              </ul>
            )}

            {/* Progressive-disclosure unit & area-basis mapper */}
            <details className="provenance-drawer" style={{ marginTop: 8 }}>
              <summary className="provenance-summary">
                <span className="provenance-summary-title">{tv.mappingSummaryTitle}</span>
                <span className="prov-chip">
                  {tv.areaBases[csvMetadata.areaBasis]}
                </span>
              </summary>
              <div className="provenance-body val-mapper-grid">
                <label className="select-field" style={{ marginTop: 0 }}>
                  <span>{tv.areaBasisLabel}</span>
                  <select
                    data-testid="csv-area-basis-select"
                    value={csvMetadata.areaBasis}
                    onChange={(e) =>
                      updateMetadata({ areaBasis: e.target.value as AreaNormalizationBasis })
                    }
                  >
                    <option value="anode_projected">{tv.areaBases.anode_projected}</option>
                    <option value="cathode_projected">{tv.areaBases.cathode_projected}</option>
                    <option value="cell_volume">{tv.areaBases.cell_volume}</option>
                  </select>
                </label>

                <label className="select-field" style={{ marginTop: 0 }}>
                  <span>{tv.refElectrodeLabel}</span>
                  <select
                    data-testid="csv-ref-electrode-select"
                    value={csvMetadata.referenceElectrode}
                    onChange={(e) =>
                      updateMetadata({ referenceElectrode: e.target.value as ReferenceElectrodeKind })
                    }
                  >
                    <option value="none">{tv.refElectrodes.none}</option>
                    <option value="Ag_AgCl_sat_KCl">{tv.refElectrodes.Ag_AgCl_sat_KCl}</option>
                    <option value="Ag_AgCl_3M_KCl">{tv.refElectrodes.Ag_AgCl_3M_KCl}</option>
                    <option value="SCE">{tv.refElectrodes.SCE}</option>
                    <option value="SHE">{tv.refElectrodes.SHE}</option>
                  </select>
                </label>

                <div className="val-mapper-row-2">
                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>{tv.voltageUnitLabel}</span>
                    <select
                      value={csvMapping.voltageUnit ?? 'mV'}
                      onChange={(e) => updateMapping({ voltageUnit: e.target.value as VoltageUnit })}
                    >
                      <option value="mV">mV</option>
                      <option value="V">V</option>
                    </select>
                  </label>

                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>{tv.resistanceUnitLabel}</span>
                    <select
                      value={csvMapping.resistanceUnit ?? 'ohm'}
                      onChange={(e) =>
                        updateMapping({ resistanceUnit: e.target.value as ResistanceUnit })
                      }
                    >
                      <option value="mohm">mΩ</option>
                      <option value="ohm">Ω</option>
                      <option value="kohm">kΩ</option>
                      <option value="Mohm">MΩ</option>
                    </select>
                  </label>
                </div>

                <div className="val-mapper-row-2">
                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>{tv.currentUnitLabel}</span>
                    <select
                      value={csvMapping.currentUnit ?? 'mA'}
                      onChange={(e) => updateMapping({ currentUnit: e.target.value as CurrentUnit })}
                    >
                      <option value="mA">mA</option>
                      <option value="A">A</option>
                      <option value="uA">µA</option>
                      <option value="A/m2">A/m²</option>
                      <option value="mA/m2">mA/m²</option>
                      <option value="mA/cm2">mA/cm²</option>
                      <option value="uA/cm2">µA/cm²</option>
                      <option value="A/m3">A/m³</option>
                    </select>
                  </label>

                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>{tv.powerUnitLabel}</span>
                    <select
                      value={csvMapping.powerUnit ?? 'mW/m2'}
                      onChange={(e) => updateMapping({ powerUnit: e.target.value as PowerUnit })}
                    >
                      <option value="mW/m2">mW/m²</option>
                      <option value="W/m2">W/m²</option>
                      <option value="mW/cm2">mW/cm²</option>
                      <option value="mW">mW</option>
                      <option value="W">W</option>
                      <option value="mW/L">mW/L</option>
                      <option value="W/m3">W/m³</option>
                    </select>
                  </label>
                </div>

                <div className="val-mapper-row-3">
                  <label className="val-num-field">
                    <span>{tv.anodeAreaLabel}</span>
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={Number((csvMetadata.anodeAreaM2 * 1e4).toFixed(2))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) updateMetadata({ anodeAreaM2: v * 1e-4 });
                      }}
                    />
                  </label>
                  <label className="val-num-field">
                    <span>{tv.cathodeAreaLabel}</span>
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={Number((csvMetadata.cathodeAreaM2 * 1e4).toFixed(2))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) updateMetadata({ cathodeAreaM2: v * 1e-4 });
                      }}
                    />
                  </label>
                  <label className="val-num-field">
                    <span>{tv.volumeLabel}</span>
                    <input
                      type="number"
                      min={1}
                      step={5}
                      value={Number((csvMetadata.volumeM3 * 1e6).toFixed(1))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) updateMetadata({ volumeM3: v * 1e-6 });
                      }}
                    />
                  </label>
                </div>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(csvMapping.flipPolarity)}
                    onChange={(e) => updateMapping({ flipPolarity: e.target.checked })}
                  />
                  <span>{tv.flipPolarityLabel}</span>
                </label>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(csvMapping.treatRepeatedLoadsAsReplicates)}
                    onChange={(e) =>
                      updateMapping({ treatRepeatedLoadsAsReplicates: e.target.checked })
                    }
                  />
                  <span>{tv.repeatAsReplicatesLabel}</span>
                </label>
              </div>
            </details>
          </section>

          {/* 3. Measured vs Predicted Overlay + Residual Charts */}
          {activeDataset.accepted && liveDatasetEvaluation && (
            <>
              <section className="card">
                <h3>{tv.overlayChartTitle}</h3>
                <MeasuredVsPredictedChart
                  predictedCurve={liveDatasetEvaluation.predictedCurve}
                  groups={splitGroups}
                  areaBasis={activeDataset.metadata.areaBasis}
                  t={t}
                />
              </section>

              <section className="card">
                <div className="row-between">
                  <h3>{tv.residualChartTitle}</h3>
                  <div
                    className="segmented compact-ref-toggle"
                    role="group"
                    aria-label={tv.residualChartTitle}
                    data-testid="residual-mode-toggle"
                  >
                    <button
                      type="button"
                      className={residualMode === 'voltage' ? 'active' : ''}
                      aria-pressed={residualMode === 'voltage'}
                      onClick={() => patchSession({ residualMode: 'voltage' })}
                    >
                      {tv.residualModeVoltage}
                    </button>
                    <button
                      type="button"
                      className={residualMode === 'power' ? 'active' : ''}
                      aria-pressed={residualMode === 'power'}
                      onClick={() => patchSession({ residualMode: 'power' })}
                    >
                      {tv.residualModePower}
                    </button>
                  </div>
                </div>
                <CalibrationResidualChart
                  residuals={displayedResiduals}
                  mode={residualMode}
                  t={t}
                />
              </section>
            </>
          )}

          {/* 4. Bounded Identifiable Calibration Runner & Results */}
          <section className="card" data-testid="calibration-controls-card">
            <h3>{tv.calibrationCardTitle}</h3>

            {isL0 && (
              <div className="inline-warn" data-testid="calibration-l0-guard">
                {tv.l0BlockedNote}
              </div>
            )}

            <div className="val-locked-bio-box" data-testid="locked-biology-notice">
              <strong>{tv.lockedBiologyTitle}</strong>
              <p>{tv.lockedBiologyBody}</p>
            </div>

            <div className="val-cal-options">
              <div className="field-sub-label">{tv.tierLabel}</div>
              <div
                className="segmented full-width"
                role="group"
                aria-label={tv.tierLabel}
                data-testid="calibration-tier-toggle"
              >
                <button
                  type="button"
                  disabled={isL0 || calibrating}
                  className={effectiveTier === 'tier_1a_whole_cell' ? 'active' : ''}
                  aria-pressed={effectiveTier === 'tier_1a_whole_cell'}
                  onClick={() => patchSession({ tier: 'tier_1a_whole_cell' })}
                >
                  {tv.tier1aLabel}
                </button>
                <button
                  type="button"
                  disabled={isL0 || calibrating || !hasHalfCellData}
                  title={!hasHalfCellData ? tv.tier1bUnavailableHint : undefined}
                  className={effectiveTier === 'tier_1b_half_cell' ? 'active' : ''}
                  aria-pressed={effectiveTier === 'tier_1b_half_cell'}
                  onClick={() => patchSession({ tier: 'tier_1b_half_cell' })}
                >
                  {tv.tier1bLabel}
                </button>
              </div>

              <div className="field-sub-label" style={{ marginTop: 6 }}>
                {tv.splitLabel}
              </div>
              <div
                className="segmented full-width"
                role="group"
                aria-label={tv.splitLabel}
                data-testid="calibration-split-toggle"
              >
                <button
                  type="button"
                  disabled={calibrating}
                  className={effectiveSplitStrategy === 'alternating_loads' ? 'active' : ''}
                  aria-pressed={effectiveSplitStrategy === 'alternating_loads'}
                  onClick={() => patchSession({ splitStrategy: 'alternating_loads' })}
                >
                  {tv.splitAlternatingLabel}
                </button>
                <button
                  type="button"
                  disabled={calibrating || conditionCount < 2}
                  className={effectiveSplitStrategy === 'holdout_condition' ? 'active' : ''}
                  aria-pressed={effectiveSplitStrategy === 'holdout_condition'}
                  onClick={() => patchSession({ splitStrategy: 'holdout_condition' })}
                >
                  {tv.splitHoldoutCondLabel}
                </button>
              </div>
            </div>

            <div className="val-action-row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn-primary"
                data-testid="run-calibration-btn"
                disabled={isL0 || !activeDataset.accepted || calibrating}
                onClick={handleRunCalibration}
              >
                {calibrating
                  ? progress
                    ? `${tv.runningCalibrationBtn} (${progress.startIndex}/${progress.totalStarts})`
                    : tv.runningCalibrationBtn
                  : tv.runCalibrationBtn}
              </button>
              {calibrating && (
                <button
                  type="button"
                  className="btn-small"
                  data-testid="cancel-calibration-btn"
                  onClick={clearActiveCalibration}
                >
                  {tv.cancelCalibrationBtn}
                </button>
              )}
              {calibrationReport && !calibrating && (
                <button
                  type="button"
                  className="btn-small"
                  onClick={() => patchSession({ calibrationReport: null })}
                >
                  {tv.clearCalibrationBtn}
                </button>
              )}
            </div>

            {calibrationError && (
              <div className="inline-warn" style={{ marginTop: 8 }} role="alert">
                {calibrationError}
              </div>
            )}

            {/* Calibration Report Output */}
            {calibrationReport && calibrationReport.ok && (
              <div className="val-report-stack" data-testid="calibration-report">
                {/* Fisher Identifiability Gate Badge */}
                <div className="val-fisher-bar">
                  <span
                    className={`prov-status-badge ${
                      calibrationReport.identifiabilityVerdict === 'well_conditioned'
                        ? 'prov-status-measured'
                        : calibrationReport.identifiabilityVerdict === 'moderately_collinear'
                          ? 'prov-status-illustrative'
                          : 'prov-status-rejected'
                    }`}
                    data-testid="fisher-cond-badge"
                    data-verdict={calibrationReport.identifiabilityVerdict}
                  >
                    {tv.fisherBadgePrefix} = {formatKappa(calibrationReport.fisherConditionNumber, locale)} ·{' '}
                    {tv.verdicts[calibrationReport.identifiabilityVerdict]}
                  </span>
                  <span className="muted">
                    {tv.dofLabel}={calibrationReport.degreesOfFreedom} · {tv.maxCorrLabel}=
                    {formatNum(calibrationReport.maxAbsCorrelation, 2, locale)}
                  </span>
                </div>

                {calibrationReport.autoDroppedJLimO2 && (
                  <div className="inline-info">{tv.autoDroppedJLimNote}</div>
                )}
                {calibrationReport.multimodalWarning && (
                  <div className="inline-warn">{tv.multimodalNote}</div>
                )}

                {/* Fitted Parameters Table */}
                <h4 style={{ margin: '6px 0 2px 0' }}>{tv.fittedParamsTitle}</h4>
                <div className="val-table-wrap">
                  <table className="compare-table" data-testid="fitted-params-table">
                    <thead>
                      <tr>
                        <th>{tv.paramCol}</th>
                        <th>{tv.valueCol}</th>
                        <th>{tv.ci95Col}</th>
                        <th>{tv.boundsCol}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calibrationReport.fittedParameters.map((fp) => (
                        <tr key={fp.id}>
                          <td>
                            <strong>{fp.symbol}</strong>
                          </td>
                          <td>
                            {formatNum(fp.fittedValue, fp.id.startsWith('log10') ? 3 : 2, locale)}{' '}
                            {fp.unit}
                            {(fp.hitLowerBound || fp.hitUpperBound) && (
                              <span className="val-bound-chip">{tv.boundHitTag}</span>
                            )}
                          </td>
                          <td>
                            ±{formatNum(fp.ci95HalfWidth, fp.id.startsWith('log10') ? 3 : 2, locale)}
                          </td>
                          <td className="muted">
                            [{formatNum(fp.lowerBound, 1, locale)}, {formatNum(fp.upperBound, 1, locale)}]
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Calibration vs Held-Out Validation Scorecard */}
                <h4 style={{ margin: '8px 0 2px 0' }}>{tv.scorecardTitle}</h4>
                <div className="val-table-wrap">
                  <table className="compare-table" data-testid="calibration-scorecard">
                    <thead>
                      <tr>
                        <th>{t.research.runs.metricCol}</th>
                        <th>
                          {tv.calibrationSetCol} (n={calibrationReport.calibratedMetrics.calibration.n})
                        </th>
                        <th>
                          {tv.heldOutSetCol} (n={calibrationReport.calibratedMetrics.validation.n})
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>{tv.metricMaeV}</td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.calibration.maeV * 1000, 2, locale)}{' '}
                          {t.units.millivolts}
                        </td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.validation.maeV * 1000, 2, locale)}{' '}
                          {t.units.millivolts}
                        </td>
                      </tr>
                      <tr>
                        <td>{tv.metricRmseV}</td>
                        <td data-testid="cal-rmse-mv">
                          <strong>
                            {formatNum(calibrationReport.calibratedMetrics.calibration.rmseV * 1000, 2, locale)}{' '}
                            {t.units.millivolts}
                          </strong>
                        </td>
                        <td data-testid="val-rmse-mv">
                          <strong>
                            {formatNum(calibrationReport.calibratedMetrics.validation.rmseV * 1000, 2, locale)}{' '}
                            {t.units.millivolts}
                          </strong>
                        </td>
                      </tr>
                      <tr>
                        <td>{tv.metricR2V}</td>
                        <td>{formatNum(calibrationReport.calibratedMetrics.calibration.r2V, 4, locale)}</td>
                        <td>{formatNum(calibrationReport.calibratedMetrics.validation.r2V, 4, locale)}</td>
                      </tr>
                      <tr>
                        <td>{tv.metricBiasV}</td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.calibration.biasV * 1000, 2, locale)}{' '}
                          {t.units.millivolts}
                        </td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.validation.biasV * 1000, 2, locale)}{' '}
                          {t.units.millivolts}
                        </td>
                      </tr>
                      <tr>
                        <td>{tv.metricMaeP}</td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.calibration.maePowerMWPerM2, 1, locale)}{' '}
                          {t.units.milliwattsPerM2}
                        </td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.validation.maePowerMWPerM2, 1, locale)}{' '}
                          {t.units.milliwattsPerM2}
                        </td>
                      </tr>
                      <tr>
                        <td>{tv.metricRmseP}</td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.calibration.rmsePowerMWPerM2, 1, locale)}{' '}
                          {t.units.milliwattsPerM2}
                        </td>
                        <td>
                          {formatNum(calibrationReport.calibratedMetrics.validation.rmsePowerMWPerM2, 1, locale)}{' '}
                          {t.units.milliwattsPerM2}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <small className="catalog-note">
                  {tv.beforeFitPrefix}: {tv.calibrationSetCol}{' '}
                  {formatNum(calibrationReport.baselineMetrics.calibration.rmseV * 1000, 1, locale)}{' '}
                  {t.units.millivolts} / {tv.heldOutSetCol}{' '}
                  {formatNum(calibrationReport.baselineMetrics.validation.rmseV * 1000, 1, locale)}{' '}
                  {t.units.millivolts}
                </small>

                {/* Applicability Domain & Honesty Scope */}
                {calibrationReport.applicabilityDomain && (
                  <div className="electrochem-scope-box" data-testid="applicability-domain-box">
                    <div className="row-between" style={{ marginBottom: 4 }}>
                      <strong>{tv.domainTitle}</strong>
                      {domainCheck && (
                        <span
                          className={`prov-status-badge ${
                            domainCheck.inside ? 'prov-status-measured' : 'prov-status-illustrative'
                          }`}
                        >
                          {domainCheck.inside
                            ? tv.domainInsideBadge
                            : tv.domainExtrapolatingBadge}
                        </span>
                      )}
                    </div>
                    <div className="val-domain-lines">
                      <span>
                        {tv.domainLoadsLabel}:{' '}
                        {formatResistanceRange(
                          calibrationReport.applicabilityDomain.rExtMinOhm,
                          calibrationReport.applicabilityDomain.rExtMaxOhm,
                          locale
                        )}{' '}
                        ({formatNum(calibrationReport.applicabilityDomain.currentDensityMinApm2, 2, locale)}–
                        {formatNum(calibrationReport.applicabilityDomain.currentDensityMaxApm2, 2, locale)}{' '}
                        {t.units.amperesPerM2})
                      </span>
                      <span>
                        {tv.domainTempPhLabel}:{' '}
                        {formatNum(calibrationReport.applicabilityDomain.temperatureKMin - 273.15, 1, locale)}–
                        {formatNum(calibrationReport.applicabilityDomain.temperatureKMax - 273.15, 1, locale)}{' '}
                        {t.units.celsius}
                        {' · '}pH {formatNum(calibrationReport.applicabilityDomain.phMin, 1, locale)}–
                        {formatNum(calibrationReport.applicabilityDomain.phMax, 1, locale)}
                      </span>
                      <span>
                        {tv.domainSpacingLabel}:{' '}
                        {formatNum(calibrationReport.applicabilityDomain.spacingMMin * 100, 1, locale)}–
                        {formatNum(calibrationReport.applicabilityDomain.spacingMMax * 100, 1, locale)}{' '}
                        {t.units.centimeters}
                      </span>
                    </div>
                    <p style={{ marginTop: 4 }}>{tv.domainHonestyNote}</p>
                  </div>
                )}

                {/* Apply Overrides & Export Calibration Report JSON */}
                <div className="val-apply-export-stack">
                  <div className="val-action-row">
                    <button
                      type="button"
                      className="btn-primary"
                      data-testid="apply-calibrated-overrides-btn"
                      disabled={!canApplyReportNow}
                      title={!canApplyReportNow ? tv.blockedApplyHint : undefined}
                      onClick={handleApplyOverrides}
                    >
                      {tv.applyOverridesBtn}
                    </button>
                    {appliedOverridesBackup !== null && (
                      <button
                        type="button"
                        className="btn-small"
                        data-testid="revert-calibrated-overrides-btn"
                        onClick={handleRevertOverrides}
                      >
                        {tv.revertOverridesBtn}
                      </button>
                    )}
                  </div>
                  {appliedOverridesBackup !== null && (
                    <span className="prov-status-badge prov-status-fitted">
                      {tv.appliedOverridesBadge}
                    </span>
                  )}
                  {isReportStale && (
                    <div className="inline-warn" data-testid="calibration-stale-warning">
                      {tv.staleWarning}
                    </div>
                  )}
                  {!calibrationReport.canApplyOverrides && (
                    <div className="inline-warn" data-testid="calibration-apply-blocked-note">
                      {!calibrationReport.converged
                        ? tv.lmNonConvergedNote
                        : calibrationReport.identifiabilityVerdict ===
                            'ill_conditioned_or_non_identifiable'
                          ? tv.blockedApplyHint
                          : calibrationReport.warnings[0]
                            ? localizeCalibrationWarning(calibrationReport.warnings[0], locale)
                            : tv.blockedApplyHint}
                    </div>
                  )}

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={includeRawInExport}
                      onChange={(e) => patchSession({ includeRawInExport: e.target.checked })}
                    />
                    <span>{tv.includeRawRowsLabel}</span>
                  </label>
                  <button
                    type="button"
                    data-testid="export-calibration-report-btn"
                    onClick={handleExportReport}
                  >
                    {tv.exportReportBtn}
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
