import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCustomCathodeProfile } from '../../src/data/catalogs/customComponents.ts';
import { createCustomCathodeDraftFromBuiltIn } from '../../src/data/catalogs/materials.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import { PART_EXPLANATIONS } from '../../src/features/lab/partExplanations.ts';
import { dictionaries } from '../../src/i18n/index.ts';
import {
  AIR_CATHODE_SCENE_UNITS_PER_METER,
  createHardwareExportController,
  DUAL_CHAMBER_SCENE_UNITS_PER_METER,
  extractHardwareExportAssembly,
  type ObjExporterModule,
  serializeHardwareToOBJ,
  serializeHardwareToSTL,
  type StlExporterModule,
} from '../../src/scene/exporters.ts';
import {
  isBareCathodeMaterial,
  resolveCathodeVisualKind,
} from '../../src/scene/materials/proceduralTextures.ts';
import {
  computeDimensionHighlight3DGeometry,
  computePixelsPerSceneUnit,
  computeScaleBarMetrics,
  DimensionHighlightHud,
  DimensionScaleHud,
  formatMacroLength,
  formatMicroLengthUm,
  formatScaleBarLength,
  NICE_MACRO_METERS,
  NICE_MICRO_UM,
  resolveHighlightedDimensionDescriptor,
  resolveLiveOrbitTarget,
  selectDynamicScaleCandidate,
} from '../../src/scene/overlays/DimensionScale3D.tsx';
import { extractL2FieldMeta } from '../../src/scene/overlays/l2Colormaps.ts';
import { Reactor2DFallback } from '../../src/scene/Reactor2DFallback.tsx';
import {
  computeBrushBristleMatrices,
  computeBrushBristleSpecs,
} from '../../src/scene/reactors/AnodeMeshes.tsx';
import {
  AIR_CATHODE_SCENE_SCALE_UNITS_PER_M,
  computeAirCathodeLayout,
  computeDualChamberLayout,
  computeTieRodInstanceTransforms,
  DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M,
} from '../../src/scene/reactors/sharedHardware.tsx';
import { formatLocaleFixed, SCENE_COPY } from '../../src/scene/sceneCopy.ts';
import { ExportErrorBanner, StudioTopBarHud } from '../../src/scene/StudioScene.tsx';
import {
  type HighlightedDimension,
  normalizeVisualMode,
  resolveFlowVisualActivity,
  SCENE_VISUAL_MODES,
} from '../../src/scene/types.ts';
import {
  createDemandFramePump,
  resolveTargetFrameIntervalMs,
  shouldInvalidateDemandScene,
  SOFTWARE_FRAME_YIELD_MS,
} from '../../src/scene/webglLifecycle.ts';
import {
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
} from '../../src/simulation/engine.ts';

interface ParsedStlTriangle {
  readonly normal: THREE.Vector3;
  readonly vA: THREE.Vector3;
  readonly vB: THREE.Vector3;
  readonly vC: THREE.Vector3;
}

interface ParsedBinaryStl {
  readonly header: string;
  readonly triangleCount: number;
  readonly triangles: ParsedStlTriangle[];
  readonly bounds: THREE.Box3;
}

function parseBinaryStl(buffer: ArrayBuffer): ParsedBinaryStl {
  expect(buffer.byteLength).toBeGreaterThanOrEqual(84);
  const view = new DataView(buffer);
  const headerBytes = new Uint8Array(buffer, 0, 80);
  let headerEnd = 80;
  for (let i = 0; i < 80; i++) {
    if (headerBytes[i] === 0) {
      headerEnd = i;
      break;
    }
  }
  const header = new TextDecoder('ascii').decode(headerBytes.subarray(0, headerEnd)).trim();
  const triangleCount = view.getUint32(80, true);
  expect(buffer.byteLength).toBe(84 + triangleCount * 50);

  const triangles: ParsedStlTriangle[] = [];
  const bounds = new THREE.Box3();
  let offset = 84;
  for (let i = 0; i < triangleCount; i++) {
    const normal = new THREE.Vector3(
      view.getFloat32(offset, true),
      view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true)
    );
    const vA = new THREE.Vector3(
      view.getFloat32(offset + 12, true),
      view.getFloat32(offset + 16, true),
      view.getFloat32(offset + 20, true)
    );
    const vB = new THREE.Vector3(
      view.getFloat32(offset + 24, true),
      view.getFloat32(offset + 28, true),
      view.getFloat32(offset + 32, true)
    );
    const vC = new THREE.Vector3(
      view.getFloat32(offset + 36, true),
      view.getFloat32(offset + 40, true),
      view.getFloat32(offset + 44, true)
    );
    offset += 50;
    bounds.expandByPoint(vA).expandByPoint(vB).expandByPoint(vC);
    triangles.push({ normal, vA, vB, vC });
  }
  return { header, triangleCount, triangles, bounds };
}

interface ParsedObjObject {
  readonly name: string;
  readonly vertices: THREE.Vector3[];
  faceCount: number;
  readonly bounds: THREE.Box3;
}

interface ParsedObj {
  readonly comments: string[];
  readonly objects: ParsedObjObject[];
  readonly totalVertices: number;
  readonly totalFaces: number;
  readonly bounds: THREE.Box3;
}

function parseObj(objText: string): ParsedObj {
  const comments: string[] = [];
  const objects: ParsedObjObject[] = [];
  const allBounds = new THREE.Box3();
  let current: ParsedObjObject | null = null;
  let totalVertices = 0;
  let totalFaces = 0;

  for (const rawLine of objText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      comments.push(line);
      continue;
    }
    if (line.startsWith('o ')) {
      current = {
        name: line.slice(2).trim(),
        vertices: [],
        faceCount: 0,
        bounds: new THREE.Box3(),
      };
      objects.push(current);
      continue;
    }
    if (line.startsWith('v ')) {
      const parts = line.split(/\s+/);
      const v = new THREE.Vector3(Number(parts[1]), Number(parts[2]), Number(parts[3]));
      expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
      totalVertices++;
      allBounds.expandByPoint(v);
      if (current) {
        current.vertices.push(v);
        current.bounds.expandByPoint(v);
      }
      continue;
    }
    if (line.startsWith('f ')) {
      totalFaces++;
      if (current) current.faceCount++;
    }
  }

  return { comments, objects, totalVertices, totalFaces, bounds: allBounds };
}

function geometryTriangleCount(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

interface SceneGraphSnapshotEntry {
  readonly uuid: string;
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
  readonly matrix: readonly number[];
  readonly matrixWorld: readonly number[];
  readonly visible: boolean;
  readonly parentUuid: string | null;
  readonly childUuids: readonly string[];
}

function snapshotSceneGraph(root: THREE.Object3D): SceneGraphSnapshotEntry[] {
  const entries: SceneGraphSnapshotEntry[] = [];
  root.traverse((obj) => {
    entries.push({
      uuid: obj.uuid,
      position: [obj.position.x, obj.position.y, obj.position.z],
      quaternion: [obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w],
      scale: [obj.scale.x, obj.scale.y, obj.scale.z],
      matrix: [...obj.matrix.elements],
      matrixWorld: [...obj.matrixWorld.elements],
      visible: obj.visible,
      parentUuid: obj.parent?.uuid ?? null,
      childUuids: obj.children.map((c) => c.uuid),
    });
  });
  return entries;
}

function buildTieRodFixtureGroup(halfX: number, halfY: number, halfZ: number): {
  group: THREE.Group;
  transforms: ReturnType<typeof computeTieRodInstanceTransforms>;
  expectedTriangles: number;
  dispose: () => void;
} {
  const transforms = computeTieRodInstanceTransforms(halfX, halfY, halfZ);
  const group = new THREE.Group();
  group.name = 'tie_rods_assembly';

  const rodGeo = new THREE.CylinderGeometry(0.025, 0.025, 1, 14);
  const epdmGeo = new THREE.CylinderGeometry(0.072, 0.072, 0.02, 16);
  const steelGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.016, 16);
  const nutGeo = new THREE.CylinderGeometry(0.056, 0.056, 0.052, 6);
  const mat = new THREE.MeshStandardMaterial();

  const rods = new THREE.InstancedMesh(rodGeo, mat, 4);
  rods.name = 'tie_rods';
  transforms.rods.forEach((m, i) => rods.setMatrixAt(i, m));

  const epdm = new THREE.InstancedMesh(epdmGeo, mat, 8);
  epdm.name = 'tie_rod_epdm_washers';
  transforms.epdmWashers.forEach((m, i) => epdm.setMatrixAt(i, m));

  const steel = new THREE.InstancedMesh(steelGeo, mat, 8);
  steel.name = 'tie_rod_steel_washers';
  transforms.steelWashers.forEach((m, i) => steel.setMatrixAt(i, m));

  const nuts = new THREE.InstancedMesh(nutGeo, mat, 8);
  nuts.name = 'tie_rod_hex_nuts';
  transforms.hexNuts.forEach((m, i) => nuts.setMatrixAt(i, m));

  group.add(rods, epdm, steel, nuts);

  const expectedTriangles =
    4 * geometryTriangleCount(rodGeo) +
    8 * geometryTriangleCount(epdmGeo) +
    8 * geometryTriangleCount(steelGeo) +
    8 * geometryTriangleCount(nutGeo);

  return {
    group,
    transforms,
    expectedTriangles,
    dispose: () => {
      rodGeo.dispose();
      epdmGeo.dispose();
      steelGeo.dispose();
      nutGeo.dispose();
      mat.dispose();
    },
  };
}

function buildBrushAnodeFixtureGroup(
  anodeX: number,
  anodeSide: number,
  brushRadius: number,
  bristleCount: number,
  seed: number
): {
  group: THREE.Group;
  bristleMatrices: THREE.Matrix4[];
  expectedTriangles: number;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = 'anode_electrode';
  group.position.set(anodeX, 0, 0);

  const brushGroup = new THREE.Group();
  brushGroup.name = 'graphite_brush_anode';

  const brushHeight = anodeSide * 0.94;
  const coreGeo = new THREE.CylinderGeometry(brushRadius * 0.34, brushRadius * 0.34, brushHeight * 0.94, 16);
  const bristleGeo = new THREE.CylinderGeometry(0.62, 1.0, 1.0, 5);
  const mat = new THREE.MeshStandardMaterial();

  const coreMesh = new THREE.Mesh(coreGeo, mat);
  coreMesh.name = 'graphite_brush_inner_core';
  brushGroup.add(coreMesh);

  const specs = computeBrushBristleSpecs(seed, brushHeight, brushRadius, bristleCount);
  const bristleMatrices = computeBrushBristleMatrices(specs);
  const bristles = new THREE.InstancedMesh(bristleGeo, mat, bristleCount);
  bristles.name = 'graphite_brush_bristles';
  bristleMatrices.forEach((m, i) => bristles.setMatrixAt(i, m));
  brushGroup.add(bristles);

  group.add(brushGroup);

  const expectedTriangles =
    geometryTriangleCount(coreGeo) + bristleCount * geometryTriangleCount(bristleGeo);

  return {
    group,
    bristleMatrices,
    expectedTriangles,
    dispose: () => {
      coreGeo.dispose();
      bristleGeo.dispose();
      mat.dispose();
    },
  };
}

describe('Issue #42 — Hardware-only STL/OBJ export with expanded InstancedMesh transforms', () => {
  it('keeps scene-units-per-meter constants synchronized with sharedHardware layouts', () => {
    expect(AIR_CATHODE_SCENE_UNITS_PER_METER).toBe(AIR_CATHODE_SCENE_SCALE_UNITS_PER_M);
    expect(DUAL_CHAMBER_SCENE_UNITS_PER_METER).toBe(DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M);
  });

  it('expands Air-Cathode TieRodFrame + graphite brush bristles in STL/OBJ, excludes biology/visual overlays/invisible nodes, and never mutates the live scene', async () => {
    const config = {
      ...AIR_CATHODE_MFC_PRESET,
      anodeMaterialId: 'graphite-brush',
    };
    const layout = computeAirCathodeLayout(config, 'overview');

    const root = new THREE.Group();
    root.name = 'air_cathode_mfc_reactor';

    const baseGeo = new THREE.BoxGeometry(layout.baseWidthX, 0.1, layout.baseDepthZ);
    const sharedMat = new THREE.MeshStandardMaterial();
    const baseplate = new THREE.Mesh(baseGeo, sharedMat);
    baseplate.name = 'lab_baseplate';
    baseplate.position.set(0, layout.baseY - 0.05, 0.24);
    root.add(baseplate);

    const tieRods = buildTieRodFixtureGroup(layout.halfX, layout.halfH + 0.07, layout.halfZ + 0.07);
    root.add(tieRods.group);

    const brushCount = 32;
    const brush = buildBrushAnodeFixtureGroup(
      layout.anodeX,
      layout.anodeSide,
      layout.anodeHalfX,
      brushCount,
      config.seed
    );
    root.add(brush.group);

    // Non-hardware elements that MUST be excluded
    const biofilmGroup = new THREE.Group();
    biofilmGroup.name = 'electrogenic_biofilm_layer';
    biofilmGroup.userData = { excludeFromCadExport: true };
    const epsGeo = new THREE.BoxGeometry(0.05, 0.6, 0.6);
    const epsMesh = new THREE.Mesh(epsGeo, sharedMat);
    epsMesh.name = 'eps_hydrogel_film';
    const colonyGeo = new THREE.CapsuleGeometry(0.45, 0.95, 5, 8);
    const colonyInst = new THREE.InstancedMesh(colonyGeo, sharedMat, 25);
    colonyInst.name = 'electrogenic_biofilm';
    for (let i = 0; i < 25; i++) {
      colonyInst.setMatrixAt(i, new THREE.Matrix4().makeTranslation(5 + i * 0.1, 0, 0));
    }
    biofilmGroup.add(epsMesh, colonyInst);
    root.add(biofilmGroup);

    const fluidGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
    const fluidMesh = new THREE.Mesh(fluidGeo, sharedMat);
    fluidMesh.name = 'anolyte_fluid';
    fluidMesh.userData = { excludeFromCadExport: true };
    root.add(fluidMesh);

    const invisibleGroup = new THREE.Group();
    invisibleGroup.name = 'hidden_debug_group';
    invisibleGroup.visible = false;
    const hiddenGeo = new THREE.BoxGeometry(20, 20, 20);
    const hiddenMesh = new THREE.Mesh(hiddenGeo, sharedMat);
    hiddenMesh.name = 'hidden_giant_box';
    invisibleGroup.add(hiddenMesh);
    root.add(invisibleGroup);

    const edgeGeo = new THREE.EdgesGeometry(baseGeo);
    const edgeLines = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial());
    edgeLines.name = 'acrylic_edge_lines';
    const points = new THREE.Points(baseGeo, new THREE.PointsMaterial());
    points.name = 'debug_points';
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial());
    sprite.name = 'debug_sprite';
    const light = new THREE.DirectionalLight('#ffffff', 1);
    const cam = new THREE.PerspectiveCamera(40, 1.5, 0.1, 100);
    root.add(edgeLines, points, sprite, light, cam);

    // Intentionally DO NOT call root.updateMatrixWorld() before export to prove non-mutating matrix computation!
    const beforeSnapshot = snapshotSceneGraph(root);

    const stlRes = await serializeHardwareToSTL(root, { units: 'mm', binary: true });
    const objRes = await serializeHardwareToOBJ(root, { units: 'mm' });

    const afterSnapshot = snapshotSceneGraph(root);
    expect(afterSnapshot).toEqual(beforeSnapshot);

    const expectedHardwareTriangles =
      geometryTriangleCount(baseGeo) + tieRods.expectedTriangles + brush.expectedTriangles;
    const expectedExpandedInstances = 4 + 8 + 8 + 8 + brushCount;

    expect(stlRes.stats.units).toBe('mm');
    expect(stlRes.stats.sceneUnitsPerMeter).toBe(20);
    expect(stlRes.stats.unitScaleFactor).toBeCloseTo(50, 8);
    expect(stlRes.stats.meshCount).toBe(2); // lab_baseplate + graphite_brush_inner_core
    expect(stlRes.stats.instancedMeshCount).toBe(5); // 4 tie-rod groups + bristles
    expect(stlRes.stats.expandedInstanceCount).toBe(expectedExpandedInstances);
    expect(stlRes.stats.triangleCount).toBe(expectedHardwareTriangles);
    expect(stlRes.stats.skippedExcludedCount).toBe(2); // biofilmGroup + fluidMesh
    expect(stlRes.stats.skippedInvisibleCount).toBe(1); // invisibleGroup

    // Parse actual binary STL bytes
    expect(stlRes.data).toBeInstanceOf(ArrayBuffer);
    const parsedStl = parseBinaryStl(stlRes.data as ArrayBuffer);
    expect(parsedStl.triangleCount).toBe(expectedHardwareTriangles);
    expect(parsedStl.header.toLowerCase().startsWith('solid')).toBe(false);
    expect(parsedStl.header).toContain('schematic hardware');
    expect(parsedStl.header).toContain('not fab CAD');
    expect(parsedStl.header).toContain('units=mm');
    expect(parsedStl.header).toContain('scale=20u/m');

    // Parse actual OBJ text
    const parsedObj = parseObj(objRes.data);
    expect(parsedObj.totalFaces).toBe(expectedHardwareTriangles);
    expect(parsedObj.objects.length).toBe(2 + expectedExpandedInstances);

    // Verify honest OBJ metadata header
    const joinedHeader = parsedObj.comments.join('\n');
    expect(joinedHeader).toContain('Visual / schematic reactor geometry');
    expect(joinedHeader).toContain('not fabrication-grade CAD');
    expect(joinedHeader).toContain('Units: mm');
    expect(joinedHeader).toContain('1 scene unit = 50.000 mm');

    // Verify ZERO excluded or invisible or non-mesh names entered OBJ
    const objNames = parsedObj.objects.map((o) => o.name);
    expect(objNames.some((n) => /biofilm|eps_hydrogel|anolyte|hidden|edge_lines|debug/i.test(n))).toBe(false);

    // Verify all 8 expanded tie-rod hex nuts sit at the true composed mm coordinates (not origin!)
    const nutObjs = parsedObj.objects.filter((o) => o.name.startsWith('tie_rod_hex_nuts_instance_'));
    expect(nutObjs).toHaveLength(8);
    const expectedNutCentersMm = tieRods.transforms.hexNuts.map((m) =>
      new THREE.Vector3().setFromMatrixPosition(m).multiplyScalar(50)
    );
    for (let i = 0; i < 8; i++) {
      const center = nutObjs[i].bounds.getCenter(new THREE.Vector3());
      expect(center.distanceTo(expectedNutCentersMm[i])).toBeLessThan(0.05);
    }

    // Verify all 32 graphite brush bristles are expanded around translated anodeX * 50 mm
    const bristleObjs = parsedObj.objects.filter((o) =>
      o.name.startsWith('graphite_brush_bristles_instance_')
    );
    expect(bristleObjs).toHaveLength(brushCount);
    const anodeXMm = layout.anodeX * 50;
    const avgBristleX =
      bristleObjs.reduce((acc, o) => acc + o.bounds.getCenter(new THREE.Vector3()).x, 0) /
      bristleObjs.length;
    expect(Math.abs(avgBristleX - anodeXMm)).toBeLessThan(layout.anodeHalfX * 50 * 0.5);

    // Verify overall STL bounds match OBJ bounds closely and do NOT include hidden 20-unit box (1000 mm)
    expect(parsedStl.bounds.min.distanceTo(parsedObj.bounds.min)).toBeLessThan(1e-3);
    expect(parsedStl.bounds.max.distanceTo(parsedObj.bounds.max)).toBeLessThan(1e-3);
    expect(parsedStl.bounds.max.x).toBeLessThan(250);
    expect(parsedStl.bounds.min.x).toBeGreaterThan(-250);

    // Verify changing biofilm coverage / visual overlays has ZERO effect on exported hardware geometry
    biofilmGroup.visible = false;
    const objWithoutBiofilm = await serializeHardwareToOBJ(root, { units: 'mm' });
    expect(objWithoutBiofilm.data).toBe(objRes.data);

    // Dispose test geometries cleanly
    baseGeo.dispose();
    epsGeo.dispose();
    colonyGeo.dispose();
    fluidGeo.dispose();
    hiddenGeo.dispose();
    edgeGeo.dispose();
    sharedMat.dispose();
    tieRods.dispose();
    brush.dispose();
  });

  it('infers Dual-Chamber H-Cell scale (18 units/m) and exports consistent coordinates in mm and m', async () => {
    const config = DUAL_CHAMBER_HCELL_PRESET;
    const layout = computeDualChamberLayout(config, 'overview');

    const wrapper = new THREE.Group(); // unnamed wrapper matching StudioScene exportGroupRef
    const root = new THREE.Group();
    root.name = 'dual_chamber_hcell_reactor';
    wrapper.add(root);

    const chamberGeo = new THREE.BoxGeometry(layout.halfCellLenX, layout.chamberH, layout.chamberZ);
    const mat = new THREE.MeshStandardMaterial();
    const leftChamber = new THREE.Mesh(chamberGeo, mat);
    leftChamber.name = 'anode_chamber';
    leftChamber.position.set(layout.leftCenterX, 0, 0);
    const rightChamber = new THREE.Mesh(chamberGeo, mat);
    rightChamber.name = 'cathode_chamber';
    rightChamber.position.set(layout.rightCenterX, 0, 0);

    const tieRods = buildTieRodFixtureGroup(layout.outerHalfX + 0.06, layout.halfH + 0.07, layout.halfZ + 0.07);

    // Excluded catholyte aeration bubbles
    const bubbleGeo = new THREE.SphereGeometry(0.024, 10, 10);
    const bubbles = new THREE.InstancedMesh(bubbleGeo, mat, 18);
    bubbles.name = 'cathode_aeration_bubbles';
    bubbles.userData = { excludeFromCadExport: true };
    for (let i = 0; i < 18; i++) {
      bubbles.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0.2, i * 0.05, 0));
    }

    root.add(leftChamber, rightChamber, tieRods.group, bubbles);

    const mmRes = await serializeHardwareToSTL(wrapper, { units: 'mm', binary: true });
    const mRes = await serializeHardwareToSTL(wrapper, { units: 'm', binary: true });
    const asciiRes = await serializeHardwareToSTL(wrapper, { units: 'mm', binary: false });

    expect(mmRes.stats.sceneUnitsPerMeter).toBe(18);
    expect(mmRes.stats.unitScaleFactor).toBeCloseTo(1000 / 18, 6);
    expect(mRes.stats.unitScaleFactor).toBeCloseTo(1 / 18, 8);
    expect(mmRes.stats.skippedExcludedCount).toBe(1);

    const mmStl = parseBinaryStl(mmRes.data as ArrayBuffer);
    const mStl = parseBinaryStl(mRes.data as ArrayBuffer);
    expect(mmStl.triangleCount).toBe(mStl.triangleCount);
    expect(mmStl.header).toContain('scale=18u/m');
    expect(mStl.header).toContain('units=m');

    // Physical coordinates in mm are strictly 1000x coordinates in m
    const mmSize = mmStl.bounds.getSize(new THREE.Vector3());
    const mSize = mStl.bounds.getSize(new THREE.Vector3());
    expect(mmSize.x).toBeCloseTo(mSize.x * 1000, 3);
    expect(mmSize.y).toBeCloseTo(mSize.y * 1000, 3);
    expect(mmSize.z).toBeCloseTo(mSize.z * 1000, 3);

    // ASCII STL carries schematic solid header and matching facet count
    const asciiText = asciiRes.data as string;
    expect(asciiText.startsWith('solid mfc_lab_visual_schematic_hardware_not_fab_cad_units_mm')).toBe(true);
    expect(asciiText.trim().endsWith('endsolid mfc_lab_visual_schematic_hardware_not_fab_cad_units_mm')).toBe(true);
    const facetMatches = asciiText.match(/facet normal/g) ?? [];
    expect(facetMatches.length).toBe(mmStl.triangleCount);

    chamberGeo.dispose();
    bubbleGeo.dispose();
    mat.dispose();
    tieRods.dispose();
  });

  it('preserves outward triangle winding and normals under negative-determinant transforms (indexed and non-indexed, Mesh and InstancedMesh) and skips degenerate instances', async () => {
    const root = new THREE.Group();
    root.name = 'mirrored_hardware_test';
    const mat = new THREE.MeshStandardMaterial();

    // 1. Mirrored indexed Mesh (det < 0)
    const indexedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mirroredIndexed = new THREE.Mesh(indexedBoxGeo, mat);
    mirroredIndexed.name = 'mirrored_indexed_box';
    mirroredIndexed.position.set(-2, 0, 0);
    mirroredIndexed.scale.set(-1, 1, 1);

    // 2. Mirrored non-indexed InstancedMesh (1 mirrored valid instance + 1 zero-scale degenerate instance + 1 NaN instance)
    const nonIndexedBoxGeo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    const inst = new THREE.InstancedMesh(nonIndexedBoxGeo, mat, 3);
    inst.name = 'mirrored_nonindexed_instances';
    const mValidMirrored = new THREE.Matrix4().compose(
      new THREE.Vector3(2, 0, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(1, -1, 1) // negative determinant!
    );
    const mZeroScale = new THREE.Matrix4().makeScale(0, 0, 0);
    const mNaN = new THREE.Matrix4();
    mNaN.elements[12] = Number.NaN;
    inst.setMatrixAt(0, mValidMirrored);
    inst.setMatrixAt(1, mZeroScale);
    inst.setMatrixAt(2, mNaN);

    root.add(mirroredIndexed, inst);

    const stlRes = await serializeHardwareToSTL(root, {
      units: 'mm',
      sceneUnitsPerMeter: 1000, // 1:1 mm for crisp coordinate assertions
      binary: true,
    });
    expect(stlRes.stats.meshCount).toBe(1);
    expect(stlRes.stats.expandedInstanceCount).toBe(1);
    expect(stlRes.stats.skippedDegenerateInstances).toBe(2);
    expect(stlRes.stats.triangleCount).toBe(24); // 12 tris per box * 2 valid boxes

    const parsedStl = parseBinaryStl(stlRes.data as ArrayBuffer);
    expect(parsedStl.triangles).toHaveLength(24);

    // Parse OBJ too and verify mirrored normals point outward
    const objRes = await serializeHardwareToOBJ(root, {
      units: 'mm',
      sceneUnitsPerMeter: 1000,
    });
    const parsedObj = parseObj(objRes.data);
    expect(parsedObj.totalFaces).toBe(24);
    expect(parsedObj.objects).toHaveLength(2);

    // Check every single STL triangle has strictly outward-pointing winding & normal,
    // and each unit box has exact positive signed volume (+1.0, never -1.0 inverted!)
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const computedNormal = new THREE.Vector3();
    const relA = new THREE.Vector3();
    const relB = new THREE.Vector3();
    const relC = new THREE.Vector3();
    const crossBC = new THREE.Vector3();
    let volLeftBox = 0;
    let volRightBox = 0;

    for (const tri of parsedStl.triangles) {
      const centroid = tri.vA.clone().add(tri.vB).add(tri.vC).multiplyScalar(1 / 3);
      const isLeft = centroid.x < 0;
      const boxCenter = new THREE.Vector3(isLeft ? -2 : 2, 0, 0);
      const fromCenter = centroid.clone().sub(boxCenter);

      e1.subVectors(tri.vB, tri.vA);
      e2.subVectors(tri.vC, tri.vA);
      computedNormal.crossVectors(e1, e2).normalize();

      // For a 1x1x1 cube centered at boxCenter, every outward face normal has dot(n, centroid - center) === +0.5
      expect(computedNormal.dot(fromCenter)).toBeCloseTo(0.5, 4);
      expect(tri.normal.dot(computedNormal)).toBeGreaterThan(0.9999);

      relA.subVectors(tri.vA, boxCenter);
      relB.subVectors(tri.vB, boxCenter);
      relC.subVectors(tri.vC, boxCenter);
      const signedTetVol = relA.dot(crossBC.crossVectors(relB, relC)) / 6;
      if (isLeft) volLeftBox += signedTetVol;
      else volRightBox += signedTetVol;
    }

    expect(volLeftBox).toBeCloseTo(1.0, 4);
    expect(volRightBox).toBeCloseTo(1.0, 4);

    // Verify extractHardwareExportAssembly.dispose() leaves zero leaked children
    const assembly = extractHardwareExportAssembly(root, { units: 'mm', sceneUnitsPerMeter: 1000 });
    expect(assembly.group.children).toHaveLength(2);
    assembly.dispose();
    expect(assembly.group.children).toHaveLength(0);

    indexedBoxGeo.dispose();
    nonIndexedBoxGeo.dispose();
    mat.dispose();
  });

  it('handles empty or completely excluded scenes gracefully without errors', async () => {
    const empty = new THREE.Group();
    empty.name = 'empty_reactor';
    const excludedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial()
    );
    excludedMesh.userData = { excludeFromCadExport: true };
    empty.add(excludedMesh);

    const stl = await serializeHardwareToSTL(empty, { units: 'mm', binary: true });
    const obj = await serializeHardwareToOBJ(empty, { units: 'mm' });

    const parsed = parseBinaryStl(stl.data as ArrayBuffer);
    expect(parsed.triangleCount).toBe(0);
    expect(obj.stats.triangleCount).toBe(0);
    expect(obj.data).toContain('not fabrication-grade CAD');

    excludedMesh.geometry.dispose();
    (excludedMesh.material as THREE.Material).dispose();
  });
});

describe('Issue #41 — Dynamic DimensionScale3D math at pan/zoom/resize extremes & EN/PL locales', () => {
  it('fixes the Issue #41 close-zoom bug (1500px height, d=0.42, 20 u/m, FOV 39°) without clamping barWidthPx', () => {
    const cam = new THREE.PerspectiveCamera(39, 2000 / 1500, 0.1, 100);
    cam.position.set(0, 0, 0.42);
    cam.lookAt(0, 0, 0);

    const metrics = computeScaleBarMetrics({
      camera: cam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 2000,
      viewportHeightPx: 1500,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
      locale: 'en',
    });

    expect(metrics.available).toBe(true);
    expect(metrics.isMicro).toBe(false);
    // At 100.854 px/mm, 1 mm projects to ~101 px (never a clamped 136 px bar mislabeled as 20 mm!)
    expect(metrics.label).toBe('1 mm');
    expect(metrics.physicalLengthM).toBeCloseTo(0.001, 9);
    const expectedPx = metrics.physicalLengthM! * metrics.pxPerSceneUnit! * 20;
    expect(Math.abs(metrics.barWidthPx - expectedPx)).toBeLessThanOrEqual(0.5);
  });

  it('tracks live OrbitControls target under pan and pan+orbit instead of frozen preset targetVec', () => {
    const fallback: [number, number, number] = [0, 0, 0];
    const camA = new THREE.PerspectiveCamera(39, 1280 / 720, 0.1, 100);
    camA.position.set(0, 0, 4.2);
    camA.lookAt(0, 0, 0);

    const baseline = computeScaleBarMetrics({
      camera: camA,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: fallback,
      viewportWidthPx: 1280,
      viewportHeightPx: 720,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });

    // Pan camera and live OrbitControls target sideways by (+3.5, +1.8, 0) while preset target stays [0,0,0]
    const pannedTarget = new THREE.Vector3(3.5, 1.8, 0);
    const camPanned = new THREE.PerspectiveCamera(39, 1280 / 720, 0.1, 100);
    camPanned.position.set(3.5, 1.8, 4.2);
    camPanned.lookAt(pannedTarget);

    const afterPan = computeScaleBarMetrics({
      camera: camPanned,
      controls: { target: pannedTarget },
      fallbackTargetVec: fallback,
      viewportWidthPx: 1280,
      viewportHeightPx: 720,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });

    expect(afterPan.available).toBe(true);
    expect(afterPan.pxPerSceneUnit).toBeCloseTo(baseline.pxPerSceneUnit!, 6);
    expect(afterPan.label).toBe(baseline.label);
    expect(afterPan.barWidthPx).toBe(baseline.barWidthPx);

    // Now orbit around the panned target at distance 2.0 (where distance to frozen [0,0,0] is ~6+)
    const camPanOrbited = new THREE.PerspectiveCamera(39, 1280 / 720, 0.1, 100);
    camPanOrbited.position.set(pannedTarget.x + 2.0, pannedTarget.y, pannedTarget.z);
    camPanOrbited.lookAt(pannedTarget);

    const afterPanOrbit = computeScaleBarMetrics({
      camera: camPanOrbited,
      controls: { target: pannedTarget },
      fallbackTargetVec: fallback,
      viewportWidthPx: 1280,
      viewportHeightPx: 720,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });

    const expectedVisHeight = 2 * 2.0 * Math.tan(THREE.MathUtils.degToRad(39 * 0.5));
    expect(afterPanOrbit.pxPerSceneUnit).toBeCloseTo(720 / expectedVisHeight, 4);
    const exactPx = afterPanOrbit.physicalLengthM! * afterPanOrbit.pxPerSceneUnit! * 20;
    expect(Math.abs(afterPanOrbit.barWidthPx - exactPx)).toBeLessThanOrEqual(0.5);

    // Graceful fallback when controls is null/missing
    const resolvedFallback = resolveLiveOrbitTarget(null, [1.2, -0.4, 0.5]);
    expect(resolvedFallback.toArray()).toEqual([1.2, -0.4, 0.5]);
  });

  it('maintains exact bar-width-to-label proportionality across all reachable zoom distances, topologies, and viewports', () => {
    const viewports: ReadonlyArray<readonly [number, number]> = [
      [360, 740],
      [390, 844],
      [640, 320],
      [768, 1024],
      [1440, 900],
      [2560, 1440],
    ];
    const scales = [AIR_CATHODE_SCENE_SCALE_UNITS_PER_M, DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M];
    const distances = [0.42, 0.65, 1.0, 1.8, 3.2, 5.5, 8.5, 12.0];

    for (const [w, h] of viewports) {
      for (const scale of scales) {
        for (const d of distances) {
          const cam = new THREE.PerspectiveCamera(39, w / h, 0.05, 100);
          cam.position.set(0, 0, d);
          cam.lookAt(0, 0, 0);

          const m = computeScaleBarMetrics({
            camera: cam,
            controls: { target: new THREE.Vector3(0, 0, 0) },
            fallbackTargetVec: [0, 0, 0],
            viewportWidthPx: w,
            viewportHeightPx: h,
            reactorScaleUnitsPerM: scale,
            cameraPreset: 'overview',
            biofilmThicknessUm: 65,
          });

          expect(m.available, `viewport=${w}x${h} scale=${scale} d=${d}`).toBe(true);
          expect(m.physicalLengthM).not.toBeNull();
          expect(NICE_MACRO_METERS).toContain(m.physicalLengthM);
          expect(m.barWidthPx).toBeGreaterThanOrEqual(40);
          expect(m.barWidthPx).toBeLessThanOrEqual(Math.min(136, Math.floor(w * 0.34)));

          const exactPx = m.physicalLengthM! * m.pxPerSceneUnit! * scale;
          expect(Math.abs(m.barWidthPx - exactPx)).toBeLessThanOrEqual(0.5);
        }
      }
    }
  });

  it('reports unavailable (never clamping!) at extreme zoom-in, extreme zoom-out, degenerate camera, or collapsed viewport', () => {
    // 1. Extreme zoom-in beyond 100 µm ladder
    const ultraCloseCam = new THREE.PerspectiveCamera(39, 1.6, 1e-6, 100);
    ultraCloseCam.position.set(0, 0, 0.002);
    ultraCloseCam.lookAt(0, 0, 0);
    const tooClose = computeScaleBarMetrics({
      camera: ultraCloseCam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });
    expect(tooClose.available).toBe(false);
    expect(tooClose.barWidthPx).toBe(0);
    expect(tooClose.label).toBe('');
    expect(tooClose.unavailableReason).toBe('out_of_range');

    // 2. Extreme zoom-out beyond 5 m ladder
    const ultraFarCam = new THREE.PerspectiveCamera(39, 1.6, 0.1, 1e6);
    ultraFarCam.position.set(0, 0, 5000);
    ultraFarCam.lookAt(0, 0, 0);
    const tooFar = computeScaleBarMetrics({
      camera: ultraFarCam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });
    expect(tooFar.available).toBe(false);
    expect(tooFar.barWidthPx).toBe(0);
    expect(tooFar.unavailableReason).toBe('out_of_range');

    // 3. Target behind camera (negative depth)
    const behindCam = new THREE.PerspectiveCamera(39, 1.6, 0.1, 100);
    behindCam.position.set(0, 0, 4);
    behindCam.lookAt(0, 0, 10); // facing +Z while target is at z = 0 (behind camera)
    const degenerate = computeScaleBarMetrics({
      camera: behindCam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });
    expect(degenerate.available).toBe(false);
    expect(degenerate.unavailableReason).toBe('degenerate_camera');

    // 4. Collapsed viewport width where bar cannot fit cleanly
    const normalCam = new THREE.PerspectiveCamera(39, 1, 0.1, 100);
    normalCam.position.set(0, 0, 4);
    normalCam.lookAt(0, 0, 0);
    const tinyViewport = computeScaleBarMetrics({
      camera: normalCam,
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 90,
      viewportHeightPx: 200,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
    });
    expect(tinyViewport.available).toBe(false);
    expect(tinyViewport.unavailableReason).toBe('invalid_viewport');

    // 5. Orthographic camera projection accuracy
    const ortho = new THREE.OrthographicCamera(-4, 4, 2, -2, 0.1, 100);
    ortho.position.set(0, 0, 5);
    ortho.lookAt(0, 0, 0);
    const orthoProj = computePixelsPerSceneUnit(ortho, new THREE.Vector3(0, 0, 0), 800);
    expect(orthoProj?.pxPerSceneUnit).toBeCloseTo(200, 6);

    // 6. selectDynamicScaleCandidate never returns out-of-bounds clamped candidate
    expect(selectDynamicScaleCandidate(1e6, [1, 2, 5], 40, 136, 86)).toBeNull();
  });

  it('distinguishes schematic magnified micro-field & micro-EET modes and formats EN/PL decimals accurately', () => {
    const cam = new THREE.PerspectiveCamera(39, 1440 / 900, 0.05, 100);
    cam.position.set(0, 0, 0.65);
    cam.lookAt(0, 0, 0);

    const microEn = computeScaleBarMetrics({
      camera: cam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'microscope',
      biofilmThicknessUm: 65,
      locale: 'en',
    });

    expect(microEn.available).toBe(true);
    expect(microEn.isMicro).toBe(true);
    expect(microEn.isSchematicMicro).toBe(true);
    const microUm = microEn.physicalLengthM! * 1e6;
    expect(NICE_MICRO_UM).toContain(microUm);
    const expectedPxPerUm = (microEn.pxPerSceneUnit! * 0.55) / Math.max(120, 65 * 3.8);
    expect(Math.abs(microEn.barWidthPx - microUm * expectedPxPerUm)).toBeLessThanOrEqual(0.5);

    // Dedicated schematic micro-EET scene override never misreports physical reactor scale
    const microEetOverride = computeScaleBarMetrics({
      camera: cam,
      controls: { target: new THREE.Vector3(0, 0, 0) },
      fallbackTargetVec: [0, 0, 0],
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      reactorScaleUnitsPerM: 20,
      cameraPreset: 'overview',
      biofilmThicknessUm: 65,
      isSchematicMicroEet: true,
      locale: 'pl',
    });
    expect(microEetOverride.isMicro).toBe(true);
    expect(microEetOverride.isSchematicMicro).toBe(true);

    // Locale-aware decimal formatting (comma in PL, dot in EN)
    expect(formatMicroLengthUm(0.5, 'en')).toBe('0.5 µm');
    expect(formatMicroLengthUm(0.5, 'pl')).toBe('0,5 µm');
    expect(formatMicroLengthUm(1000, 'pl')).toBe('1 mm');
    expect(formatMacroLength(0.0025, 'en')).toBe('2.5 mm');
    expect(formatMacroLength(0.0025, 'pl')).toBe('2,5 mm');
    expect(formatMacroLength(0.015, 'pl')).toBe('1,5 cm');
    expect(formatMacroLength(1.5, 'pl')).toBe('1,5 m');
    expect(formatScaleBarLength(0.5e-6, true, 'pl')).toBe('0,5 µm');
    expect(formatLocaleFixed(-0.0004, 1, 'pl')).toBe('0,0');
    expect(formatLocaleFixed(6.4, 1, 'pl')).toBe('6,4');
    expect(formatLocaleFixed(6.4, 1, 'en')).toBe('6.4');

    // EN/PL SCENE_COPY structural key parity, schematic disclosures, and Polish formatting hygiene
    expect(Object.keys(SCENE_COPY.pl).sort()).toEqual(Object.keys(SCENE_COPY.en).sort());
    expect(SCENE_COPY.en.scaleMicroNotice.toLowerCase()).toContain('schematic');
    expect(SCENE_COPY.en.scaleMicroNotice.toLowerCase()).toContain('not physical');
    expect(SCENE_COPY.pl.scaleMicroNotice.toLowerCase()).toContain('schemat');
    expect(SCENE_COPY.pl.scaleMicroNotice.toLowerCase()).toContain('nie skala fizyczna');
    expect(SCENE_COPY.en.exportSchematicDisclaimer).toContain('not fabrication-grade CAD');
    expect(SCENE_COPY.pl.exportSchematicDisclaimer).toContain('CAD');
    for (const [key, value] of Object.entries(SCENE_COPY.pl)) {
      expect(value, `SCENE_COPY.pl.${key} must not contain dot decimals`).not.toMatch(/\d\.\d/);
    }
  });

  it('renders DimensionScaleHud honestly for physical, schematic micro, and unavailable states in EN and PL', () => {
    // 1. Physical scale in Polish formats decimals with commas
    const physPlHtml = renderToStaticMarkup(
      DimensionScaleHud({
        metrics: {
          available: true,
          label: '1.5 cm',
          barWidthPx: 75,
          physicalLengthM: 0.015,
          isMicro: false,
          isSchematicMicro: false,
        },
        anodeThicknessMm: 6.4,
        spacingCm: 2.0,
        biofilmThicknessUm: 2.5,
        biofilmCoverage: 0.12,
        locale: 'pl',
      })
    );
    expect(physPlHtml).toContain('data-scale-mode="physical"');
    expect(physPlHtml).toContain('data-scale-available="true"');
    expect(physPlHtml).toContain('width:75px');
    expect(physPlHtml).toContain('1,5 cm');
    expect(physPlHtml).toContain('6,4 mm');
    expect(physPlHtml).toContain('2,0 cm');
    expect(physPlHtml).toContain('2,5 µm');
    expect(physPlHtml).toContain(SCENE_COPY.pl.macroMagTag);

    // 2. Schematic micro-field in EN & PL clearly labels schematic magnified mode (not physical reactor scale)
    for (const locale of ['en', 'pl'] as const) {
      const microHtml = renderToStaticMarkup(
        DimensionScaleHud({
          metrics: {
            available: true,
            label: '0.5 µm',
            barWidthPx: 82,
            physicalLengthM: 0.5e-6,
            isMicro: true,
            isSchematicMicro: true,
          },
          anodeThicknessMm: 6.4,
          spacingCm: 2.0,
          biofilmThicknessUm: 65,
          biofilmCoverage: 0.65,
          locale,
        })
      );
      expect(microHtml).toContain('data-scale-mode="schematic-micro"');
      expect(microHtml).toContain('data-testid="scale-micro-notice"');
      expect(microHtml).toContain(SCENE_COPY[locale].scaleMicroNotice);
      expect(microHtml).toContain(SCENE_COPY[locale].microInterfaceTag);
      expect(microHtml).toContain(locale === 'pl' ? '0,5 µm' : '0.5 µm');
    }

    // 3. Unavailable state omits the scale track completely (never draws a clamped fake bar!)
    const unavailableHtml = renderToStaticMarkup(
      DimensionScaleHud({
        metrics: {
          available: false,
          label: '',
          barWidthPx: 0,
          physicalLengthM: null,
          isMicro: false,
          unavailableReason: 'out_of_range',
        },
        anodeThicknessMm: 6.4,
        spacingCm: 2.0,
        biofilmThicknessUm: 65,
        biofilmCoverage: 0.65,
        locale: 'en',
      })
    );
    expect(unavailableHtml).toContain('data-scale-available="false"');
    expect(unavailableHtml).toContain('data-testid="scale-unavailable-label"');
    expect(unavailableHtml).toContain(SCENE_COPY.en.scaleUnavailable);
    expect(unavailableHtml).not.toContain('studio-scale-track');
  });
});

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function buildDistinctTopologyHardwareGroup(topology: 'air-cathode-mfc' | 'dual-chamber-hcell'): {
  group: THREE.Group;
  dispose: () => void;
} {
  const wrapper = new THREE.Group();
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();
  const geos: THREE.BufferGeometry[] = [];

  if (topology === 'air-cathode-mfc') {
    root.name = 'air_cathode_mfc_reactor';
    root.userData = { reactorScaleUnitsPerM: AIR_CATHODE_SCENE_SCALE_UNITS_PER_M };
    const bodyGeo = new THREE.BoxGeometry(1.1, 1.5, 1.5);
    geos.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, mat);
    body.name = 'air_cathode_chamber_body';
    root.add(body);
  } else {
    root.name = 'dual_chamber_hcell_reactor';
    root.userData = { reactorScaleUnitsPerM: DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M };
    const leftGeo = new THREE.BoxGeometry(1.4, 1.44, 1.44);
    const rightGeo = new THREE.BoxGeometry(1.4, 1.44, 1.44);
    const bridgeGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.4, 12);
    geos.push(leftGeo, rightGeo, bridgeGeo);
    const left = new THREE.Mesh(leftGeo, mat);
    left.name = 'hcell_anode_chamber';
    left.position.set(-0.82, 0, 0);
    const right = new THREE.Mesh(rightGeo, mat);
    right.name = 'hcell_cathode_chamber';
    right.position.set(0.82, 0, 0);
    const bridge = new THREE.Mesh(bridgeGeo, mat);
    bridge.name = 'hcell_membrane_bridge';
    root.add(left, right, bridge);
  }

  wrapper.add(root);
  return {
    group: wrapper,
    dispose: () => {
      for (const g of geos) g.dispose();
      mat.dispose();
    },
  };
}

describe('Issue #51 — Freeze STL/OBJ hardware geometry BEFORE async exporter import, lock concurrency, dispose resources, and surface errors', () => {
  it('freezes assembled STL & OBJ geometry before delayed dynamic import so mid-import topology/geometry switches never mismatch filename and geometry', async () => {
    const realStlMod: StlExporterModule = await import(
      'three/examples/jsm/exporters/STLExporter.js'
    );
    const realObjMod: ObjExporterModule = await import(
      'three/examples/jsm/exporters/OBJExporter.js'
    );

    for (const format of ['stl', 'obj'] as const) {
      const air = buildDistinctTopologyHardwareGroup('air-cathode-mfc');
      const hcell = buildDistinctTopologyHardwareGroup('dual-chamber-hcell');
      const liveContainer = new THREE.Group();
      liveContainer.add(air.group);

      const controller = createHardwareExportController();
      const deferredStl = createDeferred<StlExporterModule>();
      const deferredObj = createDeferred<ObjExporterModule>();
      const downloads: Array<{ filename: string; data: string | BlobPart; mime: string }> = [];
      const errors: Array<{ format: string; detail: string }> = [];

      const geoDisposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
      const matDisposeSpy = vi.spyOn(THREE.MeshBasicMaterial.prototype, 'dispose');

      const started = controller.startAssembledExport({
        format,
        topology: 'air-cathode-mfc',
        root: liveContainer,
        units: 'mm',
        options: {
          loadStlExporter: () => deferredStl.promise,
          loadObjExporter: () => deferredObj.promise,
          downloadHandler: (filename, data, mime) => {
            downloads.push({ filename, data, mime });
          },
        },
        onError: (fmt, detail) => errors.push({ format: fmt, detail }),
      });

      expect(started).not.toBeNull();
      expect(controller.isInFlight()).toBe(true);

      // Concurrent click during in-flight import MUST be locked & ignored
      const concurrentSame = controller.startAssembledExport({
        format,
        topology: 'dual-chamber-hcell',
        root: liveContainer,
      });
      const concurrentOther = controller.startAssembledExport({
        format: format === 'stl' ? 'obj' : 'stl',
        topology: 'dual-chamber-hcell',
        root: liveContainer,
      });
      expect(concurrentSame).toBeNull();
      expect(concurrentOther).toBeNull();

      // Mutate live scene mid-import: swap entire reactor to Dual-Chamber H-Cell & dispose old Air-Cathode
      liveContainer.clear();
      air.dispose();
      liveContainer.add(hcell.group);

      const disposalsBeforeResolve = geoDisposeSpy.mock.calls.length;
      const matDisposalsBeforeResolve = matDisposeSpy.mock.calls.length;

      // Resolve delayed exporter chunk now
      if (format === 'stl') deferredStl.resolve(realStlMod);
      else deferredObj.resolve(realObjMod);

      const result = await started!.promise;
      expect(result.status).toBe('exported');
      expect(controller.isInFlight()).toBe(false);
      expect(errors).toEqual([]);
      expect(downloads).toHaveLength(1);
      expect(downloads[0].filename).toBe(`mfc-lab-air-cathode-mfc.${format}`);

      // Verify exported artifact is strictly the pre-switch Air-Cathode geometry (12 triangles, 20 u/m),
      // NOT the post-switch H-Cell geometry (2 boxes + cylinder = 72 triangles, 18 u/m)!
      if (format === 'stl') {
        const parsed = parseBinaryStl(downloads[0].data as ArrayBuffer);
        expect(parsed.triangleCount).toBe(12);
        expect(parsed.header).toContain('scale=20u/m');
        const sizeMm = parsed.bounds.getSize(new THREE.Vector3());
        expect(sizeMm.x).toBeCloseTo(1.1 * 50, 2);
        expect(sizeMm.y).toBeCloseTo(1.5 * 50, 2);
      } else {
        const parsed = parseObj(downloads[0].data as string);
        expect(parsed.totalFaces).toBe(12);
        expect(parsed.comments.join('\n')).toContain('air_cathode_mfc_reactor');
        expect(parsed.objects.map((o) => o.name)).toContain('air_cathode_chamber_body');
        expect(parsed.objects.map((o) => o.name)).not.toContain('hcell_anode_chamber');
      }

      // Temporary cloned geometry + export material were disposed in finally
      expect(geoDisposeSpy.mock.calls.length).toBeGreaterThan(disposalsBeforeResolve);
      expect(matDisposeSpy.mock.calls.length).toBeGreaterThan(matDisposalsBeforeResolve);

      geoDisposeSpy.mockRestore();
      matDisposeSpy.mockRestore();
      hcell.dispose();
    }
  });

  it('freezes cutaway/exploded canonical-remount STL & OBJ geometry before delayed import and honors concurrent locking', async () => {
    const realStlMod: StlExporterModule = await import(
      'three/examples/jsm/exporters/STLExporter.js'
    );
    const realObjMod: ObjExporterModule = await import(
      'three/examples/jsm/exporters/OBJExporter.js'
    );

    for (const format of ['stl', 'obj'] as const) {
      const hcell = buildDistinctTopologyHardwareGroup('dual-chamber-hcell');
      const air = buildDistinctTopologyHardwareGroup('air-cathode-mfc');
      const canonicalMount = new THREE.Group();
      canonicalMount.name = 'canonical_hardware_export_mount';
      canonicalMount.add(hcell.group);

      const controller = createHardwareExportController();
      const exportId = controller.beginCanonicalRemountExport();
      expect(exportId).not.toBeNull();
      expect(controller.isInFlight()).toBe(true);
      // Concurrent export clicks rejected while canonical remount is in flight
      expect(controller.beginCanonicalRemountExport()).toBeNull();
      expect(
        controller.startAssembledExport({
          format,
          topology: 'air-cathode-mfc',
          root: air.group,
        })
      ).toBeNull();

      const deferredStl = createDeferred<StlExporterModule>();
      const deferredObj = createDeferred<ObjExporterModule>();
      const downloads: Array<{ filename: string; data: string | BlobPart }> = [];
      let settledId: number | null = null;

      const exportPromise = controller.runCanonicalRemountExport({
        exportId: exportId!,
        format,
        topology: 'dual-chamber-hcell',
        filename: `mfc-lab-dual-chamber-hcell.${format}`,
        sceneUnitsPerMeter: DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M,
        group: canonicalMount,
        units: 'mm',
        options: {
          loadStlExporter: () => deferredStl.promise,
          loadObjExporter: () => deferredObj.promise,
          downloadHandler: (filename, data) => downloads.push({ filename, data }),
        },
        onSettled: (id) => {
          settledId = id;
        },
      });

      // Mutate/clear canonical mount mid-import to prove geometry was ALREADY frozen before await!
      canonicalMount.clear();
      hcell.dispose();
      canonicalMount.add(air.group);

      if (format === 'stl') deferredStl.resolve(realStlMod);
      else deferredObj.resolve(realObjMod);

      const result = await exportPromise;
      expect(result.status).toBe('exported');
      expect(settledId).toBe(exportId);
      expect(controller.isInFlight()).toBe(false);
      expect(downloads).toHaveLength(1);
      expect(downloads[0].filename).toBe(`mfc-lab-dual-chamber-hcell.${format}`);

      if (format === 'stl') {
        const parsed = parseBinaryStl(downloads[0].data as ArrayBuffer);
        expect(parsed.header).toContain('scale=18u/m');
        expect(parsed.triangleCount).toBeGreaterThan(24);
      } else {
        const parsed = parseObj(downloads[0].data as string);
        expect(parsed.comments.join('\n')).toContain('dual_chamber_hcell_reactor');
        expect(parsed.objects.map((o) => o.name)).toContain('hcell_anode_chamber');
        expect(parsed.objects.map((o) => o.name)).not.toContain('air_cathode_chamber_body');
      }

      air.dispose();
    }

    // React StrictMode double-effect invocation safety: superseded first mount cleans up without
    // unlocking or cancelling the active second effect invocation.
    const hcellStrict = buildDistinctTopologyHardwareGroup('dual-chamber-hcell');
    const strictController = createHardwareExportController();
    const strictId = strictController.beginCanonicalRemountExport();
    expect(strictId).not.toBeNull();
    const deferredFirst = createDeferred<StlExporterModule>();
    const deferredSecond = createDeferred<StlExporterModule>();
    const strictDownloads: string[] = [];
    let firstActive = true;
    let settledCount = 0;

    const firstRun = strictController.runCanonicalRemountExport({
      exportId: strictId!,
      format: 'stl',
      topology: 'dual-chamber-hcell',
      filename: 'mfc-lab-dual-chamber-hcell.stl',
      sceneUnitsPerMeter: DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M,
      group: hcellStrict.group,
      options: {
        loadStlExporter: () => deferredFirst.promise,
        downloadHandler: (filename) => strictDownloads.push(filename),
      },
      isActive: () => firstActive,
      onSettled: () => {
        settledCount++;
      },
    });
    firstActive = false; // Simulate StrictMode cleanup
    const secondRun = strictController.runCanonicalRemountExport({
      exportId: strictId!,
      format: 'stl',
      topology: 'dual-chamber-hcell',
      filename: 'mfc-lab-dual-chamber-hcell.stl',
      sceneUnitsPerMeter: DUAL_CHAMBER_SCENE_SCALE_UNITS_PER_M,
      group: hcellStrict.group,
      options: {
        loadStlExporter: () => deferredSecond.promise,
        downloadHandler: (filename) => strictDownloads.push(filename),
      },
      isActive: () => true,
      onSettled: () => {
        settledCount++;
      },
    });

    deferredFirst.resolve(realStlMod);
    const firstRes = await firstRun;
    expect(firstRes.status).toBe('cancelled');
    expect(strictController.isInFlight()).toBe(true);
    expect(settledCount).toBe(0);

    deferredSecond.resolve(realStlMod);
    const secondRes = await secondRun;
    expect(secondRes.status).toBe('exported');
    expect(strictController.isInFlight()).toBe(false);
    expect(settledCount).toBe(1);
    expect(strictDownloads).toEqual(['mfc-lab-dual-chamber-hcell.stl']);
    hcellStrict.dispose();
  });

  it('freezes geometry before dynamic import inside serializeHardwareToSTL / serializeHardwareToOBJ and disposes resources on import failure', async () => {
    const air = buildDistinctTopologyHardwareGroup('air-cathode-mfc');
    const deferredStl = createDeferred<StlExporterModule>();
    const deferredObj = createDeferred<ObjExporterModule>();
    const geoDisposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const matDisposeSpy = vi.spyOn(THREE.MeshBasicMaterial.prototype, 'dispose');

    const stlPromise = serializeHardwareToSTL(air.group, {
      units: 'mm',
      loadStlExporter: () => deferredStl.promise,
    });
    const objPromise = serializeHardwareToOBJ(air.group, {
      units: 'mm',
      loadObjExporter: () => deferredObj.promise,
    });

    // Destroy live scene right after calling serialize before dynamic import settles
    air.group.clear();
    air.dispose();

    const disposalsBeforeFail = geoDisposeSpy.mock.calls.length;
    const matDisposalsBeforeFail = matDisposeSpy.mock.calls.length;

    deferredStl.reject(new Error('Simulated STL chunk load failure'));
    deferredObj.reject(new Error('Simulated OBJ chunk load failure'));

    await expect(stlPromise).rejects.toThrow('Simulated STL chunk load failure');
    await expect(objPromise).rejects.toThrow('Simulated OBJ chunk load failure');

    // Temporary geometries + materials MUST still be disposed in finally on failure
    expect(geoDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(disposalsBeforeFail + 2);
    expect(matDisposeSpy.mock.calls.length).toBeGreaterThanOrEqual(matDisposalsBeforeFail + 2);

    geoDisposeSpy.mockRestore();
    matDisposeSpy.mockRestore();
  });

  it('surfaces actionable localized EN/PL errors on exporter import failure, rejects topology mismatch, and releases lock for retry', async () => {
    const air = buildDistinctTopologyHardwareGroup('air-cathode-mfc');
    const hcell = buildDistinctTopologyHardwareGroup('dual-chamber-hcell');
    const controller = createHardwareExportController();
    const errors: Array<{ format: string; detail: string }> = [];

    // 1. Cross-topology mismatch is rejected immediately before download
    const mismatch = controller.startAssembledExport({
      format: 'stl',
      topology: 'air-cathode-mfc',
      root: hcell.group,
      onError: (format, detail) => errors.push({ format, detail }),
    });
    expect(mismatch).not.toBeNull();
    const mismatchRes = await mismatch!.promise;
    expect(mismatchRes.status).toBe('error');
    expect(controller.isInFlight()).toBe(false);
    expect(errors).toHaveLength(1);
    expect(errors[0].detail).toContain('topology mismatch');

    // 2. Async exporter import failure invokes onError & unlocks cleanly for retry
    const failed = controller.startAssembledExport({
      format: 'obj',
      topology: 'air-cathode-mfc',
      root: air.group,
      options: {
        loadObjExporter: () => Promise.reject(new Error('Network offline while fetching OBJExporter')),
      },
      onError: (format, detail) => errors.push({ format, detail }),
    });
    expect(failed).not.toBeNull();
    const failedRes = await failed!.promise;
    expect(failedRes.status).toBe('error');
    expect(controller.isInFlight()).toBe(false);
    expect(errors).toHaveLength(2);
    expect(errors[1].format).toBe('obj');
    expect(errors[1].detail).toContain('OBJExporter');

    // 3. Actionable localized EN/PL error banner markup
    for (const locale of ['en', 'pl'] as const) {
      const stlErrHtml = renderToStaticMarkup(
        ExportErrorBanner({
          error: { format: 'stl', reason: 'export_failed', detail: 'ChunkLoadError' },
          locale,
          onRetry: () => {},
          onDismiss: () => {},
        })
      );
      expect(stlErrHtml).toContain('role="alert"');
      expect(stlErrHtml).toContain('data-testid="scene-export-error"');
      expect(stlErrHtml).toContain('data-testid="scene-export-retry-btn"');
      expect(stlErrHtml).toContain('data-testid="scene-export-dismiss-btn"');
      expect(stlErrHtml).toContain(SCENE_COPY[locale].exportErrorStl);
      expect(stlErrHtml).toContain(SCENE_COPY[locale].exportRetryBtn);

      const objErrHtml = renderToStaticMarkup(
        ExportErrorBanner({
          error: { format: 'obj', reason: 'export_failed', detail: 'ChunkLoadError' },
          locale,
          onRetry: () => {},
          onDismiss: () => {},
        })
      );
      expect(objErrHtml).toContain(SCENE_COPY[locale].exportErrorObj);

      const ctxErrHtml = renderToStaticMarkup(
        ExportErrorBanner({
          error: { format: 'stl', reason: 'context_lost', detail: 'WebGL lost' },
          locale,
          onDismiss: () => {},
        })
      );
      expect(ctxErrHtml).toContain(SCENE_COPY[locale].exportErrorContextLost);
      expect(ctxErrHtml).not.toContain('data-testid="scene-export-retry-btn"');
    }

    air.dispose();
    hcell.dispose();
  });
});

describe('Issue #53 — Honest nominal/clamped macro 3D scale bar across Air-Cathode & H-Cell in EN & PL', () => {
  it('marks un-clamped Air-Cathode and H-Cell macro layouts as exact physical scale', () => {
    const exactAirCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
      electrodeSpacingM: 0.02,
      geometry: { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.055 },
    };
    const exactHCellCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
      electrodeSpacingM: 0.04,
      geometry: { shape: 'rectangular' as const, widthM: 0.08, heightM: 0.08, depthM: 0.078 },
    };

    const airLayout = computeAirCathodeLayout(exactAirCfg, 'overview');
    const hcellLayout = computeDualChamberLayout(exactHCellCfg, 'overview');

    expect(airLayout.scaleStatus.isExactMetric).toBe(true);
    expect(airLayout.scaleStatus.isClamped).toBe(false);
    expect(airLayout.scaleStatus.isExploded).toBe(false);
    expect(airLayout.scaleStatus.clampedDimensions).toEqual([]);

    expect(hcellLayout.scaleStatus.isExactMetric).toBe(true);
    expect(hcellLayout.scaleStatus.isClamped).toBe(false);
    expect(hcellLayout.scaleStatus.isExploded).toBe(false);
    expect(hcellLayout.scaleStatus.clampedDimensions).toEqual([]);

    const cam = new THREE.PerspectiveCamera(39, 1280 / 720, 0.1, 100);
    cam.position.set(0, 0, 4.2);
    cam.lookAt(0, 0, 0);

    for (const [layout, cfg] of [
      [airLayout, exactAirCfg],
      [hcellLayout, exactHCellCfg],
    ] as const) {
      const metrics = computeScaleBarMetrics({
        camera: cam,
        controls: { target: new THREE.Vector3(0, 0, 0) },
        fallbackTargetVec: [0, 0, 0],
        viewportWidthPx: 1280,
        viewportHeightPx: 720,
        reactorScaleUnitsPerM: layout.scale,
        cameraPreset: 'overview',
        biofilmThicknessUm: 65,
        macroScaleStatus: layout.scaleStatus,
      });
      expect(metrics.available).toBe(true);
      expect(metrics.scaleMode).toBe('physical');

      const html = renderToStaticMarkup(
        DimensionScaleHud({
          metrics,
          anodeThicknessMm: cfg.anodeThicknessM * 1000,
          spacingCm: cfg.electrodeSpacingM * 100,
          biofilmThicknessUm: 65,
          biofilmCoverage: 0.65,
          locale: 'en',
          macroScaleStatus: layout.scaleStatus,
        })
      );
      expect(html).toContain('data-scale-mode="physical"');
      expect(html).toContain('data-scale-clamped="false"');
      expect(html).not.toContain('data-testid="scale-nominal-notice"');
    }
  });

  it('discloses nominal/clamped macro scale for extreme allowed dimensions (14 cm width & 0.19 mm carbon paper) on both topologies in EN & PL across zoom levels', () => {
    const camDistances = [1.2, 4.2, 8.5];

    const extremeCases = [
      {
        label: 'Air-Cathode 14 cm width',
        topology: 'air-cathode-mfc' as const,
        config: {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.01,
          geometry: { shape: 'rectangular' as const, widthM: 0.14, heightM: 0.075, depthM: 0.055 },
        },
        expectedClampedDim: 'chamberWidth' as const,
        expectedDirection: 'compressed' as const,
        expectedEnDimLabel: SCENE_COPY.en.scaleDimChamberWidth,
        expectedPlDimLabel: SCENE_COPY.pl.scaleDimChamberWidth,
        expectedLaEn: '10.0 mm',
        expectedLaPl: '10,0 mm',
      },
      {
        label: 'H-Cell 14 cm width',
        topology: 'dual-chamber-hcell' as const,
        config: {
          ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.01,
          geometry: { shape: 'rectangular' as const, widthM: 0.14, heightM: 0.08, depthM: 0.078 },
        },
        expectedClampedDim: 'chamberWidth' as const,
        expectedDirection: 'compressed' as const,
        expectedEnDimLabel: SCENE_COPY.en.scaleDimChamberWidth,
        expectedPlDimLabel: SCENE_COPY.pl.scaleDimChamberWidth,
        expectedLaEn: '10.0 mm',
        expectedLaPl: '10,0 mm',
      },
      {
        label: 'Air-Cathode 0.19 mm carbon paper',
        topology: 'air-cathode-mfc' as const,
        config: {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          geometry: { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.055 },
        },
        expectedClampedDim: 'anodeThickness' as const,
        expectedDirection: 'magnified' as const,
        expectedEnDimLabel: SCENE_COPY.en.scaleDimAnodeThickness,
        expectedPlDimLabel: SCENE_COPY.pl.scaleDimAnodeThickness,
        expectedLaEn: '0.19 mm',
        expectedLaPl: '0,19 mm',
      },
      {
        label: 'H-Cell 0.19 mm carbon paper',
        topology: 'dual-chamber-hcell' as const,
        config: {
          ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          geometry: { shape: 'rectangular' as const, widthM: 0.08, heightM: 0.08, depthM: 0.078 },
        },
        expectedClampedDim: 'anodeThickness' as const,
        expectedDirection: 'magnified' as const,
        expectedEnDimLabel: SCENE_COPY.en.scaleDimAnodeThickness,
        expectedPlDimLabel: SCENE_COPY.pl.scaleDimAnodeThickness,
        expectedLaEn: '0.19 mm',
        expectedLaPl: '0,19 mm',
      },
    ];

    for (const tc of extremeCases) {
      const layout =
        tc.topology === 'air-cathode-mfc'
          ? computeAirCathodeLayout(tc.config, 'overview')
          : computeDualChamberLayout(tc.config, 'overview');

      expect(layout.scaleStatus.isExactMetric, tc.label).toBe(false);
      expect(layout.scaleStatus.isClamped, tc.label).toBe(true);
      expect(layout.scaleStatus.clampedDimensions, tc.label).toContain(tc.expectedClampedDim);
      const dimDetail = layout.scaleStatus.dimensions.find((d) => d.key === tc.expectedClampedDim);
      expect(dimDetail?.direction, tc.label).toBe(tc.expectedDirection);

      for (const dist of camDistances) {
        const cam = new THREE.PerspectiveCamera(39, 1280 / 720, 0.05, 100);
        cam.position.set(0, 0, dist);
        cam.lookAt(0, 0, 0);

        for (const locale of ['en', 'pl'] as const) {
          const metrics = computeScaleBarMetrics({
            camera: cam,
            controls: { target: new THREE.Vector3(0, 0, 0) },
            fallbackTargetVec: [0, 0, 0],
            viewportWidthPx: 1280,
            viewportHeightPx: 720,
            reactorScaleUnitsPerM: layout.scale,
            cameraPreset: 'overview',
            biofilmThicknessUm: 65,
            locale,
            macroScaleStatus: layout.scaleStatus,
          });
          expect(metrics.available, `${tc.label} d=${dist}`).toBe(true);
          expect(metrics.scaleMode, `${tc.label} d=${dist}`).toBe('nominal');

          const html = renderToStaticMarkup(
            DimensionScaleHud({
              metrics,
              anodeThicknessMm: tc.config.anodeThicknessM * 1000,
              spacingCm: tc.config.electrodeSpacingM * 100,
              biofilmThicknessUm: 65,
              biofilmCoverage: 0.65,
              locale,
              macroScaleStatus: layout.scaleStatus,
            })
          );
          expect(html).toContain('data-scale-mode="nominal"');
          expect(html).not.toContain('data-scale-mode="physical"');
          expect(html).toContain('data-scale-clamped="true"');
          expect(html).toContain(`data-clamped-dimensions="${layout.scaleStatus.clampedDimensions.join(',')}"`);
          expect(html).toContain('data-testid="scale-nominal-tag"');
          expect(html).toContain('data-testid="scale-nominal-notice"');
          expect(html).toContain(SCENE_COPY[locale].scaleNominalTag);
          expect(html).toContain(
            locale === 'pl' ? tc.expectedPlDimLabel : tc.expectedEnDimLabel
          );
          expect(html).toContain(locale === 'pl' ? tc.expectedLaPl : tc.expectedLaEn);
          expect(html).toContain(SCENE_COPY[locale].scaleNominalAria);
        }
      }
    }

    // Exploded view on otherwise exact-metric geometry also discloses nominal (exploded) scale
    const exactFeltAir = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    };
    const explodedLayout = computeAirCathodeLayout(exactFeltAir, 'exploded');
    expect(explodedLayout.scaleStatus.isClamped).toBe(false);
    expect(explodedLayout.scaleStatus.isExploded).toBe(true);
    expect(explodedLayout.scaleStatus.isExactMetric).toBe(false);

    for (const locale of ['en', 'pl'] as const) {
      const explodedHtml = renderToStaticMarkup(
        DimensionScaleHud({
          metrics: {
            available: true,
            label: '2 cm',
            barWidthPx: 80,
            physicalLengthM: 0.02,
            isMicro: false,
            scaleMode: 'nominal',
            macroScaleStatus: explodedLayout.scaleStatus,
          },
          anodeThicknessMm: 10,
          spacingCm: 2.0,
          biofilmThicknessUm: 65,
          biofilmCoverage: 0.65,
          locale,
          macroScaleStatus: explodedLayout.scaleStatus,
        })
      );
      expect(explodedHtml).toContain('data-scale-mode="nominal"');
      expect(explodedHtml).toContain(SCENE_COPY[locale].scaleNominalExplodedTag);
      expect(explodedHtml).toContain(SCENE_COPY[locale].scaleNominalExplodedNotice);
    }
  });
});

describe('Polish decimal formatting parity in l2Colormaps', () => {
  it('formats all L2 colormap fields with Polish comma decimals in pl and dot decimals in en', () => {
    const cfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
    };
    const snap = buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
    expect(snap.l2Profile).not.toBeNull();
    const profile = snap.l2Profile!;

    const o2Pl = extractL2FieldMeta(profile, 'oxygen', 'pl');
    const o2En = extractL2FieldMeta(profile, 'oxygen', 'en');
    expect(o2Pl.formatValue(0)).toBe('0,00');
    expect(o2Pl.formatValue(1)).toBe('1,00');
    expect(o2Pl.formatValue(0.0045)).toBe('4,5e-3');
    expect(o2En.formatValue(0)).toBe('0.00');
    expect(o2En.formatValue(1)).toBe('1.00');
    expect(o2En.formatValue(0.0045)).toBe('4.5e-3');
    // Locale override argument works on the returned formatter too
    expect(o2En.formatValue(1.25, 'pl')).toBe('1,25');

    const curPl = extractL2FieldMeta(profile, 'current', 'pl');
    expect(curPl.formatValue(42.3)).toBe('42,3');
    expect(curPl.formatValue(142.3)).toBe('142');
    expect(curPl.formatValue(42.3, 'en')).toBe('42.3');

    const phiSPl = extractL2FieldMeta(profile, 'phi_s', 'pl');
    expect(phiSPl.formatValue(-312.4)).toBe('-312,4');
    expect(phiSPl.formatValue(-312.4, 'en')).toBe('-312.4');

    const phiLPl = extractL2FieldMeta(profile, 'phi_l', 'pl');
    expect(phiLPl.formatValue(-1.25)).toBe('-1,25');
    expect(phiLPl.formatValue(-1.25, 'en')).toBe('-1.25');

    const subPl = extractL2FieldMeta(profile, 'substrate', 'pl');
    expect(subPl.formatValue(980.4)).toBe('980');
    expect(subPl.formatValue(Number.NaN)).toBe('—');

    // Actual computed L2 profile extrema in PL must never contain dot decimals
    for (const field of ['substrate', 'oxygen', 'current', 'phi_s', 'phi_l'] as const) {
      const metaPl = extractL2FieldMeta(profile, field, 'pl');
      expect(metaPl.formatValue(metaPl.min)).not.toMatch(/\d\.\d/);
      expect(metaPl.formatValue(metaPl.max)).not.toMatch(/\d\.\d/);
    }
  });
});

describe('Iteration 2026-12-31 regressions (#64 Part C, #63/#60, #61)', () => {
  it('#64 Part C: uses plain localized PL/EN graphics quality labels instead of technical abbreviations', () => {
    expect(SCENE_COPY.pl.qualityAuto).toBe('Automatyczna');
    expect(SCENE_COPY.pl.qualityHigh).toBe('Wysoka');
    expect(SCENE_COPY.pl.qualityBalanced).toBe('Średnia');
    expect(SCENE_COPY.pl.qualityEco).toBe('Oszczędna');

    expect(SCENE_COPY.en.qualityAuto).toBe('Automatic');
    expect(SCENE_COPY.en.qualityHigh).toBe('High');
    expect(SCENE_COPY.en.qualityBalanced).toBe('Medium');
    expect(SCENE_COPY.en.qualityEco).toBe('Eco');
  });

  it('#61: resolves bare carbon felt and cross-role bare cathodes to authentic material PBR (never fake catalyst ink)', () => {
    expect(resolveCathodeVisualKind('bare-carbon-felt', 'carbon')).toBe('felt');
    expect(resolveCathodeVisualKind('bare-carbon-paper', 'carbon')).toBe('paper');
    expect(resolveCathodeVisualKind('bare-graphite-plate', 'carbon')).toBe('planar');
    expect(resolveCathodeVisualKind('bare-carbon-foam', 'carbon')).toBe('foam-carbon');
    expect(resolveCathodeVisualKind('bare-biochar-cathode', 'carbon')).toBe('granular');
    expect(resolveCathodeVisualKind('bare-nickel-foam', 'bare_metal')).toBe('foam-metal');
    expect(resolveCathodeVisualKind('plain-carbon', 'carbon')).toBe('cloth');
    expect(resolveCathodeVisualKind('stainless-cathode', 'bare_metal')).toBe('stainless-mesh');
    expect(resolveCathodeVisualKind('pt-c', 'pgm')).toBe('cathode-catalyst');
  });

  it('#64 Part C: normalizes legacy biofilm mode to static and gates 2D flow animations by current & physical liquid flow (batch vs continuous)', () => {
    const batchActiveCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      flowRateM3PerS: 0,
      externalResistanceOhm: 150,
    };
    const batchActiveSnap = buildSnapshot(
      createDevelopedReferenceState(batchActiveCfg),
      batchActiveCfg,
      'reference'
    );

    const legacyBiofilmHtml = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: batchActiveCfg,
        snapshot: batchActiveSnap,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: () => {},
        t: dictionaries.pl,
        visualMode: 'biofilm',
      })
    );
    expect(legacyBiofilmHtml).toContain('data-visual-mode="static"');
    expect(legacyBiofilmHtml).toContain('data-flow-electrons="false"');
    expect(legacyBiofilmHtml).toContain('data-flow-liquid="false"');
    expect(legacyBiofilmHtml).not.toContain('fallback-2d-flow-dash');

    const batchFlowHtml = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: batchActiveCfg,
        snapshot: batchActiveSnap,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: () => {},
        t: dictionaries.en,
        visualMode: 'flow',
      })
    );
    expect(batchFlowHtml).toContain('data-visual-mode="flow"');
    expect(batchFlowHtml).toContain('data-flow-electrons="true"');
    expect(batchFlowHtml).toContain('data-flow-liquid="false"');

    const ocvContinuousCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      flowRateM3PerS: 1e-8,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const ocvContinuousSnap = buildSnapshot(
      createDevelopedReferenceState(ocvContinuousCfg),
      ocvContinuousCfg,
      'reference'
    );
    const ocvContinuousHtml = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: ocvContinuousCfg,
        snapshot: ocvContinuousSnap,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: () => {},
        t: dictionaries.en,
        visualMode: 'flow',
      })
    );
    expect(ocvContinuousHtml).toContain('data-flow-electrons="false"');
    expect(ocvContinuousHtml).toContain('data-flow-ions="false"');
    expect(ocvContinuousHtml).toContain('data-flow-liquid="true"');
    expect(ocvContinuousHtml).not.toContain('fallback-2d-flow-dash"');
  });

  it('#63/#60: formats millimetre-scale spacing accurately (<10 mm in mm, never rounded 0.3 cm) in DimensionScaleHud', () => {
    const htmlPl = renderToStaticMarkup(
      DimensionScaleHud({
        metrics: {
          available: true,
          label: '1 cm',
          barWidthPx: 80,
          physicalLengthM: 0.01,
          isMicro: false,
          isSchematicMicro: false,
        },
        anodeThicknessMm: 6.4,
        spacingCm: 0.25, // 2.5 mm Ahn & Logan 2013 SEA gap
        biofilmThicknessUm: 65,
        biofilmCoverage: 0.65,
        locale: 'pl',
      })
    );
    expect(htmlPl).toContain('2,5 mm');
    expect(htmlPl).not.toContain('0,3 cm');
  });

  it('#64 Part C: StudioTopBarHud replaces 4 persistent quality buttons with compact popover and hides L2-only chip in L1 unless explicitly requested', () => {
    // 1. Default closed state in L1 (PL): single compact menu trigger, NO persistent 4-button strip, NO L2-only badge
    const closedL1Pl = renderToStaticMarkup(
      createElement(StudioTopBarHud, {
        fidelity: 'L1',
        fidelityBadgeText: 'Referencja na żywo · L1 Sprzężony',
        hasL2Profile: false,
        syncStatus: 'ready',
        syncError: null,
        needsWorkerRestart: false,
        exportError: null,
        onDismissExportError: () => {},
        activePref: 'auto',
        effectiveQuality: 'high',
        onQualityChange: () => {},
        locale: 'pl',
      })
    );
    expect(closedL1Pl).toContain('data-testid="graphics-quality-menu-btn"');
    expect(closedL1Pl).toContain(SCENE_COPY.pl.qualityMenuBtnLabel);
    expect(closedL1Pl).not.toContain('data-testid="graphics-quality-menu"');
    expect(closedL1Pl).not.toContain('data-testid="l2-field-unavailable-chip"');
    expect(closedL1Pl).not.toContain('Pole 1D: tylko L2');
    expect(closedL1Pl).not.toContain('data-testid="l2-field-unavailable-notice"');

    // 2. Open popover in L1 (PL & EN): plain quality labels + 1D field item (explanation hidden until clicked)
    for (const locale of ['pl', 'en'] as const) {
      const openUnclicked = renderToStaticMarkup(
        createElement(StudioTopBarHud, {
          fidelity: 'L1',
          fidelityBadgeText: 'Live Reference · L1',
          hasL2Profile: false,
          syncStatus: 'ready',
          syncError: null,
          needsWorkerRestart: false,
          exportError: null,
          onDismissExportError: () => {},
          activePref: 'auto',
          effectiveQuality: 'balanced',
          onQualityChange: () => {},
          locale,
          defaultMenuOpen: true,
        })
      );
      expect(openUnclicked).toContain('data-testid="graphics-quality-menu"');
      expect(openUnclicked).toContain('data-testid="graphics-quality-option-auto"');
      expect(openUnclicked).toContain('data-testid="graphics-quality-option-high"');
      expect(openUnclicked).toContain('data-testid="graphics-quality-option-balanced"');
      expect(openUnclicked).toContain('data-testid="graphics-quality-option-eco"');
      expect(openUnclicked).toContain(SCENE_COPY[locale].qualityAuto);
      expect(openUnclicked).toContain(SCENE_COPY[locale].qualityHigh);
      expect(openUnclicked).toContain(SCENE_COPY[locale].qualityBalanced);
      expect(openUnclicked).toContain(SCENE_COPY[locale].qualityEco);
      expect(openUnclicked).toContain('data-testid="l2-field-unavailable-trigger"');
      expect(openUnclicked).not.toContain('data-testid="l2-field-unavailable-notice"');

      // Explicit click reveals concise localized explanation without fabricating 1D field
      const openClicked = renderToStaticMarkup(
        createElement(StudioTopBarHud, {
          fidelity: 'L0',
          fidelityBadgeText: 'Live Reference · L0',
          hasL2Profile: false,
          syncStatus: 'ready',
          syncError: null,
          needsWorkerRestart: false,
          exportError: null,
          onDismissExportError: () => {},
          activePref: 'eco',
          effectiveQuality: 'eco',
          onQualityChange: () => {},
          locale,
          defaultMenuOpen: true,
          defaultShowL2UnavailableNotice: true,
        })
      );
      expect(openClicked).toContain('data-testid="l2-field-unavailable-notice"');
      expect(openClicked).toContain(SCENE_COPY[locale].l2UnavailableActionNotice);
    }

    // 3. L2 actively computing shows honest computing status chip (never L0/L1 unavailable trigger)
    const computingL2 = renderToStaticMarkup(
      createElement(StudioTopBarHud, {
        fidelity: 'L2',
        fidelityBadgeText: 'Live Reference · L2',
        hasL2Profile: false,
        syncStatus: 'updating',
        syncError: null,
        needsWorkerRestart: false,
        exportError: null,
        onDismissExportError: () => {},
        activePref: 'auto',
        effectiveQuality: 'high',
        onQualityChange: () => {},
        locale: 'en',
        defaultMenuOpen: true,
      })
    );
    expect(computingL2).toContain('data-testid="l2-field-computing-chip"');
    expect(computingL2).not.toContain('data-testid="l2-field-unavailable-trigger"');
  });

  it('#64 Part C: normalizeVisualMode and resolveFlowVisualActivity enforce 2 modes, legacy migration, and zero-current/batch gating', () => {
    expect(SCENE_VISUAL_MODES).toEqual(['static', 'flow']);
    expect(normalizeVisualMode('static')).toBe('static');
    expect(normalizeVisualMode('flow')).toBe('flow');
    expect(normalizeVisualMode('biofilm')).toBe('static');
    expect(normalizeVisualMode(undefined)).toBe('flow');
    expect(normalizeVisualMode('unknown-legacy', 'static')).toBe('static');

    const baseContinuousActive = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      flowRateM3PerS: 2e-8,
      externalResistanceOhm: 150,
    };
    const activeSnap = buildSnapshot(
      createDevelopedReferenceState(baseContinuousActive),
      baseContinuousActive,
      'reference'
    );

    // Static & legacy 'biofilm': ZERO animation regardless of current or liquid flow
    for (const mode of ['static', 'biofilm'] as const) {
      const act = resolveFlowVisualActivity(baseContinuousActive, activeSnap, mode);
      expect(act.visualMode).toBe('static');
      expect(act.electronPulses).toBe(false);
      expect(act.ionTransport).toBe(false);
      expect(act.liquidFlow).toBe(false);
      expect(act.ambientOxygenPlumes).toBe(false);
      expect(act.oxygenCrossover).toBe(false);
      expect(act.cathodeAerationBubbles).toBe(false);
      expect(act.hasAnyActiveAnimation).toBe(false);
    }

    // Flow + continuous + active current: electrons, ions, liquid all active
    const contFlow = resolveFlowVisualActivity(baseContinuousActive, activeSnap, 'flow');
    expect(contFlow.electronPulses).toBe(true);
    expect(contFlow.ionTransport).toBe(true);
    expect(contFlow.liquidFlow).toBe(true);
    expect(contFlow.hasAnyActiveAnimation).toBe(true);

    // Flow + batch (Q = 0) + active current: electrons/ions ON, liquid tracers strictly OFF
    const batchCfg = { ...baseContinuousActive, flowRateM3PerS: 0 };
    const batchFlow = resolveFlowVisualActivity(batchCfg, activeSnap, 'flow');
    expect(batchFlow.electronPulses).toBe(true);
    expect(batchFlow.ionTransport).toBe(true);
    expect(batchFlow.liquidFlow).toBe(false);

    // Flow + batch (Q = 0) + OCV (I = 0) + L0 (zero O2 crossover): zero idle continuous animation
    const l0OcvBatchCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0' as const,
      flowRateM3PerS: 0,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const l0OcvSnap = buildSnapshot(
      createDevelopedReferenceState(l0OcvBatchCfg),
      l0OcvBatchCfg,
      'reference'
    );
    const l0Idle = resolveFlowVisualActivity(l0OcvBatchCfg, l0OcvSnap, 'flow');
    expect(l0Idle.electronPulses).toBe(false);
    expect(l0Idle.ionTransport).toBe(false);
    expect(l0Idle.liquidFlow).toBe(false);
    expect(l0Idle.hasAnyActiveAnimation).toBe(false);
  });

  it('#63/#60: highlights all 5 geometry dimensions accurately in 3D & 2D across rectangular/cylindrical, both topologies, both gap conventions, and discloses visual clamping', () => {
    // 1. Reproduce Issue #63 owner fixture: 7.5 x 7.5 x 5.5 cm, d = 8 mm, L_a = 6.4 mm
    const ownerCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      electrodeSpacingM: 0.008,
      geometry: { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.055 },
    };
    const ownerSnap = buildSnapshot(createDevelopedReferenceState(ownerCfg), ownerCfg, 'reference');
    const ownerLayout = computeAirCathodeLayout(ownerCfg, 'overview');

    const depthDescPl = resolveHighlightedDimensionDescriptor(
      ownerCfg,
      'depth',
      'pl',
      ownerLayout.scaleStatus
    );
    const spacingDescPl = resolveHighlightedDimensionDescriptor(
      ownerCfg,
      'spacing',
      'pl',
      ownerLayout.scaleStatus
    );
    const thickDescPl = resolveHighlightedDimensionDescriptor(
      ownerCfg,
      'anodeThickness',
      'pl',
      ownerLayout.scaleStatus
    );

    expect(depthDescPl.shortValue).toBe('5,5 cm');
    expect(depthDescPl.formattedValue).toBe('5,5 cm (55 mm)');
    expect(spacingDescPl.shortValue).toBe('8,0 mm');
    expect(thickDescPl.shortValue).toBe('6,4 mm');

    // Verify 3D spans strictly distinguish wall-to-wall chamber depth, active-surface gap, and anode thickness
    const depthGeom = computeDimensionHighlight3DGeometry(ownerCfg, 'depth');
    const spacingGeom = computeDimensionHighlight3DGeometry(ownerCfg, 'spacing');
    const thickGeom = computeDimensionHighlight3DGeometry(ownerCfg, 'anodeThickness');
    expect(depthGeom.end[0] - depthGeom.start[0]).toBeCloseTo(ownerLayout.chamberLenX, 5);
    expect(thickGeom.end[0] - thickGeom.start[0]).toBeCloseTo(ownerLayout.anodeHalfX * 2, 5);
    expect(spacingGeom.start[0]).toBeCloseTo(ownerLayout.anodeX + ownerLayout.anodeHalfX, 5);
    expect(spacingGeom.end[0] - spacingGeom.start[0]).toBeLessThan(depthGeom.end[0] - depthGeom.start[0]);

    // 2. Reproduce Issue #60 Ahn & Logan 2013 SEA 2.5 mm gap -> exact 2.5 mm + explicit 3D clamping disclosure
    const sea25Cfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      electrodeSpacingM: 0.0025,
    };
    const seaLayout = computeAirCathodeLayout(sea25Cfg, 'overview');
    const seaHudPl = renderToStaticMarkup(
      createElement(DimensionHighlightHud, {
        config: sea25Cfg,
        highlightedDimension: 'spacing',
        locale: 'pl',
        macroScaleStatus: seaLayout.scaleStatus,
      })
    );
    expect(seaHudPl).toContain('data-testid="dimension-highlight-hud"');
    expect(seaHudPl).toContain('data-highlighted-dimension="spacing"');
    expect(seaHudPl).toContain('data-dimension-clamped="true"');
    expect(seaHudPl).toContain('2,5 mm');
    expect(seaHudPl).toContain('data-testid="dimension-highlight-clamp-notice"');

    // 3. Reproduce Issue #64 asymmetric 35 x 14 x 2 cm chamber -> clamped width/height/depth disclosed
    const asymCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      geometry: { shape: 'rectangular' as const, widthM: 0.35, heightM: 0.14, depthM: 0.02 },
    };
    const asymLayout = computeAirCathodeLayout(asymCfg, 'overview');
    const asymWidthEn = resolveHighlightedDimensionDescriptor(
      asymCfg,
      'width',
      'en',
      asymLayout.scaleStatus
    );
    expect(asymWidthEn.formattedValue).toBe('35.0 cm (350 mm)');
    expect(asymWidthEn.isClampedIn3D).toBe(true);
    expect(asymWidthEn.clampDisclosure).toContain('35.0 cm');

    // 4. Cylindrical chamber clarifies width = diameter (⌀)
    const cylCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      geometry: { shape: 'cylindrical' as const, widthM: 0.08, heightM: 0.12, depthM: 0.08 },
    };
    const cylWidthEn = resolveHighlightedDimensionDescriptor(cylCfg, 'width', 'en');
    expect(cylWidthEn.axis).toBe('D');
    expect(cylWidthEn.isCylindrical).toBe(true);
    expect(cylWidthEn.title).toContain('diameter');
    expect(cylWidthEn.shortValue).toBe('8.0 cm');

    // 5. fixed_chamber_depth: tight 2.0 mm gap (no silent 3 mm floor!) AND overlap detection
    const fixedTightCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      gapConvention: 'fixed_chamber_depth' as const,
      anodeThicknessM: 0.01,
      geometry: { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.012 },
    };
    const fixedTightDesc = resolveHighlightedDimensionDescriptor(fixedTightCfg, 'spacing', 'en');
    expect(fixedTightDesc.isOverlapping).toBe(false);
    expect(fixedTightDesc.shortValue).toBe('2.0 mm');

    const fixedOverlapCfg = {
      ...fixedTightCfg,
      geometry: { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.008 },
    };
    const fixedOverlapDesc = resolveHighlightedDimensionDescriptor(fixedOverlapCfg, 'spacing', 'en');
    expect(fixedOverlapDesc.isOverlapping).toBe(true);
    expect(fixedOverlapDesc.distinctionNote).toContain('overlap');

    // 6. Dual-Chamber H-Cell: depth spans strictly the anode chamber, and 2D highlights all 5 dims
    const hcellCfg = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
    const hcellSnap = buildSnapshot(createDevelopedReferenceState(hcellCfg), hcellCfg, 'reference');
    const hcellLayout = computeDualChamberLayout(hcellCfg, 'overview');
    const hcellDepthGeom = computeDimensionHighlight3DGeometry(hcellCfg, 'depth');
    expect(hcellDepthGeom.end[0] - hcellDepthGeom.start[0]).toBeCloseTo(
      hcellLayout.halfCellLenX,
      5
    );

    const allDims: readonly HighlightedDimension[] = [
      'width',
      'height',
      'depth',
      'spacing',
      'anodeThickness',
    ];
    for (const dim of allDims) {
      for (const [cfg, snap, dict] of [
        [ownerCfg, ownerSnap, dictionaries.pl],
        [hcellCfg, hcellSnap, dictionaries.en],
      ] as const) {
        const html = renderToStaticMarkup(
          createElement(Reactor2DFallback, {
            config: cfg,
            snapshot: snap,
            studioTheme: 'dark',
            selectedPart: null,
            onSelectPart: () => {},
            t: dict,
            highlightedDimension: dim,
          })
        );
        expect(html).toContain(`data-testid="fallback-2d-dimension-highlight"`);
        expect(html).toContain(`data-highlighted-dimension="${dim}"`);
        expect(html).toContain(`data-testid="fallback-2d-dimension-callout"`);
      }
    }
  });

  it('#61: renders bare carbon felt cathode in dual-felt H-Cell 2D fallback & detects bare cathodes without fake catalyst coating', () => {
    const bareFeltDraft = createCustomCathodeDraftFromBuiltIn('plain-carbon', 'Bare carbon felt');
    const bareFeltProfile = createCustomCathodeProfile({
      ...bareFeltDraft,
      supportMaterial: 'Carbon felt (uncoated)',
      chemistryClass: 'carbon',
      solverParameters: {
        ...bareFeltDraft.solverParameters,
        referenceLoadingMgPerCm2: {
          ...bareFeltDraft.solverParameters.referenceLoadingMgPerCm2,
          value: null,
          status: 'unknown',
        },
      },
    });

    expect(
      isBareCathodeMaterial(
        {
          id: 'bare-carbon-felt',
          chemistryClass: 'carbon',
          referenceLoadingMgPerCm2: { value: null },
        },
        null
      )
    ).toBe(true);
    expect(
      isBareCathodeMaterial(
        {
          id: 'pt-c',
          chemistryClass: 'pgm',
          referenceLoadingMgPerCm2: { value: 0.5 },
        },
        0.5
      )
    ).toBe(false);
    expect(resolveCathodeVisualKind(bareFeltProfile.profileId, 'carbon', 'Carbon felt')).toBe(
      'felt'
    );

    const dualFeltHCellCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      cathodeMaterialId: bareFeltProfile.profileId,
      customCathodeProfile: bareFeltProfile,
      catalystLoadingMgPerCm2: null,
    };
    const dualFeltSnap = buildSnapshot(
      createDevelopedReferenceState(dualFeltHCellCfg),
      dualFeltHCellCfg,
      'reference'
    );
    const html2d = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: dualFeltHCellCfg,
        snapshot: dualFeltSnap,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: () => {},
        t: dictionaries.pl,
      })
    );
    expect(html2d).toContain('data-testid="fallback-2d-cathode"');
    expect(html2d).toContain('data-cathode-visual-kind="felt"');
    expect(html2d).toContain('fill="url(#pat-2d-cathode-felt)"');
    expect(html2d).toContain('width="32"');
    expect(PART_EXPLANATIONS.pl.cathodeElectrode).toContain('filc');
    expect(PART_EXPLANATIONS.en.cathodeElectrode).toContain('carbon felt');
  });

  it('#64 Part C: OBJ/STL export propagates active clampedDimensions metadata and excludes 3D dimension highlight overlays', async () => {
    const root = new THREE.Group();
    root.name = 'air_cathode_mfc_reactor';
    root.userData = {
      reactorScaleUnitsPerM: AIR_CATHODE_SCENE_SCALE_UNITS_PER_M,
      clampedDimensions: ['chamberWidth', 'electrodeSpacing'],
    };
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial();
    const hardwareMesh = new THREE.Mesh(boxGeo, mat);
    hardwareMesh.name = 'chamber_body';
    root.add(hardwareMesh);

    const dimOverlay = new THREE.Group();
    dimOverlay.name = 'dimension_highlight_spacing';
    dimOverlay.userData = { excludeFromCadExport: true };
    const arrowGeo = new THREE.ConeGeometry(0.05, 0.1, 8);
    const arrowMesh = new THREE.Mesh(arrowGeo, mat);
    arrowMesh.name = 'dimension_arrow_tip';
    dimOverlay.add(arrowMesh);
    root.add(dimOverlay);

    const obj = await serializeHardwareToOBJ(root, { units: 'mm' });
    expect(obj.stats.isClamped).toBe(true);
    expect(obj.stats.clampedDimensions).toEqual(['chamberWidth', 'electrodeSpacing']);
    expect(obj.stats.meshCount).toBe(1);
    expect(obj.stats.skippedExcludedCount).toBe(1);
    expect(obj.data).toContain('# Clamped visual dimensions: chamberWidth, electrodeSpacing');
    expect(obj.data).not.toContain('dimension_arrow_tip');

    boxGeo.dispose();
    arrowGeo.dispose();
    mat.dispose();
  });

  it('Roadmap Audit #3: createDemandFramePump separates software 180 ms yield from RAF cadence, paces hardware tiers, gates hidden tabs, and cancels cleanly on unmount', () => {
    expect(SOFTWARE_FRAME_YIELD_MS).toBe(180);
    expect(resolveTargetFrameIntervalMs('high', false)).toBe(0);
    expect(resolveTargetFrameIntervalMs('balanced', false)).toBe(24);
    expect(resolveTargetFrameIntervalMs('eco', false)).toBe(33);
    expect(resolveTargetFrameIntervalMs('high', true)).toBe(180);

    // Visibility / tab-hide / context-loss gate
    expect(
      shouldInvalidateDemandScene({ contextLost: false, isTabVisible: true, isCanvasVisible: true })
    ).toBe(true);
    expect(
      shouldInvalidateDemandScene({ contextLost: false, isTabVisible: false, isCanvasVisible: true })
    ).toBe(false);
    expect(
      shouldInvalidateDemandScene({ contextLost: false, isTabVisible: true, isCanvasVisible: false })
    ).toBe(false);
    expect(
      shouldInvalidateDemandScene({ contextLost: true, isTabVisible: true, isCanvasVisible: true })
    ).toBe(false);

    // Deterministic fake RAF + fake setTimeout harness
    const simulate = (isSoftwareRenderer: boolean, targetIntervalMs: number, durationMs: number) => {
      let nextId = 1;
      const pendingRafs = new Map<number, FrameRequestCallback>();
      const pendingTimers = new Map<number, { due: number; cb: () => void }>();
      let draws = 0;

      const pump = createDemandFramePump({
        isSoftwareRenderer,
        targetIntervalMs,
        onDraw: () => {
          draws += 1;
        },
        requestAnimationFrame: (cb) => {
          const id = nextId++;
          pendingRafs.set(id, cb);
          return id;
        },
        cancelAnimationFrame: (id) => {
          pendingRafs.delete(id);
        },
        setTimeout: (cb, ms) => {
          const id = nextId++;
          pendingTimers.set(id, { due: now + ms, cb });
          return id;
        },
        clearTimeout: (id) => {
          pendingTimers.delete(id);
        },
      });

      let now = 0;
      const stepMs = 1000 / 60;
      while (now <= durationMs) {
        for (const [id, t] of [...pendingTimers.entries()]) {
          if (t.due <= now) {
            pendingTimers.delete(id);
            t.cb();
          }
        }
        const rafBatch = [...pendingRafs.entries()];
        pendingRafs.clear();
        for (const [, cb] of rafBatch) {
          cb(now);
        }
        now += stepMs;
      }

      const statsBeforeStop = pump.getStats();
      pump.stop();
      const pendingAfterStop = pendingRafs.size + pendingTimers.size;
      // Advance another 500 ms — must trigger ZERO post-stop draws
      const drawsAtStop = draws;
      for (const [, t] of [...pendingTimers.entries()]) t.cb();
      for (const [, cb] of [...pendingRafs.entries()]) cb(now + 200);

      return {
        statsBeforeStop,
        pendingAfterStop,
        postStopDraws: draws - drawsAtStop,
        activeAfterStop: pump.getStats().active,
      };
    };

    // 1. Software renderer over 1000 ms: sleeps 180 ms via timer between draws -> ~6 RAF callbacks & ~6 draws (ZERO 60 Hz spin!)
    const sw = simulate(true, SOFTWARE_FRAME_YIELD_MS, 1000);
    expect(sw.statsBeforeStop.submittedDraws).toBeGreaterThanOrEqual(5);
    expect(sw.statsBeforeStop.submittedDraws).toBeLessThanOrEqual(7);
    expect(sw.statsBeforeStop.rafCallbacks).toBe(sw.statsBeforeStop.submittedDraws);
    expect(sw.pendingAfterStop).toBe(0);
    expect(sw.postStopDraws).toBe(0);
    expect(sw.activeAfterStop).toBe(false);

    // 2. Hardware GPU 'high' (0 ms interval): submits every RAF (~60/s)
    const hwHigh = simulate(false, 0, 1000);
    expect(hwHigh.statsBeforeStop.submittedDraws).toBe(hwHigh.statsBeforeStop.rafCallbacks);
    expect(hwHigh.statsBeforeStop.submittedDraws).toBeGreaterThanOrEqual(58);
    expect(hwHigh.pendingAfterStop).toBe(0);
    expect(hwHigh.postStopDraws).toBe(0);

    // 3. Hardware GPU 'balanced' (24 ms interval): browser RAF ~60/s, submitted draws ~30/s
    const hwBal = simulate(false, 24, 1000);
    expect(hwBal.statsBeforeStop.rafCallbacks).toBeGreaterThanOrEqual(58);
    expect(hwBal.statsBeforeStop.submittedDraws).toBeLessThanOrEqual(35);
    expect(hwBal.statsBeforeStop.submittedDraws).toBeGreaterThanOrEqual(25);
    expect(hwBal.pendingAfterStop).toBe(0);
    expect(hwBal.postStopDraws).toBe(0);
  });
});
