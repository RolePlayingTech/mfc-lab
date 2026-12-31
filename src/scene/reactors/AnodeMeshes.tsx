import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type {
  AnodeMaterialRecord,
  CathodeCatalystFormulationRecord,
  GasDiffusionLayerRecord,
} from '../../data/catalogs/materials.ts';
import type { AnodeCollectorGeometry } from '../../simulation/types.ts';
import {
  isBareCathodeMaterial,
  type ProceduralTexturePool,
  resolveAnodeVisualKind,
  resolveCathodeVisualKind,
} from '../materials/proceduralTextures.ts';
import type { GraphicsQuality } from '../types.ts';

/** Deterministic PRNG (Mulberry32) */
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEL_BLEND = new THREE.Color('#38bdf8');
const SEL_SCRATCH = new THREE.Color();

function selectionTint(
  selected: boolean,
  baseHex: string,
  hovered = false
): {
  color: string;
  emissive: string;
  emissiveIntensity: number;
} {
  if (!selected) {
    if (hovered) {
      return { color: '#ffffff', emissive: '#0ea5e9', emissiveIntensity: 0.24 };
    }
    return { color: '#ffffff', emissive: '#000000', emissiveIntensity: 0 };
  }
  SEL_SCRATCH.set(baseHex).lerp(SEL_BLEND, 0.35);
  return {
    color: `#${SEL_SCRATCH.getHexString()}`,
    emissive: '#0284c7',
    emissiveIntensity: 0.42,
  };
}

export interface BrushBristleSpec {
  readonly y: number;
  readonly theta: number;
  readonly pitch: number;
  readonly length: number;
  readonly thickness: number;
  readonly tone: number;
}

/**
 * Pure deterministic radial bristle layout for the graphite bottle-brush anode
 * (shared between RealisticGraphiteBrushAnode and CAD export fixture tests).
 */
export function computeBrushBristleSpecs(
  seed: number,
  brushHeight: number,
  brushRadius: number,
  bristleCount: number
): BrushBristleSpec[] {
  const rng = seededRng(seed + 5151);
  return Array.from({ length: bristleCount }, (_, idx) => {
    const frac = idx / Math.max(1, bristleCount - 1);
    // Taper slightly at top & bottom ends like a real bottle brush
    const endTaper = Math.sin(Math.PI * (0.08 + frac * 0.84));
    const y = (frac - 0.5) * brushHeight * 0.96 + (rng() - 0.5) * 0.014;
    const theta = idx * 2.39996323 + (rng() - 0.5) * 0.2;
    const pitch = (rng() - 0.5) * 0.34;
    const length = brushRadius * (0.76 + rng() * 0.28) * (0.72 + 0.28 * endTaper);
    const thickness = 0.0038 + rng() * 0.0026;
    const tone = 0.78 + rng() * 0.44;
    return { y, theta, pitch, length, thickness, tone };
  });
}

/**
 * Pure local instance matrices for radial carbon-fiber brush bristles.
 */
export function computeBrushBristleMatrices(
  bristles: readonly BrushBristleSpec[]
): THREE.Matrix4[] {
  const scratch = new THREE.Object3D();
  const upAxis = new THREE.Vector3(0, 1, 0);
  const dirVec = new THREE.Vector3();

  return bristles.map((b) => {
    const cosP = Math.cos(b.pitch);
    dirVec
      .set(Math.cos(b.theta) * cosP, Math.sin(b.pitch), Math.sin(b.theta) * cosP)
      .normalize();
    scratch.position.set(
      dirVec.x * (b.length * 0.5 + 0.018),
      b.y + dirVec.y * (b.length * 0.5),
      dirVec.z * (b.length * 0.5 + 0.018)
    );
    scratch.quaternion.setFromUnitVectors(upAxis, dirVec);
    scratch.scale.set(b.thickness, b.length, b.thickness);
    scratch.updateMatrix();
    return scratch.matrix.clone();
  });
}

/**
 * Upgraded Laboratory Carbon-Fiber Bottle-Brush Anode (Logan et al., ES&T 2007):
 * - Helically twisted twin-strand titanium core wire + machined crimp collar
 * - Dense porous carbon core (for clean STL/OBJ export)
 * - Layered radial carbon-fiber bristle whorls with subtle per-bristle graphite tone variation
 */
export function RealisticGraphiteBrushAnode({
  electrodeSide,
  brushRadius,
  halfH,
  baseColor,
  seed,
  selected,
  hovered = false,
  quality,
}: {
  electrodeSide: number;
  brushRadius: number;
  halfH: number;
  baseColor: string;
  seed: number;
  selected: boolean;
  hovered?: boolean;
  quality: GraphicsQuality;
}) {
  const bristleCount = quality === 'high' ? 360 : quality === 'balanced' ? 240 : 140;
  const bristleRef = useRef<THREE.InstancedMesh>(null);

  const brushHeight = electrodeSide * 0.94;
  const coreSpan = brushHeight + 0.22;

  // Helical twisted twin-strand titanium spine tubes (cleanly disposed)
  const [strandGeoA, strandGeoB] = useMemo(() => {
    const buildHelix = (phaseOffset: number) => {
      const pts: THREE.Vector3[] = [];
      const steps = 28;
      const turns = 4.5;
      const r = 0.013;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const y = (t - 0.5) * coreSpan;
        const ang = t * Math.PI * 2 * turns + phaseOffset;
        pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      return new THREE.TubeGeometry(curve, 36, 0.011, 7, false);
    };
    return [buildHelix(0), buildHelix(Math.PI)];
  }, [coreSpan]);

  useEffect(() => {
    return () => {
      strandGeoA.dispose();
      strandGeoB.dispose();
    };
  }, [strandGeoA, strandGeoB]);

  const bristles = useMemo(
    () => computeBrushBristleSpecs(seed, brushHeight, brushRadius, bristleCount),
    [seed, brushHeight, brushRadius, bristleCount]
  );

  const bristleMatrices = useMemo(() => computeBrushBristleMatrices(bristles), [bristles]);

  useEffect(() => {
    const mesh = bristleRef.current;
    if (!mesh) return;
    const baseC = new THREE.Color(selected ? '#60a5fa' : '#353942');
    const c = new THREE.Color();
    for (let i = 0; i < bristleCount; i++) {
      mesh.setMatrixAt(i, bristleMatrices[i]);
      c.copy(baseC).multiplyScalar(bristles[i].tone);
      mesh.setColorAt(i, c);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [bristles, bristleMatrices, bristleCount, selected]);

  const sel = selectionTint(selected, baseColor, hovered);

  return (
    <group name="graphite_brush_anode">
      {/* Twisted twin-strand titanium core wire */}
      <mesh name="graphite_brush_core_strand_a" geometry={strandGeoA} castShadow>
        <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
      </mesh>
      <mesh name="graphite_brush_core_strand_b" geometry={strandGeoB} castShadow>
        <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.26} />
      </mesh>

      {/* Machined top titanium crimp ferrule */}
      <mesh name="graphite_brush_ferrule" position={[0, brushHeight * 0.5 + 0.06, 0]} castShadow>
        <cylinderGeometry args={[0.032, 0.028, 0.075, 14]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.22} />
      </mesh>

      {/* Inner carbon core (ensures solid volume + watertight CAD export) */}
      <mesh name="graphite_brush_inner_core" castShadow>
        <cylinderGeometry args={[brushRadius * 0.34, brushRadius * 0.34, brushHeight * 0.94, 16]} />
        <meshStandardMaterial
          color={selected ? sel.color : '#282d36'}
          emissive={sel.emissive}
          emissiveIntensity={sel.emissiveIntensity}
          roughness={0.88}
          metalness={0.16}
        />
      </mesh>

      {/* Instanced radial carbon-fiber bristle whorls */}
      <instancedMesh
        key={bristleCount}
        ref={bristleRef}
        name="graphite_brush_bristles"
        args={[undefined, undefined, bristleCount]}
        castShadow={quality !== 'eco'}
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.62, 1.0, 1.0, 5]} />
        <meshStandardMaterial
          color="#ffffff"
          emissive={sel.emissive}
          emissiveIntensity={sel.emissiveIntensity * 0.7}
          roughness={0.74}
          metalness={0.28}
        />
      </instancedMesh>

      {/* Titanium current-collector stem rising cleanly through top plate */}
      <mesh name="graphite_brush_collector_stem" position={[0, halfH * 0.5 + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
}

/**
 * Slim brushed-metal perimeter frame used for stainless wire mesh electrodes,
 * granular carbon retaining baskets, and `edge_frame` current collectors.
 */
function MetallicPerimeterFrame({
  x,
  height,
  width,
  depthX,
  barWidth,
  color = '#b8c4d0',
}: {
  x: number;
  height: number;
  width: number;
  depthX: number;
  barWidth: number;
  color?: string;
}) {
  const halfH = height * 0.5;
  const halfW = width * 0.5;
  return (
    <group position={[x, 0, 0]} name="electrode_perimeter_frame">
      {/* Top & bottom rails */}
      <mesh position={[0, halfH - barWidth * 0.5, 0]} castShadow>
        <boxGeometry args={[depthX, barWidth, width]} />
        <meshStandardMaterial color={color} metalness={0.86} roughness={0.26} />
      </mesh>
      <mesh position={[0, -halfH + barWidth * 0.5, 0]} castShadow>
        <boxGeometry args={[depthX, barWidth, width]} />
        <meshStandardMaterial color={color} metalness={0.86} roughness={0.26} />
      </mesh>
      {/* Front & back vertical rails */}
      <mesh position={[0, 0, halfW - barWidth * 0.5]} castShadow>
        <boxGeometry args={[depthX, height - barWidth * 2, barWidth]} />
        <meshStandardMaterial color={color} metalness={0.86} roughness={0.26} />
      </mesh>
      <mesh position={[0, 0, -halfW + barWidth * 0.5]} castShadow>
        <boxGeometry args={[depthX, height - barWidth * 2, barWidth]} />
        <meshStandardMaterial color={color} metalness={0.86} roughness={0.26} />
      </mesh>
    </group>
  );
}

/**
 * Physically distinct, procedurally PBR-textured Anode Electrode Mesh.
 * Reflects `anodeMat.id`, `anodeMat.structureClass`, true scaled `anodeHalfX` (`config.anodeThicknessM`),
 * and `collectorGeometry` (`back_plate` | `titanium_core_spine` | `edge_frame`).
 */
export function AnodeElectrodeMesh({
  anodeMat,
  anodeSide,
  anodeHalfX,
  halfH,
  collectorGeometry,
  seed,
  selected,
  hovered = false,
  quality,
  texturePool,
}: {
  anodeMat: AnodeMaterialRecord;
  anodeSide: number;
  anodeHalfX: number;
  halfH: number;
  collectorGeometry: AnodeCollectorGeometry;
  seed: number;
  selected: boolean;
  hovered?: boolean;
  quality: GraphicsQuality;
  texturePool: ProceduralTexturePool;
}) {
  const isBrush = anodeMat.structureClass === 'brush' || anodeMat.id === 'graphite-brush';
  const visualKind = resolveAnodeVisualKind(anodeMat.id, anodeMat.structureClass);
  const thicknessX = anodeHalfX * 2;

  const pbr = useMemo(
    () => (isBrush ? null : texturePool.get(visualKind, anodeMat.color)),
    [isBrush, texturePool, visualKind, anodeMat.color]
  );

  // Subtle retaining mesh overlay for packed granular beds (GAC / biochar)
  const retainingMeshPbr = useMemo(
    () => (visualKind === 'granular' ? texturePool.get('cathode-mesh', '#94a3b8') : null),
    [visualKind, texturePool]
  );

  // Crisp milled edge outline for machined graphite plate
  const plateEdgesGeo = useMemo(() => {
    if (visualKind !== 'planar') return null;
    const box = new THREE.BoxGeometry(thicknessX + 0.002, anodeSide + 0.002, anodeSide + 0.002);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, [visualKind, thicknessX, anodeSide]);

  useEffect(() => {
    return () => {
      plateEdgesGeo?.dispose();
    };
  }, [plateEdgesGeo]);

  if (isBrush) {
    return (
      <RealisticGraphiteBrushAnode
        electrodeSide={anodeSide}
        brushRadius={anodeHalfX}
        halfH={halfH}
        baseColor={anodeMat.color}
        seed={seed}
        selected={selected}
        hovered={hovered}
        quality={quality}
      />
    );
  }

  const sel = selectionTint(selected, anodeMat.color, hovered);
  const collectorOffsetX = collectorGeometry === 'back_plate' ? -anodeHalfX + 0.01 : 0;

  // Stainless steel woven wire mesh: bright open perforated metallic screen!
  if (visualKind === 'stainless-mesh' && pbr) {
    const layerCount = thicknessX > 0.14 ? 3 : thicknessX > 0.065 ? 2 : 1;
    const layerXs =
      layerCount === 1
        ? [0]
        : layerCount === 2
          ? [-anodeHalfX * 0.48, anodeHalfX * 0.48]
          : [-anodeHalfX * 0.68, 0, anodeHalfX * 0.68];

    return (
      <group name="anode_stainless_mesh">
        {layerXs.map((lx, idx) => (
          <group key={idx} position={[lx, 0, 0]}>
            {/* Slim stainless perimeter wire binding per mesh sheet (never blocks edge-on see-through!) */}
            <MetallicPerimeterFrame
              x={0}
              height={anodeSide}
              width={anodeSide}
              depthX={0.016}
              barWidth={0.02}
              color={selected ? '#7dd3fc' : '#dbe4ef'}
            />
            <mesh rotation={[0, Math.PI / 2, 0]} castShadow={idx === 0}>
              <planeGeometry args={[anodeSide - 0.024, anodeSide - 0.024]} />
              <meshStandardMaterial
                map={pbr.map}
                bumpMap={pbr.bumpMap}
                bumpScale={pbr.bumpScale}
                roughnessMap={pbr.roughnessMap}
                alphaMap={pbr.alphaMap}
                alphaTest={pbr.alphaTest ?? 0.45}
                side={THREE.DoubleSide}
                color={sel.color}
                emissive={sel.emissive}
                emissiveIntensity={sel.emissiveIntensity}
                metalness={pbr.metalness}
                roughness={pbr.roughness}
              />
            </mesh>
          </group>
        ))}
        {/* Corner metallic spacer pins tying multi-layer mesh stack cleanly */}
        {layerCount > 1 &&
          [
            [-anodeSide * 0.44, -anodeSide * 0.44],
            [-anodeSide * 0.44, anodeSide * 0.44],
            [anodeSide * 0.44, -anodeSide * 0.44],
            [anodeSide * 0.44, anodeSide * 0.44],
          ].map(([py, pz], idx) => (
            <mesh key={idx} position={[0, py, pz]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.011, 0.011, thicknessX * 0.72, 8]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.2} />
            </mesh>
          ))}
        {/* Welded stainless current collector stem */}
        <mesh position={[collectorOffsetX, halfH * 0.5 + 0.14, 0]} castShadow>
          <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.92} roughness={0.18} />
        </mesh>
      </group>
    );
  }

  return (
    <group name={`anode_${visualKind}`}>
      {/* Primary porous / solid anode slab at true scaled config.anodeThicknessM */}
      {pbr && (
        <mesh castShadow receiveShadow>
          <boxGeometry args={[thicknessX, anodeSide, anodeSide]} />
          <meshStandardMaterial
            map={pbr.map}
            bumpMap={pbr.bumpMap}
            bumpScale={pbr.bumpScale}
            roughnessMap={pbr.roughnessMap}
            color={sel.color}
            emissive={sel.emissive}
            emissiveIntensity={sel.emissiveIntensity}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
          />
        </mesh>
      )}

      {/* Subtle machined bevel edge accent on planar graphite plate */}
      {plateEdgesGeo && (
        <lineSegments geometry={plateEdgesGeo} userData={{ excludeFromCadExport: true }}>
          <lineBasicMaterial color={selected ? '#38bdf8' : '#7b8794'} transparent opacity={0.55} />
        </lineSegments>
      )}

      {/* Packed granular bed (GAC / Biochar) metallic retaining screen basket */}
      {visualKind === 'granular' && retainingMeshPbr && (
        <>
          <MetallicPerimeterFrame
            x={0}
            height={anodeSide + 0.016}
            width={anodeSide + 0.016}
            depthX={thicknessX + 0.016}
            barWidth={0.03}
            color="#94a3b8"
          />
          {[-1, 1].map((side) => (
            <mesh
              key={side}
              position={[side * (anodeHalfX + 0.005), 0, 0]}
              rotation={[0, Math.PI / 2, 0]}
            >
              <planeGeometry args={[anodeSide - 0.04, anodeSide - 0.04]} />
              <meshStandardMaterial
                map={retainingMeshPbr.map}
                alphaMap={retainingMeshPbr.alphaMap}
                alphaTest={0.45}
                side={THREE.DoubleSide}
                metalness={0.82}
                roughness={0.28}
                color="#cbd5e1"
              />
            </mesh>
          ))}
        </>
      )}

      {/* Physical current-collector geometry matching config.anodeCollectorGeometry */}
      {collectorGeometry === 'back_plate' && (
        <mesh position={[-anodeHalfX - 0.008, 0, 0]} castShadow>
          <boxGeometry args={[0.014, anodeSide * 0.96, anodeSide * 0.96]} />
          <meshStandardMaterial color="#8fa0b2" metalness={0.88} roughness={0.26} />
        </mesh>
      )}
      {collectorGeometry === 'edge_frame' && visualKind !== 'granular' && (
        <MetallicPerimeterFrame
          x={0}
          height={anodeSide + 0.014}
          width={anodeSide + 0.014}
          depthX={thicknessX + 0.012}
          barWidth={0.028}
          color="#94a3b8"
        />
      )}
      {collectorGeometry === 'titanium_core_spine' && (
        <mesh position={[0, 0, 0]}>
          <cylinderGeometry args={[0.016, 0.016, anodeSide * 1.02, 10]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.22} />
        </mesh>
      )}

      {/* Titanium current-collector stem rising cleanly through top plate */}
      <mesh position={[collectorOffsetX, halfH * 0.5 + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
}

/**
 * Procedural hydrophobic flooding micro-droplets on the air-side PTFE GDL face
 * when effective water saturation s_w >= 0.65 (non-CAD visual sheen indicator).
 */
function GdlFloodingDroplets({
  windowInner,
  effectiveSw,
  quality,
}: {
  windowInner: number;
  effectiveSw: number;
  quality: GraphicsQuality;
}) {
  const flooded = effectiveSw >= 0.65;
  const count = quality === 'eco' ? 22 : 42;
  const dropletRef = useRef<THREE.InstancedMesh>(null);
  const scratch = useMemo(() => new THREE.Object3D(), []);

  const droplets = useMemo(() => {
    const rng = seededRng(6501);
    return Array.from({ length: count }, (_, idx) => ({
      y: (rng() - 0.5) * windowInner * 0.84,
      z: (rng() - 0.5) * windowInner * 0.84,
      r: 0.011 + rng() * 0.017,
      threshold: idx / count,
    }));
  }, [count, windowInner]);

  useEffect(() => {
    const mesh = dropletRef.current;
    if (!mesh || !flooded) return;
    const severity = THREE.MathUtils.clamp((effectiveSw - 0.65) / 0.33, 0.2, 1);
    const activeFrac = 0.45 + 0.55 * severity;
    for (let i = 0; i < count; i++) {
      const d = droplets[i];
      if (d.threshold > activeFrac) {
        scratch.scale.setScalar(0.00001);
        scratch.updateMatrix();
        mesh.setMatrixAt(i, scratch.matrix);
        continue;
      }
      const rad = d.r * (0.78 + 0.48 * severity);
      scratch.position.set(0.036, d.y, d.z);
      scratch.scale.set(rad * 0.42, rad, rad);
      scratch.updateMatrix();
      mesh.setMatrixAt(i, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [flooded, effectiveSw, droplets, count, scratch]);

  if (!flooded) return null;

  return (
    <instancedMesh
      key={`gdl-droplets-${count}`}
      ref={dropletRef}
      name="gdl_flooding_micro_droplets"
      args={[undefined, undefined, count]}
      frustumCulled={false}
      userData={{ excludeFromCadExport: true }}
    >
      <sphereGeometry args={[1, 10, 8]} />
      {quality === 'eco' ? (
        <meshStandardMaterial
          color="#bae6fd"
          transparent
          opacity={0.76}
          roughness={0.08}
          metalness={0.22}
        />
      ) : (
        <meshPhysicalMaterial
          color="#dbeafe"
          transparent
          opacity={0.82}
          roughness={0.04}
          metalness={0.06}
          ior={1.333}
          clearcoat={1}
          clearcoatRoughness={0.03}
          reflectivity={0.96}
        />
      )}
    </instancedMesh>
  );
}

/**
 * Physically realistic Air-Cathode multi-layer stack:
 * - Bare/uncoated cathodes (e.g. bare carbon felt, cloth, paper, stainless mesh, foam) render
 *   as their authentic substrate without fabricating a fake deposited catalyst film (#61).
 * - Catalyzed cathodes (Pt/C, MnO2, AC, Fe-N-C) render a distinct electrolyte-facing catalyst coating.
 * - Sintered microporous hydrophobic PTFE Gas Diffusion Layer (darkens + hydrophobic micro-droplet
 *   sheen when flooded s_w >= 0.65)
 * - Fine woven stainless-steel current-collector screen (single alpha-tested PBR plane)
 */
export function AirCathodeStackMesh({
  cathodeMat,
  catalystLoadingMgPerCm2,
  gdl,
  effectiveSw,
  cathodeSide,
  gdlBackingSide,
  windowInner,
  halfH,
  selected,
  hovered = false,
  quality = 'high',
  texturePool,
}: {
  cathodeMat: CathodeCatalystFormulationRecord;
  catalystLoadingMgPerCm2?: number | null;
  gdl: GasDiffusionLayerRecord;
  effectiveSw: number;
  cathodeSide: number;
  gdlBackingSide: number;
  windowInner: number;
  halfH: number;
  selected: boolean;
  hovered?: boolean;
  quality?: GraphicsQuality;
  texturePool: ProceduralTexturePool;
}) {
  const isBare = isBareCathodeMaterial(cathodeMat, catalystLoadingMgPerCm2);
  const catKind = resolveCathodeVisualKind(
    cathodeMat.id,
    cathodeMat.chemistryClass,
    isBare ? cathodeMat.supportMaterial : undefined
  );
  const catPbr = useMemo(
    () => texturePool.get(catKind, cathodeMat.color),
    [texturePool, catKind, cathodeMat.color]
  );

  const isFlooded = effectiveSw >= 0.65;
  const gdlBaseColor = isFlooded
    ? '#5b6b80'
    : gdl.architecture === 'bare-cloth'
      ? '#3f424a'
      : gdl.architecture === 'rolled-ac-mesh'
        ? '#a8b3c1'
        : gdl.ptfeDiffusionLayers >= 6
          ? '#f3f6fa'
          : '#e6ecf2';

  const ptfePbr = useMemo(
    () =>
      texturePool.get(
        gdl.architecture === 'bare-cloth' ? 'cloth' : 'cathode-ptfe',
        gdlBaseColor
      ),
    [texturePool, gdl.architecture, gdlBaseColor]
  );

  const collectorMeshPbr = useMemo(
    () => texturePool.get('cathode-mesh', '#dce5f0'),
    [texturePool]
  );

  const sel = selectionTint(selected, cathodeMat.color, hovered);
  const selPtfe = selectionTint(selected, gdlBaseColor, hovered);

  // Bare/uncoated substrates keep their true fibrous/metallic PBR; catalyzed coatings show Pt/C vs MnO2 finish
  const isThickPorousBare =
    isBare &&
    (catKind === 'felt' ||
      catKind === 'foam-carbon' ||
      catKind === 'foam-metal' ||
      catKind === 'granular');
  const activeLayerThickness = isThickPorousBare ? 0.064 : 0.036;
  const activeLayerCenterX = -0.006 - activeLayerThickness * 0.5;
  const activeMetalness = isBare
    ? catPbr.metalness
    : cathodeMat.chemistryClass === 'pgm'
      ? 0.44
      : cathodeMat.chemistryClass === 'carbon'
        ? 0.14
        : catPbr.metalness;
  const activeRoughness = isBare
    ? catPbr.roughness
    : cathodeMat.chemistryClass === 'pgm'
      ? 0.48
      : cathodeMat.chemistryClass === 'carbon'
        ? 0.86
        : catPbr.roughness;

  return (
    <group name="air_cathode_layers">
      {/* Electrolyte-facing bare substrate OR deposited catalyst layer (never fabricates catalyst on bare profiles) */}
      {isBare && catKind === 'stainless-mesh' ? (
        <group name="air_cathode_bare_substrate" position={[-0.024, 0, 0]}>
          <MetallicPerimeterFrame
            x={0}
            height={cathodeSide}
            width={cathodeSide}
            depthX={0.024}
            barWidth={0.024}
            color={selected ? '#7dd3fc' : '#cbd5e1'}
          />
          <mesh rotation={[0, Math.PI / 2, 0]} castShadow>
            <planeGeometry args={[cathodeSide - 0.036, cathodeSide - 0.036]} />
            <meshStandardMaterial
              map={catPbr.map}
              bumpMap={catPbr.bumpMap}
              bumpScale={catPbr.bumpScale}
              roughnessMap={catPbr.roughnessMap}
              alphaMap={catPbr.alphaMap}
              alphaTest={0.45}
              side={THREE.DoubleSide}
              color={sel.color}
              emissive={sel.emissive}
              emissiveIntensity={sel.emissiveIntensity}
              metalness={catPbr.metalness}
              roughness={catPbr.roughness}
            />
          </mesh>
        </group>
      ) : (
        <mesh
          name={isBare ? 'air_cathode_bare_substrate' : 'air_cathode_catalyst_layer'}
          position={[activeLayerCenterX, 0, 0]}
          castShadow
        >
          <boxGeometry args={[activeLayerThickness, cathodeSide, cathodeSide]} />
          <meshStandardMaterial
            map={catPbr.map}
            bumpMap={catPbr.bumpMap}
            bumpScale={catPbr.bumpScale}
            roughnessMap={catPbr.roughnessMap}
            color={sel.color}
            emissive={sel.emissive}
            emissiveIntensity={sel.emissiveIntensity}
            metalness={activeMetalness}
            roughness={activeRoughness}
          />
        </mesh>
      )}

      {/* Hydrophobic PTFE gas-diffusion layer (wet sheen roughness shift when flooded) */}
      <mesh position={[0.014, 0, 0]}>
        <boxGeometry args={[0.034, gdlBackingSide, gdlBackingSide]} />
        <meshStandardMaterial
          map={ptfePbr.map}
          bumpMap={ptfePbr.bumpMap}
          bumpScale={ptfePbr.bumpScale}
          roughnessMap={ptfePbr.roughnessMap}
          color={selPtfe.color}
          emissive={selPtfe.emissive}
          emissiveIntensity={selPtfe.emissiveIntensity * 0.55}
          metalness={isFlooded ? 0.18 : ptfePbr.metalness}
          roughness={isFlooded ? 0.26 : ptfePbr.roughness}
        />
      </mesh>

      {/* Fine woven stainless current-collector screen (1 draw call vs old coarse 4x4 grid!) */}
      <mesh position={[0.034, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[windowInner + 0.04, windowInner + 0.04]} />
        <meshStandardMaterial
          map={collectorMeshPbr.map}
          bumpMap={collectorMeshPbr.bumpMap}
          bumpScale={collectorMeshPbr.bumpScale}
          roughnessMap={collectorMeshPbr.roughnessMap}
          alphaMap={collectorMeshPbr.alphaMap}
          alphaTest={collectorMeshPbr.alphaTest ?? 0.42}
          side={THREE.DoubleSide}
          metalness={collectorMeshPbr.metalness}
          roughness={collectorMeshPbr.roughness}
          color={selected ? '#bae6fd' : '#ffffff'}
        />
      </mesh>

      {/* Hydrophobic water micro-droplet beading on air-side face when s_w >= 0.65 */}
      <GdlFloodingDroplets windowInner={windowInner} effectiveSw={effectiveSw} quality={quality} />

      {/* Copper-brass cathode collector stem */}
      <mesh position={[0, halfH * 0.5 + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
        <meshStandardMaterial color="#c9802c" metalness={0.86} roughness={0.22} />
      </mesh>
    </group>
  );
}

/**
 * Submerged H-Cell Cathode Electrode Mesh with authentic substrate/catalyst PBR (#61).
 * Renders bare carbon felt as a thick matte fibrous pad (for dual-felt H-Cell parity),
 * graphite brush with radial bristles, stainless woven mesh, porous foam/granular, or coated plate.
 */
export function SubmergedCathodeMesh({
  cathodeMat,
  cathodeSide,
  halfH,
  selected,
  hovered = false,
  quality = 'high',
  seed = 1,
  texturePool,
}: {
  cathodeMat: CathodeCatalystFormulationRecord;
  cathodeSide: number;
  halfH: number;
  selected: boolean;
  hovered?: boolean;
  quality?: GraphicsQuality;
  seed?: number;
  texturePool: ProceduralTexturePool;
}) {
  const isBare = isBareCathodeMaterial(cathodeMat);
  const isBrush =
    cathodeMat.id.toLowerCase().includes('brush') ||
    (isBare && cathodeMat.supportMaterial.toLowerCase().includes('brush'));
  const catKind = resolveCathodeVisualKind(
    cathodeMat.id,
    cathodeMat.chemistryClass,
    isBare ? cathodeMat.supportMaterial : undefined
  );
  const pbr = useMemo(
    () => (isBrush ? null : texturePool.get(catKind, cathodeMat.color)),
    [isBrush, texturePool, catKind, cathodeMat.color]
  );
  const retainingMeshPbr = useMemo(
    () => (catKind === 'granular' ? texturePool.get('cathode-mesh', '#94a3b8') : null),
    [catKind, texturePool]
  );
  const sel = selectionTint(selected, cathodeMat.color, hovered);

  if (isBrush) {
    return (
      <group name="hcell_cathode_brush">
        <RealisticGraphiteBrushAnode
          electrodeSide={cathodeSide}
          brushRadius={Math.min(0.18, Math.max(0.09, cathodeSide * 0.135))}
          halfH={halfH}
          baseColor={cathodeMat.color}
          seed={seed + 313}
          selected={selected}
          hovered={hovered}
          quality={quality}
        />
      </group>
    );
  }

  if (catKind === 'stainless-mesh' && pbr) {
    return (
      <group name="hcell_cathode_mesh">
        <MetallicPerimeterFrame
          x={0}
          height={cathodeSide}
          width={cathodeSide}
          depthX={0.048}
          barWidth={0.034}
          color={selected ? '#7dd3fc' : '#cbd5e1'}
        />
        <mesh position={[0, 0, 0]} rotation={[0, Math.PI / 2, 0]} castShadow>
          <planeGeometry args={[cathodeSide - 0.05, cathodeSide - 0.05]} />
          <meshStandardMaterial
            map={pbr.map}
            bumpMap={pbr.bumpMap}
            bumpScale={pbr.bumpScale}
            roughnessMap={pbr.roughnessMap}
            alphaMap={pbr.alphaMap}
            alphaTest={0.45}
            side={THREE.DoubleSide}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
            color={sel.color}
            emissive={sel.emissive}
            emissiveIntensity={sel.emissiveIntensity}
          />
        </mesh>
        <mesh position={[0, halfH * 0.5 + 0.14, 0]} castShadow>
          <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
          <meshStandardMaterial color="#c27828" metalness={0.86} roughness={0.24} />
        </mesh>
      </group>
    );
  }

  const isThickFelt = catKind === 'felt';
  const isThickPorous =
    isThickFelt || catKind === 'foam-carbon' || catKind === 'foam-metal' || catKind === 'granular';
  const slabThickness = isThickFelt ? 0.125 : isThickPorous ? 0.11 : 0.072;

  return (
    <group name={isThickFelt ? 'hcell_cathode_felt' : `hcell_cathode_${catKind}`}>
      {pbr && (
        <mesh castShadow receiveShadow>
          <boxGeometry args={[slabThickness, cathodeSide, cathodeSide]} />
          <meshStandardMaterial
            map={pbr.map}
            bumpMap={pbr.bumpMap}
            bumpScale={pbr.bumpScale}
            roughnessMap={pbr.roughnessMap}
            color={sel.color}
            emissive={sel.emissive}
            emissiveIntensity={sel.emissiveIntensity}
            metalness={pbr.metalness}
            roughness={pbr.roughness}
          />
        </mesh>
      )}
      {catKind === 'granular' && retainingMeshPbr && (
        <MetallicPerimeterFrame
          x={0}
          height={cathodeSide + 0.014}
          width={cathodeSide + 0.014}
          depthX={slabThickness + 0.014}
          barWidth={0.028}
          color="#94a3b8"
        />
      )}
      {/* Top clamping clip for thick bare felt pad (no fake catalyst layer) */}
      {isThickFelt && (
        <mesh position={[0, cathodeSide * 0.5 + 0.018, 0]} castShadow>
          <boxGeometry args={[slabThickness + 0.024, 0.036, cathodeSide * 0.42]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.86} roughness={0.26} />
        </mesh>
      )}
      <mesh position={[0, halfH * 0.5 + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.02, 0.02, halfH + 0.16, 12]} />
        <meshStandardMaterial color="#c27828" metalness={0.86} roughness={0.24} />
      </mesh>
    </group>
  );
}
