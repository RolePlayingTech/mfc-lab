import { useEffect, type RefObject } from 'react';
import * as THREE from 'three';

export {
  detectDeviceCapabilities,
  isSoftwareWebGLRendererString,
  resolveInitialAutoQuality,
  stepDownQuality,
  type DeviceCapabilitySnapshot,
} from './deviceCapabilities.ts';

/**
 * Synchronously disposes all GPU-owned BufferGeometries, InstancedMeshes, and Materials
 * within a Three.js subtree WITHOUT disposing shared textures owned by ProceduralTexturePool.
 *
 * Eliminates R3F's IdlePriority disposal lag under heavy software rendering so repeated
 * Air-Cathode <-> H-Cell topology switches maintain ~0 net WebGL buffer/VAO/program growth.
 */
export function disposeThreeObjectTree(root: THREE.Object3D | null): void {
  if (!root) return;
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
    const meshLike = obj as Partial<THREE.Mesh>;
    if (meshLike.geometry && typeof meshLike.geometry.dispose === 'function') {
      meshLike.geometry.dispose();
    }
    const mat = meshLike.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m && typeof m.dispose === 'function') {
          m.dispose();
        }
      }
    } else if (mat && typeof mat.dispose === 'function') {
      mat.dispose();
    }
  });
}

/**
 * React StrictMode-safe unmount disposal hook:
 * Runs in a microtask immediately after passive cleanup and disposes ONLY when R3F
 * has genuinely detached the group (`group.parent === null`), preventing false disposal
 * during dev StrictMode double-invocations while freeing GPU handles synchronously
 * within the same event-loop turn on real unmounts.
 */
export function useDisposeGroupOnUnmount(ref: RefObject<THREE.Group | null>): void {
  useEffect(() => {
    const group = ref.current;
    return () => {
      if (!group) return;
      queueMicrotask(() => {
        if (group.parent === null) {
          disposeThreeObjectTree(group);
        }
      });
    };
  }, [ref]);
}
