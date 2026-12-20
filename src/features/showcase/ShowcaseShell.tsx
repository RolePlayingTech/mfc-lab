import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cloneCustomAnodeProfile,
  type CustomAnodeProfileRevision,
} from '../../data/catalogs/customMaterials.ts';
import { getPresetForTopology } from '../../data/presets.ts';
import type { Locale } from '../../i18n/types.ts';
import { resolveAtomicScenePair } from '../../scene/sceneCopy.ts';
import type { L2FieldKey, ShowcaseDirectorState, StudioTheme } from '../../scene/types.ts';
import { detectDeviceCapabilities } from '../../scene/deviceCapabilities.ts';
import {
  buildProtocolManifest,
  type ExperimentProtocolManifest,
} from '../../simulation/protocolManifest.ts';
import type {
  AnodeThicknessState,
  ModelFidelity,
  ReactorTopology,
  SimulationConfig,
  SubstrateType,
} from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import { getShowcaseCameraPose, SHOWCASE_CHAPTERS } from './ShowcaseChapters.ts';
import { ShowcaseHud } from './ShowcaseHud.tsx';
import './showcase.css';

export const SHOWCASE_CARBON_CLOTH_THICKNESS_M = 0.00035;
export const SHOWCASE_ADJUSTABLE_POROUS_ANODES: ReadonlySet<string> = new Set([
  'carbon-felt',
  'graphite-brush',
]);

/**
 * Resolves the canonical anode material + thickness patch for Showcase Chapter 5
 * matching Wave 2B's fixed-thickness single-resolver contract (Cross-Seam Contract #1):
 * - `carbon-cloth` -> fixed 0.35 mm (`0.00035 m`, `wet_uncompressed`)
 * - `carbon-felt` -> adjustable porous felt within `[2, 20] mm` (default `10 mm`)
 * - `graphite-brush` -> adjustable porous brush within `[5, 25] mm` (default `10 mm`)
 */
export function resolveShowcaseAnodeMaterialPatch(
  materialId: 'carbon-felt' | 'graphite-brush' | 'carbon-cloth',
  currentThicknessM: number,
  lastPorousThicknessM = 0.01
): Partial<SimulationConfig> {
  if (materialId === 'carbon-cloth') {
    return {
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: SHOWCASE_CARBON_CLOTH_THICKNESS_M,
      anodeThicknessState: 'wet_uncompressed',
    };
  }
  const base = Number.isFinite(lastPorousThicknessM) ? lastPorousThicknessM : 0.01;
  const candidate =
    Number.isFinite(currentThicknessM) && currentThicknessM >= 0.002 ? currentThicknessM : base;
  if (materialId === 'graphite-brush') {
    return {
      anodeMaterialId: 'graphite-brush',
      anodeThicknessM: Math.min(0.025, Math.max(0.005, candidate)),
      anodeThicknessState: 'wet_uncompressed',
    };
  }
  return {
    anodeMaterialId: 'carbon-felt',
    anodeThicknessM: Math.min(0.02, Math.max(0.002, candidate)),
    anodeThicknessState: 'wet_uncompressed',
  };
}

// Strictly lazy-loaded so No-WebGL sessions entering ?mode=showcase NEVER download Three.js / R3F!
const LazyMicroEetScene3D = lazy(() =>
  import('./MicroEetScene3D.tsx').then((m) => ({ default: m.MicroEetScene3D }))
);

const LazySpatialLossCallouts3D = lazy(() =>
  import('./SpatialLossCallouts3D.tsx').then((m) => ({ default: m.SpatialLossCallouts3D }))
);

export interface ShowcaseShellProps {
  sim: SimulationController;
  locale: Locale;
  studioTheme: StudioTheme;
  use2D: boolean;
  sceneSource: 'reference' | 'experiment';
  onSceneSourceChange: (source: 'reference' | 'experiment') => void;
  onChangeLocale: (locale: Locale) => void;
  onChangeTheme: (theme: StudioTheme) => void;
  onDirectorChange: (director: ShowcaseDirectorState | null) => void;
  onExit: () => void;
}

const AUTO_LOOP_INTERVAL_MS = 14_000;

interface PreservedBand2Backup {
  readonly manifest: ExperimentProtocolManifest;
  readonly savedTimeS: number;
  readonly savedSpeedMultiplier: number;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  return reduced;
}

/**
 * Dedicated Showcase / Presentation Mode Shell.
 *
 * Shares the EXACT SAME `useSimulationWorker` state/commands and the EXACT SAME
 * `<StudioScene>` WebGL `<Canvas>` via `onDirectorChange(ShowcaseDirectorState)`.
 * - Zero 60 Hz React re-renders: explode separation tweens strictly inside StudioScene R3F `useFrame`.
 * - Zero Auto-Loop timer re-render churn: CSS `@keyframes` progress bar + single `setTimeout`.
 * - Non-destructive Band 2 protection: entering Ch 6 NEVER silently wipes an in-progress Band 2 run
 *   or logged interventions; explicit demo runs snapshot & restore Band 2 automatically on exit.
 */
export function ShowcaseShell({
  sim,
  locale,
  studioTheme,
  use2D,
  sceneSource,
  onSceneSourceChange,
  onChangeLocale,
  onChangeTheme,
  onDirectorChange,
  onExit,
}: ShowcaseShellProps) {
  const reducedMotion = usePrefersReducedMotion();
  const [chapterIndex, setChapterIndex] = useState(0);
  const [anatomyView, setAnatomyView] = useState<'exploded' | 'cutaway'>('exploded');
  const [activeL2Field, setActiveL2Field] = useState<Exclude<L2FieldKey, 'off'>>('substrate');
  const [cleanMode, setCleanMode] = useState(false);
  const [autoLoop, setAutoLoop] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [hadPreexistingBand2Run] = useState<boolean>(
    () =>
      sim.experiment.history.length > 1 ||
      sim.experiment.events.length > 0 ||
      sim.experiment.snapshot.state.timeS > 1e-6
  );
  const [band2DemoRestorePending, setBand2DemoRestorePending] = useState(false);

  // Soften heavy frosted backdrop blur on coarse/compact/low-memory/reduced-motion environments
  const lowBlur = useMemo(() => {
    if (reducedMotion || use2D) return true;
    const caps = detectDeviceCapabilities();
    return (
      caps.isCoarsePointer ||
      caps.isNarrowViewport ||
      (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 2)
    );
  }, [reducedMotion, use2D]);

  // Remember prior state so entering Ch 5 (L2) or Ch 6 (Experiment) restores cleanly on exit
  const priorSceneSourceRef = useRef<'reference' | 'experiment'>(sceneSource);
  const preL2StateRef = useRef<{
    fidelity: ModelFidelity;
    anodeMaterialId: string;
    customAnodeProfile: CustomAnodeProfileRevision | null;
    anodeThicknessM: number;
    anodeThicknessState: AnodeThicknessState;
  } | null>(null);
  const lastPorousThicknessRef = useRef<number>(
    SHOWCASE_ADJUSTABLE_POROUS_ANODES.has(sim.liveConfig.anodeMaterialId)
      ? Math.min(0.02, Math.max(0.002, sim.liveConfig.anodeThicknessM))
      : 0.01
  );
  const preservedBand2Ref = useRef<PreservedBand2Backup | null>(null);
  const startedCleanDemoRef = useRef(false);
  const lastNonOcvResistanceRef = useRef<number>(
    Number.isFinite(sim.liveConfig.externalResistanceOhm)
      ? sim.liveConfig.externalResistanceOhm
      : 220
  );

  const {
    updateLiveConfig,
    setLiveConfig,
    refreshReferenceAnalytics,
    restartWorker,
    expReset,
    expPlay,
    expPause,
    expSeek,
    expSetSpeed,
    expLoadProtocolManifest,
  } = sim;

  const expStateRef = useRef(sim.experiment);
  const rOptRef = useRef(sim.reference.polarizationAnalysis.optimalResistanceOhm);
  const liveConfigRef = useRef(sim.liveConfig);

  useEffect(() => {
    expStateRef.current = sim.experiment;
    rOptRef.current = sim.reference.polarizationAnalysis.optimalResistanceOhm;
    liveConfigRef.current = sim.liveConfig;
  }, [
    sim.experiment,
    sim.reference.polarizationAnalysis.optimalResistanceOhm,
    sim.liveConfig,
  ]);

  const chapter = SHOWCASE_CHAPTERS[chapterIndex] ?? SHOWCASE_CHAPTERS[0];
  const chapterId = chapter.id;

  // Keep finite resistance memory fresh
  useEffect(() => {
    if (Number.isFinite(sim.liveConfig.externalResistanceOhm)) {
      lastNonOcvResistanceRef.current = sim.liveConfig.externalResistanceOhm;
    }
  }, [sim.liveConfig.externalResistanceOhm]);

  // Discrete explode target only — StudioScene smoothly tweens in R3F `useFrame` (0 React re-renders!)
  const targetExplode = chapterId === 'anatomy' && anatomyView === 'exploded' ? 1.05 : 0;

  // Snapshot helper for preserving pre-Showcase Band 2 state (both t=0 custom configs and active runs)
  const captureBand2BackupIfNeeded = useCallback(() => {
    if (preservedBand2Ref.current) return;
    const exp = expStateRef.current;

    const manifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: exp.initialConfig,
      finalConfig: exp.config,
      initialCondition: exp.initialCondition,
      initialState: exp.initialState,
      durationDays: exp.durationDays,
      interventions: exp.events,
      latestSnapshot: exp.snapshot,
      stabilization: exp.stabilization,
      history: exp.history,
    });
    preservedBand2Ref.current = {
      manifest,
      savedTimeS: exp.snapshot.state.timeS,
      savedSpeedMultiplier: exp.speedMultiplier,
    };
  }, []);

  const restorePreservedBand2WorkerState = useCallback(() => {
    const backup = preservedBand2Ref.current;
    if (!backup) return;
    preservedBand2Ref.current = null;
    startedCleanDemoRef.current = false;
    expLoadProtocolManifest(backup.manifest, { replayToEnd: false, autoPlay: false });
    expSetSpeed(backup.savedSpeedMultiplier);
    if (backup.savedTimeS > 1e-6) {
      expSeek(backup.savedTimeS);
    }
  }, [expLoadProtocolManifest, expSetSpeed, expSeek]);

  const band2PreservedNotice =
    chapterId === 'timelapse' && hadPreexistingBand2Run && !band2DemoRestorePending;

  // Chapter 5: Automatically engage L2 porous-anode solver on entry and restore cleanly on exit from Ch 5
  useEffect(() => {
    if (chapterId === 'porous-l2') {
      const cfg = liveConfigRef.current;
      if (cfg.fidelity !== 'L2') {
        preL2StateRef.current = {
          fidelity: cfg.fidelity,
          anodeMaterialId: cfg.anodeMaterialId,
          customAnodeProfile: cfg.customAnodeProfile
            ? cloneCustomAnodeProfile(cfg.customAnodeProfile)
            : null,
          anodeThicknessM: cfg.anodeThicknessM,
          anodeThicknessState: cfg.anodeThicknessState,
        };
        const targetThicknessM = Math.min(0.02, Math.max(cfg.anodeThicknessM, 0.01));
        lastPorousThicknessRef.current = targetThicknessM;
        updateLiveConfig({
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          customAnodeProfile: null,
          anodeThicknessM: targetThicknessM,
          anodeThicknessState: 'wet_uncompressed',
        });
      }
    } else if (preL2StateRef.current) {
      const restore = preL2StateRef.current;
      preL2StateRef.current = null;
      updateLiveConfig({
        fidelity: restore.fidelity,
        anodeMaterialId: restore.anodeMaterialId,
        customAnodeProfile: restore.customAnodeProfile
          ? cloneCustomAnodeProfile(restore.customAnodeProfile)
          : null,
        anodeThicknessM: restore.anodeThicknessM,
        anodeThicknessState: restore.anodeThicknessState,
      });
    }
  }, [chapterId, updateLiveConfig]);

  // Chapter 6: Switch sceneSource to 'experiment' WITHOUT wiping an in-progress Band 2 run or interventions!
  useEffect(() => {
    if (chapterId === 'timelapse') {
      onSceneSourceChange('experiment');
      const exp = expStateRef.current;
      const hasExistingUserRun =
        hadPreexistingBand2Run ||
        (!startedCleanDemoRef.current &&
          (exp.history.length > 1 || exp.events.length > 0 || exp.snapshot.state.timeS > 1e-6));

      if (hasExistingUserRun || startedCleanDemoRef.current) {
        // NEVER silently destroy user's in-progress Band 2 run or logged interventions!
        return;
      }

      // Back up user's pre-Showcase Band 2 setup (even at t=0, e.g. mature/60d) so Showcase exit restores cleanly
      captureBand2BackupIfNeeded();
      startedCleanDemoRef.current = true;
      expReset({
        syncFromLive: true,
        initialCondition: 'fresh',
        durationDays: 30,
        speedMultiplier: 172800,
        autoPlay: !reducedMotion,
      });
      if (reducedMotion) {
        expSeek(18 * 86400);
      }
    } else {
      onSceneSourceChange('reference');
      expPause();
      if (preservedBand2Ref.current) {
        restorePreservedBand2WorkerState();
      }
    }
  }, [
    chapterId,
    hadPreexistingBand2Run,
    captureBand2BackupIfNeeded,
    onSceneSourceChange,
    reducedMotion,
    expReset,
    expPause,
    expSeek,
    restorePreservedBand2WorkerState,
  ]);

  // Cleanup on unmount of ShowcaseShell: clear director, pause timelapse, restore sceneSource, fidelity & Band 2
  useEffect(() => {
    const initialSource = priorSceneSourceRef.current;
    return () => {
      onDirectorChange(null);
      expPause();
      restorePreservedBand2WorkerState();
      onSceneSourceChange(initialSource);
      if (preL2StateRef.current) {
        const restore = preL2StateRef.current;
        preL2StateRef.current = null;
        updateLiveConfig({
          fidelity: restore.fidelity,
          anodeMaterialId: restore.anodeMaterialId,
          customAnodeProfile: restore.customAnodeProfile
            ? cloneCustomAnodeProfile(restore.customAnodeProfile)
            : null,
          anodeThicknessM: restore.anodeThicknessM,
          anodeThicknessState: restore.anodeThicknessState,
        });
      }
    };
  }, [
    onDirectorChange,
    onSceneSourceChange,
    expPause,
    updateLiveConfig,
    restorePreservedBand2WorkerState,
  ]);

  // Stop exhibition Auto-Loop immediately on any deliberate user interaction
  const cancelAutoLoop = useCallback(() => {
    setAutoLoop(false);
  }, []);

  // Cancel Auto-Loop if the presenter drags/clicks the 3D viewport directly
  useEffect(() => {
    if (!autoLoop) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-testid="showcase-autoloop-btn"]')) return;
      if (target?.tagName.toLowerCase() === 'canvas') {
        cancelAutoLoop();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [autoLoop, cancelAutoLoop]);

  // Exhibition Auto-Loop single-shot timer (0 intermediate React re-renders; progress animated in CSS!)
  useEffect(() => {
    if (!autoLoop || reducedMotion) {
      return;
    }
    const timer = window.setTimeout(() => {
      setChapterIndex((prev) => {
        const next = (prev + 1) % SHOWCASE_CHAPTERS.length;
        if (SHOWCASE_CHAPTERS[next]?.id !== 'timelapse') {
          setBand2DemoRestorePending(false);
        }
        return next;
      });
    }, AUTO_LOOP_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [autoLoop, chapterIndex, reducedMotion]);

  // Fullscreen state sync
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    cancelAutoLoop();
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, [cancelAutoLoop]);

  const handleSelectChapter = useCallback(
    (index: number) => {
      cancelAutoLoop();
      const clamped = Math.max(0, Math.min(SHOWCASE_CHAPTERS.length - 1, index));
      if (SHOWCASE_CHAPTERS[clamped]?.id !== 'timelapse') {
        setBand2DemoRestorePending(false);
      }
      setChapterIndex(clamped);
    },
    [cancelAutoLoop]
  );

  const handlePrevChapter = useCallback(() => {
    cancelAutoLoop();
    setChapterIndex((prev) => {
      const next = Math.max(0, prev - 1);
      if (SHOWCASE_CHAPTERS[next]?.id !== 'timelapse') {
        setBand2DemoRestorePending(false);
      }
      return next;
    });
  }, [cancelAutoLoop]);

  const handleNextChapter = useCallback(() => {
    cancelAutoLoop();
    setChapterIndex((prev) => {
      const next = Math.min(SHOWCASE_CHAPTERS.length - 1, prev + 1);
      if (SHOWCASE_CHAPTERS[next]?.id !== 'timelapse') {
        setBand2DemoRestorePending(false);
      }
      return next;
    });
  }, [cancelAutoLoop]);

  const handleToggleAutoLoop = useCallback(() => {
    if (reducedMotion) return;
    setAutoLoop((prev) => !prev);
  }, [reducedMotion]);

  const handleToggleCleanMode = useCallback(() => {
    setCleanMode((prev) => !prev);
  }, []);

  const handleExit = useCallback(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
    onExit();
  }, [onExit]);

  // Keyboard shortcuts: Left/Right chapters, Space Play/Pause, H Clean Projection, F Fullscreen, Esc Exit
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName.toLowerCase();
      const inputType = tag === 'input' ? (target as HTMLInputElement).type.toLowerCase() : '';
      const isRangeInput = tag === 'input' && inputType === 'range';
      const isTextFormField =
        (tag === 'input' && !isRangeInput) || tag === 'select' || tag === 'textarea';

      if (e.key === 'Escape') {
        e.preventDefault();
        handleExit();
        return;
      }
      if (isTextFormField) return;

      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setCleanMode((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (isRangeInput) {
        return;
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextChapter();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevChapter();
      } else if (e.key === ' ' && tag !== 'button') {
        e.preventDefault();
        if (chapterId === 'timelapse') {
          if (hadPreexistingBand2Run) {
            captureBand2BackupIfNeeded();
            setBand2DemoRestorePending(true);
          }
          if (expStateRef.current.running) expPause();
          else expPlay();
        } else {
          handleToggleAutoLoop();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    chapterId,
    hadPreexistingBand2Run,
    captureBand2BackupIfNeeded,
    handleExit,
    handleNextChapter,
    handlePrevChapter,
    handleToggleAutoLoop,
    handleToggleFullscreen,
    expPause,
    expPlay,
  ]);

  // Interactive chapter action handlers (all directly call authoritative worker commands)
  const handleTopologyChange = useCallback(
    (topology: ReactorTopology) => {
      cancelAutoLoop();
      if (liveConfigRef.current.topology === topology) return;
      setLiveConfig(getPresetForTopology(topology));
    },
    [cancelAutoLoop, setLiveConfig]
  );

  const handleSelectMicrobePreset = useCallback(
    (microbeId: string, substrate: SubstrateType) => {
      cancelAutoLoop();
      updateLiveConfig({ microbeId, substrateType: substrate });
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const handleExternalResistanceChange = useCallback(
    (ohm: number) => {
      cancelAutoLoop();
      updateLiveConfig({ externalResistanceOhm: ohm });
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const handleMatchOptimalResistance = useCallback(() => {
    cancelAutoLoop();
    const rOpt = rOptRef.current;
    if (rOpt !== null && Number.isFinite(rOpt)) {
      updateLiveConfig({ externalResistanceOhm: Math.max(10, Math.round(rOpt)) });
    }
  }, [cancelAutoLoop, updateLiveConfig]);

  const handleToggleOcv = useCallback(() => {
    cancelAutoLoop();
    const currentlyOcv = !Number.isFinite(liveConfigRef.current.externalResistanceOhm);
    updateLiveConfig({
      externalResistanceOhm: currentlyOcv ? lastNonOcvResistanceRef.current : Infinity,
    });
  }, [cancelAutoLoop, updateLiveConfig]);

  const handleAnodeThicknessMmChange = useCallback(
    (mm: number) => {
      cancelAutoLoop();
      const matId = liveConfigRef.current.anodeMaterialId;
      if (!SHOWCASE_ADJUSTABLE_POROUS_ANODES.has(matId)) {
        return;
      }
      const minMm = matId === 'graphite-brush' ? 5 : 2;
      const maxMm = matId === 'graphite-brush' ? 25 : 20;
      const clampedM = Math.min(maxMm, Math.max(minMm, mm)) / 1000;
      lastPorousThicknessRef.current = clampedM;
      updateLiveConfig({ anodeThicknessM: clampedM });
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const handleSelectAnodeMaterial = useCallback(
    (materialId: 'carbon-felt' | 'graphite-brush' | 'carbon-cloth') => {
      cancelAutoLoop();
      const patch = resolveShowcaseAnodeMaterialPatch(
        materialId,
        liveConfigRef.current.anodeThicknessM,
        lastPorousThicknessRef.current
      );
      if (
        materialId !== 'carbon-cloth' &&
        typeof patch.anodeThicknessM === 'number' &&
        Number.isFinite(patch.anodeThicknessM)
      ) {
        lastPorousThicknessRef.current = patch.anodeThicknessM;
      }
      updateLiveConfig(patch);
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const ensureBand2ProtectedBeforeMutation = useCallback(() => {
    if (hadPreexistingBand2Run) {
      captureBand2BackupIfNeeded();
      setBand2DemoRestorePending(true);
    }
  }, [hadPreexistingBand2Run, captureBand2BackupIfNeeded]);

  const handleTimelapsePlayPause = useCallback(() => {
    cancelAutoLoop();
    ensureBand2ProtectedBeforeMutation();
    if (expStateRef.current.running) expPause();
    else expPlay();
  }, [cancelAutoLoop, ensureBand2ProtectedBeforeMutation, expPause, expPlay]);

  const handleTimelapseRestart = useCallback(() => {
    cancelAutoLoop();
    // Always preserve any active user Band 2 run before resetting for Showcase demo
    ensureBand2ProtectedBeforeMutation();
    startedCleanDemoRef.current = true;
    expReset({
      syncFromLive: true,
      initialCondition: 'fresh',
      durationDays: 30,
      speedMultiplier: expStateRef.current.speedMultiplier || 172800,
      autoPlay: !reducedMotion,
    });
    if (reducedMotion) {
      expSeek(18 * 86400);
    }
  }, [
    cancelAutoLoop,
    ensureBand2ProtectedBeforeMutation,
    expReset,
    reducedMotion,
    expSeek,
  ]);

  const handleTimelapseSeekDay = useCallback(
    (day: number) => {
      cancelAutoLoop();
      ensureBand2ProtectedBeforeMutation();
      expSeek(day * 86400);
    },
    [cancelAutoLoop, ensureBand2ProtectedBeforeMutation, expSeek]
  );

  const handleTimelapseSpeedChange = useCallback(
    (multiplier: number) => {
      cancelAutoLoop();
      ensureBand2ProtectedBeforeMutation();
      expSetSpeed(multiplier);
    },
    [cancelAutoLoop, ensureBand2ProtectedBeforeMutation, expSetSpeed]
  );

  // Build authoritative ATOMIC `{config, snapshot}` Showcase state (Issue #37):
  // Scenes, callouts, L2 fields, and displayed metrics strictly pair `resolvedLiveConfig` with
  // `reference.snapshot`, never rendering stale spatial results on ahead `liveConfig` edits.
  const atomicShowcase = useMemo(
    () =>
      resolveAtomicScenePair({
        sceneSource: chapterId === 'timelapse' ? 'experiment' : 'reference',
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
      chapterId,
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

  const handleRetryOrRestartSync = useCallback(() => {
    if (atomicShowcase.needsWorkerRestart) {
      restartWorker();
    } else {
      refreshReferenceAnalytics();
    }
  }, [atomicShowcase.needsWorkerRestart, restartWorker, refreshReferenceAnalytics]);

  const activeConfig = atomicShowcase.config;
  const activeSnapshot = atomicShowcase.snapshot;
  const requestedConfig = chapterId === 'timelapse' ? sim.experiment.config : sim.liveConfig;
  const resolvedRefConfig = sim.resolvedLiveConfig;

  const extraSceneChildren = useMemo(() => {
    if (use2D) return null;
    if (chapterId === 'micro-eet') {
      return (
        <Suspense fallback={null}>
          <LazyMicroEetScene3D
            config={resolvedRefConfig}
            snapshot={sim.reference.snapshot}
            studioTheme={studioTheme}
            locale={locale}
            hideLabels={cleanMode}
            reducedMotion={reducedMotion}
          />
        </Suspense>
      );
    }
    if (chapterId === 'losses') {
      return (
        <Suspense fallback={null}>
          <LazySpatialLossCallouts3D
            config={resolvedRefConfig}
            snapshot={sim.reference.snapshot}
            limitingDiagnosis={sim.reference.limitingDiagnosis}
            studioTheme={studioTheme}
            locale={locale}
            hideCallouts={cleanMode}
          />
        </Suspense>
      );
    }
    return null;
  }, [
    use2D,
    chapterId,
    resolvedRefConfig,
    sim.reference.snapshot,
    sim.reference.limitingDiagnosis,
    studioTheme,
    locale,
    cleanMode,
    reducedMotion,
  ]);

  const cameraSpec = useMemo(
    () => getShowcaseCameraPose(chapterId, activeConfig.topology, anatomyView),
    [chapterId, activeConfig.topology, anatomyView]
  );

  useEffect(() => {
    if (use2D) {
      onDirectorChange(null);
      return;
    }

    const cutaway =
      chapterId === 'losses' ||
      chapterId === 'porous-l2' ||
      chapterId === 'timelapse' ||
      (chapterId === 'anatomy' && anatomyView === 'cutaway');

    const director: ShowcaseDirectorState = {
      cameraPos: cameraSpec.pos,
      cameraTarget: cameraSpec.target,
      explodeAmount: targetExplode,
      cutaway,
      l2Field: chapterId === 'porous-l2' ? activeL2Field : 'off',
      hideDefaultHud: true,
      autoOrbitSpeed: reducedMotion ? 0 : chapter.defaultAutoOrbitSpeed,
      overrideMicroEet: chapterId === 'micro-eet',
      extraSceneChildren,
    };
    onDirectorChange(director);
  }, [
    use2D,
    chapterId,
    anatomyView,
    cameraSpec,
    targetExplode,
    activeL2Field,
    reducedMotion,
    chapter.defaultAutoOrbitSpeed,
    extraSceneChildren,
    onDirectorChange,
  ]);

  return (
    <ShowcaseHud
      chapter={chapter}
      chapterIndex={chapterIndex}
      locale={locale}
      studioTheme={studioTheme}
      use2D={use2D}
      lowBlur={lowBlur}
      cleanMode={cleanMode}
      autoLoop={autoLoop && !reducedMotion}
      isFullscreen={isFullscreen}
      anatomyView={anatomyView}
      activeL2Field={activeL2Field}
      config={activeConfig}
      requestedConfig={requestedConfig}
      snapshot={activeSnapshot}
      limitingDiagnosis={sim.reference.limitingDiagnosis}
      optimalResistanceOhm={sim.reference.polarizationAnalysis.optimalResistanceOhm}
      experiment={sim.experiment}
      syncStatus={atomicShowcase.status}
      syncError={atomicShowcase.errorMessage}
      needsWorkerRestart={atomicShowcase.needsWorkerRestart}
      onRetrySync={handleRetryOrRestartSync}
      band2PreservedNotice={band2PreservedNotice}
      band2DemoRestorePending={band2DemoRestorePending}
      onSelectChapter={handleSelectChapter}
      onPrevChapter={handlePrevChapter}
      onNextChapter={handleNextChapter}
      onToggleCleanMode={handleToggleCleanMode}
      onToggleAutoLoop={handleToggleAutoLoop}
      onToggleFullscreen={handleToggleFullscreen}
      onToggleTheme={onChangeTheme}
      onChangeLocale={onChangeLocale}
      onExit={handleExit}
      onAnatomyViewChange={(v) => {
        cancelAutoLoop();
        setAnatomyView(v);
      }}
      onTopologyChange={handleTopologyChange}
      onSelectMicrobePreset={handleSelectMicrobePreset}
      onExternalResistanceChange={handleExternalResistanceChange}
      onMatchOptimalResistance={handleMatchOptimalResistance}
      onToggleOcv={handleToggleOcv}
      onL2FieldChange={(f) => {
        cancelAutoLoop();
        setActiveL2Field(f);
      }}
      onAnodeThicknessMmChange={handleAnodeThicknessMmChange}
      onSelectAnodeMaterial={handleSelectAnodeMaterial}
      onTimelapsePlayPause={handleTimelapsePlayPause}
      onTimelapseRestart={handleTimelapseRestart}
      onTimelapseSeekDay={handleTimelapseSeekDay}
      onTimelapseSpeedChange={handleTimelapseSpeedChange}
    />
  );
}
