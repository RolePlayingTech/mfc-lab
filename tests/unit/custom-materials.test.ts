import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getDictionary } from '../../src/i18n/index.ts';
import { Reactor2DFallback } from '../../src/scene/Reactor2DFallback.tsx';
import {
  cloneCustomAnodeProfile,
  createBlankCustomAnodeDraft,
  createCustomAnodeProfile,
  createCustomAnodeRevision,
  createEmptyCustomAnodeLibrary,
  exportCustomAnodesCsv,
  exportCustomAnodesJson,
  getLatestCustomAnodeRevisions,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  importCustomAnodesCsv,
  importCustomAnodesJson,
  loadCustomAnodeLibrary,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
  saveCustomAnodeLibrary,
  setCustomAnodeArchivedInStore,
  upsertCustomAnodeRevisionInStore,
  validateCustomAnodeProfile,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  createCustomAnodeDraftFromBuiltIn,
  getAnodeMaterial,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
} from '../../src/data/catalogs/materials.ts';
import { validateExperimentParameterOverride } from '../../src/data/catalogs/provenance.ts';
import { generateSyntheticPolarizationFixture } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  computeMatchedMaterialComparison,
  computeSensitivityTornado,
  diffExperimentConfig,
} from '../../src/simulation/analytics.ts';
import {
  buildCalibrationConfigSignature,
  isCalibrationReportStaleForConfig,
  runBoundedCalibration,
  type CalibrationReport,
} from '../../src/simulation/calibration.ts';
import { parseObservationCsv } from '../../src/simulation/experimentalData.ts';
import {
  buildManifestCatalogProvenance,
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
  evaluateCircuit,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  buildProtocolManifest,
  validateAndMigrateProtocolManifest,
} from '../../src/simulation/protocolManifest.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import {
  resolveSweepParameterDomain,
  runControlledBatchMatrix,
  runSweep1D,
  runSweep2D,
} from '../../src/simulation/sweeps.ts';
import {
  formatSweep1DCsv,
  formatSweep2DCsv,
} from '../../src/features/shared/exportUtils.ts';
import { mergeLiveConfigPatch } from '../../src/worker/useSimulationWorker.ts';
import { extractSourcedUncertaintyParameters } from '../../src/simulation/uncertainty.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';

function makeValidCustomAnode(overrides?: {
  name?: string;
  i0?: number;
  sigmaEff?: number;
  asr?: number;
  contactAsr?: number;
  bet?: number;
  precursor?: string;
  thicknessMode?: 'fixed' | 'adjustable';
  referenceThicknessM?: number;
  adjustableRangeM?: readonly [number, number] | null;
}) {
  const baseDraft = ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en');
  const draft = {
    ...baseDraft,
    name: overrides?.name ?? 'Apple Pomace Biochar Variant A',
    isIllustrativeTemplate: false,
    fallbackReferenceAnodeId: null,
    solverParameters: {
      ...baseDraft.solverParameters,
      ...(overrides?.i0 !== undefined
        ? {
            exchangeCurrentDensityApm2: makeCustomQuantity({
              value: overrides.i0,
              unit: 'A/m²',
              status: 'measured',
              basis: 'projected_area',
              source: 'Lab EIS 2026-12',
            }),
          }
        : {}),
      ...(overrides?.sigmaEff !== undefined
        ? {
            effectiveSolidConductivitySPerM: makeCustomQuantity({
              value: overrides.sigmaEff,
              unit: 'S/m',
              status: 'measured',
              basis: 'effective_porous_wet',
              source: '4-point probe 2026-12',
            }),
          }
        : {}),
      ...(overrides?.asr !== undefined
        ? {
            areaSpecificResistanceOhmM2: makeCustomQuantity({
              value: overrides.asr,
              unit: 'Ω·m²',
              status: 'measured',
              basis: 'projected_area',
              source: 'Lab EIS 2026-12',
            }),
          }
        : {}),
      ...(overrides?.contactAsr !== undefined
        ? {
            contactResistanceOhmM2: makeCustomQuantity({
              value: overrides.contactAsr,
              unit: 'Ω·m²',
              status: 'measured',
              basis: 'projected_area',
              source: 'Collector junction EIS',
            }),
          }
        : {}),
      ...(overrides?.referenceThicknessM !== undefined
        ? {
            referenceThicknessM: makeCustomQuantity({
              value: overrides.referenceThicknessM,
              unit: 'm',
              status: 'measured',
              basis: 'wet_uncompressed',
              source: 'Digital micrometer',
            }),
          }
        : {}),
      ...(overrides?.thicknessMode !== undefined ? { thicknessMode: overrides.thicknessMode } : {}),
      ...(overrides?.adjustableRangeM !== undefined
        ? { adjustableThicknessRangeM: overrides.adjustableRangeM }
        : overrides?.thicknessMode === 'fixed'
          ? { adjustableThicknessRangeM: null }
          : {}),
    },
    characterization: {
      ...baseDraft.characterization,
      ...(overrides?.precursor !== undefined ? { precursor: overrides.precursor } : {}),
      ...(overrides?.bet !== undefined
        ? {
            betSpecificAreaM2PerG: makeCustomQuantity({
              value: overrides.bet,
              unit: 'm²/g',
              status: 'measured',
              basis: 'BET_N2',
              source: 'ASAP 2020 N2 77K',
            }),
          }
        : {}),
    },
  };
  return createCustomAnodeProfile(draft, { createdAtUtc: '2026-12-20T12:00:00.000Z' });
}

function makeAirConfigWithCustom(
  profile: ReturnType<typeof makeValidCustomAnode>,
  fidelity: 'L0' | 'L1' | 'L2' = 'L2'
): SimulationConfig {
  const domain = resolveAnodeThicknessDomain(profile.profileId, profile);
  return {
    ...cloneConfig(AIR_CATHODE_MFC_PRESET),
    fidelity,
    anodeMaterialId: profile.profileId,
    customAnodeProfile: cloneCustomAnodeProfile(profile),
    anodeThicknessM: domain.referenceThicknessM,
    anodeThicknessState: domain.fixedState ?? domain.defaultState,
  };
}

describe('Issue #45 — Local Custom Electrode Material Workbench & #6 P1 Single-Resolver Contracts', () => {
  it('mints deterministic immutable revisions and preserves historical runs/manifests/calibration signatures after edits & archiving', () => {
    const rev1 = makeValidCustomAnode({ name: 'BSG Biochar', i0: 0.0008, sigmaEff: 6.0 });
    expect(rev1.revisionNumber).toBe(1);
    expect(rev1.parentRevisionId).toBeNull();
    expect(rev1.revisionId).toMatch(/^rev-1-[0-9a-f]{8}$/);
    expect(rev1.contentHash).toMatch(/^[0-9a-f]{16}$/);

    // Editing mints rev-2 without mutating rev-1
    const rev2 = createCustomAnodeRevision(
      rev1,
      {
        name: rev1.name,
        sampleCode: 'BSG-V2',
        structureClass: rev1.structureClass,
        color: rev1.color,
        fallbackReferenceAnodeId: rev1.fallbackReferenceAnodeId,
        solverParameters: {
          ...rev1.solverParameters,
          exchangeCurrentDensityApm2: makeCustomQuantity({
            value: 0.004,
            unit: 'A/m²',
            status: 'measured',
            basis: 'projected_area',
            source: 'Post-activation EIS',
          }),
        },
        characterization: rev1.characterization,
      },
      { createdAtUtc: '2026-12-20T13:00:00.000Z' }
    );

    expect(rev2.profileId).toBe(rev1.profileId);
    expect(rev2.revisionNumber).toBe(2);
    expect(rev2.parentRevisionId).toBe(rev1.revisionId);
    expect(rev2.contentHash).not.toBe(rev1.contentHash);
    expect(rev1.solverParameters.exchangeCurrentDensityApm2.value).toBe(0.0008);
    expect(rev2.solverParameters.exchangeCurrentDensityApm2.value).toBe(0.004);

    // Archiving in the local library store never rewrites historical config or manifest
    let store = createEmptyCustomAnodeLibrary();
    store = upsertCustomAnodeRevisionInStore(store, rev1);
    store = upsertCustomAnodeRevisionInStore(store, rev2);
    const archivedStore = setCustomAnodeArchivedInStore(store, rev1.profileId, true);
    expect(getLatestCustomAnodeRevisions(archivedStore, { includeArchived: false })).toHaveLength(0);
    expect(getLatestCustomAnodeRevisions(archivedStore, { includeArchived: true })).toHaveLength(1);

    // Config pinned to rev-1 keeps rev-1 physics & provenance intact
    const cfgRev1 = makeAirConfigWithCustom(rev1, 'L2');
    const cfgRev2 = makeAirConfigWithCustom(rev2, 'L2');

    // Structural diff detects revision upgrade so active experiments cannot silently mutate
    const diff = diffExperimentConfig(cfgRev2, cfgRev1);
    expect(diff.hasDiff).toBe(true);
    expect(diff.severity).toBe('structural');
    expect(diff.fields.some((f) => f.key === 'customAnodeProfile')).toBe(true);

    // Calibration config signature binds exact immutable revision & invalidates stale report on edit
    const sig1 = buildCalibrationConfigSignature(cfgRev1);
    const sig2 = buildCalibrationConfigSignature(cfgRev2);
    expect(sig1).not.toBe(sig2);
    const fakeReport = {
      ok: true,
      calibratedConfigSignature: sig1,
      applicabilityDomain: { topology: cfgRev1.topology, fidelity: cfgRev1.fidelity },
    } as unknown as CalibrationReport;
    expect(isCalibrationReportStaleForConfig(fakeReport, cfgRev1)).toBe(false);
    expect(isCalibrationReportStaleForConfig(fakeReport, cfgRev2)).toBe(true);

    // Manifest & v0.8 protocol manifest round-trip preserve exact rev-1 identity
    const snap1 = buildSnapshot(createDevelopedReferenceState(cfgRev1), cfgRev1, 'reference');
    const prov1 = buildManifestCatalogProvenance(cfgRev1);
    expect(prov1.anodeMaterial.isCustom).toBe(true);
    expect(prov1.anodeMaterial.customRevisionId).toBe(rev1.revisionId);
    expect(prov1.anodeMaterial.customContentHash).toBe(rev1.contentHash);

    const manifestJson = serializeSimulationJson({
      schemaVersion: '0.7.0',
      catalogSchemaVersion: '1.0.0',
      config: cfgRev1,
      latestSnapshot: snap1,
    });
    const reimported = parseImportedManifestConfig(manifestJson, cfgRev2);
    expect(reimported.ok).toBe(true);
    expect(reimported.config?.customAnodeProfile?.revisionId).toBe(rev1.revisionId);
    expect(reimported.config?.customAnodeProfile?.contentHash).toBe(rev1.contentHash);

    const protocolManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: cfgRev1,
      finalConfig: cfgRev1,
      initialCondition: 'mature',
      initialState: createDevelopedReferenceState(cfgRev1),
      durationDays: 7,
      interventions: [],
      latestSnapshot: snap1,
      history: [],
    });
    const protoRoundTrip = validateAndMigrateProtocolManifest(
      serializeSimulationJson(protocolManifest),
      cfgRev2
    );
    expect(protoRoundTrip.ok).toBe(true);
    expect(protoRoundTrip.manifest?.initialConfig.customAnodeProfile?.revisionId).toBe(
      rev1.revisionId
    );
  });

  it('enforces unknown !== 0 strictly and discloses explicitly inherited parameters when fallback baseline is chosen', () => {
    // 1. Blank profile (all unknown, fallbackReferenceAnodeId = null) MUST fail validation in L1 & L2
    const blankRev = createCustomAnodeProfile(createBlankCustomAnodeDraft('Incomplete Char'));
    const checkL1 = validateCustomAnodeProfile(blankRev, { fidelity: 'L1' });
    const checkL2 = validateCustomAnodeProfile(blankRev, { fidelity: 'L2' });
    expect(checkL1.valid).toBe(false);
    expect(checkL1.missingUnknownParams).toContain('exchangeCurrentDensityApm2');
    expect(checkL1.missingUnknownParams).toContain('areaSpecificResistanceOhmM2');
    expect(checkL2.valid).toBe(false);
    expect(checkL2.missingUnknownParams).toContain('effectiveSolidConductivitySPerM');
    expect(checkL2.missingUnknownParams).toContain('porosity');

    const invalidCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      anodeMaterialId: blankRev.profileId,
      customAnodeProfile: blankRev,
    };
    expect(validateConfig(invalidCfg).valid).toBe(false);

    // 2. Unknown status with non-null numeric value (including 0!) MUST be rejected
    const badUnknown = cloneCustomAnodeProfile(blankRev);
    (badUnknown.solverParameters as { porosity: unknown }).porosity = {
      value: 0,
      unit: '1',
      status: 'unknown',
      basis: 'porous_void_fraction',
      source: '',
    };
    const badCheck = validateCustomAnodeProfile(badUnknown, {
      fidelity: 'L0',
      verifyContentHash: false,
    });
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.some((e) => e.includes('unknown is not 0'))).toBe(true);

    // 3. Partial L1-complete profile (L2-only params unknown, fallback = null): valid in L1, blocked in L2
    const fullRev = makeValidCustomAnode();
    const l1OnlyRev = createCustomAnodeProfile({
      name: 'L1-Only Measured Sample',
      structureClass: 'felt',
      color: '#222222',
      fallbackReferenceAnodeId: null,
      solverParameters: {
        ...fullRev.solverParameters,
        porosity: makeCustomUnknownQuantity('1', 'porous_void_fraction'),
        tortuosity: makeCustomUnknownQuantity('1', 'porous_void_fraction'),
        volumetricSurfaceAreaM2PerM3: makeCustomUnknownQuantity('m²/m³', 'volumetric_electrode'),
        effectiveSolidConductivitySPerM: makeCustomUnknownQuantity('S/m', 'effective_porous_wet'),
      },
      characterization: fullRev.characterization,
    });
    expect(validateConfig(makeAirConfigWithCustom(l1OnlyRev, 'L1')).valid).toBe(true);
    const l2Block = validateConfig(makeAirConfigWithCustom(l1OnlyRev, 'L2'));
    expect(l2Block.valid).toBe(false);
    expect(l2Block.errors.some((e) => e.includes('effectiveSolidConductivitySPerM'))).toBe(true);

    // 4. Explicit opt-in fallback baseline ('carbon-felt') unlocks L2 & discloses every inherited unknown parameter
    const inheritedRev = createCustomAnodeProfile({
      name: 'BSG With Fallback',
      structureClass: 'felt',
      color: '#222222',
      fallbackReferenceAnodeId: 'carbon-felt',
      solverParameters: {
        ...fullRev.solverParameters,
        tortuosity: makeCustomUnknownQuantity('1', 'porous_void_fraction'),
        effectiveSolidConductivitySPerM: makeCustomUnknownQuantity('S/m', 'effective_porous_wet'),
      },
      characterization: fullRev.characterization,
    });
    const inheritedCfg = makeAirConfigWithCustom(inheritedRev, 'L2');
    const inheritedCheck = validateConfig(inheritedCfg);
    expect(inheritedCheck.valid).toBe(true);
    expect(inheritedCheck.warnings).toContain('custom_anode_inherited_unknown_parameters');

    const resolved = resolveAnodeMaterial(inheritedCfg);
    const inheritedKeys = resolved.inheritedParameters.map((p) => p.key);
    expect(inheritedKeys).toContain('tortuosity');
    expect(inheritedKeys).toContain('effectiveSolidConductivitySPerM');
    expect(resolved.record.effectivePorousConductivitySPerM.value).toBe(6); // Carbon felt default
    expect(resolved.customTortuosity).toBe(1.5); // Carbon felt default

    const l2Out = evaluateCircuit(createDevelopedReferenceState(inheritedCfg), inheritedCfg);
    expect(l2Out.l2Profile?.converged).toBe(true);
    expect(l2Out.powerW).toBeGreaterThan(0);
  });

  it('guarantees ZERO BET/precursor/characterization coupling across L0, L1, and L2 (bit-identical outputs)', () => {
    const lowBetRev = makeValidCustomAnode({
      name: 'Biochar Low BET',
      precursor: 'Apple pomace',
      bet: 50,
    });
    const highBetRev = makeValidCustomAnode({
      name: 'Biochar Extreme BET',
      precursor: 'Spent coffee grounds KOH-900C',
      bet: 2000,
    });

    for (const fidelity of ['L0', 'L1', 'L2'] as const) {
      const cfgLow = makeAirConfigWithCustom(lowBetRev, fidelity);
      const cfgHigh = makeAirConfigWithCustom(highBetRev, fidelity);
      const outLow = evaluateCircuit(createDevelopedReferenceState(cfgLow), cfgLow);
      const outHigh = evaluateCircuit(createDevelopedReferenceState(cfgHigh), cfgHigh);

      expect(outHigh.voltageV).toBe(outLow.voltageV);
      expect(outHigh.currentA).toBe(outLow.currentA);
      expect(outHigh.powerW).toBe(outLow.powerW);
      expect(outHigh.instantaneousCe).toBe(outLow.instantaneousCe);
      expect(outHigh.anodeActivationLossV).toBe(outLow.anodeActivationLossV);
      if (fidelity === 'L2') {
        expect(outHigh.l2Profile?.solidOhmicDropV).toBe(outLow.l2Profile?.solidOhmicDropV);
        expect(outHigh.l2Profile?.anoxicFraction).toBe(outLow.l2Profile?.anoxicFraction);
      }
    }
  });

  it('keeps L0 100% independent of custom vs built-in anodes while wiring L1 & L2 active solver parameters cleanly', () => {
    const slowChar = makeValidCustomAnode({
      name: 'Low-Activity Char',
      i0: 0.0001,
      asr: 0.008,
      contactAsr: 0.003,
      sigmaEff: 0.5,
    });
    const fastChar = makeValidCustomAnode({
      name: 'High-Conductivity Char',
      i0: 0.005,
      asr: 0.0002,
      contactAsr: 0,
      sigmaEff: 200,
    });

    // L0 strictly material-independent
    const l0BuiltIn: SimulationConfig = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L0' };
    const l0Slow = makeAirConfigWithCustom(slowChar, 'L0');
    const l0Fast = makeAirConfigWithCustom(fastChar, 'L0');
    const o0Built = evaluateCircuit(createDevelopedReferenceState(l0BuiltIn), l0BuiltIn);
    const o0Slow = evaluateCircuit(createDevelopedReferenceState(l0Slow), l0Slow);
    const o0Fast = evaluateCircuit(createDevelopedReferenceState(l0Fast), l0Fast);
    expect(o0Slow.powerW).toBe(o0Built.powerW);
    expect(o0Fast.powerW).toBe(o0Built.powerW);

    // L1 responds to i0, ASR & extra contact ASR
    const l1Slow = makeAirConfigWithCustom(slowChar, 'L1');
    const l1Fast = makeAirConfigWithCustom(fastChar, 'L1');
    const o1Slow = evaluateCircuit(createDevelopedReferenceState(l1Slow), l1Slow);
    const o1Fast = evaluateCircuit(createDevelopedReferenceState(l1Fast), l1Fast);
    expect(o1Fast.powerW).toBeGreaterThan(o1Slow.powerW);
    expect(o1Slow.ohmicBreakdown.electrodesOhm).toBeGreaterThan(o1Fast.ohmicBreakdown.electrodesOhm);

    // L2 responds to sigma_eff, i0 & extra contact ASR with clean convergence & measured provenance tags
    const l2Slow = makeAirConfigWithCustom(slowChar, 'L2');
    const l2Fast = makeAirConfigWithCustom(fastChar, 'L2');
    const o2Slow = evaluateCircuit(createDevelopedReferenceState(l2Slow), l2Slow);
    const o2Fast = evaluateCircuit(createDevelopedReferenceState(l2Fast), l2Fast);
    expect(o2Slow.l2Profile?.converged).toBe(true);
    expect(o2Fast.l2Profile?.converged).toBe(true);
    expect(o2Slow.l2Profile?.solidOhmicDropV).toBeGreaterThan(o2Fast.l2Profile!.solidOhmicDropV);
    expect(o2Fast.powerW).toBeGreaterThan(o2Slow.powerW);
    expect(o2Fast.l2Profile?.porousPropertyProvenance.effectiveConductivityStatus).toBe('measured');

    // Sourced uncertainty LHS picks up explicit range from custom anode in L2 without fabricating unranged params
    const uncAudit = extractSourcedUncertaintyParameters(l2Fast);
    expect(uncAudit.sampled.some((p) => p.id === 'anode.porosity')).toBe(true);
    expect(uncAudit.sampled.some((p) => p.id === 'anode.volumetricSurfaceAreaM2PerM3')).toBe(true);
  });

  it('enforces #6 P1 single-resolver anode thickness domain, unknown researchOverrides rejection, and override isolation in comparisons', () => {
    // 1. Canonical fixed-thickness domains (including reconciled 0.19 mm Toray carbon paper!)
    expect(resolveAnodeThicknessDomain('carbon-cloth')).toMatchObject({
      adjustable: false,
      referenceThicknessM: 0.00035,
    });
    expect(resolveAnodeThicknessDomain('carbon-paper')).toMatchObject({
      adjustable: false,
      referenceThicknessM: 0.00019,
    });
    expect(resolveAnodeThicknessDomain('graphite-plate')).toMatchObject({
      adjustable: false,
      referenceThicknessM: 0.003,
    });
    expect(resolveAnodeThicknessDomain('carbon-felt').adjustable).toBe(true);
    expect(resolveAnodeThicknessDomain('graphite-brush').adjustable).toBe(true);

    // 0.19 mm carbon paper is natively valid (no 0.19 vs 0.20 mismatch!)
    const paperCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-paper',
      anodeThicknessM: 0.00019,
    };
    expect(validateConfig(paperCfg).valid).toBe(true);
    expect(resolveAnodeThickness(paperCfg).effectiveThicknessM).toBeCloseTo(0.00019, 10);

    // Fixed-thickness carbon-cloth ignores bogus 15 mm thickness in solver, flags warning, and disables sweep & tornado bar
    const cloth15mm: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.015,
    };
    const clothRef: SimulationConfig = { ...cloneConfig(cloth15mm), anodeThicknessM: 0.00035 };
    expect(validateConfig(cloth15mm).warnings).toContain('fixed_anode_thickness_reference_applied');
    const outCloth15 = evaluateCircuit(createDevelopedReferenceState(cloth15mm), cloth15mm);
    const outClothRef = evaluateCircuit(createDevelopedReferenceState(clothRef), clothRef);
    expect(outCloth15.l2Profile?.anodeThicknessM).toBeCloseTo(0.00035, 10);
    expect(outCloth15.powerW).toBeCloseTo(outClothRef.powerW, 12);
    expect(resolveSweepParameterDomain(clothRef, 'anodeThicknessM').adjustable).toBe(false);
    expect(
      computeSensitivityTornado(createDevelopedReferenceState(clothRef), clothRef).some(
        (b) => b.parameterId === 'anodeThicknessM'
      )
    ).toBe(false);

    // Custom fixed-thickness anode strictly fails validateConfig if thickness differs from reference
    const fixedCustom = makeValidCustomAnode({
      name: 'Fixed Coated Sheet',
      thicknessMode: 'fixed',
      referenceThicknessM: 0.0006,
      adjustableRangeM: null,
    });
    const fixedCustomOk = makeAirConfigWithCustom(fixedCustom, 'L2');
    expect(validateConfig(fixedCustomOk).valid).toBe(true);
    expect(validateConfig({ ...fixedCustomOk, anodeThicknessM: 0.005 }).valid).toBe(false);

    // Built-in presets stay 100% valid
    expect(validateConfig(AIR_CATHODE_MFC_PRESET).valid).toBe(true);
    expect(validateConfig(DUAL_CHAMBER_HCELL_PRESET).valid).toBe(true);

    // 2. Unknown/typoed researchOverrides parameterPath is strictly rejected (#6 P1)
    const bogusOverride = {
      parameterPath: 'anode.nonExistentKnob',
      overrideValue: 42,
      unit: '1',
      status: 'illustrative' as const,
      source: 'typo test',
    };
    expect(validateExperimentParameterOverride(bogusOverride).length).toBeGreaterThan(0);
    const cfgBogusOv: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      researchOverrides: [bogusOverride],
    };
    const bogusVal = validateConfig(cfgBogusOv);
    expect(bogusVal.valid).toBe(false);
    expect(bogusVal.errors.some((e) => e.includes('anode.nonExistentKnob'))).toBe(true);

    // 3. Component-scoped override isolation in matched compare & controlled batch matrix (#6 P1)
    const customRev = makeValidCustomAnode({ name: 'Isolated Compare Char', i0: 0.005, sigmaEff: 120 });
    const overriddenBase: SimulationConfig = {
      ...makeAirConfigWithCustom(customRev, 'L2'),
      researchOverrides: [
        {
          parameterPath: 'anode.exchangeCurrentDensityApm2',
          overrideValue: 0.0002,
          unit: 'A/m²',
          validRange: [1e-6, 10.0],
          status: 'illustrative',
          source: 'Active session override',
        },
        {
          parameterPath: 'gdl.waterSaturation',
          overrideValue: 0.25,
          unit: '1',
          validRange: [0, 0.95],
          status: 'illustrative',
          source: 'Shared GDL condition',
        },
      ],
    };

    const cmp = computeMatchedMaterialComparison(
      overriddenBase,
      'anode',
      'graphite-plate',
      1,
      customRev.profileId,
      { baseCustomProfile: customRev }
    );
    expect(cmp.strippedOverrides).toEqual(['anode.exchangeCurrentDensityApm2']);
    expect(cmp.sideA.config.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'gdl.waterSaturation',
    ]);
    expect(cmp.sideB.config.researchOverrides?.map((o) => o.parameterPath)).toEqual([
      'gdl.waterSaturation',
    ]);
    expect(Math.abs(cmp.deltaFixedLoadPowerMWpm2)).toBeGreaterThan(0.5);

    const matrix = runControlledBatchMatrix({
      baseConfig: overriddenBase,
      category: 'anode',
      itemIds: [customRev.profileId, 'carbon-felt', 'graphite-plate'],
      customAnodeProfiles: [customRev],
    });
    expect(matrix.strippedOverrides).toEqual(['anode.exchangeCurrentDensityApm2']);
    expect(matrix.controlledConditionsNotice).toContain('anode.exchangeCurrentDensityApm2');
    expect(matrix.rows).toHaveLength(3);
    expect(matrix.rows[0].id).toBe(customRev.profileId);
  });

  it('round-trips JSON & CSV exports cleanly, rejects tampered/malformed imports, and persists safely with storage fallback', () => {
    const revA = makeValidCustomAnode({ name: 'Coffee Grounds 800C', i0: 0.0014, bet: 640 });
    const draftFromFelt = createCustomAnodeDraftFromBuiltIn('carbon-felt', 'Modified Felt Copy');
    const revB = createCustomAnodeProfile(draftFromFelt);

    // JSON round-trip
    const jsonText = exportCustomAnodesJson([revA, revB]);
    const imported = importCustomAnodesJson(jsonText);
    expect(imported.ok).toBe(true);
    expect(imported.imported).toHaveLength(2);
    expect(imported.imported[0].revisionId).toBe(revA.revisionId);
    expect(imported.imported[0].contentHash).toBe(revA.contentHash);

    // Re-importing exact duplicate skips cleanly
    let store = createEmptyCustomAnodeLibrary();
    for (const r of imported.imported) store = upsertCustomAnodeRevisionInStore(store, r);
    const dupRes = importCustomAnodesJson(jsonText, store);
    expect(dupRes.ok).toBe(true);
    expect(dupRes.skippedDuplicates).toBe(2);
    expect(dupRes.imported).toHaveLength(0);

    // Tampered contentHash MUST be rejected
    const tampered = JSON.parse(jsonText) as { profiles: Array<Record<string, unknown>> };
    tampered.profiles[0].name = 'Tampered Name';
    const tamperedRes = importCustomAnodesJson(JSON.stringify(tampered));
    expect(tamperedRes.ok).toBe(false);
    expect(tamperedRes.errors.some((e) => e.includes('contentHash mismatch'))).toBe(true);

    // Unsupported schemaVersion & malformed JSON MUST be rejected
    expect(importCustomAnodesJson('{bad json').ok).toBe(false);
    expect(
      importCustomAnodesJson(JSON.stringify({ exportType: 'mfc-lab-custom-anode-library', schemaVersion: '99.0.0', profiles: [] })).ok
    ).toBe(false);

    // CSV round-trip preserves unknown (NEVER 0) & rejects case-corrupted SI headers
    const csvText = exportCustomAnodesCsv([revA, revB]);
    expect(csvText).toContain('unknown');
    const csvRes = importCustomAnodesCsv(csvText);
    expect(csvRes.ok).toBe(true);
    expect(csvRes.imported).toHaveLength(2);
    const importedFelt = csvRes.imported.find((p) => p.name === 'Modified Felt Copy')!;
    // Carbon felt had unknown volumetricSurfaceAreaM2PerM3 -> stays strictly unknown/null (never 0!)
    expect(importedFelt.solverParameters.volumetricSurfaceAreaM2PerM3.status).toBe('unknown');
    expect(importedFelt.solverParameters.volumetricSurfaceAreaM2PerM3.value).toBeNull();

    // Case-sensitive SI header guard (S_m !== s_m)
    const badCaseCsv = csvText.replace('effective_conductivity_S_m', 'effective_conductivity_s_m');
    const badCaseRes = importCustomAnodesCsv(badCaseCsv);
    expect(badCaseRes.ok).toBe(false);
    expect(badCaseRes.errors[0]).toContain('Case-sensitive SI unit header mismatch');

    // Prefix-mismatched SI unit headers MUST be rejected (never silently dropped to unknown)
    for (const [fromCol, badCol] of [
      ['effective_conductivity_S_m', 'effective_conductivity_mS_m'],
      ['reference_thickness_mm', 'reference_thickness_um'],
      ['exchange_current_A_m2', 'exchange_current_mA_m2'],
    ] as const) {
      const badPrefixRes = importCustomAnodesCsv(csvText.replace(fromCol, badCol));
      expect(badPrefixRes.ok).toBe(false);
      expect(badPrefixRes.errors[0]).toContain('Unsupported SI unit header');
    }

    // Provenance honesty: unrecognized status ("guessed") or empty status on numeric value MUST fail (never silently 'measured')
    const csvLines = csvText.split('\n');
    const headerCols = csvLines[0].split(',');
    const i0StatusIdx = headerCols.indexOf('exchange_current_status');
    expect(i0StatusIdx).toBeGreaterThan(-1);
    const row1Cols = csvLines[1].split(',');
    const badStatusRow = [...row1Cols];
    badStatusRow[i0StatusIdx] = 'guessed';
    const badStatusRes = importCustomAnodesCsv([csvLines[0], badStatusRow.join(',')].join('\n'));
    expect(badStatusRes.ok).toBe(false);
    expect(badStatusRes.errors.join(' ')).toMatch(/invalid provenance status/i);

    const emptyStatusRow = [...row1Cols];
    emptyStatusRow[i0StatusIdx] = '';
    const emptyStatusRes = importCustomAnodesCsv([csvLines[0], emptyStatusRow.join(',')].join('\n'));
    expect(emptyStatusRes.ok).toBe(false);
    expect(emptyStatusRes.errors.join(' ')).toMatch(/missing provenance status/i);

    // Malformed CSV with unclosed double quotes MUST be rejected
    const unclosedQuoteCsv = `${csvLines[0]}\n"unterminated quote row,felt`;
    const unclosedRes = importCustomAnodesCsv(unclosedQuoteCsv);
    expect(unclosedRes.ok).toBe(false);
    expect(unclosedRes.errors[0]).toMatch(/unclosed double-quoted/i);

    // LocalStorage persistence & graceful fallback when unavailable/corrupted
    const mem = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    expect(saveCustomAnodeLibrary(store, mockStorage).ok).toBe(true);
    const reloaded = loadCustomAnodeLibrary(mockStorage);
    expect(getLatestCustomAnodeRevisions(reloaded)).toHaveLength(2);
    expect(loadCustomAnodeLibrary(null).profiles).toEqual({});
    mockStorage.setItem('mfc-lab-custom-anodes-v1', '{corrupted');
    expect(loadCustomAnodeLibrary(mockStorage).profiles).toEqual({});

    // Backwards-compatible getAnodeMaterial(id, customProfile?)
    expect(getAnodeMaterial(revA.profileId, revA).name).toBe('Coffee Grounds 800C');
    expect(getAnodeMaterial('carbon-felt').id).toBe('carbon-felt');
  });

  it('supports inline customAnodeProfile end-to-end inside simulation.worker.ts including matched compare & validation errors', async () => {
    const posted: WorkerMessage[] = [];
    const globalAny = globalThis as unknown as {
      self?: {
        onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
        postMessage: (msg: WorkerMessage) => void;
      };
    };
    const prevSelf = globalAny.self;
    const mockSelf = {
      onmessage: null as ((ev: MessageEvent<WorkerCommand>) => void) | null,
      postMessage: (msg: WorkerMessage) => {
        posted.push(msg);
      },
    };
    globalAny.self = mockSelf;

    try {
      await import('../../src/worker/simulation.worker.ts');
      const dispatch = (cmd: WorkerCommand) => {
        mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
      };

      const customRev = makeValidCustomAnode({ name: 'Worker Biochar', i0: 0.0025, sigmaEff: 40 });
      const customCfg = makeAirConfigWithCustom(customRev, 'L2');

      dispatch({ type: 'init', config: customCfg, requestId: 1 });
      const refMsg = posted.find((m) => m.type === 'referenceResult');
      expect(refMsg).toBeDefined();
      if (refMsg && refMsg.type === 'referenceResult') {
        expect(refMsg.reference.config.anodeMaterialId).toBe(customRev.profileId);
        expect(refMsg.reference.config.customAnodeProfile?.revisionId).toBe(customRev.revisionId);
        expect(refMsg.reference.snapshot.l2Profile?.converged).toBe(true);
      }

      // Matched material compare: custom Side A vs built-in Carbon felt Side B
      posted.length = 0;
      dispatch({
        type: 'runMatchedMaterialCompare',
        kind: 'anode',
        compareMaterialId: 'carbon-felt',
        requestId: 2,
      });
      const cmpMsg = posted.find((m) => m.type === 'matchedMaterialCompareResult');
      expect(cmpMsg).toBeDefined();
      if (cmpMsg && cmpMsg.type === 'matchedMaterialCompareResult') {
        expect(cmpMsg.result.sideA.isCustom).toBe(true);
        expect(cmpMsg.result.sideA.customRevisionId).toBe(customRev.revisionId);
        expect(cmpMsg.result.sideB.materialId).toBe('carbon-felt');
      }

      // Reject custom-anode:* ID missing inline customAnodeProfile
      posted.length = 0;
      dispatch({
        type: 'setLiveConfig',
        config: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), anodeMaterialId: customRev.profileId },
        requestId: 3,
      });
      const errMsg = posted.find((m) => m.type === 'error');
      expect(errMsg).toBeDefined();
    } finally {
      globalAny.self = prevSelf;
    }
  });

  it('uses active customAnodeProfile in Tier 1B calibration baseline and canonical thickness resolver during legacy manifest migration', () => {
    // 1. Calibration Tier 1B `log10_anode_i0` initialValue reads active custom anode i0 (never carbon-cloth fallback)
    const customRev = makeValidCustomAnode({
      name: 'High-i0 Calibration Biochar',
      i0: 0.025, // log10(0.025) ≈ -1.602 (distinct from carbon-cloth 1e-3 => -3.0)
      sigmaEff: 80,
    });
    const customCfg = makeAirConfigWithCustom(customRev, 'L1');
    const fixture = generateSyntheticPolarizationFixture({
      seed: 20261220,
      noiseMv: 1.5,
      includeHalfCell: true,
      includeSecondSpacingCondition: false,
      trueLog10CathodeI0: -2.2,
      trueLog10AnodeI0: -1.7,
      trueCathodeContactOhm: 14.0,
      trueCathodeJLimO2Apm2: 7.0,
      baseConfig: customCfg,
    });
    const ds = parseObservationCsv(fixture.csvText, fixture.mapping, fixture.metadata);
    expect(ds.accepted).toBe(true);

    const calReport = runBoundedCalibration(ds, customCfg, {
      tier: 'tier_1b_half_cell',
      splitStrategy: 'alternating_loads',
    });
    expect(calReport.ok).toBe(true);
    const anodeParam = calReport.fittedParameters.find((p) => p.id === 'log10_anode_i0');
    expect(anodeParam).toBeDefined();
    expect(anodeParam!.initialValue).toBeCloseTo(Math.log10(0.025), 4);

    // 2. Legacy migration omitting `anodeThicknessM` routes strictly through canonical resolveAnodeThicknessDomain
    for (const [id, expectedM] of [
      ['carbon-paper', 0.00019],
      ['carbon-cloth', 0.00035],
      ['graphite-plate', 0.003],
    ] as const) {
      const legacyBase = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), schemaVersion: '0.6.0', anodeMaterialId: id };
      const { anodeThicknessM: _omit, anodeThicknessState: _omitState, ...legacyWithoutThick } = legacyBase;
      void _omit;
      void _omitState;
      const migrated = parseImportedManifestConfig(
        JSON.stringify({ schemaVersion: '0.6.0', config: legacyWithoutThick }),
        AIR_CATHODE_MFC_PRESET
      );
      expect(migrated.ok).toBe(true);
      expect(migrated.config?.anodeThicknessM).toBeCloseTo(expectedM, 9);
    }

    // Migrated custom fixed-thickness anode omitting `anodeThicknessM` adopts its exact documented referenceThicknessM
    const fixedCustom = makeValidCustomAnode({
      name: 'Migrated Fixed Custom Sheet',
      thicknessMode: 'fixed',
      referenceThicknessM: 0.00075,
      adjustableRangeM: null,
    });
    const fixedCfg = makeAirConfigWithCustom(fixedCustom, 'L2');
    const { anodeThicknessM: _omitC, anodeThicknessState: _omitCState, ...customWithoutThick } = {
      ...fixedCfg,
      schemaVersion: '0.6.0',
    };
    void _omitC;
    void _omitCState;
    const migratedCustom = parseImportedManifestConfig(
      JSON.stringify({ schemaVersion: '0.6.0', config: customWithoutThick }),
      AIR_CATHODE_MFC_PRESET
    );
    expect(migratedCustom.ok).toBe(true);
    expect(migratedCustom.config?.anodeThicknessM).toBeCloseTo(0.00075, 9);
  });

  it('guards cross-seam CSV display units, H-Cell preset thickness warning, and custom-to-builtin live patch switching', () => {
    // (a) Ceramic separator 1D & 2D sweep CSV headers emit mm (never hardcoded µm — avoids 1000x unit mismatch)
    const ceramicBase: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      membraneMaterialId: 'ceramic-terracotta',
      membraneThicknessM: 4e-3,
    };
    const sweep1DCeramic = runSweep1D({
      baseConfig: ceramicBase,
      parameterId: 'membraneThicknessM',
      min: 3e-3,
      max: 8.5e-3,
      steps: 3,
      mode: 'reference',
      computePolarization: false,
    });
    expect(sweep1DCeramic.displayUnit).toBe('mm');
    const csv1DCeramic = formatSweep1DCsv(sweep1DCeramic);
    const csv1DHeaderLine = csv1DCeramic.split('\n')[1];
    expect(csv1DHeaderLine).toContain('display_mm');
    expect(csv1DHeaderLine).not.toContain('display_µm');

    const sweep2DCeramic = runSweep2D({
      baseConfig: ceramicBase,
      xParam: 'membraneThicknessM',
      xMin: 3e-3,
      xMax: 8.5e-3,
      xSteps: 2,
      yParam: 'electrodeSpacingM',
      yMin: 0.015,
      yMax: 0.03,
      ySteps: 2,
      metric: 'powerDensityMWPerM2',
    });
    expect(sweep2DCeramic.xDisplayUnit).toBe('mm');
    const csv2DCeramic = formatSweep2DCsv(sweep2DCeramic);
    const csv2DHeaderLine = csv2DCeramic.split('\n')[1];
    expect(csv2DHeaderLine).toContain('x_display_mm');
    expect(csv2DHeaderLine).not.toContain('x_display_µm');

    // Polymer membrane (Nafion) continues emitting µm in CSV header
    const nafionSweep1D = runSweep1D({
      baseConfig: {
        ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
        fidelity: 'L1',
        membraneMaterialId: 'nafion-117',
        membraneThicknessM: 183e-6,
      },
      parameterId: 'membraneThicknessM',
      min: 51e-6,
      max: 183e-6,
      steps: 2,
      mode: 'reference',
      computePolarization: false,
    });
    expect(formatSweep1DCsv(nafionSweep1D).split('\n')[1]).toContain('display_µm');

    // (b) DUAL_CHAMBER_HCELL_PRESET matches canonical 0.35 mm carbon-cloth thickness with zero warning
    expect(DUAL_CHAMBER_HCELL_PRESET.anodeThicknessM).toBeCloseTo(0.00035, 9);
    const hcellCheck = validateConfig(DUAL_CHAMBER_HCELL_PRESET);
    expect(hcellCheck.valid).toBe(true);
    expect(hcellCheck.warnings).not.toContain('fixed_anode_thickness_reference_applied');

    // (c) mergeLiveConfigPatch clears customAnodeProfile cleanly when switching custom -> built-in anode
    const customRev = makeValidCustomAnode({ name: 'Switch-Away Biochar', i0: 0.002, sigmaEff: 30 });
    const activeCustomCfg = makeAirConfigWithCustom(customRev, 'L1');
    const switchedToCloth = mergeLiveConfigPatch(activeCustomCfg, {
      anodeMaterialId: 'carbon-cloth',
      anodeThicknessM: 0.00035,
      anodeThicknessState: 'wet_uncompressed',
    });
    expect(switchedToCloth.anodeMaterialId).toBe('carbon-cloth');
    expect(switchedToCloth.customAnodeProfile).toBeNull();
    const clothSwitchValidation = validateConfig(switchedToCloth);
    expect(clothSwitchValidation.valid).toBe(true);
    expect(clothSwitchValidation.warnings).not.toContain('fixed_anode_thickness_reference_applied');

    // Showcase Ch5 transition (active custom L1 -> L2 carbon-felt) also merges & validates cleanly
    const switchedToCh5Felt = mergeLiveConfigPatch(activeCustomCfg, {
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.01,
      anodeThicknessState: 'wet_uncompressed',
    });
    expect(switchedToCh5Felt.customAnodeProfile).toBeNull();
    expect(validateConfig(switchedToCh5Felt).valid).toBe(true);

    // Unrelated patch keeps active customAnodeProfile intact (immutably cloned)
    const resistancePatch = mergeLiveConfigPatch(activeCustomCfg, {
      externalResistanceOhm: 300,
    });
    expect(resistancePatch.customAnodeProfile?.revisionId).toBe(customRev.revisionId);
    expect(resistancePatch.customAnodeProfile).not.toBe(activeCustomCfg.customAnodeProfile);
    expect(validateConfig(resistancePatch).valid).toBe(true);

    // (d) 2D schematic fallback renders custom anode name, structureClass pattern & custom color
    const foamCustomDraft = {
      ...ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en'),
      name: 'Emerald Biochar Foam',
      structureClass: 'foam' as const,
      color: '#1d6f5c',
      isIllustrativeTemplate: false,
      fallbackReferenceAnodeId: null,
    };
    const foamCustomRev = createCustomAnodeProfile(foamCustomDraft, {
      createdAtUtc: '2026-12-20T12:00:00.000Z',
    });
    const foamCustomCfg = makeAirConfigWithCustom(foamCustomRev, 'L1');
    const foamSnap = buildSnapshot(
      createDevelopedReferenceState(foamCustomCfg),
      foamCustomCfg,
      'reference'
    );
    const html2d = renderToStaticMarkup(
      createElement(Reactor2DFallback, {
        config: foamCustomCfg,
        snapshot: foamSnap,
        studioTheme: 'light',
        selectedPart: null,
        onSelectPart: () => {},
        t: getDictionary('en'),
      })
    );
    expect(html2d).toContain('Emerald Biochar Foam');
    expect(html2d).toContain('url(#pat-2d-foam)');
    expect(html2d).toContain('#1d6f5c');

    // (e) Hot-path memoization & immutability: built-in & custom revisions return frozen cached results
    const builtInRes1 = resolveAnodeMaterial(AIR_CATHODE_MFC_PRESET);
    const builtInRes2 = resolveAnodeMaterial({ anodeMaterialId: 'graphite-brush' });
    expect(builtInRes1).toBe(builtInRes2);
    expect(Object.isFrozen(builtInRes1)).toBe(true);
    expect(Object.isFrozen(builtInRes1.thicknessDomain)).toBe(true);

    const customRes1 = resolveAnodeMaterial(foamCustomCfg);
    const customRes2 = resolveAnodeMaterial({
      anodeMaterialId: foamCustomCfg.anodeMaterialId,
      customAnodeProfile: foamCustomCfg.customAnodeProfile,
    });
    expect(customRes1).toBe(customRes2);
    expect(Object.isFrozen(customRes1)).toBe(true);
    expect(Object.isFrozen(customRes1.record)).toBe(true);
    expect(Object.isFrozen(customRes1.thicknessDomain)).toBe(true);
    // Cloned/distinct revision objects cache independently without leaking stale refs
    const clonedRevRes = resolveAnodeMaterial({
      anodeMaterialId: foamCustomRev.profileId,
      customAnodeProfile: foamCustomRev,
    });
    expect(clonedRevRes).not.toBe(customRes1);
    expect(clonedRevRes.record.name).toBe('Emerald Biochar Foam');
  });
});
