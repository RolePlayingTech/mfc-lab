import { memo, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { formatExponentialLocale, formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { sheToAgAgClV } from '../../simulation/constants.ts';
import type {
  CathodeTafelDiagnostics,
  DerivedOhmicBreakdown,
  L2SpatialProfile,
  LossBreakdown,
  PolarizationPeakStatus,
  PolarizationPoint,
  SensitivityBar,
  SolverStatus,
} from '../../simulation/types.ts';
import { ANALYSIS_CHART_I18N } from './analysisChartI18n.ts';

function sampleEvenIndices(length: number, maxRows = 12): number[] {
  if (length <= 0) return [];
  if (length <= maxRows) {
    return Array.from({ length }, (_, idx) => idx);
  }
  const indices: number[] = [];
  const last = length - 1;
  const step = last / (maxRows - 1);
  let prev = -1;
  for (let i = 0; i < maxRows; i++) {
    const idx = i === maxRows - 1 ? last : Math.round(i * step);
    if (idx !== prev) {
      indices.push(idx);
      prev = idx;
    }
  }
  return indices;
}

export interface OperatingPointMarker {
  currentDensityApm2: number;
  voltageV: number;
  powerDensityWpm2: number;
  externalResistanceOhm?: number | null;
}

interface PolarizationChartProps {
  points: PolarizationPoint[];
  comparePoints?: PolarizationPoint[];
  compareLabel?: string;
  voltageLabel: string;
  powerLabel: string;
  operatingPoint?: OperatingPointMarker;
  peakPowerPoint?: OperatingPointMarker;
  peakStatus?: PolarizationPeakStatus;
  comparePeakPowerPoint?: OperatingPointMarker;
  comparePeakStatus?: PolarizationPeakStatus;
  anodeAreaCm2?: number;
  cathodeAreaCm2?: number;
  frozenStateCaption?: boolean;
  t: TranslationDictionary;
  locale?: Locale;
}

function diamondPoints(cx: number, cy: number, r: number): string {
  return `${cx.toFixed(1)},${(cy - r).toFixed(1)} ${(cx + r).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + r).toFixed(1)} ${(cx - r).toFixed(1)},${cy.toFixed(1)}`;
}

function formatResistanceCompact(
  rOhm: number | null | undefined,
  ohmUnit: string,
  locale: Locale = 'en'
): string {
  if (rOhm === undefined || rOhm === null) return '—';
  if (!Number.isFinite(rOhm)) return `∞ ${ohmUnit}`;
  if (rOhm >= 1_000_000) {
    const val = rOhm / 1_000_000;
    const isWhole = Math.abs(val - Math.round(val)) < 1e-3;
    return `${formatFixedLocale(val, isWhole ? 0 : 2, locale)} M${ohmUnit}`;
  }
  if (rOhm >= 1000) {
    const val = rOhm / 1000;
    const isWhole = Math.abs(val - Math.round(val)) < 1e-3;
    return `${formatFixedLocale(val, isWhole ? 0 : val >= 100 ? 0 : 2, locale)} k${ohmUnit}`;
  }
  return `${formatFixedLocale(rOhm, rOhm >= 100 ? 0 : 1, locale)} ${ohmUnit}`;
}

export const PolarizationChart = /*#__PURE__*/ memo(function PolarizationChart({
  points,
  comparePoints,
  compareLabel,
  voltageLabel,
  powerLabel,
  operatingPoint,
  peakPowerPoint,
  peakStatus,
  comparePeakPowerPoint,
  comparePeakStatus,
  anodeAreaCm2,
  cathodeAreaCm2,
  frozenStateCaption = false,
  t,
  locale = 'en',
}: PolarizationChartProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const pointRefs = useRef<Array<SVGGElement | null>>([]);
  const ac = ANALYSIS_CHART_I18N[locale];

  useEffect(() => {
    setSelectedIdx((prev) => (prev !== null && prev >= points.length ? null : prev));
  }, [points.length]);

  const width = 360;
  const height = 166;
  const padLeft = 36;
  const padRight = 38;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  if (points.length < 2) {
    return (
      <div className="chart-empty">
        <span>—</span>
      </div>
    );
  }

  const allPts = comparePoints ? [...points, ...comparePoints] : points;
  const maxJ = Math.max(
    0.05,
    ...allPts.map((p) => p.currentDensityApm2),
    operatingPoint ? operatingPoint.currentDensityApm2 : 0,
    peakPowerPoint ? peakPowerPoint.currentDensityApm2 : 0
  );
  const maxV = Math.max(
    100,
    ...allPts.map((p) => p.voltageV * 1000),
    operatingPoint ? operatingPoint.voltageV * 1000 : 0,
    peakPowerPoint ? peakPowerPoint.voltageV * 1000 : 0
  );
  const maxPD = Math.max(
    1,
    ...allPts.map((p) => p.powerDensityWpm2 * 1000),
    operatingPoint ? operatingPoint.powerDensityWpm2 * 1000 : 0,
    peakPowerPoint ? peakPowerPoint.powerDensityWpm2 * 1000 : 0
  );

  const mainMaxV = Math.max(0, ...points.map((p) => p.voltageV * 1000));
  const mainMaxPD = Math.max(0, ...points.map((p) => p.powerDensityWpm2 * 1000));
  const cmpMaxV =
    comparePoints && comparePoints.length > 0
      ? Math.max(0, ...comparePoints.map((p) => p.voltageV * 1000))
      : null;
  const cmpMaxPD =
    comparePoints && comparePoints.length > 0
      ? Math.max(0, ...comparePoints.map((p) => p.powerDensityWpm2 * 1000))
      : null;

  const toX = (j: number) => padLeft + (j / maxJ) * plotW;
  const toYV = (vMv: number) => padTop + plotH - (vMv / maxV) * plotH;
  const toYP = (pMwM2: number) => padTop + plotH - (pMwM2 / maxPD) * plotH;

  const buildPaths = (pts: PolarizationPoint[]) => ({
    vPath: pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toYV(p.voltageV * 1000).toFixed(1)}`
      )
      .join(' '),
    pPath: pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toYP(p.powerDensityWpm2 * 1000).toFixed(1)}`
      )
      .join(' '),
  });

  const main = buildPaths(points);
  const cmp = comparePoints && comparePoints.length > 1 ? buildPaths(comparePoints) : null;
  const peakIsUnresolved = peakStatus !== undefined && peakStatus !== 'resolved_interior';
  const showPeakMarker = Boolean(
    !peakIsUnresolved &&
      peakPowerPoint &&
      peakPowerPoint.powerDensityWpm2 > 1e-9 &&
      peakPowerPoint.externalResistanceOhm !== null
  );
  const showCmpPeakMarker = Boolean(
    cmp &&
      (comparePeakStatus === undefined || comparePeakStatus === 'resolved_interior') &&
      comparePeakPowerPoint &&
      comparePeakPowerPoint.powerDensityWpm2 > 1e-9 &&
      comparePeakPowerPoint.externalResistanceOhm !== null
  );
  const loadMatchPct =
    showPeakMarker &&
    operatingPoint &&
    peakPowerPoint &&
    peakPowerPoint.powerDensityWpm2 > 1e-9
      ? Math.min(100, Math.max(0, (operatingPoint.powerDensityWpm2 / peakPowerPoint.powerDensityWpm2) * 100))
      : null;
  const unresolvedPeakText =
    peakStatus === 'unresolved_upper_bound'
      ? t.research.diagnostics.peakUnresolvedUpper
      : peakStatus === 'unresolved_lower_bound'
        ? t.research.diagnostics.peakUnresolvedLower
        : peakStatus === 'no_valid_operating_point'
          ? t.research.diagnostics.peakUnresolvedNone
          : null;

  const selectedPoint =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < points.length
      ? points[selectedIdx]
      : null;

  const rovingIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < points.length ? selectedIdx : 0;

  const focusPoint = (nextIdx: number) => {
    setSelectedIdx(nextIdx);
    pointRefs.current[nextIdx]?.focus();
  };

  const handlePointKeyDown = (idx: number, ev: KeyboardEvent<SVGGElement>) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      setSelectedIdx((prev) => (prev === idx ? null : idx));
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      focusPoint(Math.min(points.length - 1, idx + 1));
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      focusPoint(Math.max(0, idx - 1));
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      focusPoint(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      focusPoint(points.length - 1);
    } else if (ev.key === 'Escape') {
      setSelectedIdx(null);
    }
  };

  return (
    <div className="chart-box" data-testid="whole-cell-polarization-chart">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> {voltageLabel} ({formatFixedLocale(mainMaxV, 0, locale)}{' '}
          {t.units.millivolts})
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> {powerLabel} ({formatFixedLocale(mainMaxPD, 0, locale)}{' '}
          {t.units.milliwattsPerM2})
        </span>
        {cmp && compareLabel && cmpMaxV !== null && cmpMaxPD !== null && (
          <>
            <span className="legend-item">
              <i className="dot dot-violet" /> V ({compareLabel}) (
              {formatFixedLocale(cmpMaxV, 0, locale)} {t.units.millivolts},{' '}
              {t.research.chartDashedTag})
            </span>
            <span className="legend-item">
              <i className="dot dot-magenta" /> P ({compareLabel}) (
              {formatFixedLocale(cmpMaxPD, 0, locale)} {t.units.milliwattsPerM2},{' '}
              {t.research.chartDashedTag})
            </span>
          </>
        )}
        {operatingPoint && (
          <span className="legend-item">
            <i className="dot dot-amber" /> {t.research.diagnostics.fixedLoadMarkerLabel}
          </span>
        )}
        {showPeakMarker && (
          <span className="legend-item">
            <i className="diamond-swatch diamond-emerald" /> {t.research.diagnostics.peakPowerMarkerLabel}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={t.research.polarizationSweep}
      >
        {/* Subtle horizontal gridlines */}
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

        {/* Primary axes */}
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
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--chart-blue)" fontSize="9.5">
          {formatFixedLocale(maxV * 0.5, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          0 mV
        </text>

        {/* Right Y ticks (Power density mW/m²) */}
        <text x={width - padRight + 4} y={padTop + 4} textAnchor="start" fill="var(--chart-teal)" fontSize="9.5" fontWeight="600">
          {formatFixedLocale(maxPD, 0, locale)}
        </text>
        <text
          x={width - padRight + 4}
          y={padTop + plotH * 0.5 + 3}
          textAnchor="start"
          fill="var(--chart-teal)"
          fontSize="9.5"
        >
          {formatFixedLocale(maxPD * 0.5, 0, locale)}
        </text>
        <text
          x={width - padRight + 4}
          y={padTop + plotH + 3}
          textAnchor="start"
          fill="var(--muted)"
          fontSize="8.5"
        >
          mW/m²
        </text>

        {/* Curves */}
        <path d={main.vPath} fill="none" stroke="var(--chart-blue)" strokeWidth="2.1" />
        <path d={main.pPath} fill="none" stroke="var(--chart-teal)" strokeWidth="2.3" />
        {cmp && (
          <>
            <path d={cmp.vPath} fill="none" stroke="var(--chart-violet)" strokeWidth="1.7" strokeDasharray="4 3" />
            <path d={cmp.pPath} fill="none" stroke="var(--chart-magenta)" strokeWidth="2.1" strokeDasharray="4 3" />
          </>
        )}

        {/* Peak-Power (P_max, R_opt) marker */}
        {showPeakMarker && peakPowerPoint && (
          <>
            <line
              x1={toX(peakPowerPoint.currentDensityApm2)}
              y1={padTop}
              x2={toX(peakPowerPoint.currentDensityApm2)}
              y2={padTop + plotH}
              stroke="var(--chart-emerald)"
              strokeWidth="1"
              strokeDasharray="1.5 2.5"
              strokeOpacity="0.7"
            />
            <polygon
              data-marker="peak-power"
              points={diamondPoints(
                toX(peakPowerPoint.currentDensityApm2),
                toYP(peakPowerPoint.powerDensityWpm2 * 1000),
                4.8
              )}
              fill="var(--chart-emerald)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
          </>
        )}

        {/* Compare B Peak-Power diamond marker */}
        {showCmpPeakMarker && comparePeakPowerPoint && (
          <polygon
            data-marker="compare-peak-power"
            points={diamondPoints(
              toX(comparePeakPowerPoint.currentDensityApm2),
              toYP(comparePeakPowerPoint.powerDensityWpm2 * 1000),
              4.3
            )}
            fill="var(--chart-magenta)"
            stroke="var(--surface)"
            strokeWidth="1.3"
          />
        )}

        {/* Active fixed-load operating-point marker */}
        {operatingPoint && (
          <>
            <line
              x1={toX(operatingPoint.currentDensityApm2)}
              y1={padTop}
              x2={toX(operatingPoint.currentDensityApm2)}
              y2={padTop + plotH}
              stroke="var(--chart-amber)"
              strokeWidth="1.1"
              strokeDasharray="2 2"
              strokeOpacity="0.8"
            />
            <circle
              cx={toX(operatingPoint.currentDensityApm2)}
              cy={toYV(operatingPoint.voltageV * 1000)}
              r="3.5"
              fill="var(--chart-blue)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
            <circle
              data-marker="fixed-load"
              cx={toX(operatingPoint.currentDensityApm2)}
              cy={toYP(operatingPoint.powerDensityWpm2 * 1000)}
              r="3.9"
              fill="var(--chart-amber)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
          </>
        )}

        {/* Interactive touch/keyboard inspection targets along polarization curve */}
        {points.map((pt, idx) => {
          const cx = toX(pt.currentDensityApm2);
          const cyP = toYP(pt.powerDensityWpm2 * 1000);
          const isSelected = selectedIdx === idx;
          return (
            <g
              key={`${pt.externalResistanceOhm}-${idx}`}
              ref={(el) => {
                pointRefs.current[idx] = el;
              }}
              role="button"
              tabIndex={idx === rovingIdx ? 0 : -1}
              aria-pressed={isSelected}
              aria-label={`R=${formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}, j=${formatFixedLocale(pt.currentDensityApm2, 2, locale)} ${t.units.amperesPerM2}, V=${formatFixedLocale(pt.voltageV * 1000, 0, locale)} ${t.units.millivolts}, P=${formatFixedLocale(pt.powerDensityWpm2 * 1000, 1, locale)} ${t.units.milliwattsPerM2}`}
              style={{ cursor: 'pointer' }}
              onPointerDown={() => setSelectedIdx(idx)}
              onClick={() => setSelectedIdx(idx)}
              onFocus={() => setSelectedIdx(idx)}
              onKeyDown={(ev) => handlePointKeyDown(idx, ev)}
            >
              <circle cx={cx} cy={cyP} r={10} fill="transparent" />
              {isSelected && (
                <>
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={padTop + plotH}
                    stroke="var(--accent)"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                    pointerEvents="none"
                  />
                  <circle
                    cx={cx}
                    cy={toYV(pt.voltageV * 1000)}
                    r="3.8"
                    fill="var(--chart-blue)"
                    stroke="var(--surface)"
                    strokeWidth="1.4"
                  />
                  <circle
                    cx={cx}
                    cy={cyP}
                    r="4.2"
                    fill="var(--chart-teal)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                  />
                </>
              )}
            </g>
          );
        })}

        {/* X ticks */}
        <text x={padLeft} y={height - 6} textAnchor="start" fill="var(--muted)" fontSize="9">
          0
        </text>
        <text
          x={padLeft + plotW * 0.5}
          y={height - 6}
          textAnchor="middle"
          fill="var(--muted)"
          fontSize="9"
        >
          {formatFixedLocale(maxJ * 0.5, 2, locale)}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="9">
          {t.research.chartMaxCurrent}: {formatFixedLocale(maxJ, 2, locale)} {t.units.amperesPerM2}
        </text>
      </svg>

      {selectedPoint && (
        <div
          className="chart-interactive-readout"
          data-testid="polarization-point-readout"
          aria-live="polite"
        >
          <span className="readout-pill">{t.research.chartOperatingPoint}</span>
          <span>
            R<sub>ext</sub>:{' '}
            <strong>
              {formatResistanceCompact(selectedPoint.externalResistanceOhm, t.units.ohms, locale)}
            </strong>
          </span>
          <span>
            j<sub>a</sub>:{' '}
            <strong>{formatFixedLocale(selectedPoint.currentDensityApm2, 2, locale)}</strong>{' '}
            {t.units.amperesPerM2}
          </span>
          <span>
            V: <strong>{formatFixedLocale(selectedPoint.voltageV * 1000, 0, locale)}</strong>{' '}
            {t.units.millivolts}
          </span>
          <span>
            P/A<sub>a</sub>:{' '}
            <strong>{formatFixedLocale(selectedPoint.powerDensityWpm2 * 1000, 1, locale)}</strong>{' '}
            {t.units.milliwattsPerM2}
          </span>
          <button
            type="button"
            className="btn-snap"
            aria-label={ac.closeReadout}
            onClick={() => setSelectedIdx(null)}
          >
            ×
          </button>
        </div>
      )}

      {(frozenStateCaption || showPeakMarker || peakIsUnresolved) && (
        <div className="chart-caption-strip" data-testid="polarization-caption-strip">
          {frozenStateCaption && (
            <span className="prov-chip">{t.research.diagnostics.frozenStateSweepBadge}</span>
          )}
          {anodeAreaCm2 !== undefined && cathodeAreaCm2 !== undefined && (
            <span className="chart-caption-meta">
              {t.research.diagnostics.areaNormPrefix}: A<sub>a</sub>=
              {formatFixedLocale(anodeAreaCm2, 0, locale)} {t.units.squareCm}, A<sub>c</sub>=
              {formatFixedLocale(cathodeAreaCm2, 0, locale)} {t.units.squareCm}
            </span>
          )}
          {operatingPoint && (
            <span className="chart-caption-meta" data-testid="polarization-fixed-summary">
              R<sub>ext</sub>=
              {formatResistanceCompact(operatingPoint.externalResistanceOhm, t.units.ohms, locale)} →{' '}
              <strong>{formatFixedLocale(operatingPoint.powerDensityWpm2 * 1000, 1, locale)}</strong>{' '}
              {t.units.milliwattsPerM2}
            </span>
          )}
          {showPeakMarker && peakPowerPoint && (
            <span className="chart-caption-meta" data-testid="polarization-peak-summary">
              P<sub>max</sub>=
              <strong>{formatFixedLocale(peakPowerPoint.powerDensityWpm2 * 1000, 1, locale)}</strong>{' '}
              {t.units.milliwattsPerM2} @ R<sub>opt</sub>=
              {formatResistanceCompact(peakPowerPoint.externalResistanceOhm, t.units.ohms, locale)}
              {loadMatchPct !== null
                ? ` (${t.research.diagnostics.loadMatchPrefix}: ${formatFixedLocale(loadMatchPct, 0, locale)}%)`
                : ''}
            </span>
          )}
          {peakIsUnresolved && unresolvedPeakText && (
            <span
              className="prov-status-badge prov-status-illustrative"
              data-testid="polarization-peak-unresolved"
              data-peak-status={peakStatus}
            >
              {unresolvedPeakText}
            </span>
          )}
        </div>
      )}

      <details className="chart-data-table-details" data-testid="polarization-data-table">
        <summary className="chart-data-table-summary">
          {ac.tableSummary} ({points.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ac.colResistance}</th>
                <th scope="col">{ac.colCurrentDensity}</th>
                <th scope="col">{ac.colVoltageMv}</th>
                <th scope="col">{ac.colPowerDensity}</th>
              </tr>
            </thead>
            <tbody>
              {sampleEvenIndices(points.length, 14).map((idx) => {
                const pt = points[idx];
                return (
                  <tr key={`${pt.externalResistanceOhm}-${idx}`}>
                    <td>{formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}</td>
                    <td>{formatFixedLocale(pt.currentDensityApm2, 2, locale)}</td>
                    <td>{formatFixedLocale(pt.voltageV * 1000, 1, locale)}</td>
                    <td>{formatFixedLocale(pt.powerDensityWpm2 * 1000, 1, locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

interface HalfCellPolarizationChartProps {
  points: PolarizationPoint[];
  comparePoints?: PolarizationPoint[];
  compareLabel?: string;
  operatingPoint?: PolarizationPoint;
  peakPowerPoint?: PolarizationPoint;
  refScale: 'SHE' | 'AgAgCl';
  temperatureK: number;
  isL0: boolean;
  anodeAreaCm2: number;
  cathodeAreaCm2: number;
  t: TranslationDictionary;
  locale?: Locale;
}

function formatSignedVolts(val: number, locale: Locale = 'en'): string {
  if (Math.abs(val) < 0.005) return formatFixedLocale(0, 2, locale);
  return `${val > 0 ? '+' : '−'}${formatFixedLocale(Math.abs(val), 2, locale)}`;
}

export const HalfCellPolarizationChart = /*#__PURE__*/ memo(function HalfCellPolarizationChart({
  points,
  comparePoints,
  compareLabel,
  operatingPoint,
  peakPowerPoint,
  refScale,
  temperatureK,
  isL0,
  anodeAreaCm2,
  cathodeAreaCm2,
  t,
  locale = 'en',
}: HalfCellPolarizationChartProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const pointRefs = useRef<Array<SVGGElement | null>>([]);
  const ac = ANALYSIS_CHART_I18N[locale];

  const validPoints = points.filter(
    (p) =>
      Number.isFinite(p.anodeOperatingPotentialSheV) &&
      Number.isFinite(p.cathodeOperatingPotentialSheV)
  );

  useEffect(() => {
    setSelectedIdx((prev) => (prev !== null && prev >= validPoints.length ? null : prev));
  }, [validPoints.length]);

  if (isL0) {
    return (
      <div className="chart-unavailable-box" data-testid="half-cell-unavailable-l0">
        {t.research.diagnostics.halfCellUnavailableL0}
      </div>
    );
  }

  if (validPoints.length < 2) {
    return (
      <div className="chart-empty">
        <span>—</span>
      </div>
    );
  }

  const validCompare = comparePoints
    ? comparePoints.filter(
        (p) =>
          Number.isFinite(p.anodeOperatingPotentialSheV) &&
          Number.isFinite(p.cathodeOperatingPotentialSheV)
      )
    : undefined;
  const hasCompare = Boolean(validCompare && validCompare.length > 1);

  const toRef = (eSheV: number): number =>
    refScale === 'SHE' ? eSheV : sheToAgAgClV(eSheV, temperatureK);

  const allPts = hasCompare && validCompare ? [...validPoints, ...validCompare] : validPoints;
  const allPotentials: number[] = [];
  for (const p of allPts) {
    allPotentials.push(toRef(p.anodeOperatingPotentialSheV), toRef(p.cathodeOperatingPotentialSheV));
  }
  if (operatingPoint) {
    allPotentials.push(
      toRef(operatingPoint.anodeOperatingPotentialSheV),
      toRef(operatingPoint.cathodeOperatingPotentialSheV)
    );
  }

  const rawMinE = Math.min(...allPotentials);
  const rawMaxE = Math.max(...allPotentials);
  const spanE = Math.max(0.2, rawMaxE - rawMinE);
  const yMin = rawMinE - spanE * 0.08;
  const yMax = rawMaxE + spanE * 0.08;
  const yMid = 0.5 * (yMin + yMax);

  const maxJ = Math.max(
    0.05,
    ...allPts.map((p) => p.currentDensityApm2),
    operatingPoint ? operatingPoint.currentDensityApm2 : 0,
    peakPowerPoint ? peakPowerPoint.currentDensityApm2 : 0
  );

  const width = 360;
  const height = 170;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 20;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const toX = (j: number) => padLeft + (j / maxJ) * plotW;
  const toY = (eV: number) => padTop + plotH - ((eV - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  const buildHalfCellPaths = (pts: PolarizationPoint[]) => ({
    catPath: pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toY(
            toRef(p.cathodeOperatingPotentialSheV)
          ).toFixed(1)}`
      )
      .join(' '),
    anPath: pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toY(
            toRef(p.anodeOperatingPotentialSheV)
          ).toFixed(1)}`
      )
      .join(' '),
  });

  const main = buildHalfCellPaths(validPoints);
  const cmp = hasCompare && validCompare ? buildHalfCellPaths(validCompare) : null;
  const scaleSuffix =
    refScale === 'SHE'
      ? t.research.electrochemistryLedger.scaleShe
      : t.research.electrochemistryLedger.scaleAgAgCl;
  const showZeroLine = yMin < -0.02 && yMax > 0.02;
  const showPeakMarker = Boolean(peakPowerPoint && peakPowerPoint.powerDensityWpm2 > 1e-9);
  const selectedPoint =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < validPoints.length
      ? validPoints[selectedIdx]
      : null;
  const rovingIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < validPoints.length ? selectedIdx : 0;

  const focusPoint = (nextIdx: number) => {
    setSelectedIdx(nextIdx);
    pointRefs.current[nextIdx]?.focus();
  };

  const handlePointKeyDown = (idx: number, ev: KeyboardEvent<SVGGElement>) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      setSelectedIdx((prev) => (prev === idx ? null : idx));
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      focusPoint(Math.min(validPoints.length - 1, idx + 1));
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      focusPoint(Math.max(0, idx - 1));
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      focusPoint(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      focusPoint(validPoints.length - 1);
    } else if (ev.key === 'Escape') {
      setSelectedIdx(null);
    }
  };

  return (
    <div
      className="chart-box"
      data-testid="half-cell-polarization-chart"
      data-ref-scale={refScale}
    >
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> {t.research.diagnostics.halfCellCathodeSeries} ({scaleSuffix})
        </span>
        <span className="legend-item">
          <i className="dot dot-orange" /> {t.research.diagnostics.halfCellAnodeSeries} ({scaleSuffix})
        </span>
        {cmp && compareLabel && (
          <>
            <span className="legend-item">
              <i className="dot dot-violet" />
              <span>
                E<sub>cat</sub> ({compareLabel}, {t.research.chartDashedTag})
              </span>
            </span>
            <span className="legend-item">
              <i className="dot dot-magenta" />
              <span>
                E<sub>an</sub> ({compareLabel}, {t.research.chartDashedTag})
              </span>
            </span>
          </>
        )}
        {operatingPoint && (
          <span className="legend-item">
            <i className="dot dot-amber" /> {t.research.diagnostics.fixedLoadMarkerLabel}
          </span>
        )}
        {showPeakMarker && (
          <span className="legend-item">
            <i className="diamond-swatch diamond-emerald" /> {t.research.diagnostics.peakPowerMarkerLabel}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={`${t.research.diagnostics.halfCellChartTitle} (${scaleSuffix})`}
      >
        {/* Subtle horizontal gridlines */}
        {[0, 0.5, 1].map((frac) => {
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

        {/* Zero potential reference line */}
        {showZeroLine && (
          <line
            x1={padLeft}
            y1={toY(0)}
            x2={width - padRight}
            y2={toY(0)}
            stroke="var(--muted)"
            strokeOpacity="0.65"
            strokeDasharray="3 3"
          />
        )}

        {/* Axes */}
        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="var(--chart-axis)"
        />
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="var(--chart-axis)" />

        {/* Y axis unit header + ticks */}
        <text
          x={padLeft + 3}
          y={11}
          textAnchor="start"
          fill="var(--muted)"
          fontSize="8.5"
          fontWeight="600"
          data-testid="half-cell-axis-scale"
        >
          {t.units.volts} {scaleSuffix}
        </text>
        <text
          x={padLeft - 4}
          y={padTop + 4}
          textAnchor="end"
          fill="var(--text)"
          fontSize="9"
          fontWeight="600"
          data-testid="half-cell-y-max"
        >
          {formatSignedVolts(yMax, locale)}
        </text>
        <text
          x={padLeft - 4}
          y={padTop + plotH * 0.5 + 3}
          textAnchor="end"
          fill="var(--muted)"
          fontSize="9"
        >
          {formatSignedVolts(yMid, locale)}
        </text>
        <text
          x={padLeft - 4}
          y={padTop + plotH + 3}
          textAnchor="end"
          fill="var(--text)"
          fontSize="9"
          fontWeight="600"
          data-testid="half-cell-y-min"
        >
          {formatSignedVolts(yMin, locale)}
        </text>

        {/* Half-cell curves */}
        <path d={main.catPath} fill="none" stroke="var(--chart-blue)" strokeWidth="2.2" />
        <path d={main.anPath} fill="none" stroke="var(--chart-orange)" strokeWidth="2.2" />
        {cmp && (
          <>
            <path d={cmp.catPath} fill="none" stroke="var(--chart-violet)" strokeWidth="1.8" strokeDasharray="4 3" />
            <path d={cmp.anPath} fill="none" stroke="var(--chart-magenta)" strokeWidth="1.8" strokeDasharray="4 3" />
          </>
        )}

        {/* Peak-power markers */}
        {showPeakMarker && peakPowerPoint && (
          <>
            <line
              x1={toX(peakPowerPoint.currentDensityApm2)}
              y1={padTop}
              x2={toX(peakPowerPoint.currentDensityApm2)}
              y2={padTop + plotH}
              stroke="var(--chart-emerald)"
              strokeWidth="1"
              strokeDasharray="1.5 2.5"
              strokeOpacity="0.65"
            />
            <polygon
              points={diamondPoints(
                toX(peakPowerPoint.currentDensityApm2),
                toY(toRef(peakPowerPoint.cathodeOperatingPotentialSheV)),
                4.2
              )}
              fill="var(--chart-emerald)"
              stroke="var(--surface)"
              strokeWidth="1.3"
            />
            <polygon
              points={diamondPoints(
                toX(peakPowerPoint.currentDensityApm2),
                toY(toRef(peakPowerPoint.anodeOperatingPotentialSheV)),
                4.2
              )}
              fill="var(--chart-emerald)"
              stroke="var(--surface)"
              strokeWidth="1.3"
            />
          </>
        )}

        {/* Active fixed-load markers */}
        {operatingPoint && (
          <>
            <line
              x1={toX(operatingPoint.currentDensityApm2)}
              y1={padTop}
              x2={toX(operatingPoint.currentDensityApm2)}
              y2={padTop + plotH}
              stroke="var(--chart-amber)"
              strokeWidth="1.1"
              strokeDasharray="2 2"
              strokeOpacity="0.8"
            />
            <circle
              cx={toX(operatingPoint.currentDensityApm2)}
              cy={toY(toRef(operatingPoint.cathodeOperatingPotentialSheV))}
              r="3.6"
              fill="var(--chart-blue)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
            <circle
              cx={toX(operatingPoint.currentDensityApm2)}
              cy={toY(toRef(operatingPoint.anodeOperatingPotentialSheV))}
              r="3.6"
              fill="var(--chart-orange)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
          </>
        )}

        {/* Interactive touch/keyboard inspection targets along half-cell curves */}
        {validPoints.map((pt, idx) => {
          const cx = toX(pt.currentDensityApm2);
          const cyCat = toY(toRef(pt.cathodeOperatingPotentialSheV));
          const cyAn = toY(toRef(pt.anodeOperatingPotentialSheV));
          const isSelected = selectedIdx === idx;
          return (
            <g
              key={`${pt.externalResistanceOhm}-${idx}`}
              ref={(el) => {
                pointRefs.current[idx] = el;
              }}
              role="button"
              tabIndex={idx === rovingIdx ? 0 : -1}
              aria-pressed={isSelected}
              aria-label={`${ac.halfCellPointAriaPrefix}: R=${formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}, j=${formatFixedLocale(pt.currentDensityApm2, 2, locale)} ${t.units.amperesPerM2}, E_cat=${formatSignedVolts(toRef(pt.cathodeOperatingPotentialSheV), locale)} ${t.units.volts} ${scaleSuffix}, E_an=${formatSignedVolts(toRef(pt.anodeOperatingPotentialSheV), locale)} ${t.units.volts} ${scaleSuffix}`}
              style={{ cursor: 'pointer' }}
              onPointerDown={() => setSelectedIdx(idx)}
              onClick={() => setSelectedIdx(idx)}
              onFocus={() => setSelectedIdx(idx)}
              onKeyDown={(ev) => handlePointKeyDown(idx, ev)}
            >
              <circle cx={cx} cy={cyCat} r={10} fill="transparent" />
              <circle cx={cx} cy={cyAn} r={10} fill="transparent" />
              {isSelected && (
                <>
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={padTop + plotH}
                    stroke="var(--accent)"
                    strokeWidth="1.1"
                    strokeDasharray="2 2"
                    pointerEvents="none"
                  />
                  <circle
                    cx={cx}
                    cy={cyCat}
                    r="4"
                    fill="var(--chart-blue)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                    pointerEvents="none"
                  />
                  <circle
                    cx={cx}
                    cy={cyAn}
                    r="4"
                    fill="var(--chart-orange)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                    pointerEvents="none"
                  />
                </>
              )}
            </g>
          );
        })}

        {/* X ticks */}
        <text x={padLeft} y={height - 6} textAnchor="start" fill="var(--muted)" fontSize="9">
          0
        </text>
        <text
          x={padLeft + plotW * 0.5}
          y={height - 6}
          textAnchor="middle"
          fill="var(--muted)"
          fontSize="9"
        >
          {formatFixedLocale(maxJ * 0.5, 2, locale)}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="9">
          j<tspan baselineShift="sub" fontSize="6.5">a</tspan>: {formatFixedLocale(maxJ, 2, locale)}{' '}
          {t.units.amperesPerM2}
        </text>
      </svg>

      {selectedPoint ? (
        <div
          className="chart-interactive-readout"
          data-testid="half-cell-point-readout"
          aria-live="polite"
        >
          <span>
            R<sub>ext</sub>:{' '}
            <strong>
              {formatResistanceCompact(selectedPoint.externalResistanceOhm, t.units.ohms, locale)}
            </strong>
          </span>
          <span>
            j<sub>a</sub>:{' '}
            <strong>{formatFixedLocale(selectedPoint.currentDensityApm2, 2, locale)}</strong>{' '}
            {t.units.amperesPerM2}
          </span>
          <span>
            E<sub>cat</sub>:{' '}
            <strong>{formatSignedVolts(toRef(selectedPoint.cathodeOperatingPotentialSheV), locale)}</strong>{' '}
            {t.units.volts} {scaleSuffix}
          </span>
          <span>
            E<sub>an</sub>:{' '}
            <strong>{formatSignedVolts(toRef(selectedPoint.anodeOperatingPotentialSheV), locale)}</strong>{' '}
            {t.units.volts} {scaleSuffix}
          </span>
          <button
            type="button"
            className="btn-snap"
            aria-label={ac.closeReadout}
            onClick={() => setSelectedIdx(null)}
          >
            ×
          </button>
        </div>
      ) : (
        <div className="chart-inspect-bar">
          <span className="chart-inspect-hint">{ac.tapHint}</span>
        </div>
      )}

      <div className="chart-caption-strip">
        <span className="chart-caption-meta">{t.research.diagnostics.halfCellEquationCaption}</span>
        <span className="chart-caption-meta">
          A<sub>a</sub>={formatFixedLocale(anodeAreaCm2, 0, locale)} {t.units.squareCm} · A
          <sub>c</sub>={formatFixedLocale(cathodeAreaCm2, 0, locale)} {t.units.squareCm}
        </span>
      </div>

      <details className="chart-data-table-details" data-testid="half-cell-data-table">
        <summary className="chart-data-table-summary">
          {ac.tableSummary} ({validPoints.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ac.colResistance}</th>
                <th scope="col">{ac.colCurrentDensity}</th>
                <th scope="col">
                  {ac.colCathodePotential} {scaleSuffix}
                </th>
                <th scope="col">
                  {ac.colAnodePotential} {scaleSuffix}
                </th>
                <th scope="col">{ac.colVoltageMv}</th>
              </tr>
            </thead>
            <tbody>
              {sampleEvenIndices(validPoints.length, 14).map((idx) => {
                const pt = validPoints[idx];
                return (
                  <tr key={`${pt.externalResistanceOhm}-${idx}`}>
                    <td>{formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}</td>
                    <td>{formatFixedLocale(pt.currentDensityApm2, 2, locale)}</td>
                    <td>{formatSignedVolts(toRef(pt.cathodeOperatingPotentialSheV), locale)}</td>
                    <td>{formatSignedVolts(toRef(pt.anodeOperatingPotentialSheV), locale)}</td>
                    <td>{formatFixedLocale(pt.voltageV * 1000, 1, locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

interface CathodeTafelChartProps {
  tafel: CathodeTafelDiagnostics;
  compareTafel?: CathodeTafelDiagnostics;
  compareLabel?: string;
  t: TranslationDictionary;
  locale?: Locale;
}

export const CathodeTafelChart = /*#__PURE__*/ memo(function CathodeTafelChart({
  tafel,
  compareTafel,
  compareLabel,
  t,
  locale = 'en',
}: CathodeTafelChartProps) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const pointRefs = useRef<Array<SVGGElement | null>>([]);
  const ac = ANALYSIS_CHART_I18N[locale];

  useEffect(() => {
    setSelectedIdx((prev) => (prev !== null && prev >= tafel.points.length ? null : prev));
  }, [tafel.points.length]);

  if (!tafel.available) {
    return (
      <div className="chart-unavailable-box" data-testid="cathode-tafel-unavailable-l0">
        {t.research.diagnostics.tafelUnavailableL0}
      </div>
    );
  }

  if (tafel.points.length < 2) {
    return (
      <div className="chart-empty" data-testid="cathode-tafel-empty">
        <span>{t.research.diagnostics.tafelInsufficientPoints}</span>
      </div>
    );
  }

  const hasCmp = Boolean(compareTafel?.available && compareTafel.points.length >= 2);
  const allPts = hasCmp && compareTafel ? [...tafel.points, ...compareTafel.points] : tafel.points;

  const logValues = allPts.map((p) => p.log10CathodeCurrentDensity);
  if (tafel.operatingPoint) {
    logValues.push(tafel.operatingPoint.log10CathodeCurrentDensity);
  }
  const rawMinLog = Math.min(...logValues);
  const rawMaxLog = Math.max(...logValues);
  const logSpan = Math.max(0.4, rawMaxLog - rawMinLog);
  const xMin = rawMinLog - logSpan * 0.05;
  const xMax = rawMaxLog + logSpan * 0.08;

  const etaMaxMv = Math.max(
    80,
    ...allPts.map((p) => p.cathodeActivationLossV * 1000),
    tafel.operatingPoint ? tafel.operatingPoint.cathodeActivationLossV * 1000 : 0,
    tafel.asymptoteLine ? tafel.asymptoteLine.endEtaV * 1000 : 0
  ) * 1.08;

  const width = 360;
  const height = 166;
  const padLeft = 42;
  const padRight = 14;
  const padTop = 20;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const toX = (logJ: number) =>
    padLeft + ((logJ - xMin) / Math.max(1e-6, xMax - xMin)) * plotW;
  const toY = (etaMv: number) =>
    padTop + plotH - (Math.max(0, etaMv) / Math.max(1e-6, etaMaxMv)) * plotH;

  const buildPath = (pts: CathodeTafelDiagnostics['points']) =>
    pts
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'} ${toX(p.log10CathodeCurrentDensity).toFixed(1)} ${toY(
            p.cathodeActivationLossV * 1000
          ).toFixed(1)}`
      )
      .join(' ');

  const mainPath = buildPath(tafel.points);
  const cmpPath = hasCmp && compareTafel ? buildPath(compareTafel.points) : null;
  const showJLimLine =
    tafel.log10LimitingCurrentDensity !== null &&
    tafel.log10LimitingCurrentDensity >= xMin &&
    tafel.log10LimitingCurrentDensity <= xMax;

  const selectedPoint =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < tafel.points.length
      ? tafel.points[selectedIdx]
      : null;
  const rovingIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < tafel.points.length ? selectedIdx : 0;

  const focusPoint = (nextIdx: number) => {
    setSelectedIdx(nextIdx);
    pointRefs.current[nextIdx]?.focus();
  };

  const handlePointKeyDown = (idx: number, ev: KeyboardEvent<SVGGElement>) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      setSelectedIdx((prev) => (prev === idx ? null : idx));
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      focusPoint(Math.min(tafel.points.length - 1, idx + 1));
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      focusPoint(Math.max(0, idx - 1));
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      focusPoint(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      focusPoint(tafel.points.length - 1);
    } else if (ev.key === 'Escape') {
      setSelectedIdx(null);
    }
  };

  return (
    <div className="chart-box" data-testid="cathode-tafel-chart">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-orange" /> {t.research.diagnostics.tafelCurveSeries}
        </span>
        {tafel.tafelSlopeMvPerDec !== null && (
          <span className="legend-item" data-testid="tafel-slope-badge">
            <i className="dot dot-sky" /> {t.research.diagnostics.tafelAsymptoteSeries}:{' '}
            <strong>{formatFixedLocale(tafel.tafelSlopeMvPerDec, 1, locale)}</strong>{' '}
            {t.units.mvPerDec}
          </span>
        )}
        {cmpPath && compareLabel && (
          <span className="legend-item">
            <i className="dot dot-magenta" /> {compareLabel}
            {compareTafel?.tafelSlopeMvPerDec !== null &&
            compareTafel?.tafelSlopeMvPerDec !== undefined
              ? ` (${formatFixedLocale(compareTafel.tafelSlopeMvPerDec, 1, locale)} ${t.units.mvPerDec})`
              : ''}
          </span>
        )}
        {tafel.operatingPoint && (
          <span className="legend-item">
            <i className="dot dot-amber" /> {t.research.diagnostics.tafelOperatingMarker}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="chart-svg"
        role="img"
        aria-label={t.research.diagnostics.tafelChartTitle}
      >
        {/* Gridlines */}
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

        {/* Axes */}
        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={width - padRight}
          y2={padTop + plotH}
          stroke="var(--chart-axis)"
        />
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} stroke="var(--chart-axis)" />

        {/* Y axis unit & ticks */}
        <text
          x={padLeft + 3}
          y={11}
          textAnchor="start"
          fill="var(--muted)"
          fontSize="8.5"
          fontWeight="600"
        >
          {t.research.diagnostics.tafelYAxisLabel}
        </text>
        <text x={padLeft - 4} y={padTop + 4} textAnchor="end" fill="var(--text)" fontSize="9" fontWeight="600">
          {formatFixedLocale(etaMaxMv, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          {formatFixedLocale(etaMaxMv * 0.5, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          0
        </text>

        {/* Analytical Tafel asymptote line */}
        {tafel.asymptoteLine && (
          <line
            x1={toX(Math.max(xMin, tafel.asymptoteLine.startLog10J))}
            y1={toY(tafel.asymptoteLine.startEtaV * 1000)}
            x2={toX(Math.min(xMax, tafel.asymptoteLine.endLog10J))}
            y2={toY(tafel.asymptoteLine.endEtaV * 1000)}
            stroke="var(--chart-sky)"
            strokeWidth="1.7"
            strokeDasharray="5 3"
          />
        )}

        {/* O2 limiting current vertical marker */}
        {showJLimLine && tafel.log10LimitingCurrentDensity !== null && (
          <line
            x1={toX(tafel.log10LimitingCurrentDensity)}
            y1={padTop}
            x2={toX(tafel.log10LimitingCurrentDensity)}
            y2={padTop + plotH}
            stroke="var(--chart-red)"
            strokeWidth="1.2"
            strokeDasharray="2 2"
          />
        )}

        {/* Curves */}
        <path d={mainPath} fill="none" stroke="var(--chart-orange)" strokeWidth="2.2" />
        {cmpPath && (
          <path d={cmpPath} fill="none" stroke="var(--chart-magenta)" strokeWidth="1.9" strokeDasharray="4 3" />
        )}

        {/* Operating point marker */}
        {tafel.operatingPoint && (
          <circle
            cx={toX(tafel.operatingPoint.log10CathodeCurrentDensity)}
            cy={toY(tafel.operatingPoint.cathodeActivationLossV * 1000)}
            r="4"
            fill="var(--chart-amber)"
            stroke="var(--surface)"
            strokeWidth="1.5"
          />
        )}

        {/* Interactive touch/keyboard inspection targets along cathode Tafel curve */}
        {tafel.points.map((pt, idx) => {
          const cx = toX(pt.log10CathodeCurrentDensity);
          const cy = toY(pt.cathodeActivationLossV * 1000);
          const isSelected = selectedIdx === idx;
          return (
            <g
              key={`${pt.externalResistanceOhm}-${idx}`}
              ref={(el) => {
                pointRefs.current[idx] = el;
              }}
              role="button"
              tabIndex={idx === rovingIdx ? 0 : -1}
              aria-pressed={isSelected}
              aria-label={`${ac.tafelPointAriaPrefix}: R=${formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}, log10(j_c)=${formatFixedLocale(pt.log10CathodeCurrentDensity, 2, locale)}, j_c=${formatFixedLocale(pt.cathodeCurrentDensityApm2, 2, locale)} ${t.units.amperesPerM2}, eta_act=${formatFixedLocale(pt.cathodeActivationLossV * 1000, 1, locale)} ${t.units.millivolts}`}
              style={{ cursor: 'pointer' }}
              onPointerDown={() => setSelectedIdx(idx)}
              onClick={() => setSelectedIdx(idx)}
              onFocus={() => setSelectedIdx(idx)}
              onKeyDown={(ev) => handlePointKeyDown(idx, ev)}
            >
              <circle cx={cx} cy={cy} r={10} fill="transparent" />
              {isSelected && (
                <>
                  <line
                    x1={cx}
                    y1={padTop}
                    x2={cx}
                    y2={padTop + plotH}
                    stroke="var(--accent)"
                    strokeWidth="1.1"
                    strokeDasharray="2 2"
                    pointerEvents="none"
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r="4.2"
                    fill="var(--chart-orange)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                    pointerEvents="none"
                  />
                </>
              )}
            </g>
          );
        })}

        {/* X ticks (log10 j_c) */}
        <text x={padLeft} y={height - 6} textAnchor="start" fill="var(--muted)" fontSize="9">
          {formatFixedLocale(xMin, 1, locale)}
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 6} textAnchor="middle" fill="var(--muted)" fontSize="9">
          {t.research.diagnostics.tafelXAxisLabel}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="9">
          {formatFixedLocale(xMax, 1, locale)}
        </text>
      </svg>

      {selectedPoint ? (
        <div
          className="chart-interactive-readout"
          data-testid="cathode-tafel-point-readout"
          aria-live="polite"
        >
          <span>
            R<sub>ext</sub>:{' '}
            <strong>
              {formatResistanceCompact(selectedPoint.externalResistanceOhm, t.units.ohms, locale)}
            </strong>
          </span>
          <span>
            log<sub>10</sub>(j<sub>c</sub>):{' '}
            <strong>{formatFixedLocale(selectedPoint.log10CathodeCurrentDensity, 2, locale)}</strong>
          </span>
          <span>
            j<sub>c</sub>:{' '}
            <strong>{formatFixedLocale(selectedPoint.cathodeCurrentDensityApm2, 2, locale)}</strong>{' '}
            {t.units.amperesPerM2}
          </span>
          <span>
            η<sub>act,c</sub>:{' '}
            <strong>{formatFixedLocale(selectedPoint.cathodeActivationLossV * 1000, 1, locale)}</strong>{' '}
            {t.units.millivolts}
          </span>
          <button
            type="button"
            className="btn-snap"
            aria-label={ac.closeReadout}
            onClick={() => setSelectedIdx(null)}
          >
            ×
          </button>
        </div>
      ) : (
        <div className="chart-inspect-bar">
          <span className="chart-inspect-hint">{ac.tapHint}</span>
        </div>
      )}

      <div className="chart-caption-strip">
        {tafel.limitingCurrentDensityApm2 !== null && (
          <span className="chart-caption-meta">
            {t.research.diagnostics.tafelLimitingLineLabel}:{' '}
            <strong>{formatFixedLocale(tafel.limitingCurrentDensityApm2, 2, locale)}</strong>{' '}
            {t.units.amperesPerM2}
          </span>
        )}
        {tafel.operatingPoint && (
          <span className="chart-caption-meta">
            j<sub>c</sub>=
            {formatFixedLocale(tafel.operatingPoint.cathodeCurrentDensityApm2, 2, locale)}{' '}
            {t.units.amperesPerM2} · η<sub>act,c</sub>=
            {formatFixedLocale(tafel.operatingPoint.cathodeActivationLossV * 1000, 1, locale)}{' '}
            {t.units.millivolts}
          </span>
        )}
      </div>

      <details className="chart-data-table-details" data-testid="cathode-tafel-data-table">
        <summary className="chart-data-table-summary">
          {ac.tableSummary} ({tafel.points.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ac.colResistance}</th>
                <th scope="col">{ac.colLog10CurrentDensity}</th>
                <th scope="col">{ac.colCathodeCurrentDensity}</th>
                <th scope="col">{ac.colCathodeActivationMv}</th>
                <th scope="col">{ac.colConcentrationLossMv}</th>
              </tr>
            </thead>
            <tbody>
              {sampleEvenIndices(tafel.points.length, 14).map((idx) => {
                const pt = tafel.points[idx];
                return (
                  <tr key={`${pt.externalResistanceOhm}-${idx}`}>
                    <td>{formatResistanceCompact(pt.externalResistanceOhm, t.units.ohms, locale)}</td>
                    <td>{formatFixedLocale(pt.log10CathodeCurrentDensity, 2, locale)}</td>
                    <td>{formatFixedLocale(pt.cathodeCurrentDensityApm2, 2, locale)}</td>
                    <td>{formatFixedLocale(pt.cathodeActivationLossV * 1000, 1, locale)}</td>
                    <td>{formatFixedLocale(pt.concentrationLossV * 1000, 1, locale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

interface LossBreakdownChartProps {
  lossBreakdown: LossBreakdown;
  ohmicBreakdown: DerivedOhmicBreakdown;
  solverStatus?: SolverStatus;
  t: TranslationDictionary;
  locale?: Locale;
}

export const LossBreakdownChart = /*#__PURE__*/ memo(function LossBreakdownChart({
  lossBreakdown,
  ohmicBreakdown,
  solverStatus = 'ok',
  t,
  locale = 'en',
}: LossBreakdownChartProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const ac = ANALYSIS_CHART_I18N[locale];
  const total = Math.max(1e-6, lossBreakdown.reversibleVoltageV);
  const hasVisibleResidual = Math.abs(lossBreakdown.voltageBalanceResidualV) > 1e-4;
  const segments = [
    {
      key: 'terminal',
      label: t.research.lossLabels.terminal,
      valueV: lossBreakdown.terminalVoltageV,
      color: '#0d9488',
    },
    {
      key: 'anode',
      label: t.research.lossLabels.anodeAct,
      valueV: lossBreakdown.anodeActivationLossV,
      color: '#f59e0b',
    },
    {
      key: 'cathode',
      label: t.research.lossLabels.cathodeAct,
      valueV: lossBreakdown.cathodeActivationLossV,
      color: '#ea580c',
    },
    {
      key: 'ohmic',
      label: t.research.lossLabels.ohmic,
      valueV: lossBreakdown.ohmicLossV,
      color: '#ef4444',
    },
    {
      key: 'conc',
      label: t.research.lossLabels.concentration,
      valueV: lossBreakdown.concentrationLossV,
      color: '#8b5cf6',
    },
    ...(hasVisibleResidual
      ? [
          {
            key: 'residual',
            label: t.research.lossLabels.unclosedSurplus,
            valueV: Math.max(0, lossBreakdown.voltageBalanceResidualV),
            color: '#64748b',
          },
        ]
      : []),
  ];

  const statusNote =
    solverStatus === 'supply_limited'
      ? t.research.lossLabels.statusSupplyLimited
      : solverStatus === 'transport_limited'
        ? t.research.lossLabels.statusTransportLimited
        : solverStatus === 'open_circuit'
          ? t.research.lossLabels.statusOpenCircuit
          : solverStatus === 'no_feasible_solution'
            ? t.research.lossLabels.statusNoFeasible
            : null;

  const selectedSegment = selectedKey
    ? (segments.find((s) => s.key === selectedKey) ?? null)
    : null;

  const handleSegmentKeyDown = (idx: number, ev: KeyboardEvent<HTMLButtonElement>) => {
    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      setSelectedKey(segments[(idx + 1) % segments.length].key);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      setSelectedKey(segments[(idx - 1 + segments.length) % segments.length].key);
    } else if (ev.key === 'Escape') {
      setSelectedKey(null);
    }
  };

  return (
    <div className="loss-breakdown" data-testid="loss-breakdown-chart">
      <div className="loss-header">
        <span className="muted">
          E<sub>emf</sub> = {formatFixedLocale(lossBreakdown.reversibleVoltageV * 1000, 0, locale)}{' '}
          {t.units.millivolts}
        </span>
        <span className="muted">
          R<sub>ohmic</sub> = {formatFixedLocale(ohmicBreakdown.totalOhmicOhm, 1, locale)}{' '}
          {t.units.ohms}
        </span>
      </div>

      {statusNote && <div className="inline-warn">{statusNote}</div>}

      <div className="stacked-bar" role="group" aria-label={t.research.lossBreakdown}>
        {segments.map((seg, idx) => {
          const pct = Math.max(0, (seg.valueV / total) * 100);
          if (pct < 0.4) return null;
          const isSelected = selectedKey === seg.key;
          return (
            <button
              key={seg.key}
              type="button"
              className={`stacked-segment stacked-segment-btn ${isSelected ? 'is-selected' : ''}`}
              style={{ width: `${pct}%`, background: seg.color }}
              aria-pressed={isSelected}
              aria-label={`${seg.label}: ${formatFixedLocale(seg.valueV * 1000, 1, locale)} ${t.units.millivolts} (${formatFixedLocale(pct, 1, locale)}%)`}
              title={`${seg.label}: ${formatFixedLocale(seg.valueV * 1000, 1, locale)} ${t.units.millivolts} (${formatFixedLocale(pct, 0, locale)}%)`}
              onClick={() => setSelectedKey((prev) => (prev === seg.key ? null : seg.key))}
              onKeyDown={(ev) => handleSegmentKeyDown(idx, ev)}
            />
          );
        })}
      </div>

      {selectedSegment && (
        <div
          className="chart-interactive-readout"
          data-testid="loss-breakdown-readout"
          aria-live="polite"
        >
          <span className="legend-item">
            <i className="dot" style={{ background: selectedSegment.color }} />
            <strong>{selectedSegment.label}</strong>
          </span>
          <span>
            <strong>
              {formatFixedLocale(selectedSegment.valueV * 1000, 1, locale)} {t.units.millivolts}
            </strong>
          </span>
          <span>
            ({formatFixedLocale((selectedSegment.valueV / total) * 100, 1, locale)}% E<sub>emf</sub>)
          </span>
          <button
            type="button"
            className="btn-snap"
            aria-label={ac.closeReadout}
            onClick={() => setSelectedKey(null)}
          >
            ×
          </button>
        </div>
      )}

      <div className="loss-grid">
        {segments.map((seg, idx) => {
          const isSelected = selectedKey === seg.key;
          const pct = Math.max(0, (seg.valueV / total) * 100);
          return (
            <button
              key={seg.key}
              type="button"
              className={`loss-row loss-row-btn ${isSelected ? 'is-selected' : ''}`}
              aria-pressed={isSelected}
              onClick={() => setSelectedKey((prev) => (prev === seg.key ? null : seg.key))}
              onKeyDown={(ev) => handleSegmentKeyDown(idx, ev)}
            >
              <span className="legend-item">
                <i className="dot" style={{ background: seg.color }} />
                {seg.label}
              </span>
              <strong>
                {formatFixedLocale(seg.valueV * 1000, 1, locale)} {t.units.millivolts} (
                {formatFixedLocale(pct, 0, locale)}%)
              </strong>
            </button>
          );
        })}
      </div>

      <div className="ohmic-pills">
        <span>
          {t.research.lossLabels.electrolyteR}:{' '}
          {formatFixedLocale(ohmicBreakdown.electrolyteOhm, 1, locale)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.membraneR}:{' '}
          {formatFixedLocale(ohmicBreakdown.membraneOhm, 1, locale)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.electrodesR}:{' '}
          {formatFixedLocale(ohmicBreakdown.electrodesOhm, 1, locale)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.contactsR}:{' '}
          {formatFixedLocale(ohmicBreakdown.contactsOhm, 1, locale)} {t.units.ohms}
        </span>
      </div>

      <details className="chart-data-table-details" data-testid="loss-breakdown-data-table">
        <summary className="chart-data-table-summary">
          {ac.tableSummary} ({segments.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ac.colComponent}</th>
                <th scope="col">{ac.colVoltageMv}</th>
                <th scope="col">{ac.colSharePct}</th>
              </tr>
            </thead>
            <tbody>
              {segments.map((seg) => (
                <tr key={seg.key}>
                  <td>{seg.label}</td>
                  <td>{formatFixedLocale(seg.valueV * 1000, 1, locale)}</td>
                  <td>{formatFixedLocale((seg.valueV / total) * 100, 1, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

interface SensitivityTornadoChartProps {
  bars: SensitivityBar[];
  t: TranslationDictionary;
  locale?: Locale;
}

function formatTornadoInteger(val: number): string {
  const rounded = Math.round(val);
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export const SensitivityTornadoChart = /*#__PURE__*/ memo(function SensitivityTornadoChart({
  bars,
  t,
}: SensitivityTornadoChartProps) {
  const labelMap: Record<SensitivityBar['parameterId'], string> = {
    externalResistanceOhm: t.parameters.externalResistance,
    temperatureK: t.parameters.temperature,
    ph: t.parameters.ph,
    electrodeSpacingM: t.parameters.electrodeSpacing,
    anodeAreaM2: t.parameters.anodeArea,
    cathodeAreaM2: t.parameters.cathodeArea,
    electrolyteConductivitySPerM: t.parameters.electrolyteConductivity,
    currentCodKgPerM3: t.parameters.currentCod,
    anodeThicknessM: t.parameters.anodeThickness,
  };

  const maxAbs = Math.max(
    1,
    ...bars.map((b) => Math.max(Math.abs(b.deltaLowMWpm2), Math.abs(b.deltaHighMWpm2)))
  );

  return (
    <div className="tornado-list">
      {bars.map((bar) => {
        const negVal = Math.min(0, bar.deltaLowMWpm2, bar.deltaHighMWpm2);
        const posVal = Math.max(0, bar.deltaLowMWpm2, bar.deltaHighMWpm2);
        const negPct = (Math.abs(negVal) / maxAbs) * 50;
        const posPct = (posVal / maxAbs) * 50;

        return (
          <div className="tornado-row" key={bar.parameterId}>
            <div className="tornado-label-row">
              <span>{labelMap[bar.parameterId]}</span>
              <span className="tornado-nums">
                {formatTornadoInteger(negVal)} / +{formatTornadoInteger(posVal)}{' '}
                {t.units.milliwattsPerM2}
              </span>
            </div>
            <div className="tornado-track">
              <div className="tornado-center-line" />
              {negPct > 0.3 && (
                <div
                  className="tornado-bar-neg"
                  style={{ width: `${negPct}%`, left: `${50 - negPct}%` }}
                />
              )}
              {posPct > 0.3 && (
                <div className="tornado-bar-pos" style={{ width: `${posPct}%`, left: '50%' }} />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
});

interface L2PorousAnodeProfileChartProps {
  profile: L2SpatialProfile | null;
  t: TranslationDictionary;
  locale?: Locale;
}

export const L2PorousAnodeProfileChart = /*#__PURE__*/ memo(function L2PorousAnodeProfileChart({
  profile,
  t,
  locale = 'en',
}: L2PorousAnodeProfileChartProps) {
  const lp = t.research.diagnostics.l2Profile;
  const ac = ANALYSIS_CHART_I18N[locale];
  const [selectedNode, setSelectedNode] = useState<number | null>(null);
  const sliceRefs = useRef<Array<SVGRectElement | null>>([]);

  useEffect(() => {
    setSelectedNode((prev) =>
      prev !== null && (!profile || prev >= profile.xM.length) ? null : prev
    );
  }, [profile]);

  if (!profile) {
    return (
      <div className="chart-unavailable-box" data-testid="l2-profile-unavailable">
        <strong>{lp.unavailableTitle}</strong>
        <p style={{ margin: '4px 0 0' }}>{lp.unavailableBody}</p>
      </div>
    );
  }

  const N = profile.xM.length;
  const LaMm = profile.anodeThicknessM * 1000;
  const sMgL = profile.substrateKgPerM3.map((v) => v * 1000);
  const o2MgL = profile.oxygenMolPerM3.map((v) => v * 32);
  const iv = profile.localFaradaicCurrentDensityApm3;

  const maxS = Math.max(10, ...sMgL);
  const maxO2 = Math.max(0.5, ...o2MgL);
  const maxIv = Math.max(1, ...iv);

  const width = 360;
  const height = 176;
  const padLeft = 42;
  const padRight = 44;
  const padTop = 20;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const toX = (xM: number) =>
    padLeft + (Math.min(1, Math.max(0, xM / Math.max(1e-9, profile.anodeThicknessM))) * plotW);
  const toYNorm = (frac: number) =>
    padTop + plotH - Math.min(1, Math.max(0, frac)) * plotH;

  const sPath = profile.xM
    .map((x, i) => `${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toYNorm(sMgL[i] / maxS).toFixed(1)}`)
    .join(' ');
  const o2Path = profile.xM
    .map(
      (x, i) => `${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toYNorm(o2MgL[i] / maxO2).toFixed(1)}`
    )
    .join(' ');
  const ivPath = profile.xM
    .map((x, i) => `${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toYNorm(iv[i] / maxIv).toFixed(1)}`)
    .join(' ');
  const ivArea =
    N > 0
      ? `${ivPath} L${toX(profile.xM[N - 1]).toFixed(1)},${(padTop + plotH).toFixed(1)} L${toX(profile.xM[0]).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : '';

  const sMin = Math.min(...sMgL);
  const o2Face = o2MgL[N - 1] ?? 0;
  const provStatuses = t.research.provenanceInspector.statuses;

  // Interactive tap/keyboard slices across the depth profile
  const sliceCount = Math.min(N, 10);
  const sliceIndices = Array.from({ length: sliceCount }, (_, k) =>
    Math.min(N - 1, Math.round((k / Math.max(1, sliceCount - 1)) * (N - 1)))
  );
  const sliceW = plotW / Math.max(1, sliceCount);
  const rovingSliceK = (() => {
    if (selectedNode === null) return 0;
    let bestK = 0;
    let bestDist = Infinity;
    for (let k = 0; k < sliceIndices.length; k += 1) {
      const dist = Math.abs(sliceIndices[k] - selectedNode);
      if (dist < bestDist) {
        bestDist = dist;
        bestK = k;
      }
    }
    return bestK;
  })();

  const focusSlice = (nextK: number) => {
    const clampedK = Math.max(0, Math.min(sliceIndices.length - 1, nextK));
    setSelectedNode(sliceIndices[clampedK]);
    sliceRefs.current[clampedK]?.focus();
  };

  const handleNodeKeyDown = (sliceK: number, nodeIdx: number, ev: KeyboardEvent<SVGRectElement>) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      setSelectedNode((prev) => (prev === nodeIdx ? null : nodeIdx));
    } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      focusSlice(sliceK + 1);
    } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      focusSlice(sliceK - 1);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      focusSlice(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      focusSlice(sliceIndices.length - 1);
    } else if (ev.key === 'Escape') {
      setSelectedNode(null);
    }
  };

  return (
    <div className="l2-profile-wrap" data-testid="l2-spatial-profile-chart">
      <div className="chart-legend" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <span className="prov-chip prov-chip-computed" data-testid="l2-computed-badge">
          {lp.computedBadge}
        </span>
        {!profile.converged && (
          <span className="prov-status-badge prov-status-illustrative">{lp.nonConvergedTag}</span>
        )}
      </div>

      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot" style={{ background: 'var(--chart-teal)' }} /> {lp.substrateSeries}
        </span>
        <span className="legend-item">
          <i className="dot" style={{ background: 'var(--chart-amber)' }} /> {lp.oxygenSeries}
        </span>
        <span className="legend-item">
          <i className="dot" style={{ background: 'var(--chart-blue)' }} /> {lp.currentSeries}
        </span>
      </div>

      <svg
        className="chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={lp.title}
      >
        {[0, 0.5, 1].map((f) => {
          const y = toYNorm(f);
          return (
            <line
              key={f}
              x1={padLeft}
              y1={y}
              x2={width - padRight}
              y2={y}
              stroke="var(--chart-axis)"
              strokeDasharray="3 3"
            />
          );
        })}

        {/* Local volumetric Faradaic current i_v(x) = a_s · j_F(x) fill + line */}
        {ivArea && <path d={ivArea} fill="var(--chart-blue)" fillOpacity={0.14} />}
        {ivPath && <path d={ivPath} fill="none" stroke="var(--chart-blue)" strokeWidth={2} />}

        {/* Substrate S(x) */}
        {sPath && <path d={sPath} fill="none" stroke="var(--chart-teal)" strokeWidth={2} />}

        {/* Dissolved O2(x) */}
        {o2Path && (
          <path
            d={o2Path}
            fill="none"
            stroke="var(--chart-amber)"
            strokeWidth={1.8}
            strokeDasharray="4 2.5"
          />
        )}

        {/* Selected depth crosshair */}
        {selectedNode !== null && selectedNode < N && (
          <g pointerEvents="none">
            <line
              x1={toX(profile.xM[selectedNode])}
              y1={padTop}
              x2={toX(profile.xM[selectedNode])}
              y2={padTop + plotH}
              stroke="var(--accent)"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
            <circle
              cx={toX(profile.xM[selectedNode])}
              cy={toYNorm(sMgL[selectedNode] / maxS)}
              r="3.4"
              fill="var(--chart-teal)"
              stroke="var(--surface)"
              strokeWidth="1.2"
            />
            <circle
              cx={toX(profile.xM[selectedNode])}
              cy={toYNorm(iv[selectedNode] / maxIv)}
              r="3.4"
              fill="var(--chart-blue)"
              stroke="var(--surface)"
              strokeWidth="1.2"
            />
          </g>
        )}

        {/* Interactive touch/keyboard vertical depth inspection strips */}
        {sliceIndices.map((nodeIdx, k) => (
          <rect
            key={`${nodeIdx}-${k}`}
            ref={(el) => {
              sliceRefs.current[k] = el;
            }}
            role="button"
            tabIndex={k === rovingSliceK ? 0 : -1}
            aria-pressed={selectedNode === nodeIdx}
            aria-label={`x=${formatFixedLocale(profile.xM[nodeIdx] * 1000, 2, locale)} ${t.units.millimeters}, S=${formatFixedLocale(sMgL[nodeIdx], 0, locale)} ${t.units.mgPerL}, O2=${formatFixedLocale(o2MgL[nodeIdx], 2, locale)} ${t.units.mgPerL}, i_v=${formatFixedLocale(iv[nodeIdx], 1, locale)} ${t.units.amperesPerM3}`}
            x={padLeft + k * sliceW}
            y={padTop}
            width={sliceW}
            height={plotH}
            fill="transparent"
            style={{ cursor: 'pointer' }}
            onPointerDown={() => setSelectedNode(nodeIdx)}
            onClick={() => setSelectedNode(nodeIdx)}
            onFocus={() => setSelectedNode(nodeIdx)}
            onKeyDown={(ev) => handleNodeKeyDown(k, nodeIdx, ev)}
          />
        ))}

        {/* Left axis: S(x) [mg/L] */}
        <text x={padLeft - 4} y={padTop + 4} textAnchor="end" fontSize={9} fill="var(--chart-teal)">
          {formatFixedLocale(maxS, 0, locale)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fontSize={9} fill="var(--chart-teal)">
          0
        </text>
        <text x={padLeft} y={12} fontSize={9} fill="var(--chart-teal)">
          S ({t.units.mgPerL})
        </text>

        {/* Right axis: volumetric current density i_v(x) = a_s·j_F(x) [A/m³] */}
        <text x={width - padRight + 4} y={padTop + 4} fontSize={9} fill="var(--chart-blue)">
          {formatFixedLocale(maxIv, maxIv >= 100 ? 0 : 1, locale)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH + 3} fontSize={9} fill="var(--chart-blue)">
          0
        </text>
        <text x={width - padRight} y={12} textAnchor="end" fontSize={9} fill="var(--chart-blue)">
          i_v ({t.units.amperesPerM3})
        </text>

        {/* X axis: x from 0 (collector) to L_a (bulk face) */}
        <text x={padLeft} y={height - 10} fontSize={9} fill="var(--muted)">
          0 {t.units.millimeters} ({lp.collectorTag})
        </text>
        <text x={width - padRight} y={height - 10} textAnchor="end" fontSize={9} fill="var(--muted)">
          {formatFixedLocale(LaMm, 1, locale)} {t.units.millimeters} ({lp.anolyteFaceTag})
        </text>
      </svg>

      {selectedNode !== null && selectedNode < N && (
        <div
          className="chart-interactive-readout"
          data-testid="l2-profile-point-readout"
          aria-live="polite"
        >
          <span>
            x:{' '}
            <strong>
              {formatFixedLocale(profile.xM[selectedNode] * 1000, 2, locale)} {t.units.millimeters}
            </strong>
          </span>
          <span>
            S(x):{' '}
            <strong>
              {formatFixedLocale(sMgL[selectedNode], 0, locale)} {t.units.mgPerL}
            </strong>
          </span>
          <span>
            O₂(x):{' '}
            <strong>
              {formatFixedLocale(o2MgL[selectedNode], 2, locale)} {t.units.mgPerL}
            </strong>
          </span>
          <span>
            i<sub>v</sub>(x):{' '}
            <strong>
              {formatFixedLocale(iv[selectedNode], iv[selectedNode] >= 100 ? 0 : 1, locale)}{' '}
              {t.units.amperesPerM3}
            </strong>
          </span>
          <button
            type="button"
            className="btn-snap"
            aria-label={ac.closeReadout}
            onClick={() => setSelectedNode(null)}
          >
            ×
          </button>
        </div>
      )}

      <div className="l2-profile-metrics" data-testid="l2-profile-metrics">
        <div className="l2-metric-cell">
          <span>{lp.solidDropLabel}</span>
          <strong>
            {formatFixedLocale(profile.solidOhmicDropV * 1000, 2, locale)} {t.units.millivolts}
          </strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.poreIonicDropLabel}</span>
          <strong>
            {formatFixedLocale(profile.poreIonicDropV * 1000, 2, locale)} {t.units.millivolts}
          </strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.anoxicFractionLabel}</span>
          <strong>{formatFixedLocale(profile.anoxicFraction * 100, 0, locale)}%</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.effPorosityLabel}</span>
          <strong>{formatFixedLocale(profile.effectivePorePorosity, 2, locale)}</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.chargeResidualLabel}</span>
          <strong>{formatExponentialLocale(profile.chargeBalanceResidualA, 1, locale)} A</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.massResidualLabel}</span>
          <strong>
            {formatExponentialLocale(profile.massBalanceResidualKgPerS, 1, locale)} kg/s
          </strong>
        </div>
      </div>

      <p className="catalog-note" style={{ marginTop: 6, marginBottom: 0 }}>
        S_min = {formatFixedLocale(sMin, 0, locale)} {t.units.mgPerL} · O₂,face ={' '}
        {formatFixedLocale(o2Face, 2, locale)} {t.units.mgPerL} · σ_eff ={' '}
        {formatFixedLocale(profile.effectiveConductivitySPerM, 1, locale)} {t.units.siemensPerM} (
        {provStatuses[profile.porousPropertyProvenance.effectiveConductivityStatus]}) · D_S,eff ={' '}
        {formatExponentialLocale(profile.effectiveSubstrateDiffusivityM2PerS, 2, locale)} m²/s
      </p>

      <details className="chart-data-table-details" data-testid="l2-profile-data-table">
        <summary className="chart-data-table-summary">
          {ac.tableSummary} ({N})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ac.colDepthMm}</th>
                <th scope="col">{ac.colSubstrateMgL}</th>
                <th scope="col">{ac.colOxygenMgL}</th>
                <th scope="col">{ac.colVolumetricCurrent}</th>
              </tr>
            </thead>
            <tbody>
              {sampleEvenIndices(N, 12).map((nodeIdx) => (
                <tr key={nodeIdx}>
                  <td>{formatFixedLocale(profile.xM[nodeIdx] * 1000, 2, locale)}</td>
                  <td>{formatFixedLocale(sMgL[nodeIdx], 0, locale)}</td>
                  <td>{formatFixedLocale(o2MgL[nodeIdx], 2, locale)}</td>
                  <td>{formatFixedLocale(iv[nodeIdx], iv[nodeIdx] >= 100 ? 0 : 1, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});
