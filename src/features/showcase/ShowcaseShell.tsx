import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPresetForTopology } from '../../data/presets.ts';
import type { Locale } from '../../i18n/types.ts';
import type {
  L2FieldKey,
  ShowcaseDirectorState,
  StudioTheme,
} from '../../scene/types.ts';
import type { ModelFidelity, ReactorTopology, SubstrateType } from '../../simulation/types.ts';
import type { SimulationController } from '../../worker/useSimulationWorker.ts';
import {
  getShowcaseCameraPose,
  SHOWCASE_CHAPTERS,
} from './ShowcaseChapters.ts';
import { ShowcaseHud } from './ShowcaseHud.tsx';
import './showcase.css';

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
 * Zero duplicate WebGL contexts, zero duplicate physics equations, and zero 3D
 * chunks fetched when `use2D === true`.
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
  const [autoLoopProgress, setAutoLoopProgress] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  // Smoothly interpolated explode separation [0 .. 1.05] for Chapter 2 transitions
  const [explodeAmount, setExplodeAmount] = useState(0);
  const explodeValueRef = useRef(0);

  // Remember prior state so entering Ch 5 (L2) or Ch 6 (Experiment) restores cleanly on exit
  const priorSceneSourceRef = useRef<'reference' | 'experiment'>(sceneSource);
  const preL2StateRef = useRef<{
    fidelity: ModelFidelity;
    anodeMaterialId: string;
    anodeThicknessM: number;
  } | null>(null);
  const lastNonOcvResistanceRef = useRef<number>(
    Number.isFinite(sim.liveConfig.externalResistanceOhm)
      ? sim.liveConfig.externalResistanceOhm
      : 220
  );

  const {
    updateLiveConfig,
    setLiveConfig,
    expReset,
    expPlay,
    expPause,
    expSeek,
    expSetSpeed,
  } = sim;

  const expRunningRef = useRef(sim.experiment.running);
  const expSpeedRef = useRef(sim.experiment.speedMultiplier);
  const rOptRef = useRef(sim.reference.polarizationAnalysis.optimalResistanceOhm);
  const liveConfigRef = useRef(sim.liveConfig);

  useEffect(() => {
    expRunningRef.current = sim.experiment.running;
    expSpeedRef.current = sim.experiment.speedMultiplier;
    rOptRef.current = sim.reference.polarizationAnalysis.optimalResistanceOhm;
    liveConfigRef.current = sim.liveConfig;
  }, [
    sim.experiment.running,
    sim.experiment.speedMultiplier,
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

  // Smoothly animate explodeAmount toward target (1.05 in Ch 2 Exploded, 0 otherwise)
  const targetExplode = chapterId === 'anatomy' && anatomyView === 'exploded' ? 1.05 : 0;
  const effectiveExplodeAmount = reducedMotion ? targetExplode : explodeAmount;
  useEffect(() => {
    if (reducedMotion) {
      explodeValueRef.current = targetExplode;
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const cur = explodeValueRef.current;
      const diff = targetExplode - cur;
      if (Math.abs(diff) < 0.005) {
        explodeValueRef.current = targetExplode;
        setExplodeAmount(targetExplode);
        return;
      }
      const next = cur + diff * Math.min(1, dt * 6.5);
      explodeValueRef.current = next;
      setExplodeAmount(next);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [targetExplode, reducedMotion]);

  // Chapter 5: Automatically engage L2 porous-anode solver on entry and restore cleanly on exit from Ch 5

  useEffect(() => {
    if (chapterId === 'porous-l2') {
      const cfg = liveConfigRef.current;
      if (cfg.fidelity !== 'L2') {
        preL2StateRef.current = {
          fidelity: cfg.fidelity,
          anodeMaterialId: cfg.anodeMaterialId,
          anodeThicknessM: cfg.anodeThicknessM,
        };
        updateLiveConfig({
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: Math.max(cfg.anodeThicknessM, 0.01),
        });
      }
    } else if (preL2StateRef.current) {
      const restore = preL2StateRef.current;
      preL2StateRef.current = null;
      updateLiveConfig({
        fidelity: restore.fidelity,
        anodeMaterialId: restore.anodeMaterialId,
        anodeThicknessM: restore.anodeThicknessM,
      });
    }
  }, [chapterId, updateLiveConfig]);

  // Chapter 6: Switch sceneSource to 'experiment' and start real 30-day fresh startup timelapse
  useEffect(() => {
    if (chapterId === 'timelapse') {
      onSceneSourceChange('experiment');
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
    }
  }, [chapterId, onSceneSourceChange, reducedMotion, expReset, expPause, expSeek]);

  // Cleanup on unmount of ShowcaseShell: clear director, pause timelapse, restore sceneSource & fidelity
  useEffect(() => {
    const initialSource = priorSceneSourceRef.current;
    return () => {
      onDirectorChange(null);
      expPause();
      onSceneSourceChange(initialSource);
      if (preL2StateRef.current) {
        const restore = preL2StateRef.current;
        preL2StateRef.current = null;
        updateLiveConfig({
          fidelity: restore.fidelity,
          anodeMaterialId: restore.anodeMaterialId,
          anodeThicknessM: restore.anodeThicknessM,
        });
      }
    };
  }, [onDirectorChange, onSceneSourceChange, expPause, updateLiveConfig]);

  // Stop exhibition Auto-Loop immediately on any deliberate user interaction
  const cancelAutoLoop = useCallback(() => {
    setAutoLoop(false);
    setAutoLoopProgress(0);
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

  // Exhibition Auto-Loop timer (OFF by default; disabled when prefers-reduced-motion)
  useEffect(() => {
    if (!autoLoop || reducedMotion) {
      return;
    }
    const startTs = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = performance.now() - startTs;
      const frac = Math.min(1, elapsed / AUTO_LOOP_INTERVAL_MS);
      setAutoLoopProgress(frac);
      if (elapsed >= AUTO_LOOP_INTERVAL_MS) {
        setChapterIndex((prev) => (prev + 1) % SHOWCASE_CHAPTERS.length);
      }
    }, 150);
    return () => window.clearInterval(timer);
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
      setChapterIndex(Math.max(0, Math.min(SHOWCASE_CHAPTERS.length - 1, index)));
    },
    [cancelAutoLoop]
  );

  const handlePrevChapter = useCallback(() => {
    cancelAutoLoop();
    setChapterIndex((prev) => Math.max(0, prev - 1));
  }, [cancelAutoLoop]);

  const handleNextChapter = useCallback(() => {
    cancelAutoLoop();
    setChapterIndex((prev) => Math.min(SHOWCASE_CHAPTERS.length - 1, prev + 1));
  }, [cancelAutoLoop]);

  const handleToggleAutoLoop = useCallback(() => {
    if (reducedMotion) return;
    setAutoLoopProgress(0);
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
          if (expRunningRef.current) expPause();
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
      updateLiveConfig({ anodeThicknessM: mm / 1000 });
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const handleSelectAnodeMaterial = useCallback(
    (materialId: 'carbon-felt' | 'graphite-brush' | 'carbon-cloth') => {
      cancelAutoLoop();
      updateLiveConfig({ anodeMaterialId: materialId });
    },
    [cancelAutoLoop, updateLiveConfig]
  );

  const handleTimelapsePlayPause = useCallback(() => {
    cancelAutoLoop();
    if (expRunningRef.current) expPause();
    else expPlay();
  }, [cancelAutoLoop, expPause, expPlay]);

  const handleTimelapseRestart = useCallback(() => {
    cancelAutoLoop();
    expReset({
      syncFromLive: true,
      initialCondition: 'fresh',
      durationDays: 30,
      speedMultiplier: expSpeedRef.current,
      autoPlay: true,
    });
  }, [cancelAutoLoop, expReset]);

  const handleTimelapseSeekDay = useCallback(
    (day: number) => {
      cancelAutoLoop();
      expSeek(day * 86400);
    },
    [cancelAutoLoop, expSeek]
  );

  const handleTimelapseSpeedChange = useCallback(
    (multiplier: number) => {
      cancelAutoLoop();
      expSetSpeed(multiplier);
    },
    [cancelAutoLoop, expSetSpeed]
  );

  // Build authoritative ShowcaseDirectorState consumed by the single shared StudioScene <Canvas>
  const activeConfig = chapterId === 'timelapse' ? sim.experiment.config : sim.liveConfig;
  const activeSnapshot = chapterId === 'timelapse' ? sim.experiment.snapshot : sim.reference.snapshot;

  const extraSceneChildren = useMemo(() => {
    if (use2D) return null;
    if (chapterId === 'micro-eet') {
      return (
        <Suspense fallback={null}>
          <LazyMicroEetScene3D
            config={sim.liveConfig}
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
            config={sim.liveConfig}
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
    sim.liveConfig,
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
      explodeAmount: effectiveExplodeAmount,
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
    effectiveExplodeAmount,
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
      cleanMode={cleanMode}
      autoLoop={autoLoop}
      autoLoopProgress={autoLoop && !reducedMotion ? autoLoopProgress : 0}
      isFullscreen={isFullscreen}
      anatomyView={anatomyView}
      activeL2Field={activeL2Field}
      config={activeConfig}
      snapshot={activeSnapshot}
      limitingDiagnosis={sim.reference.limitingDiagnosis}
      optimalResistanceOhm={sim.reference.polarizationAnalysis.optimalResistanceOhm}
      experiment={sim.experiment}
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
