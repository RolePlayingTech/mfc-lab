import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import type { ProceduralTexturePool } from '../materials/proceduralTextures.ts';
import { L2FieldSlice3D } from '../overlays/L2FieldSlice3D.tsx';
import type {
  CameraPreset,
  GraphicsQuality,
  L2FieldKey,
  ReactorPartId,
  SceneVisualMode,
  StudioTheme,
} from '../types.ts';
import { AnodeElectrodeMesh, SubmergedCathodeMesh } from './AnodeMeshes.tsx';
import {
  AcrylicPanel,
  BiofilmColonies,
  computeDualChamberLayout,
  createSeededRng,
  ExplodedAlignmentGuides,
  ExternalResistorAssembly,
  getSelectionMaterialProps,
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
  studioTheme: StudioTheme;
  selectedPart: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  texturePool: ProceduralTexturePool;
  quality: GraphicsQuality;
  activeL2Field: L2FieldKey;
  explodeOverride?: number;
  cutawayOverride?: boolean;
  reducedMotion?: boolean;
}

/** Rising dissolved O2 aeration micro-bubbles strictly inside the aerobic cathode chamber */
function CathodeAerationBubbles({
  centerX,
  spanX,
  spanY,
  spanZ,
  active,
  seed,
  reducedMotion = false,
}: {
  centerX: number;
  spanX: number;
  spanY: number;
  spanZ: number;
  active: boolean;
  seed: number;
  reducedMotion?: boolean;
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
      r: 0.018 + rng() * 0.02,
    }));
  }, [seed, spanX, spanZ]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (active && !reducedMotion) {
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
      scratch.position.set(centerX + b.x + Math.sin(u * Math.PI * 3 + i) * 0.024, y, b.z);
      scratch.scale.setScalar(b.r / 0.025);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} name="cathode_aeration_bubbles" args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.024, 10, 10]} />
      <meshStandardMaterial color="#7dd3fc" transparent opacity={0.8} roughness={0.14} />
    </instancedMesh>
  );
}

const NO_RAYCAST = () => null;

export function DualChamberAssembly({
  config,
  snapshot,
  cameraPreset,
  visualMode,
  studioTheme,
  selectedPart,
  onSelectPart,
  texturePool,
  quality,
  activeL2Field,
  explodeOverride,
  cutawayOverride,
  reducedMotion = false,
}: DualChamberAssemblyProps) {
  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const membraneMat = getMembraneMaterial(config.membraneMaterialId);

  const layout = useMemo(
    () => computeDualChamberLayout(config, cameraPreset, explodeOverride),
    [config, cameraPreset, explodeOverride]
  );

  const {
    explode,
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
  const anodeCollectorOffsetX =
    !isBrush && config.anodeCollectorGeometry === 'back_plate' ? -anodeHalfX + 0.01 : 0;

  const hideFrontWall =
    cutawayOverride !== undefined
      ? cutawayOverride
      : cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6697b0');
    const high = new THREE.Color('#8a683a');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  const anodeChamberSelected = selectedPart === 'anodeChamber';
  const cathodeChamberSelected = selectedPart === 'cathodeChamber';

  const membraneStyle = getSelectionMaterialProps(
    selectedPart === 'membrane',
    membraneMat.color,
    'membrane'
  );
  const memPbr = useMemo(
    () => texturePool.get('pem-membrane', membraneMat.color),
    [texturePool, membraneMat.color]
  );

  const gasketShift = 0.046 + explode * 0.22;

  return (
    <group name="dual_chamber_hcell_reactor">
      {/* Matte anodized laboratory benchtop baseplate */}
      <group position={[0, baseY - 0.05, 0.24]} name="lab_baseplate">
        <mesh receiveShadow castShadow>
          <boxGeometry args={[outerHalfX * 2 + 1.5, 0.1, chamberZ + 1.65]} />
          <meshStandardMaterial
            color={studioTheme === 'dark' ? '#131822' : '#1f242c'}
            roughness={0.56}
            metalness={0.26}
          />
        </mesh>
        <mesh position={[0, 0.051, 0]}>
          <boxGeometry args={[outerHalfX * 2 + 1.44, 0.006, chamberZ + 1.59]} />
          <meshStandardMaterial
            color={studioTheme === 'dark' ? '#252e3e' : '#333c48'}
            roughness={0.44}
            metalness={0.45}
          />
        </mesh>
      </group>

      {/* Four stainless-steel threaded tie rods + instanced hex nuts & dual washers */}
      <TieRodFrame
        halfX={outerHalfX + 0.06}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        selected={selectedPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
        texturePool={texturePool}
      />

      {/* Dashed technical assembly axis lines in Exploded View */}
      <ExplodedAlignmentGuides
        spanHalfX={outerHalfX + 0.42}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        visible={explode > 0.05}
        studioTheme={studioTheme}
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
        <AcrylicPanel
          position={[-halfCellLenX * 0.5 - 0.05, 0, 0]}
          size={[0.1, chamberH + 0.24, chamberZ + 0.24]}
          opacity={0.28}
          selected={anodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
        />
        <AcrylicPanel
          position={[0, 0, -halfZ - 0.025]}
          size={[halfCellLenX, chamberH + 0.04, 0.05]}
          opacity={0.18}
          selected={anodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.24}
          selected={anodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.2}
          selected={anodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        {!hideFrontWall && (
          <AcrylicPanel
            position={[0, 0, halfZ + 0.025]}
            size={[halfCellLenX, chamberH + 0.04, 0.05]}
            opacity={0.11}
            selected={anodeChamberSelected}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        )}
        {/* Anaerobic anolyte fluid */}
        <mesh position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
          <boxGeometry args={[halfCellLenX - 0.12, chamberH - 0.16, chamberZ - 0.12]} />
          <meshStandardMaterial
            color={anolyteColor}
            transparent
            opacity={isMicroscope ? 0.07 : hideFrontWall ? 0.16 : visualMode === 'biofilm' ? 0.16 : 0.24}
            roughness={0.15}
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
        <AcrylicPanel
          position={[halfCellLenX * 0.5 + 0.05, 0, 0]}
          size={[0.1, chamberH + 0.24, chamberZ + 0.24]}
          opacity={0.28}
          selected={cathodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
        />
        <AcrylicPanel
          position={[0, 0, -halfZ - 0.025]}
          size={[halfCellLenX, chamberH + 0.04, 0.05]}
          opacity={0.18}
          selected={cathodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.24}
          selected={cathodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.2}
          selected={cathodeChamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        {!hideFrontWall && (
          <AcrylicPanel
            position={[0, 0, halfZ + 0.025]}
            size={[halfCellLenX, chamberH + 0.04, 0.05]}
            opacity={0.11}
            selected={cathodeChamberSelected}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        )}
        {/* Aerobic catholyte fluid */}
        <mesh position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
          <boxGeometry args={[halfCellLenX - 0.12, chamberH - 0.16, chamberZ - 0.12]} />
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={hideFrontWall ? 0.14 : 0.2}
            roughness={0.14}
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
            map={memPbr.map}
            bumpMap={memPbr.bumpMap}
            bumpScale={0.008}
            color={selectedPart === 'membrane' ? membraneStyle.color : '#ffffff'}
            emissive={membraneStyle.emissive}
            emissiveIntensity={membraneStyle.emissiveIntensity}
            transparent
            opacity={config.membraneMaterialId === 'membraneless' ? 0.14 : 0.78}
            roughness={0.28}
            clearcoat={0.45}
          />
        </mesh>
        {[-gasketShift, gasketShift].map((gx, idx) => (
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
            studioTheme={studioTheme}
            texturePool={texturePool}
          />
        ))}
      </group>

      {/* ANODE ELECTRODE (Procedurally PBR-textured per material class & thickness L_a) */}
      <group
        name="anode_electrode"
        position={[anodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeElectrode');
        }}
      >
        <AnodeElectrodeMesh
          anodeMat={anodeMat}
          anodeSide={anodeSide}
          anodeHalfX={anodeHalfX}
          halfH={halfH}
          collectorGeometry={config.anodeCollectorGeometry}
          seed={config.seed}
          selected={selectedPart === 'anodeElectrode'}
          quality={quality}
          texturePool={texturePool}
        />
      </group>

      {/* LIVE COMPUTED L2 1D FIELD SLICE OVERLAY ON H-CELL POROUS ANODE */}
      <L2FieldSlice3D
        fidelity={config.fidelity}
        l2Profile={snapshot.l2Profile}
        activeField={activeL2Field}
        anodeX={anodeX}
        anodeHalfX={anodeHalfX}
        anodeSide={anodeSide}
        isBrush={isBrush}
      />

      {/* DETERMINISTIC EPS HYDROGEL + BIOFILM COLONIES ON ANODE */}
      <BiofilmColonies
        centerX={isBrush ? anodeX : anodeX + anodeHalfX + 0.004}
        widthY={anodeSide}
        widthZ={anodeSide}
        coverage={snapshot.biofilmCoverage}
        biofilmThicknessUm={snapshot.biofilmThicknessUm}
        seed={config.seed}
        visualMode={visualMode}
        cameraPreset={cameraPreset}
        selected={selectedPart === 'biofilm'}
        onSelect={() => onSelectPart('biofilm')}
        shape={isBrush ? 'brush' : 'plate'}
        brushRadius={anodeHalfX}
        quality={quality}
      />

      {/* SUBMERGED CATHODE ELECTRODE */}
      <group
        name="cathode_electrode"
        position={[cathodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeElectrode');
        }}
      >
        <SubmergedCathodeMesh
          cathodeMat={cathodeMat}
          cathodeSide={cathodeSide}
          halfH={halfH}
          selected={selectedPart === 'cathodeElectrode'}
          texturePool={texturePool}
        />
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
        reducedMotion={reducedMotion}
      />
      <SiliconeTubingPort
        portPosition={[rightCenterX + halfCellLenX * 0.5 + 0.14, 0.04, -0.08]}
        outletDirection={1}
        baseY={baseY}
        flowRateM3PerS={config.flowRateM3PerS}
        visualMode={visualMode}
        selected={selectedPart === 'tubing'}
        onSelect={() => onSelectPart('tubing')}
        reducedMotion={reducedMotion}
      />

      {/* Sleek Benchtop Precision Load Module with Live OLED Telemetry + Low-Profile Leads */}
      <ExternalResistorAssembly
        anodeLeadTop={[anodeX + anodeCollectorOffsetX, halfH + 0.22, 0]}
        cathodeLeadTop={[cathodeX, halfH + 0.22, 0]}
        baseY={baseY}
        frontZ={halfZ}
        currentA={snapshot.outputs.currentA}
        voltageV={snapshot.outputs.voltageV}
        externalResistanceOhm={config.externalResistanceOhm}
        powerDensityMWPerM2={snapshot.powerDensityMWPerM2}
        visualMode={visualMode}
        selected={selectedPart === 'externalCircuit'}
        onSelect={() => onSelectPart('externalCircuit')}
        studioTheme={studioTheme}
        texturePool={texturePool}
        reducedMotion={reducedMotion}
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
        reducedMotion={reducedMotion}
      />

      {/* Aerobic Cathode Sparging O2 Bubbles */}
      <CathodeAerationBubbles
        centerX={rightCenterX}
        spanX={halfCellLenX * 0.72}
        spanY={chamberH}
        spanZ={chamberZ * 0.72}
        active={visualMode === 'flow'}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />
    </group>
  );
}
