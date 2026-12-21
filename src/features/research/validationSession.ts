import type { PublishedLiteratureBenchmark } from '../../data/benchmarks/publishedBenchmarks.ts';
import type { CustomAnodeProfileRevision } from '../../data/catalogs/customMaterials.ts';
import type { ExperimentParameterOverride } from '../../data/catalogs/provenance.ts';
import type { Locale } from '../../i18n/types.ts';
import {
  buildCalibrationConfigSignature,
  buildCalibrationInputIdentity,
  buildDatasetInputIdentity,
  type CalibrationProgress,
  type CalibrationReport,
  type CalibrationTier,
} from '../../simulation/calibration.ts';
import { cloneConfig } from '../../simulation/engine.ts';
import type {
  CsvColumnMapping,
  ObservationDataset,
  ObservationMetadata,
  ReplicateGroup,
  SplitStrategy,
} from '../../simulation/experimentalData.ts';
import type { SimulationConfig } from '../../simulation/types.ts';
import type {
  ComputeWorkerCommand,
  ComputeWorkerMessage,
  ValidationPreviewRequest,
  ValidationPreviewResult,
} from '../../worker/compute.worker.ts';

// ============================================================================
// Dataset-to-Custom-Material Revision Binding & Applicability Checks (Issue #45)
// ============================================================================

/**
 * Explicit local-first binding associating an imported experimental dataset with an
 * immutable custom electrode material revision, sample code, and preparation batch (#45).
 */
export interface DatasetCustomMaterialBinding {
  readonly profileId: string;
  readonly revisionId: string;
  readonly revisionNumber: number;
  readonly contentHash: string;
  readonly profileName: string;
  readonly sampleCode?: string;
  readonly batchId?: string;
  readonly variantLabel?: string;
  readonly boundAtUtc: string;
}

export function createDatasetMaterialBindingFromProfile(
  profile: CustomAnodeProfileRevision,
  overrides?: {
    readonly sampleCode?: string;
    readonly batchId?: string;
    readonly variantLabel?: string;
    readonly boundAtUtc?: string;
  }
): DatasetCustomMaterialBinding {
  const sampleCode =
    overrides?.sampleCode !== undefined ? overrides.sampleCode : profile.sampleCode;
  const batchId =
    overrides?.batchId !== undefined ? overrides.batchId : profile.characterization.batchId;
  const variantLabel =
    overrides?.variantLabel !== undefined
      ? overrides.variantLabel
      : profile.characterization.variantLabel;
  return Object.freeze({
    profileId: profile.profileId,
    revisionId: profile.revisionId,
    revisionNumber: profile.revisionNumber,
    contentHash: profile.contentHash,
    profileName: profile.name,
    ...(sampleCode && sampleCode.trim().length > 0 ? { sampleCode: sampleCode.trim() } : {}),
    ...(batchId && batchId.trim().length > 0 ? { batchId: batchId.trim() } : {}),
    ...(variantLabel && variantLabel.trim().length > 0 ? { variantLabel: variantLabel.trim() } : {}),
    boundAtUtc: overrides?.boundAtUtc ?? new Date().toISOString(),
  });
}

export function buildDatasetMaterialBindingKey(
  binding: DatasetCustomMaterialBinding | null | undefined
): string {
  if (!binding) return 'unbound';
  return JSON.stringify({
    profileId: binding.profileId,
    revisionId: binding.revisionId,
    revisionNumber: binding.revisionNumber,
    contentHash: binding.contentHash,
    sampleCode: binding.sampleCode ?? null,
    batchId: binding.batchId ?? null,
    variantLabel: binding.variantLabel ?? null,
  });
}

export type DatasetMaterialMatchStatus =
  | 'unbound'
  | 'exact_match'
  | 'revision_mismatch'
  | 'profile_mismatch'
  | 'builtin_active_mismatch';

export interface DatasetMaterialApplicabilityCheck {
  readonly status: DatasetMaterialMatchStatus;
  readonly matchesActiveConfig: boolean;
  readonly bound: DatasetCustomMaterialBinding | null;
  readonly activeProfileId: string | null;
  readonly activeRevisionId: string | null;
  readonly activeRevisionNumber: number | null;
  readonly activeContentHash: string | null;
  readonly activeProfileName: string | null;
  readonly activeAnodeMaterialId: string;
}

/**
 * Evaluates whether the active session anode matches the custom material profile/revision
 * bound to the current experimental dataset (Issue #45).
 */
export function checkDatasetMaterialApplicability(
  config: SimulationConfig,
  binding: DatasetCustomMaterialBinding | null | undefined
): DatasetMaterialApplicabilityCheck {
  const activeCustom = config.customAnodeProfile ?? null;
  const base = {
    bound: binding ?? null,
    activeProfileId: activeCustom?.profileId ?? null,
    activeRevisionId: activeCustom?.revisionId ?? null,
    activeRevisionNumber: activeCustom?.revisionNumber ?? null,
    activeContentHash: activeCustom?.contentHash ?? null,
    activeProfileName: activeCustom?.name ?? null,
    activeAnodeMaterialId: config.anodeMaterialId,
  };
  if (!binding) {
    return { ...base, status: 'unbound', matchesActiveConfig: true };
  }
  if (!activeCustom || config.anodeMaterialId !== activeCustom.profileId) {
    return { ...base, status: 'builtin_active_mismatch', matchesActiveConfig: false };
  }
  if (activeCustom.profileId !== binding.profileId) {
    return { ...base, status: 'profile_mismatch', matchesActiveConfig: false };
  }
  if (
    activeCustom.revisionId !== binding.revisionId ||
    activeCustom.contentHash !== binding.contentHash
  ) {
    return { ...base, status: 'revision_mismatch', matchesActiveConfig: false };
  }
  return { ...base, status: 'exact_match', matchesActiveConfig: true };
}

export interface CalibrationMaterialApplicabilityResult {
  readonly matches: boolean;
  readonly kind:
    | 'match'
    | 'calibrated_custom_revision_changed'
    | 'calibrated_custom_profile_changed'
    | 'calibrated_anode_material_changed'
    | 'dataset_binding_mismatch';
  readonly calibratedLabel?: string;
  readonly activeLabel?: string;
}

/**
 * Checks whether the current active config's anode material/revision matches both the
 * calibrated source snapshot's anode and any dataset-bound custom anode revision (#45).
 */
export function checkCalibrationMaterialApplicability(
  config: SimulationConfig,
  snapshot: CalibrationSourceSnapshot | null,
  datasetBinding: DatasetCustomMaterialBinding | null
): CalibrationMaterialApplicabilityResult {
  const activeCustom = config.customAnodeProfile ?? null;
  const activeLabel = activeCustom
    ? `${activeCustom.name} (rev #${activeCustom.revisionNumber}, ${activeCustom.contentHash.slice(0, 8)})`
    : config.anodeMaterialId;

  if (snapshot) {
    const snapCustom = snapshot.baseConfig.customAnodeProfile ?? null;
    if (snapCustom) {
      const snapLabel = `${snapCustom.name} (rev #${snapCustom.revisionNumber}, ${snapCustom.contentHash.slice(0, 8)})`;
      if (!activeCustom || config.anodeMaterialId !== activeCustom.profileId) {
        return {
          matches: false,
          kind: 'calibrated_anode_material_changed',
          calibratedLabel: snapLabel,
          activeLabel,
        };
      }
      if (activeCustom.profileId !== snapCustom.profileId) {
        return {
          matches: false,
          kind: 'calibrated_custom_profile_changed',
          calibratedLabel: snapLabel,
          activeLabel,
        };
      }
      if (
        activeCustom.revisionId !== snapCustom.revisionId ||
        activeCustom.contentHash !== snapCustom.contentHash
      ) {
        return {
          matches: false,
          kind: 'calibrated_custom_revision_changed',
          calibratedLabel: snapLabel,
          activeLabel,
        };
      }
    } else if (snapshot.baseConfig.anodeMaterialId !== config.anodeMaterialId) {
      return {
        matches: false,
        kind: 'calibrated_anode_material_changed',
        calibratedLabel: snapshot.baseConfig.anodeMaterialId,
        activeLabel,
      };
    }
  }

  const effectiveBinding = snapshot?.datasetMaterialBinding ?? datasetBinding;
  if (effectiveBinding) {
    const dsCheck = checkDatasetMaterialApplicability(config, effectiveBinding);
    if (!dsCheck.matchesActiveConfig) {
      return {
        matches: false,
        kind: 'dataset_binding_mismatch',
        calibratedLabel: `${effectiveBinding.profileName} (rev #${effectiveBinding.revisionNumber}, ${effectiveBinding.contentHash.slice(0, 8)})`,
        activeLabel,
      };
    }
  }

  return { matches: true, kind: 'match' };
}

export function isCalibrationStaleForMaterialBinding(
  snapshot: CalibrationSourceSnapshot | null,
  currentBinding: DatasetCustomMaterialBinding | null
): boolean {
  if (!snapshot) return false;
  return (
    buildDatasetMaterialBindingKey(snapshot.datasetMaterialBinding ?? null) !==
    buildDatasetMaterialBindingKey(currentBinding)
  );
}

// ============================================================================
// Feature-Local Bilingual Copy for #52 & #45 (Keeps shared src/i18n/* untouched)
// ============================================================================

export interface ValidationLocalDictionary {
  readonly identityMismatchError: string;
  readonly missingIdentityKeyError: string;
  readonly unexpectedWorkerCancelError: string;
  readonly retryCalibrationBtn: string;
  readonly bindingSectionTitle: string;
  readonly bindingRevisionLabel: string;
  readonly bindingUnboundOption: string;
  readonly bindingActiveTag: string;
  readonly bindingArchivedTag: string;
  readonly bindActiveCustomBtn: string;
  readonly clearBindingBtn: string;
  readonly sampleCodeLabel: string;
  readonly sampleCodePlaceholder: string;
  readonly batchIdLabel: string;
  readonly batchIdPlaceholder: string;
  readonly matchExactBadge: string;
  readonly matchRevisionMismatchBadge: string;
  readonly matchProfileMismatchBadge: string;
  readonly matchBuiltinMismatchBadge: string;
  readonly mismatchRevisionDetailPrefix: string;
  readonly mismatchProfileDetailPrefix: string;
  readonly mismatchBuiltinDetailPrefix: string;
  readonly mismatchActiveSuffix: string;
  readonly mismatchApplicabilityHint: string;
  readonly domainMaterialViolationPrefix: string;
  readonly domainMaterialViolationVs: string;
  readonly reportCustomMaterialLabel: string;
  readonly reportActiveAnodeLabel: string;
  readonly reportDatasetBoundMaterialLabel: string;
  readonly noCustomLibraryHint: string;
}

export const VALIDATION_LOCAL_I18N: Readonly<Record<Locale, ValidationLocalDictionary>> = {
  en: {
    identityMismatchError:
      'Calibration result was rejected because its input identity did not match the dispatched configuration/dataset snapshot. Re-run calibration against the current inputs.',
    missingIdentityKeyError:
      'Calibration result was rejected because the worker reply omitted a required input identity key. Re-run calibration to obtain a verified report.',
    unexpectedWorkerCancelError:
      'Calibration worker cancelled the job unexpectedly before completion. Click Retry Calibration to run again.',
    retryCalibrationBtn: 'Retry Calibration',
    bindingSectionTitle: 'Custom electrode material revision & sample binding',
    bindingRevisionLabel: 'Bound custom anode revision',
    bindingUnboundOption: 'None (built-in or unbound dataset)',
    bindingActiveTag: 'active',
    bindingArchivedTag: 'archived',
    bindActiveCustomBtn: 'Bind active custom anode',
    clearBindingBtn: 'Clear binding',
    sampleCodeLabel: 'Sample code',
    sampleCodePlaceholder: 'e.g. AP-700-A1',
    batchIdLabel: 'Batch / lot ID',
    batchIdPlaceholder: 'e.g. B2026-04',
    matchExactBadge: 'Exact custom revision match',
    matchRevisionMismatchBadge: 'Custom revision differs',
    matchProfileMismatchBadge: 'Different custom profile active',
    matchBuiltinMismatchBadge: 'Built-in anode active (dataset bound to custom)',
    mismatchRevisionDetailPrefix: 'Dataset is bound to',
    mismatchProfileDetailPrefix: 'Dataset is bound to custom profile',
    mismatchBuiltinDetailPrefix: 'Dataset is bound to custom anode',
    mismatchActiveSuffix: 'while active reactor uses',
    mismatchApplicabilityHint:
      'Calibration or evaluation across different electrode revisions represents extrapolation outside the bound material revision.',
    domainMaterialViolationPrefix: 'Anode material / revision mismatch:',
    domainMaterialViolationVs: 'vs active',
    reportCustomMaterialLabel: 'Custom anode',
    reportActiveAnodeLabel: 'Calibrated anode',
    reportDatasetBoundMaterialLabel: 'Dataset-bound custom anode',
    noCustomLibraryHint:
      'Create or select a custom anode profile in "My materials" to bind local datasets to an exact material revision, sample code, and batch.',
  },
  pl: {
    identityMismatchError:
      'Wynik kalibracji został odrzucony, ponieważ jego klucz tożsamości wejść nie zgadzał się z wysłanym zamrożonym zrzutem konfiguracji/zbioru danych. Uruchom kalibrację ponownie dla bieżących wejść.',
    missingIdentityKeyError:
      'Wynik kalibracji został odrzucony, ponieważ odpowiedź wątku roboczego nie zawierała wymaganego klucza tożsamości wejść. Uruchom kalibrację ponownie, aby uzyskać zweryfikowany raport.',
    unexpectedWorkerCancelError:
      'Wątek roboczy kalibracji nieoczekiwanie anulował zadanie przed zakończeniem. Kliknij „Ponów kalibrację”, aby uruchomić ponownie.',
    retryCalibrationBtn: 'Ponów kalibrację',
    bindingSectionTitle: 'Powiązanie z rewizją własnego materiału elektrody i próbką',
    bindingRevisionLabel: 'Powiązana rewizja własnej anody',
    bindingUnboundOption: 'Brak (materiał wbudowany lub zbiór niepowiązany)',
    bindingActiveTag: 'aktywna',
    bindingArchivedTag: 'zarchiwizowana',
    bindActiveCustomBtn: 'Powiąż aktywną własną anodę',
    clearBindingBtn: 'Usuń powiązanie',
    sampleCodeLabel: 'Kod próbki',
    sampleCodePlaceholder: 'np. AP-700-A1',
    batchIdLabel: 'ID partii / serii',
    batchIdPlaceholder: 'np. B2026-04',
    matchExactBadge: 'Zgodna rewizja własnego materiału',
    matchRevisionMismatchBadge: 'Inna rewizja własnego materiału',
    matchProfileMismatchBadge: 'Aktywny inny profil własny',
    matchBuiltinMismatchBadge: 'Aktywna anoda wbudowana (zbiór powiązany z własną)',
    mismatchRevisionDetailPrefix: 'Zbiór danych jest powiązany z',
    mismatchProfileDetailPrefix: 'Zbiór danych jest powiązany z profilem własnym',
    mismatchBuiltinDetailPrefix: 'Zbiór danych jest powiązany z własną anodą',
    mismatchActiveSuffix: 'natomiast aktywny reaktor używa',
    mismatchApplicabilityHint:
      'Kalibracja lub ocena dla innej rewizji elektrody stanowi ekstrapolację poza powiązaną rewizję materiału.',
    domainMaterialViolationPrefix: 'Niezgodność materiału / rewizji anody:',
    domainMaterialViolationVs: 'wobec aktywnej',
    reportCustomMaterialLabel: 'Własna anoda',
    reportActiveAnodeLabel: 'Skalibrowana anoda',
    reportDatasetBoundMaterialLabel: 'Anoda powiązana ze zbiorem',
    noCustomLibraryHint:
      'Utwórz lub wybierz własny profil anody w zakładce „Moje materiały”, aby powiązać lokalny zbiór danych z dokładną rewizją materiału, kodem próbki i partią.',
  },
};

/**
 * Immutable snapshot of the exact inputs dispatched to a calibration job (Issue #36 & #52).
 * Preserves provenance for export and prevents current-session inputs from being paired
 * with a stale report produced under different config, dataset, mapping, split, or tier.
 */
export interface CalibrationSourceSnapshot {
  readonly inputIdentityKey: string;
  readonly configSignature: string;
  readonly datasetIdentityKey: string;
  readonly baseConfig: SimulationConfig;
  readonly dataset: ObservationDataset;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly tier: CalibrationTier;
  readonly datasetMaterialBinding?: DatasetCustomMaterialBinding | null;
  readonly dispatchedAt: string;
}

export interface ValidationSessionState {
  selectedSourceId: string;
  rawCsvText: string | null;
  csvMapping: CsvColumnMapping | null;
  csvMetadata: ObservationMetadata | null;
  datasetMaterialBinding: DatasetCustomMaterialBinding | null;
  selectedBenchmark: PublishedLiteratureBenchmark | null;
  tier: CalibrationTier;
  splitStrategy: SplitStrategy;
  residualMode: 'voltage' | 'power';
  includeRawInExport: boolean;
  calibrationReport: CalibrationReport | null;
  calibrationSourceSnapshot: CalibrationSourceSnapshot | null;
  calibrationError: string | null;
  appliedOverridesBackup: readonly ExperimentParameterOverride[] | null;
}

export const INITIAL_VALIDATION_SESSION_STATE: ValidationSessionState = {
  selectedSourceId: '',
  rawCsvText: null,
  csvMapping: null,
  csvMetadata: null,
  datasetMaterialBinding: null,
  selectedBenchmark: null,
  tier: 'tier_1a_whole_cell',
  splitStrategy: 'alternating_loads',
  residualMode: 'voltage',
  includeRawInExport: false,
  calibrationReport: null,
  calibrationSourceSnapshot: null,
  calibrationError: null,
  appliedOverridesBackup: null,
};

// ============================================================================
// Immutable Validation / Benchmark Preview Identity & Controller (Issue #31)
// ============================================================================

export type ValidationPreviewStatus = 'idle' | 'pending' | 'ready' | 'error';
export type ValidationPreviewErrorKind = 'worker_error' | 'cancelled';

export interface ValidationPreviewState {
  readonly status: ValidationPreviewStatus;
  readonly requestedIdentityKey: string | null;
  readonly resultIdentityKey: string | null;
  readonly resultJobId: number | null;
  readonly result: ValidationPreviewResult | null;
  readonly errorKind: ValidationPreviewErrorKind | null;
  readonly errorMessage: string | null;
}

export const INITIAL_VALIDATION_PREVIEW_STATE: ValidationPreviewState = {
  status: 'idle',
  requestedIdentityKey: null,
  resultIdentityKey: null,
  resultJobId: null,
  result: null,
  errorKind: null,
  errorMessage: null,
};

export interface ValidationPreviewIdentityParams {
  readonly config: SimulationConfig;
  readonly isL0: boolean;
  readonly selectedBenchmark: PublishedLiteratureBenchmark | null;
  readonly activeDataset: ObservationDataset | null;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly splitGroups: readonly ReplicateGroup[];
  /** Pass null whenever calibrationReport is stale so mismatched overrides cannot affect preview identity */
  readonly effectiveCalibrationReport: CalibrationReport | null;
}

/**
 * Builds the canonical immutable input identity key binding validation/benchmark preview outputs
 * to exact config/fidelity, dataset/mapping/split, benchmark ID, and active calibration report.
 */
export function buildValidationPreviewIdentityKey(
  params: ValidationPreviewIdentityParams
): string {
  const report = params.effectiveCalibrationReport;
  const reportBinding =
    report && report.ok
      ? {
          key: report.inputIdentityKey ?? report.calibratedConfigSignature ?? report.createdAt,
          overrides: report.recommendedOverrides.map((o) => [o.parameterPath, String(o.overrideValue)]),
        }
      : null;

  return JSON.stringify({
    configSignature: buildCalibrationConfigSignature(params.config),
    isL0: params.isL0,
    benchmarkId: params.selectedBenchmark?.id ?? null,
    datasetKey:
      params.activeDataset && params.activeDataset.accepted
        ? buildDatasetInputIdentity(
            params.activeDataset,
            params.mapping,
            params.splitStrategy,
            params.splitGroups
          )
        : null,
    reportBinding,
  });
}

export interface ValidationPreviewView {
  readonly status: ValidationPreviewStatus;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly isCurrent: boolean;
  readonly liveDatasetEvaluation: ValidationPreviewResult['liveDatasetEvaluation'];
  readonly benchmarkEvaluation: ValidationPreviewResult['benchmarkEvaluation'];
  readonly errorKind: ValidationPreviewErrorKind | null;
  readonly errorMessage: string | null;
}

/**
 * Pure synchronous render-time selector guaranteeing prior preview results can NEVER appear
 * under new benchmark/dataset/config labels, even during the debounce window before effects run.
 */
export function selectValidationPreviewView(
  state: ValidationPreviewState,
  currentIdentityKey: string | null,
  hasPreviewWork: boolean
): ValidationPreviewView {
  if (!hasPreviewWork || currentIdentityKey === null) {
    return {
      status: 'idle',
      isPending: false,
      isError: false,
      isCurrent: false,
      liveDatasetEvaluation: null,
      benchmarkEvaluation: null,
      errorKind: null,
      errorMessage: null,
    };
  }

  if (
    state.status === 'ready' &&
    state.resultIdentityKey === currentIdentityKey &&
    state.result !== null
  ) {
    return {
      status: 'ready',
      isPending: false,
      isError: false,
      isCurrent: true,
      liveDatasetEvaluation: state.result.liveDatasetEvaluation,
      benchmarkEvaluation: state.result.benchmarkEvaluation,
      errorKind: null,
      errorMessage: null,
    };
  }

  if (state.status === 'error' && state.requestedIdentityKey === currentIdentityKey) {
    return {
      status: 'error',
      isPending: false,
      isError: true,
      isCurrent: false,
      liveDatasetEvaluation: null,
      benchmarkEvaluation: null,
      errorKind: state.errorKind,
      errorMessage: state.errorMessage,
    };
  }

  // Synchronous pending state whenever identity changed or worker has not completed matching job
  return {
    status: 'pending',
    isPending: true,
    isError: false,
    isCurrent: false,
    liveDatasetEvaluation: null,
    benchmarkEvaluation: null,
    errorKind: null,
    errorMessage: null,
  };
}

export interface PreviewWorkerLike {
  onmessage: ((event: MessageEvent<ComputeWorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage: (cmd: ComputeWorkerCommand) => void;
  terminate: () => void;
}

export interface ValidationPreviewControllerOptions {
  readonly createWorker: () => PreviewWorkerLike;
  readonly onStateChange: (state: ValidationPreviewState) => void;
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface ValidationPreviewController {
  readonly schedule: (
    identityKey: string,
    request: ValidationPreviewRequest,
    debounceMs: number
  ) => void;
  readonly retry: (identityKey: string, request: ValidationPreviewRequest) => void;
  readonly clear: () => void;
  readonly dispose: () => void;
  readonly getState: () => ValidationPreviewState;
}

/**
 * Deterministic, injectable off-thread validation preview controller (Issue #31):
 * - Marks pending synchronously and clears stale results on input identity changes.
 * - Matches replies strictly by latest `(jobId, identityKey)` and drops superseded jobs.
 * - Handles worker constructor throws, postMessage throws, worker error events, and
 *   unexpected latest-job cancellations with an actionable error state + retry.
 */
export function createValidationPreviewController(
  options: ValidationPreviewControllerOptions
): ValidationPreviewController {
  const setTimerFn = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimerFn = options.clearTimer ?? ((h) => globalThis.clearTimeout(h));

  let state: ValidationPreviewState = INITIAL_VALIDATION_PREVIEW_STATE;
  let worker: PreviewWorkerLike | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let activeJobId = 0;
  let activeIdentityKey: string | null = null;
  let disposed = false;

  const emit = (next: ValidationPreviewState): void => {
    state = next;
    if (!disposed) {
      options.onStateChange(next);
    }
  };

  const cancelPendingTimer = (): void => {
    if (pendingTimer !== null) {
      clearTimerFn(pendingTimer);
      pendingTimer = null;
    }
  };

  const terminateWorker = (): void => {
    if (worker) {
      try {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      } catch {
        // Ignore termination failures on already-closed workers
      }
      worker = null;
    }
  };

  const failLatest = (
    jobId: number,
    identityKey: string,
    errorKind: ValidationPreviewErrorKind,
    message: string
  ): void => {
    if (disposed || jobId !== activeJobId || identityKey !== activeIdentityKey) return;
    emit({
      status: 'error',
      requestedIdentityKey: identityKey,
      resultIdentityKey: null,
      resultJobId: null,
      result: null,
      errorKind,
      errorMessage: message,
    });
  };

  const ensureWorker = (): PreviewWorkerLike => {
    if (worker) return worker;
    const created = options.createWorker();
    created.onmessage = (event: MessageEvent<ComputeWorkerMessage>) => {
      if (disposed) return;
      const msg = event.data;
      if (msg.jobId !== activeJobId || activeIdentityKey === null) return;
      const matchedIdentity = activeIdentityKey;
      if (msg.type === 'validationPreviewResult') {
        emit({
          status: 'ready',
          requestedIdentityKey: matchedIdentity,
          resultIdentityKey: matchedIdentity,
          resultJobId: msg.jobId,
          result: msg.result,
          errorKind: null,
          errorMessage: null,
        });
      } else if (msg.type === 'error') {
        failLatest(msg.jobId, matchedIdentity, 'worker_error', msg.message || 'Preview failed');
      } else if (msg.type === 'cancelled') {
        failLatest(msg.jobId, matchedIdentity, 'cancelled', 'Preview job cancelled');
      }
    };
    created.onerror = (errEvent) => {
      const errMsg =
        errEvent && typeof errEvent === 'object' && 'message' in errEvent && errEvent.message
          ? String(errEvent.message)
          : 'Validation preview worker crashed';
      const failedJobId = activeJobId;
      const failedIdentity = activeIdentityKey;
      terminateWorker();
      if (failedIdentity !== null && failedJobId > 0) {
        failLatest(failedJobId, failedIdentity, 'worker_error', errMsg);
      }
    };
    worker = created;
    return created;
  };

  const dispatchNow = (
    jobId: number,
    identityKey: string,
    request: ValidationPreviewRequest
  ): void => {
    if (disposed || jobId !== activeJobId || identityKey !== activeIdentityKey) return;
    try {
      const w = ensureWorker();
      w.postMessage({
        type: 'evaluateValidationPreview',
        jobId,
        request,
      } satisfies ComputeWorkerCommand);
    } catch (err) {
      terminateWorker();
      const message = err instanceof Error ? err.message : String(err);
      failLatest(jobId, identityKey, 'worker_error', message || 'Failed to dispatch preview job');
    }
  };

  const cancelCurrentInWorker = (prevJobId: number): void => {
    if (worker && prevJobId > 0) {
      try {
        worker.postMessage({
          type: 'cancelJob',
          jobId: prevJobId,
        } satisfies ComputeWorkerCommand);
      } catch {
        terminateWorker();
      }
    }
  };

  const schedule = (
    identityKey: string,
    request: ValidationPreviewRequest,
    debounceMs: number
  ): void => {
    if (disposed) return;
    // Skip redundant cancel/re-dispatch when effective preview identity is unchanged
    // (e.g., dragging live R_ext slider which does not alter polarization/benchmark preview).
    if (
      identityKey === activeIdentityKey &&
      (state.status === 'pending' || state.status === 'ready')
    ) {
      return;
    }
    cancelPendingTimer();
    const prevJobId = activeJobId;
    const nextJobId = prevJobId + 1;
    activeJobId = nextJobId;
    activeIdentityKey = identityKey;

    if (prevJobId > 0) {
      cancelCurrentInWorker(prevJobId);
    }

    // Mark pending synchronously and drop any mismatched result immediately
    emit({
      status: 'pending',
      requestedIdentityKey: identityKey,
      resultIdentityKey: null,
      resultJobId: null,
      result: null,
      errorKind: null,
      errorMessage: null,
    });

    if (debounceMs <= 0) {
      dispatchNow(nextJobId, identityKey, request);
      return;
    }

    pendingTimer = setTimerFn(() => {
      pendingTimer = null;
      dispatchNow(nextJobId, identityKey, request);
    }, debounceMs);
  };

  const retry = (identityKey: string, request: ValidationPreviewRequest): void => {
    if (disposed) return;
    terminateWorker();
    activeIdentityKey = null;
    schedule(identityKey, request, 0);
  };

  const clear = (): void => {
    if (disposed) return;
    cancelPendingTimer();
    const prevJobId = activeJobId;
    activeJobId = prevJobId + 1;
    activeIdentityKey = null;
    if (prevJobId > 0) {
      cancelCurrentInWorker(prevJobId);
    }
    emit(INITIAL_VALIDATION_PREVIEW_STATE);
  };

  const dispose = (): void => {
    disposed = true;
    cancelPendingTimer();
    activeJobId += 1;
    activeIdentityKey = null;
    terminateWorker();
  };

  return {
    schedule,
    retry,
    clear,
    dispose,
    getState: () => state,
  };
}

// ============================================================================
// Scoped Calibration Job Coordinator (Issues #36 & #52)
// ============================================================================

export type CalibrationInvalidationReason =
  | 'inputs_changed'
  | 'user_cancelled'
  | 'superseded'
  | 'identity_mismatch'
  | 'missing_identity_key';

export type RunCalibrationFn = (
  options: {
    dataset: ObservationDataset;
    baseConfig: SimulationConfig;
    tier: CalibrationTier;
    splitStrategy: SplitStrategy;
    autoDropJLimO2?: boolean;
  },
  onResult: (report: CalibrationReport) => void,
  onError?: (message: string) => void,
  onProgress?: (progress: CalibrationProgress) => void
) => number;

export type CancelCalibrationFn = (targetRequestId?: number) => void;

export interface CalibrationDispatchParams {
  readonly config: SimulationConfig;
  readonly dataset: ObservationDataset;
  readonly mapping: CsvColumnMapping | null;
  readonly splitStrategy: SplitStrategy;
  readonly splitGroups: readonly ReplicateGroup[];
  readonly tier: CalibrationTier;
  readonly autoDropJLimO2?: boolean;
  readonly datasetMaterialBinding?: DatasetCustomMaterialBinding | null;
}

export interface CalibrationJobCoordinatorCallbacks {
  readonly onComplete: (report: CalibrationReport, snapshot: CalibrationSourceSnapshot) => void;
  readonly onError: (message: string) => void;
  readonly onProgress: (progress: CalibrationProgress) => void;
  readonly onInvalidated?: (reason: CalibrationInvalidationReason, detail?: string) => void;
}

export interface CalibrationJobCoordinator {
  readonly dispatch: (
    params: CalibrationDispatchParams,
    callbacks: CalibrationJobCoordinatorCallbacks
  ) => CalibrationSourceSnapshot;
  readonly invalidateIfInputChanged: (
    currentInputIdentityKey: string | null,
    currentBinding?: DatasetCustomMaterialBinding | null
  ) => boolean;
  readonly cancelActive: (reason?: CalibrationInvalidationReason) => boolean;
  readonly isActive: () => boolean;
  readonly getActiveSnapshot: () => CalibrationSourceSnapshot | null;
}

/**
 * Binds every calibration dispatch to an immutable source snapshot + monotonic generation
 * counter so:
 * - The exact frozen `snapshot.baseConfig` is forwarded to the worker (#52).
 * - Any edit to config, custom material revision, dataset, mapping, metadata, split, or tier
 *   cancels the in-flight worker job immediately and drops superseded late replies (#36).
 * - On `ok: true`, a present matching `report.inputIdentityKey` is REQUIRED; missing or mismatched
 *   keys ALWAYS settle the caller cleanly via `onInvalidated` (or `onError` fallback) (#52).
 */
export function createCalibrationJobCoordinator(
  runFn: RunCalibrationFn,
  cancelFn: CancelCalibrationFn
): CalibrationJobCoordinator {
  let generation = 0;
  let activeReqId: number | null = null;
  let activeSnapshot: CalibrationSourceSnapshot | null = null;
  let activeBindingKey: string = 'unbound';
  let activeOnInvalidated:
    | ((reason: CalibrationInvalidationReason, detail?: string) => void)
    | undefined;

  const cancelActive = (reason: CalibrationInvalidationReason = 'user_cancelled'): boolean => {
    const hadActive = activeReqId !== null;
    generation += 1;
    if (activeReqId !== null) {
      const toCancel = activeReqId;
      activeReqId = null;
      activeSnapshot = null;
      activeBindingKey = 'unbound';
      const notify = activeOnInvalidated;
      activeOnInvalidated = undefined;
      cancelFn(toCancel);
      notify?.(reason);
    } else {
      activeSnapshot = null;
      activeBindingKey = 'unbound';
      activeOnInvalidated = undefined;
    }
    return hadActive;
  };

  const dispatch = (
    params: CalibrationDispatchParams,
    callbacks: CalibrationJobCoordinatorCallbacks
  ): CalibrationSourceSnapshot => {
    cancelActive('superseded');
    const dispatchGen = ++generation;
    const frozenBaseConfig = Object.freeze(cloneConfig(params.config));
    const configSignature = buildCalibrationConfigSignature(frozenBaseConfig);
    const datasetIdentityKey = buildDatasetInputIdentity(
      params.dataset,
      params.mapping,
      params.splitStrategy,
      params.splitGroups
    );
    const inputIdentityKey = buildCalibrationInputIdentity({
      config: frozenBaseConfig,
      dataset: params.dataset,
      mapping: params.mapping,
      splitStrategy: params.splitStrategy,
      splitGroups: params.splitGroups,
      tier: params.tier,
      autoDropJLimO2: params.autoDropJLimO2 ?? true,
    });
    const binding = params.datasetMaterialBinding ? Object.freeze({ ...params.datasetMaterialBinding }) : null;

    const snapshot: CalibrationSourceSnapshot = Object.freeze({
      inputIdentityKey,
      configSignature,
      datasetIdentityKey,
      baseConfig: frozenBaseConfig,
      dataset: params.dataset,
      mapping: params.mapping
        ? Object.freeze({
            ...params.mapping,
            ...(params.mapping.ambiguousUnitColumns
              ? { ambiguousUnitColumns: Object.freeze([...params.mapping.ambiguousUnitColumns]) }
              : {}),
          })
        : null,
      splitStrategy: params.splitStrategy,
      tier: params.tier,
      datasetMaterialBinding: binding,
      dispatchedAt: new Date().toISOString(),
    });

    activeSnapshot = snapshot;
    activeBindingKey = buildDatasetMaterialBindingKey(binding);
    activeOnInvalidated = callbacks.onInvalidated;
    let settled = false;
    let reqId: number | null = null;

    try {
      reqId = runFn(
        {
          dataset: params.dataset,
          baseConfig: cloneConfig(snapshot.baseConfig),
          tier: params.tier,
          splitStrategy: params.splitStrategy,
          autoDropJLimO2: params.autoDropJLimO2 ?? true,
        },
        (report) => {
          if (
            generation !== dispatchGen ||
            (activeReqId !== null && reqId !== null && activeReqId !== reqId)
          ) {
            return;
          }
          settled = true;
          activeReqId = null;
          activeSnapshot = null;
          activeBindingKey = 'unbound';
          activeOnInvalidated = undefined;

          // Require a present, exact-matching inputIdentityKey on every ok:true reply (#52)
          if (report.ok) {
            const hasKey =
              typeof report.inputIdentityKey === 'string' &&
              report.inputIdentityKey.trim().length > 0;
            if (!hasKey) {
              const detail =
                'Calibration reply omitted required inputIdentityKey and was rejected.';
              if (callbacks.onInvalidated) {
                callbacks.onInvalidated('missing_identity_key', detail);
              } else {
                callbacks.onError(detail);
              }
              return;
            }
            if (report.inputIdentityKey !== snapshot.inputIdentityKey) {
              const detail =
                'Calibration reply inputIdentityKey did not match dispatched frozen snapshot.';
              if (callbacks.onInvalidated) {
                callbacks.onInvalidated('identity_mismatch', detail);
              } else {
                callbacks.onError(detail);
              }
              return;
            }
          }

          callbacks.onComplete(report, snapshot);
        },
        (errMsg) => {
          if (
            generation !== dispatchGen ||
            (activeReqId !== null && reqId !== null && activeReqId !== reqId)
          ) {
            return;
          }
          settled = true;
          activeReqId = null;
          activeSnapshot = null;
          activeBindingKey = 'unbound';
          activeOnInvalidated = undefined;
          callbacks.onError(errMsg);
        },
        (prog) => {
          if (
            generation !== dispatchGen ||
            (activeReqId !== null && reqId !== null && activeReqId !== reqId)
          ) {
            return;
          }
          callbacks.onProgress(prog);
        }
      );

      // Only set activeReqId if synchronous completion did not already settle or invalidate
      if (!settled && generation === dispatchGen && activeSnapshot === snapshot) {
        activeReqId = reqId;
      }
    } catch (err) {
      activeReqId = null;
      activeSnapshot = null;
      activeBindingKey = 'unbound';
      activeOnInvalidated = undefined;
      callbacks.onError(err instanceof Error ? err.message : String(err));
    }

    return snapshot;
  };

  const invalidateIfInputChanged = (
    currentInputIdentityKey: string | null,
    currentBinding?: DatasetCustomMaterialBinding | null
  ): boolean => {
    if (activeReqId === null || activeSnapshot === null) return false;
    const identityChanged = activeSnapshot.inputIdentityKey !== currentInputIdentityKey;
    const bindingChanged =
      currentBinding !== undefined &&
      activeBindingKey !== buildDatasetMaterialBindingKey(currentBinding);
    if (!identityChanged && !bindingChanged) return false;
    return cancelActive('inputs_changed');
  };

  return {
    dispatch,
    invalidateIfInputChanged,
    cancelActive,
    isActive: () => activeReqId !== null,
    getActiveSnapshot: () => activeSnapshot,
  };
}
