import type { Locale } from '../../i18n/types.ts';
import type { L2SpatialProfile } from '../../simulation/types.ts';
import { formatLocaleFixed } from '../sceneCopy.ts';
import type { L2FieldKey } from '../types.ts';

/**
 * Pure scientific colormap & L2 1D spatial-profile extraction helpers (ZERO Three.js imports)
 * so both 3D WebGL (`L2FieldSlice3D`, `StudioScene`) and No-WebGL 2D (`Reactor2DFallback`)
 * share identical perceptually uniform colormaps without pulling `vendor-three` into 2D bundles.
 */

export type ActiveL2FieldKey = Exclude<L2FieldKey, 'off'>;

type RgbStop = readonly [number, number, number];

// Perceptually uniform scientific colormaps (Viridis, Cividis, Inferno, Plasma, Deep-Teal)
const COLORMAPS: Record<ActiveL2FieldKey, readonly RgbStop[]> = {
  substrate: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  oxygen: [
    [0, 32, 77],
    [42, 74, 114],
    [106, 118, 128],
    [176, 165, 110],
    [253, 234, 69],
  ],
  current: [
    [16, 11, 45],
    [101, 21, 110],
    [186, 54, 85],
    [243, 118, 27],
    [252, 255, 164],
  ],
  phi_s: [
    [13, 8, 135],
    [126, 3, 168],
    [204, 71, 120],
    [248, 149, 64],
    [240, 249, 33],
  ],
  phi_l: [
    [14, 29, 64],
    [20, 92, 138],
    [34, 163, 174],
    [125, 214, 168],
    [244, 247, 172],
  ],
};

export function sampleScientificColormap(
  field: ActiveL2FieldKey,
  tNorm: number
): [number, number, number] {
  const stops = COLORMAPS[field];
  const t = Math.max(0, Math.min(1, Number.isFinite(tNorm) ? tNorm : 0));
  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

export function buildColormapCssGradient(field: ActiveL2FieldKey): string {
  const stops = COLORMAPS[field];
  const parts = stops.map(
    (c, i) => `rgb(${c[0]}, ${c[1]}, ${c[2]}) ${Math.round((i / (stops.length - 1)) * 100)}%`
  );
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

function formatLocaleExponential(value: number, digits: number, locale: Locale): string {
  const raw = value.toExponential(digits);
  return locale === 'pl' ? raw.replace('.', ',') : raw;
}

export interface L2FieldMeta {
  readonly key: ActiveL2FieldKey;
  readonly shortLabel: string;
  readonly titleEn: string;
  readonly titlePl: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly values: readonly number[];
  readonly formatValue: (v: number, localeOverride?: Locale) => string;
}

export function extractL2FieldMeta(
  profile: L2SpatialProfile,
  field: ActiveL2FieldKey,
  locale: Locale = 'en'
): L2FieldMeta {
  let values: number[];
  let shortLabel: string;
  let titleEn: string;
  let titlePl: string;
  let unit: string;
  let formatValue: (v: number, localeOverride?: Locale) => string;

  switch (field) {
    case 'substrate':
      values = profile.substrateKgPerM3.map((v) => v * 1000);
      shortLabel = 'S(x)';
      titleEn = 'Pore substrate COD';
      titlePl = 'Substrat ChZT w porach';
      unit = 'mg/L';
      formatValue = (v, loc = locale) => (Number.isFinite(v) ? formatLocaleFixed(v, 0, loc) : '—');
      break;
    case 'oxygen':
      values = profile.oxygenMolPerM3.map((v) => v * 32);
      shortLabel = 'O₂(x)';
      titleEn = 'Dissolved O₂';
      titlePl = 'Rozpuszczony O₂';
      unit = 'mg/L';
      formatValue = (v, loc = locale) => {
        if (!Number.isFinite(v)) return '—';
        if (v < 0.01 && v > 0) return formatLocaleExponential(v, 1, loc);
        return formatLocaleFixed(v, 2, loc);
      };
      break;
    case 'current':
      values = [...profile.localFaradaicCurrentDensityApm3];
      shortLabel = 'i_v(x)';
      titleEn = 'Volumetric Faradaic current i_v(x)';
      titlePl = 'Objętościowa gęstość prądu i_v(x)';
      unit = 'A/m³';
      formatValue = (v, loc = locale) => {
        if (!Number.isFinite(v)) return '—';
        return Math.abs(v) >= 100 ? formatLocaleFixed(v, 0, loc) : formatLocaleFixed(v, 1, loc);
      };
      break;
    case 'phi_s':
      values = profile.solidPotentialSheV.map((v) => v * 1000);
      shortLabel = 'φ_s(x)';
      titleEn = 'Solid matrix potential';
      titlePl = 'Potencjał matrycy φ_s';
      unit = 'mV vs SHE';
      formatValue = (v, loc = locale) => (Number.isFinite(v) ? formatLocaleFixed(v, 1, loc) : '—');
      break;
    case 'phi_l':
      values = profile.electrolytePotentialV.map((v) => v * 1000);
      shortLabel = 'φ_l(x)';
      titleEn = 'Pore electrolyte potential';
      titlePl = 'Potencjał elektrolitu φ_l';
      unit = 'mV';
      formatValue = (v, loc = locale) => (Number.isFinite(v) ? formatLocaleFixed(v, 2, loc) : '—');
      break;
  }

  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = 0;
    max = 1;
  }

  return {
    key: field,
    shortLabel,
    titleEn,
    titlePl,
    unit,
    min,
    max,
    values,
    formatValue,
  };
}

export interface L2ActiveZoneMetrics {
  /** Normalized x/L_a where the 10% cumulative Faradaic current threshold begins [0..1] */
  readonly startFrac: number;
  /** Normalized x/L_a where the 90% cumulative Faradaic current threshold ends [0..1] */
  readonly endFrac: number;
  /** Normalized x/L_a of maximum volumetric Faradaic current i_v(x) [0..1] */
  readonly peakFrac: number;
  /** Physical span of the computed 80% Faradaic reaction zone [mm] */
  readonly activeDepthMm: number;
  /** Fraction of porous anode volume under anoxic conditions [0..1] */
  readonly anoxicFraction: number;
}

/**
 * Computes the exact Faradaic active reaction-zone bracket along x ∈ [0, L_a]
 * strictly from the L2 finite-volume solver array `localFaradaicCurrentDensityApm3`.
 * Returns null if there is no measurable Faradaic current (e.g. OCV).
 */
export function computeL2ActiveZoneMetrics(
  profile: L2SpatialProfile | null
): L2ActiveZoneMetrics | null {
  if (!profile) return null;
  const iv = profile.localFaradaicCurrentDensityApm3;
  const n = iv.length;
  if (n < 2) return null;

  let total = 0;
  let peakVal = -Infinity;
  let peakIdx = n - 1;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Number.isFinite(iv[i]) ? iv[i] : 0);
    total += v;
    if (v > peakVal) {
      peakVal = v;
      peakIdx = i;
    }
  }
  if (total <= 1e-6) return null;

  let cum = 0;
  let startIdx = 0;
  let endIdx = n - 1;
  let foundStart = false;
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, Number.isFinite(iv[i]) ? iv[i] : 0);
    cum += v;
    const frac = cum / total;
    if (!foundStart && frac >= 0.1) {
      startIdx = i;
      foundStart = true;
    }
    if (frac >= 0.9) {
      endIdx = i;
      break;
    }
  }

  const startFrac = Math.max(0, Math.min(1, startIdx / Math.max(1, n - 1)));
  const endFrac = Math.max(startFrac + 0.04, Math.min(1, endIdx / Math.max(1, n - 1)));
  const peakFrac = Math.max(0, Math.min(1, peakIdx / Math.max(1, n - 1)));
  const activeDepthMm = (endFrac - startFrac) * profile.anodeThicknessM * 1000;

  return {
    startFrac,
    endFrac,
    peakFrac,
    activeDepthMm,
    anoxicFraction: profile.anoxicFraction,
  };
}
