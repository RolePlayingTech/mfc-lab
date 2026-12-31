import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Locale } from '../../i18n/types.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import {
  computeAirCathodeLayout,
  computeDualChamberLayout,
  type MacroClampedDimensionKey,
  type MacroGeometryScaleStatus,
} from '../reactors/sharedHardware.tsx';
import { formatLocaleFixed, SCENE_COPY, type SceneCopyStrings } from '../sceneCopy.ts';
import type { CameraPreset, HighlightedDimension, StudioTheme } from '../types.ts';
import {
  formatSpacingDisplay,
  type HighlightedDimensionDescriptor,
  resolveHighlightedDimensionDescriptor,
} from './dimensionHighlight.ts';

export {
  formatExactMillimetreOrCm,
  formatSpacingDisplay,
  type HighlightedDimensionAxis,
  type HighlightedDimensionDescriptor,
  resolveDisplayedEffectiveSpacingM,
  resolveHighlightedDimensionDescriptor,
} from './dimensionHighlight.ts';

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
          d<sub>ac</sub> {formatSpacingDisplay(spacingCm / 100, locale)}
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

export interface DimensionHighlight3DGeometry {
  readonly dimension: HighlightedDimension;
  readonly start: readonly [number, number, number];
  readonly end: readonly [number, number, number];
  readonly witnessLines: ReadonlyArray<
    readonly [readonly [number, number, number], readonly [number, number, number]]
  >;
  readonly axis: 'X' | 'Y' | 'Z';
  /** Outward caliper arrows point inward from outside when span is very thin (e.g. thin anode). */
  readonly externalCalipers: boolean;
}

/**
 * Pure deterministic 3D dimension-arrow & witness-line endpoint calculation for all 5 geometry
 * dimensions across Air-Cathode and Dual-Chamber H-Cell layouts (#63 / #60).
 * Visually distinguishes chamber depth (wall-to-wall), active-surface-to-cathode gap, and
 * physical anode thickness.
 */
export function computeDimensionHighlight3DGeometry(
  config: SimulationConfig,
  dimension: HighlightedDimension,
  cameraPreset: CameraPreset = 'overview',
  explodeOverride?: number
): DimensionHighlight3DGeometry {
  if (config.topology === 'air-cathode-mfc') {
    const l = computeAirCathodeLayout(config, cameraPreset, explodeOverride);
    const frontZ = l.halfZ + 0.16;
    const topY = l.halfH + 0.19;
    const leftX = -l.halfX - 0.18;

    switch (dimension) {
      case 'width':
        return {
          dimension,
          axis: 'Z',
          start: [l.halfX + 0.16, topY, -l.halfZ],
          end: [l.halfX + 0.16, topY, l.halfZ],
          witnessLines: [
            [
              [l.halfX, l.halfH, -l.halfZ],
              [l.halfX + 0.2, topY, -l.halfZ],
            ],
            [
              [l.halfX, l.halfH, l.halfZ],
              [l.halfX + 0.2, topY, l.halfZ],
            ],
          ],
          externalCalipers: false,
        };
      case 'height':
        return {
          dimension,
          axis: 'Y',
          start: [leftX, -l.halfH, frontZ],
          end: [leftX, l.halfH, frontZ],
          witnessLines: [
            [
              [-l.halfX, -l.halfH, l.halfZ],
              [leftX - 0.04, -l.halfH, frontZ],
            ],
            [
              [-l.halfX, l.halfH, l.halfZ],
              [leftX - 0.04, l.halfH, frontZ],
            ],
          ],
          externalCalipers: false,
        };
      case 'depth':
        return {
          dimension,
          axis: 'X',
          start: [-l.halfX, topY, frontZ],
          end: [l.halfX, topY, frontZ],
          witnessLines: [
            [
              [-l.halfX, l.halfH, l.halfZ],
              [-l.halfX, topY + 0.04, frontZ],
            ],
            [
              [l.halfX, l.halfH, l.halfZ],
              [l.halfX, topY + 0.04, frontZ],
            ],
          ],
          externalCalipers: false,
        };
      case 'spacing': {
        const anodeFaceX = l.anodeX + l.anodeHalfX;
        const cathodeFaceX = Math.max(anodeFaceX + 0.04, l.cathodeX - 0.042);
        const dimY = Math.min(l.halfH - 0.12, l.anodeSide * 0.5 + 0.16);
        const dimZ = frontZ + 0.06;
        return {
          dimension,
          axis: 'X',
          start: [anodeFaceX, dimY, dimZ],
          end: [cathodeFaceX, dimY, dimZ],
          witnessLines: [
            [
              [anodeFaceX, 0, 0],
              [anodeFaceX, dimY, dimZ],
            ],
            [
              [cathodeFaceX, 0, 0],
              [cathodeFaceX, dimY, dimZ],
            ],
          ],
          externalCalipers: cathodeFaceX - anodeFaceX < 0.22,
        };
      }
      case 'anodeThickness': {
        const backX = l.anodeX - l.anodeHalfX;
        const faceX = l.anodeX + l.anodeHalfX;
        const dimY = l.anodeSide * 0.5 + 0.18;
        const dimZ = frontZ;
        return {
          dimension,
          axis: 'X',
          start: [backX, dimY, dimZ],
          end: [faceX, dimY, dimZ],
          witnessLines: [
            [
              [backX, l.anodeSide * 0.45, 0],
              [backX, dimY + 0.04, dimZ],
            ],
            [
              [faceX, l.anodeSide * 0.45, 0],
              [faceX, dimY + 0.04, dimZ],
            ],
          ],
          externalCalipers: faceX - backX < 0.24,
        };
      }
    }
  }

  // Dual-Chamber H-Cell: width/height/depth span strictly the ANODE chamber (left),
  // spacing spans active anode face -> cathode face across the membrane.
  const l = computeDualChamberLayout(config, cameraPreset, explodeOverride);
  const anodeLeftX = l.leftCenterX - l.halfCellLenX * 0.5;
  const anodeRightWallX = l.leftCenterX + l.halfCellLenX * 0.5;
  const frontZ = l.halfZ + 0.16;
  const topY = l.halfH + 0.19;

  switch (dimension) {
    case 'width':
      return {
        dimension,
        axis: 'Z',
        start: [anodeLeftX - 0.16, topY, -l.halfZ],
        end: [anodeLeftX - 0.16, topY, l.halfZ],
        witnessLines: [
          [
            [anodeLeftX, l.halfH, -l.halfZ],
            [anodeLeftX - 0.2, topY, -l.halfZ],
          ],
          [
            [anodeLeftX, l.halfH, l.halfZ],
            [anodeLeftX - 0.2, topY, l.halfZ],
          ],
        ],
        externalCalipers: false,
      };
    case 'height':
      return {
        dimension,
        axis: 'Y',
        start: [anodeLeftX - 0.18, -l.halfH, frontZ],
        end: [anodeLeftX - 0.18, l.halfH, frontZ],
        witnessLines: [
          [
            [anodeLeftX, -l.halfH, l.halfZ],
            [anodeLeftX - 0.22, -l.halfH, frontZ],
          ],
          [
            [anodeLeftX, l.halfH, l.halfZ],
            [anodeLeftX - 0.22, l.halfH, frontZ],
          ],
        ],
        externalCalipers: false,
      };
    case 'depth':
      return {
        dimension,
        axis: 'X',
        start: [anodeLeftX, topY, frontZ],
        end: [anodeRightWallX, topY, frontZ],
        witnessLines: [
          [
            [anodeLeftX, l.halfH, l.halfZ],
            [anodeLeftX, topY + 0.04, frontZ],
          ],
          [
            [anodeRightWallX, l.halfH, l.halfZ],
            [anodeRightWallX, topY + 0.04, frontZ],
          ],
        ],
        externalCalipers: false,
      };
    case 'spacing': {
      const anodeFaceX = l.anodeX + l.anodeHalfX;
      const cathodeFaceX = Math.max(anodeFaceX + 0.08, l.cathodeX - 0.045);
      const dimY = Math.min(l.halfH - 0.1, l.anodeSide * 0.5 + 0.16);
      const dimZ = frontZ + 0.06;
      return {
        dimension,
        axis: 'X',
        start: [anodeFaceX, dimY, dimZ],
        end: [cathodeFaceX, dimY, dimZ],
        witnessLines: [
          [
            [anodeFaceX, 0, 0],
            [anodeFaceX, dimY, dimZ],
          ],
          [
            [cathodeFaceX, 0, 0],
            [cathodeFaceX, dimY, dimZ],
          ],
        ],
        externalCalipers: cathodeFaceX - anodeFaceX < 0.22,
      };
    }
    case 'anodeThickness': {
      const backX = l.anodeX - l.anodeHalfX;
      const faceX = l.anodeX + l.anodeHalfX;
      const dimY = l.anodeSide * 0.5 + 0.18;
      const dimZ = frontZ;
      return {
        dimension,
        axis: 'X',
        start: [backX, dimY, dimZ],
        end: [faceX, dimY, dimZ],
        witnessLines: [
          [
            [backX, l.anodeSide * 0.45, 0],
            [backX, dimY + 0.04, dimZ],
          ],
          [
            [faceX, l.anodeSide * 0.45, 0],
            [faceX, dimY + 0.04, dimZ],
          ],
        ],
        externalCalipers: faceX - backX < 0.24,
      };
    }
  }
}

const CONE_UP = new THREE.Vector3(0, 1, 0);
const NO_RAYCAST_DIM = () => null;

/**
 * Interactive 3D CAD-style dimension arrow, axis line, and witness projections inside `<Canvas>` (#63/#60).
 * Strictly marked `excludeFromCadExport: true` so STL/OBJ hardware exports never capture overlay geometry,
 * and strictly disposes all Three.js BufferGeometries on prop change or unmount.
 */
export function DimensionHighlight3D({
  config,
  highlightedDimension,
  cameraPreset,
  explodeOverride,
  studioTheme,
}: {
  config: SimulationConfig;
  highlightedDimension: HighlightedDimension | null | undefined;
  cameraPreset: CameraPreset;
  explodeOverride?: number;
  studioTheme: StudioTheme;
}) {
  const geomSpec = useMemo(
    () =>
      highlightedDimension
        ? computeDimensionHighlight3DGeometry(
            config,
            highlightedDimension,
            cameraPreset,
            explodeOverride
          )
        : null,
    [config, highlightedDimension, cameraPreset, explodeOverride]
  );

  const built = useMemo(() => {
    if (!geomSpec) return null;
    const startV = new THREE.Vector3(...geomSpec.start);
    const endV = new THREE.Vector3(...geomSpec.end);
    const delta = new THREE.Vector3().subVectors(endV, startV);
    const len = delta.length();
    if (len < 1e-5) return null;
    const dir = delta.clone().divideScalar(len);
    const negDir = dir.clone().negate();

    // Main line (plus outer caliper extensions when span is narrow, e.g. thin anode)
    const shaftPts: number[] = [];
    if (geomSpec.externalCalipers) {
      const ext = 0.24;
      const extStart = startV.clone().addScaledVector(negDir, ext);
      const extEnd = endV.clone().addScaledVector(dir, ext);
      shaftPts.push(extStart.x, extStart.y, extStart.z, startV.x, startV.y, startV.z);
      shaftPts.push(startV.x, startV.y, startV.z, endV.x, endV.y, endV.z);
      shaftPts.push(endV.x, endV.y, endV.z, extEnd.x, extEnd.y, extEnd.z);
    } else {
      shaftPts.push(startV.x, startV.y, startV.z, endV.x, endV.y, endV.z);
    }
    const shaftGeo = new THREE.BufferGeometry();
    shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(shaftPts, 3));

    // Witness projection lines from actual reactor surface/wall to the dimension bar
    const witnessPts: number[] = [];
    for (const [a, b] of geomSpec.witnessLines) {
      witnessPts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    const witnessGeo = new THREE.BufferGeometry();
    witnessGeo.setAttribute('position', new THREE.Float32BufferAttribute(witnessPts, 3));

    // Solid slender shaft cylinder along span for high visibility at all DPRs
    const mid = startV.clone().add(endV).multiplyScalar(0.5);
    const shaftQuat = new THREE.Quaternion().setFromUnitVectors(CONE_UP, dir);
    const startConeQuat = new THREE.Quaternion().setFromUnitVectors(
      CONE_UP,
      geomSpec.externalCalipers ? dir : negDir
    );
    const endConeQuat = new THREE.Quaternion().setFromUnitVectors(
      CONE_UP,
      geomSpec.externalCalipers ? negDir : dir
    );

    const coneLen = 0.085;
    const startConePos = geomSpec.externalCalipers
      ? startV.clone().addScaledVector(negDir, coneLen * 0.52)
      : startV.clone().addScaledVector(dir, coneLen * 0.5);
    const endConePos = geomSpec.externalCalipers
      ? endV.clone().addScaledVector(dir, coneLen * 0.52)
      : endV.clone().addScaledVector(negDir, coneLen * 0.5);

    const barCylinderGeo = new THREE.CylinderGeometry(0.011, 0.011, Math.max(0.02, len), 8);
    const coneGeo = new THREE.ConeGeometry(0.036, coneLen, 10);

    return {
      shaftGeo,
      witnessGeo,
      barCylinderGeo,
      coneGeo,
      mid,
      shaftQuat,
      startConePos,
      startConeQuat,
      endConePos,
      endConeQuat,
    };
  }, [geomSpec]);

  const witnessLineRef = useRef<THREE.LineSegments>(null);

  useEffect(() => {
    witnessLineRef.current?.computeLineDistances();
  }, [built]);

  useEffect(() => {
    return () => {
      if (!built) return;
      built.shaftGeo.dispose();
      built.witnessGeo.dispose();
      built.barCylinderGeo.dispose();
      built.coneGeo.dispose();
    };
  }, [built]);

  if (!built || !geomSpec) return null;

  const accentColor = studioTheme === 'dark' ? '#fbbf24' : '#d97706';
  const witnessColor = studioTheme === 'dark' ? '#fde68a' : '#b45309';

  return (
    <group
      name={`dimension_highlight_${geomSpec.dimension}`}
      userData={{ excludeFromCadExport: true }}
    >
      {/* Solid high-contrast dimension bar */}
      <mesh
        geometry={built.barCylinderGeo}
        position={built.mid}
        quaternion={built.shaftQuat}
        raycast={NO_RAYCAST_DIM}
        userData={{ excludeFromCadExport: true }}
      >
        <meshBasicMaterial color={accentColor} depthTest={false} transparent opacity={0.95} />
      </mesh>

      {/* Extension lines for narrow spans */}
      <lineSegments
        geometry={built.shaftGeo}
        raycast={NO_RAYCAST_DIM}
        userData={{ excludeFromCadExport: true }}
      >
        <lineBasicMaterial color={accentColor} depthTest={false} transparent opacity={0.95} />
      </lineSegments>

      {/* Opposing arrowheads */}
      <mesh
        geometry={built.coneGeo}
        position={built.startConePos}
        quaternion={built.startConeQuat}
        raycast={NO_RAYCAST_DIM}
        userData={{ excludeFromCadExport: true }}
      >
        <meshBasicMaterial color={accentColor} depthTest={false} />
      </mesh>
      <mesh
        geometry={built.coneGeo}
        position={built.endConePos}
        quaternion={built.endConeQuat}
        raycast={NO_RAYCAST_DIM}
        userData={{ excludeFromCadExport: true }}
      >
        <meshBasicMaterial color={accentColor} depthTest={false} />
      </mesh>

      {/* Dashed witness projection lines anchoring exact physical faces */}
      <lineSegments
        ref={witnessLineRef}
        geometry={built.witnessGeo}
        raycast={NO_RAYCAST_DIM}
        userData={{ excludeFromCadExport: true }}
      >
        <lineDashedMaterial
          color={witnessColor}
          dashSize={0.055}
          gapSize={0.04}
          depthTest={false}
          transparent
          opacity={0.85}
        />
      </lineSegments>
    </group>
  );
}

/**
 * Accessible on-canvas HUD readout paired with `DimensionHighlight3D` (#63 / #60).
 * Displays exact real numeric value, axis orientation, chamber-depth vs active-surface-gap
 * explanation, and explicit visual-clamping disclosure whenever 3D rendering clamps that dimension.
 */
export function DimensionHighlightHud({
  config,
  highlightedDimension,
  locale,
  macroScaleStatus,
}: {
  config: SimulationConfig;
  highlightedDimension: HighlightedDimension | null | undefined;
  locale: Locale;
  macroScaleStatus?: MacroGeometryScaleStatus;
}) {
  if (!highlightedDimension) return null;

  const descriptor: HighlightedDimensionDescriptor = resolveHighlightedDimensionDescriptor(
    config,
    highlightedDimension,
    locale,
    macroScaleStatus
  );

  return (
    <div
      className={`studio-dim-highlight-hud${descriptor.isOverlapping ? ' is-overlap' : ''}`}
      data-testid="dimension-highlight-hud"
      data-highlighted-dimension={descriptor.dimension}
      data-dimension-axis={descriptor.axis}
      data-dimension-clamped={descriptor.isClampedIn3D ? 'true' : 'false'}
      role="status"
      aria-live="polite"
    >
      <div className="studio-dim-highlight-row">
        <span className="studio-dim-axis-chip" aria-hidden="true">
          {descriptor.axis === 'D' ? '⌀' : `${descriptor.axis}↔`}
        </span>
        <span className="studio-dim-title">{descriptor.title}</span>
        <strong className="studio-dim-value" data-testid="dimension-highlight-value">
          {descriptor.formattedValue}
        </strong>
      </div>
      <div className="studio-dim-note">{descriptor.distinctionNote}</div>
      {descriptor.isClampedIn3D && descriptor.clampDisclosure && (
        <div className="studio-dim-clamp" data-testid="dimension-highlight-clamp-notice">
          {descriptor.clampDisclosure}
        </div>
      )}
    </div>
  );
}
