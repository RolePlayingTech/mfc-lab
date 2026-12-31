import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import { resolveMembraneSeparator } from '../../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import type { ProceduralTexturePool } from '../materials/proceduralTextures.ts';
import { L2FieldSlice3D } from '../overlays/L2FieldSlice3D.tsx';
import { separatorSchematicThickness } from '../separatorSchematic.ts';
import {
  type CameraPreset,
  type GraphicsQuality,
  type L2FieldKey,
  normalizeVisualMode,
  type ReactorPartId,
  resolveFlowVisualActivity,
  type SceneVisualMode,
  type StudioTheme,
} from '../types.ts';
import { useDisposeGroupOnUnmount } from '../webglLifecycle.ts';
import type { ExplodeAnimState } from './AirCathodeAssembly.tsx';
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
  hoveredPart?: ReactorPartId | null;
  onSelectPart: (part: ReactorPartId) => void;
  onHoverPart?: (part: ReactorPartId | null) => void;
  texturePool: ProceduralTexturePool;
  quality: GraphicsQuality;
  activeL2Field: L2FieldKey;
  explodeOverride?: number;
  explodeAnimRef?: RefObject<ExplodeAnimState>;
  cutawayOverride?: boolean;
  reducedMotion?: boolean;
  locale?: 'en' | 'pl';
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
  const staticPlacedRef = useRef(false);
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

  useEffect(() => {
    staticPlacedRef.current = false;
  }, [centerX, spanY, bubbles, active, reducedMotion]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (!active) {
      if (mesh.visible) mesh.visible = false;
      return;
    }
    if (!mesh.visible) mesh.visible = true;

    if (reducedMotion) {
      if (staticPlacedRef.current) return;
      staticPlacedRef.current = true;
    } else {
      phase.current = (phase.current + delta * 0.3) % 1;
    }

    for (let i = 0; i < count; i++) {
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
    <instancedMesh
      ref={ref}
      name="cathode_aeration_bubbles"
      args={[undefined, undefined, count]}
      frustumCulled={false}
      userData={{ excludeFromCadExport: true }}
    >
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
  hoveredPart = null,
  onSelectPart,
  onHoverPart,
  texturePool,
  quality,
  activeL2Field,
  explodeOverride,
  explodeAnimRef,
  cutawayOverride,
  reducedMotion = false,
  locale = 'en',
}: DualChamberAssemblyProps) {
  const rootGroupRef = useRef<THREE.Group>(null);
  useDisposeGroupOnUnmount(rootGroupRef);

  const normalizedVisualMode = normalizeVisualMode(visualMode);
  const flowActivity = useMemo(
    () => resolveFlowVisualActivity(config, snapshot, normalizedVisualMode),
    [config, snapshot, normalizedVisualMode]
  );

  const anodeMat = getAnodeMaterial(config.anodeMaterialId, config.customAnodeProfile);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile);
  const membraneMat = getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);

  // Single-resolver separator parity with Air-Cathode (AGENTS.md §3)
  const separatorResolved = useMemo(() => resolveMembraneSeparator(config), [config]);
  const separatorVisualT = separatorResolved.present
    ? Math.max(0.012, separatorSchematicThickness(separatorResolved.effectiveThicknessM))
    : 0.014;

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

  const targetExplodeFactor =
    explodeOverride !== undefined
      ? THREE.MathUtils.clamp(explodeOverride, 0, 1.5)
      : cameraPreset === 'exploded'
        ? 1
        : 0;

  // GPU-driven smooth explode refs (ZERO React re-renders during transition)
  const leftChamberMotionRef = useRef<THREE.Group>(null);
  const rightChamberMotionRef = useRef<THREE.Group>(null);
  const leftTubingMotionRef = useRef<THREE.Group>(null);
  const rightTubingMotionRef = useRef<THREE.Group>(null);
  const anodeMotionRef = useRef<THREE.Group>(null);
  const cathodeMotionRef = useRef<THREE.Group>(null);
  const leftGasketRef = useRef<THREE.Group>(null);
  const rightGasketRef = useRef<THREE.Group>(null);

  const gasketShift = separatorVisualT * 0.5 + 0.02 + explode * 0.22;

  useFrame(() => {
    const anim = explodeAnimRef?.current;
    if (!anim) return;
    const deltaE = (anim.current - targetExplodeFactor) * 0.64;
    if (leftChamberMotionRef.current) {
      leftChamberMotionRef.current.position.x = leftCenterX - deltaE;
    }
    if (rightChamberMotionRef.current) {
      rightChamberMotionRef.current.position.x = rightCenterX + deltaE;
    }
    if (leftTubingMotionRef.current) {
      leftTubingMotionRef.current.position.x = -deltaE;
    }
    if (rightTubingMotionRef.current) {
      rightTubingMotionRef.current.position.x = deltaE;
    }
    if (anodeMotionRef.current) {
      anodeMotionRef.current.position.x = -deltaE * 0.78;
    }
    if (cathodeMotionRef.current) {
      cathodeMotionRef.current.position.x = cathodeX + deltaE * 0.78;
    }
    if (leftGasketRef.current) {
      leftGasketRef.current.position.x = -(gasketShift + deltaE * 0.22);
    }
    if (rightGasketRef.current) {
      rightGasketRef.current.position.x = gasketShift + deltaE * 0.22;
    }
  });

  const ionSpan = Math.min(anodeSide, cathodeSide);
  const anodeCollectorOffsetX =
    !isBrush && config.anodeCollectorGeometry === 'back_plate' ? -anodeHalfX + 0.01 : 0;

  const hideFrontWall =
    cutawayOverride !== undefined
      ? cutawayOverride
      : cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColorHex = useMemo(() => {
    const low = new THREE.Color('#6697b0');
    const high = new THREE.Color('#8a683a');
    return `#${low.lerp(high, codRatio).getHexString()}`;
  }, [codRatio]);

  const anodeChamberSelected = selectedPart === 'anodeChamber';
  const anodeChamberHovered = hoveredPart === 'anodeChamber';
  const cathodeChamberSelected = selectedPart === 'cathodeChamber';
  const cathodeChamberHovered = hoveredPart === 'cathodeChamber';
  const membraneSelected = selectedPart === 'membrane';
  const membraneHovered = hoveredPart === 'membrane';

  const membraneStyle = getSelectionMaterialProps(
    membraneSelected,
    membraneMat.color,
    'membrane',
    membraneHovered
  );
  const memPbr = useMemo(
    () => texturePool.get('pem-membrane', membraneMat.color),
    [texturePool, membraneMat.color]
  );

  // Lifted precision anodized-aluminum baseplate palette
  const baseBodyColor = studioTheme === 'dark' ? '#243042' : '#2d394b';
  const baseDeckColor = studioTheme === 'dark' ? '#3c4c64' : '#47576e';
  const baseRimColor = studioTheme === 'dark' ? '#64748b' : '#7a8ca3';

  return (
    <group
      ref={rootGroupRef}
      name="dual_chamber_hcell_reactor"
      userData={{
        reactorScaleUnitsPerM: layout.scale,
        clampedDimensions: layout.scaleStatus.clampedDimensions,
      }}
    >
      {/* Precision anodized-aluminum laboratory benchtop baseplate */}
      <group position={[0, baseY - 0.05, 0.24]} name="lab_baseplate">
        <mesh receiveShadow castShadow>
          <boxGeometry args={[outerHalfX * 2 + 1.5, 0.1, chamberZ + 1.65]} />
          <meshStandardMaterial color={baseBodyColor} roughness={0.48} metalness={0.38} />
        </mesh>
        <mesh position={[0, 0.051, 0]} receiveShadow>
          <boxGeometry args={[outerHalfX * 2 + 1.44, 0.008, chamberZ + 1.59]} />
          <meshStandardMaterial color={baseDeckColor} roughness={0.38} metalness={0.56} />
        </mesh>
        <mesh position={[0, 0.056, (chamberZ + 1.65) * 0.5 - 0.018]}>
          <boxGeometry args={[outerHalfX * 2 + 1.46, 0.004, 0.012]} />
          <meshStandardMaterial color={baseRimColor} roughness={0.28} metalness={0.82} />
        </mesh>
      </group>

      {/* Four stainless-steel threaded tie rods + instanced hex nuts & dual washers */}
      <TieRodFrame
        halfX={outerHalfX + 0.06}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        selected={selectedPart === 'tieRods'}
        hovered={hoveredPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
        onHoverChange={(h) => onHoverPart?.(h ? 'tieRods' : null)}
        texturePool={texturePool}
      />

      {/* Dashed technical assembly axis lines in Exploded View (excluded from CAD export) */}
      <ExplodedAlignmentGuides
        spanHalfX={outerHalfX + 0.42}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        visible={explode > 0.05}
        studioTheme={studioTheme}
      />

      {/* LEFT ANODE CHAMBER (Anaerobic Wastewater) */}
      <group
        ref={leftChamberMotionRef}
        name="anode_chamber"
        position={[leftCenterX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHoverPart?.('anodeChamber');
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHoverPart?.(null);
        }}
      >
        <AcrylicPanel
          position={[-halfCellLenX * 0.5 - 0.05, 0, 0]}
          size={[0.1, chamberH + 0.24, chamberZ + 0.24]}
          opacity={0.28}
          selected={anodeChamberSelected}
          hovered={anodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
        />
        <AcrylicPanel
          position={[0, 0, -halfZ - 0.025]}
          size={[halfCellLenX, chamberH + 0.04, 0.05]}
          opacity={0.18}
          selected={anodeChamberSelected}
          hovered={anodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.24}
          selected={anodeChamberSelected}
          hovered={anodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.2}
          selected={anodeChamberSelected}
          hovered={anodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <group name="anode_front_acrylic_wall" visible={!hideFrontWall}>
          <AcrylicPanel
            position={[0, 0, halfZ + 0.025]}
            size={[halfCellLenX, chamberH + 0.04, 0.05]}
            opacity={0.11}
            selected={anodeChamberSelected}
            hovered={anodeChamberHovered}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        </group>
        {/* Anaerobic anolyte fluid (excluded from CAD export) */}
        <mesh
          name="anolyte_fluid"
          position={[0, -0.04, 0]}
          raycast={NO_RAYCAST}
          userData={{ excludeFromCadExport: true }}
        >
          <boxGeometry args={[halfCellLenX - 0.12, chamberH - 0.16, chamberZ - 0.12]} />
          <meshStandardMaterial
            color={anolyteColorHex}
            transparent
            opacity={isMicroscope ? 0.07 : 0.16}
            roughness={0.15}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* RIGHT CATHODE CHAMBER (Aerobic Catholyte) */}
      <group
        ref={rightChamberMotionRef}
        name="cathode_chamber"
        position={[rightCenterX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeChamber');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHoverPart?.('cathodeChamber');
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHoverPart?.(null);
        }}
      >
        <AcrylicPanel
          position={[halfCellLenX * 0.5 + 0.05, 0, 0]}
          size={[0.1, chamberH + 0.24, chamberZ + 0.24]}
          opacity={0.28}
          selected={cathodeChamberSelected}
          hovered={cathodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
        />
        <AcrylicPanel
          position={[0, 0, -halfZ - 0.025]}
          size={[halfCellLenX, chamberH + 0.04, 0.05]}
          opacity={0.18}
          selected={cathodeChamberSelected}
          hovered={cathodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.24}
          selected={cathodeChamberSelected}
          hovered={cathodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.025, 0]}
          size={[halfCellLenX, 0.05, chamberZ + 0.06]}
          opacity={0.2}
          selected={cathodeChamberSelected}
          hovered={cathodeChamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <group name="cathode_front_acrylic_wall" visible={!hideFrontWall}>
          <AcrylicPanel
            position={[0, 0, halfZ + 0.025]}
            size={[halfCellLenX, chamberH + 0.04, 0.05]}
            opacity={0.11}
            selected={cathodeChamberSelected}
            hovered={cathodeChamberHovered}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        </group>
        {/* Aerobic catholyte fluid (excluded from CAD export) */}
        <mesh
          name="catholyte_fluid"
          position={[0, -0.04, 0]}
          raycast={NO_RAYCAST}
          userData={{ excludeFromCadExport: true }}
        >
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

      {/* CENTRAL PEM / CEM / CERAMIC SEPARATOR (thickness & color routed through resolveMembraneSeparator) */}
      <group
        name="proton_exchange_membrane"
        position={[0, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('membrane');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHoverPart?.('membrane');
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHoverPart?.(null);
        }}
      >
        <mesh castShadow>
          <boxGeometry args={[separatorVisualT, chamberH - 0.04, chamberZ - 0.04]} />
          {quality === 'eco' ? (
            <meshStandardMaterial
              map={memPbr.map}
              bumpMap={memPbr.bumpMap}
              bumpScale={0.008}
              color={membraneSelected ? membraneStyle.color : '#ffffff'}
              emissive={membraneStyle.emissive}
              emissiveIntensity={membraneStyle.emissiveIntensity}
              transparent
              opacity={separatorResolved.present ? 0.8 : 0.14}
              roughness={0.34}
            />
          ) : (
            <meshPhysicalMaterial
              map={memPbr.map}
              bumpMap={memPbr.bumpMap}
              bumpScale={0.008}
              color={membraneSelected ? membraneStyle.color : '#ffffff'}
              emissive={membraneStyle.emissive}
              emissiveIntensity={membraneStyle.emissiveIntensity}
              transparent
              opacity={separatorResolved.present ? 0.8 : 0.14}
              roughness={0.28}
              clearcoat={0.45}
            />
          )}
        </mesh>
        <group ref={leftGasketRef} position={[-gasketShift, 0, 0]}>
          <HollowFramePlate
            name="membrane_epdm_gasket_0"
            position={[0, 0, 0]}
            outerY={chamberH + 0.18}
            outerZ={chamberZ + 0.18}
            innerY={chamberH - 0.08}
            innerZ={chamberZ - 0.08}
            thicknessX={0.028}
            variant="epdm"
            studioTheme={studioTheme}
            texturePool={texturePool}
          />
        </group>
        <group ref={rightGasketRef} position={[gasketShift, 0, 0]}>
          <HollowFramePlate
            name="membrane_epdm_gasket_1"
            position={[0, 0, 0]}
            outerY={chamberH + 0.18}
            outerZ={chamberZ + 0.18}
            innerY={chamberH - 0.08}
            innerZ={chamberZ - 0.08}
            thicknessX={0.028}
            variant="epdm"
            studioTheme={studioTheme}
            texturePool={texturePool}
          />
        </group>
      </group>

      {/* ANODE SUB-ASSEMBLY (Anode + L2 Slice + Biofilm move smoothly together on Explode) */}
      <group ref={anodeMotionRef}>
        <group
          name="anode_electrode"
          position={[anodeX, 0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('anodeElectrode');
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            onHoverPart?.('anodeElectrode');
          }}
          onPointerOut={(e) => {
            e.stopPropagation();
            onHoverPart?.(null);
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
            hovered={hoveredPart === 'anodeElectrode'}
            quality={quality}
            texturePool={texturePool}
          />
        </group>

        {/* LIVE COMPUTED L2 1D FIELD SLICE OVERLAY + ACTIVE-ZONE BRACKET ON H-CELL POROUS ANODE */}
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
          visualMode={normalizedVisualMode}
          cameraPreset={cameraPreset}
          selected={selectedPart === 'biofilm'}
          hovered={hoveredPart === 'biofilm'}
          onSelect={() => onSelectPart('biofilm')}
          onHoverChange={(h) => onHoverPart?.(h ? 'biofilm' : null)}
          shape={isBrush ? 'brush' : 'plate'}
          brushRadius={anodeHalfX}
          quality={quality}
        />
      </group>

      {/* SUBMERGED CATHODE ELECTRODE */}
      <group
        ref={cathodeMotionRef}
        name="cathode_electrode"
        position={[cathodeX, 0, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('cathodeElectrode');
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHoverPart?.('cathodeElectrode');
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHoverPart?.(null);
        }}
      >
        <SubmergedCathodeMesh
          cathodeMat={cathodeMat}
          cathodeSide={cathodeSide}
          halfH={halfH}
          selected={selectedPart === 'cathodeElectrode'}
          hovered={hoveredPart === 'cathodeElectrode'}
          quality={quality}
          seed={config.seed}
          texturePool={texturePool}
        />
      </group>

      {/* Reference Probe on Anode Chamber */}
      <ReferenceProbeHardware
        position={[leftCenterX - 0.08, halfH + 0.14, -halfZ * 0.42]}
        selected={selectedPart === 'referenceProbe'}
        hovered={hoveredPart === 'referenceProbe'}
        onSelect={() => onSelectPart('referenceProbe')}
        onHoverChange={(h) => onHoverPart?.(h ? 'referenceProbe' : null)}
        quality={quality}
      />

      {/* Silicone Inlet & Effluent Tubing welded smoothly to left & right endplates */}
      <group ref={leftTubingMotionRef}>
        <SiliconeTubingPort
          portPosition={[leftCenterX - halfCellLenX * 0.5 - 0.14, 0.04, 0.1]}
          outletDirection={-1}
          baseY={baseY}
          flowRateM3PerS={config.flowRateM3PerS}
          visualMode={normalizedVisualMode}
          selected={selectedPart === 'tubing'}
          hovered={hoveredPart === 'tubing'}
          onSelect={() => onSelectPart('tubing')}
          onHoverChange={(h) => onHoverPart?.(h ? 'tubing' : null)}
          quality={quality}
          reducedMotion={reducedMotion}
        />
      </group>
      <group ref={rightTubingMotionRef}>
        <SiliconeTubingPort
          portPosition={[rightCenterX + halfCellLenX * 0.5 + 0.14, 0.04, -0.08]}
          outletDirection={1}
          baseY={baseY}
          flowRateM3PerS={config.flowRateM3PerS}
          visualMode={normalizedVisualMode}
          selected={selectedPart === 'tubing'}
          hovered={hoveredPart === 'tubing'}
          onSelect={() => onSelectPart('tubing')}
          onHoverChange={(h) => onHoverPart?.(h ? 'tubing' : null)}
          quality={quality}
          reducedMotion={reducedMotion}
        />
      </group>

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
        visualMode={normalizedVisualMode}
        selected={selectedPart === 'externalCircuit'}
        hovered={hoveredPart === 'externalCircuit'}
        onSelect={() => onSelectPart('externalCircuit')}
        onHoverChange={(h) => onHoverPart?.(h ? 'externalCircuit' : null)}
        studioTheme={studioTheme}
        texturePool={texturePool}
        reducedMotion={reducedMotion}
        locale={locale}
      />

      {/* Schematic Ion Transport across Membrane */}
      <IonTransportStream
        startX={anodeX + anodeHalfX + 0.06}
        endX={cathodeX - 0.12}
        spanY={ionSpan}
        spanZ={ionSpan}
        currentA={snapshot.outputs.currentA}
        visualMode={normalizedVisualMode}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />

      {/* Aerobic Cathode Sparging O2 Bubbles */}
      <CathodeAerationBubbles
        centerX={rightCenterX}
        spanX={halfCellLenX * 0.72}
        spanY={chamberH}
        spanZ={chamberZ * 0.72}
        active={flowActivity.cathodeAerationBubbles}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />
    </group>
  );
}
