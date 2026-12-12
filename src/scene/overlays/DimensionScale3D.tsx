import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CameraPreset } from '../types.ts';

export interface ScaleBarMetrics {
  readonly label: string;
  readonly barWidthPx: number;
  readonly isMicro: boolean;
}

const NICE_MACRO_METERS = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1];
const NICE_MICRO_UM = [10, 20, 50, 100, 200];

function formatMacroMeters(m: number): string {
  if (m < 0.01) return `${Math.round(m * 1000)} mm`;
  return `${(m * 100).toFixed(m * 100 < 1 ? 1 : 0)} cm`;
}

/**
 * Lightweight R3F camera probe inside `<Canvas>` that computes the live physical-to-pixel
 * scale bar width from camera FOV, viewport height, and target distance.
 *
 * Strictly throttled/epsilon-gated (only notifies when bar pixel width shifts by >= 2 px or
 * label changes) so zero per-frame React state churn occurs.
 */
export function CameraScaleProbe({
  reactorScaleUnitsPerM,
  targetVec,
  cameraPreset,
  biofilmThicknessUm,
  onScaleChange,
}: {
  reactorScaleUnitsPerM: number;
  targetVec: [number, number, number];
  cameraPreset: CameraPreset;
  biofilmThicknessUm: number;
  onScaleChange: (metrics: ScaleBarMetrics) => void;
}) {
  const { camera, size } = useThree();
  const targetScratch = useRef(new THREE.Vector3(...targetVec));
  const lastReported = useRef<{ label: string; px: number; isMicro: boolean }>({
    label: '',
    px: 0,
    isMicro: false,
  });

  useFrame(() => {
    if (size.height <= 0) return;
    targetScratch.current.set(targetVec[0], targetVec[1], targetVec[2]);
    const dist = Math.max(0.25, camera.position.distanceTo(targetScratch.current));
    const fovDeg = 'fov' in camera && typeof camera.fov === 'number' ? camera.fov : 40;
    const visibleHeightUnits = 2 * Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5)) * dist;
    const pxPerSceneUnit = size.height / Math.max(1e-4, visibleHeightUnits);

    let label: string;
    let barWidthPx: number;
    const isMicro = cameraPreset === 'microscope';

    if (isMicro) {
      // Microscope view renders a ~250 um micro-colony field across ~0.55 scene units
      // (calibrating visual scale bar honestly to the magnified biofilm micro-field)
      const visualFieldUm = Math.max(120, biofilmThicknessUm * 3.8);
      const pxPerUm = (pxPerSceneUnit * 0.55) / visualFieldUm;
      let bestUm = NICE_MICRO_UM[2];
      let bestErr = Infinity;
      for (const um of NICE_MICRO_UM) {
        const w = um * pxPerUm;
        if (w >= 46 && w <= 132) {
          const err = Math.abs(w - 84);
          if (err < bestErr) {
            bestErr = err;
            bestUm = um;
          }
        }
      }
      label = `${bestUm} µm`;
      barWidthPx = Math.round(THREE.MathUtils.clamp(bestUm * pxPerUm, 44, 136));
    } else {
      const pxPerMeter = pxPerSceneUnit * reactorScaleUnitsPerM;
      let bestM = NICE_MACRO_METERS[3];
      let bestErr = Infinity;
      for (const m of NICE_MACRO_METERS) {
        const w = m * pxPerMeter;
        if (w >= 44 && w <= 136) {
          const err = Math.abs(w - 86);
          if (err < bestErr) {
            bestErr = err;
            bestM = m;
          }
        }
      }
      label = formatMacroMeters(bestM);
      barWidthPx = Math.round(THREE.MathUtils.clamp(bestM * pxPerMeter, 44, 136));
    }

    const prev = lastReported.current;
    if (
      prev.label !== label ||
      prev.isMicro !== isMicro ||
      Math.abs(prev.px - barWidthPx) >= 2
    ) {
      lastReported.current = { label, px: barWidthPx, isMicro };
      onScaleChange({ label, barWidthPx, isMicro });
    }
  });

  return null;
}

/**
 * On-canvas Physical Dimension & Scale Bar Overlay (`cm`/`mm` in macro views, `µm` in Microscope).
 * Explicitly separates physical anode thickness `L_a`, gap `d_ac`, and magnified biofilm thickness `δ_b`.
 */
export function DimensionScaleHud({
  metrics,
  anodeThicknessMm,
  spacingCm,
  biofilmThicknessUm,
  biofilmCoverage,
  locale,
}: {
  metrics: ScaleBarMetrics;
  anodeThicknessMm: number;
  spacingCm: number;
  biofilmThicknessUm: number;
  biofilmCoverage: number;
  locale: 'en' | 'pl';
}) {
  const isPl = locale === 'pl';
  return (
    <div
      className="studio-scale-hud"
      data-testid="dimension-scale-hud"
      aria-label={isPl ? 'Skala fizyczna reaktora' : 'Physical reactor scale bar'}
    >
      <div className="studio-scale-bar-row">
        <span className="studio-scale-track" style={{ width: `${metrics.barWidthPx}px` }}>
          <span className="studio-scale-tick left" />
          <span className="studio-scale-tick mid" />
          <span className="studio-scale-tick right" />
        </span>
        <strong className="studio-scale-value">{metrics.label}</strong>
        {metrics.isMicro && (
          <span className="studio-scale-micro-tag">
            {isPl ? 'Mikro-interfejs' : 'Micro-interface'}
          </span>
        )}
      </div>

      <div className="studio-scale-dims">
        <span>
          L<sub>a</sub> {anodeThicknessMm.toFixed(1)} mm
        </span>
        <span className="studio-scale-sep">·</span>
        <span>
          d<sub>ac</sub> {spacingCm.toFixed(1)} cm
        </span>
        {biofilmCoverage > 0 && (
          <>
            <span className="studio-scale-sep">·</span>
            <span>
              δ<sub>b</sub> {biofilmThicknessUm.toFixed(0)} µm
              {!metrics.isMicro && (
                <em className="studio-scale-mag">
                  {' '}
                  ({isPl ? 'powiększ. makro' : 'macro mag.'})
                </em>
              )}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
