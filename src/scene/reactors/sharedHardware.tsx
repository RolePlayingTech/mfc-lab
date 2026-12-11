import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { ReactorPartId, SceneVisualMode } from '../types.ts';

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

  const steelColor = selected ? '#38bdf8' : '#cbd5e1';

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
            <meshStandardMaterial color={steelColor} metalness={0.86} roughness={0.24} />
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
                <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.22} />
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
            color={selected ? '#10b981' : '#166534'}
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
        <meshStandardMaterial color={selected ? '#38bdf8' : '#18181b'} roughness={0.45} metalness={0.15} />
      </mesh>
      <mesh geometry={redWireGeo} castShadow>
        <meshStandardMaterial color={selected ? '#fb7185' : '#b91c1c'} roughness={0.42} metalness={0.15} />
      </mesh>

      {/* Cyan electron flow pulses strictly on external circuit */}
      <instancedMesh ref={pulseMeshRef} args={[undefined, undefined, pulseCount]}>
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
        <meshStandardMaterial color={selected ? '#38bdf8' : '#1f2937'} roughness={0.5} metalness={0.2} />
      </mesh>
      {/* Translucent silicone hose */}
      <mesh geometry={tubeGeo} castShadow>
        <meshStandardMaterial
          color={selected ? '#7dd3fc' : '#cfc5b4'}
          roughness={0.52}
          metalness={0.05}
        />
      </mesh>
      <instancedMesh ref={tracerRef} args={[undefined, undefined, tracerCount]}>
        <sphereGeometry args={[0.028, 10, 10]} />
        <meshStandardMaterial color="#0284c7" emissive="#0369a1" emissiveIntensity={0.6} />
      </instancedMesh>
    </group>
  );
}

/**
 * Top Ag/AgCl reference electrode probe + black rubber sampling septum plug.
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
        <meshStandardMaterial color={selected ? '#38bdf8' : '#b91c1c'} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.42, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.34, 10]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} />
      </mesh>
    </group>
  );
}

/**
 * Deterministic seeded instanced biofilm colony layer mounted onto an electrode surface.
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
}: {
  centerX: number;
  widthY: number;
  widthZ: number;
  coverage: number;
  seed: number;
  visualMode: SceneVisualMode;
  selected: boolean;
  onSelect: () => void;
}) {
  const count = 160;
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const seeds = useMemo(() => {
    const rng = createSeededRng(seed + 1337);
    return Array.from({ length: count }, () => ({
      y: (rng() - 0.5) * widthY * 0.86,
      z: (rng() - 0.5) * widthZ * 0.86,
      xOff: (rng() - 0.2) * 0.065,
      r: 0.022 + rng() * 0.032,
      rotY: rng() * Math.PI,
      rotZ: rng() * Math.PI,
      stretch: 0.8 + rng() * 0.9,
    }));
  }, [seed, widthY, widthZ]);

  const scratch = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const modeBoost = visualMode === 'biofilm' ? 1.28 : 1.0;
    const scaleFactor = (0.35 + coverage * 1.15) * modeBoost;
    seeds.forEach((c, idx) => {
      scratch.position.set(centerX + c.xOff * scaleFactor, c.y, c.z);
      scratch.rotation.set(0, c.rotY, c.rotZ);
      scratch.scale.set(c.r * scaleFactor * 0.9, c.r * scaleFactor * c.stretch, c.r * scaleFactor);
      scratch.updateMatrix();
      mesh.setMatrixAt(idx, scratch.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [centerX, coverage, seeds, scratch, visualMode]);

  const highlight = visualMode === 'biofilm' || selected;

  return (
    <instancedMesh
      ref={meshRef}
      name="electrogenic_biofilm"
      args={[undefined, undefined, count]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <capsuleGeometry args={[0.7, 0.9, 6, 10]} />
      <meshStandardMaterial
        color={highlight ? '#65a30d' : '#4d7c0f'}
        emissive={highlight ? '#365314' : '#1a2e05'}
        emissiveIntensity={highlight ? 0.55 : 0.18}
        roughness={0.62}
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
    <instancedMesh ref={ref} name="ionic_transport_markers" args={[undefined, undefined, count]}>
      <sphereGeometry args={[0.036, 10, 10]} />
      <meshStandardMaterial color="#ef4444" emissive="#dc2626" emissiveIntensity={0.45} roughness={0.3} />
    </instancedMesh>
  );
}

/**
 * Helper to style selection outline tint without ugly neon artifacts.
 */
export function selectTint(selectedPart: ReactorPartId | null, part: ReactorPartId, baseColor: string): string {
  return selectedPart === part ? '#0ea5e9' : baseColor;
}
