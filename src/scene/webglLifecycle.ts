import { useEffect, type RefObject } from 'react';
import * as THREE from 'three';
import type { GraphicsQuality } from './types.ts';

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

/**
 * Identifies software-emulated WebGL renderer strings (`SwiftShader`, `llvmpipe`, `softpipe`,
 * `swrast`, software `Mesa`, `Microsoft Basic Render`) while preserving real hardware Mesa
 * Intel / AMD / NVIDIA / Apple / mobile GPUs.
 */
export function isSoftwareWebGLRendererString(raw: string): boolean {
  const s = raw.toLowerCase();
  if (
    s.includes('swiftshader') ||
    s.includes('llvmpipe') ||
    s.includes('softpipe') ||
    s.includes('swrast') ||
    s.includes('software') ||
    s.includes('microsoft basic render') ||
    s.includes('subzero')
  ) {
    return true;
  }
  if (
    s.includes('mesa') &&
    !s.includes('intel') &&
    !s.includes('amd') &&
    !s.includes('radeon') &&
    !s.includes('nvidia') &&
    !s.includes('apple') &&
    !s.includes('adreno') &&
    !s.includes('mali') &&
    !s.includes('powervr')
  ) {
    return true;
  }
  return false;
}

export interface DeviceCapabilitySnapshot {
  readonly isCoarsePointer: boolean;
  readonly isNarrowViewport: boolean;
  readonly deviceMemoryGb: number | null;
  readonly hardwareConcurrency: number | null;
}

export function detectDeviceCapabilities(): DeviceCapabilitySnapshot {
  if (typeof window === 'undefined') {
    return {
      isCoarsePointer: false,
      isNarrowViewport: false,
      deviceMemoryGb: null,
      hardwareConcurrency: null,
    };
  }
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isNarrowViewport = window.innerWidth <= 899;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGb =
    typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const hardwareConcurrency =
    typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;
  return {
    isCoarsePointer,
    isNarrowViewport,
    deviceMemoryGb,
    hardwareConcurrency,
  };
}

/**
 * Selects the smart initial `'auto'` quality tier from device memory, CPU threads,
 * and pointer/viewport class before WebGL renderer inspection.
 */
export function resolveInitialAutoQuality(caps: DeviceCapabilitySnapshot): GraphicsQuality {
  if (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 2) {
    return 'eco';
  }
  if (caps.isCoarsePointer || caps.isNarrowViewport) {
    if (
      (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 4) ||
      (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 4)
    ) {
      return 'eco';
    }
    return 'balanced';
  }
  if (
    (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 4) ||
    (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 2)
  ) {
    return 'balanced';
  }
  return 'high';
}

export function stepDownQuality(q: GraphicsQuality): GraphicsQuality {
  if (q === 'high') return 'balanced';
  return 'eco';
}
