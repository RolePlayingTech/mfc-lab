import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import ReactReconciler from 'react-reconciler';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Export3DMenu } from '../../src/app/Export3DMenu.tsx';
import { MOBILE_COPY } from '../../src/app/mobileCopy.ts';
import { CORPUS_RANGES } from '../../src/data/catalogs/corpusRanges.ts';
import {
  createCustomCathodeProfile,
  createCustomMembraneProfile,
} from '../../src/data/catalogs/customComponents.ts';
import { createCustomAnodeProfile } from '../../src/data/catalogs/customMaterials.ts';
import {
  createCustomAnodeDraftFromBuiltIn,
  createCustomCathodeDraftFromBuiltIn,
  createCustomMembraneDraftFromBuiltIn,
  resolveAnodeMaterial,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET } from '../../src/data/presets.ts';
import { ViewportLegend } from '../../src/features/lab/ViewportLegend.tsx';
import { CorpusRangeHint } from '../../src/features/research/CorpusRangeHint.tsx';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from '../../src/features/research/customMaterialDisplay.ts';
import { GeometrySection } from '../../src/features/research/GeometrySection.tsx';
import { formatCollapsedGeometrySummary } from '../../src/features/research/geometryUiHelpers.ts';
import { MatchedMaterialOverlayCard } from '../../src/features/research/MatchedMaterialOverlayCard.tsx';
import { QuickCustomMaterialPanel } from '../../src/features/research/QuickCustomMaterialPanel.tsx';
import { ResearchAnalyzeTab } from '../../src/features/research/ResearchAnalyzeTab.tsx';
import { ResearchPanel } from '../../src/features/research/ResearchPanel.tsx';
import { RunsCompareTab } from '../../src/features/research/RunsCompareTab.tsx';
import { SeparatorSelector } from '../../src/features/research/SeparatorSelector.tsx';
import { getDictionary } from '../../src/i18n/index.ts';
import {
  analyzePolarizationCurve,
  classifyDominantLoss,
  computeSensitivityTornado,
  diagnoseLimitingMechanism,
  diffExperimentConfig,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
  resolveAnodePorousProperties,
  resolveElectrodeAreas,
  resolveResearchOverrides,
  snapshotToHistoryPoint,
} from '../../src/simulation/engine.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';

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

function makeMockController(config: SimulationConfig): SimulationController {
  const refState = createDevelopedReferenceState(config);
  const refSnap = buildSnapshot(refState, config, 'reference');
  const pol = computePolarizationCurve(refState, config);
  const polAnalysis = analyzePolarizationCurve(refState, config, pol);
  const domLoss = classifyDominantLoss(refSnap);
  const diag = diagnoseLimitingMechanism(config, refState, refSnap);
  const tornado = computeSensitivityTornado(refState, config);

  const expState = createExperimentInitialState(config, 'fresh');
  const expSnap = buildSnapshot(expState, config, 'experiment');

  return {
    liveConfig: config,
    liveConfigRevision: 1,
    resolvedLiveConfig: config,
    reference: {
      generation: 1,
      liveConfigRevision: 1,
      config,
      snapshot: refSnap,
      polarization: pol,
      polarizationAnalysis: polAnalysis,
      dominantLoss: domLoss,
      limitingDiagnosis: diag,
      sensitivity: tornado,
      sanityChecks: runPhysicsSanityChecks(refSnap, config),
    },
    referenceStatus: 'ready',
    referenceError: null,
    canSaveReference: true,
    workerHealth: 'healthy',
    restartWorker: vi.fn(),
    experiment: {
      generation: 1,
      runState: 'ready',
      running: false,
      initialCondition: 'fresh',
      durationDays: 30,
      speedMultiplier: 3600,
      initialConfig: config,
      initialState: expState,
      config,
      snapshot: expSnap,
      history: [snapshotToHistoryPoint(expSnap)],
      events: [],
      sanityChecks: runPhysicsSanityChecks(expSnap, config),
      stabilization: {
        status: 'too_early',
        windowHours: 24,
        stabilizedAtTimeS: null,
        voltageDriftPct: null,
        powerDriftPct: null,
        biomassDriftPct: null,
        codDriftPct: null,
        maxRelativeDriftPct: null,
        criteria: {
          minHours: 48,
          windowHours: 24,
          maxVoltageDriftPct: 1,
          maxBiomassDriftPct: 2,
          maxPowerDriftPct: 2,
          maxCodDriftPct: 2,
          depletedCodFraction: 0.05,
        },
      },
    },
    configDiff: diffExperimentConfig(config, config),
    isLiveUpdating: false,
    error: null,
    updateLiveConfig: vi.fn(),
    setLiveConfig: vi.fn(),
    refreshReferenceAnalytics: vi.fn(),
    expPlay: vi.fn(),
    expPause: vi.fn(),
    expStep: vi.fn(),
    expSeek: vi.fn(),
    expSetSpeed: vi.fn(),
    expSetInitialCondition: vi.fn(),
    expSetDuration: vi.fn(),
    expReset: vi.fn(),
    expReplayProtocol: vi.fn(),
    expLoadProtocolManifest: vi.fn(),
    expApplyIntervention: vi.fn(),
    runQuickPairCompare: vi.fn(),
    runMatchedMaterialCompare: vi.fn(() => 1),
    runExperimentalCalibration: vi.fn(() => 1),
    cancelExperimentalCalibration: vi.fn(),
  };
}

describe('Issue #33 — Desktop/Ultrawide Ergonomics, 2-Col Legend & Collapsible Setup Parameter Summaries', () => {
  it('maintains 100% EN/PL structural key parity on MOBILE_COPY including desktopLayout & setupGroups', () => {
    const enKeys = collectKeys(MOBILE_COPY.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(MOBILE_COPY.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);

    expect(MOBILE_COPY.pl.desktopLayout.collapsePanel).toBe('Ukryj panel');
    expect(MOBILE_COPY.pl.desktopLayout.widePanel).toBe('Szerszy panel');
    expect(MOBILE_COPY.pl.setupGroups.collapseAll).toBe('Zwiń wszystkie');
    expect(MOBILE_COPY.pl.setupGroups.expandAll).toBe('Rozwiń wszystkie');
    expect(MOBILE_COPY.en.setupGroups.collapseAll).toBe('Collapse all');
    expect(MOBILE_COPY.en.setupGroups.expandAll).toBe('Expand all');
  });

  it('renders ViewportLegend collapsed by default with exact item counts (12 membraneless, 13 with PEM) in EN & PL', () => {
    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const htmlMembraneless = renderToStaticMarkup(
        createElement(ViewportLegend, {
          topology: 'air-cathode-mfc',
          membraneMaterialId: 'membraneless',
          selectedPart: null,
          onSelectPart: vi.fn(),
          t,
        })
      );
      expect(htmlMembraneless).toContain('(12)');
      expect(htmlMembraneless).toContain('aria-expanded="false"');
      expect(htmlMembraneless).not.toContain('is-open');

      const htmlPem = renderToStaticMarkup(
        createElement(ViewportLegend, {
          topology: 'air-cathode-mfc',
          membraneMaterialId: 'nafion-117',
          selectedPart: null,
          onSelectPart: vi.fn(),
          t,
        })
      );
      expect(htmlPem).toContain('(13)');
    }
  });

  it('renders all 4 collapsible Setup parameter cards expanded by default and hides repetitive expanded summaries in EN & PL', () => {
    const cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      microbeId: 'shewanella_oneidensis_mr1',
      substrateType: 'lactate',
      ph: 7.2,
    };
    const sim = makeMockController(cfg);

    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const html = renderToStaticMarkup(
        createElement(ResearchPanel, {
          sim,
          t,
          locale,
          activeTab: 'parameters',
          onTabChange: vi.fn(),
          selectedPart: null,
          onClearSelectedPart: vi.fn(),
          onScrollToExperiment: vi.fn(),
          runs: [],
          slotAId: null,
          slotBId: null,
          onSaveCurrentRun: vi.fn(),
          onQuickPairCompare: vi.fn(),
          onAssignA: vi.fn(),
          onAssignB: vi.fn(),
          onLoadRun: vi.fn(),
          onDeleteRun: vi.fn(),
        })
      );

      expect(html).toContain('data-testid="setup-sections-bar"');
      expect(html).toContain('data-testid="setup-toggle-all-btn"');
      for (const group of ['fidelity', 'materials', 'biology', 'geometry'] as const) {
        expect(html).toContain(`data-testid="setup-section-toggle-${group}"`);
        // Expanded sections must NOT display redundant grey summary banners repeating active sliders (#64 Part A)
        expect(html).not.toContain(`data-testid="setup-section-summary-${group}"`);
      }
      // All 4 cards expanded by default (zero disruption to existing workflows/E2E)
      expect(html.match(/setup-section-toggle-[a-z]+" aria-expanded="true"/g)?.length).toBe(4);
      expect(html).toContain('Shewanella oneidensis MR-1');
      expect(html).not.toContain('(0.5 mg/cm²) (0.5 mg/cm²)');
      expect(html).not.toContain('(0,5 mg/cm²) (0,5 mg/cm²)');
      if (locale === 'pl') {
        expect(html).toContain('7,2');
        expect(html).toContain('Mleczan');
        expect(html).toContain('Zwiń wszystkie');
      } else {
        expect(html).toContain('7.2');
        expect(html).toContain('Lactate');
        expect(html).toContain('Collapse all');
      }
    }
  });

  it('defines strict-CSP pure-CSS desktop collapse/wide/ultrawide and 2-column legend layout rules in styles.css', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/app/styles.css'), 'utf8');
    expect(css).toContain('.workspace.side-panel-wide');
    expect(css).toContain('.workspace.side-panel-collapsed');
    expect(css).toContain('@media (min-width: 1600px)');
    expect(css).toContain('.viewport-legend.is-open');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toContain('.setup-card-summary');
  });
});

describe('Issue #64 Wave 1 — Plain Labels, De-cluttered Geometry, Exact Custom Material Names & Single 3D Export Menu', () => {
  it('uses plain everyday control labels in PL & EN without inline symbols, gratuitous counts, or catalyst-formulation jargon', () => {
    const pl = getDictionary('pl');
    const en = getDictionary('en');

    expect(pl.parameters.anodeArea).toBe('Powierzchnia anody');
    expect(en.parameters.anodeArea).toBe('Anode area');
    expect(pl.parameters.cathodeArea).toBe('Powierzchnia katody');
    expect(en.parameters.cathodeArea).toBe('Cathode area');
    expect(pl.parameters.anodeThickness).toBe('Grubość anody');
    expect(en.parameters.anodeThickness).toBe('Anode thickness');
    expect(pl.parameters.matchAnodeArea).toBe('Wyrównaj do anody');
    expect(en.parameters.matchAnodeArea).toBe('Match anode area');
    expect(pl.parameters.cathodeMaterial).toBe('Materiał katody');
    expect(en.parameters.cathodeMaterial).toBe('Cathode material');
    expect(pl.parameters.anodeMaterial).toBe('Materiał anody');
    expect(en.parameters.anodeMaterial).toBe('Anode material');
    expect(pl.parameters.surfaceTreatment).not.toMatch(/\(\d+\)/);
    expect(en.parameters.surfaceTreatment).not.toMatch(/\(\d+\)/);
    expect(pl.parameters.microbeSpecies).not.toMatch(/\(\d+\)/);
    expect(en.parameters.microbeSpecies).not.toMatch(/\(\d+\)/);
  });

  it('reorganizes Geometry into Reactor chamber and Electrodes sub-groups, removes Ac/Aa ratio chip from everyday controls, and preserves it in Analyze diagnostics', () => {
    const rectCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const cylCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      geometry: {
        shape: 'cylindrical',
        widthM: 0.06,
        heightM: 0.1,
        depthM: 0.06,
      },
    };

    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const rectHtml = renderToStaticMarkup(
        createElement(ResearchPanel, {
          sim: makeMockController(rectCfg),
          t,
          locale,
          activeTab: 'parameters',
          onTabChange: vi.fn(),
          selectedPart: null,
          onClearSelectedPart: vi.fn(),
          onScrollToExperiment: vi.fn(),
          runs: [],
          slotAId: null,
          slotBId: null,
          onSaveCurrentRun: vi.fn(),
          onQuickPairCompare: vi.fn(),
          onAssignA: vi.fn(),
          onAssignB: vi.fn(),
          onLoadRun: vi.fn(),
          onDeleteRun: vi.fn(),
        })
      );

      expect(rectHtml).toContain('data-testid="geometry-group-chamber"');
      expect(rectHtml).toContain('data-testid="geometry-group-electrodes"');
      expect(rectHtml).toContain('data-testid="geometry-help-drawer"');
      expect(rectHtml).not.toContain('data-testid="area-ratio-chip"');
      expect(rectHtml).not.toContain('data-testid="setup-section-summary-geometry"');
      if (locale === 'pl') {
        expect(rectHtml).toContain('Komora reaktora');
        expect(rectHtml).toContain('Elektrody');
        expect(rectHtml).toContain('Wyrównaj do anody');
      } else {
        expect(rectHtml).toContain('Reactor chamber');
        expect(rectHtml).toContain('Electrodes');
        expect(rectHtml).toContain('Match anode area');
      }

      // Cylindrical chamber shows Diameter + Height (not rectangular Depth)
      const cylHtml = renderToStaticMarkup(
        createElement(ResearchPanel, {
          sim: makeMockController(cylCfg),
          t,
          locale,
          activeTab: 'parameters',
          onTabChange: vi.fn(),
          selectedPart: null,
          onClearSelectedPart: vi.fn(),
          onScrollToExperiment: vi.fn(),
          runs: [],
          slotAId: null,
          slotBId: null,
          onSaveCurrentRun: vi.fn(),
          onQuickPairCompare: vi.fn(),
          onAssignA: vi.fn(),
          onAssignB: vi.fn(),
          onLoadRun: vi.fn(),
          onDeleteRun: vi.fn(),
        })
      );
      expect(cylHtml).toContain(locale === 'pl' ? 'Średnica komory' : 'Chamber diameter');
      expect(cylHtml).not.toContain('data-testid="chamber-depth-slider"');

      // Analyze diagnostics retains the A_c/A_a ratio for scientific inspection
      const analyzeHtml = renderToStaticMarkup(
        createElement(ResearchAnalyzeTab, {
          sim: makeMockController(rectCfg),
          t,
          locale,
          refScale: 'SHE',
          onRefScaleChange: vi.fn(),
          compareAxis: 'none',
          compareMaterialId: 'plain-carbon',
          activeMatchedCompare: null,
          matchedCompareLoading: false,
          matchedCompareError: null,
          onCompareAxisChange: vi.fn(),
          onCompareMaterialChange: vi.fn(),
          onScrollToExperiment: vi.fn(),
        })
      );
      expect(analyzeHtml).toContain('data-testid="diagnostics-area-ratio"');
    }
  });

  it('hides technical p10–p90 / med / n corpus text behind an expandable disclosure explaining percentiles are descriptive, not physical bounds', () => {
    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const html = renderToStaticMarkup(
        createElement(CorpusRangeHint, {
          range: CORPUS_RANGES.electrodeSpacingCm,
          onSnapMedian: vi.fn(),
          snapLabel: t.parameters.snapMedian,
          locale,
        })
      );
      expect(html).toContain('<details');
      expect(html).not.toContain('<details open=""');
      expect(html).toContain('data-testid="corpus-range-disclosure"');
      expect(html).toContain('data-testid="corpus-range-explanation"');
      if (locale === 'pl') {
        expect(html).toContain('Zakres z literatury');
        expect(html).toContain('nie są fizycznymi granicami');
      } else {
        expect(html).toContain('Literature range');
        expect(html).toContain('not physical bounds');
      }
    }
  });

  it('displays exact user-entered custom material names ("filc węglowy") with zero rev/hash suffixes or counts in selectors, active cards, and comparisons', () => {
    const customAnode = createCustomAnodeProfile(
      createCustomAnodeDraftFromBuiltIn('carbon-felt', 'filc węglowy'),
      { createdAtUtc: '2026-12-31T00:00:00.000Z' }
    );
    const customCathode = createCustomCathodeProfile(
      createCustomCathodeDraftFromBuiltIn('plain-carbon', 'filc węglowy'),
      '2026-12-31T00:00:00.000Z'
    );
    const customMembrane = createCustomMembraneProfile(
      createCustomMembraneDraftFromBuiltIn('nafion-117', 'filc węglowy'),
      '2026-12-31T00:00:00.000Z'
    );

    const cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: customAnode.profileId,
      customAnodeProfile: customAnode,
      cathodeMaterialId: customCathode.profileId,
      customCathodeProfile: customCathode,
      membraneMaterialId: customMembrane.profileId,
      customMembraneProfile: customMembrane,
    };
    const sim = makeMockController(cfg);

    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const panelHtml = renderToStaticMarkup(
        createElement(ResearchPanel, {
          sim,
          t,
          locale,
          activeTab: 'parameters',
          onTabChange: vi.fn(),
          selectedPart: null,
          onClearSelectedPart: vi.fn(),
          onScrollToExperiment: vi.fn(),
          runs: [],
          slotAId: null,
          slotBId: null,
          onSaveCurrentRun: vi.fn(),
          onQuickPairCompare: vi.fn(),
          onAssignA: vi.fn(),
          onAssignB: vi.fn(),
          onLoadRun: vi.fn(),
          onDeleteRun: vi.fn(),
        })
      );

      // Selectors show exact user-typed name with zero (rev-1-...) suffix
      expect(panelHtml).toContain('>filc węglowy</option>');
      expect(panelHtml).not.toContain(`filc węglowy (${customAnode.revisionId})`);
      expect(panelHtml).not.toContain(`filc węglowy (${customCathode.revisionId})`);
      expect(panelHtml).not.toContain(`filc węglowy (${customMembrane.revisionId})`);

      // Immutable metadata remains accessible via optional details & data attributes
      expect(panelHtml).toContain('data-testid="active-custom-anode-details"');
      expect(panelHtml).toContain('data-testid="active-custom-cathode-details"');
      expect(panelHtml).toContain('data-testid="active-custom-membrane-details"');
      expect(panelHtml).toContain(`data-revision-id="${customAnode.revisionId}"`);
      expect(panelHtml).toContain(`data-revision-id="${customCathode.revisionId}"`);
      expect(panelHtml).toContain(`data-revision-id="${customMembrane.revisionId}"`);

      // Add-custom buttons use plain labels without counts
      expect(panelHtml).toContain(locale === 'pl' ? '+ Dodaj własny' : '+ Add custom');
      expect(panelHtml).not.toMatch(/\+ Własna anoda \(\d+\)|\+ Custom anode \(\d+\)/);

      // SeparatorSelector standalone check
      const sepHtml = renderToStaticMarkup(
        createElement(SeparatorSelector, {
          config: cfg,
          t,
          locale,
          disabled: false,
          onUpdate: vi.fn(),
          customMembranes: [customMembrane],
          onOpenCustomMembrane: vi.fn(),
        })
      );
      expect(sepHtml).toContain('>filc węglowy</option>');
      expect(sepHtml).not.toContain(`filc węglowy (${customMembrane.revisionId})`);

      // MatchedMaterialOverlayCard dropdown check
      const matchHtml = renderToStaticMarkup(
        createElement(MatchedMaterialOverlayCard, {
          config: cfg,
          axis: 'anode',
          compareMaterialId: customAnode.profileId,
          customAnodes: [customAnode],
          customCathodes: [customCathode],
          result: null,
          loading: false,
          onAxisChange: vi.fn(),
          onCompareMaterialChange: vi.fn(),
          t,
          locale,
        })
      );
      expect(matchHtml).toContain('>filc węglowy</option>');
      expect(matchHtml).not.toContain(`filc węglowy (${customAnode.revisionId})`);

      // RunsCompareTab saved run shows exact custom anode/cathode names without inline [rev-...] suffix,
      // while preserving immutable revision identity on data-* attributes and optional collapsed <details>
      const runsHtml = renderToStaticMarkup(
        createElement(RunsCompareTab, {
          runs: [
            {
              id: 'run-custom-1',
              name: 'Test Custom Run',
              createdAt: '2026-12-31T00:00:00.000Z',
              kind: 'reference',
              config: cfg,
              snapshot: sim.reference.snapshot,
              polarization: sim.reference.polarization,
            },
          ],
          slotAId: null,
          slotBId: null,
          onSaveCurrent: vi.fn(),
          onQuickPairCompare: vi.fn(),
          onAssignA: vi.fn(),
          onAssignB: vi.fn(),
          onLoadRun: vi.fn(),
          onDeleteRun: vi.fn(),
          t,
          locale,
        })
      );
      expect(runsHtml).toContain('· filc węglowy / filc węglowy');
      expect(runsHtml).not.toContain(`filc węglowy [${customAnode.revisionId}]`);
      expect(runsHtml).toContain(`data-custom-anode-revision-id="${customAnode.revisionId}"`);
      expect(runsHtml).toContain(`data-custom-cathode-revision-id="${customCathode.revisionId}"`);
      expect(runsHtml).toContain('data-testid="saved-run-rev-details-run-custom-1"');
    }
  });

  it('consolidates STL and OBJ buttons into one Export3DMenu and provides a single H1 in App.tsx (#64 Part C & #59)', () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/app/App.tsx'), 'utf8');
    expect(appSource).toContain('Export3DMenu');
    expect(appSource).not.toContain('data-testid="export-stl-btn"');
    expect(appSource).not.toContain('data-testid="export-obj-btn"');
    expect(appSource).toContain('<h1 className="brand-title">');

    for (const locale of ['en', 'pl'] as const) {
      const t = getDictionary(locale);
      const triggerHtml = renderToStaticMarkup(
        createElement(Export3DMenu, {
          use2D: false,
          webglSupported: true,
          exportBlocked: false,
          blockedReason: MOBILE_COPY[locale].workerRecovery.exportBlockedTitle,
          onExportFormat: vi.fn(() => true),
          t,
        })
      );
      expect(triggerHtml).toContain('data-testid="export-3d-menu-btn"');
      expect(triggerHtml).toContain('aria-haspopup="menu"');
      expect(triggerHtml).toContain('aria-expanded="false"');
      expect(triggerHtml).toContain(locale === 'pl' ? 'Eksportuj model 3D' : 'Export 3D model');
    }
  });

  it('formats concise collapsed geometry summary using effective solved volume & gap with updating/effective qualifiers in PL & EN', () => {
    const pl = getDictionary('pl');
    const en = getDictionary('en');

    expect(
      formatCollapsedGeometrySummary({
        effectiveLiquidVolumeMl: 813.2,
        effectiveGapMm: 8.0,
        requestedGapMm: 8.0,
        isLiveUpdating: false,
        updatingLabel: MOBILE_COPY.pl.stickyKpi.updatingLive,
        locale: 'pl',
        t: pl,
      })
    ).toBe('813 mL · Rozstaw 8 mm');

    expect(
      formatCollapsedGeometrySummary({
        effectiveLiquidVolumeMl: 309.3,
        effectiveGapMm: 2.5,
        requestedGapMm: 8.0,
        isLiveUpdating: true,
        updatingLabel: MOBILE_COPY.pl.stickyKpi.updatingLive,
        locale: 'pl',
        t: pl,
      })
    ).toBe('309 mL · Rozstaw efekt. 2,5 mm · Przeliczanie…');

    expect(
      formatCollapsedGeometrySummary({
        effectiveLiquidVolumeMl: 309.3,
        effectiveGapMm: 2.5,
        requestedGapMm: 2.5,
        isLiveUpdating: false,
        updatingLabel: MOBILE_COPY.en.stickyKpi.updatingLive,
        locale: 'en',
        t: en,
      })
    ).toBe('309 mL · Gap 2.5 mm');
  });

  it('preserves exact custom material names in QuickCustomMaterialPanel saved lists without inline rev chips', () => {
    const customAnode = createCustomAnodeProfile(
      createCustomAnodeDraftFromBuiltIn('carbon-felt', 'filc węglowy'),
      { createdAtUtc: '2026-12-31T00:00:00.000Z' }
    );
    expect(formatCustomMaterialDisplayName('filc węglowy')).toBe('filc węglowy');
    expect(formatCustomRevisionMetadata(customAnode, 'pl')).toContain(customAnode.revisionId);

    const cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: customAnode.profileId,
      customAnodeProfile: customAnode,
    };

    const htmlPl = renderToStaticMarkup(
      createElement(QuickCustomMaterialPanel, {
        activeTab: 'anode',
        onChangeTab: vi.fn(),
        config: cfg,
        t: getDictionary('pl'),
        locale: 'pl',
        anodeLibrary: {
          schemaVersion: '1.0.0',
          profiles: {
            [customAnode.profileId]: {
              profileId: customAnode.profileId,
              latestRevisionId: customAnode.revisionId,
              archived: false,
              revisions: [customAnode],
            },
          },
        },
        cathodeLibrary: { schemaVersion: '1.0.0', profiles: {} },
        membraneLibrary: { schemaVersion: '1.0.0', profiles: {} },
        onUpdateAnodeLibrary: vi.fn(),
        onUpdateCathodeLibrary: vi.fn(),
        onUpdateMembraneLibrary: vi.fn(),
        onActivateCustomAnode: vi.fn(),
        onActivateCustomCathode: vi.fn(),
        onActivateCustomMembrane: vi.fn(),
        onSwitchFidelity: vi.fn(),
        onOpenAdvancedAnodeWorkbench: vi.fn(),
        onClose: vi.fn(),
      })
    );
    expect(htmlPl).toContain('<strong>filc węglowy</strong>');
    expect(htmlPl).not.toContain('<span class="prov-chip">rev-1</span>');
    expect(htmlPl).toContain(`data-revision-id="${customAnode.revisionId}"`);
  });

  it('renders GeometrySection collapsed with concise effective summary and hides controls until expanded', () => {
    const cfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const sim = makeMockController(cfg);
    const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(cfg);
    const resolvedAnode = resolveAnodeMaterial(cfg);
    const resolvedOverrides = resolveResearchOverrides(cfg.researchOverrides);
    const porousProps = resolveAnodePorousProperties(cfg, resolvedOverrides);

    for (const locale of ['pl', 'en'] as const) {
      const t = getDictionary(locale);
      const collapsedHtml = renderToStaticMarkup(
        createElement(GeometrySection, {
          config: cfg,
          snapshot: sim.reference.snapshot,
          isOpen: false,
          onToggleOpen: vi.fn(),
          isL0: false,
          isL2: false,
          isHCell: false,
          isLiveUpdating: false,
          anodeAreaM2,
          cathodeAreaM2,
          anodeThicknessDomain: resolvedAnode.thicknessDomain,
          porousProps,
          resolvedOverrides,
          anodeOverrideCount: 0,
          onUpdateConfig: vi.fn(),
          onSetOverride: vi.fn(),
          onResetOverride: vi.fn(),
          t,
          locale,
        })
      );

      expect(collapsedHtml).toContain('data-testid="setup-section-summary-geometry"');
      expect(collapsedHtml).not.toContain('data-testid="geometry-group-chamber"');
      expect(collapsedHtml).not.toContain('data-testid="geometry-group-electrodes"');
      expect(collapsedHtml).toContain(locale === 'pl' ? 'Rozstaw 20 mm' : 'Gap 20 mm');
      expect(collapsedHtml).not.toContain('A/V');
      expect(collapsedHtml).not.toContain('L<sub>a</sub>');
    }
  });

  it('exercises Export3DMenu interactive open, STL/OBJ dispatch, schematic warning, 2D/WebGL unavailable, blocked, and error+retry flows', async () => {
    interface TestNode {
      tag: string;
      props: Record<string, unknown>;
      children: Array<TestNode | string>;
      focus: ReturnType<typeof vi.fn>;
    }
    const noop = () => {};
    const hostConfig = {
      supportsMutation: true,
      supportsPersistence: false,
      supportsHydration: false,
      supportsMicrotasks: true,
      scheduleMicrotask: queueMicrotask,
      isPrimaryRenderer: false,
      now: Date.now,
      createInstance: (tag: string, props: Record<string, unknown>): TestNode => ({
        tag,
        props: { ...props },
        children: [],
        focus: vi.fn(),
      }),
      createTextInstance: (text: string) => text,
      appendInitialChild: (parent: TestNode, child: TestNode | string) => {
        parent.children.push(child);
      },
      appendChild: (parent: TestNode, child: TestNode | string) => {
        parent.children.push(child);
      },
      appendChildToContainer: (
        container: { children: Array<TestNode | string> },
        child: TestNode | string
      ) => {
        container.children.push(child);
      },
      insertBefore: (parent: TestNode, child: TestNode | string, before: TestNode | string) => {
        const idx = parent.children.indexOf(before);
        if (idx >= 0) parent.children.splice(idx, 0, child);
        else parent.children.push(child);
      },
      insertInContainerBefore: (
        container: { children: Array<TestNode | string> },
        child: TestNode | string,
        before: TestNode | string
      ) => {
        const idx = container.children.indexOf(before);
        if (idx >= 0) container.children.splice(idx, 0, child);
        else container.children.push(child);
      },
      removeChild: (parent: TestNode, child: TestNode | string) => {
        const idx = parent.children.indexOf(child);
        if (idx >= 0) parent.children.splice(idx, 1);
      },
      removeChildFromContainer: (
        container: { children: Array<TestNode | string> },
        child: TestNode | string
      ) => {
        const idx = container.children.indexOf(child);
        if (idx >= 0) container.children.splice(idx, 1);
      },
      prepareUpdate: () => true,
      commitUpdate: (
        node: TestNode,
        _type: string,
        _prevProps: Record<string, unknown>,
        nextProps: Record<string, unknown>
      ) => {
        node.props = { ...nextProps };
      },
      commitTextUpdate: noop,
      clearContainer: (container: { children: Array<TestNode | string> }) => {
        container.children.length = 0;
      },
      finalizeInitialChildren: () => false,
      getRootHostContext: () => ({}),
      getChildHostContext: () => ({}),
      prepareForCommit: () => null,
      resetAfterCommit: noop,
      shouldSetTextContent: () => false,
      getPublicInstance: (inst: TestNode) => inst,
      preparePortalMount: noop,
      scheduleTimeout: setTimeout,
      cancelTimeout: clearTimeout,
      noTimeout: -1,
      getCurrentEventPriority: () => 16,
      getInstanceFromNode: () => null,
      beforeActiveInstanceBlur: noop,
      afterActiveInstanceBlur: noop,
      prepareScopeUpdate: noop,
      getInstanceFromScope: () => null,
      detachDeletedInstance: noop,
      setCurrentUpdatePriority: noop,
      getCurrentUpdatePriority: () => 16,
      resolveUpdatePriority: () => 16,
      maySuspendCommit: () => false,
      preloadInstance: () => true,
      startSuspendingCommit: noop,
      suspendInstance: noop,
      waitForCommitToBeReady: () => null,
      NotPendingTransition: null,
      resetFormInstance: noop,
      requestPostPaintCallback: noop,
      shouldAttemptEagerTransition: () => false,
      trackSchedulerEvent: noop,
      resolveEventType: () => null,
      resolveEventTimeStamp: () => -1.1,
    };

    const reconciler = ReactReconciler(hostConfig as never);
    const findByTestId = (
      nodes: ReadonlyArray<TestNode | string>,
      id: string
    ): TestNode | null => {
      for (const n of nodes) {
        if (typeof n === 'string') continue;
        if (n.props['data-testid'] === id) return n;
        const found = findByTestId(n.children, id);
        if (found) return found;
      }
      return null;
    };
    const collectText = (node: TestNode | string): string =>
      typeof node === 'string' ? node : node.children.map(collectText).join('');

    const listeners = new Map<string, Set<EventListener>>();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: EventListener) => {
        const set = listeners.get(type) ?? new Set<EventListener>();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
    });

    const container: { children: Array<TestNode | string> } = { children: [] };
    const root = reconciler.createContainer(container, 0, null, false, null, '', noop, null);
    const act = async (fn: () => void) => {
      reconciler.flushSync(fn, undefined);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const renderTree = async (element: ReturnType<typeof createElement>) => {
      await act(() => {
        reconciler.updateContainer(element, root, null, null);
      });
    };

    try {
      // 1. Open menu in PL, verify STL + OBJ + schematic non-CAD warning, dispatch STL & OBJ
      const dispatched: string[] = [];
      let failNext = true;
      const onExportFormat = vi.fn((fmt: 'stl' | 'obj') => {
        if (failNext) {
          failNext = false;
          return false;
        }
        dispatched.push(fmt);
        return true;
      });

      await renderTree(
        createElement(Export3DMenu, {
          use2D: false,
          webglSupported: true,
          exportBlocked: false,
          blockedReason: MOBILE_COPY.pl.workerRecovery.exportBlockedTitle,
          onExportFormat,
          t: getDictionary('pl'),
        })
      );

      expect(findByTestId(container.children, 'export-3d-menu')).toBeNull();
      const trigger = findByTestId(container.children, 'export-3d-menu-btn')!;
      await act(() => {
        (trigger.props.onClick as () => void)();
      });

      const menu = findByTestId(container.children, 'export-3d-menu')!;
      expect(menu).not.toBeNull();
      expect(listeners.get('keydown')?.size).toBe(1);
      expect(listeners.get('pointerdown')?.size).toBe(1);
      const stlBtn = findByTestId(container.children, 'export-stl-btn')!;
      const objBtn = findByTestId(container.children, 'export-obj-btn')!;
      const disclaimer = findByTestId(container.children, 'export-3d-disclaimer')!;
      expect(collectText(stlBtn)).toContain('STL (.stl)');
      expect(collectText(stlBtn)).toContain('Druk 3D');
      expect(collectText(objBtn)).toContain('OBJ (.obj)');
      expect(collectText(objBtn)).toContain('Blender');
      expect(collectText(disclaimer)).toContain('nie jest to dokumentacja CAD');

      // First click returns false (scene not ready) -> shows error + retry without closing menu
      await act(() => {
        (stlBtn.props.onClick as () => void)();
      });
      const errorBox = findByTestId(container.children, 'export-3d-menu-error')!;
      expect(errorBox).not.toBeNull();
      const retryBtn = findByTestId(container.children, 'export-3d-retry-btn')!;
      await act(() => {
        (retryBtn.props.onClick as () => void)();
      });
      expect(dispatched).toEqual(['stl']);
      expect(findByTestId(container.children, 'export-3d-menu')).toBeNull();
      expect(listeners.get('keydown')?.size ?? 0).toBe(0);
      expect(listeners.get('pointerdown')?.size ?? 0).toBe(0);

      // Reopen & verify Escape closes menu cleanly and restores focus to trigger button
      const triggerBeforeEsc = findByTestId(container.children, 'export-3d-menu-btn')!;
      triggerBeforeEsc.focus.mockClear();
      await act(() => {
        (triggerBeforeEsc.props.onClick as () => void)();
      });
      expect(findByTestId(container.children, 'export-3d-menu')).not.toBeNull();
      await act(() => {
        for (const fn of Array.from(listeners.get('keydown') ?? [])) {
          fn({ key: 'Escape', preventDefault: noop } as unknown as Event);
        }
      });
      expect(findByTestId(container.children, 'export-3d-menu')).toBeNull();
      expect(triggerBeforeEsc.focus).toHaveBeenCalledTimes(1);

      // Reopen & dispatch OBJ
      await act(() => {
        (findByTestId(container.children, 'export-3d-menu-btn')!.props.onClick as () => void)();
      });
      await act(() => {
        (findByTestId(container.children, 'export-obj-btn')!.props.onClick as () => void)();
      });
      expect(dispatched).toEqual(['stl', 'obj']);

      // 2. 2D mode with WebGL supported: disables STL/OBJ and offers Switch to 3D action
      const onSwitchTo3D = vi.fn();
      await renderTree(
        createElement(Export3DMenu, {
          use2D: true,
          webglSupported: true,
          exportBlocked: false,
          blockedReason: MOBILE_COPY.en.workerRecovery.exportBlockedTitle,
          onExportFormat,
          onSwitchTo3D,
          t: getDictionary('en'),
        })
      );
      await act(() => {
        (findByTestId(container.children, 'export-3d-menu-btn')!.props.onClick as () => void)();
      });
      expect(findByTestId(container.children, 'export-stl-btn')!.props.disabled).toBe(true);
      expect(findByTestId(container.children, 'export-obj-btn')!.props.disabled).toBe(true);
      expect(collectText(findByTestId(container.children, 'export-3d-unavailable')!)).toContain(
        '2D schematic view is active'
      );
      const switchBtn = findByTestId(container.children, 'export-3d-switch-3d-btn')!;
      await act(() => {
        (switchBtn.props.onClick as () => void)();
      });
      expect(onSwitchTo3D).toHaveBeenCalledTimes(1);

      // 3. WebGL unavailable: explains WebGL2 requirement, no Switch to 3D button
      await renderTree(
        createElement(Export3DMenu, {
          use2D: true,
          webglSupported: false,
          exportBlocked: false,
          blockedReason: MOBILE_COPY.en.workerRecovery.exportBlockedTitle,
          onExportFormat,
          t: getDictionary('en'),
        })
      );
      expect(findByTestId(container.children, 'export-3d-switch-3d-btn')).toBeNull();
      expect(collectText(findByTestId(container.children, 'export-3d-unavailable')!)).toContain(
        'WebGL2'
      );
    } finally {
      await act(() => {
        reconciler.updateContainer(null, root, null, null);
      });
      expect(listeners.get('keydown')?.size ?? 0).toBe(0);
      expect(listeners.get('pointerdown')?.size ?? 0).toBe(0);
      vi.unstubAllGlobals();
    }
  });
});
