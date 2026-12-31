import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDocsPathname } from '../../src/app/App.tsx';
import { PUBLISHED_LITERATURE_BENCHMARKS } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { CORPUS_RANGES } from '../../src/data/catalogs/corpusRanges.ts';
import {
  createCustomAnodeProfile,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_LAYER_TREATMENTS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
  resolveAnodeThicknessDomain,
} from '../../src/data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  RESEARCH_OVERRIDE_SPECS,
} from '../../src/data/catalogs/provenance.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
  EXPLORE_SCENARIOS,
} from '../../src/data/presets.ts';
import {
  DOC_BIBLIOGRAPHY,
  DOC_BIBLIOGRAPHY_BY_ID,
} from '../../src/features/docs/bibliography.ts';
import {
  buildCanonicalDocsAnchorUrl,
  copyTextToClipboard,
} from '../../src/features/docs/DocsBadges.tsx';
import { formatCatalogSubheading } from '../../src/features/docs/DocsCatalogSection.tsx';
import { DOCS_I18N } from '../../src/features/docs/docsI18n.ts';
import { DOC_EQUATIONS } from '../../src/features/docs/equationsData.ts';
import {
  ALL_DOC_QUANTITY_ENTRIES,
  DOC_EXTRA_CONSTANT_ENTRIES,
  DOC_PHYSICAL_CONSTANT_ENTRIES,
  DOC_RESEARCH_OVERRIDE_ENTRIES,
  DOC_THERMO_ENTRIES,
} from '../../src/features/docs/inventoryData.ts';
import {
  MathFormulaBlock,
  MathInline,
  parseMathExpression,
} from '../../src/features/docs/MathFormula.tsx';
import {
  filterMethodologyGuides,
  METHODOLOGY_LEVEL_GUIDES,
} from '../../src/features/docs/methodologyData.ts';
import {
  APP_PACKAGE_VERSION,
  filterDocsIndex,
  safeDecodeAnchor,
  ScientificDocsPage,
} from '../../src/features/docs/ScientificDocsPage.tsx';
import {
  DOC_COVERAGE_MANIFEST,
  DOC_DEFECTS,
  DOC_GLOSSARY,
  DOC_VALIDATION_PROTOCOLS,
} from '../../src/features/docs/validationAndGlossaryData.ts';
import {
  getLiveDocsWorkedBundle,
  peekCachedDocsWorkedBundle,
  resetDocsWorkedBundleCacheForTests,
} from '../../src/features/docs/workedExamples.ts';
import {
  analyzePolarizationCurve,
  DEFAULT_STABILIZATION_CRITERIA,
  diagnoseLimitingMechanism,
  evaluateStabilization,
} from '../../src/simulation/analytics.ts';
import {
  agAgClPotentialVsSheV,
  anodeEquilibriumPotentialSheV,
  GasLiquidTransport,
  L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S,
  PHYSICAL_CONSTANTS,
  SUBSTRATE_THERMODYNAMICS,
} from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  computeHalfCellThermodynamics,
  computePolarizationCurve,
  createDevelopedReferenceState,
  evaluateCircuit,
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  INOCULUM_STARTUP_PROFILES,
  MIN_SUPPORTED_LIQUID_GAP_M,
  resolveAnodeElectrodeCouple,
  resolveMembraneSeparator,
  validateConfig,
} from '../../src/simulation/engine.ts';

const REPO_ROOT = path.resolve(process.cwd());

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const p = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      keys.push(...collectKeys(val as Record<string, unknown>, p));
    } else {
      keys.push(p);
    }
  }
  return keys;
}

function collectStrings(
  obj: Record<string, unknown>,
  prefix = ''
): Array<{ path: string; value: string }> {
  const out: Array<{ path: string; value: string }> = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const p = prefix ? `${prefix}.${key}` : key;
    if (typeof val === 'string') {
      out.push({ path: p, value: val });
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out.push(...collectStrings(val as Record<string, unknown>, p));
    }
  }
  return out;
}

function extractRenderedDomIds(html: string): Set<string> {
  const ids = new Set<string>();
  const rx = /\bid="([^"]+)"/g;
  let match: RegExpExecArray | null = rx.exec(html);
  while (match !== null) {
    ids.add(match[1]);
    match = rx.exec(html);
  }
  return ids;
}

function extractInternalHashHrefs(html: string): string[] {
  const out: string[] = [];
  const rx = /\bhref="#([^"]+)"/g;
  let match: RegExpExecArray | null = rx.exec(html);
  while (match !== null) {
    out.push(match[1]);
    match = rx.exec(html);
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Public Scientific Documentation — Freshness, Coverage, DOM & Routing Gate (#55)', () => {
  it('matches package.json version and enforces strict CSP-compliant static /docs/ multi-page SEO files', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(APP_PACKAGE_VERSION).toBe(pkg.version);

    const rootHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
    expect(rootHtml).toContain('href="/favicon.svg"');
    expect(rootHtml).not.toContain('href="./favicon.svg"');
    expect(rootHtml).toContain('rel="canonical" href="https://mfc-lab.roleplayingtech.com/"');
    expect(rootHtml).toContain('name="description"');
    expect(rootHtml).not.toMatch(/<style[\s>]/i);
    expect(rootHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);

    const docsHtml = fs.readFileSync(path.join(REPO_ROOT, 'docs/index.html'), 'utf8');
    expect(docsHtml).toContain('href="/favicon.svg"');
    expect(docsHtml).toContain('rel="canonical" href="https://mfc-lab.roleplayingtech.com/docs/"');
    expect(docsHtml).toContain('name="description"');
    expect(docsHtml).toContain('<noscript>');
    expect(docsHtml).toContain('src="/src/main.tsx"');
    expect(docsHtml).not.toMatch(/<style[\s>]/i);
    expect(docsHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);

    const viteConfig = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("resolve(rootDir, 'index.html')");
    expect(viteConfig).toContain("resolve(rootDir, 'docs/index.html')");

    const robots = fs.readFileSync(path.join(REPO_ROOT, 'public/robots.txt'), 'utf8');
    expect(robots).toContain('Sitemap: https://mfc-lab.roleplayingtech.com/sitemap.xml');

    const sitemap = fs.readFileSync(path.join(REPO_ROOT, 'public/sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<loc>https://mfc-lab.roleplayingtech.com/</loc>');
    expect(sitemap).toContain('<loc>https://mfc-lab.roleplayingtech.com/docs/</loc>');

    // Canonical pathname detection
    expect(isDocsPathname('/docs')).toBe(true);
    expect(isDocsPathname('/docs/')).toBe(true);
    expect(isDocsPathname('/')).toBe(false);
    expect(isDocsPathname('/docs/subpath')).toBe(false);
    expect(isDocsPathname('/other')).toBe(false);
  });

  it('covers 100% of constants, thermodynamics, config (including optional keys), overrides, catalogs, outputs, nested structures & granularity in DOC_COVERAGE_MANIFEST', () => {
    const covered = new Set(DOC_COVERAGE_MANIFEST.map((r) => r.inventoryId));
    expect(covered.size).toBe(DOC_COVERAGE_MANIFEST.length);

    for (const k of Object.keys(PHYSICAL_CONSTANTS)) {
      expect(covered.has(`PHYSICAL_CONSTANTS.${k}`), `Missing constant ${k}`).toBe(true);
    }
    expect(covered.has('L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S')).toBe(true);
    expect(DOC_EXTRA_CONSTANT_ENTRIES.some((e) => e.id === 'const-l2-o2-scavenging')).toBe(true);

    for (const sub of Object.keys(SUBSTRATE_THERMODYNAMICS)) {
      expect(covered.has(`SUBSTRATE_THERMODYNAMICS.${sub}`), `Missing thermo ${sub}`).toBe(true);
    }
    for (const cfgKey of Object.keys(AIR_CATHODE_MFC_PRESET)) {
      expect(covered.has(`SimulationConfig.${cfgKey}`), `Missing SimulationConfig.${cfgKey}`).toBe(true);
    }
    for (const cfgKey of Object.keys(DUAL_CHAMBER_HCELL_PRESET)) {
      expect(covered.has(`SimulationConfig.${cfgKey}`), `Missing SimulationConfig.${cfgKey}`).toBe(true);
    }
    // Optional SimulationConfig keys (#9 audit + custom cathode/membrane)
    for (const optKey of [
      'customAnodeProfile',
      'customCathodeProfile',
      'customMembraneProfile',
      'researchOverrides',
      'cathodeAssemblyPresetId',
      'membraneThicknessM',
      'electrodeAreaM2',
    ] as const) {
      expect(covered.has(`SimulationConfig.${optKey}`), `Missing optional SimulationConfig.${optKey}`).toBe(
        true
      );
    }

    for (const pathKey of Object.keys(RESEARCH_OVERRIDE_SPECS)) {
      expect(covered.has(`RESEARCH_OVERRIDE_SPECS.${pathKey}`), `Missing override ${pathKey}`).toBe(true);
    }
    for (const a of ANODE_MATERIALS) {
      expect(covered.has(`ANODE_MATERIALS.${a.id}`), `Missing anode ${a.id}`).toBe(true);
    }
    for (const c of CATHODE_MATERIALS) {
      expect(covered.has(`CATHODE_MATERIALS.${c.id}`), `Missing cathode ${c.id}`).toBe(true);
    }
    for (const tr of ANODE_SURFACE_TREATMENTS) {
      expect(covered.has(`ANODE_SURFACE_TREATMENTS.${tr.id}`), `Missing treatment ${tr.id}`).toBe(true);
    }
    for (const ctr of CATHODE_LAYER_TREATMENTS) {
      expect(
        covered.has(`CATHODE_LAYER_TREATMENTS.${ctr.id}`),
        `Missing cathode treatment ${ctr.id}`
      ).toBe(true);
    }
    for (const g of GDL_CATALOG) {
      expect(covered.has(`GDL_CATALOG.${g.id}`), `Missing GDL ${g.id}`).toBe(true);
    }
    for (const p of CATHODE_ASSEMBLY_PRESETS) {
      expect(covered.has(`CATHODE_ASSEMBLY_PRESETS.${p.id}`), `Missing preset ${p.id}`).toBe(true);
    }
    for (const m of MEMBRANE_MATERIALS) {
      expect(covered.has(`MEMBRANE_MATERIALS.${m.id}`), `Missing membrane ${m.id}`).toBe(true);
    }
    for (const mic of MICROBE_CATALOG) {
      expect(covered.has(`MICROBE_CATALOG.${mic.id}`), `Missing microbe ${mic.id}`).toBe(true);
    }
    for (const cr of Object.values(CORPUS_RANGES)) {
      expect(covered.has(`CORPUS_RANGES.${cr.key}`), `Missing corpus ${cr.key}`).toBe(true);
    }
    for (const bm of PUBLISHED_LITERATURE_BENCHMARKS) {
      expect(covered.has(`PUBLISHED_LITERATURE_BENCHMARKS.${bm.id}`), `Missing benchmark ${bm.id}`).toBe(
        true
      );
    }
    for (const sc of EXPLORE_SCENARIOS) {
      expect(covered.has(`EXPLORE_SCENARIOS.${sc.id}`), `Missing scenario ${sc.id}`).toBe(true);
    }
    for (const inoc of Object.keys(INOCULUM_STARTUP_PROFILES)) {
      expect(covered.has(`INOCULUM_STARTUP_PROFILES.${inoc}`), `Missing inoculum ${inoc}`).toBe(true);
    }
    for (const eq of DOC_EQUATIONS) {
      expect(covered.has(`EQUATION.${eq.id}`), `Missing equation ${eq.id}`).toBe(true);
    }

    // Live runtime keys across SimulationState, CircuitOutputs, DerivedOhmicBreakdown,
    // LossBreakdown, SimulationSnapshot, L2SpatialProfile, LimitingMechanismDiagnosis,
    // StabilizationAssessment, and CustomAnodeProfileRevision
    const l2Config = { ...AIR_CATHODE_MFC_PRESET, fidelity: 'L2' as const, anodeMaterialId: 'carbon-felt', anodeThicknessM: 0.0064 };
    const liveState = createDevelopedReferenceState(l2Config);
    const liveOutputs = evaluateCircuit(liveState, l2Config);
    const liveSnap = buildSnapshot(liveState, l2Config, 'reference');
    const livePol = computePolarizationCurve(liveState, l2Config, 8);
    const livePolAn = analyzePolarizationCurve(liveState, l2Config, livePol);
    const liveDiag = diagnoseLimitingMechanism(l2Config, liveState, liveSnap);
    const liveStab = evaluateStabilization([], l2Config);
    const liveCustomRev = createCustomAnodeProfile(
      ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en')
    );

    for (const k of Object.keys(liveState)) {
      expect(covered.has(`SimulationState.${k}`), `Missing SimulationState.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveOutputs)) {
      expect(covered.has(`CircuitOutputs.${k}`), `Missing CircuitOutputs.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveOutputs.ohmicBreakdown)) {
      expect(covered.has(`DerivedOhmicBreakdown.${k}`), `Missing DerivedOhmicBreakdown.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveOutputs.lossBreakdown)) {
      expect(covered.has(`LossBreakdown.${k}`), `Missing LossBreakdown.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveSnap)) {
      expect(covered.has(`SimulationSnapshot.${k}`), `Missing SimulationSnapshot.${k}`).toBe(true);
    }
    for (const k of Object.keys(livePolAn)) {
      expect(covered.has(`PolarizationAnalysis.${k}`), `Missing PolarizationAnalysis.${k}`).toBe(true);
    }
    expect(liveSnap.l2Profile).not.toBeNull();
    for (const k of Object.keys(liveSnap.l2Profile!)) {
      expect(covered.has(`L2SpatialProfile.${k}`), `Missing L2SpatialProfile.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveDiag)) {
      expect(
        covered.has(`LimitingMechanismDiagnosis.${k}`),
        `Missing LimitingMechanismDiagnosis.${k}`
      ).toBe(true);
    }
    for (const k of Object.keys(liveStab)) {
      expect(covered.has(`StabilizationAssessment.${k}`), `Missing StabilizationAssessment.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveCustomRev)) {
      expect(
        covered.has(`CustomAnodeProfileRevision.${k}`),
        `Missing CustomAnodeProfileRevision.${k}`
      ).toBe(true);
    }

    // Verify dedicated vs grouped coverageGranularity honesty
    const anchorCounts = new Map<string, number>();
    for (const rec of DOC_COVERAGE_MANIFEST) {
      anchorCounts.set(rec.anchorId, (anchorCounts.get(rec.anchorId) ?? 0) + 1);
    }
    const dedicatedCount = DOC_COVERAGE_MANIFEST.filter((r) => r.coverageGranularity === 'dedicated').length;
    const groupedCount = DOC_COVERAGE_MANIFEST.filter((r) => r.coverageGranularity === 'grouped').length;
    expect(dedicatedCount).toBeGreaterThan(80);
    expect(groupedCount).toBeGreaterThan(80);
    for (const rec of DOC_COVERAGE_MANIFEST) {
      const expected =
        (anchorCounts.get(rec.anchorId) ?? 0) === 1 && !rec.anchorId.startsWith('sec-')
          ? 'dedicated'
          : 'grouped';
      expect(rec.coverageGranularity, `Granularity mismatch for ${rec.inventoryId}`).toBe(expected);
    }
  });

  it('renders EVERY DOC_COVERAGE_MANIFEST anchor, dependency link, glossary link, and internal href in EN & PL DOM, and defers worked bundle on cold paint', () => {
    const noop = () => undefined;

    // 1. Cold render MUST NOT synchronously compute live worked bundle
    resetDocsWorkedBundleCacheForTests();
    expect(peekCachedDocsWorkedBundle()).toBeNull();
    const coldHtml = renderToStaticMarkup(
      createElement(ScientificDocsPage, {
        locale: 'en',
        onChangeLocale: noop,
        studioTheme: 'light',
        onChangeTheme: noop,
        onBackToLab: noop,
        buildSha: 'testsha',
        buildTime: '2026-12-20T00:00:00Z',
      })
    );
    expect(peekCachedDocsWorkedBundle()).toBeNull();
    expect(coldHtml).toContain('data-testid="docs-worked-loading"');
    expect(coldHtml).toContain('id="worked-examples"');
    expect(coldHtml).toContain('id="published-benchmarks-comparison"');

    // 2. Full hydrated render in EN and PL
    const bundle = getLiveDocsWorkedBundle();
    const enHtml = renderToStaticMarkup(
      createElement(ScientificDocsPage, {
        locale: 'en',
        onChangeLocale: noop,
        studioTheme: 'light',
        onChangeTheme: noop,
        onBackToLab: noop,
        buildSha: 'testsha',
        buildTime: '2026-12-20T00:00:00Z',
        initialWorkedBundle: bundle,
      })
    );
    const plHtml = renderToStaticMarkup(
      createElement(ScientificDocsPage, {
        locale: 'pl',
        onChangeLocale: noop,
        studioTheme: 'light',
        onChangeTheme: noop,
        onBackToLab: noop,
        buildSha: 'testsha',
        buildTime: '2026-12-20T00:00:00Z',
        initialWorkedBundle: bundle,
      })
    );

    const enIds = extractRenderedDomIds(enHtml);
    const plIds = extractRenderedDomIds(plHtml);
    expect(plIds).toEqual(enIds);

    // Every manifest anchorId MUST exist in rendered DOM
    for (const rec of DOC_COVERAGE_MANIFEST) {
      expect(
        enIds.has(rec.anchorId),
        `Manifest anchorId "${rec.anchorId}" (for ${rec.inventoryId}) is missing from rendered DOM`
      ).toBe(true);
    }

    // Every quantity entry with non-empty dependencies MUST render its dependency block & valid target IDs
    for (const entry of ALL_DOC_QUANTITY_ENTRIES) {
      if (entry.dependencies.length > 0) {
        expect(
          enHtml.includes(`data-testid="docs-deps-${entry.id}"`),
          `Rendered QuantityCard for ${entry.id} is missing docs-deps block`
        ).toBe(true);
      }
      for (const dep of entry.dependencies) {
        expect(
          enIds.has(dep),
          `Dependency anchor "${dep}" on ${entry.id} does not exist in rendered DOM`
        ).toBe(true);
      }
    }

    // Every glossary relatedAnchor MUST exist in rendered DOM
    for (const g of DOC_GLOSSARY) {
      for (const rel of g.relatedAnchors) {
        expect(enIds.has(rel), `Glossary relatedAnchor "${rel}" on ${g.id} missing from DOM`).toBe(true);
      }
    }

    // Every internal href="#..." link emitted in rendered HTML MUST target an existing DOM id
    for (const target of extractInternalHashHrefs(enHtml)) {
      expect(enIds.has(target), `Broken internal href="#${target}" in EN rendered DOM`).toBe(true);
    }
    for (const target of extractInternalHashHrefs(plHtml)) {
      expect(plIds.has(target), `Broken internal href="#${target}" in PL rendered DOM`).toBe(true);
    }

    // Polish comma decimals & key scientific terms in rendered DOM
    expect(plHtml).toContain('2310,4 mW/m²');
    expect(plHtml).toContain('ChZT');
    expect(plHtml).toContain('Spadek w matrycy Δφ_s');
    expect(plHtml).toContain('Poziom modelu');
    expect(plHtml).toContain('nanodrutów');
    expect(enHtml).toContain('2310.4 mW/m²');

    // Catalog subheadings display ONE clean count (never duplicated like "7.5 Separators (4) (4/4)")
    expect(enHtml).toContain(`7.1 Anodes (${ANODE_MATERIALS.length})`);
    expect(enHtml).toContain(`7.2 Cathode materials (${CATHODE_MATERIALS.length})`);
    expect(enHtml).toContain(`7.4 GDLs &amp; Presets (${GDL_CATALOG.length} + ${CATHODE_ASSEMBLY_PRESETS.length})`);
    expect(enHtml).toContain('7.5 Separators (4)');
    expect(enHtml).toContain('7.6 Microbes (16)');
    expect(plHtml).toContain(`7.1 Anody (${ANODE_MATERIALS.length})`);
    expect(plHtml).toContain(`7.2 Materiały katody (${CATHODE_MATERIALS.length})`);
    expect(plHtml).toContain('7.5 Separatory (4)');
    expect(plHtml).toContain('7.6 Mikroorganizmy (16)');
    expect(enHtml).not.toMatch(/7\.\d[^<]*\)\s*\(/);
    expect(plHtml).not.toMatch(/7\.\d[^<]*\)\s*\(/);

    // Wave 2 new anchors & ceramic MacMullin / bare cathode / resistance semantics present in DOM
    for (const reqId of [
      'cat-anode-carbon-foam',
      'cat-cathode-bare-carbon-felt',
      'cat-preset-hcell-bare-carbon-felt-submerged',
      'out-internal-resistance-definitions',
      'gloss-internal-resistances',
      'bib-winfield2013',
      'bib-asensio2017',
      'bib-carvalho2023',
      'bib-paitier2022',
    ] as const) {
      expect(enIds.has(reqId), `Missing expected Wave 2 DOM anchor #${reqId}`).toBe(true);
    }
    expect(enHtml).toContain('568.2');
    expect(plHtml).toContain('568,2');
    expect(formatCatalogSubheading('7.5', 'Separators (4)', 4, 4)).toBe('7.5 Separators (4)');
    expect(formatCatalogSubheading('7.5', 'Separators (4)', 2, 4)).toBe('7.5 Separators (2/4)');
    expect(formatCatalogSubheading('7.3', 'Treatments (7 + 4 unwired)', 4, 11)).toBe(
      '7.3 Treatments (4/11)'
    );
  });

  it('has unique anchors, valid bibliography references, valid defect issue links, and existing source files', () => {
    const allIds = [
      ...ALL_DOC_QUANTITY_ENTRIES.map((e) => e.id),
      ...DOC_EQUATIONS.map((e) => e.id),
      ...DOC_GLOSSARY.map((g) => g.id),
      ...DOC_VALIDATION_PROTOCOLS.map((p) => p.id),
      ...DOC_BIBLIOGRAPHY.map((b) => `bib-${b.id}`),
      ...DOC_DEFECTS.map((d) => `defect-${d.issueNumber}`),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);

    const defectNums = new Set(DOC_DEFECTS.map((d) => d.issueNumber));

    for (const e of ALL_DOC_QUANTITY_ENTRIES) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, e.sourceLocator.file)),
        `Missing source file ${e.sourceLocator.file} for ${e.id}`
      ).toBe(true);
      for (const cid of e.citationIds) {
        expect(DOC_BIBLIOGRAPHY_BY_ID.has(cid), `Unknown citation ${cid} on ${e.id}`).toBe(true);
      }
      for (const num of e.relatedDefectIssues ?? []) {
        expect(defectNums.has(num), `Unknown defect #${num} on ${e.id}`).toBe(true);
      }
    }

    for (const eq of DOC_EQUATIONS) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, eq.sourceLocator.file)),
        `Missing source file ${eq.sourceLocator.file} for ${eq.id}`
      ).toBe(true);
      for (const cid of eq.citationIds) {
        expect(DOC_BIBLIOGRAPHY_BY_ID.has(cid), `Unknown citation ${cid} on ${eq.id}`).toBe(true);
      }
      for (const num of eq.relatedDefectIssues ?? []) {
        expect(defectNums.has(num), `Unknown defect #${num} on ${eq.id}`).toBe(true);
      }
    }

    for (const rec of DOC_COVERAGE_MANIFEST) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, rec.sourceFile)),
        `Missing manifest sourceFile ${rec.sourceFile}`
      ).toBe(true);
    }

    for (const def of DOC_DEFECTS) {
      for (const f of def.fileLocators) {
        expect(fs.existsSync(path.join(REPO_ROOT, f)), `Missing defect file ${f}`).toBe(true);
      }
    }
  });

  it('enforces machine-checked equation, constant, catalog & bibliography parity against canonical implementation (#9 & #56/#57)', () => {
    expect(DOC_PHYSICAL_CONSTANT_ENTRIES.length).toBe(Object.keys(PHYSICAL_CONSTANTS).length);
    // All 4 feed substrates in SUBSTRATE_THERMODYNAMICS + INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS (#27)
    expect(DOC_THERMO_ENTRIES.length).toBe(Object.keys(SUBSTRATE_THERMODYNAMICS).length + 1);
    expect(DOC_THERMO_ENTRIES.some((e) => e.id === 'thermo-lactate_to_acetate_4e')).toBe(true);
    expect(DOC_RESEARCH_OVERRIDE_ENTRIES.length).toBe(Object.keys(RESEARCH_OVERRIDE_SPECS).length);

    for (const entry of DOC_RESEARCH_OVERRIDE_ENTRIES) {
      const pathKey = entry.inventoryKey.replace(
        'RESEARCH_OVERRIDE_SPECS.',
        ''
      ) as keyof typeof RESEARCH_OVERRIDE_SPECS;
      const spec = RESEARCH_OVERRIDE_SPECS[pathKey];
      expect(entry.canonicalUnit).toBe(spec.unit);
    }

    const eqById = new Map(DOC_EQUATIONS.map((e) => [e.id, e]));
    const eqText = (id: string) => {
      const eq = eqById.get(id);
      expect(eq, `Missing equation ${id}`).toBeDefined();
      return [
        ...eq!.formulaLines,
        eq!.derivationAndRationale.en,
        eq!.derivationAndRationale.pl,
        eq!.signConvention.en,
        eq!.boundaryAndInitialConditions.en,
        eq!.numericalMethod.en,
        eq!.sourceLocator.symbol,
        ...(eq!.symbolDefinitions.map((s) => `${s.symbol} ${s.meaning.en}`)),
      ].join('\n');
    };

    // Eq. 2: E_rev floor at 0 V + Buck/Tetens water vapor formula
    const eq2 = eqText('eq-nernst');
    expect(eq2).toContain('max(0,');
    expect(eq2).toContain('611.21');
    const pSat25 = GasLiquidTransport.waterVaporPressurePa(298.15);
    const buck25 = 611.21 * Math.exp((18.678 - 25 / 234.5) * (25 / (257.14 + 25)));
    expect(pSat25).toBeCloseTo(buck25, 6);

    // Eq. 4: porous ceramic MacMullin law & reconciled ASR_ref = 0.0568 Ω·m²
    const eq4 = eqText('eq-separator');
    expect(eq4).toContain('L · τ / (ε · σ_eff(T))');
    expect(eq4).toContain('0.0568');
    expect(eq4).toContain('porous_electrolyte');
    const ceramicMem = MEMBRANE_MATERIALS.find((m) => m.id === 'ceramic-terracotta');
    expect(ceramicMem?.areaSpecificResistanceOhmM2.value).toBeCloseTo(
      (4.0e-3 * 2.5) / (0.22 * 0.8),
      9
    );
    const ceramicResolved = resolveMembraneSeparator({
      ...AIR_CATHODE_MFC_PRESET,
      membraneMaterialId: 'ceramic-terracotta',
    });
    expect(ceramicResolved.conductionMechanism).toBe('porous_electrolyte');

    // Eq. 5: exact 1.0 mm minimum liquid gap (no silent 3 mm floor) & distinct R_Ω / R_app / R_diff / R_an,porous
    const eq5 = eqText('eq-ohmic-breakdown');
    expect(MIN_SUPPORTED_LIQUID_GAP_M).toBe(0.001);
    expect(eq5).toContain('0.001 m');
    expect(eq5).toContain('fixed_depth_electrode_overlap');
    expect(eq5).toContain('R_app');
    expect(eq5).toContain('R_diff');
    expect(eq5).not.toContain('max(0.003 m');

    // Eq. 6: GDL O2 transport — H_cc * R_gas (NEVER R_gas / H_cc), (1 - s_w)^2.5, R_liq, Henry constants, s_w values, 0.70 flooding
    const eq6 = eqText('eq-gdl-transport');
    expect(eq6).toContain('H_cc · R_gas');
    expect(eq6).not.toContain('R_gas / H_cc');
    expect(eq6).toContain('(1 − s_w)^2.5');
    expect(eq6).toContain('0.35 · s_w²');
    expect(eq6).toContain('1.246×10⁻⁵');
    expect(eq6).toContain('1500');
    expect(eq6).toContain('0.70');
    expect(eq6).not.toContain('millingtonQuirkEffectiveDiffusivity');
    const hcc25 = GasLiquidTransport.henryDimensionlessO2(298.15);
    expect(hcc25).toBeCloseTo(1.246e-5 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15, 9);
    const gdl0 = GDL_CATALOG.find((g) => g.id === 'ptfe-0dl');
    const gdl4 = GDL_CATALOG.find((g) => g.id === 'ptfe-4dl');
    expect(gdl0?.defaultWaterSaturation.value).toBeCloseTo(0.10, 6);
    expect(gdl4?.defaultWaterSaturation.value).toBeCloseTo(0.12, 6);
    expect(eq6).toContain('0.10');
    expect(eq6).toContain('0.12');

    // Eq. 7: Butler-Volmer — η_conc,c uses α_c·F, parallel support+catalyst BV, Pt/C L_half = 0.15 mg/cm², anode i_0 formula omits f_Monod(S)
    const eq7 = eqText('eq-butler-volmer');
    const eq7Formulas = eqById.get('eq-butler-volmer')!.formulaLines.join('\n');
    expect(eq7).toContain('α_c · F');
    expect(eq7).not.toContain('RT / (4F)');
    expect(eq7).toContain('min(0.999');
    expect(eq7).toContain('j_sup');
    expect(eq7).toContain('0.15 mg/cm²');
    expect(eq7).toContain('18.0');
    expect(eq7Formulas).not.toContain('f_Monod(S)');
    const ptc = CATHODE_MATERIALS.find((c) => c.id === 'pt-c');
    expect(ptc?.utilizationHalfLoadingMgPerCm2?.value).toBeCloseTo(0.15, 6);

    // Eq. 8: 0.999 plateau fraction
    expect(eqText('eq-l1-operating-point')).toContain('0.999');

    // Eq. 9: growth headroom h_grow + partial startup ~28 µm
    const eq9 = eqText('eq-biofilm-ode');
    expect(eq9).toContain('Growth headroom');
    expect(eq9).toContain('h_grow');
    const partialThicknessUm =
      ((INOCULUM_STARTUP_PROFILES.partial.attachedActiveBiofilmKgPerM2 +
        INOCULUM_STARTUP_PROFILES.partial.attachedInactiveBiofilmKgPerM2) /
        PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3) *
      1e6;
    expect(Math.round(partialThicknessUm)).toBe(28);
    expect(eq9).toContain('28 µm');

    // Eq. 10: stabilization criteria matching DEFAULT_STABILIZATION_CRITERIA
    const eq10 = eqText('eq-stabilization');
    expect(DEFAULT_STABILIZATION_CRITERIA.minHours).toBe(48);
    expect(DEFAULT_STABILIZATION_CRITERIA.windowHours).toBe(24);
    expect(DEFAULT_STABILIZATION_CRITERIA.maxVoltageDriftPct).toBe(1.0);
    expect(DEFAULT_STABILIZATION_CRITERIA.maxBiomassDriftPct).toBe(1.0);
    expect(eq10).toContain('48 h');
    expect(eq10).toContain('24 h');
    expect(eq10).toContain('1.0%');

    // Eq. 11: L2 FVM — ∫w(x)dx = 1, spine floor(N/2), edge_frame 0.65·σ_eff, scavenging 1.6e-7, 4-term anode decomposition & solid-volume-conserving compression
    const eq11 = eqText('eq-l2-fvm');
    expect(eq11).toContain('∫_0^{L_a} w(x) dx = 1');
    expect(eq11).toContain('floor(N/2)');
    expect(eq11).toContain('0.65·σ_eff');
    expect(eq11).toContain('1.6×10⁻⁷');
    expect(eq11).toContain('λ = 0.75');
    expect(eq11).toContain('R_an,porous');
    expect(L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S).toBe(1.6e-7);

    // Eq. 12: 48 (L1) / 20 (L2) loads on [1 Ω, 1 MΩ] + golden-section + peakStatus guard
    const eq12 = eqText('eq-limiting-diagnosis');
    expect(EXTERNAL_LOAD_MIN_OHM).toBe(1);
    expect(EXTERNAL_LOAD_MAX_OHM).toBe(1_000_000);
    expect(eq12).toContain('48');
    expect(eq12).toContain('20');
    expect(eq12).toContain('1 MΩ');
    expect(eq12).toContain('peakStatus');
    expect(eq12).toContain('unresolved_upper_bound');
    expect(eq12.toLowerCase()).toContain('golden-section');

    // Eq. 13: linear triangular LHS only, N in [32, 160]
    const eq13 = eqText('eq-uncertainty-lhs');
    expect(eq13).toContain('[32, 160]');
    expect(eq13.toLowerCase()).toContain('strictly linear');
    expect(eq13.toLowerCase()).toContain('no log-triangular');

    // Eq. 14: calibration residual sign r_i = predicted - observed
    const eq14 = eqText('eq-calibration-wls');
    expect(eq14).toContain('y_pred,i − y_obs,i');
    expect(eq14).toContain('predicted − observed');

    // Bibliography & catalog audit freshness (#56 + #9)
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('ahn2013')?.title).toBe(
      'Altering Anode Thickness to Improve Power Production in Microbial Fuel Cells with Different Electrode Distances'
    );
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('ahn2013')?.venue).toContain('27(1):271–276');

    const chengBib = DOC_BIBLIOGRAPHY_BY_ID.get('cheng2006_gdl');
    const chengBm = PUBLISHED_LITERATURE_BENCHMARKS.find((b) => b.id === 'cheng2006_ptfe_dl');
    expect(chengBib?.locator.en).toContain('19.1%');
    expect(chengBib?.locator.en).toContain('32.0%');
    expect(chengBm?.conditions.find((c) => c.conditionId === 'ptfe_0dl')?.reportedCePct).toBeCloseTo(
      19.1,
      4
    );
    expect(chengBm?.conditions.find((c) => c.conditionId === 'ptfe_4dl')?.reportedCePct).toBeCloseTo(
      32.0,
      4
    );

    const acCathode = CATHODE_MATERIALS.find((c) => c.id === 'activated-carbon');
    expect(acCathode?.referenceLoadingMgPerCm2.value).toBe(30);
    expect(acCathode?.validLoadingRangeMgPerCm2).toEqual([5, 50]);
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('dong2012')?.conversionOrDerivation.en).toContain('30 mg/cm²');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('dong2012')?.conversionOrDerivation.en).toContain('[5, 50]');

    // Post-#56 primary source verification records
    const cmiMem = MEMBRANE_MATERIALS.find((m) => m.id === 'ultrex-cmi7000');
    expect(cmiMem?.oxygenPermeabilityMPerS.value).toBeCloseTo(0.94e-6, 12);
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('kim2007')?.verification).toBe('source_verified');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('volkov2021')?.verification).toBe('source_verified');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('huggins2014_conflict')?.doi).toBe('10.1016/j.biortech.2014.01.058');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('roche2010_conflict')?.doi).toBe('10.1007/s10800-009-9957-4');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('pani_cnt_pending')?.doi).toBe('10.1002/smll.202304754');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('dollhopf2000')?.authors).toContain('Dollhopf');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('zhao2017_unverified')?.verification).toBe('not_checked_inaccessible');

    // Wave 2 primary citations (#60, #61, #62, #63)
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('winfield2013')?.doi).toBe('10.1007/s00449-013-0967-6');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('winfield2013')?.verification).toBe('abstract_or_index_only');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('asensio2017')?.doi).toBe('10.1016/j.jelechem.2016.12.045');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('asensio2017')?.verification).toBe('abstract_or_index_only');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('carvalho2023')?.doi).toBe('10.3390/en16104238');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('carvalho2023')?.verification).toBe('abstract_or_index_only');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('paitier2022')?.doi).toBe('10.3390/molecules27072245');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('paitier2022')?.verification).toBe('abstract_or_index_only');

    // Carbon felt thickness range [0.5, 30] mm matches ANODE_MATERIALS
    expect(resolveAnodeThicknessDomain('carbon-felt').adjustableRangeM).toEqual([0.0005, 0.03]);

    // validateConfig domain bounds match documented bounds (T in [273.15, 343.15], pH in [2, 12], sigma > 0)
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, temperatureK: 273.15 }).valid).toBe(true);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, temperatureK: 272.0 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, temperatureK: 343.15 }).valid).toBe(true);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, temperatureK: 344.0 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, ph: 2.0 }).valid).toBe(true);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, ph: 1.9 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, ph: 12.0 }).valid).toBe(true);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, ph: 12.1 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, electrolyteConductivitySPerM: 0 }).valid).toBe(false);

    // Defects accurately reflect resolved (#56, #57, #50, #51, #52, #53, #54, #48) vs open (#43, #44, #26, #27, #25)
    const defectByIssue = new Map(DOC_DEFECTS.map((d) => [d.issueNumber, d]));
    for (const openNum of [43, 44, 26, 27, 25]) {
      expect(defectByIssue.get(openNum)?.resolutionState).toBe('open');
    }
    for (const resolvedNum of [56, 57, 50, 51, 52, 53, 54, 48]) {
      expect(defectByIssue.get(resolvedNum)?.resolutionState).toBe('resolved');
    }
  });

  it('independently verifies representative equations, live worked examples, L2 4-term decomposition, and edge/fallback cases', () => {
    const bundle = getLiveDocsWorkedBundle();
    expect(bundle.examples).toHaveLength(4);
    expect(bundle.benchmarks).toHaveLength(PUBLISHED_LITERATURE_BENCHMARKS.length);

    const [airL1, airL2, hcellL1, l0Matched] = bundle.examples;

    // L0 exact hand calculation: E_oc = 0.76 V, R_int = R_ext = 25 Ω, A_a = 0.0025 m²
    expect(l0Matched.snapshot.outputs.currentA).toBeCloseTo(0.76 / 50, 12);
    expect(l0Matched.snapshot.outputs.voltageV).toBeCloseTo(0.38, 12);
    expect(l0Matched.snapshot.outputs.powerW).toBeCloseTo(0.38 * (0.76 / 50), 12);
    expect(l0Matched.snapshot.powerDensityMWPerM2).toBeCloseTo(((0.38 * 0.0152) / 0.0025) * 1000, 6);
    expect(l0Matched.snapshot.l2Profile).toBeNull();

    // L1 & L2 conservation invariants
    for (const ex of [airL1, airL2, hcellL1]) {
      expect(ex.powerIdentityResidualW).toBeLessThan(1e-9);
      expect(Math.abs(ex.voltageResidualV)).toBeLessThan(1e-6);
      expect(ex.cePlusYieldSum).toBeLessThanOrEqual(1.000001);
      expect(ex.snapshot.powerDensityMWPerM2).toBeGreaterThan(0);
    }
    expect(airL1.snapshot.l2Profile).toBeNull();
    expect(hcellL1.snapshot.l2Profile).toBeNull();
    expect(airL2.snapshot.l2Profile).not.toBeNull();
    expect(airL2.snapshot.l2Profile?.meshNodes).toBe(40);
    expect(airL2.snapshot.l2Profile?.converged).toBe(true);

    // #57 exact L2 4-term anode overpotential decomposition identity
    const l2Out = airL2.snapshot.outputs;
    const sum4 =
      l2Out.anodeBvActivationLossV +
      l2Out.anodePorousMatrixOhmicLossV +
      l2Out.anodePorousIonicLossV +
      l2Out.anodePoreConcentrationLossV;
    expect(sum4).toBeCloseTo(l2Out.anodeTotalOverpotentialV, 12);
    expect(l2Out.anodeTotalOverpotentialV).toBeCloseTo(l2Out.anodeActivationLossV, 12);
    expect(l2Out.activationLossV).toBeCloseTo(
      l2Out.anodeBvActivationLossV + l2Out.cathodeActivationLossV,
      12
    );

    // Independent Nernst & Ag/AgCl verification
    expect(anodeEquilibriumPotentialSheV('acetate', 298.15, 7.0, 1.0)).toBeCloseTo(-0.296, 6);
    expect(anodeEquilibriumPotentialSheV('lactate', 298.15, 7.0, 1.0)).toBeCloseTo(-0.335, 6);
    expect(agAgClPotentialVsSheV(298.15)).toBeCloseTo(0.197, 6);
    expect(agAgClPotentialVsSheV(308.15)).toBeCloseTo(0.197 - 0.0066, 6);

    const pO2AirPa = 0.2095 * PHYSICAL_CONSTANTS.STANDARD_ATM_PA;
    const ph7 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 7.0,
      catholytePh: 7.0,
      codKgPerM3: 1.0,
      pO2Pa: pO2AirPa,
      substrateType: 'acetate',
    });
    const ph8 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 8.0,
      catholytePh: 8.0,
      codKgPerM3: 1.0,
      pO2Pa: pO2AirPa,
      substrateType: 'acetate',
    });
    // Independent hand calculation of single-chamber pH 7 -> 8 EMF shift including Harned & Davis (1943) carbonate & acetate speciation
    const pKa1_25 = 3404.71 / 298.15 + 0.032786 * 298.15 - 14.8435;
    const pKa2_25 = 2902.39 / 298.15 + 0.02379 * 298.15 - 6.498;
    const alpha1 = (ph: number) => 1 / (1 + Math.pow(10, pKa1_25 - ph) + Math.pow(10, ph - pKa2_25));
    const alphaAc = (ph: number) => 1 / (1 + Math.pow(10, 4.756 - ph));
    const rtOver8FMv = ((PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15) / (8 * PHYSICAL_CONSTANTS.FARADAY)) * 1000;
    const bareBicarbShiftMv =
      ((9 / 8 - 1) * Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15 * 1000) /
      PHYSICAL_CONSTANTS.FARADAY;
    const expectedSpeciatedShiftMv =
      bareBicarbShiftMv -
      rtOver8FMv * (2 * Math.log(alpha1(8.0) / alpha1(7.0)) - Math.log(alphaAc(8.0) / alphaAc(7.0)));
    expect((ph8.thermodynamicEmfV - ph7.thermodynamicEmfV) * 1000).toBeCloseTo(
      expectedSpeciatedShiftMv,
      6
    );

    // Independent Tafel slope check (n_rds = 1)
    const handTafel25 =
      (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15 * 1000) /
      (0.5 * PHYSICAL_CONSTANTS.FARADAY);
    expect(deriveTafelSlopeMvPerDecade(0.5, 298.15)).toBeCloseTo(handTafel25, 6);

    // Independent separator thickness law & ohmic contact check
    const nafionCat = MEMBRANE_MATERIALS.find((m) => m.id === 'nafion-117');
    const ceramicCat = MEMBRANE_MATERIALS.find((m) => m.id === 'ceramic-terracotta');
    expect(nafionCat?.thickness.scaling?.adjustableRangeM).toEqual([51e-6, 183e-6]);
    expect(ceramicCat?.thickness.scaling?.adjustableRangeM).toEqual([3.0e-3, 8.5e-3]);

    const sep117 = resolveMembraneSeparator({
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: 183e-6,
    });
    const sep115 = resolveMembraneSeparator({
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: 127e-6,
    });
    expect(sep115.asr25COhmM2).toBeCloseTo(
      sep117.asr25COhmM2 * (0.96 + 0.04 * (127 / 183)),
      9
    );
    expect(sep115.oxygenTransferMPerS).toBeCloseTo(
      (sep117.oxygenTransferMPerS ?? 0) * (183 / 127),
      12
    );
    expect(airL1.rContactsOhm).toBe(8);
    expect(hcellL1.rContactsOhm).toBe(12);

    // Edge / fallback / unknown cases
    const glucoseMixed = resolveAnodeElectrodeCouple({
      ...AIR_CATHODE_MFC_PRESET,
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'glucose',
    });
    expect(glucoseMixed.couple).toBe('acetate');
    expect(glucoseMixed.fermentationMediated).toBe(true);

    const glucoseRhodo = resolveAnodeElectrodeCouple({
      ...AIR_CATHODE_MFC_PRESET,
      microbeId: 'rhodoferax_ferrireducens_t118',
      substrateType: 'glucose',
    });
    expect(glucoseRhodo.couple).toBe('glucose');
    expect(glucoseRhodo.fermentationMediated).toBe(false);

    const zeroCodState = { ...createDevelopedReferenceState(AIR_CATHODE_MFC_PRESET), codKgPerM3: 0 };
    const zeroSnap = buildSnapshot(zeroCodState, AIR_CATHODE_MFC_PRESET, 'reference');
    expect(zeroSnap.warnings).toContain('substrate_depleted_nernst_floor');

    for (const m of MICROBE_CATALOG) {
      expect(m.maxSpecificGrowthRatePerS.status).toBe('unknown');
      expect(m.maxSpecificGrowthRatePerS.value).toBeNull();
    }
  });

  it('handles malformed hashes safely, filters catalogs without false empty state, builds canonical permalinks & reports honest clipboard failures', async () => {
    // Malformed percent-encoding NEVER throws URIError
    expect(() => safeDecodeAnchor('#%E0%A4%A')).not.toThrow();
    expect(safeDecodeAnchor('#%E0%A4%A')).toBe('%E0%A4%A');
    expect(safeDecodeAnchor('#eq-l2-fvm')).toBe('eq-l2-fvm');
    expect(safeDecodeAnchor('#param-pH%20test')).toBe('param-pH test');
    expect(safeDecodeAnchor('')).toBeNull();
    expect(safeDecodeAnchor('#')).toBeNull();

    // Unified search & facet filtering across quantities, equations, AND catalogs
    const biocharHit = filterDocsIndex({
      searchQuery: 'biochar',
      provFilter: 'all',
      verifFilter: 'all',
      fidelityFilter: 'all',
      topologyFilter: 'all',
    });
    expect(biocharHit.catalogResult.anodes.some((a) => a.id === 'biochar')).toBe(true);
    expect(biocharHit.catalogShown).toBeGreaterThan(0);
    expect(biocharHit.totalShown).toBeGreaterThan(0);

    const emptyHit = filterDocsIndex({
      searchQuery: 'zzzz-impossible-token-987654',
      provFilter: 'all',
      verifFilter: 'all',
      fidelityFilter: 'all',
      topologyFilter: 'all',
    });
    expect(emptyHit.totalShown).toBe(0);

    const l0Hit = filterDocsIndex({
      searchQuery: '',
      provFilter: 'all',
      verifFilter: 'all',
      fidelityFilter: 'L0',
      topologyFilter: 'all',
    });
    expect(l0Hit.catalogShown).toBe(0);
    expect(l0Hit.filteredGlossary).toHaveLength(0);
    expect(l0Hit.filteredBibliography).toHaveLength(0);
    expect(l0Hit.filteredDefects).toHaveLength(0);
    expect(l0Hit.filteredEquations.some((e) => e.id === 'eq-l0-circuit')).toBe(true);
    expect(l0Hit.totalShown).toBeGreaterThan(0);

    // Impossible facet combination with empty search MUST yield totalShown === 0 (never masked by glossary/bibliography)
    const impossibleFacetHit = filterDocsIndex({
      searchQuery: '',
      provFilter: 'unknown',
      verifFilter: 'all',
      fidelityFilter: 'L0',
      topologyFilter: 'all',
    });
    expect(impossibleFacetHit.filteredEntries).toHaveLength(0);
    expect(impossibleFacetHit.filteredEquations).toHaveLength(0);
    expect(impossibleFacetHit.catalogShown).toBe(0);
    expect(impossibleFacetHit.filteredGlossary).toHaveLength(0);
    expect(impossibleFacetHit.filteredBibliography).toHaveLength(0);
    expect(impossibleFacetHit.filteredDefects).toHaveLength(0);
    expect(impossibleFacetHit.totalShown).toBe(0);

    // Verification facet stays consistent with empty AND non-empty queries
    const unverifiedHit = filterDocsIndex({
      searchQuery: '',
      provFilter: 'all',
      verifFilter: 'not_checked_inaccessible',
      fidelityFilter: 'all',
      topologyFilter: 'all',
    });
    expect(unverifiedHit.catalogResult.anodes.some((a) => a.id === 'pedot-pss')).toBe(true);
    expect(unverifiedHit.filteredBibliography.some((b) => b.id === 'zhao2017_unverified')).toBe(true);
    expect(unverifiedHit.filteredGlossary).toHaveLength(0);
    expect(unverifiedHit.filteredDefects).toHaveLength(0);

    const openDefectsHit = filterDocsIndex({
      searchQuery: '',
      provFilter: 'all',
      verifFilter: 'known_implementation_defect',
      fidelityFilter: 'all',
      topologyFilter: 'all',
    });
    expect(openDefectsHit.filteredDefects.every((d) => d.resolutionState === 'open')).toBe(true);
    expect(openDefectsHit.filteredDefects.length).toBeGreaterThan(0);
    expect(openDefectsHit.filteredGlossary).toHaveLength(0);

    // Canonical locale-aware permalink builder
    expect(
      buildCanonicalDocsAnchorUrl(
        'eq-l2-fvm',
        'pl',
        'https://mfc-lab.roleplayingtech.com/docs/?lang=en#sec-overview'
      )
    ).toBe('https://mfc-lab.roleplayingtech.com/docs/?lang=pl#eq-l2-fvm');
    expect(
      buildCanonicalDocsAnchorUrl('param-ph', 'en', 'http://127.0.0.1:4173/?mode=docs')
    ).toBe('http://127.0.0.1:4173/docs/?lang=en#param-ph');

    // Honest clipboard reporting on unavailable / rejected / resolved clipboard API
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    expect(await copyTextToClipboard('https://mfc-lab.roleplayingtech.com/docs/#eq-l2-fvm')).toBe(
      false
    );

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: vi.fn().mockRejectedValue(new Error('Permission denied')),
        },
      },
    });
    expect(await copyTextToClipboard('https://mfc-lab.roleplayingtech.com/docs/#eq-l2-fvm')).toBe(
      false
    );

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: vi.fn().mockResolvedValue(undefined),
        },
      },
    });
    expect(await copyTextToClipboard('https://mfc-lab.roleplayingtech.com/docs/#eq-l2-fvm')).toBe(
      true
    );

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: origNav,
    });
  });

  it('enforces 100% PL/EN key parity and Polish scientific terminology rules across all docs copy', () => {
    const enKeys = collectKeys(DOCS_I18N.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(DOCS_I18N.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(100);

    const plUiStrings = collectStrings(
      DOCS_I18N.pl as unknown as Record<string, unknown>,
      'docsI18n.pl'
    );
    const plContentStrings: Array<{ path: string; value: string }> = [
      ...plUiStrings,
      ...ALL_DOC_QUANTITY_ENTRIES.map((e) => ({
        path: `entry.${e.id}.pl`,
        value: `${e.name.pl} ${e.meaning.pl} ${e.nominalOrFormula.pl} ${e.effectiveVsNominal.pl} ${e.limitations.pl}`,
      })),
      ...DOC_EQUATIONS.map((eq) => ({
        path: `eq.${eq.id}.pl`,
        value: `${eq.title.pl} ${eq.derivationAndRationale.pl} ${eq.numericalMethod.pl} ${eq.boundaryAndInitialConditions.pl}`,
      })),
      ...DOC_GLOSSARY.map((g) => ({
        path: `glossary.${g.id}.pl`,
        value: `${g.term.pl} ${g.definition.pl}`,
      })),
      ...DOC_DEFECTS.map((d) => ({
        path: `defect.${d.issueNumber}.pl`,
        value: `${d.title.pl} ${d.statusNote.pl}`,
      })),
      ...DOC_VALIDATION_PROTOCOLS.map((p) => ({
        path: `protocol.${p.id}.pl`,
        value: `${p.title.pl} ${p.objective.pl} ${p.controlledVariables.pl} ${p.observablesAndUnits.pl} ${p.acceptanceCriteria.pl}`,
      })),
      ...METHODOLOGY_LEVEL_GUIDES.flatMap((g) => [
        {
          path: `methodology.${g.fidelity}.pl`,
          value: `${g.badge.pl} ${g.tabLabel.pl} ${g.tabSubtitle.pl} ${g.title.pl} ${g.subtitle.pl} ${g.exampleNote.pl} ${g.includesPhysics.map((i) => i.pl).join(' ')} ${g.approximations.map((a) => a.pl).join(' ')}`,
        },
        ...g.steps.map((st) => ({
          path: `methodology.${st.id}.pl`,
          value: `${st.title.pl} ${st.shortLabel.pl} ${st.whatIsCalculated.pl} ${st.assumptionsNote.pl} ${st.paramOrigins.map((p) => `${p.name.pl} ${p.value.pl} ${p.originDetail.pl}`).join(' ')}`,
        })),
      ]),
    ];

    const forbiddenPolish: ReadonlyArray<{ label: string; rx: RegExp }> = [
      { label: 'Spadek stały', rx: /Spadek stały/i },
      { label: 'Mediary', rx: /\bMediary\b/i },
      { label: 'dwu-elektronowej', rx: /dwu-elektronowej/i },
      { label: 'elektrogeniczny', rx: /elektrogeniczn/i },
      { label: 'nanoprzewody', rx: /nanoprzewod/i },
      { label: 'Rozstrzelony', rx: /Rozstrzelon/i },
      { label: 'wierność modelu', rx: /wiernoś/i },
    ];

    for (const { path: p, value } of plContentStrings) {
      for (const { label, rx } of forbiddenPolish) {
        expect(value, `${p} matched forbidden Polish term: ${label}`).not.toMatch(rx);
      }
    }

    expect(DOCS_I18N.pl.filterFidelityLabel).toBe('Poziom modelu');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-cod')?.term.pl).toContain('ChZT');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-eet')?.definition.pl).toContain('nanodrutów');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-matrix-drop')?.term.pl).toContain(
      'Spadek w matrycy Δφ_s'
    );
  });

  it('validates step-by-step methodology walkthroughs for L0/L1/L2, Nernst parameter origins, and level-only filtering', () => {
    expect(METHODOLOGY_LEVEL_GUIDES.map((g) => g.fidelity)).toEqual(['L0', 'L1', 'L2']);

    const defectNums = new Set(DOC_DEFECTS.map((d) => d.issueNumber));
    const stepIds = new Set<string>();
    for (const guide of METHODOLOGY_LEVEL_GUIDES) {
      expect(guide.includesPhysics.length).toBeGreaterThanOrEqual(3);
      expect(guide.approximations.length).toBeGreaterThanOrEqual(3);
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      for (const st of guide.steps) {
        expect(stepIds.has(st.id)).toBe(false);
        stepIds.add(st.id);
        expect(st.fidelity).toBe(guide.fidelity);
        expect(fs.existsSync(path.join(REPO_ROOT, st.codeLocator.file))).toBe(true);
        expect(st.paramOrigins.length).toBeGreaterThan(0);
        for (const p of st.paramOrigins) {
          if (p.citationId) {
            expect(DOC_BIBLIOGRAPHY_BY_ID.has(p.citationId)).toBe(true);
          }
          if (p.defectIssue) {
            expect(defectNums.has(p.defectIssue)).toBe(true);
          }
        }
      }
    }

    // L1 Step 1 must walk through the Nernst equation with explicit user/literature/constant/assumption origins
    const l1Guide = METHODOLOGY_LEVEL_GUIDES.find((g) => g.fidelity === 'L1')!;
    const nernstStep = l1Guide.steps[0];
    expect(nernstStep.id).toBe('step-l1-1');
    expect(nernstStep.title.pl.toLowerCase()).toContain('nernst');
    const sourceKinds = new Set(nernstStep.paramOrigins.map((p) => p.sourceKind));
    expect(sourceKinds.has('physical_constant')).toBe(true);
    expect(sourceKinds.has('user_control')).toBe(true);
    expect(sourceKinds.has('literature')).toBe(true);
    expect(sourceKinds.has('model_assumption')).toBe(true);

    // Level-only filtering isolates each modeling tier cleanly
    expect(filterMethodologyGuides('L0', '').map((g) => g.fidelity)).toEqual(['L0']);
    expect(filterMethodologyGuides('L1', '').map((g) => g.fidelity)).toEqual(['L1']);
    expect(filterMethodologyGuides('L2', '').map((g) => g.fidelity)).toEqual(['L2']);
    expect(filterMethodologyGuides('all', 'nernst').some((g) => g.fidelity === 'L1')).toBe(true);
  });

  it('renders mathematical formulas with true subscripts, stacked fractions, radical overbars, and CSP-safe HTML', () => {
    // 1. Subscripts: D_eff,gdl must render <sub> instead of literal underscore
    const subHtml = renderToStaticMarkup(createElement(MathInline, { text: 'D_eff,gdl', locale: 'pl' }));
    expect(subHtml).toContain('<sub class="math-sub">');
    expect(subHtml).toContain('eff,gdl');
    expect(subHtml).not.toContain('D_eff');

    // 2. Stacked fraction & square root with overbar: R_elec = (f_bridge · d_ac) / (σ_eff(T) · √(A_a · A_c))
    const ohmicHtml = renderToStaticMarkup(
      createElement(MathFormulaBlock, {
        lines: ['R_elec = (f_bridge · d_ac) / (σ_eff(T) · √(A_a · A_c))'],
        locale: 'pl',
      })
    );
    expect(ohmicHtml).toContain('class="math-frac"');
    expect(ohmicHtml).toContain('class="math-num"');
    expect(ohmicHtml).toContain('class="math-den"');
    expect(ohmicHtml).toContain('class="math-sqrt"');
    expect(ohmicHtml).toContain('class="math-radicand"');
    expect(ohmicHtml).toContain('<sub class="math-sub">');
    expect(ohmicHtml).not.toContain('style=');

    // 3. Nernst equation with stacked degree+subscript (E°_an), stacked fractions & PL decimal commas
    const nernstHtml = renderToStaticMarkup(
      createElement(MathFormulaBlock, {
        lines: [
          'E_an,eq = E°_an(T) − (m/n)·(ln(10)·R·T/F)·pH_a − (R·T/(n·F))·[ln(Q_ref) + ln(max(S, S_floor)/S_ref)]',
          'D_eff,gdl = D_O2,air(T) · (ε_gdl / τ_gdl) · (1 − s_w)^2.5',
          'E_Ag/AgCl(T) = 0.197 − 6.6×10⁻⁴·(T − 298.15)',
        ],
        locale: 'pl',
      })
    );
    expect(nernstHtml).toContain('class="math-supsub"');
    expect(nernstHtml).toContain('Ag/AgCl');
    expect(nernstHtml).toContain('2,5');
    expect(nernstHtml).toContain('298,15');
    expect(nernstHtml).toContain('O₂,air');
    expect(nernstHtml).not.toContain('style=');

    // 4. Square root containing a stacked fraction: √(p_O2 / p_O2,ref)
    const sqrtAst = parseMathExpression('√(p_O2 / p_O2,ref)');
    expect(sqrtAst.kind).toBe('sqrt');
    if (sqrtAst.kind === 'sqrt') {
      expect(sqrtAst.radicand.kind).toBe('frac');
    }

    // 4b. Function-call numerators stay INSIDE the fraction bar (never split `ASR` / `ln` / `max` outside!)
    const asrFracAst = parseMathExpression('ASR(L) / (f_Arr(T, E_a,mem) · A_mem)');
    expect(asrFracAst.kind).toBe('frac');
    if (asrFracAst.kind === 'frac') {
      expect(asrFracAst.num.kind).toBe('call');
    }
    const maxFracAst = parseMathExpression('max(S, S_floor)/S_ref');
    expect(maxFracAst.kind).toBe('frac');
    if (maxFracAst.kind === 'frac') {
      expect(maxFracAst.num.kind).toBe('call');
    }
    const lnFracAst = parseMathExpression('ln(10)·R·T/F');
    expect(lnFracAst.kind).toBe('frac');

    // 4c. Spaces in flex equations (e.g. `where f = ...` and `(dφ_s/dx)² dx`) emit non-collapsing math-space
    const whereHtml = renderToStaticMarkup(
      createElement(MathFormulaBlock, {
        lines: ['where f = F / (R · T)', 'η_ohm,s = (A_a / I) · ∫₀^{L_a} σ_eff · (dφ_s/dx)² dx'],
        locale: 'pl',
      })
    );
    expect(whereHtml).toContain('class="math-space"');

    // 4d. Inline integral notation `∫₀^{L_a}` renders without raw `{L_a}` braces
    const intInlineHtml = renderToStaticMarkup(
      createElement(MathInline, { text: 'profil ∫₀^{L_a} w(x) dx = 1', locale: 'pl' })
    );
    expect(intInlineHtml).toContain('class="math-bigop"');
    expect(intInlineHtml).not.toContain('^{L_a}');

    // 4e. Parenthesized exponents like 10^(pK_a1(T) − pH) render inside <sup> with nested <sub>
    const expHtml = renderToStaticMarkup(
      createElement(MathFormulaBlock, {
        lines: ['α_1(pH, T) = 1 / (1 + 10^(pK_a1(T) − pH) + 10^(pH − pK_a2(T)))'],
        locale: 'pl',
      })
    );
    expect(expHtml).toContain('<sup class="math-sup">');
    expect(expHtml).toContain('pK');
    expect(expHtml).not.toContain('<sup class="math-sup"><span class="math-text-lit"></span></sup>');

    // 5. Snake_case code identifiers remain untouched in MathInline
    const codeHtml = renderToStaticMarkup(
      createElement(MathInline, {
        text: 'flag fixed_chamber_depth and substrate_depleted_nernst_floor with L_a',
        locale: 'en',
      })
    );
    expect(codeHtml).toContain('fixed_chamber_depth');
    expect(codeHtml).toContain('substrate_depleted_nernst_floor');
    expect(codeHtml).toContain('<sub class="math-sub">');
  });
});

function extractVisibleBodyText(html: string): string {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : html;
  return body
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRootInnerHtml(html: string): string {
  const m = html.match(/<div\s+id="root"[^>]*>([\s\S]*)<\/div>\s*<script\b/i);
  return m ? m[1].trim() : '';
}

function readPngHeader(filePath: string): {
  readonly signatureOk: boolean;
  readonly ihdrOk: boolean;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
} {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const signatureOk = buf.length >= 24 && buf.subarray(0, 8).equals(pngSig);
  const ihdrOk = buf.length >= 24 && buf.subarray(12, 16).toString('ascii') === 'IHDR';
  return {
    signatureOk,
    ihdrOk,
    width: buf.length >= 24 ? buf.readUInt32BE(16) : 0,
    height: buf.length >= 24 ? buf.readUInt32BE(20) : 0,
    bytes: buf.length,
  };
}

describe('Web Discoverability, Initial HTML, Share Asset & Static Smoke Gate (#59)', () => {
  it('exposes substantive, accessible, CSP-safe initial HTML inside #root on / and /docs/ with honest bilingual canonical metadata', () => {
    const rootHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
    const docsHtml = fs.readFileSync(path.join(REPO_ROOT, 'docs/index.html'), 'utf8');

    // Honest single bilingual canonical: primary <html lang="en"> matches English title/description;
    // Polish summary explicitly tagged lang="pl" with zero fake hreflang links.
    expect(rootHtml).toMatch(/<html\s+lang="en">/i);
    expect(docsHtml).toMatch(/<html\s+lang="en">/i);
    expect(rootHtml).not.toMatch(/rel="alternate"\s+hreflang=/i);
    expect(docsHtml).not.toMatch(/rel="alternate"\s+hreflang=/i);
    expect(rootHtml).toContain('property="og:locale" content="en_US"');
    expect(rootHtml).toContain('property="og:locale:alternate" content="pl_PL"');
    expect(docsHtml).toContain('property="og:locale" content="en_US"');
    expect(docsHtml).toContain('property="og:locale:alternate" content="pl_PL"');

    // Both entry HTML files load scoped external initial stylesheet (zero inline <style>/<script>)
    for (const [label, html] of [
      ['index.html', rootHtml],
      ['docs/index.html', docsHtml],
    ] as const) {
      expect(html, `${label} must link initial-shell.css`).toContain(
        'href="/src/features/docs/initial-shell.css"'
      );
      expect(html, `${label} must have zero inline <style>`).not.toMatch(/<style[\s>]/i);
      expect(html, `${label} must have zero inline <script>`).not.toMatch(
        /<script(?![^>]*\bsrc=)[^>]*>/i
      );
      expect(html, `${label} must not contain inline style=""`).not.toMatch(/\sstyle\s*=/i);
    }

    // Root index.html initial HTML inside #root (cleanly replaced by React createRoot on mount)
    const rootInner = extractRootInnerHtml(rootHtml);
    expect(rootInner.length, 'index.html #root must contain substantive initial HTML').toBeGreaterThan(
      500
    );
    expect(rootInner).toContain('data-initial-entry="root"');
    expect(rootInner).toMatch(/<h1\b[^>]*>[^<]+<\/h1>/i);
    expect(rootInner).toContain('href="/docs/"');
    expect(rootInner).toContain('lang="pl"');
    expect(rootInner).toContain('<noscript');

    const rootVisible = extractVisibleBodyText(rootHtml);
    expect(rootVisible.length).toBeGreaterThan(600);
    expect(rootVisible.toLowerCase()).toContain('air-cathode');
    expect(rootVisible.toLowerCase()).toContain('h-cell');
    expect(rootVisible).toContain('L0');
    expect(rootVisible).toContain('L1');
    expect(rootVisible).toContain('L2');
    expect(rootVisible.toLowerCase()).toContain('illustrative');
    expect(rootVisible).toContain('ChZT');
    expect(rootVisible).toContain('elektrogenny');
    expect(rootVisible).toContain('jednokomorowe');
    expect(rootVisible).not.toContain('jedno-komorowe');
    expect(rootVisible).not.toMatch(/Spadek stały|nanoprzewod|elektrogeniczn|wiernoś/i);

    // Docs docs/index.html initial HTML inside #root
    const docsInner = extractRootInnerHtml(docsHtml);
    expect(docsInner.length, 'docs/index.html #root must contain substantive initial HTML').toBeGreaterThan(
      400
    );
    expect(docsInner).toContain('data-initial-entry="docs"');
    expect(docsInner).toMatch(/<h1\b[^>]*>[^<]+<\/h1>/i);
    expect(docsInner).toContain('href="/"');
    expect(docsInner).toContain('lang="pl"');
    expect(docsInner).toContain('<noscript');

    // Scoped initial-shell.css must exist and never style bare global elements
    const initialCss = fs.readFileSync(
      path.join(REPO_ROOT, 'src/features/docs/initial-shell.css'),
      'utf8'
    );
    expect(initialCss).toContain('.initial-entry');
    expect(initialCss).not.toMatch(/^\s*(?:html|body|main|h1|p|a)\s*\{/m);
  });

  it('ships an optimized first-party 1200x630 PNG share asset wired in both / and /docs/ Open Graph & Twitter metadata', () => {
    const sharePath = path.join(REPO_ROOT, 'public/og-share.png');
    expect(fs.existsSync(sharePath), 'Missing public/og-share.png').toBe(true);
    const png = readPngHeader(sharePath);
    expect(png.signatureOk).toBe(true);
    expect(png.ihdrOk).toBe(true);
    expect(png.width).toBe(1200);
    expect(png.height).toBe(630);
    expect(png.bytes).toBeGreaterThanOrEqual(4096);
    expect(png.bytes).toBeLessThanOrEqual(512 * 1024);

    const expectedOgUrl = 'https://mfc-lab.roleplayingtech.com/og-share.png';
    for (const rel of ['index.html', 'docs/index.html'] as const) {
      const html = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(html, `${rel} og:image`).toContain(`property="og:image" content="${expectedOgUrl}"`);
      expect(html, `${rel} og:image:type`).toContain('property="og:image:type" content="image/png"');
      expect(html, `${rel} og:image:width`).toContain('property="og:image:width" content="1200"');
      expect(html, `${rel} og:image:height`).toContain('property="og:image:height" content="630"');
      expect(html, `${rel} og:image:alt`).toMatch(/property="og:image:alt"[\s\S]*?content="[^"]{20,}"/);
      expect(html, `${rel} twitter:card`).toContain('name="twitter:card" content="summary_large_image"');
      expect(html, `${rel} twitter:image`).toContain(`name="twitter:image" content="${expectedOgUrl}"`);
    }
  });

  it('enforces #59 discoverability, share image MIME/dimensions, robots/sitemap, and strict CSP fail-closed in scripts/smoke-static.mjs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfc-smoke-seo-'));
    try {
      const assetsDir = path.join(tmp, 'assets');
      const docsDir = path.join(tmp, 'docs');
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.mkdirSync(docsDir, { recursive: true });

      const headersPolicy = fs.readFileSync(path.join(REPO_ROOT, 'public/_headers'), 'utf8');
      const sharePngPath = path.join(REPO_ROOT, 'public/og-share.png');
      const hasSharePng = fs.existsSync(sharePngPath);
      expect(hasSharePng, 'public/og-share.png must exist for smoke-static fixture').toBe(true);

      const validRootHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>MFC Lab — Microbial Fuel Cell Laboratory</title>
  <meta name="description" content="Interactive 3D and 2D microbial fuel cell laboratory with L0/L1/L2 electrochemistry and open documentation." />
  <link rel="canonical" href="https://mfc-lab.roleplayingtech.com/" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="stylesheet" href="/assets/main-aaaaaaaa.css" />
  <meta property="og:image" content="https://mfc-lab.roleplayingtech.com/og-share.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="MFC Lab schematic cross-section of an air-cathode microbial fuel cell" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="https://mfc-lab.roleplayingtech.com/og-share.png" />
</head>
<body>
  <div id="root">
    <main class="initial-entry" data-initial-entry="root">
      <h1>MFC Lab — Microbial Fuel Cell Laboratory</h1>
      <p>Interactive browser-first Air-Cathode and Dual-Chamber H-Cell microbial fuel cell workbench covering L0, L1, and L2 models with illustrative presets (not wet-lab validated) and open SI catalogs.</p>
      <a href="/docs/">Scientific Reference</a>
    </main>
  </div>
  <script type="module" src="/assets/main-aaaaaaaa.js"></script>
</body>
</html>`;

      const validDocsHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Scientific &amp; Technical Reference — MFC Lab</title>
  <meta name="description" content="Auditable public scientific and technical reference for MFC Lab equations, catalogs, solvers, and citations." />
  <link rel="canonical" href="https://mfc-lab.roleplayingtech.com/docs/" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="stylesheet" href="/assets/main-aaaaaaaa.css" />
  <meta property="og:image" content="https://mfc-lab.roleplayingtech.com/og-share.png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="MFC Lab schematic cross-section of an air-cathode microbial fuel cell" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content="https://mfc-lab.roleplayingtech.com/og-share.png" />
</head>
<body>
  <div id="root">
    <main class="initial-entry" data-initial-entry="docs">
      <h1>MFC Lab — Scientific &amp; Technical Reference</h1>
      <p>Auditable public documentation of the deployed L0/L1/L2 microbial fuel cell equations, open catalogs, numerical solvers, known limitations, and literature citations.</p>
      <a href="/">Return to interactive workbench</a>
    </main>
  </div>
  <script type="module" src="/assets/main-aaaaaaaa.js"></script>
</body>
</html>`;

      fs.writeFileSync(path.join(tmp, 'index.html'), validRootHtml);
      fs.writeFileSync(path.join(docsDir, 'index.html'), validDocsHtml);
      fs.writeFileSync(path.join(tmp, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      fs.copyFileSync(sharePngPath, path.join(tmp, 'og-share.png'));
      fs.writeFileSync(path.join(tmp, '_headers'), headersPolicy);
      fs.writeFileSync(
        path.join(tmp, 'robots.txt'),
        'User-agent: *\nAllow: /\n\nSitemap: https://mfc-lab.roleplayingtech.com/sitemap.xml\n'
      );
      fs.writeFileSync(
        path.join(tmp, 'sitemap.xml'),
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://mfc-lab.roleplayingtech.com/</loc></url><url><loc>https://mfc-lab.roleplayingtech.com/docs/</loc></url></urlset>\n'
      );
      fs.writeFileSync(path.join(assetsDir, 'main-aaaaaaaa.css'), '.initial-entry{color:#0f172a}');
      fs.writeFileSync(
        path.join(assetsDir, 'main-aaaaaaaa.js'),
        'const w="simulation.worker-bbbbbbbb.js";'
      );
      fs.writeFileSync(path.join(assetsDir, 'simulation.worker-bbbbbbbb.js'), 'const ok=true;');
      for (const id of ['cccccccc', 'dddddddd', 'eeeeeeee', 'ffffffff']) {
        fs.writeFileSync(path.join(assetsDir, `chunk-${id}.js`), 'const ok=true;');
      }

      const smokeScript = path.join(REPO_ROOT, 'scripts/smoke-static.mjs');
      const runSmoke = () =>
        spawnSync(process.execPath, [smokeScript, '--dir', tmp, '--require-docs', '--require-seo'], {
          cwd: REPO_ROOT,
          encoding: 'utf8',
        });

      // 1. Positive control passes and reports discoverability + share image metadata
      const okRes = runSmoke();
      expect(okRes.status, okRes.stderr + okRes.stdout).toBe(0);
      const okJson = JSON.parse(okRes.stdout) as {
        discoverabilityVerified?: boolean;
        ogImageVerified?: { width: number; height: number; bytes: number };
        initialBudget?: { eagerGzipBytes: number; eagerRawBytes: number };
      };
      expect(okJson.discoverabilityVerified).toBe(true);
      expect(okJson.ogImageVerified?.width).toBe(1200);
      expect(okJson.ogImageVerified?.height).toBe(630);
      expect(okJson.ogImageVerified?.bytes).toBeGreaterThanOrEqual(4096);
      expect(okJson.initialBudget?.eagerGzipBytes).toBeGreaterThan(0);

      // 2. Empty #root / missing H1 must fail closed
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        validRootHtml.replace(/<main[\s\S]*?<\/main>/, '')
      );
      const emptyRootRes = runSmoke();
      expect(emptyRootRes.status).not.toBe(0);
      expect(emptyRootRes.stderr).toMatch(/<h1>|initial raw HTML/i);

      // 3. Missing /docs/ link must fail closed
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        validRootHtml.replace('href="/docs/"', 'href="/other/"')
      );
      const missingDocsLinkRes = runSmoke();
      expect(missingDocsLinkRes.status).not.toBe(0);
      expect(missingDocsLinkRes.stderr).toMatch(/\/docs\//);

      // 4. Missing og:image must fail closed
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        validRootHtml.replace(/<meta\s+property="og:image"[^>]*>/i, '')
      );
      const missingOgRes = runSmoke();
      expect(missingOgRes.status).not.toBe(0);
      expect(missingOgRes.stderr).toMatch(/og:image/i);

      // 5. External third-party og:image host must fail closed
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        validRootHtml.replace(
          'https://mfc-lab.roleplayingtech.com/og-share.png',
          'https://untrusted.invalid/og-share.png'
        )
      );
      const externalOgRes = runSmoke();
      expect(externalOgRes.status).not.toBe(0);
      expect(externalOgRes.stderr).toMatch(/first-party|og:image/i);

      // 6. Inline <script type="application/ld+json"> violating strict CSP must fail closed
      fs.writeFileSync(
        path.join(tmp, 'index.html'),
        validRootHtml.replace('</head>', '<script type="application/ld+json">{}</script></head>')
      );
      const inlineScriptRes = runSmoke();
      expect(inlineScriptRes.status).not.toBe(0);
      expect(inlineScriptRes.stderr).toMatch(/inline <script>/i);

      // Restore valid index.html, corrupt og-share.png -> must fail closed
      fs.writeFileSync(path.join(tmp, 'index.html'), validRootHtml);
      fs.writeFileSync(path.join(tmp, 'og-share.png'), 'not-a-real-png');
      const badPngRes = runSmoke();
      expect(badPngRes.status).not.toBe(0);
      expect(badPngRes.stderr).toMatch(/PNG/i);

      // Restore valid PNG, remove robots.txt -> must fail closed under --require-seo
      fs.copyFileSync(sharePngPath, path.join(tmp, 'og-share.png'));
      fs.rmSync(path.join(tmp, 'robots.txt'));
      const missingRobotsRes = runSmoke();
      expect(missingRobotsRes.status).not.toBe(0);
      expect(missingRobotsRes.stderr).toMatch(/robots\.txt/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
