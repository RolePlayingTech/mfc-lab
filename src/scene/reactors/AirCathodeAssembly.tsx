import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getAnodeMaterial, getCathodeMaterial, getGdl } from '../../data/catalogs/materials.ts';
import { resolveResearchOverrides } from '../../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import type { CameraPreset, ReactorPartId, SceneVisualMode } from '../types.ts';
import {
  BiofilmColonies,
  computeAirCathodeLayout,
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

interface ReactorAssemblyProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  cameraPreset: CameraPreset;
  visualMode: SceneVisualMode;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
}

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

const NO_RAYCAST = () => null;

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
  const gdl = getGdl(config.gdlId);
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const effectiveSw = overrides.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12;

  const layout = useMemo(
    () => computeAirCathodeLayout(config, cameraPreset),
    [config, cameraPreset]
  );

  const {
    explode,
    isBrush,
    chamberLenX,
    chamberH,
    chamberZ,
    halfX,
    halfH,
    halfZ,
    baseY,
    anodeSide,
    cathodeSide,
    anodeHalfX,
    anodeX,
    cathodeX,
    baseWidthX,
    baseDepthZ,
  } = layout;

  const hideFrontWall = cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6b9bb3');
    const high = new THREE.Color('#8c6b3f');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  const chamberSelected = selectedPart === 'anodeChamber';
  const chamberWallStyle = getSelectionMaterialProps(chamberSelected, '#dbe7f2', 'acrylic');
  const chamberEndStyle = getSelectionMaterialProps(chamberSelected, '#e2ecf5', 'acrylic');
  const anodePlateStyle = getSelectionMaterialProps(
    selectedPart === 'anodeElectrode',
    anodeMat.color,
    'solid'
  );
  const cathodeSelected = selectedPart === 'cathodeElectrode';
  const cathodeStyle = getSelectionMaterialProps(cathodeSelected, cathodeMat.color, 'solid');
  const gdlBaseColor =
    effectiveSw >= 0.65
      ? '#64748b'
      : gdl.architecture === 'bare-cloth'
        ? '#3f3f46'
        : gdl.architecture === 'rolled-ac-mesh'
          ? '#94a3b8'
          : gdl.ptfeDiffusionLayers >= 6
            ? '#f1f5f9'
            : '#e2e8f0';
  const ptfeStyle = getSelectionMaterialProps(cathodeSelected, gdlBaseColor, 'solid');

  // Keep top reference probe & sampling septum strictly inside the top acrylic plate
  const probeX = THREE.MathUtils.clamp((anodeX + cathodeX) * 0.5 - 0.12, -halfX + 0.2, halfX - 0.28);
  const septumX = THREE.MathUtils.clamp(probeX + 0.34, -halfX + 0.24, halfX - 0.22);
  const topPortZ = -halfZ * 0.42;

  // Exposed stainless mesh collector filaments across the open-air PTFE diffusion face
  const meshOffsets = [-0.32, -0.11, 0.11, 0.32];
  const gdlBackingSide = Math.min(Math.min(chamberH, chamberZ) - 0.04, cathodeSide + 0.06);
  const windowInner = THREE.MathUtils.clamp(cathodeSide - 0.06, 0.24, Math.min(chamberH, chamberZ) * 0.74);
  const ionSpan = Math.min(anodeSide, cathodeSide);

  return (
    <group name="air_cathode_mfc_reactor">
      {/* Matte black anodized laboratory baseplate */}
      <mesh position={[0, baseY - 0.05, 0.25]} receiveShadow castShadow name="lab_baseplate">
        <boxGeometry args={[baseWidthX, 0.1, baseDepthZ]} />
        <meshStandardMaterial color="#181b20" roughness={0.62} metalness={0.18} />
      </mesh>

      {/* Four stainless-steel threaded tie rods + hex nuts clamping the acrylic reactor */}
      <TieRodFrame
        halfX={halfX + explode * 0.65}
        halfY={halfH + 0.06}
        halfZ={halfZ + 0.06}
        selected={selectedPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
      />

      {/* Left clear acrylic endplate + hollow perimeter EPDM rubber gasket */}
      <group position={[-halfX - 0.08 - explode * 0.85, 0, 0]}>
        <mesh
          name="left_acrylic_endplate"
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('anodeChamber');
          }}
        >
          <boxGeometry args={[0.12, chamberH + 0.28, chamberZ + 0.28]} />
          <meshPhysicalMaterial
            color={chamberEndStyle.color}
            emissive={chamberEndStyle.emissive}
            emissiveIntensity={chamberEndStyle.emissiveIntensity}
            transparent
            opacity={chamberSelected ? 0.48 : 0.38}
            roughness={0.08}
            metalness={0.04}
            depthWrite={false}
          />
        </mesh>
        <HollowFramePlate
          name="left_epdm_gasket"
          position={[0.074, 0, 0]}
          outerY={chamberH + 0.08}
          outerZ={chamberZ + 0.08}
          innerY={chamberH - 0.14}
          innerZ={chamberZ - 0.14}
          thicknessX={0.024}
          variant="epdm"
        />
      </group>

      {/* Main acrylic body walls (back, bottom, top; front hidden in cutaway & microscope modes) */}
      <group
        name="anode_chamber_walls"
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
      >
        {/* Back wall */}
        <mesh position={[0, 0, -halfZ - 0.03]}>
          <boxGeometry args={[chamberLenX - 0.02, chamberH + 0.06, 0.06]} />
          <meshPhysicalMaterial
            color={chamberWallStyle.color}
            emissive={chamberWallStyle.emissive}
            emissiveIntensity={chamberWallStyle.emissiveIntensity}
            transparent
            opacity={chamberSelected ? 0.42 : 0.32}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        {/* Bottom & top walls */}
        <mesh position={[0, -halfH - 0.03, 0]}>
          <boxGeometry args={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]} />
          <meshPhysicalMaterial
            color={chamberWallStyle.color}
            emissive={chamberWallStyle.emissive}
            emissiveIntensity={chamberWallStyle.emissiveIntensity}
            transparent
            opacity={chamberSelected ? 0.44 : 0.36}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, halfH + 0.03, 0]}>
          <boxGeometry args={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]} />
          <meshPhysicalMaterial
            color={chamberWallStyle.color}
            emissive={chamberWallStyle.emissive}
            emissiveIntensity={chamberWallStyle.emissiveIntensity}
            transparent
            opacity={chamberSelected ? 0.4 : 0.3}
            roughness={0.1}
            depthWrite={false}
          />
        </mesh>
        {/* Front viewing window (omitted in cutaway/microscope; non-blocking to internal raycasts) */}
        {!hideFrontWall && (
          <mesh position={[0, 0, halfZ + 0.03]} raycast={NO_RAYCAST}>
            <boxGeometry args={[chamberLenX - 0.02, chamberH + 0.06, 0.06]} />
            <meshPhysicalMaterial
              color={chamberWallStyle.color}
              emissive={chamberWallStyle.emissive}
              emissiveIntensity={chamberWallStyle.emissiveIntensity}
              transparent
              opacity={chamberSelected ? 0.28 : 0.2}
              roughness={0.08}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>

      {/* Anaerobic wastewater anolyte volume (non-blocking so internal parts stay directly clickable) */}
      <mesh name="anolyte_fluid" position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
        <boxGeometry args={[chamberLenX - 0.16, chamberH - 0.16, chamberZ - 0.14]} />
        <meshPhysicalMaterial
          color={anolyteColor}
          transparent
          opacity={isMicroscope ? 0.12 : visualMode === 'biofilm' ? 0.22 : 0.38}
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
                roughness={0.84}
                metalness={0.14}
              />
            </mesh>
            {/* Current collector stem extending through top acrylic plate */}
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

      {/* Deterministic Seeded Electrogenic Biofilm on Anode */}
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

      {/* Open-Air Cathode Assembly (Catalyst layer + PTFE GDL + Hollow EPDM Gasket + Hollow Acrylic Window) */}
      <group name="air_cathode_assembly" position={[cathodeX, 0, 0]}>
        <group
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('cathodeElectrode');
          }}
        >
          {/* Inner catalyst layer facing electrolyte */}
          <mesh position={[-0.024, 0, 0]} castShadow>
            <boxGeometry args={[0.04, cathodeSide, cathodeSide]} />
            <meshStandardMaterial
              color={cathodeStyle.color}
              emissive={cathodeStyle.emissive}
              emissiveIntensity={cathodeStyle.emissiveIntensity}
              roughness={0.45}
              metalness={0.48}
            />
          </mesh>
          {/* Outer PTFE gas-diffusion layer (white/silver hydrophobic diffusion sheet exposed to ambient air) */}
          <mesh position={[0.016, 0, 0]}>
            <boxGeometry args={[0.036, gdlBackingSide, gdlBackingSide]} />
            <meshStandardMaterial
              color={ptfeStyle.color}
              emissive={ptfeStyle.emissive}
              emissiveIntensity={ptfeStyle.emissiveIntensity * 0.6}
              roughness={0.56}
              metalness={0.18}
            />
          </mesh>
          {/* Subtle woven stainless steel collector mesh filaments visible through the open-air window */}
          <group position={[0.036, 0, 0]}>
            {meshOffsets.map((frac, idx) => (
              <group key={idx}>
                <mesh position={[0, frac * windowInner, 0]}>
                  <boxGeometry args={[0.005, 0.006, windowInner]} />
                  <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.28} />
                </mesh>
                <mesh position={[0.002, 0, frac * windowInner]}>
                  <boxGeometry args={[0.005, windowInner, 0.006]} />
                  <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.28} />
                </mesh>
              </group>
            ))}
          </group>
          {/* Cathode collector tab extending upward */}
          <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
            <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
            <meshStandardMaterial color="#b45309" metalness={0.82} roughness={0.28} />
          </mesh>
        </group>

        {/* Hollow Black EPDM window gasket — seals outer perimeter while leaving PTFE GDL fully open to air */}
        <HollowFramePlate
          name="air_cathode_epdm_gasket"
          position={[0.052, 0, 0]}
          outerY={chamberH + 0.08}
          outerZ={chamberZ + 0.08}
          innerY={windowInner}
          innerZ={windowInner}
          thicknessX={0.024}
          variant="epdm"
        />

        {/* Unified Hollow Clear Acrylic Clamping Window Plate (open air aperture, zero corner overlap) */}
        <HollowFramePlate
          name="air_cathode_window_frame"
          position={[0.128, 0, 0]}
          outerY={chamberH + 0.28}
          outerZ={chamberZ + 0.28}
          innerY={windowInner}
          innerZ={windowInner}
          thicknessX={0.12}
          variant="acrylic"
          selected={selectedPart === 'airCathodeWindow'}
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('airCathodeWindow');
          }}
        />
      </group>

      {/* Reference electrode probe + top sampling septum plug */}
      <ReferenceProbeHardware
        position={[probeX, halfH + 0.14, topPortZ]}
        selected={selectedPart === 'referenceProbe'}
        onSelect={() => onSelectPart('referenceProbe')}
      />
      <mesh position={[septumX, halfH + 0.09, topPortZ]} castShadow>
        <cylinderGeometry args={[0.072, 0.068, 0.1, 14]} />
        <meshStandardMaterial color="#27272a" roughness={0.7} />
      </mesh>

      {/* Silicone feed tubing port on the left acrylic endplate */}
      <SiliconeTubingPort
        portPosition={[-halfX - 0.16 - explode * 0.85, 0.05, 0.08]}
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
        startX={anodeX + anodeHalfX + 0.06}
        endX={cathodeX - 0.08}
        spanY={ionSpan}
        spanZ={ionSpan}
        currentA={snapshot.outputs.currentA}
        visualMode={visualMode}
        seed={config.seed}
      />

      {/* Ambient O2 markers approaching ONLY the outer air-breathing cathode face */}
      <AmbientOxygenCloud
        faceX={cathodeX + 0.2}
        spanY={cathodeSide}
        spanZ={cathodeSide}
        active={visualMode === 'flow'}
        seed={config.seed}
      />
    </group>
  );
}
