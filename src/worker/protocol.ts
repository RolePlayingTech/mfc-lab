import type {
  HistoryPoint,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
} from '../simulation/types.ts';

export type WorkerCommand =
  | { type: 'init'; config: SimulationConfig }
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'reset'; config?: SimulationConfig }
  | { type: 'step'; dtSeconds: number }
  | { type: 'seekToTime'; targetTimeS: number }
  | { type: 'setSpeed'; speedMultiplier: number }
  | { type: 'updateConfig'; patch: Partial<SimulationConfig> }
  | { type: 'runPolarization' }
  | { type: 'runAnalytics' };

export type WorkerMessage =
  | {
      type: 'snapshot';
      snapshot: SimulationSnapshot;
      history: HistoryPoint[];
      running: boolean;
      speedMultiplier: number;
      config: SimulationConfig;
    }
  | {
      type: 'polarization';
      points: PolarizationPoint[];
    }
  | {
      type: 'analytics';
      points: PolarizationPoint[];
      sensitivity: SensitivityBar[];
    }
  | {
      type: 'error';
      message: string;
    };
