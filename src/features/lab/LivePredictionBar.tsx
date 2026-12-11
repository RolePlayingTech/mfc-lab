import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import type { TranslationDictionary } from '../../i18n/types.ts';
import type { SimulationSnapshot } from '../../simulation/types.ts';

interface LivePredictionBarProps {
  snapshot: SimulationSnapshot;
  t: TranslationDictionary;
}

interface KpiRangeSpec {
  label: string;
  valueText: string;
  numericValue: number;
  p10: number;
  p50: number;
  p90: number;
  n: number;
  rangeUnit: string;
  formatBand: (v: number) => string;
}

export function LivePredictionBar({ snapshot, t }: LivePredictionBarProps) {
  const { outputs } = snapshot;
  const voltageV = outputs.voltageV;
  const currentDensity = outputs.currentDensityApm2;
  const powerDensityMw = outputs.powerDensityWpm2 * 1000;
  const cePct =
    (snapshot.state.timeS > 0 ? snapshot.coulombicEfficiency : outputs.instantaneousCe) * 100;

  const cards: KpiRangeSpec[] = [
    {
      label: t.metrics.voltage,
      valueText: `${voltageV.toFixed(3)} ${t.units.volts}`,
      numericValue: voltageV,
      p10: CORPUS_RANGES.voltageV.p10,
      p50: CORPUS_RANGES.voltageV.p50,
      p90: CORPUS_RANGES.voltageV.p90,
      n: CORPUS_RANGES.voltageV.n,
      rangeUnit: 'V',
      formatBand: (v) => v.toFixed(2),
    },
    {
      label: t.metrics.currentDensity,
      valueText: `${currentDensity.toFixed(2)} ${t.units.amperesPerM2}`,
      numericValue: currentDensity,
      p10: CORPUS_RANGES.currentDensityApm2.p10,
      p50: CORPUS_RANGES.currentDensityApm2.p50,
      p90: CORPUS_RANGES.currentDensityApm2.p90,
      n: CORPUS_RANGES.currentDensityApm2.n,
      rangeUnit: 'A/m²',
      formatBand: (v) => v.toFixed(2),
    },
    {
      label: t.metrics.powerDensity,
      valueText: `${powerDensityMw.toFixed(1)} ${t.units.milliwattsPerM2}`,
      numericValue: powerDensityMw,
      p10: CORPUS_RANGES.powerDensityMWpm2.p10,
      p50: CORPUS_RANGES.powerDensityMWpm2.p50,
      p90: CORPUS_RANGES.powerDensityMWpm2.p90,
      n: CORPUS_RANGES.powerDensityMWpm2.n,
      rangeUnit: 'mW/m²',
      formatBand: (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1)),
    },
    {
      label: t.metrics.coulombicEfficiency,
      valueText: `${cePct.toFixed(1)} ${t.units.percent}`,
      numericValue: cePct,
      p10: CORPUS_RANGES.coulombicEfficiencyPct.p10,
      p50: CORPUS_RANGES.coulombicEfficiencyPct.p50,
      p90: CORPUS_RANGES.coulombicEfficiencyPct.p90,
      n: CORPUS_RANGES.coulombicEfficiencyPct.n,
      rangeUnit: '%',
      formatBand: (v) => v.toFixed(0),
    },
  ];

  return (
    <div className="live-prediction-bar" aria-label="Live simulation predictions with literature ranges">
      {cards.map((c) => {
        const span = Math.max(1e-6, c.p90 - c.p10);
        const rawPos = ((c.numericValue - c.p10) / span) * 100;
        const clampedPos = Math.max(0, Math.min(100, rawPos));
        const medPos = Math.max(0, Math.min(100, ((c.p50 - c.p10) / span) * 100));
        const inRange = c.numericValue >= c.p10 && c.numericValue <= c.p90;

        return (
          <div className="prediction-card" key={c.label}>
            <div className="prediction-header">
              <span className="prediction-label">{c.label}</span>
              <span className={`range-dot ${inRange ? 'in-range' : 'outside-range'}`} title={`p10–p90 (n=${c.n})`} />
            </div>
            <strong className="prediction-value">{c.valueText}</strong>
            <div className="corpus-bar-track" aria-hidden="true">
              <div className="corpus-bar-fill" />
              <div className="corpus-bar-median" style={{ left: `${medPos}%` }} />
              <div
                className={`corpus-bar-marker ${inRange ? 'in-range' : 'outside-range'}`}
                style={{ left: `${clampedPos}%` }}
              />
            </div>
            <div className="prediction-sub">
              <span>
                p10–p90: {c.formatBand(c.p10)}–{c.formatBand(c.p90)} {c.rangeUnit}
              </span>
              <span>n={c.n}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
