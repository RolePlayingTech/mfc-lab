import type { TranslationDictionary } from '../../i18n/types.ts';
import type {
  InsensitivityFactor,
  LimitingMechanismDiagnosis,
  LimitingRegimeId,
} from '../../simulation/types.ts';

interface LimitingMechanismPanelProps {
  diagnosis: LimitingMechanismDiagnosis;
  t: TranslationDictionary;
}

function formatMetricToken(key: string, value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (key.endsWith('Pct') || key === 'ph') {
    return value.toFixed(1);
  }
  if (key === 'ratio' || key === 'loadToOptimumRatio') {
    return value.toFixed(1);
  }
  if (key.endsWith('Ohm') || key.endsWith('Mv')) {
    return Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1);
  }
  if (key.endsWith('Ma') || key.endsWith('Apm2')) {
    return value.toFixed(2);
  }
  return value.toFixed(1);
}

function renderInsensitivityText(
  factor: InsensitivityFactor,
  t: TranslationDictionary
): string {
  let template = t.research.diagnostics.insensitivityTemplates[factor.id];
  for (const [key, val] of Object.entries(factor.metrics)) {
    template = template.replaceAll(`{${key}}`, formatMetricToken(key, val));
  }
  return template;
}

function formatDeltaPct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (Math.abs(val) < 0.05) return '0.0%';
  return `${val > 0 ? '+' : ''}${val.toFixed(1)}%`;
}

function formatResistance(rOhm: number | null, ohmUnit: string): string {
  if (rOhm === null) return '—';
  if (!Number.isFinite(rOhm)) return `∞ ${ohmUnit}`;
  return `${rOhm >= 100 ? rOhm.toFixed(0) : rOhm.toFixed(1)} ${ohmUnit}`;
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

export function LimitingMechanismPanel({ diagnosis, t }: LimitingMechanismPanelProps) {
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
      observedText: `${(observedLossLedger.availableExternalDropV * 1000).toFixed(1)} ${t.units.millivolts}`,
      deltaPct: sensitivities.matchOptimalLoadDeltaPct,
    },
    {
      key: 'ohmic',
      label: d.sensOhmicLabel,
      observedText: `${(observedLossLedger.ohmicLossV * 1000).toFixed(1)} ${t.units.millivolts}`,
      deltaPct: sensitivities.ohmicRelief10PctDeltaPct,
    },
    {
      key: 'cathode_kinetic',
      label: d.sensCathodeKineticLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${(observedLossLedger.cathodeActivationLossV * 1000).toFixed(1)} ${t.units.millivolts}`,
      deltaPct: sensitivities.cathodeKineticRelief10PctDeltaPct,
    },
    {
      key: 'anode_kinetic',
      label: d.sensAnodeKineticLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${(observedLossLedger.anodeActivationLossV * 1000).toFixed(1)} ${t.units.millivolts}`,
      deltaPct: sensitivities.anodeKineticRelief10PctDeltaPct,
    },
    {
      key: 'gdl_transport',
      label: d.sensGdlTransportLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : `${(observedLossLedger.concentrationLossV * 1000).toFixed(1)} ${t.units.millivolts}`,
      deltaPct: sensitivities.gdlTransportRelief10PctDeltaPct,
    },
    {
      key: 'bio_supply',
      label: d.sensBioSupplyLabel,
      observedText: isL0
        ? d.boundNotApplicableL0
        : supplyPct !== null
          ? `${supplyPct.toFixed(0)}% ${d.capSuffix}`
          : '—',
      deltaPct: sensitivities.bioSupplyRelief10PctDeltaPct,
    },
    ...(isL2
      ? [
          {
            key: 'anode_porous',
            label: d.sensAnodePorousLabel,
            observedText: `${(observedLossLedger.anodeActivationLossV * 1000).toFixed(1)} ${t.units.millivolts}`,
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
                : `${(bounds.currentA * 1000).toFixed(2)} / ${(bounds.electronSupplyBoundA * 1000).toFixed(2)} ${t.units.milliamperes}`}
            </small>
          </div>

          <div className="bound-card">
            <span className="bound-label">{d.boundO2Label}</span>
            <strong className="bound-value" data-testid="bound-o2-val">
              {o2Pct === null ? d.boundNotApplicableL0 : `${o2Pct.toFixed(0)}%`}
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
                : `${(bounds.currentA * 1000).toFixed(2)} / ${(bounds.oxygenTransportBoundA * 1000).toFixed(2)} ${t.units.milliamperes}`}
            </small>
          </div>

          <div className="bound-card">
            <span className="bound-label">{d.boundLoadRatioLabel}</span>
            <strong className="bound-value" data-testid="bound-load-ratio-val">
              {bounds.isOpenCircuit
                ? '∞'
                : bounds.loadToOptimumRatio !== null
                  ? `${bounds.loadToOptimumRatio.toFixed(2)}×`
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
                : `R_opt ${formatResistance(bounds.optimalResistanceOhm, t.units.ohms)} · ${(bounds.loadMatchingFraction * 100).toFixed(0)}% P_max`}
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
                  {formatDeltaPct(row.deltaPct)}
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
                {renderInsensitivityText(factor, t)}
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
}
