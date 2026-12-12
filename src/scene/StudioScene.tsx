import {
  forwardRef,
  memo,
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
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import { exportObjectToOBJ, exportObjectToSTL } from './exporters.ts';
import { AirCathodeAssembly } from './reactors/AirCathodeAssembly.tsx';
import { DualChamberAssembly } from './reactors/DualChamberAssembly.tsx';
import {
  computeAirCathodeLayout,
  computeDualChamberLayout,
} from './reactors/sharedHardware.tsx';
import type {
  CameraPreset,
  ReactorPartId,
  SceneExportHandle,
  SceneVisualMode,
  StudioTheme,
} from './types.ts';

interface StudioSceneProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  resetCounter: number;
}

interface CameraPose {
  pos: [number, number, number];
  target: [number, number, number];
}

/**
 * Computes exact camera pose & OrbitControls target for every preset from the live
 * parametric reactor layout so Microscope view frames the porous anode + biofilm
 * cleanly across both topologies and all spacing/geometry configurations.
 */
function computeCameraPose(config: SimulationConfig, preset: CameraPreset): CameraPose {
  if (config.topology === 'air-cathode-mfc') {
    const layout = computeAirCathodeLayout(config, preset);
    if (preset === 'microscope') {
      const targetX = layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.25 : layout.anodeHalfX + 0.015);
      const gap = Math.max(0.2, layout.cathodeX - layout.anodeX);
      // Aim cleanly through the open cutaway face at a 3/4 macro angle without hitting cathode or wires
      const offsetX = THREE.MathUtils.clamp(gap * 0.42, 0.14, 0.26);
      const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.96, 0.84, 1.18);
      return {
        pos: [targetX + offsetX, 0.08, camZ],
        target: [targetX, 0.02, 0],
      };
    }
    if (preset === 'cutaway') {
      return { pos: [0.2, 0.82, 5.0], target: [0, 0.18, 0] };
    }
    if (preset === 'exploded') {
      return { pos: [2.75, 2.45, 5.85], target: [0, 0.14, 0.1] };
    }
    return { pos: [3.15, 2.35, 4.65], target: [0, 0.12, 0.1] };
  }

  // Dual-Chamber H-Cell
  const layout = computeDualChamberLayout(config, preset);
  if (preset === 'microscope') {
    const targetX = layout.anodeX + (layout.isBrush ? layout.anodeHalfX * 0.25 : layout.anodeHalfX + 0.015);
    // Keep camera on the anode side of the central PEM flange gasket (x <= -0.14)
    const maxOffsetX = Math.max(0.08, -0.14 - targetX);
    const offsetX = Math.min(0.22, maxOffsetX);
    const camZ = THREE.MathUtils.clamp(layout.electrodeSide * 0.98, 0.86, 1.18);
    return {
      pos: [targetX + offsetX, 0.08, camZ],
      target: [targetX, 0.02, 0],
    };
  }
  if (preset === 'cutaway') {
    return { pos: [0.18, 0.82, 5.15], target: [0, 0.16, 0] };
  }
  if (preset === 'exploded') {
    return { pos: [2.8, 2.5, 6.0], target: [0, 0.1, 0.1] };
  }
  return { pos: [3.3, 2.45, 5.05], target: [0, 0.1, 0.1] };
}

function CameraRig({
  pose,
  preset,
  topology,
  resetCounter,
}: {
  pose: CameraPose;
  preset: CameraPreset;
  topology: SimulationConfig['topology'];
  resetCounter: number;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const goalPos = useRef(new THREE.Vector3(...pose.pos));
  const goalTarget = useRef(new THREE.Vector3(...pose.target));
  const animating = useRef(true);

  const [px, py, pz] = pose.pos;
  const [tx, ty, tz] = pose.target;

  // Animate cleanly on preset switch, topology switch, explicit camera reset,
  // or when geometry/spacing shifts the anode while actively in Microscope mode.
  useEffect(() => {
    goalPos.current.set(px, py, pz);
    goalTarget.current.set(tx, ty, tz);
    animating.current = true;
  }, [preset, topology, resetCounter, px, py, pz, tx, ty, tz]);

  useFrame((_, delta) => {
    if (!animating.current) return;
    const controls = controlsRef.current;
    const alpha = Math.min(1, delta * 5.6);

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
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      minDistance={0.55}
      maxDistance={12}
      enableDamping
      onStart={() => {
        animating.current = false;
      }}
    />
  );
}

const INITIAL_CAMERA_POS: [number, number, number] = [3.15, 2.35, 4.65];

/**
 * Memoized offline procedural HDRI softbox environment for realistic acrylic & stainless-steel
 * speculars. Accepts only primitive `theme` so 10 Hz Band 2 playback snapshot updates never
 * recreate <Lightformer> children or trigger redundant 6-face cubemap + PMREM re-bakes.
 */
const StudioEnvironment = memo(function StudioEnvironment({
  theme,
}: {
  theme: StudioTheme;
}) {
  return (
    <Environment resolution={128} frames={1}>
      <Lightformer
        name={`softbox_key_${theme}`}
        form="rect"
        intensity={2.2}
        position={[0, 6, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[10, 6, 1]}
        color="#ffffff"
      />
      <Lightformer
        form="rect"
        intensity={1.4}
        position={[-6, 2, 4]}
        rotation={[0, Math.PI / 3, 0]}
        scale={[6, 4, 1]}
        color="#e0f2fe"
      />
      <Lightformer
        form="rect"
        intensity={1.1}
        position={[6, 3, -3]}
        rotation={[0, -Math.PI / 3, 0]}
        scale={[6, 4, 1]}
        color="#f8fafc"
      />
    </Environment>
  );
});

/**
 * Memoized single-frame contact shadows (`frames={1}`) that re-bake strictly on static
 * structural/layout changes (topology, camera preset, visual mode, electrode/chamber
 * dimensions, or studio theme) — never on per-tick simulation snapshots.
 *
 * Re-rendered in place (instead of remounting via React `key`) so @react-three/drei's
 * internal WebGLRenderTargets are reused with zero GPU texture/FBO leaks while its local
 * frame counter resets cleanly to bake one fresh shadow map after each layout change.
 */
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
  },
  ref
) {
  const exportGroupRef = useRef<THREE.Group>(null);
  const [internalResetCount, setInternalResetCount] = useState(0);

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
  const bgColor = isLight ? '#e9f0f7' : '#0b1220';
  const gridCellColor = isLight ? '#cbd9e8' : '#1e293b';
  const gridSectionColor = isLight ? '#9fb8d4' : '#334155';

  // Compute ground plane Y and active camera pose from the shared parametric layout
  const floorY = useMemo(() => {
    return config.topology === 'air-cathode-mfc'
      ? computeAirCathodeLayout(config, cameraPreset).floorY
      : computeDualChamberLayout(config, cameraPreset).floorY;
  }, [config, cameraPreset]);

  const cameraPose = useMemo(
    () => computeCameraPose(config, cameraPreset),
    [config, cameraPreset]
  );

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
  ].join('|');

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{
        antialias: true,
        preserveDrawingBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: isLight ? 1.08 : 1.0,
      }}
      camera={{ position: INITIAL_CAMERA_POS, fov: 40 }}
    >
      <color attach="background" args={[bgColor]} />
      <fog attach="fog" args={[bgColor, 11, 24]} />

      {/* Balanced scientific studio lighting */}
      <ambientLight intensity={isLight ? 0.62 : 0.4} />
      <directionalLight
        position={[5.5, 8, 5]}
        intensity={isLight ? 1.45 : 1.25}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />
      <directionalLight position={[-4.5, 4, -4]} intensity={isLight ? 0.55 : 0.45} color="#bfdbfe" />

      {/* Offline procedural HDRI softbox environment (memoized on theme to avoid playback PMREM re-bakes) */}
      <StudioEnvironment theme={studioTheme} />

      {/* Exportable Parametric Reactor Hardware Group */}
      <group ref={exportGroupRef}>
        {config.topology === 'air-cathode-mfc' ? (
          <AirCathodeAssembly
            config={config}
            snapshot={snapshot}
            cameraPreset={cameraPreset}
            visualMode={visualMode}
            selectedPart={selectedPart}
            onSelectPart={onSelectPart}
          />
        ) : (
          <DualChamberAssembly
            config={config}
            snapshot={snapshot}
            cameraPreset={cameraPreset}
            visualMode={visualMode}
            selectedPart={selectedPart}
            onSelectPart={onSelectPart}
          />
        )}
      </group>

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
      <StudioContactShadows
        floorY={floorY}
        isLight={isLight}
        layoutKey={shadowLayoutKey}
      />

      <CameraRig
        pose={cameraPose}
        preset={cameraPreset}
        topology={config.topology}
        resetCounter={resetCounter + internalResetCount}
      />
    </Canvas>
  );
});
