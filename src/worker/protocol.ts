import type {
  HistoryPoint,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
} from '../simulation/types.ts';

export interface QuickPairComparisonResult {
  days: number;
  hcellConfig: SimulationConfig;
  hcellSnapshot: SimulationSnapshot;
  hcellPolarization: PolarizationPoint[];
  airConfig: SimulationConfig;
  airSnapshot: SimulationSnapshot;
  airPolarization: PolarizationPoint[];
}

export type WorkerCommand =
  | { type: 'init'; config: SimulationConfig; requestId?: number }
  | { type: 'play'; requestId?: number }
  | { type: 'pause'; requestId?: number }
  | { type: 'reset'; config?: SimulationConfig; requestId?: number }
  | { type: 'step'; dtSeconds: number; requestId?: number }
  | { type: 'seekToTime'; targetTimeS: number; requestId?: number }
  | { type: 'setSpeed'; speedMultiplier: number; requestId?: number }
  | { type: 'updateConfig'; patch: Partial<SimulationConfig>; requestId?: number }
  | { type: 'runPolarization'; requestId?: number }
  | { type: 'runAnalytics'; requestId?: number }
  | { type: 'runQuickPairCompare'; days?: number; requestId?: number };

export type WorkerMessage =
  | {
      type: 'snapshot';
      snapshot: SimulationSnapshot;
      history: HistoryPoint[];
      running: boolean;
      speedMultiplier: number;
      config: SimulationConfig;
      generation: number;
      requestId: number;
    }
  | {
      type: 'polarization';
      points: PolarizationPoint[];
      generation: number;
      requestId: number;
      stateTimeS: number;
    }
  | {
      type: 'analytics';
      points: PolarizationPoint[];
      sensitivity: SensitivityBar[];
      generation: number;
      requestId: number;
      stateTimeS: number;
    }
  | {
      type: 'quickPairResult';
      result: QuickPairComparisonResult;
      requestId: number;
    }
  | {
      type: 'error';
      message: string;
      requestId: number;
    };
