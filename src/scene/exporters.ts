import type * as THREE from 'three';

function triggerDownload(filename: string, data: string | BlobPart, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Dynamically loads Three.js STLExporter on demand and exports the active reactor assembly to binary STL.
 */
export async function exportObjectToSTL(root: THREE.Object3D, filename: string): Promise<void> {
  root.updateMatrixWorld(true);
  const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  const exporter = new STLExporter();
  const binary = exporter.parse(root, { binary: true });
  const buffer = binary instanceof DataView ? binary.buffer : binary;
  triggerDownload(filename, buffer as BlobPart, 'application/sla');
}

/**
 * Dynamically loads Three.js OBJExporter on demand and exports the active reactor assembly to Wavefront OBJ.
 */
export async function exportObjectToOBJ(root: THREE.Object3D, filename: string): Promise<void> {
  root.updateMatrixWorld(true);
  const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
  const exporter = new OBJExporter();
  const objText = exporter.parse(root);
  triggerDownload(filename, objText, 'text/plain;charset=utf-8');
}
