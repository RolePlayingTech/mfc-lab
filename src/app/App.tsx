import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { DEFAULT_MFC_CONFIG, getPresetForTopology } from '../data/presets.ts';
import { ExplorePanel } from '../features/explore/ExplorePanel.tsx';
import { LivePredictionBar } from '../features/lab/LivePredictionBar.tsx';
import { PART_EXPLANATIONS } from '../features/lab/partExplanations.ts';
import { ViewportLegend } from '../features/lab/ViewportLegend.tsx';
import { ResearchPanel, type ResearchTabId } from '../features/research/ResearchPanel.tsx';
import { formatFixedLocale } from '../i18n/format.ts';
import { detectInitialLocale, getDictionary } from '../i18n/index.ts';
import type { AppMode, Locale, TranslationDictionary } from '../i18n/types.ts';
import { Reactor2DFallback } from '../scene/Reactor2DFallback.tsx';
import { resolveAtomicScenePair, SCENE_COPY } from '../scene/sceneCopy.ts';
import { WebGLErrorBoundary } from '../scene/WebGLErrorBoundary.tsx';
import type {
  CameraPreset,
  GraphicsQualityPreference,
  ReactorPartId,
  SceneExportHandle,
  SceneVisualMode,
  ShowcaseDirectorState,
  StudioTheme,
} from '../scene/types.ts';
import { cloneConfig, validateConfig } from '../simulation/engine.ts';
import {
  migrateSimulationConfig,
  parseSimulationJson,
  serializeSimulationJson,
} from '../simulation/serialization.ts';
import type { ReactorTopology, SavedRun, SimulationConfig } from '../simulation/types.ts';
import { useSimulationWorker } from '../worker/useSimulationWorker.ts';
import { MOBILE_COPY } from './mobileCopy.ts';

declare const __MFC_LAB_BUILD_SHA__: string | undefined;
declare const __MFC_LAB_BUILD_TIME__: string | undefined;

const BUILD_SHA =
  typeof __MFC_LAB_BUILD_SHA__ === 'string' && __MFC_LAB_BUILD_SHA__.length > 0
    ? __MFC_LAB_BUILD_SHA__
    : 'local';
const BUILD_TIME =
  typeof __MFC_LAB_BUILD_TIME__ === 'string' && __MFC_LAB_BUILD_TIME__.length > 0
    ? __MFC_LAB_BUILD_TIME__
    : '';

type WorkspaceMode = AppMode | 'showcase' | 'docs';
type MobileSection = 'reactor' | 'lab' | 'experiment';

const LazyStudioScene = lazy(() =>
  import('../scene/StudioScene.tsx').then((m) => ({ default: m.StudioScene }))
);

const LazyShowcaseShell = lazy(() =>
  import('../features/showcase/ShowcaseShell.tsx').then((m) => ({ default: m.ShowcaseShell }))
);

const LazyScientificDocsPage = lazy(() =>
  import('../features/docs/ScientificDocsPage.tsx').then((m) => ({
    default: m.ScientificDocsPage,
  }))
);

const LazyDynamicExperimentSection = lazy(() =>
  import('../features/experiment/DynamicExperimentSection.tsx').then((m) => ({
    default: m.DynamicExperimentSection,
  }))
);

function detectInitialMode(): WorkspaceMode {
  if (typeof window === 'undefined') return 'research';
  const params = new URLSearchParams(window.location.search);
  const queryMode = params.get('mode')?.toLowerCase();
  if (queryMode === 'docs') return 'docs';
  if (queryMode === 'showcase') return 'showcase';
  if (queryMode === 'explore') return 'explore';
  return 'research';
}

function detectInitialLocaleWithQuery(): Locale {
  if (typeof window !== 'undefined') {
    const queryLang = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (queryLang === 'pl' || queryLang === 'en') return queryLang;
  }
  return detectInitialLocale(typeof navigator !== 'undefined' ? navigator.language : 'pl');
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
    case 'fixed_anode_thickness_reference_applied':
      return t.warnings.fixedAnodeThicknessReferenceApplied;
    case 'custom_anode_inherited_unknown_parameters':
      return t.warnings.customAnodeInheritedUnknownParameters;
    default:
      return t.warnings.outOfRange;
  }
}

const RUNS_STORAGE_KEY = 'mfc-lab-saved-runs-v3';
const MAX_STORED_RUNS = 20;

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

function sanitizeStoredRun(raw: unknown): SavedRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null;
  if (typeof item.name !== 'string' || item.name.trim().length === 0) return null;
  if (item.kind !== 'reference' && item.kind !== 'experiment') return null;
  if (!item.config || typeof item.config !== 'object') return null;
  if (!item.snapshot || typeof item.snapshot !== 'object') return null;

  const snap = item.snapshot as Record<string, unknown>;
  const outputs = snap.outputs as Record<string, unknown> | undefined;
  const state = snap.state as Record<string, unknown> | undefined;
  const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (
    !outputs ||
    typeof outputs !== 'object' ||
    !isFiniteNum(outputs.voltageV) ||
    !isFiniteNum(outputs.currentDensityApm2) ||
    !isFiniteNum(outputs.powerDensityWpm2) ||
    !isFiniteNum(outputs.instantaneousCe) ||
    !isFiniteNum(snap.coulombicEfficiency) ||
    !state ||
    typeof state !== 'object' ||
    !isFiniteNum(state.timeS)
  ) {
    return null;
  }

  const rawCfg = item.config as Partial<SimulationConfig>;
  const fallbackTopology: ReactorTopology =
    rawCfg.topology === 'dual-chamber-hcell' ? 'dual-chamber-hcell' : 'air-cathode-mfc';
  const migratedCfg = migrateSimulationConfig(rawCfg, getPresetForTopology(fallbackTopology));
  if (!validateConfig(migratedCfg).valid) return null;

  const polarization = Array.isArray(item.polarization) ? item.polarization : [];
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.length > 0
      ? item.createdAt
      : new Date().toISOString();
  const safeHistory = Array.isArray(item.history)
    ? (item.history as SavedRun['history'])
    : undefined;
  const safeEvents = Array.isArray(item.events)
    ? (item.events as SavedRun['events'])
    : undefined;

  return {
    ...(item as unknown as SavedRun),
    id: item.id,
    name: item.name,
    createdAt,
    kind: item.kind,
    config: migratedCfg,
    polarization: polarization as SavedRun['polarization'],
    ...(safeHistory !== undefined ? { history: safeHistory } : { history: undefined }),
    ...(safeEvents !== undefined ? { events: safeEvents } : { events: undefined }),
  };
}

function loadStoredRuns(): SavedRun[] {
  try {
    const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = parseSimulationJson<unknown>(raw);
    if (!Array.isArray(parsed)) return [];
    const validRuns: SavedRun[] = [];
    for (const entry of parsed) {
      if (validRuns.length >= MAX_STORED_RUNS) break;
      const clean = sanitizeStoredRun(entry);
      if (clean) validRuns.push(clean);
    }
    return validRuns;
  } catch {
    return [];
  }
}

function persistStoredRuns(runs: SavedRun[]): void {
  const capped = runs.slice(0, MAX_STORED_RUNS);
  try {
    window.localStorage.setItem(RUNS_STORAGE_KEY, serializeSimulationJson(capped));
  } catch {
    // Storage quota guard: retry without heavy trajectory histories on older saved runs
    try {
      const compact = capped.map((run, idx) =>
        idx >= 3 && run.history ? { ...run, history: run.history.slice(-2) } : run
      );
      window.localStorage.setItem(RUNS_STORAGE_KEY, serializeSimulationJson(compact));
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }
}

const COMPACT_VIEWPORT_QUERY = '(max-width: 899px)';

function subscribeCompactViewport(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia(COMPACT_VIEWPORT_QUERY);
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

function getCompactViewportSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(COMPACT_VIEWPORT_QUERY).matches;
}

function useIsCompactViewport(): boolean {
  return useSyncExternalStore(
    subscribeCompactViewport,
    getCompactViewportSnapshot,
    () => false
  );
}

interface ViewportSizeSnapshot {
  readonly width: number;
  readonly height: number;
}

function readViewportSize(): ViewportSizeSnapshot {
  if (typeof window === 'undefined') return { width: 1440, height: 900 };
  return {
    width: Math.round(window.innerWidth || document.documentElement.clientWidth || 1440),
    height: Math.round(window.innerHeight || document.documentElement.clientHeight || 900),
  };
}

function useViewportSize(): ViewportSizeSnapshot {
  const [size, setSize] = useState<ViewportSizeSnapshot>(() => readViewportSize());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      const next = readViewportSize();
      setSize((prev) => (prev.width === next.width && prev.height === next.height ? prev : next));
    };
    window.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  return size;
}

export function App() {
  const [locale, setLocale] = useState<Locale>(() => detectInitialLocaleWithQuery());
  const [mode, setMode] = useState<WorkspaceMode>(() => detectInitialMode());
  const lastLabModeRef = useRef<AppMode>('research');
  const [showcaseDirector, setShowcaseDirector] = useState<ShowcaseDirectorState | null>(null);
  const [mobileHeaderMenuOpen, setMobileHeaderMenuOpen] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileSection, setMobileSection] = useState<MobileSection>('reactor');
  const [mobilePeek3D, setMobilePeek3D] = useState(false);
  const [researchTab, setResearchTab] = useState<ResearchTabId>('parameters');
  const [studioTheme, setStudioTheme] = useState<StudioTheme>('light');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('overview');
  const [visualMode, setVisualMode] = useState<SceneVisualMode>('flow');
  const [sceneSource, setSceneSource] = useState<'reference' | 'experiment'>('reference');
  const [selectedPart, setSelectedPart] = useState<ReactorPartId | null>(null);
  const [webglSupported, setWebglSupported] = useState<boolean>(() => isWebGLAvailable());
  const [use2D, setUse2D] = useState<boolean>(() => !webglSupported);
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQualityPreference>('auto');
  const [cameraResetCounter, setCameraResetCounter] = useState(0);

  const isCompactViewport = useIsCompactViewport();
  const viewportSize = useViewportSize();
  const isShowcase = mode === 'showcase';
  const isDocs = mode === 'docs';
  const topBarRef = useRef<HTMLElement>(null);
  const mobileHeaderMenuBtnRef = useRef<HTMLButtonElement>(null);

  const handleSelectMode = useCallback(
    (nextMode: WorkspaceMode) => {
      setMobileHeaderMenuOpen(false);
      if (nextMode === 'docs') {
        setShowcaseDirector(null);
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          if (url.searchParams.get('mode') !== 'docs') {
            url.searchParams.set('mode', 'docs');
            window.history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
          }
        }
        setMode('docs');
        return;
      }
      if (nextMode !== 'showcase') {
        lastLabModeRef.current = nextMode;
        setShowcaseDirector(null);
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          const currentQueryMode = url.searchParams.get('mode')?.toLowerCase();
          if (currentQueryMode === 'showcase' || currentQueryMode === 'docs') {
            url.searchParams.delete('mode');
            const nextHash = currentQueryMode === 'docs' ? '' : url.hash;
            window.history.pushState(null, '', `${url.pathname}${url.search}${nextHash}`);
          }
        }
        if (isCompactViewport && mode !== 'showcase' && mode !== 'docs' && nextMode !== mode) {
          setMobileSection('lab');
          // Keep live reactor preview visible above the switched Explore/Research workbench
          setMobilePeek3D(true);
        }
      }
      setMode(nextMode);
    },
    [isCompactViewport, mode]
  );

  // Sync browser Back/Forward navigation cleanly between Docs and active Lab mode without losing state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const next = detectInitialMode();
      if (next === 'explore' || next === 'research') {
        lastLabModeRef.current = next;
      }
      setMode(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleExitDocs = useCallback(() => {
    handleSelectMode(lastLabModeRef.current);
  }, [handleSelectMode]);

  // Close compact mobile header menu cleanly on Escape (restoring focus) or outside pointer tap
  useEffect(() => {
    if (!mobileHeaderMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileHeaderMenuOpen(false);
        mobileHeaderMenuBtnRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && topBarRef.current && !topBarRef.current.contains(target)) {
        setMobileHeaderMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [mobileHeaderMenuOpen]);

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
    persistStoredRuns(runs);
  }, [runs]);

  const t = getDictionary(locale);
  const mc = MOBILE_COPY[locale];
  const sc = SCENE_COPY[locale];
  const sim = useSimulationWorker(DEFAULT_MFC_CONFIG);

  const liveCfg = sim.liveConfig;
  const resolvedRefCfg = sim.resolvedLiveConfig;
  const refSnap = sim.reference.snapshot;
  const expState = sim.experiment;
  const expDays = expState.snapshot.state.timeS / 86400;

  // Authoritative ATOMIC `{config, snapshot}` scene pairing (Issue #37):
  // NEVER renders stale L2 profiles or prior reference snapshots on mismatched ahead `liveConfig`.
  const atomicScene = useMemo(
    () =>
      resolveAtomicScenePair({
        sceneSource,
        liveConfig: sim.liveConfig,
        liveConfigRevision: sim.liveConfigRevision,
        resolvedLiveConfig: sim.resolvedLiveConfig,
        referenceConfig: sim.reference.config,
        referenceSnapshot: sim.reference.snapshot,
        referenceLiveConfigRevision: sim.reference.liveConfigRevision,
        referenceStatus: sim.referenceStatus,
        referenceError: sim.referenceError,
        isLiveUpdating: sim.isLiveUpdating,
        workerHealth: sim.workerHealth,
        workerError: sim.error,
        experimentConfig: sim.experiment.config,
        experimentSnapshot: sim.experiment.snapshot,
      }),
    [
      sceneSource,
      sim.liveConfig,
      sim.liveConfigRevision,
      sim.resolvedLiveConfig,
      sim.reference.config,
      sim.reference.snapshot,
      sim.reference.liveConfigRevision,
      sim.referenceStatus,
      sim.referenceError,
      sim.isLiveUpdating,
      sim.workerHealth,
      sim.error,
      sim.experiment.config,
      sim.experiment.snapshot,
    ]
  );

  const sceneConfig = atomicScene.config;
  const sceneSnapshot = atomicScene.snapshot;

  const handleRetryOrRestartSync = useCallback(() => {
    if (atomicScene.needsWorkerRestart) {
      sim.restartWorker();
    } else {
      sim.refreshReferenceAnalytics();
    }
  }, [atomicScene.needsWorkerRestart, sim]);

  const exportBlocked =
    sim.workerHealth === 'fatal' || (sceneSource === 'reference' && !sim.canSaveReference);
  const exportDisclaimerTitle = exportBlocked
    ? `${mc.workerRecovery.exportBlockedTitle} — ${sc.exportSchematicDisclaimer}`
    : `${sc.exportHardwareTitle} — ${sc.exportSchematicDisclaimer}`;

  const scrollToExperiment = useCallback(() => {
    if (isCompactViewport) {
      setMobileSection('experiment');
      setMobilePeek3D(false);
    }
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const scrollNow = () => {
      const el = document.getElementById('dynamic-experiment');
      if (el) {
        el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
      }
    };
    if (isCompactViewport) {
      window.requestAnimationFrame(scrollNow);
    } else {
      scrollNow();
    }
  }, [isCompactViewport]);

  const handleSelectMobileSection = useCallback((next: MobileSection) => {
    setMobileSection(next);
    if (next !== 'lab') {
      setMobilePeek3D(false);
    }
  }, []);

  const handleTopologySwitch = (topology: ReactorTopology) => {
    setMobileHeaderMenuOpen(false);
    if (liveCfg.topology === topology) return;
    sim.setLiveConfig(getPresetForTopology(topology));
    setSelectedPart(null);
  };

  // Pair resolvedLiveConfig (strictly atomic with reference.snapshot & polarization) and gate on
  // `sim.canSaveReference` (Issue #32 & #37 — never save stale updating or post-fatal references).
  const handleSaveReferenceRun = useCallback(() => {
    if (!sim.canSaveReference) return;
    const refCfg = sim.resolvedLiveConfig;
    const id = `ref-${Date.now()}`;
    const name = `${t.topologies[refCfg.topology].shortName} (${t.research.runs.kindReference})`;
    const saved: SavedRun = {
      id,
      name,
      createdAt: new Date().toISOString(),
      kind: 'reference',
      config: cloneConfig(refCfg),
      snapshot: sim.reference.snapshot,
      polarization: sim.reference.polarization,
    };
    setRuns((prev) => [saved, ...prev].slice(0, MAX_STORED_RUNS));
    if (!slotAId) setSlotAId(id);
    else if (!slotBId) setSlotBId(id);
  }, [sim.canSaveReference, sim.resolvedLiveConfig, sim.reference, slotAId, slotBId, t]);

  const handleSaveExperimentTrajectory = useCallback(() => {
    const id = `exp-${Date.now()}`;
    const condLabel = t.experiment.inoculum[expState.initialCondition];
    const name = `${t.topologies[expState.config.topology].shortName} · ${condLabel} (${formatFixedLocale(expDays, 1, locale)}${t.experiment.controls.dayShort})`;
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
    setRuns((prev) => [saved, ...prev].slice(0, MAX_STORED_RUNS));
    if (!slotAId) setSlotAId(id);
    else if (!slotBId) setSlotBId(id);
  }, [expDays, expState, locale, slotAId, slotBId, t]);

  const handleQuickPairCompare = () => {
    if (!sim.canSaveReference || sim.workerHealth === 'fatal') return;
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

        setRuns((prev) => [runB, runA, ...prev].slice(0, MAX_STORED_RUNS));
        setSlotAId(runA.id);
        setSlotBId(runB.id);
        setMode('research');
        setResearchTab('runs');
        if (isCompactViewport) {
          setMobileSection('lab');
        }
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
      : `${t.experiment.runState[expState.runState]} · ${formatFixedLocale(expDays, 1, locale)}${t.experiment.controls.dayShort}`;

  // On mobile Reactor view, render Part Inspector right beneath the reactor viewport
  // so 3D/2D part taps give immediate feedback without duplicating data-testid="part-inspector-card".
  const showMobileViewportPartInspector =
    isCompactViewport && !isShowcase && mobileSection === 'reactor' && selectedPart !== null;
  const sidePanelSelectedPart = showMobileViewportPartInspector ? null : selectedPart;

  const shellClasses = [
    'lab-shell',
    `theme-${studioTheme}`,
    isShowcase ? 'is-showcase-mode' : '',
    `mobile-section-${mobileSection}`,
    mobilePeek3D && mobileSection === 'lab' ? 'mobile-peek-3d' : '',
  ]
    .filter(Boolean)
    .join(' ');

  if (isDocs) {
    return (
      <Suspense
        fallback={
          <div className={`lab-shell theme-${studioTheme}`}>
            <div className="card" role="status">
              <p className="muted">{mc.loading.docsMode}</p>
            </div>
          </div>
        }
      >
        <LazyScientificDocsPage
          locale={locale}
          onChangeLocale={setLocale}
          studioTheme={studioTheme}
          onChangeTheme={setStudioTheme}
          onBackToLab={handleExitDocs}
          buildSha={BUILD_SHA}
          buildTime={BUILD_TIME}
        />
      </Suspense>
    );
  }

  return (
    <div className={shellClasses} data-mobile-section={mobileSection}>
      {/* Primary Top Bar (Desktop >= 900px full single-row; Mobile <= 640px compact 1-row + accessible Menu drawer) */}
      <header
        ref={topBarRef}
        className={`top-bar${mobileHeaderMenuOpen ? ' mobile-menu-open' : ''}`}
        data-mobile-menu-open={mobileHeaderMenuOpen ? 'true' : 'false'}
      >
        <div className="brand-group">
          <div className="brand">
            <strong>{t.app.title}</strong>
            <span className="subtitle">{t.topologies[liveCfg.topology].name}</span>
            <span className="mobile-brand-summary" aria-hidden="true">
              {mc.topologyCompact[liveCfg.topology]} · {liveCfg.fidelity}
            </span>
          </div>

          <div
            id="mobile-menu-topology"
            className="segmented top-topo-seg mobile-menu-item"
            role="group"
            aria-label={t.app.topologyLabel}
          >
            {(['air-cathode-mfc', 'dual-chamber-hcell'] as const).map((topo) => (
              <button
                key={topo}
                type="button"
                className={liveCfg.topology === topo ? 'active' : ''}
                aria-pressed={liveCfg.topology === topo}
                aria-label={t.topologies[topo].shortName}
                data-testid={`topology-${topo}`}
                onClick={() => handleTopologySwitch(topo)}
              >
                <span className="topo-label-full">{t.topologies[topo].shortName}</span>
                <span className="topo-label-compact" aria-hidden="true">
                  {mc.topologyCompact[topo]}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="top-controls">
          <div
            id="mobile-menu-mode"
            className="segmented top-mode-seg mobile-menu-item"
            role="group"
            aria-label={t.app.modeSwitchLabel}
          >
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
              {mc.showcasePill}
            </button>
            <button
              type="button"
              className={isDocs ? 'active' : ''}
              aria-pressed={isDocs}
              aria-label={mc.docsPillAria}
              data-testid="mode-docs-pill"
              onClick={() => handleSelectMode('docs')}
            >
              {mc.docsPill}
            </button>
          </div>

          <div className="top-utility-cluster">
            <div
              id="mobile-menu-theme"
              className="segmented top-theme-seg mobile-menu-item"
              role="group"
              aria-label={t.app.themeLabel}
            >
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

            <div className="segmented top-lang-seg" role="group" aria-label={t.app.languageLabel}>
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
              id="mobile-menu-2d"
              type="button"
              className={`top-2d-toggle mobile-menu-item ${use2D && !webglSupported ? 'btn-ghost control-disabled' : 'btn-ghost'}`}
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

            <button
              ref={mobileHeaderMenuBtnRef}
              type="button"
              className={`btn-ghost mobile-header-menu-btn${mobileHeaderMenuOpen ? ' active' : ''}`}
              data-testid="mobile-header-menu-btn"
              aria-expanded={mobileHeaderMenuOpen}
              aria-controls="mobile-menu-topology mobile-menu-mode mobile-menu-theme mobile-menu-2d"
              aria-label={mobileHeaderMenuOpen ? mc.headerMenu.closeAria : mc.headerMenu.openAria}
              onClick={() => setMobileHeaderMenuOpen((prev) => !prev)}
            >
              <span aria-hidden="true">{mobileHeaderMenuOpen ? '✕' : '☰'}</span>
              <span>{mc.headerMenu.buttonLabel}</span>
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

      {/* Mobile & Portrait-Tablet Sticky Dock: Workspace Switcher + Live-KPI Mini-Bar (hidden on desktop >= 900px) */}
      {!isShowcase && (
        <nav
          className="mobile-sticky-dock"
          aria-label={mc.mobileTabs.navAriaLabel}
          data-testid="mobile-sticky-dock"
        >
          <div
            className="segmented mobile-workspace-nav"
            role="group"
            aria-label={mc.mobileTabs.navAriaLabel}
            data-testid="mobile-workspace-nav"
          >
            <button
              type="button"
              className={mobileSection === 'reactor' ? 'active' : ''}
              aria-pressed={mobileSection === 'reactor'}
              data-testid="mobile-nav-reactor"
              onClick={() => handleSelectMobileSection('reactor')}
            >
              {mc.mobileTabs.reactor}
            </button>
            <button
              type="button"
              className={mobileSection === 'lab' ? 'active' : ''}
              aria-pressed={mobileSection === 'lab'}
              data-testid="mobile-nav-lab"
              onClick={() => handleSelectMobileSection('lab')}
            >
              {mc.mobileTabs.lab}
            </button>
            <button
              type="button"
              className={mobileSection === 'experiment' ? 'active' : ''}
              aria-pressed={mobileSection === 'experiment'}
              data-testid="mobile-nav-experiment"
              onClick={() => handleSelectMobileSection('experiment')}
            >
              <span>{mc.mobileTabs.experiment}</span>
              {expState.runState !== 'ready' && (
                <span className="mobile-nav-badge">
                  {formatFixedLocale(expDays, 0, locale)}
                  {t.experiment.controls.dayShort}
                </span>
              )}
            </button>
          </div>

          {mobileSection === 'lab' && (
            <div
              className="mobile-live-kpi-strip"
              role="region"
              aria-label={mc.stickyKpi.regionAriaLabel}
              data-testid="mobile-sticky-kpi-bar"
            >
              <div className="mobile-live-kpi-metrics">
                <span className="mobile-kpi-item" data-testid="mobile-kpi-voltage">
                  <span className="mobile-kpi-key">V</span>
                  <strong>
                    {formatFixedLocale(refSnap.outputs.voltageV * 1000, 0, locale)} {t.units.millivolts}
                  </strong>
                </span>
                <span className="mobile-kpi-item" data-testid="mobile-kpi-current">
                  <span className="mobile-kpi-key">j</span>
                  <strong>
                    {formatFixedLocale(refSnap.anodeCurrentDensityApm2, 2, locale)} {t.units.amperesPerM2}
                  </strong>
                </span>
                <span className="mobile-kpi-item" data-testid="mobile-kpi-power">
                  <span className="mobile-kpi-key">P</span>
                  <strong>
                    {formatFixedLocale(refSnap.powerDensityMWPerM2, 1, locale)} {t.units.milliwattsPerM2}
                  </strong>
                </span>
                <span
                  className="mobile-kpi-regime"
                  data-testid="mobile-kpi-regime"
                  data-regime-id={sim.reference.limitingDiagnosis.primaryMechanism}
                >
                  {t.research.diagnostics.regimes[sim.reference.limitingDiagnosis.primaryMechanism]}
                </span>
                {sim.isLiveUpdating && (
                  <span
                    className="mobile-kpi-updating"
                    role="status"
                    aria-live="polite"
                    data-testid="mobile-kpi-updating"
                  >
                    {mc.stickyKpi.updatingLive}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={`btn-small mobile-peek-btn${mobilePeek3D ? ' active' : ''}`}
                data-testid="mobile-peek-3d-btn"
                aria-pressed={mobilePeek3D}
                aria-label={mobilePeek3D ? mc.stickyKpi.peekAriaHide : mc.stickyKpi.peekAriaShow}
                onClick={() => setMobilePeek3D((prev) => !prev)}
              >
                {mobilePeek3D ? mc.stickyKpi.hide3d : mc.stickyKpi.peek3d}
              </button>
            </div>
          )}
        </nav>
      )}

      {/* Global Fatal / Degraded Worker Recovery Banner (Issue #32 — visible across all mobile tabs & desktop) */}
      {!isShowcase && sim.workerHealth !== 'healthy' && (
        <div
          className={`worker-recovery-banner health-${sim.workerHealth}`}
          role="alert"
          data-testid="worker-recovery-banner"
          data-worker-health={sim.workerHealth}
        >
          <div className="worker-recovery-copy">
            <strong>
              {sim.workerHealth === 'fatal'
                ? mc.workerRecovery.fatalTitle
                : mc.workerRecovery.degradedTitle}
            </strong>
            <span>
              {sim.workerHealth === 'fatal'
                ? mc.workerRecovery.fatalHint
                : mc.workerRecovery.degradedHint}
            </span>
            {sim.error && <code className="worker-recovery-detail">{sim.error}</code>}
          </div>
          <button
            type="button"
            className="btn-primary worker-recovery-btn"
            data-testid="restart-worker-btn"
            onClick={() => sim.restartWorker()}
          >
            {mc.workerRecovery.restartBtn}
          </button>
        </div>
      )}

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
                  data-testid="scene-source-reference"
                  onClick={() => setSceneSource('reference')}
                >
                  {t.visualModes.sceneLiveReference}
                </button>
                <button
                  type="button"
                  className={sceneSource === 'experiment' ? 'active' : ''}
                  aria-pressed={sceneSource === 'experiment'}
                  data-testid="scene-source-experiment"
                  onClick={() => setSceneSource('experiment')}
                >
                  {t.visualModes.sceneExperiment} ({formatFixedLocale(expDays, 1, locale)}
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
                {mc.mobileTools} {mobileToolsOpen ? '▴' : '▾'}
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
                      data-testid="export-stl-btn"
                      disabled={exportBlocked}
                      title={exportDisclaimerTitle}
                      onClick={() => sceneRef.current?.exportSTL()}
                    >
                      {t.visualModes.exportStl}
                    </button>
                    <button
                      type="button"
                      className="btn-small"
                      data-testid="export-obj-btn"
                      disabled={exportBlocked}
                      title={exportDisclaimerTitle}
                      onClick={() => sceneRef.current?.exportOBJ()}
                    >
                      {t.visualModes.exportObj}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn-small"
                  disabled={!sim.canSaveReference || sim.workerHealth === 'fatal'}
                  title={
                    !sim.canSaveReference || sim.workerHealth === 'fatal'
                      ? mc.workerRecovery.saveBlockedTitle
                      : undefined
                  }
                  onClick={handleQuickPairCompare}
                >
                  A/B
                </button>
              </div>
            </div>
          </div>

          {/* 3D Canvas (lazy-loaded) or Accessible 2D Fallback */}
          <div className="canvas-frame">
            <div className="scene-source-overlay" data-testid="scene-source-overlay">
              {sceneSource === 'experiment'
                ? `${t.visualModes.sceneExperiment} · ${sceneConfig.fidelity} · ${t.experiment.events.appliedAtDay} ${formatFixedLocale(expDays, 1, locale)} (${formatFixedLocale(sceneSnapshot.biofilmCoverage * 100, 0, locale)}% ${t.metrics.biofilmProxy})`
                : `${t.visualModes.sceneLiveReference} · ${sceneConfig.fidelity}${sceneConfig.fidelity === 'L0' ? '' : ' · 65% X_max'}`}
            </div>

            {use2D ? (
              <Reactor2DFallback
                config={sceneConfig}
                snapshot={sceneSnapshot}
                studioTheme={studioTheme}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                t={t}
                syncStatus={atomicScene.status}
                syncError={atomicScene.errorMessage}
                needsWorkerRestart={atomicScene.needsWorkerRestart}
                onRetrySync={handleRetryOrRestartSync}
                hideSyncBadge={isShowcase}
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
                    syncStatus={atomicScene.status}
                    syncError={atomicScene.errorMessage}
                    needsWorkerRestart={atomicScene.needsWorkerRestart}
                    onRetrySync={handleRetryOrRestartSync}
                    hideSyncBadge={isShowcase}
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
                    graphicsQuality={graphicsQuality}
                    onGraphicsQualityChange={setGraphicsQuality}
                    locale={locale}
                    showcaseDirector={isShowcase ? showcaseDirector : null}
                    syncStatus={atomicScene.status}
                    syncError={atomicScene.errorMessage}
                    needsWorkerRestart={atomicScene.needsWorkerRestart}
                    onRetrySync={handleRetryOrRestartSync}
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
              <Suspense
                fallback={
                  <div className="showcase-loading-fallback" role="status">
                    {mc.loading.showcaseMode}
                  </div>
                }
              >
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

          {showMobileViewportPartInspector && selectedPart && (
            <section
              className="card card-accent part-inspector-card mobile-part-inspector"
              data-testid="part-inspector-card"
            >
              <div className="row-between">
                <h4>{t.reactorParts[selectedPart]}</h4>
                <button
                  type="button"
                  className="btn-small"
                  aria-label={t.reactorParts.closeInspector}
                  onClick={() => setSelectedPart(null)}
                >
                  ×
                </button>
              </div>
              <p className="anatomy-text">{PART_EXPLANATIONS[locale][selectedPart]}</p>
            </section>
          )}

          {!isShowcase && (
            <>
              {sim.error && sim.workerHealth === 'healthy' && (
                <div className="banner-error" role="alert">
                  {sim.error}
                </div>
              )}
              {!webglSupported && (
                <div
                  className="banner-warning"
                  role="status"
                  data-warning-code="webgl_fallback_active"
                >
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
                config={resolvedRefCfg}
                snapshot={refSnap}
                dominantLoss={sim.reference.dominantLoss}
                limitingDiagnosis={sim.reference.limitingDiagnosis}
                isLiveUpdating={sim.isLiveUpdating || sim.referenceStatus === 'updating'}
                t={t}
                locale={locale}
              />
            </>
          )}
        </section>

        {/* Right Workbench Side Panel (unmounted during Showcase to eliminate hidden re-renders) */}
        {!isShowcase && (
          <aside className="side-panel" ref={sidePanelRef}>
            {mode === 'explore' ? (
              <ExplorePanel
                sim={sim}
                t={t}
                locale={locale}
                selectedPart={sidePanelSelectedPart}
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
                selectedPart={sidePanelSelectedPart}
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
        )}
      </main>

      {/* Band 2: Separate Optional Time-Dependent Experiment Section (lazy-loaded & unmounted during Showcase) */}
      {!isShowcase && (
        <Suspense
          fallback={
            <section
              id="dynamic-experiment"
              className="experiment-band experiment-loading-skeleton"
              role="status"
            >
              <div className="card">
                <p className="muted">{mc.loading.experimentBand}</p>
              </div>
            </section>
          }
        >
          <LazyDynamicExperimentSection
            sim={sim}
            t={t}
            locale={locale}
            sceneSource={sceneSource}
            onSceneSourceChange={setSceneSource}
            savedRuns={runs}
            onSaveExperimentTrajectory={handleSaveExperimentTrajectory}
          />
        </Suspense>
      )}

      {/* Non-invasive Build & Viewport Diagnostics Strip (Issue #29 — strict CSP safe, zero inline scripts) */}
      {!isShowcase && (
        <footer
          className="build-diagnostics-bar"
          data-testid="build-diagnostics-id"
          data-build-sha={BUILD_SHA}
          data-layout-mode={isCompactViewport ? 'compact' : 'split'}
          aria-label={mc.diagnostics.regionAria}
          title={BUILD_TIME ? `${BUILD_SHA} · ${BUILD_TIME}` : BUILD_SHA}
        >
          <span>{mc.diagnostics.canonicalHost}</span>
          <span aria-hidden="true">·</span>
          <span>
            {mc.diagnostics.buildPrefix} {BUILD_SHA}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {viewportSize.width}×{viewportSize.height} (
            {isCompactViewport ? mc.diagnostics.compactMode : mc.diagnostics.splitMode})
          </span>
        </footer>
      )}
    </div>
  );
}
