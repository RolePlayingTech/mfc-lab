import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { resolveElectrodeAreas } from '../../simulation/engine.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import type { CameraPreset, ReactorPartId, SceneVisualMode } from '../types.ts';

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
  cameraPreset: CameraPreset
): AirCathodeLayout {
  const scale = 20;
  const explode = cameraPreset === 'exploded' ? 0.46 : 0;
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
    : THREE.MathUtils.clamp(rawThicknessScene * 0.5, 0.022, 0.28);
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
    // Fixed chamber depth: collector stays near back endplate while growing thickness narrows the front liquid gap
    const fixedBackX = Math.max(-halfX + 0.18, cathodeBaseX - config.geometry.depthM * scale * 0.72);
    anodeBaseX = THREE.MathUtils.clamp(
      fixedBackX + anodeHalfX,
      backWallLimitX,
      cathodeBaseX - minSpacingScene
    );
    spacingScene = cathodeBaseX - anodeBaseX;
  } else {
    // Hold surface gap constant: front active face stays at cathodeBaseX - electrodeSpacingM * scale
    const desiredCenterSpacing = config.electrodeSpacingM * scale + anodeHalfX;
    spacingScene = THREE.MathUtils.clamp(desiredCenterSpacing, minSpacingScene, maxSpacingScene);
    anodeBaseX = cathodeBaseX - spacingScene;
  }

  const cathodeX = cathodeBaseX + explode * 0.85;
  const anodeX = anodeBaseX - explode * 0.35;

  const baseWidthX = chamberLenX + 1.55 + explode * 1.55;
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
  cameraPreset: CameraPreset
): DualChamberLayout {
  const scale = 18;
  const explode = cameraPreset === 'exploded' ? 0.5 : 0;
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
    : THREE.MathUtils.clamp(rawThicknessScene * 0.5, 0.022, 0.22);

  // Keep anode and cathode strictly inside their respective acrylic chambers across all slider values
  const leftMinX = leftCenterX - halfCellLenX * 0.5 + anodeHalfX + 0.13;
  const leftMaxX = leftCenterX + halfCellLenX * 0.5 - anodeHalfX - 0.13;
  const rightMinX = rightCenterX - halfCellLenX * 0.5 + 0.13;
  const rightMaxX = rightCenterX + halfCellLenX * 0.5 - 0.13;

  const desiredHalfSpacing = config.electrodeSpacingM * scale * 0.5;
  const anodeX = THREE.MathUtils.clamp(-desiredHalfSpacing - explode * 0.65, leftMinX, leftMaxX);
  const cathodeX = THREE.MathUtils.clamp(desiredHalfSpacing + explode * 0.65, rightMinX, rightMaxX);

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

/**
 * Precision selection material styling: keeps real physical colors legible while giving
 * unmistakable restrained feedback ONLY on the selected component (no neon-cyan plastic bleed).
 */
export function getSelectionMaterialProps(
  selected: boolean,
  baseColor: string,
  kind: 'solid' | 'acrylic' | 'membrane' = 'solid'
): { color: string; emissive: string; emissiveIntensity: number } {
  if (!selected) {
    return { color: baseColor, emissive: '#000000', emissiveIntensity: 0 };
  }
  if (kind === 'acrylic') {
    return { color: '#bae6fd', emissive: '#0284c7', emissiveIntensity: 0.2 };
  }
  if (kind === 'membrane') {
    return { color: baseColor, emissive: '#0284c7', emissiveIntensity: 0.42 };
  }
  // Gently lift dark materials toward slate-blue without erasing material identity
  SELECTION_SCRATCH_COLOR.set(baseColor).lerp(SELECTION_BLEND_COLOR, 0.3);
  return {
    color: `#${SELECTION_SCRATCH_COLOR.getHexString()}`,
    emissive: '#0284c7',
    emissiveIntensity: 0.48,
  };
}

/**
 * Legacy helper retained for compatibility — now returns restrained selection tint.
 */
export function selectTint(selectedPart: ReactorPartId | null, part: ReactorPartId, baseColor: string): string {
  return getSelectionMaterialProps(selectedPart === part, baseColor, 'solid').color;
}

/**
 * Builds a clean hollow rectangular frame extruded along X (open window facing ±X).
 * Used for both die-cut black EPDM perimeter gaskets and CNC clear-acrylic clamping window plates.
 * Properly disposes its ExtrudeGeometry on dimension change or unmount.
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
  castShadow?: boolean;
  name?: string;
  onClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
  const geometry = useMemo(() => {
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

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thicknessX,
      bevelEnabled: false,
      curveSegments: 1,
    });
    // Center thickness at 0 and orient the aperture normal along ±X
    geo.translate(0, 0, -thicknessX * 0.5);
    geo.rotateY(Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }, [outerY, outerZ, innerY, innerZ, thicknessX]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const acrylicStyle = getSelectionMaterialProps(selected, '#dce8f3', 'acrylic');

  return (
    <mesh
      name={name}
      position={position}
      geometry={geometry}
      castShadow={castShadow}
      onClick={onClick}
    >
      {variant === 'epdm' ? (
        <meshStandardMaterial color="#18181b" roughness={0.86} metalness={0.05} />
      ) : (
        <meshPhysicalMaterial
          color={acrylicStyle.color}
          emissive={acrylicStyle.emissive}
          emissiveIntensity={acrylicStyle.emissiveIntensity}
          transparent
          opacity={selected ? 0.5 : 0.42}
          roughness={0.09}
          metalness={0.04}
          depthWrite={false}
        />
      )}
    </mesh>
  );
}

/**
 * Laboratory carbon-fiber bottle-brush anode (Logan et al., ES&T 2007):
 * twisted twin-strand titanium core wire + solid dark porous graphite core (clean CAD/STL export)
 * + instanced radial carbon-fiber bristle whorls (1 draw call).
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
      // Helical bottle-brush distribution along the twisted core wire
      const y = (frac - 0.5) * brushHeight * 0.96 + (rng() - 0.5) * 0.012;
      const theta = idx * 2.39996323 + (rng() - 0.5) * 0.24; // golden-angle spiral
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
      // Place cylinder midpoint halfway out from the twisted titanium core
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
      {/* Twisted twin-strand titanium core wires */}
      <mesh position={[-0.012, 0, -0.008]} castShadow>
        <cylinderGeometry args={[0.017, 0.017, coreSpan, 10]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.24} />
      </mesh>
      <mesh position={[0.012, 0, 0.008]} castShadow>
        <cylinderGeometry args={[0.017, 0.017, coreSpan, 10]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.86} roughness={0.24} />
      </mesh>
      {/* Dense inner porous carbon core (adds volume & watertight STL/OBJ brush body) */}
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
      {/* Radial carbon-fiber bristle whorls (single instanced draw call) */}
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
      {/* Current collector titanium stem extending through top acrylic plate */}
      <mesh position={[0, halfH * 0.5 + 0.18, 0]} castShadow>
        <cylinderGeometry args={[0.022, 0.022, halfH + 0.24, 12]} />
        <meshStandardMaterial color="#64748b" metalness={0.88} roughness={0.22} />
      </mesh>
    </group>
  );
}

/**
 * Four corner stainless-steel threaded tie rods with hex nuts & washers clamping acrylic plates.
 */
export function TieRodFrame({
  halfX,
  halfY,
  halfZ,
  selected,
  onSelect,
}: {
  halfX: number;
  halfY: number;
  halfZ: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const rodLength = halfX * 2 + 0.56;
  const corners: Array<[number, number]> = [
    [-halfY, -halfZ],
    [-halfY, halfZ],
    [halfY, -halfZ],
    [halfY, halfZ],
  ];

  const steelStyle = getSelectionMaterialProps(selected, '#cbd5e1', 'solid');

  return (
    <group
      name="tie_rods_assembly"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {corners.map(([cy, cz], idx) => (
        <group key={idx} position={[0, cy, cz]}>
          {/* Threaded rod along X */}
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.026, 0.026, rodLength, 14]} />
            <meshStandardMaterial
              color={steelStyle.color}
              emissive={steelStyle.emissive}
              emissiveIntensity={steelStyle.emissiveIntensity}
              metalness={0.86}
              roughness={0.24}
            />
          </mesh>
          {/* Left & right hex nuts + black washers */}
          {[-1, 1].map((side) => (
            <group key={side} position={[side * (halfX + 0.14), 0, 0]}>
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.068, 0.068, 0.026, 16]} />
                <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.6} />
              </mesh>
              <mesh position={[side * 0.036, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
                <cylinderGeometry args={[0.056, 0.056, 0.052, 6]} />
                <meshStandardMaterial
                  color={steelStyle.color}
                  emissive={steelStyle.emissive}
                  emissiveIntensity={steelStyle.emissiveIntensity}
                  metalness={0.88}
                  roughness={0.22}
                />
              </mesh>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}

/**
 * Benchtop green PCB load block with realistic axial ceramic resistor, brass terminals,
 * red/black curved copper wires, and strictly-wire-bound animated electron pulses.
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
}: {
  anodeLeadTop: [number, number, number];
  cathodeLeadTop: [number, number, number];
  baseY: number;
  frontZ: number;
  currentA: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
}) {
  const blockX = (anodeLeadTop[0] + cathodeLeadTop[0]) * 0.5 - 0.18;
  const blockY = baseY + 0.08;
  const blockZ = frontZ + 0.55;

  const leftTerm = useMemo(() => new THREE.Vector3(blockX - 0.32, blockY + 0.12, blockZ), [blockX, blockY, blockZ]);
  const rightTerm = useMemo(() => new THREE.Vector3(blockX + 0.32, blockY + 0.12, blockZ), [blockX, blockY, blockZ]);

  const blackWireCurve = useMemo(() => {
    const a = new THREE.Vector3(...anodeLeadTop);
    return new THREE.CatmullRomCurve3([
      a,
      new THREE.Vector3(a.x - 0.12, a.y + 0.65, a.z + 0.15),
      new THREE.Vector3(leftTerm.x - 0.15, a.y + 0.52, (a.z + leftTerm.z) * 0.55),
      new THREE.Vector3(leftTerm.x, leftTerm.y + 0.25, leftTerm.z),
      leftTerm,
    ]);
  }, [anodeLeadTop, leftTerm]);

  const redWireCurve = useMemo(() => {
    const c = new THREE.Vector3(...cathodeLeadTop);
    return new THREE.CatmullRomCurve3([
      rightTerm,
      new THREE.Vector3(rightTerm.x, rightTerm.y + 0.28, rightTerm.z),
      new THREE.Vector3(c.x + 0.08, c.y + 0.58, (c.z + rightTerm.z) * 0.55),
      new THREE.Vector3(c.x, c.y + 0.62, c.z + 0.1),
      c,
    ]);
  }, [cathodeLeadTop, rightTerm]);

  // Continuous path for electrons: anode -> black wire -> resistor -> red wire -> cathode
  const electronPathPoints = useMemo(() => {
    const ptsA = blackWireCurve.getPoints(28);
    const ptsC = redWireCurve.getPoints(28);
    return new THREE.CatmullRomCurve3([...ptsA, ...ptsC]);
  }, [blackWireCurve, redWireCurve]);

  const blackWireGeo = useMemo(() => new THREE.TubeGeometry(blackWireCurve, 44, 0.022, 10, false), [blackWireCurve]);
  const redWireGeo = useMemo(() => new THREE.TubeGeometry(redWireCurve, 44, 0.022, 10, false), [redWireCurve]);

  useEffect(() => {
    return () => {
      blackWireGeo.dispose();
      redWireGeo.dispose();
    };
  }, [blackWireGeo, redWireGeo]);

  // Animated cyan electron pulses strictly following the external conductor
  const pulseCount = 14;
  const pulseMeshRef = useRef<THREE.InstancedMesh>(null);
  const pulsePhaseRef = useRef(0);
  const scratchObj = useMemo(() => new THREE.Object3D(), []);
  const scratchPos = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const mesh = pulseMeshRef.current;
    if (!mesh) return;
    const showPulses = visualMode === 'flow' && currentA > 1e-6;
    const speed = Math.min(0.65, 0.09 + Math.sqrt(Math.max(0, currentA * 1000)) * 0.12);
    if (showPulses) {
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

  const pcbStyle = getSelectionMaterialProps(selected, '#166534', 'solid');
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
      {/* Green terminal PCB mount on lab baseplate */}
      <group position={[blockX, blockY, blockZ]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.14, 0.38]} />
          <meshStandardMaterial
            color={pcbStyle.color}
            emissive={pcbStyle.emissive}
            emissiveIntensity={pcbStyle.emissiveIntensity}
            roughness={0.42}
            metalness={0.12}
          />
        </mesh>
        {/* Brass terminal posts */}
        {[-0.32, 0.32].map((tx, idx) => (
          <mesh key={idx} position={[tx, 0.1, 0]} castShadow>
            <cylinderGeometry args={[0.042, 0.046, 0.12, 14]} />
            <meshStandardMaterial color="#d4a017" metalness={0.85} roughness={0.25} />
          </mesh>
        ))}
        {/* Axial resistor leads */}
        <mesh position={[0, 0.14, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.015, 0.015, 0.64, 10]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
        </mesh>
        {/* Ceramic resistor body */}
        <mesh position={[0, 0.14, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.068, 0.068, 0.34, 16]} />
          <meshStandardMaterial color="#d6b88a" roughness={0.48} metalness={0.05} />
        </mesh>
        {/* Color-code bands on resistor */}
        {[
          { x: -0.1, c: '#78350f' },
          { x: -0.03, c: '#111827' },
          { x: 0.04, c: '#dc2626' },
          { x: 0.11, c: '#ca8a04' },
        ].map((b, idx) => (
          <mesh key={idx} position={[b.x, 0.14, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.0705, 0.0705, 0.024, 16]} />
            <meshStandardMaterial color={b.c} roughness={0.4} />
          </mesh>
        ))}
      </group>

      {/* Black anode wire & Red cathode wire */}
      <mesh geometry={blackWireGeo} castShadow>
        <meshStandardMaterial
          color={blackWireStyle.color}
          emissive={blackWireStyle.emissive}
          emissiveIntensity={blackWireStyle.emissiveIntensity}
          roughness={0.45}
          metalness={0.15}
        />
      </mesh>
      <mesh geometry={redWireGeo} castShadow>
        <meshStandardMaterial
          color={redWireStyle.color}
          emissive={redWireStyle.emissive}
          emissiveIntensity={redWireStyle.emissiveIntensity}
          roughness={0.42}
          metalness={0.15}
        />
      </mesh>

      {/* Cyan electron flow pulses strictly on external circuit */}
      <instancedMesh ref={pulseMeshRef} args={[undefined, undefined, pulseCount]} frustumCulled={false}>
        <sphereGeometry args={[0.038, 12, 12]} />
        <meshStandardMaterial
          color="#06b6d4"
          emissive="#0891b2"
          emissiveIntensity={1.1}
          roughness={0.2}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Barbed port + curved translucent silicone hose routing to lab baseplate edge,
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
}: {
  portPosition: [number, number, number];
  outletDirection: 1 | -1;
  baseY: number;
  flowRateM3PerS: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
}) {
  const curve = useMemo(() => {
    const p = new THREE.Vector3(...portPosition);
    const d = outletDirection;
    return new THREE.CatmullRomCurve3([
      p,
      new THREE.Vector3(p.x + d * 0.24, p.y, p.z),
      new THREE.Vector3(p.x + d * 0.56, p.y - 0.16, p.z + 0.1),
      new THREE.Vector3(p.x + d * 0.72, baseY + 0.09, p.z + 0.24),
      new THREE.Vector3(p.x + d * 1.05, baseY + 0.06, p.z + 0.34),
    ]);
  }, [portPosition, outletDirection, baseY]);

  const tubeGeo = useMemo(() => new THREE.TubeGeometry(curve, 32, 0.044, 12, false), [curve]);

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
    if (active) {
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
  const hoseStyle = getSelectionMaterialProps(selected, '#cfc5b4', 'solid');

  return (
    <group
      name="silicone_tubing"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      {/* Black polypropylene barbed fitting */}
      <mesh position={portPosition} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.072, 0.062, 0.14, 14]} />
        <meshStandardMaterial
          color={fittingStyle.color}
          emissive={fittingStyle.emissive}
          emissiveIntensity={fittingStyle.emissiveIntensity}
          roughness={0.5}
          metalness={0.2}
        />
      </mesh>
      {/* Translucent silicone hose */}
      <mesh geometry={tubeGeo} castShadow>
        <meshStandardMaterial
          color={hoseStyle.color}
          emissive={hoseStyle.emissive}
          emissiveIntensity={hoseStyle.emissiveIntensity}
          roughness={0.52}
          metalness={0.05}
        />
      </mesh>
      <instancedMesh ref={tracerRef} args={[undefined, undefined, tracerCount]} frustumCulled={false}>
        <sphereGeometry args={[0.028, 10, 10]} />
        <meshStandardMaterial color="#0284c7" emissive="#0369a1" emissiveIntensity={0.6} />
      </instancedMesh>
    </group>
  );
}

/**
 * Top Ag/AgCl reference electrode probe.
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
      {/* Glass body plunging into anolyte */}
      <mesh position={[0, -0.18, 0]}>
        <cylinderGeometry args={[0.026, 0.022, 0.72, 12]} />
        <meshPhysicalMaterial color="#e2e8f0" transparent opacity={0.65} roughness={0.1} />
      </mesh>
      {/* Red cap + silver contact pin */}
      <mesh position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.048, 0.042, 0.1, 14]} />
        <meshStandardMaterial
          color={capStyle.color}
          emissive={capStyle.emissive}
          emissiveIntensity={capStyle.emissiveIntensity}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0, 0.42, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.34, 10]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
}

/**
 * Deterministic seeded instanced biofilm colony layer mounted onto a flat plate
 * OR wrapped around a radial carbon-fiber graphite brush anode.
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
}) {
  const count = 180;
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const seeds = useMemo(() => {
    const rng = createSeededRng(seed + 1337);
    return Array.from({ length: count }, () => ({
      y: (rng() - 0.5) * widthY * 0.86,
      z: (rng() - 0.5) * widthZ * 0.86,
      xOff: (rng() - 0.15) * 0.055,
      // Brush mantle angles (full circumference with richer colonization on +X/+Z side)
      theta: (rng() - 0.35) * Math.PI * 1.85,
      radialFrac: 0.72 + rng() * 0.34,
      r: 0.018 + rng() * 0.026,
      rotX: rng() * Math.PI,
      rotY: rng() * Math.PI,
      rotZ: rng() * Math.PI,
      stretch: 0.85 + rng() * 0.95,
    }));
  }, [seed, widthY, widthZ]);

  const scratch = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    if (coverage <= 0) {
      for (let idx = 0; idx < seeds.length; idx++) {
        scratch.position.set(0, 0, 0);
        scratch.scale.setScalar(0);
        scratch.updateMatrix();
        mesh.setMatrixAt(idx, scratch.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }

    const modeBoost = visualMode === 'biofilm' ? 1.24 : 1.0;
    const scaleFactor = (0.38 + coverage * 1.08) * modeBoost;

    seeds.forEach((c, idx) => {
      if (shape === 'brush') {
        const radialR = brushRadius * c.radialFrac + 0.012 * coverage;
        scratch.position.set(
          centerX + Math.cos(c.theta) * radialR,
          c.y,
          Math.sin(c.theta) * radialR
        );
      } else {
        scratch.position.set(centerX + c.xOff * scaleFactor, c.y, c.z);
      }
      scratch.rotation.set(c.rotX, c.rotY, c.rotZ);
      scratch.scale.set(
        c.r * scaleFactor * 0.88,
        c.r * scaleFactor * c.stretch,
        c.r * scaleFactor * 0.88
      );
      scratch.updateMatrix();
      mesh.setMatrixAt(idx, scratch.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [centerX, coverage, seeds, scratch, visualMode, shape, brushRadius]);

  const biofilmBoost = visualMode === 'biofilm';
  const color = selected ? '#84cc16' : biofilmBoost ? '#65a30d' : '#4d7c0f';
  const emissive = selected ? '#0284c7' : biofilmBoost ? '#365314' : '#1a2e05';
  const emissiveIntensity = selected ? 0.52 : biofilmBoost ? 0.45 : 0.18;

  return (
    <instancedMesh
      ref={meshRef}
      name="electrogenic_biofilm"
      args={[undefined, undefined, count]}
      visible={coverage > 0}
      frustumCulled={false}
      onClick={(e) => {
        if (coverage <= 0) return;
        e.stopPropagation();
        onSelect();
      }}
    >
      <capsuleGeometry args={[0.68, 0.92, 6, 10]} />
      <meshStandardMaterial
        color={color}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        roughness={0.58}
      />
    </instancedMesh>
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
}: {
  startX: number;
  endX: number;
  spanY: number;
  spanZ: number;
  currentA: number;
  visualMode: SceneVisualMode;
  seed: number;
}) {
  const count = 18;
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
    if (show) {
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
      <sphereGeometry args={[0.036, 10, 10]} />
      <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.45} roughness={0.3} />
    </instancedMesh>
  );
}
