import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';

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
});
