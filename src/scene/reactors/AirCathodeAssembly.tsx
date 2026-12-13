import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  getAnodeMaterial,
  getCathodeMaterial,
  getGdl,
  getMembraneMaterial,
} from '../../data/catalogs/materials.ts';
import { resolveMembraneSeparator, resolveResearchOverrides } from '../../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import type { ProceduralTexturePool } from '../materials/proceduralTextures.ts';
import { separatorSchematicThickness } from '../separatorSchematic.ts';
import { L2FieldSlice3D } from '../overlays/L2FieldSlice3D.tsx';
import type {
  CameraPreset,
  GraphicsQuality,
  L2FieldKey,
  ReactorPartId,
  SceneVisualMode,
  StudioTheme,
} from '../types.ts';
import { AirCathodeStackMesh, AnodeElectrodeMesh } from './AnodeMeshes.tsx';
import {
  AcrylicPanel,
  BiofilmColonies,
  computeAirCathodeLayout,
  createSeededRng,
  ExplodedAlignmentGuides,
  ExternalResistorAssembly,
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

/** Ambient O2 molecules approaching the exterior face of the air-cathode (never inside anode) */
function AmbientOxygenCloud({
  faceX,
  spanY,
  spanZ,
  active,
  seed,
  reducedMotion = false,
}: {
  faceX: number;
  spanY: number;
  spanZ: number;
  active: boolean;
  seed: number;
  reducedMotion?: boolean;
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
    if (active && !reducedMotion) {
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
      const x = faceX + 0.42 * (1 - u) + 0.06;
      scratch.position.set(x, it.y + Math.cos(u * Math.PI * 2 + i) * 0.028, it.z);
      scratch.scale.setScalar(0.82 + 0.22 * Math.sin(u * Math.PI));
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} name="ambient_oxygen_markers" args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.03, 10, 10]} />
      <meshStandardMaterial color="#38bdf8" transparent opacity={0.82} roughness={0.18} />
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
  onSelectPart,
  texturePool,
  quality,
  activeL2Field,
  explodeOverride,
  cutawayOverride,
  reducedMotion = false,
}: ReactorAssemblyProps) {
  const anodeMat = getAnodeMaterial(config.anodeMaterialId);
  const cathodeMat = getCathodeMaterial(config.cathodeMaterialId);
  const gdl = getGdl(config.gdlId);
  const membrane = getMembraneMaterial(config.membraneMaterialId);
  const separatorVisualT = separatorSchematicThickness(
    resolveMembraneSeparator(config).effectiveThicknessM
  );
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

  const hideFrontWall =
    cutawayOverride !== undefined
      ? cutawayOverride
      : cameraPreset === 'cutaway' || cameraPreset === 'microscope';
  const isMicroscope = cameraPreset === 'microscope';

  const codRatio = Math.min(1, Math.max(0, snapshot.state.codKgPerM3 / 1.5));
  const anolyteColor = useMemo(() => {
    const low = new THREE.Color('#6b9bb3');
    const high = new THREE.Color('#8c6b3f');
    return low.clone().lerp(high, codRatio);
  }, [codRatio]);

  const chamberSelected = selectedPart === 'anodeChamber';
  const cathodeSelected = selectedPart === 'cathodeElectrode';

  // Keep top reference probe & sampling septum strictly inside the top acrylic plate
  const probeX = THREE.MathUtils.clamp((anodeX + cathodeX) * 0.5 - 0.12, -halfX + 0.2, halfX - 0.28);
  const septumX = THREE.MathUtils.clamp(probeX + 0.34, -halfX + 0.24, halfX - 0.22);
  const topPortZ = -halfZ * 0.42;

  const gdlBackingSide = Math.min(Math.min(chamberH, chamberZ) - 0.04, cathodeSide + 0.06);
  const windowInner = THREE.MathUtils.clamp(cathodeSide - 0.06, 0.24, Math.min(chamberH, chamberZ) * 0.74);
  const ionSpan = Math.min(anodeSide, cathodeSide);
  const anodeCollectorOffsetX =
    !isBrush && config.anodeCollectorGeometry === 'back_plate' ? -anodeHalfX + 0.01 : 0;

  const leftEndplateX = -halfX - 0.08 - explode * 1.02;
  const rightGasketShift = explode * 0.28;
  const rightWindowShift = explode * 0.52;

  return (
    <group name="air_cathode_mfc_reactor">
      {/* Matte anodized laboratory benchtop baseplate with subtle machined silver perimeter trim */}
      <group position={[0, baseY - 0.05, 0.24]} name="lab_baseplate">
        <mesh receiveShadow castShadow>
          <boxGeometry args={[baseWidthX, 0.1, baseDepthZ]} />
          <meshStandardMaterial
            color={studioTheme === 'dark' ? '#131822' : '#1f242c'}
            roughness={0.56}
            metalness={0.26}
          />
        </mesh>
        <mesh position={[0, 0.051, 0]}>
          <boxGeometry args={[baseWidthX - 0.06, 0.006, baseDepthZ - 0.06]} />
          <meshStandardMaterial
            color={studioTheme === 'dark' ? '#252e3e' : '#333c48'}
            roughness={0.44}
            metalness={0.45}
          />
        </mesh>
      </group>

      {/* Four stainless-steel threaded tie rods + instanced hex nuts & dual washers */}
      <TieRodFrame
        halfX={halfX + explode * 0.95}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        selected={selectedPart === 'tieRods'}
        onSelect={() => onSelectPart('tieRods')}
        texturePool={texturePool}
      />

      {/* Dashed technical assembly axis lines in Exploded View */}
      <ExplodedAlignmentGuides
        spanHalfX={halfX + explode * 1.48}
        halfY={halfH + 0.07}
        halfZ={halfZ + 0.07}
        visible={explode > 0.05}
        studioTheme={studioTheme}
      />

      {/* Left clear CNC-beveled acrylic endplate + perimeter EPDM O-ring gasket */}
      <group position={[leftEndplateX, 0, 0]}>
        <AcrylicPanel
          name="left_acrylic_endplate"
          size={[0.12, chamberH + 0.28, chamberZ + 0.28]}
          opacity={0.28}
          selected={chamberSelected}
          studioTheme={studioTheme}
          quality={quality}
          castShadow
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('anodeChamber');
          }}
        />
        <HollowFramePlate
          name="left_epdm_gasket"
          position={[0.074 + explode * 0.24, 0, 0]}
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

      {/* Main crystal-clear PMMA chamber body walls */}
      <group
        name="anode_chamber_walls"
        onClick={(e) => {
          e.stopPropagation();
          onSelectPart('anodeChamber');
        }}
      >
        <AcrylicPanel
          position={[0, 0, -halfZ - 0.03]}
          size={[chamberLenX - 0.02, chamberH + 0.06, 0.06]}
          opacity={0.18}
          selected={chamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, -halfH - 0.03, 0]}
          size={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]}
          opacity={0.24}
          selected={chamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        <AcrylicPanel
          position={[0, halfH + 0.03, 0]}
          size={[chamberLenX - 0.02, 0.06, chamberZ + 0.08]}
          opacity={0.2}
          selected={chamberSelected}
          studioTheme={studioTheme}
          quality={quality}
        />
        {!hideFrontWall && (
          <AcrylicPanel
            position={[0, 0, halfZ + 0.03]}
            size={[chamberLenX - 0.02, chamberH + 0.06, 0.06]}
            opacity={0.11}
            selected={chamberSelected}
            studioTheme={studioTheme}
            quality={quality}
            nonBlocking
          />
        )}
      </group>

      {/* Anaerobic wastewater anolyte volume (non-blocking, reduced haze so electrode textures shine) */}
      <mesh name="anolyte_fluid" position={[0, -0.04, 0]} raycast={NO_RAYCAST}>
        <boxGeometry args={[chamberLenX - 0.16, chamberH - 0.16, chamberZ - 0.14]} />
        <meshStandardMaterial
          color={anolyteColor}
          transparent
          opacity={isMicroscope ? 0.07 : hideFrontWall ? 0.16 : visualMode === 'biofilm' ? 0.16 : 0.24}
          roughness={0.15}
          depthWrite={false}
        />
      </mesh>

      {/* Procedurally PBR-textured Anode Electrode (distinct by material class & scaled thickness L_a) */}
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

      {/* Live Computed L2 1D Cross-Section Field Overlay (STRICTLY active only in L2!) */}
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
        visualMode={visualMode}
        cameraPreset={cameraPreset}
        selected={selectedPart === 'biofilm'}
        onSelect={() => onSelectPart('biofilm')}
        shape={isBrush ? 'brush' : 'plate'}
        brushRadius={anodeHalfX}
        quality={quality}
      />

      {/* Open-Air Cathode Assembly (Catalyst layer + Microporous PTFE GDL + Fine Woven SS Screen + EPDM + Window) */}
      <group name="air_cathode_assembly" position={[cathodeX, 0, 0]}>
        {/* Optional electrolyte-facing separator; schematic log-scaled thickness (not to scale),
            cathode-side face fixed against the catalyst layer. */}
        {membrane.id !== 'membraneless' && separatorVisualT > 0 && (
          <mesh
            name="air_cathode_separator"
            position={[-0.043 - separatorVisualT / 2 - explode * 0.18, 0, 0]}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPart('membrane');
            }}
          >
            <boxGeometry args={[separatorVisualT, cathodeSide, cathodeSide]} />
            <meshStandardMaterial
              color={membrane.color}
              roughness={0.65}
              emissive={selectedPart === 'membrane' ? '#0284c7' : '#000000'}
              emissiveIntensity={selectedPart === 'membrane' ? 0.4 : 0}
            />
          </mesh>
        )}
        <group
          onClick={(e) => {
            e.stopPropagation();
            onSelectPart('cathodeElectrode');
          }}
        >
          <AirCathodeStackMesh
            cathodeMat={cathodeMat}
            gdl={gdl}
            effectiveSw={effectiveSw}
            cathodeSide={cathodeSide}
            gdlBackingSide={gdlBackingSide}
            windowInner={windowInner}
            halfH={halfH}
            selected={cathodeSelected}
            texturePool={texturePool}
          />
        </group>

        {/* Hollow Black EPDM window gasket */}
        <HollowFramePlate
          name="air_cathode_epdm_gasket"
          position={[0.056 + rightGasketShift, 0, 0]}
          outerY={chamberH + 0.08}
          outerZ={chamberZ + 0.08}
          innerY={windowInner}
          innerZ={windowInner}
          thicknessX={0.024}
          variant="epdm"
          studioTheme={studioTheme}
          texturePool={texturePool}
        />

        {/* CNC-chamfered Hollow Clear Acrylic Clamping Window Plate */}
        <HollowFramePlate
          name="air_cathode_window_frame"
          position={[0.132 + rightWindowShift, 0, 0]}
          outerY={chamberH + 0.28}
          outerZ={chamberZ + 0.28}
          innerY={windowInner}
          innerZ={windowInner}
          thicknessX={0.12}
          variant="acrylic"
          selected={selectedPart === 'airCathodeWindow'}
          studioTheme={studioTheme}
          quality={quality}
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
        <cylinderGeometry args={[0.068, 0.064, 0.095, 14]} />
        <meshStandardMaterial color="#27272a" roughness={0.68} />
      </mesh>

      {/* Silicone feed tubing port on the left acrylic endplate */}
      <SiliconeTubingPort
        portPosition={[leftEndplateX - 0.08, 0.05, 0.08]}
        outletDirection={-1}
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

      {/* Schematic internal ion stream (anode -> air-cathode) */}
      <IonTransportStream
        startX={anodeX + anodeHalfX + 0.06}
        endX={cathodeX - 0.08}
        spanY={ionSpan}
        spanZ={ionSpan}
        currentA={snapshot.outputs.currentA}
        visualMode={visualMode}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />

      {/* Ambient O2 markers approaching ONLY the outer air-breathing cathode face */}
      <AmbientOxygenCloud
        faceX={cathodeX + 0.2 + rightWindowShift}
        spanY={cathodeSide}
        spanZ={cathodeSide}
        active={visualMode === 'flow'}
        seed={config.seed}
        reducedMotion={reducedMotion}
      />
    </group>
  );
}
