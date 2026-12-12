import type { CorpusRange } from '../../data/catalogs/corpusRanges.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import { sheToAgAgClV } from '../../simulation/constants.ts';
import type {
  CathodeTafelDiagnostics,
  DerivedOhmicBreakdown,
  L2SpatialProfile,
  LossBreakdown,
  PolarizationPoint,
  SensitivityBar,
  SolverStatus,
} from '../../simulation/types.ts';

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
  comparePeakPowerPoint?: OperatingPointMarker;
  anodeAreaCm2?: number;
  cathodeAreaCm2?: number;
  frozenStateCaption?: boolean;
  t: TranslationDictionary;
}

function diamondPoints(cx: number, cy: number, r: number): string {
  return `${cx.toFixed(1)},${(cy - r).toFixed(1)} ${(cx + r).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + r).toFixed(1)} ${(cx - r).toFixed(1)},${cy.toFixed(1)}`;
}

function formatResistanceCompact(rOhm: number | null | undefined, ohmUnit: string): string {
  if (rOhm === undefined || rOhm === null) return '—';
  if (!Number.isFinite(rOhm)) return `∞ ${ohmUnit}`;
  if (rOhm >= 1000) return `${(rOhm / 1000).toFixed(2)} k${ohmUnit}`;
  return `${rOhm >= 100 ? rOhm.toFixed(0) : rOhm.toFixed(1)} ${ohmUnit}`;
}

export function PolarizationChart({
  points,
  comparePoints,
  compareLabel,
  voltageLabel,
  powerLabel,
  operatingPoint,
  peakPowerPoint,
  comparePeakPowerPoint,
  anodeAreaCm2,
  cathodeAreaCm2,
  frozenStateCaption = false,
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
  const showPeakMarker = Boolean(peakPowerPoint && peakPowerPoint.powerDensityWpm2 > 1e-9);
  const showCmpPeakMarker = Boolean(
    cmp && comparePeakPowerPoint && comparePeakPowerPoint.powerDensityWpm2 > 1e-9
  );
  const loadMatchPct =
    operatingPoint && peakPowerPoint && peakPowerPoint.powerDensityWpm2 > 1e-9
      ? Math.min(100, Math.max(0, (operatingPoint.powerDensityWpm2 / peakPowerPoint.powerDensityWpm2) * 100))
      : null;

  return (
    <div className="chart-box" data-testid="whole-cell-polarization-chart">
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

      {(frozenStateCaption || showPeakMarker) && (
        <div className="chart-caption-strip" data-testid="polarization-caption-strip">
          {frozenStateCaption && (
            <span className="prov-chip">{t.research.diagnostics.frozenStateSweepBadge}</span>
          )}
          {anodeAreaCm2 !== undefined && cathodeAreaCm2 !== undefined && (
            <span className="chart-caption-meta">
              {t.research.diagnostics.areaNormPrefix}: A<sub>a</sub>={anodeAreaCm2.toFixed(0)}{' '}
              {t.units.squareCm}, A<sub>c</sub>={cathodeAreaCm2.toFixed(0)} {t.units.squareCm}
            </span>
          )}
          {operatingPoint && (
            <span className="chart-caption-meta" data-testid="polarization-fixed-summary">
              R<sub>ext</sub>={formatResistanceCompact(operatingPoint.externalResistanceOhm, t.units.ohms)}{' '}
              → <strong>{(operatingPoint.powerDensityWpm2 * 1000).toFixed(1)}</strong>{' '}
              {t.units.milliwattsPerM2}
            </span>
          )}
          {showPeakMarker && peakPowerPoint && (
            <span className="chart-caption-meta" data-testid="polarization-peak-summary">
              P<sub>max</sub>=<strong>{(peakPowerPoint.powerDensityWpm2 * 1000).toFixed(1)}</strong>{' '}
              {t.units.milliwattsPerM2} @ R<sub>opt</sub>=
              {formatResistanceCompact(peakPowerPoint.externalResistanceOhm, t.units.ohms)}
              {loadMatchPct !== null
                ? ` (${t.research.diagnostics.loadMatchPrefix}: ${loadMatchPct.toFixed(0)}%)`
                : ''}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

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
}

function formatSignedVolts(val: number): string {
  if (Math.abs(val) < 0.005) return '0.00';
  return `${val > 0 ? '+' : '−'}${Math.abs(val).toFixed(2)}`;
}

export function HalfCellPolarizationChart({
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
}: HalfCellPolarizationChartProps) {
  if (isL0) {
    return (
      <div className="chart-unavailable-box" data-testid="half-cell-unavailable-l0">
        {t.research.diagnostics.halfCellUnavailableL0}
      </div>
    );
  }

  const validPoints = points.filter(
    (p) =>
      Number.isFinite(p.anodeOperatingPotentialSheV) &&
      Number.isFinite(p.cathodeOperatingPotentialSheV)
  );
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
          {formatSignedVolts(yMax)}
        </text>
        <text
          x={padLeft - 4}
          y={padTop + plotH * 0.5 + 3}
          textAnchor="end"
          fill="var(--muted)"
          fontSize="9"
        >
          {formatSignedVolts(yMid)}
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
          {formatSignedVolts(yMin)}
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
          j<tspan baselineShift="sub" fontSize="6.5">a</tspan>: {maxJ.toFixed(2)}{' '}
          {t.units.amperesPerM2}
        </text>
      </svg>

      <div className="chart-caption-strip">
        <span className="chart-caption-meta">{t.research.diagnostics.halfCellEquationCaption}</span>
        <span className="chart-caption-meta">
          A<sub>a</sub>={anodeAreaCm2.toFixed(0)} {t.units.squareCm} · A<sub>c</sub>=
          {cathodeAreaCm2.toFixed(0)} {t.units.squareCm}
        </span>
      </div>
    </div>
  );
}

interface CathodeTafelChartProps {
  tafel: CathodeTafelDiagnostics;
  compareTafel?: CathodeTafelDiagnostics;
  compareLabel?: string;
  t: TranslationDictionary;
}

export function CathodeTafelChart({
  tafel,
  compareTafel,
  compareLabel,
  t,
}: CathodeTafelChartProps) {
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

  return (
    <div className="chart-box" data-testid="cathode-tafel-chart">
      <div className="chart-legend">
        <span className="legend-item">
          <i className="dot dot-orange" /> {t.research.diagnostics.tafelCurveSeries}
        </span>
        {tafel.tafelSlopeMvPerDec !== null && (
          <span className="legend-item" data-testid="tafel-slope-badge">
            <i className="dot dot-sky" /> {t.research.diagnostics.tafelAsymptoteSeries}:{' '}
            <strong>{tafel.tafelSlopeMvPerDec.toFixed(1)}</strong> {t.units.mvPerDec}
          </span>
        )}
        {cmpPath && compareLabel && (
          <span className="legend-item">
            <i className="dot dot-magenta" /> {compareLabel}
            {compareTafel?.tafelSlopeMvPerDec !== null && compareTafel?.tafelSlopeMvPerDec !== undefined
              ? ` (${compareTafel.tafelSlopeMvPerDec.toFixed(1)} ${t.units.mvPerDec})`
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
          {etaMaxMv.toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH * 0.5 + 3} textAnchor="end" fill="var(--muted)" fontSize="9">
          {(etaMaxMv * 0.5).toFixed(0)}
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

        {/* X ticks (log10 j_c) */}
        <text x={padLeft} y={height - 6} textAnchor="start" fill="var(--muted)" fontSize="9">
          {xMin.toFixed(1)}
        </text>
        <text x={padLeft + plotW * 0.5} y={height - 6} textAnchor="middle" fill="var(--muted)" fontSize="9">
          {t.research.diagnostics.tafelXAxisLabel}
        </text>
        <text x={width - padRight} y={height - 6} textAnchor="end" fill="var(--muted)" fontSize="9">
          {xMax.toFixed(1)}
        </text>
      </svg>

      <div className="chart-caption-strip">
        {tafel.limitingCurrentDensityApm2 !== null && (
          <span className="chart-caption-meta">
            {t.research.diagnostics.tafelLimitingLineLabel}:{' '}
            <strong>{tafel.limitingCurrentDensityApm2.toFixed(2)}</strong> {t.units.amperesPerM2}
          </span>
        )}
        {tafel.operatingPoint && (
          <span className="chart-caption-meta">
            j<sub>c</sub>={tafel.operatingPoint.cathodeCurrentDensityApm2.toFixed(2)}{' '}
            {t.units.amperesPerM2} · η<sub>act,c</sub>=
            {(tafel.operatingPoint.cathodeActivationLossV * 1000).toFixed(1)} {t.units.millivolts}
          </span>
        )}
      </div>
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
}

interface L2PorousAnodeProfileChartProps {
  profile: L2SpatialProfile | null;
  t: TranslationDictionary;
}

export function L2PorousAnodeProfileChart({ profile, t }: L2PorousAnodeProfileChartProps) {
  const lp = t.research.diagnostics.l2Profile;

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
  const jf = profile.localFaradaicCurrentDensityApm3;

  const maxS = Math.max(10, ...sMgL);
  const maxO2 = Math.max(0.5, ...o2MgL);
  const maxJf = Math.max(1, ...jf);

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
  const jfPath = profile.xM
    .map((x, i) => `${i === 0 ? 'M' : 'L'}${toX(x).toFixed(1)},${toYNorm(jf[i] / maxJf).toFixed(1)}`)
    .join(' ');
  const jfArea =
    N > 0
      ? `${jfPath} L${toX(profile.xM[N - 1]).toFixed(1)},${(padTop + plotH).toFixed(1)} L${toX(profile.xM[0]).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : '';

  const sMin = Math.min(...sMgL);
  const o2Face = o2MgL[N - 1] ?? 0;
  const provStatuses = t.research.provenanceInspector.statuses;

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

        {/* Local Faradaic volumetric current fill + line */}
        {jfArea && <path d={jfArea} fill="var(--chart-blue)" fillOpacity={0.14} />}
        {jfPath && <path d={jfPath} fill="none" stroke="var(--chart-blue)" strokeWidth={2} />}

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

        {/* Left axis: S(x) [mg/L] */}
        <text x={padLeft - 4} y={padTop + 4} textAnchor="end" fontSize={9} fill="var(--chart-teal)">
          {maxS.toFixed(0)}
        </text>
        <text x={padLeft - 4} y={padTop + plotH + 3} textAnchor="end" fontSize={9} fill="var(--chart-teal)">
          0
        </text>
        <text x={padLeft} y={12} fontSize={9} fill="var(--chart-teal)">
          S ({t.units.mgPerL})
        </text>

        {/* Right axis: j_F(x) [A/m³] */}
        <text x={width - padRight + 4} y={padTop + 4} fontSize={9} fill="var(--chart-blue)">
          {maxJf >= 100 ? maxJf.toFixed(0) : maxJf.toFixed(1)}
        </text>
        <text x={width - padRight + 4} y={padTop + plotH + 3} fontSize={9} fill="var(--chart-blue)">
          0
        </text>
        <text x={width - padRight} y={12} textAnchor="end" fontSize={9} fill="var(--chart-blue)">
          j_F ({t.units.amperesPerM3})
        </text>

        {/* X axis: x from 0 (collector) to L_a (bulk face) */}
        <text x={padLeft} y={height - 10} fontSize={9} fill="var(--muted)">
          0 {t.units.millimeters} ({lp.collectorTag})
        </text>
        <text x={width - padRight} y={height - 10} textAnchor="end" fontSize={9} fill="var(--muted)">
          {LaMm.toFixed(1)} {t.units.millimeters} ({lp.anolyteFaceTag})
        </text>
      </svg>

      <div className="l2-profile-metrics" data-testid="l2-profile-metrics">
        <div className="l2-metric-cell">
          <span>{lp.solidDropLabel}</span>
          <strong>
            {(profile.solidOhmicDropV * 1000).toFixed(2)} {t.units.millivolts}
          </strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.poreIonicDropLabel}</span>
          <strong>
            {(profile.poreIonicDropV * 1000).toFixed(2)} {t.units.millivolts}
          </strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.anoxicFractionLabel}</span>
          <strong>{(profile.anoxicFraction * 100).toFixed(0)}%</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.effPorosityLabel}</span>
          <strong>{profile.effectivePorePorosity.toFixed(2)}</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.chargeResidualLabel}</span>
          <strong>{profile.chargeBalanceResidualA.toExponential(1)} A</strong>
        </div>
        <div className="l2-metric-cell">
          <span>{lp.massResidualLabel}</span>
          <strong>{profile.massBalanceResidualKgPerS.toExponential(1)} kg/s</strong>
        </div>
      </div>

      <p className="catalog-note" style={{ marginTop: 6, marginBottom: 0 }}>
        S_min = {sMin.toFixed(0)} {t.units.mgPerL} · O₂,face = {o2Face.toFixed(2)} {t.units.mgPerL} ·
        σ_eff = {profile.effectiveConductivitySPerM.toFixed(1)} {t.units.siemensPerM} (
        {provStatuses[profile.porousPropertyProvenance.effectiveConductivityStatus]}) · D_S,eff ={' '}
        {profile.effectiveSubstrateDiffusivityM2PerS.toExponential(2)} m²/s
      </p>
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
