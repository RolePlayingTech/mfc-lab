import { memo, useState } from 'react';
import { MOBILE_COPY } from '../../app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import { resolveElectrodeAreas } from '../../simulation/engine.ts';
import { formatResistanceLabel } from '../research/ExternalLoadControl.tsx';
import type {
  DominantLossSummary,
  LimitingMechanismDiagnosis,
  SimulationConfig,
  SimulationSnapshot,
} from '../../simulation/types.ts';

interface LivePredictionBarProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  dominantLoss: DominantLossSummary;
  limitingDiagnosis: LimitingMechanismDiagnosis;
  isLiveUpdating?: boolean;
  t: TranslationDictionary;
  locale?: Locale;
}

interface KpiRangeSpec {
  id: string;
  testId: string;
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

export const LivePredictionBar = memo(function LivePredictionBar({
  config,
  snapshot,
  dominantLoss,
  limitingDiagnosis,
  isLiveUpdating = false,
  t,
  locale,
}: LivePredictionBarProps) {
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const effectiveLocale: Locale =
    locale ?? (t.units.codShort === 'ChZT' ? 'pl' : 'en');
  const mc = MOBILE_COPY[effectiveLocale];
  const { outputs } = snapshot;
  const voltageV = outputs.voltageV;
  const currentDensity = snapshot.anodeCurrentDensityApm2;
  const powerDensityMw = snapshot.powerDensityMWPerM2;
  const cathodePowerDensityMw = snapshot.cathodePowerDensityMWPerM2;
  const volumetricPowerWPerM3 = snapshot.volumetricPowerDensityWPerM3;
  // Band 1 is strictly the developed-biofilm live reference snapshot -> always reports instantaneous CE
  const cePct = outputs.instantaneousCe * 100;
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);
  const anodeAreaCm2 = anodeAreaM2 * 10000;
  const cathodeAreaCm2 = cathodeAreaM2 * 10000;
  const feedCodMgL = config.initialCodKgPerM3 * 1000;

  const dominantText =
    dominantLoss.lossV > 1e-4
      ? `${t.reference.mechanisms[dominantLoss.mechanism]} (${formatFixedLocale(dominantLoss.lossV * 1000, 1, effectiveLocale)} ${t.units.millivolts})`
      : t.reference.mechanisms[dominantLoss.mechanism];

  const cards: KpiRangeSpec[] = [
    {
      id: 'voltage',
      testId: 'prediction-card-voltage',
      label: t.metrics.voltage,
      valueText: `${formatFixedLocale(voltageV, 3, effectiveLocale)} ${t.units.volts}`,
      numericValue: voltageV,
      p10: CORPUS_RANGES.voltageV.p10,
      p50: CORPUS_RANGES.voltageV.p50,
      p90: CORPUS_RANGES.voltageV.p90,
      n: CORPUS_RANGES.voltageV.n,
      rangeUnit: t.units.volts,
      formatBand: (v) => formatFixedLocale(v, 2, effectiveLocale),
    },
    {
      id: 'currentDensity',
      testId: 'prediction-card-current',
      label: t.metrics.currentDensity,
      valueText: `${formatFixedLocale(currentDensity, 2, effectiveLocale)} ${t.units.amperesPerM2}`,
      numericValue: currentDensity,
      p10: CORPUS_RANGES.currentDensityApm2.p10,
      p50: CORPUS_RANGES.currentDensityApm2.p50,
      p90: CORPUS_RANGES.currentDensityApm2.p90,
      n: CORPUS_RANGES.currentDensityApm2.n,
      rangeUnit: t.units.amperesPerM2,
      formatBand: (v) => formatFixedLocale(v, 2, effectiveLocale),
    },
    {
      id: 'powerDensity',
      testId: 'prediction-card-power',
      label: t.metrics.powerDensity,
      valueText: `${formatFixedLocale(powerDensityMw, 1, effectiveLocale)} ${t.units.milliwattsPerM2}`,
      numericValue: powerDensityMw,
      p10: CORPUS_RANGES.powerDensityMWpm2.p10,
      p50: CORPUS_RANGES.powerDensityMWpm2.p50,
      p90: CORPUS_RANGES.powerDensityMWpm2.p90,
      n: CORPUS_RANGES.powerDensityMWpm2.n,
      rangeUnit: t.units.milliwattsPerM2,
      formatBand: (v) => formatFixedLocale(v, v >= 10 ? 0 : 1, effectiveLocale),
    },
    {
      id: 'instantaneousCe',
      testId: 'prediction-card-ce',
      label: t.metrics.instantaneousCe,
      valueText: `${formatFixedLocale(cePct, 1, effectiveLocale)} ${t.units.percent}`,
      numericValue: cePct,
      p10: CORPUS_RANGES.coulombicEfficiencyPct.p10,
      p50: CORPUS_RANGES.coulombicEfficiencyPct.p50,
      p90: CORPUS_RANGES.coulombicEfficiencyPct.p90,
      n: CORPUS_RANGES.coulombicEfficiencyPct.n,
      rangeUnit: t.units.percent,
      formatBand: (v) => formatFixedLocale(v, 0, effectiveLocale),
    },
  ];

  return (
    <div className="live-prediction-wrapper" data-testid="live-reference-strip">
      <div
        className={`reference-context-strip${mobileDetailsOpen ? ' mobile-details-open' : ''}`}
      >
        <div className="reference-context-primary">
          <span className="pill pill-reference">{t.reference.badge}</span>
          {isLiveUpdating && (
            <span
              className="pill pill-updating"
              role="status"
              aria-live="polite"
              data-testid="live-updating-pill"
            >
              {mc.stickyKpi.updatingLive}
            </span>
          )}
          <span className="reference-disclosure">
            {config.fidelity === 'L0'
              ? t.reference.stateDisclosureL0
              : config.fidelity === 'L2'
                ? `${t.reference.stateDisclosureL2} (S = ${formatFixedLocale(feedCodMgL, 0, effectiveLocale)} ${t.units.mgPerL})`
                : `${t.reference.stateDisclosureL1} (S = ${formatFixedLocale(feedCodMgL, 0, effectiveLocale)} ${t.units.mgPerL})`}
          </span>
          <button
            type="button"
            className={`btn-small reference-details-toggle${mobileDetailsOpen ? ' active' : ''}`}
            data-testid="reference-details-toggle"
            aria-expanded={mobileDetailsOpen}
            aria-label={mc.referenceStrip.detailsAriaLabel}
            onClick={() => setMobileDetailsOpen((prev) => !prev)}
          >
            {mobileDetailsOpen ? mc.referenceStrip.detailsHide : mc.referenceStrip.detailsShow}{' '}
            {mobileDetailsOpen ? '▴' : '▾'}
          </button>
        </div>
        <div className="reference-context-meta">
          <span className="meta-chip meta-chip-norm" data-testid="normalization-pill">
            <span>
              {t.reference.normalizationPrefix} A<sub>a</sub>=
              {formatFixedLocale(anodeAreaCm2, 0, effectiveLocale)} {t.units.squareCm} (
              {t.reference.projectedAnodeSuffix}) · A<sub>c</sub>=
              {formatFixedLocale(cathodeAreaCm2, 0, effectiveLocale)} {t.units.squareCm}
            </span>
            <span className="norm-divider" aria-hidden="true">
              |
            </span>
            <span>
              P/A<sub>a</sub>: <strong>{formatFixedLocale(powerDensityMw, 1, effectiveLocale)}</strong>{' '}
              {t.units.milliwattsPerM2}
            </span>
            <span>
              P/A<sub>c</sub>: <strong>{formatFixedLocale(cathodePowerDensityMw, 1, effectiveLocale)}</strong>{' '}
              {t.units.milliwattsPerM2}
            </span>
            <span>
              P/V: <strong>{formatFixedLocale(volumetricPowerWPerM3, 2, effectiveLocale)}</strong> {t.units.wattsPerM3}
            </span>
          </span>
          <span className="meta-chip meta-chip-ohmic" data-testid="live-ohmic-resistance-chip">
            {t.metrics.ohmicResistanceShort}:{' '}
            <strong>
              {formatResistanceLabel(outputs.ohmicResistanceOhm, t.units.ohms, effectiveLocale)}
            </strong>
          </span>
          <span className="meta-chip meta-chip-loss" data-testid="dominant-loss-chip">
            {t.reference.dominantLossPrefix}: <strong>{dominantText}</strong>
          </span>
          <span
            className="meta-chip meta-chip-regime"
            data-testid="limiting-regime-chip"
            data-regime-id={limitingDiagnosis.primaryMechanism}
          >
            {t.research.diagnostics.limitingBadgePrefix}:{' '}
            <strong>{t.research.diagnostics.regimes[limitingDiagnosis.primaryMechanism]}</strong>
          </span>
        </div>
      </div>

      <div
        className={`live-prediction-bar${isLiveUpdating ? ' is-updating' : ''}`}
        aria-label={t.reference.barAriaLabel}
        aria-busy={isLiveUpdating}
      >
        {cards.map((c) => {
          const span = Math.max(1e-6, c.p90 - c.p10);
          const rawPos = ((c.numericValue - c.p10) / span) * 100;
          const clampedPos = Math.max(0, Math.min(100, rawPos));
          const medPos = Math.max(0, Math.min(100, ((c.p50 - c.p10) / span) * 100));
          const inRange = c.numericValue >= c.p10 && c.numericValue <= c.p90;

          return (
            <div
              className="prediction-card"
              key={c.id}
              data-metric-id={c.id}
              data-testid={c.testId}
            >
              <div className="prediction-header">
                <span className="prediction-label">{c.label}</span>
                <span
                  className={`range-dot ${inRange ? 'in-range' : 'outside-range'}`}
                  title={`p10–p90 (n=${c.n})`}
                />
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
                <span className="nowrap">n={c.n}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
