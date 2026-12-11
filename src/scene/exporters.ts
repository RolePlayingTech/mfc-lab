import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';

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
 * Exports the active Three.js reactor assembly group to binary STL (for 3D printing / CAD).
 */
export function exportObjectToSTL(root: THREE.Object3D, filename: string): void {
  root.updateMatrixWorld(true);
  const exporter = new STLExporter();
  const binary = exporter.parse(root, { binary: true });
  const buffer = binary instanceof DataView ? binary.buffer : binary;
  triggerDownload(filename, buffer as BlobPart, 'application/sla');
}

/**
 * Exports the active Three.js reactor assembly group to Wavefront OBJ.
 */
export function exportObjectToOBJ(root: THREE.Object3D, filename: string): void {
  root.updateMatrixWorld(true);
  const exporter = new OBJExporter();
  const objText = exporter.parse(root);
  triggerDownload(filename, objText, 'text/plain;charset=utf-8');
}
