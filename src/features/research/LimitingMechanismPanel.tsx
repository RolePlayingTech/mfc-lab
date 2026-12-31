import { memo } from 'react';
import { formatFixedLocale, formatSignedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type {
  InsensitivityFactor,
  LimitingMechanismDiagnosis,
  LimitingRegimeId,
  PolarizationPeakStatus,
} from '../../simulation/types.ts';
import { formatResistanceLabel } from './ExternalLoadControl.tsx';

interface LimitingMechanismPanelProps {
  diagnosis: LimitingMechanismDiagnosis;
  peakStatus?: PolarizationPeakStatus;
  t: TranslationDictionary;
  locale?: Locale;
}

function formatMetricToken(key: string, value: number, locale: Locale): string {
  if (!Number.isFinite(value)) return '—';
  if (key.endsWith('Pct') || key === 'ph') {
    return formatFixedLocale(value, 1, locale);
  }
  if (key === 'ratio' || key === 'loadToOptimumRatio') {
    return formatFixedLocale(value, 1, locale);
  }
  if (key.endsWith('Ohm') || key.endsWith('Mv')) {
    return formatFixedLocale(value, Math.abs(value) >= 100 ? 0 : 1, locale);
  }
  if (key.endsWith('Ma') || key.endsWith('Apm2')) {
    return formatFixedLocale(value, 2, locale);
  }
  return formatFixedLocale(value, 1, locale);
}

function renderInsensitivityText(
  factor: InsensitivityFactor,
  t: TranslationDictionary,
  locale: Locale
): string {
  let template = t.research.diagnostics.insensitivityTemplates[factor.id];
  for (const [key, val] of Object.entries(factor.metrics)) {
    template = template.replaceAll(`{${key}}`, formatMetricToken(key, val, locale));
  }
  return template;
}

function formatDeltaPct(val: number | null, locale: Locale): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (Math.abs(val) < 0.05) return `${formatFixedLocale(0, 1, locale)}%`;
  return formatSignedLocale(val, 1, locale, '%');
}

function formatResistance(rOhm: number | null, ohmUnit: string, locale: Locale): string {
  return formatResistanceLabel(rOhm, ohmUnit, locale);
}

function regimeToneClass(regime: LimitingRegimeId): string {
  switch (regime) {
    case 'cathode_o2_transport_limited':
    case 'bio_or_cod_supply_limited':
      return 'regime-chip-warn';
    case 'external_load_dominated':
    case 'open_circuit':
      return 'regime-chip-neutral';
    default:
      return 'regime-chip-accent';
  }
}

export const LimitingMechanismPanel = memo(function LimitingMechanismPanel({
  diagnosis,
  peakStatus,
  t,
  locale = 'en',
}: LimitingMechanismPanelProps) {
  const d = t.research.diagnostics;
  const { observedLossLedger, bounds, sensitivities, primaryMechanism, secondaryMechanism } =
    diagnosis;
  const isL0 = diagnosis.fidelity === 'L0';
  const isL2 = diagnosis.fidelity === 'L2';

  const supplyPct =
    bounds.electronSupplyUtilization !== null ? bounds.electronSupplyUtilization * 100 : null;
  const o2Pct =
    bounds.oxygenTransportUtilization !== null ? bounds.oxygenTransportUtilization * 100 : null;

  const comparisonRows: Array<{
    key: string;
    label: string;
    observedText: string;
    deltaPct: number | null;
  }> = [
    {
      key: 'load',
      label: d.sensMatchLoadLabel,
      observedText: `${formatFixedLocale(observedLossLedger.availableExternalDropV * 1000, 1, locale)} ${t.units.millivolts}`,
      deltaPct: sensitivities.matchOptimalLoadDeltaPct,
    },
    {
      key: 'ohmic',
      label: d.sensOhmicLabel,
      observedText: `${formatFixedLocale(observedLossLedger.ohmicLossV * 1000, 1, locale)} ${t.units.millivolts}`,
      deltaPct: sensitivities.ohmicRelief10PctDeltaPct,
    },
    {
      key: 'cathode_kinetic',
      label: d.sensCathodeKineticLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${formatFixedLocale(observedLossLedger.cathodeActivationLossV * 1000, 1, locale)} ${t.units.millivolts}`,
      deltaPct: sensitivities.cathodeKineticRelief10PctDeltaPct,
    },
    {
      key: 'anode_kinetic',
      label: d.sensAnodeKineticLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${formatFixedLocale(observedLossLedger.anodeActivationLossV * 1000, 1, locale)} ${t.units.millivolts}`,
      deltaPct: sensitivities.anodeKineticRelief10PctDeltaPct,
    },
    {
      key: 'gdl_transport',
      label: d.sensGdlTransportLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${formatFixedLocale(observedLossLedger.concentrationLossV * 1000, 1, locale)} ${t.units.millivolts}`,
      deltaPct: sensitivities.gdlTransportRelief10PctDeltaPct,
    },
    {
      key: 'bio_supply',
      label: d.sensBioSupplyLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : supplyPct !== null
          ? `${formatFixedLocale(supplyPct, 0, locale)}% ${d.capSuffix}`
          : '—',
      deltaPct: sensitivities.bioSupplyRelief10PctDeltaPct,
    },
    ...(isL2
      ? [
          {
            key: 'anode_porous',
            label: d.sensAnodePorousLabel,
            observedText: `${formatFixedLocale(observedLossLedger.anodeActivationLossV * 1000, 1, locale)} ${t.units.millivolts}`,
            deltaPct: sensitivities.anodePorousTransportRelief10PctDeltaPct,
          },
        ]
      : []),
  ];

  return (
    <section className="card" data-testid="limiting-mechanism-panel">
      <h3>{d.limitingCardTitle}</h3>

      {/* Block 1: Inferred Limiting Regime (explicitly separated from observed mV drops) */}
      <div className="diag-section-block">
        <div className="diag-sublabel">{d.inferredSectionLabel}</div>
        <div className="regime-badges-row">
          <div className="regime-badge-group">
            <span className="regime-role">{d.primaryRegimeLabel}:</span>
            <span
              className={`regime-chip ${regimeToneClass(primaryMechanism)}`}
              data-testid="limiting-primary-regime"
              data-regime-id={primaryMechanism}
            >
              {d.regimes[primaryMechanism]}
            </span>
          </div>
          <div className="regime-badge-group">
            <span className="regime-role">{d.secondaryRegimeLabel}:</span>
            <span
              className="regime-chip regime-chip-secondary"
              data-testid="limiting-secondary-regime"
              data-regime-id={secondaryMechanism ?? 'none'}
            >
              {secondaryMechanism ? d.regimes[secondaryMechanism] : d.noneSecondary}
            </span>
          </div>
        </div>
      </div>

      {/* Block 2: Computed Bound Utilizations */}
      <div className="diag-section-block">
        <div className="diag-sublabel">{d.boundsHeading}</div>
        <div className="bounds-grid" data-testid="limiting-bounds-grid">
          <div className="bound-card">
            <span className="bound-label">{d.boundSupplyLabel}</span>
            <strong className="bound-value" data-testid="bound-supply-val">
              {supplyPct === null ? d.boundNotApplicableL0 : `${supplyPct.toFixed(0)}%`}
            </strong>
            <div className="bound-meter" aria-hidden="true">
              <div
                className={`bound-meter-fill ${supplyPct !== null && supplyPct >= 85 ? 'fill-warn' : ''}`}
                style={{ width: `${supplyPct !== null ? Math.min(100, supplyPct) : 0}%` }}
              />
            </div>
            <small className="bound-sub">
              {bounds.electronSupplyBoundA === null
                ? '—'
                : `${formatFixedLocale(bounds.currentA * 1000, 2, locale)} / ${formatFixedLocale(bounds.electronSupplyBoundA * 1000, 2, locale)} ${t.units.milliamperes}`}
            </small>
          </div>

          <div className="bound-card">
            <span className="bound-label">{d.boundO2Label}</span>
            <strong className="bound-value" data-testid="bound-o2-val">
              {o2Pct === null ? d.boundNotApplicableL0 : `${formatFixedLocale(o2Pct, 0, locale)}%`}
            </strong>
            <div className="bound-meter" aria-hidden="true">
              <div
                className={`bound-meter-fill ${o2Pct !== null && o2Pct >= 85 ? 'fill-warn' : ''}`}
                style={{ width: `${o2Pct !== null ? Math.min(100, o2Pct) : 0}%` }}
              />
            </div>
            <small className="bound-sub">
              {bounds.oxygenTransportBoundA === null
                ? '—'
                : `${formatFixedLocale(bounds.currentA * 1000, 2, locale)} / ${formatFixedLocale(bounds.oxygenTransportBoundA * 1000, 2, locale)} ${t.units.milliamperes}`}
            </small>
          </div>

          <div className="bound-card">
            <span className="bound-label">{d.boundLoadRatioLabel}</span>
            <strong className="bound-value" data-testid="bound-load-ratio-val">
              {bounds.isOpenCircuit
                ? '∞'
                : bounds.loadToOptimumRatio !== null
                  ? `${formatFixedLocale(bounds.loadToOptimumRatio, 2, locale)}×`
                  : '—'}
            </strong>
            <div className="bound-meter" aria-hidden="true">
              <div
                className="bound-meter-fill fill-teal"
                style={{ width: `${Math.min(100, bounds.loadMatchingFraction * 100)}%` }}
              />
            </div>
            <small className="bound-sub">
              {bounds.isOpenCircuit
                ? t.parameters.openCircuitToggle
                : peakStatus && peakStatus !== 'resolved_interior'
                  ? peakStatus === 'unresolved_upper_bound'
                    ? d.peakUnresolvedUpper
                    : peakStatus === 'unresolved_lower_bound'
                      ? d.peakUnresolvedLower
                      : d.peakUnresolvedNone
                  : `R_opt ${formatResistance(bounds.optimalResistanceOhm, t.units.ohms, locale)} · ${formatFixedLocale(bounds.loadMatchingFraction * 100, 0, locale)}% P_max`}
            </small>
          </div>
        </div>
      </div>

      {/* Block 3: Observed Voltage-Loss Ledger vs Exact Counterfactual -10% Relief Gains */}
      <div className="diag-section-block">
        <div className="diag-sublabel">{d.observedSectionLabel}</div>
        <table className="compare-table diag-sensitivity-table" data-testid="limiting-sensitivity-table">
          <thead>
            <tr>
              <th>{d.observedVsCounterfactualHeading}</th>
              <th>{d.observedLossCol}</th>
              <th>{d.counterfactualGainCol}</th>
            </tr>
          </thead>
          <tbody>
            {comparisonRows.map((row) => (
              <tr key={row.key}>
                <td>{row.label}</td>
                <td>{row.observedText}</td>
                <td
                  className={
                    row.deltaPct !== null && row.deltaPct >= 1.5
                      ? 'delta-pos'
                      : 'diag-delta-muted'
                  }
                >
                  {formatDeltaPct(row.deltaPct, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Block 4: Parameter Insensitivity Explainer */}
      <div className="diag-section-block diag-insensitivity-box" data-testid="insensitivity-explainer">
        <div className="diag-sublabel">{d.insensitivityHeading}</div>
        {diagnosis.insensitivityFactors.length === 0 ? (
          <p className="catalog-note" style={{ margin: 0 }}>
            {d.insensitivityNoneActive}
          </p>
        ) : (
          <ul className="insensitivity-list">
            {diagnosis.insensitivityFactors.map((factor) => (
              <li key={factor.id} data-insensitivity-id={factor.id}>
                {renderInsensitivityText(factor, t, locale)}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Block 5: Honest Unmodeled Mechanisms Disclosure */}
      <div className="diag-unmodeled-box" data-testid="unmodeled-mechanisms-note">
        <strong>
          {isL0 ? d.unmodeledHeadingL0 : isL2 ? d.unmodeledHeadingL2 : d.unmodeledHeadingL1}:
        </strong>{' '}
        <span>
          {observedLossLedger.unavailableMechanisms
            .map((id) => d.unavailableMechanisms[id])
            .join(' · ')}
        </span>
      </div>
    </section>
  );
});
