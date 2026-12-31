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
  loadCustomCathodeLibrary,
  loadCustomMembraneLibrary,
  parseImportedCustomCathodeJson,
  parseImportedCustomMembraneJson,
  saveCustomCathodeLibrary,
  saveCustomMembraneLibrary,
  upsertCustomCathodeInStore,
  upsertCustomMembraneInStore,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../../src/data/catalogs/customComponents.ts';
import {
  createCustomAnodeProfile,
  createEmptyCustomAnodeLibrary,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  importCustomAnodesJson,
  loadCustomAnodeLibrary,
  saveCustomAnodeLibrary,
  setCustomAnodeArchivedInStore,
  upsertCustomAnodeRevisionInStore,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  buildCustomLibraryRecoveryExport,
  classifyStorageError,
  createInitialCustomPersistenceState,
  formatCustomMaterialDisplayName,
  formatCustomMaterialRevisionDetail,
  getFailedCustomLibraries,
  hasUnsavedCustomLibraryFailures,
  isCustomLibrarySessionOnly,
  normalizeCustomPersistOutcome,
  recordCustomPersistenceOutcome,
  retryAllFailedCustomLibraries,
  retryCustomLibraryPersist,
} from '../../src/data/catalogs/customPersistence.ts';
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

  it('Issue #65 regression: saveCustomAnodeLibrary/Cathode/Membrane return unified structured CustomLibraryPersistResult with explicit errorKind on denied and quota failures', () => {
    const anodeRev = createCustomAnodeProfile({
      ...ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('pl'),
      name: 'filc węglowy',
      isIllustrativeTemplate: false,
    });
    const anodeStore = upsertCustomAnodeRevisionInStore(createEmptyCustomAnodeLibrary(), anodeRev);
    const catRev = createCustomCathodeProfile(
      createCustomCathodeDraftFromBuiltIn('plain-carbon', 'filc węglowy')
    );
    const catStore = upsertCustomCathodeInStore(createEmptyCustomCathodeLibrary(), catRev);
    const memRev = createCustomMembraneProfile(
      createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'terakota 4 mm')
    );
    const memStore = upsertCustomMembraneInStore(createEmptyCustomMembraneLibrary(), memRev);

    const quotaStorage = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        throw err;
      },
    };
    const deniedStorage = {
      getItem: () => {
        const err = new Error('Access to localStorage is denied');
        err.name = 'SecurityError';
        throw err;
      },
      setItem: () => {
        const err = new Error('Access to localStorage is denied');
        err.name = 'SecurityError';
        throw err;
      },
    };

    const anodeQuota = saveCustomAnodeLibrary(anodeStore, quotaStorage);
    expect(anodeQuota.ok).toBe(false);
    if (!anodeQuota.ok) {
      expect(anodeQuota.library).toBe('anode');
      expect(anodeQuota.errorKind).toBe('quota');
      expect(anodeQuota.retryable).toBe(true);
    }

    const catDenied = saveCustomCathodeLibrary(catStore, deniedStorage);
    expect(catDenied.ok).toBe(false);
    if (!catDenied.ok) {
      expect(catDenied.library).toBe('cathode');
      expect(catDenied.errorKind).toBe('denied');
      expect(catDenied.retryable).toBe(true);
    }

    const memQuota = saveCustomMembraneLibrary(memStore, quotaStorage);
    expect(memQuota.ok).toBe(false);
    if (!memQuota.ok) {
      expect(memQuota.library).toBe('membrane');
      expect(memQuota.errorKind).toBe('quota');
      expect(memQuota.retryable).toBe(true);
    }

    // Prior persisted revision survives reload after failed write
    const map = new Map<string, string>();
    let failNext = false;
    const flakyStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failNext) {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        map.set(k, v);
      },
    };
    const initialSave = saveCustomCathodeLibrary(catStore, flakyStorage);
    expect(initialSave.ok).toBe(true);

    const rev2 = createCustomCathodeRevision(catRev, { ...catRev, name: 'filc węglowy v2' });
    const storeV2 = upsertCustomCathodeInStore(catStore, rev2);
    failNext = true;
    const failedSave = saveCustomCathodeLibrary(storeV2, flakyStorage);
    expect(failedSave.ok).toBe(false);

    const reloaded = loadCustomCathodeLibrary(flakyStorage);
    expect(reloaded.profiles[catRev.profileId]).toHaveLength(1);
    expect(reloaded.profiles[catRev.profileId][0].revisionId).toBe(catRev.revisionId);
    expect(reloaded.profiles[catRev.profileId][0].name).toBe('filc węglowy');

    // Prior persisted membrane & anode revisions also survive failed writes cleanly
    const memMap = new Map<string, string>();
    let failMem = false;
    const flakyMemStorage = {
      getItem: (k: string) => memMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failMem) {
          const err = new Error('Storage access denied');
          err.name = 'SecurityError';
          throw err;
        }
        memMap.set(k, v);
      },
    };
    expect(saveCustomMembraneLibrary(memStore, flakyMemStorage).ok).toBe(true);
    const memRev2 = createCustomMembraneRevision(memRev, { ...memRev, name: 'terakota 6 mm' });
    failMem = true;
    const memFailRes = saveCustomMembraneLibrary(
      upsertCustomMembraneInStore(memStore, memRev2),
      flakyMemStorage
    );
    expect(memFailRes.ok).toBe(false);
    if (!memFailRes.ok) {
      expect(memFailRes.errorKind).toBe('denied');
    }
    const reloadedMem = loadCustomMembraneLibrary(flakyMemStorage);
    expect(reloadedMem.profiles[memRev.profileId]).toHaveLength(1);
    expect(reloadedMem.profiles[memRev.profileId][0].revisionId).toBe(memRev.revisionId);

    const anodeMap = new Map<string, string>();
    let failAnode = false;
    const flakyAnodeStorage = {
      getItem: (k: string) => anodeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failAnode) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        anodeMap.set(k, v);
      },
    };
    expect(saveCustomAnodeLibrary(anodeStore, flakyAnodeStorage).ok).toBe(true);
    failAnode = true;
    const archivedFail = saveCustomAnodeLibrary(
      setCustomAnodeArchivedInStore(anodeStore, anodeRev.profileId, true),
      flakyAnodeStorage
    );
    expect(archivedFail.ok).toBe(false);
    const reloadedAnode = loadCustomAnodeLibrary(flakyAnodeStorage);
    expect(reloadedAnode.profiles[anodeRev.profileId].archived).toBe(false);
    expect(reloadedAnode.profiles[anodeRev.profileId].revisions).toHaveLength(1);
  });

  it('Issue #65 & #64B: normalizes both legacy return shapes (truthy {ok:false} & boolean), handles simultaneous multi-library failures, retry without duplicates, JSON recovery, and exact user display names', () => {
    // 1. Both legacy return shapes normalized explicitly (NEVER infer success from object truthiness!)
    const legacyFailObj = { ok: false, error: 'QuotaExceededError: storage limit reached' };
    expect(Boolean(legacyFailObj)).toBe(true); // Trap that caused #65!
    const normObjFail = normalizeCustomPersistOutcome('anode', legacyFailObj);
    expect(normObjFail.ok).toBe(false);
    if (!normObjFail.ok) {
      expect(normObjFail.errorKind).toBe('quota');
      expect(normObjFail.retryable).toBe(true);
    }

    const normBoolFalse = normalizeCustomPersistOutcome('cathode', false);
    expect(normBoolFalse.ok).toBe(false);
    const normBoolTrue = normalizeCustomPersistOutcome('membrane', true);
    expect(normBoolTrue.ok).toBe(true);
    expect(normalizeCustomPersistOutcome('anode', null).ok).toBe(false);
    expect(normalizeCustomPersistOutcome('anode', undefined).ok).toBe(false);

    // Error classification: denied, quota (name + legacy code 22 + Firefox NS_ERROR), serialization
    expect(classifyStorageError({ name: 'SecurityError', message: 'Access denied' }).errorKind).toBe('denied');
    expect(classifyStorageError({ name: 'NS_ERROR_DOM_QUOTA_REACHED', message: '' }).errorKind).toBe('quota');
    expect(classifyStorageError({ code: 22, message: 'full' }).errorKind).toBe('quota');
    expect(classifyStorageError(new TypeError('Converting circular structure to JSON')).errorKind).toBe(
      'serialization'
    );
    expect(classifyStorageError(new TypeError('Converting circular structure to JSON')).retryable).toBe(
      false
    );

    // Serialization failure inside saveCustomAnodeLibrary classifies cleanly as non-retryable serialization
    const circularStore = createEmptyCustomAnodeLibrary() as unknown as Record<string, unknown>;
    circularStore.self = circularStore;
    const serRes = saveCustomAnodeLibrary(
      circularStore as unknown as ReturnType<typeof createEmptyCustomAnodeLibrary>,
      { getItem: () => null, setItem: () => {} }
    );
    expect(serRes.ok).toBe(false);
    if (!serRes.ok) {
      expect(serRes.errorKind).toBe('serialization');
      expect(serRes.retryable).toBe(false);
    }

    // 2. Simultaneous failures in TWO different libraries (anode: quota, cathode: denied)
    const anodeRev = createCustomAnodeProfile({
      ...ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('pl'),
      name: 'filc węglowy',
      isIllustrativeTemplate: false,
    });
    const anodeStore = upsertCustomAnodeRevisionInStore(createEmptyCustomAnodeLibrary(), anodeRev);
    const catRev = createCustomCathodeProfile(
      createCustomCathodeDraftFromBuiltIn('bare-carbon-felt', 'filc węglowy')
    );
    const catStore = upsertCustomCathodeInStore(createEmptyCustomCathodeLibrary(), catRev);
    const memRev = createCustomMembraneProfile(
      createCustomMembraneDraftFromBuiltIn('ceramic-terracotta', 'Terakota 4 mm')
    );
    const memStore = upsertCustomMembraneInStore(createEmptyCustomMembraneLibrary(), memRev);

    const backing = new Map<string, string>();
    const blockedKeys = new Set<string>(['mfc-lab-custom-anodes-v1', 'mfc-lab-custom-cathodes-v1']);
    const selectiveStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === 'mfc-lab-custom-anodes-v1' && blockedKeys.has(k)) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        if (k === 'mfc-lab-custom-cathodes-v1' && blockedKeys.has(k)) {
          const err = new Error('Access denied');
          err.name = 'SecurityError';
          throw err;
        }
        backing.set(k, v);
      },
    };

    let persistState = createInitialCustomPersistenceState();
    persistState = recordCustomPersistenceOutcome(
      persistState,
      saveCustomAnodeLibrary(anodeStore, selectiveStorage),
      'create'
    );
    persistState = recordCustomPersistenceOutcome(
      persistState,
      saveCustomCathodeLibrary(catStore, selectiveStorage),
      'create'
    );
    persistState = recordCustomPersistenceOutcome(
      persistState,
      saveCustomMembraneLibrary(memStore, selectiveStorage),
      'create'
    );

    expect(hasUnsavedCustomLibraryFailures(persistState)).toBe(true);
    expect(isCustomLibrarySessionOnly(persistState, 'anode')).toBe(true);
    expect(isCustomLibrarySessionOnly(persistState, 'cathode')).toBe(true);
    expect(isCustomLibrarySessionOnly(persistState, 'membrane')).toBe(false);
    expect(getFailedCustomLibraries(persistState).map((f) => f.library)).toEqual(['anode', 'cathode']);

    // Unblock ONLY anode and retry -> clears ONLY anode warning; cathode stays session-only!
    blockedKeys.delete('mfc-lab-custom-anodes-v1');
    const retryAnode = retryCustomLibraryPersist('anode', anodeStore, persistState, selectiveStorage);
    expect(retryAnode.result.ok).toBe(true);
    persistState = retryAnode.nextState;
    expect(isCustomLibrarySessionOnly(persistState, 'anode')).toBe(false);
    expect(isCustomLibrarySessionOnly(persistState, 'cathode')).toBe(true);
    expect(hasUnsavedCustomLibraryFailures(persistState)).toBe(true);

    // Retry all failed while cathode still blocked -> cathode stays failed (attemptCount incremented)
    const retryStillBlocked = retryAllFailedCustomLibraries(
      { anode: anodeStore, cathode: catStore, membrane: memStore },
      persistState,
      selectiveStorage
    );
    expect(retryStillBlocked.allSucceeded).toBe(false);
    expect(retryStillBlocked.nextState.failures.cathode?.attemptCount).toBe(2);
    persistState = retryStillBlocked.nextState;

    // Unblock cathode and retry all -> clears cathode; reloading yields exact identity with ZERO duplicates!
    blockedKeys.delete('mfc-lab-custom-cathodes-v1');
    const retryRecovered = retryAllFailedCustomLibraries(
      { anode: anodeStore, cathode: catStore, membrane: memStore },
      persistState,
      selectiveStorage
    );
    expect(retryRecovered.allSucceeded).toBe(true);
    expect(hasUnsavedCustomLibraryFailures(retryRecovered.nextState)).toBe(false);

    // Repeating retry is strictly idempotent (zero duplicate revisions on reload)
    const repeatedRetry = retryCustomLibraryPersist(
      'cathode',
      catStore,
      retryRecovered.nextState,
      selectiveStorage
    );
    expect(repeatedRetry.result.ok).toBe(true);

    const reloadedAnodes = loadCustomAnodeLibrary(selectiveStorage);
    const reloadedCathodes = loadCustomCathodeLibrary(selectiveStorage);
    const reloadedMembranes = loadCustomMembraneLibrary(selectiveStorage);
    expect(reloadedAnodes.profiles[anodeRev.profileId].revisions).toHaveLength(1);
    expect(reloadedAnodes.profiles[anodeRev.profileId].revisions[0].name).toBe('filc węglowy');
    expect(reloadedAnodes.profiles[anodeRev.profileId].revisions[0].revisionId).toBe(anodeRev.revisionId);
    expect(reloadedCathodes.profiles[catRev.profileId]).toHaveLength(1);
    expect(reloadedCathodes.profiles[catRev.profileId][0].name).toBe('filc węglowy');
    expect(reloadedCathodes.profiles[catRev.profileId][0].revisionId).toBe(catRev.revisionId);
    expect(reloadedMembranes.profiles[memRev.profileId]).toHaveLength(1);

    // 3. Recovery JSON export round-trips losslessly across all 3 libraries
    const anodeExport = buildCustomLibraryRecoveryExport('anode', { anode: anodeStore });
    const anodeImport = importCustomAnodesJson(anodeExport.content);
    expect(anodeImport.ok).toBe(true);
    expect(anodeImport.imported).toHaveLength(1);
    expect(anodeImport.imported[0].contentHash).toBe(anodeRev.contentHash);

    const catExport = buildCustomLibraryRecoveryExport('cathode', { cathode: catStore });
    const catImport = parseImportedCustomCathodeJson(catExport.content);
    expect(catImport.ok).toBe(true);
    expect(catImport.revisions).toHaveLength(1);
    expect(catImport.revisions[0].contentHash).toBe(catRev.contentHash);

    const memExport = buildCustomLibraryRecoveryExport('membrane', { membrane: memStore });
    const memImport = parseImportedCustomMembraneJson(memExport.content);
    expect(memImport.ok).toBe(true);
    expect(memImport.revisions).toHaveLength(1);
    expect(memImport.revisions[0].contentHash).toBe(memRev.contentHash);

    // 4. Exact user-entered display names (#64 B): NO (rev-...) suffix, NO hash, exact Polish diacritics
    expect(formatCustomMaterialDisplayName(anodeRev)).toBe('filc węglowy');
    expect(formatCustomMaterialDisplayName(catRev)).toBe('filc węglowy');
    expect(formatCustomMaterialDisplayName(memRev)).toBe('Terakota 4 mm');
    expect(formatCustomMaterialDisplayName(anodeRev)).not.toContain('rev-');
    expect(formatCustomMaterialDisplayName(catRev)).not.toContain('rev-');
    expect(formatCustomMaterialDisplayName(catRev)).not.toContain(catRev.contentHash.slice(0, 6));

    // Underlying immutable identity remains preserved separately for optional details & exports
    const detail = formatCustomMaterialRevisionDetail(catRev);
    expect(detail.displayName).toBe('filc węglowy');
    expect(detail.profileId).toBe(catRev.profileId);
    expect(detail.revisionId).toBe(catRev.revisionId);
    expect(detail.contentHash).toBe(catRev.contentHash);
  });
});
