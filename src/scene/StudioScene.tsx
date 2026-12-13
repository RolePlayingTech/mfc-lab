import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { getAnodeMaterial } from '../data/catalogs/materials.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import { exportObjectToOBJ, exportObjectToSTL } from './exporters.ts';
import { ProceduralTexturePool } from './materials/proceduralTextures.ts';
import {
  CameraScaleProbe,
  DimensionScaleHud,
  type ScaleBarMetrics,
} from './overlays/DimensionScale3D.tsx';
import {
  type ActiveL2FieldKey,
  buildColormapCssGradient,
  extractL2FieldMeta,
} from './overlays/l2Colormaps.ts';
import { AirCathodeAssembly } from './reactors/AirCathodeAssembly.tsx';
import { DualChamberAssembly } from './reactors/DualChamberAssembly.tsx';
import {
  computeAirCathodeLayout,
  computeDualChamberLayout,
} from './reactors/sharedHardware.tsx';
import type {
  CameraPreset,
  GraphicsQuality,
  L2FieldKey,
  ReactorPartId,
  SceneExportHandle,
  SceneVisualMode,
  ShowcaseDirectorState,
  StudioTheme,
} from './types.ts';
import './scene-overlays.css';

export interface StudioSceneProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  resetCounter: number;
  /** Optional controlled graphics quality tier (defaults to internal HQ / Bal / Eco toggle) */
  graphicsQuality?: GraphicsQuality;
  onGraphicsQualityChange?: (quality: GraphicsQuality) => void;
  /** Optional explicit UI locale override (falls back cleanly to <html lang>) */
  locale?: 'en' | 'pl';
  /** Optional Wave 2 Showcase Mode director choreography hook (shares exact same <Canvas>) */
  showcaseDirector?: ShowcaseDirectorState | null;
}

interface CameraPose {
  pos: [number, number, number];
  target: [number, number, number];
}

const L2_FIELD_OPTIONS: readonly { key: L2FieldKey; label: string }[] = [
  { key: 'substrate', label: 'S(x)' },
  { key: 'oxygen', label: 'O₂(x)' },
  { key: 'current', label: 'j_F(x)' },
  { key: 'phi_s', label: 'φ_s' },
  { key: 'phi_l', label: 'φ_l' },
  { key: 'off', label: 'Off' },
];

/**
 * Computes hero camera pose & OrbitControls target from the shared parametric layout.
 * Tighter framing enabled by low-profile routed benchtop leads so the reactor fills the canvas cleanly.
 */
function computeCameraPose(
  config: SimulationConfig,
  preset: CameraPreset,
  explodeOverride?: number
): CameraPose {
  if (config.topology === 'air-cathode-mfc') {
    const layout = computeAirCathodeLayout(config, preset, explodeOverride);
    if (preset === 'microscope') {
      const targetX = layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.22 : layout.anodeHalfX + 0.012);
      const gap = Math.max(0.2, layout.cathodeX - layout.anodeX);
      const offsetX = THREE.MathUtils.clamp(gap * 0.44, 0.18, 0.29);
      const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.62, 0.54, 0.76);
      return {
        pos: [targetX + offsetX, 0.05, camZ],
        target: [targetX, 0.01, 0],
      };
    }
    if (preset === 'cutaway') {
      // 18-deg oblique cutaway reveals BOTH 1D L2 cross-section AND broad electrode PBR texture + full OLED bench
      return { pos: [0.88, 0.62, 4.48], target: [0.02, -0.06, 0.12] };
    }
    if (preset === 'exploded') {
      return { pos: [3.2, 2.28, 6.55], target: [0.05, -0.02, 0.12] };
    }
    return { pos: [2.72, 1.9, 4.18], target: [0, -0.04, 0.16] };
  }

  // Dual-Chamber H-Cell
  const layout = computeDualChamberLayout(config, preset, explodeOverride);
  if (preset === 'microscope') {
    const targetX = layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.22 : layout.anodeHalfX + 0.012);
    const maxOffsetX = Math.max(0.08, -0.14 - targetX);
    const offsetX = Math.min(0.24, maxOffsetX);
    const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.64, 0.56, 0.78);
    return {
      pos: [targetX + offsetX, 0.05, camZ],
      target: [targetX, 0.01, 0],
    };
  }
  if (preset === 'cutaway') {
    return { pos: [0.82, 0.62, 4.72], target: [0, -0.06, 0.12] };
  }
  if (preset === 'exploded') {
    return { pos: [3.25, 2.38, 6.85], target: [0, -0.02, 0.12] };
  }
  return { pos: [2.95, 2.0, 4.55], target: [0, -0.04, 0.16] };
}

function CameraRig({
  pose,
  preset,
  topology,
  resetCounter,
  autoOrbitSpeed = 0,
  reducedMotion = false,
}: {
  pose: CameraPose;
  preset: CameraPreset;
  topology: SimulationConfig['topology'];
  resetCounter: number;
  autoOrbitSpeed?: number;
  reducedMotion?: boolean;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const goalPos = useRef(new THREE.Vector3(...pose.pos));
  const goalTarget = useRef(new THREE.Vector3(...pose.target));
  const animating = useRef(true);
  const userOverrodeOrbit = useRef(false);

  const [px, py, pz] = pose.pos;
  const [tx, ty, tz] = pose.target;

  useEffect(() => {
    goalPos.current.set(px, py, pz);
    goalTarget.current.set(tx, ty, tz);
    animating.current = true;
    userOverrodeOrbit.current = false;
  }, [preset, topology, resetCounter, px, py, pz, tx, ty, tz]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (animating.current) {
      const alpha = reducedMotion ? 1 : Math.min(1, delta * 5.8);
      camera.position.lerp(goalPos.current, alpha);
      if (controls) {
        controls.target.lerp(goalTarget.current, alpha);
        controls.update();
      }
      const posDone = camera.position.distanceTo(goalPos.current) < 0.01;
      const targetDone = !controls || controls.target.distanceTo(goalTarget.current) < 0.01;
      if (posDone && targetDone) {
        camera.position.copy(goalPos.current);
        if (controls) {
          controls.target.copy(goalTarget.current);
          controls.update();
        }
        animating.current = false;
      }
      return;
    }

    if (autoOrbitSpeed !== 0 && !reducedMotion && !userOverrodeOrbit.current && controls) {
      const offset = camera.position.clone().sub(controls.target);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), autoOrbitSpeed * delta);
      camera.position.copy(controls.target).add(offset);
      controls.update();
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      minDistance={0.42}
      maxDistance={12}
      enableDamping
      onStart={() => {
        animating.current = false;
        userOverrodeOrbit.current = true;
      }}
    />
  );
}

const INITIAL_CAMERA_POS: [number, number, number] = [2.75, 1.92, 4.05];

/**
 * Memoized offline procedural HDRI softbox environment for realistic acrylic, metallic mesh,
 * and carbon-fiber specular highlights. Never recreates PMREM cubemaps on simulation ticks.
 */
const StudioEnvironment = memo(function StudioEnvironment({
  theme,
  resolution,
}: {
  theme: StudioTheme;
  resolution: number;
}) {
  return (
    <Environment resolution={resolution} frames={1}>
      <Lightformer
        name={`softbox_key_${theme}`}
        form="rect"
        intensity={theme === 'dark' ? 2.4 : 2.3}
        position={[0, 6.2, 1]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[11, 6, 1]}
        color="#ffffff"
      />
      <Lightformer
        form="rect"
        intensity={theme === 'dark' ? 1.8 : 1.5}
        position={[-6, 2.4, 4.5]}
        rotation={[0, Math.PI / 3, 0]}
        scale={[6.5, 4.2, 1]}
        color="#e0f2fe"
      />
      <Lightformer
        form="rect"
        intensity={theme === 'dark' ? 1.45 : 1.25}
        position={[6, 3, -3]}
        rotation={[0, -Math.PI / 3, 0]}
        scale={[6.5, 4.2, 1]}
        color="#f8fafc"
      />
      <Lightformer
        form="ring"
        intensity={theme === 'dark' ? 1.0 : 0.85}
        position={[0, 1.5, 6.5]}
        rotation={[0, Math.PI, 0]}
        scale={[4.5, 4.5, 1]}
        color="#f1f5f9"
      />
    </Environment>
  );
});

const StudioContactShadows = memo(function StudioContactShadows({
  floorY,
  isLight,
  layoutKey,
}: {
  floorY: number;
  isLight: boolean;
  layoutKey: string;
}) {
  const position = useMemo<[number, number, number]>(() => [0, floorY + 0.004, 0.2], [floorY]);
  return (
    <ContactShadows
      name={`contact_shadows_${layoutKey}`}
      frames={1}
      position={position}
      opacity={isLight ? 0.34 : 0.48}
      scale={11}
      blur={2.1}
      far={4.5}
    />
  );
});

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

function useDetectedLocale(explicitLocale?: 'en' | 'pl'): 'en' | 'pl' {
  const [docLang, setDocLang] = useState<'en' | 'pl'>(() => {
    if (typeof document === 'undefined') return 'en';
    return document.documentElement.lang?.toLowerCase().startsWith('pl') ? 'pl' : 'en';
  });

  useEffect(() => {
    if (explicitLocale || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return;
    }
    const readLang = () =>
      setDocLang(document.documentElement.lang?.toLowerCase().startsWith('pl') ? 'pl' : 'en');
    readLang();
    const obs = new MutationObserver(readLang);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return () => obs.disconnect();
  }, [explicitLocale]);

  return explicitLocale ?? docLang;
}

export const StudioScene = forwardRef<SceneExportHandle, StudioSceneProps>(function StudioScene(
  {
    config,
    snapshot,
    cameraPreset,
    visualMode,
    studioTheme,
    selectedPart,
    onSelectPart,
    resetCounter,
    graphicsQuality,
    onGraphicsQualityChange,
    locale,
    showcaseDirector,
  },
  ref
) {
  const exportGroupRef = useRef<THREE.Group>(null);
  const [internalResetCount, setInternalResetCount] = useState(0);
  const reducedMotion = usePrefersReducedMotion();
  const activeLocale = useDetectedLocale(locale);
  const isPl = activeLocale === 'pl';

  const [internalQuality, setInternalQuality] = useState<GraphicsQuality>('high');
  const userPickedQualityRef = useRef(false);
  const effectiveQuality = graphicsQuality ?? internalQuality;
  const handleQualityChange = useCallback(
    (q: GraphicsQuality) => {
      userPickedQualityRef.current = true;
      if (onGraphicsQualityChange) onGraphicsQualityChange(q);
      else setInternalQuality(q);
    },
    [onGraphicsQualityChange]
  );

  // Auto-adapt default quality on software WebGL renderers (SwiftShader / llvmpipe)
  // while keeping real Hardware GPUs (Radeon / NVIDIA / Intel / Metal) at full HQ.
  const handleCanvasCreated = useCallback(
    ({ gl }: { gl: THREE.WebGLRenderer }) => {
      if (graphicsQuality !== undefined || userPickedQualityRef.current) return;
      try {
        const ctx = gl.getContext();
        const ext = ctx.getExtension('WEBGL_debug_renderer_info');
        const rendererStr = String(
          (ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER)) ?? ''
        ).toLowerCase();
        if (
          rendererStr.includes('swiftshader') ||
          rendererStr.includes('llvmpipe') ||
          rendererStr.includes('software') ||
          rendererStr.includes('microsoft basic render')
        ) {
          setInternalQuality('eco');
        }
      } catch {
        // Ignore restricted WebGL debug queries
      }
    },
    [graphicsQuality]
  );

  // Active L2 1D porous-anode cross-section field (defaults to S(x) when L2 is active)
  const [selectedL2Field, setSelectedL2Field] = useState<L2FieldKey>('substrate');
  const activeL2Field: L2FieldKey = showcaseDirector?.l2Field ?? selectedL2Field;

  // Bounded procedural PBR texture pool scoped strictly to this <StudioScene> lifecycle
  const texturePool = useMemo(() => new ProceduralTexturePool(effectiveQuality, 28), [effectiveQuality]);
  useEffect(() => {
    return () => {
      texturePool.disposeAll();
    };
  }, [texturePool]);

  const [scaleMetrics, setScaleMetrics] = useState<ScaleBarMetrics>({
    label: '2 cm',
    barWidthPx: 84,
    isMicro: false,
  });

  useImperativeHandle(
    ref,
    () => ({
      exportSTL: () => {
        if (!exportGroupRef.current) return;
        void exportObjectToSTL(exportGroupRef.current, `mfc-lab-${config.topology}.stl`);
      },
      exportOBJ: () => {
        if (!exportGroupRef.current) return;
        void exportObjectToOBJ(exportGroupRef.current, `mfc-lab-${config.topology}.obj`);
      },
      resetCamera: () => {
        setInternalResetCount((c) => c + 1);
      },
    }),
    [config.topology]
  );

  const isLight = studioTheme === 'light';
  const bgColor = isLight ? '#e8eff7' : '#0a111e';
  const gridCellColor = isLight ? '#cad8e8' : '#1b2638';
  const gridSectionColor = isLight ? '#9bb4d1' : '#31435c';

  const explodeOverride = showcaseDirector?.explodeAmount;
  const cutawayOverride = showcaseDirector?.cutaway;
  const directorCamPos = showcaseDirector?.cameraPos;
  const directorCamTarget = showcaseDirector?.cameraTarget;

  const { floorY, reactorScale } = useMemo(() => {
    const layout =
      config.topology === 'air-cathode-mfc'
        ? computeAirCathodeLayout(config, cameraPreset, explodeOverride)
        : computeDualChamberLayout(config, cameraPreset, explodeOverride);
    return { floorY: layout.floorY, reactorScale: layout.scale };
  }, [config, cameraPreset, explodeOverride]);

  const cameraPose = useMemo<CameraPose>(() => {
    const base = computeCameraPose(config, cameraPreset, explodeOverride);
    if (directorCamPos || directorCamTarget) {
      return {
        pos: directorCamPos ?? base.pos,
        target: directorCamTarget ?? base.target,
      };
    }
    return base;
  }, [config, cameraPreset, explodeOverride, directorCamPos, directorCamTarget]);

  const shadowLayoutKey = [
    config.topology,
    cameraPreset,
    visualMode,
    config.anodeMaterialId,
    config.geometry.shape,
    config.geometry.widthM,
    config.geometry.heightM,
    config.geometry.depthM,
    config.anodeAreaM2,
    config.cathodeAreaM2,
    config.anodeThicknessM,
    config.gapConvention,
    config.anodeCollectorGeometry,
    config.electrodeSpacingM,
    studioTheme,
    explodeOverride ?? '',
  ].join('|');

  const dprRange: [number, number] =
    effectiveQuality === 'eco' ? [1, 1] : effectiveQuality === 'balanced' ? [1, 1.5] : [1, 2];
  const shadowSize = effectiveQuality === 'balanced' ? 512 : 1024;
  const envResolution = effectiveQuality === 'eco' ? 64 : 128;

  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const hasL2Profile = config.fidelity === 'L2' && snapshot.l2Profile !== null;
  const activeFieldMeta = useMemo(() => {
    if (!hasL2Profile || !snapshot.l2Profile || activeL2Field === 'off') return null;
    return extractL2FieldMeta(snapshot.l2Profile, activeL2Field as ActiveL2FieldKey);
  }, [hasL2Profile, snapshot.l2Profile, activeL2Field]);

  // Accurate top-left badge reflecting L2 1D Porous / L1 / L0 instead of stale hardcoded "65% X_max"
  const fidelityBadgeText = useMemo(() => {
    const fidLabel =
      config.fidelity === 'L2'
        ? isPl
          ? `L2 Porowata 1D (N=${snapshot.l2Profile?.meshNodes ?? 40})`
          : `L2 1D Porous (N=${snapshot.l2Profile?.meshNodes ?? 40})`
        : config.fidelity === 'L0'
          ? isPl
            ? 'L0 Obwód'
            : 'L0 Circuit'
          : isPl
            ? 'L1 Sprzężony'
            : 'L1 Coupled';

    if (snapshot.snapshotKind === 'experiment') {
      const days = snapshot.state.timeS / 86400;
      const prefix = isPl ? `Eksperyment · Dzień ${days.toFixed(1)}` : `Experiment · Day ${days.toFixed(1)}`;
      return `${prefix} · ${fidLabel} (${(snapshot.biofilmCoverage * 100).toFixed(0)}%)`;
    }

    const prefix = isPl ? 'Referencja na żywo' : 'Live Reference';
    if (config.fidelity === 'L0') {
      return `${prefix} · ${fidLabel}`;
    }
    return `${prefix} · ${fidLabel} · ${anodeMat.name}`;
  }, [config.fidelity, snapshot.snapshotKind, snapshot.state.timeS, snapshot.biofilmCoverage, snapshot.l2Profile?.meshNodes, anodeMat.name, isPl]);

  const hideDefaultHud = showcaseDirector?.hideDefaultHud === true;

  return (
    <div className={`studio-scene-root ${isLight ? 'theme-light' : 'theme-dark'}`}>
      {/* Accurate Fidelity & State Top-Left Viewport Badge */}
      {!hideDefaultHud && (
        <div className="studio-top-badge" data-testid="studio-fidelity-badge">
          <span className={`studio-fidelity-dot fidelity-${config.fidelity}`} aria-hidden="true" />
          <span>{fidelityBadgeText}</span>
        </div>
      )}

      {/* Top-Right Compact Graphics Quality Toggle + Honest L0/L1 Field Indicator */}
      {!hideDefaultHud && (
        <div className="studio-topright-hud">
          {!hasL2Profile && (
            <span
              className="studio-l2-unavailable-chip"
              data-testid="l2-field-unavailable-chip"
              title={
                isPl
                  ? 'Przekrój 1D w 3D wymaga modelu L2 (Porowata anoda 1D). L0 i L1 nigdy nie fabrykują gradientów przestrzennych.'
                  : '3D 1D cross-section field requires L2 (1D Porous Anode). L0 and L1 never fabricate spatial gradients.'
              }
            >
              {config.fidelity === 'L2'
                ? isPl
                  ? 'Obliczanie profilu 1D L2…'
                  : 'Computing 1D L2 profile…'
                : isPl
                  ? `Pole 1D: tylko L2 (${config.fidelity})`
                  : `1D Field: L2 only (${config.fidelity})`}
            </span>
          )}
          <div
            className="studio-quality-group"
            role="group"
            aria-label={isPl ? 'Jakość grafiki 3D' : '3D graphics quality'}
            data-testid="graphics-quality-toggle"
          >
            {(
              [
                { id: 'high', label: 'HQ' },
                { id: 'balanced', label: 'Bal' },
                { id: 'eco', label: 'Eco' },
              ] as const
            ).map((q) => (
              <button
                key={q.id}
                type="button"
                className={`studio-quality-btn ${effectiveQuality === q.id ? 'active' : ''}`}
                aria-pressed={effectiveQuality === q.id}
                onClick={() => handleQualityChange(q.id)}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Bottom-Left Stack: Live Computed L2 Field HUD (L2 only!) + Dynamic Physical Scale Bar */}
      {!hideDefaultHud && (
        <div className="studio-bottomleft-stack">
          {hasL2Profile && snapshot.l2Profile && (
            <div className="studio-l2-hud" data-testid="l2-field-hud">
              <div className="studio-l2-header">
                <span className="studio-l2-badge">
                  {isPl ? 'Obliczony profil 1D L2' : '1D Computed L2 Profile'}
                </span>
                <span className="studio-l2-nodes">N={snapshot.l2Profile.meshNodes}</span>
              </div>

              <div
                className="studio-l2-pills"
                role="group"
                aria-label={isPl ? 'Wybór pola L2 1D' : 'L2 1D field selector'}
              >
                {L2_FIELD_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`studio-l2-pill ${activeL2Field === opt.key ? 'active' : ''}`}
                    aria-pressed={activeL2Field === opt.key}
                    data-l2-field={opt.key}
                    onClick={() => setSelectedL2Field(opt.key)}
                  >
                    {opt.key === 'off' && isPl ? 'Wył.' : opt.label}
                  </button>
                ))}
              </div>

              {activeFieldMeta && (
                <div className="studio-l2-colorbar-wrap">
                  <div
                    className="studio-l2-colorbar"
                    style={{ background: buildColormapCssGradient(activeFieldMeta.key) }}
                  />
                  <div className="studio-l2-scale-row">
                    <span>{activeFieldMeta.formatValue(activeFieldMeta.min)}</span>
                    <span className="studio-l2-field-name">
                      {isPl ? activeFieldMeta.titlePl : activeFieldMeta.titleEn} [{activeFieldMeta.unit}]
                    </span>
                    <span>{activeFieldMeta.formatValue(activeFieldMeta.max)}</span>
                  </div>
                  <div className="studio-l2-axis-hint">
                    <span>x=0 ({isPl ? 'kolektor' : 'collector'})</span>
                    <span>
                      x=L<sub>a</sub> ({(config.anodeThicknessM * 1000).toFixed(1)} mm)
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <DimensionScaleHud
            metrics={scaleMetrics}
            anodeThicknessMm={(config.anodeThicknessM ?? 0.0064) * 1000}
            spacingCm={config.electrodeSpacingM * 100}
            biofilmThicknessUm={snapshot.biofilmThicknessUm}
            biofilmCoverage={snapshot.biofilmCoverage}
            locale={activeLocale}
          />
        </div>
      )}

      <Canvas
        shadows={effectiveQuality !== 'eco'}
        dpr={dprRange}
        onCreated={handleCanvasCreated}
        gl={{
          antialias: effectiveQuality !== 'eco',
          preserveDrawingBuffer: true,
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: isLight ? 1.1 : 1.06,
        }}
        camera={{ position: INITIAL_CAMERA_POS, fov: 39 }}
      >
        <color attach="background" args={[bgColor]} />
        <fog attach="fog" args={[bgColor, 11.5, 24]} />

        {/* Calibrated 3-point museum studio lighting so carbon textures never crush to flat black */}
        <ambientLight intensity={isLight ? 0.56 : 0.42} />
        <hemisphereLight
          args={[isLight ? '#f8fbff' : '#cbd5e1', isLight ? '#b8c7d9' : '#1e293b', isLight ? 0.55 : 0.45]}
        />
        <directionalLight
          position={[5.2, 7.8, 5.4]}
          intensity={isLight ? 1.5 : 1.4}
          color="#fffdf8"
          castShadow={effectiveQuality !== 'eco'}
          shadow-mapSize-width={shadowSize}
          shadow-mapSize-height={shadowSize}
          shadow-bias={-0.0004}
        />
        <directionalLight
          position={[-4.8, 4.2, -3.6]}
          intensity={isLight ? 0.65 : 0.58}
          color="#cfe5ff"
        />
        <directionalLight
          position={[0.5, 1.8, 6.2]}
          intensity={isLight ? 0.42 : 0.38}
          color="#e8f1fb"
        />

        {/* Offline procedural HDRI softbox environment (skipped in Eco / SwiftShader for fast CPU rendering) */}
        {effectiveQuality !== 'eco' && (
          <StudioEnvironment theme={studioTheme} resolution={envResolution} />
        )}

        {/* Exportable Parametric Reactor Hardware Group */}
        <group ref={exportGroupRef}>
          {config.topology === 'air-cathode-mfc' ? (
            <AirCathodeAssembly
              config={config}
              snapshot={snapshot}
              cameraPreset={cameraPreset}
              visualMode={visualMode}
              studioTheme={studioTheme}
              selectedPart={selectedPart}
              onSelectPart={onSelectPart}
              texturePool={texturePool}
              quality={effectiveQuality}
              activeL2Field={activeL2Field}
              explodeOverride={explodeOverride}
              cutawayOverride={cutawayOverride}
              reducedMotion={reducedMotion}
            />
          ) : (
            <DualChamberAssembly
              config={config}
              snapshot={snapshot}
              cameraPreset={cameraPreset}
              visualMode={visualMode}
              studioTheme={studioTheme}
              selectedPart={selectedPart}
              onSelectPart={onSelectPart}
              texturePool={texturePool}
              quality={effectiveQuality}
              activeL2Field={activeL2Field}
              explodeOverride={explodeOverride}
              cutawayOverride={cutawayOverride}
              reducedMotion={reducedMotion}
            />
          )}
        </group>

        {/* Optional Wave 2 Showcase Mode 3D annotations/callouts rendered in the exact same <Canvas> */}
        {showcaseDirector?.extraSceneChildren ?? null}

        {/* Studio benchtop calibration grid + contact shadows */}
        <Grid
          position={[0, floorY, 0]}
          args={[20, 20]}
          cellSize={0.5}
          cellThickness={0.55}
          cellColor={gridCellColor}
          sectionSize={2.0}
          sectionThickness={1.0}
          sectionColor={gridSectionColor}
          fadeDistance={16}
          fadeStrength={1.2}
        />
        {effectiveQuality !== 'eco' && (
          <StudioContactShadows floorY={floorY} isLight={isLight} layoutKey={shadowLayoutKey} />
        )}

        <CameraScaleProbe
          reactorScaleUnitsPerM={reactorScale}
          targetVec={cameraPose.target}
          cameraPreset={cameraPreset}
          biofilmThicknessUm={snapshot.biofilmThicknessUm}
          onScaleChange={setScaleMetrics}
        />

        <CameraRig
          pose={cameraPose}
          preset={cameraPreset}
          topology={config.topology}
          resetCounter={resetCounter + internalResetCount}
          autoOrbitSpeed={showcaseDirector?.autoOrbitSpeed ?? 0}
          reducedMotion={reducedMotion}
        />
      </Canvas>
    </div>
  );
});
