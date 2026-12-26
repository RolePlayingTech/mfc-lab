import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MOBILE_COPY } from '../../src/app/mobileCopy.ts';
import { AIR_CATHODE_MFC_PRESET } from '../../src/data/presets.ts';
import { ViewportLegend } from '../../src/features/lab/ViewportLegend.tsx';
import { ResearchPanel } from '../../src/features/research/ResearchPanel.tsx';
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

  it('renders all 4 collapsible Setup parameter cards expanded by default with locale-aware live value summaries in EN & PL', () => {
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
        expect(html).toContain(`data-testid="setup-section-summary-${group}"`);
      }
      // All 4 cards expanded by default (zero disruption to existing workflows/E2E)
      expect(html.match(/setup-section-toggle-[a-z]+" aria-expanded="true"/g)?.length).toBe(4);
      // Live summaries include exact active organism, substrate, locale-formatted pH, proper L_a subscript,
      // and never duplicate the default catalyst loading string
      expect(html).toContain('Shewanella oneidensis MR-1');
      expect(html).toContain('L<sub>a</sub> =');
      expect(html).not.toContain('(0.5 mg/cm²) (0.5 mg/cm²)');
      expect(html).not.toContain('(0,5 mg/cm²) (0,5 mg/cm²)');
      if (locale === 'pl') {
        expect(html).toContain('pH 7,2');
        expect(html).toContain('Mleczan');
        expect(html).toContain('Zwiń wszystkie');
      } else {
        expect(html).toContain('pH 7.2');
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
