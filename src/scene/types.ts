import type { ReactNode } from 'react';

export type CameraPreset = 'overview' | 'cutaway' | 'exploded' | 'microscope';

export type SceneVisualMode = 'static' | 'biofilm' | 'flow';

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
