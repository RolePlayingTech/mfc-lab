import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { L2SpatialProfile, ModelFidelity } from '../../simulation/types.ts';
import type { L2FieldKey } from '../types.ts';
import { extractL2FieldMeta, sampleScientificColormap } from './l2Colormaps.ts';

export {
  type ActiveL2FieldKey,
  buildColormapCssGradient,
  extractL2FieldMeta,
  type L2FieldMeta,
  sampleScientificColormap,
} from './l2Colormaps.ts';

/**
 * Live Computed L2 1D Porous-Anode Cross-Section Field Overlay (fixing V4).
 *
 * Scientific honesty contract:
 * - Strictly renders ONLY when `fidelity === 'L2' && l2Profile !== null && activeField !== 'off'`.
 * - Never fabricates spatial fields in L0 or L1.
 * - Maps exact N-node solver arrays onto a persistent `N×1` `THREE.DataTexture` (`LinearFilter`)
 *   updated in-place and cleanly `.dispose()`d on unmount (0 WebGL leaks).
 * - Preserves exact 1D spatial orientation: `-X` = `x = 0` (collector/backing) -> `+X` = `x = L_a` (anolyte face).
 */
export function L2FieldSlice3D({
  fidelity,
  l2Profile,
  activeField,
  anodeX,
  anodeHalfX,
  anodeSide,
  isBrush,
}: {
  fidelity: ModelFidelity;
  l2Profile: L2SpatialProfile | null;
  activeField: L2FieldKey;
  anodeX: number;
  anodeHalfX: number;
  anodeSide: number;
  isBrush: boolean;
}) {
  const isActive = fidelity === 'L2' && l2Profile !== null && activeField !== 'off';
  const nodeCount = l2Profile ? Math.max(2, l2Profile.meshNodes) : 40;

  const frontMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const topMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const texRef = useRef<{ texture: THREE.DataTexture; buffer: Uint8Array; nodes: number } | null>(null);

  // Allocate one persistent N×1 DataTexture per active L2 slice lifecycle and dispose cleanly on unmount
  useEffect(() => {
    if (!isActive) return;

    const buffer = new Uint8Array(nodeCount * 4);
    const texture = new THREE.DataTexture(buffer, nodeCount, 1, THREE.RGBAFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texRef.current = { texture, buffer, nodes: nodeCount };

    const frontMat = frontMatRef.current;
    const topMat = topMatRef.current;
    if (frontMat) {
      frontMat.map = texture;
      frontMat.needsUpdate = true;
    }
    if (topMat) {
      topMat.map = texture;
      topMat.needsUpdate = true;
    }

    return () => {
      if (frontMat) {
        frontMat.map = null;
        frontMat.needsUpdate = true;
      }
      if (topMat) {
        topMat.map = null;
        topMat.needsUpdate = true;
      }
      texture.dispose();
      texRef.current = null;
    };
  }, [isActive, nodeCount, isBrush]);

  // Populate exact 40-node DataTexture pixels in-place whenever solver profile or field key changes
  useEffect(() => {
    const holder = texRef.current;
    if (!holder || fidelity !== 'L2' || !l2Profile || activeField === 'off') return;
    const meta = extractL2FieldMeta(l2Profile, activeField);
    const span = meta.max - meta.min;
    const n = Math.min(holder.nodes, meta.values.length);

    for (let i = 0; i < holder.nodes; i++) {
      const sampleIdx = Math.min(n - 1, i);
      const val = meta.values[sampleIdx] ?? meta.min;
      const t = span > 1e-12 ? (val - meta.min) / span : 0.5;
      const [r, g, b] = sampleScientificColormap(activeField, t);
      const o = i * 4;
      holder.buffer[o] = r;
      holder.buffer[o + 1] = g;
      holder.buffer[o + 2] = b;
      holder.buffer[o + 3] = 242;
    }
    holder.texture.needsUpdate = true;
  }, [fidelity, isActive, l2Profile, activeField, nodeCount, isBrush]);

  const sliceWidthX = Math.max(0.052, anodeHalfX * 2);
  const sliceHeightY = anodeSide * (isBrush ? 0.88 : 0.985);
  const frontZ = (isBrush ? anodeHalfX : anodeSide * 0.5) + 0.008;
  const topY = anodeSide * 0.5 + 0.008;

  // Crisp perimeter border frame around front cutaway L2 field slice (strictly disposed)
  const borderGeo = useMemo(() => {
    const plane = new THREE.PlaneGeometry(sliceWidthX + 0.006, sliceHeightY + 0.006);
    const edges = new THREE.EdgesGeometry(plane);
    plane.dispose();
    return edges;
  }, [sliceWidthX, sliceHeightY]);

  useEffect(() => {
    return () => {
      borderGeo.dispose();
    };
  }, [borderGeo]);

  if (!isActive) return null;

  return (
    <group position={[anodeX, 0, 0]} name="l2_1d_field_slice_overlay">
      {/* Primary front (+Z) cross-section face: x ∈ [0, L_a] from -X to +X */}
      <mesh position={[0, 0, frontZ]} renderOrder={4}>
        <planeGeometry args={[sliceWidthX, sliceHeightY]} />
        <meshBasicMaterial
          ref={frontMatRef}
          transparent
          opacity={0.94}
          side={THREE.DoubleSide}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-2}
        />
      </mesh>
      <lineSegments position={[0, 0, frontZ + 0.002]} geometry={borderGeo} renderOrder={5}>
        <lineBasicMaterial color="#e2e8f0" transparent opacity={0.85} />
      </lineSegments>

      {/* Top (+Y) cross-section ribbon on porous slabs so 3/4 overview also shows 1D depth profile */}
      {!isBrush && (
        <mesh
          position={[0, topY, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          renderOrder={4}
        >
          <planeGeometry args={[sliceWidthX, anodeSide * 0.985]} />
          <meshBasicMaterial
            ref={topMatRef}
            transparent
            opacity={0.88}
            side={THREE.DoubleSide}
            toneMapped={false}
            polygonOffset
            polygonOffsetFactor={-2}
          />
        </mesh>
      )}
    </group>
  );
}
