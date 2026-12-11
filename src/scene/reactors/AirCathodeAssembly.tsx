import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAnodeMaterial, getCathodeMaterial } from '../../data/catalogs/materials.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import type { CameraPreset, ReactorPartId, SceneVisualMode } from '../types.ts';
import {
  BiofilmColonies,
  createSeededRng,
  ExternalResistorAssembly,
  IonTransportStream,
  ReferenceProbeHardware,
  selectTint,
  SiliconeTubingPort,
  TieRodFrame,
} from './sharedHardware.tsx';

interface ReactorAssemblyProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
}

const SCALE = 20; // 1 m -> 20 scene units (0.08 m = 1.6 units)

/** Ambient O2 molecules approaching the exterior face of the air-cathode (never inside anode) */
function AmbientOxygenCloud({
  faceX,
  spanY,
  spanZ,
  active,
  seed,
}: {
  faceX: number;
  spanY: number;
  spanZ: number;
  active: boolean;
  seed: number;
}) {
  const count = 16;
  const ref = useRef<THREE.InstancedMesh>(null);
  const phase = useRef(0);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const items = useMemo(() => {
    const rng = createSeededRng(seed + 4242);
    return Array.from({ length: count }, (_, i) => ({
      offset: i / count,
      y: (rng() - 0.5) * spanY * 0.72,
      z: (rng() - 0.5) * spanZ * 0.72,
    }));
  }, [seed, spanY, spanZ]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (active) {
      phase.current = (phase.current + delta * 0.25) % 1;
    }
    for (let i = 0; i < count; i++) {
      if (!active) {
        scratch.scale.setScalar(0.0001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const it = items[i];
      const u = (it.offset + phase.current) % 1;
      const x = faceX + 0.45 * (1 - u) + 0.06;
      scratch.position.set(x, it.y + Math.cos(u * Math.PI * 2 + i) * 0.03, it.z);
      scratch.scale.setScalar(0.85 + 0.25 * Math.sin(u * Math.PI));
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} name="ambient_oxygen_markers" args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.032, 10, 10]} />
      <meshStandardMaterial color="#38bdf8" transparent opacity={0.8} roughness={0.2} />
    </instancedMesh>
  );
}

export function AirCathodeAssembly({
  config,
  snapshot,
  cameraPreset,
  visualMode,
  selectedPart,
  onSelectPart,
}: ReactorAssemblyProps) {
  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);

  const explode = cameraPreset === 'exploded' ? 0.48 : 0;
  const cutaway = cameraPreset === 'cutaway';

  // Parametric physical dimensions clamped to readable studio scale
  const chamberLenX = THREE.MathUtils.clamp(
    Math.max(config.geometry.depthM, config.electrodeSpacingM + 0.025) * SCALE,
    1.1,
    2.5
  );
  const chamberH = THREE.MathUtils.clamp(config.geometry.heightM * SCALE, 1.0, 2.2);
  const chamberZ = THREE.MathUtils.clamp(config.geometry.widthM * SCALE, 1.0, 2.2);
  const spacingScene = THREE.MathUtils.clamp(config.electrodeSpacingM * SCALE, 0.28, chamberLenX - 0.28);

  const halfX = chamberLenX * 0.5;
  const halfH = chamberH * 0.5;
  const halfZ = chamberZ * 0.5;
  const baseY = -halfH - 0.14;

  // Electrode positions along X inside the single chamber
  const cathodeX = halfX - 0.06 + explode * 0.9;
  const anodeX = Math.max(-halfX + 0.24, cathodeX - spacingScene - explode * 0.9) - explode * 0.45;

  // Electrode height/width scaled from projected electrode area
  const electrodeSide = THREE.MathUtils.clamp(Math.sqrt(config.electrodeAreaM2) * SCALE, 0.45, Math.min(chamberH, chamberZ) * 0.78);

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6b9bb3');
    const high = new THREE.Color('#8c6b3f');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  const isBrush = config.anodeMaterialId === 'graphite-brush';
  const baseWidthX = chamberLenX + 1.5 + explode * 1.6;
  const baseDepthZ = chamberZ + 1.65;

  return (
    <group name="air_cathode_mfc_reactor">
      {/* Matte black anodized laboratory baseplate */}
      <mesh position={[0, baseY - 0.05, 0.25]} receiveShadow castShadow name="lab_baseplate">
        <boxGeometry args={[baseWidthX, 0.1, baseDepthZ]} />
        <meshStandardMaterial color="#181b20" roughness={0.62} metalness={0.18} />
      </mesh>

      {/* Four stainless-steel threaded tie rods + hex nuts clamping the acrylic reactor */}
      <TieRodFrame
        halfX={halfX + explode * 0.6}
        halfY={halfH + 0.06}
        halfZ={halfZ + 0.06}
        selected={selectedPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
      />

      {/* Left acrylic endplate + black EPDM gasket */}
      <group position={[-halfX - 0.08 - explode * 0.9, 0, 0]}>
        <mesh
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('anodeChamber');
          }}
        >
          <boxGeometry args={[0.12, chamberH + 0.28, chamberZ + 0.28]} />
          <meshPhysicalMaterial
            color={selectTint(selectedPart, 'anodeChamber', '#e2ecf5')}
            transparent
            opacity={0.42}
            roughness={0.08}
            metalness={0.05}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0.065, 0, 0]}>
          <boxGeometry args={[0.025, chamberH + 0.04, chamberZ + 0.04]} />
          <meshStandardMaterial color="#18181b" roughness={0.8} />
        </mesh>
      </group>

      {/* Main acrylic body walls (back, bottom, top; front hidden in cutaway mode) */}
      <group
        name="anode_chamber_walls"
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
      >
        {/* Back wall */}
        <mesh position={[0, 0, -halfZ - 0.03]}>
          <boxGeometry args={[chamberLenX, chamberH + 0.06, 0.06]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.34} roughness={0.1} depthWrite={false} />
        </mesh>
        {/* Bottom & top walls */}
        <mesh position={[0, -halfH - 0.03, 0]}>
          <boxGeometry args={[chamberLenX, 0.06, chamberZ + 0.08]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.38} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, halfH + 0.03, 0]}>
          <boxGeometry args={[chamberLenX, 0.06, chamberZ + 0.08]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.32} roughness={0.1} depthWrite={false} />
        </mesh>
        {/* Front wall (omitted cleanly in cutaway mode) */}
        {!cutaway && (
          <mesh position={[0, 0, halfZ + 0.03]}>
            <boxGeometry args={[chamberLenX, chamberH + 0.06, 0.06]} />
            <meshPhysicalMaterial
              color={selectTint(selectedPart, 'anodeChamber', '#e5eff8')}
              transparent
              opacity={0.22}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>

      {/* Anaerobic wastewater anolyte volume */}
      <mesh
        name="anolyte_fluid"
        position={[0, -0.04, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
      >
        <boxGeometry args={[chamberLenX - 0.14, chamberH - 0.16, chamberZ - 0.12]} />
        <meshPhysicalMaterial
          color={anolyteColor}
          transparent
          opacity={visualMode === 'biofilm' ? 0.24 : 0.44}
          roughness={0.14}
          depthWrite={false}
        />
      </mesh>

      {/* Anode Electrode (Graphite Brush or Porous Carbon Cloth/Plate) */}
      <group
        name="anode_electrode"
        position={[anodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeElectrode');
        }}
      >
        {isBrush ? (
          <group>
            {/* Titanium twisted core wire */}
            <mesh castShadow>
              <cylinderGeometry args={[0.025, 0.025, electrodeSide + 0.48, 12]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.25} />
            </mesh>
            {/* Carbon-fiber radial brush segments */}
            {Array.from({ length: 14 }, (_, idx) => {
              const y = ((idx / 13) - 0.5) * electrodeSide * 0.92;
              return (
                <mesh key={idx} position={[0, y, 0]} castShadow>
                  <cylinderGeometry args={[0.16, 0.16, 0.055, 16]} />
                  <meshStandardMaterial
                    color={selectTint(selectedPart, 'anodeElectrode', anodeMat.color)}
                    roughness={0.9}
                    metalness={0.12}
                  />
                </mesh>
              );
            })}
          </group>
        ) : (
          <mesh castShadow>
            <boxGeometry args={[0.08, electrodeSide, electrodeSide]} />
            <meshStandardMaterial
              color={selectTint(selectedPart, 'anodeElectrode', anodeMat.color)}
              roughness={0.84}
              metalness={0.14}
            />
          </mesh>
        )}
        {/* Current collector stem extending through top acrylic plate */}
        <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
          <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
          <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
        </mesh>
      </group>

      {/* Deterministic Seeded Electrogenic Biofilm on Anode */}
      <BiofilmColonies
        centerX={anodeX + (isBrush ? 0.12 : 0.055)}
        widthY={electrodeSide}
        widthZ={electrodeSide}
        coverage={snapshot.biofilmCoverage}
        seed={config.seed}
        visualMode={visualMode}
        selected={selectedPart === 'biofilm'}
        onSelect={() => onSelectPart('biofilm')}
      />

      {/* Open-Air Cathode Assembly (Catalyst layer + PTFE GDL + Black Gasket Window Frame) */}
      <group
        name="air_cathode_assembly"
        position={[cathodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeElectrode');
        }}
      >
        {/* Inner catalyst layer facing electrolyte */}
        <mesh position={[-0.02, 0, 0]} castShadow>
          <boxGeometry args={[0.05, electrodeSide, electrodeSide]} />
          <meshStandardMaterial
            color={selectTint(selectedPart, 'cathodeElectrode', cathodeMat.color)}
            roughness={0.45}
            metalness={0.48}
          />
        </mesh>
        {/* Outer PTFE gas-diffusion layer (white/silver mesh exposed to ambient air) */}
        <mesh position={[0.03, 0, 0]}>
          <boxGeometry args={[0.035, electrodeSide + 0.08, electrodeSide + 0.08]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.6} metalness={0.25} />
        </mesh>
        {/* Cathode titanium collector tab extending upward */}
        <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
          <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
          <meshStandardMaterial color="#b45309" metalness={0.82} roughness={0.28} />
        </mesh>

        {/* Clamping acrylic window frame with open air aperture */}
        <group
          position={[0.12, 0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('airCathodeWindow');
          }}
        >
          {/* Top/Bottom/Front/Back bars forming open-air window */}
          <mesh position={[0, (chamberH + electrodeSide) * 0.25 + 0.04, 0]}>
            <boxGeometry args={[0.12, (chamberH - electrodeSide) * 0.5 + 0.22, chamberZ + 0.28]} />
            <meshPhysicalMaterial
              color={selectTint(selectedPart, 'airCathodeWindow', '#d8e4f0')}
              transparent
              opacity={0.48}
              roughness={0.1}
            />
          </mesh>
          <mesh position={[0, -(chamberH + electrodeSide) * 0.25 - 0.04, 0]}>
            <boxGeometry args={[0.12, (chamberH - electrodeSide) * 0.5 + 0.22, chamberZ + 0.28]} />
            <meshPhysicalMaterial
              color={selectTint(selectedPart, 'airCathodeWindow', '#d8e4f0')}
              transparent
              opacity={0.48}
              roughness={0.1}
            />
          </mesh>
          <mesh position={[0, 0, (chamberZ + electrodeSide) * 0.25 + 0.04]}>
            <boxGeometry args={[0.12, electrodeSide + 0.06, (chamberZ - electrodeSide) * 0.5 + 0.22]} />
            <meshPhysicalMaterial color="#d8e4f0" transparent opacity={0.48} roughness={0.1} />
          </mesh>
          <mesh position={[0, 0, -(chamberZ + electrodeSide) * 0.25 - 0.04]}>
            <boxGeometry args={[0.12, electrodeSide + 0.06, (chamberZ - electrodeSide) * 0.5 + 0.22]} />
            <meshPhysicalMaterial color="#d8e4f0" transparent opacity={0.48} roughness={0.1} />
          </mesh>
          {/* Black EPDM window gasket */}
          <mesh position={[-0.065, 0, 0]}>
            <boxGeometry args={[0.02, electrodeSide + 0.14, electrodeSide + 0.14]} />
            <meshStandardMaterial color="#18181b" roughness={0.85} wireframe={false} />
          </mesh>
        </group>
      </group>

      {/* Reference electrode probe + top sampling septum plug */}
      <ReferenceProbeHardware
        position={[-0.12, halfH + 0.14, -0.18]}
        selected={selectedPart === 'referenceProbe'}
        onSelect={() => onSelectPart('referenceProbe')}
      />
      <mesh position={[0.28, halfH + 0.09, -0.2]} castShadow>
        <cylinderGeometry args={[0.075, 0.07, 0.1, 14]} />
        <meshStandardMaterial color="#27272a" roughness={0.7} />
      </mesh>

      {/* Silicone feed tubing port on the left acrylic endplate */}
      <SiliconeTubingPort
        portPosition={[-halfX - 0.16 - explode * 0.9, 0.05, 0.08]}
        outletDirection={-1}
        baseY={baseY}
        flowRateM3PerS={config.flowRateM3PerS}
        visualMode={visualMode}
        selected={selectedPart === 'tubing'}
        onSelect={() => onSelectPart('tubing')}
      />

      {/* External circuit PCB resistor block + red/black wires + wire-bound electrons */}
      <ExternalResistorAssembly
        anodeLeadTop={[anodeX, halfH + 0.28, 0]}
        cathodeLeadTop={[cathodeX, halfH + 0.28, 0]}
        baseY={baseY}
        frontZ={halfZ}
        currentA={snapshot.outputs.currentA}
        visualMode={visualMode}
        selected={selectedPart === 'externalCircuit'}
        onSelect={() => onSelectPart('externalCircuit')}
      />

      {/* Schematic internal ion stream (anode -> air-cathode) */}
      <IonTransportStream
        startX={anodeX + 0.14}
        endX={cathodeX - 0.08}
        spanY={electrodeSide}
        spanZ={electrodeSide}
        currentA={snapshot.outputs.currentA}
        visualMode={visualMode}
        seed={config.seed}
      />

      {/* Ambient O2 markers approaching ONLY the outer air-breathing cathode face */}
      <AmbientOxygenCloud
        faceX={cathodeX + 0.16}
        spanY={electrodeSide}
        spanZ={electrodeSide}
        active={visualMode === 'flow'}
        seed={config.seed}
      />
    </group>
  );
}
