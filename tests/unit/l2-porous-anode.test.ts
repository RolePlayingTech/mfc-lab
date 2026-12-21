import { describe, expect, it } from 'vitest';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import type { ExperimentParameterOverride } from '../../src/data/catalogs/provenance.ts';
import { L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S } from '../../src/simulation/constants.ts';
import {
  computeSensitivityTornado,
  diagnoseLimitingMechanism,
  diffExperimentConfig,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  createExperimentInitialState,
  evaluateCircuit,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type SimulationConfig,
} from '../../src/simulation/types.ts';

function makeAnodeOverride(
  parameterPath: string,
  overrideValue: number,
  unit: string
): ExperimentParameterOverride {
  return {
    parameterPath,
    overrideValue,
    unit,
    source: 'Issue #4 unit verification fixture',
    status: 'illustrative',
  };
}

function makeL2FeltConfig(patch: Partial<SimulationConfig> = {}): SimulationConfig {
  return {
    ...cloneConfig(AIR_CATHODE_MFC_PRESET),
    fidelity: 'L2',
    anodeMaterialId: 'carbon-felt',
    anodeCollectorGeometry: 'back_plate',
    anodeThicknessM: 0.0064,
    anodeThicknessState: 'wet_uncompressed',
    anodeActiveFaces: 1,
    gapConvention: 'hold_surface_gap_constant',
    ...patch,
  };
}

describe('Issue #4 Stage 4A — Independent porous geometry schema 0.7.0 & L0/L1 honesty', () => {
  it('keeps L0 and L1 frozen operating V/I/P strictly unchanged across 1–20 mm anode thickness under hold_surface_gap_constant while updating volumes', () => {
    for (const fidelity of ['L0', 'L1'] as const) {
      const thinCfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity,
        anodeMaterialId: 'carbon-felt',
        anodeThicknessM: 0.001,
        gapConvention: 'hold_surface_gap_constant',
      };
      const thickCfg: SimulationConfig = {
        ...cloneConfig(thinCfg),
        anodeThicknessM: 0.02,
      };

      const thinSnap = buildSnapshot(createDevelopedReferenceState(thinCfg), thinCfg, 'reference');
      const thickSnap = buildSnapshot(createDevelopedReferenceState(thickCfg), thickCfg, 'reference');

      // Strictly zero L0/L1 thickness multiplier & zero fabricated spatial fields
      expect(thinSnap.l2Profile).toBeNull();
      expect(thickSnap.l2Profile).toBeNull();
      expect(thickSnap.outputs.voltageV).toBe(thinSnap.outputs.voltageV);
      expect(thickSnap.outputs.currentA).toBe(thinSnap.outputs.currentA);
      expect(thickSnap.outputs.powerW).toBe(thinSnap.outputs.powerW);
      expect(thickSnap.outputs.powerDensityWpm2).toBe(thinSnap.outputs.powerDensityWpm2);
      expect(thickSnap.effectiveSurfaceGapM).toBeCloseTo(thinSnap.effectiveSurfaceGapM, 12);

      // Material displacement volume & liquid working volume are explicitly distinct and conserved
      expect(thickSnap.anodeMaterialVolumeM3).toBeGreaterThan(thinSnap.anodeMaterialVolumeM3 * 15);
      expect(thickSnap.anodeLiquidWorkingVolumeM3).toBeLessThan(thinSnap.anodeLiquidWorkingVolumeM3);
      expect(thickSnap.anodeMaterialVolumeM3 + thickSnap.anodeLiquidWorkingVolumeM3).toBeCloseTo(
        thickCfg.anodeVolumeM3,
        12
      );
    }
  });

  it('narrows effectiveSurfaceGapM honestly under fixed_chamber_depth', () => {
    const base = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1' as const,
      gapConvention: 'fixed_chamber_depth' as const,
      anodeThicknessM: 0.002,
    };
    const thick = { ...cloneConfig(base), anodeThicknessM: 0.02 };
    const sThin = buildSnapshot(createDevelopedReferenceState(base), base, 'reference');
    const sThick = buildSnapshot(createDevelopedReferenceState(thick), thick, 'reference');

    expect(sThin.effectiveSurfaceGapM).toBeCloseTo(base.geometry.depthM - 0.002, 10);
    expect(sThick.effectiveSurfaceGapM).toBeCloseTo(thick.geometry.depthM - 0.02, 10);
    expect(sThick.effectiveSurfaceGapM).toBeLessThan(sThin.effectiveSurfaceGapM);
  });

  it('validates porous geometry fields & overrides and migrates legacy 0.2.0..0.6.0 manifests to 0.7.0 cleanly', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe('0.7.0');
    expect(AIR_CATHODE_MFC_PRESET.schemaVersion).toBe('0.7.0');
    expect(DUAL_CHAMBER_HCELL_PRESET.schemaVersion).toBe('0.7.0');

    // Out-of-domain rejections
    expect(validateConfig(makeL2FeltConfig({ anodeThicknessM: 0.00005 })).valid).toBe(false);
    expect(validateConfig(makeL2FeltConfig({ anodeThicknessM: 0.05 })).valid).toBe(false);
    expect(
      validateConfig(
        makeL2FeltConfig({ anodeActiveFaces: 3 as unknown as SimulationConfig['anodeActiveFaces'] })
      ).valid
    ).toBe(false);
    expect(
      validateConfig(
        makeL2FeltConfig({
          researchOverrides: [makeAnodeOverride('anode.porosity', 1.2, '1')],
        })
      ).valid
    ).toBe(false);

    // Legacy 0.6.0 manifest migration without session override leakage
    const sessionWithOverrides = makeL2FeltConfig({
      anodeThicknessM: 0.025,
      gapConvention: 'fixed_chamber_depth',
      researchOverrides: [makeAnodeOverride('anode.effectiveConductivitySPerM', 0.3, 'S/m')],
    });
    const legacy060Raw: Record<string, unknown> = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      schemaVersion: '0.6.0',
      anodeMaterialId: 'carbon-felt',
      externalResistanceOhm: 'Infinity',
    };
    delete legacy060Raw.anodeThicknessM;
    delete legacy060Raw.anodeCollectorGeometry;
    delete legacy060Raw.gapConvention;

    const migrated = parseImportedManifestConfig(
      JSON.stringify({ schemaVersion: '0.6.0', config: legacy060Raw }),
      sessionWithOverrides
    );
    expect(migrated.ok).toBe(true);
    expect(migrated.config?.schemaVersion).toBe('0.7.0');
    expect(migrated.config?.anodeCollectorGeometry).toBe('back_plate');
    expect(migrated.config?.gapConvention).toBe('hold_surface_gap_constant');
    expect(migrated.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(migrated.config?.researchOverrides).toBeUndefined();

    // Round-trip L2 v0.7.0 manifest with porous overrides
    const l2WithOv = makeL2FeltConfig({
      anodeThicknessM: 0.012,
      anodeActiveFaces: 2,
      anodeThicknessState: 'compressed_in_cell',
      researchOverrides: [makeAnodeOverride('anode.effectiveConductivitySPerM', 1.5, 'S/m')],
    });
    const serialized = serializeSimulationJson({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      kind: 'reference',
      config: l2WithOv,
    });
    const reimported = parseImportedManifestConfig(serialized, DUAL_CHAMBER_HCELL_PRESET);
    expect(reimported.ok).toBe(true);
    expect(reimported.config?.fidelity).toBe('L2');
    expect(reimported.config?.anodeThicknessM).toBeCloseTo(0.012, 10);
    expect(reimported.config?.anodeActiveFaces).toBe(2);
    expect(reimported.config?.anodeThicknessState).toBe('compressed_in_cell');
    expect(reimported.config?.researchOverrides?.[0]?.overrideValue).toBeCloseTo(1.5, 10);

    // Structural diff classification for porous geometry changes
    const diff = diffExperimentConfig(
      makeL2FeltConfig({ anodeThicknessM: 0.015 }),
      makeL2FeltConfig({ anodeThicknessM: 0.0064 })
    );
    expect(diff.severity).toBe('structural');
    expect(diff.fields.some((f) => f.key === 'anodeThicknessM')).toBe(true);
  });
});

describe('Issue #4 Stage 4B — L2 1D porous anode FVM convergence, balances & 5 physical regimes', () => {
  it('converges monotonically across N = 20, 40, 80 with < 2% error at N = 40 and tight charge/mass/voltage closure', () => {
    const cfg = makeL2FeltConfig({ anodeThicknessM: 0.0064 });
    const state = createDevelopedReferenceState(cfg);

    const out20 = evaluateCircuit(state, cfg, undefined, { meshNodes: 20 });
    const out40 = evaluateCircuit(state, cfg, undefined, { meshNodes: 40 });
    const out80 = evaluateCircuit(state, cfg, undefined, { meshNodes: 80 });

    for (const out of [out20, out40, out80]) {
      expect(out.l2Profile).not.toBeNull();
      expect(out.l2Profile!.converged).toBe(true);
      expect(out.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
      expect(out.l2Profile!.massBalanceResidualKgPerS).toBeLessThan(1e-12);
      expect(Math.abs(out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-9);
    }

    const p20 = out20.powerDensityWpm2;
    const p40 = out40.powerDensityWpm2;
    const p80 = out80.powerDensityWpm2;
    const err20 = Math.abs(p20 - p80) / p80;
    const err40 = Math.abs(p40 - p80) / p80;

    expect(err40).toBeLessThan(err20);
    expect(err40).toBeLessThan(0.02);

    const snap40 = buildSnapshot(state, cfg, 'reference');
    const checks = runPhysicsSanityChecks(snap40, cfg);
    expect(checks.every((c) => c.passed)).toBe(true);
  });

  it('reproduces all 5 emergent porous-anode thickness regimes without forced monotonicity', () => {
    const evalP = (patch: Partial<SimulationConfig>, L_m: number) => {
      const cfg = makeL2FeltConfig({ ...patch, anodeThicknessM: L_m });
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(out.l2Profile?.converged).toBe(true);
      return out;
    };

    // Regime 1: Baseline felt rises from thin to intermediate thickness and depletes inner substrate at thick felt
    const r1Thin = evalP({ externalResistanceOhm: 100 }, 0.0015);
    const r1Mid = evalP({ externalResistanceOhm: 100 }, 0.008);
    const r1Thick = evalP({ externalResistanceOhm: 100 }, 0.024);
    expect(r1Mid.powerDensityWpm2).toBeGreaterThan(r1Thin.powerDensityWpm2);
    expect(Math.min(...r1Thick.l2Profile!.substrateKgPerM3)).toBeLessThan(0.25);
    expect(Math.min(...r1Thick.l2Profile!.substrateKgPerM3)).toBeLessThan(
      Math.min(...r1Mid.l2Profile!.substrateKgPerM3)
    );
    expect(r1Thick.l2Profile!.solidOhmicDropV).toBeGreaterThan(r1Mid.l2Profile!.solidOhmicDropV * 2);

    // Regime 2: Low substrate diffusivity D_S causes early plateau well below baseline
    const lowDiffPatch: Partial<SimulationConfig> = {
      externalResistanceOhm: 100,
      researchOverrides: [makeAnodeOverride('anode.substrateDiffusivityM2PerS', 1e-10, 'm²/s')],
    };
    const r2At4 = evalP(lowDiffPatch, 0.004);
    const r2At14 = evalP(lowDiffPatch, 0.014);
    expect(r2At14.powerDensityWpm2).toBeLessThan(r1Mid.powerDensityWpm2 * 0.8);
    expect(Math.abs(r2At14.powerDensityWpm2 - r2At4.powerDensityWpm2) / r2At4.powerDensityWpm2).toBeLessThan(
      0.1
    );

    // Regime 3: Low solid conductivity sigma_eff = 0.25 S/m produces genuine peak-and-decline at thick felt
    const lowSigmaPatch: Partial<SimulationConfig> = {
      externalResistanceOhm: 100,
      researchOverrides: [makeAnodeOverride('anode.effectiveConductivitySPerM', 0.25, 'S/m')],
    };
    const r3AtThin = evalP(lowSigmaPatch, 0.0005);
    const r3AtPeak = evalP(lowSigmaPatch, 0.003);
    const r3At24 = evalP(lowSigmaPatch, 0.024);
    expect(r3AtPeak.powerDensityWpm2).toBeGreaterThan(r3AtThin.powerDensityWpm2);
    expect(r3At24.powerDensityWpm2).toBeLessThan(r3AtPeak.powerDensityWpm2 * 0.85);
    expect(r3At24.l2Profile!.solidOhmicDropV).toBeGreaterThan(0.1);

    // Regime 4: High O2 crossover thin-anode poisoning vs thick anoxic shielding (Ahn & Logan 2013 wastewater consortium)
    const highO2Patch: Partial<SimulationConfig> = {
      externalResistanceOhm: 100,
      microbeId: 'mixed-wastewater-consortium',
      gdlId: 'ptfe-0dl',
      electrodeSpacingM: 0.01,
    };
    const r4Thin = evalP(highO2Patch, 0.0005);
    const r4Shielded = evalP(highO2Patch, 0.01);
    expect(r4Thin.l2Profile!.anoxicFraction).toBeLessThan(0.25);
    expect(r4Shielded.l2Profile!.anoxicFraction).toBeGreaterThan(0.8);
    expect(r4Shielded.powerDensityWpm2).toBeGreaterThan(r4Thin.powerDensityWpm2 * 1.1);

    // Regime 5: Cathode-limited masking keeps power nearly flat across 1.5 -> 14 mm
    const catLimitedPatch: Partial<SimulationConfig> = {
      externalResistanceOhm: 150,
      cathodeAreaM2: 0.0004,
      cathodeMaterialId: 'plain-carbon',
      gdlId: 'ptfe-8dl',
    };
    const r5At1_5 = evalP(catLimitedPatch, 0.0015);
    const r5At14 = evalP(catLimitedPatch, 0.014);
    const relSpread =
      Math.abs(r5At14.powerDensityWpm2 - r5At1_5.powerDensityWpm2) / r5At1_5.powerDensityWpm2;
    expect(relSpread).toBeLessThan(0.15);
  });

  it('captures collector geometry, active faces, compression state, and L2 limiting-mechanism diagnostics', () => {
    // Ti core spine halves solid ohmic drop path compared to back plate on thick resistive felt
    const backCfg = makeL2FeltConfig({
      anodeThicknessM: 0.02,
      anodeCollectorGeometry: 'back_plate',
      externalResistanceOhm: 100,
      researchOverrides: [makeAnodeOverride('anode.effectiveConductivitySPerM', 0.25, 'S/m')],
    });
    const spineCfg = { ...cloneConfig(backCfg), anodeCollectorGeometry: 'titanium_core_spine' as const };
    const outBack = evaluateCircuit(createDevelopedReferenceState(backCfg), backCfg);
    const outSpine = evaluateCircuit(createDevelopedReferenceState(spineCfg), spineCfg);
    expect(outSpine.l2Profile!.solidOhmicDropV).toBeLessThan(outBack.l2Profile!.solidOhmicDropV * 0.6);
    expect(outSpine.powerDensityWpm2).toBeGreaterThan(outBack.powerDensityWpm2);

    // Two active anolyte faces increase power under substrate diffusion limitation
    const oneFaceCfg = makeL2FeltConfig({
      anodeThicknessM: 0.01,
      anodeActiveFaces: 1,
      externalResistanceOhm: 100,
      researchOverrides: [makeAnodeOverride('anode.substrateDiffusivityM2PerS', 1e-10, 'm²/s')],
    });
    const twoFaceCfg = { ...cloneConfig(oneFaceCfg), anodeActiveFaces: 2 as const };
    const out1 = evaluateCircuit(createDevelopedReferenceState(oneFaceCfg), oneFaceCfg);
    const out2 = evaluateCircuit(createDevelopedReferenceState(twoFaceCfg), twoFaceCfg);
    expect(out2.powerDensityWpm2).toBeGreaterThan(out1.powerDensityWpm2 * 1.3);

    // Compression decreases effective pore porosity and raises solid conductivity
    const wetCfg = makeL2FeltConfig({ anodeThicknessState: 'wet_uncompressed' });
    const compCfg = makeL2FeltConfig({ anodeThicknessState: 'compressed_in_cell' });
    const outWet = evaluateCircuit(createDevelopedReferenceState(wetCfg), wetCfg);
    const outComp = evaluateCircuit(createDevelopedReferenceState(compCfg), compCfg);
    expect(outComp.l2Profile!.effectivePorePorosity).toBeLessThan(
      outWet.l2Profile!.effectivePorePorosity
    );
    expect(outComp.l2Profile!.effectiveConductivitySPerM).toBeGreaterThan(
      outWet.l2Profile!.effectiveConductivitySPerM
    );

    // Limiting-mechanism diagnosis removes anode_porous_transport from unavailableMechanisms in L2
    const stateBack = createDevelopedReferenceState(backCfg);
    const snapBack = buildSnapshot(stateBack, backCfg, 'reference');
    const polBack = computePolarizationCurve(stateBack, backCfg);
    const diagL2 = diagnoseLimitingMechanism(backCfg, stateBack, snapBack, polBack);
    expect(diagL2.observedLossLedger.unavailableMechanisms).not.toContain('anode_porous_transport');
    expect(diagL2.sensitivities.anodePorousTransportRelief10PctDeltaPct).not.toBeNull();
    expect(diagL2.sensitivities.anodePorousTransportRelief10PctDeltaPct!).toBeGreaterThan(0);

    // Sensitivity tornado adds anodeThicknessM in L2 (9 bars) while preserving 8 bars in L1
    const tornadoL2 = computeSensitivityTornado(stateBack, backCfg);
    expect(tornadoL2).toHaveLength(9);
    expect(tornadoL2.some((b) => b.parameterId === 'anodeThicknessM')).toBe(true);
    const l1Cfg = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L1' as const };
    expect(computeSensitivityTornado(createDevelopedReferenceState(l1Cfg), l1Cfg)).toHaveLength(8);
  });

  it('handles edge cases (OCV Infinity, abiotic, depleted), 7-day L2 COD conservation, and H-Cell L2 cleanly', () => {
    // 1. OCV Infinity
    const ocvCfg = makeL2FeltConfig({ externalResistanceOhm: Number.POSITIVE_INFINITY });
    const ocvOut = evaluateCircuit(createDevelopedReferenceState(ocvCfg), ocvCfg);
    expect(ocvOut.solverStatus).toBe('open_circuit');
    expect(ocvOut.currentA).toBe(0);
    expect(ocvOut.voltageV).toBeCloseTo(ocvOut.reversibleVoltageV, 9);
    expect(ocvOut.l2Profile?.converged).toBe(true);

    // 2. Abiotic (zero biomass)
    const cfg = makeL2FeltConfig();
    const abioticState = {
      ...createDevelopedReferenceState(cfg),
      biomassKgPerM3: 0,
      suspendedBiomassKgPerM3: 0,
      attachedActiveBiofilmKgPerM2: 0,
      attachedInactiveBiofilmKgPerM2: 0,
    };
    const abioticOut = evaluateCircuit(abioticState, cfg);
    expect(abioticOut.currentA).toBe(0);
    expect(abioticOut.powerW).toBe(0);
    expect(abioticOut.l2Profile?.converged).toBe(true);

    // 3. Depleted substrate (S = 0)
    const depletedState = { ...createDevelopedReferenceState(cfg), codKgPerM3: 0 };
    const depletedOut = evaluateCircuit(depletedState, cfg);
    expect(depletedOut.currentA).toBe(0);
    expect(depletedOut.l2Profile?.converged).toBe(true);

    // 4. 7-day L2 Band 2 dynamic experiment COD mass conservation < 1e-12 kg
    let dynState = createExperimentInitialState(cfg, 'fresh');
    for (let day = 0; day < 7; day++) {
      dynState = stepSimulation(dynState, cfg, 86400);
    }
    const snap7 = buildSnapshot(dynState, cfg, 'experiment');
    expect(Math.abs(snap7.massBalanceResidualKg)).toBeLessThan(1e-12);
    expect(snap7.coulombicEfficiency).toBeGreaterThan(0);
    expect(snap7.coulombicEfficiency).toBeLessThanOrEqual(1);
    expect(snap7.outputs.l2Profile?.converged).toBe(true);

    // 5. Dual-Chamber H-Cell L2 runs cleanly without errors and closes balances
    const hcellL2: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      fidelity: 'L2',
      anodeThicknessM: 0.005,
    };
    const hcellOut = evaluateCircuit(createDevelopedReferenceState(hcellL2), hcellL2);
    expect(hcellOut.l2Profile?.converged).toBe(true);
    expect(hcellOut.powerDensityWpm2).toBeGreaterThan(0);
    expect(hcellOut.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
    expect(Math.abs(hcellOut.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-9);
  });

  it('enforces exact KCL (∫ j_F dx · A_a === currentA), convergence & positive surplus on cathode transport-limited L2 cells and never leaks L2 fidelity into legacy manifests', () => {
    const integrateProfileCurrentA = (out: ReturnType<typeof evaluateCircuit>, areaM2: number) => {
      const p = out.l2Profile!;
      const dx = p.anodeThicknessM / p.meshNodes;
      return p.localFaradaicCurrentDensityApm3.reduce((sum, iv) => sum + iv * dx * areaM2, 0);
    };

    // Repro A: Flooded GDL (s_w = 0.85) across R_ext = 5, 50, 150 Ohm
    for (const rExt of [5, 50, 150]) {
      const floodedCfg = makeL2FeltConfig({
        anodeThicknessM: 0.008,
        externalResistanceOhm: rExt,
        researchOverrides: [makeAnodeOverride('gdl.waterSaturation', 0.85, '1')],
      });
      const out = evaluateCircuit(createDevelopedReferenceState(floodedCfg), floodedCfg);
      expect(out.solverStatus).toBe('transport_limited');
      expect(out.l2Profile?.converged).toBe(true);
      expect(out.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
      expect(out.lossBreakdown.voltageBalanceResidualV).toBeGreaterThan(0);
      const profI = integrateProfileCurrentA(out, floodedCfg.anodeAreaM2);
      expect(Math.abs(profI - out.currentA) / Math.max(1e-12, out.currentA)).toBeLessThan(1e-6);
    }

    // Repro B: Small Pt/C cathode (4 cm2, ptfe-8dl) at R_ext = 150 Ohm
    const smallCatCfg = makeL2FeltConfig({
      anodeThicknessM: 0.008,
      cathodeAreaM2: 0.0004,
      gdlId: 'ptfe-8dl',
      cathodeMaterialId: 'pt-c',
      externalResistanceOhm: 150,
    });
    const outSmall = evaluateCircuit(createDevelopedReferenceState(smallCatCfg), smallCatCfg);
    expect(outSmall.solverStatus).toBe('transport_limited');
    expect(outSmall.l2Profile?.converged).toBe(true);
    expect(outSmall.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
    expect(outSmall.lossBreakdown.voltageBalanceResidualV).toBeGreaterThan(0);
    const profISmall = integrateProfileCurrentA(outSmall, smallCatCfg.anodeAreaM2);
    expect(Math.abs(profISmall - outSmall.currentA) / Math.max(1e-12, outSmall.currentA)).toBeLessThan(
      1e-6
    );

    // Legacy 0.6.0 manifest omitting `fidelity` imported into an active L2 session MUST resolve to 'L1'
    const activeL2Session = makeL2FeltConfig();
    const minimal060: Record<string, unknown> = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      schemaVersion: '0.6.0',
    };
    delete minimal060.fidelity;
    const imported = parseImportedManifestConfig(
      JSON.stringify({ schemaVersion: '0.6.0', config: minimal060 }),
      activeL2Session
    );
    expect(imported.ok).toBe(true);
    expect(imported.config?.schemaVersion).toBe('0.7.0');
    expect(imported.config?.fidelity).toBe('L1');
  });

  it('converges cleanly without Zeno step-freeze across thick unflooded (12–30 mm, 500–1500 Ω) and thick flooded (18–30 mm, s_w=0.85, 50–200 Ω) anodes', () => {
    const integrateProfileCurrentA = (out: ReturnType<typeof evaluateCircuit>, areaM2: number) => {
      const p = out.l2Profile!;
      const dx = p.anodeThicknessM / p.meshNodes;
      return p.localFaradaicCurrentDensityApm3.reduce((sum, iv) => sum + iv * dx * areaM2, 0);
    };

    // Unflooded thick carbon felt across high-load tail resistances (incl. default R_ext = 1000 Ω)
    for (const LaMm of [12, 15, 17, 19, 20, 25, 30]) {
      for (const rExt of [500, 1000, 1500]) {
        const cfg = makeL2FeltConfig({
          anodeThicknessM: LaMm / 1000,
          externalResistanceOhm: rExt,
        });
        const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
        expect(out.solverStatus).toBe('ok');
        expect(out.l2Profile?.converged).toBe(true);
        expect(out.currentA).toBeGreaterThan(0.0005);
        expect(Math.abs(out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
        expect(out.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
        const profI = integrateProfileCurrentA(out, cfg.anodeAreaM2);
        expect(Math.abs(profI - out.currentA) / out.currentA).toBeLessThan(1e-6);
      }
    }

    // Thick flooded anodes (s_w = 0.85) across 18–30 mm and R_ext = 50, 200 Ω
    for (const LaMm of [18, 20, 22, 25, 30]) {
      for (const rExt of [50, 200]) {
        const cfg = makeL2FeltConfig({
          anodeThicknessM: LaMm / 1000,
          externalResistanceOhm: rExt,
          researchOverrides: [makeAnodeOverride('gdl.waterSaturation', 0.85, '1')],
        });
        const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
        expect(out.solverStatus).toBe('transport_limited');
        expect(out.l2Profile?.converged).toBe(true);
        expect(out.lossBreakdown.voltageBalanceResidualV).toBeGreaterThan(0);
        expect(out.l2Profile!.chargeBalanceResidualA).toBeLessThan(1e-8);
        const profI = integrateProfileCurrentA(out, cfg.anodeAreaM2);
        expect(Math.abs(profI - out.currentA) / out.currentA).toBeLessThan(1e-6);
      }
    }
  });

  it('#57 & #9 P2: preserves porous override provenance status, decomposes L2 anode overpotential exactly, and uses named O2 scavenging constant', () => {
    expect(L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S).toBe(1.6e-7);

    // 1. User override statuses ('measured', 'fitted', 'literature_range') propagate untouched into porousPropertyProvenance
    const overrideStatusCfg = makeL2FeltConfig({
      anodeThicknessM: 0.008,
      researchOverrides: [
        {
          parameterPath: 'anode.porosity',
          overrideValue: 0.88,
          unit: '1',
          status: 'measured',
          source: 'Gravimetric wet-cell measurement',
        },
        {
          parameterPath: 'anode.tortuosity',
          overrideValue: 1.7,
          unit: '1',
          status: 'fitted',
          source: 'EIS tortuosity fit',
        },
        {
          parameterPath: 'anode.volumetricAreaM2PerM3',
          overrideValue: 7500,
          unit: 'm²/m³',
          status: 'literature_range',
          source: 'Micro-CT fiber-mat literature',
        },
        {
          parameterPath: 'anode.effectiveConductivitySPerM',
          overrideValue: 8.5,
          unit: 'S/m',
          status: 'measured',
          source: '4-point compressed felt probe',
        },
        {
          parameterPath: 'anode.substrateDiffusivityM2PerS',
          overrideValue: 1.05e-9,
          unit: 'm²/s',
          status: 'literature_range',
          source: 'Aqueous acetate diffusivity table',
        },
      ],
    });
    const ovSnap = buildSnapshot(
      createDevelopedReferenceState(overrideStatusCfg),
      overrideStatusCfg,
      'reference'
    );
    expect(ovSnap.l2Profile?.porousPropertyProvenance).toEqual({
      porosityStatus: 'measured',
      tortuosityStatus: 'fitted',
      volumetricAreaStatus: 'literature_range',
      effectiveConductivityStatus: 'measured',
      substrateDiffusivityStatus: 'literature_range',
    });

    // 2. Exact L2 composite anode overpotential decomposition across all porous regimes & collector geometries
    const decompConfigs: SimulationConfig[] = [
      makeL2FeltConfig({ anodeThicknessM: 0.0064, externalResistanceOhm: 100 }),
      makeL2FeltConfig({
        anodeThicknessM: 0.024,
        externalResistanceOhm: 100,
        researchOverrides: [makeAnodeOverride('anode.effectiveConductivitySPerM', 0.25, 'S/m')],
      }),
      makeL2FeltConfig({
        anodeThicknessM: 0.014,
        externalResistanceOhm: 100,
        researchOverrides: [makeAnodeOverride('anode.substrateDiffusivityM2PerS', 1e-10, 'm²/s')],
      }),
      makeL2FeltConfig({
        anodeThicknessM: 0.012,
        externalResistanceOhm: 100,
        electrolyteConductivitySPerM: 0.15,
      }),
      makeL2FeltConfig({
        anodeThicknessM: 0.016,
        anodeCollectorGeometry: 'titanium_core_spine',
        anodeActiveFaces: 2,
        externalResistanceOhm: 100,
      }),
      makeL2FeltConfig({
        anodeMaterialId: 'graphite-plate',
        anodeThicknessM: 0.003,
        anodeThicknessState: 'dry_nominal',
        externalResistanceOhm: 100,
      }),
      {
        ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
        fidelity: 'L2',
        anodeThicknessM: 0.005,
        externalResistanceOhm: 100,
      },
    ];

    for (const cfg of decompConfigs) {
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(out.l2Profile?.converged).toBe(true);
      expect(out.anodeBvActivationLossV).toBeGreaterThanOrEqual(0);
      expect(out.anodePorousMatrixOhmicLossV).toBeGreaterThanOrEqual(0);
      expect(out.anodePorousIonicLossV).toBeGreaterThanOrEqual(0);
      expect(out.anodePoreConcentrationLossV).toBeGreaterThanOrEqual(0);

      const sumSubLosses =
        out.anodeBvActivationLossV +
        out.anodePorousMatrixOhmicLossV +
        out.anodePorousIonicLossV +
        out.anodePoreConcentrationLossV;
      expect(Math.abs(sumSubLosses - out.anodeTotalOverpotentialV)).toBeLessThan(1e-6);
      expect(out.anodeTotalOverpotentialV).toBeCloseTo(out.anodeActivationLossV, 12);

      // CircuitOutputs and LossBreakdown stay 100% synchronized
      expect(out.lossBreakdown.anodeTotalOverpotentialV).toBe(out.anodeTotalOverpotentialV);
      expect(out.lossBreakdown.anodeBvActivationLossV).toBe(out.anodeBvActivationLossV);
      expect(out.lossBreakdown.anodePorousMatrixOhmicLossV).toBe(out.anodePorousMatrixOhmicLossV);
      expect(out.lossBreakdown.anodePorousIonicLossV).toBe(out.anodePorousIonicLossV);
      expect(out.lossBreakdown.anodePoreConcentrationLossV).toBe(out.anodePoreConcentrationLossV);

      // Whole-cell Kirchhoff balance holds to < 1e-9 V on converged ok points
      if (out.solverStatus === 'ok') {
        expect(Math.abs(out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-9);
        const kirchhoffDecomposed =
          out.reversibleVoltageV -
          (out.voltageV +
            sumSubLosses +
            out.cathodeActivationLossV +
            out.ohmicLossV +
            out.concentrationLossV);
        expect(Math.abs(kirchhoffDecomposed)).toBeLessThan(1e-9);
      }
    }

    // Physical mechanism attribution: resistive solid matrix drives matrix ohmic drop; low D_S drives pore conc loss
    const baselineL2 = evaluateCircuit(createDevelopedReferenceState(decompConfigs[0]), decompConfigs[0]);
    const resistiveL2 = evaluateCircuit(createDevelopedReferenceState(decompConfigs[1]), decompConfigs[1]);
    const lowDiffL2 = evaluateCircuit(createDevelopedReferenceState(decompConfigs[2]), decompConfigs[2]);
    const lowKappaL2 = evaluateCircuit(createDevelopedReferenceState(decompConfigs[3]), decompConfigs[3]);
    expect(resistiveL2.anodePorousMatrixOhmicLossV).toBeGreaterThan(
      baselineL2.anodePorousMatrixOhmicLossV * 5
    );
    expect(lowDiffL2.anodePoreConcentrationLossV).toBeGreaterThan(
      baselineL2.anodePoreConcentrationLossV * 2
    );
    expect(lowKappaL2.anodePorousIonicLossV).toBeGreaterThan(baselineL2.anodePorousIonicLossV * 2);

    // L1 keeps porous sub-losses strictly 0 and Kirchhoff residual < 1e-9 V
    const l1Cfg = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L1' as const };
    const l1Out = evaluateCircuit(createDevelopedReferenceState(l1Cfg), l1Cfg);
    expect(l1Out.anodePorousMatrixOhmicLossV).toBe(0);
    expect(l1Out.anodePorousIonicLossV).toBe(0);
    expect(l1Out.anodePoreConcentrationLossV).toBe(0);
    expect(l1Out.anodeBvActivationLossV).toBe(l1Out.anodeTotalOverpotentialV);
    expect(l1Out.anodeTotalOverpotentialV).toBe(l1Out.anodeActivationLossV);
    expect(Math.abs(l1Out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-9);
  });
});
