import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MOBILE_COPY } from '../../src/app/mobileCopy.ts';
import {
  createBlankCustomAnodeDraft,
  createCustomAnodeProfile,
} from '../../src/data/catalogs/customMaterials.ts';
import { resolveAnodeThicknessDomain } from '../../src/data/catalogs/materials.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  ElectricalTrajectoryChart,
  EfficiencyEnergyTrajectoryChart,
  SubstrateBiologyTrajectoryChart,
} from '../../src/features/experiment/ExperimentCharts.tsx';
import { ExplorePanel } from '../../src/features/explore/ExplorePanel.tsx';
import { LivePredictionBar } from '../../src/features/lab/LivePredictionBar.tsx';
import {
  CathodeTafelChart,
  HalfCellPolarizationChart,
  L2PorousAnodeProfileChart,
  LossBreakdownChart,
  PolarizationChart,
} from '../../src/features/research/AnalysisMiniCharts.tsx';
import { ANALYSIS_CHART_I18N } from '../../src/features/research/analysisChartI18n.ts';
import { SHOWCASE_CHAPTERS, SHOWCASE_UI } from '../../src/features/showcase/ShowcaseChapters.ts';
import { ShowcaseHud, type ShowcaseHudProps } from '../../src/features/showcase/ShowcaseHud.tsx';
import {
  clampShowcaseAnodeThicknessMm,
  resolveShowcaseAnodeMaterialPatch,
  SHOWCASE_CARBON_CLOTH_THICKNESS_M,
} from '../../src/features/showcase/ShowcaseShell.tsx';
import { dictionaries } from '../../src/i18n/index.ts';
import { Reactor2DFallback } from '../../src/scene/Reactor2DFallback.tsx';
import {
  computeAirCathodeLayout,
  computeDualChamberLayout,
} from '../../src/scene/reactors/sharedHardware.tsx';
import { resolveAtomicScenePair, SCENE_COPY } from '../../src/scene/sceneCopy.ts';
import { needsCanonicalExportRemount } from '../../src/scene/StudioScene.tsx';
import {
  analyzePolarizationCurve,
  classifyDominantLoss,
  diagnoseLimitingMechanism,
  diffExperimentConfig,
  evaluateStabilization,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
  snapshotToHistoryPoint,
  validateConfig,
} from '../../src/simulation/engine.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { ExperimentDomainState } from '../../src/worker/protocol.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      keys.push(...collectKeys(val as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

function collectStringValues(
  obj: Record<string, unknown>,
  prefix = ''
): Array<{ path: string; value: string }> {
  const out: Array<{ path: string; value: string }> = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof val === 'string') {
      out.push({ path, value: val });
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out.push(...collectStringValues(val as Record<string, unknown>, path));
    }
  }
  return out;
}

function buildResolvedFixture(
  overrides: Partial<SimulationConfig> = {},
  basePreset: SimulationConfig = AIR_CATHODE_MFC_PRESET
) {
  const cfg: SimulationConfig = {
    ...cloneConfig(basePreset),
    ...overrides,
  };
  const refState = createDevelopedReferenceState(cfg);
  const snapshot = buildSnapshot(refState, cfg, 'reference');
  const polarization = computePolarizationCurve(refState, cfg);
  const polarizationAnalysis = analyzePolarizationCurve(refState, cfg, polarization);
  const dominantLoss = classifyDominantLoss(snapshot);
  const limitingDiagnosis = diagnoseLimitingMechanism(cfg, refState, snapshot, polarization);
  const expState = createExperimentInitialState(cfg, 'fresh');
  const expSnapshot = buildSnapshot(expState, cfg, 'experiment');
  const pt0 = snapshotToHistoryPoint(expSnapshot);
  const pt1 = {
    ...pt0,
    timeS: 86400 * 5,
    voltageV: pt0.voltageV * 1.12,
    powerDensityWpm2: pt0.powerDensityWpm2 * 1.25,
  };
  const history = [pt0, pt1];
  const experiment: ExperimentDomainState = {
    config: cfg,
    initialConfig: cloneConfig(cfg),
    initialCondition: 'fresh',
    initialState: { ...expState },
    durationDays: 30,
    snapshot: expSnapshot,
    history,
    events: [],
    appliedEventCount: 0,
    stabilization: evaluateStabilization(history, cfg),
    sanityChecks: runPhysicsSanityChecks(expSnapshot, cfg),
    runState: 'paused',
    running: false,
    speedMultiplier: 43200,
    generation: 1,
  };
  return {
    cfg,
    snapshot,
    polarization,
    polarizationAnalysis,
    dominantLoss,
    limitingDiagnosis,
    experiment,
  };
}

const NOOP = () => {};

function buildShowcaseHudProps(
  fixture: ReturnType<typeof buildResolvedFixture>,
  overrides: Partial<ShowcaseHudProps> = {}
): ShowcaseHudProps {
  const ch5 = SHOWCASE_CHAPTERS.find((c) => c.id === 'porous-l2')!;
  return {
    chapter: ch5,
    chapterIndex: 4,
    locale: 'en',
    studioTheme: 'light',
    use2D: false,
    cleanMode: false,
    autoLoop: false,
    isFullscreen: false,
    anatomyView: 'exploded',
    activeL2Field: 'substrate',
    config: fixture.cfg,
    requestedConfig: fixture.cfg,
    snapshot: fixture.snapshot,
    limitingDiagnosis: fixture.limitingDiagnosis,
    optimalResistanceOhm: fixture.polarizationAnalysis.optimalResistanceOhm,
    experiment: fixture.experiment,
    onSelectChapter: NOOP,
    onPrevChapter: NOOP,
    onNextChapter: NOOP,
    onToggleCleanMode: NOOP,
    onToggleAutoLoop: NOOP,
    onToggleFullscreen: NOOP,
    onToggleTheme: NOOP,
    onChangeLocale: NOOP,
    onExit: NOOP,
    onAnatomyViewChange: NOOP,
    onTopologyChange: NOOP,
    onSelectMicrobePreset: NOOP,
    onExternalResistanceChange: NOOP,
    onMatchOptimalResistance: NOOP,
    onToggleOcv: NOOP,
    onL2FieldChange: NOOP,
    onAnodeThicknessMmChange: NOOP,
    onSelectAnodeMaterial: NOOP,
    onTimelapsePlayPause: NOOP,
    onTimelapseRestart: NOOP,
    onTimelapseSeekDay: NOOP,
    onTimelapseSpeedChange: NOOP,
    ...overrides,
  };
}

describe('Issue #37 — Atomic {config, snapshot} scene & Showcase identity', () => {
  it('binds reference scene strictly to resolvedLiveConfig during delayed/coalesced edits and failed solves', () => {
    const resolved = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    });
    const aheadLiveConfig: SimulationConfig = {
      ...cloneConfig(resolved.cfg),
      topology: 'dual-chamber-hcell',
      fidelity: 'L1',
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.00035,
    };

    // Delayed L2 solve in flight: ahead liveConfig differs from resolvedLiveConfig
    const updating = resolveAtomicScenePair({
      sceneSource: 'reference',
      liveConfig: aheadLiveConfig,
      liveConfigRevision: 5,
      resolvedLiveConfig: resolved.cfg,
      referenceConfig: resolved.cfg,
      referenceSnapshot: resolved.snapshot,
      referenceLiveConfigRevision: 4,
      referenceStatus: 'updating',
      referenceError: null,
      isLiveUpdating: true,
      workerHealth: 'healthy',
      workerError: null,
      experimentConfig: resolved.experiment.config,
      experimentSnapshot: resolved.experiment.snapshot,
    });

    expect(updating.config).toBe(resolved.cfg);
    expect(updating.snapshot).toBe(resolved.snapshot);
    expect(updating.config.anodeThicknessM).toBe(0.01);
    expect(updating.config.anodeMaterialId).toBe('carbon-felt');
    expect(updating.config.topology).toBe('air-cathode-mfc');
    expect(updating.status).toBe('updating');
    expect(updating.isOutOfSync).toBe(true);
    expect(updating.needsWorkerRestart).toBe(false);

    // Fatal worker error after edit: still preserves last valid atomic pair & flags restart
    const fatal = resolveAtomicScenePair({
      sceneSource: 'reference',
      liveConfig: aheadLiveConfig,
      liveConfigRevision: 5,
      resolvedLiveConfig: resolved.cfg,
      referenceConfig: resolved.cfg,
      referenceSnapshot: resolved.snapshot,
      referenceLiveConfigRevision: 4,
      referenceStatus: 'error',
      referenceError: 'Worker terminated unexpectedly',
      isLiveUpdating: false,
      workerHealth: 'fatal',
      workerError: 'Worker terminated unexpectedly',
      experimentConfig: resolved.experiment.config,
      experimentSnapshot: resolved.experiment.snapshot,
    });

    expect(fatal.config).toBe(resolved.cfg);
    expect(fatal.snapshot).toBe(resolved.snapshot);
    expect(fatal.status).toBe('error');
    expect(fatal.errorMessage).toContain('Worker terminated');
    expect(fatal.isOutOfSync).toBe(true);
    expect(fatal.needsWorkerRestart).toBe(true);

    // Settled ready state when revisions and object identity match
    const ready = resolveAtomicScenePair({
      sceneSource: 'reference',
      liveConfig: resolved.cfg,
      liveConfigRevision: 4,
      resolvedLiveConfig: resolved.cfg,
      referenceConfig: resolved.cfg,
      referenceSnapshot: resolved.snapshot,
      referenceLiveConfigRevision: 4,
      referenceStatus: 'ready',
      referenceError: null,
      isLiveUpdating: false,
      workerHealth: 'healthy',
      workerError: null,
      experimentConfig: resolved.experiment.config,
      experimentSnapshot: resolved.experiment.snapshot,
    });

    expect(ready.status).toBe('ready');
    expect(ready.isOutOfSync).toBe(false);
    expect(ready.errorMessage).toBeNull();

    // Band 2 Experiment mode stays independent of pending Band 1 edits
    const expView = resolveAtomicScenePair({
      sceneSource: 'experiment',
      liveConfig: aheadLiveConfig,
      liveConfigRevision: 5,
      resolvedLiveConfig: resolved.cfg,
      referenceConfig: resolved.cfg,
      referenceSnapshot: resolved.snapshot,
      referenceLiveConfigRevision: 4,
      referenceStatus: 'updating',
      referenceError: null,
      isLiveUpdating: true,
      workerHealth: 'healthy',
      workerError: null,
      experimentConfig: resolved.experiment.config,
      experimentSnapshot: resolved.experiment.snapshot,
    });
    expect(expView.config).toBe(resolved.experiment.config);
    expect(expView.snapshot).toBe(resolved.experiment.snapshot);
    expect(expView.status).toBe('ready');
  });

  it('renders localized pending and error recovery states in 2D Lab view (EN & PL) with atomic resolved L2 labels', () => {
    const resolvedL2 = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    });

    const htmlUpdatingEn = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: resolvedL2.cfg,
        snapshot: resolvedL2.snapshot,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: NOOP,
        t: dictionaries.en,
        syncStatus: 'updating',
      })
    );
    expect(htmlUpdatingEn).toContain('data-sync-status="updating"');
    expect(htmlUpdatingEn).toContain('data-testid="scene-sync-status"');
    expect(htmlUpdatingEn).toContain(SCENE_COPY.en.syncUpdatingBadge);
    expect(htmlUpdatingEn).toContain('10.0 mm');

    const htmlErrorPl = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: resolvedL2.cfg,
        snapshot: resolvedL2.snapshot,
        studioTheme: 'dark',
        selectedPart: null,
        onSelectPart: NOOP,
        t: dictionaries.pl,
        syncStatus: 'error',
        syncError: 'Błąd krytyczny',
        needsWorkerRestart: true,
        onRetrySync: NOOP,
      })
    );
    expect(htmlErrorPl).toContain('data-sync-status="error"');
    expect(htmlErrorPl).toContain('data-testid="scene-sync-error"');
    expect(htmlErrorPl).toContain('data-testid="scene-sync-retry-btn"');
    expect(htmlErrorPl).toContain(SCENE_COPY.pl.syncErrorBadge);
    expect(htmlErrorPl).toContain(SCENE_COPY.pl.syncRestartBtn);
    expect(htmlErrorPl).toContain('10,0 mm');
  });

  it('renders atomic resolved L2 profile labels alongside responsive requested controls and pending/error banners in Showcase Ch5 (EN & PL)', () => {
    const resolvedL2 = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    });
    const requestedAhead: SimulationConfig = {
      ...cloneConfig(resolvedL2.cfg),
      anodeThicknessM: 0.018,
    };

    const htmlUpdatingPl = renderToStaticMarkup(
      createElement(
        ShowcaseHud,
        buildShowcaseHudProps(resolvedL2, {
          locale: 'pl',
          requestedConfig: requestedAhead,
          syncStatus: 'updating',
        })
      )
    );

    expect(htmlUpdatingPl).toContain('data-sync-status="updating"');
    expect(htmlUpdatingPl).toContain('data-testid="showcase-sync-status"');
    expect(htmlUpdatingPl).toContain(SHOWCASE_UI.pl.syncUpdatingBadge);
    // L2 colorbar axis stays pinned to resolved 10,0 mm while slider reflects requested 18,0 mm
    expect(htmlUpdatingPl).toContain('10,0 mm');
    expect(htmlUpdatingPl).toContain('18,0 mm');

    const htmlErrorEn = renderToStaticMarkup(
      createElement(
        ShowcaseHud,
        buildShowcaseHudProps(resolvedL2, {
          locale: 'en',
          studioTheme: 'dark',
          use2D: true,
          requestedConfig: requestedAhead,
          syncStatus: 'error',
          syncError: 'Solve failed',
          needsWorkerRestart: false,
          onRetrySync: NOOP,
        })
      )
    );
    expect(htmlErrorEn).toContain('data-testid="showcase-sync-error"');
    expect(htmlErrorEn).toContain('data-testid="showcase-sync-retry-btn"');
    expect(htmlErrorEn).toContain(SHOWCASE_UI.en.syncRetryBtn);
  });
});

describe('Cross-Seam Contract #1 — Showcase Ch5 fixed carbon-cloth thickness & read-only display', () => {
  it('sets carbon-cloth to exact 0.35 mm (0.00035 m) and renders read-only thickness without slider', () => {
    const patchCloth = resolveShowcaseAnodeMaterialPatch('carbon-cloth', 0.01, 0.01);
    expect(patchCloth.anodeMaterialId).toBe('carbon-cloth');
    expect(patchCloth.anodeThicknessM).toBe(SHOWCASE_CARBON_CLOTH_THICKNESS_M);
    expect(patchCloth.anodeThicknessM).toBe(0.00035);
    expect(patchCloth.anodeThicknessState).toBe('wet_uncompressed');

    const clothConfig: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      ...patchCloth,
    };
    expect(validateConfig(clothConfig).valid).toBe(true);

    // Switching back to carbon-felt / graphite-brush restores valid porous thickness
    const patchFelt = resolveShowcaseAnodeMaterialPatch('carbon-felt', 0.00035, 0.012);
    expect(patchFelt.anodeThicknessM).toBe(0.012);
    const patchBrush = resolveShowcaseAnodeMaterialPatch('graphite-brush', 0.00035, 0.01);
    expect(patchBrush.anodeThicknessM).toBe(0.01);

    const fixture = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.00035,
    });
    const htmlClothPl = renderToStaticMarkup(
      createElement(
        ShowcaseHud,
        buildShowcaseHudProps(fixture, {
          locale: 'pl',
        })
      )
    );
    expect(htmlClothPl).toContain('data-testid="showcase-thickness-fixed-readout"');
    expect(htmlClothPl).toContain('0,35 mm');
    expect(htmlClothPl).not.toContain('data-testid="showcase-thickness-slider"');
  });

  it('routes ShowcaseHud, ShowcaseShell, sharedHardware 3D layouts, and Reactor2DFallback through canonical resolveAnodeThicknessDomain / resolveAnodeThickness / resolveAnodeMaterial', () => {
    // 1. Custom brush anode with adjustable range [3, 18] mm
    const baseDraft = createBlankCustomAnodeDraft('Lab Recycled Carbon Brush');
    const customBrush = createCustomAnodeProfile({
      ...baseDraft,
      structureClass: 'brush',
      fallbackReferenceAnodeId: 'graphite-brush',
      solverParameters: {
        ...baseDraft.solverParameters,
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.003, 0.018],
        referenceThicknessM: {
          value: 0.008,
          unit: 'm',
          basis: 'wet_uncompressed',
          status: 'measured',
          conditions: '25 °C wet',
          method: 'caliper',
          source: 'local lab',
        },
      },
    });

    const customBrushFixture = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: customBrush.profileId,
      customAnodeProfile: customBrush,
      anodeThicknessM: 0.012,
    });
    // Out-of-domain raw config.anodeThicknessM (25 mm > custom max 18 mm) must resolve through resolveAnodeThickness -> 18 mm
    const outOfRangeBrushConfig: SimulationConfig = {
      ...cloneConfig(customBrushFixture.cfg),
      anodeThicknessM: 0.025,
    };

    // 3D layouts MUST render custom brush structureClass as brush geometry AND use effective thickness (18 mm, not 25 mm)
    const airBrushLayout = computeAirCathodeLayout(outOfRangeBrushConfig, 'overview');
    const hcellBrushLayout = computeDualChamberLayout(outOfRangeBrushConfig, 'overview');
    expect(airBrushLayout.isBrush).toBe(true);
    expect(hcellBrushLayout.isBrush).toBe(true);
    const airThickDetail = airBrushLayout.scaleStatus.dimensions.find(
      (d) => d.key === 'anodeThickness'
    );
    const hcellThickDetail = hcellBrushLayout.scaleStatus.dimensions.find(
      (d) => d.key === 'anodeThickness'
    );
    expect(airThickDetail?.physicalM).toBeCloseTo(0.018, 6);
    expect(hcellThickDetail?.physicalM).toBeCloseTo(0.018, 6);

    // 2D fallback uses effective resolved thickness (18,0 mm in PL, not raw 25,0 mm)
    const fb2dPl = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: outOfRangeBrushConfig,
        snapshot: customBrushFixture.snapshot,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: NOOP,
        t: dictionaries.pl,
      })
    );
    expect(fb2dPl).toContain('18,0 mm');
    expect(fb2dPl).not.toContain('25,0 mm');
    expect(fb2dPl).toContain('url(#pat-2d-brush)');

    // ShowcaseHud Ch5 renders adjustable slider using canonical custom domain [3, 18] mm (not hardcoded [2, 20]/[5, 25])
    const showcaseBrushPl = renderToStaticMarkup(
      createElement(
        ShowcaseHud,
        buildShowcaseHudProps(customBrushFixture, {
          locale: 'pl',
          config: outOfRangeBrushConfig,
          requestedConfig: outOfRangeBrushConfig,
          activeL2Field: 'phi_l',
        })
      )
    );
    expect(showcaseBrushPl).toContain('data-testid="showcase-thickness-slider"');
    expect(showcaseBrushPl).toContain('min="3"');
    expect(showcaseBrushPl).toContain('max="18"');
    expect(showcaseBrushPl).toContain('18,0 mm');
    expect(showcaseBrushPl).not.toContain('25,0 mm');
    // Polish L2 colorbar values use comma decimals (zero dot decimals in sc-l2-scale)
    const scaleMatch = showcaseBrushPl.match(/<div class="sc-l2-scale">([\s\S]*?)<\/div>/);
    expect(scaleMatch?.[1]).toBeTruthy();
    expect(scaleMatch![1]).toMatch(/\d,\d{2}/);
    expect(scaleMatch![1]).not.toMatch(/\d\.\d/);

    // ShowcaseShell clamping helper routes through canonical resolveAnodeThicknessDomain
    expect(clampShowcaseAnodeThicknessMm(1, customBrushFixture.cfg)).toBeCloseTo(0.003, 9);
    expect(clampShowcaseAnodeThicknessMm(25, customBrushFixture.cfg)).toBeCloseTo(0.018, 9);
    expect(clampShowcaseAnodeThicknessMm(10, customBrushFixture.cfg)).toBeCloseTo(0.01, 9);

    // Built-in carbon-felt slider matches canonical catalog bounds (0.5–30 mm)
    const feltDomain = resolveAnodeThicknessDomain('carbon-felt');
    const feltFixture = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    });
    const showcaseFeltEn = renderToStaticMarkup(
      createElement(ShowcaseHud, buildShowcaseHudProps(feltFixture, { locale: 'en' }))
    );
    expect(showcaseFeltEn).toContain(
      `min="${Number((feltDomain.adjustableRangeM![0] * 1000).toFixed(2))}"`
    );
    expect(showcaseFeltEn).toContain(
      `max="${Number((feltDomain.adjustableRangeM![1] * 1000).toFixed(2))}"`
    );

    // Fixed carbon-paper (0.19 mm) ignores stale raw 12 mm config.anodeThicknessM everywhere
    const stalePaperFixture = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-paper',
      anodeThicknessM: 0.012,
    });
    expect(clampShowcaseAnodeThicknessMm(8, stalePaperFixture.cfg)).toBeNull();
    const paperShowcasePl = renderToStaticMarkup(
      createElement(
        ShowcaseHud,
        buildShowcaseHudProps(stalePaperFixture, {
          locale: 'pl',
          activeL2Field: 'oxygen',
        })
      )
    );
    expect(paperShowcasePl).toContain('data-testid="showcase-thickness-fixed-readout"');
    expect(paperShowcasePl).toContain('0,19 mm');
    expect(paperShowcasePl).not.toContain('12,0 mm');

    const paper2dPl = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: stalePaperFixture.cfg,
        snapshot: stalePaperFixture.snapshot,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: NOOP,
        t: dictionaries.pl,
      })
    );
    expect(paper2dPl).toContain('0,19 mm');
    expect(paper2dPl).not.toContain('12,0 mm');
  });
});

describe('Issue #42 — Canonical assembled hardware export guard across camera presets', () => {
  it('exports live group directly only in settled overview and remounts canonical assembled hardware for cutaway/exploded/microscope/micro-EET', () => {
    expect(
      needsCanonicalExportRemount({
        hideFrontWall: false,
        targetExplodeFactor: 0,
        currentExplodeFactor: 0,
        overrideMicroEet: false,
      })
    ).toBe(false);

    expect(
      needsCanonicalExportRemount({
        hideFrontWall: true,
        targetExplodeFactor: 0,
        currentExplodeFactor: 0,
        overrideMicroEet: false,
      })
    ).toBe(true);

    expect(
      needsCanonicalExportRemount({
        hideFrontWall: false,
        targetExplodeFactor: 1,
        currentExplodeFactor: 1,
        overrideMicroEet: false,
      })
    ).toBe(true);

    expect(
      needsCanonicalExportRemount({
        hideFrontWall: false,
        targetExplodeFactor: 0,
        currentExplodeFactor: 0.35,
        overrideMicroEet: false,
      })
    ).toBe(true);

    expect(
      needsCanonicalExportRemount({
        hideFrontWall: false,
        targetExplodeFactor: 0,
        currentExplodeFactor: 0,
        overrideMicroEet: true,
      })
    ).toBe(true);
  });
});

describe('Issue #6 §3 — Default-locale fallback, PL comma formatting, interactive analysis charts & EN/PL key parity', () => {
  it('resolves default locale cleanly in LivePredictionBar and ExperimentCharts without broken daysUnit === "days" bug', () => {
    const fixture = buildResolvedFixture({}, DUAL_CHAMBER_HCELL_PRESET);

    const barEnNoLocale = renderToStaticMarkup(
      createElement(LivePredictionBar, {
        config: fixture.cfg,
        snapshot: fixture.snapshot,
        dominantLoss: fixture.dominantLoss,
        limitingDiagnosis: fixture.limitingDiagnosis,
        t: dictionaries.en,
      })
    );
    // English must format decimals with '.' (not forced into PL comma!)
    expect(barEnNoLocale).toMatch(/\d\.\d{3} V/);
    expect(barEnNoLocale).not.toMatch(/\d,\d{3} V/);

    const barPlNoLocale = renderToStaticMarkup(
      createElement(LivePredictionBar, {
        config: fixture.cfg,
        snapshot: fixture.snapshot,
        dominantLoss: fixture.dominantLoss,
        limitingDiagnosis: fixture.limitingDiagnosis,
        t: dictionaries.pl,
      })
    );
    expect(barPlNoLocale).toMatch(/\d,\d{3} V/);

    const expChartEnNoLocale = renderToStaticMarkup(
      createElement(ElectricalTrajectoryChart, {
        history: fixture.experiment.history,
        events: [],
        t: dictionaries.en,
      })
    );
    expect(expChartEnNoLocale).toContain(MOBILE_COPY.en.chartInspect.tableSummary);
    expect(expChartEnNoLocale).toMatch(/\d\.\d{2}/);

    const expChartPlNoLocale = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        createElement(ElectricalTrajectoryChart, {
          history: fixture.experiment.history,
          events: [],
          t: dictionaries.pl,
        }),
        createElement(SubstrateBiologyTrajectoryChart, {
          history: fixture.experiment.history,
          events: [],
          t: dictionaries.pl,
        }),
        createElement(EfficiencyEnergyTrajectoryChart, {
          history: fixture.experiment.history,
          events: [],
          t: dictionaries.pl,
        })
      )
    );
    expect(expChartPlNoLocale).toContain(MOBILE_COPY.pl.chartInspect.tableSummary);
    expect(expChartPlNoLocale).toMatch(/\d,\d{2}/);

    // ExplorePanel formats power density with Polish comma decimal in PL
    const mockSim: SimulationController = {
      liveConfig: fixture.cfg,
      liveConfigRevision: 1,
      resolvedLiveConfig: fixture.cfg,
      reference: {
        config: fixture.cfg,
        snapshot: fixture.snapshot,
        polarization: fixture.polarization,
        polarizationAnalysis: fixture.polarizationAnalysis,
        sensitivity: [],
        dominantLoss: fixture.dominantLoss,
        limitingDiagnosis: fixture.limitingDiagnosis,
        sanityChecks: [],
        generation: 1,
        liveConfigRevision: 1,
      },
      referenceStatus: 'ready',
      referenceError: null,
      canSaveReference: true,
      workerHealth: 'healthy',
      restartWorker: NOOP,
      experiment: fixture.experiment,
      configDiff: diffExperimentConfig(fixture.cfg, fixture.cfg),
      isLiveUpdating: false,
      error: null,
      updateLiveConfig: NOOP,
      setLiveConfig: NOOP,
      refreshReferenceAnalytics: NOOP,
      expPlay: NOOP,
      expPause: NOOP,
      expStep: NOOP,
      expSeek: NOOP,
      expSetSpeed: NOOP,
      expSetInitialCondition: NOOP,
      expSetDuration: NOOP,
      expReset: NOOP,
      expReplayProtocol: NOOP,
      expLoadProtocolManifest: NOOP,
      expApplyIntervention: NOOP,
      runQuickPairCompare: NOOP,
      runMatchedMaterialCompare: () => 1,
      runExperimentalCalibration: () => 1,
      cancelExperimentalCalibration: NOOP,
    };
    const explorePlHtml = renderToStaticMarkup(
      createElement(ExplorePanel, {
        sim: mockSim,
        t: dictionaries.pl,
        locale: 'pl',
        selectedPart: null,
        onClearSelectedPart: NOOP,
        onScrollToExperiment: NOOP,
      })
    );
    expect(explorePlHtml).toMatch(/\d+,\d mW\/m²/);
    expect(SCENE_COPY.en.exportSchematicDisclaimer).toContain('not fabrication-grade CAD');
    expect(SCENE_COPY.pl.exportSchematicDisclaimer).toContain('nie jest to dokumentacja CAD');
  });

  it('renders interactive role="button" point targets and accessible tabular fallbacks across all 5 AnalysisMiniCharts in PL & EN', () => {
    const l2Fixture = buildResolvedFixture({
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    });

    const htmlPl = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        createElement(PolarizationChart, {
          points: l2Fixture.polarization,
          voltageLabel: 'Napięcie',
          powerLabel: 'Moc',
          operatingPoint: l2Fixture.polarizationAnalysis.fixedLoadPoint,
          peakPowerPoint: l2Fixture.polarizationAnalysis.peakPowerPoint,
          anodeAreaCm2: 25,
          cathodeAreaCm2: 25,
          t: dictionaries.pl,
          locale: 'pl',
        }),
        createElement(HalfCellPolarizationChart, {
          points: l2Fixture.polarization,
          operatingPoint: l2Fixture.polarizationAnalysis.fixedLoadPoint,
          peakPowerPoint: l2Fixture.polarizationAnalysis.peakPowerPoint,
          refScale: 'SHE',
          temperatureK: l2Fixture.cfg.temperatureK,
          isL0: false,
          anodeAreaCm2: 25,
          cathodeAreaCm2: 25,
          t: dictionaries.pl,
          locale: 'pl',
        }),
        createElement(CathodeTafelChart, {
          tafel: l2Fixture.polarizationAnalysis.cathodeTafel,
          t: dictionaries.pl,
          locale: 'pl',
        }),
        createElement(LossBreakdownChart, {
          lossBreakdown: l2Fixture.snapshot.outputs.lossBreakdown,
          ohmicBreakdown: l2Fixture.snapshot.outputs.ohmicBreakdown,
          t: dictionaries.pl,
          locale: 'pl',
        }),
        createElement(L2PorousAnodeProfileChart, {
          profile: l2Fixture.snapshot.l2Profile,
          t: dictionaries.pl,
          locale: 'pl',
        })
      )
    );

    for (const tableId of [
      'polarization-data-table',
      'half-cell-data-table',
      'cathode-tafel-data-table',
      'loss-breakdown-data-table',
      'l2-profile-data-table',
    ]) {
      expect(htmlPl).toContain(`data-testid="${tableId}"`);
    }
    expect(htmlPl).toContain(ANALYSIS_CHART_I18N.pl.tableSummary);
    expect(htmlPl).toContain('role="button"');
    expect(htmlPl).toMatch(/\d,\d/);
  });

  it('maintains 100% EN/PL structural key parity and Polish decimal/terminology hygiene across Wave 2A copy modules', () => {
    const pairs: ReadonlyArray<[string, Record<string, unknown>, Record<string, unknown>]> = [
      [
        'MOBILE_COPY',
        MOBILE_COPY.en as unknown as Record<string, unknown>,
        MOBILE_COPY.pl as unknown as Record<string, unknown>,
      ],
      [
        'SCENE_COPY',
        SCENE_COPY.en as unknown as Record<string, unknown>,
        SCENE_COPY.pl as unknown as Record<string, unknown>,
      ],
      [
        'SHOWCASE_UI',
        SHOWCASE_UI.en as unknown as Record<string, unknown>,
        SHOWCASE_UI.pl as unknown as Record<string, unknown>,
      ],
      [
        'ANALYSIS_CHART_I18N',
        ANALYSIS_CHART_I18N.en as unknown as Record<string, unknown>,
        ANALYSIS_CHART_I18N.pl as unknown as Record<string, unknown>,
      ],
    ];

    for (const [name, enDict, plDict] of pairs) {
      expect(collectKeys(plDict), `${name} EN/PL key mismatch`).toEqual(collectKeys(enDict));
      for (const { path, value } of collectStringValues(plDict, `${name}.pl`)) {
        expect(value, `${path} uses dot decimal in Polish copy`).not.toMatch(/\d\.\d/);
        expect(value, `${path} contains forbidden Polish mistranslation`).not.toMatch(
          /Spadek stały|nanoprzewod|elektrogeniczn|Rozstrzelon/i
        );
      }
    }
  });
});
