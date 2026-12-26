import {
  formatExponentialLocale,
  formatFixedLocale,
  formatLengthM,
} from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import { sheToAgAgClV } from '../../simulation/constants.ts';
import type { ModelFidelity } from '../../simulation/types.ts';
import { DOC_BIBLIOGRAPHY_BY_ID } from './bibliography.ts';
import { AnchorPermalinkButton } from './DocsBadges.tsx';
import { DOCS_I18N } from './docsI18n.ts';
import type {
  MethodologyLiveResultKey,
  MethodologySourceKind,
  MethodologyStepSpec,
} from './docTypes.ts';
import { MathFormulaBlock, MathInline } from './MathFormula.tsx';
import { filterMethodologyGuides } from './methodologyData.ts';
import type { LiveDocsWorkedBundle, WorkedExampleComputation } from './workedExamples.ts';

const SOURCE_KINDS: readonly MethodologySourceKind[] = [
  'user_control',
  'literature',
  'physical_constant',
  'derived_step',
  'model_assumption',
] as const;

interface LiveMetricItem {
  readonly label: string;
  readonly value: string;
}

function resolveLiveStepMetrics(
  key: MethodologyLiveResultKey,
  example: WorkedExampleComputation | undefined,
  locale: Locale
): readonly LiveMetricItem[] {
  if (!example) return [];
  const isPl = locale === 'pl';
  const snap = example.snapshot;
  const out = snap.outputs;
  const l2 = snap.l2Profile;

  switch (key) {
    case 'l0-circuit':
      return [
        { label: 'I', value: `${formatFixedLocale(out.currentA * 1000, 2, locale)} mA` },
        { label: 'V_term', value: `${formatFixedLocale(out.voltageV * 1000, 1, locale)} mV` },
        { label: 'η_ohm', value: `${formatFixedLocale(out.ohmicLossV * 1000, 1, locale)} mV` },
      ];
    case 'l0-power':
      return [
        { label: 'P', value: `${formatFixedLocale(out.powerW * 1000, 3, locale)} mW` },
        {
          label: 'p_a (P/A_a)',
          value: `${formatFixedLocale(snap.powerDensityMWPerM2, 1, locale)} mW/m²`,
        },
        {
          label: '|P − V·I|',
          value: `${formatExponentialLocale(example.powerIdentityResidualW, 2, locale)} W`,
        },
      ];
    case 'l0-time':
      return [
        {
          label: isPl ? 'Bieżąca moc stała' : 'Constant power',
          value: `${formatFixedLocale(out.powerW * 1000, 3, locale)} mW`,
        },
        {
          label: isPl ? 'Dynamika ChZT / biofilmu' : 'COD / biofilm dynamics',
          value: isPl ? 'Zamrożone (L0)' : 'Frozen (L0)',
        },
      ];
    case 'l1-nernst':
      return [
        {
          label: 'E_an,eq (SHE)',
          value: `${formatFixedLocale(example.eAnEqSheV * 1000, 1, locale)} mV`,
        },
        {
          label: 'E_cat,eq (SHE)',
          value: `${formatFixedLocale(example.eCatEqSheV * 1000, 1, locale)} mV`,
        },
        {
          label: 'E_rev',
          value: `${formatFixedLocale(example.eRevV * 1000, 1, locale)} mV`,
        },
        {
          label: 'E_an,eq / E_cat,eq (Ag/AgCl)',
          value: `${formatFixedLocale(sheToAgAgClV(example.eAnEqSheV, example.config.temperatureK) * 1000, 1, locale)} / ${formatFixedLocale(sheToAgAgClV(example.eCatEqSheV, example.config.temperatureK) * 1000, 1, locale)} mV`,
        },
      ];
    case 'l1-ohmic':
      return [
        {
          label: 'R_ohmic',
          value: `${formatFixedLocale(example.rTotalOhmicOhm, 2, locale)} Ω`,
        },
        {
          label: isPl ? 'Elektrolit / membrana' : 'Electrolyte / membrane',
          value: `${formatFixedLocale(example.rElectrolyteOhm, 2, locale)} / ${formatFixedLocale(example.rMembraneOhm, 2, locale)} Ω`,
        },
        {
          label: isPl ? 'Elektrody / styki' : 'Electrodes / contacts',
          value: `${formatFixedLocale(example.rElectrodesOhm, 2, locale)} / ${formatFixedLocale(example.rContactsOhm, 2, locale)} Ω`,
        },
      ];
    case 'l1-gdl':
      return [
        {
          label: 'j_lim,O2',
          value: `${formatFixedLocale(example.jLimO2Apm2, 2, locale)} A/m²`,
        },
        {
          label: isPl ? 'Separator' : 'Separator',
          value:
            example.separatorThicknessM !== null && example.separatorThicknessM > 0
              ? formatLengthM(example.separatorThicknessM, locale)
              : isPl
                ? 'Bez membrany (ASR = 0)'
                : 'Membraneless (ASR = 0)',
        },
      ];
    case 'l1-bv':
      return [
        {
          label: 'b_c(T)',
          value: `${formatFixedLocale(out.cathodeTafelSlopeMvPerDec, 1, locale)} mV/dec`,
        },
        {
          label: 'η_act,a',
          value: `${formatFixedLocale(out.anodeActivationLossV * 1000, 1, locale)} mV`,
        },
        {
          label: 'η_act,c',
          value: `${formatFixedLocale(out.cathodeActivationLossV * 1000, 1, locale)} mV`,
        },
        {
          label: 'η_conc,c',
          value: `${formatFixedLocale(out.concentrationLossV * 1000, 2, locale)} mV`,
        },
      ];
    case 'l1-operating':
      return [
        { label: 'V_term', value: `${formatFixedLocale(out.voltageV * 1000, 1, locale)} mV` },
        { label: 'I', value: `${formatFixedLocale(out.currentA * 1000, 2, locale)} mA` },
        {
          label: 'p_a (P/A_a)',
          value: `${formatFixedLocale(snap.powerDensityMWPerM2, 1, locale)} mW/m²`,
        },
        {
          label: '|r_V|',
          value: `${formatExponentialLocale(Math.abs(example.voltageResidualV), 2, locale)} V`,
        },
      ];
    case 'l1-cod-biofilm':
      return [
        {
          label: 'CE_inst',
          value: `${formatFixedLocale(out.instantaneousCe * 100, 1, locale)}%`,
        },
        {
          label: 'Y_inst',
          value: `${formatFixedLocale(out.instantaneousYieldFraction * 100, 1, locale)}%`,
        },
        {
          label: 'CE_inst + Y_inst',
          value: `${formatFixedLocale(example.cePlusYieldSum * 100, 2, locale)}% (≤ 100%)`,
        },
      ];
    case 'l1-limiting':
      return [
        {
          label: isPl ? 'Główne ograniczenie' : 'Primary bottleneck',
          value: example.primaryLimitingRegime,
        },
        {
          label: 'solverStatus',
          value: out.solverStatus,
        },
      ];
    case 'l2-porous-props':
      return [
        {
          label: 'L_a',
          value: formatLengthM(example.config.anodeThicknessM ?? 0.0064, locale),
        },
        {
          label: isPl ? 'Kolektor / strony' : 'Collector / faces',
          value: `${example.config.anodeCollectorGeometry ?? 'back_plate'} · ${example.config.anodeActiveFaces ?? 1}`,
        },
        {
          label: isPl ? 'Siatka FVM' : 'FVM mesh',
          value: l2 ? `N = ${l2.meshNodes}` : 'N = 40',
        },
      ];
    case 'l2-fvm-pdes':
      return l2
        ? [
            {
              label: isPl ? 'Spadek w matrycy Δφ_s' : 'Matrix drop Δφ_s',
              value: `${formatFixedLocale(l2.solidOhmicDropV * 1000, 2, locale)} mV`,
            },
            {
              label: isPl ? 'Spadek jonowy Δφ_l' : 'Pore ionic Δφ_l',
              value: `${formatFixedLocale(l2.poreIonicDropV * 1000, 2, locale)} mV`,
            },
            {
              label: isPl ? 'Frakcja beztlenowa' : 'Anoxic fraction',
              value: `${formatFixedLocale(l2.anoxicFraction * 100, 1, locale)}%`,
            },
            {
              label: isPl ? 'Iteracje Newton–Thomas' : 'Newton–Thomas iters',
              value: String(l2.iterations),
            },
          ]
        : [];
    case 'l2-coupled-op':
      return [
        { label: 'V_term', value: `${formatFixedLocale(out.voltageV * 1000, 1, locale)} mV` },
        { label: 'I', value: `${formatFixedLocale(out.currentA * 1000, 2, locale)} mA` },
        {
          label: 'p_a (P/A_a)',
          value: `${formatFixedLocale(snap.powerDensityMWPerM2, 1, locale)} mW/m²`,
        },
        {
          label: '|r_V|',
          value: `${formatExponentialLocale(Math.abs(example.voltageResidualV), 2, locale)} V`,
        },
      ];
    case 'l2-anode-decomp':
      return [
        {
          label: 'η_BV,a',
          value: `${formatFixedLocale(out.anodeBvActivationLossV * 1000, 1, locale)} mV`,
        },
        {
          label: 'η_ohm,s',
          value: `${formatFixedLocale(out.anodePorousMatrixOhmicLossV * 1000, 2, locale)} mV`,
        },
        {
          label: 'η_ion,l',
          value: `${formatFixedLocale(out.anodePorousIonicLossV * 1000, 2, locale)} mV`,
        },
        {
          label: 'η_conc,pore',
          value: `${formatFixedLocale(out.anodePoreConcentrationLossV * 1000, 2, locale)} mV`,
        },
        ...(l2
          ? [
              {
                label: isPl ? 'Residuum ładunku / masy' : 'Charge / mass residual',
                value: `${formatExponentialLocale(l2.chargeBalanceResidualA, 2, locale)} A · ${formatExponentialLocale(l2.massBalanceResidualKgPerS, 2, locale)} kg/s`,
              },
            ]
          : []),
      ];
    case 'l2-time':
      return [
        {
          label: 'CE_inst / Y_inst',
          value: `${formatFixedLocale(out.instantaneousCe * 100, 1, locale)}% / ${formatFixedLocale(out.instantaneousYieldFraction * 100, 1, locale)}%`,
        },
        {
          label: isPl ? 'Ograniczenie' : 'Primary bottleneck',
          value: example.primaryLimitingRegime,
        },
      ];
  }
}

function StepOriginBadge({
  kind,
  locale,
}: {
  readonly kind: MethodologySourceKind;
  readonly locale: Locale;
}) {
  const label = DOCS_I18N[locale].methodology.sourceLabels[kind];
  return <span className={`docs-badge docs-origin-badge docs-origin-${kind}`}>{label}</span>;
}

function StepCard({
  step,
  example,
  bundleLoaded,
  locale,
  activeAnchor,
  onNavigateAnchor,
}: {
  readonly step: MethodologyStepSpec;
  readonly example: WorkedExampleComputation | undefined;
  readonly bundleLoaded: boolean;
  readonly locale: Locale;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
}) {
  const dt = DOCS_I18N[locale];
  const mt = dt.methodology;
  const isPl = locale === 'pl';
  const loc = (b: { readonly en: string; readonly pl: string }) => (isPl ? b.pl : b.en);
  const liveMetrics = bundleLoaded ? resolveLiveStepMetrics(step.liveResultKey, example, locale) : [];

  return (
    <article
      id={step.id}
      className={`docs-card docs-step-card${activeAnchor === step.id ? ' docs-anchor-target' : ''}`}
      data-testid={`docs-step-${step.id}`}
    >
      <div className="docs-card-header">
        <div>
          <div className="docs-entry-kicker">
            <span className="docs-step-pill">
              {step.fidelity} · {mt.stepBadgePrefix} {step.stepNumber}
            </span>
            {step.equationAnchor && (
              <a
                href={`#${step.equationAnchor}`}
                className="docs-cat-tag docs-step-eq-link"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateAnchor(step.equationAnchor!);
                }}
              >
                {mt.fullEquationLink} →
              </a>
            )}
          </div>
          <h4>
            <MathInline text={loc(step.title)} locale={locale} />
          </h4>
        </div>
        <div className="docs-badge-row">
          <AnchorPermalinkButton
            anchorId={step.id}
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
      </div>

      {/* 1. What is calculated + Live computed result */}
      <div className="docs-step-summary-grid">
        <div className="docs-step-what">
          <div className="docs-step-micro-label">{mt.whatIsCalculatedLabel}</div>
          <p>
            <MathInline text={loc(step.whatIsCalculated)} locale={locale} />
          </p>
        </div>

        <div className="docs-step-live-box" data-testid={`docs-step-live-${step.id}`}>
          <div className="docs-step-micro-label">{mt.liveResultLabel}</div>
          {!bundleLoaded ? (
            <p className="docs-lead-note">{mt.liveResultLoading}</p>
          ) : (
            <dl className="docs-step-live-dl">
              {liveMetrics.map((m) => (
                <div key={m.label}>
                  <dt>
                    <MathInline text={m.label} locale={locale} />
                  </dt>
                  <dd>
                    <strong>{m.value}</strong>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      {/* 2. Formula block */}
      <div className="docs-step-block">
        <div className="docs-step-micro-label">{mt.formulaLabel}</div>
        <MathFormulaBlock
          lines={step.formulaLines}
          locale={locale}
          ariaLabel={mt.formulaLabel}
        />
      </div>

      {/* 3. Where every value in the formula comes from */}
      <div className="docs-step-block">
        <div className="docs-step-micro-label">{mt.paramTableHeading}</div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table docs-table-compact docs-origin-table">
            <thead>
              <tr>
                <th scope="col">{mt.paramColSymbol}</th>
                <th scope="col">{mt.paramColValue}</th>
                <th scope="col">{mt.paramColSource}</th>
                <th scope="col">{mt.paramColExplanation}</th>
              </tr>
            </thead>
            <tbody>
              {step.paramOrigins.map((param) => {
                const cit = param.citationId ? DOC_BIBLIOGRAPHY_BY_ID.get(param.citationId) : undefined;
                return (
                  <tr key={`${step.id}-${param.symbol}`}>
                    <td>
                      <div className="docs-origin-sym-cell">
                        <span className="docs-symbol-chip docs-math-chip">
                          <MathInline text={param.symbol} locale={locale} />
                        </span>
                        <span>
                          <MathInline text={loc(param.name)} locale={locale} />
                        </span>
                      </div>
                    </td>
                    <td>
                      <div className="docs-origin-val-cell">
                        <strong>
                          <MathInline text={loc(param.value)} locale={locale} />
                        </strong>
                        <code>{param.unit}</code>
                      </div>
                    </td>
                    <td>
                      <StepOriginBadge kind={param.sourceKind} locale={locale} />
                    </td>
                    <td>
                      <div className="docs-origin-detail-cell">
                        <span>
                          <MathInline text={loc(param.originDetail)} locale={locale} />
                        </span>
                        <span className="docs-inline-links">
                          {param.targetAnchor && (
                            <a
                              href={`#${param.targetAnchor}`}
                              onClick={(e) => {
                                e.preventDefault();
                                onNavigateAnchor(param.targetAnchor!);
                              }}
                            >
                              <code>#{param.targetAnchor}</code>
                            </a>
                          )}
                          {param.citationId && (
                            <a
                              href={`#bib-${param.citationId}`}
                              onClick={(e) => {
                                e.preventDefault();
                                onNavigateAnchor(`bib-${param.citationId}`);
                              }}
                            >
                              {cit?.shortLabel ?? param.citationId}
                            </a>
                          )}
                          {param.defectIssue && (
                            <a
                              href={`#defect-${param.defectIssue}`}
                              className="docs-issue-chip"
                              onClick={(e) => {
                                e.preventDefault();
                                onNavigateAnchor(`defect-${param.defectIssue}`);
                              }}
                            >
                              #{param.defectIssue}
                            </a>
                          )}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. Step-specific assumptions & code locator */}
      <div className="docs-step-footer-row">
        <div className="docs-step-assumptions">
          <strong>{mt.assumptionsLabel}:</strong>{' '}
          <MathInline text={loc(step.assumptionsNote)} locale={locale} />
        </div>
        <div className="docs-step-code-locator">
          <code>
            {step.codeLocator.file} :: {step.codeLocator.symbol}
          </code>
        </div>
      </div>
    </article>
  );
}

export interface DocsMethodologySectionProps {
  readonly locale: Locale;
  readonly fidelityFilter: ModelFidelity | 'all';
  readonly searchQuery: string;
  readonly bundle: LiveDocsWorkedBundle | null;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
  readonly onSelectFidelity: (next: ModelFidelity | 'all') => void;
}

export function DocsMethodologySection({
  locale,
  fidelityFilter,
  searchQuery,
  bundle,
  activeAnchor,
  onNavigateAnchor,
  onSelectFidelity,
}: DocsMethodologySectionProps) {
  const dt = DOCS_I18N[locale];
  const mt = dt.methodology;
  const isPl = locale === 'pl';
  const loc = (b: { readonly en: string; readonly pl: string }) => (isPl ? b.pl : b.en);

  const visibleGuides = filterMethodologyGuides(fidelityFilter, searchQuery);
  const exampleById = new Map<string, WorkedExampleComputation>(
    (bundle?.examples ?? []).map((ex) => [ex.id, ex])
  );

  return (
    <section
      id="sec-methodology"
      className={`docs-section docs-methodology-section${activeAnchor === 'sec-methodology' ? ' docs-anchor-target' : ''}`}
      data-testid="docs-methodology-section"
    >
      <div className="docs-section-header">
        <h2>{dt.sections['sec-methodology'].title}</h2>
        <AnchorPermalinkButton
          anchorId="sec-methodology"
          locale={locale}
          onNavigateAnchor={onNavigateAnchor}
        />
      </div>

      <p className="docs-lead-note">{mt.intro}</p>

      {/* Origin Legend */}
      <div className="docs-card docs-origin-legend-card" data-testid="docs-origin-legend">
        <h3>{mt.sourceLegendTitle}</h3>
        <ul className="docs-origin-legend-grid">
          {SOURCE_KINDS.map((kind) => (
            <li key={kind}>
              <StepOriginBadge kind={kind} locale={locale} />
              <span>{mt.sourceDescriptions[kind]}</span>
            </li>
          ))}
        </ul>
      </div>

      {visibleGuides.length === 0 ? (
        <div className="docs-card" role="status">
          <p className="docs-lead-note">{mt.noMatchingSteps}</p>
        </div>
      ) : (
        <div className="docs-methodology-levels">
          {visibleGuides.map((guide) => {
            const levelAnchor = `methodology-level-${guide.fidelity}`;
            const example = exampleById.get(guide.exampleId);
            return (
              <div
                key={guide.fidelity}
                id={levelAnchor}
                className={`docs-level-guide docs-level-guide-${guide.fidelity.toLowerCase()}${activeAnchor === levelAnchor ? ' docs-anchor-target' : ''}`}
                data-testid={`docs-methodology-${guide.fidelity}`}
              >
                <div className="docs-card docs-level-header-card">
                  <div className="docs-card-header">
                    <div>
                      <div className="docs-entry-kicker">
                        <span className={`docs-level-badge docs-level-badge-${guide.fidelity.toLowerCase()}`}>
                          {loc(guide.badge)}
                        </span>
                        <a
                          href={`#${guide.exampleId}`}
                          className="docs-cat-tag docs-step-eq-link"
                          onClick={(e) => {
                            e.preventDefault();
                            onNavigateAnchor(guide.exampleId);
                          }}
                        >
                          {mt.workedExampleLink} →
                        </a>
                      </div>
                      <h3>
                        <MathInline text={loc(guide.title)} locale={locale} />
                      </h3>
                      <p className="docs-card-summary">
                        <MathInline text={loc(guide.subtitle)} locale={locale} />
                      </p>
                    </div>
                    <AnchorPermalinkButton
                      anchorId={levelAnchor}
                      locale={locale}
                      onNavigateAnchor={onNavigateAnchor}
                    />
                  </div>

                  {guide.inheritsFrom && (
                    <div className="docs-inline-alert docs-alert-info" role="note">
                      <span>{mt.inheritsBanner}</span>
                      <button
                        type="button"
                        className="docs-reset-btn"
                        onClick={() => onSelectFidelity(guide.inheritsFrom!)}
                      >
                        {isPl ? 'Pokaż kroki L1 (Nernst, GDL, BV)' : 'View L1 steps (Nernst, GDL, BV)'}
                      </button>
                    </div>
                  )}

                  <div className="docs-two-col">
                    <div className="docs-subcard docs-subcard-includes">
                      <h4>{mt.includesHeading}</h4>
                      <ul className="docs-bullet-list">
                        {guide.includesPhysics.map((item, idx) => (
                          <li key={idx}>
                            <MathInline text={loc(item)} locale={locale} />
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="docs-subcard docs-subcard-approx">
                      <h4>{mt.approximationsHeading}</h4>
                      <ul className="docs-bullet-list">
                        {guide.approximations.map((item, idx) => (
                          <li key={idx}>
                            <MathInline text={loc(item)} locale={locale} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="docs-step-jump-bar" aria-label={mt.stepsJumpLabel}>
                    <span className="docs-step-jump-label">{mt.stepsJumpLabel}:</span>
                    <div className="docs-step-jump-pills">
                      {guide.steps.map((st) => (
                        <a
                          key={st.id}
                          href={`#${st.id}`}
                          className="docs-step-jump-pill"
                          onClick={(e) => {
                            e.preventDefault();
                            onNavigateAnchor(st.id);
                          }}
                        >
                          <MathInline text={loc(st.shortLabel)} locale={locale} />
                        </a>
                      ))}
                    </div>
                  </div>

                  <p className="docs-lead-note">
                    <MathInline text={loc(guide.exampleNote)} locale={locale} />
                  </p>
                </div>

                <div className="docs-steps-pipeline">
                  {guide.steps.map((step) => (
                    <StepCard
                      key={step.id}
                      step={step}
                      example={example}
                      bundleLoaded={bundle !== null}
                      locale={locale}
                      activeAnchor={activeAnchor}
                      onNavigateAnchor={onNavigateAnchor}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
