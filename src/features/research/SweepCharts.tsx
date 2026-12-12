import { type RefObject, useState } from 'react';
import {
  type ControlledMatrixRow,
  SWEEP_PARAMETER_SPECS,
  type Sweep1DPoint,
  type Sweep1DResult,
  type Sweep2DCell,
  type Sweep2DResult,
} from '../../simulation/sweeps.ts';
import type { LimitingRegimeId } from '../../simulation/types.ts';
import type {
  PolarizationRibbonPoint,
  SpearmanSensitivityEntry,
} from '../../simulation/uncertainty.ts';
import type { SweepsI18nDictionary } from './sweepsI18n.ts';

export type HeatmapPalette = 'viridis' | 'magma';

const VIRIDIS_STOPS: readonly [number, number, number][] = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

const MAGMA_STOPS: readonly [number, number, number][] = [
  [0, 0, 4],
  [81, 18, 124],
  [183, 55, 121],
  [251, 136, 97],
  [252, 253, 191],
];

export function sampleHeatmapPalette(palette: HeatmapPalette, tRaw: number): string {
  const stops = palette === 'magma' ? MAGMA_STOPS : VIRIDIS_STOPS;
  const t = Math.max(0, Math.min(1, Number.isFinite(tRaw) ? tRaw : 0));
  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * frac);
  const g = Math.round(a[1] + (b[1] - a[1]) * frac);
  const bl = Math.round(a[2] + (b[2] - a[2]) * frac);
  return `rgb(${r}, ${g}, ${bl})`;
}

const REGIME_COLORS: Readonly<Record<LimitingRegimeId, string>> = {
  open_circuit: '#64748b',
  bio_or_cod_supply_limited: '#16a34a',
  cathode_o2_transport_limited: '#0284c7',
  external_load_dominated: '#7c3aed',
  ohmic_limited: '#d97706',
  cathode_orr_kinetic_limited: '#dc2626',
  anode_activation_or_biofilm_limited: '#ea580c',
  anode_porous_transport_limited: '#0d9488',
  circuit_internal_resistance_limited: '#475569',
};

function fmtAxisNum(v: number): string {
  if (!Number.isFinite(v)) return '∞';
  const abs = Math.abs(v);
  if (abs === 0) return '0';
  if (abs >= 1000) return v.toFixed(0);
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

// ============================================================================
// 1. 1D Parametric Sweep Dual-Axis SVG Chart
// ============================================================================

interface Sweep1DChartProps {
  result: Sweep1DResult;
  dict: SweepsI18nDictionary;
  svgRef?: RefObject<SVGSVGElement>;
}

export function Sweep1DChart({ result, dict, svgRef }: Sweep1DChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const pts = result.points;
  const spec = SWEEP_PARAMETER_SPECS[result.parameterId];

  if (pts.length < 2) {
    return <div className="chart-empty">—</div>;
  }

  const width = 410;
  const height = 212;
  const padL = 44;
  const padR = 42;
  const padT = 16;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const hasPeak = pts.some((p) => p.peakPowerMWPerM2 !== null);
  const maxP = Math.max(
    1,
    ...pts.map((p) => p.powerDensityMWPerM2),
    ...pts.map((p) => p.peakPowerMWPerM2 ?? 0)
  );
  const maxV = Math.max(100, ...pts.map((p) => p.voltageV * 1000));

  const xMin = pts[0].displayValue;
  const xMax = pts[pts.length - 1].displayValue;
  const useLogX = result.spacing === 'log' && xMin > 0 && xMax > xMin;

  const toX = (val: number): number => {
    if (useLogX) {
      const f = (Math.log10(val) - Math.log10(xMin)) / Math.max(1e-9, Math.log10(xMax) - Math.log10(xMin));
      return padL + f * plotW;
    }
    const f = (val - xMin) / Math.max(1e-12, xMax - xMin);
    return padL + f * plotW;
  };
  const toYP = (pMw: number) => padT + plotH - (pMw / maxP) * plotH;
  const toYV = (vMv: number) => padT + plotH - (vMv / maxV) * plotH;

  const fixedPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.displayValue).toFixed(1)} ${toYP(p.powerDensityMWPerM2).toFixed(1)}`)
    .join(' ');
  const peakPath = hasPeak
    ? pts
        .filter((p) => p.peakPowerMWPerM2 !== null)
        .map(
          (p, i) =>
            `${i === 0 ? 'M' : 'L'} ${toX(p.displayValue).toFixed(1)} ${toYP(p.peakPowerMWPerM2!).toFixed(1)}`
        )
        .join(' ')
    : '';
  const voltagePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.displayValue).toFixed(1)} ${toYV(p.voltageV * 1000).toFixed(1)}`)
    .join(' ');

  const uniqueRegimes = Array.from(new Set(pts.map((p) => p.limitingMechanism)));
  const activePt: Sweep1DPoint | null =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < pts.length
      ? pts[hoveredIdx]
      : result.bestFixedPowerPoint;

  return (
    <div className="sweeps-chart-wrap" data-testid="sweep-1d-chart">
      <div className="chart-legend" style={{ marginBottom: 4 }}>
        <span className="legend-item">
          <i className="dot dot-teal" /> {dict.sweep1d.fixedPowerLegend} (mW/m²)
        </span>
        {hasPeak && (
          <span className="legend-item">
            <i className="dot dot-emerald" /> {dict.sweep1d.peakPowerLegend} (mW/m²)
          </span>
        )}
        <span className="legend-item">
          <i className="dot dot-blue" /> V (mV)
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="sweeps-chart-svg"
        role="img"
        aria-label={`${dict.sweep1d.title}: ${dict.params[result.parameterId]}`}
      >
        {[0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          return (
            <line
              key={frac}
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke="var(--chart-axis)"
              strokeOpacity="0.45"
              strokeDasharray="2 3"
            />
          );
        })}

        <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" />
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" />
        <line x1={width - padR} y1={padT} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" strokeOpacity="0.6" />

        {/* Left Y axis: Power density mW/m² */}
        <text x={padL - 5} y={padT + 4} textAnchor="end" fill="var(--chart-teal)" fontSize="9" fontWeight="600">
          {fmtAxisNum(maxP)}
        </text>
        <text x={padL - 5} y={padT + plotH * 0.5 + 3} textAnchor="end" fill="var(--chart-teal)" fontSize="9">
          {fmtAxisNum(maxP * 0.5)}
        </text>
        <text x={padL - 5} y={padT + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          0 mW/m²
        </text>

        {/* Right Y axis: Voltage mV */}
        <text x={width - padR + 5} y={padT + 4} textAnchor="start" fill="var(--chart-blue)" fontSize="9" fontWeight="600">
          {fmtAxisNum(maxV)}
        </text>
        <text x={width - padR + 5} y={padT + plotH * 0.5 + 3} textAnchor="start" fill="var(--chart-blue)" fontSize="9">
          {fmtAxisNum(maxV * 0.5)}
        </text>
        <text x={width - padR + 5} y={padT + plotH + 3} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          mV
        </text>

        {/* Curves */}
        <path d={voltagePath} fill="none" stroke="var(--chart-blue)" strokeWidth="1.5" strokeDasharray="3 2" />
        {peakPath && (
          <path d={peakPath} fill="none" stroke="var(--chart-emerald)" strokeWidth="1.8" strokeDasharray="5 3" />
        )}
        <path d={fixedPath} fill="none" stroke="var(--chart-teal)" strokeWidth="2.3" />

        {/* Limiting-regime colored marker dots */}
        {pts.map((pt, idx) => {
          const cx = toX(pt.displayValue);
          const cy = toYP(pt.powerDensityMWPerM2);
          const isActive = activePt?.index === pt.index;
          return (
            <g key={pt.index}>
              <circle
                cx={cx}
                cy={cy}
                r={isActive ? 4.8 : 3.2}
                fill={REGIME_COLORS[pt.limitingMechanism] ?? '#0f766e'}
                stroke="var(--surface)"
                strokeWidth={isActive ? 1.8 : 1.1}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            </g>
          );
        })}

        {/* X axis ticks & unit label */}
        <text x={padL} y={height - 17} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(xMin)}
        </text>
        <text x={padL + plotW * 0.5} y={height - 17} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(useLogX ? Math.sqrt(xMin * xMax) : 0.5 * (xMin + xMax))}
        </text>
        <text x={width - padR} y={height - 17} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(xMax)}
        </text>
        <text x={padL + plotW * 0.5} y={height - 4} textAnchor="middle" fill="var(--text)" fontSize="9.5" fontWeight="600">
          {dict.params[result.parameterId]} ({spec.displayUnit})
        </text>
      </svg>

      {/* Regime color legend */}
      <div className="chart-legend" style={{ marginTop: 4 }}>
        {uniqueRegimes.map((reg) => (
          <span className="legend-item" key={reg}>
            <i className="dot" style={{ background: REGIME_COLORS[reg] }} /> {dict.limitingRegimes[reg]}
          </span>
        ))}
      </div>

      {/* Interactive readout */}
      {activePt && (
        <div className="sweeps-hover-readout" data-testid="sweep-1d-readout">
          <span>
            <strong>
              {fmtAxisNum(activePt.displayValue)} {spec.displayUnit}
            </strong>
          </span>
          <span>
            P/A<sub>a</sub>: <strong>{activePt.powerDensityMWPerM2.toFixed(1)}</strong> mW/m²
          </span>
          {activePt.peakPowerMWPerM2 !== null && (
            <span>
              P<sub>max</sub>: <strong>{activePt.peakPowerMWPerM2.toFixed(1)}</strong> mW/m²
              {activePt.optimalResistanceOhm !== null ? ` @ ${activePt.optimalResistanceOhm.toFixed(0)} Ω` : ''}
            </span>
          )}
          <span>
            V: <strong>{(activePt.voltageV * 1000).toFixed(0)}</strong> mV
          </span>
          <span>
            CE: <strong>{activePt.cePercent.toFixed(1)}%</strong>
          </span>
          <span>
            R<sub>ohm</sub>: <strong>{activePt.ohmicResistanceOhm.toFixed(1)}</strong> Ω
          </span>
          {activePt.cumulativeEnergyMWh !== null && (
            <span>
              E: <strong>{activePt.cumulativeEnergyMWh.toFixed(2)}</strong> mWh · COD:{' '}
              <strong>{activePt.codRemovalPercent?.toFixed(1)}%</strong>
            </span>
          )}
          <span>{dict.limitingRegimes[activePt.limitingMechanism]}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. 2D Interactive Viridis/Magma Heatmap SVG
// ============================================================================

interface Sweep2DHeatmapProps {
  result: Sweep2DResult;
  palette: HeatmapPalette;
  dict: SweepsI18nDictionary;
  svgRef?: RefObject<SVGSVGElement>;
}

export function Sweep2DHeatmap({ result, palette, dict, svgRef }: Sweep2DHeatmapProps) {
  const [hoveredCell, setHoveredCell] = useState<Sweep2DCell | null>(null);
  const nx = result.xValues.length;
  const ny = result.yValues.length;
  if (nx < 2 || ny < 2 || result.cells.length === 0) {
    return <div className="chart-empty">—</div>;
  }

  const xSpec = SWEEP_PARAMETER_SPECS[result.xParam];
  const ySpec = SWEEP_PARAMETER_SPECS[result.yParam];
  const width = 410;
  const height = 248;
  const padL = 48;
  const padR = 54;
  const padT = 14;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const cellW = plotW / nx;
  const cellH = plotH / ny;

  const span = Math.max(1e-12, result.maxMetric - result.minMetric);
  const shownCell = hoveredCell ?? result.optimalCell;

  const formatMetric = (v: number): string => {
    if (result.metric === 'voltageV') return `${(v * 1000).toFixed(0)} mV`;
    if (result.metric === 'cePercent') return `${v.toFixed(1)}%`;
    if (result.metric === 'ohmicLossMv') return `${v.toFixed(1)} mV`;
    return `${v.toFixed(1)} mW/m²`;
  };

  return (
    <div className="sweeps-chart-wrap" data-testid="sweep-2d-heatmap">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="sweeps-chart-svg"
        role="img"
        aria-label={`${dict.sweep2d.title}: ${dict.params[result.xParam]} vs ${dict.params[result.yParam]}`}
      >
        <defs>
          <linearGradient id="sweep-heatmap-cb" x1="0" y1="1" x2="0" y2="0">
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <stop key={t} offset={`${t * 100}%`} stopColor={sampleHeatmapPalette(palette, t)} />
            ))}
          </linearGradient>
        </defs>

        {/* Heatmap grid cells (yi = 0 at bottom -> high Y at top) */}
        {result.cells.map((cell) => {
          const tNorm = (cell.metricValue - result.minMetric) / span;
          const x = padL + cell.xi * cellW;
          const y = padT + (ny - 1 - cell.yi) * cellH;
          const isHovered = hoveredCell?.xi === cell.xi && hoveredCell?.yi === cell.yi;
          return (
            <rect
              key={`${cell.xi}-${cell.yi}`}
              x={x}
              y={y}
              width={cellW + 0.4}
              height={cellH + 0.4}
              fill={sampleHeatmapPalette(palette, tNorm)}
              stroke={isHovered ? '#ffffff' : 'none'}
              strokeWidth={isHovered ? 1.6 : 0}
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoveredCell(cell)}
              onMouseLeave={() => setHoveredCell(null)}
            />
          );
        })}

        {/* Global optimum crosshair */}
        {result.optimalCell && (
          <g data-testid="sweep-2d-optimum-marker" pointerEvents="none">
            {(() => {
              const cx = padL + (result.optimalCell.xi + 0.5) * cellW;
              const cy = padT + (ny - 1 - result.optimalCell.yi + 0.5) * cellH;
              return (
                <>
                  <circle cx={cx} cy={cy} r="5.5" fill="none" stroke="#ffffff" strokeWidth="2" />
                  <circle cx={cx} cy={cy} r="5.5" fill="none" stroke="#0f172a" strokeWidth="0.9" />
                  <line x1={cx - 8} y1={cy} x2={cx + 8} y2={cy} stroke="#ffffff" strokeWidth="1.2" />
                  <line x1={cx} y1={cy - 8} x2={cx} y2={cy + 8} stroke="#ffffff" strokeWidth="1.2" />
                </>
              );
            })()}
          </g>
        )}

        {/* Frame border */}
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="none" stroke="var(--chart-axis)" strokeWidth="1" />

        {/* X ticks */}
        <text x={padL} y={padT + plotH + 13} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.xDisplayValues[0])}
        </text>
        <text x={padL + plotW * 0.5} y={padT + plotH + 13} textAnchor="middle" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.xDisplayValues[Math.floor(nx / 2)])}
        </text>
        <text x={padL + plotW} y={padT + plotH + 13} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.xDisplayValues[nx - 1])}
        </text>
        <text x={padL + plotW * 0.5} y={height - 5} textAnchor="middle" fill="var(--text)" fontSize="9.5" fontWeight="600">
          {dict.params[result.xParam]} ({xSpec.displayUnit})
        </text>

        {/* Y ticks */}
        <text x={padL - 5} y={padT + 8} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.yDisplayValues[ny - 1])}
        </text>
        <text x={padL - 5} y={padT + plotH * 0.5 + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.yDisplayValues[Math.floor(ny / 2)])}
        </text>
        <text x={padL - 5} y={padT + plotH} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {fmtAxisNum(result.yDisplayValues[0])}
        </text>
        <text
          x={11}
          y={padT + plotH * 0.5}
          textAnchor="middle"
          fill="var(--text)"
          fontSize="9.5"
          fontWeight="600"
          transform={`rotate(-90 11 ${padT + plotH * 0.5})`}
        >
          {dict.params[result.yParam]} ({ySpec.displayUnit})
        </text>

        {/* Colorbar */}
        <rect x={width - padR + 10} y={padT} width="12" height={plotH} fill="url(#sweep-heatmap-cb)" stroke="var(--chart-axis)" strokeWidth="0.7" />
        <text x={width - padR + 25} y={padT + 7} textAnchor="start" fill="var(--text)" fontSize="8.2" fontWeight="600">
          {fmtAxisNum(result.metric === 'voltageV' ? result.maxMetric * 1000 : result.maxMetric)}
        </text>
        <text x={width - padR + 25} y={padT + plotH * 0.5 + 3} textAnchor="start" fill="var(--muted)" fontSize="8">
          {fmtAxisNum(
            (result.metric === 'voltageV' ? 1000 : 1) * 0.5 * (result.minMetric + result.maxMetric)
          )}
        </text>
        <text x={width - padR + 25} y={padT + plotH} textAnchor="start" fill="var(--muted)" fontSize="8.2">
          {fmtAxisNum(result.metric === 'voltageV' ? result.minMetric * 1000 : result.minMetric)}
        </text>
      </svg>

      {shownCell && (
        <div className="sweeps-hover-readout" data-testid="sweep-2d-readout">
          <span>
            <strong>{hoveredCell ? 'Cell' : dict.sweep2d.globalOptimum}:</strong>{' '}
            {fmtAxisNum(shownCell.xDisplay)} {xSpec.displayUnit} × {fmtAxisNum(shownCell.yDisplay)}{' '}
            {ySpec.displayUnit}
          </span>
          <span>
            <strong>{formatMetric(shownCell.metricValue)}</strong>
          </span>
          <span>V: {(shownCell.voltageV * 1000).toFixed(0)} mV</span>
          <span>CE: {shownCell.cePercent.toFixed(1)}%</span>
          <span>ΔV_ohm: {shownCell.ohmicLossMv.toFixed(1)} mV</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. Controlled Batch Matrix Bar Chart
// ============================================================================

export type MatrixSortKey = 'fixedPower' | 'peakPower' | 'ce' | 'ohmic' | 'energy';

interface ControlledMatrixChartProps {
  rows: readonly ControlledMatrixRow[];
  sortBy: MatrixSortKey;
  svgRef?: RefObject<SVGSVGElement>;
}

export function ControlledMatrixChart({ rows, sortBy, svgRef }: ControlledMatrixChartProps) {
  if (rows.length === 0) return null;

  const getValue = (r: ControlledMatrixRow): number => {
    switch (sortBy) {
      case 'peakPower':
        return r.peakPowerMWPerM2;
      case 'ce':
        return r.cePercent;
      case 'ohmic':
        return r.ohmicResistanceOhm;
      case 'energy':
        return r.dynamicEnergyMWh ?? r.fixedLoadPowerMWPerM2;
      case 'fixedPower':
      default:
        return r.fixedLoadPowerMWPerM2;
    }
  };

  const unit =
    sortBy === 'ce'
      ? '%'
      : sortBy === 'ohmic'
        ? 'Ω'
        : sortBy === 'energy'
          ? 'mWh'
          : 'mW/m²';

  const maxVal = Math.max(1e-6, ...rows.map(getValue));
  const rowH = 26;
  const padL = 128;
  const padR = 58;
  const padT = 10;
  const width = 410;
  const height = padT + rows.length * rowH + 14;
  const barAreaW = width - padL - padR;

  return (
    <div className="sweeps-chart-wrap" data-testid="controlled-matrix-chart">
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="sweeps-chart-svg" role="img" aria-label="Controlled batch matrix chart">
        {rows.map((r, i) => {
          const v = getValue(r);
          const y = padT + i * rowH;
          const barW = Math.max(2, (v / maxVal) * barAreaW);
          const shortName = r.name.length > 20 ? `${r.name.slice(0, 19)}…` : r.name;
          return (
            <g key={r.id}>
              <text x={padL - 6} y={y + 15} textAnchor="end" fill="var(--text)" fontSize="9.2" fontWeight="600">
                {shortName}
              </text>
              <rect x={padL} y={y + 4} width={barAreaW} height="15" rx="3" fill="var(--surface-elevated)" />
              <rect
                x={padL}
                y={y + 4}
                width={barW}
                height="15"
                rx="3"
                fill={i === 0 ? 'var(--chart-teal)' : 'var(--chart-blue)'}
                fillOpacity={i === 0 ? 0.92 : 0.72}
              />
              <text x={padL + barAreaW + 5} y={y + 15} textAnchor="start" fill="var(--text)" fontSize="8.8" fontWeight="600">
                {v >= 100 ? v.toFixed(0) : v.toFixed(1)} {unit}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ============================================================================
// 4. Uncertainty p10-p50-p90 Polarization Ribbon SVG
// ============================================================================

interface UncertaintyRibbonChartProps {
  ribbon: readonly PolarizationRibbonPoint[];
  dict: SweepsI18nDictionary;
  svgRef?: RefObject<SVGSVGElement>;
}

export function UncertaintyRibbonChart({ ribbon, dict, svgRef }: UncertaintyRibbonChartProps) {
  if (ribbon.length < 2) return null;

  const width = 410;
  const height = 192;
  const padL = 42;
  const padR = 40;
  const padT = 14;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxJ = Math.max(0.05, ...ribbon.map((p) => Math.max(p.currentDensityP90Apm2, p.baselineCurrentDensityApm2)));
  const maxV = Math.max(100, ...ribbon.map((p) => Math.max(p.voltageP90V * 1000, p.baselineVoltageV * 1000)));
  const maxP = Math.max(1, ...ribbon.map((p) => Math.max(p.powerDensityP90MWPerM2, p.baselinePowerDensityMWPerM2)));

  const toX = (j: number) => padL + (j / maxJ) * plotW;
  const toYV = (vMv: number) => padT + plotH - (vMv / maxV) * plotH;
  const toYP = (pMw: number) => padT + plotH - (pMw / maxP) * plotH;

  // Build closed p10..p90 polygons
  const pUpper = ribbon.map((pt) => `${toX(pt.currentDensityP50Apm2).toFixed(1)},${toYP(pt.powerDensityP90MWPerM2).toFixed(1)}`);
  const pLower = [...ribbon]
    .reverse()
    .map((pt) => `${toX(pt.currentDensityP50Apm2).toFixed(1)},${toYP(pt.powerDensityP10MWPerM2).toFixed(1)}`);
  const powerBandPolygon = [...pUpper, ...pLower].join(' ');

  const vUpper = ribbon.map((pt) => `${toX(pt.currentDensityP50Apm2).toFixed(1)},${toYV(pt.voltageP90V * 1000).toFixed(1)}`);
  const vLower = [...ribbon]
    .reverse()
    .map((pt) => `${toX(pt.currentDensityP50Apm2).toFixed(1)},${toYV(pt.voltageP10V * 1000).toFixed(1)}`);
  const voltageBandPolygon = [...vUpper, ...vLower].join(' ');

  const p50Path = ribbon
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.currentDensityP50Apm2).toFixed(1)} ${toYP(pt.powerDensityP50MWPerM2).toFixed(1)}`)
    .join(' ');
  const v50Path = ribbon
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.currentDensityP50Apm2).toFixed(1)} ${toYV(pt.voltageP50V * 1000).toFixed(1)}`)
    .join(' ');
  const basePPath = ribbon
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.baselineCurrentDensityApm2).toFixed(1)} ${toYP(pt.baselinePowerDensityMWPerM2).toFixed(1)}`)
    .join(' ');

  return (
    <div className="sweeps-chart-wrap" data-testid="uncertainty-ribbon-chart">
      <div className="chart-legend" style={{ marginBottom: 4 }}>
        <span className="legend-item">
          <i className="dot dot-teal" /> P/A<sub>a</sub> {dict.uncertainty.medianP50Tag} + {dict.uncertainty.bandP10P90Tag}
        </span>
        <span className="legend-item">
          <i className="dot dot-blue" /> V {dict.uncertainty.medianP50Tag} + p10–p90
        </span>
        <span className="legend-item">
          <i className="dot dot-amber" /> {dict.uncertainty.baselineTag} P
        </span>
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="sweeps-chart-svg" role="img" aria-label={dict.uncertainty.ribbonTitle}>
        {[0.25, 0.5, 0.75, 1].map((f) => {
          const y = padT + plotH * (1 - f);
          return (
            <line key={f} x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--chart-axis)" strokeOpacity="0.45" strokeDasharray="2 3" />
          );
        })}
        <line x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" />
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--chart-axis)" />
        <line x1={width - padR} y1={padT} x2={width - padR} y2={padT + plotH} stroke="var(--chart-axis)" strokeOpacity="0.6" />

        {/* Ribbons */}
        <polygon points={voltageBandPolygon} fill="var(--chart-blue)" fillOpacity="0.16" />
        <polygon points={powerBandPolygon} fill="var(--chart-teal)" fillOpacity="0.22" />

        {/* Median & baseline curves */}
        <path d={v50Path} fill="none" stroke="var(--chart-blue)" strokeWidth="1.8" />
        <path d={p50Path} fill="none" stroke="var(--chart-teal)" strokeWidth="2.2" />
        <path d={basePPath} fill="none" stroke="var(--chart-amber)" strokeWidth="1.4" strokeDasharray="3 2" />

        {/* Axes labels */}
        <text x={padL - 4} y={padT + 4} textAnchor="end" fill="var(--chart-blue)" fontSize="8.8" fontWeight="600">
          {maxV.toFixed(0)}
        </text>
        <text x={padL - 4} y={padT + plotH + 3} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          0 mV
        </text>
        <text x={width - padR + 4} y={padT + 4} textAnchor="start" fill="var(--chart-teal)" fontSize="8.8" fontWeight="600">
          {maxP.toFixed(0)}
        </text>
        <text x={width - padR + 4} y={padT + plotH + 3} textAnchor="start" fill="var(--muted)" fontSize="8">
          mW/m²
        </text>
        <text x={padL} y={height - 6} textAnchor="start" fill="var(--muted)" fontSize="8.5">
          0
        </text>
        <text x={padL + plotW * 0.5} y={height - 6} textAnchor="middle" fill="var(--text)" fontSize="9" fontWeight="600">
          j_a (A/m²)
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="8.5">
          {maxJ.toFixed(2)}
        </text>
      </svg>
    </div>
  );
}

// ============================================================================
// 5. Spearman Rank-Correlation Tornado Chart
// ============================================================================

interface SpearmanTornadoChartProps {
  entries: readonly SpearmanSensitivityEntry[];
  svgRef?: RefObject<SVGSVGElement>;
}

export function SpearmanTornadoChart({ entries, svgRef }: SpearmanTornadoChartProps) {
  if (entries.length === 0) return null;

  const width = 410;
  const rowH = 26;
  const padL = 152;
  const padR = 46;
  const padT = 16;
  const height = padT + entries.length * rowH + 14;
  const halfW = (width - padL - padR) * 0.5;
  const centerX = padL + halfW;

  return (
    <div className="sweeps-chart-wrap" data-testid="spearman-tornado-chart">
      <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} className="sweeps-chart-svg" role="img" aria-label="Spearman rank correlation tornado">
        <line x1={centerX} y1={padT - 4} x2={centerX} y2={height - 10} stroke="var(--chart-axis)" strokeWidth="1.2" />
        <text x={padL} y={10} textAnchor="start" fill="var(--muted)" fontSize="8">
          −1.0
        </text>
        <text x={centerX} y={10} textAnchor="middle" fill="var(--muted)" fontSize="8">
          ρ_S = 0
        </text>
        <text x={width - padR} y={10} textAnchor="end" fill="var(--muted)" fontSize="8">
          +1.0
        </text>

        {entries.map((entry, idx) => {
          const y = padT + idx * rowH;
          const barLen = Math.abs(entry.rhoPower) * halfW;
          const isPos = entry.rhoPower >= 0;
          const x = isPos ? centerX : centerX - barLen;
          const shortLabel = entry.label.length > 26 ? `${entry.label.slice(0, 25)}…` : entry.label;
          return (
            <g key={entry.parameterId}>
              <text x={padL - 6} y={y + 15} textAnchor="end" fill="var(--text)" fontSize="8.8" fontWeight="600">
                {shortLabel}
              </text>
              <rect
                x={x}
                y={y + 4}
                width={Math.max(1.5, barLen)}
                height="14"
                rx="3"
                fill={isPos ? 'var(--chart-teal)' : 'var(--chart-orange)'}
              />
              <text
                x={width - padR + 5}
                y={y + 15}
                textAnchor="start"
                fill={isPos ? 'var(--chart-teal)' : 'var(--chart-orange)'}
                fontSize="8.6"
                fontWeight="700"
              >
                {entry.rhoPower >= 0 ? '+' : ''}
                {entry.rhoPower.toFixed(2)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
