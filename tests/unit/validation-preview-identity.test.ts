import { createElement, useState } from 'react';
import ReactReconciler from 'react-reconciler';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  generateSyntheticPolarizationFixture,
  getPublishedBenchmarkById,
} from '../../src/data/benchmarks/publishedBenchmarks.ts';
import {
  createCustomAnodeProfile,
  createCustomAnodeRevision,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  makeCustomQuantity,
} from '../../src/data/catalogs/customMaterials.ts';
import { AIR_CATHODE_MFC_PRESET } from '../../src/data/presets.ts';
import {
  localizeCsvIssueCode,
  localizeCsvValidationIssue,
  VALIDATION_EXTRA_I18N,
} from '../../src/features/research/researchI18n.ts';
import { ValidationCalibrationTab } from '../../src/features/research/ValidationCalibrationTab.tsx';
import {
  buildValidationPreviewIdentityKey,
  checkCalibrationMaterialApplicability,
  checkDatasetMaterialApplicability,
  createCalibrationJobCoordinator,
  createDatasetMaterialBindingFromProfile,
  createValidationPreviewController,
  INITIAL_VALIDATION_PREVIEW_STATE,
  INITIAL_VALIDATION_SESSION_STATE,
  isCalibrationStaleForMaterialBinding,
  selectValidationPreviewView,
  VALIDATION_LOCAL_I18N,
  type CalibrationInvalidationReason,
  type CalibrationSourceSnapshot,
  type PreviewWorkerLike,
  type ValidationPreviewState,
  type ValidationSessionState,
} from '../../src/features/research/validationSession.ts';
import { dictionaries } from '../../src/i18n/index.ts';
import {
  buildCalibrationConfigSignature,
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

// ============================================================================
// Lightweight Headless React Tree Harness for Interactive Tab Settlement Tests
// ============================================================================

interface TestDomNode {
  tag: string;
  props: Record<string, unknown>;
  children: Array<TestDomNode | string>;
}

const noopFn = () => {};
type MiniHostConfig = ReactReconciler.HostConfig<
  string,
  Record<string, unknown>,
  { children: Array<TestDomNode | string> },
  TestDomNode,
  string,
  never,
  never,
  TestDomNode | string,
  Record<string, unknown>,
  Record<string, unknown>,
  never,
  ReturnType<typeof setTimeout>,
  number
> & {
  getCurrentEventPriority: () => number;
  supportsMicrotasks: boolean;
  scheduleMicrotask: (fn: () => void) => void;
  now: () => number;
  getInstanceFromNode: () => null;
  beforeActiveInstanceBlur: () => void;
  afterActiveInstanceBlur: () => void;
  prepareScopeUpdate: () => void;
  getInstanceFromScope: () => null;
  detachDeletedInstance: () => void;
};

const miniHostConfig: MiniHostConfig = {
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  isPrimaryRenderer: false,
  now: Date.now,
  createInstance: (tag, props) => ({ tag, props: { ...props }, children: [] }),
  createTextInstance: (text) => text,
  appendInitialChild: (parent, child) => {
    parent.children.push(child);
  },
  appendChild: (parent, child) => {
    parent.children.push(child);
  },
  appendChildToContainer: (container, child) => {
    container.children.push(child);
  },
  insertBefore: (parent, child, beforeChild) => {
    const idx = parent.children.indexOf(beforeChild);
    if (idx >= 0) parent.children.splice(idx, 0, child);
    else parent.children.push(child);
  },
  insertInContainerBefore: (container, child, beforeChild) => {
    const idx = container.children.indexOf(beforeChild);
    if (idx >= 0) container.children.splice(idx, 0, child);
    else container.children.push(child);
  },
  removeChild: (parent, child) => {
    const idx = parent.children.indexOf(child);
    if (idx >= 0) parent.children.splice(idx, 1);
  },
  removeChildFromContainer: (container, child) => {
    const idx = container.children.indexOf(child);
    if (idx >= 0) container.children.splice(idx, 1);
  },
  finalizeInitialChildren: () => false,
  prepareUpdate: () => ({}),
  commitUpdate: (instance, _payload, _type, _prevProps, nextProps) => {
    instance.props = { ...nextProps };
  },
  commitTextUpdate: noopFn,
  commitMount: noopFn,
  shouldSetTextContent: () => false,
  getRootHostContext: () => ({}),
  getChildHostContext: () => ({}),
  getPublicInstance: (inst) => inst,
  prepareForCommit: () => null,
  resetAfterCommit: noopFn,
  preparePortalMount: noopFn,
  clearContainer: (container) => {
    container.children = [];
  },
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  getCurrentEventPriority: () => 16,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: noopFn,
  afterActiveInstanceBlur: noopFn,
  prepareScopeUpdate: noopFn,
  getInstanceFromScope: () => null,
  detachDeletedInstance: noopFn,
};

const miniReconciler = ReactReconciler(miniHostConfig);

function findByTestId(
  nodes: readonly (TestDomNode | string)[],
  testId: string
): TestDomNode | null {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    if (n.props['data-testid'] === testId) return n;
    const found = findByTestId(n.children, testId);
    if (found) return found;
  }
  return null;
}

function collectText(node: TestDomNode | string | null): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  return node.children.map((c) => collectText(c)).join('');
}

describe('Issue #52: Calibration identity mismatch/missing key settlement, frozen baseConfig & retry UX', () => {
  it('forwards frozen snapshot.baseConfig, rejects mismatched or missing inputIdentityKey on ok:true, and always settles caller', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261262,
      noiseMv: 2.5,
      includeSecondSpacingCondition: false,
    });
    const baseCfg = cloneConfig(fixture.baseConfig);
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const realReport = runBoundedCalibration(ds, baseCfg, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(realReport.ok).toBe(true);

    const dispatchedBaseConfigs: SimulationConfig[] = [];
    let pendingOnResult: ((report: CalibrationReport) => void) | undefined;
    let nextId = 1;

    const coord = createCalibrationJobCoordinator(
      (opts, onResult) => {
        dispatchedBaseConfigs.push(opts.baseConfig);
        pendingOnResult = onResult;
        return nextId++;
      },
      () => {}
    );

    // 1. Mismatched inputIdentityKey settles via onInvalidated('identity_mismatch') without calling onComplete
    const completed: CalibrationReport[] = [];
    const errors: string[] = [];
    const invalidations: Array<{ reason: CalibrationInvalidationReason; detail?: string }> = [];
    const mutableCallerCfg = cloneConfig(baseCfg);
    mutableCallerCfg.ph = 6.7;

    const snap1 = coord.dispatch(
      {
        config: mutableCallerCfg,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
      },
      {
        onComplete: (r) => completed.push(r),
        onError: (m) => errors.push(m),
        onProgress: () => {},
        onInvalidated: (reason, detail) => invalidations.push({ reason, detail }),
      }
    );
    // Mutating caller object after dispatch MUST NOT alter frozen snapshot or dispatched baseConfig
    mutableCallerCfg.ph = 7.9;
    expect(snap1.baseConfig.ph).toBeCloseTo(6.7, 8);
    expect(dispatchedBaseConfigs[0].ph).toBeCloseTo(6.7, 8);
    expect(coord.isActive()).toBe(true);

    pendingOnResult?.({ ...realReport, ok: true, inputIdentityKey: 'mismatch-from-worker' });
    expect(coord.isActive()).toBe(false);
    expect(completed.length).toBe(0);
    expect(invalidations.length).toBe(1);
    expect(invalidations[0].reason).toBe('identity_mismatch');

    // 2. Missing inputIdentityKey on ok:true MUST NOT bypass validation (settles via onInvalidated)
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
        onComplete: (r) => completed.push(r),
        onError: (m) => errors.push(m),
        onProgress: () => {},
        onInvalidated: (reason, detail) => invalidations.push({ reason, detail }),
      }
    );
    const reportWithoutIdentity: CalibrationReport = {
      ...realReport,
      inputIdentityKey: undefined,
    };
    pendingOnResult?.(reportWithoutIdentity);
    expect(coord.isActive()).toBe(false);
    expect(completed.length).toBe(0);
    expect(invalidations.length).toBe(2);
    expect(invalidations[1].reason).toBe('missing_identity_key');

    // 3. When caller omits onInvalidated, mismatch & missing identity MUST fall back to onError (never silent hang!)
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
        onComplete: (r) => completed.push(r),
        onError: (m) => errors.push(m),
        onProgress: () => {},
      }
    );
    pendingOnResult?.({ ...realReport, ok: true, inputIdentityKey: 'wrong-key' });
    expect(coord.isActive()).toBe(false);
    expect(completed.length).toBe(0);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain('inputIdentityKey');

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
        onComplete: (r) => completed.push(r),
        onError: (m) => errors.push(m),
        onProgress: () => {},
      }
    );
    pendingOnResult?.({ ...realReport, ok: true, inputIdentityKey: '' });
    expect(coord.isActive()).toBe(false);
    expect(completed.length).toBe(0);
    expect(errors.length).toBe(2);
    expect(errors[1]).toContain('omitted');
  });

  it('settles ValidationCalibrationTab UI (calibrating=false) with localized PL/EN notice & working Retry on mismatch, missing identity, and unexpected cancel', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261264,
      noiseMv: 2.5,
      includeSecondSpacingCondition: false,
    });
    const baseCfg = cloneConfig(fixture.baseConfig);
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const validReport = runBoundedCalibration(ds, baseCfg, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });

    // Stub Worker for preview controller so component mounts cleanly without real browser Worker
    vi.stubGlobal(
      'Worker',
      class {
        onmessage: ((e: MessageEvent) => void) | null = null;
        onerror: ((e: ErrorEvent) => void) | null = null;
        postMessage() {}
        terminate() {}
      }
    );

    try {
      let currentOnResult: ((r: CalibrationReport) => void) | null = null;
      let currentOnError: ((m: string) => void) | null = null;
      let calCalls = 0;

      const fakeSim = {
        liveConfig: baseCfg,
        runExperimentalCalibration: (
          _opts: unknown,
          onResult: (r: CalibrationReport) => void,
          onError?: (m: string) => void
        ) => {
          calCalls += 1;
          currentOnResult = onResult;
          currentOnError = onError ?? null;
          return calCalls;
        },
        cancelExperimentalCalibration: () => {},
        updateLiveConfig: () => {},
      } as unknown as SimulationController;

      const initialSession: ValidationSessionState = {
        ...INITIAL_VALIDATION_SESSION_STATE,
        rawCsvText: fixture.csvText,
        csvMapping: fixture.mapping,
        csvMetadata: fixture.metadata,
      };

      function Host({ locale }: { locale: 'en' | 'pl' }) {
        const [session, setSession] = useState<ValidationSessionState>(initialSession);
        return createElement(ValidationCalibrationTab, {
          sim: fakeSim,
          t: dictionaries[locale],
          locale,
          session,
          onSessionChange: setSession,
        });
      }

      const container: { children: Array<TestDomNode | string> } = { children: [] };
      const root = miniReconciler.createContainer(container, 0, null, false, null, '', () => {}, null);
      const act = (fn: () => void) => {
        miniReconciler.flushSync(fn, undefined);
        miniReconciler.flushPassiveEffects();
      };

      act(() => {
        miniReconciler.updateContainer(createElement(Host, { locale: 'pl' }), root, null, null);
      });

      // 1. Click Run -> worker returns mismatched inputIdentityKey -> UI MUST settle (not stuck calibrating!)
      const runBtn1 = findByTestId(container.children, 'run-calibration-btn')!;
      expect(runBtn1.props.disabled).toBe(false);
      act(() => {
        (runBtn1.props.onClick as () => void)();
      });
      expect(findByTestId(container.children, 'run-calibration-btn')!.props.disabled).toBe(true);

      act(() => {
        currentOnResult?.({ ...validReport, ok: true, inputIdentityKey: 'mismatch' });
      });
      expect(findByTestId(container.children, 'run-calibration-btn')!.props.disabled).toBe(false);
      expect(findByTestId(container.children, 'calibration-report')).toBeNull();
      const errBanner1 = findByTestId(container.children, 'calibration-error-banner');
      expect(errBanner1).not.toBeNull();
      expect(collectText(errBanner1)).toContain(VALIDATION_LOCAL_I18N.pl.identityMismatchError);

      // 2. Click Retry -> worker returns missing inputIdentityKey -> UI settles with localized missing-key notice
      const retryBtn1 = findByTestId(container.children, 'retry-calibration-btn')!;
      act(() => {
        (retryBtn1.props.onClick as () => void)();
      });
      expect(calCalls).toBe(2);
      const missingKeyReport: CalibrationReport = {
        ...validReport,
        inputIdentityKey: undefined,
      };
      act(() => {
        currentOnResult?.(missingKeyReport);
      });
      expect(findByTestId(container.children, 'run-calibration-btn')!.props.disabled).toBe(false);
      expect(collectText(findByTestId(container.children, 'calibration-error-banner'))).toContain(
        VALIDATION_LOCAL_I18N.pl.missingIdentityKeyError
      );

      // 3. Click Retry -> worker emits unexpected cancel error -> UI settles with localized Polish cancel error
      act(() => {
        (findByTestId(container.children, 'retry-calibration-btn')!.props.onClick as () => void)();
      });
      expect(calCalls).toBe(3);
      act(() => {
        currentOnError?.('Calibration job was cancelled unexpectedly by the compute worker.');
      });
      expect(findByTestId(container.children, 'run-calibration-btn')!.props.disabled).toBe(false);
      expect(collectText(findByTestId(container.children, 'calibration-error-banner'))).toContain(
        VALIDATION_LOCAL_I18N.pl.unexpectedWorkerCancelError
      );

      // 4. Final Retry -> matching valid report completes cleanly and displays report!
      act(() => {
        (findByTestId(container.children, 'retry-calibration-btn')!.props.onClick as () => void)();
      });
      expect(calCalls).toBe(4);
      act(() => {
        currentOnResult?.(validReport);
      });
      expect(findByTestId(container.children, 'run-calibration-btn')!.props.disabled).toBe(false);
      expect(findByTestId(container.children, 'calibration-report')).not.toBeNull();
      expect(findByTestId(container.children, 'calibration-error-banner')).toBeNull();

      act(() => {
        miniReconciler.updateContainer(null, root, null, null);
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Issue #45: Dataset-to-custom-material-revision binding, stale invalidation & applicability', () => {
  it('maintains 100% EN/PL parity and Polish terminology in VALIDATION_LOCAL_I18N', () => {
    const enKeys = Object.keys(VALIDATION_LOCAL_I18N.en).sort();
    const plKeys = Object.keys(VALIDATION_LOCAL_I18N.pl).sort();
    expect(plKeys).toEqual(enKeys);

    for (const [k, v] of Object.entries(VALIDATION_LOCAL_I18N.pl)) {
      expect(v.length, `VALIDATION_LOCAL_I18N.pl.${k}`).toBeGreaterThan(0);
      expect(v, `PL string ${k} must not use banned terms`).not.toMatch(
        /wiernoś|Spadek stały|nanoprzewod|elektrogeniczn/i
      );
      expect(v, `PL string ${k} must not use dot decimals`).not.toMatch(/\d\.\d/);
    }
  });

  it('invalidates calibration immediately when a custom anode profile is edited to a new revision and enforces applicability on mismatched material revisions', () => {
    const draft1 = ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en');
    const rev1 = createCustomAnodeProfile(
      {
        ...draft1,
        name: 'Apple Pomace Char 700C',
        sampleCode: 'AP-700-A1',
        characterization: { ...draft1.characterization, batchId: 'B2026-04' },
      },
      { createdAtUtc: '2026-12-20T10:00:00Z' }
    );
    const rev2 = createCustomAnodeRevision(
      rev1,
      {
        ...draft1,
        name: 'Apple Pomace Char 700C',
        sampleCode: 'AP-700-A2',
        characterization: { ...draft1.characterization, batchId: 'B2026-05' },
        solverParameters: {
          ...rev1.solverParameters,
          exchangeCurrentDensityApm2: makeCustomQuantity({
            value: 0.25,
            unit: 'A/m²',
            status: 'measured',
            basis: 'projected_area',
            source: 'Lab EIS run #2',
          }),
        },
      },
      { createdAtUtc: '2026-12-20T12:00:00Z' }
    );
    const otherProfile = createCustomAnodeProfile(
      ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[2].buildDraft('en'),
      { createdAtUtc: '2026-12-20T11:00:00Z' }
    );

    const cfgRev1: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: rev1.profileId,
      customAnodeProfile: rev1,
    };
    const cfgRev2: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: rev2.profileId,
      customAnodeProfile: rev2,
    };
    const cfgOther: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: otherProfile.profileId,
      customAnodeProfile: otherProfile,
      anodeThicknessM:
        otherProfile.solverParameters.referenceThicknessM.value ??
        AIR_CATHODE_MFC_PRESET.anodeThicknessM,
    };
    const cfgBuiltin = cloneConfig(AIR_CATHODE_MFC_PRESET);

    // 1. Calibration config signature incorporates custom profile revision/hash
    expect(buildCalibrationConfigSignature(cfgRev1)).not.toBe(
      buildCalibrationConfigSignature(cfgRev2)
    );
    expect(buildCalibrationConfigSignature(cfgRev1)).toContain(rev1.revisionId);
    expect(buildCalibrationConfigSignature(cfgRev1)).toContain(rev1.contentHash);

    // 2. Bind dataset to rev #1 and verify applicability matrix
    const bindingRev1 = createDatasetMaterialBindingFromProfile(rev1);
    expect(bindingRev1.sampleCode).toBe('AP-700-A1');
    expect(bindingRev1.batchId).toBe('B2026-04');
    expect(checkDatasetMaterialApplicability(cfgRev1, bindingRev1).status).toBe('exact_match');
    expect(checkDatasetMaterialApplicability(cfgRev1, bindingRev1).matchesActiveConfig).toBe(true);
    expect(checkDatasetMaterialApplicability(cfgRev2, bindingRev1).status).toBe('revision_mismatch');
    expect(checkDatasetMaterialApplicability(cfgRev2, bindingRev1).matchesActiveConfig).toBe(false);
    expect(checkDatasetMaterialApplicability(cfgOther, bindingRev1).status).toBe('profile_mismatch');
    expect(checkDatasetMaterialApplicability(cfgBuiltin, bindingRev1).status).toBe(
      'builtin_active_mismatch'
    );
    expect(checkDatasetMaterialApplicability(cfgBuiltin, null).status).toBe('unbound');

    // 3. Run real bounded calibration against rev #1, then edit custom profile -> rev #2
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261268,
      noiseMv: 3.0,
      includeSecondSpacingCondition: false,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const reportRev1 = runBoundedCalibration(ds, cfgRev1, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(reportRev1.ok).toBe(true);

    // Fresh under rev #1; IMMEDIATELY stale under rev #2!
    expect(
      isCalibrationReportStaleForInputs(reportRev1, {
        config: cfgRev1,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        tier: 'tier_1a_whole_cell',
      })
    ).toBe(false);
    expect(
      isCalibrationReportStaleForInputs(reportRev1, {
        config: cfgRev2,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        tier: 'tier_1a_whole_cell',
      })
    ).toBe(true);

    const snapshotRev1: CalibrationSourceSnapshot = {
      inputIdentityKey: reportRev1.inputIdentityKey!,
      configSignature: reportRev1.calibratedConfigSignature!,
      datasetIdentityKey: reportRev1.datasetIdentityKey!,
      baseConfig: cfgRev1,
      dataset: ds,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      tier: 'tier_1a_whole_cell',
      datasetMaterialBinding: bindingRev1,
      dispatchedAt: reportRev1.createdAt,
    };

    // Changing dataset binding to rev #2 marks rev #1 snapshot stale even before active config changes
    const bindingRev2 = createDatasetMaterialBindingFromProfile(rev2);
    expect(isCalibrationStaleForMaterialBinding(snapshotRev1, bindingRev1)).toBe(false);
    expect(isCalibrationStaleForMaterialBinding(snapshotRev1, bindingRev2)).toBe(true);

    // Applicability check flags custom revision mismatch when active config moves to rev #2
    const matApp = checkCalibrationMaterialApplicability(cfgRev2, snapshotRev1, bindingRev1);
    expect(matApp.matches).toBe(false);
    expect(matApp.kind).toBe('calibrated_custom_revision_changed');

    // In-flight calibration coordinator cancels immediately when custom profile edits from rev #1 -> rev #2
    const cancelled: Array<number | undefined> = [];
    const coord = createCalibrationJobCoordinator(
      () => 77,
      (id) => cancelled.push(id)
    );
    coord.dispatch(
      {
        config: cfgRev1,
        dataset: ds,
        mapping: fixture.mapping,
        splitStrategy: 'alternating_loads',
        splitGroups: ds.replicateGroups,
        tier: 'tier_1a_whole_cell',
        datasetMaterialBinding: bindingRev1,
      },
      { onComplete: () => {}, onError: () => {}, onProgress: () => {} }
    );
    const rev2IdentityKey = buildCalibrationInputIdentity({
      config: cfgRev2,
      dataset: ds,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      splitGroups: ds.replicateGroups,
      tier: 'tier_1a_whole_cell',
    });
    expect(coord.invalidateIfInputChanged(rev2IdentityKey, bindingRev1)).toBe(true);
    expect(cancelled).toEqual([77]);

    // 4. Render ValidationCalibrationTab in EN & PL with rev #1 bound + rev #2 active:
    //    MUST show mismatch warning, stale badge, disabled Apply/Export, historical export, and applicability violation!
    const fakeSim = {
      liveConfig: cfgRev2,
      runExperimentalCalibration: () => 1,
      cancelExperimentalCalibration: () => {},
      updateLiveConfig: () => {},
    } as unknown as SimulationController;

    const session: ValidationSessionState = {
      ...INITIAL_VALIDATION_SESSION_STATE,
      rawCsvText: fixture.csvText,
      csvMapping: fixture.mapping,
      csvMetadata: fixture.metadata,
      datasetMaterialBinding: bindingRev1,
      calibrationReport: reportRev1,
      calibrationSourceSnapshot: snapshotRev1,
    };

    for (const loc of ['en', 'pl'] as const) {
      const html = renderToStaticMarkup(
        createElement(ValidationCalibrationTab, {
          sim: fakeSim,
          t: dictionaries[loc],
          locale: loc,
          session,
          onSessionChange: () => {},
        })
      );
      expect(html).toContain('data-testid="dataset-material-binding-panel"');
      expect(html).toContain('data-testid="dataset-material-binding-badge"');
      expect(html).toContain('AP-700-A1');
      expect(html).toContain('B2026-04');
      expect(html).toContain('data-match-status="revision_mismatch"');
      expect(html).toContain('data-testid="dataset-material-mismatch-warning"');
      expect(html).toContain('data-testid="calibration-stale-warning"');
      expect(html).toContain('data-testid="applicability-material-violation"');
      expect(html).toMatch(/data-testid="apply-calibrated-overrides-btn"[^>]*disabled=""/);
      expect(html).toMatch(/data-testid="export-calibration-report-btn"[^>]*disabled=""/);
      expect(html).toContain('data-testid="export-historical-snapshot-btn"');
    }

    // 5. Provenance separation when calibrated anode differs from dataset-bound custom material:
    //    (a) Calibrated under Custom B while dataset is bound to Custom A [AP-700-A1] (B2026-04)
    const reportOther = runBoundedCalibration(ds, cfgOther, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(reportOther.ok).toBe(true);
    const crossCustomSnapshot: CalibrationSourceSnapshot = {
      inputIdentityKey: reportOther.inputIdentityKey!,
      configSignature: reportOther.calibratedConfigSignature!,
      datasetIdentityKey: reportOther.datasetIdentityKey!,
      baseConfig: cfgOther,
      dataset: ds,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      tier: 'tier_1a_whole_cell',
      datasetMaterialBinding: bindingRev1,
      dispatchedAt: reportOther.createdAt,
    };
    const htmlCrossEn = renderToStaticMarkup(
      createElement(ValidationCalibrationTab, {
        sim: { ...fakeSim, liveConfig: cfgOther } as unknown as SimulationController,
        t: dictionaries.en,
        locale: 'en',
        session: {
          ...session,
          calibrationReport: reportOther,
          calibrationSourceSnapshot: crossCustomSnapshot,
        },
        onSessionChange: () => {},
      })
    );
    expect(htmlCrossEn).toContain(
      `${VALIDATION_LOCAL_I18N.en.reportActiveAnodeLabel}: ${otherProfile.name} (rev #${otherProfile.revisionNumber})`
    );
    expect(htmlCrossEn).toContain(
      `${VALIDATION_LOCAL_I18N.en.reportDatasetBoundMaterialLabel}: ${bindingRev1.profileName} (rev #${bindingRev1.revisionNumber}) [AP-700-A1] (B2026-04)`
    );
    // Must NEVER conflate Custom B name with Custom A's sample code
    expect(htmlCrossEn).not.toContain(`${otherProfile.name} (rev #${otherProfile.revisionNumber}) [AP-700-A1]`);

    //    (b) Calibrated under built-in Carbon Cloth while dataset is bound to Custom A [AP-700-A1] (B2026-04)
    const reportBuiltin = runBoundedCalibration(ds, cfgBuiltin, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(reportBuiltin.ok).toBe(true);
    const builtinWithBindingSnapshot: CalibrationSourceSnapshot = {
      inputIdentityKey: reportBuiltin.inputIdentityKey!,
      configSignature: reportBuiltin.calibratedConfigSignature!,
      datasetIdentityKey: reportBuiltin.datasetIdentityKey!,
      baseConfig: cfgBuiltin,
      dataset: ds,
      mapping: fixture.mapping,
      splitStrategy: 'alternating_loads',
      tier: 'tier_1a_whole_cell',
      datasetMaterialBinding: bindingRev1,
      dispatchedAt: reportBuiltin.createdAt,
    };
    const htmlBuiltinPl = renderToStaticMarkup(
      createElement(ValidationCalibrationTab, {
        sim: { ...fakeSim, liveConfig: cfgBuiltin } as unknown as SimulationController,
        t: dictionaries.pl,
        locale: 'pl',
        session: {
          ...session,
          calibrationReport: reportBuiltin,
          calibrationSourceSnapshot: builtinWithBindingSnapshot,
        },
        onSessionChange: () => {},
      })
    );
    expect(htmlBuiltinPl).toContain(
      `${VALIDATION_LOCAL_I18N.pl.reportActiveAnodeLabel}: ${dictionaries.pl.research.materialLabels.anodes[cfgBuiltin.anodeMaterialId].name}`
    );
    expect(htmlBuiltinPl).toContain(
      `${VALIDATION_LOCAL_I18N.pl.reportDatasetBoundMaterialLabel}: ${bindingRev1.profileName} (rev #${bindingRev1.revisionNumber}) [AP-700-A1] (B2026-04)`
    );
    expect(htmlBuiltinPl).not.toContain(
      `${VALIDATION_LOCAL_I18N.pl.reportCustomMaterialLabel}: ${bindingRev1.profileName}`
    );
    // Localized Polish anode name (no raw catalog slug leak in applicability violation!)
    expect(htmlBuiltinPl).toContain(
      `wobec aktywnej ${dictionaries.pl.research.materialLabels.anodes[cfgBuiltin.anodeMaterialId].name}`
    );
  });
});
