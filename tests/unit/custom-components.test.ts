import { describe, expect, it } from 'vitest';
import {
  cloneCustomCathodeProfile,
  cloneCustomMembraneProfile,
  createCustomCathodeProfile,
  createCustomCathodeRevision,
  createCustomMembraneProfile,
  createCustomMembraneRevision,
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
import { diffExperimentConfig } from '../../src/simulation/analytics.ts';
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
});
