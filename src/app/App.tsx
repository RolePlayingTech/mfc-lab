import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_MFC_CONFIG, getPresetForTopology } from '../data/presets.ts';
import { DynamicExperimentSection } from '../features/experiment/DynamicExperimentSection.tsx';
import { ExplorePanel } from '../features/explore/ExplorePanel.tsx';
import { LivePredictionBar } from '../features/lab/LivePredictionBar.tsx';
import { ViewportLegend } from '../features/lab/ViewportLegend.tsx';
import { ResearchPanel, type ResearchTabId } from '../features/research/ResearchPanel.tsx';
import { detectInitialLocale, getDictionary } from '../i18n/index.ts';
import type { AppMode, Locale, TranslationDictionary } from '../i18n/types.ts';
import { Reactor2DFallback } from '../scene/Reactor2DFallback.tsx';
import { WebGLErrorBoundary } from '../scene/WebGLErrorBoundary.tsx';
import type {
  CameraPreset,
  ReactorPartId,
  SceneExportHandle,
  SceneVisualMode,
  ShowcaseDirectorState,
  StudioTheme,
} from '../scene/types.ts';
import { cloneConfig } from '../simulation/engine.ts';
import { parseSimulationJson, serializeSimulationJson } from '../simulation/serialization.ts';
import type { ReactorTopology, SavedRun } from '../simulation/types.ts';
import { useSimulationWorker } from '../worker/useSimulationWorker.ts';

type WorkspaceMode = AppMode | 'showcase';

const LazyStudioScene = lazy(() =>
  import('../scene/StudioScene.tsx').then((m) => ({ default: m.StudioScene }))
);

const LazyShowcaseShell = lazy(() =>
  import('../features/showcase/ShowcaseShell.tsx').then((m) => ({ default: m.ShowcaseShell }))
);

function detectInitialMode(): WorkspaceMode {
  if (typeof window === 'undefined') return 'research';
  const params = new URLSearchParams(window.location.search);
  const queryMode = params.get('mode')?.toLowerCase();
  if (queryMode === 'showcase') return 'showcase';
  if (queryMode === 'explore') return 'explore';
  return 'research';
}

function formatWarningMessage(code: string, t: TranslationDictionary): string {
  switch (code) {
    case 'temperature_out_of_organism_range':
      return t.warnings.temperatureOutOfRange;
    case 'ph_out_of_organism_range':
      return t.warnings.phOutOfRange;
    case 'substrate_microbe_incompatible':
      return t.warnings.substrateMicrobeIncompatible;
    case 'substrate_microbe_low_compatibility':
      return t.warnings.substrateMicrobeLowCompatibility;
    case 'glucose_fermentation_mediated_couple':
      return t.warnings.glucoseFermentationMediatedCouple;
    case 'tight_spacing_oxygen_crossover':
      return t.warnings.tightSpacingOxygenCrossover;
    case 'catalyst_loading_out_of_range':
      return t.warnings.catalystLoadingOutOfRange;
    case 'gdl_flooding_risk':
      return t.warnings.gdlFloodingRisk;
    case 'supply_limited':
      return t.warnings.supplyLimited;
    case 'transport_limited':
      return t.warnings.transportLimited;
    case 'no_feasible_solution':
      return t.warnings.noFeasibleSolution;
    case 'l2_solver_non_converged':
      return t.warnings.l2SolverNonConverged;
    case 'substrate_depleted_nernst_floor':
      return t.warnings.substrateDepletedNernstFloor;
    case 'back_plate_two_active_faces':
      return t.warnings.backPlateTwoActiveFaces;
    case 'electrode_spacing_exceeds_chamber_depth':
      return t.warnings.electrodeSpacingExceedsChamberDepth;
    default:
      return t.warnings.outOfRange;
  }
}

const RUNS_STORAGE_KEY = 'mfc-lab-saved-runs-v3';

function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    if (!window.WebGL2RenderingContext) return false;
    const ctx = canvas.getContext('webgl2');
    if (!ctx) return false;
    ctx.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function loadStoredRuns(): SavedRun[] {
  try {
    const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = parseSimulationJson<SavedRun[]>(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function App() {
  const [locale, setLocale] = useState<Locale>(() =>
    detectInitialLocale(typeof navigator !== 'undefined' ? navigator.language : 'pl')
  );
  const [mode, setMode] = useState<WorkspaceMode>(() => detectInitialMode());
  const lastLabModeRef = useRef<AppMode>('research');
  const [showcaseDirector, setShowcaseDirector] = useState<ShowcaseDirectorState | null>(null);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [researchTab, setResearchTab] = useState<ResearchTabId>('parameters');
  const [studioTheme, setStudioTheme] = useState<StudioTheme>('light');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [visualMode, setVisualMode] = useState<SceneVisualMode>('flow');
  const [sceneSource, setSceneSource] = useState<'reference' | 'experiment'>('reference');
  const [selectedPart, setSelectedPart] = useState<ReactorPartId | null>(null);
  const [webglSupported, setWebglSupported] = useState<boolean>(() => isWebGLAvailable());
  const [use2D, setUse2D] = useState<boolean>(() => !webglSupported);
  const [cameraResetCounter, setCameraResetCounter] = useState(0);

  const isShowcase = mode === 'showcase';

  const handleSelectMode = useCallback((nextMode: WorkspaceMode) => {
    if (nextMode !== 'showcase') {
      lastLabModeRef.current = nextMode;
      setShowcaseDirector(null);
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        if (url.searchParams.get('mode') === 'showcase') {
          url.searchParams.delete('mode');
          window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
        }
      }
    }
    setMode(nextMode);
  }, []);

  const handleExitShowcase = useCallback(() => {
    handleSelectMode(lastLabModeRef.current);
  }, [handleSelectMode]);

  const [runs, setRuns] = useState<SavedRun[]>(() => loadStoredRuns());
  const [slotAId, setSlotAId] = useState<string | null>(null);
  const [slotBId, setSlotBId] = useState<string | null>(null);

  const sceneRef = useRef<SceneExportHandle>(null);
  const sidePanelRef = useRef<HTMLElement>(null);

  // Sync <html lang> with active locale for screen readers & hyphenation
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  // Reset side-panel scroll position cleanly whenever workspace mode or research tab switches
  useEffect(() => {
    if (sidePanelRef.current) {
      sidePanelRef.current.scrollTop = 0;
    }
  }, [mode, researchTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RUNS_STORAGE_KEY, serializeSimulationJson(runs.slice(0, 20)));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }, [runs]);

  const t = getDictionary(locale);
  const sim = useSimulationWorker(DEFAULT_MFC_CONFIG);

  const liveCfg = sim.liveConfig;
  const refSnap = sim.reference.snapshot;
  const expState = sim.experiment;
  const expDays = expState.snapshot.state.timeS / 86400;

  // Authoritative scene state depends strictly on explicit Scene Source toggle
  const sceneConfig = sceneSource === 'experiment' ? expState.config : liveCfg;
  const sceneSnapshot = sceneSource === 'experiment' ? expState.snapshot : refSnap;

  const scrollToExperiment = () => {
    const el = document.getElementById('dynamic-experiment');
    if (el) {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
  };

  const handleTopologySwitch = (topology: ReactorTopology) => {
    if (liveCfg.topology === topology) return;
    sim.setLiveConfig(getPresetForTopology(topology));
    setSelectedPart(null);
  };

  const handleSaveReferenceRun = () => {
    const id = `ref-${Date.now()}`;
    const name = `${t.topologies[liveCfg.topology].shortName} (${t.research.runs.kindReference})`;
    const saved: SavedRun = {
      id,
      name,
      createdAt: new Date().toISOString(),
      kind: 'reference',
      config: cloneConfig(liveCfg),
      snapshot: refSnap,
      polarization: sim.reference.polarization,
    };
    setRuns((prev) => [saved, ...prev].slice(0, 20));
    if (!slotAId) setSlotAId(id);
    else if (!slotBId) setSlotBId(id);
  };

  const handleSaveExperimentTrajectory = () => {
    const id = `exp-${Date.now()}`;
    const condLabel = t.experiment.inoculum[expState.initialCondition];
    const name = `${t.topologies[expState.config.topology].shortName} · ${condLabel} (${expDays.toFixed(1)}d)`;
    const saved: SavedRun = {
      id,
      name,
      createdAt: new Date().toISOString(),
      kind: 'experiment',
      config: cloneConfig(expState.config),
      snapshot: expState.snapshot,
      polarization: [],
      initialCondition: expState.initialCondition,
      durationDays: expState.durationDays,
      history: [...expState.history],
      events: [...expState.events],
      stabilization: expState.stabilization,
    };
    setRuns((prev) => [saved, ...prev].slice(0, 20));
    if (!slotAId) setSlotAId(id);
    else if (!slotBId) setSlotBId(id);
  };

  const handleQuickPairCompare = () => {
    sim.runQuickPairCompare(
      (res) => {
        const now = Date.now();
        const createdAt = new Date().toISOString();
        const suffix = t.research.runs.kindReference;
        const runA: SavedRun = {
          id: `pair-hcell-${now}`,
          name: `${t.topologies['dual-chamber-hcell'].shortName} (${suffix})`,
          createdAt,
          kind: 'reference',
          config: res.hcellConfig,
          snapshot: res.hcellSnapshot,
          polarization: res.hcellPolarization,
        };
        const runB: SavedRun = {
          id: `pair-air-${now + 1}`,
          name: `${t.topologies['air-cathode-mfc'].shortName} (${suffix})`,
          createdAt,
          kind: 'reference',
          config: res.airConfig,
          snapshot: res.airSnapshot,
          polarization: res.airPolarization,
        };

        setRuns((prev) => [runB, runA, ...prev].slice(0, 20));
        setSlotAId(runA.id);
        setSlotBId(runB.id);
        setMode('research');
        setResearchTab('runs');
      },
      { mode: 'reference' }
    );
  };

  const handleLoadRun = (run: SavedRun) => {
    sim.setLiveConfig(cloneConfig(run.config));
  };

  const handleDeleteRun = (id: string) => {
    setRuns((prev) => prev.filter((r) => r.id !== id));
    if (slotAId === id) setSlotAId(null);
    if (slotBId === id) setSlotBId(null);
  };

  const expPillStatusText =
    expState.runState === 'ready'
      ? t.experiment.runState.ready
      : `${t.experiment.runState[expState.runState]} · ${expDays.toFixed(1)}${t.experiment.controls.dayShort}`;

  return (
    <div className={`lab-shell theme-${studioTheme}${isShowcase ? ' is-showcase-mode' : ''}`}>
      {/* Primary Top Bar */}
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand">
            <strong>{t.app.title}</strong>
            <span className="subtitle">{t.topologies[liveCfg.topology].name}</span>
          </div>

          <div className="segmented top-topo-seg" role="group" aria-label={t.app.topologyLabel}>
            {(['air-cathode-mfc', 'dual-chamber-hcell'] as const).map((topo) => (
              <button
                key={topo}
                type="button"
                className={liveCfg.topology === topo ? 'active' : ''}
                aria-pressed={liveCfg.topology === topo}
                onClick={() => handleTopologySwitch(topo)}
              >
                {t.topologies[topo].shortName}
              </button>
            ))}
          </div>
        </div>

        <div className="top-controls">
          <div className="segmented top-mode-seg" role="group" aria-label={t.app.modeSwitchLabel}>
            <button
              type="button"
              className={mode === 'explore' ? 'active' : ''}
              aria-pressed={mode === 'explore'}
              onClick={() => handleSelectMode('explore')}
            >
              {t.modes.explore.shortLabel}
            </button>
            <button
              type="button"
              className={mode === 'research' ? 'active' : ''}
              aria-pressed={mode === 'research'}
              onClick={() => handleSelectMode('research')}
            >
              {t.modes.research.shortLabel}
            </button>
            <button
              type="button"
              className={mode === 'showcase' ? 'active' : ''}
              aria-pressed={mode === 'showcase'}
              data-testid="mode-showcase-pill"
              onClick={() => handleSelectMode('showcase')}
            >
              {locale === 'pl' ? 'Pokaz' : 'Showcase'}
            </button>
          </div>

          <div className="top-utility-cluster">
            <div className="segmented" role="group" aria-label={t.app.themeLabel}>
              <button
                type="button"
                className={studioTheme === 'light' ? 'active' : ''}
                aria-pressed={studioTheme === 'light'}
                aria-label={t.app.themeLight}
                title={t.app.themeLight}
                onClick={() => setStudioTheme('light')}
              >
                ☀
              </button>
              <button
                type="button"
                className={studioTheme === 'dark' ? 'active' : ''}
                aria-pressed={studioTheme === 'dark'}
                aria-label={t.app.themeDark}
                title={t.app.themeDark}
                onClick={() => setStudioTheme('dark')}
              >
                ☾
              </button>
            </div>

            <div className="segmented" role="group" aria-label={t.app.languageLabel}>
              <button
                type="button"
                className={locale === 'pl' ? 'active' : ''}
                aria-pressed={locale === 'pl'}
                onClick={() => setLocale('pl')}
              >
                PL
              </button>
              <button
                type="button"
                className={locale === 'en' ? 'active' : ''}
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              className={use2D && !webglSupported ? 'btn-ghost control-disabled' : 'btn-ghost'}
              disabled={use2D && !webglSupported}
              aria-disabled={use2D && !webglSupported ? true : undefined}
              aria-pressed={use2D}
              aria-label={use2D ? t.app.switchTo3D : t.app.switchTo2D}
              title={
                use2D && !webglSupported
                  ? t.warnings.webglFallbackActive
                  : use2D
                    ? t.app.switchTo3D
                    : t.app.switchTo2D
              }
              onClick={() => {
                if (use2D && !webglSupported) return;
                setUse2D((prev) => !prev);
              }}
            >
              {use2D ? '3D' : '2D'}
            </button>
          </div>

          <span className="badge-illustrative">
            {liveCfg.fidelity} ·{' '}
            {liveCfg.fidelity === 'L0' ? t.app.l0BenchmarkBadge : t.app.illustrativeBadge}
          </span>

          <button
            type="button"
            className={`anchor-exp-pill status-${expState.runState}`}
            data-testid="jump-to-experiment-pill"
            onClick={scrollToExperiment}
          >
            <span>↓ {t.app.jumpToExperiment}</span>
            <span className="anchor-exp-status">{expPillStatusText}</span>
          </button>
        </div>
      </header>

      {/* Band 1: Primary Live-Reference Laboratory */}
      <main className="workspace" aria-label={t.reference.badge}>
        <section className="viewport-area">
          {/* Studio Controls Bar (Desktop full bar; Mobile compact 1-line bar + expandable Tools popover) */}
          <div className={`viewport-toolbar${mobileToolsOpen ? ' mobile-tools-open' : ''}`}>
            <div className="toolbar-mobile-primary">
              <div
                className="segmented"
                role="group"
                aria-label={t.visualModes.sceneSourceLabel}
                data-testid="scene-source-toggle"
              >
                <button
                  type="button"
                  className={sceneSource === 'reference' ? 'active' : ''}
                  aria-pressed={sceneSource === 'reference'}
                  onClick={() => setSceneSource('reference')}
                >
                  {t.visualModes.sceneLiveReference}
                </button>
                <button
                  type="button"
                  className={sceneSource === 'experiment' ? 'active' : ''}
                  aria-pressed={sceneSource === 'experiment'}
                  onClick={() => setSceneSource('experiment')}
                >
                  {t.visualModes.sceneExperiment} ({expDays.toFixed(1)}
                  {t.experiment.controls.dayShort})
                </button>
              </div>

              <button
                type="button"
                className={`btn-small mobile-tools-toggle${mobileToolsOpen ? ' active' : ''}`}
                data-testid="mobile-tools-toggle"
                aria-expanded={mobileToolsOpen}
                onClick={() => setMobileToolsOpen((prev) => !prev)}
              >
                {locale === 'pl' ? 'Narzędzia' : 'Tools'} {mobileToolsOpen ? '▴' : '▾'}
              </button>
            </div>

            <div className="toolbar-collapsible">
              <div className="toolbar-left">
                {!use2D && (
                  <>
                    <div className="segmented" role="group" aria-label={t.visualModes.groupLabel}>
                      {(['static', 'biofilm', 'flow'] as const).map((vm) => (
                        <button
                          key={vm}
                          type="button"
                          className={visualMode === vm ? 'active' : ''}
                          aria-pressed={visualMode === vm}
                          onClick={() => setVisualMode(vm)}
                        >
                          {t.visualModes[vm]}
                        </button>
                      ))}
                    </div>

                    <div className="camera-pills">
                      {(['overview', 'cutaway', 'exploded', 'microscope'] as const).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={cameraPreset === preset ? 'active' : ''}
                          aria-pressed={cameraPreset === preset}
                          onClick={() => setCameraPreset(preset)}
                        >
                          {t.explore.cameraViews[preset]}
                        </button>
                      ))}
                      <button
                        type="button"
                        aria-label={t.visualModes.resetCamera}
                        title={t.visualModes.resetCamera}
                        onClick={() => setCameraResetCounter((c) => c + 1)}
                      >
                        ⌂
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div className="toolbar-right">
                {!use2D && (
                  <>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() => sceneRef.current?.exportSTL()}
                    >
                      {t.visualModes.exportStl}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      onClick={() => sceneRef.current?.exportOBJ()}
                    >
                      {t.visualModes.exportObj}
                    </button>
                  </>
                )}
                <button type="button" className="btn-small" onClick={handleQuickPairCompare}>
                  A/B
                </button>
              </div>
            </div>
          </div>

          {/* 3D Canvas (lazy-loaded) or Accessible 2D Fallback */}
          <div className="canvas-frame">
            <div className="scene-source-overlay" data-testid="scene-source-overlay">
              {sceneSource === 'experiment'
                ? `${t.visualModes.sceneExperiment} · ${t.experiment.events.appliedAtDay} ${expDays.toFixed(1)} (${(sceneSnapshot.biofilmCoverage * 100).toFixed(0)}% ${t.metrics.biofilmProxy})`
                : `${t.visualModes.sceneLiveReference} · ${sceneConfig.fidelity === 'L0' ? 'L0' : '65% X_max'}`}
            </div>

            {use2D ? (
              <Reactor2DFallback
                config={sceneConfig}
                snapshot={sceneSnapshot}
                studioTheme={studioTheme}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                t={t}
              />
            ) : (
              <WebGLErrorBoundary
                fallback={
                  <Reactor2DFallback
                    config={sceneConfig}
                    snapshot={sceneSnapshot}
                    studioTheme={studioTheme}
                    selectedPart={selectedPart}
                    onSelectPart={setSelectedPart}
                    t={t}
                  />
                }
                onError={() => {
                  setWebglSupported(false);
                  setUse2D(true);
                }}
              >
                <Suspense
                  fallback={
                    <div className="scene-loading-fallback" role="status">
                      {t.app.loading3DScene}
                    </div>
                  }
                >
                  <LazyStudioScene
                    ref={sceneRef}
                    config={sceneConfig}
                    snapshot={sceneSnapshot}
                    cameraPreset={cameraPreset}
                    visualMode={visualMode}
                    studioTheme={studioTheme}
                    selectedPart={selectedPart}
                    onSelectPart={setSelectedPart}
                    resetCounter={cameraResetCounter}
                    locale={locale}
                    showcaseDirector={isShowcase ? showcaseDirector : null}
                  />
                </Suspense>
                {!isShowcase && (
                  <ViewportLegend
                    topology={sceneConfig.topology}
                    membraneMaterialId={sceneConfig.membraneMaterialId}
                    selectedPart={selectedPart}
                    onSelectPart={setSelectedPart}
                    t={t}
                  />
                )}
              </WebGLErrorBoundary>
            )}

            {/* Lazy-Loaded Dedicated Showcase / Presentation Mode Overlay (zero bundle cost outside Showcase) */}
            {isShowcase && (
              <Suspense fallback={null}>
                <LazyShowcaseShell
                  sim={sim}
                  locale={locale}
                  studioTheme={studioTheme}
                  use2D={use2D}
                  sceneSource={sceneSource}
                  onSceneSourceChange={setSceneSource}
                  onChangeLocale={setLocale}
                  onChangeTheme={setStudioTheme}
                  onDirectorChange={setShowcaseDirector}
                  onExit={handleExitShowcase}
                />
              </Suspense>
            )}
          </div>

          {sim.error && (
            <div className="banner-error" role="alert">
              {sim.error}
            </div>
          )}
          {!webglSupported && (
            <div className="banner-warning" role="status" data-warning-code="webgl_fallback_active">
              {t.warnings.webglFallbackActive}
            </div>
          )}
          {refSnap.warnings.length > 0 && (
            <div className="banner-warning" role="status">
              {refSnap.warnings.map((code) => (
                <div key={code} data-warning-code={code}>
                  {formatWarningMessage(code, t)}
                </div>
              ))}
            </div>
          )}

          {/* Live Developed-Biofilm Reference KPI Strip with Literature p10-p90 Overlays */}
          <LivePredictionBar
            config={liveCfg}
            snapshot={refSnap}
            dominantLoss={sim.reference.dominantLoss}
            limitingDiagnosis={sim.reference.limitingDiagnosis}
            t={t}
          />
        </section>

        {/* Right Workbench Side Panel */}
        <aside className="side-panel" ref={sidePanelRef}>
          {mode === 'explore' ? (
            <ExplorePanel
              sim={sim}
              t={t}
              locale={locale}
              selectedPart={selectedPart}
              onClearSelectedPart={() => setSelectedPart(null)}
              onScrollToExperiment={scrollToExperiment}
            />
          ) : (
            <ResearchPanel
              sim={sim}
              t={t}
              locale={locale}
              activeTab={researchTab}
              onTabChange={setResearchTab}
              selectedPart={selectedPart}
              onClearSelectedPart={() => setSelectedPart(null)}
              onScrollToExperiment={scrollToExperiment}
              runs={runs}
              slotAId={slotAId}
              slotBId={slotBId}
              onSaveCurrentRun={handleSaveReferenceRun}
              onQuickPairCompare={handleQuickPairCompare}
              onAssignA={setSlotAId}
              onAssignB={setSlotBId}
              onLoadRun={handleLoadRun}
              onDeleteRun={handleDeleteRun}
            />
          )}
        </aside>
      </main>

      {/* Band 2: Separate Optional Time-Dependent Experiment Section */}
      <DynamicExperimentSection
        sim={sim}
        t={t}
        locale={locale}
        sceneSource={sceneSource}
        onSceneSourceChange={setSceneSource}
        savedRuns={runs}
        onSaveExperimentTrajectory={handleSaveExperimentTrajectory}
      />
    </div>
  );
}
