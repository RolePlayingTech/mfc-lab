import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_LAYER_TREATMENTS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  getBuiltInPorousAnodeDefaults,
  MEMBRANE_MATERIALS,
  resolveAnodeThicknessDomain,
} from '../../data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import { deriveTafelSlopeMvPerDecade } from '../../data/catalogs/provenance.ts';
import {
  formatExponentialLocale,
  formatFixedLocale,
  formatLengthM,
} from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import { AnchorPermalinkButton, ProvenanceBadge, VerificationBadge } from './DocsBadges.tsx';
import { DOCS_I18N } from './docsI18n.ts';
import { mapCatalogStatusToDocProvenance } from './docTypes.ts';
import { GITHUB_REPO_ISSUES_URL } from './validationAndGlossaryData.ts';

interface DocsCatalogSectionProps {
  readonly locale: Locale;
  readonly searchQuery: string;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
}

function matchesFilter(query: string, ...parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  const hay = parts
    .filter((p): p is string => Boolean(p))
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

function fmtOptFixed(val: number | null, digits: number, locale: Locale, scale = 1): string {
  if (val === null || !Number.isFinite(val)) return locale === 'pl' ? 'nieznane' : 'unknown';
  return formatFixedLocale(val * scale, digits, locale);
}

function fmtOptExp(val: number | null, digits: number, locale: Locale): string {
  if (val === null || !Number.isFinite(val)) return locale === 'pl' ? 'nieznane' : 'unknown';
  return formatExponentialLocale(val, digits, locale);
}

export function DocsCatalogSection({
  locale,
  searchQuery,
  activeAnchor,
  onNavigateAnchor,
}: DocsCatalogSectionProps) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';
  const q = searchQuery.trim().toLowerCase();

  const anodes = ANODE_MATERIALS.filter((a) =>
    matchesFilter(q, a.id, a.name, a.structureClass, a.reference, a.notes)
  );
  const cathodes = CATHODE_MATERIALS.filter((c) =>
    matchesFilter(q, c.id, c.name, c.formulationName, c.chemistryClass, c.reference, c.notes)
  );
  const anodeTreatments = ANODE_SURFACE_TREATMENTS.filter((tr) =>
    matchesFilter(q, tr.id, tr.name, tr.effect, tr.reference)
  );
  const cathodeTreatments = CATHODE_LAYER_TREATMENTS.filter((tr) =>
    matchesFilter(q, tr.id, tr.name, tr.effect, tr.deferredNote, tr.reference)
  );
  const gdls = GDL_CATALOG.filter((g) =>
    matchesFilter(q, g.id, g.name, g.architecture, g.reference, g.notes)
  );
  const presets = CATHODE_ASSEMBLY_PRESETS.filter((p) =>
    matchesFilter(q, p.id, p.name, p.catalystFormulationId, p.gdlId, p.notes)
  );
  const membranes = MEMBRANE_MATERIALS.filter((m) =>
    matchesFilter(q, m.id, m.name, m.namePl, m.reference)
  );
  const microbes = MICROBE_CATALOG.filter((m) =>
    matchesFilter(q, m.id, m.scientificName, m.eetMechanism, m.reference)
  );
  const corpusRows = Object.values(CORPUS_RANGES).filter((cr) =>
    matchesFilter(q, cr.key, cr.unit, cr.source)
  );

  return (
    <div className="docs-catalogs-root" data-testid="docs-catalogs-section">
      <p className="docs-lead-note">{dt.catalogs.liveNotice}</p>

      <nav
        className="docs-subnav-pills"
        aria-label={isPl ? 'Szybkie skoki do katalogów' : 'Catalog quick jumps'}
      >
        <a href="#cat-group-anodes">{dt.catalogs.tabs.anodes}</a>
        <a href="#cat-group-cathodes">{dt.catalogs.tabs.cathodes}</a>
        <a href="#cat-group-treatments">{dt.catalogs.tabs.treatments}</a>
        <a href="#cat-group-gdls">{dt.catalogs.tabs.gdls}</a>
        <a href="#cat-group-membranes">{dt.catalogs.tabs.membranes}</a>
        <a href="#cat-group-microbes">{dt.catalogs.tabs.microbes}</a>
        <a href="#cat-group-corpus">{dt.catalogs.tabs.corpus}</a>
        <a href="#cat-group-custom">{dt.catalogs.tabs.customContract}</a>
      </nav>

      {/* 7.1 ANODE MATERIALS */}
      <div className="docs-subsection" id="cat-group-anodes">
        <div className="docs-subheading-row">
          <h3>
            7.1 {dt.catalogs.tabs.anodes} ({anodes.length}/{ANODE_MATERIALS.length})
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-anodes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <p className="docs-inline-alert docs-alert-warn">
          {isPl ? (
            <>
              <strong>Uwaga audytowa (#56, #57):</strong> wszystkie rekordy w{' '}
              <code>materials.ts:318</code> mają nieaktualną notatkę o „symetrycznym BV w L1”, mimo
              że solver stosuje niesymetryczny BV (<code>n_rds = 1</code>). Powierzchnia{' '}
              <code>BET</code> jest wyłącznie informacyjna i nigdy nie zastępuje powierzchni
              rzutowanej ani dostępnej biologicznie.
            </>
          ) : (
            <>
              <strong>Audit notice (#56, #57):</strong> every anode record in{' '}
              <code>materials.ts:318</code> carries a stale &ldquo;symmetric L1 BV&rdquo; note even
              though L1 and L2 actively evaluate asymmetric <code>n_rds = 1</code> BV.{' '}
              <code>BET</code> is informational only and is never substituted for projected or
              biologically accessible area.
            </>
          )}
        </p>

        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Wszystkie 19 materiałów anodowych z ANODE_MATERIALS (src/data/catalogs/materials.ts) oraz domyślne parametry porowate L2.'
                : 'All 19 built-in anode materials from ANODE_MATERIALS (src/data/catalogs/materials.ts) with L2 porous defaults.'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Nazwa' : 'Name'}</th>
                <th scope="col">i_0,a (A/m²) · α</th>
                <th scope="col">ASR (Ω·cm²) · Bio×</th>
                <th scope="col">BET (m²/g, info)</th>
                <th scope="col">{isPl ? 'Grubość L_a' : 'Thickness L_a'}</th>
                <th scope="col">L2 (ε / τ / a_s / σ_eff)</th>
                <th scope="col">{isPl ? 'Status i cytowanie' : 'Status & citation'}</th>
              </tr>
            </thead>
            <tbody>
              {anodes.map((a) => {
                const anchorId = `cat-anode-${a.id}`;
                const dom = resolveAnodeThicknessDomain(a.id);
                const l2Def = getBuiltInPorousAnodeDefaults(
                  a.id,
                  a.structureClass,
                  a.areaSpecificResistanceOhmM2.value ?? 0.0004,
                  a.bioAccessibleAreaFactor.value ?? 1.5
                );
                const verif =
                  a.id === 'biochar'
                    ? 'conflicting_evidence'
                    : a.id === 'pedot-pss' || a.id === 'pani-cnt-sponge'
                      ? 'not_checked_inaccessible'
                      : 'known_implementation_defect';
                return (
                  <tr
                    key={a.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{a.id}</code>
                      <div className="docs-cell-sub">
                        {a.name} ({a.structureClass})
                      </div>
                    </td>
                    <td>
                      {fmtOptExp(a.exchangeCurrentDensityApm2.value, 2, locale)} ·{' '}
                      {fmtOptFixed(a.transferCoefficientAlpha.value, 2, locale)}
                    </td>
                    <td>
                      {fmtOptFixed(a.areaSpecificResistanceOhmM2.value, 2, locale, 1e4)} ·{' '}
                      {fmtOptFixed(a.bioAccessibleAreaFactor.value, 2, locale)}×
                    </td>
                    <td>{fmtOptFixed(a.betSpecificAreaM2PerG.value, 1, locale)}</td>
                    <td>
                      {dom.adjustable && dom.adjustableRangeM
                        ? `${formatLengthM(dom.referenceThicknessM, locale)} [${formatLengthM(dom.adjustableRangeM[0], locale)}–${formatLengthM(dom.adjustableRangeM[1], locale)}]`
                        : `${formatLengthM(dom.referenceThicknessM, locale)} (${isPl ? 'stała' : 'fixed'})`}
                    </td>
                    <td>
                      {formatFixedLocale(l2Def.porosity, 2, locale)} /{' '}
                      {formatFixedLocale(l2Def.tortuosity, 2, locale)} /{' '}
                      {formatFixedLocale(l2Def.volumetricAreaM2PerM3, 0, locale)} /{' '}
                      {formatFixedLocale(l2Def.effectiveConductivitySPerM, 1, locale)}
                    </td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge
                          status={mapCatalogStatusToDocProvenance(a.exchangeCurrentDensityApm2.status)}
                          locale={locale}
                        />
                        <VerificationBadge status={verif} locale={locale} />
                      </div>
                      <div className="docs-cell-sub">{a.reference}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.2 CATHODE MATERIALS */}
      <div className="docs-subsection" id="cat-group-cathodes">
        <div className="docs-subheading-row">
          <h3>
            7.2 {dt.catalogs.tabs.cathodes} ({cathodes.length}/{CATHODE_MATERIALS.length})
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-cathodes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Wszystkie 12 formulacji katodowych z CATHODE_MATERIALS (nachylenie Tafela b_c wyliczone z α_c w 25 °C dla n_rds = 1).'
                : 'All 12 cathode catalyst formulations from CATHODE_MATERIALS (Tafel slope b_c derived from α_c at 25 °C for n_rds = 1).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Formulacja' : 'Formulation'}</th>
                <th scope="col">ORR</th>
                <th scope="col">{isPl ? 'Obciążenie (mg/cm²)' : 'Loading (mg/cm²)'}</th>
                <th scope="col">i_0,c (A/m²) · α_c</th>
                <th scope="col">b_c(25 °C)</th>
                <th scope="col">ASR (Ω·cm²)</th>
                <th scope="col">{isPl ? 'Status i źródło' : 'Status & source'}</th>
              </tr>
            </thead>
            <tbody>
              {cathodes.map((c) => {
                const anchorId = `cat-cathode-${c.id}`;
                const alphaVal = c.transferCoefficientAlpha.value;
                const b25 = alphaVal !== null ? deriveTafelSlopeMvPerDecade(alphaVal, 298.15) : null;
                return (
                  <tr
                    key={c.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{c.id}</code>
                      <div className="docs-cell-sub">{c.formulationName}</div>
                    </td>
                    <td>{String(c.orrElectronPathway)}</td>
                    <td>
                      {c.referenceLoadingMgPerCm2.value !== null
                        ? `${formatFixedLocale(c.referenceLoadingMgPerCm2.value, 2, locale)}${
                            c.validLoadingRangeMgPerCm2
                              ? ` [${formatFixedLocale(c.validLoadingRangeMgPerCm2[0], 2, locale)}–${formatFixedLocale(c.validLoadingRangeMgPerCm2[1], 1, locale)}]`
                              : ''
                          }`
                        : isPl
                          ? 'Brak (monolit)'
                          : 'None (monolithic)'}
                    </td>
                    <td>
                      {fmtOptExp(c.exchangeCurrentDensityApm2.value, 2, locale)} ·{' '}
                      {fmtOptFixed(alphaVal, 2, locale)}
                    </td>
                    <td>{b25 !== null ? `${formatFixedLocale(b25, 1, locale)} mV/dec` : '—'}</td>
                    <td>{fmtOptFixed(c.areaSpecificResistanceOhmM2.value, 2, locale, 1e4)}</td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge
                          status={mapCatalogStatusToDocProvenance(c.exchangeCurrentDensityApm2.status)}
                          locale={locale}
                        />
                        <VerificationBadge
                          status={c.id === 'mno2' ? 'conflicting_evidence' : 'abstract_or_index_only'}
                          locale={locale}
                        />
                      </div>
                      <div className="docs-cell-sub">{c.reference}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.3 TREATMENTS (WIRED + UNWIRED) */}
      <div className="docs-subsection" id="cat-group-treatments">
        <div className="docs-subheading-row">
          <h3>7.3 {dt.catalogs.tabs.treatments}</h3>
          <AnchorPermalinkButton
            anchorId="cat-group-treatments"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Aktywne obróbki powierzchniowe anody (ANODE_SURFACE_TREATMENTS — mnożniki poglądowe).'
                : 'Active anode surface treatments (ANODE_SURFACE_TREATMENTS — illustrative multipliers).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Nazwa' : 'Name'}</th>
                <th scope="col">{isPl ? 'Dostępna pow. ×' : 'Accessible area ×'}</th>
                <th scope="col">{isPl ? 'Opór ASR ×' : 'Resistance ×'}</th>
                <th scope="col">{isPl ? 'Adhezja bio ×' : 'Attachment bio ×'}</th>
                <th scope="col">{isPl ? 'Status i źródło' : 'Status & source'}</th>
              </tr>
            </thead>
            <tbody>
              {anodeTreatments.map((tr) => {
                const anchorId = `cat-treatment-${tr.id}`;
                return (
                  <tr
                    key={tr.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{tr.id}</code>
                      <div className="docs-cell-sub">{tr.name}</div>
                    </td>
                    <td>{fmtOptFixed(tr.accessibleAreaMultiplier.value, 2, locale)}×</td>
                    <td>{fmtOptFixed(tr.resistanceFactor.value, 2, locale)}×</td>
                    <td>{fmtOptFixed(tr.attachmentBiocompatFactor.value, 2, locale)}×</td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge status="assumed_illustrative" locale={locale} />
                        <VerificationBadge status="abstract_or_index_only" locale={locale} />
                      </div>
                      <div className="docs-cell-sub">{tr.reference}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="docs-inline-alert docs-alert-warn">{dt.catalogs.unwiredTreatmentsNote}</p>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Niepodłączone rekordy CATHODE_LAYER_TREATMENTS (wyłącznie metadane, nie wpływają na solver — #57).'
                : 'Unwired CATHODE_LAYER_TREATMENTS records (metadata only, zero solver effect — #57).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Nazwa' : 'Name'}</th>
                <th scope="col">{isPl ? 'Status w kodzie' : 'Code status'}</th>
                <th scope="col">{isPl ? 'Notatka katalogowa (deferredNote)' : 'Catalog deferredNote'}</th>
              </tr>
            </thead>
            <tbody>
              {cathodeTreatments.map((tr) => {
                const anchorId = `cat-cathode-treatment-${tr.id}`;
                return (
                  <tr
                    key={tr.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{tr.id}</code> — {tr.name}
                    </td>
                    <td>
                      <span className="docs-badge docs-badge-unwired">{dt.entryFields.unwiredBadge}</span>{' '}
                      <VerificationBadge status="known_implementation_defect" locale={locale} />
                    </td>
                    <td>{tr.deferredNote}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.4 GDLs & PRESETS */}
      <div className="docs-subsection" id="cat-group-gdls">
        <div className="docs-subheading-row">
          <h3>7.4 {dt.catalogs.tabs.gdls}</h3>
          <AnchorPermalinkButton
            anchorId="cat-group-gdls"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Katalog warstw dyfuzji gazu GDL_CATALOG (7) używany w dwustrefowym transporcie O₂.'
                : 'Gas Diffusion Layer catalog GDL_CATALOG (7) used in two-film O₂ transport.'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Architektura' : 'Architecture'}</th>
                <th scope="col">L_gdl (µm)</th>
                <th scope="col">ε / τ / s_liq</th>
                <th scope="col">δ_cl (µm)</th>
                <th scope="col">k_O2,meas (m/s)</th>
                <th scope="col">{isPl ? 'Status' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {gdls.map((g) => {
                const anchorId = `cat-gdl-${g.id}`;
                return (
                  <tr
                    key={g.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{g.id}</code>
                      <div className="docs-cell-sub">
                        {g.name} ({g.architecture})
                      </div>
                    </td>
                    <td>{fmtOptFixed(g.thicknessM.value, 0, locale, 1e6)}</td>
                    <td>
                      {fmtOptFixed(g.porosity.value, 2, locale)} /{' '}
                      {fmtOptFixed(g.tortuosity.value, 2, locale)} /{' '}
                      {fmtOptFixed(g.defaultWaterSaturation.value, 2, locale)}
                    </td>
                    <td>{fmtOptFixed(g.catalystLiquidFilmM.value, 0, locale, 1e6)}</td>
                    <td>{fmtOptExp(g.measuredOxygenTransferCoeffMPerS.value, 2, locale)}</td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge
                          status={mapCatalogStatusToDocProvenance(g.porosity.status)}
                          locale={locale}
                        />
                        <VerificationBadge
                          status={g.id === 'ptfe-0dl' ? 'known_implementation_defect' : 'abstract_or_index_only'}
                          locale={locale}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Presety zespołów katodowych CATHODE_ASSEMBLY_PRESETS (5).'
                : 'Cathode assembly presets CATHODE_ASSEMBLY_PRESETS (5).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Nazwa' : 'Name'}</th>
                <th scope="col">{isPl ? 'Topologia' : 'Topology'}</th>
                <th scope="col">{isPl ? 'Katalizator + obciążenie + GDL' : 'Catalyst + loading + GDL'}</th>
                <th scope="col">{isPl ? 'Źródło' : 'Source'}</th>
              </tr>
            </thead>
            <tbody>
              {presets.map((p) => {
                const anchorId = `cat-preset-${p.id}`;
                return (
                  <tr
                    key={p.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{p.id}</code>
                      <div className="docs-cell-sub">{p.name}</div>
                    </td>
                    <td>
                      <code>{p.topology}</code>
                    </td>
                    <td>
                      <code>{p.catalystFormulationId}</code> ·{' '}
                      {p.catalystLoadingMgPerCm2 !== null
                        ? `${formatFixedLocale(p.catalystLoadingMgPerCm2, 2, locale)} mg/cm²`
                        : '—'}{' '}
                      · <code>{p.gdlId}</code>
                    </td>
                    <td>{p.source}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.5 MEMBRANES / SEPARATORS */}
      <div className="docs-subsection" id="cat-group-membranes">
        <div className="docs-subheading-row">
          <h3>7.5 {dt.catalogs.tabs.membranes}</h3>
          <AnchorPermalinkButton
            anchorId="cat-group-membranes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Separatory z MEMBRANE_MATERIALS (4) rozwiązywane przez pojedynczy resolver resolveMembraneSeparator.'
                : 'Separators from MEMBRANE_MATERIALS (4) routed through single resolver resolveMembraneSeparator.'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Nazwa' : 'Name'}</th>
                <th scope="col">ASR_ref (Ω·cm²)</th>
                <th scope="col">k_O2,ref (m/s)</th>
                <th scope="col">{isPl ? 'Prawo grubości i baza' : 'Thickness law & basis'}</th>
                <th scope="col">φ</th>
                <th scope="col">{isPl ? 'Status' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {membranes.map((m) => {
                const anchorId = `cat-membrane-${m.id}`;
                const th = m.thickness;
                const refVal = th.reference.value ?? 0;
                return (
                  <tr
                    key={m.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{m.id}</code>
                      <div className="docs-cell-sub">{isPl ? m.namePl : m.name}</div>
                    </td>
                    <td>{fmtOptFixed(m.areaSpecificResistanceOhmM2.value, 1, locale, 1e4)}</td>
                    <td>
                      {fmtOptExp(m.oxygenPermeabilityMPerS.value, 2, locale)}
                      {m.id === 'ultrex-cmi7000' && (
                        <div className="docs-cell-warn">
                          {isPl ? 'Kim 2007: 0,94e-6 m/s (#56)' : 'Kim 2007: 0.94e-6 m/s (#56)'}
                        </div>
                      )}
                    </td>
                    <td>
                      {refVal > 0 ? formatLengthM(refVal, locale) : '0'} ({th.state})
                      {th.scaling?.adjustableRangeM && (
                        <div className="docs-cell-sub">
                          [{formatLengthM(th.scaling.adjustableRangeM[0], locale)} –{' '}
                          {formatLengthM(th.scaling.adjustableRangeM[1], locale)}]
                        </div>
                      )}
                    </td>
                    <td>
                      {th.scaling
                        ? fmtOptFixed(th.scaling.thicknessIndependentAsrFraction.value, 2, locale)
                        : '—'}
                    </td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge
                          status={mapCatalogStatusToDocProvenance(m.areaSpecificResistanceOhmM2.status)}
                          locale={locale}
                        />
                        <VerificationBadge
                          status={
                            m.id === 'ultrex-cmi7000'
                              ? 'conflicting_evidence'
                              : m.id === 'nafion-117'
                                ? 'source_verified'
                                : 'abstract_or_index_only'
                          }
                          locale={locale}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.6 MICROBES */}
      <div className="docs-subsection" id="cat-group-microbes">
        <div className="docs-subheading-row">
          <h3>
            7.6 {dt.catalogs.tabs.microbes} ({microbes.length}/{MICROBE_CATALOG.length})
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-microbes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <p className="docs-inline-alert docs-alert-info">
          {isPl
            ? 'Dla wszystkich 16 profili szczepowo-specyficzne stałe Monoda (μ_max, K_S) pozostają jawnie oznaczone jako nieznane (unknown ≠ 0). Pole microbe.ceBonus nie jest używane przez solver (#57). Wpis shewanella_oneidensis_mr4 ma zgłoszony błąd cytowania MR-1 (#56).'
            : 'For all 16 profiles, strain-specific Monod kinetics (μ_max, K_S) stay explicitly unknown (unknown ≠ 0). microbe.ceBonus is completely unused by the solver (#57). shewanella_oneidensis_mr4 has a logged MR-1 citation mismatch (#56).'}
        </p>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Wszystkie 16 profili mikroorganizmów z MICROBE_CATALOG (src/data/catalogs/microbes.ts).'
                : 'All 16 organism profiles from MICROBE_CATALOG (src/data/catalogs/microbes.ts).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">ID / {isPl ? 'Organizm' : 'Organism'}</th>
                <th scope="col">{isPl ? 'Typ i O₂' : 'Culture & O₂'}</th>
                <th scope="col">T (°C) · pH</th>
                <th scope="col">{isPl ? 'Substraty (Ac/La/Gl/WW)' : 'Substrates (Ac/La/Gl/WW)'}</th>
                <th scope="col">f_act · k_nonEET (s⁻¹)</th>
                <th scope="col">{isPl ? 'Status' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {microbes.map((m) => {
                const anchorId = `cat-microbe-${m.id}`;
                const sc = m.substrateCompatibility;
                return (
                  <tr
                    key={m.id}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{m.id}</code>
                      <div className="docs-cell-sub">
                        <em>{m.scientificName}</em>
                        {m.directGlucoseOxidation ? ' · directGlucose=true' : ''}
                      </div>
                    </td>
                    <td>
                      {m.cultureType} / {m.oxygenTolerance}
                    </td>
                    <td>
                      {m.tempMinC}–{m.tempMaxC} (opt {m.tempOptC}) ·{' '}
                      {formatFixedLocale(m.phMin, 1, locale)}–{formatFixedLocale(m.phMax, 1, locale)}
                    </td>
                    <td>
                      {formatFixedLocale(sc.acetate, 2, locale)} /{' '}
                      {formatFixedLocale(sc.lactate, 2, locale)} /{' '}
                      {formatFixedLocale(sc.glucose, 2, locale)} /{' '}
                      {formatFixedLocale(sc.wastewater, 2, locale)}
                    </td>
                    <td>
                      {fmtOptFixed(m.activityMultiplier.value, 2, locale)}× ·{' '}
                      {fmtOptExp(m.competingNonEetRatePerS.value, 1, locale)}
                    </td>
                    <td>
                      <div className="docs-badge-row">
                        <ProvenanceBadge
                          status={mapCatalogStatusToDocProvenance(m.activityMultiplier.status)}
                          locale={locale}
                        />
                        <VerificationBadge
                          status={
                            m.id === 'shewanella_oneidensis_mr4'
                              ? 'conflicting_evidence'
                              : 'abstract_or_index_only'
                          }
                          locale={locale}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.7 CORPUS RANGES */}
      <div className="docs-subsection" id="cat-group-corpus">
        <div className="docs-subheading-row">
          <h3>
            7.7 {dt.catalogs.tabs.corpus} ({corpusRows.length}/{Object.values(CORPUS_RANGES).length})
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-corpus"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Pasma referencyjne korpusu literaturowego p10–p50–p90 (kontekstowe, nie twarde granice fizyczne).'
                : 'Literature corpus p10–p50–p90 reference bands (contextual only, not hard physical bounds).'}
            </caption>
            <thead>
              <tr>
                <th scope="col">{isPl ? 'Klucz' : 'Key'}</th>
                <th scope="col">{isPl ? 'Jednostka' : 'Unit'}</th>
                <th scope="col">n</th>
                <th scope="col">p10</th>
                <th scope="col">p50</th>
                <th scope="col">p90</th>
                <th scope="col">{isPl ? 'Źródło' : 'Source'}</th>
              </tr>
            </thead>
            <tbody>
              {corpusRows.map((cr) => {
                const anchorId = `cat-corpus-${cr.key}`;
                return (
                  <tr
                    key={cr.key}
                    id={anchorId}
                    className={activeAnchor === anchorId ? 'docs-anchor-target' : undefined}
                  >
                    <td>
                      <code>{cr.key}</code>
                    </td>
                    <td>{cr.unit}</td>
                    <td>{cr.n}</td>
                    <td>{formatFixedLocale(cr.p10, 2, locale)}</td>
                    <td>{formatFixedLocale(cr.p50, 2, locale)}</td>
                    <td>{formatFixedLocale(cr.p90, 2, locale)}</td>
                    <td>
                      <ProvenanceBadge
                        status={
                          cr.source === 'mess-parameters-corpus'
                            ? 'literature_range'
                            : 'assumed_illustrative'
                        }
                        locale={locale}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7.8 CUSTOM ELECTRODE MATERIAL WORKBENCH CONTRACT */}
      <div className="docs-subsection" id="cat-group-custom">
        <div className="docs-subheading-row">
          <h3>7.8 {dt.catalogs.tabs.customContract}</h3>
          <AnchorPermalinkButton
            anchorId="cat-group-custom"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <div className="docs-card">
          <h4>{dt.catalogs.customPrivacyTitle}</h4>
          <p>{dt.catalogs.customPrivacyBody}</p>
          <ul className="docs-bullet-list">
            <li>
              {isPl
                ? 'Nieznane ≠ zero (unknown !== 0): niezmierzone pola (np. i_0,a, α, ASR, porowatość L2) pozostają unknown i jawnie dziedziczą udokumentowane wartości bazowe wybranego materiału odniesienia z ostrzeżeniem custom_anode_inherited_unknown_parameters.'
                : 'Unknown ≠ zero: unmeasured fields (e.g. i_0,a, α, ASR, L2 porous properties) stay unknown and explicitly inherit documented baselines from the chosen reference anode with warning custom_anode_inherited_unknown_parameters.'}
            </li>
            <li>
              {isPl
                ? 'Kwarantanna danych charakteryzacyjnych: powierzchnia BET, skład prekursorów, temperatura pirolizy i kąt zwilżania są wyłącznie informacyjne — kod nigdy nie generuje z nich fikcyjnych mnożników aktywności elektrochemicznej.'
                : 'Characterization quarantine: BET area, precursor recipe, pyrolysis temperature, and contact angle are strictly informational — the code never synthesizes fake electrochemical activity multipliers from them.'}
            </li>
            <li>
              {isPl
                ? 'Niezmienne rewizje i historia: edycja lub archiwizacja własnego materiału w bibliotece tworzy nową rewizję i nigdy nie przepisuje historycznych przebiegów (SavedRuns ani manifestów).'
                : 'Immutable revisions & history: editing or archiving a local material creates a new revision and never rewrites historical SavedRuns or exported manifests.'}
            </li>
            <li>
              {isPl ? (
                <>
                  Otwarte przypadki brzegowe importu CSV/JSON i flagi archiwizacji są śledzone w{' '}
                  <a href={`${GITHUB_REPO_ISSUES_URL}/50`} target="_blank" rel="noopener noreferrer">
                    #50
                  </a>
                  .
                </>
              ) : (
                <>
                  Open CSV/JSON import provenance and archival edge cases are tracked in{' '}
                  <a href={`${GITHUB_REPO_ISSUES_URL}/50`} target="_blank" rel="noopener noreferrer">
                    #50
                  </a>
                  .
                </>
              )}
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
