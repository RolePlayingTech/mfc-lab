import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { getMicrobe } from '../../data/catalogs/microbes.ts';
import type { Locale } from '../../i18n/types.ts';
import { createSeededRng } from '../../scene/reactors/sharedHardware.tsx';
import type { StudioTheme } from '../../scene/types.ts';
import type { ReactorTopology, SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';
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
      1 +
      0.065 * Math.sin(x * 3.1 + z * 2.4) +
      0.045 * Math.cos(x * 4.7 - z * 3.6);
    const domeHeight = Math.max(0.02, y * 0.48 * thicknessScale * organic);
    const spread = 1 + 0.04 * Math.sin(r * 3.5);
    pos.setXYZ(i, x * spread, domeHeight - 0.14, z * spread);
  }
  geo.computeVertexNormals();
  return geo;
}

function getMacroReactorNames(): readonly string[] {
  return ['air_cathode_mfc_reactor', 'dual_chamber_hcell_reactor'];
}

/**
 * Magnified Macro-to-Micro Schematic EET Mechanism Diorama rendered inside the exact same
 * StudioScene <Canvas> during Chapter 3 (`overrideMicroEet: true`).
 *
 * Strictly qualitative schematic view adapting to `microbe.eetMechanism`:
 * - Direct nanowires / conductive pili (`Geobacter`, etc.)
 * - Outer-membrane cytochromes + diffusing flavin shuttles (`Shewanella`)
 * - Soluble phenazine redox mediators (`Pseudomonas`)
 * - Syntrophic mixed consortium (fermenters -> acetate -> electrogens)
 *
 * Cleanly hides the macro reactor while mounted, restores it on unmount, and disposes
 * all procedural geometries and textures with zero WebGL handle leaks.
 */
export function MicroEetScene3D({
  config,
  snapshot,
  studioTheme,
  locale,
  hideLabels = false,
  reducedMotion = false,
}: MicroEetScene3DProps) {
  const { scene } = useThree();
  const microbe = getMicrobe(config.microbeId);
  const mechanism: EetMechanismVisualKind = classifyEetMechanism(microbe);
  const topology: ReactorTopology = config.topology;
  const isPl = locale === 'pl';
  const isDark = studioTheme === 'dark';

  // Hide macro reactor & its stale floor shadow while micro specimen stage is active; strictly restore on unmount!
  useEffect(() => {
    const hiddenObjects: THREE.Object3D[] = [];
    const macroNames = new Set(getMacroReactorNames());

    scene.traverse((obj) => {
      if (macroNames.has(obj.name) || obj.name.startsWith('contact_shadows_')) {
        if (obj.visible) {
          obj.visible = false;
          hiddenObjects.push(obj);
        }
      }
    });

    return () => {
      for (const obj of hiddenObjects) {
        obj.visible = true;
      }
      // Safety net: ensure macro reactor is always visible even if topology switched while mounted
      scene.traverse((obj) => {
        if (macroNames.has(obj.name) || obj.name.startsWith('contact_shadows_')) {
          obj.visible = true;
        }
      });
    };
  }, [scene, topology]);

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
      const waveY = -0.14 + Math.cos((xBase / 0.48) * Math.PI + (laneIdx % 2 === 0 ? 0 : Math.PI)) * 0.055;
      const fiberY = waveY + 0.095;
      const yLift = 0.03 + rng() * 0.08;
      list.push({
        pos: new THREE.Vector3(xBase, fiberY + yLift, zBase),
        rot: new THREE.Euler((rng() - 0.5) * 0.55, rng() * Math.PI, Math.PI * 0.5 + (rng() - 0.5) * 0.45),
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
      const nearestLane = lanes.reduce((best, l) => (Math.abs(l - z) < Math.abs(best - z) ? l : best), 0);
      const waveY = -0.14 + Math.cos((x / 0.48) * Math.PI) * 0.05;
      const y = 0.14 + (0.14 + rng() * 0.24) * thicknessScale;
      list.push({
        pos: new THREE.Vector3(x, y, z),
        rot: new THREE.Euler((rng() - 0.5) * 0.9, rng() * Math.PI, Math.PI * 0.42 + (rng() - 0.5) * 0.6),
        scale: [0.88 + rng() * 0.24, 0.88 + rng() * 0.26, 0.88 + rng() * 0.24],
        isDistal: true,
        isFermenter: true,
        fiberAnchor: new THREE.Vector3(x * 0.94, waveY + 0.075, nearestLane),
      });
    }

    return list;
  }, [config.seed, thicknessScale]);

  // Conductive nanowire / pili filaments (Geobacter nanowires + shorter inner pili in mixed consortium)
  const { nanowireGeos, nanowireCurves } = useMemo(() => {
    const geos: THREE.TubeGeometry[] = [];
    const curves: THREE.CatmullRomCurve3[] = [];
    const includeDistal = mechanism === 'nanowires';
    const includeProximal = mechanism === 'nanowires' || mechanism === 'mixed_consortium';
    if (!includeDistal && !includeProximal) return { nanowireGeos: geos, nanowireCurves: curves };

    const rng = createSeededRng(config.seed + 5109);
    for (const cell of cells) {
      if (cell.isDistal && !includeDistal) continue;
      if (!cell.isDistal && !includeProximal) continue;
      const mid = cell.pos.clone().lerp(cell.fiberAnchor, 0.52);
      mid.x += (rng() - 0.5) * 0.12;
      mid.z += (rng() - 0.5) * 0.12;
      mid.y += 0.03;
      const curve = new THREE.CatmullRomCurve3([cell.pos.clone(), mid, cell.fiberAnchor.clone()]);
      curves.push(curve);
      geos.push(new THREE.TubeGeometry(curve, 16, cell.isDistal ? 0.011 : 0.009, 6, false));
    }
    return { nanowireGeos: geos, nanowireCurves: curves };
  }, [cells, config.seed, mechanism]);

  useEffect(() => {
    return () => {
      for (const g of nanowireGeos) g.dispose();
    };
  }, [nanowireGeos]);

  // Redox shuttles (flavins for Shewanella, phenazines for Pseudomonas, COD->acetate for Consortium)
  const shuttles = useMemo<ShuttleSpec[]>(() => {
    const rng = createSeededRng(config.seed + 8821);
    const list: ShuttleSpec[] = [];
    const count = mechanism === 'soluble_mediators' ? 42 : mechanism === 'cytochromes_flavins' ? 32 : 28;
    for (let i = 0; i < count; i++) {
      const cell = cells[i % cells.length];
      if (mechanism === 'mixed_consortium') {
        // Fermenter (upper) -> Electrogen (lower) acetate transfer
        const upperCells = cells.filter((c) => c.isDistal);
        const lowerCells = cells.filter((c) => !c.isDistal);
        const src = upperCells[i % upperCells.length];
        const dst = lowerCells[(i * 3) % lowerCells.length];
        list.push({
          start: src.pos.clone(),
          end: dst.pos.clone(),
          arcLift: 0.04 + rng() * 0.06,
          offset: i / count,
          speed: 0.34 + rng() * 0.2,
          wobble: rng() * Math.PI * 2,
        });
      } else {
        list.push({
          start: cell.pos.clone(),
          end: cell.fiberAnchor.clone().add(new THREE.Vector3((rng() - 0.5) * 0.16, 0.02, (rng() - 0.5) * 0.16)),
          arcLift: 0.06 + rng() * 0.12,
          offset: i / count,
          speed: 0.36 + rng() * 0.25,
          wobble: rng() * Math.PI * 2,
        });
      }
    }
    return list;
  }, [cells, config.seed, mechanism]);

  // InstancedMesh refs for zero per-frame React churn
  const electrogenRef = useRef<THREE.InstancedMesh>(null);
  const fermenterRef = useRef<THREE.InstancedMesh>(null);
  const cytoRef = useRef<THREE.InstancedMesh>(null);
  const electronPulseRef = useRef<THREE.InstancedMesh>(null);
  const fiberElectronRef = useRef<THREE.InstancedMesh>(null);
  const shuttleRef = useRef<THREE.InstancedMesh>(null);
  const codInflowRef = useRef<THREE.InstancedMesh>(null);

  const electrogenCells = useMemo(
    () => (mechanism === 'mixed_consortium' ? cells.filter((c) => !c.isFermenter) : cells),
    [cells, mechanism]
  );
  const fermenterCells = useMemo(
    () => (mechanism === 'mixed_consortium' ? cells.filter((c) => c.isFermenter) : []),
    [cells, mechanism]
  );

  // Populate static bacterial & cytochrome instances once per layout/mechanism update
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
      const proximal = cells.filter((c) => !c.isDistal);
      proximal.forEach((cell, i) => {
        dummy.position.copy(cell.pos).lerp(cell.fiberAnchor, 0.56);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        cytoRef.current!.setMatrixAt(i, dummy.matrix);
      });
      cytoRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [cells, electrogenCells, fermenterCells, mechanism]);

  const phaseRef = useRef(0);
  const scratchObjRef = useRef<THREE.Object3D | null>(null);
  const scratchVecRef = useRef<THREE.Vector3 | null>(null);
  const scratchColorRef = useRef<THREE.Color | null>(null);

  // Honest rate scaling: strictly stops when current = 0 (OCV or incompatible substrate) or reducedMotion
  const currentDensity = snapshot.outputs.currentDensityApm2;
  const activeFlowRate =
    currentDensity <= 1e-6 ? 0 : THREE.MathUtils.clamp(0.28 + Math.log10(1 + currentDensity * 4) * 0.55, 0.25, 1.35);

  const nanowirePulseCount = Math.max(1, nanowireCurves.length * 2);
  const fiberElectronCount = fiberCurves.length * 6;

  useFrame((_, delta) => {
    const scratchObj = (scratchObjRef.current ??= new THREE.Object3D());
    const scratchVec = (scratchVecRef.current ??= new THREE.Vector3());
    const scratchColor = (scratchColorRef.current ??= new THREE.Color());

    if (!reducedMotion && activeFlowRate > 0) {
      phaseRef.current = (phaseRef.current + delta * activeFlowRate) % 1000;
    }
    const t = phaseRef.current;

    // 1. Electron pulses along nanowires -> carbon fibers
    if (electronPulseRef.current && nanowireCurves.length > 0) {
      let idx = 0;
      for (let c = 0; c < nanowireCurves.length; c++) {
        const curve = nanowireCurves[c];
        for (let k = 0; k < 2; k++) {
          if (activeFlowRate <= 0) {
            scratchObj.scale.setScalar(0.0001);
          } else {
            const u = (t * 0.55 + c * 0.13 + k * 0.5) % 1;
            curve.getPointAt(u, scratchVec);
            scratchObj.position.copy(scratchVec);
            scratchObj.scale.setScalar(0.85 + 0.35 * Math.sin(u * Math.PI));
          }
          scratchObj.updateMatrix();
          electronPulseRef.current.setMatrixAt(idx++, scratchObj.matrix);
        }
      }
      electronPulseRef.current.instanceMatrix.needsUpdate = true;
    }

    // 2. Collected electron stream gliding along the woven carbon warp fibers toward +X collector
    if (fiberElectronRef.current) {
      let idx = 0;
      for (let f = 0; f < fiberCurves.length; f++) {
        const curve = fiberCurves[f];
        for (let k = 0; k < 6; k++) {
          if (activeFlowRate <= 0) {
            scratchObj.scale.setScalar(0.0001);
          } else {
            const u = (t * 0.42 + f * 0.17 + k / 6) % 1;
            curve.getPointAt(u, scratchVec);
            scratchVec.y += 0.085;
            scratchObj.position.copy(scratchVec);
            scratchObj.scale.setScalar(0.75 + 0.25 * Math.sin(u * Math.PI));
          }
          scratchObj.updateMatrix();
          fiberElectronRef.current.setMatrixAt(idx++, scratchObj.matrix);
        }
      }
      fiberElectronRef.current.instanceMatrix.needsUpdate = true;
    }

    // 3. Diffusing shuttles (Flavins / Phenazines / Syntrophic Acetate)
    if (shuttleRef.current && mechanism !== 'nanowires') {
      shuttles.forEach((s, i) => {
        const raw = (t * s.speed + s.offset) % 1;
        // For soluble mediators & flavins, cycle back-and-forth (redox shuttle loop)
        const isBidirectional = mechanism === 'cytochromes_flavins' || mechanism === 'soluble_mediators';
        const u = isBidirectional ? (raw < 0.5 ? raw * 2 : (1 - raw) * 2) : raw;
        const goingDown = !isBidirectional || raw < 0.5;

        scratchVec.lerpVectors(s.start, s.end, u);
        scratchVec.y += Math.sin(u * Math.PI) * s.arcLift;
        scratchVec.x += Math.sin(t * 2.2 + s.wobble) * 0.025;
        scratchVec.z += Math.cos(t * 1.9 + s.wobble) * 0.025;
        scratchObj.position.copy(scratchVec);
        scratchObj.scale.setScalar(goingDown ? 1.05 : 0.78);
        scratchObj.updateMatrix();
        shuttleRef.current!.setMatrixAt(i, scratchObj.matrix);

        if (mechanism === 'soluble_mediators') {
          scratchColor.set(goingDown ? '#38bdf8' : '#a855f7');
          shuttleRef.current!.setColorAt(i, scratchColor);
        } else if (mechanism === 'cytochromes_flavins') {
          scratchColor.set(goingDown ? '#fde047' : '#f59e0b');
          shuttleRef.current!.setColorAt(i, scratchColor);
        } else {
          scratchColor.set('#facc15');
          shuttleRef.current!.setColorAt(i, scratchColor);
        }
      });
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
        return isPl ? 'Przewodzące pili / e⁻' : 'Conductive Pili / e⁻';
      case 'cytochromes_flavins':
        return isPl ? 'Cytochromy + flawiny' : 'Cytochromes + Flavins';
      case 'soluble_mediators':
        return isPl ? 'Mediary fenazynowe' : 'Phenazine Shuttles';
      case 'mixed_consortium':
        return isPl ? 'Fermentory → octan → e⁻' : 'Fermenters → Acetate → e⁻';
    }
  }, [mechanism, isPl]);

  return (
    <group name="showcase_micro_eet_diorama" position={[0, 0.08, 0]}>
      {/* Machined circular SEM / Confocal microscope specimen stage */}
      <group position={[0, -0.34, 0]}>
        <mesh receiveShadow>
          <cylinderGeometry args={[1.92, 2.02, 0.09, 48]} />
          <meshStandardMaterial
            color={isDark ? '#111827' : '#1e293b'}
            roughness={0.48}
            metalness={0.42}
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
        ref={electrogenRef}
        name="micro_electrogenic_bacteria"
        args={[undefined, undefined, Math.max(1, electrogenCells.length)]}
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
          ref={fermenterRef}
          name="micro_fermenter_bacteria"
          args={[undefined, undefined, fermenterCells.length]}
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
          ref={cytoRef}
          name="micro_outer_membrane_cytochromes"
          args={[undefined, undefined, Math.max(1, cells.filter((c) => !c.isDistal).length)]}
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

      {/* Conductive Nanowire / Pili Filaments (Geobacter + Mixed Consortium inner layer) */}
      {nanowireGeos.length > 0 && (
        <group name="micro_conductive_nanowires">
          {nanowireGeos.map((geo, i) => (
            <mesh key={i} geometry={geo}>
              <meshStandardMaterial
                color="#38bdf8"
                emissive="#0ea5e9"
                emissiveIntensity={0.78}
                roughness={0.22}
                metalness={0.25}
              />
            </mesh>
          ))}
        </group>
      )}

      {/* Animated Electron Pulses (e-) Travelling Down Pili into Carbon */}
      {nanowireCurves.length > 0 && (
        <instancedMesh
          ref={electronPulseRef}
          name="micro_nanowire_electron_pulses"
          args={[undefined, undefined, nanowirePulseCount]}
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
        ref={fiberElectronRef}
        name="micro_fiber_electron_stream"
        args={[undefined, undefined, fiberElectronCount]}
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
          ref={shuttleRef}
          name="micro_redox_shuttles"
          args={[undefined, undefined, shuttles.length]}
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
          ref={codInflowRef}
          name="micro_cod_inflow"
          args={[undefined, undefined, 14]}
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
                {isPl ? 'Hydrożel EPS' : 'EPS Hydrogel'} · {snapshot.biofilmThicknessUm.toFixed(0)} µm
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
