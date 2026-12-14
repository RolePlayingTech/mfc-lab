import type * as THREE from 'three';

const REVOKE_DELAY_MS = 2000;

function triggerDownload(filename: string, data: string | BlobPart, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // Defer Blob URL revocation for Safari/WebKit download compatibility
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}

/**
 * Temporarily detaches all non-hardware visual effects (fluids, schematic particles,
 * O2 clouds/bubbles, ion streams, L2 slices, alignment guides) marked with
 * `userData.excludeFromCadExport === true` during STLExporter/OBJExporter traversal,
 * restoring them cleanly in `finally` so CAD exports strictly contain reactor hardware.
 */
function withHardwareOnlySubtree<T>(root: THREE.Object3D, fn: (cleanRoot: THREE.Object3D) => T): T {
  const detached: Array<{ child: THREE.Object3D; parent: THREE.Object3D; index: number }> = [];
  const toDetach: THREE.Object3D[] = [];

  root.traverse((obj) => {
    if (obj !== root && obj.userData?.excludeFromCadExport === true) {
      toDetach.push(obj);
    }
  });

  // Detach deepest-independent excluded roots (skip descendants whose ancestor is also excluded)
  const excludedSet = new Set(toDetach);
  for (const obj of toDetach) {
    let cur = obj.parent;
    let ancestorExcluded = false;
    while (cur && cur !== root) {
      if (excludedSet.has(cur)) {
        ancestorExcluded = true;
        break;
      }
      cur = cur.parent;
    }
    if (!ancestorExcluded && obj.parent) {
      const parent = obj.parent;
      const index = parent.children.indexOf(obj);
      if (index !== -1) {
        parent.remove(obj);
        detached.push({ child: obj, parent, index });
      }
    }
  }

  try {
    root.updateMatrixWorld(true);
    return fn(root);
  } finally {
    // Re-attach in reverse order at original indices
    for (let i = detached.length - 1; i >= 0; i--) {
      const { child, parent, index } = detached[i];
      parent.add(child);
      // Restore child index order cleanly
      const curIdx = parent.children.indexOf(child);
      if (curIdx !== -1 && index >= 0 && index < parent.children.length) {
        parent.children.splice(curIdx, 1);
        parent.children.splice(index, 0, child);
      }
    }
    root.updateMatrixWorld(true);
  }
}

/**
 * Dynamically loads Three.js STLExporter on demand and exports strictly reactor hardware to binary STL.
 */
export async function exportObjectToSTL(root: THREE.Object3D, filename: string): Promise<void> {
  const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  const exporter = new STLExporter();
  const binary = withHardwareOnlySubtree(root, (cleanRoot) =>
    exporter.parse(cleanRoot, { binary: true })
  );
  const buffer = binary instanceof DataView ? binary.buffer : binary;
  triggerDownload(filename, buffer as BlobPart, 'application/sla');
}

/**
 * Dynamically loads Three.js OBJExporter on demand and exports strictly reactor hardware to Wavefront OBJ.
 */
export async function exportObjectToOBJ(root: THREE.Object3D, filename: string): Promise<void> {
  const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
  const exporter = new OBJExporter();
  const objText = withHardwareOnlySubtree(root, (cleanRoot) => exporter.parse(cleanRoot));
  triggerDownload(filename, objText, 'text/plain;charset=utf-8');
}
