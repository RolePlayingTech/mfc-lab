import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  generateSyntheticPolarizationFixture,
  getPublishedBenchmarkById,
} from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { AIR_CATHODE_MFC_PRESET } from '../../src/data/presets.ts';
import {
  localizeCsvIssueCode,
  localizeCsvValidationIssue,
  VALIDATION_EXTRA_I18N,
} from '../../src/features/research/researchI18n.ts';
import { ValidationCalibrationTab } from '../../src/features/research/ValidationCalibrationTab.tsx';
import {
  buildValidationPreviewIdentityKey,
  createCalibrationJobCoordinator,
  createValidationPreviewController,
  INITIAL_VALIDATION_PREVIEW_STATE,
  INITIAL_VALIDATION_SESSION_STATE,
  selectValidationPreviewView,
  type CalibrationSourceSnapshot,
  type PreviewWorkerLike,
  type ValidationPreviewState,
  type ValidationSessionState,
} from '../../src/features/research/validationSession.ts';
import { dictionaries } from '../../src/i18n/index.ts';
import {
  buildCalibrationExportManifest,
  buildCalibrationInputIdentity,
  evaluatePublishedLiteratureBenchmark,
  isCalibrationReportStaleForInputs,
  runBoundedCalibration,
  type CalibrationReport,
} from '../../src/simulation/calibration.ts';
import { cloneConfig } from '../../src/simulation/engine.ts';
import {
  inferCsvColumnMapping,
  type ObservationMetadata,
  parseObservationCsv,
} from '../../src/simulation/experimentalData.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type {
  ComputeWorkerCommand,
  ComputeWorkerMessage,
  ValidationPreviewRequest,
  ValidationPreviewResult,
} from '../../src/worker/compute.worker.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';

class FakePreviewWorker implements PreviewWorkerLike {
  onmessage: ((event: MessageEvent<ComputeWorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: ComputeWorkerCommand[] = [];
  terminated = false;
  throwOnPost = false;

  postMessage(cmd: ComputeWorkerCommand): void {
    if (this.throwOnPost && cmd.type === 'evaluateValidationPreview') {
      throw new Error('postMessage failed: cloned payload rejected');
    }
    this.sent.push(cmd);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(msg: ComputeWorkerMessage): void {
    this.onmessage?.({ data: msg } as MessageEvent<ComputeWorkerMessage>);
  }

  emitError(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

function makePreviewRequest(
  config: SimulationConfig,
  benchmarkId: string | null,
  activeDataset: ValidationPreviewRequest['activeDataset'] = null,
  calibrationReport: CalibrationReport | null = null
): ValidationPreviewRequest {
  return {
    config,
    isL0: config.fidelity === 'L0',
    activeDataset,
    splitGroups: activeDataset?.replicateGroups ?? [],
    calibrationReport,
    selectedBenchmark: benchmarkId ? (getPublishedBenchmarkById(benchmarkId) ?? null) : null,
  };
}

describe('Issue #31: Immutable validation/benchmark preview identity, failure handling & retry', () => {
  it('marks pending synchronously when switching benchmarks/pH/fidelity and drops delayed stale worker replies', () => {
    vi.useFakeTimers();
    try {
      const workers: FakePreviewWorker[] = [];
      let latestState: ValidationPreviewState = INITIAL_VALIDATION_PREVIEW_STATE;

      const ctrl = createValidationPreviewController({
        createWorker: () => {
          const w = new FakePreviewWorker();
          workers.push(w);
          return w;
        },
        onStateChange: (s) => {
          latestState = s;
        },
      });

      const cfgL1 = cloneConfig(AIR_CATHODE_MFC_PRESET);
      const cheng = getPublishedBenchmarkById('cheng2006_ptfe_dl')!;
      const liu = getPublishedBenchmarkById('liu2004_pem_vs_membraneless')!;

      const keyCheng = buildValidationPreviewIdentityKey({
        config: cfgL1,
        isL0: false,
        selectedBenchmark: cheng,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      const reqCheng = makePreviewRequest(cfgL1, cheng.id);

      // 1. Schedule Cheng 2006 preview -> pending synchronously BEFORE debounce fires
      ctrl.schedule(keyCheng, reqCheng, 12);
      const pendingView1 = selectValidationPreviewView(latestState, keyCheng, true);
      expect(pendingView1.isPending).toBe(true);
      expect(pendingView1.benchmarkEvaluation).toBeNull();

      vi.advanceTimersByTime(15);
      expect(workers.length).toBe(1);
      const firstCmd = workers[0].sent.find((c) => c.type === 'evaluateValidationPreview');
      expect(firstCmd).toBeDefined();
      const job1 = firstCmd!.jobId;

      const chengEval = evaluatePublishedLiteratureBenchmark(cheng, cfgL1);
      workers[0].emitMessage({
        type: 'validationPreviewResult',
        jobId: job1,
        result: { liveDatasetEvaluation: null, benchmarkEvaluation: chengEval },
      });

      const readyCheng = selectValidationPreviewView(latestState, keyCheng, true);
      expect(readyCheng.isCurrent).toBe(true);
      expect(readyCheng.benchmarkEvaluation?.benchmarkId).toBe(cheng.id);

      // 1b. Rescheduling with identical preview identity (e.g. changing only externalResistanceOhm)
      //     MUST NOT clear the ready preview to pending or dispatch a redundant worker job!
      const sentBeforeRext = workers[0].sent.length;
      const cfgDiffRext = { ...cloneConfig(cfgL1), externalResistanceOhm: 420 };
      const keyChengDiffRext = buildValidationPreviewIdentityKey({
        config: cfgDiffRext,
        isL0: false,
        selectedBenchmark: cheng,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      expect(keyChengDiffRext).toBe(keyCheng);
      ctrl.schedule(keyChengDiffRext, makePreviewRequest(cfgDiffRext, cheng.id), 12);
      vi.advanceTimersByTime(20);
      expect(workers[0].sent.length).toBe(sentBeforeRext);
      expect(selectValidationPreviewView(latestState, keyChengDiffRext, true).isCurrent).toBe(true);

      // 2. Switch immediately to Liu & Logan 2004:
      // Even BEFORE ctrl.schedule runs, selectValidationPreviewView with keyLiu NEVER exposes Cheng data!
      const keyLiu = buildValidationPreviewIdentityKey({
        config: cfgL1,
        isL0: false,
        selectedBenchmark: liu,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      expect(keyLiu).not.toBe(keyCheng);

      const syncSwitchView = selectValidationPreviewView(latestState, keyLiu, true);
      expect(syncSwitchView.isPending).toBe(true);
      expect(syncSwitchView.isCurrent).toBe(false);
      expect(syncSwitchView.benchmarkEvaluation).toBeNull();

      // Schedule Liu with delay, then deliver a LATE reply for Cheng (job1): MUST BE DROPPED!
      ctrl.schedule(keyLiu, makePreviewRequest(cfgL1, liu.id), 12);
      vi.advanceTimersByTime(15);
      const job2 = workers[0].sent
        .filter((c) => c.type === 'evaluateValidationPreview')
        .at(-1)!.jobId;
      expect(job2).toBeGreaterThan(job1);

      workers[0].emitMessage({
        type: 'validationPreviewResult',
        jobId: job1, // stale job!
        result: { liveDatasetEvaluation: null, benchmarkEvaluation: chengEval },
      });
      const stillPending = selectValidationPreviewView(latestState, keyLiu, true);
      expect(stillPending.isPending).toBe(true);
      expect(stillPending.benchmarkEvaluation).toBeNull();

      // Deliver matching job2 reply -> Liu is now current
      const liuEval = evaluatePublishedLiteratureBenchmark(liu, cfgL1);
      workers[0].emitMessage({
        type: 'validationPreviewResult',
        jobId: job2,
        result: { liveDatasetEvaluation: null, benchmarkEvaluation: liuEval },
      });
      const readyLiu = selectValidationPreviewView(latestState, keyLiu, true);
      expect(readyLiu.isCurrent).toBe(true);
      expect(readyLiu.benchmarkEvaluation?.benchmarkId).toBe(liu.id);

      // 3. Change pH and fidelity L1 -> L2: identity changes immediately and prior result cannot appear under new labels
      const cfgChangedPh = { ...cloneConfig(cfgL1), ph: 6.2 };
      const cfgL2 = { ...cloneConfig(cfgL1), fidelity: 'L2' as const };
      const keyPh = buildValidationPreviewIdentityKey({
        config: cfgChangedPh,
        isL0: false,
        selectedBenchmark: liu,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      const keyL2 = buildValidationPreviewIdentityKey({
        config: cfgL2,
        isL0: false,
        selectedBenchmark: liu,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      expect(keyPh).not.toBe(keyLiu);
      expect(keyL2).not.toBe(keyLiu);
      expect(selectValidationPreviewView(latestState, keyPh, true).benchmarkEvaluation).toBeNull();
      expect(selectValidationPreviewView(latestState, keyL2, true).benchmarkEvaluation).toBeNull();

      ctrl.dispose();
      expect(workers[0].terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('surfaces actionable error state on worker error, cancel, crash, constructor throw & postMessage throw, and recovers cleanly on retry', () => {
    vi.useFakeTimers();
    try {
      let latestState: ValidationPreviewState = INITIAL_VALIDATION_PREVIEW_STATE;
      const workers: FakePreviewWorker[] = [];
      let failConstructor = true;

      const ctrl = createValidationPreviewController({
        createWorker: () => {
          if (failConstructor) {
            throw new Error('Worker instantiation blocked by CSP/quota');
          }
          const w = new FakePreviewWorker();
          workers.push(w);
          return w;
        },
        onStateChange: (s) => {
          latestState = s;
        },
      });

      const cfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
      const cheng = getPublishedBenchmarkById('cheng2006_ptfe_dl')!;
      const key = buildValidationPreviewIdentityKey({
        config: cfg,
        isL0: false,
        selectedBenchmark: cheng,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      const req = makePreviewRequest(cfg, cheng.id);

      // 1. Worker constructor throws -> error state, never silent success
      ctrl.schedule(key, req, 10);
      vi.advanceTimersByTime(15);
      let view = selectValidationPreviewView(latestState, key, true);
      expect(view.isError).toBe(true);
      expect(view.errorKind).toBe('worker_error');
      expect(view.errorMessage).toContain('CSP/quota');
      expect(view.benchmarkEvaluation).toBeNull();

      // 2. Retry succeeds in creating worker, then test postMessage throw on next identity dispatch
      failConstructor = false;
      ctrl.retry(key, req);
      expect(workers.length).toBe(1);
      workers[0].throwOnPost = true;
      const keyAfterPh = buildValidationPreviewIdentityKey({
        config: { ...cloneConfig(cfg), ph: 6.5 },
        isL0: false,
        selectedBenchmark: cheng,
        activeDataset: null,
        mapping: null,
        splitStrategy: 'alternating_loads',
        splitGroups: [],
        effectiveCalibrationReport: null,
      });
      ctrl.schedule(keyAfterPh, makePreviewRequest({ ...cloneConfig(cfg), ph: 6.5 }, cheng.id), 0);
      view = selectValidationPreviewView(latestState, keyAfterPh, true);
      expect(view.isError).toBe(true);
      expect(view.errorMessage).toContain('postMessage failed');
      expect(workers[0].terminated).toBe(true);

      // 3. Retry -> worker emits 'cancelled' on latest active job -> errorKind === 'cancelled'
      ctrl.retry(key, req);
      expect(workers.length).toBe(2);
      const cancelJobId = workers[1].sent.at(-1)!.jobId;
      workers[1].emitMessage({ type: 'cancelled', jobId: cancelJobId });
      view = selectValidationPreviewView(latestState, key, true);
      expect(view.isError).toBe(true);
      expect(view.errorKind).toBe('cancelled');
      expect(view.benchmarkEvaluation).toBeNull();

      // 4. Retry -> worker crashes via onerror -> worker disposed & error displayed
      ctrl.retry(key, req);
      expect(workers.length).toBe(3);
      workers[2].emitError('Unhandled solver exception');
      expect(workers[2].terminated).toBe(true);
      view = selectValidationPreviewView(latestState, key, true);
      expect(view.isError).toBe(true);
      expect(view.errorMessage).toContain('Unhandled solver exception');

      // 5. Final retry succeeds and returns exact matching benchmark evaluation
      ctrl.retry(key, req);
      expect(workers.length).toBe(4);
      const goodJobId = workers[3].sent.at(-1)!.jobId;
      const chengEval = evaluatePublishedLiteratureBenchmark(cheng, cfg);
      const payload: ValidationPreviewResult = {
        liveDatasetEvaluation: null,
        benchmarkEvaluation: chengEval,
      };
      workers[3].emitMessage({
        type: 'validationPreviewResult',
        jobId: goodJobId,
        result: payload,
      });

      view = selectValidationPreviewView(latestState, key, true);
      expect(view.isCurrent).toBe(true);
      expect(view.isError).toBe(false);
      expect(view.benchmarkEvaluation?.doi).toBe(cheng.doi);

      // 6. Unmount dispose ignores any subsequent late worker messages
      ctrl.dispose();
      workers[3].emitMessage({ type: 'error', jobId: goodJobId, message: 'post-unmount noise' });
      expect(latestState.status).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Issue #36: Calibration job coordinator invalidates on edits & drops superseded replies', () => {
  it('cancels in-flight calibration and drops late completion after metadata, mapping, q_max, or non-fitted override edit', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261250,
      noiseMv: 3.0,
      includeSecondSpacingCondition: false,
    });
    const baseCfg = cloneConfig(fixture.baseConfig);
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const realReport = runBoundedCalibration(ds, baseCfg, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(realReport.ok).toBe(true);

    let nextReqId = 100;
    const cancelledIds: Array<number | undefined> = [];
    const pending: { onResult?: (report: CalibrationReport) => void } = {};
    const receivedReports: Array<{ report: CalibrationReport; snapshot: CalibrationSourceSnapshot }> =
      [];

    const coord = createCalibrationJobCoordinator(
      (_opts, onResult) => {
        pending.onResult = onResult;
        return nextReqId++;
      },
      (targetId) => {
        cancelledIds.push(targetId);
      }
    );

    // 1. Dispatch calibration on original inputs
    const snap1 = coord.dispatch(
      {
        config: baseCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
      },
      {
        onComplete: (report, snapshot) => receivedReports.push({ report, snapshot }),
        onError: () => {},
        onProgress: () => {},
      }
    );
    expect(coord.isActive()).toBe(true);

    // 2. Edit metadata (areaBasis) while calibration is still running -> cancels job immediately
    const editedMetaDs = parseObservationCsv(fixture.csvText, fixture.mapping, {
      ...fixture.metadata,
      areaBasis: 'cathode_projected',
    });
    const editedMetaKey = buildCalibrationInputIdentity({
      config: baseCfg,
      dataset: editedMetaDs,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      splitGroups: editedMetaDs.replicateGroups,
      tier: 'tier_1a_whole_cell',
    });
    expect(coord.invalidateIfInputChanged(editedMetaKey)).toBe(true);
    expect(coord.isActive()).toBe(false);
    expect(cancelledIds).toEqual([100]);

    // 3. Delayed worker reply arrives AFTER invalidation -> MUST BE DROPPED!
    pending.onResult?.(realReport);
    expect(receivedReports.length).toBe(0);

    // 4. Repeat for q_max edit during active job
    coord.dispatch(
      {
        config: baseCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
      },
      {
        onComplete: (report, snapshot) => receivedReports.push({ report, snapshot }),
        onError: () => {},
        onProgress: () => {},
      }
    );
    const lowQmaxKey = buildCalibrationInputIdentity({
      config: { ...cloneConfig(baseCfg), maxUptakeRatePerS: baseCfg.maxUptakeRatePerS / 10 },
      dataset: ds,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      splitGroups: ds.replicateGroups,
      tier: 'tier_1a_whole_cell',
    });
    expect(coord.invalidateIfInputChanged(lowQmaxKey)).toBe(true);
    pending.onResult?.(realReport);
    expect(receivedReports.length).toBe(0);

    // 5. Repeat for mapping edit (flipPolarity) -> cancels and drops late reply
    coord.dispatch(
      {
        config: baseCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
      },
      {
        onComplete: (report, snapshot) => receivedReports.push({ report, snapshot }),
        onError: () => {},
        onProgress: () => {},
      }
    );
    const flippedMappingKey = buildCalibrationInputIdentity({
      config: baseCfg,
      dataset: ds,
      mapping: { ...fixture.mapping, flipPolarity: true },
      splitStrategy: 'alternating_loads',
      splitGroups: ds.replicateGroups,
      tier: 'tier_1a_whole_cell',
    });
    expect(coord.invalidateIfInputChanged(flippedMappingKey)).toBe(true);
    pending.onResult?.(realReport);
    expect(receivedReports.length).toBe(0);

    // 6. Matching undisturbed run succeeds and retains frozen immutable source snapshot
    coord.dispatch(
      {
        config: baseCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
      },
      {
        onComplete: (report, snapshot) => receivedReports.push({ report, snapshot }),
        onError: () => {},
        onProgress: () => {},
      }
    );
    pending.onResult?.(realReport);
    expect(receivedReports.length).toBe(1);
    expect(receivedReports[0].snapshot.inputIdentityKey).toBe(snap1.inputIdentityKey);

    // Historical export from frozen snapshot retains original baseConfig even after live session mutates
    const mutatedLiveCfg = {
      ...cloneConfig(baseCfg),
      maxUptakeRatePerS: baseCfg.maxUptakeRatePerS / 10,
    };
    expect(
      isCalibrationReportStaleForInputs(receivedReports[0].report, {
        config: mutatedLiveCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        tier: 'tier_1a_whole_cell',
      })
    ).toBe(true);

    const historicalManifest = buildCalibrationExportManifest(
      receivedReports[0].snapshot.baseConfig,
      receivedReports[0].snapshot.dataset,
      receivedReports[0].report,
      false,
      {
        sourceMapping: receivedReports[0].snapshot.mapping ?? undefined,
        staleRelativeToCurrentSession: true,
      }
    );
    expect(historicalManifest.staleRelativeToCurrentSession).toBe(true);
    expect(historicalManifest.baseConfig.maxUptakeRatePerS).toBe(baseCfg.maxUptakeRatePerS);
    expect(historicalManifest.sourceMapping?.voltageUnit).toBe('mV');
  });
});

describe('Issue #6 UI Deadlock Fix, Bilingual EN/PL Parity & Stale/Applicability Rendering', () => {
  it('maintains 100% EN/PL key parity, Polish scientific terminology, and comma decimals in VALIDATION_EXTRA_I18N', () => {
    const enKeys = Object.keys(VALIDATION_EXTRA_I18N.en).sort();
    const plKeys = Object.keys(VALIDATION_EXTRA_I18N.pl).sort();
    expect(plKeys).toEqual(enKeys);

    for (const [k, v] of Object.entries(VALIDATION_EXTRA_I18N.pl)) {
      expect(v.length, `VALIDATION_EXTRA_I18N.pl.${k}`).toBeGreaterThan(0);
      expect(v, `PL string ${k} must use ChZT not COD`).not.toMatch(/\bCOD\b/);
      expect(v, `PL string ${k} must not use banned terms`).not.toMatch(
        /wiernoś|Spadek stały|nanoprzewod|elektrogeniczn/i
      );
      expect(v, `PL string ${k} must not use dot decimals`).not.toMatch(/\d\.\d/);
    }

    expect(localizeCsvIssueCode('INVALID_SPLIT_ROLE', 'pl')).toBe('Nieprawidłowa rola podziału');
    expect(localizeCsvIssueCode('MIXED_SPLIT_ROLE_CONFLICT', 'pl')).toContain('mieszanych ról');
    expect(
      localizeCsvValidationIssue(
        { code: 'MIXED_SPLIT_ROLE_CONFLICT', severity: 'error', rowIndex: 3, message: 'mixed' },
        'pl'
      )
    ).toContain('przecieku');
  });

  it('renders unselected placeholder options for ALL ambiguous mapped columns (voltage, R, I, P, half-cell, T, conductivity, spacing)', () => {
    const ambigCsv = [
      'Voltage,R,Current,Power,E_an,Temp,sigma,gap_summary',
      '500,100,5,1000,-0.4,28,8,2',
    ].join('\n');
    const inferred = inferCsvColumnMapping([
      'Voltage',
      'R',
      'Current',
      'Power',
      'E_an',
      'Temp',
      'sigma',
      'gap_summary',
    ]);
    expect(inferred.voltageUnit).toBeUndefined();
    expect(inferred.resistanceUnit).toBeUndefined();
    expect(inferred.currentUnit).toBeUndefined();
    expect(inferred.powerUnit).toBeUndefined();
    expect(inferred.halfCellVoltageUnit).toBeUndefined();
    expect(inferred.temperatureUnit).toBeUndefined();
    expect(inferred.conductivityUnit).toBeUndefined();
    expect(inferred.spacingUnit).toBeUndefined();

    const meta: ObservationMetadata = {
      datasetId: 'ambig-ui-test',
      schemaVersion: 1,
      title: 'Ambiguous Headers CSV',
      kind: 'polarization',
      provenance: 'user_local_experimental',
      privacyScope: 'local_only',
      topology: 'air-cathode-mfc',
      areaBasis: 'anode_projected',
      anodeAreaM2: 0.0025,
      cathodeAreaM2: 0.0025,
      volumeM3: 0.0003,
      referenceElectrode: 'Ag_AgCl_sat_KCl',
    };

    const fakeSim = {
      liveConfig: cloneConfig(AIR_CATHODE_MFC_PRESET),
      runExperimentalCalibration: () => 1,
      cancelExperimentalCalibration: () => {},
      updateLiveConfig: () => {},
    } as unknown as SimulationController;

    const session: ValidationSessionState = {
      ...INITIAL_VALIDATION_SESSION_STATE,
      rawCsvText: ambigCsv,
      csvMapping: inferred,
      csvMetadata: meta,
    };

    const htmlEn = renderToStaticMarkup(
      createElement(ValidationCalibrationTab, {
        sim: fakeSim,
        t: dictionaries.en,
        locale: 'en',
        session,
        onSessionChange: () => {},
      })
    );

    // Every mapped unit select MUST be rendered with explicit empty unselected placeholder ("Select unit…")
    for (const testId of [
      'csv-voltage-unit-select',
      'csv-resistance-unit-select',
      'csv-current-unit-select',
      'csv-power-unit-select',
      'csv-halfcell-unit-select',
      'csv-temperature-unit-select',
      'csv-conductivity-unit-select',
      'csv-spacing-unit-select',
    ]) {
      expect(htmlEn).toContain(`data-testid="${testId}"`);
    }
    expect(htmlEn).toContain('<option value="" selected="">Select unit…</option>');

    const htmlPl = renderToStaticMarkup(
      createElement(ValidationCalibrationTab, {
        sim: fakeSim,
        t: dictionaries.pl,
        locale: 'pl',
        session,
        onSessionChange: () => {},
      })
    );
    expect(htmlPl).toContain('<option value="" selected="">Wybierz jednostkę…</option>');
  });

  it('disables Apply & current Export when report is stale, exposes historical snapshot export, and renders localized applicability violations in PL', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261255,
      noiseMv: 3.0,
      includeSecondSpacingCondition: false,
    });
    // Strip OCV rows so applicability domain is finite-load-only
    const finiteOnlyCsv = fixture.csvText
      .split('\n')
      .filter((line, idx) => idx === 0 || !line.includes(',OCV,'))
      .join('\n');
    const ds = parseObservationCsv(finiteOnlyCsv, fixture.mapping, fixture.metadata);
    const report = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(report.ok).toBe(true);

    // Mutate live config: 10x anode area + R_ext = Infinity (OCV extrapolation!) + q_max/10 (stale!)
    const staleConfig: SimulationConfig = {
      ...cloneConfig(fixture.baseConfig),
      anodeAreaM2: fixture.baseConfig.anodeAreaM2 * 10,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
      maxUptakeRatePerS: fixture.baseConfig.maxUptakeRatePerS / 10,
    };

    const fakeSim = {
      liveConfig: staleConfig,
      runExperimentalCalibration: () => 1,
      cancelExperimentalCalibration: () => {},
      updateLiveConfig: () => {},
    } as unknown as SimulationController;

    const session: ValidationSessionState = {
      ...INITIAL_VALIDATION_SESSION_STATE,
      rawCsvText: finiteOnlyCsv,
      csvMapping: fixture.mapping,
      csvMetadata: fixture.metadata,
      calibrationReport: report,
      calibrationSourceSnapshot: {
        inputIdentityKey: report.inputIdentityKey!,
        configSignature: report.calibratedConfigSignature!,
        datasetIdentityKey: report.datasetIdentityKey!,
        baseConfig: cloneConfig(fixture.baseConfig),
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        tier: 'tier_1a_whole_cell',
        dispatchedAt: report.createdAt,
      },
    };

    const htmlPl = renderToStaticMarkup(
      createElement(ValidationCalibrationTab, {
        sim: fakeSim,
        t: dictionaries.pl,
        locale: 'pl',
        session,
        onSessionChange: () => {},
      })
    );

    expect(htmlPl).toContain('data-testid="calibration-stale-warning"');
    expect(htmlPl).toContain('data-testid="calibration-report-provenance"');
    // Report provenance renders localized Polish topology & split strategy (never raw internal enum strings)
    expect(htmlPl).toContain(dictionaries.pl.topologies['air-cathode-mfc'].name);
    expect(htmlPl).toContain(dictionaries.pl.research.validation.splitAlternatingLabel);
    expect(htmlPl).not.toContain('air-cathode-mfc ·');
    expect(htmlPl).not.toContain('alternating_loads');
    expect(htmlPl).toMatch(/data-testid="apply-calibrated-overrides-btn"[^>]*disabled=""/);
    expect(htmlPl).toMatch(/data-testid="export-calibration-report-btn"[^>]*disabled=""/);
    expect(htmlPl).toContain('data-testid="export-historical-snapshot-btn"');
    expect(htmlPl).toContain('data-testid="applicability-violations-list"');
    expect(htmlPl).toContain('10,00×');
    expect(htmlPl).toContain('brak pomiaru OCV');
    expect(htmlPl).toContain('data-testid="split-manual-btn"');
  });
});
