import type { CorpusRange } from '../../data/catalogs/corpusRanges.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import type {
  DerivedOhmicBreakdown,
  LossBreakdown,
  PolarizationPoint,
  SensitivityBar,
  SolverStatus,
} from '../../simulation/types.ts';

export interface OperatingPointMarker {
  currentDensityApm2: number;
  voltageV: number;
  powerDensityWpm2: number;
}

interface PolarizationChartProps {
  points: PolarizationPoint[];
  comparePoints?: PolarizationPoint[];
  compareLabel?: string;
  voltageLabel: string;
  powerLabel: string;
  operatingPoint?: OperatingPointMarker;
  t: TranslationDictionary;
}

export function PolarizationChart({
  points,
  comparePoints,
  compareLabel,
  voltageLabel,
  powerLabel,
  operatingPoint,
  t,
}: PolarizationChartProps) {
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
    operatingPoint ? operatingPoint.currentDensityApm2 : 0
  );
  const maxV = Math.max(
    100,
    ...allPts.map((p) => p.voltageV * 1000),
    operatingPoint ? operatingPoint.voltageV * 1000 : 0
  );
  const maxPD = Math.max(
    1,
    ...allPts.map((p) => p.powerDensityWpm2 * 1000),
    operatingPoint ? operatingPoint.powerDensityWpm2 * 1000 : 0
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

  return (
    <div className="chart-box">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-blue" /> {voltageLabel} ({mainMaxV.toFixed(0)} {t.units.millivolts})
        </span>
        <span className="legend-item">
          <i className="dot dot-teal" /> {powerLabel} ({mainMaxPD.toFixed(0)}{' '}
          {t.units.milliwattsPerM2})
        </span>
        {cmp && compareLabel && cmpMaxV !== null && cmpMaxPD !== null && (
          <>
            <span className="legend-item">
              <i className="dot dot-violet" /> V ({compareLabel}) ({cmpMaxV.toFixed(0)} {t.units.millivolts},{' '}
              {t.research.chartDashedTag})
            </span>
            <span className="legend-item">
              <i className="dot dot-magenta" /> P ({compareLabel}) ({cmpMaxPD.toFixed(0)}{' '}
              {t.units.milliwattsPerM2}, {t.research.chartDashedTag})
            </span>
          </>
        )}
        {operatingPoint && (
          <span className="legend-item">
            <i className="dot dot-amber" /> {t.research.chartOperatingPoint}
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
          {maxV.toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--chart-blue)" fontSize="9.5">
          {(maxV * 0.5).toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          0 mV
        </text>

        {/* Right Y ticks (Power density mW/m²) */}
        <text x={width - padRight + 4} y={padTop + 4} textAnchor="start" fill="var(--chart-teal)" fontSize="9.5" fontWeight="600">
          {maxPD.toFixed(0)}
        </text>
        <text
          x={width - padRight + 4}
          y={padTop + plotH * 0.5 + 3}
          textAnchor="start"
          fill="var(--chart-teal)"
          fontSize="9.5"
        >
          {(maxPD * 0.5).toFixed(0)}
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

        {/* Active operating-point marker */}
        {operatingPoint && (
          <>
            <line
              x1={toX(operatingPoint.currentDensityApm2)}
              y1={padTop}
              x2={toX(operatingPoint.currentDensityApm2)}
              y2={padTop + plotH}
              stroke="var(--chart-amber)"
              strokeWidth="1"
              strokeDasharray="2 2"
              strokeOpacity="0.7"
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
              cx={toX(operatingPoint.currentDensityApm2)}
              cy={toYP(operatingPoint.powerDensityWpm2 * 1000)}
              r="3.8"
              fill="var(--chart-amber)"
              stroke="var(--surface)"
              strokeWidth="1.5"
            />
          </>
        )}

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
          {(maxJ * 0.5).toFixed(2)}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="9">
          {t.research.chartMaxCurrent}: {maxJ.toFixed(2)} {t.units.amperesPerM2}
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
          E<sub>rev</sub> = {(lossBreakdown.reversibleVoltageV * 1000).toFixed(0)} {t.units.millivolts}
        </span>
        <span className="muted">
          R<sub>ohmic</sub> = {ohmicBreakdown.totalOhmicOhm.toFixed(1)} {t.units.ohms}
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
              title={`${seg.label}: ${(seg.valueV * 1000).toFixed(1)} ${t.units.millivolts} (${pct.toFixed(0)}%)`}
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
            <strong>
              {(seg.valueV * 1000).toFixed(1)} {t.units.millivolts}
            </strong>
          </div>
        ))}
      </div>

      <div className="ohmic-pills">
        <span>
          {t.research.lossLabels.electrolyteR}: {ohmicBreakdown.electrolyteOhm.toFixed(1)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.membraneR}: {ohmicBreakdown.membraneOhm.toFixed(1)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.electrodesR}: {ohmicBreakdown.electrodesOhm.toFixed(1)} {t.units.ohms}
        </span>
        <span>
          {t.research.lossLabels.contactsR}: {ohmicBreakdown.contactsOhm.toFixed(1)} {t.units.ohms}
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
    anodeAreaM2: t.parameters.anodeArea,
    cathodeAreaM2: t.parameters.cathodeArea,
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
