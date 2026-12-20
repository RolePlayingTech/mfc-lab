import * as THREE from 'three';
import { SCENE_COPY } from './sceneCopy.ts';

const REVOKE_DELAY_MS = 2000;
const BINARY_STL_HEADER_BYTES = 80;
const MIN_VALID_DETERMINANT = 1e-14;

/** Nominal scene-units-per-meter scales matching sharedHardware.tsx layouts. */
export const AIR_CATHODE_SCENE_UNITS_PER_METER = 20;
export const DUAL_CHAMBER_SCENE_UNITS_PER_METER = 18;

export type ExportLengthUnit = 'mm' | 'm';

export interface HardwareExportOptions {
  /** Output physical coordinate units (defaults to 'mm' for universal STL/OBJ viewer compatibility). */
  readonly units?: ExportLengthUnit;
  /** Scene units per meter used to convert scene coordinates into physical units (auto-inferred when omitted). */
  readonly sceneUnitsPerMeter?: number;
  /** Binary STL when true (default), ASCII STL when false. */
  readonly binary?: boolean;
  /** Optional filename hint used only for topology/scale inference when scene nodes are unnamed. */
  readonly filenameHint?: string;
}

export interface HardwareExportStats {
  readonly meshCount: number;
  readonly instancedMeshCount: number;
  readonly expandedInstanceCount: number;
  readonly totalExportedObjects: number;
  readonly triangleCount: number;
  readonly skippedExcludedCount: number;
  readonly skippedInvisibleCount: number;
  readonly skippedDegenerateInstances: number;
  readonly units: ExportLengthUnit;
  readonly sceneUnitsPerMeter: number;
  readonly unitScaleFactor: number;
  readonly topologyName: string;
}

export interface ExtractedHardwareAssembly {
  readonly group: THREE.Group;
  readonly stats: HardwareExportStats;
  /** Disposes all cloned/baked geometries and temporary export material created during extraction. */
  readonly dispose: () => void;
}

export interface SerializedStlResult {
  readonly data: ArrayBuffer | string;
  readonly stats: HardwareExportStats;
  readonly header: string;
}

export interface SerializedObjResult {
  readonly data: string;
  readonly stats: HardwareExportStats;
  readonly header: string;
}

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

function isLightObject(node: THREE.Object3D): boolean {
  return 'isLight' in node && (node as { isLight?: unknown }).isLight === true;
}

function isCameraObject(node: THREE.Object3D): boolean {
  return 'isCamera' in node && (node as { isCamera?: unknown }).isCamera === true;
}

function isNonHardwareRenderable(node: THREE.Object3D): boolean {
  const candidate = node as {
    isLine?: unknown;
    isLineSegments?: unknown;
    isLineLoop?: unknown;
    isPoints?: unknown;
    isSprite?: unknown;
  };
  return (
    candidate.isLine === true ||
    candidate.isLineSegments === true ||
    candidate.isLineLoop === true ||
    candidate.isPoints === true ||
    candidate.isSprite === true
  );
}

function isInstancedMeshObject(node: THREE.Object3D): node is THREE.InstancedMesh {
  return 'isInstancedMesh' in node && (node as { isInstancedMesh?: unknown }).isInstancedMesh === true;
}

function isMeshObject(node: THREE.Object3D): node is THREE.Mesh {
  return 'isMesh' in node && (node as { isMesh?: unknown }).isMesh === true;
}

function hasAllFiniteElements(matrix: THREE.Matrix4): boolean {
  const e = matrix.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  return true;
}

/**
 * Pure local transform matrix calculation without mutating `node.matrix` or `node.matrixWorld`.
 */
function computeLocalMatrixNonMutating(node: THREE.Object3D, out: THREE.Matrix4): THREE.Matrix4 {
  if (node.matrixAutoUpdate) {
    return out.compose(node.position, node.quaternion, node.scale);
  }
  return out.copy(node.matrix);
}

/**
 * Computes the composed world transform of `root.parent` chain without mutating any live Object3D.
 */
function computeParentChainWorldMatrix(root: THREE.Object3D): THREE.Matrix4 {
  const ancestors: THREE.Object3D[] = [];
  let cur = root.parent;
  while (cur) {
    ancestors.push(cur);
    cur = cur.parent;
  }
  const world = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  for (let i = ancestors.length - 1; i >= 0; i--) {
    computeLocalMatrixNonMutating(ancestors[i], local);
    world.multiply(local);
  }
  return world;
}

function sanitizeObjName(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_.-]+/g, '_');
  return cleaned.length > 0 ? cleaned : 'hardware_mesh';
}

function resolveNodeExportName(node: THREE.Object3D, root: THREE.Object3D, fallbackIndex: number): string {
  if (node.name && node.name.trim().length > 0) {
    return sanitizeObjName(node.name);
  }
  let cur = node.parent;
  while (cur) {
    if (cur.name && cur.name.trim().length > 0) {
      return sanitizeObjName(`${cur.name}_part_${fallbackIndex}`);
    }
    if (cur === root) break;
    cur = cur.parent;
  }
  return `hardware_mesh_${fallbackIndex}`;
}

/**
 * Infers nominal scene-units-per-meter scale and topology identifier from options,
 * scene graph metadata/names, or filename hint without mutating the scene.
 */
function resolveExportScaleMetadata(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): { sceneUnitsPerMeter: number; topologyName: string } {
  let detectedScale: number | null = null;
  let detectedTopology = root.name?.trim() || '';

  const inspect = (node: THREE.Object3D): void => {
    if (!node.visible || node.userData?.excludeFromCadExport === true) return;
    const udScale = node.userData?.reactorScaleUnitsPerM;
    if (detectedScale === null && typeof udScale === 'number' && Number.isFinite(udScale) && udScale > 0) {
      detectedScale = udScale;
    }
    const lowerName = (node.name ?? '').toLowerCase();
    if (lowerName.includes('dual_chamber') || lowerName.includes('hcell')) {
      if (!detectedTopology) detectedTopology = node.name;
      if (detectedScale === null) detectedScale = DUAL_CHAMBER_SCENE_UNITS_PER_METER;
    } else if (lowerName.includes('air_cathode')) {
      if (!detectedTopology) detectedTopology = node.name;
      if (detectedScale === null) detectedScale = AIR_CATHODE_SCENE_UNITS_PER_METER;
    }
    for (const child of node.children) {
      inspect(child);
    }
  };
  inspect(root);

  const hint = (options?.filenameHint ?? '').toLowerCase();
  if (detectedScale === null) {
    if (hint.includes('dual-chamber') || hint.includes('dual_chamber') || hint.includes('hcell')) {
      detectedScale = DUAL_CHAMBER_SCENE_UNITS_PER_METER;
      if (!detectedTopology) detectedTopology = 'dual_chamber_hcell_reactor';
    } else if (hint.includes('air-cathode') || hint.includes('air_cathode')) {
      detectedScale = AIR_CATHODE_SCENE_UNITS_PER_METER;
      if (!detectedTopology) detectedTopology = 'air_cathode_mfc_reactor';
    }
  }

  const explicitScale = options?.sceneUnitsPerMeter;
  const sceneUnitsPerMeter =
    typeof explicitScale === 'number' && Number.isFinite(explicitScale) && explicitScale > 0
      ? explicitScale
      : (detectedScale ?? AIR_CATHODE_SCENE_UNITS_PER_METER);

  const topologyName = sanitizeObjName(detectedTopology || 'reactor_hardware');
  return { sceneUnitsPerMeter, topologyName };
}

/**
 * Clones a source BufferGeometry into a fresh world-space BufferGeometry with `worldMatrix` baked
 * directly into vertex positions and normals. Automatically reverses triangle winding whenever
 * `worldMatrix.determinant() < 0` so outward face normals remain valid for mirrored transforms.
 * Never mutates `source`.
 */
function bakeGeometryWithWorldMatrix(
  source: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4
): { geometry: THREE.BufferGeometry; triangleCount: number } | null {
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return null;

  const vertexCount = posAttr.count;
  const positions = new Float32Array(vertexCount * 3);
  const v = new THREE.Vector3();

  for (let i = 0; i < vertexCount; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
      return null;
    }
    const o = i * 3;
    positions[o] = v.x;
    positions[o + 1] = v.y;
    positions[o + 2] = v.z;
  }

  const uvAttr = source.getAttribute('uv');
  let uvs: Float32Array | null = null;
  if (uvAttr && uvAttr.count === vertexCount) {
    uvs = new Float32Array(vertexCount * 2);
    for (let i = 0; i < vertexCount; i++) {
      const o = i * 2;
      uvs[o] = uvAttr.getX(i);
      uvs[o + 1] = uvAttr.getY(i);
    }
  }

  const normAttr = source.getAttribute('normal');
  let normals: Float32Array | null = null;
  if (normAttr && normAttr.count === vertexCount) {
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(worldMatrix);
    normals = new Float32Array(vertexCount * 3);
    const n = new THREE.Vector3();
    for (let i = 0; i < vertexCount; i++) {
      n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix);
      const lenSq = n.lengthSq();
      if (lenSq > 1e-24 && Number.isFinite(lenSq)) {
        n.multiplyScalar(1 / Math.sqrt(lenSq));
      } else {
        n.set(0, 0, 0);
      }
      const o = i * 3;
      normals[o] = n.x;
      normals[o + 1] = n.y;
      normals[o + 2] = n.z;
    }
  }

  const flipWinding = worldMatrix.determinant() < 0;
  const srcIndex = source.getIndex();
  const baked = new THREE.BufferGeometry();
  let triangleCount: number;

  if (srcIndex !== null) {
    triangleCount = Math.floor(srcIndex.count / 3);
    if (triangleCount === 0) return null;
    const indexCount = triangleCount * 3;
    const indices =
      vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

    for (let t = 0; t < triangleCount; t++) {
      const base = t * 3;
      const a = srcIndex.getX(base);
      const b = srcIndex.getX(base + 1);
      const c = srcIndex.getX(base + 2);
      if (flipWinding) {
        indices[base] = a;
        indices[base + 1] = c;
        indices[base + 2] = b;
      } else {
        indices[base] = a;
        indices[base + 1] = b;
        indices[base + 2] = c;
      }
    }
    baked.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    if (normals) baked.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) baked.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    baked.setIndex(new THREE.BufferAttribute(indices, 1));
  } else {
    triangleCount = Math.floor(vertexCount / 3);
    if (triangleCount === 0) return null;
    const usableVertices = triangleCount * 3;
    const trimmedPositions =
      usableVertices === vertexCount ? positions : positions.subarray(0, usableVertices * 3);
    const trimmedNormals =
      normals && usableVertices !== vertexCount
        ? normals.subarray(0, usableVertices * 3)
        : normals;
    const trimmedUvs =
      uvs && usableVertices !== vertexCount ? uvs.subarray(0, usableVertices * 2) : uvs;

    if (flipWinding) {
      for (let t = 0; t < triangleCount; t++) {
        const i1 = (t * 3 + 1) * 3;
        const i2 = (t * 3 + 2) * 3;
        for (let k = 0; k < 3; k++) {
          const tmpP = trimmedPositions[i1 + k];
          trimmedPositions[i1 + k] = trimmedPositions[i2 + k];
          trimmedPositions[i2 + k] = tmpP;
          if (trimmedNormals) {
            const tmpN = trimmedNormals[i1 + k];
            trimmedNormals[i1 + k] = trimmedNormals[i2 + k];
            trimmedNormals[i2 + k] = tmpN;
          }
        }
        if (trimmedUvs) {
          const u1 = (t * 3 + 1) * 2;
          const u2 = (t * 3 + 2) * 2;
          for (let k = 0; k < 2; k++) {
            const tmpU = trimmedUvs[u1 + k];
            trimmedUvs[u1 + k] = trimmedUvs[u2 + k];
            trimmedUvs[u2 + k] = tmpU;
          }
        }
      }
    }

    baked.setAttribute('position', new THREE.BufferAttribute(trimmedPositions, 3));
    if (trimmedNormals) baked.setAttribute('normal', new THREE.BufferAttribute(trimmedNormals, 3));
    if (trimmedUvs) baked.setAttribute('uv', new THREE.BufferAttribute(trimmedUvs, 2));
  }

  if (!normals) {
    baked.computeVertexNormals();
  }

  return { geometry: baked, triangleCount };
}

/**
 * Extracts a strictly non-mutating, hardware-only Three.js Group ready for STL/OBJ serialization:
 * - Skips invisible subtrees (`visible === false`), any subtree marked with
 *   `userData.excludeFromCadExport === true`, lights, cameras, lines, points, and sprites.
 * - Expands every `THREE.InstancedMesh` across all `count` instances using composed
 *   `worldMatrix * instanceMatrix`, baking coordinates in explicit physical units (`mm` or `m`)
 *   and fixing triangle winding for negative-determinant transforms.
 * - Never mutates positions, matrices, visibility, parent/child arrays, geometries, or materials
 *   on the live scene graph. Call `dispose()` when serialization finishes.
 */
export function extractHardwareExportAssembly(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): ExtractedHardwareAssembly {
  const units: ExportLengthUnit = options?.units ?? 'mm';
  const { sceneUnitsPerMeter, topologyName } = resolveExportScaleMetadata(root, options);
  const unitScaleFactor = units === 'mm' ? 1000 / sceneUnitsPerMeter : 1 / sceneUnitsPerMeter;
  const unitScaleMatrix = new THREE.Matrix4().makeScale(
    unitScaleFactor,
    unitScaleFactor,
    unitScaleFactor
  );

  const exportGroup = new THREE.Group();
  exportGroup.name = `${topologyName}_hardware_export`;
  exportGroup.matrixAutoUpdate = false;

  const exportMaterial = new THREE.MeshBasicMaterial();
  exportMaterial.name = '';
  const geometriesToDispose: THREE.BufferGeometry[] = [];

  let meshCount = 0;
  let instancedMeshCount = 0;
  let expandedInstanceCount = 0;
  let triangleCount = 0;
  let skippedExcludedCount = 0;
  let skippedInvisibleCount = 0;
  let skippedDegenerateInstances = 0;
  let fallbackCounter = 0;

  const instMatrixScratch = new THREE.Matrix4();
  const composedWorldScratch = new THREE.Matrix4();
  const finalExportScratch = new THREE.Matrix4();

  const walk = (node: THREE.Object3D, parentWorldMatrix: THREE.Matrix4): void => {
    if (node.visible === false) {
      skippedInvisibleCount++;
      return;
    }
    if (node.userData?.excludeFromCadExport === true) {
      skippedExcludedCount++;
      return;
    }
    if (isLightObject(node) || isCameraObject(node)) {
      return;
    }

    const localMatrix = computeLocalMatrixNonMutating(node, new THREE.Matrix4());
    const nodeWorldMatrix = new THREE.Matrix4().multiplyMatrices(parentWorldMatrix, localMatrix);

    if (!isNonHardwareRenderable(node)) {
      if (isInstancedMeshObject(node)) {
        const geometry = node.geometry;
        const maxCount = Math.max(0, Math.min(node.count, node.instanceMatrix.count));
        const baseName = resolveNodeExportName(node, root, fallbackCounter++);
        let emitted = 0;

        if (geometry) {
          for (let i = 0; i < maxCount; i++) {
            node.getMatrixAt(i, instMatrixScratch);
            composedWorldScratch.multiplyMatrices(nodeWorldMatrix, instMatrixScratch);
            if (
              !hasAllFiniteElements(composedWorldScratch) ||
              Math.abs(composedWorldScratch.determinant()) <= MIN_VALID_DETERMINANT
            ) {
              skippedDegenerateInstances++;
              continue;
            }
            finalExportScratch.multiplyMatrices(unitScaleMatrix, composedWorldScratch);
            const baked = bakeGeometryWithWorldMatrix(geometry, finalExportScratch);
            if (!baked) {
              skippedDegenerateInstances++;
              continue;
            }
            const instanceMesh = new THREE.Mesh(baked.geometry, exportMaterial);
            instanceMesh.name = sanitizeObjName(`${baseName}_instance_${i}`);
            instanceMesh.matrixAutoUpdate = false;
            exportGroup.add(instanceMesh);
            geometriesToDispose.push(baked.geometry);
            triangleCount += baked.triangleCount;
            expandedInstanceCount++;
            emitted++;
          }
        }
        if (emitted > 0) {
          instancedMeshCount++;
        }
      } else if (isMeshObject(node)) {
        const geometry = node.geometry;
        if (
          geometry &&
          hasAllFiniteElements(nodeWorldMatrix) &&
          Math.abs(nodeWorldMatrix.determinant()) > MIN_VALID_DETERMINANT
        ) {
          finalExportScratch.multiplyMatrices(unitScaleMatrix, nodeWorldMatrix);
          const baked = bakeGeometryWithWorldMatrix(geometry, finalExportScratch);
          if (baked) {
            const bakedMesh = new THREE.Mesh(baked.geometry, exportMaterial);
            bakedMesh.name = resolveNodeExportName(node, root, fallbackCounter++);
            bakedMesh.matrixAutoUpdate = false;
            exportGroup.add(bakedMesh);
            geometriesToDispose.push(baked.geometry);
            triangleCount += baked.triangleCount;
            meshCount++;
          }
        }
      }
    }

    for (const child of node.children) {
      walk(child, nodeWorldMatrix);
    }
  };

  const ancestorWorld = computeParentChainWorldMatrix(root);
  walk(root, ancestorWorld);

  const stats: HardwareExportStats = {
    meshCount,
    instancedMeshCount,
    expandedInstanceCount,
    totalExportedObjects: meshCount + expandedInstanceCount,
    triangleCount,
    skippedExcludedCount,
    skippedInvisibleCount,
    skippedDegenerateInstances,
    units,
    sceneUnitsPerMeter,
    unitScaleFactor,
    topologyName,
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const geo of geometriesToDispose) {
      geo.dispose();
    }
    geometriesToDispose.length = 0;
    exportMaterial.dispose();
    exportGroup.clear();
  };

  return { group: exportGroup, stats, dispose };
}

/**
 * Formats an honest Wavefront OBJ comment header declaring explicit units and schematic fidelity.
 */
export function buildObjMetadataHeader(stats: HardwareExportStats): string {
  const unitConversion =
    stats.units === 'mm'
      ? `1 scene unit = ${stats.unitScaleFactor.toFixed(3)} mm`
      : `1 scene unit = ${stats.unitScaleFactor.toFixed(6)} m`;
  return [
    `# MFC Lab — ${SCENE_COPY.en.exportSchematicDisclaimer}`,
    `# Units: ${stats.units} (${unitConversion}; nominal reactor scale = ${stats.sceneUnitsPerMeter} scene units/m)`,
    '# Scope: Hardware-only geometry (biofilm, fluids, flow particles, L2 slices, and hidden nodes excluded)',
    '# Fidelity note: Simplified/clamped schematic geometry for interactive visualization, not manufacturing tolerances',
    `# Topology: ${stats.topologyName}`,
    `# Summary: ${stats.meshCount} meshes, ${stats.instancedMeshCount} instanced groups (${stats.expandedInstanceCount} expanded instances), ${stats.triangleCount} triangles`,
  ].join('\n');
}

/**
 * Formats an ASCII 80-byte binary STL header (guaranteed NOT to begin with "solid").
 */
export function buildBinaryStlHeaderText(stats: HardwareExportStats): string {
  const raw = `MFC Lab schematic hardware (not fab CAD); units=${stats.units}; scale=${stats.sceneUnitsPerMeter}u/m`;
  const ascii = raw.replace(/[^\x20-\x7e]/g, ' ');
  return ascii.slice(0, BINARY_STL_HEADER_BYTES);
}

/**
 * Formats a single-token ASCII STL solid identifier declaring schematic fidelity and units.
 */
export function buildAsciiStlSolidName(stats: HardwareExportStats): string {
  return `mfc_lab_visual_schematic_hardware_not_fab_cad_units_${stats.units}`;
}

function writeBinaryStlHeader(view: DataView, headerText: string): void {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, Math.min(BINARY_STL_HEADER_BYTES, view.byteLength));
  bytes.fill(0);
  const safeText = headerText.toLowerCase().startsWith('solid')
    ? `MFC_${headerText}`
    : headerText;
  const len = Math.min(bytes.length, safeText.length);
  for (let i = 0; i < len; i++) {
    const code = safeText.charCodeAt(i);
    bytes[i] = code >= 0x20 && code <= 0x7e ? code : 0x20;
  }
}

/**
 * Serializes strictly reactor hardware into binary (default) or ASCII STL without mutating the live scene.
 */
export async function serializeHardwareToSTL(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): Promise<SerializedStlResult> {
  const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
  const assembly = extractHardwareExportAssembly(root, options);
  const binary = options?.binary !== false;

  try {
    const exporter = new STLExporter();
    if (binary) {
      const view = exporter.parse(assembly.group, { binary: true });
      const header = buildBinaryStlHeaderText(assembly.stats);
      writeBinaryStlHeader(view, header);
      let buffer: ArrayBuffer;
      if (
        view.buffer instanceof ArrayBuffer &&
        view.byteOffset === 0 &&
        view.byteLength === view.buffer.byteLength
      ) {
        buffer = view.buffer;
      } else {
        const copy = new Uint8Array(view.byteLength);
        copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        buffer = copy.buffer;
      }
      return { data: buffer, stats: assembly.stats, header };
    }

    const solidName = buildAsciiStlSolidName(assembly.stats);
    const rawAscii = exporter.parse(assembly.group, { binary: false });
    const ascii = rawAscii
      .replace(/^solid exported\b/, `solid ${solidName}`)
      .replace(/endsolid exported\s*$/, `endsolid ${solidName}\n`);
    return { data: ascii, stats: assembly.stats, header: solidName };
  } finally {
    assembly.dispose();
  }
}

/**
 * Serializes strictly reactor hardware into Wavefront OBJ with explicit units & schematic header
 * without mutating the live scene.
 */
export async function serializeHardwareToOBJ(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): Promise<SerializedObjResult> {
  const { OBJExporter } = await import('three/examples/jsm/exporters/OBJExporter.js');
  const assembly = extractHardwareExportAssembly(root, options);

  try {
    const exporter = new OBJExporter();
    const header = buildObjMetadataHeader(assembly.stats);
    const body = exporter.parse(assembly.group);
    const data = body.length > 0 ? `${header}\n${body}` : `${header}\n`;
    return { data, stats: assembly.stats, header };
  } finally {
    assembly.dispose();
  }
}

/**
 * Dynamically loads Three.js STLExporter on demand and downloads strictly reactor hardware as STL.
 */
export async function exportObjectToSTL(
  root: THREE.Object3D,
  filename: string,
  options?: HardwareExportOptions
): Promise<HardwareExportStats> {
  const result = await serializeHardwareToSTL(root, {
    ...options,
    filenameHint: options?.filenameHint ?? filename,
  });
  const mime = options?.binary === false ? 'text/plain;charset=utf-8' : 'application/sla';
  triggerDownload(filename, result.data, mime);
  return result.stats;
}

/**
 * Dynamically loads Three.js OBJExporter on demand and downloads strictly reactor hardware as OBJ.
 */
export async function exportObjectToOBJ(
  root: THREE.Object3D,
  filename: string,
  options?: HardwareExportOptions
): Promise<HardwareExportStats> {
  const result = await serializeHardwareToOBJ(root, {
    ...options,
    filenameHint: options?.filenameHint ?? filename,
  });
  triggerDownload(filename, result.data, 'text/plain;charset=utf-8');
  return result.stats;
}
