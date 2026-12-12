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
  computeDualChamberLayout,
  createSeededRng,
  ExternalResistorAssembly,
  getSelectionMaterialProps,
  GraphiteBrushAnode,
  HollowFramePlate,
  IonTransportStream,
  ReferenceProbeHardware,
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

const NO_RAYCAST = () => null;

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

  const layout = useMemo(
    () => computeDualChamberLayout(config, cameraPreset),
    [config, cameraPreset]
  );

  const {
    isBrush,
    halfCellLenX,
    chamberH,
    chamberZ,
    halfH,
    halfZ,
    baseY,
    leftCenterX,
    rightCenterX,
    outerHalfX,
    anodeSide,
    cathodeSide,
    anodeHalfX,
    anodeX,
    cathodeX,
  } = layout;
  const ionSpan = Math.min(anodeSide, cathodeSide);

  const hideFrontWall = cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6697b0');
    const high = new THREE.Color('#8a683a');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  const anodeChamberSelected = selectedPart === 'anodeChamber';
  const cathodeChamberSelected = selectedPart === 'cathodeChamber';
  const anodeWallStyle = getSelectionMaterialProps(anodeChamberSelected, '#dbe7f2', 'acrylic');
  const anodeEndStyle = getSelectionMaterialProps(anodeChamberSelected, '#e2ecf5', 'acrylic');
  const cathodeWallStyle = getSelectionMaterialProps(cathodeChamberSelected, '#dbe7f2', 'acrylic');
  const cathodeEndStyle = getSelectionMaterialProps(cathodeChamberSelected, '#e2ecf5', 'acrylic');

  const membraneStyle = getSelectionMaterialProps(
    selectedPart === 'membrane',
    membraneMat.color,
    'membrane'
  );
  const anodePlateStyle = getSelectionMaterialProps(
    selectedPart === 'anodeElectrode',
    anodeMat.color,
    'solid'
  );
  const cathodePlateStyle = getSelectionMaterialProps(
    selectedPart === 'cathodeElectrode',
    cathodeMat.color,
    'solid'
  );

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
            color={anodeEndStyle.color}
            emissive={anodeEndStyle.emissive}
            emissiveIntensity={anodeEndStyle.emissiveIntensity}
            transparent
            opacity={anodeChamberSelected ? 0.48 : 0.38}
            roughness={0.08}
            depthWrite={false}
          />
        </mesh>
        {/* Back, Bottom, Top acrylic walls */}
        <mesh position={[0, 0, -halfZ - 0.025]}>
          <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
          <meshPhysicalMaterial
            color={anodeWallStyle.color}
            emissive={anodeWallStyle.emissive}
            emissiveIntensity={anodeWallStyle.emissiveIntensity}
            transparent
            opacity={anodeChamberSelected ? 0.42 : 0.32}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, -halfH - 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial
            color={anodeWallStyle.color}
            emissive={anodeWallStyle.emissive}
            emissiveIntensity={anodeWallStyle.emissiveIntensity}
            transparent
            opacity={anodeChamberSelected ? 0.44 : 0.36}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, halfH + 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial
            color={anodeWallStyle.color}
            emissive={anodeWallStyle.emissive}
            emissiveIntensity={anodeWallStyle.emissiveIntensity}
            transparent
            opacity={anodeChamberSelected ? 0.4 : 0.3}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        {!hideFrontWall && (
          <mesh position={[0, 0, halfZ + 0.025]} raycast={NO_RAYCAST}>
            <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
            <meshPhysicalMaterial
              color={anodeWallStyle.color}
              emissive={anodeWallStyle.emissive}
              emissiveIntensity={anodeWallStyle.emissiveIntensity}
              transparent
              opacity={anodeChamberSelected ? 0.28 : 0.2}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
        {/* Anaerobic anolyte fluid */}
        <mesh position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
          <boxGeometry args={[halfCellLenX - 0.12, chamberH - 0.16, chamberZ - 0.12]} />
          <meshPhysicalMaterial
            color={anolyteColor}
            transparent
            opacity={isMicroscope ? 0.12 : visualMode === 'biofilm' ? 0.22 : 0.42}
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
            color={cathodeEndStyle.color}
            emissive={cathodeEndStyle.emissive}
            emissiveIntensity={cathodeEndStyle.emissiveIntensity}
            transparent
            opacity={cathodeChamberSelected ? 0.48 : 0.38}
            roughness={0.08}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, 0, -halfZ - 0.025]}>
          <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
          <meshPhysicalMaterial
            color={cathodeWallStyle.color}
            emissive={cathodeWallStyle.emissive}
            emissiveIntensity={cathodeWallStyle.emissiveIntensity}
            transparent
            opacity={cathodeChamberSelected ? 0.42 : 0.32}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, -halfH - 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial
            color={cathodeWallStyle.color}
            emissive={cathodeWallStyle.emissive}
            emissiveIntensity={cathodeWallStyle.emissiveIntensity}
            transparent
            opacity={cathodeChamberSelected ? 0.44 : 0.36}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, halfH + 0.025, 0]}>
          <boxGeometry args={[halfCellLenX, 0.05, chamberZ + 0.06]} />
          <meshPhysicalMaterial
            color={cathodeWallStyle.color}
            emissive={cathodeWallStyle.emissive}
            emissiveIntensity={cathodeWallStyle.emissiveIntensity}
            transparent
            opacity={cathodeChamberSelected ? 0.4 : 0.3}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        {!hideFrontWall && (
          <mesh position={[0, 0, halfZ + 0.025]} raycast={NO_RAYCAST}>
            <boxGeometry args={[halfCellLenX, chamberH + 0.04, 0.05]} />
            <meshPhysicalMaterial
              color={cathodeWallStyle.color}
              emissive={cathodeWallStyle.emissive}
              emissiveIntensity={cathodeWallStyle.emissiveIntensity}
              transparent
              opacity={cathodeChamberSelected ? 0.28 : 0.2}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
        {/* Aerobic catholyte fluid */}
        <mesh position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
          <boxGeometry args={[halfCellLenX - 0.12, chamberH - 0.16, chamberZ - 0.12]} />
          <meshPhysicalMaterial
            color="#38bdf8"
            transparent
            opacity={0.25}
            roughness={0.12}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* CENTRAL PEM / CEM / CERAMIC MEMBRANE + HOLLOW EPDM CLAMPING GASKETS */}
      <group
        name="proton_exchange_membrane"
        position={[0, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('membrane');
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[0.042, chamberH - 0.04, chamberZ - 0.04]} />
          <meshPhysicalMaterial
            color={membraneStyle.color}
            emissive={membraneStyle.emissive}
            emissiveIntensity={membraneStyle.emissiveIntensity}
            transparent
            opacity={config.membraneMaterialId === 'membraneless' ? 0.14 : 0.76}
            roughness={0.28}
          />
        </mesh>
        {/* Twin hollow black EPDM flange gaskets */}
        {[-0.044, 0.044].map((gx, idx) => (
          <HollowFramePlate
            key={idx}
            name={`membrane_epdm_gasket_${idx}`}
            position={[gx, 0, 0]}
            outerY={chamberH + 0.2}
            outerZ={chamberZ + 0.2}
            innerY={chamberH - 0.08}
            innerZ={chamberZ - 0.08}
            thicknessX={0.032}
            variant="epdm"
          />
        ))}
      </group>

      {/* ANODE ELECTRODE (supports realistic Graphite Brush OR Porous Carbon Plate) */}
      <group
        name="anode_electrode"
        position={[anodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeElectrode');
        }}
      >
        {isBrush ? (
          <GraphiteBrushAnode
            electrodeSide={anodeSide}
            brushRadius={anodeHalfX}
            halfH={halfH}
            baseColor={anodeMat.color}
            seed={config.seed}
            selected={selectedPart === 'anodeElectrode'}
          />
        ) : (
          <>
            <mesh castShadow>
              <boxGeometry args={[anodeHalfX * 2, anodeSide, anodeSide]} />
              <meshStandardMaterial
                color={anodePlateStyle.color}
                emissive={anodePlateStyle.emissive}
                emissiveIntensity={anodePlateStyle.emissiveIntensity}
                roughness={0.85}
                metalness={0.14}
              />
            </mesh>
            <mesh
              position={[
                config.anodeCollectorGeometry === 'back_plate' ? -anodeHalfX + 0.015 : 0,
                halfH * 0.5 + 0.18,
                0,
              ]}
              castShadow
            >
              <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
              <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
            </mesh>
          </>
        )}
      </group>

      {/* DETERMINISTIC BIOFILM ON ANODE */}
      <BiofilmColonies
        centerX={isBrush ? anodeX : anodeX + anodeHalfX + 0.012}
        widthY={anodeSide}
        widthZ={anodeSide}
        coverage={snapshot.biofilmCoverage}
        seed={config.seed}
        visualMode={visualMode}
        selected={selectedPart === 'biofilm'}
        onSelect={() => onSelectPart('biofilm')}
        shape={isBrush ? 'brush' : 'plate'}
        brushRadius={anodeHalfX}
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
          <boxGeometry args={[0.084, cathodeSide, cathodeSide]} />
          <meshStandardMaterial
            color={cathodePlateStyle.color}
            emissive={cathodePlateStyle.emissive}
            emissiveIntensity={cathodePlateStyle.emissiveIntensity}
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
        position={[leftCenterX - 0.08, halfH + 0.14, -halfZ * 0.42]}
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
        startX={anodeX + anodeHalfX + 0.06}
        endX={cathodeX - 0.12}
        spanY={ionSpan}
        spanZ={ionSpan}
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
