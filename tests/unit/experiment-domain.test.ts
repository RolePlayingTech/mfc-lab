import { describe, expect, it } from 'vitest';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  classifyDominantLoss,
  diffExperimentConfig,
  evaluateStabilization,
  extractOperatingPatch,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
  createExperimentInitialState,
  DEVELOPED_REFERENCE_BIOMASS_FRACTION,
  evaluateCircuit,
  INOCULUM_BIOMASS_FRACTIONS,
  snapshotToHistoryPoint,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseSimulationJson,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import type {
  ExperimentEvent,
  ExperimentManifest,
  HistoryPoint,
  SimulationConfig,
} from '../../src/simulation/types.ts';

describe('Issue #2 — Developed-biofilm live reference vs independent experiment domain', () => {
  it('constructs developed-biofilm reference (65% X_max, feed COD) independent of experiment clock on both reactors', () => {
    for (const preset of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const refState = createDevelopedReferenceState(preset);
      expect(refState.timeS).toBe(0);
      expect(refState.codKgPerM3).toBeCloseTo(preset.initialCodKgPerM3, 12);
      expect(refState.biomassKgPerM3).toBeCloseTo(
        DEVELOPED_REFERENCE_BIOMASS_FRACTION * preset.maxBiomassKgPerM3,
        12
      );

      const refSnap = buildSnapshot(refState, preset, 'reference');
      expect(refSnap.snapshotKind).toBe('reference');
      expect(refSnap.biofilmCoverage).toBeCloseTo(0.65, 10);
      expect(refSnap.outputs.solverStatus).toBe('ok');
      expect(refSnap.outputs.powerDensityWpm2).toBeGreaterThan(0);
      expect(refSnap.outputs.instantaneousCe).toBeGreaterThan(0);

      const checks = runPhysicsSanityChecks(refSnap, preset);
      expect(checks.every((c) => c.passed)).toBe(true);
      const ceCheck = checks.find((c) => c.id === 'ce_bound');
      expect(ceCheck?.detail).toContain('CE_inst');

      const dominant = classifyDominantLoss(refSnap);
      expect(dominant.lossV).toBeGreaterThan(0);
      expect(['ohmic', 'anode_activation', 'cathode_activation', 'concentration']).toContain(
        dominant.mechanism
      );
    }
  });

  it('supports fresh (4%), partial (30%), and mature (65%) initial conditions without assuming fresh OCV = 0', () => {
    for (const preset of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const freshState = createExperimentInitialState(preset, 'fresh');
      const partialState = createExperimentInitialState(preset, 'partial');
      const matureState = createExperimentInitialState(preset, 'mature');

      expect(freshState.biomassKgPerM3).toBeCloseTo(
        INOCULUM_BIOMASS_FRACTIONS.fresh * preset.maxBiomassKgPerM3,
        12
      );
      expect(partialState.biomassKgPerM3).toBeCloseTo(
        INOCULUM_BIOMASS_FRACTIONS.partial * preset.maxBiomassKgPerM3,
        12
      );
      expect(matureState.biomassKgPerM3).toBeCloseTo(
        INOCULUM_BIOMASS_FRACTIONS.mature * preset.maxBiomassKgPerM3,
        12
      );

      // Fresh inoculation under open circuit MUST retain positive thermodynamic Nernst OCV
      const ocvCfg = { ...cloneConfig(preset), externalResistanceOhm: Number.POSITIVE_INFINITY };
      const freshOcvOut = evaluateCircuit(freshState, ocvCfg);
      expect(freshOcvOut.solverStatus).toBe('open_circuit');
      expect(freshOcvOut.voltageV).toBeGreaterThan(0.7);
      expect(freshOcvOut.currentA).toBe(0);

      // Fresh inoculation under load starts weaker than mature, then grows over 10 days
      const freshLoaded0 = buildSnapshot(freshState, preset, 'experiment');
      const matureLoaded0 = buildSnapshot(matureState, preset, 'experiment');
      expect(freshLoaded0.outputs.powerDensityWpm2).toBeLessThan(matureLoaded0.outputs.powerDensityWpm2);

      const freshDay10 = stepSimulation(freshState, preset, 10 * 86400);
      const freshLoaded10 = buildSnapshot(freshDay10, preset, 'experiment');
      expect(freshLoaded10.state.biomassKgPerM3).toBeGreaterThan(freshState.biomassKgPerM3 * 2);
      expect(freshLoaded10.outputs.powerDensityWpm2).toBeGreaterThan(
        freshLoaded0.outputs.powerDensityWpm2
      );
      expect(Math.abs(freshLoaded10.massBalanceResidualKg)).toBeLessThan(1e-12);
    }
  });

  it('classifies operating-only vs structural config drift accurately', () => {
    const base = cloneConfig(AIR_CATHODE_MFC_PRESET);

    // No diff
    expect(diffExperimentConfig(base, base).hasDiff).toBe(false);

    // Operating-only diff: R_ext, T, pH, flowRate, influentCod
    const operatingChanged: SimulationConfig = {
      ...cloneConfig(base),
      externalResistanceOhm: 450,
      temperatureK: 305.15,
      ph: 7.4,
      influentCodKgPerM3: 1.5,
    };
    const opDiff = diffExperimentConfig(operatingChanged, base);
    expect(opDiff.hasDiff).toBe(true);
    expect(opDiff.severity).toBe('operating');
    expect(opDiff.canApplyAsIntervention).toBe(true);
    expect(opDiff.fields.map((f) => f.key).sort()).toEqual([
      'externalResistanceOhm',
      'influentCodKgPerM3',
      'ph',
      'temperatureK',
    ]);

    const patch = extractOperatingPatch(operatingChanged, base);
    expect(patch.externalResistanceOhm).toBe(450);
    expect(patch.temperatureK).toBe(305.15);
    expect(patch.ph).toBe(7.4);
    expect(patch.influentCodKgPerM3).toBe(1.5);

    // Structural diff: geometry/volume, material, initialCod, topology, or fidelity
    for (const structuralPatch of [
      { initialCodKgPerM3: 1.8 },
      { cathodeMaterialId: 'mno2' },
      { fidelity: 'L0' as const },
      { geometry: { ...base.geometry, widthM: 0.11 }, anodeVolumeM3: 0.0005 },
      { topology: 'dual-chamber-hcell' as const },
    ]) {
      const structuralCfg = { ...cloneConfig(base), ...structuralPatch };
      const stDiff = diffExperimentConfig(structuralCfg, base);
      expect(stDiff.hasDiff).toBe(true);
      expect(stDiff.severity).toBe('structural');
      expect(stDiff.canApplyAsIntervention).toBe(false);
    }
  });

  it('evaluates stabilization criterion cleanly across too_early, evolving, stabilized, and depleted regimes', () => {
    // 1. Too early (< 48 h)
    const contCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    let st = createExperimentInitialState(contCfg, 'fresh');
    const shortHistory: HistoryPoint[] = [snapshotToHistoryPoint(buildSnapshot(st, contCfg, 'experiment'))];
    for (let h = 1; h <= 24; h++) {
      st = stepSimulation(st, contCfg, 3600);
      shortHistory.push(snapshotToHistoryPoint(buildSnapshot(st, contCfg, 'experiment')));
    }
    expect(evaluateStabilization(shortHistory, contCfg).status).toBe('too_early');

    // 2. Fresh continuous startup: evolving early (~day 3), then stabilized later (~day 25)
    let contSt = createExperimentInitialState(contCfg, 'fresh');
    const contHistory: HistoryPoint[] = [
      snapshotToHistoryPoint(buildSnapshot(contSt, contCfg, 'experiment')),
    ];
    for (let step = 1; step <= 30 * 4; step++) {
      contSt = stepSimulation(contSt, contCfg, 6 * 3600);
      contHistory.push(snapshotToHistoryPoint(buildSnapshot(contSt, contCfg, 'experiment')));
    }
    const day3Eval = evaluateStabilization(contHistory.slice(0, 13), contCfg);
    expect(['evolving', 'too_early']).toContain(day3Eval.status);

    const day30Eval = evaluateStabilization(contHistory, contCfg);
    expect(day30Eval.status).toBe('stabilized');
    expect(day30Eval.stabilizedAtTimeS).not.toBeNull();
    expect(day30Eval.voltageDriftPct!).toBeLessThanOrEqual(1.0);
    expect(day30Eval.biomassDriftPct!).toBeLessThanOrEqual(1.0);
    expect(day30Eval.powerDriftPct!).toBeLessThanOrEqual(2.0);
    expect(day30Eval.codDriftPct!).toBeLessThanOrEqual(2.0);

    // 3. Batch depletion (< 2% S_0)
    const batchCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      flowRateM3PerS: 0,
      initialCodKgPerM3: 0.65,
      influentCodKgPerM3: 0.65,
    };
    let batchSt = createExperimentInitialState(batchCfg, 'mature');
    const batchHistory: HistoryPoint[] = [
      snapshotToHistoryPoint(buildSnapshot(batchSt, batchCfg, 'experiment')),
    ];
    for (let d = 1; d <= 30; d++) {
      batchSt = stepSimulation(batchSt, batchCfg, 86400);
      batchHistory.push(snapshotToHistoryPoint(buildSnapshot(batchSt, batchCfg, 'experiment')));
    }
    const batchEval = evaluateStabilization(batchHistory, batchCfg);
    expect(batchEval.status).toBe('depleted');
  });

  it('preserves OCV Infinity in experiment manifests and logged intervention events across JSON round-trip', () => {
    const ocvCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const snap = buildSnapshot(createExperimentInitialState(ocvCfg, 'fresh'), ocvCfg, 'experiment');
    const events: ExperimentEvent[] = [
      {
        id: 'evt-1',
        timeS: 5 * 86400,
        changes: [
          {
            key: 'externalResistanceOhm',
            category: 'operating',
            previousValue: 150,
            currentValue: Number.POSITIVE_INFINITY,
          },
        ],
      },
    ];
    const manifest: ExperimentManifest = {
      schemaVersion: '0.3.0',
      exportedAt: '2026-12-12T00:00:00Z',
      kind: 'experiment',
      config: ocvCfg,
      latestSnapshot: snap,
      initialCondition: 'fresh',
      durationDays: 30,
      events,
      historyPoints: 1,
      history: [snapshotToHistoryPoint(snap)],
    };

    const raw = serializeSimulationJson(manifest, 2);
    const parsed = parseSimulationJson<ExperimentManifest>(raw);
    expect(parsed.config.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(parsed.events?.[0].changes[0].currentValue).toBe(Number.POSITIVE_INFINITY);
    expect(validateConfig(parsed.config).valid).toBe(true);
  });
});
