import type { PublishedLiteratureBenchmark } from '../../data/benchmarks/publishedBenchmarks.ts';
import type { ExperimentParameterOverride } from '../../data/catalogs/provenance.ts';
import type { CalibrationReport, CalibrationTier } from '../../simulation/calibration.ts';
import type {
  CsvColumnMapping,
  ObservationMetadata,
  SplitStrategy,
} from '../../simulation/experimentalData.ts';

export interface ValidationSessionState {
  selectedSourceId: string;
  rawCsvText: string | null;
  csvMapping: CsvColumnMapping | null;
  csvMetadata: ObservationMetadata | null;
  selectedBenchmark: PublishedLiteratureBenchmark | null;
  tier: CalibrationTier;
  splitStrategy: SplitStrategy;
  residualMode: 'voltage' | 'power';
  includeRawInExport: boolean;
  calibrationReport: CalibrationReport | null;
  calibrationError: string | null;
  appliedOverridesBackup: readonly ExperimentParameterOverride[] | null;
}

export const INITIAL_VALIDATION_SESSION_STATE: ValidationSessionState = {
  selectedSourceId: '',
  rawCsvText: null,
  csvMapping: null,
  csvMetadata: null,
  selectedBenchmark: null,
  tier: 'tier_1a_whole_cell',
  splitStrategy: 'alternating_loads',
  residualMode: 'voltage',
  includeRawInExport: false,
  calibrationReport: null,
  calibrationError: null,
  appliedOverridesBackup: null,
};
