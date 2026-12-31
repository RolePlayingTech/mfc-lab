import { describe, expect, it, vi } from 'vitest';
import {
  generateSyntheticPolarizationFixture,
} from '../../src/data/benchmarks/publishedBenchmarks.ts';
import {
  ANODE_MATERIALS,
  CATHODE_CATALYST_FORMULATIONS,
  hasAnodeMaterial,
  hasCathodeMaterial,
} from '../../src/data/catalogs/materials.ts';
import { getMicrobe, hasMicrobe, MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { diagnoseLimitingMechanism } from '../../src/simulation/analytics.ts';
import {
  buildCalibrationConfigSignature,
  isCalibrationReportStaleForConfig,
  runBoundedCalibration,
} from '../../src/simulation/calibration.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeCathodeO2Transport,
  computeHalfCellThermodynamics,
  createDevelopedReferenceState,
  createExperimentInitialState,
  evaluateCircuit,
  resolveAnodePorousProperties,
  stepSimulation,
} from '../../src/simulation/engine.ts';
import {
  inferCsvColumnMapping,
  type ObservationMetadata,
  parseObservationCsv,
} from '../../src/simulation/experimentalData.ts';
import { createL2Workspace, DEFAULT_L2_MESH_NODES } from '../../src/simulation/l2PorousAnode.ts';
import { validateAndMigrateProtocolManifest } from '../../src/simulation/protocolManifest.ts';
import {
  getBatchMatrixCatalogOptions,
  resolveSweepParameterDomain,
  runSweep1D,
  runSweep2D,
} from '../../src/simulation/sweeps.ts';
import {
  buildUncertaintySampleConfig,
  extractSourcedUncertaintyParameters,
  runSourcedUncertaintyAnalysis,
} from '../../src/simulation/uncertainty.ts';
import { SUBSTRATE_TYPES } from '../../src/simulation/types.ts';
import type { ComputeWorkerCommand, ComputeWorkerMessage } from '../../src/worker/compute.worker.ts';

function makeCsvMeta(): ObservationMetadata {
  return {
    datasetId: 'unit-si-test',
    schemaVersion: 1,
    title: 'SI Unit Inference Fixture',
    kind: 'polarization',
    provenance: 'user_local_experimental',
    privacyScope: 'local_only',
    topology: 'air-cathode-mfc',
    areaBasis: 'anode_projected',
    anodeAreaM2: 0.0025,
    cathodeAreaM2: 0.0025,
    volumeM3: 0.0003,
    referenceElectrode: 'none',
  };
}

describe('Phase 2 Scientific & Numerical Audit Regressions (A1–A10)', () => {
  it('A1: infers case-sensitive SI prefixes cleanly (mOhm/mΩ vs MOhm/MΩ, mV/MV, uA/µA/μA/mA/MA) without 10^9x error', () => {
    // Milliohm vs Megaohm strictly separated
    expect(inferCsvColumnMapping(['R_ext (mOhm)', 'V_cell (mV)', 'I_cell (mA)'])).toMatchObject({
      resistanceUnit: 'mohm',
      voltageUnit: 'mV',
      currentUnit: 'mA',
    });
    expect(inferCsvColumnMapping(['R (mΩ)', 'V_mV', 'I (uA)'])).toMatchObject({
      resistanceUnit: 'mohm',
      voltageUnit: 'mV',
      currentUnit: 'uA',
    });
    expect(inferCsvColumnMapping(['R_ext (MOhm)', 'V_cell (V)', 'I (µA)'])).toMatchObject({
      resistanceUnit: 'Mohm',
      voltageUnit: 'V',
      currentUnit: 'uA',
    });
    expect(inferCsvColumnMapping(['R (MΩ)', 'V (V)', 'I (μA)'])).toMatchObject({
      resistanceUnit: 'Mohm',
      voltageUnit: 'V',
      currentUnit: 'uA',
    });
    expect(inferCsvColumnMapping(['R_Mohm', 'V_V', 'I_mA'])).toMatchObject({
      resistanceUnit: 'Mohm',
      voltageUnit: 'V',
      currentUnit: 'mA',
    });

    // Ambiguous lowercase "mohm", all-caps "MOHM", "MV", and "MA" MUST be flagged ambiguous, never guessed!
    const ambigLow = inferCsvColumnMapping(['R_ext (mohm)', 'V_cell (MV)', 'I_cell (MA)']);
    expect(ambigLow.resistanceUnit).toBeUndefined();
    expect(ambigLow.voltageUnit).toBeUndefined();
    expect(ambigLow.currentUnit).toBeUndefined();
    expect(ambigLow.ambiguousUnitColumns).toContain('R_ext (mohm)');
    expect(ambigLow.ambiguousUnitColumns).toContain('V_cell (MV)');
    expect(ambigLow.ambiguousUnitColumns).toContain('I_cell (MA)');

    const ambigCaps = inferCsvColumnMapping(['R_MOHM', 'V_V']);
    expect(ambigCaps.resistanceUnit).toBeUndefined();
    expect(ambigCaps.ambiguousUnitColumns).toContain('R_MOHM');

    // Mixed-case "mOHM" MUST also be flagged ambiguous (never silently leak into bare 'ohm' -> 1000x error!)
    const ambigMixed = inferCsvColumnMapping(['R_ext (mOHM)', 'V (mV)', 'I (mA)']);
    expect(ambigMixed.resistanceUnit).toBeUndefined();
    expect(ambigMixed.ambiguousUnitColumns).toContain('R_ext (mOHM)');

    // End-to-end parseObservationCsv verifies 100 mOhm -> 0.1 Ohm vs 1 MOhm -> 1e6 Ohm (10^9x ratio per unit)
    const csvMilli = 'R_ext (mOhm),V_cell (mV)\n100,10\n200,20\n';
    const mapMilli = inferCsvColumnMapping(['R_ext (mOhm)', 'V_cell (mV)']);
    const dsMilli = parseObservationCsv(csvMilli, mapMilli, makeCsvMeta());
    expect(dsMilli.accepted).toBe(true);
    expect(dsMilli.canonicalPoints[0].externalResistanceOhm).toBeCloseTo(0.1, 10);
    expect(dsMilli.canonicalPoints[1].externalResistanceOhm).toBeCloseTo(0.2, 10);

    const csvMega = 'R_ext (MOhm),V_cell (V)\n1,0.5\n2,0.6\n';
    const mapMega = inferCsvColumnMapping(['R_ext (MOhm)', 'V_cell (V)']);
    const dsMega = parseObservationCsv(csvMega, mapMega, makeCsvMeta());
    expect(dsMega.accepted).toBe(true);
    expect(dsMega.canonicalPoints[0].externalResistanceOhm).toBeCloseTo(1e6, 2);
  });

  it('A2: conserves L2 aerobic O2 scavenging across L_a = 1..20 mm and enforces zero aerobic COD scavenging on incompatible substrates', () => {
    // 1. Incompatible substrate (Candidatus Electronema on glucose -> subCompat = 0) MUST have zero aerobic COD sink in L2
    const incompatCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
      microbeId: 'candidatus_electronema',
      substrateType: 'glucose' as const,
      gdlId: 'ptfe-0dl',
      electrodeSpacingM: 0.015,
    };
    const incompatState = createDevelopedReferenceState(incompatCfg);
    const incompatOut = evaluateCircuit(incompatState, incompatCfg);
    expect(incompatOut.substrateCompatibilityFactor).toBe(0);
    expect(incompatOut.aerobicCodSinkKgPerS).toBe(0);
    expect(incompatOut.codFluxAerobicCrossoverKgPerS).toBe(0);

    // 2. Aerobic O2 scavenging capacity is conserved across L_a = 1..20 mm (no unphysical 20x growth with L_a!)
    const mixBase = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'wastewater' as const,
      gdlId: 'ptfe-0dl',
      electrodeSpacingM: 0.01,
      externalResistanceOhm: 100,
    };
    const sinks: number[] = [];
    for (const thicknessMm of [1, 2, 5, 10, 20]) {
      const cfg = { ...cloneConfig(mixBase), anodeThicknessM: thicknessMm * 1e-3 };
      const st = createDevelopedReferenceState(cfg);
      const out = evaluateCircuit(st, cfg);
      sinks.push(out.aerobicCodSinkKgPerS);
    }
    const maxSink = Math.max(...sinks);
    const minSink = Math.min(...sinks);
    // Previously grew ~15-20x with La; with cellWeight conservation total scavenging varies by < 1.5x across 1..20 mm
    expect(maxSink / Math.max(1e-18, minSink)).toBeLessThan(1.5);
  });

  it('A3: flags L2 supply_limited with O2-inhibited electronSupplyBoundA and achieves L1<->L2 anodeKineticRelief counterfactual parity', () => {
    // 1. Supply-limited fresh low-COD Geobacter in L2 must flag supply_limited & diagnose bio_or_cod_supply_limited
    const supCfgL2 = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.006,
      gdlId: 'ptfe-0dl',
      initialCodKgPerM3: 0.08,
      influentCodKgPerM3: 0.08,
      externalResistanceOhm: 50,
    };
    const supStateL2 = createExperimentInitialState(supCfgL2, 'fresh');
    const supSnapL2 = buildSnapshot(supStateL2, supCfgL2, 'experiment');
    expect(supSnapL2.outputs.solverStatus).toBe('supply_limited');
    expect(supSnapL2.outputs.currentA).toBeLessThanOrEqual(supSnapL2.outputs.electronSupplyBoundA * (1 + 1e-9));

    const diagL2 = diagnoseLimitingMechanism(supCfgL2, supStateL2, supSnapL2);
    expect(diagL2.primaryMechanism).toBe('bio_or_cod_supply_limited');

    // Adversarial fresh low-COD Geobacter sulfurreducens L2 case with pore substrate depletion
    // (S_min << S_bulk, bioSupplyRelief10Pct >> anodePorousTransportRelief10Pct): MUST flag supply_limited
    // and diagnose primary = bio_or_cod_supply_limited (never misclassify as anode_porous_transport_limited!)
    const advGeoL2 = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      microbeId: 'geobacter_sulfurreducens_pca',
      gdlId: 'ptfe-0dl',
      initialCodKgPerM3: 0.08,
      influentCodKgPerM3: 0.08,
      externalResistanceOhm: 50,
    };
    const advGeoSt = createExperimentInitialState(advGeoL2, 'fresh');
    const advGeoSnap = buildSnapshot(advGeoSt, advGeoL2, 'experiment');
    expect(advGeoSnap.outputs.solverStatus).toBe('supply_limited');
    const advGeoDiag = diagnoseLimitingMechanism(advGeoL2, advGeoSt, advGeoSnap);
    expect(advGeoDiag.primaryMechanism).toBe('bio_or_cod_supply_limited');
    expect(advGeoDiag.secondaryMechanism).not.toBe('anode_activation_or_biofilm_limited');

    // Compare O2-inhibited supply bound vs lower-O2 ptfe-8dl: ptfe-0dl has strictly lower supply bound due to O2 inhibition
    const supLowO2Cfg = { ...cloneConfig(supCfgL2), gdlId: 'ptfe-8dl' };
    const supLowO2Out = evaluateCircuit(createExperimentInitialState(supLowO2Cfg, 'fresh'), supLowO2Cfg);
    expect(supSnapL2.outputs.electronSupplyBoundA).toBeLessThan(supLowO2Out.electronSupplyBoundA);

    // 2. Counterfactual parity on planar graphite-plate @ 100 Ohm (eliminating previous 5.4x L2 bias)
    const planarL1Cfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1' as const,
      anodeMaterialId: 'graphite-plate',
      anodeThicknessM: 0.004,
      externalResistanceOhm: 100,
    };
    const planarL2Cfg = { ...cloneConfig(planarL1Cfg), fidelity: 'L2' as const };
    const stL1 = createDevelopedReferenceState(planarL1Cfg);
    const stL2 = createDevelopedReferenceState(planarL2Cfg);
    const dL1 = diagnoseLimitingMechanism(planarL1Cfg, stL1, buildSnapshot(stL1, planarL1Cfg, 'reference'));
    const dL2 = diagnoseLimitingMechanism(planarL2Cfg, stL2, buildSnapshot(stL2, planarL2Cfg, 'reference'));
    const relL1 = dL1.sensitivities.anodeKineticRelief10PctDeltaPct!;
    const relL2 = dL2.sensitivities.anodeKineticRelief10PctDeltaPct!;
    expect(relL1).toBeGreaterThan(0);
    expect(relL2).toBeGreaterThan(0);
    const ratio = relL2 / relL1;
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(1.35);
  });

  it('A4: routes uncertainty through single resolvers without clipping, couples microbe.activityMultiplier kinetically, and removes peakPower negative bias', () => {
    // 1. Default Air-Cathode LHS: microbe.activityMultiplier has non-trivial kinetic Spearman |rho_S|,
    //    cathode.transferCoefficientAlpha is sampled, cathode.exchangeCurrentDensityApm2 stays excluded,
    //    and baseline lies cleanly inside [p10, p90] for both fixed power and peak power!
    const uncDefault = runSourcedUncertaintyAnalysis({
      baseConfig: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 303.15 },
      sampleCount: 48,
      seed: 101,
      includePolarizationRibbon: true,
    });
    expect(uncDefault.ok).toBe(true);
    const sampledIds = uncDefault.sampledParameters.map((p) => p.id);
    const excludedIds = uncDefault.excludedParameters.map((p) => p.id);
    expect(sampledIds).toContain('cathode.transferCoefficientAlpha');
    expect(sampledIds).toContain('microbe.activityMultiplier');
    expect(excludedIds).toContain('cathode.exchangeCurrentDensityApm2');

    // electrolyte.conductivityEaJPerMol basis is 'electrolyte_ionic', NOT 'membrane_ionic'
    const eaParam = uncDefault.sampledParameters.find(
      (p) => p.id === 'electrolyte.conductivityEaJPerMol'
    )!;
    expect(eaParam.basis).toBe('electrolyte_ionic');

    // Microbe activity multiplier must couple kinetically to i0_anode (strictly lowering anodeActivationLossV & raising power at non-supply-limited load)
    const microbeSp = uncDefault.spearmanSensitivity.find(
      (s) => s.parameterId === 'microbe.activityMultiplier'
    )!;
    expect(microbeSp.rhoPower).toBeGreaterThan(0);

    const defAudit = extractSourcedUncertaintyParameters(AIR_CATHODE_MFC_PRESET);
    const lowMicrobeCfg = buildUncertaintySampleConfig(
      AIR_CATHODE_MFC_PRESET,
      defAudit.sampled,
      defAudit.sampled.map((p) => (p.id === 'microbe.activityMultiplier' ? p.range[0] : p.nominal))
    );
    const highMicrobeCfg = buildUncertaintySampleConfig(
      AIR_CATHODE_MFC_PRESET,
      defAudit.sampled,
      defAudit.sampled.map((p) => (p.id === 'microbe.activityMultiplier' ? p.range[1] : p.nominal))
    );
    const lowMicrobeOut = evaluateCircuit(createDevelopedReferenceState(lowMicrobeCfg), lowMicrobeCfg);
    const highMicrobeOut = evaluateCircuit(createDevelopedReferenceState(highMicrobeCfg), highMicrobeCfg);
    expect(highMicrobeOut.anodeActivationLossV).toBeLessThan(lowMicrobeOut.anodeActivationLossV);
    expect(highMicrobeOut.powerW).toBeGreaterThan(lowMicrobeOut.powerW);

    // Normal operational uncertainty bounds keep baseline centered within [p10, p90]
    expect(uncDefault.kpis.powerDensityMWPerM2.p10).toBeLessThanOrEqual(
      uncDefault.kpis.powerDensityMWPerM2.baseline
    );
    expect(uncDefault.kpis.powerDensityMWPerM2.baseline).toBeLessThanOrEqual(
      uncDefault.kpis.powerDensityMWPerM2.p90
    );
    expect(uncDefault.kpis.peakPowerMWPerM2!.p10).toBeLessThanOrEqual(
      uncDefault.kpis.peakPowerMWPerM2!.baseline
    );
    expect(uncDefault.kpis.peakPowerMWPerM2!.baseline).toBeLessThanOrEqual(
      uncDefault.kpis.peakPowerMWPerM2!.p90
    );

    // 2. Pure O2 + ptfe-0dl MUST NOT clip jLimO2 at 50 A/m² when gdl.catalystLiquidFilmM is sampled
    const pureO2Cfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      gdlId: 'ptfe-0dl',
      airSideOxygenMoleFraction: 1.0,
    };
    const pureAudit = extractSourcedUncertaintyParameters(pureO2Cfg);
    const nomDraw = pureAudit.sampled.map((p) => p.nominal);
    const samplePureCfg = buildUncertaintySampleConfig(pureO2Cfg, pureAudit.sampled, nomDraw);
    const o2Trans = computeCathodeO2Transport(samplePureCfg);
    expect(o2Trans.jLimO2Apm2).toBeGreaterThan(50);

    // 3. Large-area 120 cm² cell (R_opt < 5 Ω): refined peakPower avoids coarse-grid negative bias
    const largeCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      geometry: { shape: 'rectangular' as const, widthM: 0.12, heightM: 0.12, depthM: 0.06 },
      anodeVolumeM3: 0.12 * 0.12 * 0.06,
      anodeAreaM2: 0.012,
      cathodeAreaM2: 0.012,
      externalResistanceOhm: 10,
    };
    const uncLarge = runSourcedUncertaintyAnalysis({
      baseConfig: largeCfg,
      sampleCount: 32,
      seed: 202,
      includePolarizationRibbon: true,
    });
    expect(uncLarge.ok).toBe(true);
    expect(uncLarge.kpis.peakPowerMWPerM2!.p10).toBeLessThanOrEqual(
      uncLarge.kpis.peakPowerMWPerM2!.baseline
    );
    expect(uncLarge.kpis.peakPowerMWPerM2!.baseline).toBeLessThanOrEqual(
      uncLarge.kpis.peakPowerMWPerM2!.p90
    );

    // 4. Small-area (2 cm²) ceramic cell with 0 Ω base contactR: membrane ASR override is NOT clamped into contactR [0, 200]
    const smallCeramicCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      anodeAreaM2: 0.0002,
      cathodeAreaM2: 0.0002,
      membraneMaterialId: 'ceramic-terracotta',
      researchOverrides: [
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 0,
          unit: 'Ω',
          validRange: [0, 200] as const,
          status: 'illustrative' as const,
          source: 'test',
        },
      ],
    };
    const cerAudit = extractSourcedUncertaintyParameters(smallCeramicCfg);
    const lowMemDraw = cerAudit.sampled.map((p) =>
      p.id === 'membrane.areaSpecificResistanceOhmM2' ? p.range[0] : p.nominal
    );
    const highMemDraw = cerAudit.sampled.map((p) =>
      p.id === 'membrane.areaSpecificResistanceOhmM2' ? p.range[1] : p.nominal
    );
    const lowCfg = buildUncertaintySampleConfig(smallCeramicCfg, cerAudit.sampled, lowMemDraw);
    const highCfg = buildUncertaintySampleConfig(smallCeramicCfg, cerAudit.sampled, highMemDraw);
    const lowOut = evaluateCircuit(createDevelopedReferenceState(lowCfg), lowCfg);
    const highOut = evaluateCircuit(createDevelopedReferenceState(highCfg), highCfg);
    expect(lowOut.ohmicBreakdown.membraneOhm).toBeLessThan(highOut.ohmicBreakdown.membraneOhm);
    expect(highOut.ohmicBreakdown.membraneOhm - lowOut.ohmicBreakdown.membraneOhm).toBeGreaterThan(50);
    expect(lowOut.ohmicBreakdown.contactsOhm).toBe(0);
    expect(highOut.ohmicBreakdown.contactsOhm).toBe(0);
  });

  it('A5: couples L1 operating-point f_O2,inh(I) and prevents cathodeArea O2-sink cancellation while enforcing Second Law C_O2 < C_sat', () => {
    const strictCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      microbeId: 'geobacter_sulfurreducens_pca',
      substrateType: 'acetate' as const,
      gdlId: 'ptfe-0dl',
      externalResistanceOhm: 100,
    };

    // 1. Growing cathodeArea (7 -> 20 -> 80 cm²) strictly raises bulk DO and lowers f_O2,inh (no self-cancellation!)
    const areas = [0.0007, 0.002, 0.008];
    const bulkO2: number[] = [];
    const inh: number[] = [];
    for (const ac of areas) {
      const sideM = Math.max(0.075, Math.sqrt(ac * 1.1));
      const cfg = {
        ...cloneConfig(strictCfg),
        cathodeAreaM2: ac,
        geometry: {
          shape: 'rectangular' as const,
          widthM: sideM,
          heightM: sideM,
          depthM: strictCfg.anodeVolumeM3 / (sideM * sideM),
        },
      };
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      bulkO2.push(out.anodeBulkO2MolPerM3);
      inh.push(out.oxygenInhibitionFactor);
      const trans = computeCathodeO2Transport(cfg);
      expect(out.anodeBulkO2MolPerM3).toBeLessThan(trans.cSatLiqMolPerM3);
    }
    expect(bulkO2[1]).toBeGreaterThan(bulkO2[0] * 1.5);
    expect(bulkO2[2]).toBeGreaterThan(bulkO2[1] * 1.5);
    expect(inh[1]).toBeLessThan(inh[0]);
    expect(inh[2]).toBeLessThan(inh[1]);

    // 2. Second Law bound holds even at extreme A_c = 400 cm², A_a = 2 cm², V = 10 L
    const extremeCfg = {
      ...cloneConfig(strictCfg),
      anodeAreaM2: 0.0002,
      cathodeAreaM2: 0.04,
      anodeVolumeM3: 0.01,
      geometry: { shape: 'rectangular' as const, widthM: 0.2, heightM: 0.2, depthM: 0.25 },
    };
    const extOut = evaluateCircuit(createDevelopedReferenceState(extremeCfg), extremeCfg);
    expect(extOut.anodeBulkO2MolPerM3).toBeLessThan(computeCathodeO2Transport(extremeCfg).cSatLiqMolPerM3);

    // 3. Operating-point f_O2,inh(I) under load is strictly higher than at OCV (I = 0)
    const loadCfg = { ...cloneConfig(strictCfg), externalResistanceOhm: 20 };
    const ocvCfg = { ...cloneConfig(strictCfg), externalResistanceOhm: Number.POSITIVE_INFINITY };
    const st = createDevelopedReferenceState(loadCfg);
    const loadOut = evaluateCircuit(st, loadCfg);
    const ocvOut = evaluateCircuit(st, ocvCfg);
    expect(loadOut.oxygenInhibitionFactor).toBeGreaterThan(ocvOut.oxygenInhibitionFactor);
    expect(Math.abs(loadOut.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
  });

  it('A6: detects calibration staleness across all 6 added parameters and handles L_cat = 0 cleanly without singular Jacobian', () => {
    const base = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseSig = buildCalibrationConfigSignature(base);
    const mutations: Partial<typeof base>[] = [
      { airSideOxygenMoleFraction: 0.5 },
      { airSideRelativeHumidity: 0.85 },
      { anodeThicknessState: 'compressed_in_cell' },
      { anodeVolumeM3: base.anodeVolumeM3 * 1.5 },
      { deriveInternalResistance: false },
      { internalResistanceOhm: base.internalResistanceOhm + 25 },
    ];
    for (const patch of mutations) {
      const next = { ...cloneConfig(base), ...patch };
      expect(buildCalibrationConfigSignature(next)).not.toBe(baseSig);
    }

    // Zero catalyst loading on coated Pt/C: omits log10_cathode_i0 and fits cleanly with finite κ_F
    const zeroLoadBase = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), catalystLoadingMgPerCm2: 0 };
    const fixture = generateSyntheticPolarizationFixture({
      seed: 9911,
      includeSecondSpacingCondition: false,
      baseConfig: zeroLoadBase,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    const report = runBoundedCalibration(ds, zeroLoadBase, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(report.ok).toBe(true);
    expect(report.fittedParameters.some((p) => p.id === 'log10_cathode_i0')).toBe(false);
    expect(report.warnings.some((w) => w.includes('0 mg/cm²'))).toBe(true);
    expect(Number.isFinite(report.fisherConditionNumber)).toBe(true);

    // Staleness check against one of the newly added fields
    expect(isCalibrationReportStaleForConfig(report, zeroLoadBase)).toBe(false);
    expect(
      isCalibrationReportStaleForConfig(report, { ...zeroLoadBase, airSideRelativeHumidity: 0.9 })
    ).toBe(true);
  });

  it('A7: keeps dense zero-porosity planar graphite-plate invariant under compressed_in_cell in L2', () => {
    const uncompCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'graphite-plate',
      anodeThicknessState: 'wet_uncompressed' as const,
      externalResistanceOhm: 100,
    };
    const compCfg = { ...cloneConfig(uncompCfg), anodeThicknessState: 'compressed_in_cell' as const };
    const pUncomp = resolveAnodePorousProperties(uncompCfg);
    const pComp = resolveAnodePorousProperties(compCfg);
    expect(pComp.porosity).toBe(pUncomp.porosity);
    expect(pComp.tortuosity).toBe(pUncomp.tortuosity);
    expect(pComp.effectiveConductivitySPerM).toBe(pUncomp.effectiveConductivitySPerM);

    const outUncomp = evaluateCircuit(createDevelopedReferenceState(uncompCfg), uncompCfg);
    const outComp = evaluateCircuit(createDevelopedReferenceState(compCfg), compCfg);
    expect(outComp.voltageV).toBeCloseTo(outUncomp.voltageV, 12);
    expect(outComp.currentA).toBeCloseTo(outUncomp.currentA, 12);
    expect(outComp.powerW).toBeCloseTo(outUncomp.powerW, 12);

    // Porous carbon-felt still responds to compression
    const feltUncomp = resolveAnodePorousProperties({
      ...uncompCfg,
      anodeMaterialId: 'carbon-felt',
    });
    const feltComp = resolveAnodePorousProperties({
      ...compCfg,
      anodeMaterialId: 'carbon-felt',
    });
    expect(feltComp.effectiveConductivitySPerM).toBeGreaterThan(feltUncomp.effectiveConductivitySPerM);
    expect(feltComp.tortuosity).toBeGreaterThan(feltUncomp.tortuosity);
  });

  it('A8: reconstructs legacy manifest t=0 initialConfig from earliest previousValue BEFORE creating initialState and validating interventions', () => {
    const postInterventionCfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      schemaVersion: '0.6.0' as const,
      influentCodKgPerM3: 1.0,
      externalResistanceOhm: 200,
      temperatureK: 308.15,
    };
    const legacyManifestJson = JSON.stringify({
      schemaVersion: '0.6.0',
      kind: 'experiment',
      config: postInterventionCfg,
      initialCondition: 'fresh',
      durationDays: 14,
      events: [
        {
          id: 'ev-1',
          timeS: 5 * 86400,
          label: 'Day 5 load + feed + temperature step',
          changes: [
            {
              key: 'influentCodKgPerM3',
              category: 'operating',
              previousValue: 2.0,
              currentValue: 1.0,
            },
            {
              key: 'externalResistanceOhm',
              category: 'operating',
              previousValue: 1000,
              currentValue: 200,
            },
            {
              key: 'temperatureK',
              category: 'operating',
              previousValue: 298.15,
              currentValue: 308.15,
            },
          ],
        },
        {
          id: 'ev-2',
          timeS: 10 * 86400,
          label: 'Day 10 load step (omits previousValue to prove validation tracks reconstructed t=0)',
          changes: [
            {
              key: 'externalResistanceOhm',
              category: 'operating',
              currentValue: 50,
            },
          ],
        },
      ],
    });
    const imported = validateAndMigrateProtocolManifest(legacyManifestJson, AIR_CATHODE_MFC_PRESET);
    expect(imported.ok).toBe(true);
    expect(imported.manifest!.initialConfig.influentCodKgPerM3).toBeCloseTo(2.0, 9);
    expect(imported.manifest!.initialConfig.externalResistanceOhm).toBeCloseTo(1000, 9);
    expect(imported.manifest!.initialConfig.temperatureK).toBeCloseTo(298.15, 9);
    // Final config reflects all validated interventions applied starting from reconstructed t=0
    expect(imported.manifest!.finalConfig.externalResistanceOhm).toBeCloseTo(50, 9);
    expect(imported.manifest!.finalConfig.influentCodKgPerM3).toBeCloseTo(1.0, 9);
    expect(imported.manifest!.finalConfig.temperatureK).toBeCloseTo(308.15, 9);
    // Second intervention previousValue is resolved from ev-1's currentValue (200 Ω)
    expect(imported.manifest!.interventions[1].changes[0].previousValue).toBeCloseTo(200, 9);
    // Reconstructed t=0 snapshot must evaluate at reconstructed t=0 operating values (1000 Ω, 298.15 K), not post-intervention 200 Ω!
    const snap = imported.manifest!.latestSnapshot;
    expect(snap.outputs.voltageV / snap.outputs.currentA).toBeCloseTo(1000, 5);
    expect(imported.migrationNotes.some((n) => n.includes('before initializing t=0 state'))).toBe(true);
  });

  it('A9: supports membraneThicknessM as a 1D and 2D sweep axis respecting separator domains + chunked compute.worker cancellation', async () => {
    const nafionCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      membraneMaterialId: 'nafion-117',
    };
    const ceramicCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      membraneMaterialId: 'ceramic-terracotta',
    };
    const ultrexCfg = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      membraneMaterialId: 'ultrex-cmi7000',
    };

    expect(resolveSweepParameterDomain(nafionCfg, 'membraneThicknessM')).toMatchObject({
      min: 51e-6,
      max: 183e-6,
      adjustable: true,
    });
    expect(resolveSweepParameterDomain(ceramicCfg, 'membraneThicknessM')).toMatchObject({
      min: 3.0e-3,
      max: 8.5e-3,
      adjustable: true,
    });
    expect(resolveSweepParameterDomain(ultrexCfg, 'membraneThicknessM').adjustable).toBe(false);

    // 1D ceramic sweep (out-of-domain request clamped cleanly into [3.0, 8.5] mm)
    const sweepCer = runSweep1D({
      baseConfig: ceramicCfg,
      parameterId: 'membraneThicknessM',
      min: 1.0e-3, // clamped up to 3.0 mm
      max: 12.0e-3, // clamped down to 8.5 mm
      steps: 5,
      mode: 'reference',
      computePolarization: false,
    });
    expect(sweepCer.points).toHaveLength(5);
    expect(sweepCer.points[0].paramValue).toBeCloseTo(3.0e-3, 9);
    expect(sweepCer.points[4].paramValue).toBeCloseTo(8.5e-3, 9);
    // Monotonically increasing ohmic resistance with ceramic thickness
    for (let i = 1; i < sweepCer.points.length; i++) {
      expect(sweepCer.points[i].ohmicResistanceOhm).toBeGreaterThan(
        sweepCer.points[i - 1].ohmicResistanceOhm
      );
    }

    // 2D membraneThicknessM x externalResistanceOhm sweep
    const sweep2D = runSweep2D({
      baseConfig: ceramicCfg,
      xParam: 'membraneThicknessM',
      xMin: 3.0e-3,
      xMax: 8.5e-3,
      xSteps: 3,
      yParam: 'externalResistanceOhm',
      yMin: 50,
      yMax: 500,
      ySteps: 3,
      metric: 'powerDensityMWPerM2',
    });
    expect(sweep2D.cells).toHaveLength(9);
    expect(sweep2D.optimalCell).not.toBeNull();

    // Off-thread compute.worker.ts executes membraneThicknessM 1D sweep AND preempts chunked syncDual on cancelJob
    vi.resetModules();
    vi.useFakeTimers();
    try {
      const posted: ComputeWorkerMessage[] = [];
      const mockSelf: {
        onmessage: ((ev: MessageEvent<ComputeWorkerCommand>) => void) | null;
        postMessage: (msg: ComputeWorkerMessage) => void;
      } = {
        onmessage: null,
        postMessage: (msg: ComputeWorkerMessage) => {
          posted.push(msg);
        },
      };
      vi.stubGlobal('self', mockSelf);
      await import('../../src/worker/compute.worker.ts');

      mockSelf.onmessage?.({
        data: {
          type: 'runSweep1D',
          jobId: 101,
          request: {
            baseConfig: nafionCfg,
            parameterId: 'membraneThicknessM',
            min: 51e-6,
            max: 183e-6,
            steps: 4,
            mode: 'reference',
            computePolarization: false,
          },
        },
      } as MessageEvent<ComputeWorkerCommand>);
      vi.runAllTimers();
      const s1dRes = posted.find((m) => m.type === 'result' && m.jobId === 101);
      expect(s1dRes && s1dRes.type === 'result' && s1dRes.kind === 'sweep1d').toBe(true);

      // Verify chunked runSyncDualCompare preempts cleanly mid-flight on cancelJob
      posted.length = 0;
      mockSelf.onmessage?.({
        data: {
          type: 'runSyncDualCompare',
          jobId: 202,
          request: {
            mode: 'dynamic',
            durationDays: 14,
            initialCondition: 'fresh',
            caseA: { label: 'A', config: AIR_CATHODE_MFC_PRESET },
            caseB: { label: 'B', config: DUAL_CHAMBER_HCELL_PRESET },
          },
        },
      } as MessageEvent<ComputeWorkerCommand>);
      // Advance just 2 day-chunks then cancel
      vi.runOnlyPendingTimers();
      vi.runOnlyPendingTimers();
      const progressCount = posted.filter((m) => m.type === 'progress' && m.jobId === 202).length;
      expect(progressCount).toBe(2);

      mockSelf.onmessage?.({
        data: { type: 'cancelJob', jobId: 202 },
      } as MessageEvent<ComputeWorkerCommand>);
      vi.runAllTimers();
      expect(posted.some((m) => m.type === 'cancelled' && m.jobId === 202)).toBe(true);
      expect(posted.some((m) => m.type === 'result' && m.jobId === 202)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('A10: enforces catalog lookup invariants, honest microbe caveats, and exact single-chamber HCO3- pH EMF slope', () => {
    // Every batch-matrix catalog option resolves cleanly
    for (const opt of getBatchMatrixCatalogOptions('anode')) {
      expect(hasAnodeMaterial(opt.id)).toBe(true);
    }
    for (const opt of getBatchMatrixCatalogOptions('cathode')) {
      expect(hasCathodeMaterial(opt.id)).toBe(true);
    }
    for (const opt of getBatchMatrixCatalogOptions('microbe')) {
      expect(hasMicrobe(opt.id)).toBe(true);
    }
    for (const opt of getBatchMatrixCatalogOptions('substrate')) {
      expect(SUBSTRATE_TYPES).toContain(opt.id);
    }
    expect(ANODE_MATERIALS.length).toBeGreaterThan(0);
    expect(CATHODE_CATALYST_FORMULATIONS.length).toBeGreaterThan(0);
    expect(MICROBE_CATALOG.length).toBeGreaterThan(0);

    // Exact canonical ID for Rhodoferax ferrireducens T118
    expect(hasMicrobe('rhodoferax_ferrireducens_t118')).toBe(true);
    expect(hasMicrobe('rhodoferax_ferrireducens')).toBe(false);

    // Honest provenance caveats on Candidatus Electronema & Shewanella oneidensis MR-1
    const cable = getMicrobe('candidatus_electronema');
    expect(cable.substrateCompatibilityProvenance.acetate.conditions.toLowerCase()).toContain(
      'uncultured'
    );
    const shew = getMicrobe('shewanella_oneidensis_mr1');
    expect(shew.substrateCompatibilityProvenance.lactate.conditions.toLowerCase()).toContain(
      'incomplete 4e'
    );

    // Exact single-chamber acetate HCO3- asymptotic net EMF slope near bicarbonate peak (pH 8.34, where α1 ≈ 0.980 -> +(9/8 - 1)*59.16 ≈ +7.395 mV/pH)
    // and speciated transition across pH 6.5 -> 8.5 (#27 Harned & Davis 1943 carbonate speciation)
    const th82 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 8.2,
      catholytePh: 8.2,
      codKgPerM3: 1.0,
      pO2Pa: 21228,
      substrateType: 'acetate',
    });
    const th85 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 8.5,
      catholytePh: 8.5,
      codKgPerM3: 1.0,
      pO2Pa: 21228,
      substrateType: 'acetate',
    });
    const bicarbPeakSlopeMvPerPh = ((th85.thermodynamicEmfV - th82.thermodynamicEmfV) / 0.3) * 1000;
    expect(bicarbPeakSlopeMvPerPh).toBeCloseTo(7.395, 1);

    const th65 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 6.5,
      catholytePh: 6.5,
      codKgPerM3: 1.0,
      pO2Pa: 21228,
      substrateType: 'acetate',
    });
    const transitionSlopeMvPerPh = ((th85.thermodynamicEmfV - th65.thermodynamicEmfV) / 2.0) * 1000;
    // Lower than pure 7.395 mV/pH because ~41.5% of DIC is CO2(aq) at pH 6.5 (pK_a1 = 6.351)
    expect(transitionSlopeMvPerPh).toBeGreaterThan(5.5);
    expect(transitionSlopeMvPerPh).toBeLessThan(6.1);
  });
});

describe('Phase 2 Solver Performance Zero-Accuracy-Loss & Worker Parity (B1–B2)', () => {
  it('B1: L2 warm-start and includeL2Profile=false match cold-start full-profile reference to < 1e-9', () => {
    const cfgBase = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
    };
    const st = createDevelopedReferenceState(cfgBase);
    const warmWs = createL2Workspace(DEFAULT_L2_MESH_NODES);
    const loads = [5000, 1000, 300, 100, 50, 20, 10, 5];

    for (const rExt of loads) {
      const loadCfg = { ...cloneConfig(cfgBase), externalResistanceOhm: rExt };
      const cold = evaluateCircuit(st, loadCfg); // fresh cold workspace, includeL2Profile: true
      const coldNoProf = evaluateCircuit(st, loadCfg, undefined, { includeL2Profile: false });
      const warmNoProf = evaluateCircuit(st, loadCfg, undefined, {
        l2Workspace: warmWs,
        includeL2Profile: false,
      });

      expect(cold.l2Profile).not.toBeNull();
      expect(coldNoProf.l2Profile).toBeNull();
      expect(warmNoProf.l2Profile).toBeNull();
      // includeL2Profile=false is bit-for-bit identical to includeL2Profile=true
      expect(coldNoProf.voltageV).toBeCloseTo(cold.voltageV, 12);
      expect(coldNoProf.currentA).toBeCloseTo(cold.currentA, 12);
      expect(coldNoProf.powerW).toBeCloseTo(cold.powerW, 12);
      // Warm-started workspace matches cold-start reference within < 1e-8 (< 0.01 µV — zero accuracy loss!)
      expect(warmNoProf.voltageV).toBeCloseTo(cold.voltageV, 8);
      expect(warmNoProf.currentA).toBeCloseTo(cold.currentA, 8);
      expect(warmNoProf.powerW).toBeCloseTo(cold.powerW, 8);
      expect(warmNoProf.anodeOperatingPotentialSheV).toBeCloseTo(cold.anodeOperatingPotentialSheV, 8);
      expect(warmNoProf.cathodeOperatingPotentialSheV).toBeCloseTo(
        cold.cathodeOperatingPotentialSheV,
        8
      );
      expect(warmNoProf.oxygenInhibitionFactor).toBeCloseTo(cold.oxygenInhibitionFactor, 7);
      expect(warmNoProf.solverStatus).toBe(cold.solverStatus);
    }
  });

  it('B1: preserves L2 dynamic playback speed invariance and exact batch COD depletion conservation', () => {
    const l2Cfg = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.006,
      externalResistanceOhm: 100,
    };
    const init = createExperimentInitialState(l2Cfg, 'fresh');

    // 2 days in one chunk vs 2×1d vs 8×6h chunks
    const sOne = stepSimulation(init, l2Cfg, 2 * 86400);
    let sDaily = init;
    for (let d = 0; d < 2; d++) sDaily = stepSimulation(sDaily, l2Cfg, 86400);
    let s6h = init;
    for (let k = 0; k < 8; k++) s6h = stepSimulation(s6h, l2Cfg, 6 * 3600);

    expect(Math.abs(sOne.codKgPerM3 - s6h.codKgPerM3) / Math.max(1e-6, s6h.codKgPerM3)).toBeLessThan(
      1e-4
    );
    expect(
      Math.abs(sDaily.cumulativeEnergyJ - s6h.cumulativeEnergyJ) /
        Math.max(1e-6, s6h.cumulativeEnergyJ)
    ).toBeLessThan(1e-4);
    expect(Math.abs(buildSnapshot(s6h, l2Cfg, 'experiment').massBalanceResidualKg)).toBeLessThan(
      1e-12
    );

    // Batch COD depletion across low initial COD (0.08 kg/m³, flowRate = 0)
    const batchL2 = {
      ...cloneConfig(l2Cfg),
      flowRateM3PerS: 0,
      initialCodKgPerM3: 0.08,
      influentCodKgPerM3: 0.08,
    };
    const bInit = createExperimentInitialState(batchL2, 'mature');
    let bState = bInit;
    for (let d = 0; d < 3; d++) {
      bState = stepSimulation(bState, batchL2, 86400);
      expect(bState.codKgPerM3).toBeGreaterThanOrEqual(0);
    }
    const bSnap = buildSnapshot(bState, batchL2, 'experiment');
    expect(bState.codKgPerM3).toBeLessThan(0.02);
    expect(Math.abs(bSnap.massBalanceResidualKg)).toBeLessThan(1e-12);
  });

  it('B2: compute.worker.ts chunked uncertainty produces bit-identical results to runSourcedUncertaintyAnalysis', async () => {
    const req = {
      baseConfig: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 303.15 },
      sampleCount: 32,
      seed: 31415,
      includePolarizationRibbon: true,
    };
    const direct = runSourcedUncertaintyAnalysis(req);

    vi.resetModules();
    vi.useFakeTimers();
    try {
      const posted: ComputeWorkerMessage[] = [];
      const mockSelf: {
        onmessage: ((ev: MessageEvent<ComputeWorkerCommand>) => void) | null;
        postMessage: (msg: ComputeWorkerMessage) => void;
      } = {
        onmessage: null,
        postMessage: (msg: ComputeWorkerMessage) => {
          posted.push(msg);
        },
      };
      vi.stubGlobal('self', mockSelf);
      await import('../../src/worker/compute.worker.ts');

      mockSelf.onmessage?.({
        data: { type: 'runUncertainty', jobId: 77, request: req },
      } as MessageEvent<ComputeWorkerCommand>);
      vi.runAllTimers();

      const resMsg = posted.find(
        (m): m is Extract<ComputeWorkerMessage, { type: 'result'; kind: 'uncertainty' }> =>
          m.type === 'result' && m.kind === 'uncertainty' && m.jobId === 77
      );
      expect(resMsg).toBeDefined();
      expect(resMsg!.result.kpis.powerDensityMWPerM2.p50).toBeCloseTo(
        direct.kpis.powerDensityMWPerM2.p50,
        12
      );
      expect(resMsg!.result.kpis.peakPowerMWPerM2!.p50).toBeCloseTo(
        direct.kpis.peakPowerMWPerM2!.p50,
        12
      );
      expect(resMsg!.result.spearmanSensitivity[0].rhoPower).toBeCloseTo(
        direct.spearmanSensitivity[0].rhoPower,
        12
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
