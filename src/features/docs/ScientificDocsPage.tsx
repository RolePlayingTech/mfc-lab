import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PUBLISHED_LITERATURE_BENCHMARKS } from '../../data/benchmarks/publishedBenchmarks.ts';
import { CUSTOM_MATERIAL_SCHEMA_VERSION } from '../../data/catalogs/customMaterials.ts';
import { CATALOG_SCHEMA_VERSION } from '../../data/catalogs/provenance.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
  EXPLORE_SCENARIOS,
} from '../../data/presets.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale } from '../../i18n/types.ts';
import type { StudioTheme } from '../../scene/types.ts';
import { INOCULUM_STARTUP_PROFILES } from '../../simulation/engine.ts';
import { PROTOCOL_MANIFEST_SCHEMA_VERSION } from '../../simulation/protocolManifest.ts';
import {
  CURRENT_MODEL_VERSION,
  CURRENT_SOLVER_VERSION,
} from '../../simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ModelFidelity,
  type ReactorTopology,
} from '../../simulation/types.ts';
import {
  DOC_BIBLIOGRAPHY,
  DOC_BIBLIOGRAPHY_BY_ID,
  UPSTREAM_CATALOG_RECORDS,
} from './bibliography.ts';
import { AnchorPermalinkButton, ProvenanceBadge, VerificationBadge } from './DocsBadges.tsx';
import {
  DocsCatalogSection,
  filterDocsCatalogs,
  type DocsCatalogFilterCriteria,
} from './DocsCatalogSection.tsx';
import { DOCS_I18N } from './docsI18n.ts';
import {
  DocsBenchmarkComparisonTable,
  DocsWorkedExamplesSection,
} from './DocsWorkedExamplesSection.tsx';
import { DocsMethodologySection } from './DocsMethodologySection.tsx';
import type {
  DocProvenanceClass,
  DocQuantityEntry,
  DocSectionId,
  DocVerificationClass,
} from './docTypes.ts';
import { DOC_EQUATIONS } from './equationsData.ts';
import { ALL_DOC_QUANTITY_ENTRIES } from './inventoryData.ts';
import { MathFormulaBlock, MathInline } from './MathFormula.tsx';
import { METHODOLOGY_LEVEL_GUIDES } from './methodologyData.ts';
import {
  DOC_COVERAGE_MANIFEST,
  DOC_DEFECTS,
  DOC_EXCLUDED_UI_ITEMS,
  DOC_GLOSSARY,
  DOC_VALIDATION_PROTOCOLS,
  GITHUB_REPO_ISSUES_URL,
} from './validationAndGlossaryData.ts';
import {
  getLiveDocsWorkedBundle,
  peekCachedDocsWorkedBundle,
  type LiveDocsWorkedBundle,
} from './workedExamples.ts';
import './docs.css';

export const APP_PACKAGE_VERSION = '0.1.0';

const SECTION_ORDER: readonly DocSectionId[] = [
  'sec-methodology',
  'sec-overview',
  'sec-modes-topologies',
  'sec-constants-thermo',
  'sec-parameters-controls',
  'sec-equations-numerical',
  'sec-outputs-states',
  'sec-catalogs',
  'sec-visuals-exports',
  'sec-validation-defects',
  'sec-glossary-bibliography',
] as const;

const PROVENANCE_CLASSES: readonly DocProvenanceClass[] = [
  'measured',
  'literature_range',
  'fitted',
  'calculated',
  'assumed_illustrative',
  'unknown',
] as const;

const VERIFICATION_CLASSES: readonly DocVerificationClass[] = [
  'source_verified',
  'abstract_or_index_only',
  'not_checked_inaccessible',
  'conflicting_evidence',
  'known_implementation_defect',
] as const;

const WORKED_EXAMPLE_META: ReadonlyArray<{
  readonly id: string;
  readonly fidelity: ModelFidelity;
  readonly topology: ReactorTopology;
  readonly searchText: string;
}> = [
  {
    id: 'worked-air-l1',
    fidelity: 'L1',
    topology: 'air-cathode-mfc',
    searchText: 'worked-air-l1 air-cathode graphite-brush heat-450 pt-c ptfe-4dl geobacter acetate l1',
  },
  {
    id: 'worked-air-l2',
    fidelity: 'L2',
    topology: 'air-cathode-mfc',
    searchText: 'worked-air-l2 air-cathode porous anode fvm carbon-felt 6.4 mm delta phi_s phi_l l2',
  },
  {
    id: 'worked-hcell-l1',
    fidelity: 'L1',
    topology: 'dual-chamber-hcell',
    searchText: 'worked-hcell-l1 dual-chamber h-cell nafion-117 carbon-cloth wastewater l1',
  },
  {
    id: 'worked-l0-matched',
    fidelity: 'L0',
    topology: 'air-cathode-mfc',
    searchText: 'worked-l0-matched l0 analytic benchmark matched load 2310.4 mw/m2',
  },
];

/**
 * Safely decodes URL hash fragments without throwing `URIError` on malformed percent-encoding
 * (e.g. `/docs/#%E0%A4%A`).
 */
export function safeDecodeAnchor(rawHash: string): string | null {
  const trimmed = rawHash.replace(/^#/, '').trim();
  if (!trimmed) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

export interface ScientificDocsPageProps {
  readonly locale: Locale;
  readonly onChangeLocale: (next: Locale) => void;
  readonly studioTheme: StudioTheme;
  readonly onChangeTheme: (next: StudioTheme) => void;
  readonly onBackToLab: () => void;
  readonly buildSha: string;
  readonly buildTime: string;
  /** Optional precomputed bundle (primarily for deterministic unit/SSR testing; browser leaves undefined for async post-paint load) */
  readonly initialWorkedBundle?: LiveDocsWorkedBundle;
}

function entryMatchesFilters(
  entry: DocQuantityEntry,
  query: string,
  prov: DocProvenanceClass | 'all',
  verif: DocVerificationClass | 'all',
  fidelity: ModelFidelity | 'all',
  topology: ReactorTopology | 'all'
): boolean {
  if (prov !== 'all' && entry.provenance !== prov) return false;
  if (verif !== 'all' && entry.verification !== verif) return false;
  if (fidelity !== 'all' && !entry.applicability.fidelities.includes(fidelity)) return false;
  if (topology !== 'all' && !entry.applicability.topologies.includes(topology)) return false;
  if (!query) return true;
  const hay = [
    entry.id,
    entry.inventoryKey,
    entry.symbol,
    entry.name.en,
    entry.name.pl,
    entry.meaning.en,
    entry.meaning.pl,
    entry.nominalOrFormula.en,
    entry.nominalOrFormula.pl,
    entry.sourceLocator.file,
    entry.sourceLocator.symbol,
    ...entry.dependencies,
    ...entry.citationIds,
    ...(entry.relatedDefectIssues?.map((n) => `#${n}`) ?? []),
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

/**
 * Unified pure search & facet filter across ALL indexed documentation domains:
 * quantities, governing equations, typed catalogs, worked examples, benchmarks,
 * defects, glossary, and bibliography. Single source of truth for rendering,
 * result counters, and empty-state detection.
 */
export function filterDocsIndex(criteria: DocsCatalogFilterCriteria) {
  const query = criteria.searchQuery.trim().toLowerCase();
  const { provFilter, verifFilter, fidelityFilter, topologyFilter } = criteria;

  const filteredEntries = ALL_DOC_QUANTITY_ENTRIES.filter((e) =>
    entryMatchesFilters(e, query, provFilter, verifFilter, fidelityFilter, topologyFilter)
  );

  const filteredEquations = DOC_EQUATIONS.filter((eq) => {
    if (provFilter !== 'all' && eq.provenance !== provFilter) return false;
    if (verifFilter !== 'all' && eq.verification !== verifFilter) return false;
    if (fidelityFilter !== 'all' && !eq.fidelities.includes(fidelityFilter)) return false;
    if (topologyFilter !== 'all' && !eq.topologies.includes(topologyFilter)) return false;
    if (!query) return true;
    return [
      eq.id,
      eq.code,
      eq.title.en,
      eq.title.pl,
      ...eq.formulaLines,
      eq.derivationAndRationale.en,
      eq.derivationAndRationale.pl,
      eq.sourceLocator.file,
      eq.sourceLocator.symbol,
      ...eq.citationIds,
      ...(eq.relatedDefectIssues?.map((n) => `#${n}`) ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const catalogResult = filterDocsCatalogs(criteria);

  const filteredWorkedIds = new Set(
    WORKED_EXAMPLE_META.filter((w) => {
      if (provFilter !== 'all' && provFilter !== 'calculated') return false;
      if (verifFilter !== 'all' && verifFilter !== 'source_verified') return false;
      if (fidelityFilter !== 'all' && w.fidelity !== fidelityFilter) return false;
      if (topologyFilter !== 'all' && w.topology !== topologyFilter) return false;
      if (!query) return true;
      return w.searchText.includes(query);
    }).map((w) => w.id)
  );

  const filteredBenchmarkIds = new Set(
    PUBLISHED_LITERATURE_BENCHMARKS.filter((bm) => {
      const bmVerif: DocVerificationClass =
        bm.id === 'ahn2013_anode_thickness' ? 'abstract_or_index_only' : 'source_verified';
      if (provFilter !== 'all' && provFilter !== 'measured') return false;
      if (verifFilter !== 'all' && verifFilter !== bmVerif) return false;
      if (fidelityFilter !== 'all' && bm.recommendedFidelity !== fidelityFilter) return false;
      if (topologyFilter !== 'all' && topologyFilter !== 'air-cathode-mfc') return false;
      if (!query) return true;
      return [
        bm.id,
        bm.titleEn,
        bm.titlePl,
        bm.shortCitation,
        bm.fullCitation,
        bm.doi,
        bm.reactorSummaryEn,
        bm.reactorSummaryPl,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query);
    }).map((bm) => bm.id)
  );

  const hasNonVerifFacet =
    provFilter !== 'all' || fidelityFilter !== 'all' || topologyFilter !== 'all';
  const hasAnyFacet = hasNonVerifFacet || verifFilter !== 'all';

  const filteredDefects = DOC_DEFECTS.filter((def) => {
    if (hasNonVerifFacet) return false;
    if (verifFilter !== 'all') {
      const matchesDefectVerif =
        (def.resolutionState === 'open' && verifFilter === 'known_implementation_defect') ||
        (def.resolutionState === 'resolved' && verifFilter === 'source_verified');
      if (!matchesDefectVerif) return false;
    }
    if (!query) return true;
    return [
      `#${def.issueNumber}`,
      `issue ${def.issueNumber}`,
      def.resolutionState,
      def.category,
      def.title.en,
      def.title.pl,
      def.statusNote.en,
      def.statusNote.pl,
      ...def.fileLocators,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const filteredGlossary = DOC_GLOSSARY.filter((term) => {
    if (hasAnyFacet) return false;
    if (!query) return true;
    return [
      term.id,
      term.symbol ?? '',
      term.term.en,
      term.term.pl,
      term.definition.en,
      term.definition.pl,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const filteredBibliography = DOC_BIBLIOGRAPHY.filter((cit) => {
    if (hasNonVerifFacet) return false;
    if (verifFilter !== 'all' && cit.verification !== verifFilter) return false;
    if (!query) return true;
    return [
      cit.id,
      cit.shortLabel,
      cit.authors,
      String(cit.year),
      cit.title,
      cit.venue,
      cit.doi ?? '',
      cit.locator.en,
      cit.locator.pl,
      cit.verificationNote.en,
      cit.verificationNote.pl,
      ...cit.appliesTo,
    ]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const otherShown =
    filteredWorkedIds.size +
    filteredBenchmarkIds.size +
    filteredDefects.length +
    filteredGlossary.length +
    filteredBibliography.length;
  const otherTotal =
    WORKED_EXAMPLE_META.length +
    PUBLISHED_LITERATURE_BENCHMARKS.length +
    DOC_DEFECTS.length +
    DOC_GLOSSARY.length +
    DOC_BIBLIOGRAPHY.length;

  const totalShown =
    filteredEntries.length + filteredEquations.length + catalogResult.totalShown + otherShown;
  const totalAll =
    ALL_DOC_QUANTITY_ENTRIES.length + DOC_EQUATIONS.length + catalogResult.totalAll + otherTotal;

  return {
    filteredEntries,
    filteredEquations,
    catalogResult,
    catalogShown: catalogResult.totalShown,
    catalogTotal: catalogResult.totalAll,
    filteredWorkedIds,
    filteredBenchmarkIds,
    filteredDefects,
    filteredGlossary,
    filteredBibliography,
    otherShown,
    otherTotal,
    totalShown,
    totalAll,
  };
}

function QuantityCard({
  entry,
  locale,
  activeAnchor,
  onNavigateAnchor,
}: {
  readonly entry: DocQuantityEntry;
  readonly locale: Locale;
  readonly activeAnchor: string | null;
  readonly onNavigateAnchor: (id: string) => void;
}) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';
  const loc = (b: { readonly en: string; readonly pl: string }) => (isPl ? b.pl : b.en);

  return (
    <article
      id={entry.id}
      className={`docs-card docs-quantity-card${activeAnchor === entry.id ? ' docs-anchor-target' : ''}`}
      data-testid={`docs-entry-${entry.id}`}
    >
      <div className="docs-card-header">
        <div>
          <div className="docs-entry-kicker">
            <span className="docs-cat-tag">{dt.categoryLabels[entry.category]}</span>
            <span className="docs-symbol-chip docs-math-chip">
              <MathInline text={entry.symbol} locale={locale} />
            </span>
            {entry.displayOnlyOrUnwired && (
              <span className="docs-badge docs-badge-unwired">
                {dt.entryFields.displayOnlyBadge}
              </span>
            )}
          </div>
          <h4>{loc(entry.name)}</h4>
          <p className="docs-card-summary">{loc(entry.meaning)}</p>
        </div>
        <div className="docs-badge-row">
          <ProvenanceBadge status={entry.provenance} locale={locale} />
          <VerificationBadge status={entry.verification} locale={locale} />
          <AnchorPermalinkButton
            anchorId={entry.id}
            locale={locale}
            onNavigateAnchor={onNavigateAnchor}
          />
        </div>
      </div>

      <dl className="docs-kv-grid">
        <div>
          <dt>{dt.entryFields.canonicalUnit}</dt>
          <dd>
            <code>{entry.canonicalUnit}</code>
          </dd>
        </div>
        <div>
          <dt>{dt.entryFields.displayUnits}</dt>
          <dd>{entry.displayUnits}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.physicalBasis}</dt>
          <dd>{loc(entry.physicalBasis)}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.nominalOrFormula}</dt>
          <dd>{loc(entry.nominalOrFormula)}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.rangeOrDomain}</dt>
          <dd>{loc(entry.rangeOrDomain)}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.effectiveVsNominal}</dt>
          <dd>{loc(entry.effectiveVsNominal)}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.applicability}</dt>
          <dd>
            {entry.applicability.fidelities.join(' / ')} ·{' '}
            {entry.applicability.topologies.join(' / ')} · {entry.applicability.modes.join(', ')}
          </dd>
        </div>
        <div>
          <dt>{dt.entryFields.uncertainty}</dt>
          <dd>{loc(entry.uncertaintyOrSensitivity)}</dd>
        </div>
        {entry.dependencies.length > 0 && (
          <div>
            <dt>{dt.entryFields.dependencies}</dt>
            <dd className="docs-inline-links" data-testid={`docs-deps-${entry.id}`}>
              {entry.dependencies.map((depId) => (
                <a
                  key={depId}
                  href={`#${depId}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAnchor(depId);
                  }}
                >
                  <code>#{depId}</code>
                </a>
              ))}
            </dd>
          </div>
        )}
        <div>
          <dt>{dt.entryFields.limitations}</dt>
          <dd>{loc(entry.limitations)}</dd>
        </div>
        <div>
          <dt>{dt.entryFields.sourceCode}</dt>
          <dd>
            <code>
              {entry.sourceLocator.file} :: {entry.sourceLocator.symbol}
            </code>
          </dd>
        </div>
        {entry.citationIds.length > 0 && (
          <div>
            <dt>{dt.entryFields.citations}</dt>
            <dd className="docs-inline-links">
              {entry.citationIds.map((cid) => {
                const cit = DOC_BIBLIOGRAPHY_BY_ID.get(cid);
                return (
                  <a
                    key={cid}
                    href={`#bib-${cid}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateAnchor(`bib-${cid}`);
                    }}
                  >
                    {cit?.shortLabel ?? cid}
                  </a>
                );
              })}
            </dd>
          </div>
        )}
        {entry.relatedDefectIssues && entry.relatedDefectIssues.length > 0 && (
          <div>
            <dt>{dt.entryFields.openDefects}</dt>
            <dd className="docs-inline-links">
              {entry.relatedDefectIssues.map((num) => (
                <a
                  key={num}
                  href={`#defect-${num}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigateAnchor(`defect-${num}`);
                  }}
                  className="docs-issue-chip"
                >
                  #{num}
                </a>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </article>
  );
}

export function ScientificDocsPage({
  locale,
  onChangeLocale,
  studioTheme,
  onChangeTheme,
  onBackToLab,
  buildSha,
  buildTime,
  initialWorkedBundle,
}: ScientificDocsPageProps) {
  const dt = DOCS_I18N[locale];
  const isPl = locale === 'pl';
  const loc = (b: { readonly en: string; readonly pl: string }) => (isPl ? b.pl : b.en);

  const [searchInput, setSearchInput] = useState('');
  const [provFilter, setProvFilter] = useState<DocProvenanceClass | 'all'>('all');
  const [verifFilter, setVerifFilter] = useState<DocVerificationClass | 'all'>('all');
  const [fidelityFilter, setFidelityFilter] = useState<ModelFidelity | 'all'>('all');
  const [topologyFilter, setTopologyFilter] = useState<ReactorTopology | 'all'>('all');
  const [tocOpen, setTocOpen] = useState(false);
  const [filterClearedAnchor, setFilterClearedAnchor] = useState<string | null>(null);
  const [activeAnchor, setActiveAnchor] = useState<string | null>(() =>
    typeof window !== 'undefined' ? safeDecodeAnchor(window.location.hash) : null
  );
  const pendingAnchorScrollRef = useRef<{ id: string; immediate: boolean } | null>(null);

  // Offload synchronous L2 FVM worked examples & 3 benchmark suites off initial first paint
  const [workedBundle, setWorkedBundle] = useState<LiveDocsWorkedBundle | null>(
    () => initialWorkedBundle ?? peekCachedDocsWorkedBundle()
  );

  useEffect(() => {
    if (workedBundle !== null) return;
    if (typeof window === 'undefined') return;
    let cancelled = false;
    let timerId: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        const computed = getLiveDocsWorkedBundle();
        if (!cancelled) {
          setWorkedBundle(computed);
        }
      }, 0);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [workedBundle]);

  const hasActiveFilters =
    searchInput.trim().length > 0 ||
    provFilter !== 'all' ||
    verifFilter !== 'all' ||
    fidelityFilter !== 'all' ||
    topologyFilter !== 'all';

  const resetFilters = useCallback(() => {
    setSearchInput('');
    setProvFilter('all');
    setVerifFilter('all');
    setFidelityFilter('all');
    setTopologyFilter('all');
  }, []);

  const performDomScroll = useCallback((anchorId: string, immediate: boolean): boolean => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    const target = document.getElementById(anchorId);
    if (!target) return false;
    const reducedMotion =
      immediate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    return true;
  }, []);

  const scrollToAnchor = useCallback(
    (anchorId: string, immediate = false) => {
      setActiveAnchor(anchorId);
      setTocOpen(false);
      if (typeof window === 'undefined') return;

      // Update URL hash cleanly on canonical /docs/ path
      const url = new URL(window.location.href);
      url.searchParams.delete('mode');
      url.hash = encodeURIComponent(anchorId);
      const nextRel = `/docs/${url.search}${url.hash}`;
      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextRel) {
        window.history.replaceState(window.history.state, '', nextRel);
      }

      if (performDomScroll(anchorId, immediate)) {
        pendingAnchorScrollRef.current = null;
        return;
      }

      // If an internal anchor is currently hidden by active filters, auto-clear filters
      // and scroll immediately after React commits the unfiltered view.
      if (hasActiveFilters) {
        pendingAnchorScrollRef.current = { id: anchorId, immediate };
        setFilterClearedAnchor(anchorId);
        resetFilters();
      } else {
        // Target may belong to the deferred worked-examples/benchmarks bundle still computing
        pendingAnchorScrollRef.current = { id: anchorId, immediate };
      }
    },
    [hasActiveFilters, performDomScroll, resetFilters]
  );

  // Fulfill deferred scroll once filters clear OR workedBundle finishes loading
  useEffect(() => {
    const pending = pendingAnchorScrollRef.current;
    if (!pending) return;
    const raf = window.requestAnimationFrame(() => {
      if (performDomScroll(pending.id, pending.immediate)) {
        pendingAnchorScrollRef.current = null;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [hasActiveFilters, workedBundle, performDomScroll]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromHash = (immediate: boolean) => {
      const decoded = safeDecodeAnchor(window.location.hash);
      if (!decoded) return;
      scrollToAnchor(decoded, immediate);
    };
    syncFromHash(true);
    const onHashChange = () => syncFromHash(false);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [scrollToAnchor]);

  const filterCriteria: DocsCatalogFilterCriteria = useMemo(
    () => ({
      searchQuery: searchInput,
      provFilter,
      verifFilter,
      fidelityFilter,
      topologyFilter,
    }),
    [searchInput, provFilter, verifFilter, fidelityFilter, topologyFilter]
  );

  const indexResult = useMemo(() => filterDocsIndex(filterCriteria), [filterCriteria]);

  const entriesBySection = useMemo(() => {
    const map = new Map<DocSectionId, DocQuantityEntry[]>();
    for (const s of SECTION_ORDER) map.set(s, []);
    for (const e of indexResult.filteredEntries) {
      map.get(e.sectionId)?.push(e);
    }
    return map;
  }, [indexResult.filteredEntries]);

  const unverifiedOrConflictingBib = useMemo(
    () =>
      DOC_BIBLIOGRAPHY.filter(
        (b) =>
          b.verification === 'conflicting_evidence' ||
          b.verification === 'not_checked_inaccessible'
      ),
    []
  );

  const matchSummaryText = dt.matchCountDetailed
    .replace('{shown}', String(indexResult.totalShown))
    .replace('{total}', String(indexResult.totalAll))
    .replace('{quantities}', String(indexResult.filteredEntries.length))
    .replace('{equations}', String(indexResult.filteredEquations.length))
    .replace('{catalogs}', String(indexResult.catalogShown))
    .replace('{other}', String(indexResult.otherShown));

  return (
    <div
      className={`docs-page-shell theme-${studioTheme}`}
      data-testid="scientific-docs-page"
      data-locale={locale}
    >
      <a className="docs-skip-link" href="#docs-main-content">
        {dt.skipToContent}
      </a>

      {/* Sticky Top Documentation Header */}
      <header className="docs-topbar" data-testid="docs-topbar">
        <div className="docs-topbar-left">
          <button
            type="button"
            className="docs-back-btn"
            data-testid="docs-back-to-lab"
            aria-label={dt.backToLabAria}
            onClick={onBackToLab}
          >
            {dt.backToLab}
          </button>
          <div className="docs-brand-title">
            <strong>MFC Lab</strong>
            <span>{dt.pageTitle}</span>
          </div>
        </div>

        <div className="docs-topbar-actions">
          <button
            type="button"
            className="docs-toc-toggle"
            data-testid="docs-mobile-toc-toggle"
            aria-expanded={tocOpen}
            aria-controls="docs-toc-nav"
            onClick={() => setTocOpen((v) => !v)}
          >
            {tocOpen ? dt.tocMobileToggleClose : dt.tocMobileToggleOpen}
          </button>

          <div
            className="segmented docs-theme-seg"
            role="group"
            aria-label={isPl ? 'Motyw strony' : 'Color theme'}
          >
            <button
              type="button"
              className={studioTheme === 'light' ? 'active' : ''}
              aria-pressed={studioTheme === 'light'}
              aria-label={isPl ? 'Jasne studio' : 'Light Studio'}
              onClick={() => onChangeTheme('light')}
            >
              ☀
            </button>
            <button
              type="button"
              className={studioTheme === 'dark' ? 'active' : ''}
              aria-pressed={studioTheme === 'dark'}
              aria-label={isPl ? 'Ciemny grafit' : 'Dark Graphite'}
              onClick={() => onChangeTheme('dark')}
            >
              ☾
            </button>
          </div>

          <div
            className="segmented docs-lang-seg"
            role="group"
            aria-label={isPl ? 'Język dokumentacji' : 'Documentation language'}
          >
            <button
              type="button"
              data-testid="docs-lang-pl"
              className={locale === 'pl' ? 'active' : ''}
              aria-pressed={locale === 'pl'}
              onClick={() => onChangeLocale('pl')}
            >
              PL
            </button>
            <button
              type="button"
              data-testid="docs-lang-en"
              className={locale === 'en' ? 'active' : ''}
              aria-pressed={locale === 'en'}
              onClick={() => onChangeLocale('en')}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            className="docs-print-btn"
            data-testid="docs-print-btn"
            onClick={() => window.print()}
          >
            {dt.printButton}
          </button>
        </div>
      </header>

      <div className="docs-layout">
        {/* Sticky Desktop / Collapsible Mobile Contents Navigation */}
        <nav
          id="docs-toc-nav"
          className={`docs-toc${tocOpen ? ' is-open' : ''}`}
          aria-label={dt.tocTitle}
          data-testid="docs-toc"
        >
          <div className="docs-toc-heading">{dt.tocTitle}</div>
          <ol className="docs-toc-list">
            {SECTION_ORDER.map((secId) => (
              <li key={secId}>
                <a
                  href={`#${secId}`}
                  className={activeAnchor === secId ? 'active' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToAnchor(secId);
                  }}
                >
                  {dt.sections[secId].shortTitle}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {/* Main Documentation Article */}
        <main id="docs-main-content" className="docs-main" tabIndex={-1}>
          {/* Hero + Honesty Banner + Search & Filters */}
          <section className="docs-hero" aria-labelledby="docs-page-h1">
            <h1 id="docs-page-h1">{dt.pageTitle}</h1>
            <p className="docs-hero-subtitle">{dt.pageSubtitle}</p>

            <div className="docs-honesty-banner" role="note" data-testid="docs-honesty-banner">
              <strong>{dt.honestyBannerTitle}</strong>
              <p>{dt.honestyBannerBody}</p>
            </div>

            <div className="docs-filter-bar" role="search" data-testid="docs-filter-bar">
              {/* Primary Model Advancement Level Picker (L0 / L1 / L2 + L3 scope note) */}
              <div className="docs-level-picker" data-testid="docs-level-picker">
                <div className="docs-level-picker-head">
                  <strong>{dt.levelPickerTitle}</strong>
                  <span>{dt.levelPickerSubtitle}</span>
                </div>

                <div
                  className="docs-level-cards"
                  role="group"
                  aria-label={dt.filterFidelityLabel}
                >
                  <button
                    type="button"
                    data-testid="docs-level-btn-all"
                    className={`docs-level-card-btn${fidelityFilter === 'all' ? ' active' : ''}`}
                    aria-pressed={fidelityFilter === 'all'}
                    onClick={() => {
                      setFilterClearedAnchor(null);
                      setFidelityFilter('all');
                    }}
                  >
                    <span className="docs-level-card-kicker">{dt.filterAllOption}</span>
                    <strong>{dt.levelPickerAllTitle}</strong>
                    <span className="docs-level-card-desc">{dt.levelPickerAllSubtitle}</span>
                  </button>

                  {METHODOLOGY_LEVEL_GUIDES.map((guide) => {
                    const active = fidelityFilter === guide.fidelity;
                    return (
                      <button
                        key={guide.fidelity}
                        type="button"
                        data-testid={`docs-level-btn-${guide.fidelity}`}
                        className={`docs-level-card-btn docs-level-card-${guide.fidelity.toLowerCase()}${active ? ' active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          setFilterClearedAnchor(null);
                          setFidelityFilter(guide.fidelity);
                        }}
                      >
                        <span className="docs-level-card-kicker">{loc(guide.badge)}</span>
                        <strong>{loc(guide.tabLabel)}</strong>
                        <span className="docs-level-card-desc">{loc(guide.tabSubtitle)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="docs-level-l3-note" role="note" data-testid="docs-l3-note">
                  <strong>{dt.levelL3NoteTitle}</strong> {dt.levelL3NoteBody}
                </div>
              </div>

              {/* Clean Search + Synced Model Level Select */}
              <div className="docs-search-primary-row">
                <label className="docs-search-wrap">
                  <span className="sr-only">{dt.searchAriaLabel}</span>
                  <input
                    type="search"
                    data-testid="docs-search-input"
                    value={searchInput}
                    onChange={(e) => {
                      setFilterClearedAnchor(null);
                      setSearchInput(e.target.value);
                    }}
                    placeholder={dt.searchPlaceholder}
                    aria-label={dt.searchAriaLabel}
                  />
                </label>

                <label className="docs-fidelity-inline-select">
                  <span>{dt.filterFidelityLabel}</span>
                  <select
                    data-testid="docs-filter-fidelity"
                    value={fidelityFilter}
                    onChange={(e) => {
                      setFilterClearedAnchor(null);
                      setFidelityFilter(e.target.value as ModelFidelity | 'all');
                    }}
                  >
                    <option value="all">{dt.filterAllOption}</option>
                    <option value="L0">L0</option>
                    <option value="L1">L1</option>
                    <option value="L2">L2</option>
                  </select>
                </label>

                {hasActiveFilters && (
                  <button
                    type="button"
                    className="docs-reset-btn"
                    data-testid="docs-reset-filters"
                    onClick={() => {
                      setFilterClearedAnchor(null);
                      resetFilters();
                    }}
                  >
                    {dt.clearFilters}
                  </button>
                )}
              </div>

              {/* Secondary Expert Audit Filters (Collapsed by default so UI focuses on Model Level) */}
              <details
                className="docs-advanced-filters"
                data-testid="docs-advanced-filters"
              >
                <summary>
                  <span>{dt.advancedAuditFiltersToggle}</span>
                  {(provFilter !== 'all' ||
                    verifFilter !== 'all' ||
                    topologyFilter !== 'all') && (
                    <span className="docs-cat-tag">
                      {dt.advancedAuditFiltersActiveCount.replace(
                        '{count}',
                        String(
                          (provFilter !== 'all' ? 1 : 0) +
                            (verifFilter !== 'all' ? 1 : 0) +
                            (topologyFilter !== 'all' ? 1 : 0)
                        )
                      )}
                    </span>
                  )}
                </summary>

                <div className="docs-filter-selects">
                  <label>
                    <span>{dt.filterProvenanceLabel}</span>
                    <select
                      data-testid="docs-filter-provenance"
                      value={provFilter}
                      onChange={(e) => {
                        setFilterClearedAnchor(null);
                        setProvFilter(e.target.value as DocProvenanceClass | 'all');
                      }}
                    >
                      <option value="all">{dt.filterAllOption}</option>
                      {PROVENANCE_CLASSES.map((c) => (
                        <option key={c} value={c}>
                          {dt.provenanceLabels[c]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    <span>{dt.filterVerificationLabel}</span>
                    <select
                      data-testid="docs-filter-verification"
                      value={verifFilter}
                      onChange={(e) => {
                        setFilterClearedAnchor(null);
                        setVerifFilter(e.target.value as DocVerificationClass | 'all');
                      }}
                    >
                      <option value="all">{dt.filterAllOption}</option>
                      {VERIFICATION_CLASSES.map((c) => (
                        <option key={c} value={c}>
                          {dt.verificationLabels[c]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    <span>{dt.filterTopologyLabel}</span>
                    <select
                      data-testid="docs-filter-topology"
                      value={topologyFilter}
                      onChange={(e) => {
                        setFilterClearedAnchor(null);
                        setTopologyFilter(e.target.value as ReactorTopology | 'all');
                      }}
                    >
                      <option value="all">{dt.filterAllOption}</option>
                      <option value="air-cathode-mfc">Air-Cathode MFC</option>
                      <option value="dual-chamber-hcell">Dual-Chamber H-Cell</option>
                    </select>
                  </label>
                </div>
              </details>

              <div className="docs-match-summary" data-testid="docs-match-count">
                {matchSummaryText}
              </div>

              {filterClearedAnchor && (
                <div
                  className="docs-inline-alert docs-alert-info docs-filter-cleared-notice"
                  role="status"
                  data-testid="docs-filter-cleared-notice"
                >
                  <span>{dt.filterClearedForAnchor.replace('{anchor}', filterClearedAnchor)}</span>
                  <button
                    type="button"
                    className="docs-reset-btn"
                    onClick={() => setFilterClearedAnchor(null)}
                  >
                    {dt.dismissNotice}
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* STEP-BY-STEP CALCULATION METHODOLOGY & PARAMETER ORIGINS (L0 / L1 / L2) */}
          <DocsMethodologySection
            locale={locale}
            fidelityFilter={fidelityFilter}
            searchQuery={searchInput}
            bundle={workedBundle}
            activeAnchor={activeAnchor}
            onNavigateAnchor={scrollToAnchor}
            onSelectFidelity={(next) => {
              setFilterClearedAnchor(null);
              setFidelityFilter(next);
            }}
          />

          {/* SECTION 1: OVERVIEW, IDENTITY & EPISTEMIC STATUS */}
          <section
            id="sec-overview"
            className={`docs-section${activeAnchor === 'sec-overview' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-overview'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-overview"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-card">
              <h3>{dt.identityHeading}</h3>
              <dl className="docs-identity-grid" data-testid="docs-identity-grid">
                <div>
                  <dt>{dt.identityLabels.appVersion}</dt>
                  <dd><code>{APP_PACKAGE_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.buildSha}</dt>
                  <dd title={buildTime || undefined}><code>{buildSha}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.modelVersion}</dt>
                  <dd><code>{CURRENT_MODEL_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.solverVersion}</dt>
                  <dd><code>{CURRENT_SOLVER_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.schemaVersion}</dt>
                  <dd><code>{CURRENT_SCHEMA_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.protocolVersion}</dt>
                  <dd><code>{PROTOCOL_MANIFEST_SCHEMA_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.catalogSchema}</dt>
                  <dd><code>{CATALOG_SCHEMA_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.customMaterialSchema}</dt>
                  <dd><code>{CUSTOM_MATERIAL_SCHEMA_VERSION}</code></dd>
                </div>
                <div>
                  <dt>{dt.identityLabels.coverageCount}</dt>
                  <dd><strong>{DOC_COVERAGE_MANIFEST.length}</strong></dd>
                </div>
              </dl>
            </div>

            <div className="docs-card">
              <h3>{dt.statusLegendTitle}</h3>
              <div className="docs-legend-columns">
                <div>
                  <h4>{dt.provenanceAxisTitle}</h4>
                  <ul className="docs-legend-list">
                    {PROVENANCE_CLASSES.map((c) => (
                      <li key={c}>
                        <ProvenanceBadge status={c} locale={locale} />
                        <span>{dt.provenanceDescriptions[c]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4>{dt.verificationAxisTitle}</h4>
                  <ul className="docs-legend-list">
                    {VERIFICATION_CLASSES.map((c) => (
                      <li key={c}>
                        <VerificationBadge status={c} locale={locale} />
                        <span>{dt.verificationDescriptions[c]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </section>

          {/* SECTION 2: TOPOLOGIES, FIDELITY LADDER & WORKFLOW MODES */}
          <section
            id="sec-modes-topologies"
            className={`docs-section${activeAnchor === 'sec-modes-topologies' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-modes-topologies'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-modes-topologies"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-table-wrap" tabIndex={0}>
              <table className="docs-table">
                <caption>
                  {isPl
                    ? 'Porównanie trzech poziomów modelu MFC Lab (L0, L1, L2) — zakres fizyki i ograniczenia.'
                    : 'Comparison of the three MFC Lab model fidelity levels (L0, L1, L2) — active physics and scope.'}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{isPl ? 'Poziom modelu' : 'Model level'}</th>
                    <th scope="col">{isPl ? 'Elektrochemia i Nernst' : 'Electrochemistry & Nernst'}</th>
                    <th scope="col">{isPl ? 'Biologia i 3-ścieżkowy ChZT' : 'Biology & 3-pathway COD'}</th>
                    <th scope="col">{isPl ? 'Grubość anody L_a' : 'Anode thickness L_a'}</th>
                    <th scope="col">{isPl ? 'Pola przestrzenne' : 'Spatial fields'}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>L0</strong></td>
                    <td>{isPl ? 'Wyłączone (ręczne E_oc, R_int)' : 'Disabled (manual E_oc, R_int)'}</td>
                    <td>{isPl ? 'Wyłączone (brak sprzężenia)' : 'Disabled (uncoupled)'}</td>
                    <td>{isPl ? 'Nieaktywne' : 'Inactive'}</td>
                    <td><code>null</code></td>
                  </tr>
                  <tr>
                    <td><strong>L1</strong></td>
                    <td>{isPl ? 'Nernst + niesym. BV + GDL 2-strefowy + R_ohmic' : 'Nernst + asym. BV + two-film GDL + R_ohmic'}</td>
                    <td>{isPl ? 'Aktywne (4 stany biofilmu, RK4)' : 'Active (4-state biofilm, RK4)'}</td>
                    <td>{isPl ? 'Tylko geometria (V_liq, d_ac)' : 'Geometry only (V_liq, d_ac)'}</td>
                    <td><code>null</code> ({isPl ? 'brak zmyślonych pól' : 'no fabricated fields'})</td>
                  </tr>
                  <tr>
                    <td><strong>L2</strong></td>
                    <td>{isPl ? 'Jak L1 + 1D FVM anody (N = 40)' : 'As L1 + 1D porous-anode FVM (N = 40)'}</td>
                    <td>{isPl ? 'Aktywne (masa biofilmu zachowana, RK2)' : 'Active (biofilm mass conserved, RK2)'}</td>
                    <td>{isPl ? 'Pełne sprzężenie PDE (S, O₂, φ_s, φ_l)' : 'Fully coupled PDEs (S, O₂, φ_s, φ_l)'}</td>
                    <td><code>L2SpatialProfile</code> (N = 40)</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="docs-two-col">
              <div className="docs-card">
                <h3>{isPl ? 'Pasmo 1 (Referencja) vs Pasmo 2 (Eksperyment w czasie)' : 'Band 1 (Live Reference) vs Band 2 (Time Experiment)'}</h3>
                <ul className="docs-bullet-list">
                  <li>
                    {isPl
                      ? 'Pasmo 1 — Stan referencyjny rozwiniętego biofilmu (~65 µm, aklimatyzacja 100%, bieżące S = initialCodKgPerM3): natychmiastowa reakcja na zmianę parametrów bez naciskania Start. Jawnie NIE jest obliczonym stanem ustalonym.'
                      : 'Band 1 — Developed-biofilm reference state (~65 µm, 100% acclimation, S = initialCodKgPerM3): immediate live response without pressing Play. Explicitly NOT a computed steady state.'}
                  </li>
                  <li>
                    {isPl
                      ? `Pasmo 2 — Oddzielny eksperyment czasowy (7, 14, 30, 60 dni) na migawce konfiguracji: profile startowe fresh (aklim. ${formatFixedLocale(INOCULUM_STARTUP_PROFILES.fresh.acclimationFraction * 100, 0, locale)}%), partial (${formatFixedLocale(INOCULUM_STARTUP_PROFILES.partial.acclimationFraction * 100, 0, locale)}%), mature (${formatFixedLocale(INOCULUM_STARTUP_PROFILES.mature.acclimationFraction * 100, 0, locale)}%). Nigdy nie zmienia wstecznie Pasma 1.`
                      : `Band 2 — Separate time-dependent experiment (7, 14, 30, 60 days) from a config snapshot: inoculum profiles fresh (${formatFixedLocale(INOCULUM_STARTUP_PROFILES.fresh.acclimationFraction * 100, 0, locale)}% accl.), partial (${formatFixedLocale(INOCULUM_STARTUP_PROFILES.partial.acclimationFraction * 100, 0, locale)}%), mature (${formatFixedLocale(INOCULUM_STARTUP_PROFILES.mature.acclimationFraction * 100, 0, locale)}%). Strictly independent of Band 1.`}
                  </li>
                  <li>
                    {isPl
                      ? `Presety topologii: Katoda powietrzna (${AIR_CATHODE_MFC_PRESET.anodeMaterialId}, ${AIR_CATHODE_MFC_PRESET.membraneMaterialId}, ${AIR_CATHODE_MFC_PRESET.externalResistanceOhm} Ω) oraz H-Cell (${DUAL_CHAMBER_HCELL_PRESET.anodeMaterialId}, ${DUAL_CHAMBER_HCELL_PRESET.membraneMaterialId}, ${DUAL_CHAMBER_HCELL_PRESET.externalResistanceOhm} Ω).`
                      : `Topology presets: Air-Cathode (${AIR_CATHODE_MFC_PRESET.anodeMaterialId}, ${AIR_CATHODE_MFC_PRESET.membraneMaterialId}, ${AIR_CATHODE_MFC_PRESET.externalResistanceOhm} Ω) and H-Cell (${DUAL_CHAMBER_HCELL_PRESET.anodeMaterialId}, ${DUAL_CHAMBER_HCELL_PRESET.membraneMaterialId}, ${DUAL_CHAMBER_HCELL_PRESET.externalResistanceOhm} Ω).`}
                  </li>
                </ul>
              </div>

              <div className="docs-card">
                <h3>{isPl ? 'Scenariusze edukacyjne (EXPLORE_SCENARIOS)' : 'Explore Guided Scenarios (EXPLORE_SCENARIOS)'}</h3>
                <ul className="docs-bullet-list">
                  {EXPLORE_SCENARIOS.map((sc) => (
                    <li key={sc.id}>
                      <code>{sc.id}</code> — {isPl ? 'cel:' : 'target:'}{' '}
                      <strong>{sc.targetBand}</strong>
                      {sc.initialCondition ? ` · ${sc.initialCondition}` : ''}
                      {sc.durationDays ? ` · ${sc.durationDays} d` : ''} ·{' '}
                      <code>R_ext = {sc.configOverrides.externalResistanceOhm ?? '—'} Ω</code>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* SECTION 3: PHYSICAL CONSTANTS & THERMODYNAMICS */}
          <section
            id="sec-constants-thermo"
            className={`docs-section${activeAnchor === 'sec-constants-thermo' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-constants-thermo'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-constants-thermo"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-card">
              <h3>{isPl ? 'Konwersje jednostek kanonicznych SI (UnitConversions)' : 'Canonical SI Unit Conversions (UnitConversions)'}</h3>
              <p className="docs-lead-note">
                {isPl
                  ? 'Jądro symulacji przechowuje wyłącznie jednostki SI (kg, m, s, K, mol, A, V, Ω, J, W). Parser CSV eksperymentów ściśle rozróżnia wielkość liter przedrostków SI (mV ≠ MV, mA ≠ MA, mW ≠ MW, mS ≠ MS, µm ≠ mm) i odrzuca niejednoznaczne zapisy (w tym nagłówki CE bez jednostki).'
                  : 'The simulation kernel stores strictly SI units (kg, m, s, K, mol, A, V, Ω, J, W). The experimental CSV importer enforces case-sensitive SI prefixes (mV ≠ MV, mA ≠ MA, mW ≠ MW, mS ≠ MS, µm ≠ mm) and rejects ambiguous strings (including bare unitless CE columns).'}
              </p>
              <div className="docs-formula-block">
                <code>1 kg COD/m³ = 1000 mg/L · 1 S/m = 10 mS/cm · 1 Ω·cm² = 10⁻⁴ Ω·m² · 1 cm² = 10⁻⁴ m² · 1 mL = 10⁻⁶ m³ · 1 W/m² = 1000 mW/m² · T[K] = T[°C] + 273.15</code>
              </div>
            </div>

            <div className="docs-entries-stack">
              {(entriesBySection.get('sec-constants-thermo') ?? []).map((entry) => (
                <QuantityCard
                  key={entry.id}
                  entry={entry}
                  locale={locale}
                  activeAnchor={activeAnchor}
                  onNavigateAnchor={scrollToAnchor}
                />
              ))}
            </div>
          </section>

          {/* SECTION 4: CONTROLS, CONFIG SCHEMA & RESEARCH OVERRIDES */}
          <section
            id="sec-parameters-controls"
            className={`docs-section${activeAnchor === 'sec-parameters-controls' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-parameters-controls'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-parameters-controls"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-entries-stack">
              {(entriesBySection.get('sec-parameters-controls') ?? []).map((entry) => (
                <QuantityCard
                  key={entry.id}
                  entry={entry}
                  locale={locale}
                  activeAnchor={activeAnchor}
                  onNavigateAnchor={scrollToAnchor}
                />
              ))}
            </div>
          </section>

          {/* SECTION 5: GOVERNING EQUATIONS, NUMERICAL SOLVERS & WORKED EXAMPLES */}
          <section
            id="sec-equations-numerical"
            className={`docs-section${activeAnchor === 'sec-equations-numerical' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-equations-numerical'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-equations-numerical"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-entries-stack">
              {indexResult.filteredEquations.map((eq) => (
                <article
                  key={eq.id}
                  id={eq.id}
                  className={`docs-card docs-equation-card${activeAnchor === eq.id ? ' docs-anchor-target' : ''}`}
                  data-testid={`docs-eq-${eq.id}`}
                >
                  <div className="docs-card-header">
                    <div>
                      <div className="docs-entry-kicker">
                        <span className="docs-cat-tag">{eq.code}</span>
                        <code className="docs-symbol-chip">{eq.fidelities.join(' / ')}</code>
                      </div>
                      <h3>
                        <MathInline text={loc(eq.title)} locale={locale} />
                      </h3>
                    </div>
                    <div className="docs-badge-row">
                      <ProvenanceBadge status={eq.provenance} locale={locale} />
                      <VerificationBadge status={eq.verification} locale={locale} />
                      <AnchorPermalinkButton
                        anchorId={eq.id}
                        locale={locale}
                        onNavigateAnchor={scrollToAnchor}
                      />
                    </div>
                  </div>

                  <MathFormulaBlock
                    lines={eq.formulaLines}
                    locale={locale}
                    ariaLabel={dt.equationFields.formula}
                  />

                  <div className="docs-table-wrap" tabIndex={0}>
                    <table className="docs-table docs-table-compact">
                      <thead>
                        <tr>
                          <th scope="col">{dt.entryFields.symbol}</th>
                          <th scope="col">{dt.entryFields.canonicalUnit}</th>
                          <th scope="col">{dt.equationFields.symbols}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {eq.symbolDefinitions.map((sd) => (
                          <tr key={sd.symbol}>
                            <td>
                              <span className="docs-math-chip">
                                <MathInline text={sd.symbol} locale={locale} />
                              </span>
                            </td>
                            <td><code>{sd.unit}</code></td>
                            <td>
                              <MathInline text={loc(sd.meaning)} locale={locale} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <dl className="docs-kv-grid">
                    <div>
                      <dt>{dt.equationFields.derivation}</dt>
                      <dd>
                        <MathInline text={loc(eq.derivationAndRationale)} locale={locale} />
                      </dd>
                    </div>
                    <div>
                      <dt>{dt.equationFields.signConvention}</dt>
                      <dd>
                        <MathInline text={loc(eq.signConvention)} locale={locale} />
                      </dd>
                    </div>
                    <div>
                      <dt>{dt.equationFields.numericalMethod}</dt>
                      <dd>
                        <MathInline text={loc(eq.numericalMethod)} locale={locale} />
                      </dd>
                    </div>
                    <div>
                      <dt>{dt.equationFields.boundaryConditions}</dt>
                      <dd>
                        <MathInline text={loc(eq.boundaryAndInitialConditions)} locale={locale} />
                      </dd>
                    </div>
                    <div>
                      <dt>{dt.equationFields.limitations}</dt>
                      <dd>
                        <MathInline text={loc(eq.limitations)} locale={locale} />
                      </dd>
                    </div>
                    <div>
                      <dt>{dt.entryFields.sourceCode}</dt>
                      <dd>
                        <code>
                          {eq.sourceLocator.file} :: {eq.sourceLocator.symbol}
                        </code>
                      </dd>
                    </div>
                    {eq.citationIds.length > 0 && (
                      <div>
                        <dt>{dt.entryFields.citations}</dt>
                        <dd className="docs-inline-links">
                          {eq.citationIds.map((cid) => (
                            <a
                              key={cid}
                              href={`#bib-${cid}`}
                              onClick={(e) => {
                                e.preventDefault();
                                scrollToAnchor(`bib-${cid}`);
                              }}
                            >
                              {DOC_BIBLIOGRAPHY_BY_ID.get(cid)?.shortLabel ?? cid}
                            </a>
                          ))}
                        </dd>
                      </div>
                    )}
                    {eq.relatedDefectIssues && eq.relatedDefectIssues.length > 0 && (
                      <div>
                        <dt>{dt.entryFields.openDefects}</dt>
                        <dd className="docs-inline-links">
                          {eq.relatedDefectIssues.map((num) => (
                            <a
                              key={num}
                              href={`#defect-${num}`}
                              onClick={(e) => {
                                e.preventDefault();
                                scrollToAnchor(`defect-${num}`);
                              }}
                              className="docs-issue-chip"
                            >
                              #{num}
                            </a>
                          ))}
                        </dd>
                      </div>
                    )}
                  </dl>
                </article>
              ))}
            </div>

            <DocsWorkedExamplesSection
              bundle={workedBundle}
              locale={locale}
              activeAnchor={activeAnchor}
              onNavigateAnchor={scrollToAnchor}
              visibleIds={hasActiveFilters ? indexResult.filteredWorkedIds : null}
            />
          </section>

          {/* SECTION 6: STATE VARIABLES, OUTPUTS & DIAGNOSTICS */}
          <section
            id="sec-outputs-states"
            className={`docs-section${activeAnchor === 'sec-outputs-states' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-outputs-states'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-outputs-states"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-entries-stack">
              {(entriesBySection.get('sec-outputs-states') ?? []).map((entry) => (
                <QuantityCard
                  key={entry.id}
                  entry={entry}
                  locale={locale}
                  activeAnchor={activeAnchor}
                  onNavigateAnchor={scrollToAnchor}
                />
              ))}
            </div>
          </section>

          {/* SECTION 7: COMPLETE TYPED CATALOG AUDIT */}
          <section
            id="sec-catalogs"
            className={`docs-section${activeAnchor === 'sec-catalogs' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-catalogs'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-catalogs"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <DocsCatalogSection
              locale={locale}
              searchQuery={searchInput}
              provFilter={provFilter}
              verifFilter={verifFilter}
              fidelityFilter={fidelityFilter}
              topologyFilter={topologyFilter}
              activeAnchor={activeAnchor}
              onNavigateAnchor={scrollToAnchor}
            />
          </section>

          {/* SECTION 8: VISUALS, WORKERS, EXPORTS & EXCLUSIONS */}
          <section
            id="sec-visuals-exports"
            className={`docs-section${activeAnchor === 'sec-visuals-exports' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-visuals-exports'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-visuals-exports"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-entries-stack">
              {(entriesBySection.get('sec-visuals-exports') ?? []).map((entry) => (
                <QuantityCard
                  key={entry.id}
                  entry={entry}
                  locale={locale}
                  activeAnchor={activeAnchor}
                  onNavigateAnchor={scrollToAnchor}
                />
              ))}
            </div>

            <div className="docs-card">
              <h3>{dt.visualsExports.excludedTitle}</h3>
              <ul className="docs-bullet-list">
                {DOC_EXCLUDED_UI_ITEMS.map((item) => (
                  <li key={item.id}>
                    <strong>{loc(item.name)}:</strong> {loc(item.rationale)}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* SECTION 9: LIMITATIONS, BENCHMARKS, DEFECTS & VALIDATION GUIDE */}
          <section
            id="sec-validation-defects"
            className={`docs-section${activeAnchor === 'sec-validation-defects' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-validation-defects'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-validation-defects"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <DocsBenchmarkComparisonTable
              bundle={workedBundle}
              locale={locale}
              activeAnchor={activeAnchor}
              onNavigateAnchor={scrollToAnchor}
              visibleIds={hasActiveFilters ? indexResult.filteredBenchmarkIds : null}
            />

            <div className="docs-subsection" id="open-defects-ledger">
              <div className="docs-subheading-row">
                <h3>{dt.validationDefects.defectsTitle}</h3>
                <AnchorPermalinkButton
                  anchorId="open-defects-ledger"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>

              <div className="docs-defects-grid">
                {indexResult.filteredDefects.map((def) => {
                  const anchorId = `defect-${def.issueNumber}`;
                  return (
                    <article
                      key={def.issueNumber}
                      id={anchorId}
                      className={`docs-card docs-defect-card docs-sev-${def.severity} docs-defect-${def.resolutionState}${activeAnchor === anchorId ? ' docs-anchor-target' : ''}`}
                    >
                      <div className="docs-card-header">
                        <div>
                          <div className="docs-entry-kicker">
                            <a
                              href={`${GITHUB_REPO_ISSUES_URL}/${def.issueNumber}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="docs-issue-chip"
                            >
                              Issue #{def.issueNumber}
                            </a>
                            <span
                              className={`docs-badge docs-defect-status-${def.resolutionState}`}
                              data-defect-state={def.resolutionState}
                            >
                              {def.resolutionState === 'resolved'
                                ? dt.validationDefects.statusResolved
                                : dt.validationDefects.statusOpen}
                            </span>
                            <span className="docs-cat-tag">{def.category}</span>
                          </div>
                          <h4>{loc(def.title)}</h4>
                        </div>
                        <AnchorPermalinkButton
                          anchorId={anchorId}
                          locale={locale}
                          onNavigateAnchor={scrollToAnchor}
                        />
                      </div>
                      <p>{loc(def.statusNote)}</p>
                      <div className="docs-defect-meta">
                        <code>{def.fileLocators.join(' · ')}</code>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            <div className="docs-subsection" id="validation-protocols">
              <div className="docs-subheading-row">
                <h3>{dt.validationDefects.protocolsTitle}</h3>
                <AnchorPermalinkButton
                  anchorId="validation-protocols"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>

              <div className="docs-entries-stack">
                {DOC_VALIDATION_PROTOCOLS.map((proto) => (
                  <article
                    key={proto.id}
                    id={proto.id}
                    className={`docs-card${activeAnchor === proto.id ? ' docs-anchor-target' : ''}`}
                  >
                    <div className="docs-card-header">
                      <div>
                        <h4>{loc(proto.title)}</h4>
                        <p className="docs-card-summary">{loc(proto.objective)}</p>
                      </div>
                      <AnchorPermalinkButton
                        anchorId={proto.id}
                        locale={locale}
                        onNavigateAnchor={scrollToAnchor}
                      />
                    </div>
                    <dl className="docs-kv-grid">
                      <div>
                        <dt>{dt.validationDefects.controlledVarsLabel}</dt>
                        <dd>{loc(proto.controlledVariables)}</dd>
                      </div>
                      <div>
                        <dt>{dt.validationDefects.observablesLabel}</dt>
                        <dd>{loc(proto.observablesAndUnits)}</dd>
                      </div>
                      <div>
                        <dt>{dt.validationDefects.criteriaLabel}</dt>
                        <dd>{loc(proto.acceptanceCriteria)}</dd>
                      </div>
                      <div>
                        <dt>{dt.validationDefects.missingEvidenceLabel}</dt>
                        <dd>{loc(proto.missingEvidence)}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
            </div>

            <div className="docs-inline-alert docs-alert-info" role="note">
              <strong>{dt.validationDefects.selfReviewDisclosureTitle}:</strong>{' '}
              {dt.validationDefects.selfReviewDisclosureBody}
            </div>
          </section>

          {/* SECTION 10: GLOSSARY & AUDITABLE BIBLIOGRAPHY */}
          <section
            id="sec-glossary-bibliography"
            className={`docs-section${activeAnchor === 'sec-glossary-bibliography' ? ' docs-anchor-target' : ''}`}
          >
            <div className="docs-section-header">
              <h2>{dt.sections['sec-glossary-bibliography'].title}</h2>
              <AnchorPermalinkButton
                anchorId="sec-glossary-bibliography"
                locale={locale}
                onNavigateAnchor={scrollToAnchor}
              />
            </div>

            <div className="docs-subsection" id="docs-glossary">
              <div className="docs-subheading-row">
                <h3>{dt.glossaryBib.glossaryTitle}</h3>
                <AnchorPermalinkButton
                  anchorId="docs-glossary"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>

              <div className="docs-glossary-grid">
                {indexResult.filteredGlossary.map((term) => (
                  <article
                    key={term.id}
                    id={term.id}
                    className={`docs-card docs-glossary-card${activeAnchor === term.id ? ' docs-anchor-target' : ''}`}
                  >
                    <div className="docs-card-header">
                      <div>
                        <h4>{loc(term.term)}</h4>
                        {term.symbol && <code className="docs-symbol-chip">{term.symbol}</code>}
                      </div>
                      <AnchorPermalinkButton
                        anchorId={term.id}
                        locale={locale}
                        onNavigateAnchor={scrollToAnchor}
                      />
                    </div>
                    <p>{loc(term.definition)}</p>
                  </article>
                ))}
              </div>
            </div>

            <div className="docs-subsection" id="docs-upstream-catalogs">
              <div className="docs-subheading-row">
                <h3>{dt.glossaryBib.upstreamCatalogsTitle}</h3>
                <AnchorPermalinkButton
                  anchorId="docs-upstream-catalogs"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>
              <div className="docs-table-wrap" tabIndex={0}>
                <table className="docs-table">
                  <thead>
                    <tr>
                      <th scope="col">Repository</th>
                      <th scope="col">Pinned Commit</th>
                      <th scope="col">{dt.glossaryBib.licenseLabel}</th>
                      <th scope="col">{isPl ? 'Rola w MFC Lab' : 'Role in MFC Lab'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {UPSTREAM_CATALOG_RECORDS.map((u) => (
                      <tr key={u.id}>
                        <td><code>{u.repo}</code></td>
                        <td><code>{u.commit.slice(0, 12)}</code></td>
                        <td>{u.license}</td>
                        <td>{isPl ? u.rolePl : u.roleEn}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="docs-subsection" id="docs-unverified-sources">
              <div className="docs-subheading-row">
                <h3>{dt.glossaryBib.unverifiedSectionTitle}</h3>
                <AnchorPermalinkButton
                  anchorId="docs-unverified-sources"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>
              <p className="docs-lead-note">{dt.glossaryBib.unverifiedSectionIntro}</p>
              <ul className="docs-unverified-list">
                {unverifiedOrConflictingBib.map((cit) => (
                  <li key={cit.id}>
                    <a
                      href={`#bib-${cit.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        scrollToAnchor(`bib-${cit.id}`);
                      }}
                    >
                      <strong>{cit.shortLabel}</strong>
                    </a>{' '}
                    <VerificationBadge status={cit.verification} locale={locale} /> —{' '}
                    {loc(cit.verificationNote)}
                  </li>
                ))}
              </ul>
            </div>

            <div className="docs-subsection" id="docs-bibliography">
              <div className="docs-subheading-row">
                <h3>
                  {dt.glossaryBib.bibliographyTitle} ({indexResult.filteredBibliography.length}/
                  {DOC_BIBLIOGRAPHY.length})
                </h3>
                <AnchorPermalinkButton
                  anchorId="docs-bibliography"
                  locale={locale}
                  onNavigateAnchor={scrollToAnchor}
                />
              </div>

              <div className="docs-entries-stack">
                {indexResult.filteredBibliography.map((cit) => {
                  const anchorId = `bib-${cit.id}`;
                  return (
                    <article
                      key={cit.id}
                      id={anchorId}
                      className={`docs-card docs-bib-card${activeAnchor === anchorId ? ' docs-anchor-target' : ''}`}
                    >
                      <div className="docs-card-header">
                        <div>
                          <h4>{cit.shortLabel}</h4>
                          <p className="docs-bib-citation">
                            {cit.authors} ({cit.year}). <em>{cit.title}</em>. {cit.venue}.{' '}
                            {cit.url && (
                              <a href={cit.url} target="_blank" rel="noopener noreferrer">
                                {cit.doi ? `https://doi.org/${cit.doi}` : cit.url}
                              </a>
                            )}
                          </p>
                        </div>
                        <div className="docs-badge-row">
                          <span className="docs-cat-tag">{cit.citationKind}</span>
                          <VerificationBadge status={cit.verification} locale={locale} />
                          <AnchorPermalinkButton
                            anchorId={anchorId}
                            locale={locale}
                            onNavigateAnchor={scrollToAnchor}
                          />
                        </div>
                      </div>

                      <dl className="docs-kv-grid">
                        <div>
                          <dt>{dt.glossaryBib.locatorLabel}</dt>
                          <dd>{loc(cit.locator)}</dd>
                        </div>
                        <div>
                          <dt>{dt.glossaryBib.conditionsLabel}</dt>
                          <dd>{loc(cit.originalUnitsAndConditions)}</dd>
                        </div>
                        <div>
                          <dt>{dt.glossaryBib.conversionLabel}</dt>
                          <dd>{loc(cit.conversionOrDerivation)}</dd>
                        </div>
                        <div>
                          <dt>{dt.glossaryBib.licenseLabel}</dt>
                          <dd>{cit.license}</dd>
                        </div>
                        <div>
                          <dt>{dt.glossaryBib.verificationNoteLabel}</dt>
                          <dd>{loc(cit.verificationNote)}</dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
            </div>
          </section>

          {hasActiveFilters && indexResult.totalShown === 0 && (
            <div className="docs-empty-state" role="status" data-testid="docs-empty-state">
              <p>{dt.noMatchesText}</p>
              <button
                type="button"
                className="docs-reset-btn"
                onClick={() => {
                  setFilterClearedAnchor(null);
                  resetFilters();
                }}
              >
                {dt.clearFilters}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
