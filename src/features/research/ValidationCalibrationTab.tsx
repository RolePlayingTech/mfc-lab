import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getPublishedBenchmarkById,
  getSyntheticVerificationFixtures,
  PUBLISHED_LITERATURE_BENCHMARKS,
} from '../../data/benchmarks/publishedBenchmarks.ts';
import {
  type CustomAnodeProfileRevision,
  loadCustomAnodeLibrary,
} from '../../data/catalogs/customMaterials.ts';
import { formatExponentialLocale, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import {
  buildCalibrationExportManifest,
  buildCalibrationInputIdentity,
  type CalibrationProgress,
  type CalibrationTier,
  checkConfigInApplicabilityDomain,
  isCalibrationReportStaleForInputs,
  type PointResidualRecord,
} from '../../simulation/calibration.ts';
import { resolveCanonicalOverridePath } from '../../simulation/engine.ts';
import type { ValidationPreviewRequest } from '../../worker/compute.worker.ts';
import {
  type AreaNormalizationBasis,
  assignCalibrationValidationSplit,
  type CodUnit,
  type ConductivityUnit,
  type CsvColumnMapping,
  type CurrentUnit,
  inferCsvColumnMapping,
  type LengthUnit,
  type ObservationDataset,
  type ObservationMetadata,
  parseObservationCsv,
  parseRfc4180Csv,
  type PowerUnit,
  type ReferenceElectrodeKind,
  type ReplicateGroup,
  type ResistanceUnit,
  type SplitStrategy,
  type TemperatureUnit,
  type TimeUnit,
  type VoltageUnit,
} from '../../simulation/experimentalData.ts';
import { serializeSimulationJson } from '../../simulation/serialization.ts';
import type { PolarizationPoint } from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import {
  downloadBlobSafe,
  localizeApplicabilityViolation,
  localizeCalibrationWarning,
  localizeCsvIssueCode,
  localizeCsvValidationIssue,
  MAX_IMPORT_FILE_BYTES,
  VALIDATION_EXTRA_I18N,
} from './researchI18n.ts';

import {
  buildValidationPreviewIdentityKey,
  checkCalibrationMaterialApplicability,
  checkDatasetMaterialApplicability,
  createCalibrationJobCoordinator,
  createDatasetMaterialBindingFromProfile,
  createValidationPreviewController,
  INITIAL_VALIDATION_PREVIEW_STATE,
  INITIAL_VALIDATION_SESSION_STATE,
  isCalibrationStaleForMaterialBinding,
  selectValidationPreviewView,
  VALIDATION_LOCAL_I18N,
  type CalibrationJobCoordinator,
  type DatasetCustomMaterialBinding,
  type ValidationPreviewController,
  type ValidationPreviewState,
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

function formatLoadCell(rOhm: number | undefined, locale: Locale, ocvShort: string): string {
  if (rOhm === undefined) return '—';
  if (!Number.isFinite(rOhm)) return ocvShort;
  return rOhm >= 100 ? formatFixedLocale(rOhm, 0, locale) : formatFixedLocale(rOhm, 1, locale);
}

interface MeasuredVsPredictedChartProps {
  predictedCurve: readonly PolarizationPoint[];
  groups: readonly ReplicateGroup[];
  areaBasis: AreaNormalizationBasis;
  t: TranslationDictionary;
  locale: Locale;
}

const MeasuredVsPredictedChart = memo(function MeasuredVsPredictedChart({
  predictedCurve,
  groups,
  areaBasis,
  t,
  locale,
}: MeasuredVsPredictedChartProps) {
  const tv = t.research.validation;
  const tx = VALIDATION_EXTRA_I18N[locale];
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

  const obsPoints = useMemo(
    () => groups.filter((g) => g.splitRole !== 'excluded'),
    [groups]
  );

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selectedPoint = useMemo(
    () => (selectedKey ? obsPoints.find((g) => g.groupKey === selectedKey) ?? null : null),
    [obsPoints, selectedKey]
  );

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

  const handlePointKeyDown = (idx: number, key: string, e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedKey((prev) => (prev === key ? null : key));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = obsPoints[(idx + 1) % obsPoints.length];
      if (next) setSelectedKey(next.groupKey);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = obsPoints[(idx - 1 + obsPoints.length) % obsPoints.length];
      if (prev) setSelectedKey(prev.groupKey);
    } else if (e.key === 'Escape') {
      setSelectedKey(null);
    }
  };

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
          {formatFixedLocale(maxV, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--chart-blue)" fontSize="9">
          {formatFixedLocale(maxV * 0.5, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          0 {t.units.millivolts}
        </text>

        {/* Right Y ticks (Power mW/m²) */}
        <text x={width - padRight + 4} y={padTop + 4} textAnchor="start" fill="var(--chart-teal)" fontSize="9.5" fontWeight="600">
          {formatFixedLocale(maxP, 0, locale)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH * 0.5 + 3} textAnchor="start" fill="var(--chart-teal)" fontSize="9">
          {formatFixedLocale(maxP * 0.5, 0, locale)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH + 3} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          {t.units.milliwattsPerM2}
        </text>

        {/* X ticks */}
        <text x={padLeft} y={height - 7} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          0
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 7} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {formatFixedLocale(maxJ * 0.5, 1, locale)} {t.units.amperesPerM2}
        </text>
        <text x={width - padRight} y={height - 7} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {formatFixedLocale(maxJ, 1, locale)} {t.units.amperesPerM2}
        </text>

        {/* Predicted solid curves */}
        {predPoints.length >= 2 && (
          <>
            <path d={vPath} fill="none" stroke="var(--chart-blue)" strokeWidth="2" />
            <path d={pPath} fill="none" stroke="var(--chart-teal)" strokeWidth="2.1" />
          </>
        )}

        {/* Measured discrete points + ±SD error bars (tap & keyboard accessible) */}
        {obsPoints.map((g, idx) => {
          const cx = toX(g.currentDensityMeanApm2);
          const cyV = toYV(g.voltageMeanV * 1000);
          const cyP = toYP(g.powerDensityMeanWpm2 * 1000);
          const vHi = toYV((g.voltageMeanV + g.voltageSdV) * 1000);
          const vLo = toYV(Math.max(0, g.voltageMeanV - g.voltageSdV) * 1000);
          const pHi = toYP((g.powerDensityMeanWpm2 + g.powerDensitySdWpm2) * 1000);
          const pLo = toYP(Math.max(0, g.powerDensityMeanWpm2 - g.powerDensitySdWpm2) * 1000);
          const isVal = g.splitRole === 'validation';
          const isSelected = selectedPoint?.groupKey === g.groupKey;
          const loadTxt = formatLoadCell(g.externalResistanceOhm, locale, tx.ocvShort);
          const pointLabel = `${g.conditionId} (${isVal ? tx.splitValShort : tx.splitCalShort}), R=${loadTxt}, j=${formatFixedLocale(g.currentDensityMeanApm2, 2, locale)} ${t.units.amperesPerM2}, V=${formatFixedLocale(g.voltageMeanV * 1000, 1, locale)} ${t.units.millivolts}, P=${formatFixedLocale(g.powerDensityMeanWpm2 * 1000, 1, locale)} ${t.units.milliwattsPerM2}`;

          return (
            <g
              key={g.groupKey}
              data-obs-split={g.splitRole}
              role="button"
              tabIndex={0}
              aria-label={pointLabel}
              aria-pressed={isSelected}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelectedKey((prev) => (prev === g.groupKey ? null : g.groupKey))}
              onKeyDown={(e) => handlePointKeyDown(idx, g.groupKey, e)}
            >
              {isSelected && (
                <>
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={padTop + plotH}
                    stroke="var(--accent)"
                    strokeOpacity="0.45"
                    strokeDasharray="2 2"
                  />
                  <circle cx={cx} cy={cyV} r="6.5" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
                </>
              )}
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
              {/* Enlarged transparent touch target */}
              <circle cx={cx} cy={cyV} r="11" fill="transparent" />
              <circle cx={cx} cy={cyP} r="11" fill="transparent" />
            </g>
          );
        })}
      </svg>

      {/* Touch & keyboard point inspection readout */}
      <div
        className="chart-interactive-readout"
        data-testid="measured-vs-predicted-readout"
        aria-live="polite"
      >
        {selectedPoint ? (
          <>
            <span className="readout-pill">
              {selectedPoint.splitRole === 'validation' ? tx.splitValShort : tx.splitCalShort} ·{' '}
              {selectedPoint.conditionId}
            </span>
            <span>
              R<sub>ext</sub>:{' '}
              <strong>
                {formatLoadCell(selectedPoint.externalResistanceOhm, locale, tx.ocvShort)}
                {selectedPoint.externalResistanceOhm !== undefined &&
                Number.isFinite(selectedPoint.externalResistanceOhm)
                  ? ` ${t.units.ohms}`
                  : ''}
              </strong>
            </span>
            <span>
              n: <strong>{selectedPoint.nCell ?? selectedPoint.n}</strong>
              {selectedPoint.nAnode > 0 || selectedPoint.nCathode > 0
                ? ` (an:${selectedPoint.nAnode}, cat:${selectedPoint.nCathode})`
                : ''}
            </span>
            <span>
              j: <strong>{formatFixedLocale(selectedPoint.currentDensityMeanApm2, 2, locale)}</strong>{' '}
              {t.units.amperesPerM2}
            </span>
            <span>
              V: <strong>{formatFixedLocale(selectedPoint.voltageMeanV * 1000, 1, locale)}</strong>
              {selectedPoint.voltageSdV > 1e-6
                ? ` ± ${formatFixedLocale(selectedPoint.voltageSdV * 1000, 1, locale)}`
                : ''}{' '}
              {t.units.millivolts}
            </span>
            <span>
              P:{' '}
              <strong>
                {formatFixedLocale(selectedPoint.powerDensityMeanWpm2 * 1000, 1, locale)}
              </strong>
              {selectedPoint.powerDensitySdWpm2 > 1e-6
                ? ` ± ${formatFixedLocale(selectedPoint.powerDensitySdWpm2 * 1000, 1, locale)}`
                : ''}{' '}
              {t.units.milliwattsPerM2}
            </span>
            <button
              type="button"
              className="btn-snap"
              onClick={() => setSelectedKey(null)}
            >
              {tx.unpinPointBtn}
            </button>
          </>
        ) : (
          <span className="muted">{tx.tapInspectHint}</span>
        )}
      </div>

      {/* Collapsible accessible tabular data fallback (AGENTS.md §5) */}
      {obsPoints.length > 0 && (
        <details
          className="chart-data-table-drawer"
          data-testid="measured-vs-predicted-data-table"
        >
          <summary>
            {tx.dataTableSummary} ({obsPoints.length})
          </summary>
          <div className="chart-data-table-body">
            <table className="compare-table">
              <thead>
                <tr>
                  <th>{tx.colCondition}</th>
                  <th>{tx.colSplit}</th>
                  <th>{tx.colLoad}</th>
                  <th>{tx.colReplicates}</th>
                  <th>{tx.colCurrentDensity}</th>
                  <th>{tx.colVoltage}</th>
                  <th>{tx.colPower}</th>
                </tr>
              </thead>
              <tbody>
                {obsPoints.map((g) => (
                  <tr
                    key={g.groupKey}
                    onClick={() => setSelectedKey(g.groupKey)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>{g.conditionId}</td>
                    <td>{g.splitRole === 'validation' ? tx.splitValShort : tx.splitCalShort}</td>
                    <td>{formatLoadCell(g.externalResistanceOhm, locale, tx.ocvShort)}</td>
                    <td>{g.nCell ?? g.n}</td>
                    <td>{formatFixedLocale(g.currentDensityMeanApm2, 2, locale)}</td>
                    <td>
                      {formatFixedLocale(g.voltageMeanV * 1000, 1, locale)}
                      {g.voltageSdV > 1e-6
                        ? ` ± ${formatFixedLocale(g.voltageSdV * 1000, 1, locale)}`
                        : ''}
                    </td>
                    <td>
                      {formatFixedLocale(g.powerDensityMeanWpm2 * 1000, 1, locale)}
                      {g.powerDensitySdWpm2 > 1e-6
                        ? ` ± ${formatFixedLocale(g.powerDensitySdWpm2 * 1000, 1, locale)}`
                        : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <div className="chart-caption-strip">{tv.overlayCaption}</div>
    </div>
  );
});

interface CalibrationResidualChartProps {
  residuals: readonly PointResidualRecord[];
  mode: 'voltage' | 'power';
  t: TranslationDictionary;
  locale: Locale;
}

const CalibrationResidualChart = memo(function CalibrationResidualChart({
  residuals,
  mode,
  t,
  locale,
}: CalibrationResidualChartProps) {
  const tv = t.research.validation;
  const tx = VALIDATION_EXTRA_I18N[locale];
  const width = 360;
  const height = 148;
  const padLeft = 40;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selectedResidual = useMemo(
    () => (selectedKey ? residuals.find((r) => r.groupKey === selectedKey) ?? null : null),
    [residuals, selectedKey]
  );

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

  const formatSigned = (val: number, digits: number) => {
    const absTxt = formatFixedLocale(Math.abs(val), digits, locale);
    if (Math.abs(val) < Math.pow(10, -(digits + 1))) return absTxt;
    return `${val >= 0 ? '+' : '−'}${absTxt}`;
  };

  const handleResidualKeyDown = (idx: number, key: string, e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedKey((prev) => (prev === key ? null : key));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = residuals[(idx + 1) % residuals.length];
      if (next) setSelectedKey(next.groupKey);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = residuals[(idx - 1 + residuals.length) % residuals.length];
      if (prev) setSelectedKey(prev.groupKey);
    } else if (e.key === 'Escape') {
      setSelectedKey(null);
    }
  };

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
          +{formatFixedLocale(maxAbs, 0, locale)}
        </text>
        <text x={padLeft - 4} y={yZero + 3} textAnchor="end" fill="var(--text)" fontSize="9" fontWeight="600">
          0 {unitTxt}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          −{formatFixedLocale(maxAbs, 0, locale)}
        </text>

        <text x={padLeft} y={height - 7} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          0
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 7} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {formatFixedLocale(maxJ * 0.5, 1, locale)} {t.units.amperesPerM2}
        </text>
        <text x={width - padRight} y={height - 7} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {formatFixedLocale(maxJ, 1, locale)} {t.units.amperesPerM2}
        </text>

        {residuals.map((r, idx) => {
          const val = values[idx];
          const cx = toX(r.currentDensityApm2);
          const cy = toY(val);
          const isVal = r.splitRole === 'validation';
          const isSelected = selectedResidual?.groupKey === r.groupKey;
          const color = isVal ? 'var(--chart-amber)' : 'var(--chart-blue)';
          const loadTxt = formatLoadCell(r.externalResistanceOhm, locale, tx.ocvShort);
          const pointLabel = `${r.conditionId} (${isVal ? tx.splitValShort : tx.splitCalShort}), R=${loadTxt}, ${mode === 'voltage' ? `ΔV=${formatSigned(r.voltageResidualV * 1000, 1)} ${t.units.millivolts}` : `ΔP=${formatSigned(r.powerResidualMWPerM2, 1)} ${t.units.milliwattsPerM2}`}, z=${formatSigned(r.normalizedResidualZ, 2)}`;

          return (
            <g
              key={r.groupKey}
              data-residual-split={r.splitRole}
              role="button"
              tabIndex={0}
              aria-label={pointLabel}
              aria-pressed={isSelected}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelectedKey((prev) => (prev === r.groupKey ? null : r.groupKey))}
              onKeyDown={(e) => handleResidualKeyDown(idx, r.groupKey, e)}
            >
              <line x1={cx} y1={yZero} x2={cx} y2={cy} stroke={color} strokeOpacity="0.65" strokeWidth="1.3" />
              {isSelected && (
                <circle cx={cx} cy={cy} r="6.8" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
              )}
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
              <circle cx={cx} cy={cy} r="11" fill="transparent" />
            </g>
          );
        })}
      </svg>

      {/* Touch & keyboard residual inspection readout */}
      <div
        className="chart-interactive-readout"
        data-testid="calibration-residual-readout"
        aria-live="polite"
      >
        {selectedResidual ? (
          <>
            <span className="readout-pill">
              {selectedResidual.splitRole === 'validation' ? tx.splitValShort : tx.splitCalShort} ·{' '}
              {selectedResidual.conditionId}
            </span>
            <span>
              R<sub>ext</sub>:{' '}
              <strong>
                {formatLoadCell(selectedResidual.externalResistanceOhm, locale, tx.ocvShort)}
                {selectedResidual.externalResistanceOhm !== undefined &&
                Number.isFinite(selectedResidual.externalResistanceOhm)
                  ? ` ${t.units.ohms}`
                  : ''}
              </strong>
            </span>
            <span>
              ΔV:{' '}
              <strong>{formatSigned(selectedResidual.voltageResidualV * 1000, 1)}</strong>{' '}
              {t.units.millivolts}
            </span>
            <span>
              ΔP:{' '}
              <strong>{formatSigned(selectedResidual.powerResidualMWPerM2, 1)}</strong>{' '}
              {t.units.milliwattsPerM2}
            </span>
            <span>
              z: <strong>{formatSigned(selectedResidual.normalizedResidualZ, 2)}</strong>
            </span>
            <button
              type="button"
              className="btn-snap"
              onClick={() => setSelectedKey(null)}
            >
              {tx.unpinPointBtn}
            </button>
          </>
        ) : (
          <span className="muted">{tx.tapInspectHint}</span>
        )}
      </div>

      {/* Collapsible accessible tabular data fallback (AGENTS.md §5) */}
      <details
        className="chart-data-table-drawer"
        data-testid="calibration-residual-data-table"
      >
        <summary>
          {tx.dataTableSummary} ({residuals.length})
        </summary>
        <div className="chart-data-table-body">
          <table className="compare-table">
            <thead>
              <tr>
                <th>{tx.colCondition}</th>
                <th>{tx.colSplit}</th>
                <th>{tx.colLoad}</th>
                <th>{tx.colCurrentDensity}</th>
                <th>{tx.colObsPredVoltage}</th>
                <th>{tx.colVoltageResidual}</th>
                <th>{tx.colPowerResidual}</th>
                <th>{tx.colZScore}</th>
              </tr>
            </thead>
            <tbody>
              {residuals.map((r) => (
                <tr
                  key={r.groupKey}
                  onClick={() => setSelectedKey(r.groupKey)}
                  style={{ cursor: 'pointer' }}
                >
                  <td>{r.conditionId}</td>
                  <td>{r.splitRole === 'validation' ? tx.splitValShort : tx.splitCalShort}</td>
                  <td>{formatLoadCell(r.externalResistanceOhm, locale, tx.ocvShort)}</td>
                  <td>{formatFixedLocale(r.currentDensityApm2, 2, locale)}</td>
                  <td>
                    {formatFixedLocale(r.observedVoltageV * 1000, 1, locale)} /{' '}
                    {formatFixedLocale(r.predictedVoltageV * 1000, 1, locale)}
                  </td>
                  <td>{formatSigned(r.voltageResidualV * 1000, 1)}</td>
                  <td>{formatSigned(r.powerResidualMWPerM2, 1)}</td>
                  <td>{formatSigned(r.normalizedResidualZ, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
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
  const tx = VALIDATION_EXTRA_I18N[locale];
  const vl = VALIDATION_LOCAL_I18N[locale];
  const { liveConfig: config, runExperimentalCalibration, cancelExperimentalCalibration } = sim;
  const isL0 = config.fidelity === 'L0';

  const syntheticFixtures = useMemo(() => getSyntheticVerificationFixtures(), []);

  const {
    selectedSourceId,
    rawCsvText,
    csvMapping,
    csvMetadata,
    datasetMaterialBinding,
    selectedBenchmark,
    tier,
    splitStrategy,
    residualMode,
    includeRawInExport,
    calibrationReport,
    calibrationSourceSnapshot,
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
  const [calCancelNotice, setCalCancelNotice] = useState<string | null>(null);
  const [mapperOpen, setMapperOpen] = useState(false);

  const csvFileInputRef = useRef<HTMLInputElement>(null);

  const runCalFnRef = useRef(runExperimentalCalibration);
  const cancelCalFnRef = useRef(cancelExperimentalCalibration);
  const calibrationCoordinatorRef = useRef<CalibrationJobCoordinator | null>(null);

  useEffect(() => {
    runCalFnRef.current = runExperimentalCalibration;
    cancelCalFnRef.current = cancelExperimentalCalibration;
  }, [runExperimentalCalibration, cancelExperimentalCalibration]);

  const ensureCalibrationCoordinator = useCallback((): CalibrationJobCoordinator => {
    if (calibrationCoordinatorRef.current == null) {
      calibrationCoordinatorRef.current = createCalibrationJobCoordinator(
        (...args) => runCalFnRef.current(...args),
        (...args) => cancelCalFnRef.current(...args)
      );
    }
    return calibrationCoordinatorRef.current;
  }, []);

  useEffect(() => {
    return () => {
      calibrationCoordinatorRef.current?.cancelActive();
    };
  }, []);

  // Re-parse immutable rawCsvText cleanly whenever mapping or metadata changes;
  // default split respects explicit CSV split roles ('manual') when present.
  const activeDataset: ObservationDataset | null = useMemo(() => {
    if (!rawCsvText || !csvMapping || !csvMetadata) return null;
    return parseObservationCsv(rawCsvText, csvMapping, csvMetadata, splitStrategy);
  }, [rawCsvText, csvMapping, csvMetadata, splitStrategy]);

  const hasExplicitSplitRoles = Boolean(activeDataset?.hasExplicitSplitRoles);

  const conditionCount = useMemo(
    () => (activeDataset ? new Set(activeDataset.replicateGroups.map((g) => g.conditionId)).size : 0),
    [activeDataset]
  );

  const effectiveSplitStrategy: SplitStrategy =
    splitStrategy === 'manual' && hasExplicitSplitRoles
      ? 'manual'
      : splitStrategy === 'holdout_condition' && conditionCount >= 2
        ? 'holdout_condition'
        : 'alternating_loads';

  const splitGroups = useMemo(() => {
    if (!activeDataset) return [];
    return assignCalibrationValidationSplit(activeDataset.replicateGroups, effectiveSplitStrategy);
  }, [activeDataset, effectiveSplitStrategy]);

  const hasHalfCellData = useMemo(() => {
    if (!activeDataset || activeDataset.metadata.referenceElectrode === 'none') return false;
    const calGroups = splitGroups.filter((g) => g.splitRole === 'calibration');
    const anodeCount = calGroups.filter((g) => g.anodePotentialMeanSheV !== undefined).length;
    const cathodeCount = calGroups.filter((g) => g.cathodePotentialMeanSheV !== undefined).length;
    return anodeCount >= 4 && cathodeCount >= 4;
  }, [activeDataset, splitGroups]);

  // Automatically reset tier/split away from disabled options when mapping/metadata changes
  useEffect(() => {
    if (activeDataset && tier === 'tier_1b_half_cell' && !hasHalfCellData) {
      patchSession({ tier: 'tier_1a_whole_cell' });
    }
  }, [activeDataset, tier, hasHalfCellData, patchSession]);

  useEffect(() => {
    if (!activeDataset) return;
    if (splitStrategy === 'manual' && !hasExplicitSplitRoles) {
      patchSession({ splitStrategy: 'alternating_loads' });
    } else if (splitStrategy === 'holdout_condition' && conditionCount < 2) {
      patchSession({ splitStrategy: hasExplicitSplitRoles ? 'manual' : 'alternating_loads' });
    }
  }, [activeDataset, splitStrategy, hasExplicitSplitRoles, conditionCount, patchSession]);

  // Auto-open unit/area mapper whenever imported CSV headers have ambiguous units
  const ambiguousUnitCount = csvMapping?.ambiguousUnitColumns?.length ?? 0;
  const isMapperExpanded = mapperOpen || ambiguousUnitCount > 0;

  const effectiveTier: CalibrationTier =
    tier === 'tier_1b_half_cell' && hasHalfCellData ? 'tier_1b_half_cell' : 'tier_1a_whole_cell';

  // Local custom anode revisions available for explicit dataset binding (#45)
  const customMaterialRevisions = useMemo(() => {
    const store = loadCustomAnodeLibrary();
    const byKey = new Map<string, { revision: CustomAnodeProfileRevision; archived: boolean }>();
    for (const hist of Object.values(store.profiles)) {
      for (const rev of hist.revisions) {
        const key = `${rev.profileId}@${rev.revisionId}`;
        byKey.set(key, { revision: rev, archived: hist.archived || rev.archived });
      }
    }
    if (config.customAnodeProfile) {
      const activeKey = `${config.customAnodeProfile.profileId}@${config.customAnodeProfile.revisionId}`;
      if (!byKey.has(activeKey)) {
        byKey.set(activeKey, {
          revision: config.customAnodeProfile,
          archived: config.customAnodeProfile.archived,
        });
      }
    }
    return Array.from(byKey.values()).sort((a, b) => {
      const byName = a.revision.name.localeCompare(b.revision.name);
      return byName !== 0 ? byName : b.revision.revisionNumber - a.revision.revisionNumber;
    });
  }, [config.customAnodeProfile]);

  const datasetMaterialCheck = useMemo(
    () => checkDatasetMaterialApplicability(config, datasetMaterialBinding),
    [config, datasetMaterialBinding]
  );

  const calibrationMaterialCheck = useMemo(
    () =>
      checkCalibrationMaterialApplicability(
        config,
        calibrationSourceSnapshot,
        datasetMaterialBinding
      ),
    [config, calibrationSourceSnapshot, datasetMaterialBinding]
  );

  // Immutable full-input staleness check across config (incl. customAnodeProfile revision/hash),
  // dataset/mapping, dataset material binding, split, tier & versions (#36, #45)
  const isReportStale = useMemo(
    () =>
      isCalibrationReportStaleForInputs(calibrationReport, {
        config,
        dataset: activeDataset,
        mapping: csvMapping,
        splitStrategy: effectiveSplitStrategy,
        splitGroups,
        tier: effectiveTier,
      }) ||
      isCalibrationStaleForMaterialBinding(calibrationSourceSnapshot, datasetMaterialBinding),
    [
      calibrationReport,
      config,
      activeDataset,
      csvMapping,
      effectiveSplitStrategy,
      splitGroups,
      effectiveTier,
      calibrationSourceSnapshot,
      datasetMaterialBinding,
    ]
  );

  // Immutable current calibration input identity key for active-job invalidation (#36, #45)
  const currentCalibrationInputKey = useMemo(() => {
    if (!activeDataset || !activeDataset.accepted) return null;
    return buildCalibrationInputIdentity({
      config,
      dataset: activeDataset,
      mapping: csvMapping,
      splitStrategy: effectiveSplitStrategy,
      splitGroups,
      tier: effectiveTier,
      autoDropJLimO2: true,
    });
  }, [config, activeDataset, csvMapping, effectiveSplitStrategy, splitGroups, effectiveTier]);

  // Immediately cancel in-flight calibration if any effective input (config, custom profile revision,
  // dataset, mapping, binding, split, tier) changed
  useEffect(() => {
    calibrationCoordinatorRef.current?.invalidateIfInputChanged(
      currentCalibrationInputKey,
      datasetMaterialBinding
    );
  }, [currentCalibrationInputKey, datasetMaterialBinding]);

  // Only pass a non-stale calibration report into the validation preview worker so mismatched overrides never leak
  const effectiveCalibrationReportForPreview =
    calibrationReport && calibrationReport.ok && !isReportStale ? calibrationReport : null;

  const hasPreviewWork = Boolean(
    selectedBenchmark ||
      (activeDataset &&
        activeDataset.accepted &&
        activeDataset.metadata.kind === 'polarization' &&
        splitGroups.length > 0)
  );

  const currentPreviewIdentityKey = useMemo(() => {
    if (!hasPreviewWork) return null;
    return buildValidationPreviewIdentityKey({
      config,
      isL0,
      selectedBenchmark,
      activeDataset,
      mapping: csvMapping,
      splitStrategy: effectiveSplitStrategy,
      splitGroups,
      effectiveCalibrationReport: effectiveCalibrationReportForPreview,
    });
  }, [
    hasPreviewWork,
    config,
    isL0,
    selectedBenchmark,
    activeDataset,
    csvMapping,
    effectiveSplitStrategy,
    splitGroups,
    effectiveCalibrationReportForPreview,
  ]);

  const currentPreviewRequest = useMemo<ValidationPreviewRequest | null>(() => {
    if (!hasPreviewWork) return null;
    return {
      config,
      isL0,
      activeDataset,
      splitGroups,
      calibrationReport: effectiveCalibrationReportForPreview,
      selectedBenchmark,
    };
  }, [
    hasPreviewWork,
    config,
    isL0,
    activeDataset,
    splitGroups,
    effectiveCalibrationReportForPreview,
    selectedBenchmark,
  ]);

  // Persistent off-thread validation/benchmark preview controller bound to immutable input identity (#31)
  const [previewState, setPreviewState] = useState<ValidationPreviewState>(
    INITIAL_VALIDATION_PREVIEW_STATE
  );
  const previewControllerRef = useRef<ValidationPreviewController | null>(null);

  const ensurePreviewController = useCallback((): ValidationPreviewController => {
    if (previewControllerRef.current == null) {
      previewControllerRef.current = createValidationPreviewController({
        createWorker: () =>
          new Worker(new URL('../../worker/compute.worker.ts', import.meta.url), {
            type: 'module',
          }),
        onStateChange: (next) => setPreviewState(next),
      });
    }
    return previewControllerRef.current;
  }, []);

  useEffect(() => {
    return () => {
      previewControllerRef.current?.dispose();
      previewControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const ctrl = ensurePreviewController();
    if (!hasPreviewWork || !currentPreviewIdentityKey || !currentPreviewRequest) {
      ctrl.clear();
      return;
    }
    const debounceMs = config.fidelity === 'L2' ? 75 : 12;
    ctrl.schedule(currentPreviewIdentityKey, currentPreviewRequest, debounceMs);
  }, [
    hasPreviewWork,
    currentPreviewIdentityKey,
    currentPreviewRequest,
    config.fidelity,
    ensurePreviewController,
  ]);

  const handleRetryPreview = () => {
    if (!currentPreviewIdentityKey || !currentPreviewRequest) return;
    ensurePreviewController().retry(currentPreviewIdentityKey, currentPreviewRequest);
  };

  // Synchronous render-time identity check: prior preview results can NEVER appear under new labels (#31)
  const previewView = selectValidationPreviewView(
    previewState,
    currentPreviewIdentityKey,
    hasPreviewWork
  );
  const previewComputing = previewView.isPending;
  const liveDatasetEvaluation = previewView.isCurrent ? previewView.liveDatasetEvaluation : null;
  const benchmarkEvaluation = previewView.isCurrent ? previewView.benchmarkEvaluation : null;

  const canApplyReportNow = Boolean(
    calibrationReport &&
      calibrationReport.ok &&
      calibrationReport.canApplyOverrides &&
      !isReportStale
  );

  const canExportCurrentReport = Boolean(
    activeDataset &&
      calibrationReport &&
      calibrationReport.ok &&
      !isReportStale
  );

  const domainCheck = useMemo(() => {
    if (!calibrationReport?.applicabilityDomain) return null;
    return checkConfigInApplicabilityDomain(config, calibrationReport.applicabilityDomain);
  }, [calibrationReport, config]);

  const cancelInFlightCalibration = useCallback(() => {
    const hadActive = calibrationCoordinatorRef.current?.cancelActive() ?? false;
    if (hadActive) {
      setCalibrating(false);
      setProgress(null);
    }
    return hadActive;
  }, []);

  const clearActiveCalibration = () => {
    cancelInFlightCalibration();
    setCalCancelNotice(null);
    patchSession({
      calibrationReport: null,
      calibrationSourceSnapshot: null,
      calibrationError: null,
    });
  };

  const handleSelectBuiltin = (sourceId: string) => {
    cancelInFlightCalibration();
    setCalCancelNotice(null);

    if (!sourceId) {
      patchSession({
        selectedSourceId: '',
        selectedBenchmark: null,
        rawCsvText: null,
        csvMapping: null,
        csvMetadata: null,
        datasetMaterialBinding: null,
        calibrationReport: null,
        calibrationSourceSnapshot: null,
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
        datasetMaterialBinding: null,
        calibrationReport: null,
        calibrationSourceSnapshot: null,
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
        datasetMaterialBinding: null,
        tier: syn.metadata.referenceElectrode !== 'none' ? 'tier_1b_half_cell' : 'tier_1a_whole_cell',
        splitStrategy:
          syn.id === 'synthetic_tier1a_multicond' ? 'holdout_condition' : 'alternating_loads',
        calibrationReport: null,
        calibrationSourceSnapshot: null,
        calibrationError: null,
      });
    }
  };

  const handleImportCsvFile = async (file: File | undefined) => {
    if (!file) return;
    cancelInFlightCalibration();
    setCalCancelNotice(null);

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      patchSession({
        calibrationReport: null,
        calibrationSourceSnapshot: null,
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

      // Inspect parsed split roles so explicit CSV train/validation roles default to 'manual' (#39)
      const initialProbe = parseObservationCsv(text, inferred, meta, 'alternating_loads');
      const initialSplitStrategy: SplitStrategy = initialProbe.hasExplicitSplitRoles
        ? 'manual'
        : 'alternating_loads';

      patchSession({
        selectedSourceId: '',
        selectedBenchmark: null,
        rawCsvText: text,
        csvMapping: inferred,
        csvMetadata: meta,
        // Pre-bind imported local dataset to active custom anode revision/sample/batch when selected (#45)
        datasetMaterialBinding: config.customAnodeProfile
          ? createDatasetMaterialBindingFromProfile(config.customAnodeProfile)
          : null,
        tier:
          hasHalfCellHeaders && inferredRef !== 'none'
            ? 'tier_1b_half_cell'
            : 'tier_1a_whole_cell',
        splitStrategy: initialSplitStrategy,
        calibrationReport: null,
        calibrationSourceSnapshot: null,
        calibrationError: null,
      });
    } catch {
      patchSession({
        calibrationReport: null,
        calibrationSourceSnapshot: null,
        calibrationError: tv.csvReadFailedError,
      });
    }
  };

  const handleRunCalibration = () => {
    if (!activeDataset || !activeDataset.accepted || isL0) return;
    const coord = ensureCalibrationCoordinator();
    setCalibrating(true);
    setProgress(null);
    setCalCancelNotice(null);
    patchSession({
      calibrationReport: null,
      calibrationSourceSnapshot: null,
      calibrationError: null,
    });
    coord.dispatch(
      {
        config,
        dataset: activeDataset,
        mapping: csvMapping,
        splitStrategy: effectiveSplitStrategy,
        splitGroups,
        tier: effectiveTier,
        autoDropJLimO2: true,
        datasetMaterialBinding,
      },
      {
        onComplete: (report, snapshot) => {
          setCalibrating(false);
          setProgress(null);
          patchSession({
            calibrationReport: report,
            calibrationSourceSnapshot: snapshot,
            calibrationError:
              !report.ok && report.errorMessage
                ? report.errorCode === 'CANCELLED'
                  ? vl.unexpectedWorkerCancelError
                  : report.errorMessage
                : null,
          });
        },
        onError: (errMsg) => {
          setCalibrating(false);
          setProgress(null);
          const localizedErr = /cancelled/i.test(errMsg)
            ? vl.unexpectedWorkerCancelError
            : errMsg;
          patchSession({ calibrationError: localizedErr });
        },
        onProgress: (prog) => {
          setProgress(prog);
        },
        onInvalidated: (reason) => {
          if (reason === 'superseded') return;
          setCalibrating(false);
          setProgress(null);
          if (reason === 'inputs_changed') {
            setCalCancelNotice(tx.calibrationCancelledByEditNote);
          } else if (reason === 'identity_mismatch') {
            patchSession({ calibrationError: vl.identityMismatchError });
          } else if (reason === 'missing_identity_key') {
            patchSession({ calibrationError: vl.missingIdentityKeyError });
          }
        },
      }
    );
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
    if (!canExportCurrentReport || !activeDataset || !calibrationReport) return;
    const exportBaseConfig = calibrationSourceSnapshot?.baseConfig ?? config;
    const exportDataset = calibrationSourceSnapshot?.dataset ?? activeDataset;
    const manifest = buildCalibrationExportManifest(
      exportBaseConfig,
      exportDataset,
      calibrationReport,
      includeRawInExport,
      {
        sourceMapping: calibrationSourceSnapshot?.mapping ?? csvMapping ?? undefined,
        staleRelativeToCurrentSession: false,
      }
    );
    const exportBinding =
      calibrationSourceSnapshot?.datasetMaterialBinding ?? datasetMaterialBinding ?? undefined;
    const payload = exportBinding ? { ...manifest, datasetMaterialBinding: exportBinding } : manifest;
    downloadBlobSafe(
      `mfc-lab-calibration-${exportDataset.metadata.datasetId}.json`,
      serializeSimulationJson(payload, 2),
      'application/json'
    );
  };

  const handleExportHistoricalSnapshot = () => {
    if (!calibrationReport || !calibrationSourceSnapshot) return;
    const manifest = buildCalibrationExportManifest(
      calibrationSourceSnapshot.baseConfig,
      calibrationSourceSnapshot.dataset,
      calibrationReport,
      includeRawInExport,
      {
        sourceMapping: calibrationSourceSnapshot.mapping ?? undefined,
        staleRelativeToCurrentSession: true,
      }
    );
    const exportBinding = calibrationSourceSnapshot.datasetMaterialBinding ?? undefined;
    const payload = exportBinding ? { ...manifest, datasetMaterialBinding: exportBinding } : manifest;
    downloadBlobSafe(
      `mfc-lab-calibration-historical-${calibrationSourceSnapshot.dataset.metadata.datasetId}.json`,
      serializeSimulationJson(payload, 2),
      'application/json'
    );
  };

  const updateMaterialBinding = (nextBinding: DatasetCustomMaterialBinding | null) => {
    if (cancelInFlightCalibration()) {
      setCalCancelNotice(tx.calibrationCancelledByEditNote);
    }
    patchSession({ datasetMaterialBinding: nextBinding });
  };

  const updateMapping = (patch: Partial<CsvColumnMapping>) => {
    if (cancelInFlightCalibration()) {
      setCalCancelNotice(tx.calibrationCancelledByEditNote);
    }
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
        if (patch.codUnit !== undefined && merged.codColumn) {
          confirmedCols.add(merged.codColumn);
        }
        if (patch.timeUnit !== undefined && merged.timeColumn) {
          confirmedCols.add(merged.timeColumn);
        }
        if (confirmedCols.size > 0) {
          const remaining = existingAmbiguous.filter((col) => !confirmedCols.has(col));
          next =
            remaining.length > 0
              ? { ...baseMapping, ambiguousUnitColumns: remaining }
              : baseMapping;
        }
      }
      return {
        ...prev,
        csvMapping: next,
        calibrationReport: null,
        calibrationSourceSnapshot: null,
      };
    });
  };

  const updateMetadata = (patch: Partial<ObservationMetadata>) => {
    if (cancelInFlightCalibration()) {
      setCalCancelNotice(tx.calibrationCancelledByEditNote);
    }
    onSessionChange((prev) =>
      prev.csvMetadata
        ? {
            ...prev,
            csvMetadata: { ...prev.csvMetadata, ...patch },
            calibrationReport: null,
            calibrationSourceSnapshot: null,
          }
        : prev
    );
  };

  const displayedResiduals =
    calibrationReport && calibrationReport.ok && !isReportStale
      ? calibrationReport.residuals
      : liveDatasetEvaluation?.residuals ?? [];

  const ambiguousSet = useMemo(
    () => new Set(csvMapping?.ambiguousUnitColumns ?? []),
    [csvMapping?.ambiguousUnitColumns]
  );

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
      {previewView.isError && hasPreviewWork && (
        <div className="inline-warn" role="alert" data-testid="validation-preview-error">
          <div>
            <strong>{tx.previewErrorTitle}</strong>
          </div>
          <div style={{ marginTop: 4 }}>
            {previewView.errorKind === 'cancelled'
              ? tx.previewCancelledMessage
              : previewView.errorMessage || tx.previewWorkerFailedMessage}
          </div>
          <div style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn-small"
              data-testid="validation-preview-retry-btn"
              onClick={handleRetryPreview}
            >
              {tx.previewRetryBtn}
            </button>
          </div>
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
                          {formatNum(row.predictedCePct, 1, locale)}% (@&nbsp;
                          {formatNum(row.ceEvaluationLoadOhm, 0, locale)}&nbsp;Ω)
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
              {activeDataset.excludedRowCount > 0 && (
                <div className="val-kpi-mini" data-testid="csv-excluded-rows-count">
                  <span>{tx.excludedRowsLabel}</span>
                  <strong>{activeDataset.excludedRowCount}</strong>
                </div>
              )}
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

            {/* Dataset-to-Custom-Material Revision & Sample/Batch Binding (#45) */}
            <div
              className="electrochem-scope-box"
              style={{ marginTop: 8 }}
              data-testid="dataset-material-binding-panel"
            >
              <div className="row-between" style={{ marginBottom: 4, gap: 6, flexWrap: 'wrap' }}>
                <strong>{vl.bindingSectionTitle}</strong>
                {datasetMaterialBinding && (
                  <span
                    className={`prov-status-badge ${
                      datasetMaterialCheck.matchesActiveConfig
                        ? 'prov-status-measured'
                        : 'prov-status-illustrative'
                    }`}
                    data-testid="dataset-material-match-badge"
                    data-match-status={datasetMaterialCheck.status}
                  >
                    {datasetMaterialCheck.status === 'exact_match'
                      ? vl.matchExactBadge
                      : datasetMaterialCheck.status === 'revision_mismatch'
                        ? vl.matchRevisionMismatchBadge
                        : datasetMaterialCheck.status === 'profile_mismatch'
                          ? vl.matchProfileMismatchBadge
                          : vl.matchBuiltinMismatchBadge}
                  </span>
                )}
              </div>

              {datasetMaterialBinding && (
                <div
                  className="val-provenance-strip"
                  style={{ marginTop: 2, marginBottom: 6 }}
                  data-testid="dataset-material-binding-badge"
                >
                  <span className="prov-chip">
                    {datasetMaterialBinding.profileName} · rev #{datasetMaterialBinding.revisionNumber} ·{' '}
                    {datasetMaterialBinding.contentHash.slice(0, 8)}
                    {datasetMaterialBinding.sampleCode
                      ? ` · ${datasetMaterialBinding.sampleCode}`
                      : ''}
                    {datasetMaterialBinding.batchId
                      ? ` · ${datasetMaterialBinding.batchId}`
                      : ''}
                  </span>
                </div>
              )}

              {customMaterialRevisions.length === 0 && !datasetMaterialBinding ? (
                <p className="catalog-note" style={{ margin: 0 }}>
                  {vl.noCustomLibraryHint}
                </p>
              ) : (
                <div className="val-mapper-grid" style={{ gap: 6 }}>
                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>{vl.bindingRevisionLabel}</span>
                    <select
                      data-testid="dataset-material-revision-select"
                      value={
                        datasetMaterialBinding
                          ? `${datasetMaterialBinding.profileId}@${datasetMaterialBinding.revisionId}`
                          : ''
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          updateMaterialBinding(null);
                          return;
                        }
                        const found = customMaterialRevisions.find(
                          (item) => `${item.revision.profileId}@${item.revision.revisionId}` === val
                        );
                        if (found) {
                          updateMaterialBinding(
                            createDatasetMaterialBindingFromProfile(found.revision)
                          );
                        }
                      }}
                    >
                      <option value="">{vl.bindingUnboundOption}</option>
                      {datasetMaterialBinding &&
                        !customMaterialRevisions.some(
                          (item) =>
                            item.revision.profileId === datasetMaterialBinding.profileId &&
                            item.revision.revisionId === datasetMaterialBinding.revisionId
                        ) && (
                          <option
                            value={`${datasetMaterialBinding.profileId}@${datasetMaterialBinding.revisionId}`}
                          >
                            {datasetMaterialBinding.profileName} (rev #
                            {datasetMaterialBinding.revisionNumber} ·{' '}
                            {datasetMaterialBinding.contentHash.slice(0, 8)}
                            {datasetMaterialBinding.sampleCode
                              ? ` · ${datasetMaterialBinding.sampleCode}`
                              : ''}
                            {datasetMaterialBinding.batchId
                              ? ` · ${datasetMaterialBinding.batchId}`
                              : ''}
                            )
                          </option>
                        )}
                      {customMaterialRevisions.map(({ revision, archived }) => {
                        const key = `${revision.profileId}@${revision.revisionId}`;
                        const isActiveRev =
                          config.customAnodeProfile?.profileId === revision.profileId &&
                          config.customAnodeProfile?.revisionId === revision.revisionId &&
                          config.customAnodeProfile?.contentHash === revision.contentHash;
                        const tags: string[] = [];
                        if (isActiveRev) tags.push(vl.bindingActiveTag);
                        if (archived) tags.push(vl.bindingArchivedTag);
                        const samplePart = revision.sampleCode ? ` · ${revision.sampleCode}` : '';
                        const batchPart = revision.characterization.batchId
                          ? ` · ${revision.characterization.batchId}`
                          : '';
                        return (
                          <option key={key} value={key}>
                            {revision.name} (rev #{revision.revisionNumber} ·{' '}
                            {revision.contentHash.slice(0, 8)}
                            {samplePart}
                            {batchPart}
                            {tags.length > 0 ? ` · ${tags.join(', ')}` : ''})
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <div className="val-action-row">
                    {config.customAnodeProfile &&
                      (!datasetMaterialBinding || !datasetMaterialCheck.matchesActiveConfig) && (
                        <button
                          type="button"
                          className="btn-small"
                          data-testid="bind-active-custom-anode-btn"
                          onClick={() => {
                            if (config.customAnodeProfile) {
                              updateMaterialBinding(
                                createDatasetMaterialBindingFromProfile(config.customAnodeProfile)
                              );
                            }
                          }}
                        >
                          {vl.bindActiveCustomBtn} ({config.customAnodeProfile.name} · rev #
                          {config.customAnodeProfile.revisionNumber})
                        </button>
                      )}
                    {datasetMaterialBinding && (
                      <button
                        type="button"
                        className="btn-small"
                        data-testid="clear-material-binding-btn"
                        onClick={() => updateMaterialBinding(null)}
                      >
                        {vl.clearBindingBtn}
                      </button>
                    )}
                  </div>

                  {datasetMaterialBinding && (
                    <div className="val-mapper-row-2">
                      <label className="val-num-field">
                        <span>{vl.sampleCodeLabel}</span>
                        <input
                          type="text"
                          data-testid="dataset-sample-code-input"
                          placeholder={vl.sampleCodePlaceholder}
                          value={datasetMaterialBinding.sampleCode ?? ''}
                          onChange={(e) => {
                            const rawSample = e.target.value;
                            const next: {
                              profileId: string;
                              revisionId: string;
                              revisionNumber: number;
                              contentHash: string;
                              profileName: string;
                              sampleCode?: string;
                              batchId?: string;
                              variantLabel?: string;
                              boundAtUtc: string;
                            } = { ...datasetMaterialBinding };
                            if (rawSample.trim().length > 0) {
                              next.sampleCode = rawSample;
                            } else {
                              delete next.sampleCode;
                            }
                            updateMaterialBinding(Object.freeze(next));
                          }}
                        />
                      </label>
                      <label className="val-num-field">
                        <span>{vl.batchIdLabel}</span>
                        <input
                          type="text"
                          data-testid="dataset-batch-id-input"
                          placeholder={vl.batchIdPlaceholder}
                          value={datasetMaterialBinding.batchId ?? ''}
                          onChange={(e) => {
                            const rawBatch = e.target.value;
                            const next: {
                              profileId: string;
                              revisionId: string;
                              revisionNumber: number;
                              contentHash: string;
                              profileName: string;
                              sampleCode?: string;
                              batchId?: string;
                              variantLabel?: string;
                              boundAtUtc: string;
                            } = { ...datasetMaterialBinding };
                            if (rawBatch.trim().length > 0) {
                              next.batchId = rawBatch;
                            } else {
                              delete next.batchId;
                            }
                            updateMaterialBinding(Object.freeze(next));
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {datasetMaterialBinding && !datasetMaterialCheck.matchesActiveConfig && (
                <div
                  className="inline-warn"
                  style={{ marginTop: 6 }}
                  role="alert"
                  data-testid="dataset-material-mismatch-warning"
                >
                  <div>
                    {datasetMaterialCheck.status === 'revision_mismatch'
                      ? vl.mismatchRevisionDetailPrefix
                      : datasetMaterialCheck.status === 'profile_mismatch'
                        ? vl.mismatchProfileDetailPrefix
                        : vl.mismatchBuiltinDetailPrefix}{' '}
                    <strong>
                      {datasetMaterialBinding.profileName} (rev #
                      {datasetMaterialBinding.revisionNumber},{' '}
                      {datasetMaterialBinding.contentHash.slice(0, 8)})
                    </strong>{' '}
                    {vl.mismatchActiveSuffix}{' '}
                    <strong>
                      {datasetMaterialCheck.activeProfileName
                        ? `${datasetMaterialCheck.activeProfileName} (rev #${datasetMaterialCheck.activeRevisionNumber}, ${datasetMaterialCheck.activeContentHash?.slice(0, 8) ?? ''})`
                        : (t.research.materialLabels.anodes[datasetMaterialCheck.activeAnodeMaterialId]?.name ??
                          datasetMaterialCheck.activeAnodeMaterialId)}
                    </strong>
                    .
                  </div>
                  <div style={{ marginTop: 3 }}>{vl.mismatchApplicabilityHint}</div>
                </div>
              )}
            </div>

            {/* Progressive-disclosure unit & area-basis mapper */}
            <details
              className="provenance-drawer"
              style={{ marginTop: 8 }}
              open={isMapperExpanded}
              onToggle={(e) => setMapperOpen((e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary className="provenance-summary">
                <span className="provenance-summary-title">{tv.mappingSummaryTitle}</span>
                <span className="prov-chip">
                  {ambiguousUnitCount > 0
                    ? `${tx.unitConfirmRequiredBadge} (${ambiguousUnitCount})`
                    : tv.areaBases[csvMetadata.areaBasis]}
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
                    <span>
                      {tv.voltageUnitLabel}
                      {csvMapping.voltageColumn && ambiguousSet.has(csvMapping.voltageColumn)
                        ? ` (${csvMapping.voltageColumn})`
                        : ''}
                    </span>
                    <select
                      data-testid="csv-voltage-unit-select"
                      aria-invalid={
                        Boolean(
                          csvMapping.voltageColumn &&
                            (!csvMapping.voltageUnit || ambiguousSet.has(csvMapping.voltageColumn))
                        ) || undefined
                      }
                      value={csvMapping.voltageUnit ?? ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          updateMapping({ voltageUnit: e.target.value as VoltageUnit });
                        }
                      }}
                    >
                      {!csvMapping.voltageUnit && (
                        <option value="">{tx.selectUnitPlaceholder}</option>
                      )}
                      <option value="mV">mV</option>
                      <option value="V">V</option>
                    </select>
                  </label>

                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>
                      {tv.resistanceUnitLabel}
                      {csvMapping.resistanceColumn && ambiguousSet.has(csvMapping.resistanceColumn)
                        ? ` (${csvMapping.resistanceColumn})`
                        : ''}
                    </span>
                    <select
                      data-testid="csv-resistance-unit-select"
                      aria-invalid={
                        Boolean(
                          csvMapping.resistanceColumn &&
                            (!csvMapping.resistanceUnit ||
                              ambiguousSet.has(csvMapping.resistanceColumn))
                        ) || undefined
                      }
                      value={csvMapping.resistanceUnit ?? ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          updateMapping({ resistanceUnit: e.target.value as ResistanceUnit });
                        }
                      }}
                    >
                      {!csvMapping.resistanceUnit && (
                        <option value="">{tx.selectUnitPlaceholder}</option>
                      )}
                      <option value="mohm">mΩ</option>
                      <option value="ohm">Ω</option>
                      <option value="kohm">kΩ</option>
                      <option value="Mohm">MΩ</option>
                    </select>
                  </label>
                </div>

                <div className="val-mapper-row-2">
                  <label className="select-field" style={{ marginTop: 0 }}>
                    <span>
                      {tv.currentUnitLabel}
                      {csvMapping.currentColumn && ambiguousSet.has(csvMapping.currentColumn)
                        ? ` (${csvMapping.currentColumn})`
                        : ''}
                    </span>
                    <select
                      data-testid="csv-current-unit-select"
                      aria-invalid={
                        Boolean(
                          csvMapping.currentColumn &&
                            (!csvMapping.currentUnit || ambiguousSet.has(csvMapping.currentColumn))
                        ) || undefined
                      }
                      value={csvMapping.currentUnit ?? ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          updateMapping({ currentUnit: e.target.value as CurrentUnit });
                        }
                      }}
                    >
                      {!csvMapping.currentUnit && (
                        <option value="">{tx.selectUnitPlaceholder}</option>
                      )}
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
                    <span>
                      {tv.powerUnitLabel}
                      {csvMapping.powerColumn && ambiguousSet.has(csvMapping.powerColumn)
                        ? ` (${csvMapping.powerColumn})`
                        : ''}
                    </span>
                    <select
                      data-testid="csv-power-unit-select"
                      aria-invalid={
                        Boolean(
                          csvMapping.powerColumn &&
                            (!csvMapping.powerUnit || ambiguousSet.has(csvMapping.powerColumn))
                        ) || undefined
                      }
                      value={csvMapping.powerUnit ?? ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          updateMapping({ powerUnit: e.target.value as PowerUnit });
                        }
                      }}
                    >
                      {!csvMapping.powerUnit && (
                        <option value="">{tx.selectUnitPlaceholder}</option>
                      )}
                      <option value="mW/m2">mW/m²</option>
                      <option value="W/m2">W/m²</option>
                      <option value="mW/cm2">mW/cm²</option>
                      <option value="uW">µW</option>
                      <option value="mW">mW</option>
                      <option value="W">W</option>
                      <option value="mW/L">mW/L</option>
                      <option value="W/m3">W/m³</option>
                    </select>
                  </label>
                </div>

                {/* Additional unit confirmation controls for mapped half-cell, T, conductivity, spacing, COD & time columns (#6) */}
                {(csvMapping.anodePotentialColumn ||
                  csvMapping.cathodePotentialColumn ||
                  csvMapping.temperatureColumn) && (
                  <div className="val-mapper-row-2">
                    {(csvMapping.anodePotentialColumn || csvMapping.cathodePotentialColumn) && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>{tx.halfCellVoltageUnitLabel}</span>
                        <select
                          data-testid="csv-halfcell-unit-select"
                          aria-invalid={Boolean(!csvMapping.halfCellVoltageUnit) || undefined}
                          value={csvMapping.halfCellVoltageUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({
                                halfCellVoltageUnit: e.target.value as VoltageUnit,
                              });
                            }
                          }}
                        >
                          {!csvMapping.halfCellVoltageUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="V">V</option>
                          <option value="mV">mV</option>
                        </select>
                      </label>
                    )}

                    {csvMapping.temperatureColumn && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>
                          {tx.temperatureUnitLabel}
                          {ambiguousSet.has(csvMapping.temperatureColumn)
                            ? ` (${csvMapping.temperatureColumn})`
                            : ''}
                        </span>
                        <select
                          data-testid="csv-temperature-unit-select"
                          aria-invalid={
                            Boolean(
                              !csvMapping.temperatureUnit ||
                                ambiguousSet.has(csvMapping.temperatureColumn)
                            ) || undefined
                          }
                          value={csvMapping.temperatureUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({
                                temperatureUnit: e.target.value as TemperatureUnit,
                              });
                            }
                          }}
                        >
                          {!csvMapping.temperatureUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="C">°C</option>
                          <option value="K">K</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

                {(csvMapping.conductivityColumn || csvMapping.spacingColumn) && (
                  <div className="val-mapper-row-2">
                    {csvMapping.conductivityColumn && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>
                          {tx.conductivityUnitLabel}
                          {ambiguousSet.has(csvMapping.conductivityColumn)
                            ? ` (${csvMapping.conductivityColumn})`
                            : ''}
                        </span>
                        <select
                          data-testid="csv-conductivity-unit-select"
                          aria-invalid={
                            Boolean(
                              !csvMapping.conductivityUnit ||
                                ambiguousSet.has(csvMapping.conductivityColumn)
                            ) || undefined
                          }
                          value={csvMapping.conductivityUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({
                                conductivityUnit: e.target.value as ConductivityUnit,
                              });
                            }
                          }}
                        >
                          {!csvMapping.conductivityUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="S/m">S/m</option>
                          <option value="mS/cm">mS/cm</option>
                          <option value="uS/cm">µS/cm</option>
                        </select>
                      </label>
                    )}

                    {csvMapping.spacingColumn && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>
                          {tx.spacingUnitLabel}
                          {ambiguousSet.has(csvMapping.spacingColumn)
                            ? ` (${csvMapping.spacingColumn})`
                            : ''}
                        </span>
                        <select
                          data-testid="csv-spacing-unit-select"
                          aria-invalid={
                            Boolean(
                              !csvMapping.spacingUnit ||
                                ambiguousSet.has(csvMapping.spacingColumn)
                            ) || undefined
                          }
                          value={csvMapping.spacingUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({ spacingUnit: e.target.value as LengthUnit });
                            }
                          }}
                        >
                          {!csvMapping.spacingUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="m">m</option>
                          <option value="cm">cm</option>
                          <option value="mm">mm</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

                {(csvMapping.codColumn || csvMapping.timeColumn) && (
                  <div className="val-mapper-row-2">
                    {csvMapping.codColumn && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>
                          {tx.codUnitLabel}
                          {ambiguousSet.has(csvMapping.codColumn)
                            ? ` (${csvMapping.codColumn})`
                            : ''}
                        </span>
                        <select
                          data-testid="csv-cod-unit-select"
                          aria-invalid={
                            Boolean(
                              !csvMapping.codUnit || ambiguousSet.has(csvMapping.codColumn)
                            ) || undefined
                          }
                          value={csvMapping.codUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({ codUnit: e.target.value as CodUnit });
                            }
                          }}
                        >
                          {!csvMapping.codUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="mg/L">mg/L</option>
                          <option value="g/L">g/L</option>
                          <option value="kg/m3">kg/m³</option>
                        </select>
                      </label>
                    )}

                    {csvMapping.timeColumn && (
                      <label className="select-field" style={{ marginTop: 0 }}>
                        <span>
                          {tx.timeUnitLabel}
                          {ambiguousSet.has(csvMapping.timeColumn)
                            ? ` (${csvMapping.timeColumn})`
                            : ''}
                        </span>
                        <select
                          data-testid="csv-time-unit-select"
                          aria-invalid={
                            Boolean(
                              !csvMapping.timeUnit || ambiguousSet.has(csvMapping.timeColumn)
                            ) || undefined
                          }
                          value={csvMapping.timeUnit ?? ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              updateMapping({ timeUnit: e.target.value as TimeUnit });
                            }
                          }}
                        >
                          {!csvMapping.timeUnit && (
                            <option value="">{tx.selectUnitPlaceholder}</option>
                          )}
                          <option value="s">s</option>
                          <option value="min">min</option>
                          <option value="h">h</option>
                          <option value="d">d</option>
                        </select>
                      </label>
                    )}
                  </div>
                )}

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
                  locale={locale}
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
                  locale={locale}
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
                  data-testid="split-manual-btn"
                  disabled={calibrating || !hasExplicitSplitRoles}
                  title={!hasExplicitSplitRoles ? tx.splitManualUnavailableHint : undefined}
                  className={effectiveSplitStrategy === 'manual' ? 'active' : ''}
                  aria-pressed={effectiveSplitStrategy === 'manual'}
                  onClick={() => patchSession({ splitStrategy: 'manual' })}
                >
                  {tx.splitManualLabel}
                </button>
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
              {effectiveSplitStrategy === 'manual' && (
                <small className="catalog-note" style={{ display: 'block', marginTop: 4 }}>
                  {tx.manualSplitActiveNote}
                </small>
              )}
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
                  onClick={() =>
                    patchSession({
                      calibrationReport: null,
                      calibrationSourceSnapshot: null,
                    })
                  }
                >
                  {tv.clearCalibrationBtn}
                </button>
              )}
            </div>

            {calCancelNotice && (
              <div className="inline-info" style={{ marginTop: 8 }} role="status" data-testid="calibration-cancelled-notice">
                {calCancelNotice}
              </div>
            )}

            {calibrationError && (
              <div
                className="inline-warn"
                style={{ marginTop: 8 }}
                role="alert"
                data-testid="calibration-error-banner"
              >
                <div>{calibrationError}</div>
                {!calibrating && activeDataset.accepted && !isL0 && (
                  <div style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn-small"
                      data-testid="retry-calibration-btn"
                      onClick={handleRunCalibration}
                    >
                      {vl.retryCalibrationBtn}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Calibration Report Output */}
            {calibrationReport && calibrationReport.ok && (
              <div className="val-report-stack" data-testid="calibration-report">
                {/* Immutable report input provenance strip */}
                <div className="val-provenance-strip" data-testid="calibration-report-provenance">
                  {isReportStale && (
                    <span className="prov-status-badge prov-status-rejected">
                      {tx.staleReportBadge}
                    </span>
                  )}
                  <small className="muted">
                    <strong>{tx.reportProvenanceTitle}:</strong> {calibrationReport.datasetTitle} ·{' '}
                    {t.topologies[calibrationReport.applicabilityDomain?.topology ?? config.topology].name}{' '}
                    · {calibrationReport.applicabilityDomain?.fidelity ?? config.fidelity} ·{' '}
                    {calibrationReport.tier === 'tier_1b_half_cell' ? tv.tier1bLabel : tv.tier1aLabel} ·{' '}
                    {calibrationReport.splitStrategyUsed === 'manual'
                      ? tx.splitManualLabel
                      : calibrationReport.splitStrategyUsed === 'holdout_condition'
                        ? tv.splitHoldoutCondLabel
                        : tv.splitAlternatingLabel}
                    {(() => {
                      const snapCustom =
                        calibrationSourceSnapshot?.baseConfig.customAnodeProfile ?? null;
                      const snapBinding =
                        calibrationSourceSnapshot?.datasetMaterialBinding ?? null;
                      const snapAnodeId =
                        calibrationSourceSnapshot?.baseConfig.anodeMaterialId ?? null;
                      if (!snapCustom && !snapBinding) return null;

                      const bindingMatchesCalibrated = Boolean(
                        snapCustom &&
                          snapBinding &&
                          snapCustom.profileId === snapBinding.profileId &&
                          snapCustom.revisionId === snapBinding.revisionId &&
                          snapCustom.contentHash === snapBinding.contentHash
                      );

                      if (snapCustom && bindingMatchesCalibrated && snapBinding) {
                        return (
                          <>
                            {' · '}
                            {vl.reportCustomMaterialLabel}: {snapCustom.name} (rev #
                            {snapCustom.revisionNumber})
                            {snapBinding.sampleCode ? ` [${snapBinding.sampleCode}]` : ''}
                            {snapBinding.batchId ? ` (${snapBinding.batchId})` : ''}
                          </>
                        );
                      }

                      const calibratedAnodeDisplay = snapCustom
                        ? `${snapCustom.name} (rev #${snapCustom.revisionNumber})${
                            snapCustom.sampleCode ? ` [${snapCustom.sampleCode}]` : ''
                          }`
                        : snapAnodeId
                          ? (t.research.materialLabels.anodes[snapAnodeId]?.name ?? snapAnodeId)
                          : null;

                      return (
                        <>
                          {calibratedAnodeDisplay && (
                            <>
                              {' · '}
                              {vl.reportActiveAnodeLabel}: {calibratedAnodeDisplay}
                            </>
                          )}
                          {snapBinding && (
                            <>
                              {' · '}
                              {vl.reportDatasetBoundMaterialLabel}: {snapBinding.profileName} (rev #
                              {snapBinding.revisionNumber})
                              {snapBinding.sampleCode ? ` [${snapBinding.sampleCode}]` : ''}
                              {snapBinding.batchId ? ` (${snapBinding.batchId})` : ''}
                            </>
                          )}
                        </>
                      );
                    })()}
                  </small>
                </div>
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
                            domainCheck.inside && calibrationMaterialCheck.matches
                              ? 'prov-status-measured'
                              : 'prov-status-illustrative'
                          }`}
                          data-testid="applicability-domain-badge"
                        >
                          {domainCheck.inside && calibrationMaterialCheck.matches
                            ? tv.domainInsideBadge
                            : tv.domainExtrapolatingBadge}
                        </span>
                      )}
                    </div>
                    <div className="val-domain-lines">
                      <span>
                        {tx.domainGeometryLabel}:{' '}
                        {formatNum(calibrationReport.applicabilityDomain.anodeAreaM2 * 1e4, 2, locale)}{' '}
                        {t.units.squareCm} /{' '}
                        {formatNum(calibrationReport.applicabilityDomain.cathodeAreaM2 * 1e4, 2, locale)}{' '}
                        {t.units.squareCm}
                        {calibrationReport.applicabilityDomain.volumeM3 !== undefined
                          ? ` / ${formatNum(calibrationReport.applicabilityDomain.volumeM3 * 1e6, 1, locale)} ${t.units.milliliters}`
                          : ''}
                      </span>
                      <span>
                        {tx.domainOcvSupportLabel}:{' '}
                        {(calibrationReport.applicabilityDomain.hasMeasuredOcv ??
                        !Number.isFinite(calibrationReport.applicabilityDomain.rExtMaxOhm))
                          ? tx.domainOcvMeasured
                          : tx.domainOcvFiniteOnly}
                      </span>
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
                    {((domainCheck && !domainCheck.inside && domainCheck.violationDetails.length > 0) ||
                      !calibrationMaterialCheck.matches) && (
                      <div style={{ marginTop: 6 }}>
                        <small>
                          <strong>{tx.domainViolationsTitle}:</strong>
                        </small>
                        <ul
                          className="val-issues-list"
                          style={{ marginTop: 3 }}
                          data-testid="applicability-violations-list"
                        >
                          {domainCheck?.violationDetails.map((vd, idx) => (
                            <li key={`${vd.kind}-${idx}`} className="val-issue-warn">
                              {localizeApplicabilityViolation(vd, locale)}
                            </li>
                          ))}
                          {!calibrationMaterialCheck.matches && (
                            <li
                              key="custom-material-mismatch"
                              className="val-issue-warn"
                              data-testid="applicability-material-violation"
                            >
                              {vl.domainMaterialViolationPrefix}{' '}
                              {calibrationMaterialCheck.calibratedLabel
                                ? (t.research.materialLabels.anodes[
                                    calibrationMaterialCheck.calibratedLabel
                                  ]?.name ?? calibrationMaterialCheck.calibratedLabel)
                                : ''}{' '}
                              {vl.domainMaterialViolationVs}{' '}
                              {calibrationMaterialCheck.activeLabel
                                ? (t.research.materialLabels.anodes[
                                    calibrationMaterialCheck.activeLabel
                                  ]?.name ?? calibrationMaterialCheck.activeLabel)
                                : ''}
                            </li>
                          )}
                        </ul>
                      </div>
                    )}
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
                      title={!canApplyReportNow ? (isReportStale ? tv.staleWarning : tv.blockedApplyHint) : undefined}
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
                      <div>{tv.staleWarning}</div>
                      <div style={{ marginTop: 4 }}>{tx.exportBlockedStaleNote}</div>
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
                    disabled={!canExportCurrentReport}
                    title={!canExportCurrentReport ? tx.exportBlockedStaleNote : undefined}
                    onClick={handleExportReport}
                  >
                    {tv.exportReportBtn}
                  </button>
                  {isReportStale && calibrationSourceSnapshot && (
                    <button
                      type="button"
                      className="btn-small"
                      data-testid="export-historical-snapshot-btn"
                      onClick={handleExportHistoricalSnapshot}
                    >
                      {tx.exportHistoricalSnapshotBtn}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
