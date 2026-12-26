import type { CustomCathodeProfileRevision } from '../data/catalogs/customComponents.ts';
import type { CustomAnodeProfileRevision } from '../data/catalogs/customMaterials.ts';
import type {
  CalibrationProgress,
  CalibrationReport,
  CalibrationTier,
} from '../simulation/calibration.ts';
import type {
  ObservationDataset,
  SplitStrategy,
} from '../simulation/experimentalData.ts';
import type {
  ExperimentProtocolManifest,
  ProtocolIntervention,
} from '../simulation/protocolManifest.ts';
import type {
  DominantLossSummary,
  ExperimentDurationDays,
  ExperimentRunState,
  HistoryPoint,
  InoculumConditionId,
  LimitingMechanismDiagnosis,
  MatchedMaterialCompareKind,
  MatchedMaterialCompareResult,
  PhysicsCheckItem,
  PolarizationAnalysis,
  PolarizationPoint,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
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

export type ReferenceStatus = 'ready' | 'updating' | 'error';

export type WorkerHealth = 'healthy' | 'degraded' | 'fatal';

export interface ReferenceDomainState {
  config: SimulationConfig;
  snapshot: SimulationSnapshot;
  polarization: PolarizationPoint[];
  polarizationAnalysis: PolarizationAnalysis;
  sensitivity: SensitivityBar[];
  dominantLoss: DominantLossSummary;
  limitingDiagnosis: LimitingMechanismDiagnosis;
  sanityChecks: PhysicsCheckItem[];
  generation: number;
  /** Monotonic revision of liveConfig that produced this authoritative reference snapshot */
  liveConfigRevision: number;
}

export interface ExperimentDomainState {
  config: SimulationConfig;
  initialConfig: SimulationConfig;
  initialCondition: InoculumConditionId;
  /** Exact t = 0 simulation state for reproducible v0.8 protocol export & replay */
  initialState?: SimulationState;
  durationDays: ExperimentDurationDays;
  snapshot: SimulationSnapshot;
  history: HistoryPoint[];
  /** Complete immutable intervention schedule (future scheduled events preserved across backward seek) */
  events: ProtocolIntervention[];
  /** Number of interventions in `events` already applied at current snapshot.state.timeS */
  appliedEventCount?: number;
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
      liveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'updateLiveConfig';
      patch: Partial<SimulationConfig>;
      liveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'setLiveConfig';
      config: SimulationConfig;
      liveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'refreshReferenceAnalytics';
      expectedLiveConfigRevision?: number;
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
      expectedLiveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'expSetDuration';
      durationDays: ExperimentDurationDays;
      /**
       * Policy when shortening duration below logged intervention timestamps (`ev.timeS > maxTimeS`).
       * Defaults to `'reject'` so logged interventions are never silently dropped or left invalid.
       */
      futureInterventionsPolicy?: 'reject' | 'prune_future_interventions';
      requestId?: number;
    }
  | {
      type: 'expReset';
      syncFromLive?: boolean;
      initialCondition?: InoculumConditionId;
      durationDays?: ExperimentDurationDays;
      speedMultiplier?: number;
      autoPlay?: boolean;
      expectedLiveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'expReplayProtocol';
      autoPlay?: boolean;
      requestId?: number;
    }
  | {
      type: 'expLoadProtocolManifest';
      manifest: ExperimentProtocolManifest;
      replayToEnd?: boolean;
      autoPlay?: boolean;
      requestId?: number;
    }
  | {
      type: 'expApplyIntervention';
      label?: string;
      expectedLiveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'runQuickPairCompare';
      days?: number;
      mode?: 'reference' | 'experiment';
      requestId?: number;
    }
  | {
      type: 'runMatchedMaterialCompare';
      kind: MatchedMaterialCompareKind;
      compareMaterialId: string;
      baseMaterialId?: string;
      compareCustomAnodeProfile?: CustomAnodeProfileRevision | null;
      compareCustomCathodeProfile?: CustomCathodeProfileRevision | null;
      expectedLiveConfigRevision?: number;
      requestId?: number;
    }
  | {
      type: 'runExperimentalCalibration';
      dataset: ObservationDataset;
      baseConfig?: SimulationConfig;
      tier: CalibrationTier;
      splitStrategy: SplitStrategy;
      autoDropJLimO2?: boolean;
      requestId?: number;
    }
  | {
      type: 'cancelExperimentalCalibration';
      targetRequestId?: number;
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
      type: 'matchedMaterialCompareResult';
      result: MatchedMaterialCompareResult;
      requestId: number;
    }
  | {
      type: 'calibrationProgress';
      progress: CalibrationProgress;
      requestId: number;
    }
  | {
      type: 'calibrationResult';
      report: CalibrationReport;
      requestId: number;
    }
  | {
      type: 'error';
      message: string;
      requestId: number;
    };
