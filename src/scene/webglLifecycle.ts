import { useEffect, type RefObject } from 'react';
import * as THREE from 'three';
import type { GraphicsQuality } from './types.ts';

export {
  detectDeviceCapabilities,
  isSoftwareWebGLRendererString,
  resolveInitialAutoQuality,
  stepDownQuality,
  type DeviceCapabilitySnapshot,
} from './deviceCapabilities.ts';

/**
 * Breathing interval between submitted WebGL frames on software renderers (SwiftShader / llvmpipe)
 * so main-thread UI interactions, compositor commits, and screenshots never starve (~5 FPS).
 * Real hardware GPUs bypass this yield timer completely.
 */
export const SOFTWARE_FRAME_YIELD_MS = 180;

/**
 * Resolves the target inter-draw pacing interval (ms) for demand-driven continuous animation:
 * - Hardware GPU `'high'`: 0 ms (native display refresh)
 * - Hardware GPU `'balanced'`: 24 ms (~30–40 FPS)
 * - Hardware GPU `'eco'`: 33 ms (~30 FPS)
 * - Software WebGL renderer: `SOFTWARE_FRAME_YIELD_MS` (180 ms via yield timer)
 */
export function resolveTargetFrameIntervalMs(
  quality: GraphicsQuality,
  isSoftwareRenderer: boolean
): number {
  if (isSoftwareRenderer) return SOFTWARE_FRAME_YIELD_MS;
  if (quality === 'eco') return 33;
  if (quality === 'balanced') return 24;
  return 0;
}

/**
 * Pure visibility/context gate preventing wasted R3F `invalidate()` calls while the WebGL
 * context is lost, the browser tab is backgrounded (`document.hidden`), or the canvas is off-screen.
 */
export function shouldInvalidateDemandScene(params: {
  readonly contextLost: boolean;
  readonly isTabVisible: boolean;
  readonly isCanvasVisible: boolean;
}): boolean {
  return !params.contextLost && params.isTabVisible && params.isCanvasVisible;
}

export interface DemandFramePumpStats {
  readonly rafCallbacks: number;
  readonly submittedDraws: number;
  readonly active: boolean;
}

export interface DemandFramePumpHandle {
  readonly stop: () => void;
  readonly getStats: () => DemandFramePumpStats;
}

export interface DemandFramePumpOptions {
  readonly targetIntervalMs: number;
  readonly isSoftwareRenderer: boolean;
  readonly softwareYieldMs?: number;
  readonly onDraw: () => void;
  readonly requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  readonly cancelAnimationFrame?: (id: number) => void;
  readonly setTimeout?: (cb: () => void, ms: number) => number;
  readonly clearTimeout?: (id: number) => void;
}

/**
 * Demand-driven animation frame pump used by `DemandFrameScheduler` in `StudioScene.tsx`.
 * - Separates browser RAF cadence from actual submitted WebGL frames (`onDraw` / `invalidate()`).
 * - On software WebGL renderers, pauses RAF scheduling via a `softwareYieldMs` (180 ms) timer
 *   after each submitted frame so RAF callbacks do NOT spin at 60 Hz during software yield windows.
 * - Strictly cancels both pending RAF and pending yield timeout on `stop()` (zero post-unmount draws).
 */
export function createDemandFramePump(options: DemandFramePumpOptions): DemandFramePumpHandle {
  const raf =
    options.requestAnimationFrame ?? ((cb: FrameRequestCallback) => window.requestAnimationFrame(cb));
  const cancelRaf =
    options.cancelAnimationFrame ?? ((id: number) => window.cancelAnimationFrame(id));
  const scheduleTimeout =
    options.setTimeout ?? ((cb: () => void, ms: number) => window.setTimeout(cb, ms));
  const cancelTimer = options.clearTimeout ?? ((id: number) => window.clearTimeout(id));
  const softwareYieldMs = options.softwareYieldMs ?? SOFTWARE_FRAME_YIELD_MS;

  let cancelled = false;
  let rafId = 0;
  let timerId = 0;
  let lastDrawTs: number | null = null;
  let rafCallbacks = 0;
  let submittedDraws = 0;

  const tick: FrameRequestCallback = (now) => {
    rafId = 0;
    if (cancelled) return;
    rafCallbacks += 1;

    const shouldDraw =
      lastDrawTs === null ||
      options.targetIntervalMs <= 0 ||
      now - lastDrawTs >= options.targetIntervalMs;

    if (shouldDraw) {
      lastDrawTs = now;
      submittedDraws += 1;
      options.onDraw();
      if (cancelled) return;
      if (options.isSoftwareRenderer) {
        timerId = scheduleTimeout(() => {
          timerId = 0;
          if (!cancelled) {
            rafId = raf(tick);
          }
        }, softwareYieldMs);
        return;
      }
    }

    rafId = raf(tick);
  };

  rafId = raf(tick);

  return {
    stop() {
      if (cancelled) return;
      cancelled = true;
      if (rafId !== 0) {
        cancelRaf(rafId);
        rafId = 0;
      }
      if (timerId !== 0) {
        cancelTimer(timerId);
        timerId = 0;
      }
    },
    getStats() {
      return {
        rafCallbacks,
        submittedDraws,
        active: !cancelled,
      };
    },
  };
}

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
