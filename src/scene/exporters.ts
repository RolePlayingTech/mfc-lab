import * as THREE from 'three';
import type { ReactorTopology } from '../simulation/types.ts';
import { SCENE_COPY } from './sceneCopy.ts';

const REVOKE_DELAY_MS = 2000;
const BINARY_STL_HEADER_BYTES = 80;
const MIN_VALID_DETERMINANT = 1e-14;

/** Nominal scene-units-per-meter scales matching sharedHardware.tsx layouts. */
export const AIR_CATHODE_SCENE_UNITS_PER_METER = 20;
export const DUAL_CHAMBER_SCENE_UNITS_PER_METER = 18;

export type ExportLengthUnit = 'mm' | 'm';
export type HardwareExportFormat = 'stl' | 'obj';
export type StlExporterModule = typeof import('three/examples/jsm/exporters/STLExporter.js');
export type ObjExporterModule = typeof import('three/examples/jsm/exporters/OBJExporter.js');

export interface HardwareExportOptions {
  /** Output physical coordinate units (defaults to 'mm' for universal STL/OBJ viewer compatibility). */
  readonly units?: ExportLengthUnit;
  /** Scene units per meter used to convert scene coordinates into physical units (auto-inferred when omitted). */
  readonly sceneUnitsPerMeter?: number;
  /** Binary STL when true (default), ASCII STL when false. */
  readonly binary?: boolean;
  /** Optional filename hint used only for topology/scale inference when scene nodes are unnamed. */
  readonly filenameHint?: string;
  /** Optional lazy exporter loader override (defaults to dynamic Three.js STLExporter import). */
  readonly loadStlExporter?: () => Promise<StlExporterModule>;
  /** Optional lazy exporter loader override (defaults to dynamic Three.js OBJExporter import). */
  readonly loadObjExporter?: () => Promise<ObjExporterModule>;
  /** Optional download sink override (defaults to browser Blob URL download). */
  readonly downloadHandler?: (filename: string, data: string | BlobPart, mime: string) => void;
  /** Optional cancellation check evaluated right before triggering download. */
  readonly isCancelled?: () => boolean;
}

export interface FrozenHardwareExportSnapshot {
  readonly format: HardwareExportFormat;
  readonly filename: string;
  readonly topology: ReactorTopology;
  readonly units: ExportLengthUnit;
  readonly assembly: ExtractedHardwareAssembly;
  /** Disposes all temporary cloned geometries, export material, and group children (idempotent). */
  readonly dispose: () => void;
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
  readonly isClamped: boolean;
  readonly clampedDimensions: readonly string[];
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
): { sceneUnitsPerMeter: number; topologyName: string; clampedDimensions: readonly string[] } {
  let detectedScale: number | null = null;
  let detectedReactorTopology = '';
  let detectedClampedDimensions: string[] = [];
  const fallbackRootName = root.name?.trim() || '';

  const inspect = (node: THREE.Object3D): void => {
    if (!node.visible || node.userData?.excludeFromCadExport === true) return;
    const udScale = node.userData?.reactorScaleUnitsPerM;
    if (detectedScale === null && typeof udScale === 'number' && Number.isFinite(udScale) && udScale > 0) {
      detectedScale = udScale;
    }
    const udClamped = node.userData?.clampedDimensions;
    if (
      detectedClampedDimensions.length === 0 &&
      Array.isArray(udClamped) &&
      udClamped.length > 0
    ) {
      detectedClampedDimensions = udClamped.filter((v): v is string => typeof v === 'string' && v.length > 0);
    }
    const lowerName = (node.name ?? '').toLowerCase();
    if (lowerName.includes('dual_chamber') || lowerName.includes('hcell')) {
      if (!detectedReactorTopology) detectedReactorTopology = node.name;
      if (detectedScale === null) detectedScale = DUAL_CHAMBER_SCENE_UNITS_PER_METER;
    } else if (lowerName.includes('air_cathode')) {
      if (!detectedReactorTopology) detectedReactorTopology = node.name;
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
      if (!detectedReactorTopology) detectedReactorTopology = 'dual_chamber_hcell_reactor';
    } else if (hint.includes('air-cathode') || hint.includes('air_cathode')) {
      detectedScale = AIR_CATHODE_SCENE_UNITS_PER_METER;
      if (!detectedReactorTopology) detectedReactorTopology = 'air_cathode_mfc_reactor';
    }
  }

  const explicitScale = options?.sceneUnitsPerMeter;
  const sceneUnitsPerMeter =
    typeof explicitScale === 'number' && Number.isFinite(explicitScale) && explicitScale > 0
      ? explicitScale
      : (detectedScale ?? AIR_CATHODE_SCENE_UNITS_PER_METER);

  const topologyName = sanitizeObjName(
    detectedReactorTopology || fallbackRootName || 'reactor_hardware'
  );
  return { sceneUnitsPerMeter, topologyName, clampedDimensions: detectedClampedDimensions };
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
  const { sceneUnitsPerMeter, topologyName, clampedDimensions } = resolveExportScaleMetadata(
    root,
    options
  );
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
    isClamped: clampedDimensions.length > 0,
    clampedDimensions,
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
  const lines = [
    `# MFC Lab — ${SCENE_COPY.en.exportSchematicDisclaimer}`,
    `# Units: ${stats.units} (${unitConversion}; nominal reactor scale = ${stats.sceneUnitsPerMeter} scene units/m)`,
    '# Scope: Hardware-only geometry (biofilm, fluids, flow particles, L2 slices, and hidden nodes excluded)',
    '# Fidelity note: Simplified/clamped schematic geometry for interactive visualization, not manufacturing tolerances',
  ];
  if (stats.isClamped && stats.clampedDimensions.length > 0) {
    lines.push(
      `# Clamped visual dimensions: ${stats.clampedDimensions.join(', ')} (physical config dimensions remain nominal)`
    );
  }
  lines.push(
    `# Topology: ${stats.topologyName}`,
    `# Summary: ${stats.meshCount} meshes, ${stats.instancedMeshCount} instanced groups (${stats.expandedInstanceCount} expanded instances), ${stats.triangleCount} triangles`
  );
  return lines.join('\n');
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

const defaultLoadStlExporter = (): Promise<StlExporterModule> =>
  import('three/examples/jsm/exporters/STLExporter.js');

const defaultLoadObjExporter = (): Promise<ObjExporterModule> =>
  import('three/examples/jsm/exporters/OBJExporter.js');

function assertTopologyMatchesExtractedScene(
  expectedTopology: ReactorTopology,
  extractedTopologyName: string
): void {
  const lower = extractedTopologyName.toLowerCase();
  const looksLikeDualChamber = lower.includes('dual_chamber') || lower.includes('hcell');
  const looksLikeAirCathode = lower.includes('air_cathode');
  if (expectedTopology === 'air-cathode-mfc' && looksLikeDualChamber && !looksLikeAirCathode) {
    throw new Error(
      `Export topology mismatch: expected air-cathode-mfc hardware but scene graph resolved "${extractedTopologyName}".`
    );
  }
  if (expectedTopology === 'dual-chamber-hcell' && looksLikeAirCathode && !looksLikeDualChamber) {
    throw new Error(
      `Export topology mismatch: expected dual-chamber-hcell hardware but scene graph resolved "${extractedTopologyName}".`
    );
  }
}

/**
 * Synchronously captures and freezes an immutable hardware-only geometry snapshot + metadata
 * (format, filename, topology, scale, units) BEFORE any async exporter chunk import (#51).
 * Subsequent topology or geometry mutations on `root` cannot alter the frozen snapshot.
 */
export function freezeHardwareExportSnapshot(
  root: THREE.Object3D,
  params: {
    readonly format: HardwareExportFormat;
    readonly topology: ReactorTopology;
    readonly filename?: string;
    readonly units?: ExportLengthUnit;
    readonly sceneUnitsPerMeter?: number;
  }
): FrozenHardwareExportSnapshot {
  const units: ExportLengthUnit = params.units ?? 'mm';
  const filename = params.filename ?? `mfc-lab-${params.topology}.${params.format}`;
  const sceneUnitsPerMeter =
    params.sceneUnitsPerMeter ??
    (params.topology === 'dual-chamber-hcell'
      ? DUAL_CHAMBER_SCENE_UNITS_PER_METER
      : AIR_CATHODE_SCENE_UNITS_PER_METER);

  const assembly = extractHardwareExportAssembly(root, {
    units,
    filenameHint: filename,
    sceneUnitsPerMeter,
  });

  try {
    assertTopologyMatchesExtractedScene(params.topology, assembly.stats.topologyName);
  } catch (err) {
    assembly.dispose();
    throw err;
  }

  return {
    format: params.format,
    filename,
    topology: params.topology,
    units,
    assembly,
    dispose: assembly.dispose,
  };
}

/**
 * Serializes a pre-frozen hardware assembly into binary (default) or ASCII STL.
 * Caller owns `assembly.dispose()`.
 */
export async function serializeFrozenHardwareToSTL(
  assembly: ExtractedHardwareAssembly,
  options?: HardwareExportOptions
): Promise<SerializedStlResult> {
  const loadStl = options?.loadStlExporter ?? defaultLoadStlExporter;
  const { STLExporter } = await loadStl();
  const binary = options?.binary !== false;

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
}

/**
 * Serializes a pre-frozen hardware assembly into Wavefront OBJ with explicit units & schematic header.
 * Caller owns `assembly.dispose()`.
 */
export async function serializeFrozenHardwareToOBJ(
  assembly: ExtractedHardwareAssembly,
  options?: HardwareExportOptions
): Promise<SerializedObjResult> {
  const loadObj = options?.loadObjExporter ?? defaultLoadObjExporter;
  const { OBJExporter } = await loadObj();
  const exporter = new OBJExporter();
  const header = buildObjMetadataHeader(assembly.stats);
  const body = exporter.parse(assembly.group);
  const data = body.length > 0 ? `${header}\n${body}` : `${header}\n`;
  return { data, stats: assembly.stats, header };
}

/**
 * Serializes strictly reactor hardware into binary (default) or ASCII STL without mutating the live scene.
 * Synchronously extracts/freezes hardware geometry BEFORE awaiting dynamic STLExporter import (#51)
 * and always disposes temporary resources in `finally`.
 */
export async function serializeHardwareToSTL(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): Promise<SerializedStlResult> {
  const assembly = extractHardwareExportAssembly(root, options);
  try {
    return await serializeFrozenHardwareToSTL(assembly, options);
  } finally {
    assembly.dispose();
  }
}

/**
 * Serializes strictly reactor hardware into Wavefront OBJ with explicit units & schematic header
 * without mutating the live scene.
 * Synchronously extracts/freezes hardware geometry BEFORE awaiting dynamic OBJExporter import (#51)
 * and always disposes temporary resources in `finally`.
 */
export async function serializeHardwareToOBJ(
  root: THREE.Object3D,
  options?: HardwareExportOptions
): Promise<SerializedObjResult> {
  const assembly = extractHardwareExportAssembly(root, options);
  try {
    return await serializeFrozenHardwareToOBJ(assembly, options);
  } finally {
    assembly.dispose();
  }
}

/**
 * Exports a pre-frozen hardware snapshot (STL or OBJ), honoring cancellation before download
 * and ALWAYS disposing temporary cloned geometries/materials/group children in `finally` (#51).
 */
export async function exportFrozenHardwareSnapshot(
  frozen: FrozenHardwareExportSnapshot,
  options?: HardwareExportOptions
): Promise<{ readonly exported: boolean; readonly stats: HardwareExportStats }> {
  const download = options?.downloadHandler ?? triggerDownload;
  try {
    if (frozen.format === 'stl') {
      const result = await serializeFrozenHardwareToSTL(frozen.assembly, options);
      if (options?.isCancelled?.()) {
        return { exported: false, stats: result.stats };
      }
      const mime = options?.binary === false ? 'text/plain;charset=utf-8' : 'application/sla';
      download(frozen.filename, result.data, mime);
      return { exported: true, stats: result.stats };
    }

    const result = await serializeFrozenHardwareToOBJ(frozen.assembly, options);
    if (options?.isCancelled?.()) {
      return { exported: false, stats: result.stats };
    }
    download(frozen.filename, result.data, 'text/plain;charset=utf-8');
    return { exported: true, stats: result.stats };
  } finally {
    frozen.dispose();
  }
}

/**
 * Dynamically loads Three.js STLExporter on demand and downloads strictly reactor hardware as STL.
 * Freezes geometry synchronously before dynamic import.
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
  const download = options?.downloadHandler ?? triggerDownload;
  download(filename, result.data, mime);
  return result.stats;
}

/**
 * Dynamically loads Three.js OBJExporter on demand and downloads strictly reactor hardware as OBJ.
 * Freezes geometry synchronously before dynamic import.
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
  const download = options?.downloadHandler ?? triggerDownload;
  download(filename, result.data, 'text/plain;charset=utf-8');
  return result.stats;
}

export interface LockedHardwareExportResult {
  readonly status: 'exported' | 'cancelled' | 'error';
  readonly exportId: number;
  readonly filename: string;
  readonly stats?: HardwareExportStats;
  readonly errorMessage?: string;
}

export interface HardwareExportController {
  /** True while an assembled or canonical-remount export is currently locked in flight. */
  isInFlight(): boolean;
  /** Cancels any active export token and releases the lock (e.g. unmount or WebGL context loss). */
  cancelAll(): void;
  /**
   * Synchronously acquires the export lock, freezes `root` + metadata BEFORE awaiting dynamic
   * exporter import, serializes & downloads, disposes in `finally`, and surfaces failures via `onError`.
   * Returns `null` immediately when another export is already in flight (concurrent click lock).
   */
  startAssembledExport(params: {
    readonly format: HardwareExportFormat;
    readonly topology: ReactorTopology;
    readonly root: THREE.Object3D;
    readonly filename?: string;
    readonly units?: ExportLengthUnit;
    readonly sceneUnitsPerMeter?: number;
    readonly options?: HardwareExportOptions;
    readonly isMounted?: () => boolean;
    readonly onClearError?: () => void;
    readonly onError?: (format: HardwareExportFormat, detail: string) => void;
    readonly onSettled?: (exportId: number) => void;
  }): { readonly exportId: number; readonly promise: Promise<LockedHardwareExportResult> } | null;
  /**
   * Acquires the export lock for a cutaway/exploded canonical remount and returns its monotonic ID.
   * Returns `null` when another export is already in flight.
   */
  beginCanonicalRemountExport(onClearError?: () => void): number | null;
  /**
   * Synchronously freezes the canonical remount `group` BEFORE awaiting dynamic exporter import,
   * serializes & downloads, disposes in `finally`, surfaces errors via `onError`, and releases the lock.
   */
  runCanonicalRemountExport(params: {
    readonly exportId: number;
    readonly format: HardwareExportFormat;
    readonly topology: ReactorTopology;
    readonly filename: string;
    readonly sceneUnitsPerMeter: number;
    readonly group: THREE.Object3D | null;
    readonly units?: ExportLengthUnit;
    readonly options?: HardwareExportOptions;
    readonly isActive?: () => boolean;
    readonly onError?: (format: HardwareExportFormat, detail: string) => void;
    readonly onSettled?: (exportId: number) => void;
  }): Promise<LockedHardwareExportResult>;
}

/**
 * Pure concurrency & frozen-geometry export coordinator shared across BOTH assembled and
 * cutaway/exploded canonical-remount paths in `StudioScene` (#51).
 */
export function createHardwareExportController(): HardwareExportController {
  let nextExportId = 1;
  let activeExportId: number | null = null;
  let nextRunToken = 1;
  let activeRunToken = 0;

  const releaseIfActive = (
    exportId: number,
    runToken: number,
    onSettled?: (id: number) => void
  ): void => {
    if (activeExportId === exportId && activeRunToken === runToken) {
      activeExportId = null;
      onSettled?.(exportId);
    }
  };

  const executeFrozen = (params: {
    readonly exportId: number;
    readonly format: HardwareExportFormat;
    readonly topology: ReactorTopology;
    readonly filename: string;
    readonly sceneUnitsPerMeter: number;
    readonly root: THREE.Object3D | null;
    readonly units: ExportLengthUnit;
    readonly options?: HardwareExportOptions;
    readonly isActive?: () => boolean;
    readonly onError?: (format: HardwareExportFormat, detail: string) => void;
    readonly onSettled?: (exportId: number) => void;
  }): Promise<LockedHardwareExportResult> => {
    const {
      exportId,
      format,
      topology,
      filename,
      sceneUnitsPerMeter,
      root,
      units,
      options,
      isActive,
      onError,
      onSettled,
    } = params;

    const runToken = nextRunToken++;
    activeRunToken = runToken;

    let frozen: FrozenHardwareExportSnapshot;
    try {
      if (!root) {
        throw new Error('Reactor 3D hardware group is unavailable for export.');
      }
      frozen = freezeHardwareExportSnapshot(root, {
        format,
        topology,
        filename,
        units,
        sceneUnitsPerMeter,
      });
      if (frozen.assembly.stats.triangleCount === 0) {
        frozen.dispose();
        throw new Error('No exportable reactor hardware triangles found in scene.');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      if ((isActive?.() ?? true) && activeExportId === exportId && activeRunToken === runToken) {
        onError?.(format, detail);
      }
      releaseIfActive(exportId, runToken, onSettled);
      return Promise.resolve({
        status: 'error',
        exportId,
        filename,
        errorMessage: detail,
      });
    }

    const isCancelled = (): boolean =>
      activeExportId !== exportId ||
      activeRunToken !== runToken ||
      !(isActive?.() ?? true) ||
      Boolean(options?.isCancelled?.());

    return (async (): Promise<LockedHardwareExportResult> => {
      try {
        const res = await exportFrozenHardwareSnapshot(frozen, {
          ...options,
          units,
          isCancelled,
        });
        return {
          status: res.exported ? 'exported' : 'cancelled',
          exportId,
          filename,
          stats: res.stats,
        };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        if ((isActive?.() ?? true) && activeExportId === exportId && activeRunToken === runToken) {
          onError?.(format, detail);
        }
        return {
          status: 'error',
          exportId,
          filename,
          errorMessage: detail,
        };
      } finally {
        frozen.dispose();
        releaseIfActive(exportId, runToken, onSettled);
      }
    })();
  };

  return {
    isInFlight(): boolean {
      return activeExportId !== null;
    },

    cancelAll(): void {
      activeExportId = null;
      activeRunToken = nextRunToken++;
    },

    startAssembledExport(params) {
      if (activeExportId !== null) return null;
      params.onClearError?.();
      const exportId = nextExportId++;
      activeExportId = exportId;
      const filename = params.filename ?? `mfc-lab-${params.topology}.${params.format}`;
      const sceneUnitsPerMeter =
        params.sceneUnitsPerMeter ??
        (params.topology === 'dual-chamber-hcell'
          ? DUAL_CHAMBER_SCENE_UNITS_PER_METER
          : AIR_CATHODE_SCENE_UNITS_PER_METER);

      const promise = executeFrozen({
        exportId,
        format: params.format,
        topology: params.topology,
        filename,
        sceneUnitsPerMeter,
        root: params.root,
        units: params.units ?? 'mm',
        options: params.options,
        isActive: params.isMounted,
        onError: params.onError,
        onSettled: params.onSettled,
      });

      return { exportId, promise };
    },

    beginCanonicalRemountExport(onClearError) {
      if (activeExportId !== null) return null;
      onClearError?.();
      const exportId = nextExportId++;
      activeExportId = exportId;
      return exportId;
    },

    runCanonicalRemountExport(params) {
      if (activeExportId !== params.exportId) {
        return Promise.resolve({
          status: 'cancelled',
          exportId: params.exportId,
          filename: params.filename,
        });
      }
      return executeFrozen({
        exportId: params.exportId,
        format: params.format,
        topology: params.topology,
        filename: params.filename,
        sceneUnitsPerMeter: params.sceneUnitsPerMeter,
        root: params.group,
        units: params.units ?? 'mm',
        options: params.options,
        isActive: params.isActive,
        onError: params.onError,
        onSettled: params.onSettled,
      });
    },
  };
}
