import { describe, expect, it } from 'vitest';
import { CORPUS_RANGES } from '../../src/data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  CATHODE_MATERIALS,
  MEMBRANE_MATERIALS,
  SURFACE_TREATMENTS,
} from '../../src/data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DEFAULT_MFC_CONFIG,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  compareRuns,
  computeSensitivityTornado,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import { Kinetics, UnitConversions } from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  computeOhmicBreakdown,
  computePolarizationCurve,
  createInitialState,
  evaluateCircuit,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';

describe('Unit conversions and kinetics (audit regression checks)', () => {
  it('fixes the upstream 1000x bug in amperePerM2ToMicroAmperePerCm2', () => {
    expect(UnitConversions.amperePerM2ToMicroAmperePerCm2(1)).toBeCloseTo(100, 8);
    expect(UnitConversions.wattPerM2ToMicroWattPerCm2(1.5)).toBeCloseTo(150, 8);
  });

  it('evaluates Arrhenius factor = 1 at reference temperature (298.15 K)', () => {
    expect(Kinetics.arrheniusFactor(298.15)).toBeCloseTo(1, 10);
    expect(Kinetics.arrheniusFactor(308.15)).toBeGreaterThan(1);
    expect(Kinetics.arrheniusFactor(288.15)).toBeLessThan(1);
  });
});

describe('Open Messai-io catalogs integrity', () => {
  it('contains all ingested anodes, cathodes, treatments, membranes, microbes, and corpus ranges', () => {
    expect(ANODE_MATERIALS.length).toBeGreaterThanOrEqual(19);
    expect(CATHODE_MATERIALS.length).toBeGreaterThanOrEqual(12);
    expect(SURFACE_TREATMENTS.length).toBeGreaterThanOrEqual(11);
    expect(MEMBRANE_MATERIALS.length).toBeGreaterThanOrEqual(4);
    expect(MICROBE_CATALOG.length).toBeGreaterThanOrEqual(16);

    for (const a of ANODE_MATERIALS) {
      expect(a.exchangeCurrentDensityApm2.value).toBeGreaterThan(0);
      expect(a.areaSpecificResistanceOhmM2.value).toBeGreaterThan(0);
    }
    for (const r of Object.values(CORPUS_RANGES)) {
      expect(r.p10).toBeLessThanOrEqual(r.p50);
      expect(r.p50).toBeLessThanOrEqual(r.p90);
    }
  });
});

describe('L0 analytic equivalent circuit benchmark', () => {
  const l0Config = {
    ...DEFAULT_MFC_CONFIG,
    fidelity: 'L0' as const,
    deriveInternalResistance: false,
    openCircuitVoltageV: 0.8,
    internalResistanceOhm: 100,
    externalResistanceOhm: 100,
  };

  it('reproduces maximum power E_oc^2 / (4 * R_int) at R_ext = R_int', () => {
    const state = createInitialState(l0Config);
    const out = evaluateCircuit(state, l0Config);
    expect(out.currentA).toBeCloseTo(0.8 / 200, 10);
    expect(out.voltageV).toBeCloseTo(0.4, 10);
    expect(out.powerW).toBeCloseTo((0.8 * 0.8) / (4 * 100), 10);
  });

  it('handles open circuit cleanly (I = 0, V = E_oc)', () => {
    const ocvConfig = { ...l0Config, externalResistanceOhm: Number.POSITIVE_INFINITY };
    const out = evaluateCircuit(createInitialState(ocvConfig), ocvConfig);
    expect(out.currentA).toBe(0);
    expect(out.voltageV).toBeCloseTo(0.8, 10);
    expect(out.solverStatus).toBe('open_circuit');
  });
});

describe('L1 Dual-Chamber H-Cell vs Air-Cathode MFC physics', () => {
  it('derives lower ohmic resistance and higher power density for compact Air-Cathode vs Dual-Chamber H-Cell', () => {
    const airR = computeOhmicBreakdown(AIR_CATHODE_MFC_PRESET);
    const hcellR = computeOhmicBreakdown(DUAL_CHAMBER_HCELL_PRESET);
    expect(airR.membraneOhm).toBe(0);
    expect(hcellR.membraneOhm).toBeGreaterThan(0);
    expect(airR.totalOhmicOhm).toBeLessThan(hcellR.totalOhmicOhm);

    const airOut = evaluateCircuit(createInitialState(AIR_CATHODE_MFC_PRESET), AIR_CATHODE_MFC_PRESET);
    const hcellOut = evaluateCircuit(createInitialState(DUAL_CHAMBER_HCELL_PRESET), DUAL_CHAMBER_HCELL_PRESET);
    expect(airOut.powerDensityWpm2).toBeGreaterThan(hcellOut.powerDensityWpm2);
  });

  it('responds physically to cathode catalyst and electrode spacing changes', () => {
    const ptCfg = { ...AIR_CATHODE_MFC_PRESET, cathodeMaterialId: 'pt-c' };
    const plainCfg = { ...AIR_CATHODE_MFC_PRESET, cathodeMaterialId: 'plain-carbon' };
    const ptOut = evaluateCircuit(createInitialState(ptCfg), ptCfg);
    const plainOut = evaluateCircuit(createInitialState(plainCfg), plainCfg);
    expect(plainOut.cathodeActivationLossV).toBeGreaterThan(ptOut.cathodeActivationLossV);
    expect(ptOut.powerDensityWpm2).toBeGreaterThan(plainOut.powerDensityWpm2);

    const wideCfg = { ...AIR_CATHODE_MFC_PRESET, electrodeSpacingM: 0.08 };
    const wideR = computeOhmicBreakdown(wideCfg);
    const baseR = computeOhmicBreakdown(AIR_CATHODE_MFC_PRESET);
    expect(wideR.electrolyteOhm).toBeCloseTo(baseR.electrolyteOhm * 4, 8);
  });

  it('closes the mechanistic voltage balance exactly at converged operating points', () => {
    const state = createInitialState(AIR_CATHODE_MFC_PRESET);
    const out = evaluateCircuit(state, AIR_CATHODE_MFC_PRESET);
    expect(out.solverStatus).toBe('ok');
    expect(Math.abs(out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
  });

  it('rejects invalid physical configurations', () => {
    const bad = validateConfig({
      ...DEFAULT_MFC_CONFIG,
      anodeVolumeM3: -0.1,
      externalResistanceOhm: 0,
      electrolyteConductivitySPerM: -1,
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('conserves biodegradable COD mass over a 30-day batch and continuous run with speed-invariant determinism', () => {
    const batchCfg = { ...DUAL_CHAMBER_HCELL_PRESET, flowRateM3PerS: 0 };
    const state0 = createInitialState(batchCfg);
    const state30dSingle = stepSimulation(state0, batchCfg, 30 * 86400);

    // Same 30-day run broken into daily chunks (verifies display-speed invariance)
    let state30dChunked = state0;
    for (let d = 0; d < 30; d++) {
      state30dChunked = stepSimulation(state30dChunked, batchCfg, 86400);
    }

    const snap = buildSnapshot(state30dSingle, batchCfg);
    expect(snap.state.codKgPerM3).toBeGreaterThanOrEqual(0);
    expect(snap.state.biomassKgPerM3).toBeGreaterThan(0);
    expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-12);
    expect(snap.coulombicEfficiency).toBeGreaterThanOrEqual(0);
    expect(snap.coulombicEfficiency).toBeLessThanOrEqual(1);
    expect(snap.state.cumulativeEnergyJ).toBeGreaterThan(0);

    expect(state30dChunked.codKgPerM3).toBeCloseTo(state30dSingle.codKgPerM3, 12);
    // Relative tolerance: |E| ≈ 10³ J, so an absolute 5e-13 J bound sits at ~4 ulp and flips with
    // round-off order; 1e-12 relative is still ~10⁴ below any physically meaningful drift.
    expect(
      Math.abs(state30dChunked.cumulativeEnergyJ - state30dSingle.cumulativeEnergyJ) /
        Math.abs(state30dSingle.cumulativeEnergyJ)
    ).toBeLessThan(1e-12);

    // Also verify continuous-flow steady state preserves mass conservation & sustained power at Day 10
    const cont10d = stepSimulation(
      createInitialState(AIR_CATHODE_MFC_PRESET),
      AIR_CATHODE_MFC_PRESET,
      10 * 86400
    );
    const contSnap = buildSnapshot(cont10d, AIR_CATHODE_MFC_PRESET);
    expect(Math.abs(contSnap.massBalanceResidualKg)).toBeLessThan(1e-11);
    expect(contSnap.outputs.powerDensityWpm2).toBeGreaterThan(0.1);
  });

  it('computes valid polarization curves, sensitivity tornado, physics checks, and A/B deltas', () => {
    const stateAir = stepSimulation(createInitialState(AIR_CATHODE_MFC_PRESET), AIR_CATHODE_MFC_PRESET, 5 * 86400);
    const stateHcell = stepSimulation(
      createInitialState(DUAL_CHAMBER_HCELL_PRESET),
      DUAL_CHAMBER_HCELL_PRESET,
      5 * 86400
    );

    const curve = computePolarizationCurve(stateAir, AIR_CATHODE_MFC_PRESET, 24);
    expect(curve.length).toBe(25);
    expect(curve[0].currentA).toBe(0);
    expect(Math.max(...curve.map((p) => p.powerDensityWpm2))).toBeGreaterThan(0);

    const tornado = computeSensitivityTornado(stateAir, AIR_CATHODE_MFC_PRESET);
    expect(tornado.length).toBe(8);
    expect(tornado[0].totalSwingMWpm2).toBeGreaterThanOrEqual(tornado[tornado.length - 1].totalSwingMWpm2);

    const snapAir = buildSnapshot(stateAir, AIR_CATHODE_MFC_PRESET);
    const snapHcell = buildSnapshot(stateHcell, DUAL_CHAMBER_HCELL_PRESET);

    const checks = runPhysicsSanityChecks(snapAir, AIR_CATHODE_MFC_PRESET);
    expect(checks.every((c) => c.passed)).toBe(true);

    const cmp = compareRuns(
      {
        id: 'a',
        name: 'H-Cell',
        createdAt: '2026-12-11T00:00:00Z',
        config: DUAL_CHAMBER_HCELL_PRESET,
        snapshot: snapHcell,
        polarization: [],
      },
      {
        id: 'b',
        name: 'Air-Cathode',
        createdAt: '2026-12-11T00:00:00Z',
        config: AIR_CATHODE_MFC_PRESET,
        snapshot: snapAir,
        polarization: curve,
      }
    );
    expect(cmp.deltaOhmicOhm).toBeLessThan(0);
  });
});
