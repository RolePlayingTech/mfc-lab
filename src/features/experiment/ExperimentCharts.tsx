import type { TranslationDictionary } from '../../i18n/types.ts';
import { UnitConversions } from '../../simulation/constants.ts';
import type { ExperimentEvent, HistoryPoint } from '../../simulation/types.ts';

interface ChartProps {
  history: HistoryPoint[];
  events: ExperimentEvent[];
  compareHistory?: HistoryPoint[];
  compareName?: string;
  t: TranslationDictionary;
}

const WIDTH = 420;
const HEIGHT = 196;
const PAD_L = 44;
const PAD_R = 44;
const PAD_T = 20;
const PAD_B = 26;
const PLOT_W = WIDTH - PAD_L - PAD_R;
const PLOT_H = HEIGHT - PAD_T - PAD_B;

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

function formatDayTick(seconds: number, unit: string): string {
  const days = seconds / 86400;
  if (days < 1) return `${(seconds / 3600).toFixed(0)}h`;
  return `${days >= 10 ? days.toFixed(0) : days.toFixed(1)}${unit}`;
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
        {formatDayTick(maxTimeS * 0.5, dayUnit)}
      </text>
      <text x={WIDTH - PAD_R} y={HEIGHT - 7} textAnchor="end" fill="var(--muted)" fontSize="9">
        {formatDayTick(maxTimeS, dayUnit)}
      </text>
    </>
  );
}

/**
 * Chart 1: Electrical Output — Voltage (mV), Current Density (A/m²), Power Density (mW/m²)
 */
export function ElectricalTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
}: ChartProps) {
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
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const maxV = Math.max(100, ...allPts.map((p) => p.voltageV * 1000)) * 1.05;
  const maxP = Math.max(10, ...allPts.map((p) => p.powerDensityWpm2 * 1000)) * 1.05;
  const maxJ = Math.max(0.1, ...allPts.map((p) => p.currentDensityApm2)) * 1.05;

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYV = (vMv: number) => PAD_T + PLOT_H - (vMv / maxV) * PLOT_H;
  const toYP = (pMw: number) => PAD_T + PLOT_H - (pMw / maxP) * PLOT_H;
  const toYJ = (j: number) => PAD_T + PLOT_H - (j / maxJ) * PLOT_H;

  const latest = history[history.length - 1];

  return (
    <div className="exp-chart-card" data-testid="chart-electrical">
      <h4>{t.experiment.charts.electricalTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> V: {(latest.voltageV * 1000).toFixed(0)} {t.units.millivolts}
        </span>
        <span className="legend-item">
          <i className="dot dot-amber" /> j: {latest.currentDensityApm2.toFixed(2)} {t.units.amperesPerM2} (0–
          {maxJ.toFixed(2)})
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> P: {(latest.powerDensityWpm2 * 1000).toFixed(1)}{' '}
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
        className="chart-svg"
        role="img"
        aria-label={t.experiment.charts.electricalTitle}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop={maxV.toFixed(0)}
          leftMid={(maxV * 0.5).toFixed(0)}
          leftUnit={t.units.millivolts}
          leftColor="var(--chart-blue)"
          rightTop={maxP.toFixed(0)}
          rightMid={(maxP * 0.5).toFixed(0)}
          rightUnit={t.units.milliwattsPerM2}
          rightColor="var(--chart-teal)"
          dayUnit={t.experiment.controls.dayShort}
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
          j: 0–{maxJ.toFixed(2)} {t.units.amperesPerM2}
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
      </svg>
    </div>
  );
}

/**
 * Chart 2: Substrate & Biology — Bulk COD (mg/L), Physical Biofilm Thickness δ_b (µm),
 * Active/EPS breakdown & Acclimation (%).
 */
export function SubstrateBiologyTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
}: ChartProps) {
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
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const maxCod = Math.max(100, ...allPts.map((p) => p.codKgPerM3 * 1000)) * 1.05;
  const maxThicknessUm = Math.max(80, ...allPts.map((p) => p.biofilmThicknessUm ?? p.biofilmCoverage * 100)) * 1.08;

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYCod = (codMgL: number) => PAD_T + PLOT_H - (codMgL / maxCod) * PLOT_H;
  const toYBio = (um: number) => PAD_T + PLOT_H - (um / maxThicknessUm) * PLOT_H;

  const latest = history[history.length - 1];
  const latestUm = latest.biofilmThicknessUm ?? latest.biofilmCoverage * 100;
  const latestAcclimPct = (latest.acclimationFraction ?? 1) * 100;

  return (
    <div className="exp-chart-card" data-testid="chart-substrate-biology">
      <h4>{t.experiment.charts.substrateBiologyTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-orange" /> {t.units.codShort}: {(latest.codKgPerM3 * 1000).toFixed(0)}{' '}
          {t.units.mgPerL}
        </span>
        <span className="legend-item">
          <i className="dot dot-emerald" />{' '}
          <span>
            δ<sub>b</sub>: {latestUm.toFixed(1)} {t.units.micrometers} (
            {latest.attachedActiveBiofilmGPerM2.toFixed(2)} {t.units.gPerM2} ·{' '}
            {latestAcclimPct.toFixed(0)}%)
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
        className="chart-svg"
        role="img"
        aria-label={t.experiment.charts.substrateBiologyTitle}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop={maxCod.toFixed(0)}
          leftMid={(maxCod * 0.5).toFixed(0)}
          leftUnit={t.units.mgPerL}
          leftColor="var(--chart-orange)"
          rightTop={maxThicknessUm.toFixed(0)}
          rightMid={(maxThicknessUm * 0.5).toFixed(0)}
          rightUnit={t.units.micrometers}
          rightColor="var(--chart-emerald)"
          dayUnit={t.experiment.controls.dayShort}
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
      </svg>
    </div>
  );
}

/**
 * Chart 3: Efficiency & Energy — Cumulative CE (%) and Cumulative Energy (mWh)
 */
export function EfficiencyEnergyTrajectoryChart({
  history,
  events,
  compareHistory,
  compareName,
  t,
}: ChartProps) {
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
  const maxTimeS = getAxisMaxTimeS(history, compareHistory);
  const toMwh = (j: number) => UnitConversions.joulesToWh(j) * 1000;
  const maxEnergyMwh = Math.max(0.1, ...allPts.map((p) => toMwh(p.cumulativeEnergyJ))) * 1.08;
  const maxCePct = 100;

  const toX = (timeS: number) => PAD_L + (timeS / maxTimeS) * PLOT_W;
  const toYCe = (cePct: number) => PAD_T + PLOT_H - (cePct / maxCePct) * PLOT_H;
  const toYE = (mWh: number) => PAD_T + PLOT_H - (mWh / maxEnergyMwh) * PLOT_H;

  const latest = history[history.length - 1];
  const latestEnergyMwh = toMwh(latest.cumulativeEnergyJ);

  return (
    <div className="exp-chart-card" data-testid="chart-efficiency-energy">
      <h4>{t.experiment.charts.efficiencyEnergyTitle}</h4>
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-violet" /> {t.metrics.cumulativeCe}:{' '}
          {(latest.coulombicEfficiency * 100).toFixed(1)} {t.units.percent}
        </span>
        <span className="legend-item">
          <i className="dot dot-sky" /> E: {latestEnergyMwh.toFixed(2)} {t.units.milliwattHours}
        </span>
        {compareHistory && compareHistory.length > 1 && compareName && (
          <span className="legend-item">
            <i className="dash-swatch" /> {compareName} ({t.experiment.charts.overlayDashedSuffix})
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="chart-svg"
        role="img"
        aria-label={t.experiment.charts.efficiencyEnergyTitle}
      >
        <GridAndAxes
          maxTimeS={maxTimeS}
          leftTop="100"
          leftMid="50"
          leftUnit="%"
          leftColor="var(--chart-violet)"
          rightTop={maxEnergyMwh >= 10 ? maxEnergyMwh.toFixed(0) : maxEnergyMwh.toFixed(1)}
          rightMid={maxEnergyMwh >= 10 ? (maxEnergyMwh * 0.5).toFixed(0) : (maxEnergyMwh * 0.5).toFixed(1)}
          rightUnit={t.units.milliwattHours}
          rightColor="var(--chart-sky)"
          dayUnit={t.experiment.controls.dayShort}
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
      </svg>
    </div>
  );
}
