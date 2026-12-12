import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { resolveElectrodeAreas } from '../../simulation/engine.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import type { ProceduralTexturePool } from '../materials/proceduralTextures.ts';
import type {
  CameraPreset,
  GraphicsQuality,
  ReactorPartId,
  SceneVisualMode,
  StudioTheme,
} from '../types.ts';

/** Deterministic PRNG (Mulberry32) so 3D visual placement never uses Math.random() */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface AirCathodeLayout {
  scale: number;
  explode: number;
  isBrush: boolean;
  chamberLenX: number;
  chamberH: number;
  chamberZ: number;
  halfX: number;
  halfH: number;
  halfZ: number;
  baseY: number;
  floorY: number;
  /** Back-compat alias for anodeSide consumed by StudioScene microscope camera targeting */
  electrodeSide: number;
  anodeSide: number;
  cathodeSide: number;
  anodeHalfX: number;
  spacingScene: number;
  anodeX: number;
  cathodeX: number;
  baseWidthX: number;
  baseDepthZ: number;
}

export interface DualChamberLayout {
  scale: number;
  explode: number;
  isBrush: boolean;
  halfCellLenX: number;
  chamberH: number;
  chamberZ: number;
  bridgeGap: number;
  halfH: number;
  halfZ: number;
  baseY: number;
  floorY: number;
  leftCenterX: number;
  rightCenterX: number;
  outerHalfX: number;
  /** Back-compat alias for anodeSide consumed by StudioScene microscope camera targeting */
  electrodeSide: number;
  anodeSide: number;
  cathodeSide: number;
  anodeHalfX: number;
  anodeX: number;
  cathodeX: number;
}

/**
 * Single source of truth for Air-Cathode parametric 3D layout (consumed by both
 * AirCathodeAssembly and StudioScene camera targeting so Microscope framing never drifts).
 */
export function computeAirCathodeLayout(
  config: SimulationConfig,
  cameraPreset: CameraPreset,
  explodeOverride?: number
): AirCathodeLayout {
  const scale = 20;
  const explodeFactor =
    explodeOverride !== undefined ? THREE.MathUtils.clamp(explodeOverride, 0, 1.5) : cameraPreset === 'exploded' ? 1 : 0;
  // 1.25x wider clean axial separation for museum-grade Exploded View legibility
  const explode = explodeFactor * 0.74;
  const isBrush = config.anodeMaterialId === 'graphite-brush';
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);

  const chamberH = THREE.MathUtils.clamp(config.geometry.heightM * scale, 1.0, 2.2);
  const chamberZ = THREE.MathUtils.clamp(config.geometry.widthM * scale, 1.0, 2.2);
  const maxSide = Math.min(chamberH, chamberZ) * 0.76;
  const anodeSide = THREE.MathUtils.clamp(Math.sqrt(anodeAreaM2) * scale, 0.36, maxSide);
  const cathodeSide = THREE.MathUtils.clamp(Math.sqrt(cathodeAreaM2) * scale, 0.36, maxSide);

  const rawThicknessScene = (config.anodeThicknessM ?? 0.0064) * scale;
  const anodeHalfX = isBrush
    ? THREE.MathUtils.clamp(Math.max(anodeSide * 0.14, rawThicknessScene * 0.55), 0.08, 0.28)
    : THREE.MathUtils.clamp(rawThicknessScene * 0.5, 0.018, 0.3);
  const minSurfaceGapScene = 0.14;
  const minSpacingScene = anodeHalfX + minSurfaceGapScene;

  const isFixedDepth = config.gapConvention === 'fixed_chamber_depth';
  const chamberLenX = THREE.MathUtils.clamp(
    Math.max(
      config.geometry.depthM,
      isFixedDepth ? config.geometry.depthM : config.electrodeSpacingM + config.anodeThicknessM + 0.022
    ) * scale,
    Math.max(1.1, minSpacingScene + anodeHalfX + 0.36),
    2.65
  );

  const halfX = chamberLenX * 0.5;
  const halfH = chamberH * 0.5;
  const halfZ = chamberZ * 0.5;
  const baseY = -halfH - 0.14;
  const floorY = -halfH - 0.245;

  const cathodeBaseX = halfX - 0.06;
  const backWallLimitX = -halfX + 0.16 + anodeHalfX;
  const maxSpacingScene = Math.max(minSpacingScene, cathodeBaseX - backWallLimitX);
  let anodeBaseX: number;
  let spacingScene: number;
  if (isFixedDepth) {
    const fixedBackX = Math.max(-halfX + 0.18, cathodeBaseX - config.geometry.depthM * scale * 0.72);
    anodeBaseX = THREE.MathUtils.clamp(
      fixedBackX + anodeHalfX,
      backWallLimitX,
      cathodeBaseX - minSpacingScene
    );
    spacingScene = cathodeBaseX - anodeBaseX;
  } else {
    const desiredCenterSpacing = config.electrodeSpacingM * scale + anodeHalfX;
    spacingScene = THREE.MathUtils.clamp(desiredCenterSpacing, minSpacingScene, maxSpacingScene);
    anodeBaseX = cathodeBaseX - spacingScene;
  }

  const cathodeX = cathodeBaseX + explode * 1.05;
  const anodeX = anodeBaseX - explode * 0.42;

  const baseWidthX = chamberLenX + 1.55 + explode * 2.1;
  const baseDepthZ = chamberZ + 1.65;

  return {
    scale,
    explode,
    isBrush,
    chamberLenX,
    chamberH,
    chamberZ,
    halfX,
    halfH,
    halfZ,
    baseY,
    floorY,
    electrodeSide: anodeSide,
    anodeSide,
    cathodeSide,
    anodeHalfX,
    spacingScene,
    anodeX,
    cathodeX,
    baseWidthX,
    baseDepthZ,
  };
}

/**
 * Single source of truth for Dual-Chamber H-Cell parametric 3D layout.
 */
export function computeDualChamberLayout(
  config: SimulationConfig,
  cameraPreset: CameraPreset,
  explodeOverride?: number
): DualChamberLayout {
  const scale = 18;
  const explodeFactor =
    explodeOverride !== undefined ? THREE.MathUtils.clamp(explodeOverride, 0, 1.5) : cameraPreset === 'exploded' ? 1 : 0;
  const explode = explodeFactor * 0.64;
  const isBrush = config.anodeMaterialId === 'graphite-brush';
  const { anodeAreaM2, cathodeAreaM2 } = resolveElectrodeAreas(config);

  const halfCellLenX = THREE.MathUtils.clamp(config.geometry.depthM * scale, 0.95, 1.85);
  const chamberH = THREE.MathUtils.clamp(config.geometry.heightM * scale, 1.0, 2.0);
  const chamberZ = THREE.MathUtils.clamp(config.geometry.widthM * scale, 1.0, 2.0);
  const bridgeGap = THREE.MathUtils.clamp(config.electrodeSpacingM * scale * 0.3, 0.16, 0.44);

  const halfH = chamberH * 0.5;
  const halfZ = chamberZ * 0.5;
  const baseY = -halfH - 0.14;
  const floorY = -halfH - 0.245;

  const leftCenterX = -(halfCellLenX * 0.5 + bridgeGap * 0.5 + explode);
  const rightCenterX = +(halfCellLenX * 0.5 + bridgeGap * 0.5 + explode);
  const outerHalfX = Math.abs(rightCenterX) + halfCellLenX * 0.5;

  const maxSide = Math.min(chamberH, chamberZ) * 0.74;
  const anodeSide = THREE.MathUtils.clamp(Math.sqrt(anodeAreaM2) * scale, 0.36, maxSide);
  const cathodeSide = THREE.MathUtils.clamp(Math.sqrt(cathodeAreaM2) * scale, 0.36, maxSide);
  const rawThicknessScene = (config.anodeThicknessM ?? 0.0012) * scale;
  const anodeHalfX = isBrush
    ? THREE.MathUtils.clamp(Math.max(anodeSide * 0.135, rawThicknessScene * 0.5), 0.08, 0.22)
    : THREE.MathUtils.clamp(rawThicknessScene * 0.5, 0.018, 0.24);

  const leftMinX = leftCenterX - halfCellLenX * 0.5 + anodeHalfX + 0.13;
  const leftMaxX = leftCenterX + halfCellLenX * 0.5 - anodeHalfX - 0.13;
  const rightMinX = rightCenterX - halfCellLenX * 0.5 + 0.13;
  const rightMaxX = rightCenterX + halfCellLenX * 0.5 - 0.13;

  const desiredHalfSpacing = config.electrodeSpacingM * scale * 0.5;
  const anodeX = THREE.MathUtils.clamp(-desiredHalfSpacing - explode * 0.78, leftMinX, leftMaxX);
  const cathodeX = THREE.MathUtils.clamp(desiredHalfSpacing + explode * 0.78, rightMinX, rightMaxX);

  return {
    scale,
    explode,
    isBrush,
    halfCellLenX,
    chamberH,
    chamberZ,
    bridgeGap,
    halfH,
    halfZ,
    baseY,
    floorY,
    leftCenterX,
    rightCenterX,
    outerHalfX,
    electrodeSide: anodeSide,
    anodeSide,
    cathodeSide,
    anodeHalfX,
    anodeX,
    cathodeX,
  };
}

const SELECTION_BLEND_COLOR = new THREE.Color('#38bdf8');
const SELECTION_SCRATCH_COLOR = new THREE.Color();

export function getSelectionMaterialProps(
  selected: boolean,
  baseColor: string,
  kind: 'solid' | 'acrylic' | 'membrane' = 'solid'
): { color: string; emissive: string; emissiveIntensity: number } {
  if (!selected) {
    return { color: baseColor, emissive: '#000000', emissiveIntensity: 0 };
  }
  if (kind === 'acrylic') {
    return { color: '#bae6fd', emissive: '#0284c7', emissiveIntensity: 0.22 };
  }
  if (kind === 'membrane') {
    return { color: baseColor, emissive: '#0284c7', emissiveIntensity: 0.42 };
  }
  SELECTION_SCRATCH_COLOR.set(baseColor).lerp(SELECTION_BLEND_COLOR, 0.3);
  return {
    color: `#${SELECTION_SCRATCH_COLOR.getHexString()}`,
    emissive: '#0284c7',
    emissiveIntensity: 0.48,
  };
}

export function selectTint(selectedPart: ReactorPartId | null, part: ReactorPartId, baseColor: string): string {
  return getSelectionMaterialProps(selectedPart === part, baseColor, 'solid').color;
}

const NO_RAYCAST_FN = () => null;

/**
 * Crystal-clear CNC-machined PMMA acrylic panel with low-haze clearcoat specular optics
 * and razor-sharp machined edge rim lines (strictly disposes its BoxGeometry + EdgesGeometry).
 */
export function AcrylicPanel({
  size,
  position = [0, 0, 0],
  opacity = 0.2,
  selected = false,
  studioTheme = 'light',
  quality = 'high',
  castShadow = false,
  nonBlocking = false,
  name,
  onClick,
}: {
  size: [number, number, number];
  position?: [number, number, number];
  opacity?: number;
  selected?: boolean;
  studioTheme?: StudioTheme;
  quality?: GraphicsQuality;
  castShadow?: boolean;
  nonBlocking?: boolean;
  name?: string;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const [sx, sy, sz] = size;
  const { boxGeo, edgesGeo } = useMemo(() => {
    const b = new THREE.BoxGeometry(sx, sy, sz);
    const e = new THREE.EdgesGeometry(b);
    return { boxGeo: b, edgesGeo: e };
  }, [sx, sy, sz]);

  useEffect(() => {
    return () => {
      boxGeo.dispose();
      edgesGeo.dispose();
    };
  }, [boxGeo, edgesGeo]);

  const baseTint = studioTheme === 'dark' ? '#c8e2f8' : '#e6f2fc';
  const style = getSelectionMaterialProps(selected, baseTint, 'acrylic');
  const edgeColor = selected
    ? '#38bdf8'
    : studioTheme === 'dark'
      ? '#93c5fd'
      : '#64748b';
  const edgeOpacity = selected ? 0.85 : studioTheme === 'dark' ? 0.46 : 0.38;

  return (
    <group position={position} name={name}>
      <mesh
        geometry={boxGeo}
        castShadow={castShadow}
        raycast={nonBlocking ? NO_RAYCAST_FN : undefined}
        onClick={nonBlocking ? undefined : onClick}
      >
        {quality === 'eco' ? (
          <meshStandardMaterial
            color={style.color}
            emissive={style.emissive}
            emissiveIntensity={style.emissiveIntensity}
            transparent
            opacity={selected ? Math.min(0.45, opacity + 0.14) : opacity}
            roughness={0.08}
            metalness={0.08}
            depthWrite={false}
          />
        ) : (
          <meshPhysicalMaterial
            color={style.color}
            emissive={style.emissive}
            emissiveIntensity={style.emissiveIntensity}
            transparent
            opacity={selected ? Math.min(0.45, opacity + 0.14) : opacity}
            roughness={0.05}
            metalness={0.02}
            clearcoat={1.0}
            clearcoatRoughness={0.05}
            reflectivity={0.92}
            envMapIntensity={1.55}
            depthWrite={false}
          />
        )}
      </mesh>
      <lineSegments geometry={edgesGeo} raycast={NO_RAYCAST_FN}>
        <lineBasicMaterial color={edgeColor} transparent opacity={edgeOpacity} />
      </lineSegments>
    </group>
  );
}

/**
 * Builds a clean hollow rectangular frame extruded along X (open window facing ±X).
 * Supports subtly chamfered CNC PMMA acrylic clamping plates (with crisp architectural edge lines)
 * and matte textured EPDM rubber perimeter gaskets.
 */
export function HollowFramePlate({
  outerY,
  outerZ,
  innerY,
  innerZ,
  thicknessX,
  position = [0, 0, 0],
  variant,
  selected = false,
  studioTheme = 'light',
  quality = 'high',
  texturePool,
  castShadow = false,
  name,
  onClick,
}: {
  outerY: number;
  outerZ: number;
  innerY: number;
  innerZ: number;
  thicknessX: number;
  position?: [number, number, number];
  variant: 'epdm' | 'acrylic';
  selected?: boolean;
  studioTheme?: StudioTheme;
  quality?: GraphicsQuality;
  texturePool?: ProceduralTexturePool;
  castShadow?: boolean;
  name?: string;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const { geometry, edgesGeo } = useMemo(() => {
    const safeOuterZ = Math.max(0.24, outerZ);
    const safeOuterY = Math.max(0.24, outerY);
    const safeInnerZ = THREE.MathUtils.clamp(innerZ, 0.12, safeOuterZ - 0.06);
    const safeInnerY = THREE.MathUtils.clamp(innerY, 0.12, safeOuterY - 0.06);

    const hz = safeOuterZ * 0.5;
    const hy = safeOuterY * 0.5;
    const ihz = safeInnerZ * 0.5;
    const ihy = safeInnerY * 0.5;

    const shape = new THREE.Shape();
    shape.moveTo(-hz, -hy);
    shape.lineTo(hz, -hy);
    shape.lineTo(hz, hy);
    shape.lineTo(-hz, hy);
    shape.closePath();

    const hole = new THREE.Path();
    hole.moveTo(-ihz, -ihy);
    hole.lineTo(-ihz, ihy);
    hole.lineTo(ihz, ihy);
    hole.lineTo(ihz, -ihy);
    hole.closePath();
    shape.holes.push(hole);

    const bevel = variant === 'acrylic' && thicknessX >= 0.04;
    const bevelSize = bevel ? 0.008 : 0;
    const coreDepth = Math.max(0.008, thicknessX - bevelSize * 2);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: coreDepth,
      bevelEnabled: bevel,
      bevelThickness: bevelSize,
      bevelSize,
      bevelSegments: 2,
      curveSegments: 1,
    });
    geo.translate(0, 0, -coreDepth * 0.5);
    geo.rotateY(Math.PI / 2);
    geo.computeVertexNormals();

    const edges = variant === 'acrylic' ? new THREE.EdgesGeometry(geo, 24) : null;
    return { geometry: geo, edgesGeo: edges };
  }, [outerY, outerZ, innerY, innerZ, thicknessX, variant]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      edgesGeo?.dispose();
    };
  }, [geometry, edgesGeo]);

  const epdmPbr = useMemo(
    () => (variant === 'epdm' && texturePool ? texturePool.get('epdm-rubber', '#17191e') : null),
    [variant, texturePool]
  );

  const acrylicTint = studioTheme === 'dark' ? '#c8e2f8' : '#e6f2fc';
  const acrylicStyle = getSelectionMaterialProps(selected, acrylicTint, 'acrylic');
  const edgeColor = selected ? '#38bdf8' : studioTheme === 'dark' ? '#93c5fd' : '#64748b';

  return (
    <group position={position} name={name}>
      <mesh geometry={geometry} castShadow={castShadow} onClick={onClick}>
        {variant === 'epdm' ? (
          <meshStandardMaterial
            map={epdmPbr?.map}
            bumpMap={epdmPbr?.bumpMap}
            bumpScale={0.008}
            roughnessMap={epdmPbr?.roughnessMap}
            color={epdmPbr ? '#ffffff' : '#16181d'}
            roughness={0.88}
            metalness={0.04}
          />
        ) : quality === 'eco' ? (
          <meshStandardMaterial
            color={acrylicStyle.color}
            emissive={acrylicStyle.emissive}
            emissiveIntensity={acrylicStyle.emissiveIntensity}
            transparent
            opacity={selected ? 0.44 : 0.28}
            roughness={0.09}
            metalness={0.08}
            depthWrite={false}
          />
        ) : (
          <meshPhysicalMaterial
            color={acrylicStyle.color}
            emissive={acrylicStyle.emissive}
            emissiveIntensity={acrylicStyle.emissiveIntensity}
            transparent
            opacity={selected ? 0.44 : 0.28}
            roughness={0.05}
            metalness={0.02}
            clearcoat={1.0}
            clearcoatRoughness={0.05}
            reflectivity={0.92}
            envMapIntensity={1.6}
            depthWrite={false}
          />
        )}
      </mesh>
      {edgesGeo && (
        <lineSegments geometry={edgesGeo} raycast={NO_RAYCAST_FN}>
          <lineBasicMaterial
            color={edgeColor}
            transparent
            opacity={selected ? 0.85 : studioTheme === 'dark' ? 0.48 : 0.4}
          />
        </lineSegments>
      )}
    </group>
  );
}

/**
 * Legacy-compatible GraphiteBrushAnode wrapper retained for external callers.
 */
export function GraphiteBrushAnode({
  electrodeSide,
  brushRadius,
  halfH,
  baseColor,
  seed,
  selected,
}: {
  electrodeSide: number;
  brushRadius: number;
  halfH: number;
  baseColor: string;
  seed: number;
  selected: boolean;
}) {
  const bristleCount = 264;
  const bristleRef = useRef<THREE.InstancedMesh>(null);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const upAxis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const dirVec = useMemo(() => new THREE.Vector3(), []);

  const brushHeight = electrodeSide * 0.92;
  const bristles = useMemo(() => {
    const rng = createSeededRng(seed + 5151);
    return Array.from({ length: bristleCount }, (_, idx) => {
      const frac = idx / Math.max(1, bristleCount - 1);
      const y = (frac - 0.5) * brushHeight * 0.96 + (rng() - 0.5) * 0.012;
      const theta = idx * 2.39996323 + (rng() - 0.5) * 0.24;
      const pitch = (rng() - 0.5) * 0.3;
      const length = brushRadius * (0.84 + rng() * 0.24);
      const thickness = 0.0046 + rng() * 0.0028;
      return { y, theta, pitch, length, thickness };
    });
  }, [seed, brushHeight, brushRadius]);

  useEffect(() => {
    const mesh = bristleRef.current;
    if (!mesh) return;
    for (let i = 0; i < bristleCount; i++) {
      const b = bristles[i];
      const cosP = Math.cos(b.pitch);
      dirVec.set(Math.cos(b.theta) * cosP, Math.sin(b.pitch), Math.sin(b.theta) * cosP).normalize();
      scratch.position.set(
        dirVec.x * (b.length * 0.5 + 0.016),
        b.y + dirVec.y * (b.length * 0.5),
        dirVec.z * (b.length * 0.5 + 0.016)
      );
      scratch.quaternion.setFromUnitVectors(upAxis, dirVec);
      scratch.scale.set(b.thickness, b.length, b.thickness);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [bristles, scratch, upAxis, dirVec]);

  const fiberStyle = getSelectionMaterialProps(selected, baseColor, 'solid');
  const coreSpan = brushHeight + 0.24;

  return (
    <group name="graphite_brush_anode">
      <mesh position={[-0.012, 0, -0.008]} castShadow>
        <cylinderGeometry args={[0.017, 0.017, coreSpan, 10]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.24} />
      </mesh>
      <mesh position={[0.012, 0, 0.008]} castShadow>
        <cylinderGeometry args={[0.017, 0.017, coreSpan, 10]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.24} />
      </mesh>
      <mesh castShadow>
        <cylinderGeometry args={[brushRadius * 0.42, brushRadius * 0.42, brushHeight, 16]} />
        <meshStandardMaterial
          color={fiberStyle.color}
          emissive={fiberStyle.emissive}
          emissiveIntensity={fiberStyle.emissiveIntensity}
          roughness={0.92}
          metalness={0.1}
        />
      </mesh>
      <instancedMesh
        ref={bristleRef}
        name="graphite_brush_bristles"
        args={[undefined, undefined, bristleCount]}
        castShadow
      >
        <cylinderGeometry args={[0.72, 1.0, 1.0, 6]} />
        <meshStandardMaterial
          color={fiberStyle.color}
          emissive={fiberStyle.emissive}
          emissiveIntensity={fiberStyle.emissiveIntensity}
          roughness={0.88}
          metalness={0.14}
        />
      </instancedMesh>
      <mesh position={[0, halfH * 0.5 + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
        <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
      </mesh>
    </group>
  );
}

/**
 * Four corner stainless-steel threaded tie rods with instanced stainless hex nuts,
 * machined steel flat washers, and black EPDM clamping washers (4 total draw calls).
 */
export function TieRodFrame({
  halfX,
  halfY,
  halfZ,
  selected,
  onSelect,
  texturePool,
}: {
  halfX: number;
  halfY: number;
  halfZ: number;
  selected: boolean;
  onSelect: () => void;
  texturePool?: ProceduralTexturePool;
}) {
  const rodLength = halfX * 2 + 0.56;
  const rodRef = useRef<THREE.InstancedMesh>(null);
  const nutRef = useRef<THREE.InstancedMesh>(null);
  const steelWasherRef = useRef<THREE.InstancedMesh>(null);
  const epdmWasherRef = useRef<THREE.InstancedMesh>(null);
  const scratch = useMemo(() => new THREE.Object3D(), []);

  const threadPbr = useMemo(
    () => (texturePool ? texturePool.get('threaded-steel', '#cbd5e1') : null),
    [texturePool]
  );

  useEffect(() => {
    const corners: Array<[number, number]> = [
      [-halfY, -halfZ],
      [-halfY, halfZ],
      [halfY, -halfZ],
      [halfY, halfZ],
    ];

    const rods = rodRef.current;
    const nuts = nutRef.current;
    const sWashers = steelWasherRef.current;
    const eWashers = epdmWasherRef.current;

    if (rods) {
      corners.forEach(([cy, cz], i) => {
        scratch.position.set(0, cy, cz);
        scratch.rotation.set(0, 0, Math.PI / 2);
        scratch.scale.set(1, rodLength, 1);
        scratch.updateMatrix();
        rods.setMatrixAt(i, scratch.matrix);
      });
      rods.instanceMatrix.needsUpdate = true;
    }

    let idx = 0;
    for (const [cy, cz] of corners) {
      for (const side of [-1, 1]) {
        const baseX = side * (halfX + 0.135);
        if (eWashers) {
          scratch.position.set(baseX, cy, cz);
          scratch.rotation.set(0, 0, Math.PI / 2);
          scratch.scale.set(1, 1, 1);
          scratch.updateMatrix();
          eWashers.setMatrixAt(idx, scratch.matrix);
        }
        if (sWashers) {
          scratch.position.set(baseX + side * 0.02, cy, cz);
          scratch.rotation.set(0, 0, Math.PI / 2);
          scratch.scale.set(1, 1, 1);
          scratch.updateMatrix();
          sWashers.setMatrixAt(idx, scratch.matrix);
        }
        if (nuts) {
          scratch.position.set(baseX + side * 0.056, cy, cz);
          scratch.rotation.set(0, 0, Math.PI / 2);
          scratch.scale.set(1, 1, 1);
          scratch.updateMatrix();
          nuts.setMatrixAt(idx, scratch.matrix);
        }
        idx++;
      }
    }
    if (eWashers) eWashers.instanceMatrix.needsUpdate = true;
    if (sWashers) sWashers.instanceMatrix.needsUpdate = true;
    if (nuts) nuts.instanceMatrix.needsUpdate = true;
  }, [halfX, halfY, halfZ, rodLength, scratch]);

  const steelStyle = getSelectionMaterialProps(selected, '#cbd5e1', 'solid');

  return (
    <group
      name="tie_rods_assembly"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <instancedMesh ref={rodRef} args={[undefined, undefined, 4]} castShadow frustumCulled={false}>
        <cylinderGeometry args={[0.025, 0.025, 1, 14]} />
        <meshStandardMaterial
          map={threadPbr?.map}
          bumpMap={threadPbr?.bumpMap}
          bumpScale={threadPbr?.bumpScale ?? 0.02}
          roughnessMap={threadPbr?.roughnessMap}
          color={threadPbr ? (selected ? '#7dd3fc' : '#ffffff') : steelStyle.color}
          emissive={steelStyle.emissive}
          emissiveIntensity={steelStyle.emissiveIntensity}
          metalness={0.88}
          roughness={0.24}
        />
      </instancedMesh>

      {/* Black EPDM compression washers */}
      <instancedMesh ref={epdmWasherRef} args={[undefined, undefined, 8]} frustumCulled={false}>
        <cylinderGeometry args={[0.072, 0.072, 0.02, 16]} />
        <meshStandardMaterial color="#18181b" roughness={0.86} metalness={0.05} />
      </instancedMesh>

      {/* Machined stainless steel flat washers */}
      <instancedMesh ref={steelWasherRef} args={[undefined, undefined, 8]} frustumCulled={false}>
        <cylinderGeometry args={[0.068, 0.068, 0.016, 16]} />
        <meshStandardMaterial
          color={steelStyle.color}
          emissive={steelStyle.emissive}
          emissiveIntensity={steelStyle.emissiveIntensity}
          metalness={0.92}
          roughness={0.2}
        />
      </instancedMesh>

      {/* Stainless steel hex nuts */}
      <instancedMesh ref={nutRef} args={[undefined, undefined, 8]} castShadow frustumCulled={false}>
        <cylinderGeometry args={[0.056, 0.056, 0.052, 6]} />
        <meshStandardMaterial
          color={steelStyle.color}
          emissive={steelStyle.emissive}
          emissiveIntensity={steelStyle.emissiveIntensity}
          metalness={0.9}
          roughness={0.22}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Technical dashed alignment guide lines visible along the assembly axis in Exploded View.
 * Strictly disposes its BufferGeometry on prop change or unmount.
 */
export function ExplodedAlignmentGuides({
  spanHalfX,
  halfY,
  halfZ,
  visible,
  studioTheme = 'light',
}: {
  spanHalfX: number;
  halfY: number;
  halfZ: number;
  visible: boolean;
  studioTheme?: StudioTheme;
}) {
  const geometry = useMemo(() => {
    const pts: number[] = [];
    const axes: Array<[number, number]> = [
      [0, 0],
      [-halfY, -halfZ],
      [-halfY, halfZ],
      [halfY, -halfZ],
      [halfY, halfZ],
    ];
    for (const [y, z] of axes) {
      pts.push(-spanHalfX, y, z, spanHalfX, y, z);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return geo;
  }, [spanHalfX, halfY, halfZ]);

  const lineRef = useRef<THREE.LineSegments>(null);

  useEffect(() => {
    lineRef.current?.computeLineDistances();
  }, [geometry, visible]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  if (!visible) return null;

  return (
    <lineSegments ref={lineRef} geometry={geometry} name="exploded_alignment_guides" raycast={NO_RAYCAST_FN}>
      <lineDashedMaterial
        color={studioTheme === 'dark' ? '#38bdf8' : '#0284c7'}
        dashSize={0.08}
        gapSize={0.05}
        transparent
        opacity={0.62}
      />
    </lineSegments>
  );
}

function formatLoadOhms(rOhm: number | undefined): string {
  if (rOhm === undefined) return 'LOAD';
  if (!Number.isFinite(rOhm)) return 'OCV  ∞ Ω';
  if (rOhm >= 1000) return `${(rOhm / 1000).toFixed(2)} kΩ`;
  return `${Math.round(rOhm)} Ω`;
}

/**
 * Sleek Anodized Brushed-Aluminum Benchtop Precision Load Module with live CanvasTexture OLED
 * telemetry readout (`V_term`, `R_ext`, `P/A`), 4 mm metallic banana-plug terminals,
 * low-profile routed silicone-insulated leads, and strictly-wire-bound electron pulses.
 *
 * Replaces the old toy green PCB block and sky-high cartoon wire arcs.
 */
export function ExternalResistorAssembly({
  anodeLeadTop,
  cathodeLeadTop,
  baseY,
  frontZ,
  currentA,
  visualMode,
  selected,
  onSelect,
  voltageV,
  externalResistanceOhm,
  powerDensityMWPerM2,
  studioTheme = 'light',
  texturePool,
  reducedMotion = false,
}: {
  anodeLeadTop: [number, number, number];
  cathodeLeadTop: [number, number, number];
  baseY: number;
  frontZ: number;
  currentA: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
  voltageV?: number;
  externalResistanceOhm?: number;
  powerDensityMWPerM2?: number;
  studioTheme?: StudioTheme;
  texturePool?: ProceduralTexturePool;
  reducedMotion?: boolean;
}) {
  const blockX = (anodeLeadTop[0] + cathodeLeadTop[0]) * 0.5;
  const blockY = baseY + 0.145;
  const blockZ = frontZ + 0.52;

  const leftTerm = useMemo(() => new THREE.Vector3(blockX - 0.46, blockY + 0.16, blockZ - 0.06), [blockX, blockY, blockZ]);
  const rightTerm = useMemo(() => new THREE.Vector3(blockX + 0.46, blockY + 0.16, blockZ - 0.06), [blockX, blockY, blockZ]);

  // Low-profile centripetal Catmull-Rom silicone leads (zero upward spline overshoot!)
  const blackWireCurve = useMemo(() => {
    const a = new THREE.Vector3(...anodeLeadTop);
    const archY = a.y + 0.1;
    const midZ = frontZ + 0.14;
    const curve = new THREE.CatmullRomCurve3([
      a,
      new THREE.Vector3(a.x - 0.05, archY, a.z + 0.08),
      new THREE.Vector3(THREE.MathUtils.lerp(a.x, leftTerm.x, 0.52) - 0.12, archY - 0.04, midZ),
      new THREE.Vector3(leftTerm.x - 0.06, leftTerm.y + 0.34, leftTerm.z - 0.08),
      new THREE.Vector3(leftTerm.x, leftTerm.y + 0.1, leftTerm.z),
      leftTerm,
    ]);
    curve.curveType = 'centripetal';
    return curve;
  }, [anodeLeadTop, frontZ, leftTerm]);

  const redWireCurve = useMemo(() => {
    const c = new THREE.Vector3(...cathodeLeadTop);
    const archY = c.y + 0.1;
    const midZ = frontZ + 0.14;
    const curve = new THREE.CatmullRomCurve3([
      rightTerm,
      new THREE.Vector3(rightTerm.x, rightTerm.y + 0.1, rightTerm.z),
      new THREE.Vector3(rightTerm.x + 0.06, rightTerm.y + 0.34, rightTerm.z - 0.08),
      new THREE.Vector3(THREE.MathUtils.lerp(c.x, rightTerm.x, 0.52) + 0.12, archY - 0.04, midZ),
      new THREE.Vector3(c.x + 0.05, archY, c.z + 0.08),
      c,
    ]);
    curve.curveType = 'centripetal';
    return curve;
  }, [cathodeLeadTop, frontZ, rightTerm]);

  const electronPathPoints = useMemo(() => {
    const ptsA = blackWireCurve.getPoints(26);
    const ptsC = redWireCurve.getPoints(26);
    return new THREE.CatmullRomCurve3([...ptsA, ...ptsC]);
  }, [blackWireCurve, redWireCurve]);

  const blackWireGeo = useMemo(() => new THREE.TubeGeometry(blackWireCurve, 44, 0.02, 10, false), [blackWireCurve]);
  const redWireGeo = useMemo(() => new THREE.TubeGeometry(redWireCurve, 44, 0.02, 10, false), [redWireCurve]);

  useEffect(() => {
    return () => {
      blackWireGeo.dispose();
      redWireGeo.dispose();
    };
  }, [blackWireGeo, redWireGeo]);

  // Persistent single OLED CanvasTexture allocated in effect and strictly disposed on unmount (0 leaks)
  const oledFrontMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const oledRef = useRef<{ canvas: HTMLCanvasElement; tex: THREE.CanvasTexture; lastKey: string } | null>(null);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    oledRef.current = { canvas, tex, lastKey: '' };

    const frontMat = oledFrontMatRef.current;
    if (frontMat) {
      frontMat.map = tex;
      frontMat.needsUpdate = true;
    }

    return () => {
      if (frontMat) {
        frontMat.map = null;
        frontMat.needsUpdate = true;
      }
      tex.dispose();
      oledRef.current = null;
    };
  }, []);

  const vText = voltageV !== undefined ? `${(voltageV * 1000).toFixed(0)} mV` : '--- mV';
  const rText = formatLoadOhms(externalResistanceOhm);
  const pText =
    powerDensityMWPerM2 !== undefined ? `${powerDensityMWPerM2.toFixed(0)} mW/m²` : '--- mW/m²';

  useEffect(() => {
    const state = oledRef.current;
    if (!state) return;
    const key = `${vText}|${rText}|${pText}|${studioTheme}`;
    if (state.lastKey === key) return;
    state.lastKey = key;

    const ctx = state.canvas.getContext('2d');
    if (!ctx) return;
    const w = state.canvas.width;
    const h = state.canvas.height;

    // Deep OLED black-slate instrument display
    ctx.fillStyle = '#070d17';
    ctx.fillRect(0, 0, w, h);

    // Subtle scanline / instrument bezel hairline
    ctx.strokeStyle = '#1e3a5f';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // Header label
    ctx.fillStyle = '#64748b';
    ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('PRECISION LOAD MODULE', 22, 32);

    // Status LED dot
    ctx.fillStyle = currentA > 1e-6 ? '#10b981' : '#f59e0b';
    ctx.beginPath();
    ctx.arc(w - 28, 25, 8, 0, Math.PI * 2);
    ctx.fill();

    // Primary telemetry row: Voltage + Load resistance
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 50px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(vText, 22, 102);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 36px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(rText, w - 22, 98);
    ctx.textAlign = 'left';

    // Divider line
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(20, 124);
    ctx.lineTo(w - 20, 124);
    ctx.stroke();

    // Bottom row: Power density
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('P / A_a', 22, 166);

    ctx.fillStyle = '#34d399';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(pText, w - 22, 168);
    ctx.textAlign = 'left';

    state.tex.needsUpdate = true;
  }, [vText, rText, pText, studioTheme, currentA]);

  const aluPbr = useMemo(
    () => (texturePool ? texturePool.get('brushed-aluminum', '#333b48') : null),
    [texturePool]
  );

  // Animated cyan electron pulses strictly following the external conductor
  const pulseCount = 12;
  const pulseMeshRef = useRef<THREE.InstancedMesh>(null);
  const pulsePhaseRef = useRef(0);
  const scratchObj = useMemo(() => new THREE.Object3D(), []);
  const scratchPos = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const mesh = pulseMeshRef.current;
    if (!mesh) return;
    const showPulses = visualMode === 'flow' && currentA > 1e-6;
    const speed = Math.min(0.6, 0.08 + Math.sqrt(Math.max(0, currentA * 1000)) * 0.11);
    if (showPulses && !reducedMotion) {
      pulsePhaseRef.current = (pulsePhaseRef.current + delta * speed) % 1;
    }

    for (let i = 0; i < pulseCount; i++) {
      if (!showPulses) {
        scratchObj.scale.setScalar(0.0001);
        scratchObj.updateMatrix();
        mesh.setMatrixAt(i, scratchObj.matrix);
        continue;
      }
      const u = (i / pulseCount + pulsePhaseRef.current) % 1;
      electronPathPoints.getPointAt(u, scratchPos);
      scratchObj.position.copy(scratchPos);
      scratchObj.scale.setScalar(1);
      scratchObj.updateMatrix();
      mesh.setMatrixAt(i, scratchObj.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  const chassisStyle = getSelectionMaterialProps(selected, '#252c36', 'solid');
  const blackWireStyle = getSelectionMaterialProps(selected, '#18181b', 'solid');
  const redWireStyle = getSelectionMaterialProps(selected, '#b91c1c', 'solid');

  return (
    <group
      name="external_circuit"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* Anodized Brushed-Aluminum Benchtop Precision Load Module (slanted instrument console) */}
      <group position={[blockX, blockY, blockZ]}>
        {/* Rear machined dark-anodized chassis body */}
        <mesh position={[0, 0, -0.04]} castShadow receiveShadow>
          <boxGeometry args={[1.22, 0.24, 0.36]} />
          <meshStandardMaterial
            map={aluPbr?.map}
            bumpMap={aluPbr?.bumpMap}
            bumpScale={0.006}
            roughnessMap={aluPbr?.roughnessMap}
            color={aluPbr ? (selected ? '#7dd3fc' : '#ffffff') : chassisStyle.color}
            emissive={chassisStyle.emissive}
            emissiveIntensity={chassisStyle.emissiveIntensity}
            roughness={0.38}
            metalness={0.74}
          />
        </mesh>

        {/* Brushed silver top trim plate */}
        <mesh position={[0, 0.124, -0.04]} castShadow>
          <boxGeometry args={[1.18, 0.012, 0.32]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.26} />
        </mesh>

        {/* Slanted 38-deg benchtop instrument console carrying ONE crisp OLED readout (readable from both Overview & Cutaway!) */}
        <group position={[0, -0.008, 0.165]} rotation={[-0.64, 0, 0]}>
          <mesh castShadow>
            <boxGeometry args={[1.2, 0.28, 0.08]} />
            <meshStandardMaterial color="#181f2a" roughness={0.35} metalness={0.65} />
          </mesh>
          <mesh position={[-0.08, 0, 0.044]}>
            <boxGeometry args={[0.8, 0.24, 0.01]} />
            <meshStandardMaterial color="#0b1220" roughness={0.28} metalness={0.5} />
          </mesh>
          <mesh position={[-0.08, 0, 0.052]}>
            <planeGeometry args={[0.76, 0.215]} />
            <meshBasicMaterial ref={oledFrontMatRef} toneMapped={false} />
          </mesh>
          {/* Knurled decade resistance dial mounted cleanly on slanted console */}
          <group position={[0.45, 0, 0.055]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.056, 0.062, 0.048, 20]} />
              <meshStandardMaterial color="#334155" metalness={0.82} roughness={0.3} />
            </mesh>
            <mesh position={[0, 0.026, 0]}>
              <cylinderGeometry args={[0.042, 0.042, 0.01, 16]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
            </mesh>
          </group>
        </group>

        {/* 4 mm insulated banana-plug binding posts (Black - Anode / Red + Cathode) */}
        {[
          { x: -0.46, col: '#18181b', ring: '#475569' },
          { x: 0.46, col: '#dc2626', ring: '#ef4444' },
        ].map((p, idx) => (
          <group key={idx} position={[p.x, 0.15, -0.06]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.046, 0.052, 0.06, 16]} />
              <meshStandardMaterial color={p.col} roughness={0.42} metalness={0.12} />
            </mesh>
            <mesh position={[0, 0.048, 0]} castShadow>
              <cylinderGeometry args={[0.024, 0.026, 0.056, 14]} />
              <meshStandardMaterial color="#d4a017" metalness={0.92} roughness={0.18} />
            </mesh>
            <mesh position={[0, 0.09, 0]}>
              <cylinderGeometry args={[0.022, 0.03, 0.044, 12]} />
              <meshStandardMaterial color={p.ring} roughness={0.55} />
            </mesh>
          </group>
        ))}

        {/* Rubber isolation bench feet */}
        {[
          [-0.5, -0.132, -0.16],
          [0.5, -0.132, -0.16],
          [-0.5, -0.132, 0.14],
          [0.5, -0.132, 0.14],
        ].map(([fx, fy, fz], idx) => (
          <mesh key={idx} position={[fx, fy, fz]}>
            <cylinderGeometry args={[0.04, 0.044, 0.024, 12]} />
            <meshStandardMaterial color="#111318" roughness={0.92} />
          </mesh>
        ))}
      </group>

      {/* Banana-plug top connectors seated directly on anode & cathode stems */}
      <mesh position={anodeLeadTop} castShadow>
        <cylinderGeometry args={[0.032, 0.028, 0.068, 12]} />
        <meshStandardMaterial color="#18181b" roughness={0.45} />
      </mesh>
      <mesh position={cathodeLeadTop} castShadow>
        <cylinderGeometry args={[0.032, 0.028, 0.068, 12]} />
        <meshStandardMaterial color="#b91c1c" roughness={0.45} />
      </mesh>

      {/* Low-profile silicone-insulated lab leads */}
      <mesh geometry={blackWireGeo} castShadow>
        <meshStandardMaterial
          color={blackWireStyle.color}
          emissive={blackWireStyle.emissive}
          emissiveIntensity={blackWireStyle.emissiveIntensity}
          roughness={0.46}
          metalness={0.12}
        />
      </mesh>
      <mesh geometry={redWireGeo} castShadow>
        <meshStandardMaterial
          color={redWireStyle.color}
          emissive={redWireStyle.emissive}
          emissiveIntensity={redWireStyle.emissiveIntensity}
          roughness={0.44}
          metalness={0.12}
        />
      </mesh>

      {/* Cyan electron flow pulses strictly on external conductor */}
      <instancedMesh ref={pulseMeshRef} args={[undefined, undefined, pulseCount]} frustumCulled={false}>
        <sphereGeometry args={[0.032, 10, 10]} />
        <meshStandardMaterial
          color="#22d3ee"
          emissive="#06b6d4"
          emissiveIntensity={1.2}
          roughness={0.18}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Barbed port + stainless locking collar + curved translucent silicone hose routing to lab baseplate edge,
 * with seeded liquid flow tracers that only move when Q > 0.
 */
export function SiliconeTubingPort({
  portPosition,
  outletDirection,
  baseY,
  flowRateM3PerS,
  visualMode,
  selected,
  onSelect,
  reducedMotion = false,
}: {
  portPosition: [number, number, number];
  outletDirection: 1 | -1;
  baseY: number;
  flowRateM3PerS: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
  reducedMotion?: boolean;
}) {
  const curve = useMemo(() => {
    const p = new THREE.Vector3(...portPosition);
    const d = outletDirection;
    return new THREE.CatmullRomCurve3([
      p,
      new THREE.Vector3(p.x + d * 0.22, p.y, p.z),
      new THREE.Vector3(p.x + d * 0.52, p.y - 0.16, p.z + 0.08),
      new THREE.Vector3(p.x + d * 0.68, baseY + 0.08, p.z + 0.2),
      new THREE.Vector3(p.x + d * 0.98, baseY + 0.055, p.z + 0.28),
    ]);
  }, [portPosition, outletDirection, baseY]);

  const tubeGeo = useMemo(() => new THREE.TubeGeometry(curve, 32, 0.042, 12, false), [curve]);

  useEffect(() => {
    return () => {
      tubeGeo.dispose();
    };
  }, [tubeGeo]);

  const tracerCount = 6;
  const tracerRef = useRef<THREE.InstancedMesh>(null);
  const phaseRef = useRef(0);
  const scratchObj = useMemo(() => new THREE.Object3D(), []);
  const scratchPos = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const mesh = tracerRef.current;
    if (!mesh) return;
    const active = visualMode === 'flow' && flowRateM3PerS > 1e-12;
    if (active && !reducedMotion) {
      phaseRef.current = (phaseRef.current + delta * 0.35) % 1;
    }
    for (let i = 0; i < tracerCount; i++) {
      if (!active) {
        scratchObj.scale.setScalar(0.0001);
        scratchObj.updateMatrix();
        mesh.setMatrixAt(i, scratchObj.matrix);
        continue;
      }
      const u = (i / tracerCount + phaseRef.current) % 1;
      curve.getPointAt(u, scratchPos);
      scratchObj.position.copy(scratchPos);
      scratchObj.scale.setScalar(1);
      scratchObj.updateMatrix();
      mesh.setMatrixAt(i, scratchObj.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  const fittingStyle = getSelectionMaterialProps(selected, '#1f2937', 'solid');
  const hoseStyle = getSelectionMaterialProps(selected, '#d8cfc0', 'solid');

  return (
    <group
      name="silicone_tubing"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* Polypropylene bulkhead bulkhead nut + stainless collar */}
      <mesh position={portPosition} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.072, 0.064, 0.13, 14]} />
        <meshStandardMaterial
          color={fittingStyle.color}
          emissive={fittingStyle.emissive}
          emissiveIntensity={fittingStyle.emissiveIntensity}
          roughness={0.48}
          metalness={0.22}
        />
      </mesh>
      <mesh
        position={[portPosition[0] + outletDirection * 0.08, portPosition[1], portPosition[2]]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry args={[0.052, 0.052, 0.036, 14]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
      </mesh>
      {/* Translucent medical-grade silicone hose */}
      <mesh geometry={tubeGeo} castShadow>
        <meshPhysicalMaterial
          color={hoseStyle.color}
          emissive={hoseStyle.emissive}
          emissiveIntensity={hoseStyle.emissiveIntensity}
          roughness={0.34}
          metalness={0.04}
          clearcoat={0.35}
        />
      </mesh>
      <instancedMesh ref={tracerRef} args={[undefined, undefined, tracerCount]} frustumCulled={false}>
        <sphereGeometry args={[0.026, 10, 10]} />
        <meshStandardMaterial color="#0284c7" emissive="#0369a1" emissiveIntensity={0.65} />
      </instancedMesh>
    </group>
  );
}

/**
 * Top Ag/AgCl reference electrode probe with glass frit body, KCl fill collar, and gold pin.
 */
export function ReferenceProbeHardware({
  position,
  selected,
  onSelect,
}: {
  position: [number, number, number];
  selected: boolean;
  onSelect: () => void;
}) {
  const capStyle = getSelectionMaterialProps(selected, '#b91c1c', 'solid');
  return (
    <group
      name="reference_electrode_probe"
      position={position}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* Borosilicate glass sleeve */}
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[0.026, 0.021, 0.72, 14]} />
        <meshPhysicalMaterial
          color="#e2e8f0"
          transparent
          opacity={0.55}
          roughness={0.08}
          clearcoat={1}
        />
      </mesh>
      {/* Internal Ag/AgCl wire core */}
      <mesh position={[0, -0.16, 0]}>
        <cylinderGeometry args={[0.006, 0.006, 0.64, 8]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.3} />
      </mesh>
      {/* Porous ceramic Vycor frit tip */}
      <mesh position={[0, -0.54, 0]}>
        <cylinderGeometry args={[0.02, 0.016, 0.045, 12]} />
        <meshStandardMaterial color="#f1f5f9" roughness={0.85} />
      </mesh>
      {/* Threaded PEEK mounting gland */}
      <mesh position={[0, 0.06, 0]}>
        <cylinderGeometry args={[0.056, 0.056, 0.05, 14]} />
        <meshStandardMaterial color="#1f2937" roughness={0.5} />
      </mesh>
      {/* Red cap + contact pin */}
      <mesh position={[0, 0.2, 0]} castShadow>
        <cylinderGeometry args={[0.046, 0.04, 0.1, 14]} />
        <meshStandardMaterial
          color={capStyle.color}
          emissive={capStyle.emissive}
          emissiveIntensity={capStyle.emissiveIntensity}
          roughness={0.32}
        />
      </mesh>
      <mesh position={[0, 0.34, 0]}>
        <cylinderGeometry args={[0.011, 0.011, 0.22, 10]} />
        <meshStandardMaterial color="#d4a017" metalness={0.92} roughness={0.2} />
      </mesh>
    </group>
  );
}

/**
 * Upgraded Electrogenic Biofilm Visualization (fixing V2):
 * - Separates physical electrode thickness `L_a` from translucent EPS hydrogel layer (`biofilmThicknessUm`).
 * - Macro views: smooth translucent olive-amber EPS hydrogel film hugging the anode face (or brush mantle)
 *   plus embedded organic micro-colony clusters (NO more floating green jellybean capsules!).
 * - Microscope view: renders a realistic intersecting carbon-fiber micro-matrix on the electrode face
 *   with varied-orientation multi-cell bacillus micro-colonies anchored directly to the carbon fibers
 *   inside the glistening EPS matrix.
 */
export function BiofilmColonies({
  centerX,
  widthY,
  widthZ,
  coverage,
  seed,
  visualMode,
  selected,
  onSelect,
  shape = 'plate',
  brushRadius = 0.14,
  biofilmThicknessUm = 65,
  cameraPreset = 'overview',
  quality = 'high',
}: {
  centerX: number;
  widthY: number;
  widthZ: number;
  coverage: number;
  seed: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
  shape?: 'plate' | 'brush';
  brushRadius?: number;
  biofilmThicknessUm?: number;
  cameraPreset?: CameraPreset;
  quality?: GraphicsQuality;
}) {
  const isMicro = cameraPreset === 'microscope';
  const colonyCount = quality === 'eco' ? 110 : isMicro ? 260 : 160;
  const fiberCount = quality === 'eco' ? 48 : 96;

  const colonyRef = useRef<THREE.InstancedMesh>(null);
  const fiberRef = useRef<THREE.InstancedMesh>(null);

  // Visually clear EPS hydrogel thickness tracking real biofilmThicknessUm (explicitly magnified in macro)
  const epsThicknessScene = useMemo(() => {
    if (coverage <= 0 || biofilmThicknessUm <= 0.1) return 0;
    const norm = Math.min(1.6, Math.max(0.08, biofilmThicknessUm / 100));
    const modeBoost = visualMode === 'biofilm' ? 1.22 : 1.0;
    return THREE.MathUtils.clamp((0.008 + norm * 0.028) * modeBoost, 0.007, 0.056);
  }, [coverage, biofilmThicknessUm, visualMode]);

  // Multi-cell micro-colony cluster centers + anchored bacillus cells
  const cells = useMemo(() => {
    const rng = createSeededRng(seed + 1337);
    const clusterTotal = isMicro ? 22 : 18;
    const clusters = Array.from({ length: clusterTotal }, () => ({
      cy: (rng() - 0.5) * widthY * (isMicro ? 0.58 : 0.82),
      cz: (rng() - 0.5) * widthZ * (isMicro ? 0.58 : 0.82),
      ctheta: (rng() - 0.35) * Math.PI * 1.85,
      spread: isMicro ? 0.055 + rng() * 0.065 : 0.08 + rng() * 0.11,
      hueShift: (rng() - 0.5) * 0.16,
    }));

    return Array.from({ length: colonyCount }, (_, idx) => {
      const cl = clusters[idx % clusters.length];
      // Anchor tightly around cluster center in micro-colonies rather than floating randomly
      const jitterR = Math.pow(rng(), 0.7) * cl.spread;
      const jitterAng = rng() * Math.PI * 2;
      const y = THREE.MathUtils.clamp(
        cl.cy + Math.cos(jitterAng) * jitterR,
        -widthY * 0.45,
        widthY * 0.45
      );
      const z = THREE.MathUtils.clamp(
        cl.cz + Math.sin(jitterAng) * jitterR,
        -widthZ * 0.45,
        widthZ * 0.45
      );
      const theta = cl.ctheta + (rng() - 0.5) * 0.55;
      const depthFrac = 0.18 + rng() * 0.78;
      // Realistic slender bacillus geometry (length ~2.4–3.4x diameter in micro; low nodules in macro)
      const radius = isMicro ? 0.0046 + rng() * 0.0034 : 0.0085 + rng() * 0.01;
      const lengthRatio = isMicro ? 1.7 + rng() * 1.35 : 1.05 + rng() * 0.65;
      // Orient mostly tangential along the electrode / carbon-fiber surface (not sticking out like spikes)
      const rotX = (rng() - 0.5) * Math.PI;
      const rotY = (rng() - 0.5) * 0.48;
      const rotZ = (rng() - 0.5) * 0.42;
      const tone = 0.76 + rng() * 0.42;
      const amberMix = Math.max(0, Math.min(1, 0.25 + cl.hueShift + rng() * 0.3));
      const threshold = idx / colonyCount;
      return { y, z, theta, depthFrac, radius, lengthRatio, rotX, rotY, rotZ, tone, amberMix, threshold };
    });
  }, [seed, widthY, widthZ, colonyCount, isMicro]);

  // Intersecting micro-scale carbon fiber strands strictly anchored inside the +X electrode face
  const microFibers = useMemo(() => {
    const rng = createSeededRng(seed + 8821);
    return Array.from({ length: fiberCount }, () => ({
      y: (rng() - 0.5) * widthY * 0.68,
      z: (rng() - 0.5) * widthZ * 0.64,
      xOff: 0.001 + rng() * 0.01,
      ang: (rng() - 0.5) * Math.PI,
      len: 0.14 + rng() * 0.22,
      rad: 0.0024 + rng() * 0.0018,
      tone: 0.75 + rng() * 0.55,
    }));
  }, [seed, widthY, widthZ, fiberCount]);

  const scratch = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    const mesh = colonyRef.current;
    if (!mesh) return;
    if (coverage <= 0) {
      for (let i = 0; i < colonyCount; i++) {
        scratch.scale.setScalar(0);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }

    const olive = new THREE.Color(selected ? '#84cc16' : visualMode === 'biofilm' ? '#65a30d' : '#4d7c0f');
    const amber = new THREE.Color(selected ? '#38bdf8' : '#78712c');
    const col = new THREE.Color();

    // Scale active cell count smoothly with coverage so 4% fresh vs 65% mature looks genuinely sparse vs dense
    const activeCutoff = Math.min(1, Math.max(0.06, coverage * 1.15));

    for (let i = 0; i < colonyCount; i++) {
      const c = cells[i];
      if (c.threshold > activeCutoff) {
        scratch.scale.setScalar(0.00001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }

      if (shape === 'brush') {
        const radialR = brushRadius * (0.76 + 0.24 * c.depthFrac) + epsThicknessScene * 0.4;
        scratch.position.set(
          centerX + Math.cos(c.theta) * radialR,
          c.y,
          Math.sin(c.theta) * radialR
        );
      } else {
        scratch.position.set(centerX + epsThicknessScene * c.depthFrac, c.y, c.z);
      }
      scratch.rotation.set(c.rotX, c.rotY, c.rotZ);
      const cellScale = 0.78 + 0.35 * coverage;
      scratch.scale.set(
        c.radius * cellScale,
        c.radius * cellScale * c.lengthRatio,
        c.radius * cellScale
      );
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);

      col.copy(olive).lerp(amber, c.amberMix).multiplyScalar(c.tone);
      mesh.setColorAt(i, col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [centerX, coverage, cells, colonyCount, scratch, visualMode, shape, brushRadius, epsThicknessScene, selected]);

  useEffect(() => {
    const mesh = fiberRef.current;
    if (!mesh || !isMicro || shape === 'brush') return;
    const base = new THREE.Color('#3b4049');
    const c = new THREE.Color();
    for (let i = 0; i < fiberCount; i++) {
      const f = microFibers[i];
      scratch.position.set(centerX + f.xOff, f.y, f.z);
      scratch.rotation.set(f.ang, 0, 0);
      scratch.scale.set(f.rad, f.len, f.rad);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
      c.copy(base).multiplyScalar(f.tone);
      mesh.setColorAt(i, c);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [centerX, isMicro, shape, microFibers, fiberCount, scratch]);

  const biofilmBoost = visualMode === 'biofilm';
  const epsOpacity =
    coverage <= 0
      ? 0
      : THREE.MathUtils.clamp(
          (isMicro ? 0.24 : biofilmBoost ? 0.48 : 0.34) * (0.35 + coverage * 0.75),
          0.1,
          0.62
        );

  return (
    <group
      name="electrogenic_biofilm_layer"
      visible={coverage > 0}
      onClick={(e) => {
        if (coverage <= 0) return;
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* Translucent EPS hydrogel matrix hugging electrode surface (distinct from anode thickness L_a) */}
      {epsThicknessScene > 0 &&
        (shape === 'brush' ? (
          <mesh position={[centerX, 0, 0]} name="eps_hydrogel_film">
            <cylinderGeometry
              args={[
                brushRadius + epsThicknessScene * 0.55,
                brushRadius + epsThicknessScene * 0.55,
                widthY * 0.9,
                20,
                1,
                true,
              ]}
            />
            <meshPhysicalMaterial
              color={selected ? '#84cc16' : biofilmBoost ? '#65a30d' : '#5f7a24'}
              emissive={selected ? '#0284c7' : '#2d3f0d'}
              emissiveIntensity={selected ? 0.45 : biofilmBoost ? 0.28 : 0.1}
              transparent
              opacity={epsOpacity}
              roughness={0.28}
              clearcoat={0.75}
              clearcoatRoughness={0.2}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        ) : (
          <mesh
            position={[centerX + epsThicknessScene * 0.5, 0, 0]}
            name="eps_hydrogel_film"
          >
            <boxGeometry args={[epsThicknessScene, widthY * 0.94, widthZ * 0.94]} />
            <meshPhysicalMaterial
              color={selected ? '#84cc16' : biofilmBoost ? '#65a30d' : '#5f7a24'}
              emissive={selected ? '#0284c7' : '#2d3f0d'}
              emissiveIntensity={selected ? 0.45 : biofilmBoost ? 0.28 : 0.1}
              transparent
              opacity={epsOpacity}
              roughness={0.26}
              clearcoat={0.8}
              clearcoatRoughness={0.18}
              depthWrite={false}
            />
          </mesh>
        ))}

      {/* Anchored Carbon-Fiber Micro-Matrix visible in Microscope view on non-brush electrodes */}
      {isMicro && shape === 'plate' && (
        <instancedMesh
          key={`fibers-${fiberCount}`}
          ref={fiberRef}
          name="microscope_carbon_fiber_matrix"
          args={[undefined, undefined, fiberCount]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[1, 1, 1, 6]} />
          <meshStandardMaterial color="#ffffff" roughness={0.58} metalness={0.34} />
        </instancedMesh>
      )}

      {/* Anchored multi-cell bacillus micro-colonies embedded within the EPS matrix */}
      <instancedMesh
        key={`colonies-${colonyCount}-${isMicro ? 'm' : 'n'}`}
        ref={colonyRef}
        name="electrogenic_biofilm"
        args={[undefined, undefined, colonyCount]}
        frustumCulled={false}
      >
        <capsuleGeometry args={[0.45, 0.95, 5, 8]} />
        <meshStandardMaterial
          color="#ffffff"
          emissive={selected ? '#0284c7' : biofilmBoost ? '#365314' : '#1a2e05'}
          emissiveIntensity={selected ? 0.5 : biofilmBoost ? 0.32 : 0.12}
          roughness={0.44}
          metalness={0.05}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Schematic ion transport stream moving across the electrolyte / separator when I > 0.
 */
export function IonTransportStream({
  startX,
  endX,
  spanY,
  spanZ,
  currentA,
  visualMode,
  seed,
  reducedMotion = false,
}: {
  startX: number;
  endX: number;
  spanY: number;
  spanZ: number;
  currentA: number;
  visualMode: SceneVisualMode;
  seed: number;
  reducedMotion?: boolean;
}) {
  const count = 16;
  const ref = useRef<THREE.InstancedMesh>(null);
  const phaseRef = useRef(0);
  const scratch = useMemo(() => new THREE.Object3D(), []);
  const lanes = useMemo(() => {
    const rng = createSeededRng(seed + 7919);
    return Array.from({ length: count }, (_, i) => ({
      offset: i / count,
      y: (rng() - 0.5) * spanY * 0.65,
      z: (rng() - 0.5) * spanZ * 0.65,
    }));
  }, [seed, spanY, spanZ]);

  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh) return;
    const show = visualMode === 'flow' && currentA > 1e-6;
    const speed = Math.min(0.45, 0.08 + Math.sqrt(Math.max(0, currentA * 1000)) * 0.09);
    if (show && !reducedMotion) {
      phaseRef.current = (phaseRef.current + delta * speed) % 1;
    }
    for (let i = 0; i < count; i++) {
      if (!show) {
        scratch.scale.setScalar(0.0001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const lane = lanes[i];
      const u = (lane.offset + phaseRef.current) % 1;
      const x = THREE.MathUtils.lerp(startX, endX, u);
      scratch.position.set(x, lane.y + Math.sin(u * Math.PI * 2 + i) * 0.04, lane.z);
      scratch.scale.setScalar(1);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={ref} name="ionic_transport_markers" args={[undefined, undefined, count]} frustumCulled={false}>
      <sphereGeometry args={[0.032, 10, 10]} />
      <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.48} roughness={0.28} />
    </instancedMesh>
  );
}
