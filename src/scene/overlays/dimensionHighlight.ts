import { resolveAnodeThickness } from '../../data/catalogs/materials.ts';
import type { Locale } from '../../i18n/types.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import { formatLocaleFixed, SCENE_COPY } from '../sceneCopy.ts';
import type { HighlightedDimension } from '../types.ts';

/**
 * Pure, zero-Three.js interactive dimension highlight contract (#63 / #60).
 * Consumed by BOTH `DimensionScale3D.tsx` (3D `<Canvas>` + HUD) and `Reactor2DFallback.tsx` (2D SVG)
 * so No-WebGL / 2D sessions never pull `three` or `@react-three/fiber` into the eager bundle.
 */

export type HighlightedDimensionAxis = 'X' | 'Y' | 'Z' | 'D';

export interface MacroScaleStatusSummary {
  readonly isExactMetric: boolean;
  readonly isClamped: boolean;
  readonly isExploded: boolean;
  readonly clampedDimensions: readonly string[];
}

export interface HighlightedDimensionDescriptor {
  readonly dimension: HighlightedDimension;
  readonly title: string;
  readonly axis: HighlightedDimensionAxis;
  readonly physicalMeters: number;
  /** Exact real physical value formatted with locale decimals (mm for < 10 mm / spacing / L_a, cm + mm for chamber dims). */
  readonly formattedValue: string;
  /** Concise value suitable for tight SVG/3D inline callouts. */
  readonly shortValue: string;
  /** Explains physical meaning (e.g. chamber depth vs active-surface gap vs anode thickness). */
  readonly distinctionNote: string;
  /** True when the highlighted dimension's rendered 3D proportion is visually clamped/magnified/compressed. */
  readonly isClampedIn3D: boolean;
  /** Localized clamping disclosure notice when `isClampedIn3D === true` (empty string otherwise). */
  readonly clampDisclosure: string;
  /** True when `fixed_chamber_depth` has anode thickness >= chamber depth (impossible overlap). */
  readonly isOverlapping: boolean;
  /** True when the active chamber shape is cylindrical. */
  readonly isCylindrical: boolean;
}

/**
 * Formats an exact physical spacing in mm when < 10 mm (e.g. 2.5 mm, 8.0 mm) or in cm when >= 10 mm
 * (e.g. 2.0 cm), preserving existing >= 1 cm labels while preventing 2.5 mm -> 0.3 cm precision loss.
 */
export function formatSpacingDisplay(spacingMeters: number, locale: Locale): string {
  const safeM = Number.isFinite(spacingMeters) && spacingMeters > 0 ? spacingMeters : 0;
  const mm = safeM * 1000;
  if (mm < 10 - 1e-6) {
    return `${formatLocaleFixed(mm, 1, locale)} mm`;
  }
  return `${formatLocaleFixed(mm / 10, 1, locale)} cm`;
}

/**
 * Formats exact spacing always showing millimetres (and cm in parentheses when >= 10 mm)
 * for interactive dimension inspection (#60/#63).
 */
export function formatExactMillimetreOrCm(
  meters: number,
  locale: Locale,
  preferMillimetres: boolean
): { readonly full: string; readonly short: string } {
  const safeM = Number.isFinite(meters) ? Math.max(0, meters) : 0;
  const mm = safeM * 1000;
  if (preferMillimetres || mm < 10 - 1e-6) {
    const digits = mm > 0 && mm < 1 ? 2 : 1;
    const mmText = `${formatLocaleFixed(mm, digits, locale)} mm`;
    if (mm >= 10 - 1e-6) {
      const cmText = `${formatLocaleFixed(mm / 10, 1, locale)} cm`;
      return { full: `${mmText} (${cmText})`, short: mmText };
    }
    return { full: mmText, short: mmText };
  }
  const cm = mm / 10;
  const cmText = `${formatLocaleFixed(cm, 1, locale)} cm`;
  const mmText = `${formatLocaleFixed(mm, mm < 10 ? 1 : 0, locale)} mm`;
  return { full: `${cmText} (${mmText})`, short: cmText };
}

/**
 * Computes the effective active-surface-to-cathode spacing in SI metres for visualization/readout,
 * preserving exact millimetre gaps without silently flooring fixed-depth overlap at 3 mm.
 */
export function resolveDisplayedEffectiveSpacingM(config: SimulationConfig): {
  readonly effectiveGapM: number;
  readonly isOverlapping: boolean;
} {
  if (config.gapConvention === 'fixed_chamber_depth') {
    const effectiveThicknessM = resolveAnodeThickness(config).effectiveThicknessM;
    const axialLengthM =
      config.geometry.shape === 'cylindrical' ? config.geometry.heightM : config.geometry.depthM;
    const rawGapM = axialLengthM - effectiveThicknessM;
    if (!Number.isFinite(rawGapM) || rawGapM <= 1e-9) {
      return { effectiveGapM: 0, isOverlapping: true };
    }
    return { effectiveGapM: rawGapM, isOverlapping: false };
  }
  const spacingM = Number.isFinite(config.electrodeSpacingM) ? Math.max(0, config.electrodeSpacingM) : 0;
  return { effectiveGapM: spacingM, isOverlapping: spacingM <= 1e-9 };
}

function mapDimensionToMacroClampKey(
  dim: HighlightedDimension,
  isCylindrical: boolean
): string {
  switch (dim) {
    case 'width':
      return 'chamberWidth';
    case 'height':
      return 'chamberHeight';
    case 'depth':
      return isCylindrical ? 'chamberWidth' : 'chamberDepth';
    case 'spacing':
      return 'electrodeSpacing';
    case 'anodeThickness':
      return 'anodeThickness';
  }
}

/**
 * Resolves the exact localized descriptor (real physical value, axis orientation, distinction note,
 * and visual clamping disclosure) for any interactively focused/edited geometry dimension (#63/#60).
 */
export function resolveHighlightedDimensionDescriptor(
  config: SimulationConfig,
  dimension: HighlightedDimension,
  locale: Locale,
  macroScaleStatus?: MacroScaleStatusSummary
): HighlightedDimensionDescriptor {
  const copy = SCENE_COPY[locale];
  const isCylindrical = config.geometry.shape === 'cylindrical';
  const clampKey = mapDimensionToMacroClampKey(dimension, isCylindrical);
  const isClampedIn3D = Boolean(
    macroScaleStatus &&
      (macroScaleStatus.clampedDimensions.includes(clampKey) ||
        (dimension === 'spacing' && macroScaleStatus.isExploded))
  );

  let title: string;
  let axis: HighlightedDimensionAxis;
  let physicalMeters: number;
  let formatted: { readonly full: string; readonly short: string };
  let distinctionNote: string;
  let isOverlapping = false;

  switch (dimension) {
    case 'width': {
      physicalMeters = config.geometry.widthM;
      axis = isCylindrical ? 'D' : 'Z';
      title = isCylindrical ? copy.dimWidthCylTitle : copy.dimWidthRectTitle;
      formatted = formatExactMillimetreOrCm(physicalMeters, locale, false);
      distinctionNote = isCylindrical ? copy.dimCylindricalNote : copy.dimDepthDistinctionNote;
      break;
    }
    case 'height': {
      physicalMeters = config.geometry.heightM;
      axis = 'Y';
      title = isCylindrical ? copy.dimHeightCylTitle : copy.dimHeightRectTitle;
      formatted = formatExactMillimetreOrCm(physicalMeters, locale, false);
      distinctionNote = isCylindrical ? copy.dimCylindricalNote : copy.dimDepthDistinctionNote;
      break;
    }
    case 'depth': {
      physicalMeters = isCylindrical ? config.geometry.widthM : config.geometry.depthM;
      axis = isCylindrical ? 'D' : 'X';
      title = isCylindrical ? copy.dimDepthCylTitle : copy.dimDepthRectTitle;
      formatted = formatExactMillimetreOrCm(physicalMeters, locale, false);
      distinctionNote = isCylindrical ? copy.dimCylindricalNote : copy.dimDepthDistinctionNote;
      break;
    }
    case 'spacing': {
      const gap = resolveDisplayedEffectiveSpacingM(config);
      physicalMeters = gap.effectiveGapM;
      isOverlapping = gap.isOverlapping;
      axis = 'X';
      title = copy.dimSpacingTitle;
      formatted = formatExactMillimetreOrCm(physicalMeters, locale, true);
      distinctionNote = isOverlapping
        ? copy.dimSpacingOverlapNote
        : config.gapConvention === 'fixed_chamber_depth'
          ? copy.dimSpacingFixedDepthNote
          : copy.dimSpacingConstantGapNote;
      break;
    }
    case 'anodeThickness': {
      physicalMeters = resolveAnodeThickness(config).effectiveThicknessM;
      axis = 'X';
      title = copy.dimAnodeThicknessTitle;
      formatted = formatExactMillimetreOrCm(physicalMeters, locale, true);
      distinctionNote = copy.dimAnodeThicknessNote;
      break;
    }
  }

  const clampDisclosure = isClampedIn3D ? `${copy.dimClampedPrefix} ${formatted.short}` : '';

  return {
    dimension,
    title,
    axis,
    physicalMeters,
    formattedValue: formatted.full,
    shortValue: formatted.short,
    distinctionNote,
    isClampedIn3D,
    clampDisclosure,
    isOverlapping,
    isCylindrical,
  };
}

/**
 * Pure, zero-Three.js 2D SVG cathode pattern class resolver for authentic bare felt / cloth /
 * paper / planar / mesh / foam / granular / catalyst rendering (#61).
 */
export type Cathode2DVisualKind =
  | 'felt'
  | 'cloth'
  | 'paper'
  | 'planar'
  | 'mesh'
  | 'foam'
  | 'granular'
  | 'brush'
  | 'metal'
  | 'catalyst';

export function resolve2DCathodeVisualKind(
  materialId: string,
  chemistryClass: string,
  bareSupportMaterial?: string
): Cathode2DVisualKind {
  const id = materialId.toLowerCase();
  if (id === 'stainless-cathode' || id.includes('stainless') || id.includes('ss-mesh')) {
    return 'mesh';
  }
  if (id.includes('brush')) return 'brush';
  if (id.includes('felt')) return 'felt';
  if (id.includes('paper')) return 'paper';
  if (id.includes('graphite-plate') || id.includes('planar')) return 'planar';
  if (id.includes('foam')) return 'foam';
  if (id.includes('biochar') || id.includes('granular')) return 'granular';
  if (
    id === 'plain-carbon' ||
    (id.includes('cloth') && (id.includes('bare') || chemistryClass === 'carbon'))
  ) {
    return 'cloth';
  }
  if (bareSupportMaterial) {
    const sup = bareSupportMaterial.toLowerCase();
    if (sup.includes('stainless') || sup.includes('mesh') || sup.includes('siatka')) return 'mesh';
    if (sup.includes('brush') || sup.includes('szczotka')) return 'brush';
    if (sup.includes('felt') || sup.includes('filc')) return 'felt';
    if (sup.includes('paper') || sup.includes('papier')) return 'paper';
    if (sup.includes('graphite plate') || sup.includes('płyta')) return 'planar';
    if (sup.includes('foam') || sup.includes('piana')) return 'foam';
    if (sup.includes('biochar') || sup.includes('granular')) return 'granular';
    if (sup.includes('cloth') || sup.includes('tkanina')) return 'cloth';
  }
  if (chemistryClass === 'bare_metal') return 'metal';
  return 'catalyst';
}
