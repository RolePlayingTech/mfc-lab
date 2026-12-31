import { describe, expect, it, vi } from 'vitest';
import {
  createCustomCathodeProfile,
  createCustomMembraneProfile,
} from '../../src/data/catalogs/customComponents.ts';
import {
  createCustomCathodeDraftFromBuiltIn,
  createCustomMembraneDraftFromBuiltIn,
  getAnodeMaterial,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  analyzePolarizationCurve,
  computeSensitivityTornado,
} from '../../src/simulation/analytics.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeAccessibleChamberFaceAreaM2,
  computeGeometryVolumeM3,
  computeOhmicBreakdown,
  computePolarizationCurve,
  computePorousElectrodeGeometry,
  createDevelopedReferenceState,
  evaluateCircuit,
  EXTERNAL_LOAD_MAX_OHM,
  EXTERNAL_LOAD_MIN_OHM,
  normalizeOperationalAnodeThicknessState,
  resolveAnodePorousProperties,
  resolveMembraneSeparator,
  resolveReactorGeometry,
  validateConfig,
} from '../../src/simulation/engine.ts';
import { createL2Workspace, DEFAULT_L2_MESH_NODES } from '../../src/simulation/l2PorousAnode.ts';
import {
  resolveSweepParameterDomain,
  runSweep1D,
  SWEEP_PARAMETER_SPECS,
} from '../../src/simulation/sweeps.ts';
import type { PolarizationPoint, SimulationConfig } from '../../src/simulation/types.ts';
import { runSourcedUncertaintyAnalysis } from '../../src/simulation/uncertainty.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';
import { mergeLiveConfigPatch } from '../../src/worker/useSimulationWorker.ts';

describe('Baseline reproductions for Issues #63, #60, #62 & Worker Audit #3', () => {
  it('#63 repro: rejects 4x4 cm chamber face with 120 cm2 flat air cathode & anode', () => {
    const geom = { shape: 'rectangular' as const, widthM: 0.04, heightM: 0.04, depthM: 0.055 };
    const impossibleCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      geometry: geom,
      anodeVolumeM3: computeGeometryVolumeM3(geom),
      anodeAreaM2: 0.012, // 120 cm² on 16 cm² face
      cathodeAreaM2: 0.012, // 120 cm² on 16 cm² face
    };
    const res = validateConfig(impossibleCfg);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
    const resolved = resolveReactorGeometry(impossibleCfg);
    expect(resolved.isPhysicallyValid).toBe(false);
    expect(resolved.errors.some((e) => e.code === 'anode_exceeds_chamber_face')).toBe(true);
    expect(resolved.errors.some((e) => e.code === 'cathode_exceeds_chamber_face')).toBe(true);
  });

  it('#60 repro: fixed_chamber_depth rejects overlap and does NOT silently floor 2 mm gap to 3 mm', () => {
    const overlapGeom = { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.01 };
    const overlapCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.012, // 12 mm > 10 mm depth!
      gapConvention: 'fixed_chamber_depth',
      geometry: overlapGeom,
      anodeVolumeM3: computeGeometryVolumeM3(overlapGeom),
    };
    expect(validateConfig(overlapCfg).valid).toBe(false);
    expect(
      resolveReactorGeometry(overlapCfg).errors.some(
        (e) => e.code === 'fixed_depth_electrode_overlap'
      )
    ).toBe(true);

    const exact2mmGeom = { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.01 };
    const exact2mmCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008, // 10 mm - 8 mm = exact 2.0 mm gap
      gapConvention: 'fixed_chamber_depth',
      geometry: exact2mmGeom,
      anodeVolumeM3: computeGeometryVolumeM3(exact2mmGeom),
    };
    expect(validateConfig(exact2mmCfg).valid).toBe(true);
    expect(computePorousElectrodeGeometry(exact2mmCfg).effectiveSurfaceGapM).toBeCloseTo(0.002, 9);
  });

  it('#60 repro: supports 1-100 mm spacing in sweeps (including 2.5 mm Ahn & Logan SEA) and rejects sub-mm spacing', () => {
    expect(SWEEP_PARAMETER_SPECS.electrodeSpacingM.hardMin).toBeCloseTo(0.001, 9);
    const sweep = runSweep1D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      parameterId: 'electrodeSpacingM',
      min: 0.001,
      max: 0.01,
      steps: 10,
      mode: 'reference',
      computePolarization: false,
    });
    expect(sweep.displayUnit).toBe('mm');
    expect(sweep.points[0].paramValue).toBeCloseTo(0.001, 9);
    expect(sweep.points[0].displayValue).toBeCloseTo(1.0, 9);

    const subMmCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      electrodeSpacingM: 0.0004, // 0.4 mm < 1 mm
      gapConvention: 'hold_surface_gap_constant',
    };
    expect(validateConfig(subMmCfg).valid).toBe(false);
  });

  it('#63 repro: compressing the same carbon-felt sample conserves solid material volume without creating phantom mass', () => {
    const baseCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      anodeAreaM2: 0.0012, // 12 cm²
      cathodeAreaM2: 0.0023, // 23 cm²
      electrodeSpacingM: 0.008,
      anodeCollectorGeometry: 'back_plate',
      surfaceTreatmentId: 'none',
      anodeThicknessState: 'wet_uncompressed',
    };
    const dryCfg: SimulationConfig = { ...cloneConfig(baseCfg), anodeThicknessState: 'dry_nominal' };
    const compCfg: SimulationConfig = {
      ...cloneConfig(baseCfg),
      anodeThicknessState: 'compressed_in_cell',
    };

    const snapWet = buildSnapshot(createDevelopedReferenceState(baseCfg), baseCfg, 'reference');
    const snapDry = buildSnapshot(createDevelopedReferenceState(dryCfg), dryCfg, 'reference');
    const snapComp = buildSnapshot(createDevelopedReferenceState(compCfg), compCfg, 'reference');

    // Legacy dry_nominal === wet_uncompressed backward compatibility
    expect(snapDry.anodeMaterialVolumeM3).toBeCloseTo(snapWet.anodeMaterialVolumeM3, 15);
    expect(snapDry.outputs.powerW).toBeCloseTo(snapWet.outputs.powerW, 12);

    // Compression of the same sample MUST conserve solid carbon volume V_mat and shrink in-cell L_eff
    expect(snapComp.anodeMaterialVolumeM3).toBeCloseTo(snapWet.anodeMaterialVolumeM3, 12);
    expect(snapComp.l2Profile!.anodeThicknessM).toBeLessThan(snapWet.l2Profile!.anodeThicknessM);
    expect(snapComp.l2Profile!.effectivePorePorosity).toBeLessThan(
      snapWet.l2Profile!.effectivePorePorosity
    );
    expect(snapComp.l2Profile!.effectiveConductivitySPerM).toBeGreaterThan(
      snapWet.l2Profile!.effectiveConductivitySPerM
    );
  });

  it('#62 repro: porous ceramic separator resistance scales inversely with electrolyte conductivity without double-counting T', () => {
    const baseCeramic: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      membraneMaterialId: 'ceramic-terracotta',
      membraneThicknessM: 0.004,
      temperatureK: 298.15,
      conductivityBasis: 'reference_25C',
      electrolyteConductivitySPerM: 0.8,
    };
    const sep08 = resolveMembraneSeparator(baseCeramic);
    const sep02 = resolveMembraneSeparator({
      ...baseCeramic,
      electrolyteConductivitySPerM: 0.2,
    });
    const sep16 = resolveMembraneSeparator({
      ...baseCeramic,
      electrolyteConductivitySPerM: 1.6,
    });

    // R_mem proportional to 1 / sigma
    expect(sep02.resistanceOhm / sep08.resistanceOhm).toBeCloseTo(4.0, 9);
    expect(sep16.resistanceOhm / sep08.resistanceOhm).toBeCloseTo(0.5, 9);

    // Under measured_at_operating_T, temperature does NOT double-scale ceramic R_mem
    const sepMeas25 = resolveMembraneSeparator({
      ...baseCeramic,
      conductivityBasis: 'measured_at_operating_T',
      temperatureK: 298.15,
    });
    const sepMeas35 = resolveMembraneSeparator({
      ...baseCeramic,
      conductivityBasis: 'measured_at_operating_T',
      temperatureK: 308.15,
    });
    expect(sepMeas35.resistanceOhm).toBeCloseTo(sepMeas25.resistanceOhm, 12);

    // Dense Nafion 117 stays strictly independent of bulk electrolyte conductivity
    const naf02 = resolveMembraneSeparator({
      ...baseCeramic,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: null,
      electrolyteConductivitySPerM: 0.2,
    });
    const naf16 = resolveMembraneSeparator({
      ...baseCeramic,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: null,
      electrolyteConductivitySPerM: 1.6,
    });
    expect(naf02.resistanceOhm).toBeCloseTo(naf16.resistanceOhm, 12);

    // Ohmic breakdown reflects ceramic conductivity scaling cleanly
    const ohm02 = computeOhmicBreakdown({ ...baseCeramic, electrolyteConductivitySPerM: 0.2 });
    expect(ohm02.membraneOhm).toBeCloseTo(sep02.resistanceOhm, 12);
  });

  it('#62 repro: resolves >50 kOhm polarization optimum (100 kOhm fixture) in L1 & L2 instead of truncating at 50 kOhm', () => {
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity,
        membraneMaterialId: 'ceramic-terracotta',
        deriveInternalResistance: false,
        internalResistanceOhm: 100000,
        externalResistanceOhm: 3000,
      };
      const st = createDevelopedReferenceState(cfg);
      const curve = computePolarizationCurve(st, cfg);
      const analysis = analyzePolarizationCurve(st, cfg, curve);
      const direct100k = evaluateCircuit(st, { ...cfg, externalResistanceOhm: 100000 });

      expect(analysis.peakStatus).toBe('resolved_interior');
      expect(analysis.optimalResistanceOhm).not.toBeNull();
      expect(analysis.optimalResistanceOhm!).toBeGreaterThan(80000);
      expect(analysis.optimalResistanceOhm!).toBeLessThan(140000);
      expect(analysis.peakPowerDensityMWpm2).toBeGreaterThanOrEqual(
        direct100k.powerDensityWpm2 * 1000 * 0.995
      );
    }
  });

  it('#62 repro: marks >1 MOhm boundary peak unresolved instead of falsely reporting endpoint as optimalResistanceOhm', () => {
    const ultraHighCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      fidelity: 'L1',
      deriveInternalResistance: false,
      internalResistanceOhm: 5_000_000, // 5 MΩ > 1 MΩ supported upper bound
      externalResistanceOhm: 100_000,
    };
    const st = createDevelopedReferenceState(ultraHighCfg);
    const curve = computePolarizationCurve(st, ultraHighCfg);
    const analysis = analyzePolarizationCurve(st, ultraHighCfg, curve);

    expect(analysis.peakStatus).toBe('unresolved_upper_bound');
    expect(analysis.optimalResistanceOhm).toBeNull();
    expect(analysis.peakSearchBoundsOhm[0]).toBeCloseTo(EXTERNAL_LOAD_MIN_OHM, 6);
    expect(analysis.peakSearchBoundsOhm[1]).toBeCloseTo(EXTERNAL_LOAD_MAX_OHM, 6);
  });

  it('Worker audit #3 repro: mergeLiveConfigPatch clears stale customCathodeProfile & customMembraneProfile when switching back to built-in IDs', () => {
    const customCat = createCustomCathodeProfile(
      createCustomCathodeDraftFromBuiltIn('pt-c', 'Lab Cathode')
    );
    const customMem = createCustomMembraneProfile(
      createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'Lab Ceramic')
    );
    const cfgWithCustom: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      cathodeMaterialId: customCat.profileId,
      customCathodeProfile: customCat,
      membraneMaterialId: customMem.profileId,
      customMembraneProfile: customMem,
    };
    expect(validateConfig(cfgWithCustom).valid).toBe(true);

    const switchedBack = mergeLiveConfigPatch(cfgWithCustom, {
      cathodeMaterialId: 'pt-c',
      membraneMaterialId: 'membraneless',
    });
    expect(switchedBack.customCathodeProfile).toBeNull();
    expect(switchedBack.customMembraneProfile).toBeNull();
    expect(validateConfig(switchedBack).valid).toBe(true);
  });
});

describe('Issue #60 — Canonical millimetre spacing & fixed-chamber-depth invariants', () => {
  it('preserves 1, 2, 2.5 (Ahn & Logan SEA), 3, 5, 6, 8, and 100 mm exactly without silent rounding or clamping', () => {
    const spacingsMm = [1, 2, 2.5, 3, 5, 6, 8, 100];
    let prevElectrolyteOhm = 0;

    for (const mm of spacingsMm) {
      const spacingM = mm / 1000;
      const depthM = Math.max(0.055, spacingM + 0.01);
      const geom = { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM };
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: 'carbon-cloth',
        anodeThicknessM: 0.00035,
        electrodeSpacingM: spacingM,
        gapConvention: 'hold_surface_gap_constant',
        geometry: geom,
        anodeVolumeM3: computeGeometryVolumeM3(geom),
      };

      expect(validateConfig(cfg).valid).toBe(true);
      const resolved = resolveReactorGeometry(cfg);
      const porous = computePorousElectrodeGeometry(cfg);
      expect(resolved.effectiveSurfaceGapM).toBeCloseTo(spacingM, 12);
      expect(porous.effectiveSurfaceGapM).toBeCloseTo(spacingM, 12);

      // Sub-3 mm close spacing discloses applicability warning without silently rejecting or clamping
      if (mm < 3) {
        expect(
          resolved.warnings.some((w) => w.code === 'sub_3mm_close_spacing_applicability')
        ).toBe(true);
      }

      const ohmic = computeOhmicBreakdown(cfg);
      expect(ohmic.electrolyteOhm).toBeGreaterThan(prevElectrolyteOhm);
      prevElectrolyteOhm = ohmic.electrolyteOhm;

      // Both L1 & L2 converge cleanly at every spacing including 2.5 mm Ahn & Logan SEA
      const outL2 = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(Math.abs(outL2.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
      const outL1 = evaluateCircuit(createDevelopedReferenceState(cfg), { ...cfg, fidelity: 'L1' });
      expect(Math.abs(outL1.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
    }
  });

  it('rejects fixed_chamber_depth gaps below 1 mm and marks electrodeSpacingM non-adjustable in sweep domain', () => {
    const tightGeom = { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.007 };
    const subMmDerivedCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0065, // 7.0 mm - 6.5 mm = 0.5 mm < 1 mm!
      gapConvention: 'fixed_chamber_depth',
      geometry: tightGeom,
      anodeVolumeM3: computeGeometryVolumeM3(tightGeom),
    };
    expect(validateConfig(subMmDerivedCfg).valid).toBe(false);
    expect(
      resolveReactorGeometry(subMmDerivedCfg).errors.some(
        (e) => e.code === 'fixed_depth_gap_below_min'
      )
    ).toBe(true);

    // Valid fixed_chamber_depth reports non-adjustable spacing sweep domain
    const validFixedCfg: SimulationConfig = {
      ...subMmDerivedCfg,
      anodeThicknessM: 0.004, // 7 - 4 = 3 mm
    };
    expect(validateConfig(validFixedCfg).valid).toBe(true);
    const dom = resolveSweepParameterDomain(validFixedCfg, 'electrodeSpacingM');
    expect(dom.adjustable).toBe(false);
    expect(dom.min).toBeCloseTo(0.003, 9);
    expect(dom.displayUnit).toBe('mm');

    // Sensitivity tornado at 2.5 mm perturbs downward to 1.75 mm (not clamped to old 5 mm floor!)
    const seaCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      electrodeSpacingM: 0.0025,
      gapConvention: 'hold_surface_gap_constant',
    };
    const tornado = computeSensitivityTornado(createDevelopedReferenceState(seaCfg), seaCfg);
    const spacingBar = tornado.find((b) => b.parameterId === 'electrodeSpacingM')!;
    expect(spacingBar.deltaLowMWpm2).toBeGreaterThan(0); // shorter gap -> lower R_ohm -> higher power!
  });
});

describe('Issue #63 — Physical fit, asymmetric chambers, non-planar exceptions & compression conservation', () => {
  it('accepts Molecules 2022 35x14x2 cm asymmetric chamber with 490 cm2 electrodes and discloses 1D applicability', () => {
    // Paitier et al., Molecules 2022, DOI 10.3390/molecules27072245: 35 x 14 x 2 cm frame (~1 L), 490 cm² anode
    const geom = { shape: 'rectangular' as const, widthM: 0.35, heightM: 0.14, depthM: 0.02 };
    const molCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.00035,
      geometry: geom,
      anodeVolumeM3: computeGeometryVolumeM3(geom), // 0.00098 m³ = 980 mL
      anodeAreaM2: 0.049, // 490 cm²
      cathodeAreaM2: 0.049, // 490 cm²
      electrodeSpacingM: 0.015,
      externalResistanceOhm: 20,
    };

    const check = validateConfig(molCfg);
    expect(check.valid).toBe(true);
    const resolved = resolveReactorGeometry(molCfg);
    expect(resolved.accessibleFaceAreaM2).toBeCloseTo(0.049, 10);
    expect(
      resolved.warnings.some((w) => w.code === 'large_or_asymmetric_electrode_1d_assumption')
    ).toBe(true);

    // Verify clean L1 & L2 electrical/mass closure on large 490 cm² cell
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfgF = { ...molCfg, fidelity };
      const snap = buildSnapshot(createDevelopedReferenceState(cfgF), cfgF, 'reference');
      expect(Math.abs(snap.outputs.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
      expect(snap.outputs.powerW).toBeGreaterThan(0);
    }
  });

  it('enforces cylindrical circular face fit (Logan 28 mL bottle) and permits non-planar brush/granular volume fit', () => {
    // 1. Cylindrical Logan 28 mL bottle: D = 3 cm, H = 4 cm -> A_face = pi * 1.5^2 = 7.0686 cm²
    const cylGeom = { shape: 'cylindrical' as const, widthM: 0.03, heightM: 0.04, depthM: 0.03 };
    expect(computeAccessibleChamberFaceAreaM2(cylGeom)).toBeCloseTo(Math.PI * 0.015 * 0.015, 10);
    const cylValid: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.00035,
      geometry: cylGeom,
      anodeVolumeM3: computeGeometryVolumeM3(cylGeom),
      anodeAreaM2: 0.0007, // 7 cm² <= 7.07 cm²
      cathodeAreaM2: 0.0007,
      electrodeSpacingM: 0.02,
    };
    expect(validateConfig(cylValid).valid).toBe(true);

    // Oversized 12 cm² flat cathode on 3 cm cylindrical face MUST be rejected
    const cylOversized = { ...cylValid, cathodeAreaM2: 0.0012 };
    expect(validateConfig(cylOversized).valid).toBe(false);
    expect(
      resolveReactorGeometry(cylOversized).errors.some((e) => e.code === 'cathode_exceeds_chamber_face')
    ).toBe(true);

    // 2. Non-planar graphite-brush anode with A_a = 80 cm² > 56.25 cm² face is ALLOWED when liquid volume is feasible
    const brushCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'graphite-brush',
      anodeThicknessM: 0.01,
      anodeAreaM2: 0.008, // 80 cm² > 56.25 cm² face (valid for 3D cylindrical fiber brush!)
      cathodeAreaM2: 0.0025, // flat cathode still <= 56.25 cm²
    };
    expect(validateConfig(brushCfg).valid).toBe(true);
    expect(resolveReactorGeometry(brushCfg).anodeIsPlanarFootprint).toBe(false);

    // 3. Solid material consuming >= 95% of chamber volume MUST be rejected (no silent 5% liquid floor!)
    const solidOverfillGeom = {
      shape: 'rectangular' as const,
      widthM: 0.04,
      heightM: 0.04,
      depthM: 0.01,
    };
    const solidOverfillCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'gac', // low porosity (~0.45) granular bed
      anodeThicknessM: 0.03,
      geometry: solidOverfillGeom,
      anodeVolumeM3: computeGeometryVolumeM3(solidOverfillGeom), // 16 mL
      anodeAreaM2: 0.0012, // solid displacement V_mat = 0.0012 * 0.03 * 0.55 = 19.8 mL > 16 mL!
      cathodeAreaM2: 0.0012,
      electrodeSpacingM: 0.005,
    };
    const overfillRes = resolveReactorGeometry(solidOverfillCfg);
    expect(overfillRes.liquidVolumeFeasible).toBe(false);
    expect(validateConfig(solidOverfillCfg).valid).toBe(false);
  });

  it('conserves solid volume & total fiber area under felt compression, keeps rigid/fixed materials & L0 invariant', () => {
    expect(normalizeOperationalAnodeThicknessState('dry_nominal')).toBe('uncompressed');
    expect(normalizeOperationalAnodeThicknessState('wet_uncompressed')).toBe('uncompressed');
    expect(normalizeOperationalAnodeThicknessState('compressed_in_cell')).toBe('compressed');

    // 1. Carbon felt compression conserves both solid volume V_mat and total fiber surface area a_s * L
    const feltBase: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
      anodeThicknessState: 'wet_uncompressed',
    };
    const feltComp: SimulationConfig = { ...feltBase, anodeThicknessState: 'compressed_in_cell' };

    const propsUncomp = resolveAnodePorousProperties(feltBase);
    const propsComp = resolveAnodePorousProperties(feltComp);
    const geomUncomp = resolveReactorGeometry(feltBase);
    const geomComp = resolveReactorGeometry(feltComp);

    const solidVolUncomp =
      geomUncomp.anodeAreaM2 * geomUncomp.effectiveAnodeThicknessM * (1 - propsUncomp.porosity);
    const solidVolComp =
      geomComp.anodeAreaM2 * geomComp.effectiveAnodeThicknessM * (1 - propsComp.porosity);
    expect(solidVolComp).toBeCloseTo(solidVolUncomp, 14);
    expect(geomComp.anodeMaterialVolumeM3).toBeCloseTo(geomUncomp.anodeMaterialVolumeM3, 14);

    // Total fiber surface area a_s * L conserved identically
    const totalAreaUncomp = propsUncomp.volumetricAreaM2PerM3 * geomUncomp.effectiveAnodeThicknessM;
    const totalAreaComp = propsComp.volumetricAreaM2PerM3 * geomComp.effectiveAnodeThicknessM;
    expect(totalAreaComp).toBeCloseTo(totalAreaUncomp, 10);

    // Snapshot exposes explicit anodeBulkVolumeM3 & effectiveAnodeThicknessM
    const snapComp = buildSnapshot(createDevelopedReferenceState(feltComp), feltComp, 'reference');
    expect(snapComp.effectiveAnodeThicknessM).toBeCloseTo(geomComp.effectiveAnodeThicknessM, 12);
    expect(snapComp.anodeBulkVolumeM3).toBeCloseTo(geomComp.anodeBulkVolumeM3, 12);
    expect(snapComp.anodeBulkVolumeM3!).toBeGreaterThan(snapComp.anodeMaterialVolumeM3);

    // 2. Fixed/rigid electrodes are strictly invariant even if compressed_in_cell is passed directly
    for (const rigidId of ['carbon-cloth', 'carbon-paper', 'graphite-plate', 'graphite-brush', 'gac']) {
      const mat = getAnodeMaterial(rigidId);
      expect(mat.id).toBe(rigidId);
      const uncompCfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: rigidId,
        anodeThicknessState: 'wet_uncompressed',
      };
      const compCfg: SimulationConfig = { ...uncompCfg, anodeThicknessState: 'compressed_in_cell' };
      const gU = resolveReactorGeometry(uncompCfg);
      const gC = resolveReactorGeometry(compCfg);
      expect(gC.anodeCompressible).toBe(false);
      expect(gC.effectiveAnodeThicknessM).toBeCloseTo(gU.effectiveAnodeThicknessM, 15);
      expect(gC.effectiveOpenPorosity).toBeCloseTo(gU.effectiveOpenPorosity, 15);
      const outU = evaluateCircuit(createDevelopedReferenceState(uncompCfg), uncompCfg);
      const outC = evaluateCircuit(createDevelopedReferenceState(compCfg), compCfg);
      expect(outC.powerW).toBeCloseTo(outU.powerW, 12);
    }

    // 3. L0 stays strictly independent of anodeThicknessM and anodeThicknessState
    const l0Base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.004,
      anodeThicknessState: 'wet_uncompressed',
      internalResistanceOhm: 120,
      externalResistanceOhm: 120,
    };
    const l0Comp: SimulationConfig = {
      ...l0Base,
      anodeThicknessM: 0.015,
      anodeThicknessState: 'compressed_in_cell',
    };
    const outL0Base = evaluateCircuit(createDevelopedReferenceState(l0Base), l0Base);
    const outL0Comp = evaluateCircuit(createDevelopedReferenceState(l0Comp), l0Comp);
    expect(outL0Comp.powerW).toBeCloseTo(outL0Base.powerW, 15);
    expect(outL0Comp.voltageV).toBeCloseTo(outL0Base.voltageV, 15);
  });

  it('enforces physical-fit rejection on worker entry (both updateLiveConfig and setLiveConfig)', async () => {
    vi.resetModules();
    const posted: WorkerMessage[] = [];
    const mockSelf: {
      onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
      postMessage: (msg: WorkerMessage) => void;
    } = {
      onmessage: null,
      postMessage: (msg) => posted.push(msg),
    };
    vi.stubGlobal('self', mockSelf);
    await import('../../src/worker/simulation.worker.ts');

    const dispatch = (cmd: WorkerCommand) => {
      mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
    };

    dispatch({ type: 'init', config: AIR_CATHODE_MFC_PRESET, requestId: 1 });
    posted.length = 0;

    // 1. updateLiveConfig with 4x4 cm face + 120 cm² flat cathode MUST be rejected on worker entry
    dispatch({
      type: 'updateLiveConfig',
      patch: {
        geometry: { shape: 'rectangular', widthM: 0.04, heightM: 0.04, depthM: 0.055 },
        anodeAreaM2: 0.012,
        cathodeAreaM2: 0.012,
      },
      requestId: 2,
    });
    expect(posted.some((m) => m.type === 'error' && m.requestId === 2)).toBe(true);
    expect(posted.some((m) => m.type === 'referenceResult')).toBe(false);

    // 2. setLiveConfig with fixed_chamber_depth overlap MUST be rejected on worker entry
    posted.length = 0;
    const overlapGeom = { shape: 'rectangular' as const, widthM: 0.075, heightM: 0.075, depthM: 0.008 };
    dispatch({
      type: 'setLiveConfig',
      config: {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        anodeMaterialId: 'carbon-felt',
        anodeThicknessM: 0.01,
        gapConvention: 'fixed_chamber_depth',
        geometry: overlapGeom,
        anodeVolumeM3: computeGeometryVolumeM3(overlapGeom),
      },
      requestId: 3,
    });
    expect(posted.some((m) => m.type === 'error' && m.requestId === 3)).toBe(true);
    expect(posted.some((m) => m.type === 'referenceResult')).toBe(false);
  });
});

describe('Issue #62 — Distinct resistance definitions, ceramic conductivity scaling & adaptive 1 Ω – 1 MΩ load matching', () => {
  it('verifies ohmic, apparent, differential (-dV/dI), porous-anode, and R_opt resistance definitions in L0, L1 & L2', () => {
    // 1. Linear L0: R_ohmic === R_app === R_diff === R_opt
    const l0Cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0',
      internalResistanceOhm: 180,
      externalResistanceOhm: 300,
    };
    const l0State = createDevelopedReferenceState(l0Cfg);
    const l0Out = evaluateCircuit(l0State, l0Cfg);
    const l0Analysis = analyzePolarizationCurve(l0State, l0Cfg);
    expect(l0Out.ohmicResistanceOhm).toBeCloseTo(180, 10);
    expect(l0Out.effectiveInternalResistanceOhm).toBeCloseTo(180, 10);
    expect(l0Out.apparentInternalResistanceOhm!).toBeCloseTo(180, 10);
    expect(l0Out.differentialPolarizationResistanceOhm!).toBeCloseTo(180, 10);
    expect(l0Out.porousAnodeOhmicEquivalentOhm).toBeNull();
    expect(l0Analysis.optimalResistanceOhm!).toBeCloseTo(180, 6);
    expect(l0Analysis.differentialPolarizationResistanceOhm!).toBeCloseTo(180, 10);

    // 2. Nonlinear L1 & L2: exact apparent R, differential R vs central finite difference, and R_opt !== R_ohmic
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity,
        externalResistanceOhm: 400,
      };
      const st = createDevelopedReferenceState(cfg);
      const out = evaluateCircuit(st, cfg);
      const analysis = analyzePolarizationCurve(st, cfg);

      expect(out.ohmicResistanceOhm).toBeCloseTo(out.effectiveInternalResistanceOhm, 12);
      expect(out.ohmicResistanceOhm).toBeCloseTo(out.ohmicBreakdown.totalOhmicOhm, 12);
      expect(analysis.ohmicResistanceOhm).toBeCloseTo(out.ohmicResistanceOhm, 12);

      // Apparent resistance === (E_rev - V) / I
      const expectedApp = (out.reversibleVoltageV - out.voltageV) / out.currentA;
      expect(out.apparentInternalResistanceOhm!).toBeCloseTo(expectedApp, 10);
      expect(analysis.apparentInternalResistanceOhm!).toBeCloseTo(expectedApp, 10);
      expect(out.apparentInternalResistanceOhm!).toBeGreaterThan(out.ohmicResistanceOhm);

      // Central finite-difference verification of differentialPolarizationResistanceOhm = -dV/dI
      const delta = 1e-3;
      const outLo = evaluateCircuit(st, { ...cfg, externalResistanceOhm: 400 * (1 - delta) });
      const outHi = evaluateCircuit(st, { ...cfg, externalResistanceOhm: 400 * (1 + delta) });
      const fdRDiff = -(outHi.voltageV - outLo.voltageV) / (outHi.currentA - outLo.currentA);
      expect(out.differentialPolarizationResistanceOhm).not.toBeNull();
      const relDiffErr =
        Math.abs(out.differentialPolarizationResistanceOhm! - fdRDiff) / Math.max(1e-6, fdRDiff);
      expect(relDiffErr).toBeLessThan(fidelity === 'L1' ? 1e-3 : 0.015);
      // analyzePolarizationCurve matches evaluateCircuit identically in BOTH L1 and L2!
      expect(analysis.differentialPolarizationResistanceOhm!).toBeCloseTo(
        out.differentialPolarizationResistanceOhm!,
        8
      );

      // Nonlinear R_opt MUST NOT be equated with ohmic R_Ω
      expect(analysis.peakStatus).toBe('resolved_interior');
      expect(analysis.optimalResistanceOhm).not.toBeNull();
      expect(
        Math.abs(analysis.optimalResistanceOhm! - out.ohmicResistanceOhm) /
          Math.max(1, out.ohmicResistanceOhm)
      ).toBeGreaterThan(0.1);

      // Porous-anode ohmic equivalent: null in L1, exact (matrix + ionic) / I in L2
      if (fidelity === 'L1') {
        expect(out.porousAnodeOhmicEquivalentOhm).toBeNull();
      } else {
        const expectedPorousOhm =
          (out.anodePorousMatrixOhmicLossV + out.anodePorousIonicLossV) / out.currentA;
        expect(out.porousAnodeOhmicEquivalentOhm!).toBeCloseTo(expectedPorousOhm, 10);
      }

      // Open-circuit & zero-current abiotic states return null for apparent & differential resistance
      const ocvOut = evaluateCircuit(st, { ...cfg, externalResistanceOhm: Number.POSITIVE_INFINITY });
      expect(ocvOut.apparentInternalResistanceOhm).toBeNull();
      expect(ocvOut.differentialPolarizationResistanceOhm).toBeNull();
      expect(ocvOut.porousAnodeOhmicEquivalentOhm).toBeNull();
    }
  });

  it('verifies ceramic separator R ∝ L / (σ(T) · A) with exact single Arrhenius T-scaling under reference_25C', () => {
    const base: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      membraneMaterialId: 'ceramic-terracotta',
      membraneThicknessM: 0.004,
      electrolyteConductivitySPerM: 0.8,
      temperatureK: 298.15,
      conductivityBasis: 'reference_25C',
    };
    const r4mm = resolveMembraneSeparator(base);
    const r8mm = resolveMembraneSeparator({ ...base, membraneThicknessM: 0.008 });
    expect(r4mm.conductionMechanism).toBe('porous_electrolyte');
    expect(r8mm.resistanceOhm / r4mm.resistanceOhm).toBeCloseTo(2.0, 9);

    // At 35 °C under reference_25C, R_ceramic scales strictly by 1 / Arrhenius(35 °C, E_a,σ) — ZERO double-counting!
    const r35C = resolveMembraneSeparator({ ...base, temperatureK: 308.15 });
    const expectedArr = Kinetics.arrheniusFactor(
      308.15,
      PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL,
      PHYSICAL_CONSTANTS.STANDARD_TEMP_K
    );
    expect(r4mm.resistanceOhm / r35C.resistanceOhm).toBeCloseTo(expectedArr, 10);

    // Dense IEM reports 'dense_iem' and membraneless reports 'none'
    expect(
      resolveMembraneSeparator({ ...base, membraneMaterialId: 'nafion-117', membraneThicknessM: null })
        .conductionMechanism
    ).toBe('dense_iem');
    expect(
      resolveMembraneSeparator({
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        membraneMaterialId: 'membraneless',
      }).conductionMechanism
    ).toBe('none');
  });

  it('handles lower-bound (<1 Ω) unresolved peaks, filters no_feasible_solution points, and maintains high-load closure to 1 MΩ', () => {
    // 1. Lower-bound unresolved peak (< 1 Ω) on large high-current aerotolerant low-resistance cell -> optimalResistanceOhm: null
    const lowRGeom = { shape: 'rectangular' as const, widthM: 0.35, heightM: 0.14, depthM: 0.02 };
    const lowRCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      microbeId: 'shewanella_oneidensis_mr1',
      substrateType: 'lactate',
      geometry: lowRGeom,
      anodeVolumeM3: computeGeometryVolumeM3(lowRGeom),
      anodeAreaM2: 0.049,
      cathodeAreaM2: 0.049,
      gdlId: 'ptfe-0dl',
      airSideOxygenMoleFraction: 1.0,
      maxUptakeRatePerS: 5e-3,
      deriveInternalResistance: false,
      internalResistanceOhm: 0.05,
      externalResistanceOhm: 1,
      researchOverrides: [
        {
          parameterPath: 'cathode.exchangeCurrentDensityApm2',
          overrideValue: 0.8,
          unit: 'A/m²',
          validRange: [1e-6, 1.0],
          status: 'illustrative',
          source: 'high-current-low-load-test',
        },
        {
          parameterPath: 'anode.exchangeCurrentDensityApm2',
          overrideValue: 0.5,
          unit: 'A/m²',
          validRange: [1e-6, 5.0],
          status: 'illustrative',
          source: 'high-current-low-load-test',
        },
      ],
    };
    const lowSt = createDevelopedReferenceState(lowRCfg);
    const lowCurve = computePolarizationCurve(lowSt, lowRCfg);
    const lowAnalysis = analyzePolarizationCurve(lowSt, lowRCfg, lowCurve);
    expect(lowAnalysis.peakStatus).toBe('unresolved_lower_bound');
    expect(lowAnalysis.optimalResistanceOhm).toBeNull();

    // 2. Corrupted/failed no_feasible_solution point can NEVER drive peakPowerPoint or optimalResistanceOhm
    const normalSt = createDevelopedReferenceState(AIR_CATHODE_MFC_PRESET);
    const normalCurve = computePolarizationCurve(normalSt, AIR_CATHODE_MFC_PRESET);
    const bogusFailedPt: PolarizationPoint = {
      ...normalCurve[10],
      externalResistanceOhm: 1234,
      powerDensityWpm2: 9999,
      powerW: 9999,
      solverStatus: 'no_feasible_solution',
    };
    const cleanAnalysis = analyzePolarizationCurve(normalSt, AIR_CATHODE_MFC_PRESET, [
      ...normalCurve,
      bogusFailedPt,
    ]);
    expect(cleanAnalysis.peakPowerPoint.solverStatus).not.toBe('no_feasible_solution');
    expect(cleanAnalysis.optimalResistanceOhm).not.toBe(1234);

    // 3. Automatic physical high-impedance fixture (2 cm² H-Cell, 8.5 mm ceramic with MacMullin ASR, low σ = 0.05 S/m, bare carbon)
    const highImpCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      fidelity: 'L1',
      anodeMaterialId: 'graphite-plate',
      anodeThicknessM: 0.003,
      membraneMaterialId: 'ceramic-terracotta',
      membraneThicknessM: 0.0085,
      cathodeMaterialId: 'plain-carbon',
      catalystLoadingMgPerCm2: null,
      anodeAreaM2: 0.0002,
      cathodeAreaM2: 0.0002,
      electrolyteConductivitySPerM: 0.05,
      temperatureK: 288.15,
      electrodeSpacingM: 0.1,
      externalResistanceOhm: 1000,
      researchOverrides: [
        {
          parameterPath: 'membrane.areaSpecificResistanceOhmM2',
          overrideValue: 0.056818,
          unit: 'Ω·m²',
          validRange: [1e-4, 0.5],
          status: 'illustrative',
          source: 'MacMullin ceramic ASR L_ref*tau/(eps*sigma_ref)',
        },
      ],
    };
    expect(validateConfig(highImpCfg).valid).toBe(true);
    const highSt = createDevelopedReferenceState(highImpCfg);
    const highAnalysis = analyzePolarizationCurve(highSt, highImpCfg);
    expect(highAnalysis.peakStatus).toBe('resolved_interior');
    expect(highAnalysis.optimalResistanceOhm!).toBeGreaterThan(50000);
    expect(highAnalysis.optimalResistanceOhm!).toBeLessThan(1_000_000);

    // 4. High-load numerical closure (100 kΩ, 500 kΩ, 1 MΩ, OCV) + near-OCV continuity + cold vs warm L2 parity
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfg = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity };
      const st = createDevelopedReferenceState(cfg);
      const ws = fidelity === 'L2' ? createL2Workspace(DEFAULT_L2_MESH_NODES) : undefined;
      const loads = [100_000, 500_000, 1_000_000, Number.POSITIVE_INFINITY];
      let prevV = 0;
      for (const rLoad of loads) {
        const cold = evaluateCircuit(st, { ...cfg, externalResistanceOhm: rLoad });
        const warm = evaluateCircuit(
          st,
          { ...cfg, externalResistanceOhm: rLoad },
          undefined,
          { l2Workspace: ws }
        );
        expect(Math.abs(cold.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
        expect(cold.voltageV).toBeLessThanOrEqual(cold.reversibleVoltageV + 1e-9);
        expect(cold.voltageV).toBeGreaterThanOrEqual(prevV - 1e-7);
        expect(Math.abs(warm.voltageV - cold.voltageV)).toBeLessThan(1e-6);
        prevV = cold.voltageV;
      }
    }

    // 5. Uncertainty analysis extends above 10 kΩ when cell R_opt > 10 kΩ
    const uncHigh = runSourcedUncertaintyAnalysis({
      baseConfig: highImpCfg,
      sampleCount: 32,
      seed: 42,
      includePolarizationRibbon: true,
    });
    expect(uncHigh.ok).toBe(true);
    expect(uncHigh.kpis.peakPowerMWPerM2).not.toBeNull();
    expect(uncHigh.kpis.peakPowerMWPerM2!.p50).toBeGreaterThan(
      uncHigh.kpis.powerDensityMWPerM2.p50
    );
  });
});
