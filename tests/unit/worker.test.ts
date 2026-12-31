import { createElement } from 'react';
import ReactReconciler from 'react-reconciler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSyntheticPolarizationFixture } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import {
  createCustomCathodeProfile,
  createCustomMembraneProfile,
} from '../../src/data/catalogs/customComponents.ts';
import {
  createCustomCathodeDraftFromBuiltIn,
  createCustomMembraneDraftFromBuiltIn,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { runBoundedCalibration } from '../../src/simulation/calibration.ts';
import { cloneConfig } from '../../src/simulation/engine.ts';
import { parseObservationCsv } from '../../src/simulation/experimentalData.ts';
import {
  buildProtocolManifest,
  replayProtocolDeterministic,
} from '../../src/simulation/protocolManifest.ts';
import { runSweep1D, type Sweep1DRequest } from '../../src/simulation/sweeps.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { ComputeWorkerCommand, ComputeWorkerMessage } from '../../src/worker/compute.worker.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';
import { useComputeWorker } from '../../src/worker/useComputeWorker.ts';
import { useSimulationWorker } from '../../src/worker/useSimulationWorker.ts';

describe('Dual-Domain Simulation Web Worker protocol & Issue #1/#2 invariants', () => {
  let posted: WorkerMessage[];
  let dispatch: (cmd: WorkerCommand) => void;

  beforeEach(async () => {
    vi.resetModules();
    posted = [];
    const mockSelf: {
      onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
      postMessage: (msg: WorkerMessage) => void;
    } = {
      onmessage: null,
      postMessage: (msg: WorkerMessage) => {
        posted.push(msg);
      },
    };
    vi.stubGlobal('self', mockSelf);
    await import('../../src/worker/simulation.worker.ts');
    dispatch = (cmd: WorkerCommand) => {
      mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
    };
    dispatch({
      type: 'init',
      config: AIR_CATHODE_MFC_PRESET,
      initialCondition: 'fresh',
      durationDays: 30,
      requestId: 1,
    });
    posted.length = 0;
  });

  const lastByType = <T extends WorkerMessage['type']>(
    type: T
  ): Extract<WorkerMessage, { type: T }> | undefined => {
    for (let i = posted.length - 1; i >= 0; i--) {
      const m = posted[i];
      if (m.type === type) return m as Extract<WorkerMessage, { type: T }>;
    }
    return undefined;
  };

  it('keeps Domain A live reference 100% independent of Domain B experiment clock, seek, step, and reset', () => {
    dispatch({ type: 'refreshReferenceAnalytics', requestId: 2 });
    const initialRef = lastByType('referenceResult')?.reference;
    expect(initialRef).toBeDefined();
    const refPowerBefore = initialRef!.snapshot.outputs.powerDensityWpm2;
    const refBiofilmBefore = initialRef!.snapshot.biofilmCoverage;

    posted.length = 0;
    dispatch({ type: 'expSeek', targetTimeS: 15 * 86400, requestId: 3 });
    expect(lastByType('referenceResult')).toBeUndefined();
    const exp15 = lastByType('experimentSnapshot')?.experiment;
    expect(exp15).toBeDefined();
    expect(exp15!.snapshot.state.timeS).toBeCloseTo(15 * 86400, 6);

    posted.length = 0;
    dispatch({ type: 'expStep', dtSeconds: 86400, requestId: 4 });
    expect(lastByType('referenceResult')).toBeUndefined();

    // Re-querying reference confirms identical developed-biofilm snapshot
    posted.length = 0;
    dispatch({ type: 'refreshReferenceAnalytics', requestId: 5 });
    const refAfter = lastByType('referenceResult')?.reference;
    expect(refAfter!.snapshot.outputs.powerDensityWpm2).toBeCloseTo(refPowerBefore, 12);
    expect(refAfter!.snapshot.biofilmCoverage).toBeCloseTo(refBiofilmBefore, 12);
  });

  it('auto-syncs experiment when idle at t = 0, but freezes experiment & prevents silent history overwrite once active', () => {
    // At t = 0 (idle), updateLiveConfig updates BOTH live reference and idle experiment config
    dispatch({
      type: 'updateLiveConfig',
      patch: { externalResistanceOhm: 220 },
      requestId: 6,
    });
    expect(lastByType('referenceResult')?.reference.config.externalResistanceOhm).toBe(220);
    expect(lastByType('experimentSnapshot')?.experiment.config.externalResistanceOhm).toBe(220);

    // Advance experiment to Day 5
    posted.length = 0;
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 7 });
    const expDay5 = lastByType('experimentSnapshot')?.experiment;
    expect(expDay5).toBeDefined();
    const historyLenAtDay5 = expDay5!.history.length;
    const codAtDay5 = expDay5!.snapshot.state.codKgPerM3;

    // Now edit liveConfig (both structural geometry and R_ext): Reference updates immediately, Experiment stays untouched!
    posted.length = 0;
    dispatch({
      type: 'updateLiveConfig',
      patch: {
        externalResistanceOhm: 500,
        geometry: { ...AIR_CATHODE_MFC_PRESET.geometry, widthM: 0.12 },
      },
      requestId: 8,
    });
    const refUpdated = lastByType('referenceResult')?.reference;
    expect(refUpdated?.config.externalResistanceOhm).toBe(500);
    expect(refUpdated?.config.anodeVolumeM3).toBeGreaterThan(AIR_CATHODE_MFC_PRESET.anodeVolumeM3);
    // Experiment must NOT be silently reset or overwritten
    expect(lastByType('experimentSnapshot')).toBeUndefined();

    // Attempting to apply structural change as intervention MUST error cleanly
    posted.length = 0;
    dispatch({ type: 'expApplyIntervention', requestId: 9 });
    expect(lastByType('error')?.message).toContain('Structural');

    // Stepping experiment confirms past history and frozen config (220 Ω) are intact with exact mass balance
    posted.length = 0;
    dispatch({ type: 'expStep', dtSeconds: 3600, requestId: 10 });
    const expAfterStep = lastByType('experimentSnapshot')?.experiment;
    expect(expAfterStep!.config.externalResistanceOhm).toBe(220);
    expect(expAfterStep!.history.length).toBe(historyLenAtDay5 + 1);
    expect(expAfterStep!.history[historyLenAtDay5 - 1].codKgPerM3).toBeCloseTo(codAtDay5, 12);
    expect(Math.abs(expAfterStep!.snapshot.massBalanceResidualKg)).toBeLessThan(1e-12);
  });

  it('logs operating-only mid-run interventions without rewriting past history and replays them deterministically on seek', () => {
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 11 });
    const preHistory = [...(lastByType('experimentSnapshot')?.experiment.history ?? [])];
    expect(preHistory.length).toBeGreaterThan(10);

    // Change only operating parameter R_ext in Band 1
    posted.length = 0;
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 480 }, requestId: 12 });
    expect(lastByType('referenceResult')?.reference.config.externalResistanceOhm).toBe(480);

    // Apply operating change as logged intervention at Day 5
    posted.length = 0;
    dispatch({ type: 'expApplyIntervention', requestId: 13 });
    const postInt = lastByType('experimentSnapshot')?.experiment;
    expect(postInt).toBeDefined();
    expect(postInt!.events.length).toBe(1);
    expect(postInt!.events[0].timeS).toBeCloseTo(5 * 86400, 6);
    expect(postInt!.config.externalResistanceOhm).toBe(480);
    // Pre-intervention history is strictly untouched
    expect(postInt!.history[0].voltageV).toBeCloseTo(preHistory[0].voltageV, 12);
    expect(postInt!.history[preHistory.length - 1].voltageV).toBeCloseTo(
      preHistory[preHistory.length - 1].voltageV,
      12
    );
    expect(Math.abs(postInt!.snapshot.massBalanceResidualKg)).toBeLessThan(1e-12);

    // Seeking forward to Day 12 replays the Day 5 intervention deterministically
    posted.length = 0;
    dispatch({ type: 'expSeek', targetTimeS: 12 * 86400, requestId: 14 });
    const day12 = lastByType('experimentSnapshot')?.experiment;
    expect(day12!.events.length).toBe(1);
    expect(day12!.config.externalResistanceOhm).toBe(480);
    expect(day12!.snapshot.state.timeS).toBeCloseTo(12 * 86400, 6);
    expect(Math.abs(day12!.snapshot.massBalanceResidualKg)).toBeLessThan(1e-12);
  });

  it('D2/D8: rejects cathode-scoped treatments and invalid configs without corrupting either domain', () => {
    dispatch({
      type: 'updateLiveConfig',
      patch: { surfaceTreatmentId: 'waterproofing' },
      requestId: 15,
    });
    const err = lastByType('error');
    expect(err?.requestId).toBe(15);
    expect(err?.message).toContain('cathode-scoped');

    posted.length = 0;
    const invalidCfg = { ...AIR_CATHODE_MFC_PRESET, externalResistanceOhm: -50, anodeVolumeM3: -1 };
    dispatch({ type: 'setLiveConfig', config: invalidCfg, requestId: 16 });
    expect(lastByType('error')?.requestId).toBe(16);
    expect(lastByType('referenceResult')).toBeUndefined();

    // Subsequent valid step still runs cleanly against uncorrupted config
    posted.length = 0;
    dispatch({ type: 'expStep', dtSeconds: 3600, requestId: 17 });
    const stepExp = lastByType('experimentSnapshot')?.experiment;
    expect(stepExp!.config.externalResistanceOhm).toBe(AIR_CATHODE_MFC_PRESET.externalResistanceOhm);
    expect(stepExp!.snapshot.state.timeS).toBeCloseTo(3600, 6);
  });

  it('runs Quick A/B pair comparison inside worker and clamps experiment step to selected duration', () => {
    dispatch({ type: 'runQuickPairCompare', mode: 'reference', requestId: 18 });
    const pairMsg = lastByType('quickPairResult');
    expect(pairMsg).toBeDefined();
    expect(pairMsg!.requestId).toBe(18);
    expect(pairMsg!.result.airPolarization.length).toBe(49);
    expect(pairMsg!.result.hcellPolarization.length).toBe(49);
    expect(pairMsg!.result.airSnapshot.snapshotKind).toBe('reference');
    expect(pairMsg!.result.airSnapshot.outputs.effectiveInternalResistanceOhm).toBeLessThan(
      pairMsg!.result.hcellSnapshot.outputs.effectiveInternalResistanceOhm
    );

    // Duration clamp check: set 7d duration, seek 7d -> completed
    posted.length = 0;
    dispatch({ type: 'expSetDuration', durationDays: 7, requestId: 19 });
    dispatch({ type: 'expSeek', targetTimeS: 10 * 86400, requestId: 20 });
    const clamped = lastByType('experimentSnapshot')?.experiment;
    expect(clamped!.snapshot.state.timeS).toBeCloseTo(7 * 86400, 6);
    expect(clamped!.runState).toBe('completed');
    expect(clamped!.running).toBe(false);
  });

  it('keeps retained intervention events and active config strictly consistent across seek tolerance boundaries and t=0', () => {
    // Log intervention slightly past 5d within the 1e-6 tolerance window
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400 + 5e-7, requestId: 21 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 500 }, requestId: 22 });
    dispatch({ type: 'expApplyIntervention', requestId: 23 });

    // Seek to exact 5 * 86400 -> event is retained AND MUST be applied to experiment.config
    posted.length = 0;
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 24 });
    const atBoundary = lastByType('experimentSnapshot')?.experiment;
    expect(atBoundary).toBeDefined();
    expect(atBoundary!.events.length).toBe(1);
    expect(atBoundary!.config.externalResistanceOhm).toBe(500);
  });

  it('never silently overwrites a kept frozen experiment config at t=0 after Reset or inoculum switch', () => {
    // Run to Day 5 at 150 Ω, then diverge Band 1 liveConfig to 500 Ω
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 25 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 500 }, requestId: 26 });

    // Reset keeping frozen config (syncFromLive: false) -> timeS = 0, experimentConfig stays 150 Ω
    posted.length = 0;
    dispatch({ type: 'expReset', syncFromLive: false, requestId: 27 });
    const afterReset = lastByType('experimentSnapshot')?.experiment;
    expect(afterReset!.snapshot.state.timeS).toBe(0);
    expect(afterReset!.config.externalResistanceOhm).toBe(150);

    // Subsequent unrelated Band 1 edit (pH 7.4) must NOT silently overwrite the kept frozen 150 Ω experiment
    posted.length = 0;
    dispatch({ type: 'updateLiveConfig', patch: { ph: 7.4 }, requestId: 28 });
    expect(lastByType('referenceResult')?.reference.config.ph).toBeCloseTo(7.4, 8);
    expect(lastByType('experimentSnapshot')).toBeUndefined();

    // Inoculum switch at t=0 also keeps the diverged frozen 150 Ω config until explicit restart from live
    posted.length = 0;
    dispatch({ type: 'expSetInitialCondition', initialCondition: 'mature', requestId: 29 });
    const afterInoc = lastByType('experimentSnapshot')?.experiment;
    expect(afterInoc!.initialCondition).toBe('mature');
    expect(afterInoc!.config.externalResistanceOhm).toBe(150);
    expect(afterInoc!.config.ph).toBeCloseTo(AIR_CATHODE_MFC_PRESET.ph, 8);

    // Explicit syncFromLive restart brings liveConfig (500 Ω, pH 7.4) into experiment cleanly
    posted.length = 0;
    dispatch({ type: 'expReset', syncFromLive: true, requestId: 30 });
    const afterSync = lastByType('experimentSnapshot')?.experiment;
    expect(afterSync!.config.externalResistanceOhm).toBe(500);
    expect(afterSync!.config.ph).toBeCloseTo(7.4, 8);
  });

  it('migrates legacy 0.3.0 SavedRun configs on init and setLiveConfig while keeping 0.4.0 validation strict', () => {
    const legacy030Run = {
      schemaVersion: '0.3.0',
      topology: 'dual-chamber-hcell',
      fidelity: 'L1',
      seed: 42,
      provenance: 'illustrative',
      anodeMaterialId: 'carbon-cloth',
      cathodeMaterialId: 'pt-c',
      surfaceTreatmentId: 'none',
      membraneMaterialId: 'nafion-117',
      microbeId: 'geobacter_sulfurreducens_pca',
      geometry: { shape: 'rectangular', widthM: 0.08, heightM: 0.08, depthM: 0.08 },
      externalResistanceOhm: 280,
      anodeVolumeM3: 0.000512,
      electrodeAreaM2: 0.0022,
      electrodeSpacingM: 0.04,
      electrolyteConductivitySPerM: 0.8,
      deriveInternalResistance: true,
      temperatureK: 298.15,
      ph: 7.0,
      flowRateM3PerS: 0,
      initialCodKgPerM3: 1.0,
      influentCodKgPerM3: 1.0,
      initialBiomassKgPerM3: 0.25,
      openCircuitVoltageV: 0.78,
      internalResistanceOhm: 35,
      maxUptakeRatePerS: 1.6e-5,
      halfSaturationCodKgPerM3: 0.12,
      biomassYield: 0.18,
      biomassDecayRatePerS: 3.5e-7,
      maxBiomassKgPerM3: 0.65,
      effectiveCoulombicFraction: 0.65,
      exchangeCurrentDensityApm2: 0.08,
      limitingCurrentDensityApm2: 6.0,
    } as unknown as SimulationConfig;

    // 1. Legacy 0.3.0 config accepted cleanly in init
    posted.length = 0;
    dispatch({ type: 'init', config: legacy030Run, requestId: 40 });
    expect(lastByType('error')).toBeUndefined();
    const initRef = lastByType('referenceResult')?.reference;
    expect(initRef?.config.schemaVersion).toBe('0.7.0');
    expect(initRef?.config.substrateType).toBe('acetate');
    expect(initRef?.config.anodeAreaM2).toBeCloseTo(0.0022, 12);
    expect(initRef?.config.cathodeAreaM2).toBeCloseTo(0.0022, 12);
    expect(initRef?.config.gdlId).toBe('submerged-aqueous');
    expect(initRef?.config.catalystLoadingMgPerCm2).toBe(0.5);

    // 2. Legacy 0.3.0 SavedRun loaded via setLiveConfig migrates cleanly
    const legacy030Air = {
      ...legacy030Run,
      topology: 'air-cathode-mfc',
      membraneMaterialId: 'membraneless',
      electrodeAreaM2: 0.0031,
      externalResistanceOhm: 175,
    } as unknown as SimulationConfig;
    posted.length = 0;
    dispatch({ type: 'setLiveConfig', config: legacy030Air, requestId: 41 });
    expect(lastByType('error')).toBeUndefined();
    const loadedRef = lastByType('referenceResult')?.reference;
    expect(loadedRef?.config.schemaVersion).toBe('0.7.0');
    expect(loadedRef?.config.substrateType).toBe('acetate');
    expect(loadedRef?.config.topology).toBe('air-cathode-mfc');
    expect(loadedRef?.config.anodeAreaM2).toBeCloseTo(0.0031, 12);
    expect(loadedRef?.config.cathodeAreaM2).toBeCloseTo(0.0031, 12);
    expect(loadedRef?.config.gdlId).toBe('ptfe-4dl');

    // 3. Invalid 0.4.0 config (topology-GDL mismatch) remains strictly rejected
    posted.length = 0;
    dispatch({
      type: 'setLiveConfig',
      config: { ...DUAL_CHAMBER_HCELL_PRESET, gdlId: 'ptfe-4dl' },
      requestId: 42,
    });
    const errMsg = lastByType('error');
    expect(errMsg).toBeDefined();
    expect(errMsg?.message).toContain('incompatible');
  });

  it('Issue #30 worker barrier: rejects live-consuming commands when expectedLiveConfigRevision does not match worker revision', () => {
    // Worker starts at revision 1 after init
    dispatch({
      type: 'updateLiveConfig',
      patch: { externalResistanceOhm: 310 },
      liveConfigRevision: 2,
      requestId: 50,
    });
    const ref2 = lastByType('referenceResult')?.reference;
    expect(ref2?.liveConfigRevision).toBe(2);

    // Mismatched expectedLiveConfigRevision must error without mutating experiment or returning stale compare
    posted.length = 0;
    dispatch({
      type: 'expReset',
      syncFromLive: true,
      expectedLiveConfigRevision: 5,
      requestId: 51,
    });
    expect(lastByType('error')?.message).toContain('liveConfigRevision mismatch');
    expect(lastByType('experimentSnapshot')).toBeUndefined();

    posted.length = 0;
    dispatch({
      type: 'expApplyIntervention',
      expectedLiveConfigRevision: 5,
      requestId: 52,
    });
    expect(lastByType('error')?.message).toContain('liveConfigRevision mismatch');
    expect(lastByType('experimentSnapshot')).toBeUndefined();

    posted.length = 0;
    dispatch({
      type: 'runMatchedMaterialCompare',
      kind: 'anode',
      compareMaterialId: 'carbon-felt',
      expectedLiveConfigRevision: 5,
      requestId: 53,
    });
    expect(lastByType('error')?.message).toContain('liveConfigRevision mismatch');
    expect(lastByType('matchedMaterialCompareResult')).toBeUndefined();

    posted.length = 0;
    dispatch({
      type: 'refreshReferenceAnalytics',
      expectedLiveConfigRevision: 5,
      requestId: 54,
    });
    expect(lastByType('error')?.message).toContain('liveConfigRevision mismatch');
    expect(lastByType('referenceResult')).toBeUndefined();
  });
});

// ============================================================================
// Headless React 18 Hook Harness + Deterministic Delayed Worker Harness
// ============================================================================

const noop = () => {};
type TestHostConfig = ReactReconciler.HostConfig<
  string,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
  never,
  never,
  Record<string, unknown>,
  Record<string, unknown>,
  null,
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

const testHostConfig: TestHostConfig = {
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  isPrimaryRenderer: false,
  now: Date.now,
  createInstance: () => ({}),
  createTextInstance: () => ({}),
  appendInitialChild: noop,
  appendChild: noop,
  appendChildToContainer: noop,
  insertBefore: noop,
  insertInContainerBefore: noop,
  removeChild: noop,
  removeChildFromContainer: noop,
  finalizeInitialChildren: () => false,
  prepareUpdate: () => null,
  commitUpdate: noop,
  commitTextUpdate: noop,
  commitMount: noop,
  shouldSetTextContent: () => false,
  getRootHostContext: () => ({}),
  getChildHostContext: () => ({}),
  getPublicInstance: (inst) => inst,
  prepareForCommit: () => null,
  resetAfterCommit: noop,
  preparePortalMount: noop,
  clearContainer: noop,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  getCurrentEventPriority: () => 16,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: noop,
  afterActiveInstanceBlur: noop,
  prepareScopeUpdate: noop,
  getInstanceFromScope: () => null,
  detachDeletedInstance: noop,
};

const testReconciler = ReactReconciler(testHostConfig);

interface MountedHook<T> {
  readonly current: () => T;
  readonly act: (fn: () => void) => void;
  readonly flush: () => void;
  readonly unmount: () => void;
}

function mountHook<T>(useHook: () => T): MountedHook<T> {
  let latest: T;
  function Harness() {
    latest = useHook();
    return null;
  }
  const container: Record<string, unknown> = {};
  const root = testReconciler.createContainer(
    container,
    0,
    null,
    false,
    null,
    '',
    () => {},
    null
  );
  const flush = () => {
    testReconciler.flushPassiveEffects();
  };
  testReconciler.flushSync(() => {
    testReconciler.updateContainer(createElement(Harness), root, null, null);
  }, undefined);
  flush();

  return {
    current: () => latest,
    act: (fn: () => void) => {
      testReconciler.flushSync(() => {
        fn();
      }, undefined);
      flush();
    },
    flush,
    unmount: () => {
      testReconciler.flushSync(() => {
        testReconciler.updateContainer(null, root, null, null);
      }, undefined);
      flush();
    },
  };
}

class DelayedSimWorker {
  onmessage: ((ev: MessageEvent<WorkerMessage>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  readonly queue: WorkerCommand[] = [];
  throwOnNextPost: Error | null = null;
  failNextMatchingCmd: {
    predicate: (cmd: WorkerCommand) => boolean;
    message: string;
  } | null = null;
  private workerOnMessage: ((ev: MessageEvent<WorkerCommand>) => void) | null = null;
  private readonly outbox: WorkerMessage[] = [];
  private readonly readyPromise: Promise<void>;

  constructor() {
    this.readyPromise = this.bootWorkerKernel();
  }

  private async bootWorkerKernel(): Promise<void> {
    vi.resetModules();
    const mockSelf: {
      onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
      postMessage: (msg: WorkerMessage) => void;
    } = {
      onmessage: null,
      postMessage: (msg: WorkerMessage) => {
        this.outbox.push(msg);
      },
    };
    vi.stubGlobal('self', mockSelf);
    await import('../../src/worker/simulation.worker.ts');
    this.workerOnMessage = mockSelf.onmessage;
  }

  async ready(): Promise<void> {
    await this.readyPromise;
  }

  postMessage(cmd: WorkerCommand): void {
    if (this.throwOnNextPost) {
      const err = this.throwOnNextPost;
      this.throwOnNextPost = null;
      throw err;
    }
    this.queue.push(cmd);
  }

  terminate(): void {
    this.terminated = true;
    this.queue.length = 0;
  }

  stepOne(act: (fn: () => void) => void): boolean {
    if (this.terminated || this.queue.length === 0) return false;
    const cmd = this.queue.shift()!;
    if (this.failNextMatchingCmd && this.failNextMatchingCmd.predicate(cmd)) {
      const errMsg = this.failNextMatchingCmd.message;
      this.failNextMatchingCmd = null;
      act(() => {
        this.onmessage?.({
          data: { type: 'error', message: errMsg, requestId: cmd.requestId ?? 0 },
        } as MessageEvent<WorkerMessage>);
      });
      return true;
    }
    this.outbox.length = 0;
    this.workerOnMessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
    const replies = [...this.outbox];
    this.outbox.length = 0;
    for (const msg of replies) {
      act(() => {
        this.onmessage?.({ data: msg } as MessageEvent<WorkerMessage>);
      });
    }
    return true;
  }

  drainAll(act: (fn: () => void) => void): number {
    let steps = 0;
    while (this.stepOne(act)) {
      steps += 1;
      if (steps > 200) throw new Error('DelayedSimWorker drainAll exceeded safety limit');
    }
    return steps;
  }

  emitFatalError(message: string, act: (fn: () => void) => void): void {
    act(() => {
      this.onerror?.({ message } as ErrorEvent);
    });
  }

  emitMessageError(act: (fn: () => void) => void): void {
    act(() => {
      this.onmessageerror?.({} as MessageEvent);
    });
  }

  injectLateMessage(msg: WorkerMessage, act: (fn: () => void) => void): void {
    act(() => {
      this.onmessage?.({ data: msg } as MessageEvent<WorkerMessage>);
    });
  }
}

describe('Issue #30 & #32 — useSimulationWorker barrier semantics, atomic pairing & fatal recovery', () => {
  let spawnedSimWorkers: DelayedSimWorker[];
  let nextConstructError: Error | null;

  beforeEach(() => {
    spawnedSimWorkers = [];
    nextConstructError = null;
    class MockWorker {
      constructor() {
        if (nextConstructError) {
          const err = nextConstructError;
          nextConstructError = null;
          throw err;
        }
        const inst = new DelayedSimWorker();
        spawnedSimWorkers.push(inst);
        return inst;
      }
    }
    vi.stubGlobal('Worker', MockWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Issue #30: A/B/C rapid edits + expApplyIntervention binds to exact B (never stale A) and preserves export/replay', async () => {
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const w = spawnedSimWorkers[0];
      await w.ready();

      // Before init completes, canSaveReference MUST be false and referenceStatus === 'updating'
      expect(hook.current().referenceStatus).toBe('updating');
      expect(hook.current().canSaveReference).toBe(false);

      // Complete init
      w.drainAll(hook.act);
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().canSaveReference).toBe(true);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(150);

      // Advance experiment to Day 5 (frozen at 150 Ω)
      hook.act(() => {
        hook.current().expSeek(5 * 86400);
      });
      w.drainAll(hook.act);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(5 * 86400, 6);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(150);

      // Rapid sequence while worker is completely delayed (ZERO responses processed yet!):
      // 1. Edit A (300 Ω) -> dispatched in flight
      // 2. Edit B (520 Ω) -> coalesced in pendingLiveConfigRef
      // 3. expApplyIntervention('Step to B=520') -> MUST flush B first with barrier revision!
      // 4. Edit C (750 Ω) -> coalesced after the intervention!
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 300 });
        hook.current().updateLiveConfig({ externalResistanceOhm: 520 });
      });

      // Atomic pairing check: liveConfig is ahead (520 Ω), resolvedLiveConfig is still 150 Ω paired with reference.snapshot!
      expect(hook.current().liveConfig.externalResistanceOhm).toBe(520);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(150);
      expect(hook.current().reference.config.externalResistanceOhm).toBe(150);
      expect(hook.current().referenceStatus).toBe('updating');
      expect(hook.current().canSaveReference).toBe(false);

      hook.act(() => {
        hook.current().expApplyIntervention('Step to B=520');
        hook.current().updateLiveConfig({ externalResistanceOhm: 750 });
      });

      // Now process delayed worker commands one by one
      w.drainAll(hook.act);

      const finalCtrl = hook.current();
      // Live domain settled on exact Edit C (750 Ω)
      expect(finalCtrl.liveConfig.externalResistanceOhm).toBe(750);
      expect(finalCtrl.resolvedLiveConfig.externalResistanceOhm).toBe(750);
      expect(finalCtrl.reference.config.externalResistanceOhm).toBe(750);
      expect(finalCtrl.reference.liveConfigRevision).toBe(finalCtrl.liveConfigRevision);
      expect(finalCtrl.referenceStatus).toBe('ready');
      expect(finalCtrl.canSaveReference).toBe(true);
      expect(finalCtrl.error).toBeNull();

      // Experiment intervention bound to exact Edit B (520 Ω), NEVER stale A (300 Ω)!
      expect(finalCtrl.experiment.config.externalResistanceOhm).toBe(520);
      expect(finalCtrl.experiment.events.length).toBe(1);
      expect(finalCtrl.experiment.events[0].label).toBe('Step to B=520');
      expect(finalCtrl.experiment.events[0].changes[0].previousValue).toBe(150);
      expect(finalCtrl.experiment.events[0].changes[0].currentValue).toBe(520);

      // Export & deterministic replay preserves exact 150 -> 520 intervention
      const exported = buildProtocolManifest({
        kind: 'experiment_protocol',
        initialConfig: finalCtrl.experiment.initialConfig,
        finalConfig: finalCtrl.experiment.config,
        initialCondition: finalCtrl.experiment.initialCondition,
        initialState: finalCtrl.experiment.initialState,
        durationDays: finalCtrl.experiment.durationDays,
        interventions: finalCtrl.experiment.events,
        latestSnapshot: finalCtrl.experiment.snapshot,
        history: finalCtrl.experiment.history,
      });
      const replayed = replayProtocolDeterministic({
        initialConfig: exported.initialConfig,
        initialCondition: exported.initialCondition,
        initialState: exported.initialState,
        interventions: exported.interventions,
        targetTimeS: 7 * 86400,
        maxTimeS: exported.durationDays * 86400,
      });
      expect(replayed.activeConfig.externalResistanceOhm).toBe(520);
    } finally {
      hook.unmount();
    }
  });

  it('Issue #30 (+ #6): rapid A/B/C edits + expReset(syncFromLive), runMatchedMaterialCompare, refreshReferenceAnalytics, topology switch & L0/L2', async () => {
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const w = spawnedSimWorkers[0];
      await w.ready();
      w.drainAll(hook.act);

      // 1. Rapid A (in flight) -> B (coalesced, H-Cell L0 @ 410 Ω) -> expReset(syncFromLive: true)
      const hcellL0: SimulationConfig = {
        ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
        fidelity: 'L0',
        externalResistanceOhm: 410,
      };
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 290 });
        hook.current().setLiveConfig(hcellL0);
        hook.current().expReset({ syncFromLive: true, initialCondition: 'partial', durationDays: 14 });
      });
      w.drainAll(hook.act);
      expect(hook.current().experiment.config.topology).toBe('dual-chamber-hcell');
      expect(hook.current().experiment.config.fidelity).toBe('L0');
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(410);
      expect(hook.current().experiment.initialCondition).toBe('partial');
      expect(hook.current().experiment.durationDays).toBe(14);

      // 2. Rapid A (in flight) -> invalid edit (rejected cleanly without advancing revision) -> B (Air-Cathode L2 felt @ 610 Ω) -> runMatchedMaterialCompare
      const airL2: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: 'carbon-felt',
        anodeThicknessM: 0.008,
        externalResistanceOhm: 610,
      };
      let compareResultResistance: number | null = null;
      let compareErr: string | null = null;
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 333 });
        // Invalid edit must be rejected without corrupting pending or liveConfigRevision
        hook.current().updateLiveConfig({ externalResistanceOhm: -50 });
        hook.current().setLiveConfig(airL2);
        hook.current().runMatchedMaterialCompare(
          { kind: 'anode', compareMaterialId: 'graphite-brush' },
          (res) => {
            compareResultResistance = res.sideA.config.externalResistanceOhm;
          },
          (msg) => {
            compareErr = msg;
          }
        );
      });
      w.drainAll(hook.act);
      expect(compareErr).toBeNull();
      expect(compareResultResistance).toBe(610);
      expect(hook.current().resolvedLiveConfig.fidelity).toBe('L2');
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(610);

      // 3. Rapid A (in flight) -> B (coalesced @ 820 Ω) -> refreshReferenceAnalytics MUST NOT clobber pending B!
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 240 });
        hook.current().updateLiveConfig({ externalResistanceOhm: 820 });
        hook.current().refreshReferenceAnalytics();
      });
      w.drainAll(hook.act);
      expect(hook.current().reference.config.externalResistanceOhm).toBe(820);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(820);
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().canSaveReference).toBe(true);
    } finally {
      hook.unmount();
    }
  });

  it('Issue #32: handles fatal onerror/onmessageerror/postMessage/constructor errors with single-fire callbacks, stale-save guard, and restartWorker() preserving Band 2 history', async () => {
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const w1 = spawnedSimWorkers[0];
      await w1.ready();
      w1.drainAll(hook.act);

      // Build non-trivial Band 2 history (Day 6 + logged intervention at Day 3)
      hook.act(() => {
        hook.current().expSeek(3 * 86400);
      });
      w1.drainAll(hook.act);
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 360 });
        hook.current().expApplyIntervention('Day 3 step');
      });
      w1.drainAll(hook.act);
      hook.act(() => {
        hook.current().expSeek(6 * 86400);
      });
      w1.drainAll(hook.act);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);

      // Start an in-flight live edit (480 Ω) and a matched compare, then crash worker TWICE
      let compareErrorCount = 0;
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 480 });
        hook.current().runMatchedMaterialCompare(
          { kind: 'anode', compareMaterialId: 'carbon-felt' },
          () => {},
          () => {
            compareErrorCount += 1;
          }
        );
      });

      w1.emitFatalError('Simulated worker crash', hook.act);
      // Duplicate fatal event and late message from dead worker must NOT double-fire or overwrite state!
      w1.emitFatalError('Second duplicate crash', hook.act);
      w1.injectLateMessage(
        {
          type: 'referenceResult',
          reference: { ...hook.current().reference, generation: 999 },
          requestId: 999,
        },
        hook.act
      );

      expect(w1.terminated).toBe(true);
      expect(compareErrorCount).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().referenceStatus).toBe('error');
      expect(hook.current().referenceError).toContain('Simulated worker crash');
      expect(hook.current().isLiveUpdating).toBe(false);
      // CRITICAL Issue #32 guard: stale reference MUST NOT be saveable even though isLiveUpdating is false!
      expect(hook.current().canSaveReference).toBe(false);

      // Calling compare while dead must fail cleanly ONCE without hanging
      let deadCompareErrCount = 0;
      hook.act(() => {
        hook.current().runMatchedMaterialCompare(
          { kind: 'anode', compareMaterialId: 'carbon-felt' },
          () => {},
          () => {
            deadCompareErrCount += 1;
          }
        );
      });
      expect(deadCompareErrCount).toBe(1);

      // Restart worker -> step ONLY `init` first and verify Band 2 does NOT flash to t=0!
      hook.act(() => {
        hook.current().restartWorker();
      });
      expect(spawnedSimWorkers.length).toBe(2);
      const w2 = spawnedSimWorkers[1];
      await w2.ready();

      // Step 1 processes `init` only (worker emits intermediate blank t=0 experimentSnapshot)
      w2.stepOne(hook.act);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);

      // Crash w2 MID-RECOVERY (after `init`, BEFORE `expLoadProtocolManifest`/`expSeek` execute!)
      w2.emitFatalError('Mid-recovery crash', hook.act);
      expect(w2.terminated).toBe(true);
      expect(hook.current().workerHealth).toBe('fatal');
      // Preserved Day 6 + Day 3 intervention must STILL be intact!
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);

      // Second restart recovers BOTH liveConfig (480 Ω) AND Day 6 + Day 3 intervention cleanly!
      hook.act(() => {
        hook.current().restartWorker();
      });
      expect(spawnedSimWorkers.length).toBe(3);
      const w3 = spawnedSimWorkers[2];
      await w3.ready();
      w3.drainAll(hook.act);

      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().referenceError).toBeNull();
      expect(hook.current().canSaveReference).toBe(true);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(480);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);

      // Inject postMessage throw on w3 -> terminates w3, fires callback strictly once, marks fatal
      let postThrowErrCount = 0;
      w3.throwOnNextPost = new Error('DataCloneError mock');
      hook.act(() => {
        hook.current().runMatchedMaterialCompare(
          { kind: 'cathode', compareMaterialId: 'mno2' },
          () => {},
          () => {
            postThrowErrCount += 1;
          }
        );
      });
      expect(w3.terminated).toBe(true);
      expect(postThrowErrCount).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().canSaveReference).toBe(false);

      // Inject constructor throw during restart -> stays fatal without uncaught exception
      nextConstructError = new Error('CSP blocked Worker script');
      hook.act(() => {
        hook.current().restartWorker();
      });
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().referenceError).toContain('CSP blocked Worker script');
      expect(hook.current().canSaveReference).toBe(false);

      // Recover cleanly once constructor succeeds
      hook.act(() => {
        hook.current().restartWorker();
      });
      const w4 = spawnedSimWorkers[3];
      await w4.ready();
      w4.drainAll(hook.act);
      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().canSaveReference).toBe(true);

      // Inject messageerror on w4 -> terminates dead worker, fires callback once, marks fatal
      let msgErrCount = 0;
      hook.act(() => {
        hook.current().runMatchedMaterialCompare(
          { kind: 'anode', compareMaterialId: 'carbon-felt' },
          () => {},
          () => {
            msgErrCount += 1;
          }
        );
      });
      w4.emitMessageError(hook.act);
      expect(w4.terminated).toBe(true);
      expect(msgErrCount).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().canSaveReference).toBe(false);
    } finally {
      hook.unmount();
    }
  });

  it('Issue #30/#32: recovers cleanly from worker-side setLiveConfig error via refreshReferenceAnalytics/compare without revision deadlock, and isolates non-live errors from in-flight live solves', async () => {
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const w = spawnedSimWorkers[0];
      await w.ready();
      w.drainAll(hook.act);
      expect(hook.current().canSaveReference).toBe(true);

      // 1. Inject a worker-side error on setLiveConfig(440 Ω): worker stays at rev=1, main is at rev=2
      w.failNextMatchingCmd = {
        predicate: (cmd) => cmd.type === 'setLiveConfig',
        message: 'Transient worker-side solver error',
      };
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 440 });
      });
      w.drainAll(hook.act);

      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().referenceStatus).toBe('error');
      expect(hook.current().referenceError).toContain('Transient worker-side solver error');
      expect(hook.current().canSaveReference).toBe(false);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(150);

      // Calling refreshReferenceAnalytics MUST resync setLiveConfig(440 Ω, rev=2) instead of deadlocking!
      hook.act(() => {
        hook.current().refreshReferenceAnalytics();
      });
      w.drainAll(hook.act);

      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().referenceError).toBeNull();
      expect(hook.current().canSaveReference).toBe(true);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(440);

      // 2. Inject another worker-side error on setLiveConfig(580 Ω), then call runMatchedMaterialCompare
      w.failNextMatchingCmd = {
        predicate: (cmd) => cmd.type === 'setLiveConfig',
        message: 'Transient error #2',
      };
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 580 });
      });
      w.drainAll(hook.act);
      expect(hook.current().referenceStatus).toBe('error');

      let compareResistance: number | null = null;
      let compareError: string | null = null;
      hook.act(() => {
        hook.current().runMatchedMaterialCompare(
          { kind: 'anode', compareMaterialId: 'carbon-felt' },
          (res) => {
            compareResistance = res.sideA.config.externalResistanceOhm;
          },
          (msg) => {
            compareError = msg;
          }
        );
      });
      w.drainAll(hook.act);
      expect(compareError).toBeNull();
      expect(compareResistance).toBe(580);
      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().canSaveReference).toBe(true);

      // 3. Non-live error while a live setLiveConfig is in flight must NOT clear isLiveUpdating prematurely
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 640 });
      });
      // Inject an out-of-band non-live error with a higher requestId before the live solve completes
      w.injectLateMessage(
        { type: 'error', message: 'Non-live expStep error', requestId: 9999 },
        hook.act
      );
      expect(hook.current().isLiveUpdating).toBe(true);
      expect(hook.current().referenceStatus).toBe('updating');

      w.drainAll(hook.act);
      expect(hook.current().isLiveUpdating).toBe(false);
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(640);
    } finally {
      hook.unmount();
    }
  });

  it('Issue #32: handles initial-mount Worker constructor throw (startup/CSP failure) cleanly and recovers via restartWorker()', async () => {
    nextConstructError = new Error('Initial CSP Worker startup blocked');
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      // Flush effect microtask scheduled on constructor failure
      await Promise.resolve();
      hook.flush();

      expect(spawnedSimWorkers.length).toBe(0);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().referenceStatus).toBe('error');
      expect(hook.current().referenceError).toContain('Initial CSP Worker startup blocked');
      expect(hook.current().canSaveReference).toBe(false);

      // Recovery via restartWorker() spawns fresh worker and brings reference to ready
      hook.act(() => {
        hook.current().restartWorker();
      });
      expect(spawnedSimWorkers.length).toBe(1);
      const w = spawnedSimWorkers[0];
      await w.ready();
      w.drainAll(hook.act);
      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().canSaveReference).toBe(true);
    } finally {
      hook.unmount();
    }
  });

  it('Issue #54: stages expLoadProtocolManifest ACK before expSeek, never marks healthy prematurely, preserves experiment on failed restore, and survives repeated restart/failure', async () => {
    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const w1 = spawnedSimWorkers[0];
      await w1.ready();
      w1.drainAll(hook.act);

      // Build Day 6 experiment with Day 3 intervention (150 -> 360 Ω), then diverge Band 1 to 480 Ω
      hook.act(() => {
        hook.current().expSeek(3 * 86400);
      });
      w1.drainAll(hook.act);
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 360 });
        hook.current().expApplyIntervention('Day 3 load step');
      });
      w1.drainAll(hook.act);
      hook.act(() => {
        hook.current().expSeek(6 * 86400);
      });
      w1.drainAll(hook.act);
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 480 });
      });
      w1.drainAll(hook.act);

      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);
      expect(hook.current().experiment.initialConfig.externalResistanceOhm).toBe(150);

      // Fatal crash on w1
      w1.emitFatalError('Simulated worker OOM', hook.act);
      expect(hook.current().workerHealth).toBe('fatal');

      // --- Restart #1: expLoadProtocolManifest FAILS ---
      hook.act(() => {
        hook.current().restartWorker();
      });
      const w2 = spawnedSimWorkers[1];
      await w2.ready();

      // Verify staging: ONLY init and expLoadProtocolManifest are queued; expSeek is NOT queued yet!
      expect(w2.queue.map((c) => c.type)).toEqual(['init', 'expLoadProtocolManifest']);
      expect(hook.current().workerHealth).toBe('degraded');

      // Step 1: process `init` only -> referenceResult arrives, BUT workerHealth MUST NOT flip to 'healthy' before load ACK!
      w2.stepOne(hook.act);
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().canSaveReference).toBe(false);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(w2.queue.map((c) => c.type)).toEqual(['expLoadProtocolManifest']);

      // Fail `expLoadProtocolManifest` on w2 -> expSeek MUST NEVER be sent!
      w2.failNextMatchingCmd = {
        predicate: (cmd) => cmd.type === 'expLoadProtocolManifest',
        message: 'Backup manifest rejected by worker',
      };
      w2.stepOne(hook.act);

      expect(w2.queue).toEqual([]); // expSeek was NEVER dispatched!
      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().canSaveReference).toBe(false);
      expect(hook.current().error).toContain('Experiment recovery failed');
      expect(hook.current().error).toContain('Backup manifest rejected by worker');
      // Preserved experiment MUST be 100% intact (NOT overwritten with 0-event liveConfig 480 Ω!)
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);
      expect(hook.current().experiment.initialConfig.externalResistanceOhm).toBe(150);

      // Stray Band 2 seek/step, stray snapshot, or Band 1 edit MUST NOT overwrite experimentRef or clear recovery error!
      hook.act(() => {
        hook.current().expSeek(2 * 86400);
        hook.current().updateLiveConfig({ externalResistanceOhm: 510 });
      });
      w2.drainAll(hook.act);
      w2.injectLateMessage(
        {
          type: 'experimentSnapshot',
          experiment: {
            ...hook.current().experiment,
            events: [],
            config: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), externalResistanceOhm: 510 },
            generation: 999,
          },
          requestId: 999,
        },
        hook.act
      );
      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().error).toContain('Experiment recovery failed');
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);
      expect(hook.current().experiment.initialConfig.externalResistanceOhm).toBe(150);

      // --- Restart #2: expLoadProtocolManifest SUCCEEDS, then stage-2 expSeek FAILS ---
      hook.act(() => {
        hook.current().restartWorker();
      });
      const w3 = spawnedSimWorkers[2];
      await w3.ready();
      expect(w3.queue.map((c) => c.type)).toEqual(['init', 'expLoadProtocolManifest']);

      w3.stepOne(hook.act); // init
      expect(hook.current().workerHealth).toBe('degraded');
      w3.stepOne(hook.act); // expLoadProtocolManifest ACK -> NOW expSeek is queued!
      expect(w3.queue.map((c) => c.type)).toEqual(['expSeek']);
      expect(hook.current().workerHealth).toBe('degraded');
      // Preserved experiment still at Day 6 (never flashes t=0 between load and seek!)
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);

      w3.failNextMatchingCmd = {
        predicate: (cmd) => cmd.type === 'expSeek',
        message: 'Transient seek failure',
      };
      w3.stepOne(hook.act);
      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().error).toContain('expSeek failed');
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);

      // --- Restart #3: mid-recovery expReset / expLoadProtocolManifest MUST be blocked during awaiting_load_ack & awaiting_seek_ack ---
      hook.act(() => {
        hook.current().restartWorker();
      });
      const w4 = spawnedSimWorkers[3];
      await w4.ready();
      expect(w4.queue.map((c) => c.type)).toEqual(['init', 'expLoadProtocolManifest']);

      const dummyManifest = buildProtocolManifest({
        kind: 'experiment_protocol',
        initialConfig: AIR_CATHODE_MFC_PRESET,
        finalConfig: AIR_CATHODE_MFC_PRESET,
        initialCondition: 'fresh',
        durationDays: 7,
        interventions: [],
        latestSnapshot: hook.current().experiment.snapshot,
        history: hook.current().experiment.history,
      });

      w4.stepOne(hook.act); // init
      expect(hook.current().workerHealth).toBe('degraded');
      // Attempt expReset & expLoadProtocolManifest while in awaiting_load_ack -> MUST NOT queue!
      hook.act(() => {
        hook.current().expReset({ syncFromLive: false });
        hook.current().expLoadProtocolManifest(dummyManifest);
      });
      expect(w4.queue.map((c) => c.type)).toEqual(['expLoadProtocolManifest']);
      expect(hook.current().error).toContain('Experiment recovery is still in progress');

      w4.stepOne(hook.act); // expLoadProtocolManifest ACK -> queues expSeek
      expect(w4.queue.map((c) => c.type)).toEqual(['expSeek']);
      expect(hook.current().workerHealth).toBe('degraded');
      // Attempt expReset & expLoadProtocolManifest while in awaiting_seek_ack -> MUST NOT queue!
      hook.act(() => {
        hook.current().expReset({ syncFromLive: false });
        hook.current().expLoadProtocolManifest(dummyManifest);
      });
      expect(w4.queue.map((c) => c.type)).toEqual(['expSeek']);
      expect(hook.current().error).toContain('Experiment recovery is still in progress');

      w4.stepOne(hook.act); // expSeek ACK -> validated restore complete!

      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().canSaveReference).toBe(true);
      expect(hook.current().error).toBeNull();
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(510);
      expect(hook.current().experiment.snapshot.state.timeS).toBeCloseTo(6 * 86400, 6);
      expect(hook.current().experiment.events.length).toBe(1);
      expect(hook.current().experiment.config.externalResistanceOhm).toBe(360);
      expect(hook.current().experiment.initialConfig.externalResistanceOhm).toBe(150);

      // --- Restart #4: failed-phase explicit expReset escape hatch MUST exit failed state cleanly ---
      w4.emitFatalError('Crash before failed-phase escape test', hook.act);
      hook.act(() => {
        hook.current().restartWorker();
      });
      const w5 = spawnedSimWorkers[4];
      await w5.ready();
      w5.stepOne(hook.act); // init
      w5.failNextMatchingCmd = {
        predicate: (cmd) => cmd.type === 'expLoadProtocolManifest',
        message: 'Unrecoverable backup mismatch',
      };
      w5.stepOne(hook.act); // fails load -> phase = 'failed'
      expect(hook.current().workerHealth).toBe('degraded');
      expect(hook.current().error).toContain('Experiment recovery failed');

      // Explicit user expReset exits failed recovery cleanly and restores healthy status
      hook.act(() => {
        hook.current().expReset({ syncFromLive: false });
      });
      expect(w5.queue.map((c) => c.type)).toEqual(['expReset']);
      w5.drainAll(hook.act);
      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().error).toBeNull();
      expect(hook.current().experiment.snapshot.state.timeS).toBe(0);
      expect(hook.current().experiment.events.length).toBe(0);
    } finally {
      hook.unmount();
    }
  });
});

describe('Issue #52 — useSimulationWorker immutable calibration baseConfig dispatch & unexpected cancel settlement', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('forwards exact frozen baseConfig (immune to liveConfig drift), settles on unexpected cancelled reply, and ignores superseded job replies', async () => {
    const simWorkers: DelayedSimWorker[] = [];
    const calWorkers: MockComputeWorkerInstance[] = [];

    class RoutingMockWorker {
      constructor(url: URL | string) {
        const href = String(url);
        if (href.includes('compute.worker')) {
          const cw = new MockComputeWorkerInstance();
          calWorkers.push(cw);
          return cw;
        }
        const sw = new DelayedSimWorker();
        simWorkers.push(sw);
        return sw;
      }
    }
    vi.stubGlobal('Worker', RoutingMockWorker);

    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261260,
      noiseMv: 2.5,
      includeSecondSpacingCondition: false,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const frozenBase = { ...cloneConfig(fixture.baseConfig), ph: 6.6 };

    const hook = mountHook(() => useSimulationWorker(fixture.baseConfig));
    try {
      await simWorkers[0].ready();
      simWorkers[0].drainAll(hook.act);

      // Mutate liveConfig to pH 7.4 right before dispatching calibration with frozen baseConfig pH 6.6
      hook.act(() => {
        hook.current().updateLiveConfig({ ph: 7.4 });
      });

      const errors1: string[] = [];
      const results1: unknown[] = [];
      let job1Id = 0;
      hook.act(() => {
        job1Id = hook.current().runExperimentalCalibration(
          {
            dataset: ds,
            baseConfig: frozenBase,
            tier: 'tier_1a_whole_cell',
            splitStrategy: 'alternating_loads',
          },
          (report) => results1.push(report),
          (msg) => errors1.push(msg)
        );
      });

      expect(calWorkers.length).toBe(1);
      const sentCmd1 = calWorkers[0].sent[0];
      expect(sentCmd1.type).toBe('runExperimentalCalibration');
      if (sentCmd1.type === 'runExperimentalCalibration') {
        // Worker MUST receive frozen baseConfig (pH 6.6), NEVER drifted liveConfig (pH 7.4)!
        expect(sentCmd1.baseConfig.ph).toBeCloseTo(6.6, 8);
      }

      // Unexpected worker-side 'cancelled' reply on active job MUST notify onError so UI settles cleanly!
      hook.act(() => {
        calWorkers[0].onmessage?.({
          data: { type: 'cancelled', jobId: job1Id },
        } as MessageEvent<ComputeWorkerMessage>);
      });
      expect(errors1.length).toBe(1);
      expect(errors1[0]).toMatch(/cancelled/i);
      expect(results1.length).toBe(0);
      expect(calWorkers[0].terminated).toBe(true);

      // Superseded older job replies MUST be ignored cleanly when a newer calibration job is active
      const errors2: string[] = [];
      const results2: unknown[] = [];
      let job2Id = 0;
      let job3Id = 0;
      const errors3: string[] = [];
      const results3: unknown[] = [];

      hook.act(() => {
        job2Id = hook.current().runExperimentalCalibration(
          {
            dataset: ds,
            baseConfig: frozenBase,
            tier: 'tier_1a_whole_cell',
            splitStrategy: 'alternating_loads',
          },
          (r) => results2.push(r),
          (m) => errors2.push(m)
        );
        job3Id = hook.current().runExperimentalCalibration(
          {
            dataset: ds,
            baseConfig: frozenBase,
            tier: 'tier_1a_whole_cell',
            splitStrategy: 'alternating_loads',
          },
          (r) => results3.push(r),
          (m) => errors3.push(m)
        );
      });

      expect(calWorkers.length).toBe(3);
      expect(calWorkers[1].terminated).toBe(true);

      // Late cancelled/error messages from superseded job2 on old or new worker must be ignored
      hook.act(() => {
        calWorkers[1].onmessage?.({
          data: { type: 'cancelled', jobId: job2Id },
        } as MessageEvent<ComputeWorkerMessage>);
        calWorkers[2].onmessage?.({
          data: { type: 'cancelled', jobId: job2Id },
        } as MessageEvent<ComputeWorkerMessage>);
      });
      expect(errors2).toEqual([]);
      expect(errors3).toEqual([]);
      expect(calWorkers[2].terminated).toBe(false);

      // Job 3 resolves cleanly
      const validReport = runBoundedCalibration(ds, frozenBase, {
        tier: 'tier_1a_whole_cell',
        splitStrategy: 'alternating_loads',
      });
      hook.act(() => {
        calWorkers[2].onmessage?.({
          data: { type: 'calibrationResult', jobId: job3Id, report: validReport },
        } as MessageEvent<ComputeWorkerMessage>);
      });
      expect(results3.length).toBe(1);
      expect(errors3).toEqual([]);
    } finally {
      hook.unmount();
    }
  });
});

class MockComputeWorkerInstance {
  onmessage: ((ev: MessageEvent<ComputeWorkerMessage>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  readonly sent: ComputeWorkerCommand[] = [];
  throwOnNextPost: Error | null = null;

  postMessage(cmd: ComputeWorkerCommand): void {
    if (this.throwOnNextPost) {
      const err = this.throwOnNextPost;
      this.throwOnNextPost = null;
      throw err;
    }
    this.sent.push(cmd);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('Issue #32 — useComputeWorker fatal recovery & compute.worker.ts bounded cancellation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('terminates dead compute worker on onerror/postMessage/constructor throws, fires onError once, and spawns a fresh worker on retry or restartWorker()', () => {
    const instances: MockComputeWorkerInstance[] = [];
    let nextConstructErr: Error | null = null;

    class MockComputeWorker {
      constructor() {
        if (nextConstructErr) {
          const err = nextConstructErr;
          nextConstructErr = null;
          throw err;
        }
        const inst = new MockComputeWorkerInstance();
        instances.push(inst);
        return inst;
      }
    }
    vi.stubGlobal('Worker', MockComputeWorker);

    const hook = mountHook(() => useComputeWorker());
    try {
      const dummyReq: Sweep1DRequest<'externalResistanceOhm'> = {
        baseConfig: AIR_CATHODE_MFC_PRESET,
        parameterId: 'externalResistanceOhm',
        min: 50,
        max: 500,
        steps: 2,
        spacing: 'linear',
        mode: 'reference',
      };
      const genuineSweepResult = runSweep1D(dummyReq);

      // 1. Constructor throw -> single-fire onError, workerHealth === 'fatal', busy === false
      nextConstructErr = new Error('CSP compute worker load failed');
      let errCount1 = 0;
      hook.act(() => {
        hook.current().runSweep1D(dummyReq, () => {}, () => {
          errCount1 += 1;
        });
      });
      expect(errCount1).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().busy).toBe(false);
      expect(instances.length).toBe(0);

      // 2. Retry spawns worker #1; trigger double onerror + late result -> terminate called, onError fires ONCE
      let errCount2 = 0;
      let resCount2 = 0;
      hook.act(() => {
        hook.current().runSweep1D(
          dummyReq,
          () => {
            resCount2 += 1;
          },
          () => {
            errCount2 += 1;
          }
        );
      });
      expect(instances.length).toBe(1);
      const w1 = instances[0];
      expect(hook.current().busy).toBe(true);

      hook.act(() => {
        w1.onerror?.({ message: 'Compute worker crashed' } as ErrorEvent);
        w1.onerror?.({ message: 'Duplicate crash' } as ErrorEvent);
        w1.onmessage?.({
          data: { type: 'result', jobId: 2, kind: 'sweep1d', result: genuineSweepResult },
        } as MessageEvent<ComputeWorkerMessage>);
      });
      expect(w1.terminated).toBe(true);
      expect(errCount2).toBe(1);
      expect(resCount2).toBe(0);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().busy).toBe(false);

      // 3. Explicit restartWorker() spawns brand-new worker #2 (NEVER reuses dead w1!)
      hook.act(() => {
        hook.current().restartWorker();
      });
      expect(instances.length).toBe(2);
      const w2 = instances[1];
      expect(w2).not.toBe(w1);
      expect(hook.current().workerHealth).toBe('healthy');

      // 4. postMessage throw on w2 -> terminates w2, calls onError ONCE, marks fatal
      w2.throwOnNextPost = new Error('Clone failure');
      let errCount3 = 0;
      hook.act(() => {
        hook.current().runSweep1D(dummyReq, () => {}, () => {
          errCount3 += 1;
        });
      });
      expect(w2.terminated).toBe(true);
      expect(errCount3).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().busy).toBe(false);

      // 5. Next dispatch automatically creates fresh worker #3 and resolves cleanly
      let resCount4 = 0;
      let jobId4 = 0;
      hook.act(() => {
        jobId4 = hook.current().runSweep1D(dummyReq, () => {
          resCount4 += 1;
        });
      });
      expect(instances.length).toBe(3);
      const w3 = instances[2];
      hook.act(() => {
        w3.onmessage?.({
          data: { type: 'result', jobId: jobId4, kind: 'sweep1d', result: genuineSweepResult },
        } as MessageEvent<ComputeWorkerMessage>);
      });
      expect(resCount4).toBe(1);
      expect(hook.current().workerHealth).toBe('healthy');
      expect(hook.current().busy).toBe(false);

      // 6. messageerror on w3 terminates w3, notifies pending callback once, marks fatal
      let msgErrCount = 0;
      hook.act(() => {
        hook.current().runSweep1D(dummyReq, () => {}, () => {
          msgErrCount += 1;
        });
      });
      hook.act(() => {
        w3.onmessageerror?.({} as MessageEvent);
      });
      expect(w3.terminated).toBe(true);
      expect(msgErrCount).toBe(1);
      expect(hook.current().workerHealth).toBe('fatal');
      expect(hook.current().busy).toBe(false);
    } finally {
      hook.unmount();
    }
  });

  it('bounds compute.worker.ts cancelledJobs and prevents tombstone accumulation across repeated completions and unknown cancellations', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    try {
      const posted: ComputeWorkerMessage[] = [];
      const mockSelf: {
        onmessage: ((ev: MessageEvent<ComputeWorkerCommand>) => void) | null;
        postMessage: (msg: ComputeWorkerMessage) => void;
      } = {
        onmessage: null,
        postMessage: (msg) => posted.push(msg),
      };
      vi.stubGlobal('self', mockSelf);
      const computeMod = await import('../../src/worker/compute.worker.ts');

      const dispatch = (cmd: ComputeWorkerCommand) => {
        mockSelf.onmessage?.({ data: cmd } as MessageEvent<ComputeWorkerCommand>);
      };

      // Simulate 150 ValidationPreview jobs completing followed by React cleanup cancelJob(id)
      for (let id = 1; id <= 150; id++) {
        dispatch({
          type: 'evaluateValidationPreview',
          jobId: id,
          request: {
            config: AIR_CATHODE_MFC_PRESET,
            isL0: false,
            activeDataset: null,
            splitGroups: [],
            calibrationReport: null,
            selectedBenchmark: null,
          },
        });
        vi.runAllTimers();
        // Post-completion cleanup cancellation must NOT accumulate tombstones!
        dispatch({ type: 'cancelJob', jobId: id });
      }
      expect(computeMod.getPendingCancellationCount()).toBe(0);

      // Active job cancellation still aborts immediately with 0 retained tombstones
      posted.length = 0;
      dispatch({
        type: 'evaluateValidationPreview',
        jobId: 200,
        request: {
          config: AIR_CATHODE_MFC_PRESET,
          isL0: false,
          activeDataset: null,
          splitGroups: [],
          calibrationReport: null,
          selectedBenchmark: null,
        },
      });
      dispatch({ type: 'cancelJob', jobId: 200 });
      vi.runAllTimers();
      expect(posted.some((m) => m.type === 'cancelled' && m.jobId === 200)).toBe(true);
      expect(posted.some((m) => m.type === 'validationPreviewResult' && m.jobId === 200)).toBe(false);
      expect(computeMod.getPendingCancellationCount()).toBe(0);

      // Even 200 unseen future cancel IDs stay strictly bounded (<= 64)
      for (let id = 10_000; id < 10_200; id++) {
        dispatch({ type: 'cancelJob', jobId: id });
      }
      expect(computeMod.getPendingCancellationCount()).toBeLessThanOrEqual(64);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ROADMAP Audit #3: coalesces 20-edit bursts, preserves local validation error across earlier queued reply, clears custom cathode/membrane on built-in switch, and tears down cleanly', async () => {
    const instances: DelayedSimWorker[] = [];
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          const w = new DelayedSimWorker();
          instances.push(w);
          return w;
        }
      }
    );

    const hook = mountHook(() => useSimulationWorker(AIR_CATHODE_MFC_PRESET));
    try {
      const worker = instances[0];
      expect(worker).toBeDefined();
      await worker.ready();

      // Drain initial init
      worker.drainAll(hook.act);
      expect(hook.current().referenceStatus).toBe('ready');

      // 1. Rapid 20-edit burst while worker is busy -> coalesced to 1 in-flight + 1 latest queued
      const dispatchedBeforeBurst = worker.queue.length;
      hook.act(() => {
        for (let i = 1; i <= 20; i++) {
          hook.current().updateLiveConfig({ externalResistanceOhm: 100 + i * 25 });
        }
      });
      // Only edit #1 dispatched immediately; edits #2..#20 coalesced into single pending slot
      expect(worker.queue.length - dispatchedBeforeBurst).toBe(1);
      expect(hook.current().isLiveUpdating).toBe(true);
      expect(hook.current().liveConfig.externalResistanceOhm).toBe(600); // 100 + 20 * 25

      // 2. Audit #3 Defect B: trigger an invalid local edit (4x4 cm face + 120 cm² flat cathode)
      //    AFTER valid edit #20 was coalesced -> draining edit #1 AND #20 MUST NOT falsely clear the error!
      hook.act(() => {
        hook.current().updateLiveConfig({
          geometry: { shape: 'rectangular', widthM: 0.04, heightM: 0.04, depthM: 0.055 },
          anodeAreaM2: 0.012,
          cathodeAreaM2: 0.012,
        });
      });
      expect(hook.current().error).toBeTruthy();
      expect(hook.current().error).toContain('chamber face');
      expect(hook.current().liveConfig.externalResistanceOhm).toBe(600); // unchanged

      // Drain edit #1 (in-flight) -> triggers flush of edit #20 (pre-allocated earlier reqId)
      expect(worker.stepOne(hook.act)).toBe(true);
      expect(hook.current().error).toContain('chamber face');
      expect(hook.current().isLiveUpdating).toBe(true);

      // Drain edit #20 -> authoritative reference reaches 600 Ω, YET validation error from edit #21 stays visible!
      expect(worker.stepOne(hook.act)).toBe(true);
      expect(hook.current().reference.config.externalResistanceOhm).toBe(600);
      expect(hook.current().resolvedLiveConfig.externalResistanceOhm).toBe(600);
      expect(hook.current().referenceStatus).toBe('ready');
      expect(hook.current().error).toContain('chamber face');

      // 3. Subsequent VALID edit clears the local validation error and settles cleanly
      hook.act(() => {
        hook.current().updateLiveConfig({ externalResistanceOhm: 650 });
      });
      expect(hook.current().error).toBeNull();
      worker.drainAll(hook.act);
      expect(hook.current().reference.config.externalResistanceOhm).toBe(650);

      // 4. Audit #3 Defect A: switching custom cathode + custom membrane back to built-in clears inline profiles
      const customCat = createCustomCathodeProfile(
        createCustomCathodeDraftFromBuiltIn('pt-c', 'Audit Cathode')
      );
      const customMem = createCustomMembraneProfile(
        createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'Audit Ceramic')
      );
      hook.act(() => {
        hook.current().updateLiveConfig({
          cathodeMaterialId: customCat.profileId,
          customCathodeProfile: customCat,
          membraneMaterialId: customMem.profileId,
          customMembraneProfile: customMem,
        });
      });
      expect(hook.current().error).toBeNull();
      worker.drainAll(hook.act);
      expect(hook.current().reference.config.cathodeMaterialId).toBe(customCat.profileId);
      expect(hook.current().reference.config.membraneMaterialId).toBe(customMem.profileId);

      hook.act(() => {
        hook.current().updateLiveConfig({
          cathodeMaterialId: 'pt-c',
          membraneMaterialId: 'membraneless',
        });
      });
      expect(hook.current().error).toBeNull();
      worker.drainAll(hook.act);
      expect(hook.current().reference.config.cathodeMaterialId).toBe('pt-c');
      expect(hook.current().reference.config.customCathodeProfile).toBeNull();
      expect(hook.current().reference.config.membraneMaterialId).toBe('membraneless');
      expect(hook.current().reference.config.customMembraneProfile).toBeNull();

      // 5. Unmount cleanly terminates worker with zero leaks
      hook.unmount();
      expect(worker.terminated).toBe(true);
    } finally {
      hook.unmount();
    }
  });
});
