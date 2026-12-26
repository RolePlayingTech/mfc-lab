import { describe, expect, it } from 'vitest';
import {
  createPublishedBenchmarkConditionConfig,
  generateSyntheticPolarizationFixture,
  getPublishedBenchmarkById,
  PUBLISHED_LITERATURE_BENCHMARKS,
} from '../../src/data/benchmarks/publishedBenchmarks.ts';
import {
  ANODE_MATERIALS,
  GDL_CATALOG,
  getAnodeMaterial,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { computeMatchedMaterialComparison } from '../../src/simulation/analytics.ts';
import {
  buildGroupEvaluationConfig,
  runBoundedCalibration,
} from '../../src/simulation/calibration.ts';
import {
  anodeEquilibriumPotentialSheV,
  PHYSICAL_CONSTANTS,
  SUBSTRATE_THERMODYNAMICS,
} from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeCathodeO2Transport,
  computeEffectiveElectrolyteConductivitySPerM,
  computeGeometryVolumeM3,
  computeOhmicBreakdown,
  computePorousElectrodeGeometry,
  createDevelopedReferenceState,
  createExperimentInitialState,
  evaluateCircuit,
  resolveAnodeElectrodeCouple,
  resolveAnodePorousProperties,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseObservationCsv,
  type CsvColumnMapping,
  type ObservationMetadata,
} from '../../src/simulation/experimentalData.ts';
import { parseImportedManifestConfig } from '../../src/simulation/serialization.ts';
import type { SimulationConfig, SubstrateType } from '../../src/simulation/types.ts';

describe('SCI-01: Unclamped L2 anodeI0Base & L2 Tier 1B synthetic recovery', () => {
  it('scales L2 power monotonically across anodeI0Base in [1e-5, 1.0] A/m² without clamp plateau and differentiates high-activity anodes', () => {
    const baseL2: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
      externalResistanceOhm: 100,
    };

    const i0Grid = [1e-5, 1e-4, 2e-4, 1e-3, 3e-3, 1e-2, 1.0];
    const powers = i0Grid.map((i0) => {
      const cfg: SimulationConfig = {
        ...cloneConfig(baseL2),
        researchOverrides: [
          {
            parameterPath: 'anode.exchangeCurrentDensityApm2',
            overrideValue: i0,
            unit: 'A/m²',
            status: 'illustrative',
            source: 'SCI-01 monotonicity test',
          },
        ],
      };
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(out.l2Profile?.converged).toBe(true);
      return out.powerDensityWpm2;
    });

    for (let i = 1; i < powers.length; i++) {
      expect(powers[i]).toBeGreaterThan(powers[i - 1]);
    }

    // Previously collapsed to identical power at the 3.5x upper clamp
    const niCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'nickel-silicide-nanowire',
      externalResistanceOhm: 100,
    };
    const paniCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'pani-cnt-sponge',
      externalResistanceOhm: 100,
    };
    const pNi = evaluateCircuit(createDevelopedReferenceState(niCfg), niCfg).powerDensityWpm2;
    const pPani = evaluateCircuit(createDevelopedReferenceState(paniCfg), paniCfg).powerDensityWpm2;
    expect(pPani).toBeGreaterThan(pNi);
  });

  it('recovers log10(i0_a) cleanly in L2 Tier 1B with finite κ_F < 100 and non-NaN 95% Student-t CIs', () => {
    const l2Base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
      anodeCollectorGeometry: 'back_plate',
      initialCodKgPerM3: 1.5,
      influentCodKgPerM3: 1.5,
    };
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261231,
      noiseMv: 2.5,
      includeHalfCell: true,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.4,
      trueLog10AnodeI0: -2.4,
      trueCathodeContactOhm: 20.0,
      trueCathodeJLimO2Apm2: 6.2,
      baseConfig: l2Base,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    expect(ds.accepted).toBe(true);

    const report = runBoundedCalibration(ds, l2Base, {
      tier: 'tier_1b_half_cell',
      splitStrategy: 'alternating_loads',
    });

    expect(report.ok).toBe(true);
    expect(report.converged).toBe(true);
    expect(Number.isFinite(report.fisherConditionNumber)).toBe(true);
    expect(report.fisherConditionNumber).toBeLessThan(100);
    expect(report.identifiabilityVerdict).toBe('well_conditioned');

    const anParam = report.fittedParameters.find((p) => p.id === 'log10_anode_i0')!;
    expect(anParam).toBeDefined();
    expect(Math.abs(anParam.fittedValue - -2.4)).toBeLessThan(0.15);
    expect(Number.isFinite(anParam.ci95Lower)).toBe(true);
    expect(Number.isFinite(anParam.ci95Upper)).toBe(true);
    expect(anParam.ci95Upper).toBeGreaterThan(anParam.ci95Lower);
    expect(report.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(6.0);
  });
});

describe('SCI-02: L1↔L2 continuity, H-Cell spacing monotonicity, biofilm mass conservation & pure anaerobe O2', () => {
  it('eliminates planar & thin collapse across graphite-plate, stainless-mesh, carbon-cloth and H-Cell', () => {
    const ssMesh = getAnodeMaterial('stainless-mesh');
    expect(ssMesh.structureClass).not.toBe('planar');
    expect(ssMesh.porosity.value).toBeGreaterThanOrEqual(0.65);

    for (const mat of ['graphite-plate', 'stainless-mesh', 'carbon-cloth', 'carbon-felt', 'graphite-brush']) {
      const c1: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L1',
        anodeMaterialId: mat,
        externalResistanceOhm: 100,
      };
      const c2: SimulationConfig = { ...cloneConfig(c1), fidelity: 'L2' };
      const p1 = evaluateCircuit(createDevelopedReferenceState(c1), c1).powerDensityWpm2;
      const p2 = evaluateCircuit(createDevelopedReferenceState(c2), c2).powerDensityWpm2;
      const ratio = p2 / p1;
      expect(ratio).toBeGreaterThan(0.75);
      expect(ratio).toBeLessThan(1.25);
    }

    // H-Cell default carbon-cloth continuity & monotonic decreasing power with wider spacing
    const spacings = [0.008, 0.02, 0.04, 0.08];
    const hcellL2Powers: number[] = [];
    for (const d of spacings) {
      const h1: SimulationConfig = {
        ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
        fidelity: 'L1',
        electrodeSpacingM: d,
      };
      const h2: SimulationConfig = { ...cloneConfig(h1), fidelity: 'L2' };
      const o1 = evaluateCircuit(createDevelopedReferenceState(h1), h1);
      const o2 = evaluateCircuit(createDevelopedReferenceState(h2), h2);
      expect(o2.l2Profile?.converged).toBe(true);
      expect(o2.powerDensityWpm2 / o1.powerDensityWpm2).toBeGreaterThan(0.8);
      expect(o2.powerDensityWpm2 / o1.powerDensityWpm2).toBeLessThan(1.2);
      hcellL2Powers.push(o2.powerDensityWpm2);
    }
    for (let i = 1; i < hcellL2Powers.length; i++) {
      expect(hcellL2Powers[i]).toBeLessThan(hcellL2Powers[i - 1]);
    }
  });

  it('conserves biofilm pore volume and total electron supply bound across L_a = 1..20 mm (zero 58x phantom mass)', () => {
    const thicknesses = [0.001, 0.004, 0.01, 0.02];
    const supplyBounds: number[] = [];
    for (const La of thicknesses) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: 'carbon-felt',
        anodeThicknessM: La,
        gapConvention: 'hold_surface_gap_constant',
        externalResistanceOhm: 100,
      };
      const state = createDevelopedReferenceState(cfg);
      const out = evaluateCircuit(state, cfg);
      const rawPorosity = resolveAnodePorousProperties(cfg).porosity;
      // Exact biofilm volume per projected area δ_b = 65 µm -> blocked void φ_bio = δ_b / L_a
      const expectedBlockedVoid = Math.min(0.85 * rawPorosity, 6.5e-5 / La);
      expect(out.l2Profile!.effectivePorePorosity).toBeCloseTo(
        Math.max(0.05, rawPorosity - expectedBlockedVoid),
        6
      );
      supplyBounds.push(out.electronSupplyBoundA);
    }
    // Conserved biofilm mass means total theoretical electron supply stays invariant across L_a (within 1%)
    const spread =
      (Math.max(...supplyBounds) - Math.min(...supplyBounds)) / Math.max(...supplyBounds);
    expect(spread).toBeLessThan(0.01);
  });

  it('enforces strictly zero aerobic COD scavenging for pure anaerobe Geobacter in both L1 and L2', () => {
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity,
        anodeMaterialId: 'carbon-felt',
        microbeId: 'geobacter_sulfurreducens_pca',
        gdlId: 'ptfe-0dl',
      };
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(out.codFluxAerobicCrossoverKgPerS).toBe(0);
      expect(out.aerobicCodSinkKgPerS).toBe(0);
    }
  });
});

describe('SCI-03: Live config.maxUptakeRatePerS & legacy manifest migration', () => {
  it('uses active developed preset q_max = 3.8e-4 and migrates legacy pre-0.7.0 1.6e-5 placeholder cleanly', () => {
    expect(AIR_CATHODE_MFC_PRESET.maxUptakeRatePerS).toBe(
      PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S
    );
    expect(DUAL_CHAMBER_HCELL_PRESET.maxUptakeRatePerS).toBe(
      PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S
    );

    const legacyPayload = JSON.stringify({
      schemaVersion: '0.6.0',
      config: {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        schemaVersion: '0.6.0',
        maxUptakeRatePerS: 1.6e-5,
      },
    });
    const migrated = parseImportedManifestConfig(legacyPayload, AIR_CATHODE_MFC_PRESET);
    expect(migrated.ok).toBe(true);
    expect(migrated.config?.maxUptakeRatePerS).toBe(
      PHYSICAL_CONSTANTS.DEFAULT_ELECTROGENIC_QMAX_PER_S
    );

    // Custom non-placeholder q_max in legacy manifest is preserved verbatim
    const customPayload = JSON.stringify({
      schemaVersion: '0.6.0',
      config: {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        schemaVersion: '0.6.0',
        maxUptakeRatePerS: 5.0e-5,
      },
    });
    const preserved = parseImportedManifestConfig(customPayload, AIR_CATHODE_MFC_PRESET);
    expect(preserved.ok).toBe(true);
    expect(preserved.config?.maxUptakeRatePerS).toBe(5.0e-5);
  });
});

describe('SCI-04: Shared literature-cited substrate thermodynamics in L1 & L2', () => {
  it('uses the electrode couple: fermentation-mediated glucose === acetate === wastewater < lactate at 28 °C, pH 7, 1 g COD/L identically in L1 & L2', () => {
    expect(SUBSTRATE_THERMODYNAMICS.acetate.electronsPerMol).toBe(8);
    expect(SUBSTRATE_THERMODYNAMICS.lactate.electronsPerMol).toBe(12);
    expect(SUBSTRATE_THERMODYNAMICS.glucose.electronsPerMol).toBe(24);
    expect(SUBSTRATE_THERMODYNAMICS.wastewater.electronsPerMol).toBe(8);

    const substrates: SubstrateType[] = ['glucose', 'lactate', 'acetate', 'wastewater'];
    for (const fidelity of ['L1', 'L2'] as const) {
      const ocvs: Record<SubstrateType, number> = {
        acetate: 0,
        lactate: 0,
        glucose: 0,
        wastewater: 0,
      };
      for (const sub of substrates) {
        const cfg: SimulationConfig = {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          fidelity,
          microbeId: 'mixed-wastewater-consortium',
          substrateType: sub,
          initialCodKgPerM3: 1.0,
          influentCodKgPerM3: 1.0,
          temperatureK: 301.15,
          ph: 7.0,
          catholytePh: 7.0,
          externalResistanceOhm: Number.POSITIVE_INFINITY,
        };
        const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
        ocvs[sub] = out.voltageV;
        // Mixed consortia ferment glucose; the anode biofilm oxidizes acetate (electrode couple).
        const couple = sub === 'glucose' ? 'acetate' : sub;
        const canonicalEAn = anodeEquilibriumPotentialSheV(couple, 301.15, 7.0, 1.0);
        expect(out.anodeEquilibriumPotentialSheV).toBeCloseTo(canonicalEAn, 12);
      }

      expect(ocvs.glucose).toBeCloseTo(ocvs.acetate, 12);
      expect(ocvs.lactate).toBeGreaterThan(ocvs.acetate + 0.03);
      expect(ocvs.acetate).toBeCloseTo(ocvs.wastewater, 12);
    }
  });

  it('keeps the ideal glucose couple only for an organism documented to oxidize glucose at the anode', () => {
    const base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      substrateType: 'glucose',
      initialCodKgPerM3: 1.0,
      influentCodKgPerM3: 1.0,
      temperatureK: 301.15,
      ph: 7.0,
      catholytePh: 7.0,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const direct = { ...base, microbeId: 'rhodoferax_ferrireducens_t118' };
    const fermented = { ...base, microbeId: 'mixed-wastewater-consortium' };
    expect(resolveAnodeElectrodeCouple(direct)).toEqual({
      couple: 'glucose',
      fermentationMediated: false,
      incompleteLactateToAcetate: false,
      donorCodPerEetCod: 1,
    });
    expect(resolveAnodeElectrodeCouple(fermented)).toEqual({
      couple: 'acetate',
      fermentationMediated: true,
      incompleteLactateToAcetate: false,
      donorCodPerEetCod: 1,
    });
    const outDirect = evaluateCircuit(createDevelopedReferenceState(direct), direct);
    expect(outDirect.anodeEquilibriumPotentialSheV).toBeCloseTo(
      anodeEquilibriumPotentialSheV('glucose', 301.15, 7.0, 1.0),
      12
    );
    expect(validateConfig(fermented).warnings).toContain('glucose_fermentation_mediated_couple');
    expect(validateConfig(direct).warnings).not.toContain('glucose_fermentation_mediated_couple');
  });
});

describe('SCI-05: Cheng 2006 DOI & k_O2, Ahn 2013 4 cm chamber depth, and Air-Cathode hot-pressed PEM', () => {
  it('uses exact Cheng 2006 DOI everywhere, reproduces measured k_O2 at 4 cm, and sets Ahn 2013 depthM = 0.04 m', () => {
    const cheng = getPublishedBenchmarkById('cheng2006_ptfe_dl')!;
    expect(cheng.doi).toBe('10.1016/j.elecom.2006.01.010');
    for (const gdl of GDL_CATALOG) {
      expect(gdl.reference).not.toContain('10.1016/j.elecom.2005.12.019');
      expect(gdl.measuredOxygenTransferCoeffMPerS.source).not.toContain('10.1016/j.elecom.2005.12.019');
    }

    // At d_ac = 4 cm (Cheng 2006 chamber length), kCrossoverMPerS matches measured k_O2 exactly (zero 5.4x double-counting)
    for (const cond of cheng.conditions) {
      if (cond.reportedKO2MPerS === null || cond.reportedKO2MPerS === undefined) continue;
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        ...cond.configPatch,
        gapConvention: 'hold_surface_gap_constant',
        electrodeSpacingM: 0.04,
      };
      const tr = computeCathodeO2Transport(cfg);
      expect(tr.kCrossoverMPerS).toBeCloseTo(cond.reportedKO2MPerS, 8);
    }

    // Ahn 2013 fixed_chamber_depth uses 4 cm axial depth (0.04 - L_a)
    const ahn = getPublishedBenchmarkById('ahn2013_anode_thickness')!;
    const felt127 = ahn.conditions.find((c) => c.conditionId === 'felt_12_7mm_4cm')!;
    const cfg127: SimulationConfig = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), ...felt127.configPatch };
    const geom127 = computePorousElectrodeGeometry(cfg127);
    expect(geom127.effectiveSurfaceGapM).toBeCloseTo(0.04 - 0.0127, 6);
  });

  it('supports optional hot-pressed PEM in air-cathode-mfc without H-Cell salt-bridge factor and runs Liu 2004 PEM as air-cathode', () => {
    const baseAir: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      membraneMaterialId: 'membraneless',
      gdlId: 'ptfe-0dl',
      electrodeSpacingM: 0.04,
      gapConvention: 'hold_surface_gap_constant',
    };
    const pemAir: SimulationConfig = {
      ...cloneConfig(baseAir),
      membraneMaterialId: 'nafion-117',
    };

    const ohmNoMem = computeOhmicBreakdown(baseAir);
    const ohmPem = computeOhmicBreakdown(pemAir);
    expect(ohmNoMem.membraneOhm).toBe(0);
    expect(ohmPem.membraneOhm).toBeGreaterThan(0);
    // Electrolyte ohmic resistance must NOT jump by H-Cell 2.2x salt-bridge factor!
    expect(ohmPem.electrolyteOhm).toBeCloseTo(ohmNoMem.electrolyteOhm, 12);

    const trNoMem = computeCathodeO2Transport(baseAir);
    const trPem = computeCathodeO2Transport(pemAir);
    expect(trPem.kCrossoverMPerS).toBeLessThan(trNoMem.kCrossoverMPerS);

    const liu = getPublishedBenchmarkById('liu2004_pem_vs_membraneless')!;
    const liuPem = liu.conditions.find((c) => c.conditionId === 'glucose_pem')!;
    expect(liuPem.configPatch.topology).toBe('air-cathode-mfc');
    expect(liuPem.configPatch.membraneMaterialId).toBe('nafion-117');
  });
});

describe('SCI-06: Calibration gapConvention, operating-T conductivity, LM convergence & pooled WLS weights', () => {
  it('sets hold_surface_gap_constant and measured_at_operating_T in buildGroupEvaluationConfig', () => {
    const base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      gapConvention: 'fixed_chamber_depth',
      conductivityBasis: 'reference_25C',
      temperatureK: 303.15,
    };
    const meta: ObservationMetadata = {
      datasetId: 'sci06-meta',
      schemaVersion: 1,
      title: 'SCI-06 Metadata Test',
      kind: 'polarization',
      provenance: 'user_local_experimental',
      privacyScope: 'local_only',
      topology: 'air-cathode-mfc',
      areaBasis: 'anode_projected',
      anodeAreaM2: 7e-4,
      cathodeAreaM2: 7e-4,
      volumeM3: 2.8e-5,
      referenceElectrode: 'none',
      temperatureK: 303.15,
      ph: 7.0,
      conductivitySpm: 0.72,
      electrodeSpacingM: 0.04,
      stabilizationProtocol: '20 min',
      sweepDirection: 'high_to_low_R',
      citation: 'test',
    };
    const evalCfg = buildGroupEvaluationConfig(base, meta);
    expect(evalCfg.gapConvention).toBe('hold_surface_gap_constant');
    expect(evalCfg.conductivityBasis).toBe('measured_at_operating_T');
    // Zero double Arrhenius scaling: effective conductivity equals supplied operating-T value exactly
    expect(computeEffectiveElectrolyteConductivitySPerM(evalCfg)).toBeCloseTo(0.72, 12);
  });

  it('weights mixed n=3 and n=1 replicate groups fairly using pooled variance fallback and never flags stalled LM as converged', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261240,
      noiseMv: 1.5,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.4,
      trueCathodeContactOhm: 22.0,
      trueCathodeJLimO2Apm2: 6.5,
    });
    // Keep only 1 replicate on the lowest resistance row while keeping 3 replicates on others
    const lines = fixture.csvText.trim().split('\n');
    const header = lines[0];
    const body = lines.slice(1);
    const r50Rows = body.filter((l) => l.includes(',50,'));
    const otherRows = body.filter((l) => !l.includes(',50,'));
    const mixedCsv = [header, ...otherRows, r50Rows[0]].join('\n');

    const ds = parseObservationCsv(mixedCsv, fixture.mapping, fixture.metadata);
    expect(ds.accepted).toBe(true);
    const rep = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(rep.ok).toBe(true);
    expect(rep.converged).toBe(true);
    expect(rep.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(5.0);

    // Forcing maxIterations = 1 with deliberately terrible starting bounds must NOT spuriously report converged=true
    const badStartCfg: SimulationConfig = {
      ...cloneConfig(fixture.baseConfig),
      researchOverrides: [
        {
          parameterPath: 'cathode.exchangeCurrentDensityApm2',
          overrideValue: 1e-6,
          unit: 'A/m²',
          status: 'illustrative',
          source: 'bad start',
        },
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 195,
          unit: 'Ω',
          status: 'illustrative',
          source: 'bad start',
        },
      ],
    };
    const stalled = runBoundedCalibration(ds, badStartCfg, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
      maxIterations: 1,
    });
    expect(stalled.converged).toBe(false);
  });
});

describe('SCI-07: Closed Pathway 1 COD stoichiometry & biomassYield upper bound', () => {
  it('enforces codFluxFaradaic + codFluxBiofilmGrowth === codFluxElectrogenic in L1 & L2 and conserves 30-day mass < 1e-12 kg', () => {
    for (const fidelity of ['L1', 'L2'] as const) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity,
        anodeMaterialId: 'carbon-felt',
      };
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(out.codFluxFaradaicKgPerS + out.codFluxBiofilmGrowthKgPerS).toBeCloseTo(
        out.codFluxElectrogenicKgPerS,
        15
      );
      expect(out.instantaneousCe + out.instantaneousYieldFraction).toBeLessThanOrEqual(1 + 1e-12);
    }

    // 30-day L1 batch mass conservation < 1e-12 kg
    const batchCfg: SimulationConfig = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), flowRateM3PerS: 0 };
    let st = createExperimentInitialState(batchCfg, 'fresh');
    for (let d = 0; d < 30; d++) {
      st = stepSimulation(st, batchCfg, 86400);
    }
    const snap = buildSnapshot(st, batchCfg, 'experiment');
    expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-12);

    // Reject impossible biomassYield > 0.9
    expect(validateConfig({ ...cloneConfig(AIR_CATHODE_MFC_PRESET), biomassYield: 0.95 }).valid).toBe(
      false
    );
    expect(validateConfig({ ...cloneConfig(AIR_CATHODE_MFC_PRESET), biomassYield: 500 }).valid).toBe(
      false
    );
    expect(validateConfig({ ...cloneConfig(AIR_CATHODE_MFC_PRESET), biomassYield: 0.18 }).valid).toBe(
      true
    );
  });
});

describe('SCI-08 & SCI-10: L2 surface treatments, biochar σ_eff, geometry warnings & replicate covariate mismatch', () => {
  it('propagates anode surface treatments into L2 conductivity & power and sets biochar σ_eff < carbon-felt', () => {
    const baseFelt: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      surfaceTreatmentId: 'none',
      externalResistanceOhm: 100,
    };
    const treatedFelt: SimulationConfig = {
      ...cloneConfig(baseFelt),
      surfaceTreatmentId: 'pani',
    };
    const propsNone = resolveAnodePorousProperties(baseFelt);
    const propsAmm = resolveAnodePorousProperties(treatedFelt);
    expect(propsAmm.effectiveConductivitySPerM).toBeGreaterThan(propsNone.effectiveConductivitySPerM);

    const pNone = evaluateCircuit(createDevelopedReferenceState(baseFelt), baseFelt).powerDensityWpm2;
    const pAmm = evaluateCircuit(createDevelopedReferenceState(treatedFelt), treatedFelt).powerDensityWpm2;
    expect(pAmm).toBeGreaterThan(pNone);

    // Biochar effective conductivity strictly lower than carbon-felt
    const biocharProps = resolveAnodePorousProperties({
      ...cloneConfig(baseFelt),
      anodeMaterialId: 'biochar',
    });
    expect(biocharProps.effectiveConductivitySPerM).toBeLessThan(propsNone.effectiveConductivitySPerM);
    expect(ANODE_MATERIALS.some((m) => m.id === 'biochar')).toBe(true);
  });

  it('emits back_plate_two_active_faces and electrode_spacing_exceeds_chamber_depth warnings and flags conflicting replicate covariates', () => {
    const warnCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeActiveFaces: 2,
      anodeCollectorGeometry: 'back_plate',
      electrodeSpacingM: 0.25,
    };
    const v = validateConfig(warnCfg);
    expect(v.warnings).toContain('back_plate_two_active_faces');
    expect(v.warnings).toContain('electrode_spacing_exceeds_chamber_depth');

    const conflictCsv = [
      'condition_id,replicate_id,R_ext_ohm,voltage_mV,current_mA,temp_C,pH',
      'base,r1,1000,450,0.45,25,7.0',
      'base,r2,1000,460,0.46,31,7.4',
      'base,r1,500,380,0.76,28,7.0',
      'base,r1,200,260,1.30,28,7.0',
      'base,r1,100,170,1.70,28,7.0',
    ].join('\n');
    const meta: ObservationMetadata = {
      datasetId: 'sci10-conflict',
      schemaVersion: 1,
      title: 'Conflicting Covariate Replicates',
      kind: 'polarization',
      provenance: 'user_local_experimental',
      privacyScope: 'local_only',
      topology: 'air-cathode-mfc',
      areaBasis: 'anode_projected',
      anodeAreaM2: 7e-4,
      cathodeAreaM2: 7e-4,
      volumeM3: 2.8e-5,
      referenceElectrode: 'none',
      temperatureK: 301.15,
      ph: 7.0,
      stabilizationProtocol: '20 min',
      sweepDirection: 'high_to_low_R',
      citation: 'test',
    };
    const explicitMapping: CsvColumnMapping = {
      delimiter: ',',
      conditionColumn: 'condition_id',
      replicateColumn: 'replicate_id',
      resistanceColumn: 'R_ext_ohm',
      resistanceUnit: 'ohm',
      voltageColumn: 'voltage_mV',
      voltageUnit: 'mV',
      currentColumn: 'current_mA',
      currentUnit: 'mA',
      temperatureColumn: 'temp_C',
      temperatureUnit: 'C',
      phColumn: 'pH',
    };
    const ds = parseObservationCsv(conflictCsv, explicitMapping, meta);
    expect(ds.accepted).toBe(true);
    expect(ds.issues.some((i) => i.code === 'REPLICATE_COVARIATE_MISMATCH')).toBe(true);
    const r1000 = ds.replicateGroups.find((g) => g.externalResistanceOhm === 1000)!;
    // Averaged temperature (25 + 31) / 2 = 28 °C = 301.15 K and averaged pH (7.0 + 7.4) / 2 = 7.2
    expect(r1000.temperatureK).toBeCloseTo(301.15, 3);
    expect(r1000.ph).toBeCloseTo(7.2, 3);
  });
});

describe('Board #6 P1: Single-resolver anode thickness, strict override path validation & comparison isolation', () => {
  it('enforces canonical fixed thicknesses (cloth 0.35 mm, paper 0.19 mm, plate 3.0 mm) via single resolver in L2', () => {
    const expectedFixed: ReadonlyArray<readonly [string, number]> = [
      ['carbon-cloth', 0.00035],
      ['carbon-paper', 0.00019],
      ['graphite-plate', 0.003],
    ];
    for (const [id, refM] of expectedFixed) {
      const dom = resolveAnodeThicknessDomain(getAnodeMaterial(id));
      expect(dom.adjustable).toBe(false);
      expect(dom.referenceThicknessM).toBeCloseTo(refM, 9);

      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: id,
        anodeThicknessM: 0.015, // stale non-reference thickness
      };
      const resolved = resolveAnodeThickness(cfg);
      expect(resolved.effectiveThicknessM).toBeCloseTo(refM, 9);
      expect(resolved.requestedThicknessIgnored).toBe(true);

      const geom = computePorousElectrodeGeometry(cfg);
      expect(geom.anodeThicknessM).toBeCloseTo(refM, 9);
      expect(validateConfig(cfg).warnings).toContain('fixed_anode_thickness_reference_applied');
    }

    // Adjustable felt rejects out-of-range thickness cleanly
    const badFelt: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.08, // > 30 mm upper bound
    };
    const vBad = validateConfig(badFelt);
    expect(vBad.valid).toBe(false);
    expect(vBad.errors.join(' ')).toMatch(/anodeThicknessM|outside/i);
  });

  it('rejects unknown/typoed researchOverrides paths in validateConfig and manifest import', () => {
    const badCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      researchOverrides: [
        {
          parameterPath: 'anode.nonExistentTypoParam',
          overrideValue: 1.0,
          unit: '1',
          status: 'illustrative',
          source: 'typo test',
        },
      ],
    };
    const v = validateConfig(badCfg);
    expect(v.valid).toBe(false);
    expect(v.errors.join(' ')).toMatch(/unknown researchOverrides parameterPath/i);

    const imported = parseImportedManifestConfig(
      JSON.stringify({ schemaVersion: badCfg.schemaVersion, config: badCfg }),
      AIR_CATHODE_MFC_PRESET
    );
    expect(imported.ok).toBe(false);
    expect(imported.errors.join(' ')).toMatch(/unknown researchOverrides parameterPath/i);
  });

  it('strips component-scoped researchOverrides in computeMatchedMaterialComparison while keeping unrelated overrides intact', () => {
    const cfgWithBoth: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      anodeMaterialId: 'carbon-felt',
      cathodeMaterialId: 'pt-c',
      researchOverrides: [
        {
          parameterPath: 'anode.exchangeCurrentDensityApm2',
          overrideValue: 0.08,
          unit: 'A/m²',
          status: 'illustrative',
          source: 'anode override',
        },
        {
          parameterPath: 'cathode.exchangeCurrentDensityApm2',
          overrideValue: 0.02,
          unit: 'A/m²',
          status: 'illustrative',
          source: 'cathode override',
        },
      ],
    };

    const anodeCmp = computeMatchedMaterialComparison(cfgWithBoth, 'anode', 'graphite-brush', 0);
    expect(anodeCmp.strippedOverrides).toEqual(['anode.exchangeCurrentDensityApm2']);
    expect(anodeCmp.sideA.config.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'cathode.exchangeCurrentDensityApm2',
    ]);
    expect(anodeCmp.sideB.config.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'cathode.exchangeCurrentDensityApm2',
    ]);

    const cathodeCmp = computeMatchedMaterialComparison(cfgWithBoth, 'cathode', 'mno2', 0);
    expect(cathodeCmp.strippedOverrides).toEqual(['cathode.exchangeCurrentDensityApm2']);
    expect(cathodeCmp.sideA.config.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'anode.exchangeCurrentDensityApm2',
    ]);
  });

  it('#57 & #9 P2: emits zero fixed_anode_thickness_reference_applied warnings on all published benchmarks and syncs chamber geometry in buildGroupEvaluationConfig', () => {
    // 1. All published benchmark conditions match their material fixed reference thickness (0.35 mm cloth, 0.19 mm paper)
    const cheng = getPublishedBenchmarkById('cheng2006_ptfe_dl')!;
    const liu = getPublishedBenchmarkById('liu2004_pem_vs_membraneless')!;
    for (const cond of cheng.conditions) {
      expect(cond.configPatch.anodeThicknessM).toBeCloseTo(0.00035, 9);
    }
    for (const cond of liu.conditions) {
      expect(cond.configPatch.anodeThicknessM).toBeCloseTo(0.00019, 9);
    }
    for (const bm of PUBLISHED_LITERATURE_BENCHMARKS) {
      for (const cond of bm.conditions) {
        for (const fidelity of ['L0', 'L1', 'L2'] as const) {
          const cfg = createPublishedBenchmarkConditionConfig(cond, fidelity);
          const check = validateConfig(cfg);
          expect(check.valid).toBe(true);
          expect(check.warnings).not.toContain('fixed_anode_thickness_reference_applied');
        }
      }
    }

    // 2. buildGroupEvaluationConfig synchronizes geometry depth/height consistently with metadata.volumeM3 & spacing
    for (const shape of ['rectangular', 'cylindrical'] as const) {
      const compactBase: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        anodeVolumeM3: 2.8e-5,
        geometry: { shape, widthM: 0.03, heightM: 0.03, depthM: 0.03 },
      };
      const largerExternalMeta: ObservationMetadata = {
        datasetId: `external-geom-sync-${shape}`,
        schemaVersion: 1,
        title: 'External 500 mL Dataset',
        kind: 'polarization',
        provenance: 'user_local_experimental',
        privacyScope: 'local_only',
        topology: 'air-cathode-mfc',
        areaBasis: 'anode_projected',
        anodeAreaM2: 2.5e-3,
        cathodeAreaM2: 2.5e-3,
        volumeM3: 5.0e-4,
        referenceElectrode: 'none',
        temperatureK: 298.15,
        ph: 7.0,
        electrodeSpacingM: 0.08,
        stabilizationProtocol: '20 min',
        sweepDirection: 'high_to_low_R',
      };
      const evalCfg = buildGroupEvaluationConfig(compactBase, largerExternalMeta);
      expect(computeGeometryVolumeM3(evalCfg.geometry)).toBeCloseTo(largerExternalMeta.volumeM3, 12);
      const axialM =
        evalCfg.geometry.shape === 'cylindrical'
          ? evalCfg.geometry.heightM
          : evalCfg.geometry.depthM;
      expect(axialM).toBeGreaterThanOrEqual(largerExternalMeta.electrodeSpacingM! - 1e-12);
      const val = validateConfig(evalCfg);
      expect(val.valid).toBe(true);
      expect(val.warnings).not.toContain('electrode_spacing_exceeds_chamber_depth');
    }
  });
});
