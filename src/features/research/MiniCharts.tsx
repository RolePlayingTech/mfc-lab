import type { CorpusRange } from '../../data/catalogs/corpusRanges.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import type {
  DerivedOhmicBreakdown,
  HistoryPoint,
  LossBreakdown,
  PolarizationPoint,
  SensitivityBar,
  SolverStatus,
} from '../../simulation/types.ts';

interface TimeSeriesChartProps {
  history: HistoryPoint[];
  powerLabel: string;
  codLabel: string;
}

export function TimeSeriesChart({ history, powerLabel, codLabel }: TimeSeriesChartProps) {
  const width = 340;
  const height = 136;
  const pad = 26;

  if (history.length < 2) {
    return (
      <div className="chart-empty">
        <span>Run or seek timeline to plot trajectories</span>
      </div>
    );
  }

  const maxT = Math.max(1, history[history.length - 1].timeS);
  const maxPD = Math.max(1e-3, ...history.map((h) => h.powerDensityWpm2 * 1000));
  const maxCod = Math.max(0.1, ...history.map((h) => h.codKgPerM3 * 1000));

  const toX = (t: number) => pad + (t / maxT) * (width - pad * 2);
  const toYP = (pMwM2: number) => height - pad - (pMwM2 / maxPD) * (height - pad * 2);
  const toYCod = (codMgL: number) => height - pad - (codMgL / maxCod) * (height - pad * 2);

  const powerPath = history
    .map(
      (h, i) =>
        `${i === 0 ? 'M' : 'L'} ${toX(h.timeS).toFixed(1)} ${toYP(h.powerDensityWpm2 * 1000).toFixed(1)}`
    )
    .join(' ');
  const codPath = history
    .map(
      (h, i) =>
        `${i === 0 ? 'M' : 'L'} ${toX(h.timeS).toFixed(1)} ${toYCod(h.codKgPerM3 * 1000).toFixed(1)}`
    )
    .join(' ');

  return (
    <div className="chart-box">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-teal" /> {powerLabel} ({maxPD.toFixed(1)} mW/m² max)
        </span>
        <span className="legend-item">
          <i className="dot dot-amber" /> {codLabel} ({maxCod.toFixed(0)} mg/L)
        </span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg">
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="var(--chart-axis)" />
        <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="var(--chart-axis)" />
        <path d={codPath} fill="none" stroke="#d97706" strokeWidth="1.9" />
        <path d={powerPath} fill="none" stroke="#0d9488" strokeWidth="2.3" />
        <text x={width - pad} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="10">
          {(maxT / 86400).toFixed(1)} d
        </text>
      </svg>
    </div>
  );
}

interface PolarizationChartProps {
  points: PolarizationPoint[];
  comparePoints?: PolarizationPoint[];
  compareLabel?: string;
  voltageLabel: string;
  powerLabel: string;
}

export function PolarizationChart({
  points,
  comparePoints,
  compareLabel,
  voltageLabel,
  powerLabel,
}: PolarizationChartProps) {
  const width = 340;
  const height = 148;
  const pad = 28;

  if (points.length < 2) {
    return (
      <div className="chart-empty">
        <span>—</span>
      </div>
    );
  }

  const allPts = comparePoints ? [...points, ...comparePoints] : points;
  const maxJ = Math.max(0.05, ...allPts.map((p) => p.currentDensityApm2));
  const maxV = Math.max(100, ...allPts.map((p) => p.voltageV * 1000));
  const maxPD = Math.max(1, ...allPts.map((p) => p.powerDensityWpm2 * 1000));

  const mainMaxV = Math.max(0, ...points.map((p) => p.voltageV * 1000));
  const mainMaxPD = Math.max(0, ...points.map((p) => p.powerDensityWpm2 * 1000));
  const cmpMaxPD =
    comparePoints && comparePoints.length > 0
      ? Math.max(0, ...comparePoints.map((p) => p.powerDensityWpm2 * 1000))
      : null;

  const toX = (j: number) => pad + (j / maxJ) * (width - pad * 2);
  const toYV = (vMv: number) => height - pad - (vMv / maxV) * (height - pad * 2);
  const toYP = (pMwM2: number) => height - pad - (pMwM2 / maxPD) * (height - pad * 2);

  const buildPaths = (pts: PolarizationPoint[]) => ({
    vPath: pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toYV(p.voltageV * 1000).toFixed(1)}`)
      .join(' '),
    pPath: pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.currentDensityApm2).toFixed(1)} ${toYP(p.powerDensityWpm2 * 1000).toFixed(1)}`)
      .join(' '),
  });

  const main = buildPaths(points);
  const cmp = comparePoints && comparePoints.length > 1 ? buildPaths(comparePoints) : null;

  return (
    <div className="chart-box">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-emerald" /> {voltageLabel} ({mainMaxV.toFixed(0)} mV)
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> {powerLabel} ({mainMaxPD.toFixed(0)} mW/m²)
        </span>
        {cmp && compareLabel && cmpMaxPD !== null && (
          <span className="legend-item">
            <i className="dot dot-violet" /> {compareLabel} ({cmpMaxPD.toFixed(0)} mW/m², dashed)
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg">
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="var(--chart-axis)" />
        <line x1={pad} y1={pad} x2={pad} y2={height - pad} stroke="var(--chart-axis)" />
        <path d={main.vPath} fill="none" stroke="#10b981" strokeWidth="2" />
        <path d={main.pPath} fill="none" stroke="#0d9488" strokeWidth="2.3" />
        {cmp && (
          <>
            <path d={cmp.vPath} fill="none" stroke="#8b5cf6" strokeWidth="1.7" strokeDasharray="4 3" />
            <path d={cmp.pPath} fill="none" stroke="#7c3aed" strokeWidth="2" strokeDasharray="4 3" />
          </>
        )}
        <text x={width - pad} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="10">
          j max: {maxJ.toFixed(2)} A/m²
        </text>
      </svg>
    </div>
  );
}

interface LossBreakdownChartProps {
  lossBreakdown: LossBreakdown;
  ohmicBreakdown: DerivedOhmicBreakdown;
  solverStatus?: SolverStatus;
  t: TranslationDictionary;
}

export function LossBreakdownChart({
  lossBreakdown,
  ohmicBreakdown,
  solverStatus = 'ok',
  t,
}: LossBreakdownChartProps) {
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

  return (
    <div className="loss-breakdown">
      <div className="loss-header">
        <span className="muted">
          E<sub>rev</sub> = {(lossBreakdown.reversibleVoltageV * 1000).toFixed(0)} mV
        </span>
        <span className="muted">
          R<sub>ohmic</sub> = {ohmicBreakdown.totalOhmicOhm.toFixed(1)} Ω
        </span>
      </div>

      {statusNote && <div className="inline-warn">{statusNote}</div>}

      <div className="stacked-bar" role="img" aria-label={t.research.lossBreakdown}>
        {segments.map((seg) => {
          const pct = Math.max(0, (seg.valueV / total) * 100);
          if (pct < 0.4) return null;
          return (
            <div
              key={seg.key}
              className="stacked-segment"
              style={{ width: `${pct}%`, background: seg.color }}
              title={`${seg.label}: ${(seg.valueV * 1000).toFixed(1)} mV (${pct.toFixed(0)}%)`}
            />
          );
        })}
      </div>

      <div className="loss-grid">
        {segments.map((seg) => (
          <div key={seg.key} className="loss-row">
            <span className="legend-item">
              <i className="dot" style={{ background: seg.color }} />
              {seg.label}
            </span>
            <strong>{(seg.valueV * 1000).toFixed(1)} mV</strong>
          </div>
        ))}
      </div>

      <div className="ohmic-pills">
        <span>
          {t.research.lossLabels.electrolyteR}: {ohmicBreakdown.electrolyteOhm.toFixed(1)} Ω
        </span>
        <span>
          {t.research.lossLabels.membraneR}: {ohmicBreakdown.membraneOhm.toFixed(1)} Ω
        </span>
        <span>
          {t.research.lossLabels.electrodesR}: {ohmicBreakdown.electrodesOhm.toFixed(1)} Ω
        </span>
        <span>
          {t.research.lossLabels.contactsR}: {ohmicBreakdown.contactsOhm.toFixed(1)} Ω
        </span>
      </div>
    </div>
  );
}

interface SensitivityTornadoChartProps {
  bars: SensitivityBar[];
  t: TranslationDictionary;
}

function formatTornadoInteger(val: number): string {
  const rounded = Math.round(val);
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function SensitivityTornadoChart({ bars, t }: SensitivityTornadoChartProps) {
  const labelMap: Record<SensitivityBar['parameterId'], string> = {
    externalResistanceOhm: t.parameters.externalResistance,
    temperatureK: t.parameters.temperature,
    ph: t.parameters.ph,
    electrodeSpacingM: t.parameters.electrodeSpacing,
    electrodeAreaM2: t.parameters.electrodeArea,
    electrolyteConductivitySPerM: t.parameters.electrolyteConductivity,
    currentCodKgPerM3: t.parameters.currentCod,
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
                {formatTornadoInteger(negVal)} / +{formatTornadoInteger(posVal)} mW/m²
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
}

interface CorpusRangeHintProps {
  range: CorpusRange;
  onSnapMedian: () => void;
  snapLabel: string;
  disabled?: boolean;
}

export function CorpusRangeHint({
  range,
  onSnapMedian,
  snapLabel,
  disabled = false,
}: CorpusRangeHintProps) {
  return (
    <div className="corpus-hint-row">
      <span className="corpus-hint-text">
        p10–p90: {range.p10}–{range.p90} {range.unit} (med {range.p50}
        {range.n > 0 ? `, n=${range.n}` : ''})
      </span>
      <button type="button" className="btn-snap" onClick={onSnapMedian} disabled={disabled}>
        {snapLabel}
      </button>
    </div>
  );
}
