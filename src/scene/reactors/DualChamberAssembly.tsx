import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
} from '../../data/catalogs/materials.ts';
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

interface DualChamberAssemblyProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
}

const SCALE = 18;

/** Rising dissolved O2 aeration micro-bubbles strictly inside the aerobic cathode chamber */
function CathodeAerationBubbles({
  centerX,
  spanX,
  spanY,
  spanZ,
  active,
  seed,
}: {
  centerX: number;
  spanX: number;
  spanY: number;
  spanZ: number;
  active: boolean;
  seed: number;
}) {
  const count = 18;
  const ref = useRef<THREE.InstancedMesh>(null);
  const phase = useRef(0);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const bubbles = useMemo(() => {
    const rng = createSeededRng(seed + 9091);
    return Array.from({ length: count }, (_, i) => ({
      offset: i / count,
      x: (rng() - 0.5) * spanX * 0.6,
      z: (rng() - 0.5) * spanZ * 0.6,
      r: 0.02 + rng() * 0.022,
    }));
  }, [seed, spanX, spanZ]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (active) {
      phase.current = (phase.current + delta * 0.3) % 1;
    }
    for (let i = 0; i < count; i++) {
      if (!active) {
        scratch.scale.setScalar(0.0001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const b = bubbles[i];
      const u = (b.offset + phase.current) % 1;
      const y = -spanY * 0.42 + u * spanY * 0.84;
      scratch.position.set(centerX + b.x + Math.sin(u * Math.PI * 3 + i) * 0.025, y, b.z);
      scratch.scale.setScalar(b.r / 0.025);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} name="cathode_aeration_bubbles" args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.026, 10, 10]} />
      <meshStandardMaterial color="#7dd3fc" transparent opacity={0.78} roughness={0.15} />
    </instancedMesh>
  );
}

export function DualChamberAssembly({
  config,
  snapshot,
  cameraPreset,
  visualMode,
  selectedPart,
  onSelectPart,
}: DualChamberAssemblyProps) {
  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const membraneMat = getMembraneMaterial(config.membraneMaterialId);

  const explode = cameraPreset === 'exploded' ? 0.52 : 0;
  const cutaway = cameraPreset === 'cutaway';

  // Parametric chamber dimensions per half-cell
  const halfCellLenX = THREE.MathUtils.clamp(config.geometry.depthM * SCALE, 0.95, 1.85);
  const chamberH = THREE.MathUtils.clamp(config.geometry.heightM * SCALE, 1.0, 2.0);
  const chamberZ = THREE.MathUtils.clamp(config.geometry.widthM * SCALE, 1.0, 2.0);
  const bridgeGap = THREE.MathUtils.clamp(config.electrodeSpacingM * SCALE * 0.32, 0.14, 0.45);

  const halfH = chamberH * 0.5;
  const halfZ = chamberZ * 0.5;
  const baseY = -halfH - 0.14;

  const leftCenterX = -(halfCellLenX * 0.5 + bridgeGap * 0.5 + explode);
  const rightCenterX = +(halfCellLenX * 0.5 + bridgeGap * 0.5 + explode);
  const outerHalfX = Math.abs(rightCenterX) + halfCellLenX * 0.5;

  const electrodeSide = THREE.MathUtils.clamp(
    Math.sqrt(config.electrodeAreaM2) * SCALE,
    0.45,
    Math.min(chamberH, chamberZ) * 0.74
  );

  // Electrode X positions honor spacing around the central membrane
  const halfSpacing = THREE.MathUtils.clamp(config.electrodeSpacingM * SCALE * 0.5, 0.25, outerHalfX - 0.22);
  const anodeX = -halfSpacing - explode * 0.7;
  const cathodeX = halfSpacing + explode * 0.7;

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6697b0');
    const high = new THREE.Color('#8a683a');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  return (
    <group name="dual_chamber_hcell_reactor">
      {/* Matte black anodized laboratory baseplate */}
      <mesh position={[0, baseY - 0.05, 0.25]} receiveShadow castShadow name="lab_baseplate">
        <boxGeometry args={[outerHalfX * 2 + 1.5, 0.1, chamberZ + 1.65]} />
        <meshStandardMaterial color="#181b20" roughness={0.62} metalness={0.18} />
      </mesh>

      {/* Four stainless-steel threaded tie rods + hex nuts clamping both chambers & membrane */}
      <TieRodFrame
        halfX={outerHalfX + 0.06}
        halfY={halfH + 0.06}
        halfZ={halfZ + 0.06}
        selected={selectedPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
      />

      {/* LEFT ANODE CHAMBER (Anaerobic Wastewater) */}
      <group
        name="anode_chamber"
        position={[leftCenterX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
      >
        {/* Outer left acrylic plate */}
        <mesh position={[-halfCellLenX * 0.5 - 0.05, 0, 0]} castShadow>
          <boxGeometry args={[0.1, chamberH + 0.24, chamberZ + 0.24]} />
          <meshPhysicalMaterial
            color={selectTint(selectedPart, 'anodeChamber', '#e2ecf5')}
            transparent
            opacity={0.42}
            roughness={0.08}
            depthWrite={false}
          />
        </mesh>
        {/* Back, Bottom, Top acrylic walls */}
        <mesh position={[0, 0, -halfZ - 0.025]}>
          <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.34} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, -halfH - 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.38} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, halfH + 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.32} roughness={0.1} depthWrite={false} />
        </mesh>
        {!cutaway && (
          <mesh position={[0, 0, halfZ + 0.025]}>
            <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
            <meshPhysicalMaterial
              color={selectTint(selectedPart, 'anodeChamber', '#e5eff8')}
              transparent
              opacity={0.22}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
        {/* Anaerobic anolyte fluid */}
        <mesh position={[0, -0.04, 0]}>
          <boxGeometry args={[halfCellLenX - 0.1, chamberH - 0.16, chamberZ - 0.1]} />
          <meshPhysicalMaterial
            color={anolyteColor}
            transparent
            opacity={visualMode === 'biofilm' ? 0.24 : 0.46}
            roughness={0.14}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* RIGHT CATHODE CHAMBER (Aerobic Catholyte) */}
      <group
        name="cathode_chamber"
        position={[rightCenterX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeChamber');
        }}
      >
        <mesh position={[halfCellLenX * 0.5 + 0.05, 0, 0]} castShadow>
          <boxGeometry args={[0.1, chamberH + 0.24, chamberZ + 0.24]} />
          <meshPhysicalMaterial
            color={selectTint(selectedPart, 'cathodeChamber', '#e2ecf5')}
            transparent
            opacity={0.42}
            roughness={0.08}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, 0, -halfZ - 0.025]}>
          <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.34} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, -halfH - 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.38} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, halfH + 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial color="#dbe7f2" transparent opacity={0.32} roughness={0.1} depthWrite={false} />
        </mesh>
        {!cutaway && (
          <mesh position={[0, 0, halfZ + 0.025]}>
            <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
            <meshPhysicalMaterial
              color={selectTint(selectedPart, 'cathodeChamber', '#e5eff8')}
              transparent
              opacity={0.22}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
        {/* Aerobic catholyte fluid */}
        <mesh position={[0, -0.04, 0]}>
          <boxGeometry args={[halfCellLenX - 0.1, chamberH - 0.16, chamberZ - 0.1]} />
          <meshPhysicalMaterial
            color="#38bdf8"
            transparent
            opacity={0.26}
            roughness={0.12}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* CENTRAL PEM / CEM / CERAMIC MEMBRANE + EPDM CLAMPING GASKETS */}
      <group
        name="proton_exchange_membrane"
        position={[0, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('membrane');
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.045, chamberH - 0.04, chamberZ - 0.04]} />
          <meshPhysicalMaterial
            color={selectTint(selectedPart, 'membrane', membraneMat.color)}
            transparent
            opacity={config.membraneMaterialId === 'membraneless' ? 0.14 : 0.76}
            roughness={0.28}
          />
        </mesh>
        {/* Twin black EPDM flange gaskets */}
        {[-0.045, 0.045].map((gx, idx) => (
          <group key={idx} position={[gx, 0, 0]}>
            <mesh position={[0, halfH + 0.03, 0]}>
              <boxGeometry args={[0.035, 0.12, chamberZ + 0.22]} />
              <meshStandardMaterial color="#18181b" roughness={0.82} />
            </mesh>
            <mesh position={[0, -halfH - 0.03, 0]}>
              <boxGeometry args={[0.035, 0.12, chamberZ + 0.22]} />
              <meshStandardMaterial color="#18181b" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0, halfZ + 0.05]}>
              <boxGeometry args={[0.035, chamberH + 0.1, 0.12]} />
              <meshStandardMaterial color="#18181b" roughness={0.82} />
            </mesh>
            <mesh position={[0, 0, -halfZ - 0.05]}>
              <boxGeometry args={[0.035, chamberH + 0.1, 0.12]} />
              <meshStandardMaterial color="#18181b" roughness={0.82} />
            </mesh>
          </group>
        ))}
      </group>

      {/* ANODE ELECTRODE */}
      <group
        name="anode_electrode"
        position={[anodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeElectrode');
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.085, electrodeSide, electrodeSide]} />
          <meshStandardMaterial
            color={selectTint(selectedPart, 'anodeElectrode', anodeMat.color)}
            roughness={0.85}
            metalness={0.14}
          />
        </mesh>
        <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
          <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
          <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
        </mesh>
      </group>

      {/* DETERMINISTIC BIOFILM ON ANODE */}
      <BiofilmColonies
        centerX={anodeX + 0.055}
        widthY={electrodeSide}
        widthZ={electrodeSide}
        coverage={snapshot.biofilmCoverage}
        seed={config.seed}
        visualMode={visualMode}
        selected={selectedPart === 'biofilm'}
        onSelect={() => onSelectPart('biofilm')}
      />

      {/* CATHODE ELECTRODE */}
      <group
        name="cathode_electrode"
        position={[cathodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeElectrode');
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.085, electrodeSide, electrodeSide]} />
          <meshStandardMaterial
            color={selectTint(selectedPart, 'cathodeElectrode', cathodeMat.color)}
            roughness={0.42}
            metalness={0.5}
          />
        </mesh>
        <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
          <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
          <meshStandardMaterial color="#b45309" metalness={0.82} roughness={0.26} />
        </mesh>
      </group>

      {/* Reference Probe on Anode Chamber */}
      <ReferenceProbeHardware
        position={[leftCenterX - 0.12, halfH + 0.14, -0.18]}
        selected={selectedPart === 'referenceProbe'}
        onSelect={() => onSelectPart('referenceProbe')}
      />

      {/* Silicone Inlet & Effluent Tubing */}
      <SiliconeTubingPort
        portPosition={[leftCenterX - halfCellLenX * 0.5 - 0.14, 0.04, 0.1]}
        outletDirection={-1}
        baseY={baseY}
        flowRateM3PerS={config.flowRateM3PerS}
        visualMode={visualMode}
        selected={selectedPart === 'tubing'}
        onSelect={() => onSelectPart('tubing')}
      />
      <SiliconeTubingPort
        portPosition={[rightCenterX + halfCellLenX * 0.5 + 0.14, 0.04, -0.08]}
        outletDirection={1}
        baseY={baseY}
        flowRateM3PerS={config.flowRateM3PerS}
        visualMode={visualMode}
        selected={selectedPart === 'tubing'}
        onSelect={() => onSelectPart('tubing')}
      />

      {/* External PCB Resistor + Red/Black Wires + Electron Flow */}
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

      {/* Schematic Ion Transport across Membrane */}
      <IonTransportStream
        startX={anodeX + 0.12}
        endX={cathodeX - 0.12}
        spanY={electrodeSide}
        spanZ={electrodeSide}
        currentA={snapshot.outputs.currentA}
        visualMode={visualMode}
        seed={config.seed}
      />

      {/* Aerobic Cathode Sparging O2 Bubbles */}
      <CathodeAerationBubbles
        centerX={rightCenterX}
        spanX={halfCellLenX * 0.72}
        spanY={chamberH}
        spanZ={chamberZ * 0.72}
        active={visualMode === 'flow'}
        seed={config.seed}
      />
    </group>
  );
}
