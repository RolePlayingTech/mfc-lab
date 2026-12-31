import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';

/**
 * Matches `@scene-3d`'s `HighlightedDimension` contract so Wave 2 can wire
 * Geometry focus/edit highlighting straight into `StudioScene` & `Reactor2DFallback`.
 */
export type GeometryHighlightDimension =
  | 'width'
  | 'height'
  | 'depth'
  | 'spacing'
  | 'anodeThickness';

/**
 * Formats millimetre dimensions cleanly without trailing `.0`/`,0` on whole numbers
 * (`8` -> `8`, `20` -> `20`, `2.5` -> `2,5` in PL / `2.5` in EN).
 */
export function formatMillimetresCompact(valueMm: number, locale: Locale): string {
  if (!Number.isFinite(valueMm)) return '—';
  const rounded = Math.round(Math.max(0, valueMm) * 10) / 10;
  const isWhole = Math.abs(rounded - Math.round(rounded)) < 1e-6;
  return formatFixedLocale(rounded, isWhole ? 0 : 1, locale);
}

export interface CollapsedGeometrySummaryInput {
  /** Solved effective liquid working volume [mL] from the atomic snapshot. */
  readonly effectiveLiquidVolumeMl: number;
  /** Solved effective active-surface-to-cathode gap [mm] from the atomic snapshot. */
  readonly effectiveGapMm: number;
  /** Requested nominal spacing [mm] from config (used only to detect effective-gap qualifiers). */
  readonly requestedGapMm: number;
  /** True while worker is still computing a newer live edit. */
  readonly isLiveUpdating: boolean;
  readonly updatingLabel: string;
  readonly locale: Locale;
  readonly t: TranslationDictionary;
}

/**
 * Formats the concise single-line summary shown ONLY when the Geometry section is collapsed
 * (Issue #64 Part A). Always reports the effective solved volume and effective surface gap
 * (with explicit qualifier if effective gap differs from requested spacing or while updating),
 * avoiding repetitive slider echoes when expanded.
 */
export function formatCollapsedGeometrySummary(input: CollapsedGeometrySummaryInput): string {
  const {
    effectiveLiquidVolumeMl,
    effectiveGapMm,
    requestedGapMm,
    isLiveUpdating,
    updatingLabel,
    locale,
    t,
  } = input;

  const volText = `${formatFixedLocale(Math.max(0, effectiveLiquidVolumeMl), 0, locale)} ${t.units.milliliters}`;
  const gapDiffersFromRequested = Math.abs(effectiveGapMm - requestedGapMm) > 0.05;
  const gapLabel = gapDiffersFromRequested
    ? t.parameters.geometryGroups.collapsedEffGapLabel
    : t.parameters.geometryGroups.collapsedGapLabel;
  const gapText = `${gapLabel} ${formatMillimetresCompact(effectiveGapMm, locale)} ${t.units.millimeters}`;

  return isLiveUpdating ? `${volText} · ${gapText} · ${updatingLabel}` : `${volText} · ${gapText}`;
}
