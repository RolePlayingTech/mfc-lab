import { describe, expect, it, vi } from 'vitest';
import {
  generateSyntheticPolarizationFixture,
  getPublishedBenchmarkById,
  PUBLISHED_LITERATURE_BENCHMARKS,
} from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  buildCalibrationConfigSignature,
  buildCalibrationExportManifest,
  checkConfigInApplicabilityDomain,
  evaluateParameterSubsetIdentifiability,
  evaluatePublishedLiteratureBenchmark,
  isCalibrationReportStaleForConfig,
  LOCKED_BIOLOGY_PARAMETERS,
  runBoundedCalibration,
  studentT95,
} from '../../src/simulation/calibration.ts';
import {
  cloneConfig,
  createDevelopedReferenceState,
  evaluateCircuit,
} from '../../src/simulation/engine.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import {
  assignCalibrationValidationSplit,
  convertReferenceToSheV,
  inferCsvColumnMapping,
  type ObservationMetadata,
  parseObservationCsv,
} from '../../src/simulation/experimentalData.ts';
import { parseSimulationJson, serializeSimulationJson } from '../../src/simulation/serialization.ts';
import type { ComputeWorkerCommand, ComputeWorkerMessage } from '../../src/worker/compute.worker.ts';

function makeBaseMetadata(overrides: Partial<ObservationMetadata> = {}): ObservationMetadata {
  return {
    datasetId: 'test-ds-1',
    schemaVersion: 1,
    title: 'Test Local Polarization CSV',
    kind: 'polarization',
    provenance: 'user_local_experimental',
    privacyScope: 'local_only',
    topology: 'air-cathode-mfc',
    areaBasis: 'anode_projected',
    anodeAreaM2: 0.0025, // 25 cm²
    cathodeAreaM2: 0.001, // 10 cm² (deliberately unequal A_a != A_c!)
    volumeM3: 0.00025, // 250 mL
    referenceElectrode: 'Ag_AgCl_sat_KCl',
    temperatureK: 298.15,
    ph: 7.0,
    stabilizationProtocol: '20 min per resistor, high-to-low R',
    sweepDirection: 'high_to_low_R',
    ...overrides,
  };
}

describe('Issue #9: Experimental CSV Importer, Unit/Area Normalization & Validation', () => {
  it('converts SI units accurately across unequal A_a != A_c, OCV -> Infinity, mW/L = W/m³, and reference electrodes -> SHE', () => {
    // A_a = 25 cm² = 0.0025 m², A_c = 10 cm² = 0.001 m², V = 250 mL = 0.00025 m³
    // Row 1 (OCV): V = 750 mV = 0.75 V, R = OCV -> Infinity, j = 0, P = 0
    // Row 2: R = 0.1 kΩ = 100 Ω, V = 500 mV = 0.50 V => I = 5 mA = 0.005 A
    //   On anode_projected (25 cm²): j_an = 0.005 A / 25 cm² = 0.2 mA/cm² = 2.0 A/m²
    //   P = 0.5 * 0.005 = 0.0025 W => P/A_an = 1000 mW/m²; P/V = 0.0025 / 0.00025 = 10 W/m³ = 10 mW/L
    //   Half-cell at 25 °C: E_an = -0.493 V vs Ag/AgCl (sat. KCl, +0.197) => -0.296 V vs SHE
    const csv = [
      'condition,replicate,R_kohm,V_mV,j_mA_cm2,P_mW_L,E_an_V,E_cat_V,COD_mg_L,t_h',
      'c1,R1,OCV,750,0,0,-0.493,0.580,1000,0',
      'c1,R1,0.1,500,0.2,10.0,-0.450,0.420,950,2.5',
      'c1,R2,0.1,520,0.208,10.816,-0.440,0.430,940,2.5',
      'c1,R3,0.1,480,0.192,9.216,-0.460,0.410,960,2.5',
    ].join('\n');

    const meta = makeBaseMetadata({ areaBasis: 'anode_projected' });
    const ds = parseObservationCsv(
      csv,
      {
        conditionColumn: 'condition',
        replicateColumn: 'replicate',
        resistanceColumn: 'R_kohm',
        resistanceUnit: 'kohm',
        voltageColumn: 'V_mV',
        voltageUnit: 'mV',
        currentColumn: 'j_mA_cm2',
        currentUnit: 'mA/cm2',
        powerColumn: 'P_mW_L',
        powerUnit: 'mW/L',
        anodePotentialColumn: 'E_an_V',
        cathodePotentialColumn: 'E_cat_V',
        halfCellVoltageUnit: 'V',
        codColumn: 'COD_mg_L',
        codUnit: 'mg/L',
        timeColumn: 't_h',
        timeUnit: 'h',
      },
      meta
    );

    expect(ds.accepted).toBe(true);
    expect(ds.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(ds.rawRows.length).toBe(4);
    expect(ds.canonicalPoints.length).toBe(4);

    // OCV -> Infinity
    const p0 = ds.canonicalPoints[0];
    expect(p0.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(p0.cellVoltageV).toBeCloseTo(0.75, 10);
    expect(p0.currentA).toBe(0);
    expect(p0.consistentPowerW).toBe(0);
    expect(p0.anodePotentialVsSheV).toBeCloseTo(-0.296, 6);
    expect(p0.cathodePotentialVsSheV).toBeCloseTo(0.777, 6);
    expect(p0.codKgPm3).toBeCloseTo(1.0, 10);

    // Finite point SI conversions & explicit unequal A_a vs A_c separation
    const p1 = ds.canonicalPoints[1];
    expect(p1.externalResistanceOhm).toBeCloseTo(100, 10);
    expect(p1.currentA).toBeCloseTo(0.005, 10);
    expect(p1.anodeCurrentDensityApm2).toBeCloseTo(2.0, 10);
    expect(p1.cathodeCurrentDensityApm2).toBeCloseTo(5.0, 10); // 0.005 / 0.001 = 5 A/m²
    expect(p1.consistentPowerW).toBeCloseTo(0.0025, 10);
    expect(p1.consistentPowerDensityWpm3).toBeCloseTo(10.0, 10);
    expect(p1.anodePowerDensityWpm2).toBeCloseTo(1.0, 10);
    expect(p1.cathodePowerDensityWpm2).toBeCloseTo(2.5, 10);
    expect(p1.timeS).toBeCloseTo(9000, 10);

    // Reference electrode offsets (Ag/AgCl sat, Ag/AgCl 3M, SCE, SHE)
    expect(convertReferenceToSheV(0, 'SHE', 298.15)).toBeCloseTo(0, 10);
    expect(convertReferenceToSheV(0, 'Ag_AgCl_sat_KCl', 298.15)).toBeCloseTo(0.197, 6);
    expect(convertReferenceToSheV(0, 'Ag_AgCl_3M_KCl', 298.15)).toBeCloseTo(0.209, 6);
    expect(convertReferenceToSheV(0, 'SCE', 298.15)).toBeCloseTo(0.241, 6);

    // Exact replicate aggregation (mean, sample SD n-1, min, max)
    const grp100 = ds.replicateGroups.find((g) => g.externalResistanceOhm === 100)!;
    expect(grp100.n).toBe(3);
    expect(grp100.voltageMeanV).toBeCloseTo(0.5, 10);
    // Sample SD of [0.50, 0.52, 0.48] = sqrt((0 + 0.0004 + 0.0004)/2) = 0.02
    expect(grp100.voltageSdV).toBeCloseTo(0.02, 10);
    expect(grp100.voltageMinV).toBeCloseTo(0.48, 10);
    expect(grp100.voltageMaxV).toBeCloseTo(0.52, 10);
    expect(grp100.rowIndices).toEqual([2, 3, 4]);

    // Raw rows remain strictly immutable & verbatim
    expect(ds.rawRows[0].rawFields.R_kohm).toBe('OCV');
    expect(ds.rawRows[1].rawFields.V_mV).toBe('500');
    expect(Object.isFrozen(ds.rawRows[0])).toBe(true);
    expect(Object.isFrozen(ds.rawRows[0].rawFields)).toBe(true);
  });

  it('strictly rejects malformed CSV, NaN, negative geometry/R, unmapped half-cell ref, negative V, conflicting duplicates, and >25% P != V*I or Ohm mismatch', () => {
    const baseMap = {
      resistanceColumn: 'R_ohm',
      resistanceUnit: 'ohm' as const,
      voltageColumn: 'V_V',
      voltageUnit: 'V' as const,
      currentColumn: 'I_A',
      currentUnit: 'A' as const,
      powerColumn: 'P_W',
      powerUnit: 'W' as const,
    };

    // 1. Malformed CSV (unclosed quote & ragged columns)
    const badQuote = parseObservationCsv('R_ohm,V_V\n"100,0.5', baseMap, makeBaseMetadata());
    expect(badQuote.accepted).toBe(false);
    expect(badQuote.issues.some((i) => i.code === 'MALFORMED_CSV')).toBe(true);

    const ragged = parseObservationCsv('R_ohm,V_V,I_A,P_W\n100,0.5,0.005', baseMap, makeBaseMetadata());
    expect(ragged.accepted).toBe(false);
    expect(ragged.issues.some((i) => i.code === 'MALFORMED_CSV')).toBe(true);

    // 2. Non-positive metadata area/volume
    const badGeom = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,0.5,0.005,0.0025',
      baseMap,
      makeBaseMetadata({ anodeAreaM2: -0.001 })
    );
    expect(badGeom.accepted).toBe(false);
    expect(badGeom.issues.some((i) => i.code === 'INVALID_METADATA_GEOMETRY')).toBe(true);

    // 3. NaN & negative resistance
    const badNums = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n-50,0.5,0.005,0.0025\n100,NaN,0.005,0.0025',
      baseMap,
      makeBaseMetadata()
    );
    expect(badNums.accepted).toBe(false);
    expect(badNums.issues.some((i) => i.code === 'NEGATIVE_RESISTANCE_OR_TIME')).toBe(true);
    expect(badNums.issues.some((i) => i.code === 'NAN_OR_NON_FINITE')).toBe(true);

    // 4. Unmapped half-cell reference electrode
    const badRef = parseObservationCsv(
      'R_ohm,V_V,E_an_V\n100,0.5,-0.45',
      {
        resistanceColumn: 'R_ohm',
        resistanceUnit: 'ohm',
        voltageColumn: 'V_V',
        voltageUnit: 'V',
        anodePotentialColumn: 'E_an_V',
        halfCellVoltageUnit: 'V',
      },
      makeBaseMetadata({ referenceElectrode: 'none' })
    );
    expect(badRef.accepted).toBe(false);
    expect(badRef.issues.some((i) => i.code === 'MISSING_REFERENCE_ELECTRODE_FOR_HALFCELL')).toBe(true);

    // 5. Unacknowledged negative voltage rejected, explicit flipPolarity accepted with warning
    const negNoFlip = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,-0.5,-0.005,0.0025',
      baseMap,
      makeBaseMetadata()
    );
    expect(negNoFlip.accepted).toBe(false);
    expect(negNoFlip.issues.some((i) => i.code === 'NEGATIVE_VOLTAGE_OR_CURRENT')).toBe(true);

    const negFlipped = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,-0.5,-0.005,0.0025',
      { ...baseMap, flipPolarity: true },
      makeBaseMetadata()
    );
    expect(negFlipped.accepted).toBe(true);
    expect(negFlipped.canonicalPoints[0].cellVoltageV).toBeCloseTo(0.5, 10);
    expect(negFlipped.canonicalPoints[0].polarityFlipped).toBe(true);
    expect(negFlipped.issues.some((i) => i.code === 'POLARITY_FLIPPED')).toBe(true);

    // 6. Conflicting duplicate rows without replicate ID AND identical duplicate replicateId rows
    const conflictDup = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,0.50,0.005,0.0025\n100,0.42,0.0042,0.001764',
      baseMap,
      makeBaseMetadata()
    );
    expect(conflictDup.accepted).toBe(false);
    expect(conflictDup.issues.some((i) => i.code === 'CONFLICTING_DUPLICATE_ROW')).toBe(true);

    const dupSameReplicateId = parseObservationCsv(
      'replicate,R_ohm,V_V,I_A,P_W\nR1,100,0.50,0.005,0.0025\nR1,100,0.50,0.005,0.0025',
      { ...baseMap, replicateColumn: 'replicate' },
      makeBaseMetadata()
    );
    expect(dupSameReplicateId.accepted).toBe(false);
    expect(dupSameReplicateId.issues.some((i) => i.code === 'CONFLICTING_DUPLICATE_ROW')).toBe(true);

    // 7. >25% P != V*I error vs 5% warning
    const badPower = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,0.5,0.005,0.005', // 100% mismatch!
      baseMap,
      makeBaseMetadata()
    );
    expect(badPower.accepted).toBe(false);
    expect(badPower.issues.some((i) => i.code === 'POWER_VI_MISMATCH' && i.severity === 'error')).toBe(
      true
    );

    const warnPower = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,0.5,0.005,0.00265', // 6% mismatch -> warning, still accepted with consistent V*I
      baseMap,
      makeBaseMetadata()
    );
    expect(warnPower.accepted).toBe(true);
    expect(warnPower.issues.some((i) => i.code === 'POWER_VI_MISMATCH' && i.severity === 'warning')).toBe(
      true
    );
    expect(warnPower.canonicalPoints[0].consistentPowerW).toBeCloseTo(0.0025, 10);

    // 8. >25% Ohm's law mismatch
    const badOhm = parseObservationCsv(
      'R_ohm,V_V,I_A,P_W\n100,0.5,0.008,0.004', // V/R = 0.005 vs I = 0.008 (60% mismatch)
      baseMap,
      makeBaseMetadata()
    );
    expect(badOhm.accepted).toBe(false);
    expect(badOhm.issues.some((i) => i.code === 'OHMS_LAW_MISMATCH' && i.severity === 'error')).toBe(
      true
    );

    // 9. Ambiguous unit header flagged by inferCsvColumnMapping
    const inferred = inferCsvColumnMapping(['R', 'V', 'I']);
    expect(inferred.ambiguousUnitColumns).toEqual(expect.arrayContaining(['R', 'V', 'I']));
  });
});

describe('Issue #9: Published Literature Benchmarks Integrity', () => {
  it('ships valid DOI-cited matched literature benchmarks strictly tagged published_table_exact and evaluates cleanly', () => {
    expect(PUBLISHED_LITERATURE_BENCHMARKS.length).toBeGreaterThanOrEqual(3);
    for (const bench of PUBLISHED_LITERATURE_BENCHMARKS) {
      expect(bench.provenance).toBe('published_table_exact');
      expect(bench.doi).toMatch(/^10\.\d{4,9}\//);
      expect(bench.conditions.length).toBeGreaterThanOrEqual(4);
      const evalRes = evaluatePublishedLiteratureBenchmark(bench, AIR_CATHODE_MFC_PRESET);
      expect(evalRes.rows.length).toBe(bench.conditions.length);
      expect(evalRes.matchedPowerCount).toBeGreaterThanOrEqual(2);
      expect(evalRes.maePowerMWPerM2).toBeGreaterThanOrEqual(0);
      expect(evalRes.rmsePowerMWPerM2).toBeGreaterThanOrEqual(evalRes.maePowerMWPerM2!);
    }

    const cheng = getPublishedBenchmarkById('cheng2006_ptfe_dl')!;
    expect(cheng.doi).toBe('10.1016/j.elecom.2006.01.010');
    const ahn = getPublishedBenchmarkById('ahn2013_anode_thickness')!;
    expect(ahn.doi).toBe('10.1021/ef3015553');
  });
});

describe('Issue #9: Bounded LM Calibration, Student-t 95% CIs, Fisher Identifiability & Held-Out Validation', () => {
  it('Tier 1A recovers true [log10(i0_c), R_contact, j_lim,O2] within 95% Student-t CI with κ_F < 100 and generalizes to unseen 4 cm geometry', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261212,
      noiseMv: 4.0,
      includeHalfCell: false,
      includeSecondSpacingCondition: true,
      trueLog10CathodeI0: -2.35,
      trueCathodeContactOhm: 22.0,
      trueCathodeJLimO2Apm2: 6.2,
    });
    expect(fixture.metadata.provenance).toBe('synthetic_verification_fixture');

    const dataset = parseObservationCsv(
      fixture.csvText,
      fixture.mapping,
      fixture.metadata,
      'holdout_condition'
    );
    expect(dataset.accepted).toBe(true);

    // Calibrate strictly on 2 cm condition, hold out entire unseen 4 cm condition!
    const report = runBoundedCalibration(dataset, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'holdout_condition',
      autoDropJLimO2: true,
    });

    expect(report.ok).toBe(true);
    expect(report.autoDroppedJLimO2).toBe(false);
    expect(report.fittedParameters.length).toBe(3);
    expect(report.identifiabilityVerdict).toBe('well_conditioned');
    expect(report.fisherConditionNumber).toBeLessThan(100);
    expect(report.canApplyOverrides).toBe(true);
    expect(report.studentTCritical95).toBeCloseTo(studentT95(report.degreesOfFreedom), 6);

    // Every true parameter lies inside its exact 95% Student-t CI!
    const pI0 = report.fittedParameters.find((p) => p.id === 'log10_cathode_i0')!;
    const pR = report.fittedParameters.find((p) => p.id === 'cathode_contact_ohm')!;
    const pJlim = report.fittedParameters.find((p) => p.id === 'cathode_jlim_o2')!;

    expect(fixture.trueParams.log10CathodeI0).toBeGreaterThanOrEqual(pI0.ci95Lower);
    expect(fixture.trueParams.log10CathodeI0).toBeLessThanOrEqual(pI0.ci95Upper);
    expect(fixture.trueParams.cathodeContactOhm).toBeGreaterThanOrEqual(pR.ci95Lower);
    expect(fixture.trueParams.cathodeContactOhm).toBeLessThanOrEqual(pR.ci95Upper);
    expect(fixture.trueParams.cathodeJLimO2Apm2).toBeGreaterThanOrEqual(pJlim.ci95Lower);
    expect(fixture.trueParams.cathodeJLimO2Apm2).toBeLessThanOrEqual(pJlim.ci95Upper);

    // Low calibration AND unseen 4 cm held-out validation RMSE (near 4 mV / sqrt(3) noise floor)
    expect(report.calibratedMetrics.calibration.rmseV * 1000).toBeLessThan(5.0);
    expect(report.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(6.0);
    expect(report.calibratedMetrics.validation.r2V).toBeGreaterThan(0.995);
    expect(report.calibratedMetrics.validation.rmseV).toBeLessThan(
      report.baselineMetrics.validation.rmseV * 0.2
    );

    // Biological 30-day kinetics explicitly locked on polarization calibration
    expect(report.lockedParameters.map((l) => l.parameterId)).toEqual(
      expect.arrayContaining([
        'anode.exchangeCurrentDensityApm2',
        ...LOCKED_BIOLOGY_PARAMETERS.map((b) => b.parameterId),
      ])
    );

    // Applicability domain check: inside at 2 cm / 28 °C / pH 7, flags extrapolation at 40 °C or H-Cell
    expect(report.applicabilityDomain).not.toBeNull();
    expect(
      checkConfigInApplicabilityDomain(fixture.baseConfig, report.applicabilityDomain!).inside
    ).toBe(true);
    const extrap = checkConfigInApplicabilityDomain(
      { ...fixture.baseConfig, temperatureK: 313.15, ph: 8.2 },
      report.applicabilityDomain!
    );
    expect(extrap.inside).toBe(false);
    expect(extrap.violations.length).toBeGreaterThanOrEqual(2);
  });

  it('Tier 1A auto-drops j_lim,O2 into 2-param subset when polarization data lacks a high-current knee', () => {
    // High-to-mid loads only (2000..150 Ω), nowhere near 6.2 A/m² O2 limit
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261215,
      noiseMv: 3.0,
      includeHalfCell: false,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.2,
      trueCathodeContactOhm: 28.0,
      trueCathodeJLimO2Apm2: 18.0,
    });
    const highLoadLines = fixture.csvText
      .split('\n')
      .filter((line, idx) => idx === 0 || !/,(50|30|18|10|5|2\.5),/.test(line));
    const ds = parseObservationCsv(
      highLoadLines.join('\n'),
      fixture.mapping,
      fixture.metadata,
      'alternating_loads'
    );
    expect(ds.accepted).toBe(true);

    const report = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
      autoDropJLimO2: true,
    });

    expect(report.ok).toBe(true);
    expect(report.autoDroppedJLimO2).toBe(true);
    expect(report.fittedParameters.map((p) => p.id)).toEqual([
      'log10_cathode_i0',
      'cathode_contact_ohm',
    ]);
    expect(report.fisherConditionNumber).toBeLessThan(100);
  });

  it('Tier 1B unlocks and recovers log10(i0_a) cleanly when half-cell potentials vs Ag/AgCl are provided', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261219,
      noiseMv: 4.0,
      includeHalfCell: true,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.35,
      trueCathodeContactOhm: 20.0,
      trueCathodeJLimO2Apm2: 6.2,
      trueLog10AnodeI0: -2.4,
    });
    const ds = parseObservationCsv(
      fixture.csvText,
      fixture.mapping,
      fixture.metadata,
      'alternating_loads'
    );
    expect(ds.accepted).toBe(true);

    const report = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1b_half_cell',
      splitStrategy: 'alternating_loads',
      autoDropJLimO2: true,
    });

    expect(report.ok).toBe(true);
    expect(report.fittedParameters.map((p) => p.id)).toEqual([
      'log10_cathode_i0',
      'log10_anode_i0',
      'cathode_contact_ohm',
      'cathode_jlim_o2',
    ]);
    expect(report.identifiabilityVerdict).toBe('well_conditioned');
    expect(report.fisherConditionNumber).toBeLessThan(100);

    const pAn = report.fittedParameters.find((p) => p.id === 'log10_anode_i0')!;
    expect(Math.abs(pAn.fittedValue - fixture.trueParams.log10AnodeI0!)).toBeLessThan(0.15);
    expect(report.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(6.0);
  });

  it('identifiability guard flags collinear i0_a without half-cell ref (κ_F > 1000) and blocks singular biological q_max (κ_F = ∞)', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261212,
      noiseMv: 4.0,
      includeHalfCell: false,
      includeSecondSpacingCondition: false,
    });
    const ds = parseObservationCsv(
      fixture.csvText,
      fixture.mapping,
      fixture.metadata,
      'alternating_loads'
    );
    const calGroups = assignCalibrationValidationSplit(ds.replicateGroups, 'alternating_loads').filter(
      (g) => g.splitRole === 'calibration'
    );

    // 1. Whole-cell collinearity: adding log10(i0_a) without half-cell reference potentials
    const collinearProbe = evaluateParameterSubsetIdentifiability(
      calGroups,
      ds.metadata,
      fixture.baseConfig,
      [
        {
          symbol: 'log10(i0_c)',
          bounds: [-6, 0],
          value: -2.35,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'cathode.exchangeCurrentDensityApm2',
                overrideValue: Math.pow(10, v),
                unit: 'A/m²',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
        {
          symbol: 'log10(i0_a)',
          bounds: [-6, 1],
          value: -1.4,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'anode.exchangeCurrentDensityApm2',
                overrideValue: Math.pow(10, v),
                unit: 'A/m²',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
        {
          symbol: 'R_contact',
          bounds: [0, 200],
          value: 22.0,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'cathode.contactResistanceOhm',
                overrideValue: v,
                unit: 'Ω',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
        {
          symbol: 'j_lim,O2',
          bounds: [0.5, 45],
          value: 6.2,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'cathode.limitingCurrentDensityApm2',
                overrideValue: v,
                unit: 'A/m²',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
      ],
      false
    );
    expect(collinearProbe.fisherConditionNumber).toBeGreaterThan(1000);
    expect(collinearProbe.verdict).toBe('ill_conditioned_or_non_identifiable');

    // 2. Structural non-identifiability (SCI-03):
    // First prove config.maxUptakeRatePerS (q_max) IS genuinely LIVE in supply-limited regimes (L1 & L2):
    const lowQCfgL1: SimulationConfig = {
      ...cloneConfig(fixture.baseConfig),
      externalResistanceOhm: 50,
      maxUptakeRatePerS: 2.0e-5,
    };
    const midQCfgL1: SimulationConfig = { ...cloneConfig(lowQCfgL1), maxUptakeRatePerS: 6.0e-5 };
    const zeroQCfgL1: SimulationConfig = { ...cloneConfig(lowQCfgL1), maxUptakeRatePerS: 0 };
    const outLowL1 = evaluateCircuit(createDevelopedReferenceState(lowQCfgL1), lowQCfgL1);
    const outMidL1 = evaluateCircuit(createDevelopedReferenceState(midQCfgL1), midQCfgL1);
    const outZeroL1 = evaluateCircuit(createDevelopedReferenceState(zeroQCfgL1), zeroQCfgL1);
    expect(outZeroL1.currentA).toBe(0);
    expect(outMidL1.currentA).toBeGreaterThan(outLowL1.currentA * 1.5);

    const lowQCfgL2: SimulationConfig = { ...cloneConfig(lowQCfgL1), fidelity: 'L2', anodeMaterialId: 'carbon-felt' };
    const midQCfgL2: SimulationConfig = { ...cloneConfig(midQCfgL1), fidelity: 'L2', anodeMaterialId: 'carbon-felt' };
    const zeroQCfgL2: SimulationConfig = { ...cloneConfig(zeroQCfgL1), fidelity: 'L2', anodeMaterialId: 'carbon-felt' };
    expect(evaluateCircuit(createDevelopedReferenceState(zeroQCfgL2), zeroQCfgL2).currentA).toBe(0);
    expect(
      evaluateCircuit(createDevelopedReferenceState(midQCfgL2), midQCfgL2).currentA
    ).toBeGreaterThan(
      evaluateCircuit(createDevelopedReferenceState(lowQCfgL2), lowQCfgL2).currentA * 1.2
    );

    // Second, prove that on a developed non-supply-limited polarization curve (at real active scale q_max = 3.8e-4),
    // biological q_max IS genuinely structurally non-identifiable (κ_F = Infinity) — NOT because q_max is dead!
    const bioSingularProbe = evaluateParameterSubsetIdentifiability(
      calGroups,
      ds.metadata,
      fixture.baseConfig,
      [
        {
          symbol: 'log10(i0_c)',
          bounds: [-6, 0],
          value: -2.35,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'cathode.exchangeCurrentDensityApm2',
                overrideValue: Math.pow(10, v),
                unit: 'A/m²',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
        {
          symbol: 'R_contact',
          bounds: [0, 200],
          value: 22.0,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            researchOverrides: [
              ...(cfg.researchOverrides ?? []),
              {
                parameterPath: 'cathode.contactResistanceOhm',
                overrideValue: v,
                unit: 'Ω',
                status: 'fitted',
                source: 'probe',
              },
            ],
          }),
        },
        {
          symbol: 'q_max_bio',
          bounds: [1.0e-4, 1.0e-3],
          value: 3.8e-4,
          applyToConfig: (cfg, v) => ({
            ...cloneConfig(cfg),
            maxUptakeRatePerS: v,
          }),
        },
      ],
      false
    );
    expect(bioSingularProbe.fisherConditionNumber).toBe(Number.POSITIVE_INFINITY);
    expect(bioSingularProbe.verdict).toBe('ill_conditioned_or_non_identifiable');
  });

  it('rejects calibration cleanly in L0 and round-trips CalibrationExportManifest JSON preserving OCV Infinity & privacy default', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261212,
      includeSecondSpacingCondition: false,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);

    const l0Report = runBoundedCalibration(
      ds,
      { ...fixture.baseConfig, fidelity: 'L0' },
      { tier: 'tier_1a_whole_cell', splitStrategy: 'alternating_loads' }
    );
    expect(l0Report.ok).toBe(false);
    expect(l0Report.errorCode).toBe('L0_UNSUPPORTED');

    const l1Report = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(l1Report.ok).toBe(true);

    // Privacy default: rawRows omitted unless explicitly opted in
    const manifestDefault = buildCalibrationExportManifest(fixture.baseConfig, ds, l1Report, false);
    expect(manifestDefault.rawRows).toBeUndefined();
    const jsonText = serializeSimulationJson(manifestDefault, 2);
    expect(jsonText).toContain('"rExtMaxOhm": "Infinity"');

    const parsed = parseSimulationJson<typeof manifestDefault>(jsonText);
    expect(parsed.report.applicabilityDomain?.rExtMaxOhm).toBe(Number.POSITIVE_INFINITY);
    expect(parsed.report.residuals[0].externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(parsed.report.fisherConditionNumber).toBeCloseTo(l1Report.fisherConditionNumber, 6);
  });

  it('executes runExperimentalCalibration off-thread through compute.worker.ts protocol cleanly', async () => {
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

      const fixture = generateSyntheticPolarizationFixture({
        seed: 20261212,
        includeSecondSpacingCondition: false,
      });
      const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);

      mockSelf.onmessage?.({
        data: {
          type: 'runExperimentalCalibration',
          jobId: 42,
          dataset: ds,
          baseConfig: fixture.baseConfig,
          tier: 'tier_1a_whole_cell',
          splitStrategy: 'alternating_loads',
        },
      } as MessageEvent<ComputeWorkerCommand>);

      vi.runAllTimers();

      const resultMsg = posted.find(
        (m): m is Extract<ComputeWorkerMessage, { type: 'calibrationResult' }> =>
          m.type === 'calibrationResult'
      );
      expect(resultMsg).toBeDefined();
      expect(resultMsg!.jobId).toBe(42);
      expect(resultMsg!.report.ok).toBe(true);
      expect(resultMsg!.report.identifiabilityVerdict).toBe('well_conditioned');
      expect(resultMsg!.report.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(6.0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconciles cross-topology calibration safely (blocking cross-topology override apply) and keeps published benchmarks invariant to session topology/overrides', () => {
    // 1. Published benchmark evaluation must be identical from Air-Cathode vs H-Cell & independent of session overrides
    const ahn = getPublishedBenchmarkById('ahn2013_anode_thickness')!;
    const evalFromAir = evaluatePublishedLiteratureBenchmark(ahn, {
      ...AIR_CATHODE_MFC_PRESET,
      researchOverrides: [
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 150,
          unit: 'Ω',
          status: 'illustrative',
          source: 'session-test',
        },
      ],
    });
    const evalFromHcell = evaluatePublishedLiteratureBenchmark(ahn, DUAL_CHAMBER_HCELL_PRESET);
    expect(evalFromAir.rows.length).toBe(evalFromHcell.rows.length);
    for (let i = 0; i < evalFromAir.rows.length; i++) {
      expect(evalFromAir.rows[i].predictedMaxPowerMWPerM2).toBeCloseTo(
        evalFromHcell.rows[i].predictedMaxPowerMWPerM2,
        9
      );
    }

    // 2. Air-Cathode dataset calibrated while active session is Dual-Chamber H-Cell: no crash, canApplyOverrides=false
    const airFixture = generateSyntheticPolarizationFixture({
      seed: 20261212,
      includeSecondSpacingCondition: false,
    });
    const airDs = parseObservationCsv(airFixture.csvText, airFixture.mapping, airFixture.metadata);
    const crossAirOnHcell = runBoundedCalibration(airDs, DUAL_CHAMBER_HCELL_PRESET, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(crossAirOnHcell.ok).toBe(true);
    expect(crossAirOnHcell.canApplyOverrides).toBe(false);
    expect(crossAirOnHcell.warnings.some((w) => w.includes('differs from active session topology'))).toBe(
      true
    );

    // 3. H-Cell dataset calibrated while active session is Air-Cathode: no crash, canApplyOverrides=false
    const hcellFixture = generateSyntheticPolarizationFixture({
      seed: 20261221,
      includeSecondSpacingCondition: false,
      baseConfig: { ...DUAL_CHAMBER_HCELL_PRESET, initialCodKgPerM3: 1.5, influentCodKgPerM3: 1.5 },
    });
    const hcellDs = parseObservationCsv(
      hcellFixture.csvText,
      hcellFixture.mapping,
      hcellFixture.metadata
    );
    const crossHcellOnAir = runBoundedCalibration(hcellDs, AIR_CATHODE_MFC_PRESET, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(crossHcellOnAir.ok).toBe(true);
    expect(crossHcellOnAir.canApplyOverrides).toBe(false);
  });

  it('runs L2 1D porous-anode Tier 1A calibration accurately in < 5 s via L1 warm-start & precomputed states', () => {
    const l2Base = {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L2' as const,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.008,
      anodeCollectorGeometry: 'back_plate' as const,
      initialCodKgPerM3: 1.5,
      influentCodKgPerM3: 1.5,
    };
    const l2Fixture = generateSyntheticPolarizationFixture({
      seed: 20261222,
      noiseMv: 3.5,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.3,
      trueCathodeContactOhm: 24.0,
      trueCathodeJLimO2Apm2: 6.0,
      baseConfig: l2Base,
    });
    const ds = parseObservationCsv(l2Fixture.csvText, l2Fixture.mapping, l2Fixture.metadata);
    expect(ds.accepted).toBe(true);

    const t0 = performance.now();
    const report = runBoundedCalibration(ds, l2Base, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    const elapsedMs = performance.now() - t0;

    expect(report.ok).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
    expect(report.identifiabilityVerdict).toBe('well_conditioned');
    expect(report.fisherConditionNumber).toBeLessThan(100);
    expect(report.calibratedMetrics.validation.rmseV * 1000).toBeLessThan(6.0);
  });

  it('Issue #20: blocks canApplyOverrides on forced nonconvergence, detects stale reports after topology/config edits, and discloses weak held-out validation', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261231,
      noiseMv: 2.5,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.4,
      trueCathodeContactOhm: 22.0,
      trueCathodeJLimO2Apm2: 6.0,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    expect(ds.accepted).toBe(true);

    // 1. Forced nonconvergence via maxIterations: 1 -> converged=false MUST block canApplyOverrides
    const nonConv = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
      maxIterations: 1,
    });
    expect(nonConv.ok).toBe(true);
    expect(nonConv.converged).toBe(false);
    expect(nonConv.canApplyOverrides).toBe(false);
    expect(nonConv.warnings.some((w) => /did not converge/i.test(w))).toBe(true);

    // 2. Converged fit -> stale detection triggers on topology/fidelity/material edit, NOT on applying fitted overrides
    const conv = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(conv.ok).toBe(true);
    expect(conv.converged).toBe(true);
    expect(conv.canApplyOverrides).toBe(true);
    expect(conv.calibratedConfigSignature).toBe(buildCalibrationConfigSignature(fixture.baseConfig));
    expect(isCalibrationReportStaleForConfig(conv, fixture.baseConfig)).toBe(false);
    expect(
      isCalibrationReportStaleForConfig(conv, {
        ...fixture.baseConfig,
        researchOverrides: [...conv.recommendedOverrides],
      })
    ).toBe(false);
    expect(
      isCalibrationReportStaleForConfig(conv, {
        ...fixture.baseConfig,
        fidelity: 'L2',
      })
    ).toBe(true);
    expect(
      isCalibrationReportStaleForConfig(conv, {
        ...fixture.baseConfig,
        topology: 'dual-chamber-hcell',
      })
    ).toBe(true);
    expect(
      isCalibrationReportStaleForConfig(conv, {
        ...fixture.baseConfig,
        anodeMaterialId: 'carbon-felt',
      })
    ).toBe(true);

    // 3. Weak held-out validation disclosure: shift held-out load voltages strongly to trigger explicit warning
    const rawLines = fixture.csvText.split('\n');
    const hdr = rawLines[0].split(',');
    const rIdx = hdr.findIndex((h) => /R_ext/i.test(h));
    const vIdx = hdr.findIndex((h) => /^V_mV/i.test(h));
    const iIdx = hdr.findIndex((h) => /^I_mA/i.test(h));
    const pIdx = hdr.findIndex((h) => /^P_mW/i.test(h));
    const splitPreview = assignCalibrationValidationSplit(ds.replicateGroups, 'alternating_loads');
    const heldOutR = new Set(
      splitPreview
        .filter((g) => g.splitRole === 'validation' && Number.isFinite(g.externalResistanceOhm))
        .map((g) => Math.round(g.externalResistanceOhm!))
    );
    const shiftedRows = rawLines.map((line, idx) => {
      if (idx === 0 || !line.trim()) return line;
      const cols = line.split(',');
      const rExt = Number(cols[rIdx]);
      if (Number.isFinite(rExt) && heldOutR.has(Math.round(rExt))) {
        const vMv = Math.max(8, Number(cols[vIdx]) * 0.45);
        const iMa = vMv / rExt;
        const pMwM2 = (vMv * iMa) / (fixture.metadata.anodeAreaM2 * 1000);
        cols[vIdx] = vMv.toFixed(2);
        if (iIdx >= 0) cols[iIdx] = iMa.toFixed(4);
        if (pIdx >= 0) cols[pIdx] = pMwM2.toFixed(2);
        return cols.join(',');
      }
      return line;
    });
    const weakDs = parseObservationCsv(shiftedRows.join('\n'), fixture.mapping, fixture.metadata);
    expect(weakDs.accepted).toBe(true);
    const weakReport = runBoundedCalibration(weakDs, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(weakReport.ok).toBe(true);
    expect(weakReport.weakValidationWarning).toBe(true);
    expect(weakReport.warnings.some((w) => /Weak held-out validation/i.test(w))).toBe(true);
  });

  it('Issue #20: keeps mixed singleton (n=1) and replicate (n=3) WLS weights consistent in both objective and Fisher matrix', () => {
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261233,
      noiseMv: 3.0,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.4,
      trueCathodeContactOhm: 22.0,
      trueCathodeJLimO2Apm2: 6.0,
    });
    // Strip replicates 2 & 3 from alternating loads so dataset mixes n=1 and n=3 groups
    const lines = fixture.csvText.split('\n');
    const hdr = lines[0].split(',');
    const rIdx = hdr.findIndex((h) => /R_ext/i.test(h));
    const distinctLoads: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const rk = lines[i].split(',')[rIdx];
      if (!distinctLoads.includes(rk)) distinctLoads.push(rk);
    }
    const singletonLoads = new Set(distinctLoads.filter((_, idx) => idx % 2 === 1));
    const seen = new Map<string, number>();
    const mixed = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const rKey = line.split(',')[rIdx];
      const count = (seen.get(rKey) ?? 0) + 1;
      seen.set(rKey, count);
      if (!singletonLoads.has(rKey) || count === 1) {
        mixed.push(line);
      }
    }
    const ds = parseObservationCsv(mixed.join('\n'), fixture.mapping, fixture.metadata);
    expect(ds.accepted).toBe(true);
    expect(ds.replicateGroups.some((g) => g.n === 1)).toBe(true);
    expect(ds.replicateGroups.some((g) => g.n >= 2)).toBe(true);

    const report = runBoundedCalibration(ds, fixture.baseConfig, {
      tier: 'tier_1a_whole_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(report.ok).toBe(true);
    expect(report.converged).toBe(true);
    expect(report.identifiabilityVerdict).toBe('well_conditioned');
    expect(Number.isFinite(report.fisherConditionNumber)).toBe(true);
    expect(report.fisherConditionNumber).toBeLessThan(100);
    for (const p of report.fittedParameters) {
      expect(Number.isFinite(p.standardError)).toBe(true);
      expect(Number.isFinite(p.ci95HalfWidth)).toBe(true);
    }
  });
});
