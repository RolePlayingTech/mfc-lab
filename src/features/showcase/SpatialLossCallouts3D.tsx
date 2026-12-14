import { useEffect, useMemo, useRef } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { Locale } from '../../i18n/types.ts';
import {
  computeAirCathodeLayout,
  computeDualChamberLayout,
} from '../../scene/reactors/sharedHardware.tsx';
import { formatLocaleFixed } from '../../scene/sceneCopy.ts';
import type { StudioTheme } from '../../scene/types.ts';
import { useDisposeGroupOnUnmount } from '../../scene/webglLifecycle.ts';
import type {
  LimitingMechanismDiagnosis,
  LimitingRegimeId,
  SimulationConfig,
  SimulationSnapshot,
} from '../../simulation/types.ts';
import { SHOWCASE_UI } from './ShowcaseChapters.ts';

export interface SpatialLossCallouts3DProps {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  limitingDiagnosis: LimitingMechanismDiagnosis;
  studioTheme: StudioTheme;
  locale: Locale;
  hideCallouts?: boolean;
}

type PinStage = 'anode' | 'electrolyte' | 'cathode' | 'load';

function isStageLimiting(stage: PinStage, primary: LimitingRegimeId): boolean {
  switch (stage) {
    case 'anode':
      return (
        primary === 'anode_activation_or_biofilm_limited' ||
        primary === 'anode_porous_transport_limited' ||
        primary === 'bio_or_cod_supply_limited'
      );
    case 'electrolyte':
      return primary === 'ohmic_limited' || primary === 'circuit_internal_resistance_limited';
    case 'cathode':
      return primary === 'cathode_orr_kinetic_limited' || primary === 'cathode_o2_transport_limited';
    case 'load':
      return primary === 'external_load_dominated' || primary === 'open_circuit';
  }
}

interface PinAnchorSpec {
  id: PinStage;
  anchorPos: [number, number, number];
  labelPos: [number, number, number];
  accentColor: string;
}

/**
 * 3D-Anchored Spatial Voltage-Loss Callouts for Chapter 4 ("Where Every Millivolt Goes").
 *
 * Uses exact parametric coordinates from `computeAirCathodeLayout` / `computeDualChamberLayout`
 * with crisp leader stems + screen-space `@react-three/drei` `<Html>` pins (`pointer-events: none`
 * so dragging the 3D scene never conflicts) highlighting the active limiting mechanism directly
 * from `limitingDiagnosis.primaryMechanism`.
 */
export function SpatialLossCallouts3D({
  config,
  snapshot,
  limitingDiagnosis,
  studioTheme,
  locale,
  hideCallouts = false,
}: SpatialLossCallouts3DProps) {
  const rootRef = useRef<THREE.Group>(null);
  useDisposeGroupOnUnmount(rootRef);
  const ui = SHOWCASE_UI[locale];
  const isDark = studioTheme === 'dark';
  const primaryRegime = limitingDiagnosis.primaryMechanism;

  const pins = useMemo<PinAnchorSpec[]>(() => {
    const isAir = config.topology === 'air-cathode-mfc';
    const layout = isAir
      ? computeAirCathodeLayout(config, 'cutaway', 0)
      : computeDualChamberLayout(config, 'cutaway', 0);

    const { anodeX, cathodeX, halfH, halfZ, baseY } = layout;
    const midX = (anodeX + cathodeX) * 0.5;
    const loadX = midX;
    const loadY = baseY + 0.145;
    const loadZ = halfZ + 0.52;

    // Elevated & fanned out well above the top tie-rod and Ag/AgCl reference probe
    return [
      {
        id: 'anode',
        anchorPos: [anodeX, halfH * 0.24, 0.08],
        labelPos: [anodeX - 0.56, halfH + 0.58, 0.12],
        accentColor: '#f59e0b',
      },
      {
        id: 'electrolyte',
        anchorPos: [midX, 0.06, 0.04],
        labelPos: [midX + 0.02, halfH + 0.88, -0.04],
        accentColor: '#38bdf8',
      },
      {
        id: 'cathode',
        anchorPos: [cathodeX, halfH * 0.24, 0.08],
        labelPos: [cathodeX + 0.6, halfH + 0.54, 0.12],
        accentColor: '#a855f7',
      },
      {
        id: 'load',
        anchorPos: [loadX + 0.34, loadY + 0.1, loadZ + 0.08],
        labelPos: [loadX + 1.22, loadY + 0.24, loadZ + 0.14],
        accentColor: '#14b8a6',
      },
    ];
  }, [config]);

  // Single merged leader-stem LineSegments geometry (strictly disposed on change/unmount)
  const stemGeometry = useMemo(() => {
    const pts: number[] = [];
    for (const p of pins) {
      pts.push(...p.anchorPos, ...p.labelPos);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return geo;
  }, [pins]);

  useEffect(() => {
    return () => {
      stemGeometry.dispose();
    };
  }, [stemGeometry]);

  if (hideCallouts) return null;

  const losses = snapshot.outputs.lossBreakdown;
  const anodeMv = losses.anodeActivationLossV * 1000;
  const ohmicMv = losses.ohmicLossV * 1000;
  const cathodeActMv = losses.cathodeActivationLossV * 1000;
  const cathodeConcMv = losses.concentrationLossV * 1000;
  const cathodeTotalMv = cathodeActMv + cathodeConcMv;
  const termMv = losses.terminalVoltageV * 1000;
  const rOhmic = snapshot.outputs.effectiveInternalResistanceOhm;
  const isL0 = config.fidelity === 'L0';

  return (
    <group ref={rootRef} name="showcase_spatial_loss_callouts">
      {/* Crisp 3D leader stems anchoring each card to its real hardware part */}
      <lineSegments geometry={stemGeometry}>
        <lineBasicMaterial
          color={isDark ? '#94a3b8' : '#475569'}
          transparent
          opacity={0.72}
        />
      </lineSegments>

      {pins.map((pin) => {
        const limiting = isStageLimiting(pin.id, primaryRegime);
        let title: string;
        let primaryVal: string;
        let subVal: string;

        if (pin.id === 'anode') {
          title = ui.lossesPinAnode;
          primaryVal = isL0 ? '0 mV (L0)' : `−${anodeMv.toFixed(0)} mV`;
          subVal = isL0
            ? ui.lossesL0Model
            : `E_an ${(snapshot.anodeOperatingPotentialSheV * 1000).toFixed(0)} mV SHE`;
        } else if (pin.id === 'electrolyte') {
          title =
            config.topology === 'dual-chamber-hcell'
              ? ui.lossesPinElectrolytePem
              : ui.lossesPinElectrolyte;
          primaryVal = `−${ohmicMv.toFixed(0)} mV`;
          subVal = `R_Ω = ${formatLocaleFixed(rOhmic, 1, locale)} Ω`;
        } else if (pin.id === 'cathode') {
          title = ui.lossesPinCathode;
          primaryVal = isL0 ? '0 mV (L0)' : `−${cathodeTotalMv.toFixed(0)} mV`;
          subVal = isL0
            ? ui.lossesL0Model
            : `${ui.lossesActShort} ${cathodeActMv.toFixed(0)} + ${ui.lossesConcShort} ${cathodeConcMv.toFixed(0)} mV`;
        } else {
          title = ui.lossesPinLoad;
          primaryVal = `${termMv.toFixed(0)} mV`;
          subVal = `${snapshot.powerDensityMWPerM2.toFixed(0)} mW/m² · ${formatLocaleFixed(snapshot.outputs.currentA * 1000, 2, locale)} mA`;
        }

        return (
          <group key={pin.id}>
            {/* Physical anchor bead directly on the hardware part (unit geometry + scale -> 0 rebuilds) */}
            <mesh position={pin.anchorPos} scale={limiting ? 0.032 : 0.024}>
              <sphereGeometry args={[1, 12, 12]} />
              <meshStandardMaterial
                color={pin.accentColor}
                emissive={pin.accentColor}
                emissiveIntensity={limiting ? 1.55 : 0.75}
                roughness={0.2}
              />
            </mesh>

            <Html position={pin.labelPos} center zIndexRange={[12, 0]}>
              <div
                className={`showcase-loss-pin stage-${pin.id} ${limiting ? 'is-limiting' : ''} ${isDark ? 'theme-dark' : 'theme-light'}`}
                data-testid={`spatial-loss-pin-${pin.id}`}
                data-limiting={limiting ? 'true' : 'false'}
              >
                <div className="showcase-loss-pin-top">
                  <span className="showcase-loss-pin-dot" style={{ background: pin.accentColor }} />
                  <span className="showcase-loss-pin-label">{title}</span>
                  {limiting && (
                    <span className="showcase-loss-pin-badge">{ui.lossesPinLimiting}</span>
                  )}
                </div>
                <div className="showcase-loss-pin-val">{primaryVal}</div>
                <div className="showcase-loss-pin-sub">{subVal}</div>
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}
