export type CameraPreset = 'overview' | 'cutaway' | 'exploded' | 'microscope';

export type SceneVisualMode = 'static' | 'biofilm' | 'flow';

export type StudioTheme = 'light' | 'dark';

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
