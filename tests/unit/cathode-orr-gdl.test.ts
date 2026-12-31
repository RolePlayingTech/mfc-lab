import { describe, expect, it } from 'vitest';
import {
  ANODE_MATERIALS,
  CATALOG_SCHEMA_VERSION,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_CATALYST_FORMULATIONS,
  GDL_CATALOG,
  getAnodeMaterial,
  getCathodeAssemblyPreset,
  getCathodeMaterial,
  getCathodesForTopology,
  getCathodeTopologySupport,
  getGdl,
  hasCathodeMaterial,
} from '../../src/data/catalogs/materials.ts';
import {
  findSharedMaterialByRoleCatalogId,
  getRoleCompatibilityAssessment,
  getSelectableRoleMaterials,
} from '../../src/data/catalogs/sharedMaterials.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
} from '../../src/data/catalogs/provenance.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from '../../src/simulation/constants.ts';
import {
  buildManifestCatalogProvenance,
  buildSnapshot,
  cloneConfig,
  computeCathodeO2Transport,
  computeOhmicBreakdown,
  createDevelopedReferenceState,
  createInitialState,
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
  type ExperimentManifest,
  type SimulationConfig,
} from '../../src/simulation/types.ts';

describe('Issue #5 — n_rds = 1 Asymmetric & Parallel Cathode ORR Kinetics', () => {
  it('accounts for optional Air-Cathode separators in ionic resistance and oxygen crossover', () => {
    const base: SimulationConfig = {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L1',
      deriveInternalResistance: true,
      membraneMaterialId: 'membraneless',
    };
    const open = computeOhmicBreakdown(base);
    const openTransport = computeCathodeO2Transport(base);
    expect(open.membraneOhm).toBe(0);
    for (const membraneMaterialId of ['nafion-117', 'ultrex-cmi7000', 'ceramic-terracotta']) {
      const cfg = { ...base, membraneMaterialId };
      const resistance = computeOhmicBreakdown(cfg);
      const transport = computeCathodeO2Transport(cfg);
      expect(resistance.membraneOhm).toBeGreaterThan(0);
      expect(transport.kCrossoverMPerS).toBeLessThanOrEqual(openTransport.kCrossoverMPerS);
      expect(transport.kOrrMPerS).toBeCloseTo(openTransport.kOrrMPerS, 12);
    }
  });

  it('inverts asymmetric and parallel support+catalyst Butler-Volmer to < 1e-11 relative error and matches exact Tafel slope', () => {
    const tempK = 298.15;
    const f = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * tempK);
    let maxAsymErr = 0;

    for (const alpha of [0.35, 0.44, 0.5, 0.65]) {
      for (const ratio of [1e-4, 0.05, 1, 50, 1e4]) {
        const i0 = 1e-3;
        const j = i0 * ratio;
        const eta = Kinetics.invertAsymmetricButlerVolmer(j, i0, alpha, tempK);
        const jCheck = i0 * (Math.exp(alpha * f * eta) - Math.exp(-(1 - alpha) * f * eta));
        maxAsymErr = Math.max(maxAsymErr, Math.abs(jCheck - j) / j);
      }

      // High-current numerical Tafel slope d(eta)/d(log10 j) matches ln(10)*R*T/(alpha*F) within < 0.1 mV/dec
      const eta1 = Kinetics.invertAsymmetricButlerVolmer(10, 1e-3, alpha, tempK);
      const eta2 = Kinetics.invertAsymmetricButlerVolmer(100, 1e-3, alpha, tempK);
      const numericalTafelMv = (eta2 - eta1) * 1000;
      const analyticTafelMv = deriveTafelSlopeMvPerDecade(alpha, tempK);
      expect(Math.abs(numericalTafelMv - analyticTafelMv)).toBeLessThan(0.1);
    }
    expect(maxAsymErr).toBeLessThan(1e-11);

    // Parallel support + catalyst inversion precision across loading factors
    let maxParallelErr = 0;
    const i0Sup = 2.5e-4;
    const aSup = 0.44;
    const i0Cat = 2.5e-2;
    const aCat = 0.65;
    for (const fLoad of [0, 0.1, 0.5, 1.0, 2.0]) {
      for (const j of [1e-4, 0.05, 1.0, 8.0]) {
        const eta = Kinetics.invertParallelCathodeButlerVolmer(
          j,
          i0Sup,
          aSup,
          i0Cat,
          aCat,
          fLoad,
          tempK
        );
        const jCheck =
          i0Sup * (Math.exp(aSup * f * eta) - Math.exp(-(1 - aSup) * f * eta)) +
          fLoad * i0Cat * (Math.exp(aCat * f * eta) - Math.exp(-(1 - aCat) * f * eta));
        maxParallelErr = Math.max(maxParallelErr, Math.abs(jCheck - j) / j);
      }
    }
    expect(maxParallelErr).toBeLessThan(1e-11);
  });

  it('produces realistic 91–149 mV/dec cathode Tafel slopes (never ~30 mV/dec) across all 12 catalysts and scales with T', () => {
    const base25C: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 298.15,
    };

    for (const cat of CATHODE_CATALYST_FORMULATIONS) {
      const cfg: SimulationConfig = {
        ...base25C,
        cathodeMaterialId: cat.id,
        catalystLoadingMgPerCm2: cat.referenceLoadingMgPerCm2.value,
      };
      const snap = buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
      const expectedTafel = deriveTafelSlopeMvPerDecade(
        cat.transferCoefficientAlpha.value!,
        298.15
      );

      expect(snap.cathodeTafelSlopeMvPerDec).toBeCloseTo(expectedTafel, 8);
      expect(snap.cathodeTafelSlopeMvPerDec).toBeGreaterThanOrEqual(90.5);
      expect(snap.cathodeTafelSlopeMvPerDec).toBeLessThanOrEqual(149.0);
      expect(snap.cathodeTafelSlopeMvPerDec).not.toBeCloseTo(29.9, 0);
    }

    // Temperature proportionality: b_c(T2) / b_c(T1) = T2 / T1
    const cfgCold: SimulationConfig = { ...base25C, temperatureK: 288.15 };
    const cfgWarm: SimulationConfig = { ...base25C, temperatureK: 310.15 };
    const snapCold = buildSnapshot(createDevelopedReferenceState(cfgCold), cfgCold, 'reference');
    const snapWarm = buildSnapshot(createDevelopedReferenceState(cfgWarm), cfgWarm, 'reference');
    expect(snapWarm.cathodeTafelSlopeMvPerDec / snapCold.cathodeTafelSlopeMvPerDec).toBeCloseTo(
      310.15 / 288.15,
      10
    );

    // Single kinetic slope knob via Research Override (cathode.transferCoefficientAlpha)
    const lowAlphaOverride: ExperimentParameterOverride = {
      parameterPath: 'cathode.transferCoefficientAlpha',
      overrideValue: 0.42,
      unit: '1',
      validRange: [0.15, 0.85],
      status: 'illustrative',
      source: 'unit test alpha override',
    };
    const cfgLowAlpha: SimulationConfig = {
      ...base25C,
      researchOverrides: [lowAlphaOverride],
    };
    const snapBase = buildSnapshot(createDevelopedReferenceState(base25C), base25C, 'reference');
    const snapLowAlpha = buildSnapshot(
      createDevelopedReferenceState(cfgLowAlpha),
      cfgLowAlpha,
      'reference'
    );
    expect(snapLowAlpha.cathodeTafelSlopeMvPerDec).toBeCloseTo(
      deriveTafelSlopeMvPerDecade(0.42, 298.15),
      8
    );
    expect(snapLowAlpha.outputs.cathodeActivationLossV).toBeGreaterThan(
      snapBase.outputs.cathodeActivationLossV
    );
  });

  it('recovers bare carbon support identically at L_cat = 0 and reproduces Cheng et al. (2006) diminishing loading returns', () => {
    const base = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const bareCfg: SimulationConfig = {
      ...base,
      cathodeMaterialId: 'plain-carbon',
      catalystLoadingMgPerCm2: null,
    };
    const zeroLoadPtCfg: SimulationConfig = {
      ...base,
      cathodeMaterialId: 'pt-c',
      catalystLoadingMgPerCm2: 0,
    };

    const bareSnap = buildSnapshot(createDevelopedReferenceState(bareCfg), bareCfg, 'reference');
    const zeroPtSnap = buildSnapshot(
      createDevelopedReferenceState(zeroLoadPtCfg),
      zeroLoadPtCfg,
      'reference'
    );

    // Exact bare carbon recovery at L_cat = 0
    expect(zeroPtSnap.outputs.voltageV).toBeCloseTo(bareSnap.outputs.voltageV, 10);
    expect(zeroPtSnap.outputs.currentA).toBeCloseTo(bareSnap.outputs.currentA, 10);
    expect(zeroPtSnap.powerDensityMWPerM2).toBeCloseTo(bareSnap.powerDensityMWPerM2, 8);
    expect(zeroPtSnap.outputs.cathodeActivationLossV).toBeCloseTo(
      bareSnap.outputs.cathodeActivationLossV,
      10
    );
    expect(zeroPtSnap.cathodeTafelSlopeMvPerDec).toBeCloseTo(
      bareSnap.cathodeTafelSlopeMvPerDec,
      10
    );

    // Loading sweep 0 -> 0.1 -> 0.5 -> 2.0 mg/cm²: monotonic with diminishing marginal returns
    const evalLoading = (loadingMgPerCm2: number) => {
      const cfg: SimulationConfig = { ...base, cathodeMaterialId: 'pt-c', catalystLoadingMgPerCm2: loadingMgPerCm2 };
      return buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
    };
    const s0 = evalLoading(0);
    const s01 = evalLoading(0.1);
    const s05 = evalLoading(0.5);
    const s20 = evalLoading(2.0);

    expect(s0.powerDensityMWPerM2).toBeLessThan(s01.powerDensityMWPerM2);
    expect(s01.powerDensityMWPerM2).toBeLessThan(s05.powerDensityMWPerM2);
    expect(s05.powerDensityMWPerM2).toBeLessThan(s20.powerDensityMWPerM2);

    // Cheng et al. (2006) diminishing utilization: dropping 0.5 -> 0.1 mg/cm² (-80% Pt) causes < 25% power drop
    const dropPct05to01 =
      ((s05.powerDensityMWPerM2 - s01.powerDensityMWPerM2) / s05.powerDensityMWPerM2) * 100;
    expect(dropPct05to01).toBeGreaterThan(2);
    expect(dropPct05to01).toBeLessThan(25);

    // Marginal gain per mg/cm² strictly diminishes at higher loading
    const marginalLow = (s05.powerDensityMWPerM2 - s01.powerDensityMWPerM2) / (0.5 - 0.1);
    const marginalHigh = (s20.powerDensityMWPerM2 - s05.powerDensityMWPerM2) / (2.0 - 0.5);
    expect(marginalHigh).toBeLessThan(marginalLow * 0.25);

    // Coupled 3-pathway COD balance: Faradaic COD oxidation tracks current strictly via Faraday's law,
    // while intrinsic anodic biological capacity at OCV is 100% invariant to cathode catalyst & loading
    const cPerKg =
      (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
      PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;
    for (const sn of [s0, s05, s20, bareSnap]) {
      expect(sn.outputs.codFluxFaradaicKgPerS).toBeCloseTo(sn.outputs.currentA / cPerKg, 16);
    }
    const ocv0 = evaluateCircuit(createDevelopedReferenceState(base), {
      ...base,
      catalystLoadingMgPerCm2: 0,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    });
    const ocv20 = evaluateCircuit(createDevelopedReferenceState(base), {
      ...base,
      catalystLoadingMgPerCm2: 2.0,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    });
    expect(ocv0.electronSupplyBoundA).toBeCloseTo(ocv20.electronSupplyBoundA, 15);
  });
});

describe('Issue #5 — Two-Film Gas/Liquid GDL Oxygen Transport & Flooding', () => {
  it('enforces Cheng & Logan (2006) PTFE layer tradeoff: 0 DL > 2 DL > 4 DL > 6 DL > 8 DL in both j_lim,O2 and k_O2,cross', () => {
    const base = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), externalResistanceOhm: 40 };
    const layerIds = ['ptfe-0dl', 'ptfe-2dl', 'ptfe-4dl', 'ptfe-6dl', 'ptfe-8dl'] as const;
    const results = layerIds.map((gdlId) => {
      const cfg: SimulationConfig = { ...base, gdlId };
      const transport = computeCathodeO2Transport(cfg);
      const snap = buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
      return { gdlId, transport, snap };
    });

    for (let i = 0; i < results.length - 1; i++) {
      // More PTFE layers strictly reduces j_lim,O2
      expect(results[i].transport.jLimO2Apm2).toBeGreaterThan(results[i + 1].transport.jLimO2Apm2);
      // More PTFE layers strictly reduces crossover conductance k_O2,cross
      expect(results[i].transport.kCrossoverMPerS).toBeGreaterThan(
        results[i + 1].transport.kCrossoverMPerS
      );
      // More PTFE layers strictly reduces parasitic O2 crossover flux and aerobic COD sink
      expect(results[i].snap.oxygenCrossoverFluxMolPerS).toBeGreaterThan(
        results[i + 1].snap.oxygenCrossoverFluxMolPerS
      );
      // Lower crossover raises effective anaerobic CE ceiling
      expect(results[i].snap.outputs.effectiveCeCeiling).toBeLessThan(
        results[i + 1].snap.outputs.effectiveCeCeiling
      );
    }

    // 8 DL has markedly higher O2 concentration loss than 0 DL at high load (40 Ω)
    expect(results[4].snap.outputs.concentrationLossV).toBeGreaterThan(
      results[0].snap.outputs.concentrationLossV
    );
  });

  it('triggers transport_limited status under GDL flooding (s_w = 0.85) and responds to porosity, O2, and RH without mutating catalog', () => {
    const base = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseTransport = computeCathodeO2Transport(base);
    const origPorosity = getGdl('ptfe-4dl').porosity.value;
    const origSat = getGdl('ptfe-4dl').defaultWaterSaturation.value;

    // Flooded GDL s_w = 0.85 cuts j_lim,O2 by > 10x and drives 'transport_limited'
    const floodedCfg: SimulationConfig = {
      ...base,
      researchOverrides: [
        {
          parameterPath: 'gdl.waterSaturation',
          overrideValue: 0.85,
          unit: '1',
          validRange: [0, 0.95],
          status: 'illustrative',
          source: 'flooding stress test',
        },
      ],
    };
    const floodedTransport = computeCathodeO2Transport(floodedCfg);
    const floodedSnap = buildSnapshot(
      createDevelopedReferenceState(floodedCfg),
      floodedCfg,
      'reference'
    );
    expect(floodedTransport.jLimO2Apm2).toBeLessThan(baseTransport.jLimO2Apm2 / 10);
    expect(floodedSnap.outputs.solverStatus).toBe('transport_limited');
    expect(floodedSnap.warnings).toContain('transport_limited');
    expect(floodedSnap.warnings).toContain('gdl_flooding_risk');

    // GDL porosity override lowers j_lim,O2 cleanly
    const lowPorosityCfg: SimulationConfig = {
      ...base,
      researchOverrides: [
        {
          parameterPath: 'gdl.porosity',
          overrideValue: 0.2,
          unit: '1',
          validRange: [0.1, 0.95],
          status: 'illustrative',
          source: 'compressed GDL test',
        },
      ],
    };
    expect(computeCathodeO2Transport(lowPorosityCfg).jLimO2Apm2).toBeLessThan(
      baseTransport.jLimO2Apm2
    );

    // Air-side O2 mole fraction and RH boundary conditions
    const lowO2 = computeCathodeO2Transport({ ...base, airSideOxygenMoleFraction: 0.1 });
    const highO2 = computeCathodeO2Transport({ ...base, airSideOxygenMoleFraction: 0.5 });
    expect(lowO2.jLimO2Apm2).toBeLessThan(baseTransport.jLimO2Apm2);
    expect(highO2.jLimO2Apm2).toBeGreaterThan(baseTransport.jLimO2Apm2);

    const dryAir = computeCathodeO2Transport({ ...base, airSideRelativeHumidity: 0.0 });
    const humidAir = computeCathodeO2Transport({ ...base, airSideRelativeHumidity: 0.95 });
    expect(humidAir.cGasMolPerM3).toBeLessThan(dryAir.cGasMolPerM3);
    expect(humidAir.jLimO2Apm2).toBeLessThan(dryAir.jLimO2Apm2);

    // Anode material NEVER alters cathode O2 limiting current density j_lim,O2
    for (const anode of ANODE_MATERIALS.slice(0, 6)) {
      const alt = computeCathodeO2Transport({ ...base, anodeMaterialId: anode.id });
      expect(alt.jLimO2Apm2).toBeCloseTo(baseTransport.jLimO2Apm2, 12);
    }

    // Global GDL catalog remains strictly unmutated
    expect(getGdl('ptfe-4dl').porosity.value).toBe(origPorosity);
    expect(getGdl('ptfe-4dl').defaultWaterSaturation.value).toBe(origSat);
  });
});

describe('Issue #5 — Independent Projected Anode & Cathode Areas & Cathode Masking', () => {
  it('reports exact P/A_a, P/A_c, P/V, j_a, j_c normalizations, uses sqrt(A_a*A_c) electrolyte cross-section, and never scales I_lim,O2 with anodeAreaM2', () => {
    const unequalCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeAreaM2: 0.004, // 40 cm²
      cathodeAreaM2: 0.001, // 10 cm²
    };
    const equalMeanCfg: SimulationConfig = {
      ...unequalCfg,
      anodeAreaM2: 0.002, // sqrt(40*10) = 20 cm²
      cathodeAreaM2: 0.002,
    };

    // Geometric mean electrolyte resistance check
    const rUnequal = computeOhmicBreakdown(unequalCfg);
    const rEqualMean = computeOhmicBreakdown(equalMeanCfg);
    expect(rUnequal.electrolyteOhm).toBeCloseTo(rEqualMean.electrolyteOhm, 10);

    // Exact normalization identities on SimulationSnapshot
    const snap = buildSnapshot(createDevelopedReferenceState(unequalCfg), unequalCfg, 'reference');
    expect(snap.powerDensityMWPerM2).toBeCloseTo((snap.outputs.powerW / 0.004) * 1000, 9);
    expect(snap.cathodePowerDensityMWPerM2).toBeCloseTo((snap.outputs.powerW / 0.001) * 1000, 9);
    expect(snap.cathodePowerDensityMWPerM2).toBeCloseTo(snap.powerDensityMWPerM2 * 4, 9);
    expect(snap.volumetricPowerDensityWPerM3).toBeCloseTo(
      snap.outputs.powerW / unequalCfg.anodeVolumeM3,
      9
    );
    expect(snap.anodeCurrentDensityApm2).toBeCloseTo(snap.outputs.currentA / 0.004, 12);
    expect(snap.cathodeCurrentDensityApm2).toBeCloseTo(snap.outputs.currentA / 0.001, 12);

    // Scaling anodeAreaM2 (10 cm² -> 100 cm²) at fixed cathodeAreaM2 does NOT scale cathode O2 limiting current I_lim,O2!
    const transportCapBase: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      cathodeAreaM2: 0.0006, // 6 cm² small cathode
      gdlId: 'ptfe-8dl',
      initialCodKgPerM3: 2.5,
      influentCodKgPerM3: 2.5,
      electrolyteConductivitySPerM: 2.5,
      externalResistanceOhm: 5,
    };
    const smallAnodeOut = evaluateCircuit(
      createDevelopedReferenceState({ ...transportCapBase, anodeAreaM2: 0.001 }),
      { ...transportCapBase, anodeAreaM2: 0.001 }
    );
    const hugeAnodeOut = evaluateCircuit(
      createDevelopedReferenceState({ ...transportCapBase, anodeAreaM2: 0.01 }),
      { ...transportCapBase, anodeAreaM2: 0.01 }
    );
    expect(smallAnodeOut.solverStatus).toBe('transport_limited');
    expect(hugeAnodeOut.solverStatus).toBe('transport_limited');
    expect(hugeAnodeOut.currentA).toBeCloseTo(smallAnodeOut.currentA, 12);
    expect(hugeAnodeOut.cathodeLimitingCurrentDensityApm2).toBeCloseTo(
      smallAnodeOut.cathodeLimitingCurrentDensityApm2,
      12
    );
  });

  it('demonstrates cathode bottleneck masking anode material gains when cathode area shrinks or catalyst weakens', () => {
    const evalAnodeGain = (cathodeAreaM2: number, cathodeMaterialId: string) => {
      const cat = getCathodeMaterial(cathodeMaterialId);
      const common: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        geometry: { shape: 'rectangular', widthM: 0.08, heightM: 0.08, depthM: 0.055 },
        anodeVolumeM3: 0.08 * 0.08 * 0.055,
        anodeAreaM2: 0.003,
        cathodeAreaM2,
        cathodeMaterialId,
        catalystLoadingMgPerCm2: cat.referenceLoadingMgPerCm2.value,
        surfaceTreatmentId: 'none',
        externalResistanceOhm: 60,
      };
      const plateP = buildSnapshot(
        createDevelopedReferenceState({ ...common, anodeMaterialId: 'graphite-plate' }),
        { ...common, anodeMaterialId: 'graphite-plate' },
        'reference'
      ).powerDensityMWPerM2;
      const brushP = buildSnapshot(
        createDevelopedReferenceState({ ...common, anodeMaterialId: 'graphite-brush' }),
        { ...common, anodeMaterialId: 'graphite-brush' },
        'reference'
      ).powerDensityMWPerM2;
      return { plateP, brushP, deltaMW: brushP - plateP };
    };

    const ampleCathode = evalAnodeGain(0.006, 'pt-c'); // Ac/Aa = 2.0, Pt/C
    const tinyCathode = evalAnodeGain(0.0006, 'pt-c'); // Ac/Aa = 0.2, Pt/C
    const bareCathode = evalAnodeGain(0.003, 'plain-carbon'); // Uncatalyzed cathode

    expect(ampleCathode.deltaMW).toBeGreaterThan(0);
    // Shrinking cathode or using weak bare cathode sharply masks anode brush benefit
    expect(tinyCathode.deltaMW).toBeLessThan(ampleCathode.deltaMW * 0.5);
    expect(bareCathode.deltaMW).toBeLessThan(ampleCathode.deltaMW * 0.5);
  });
});

describe('Issue #5 — Zero Double-Counting O2, COD & Charge Conservation', () => {
  it('separates ORR O2 consumption from O2 crossover, closes COD/electron/voltage balances, and enforces CE <= 1 - Y_net', () => {
    const configs: SimulationConfig[] = [
      cloneConfig(AIR_CATHODE_MFC_PRESET),
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-0dl', electrodeSpacingM: 0.008 },
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-8dl', externalResistanceOhm: 50 },
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        researchOverrides: [
          {
            parameterPath: 'gdl.waterSaturation',
            overrideValue: 0.85,
            unit: '1',
            validRange: [0, 0.95],
            status: 'illustrative',
            source: 'flooded balance test',
          },
        ],
      },
      cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
    ];

    for (const cfg of configs) {
      const refSnap = buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
      const { outputs } = refSnap;

      // Exact ORR stoichiometry ṅ_O2,ORR = I / (4F)
      expect(outputs.oxygenOrrFluxMolPerS).toBeCloseTo(
        outputs.currentA / (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY),
        15
      );

      // Total O2 leaving air side (ORR + crossover) NEVER exceeds max transport supply J_O2,max * A_c
      const maxO2SupplyMolPerS =
        (outputs.cathodeLimitingCurrentDensityApm2 /
          (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY)) *
        cfg.cathodeAreaM2;
      expect(outputs.oxygenOrrFluxMolPerS + outputs.oxygenCrossoverFluxMolPerS).toBeLessThanOrEqual(
        maxO2SupplyMolPerS * (1 + 1e-12)
      );

      // Aerobic + anaerobic partition equals total biological COD uptake exactly (zero double-counting)
      const rCodTotalKgPerS = outputs.codUptakeRateKgPerM3S * cfg.anodeVolumeM3;
      expect(outputs.aerobicCodSinkKgPerS + outputs.anaerobicCodAvailableKgPerS).toBeCloseTo(
        rCodTotalKgPerS,
        15
      );

      // Closed Pathway 1 electron + growth closure (SCI-07):
      // CE_inst + Y_inst <= 1 strictly (with Y_net = Y_e * growthHeadroom <= biomassYield), and CE_inst <= effectiveCeCeiling <= 1
      expect(outputs.instantaneousCe + outputs.instantaneousYieldFraction).toBeLessThanOrEqual(
        1 + 1e-12
      );
      expect(outputs.effectiveCeCeiling).toBeLessThanOrEqual(1 + 1e-12);
      expect(outputs.instantaneousCe).toBeLessThanOrEqual(outputs.effectiveCeCeiling + 1e-9);
      expect(outputs.instantaneousCe).toBeLessThanOrEqual(1);
      // Strict Pathway 1 closure: codFluxFaradaic + codFluxBiofilmGrowth === codFluxElectrogenic
      expect(outputs.codFluxFaradaicKgPerS + outputs.codFluxBiofilmGrowthKgPerS).toBeCloseTo(
        outputs.codFluxElectrogenicKgPerS,
        15
      );

      // Voltage closure in 'ok' regime (< 1e-9 V)
      if (outputs.solverStatus === 'ok') {
        expect(Math.abs(refSnap.voltageBalanceResidualV)).toBeLessThan(1e-9);
      }

      // 10-day time integration COD mass conservation (< 1e-12 kg) and CE <= 100%
      const st10 = stepSimulation(createInitialState(cfg), cfg, 10 * 86400);
      const snap10 = buildSnapshot(st10, cfg, 'experiment');
      expect(Math.abs(snap10.massBalanceResidualKg)).toBeLessThan(1e-12);
      expect(snap10.coulombicEfficiency).toBeGreaterThanOrEqual(0);
      expect(snap10.coulombicEfficiency).toBeLessThanOrEqual(1);
    }
  });
});

describe('Issue #5 — Schema v0.4.0 Migration, OCV Infinity, L0 Independence & H-Cell Regression', () => {
  it('migrates legacy v0.2.0 and v0.3.0 electrodeAreaM2 manifests cleanly to v0.4.0 and round-trips unequal areas, overrides & OCV Infinity', () => {
    // Legacy v0.2.0 manifest with only electrodeAreaM2 (no anodeAreaM2/cathodeAreaM2/gdlId/catalystLoadingMgPerCm2)
    const legacyV02 = JSON.stringify({
      schemaVersion: '0.2.0',
      exportedAt: '2026-12-10T00:00:00Z',
      config: {
        schemaVersion: '0.2.0',
        topology: 'air-cathode-mfc',
        fidelity: 'L1',
        seed: 42,
        provenance: 'illustrative',
        anodeMaterialId: 'carbon-felt',
        cathodeMaterialId: 'pt-c',
        surfaceTreatmentId: 'none',
        membraneMaterialId: 'membraneless',
        microbeId: 'geobacter_sulfurreducens_pca',
        geometry: { shape: 'rectangular', widthM: 0.075, heightM: 0.075, depthM: 0.055 },
        externalResistanceOhm: 150,
        anodeVolumeM3: 0.000309375,
        electrodeAreaM2: 0.0036, // 36 cm² legacy shared area
        electrodeSpacingM: 0.02,
        electrolyteConductivitySPerM: 0.8,
        deriveInternalResistance: true,
        temperatureK: 298.15,
        ph: 7.0,
        flowRateM3PerS: 0,
        initialCodKgPerM3: 1.0,
        influentCodKgPerM3: 1.0,
        initialBiomassKgPerM3: 0.25,
        openCircuitVoltageV: 0.76,
        internalResistanceOhm: 25,
        maxUptakeRatePerS: 1.6e-5,
        halfSaturationCodKgPerM3: 0.12,
        biomassYield: 0.18,
        biomassDecayRatePerS: 3.5e-7,
        maxBiomassKgPerM3: 0.65,
        effectiveCoulombicFraction: 0.65,
        exchangeCurrentDensityApm2: 0.08,
        limitingCurrentDensityApm2: 6.0,
      },
    });
    const resV02 = parseImportedManifestConfig(legacyV02, DUAL_CHAMBER_HCELL_PRESET);
    expect(resV02.ok).toBe(true);
    expect(resV02.config?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(resV02.config?.anodeAreaM2).toBeCloseTo(0.0036, 12);
    expect(resV02.config?.cathodeAreaM2).toBeCloseTo(0.0036, 12);
    expect(resV02.config?.gdlId).toBe('ptfe-4dl');
    expect(resV02.config?.catalystLoadingMgPerCm2).toBe(0.5);

    // v0.4.0 round-trip with unequal areas, researchOverrides, and OCV Infinity
    const customV04: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeAreaM2: 0.004,
      cathodeAreaM2: 0.0012,
      gdlId: 'ptfe-6dl',
      catalystLoadingMgPerCm2: 0.25,
      airSideRelativeHumidity: 0.75,
      airSideOxygenMoleFraction: 0.35,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
      researchOverrides: [
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 18,
          unit: 'Ω',
          validRange: [0, 200],
          status: 'illustrative',
          source: 'custom test',
        },
      ],
    };
    const snap = buildSnapshot(createDevelopedReferenceState(customV04), customV04, 'reference');
    const manifest: ExperimentManifest = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00Z',
      kind: 'reference',
      config: customV04,
      catalogProvenance: buildManifestCatalogProvenance(customV04),
      parameterOverrides: customV04.researchOverrides,
      latestSnapshot: snap,
    };
    expect(manifest.catalogProvenance?.gdl.id).toBe('ptfe-6dl');

    const raw = serializeSimulationJson(manifest, 2);
    const imported = parseImportedManifestConfig(raw, DUAL_CHAMBER_HCELL_PRESET);
    expect(imported.ok).toBe(true);
    expect(imported.config?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(imported.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(imported.config?.anodeAreaM2).toBeCloseTo(0.004, 12);
    expect(imported.config?.cathodeAreaM2).toBeCloseTo(0.0012, 12);
    expect(imported.config?.gdlId).toBe('ptfe-6dl');
    expect(imported.config?.catalystLoadingMgPerCm2).toBe(0.25);
    expect(imported.config?.researchOverrides?.length).toBe(1);
    expect(imported.config?.researchOverrides?.[0].overrideValue).toBe(18);
  });

  it('keeps L0 100% independent of cathode formulation, loading, GDL, cathodeAreaM2, air conditions, and researchOverrides', () => {
    const l0Base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0',
      internalResistanceOhm: 80,
      externalResistanceOhm: 80,
    };
    const l0Alt: SimulationConfig = {
      ...l0Base,
      cathodeMaterialId: 'stainless-cathode',
      catalystLoadingMgPerCm2: 0,
      gdlId: 'ptfe-8dl',
      cathodeAreaM2: 0.0005,
      airSideRelativeHumidity: 0.95,
      airSideOxygenMoleFraction: 0.08,
      researchOverrides: [
        {
          parameterPath: 'gdl.waterSaturation',
          overrideValue: 0.9,
          unit: '1',
          validRange: [0, 0.95],
          status: 'illustrative',
          source: 'L0 invariance test',
        },
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 90,
          unit: 'Ω',
          validRange: [0, 200],
          status: 'illustrative',
          source: 'L0 invariance test',
        },
      ],
    };

    const refSnap = buildSnapshot(createInitialState(l0Base), l0Base, 'reference');
    const altSnap = buildSnapshot(createInitialState(l0Alt), l0Alt, 'reference');
    expect(altSnap.outputs.voltageV).toBeCloseTo(refSnap.outputs.voltageV, 12);
    expect(altSnap.outputs.currentA).toBeCloseTo(refSnap.outputs.currentA, 12);
    expect(altSnap.outputs.powerW).toBeCloseTo(refSnap.outputs.powerW, 12);
    expect(altSnap.powerDensityMWPerM2).toBeCloseTo(refSnap.powerDensityMWPerM2, 12);
    expect(altSnap.cathodeTafelSlopeMvPerDec).toBe(0);
    expect(altSnap.cathodeLimitingCurrentDensityApm2).toBe(0);
    expect(altSnap.warnings).toEqual([]);
  });

  it('preserves Dual-Chamber H-Cell physics, separator permeability ordering, and active GDL/preset metadata contracts', () => {
    // No GDL or CathodeAssemblyPreset carries catalogueMetadataOnlyInL1 anymore
    for (const gdl of GDL_CATALOG) {
      expect('catalogueMetadataOnlyInL1' in gdl).toBe(false);
    }
    for (const preset of CATHODE_ASSEMBLY_PRESETS) {
      expect('catalogueMetadataOnlyInL1' in preset).toBe(false);
    }

    // H-Cell separator O2 crossover ordering: ultrex-cmi7000 < nafion-117 < ceramic-terracotta
    const ultrex = buildSnapshot(
      createDevelopedReferenceState({ ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'ultrex-cmi7000' }),
      { ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'ultrex-cmi7000' },
      'reference'
    );
    const nafion = buildSnapshot(
      createDevelopedReferenceState({ ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'nafion-117' }),
      { ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'nafion-117' },
      'reference'
    );
    const ceramic = buildSnapshot(
      createDevelopedReferenceState({ ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'ceramic-terracotta' }),
      { ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'ceramic-terracotta' },
      'reference'
    );

    expect(ultrex.oxygenCrossoverFluxMolPerS).toBeLessThan(nafion.oxygenCrossoverFluxMolPerS);
    expect(nafion.oxygenCrossoverFluxMolPerS).toBeLessThan(ceramic.oxygenCrossoverFluxMolPerS);

    // Invalid configs cleanly rejected
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, gdlId: 'nonexistent-gdl' }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, cathodeAreaM2: 0 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, airSideRelativeHumidity: 1.5 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, airSideOxygenMoleFraction: 0 }).valid).toBe(false);
    expect(validateConfig({ ...AIR_CATHODE_MFC_PRESET, catalystLoadingMgPerCm2: -0.2 }).valid).toBe(false);

    // Topology-GDL compatibility strictly enforced (prevents 10x H-Cell j_lim inflation or invalid Air GDL)
    const hcellAirGdl = validateConfig({ ...DUAL_CHAMBER_HCELL_PRESET, gdlId: 'ptfe-4dl' });
    expect(hcellAirGdl.valid).toBe(false);
    expect(hcellAirGdl.errors.join(' ')).toContain('incompatible');

    const airSubmergedGdl = validateConfig({
      ...AIR_CATHODE_MFC_PRESET,
      gdlId: 'submerged-aqueous',
    });
    expect(airSubmergedGdl.valid).toBe(false);
    expect(airSubmergedGdl.errors.join(' ')).toContain('incompatible');

    // Non-object / null researchOverrides entries must fail validation cleanly without throwing TypeError
    const nullOverrideCfg = {
      ...AIR_CATHODE_MFC_PRESET,
      researchOverrides: [null as unknown as NonNullable<SimulationConfig['researchOverrides']>[number]],
    };
    expect(() => validateConfig(nullOverrideCfg)).not.toThrow();
    expect(validateConfig(nullOverrideCfg).valid).toBe(false);
  });

  it('closes exact O(1) supply fixed point under flooded supply-limited conditions with zero CE/current violation', () => {
    // Exact repro from science verification: flooded GDL (k_cross == k_ORR -> L = f_an,e ~ 0.72) + low COD/biomass
    for (const sw of [0.75, 0.8, 0.85, 0.92, 0.95]) {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        initialCodKgPerM3: 0.15,
        influentCodKgPerM3: 0.15,
        initialBiomassKgPerM3: 0.03,
        externalResistanceOhm: 10,
        researchOverrides: [
          {
            parameterPath: 'gdl.waterSaturation',
            overrideValue: sw,
            unit: '1',
            validRange: [0, 0.98],
            status: 'illustrative',
            source: 'flooded supply fixed-point regression',
          },
        ],
      };
      const snap = buildSnapshot(createInitialState(cfg), cfg, 'reference');
      expect(snap.outputs.currentA).toBeLessThanOrEqual(snap.outputs.electronSupplyBoundA + 1e-15);
      expect(snap.outputs.instantaneousCe).toBeLessThanOrEqual(snap.outputs.effectiveCeCeiling + 1e-15);
      if (sw === 0.8) {
        expect(snap.outputs.solverStatus).toBe('supply_limited');
        expect(Math.abs(snap.outputs.currentA - snap.outputs.electronSupplyBoundA)).toBeLessThan(1e-14);
      }
    }

    // Severely O2-inhibited low-biomass/low-COD regime closes exact supply fixed point without violating ceiling,
    // and truly zero supply (depleted COD or incompatible glucose donor) yields exact I = 0
    const lowBioCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      initialCodKgPerM3: 0.01,
      influentCodKgPerM3: 0.01,
      initialBiomassKgPerM3: 0.005,
      externalResistanceOhm: 10,
      gdlId: 'ptfe-0dl',
    };
    const lowBioSnap = buildSnapshot(createInitialState(lowBioCfg), lowBioCfg, 'reference');
    expect(lowBioSnap.outputs.solverStatus).toBe('supply_limited');
    expect(lowBioSnap.outputs.currentA).toBeLessThanOrEqual(
      lowBioSnap.outputs.electronSupplyBoundA + 1e-15
    );
    expect(lowBioSnap.outputs.oxygenInhibitionFactor).toBeLessThan(0.65);

    const zeroNetCfg: SimulationConfig = {
      ...lowBioCfg,
      substrateType: 'glucose', // Geobacter has 0% direct glucose compatibility -> exact 0 supply
    };
    const zeroSnap = buildSnapshot(createInitialState(zeroNetCfg), zeroNetCfg, 'reference');
    expect(zeroSnap.outputs.currentA).toBe(0);
    expect(zeroSnap.outputs.electronSupplyBoundA).toBe(0);
    expect(zeroSnap.outputs.instantaneousCe).toBe(0);
    expect(zeroSnap.outputs.solverStatus).toBe('supply_limited');
  });

  it('does not leak active session researchOverrides or cathodeAssemblyPresetId into clean imported manifests', () => {
    const activeSessionWithOverrides: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      cathodeAssemblyPresetId: 'air-ptc-05-4dl',
      researchOverrides: [
        {
          parameterPath: 'gdl.waterSaturation',
          overrideValue: 0.85,
          unit: '1',
          validRange: [0, 0.98],
          status: 'illustrative',
          source: 'active session flooded test',
        },
      ],
    };

    // Clean v0.4.0 manifest with NO overrides and NO cathodeAssemblyPresetId
    const cleanV04 = serializeSimulationJson({
      schemaVersion: '0.4.0',
      config: {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        cathodeAssemblyPresetId: undefined,
        researchOverrides: undefined,
        externalResistanceOhm: 220,
      },
    });
    const resCleanV04 = parseImportedManifestConfig(cleanV04, activeSessionWithOverrides);
    expect(resCleanV04.ok).toBe(true);
    expect(resCleanV04.config?.researchOverrides).toBeUndefined();
    expect(resCleanV04.config?.cathodeAssemblyPresetId).toBeUndefined();
    expect(resCleanV04.config?.externalResistanceOhm).toBe(220);

    // Clean legacy v0.3.0 manifest imported while session has active overrides
    const cleanV03 = JSON.stringify({
      schemaVersion: '0.3.0',
      config: {
        schemaVersion: '0.3.0',
        topology: 'dual-chamber-hcell',
        electrodeAreaM2: 0.002,
        externalResistanceOhm: 300,
      },
    });
    const resCleanV03 = parseImportedManifestConfig(cleanV03, activeSessionWithOverrides);
    expect(resCleanV03.ok).toBe(true);
    expect(resCleanV03.config?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(resCleanV03.config?.gdlId).toBe('submerged-aqueous');
    expect(resCleanV03.config?.researchOverrides).toBeUndefined();
    expect(resCleanV03.config?.cathodeAssemblyPresetId).toBeUndefined();
  });

  it('Issue #61 regression: provides built-in bare carbon felt cathode, cross-role standard bare cathodes, topology/toxicity restrictions, zero BET/anode-kinetic coupling, and L0 independence', () => {
    // 1. Dedicated built-in bare carbon felt cathode + H-Cell assembly preset
    expect(hasCathodeMaterial('bare-carbon-felt')).toBe(true);
    const feltCathode = getCathodeMaterial('bare-carbon-felt');
    const feltAnode = getAnodeMaterial('carbon-felt');
    expect(feltCathode.id).toBe('bare-carbon-felt');
    expect(feltCathode.isBareElectrode).toBe(true);
    expect(feltCathode.sharedMaterialId).toBe('carbon-felt');
    expect(feltCathode.referenceLoadingMgPerCm2.value).toBeNull();
    expect(feltCathode.referenceLoadingMgPerCm2.status).toBe('unknown');
    expect(feltCathode.validLoadingRangeMgPerCm2).toBeNull();
    expect(feltCathode.ecsaM2PerG.status).toBe('unknown');
    expect(feltCathode.orrElectronPathway).toBe(2);
    expect(feltCathode.exchangeCurrentDensityApm2.status).toBe('illustrative');
    expect(feltCathode.reference).toContain('10.1016/j.jelechem.2016.12.045');
    expect(feltCathode.reference).toContain('10.3390/en16104238');

    // Never copies anode kinetics into cathode!
    expect(feltCathode.exchangeCurrentDensityApm2.value).not.toBe(
      feltAnode.exchangeCurrentDensityApm2.value
    );
    expect(feltCathode.transferCoefficientAlpha.value).not.toBe(
      feltAnode.transferCoefficientAlpha.value
    );

    const hcellFeltPreset = getCathodeAssemblyPreset('hcell-bare-carbon-felt-submerged');
    expect(hcellFeltPreset.catalystFormulationId).toBe('bare-carbon-felt');
    expect(hcellFeltPreset.catalystLoadingMgPerCm2).toBeNull();
    expect(hcellFeltPreset.gdlId).toBe('submerged-aqueous');

    // 2. Carbon felt on BOTH anode and cathode simultaneously in submerged H-Cell without custom inputs
    const dualFeltHCell: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      cathodeAssemblyPresetId: 'hcell-bare-carbon-felt-submerged',
      cathodeMaterialId: 'bare-carbon-felt',
      catalystLoadingMgPerCm2: null,
      gdlId: 'submerged-aqueous',
    };
    expect(validateConfig(dualFeltHCell).valid).toBe(true);
    const feltSnap = buildSnapshot(
      createDevelopedReferenceState(dualFeltHCell),
      dualFeltHCell,
      'reference'
    );
    expect(feltSnap.outputs.solverStatus).toBe('ok');
    expect(feltSnap.powerDensityMWPerM2).toBeGreaterThan(0);
    expect(Math.abs(feltSnap.voltageBalanceResidualV)).toBeLessThan(1e-6);

    // 3. Matched H-Cell comparison across bare felt, bare cloth, stainless mesh, and Pt/C
    for (const cathodeId of ['bare-carbon-felt', 'plain-carbon', 'stainless-cathode', 'pt-c'] as const) {
      const rec = getCathodeMaterial(cathodeId);
      const cmpCfg: SimulationConfig = {
        ...dualFeltHCell,
        cathodeAssemblyPresetId: null,
        cathodeMaterialId: cathodeId,
        catalystLoadingMgPerCm2: rec.referenceLoadingMgPerCm2.value,
      };
      expect(validateConfig(cmpCfg).valid).toBe(true);
      const snap = buildSnapshot(createDevelopedReferenceState(cmpCfg), cmpCfg, 'reference');
      expect(snap.outputs.solverStatus).toBe('ok');
      expect(snap.powerDensityMWPerM2).toBeGreaterThan(0);
      expect(Math.abs(snap.voltageBalanceResidualV)).toBeLessThan(1e-6);
    }

    // 4. All 7 new ready-to-use cross-role bare cathodes have null loading & realistic Tafel slopes
    for (const id of [
      'bare-carbon-felt',
      'bare-carbon-paper',
      'bare-graphite-plate',
      'bare-graphite-brush',
      'bare-carbon-foam',
      'bare-biochar-cathode',
      'bare-nickel-foam',
    ]) {
      expect(hasCathodeMaterial(id), `missing bare cathode ${id}`).toBe(true);
      const rec = getCathodeMaterial(id);
      expect(rec.id).toBe(id);
      expect(rec.isBareElectrode).toBe(true);
      expect(rec.referenceLoadingMgPerCm2.value).toBeNull();
      expect(rec.validLoadingRangeMgPerCm2).toBeNull();
      expect(rec.ecsaM2PerG.value).toBeNull();
      expect(rec.exchangeCurrentDensityApm2.status).toBe('illustrative');
      expect(findSharedMaterialByRoleCatalogId('cathode', id)).not.toBeNull();
    }

    // 5. Zero BET-to-activity shortcut on bare biochar cathode (350 m²/g BET stays slower than Pt/C)
    const biocharCathodeCfg: SimulationConfig = {
      ...dualFeltHCell,
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: 'bare-biochar-cathode',
      catalystLoadingMgPerCm2: null,
    };
    const ptcHCellCfg: SimulationConfig = {
      ...dualFeltHCell,
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: 'pt-c',
      catalystLoadingMgPerCm2: 0.5,
    };
    const biocharOut = evaluateCircuit(createDevelopedReferenceState(biocharCathodeCfg), biocharCathodeCfg);
    const ptcOut = evaluateCircuit(createDevelopedReferenceState(ptcHCellCfg), ptcHCellCfg);
    expect(biocharOut.cathodeActivationLossV).toBeGreaterThan(ptcOut.cathodeActivationLossV);

    // 6. Topology, toxicity, and structural restrictions honestly filtered & disclosed
    expect(getCathodeTopologySupport('bare-carbon-felt', 'dual-chamber-hcell').supported).toBe(true);
    const feltAirSupport = getCathodeTopologySupport('bare-carbon-felt', 'air-cathode-mfc');
    expect(feltAirSupport.supported).toBe(true);
    expect(feltAirSupport.caveat).toContain('10.3390/en16104238');

    for (const hcellOnlyId of ['bare-graphite-plate', 'bare-graphite-brush', 'bare-carbon-foam', 'copper-cathode']) {
      expect(getCathodeTopologySupport(hcellOnlyId, 'dual-chamber-hcell').supported).toBe(true);
      expect(getCathodeTopologySupport(hcellOnlyId, 'air-cathode-mfc').supported).toBe(false);
    }
    const airCathodes = getCathodesForTopology('air-cathode-mfc').map((c) => c.id);
    expect(airCathodes).toContain('bare-carbon-felt');
    expect(airCathodes).not.toContain('bare-graphite-plate');
    expect(airCathodes).not.toContain('copper-cathode');

    // Copper is explicitly unsupported as an anode (Cu2+ biofilm cytotoxicity)
    const cuAnodeAir = getRoleCompatibilityAssessment('copper', 'anode', 'air-cathode-mfc');
    const cuAnodeHcell = getRoleCompatibilityAssessment('copper', 'anode', 'dual-chamber-hcell');
    expect(cuAnodeAir?.selectable).toBe(false);
    expect(cuAnodeAir?.availability).toBe('unsupported');
    expect(cuAnodeAir?.reason).toMatch(/cytotoxic|Cu²⁺/i);
    expect(cuAnodeHcell?.selectable).toBe(false);

    // Oxygen-sensitive MXene is explicitly unsupported as an aerobic cathode
    const mxeneCathode = getRoleCompatibilityAssessment('mxene-tic', 'cathode', 'dual-chamber-hcell');
    expect(mxeneCathode?.selectable).toBe(false);
    expect(mxeneCathode?.availability).toBe('unsupported');
    expect(mxeneCathode?.reason).toMatch(/oxidiz|TiO₂/i);

    // Selectable role list includes carbon-felt in BOTH roles without manual parameters
    expect(
      getSelectableRoleMaterials('anode', 'dual-chamber-hcell').some(
        (m) => m.sharedMaterialId === 'carbon-felt' && m.catalogId === 'carbon-felt'
      )
    ).toBe(true);
    expect(
      getSelectableRoleMaterials('cathode', 'dual-chamber-hcell').some(
        (m) => m.sharedMaterialId === 'carbon-felt' && m.catalogId === 'bare-carbon-felt' && m.isBareElectrode
      )
    ).toBe(true);

    // 7. L0 stays 100% independent of bare-carbon-felt vs pt-c vs bare-biochar-cathode
    const l0Felt: SimulationConfig = { ...dualFeltHCell, fidelity: 'L0', internalResistanceOhm: 80, externalResistanceOhm: 80 };
    const l0Pt: SimulationConfig = { ...ptcHCellCfg, fidelity: 'L0', internalResistanceOhm: 80, externalResistanceOhm: 80 };
    expect(evaluateCircuit(createInitialState(l0Felt), l0Felt).powerW).toBeCloseTo(
      evaluateCircuit(createInitialState(l0Pt), l0Pt).powerW,
      12
    );
  });
});
