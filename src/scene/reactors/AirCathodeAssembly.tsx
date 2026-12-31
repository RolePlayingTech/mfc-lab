import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getGdl,
  getMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import {
  computeCathodeO2Transport,
  resolveMembraneSeparator,
  resolveResearchOverrides,
} from '../../simulation/engine.ts';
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
import { AirCathodeStackMesh, AnodeElectrodeMesh } from './AnodeMeshes.tsx';
import {
  AcrylicPanel,
  BiofilmColonies,
  computeAirCathodeLayout,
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

export interface ExplodeAnimState {
  current: number;
  target: number;
}

interface ReactorAssemblyProps {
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

/**
 * Physics-coupled translucent diffusing O2 arrival plumes approaching the exterior
 * air-breathing cathode face (schematic visual; flux speed & density track computed
 * `jLimO2Apm2` and GDL water saturation `effectiveSw`). Never rendered inside anode.
 */
function AmbientOxygenPlumes({
  faceX,
  spanY,
  spanZ,
  active,
  seed,
  jLimO2Apm2,
  effectiveSw,
  reducedMotion = false,
}: {
  faceX: number;
  spanY: number;
  spanZ: number;
  active: boolean;
  seed: number;
  jLimO2Apm2: number;
  effectiveSw: number;
  reducedMotion?: boolean;
}) {
  const count = 24;
  const ref = useRef<THREE.InstancedMesh>(null);
  const phase = useRef(0);
  const staticPlacedRef = useRef(false);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const items = useMemo(() => {
    const rng = createSeededRng(seed + 4242);
    return Array.from({ length: count }, (_, i) => ({
      offset: i / count,
      y: (rng() - 0.5) * spanY * 0.74,
      z: (rng() - 0.5) * spanZ * 0.74,
      driftY: (rng() - 0.5) * 0.05,
      lenScale: 0.75 + rng() * 0.55,
      radScale: 0.72 + rng() * 0.42,
    }));
  }, [seed, spanY, spanZ]);

  // Scale O2 arrival velocity & plume presence monotonically with computed GDL O2 transport capacity
  const transportNorm = THREE.MathUtils.clamp(
    Math.log10(1 + Math.max(0, jLimO2Apm2) / 3) / Math.log10(1 + 45 / 3),
    0.16,
    1.0
  );
  const floodAtten = THREE.MathUtils.clamp(1 - Math.max(0, effectiveSw - 0.35) * 1.15, 0.25, 1.0);
  const effectiveSpeed = 0.14 + 0.36 * transportNorm * floodAtten;
  const activeCount = Math.max(6, Math.round(count * (0.35 + 0.65 * transportNorm * floodAtten)));

  useEffect(() => {
    staticPlacedRef.current = false;
  }, [faceX, items, active, reducedMotion, effectiveSpeed, activeCount]);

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
      phase.current = (phase.current + delta * effectiveSpeed) % 1;
    }

    for (let i = 0; i < count; i++) {
      if (i >= activeCount) {
        scratch.scale.setScalar(0.00001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const it = items[i];
      const u = (it.offset + phase.current) % 1;
      // Converge smoothly from ambient air boundary into the open PTFE window
      const envelope = Math.sin(u * Math.PI);
      const x = faceX + 0.54 * (1 - u) + 0.02;
      const converge = 1 - u * 0.16;
      const y = it.y * converge + Math.cos(u * Math.PI * 2 + i) * 0.018 + it.driftY * (1 - u);
      const z = it.z * converge + Math.sin(u * Math.PI * 1.5 + i) * 0.014;
      scratch.position.set(x, y, z);
      scratch.rotation.set(0, 0, Math.PI / 2);
      const len = (0.045 + 0.075 * envelope * transportNorm) * it.lenScale;
      const rad = (0.009 + 0.008 * envelope) * it.radScale;
      scratch.scale.set(rad, len, rad);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="ambient_oxygen_plumes" userData={{ excludeFromCadExport: true }}>
      <instancedMesh
        ref={ref}
        name="ambient_oxygen_markers"
        args={[undefined, undefined, count]}
        frustumCulled={false}
      >
        <capsuleGeometry args={[1, 1.5, 4, 8]} />
        <meshStandardMaterial
          color="#7dd3fc"
          emissive="#0ea5e9"
          emissiveIntensity={0.42}
          transparent
          opacity={0.56}
          roughness={0.22}
          depthWrite={false}
        />
      </instancedMesh>
      {active && (
        <mesh
          position={[faceX + 0.04, 0, 0]}
          rotation={[0, Math.PI / 2, 0]}
          raycast={NO_RAYCAST}
        >
          <planeGeometry args={[spanZ * 0.86, spanY * 0.86]} />
          <meshBasicMaterial
            color="#38bdf8"
            transparent
            opacity={0.07 + 0.08 * transportNorm * floodAtten}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

/**
 * Schematic parasitic O2 crossover transport inside the anolyte chamber:
 * - Membraneless + tight spacing: translucent ice-cyan O2 wisps diffuse from the cathode
 *   electrolyte face toward the anode, scaling with computed `oxygenCrossoverFluxMolPerS`.
 * - Separator installed: approaching O2 wisps visibly halt/deflect at the separator barrier.
 */
function OxygenCrossoverStream({
  cathodeFaceX,
  anodeFaceX,
  separatorFaceX,
  hasSeparator,
  spanY,
  spanZ,
  crossoverFluxMolPerS,
  active,
  seed,
  reducedMotion = false,
}: {
  cathodeFaceX: number;
  anodeFaceX: number;
  separatorFaceX: number;
  hasSeparator: boolean;
  spanY: number;
  spanZ: number;
  crossoverFluxMolPerS: number;
  active: boolean;
  seed: number;
  reducedMotion?: boolean;
}) {
  const count = 14;
  const ref = useRef<THREE.InstancedMesh>(null);
  const phase = useRef(0);
  const staticPlacedRef = useRef(false);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const motes = useMemo(() => {
    const rng = createSeededRng(seed + 6133);
    return Array.from({ length: count }, (_, i) => ({
      offset: i / count,
      y: (rng() - 0.5) * spanY * 0.68,
      z: (rng() - 0.5) * spanZ * 0.68,
      wobble: rng() * Math.PI * 2,
      leakThrough: i < 4, // Only a few attenuated wisps seep across thin membranes
    }));
  }, [seed, spanY, spanZ]);

  const fluxNorm = THREE.MathUtils.clamp(
    Math.log10(1 + Math.max(0, crossoverFluxMolPerS) * 1.2e9) / Math.log10(1 + 40),
    0,
    1
  );
  const show = active && fluxNorm > 0.04 && cathodeFaceX > anodeFaceX + 0.08;

  useEffect(() => {
    staticPlacedRef.current = false;
  }, [cathodeFaceX, anodeFaceX, separatorFaceX, hasSeparator, motes, show, fluxNorm, reducedMotion]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    if (!show) {
      if (mesh.visible) mesh.visible = false;
      return;
    }
    if (!mesh.visible) mesh.visible = true;

    const speed = 0.12 + 0.24 * fluxNorm;
    if (reducedMotion) {
      if (staticPlacedRef.current) return;
      staticPlacedRef.current = true;
    } else {
      phase.current = (phase.current + delta * speed) % 1;
    }

    const activeMotes = Math.max(3, Math.round(count * (0.28 + 0.72 * fluxNorm)));
    for (let i = 0; i < count; i++) {
      if (i >= activeMotes) {
        scratch.scale.setScalar(0.00001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const m = motes[i];
      const u = (m.offset + phase.current) % 1;
      let x: number;
      let scale: number;
      if (hasSeparator && !(m.leakThrough && fluxNorm > 0.28)) {
        // Visibly blocked / rebounding right against the cathode-facing separator barrier
        const bounce = u < 0.65 ? u / 0.65 : 1 - (u - 0.65) / 0.35;
        x = THREE.MathUtils.lerp(cathodeFaceX, separatorFaceX + 0.015, bounce);
        scale = 0.72 * Math.sin(u * Math.PI);
      } else {
        // Penetrates across anolyte toward anode, attenuating as heterotrophs scavenge O2
        const reach = hasSeparator ? 0.45 * fluxNorm : 0.88;
        const targetX = THREE.MathUtils.lerp(cathodeFaceX, anodeFaceX + 0.04, reach);
        x = THREE.MathUtils.lerp(cathodeFaceX, targetX, u);
        scale = (0.58 + 0.55 * fluxNorm) * Math.sin(u * Math.PI) * (1 - u * 0.38);
      }
      scratch.position.set(
        x,
        m.y + Math.sin(u * Math.PI * 2 + m.wobble) * 0.024,
        m.z + Math.cos(u * Math.PI * 2 + m.wobble) * 0.018
      );
      scratch.rotation.set(0, 0, Math.PI / 2);
      scratch.scale.set(0.012 * scale, 0.036 * scale, 0.012 * scale);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={ref}
      name="oxygen_crossover_markers"
      args={[undefined, undefined, count]}
      frustumCulled={false}
      userData={{ excludeFromCadExport: true }}
    >
      <capsuleGeometry args={[1, 1.2, 4, 6]} />
      <meshStandardMaterial
        color="#bae6fd"
        emissive="#38bdf8"
        emissiveIntensity={0.55}
        transparent
        opacity={0.48}
        roughness={0.2}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

const NO_RAYCAST = () => null;

export function AirCathodeAssembly({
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
}: ReactorAssemblyProps) {
  const rootGroupRef = useRef<THREE.Group>(null);
  useDisposeGroupOnUnmount(rootGroupRef);

  const normalizedVisualMode = normalizeVisualMode(visualMode);
  const flowActivity = useMemo(
    () => resolveFlowVisualActivity(config, snapshot, normalizedVisualMode),
    [config, snapshot, normalizedVisualMode]
  );

  const anodeMat = getAnodeMaterial(config.anodeMaterialId, config.customAnodeProfile);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile);
  const gdl = getGdl(config.gdlId);
  const membrane = getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);
  const separatorResolved = useMemo(() => resolveMembraneSeparator(config), [config]);
  const separatorVisualT = separatorSchematicThickness(separatorResolved.effectiveThicknessM);
  const o2Transport = useMemo(() => computeCathodeO2Transport(config), [config]);
  const overrides = resolveResearchOverrides(config.researchOverrides);
  const effectiveSw = overrides.gdlWaterSaturation ?? gdl.defaultWaterSaturation.value ?? 0.12;

  const layout = useMemo(
    () => computeAirCathodeLayout(config, cameraPreset, explodeOverride),
    [config, cameraPreset, explodeOverride]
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

  const targetExplodeFactor =
    explodeOverride !== undefined
      ? THREE.MathUtils.clamp(explodeOverride, 0, 1.5)
      : cameraPreset === 'exploded'
        ? 1
        : 0;

  // GPU-driven smooth explode animation refs (ZERO React re-renders & ZERO TubeGeometry/Shadow churn!)
  const leftEndplateGroupRef = useRef<THREE.Group>(null);
  const leftGasketGroupRef = useRef<THREE.Group>(null);
  const leftTubingMotionRef = useRef<THREE.Group>(null);
  const anodeMotionGroupRef = useRef<THREE.Group>(null);
  const cathodeMotionGroupRef = useRef<THREE.Group>(null);
  const separatorMeshRef = useRef<THREE.Mesh>(null);
  const rightGasketGroupRef = useRef<THREE.Group>(null);
  const rightWindowGroupRef = useRef<THREE.Group>(null);

  const leftEndplateX = -halfX - 0.08 - explode * 1.02;
  const rightGasketShift = explode * 0.28;
  const rightWindowShift = explode * 0.52;
  const sepBaseX = -0.043 - separatorVisualT / 2 - explode * 0.18;

  useFrame(() => {
    const anim = explodeAnimRef?.current;
    if (!anim) return;
    const deltaE = (anim.current - targetExplodeFactor) * 0.74;
    if (leftEndplateGroupRef.current) {
      leftEndplateGroupRef.current.position.x = leftEndplateX - deltaE * 1.02;
    }
    if (leftGasketGroupRef.current) {
      leftGasketGroupRef.current.position.x = 0.074 + (explode + deltaE) * 0.24;
    }
    if (leftTubingMotionRef.current) {
      leftTubingMotionRef.current.position.x = -deltaE * 1.02;
    }
    if (anodeMotionGroupRef.current) {
      anodeMotionGroupRef.current.position.x = -deltaE * 0.42;
    }
    if (cathodeMotionGroupRef.current) {
      cathodeMotionGroupRef.current.position.x = cathodeX + deltaE * 1.05;
    }
    if (separatorMeshRef.current) {
      separatorMeshRef.current.position.x = sepBaseX - deltaE * 0.18;
    }
    if (rightGasketGroupRef.current) {
      rightGasketGroupRef.current.position.x = 0.056 + rightGasketShift + deltaE * 0.28;
    }
    if (rightWindowGroupRef.current) {
      rightWindowGroupRef.current.position.x = 0.132 + rightWindowShift + deltaE * 0.52;
    }
  });

  const hideFrontWall =
    cutawayOverride !== undefined
      ? cutawayOverride
      : cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColorHex = useMemo(() => {
    const low = new THREE.Color('#6b9bb3');
    const high = new THREE.Color('#8c6b3f');
    return `#${low.lerp(high, codRatio).getHexString()}`;
  }, [codRatio]);

  const chamberSelected = selectedPart === 'anodeChamber';
  const chamberHovered = hoveredPart === 'anodeChamber';
  const cathodeSelected = selectedPart === 'cathodeElectrode';
  const cathodeHovered = hoveredPart === 'cathodeElectrode';
  const membraneSelected = selectedPart === 'membrane';
  const membraneHovered = hoveredPart === 'membrane';
  const sepMatStyle = getSelectionMaterialProps(
    membraneSelected,
    membrane.color,
    'membrane',
    membraneHovered
  );

  // Keep top reference probe & sampling septum strictly inside the top acrylic plate
  const probeX = THREE.MathUtils.clamp((anodeX + cathodeX) * 0.5 - 0.12, -halfX + 0.2, halfX - 0.28);
  const septumX = THREE.MathUtils.clamp(probeX + 0.34, -halfX + 0.24, halfX - 0.22);
  const topPortZ = -halfZ * 0.42;

  const gdlBackingSide = Math.min(Math.min(chamberH, chamberZ) - 0.04, cathodeSide + 0.06);
  const windowInner = THREE.MathUtils.clamp(
    cathodeSide - 0.06,
    0.24,
    Math.min(chamberH, chamberZ) * 0.74
  );
  const ionSpan = Math.min(anodeSide, cathodeSide);
  const anodeCollectorOffsetX =
    !isBrush && config.anodeCollectorGeometry === 'back_plate' ? -anodeHalfX + 0.01 : 0;

  // Lifted bead-blasted anodized aluminum baseplate palette (never crushes to pitch black in dark/eco)
  const baseBodyColor = studioTheme === 'dark' ? '#243042' : '#2d394b';
  const baseDeckColor = studioTheme === 'dark' ? '#3c4c64' : '#47576e';
  const baseRimColor = studioTheme === 'dark' ? '#64748b' : '#7a8ca3';

  return (
    <group
      ref={rootGroupRef}
      name="air_cathode_mfc_reactor"
      userData={{
        reactorScaleUnitsPerM: layout.scale,
        clampedDimensions: layout.scaleStatus.clampedDimensions,
      }}
    >
      {/* Precision anodized-aluminum laboratory benchtop baseplate with machined silver chamfer trim */}
      <group position={[0, baseY - 0.05, 0.24]} name="lab_baseplate">
        <mesh receiveShadow castShadow>
          <boxGeometry args={[baseWidthX, 0.1, baseDepthZ]} />
          <meshStandardMaterial color={baseBodyColor} roughness={0.48} metalness={0.38} />
        </mesh>
        <mesh position={[0, 0.051, 0]} receiveShadow>
          <boxGeometry args={[baseWidthX - 0.06, 0.008, baseDepthZ - 0.06]} />
          <meshStandardMaterial color={baseDeckColor} roughness={0.38} metalness={0.56} />
        </mesh>
        <mesh position={[0, 0.056, baseDepthZ * 0.5 - 0.018]}>
          <boxGeometry args={[baseWidthX - 0.02, 0.004, 0.012]} />
          <meshStandardMaterial color={baseRimColor} roughness={0.28} metalness={0.82} />
        </mesh>
      </group>

      {/* Four stainless-steel threaded tie rods + instanced hex nuts & dual washers */}
      <TieRodFrame
        halfX={halfX + explode * 0.95}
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
        spanHalfX={halfX + explode * 1.48}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        visible={explode > 0.05}
        studioTheme={studioTheme}
      />

      {/* Left clear CNC-beveled acrylic endplate + perimeter EPDM O-ring gasket */}
      <group ref={leftEndplateGroupRef} position={[leftEndplateX, 0, 0]}>
        <AcrylicPanel
          name="left_acrylic_endplate"
          size={[0.12, chamberH + 0.28, chamberZ + 0.28]}
          opacity={0.28}
          selected={chamberSelected}
          hovered={chamberHovered}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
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
        />
        <group ref={leftGasketGroupRef} position={[0.074 + explode * 0.24, 0, 0]}>
          <HollowFramePlate
            name="left_epdm_gasket"
            position={[0, 0, 0]}
            outerY={chamberH + 0.08}
            outerZ={chamberZ + 0.08}
            innerY={chamberH - 0.14}
            innerZ={chamberZ - 0.14}
            thicknessX={0.024}
            variant="epdm"
            studioTheme={studioTheme}
            texturePool={texturePool}
          />
        </group>
      </group>

      {/* Main crystal-clear PMMA chamber body walls */}
      <group
        name="anode_chamber_walls"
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
          position={[0, 0, -halfZ - 0.03]}
          size={[chamberLenX - 0.02, chamberH + 0.06, 0.06]}
          opacity={0.18}
          selected={chamberSelected}
          hovered={chamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.03, 0]}
          size={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]}
          opacity={0.24}
          selected={chamberSelected}
          hovered={chamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.03, 0]}
          size={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]}
          opacity={0.2}
          selected={chamberSelected}
          hovered={chamberHovered}
          studioTheme={studioTheme}
          quality={quality}
        />
        <group name="front_acrylic_wall" visible={!hideFrontWall}>
          <AcrylicPanel
            position={[0, 0, halfZ + 0.03]}
            size={[chamberLenX - 0.02, chamberH + 0.06, 0.06]}
            opacity={0.11}
            selected={chamberSelected}
            hovered={chamberHovered}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        </group>
      </group>

      {/* Anaerobic wastewater anolyte volume (non-blocking, excluded from CAD export) */}
      <mesh
        name="anolyte_fluid"
        position={[0, -0.04, 0]}
        raycast={NO_RAYCAST}
        userData={{ excludeFromCadExport: true }}
      >
        <boxGeometry args={[chamberLenX - 0.16, chamberH - 0.16, chamberZ - 0.14]} />
        <meshStandardMaterial
          color={anolyteColorHex}
          transparent
          opacity={isMicroscope ? 0.07 : 0.16}
          roughness={0.15}
          depthWrite={false}
        />
      </mesh>

      {/* Moving Anode Sub-Assembly (Anode + L2 Slice + Biofilm move smoothly together on Explode) */}
      <group ref={anodeMotionGroupRef}>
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

        {/* Live Computed L2 1D Cross-Section Field Overlay + Active-Zone Bracket (STRICTLY L2 only!) */}
        <L2FieldSlice3D
          fidelity={config.fidelity}
          l2Profile={snapshot.l2Profile}
          activeField={activeL2Field}
          anodeX={anodeX}
          anodeHalfX={anodeHalfX}
          anodeSide={anodeSide}
          isBrush={isBrush}
        />

        {/* Distinct EPS Hydrogel Film + Anchored Biofilm Micro-Colonies (tracks biofilmThicknessUm) */}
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

      {/* Open-Air Cathode Assembly (Catalyst layer + Microporous PTFE GDL + Fine Woven SS Screen + EPDM + Window) */}
      <group ref={cathodeMotionGroupRef} name="air_cathode_assembly" position={[cathodeX, 0, 0]}>
        {/* Optional electrolyte-facing separator; schematic log-scaled thickness (not to scale),
            cathode-side face fixed against the catalyst layer. */}
        {separatorResolved.present && separatorVisualT > 0 && (
          <mesh
            ref={separatorMeshRef}
            name="air_cathode_separator"
            position={[sepBaseX, 0, 0]}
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
            <boxGeometry args={[separatorVisualT, cathodeSide, cathodeSide]} />
            <meshStandardMaterial
              color={sepMatStyle.color}
              roughness={0.62}
              emissive={sepMatStyle.emissive}
              emissiveIntensity={sepMatStyle.emissiveIntensity}
            />
          </mesh>
        )}
        <group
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
          <AirCathodeStackMesh
            cathodeMat={cathodeMat}
            catalystLoadingMgPerCm2={config.catalystLoadingMgPerCm2}
            gdl={gdl}
            effectiveSw={effectiveSw}
            cathodeSide={cathodeSide}
            gdlBackingSide={gdlBackingSide}
            windowInner={windowInner}
            halfH={halfH}
            selected={cathodeSelected}
            hovered={cathodeHovered}
            quality={quality}
            texturePool={texturePool}
          />
        </group>

        {/* Hollow Black EPDM window gasket */}
        <group ref={rightGasketGroupRef} position={[0.056 + rightGasketShift, 0, 0]}>
          <HollowFramePlate
            name="air_cathode_epdm_gasket"
            position={[0, 0, 0]}
            outerY={chamberH + 0.08}
            outerZ={chamberZ + 0.08}
            innerY={windowInner}
            innerZ={windowInner}
            thicknessX={0.024}
            variant="epdm"
            studioTheme={studioTheme}
            texturePool={texturePool}
          />
        </group>

        {/* CNC-chamfered Hollow Clear Acrylic Clamping Window Plate */}
        <group ref={rightWindowGroupRef} position={[0.132 + rightWindowShift, 0, 0]}>
          <HollowFramePlate
            name="air_cathode_window_frame"
            position={[0, 0, 0]}
            outerY={chamberH + 0.28}
            outerZ={chamberZ + 0.28}
            innerY={windowInner}
            innerZ={windowInner}
            thicknessX={0.12}
            variant="acrylic"
            selected={selectedPart === 'airCathodeWindow'}
            hovered={hoveredPart === 'airCathodeWindow'}
            studioTheme={studioTheme}
            quality={quality}
            castShadow
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart('airCathodeWindow');
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onHoverPart?.('airCathodeWindow');
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              onHoverPart?.(null);
            }}
          />
        </group>
      </group>

      {/* Reference electrode probe + top sampling septum plug */}
      <ReferenceProbeHardware
        position={[probeX, halfH + 0.14, topPortZ]}
        selected={selectedPart === 'referenceProbe'}
        hovered={hoveredPart === 'referenceProbe'}
        onSelect={() => onSelectPart('referenceProbe')}
        onHoverChange={(h) => onHoverPart?.(h ? 'referenceProbe' : null)}
        quality={quality}
      />
      <mesh position={[septumX, halfH + 0.09, topPortZ]} castShadow>
        <cylinderGeometry args={[0.068, 0.064, 0.095, 14]} />
        <meshStandardMaterial color="#27272a" roughness={0.68} />
      </mesh>

      {/* Silicone feed tubing port welded smoothly to left acrylic endplate */}
      <group ref={leftTubingMotionRef}>
        <SiliconeTubingPort
          portPosition={[leftEndplateX - 0.08, 0.05, 0.08]}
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

      {/* Schematic internal ion stream (anode -> air-cathode) */}
      <IonTransportStream
        startX={anodeX + anodeHalfX + 0.06}
        endX={cathodeX - 0.08}
        spanY={ionSpan}
        spanZ={ionSpan}
        currentA={snapshot.outputs.currentA}
        visualMode={normalizedVisualMode}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />

      {/* Schematic parasitic O2 crossover (blocked at separator when installed; penetrates when membraneless) */}
      <OxygenCrossoverStream
        cathodeFaceX={cathodeX - 0.048}
        anodeFaceX={anodeX + anodeHalfX}
        separatorFaceX={cathodeX - 0.043 - separatorVisualT}
        hasSeparator={separatorResolved.present}
        spanY={ionSpan}
        spanZ={ionSpan}
        crossoverFluxMolPerS={snapshot.oxygenCrossoverFluxMolPerS}
        active={flowActivity.oxygenCrossover}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />

      {/* Physics-coupled translucent diffusing O2 arrival plumes approaching outer air-cathode face */}
      <AmbientOxygenPlumes
        faceX={cathodeX + 0.2 + rightWindowShift}
        spanY={cathodeSide}
        spanZ={cathodeSide}
        active={flowActivity.ambientOxygenPlumes}
        seed={config.seed}
        jLimO2Apm2={o2Transport.jLimO2Apm2}
        effectiveSw={effectiveSw}
        reducedMotion={reducedMotion}
      />
    </group>
  );
}
