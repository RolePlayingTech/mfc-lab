import {
  memo,
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import type { ExperimentEvent, HistoryPoint } from '../../simulation/types.ts';

interface ChartProps {
  history: HistoryPoint[];
  events: ExperimentEvent[];
  compareHistory?: HistoryPoint[];
  compareName?: string;
  t: TranslationDictionary;
  locale?: Locale;
}

const WIDTH = 420;
const HEIGHT = 196;
const PAD_L = 44;
const PAD_R = 44;
const PAD_T = 20;
const PAD_B = 26;
const PLOT_W = WIDTH - PAD_L - PAD_R;
const PLOT_H = HEIGHT - PAD_T - PAD_B;

const NICE_STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;

/**
 * Computes a clean, human-friendly upper axis bound whose midpoint (0.5×)
 * is also a round publication-grade tick value.
 */
function niceAxisMax(rawMax: number, minFloor: number): number {
  const target = Math.max(minFloor, rawMax * 1.05);
  if (!Number.isFinite(target) || target <= 0) return minFloor;
  const exp = Math.floor(Math.log10(target));
  const magnitude = 10 ** exp;
  const normalized = target / magnitude;
  for (const step of NICE_STEPS) {
    if (normalized <= step + 1e-9) {
      return step * magnitude;
    }
  }
  return 10 * magnitude;
}

function formatNiceTick(val: number, locale: Locale): string {
  if (val >= 100) return formatFixedLocale(val, 0, locale);
  if (val >= 10) {
    return Math.abs(val - Math.round(val)) < 1e-6
      ? formatFixedLocale(val, 0, locale)
      : formatFixedLocale(val, 1, locale);
  }
  if (val >= 1) {
    return Math.abs(val - Math.round(val)) < 1e-6
      ? formatFixedLocale(val, 0, locale)
      : formatFixedLocale(val, 1, locale);
  }
  return formatFixedLocale(val, 2, locale);
}

function buildPath(
  pts: HistoryPoint[],
  toX: (timeS: number) => number,
  getY: (pt: HistoryPoint) => number
): string {
  return pts
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.timeS).toFixed(1)} ${getY(pt).toFixed(1)}`)
    .join(' ');
}

function getAxisMaxTimeS(history: HistoryPoint[], compareHistory?: HistoryPoint[]): number {
  const mainMax = history.length > 0 ? history[history.length - 1].timeS : 0;
  const cmpMax =
    compareHistory && compareHistory.length > 0
      ? compareHistory[compareHistory.length - 1].timeS
      : 0;
  return Math.max(3600, mainMax, cmpMax);
}

function formatDayTick(seconds: number, unit: string, locale: Locale): string {
  const days = seconds / 86400;
  if (days < 1) return `${formatFixedLocale(seconds / 3600, 0, locale)}h`;
  return `${formatFixedLocale(days, days >= 10 ? 0 : 1, locale)}${unit}`;
}

function formatInspectTime(seconds: number, dayShort: string, locale: Locale): string {
  const days = seconds / 86400;
  if (seconds < 86400) {
    return `${formatFixedLocale(seconds / 3600, 1, locale)} h`;
  }
  return `${formatFixedLocale(days, 2, locale)} ${dayShort}`;
}

function findNearestIndexByTime(history: HistoryPoint[], targetTimeS: number): number {
  if (history.length <= 1) return 0;
  let lo = 0;
  let hi = history.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid].timeS < targetTimeS) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const dPrev = Math.abs(history[lo - 1].timeS - targetTimeS);
    const dCurr = Math.abs(history[lo].timeS - targetTimeS);
    if (dPrev <= dCurr) return lo - 1;
  }
  return lo;
}

function sampleTablePoints(history: HistoryPoint[], maxRows = 12): HistoryPoint[] {
  if (history.length <= maxRows) return history;
  const out: HistoryPoint[] = [];
  const lastIdx = history.length - 1;
  const step = lastIdx / (maxRows - 1);
  let prevIdx = -1;
  for (let i = 0; i < maxRows; i++) {
    const idx = i === maxRows - 1 ? lastIdx : Math.round(i * step);
    if (idx !== prevIdx) {
      out.push(history[idx]);
      prevIdx = idx;
    }
  }
  return out;
}

function resolveChartLocale(t: TranslationDictionary, locale?: Locale): Locale {
  return locale ?? (t.units.codShort === 'ChZT' ? 'pl' : 'en');
}

function useTrajectoryInspector(history: HistoryPoint[], maxTimeS: number) {
  const [selectedTimeS, setSelectedTimeS] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const [prevLastTimeS, setPrevLastTimeS] = useState<number>(0);

  const lastHistoryTimeS = history.length > 0 ? history[history.length - 1].timeS : 0;

  // Clear stale selection whenever the trajectory resets or rewinds below the inspected point
  if (lastHistoryTimeS !== prevLastTimeS) {
    setPrevLastTimeS(lastHistoryTimeS);
    if (
      selectedTimeS !== null &&
      (history.length <= 1 || lastHistoryTimeS < selectedTimeS - 1)
    ) {
      setSelectedTimeS(null);
      setPinned(false);
    }
  }

  const activeIndex = useMemo(() => {
    if (selectedTimeS === null || history.length < 2) return null;
    if (selectedTimeS > lastHistoryTimeS + 1) return null;
    return findNearestIndexByTime(history, selectedTimeS);
  }, [history, lastHistoryTimeS, selectedTimeS]);

  const inspectFromPointer = useCallback(
    (svg: SVGSVGElement, clientX: number): number | null => {
      if (history.length < 2) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const svgX = ((clientX - rect.left) / rect.width) * WIDTH;
      const frac = Math.max(0, Math.min(1, (svgX - PAD_L) / PLOT_W));
      const idx = findNearestIndexByTime(history, frac * maxTimeS);
      return history[idx].timeS;
    },
    [history, maxTimeS]
  );

  const handlePointerDown = useCallback(
    (e: PointerEvent<SVGSVGElement>) => {
      const tS = inspectFromPointer(e.currentTarget, e.clientX);
      if (tS !== null) {
        setSelectedTimeS(tS);
        setPinned(true);
      }
    },
    [inspectFromPointer]
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent<SVGSVGElement>) => {
      if (e.pointerType === 'mouse' && pinned && e.buttons === 0) return;
      if (e.pointerType !== 'mouse' && e.buttons === 0) return;
      const tS = inspectFromPointer(e.currentTarget, e.clientX);
      if (tS !== null) {
        setSelectedTimeS(tS);
      }
    },
    [inspectFromPointer, pinned]
  );

  const handlePointerLeave = useCallback(() => {
    if (!pinned) {
      setSelectedTimeS(null);
    }
  }, [pinned]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<SVGSVGElement>) => {
      if (history.length < 2) return;
      const current = activeIndex ?? history.length - 1;
      const step = e.shiftKey ? Math.max(1, Math.round(history.length / 12)) : 1;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedTimeS(history[Math.max(0, current - step)].timeS);
        setPinned(true);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedTimeS(history[Math.min(history.length - 1, current + step)].timeS);
        setPinned(true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setSelectedTimeS(history[0].timeS);
        setPinned(true);
      } else if (e.key === 'End') {
        e.preventDefault();
        setSelectedTimeS(history[history.length - 1].timeS);
        setPinned(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedTimeS(null);
        setPinned(false);
      }
    },
    [activeIndex, history]
  );

  const resetSelection = useCallback(() => {
    setSelectedTimeS(null);
    setPinned(false);
  }, []);

  return {
    activeIndex,
    isInspecting: activeIndex !== null,
    pinned: pinned && activeIndex !== null,
    handlePointerDown,
    handlePointerMove,
    handlePointerLeave,
    handleKeyDown,
    resetSelection,
  };
}

function EventMarkers({
  events,
  toX,
  prefix,
}: {
  events: ExperimentEvent[];
  toX: (timeS: number) => number;
  prefix: string;
}) {
  return (
    <>
      {events.map((ev, idx) => {
        const x = toX(ev.timeS);
        if (x < PAD_L - 1 || x > WIDTH - PAD_R + 1) return null;
        return (
          <g key={ev.id} data-event-marker={ev.id}>
            <line
              x1={x}
              y1={PAD_T}
              x2={x}
              y2={PAD_T + PLOT_H}
              stroke="var(--chart-amber)"
              strokeWidth="1.3"
              strokeDasharray="3 3"
            />
            <rect x={x - 10} y={3} width="20" height="13" rx="3" fill="#92400e" />
            <text x={x} y={12.5} textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="700">
              {prefix}
              {idx + 1}
            </text>
          </g>
        );
      })}
    </>
  );
}

function GridAndAxes({
  maxTimeS,
  leftTop,
  leftMid,
  leftUnit,
  leftColor,
  rightTop,
  rightMid,
  rightUnit,
  rightColor,
  dayUnit,
  locale,
}: {
  maxTimeS: number;
  leftTop: string;
  leftMid: string;
  leftUnit: string;
  leftColor: string;
  rightTop: string;
  rightMid: string;
  rightUnit: string;
  rightColor: string;
  dayUnit: string;
  locale: Locale;
}) {
  return (
    <>
      {[0.25, 0.5, 0.75, 1].map((frac) => {
        const y = PAD_T + PLOT_H * (1 - frac);
        return (
          <line
            key={frac}
            x1={PAD_L}
            y1={y}
            x2={WIDTH - PAD_R}
            y2={y}
            stroke="var(--chart-axis)"
            strokeOpacity="0.45"
            strokeDasharray="2 3"
          />
        );
      })}

      {/* Axes */}
      <line
        x1={PAD_L}
        y1={PAD_T + PLOT_H}
        x2={WIDTH - PAD_R}
        y2={PAD_T + PLOT_H}
        stroke="var(--chart-axis)"
      />
      <line x1={PAD_L} y1={PAD_T} x2={PAD_L} y2={PAD_T + PLOT_H} stroke="var(--chart-axis)" />
      <line
        x1={WIDTH - PAD_R}
        y1={PAD_T}
        x2={WIDTH - PAD_R}
        y2={PAD_T + PLOT_H}
        stroke="var(--chart-axis)"
        strokeOpacity="0.65"
      />

      {/* Left Y ticks */}
      <text x={PAD_L - 5} y={PAD_T + 4} textAnchor="end" fill={leftColor} fontSize="9.5" fontWeight="600">
        {leftTop}
      </text>
      <text
        x={PAD_L - 5}
        y={PAD_T + PLOT_H * 0.5 + 3}
        textAnchor="end"
        fill={leftColor}
        fontSize="9.5"
      >
        {leftMid}
      </text>
      <text x={PAD_L - 5} y={PAD_T + PLOT_H + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
        {leftUnit}
      </text>

      {/* Right Y ticks */}
      <text x={WIDTH - PAD_R + 5} y={PAD_T + 4} textAnchor="start" fill={rightColor} fontSize="9.5" fontWeight="600">
        {rightTop}
      </text>
      <text
        x={WIDTH - PAD_R + 5}
        y={PAD_T + PLOT_H * 0.5 + 3}
        textAnchor="start"
        fill={rightColor}
        fontSize="9.5"
      >
        {rightMid}
      </text>
      <text
        x={WIDTH - PAD_R + 5}
        y={PAD_T + PLOT_H + 3}
        textAnchor="start"
        fill="var(--muted)"
        fontSize="8.5"
      >
        {rightUnit}
      </text>

      {/* X ticks */}
      <text x={PAD_L} y={HEIGHT - 7} textAnchor="start" fill="var(--muted)" fontSize="9">
        0
      </text>
      <text
        x={PAD_L + PLOT_W * 0.5}
        y={HEIGHT - 7}
        textAnchor="middle"
        fill="var(--muted)"
        fontSize="9"
      >
        {formatDayTick(maxTimeS * 0.5, dayUnit, locale)}
      </text>
      <text x={WIDTH - PAD_R} y={HEIGHT - 7} textAnchor="end" fill="var(--muted)" fontSize="9">
        {formatDayTick(maxTimeS, dayUnit, locale)}
      </text>
    </>
  );
}

/**
 * Chart 1: Electrical Output — Voltage (mV), Current Density (A/m²), Power Density (mW/m²)
 */
export const ElectricalTrajectoryChart = memo(function ElectricalTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
  locale,
}: ChartProps) {
  const effectiveLocale = resolveChartLocale(t, locale);
  const ci = MOBILE_COPY[effectiveLocale].chartInspect;
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const inspector = useTrajectoryInspector(history, maxTimeS);
  const tableRows = useMemo(() => sampleTablePoints(history), [history]);

  if (history.length < 2) {
    return (
      <div className="exp-chart-card">
        <h4>{t.experiment.charts.electricalTitle}</h4>
        <div className="chart-empty">
          <span>{t.experiment.charts.emptyPrompt}</span>
        </div>
      </div>
    );
  }

  const allPts = compareHistory && compareHistory.length > 1 ? [...history, ...compareHistory] : history;
  const maxV = niceAxisMax(Math.max(...allPts.map((p) => p.voltageV * 1000)), 100);
  const maxP = niceAxisMax(Math.max(...allPts.map((p) => p.powerDensityWpm2 * 1000)), 10);
  const maxJ = niceAxisMax(Math.max(...allPts.map((p) => p.currentDensityApm2)), 0.1);

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYV = (vMv: number) => PAD_T + PLOT_H - (vMv / maxV) * PLOT_H;
  const toYP = (pMw: number) => PAD_T + PLOT_H - (pMw / maxP) * PLOT_H;
  const toYJ = (j: number) => PAD_T + PLOT_H - (j / maxJ) * PLOT_H;

  const latest = history[history.length - 1];
  const activePt = inspector.activeIndex !== null ? history[inspector.activeIndex] : latest;
  const inspectX = inspector.activeIndex !== null ? toX(activePt.timeS) : null;

  return (
    <div className="exp-chart-card" data-testid="chart-electrical">
      <h4>{t.experiment.charts.electricalTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> V:{' '}
          {formatFixedLocale(activePt.voltageV * 1000, 0, effectiveLocale)} {t.units.millivolts}
        </span>
        <span className="legend-item">
          <i className="dot dot-amber" /> j:{' '}
          {formatFixedLocale(activePt.currentDensityApm2, 2, effectiveLocale)}{' '}
          {t.units.amperesPerM2} (0–{formatNiceTick(maxJ, effectiveLocale)})
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> P:{' '}
          {formatFixedLocale(activePt.powerDensityWpm2 * 1000, 1, effectiveLocale)}{' '}
          {t.units.milliwattsPerM2}
        </span>
        {compareHistory && compareHistory.length > 1 && compareName && (
          <span className="legend-item">
            <i className="dash-swatch" /> {compareName} ({t.experiment.charts.overlayDashedSuffix})
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="chart-svg chart-svg-interactive"
        role="img"
        tabIndex={0}
        aria-label={`${t.experiment.charts.electricalTitle}. ${ci.inspectAriaLabel}`}
        onPointerDown={inspector.handlePointerDown}
        onPointerMove={inspector.handlePointerMove}
        onPointerLeave={inspector.handlePointerLeave}
        onKeyDown={inspector.handleKeyDown}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop={formatNiceTick(maxV, effectiveLocale)}
          leftMid={formatNiceTick(maxV * 0.5, effectiveLocale)}
          leftUnit={t.units.millivolts}
          leftColor="var(--chart-blue)"
          rightTop={formatNiceTick(maxP, effectiveLocale)}
          rightMid={formatNiceTick(maxP * 0.5, effectiveLocale)}
          rightUnit={t.units.milliwattsPerM2}
          rightColor="var(--chart-teal)"
          dayUnit={t.experiment.controls.dayShort}
          locale={effectiveLocale}
        />

        {/* Explicit j scale annotation so normalized current-density trace is directly readable */}
        <text
          x={WIDTH - PAD_R - 4}
          y={13}
          textAnchor="end"
          fill="var(--chart-amber)"
          fontSize="8.8"
          fontWeight="600"
        >
          j: 0–{formatNiceTick(maxJ, effectiveLocale)} {t.units.amperesPerM2}
        </text>

        {/* Saved trajectory overlay: same semantic series colors, dashed */}
        {compareHistory && compareHistory.length > 1 && (
          <>
            <path
              d={buildPath(compareHistory, toX, (p) => toYJ(p.currentDensityApm2))}
              fill="none"
              stroke="var(--chart-amber)"
              strokeWidth="1.5"
              strokeDasharray="5 3"
              strokeOpacity="0.62"
            />
            <path
              d={buildPath(compareHistory, toX, (p) => toYV(p.voltageV * 1000))}
              fill="none"
              stroke="var(--chart-blue)"
              strokeWidth="1.6"
              strokeDasharray="5 3"
              strokeOpacity="0.65"
            />
            <path
              d={buildPath(compareHistory, toX, (p) => toYP(p.powerDensityWpm2 * 1000))}
              fill="none"
              stroke="var(--chart-teal)"
              strokeWidth="1.8"
              strokeDasharray="5 3"
              strokeOpacity="0.68"
            />
          </>
        )}

        <path
          d={buildPath(history, toX, (p) => toYJ(p.currentDensityApm2))}
          fill="none"
          stroke="var(--chart-amber)"
          strokeWidth="1.7"
        />
        <path
          d={buildPath(history, toX, (p) => toYV(p.voltageV * 1000))}
          fill="none"
          stroke="var(--chart-blue)"
          strokeWidth="2.1"
        />
        <path
          d={buildPath(history, toX, (p) => toYP(p.powerDensityWpm2 * 1000))}
          fill="none"
          stroke="var(--chart-teal)"
          strokeWidth="2.3"
        />

        <EventMarkers events={events} toX={toX} prefix={t.experiment.charts.eventMarkerPrefix} />

        {inspectX !== null && (
          <g className="chart-crosshair" pointerEvents="none">
            <line
              x1={inspectX}
              y1={PAD_T}
              x2={inspectX}
              y2={PAD_T + PLOT_H}
              stroke="var(--accent)"
              strokeWidth="1.3"
              strokeDasharray="3 2"
            />
            <circle
              cx={inspectX}
              cy={toYJ(activePt.currentDensityApm2)}
              r="3.2"
              fill="var(--chart-amber)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
            <circle
              cx={inspectX}
              cy={toYV(activePt.voltageV * 1000)}
              r="3.6"
              fill="var(--chart-blue)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
            <circle
              cx={inspectX}
              cy={toYP(activePt.powerDensityWpm2 * 1000)}
              r="3.8"
              fill="var(--chart-teal)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
          </g>
        )}
      </svg>

      <div className="chart-inspect-bar" data-testid="chart-electrical-readout" aria-live="polite">
        {inspector.isInspecting ? (
          <>
            <span className="chart-inspect-values">
              <strong>
                t = {formatInspectTime(activePt.timeS, t.experiment.controls.dayShort, effectiveLocale)}
              </strong>{' '}
              · V {formatFixedLocale(activePt.voltageV * 1000, 1, effectiveLocale)}{' '}
              {t.units.millivolts} · j{' '}
              {formatFixedLocale(activePt.currentDensityApm2, 2, effectiveLocale)}{' '}
              {t.units.amperesPerM2} · P{' '}
              {formatFixedLocale(activePt.powerDensityWpm2 * 1000, 1, effectiveLocale)}{' '}
              {t.units.milliwattsPerM2}
            </span>
            {inspector.pinned && (
              <button type="button" className="btn-small chart-inspect-reset" onClick={inspector.resetSelection}>
                {ci.resetToLatest}
              </button>
            )}
          </>
        ) : (
          <span className="chart-inspect-hint">{ci.tapHint}</span>
        )}
      </div>

      <details className="chart-data-table-details">
        <summary className="chart-data-table-summary">
          {ci.tableSummary} ({tableRows.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ci.dayColumn}</th>
                <th scope="col">{ci.voltageColumn}</th>
                <th scope="col">{ci.currentDensityColumn}</th>
                <th scope="col">{ci.powerDensityColumn}</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((pt) => (
                <tr key={pt.timeS}>
                  <td>{formatInspectTime(pt.timeS, t.experiment.controls.dayShort, effectiveLocale)}</td>
                  <td>{formatFixedLocale(pt.voltageV * 1000, 1, effectiveLocale)}</td>
                  <td>{formatFixedLocale(pt.currentDensityApm2, 2, effectiveLocale)}</td>
                  <td>{formatFixedLocale(pt.powerDensityWpm2 * 1000, 1, effectiveLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

/**
 * Chart 2: Substrate & Biology — Bulk COD (mg/L), Physical Biofilm Thickness δ_b (µm),
 * Active/EPS breakdown & Acclimation (%).
 */
export const SubstrateBiologyTrajectoryChart = memo(function SubstrateBiologyTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
  locale,
}: ChartProps) {
  const effectiveLocale = resolveChartLocale(t, locale);
  const ci = MOBILE_COPY[effectiveLocale].chartInspect;
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const inspector = useTrajectoryInspector(history, maxTimeS);
  const tableRows = useMemo(() => sampleTablePoints(history), [history]);

  if (history.length < 2) {
    return (
      <div className="exp-chart-card">
        <h4>{t.experiment.charts.substrateBiologyTitle}</h4>
        <div className="chart-empty">
          <span>{t.experiment.charts.emptyPrompt}</span>
        </div>
      </div>
    );
  }

  const allPts = compareHistory && compareHistory.length > 1 ? [...history, ...compareHistory] : history;
  const maxCod = niceAxisMax(Math.max(...allPts.map((p) => p.codKgPerM3 * 1000)), 100);
  const maxThicknessUm = niceAxisMax(
    Math.max(...allPts.map((p) => p.biofilmThicknessUm ?? p.biofilmCoverage * 100)),
    80
  );

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYCod = (codMgL: number) => PAD_T + PLOT_H - (codMgL / maxCod) * PLOT_H;
  const toYBio = (um: number) => PAD_T + PLOT_H - (um / maxThicknessUm) * PLOT_H;

  const latest = history[history.length - 1];
  const activePt = inspector.activeIndex !== null ? history[inspector.activeIndex] : latest;
  const activeUm = activePt.biofilmThicknessUm ?? activePt.biofilmCoverage * 100;
  const activeAcclimPct = (activePt.acclimationFraction ?? 1) * 100;
  const inspectX = inspector.activeIndex !== null ? toX(activePt.timeS) : null;

  return (
    <div className="exp-chart-card" data-testid="chart-substrate-biology">
      <h4>{t.experiment.charts.substrateBiologyTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-orange" /> {t.units.codShort}:{' '}
          {formatFixedLocale(activePt.codKgPerM3 * 1000, 0, effectiveLocale)} {t.units.mgPerL}
        </span>
        <span className="legend-item">
          <i className="dot dot-emerald" />{' '}
          <span>
            δ<sub>b</sub>: {formatFixedLocale(activeUm, 1, effectiveLocale)} {t.units.micrometers} (
            {formatFixedLocale(activePt.attachedActiveBiofilmGPerM2, 2, effectiveLocale)}{' '}
            {t.units.gPerM2} · {formatFixedLocale(activeAcclimPct, 0, effectiveLocale)}%)
          </span>
        </span>
        {compareHistory && compareHistory.length > 1 && compareName && (
          <span className="legend-item">
            <i className="dash-swatch" /> {compareName} ({t.experiment.charts.overlayDashedSuffix})
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="chart-svg chart-svg-interactive"
        role="img"
        tabIndex={0}
        aria-label={`${t.experiment.charts.substrateBiologyTitle}. ${ci.inspectAriaLabel}`}
        onPointerDown={inspector.handlePointerDown}
        onPointerMove={inspector.handlePointerMove}
        onPointerLeave={inspector.handlePointerLeave}
        onKeyDown={inspector.handleKeyDown}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop={formatNiceTick(maxCod, effectiveLocale)}
          leftMid={formatNiceTick(maxCod * 0.5, effectiveLocale)}
          leftUnit={t.units.mgPerL}
          leftColor="var(--chart-orange)"
          rightTop={formatNiceTick(maxThicknessUm, effectiveLocale)}
          rightMid={formatNiceTick(maxThicknessUm * 0.5, effectiveLocale)}
          rightUnit={t.units.micrometers}
          rightColor="var(--chart-emerald)"
          dayUnit={t.experiment.controls.dayShort}
          locale={effectiveLocale}
        />

        {/* Saved trajectory overlay: same semantic series colors, dashed */}
        {compareHistory && compareHistory.length > 1 && (
          <>
            <path
              d={buildPath(compareHistory, toX, (p) => toYCod(p.codKgPerM3 * 1000))}
              fill="none"
              stroke="var(--chart-orange)"
              strokeWidth="1.7"
              strokeDasharray="5 3"
              strokeOpacity="0.65"
            />
            <path
              d={buildPath(compareHistory, toX, (p) =>
                toYBio(p.biofilmThicknessUm ?? p.biofilmCoverage * 100)
              )}
              fill="none"
              stroke="var(--chart-emerald)"
              strokeWidth="1.8"
              strokeDasharray="5 3"
              strokeOpacity="0.65"
            />
          </>
        )}

        <path
          d={buildPath(history, toX, (p) => toYCod(p.codKgPerM3 * 1000))}
          fill="none"
          stroke="var(--chart-orange)"
          strokeWidth="2.2"
        />
        <path
          d={buildPath(history, toX, (p) =>
            toYBio(p.biofilmThicknessUm ?? p.biofilmCoverage * 100)
          )}
          fill="none"
          stroke="var(--chart-emerald)"
          strokeWidth="2.2"
        />

        <EventMarkers events={events} toX={toX} prefix={t.experiment.charts.eventMarkerPrefix} />

        {inspectX !== null && (
          <g className="chart-crosshair" pointerEvents="none">
            <line
              x1={inspectX}
              y1={PAD_T}
              x2={inspectX}
              y2={PAD_T + PLOT_H}
              stroke="var(--accent)"
              strokeWidth="1.3"
              strokeDasharray="3 2"
            />
            <circle
              cx={inspectX}
              cy={toYCod(activePt.codKgPerM3 * 1000)}
              r="3.7"
              fill="var(--chart-orange)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
            <circle
              cx={inspectX}
              cy={toYBio(activeUm)}
              r="3.7"
              fill="var(--chart-emerald)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
          </g>
        )}
      </svg>

      <div className="chart-inspect-bar" data-testid="chart-substrate-readout" aria-live="polite">
        {inspector.isInspecting ? (
          <>
            <span className="chart-inspect-values">
              <strong>
                t = {formatInspectTime(activePt.timeS, t.experiment.controls.dayShort, effectiveLocale)}
              </strong>{' '}
              · {t.units.codShort}{' '}
              {formatFixedLocale(activePt.codKgPerM3 * 1000, 0, effectiveLocale)} {t.units.mgPerL} ·
              δ<sub>b</sub> {formatFixedLocale(activeUm, 1, effectiveLocale)} {t.units.micrometers}{' '}
              · {formatFixedLocale(activeAcclimPct, 0, effectiveLocale)}%
            </span>
            {inspector.pinned && (
              <button type="button" className="btn-small chart-inspect-reset" onClick={inspector.resetSelection}>
                {ci.resetToLatest}
              </button>
            )}
          </>
        ) : (
          <span className="chart-inspect-hint">{ci.tapHint}</span>
        )}
      </div>

      <details className="chart-data-table-details">
        <summary className="chart-data-table-summary">
          {ci.tableSummary} ({tableRows.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ci.dayColumn}</th>
                <th scope="col">{ci.codColumn}</th>
                <th scope="col">{ci.biofilmColumn}</th>
                <th scope="col">{ci.acclimationColumn}</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((pt) => (
                <tr key={pt.timeS}>
                  <td>{formatInspectTime(pt.timeS, t.experiment.controls.dayShort, effectiveLocale)}</td>
                  <td>{formatFixedLocale(pt.codKgPerM3 * 1000, 0, effectiveLocale)}</td>
                  <td>
                    {formatFixedLocale(
                      pt.biofilmThicknessUm ?? pt.biofilmCoverage * 100,
                      1,
                      effectiveLocale
                    )}
                  </td>
                  <td>{formatFixedLocale((pt.acclimationFraction ?? 1) * 100, 0, effectiveLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});

/**
 * Chart 3: Efficiency & Energy — Cumulative CE (%) and Cumulative Energy (mWh)
 */
export const EfficiencyEnergyTrajectoryChart = memo(function EfficiencyEnergyTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
  locale,
}: ChartProps) {
  const effectiveLocale = resolveChartLocale(t, locale);
  const ci = MOBILE_COPY[effectiveLocale].chartInspect;
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const inspector = useTrajectoryInspector(history, maxTimeS);
  const tableRows = useMemo(() => sampleTablePoints(history), [history]);

  if (history.length < 2) {
    return (
      <div className="exp-chart-card">
        <h4>{t.experiment.charts.efficiencyEnergyTitle}</h4>
        <div className="chart-empty">
          <span>{t.experiment.charts.emptyPrompt}</span>
        </div>
      </div>
    );
  }

  const allPts = compareHistory && compareHistory.length > 1 ? [...history, ...compareHistory] : history;
  const toMwh = (j: number) => UnitConversions.joulesToWh(j) * 1000;
  const maxEnergyMwh = niceAxisMax(Math.max(...allPts.map((p) => toMwh(p.cumulativeEnergyJ))), 0.1);
  const maxCePct = 100;

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYCe = (cePct: number) => PAD_T + PLOT_H - (cePct / maxCePct) * PLOT_H;
  const toYE = (mWh: number) => PAD_T + PLOT_H - (mWh / maxEnergyMwh) * PLOT_H;

  const latest = history[history.length - 1];
  const activePt = inspector.activeIndex !== null ? history[inspector.activeIndex] : latest;
  const activeEnergyMwh = toMwh(activePt.cumulativeEnergyJ);
  const inspectX = inspector.activeIndex !== null ? toX(activePt.timeS) : null;

  return (
    <div className="exp-chart-card" data-testid="chart-efficiency-energy">
      <h4>{t.experiment.charts.efficiencyEnergyTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-violet" /> {t.metrics.cumulativeCe}:{' '}
          {formatFixedLocale(activePt.coulombicEfficiency * 100, 1, effectiveLocale)}{' '}
          {t.units.percent}
        </span>
        <span className="legend-item">
          <i className="dot dot-sky" /> E: {formatFixedLocale(activeEnergyMwh, 2, effectiveLocale)}{' '}
          {t.units.milliwattHours}
        </span>
        {compareHistory && compareHistory.length > 1 && compareName && (
          <span className="legend-item">
            <i className="dash-swatch" /> {compareName} ({t.experiment.charts.overlayDashedSuffix})
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="chart-svg chart-svg-interactive"
        role="img"
        tabIndex={0}
        aria-label={`${t.experiment.charts.efficiencyEnergyTitle}. ${ci.inspectAriaLabel}`}
        onPointerDown={inspector.handlePointerDown}
        onPointerMove={inspector.handlePointerMove}
        onPointerLeave={inspector.handlePointerLeave}
        onKeyDown={inspector.handleKeyDown}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop="100"
          leftMid="50"
          leftUnit="%"
          leftColor="var(--chart-violet)"
          rightTop={formatNiceTick(maxEnergyMwh, effectiveLocale)}
          rightMid={formatNiceTick(maxEnergyMwh * 0.5, effectiveLocale)}
          rightUnit={t.units.milliwattHours}
          rightColor="var(--chart-sky)"
          dayUnit={t.experiment.controls.dayShort}
          locale={effectiveLocale}
        />

        {/* Saved trajectory overlay: same semantic series colors, dashed */}
        {compareHistory && compareHistory.length > 1 && (
          <>
            <path
              d={buildPath(compareHistory, toX, (p) => toYCe(p.coulombicEfficiency * 100))}
              fill="none"
              stroke="var(--chart-violet)"
              strokeWidth="1.7"
              strokeDasharray="5 3"
              strokeOpacity="0.65"
            />
            <path
              d={buildPath(compareHistory, toX, (p) => toYE(toMwh(p.cumulativeEnergyJ)))}
              fill="none"
              stroke="var(--chart-sky)"
              strokeWidth="1.8"
              strokeDasharray="5 3"
              strokeOpacity="0.68"
            />
          </>
        )}

        <path
          d={buildPath(history, toX, (p) => toYCe(p.coulombicEfficiency * 100))}
          fill="none"
          stroke="var(--chart-violet)"
          strokeWidth="2.1"
        />
        <path
          d={buildPath(history, toX, (p) => toYE(toMwh(p.cumulativeEnergyJ)))}
          fill="none"
          stroke="var(--chart-sky)"
          strokeWidth="2.3"
        />

        <EventMarkers events={events} toX={toX} prefix={t.experiment.charts.eventMarkerPrefix} />

        {inspectX !== null && (
          <g className="chart-crosshair" pointerEvents="none">
            <line
              x1={inspectX}
              y1={PAD_T}
              x2={inspectX}
              y2={PAD_T + PLOT_H}
              stroke="var(--accent)"
              strokeWidth="1.3"
              strokeDasharray="3 2"
            />
            <circle
              cx={inspectX}
              cy={toYCe(activePt.coulombicEfficiency * 100)}
              r="3.7"
              fill="var(--chart-violet)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
            <circle
              cx={inspectX}
              cy={toYE(activeEnergyMwh)}
              r="3.7"
              fill="var(--chart-sky)"
              stroke="var(--surface)"
              strokeWidth="1.4"
            />
          </g>
        )}
      </svg>

      <div className="chart-inspect-bar" data-testid="chart-efficiency-readout" aria-live="polite">
        {inspector.isInspecting ? (
          <>
            <span className="chart-inspect-values">
              <strong>
                t = {formatInspectTime(activePt.timeS, t.experiment.controls.dayShort, effectiveLocale)}
              </strong>{' '}
              · CE {formatFixedLocale(activePt.coulombicEfficiency * 100, 1, effectiveLocale)}% · E{' '}
              {formatFixedLocale(activeEnergyMwh, 2, effectiveLocale)} {t.units.milliwattHours}
            </span>
            {inspector.pinned && (
              <button type="button" className="btn-small chart-inspect-reset" onClick={inspector.resetSelection}>
                {ci.resetToLatest}
              </button>
            )}
          </>
        ) : (
          <span className="chart-inspect-hint">{ci.tapHint}</span>
        )}
      </div>

      <details className="chart-data-table-details">
        <summary className="chart-data-table-summary">
          {ci.tableSummary} ({tableRows.length})
        </summary>
        <div className="val-table-wrap">
          <table className="compare-table chart-data-table">
            <thead>
              <tr>
                <th scope="col">{ci.dayColumn}</th>
                <th scope="col">{ci.ceColumn}</th>
                <th scope="col">{ci.energyColumn}</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((pt) => (
                <tr key={pt.timeS}>
                  <td>{formatInspectTime(pt.timeS, t.experiment.controls.dayShort, effectiveLocale)}</td>
                  <td>{formatFixedLocale(pt.coulombicEfficiency * 100, 1, effectiveLocale)}</td>
                  <td>{formatFixedLocale(toMwh(pt.cumulativeEnergyJ), 2, effectiveLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});
