import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Locale } from '../../i18n/types.ts';
import type {
  MacroClampedDimensionKey,
  MacroGeometryScaleStatus,
} from '../reactors/sharedHardware.tsx';
import { formatLocaleFixed, SCENE_COPY, type SceneCopyStrings } from '../sceneCopy.ts';
import type { CameraPreset } from '../types.ts';

export type ScaleBarMode = 'physical' | 'nominal' | 'schematic-micro';

export type ScaleBarUnavailableReason =
  | 'invalid_viewport'
  | 'degenerate_camera'
  | 'invalid_scale'
  | 'out_of_range';

export interface ScaleBarMetrics {
  readonly label: string;
  readonly barWidthPx: number;
  readonly isMicro: boolean;
  /** False when no accurate 1-2-5 physical scale bar fits cleanly (never clamps barWidthPx). */
  readonly available?: boolean;
  /** Exact physical length in meters represented by `barWidthPx` (null when unavailable). */
  readonly physicalLengthM?: number | null;
  /** Live projected CSS pixels per scene unit at the active view plane depth. */
  readonly pxPerSceneUnit?: number;
  /** Explicit flag separating schematic magnified micro-fields from physical reactor scale. */
  readonly isSchematicMicro?: boolean;
  /** Explicit scale honesty mode: 'physical' ONLY when un-clamped macro; 'nominal' when clamped/exploded; 'schematic-micro' in micro views (#53). */
  readonly scaleMode?: ScaleBarMode;
  /** Active macro layout clamp/distortion breakdown propagated from sharedHardware (#53). */
  readonly macroScaleStatus?: MacroGeometryScaleStatus;
  /** Diagnostic reason when `available === false`. */
  readonly unavailableReason?: ScaleBarUnavailableReason;
}

export interface DynamicScaleCandidate {
  readonly value: number;
  readonly exactPx: number;
  readonly barWidthPx: number;
}

export interface ScaleBarComputeInput {
  readonly camera: THREE.Camera;
  readonly controls?: unknown;
  readonly fallbackTargetVec: readonly [number, number, number];
  readonly viewportWidthPx: number;
  readonly viewportHeightPx: number;
  readonly reactorScaleUnitsPerM: number;
  readonly cameraPreset: CameraPreset;
  readonly biofilmThicknessUm: number;
  readonly locale?: Locale;
  /** Optional override when rendering a dedicated schematic micro-EET scene instead of reactor hardware. */
  readonly isSchematicMicroEet?: boolean;
  /** Active macro layout clamp/distortion status from computeAirCathodeLayout / computeDualChamberLayout (#53). */
  readonly macroScaleStatus?: MacroGeometryScaleStatus;
  /** Optional minimum/maximum pixel bounds for the bar (defaults preserve responsive 1-2-5 coverage). */
  readonly minBarPx?: number;
  readonly maxBarPx?: number;
}

export interface ScaleBarScratch {
  readonly target: THREE.Vector3;
  readonly camPos: THREE.Vector3;
  readonly camDir: THREE.Vector3;
  readonly toTarget: THREE.Vector3;
  readonly localMat: THREE.Matrix4;
  readonly worldMat: THREE.Matrix4;
}

export function createScaleBarScratch(): ScaleBarScratch {
  return {
    target: new THREE.Vector3(),
    camPos: new THREE.Vector3(),
    camDir: new THREE.Vector3(),
    toTarget: new THREE.Vector3(),
    localMat: new THREE.Matrix4(),
    worldMat: new THREE.Matrix4(),
  };
}

/**
 * Dynamic 1-2-5 physical length ladder in meters (100 µm through 5 m).
 * Every adjacent ratio is <= 2.5x, guaranteeing accurate un-clamped coverage across all
 * reachable laboratory zoom levels while rejecting extreme degenerate zoom honestly.
 */
export const NICE_MACRO_METERS: readonly number[] = [
  1e-4,
  2e-4,
  5e-4,
  1e-3,
  2e-3,
  5e-3,
  1e-2,
  2e-2,
  5e-2,
  1e-1,
  2e-1,
  5e-1,
  1,
  2,
  5,
];

/**
 * Dynamic 1-2-5 schematic magnified micro-field length ladder in micrometers (0.5 µm through 1000 µm).
 */
export const NICE_MICRO_UM: readonly number[] = [
  0.5,
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  1000,
];

const DEFAULT_MIN_BAR_PX = 40;
const DEFAULT_MAX_BAR_PX = 136;
const DEFAULT_TARGET_BAR_PX = 86;
const MAX_VIEWPORT_BAR_FRACTION = 0.34;
const MICRO_FIELD_SCENE_SPAN = 0.55;

function formatUnitNumber(value: number, locale: Locale): string {
  const nearestInt = Math.round(value);
  if (Math.abs(value - nearestInt) <= 1e-6 * Math.max(1, Math.abs(nearestInt))) {
    return String(nearestInt);
  }
  const decimals = Math.abs(value) < 10 ? 1 : 0;
  return formatLocaleFixed(value, decimals, locale);
}

/**
 * Formats a physical macro scale length in meters with locale-aware decimal punctuation.
 */
export function formatMacroLength(meters: number, locale: Locale = 'en'): string {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters < 1e-3 - 1e-12) {
    return `${formatUnitNumber(meters * 1e6, locale)} µm`;
  }
  if (meters < 1e-2 - 1e-12) {
    return `${formatUnitNumber(meters * 1e3, locale)} mm`;
  }
  if (meters < 1 - 1e-12) {
    return `${formatUnitNumber(meters * 100, locale)} cm`;
  }
  return `${formatUnitNumber(meters, locale)} m`;
}

/**
 * Formats a schematic micro-field length in micrometers with locale-aware decimal punctuation.
 */
export function formatMicroLengthUm(micrometers: number, locale: Locale = 'en'): string {
  if (!Number.isFinite(micrometers) || micrometers <= 0) return '';
  if (micrometers >= 1000 - 1e-9) {
    return `${formatUnitNumber(micrometers / 1000, locale)} mm`;
  }
  return `${formatUnitNumber(micrometers, locale)} µm`;
}

/**
 * Formats a scale bar physical length (meters) according to mode and locale.
 */
export function formatScaleBarLength(
  physicalLengthM: number,
  isMicro: boolean,
  locale: Locale = 'en'
): string {
  if (isMicro) {
    return formatMicroLengthUm(physicalLengthM * 1e6, locale);
  }
  return formatMacroLength(physicalLengthM, locale);
}

interface TargetLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function extractControlsTarget(controls: unknown): TargetLike | null {
  if (!controls || typeof controls !== 'object' || !('target' in controls)) {
    return null;
  }
  const target = (controls as { target?: unknown }).target;
  if (!target || typeof target !== 'object') return null;
  const { x, y, z } = target as { x?: unknown; y?: unknown; z?: unknown };
  if (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof z === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(z)
  ) {
    return { x, y, z };
  }
  return null;
}

/**
 * Resolves the live OrbitControls target when available, falling back cleanly to the preset target.
 */
export function resolveLiveOrbitTarget(
  controls: unknown,
  fallbackTarget: readonly [number, number, number],
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  const live = extractControlsTarget(controls);
  if (live) {
    return out.set(live.x, live.y, live.z);
  }
  return out.set(fallbackTarget[0], fallbackTarget[1], fallbackTarget[2]);
}

function readCameraWorldPoseNonMutating(
  camera: THREE.Camera,
  scratch: ScaleBarScratch
): void {
  if (camera.parent === null) {
    if (camera.matrixAutoUpdate) {
      scratch.camPos.copy(camera.position);
      scratch.camDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    } else {
      const e = camera.matrix.elements;
      scratch.camPos.set(e[12], e[13], e[14]);
      scratch.camDir.set(-e[8], -e[9], -e[10]).normalize();
    }
    return;
  }

  const chain: THREE.Object3D[] = [];
  let cur: THREE.Object3D | null = camera;
  while (cur) {
    chain.push(cur);
    cur = cur.parent;
  }
  scratch.worldMat.identity();
  for (let i = chain.length - 1; i >= 0; i--) {
    const node = chain[i];
    if (node.matrixAutoUpdate) {
      scratch.localMat.compose(node.position, node.quaternion, node.scale);
    } else {
      scratch.localMat.copy(node.matrix);
    }
    scratch.worldMat.multiply(scratch.localMat);
  }
  const e = scratch.worldMat.elements;
  scratch.camPos.set(e[12], e[13], e[14]);
  scratch.camDir.set(-e[8], -e[9], -e[10]).normalize();
}

/**
 * Computes live projected CSS pixels per scene unit at the fronto-parallel plane passing through
 * `targetWorld` (depth = `(targetWorld - cameraPos) · cameraForward`), supporting both perspective
 * and orthographic cameras without mutating camera matrices.
 */
export function computePixelsPerSceneUnit(
  camera: THREE.Camera,
  targetWorld: THREE.Vector3,
  viewportHeightPx: number,
  scratch: ScaleBarScratch = createScaleBarScratch()
): { pxPerSceneUnit: number; depthUnits: number } | null {
  if (!Number.isFinite(viewportHeightPx) || viewportHeightPx <= 0) {
    return null;
  }

  readCameraWorldPoseNonMutating(camera, scratch);
  const depthUnits = scratch.toTarget
    .subVectors(targetWorld, scratch.camPos)
    .dot(scratch.camDir);

  if (
    'isOrthographicCamera' in camera &&
    (camera as THREE.OrthographicCamera).isOrthographicCamera
  ) {
    const ortho = camera as THREE.OrthographicCamera;
    const zoom = Number.isFinite(ortho.zoom) && ortho.zoom > 0 ? ortho.zoom : 1;
    const visibleHeightUnits = Math.abs(ortho.top - ortho.bottom) / zoom;
    if (!Number.isFinite(visibleHeightUnits) || visibleHeightUnits <= 1e-6) {
      return null;
    }
    const pxPerSceneUnit = viewportHeightPx / visibleHeightUnits;
    return Number.isFinite(pxPerSceneUnit) && pxPerSceneUnit > 0
      ? { pxPerSceneUnit, depthUnits }
      : null;
  }

  const persp = camera as Partial<THREE.PerspectiveCamera>;
  const nearPlane = typeof persp.near === 'number' && Number.isFinite(persp.near) ? persp.near : 0;
  const minDepth = Math.max(1e-4, nearPlane * 0.5);
  if (!Number.isFinite(depthUnits) || depthUnits <= minDepth) {
    return null;
  }

  const fovDeg = typeof persp.fov === 'number' && Number.isFinite(persp.fov) ? persp.fov : 40;
  if (fovDeg <= 0 || fovDeg >= 179) {
    return null;
  }
  const zoom =
    typeof persp.zoom === 'number' && Number.isFinite(persp.zoom) && persp.zoom > 0
      ? persp.zoom
      : 1;

  const visibleHeightUnits =
    (2 * depthUnits * Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5))) / zoom;
  if (!Number.isFinite(visibleHeightUnits) || visibleHeightUnits <= 1e-6) {
    return null;
  }
  const pxPerSceneUnit = viewportHeightPx / visibleHeightUnits;
  if (!Number.isFinite(pxPerSceneUnit) || pxPerSceneUnit <= 0) {
    return null;
  }
  return { pxPerSceneUnit, depthUnits };
}

/**
 * Selects the best 1-2-5 nice physical length whose EXACT projected pixel width fits inside
 * `[minBarPx, maxBarPx]`. Returns `null` when no candidate fits — NEVER clamps `barWidthPx`
 * independently of the selected physical length.
 */
export function selectDynamicScaleCandidate(
  pxPerUnit: number,
  candidates: readonly number[],
  minBarPx: number,
  maxBarPx: number,
  targetBarPx: number
): DynamicScaleCandidate | null {
  if (
    !Number.isFinite(pxPerUnit) ||
    pxPerUnit <= 0 ||
    !Number.isFinite(minBarPx) ||
    !Number.isFinite(maxBarPx) ||
    minBarPx <= 0 ||
    maxBarPx < minBarPx
  ) {
    return null;
  }

  let best: DynamicScaleCandidate | null = null;
  let bestErr = Infinity;

  for (const value of candidates) {
    const exactPx = value * pxPerUnit;
    if (!Number.isFinite(exactPx)) continue;
    if (exactPx >= minBarPx && exactPx <= maxBarPx) {
      const err = Math.abs(exactPx - targetBarPx);
      if (err < bestErr) {
        bestErr = err;
        best = {
          value,
          exactPx,
          barWidthPx: Math.round(exactPx),
        };
      }
    }
  }

  return best;
}

function resolveMacroDimensionLabel(
  key: MacroClampedDimensionKey,
  copy: SceneCopyStrings
): string {
  switch (key) {
    case 'chamberWidth':
      return copy.scaleDimChamberWidth;
    case 'chamberHeight':
      return copy.scaleDimChamberHeight;
    case 'chamberDepth':
      return copy.scaleDimChamberDepth;
    case 'anodeArea':
      return copy.scaleDimAnodeArea;
    case 'cathodeArea':
      return copy.scaleDimCathodeArea;
    case 'anodeThickness':
      return copy.scaleDimAnodeThickness;
    case 'electrodeSpacing':
      return copy.scaleDimElectrodeSpacing;
  }
}

/**
 * Formats an honest localized tag and explanatory notice when macro display geometry
 * is clamped/compressed/floored or axially exploded while physical dimensions remain nominal (#53).
 */
export function formatNominalMacroScaleDisclosure(
  status: MacroGeometryScaleStatus | undefined,
  locale: Locale
): { readonly tag: string; readonly notice: string } {
  const copy = SCENE_COPY[locale];
  if (!status || status.isExactMetric) {
    return { tag: '', notice: '' };
  }
  if (status.isClamped && status.clampedDimensions.length > 0) {
    const dims = status.clampedDimensions
      .map((dim) => resolveMacroDimensionLabel(dim, copy))
      .join(', ');
    const notice = status.isExploded
      ? `${copy.scaleNominalNoticePrefix} (${dims}) · ${copy.scaleNominalExplodedNotice}`
      : `${copy.scaleNominalNoticePrefix} (${dims}) · ${copy.scaleNominalNoticeSuffix}`;
    return {
      tag: copy.scaleNominalTag,
      notice,
    };
  }
  return {
    tag: copy.scaleNominalExplodedTag,
    notice: copy.scaleNominalExplodedNotice,
  };
}

/**
 * Pure scale-bar computation combining live OrbitControls target, exact view-plane depth,
 * responsive viewport width budget, active macro clamp/distortion status, and dynamic 1-2-5 selection.
 */
export function computeScaleBarMetrics(
  input: ScaleBarComputeInput,
  scratch: ScaleBarScratch = createScaleBarScratch()
): ScaleBarMetrics {
  const locale = input.locale ?? 'en';
  const isMicro = input.cameraPreset === 'microscope' || input.isSchematicMicroEet === true;
  const scaleMode: ScaleBarMode = isMicro
    ? 'schematic-micro'
    : input.macroScaleStatus && !input.macroScaleStatus.isExactMetric
      ? 'nominal'
      : 'physical';

  const unavailable = (
    reason: ScaleBarUnavailableReason,
    pxPerSceneUnit?: number
  ): ScaleBarMetrics => ({
    label: '',
    barWidthPx: 0,
    isMicro,
    available: false,
    physicalLengthM: null,
    pxPerSceneUnit,
    isSchematicMicro: isMicro,
    scaleMode,
    macroScaleStatus: input.macroScaleStatus,
    unavailableReason: reason,
  });

  if (
    !Number.isFinite(input.viewportHeightPx) ||
    input.viewportHeightPx <= 0 ||
    !Number.isFinite(input.viewportWidthPx) ||
    input.viewportWidthPx <= 0
  ) {
    return unavailable('invalid_viewport');
  }

  const minBarPx = input.minBarPx ?? DEFAULT_MIN_BAR_PX;
  const responsiveMaxPx = Math.floor(input.viewportWidthPx * MAX_VIEWPORT_BAR_FRACTION);
  const maxBarPx = Math.min(input.maxBarPx ?? DEFAULT_MAX_BAR_PX, responsiveMaxPx);
  if (maxBarPx < minBarPx) {
    return unavailable('invalid_viewport');
  }
  const targetBarPx = Math.min(DEFAULT_TARGET_BAR_PX, (minBarPx + maxBarPx) * 0.5);

  const targetWorld = resolveLiveOrbitTarget(
    input.controls,
    input.fallbackTargetVec,
    scratch.target
  );
  const proj = computePixelsPerSceneUnit(
    input.camera,
    targetWorld,
    input.viewportHeightPx,
    scratch
  );
  if (!proj) {
    return unavailable('degenerate_camera');
  }

  if (isMicro) {
    const safeBiofilmUm =
      Number.isFinite(input.biofilmThicknessUm) && input.biofilmThicknessUm > 0
        ? input.biofilmThicknessUm
        : 0;
    // Schematic magnified micro-field calibration: ~250 µm micro-colony span across ~0.55 scene units
    const visualFieldUm = Math.max(120, safeBiofilmUm * 3.8);
    const pxPerUm = (proj.pxPerSceneUnit * MICRO_FIELD_SCENE_SPAN) / visualFieldUm;
    const candidate = selectDynamicScaleCandidate(
      pxPerUm,
      NICE_MICRO_UM,
      minBarPx,
      maxBarPx,
      targetBarPx
    );
    if (!candidate) {
      return unavailable('out_of_range', proj.pxPerSceneUnit);
    }
    return {
      label: formatMicroLengthUm(candidate.value, locale),
      barWidthPx: candidate.barWidthPx,
      isMicro: true,
      available: true,
      physicalLengthM: candidate.value * 1e-6,
      pxPerSceneUnit: proj.pxPerSceneUnit,
      isSchematicMicro: true,
      scaleMode: 'schematic-micro',
      macroScaleStatus: input.macroScaleStatus,
    };
  }

  if (!Number.isFinite(input.reactorScaleUnitsPerM) || input.reactorScaleUnitsPerM <= 0) {
    return unavailable('invalid_scale', proj.pxPerSceneUnit);
  }

  const pxPerMeter = proj.pxPerSceneUnit * input.reactorScaleUnitsPerM;
  const candidate = selectDynamicScaleCandidate(
    pxPerMeter,
    NICE_MACRO_METERS,
    minBarPx,
    maxBarPx,
    targetBarPx
  );
  if (!candidate) {
    return unavailable('out_of_range', proj.pxPerSceneUnit);
  }

  return {
    label: formatMacroLength(candidate.value, locale),
    barWidthPx: candidate.barWidthPx,
    isMicro: false,
    available: true,
    physicalLengthM: candidate.value,
    pxPerSceneUnit: proj.pxPerSceneUnit,
    isSchematicMicro: false,
    scaleMode,
    macroScaleStatus: input.macroScaleStatus,
  };
}

/**
 * Lightweight R3F camera probe inside `<Canvas>` that computes the live physical-to-pixel
 * scale bar width from active `OrbitControls` target (when available), camera FOV/zoom,
 * active macro geometry clamp status, and viewport dimensions.
 *
 * Strictly throttled/epsilon-gated (only notifies when bar pixel width shifts by >= 2 px,
 * availability/clamp status changes, or selected physical length changes) with zero per-frame allocations.
 */
export function CameraScaleProbe({
  reactorScaleUnitsPerM,
  targetVec,
  cameraPreset,
  biofilmThicknessUm,
  onScaleChange,
  locale = 'en',
  isSchematicMicroEet = false,
  macroScaleStatus,
}: {
  reactorScaleUnitsPerM: number;
  targetVec: [number, number, number];
  cameraPreset: CameraPreset;
  biofilmThicknessUm: number;
  onScaleChange: (metrics: ScaleBarMetrics) => void;
  locale?: Locale;
  isSchematicMicroEet?: boolean;
  macroScaleStatus?: MacroGeometryScaleStatus;
}) {
  const controls = useThree((s) => s.controls);
  const invalidate = useThree((s) => s.invalidate);
  const scratchRef = useRef<ScaleBarScratch | null>(null);
  const lastReported = useRef<{
    available: boolean;
    label: string;
    px: number;
    isMicro: boolean;
    scaleMode: ScaleBarMode;
    clampedSig: string;
    physicalLengthM: number | null;
    reason: ScaleBarUnavailableReason | undefined;
  }>({
    available: false,
    label: '',
    px: -1,
    isMicro: false,
    scaleMode: 'physical',
    clampedSig: '',
    physicalLengthM: null,
    reason: undefined,
  });

  // Trigger a single demand frame when OrbitControls attaches or scale inputs change
  useEffect(() => {
    invalidate();
  }, [
    controls,
    reactorScaleUnitsPerM,
    cameraPreset,
    biofilmThicknessUm,
    isSchematicMicroEet,
    macroScaleStatus,
    invalidate,
  ]);

  useFrame((state) => {
    const scratch = (scratchRef.current ??= createScaleBarScratch());

    const next = computeScaleBarMetrics(
      {
        camera: state.camera,
        controls: state.controls ?? controls,
        fallbackTargetVec: targetVec,
        viewportWidthPx: state.size.width,
        viewportHeightPx: state.size.height,
        reactorScaleUnitsPerM,
        cameraPreset,
        biofilmThicknessUm,
        locale,
        isSchematicMicroEet,
        macroScaleStatus,
      },
      scratch
    );

    const nextAvailable = next.available !== false;
    const nextPhysicalM = next.physicalLengthM ?? null;
    const nextScaleMode = next.scaleMode ?? (next.isMicro ? 'schematic-micro' : 'physical');
    const nextClampedSig = macroScaleStatus
      ? `${macroScaleStatus.isExactMetric ? '1' : '0'}|${macroScaleStatus.isExploded ? '1' : '0'}|${macroScaleStatus.clampedDimensions.join(',')}`
      : '';
    const prev = lastReported.current;

    if (
      prev.available !== nextAvailable ||
      prev.label !== next.label ||
      prev.isMicro !== next.isMicro ||
      prev.scaleMode !== nextScaleMode ||
      prev.clampedSig !== nextClampedSig ||
      prev.physicalLengthM !== nextPhysicalM ||
      prev.reason !== next.unavailableReason ||
      Math.abs(prev.px - next.barWidthPx) >= 2
    ) {
      lastReported.current = {
        available: nextAvailable,
        label: next.label,
        px: next.barWidthPx,
        isMicro: next.isMicro,
        scaleMode: nextScaleMode,
        clampedSig: nextClampedSig,
        physicalLengthM: nextPhysicalM,
        reason: next.unavailableReason,
      };
      onScaleChange(next);
    }
  });

  return null;
}

/**
 * On-canvas Dimension & Scale Bar Overlay:
 * - `data-scale-mode="physical"` ONLY when macro display proportions are exact 1:1 (un-clamped & non-exploded).
 * - `data-scale-mode="nominal"` with explicit localized EN/PL disclosure whenever any macro dimension
 *   is clamped/compressed/floored or axially exploded while physical dimensions remain nominal (#53).
 * - `data-scale-mode="schematic-micro"` in Microscope / Micro-EET views.
 * - Honest unavailable state at extreme zoom/degenerate projection without independent bar clamping.
 */
export function DimensionScaleHud({
  metrics,
  anodeThicknessMm,
  spacingCm,
  biofilmThicknessUm,
  biofilmCoverage,
  locale,
  macroScaleStatus,
}: {
  metrics: ScaleBarMetrics;
  anodeThicknessMm: number;
  spacingCm: number;
  biofilmThicknessUm: number;
  biofilmCoverage: number;
  locale: Locale;
  macroScaleStatus?: MacroGeometryScaleStatus;
}) {
  const copy = SCENE_COPY[locale];
  const isSchematicMicro = metrics.isSchematicMicro ?? metrics.isMicro;
  const effectiveMacroStatus = macroScaleStatus ?? metrics.macroScaleStatus;
  const scaleMode: ScaleBarMode = isSchematicMicro
    ? 'schematic-micro'
    : effectiveMacroStatus
      ? effectiveMacroStatus.isExactMetric
        ? 'physical'
        : 'nominal'
      : (metrics.scaleMode ?? 'physical');
  const isNominalMacro = scaleMode === 'nominal';
  const isMacroClamped = effectiveMacroStatus ? effectiveMacroStatus.isClamped : isNominalMacro;
  const clampedDimensions = effectiveMacroStatus?.clampedDimensions ?? [];
  const nominalDisclosure = isNominalMacro
    ? formatNominalMacroScaleDisclosure(effectiveMacroStatus, locale)
    : { tag: '', notice: '' };
  const nominalTag = nominalDisclosure.tag || copy.scaleNominalTag;
  const nominalNotice =
    nominalDisclosure.notice ||
    `${copy.scaleNominalNoticePrefix} · ${copy.scaleNominalNoticeSuffix}`;

  const isAvailable =
    metrics.available !== false &&
    Number.isFinite(metrics.barWidthPx) &&
    metrics.barWidthPx > 0 &&
    (metrics.physicalLengthM != null || metrics.label.length > 0);

  const displayLabel =
    metrics.physicalLengthM != null && Number.isFinite(metrics.physicalLengthM)
      ? formatScaleBarLength(metrics.physicalLengthM, isSchematicMicro, locale)
      : locale === 'pl'
        ? metrics.label.replace(/(\d)\.(\d)/g, '$1,$2')
        : metrics.label;

  const biofilmLabel =
    biofilmThicknessUm < 10
      ? formatLocaleFixed(biofilmThicknessUm, 1, locale)
      : formatLocaleFixed(biofilmThicknessUm, 0, locale);

  const anodeThicknessDigits = anodeThicknessMm < 1 ? 2 : 1;

  const ariaLabel = isSchematicMicro
    ? copy.scaleMicroAria
    : isNominalMacro
      ? copy.scaleNominalAria
      : copy.scaleAria;

  return (
    <div
      className="studio-scale-hud"
      data-testid="dimension-scale-hud"
      data-scale-mode={scaleMode}
      data-scale-available={isAvailable ? 'true' : 'false'}
      data-scale-clamped={isMacroClamped ? 'true' : 'false'}
      data-clamped-dimensions={clampedDimensions.join(',')}
      aria-label={ariaLabel}
    >
      <div className="studio-scale-bar-row">
        {isAvailable ? (
          <>
            <span className="studio-scale-track" style={{ width: `${metrics.barWidthPx}px` }}>
              <span className="studio-scale-tick left" />
              <span className="studio-scale-tick mid" />
              <span className="studio-scale-tick right" />
            </span>
            <strong className="studio-scale-value">{displayLabel}</strong>
            {isSchematicMicro && (
              <span className="studio-scale-micro-tag" title={copy.scaleMicroNotice}>
                {copy.microInterfaceTag}
              </span>
            )}
            {isNominalMacro && (
              <span
                className="studio-scale-micro-tag"
                data-testid="scale-nominal-tag"
                title={nominalNotice}
              >
                {nominalTag}
              </span>
            )}
          </>
        ) : (
          <span className="studio-scale-micro-tag" data-testid="scale-unavailable-label">
            {copy.scaleUnavailable}
          </span>
        )}
      </div>

      {isSchematicMicro && (
        <div className="studio-scale-dims" data-testid="scale-micro-notice">
          <span>{copy.scaleMicroNotice}</span>
        </div>
      )}

      {isNominalMacro && (
        <div className="studio-scale-dims" data-testid="scale-nominal-notice">
          <span>{nominalNotice}</span>
        </div>
      )}

      <div className="studio-scale-dims">
        <span>
          L<sub>a</sub> {formatLocaleFixed(anodeThicknessMm, anodeThicknessDigits, locale)} mm
        </span>
        <span className="studio-scale-sep">·</span>
        <span>
          d<sub>ac</sub> {formatLocaleFixed(spacingCm, 1, locale)} cm
        </span>
        {biofilmCoverage > 0 && (
          <>
            <span className="studio-scale-sep">·</span>
            <span>
              δ<sub>b</sub> {biofilmLabel} µm
              {!isSchematicMicro && (
                <em className="studio-scale-mag"> ({copy.macroMagTag})</em>
              )}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
