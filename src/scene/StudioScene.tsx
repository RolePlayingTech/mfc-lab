import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import { exportObjectToOBJ, exportObjectToSTL } from './exporters.ts';
import { AirCathodeAssembly } from './reactors/AirCathodeAssembly.tsx';
import { DualChamberAssembly } from './reactors/DualChamberAssembly.tsx';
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

const CAMERA_TARGETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: { pos: [3.2, 2.45, 4.7], target: [0, 0.12, 0.1] },
  cutaway: { pos: [0.22, 0.85, 4.85], target: [0, 0.12, 0] },
  exploded: { pos: [2.7, 2.5, 5.85], target: [0, 0.12, 0.1] },
  microscope: { pos: [-0.35, 0.18, 1.38], target: [-0.45, 0.0, 0] },
};

function CameraRig({
  preset,
  resetCounter,
}: {
  preset: CameraPreset;
  resetCounter: number;
}) {
  const { camera } = useThree();
  const goalPos = useRef(new THREE.Vector3(...CAMERA_TARGETS.overview.pos));
  const animating = useRef(true);

  useEffect(() => {
    const cfg = CAMERA_TARGETS[preset];
    goalPos.current.set(...cfg.pos);
    animating.current = true;
  }, [preset, resetCounter]);

  useFrame((_, delta) => {
    if (!animating.current) return;
    const alpha = Math.min(1, delta * 5.2);
    camera.position.lerp(goalPos.current, alpha);
    if (camera.position.distanceTo(goalPos.current) < 0.015) {
      camera.position.copy(goalPos.current);
      animating.current = false;
    }
  });

  const target = CAMERA_TARGETS[preset].target;
  return (
    <OrbitControls
      makeDefault
      target={target}
      minDistance={0.95}
      maxDistance={12}
      enableDamping
      onStart={() => {
        animating.current = false;
      }}
    />
  );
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
  },
  ref
) {
  const exportGroupRef = useRef<THREE.Group>(null);
  const internalResetRef = useRef(0);

  useImperativeHandle(
    ref,
    () => ({
      exportSTL: () => {
        if (!exportGroupRef.current) return;
        exportObjectToSTL(exportGroupRef.current, `mfc-lab-${config.topology}.stl`);
      },
      exportOBJ: () => {
        if (!exportGroupRef.current) return;
        exportObjectToOBJ(exportGroupRef.current, `mfc-lab-${config.topology}.obj`);
      },
      resetCamera: () => {
        internalResetRef.current += 1;
      },
    }),
    [config.topology]
  );

  const isLight = studioTheme === 'light';
  const bgColor = isLight ? '#e9f0f7' : '#0b1220';
  const gridCellColor = isLight ? '#cbd9e8' : '#1e293b';
  const gridSectionColor = isLight ? '#9fb8d4' : '#334155';

  // Ground plane Y aligns neatly under the reactor baseplate
  const scale = config.topology === 'air-cathode-mfc' ? 20 : 18;
  const chamberH = THREE.MathUtils.clamp(config.geometry.heightM * scale, 1.0, 2.2);
  const floorY = -chamberH * 0.5 - 0.245;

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
      camera={{ position: CAMERA_TARGETS.overview.pos, fov: 40 }}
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

      {/* Offline procedural HDRI softbox environment for realistic acrylic & stainless steel speculars */}
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={2.2} position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[10, 6, 1]} color="#ffffff" />
        <Lightformer form="rect" intensity={1.4} position={[-6, 2, 4]} rotation={[0, Math.PI / 3, 0]} scale={[6, 4, 1]} color="#e0f2fe" />
        <Lightformer form="rect" intensity={1.1} position={[6, 3, -3]} rotation={[0, -Math.PI / 3, 0]} scale={[6, 4, 1]} color="#f8fafc" />
      </Environment>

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
      <ContactShadows
        position={[0, floorY + 0.004, 0.2]}
        opacity={isLight ? 0.34 : 0.48}
        scale={11}
        blur={2.1}
        far={4.5}
      />

      <CameraRig preset={cameraPreset} resetCounter={resetCounter} />
    </Canvas>
  );
});
