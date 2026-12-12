import type { L2SpatialProfile } from '../../simulation/types.ts';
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

export interface L2FieldMeta {
  readonly key: ActiveL2FieldKey;
  readonly shortLabel: string;
  readonly titleEn: string;
  readonly titlePl: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly values: readonly number[];
  readonly formatValue: (v: number) => string;
}

export function extractL2FieldMeta(
  profile: L2SpatialProfile,
  field: ActiveL2FieldKey
): L2FieldMeta {
  let values: number[];
  let shortLabel: string;
  let titleEn: string;
  let titlePl: string;
  let unit: string;
  let formatValue: (v: number) => string;

  switch (field) {
    case 'substrate':
      values = profile.substrateKgPerM3.map((v) => v * 1000);
      shortLabel = 'S(x)';
      titleEn = 'Pore substrate COD';
      titlePl = 'Substrat COD w porach';
      unit = 'mg/L';
      formatValue = (v) => v.toFixed(0);
      break;
    case 'oxygen':
      values = profile.oxygenMolPerM3.map((v) => v * 32);
      shortLabel = 'O₂(x)';
      titleEn = 'Dissolved O₂';
      titlePl = 'Rozpuszczony O₂';
      unit = 'mg/L';
      formatValue = (v) => (v < 0.01 && v > 0 ? v.toExponential(1) : v.toFixed(2));
      break;
    case 'current':
      values = [...profile.localFaradaicCurrentDensityApm3];
      shortLabel = 'j_F(x)';
      titleEn = 'Volumetric Faradaic current';
      titlePl = 'Gęstość prądu j_F(x)';
      unit = 'A/m³';
      formatValue = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
      break;
    case 'phi_s':
      values = profile.solidPotentialSheV.map((v) => v * 1000);
      shortLabel = 'φ_s(x)';
      titleEn = 'Solid matrix potential';
      titlePl = 'Potencjał matrycy φ_s';
      unit = 'mV vs SHE';
      formatValue = (v) => v.toFixed(1);
      break;
    case 'phi_l':
      values = profile.electrolytePotentialV.map((v) => v * 1000);
      shortLabel = 'φ_l(x)';
      titleEn = 'Pore electrolyte potential';
      titlePl = 'Potencjał elektrolitu φ_l';
      unit = 'mV';
      formatValue = (v) => v.toFixed(2);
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
