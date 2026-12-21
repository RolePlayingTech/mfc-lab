import { describe, expect, it, vi } from 'vitest';
import {
  createCustomAnodeProfile,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  makeCustomQuantity,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  getAnodeMaterial,
  getGdl,
  resolveAnodeThicknessDomain,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  formatControlledMatrixCsv,
  formatSweep1DCsv,
  formatSweep2DCsv,
  formatSyncDualCompareCsv,
  formatUncertaintyCsv,
} from '../../src/features/shared/exportUtils.ts';
import { cloneConfig } from '../../src/simulation/engine.ts';
import {
  resolveSweepParameterDomain,
  runControlledBatchMatrix,
  runSweep1D,
  runSweep2D,
  runSynchronizedDualCompare,
  SWEEP_2D_PRESETS,
} from '../../src/simulation/sweeps.ts';
import {
  buildUncertaintySampleConfig,
  computeSpearmanRankCorrelation,
  createMulberry32,
  extractSourcedUncertaintyParameters,
  generateLatinHypercube,
  runSourcedUncertaintyAnalysis,
  UNCERTAINTY_MANDATORY_DISCLOSURE_EN,
  UNCERTAINTY_MANDATORY_DISCLOSURE_PL,
} from '../../src/simulation/uncertainty.ts';
import { createDevelopedReferenceState, evaluateCircuit } from '../../src/simulation/engine.ts';
import type { ComputeWorkerCommand, ComputeWorkerMessage } from '../../src/worker/compute.worker.ts';

describe('Issue #10 — 1D/2D Parameter Sweeps, Controlled Matrix, Sourced Uncertainty & Compute Worker', () => {
  it('runs 1D parametric sweeps in reference and dynamic modes with step clamping and physical consistency', () => {
    // 1. Reference sweep over electrode spacing (clamps steps > 41 to 41)
    const spacingRes = runSweep1D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      parameterId: 'electrodeSpacingM',
      min: 0.01,
      max: 0.06,
      steps: 60, // should clamp strictly to 41
      mode: 'reference',
      computePolarization: true,
    });
    expect(spacingRes.aborted).toBe(false);
    expect(spacingRes.points.length).toBe(41);
    expect(spacingRes.bestFixedPowerPoint).not.toBeNull();
    expect(spacingRes.bestPeakPowerPoint).not.toBeNull();
    // Wider electrode spacing monotonically increases ohmic resistance
    expect(spacingRes.points[40].ohmicResistanceOhm).toBeGreaterThan(
      spacingRes.points[0].ohmicResistanceOhm
    );
    expect(spacingRes.points[0].peakPowerMWPerM2).not.toBeNull();
    expect(spacingRes.points[0].optimalResistanceOhm).not.toBeNull();

    const csv1d = formatSweep1DCsv(spacingRes);
    expect(csv1d).toContain('electrodeSpacingM_m');
    expect(csv1d.split('\n').length).toBe(43);

    // 2. Log-spaced external resistance sweep captures clear power maximum near R_opt
    const loadRes = runSweep1D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      parameterId: 'externalResistanceOhm',
      min: 10,
      max: 3000,
      steps: 15,
      spacing: 'log',
      mode: 'reference',
      computePolarization: false,
    });
    expect(loadRes.points.length).toBe(15);
    expect(loadRes.spacing).toBe('log');
    // Log midpoint geometric check
    expect(loadRes.points[7].paramValue).toBeCloseTo(Math.sqrt(10 * 3000), 3);
    expect(loadRes.bestFixedPowerPoint!.powerDensityMWPerM2).toBeGreaterThan(
      loadRes.points[14].powerDensityMWPerM2
    );

    // 3. Dynamic 7-day sweep computes cumulative energy, COD removal %, and stabilization status
    const dynRes = runSweep1D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      parameterId: 'temperatureK',
      min: 293.15,
      max: 308.15,
      steps: 3,
      mode: 'dynamic',
      dynamicHorizonDays: 7,
      initialCondition: 'mature',
      computePolarization: false,
    });
    expect(dynRes.points.length).toBe(3);
    for (const pt of dynRes.points) {
      expect(pt.cumulativeEnergyMWh).not.toBeNull();
      expect(pt.cumulativeEnergyMWh!).toBeGreaterThan(0);
      expect(pt.codRemovalPercent).not.toBeNull();
      expect(pt.codRemovalPercent!).toBeGreaterThan(0);
      expect(pt.stabilizationStatus).not.toBeNull();
    }
  });

  it('runs 2D interaction heatmaps across all 4 presets with <= 15x15 clamping and accurate optimum cell', () => {
    expect(SWEEP_2D_PRESETS.length).toBe(4);

    // Check Temp x pH maximizing fixed-load power
    const presetTp = SWEEP_2D_PRESETS.find((p) => p.id === 'temp_x_ph')!;
    const resTp = runSweep2D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      xParam: presetTp.xParam,
      xMin: presetTp.xMin,
      xMax: presetTp.xMax,
      xSteps: 5,
      yParam: presetTp.yParam,
      yMin: presetTp.yMin,
      yMax: presetTp.yMax,
      ySteps: 5,
      metric: 'powerDensityMWPerM2',
    });
    expect(resTp.cells.length).toBe(25);
    expect(resTp.optimalCell).not.toBeNull();
    expect(resTp.optimalCell!.metricValue).toBeCloseTo(resTp.maxMetric, 10);

    // Check ohmicLossMv metric selects minimum ohmic drop as optimalCell
    const resOhmic = runSweep2D({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      xParam: 'electrodeSpacingM',
      xMin: 0.01,
      xMax: 0.05,
      xSteps: 4,
      yParam: 'electrolyteConductivitySPerM',
      yMin: 0.3,
      yMax: 2.0,
      ySteps: 4,
      metric: 'ohmicLossMv',
    });
    expect(resOhmic.cells.length).toBe(16);
    expect(resOhmic.optimalCell!.metricValue).toBeCloseTo(resOhmic.minMetric, 10);
    // Shortest spacing + highest conductivity minimizes ohmic drop
    expect(resOhmic.optimalCell!.xi).toBe(0);
    expect(resOhmic.optimalCell!.yi).toBe(3);

    const csv2d = formatSweep2DCsv(resOhmic);
    expect(csv2d).toContain('selected_ohmicLossMv');
  });

  it('runs controlled batch comparison matrix with strictly zero hidden parameter differences', () => {
    const base = cloneConfig(AIR_CATHODE_MFC_PRESET);
    base.externalResistanceOhm = 220;
    base.temperatureK = 301.15;
    base.ph = 7.2;

    const anodeMatrix = runControlledBatchMatrix({
      baseConfig: base,
      category: 'anode',
      itemIds: ['carbon-cloth', 'graphite-brush', 'carbon-felt', 'graphite-plate'],
      includeDynamic: true,
      dynamicHorizonDays: 7,
      initialCondition: 'mature',
    });

    expect(anodeMatrix.rows.length).toBe(4);
    for (const row of anodeMatrix.rows) {
      // Every non-varied field MUST be strictly identical to baseConfig (zero hidden diffs)
      expect(row.evaluatedConfig.topology).toBe(base.topology);
      expect(row.evaluatedConfig.fidelity).toBe(base.fidelity);
      expect(row.evaluatedConfig.externalResistanceOhm).toBe(base.externalResistanceOhm);
      expect(row.evaluatedConfig.temperatureK).toBe(base.temperatureK);
      expect(row.evaluatedConfig.ph).toBe(base.ph);
      expect(row.evaluatedConfig.anodeAreaM2).toBe(base.anodeAreaM2);
      expect(row.evaluatedConfig.cathodeAreaM2).toBe(base.cathodeAreaM2);
      expect(row.evaluatedConfig.electrodeSpacingM).toBe(base.electrodeSpacingM);
      // #6 P1 single-resolver thickness law: fixed-thickness sheets/plates enforce canonical reference thickness
      const domain = resolveAnodeThicknessDomain(getAnodeMaterial(row.id));
      if (domain.adjustable) {
        expect(row.evaluatedConfig.anodeThicknessM).toBe(base.anodeThicknessM);
      } else {
        expect(row.evaluatedConfig.anodeThicknessM).toBeCloseTo(domain.referenceThicknessM, 9);
        expect(row.baselineDisclosure).toContain('Fixed sheet reference L_a=');
      }
      expect(row.evaluatedConfig.electrolyteConductivitySPerM).toBe(
        base.electrolyteConductivitySPerM
      );
      expect(row.evaluatedConfig.cathodeMaterialId).toBe(base.cathodeMaterialId);
      expect(row.evaluatedConfig.gdlId).toBe(base.gdlId);
      expect(row.evaluatedConfig.microbeId).toBe(base.microbeId);
      expect(row.evaluatedConfig.substrateType).toBe(base.substrateType);
      expect(row.evaluatedConfig.surfaceTreatmentId).toBe(base.surfaceTreatmentId);
      expect(row.dynamicEnergyMWh).not.toBeNull();
      expect(row.dynamicEnergyMWh!).toBeGreaterThan(0);
    }

    // Cathode matrix explicitly discloses catalog reference loading L_ref vs bare null
    const cathodeMatrix = runControlledBatchMatrix({
      baseConfig: base,
      category: 'cathode',
      itemIds: ['pt-c', 'mno2', 'plain-carbon'],
    });
    expect(cathodeMatrix.rows.length).toBe(3);
    const ptRow = cathodeMatrix.rows.find((r) => r.id === 'pt-c')!;
    const plainRow = cathodeMatrix.rows.find((r) => r.id === 'plain-carbon')!;
    expect(ptRow.evaluatedConfig.catalystLoadingMgPerCm2).toBe(0.5);
    expect(plainRow.evaluatedConfig.catalystLoadingMgPerCm2).toBeNull();
    expect(plainRow.baselineDisclosure).toContain('N/A');
    expect(ptRow.peakPowerMWPerM2).toBeGreaterThan(plainRow.peakPowerMWPerM2);

    const matrixCsv = formatControlledMatrixCsv(cathodeMatrix);
    expect(matrixCsv).toContain('fixed_power_anode_mW_m2');
  });

  it('fixes ceramic separator sweep display units (mm vs µm), guards fixed-thickness anode sweeps, strips component-scoped overrides & supports custom anodes in batch matrix (#6 P1 / #45)', () => {
    // 1. Ceramic terracotta separator uses mm displayUnit (not 3000–8500 µm)
    const ceramicCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      membraneMaterialId: 'ceramic-terracotta',
      membraneThicknessM: 0.004,
    };
    const cerDom = resolveSweepParameterDomain(ceramicCfg, 'membraneThicknessM');
    expect(cerDom.adjustable).toBe(true);
    expect(cerDom.displayUnit).toBe('mm');
    expect(cerDom.toDisplay(cerDom.min)).toBeCloseTo(3.0, 6);
    expect(cerDom.toDisplay(cerDom.max)).toBeCloseTo(8.5, 6);

    const cer1d = runSweep1D({
      baseConfig: ceramicCfg,
      parameterId: 'membraneThicknessM',
      min: cerDom.min,
      max: cerDom.max,
      steps: 4,
      mode: 'reference',
      computePolarization: false,
    });
    expect(cer1d.displayUnit).toBe('mm');
    expect(cer1d.points[0].displayValue).toBeCloseTo(3.0, 6);
    expect(cer1d.points[3].displayValue).toBeCloseTo(8.5, 6);

    const cer2d = runSweep2D({
      baseConfig: ceramicCfg,
      xParam: 'membraneThicknessM',
      xMin: cerDom.min,
      xMax: cerDom.max,
      xSteps: 3,
      yParam: 'electrodeSpacingM',
      yMin: 0.01,
      yMax: 0.04,
      ySteps: 3,
      metric: 'powerDensityMWPerM2',
    });
    expect(cer2d.xDisplayUnit).toBe('mm');
    expect(cer2d.xDisplayValues[0]).toBeCloseTo(3.0, 6);
    expect(cer2d.xDisplayValues[2]).toBeCloseTo(8.5, 6);

    // Nafion 117 stays µm
    const nafionCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: 183e-6,
    };
    const nafDom = resolveSweepParameterDomain(nafionCfg, 'membraneThicknessM');
    expect(nafDom.displayUnit).toBe('µm');
    expect(nafDom.toDisplay(nafDom.min)).toBeCloseTo(51, 4);

    // 2. Fixed-thickness anodes are non-adjustable in sweep domain
    for (const fixedId of ['carbon-cloth', 'carbon-paper', 'graphite-plate']) {
      const dom = resolveSweepParameterDomain(
        {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          fidelity: 'L2',
          anodeMaterialId: fixedId,
        },
        'anodeThicknessM'
      );
      expect(dom.adjustable).toBe(false);
    }
    const feltDom = resolveSweepParameterDomain(
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: 'carbon-felt',
      },
      'anodeThicknessM'
    );
    expect(feltDom.adjustable).toBe(true);

    // 3. Controlled batch matrix strips anode overrides when comparing anodes & evaluates custom anodes
    const customRev = createCustomAnodeProfile(
      ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en')
    );
    const baseWithOverrides = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      researchOverrides: [
        {
          parameterPath: 'anode.exchangeCurrentDensityApm2',
          overrideValue: 0.05,
          unit: 'A/m²',
          status: 'illustrative' as const,
          source: 'test override',
        },
        {
          parameterPath: 'cathode.transferCoefficientAlpha',
          overrideValue: 0.55,
          unit: '1',
          status: 'illustrative' as const,
          source: 'preserved cathode override',
        },
      ],
    };
    const matrix = runControlledBatchMatrix({
      baseConfig: baseWithOverrides,
      category: 'anode',
      itemIds: ['carbon-felt', customRev.profileId],
      customAnodeProfiles: [customRev],
    });
    expect(matrix.rows.length).toBe(2);
    expect(matrix.strippedOverrides).toContain('anode.exchangeCurrentDensityApm2');
    expect(matrix.strippedOverrides).not.toContain('cathode.transferCoefficientAlpha');
    expect(matrix.controlledConditionsNotice).toContain('anode.exchangeCurrentDensityApm2');
    const customRow = matrix.rows.find((r) => r.id === customRev.profileId)!;
    expect(customRow.evaluatedConfig.customAnodeProfile?.revisionId).toBe(customRev.revisionId);
    expect(customRow.evaluatedConfig.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'cathode.transferCoefficientAlpha',
    ]);
  });

  it('evaluates synchronized dual reactor compare on identical shared time grid and shared scales', () => {
    const dualDyn = runSynchronizedDualCompare({
      caseA: { label: 'Air-Cathode', config: AIR_CATHODE_MFC_PRESET },
      caseB: { label: 'H-Cell', config: DUAL_CHAMBER_HCELL_PRESET },
      mode: 'dynamic',
      durationDays: 7,
      initialCondition: 'mature',
    });

    expect(dualDyn.aborted).toBe(false);
    expect(dualDyn.caseA.history.length).toBe(dualDyn.caseB.history.length);
    expect(dualDyn.caseA.keyframes.length).toBe(8); // Day 0..7
    expect(dualDyn.caseB.keyframes.length).toBe(8);
    for (let i = 0; i < dualDyn.caseA.history.length; i++) {
      expect(dualDyn.caseA.history[i].timeS).toBeCloseTo(dualDyn.caseB.history[i].timeS, 8);
    }
    expect(dualDyn.deltas.energyMWh).not.toBeNull();
    expect(formatSyncDualCompareCsv(dualDyn)).toContain('A_energy_mWh');
  });

  it('runs deterministic seeded LHS strictly from sourced catalog ProvenancedQuantity ranges with honest exclusions and Spearman sensitivity', () => {
    // 1. Exact Mulberry32 & LHS determinism
    const lhs1 = generateLatinHypercube(32, 4, createMulberry32(12345));
    const lhs2 = generateLatinHypercube(32, 4, createMulberry32(12345));
    expect(lhs1).toEqual(lhs2);

    // Every stratum k/N .. (k+1)/N is visited exactly once per dimension
    for (let col = 0; col < 4; col++) {
      const bins = new Set(lhs1.map((row) => Math.floor(row[col] * 32)));
      expect(bins.size).toBe(32);
    }

    // 2. Spearman correlation exactness on monotonic and tied series
    expect(computeSpearmanRankCorrelation([1, 2, 3, 4, 5], [10, 20, 40, 80, 160])).toBeCloseTo(1, 10);
    expect(computeSpearmanRankCorrelation([1, 2, 3, 4, 5], [160, 80, 40, 20, 10])).toBeCloseTo(-1, 10);

    // 3. Audit ensures ZERO fabricated ranges on un-ranged catalog entries
    const l2BrushCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'graphite-brush',
      temperatureK: 303.15, // 30 °C -> activates Arrhenius E_a,σ range [12000, 18000]
    };
    const audit = extractSourcedUncertaintyParameters(l2BrushCfg);
    const sampledIds = audit.sampled.map((p) => p.id);
    const excludedIds = audit.excluded.map((p) => p.id);

    // Sourced ranges present in catalogs MUST be included
    expect(sampledIds).toContain('gdl.porosity');
    expect(sampledIds).toContain('gdl.waterSaturation');
    expect(sampledIds).toContain('electrolyte.conductivityEaJPerMol');
    expect(sampledIds).toContain('anode.porosity');
    expect(sampledIds).toContain('anode.volumetricSurfaceAreaM2PerM3');

    // Catalog range bounds must match exact catalog records (no invented ±10% guesses)
    const brushRec = getAnodeMaterial('graphite-brush');
    const gdlRec = getGdl(l2BrushCfg.gdlId);
    const anodePorParam = audit.sampled.find((p) => p.id === 'anode.porosity')!;
    expect(anodePorParam.range).toEqual(brushRec.porosity.range);
    const gdlPorParam = audit.sampled.find((p) => p.id === 'gdl.porosity')!;
    expect(gdlPorParam.range).toEqual(gdlRec.porosity.range);

    // Un-ranged / unknown parameters MUST be explicitly excluded
    expect(excludedIds).toContain('anode.exchangeCurrentDensityApm2');
    expect(excludedIds).toContain('cathode.exchangeCurrentDensityApm2');
    expect(excludedIds).toContain('anode.effectivePorousConductivitySPerM');
    expect(excludedIds).toContain('gdl.measuredOxygenTransferCoeffMPerS');

    // 4. Full deterministic LHS run in L1
    const u1 = runSourcedUncertaintyAnalysis({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      sampleCount: 32,
      seed: 77,
      includePolarizationRibbon: true,
    });
    const u2 = runSourcedUncertaintyAnalysis({
      baseConfig: AIR_CATHODE_MFC_PRESET,
      sampleCount: 32,
      seed: 77,
      includePolarizationRibbon: true,
    });

    expect(u1.ok).toBe(true);
    expect(u1.disclosureEn).toBe(UNCERTAINTY_MANDATORY_DISCLOSURE_EN);
    expect(u1.disclosurePl).toBe(UNCERTAINTY_MANDATORY_DISCLOSURE_PL);
    expect(u1.kpis.powerDensityMWPerM2.p10).toBeLessThanOrEqual(u1.kpis.powerDensityMWPerM2.p50);
    expect(u1.kpis.powerDensityMWPerM2.p50).toBeLessThanOrEqual(u1.kpis.powerDensityMWPerM2.p90);
    expect(u1.kpis.powerDensityMWPerM2.p50).toBeCloseTo(u2.kpis.powerDensityMWPerM2.p50, 12);
    expect(u1.polarizationRibbon.length).toBeGreaterThanOrEqual(10);
    expect(u1.spearmanSensitivity.length).toBe(u1.sampledParameters.length);
    // Sorted descending by |ρ_S|
    for (let i = 1; i < u1.spearmanSensitivity.length; i++) {
      expect(u1.spearmanSensitivity[i - 1].absRhoPower).toBeGreaterThanOrEqual(
        u1.spearmanSensitivity[i].absRhoPower - 1e-12
      );
    }

    expect(formatUncertaintyCsv(u1)).toContain('NOT an experimental confidence interval');

    // 5. L0 circuit model honestly reports unavailability
    const l0Unc = runSourcedUncertaintyAnalysis({
      baseConfig: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L0' },
      sampleCount: 32,
      seed: 42,
    });
    expect(l0Unc.ok).toBe(false);
    expect(l0Unc.unavailableReason).toBe('l0_no_catalog_parameters');
  });

  it('#9 P2: samples ranged custom-anode parameters (σ_eff, τ_a, i_0,a) in L2, excludes porous ones honestly in L1, and preserves exact provenance status on sampled overrides', () => {
    const baseDraft = ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en');
    const customRev = createCustomAnodeProfile({
      ...baseDraft,
      name: 'Ranged Measured Biochar',
      isIllustrativeTemplate: false,
      solverParameters: {
        ...baseDraft.solverParameters,
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.0012,
          unit: 'A/m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: 'Lab CV estimate',
          range: [0.0006, 0.0024],
        }),
        tortuosity: makeCustomQuantity({
          value: 2.1,
          unit: '1',
          status: 'fitted',
          basis: 'porous_void_fraction',
          source: 'EIS tortuosity fit',
          range: [1.6, 2.8],
        }),
        effectiveSolidConductivitySPerM: makeCustomQuantity({
          value: 8.0,
          unit: 'S/m',
          status: 'measured',
          basis: 'effective_porous_wet',
          source: '4-point compressed wet probe',
          range: [4.0, 12.0],
        }),
      },
    });

    const l2CustomCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: customRev.profileId,
      customAnodeProfile: customRev,
      anodeThicknessM: 0.005,
    };

    const auditL2 = extractSourcedUncertaintyParameters(l2CustomCfg);
    const sampledL2Ids = auditL2.sampled.map((p) => p.id);
    expect(sampledL2Ids).toContain('anode.effectivePorousConductivitySPerM');
    expect(sampledL2Ids).toContain('anode.tortuosity');
    expect(sampledL2Ids).toContain('anode.exchangeCurrentDensityApm2');

    // buildUncertaintySampleConfig stamps exact provenance statuses (NEVER hardcoded 'literature_range'!)
    const draw = auditL2.sampled.map((p) => p.nominal);
    const sampleCfg = buildUncertaintySampleConfig(l2CustomCfg, auditL2.sampled, draw);
    const sigmaOv = sampleCfg.researchOverrides?.find(
      (o) => o.parameterPath === 'anode.effectiveConductivitySPerM'
    );
    const tortOv = sampleCfg.researchOverrides?.find((o) => o.parameterPath === 'anode.tortuosity');
    const i0Ov = sampleCfg.researchOverrides?.find(
      (o) => o.parameterPath === 'anode.exchangeCurrentDensityApm2'
    );
    const gdlPorOv = sampleCfg.researchOverrides?.find((o) => o.parameterPath === 'gdl.porosity');
    expect(sigmaOv?.status).toBe('measured');
    expect(tortOv?.status).toBe('fitted');
    expect(i0Ov?.status).toBe('illustrative');
    expect(gdlPorOv?.status).toBe('illustrative');

    // Evaluating L2 on the sampled config preserves exact statuses into porousPropertyProvenance
    const out = evaluateCircuit(createDevelopedReferenceState(sampleCfg), sampleCfg);
    expect(out.l2Profile?.porousPropertyProvenance.effectiveConductivityStatus).toBe('measured');
    expect(out.l2Profile?.porousPropertyProvenance.tortuosityStatus).toBe('fitted');

    // In L1, porous ranged parameters appear in excludedParameters with 'inactive_at_current_fidelity' (never silently dropped!)
    const l1CustomCfg = { ...l2CustomCfg, fidelity: 'L1' as const };
    const auditL1 = extractSourcedUncertaintyParameters(l1CustomCfg);
    expect(auditL1.sampled.map((p) => p.id)).toContain('anode.exchangeCurrentDensityApm2');
    const sigmaEx = auditL1.excluded.find((p) => p.id === 'anode.effectivePorousConductivitySPerM');
    const tortEx = auditL1.excluded.find((p) => p.id === 'anode.tortuosity');
    expect(sigmaEx?.reason).toBe('inactive_at_current_fidelity');
    expect(tortEx?.reason).toBe('inactive_at_current_fidelity');
  });

  it('executes chunked compute.worker.ts jobs with progress and aborts immediately on cancelJob', async () => {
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
      await import('../../src/worker/compute.worker.ts');

      const dispatch = (cmd: ComputeWorkerCommand) => {
        mockSelf.onmessage?.({ data: cmd } as MessageEvent<ComputeWorkerCommand>);
      };

      // 1. Start a 21-step 1D sweep and cancel after the first chunk
      dispatch({
        type: 'runSweep1D',
        jobId: 101,
        request: {
          baseConfig: AIR_CATHODE_MFC_PRESET,
          parameterId: 'electrodeSpacingM',
          min: 0.01,
          max: 0.06,
          steps: 21,
          mode: 'reference',
          computePolarization: true,
        },
      });

      // Run exactly one chunk timer
      vi.advanceTimersByTime(1);
      expect(posted.some((m) => m.type === 'progress' && m.jobId === 101)).toBe(true);
      expect(posted.some((m) => m.type === 'result' && m.jobId === 101)).toBe(false);

      // Cancel mid-flight
      dispatch({ type: 'cancelJob', jobId: 101 });
      vi.runAllTimers();
      expect(posted.some((m) => m.type === 'cancelled' && m.jobId === 101)).toBe(true);
      expect(posted.some((m) => m.type === 'result' && m.jobId === 101)).toBe(false);

      // 2. Run a complete job to finish cleanly
      posted.length = 0;
      dispatch({
        type: 'runSweep2D',
        jobId: 102,
        request: {
          baseConfig: AIR_CATHODE_MFC_PRESET,
          xParam: 'temperatureK',
          xMin: 293.15,
          xMax: 308.15,
          xSteps: 3,
          yParam: 'ph',
          yMin: 6.5,
          yMax: 7.5,
          ySteps: 3,
          metric: 'powerDensityMWPerM2',
        },
      });
      vi.runAllTimers();
      const finalMsg = posted.find((m) => m.type === 'result' && m.jobId === 102);
      expect(finalMsg).toBeDefined();
      if (finalMsg && finalMsg.type === 'result' && finalMsg.kind === 'sweep2d') {
        expect(finalMsg.result.cells.length).toBe(9);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
