import type { ReactNode } from 'react';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';

export type CameraPreset = 'overview' | 'cutaway' | 'exploded' | 'microscope';

/**
 * Canonical 2-mode visual presentation (#64 Part C):
 * - `'static'`: reactor + biofilm (with full visibility) and zero animation.
 * - `'flow'`: same reactor + biofilm + physics-gated electron, ion, O2, and liquid-flow cues.
 */
export type CanonicalVisualMode = 'static' | 'flow';

export const SCENE_VISUAL_MODES: readonly CanonicalVisualMode[] = ['static', 'flow'] as const;

/**
 * @deprecated Legacy 3-mode value preserved strictly for backward-compatible callers and
 * persisted preferences; normalized to `'static'` by `normalizeVisualMode`.
 */
export type LegacySceneVisualMode = 'biofilm';

/**
 * Visual presentation mode accepted by scene components.
 * Canonical UI modes are `'static' | 'flow'` (`SCENE_VISUAL_MODES`); legacy `'biofilm'`
 * is normalized immediately to `'static'` via `normalizeVisualMode`.
 */
export type SceneVisualMode = CanonicalVisualMode | LegacySceneVisualMode;

/**
 * Safely migrates raw or legacy visual mode values into the canonical 2-mode union (`'static' | 'flow'`).
 * - `'flow'` -> `'flow'`
 * - `'static'` or legacy `'biofilm'` -> `'static'` (improved biofilm visibility is always rendered)
 * - any other / nullish value -> `fallback` (defaults to `'flow'`)
 */
export function normalizeVisualMode(
  raw: unknown,
  fallback: CanonicalVisualMode = 'flow'
): CanonicalVisualMode {
  if (raw === 'flow') return 'flow';
  if (raw === 'static' || raw === 'biofilm') return 'static';
  return fallback;
}

/**
 * Physics-gated animation activity flags derived strictly from the active visual mode
 * and current simulation snapshot/config (never changes solver physics).
 */
export interface FlowVisualActivity {
  readonly visualMode: CanonicalVisualMode;
  readonly electronPulses: boolean;
  readonly ionTransport: boolean;
  readonly liquidFlow: boolean;
  readonly ambientOxygenPlumes: boolean;
  readonly oxygenCrossover: boolean;
  readonly cathodeAerationBubbles: boolean;
  /** True iff at least one continuous flow-mode animation is physically active. */
  readonly hasAnyActiveAnimation: boolean;
}

export function resolveFlowVisualActivity(
  config: Pick<SimulationConfig, 'topology' | 'fidelity' | 'flowRateM3PerS'>,
  snapshot: Pick<SimulationSnapshot, 'oxygenCrossoverFluxMolPerS'> & {
    readonly outputs: Pick<SimulationSnapshot['outputs'], 'currentA'>;
  },
  visualMode: SceneVisualMode
): FlowVisualActivity {
  const mode = normalizeVisualMode(visualMode);
  if (mode === 'static') {
    return {
      visualMode: 'static',
      electronPulses: false,
      ionTransport: false,
      liquidFlow: false,
      ambientOxygenPlumes: false,
      oxygenCrossover: false,
      cathodeAerationBubbles: false,
      hasAnyActiveAnimation: false,
    };
  }

  const hasCurrent = Number.isFinite(snapshot.outputs.currentA) && snapshot.outputs.currentA > 1e-6;
  const hasLiquidFlow = Number.isFinite(config.flowRateM3PerS) && config.flowRateM3PerS > 1e-12;
  const isAirCathode = config.topology === 'air-cathode-mfc';
  const oxygenCrossover =
    isAirCathode &&
    Number.isFinite(snapshot.oxygenCrossoverFluxMolPerS) &&
    snapshot.oxygenCrossoverFluxMolPerS > 1e-10;
  const ambientOxygenPlumes = isAirCathode && (hasCurrent || oxygenCrossover);
  const cathodeAerationBubbles = !isAirCathode && config.fidelity !== 'L0';

  const hasAnyActiveAnimation =
    hasCurrent ||
    hasLiquidFlow ||
    ambientOxygenPlumes ||
    oxygenCrossover ||
    cathodeAerationBubbles;

  return {
    visualMode: 'flow',
    electronPulses: hasCurrent,
    ionTransport: hasCurrent,
    liquidFlow: hasLiquidFlow,
    ambientOxygenPlumes,
    oxygenCrossover,
    cathodeAerationBubbles,
    hasAnyActiveAnimation,
  };
}

/**
 * Reactor geometry dimension highlighted interactively in 3D and 2D when focused/edited (#63/#60).
 */
export type HighlightedDimension =
  | 'width'
  | 'height'
  | 'depth'
  | 'spacing'
  | 'anodeThickness';

export type StudioTheme = 'light' | 'dark';

export type GraphicsQuality = 'high' | 'balanced' | 'eco';

export type GraphicsQualityPreference = 'auto' | GraphicsQuality;

export type L2FieldKey = 'substrate' | 'oxygen' | 'current' | 'phi_s' | 'phi_l' | 'off';

export type ReactorPartId =
  | 'anodeChamber'
  | 'cathodeChamber'
  | 'anodeElectrode'
  | 'cathodeElectrode'
  | 'membrane'
  | 'biofilm'
  | 'externalCircuit'
  | 'airCathodeWindow'
  | 'tieRods'
  | 'tubing'
  | 'referenceProbe';

export interface SceneExportHandle {
  exportSTL: () => void;
  exportOBJ: () => void;
  /** Consolidated entry point for the unified 3D export menu (#64 Part C). */
  exportHardware?: (format: 'stl' | 'obj') => void;
  resetCamera: () => void;
}

/**
 * Optional choreography hook consumed by StudioScene so Showcase / Presentation Mode
 * can smoothly drive camera poses, exploded separation, cutaway visibility, L2 field
 * overlays, and extra 3D annotations inside the exact same WebGL <Canvas>.
 */
export interface ShowcaseDirectorState {
  cameraPos?: [number, number, number];
  cameraTarget?: [number, number, number];
  /** Continuous exploded separation multiplier [0..1.4] (overrides cameraPreset === 'exploded') */
  explodeAmount?: number;
  /** Override front-wall cutaway visibility */
  cutaway?: boolean;
  /** Override active L2 1D porous-anode cross-section field */
  l2Field?: L2FieldKey;
  /** Hide default StudioScene floating HUD overlays when Showcase provides its own chrome */
  hideDefaultHud?: boolean;
  /** Optional gentle turntable orbit speed in rad/s (respects prefers-reduced-motion) */
  autoOrbitSpeed?: number;
  /** Signal for micro-scale EET schematic view override */
  overrideMicroEet?: boolean;
  /** Optional extra R3F elements rendered inside the same <Canvas> */
  extraSceneChildren?: ReactNode;
}
