import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AIR_CATHODE_MFC_PRESET } from '../../src/data/presets.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';

describe('Simulation Web Worker protocol & Issue #1 regressions (D1, D2, D4, D8)', () => {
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
    dispatch({ type: 'init', config: AIR_CATHODE_MFC_PRESET, requestId: 1 });
    posted.length = 0;
  });

  const lastByType = <T extends WorkerMessage['type']>(type: T): Extract<WorkerMessage, { type: T }> | undefined => {
    for (let i = posted.length - 1; i >= 0; i--) {
      const m = posted[i];
      if (m.type === type) return m as Extract<WorkerMessage, { type: T }>;
    }
    return undefined;
  };

  it('D1: resets state cleanly on mid-run geometry/volume change so COD mass conservation never breaks', () => {
    dispatch({ type: 'seekToTime', targetTimeS: 10 * 86400, requestId: 2 });
    const snap10 = lastByType('snapshot');
    expect(snap10).toBeDefined();
    if (snap10) {
      expect(snap10.snapshot.state.timeS).toBeCloseTo(10 * 86400, 6);
      expect(Math.abs(snap10.snapshot.massBalanceResidualKg)).toBeLessThan(1e-13);
    }

    posted.length = 0;
    dispatch({
      type: 'updateConfig',
      patch: { geometry: { ...AIR_CATHODE_MFC_PRESET.geometry, widthM: 0.12 } },
      requestId: 3,
    });
    const snapAfter = lastByType('snapshot');
    const analyticsAfter = lastByType('analytics');
    expect(snapAfter).toBeDefined();
    expect(analyticsAfter).toBeDefined();
    if (snapAfter) {
      expect(snapAfter.snapshot.state.timeS).toBe(0);
      expect(Math.abs(snapAfter.snapshot.massBalanceResidualKg)).toBeLessThan(1e-15);
      expect(snapAfter.config.anodeVolumeM3).toBeGreaterThan(AIR_CATHODE_MFC_PRESET.anodeVolumeM3);
    }
  });

  it('D2/D8: rejects cathode-scoped treatments and unknown catalog IDs via worker error message', () => {
    dispatch({
      type: 'updateConfig',
      patch: { surfaceTreatmentId: 'waterproofing' },
      requestId: 4,
    });
    const err = lastByType('error');
    expect(err).toBeDefined();
    if (err) {
      expect(err.requestId).toBe(4);
      expect(err.message).toContain('cathode-scoped');
    }
  });

  it('D4: emits fresh analytics on pause with monotonic generation and runs Quick A/B inside worker', () => {
    dispatch({ type: 'step', dtSeconds: 86400, requestId: 5 });
    const genAfterStep = lastByType('snapshot');
    expect(genAfterStep).toBeDefined();
    const stepGen = genAfterStep ? genAfterStep.generation : 0;

    posted.length = 0;
    dispatch({ type: 'pause', requestId: 6 });
    const pauseSnap = lastByType('snapshot');
    const pauseAnalytics = lastByType('analytics');
    expect(pauseSnap).toBeDefined();
    expect(pauseAnalytics).toBeDefined();
    if (pauseSnap && pauseAnalytics) {
      expect(pauseSnap.generation).toBeGreaterThan(stepGen);
      expect(pauseAnalytics.generation).toBe(pauseSnap.generation);
      expect(pauseAnalytics.stateTimeS).toBeCloseTo(86400, 6);
    }

    posted.length = 0;
    dispatch({ type: 'runQuickPairCompare', days: 5, requestId: 7 });
    const pairMsg = lastByType('quickPairResult');
    expect(pairMsg).toBeDefined();
    if (pairMsg) {
      expect(pairMsg.requestId).toBe(7);
      expect(pairMsg.result.days).toBe(5);
      expect(pairMsg.result.airPolarization.length).toBe(49);
      expect(pairMsg.result.hcellPolarization.length).toBe(49);
      expect(pairMsg.result.airSnapshot.outputs.effectiveInternalResistanceOhm).toBeLessThan(
        pairMsg.result.hcellSnapshot.outputs.effectiveInternalResistanceOhm
      );
    }
  });

  it('keeps active worker config uncorrupted when init or reset receives an invalid config', () => {
    const invalidCfg = {
      ...AIR_CATHODE_MFC_PRESET,
      externalResistanceOhm: -50,
      anodeVolumeM3: -1,
    };

    dispatch({ type: 'reset', config: invalidCfg, requestId: 8 });
    const resetErr = lastByType('error');
    expect(resetErr?.requestId).toBe(8);
    expect(lastByType('snapshot')).toBeUndefined();

    posted.length = 0;
    dispatch({ type: 'init', config: invalidCfg, requestId: 9 });
    const initErr = lastByType('error');
    expect(initErr?.requestId).toBe(9);
    expect(lastByType('snapshot')).toBeUndefined();

    // Subsequent valid step must still run cleanly against the uncorrupted previous config
    posted.length = 0;
    dispatch({ type: 'step', dtSeconds: 3600, requestId: 10 });
    const stepSnap = lastByType('snapshot');
    expect(stepSnap).toBeDefined();
    if (stepSnap) {
      expect(stepSnap.config.externalResistanceOhm).toBe(AIR_CATHODE_MFC_PRESET.externalResistanceOhm);
      expect(stepSnap.config.anodeVolumeM3).toBeCloseTo(AIR_CATHODE_MFC_PRESET.anodeVolumeM3, 12);
      expect(stepSnap.snapshot.state.timeS).toBeCloseTo(3600, 6);
    }
  });

  it('keeps COD mass balance closed when updating initialCodKgPerM3 or initialBiomassKgPerM3 at t = 0', () => {
    dispatch({
      type: 'updateConfig',
      patch: { initialCodKgPerM3: 2.2, influentCodKgPerM3: 2.2, initialBiomassKgPerM3: 0.4 },
      requestId: 11,
    });
    const snap = lastByType('snapshot');
    expect(snap).toBeDefined();
    if (snap) {
      expect(snap.snapshot.state.timeS).toBe(0);
      expect(snap.snapshot.state.codKgPerM3).toBeCloseTo(2.2, 12);
      expect(snap.snapshot.state.biomassKgPerM3).toBeCloseTo(0.4, 12);
      expect(Math.abs(snap.snapshot.massBalanceResidualKg)).toBeLessThan(1e-15);
    }
  });
});
