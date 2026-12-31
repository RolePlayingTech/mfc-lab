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
import { SHARED_ELECTRODE_MATERIALS } from '../../data/catalogs/sharedMaterials.ts';
import {
  formatExponentialLocale,
  formatFixedLocale,
  formatLengthM,
} from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import type { ModelFidelity, ReactorTopology } from '../../simulation/types.ts';
import { AnchorPermalinkButton, ProvenanceBadge, VerificationBadge } from './DocsBadges.tsx';
import { DOCS_I18N } from './docsI18n.ts';
import {
  type DocProvenanceClass,
  type DocVerificationClass,
  mapCatalogStatusToDocProvenance,
} from './docTypes.ts';
import { GITHUB_REPO_ISSUES_URL } from './validationAndGlossaryData.ts';

export interface DocsCatalogFilterCriteria {
  readonly searchQuery: string;
  readonly provFilter: DocProvenanceClass | 'all';
  readonly verifFilter: DocVerificationClass | 'all';
  readonly fidelityFilter: ModelFidelity | 'all';
  readonly topologyFilter: ReactorTopology | 'all';
}

export function getAnodeCatalogVerification(id: string): DocVerificationClass {
  return id === 'pedot-pss' ? 'not_checked_inaccessible' : 'abstract_or_index_only';
}

export function getCathodeCatalogVerification(_id: string): DocVerificationClass {
  return 'abstract_or_index_only';
}

export function getGdlCatalogVerification(id: string): DocVerificationClass {
  return id === 'ptfe-0dl' ? 'known_implementation_defect' : 'abstract_or_index_only';
}

export function getMembraneCatalogVerification(id: string): DocVerificationClass {
  return id === 'ultrex-cmi7000' || id === 'nafion-117'
    ? 'source_verified'
    : 'abstract_or_index_only';
}

export function getMicrobeCatalogVerification(_id: string): DocVerificationClass {
  return 'abstract_or_index_only';
}

function matchesText(query: string, ...parts: Array<string | null | undefined>): boolean {
  if (!query) return true;
  const hay = parts
    .filter((p): p is string => Boolean(p))
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

function matchesFacets(
  criteria: DocsCatalogFilterCriteria,
  prov: DocProvenanceClass,
  verif: DocVerificationClass,
  topologies: readonly ReactorTopology[] = ['air-cathode-mfc', 'dual-chamber-hcell']
): boolean {
  // Catalog materials & microbes couple into L1 and L2 only (L0 is strictly material/biology-independent)
  if (criteria.fidelityFilter === 'L0') return false;
  if (criteria.provFilter !== 'all' && prov !== criteria.provFilter) return false;
  if (criteria.verifFilter !== 'all' && verif !== criteria.verifFilter) return false;
  if (criteria.topologyFilter !== 'all' && !topologies.includes(criteria.topologyFilter)) {
    return false;
  }
  return true;
}

export function filterDocsCatalogs(criteria: DocsCatalogFilterCriteria) {
  const q = criteria.searchQuery.trim().toLowerCase();

  const anodes = ANODE_MATERIALS.filter((a) => {
    const prov = mapCatalogStatusToDocProvenance(a.exchangeCurrentDensityApm2.status);
    const verif = getAnodeCatalogVerification(a.id);
    return (
      matchesFacets(criteria, prov, verif) &&
      matchesText(q, a.id, a.name, a.structureClass, a.reference, a.notes)
    );
  });

  const cathodes = CATHODE_MATERIALS.filter((c) => {
    const prov = mapCatalogStatusToDocProvenance(c.exchangeCurrentDensityApm2.status);
    const verif = getCathodeCatalogVerification(c.id);
    const topos: readonly ReactorTopology[] =
      c.supportedTopologies && c.supportedTopologies.length > 0
        ? c.supportedTopologies
        : ['air-cathode-mfc', 'dual-chamber-hcell'];
    return (
      matchesFacets(criteria, prov, verif, topos) &&
      matchesText(
        q,
        c.id,
        c.name,
        c.formulationName,
        c.chemistryClass,
        c.sharedMaterialId,
        c.isBareElectrode ? 'bare uncatalyzed goła bez katalizatora' : '',
        c.reference,
        c.notes
      )
    );
  });

  const anodeTreatments = ANODE_SURFACE_TREATMENTS.filter(
    (tr) =>
      matchesFacets(criteria, 'assumed_illustrative', 'abstract_or_index_only') &&
      matchesText(q, tr.id, tr.name, tr.effect, tr.reference)
  );

  const cathodeTreatments = CATHODE_LAYER_TREATMENTS.filter(
    (tr) =>
      matchesFacets(criteria, 'assumed_illustrative', 'source_verified') &&
      matchesText(q, tr.id, tr.name, tr.effect, tr.deferredNote, tr.reference)
  );

  const gdls = GDL_CATALOG.filter((g) => {
    const prov = mapCatalogStatusToDocProvenance(g.porosity.status);
    const verif = getGdlCatalogVerification(g.id);
    const topos: readonly ReactorTopology[] =
      g.architecture === 'submerged-aqueous' ? ['dual-chamber-hcell'] : ['air-cathode-mfc'];
    return (
      matchesFacets(criteria, prov, verif, topos) &&
      matchesText(q, g.id, g.name, g.architecture, g.reference, g.notes)
    );
  });

  const presets = CATHODE_ASSEMBLY_PRESETS.filter(
    (p) =>
      matchesFacets(criteria, 'assumed_illustrative', 'abstract_or_index_only', [p.topology]) &&
      matchesText(q, p.id, p.name, p.catalystFormulationId, p.gdlId, p.source, p.notes)
  );

  const membranes = MEMBRANE_MATERIALS.filter((m) => {
    const prov = mapCatalogStatusToDocProvenance(m.areaSpecificResistanceOhmM2.status);
    const verif = getMembraneCatalogVerification(m.id);
    return (
      matchesFacets(criteria, prov, verif) &&
      matchesText(q, m.id, m.name, m.namePl, m.reference)
    );
  });

  const microbes = MICROBE_CATALOG.filter((m) => {
    const prov = mapCatalogStatusToDocProvenance(m.activityMultiplier.status);
    const verif = getMicrobeCatalogVerification(m.id);
    return (
      matchesFacets(criteria, prov, verif) &&
      matchesText(q, m.id, m.scientificName, m.eetMechanism, m.reference)
    );
  });

  const corpusAll = Object.values(CORPUS_RANGES);
  const corpusRows = corpusAll.filter((cr) => {
    const prov: DocProvenanceClass =
      cr.source === 'mess-parameters-corpus' ? 'literature_range' : 'assumed_illustrative';
    const verif: DocVerificationClass =
      cr.source === 'mess-parameters-corpus'
        ? 'abstract_or_index_only'
        : 'not_checked_inaccessible';
    return matchesFacets(criteria, prov, verif) && matchesText(q, cr.key, cr.unit, cr.source);
  });

  const totalShown =
    anodes.length +
    cathodes.length +
    anodeTreatments.length +
    cathodeTreatments.length +
    gdls.length +
    presets.length +
    membranes.length +
    microbes.length +
    corpusRows.length;

  const totalAll =
    ANODE_MATERIALS.length +
    CATHODE_MATERIALS.length +
    ANODE_SURFACE_TREATMENTS.length +
    CATHODE_LAYER_TREATMENTS.length +
    GDL_CATALOG.length +
    CATHODE_ASSEMBLY_PRESETS.length +
    MEMBRANE_MATERIALS.length +
    MICROBE_CATALOG.length +
    corpusAll.length;

  return {
    anodes,
    cathodes,
    anodeTreatments,
    cathodeTreatments,
    gdls,
    presets,
    membranes,
    microbes,
    corpusRows,
    totalShown,
    totalAll,
  };
}

interface DocsCatalogSectionProps extends DocsCatalogFilterCriteria {
  readonly locale: Locale;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
}

function fmtOptFixed(val: number | null, digits: number, locale: Locale, scale = 1): string {
  if (val === null || !Number.isFinite(val)) return locale === 'pl' ? 'nieznane' : 'unknown';
  return formatFixedLocale(val * scale, digits, locale);
}

function fmtOptExp(val: number | null, digits: number, locale: Locale): string {
  if (val === null || !Number.isFinite(val)) return locale === 'pl' ? 'nieznane' : 'unknown';
  return formatExponentialLocale(val, digits, locale);
}

/**
 * Formats a catalog subsection heading with ONE clean count:
 * - Unfiltered (`shown === total`): keeps the localized tab label (e.g. `7.5 Separators (4)`).
 * - Filtered (`shown !== total`): replaces the trailing parenthetical with `(shown/total)`
 *   so headings never duplicate counts like `7.5 Separators (4) (4/4)`.
 */
export function formatCatalogSubheading(
  sectionNumber: string,
  tabLabel: string,
  shown: number,
  total: number
): string {
  if (shown === total) {
    return `${sectionNumber} ${tabLabel}`;
  }
  const baseLabel = tabLabel.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return `${sectionNumber} ${baseLabel} (${shown}/${total})`;
}

export function DocsCatalogSection({
  locale,
  searchQuery,
  provFilter,
  verifFilter,
  fidelityFilter,
  topologyFilter,
  activeAnchor,
  onNavigateAnchor,
}: DocsCatalogSectionProps) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';

  const {
    anodes,
    cathodes,
    anodeTreatments,
    cathodeTreatments,
    gdls,
    presets,
    membranes,
    microbes,
    corpusRows,
  } = filterDocsCatalogs({
    searchQuery,
    provFilter,
    verifFilter,
    fidelityFilter,
    topologyFilter,
  });

  const handleJump = (e: React.MouseEvent<HTMLAnchorElement>, anchorId: string) => {
    e.preventDefault();
    onNavigateAnchor(anchorId);
  };

  return (
    <div className="docs-catalogs-root" data-testid="docs-catalogs-section">
      <p className="docs-lead-note">{dt.catalogs.liveNotice}</p>

      <nav
        className="docs-subnav-pills"
        aria-label={isPl ? 'Szybkie skoki do katalogów' : 'Catalog quick jumps'}
      >
        <a href="#cat-group-anodes" onClick={(e) => handleJump(e, 'cat-group-anodes')}>
          {dt.catalogs.tabs.anodes}
        </a>
        <a href="#cat-group-cathodes" onClick={(e) => handleJump(e, 'cat-group-cathodes')}>
          {dt.catalogs.tabs.cathodes}
        </a>
        <a href="#cat-group-treatments" onClick={(e) => handleJump(e, 'cat-group-treatments')}>
          {dt.catalogs.tabs.treatments}
        </a>
        <a href="#cat-group-gdls" onClick={(e) => handleJump(e, 'cat-group-gdls')}>
          {dt.catalogs.tabs.gdls}
        </a>
        <a href="#cat-group-membranes" onClick={(e) => handleJump(e, 'cat-group-membranes')}>
          {dt.catalogs.tabs.membranes}
        </a>
        <a href="#cat-group-microbes" onClick={(e) => handleJump(e, 'cat-group-microbes')}>
          {dt.catalogs.tabs.microbes}
        </a>
        <a href="#cat-group-corpus" onClick={(e) => handleJump(e, 'cat-group-corpus')}>
          {dt.catalogs.tabs.corpus}
        </a>
        <a href="#cat-group-custom" onClick={(e) => handleJump(e, 'cat-group-custom')}>
          {dt.catalogs.tabs.customContract}
        </a>
      </nav>

      {/* 7.1 ANODE MATERIALS */}
      <div className="docs-subsection" id="cat-group-anodes">
        <div className="docs-subheading-row">
          <h3>
            {formatCatalogSubheading('7.1', dt.catalogs.tabs.anodes, anodes.length, ANODE_MATERIALS.length)}
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-anodes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <p className="docs-inline-alert docs-alert-info">
          {isPl ? (
            <>
              <strong>Status audytu (#56, #57 naprawione):</strong> wszystkie rekordy anod używają
              aktywnego niesymetrycznego równania Butlera–Volmera (<code>n_rds = 1</code>), a
              nieaktualne notatki o „symetrycznym BV w L1” zostały usunięte (#57). Poprawiono DOI{' '}
              <code>biochar</code> (Huggins 2014) oraz <code>pani-cnt-sponge</code> (Small 2023);{' '}
              <code>pedot-pss</code> pozostaje jawnie oznaczony jako niezweryfikowany w indeksie RSC.
              Powierzchnia <code>BET</code> jest wyłącznie informacyjna i nigdy nie zastępuje
              powierzchni rzutowanej ani dostępnej biologicznie.
            </>
          ) : (
            <>
              <strong>Audit status (#56, #57 resolved):</strong> all anode records actively evaluate
              asymmetric <code>n_rds = 1</code> Butler–Volmer in L1 and L2 (stale &ldquo;symmetric
              L1 BV&rdquo; notes removed in #57). <code>biochar</code> (Huggins 2014) and{' '}
              <code>pani-cnt-sponge</code> (Small 2023) DOIs are verified; <code>pedot-pss</code>{' '}
              remains explicitly flagged unverified in primary RSC indexing. <code>BET</code> is
              informational only and is never substituted for projected or bio-accessible area.
            </>
          )}
        </p>

        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? `Wszystkie ${ANODE_MATERIALS.length} materiałów anodowych z ANODE_MATERIALS (src/data/catalogs/materials.ts, w tym carbon-foam) oraz domyślne parametry porowate L2 i klasyfikacja ściśliwości.`
                : `All ${ANODE_MATERIALS.length} built-in anode materials from ANODE_MATERIALS (src/data/catalogs/materials.ts, incl. carbon-foam) with L2 porous defaults and compressibility class.`}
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
                const verif = getAnodeCatalogVerification(a.id);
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
            {formatCatalogSubheading(
              '7.2',
              dt.catalogs.tabs.cathodes,
              cathodes.length,
              CATHODE_MATERIALS.length
            )}
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-cathodes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <p className="docs-inline-alert docs-alert-info">
          {isPl ? (
            <>
              <strong>Wspólny rejestr elektrod i gołe katody ({SHARED_ELECTRODE_MATERIALS.length} materiałów w{' '}
              <code>SHARED_ELECTRODE_MATERIALS</code>):</strong> materiały takie jak filc węglowy,
              papier węglowy, płyta/szczotka grafitowa, pianka węglowa, biowęgiel czy pianka
              niklowa mogą pracować jako anody lub gołe katody bez katalizatora (
              <code>isBareElectrode = true</code>, <code>loading = null</code>,{' '}
              <code>ECSA = unknown</code>, poglądowa powolna kinetyka ORR — parametry anody nigdy
              nie są kopiowane na katodę). <code>bare-carbon-felt</code> w H-Cell pracuje
              bezpośrednio jako katoda zanurzona (Asensio i in. 2017), natomiast w katodzie
              powietrznej wymaga hydrofobowego podkładu PTFE/GDL (Carvalho i in. 2023);{' '}
              <code>bare-graphite-plate</code>, <code>bare-graphite-brush</code>,{' '}
              <code>bare-carbon-foam</code> i <code>copper-cathode</code> są ograniczone do H-Cell.
            </>
          ) : (
            <>
              <strong>Shared electrode registry &amp; bare cathodes ({SHARED_ELECTRODE_MATERIALS.length} canonical materials in{' '}
              <code>SHARED_ELECTRODE_MATERIALS</code>):</strong> substrates such as carbon felt,
              carbon paper, graphite plate/brush, carbon foam, biochar, and nickel foam can serve as
              anodes or bare uncatalyzed cathodes (<code>isBareElectrode = true</code>,{' '}
              <code>loading = null</code>, <code>ECSA = unknown</code>, illustrative sluggish ORR
              kinetics — anode kinetics are never copied onto cathodes). <code>bare-carbon-felt</code>{' '}
              runs directly submerged in aerated H-Cell (Asensio et al. 2017) but requires PTFE/GDL
              hydrophobic backing in Air-Cathode mode (Carvalho et al. 2023);{' '}
              <code>bare-graphite-plate</code>, <code>bare-graphite-brush</code>,{' '}
              <code>bare-carbon-foam</code>, and <code>copper-cathode</code> are H-Cell only.
            </>
          )}
        </p>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? `Wszystkie ${CATHODE_MATERIALS.length} materiałów i formulacji katodowych z CATHODE_MATERIALS (w tym 7 gołych elektrod bez katalizatora; nachylenie Tafela b_c wyliczone z α_c w 25 °C dla n_rds = 1).`
                : `All ${CATHODE_MATERIALS.length} cathode materials & catalyst formulations from CATHODE_MATERIALS (incl. 7 bare uncatalyzed cathodes; Tafel slope b_c derived from α_c at 25 °C for n_rds = 1).`}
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
                      <div className="docs-cell-sub">
                        {c.formulationName}
                        {c.isBareElectrode
                          ? isPl
                            ? ' · goła elektroda (bez katalizatora)'
                            : ' · bare (uncatalyzed)'
                          : ''}
                        {c.supportedTopologies &&
                        c.supportedTopologies.length === 1 &&
                        c.supportedTopologies[0] === 'dual-chamber-hcell'
                          ? isPl
                            ? ' · tylko H-Cell'
                            : ' · H-Cell only'
                          : ''}
                      </div>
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
                          status={getCathodeCatalogVerification(c.id)}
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
          <h3>
            {formatCatalogSubheading(
              '7.3',
              dt.catalogs.tabs.treatments,
              anodeTreatments.length + cathodeTreatments.length,
              ANODE_SURFACE_TREATMENTS.length + CATHODE_LAYER_TREATMENTS.length
            )}
          </h3>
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

        <p className="docs-inline-alert docs-alert-info">{dt.catalogs.unwiredTreatmentsNote}</p>
        <div className="docs-table-wrap" tabIndex={0}>
          <table className="docs-table">
            <caption>
              {isPl
                ? 'Niepodłączone rekordy CATHODE_LAYER_TREATMENTS (wyłącznie metadane informacyjne, zero wpływu na solver).'
                : 'Unwired CATHODE_LAYER_TREATMENTS records (informational metadata only, zero solver effect).'}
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
                      <VerificationBadge status="source_verified" locale={locale} />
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
          <h3>
            {formatCatalogSubheading(
              '7.4',
              dt.catalogs.tabs.gdls,
              gdls.length + presets.length,
              GDL_CATALOG.length + CATHODE_ASSEMBLY_PRESETS.length
            )}
          </h3>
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
                <th scope="col">ε / τ / s_w</th>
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
                          status={getGdlCatalogVerification(g.id)}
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
                ? `Presety zespołów katodowych CATHODE_ASSEMBLY_PRESETS (${CATHODE_ASSEMBLY_PRESETS.length}, w tym hcell-bare-carbon-felt-submerged).`
                : `Cathode assembly presets CATHODE_ASSEMBLY_PRESETS (${CATHODE_ASSEMBLY_PRESETS.length}, incl. hcell-bare-carbon-felt-submerged).`}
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
          <h3>
            {formatCatalogSubheading(
              '7.5',
              dt.catalogs.tabs.membranes,
              membranes.length,
              MEMBRANE_MATERIALS.length
            )}
          </h3>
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
                ? `Separatory z MEMBRANE_MATERIALS (${MEMBRANE_MATERIALS.length}) rozwiązywane przez pojedynczy resolver resolveMembraneSeparator (gęste IEM vs porowate przewodnictwo elektrolitu MacMullina w ceramice).`
                : `Separators from MEMBRANE_MATERIALS (${MEMBRANE_MATERIALS.length}) routed through single resolver resolveMembraneSeparator (dense IEM vs porous electrolyte-filled ceramic MacMullin law).`}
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
                    <td>{fmtOptExp(m.oxygenPermeabilityMPerS.value, 2, locale)}</td>
                    <td>
                      {refVal > 0 ? formatLengthM(refVal, locale) : '0'} ({th.state})
                      {th.scaling?.adjustableRangeM && (
                        <div className="docs-cell-sub">
                          [{formatLengthM(th.scaling.adjustableRangeM[0], locale)} –{' '}
                          {formatLengthM(th.scaling.adjustableRangeM[1], locale)}]
                        </div>
                      )}
                      {m.porousTransport?.ionicConductionMode === 'pore_electrolyte' && (
                        <div className="docs-cell-sub">
                          {isPl
                            ? `Przewodnictwo w porach: ε = ${fmtOptFixed(m.porousTransport.openPorosity.value, 2, locale)}, τ = ${fmtOptFixed(m.porousTransport.tortuosity.value, 2, locale)}, σ_ref = ${fmtOptFixed(m.porousTransport.referenceElectrolyteConductivitySPerM.value, 1, locale)} S/m (R = L·τ/(ε·σ_eff(T)·A))`
                            : `Pore conduction: ε = ${fmtOptFixed(m.porousTransport.openPorosity.value, 2, locale)}, τ = ${fmtOptFixed(m.porousTransport.tortuosity.value, 2, locale)}, σ_ref = ${fmtOptFixed(m.porousTransport.referenceElectrolyteConductivitySPerM.value, 1, locale)} S/m (R = L·τ/(ε·σ_eff(T)·A))`}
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
                          status={getMembraneCatalogVerification(m.id)}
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
            {formatCatalogSubheading(
              '7.6',
              dt.catalogs.tabs.microbes,
              microbes.length,
              MICROBE_CATALOG.length
            )}
          </h3>
          <AnchorPermalinkButton
            anchorId="cat-group-microbes"
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
        <p className="docs-inline-alert docs-alert-info">
          {isPl
            ? 'Dla wszystkich 16 profili szczepowo-specyficzne stałe Monoda (μ_max, K_S) pozostają jawnie oznaczone jako nieznane (unknown ≠ 0). Pole microbe.ceBonus zostało oznaczone jako przestarzałe (contextOnly) i usunięte z manifestów pochodzenia (#57). Wpis shewanella_oneidensis_mr4 został skorygowany do Shewanella sp. MR-4 z cytowaniem Dollhopf i in. 2000 (#56).'
            : 'For all 16 profiles, strain-specific Monod kinetics (μ_max, K_S) stay explicitly unknown (unknown ≠ 0). Legacy microbe.ceBonus is deprecated (contextOnly) and excluded from provenance manifests (#57). shewanella_oneidensis_mr4 has been corrected to Shewanella sp. MR-4 citing Dollhopf et al. 2000 (#56).'}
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
                          status={getMicrobeCatalogVerification(m.id)}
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
            {formatCatalogSubheading(
              '7.7',
              dt.catalogs.tabs.corpus,
              corpusRows.length,
              Object.values(CORPUS_RANGES).length
            )}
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
                ? 'Kwarantanna danych charakteryzacyjnych i kanoniczne bazy fizyczne (#50): powierzchnia BET, skład prekursorów, temperatura pirolizy i kąt zwilżania są wyłącznie informacyjne; walidator odrzuca niezgodne bazy fizyczne (np. BET_N2/ECSA dla i_0,a lub bulk_solid dla σ_eff).'
                : 'Characterization quarantine & canonical physical bases (#50): BET area, precursor recipe, pyrolysis temperature, and contact angle are strictly informational; the resolver rejects incompatible bases (e.g. BET_N2/ECSA on i_0,a or bulk_solid on σ_eff).'}
            </li>
            <li>
              {isPl
                ? 'Niezmienne rewizje i historia: edycja lub archiwizacja własnego materiału w bibliotece tworzy nową rewizję i nigdy nie przepisuje historycznych przebiegów (SavedRuns ani manifestów). Widoczne nazwy używają dokładnej nazwy wpisanej przez użytkownika (formatCustomMaterialDisplayName, bez przyrostka rev-...), przy zachowaniu niezmiennych profileId, revisionId i contentHash w zapisach i eksportach.'
                : 'Immutable revisions, history & exact display names: editing or archiving a local material creates a new revision and never rewrites historical SavedRuns or exported manifests. Visible labels show the exact user-entered name (formatCustomMaterialDisplayName, without rev-... suffixes) while preserving immutable profileId, revisionId, and contentHash in storage, manifests, and exports.'}
            </li>
            <li>
              {isPl
                ? 'Bezpieczeństwo zapisu i odzyskiwanie danych (src/data/catalogs/customPersistence.ts): zapisy do localStorage zwracają jawną unię CustomLibraryPersistResult (normalizeCustomPersistOutcome sprawdza wyłącznie ok === true, nigdy prawdziwość obiektu), klasyfikują błędy denied / quota / serialization / unknown osobno dla bibliotek anod, katod i membran, utrzymują ostrzeżenie sesyjne aż do zweryfikowanego zapisu oraz oferują bezduplikatowe ponowienie zapisu i eksport ratunkowy JSON.'
                : 'Persistence safety & multi-library recovery (src/data/catalogs/customPersistence.ts): localStorage writes return an explicit discriminated CustomLibraryPersistResult (normalizeCustomPersistOutcome strictly checks ok === true, never object truthiness), classify denied / quota / serialization / unknown failures independently across anode, cathode, and membrane libraries, keep session-only warnings active until verified save, and provide idempotent retry plus validated JSON recovery export.'}
            </li>
            <li>
              {isPl ? (
                <>
                  Kontrakt walidacji CSV/JSON, zachowania flagi archiwizacji i spójności grubości
                  bazowej został utwardzony w{' '}
                  <a
                    href={`${GITHUB_REPO_ISSUES_URL}/50`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    #50
                  </a>{' '}
                  (szczegóły schematu:{' '}
                  <a
                    href="#param-custom-anode-revision"
                    onClick={(e) => handleJump(e, 'param-custom-anode-revision')}
                  >
                    #param-custom-anode-revision
                  </a>
                  ).
                </>
              ) : (
                <>
                  CSV/JSON validation, archival persistence, duplicate revision rejection, and
                  fallback-thickness contract hardened in{' '}
                  <a
                    href={`${GITHUB_REPO_ISSUES_URL}/50`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    #50
                  </a>{' '}
                  (schema details:{' '}
                  <a
                    href="#param-custom-anode-revision"
                    onClick={(e) => handleJump(e, 'param-custom-anode-revision')}
                  >
                    #param-custom-anode-revision
                  </a>
                  ).
                </>
              )}
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
