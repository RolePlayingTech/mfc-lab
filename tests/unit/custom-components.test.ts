import { describe, expect, it } from 'vitest';
import {
  cloneCustomCathodeProfile,
  cloneCustomMembraneProfile,
  createCustomCathodeProfile,
  createCustomCathodeRevision,
  createCustomMembraneProfile,
  createCustomMembraneRevision,
  createEmptyCustomCathodeLibrary,
  createEmptyCustomMembraneLibrary,
  exportCustomCathodeLibraryJson,
  exportCustomMembraneLibraryJson,
  parseImportedCustomCathodeJson,
  parseImportedCustomMembraneJson,
  upsertCustomCathodeInStore,
  upsertCustomMembraneInStore,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../../src/data/catalogs/customComponents.ts';
import {
  createCustomCathodeDraftFromBuiltIn,
  createCustomMembraneDraftFromBuiltIn,
  resolveCathodeMaterial,
  resolveMembraneMaterial,
} from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  computeMatchedMaterialComparison,
  diffExperimentConfig,
} from '../../src/simulation/analytics.ts';
import { buildCalibrationConfigSignature } from '../../src/simulation/calibration.ts';
import {
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
  evaluateCircuit,
  resolveMembraneSeparator,
  validateConfig,
} from '../../src/simulation/engine.ts';
import { validateStrictCurrentSimulationConfig } from '../../src/simulation/serialization.ts';
import {
  evaluateControlledMatrixRow,
  resolveSweepParameterDomain,
  runSweep1D,
} from '../../src/simulation/sweeps.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';

describe('Custom Cathode & Custom Membrane / Separator Profiles (L0 / L1 / L2)', () => {
  it('couples custom cathode kinetics, ASR, and loading into L1 & L2 while keeping L0 invariant', () => {
    const baseDraft = createCustomCathodeDraftFromBuiltIn('pt-c', 'Lab Carbon-Fe Cathode');
    const lowActDraft = {
      ...baseDraft,
      solverParameters: {
        ...baseDraft.solverParameters,
        exchangeCurrentDensityApm2: {
          ...baseDraft.solverParameters.exchangeCurrentDensityApm2,
          value: 1e-5,
          status: 'measured' as const,
        },
        transferCoefficientAlpha: {
          ...baseDraft.solverParameters.transferCoefficientAlpha,
          value: 0.42,
          status: 'measured' as const,
        },
        areaSpecificResistanceOhmM2: {
          ...baseDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.002, // 20 Ω·cm²
          status: 'measured' as const,
        },
      },
    };
    const rev1 = createCustomCathodeProfile(lowActDraft);
    expect(validateCustomCathodeProfile(rev1, { verifyContentHash: true }).valid).toBe(true);

    const highActRev2 = createCustomCathodeRevision(rev1, {
      ...lowActDraft,
      solverParameters: {
        ...lowActDraft.solverParameters,
        exchangeCurrentDensityApm2: {
          ...lowActDraft.solverParameters.exchangeCurrentDensityApm2,
          value: 0.05,
        },
        areaSpecificResistanceOhmM2: {
          ...lowActDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.0004,
        },
      },
    });
    expect(highActRev2.profileId).toBe(rev1.profileId);
    expect(highActRev2.revisionNumber).toBe(2);
    expect(highActRev2.parentRevisionId).toBe(rev1.revisionId);
    expect(highActRev2.contentHash).not.toBe(rev1.contentHash);

    const cfgLow: SimulationConfig = {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L1',
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: rev1.profileId,
      customCathodeProfile: rev1,
      catalystLoadingMgPerCm2: rev1.solverParameters.referenceLoadingMgPerCm2.value,
    };
    const cfgHigh: SimulationConfig = {
      ...cfgLow,
      customCathodeProfile: highActRev2,
    };

    expect(validateConfig(cfgLow).valid).toBe(true);
    expect(validateConfig(cfgHigh).valid).toBe(true);
    expect(resolveCathodeMaterial(cfgLow).name).toBe('Lab Carbon-Fe Cathode');

    // L1 responds physically to higher custom cathode i_0 and lower ASR
    const snapLowL1 = buildSnapshot(createDevelopedReferenceState(cfgLow), cfgLow, 'reference');
    const snapHighL1 = buildSnapshot(createDevelopedReferenceState(cfgHigh), cfgHigh, 'reference');
    expect(snapHighL1.powerDensityMWPerM2).toBeGreaterThan(snapLowL1.powerDensityMWPerM2);
    expect(Math.abs(snapLowL1.outputs.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);

    // L2 responds physically as well
    const cfgLowL2: SimulationConfig = { ...cfgLow, fidelity: 'L2', anodeMaterialId: 'carbon-felt', anodeThicknessM: 0.0064 };
    const cfgHighL2: SimulationConfig = { ...cfgHigh, fidelity: 'L2', anodeMaterialId: 'carbon-felt', anodeThicknessM: 0.0064 };
    const snapLowL2 = buildSnapshot(createDevelopedReferenceState(cfgLowL2), cfgLowL2, 'reference');
    const snapHighL2 = buildSnapshot(createDevelopedReferenceState(cfgHighL2), cfgHighL2, 'reference');
    expect(snapHighL2.powerDensityMWPerM2).toBeGreaterThan(snapLowL2.powerDensityMWPerM2);
    expect(snapHighL2.l2Profile?.converged).toBe(true);

    // L0 stays strictly independent of cathode materials
    const cfgLowL0: SimulationConfig = { ...cfgLow, fidelity: 'L0' };
    const cfgHighL0: SimulationConfig = { ...cfgHigh, fidelity: 'L0' };
    expect(evaluateCircuit(createDevelopedReferenceState(cfgLowL0), cfgLowL0).powerW).toBeCloseTo(
      evaluateCircuit(createDevelopedReferenceState(cfgHighL0), cfgHighL0).powerW,
      12
    );

    // Revision change is detected in structural config diff & calibration identity
    const diff = diffExperimentConfig(cfgHigh, cfgLow);
    expect(diff.severity).toBe('structural');
    expect(diff.fields.some((f) => f.key === 'customCathodeProfile')).toBe(true);
    expect(buildCalibrationConfigSignature(cfgLow)).not.toBe(
      buildCalibrationConfigSignature(cfgHigh)
    );
  });

  it('routes custom membranes strictly through resolveMembraneSeparator with adjustable thickness & unknown k_O2 safety', () => {
    const baseDraft = createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'Lab Clay Ceramic 3mm');
    const rev = createCustomMembraneProfile({
      ...baseDraft,
      solverParameters: {
        ...baseDraft.solverParameters,
        referenceThicknessM: {
          ...baseDraft.solverParameters.referenceThicknessM,
          value: 0.003,
          status: 'measured',
        },
        thicknessMode: 'adjustable',
        adjustableRangeM: [0.001, 0.008],
        thicknessIndependentAsrFraction: {
          ...baseDraft.solverParameters.thicknessIndependentAsrFraction,
          value: 0.0,
        },
        areaSpecificResistanceOhmM2: {
          ...baseDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.015, // 150 Ω·cm²
          status: 'measured',
        },
        oxygenPermeabilityMPerS: {
          ...baseDraft.solverParameters.oxygenPermeabilityMPerS,
          value: 2.4e-6,
          status: 'measured',
        },
      },
    });
    expect(validateCustomMembraneProfile(rev, { verifyContentHash: true }).valid).toBe(true);

    const cfg3mm: SimulationConfig = {
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: rev.profileId,
      customMembraneProfile: rev,
      membraneThicknessM: 0.003,
    };
    const cfg6mm: SimulationConfig = {
      ...cfg3mm,
      membraneThicknessM: 0.006,
    };

    expect(validateConfig(cfg3mm).valid).toBe(true);
    expect(validateConfig(cfg6mm).valid).toBe(true);
    expect(resolveMembraneMaterial(cfg3mm).name).toBe('Lab Clay Ceramic 3mm');

    // Doubling thickness with φ = 0 doubles ASR and halves k_O2
    const sep3 = resolveMembraneSeparator(cfg3mm);
    const sep6 = resolveMembraneSeparator(cfg6mm);
    expect(sep6.asr25COhmM2).toBeCloseTo(sep3.asr25COhmM2 * 2, 10);
    expect(sep6.oxygenTransferMPerS).toBeCloseTo((sep3.oxygenTransferMPerS ?? 0) * 0.5, 12);
    expect(sep6.resistanceOhm).toBeCloseTo(sep3.resistanceOhm * 2, 10);

    // Out-of-domain membrane thickness is rejected by validateConfig
    expect(validateConfig({ ...cfg3mm, membraneThicknessM: 0.012 }).valid).toBe(false);

    // Unknown k_O2 keeps value === null (unknown !== 0) and emits warning
    const revUnk = createCustomMembraneRevision(rev, {
      ...rev,
      solverParameters: {
        ...rev.solverParameters,
        oxygenPermeabilityMPerS: {
          value: null,
          unit: 'm/s',
          status: 'unknown',
          basis: 'projected_area',
          source: 'Unmeasured',
        },
      },
    });
    const unkCheck = validateCustomMembraneProfile(revUnk, { verifyContentHash: true });
    expect(unkCheck.valid).toBe(true);
    expect(unkCheck.warnings).toContain('custom_membrane_ko2_unknown');
    expect(resolveMembraneSeparator({ ...cfg3mm, customMembraneProfile: revUnk }).oxygenTransferMPerS).toBeNull();
  });

  it('rejects tampered content hashes, missing inline profiles, and stray custom profiles on built-in IDs', () => {
    const catRev = createCustomCathodeProfile(createCustomCathodeDraftFromBuiltIn('pt-c', 'Tamper Test Cat'));
    const memRev = createCustomMembraneProfile(createCustomMembraneDraftFromBuiltIn('nafion-117', 'Tamper Test Mem'));

    // Missing inline profile for custom ID
    expect(
      validateConfig({ ...AIR_CATHODE_MFC_PRESET, cathodeMaterialId: catRev.profileId }).valid
    ).toBe(false);
    expect(
      validateConfig({ ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: memRev.profileId }).valid
    ).toBe(false);

    // Tampered contentHash rejected
    const tamperedCat = {
      ...cloneCustomCathodeProfile(catRev),
      solverParameters: {
        ...catRev.solverParameters,
        exchangeCurrentDensityApm2: {
          ...catRev.solverParameters.exchangeCurrentDensityApm2,
          value: 4.5,
        },
      },
    };
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        cathodeMaterialId: catRev.profileId,
        customCathodeProfile: tamperedCat,
      }).valid
    ).toBe(false);

    const tamperedMem = {
      ...cloneCustomMembraneProfile(memRev),
      solverParameters: {
        ...memRev.solverParameters,
        areaSpecificResistanceOhmM2: {
          ...memRev.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.5,
        },
      },
    };
    expect(
      validateConfig({
        ...DUAL_CHAMBER_HCELL_PRESET,
        membraneMaterialId: memRev.profileId,
        customMembraneProfile: tamperedMem,
      }).valid
    ).toBe(false);

    // Stray custom profile attached to built-in ID rejected
    expect(
      validateConfig({
        ...AIR_CATHODE_MFC_PRESET,
        cathodeMaterialId: 'pt-c',
        customCathodeProfile: catRev,
      }).valid
    ).toBe(false);
    expect(
      validateConfig({
        ...DUAL_CHAMBER_HCELL_PRESET,
        membraneMaterialId: 'nafion-117',
        customMembraneProfile: memRev,
      }).valid
    ).toBe(false);

    // Serialization round-trip preserves valid custom profiles cleanly
    const validCombined = cloneConfig({
      ...DUAL_CHAMBER_HCELL_PRESET,
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: catRev.profileId,
      customCathodeProfile: catRev,
      catalystLoadingMgPerCm2: catRev.solverParameters.referenceLoadingMgPerCm2.value,
      membraneMaterialId: memRev.profileId,
      customMembraneProfile: memRev,
      membraneThicknessM: null,
    });
    const roundTrip = validateStrictCurrentSimulationConfig(
      JSON.parse(JSON.stringify(validCombined)),
      undefined,
      'test'
    );
    expect(roundTrip.valid).toBe(true);
    expect(roundTrip.config?.customCathodeProfile?.contentHash).toBe(catRev.contentHash);
    expect(roundTrip.config?.customMembraneProfile?.contentHash).toBe(memRev.contentHash);
  });

  it('supports matched comparison & batch matrix with active custom cathodes and 1D sweeps on custom membranes', () => {
    const baseCatDraft = createCustomCathodeDraftFromBuiltIn('pt-c', 'Custom MnO2-C');
    const customCatA = createCustomCathodeProfile({
      ...baseCatDraft,
      solverParameters: {
        ...baseCatDraft.solverParameters,
        exchangeCurrentDensityApm2: {
          ...baseCatDraft.solverParameters.exchangeCurrentDensityApm2,
          value: 5e-4,
          status: 'measured',
        },
        areaSpecificResistanceOhmM2: {
          ...baseCatDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.0018,
          status: 'measured',
        },
      },
    });
    const customCatB = createCustomCathodeProfile({
      ...baseCatDraft,
      name: 'Custom High-Act Fe-N-C',
      solverParameters: {
        ...baseCatDraft.solverParameters,
        exchangeCurrentDensityApm2: {
          ...baseCatDraft.solverParameters.exchangeCurrentDensityApm2,
          value: 0.04,
          status: 'measured',
        },
        areaSpecificResistanceOhmM2: {
          ...baseCatDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.0005,
          status: 'measured',
        },
      },
    });

    const cfgWithCustomCat: SimulationConfig = {
      ...AIR_CATHODE_MFC_PRESET,
      cathodeAssemblyPresetId: null,
      cathodeMaterialId: customCatA.profileId,
      customCathodeProfile: customCatA,
      catalystLoadingMgPerCm2: customCatA.solverParameters.referenceLoadingMgPerCm2.value,
    };

    // 1. Matched compare: active custom cathode vs built-in Pt/C must clear stray customCathodeProfile on side B
    const cmpBuiltIn = computeMatchedMaterialComparison(cfgWithCustomCat, 'cathode', 'pt-c', 7);
    expect(cmpBuiltIn.sideA.isCustom).toBe(true);
    expect(cmpBuiltIn.sideA.customRevisionId).toBe(customCatA.revisionId);
    expect(cmpBuiltIn.sideA.materialName).toBe('Custom MnO2-C');
    expect(cmpBuiltIn.sideB.materialId).toBe('pt-c');
    expect(cmpBuiltIn.sideB.config.customCathodeProfile).toBeNull();
    expect(validateConfig(cmpBuiltIn.sideB.config).valid).toBe(true);

    // 2. Matched compare: custom cathode A vs custom cathode B
    const cmpCustomB = computeMatchedMaterialComparison(
      cfgWithCustomCat,
      'cathode',
      customCatB.profileId,
      7,
      undefined,
      { compareCustomCathodeProfile: customCatB }
    );
    expect(cmpCustomB.sideB.isCustom).toBe(true);
    expect(cmpCustomB.sideB.materialName).toBe('Custom High-Act Fe-N-C');
    expect(cmpCustomB.sideB.polarizationAnalysis.fixedLoadPowerDensityMWpm2).toBeGreaterThan(
      cmpCustomB.sideA.polarizationAnalysis.fixedLoadPowerDensityMWpm2
    );

    // 3. Controlled batch matrix: built-in candidate must NOT throw stray customCathodeProfile error, and custom B resolves cleanly
    const rowBuiltIn = evaluateControlledMatrixRow(
      {
        baseConfig: cfgWithCustomCat,
        category: 'cathode',
        itemIds: ['pt-c', customCatB.profileId],
        customCathodeProfiles: [customCatA, customCatB],
      },
      'pt-c'
    );
    expect(rowBuiltIn.evaluatedConfig.customCathodeProfile).toBeNull();
    expect(validateConfig(rowBuiltIn.evaluatedConfig).valid).toBe(true);

    const rowCustomB = evaluateControlledMatrixRow(
      {
        baseConfig: cfgWithCustomCat,
        category: 'cathode',
        itemIds: ['pt-c', customCatB.profileId],
        customCathodeProfiles: [customCatA, customCatB],
      },
      customCatB.profileId
    );
    expect(rowCustomB.name).toContain('Custom High-Act Fe-N-C');
    expect(rowCustomB.evaluatedConfig.customCathodeProfile?.contentHash).toBe(customCatB.contentHash);

    // 4. 1D membraneThicknessM sweep over an adjustable custom membrane
    const memDraft = createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'Sweep Ceramic');
    const customMem = createCustomMembraneProfile({
      ...memDraft,
      solverParameters: {
        ...memDraft.solverParameters,
        referenceThicknessM: { ...memDraft.solverParameters.referenceThicknessM, value: 0.002 },
        thicknessMode: 'adjustable',
        adjustableRangeM: [0.001, 0.005],
        thicknessIndependentAsrFraction: {
          ...memDraft.solverParameters.thicknessIndependentAsrFraction,
          value: 0.0,
        },
        areaSpecificResistanceOhmM2: {
          ...memDraft.solverParameters.areaSpecificResistanceOhmM2,
          value: 0.01,
        },
      },
    });
    const cfgMem: SimulationConfig = {
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: customMem.profileId,
      customMembraneProfile: customMem,
      membraneThicknessM: 0.002,
    };
    const dom = resolveSweepParameterDomain(cfgMem, 'membraneThicknessM');
    expect(dom.adjustable).toBe(true);
    expect(dom.displayUnit).toBe('mm');
    expect(dom.min).toBeCloseTo(0.001, 9);
    expect(dom.max).toBeCloseTo(0.005, 9);

    const sweep = runSweep1D<'membraneThicknessM'>({
      baseConfig: cfgMem,
      parameterId: 'membraneThicknessM',
      min: 0.001,
      max: 0.005,
      steps: 5,
      spacing: 'linear',
      mode: 'reference',
      computePolarization: false,
    });
    expect(sweep.points.length).toBe(5);
    expect(sweep.points[4].ohmicResistanceOhm).toBeGreaterThan(sweep.points[0].ohmicResistanceOhm);
  });

  it('round-trips validated JSON export/import for custom cathodes & membranes and rejects tampered or malformed bundles', () => {
    const catRev = createCustomCathodeProfile(
      createCustomCathodeDraftFromBuiltIn('mno2', 'Exported MnO2 Cathode')
    );
    const catStore = upsertCustomCathodeInStore(createEmptyCustomCathodeLibrary(), catRev);
    const catJson = exportCustomCathodeLibraryJson(catStore);
    const catImported = parseImportedCustomCathodeJson(catJson);
    expect(catImported.ok).toBe(true);
    expect(catImported.revisions).toHaveLength(1);
    expect(catImported.revisions[0].contentHash).toBe(catRev.contentHash);

    // Reject wrong bundle kind (cross-importing cathode JSON into membrane parser)
    expect(parseImportedCustomMembraneJson(catJson).ok).toBe(false);
    // Reject malformed JSON
    expect(parseImportedCustomCathodeJson('{bad json').ok).toBe(false);
    // Reject tampered contentHash inside JSON (valid in-domain value, wrong hash)
    const tamperedCatBundle = JSON.parse(catJson);
    tamperedCatBundle.profiles[catRev.profileId][0].solverParameters.exchangeCurrentDensityApm2.value = 2.5;
    const tamperedCatRes = parseImportedCustomCathodeJson(JSON.stringify(tamperedCatBundle));
    expect(tamperedCatRes.ok).toBe(false);
    expect(tamperedCatRes.errors.some((e) => e.includes('contentHash'))).toBe(true);

    // Reject out-of-domain value explicitly
    tamperedCatBundle.profiles[catRev.profileId][0].solverParameters.exchangeCurrentDensityApm2.value = 9.5;
    expect(parseImportedCustomCathodeJson(JSON.stringify(tamperedCatBundle)).ok).toBe(false);

    // Membrane round-trip + tampered rejection
    const memRev = createCustomMembraneProfile(
      createCustomMembraneDraftFromBuiltIn('nafion-117', 'Exported PEM')
    );
    const memStore = upsertCustomMembraneInStore(createEmptyCustomMembraneLibrary(), memRev);
    const memJson = exportCustomMembraneLibraryJson(memStore);
    const memImported = parseImportedCustomMembraneJson(memJson);
    expect(memImported.ok).toBe(true);
    expect(memImported.revisions).toHaveLength(1);
    expect(memImported.revisions[0].contentHash).toBe(memRev.contentHash);

    expect(parseImportedCustomCathodeJson(memJson).ok).toBe(false);
    const tamperedMemBundle = JSON.parse(memJson);
    tamperedMemBundle.profiles[memRev.profileId][0].solverParameters.areaSpecificResistanceOhmM2.value = 0.25;
    const tamperedMemRes = parseImportedCustomMembraneJson(JSON.stringify(tamperedMemBundle));
    expect(tamperedMemRes.ok).toBe(false);
    expect(tamperedMemRes.errors.some((e) => e.includes('contentHash'))).toBe(true);
  });
});
