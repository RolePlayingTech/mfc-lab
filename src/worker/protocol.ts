import type {
  DominantLossSummary,
  ExperimentDurationDays,
  ExperimentEvent,
  ExperimentRunState,
  HistoryPoint,
  InoculumConditionId,
  PhysicsCheckItem,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
  StabilizationAssessment,
} from '../simulation/types.ts';

export interface QuickPairComparisonResult {
  days: number;
  mode: 'reference' | 'experiment';
  hcellConfig: SimulationConfig;
  hcellSnapshot: SimulationSnapshot;
  hcellPolarization: PolarizationPoint[];
  airConfig: SimulationConfig;
  airSnapshot: SimulationSnapshot;
  airPolarization: PolarizationPoint[];
}

export interface ReferenceDomainState {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  polarization: PolarizationPoint[];
  sensitivity: SensitivityBar[];
  dominantLoss: DominantLossSummary;
  sanityChecks: PhysicsCheckItem[];
  generation: number;
}

export interface ExperimentDomainState {
  config: SimulationConfig;
  initialConfig: SimulationConfig;
  initialCondition: InoculumConditionId;
  durationDays: ExperimentDurationDays;
  snapshot: SimulationSnapshot;
  history: HistoryPoint[];
  events: ExperimentEvent[];
  stabilization: StabilizationAssessment;
  sanityChecks: PhysicsCheckItem[];
  runState: ExperimentRunState;
  running: boolean;
  speedMultiplier: number;
  generation: number;
}

export type WorkerCommand =
  | {
      type: 'init';
      config: SimulationConfig;
      initialCondition?: InoculumConditionId;
      durationDays?: ExperimentDurationDays;
      speedMultiplier?: number;
      requestId?: number;
    }
  | {
      type: 'updateLiveConfig';
      patch: Partial<SimulationConfig>;
      requestId?: number;
    }
  | {
      type: 'setLiveConfig';
      config: SimulationConfig;
      requestId?: number;
    }
  | {
      type: 'refreshReferenceAnalytics';
      requestId?: number;
    }
  | {
      type: 'expPlay';
      requestId?: number;
    }
  | {
      type: 'expPause';
      requestId?: number;
    }
  | {
      type: 'expStep';
      dtSeconds: number;
      requestId?: number;
    }
  | {
      type: 'expSeek';
      targetTimeS: number;
      requestId?: number;
    }
  | {
      type: 'expSetSpeed';
      speedMultiplier: number;
      requestId?: number;
    }
  | {
      type: 'expSetInitialCondition';
      initialCondition: InoculumConditionId;
      requestId?: number;
    }
  | {
      type: 'expSetDuration';
      durationDays: ExperimentDurationDays;
      requestId?: number;
    }
  | {
      type: 'expReset';
      syncFromLive?: boolean;
      initialCondition?: InoculumConditionId;
      durationDays?: ExperimentDurationDays;
      speedMultiplier?: number;
      autoPlay?: boolean;
      requestId?: number;
    }
  | {
      type: 'expApplyIntervention';
      requestId?: number;
    }
  | {
      type: 'runQuickPairCompare';
      days?: number;
      mode?: 'reference' | 'experiment';
      requestId?: number;
    };

export type WorkerMessage =
  | {
      type: 'referenceResult';
      reference: ReferenceDomainState;
      requestId: number;
    }
  | {
      type: 'experimentSnapshot';
      experiment: ExperimentDomainState;
      requestId: number;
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
