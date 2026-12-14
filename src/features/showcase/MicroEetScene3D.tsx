import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getMicrobe } from '../../data/catalogs/microbes.ts';
import type { Locale } from '../../i18n/types.ts';
import { createSeededRng } from '../../scene/reactors/sharedHardware.tsx';
import type { StudioTheme } from '../../scene/types.ts';
import { useDisposeGroupOnUnmount } from '../../scene/webglLifecycle.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
import { classifyEetMechanism, type EetMechanismVisualKind } from './ShowcaseChapters.ts';

export interface MicroEetScene3DProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  studioTheme: StudioTheme;
  locale: Locale;
  hideLabels?: boolean;
  reducedMotion?: boolean;
}

interface CellSpec {
  pos: THREE.Vector3;
  rot: THREE.Euler;
  scale: [number, number, number];
  isDistal: boolean;
  isFermenter: boolean;
  fiberAnchor: THREE.Vector3;
}

interface ShuttleSpec {
  start: THREE.Vector3;
  end: THREE.Vector3;
  arcLift: number;
  offset: number;
  speed: number;
  wobble: number;
}

interface NanowireSegmentSpec {
  mid: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  radius: number;
}

// Pre-allocated color constants eliminate 42x/frame hex string parsing inside useFrame
const COLOR_MEDIATOR_DOWN = new THREE.Color('#38bdf8');
const COLOR_MEDIATOR_UP = new THREE.Color('#a855f7');
const COLOR_FLAVIN_DOWN = new THREE.Color('#fde047');
const COLOR_FLAVIN_UP = new THREE.Color('#f59e0b');
const COLOR_ACETATE = new THREE.Color('#facc15');
const UP_AXIS = new THREE.Vector3(0, 1, 0);

function createCarbonMicroTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#303949';
    ctx.fillRect(0, 0, 128, 128);
    // Fine longitudinal graphite fibril striations
    for (let y = 0; y < 128; y += 3) {
      const shade = 38 + ((y * 17) % 28);
      ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
      ctx.fillRect(0, y, 128, 1.6);
    }
    ctx.strokeStyle = 'rgba(180, 200, 224, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 2; y < 128; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildFiberWeaveGeometries(): {
  geometries: THREE.TubeGeometry[];
  fiberCurves: THREE.CatmullRomCurve3[];
} {
  const geometries: THREE.TubeGeometry[] = [];
  const fiberCurves: THREE.CatmullRomCurve3[] = [];
  const laneOffsets = [-0.96, -0.48, 0, 0.48, 0.96];
  const halfLen = 1.48;
  const radius = 0.088;

  // Warp carbon fiber bundles along X (carrying collected electrons toward +X collector)
  laneOffsets.forEach((zPos, zi) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const u = i / 16;
      const x = -halfLen + u * halfLen * 2;
      const wavePhase = (x / 0.48) * Math.PI + (zi % 2 === 0 ? 0 : Math.PI);
      const y = -0.14 + Math.cos(wavePhase) * 0.055;
      pts.push(new THREE.Vector3(x, y, zPos));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    fiberCurves.push(curve);
    geometries.push(new THREE.TubeGeometry(curve, 44, radius, 12, false));
  });

  // Weft carbon fiber bundles along Z
  laneOffsets.forEach((xPos, xi) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const u = i / 16;
      const z = -halfLen + u * halfLen * 2;
      const wavePhase = (z / 0.48) * Math.PI + (xi % 2 === 0 ? Math.PI : 0);
      const y = -0.14 + Math.cos(wavePhase) * 0.055;
      pts.push(new THREE.Vector3(xPos, y, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    geometries.push(new THREE.TubeGeometry(curve, 44, radius, 12, false));
  });

  return { geometries, fiberCurves };
}

function buildEpsHydrogelGeometry(thicknessScale: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1.36, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const organic =
      1 + 0.065 * Math.sin(x * 3.1 + z * 2.4) + 0.045 * Math.cos(x * 4.7 - z * 3.6);
    const domeHeight = Math.max(0.02, y * 0.48 * thicknessScale * organic);
    const spread = 1 + 0.04 * Math.sin(r * 3.5);
    pos.setXYZ(i, x * spread, domeHeight - 0.14, z * spread);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Magnified Macro-to-Micro Schematic EET Mechanism Diorama rendered inside the exact same
 * StudioScene <Canvas> during Chapter 3 (`overrideMicroEet: true` handled declaratively by StudioScene).
 *
 * Strictly qualitative schematic view adapting to `microbe.eetMechanism`:
 * - Direct nanowires / conductive pili (`Geobacter`, etc.) — rendered via single InstancedMesh!
 * - Outer-membrane cytochromes + diffusing flavin shuttles (`Shewanella`)
 * - Soluble phenazine redox mediators (`Pseudomonas`)
 * - Syntrophic mixed consortium (fermenters -> acetate -> electrogens)
 */
export function MicroEetScene3D({
  config,
  snapshot,
  studioTheme,
  locale,
  hideLabels = false,
  reducedMotion = false,
}: MicroEetScene3DProps) {
  const rootRef = useRef<THREE.Group>(null);
  useDisposeGroupOnUnmount(rootRef);

  const microbe = getMicrobe(config.microbeId);
  const mechanism: EetMechanismVisualKind = classifyEetMechanism(microbe);
  const isPl = locale === 'pl';
  const isDark = studioTheme === 'dark';

  const thicknessScale = THREE.MathUtils.clamp(
    0.55 + (snapshot.biofilmThicknessUm / 65) * 0.72,
    0.48,
    1.35
  );

  // Procedural woven carbon fiber bed + micro-striation texture
  const { geometries: fiberGeos, fiberCurves } = useMemo(() => buildFiberWeaveGeometries(), []);
  const carbonTexture = useMemo(() => createCarbonMicroTexture(), []);
  const epsGeometry = useMemo(() => buildEpsHydrogelGeometry(thicknessScale), [thicknessScale]);

  useEffect(() => {
    return () => {
      for (const g of fiberGeos) g.dispose();
    };
  }, [fiberGeos]);

  useEffect(() => {
    return () => {
      carbonTexture.dispose();
    };
  }, [carbonTexture]);

  useEffect(() => {
    return () => {
      epsGeometry.dispose();
    };
  }, [epsGeometry]);

  // Deterministic bacterial cell placements (proximal fiber-anchored + distal EPS layers)
  const cells = useMemo<CellSpec[]>(() => {
    const rng = createSeededRng(config.seed + 7731);
    const list: CellSpec[] = [];
    const lanes = [-0.96, -0.48, 0, 0.48, 0.96];

    // 20 proximal cells resting on or near the woven carbon fibers
    for (let i = 0; i < 20; i++) {
      const laneIdx = i % lanes.length;
      const zBase = lanes[laneIdx] + (rng() - 0.5) * 0.24;
      const xBase = -1.06 + ((i + 0.5) / 20) * 2.12 + (rng() - 0.5) * 0.14;
      const waveY =
        -0.14 + Math.cos((xBase / 0.48) * Math.PI + (laneIdx % 2 === 0 ? 0 : Math.PI)) * 0.055;
      const fiberY = waveY + 0.095;
      const yLift = 0.03 + rng() * 0.08;
      list.push({
        pos: new THREE.Vector3(xBase, fiberY + yLift, zBase),
        rot: new THREE.Euler(
          (rng() - 0.5) * 0.55,
          rng() * Math.PI,
          Math.PI * 0.5 + (rng() - 0.5) * 0.45
        ),
        scale: [0.92 + rng() * 0.25, 0.9 + rng() * 0.3, 0.92 + rng() * 0.25],
        isDistal: false,
        isFermenter: false,
        fiberAnchor: new THREE.Vector3(xBase + (rng() - 0.5) * 0.08, waveY + 0.075, lanes[laneIdx]),
      });
    }

    // 14 distal cells embedded higher in the EPS hydrogel dome
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + rng() * 0.35;
      const rad = 0.22 + rng() * 0.78;
      const x = Math.cos(angle) * rad;
      const z = Math.sin(angle) * rad;
      const nearestLane = lanes.reduce(
        (best, l) => (Math.abs(l - z) < Math.abs(best - z) ? l : best),
        0
      );
      const waveY = -0.14 + Math.cos((x / 0.48) * Math.PI) * 0.05;
      const y = 0.14 + (0.14 + rng() * 0.24) * thicknessScale;
      list.push({
        pos: new THREE.Vector3(x, y, z),
        rot: new THREE.Euler(
          (rng() - 0.5) * 0.9,
          rng() * Math.PI,
          Math.PI * 0.42 + (rng() - 0.5) * 0.6
        ),
        scale: [0.88 + rng() * 0.24, 0.88 + rng() * 0.26, 0.88 + rng() * 0.24],
        isDistal: true,
        isFermenter: true,
        fiberAnchor: new THREE.Vector3(x * 0.94, waveY + 0.075, nearestLane),
      });
    }

    return list;
  }, [config.seed, thicknessScale]);

  const proximalCells = useMemo(() => cells.filter((c) => !c.isDistal), [cells]);
  const distalCells = useMemo(() => cells.filter((c) => c.isDistal), [cells]);

  // Conductive nanowire / pili filaments converted to piecewise InstancedMesh segments (1 draw call vs 34–44!)
  const { nanowireSegments, nanowireCurves } = useMemo(() => {
    const segments: NanowireSegmentSpec[] = [];
    const curves: THREE.CatmullRomCurve3[] = [];
    const includeDistal = mechanism === 'nanowires';
    const includeProximal = mechanism === 'nanowires' || mechanism === 'mixed_consortium';
    if (!includeDistal && !includeProximal) {
      return { nanowireSegments: segments, nanowireCurves: curves };
    }

    const rng = createSeededRng(config.seed + 5109);
    const segsPerWire = 5;
    for (const cell of cells) {
      if (cell.isDistal && !includeDistal) continue;
      if (!cell.isDistal && !includeProximal) continue;
      const mid = cell.pos.clone().lerp(cell.fiberAnchor, 0.52);
      mid.x += (rng() - 0.5) * 0.12;
      mid.z += (rng() - 0.5) * 0.12;
      mid.y += 0.03;
      const curve = new THREE.CatmullRomCurve3([cell.pos.clone(), mid, cell.fiberAnchor.clone()]);
      curves.push(curve);

      const pts = curve.getPoints(segsPerWire);
      const radius = cell.isDistal ? 0.011 : 0.009;
      for (let s = 0; s < segsPerWire; s++) {
        const a = pts[s];
        const b = pts[s + 1];
        const delta = b.clone().sub(a);
        const length = delta.length();
        if (length > 1e-4) {
          segments.push({
            mid: a.clone().lerp(b, 0.5),
            dir: delta.divideScalar(length),
            length: length * 1.04,
            radius,
          });
        }
      }
    }
    return { nanowireSegments: segments, nanowireCurves: curves };
  }, [cells, config.seed, mechanism]);

  // Redox shuttles (hoisted proximal/distal lists — zero duplicate cells.filter() in loop!)
  const shuttles = useMemo<ShuttleSpec[]>(() => {
    const rng = createSeededRng(config.seed + 8821);
    const list: ShuttleSpec[] = [];
    const count =
      mechanism === 'soluble_mediators' ? 42 : mechanism === 'cytochromes_flavins' ? 32 : 28;
    for (let i = 0; i < count; i++) {
      if (mechanism === 'mixed_consortium' && distalCells.length > 0 && proximalCells.length > 0) {
        const src = distalCells[i % distalCells.length];
        const dst = proximalCells[(i * 3) % proximalCells.length];
        list.push({
          start: src.pos.clone(),
          end: dst.pos.clone(),
          arcLift: 0.04 + rng() * 0.06,
          offset: i / count,
          speed: 0.34 + rng() * 0.2,
          wobble: rng() * Math.PI * 2,
        });
      } else {
        const cell = cells[i % cells.length];
        list.push({
          start: cell.pos.clone(),
          end: cell.fiberAnchor
            .clone()
            .add(new THREE.Vector3((rng() - 0.5) * 0.16, 0.02, (rng() - 0.5) * 0.16)),
          arcLift: 0.06 + rng() * 0.12,
          offset: i / count,
          speed: 0.36 + rng() * 0.25,
          wobble: rng() * Math.PI * 2,
        });
      }
    }
    return list;
  }, [cells, distalCells, proximalCells, config.seed, mechanism]);

  // InstancedMesh refs for zero per-frame React churn
  const electrogenRef = useRef<THREE.InstancedMesh>(null);
  const fermenterRef = useRef<THREE.InstancedMesh>(null);
  const cytoRef = useRef<THREE.InstancedMesh>(null);
  const nanowireInstRef = useRef<THREE.InstancedMesh>(null);
  const electronPulseRef = useRef<THREE.InstancedMesh>(null);
  const fiberElectronRef = useRef<THREE.InstancedMesh>(null);
  const shuttleRef = useRef<THREE.InstancedMesh>(null);
  const codInflowRef = useRef<THREE.InstancedMesh>(null);

  const electrogenCells = useMemo(
    () => (mechanism === 'mixed_consortium' ? proximalCells : cells),
    [cells, proximalCells, mechanism]
  );
  const fermenterCells = useMemo(
    () => (mechanism === 'mixed_consortium' ? distalCells : []),
    [distalCells, mechanism]
  );

  // Populate static bacterial, cytochrome & instanced nanowire filament matrices once per layout update
  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (electrogenRef.current) {
      electrogenCells.forEach((cell, i) => {
        dummy.position.copy(cell.pos);
        dummy.rotation.copy(cell.rot);
        dummy.scale.set(...cell.scale);
        dummy.updateMatrix();
        electrogenRef.current!.setMatrixAt(i, dummy.matrix);
      });
      electrogenRef.current.instanceMatrix.needsUpdate = true;
    }

    if (fermenterRef.current) {
      fermenterCells.forEach((cell, i) => {
        dummy.position.copy(cell.pos);
        dummy.rotation.copy(cell.rot);
        dummy.scale.set(cell.scale[0] * 1.06, cell.scale[1] * 0.92, cell.scale[2] * 1.06);
        dummy.updateMatrix();
        fermenterRef.current!.setMatrixAt(i, dummy.matrix);
      });
      fermenterRef.current.instanceMatrix.needsUpdate = true;
    }

    if (cytoRef.current) {
      proximalCells.forEach((cell, i) => {
        dummy.position.copy(cell.pos).lerp(cell.fiberAnchor, 0.56);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        cytoRef.current!.setMatrixAt(i, dummy.matrix);
      });
      cytoRef.current.instanceMatrix.needsUpdate = true;
    }

    if (nanowireInstRef.current && nanowireSegments.length > 0) {
      nanowireSegments.forEach((seg, i) => {
        dummy.position.copy(seg.mid);
        dummy.quaternion.setFromUnitVectors(UP_AXIS, seg.dir);
        dummy.scale.set(seg.radius, seg.length, seg.radius);
        dummy.updateMatrix();
        nanowireInstRef.current!.setMatrixAt(i, dummy.matrix);
      });
      nanowireInstRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [electrogenCells, fermenterCells, proximalCells, nanowireSegments, mechanism]);

  const phaseRef = useRef(0);
  const staticPlacedRef = useRef(false);
  const scratchObjRef = useRef<THREE.Object3D | null>(null);
  const scratchVecRef = useRef<THREE.Vector3 | null>(null);

  // Honest rate scaling: strictly stops when current = 0 (OCV or incompatible substrate) or reducedMotion
  const currentDensity = snapshot.outputs.currentDensityApm2;
  const activeFlowRate =
    currentDensity <= 1e-6
      ? 0
      : THREE.MathUtils.clamp(0.28 + Math.log10(1 + currentDensity * 4) * 0.55, 0.25, 1.35);

  const nanowirePulseCount = Math.max(1, nanowireCurves.length * 2);
  const fiberElectronCount = fiberCurves.length * 6;

  useEffect(() => {
    staticPlacedRef.current = false;
  }, [mechanism, nanowireCurves, shuttles, activeFlowRate, reducedMotion]);

  useFrame((_, delta) => {
    if (reducedMotion && staticPlacedRef.current) {
      return;
    }
    if (reducedMotion) {
      staticPlacedRef.current = true;
    }

    const scratchObj = (scratchObjRef.current ??= new THREE.Object3D());
    const scratchVec = (scratchVecRef.current ??= new THREE.Vector3());

    if (!reducedMotion && activeFlowRate > 0) {
      phaseRef.current = (phaseRef.current + delta * activeFlowRate) % 1000;
    }
    const t = phaseRef.current;

    // 1. Electron pulses along nanowires -> carbon fibers
    if (electronPulseRef.current && nanowireCurves.length > 0) {
      if (activeFlowRate <= 0) {
        if (electronPulseRef.current.visible) electronPulseRef.current.visible = false;
      } else {
        if (!electronPulseRef.current.visible) electronPulseRef.current.visible = true;
        let idx = 0;
        for (let c = 0; c < nanowireCurves.length; c++) {
          const curve = nanowireCurves[c];
          for (let k = 0; k < 2; k++) {
            const u = (t * 0.55 + c * 0.13 + k * 0.5) % 1;
            curve.getPointAt(u, scratchVec);
            scratchObj.position.copy(scratchVec);
            scratchObj.scale.setScalar(0.85 + 0.35 * Math.sin(u * Math.PI));
            scratchObj.updateMatrix();
            electronPulseRef.current.setMatrixAt(idx++, scratchObj.matrix);
          }
        }
        electronPulseRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Collected electron stream gliding along the woven carbon warp fibers toward +X collector
    if (fiberElectronRef.current) {
      if (activeFlowRate <= 0) {
        if (fiberElectronRef.current.visible) fiberElectronRef.current.visible = false;
      } else {
        if (!fiberElectronRef.current.visible) fiberElectronRef.current.visible = true;
        let idx = 0;
        for (let f = 0; f < fiberCurves.length; f++) {
          const curve = fiberCurves[f];
          for (let k = 0; k < 6; k++) {
            const u = (t * 0.42 + f * 0.17 + k / 6) % 1;
            curve.getPointAt(u, scratchVec);
            scratchVec.y += 0.085;
            scratchObj.position.copy(scratchVec);
            scratchObj.scale.setScalar(0.75 + 0.25 * Math.sin(u * Math.PI));
            scratchObj.updateMatrix();
            fiberElectronRef.current.setMatrixAt(idx++, scratchObj.matrix);
          }
        }
        fiberElectronRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    // 3. Diffusing shuttles (Flavins / Phenazines / Syntrophic Acetate) — zero per-frame hex parsing!
    if (shuttleRef.current && mechanism !== 'nanowires') {
      const isBidirectional =
        mechanism === 'cytochromes_flavins' || mechanism === 'soluble_mediators';
      for (let i = 0; i < shuttles.length; i++) {
        const s = shuttles[i];
        const raw = (t * s.speed + s.offset) % 1;
        const u = isBidirectional ? (raw < 0.5 ? raw * 2 : (1 - raw) * 2) : raw;
        const goingDown = !isBidirectional || raw < 0.5;

        scratchVec.lerpVectors(s.start, s.end, u);
        scratchVec.y += Math.sin(u * Math.PI) * s.arcLift;
        scratchVec.x += Math.sin(t * 2.2 + s.wobble) * 0.025;
        scratchVec.z += Math.cos(t * 1.9 + s.wobble) * 0.025;
        scratchObj.position.copy(scratchVec);
        scratchObj.scale.setScalar(goingDown ? 1.05 : 0.78);
        scratchObj.updateMatrix();
        shuttleRef.current.setMatrixAt(i, scratchObj.matrix);

        if (mechanism === 'soluble_mediators') {
          shuttleRef.current.setColorAt(i, goingDown ? COLOR_MEDIATOR_DOWN : COLOR_MEDIATOR_UP);
        } else if (mechanism === 'cytochromes_flavins') {
          shuttleRef.current.setColorAt(i, goingDown ? COLOR_FLAVIN_DOWN : COLOR_FLAVIN_UP);
        } else {
          shuttleRef.current.setColorAt(i, COLOR_ACETATE);
        }
      }
      shuttleRef.current.instanceMatrix.needsUpdate = true;
      if (shuttleRef.current.instanceColor) {
        shuttleRef.current.instanceColor.needsUpdate = true;
      }
    }

    // 4. Complex organic COD droplets arriving from bulk wastewater in Mixed Consortium mode
    if (codInflowRef.current && mechanism === 'mixed_consortium' && fermenterCells.length > 0) {
      const count = 14;
      for (let i = 0; i < count; i++) {
        const target = fermenterCells[i % fermenterCells.length];
        const u = (t * 0.28 + i / count) % 1;
        scratchVec.set(
          target.pos.x + Math.sin(i * 1.9) * 0.14 * (1 - u),
          THREE.MathUtils.lerp(target.pos.y + 0.56, target.pos.y + 0.04, u),
          target.pos.z + Math.cos(i * 2.3) * 0.14 * (1 - u)
        );
        scratchObj.position.copy(scratchVec);
        scratchObj.scale.setScalar(1.05 - u * 0.45);
        scratchObj.updateMatrix();
        codInflowRef.current.setMatrixAt(i, scratchObj.matrix);
      }
      codInflowRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  const mechanismCallout = useMemo(() => {
    switch (mechanism) {
      case 'nanowires':
        return isPl ? 'Przewodzące pili / nanodruty e⁻' : 'Conductive Pili / e⁻';
      case 'cytochromes_flavins':
        return isPl ? 'Cytochromy + flawiny' : 'Cytochromes + Flavins';
      case 'soluble_mediators':
        return isPl ? 'Mediatory fenazynowe' : 'Phenazine Shuttles';
      case 'mixed_consortium':
        return isPl ? 'Fermentory → octan → e⁻' : 'Fermenters → Acetate → e⁻';
    }
  }, [mechanism, isPl]);

  const electrogenCount = Math.max(1, electrogenCells.length);
  const proximalCount = Math.max(1, proximalCells.length);

  return (
    <group ref={rootRef} name="showcase_micro_eet_diorama" position={[0, 0.08, 0]}>
      {/* Machined circular SEM / Confocal microscope specimen stage */}
      <group position={[0, -0.34, 0]}>
        <mesh receiveShadow>
          <cylinderGeometry args={[1.92, 2.02, 0.09, 48]} />
          <meshStandardMaterial
            color={isDark ? '#1e293b' : '#283446'}
            roughness={0.46}
            metalness={0.44}
          />
        </mesh>
        <mesh position={[0, 0.048, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.72, 1.82, 64]} />
          <meshStandardMaterial
            color={isDark ? '#2dd4bf' : '#0f766e'}
            emissive={isDark ? '#14b8a6' : '#0f766e'}
            emissiveIntensity={0.28}
            roughness={0.35}
          />
        </mesh>
      </group>

      {/* Woven Carbon Fiber Anode Substrate */}
      <group name="micro_woven_carbon_fibers">
        {fiberGeos.map((geo, idx) => (
          <mesh key={idx} geometry={geo} castShadow receiveShadow>
            <meshStandardMaterial
              map={carbonTexture}
              color={isDark ? '#4a5568' : '#3a4354'}
              roughness={0.42}
              metalness={0.38}
            />
          </mesh>
        ))}
      </group>

      {/* Translucent Hydrated EPS Biofilm Hydrogel Matrix */}
      <mesh name="micro_eps_hydrogel" geometry={epsGeometry} renderOrder={4}>
        <meshStandardMaterial
          color={mechanism === 'soluble_mediators' ? '#14b8a6' : '#10b981'}
          transparent
          opacity={isDark ? 0.19 : 0.16}
          roughness={0.24}
          metalness={0.04}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Electrogenic Rod Bacteria (Instanced) */}
      <instancedMesh
        key={`electrogens-${electrogenCount}`}
        ref={electrogenRef}
        name="micro_electrogenic_bacteria"
        args={[undefined, undefined, electrogenCount]}
        frustumCulled={false}
        castShadow
      >
        <capsuleGeometry args={[0.044, 0.14, 8, 12]} />
        <meshStandardMaterial
          color="#2dd4bf"
          emissive="#0d9488"
          emissiveIntensity={0.22}
          roughness={0.32}
          metalness={0.08}
        />
      </instancedMesh>

      {/* Syntrophic Fermenter Guild (Mixed Consortium only) */}
      {mechanism === 'mixed_consortium' && fermenterCells.length > 0 && (
        <instancedMesh
          key={`fermenters-${fermenterCells.length}`}
          ref={fermenterRef}
          name="micro_fermenter_bacteria"
          args={[undefined, undefined, fermenterCells.length]}
          frustumCulled={false}
          castShadow
        >
          <capsuleGeometry args={[0.046, 0.125, 8, 12]} />
          <meshStandardMaterial
            color="#fb923c"
            emissive="#c2410c"
            emissiveIntensity={0.2}
            roughness={0.36}
            metalness={0.06}
          />
        </instancedMesh>
      )}

      {/* Outer-Membrane Cytochrome Docking Complexes (Shewanella) */}
      {mechanism === 'cytochromes_flavins' && (
        <instancedMesh
          key={`cyto-${proximalCount}`}
          ref={cytoRef}
          name="micro_outer_membrane_cytochromes"
          args={[undefined, undefined, proximalCount]}
          frustumCulled={false}
        >
          <icosahedronGeometry args={[0.032, 1]} />
          <meshStandardMaterial
            color="#f97316"
            emissive="#ea580c"
            emissiveIntensity={0.62}
            roughness={0.26}
            metalness={0.18}
          />
        </instancedMesh>
      )}

      {/* Conductive Nanowire / Pili Filaments (Single InstancedMesh — 1 draw call vs 34–44!) */}
      {nanowireSegments.length > 0 && (
        <instancedMesh
          key={`nanowires-${nanowireSegments.length}`}
          ref={nanowireInstRef}
          name="micro_conductive_nanowires"
          args={[undefined, undefined, nanowireSegments.length]}
          frustumCulled={false}
        >
          <cylinderGeometry args={[1, 1, 1, 6]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#0ea5e9"
            emissiveIntensity={0.78}
            roughness={0.22}
            metalness={0.25}
          />
        </instancedMesh>
      )}

      {/* Animated Electron Pulses (e-) Travelling Down Pili into Carbon */}
      {nanowireCurves.length > 0 && (
        <instancedMesh
          key={`nw-pulses-${nanowirePulseCount}`}
          ref={electronPulseRef}
          name="micro_nanowire_electron_pulses"
          args={[undefined, undefined, nanowirePulseCount]}
          frustumCulled={false}
        >
          <sphereGeometry args={[0.022, 10, 10]} />
          <meshStandardMaterial
            color="#e0f2fe"
            emissive="#38bdf8"
            emissiveIntensity={1.5}
            roughness={0.15}
          />
        </instancedMesh>
      )}

      {/* Collected Electron Pulses Gliding Along Carbon Fibers Toward Current Collector */}
      <instancedMesh
        key={`fiber-e-${fiberElectronCount}`}
        ref={fiberElectronRef}
        name="micro_fiber_electron_stream"
        args={[undefined, undefined, fiberElectronCount]}
        frustumCulled={false}
      >
        <sphereGeometry args={[0.02, 8, 8]} />
        <meshStandardMaterial
          color="#bae6fd"
          emissive="#0284c7"
          emissiveIntensity={1.25}
          roughness={0.18}
        />
      </instancedMesh>

      {/* Diffusing Redox Shuttles / Acetate Intermediates */}
      {mechanism !== 'nanowires' && (
        <instancedMesh
          key={`shuttles-${shuttles.length}`}
          ref={shuttleRef}
          name="micro_redox_shuttles"
          args={[undefined, undefined, shuttles.length]}
          frustumCulled={false}
        >
          <octahedronGeometry args={[0.026, 0]} />
          <meshStandardMaterial
            color="#ffffff"
            emissive={mechanism === 'soluble_mediators' ? '#6366f1' : '#d97706'}
            emissiveIntensity={0.85}
            roughness={0.2}
          />
        </instancedMesh>
      )}

      {/* Complex COD Inflow Droplets (Mixed Consortium) */}
      {mechanism === 'mixed_consortium' && (
        <instancedMesh
          key="cod-inflow-14"
          ref={codInflowRef}
          name="micro_cod_inflow"
          args={[undefined, undefined, 14]}
          frustumCulled={false}
        >
          <dodecahedronGeometry args={[0.036, 0]} />
          <meshStandardMaterial
            color="#f59e0b"
            emissive="#b45309"
            emissiveIntensity={0.45}
            roughness={0.32}
          />
        </instancedMesh>
      )}

      {/* Subtle Schematic Callout Tags inside Micro View */}
      {!hideLabels && (
        <>
          <Html position={[0.84, 0.56, -0.25]} center zIndexRange={[8, 0]}>
            <div className={`showcase-micro-pin ${isDark ? 'theme-dark' : 'theme-light'}`}>
              <span className="showcase-micro-dot dot-eet" />
              <span>{mechanismCallout}</span>
            </div>
          </Html>
          <Html position={[-0.24, 0.68, 0.25]} center zIndexRange={[8, 0]}>
            <div className={`showcase-micro-pin ${isDark ? 'theme-dark' : 'theme-light'}`}>
              <span className="showcase-micro-dot dot-eps" />
              <span>
                {isPl ? 'Hydrożel EPS' : 'EPS Hydrogel'} · {snapshot.biofilmThicknessUm.toFixed(0)}{' '}
                µm
              </span>
            </div>
          </Html>
          <Html position={[0.86, -0.08, 0.52]} center zIndexRange={[8, 0]}>
            <div className={`showcase-micro-pin ${isDark ? 'theme-dark' : 'theme-light'}`}>
              <span className="showcase-micro-dot dot-carbon" />
              <span>{isPl ? 'Włókna węglowe → e⁻' : 'Carbon Fibers → e⁻'}</span>
            </div>
          </Html>
        </>
      )}
    </group>
  );
}
