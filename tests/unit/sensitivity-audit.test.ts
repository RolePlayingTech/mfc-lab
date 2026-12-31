import { describe, expect, it } from 'vitest';
import {
  ANODE_SURFACE_TREATMENTS,
  SURFACE_TREATMENTS,
} from '../../src/data/catalogs/materials.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  computeSensitivityTornado,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  computeGeometryVolumeM3,
  computeOhmicBreakdown,
  computePolarizationCurve,
  createInitialState,
  evaluateCircuit,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseSimulationJson,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import type { SavedRun, SimulationConfig, SimulationState } from '../../src/simulation/types.ts';

function withPatch(cfg: SimulationConfig, patch: Partial<SimulationConfig>): SimulationConfig {
  const geometry = patch.geometry ? { ...cfg.geometry, ...patch.geometry } : { ...cfg.geometry };
  const merged: SimulationConfig = { ...cfg, ...patch, geometry };
  if (patch.geometry && patch.anodeVolumeM3 === undefined) {
    merged.anodeVolumeM3 = computeGeometryVolumeM3(geometry);
  }
  return merged;
}

function bruteForcePeakPowerWpm2(state: SimulationState, cfg: SimulationConfig): number {
  let maxP = 0;
  let bestR = cfg.externalResistanceOhm;
  const n = 500;
  const logMin = Math.log10(1);
  const logMax = Math.log10(50000);
  for (let i = 0; i < n; i++) {
    const r = Math.pow(10, logMin + (i / (n - 1)) * (logMax - logMin));
    const p = evaluateCircuit(state, { ...cfg, externalResistanceOhm: r }).powerDensityWpm2;
    if (p > maxP) {
      maxP = p;
      bestR = r;
    }
  }
  let lo = Math.max(0.5, bestR / 1.1);
  let hi = bestR * 1.1;
  for (let iter = 0; iter < 40; iter++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const p1 = evaluateCircuit(state, { ...cfg, externalResistanceOhm: m1 }).powerDensityWpm2;
    const p2 = evaluateCircuit(state, { ...cfg, externalResistanceOhm: m2 }).powerDensityWpm2;
    if (p1 < p2) lo = m1;
    else hi = m2;
  }
  const refined = evaluateCircuit(state, { ...cfg, externalResistanceOhm: 0.5 * (lo + hi) }).powerDensityWpm2;
  return Math.max(maxP, refined);
}

describe('Issue #1 — D2: Anode surface treatment scope filtering & engine guard', () => {
  it('excludes cathode-only treatments from ANODE_SURFACE_TREATMENTS while preserving catalog entries', () => {
    expect(SURFACE_TREATMENTS.length).toBe(11);
    expect(ANODE_SURFACE_TREATMENTS.length).toBe(7);
    expect(ANODE_SURFACE_TREATMENTS.every((t) => t.scope === 'anode' || t.scope === 'both')).toBe(true);
    for (const cathodeId of ['ptfe-binder', 'nafion-binder', 'gdl', 'waterproofing']) {
      expect(ANODE_SURFACE_TREATMENTS.some((t) => t.id === cathodeId)).toBe(false);
    }
  });

  it('rejects cathode-scoped treatments in validateConfig and guards against anode misapplication in engine', () => {
    for (const cathodeId of ['ptfe-binder', 'nafion-binder', 'gdl', 'waterproofing']) {
      const cfg = withPatch(AIR_CATHODE_MFC_PRESET, { surfaceTreatmentId: cathodeId });
      const check = validateConfig(cfg);
      expect(check.valid).toBe(false);
      expect(check.errors.some((e) => e.includes('cathode-scoped'))).toBe(true);

      // Even if evaluateCircuit/computeOhmicBreakdown is called directly, cathode treatment falls back to untreated
      const untreatedCfg = withPatch(AIR_CATHODE_MFC_PRESET, { surfaceTreatmentId: 'none' });
      const st = createInitialState(untreatedCfg);
      const guardedOut = evaluateCircuit(st, cfg);
      const untreatedOut = evaluateCircuit(st, untreatedCfg);
      expect(guardedOut.powerDensityWpm2).toBeCloseTo(untreatedOut.powerDensityWpm2, 12);
      expect(guardedOut.codUptakeRateKgPerM3S).toBeCloseTo(untreatedOut.codUptakeRateKgPerM3S, 12);
      expect(computeOhmicBreakdown(cfg).totalOhmicOhm).toBeCloseTo(
        computeOhmicBreakdown(untreatedCfg).totalOhmicOhm,
        12
      );
    }
  });
});

describe('Issue #1 — D3: transport_limited vs supply_limited status and voltage residual disclosure', () => {
  it('classifies mass-transport current caps as transport_limited on both reactors and flags voltage residual', () => {
    for (const base of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const massCfg = withPatch(base, {
        initialCodKgPerM3: 2.5,
        influentCodKgPerM3: 2.5,
        initialBiomassKgPerM3: 0.6,
        electrolyteConductivitySPerM: 2.5,
        electrodeSpacingM: 0.01,
        anodeAreaM2: 0.0008,
        cathodeAreaM2: 0.0008,
        externalResistanceOhm: 5,
        anodeMaterialId: 'carbon-cloth',
        cathodeMaterialId: 'pt-c',
        membraneMaterialId: 'membraneless',
      });
      const snap = buildSnapshot(createInitialState(massCfg), massCfg);
      expect(snap.outputs.solverStatus).toBe('transport_limited');
      expect(snap.warnings).toContain('transport_limited');
      // With realistic n_rds=1 ORR kinetics (~91 mV/dec) and kinetic-coupled concentration
      // overpotential -(RT/(alpha_c*F))*ln(1 - j/j_lim), internal losses consume ~0.79 V of E_rev (~0.845 V)
      // at the 99.9% j_lim plateau, leaving >40 mV residual (>400x the 0.1 mV Kirchhoff tolerance).
      expect(snap.voltageBalanceResidualV).toBeGreaterThan(0.04);
      expect(snap.voltageBalanceResidualV).toBeCloseTo(
        snap.outputs.lossBreakdown.voltageBalanceResidualV,
        12
      );
      const vCheck = runPhysicsSanityChecks(snap, massCfg).find((c) => c.id === 'voltage_balance');
      expect(vCheck?.passed).toBe(false);
    }
  });

  it('classifies biological electron-supply caps as supply_limited and closes voltage balance in ok regime', () => {
    for (const base of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const okSnap = buildSnapshot(createInitialState(base), base);
      expect(okSnap.outputs.solverStatus).toBe('ok');
      expect(Math.abs(okSnap.voltageBalanceResidualV)).toBeLessThan(1e-6);
      const okChecks = runPhysicsSanityChecks(okSnap, base);
      expect(okChecks.length).toBe(6);
      expect(okChecks.every((c) => c.passed)).toBe(true);

      const supplyCfg = withPatch(base, {
        initialCodKgPerM3: 0.08,
        influentCodKgPerM3: 0.08,
        initialBiomassKgPerM3: 0.06,
        externalResistanceOhm: 40,
      });
      const supSnap = buildSnapshot(createInitialState(supplyCfg), supplyCfg);
      expect(supSnap.outputs.solverStatus).toBe('supply_limited');
      expect(supSnap.warnings).toContain('supply_limited');
      expect(supSnap.voltageBalanceResidualV).toBeGreaterThan(0.4);
      const vCheck = runPhysicsSanityChecks(supSnap, supplyCfg).find(
        (c) => c.id === 'voltage_balance'
      );
      expect(vCheck?.passed).toBe(false);
    }
  });
});

describe('Issue #1 — D5: Sterile abiotic control (X_0 === 0)', () => {
  it('keeps biomass strictly zero over 60 days without spontaneous resurrection on both reactors', () => {
    for (const base of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const abioticCfg = withPatch(base, { initialBiomassKgPerM3: 0 });
      const st0 = createInitialState(abioticCfg);
      const st60 = stepSimulation(st0, abioticCfg, 60 * 86400);
      const snap60 = buildSnapshot(st60, abioticCfg);

      expect(st60.biomassKgPerM3).toBe(0);
      expect(snap60.biofilmCoverage).toBe(0);
      expect(snap60.outputs.powerW).toBe(0);
      expect(st60.cumulativeEnergyJ).toBe(0);
      expect(Math.abs(snap60.massBalanceResidualKg)).toBeLessThan(1e-14);
    }
  });
});

describe('Issue #1 — D6 & D7: CFL-safe short-HRT stability and strict playback speed invariance', () => {
  it('maintains exact COD mass conservation and zero overshoot at short HRT (300 s)', () => {
    const washoutCfg = withPatch(AIR_CATHODE_MFC_PRESET, {
      influentCodKgPerM3: 0,
      flowRateM3PerS: AIR_CATHODE_MFC_PRESET.anodeVolumeM3 / 300,
    });
    const stFlush = stepSimulation(createInitialState(washoutCfg), washoutCfg, 3600);
    const snapFlush = buildSnapshot(stFlush, washoutCfg);
    expect(snapFlush.state.codKgPerM3).toBeGreaterThanOrEqual(0);
    expect(Math.abs(snapFlush.massBalanceResidualKg)).toBeLessThan(1e-14);

    const stepUpCfg = withPatch(AIR_CATHODE_MFC_PRESET, {
      initialCodKgPerM3: 0.2,
      influentCodKgPerM3: 1.0,
      flowRateM3PerS: AIR_CATHODE_MFC_PRESET.anodeVolumeM3 / 300,
    });
    let st = createInitialState(stepUpCfg);
    for (let k = 0; k < 10; k++) {
      st = stepSimulation(st, stepUpCfg, 600);
      expect(st.codKgPerM3).toBeLessThanOrEqual(1.0 + 1e-12);
      expect(st.codKgPerM3).toBeGreaterThanOrEqual(0);
    }
    expect(Math.abs(buildSnapshot(st, stepUpCfg).massBalanceResidualKg)).toBeLessThan(1e-14);
  });

  it('guarantees strict playback speed invariance (< 1e-6 relative COD & voltage drift) across 1x..43200x and seek', () => {
    const runChunked = (cfg: SimulationConfig, totalS: number, chunkS: number) => {
      let st = createInitialState(cfg);
      let elapsed = 0;
      while (elapsed < totalS - 1e-9) {
        const dt = Math.min(chunkS, totalS - elapsed);
        st = stepSimulation(st, cfg, dt);
        elapsed += dt;
      }
      return buildSnapshot(st, cfg);
    };

    // Continuous Air-Cathode over 1 day across fine (10s), 1000x (100s), 1h/s (360s), 30d/60s (4320s), single-chunk seek
    const contRef = runChunked(AIR_CATHODE_MFC_PRESET, 86400, 10);
    for (const chunk of [100, 360, 4320, 86400]) {
      const snap = runChunked(AIR_CATHODE_MFC_PRESET, 86400, chunk);
      const relCod = Math.abs(snap.state.codKgPerM3 - contRef.state.codKgPerM3) / contRef.state.codKgPerM3;
      const relV = Math.abs(snap.outputs.voltageV - contRef.outputs.voltageV) / contRef.outputs.voltageV;
      expect(relCod).toBeLessThan(1e-6);
      expect(relV).toBeLessThan(1e-6);
      expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-14);
    }

    // Batch H-Cell startup over 10 days across 10s, 360s (1h/s), 4320s (30d/60s), 18000s (seek)
    const batchCfg = withPatch(DUAL_CHAMBER_HCELL_PRESET, {
      flowRateM3PerS: 0,
      initialBiomassKgPerM3: 0.05,
      externalResistanceOhm: 100,
    });
    const batchRef = runChunked(batchCfg, 10 * 86400, 10);
    for (const chunk of [360, 4320, 18000, 86400]) {
      const snap = runChunked(batchCfg, 10 * 86400, chunk);
      const relCod = Math.abs(snap.state.codKgPerM3 - batchRef.state.codKgPerM3) / batchRef.state.codKgPerM3;
      const relE =
        Math.abs(snap.state.cumulativeEnergyJ - batchRef.state.cumulativeEnergyJ) /
        batchRef.state.cumulativeEnergyJ;
      expect(relCod).toBeLessThan(1e-6);
      expect(relE).toBeLessThan(1e-6);
      expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-14);
    }
  }, 15_000);
});

describe('Issue #1 — D8: Complete config validation and L0 isolation', () => {
  it('rejects negative kinetics, zero maxBiomass, and unknown catalog IDs', () => {
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { influentCodKgPerM3: -0.5 })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { maxBiomassKgPerM3: 0 })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { biomassYield: -0.1 })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { limitingCurrentDensityApm2: 0 })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { effectiveCoulombicFraction: 1.2 })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { anodeMaterialId: 'unknown-anode' })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { cathodeMaterialId: 'unknown-cat' })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { membraneMaterialId: 'unknown-mem' })).valid).toBe(false);
    expect(validateConfig(withPatch(AIR_CATHODE_MFC_PRESET, { microbeId: 'unknown-bug' })).valid).toBe(false);

    // Runtime enum domain guards for imported manifests
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        topology: 'invalid-reactor' as SimulationConfig['topology'],
      }).valid
    ).toBe(false);
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        fidelity: 'L9' as SimulationConfig['fidelity'],
      }).valid
    ).toBe(false);
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        provenance: 'guessed' as SimulationConfig['provenance'],
      }).valid
    ).toBe(false);
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        geometry: {
          ...AIR_CATHODE_MFC_PRESET.geometry,
          shape: 'hexagonal' as SimulationConfig['geometry']['shape'],
        },
      }).valid
    ).toBe(false);

    // stepSimulation safety guard on non-positive volume or negative flow
    const validState = createInitialState(AIR_CATHODE_MFC_PRESET);
    expect(() =>
      stepSimulation(validState, { ...AIR_CATHODE_MFC_PRESET, anodeVolumeM3: 0 }, 60)
    ).toThrow();
    expect(() =>
      stepSimulation(validState, { ...AIR_CATHODE_MFC_PRESET, flowRateM3PerS: -1e-9 }, 60)
    ).toThrow();
  });

  it('preserves OCV Infinity across manifest and SavedRun JSON round-trips while rejecting raw null', () => {
    for (const fidelity of ['L1', 'L0'] as const) {
      const ocvCfg = withPatch(AIR_CATHODE_MFC_PRESET, {
        fidelity,
        externalResistanceOhm: Number.POSITIVE_INFINITY,
      });
      const st = createInitialState(ocvCfg);
      const snap = buildSnapshot(st, ocvCfg);
      const pol = computePolarizationCurve(st, ocvCfg);

      const manifest = {
        schemaVersion: ocvCfg.schemaVersion,
        config: ocvCfg,
        latestSnapshot: snap,
        polarization: pol,
      };
      const manifestRaw = serializeSimulationJson(manifest, 2);
      const parsedManifest = parseSimulationJson<typeof manifest>(manifestRaw);
      expect(parsedManifest.config.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
      expect(parsedManifest.polarization[0].externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
      if (fidelity === 'L0') {
        expect(parsedManifest.latestSnapshot.outputs.electronSupplyBoundA).toBe(
          Number.POSITIVE_INFINITY
        );
      }
      expect(validateConfig(parsedManifest.config).valid).toBe(true);

      const savedRuns: SavedRun[] = [
        {
          id: `ocv-${fidelity}`,
          name: `OCV ${fidelity}`,
          createdAt: '2026-12-12T00:00:00Z',
          config: ocvCfg,
          snapshot: snap,
          polarization: pol,
        },
      ];
      const parsedRuns = parseSimulationJson<SavedRun[]>(serializeSimulationJson(savedRuns));
      expect(parsedRuns[0].config.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
      expect(validateConfig(parsedRuns[0].config).valid).toBe(true);
    }

    // Malformed payload with raw null externalResistanceOhm must NOT be revived to Infinity
    const badRaw = JSON.stringify({
      config: { ...AIR_CATHODE_MFC_PRESET, externalResistanceOhm: null },
    });
    const parsedBad = parseSimulationJson<{ config: SimulationConfig }>(badRaw);
    expect(parsedBad.config.externalResistanceOhm).toBeNull();
    expect(validateConfig(parsedBad.config).valid).toBe(false);
  });

  it('keeps L0 strictly independent of biology/materials/temperature/pH and suppresses L1 warnings', () => {
    const l0Base = withPatch(AIR_CATHODE_MFC_PRESET, {
      fidelity: 'L0',
      internalResistanceOhm: 80,
      externalResistanceOhm: 80,
    });
    const l0Perturbed = withPatch(l0Base, {
      temperatureK: 335.15,
      ph: 3.5,
      anodeMaterialId: 'biochar',
      cathodeMaterialId: 'plain-carbon',
      microbeId: 'geoglobus_ahangari',
      electrodeSpacingM: 0.005,
      electrolyteConductivitySPerM: 0.15,
      deriveInternalResistance: true,
    });
    const snapBase = buildSnapshot(createInitialState(l0Base), l0Base);
    const snapPert = buildSnapshot(createInitialState(l0Perturbed), l0Perturbed);

    expect(snapPert.outputs.powerW).toBeCloseTo(snapBase.outputs.powerW, 12);
    expect(snapPert.outputs.powerW).toBeCloseTo((l0Base.openCircuitVoltageV ** 2) / (4 * 80), 12);
    expect(snapPert.warnings).toEqual([]);

    const checks = runPhysicsSanityChecks(snapPert, l0Perturbed);
    expect(checks.some((c) => c.id === 'organism_window')).toBe(false);
    expect(checks.length).toBe(5);
    expect(checks.every((c) => c.passed)).toBe(true);
  });
});

describe('Issue #1 — D10: Polarization P_max accuracy and depleted-COD tornado honesty', () => {
  it('captures true peak power density within < 0.5% across areas and both reactors', () => {
    for (const base of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      for (const areaCm2 of [4, 25, 120]) {
        const areaM2 = areaCm2 * 1e-4;
        const sideM = Math.max(base.geometry.widthM, Math.sqrt(areaM2 * 1.1));
        const cfg = withPatch(base, {
          anodeAreaM2: areaM2,
          cathodeAreaM2: areaM2,
          geometry: {
            shape: 'rectangular',
            widthM: sideM,
            heightM: sideM,
            depthM: Math.max(base.geometry.depthM, base.electrodeSpacingM),
          },
          anodeVolumeM3:
            sideM * sideM * Math.max(base.geometry.depthM, base.electrodeSpacingM),
        });
        const st = createInitialState(cfg);
        const curve = computePolarizationCurve(st, cfg);
        expect(curve.length).toBe(49);

        const curveMaxP = Math.max(...curve.map((p) => p.powerDensityWpm2));
        const trueMaxP = bruteForcePeakPowerWpm2(st, cfg);
        const relErr = Math.abs(curveMaxP - trueMaxP) / trueMaxP;
        expect(relErr).toBeLessThan(0.005);
      }
    }
  });

  it('does not fabricate phantom COD sensitivity swings on a depleted batch reactor (S ≈ 0 or S = 0)', () => {
    const batchCfg = withPatch(AIR_CATHODE_MFC_PRESET, { flowRateM3PerS: 0 });
    const depletedState = stepSimulation(createInitialState(batchCfg), batchCfg, 30 * 86400);
    expect(depletedState.codKgPerM3).toBeLessThan(1e-6);

    for (const st of [depletedState, { ...depletedState, codKgPerM3: 0 }]) {
      const tornado = computeSensitivityTornado(st, batchCfg);
      const codBar = tornado.find((b) => b.parameterId === 'currentCodKgPerM3');
      expect(codBar).toBeDefined();
      expect(codBar!.deltaLowMWpm2).toBe(0);
      expect(codBar!.deltaHighMWpm2).toBe(0);
      expect(codBar!.totalSwingMWpm2).toBe(0);
    }
  });
});
