import {
  formatExponentialLocale,
  formatFixedLocale,
  formatLengthM,
} from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import { AnchorPermalinkButton, ProvenanceBadge, VerificationBadge } from './DocsBadges.tsx';
import { DOCS_I18N } from './docsI18n.ts';
import { MathInline } from './MathFormula.tsx';
import type { LiveDocsWorkedBundle } from './workedExamples.ts';

interface DocsWorkedExamplesSectionProps {
  readonly bundle: LiveDocsWorkedBundle | null;
  readonly locale: Locale;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
  readonly visibleIds?: ReadonlySet<string> | null;
}

export function DocsWorkedExamplesSection({
  bundle,
  locale,
  activeAnchor,
  onNavigateAnchor,
  visibleIds = null,
}: DocsWorkedExamplesSectionProps) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';
  const examples = bundle
    ? visibleIds
      ? bundle.examples.filter((ex) => visibleIds.has(ex.id))
      : bundle.examples
    : [];

  return (
    <div className="docs-subsection" id="worked-examples" data-testid="docs-worked-examples">
      <div className="docs-subheading-row">
        <h3>{dt.workedExamples.heading}</h3>
        <AnchorPermalinkButton
          anchorId="worked-examples"
          locale={locale}
          onNavigateAnchor={onNavigateAnchor}
        />
      </div>
      <p className="docs-lead-note">{dt.workedExamples.intro}</p>

      {!bundle ? (
        <div
          className="docs-card docs-loading-skeleton"
          role="status"
          data-testid="docs-worked-loading"
        >
          <p className="docs-lead-note">{dt.workedExamples.loadingLabel}</p>
        </div>
      ) : (
        <div className="docs-worked-grid">
          {examples.map((ex) => {
            const snap = ex.snapshot;
            const out = snap.outputs;
            const l2 = snap.l2Profile;
            return (
              <article
                key={ex.id}
                id={ex.id}
                className={`docs-card docs-worked-card${activeAnchor === ex.id ? ' docs-anchor-target' : ''}`}
                data-testid={`docs-${ex.id}`}
              >
                <div className="docs-card-header">
                  <div>
                    <h4>{isPl ? ex.titlePl : ex.titleEn}</h4>
                    <p className="docs-card-summary">{isPl ? ex.summaryPl : ex.summaryEn}</p>
                  </div>
                  <div className="docs-badge-row">
                    <ProvenanceBadge status="calculated" locale={locale} />
                    <VerificationBadge status="source_verified" locale={locale} />
                    <AnchorPermalinkButton
                      anchorId={ex.id}
                      locale={locale}
                      onNavigateAnchor={onNavigateAnchor}
                    />
                  </div>
                </div>

                <div className="docs-worked-columns">
                  <div className="docs-worked-col">
                    <h5>{dt.workedExamples.intermediatesLabel}</h5>
                    <dl className="docs-mini-dl">
                      <div>
                        <dt>
                          <MathInline text="E_an,eq / E_cat,eq (SHE)" locale={locale} />
                        </dt>
                        <dd>
                          {formatFixedLocale(ex.eAnEqSheV * 1000, 1, locale)} /{' '}
                          {formatFixedLocale(ex.eCatEqSheV * 1000, 1, locale)} mV
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="E_rev" locale={locale} />
                        </dt>
                        <dd>{formatFixedLocale(ex.eRevV * 1000, 1, locale)} mV</dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="R_ohmic (elec / mem / el / cont)" locale={locale} />
                        </dt>
                        <dd>
                          {formatFixedLocale(ex.rTotalOhmicOhm, 2, locale)} Ω (
                          {formatFixedLocale(ex.rElectrolyteOhm, 2, locale)} /{' '}
                          {formatFixedLocale(ex.rMembraneOhm, 2, locale)} /{' '}
                          {formatFixedLocale(ex.rElectrodesOhm, 2, locale)} /{' '}
                          {formatFixedLocale(ex.rContactsOhm, 2, locale)})
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="j_lim,O2 / b_c(T)" locale={locale} />
                        </dt>
                        <dd>
                          {ex.config.fidelity === 'L0'
                            ? '— (L0)'
                            : `${formatFixedLocale(ex.jLimO2Apm2, 2, locale)} A/m² · ${formatFixedLocale(out.cathodeTafelSlopeMvPerDec, 1, locale)} mV/dec`}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="Separator (L / ASR / k_O2)" locale={locale} />
                        </dt>
                        <dd>
                          {ex.separatorThicknessM !== null && ex.separatorThicknessM > 0
                            ? `${formatLengthM(ex.separatorThicknessM, locale)} · ${formatFixedLocale(ex.separatorAsrOhmM2 * 1e4, 1, locale)} Ω·cm² · ${
                                ex.separatorKO2MPerS !== null
                                  ? `${formatExponentialLocale(ex.separatorKO2MPerS, 2, locale)} m/s`
                                  : '—'
                              }`
                            : isPl
                              ? 'Bez membrany (ASR = 0)'
                              : 'Membraneless (ASR = 0)'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="docs-worked-col">
                    <h5>{dt.workedExamples.outputsLabel}</h5>
                    <dl className="docs-mini-dl">
                      <div>
                        <dt>
                          <MathInline text="V_term / I / P" locale={locale} />
                        </dt>
                        <dd>
                          <strong>{formatFixedLocale(out.voltageV * 1000, 1, locale)} mV</strong> ·{' '}
                          {formatFixedLocale(out.currentA * 1000, 2, locale)} mA ·{' '}
                          {formatFixedLocale(out.powerW * 1000, 2, locale)} mW
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="P/A_a · P/A_c · P/V_liq" locale={locale} />
                        </dt>
                        <dd>
                          <strong>
                            {formatFixedLocale(snap.powerDensityMWPerM2, 1, locale)} mW/m²
                          </strong>{' '}
                          · {formatFixedLocale(snap.cathodePowerDensityMWPerM2, 1, locale)} mW/m² ·{' '}
                          {formatFixedLocale(snap.volumetricPowerDensityWPerM3, 2, locale)} W/m³
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="R_Ω / R_app / R_diff" locale={locale} />
                        </dt>
                        <dd>
                          {formatFixedLocale(out.ohmicResistanceOhm, 1, locale)} Ω ·{' '}
                          {out.apparentInternalResistanceOhm !== null
                            ? `${formatFixedLocale(out.apparentInternalResistanceOhm, 1, locale)} Ω`
                            : '—'}{' '}
                          ·{' '}
                          {out.differentialPolarizationResistanceOhm !== null
                            ? `${formatFixedLocale(out.differentialPolarizationResistanceOhm, 1, locale)} Ω`
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <MathInline text="η_an,tot · η_act,c · η_ohm · η_conc" locale={locale} />
                        </dt>
                        <dd>
                          {formatFixedLocale(out.anodeTotalOverpotentialV * 1000, 1, locale)} ·{' '}
                          {formatFixedLocale(out.cathodeActivationLossV * 1000, 1, locale)} ·{' '}
                          {formatFixedLocale(out.ohmicLossV * 1000, 1, locale)} ·{' '}
                          {formatFixedLocale(out.concentrationLossV * 1000, 1, locale)} mV
                        </dd>
                      </div>
                      {l2 && (
                        <div>
                          <dt>
                            {isPl
                              ? 'Rozkład anody L2 (BV / matryca / pory / stęż.)'
                              : 'L2 anode decomp. (BV / matrix / ionic / pore)'}
                          </dt>
                          <dd>
                            {formatFixedLocale(out.anodeBvActivationLossV * 1000, 1, locale)} /{' '}
                            {formatFixedLocale(out.anodePorousMatrixOhmicLossV * 1000, 2, locale)} /{' '}
                            {formatFixedLocale(out.anodePorousIonicLossV * 1000, 2, locale)} /{' '}
                            {formatFixedLocale(out.anodePoreConcentrationLossV * 1000, 2, locale)}{' '}
                            mV
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>
                          <MathInline text="CE_inst / Y_inst" locale={locale} /> /{' '}
                          {isPl ? 'Ograniczenie' : 'Limiting'}
                        </dt>
                        <dd>
                          {formatFixedLocale(out.instantaneousCe * 100, 1, locale)}% /{' '}
                          {formatFixedLocale(out.instantaneousYieldFraction * 100, 1, locale)}% ·{' '}
                          <code>{ex.primaryLimitingRegime}</code>
                        </dd>
                      </div>
                      {l2 && (
                        <div>
                          <dt>
                            {isPl
                              ? 'L2: Spadek w matrycy Δφ_s / Δφ_l / beztlen.'
                              : 'L2: Δφ_s / Δφ_l / anoxic'}
                          </dt>
                          <dd>
                            {formatFixedLocale(l2.solidOhmicDropV * 1000, 2, locale)} mV /{' '}
                            {formatFixedLocale(l2.poreIonicDropV * 1000, 2, locale)} mV /{' '}
                            {formatFixedLocale(l2.anoxicFraction * 100, 1, locale)}% ({l2.iterations}{' '}
                            iter.)
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  <div className="docs-worked-col">
                    <h5>{dt.workedExamples.checksLabel}</h5>
                    <dl className="docs-mini-dl">
                      <div>
                        <dt>|P − V·I|</dt>
                        <dd>{formatExponentialLocale(ex.powerIdentityResidualW, 2, locale)} W</dd>
                      </div>
                      <div>
                        <dt>|r_V| ({isPl ? 'bilans napięć' : 'voltage balance'})</dt>
                        <dd>{formatExponentialLocale(Math.abs(ex.voltageResidualV), 2, locale)} V</dd>
                      </div>
                      <div>
                        <dt>CE_inst + Y_inst</dt>
                        <dd>
                          {formatFixedLocale(ex.cePlusYieldSum * 100, 2, locale)}% (≤ 100%)
                        </dd>
                      </div>
                      {l2 && (
                        <div>
                          <dt>
                            {isPl ? 'Residua FVM (ładunek / masa)' : 'FVM residuals (charge / mass)'}
                          </dt>
                          <dd>
                            {formatExponentialLocale(l2.chargeBalanceResidualA, 2, locale)} A ·{' '}
                            {formatExponentialLocale(l2.massBalanceResidualKgPerS, 2, locale)} kg/s
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>solverStatus</dt>
                        <dd>
                          <code>{out.solverStatus}</code>
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DocsBenchmarkComparisonTable({
  bundle,
  locale,
  activeAnchor,
  onNavigateAnchor,
  visibleIds = null,
}: DocsWorkedExamplesSectionProps) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';
  const benchmarks = bundle
    ? visibleIds
      ? bundle.benchmarks.filter((b) => visibleIds.has(b.benchmark.id))
      : bundle.benchmarks
    : [];

  return (
    <div className="docs-subsection" id="published-benchmarks-comparison">
      <div className="docs-subheading-row">
        <h3>{dt.workedExamples.benchmarkTableHeading}</h3>
        <AnchorPermalinkButton
          anchorId="published-benchmarks-comparison"
          locale={locale}
          onNavigateAnchor={onNavigateAnchor}
        />
      </div>
      <p className="docs-lead-note">{dt.workedExamples.benchmarkTableIntro}</p>

      {!bundle ? (
        <div
          className="docs-card docs-loading-skeleton"
          role="status"
          data-testid="docs-benchmarks-loading"
        >
          <p className="docs-lead-note">{dt.workedExamples.benchmarkLoadingLabel}</p>
        </div>
      ) : (
        benchmarks.map(({ benchmark, evaluation }) => {
          const anchorId = `bench-${benchmark.id}`;
          return (
            <div
              key={benchmark.id}
              id={anchorId}
              className={`docs-card docs-benchmark-card${activeAnchor === anchorId ? ' docs-anchor-target' : ''}`}
            >
              <div className="docs-card-header">
                <div>
                  <h4>
                    {isPl ? benchmark.titlePl : benchmark.titleEn} (
                    <a
                      href={`https://doi.org/${benchmark.doi}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      DOI: {benchmark.doi}
                    </a>
                    )
                  </h4>
                  <p className="docs-card-summary">
                    {isPl ? benchmark.reactorSummaryPl : benchmark.reactorSummaryEn}
                  </p>
                </div>
                <div className="docs-badge-row">
                  <ProvenanceBadge status="measured" locale={locale} />
                  <VerificationBadge
                    status={
                      benchmark.id === 'ahn2013_anode_thickness'
                        ? 'abstract_or_index_only'
                        : 'source_verified'
                    }
                    locale={locale}
                  />
                  <AnchorPermalinkButton
                    anchorId={anchorId}
                    locale={locale}
                    onNavigateAnchor={onNavigateAnchor}
                  />
                </div>
              </div>

              <div className="docs-table-wrap" tabIndex={0}>
                <table className="docs-table">
                  <caption>
                    {benchmark.fullCitation} — {isPl ? benchmark.caveatPl : benchmark.caveatEn}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{dt.workedExamples.cols.condition}</th>
                      <th scope="col">{dt.workedExamples.cols.reportedPower}</th>
                      <th scope="col">{dt.workedExamples.cols.simulatedPower}</th>
                      <th scope="col">{dt.workedExamples.cols.ratio}</th>
                      <th scope="col">{dt.workedExamples.cols.reportedCe}</th>
                      <th scope="col">{dt.workedExamples.cols.simulatedCe}</th>
                      <th scope="col">{isPl ? 'Poziom modelu' : 'Model level'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.rows.map((row) => {
                      const ratio =
                        row.reportedMaxPowerMWPerM2 && row.reportedMaxPowerMWPerM2 > 0
                          ? row.predictedMaxPowerMWPerM2 / row.reportedMaxPowerMWPerM2
                          : null;
                      return (
                        <tr key={row.conditionId}>
                          <td>{isPl ? row.labelPl : row.labelEn}</td>
                          <td>
                            {row.reportedMaxPowerMWPerM2 !== null
                              ? formatFixedLocale(row.reportedMaxPowerMWPerM2, 0, locale)
                              : '—'}
                          </td>
                          <td>{formatFixedLocale(row.predictedMaxPowerMWPerM2, 1, locale)}</td>
                          <td>
                            {ratio !== null ? (
                              <strong>{formatFixedLocale(ratio, 2, locale)}×</strong>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            {row.reportedCePct !== null && row.reportedCePct !== undefined
                              ? `${formatFixedLocale(row.reportedCePct, 1, locale)}%`
                              : '—'}
                          </td>
                          <td>
                            {formatFixedLocale(row.predictedCePct, 1, locale)}%{' '}
                            <span className="docs-muted">
                              (@&nbsp;{formatFixedLocale(row.ceEvaluationLoadOhm, 0, locale)}&nbsp;Ω)
                            </span>
                          </td>
                          <td>
                            <code>{row.evaluatedFidelity}</code>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
