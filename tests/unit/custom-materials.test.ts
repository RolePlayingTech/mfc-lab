import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getDictionary } from '../../src/i18n/index.ts';
import { Reactor2DFallback } from '../../src/scene/Reactor2DFallback.tsx';
import {
  BUILT_IN_ANODE_REFERENCE_THICKNESS_M,
  cloneCustomAnodeProfile,
  createBlankCustomAnodeDraft,
  createCustomAnodeProfile,
  createCustomAnodeRevision,
  createEmptyCustomAnodeLibrary,
  CUSTOM_ANODE_ALLOWED_BASES,
  exportCustomAnodesCsv,
  exportCustomAnodesJson,
  getAllCustomAnodeRevisionsForExport,
  getLatestCustomAnodeRevisions,
  ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES,
  importCustomAnodesCsv,
  importCustomAnodesJson,
  isAllowedCustomAnodeParamBasis,
  loadCustomAnodeLibrary,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
  saveCustomAnodeLibrary,
  setCustomAnodeArchivedInStore,
  upsertCustomAnodeRevisionInStore,
  validateCustomAnodeProfile,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  CANONICAL_CUSTOM_ANODE_ALLOWED_BASES,
  createCustomAnodeDraftFromBuiltIn,
  getAnodeMaterial,
  getBuiltInAnodeReferenceThicknessM,
  isAllowedCustomAnodeBasis,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
  validateCustomAnodeResolverContract,
} from '../../src/data/catalogs/materials.ts';
import {
  formatCustomMaterialDisplayName,
  formatCustomMaterialRevisionDetail,
  resolveStorageAccess,
} from '../../src/data/catalogs/customPersistence.ts';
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
  runSynchronizedDualCompare,
} from '../../src/simulation/sweeps.ts';
import {
  buildCustomMaterialCompareSvg,
  buildCustomMaterialCompareSvgOptions,
  buildL2AnodeOverpotentialJsonPayload,
  formatCustomMaterialCompareCsv,
  formatL2AnodeOverpotentialCsv,
  formatSweep1DCsv,
  formatSweep2DCsv,
  formatSyncDualCompareCsv,
} from '../../src/features/shared/exportUtils.ts';
import { buildCandidateRevisionFromInputs } from '../../src/features/research/CustomMaterialsPanel.tsx';
import { CUSTOM_MATERIALS_I18N } from '../../src/features/research/customMaterialsI18n.ts';
import {
  L2AnodeOverpotentialCard,
  ResearchPanel,
} from '../../src/features/research/ResearchPanel.tsx';
import { mergeLiveConfigPatch } from '../../src/worker/useSimulationWorker.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';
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

  it('#50: enforces canonical basis allowlist parity, fallback thickness domain, strict runtime metadata typing, duplicate revisionNumber rejection, archive round-trip, CSV fidelity, and editor round-trip preservation', () => {
    // 1. Canonical physical basis allowlist & built-in reference thickness tables stay 100% synced with materials.ts
    expect(CUSTOM_ANODE_ALLOWED_BASES).toEqual(CANONICAL_CUSTOM_ANODE_ALLOWED_BASES);
    for (const key of Object.keys(CANONICAL_CUSTOM_ANODE_ALLOWED_BASES) as Array<
      keyof typeof CANONICAL_CUSTOM_ANODE_ALLOWED_BASES
    >) {
      for (const b of CANONICAL_CUSTOM_ANODE_ALLOWED_BASES[key]) {
        expect(isAllowedCustomAnodeParamBasis(key, b)).toBe(true);
        expect(isAllowedCustomAnodeBasis(key, b)).toBe(true);
      }
      expect(isAllowedCustomAnodeParamBasis(key, 'nonsense_basis')).toBe(false);
    }
    for (const anode of ANODE_MATERIALS) {
      expect(BUILT_IN_ANODE_REFERENCE_THICKNESS_M[anode.id]).toBe(
        getBuiltInAnodeReferenceThicknessM(anode.id)
      );
    }

    // 2. Reject incompatible physical bases (BET_N2 / ECSA on i0, bulk_solid on sigma_eff, projected_area on BET)
    const validBase = makeValidCustomAnode({ name: 'Basis Integrity Sample' });
    for (const [label, mutator, expectedBadBasis] of [
      [
        'i0 BET_N2',
        (p: ReturnType<typeof makeValidCustomAnode>) => ({
          ...p,
          solverParameters: {
            ...p.solverParameters,
            exchangeCurrentDensityApm2: makeCustomQuantity({
              value: 0.001,
              unit: 'A/m²',
              status: 'measured',
              basis: 'BET_N2',
              source: 'bad basis',
            }),
          },
        }),
        'BET_N2',
      ],
      [
        'i0 ECSA',
        (p: ReturnType<typeof makeValidCustomAnode>) => ({
          ...p,
          solverParameters: {
            ...p.solverParameters,
            exchangeCurrentDensityApm2: makeCustomQuantity({
              value: 0.001,
              unit: 'A/m²',
              status: 'measured',
              basis: 'ECSA',
              source: 'bad basis',
            }),
          },
        }),
        'ECSA',
      ],
      [
        'sigma_eff bulk_solid',
        (p: ReturnType<typeof makeValidCustomAnode>) => ({
          ...p,
          solverParameters: {
            ...p.solverParameters,
            effectiveSolidConductivitySPerM: makeCustomQuantity({
              value: 15,
              unit: 'S/m',
              status: 'measured',
              basis: 'bulk_solid',
              source: 'bad basis',
            }),
          },
        }),
        'bulk_solid',
      ],
      [
        'BET projected_area',
        (p: ReturnType<typeof makeValidCustomAnode>) => ({
          ...p,
          characterization: {
            ...p.characterization,
            betSpecificAreaM2PerG: makeCustomQuantity({
              value: 400,
              unit: 'm²/g',
              status: 'measured',
              basis: 'projected_area',
              source: 'bad basis',
            }),
          },
        }),
        'projected_area',
      ],
    ] as const) {
      const badDraft = mutator(validBase);
      const badRev = createCustomAnodeProfile({
        name: badDraft.name,
        sampleCode: badDraft.sampleCode,
        structureClass: badDraft.structureClass,
        color: badDraft.color,
        fallbackReferenceAnodeId: badDraft.fallbackReferenceAnodeId,
        solverParameters: badDraft.solverParameters,
        characterization: badDraft.characterization,
      });
      const vCheck = validateCustomAnodeProfile(badRev, { fidelity: 'L0', verifyContentHash: true });
      const rCheck = validateCustomAnodeResolverContract(badRev);
      expect(vCheck.valid, `${label} must fail validateCustomAnodeProfile`).toBe(false);
      expect(rCheck.valid, `${label} must fail validateCustomAnodeResolverContract`).toBe(false);
      expect(vCheck.errors.join(' ')).toContain(expectedBadBasis);
      const importBad = importCustomAnodesJson(exportCustomAnodesJson([badRev]));
      expect(importBad.ok, `${label} must fail JSON import`).toBe(false);
      expect(importBad.imported).toEqual([]);
    }

    // 3. Fallback thickness validation: referenceThicknessM: unknown + carbon-cloth (0.35 mm) outside [5, 20] mm rejected
    const badFallbackThickRev = createCustomAnodeProfile({
      name: 'Contradicting Fallback Thickness',
      structureClass: 'cloth',
      color: '#2a2520',
      fallbackReferenceAnodeId: 'carbon-cloth',
      solverParameters: {
        ...validBase.solverParameters,
        referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.005, 0.02],
      },
      characterization: validBase.characterization,
    });
    const thickVal = validateCustomAnodeProfile(badFallbackThickRev, {
      fidelity: 'L2',
      verifyContentHash: true,
    });
    expect(thickVal.valid).toBe(false);
    expect(thickVal.errors.join(' ')).toMatch(/0\.00035|carbon-cloth|adjustableThicknessRangeM/i);
    expect(validateCustomAnodeResolverContract(badFallbackThickRev).valid).toBe(false);
    expect(importCustomAnodesJson(exportCustomAnodesJson([badFallbackThickRev])).ok).toBe(false);
    expect(importCustomAnodesCsv(exportCustomAnodesCsv([badFallbackThickRev])).ok).toBe(false);

    // Unknown referenceThicknessM + null fallback (default 5 mm) outside [0.2, 1.0] mm also rejected cleanly
    const badNullFallbackRev = createCustomAnodeProfile({
      name: 'No Fallback Default Thickness Out Of Range',
      structureClass: 'paper',
      color: '#2a2520',
      fallbackReferenceAnodeId: null,
      solverParameters: {
        ...validBase.solverParameters,
        referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.0002, 0.001],
      },
      characterization: validBase.characterization,
    });
    const nullThickVal = validateCustomAnodeProfile(badNullFallbackRev, {
      fidelity: 'L0',
      verifyContentHash: true,
    });
    expect(nullThickVal.valid).toBe(false);
    expect(nullThickVal.errors.join(' ')).toMatch(/0\.005|adjustableThicknessRangeM/i);

    // 4. Strict runtime metadata typing BEFORE hashing/import (zero uncaught TypeError, zero React crash)
    const validJsonObj = JSON.parse(exportCustomAnodesJson([validBase])) as {
      exportType: string;
      schemaVersion: string;
      exportedAtUtc: string;
      profiles: Array<Record<string, unknown>>;
    };
    const malformedFixtures: Array<{ label: string; mutate: (p: Record<string, unknown>) => void }> = [
      { label: 'numeric sampleCode', mutate: (p) => { p.sampleCode = 123; } },
      {
        label: 'object characterization.precursor',
        mutate: (p) => {
          p.characterization = { ...(p.characterization as Record<string, unknown>), precursor: { x: 1 } };
        },
      },
      {
        label: 'numeric characterization.batchId',
        mutate: (p) => {
          p.characterization = { ...(p.characterization as Record<string, unknown>), batchId: 42 };
        },
      },
      {
        label: 'non-string synthesisNotes',
        mutate: (p) => { p.synthesisNotes = ['bad']; },
      },
      {
        label: 'non-boolean isIllustrativeTemplate',
        mutate: (p) => { p.isIllustrativeTemplate = 'true'; },
      },
      {
        label: 'object quantity.method',
        mutate: (p) => {
          const sp = { ...(p.solverParameters as Record<string, unknown>) };
          sp.porosity = { ...(sp.porosity as Record<string, unknown>), method: { bad: true } };
          p.solverParameters = sp;
        },
      },
    ];
    for (const fx of malformedFixtures) {
      const env = structuredClone(validJsonObj);
      fx.mutate(env.profiles[0]);
      let res: ReturnType<typeof importCustomAnodesJson> | null = null;
      expect(() => {
        res = importCustomAnodesJson(JSON.stringify(env));
      }, `${fx.label} must not throw`).not.toThrow();
      expect(res!.ok, `${fx.label} must return ok=false`).toBe(false);
      expect(res!.imported).toEqual([]);
      expect(res!.errors.length).toBeGreaterThan(0);
    }

    // 5. Duplicate revisionNumber conflict rejection (within single JSON file AND in store upsert)
    const rev1 = makeValidCustomAnode({ name: 'Branch Test Char', i0: 0.001 });
    const rev2BranchA = createCustomAnodeRevision(rev1, {
      name: rev1.name,
      structureClass: rev1.structureClass,
      color: rev1.color,
      fallbackReferenceAnodeId: rev1.fallbackReferenceAnodeId,
      solverParameters: {
        ...rev1.solverParameters,
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.002,
          unit: 'A/m²',
          status: 'measured',
          basis: 'projected_area',
          source: 'Branch A',
        }),
      },
      characterization: rev1.characterization,
    });
    const rev2BranchB = createCustomAnodeRevision(rev1, {
      name: rev1.name,
      structureClass: rev1.structureClass,
      color: rev1.color,
      fallbackReferenceAnodeId: rev1.fallbackReferenceAnodeId,
      solverParameters: {
        ...rev1.solverParameters,
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.003,
          unit: 'A/m²',
          status: 'measured',
          basis: 'projected_area',
          source: 'Branch B',
        }),
      },
      characterization: rev1.characterization,
    });
    expect(rev2BranchA.revisionNumber).toBe(2);
    expect(rev2BranchB.revisionNumber).toBe(2);
    expect(rev2BranchA.revisionId).not.toBe(rev2BranchB.revisionId);

    const conflictingEnvelope = exportCustomAnodesJson([rev1, rev2BranchA, rev2BranchB]);
    const conflictImport = importCustomAnodesJson(conflictingEnvelope);
    expect(conflictImport.ok).toBe(false);
    expect(conflictImport.imported).toEqual([]);
    expect(conflictImport.errors.join(' ')).toMatch(/conflicting duplicate revisionNumber 2/i);

    // Store upsert also throws on conflicting branch sharing revisionNumber
    let branchStore = createEmptyCustomAnodeLibrary();
    branchStore = upsertCustomAnodeRevisionInStore(branchStore, rev1);
    branchStore = upsertCustomAnodeRevisionInStore(branchStore, rev2BranchA);
    expect(() => upsertCustomAnodeRevisionInStore(branchStore, rev2BranchB)).toThrow(/conflict/i);

    // 6. Archived flag round-trip: archived=true survives JSON export -> empty-store re-import
    const archivedStore = setCustomAnodeArchivedInStore(branchStore, rev1.profileId, true);
    expect(archivedStore.profiles[rev1.profileId].archived).toBe(true);
    expect(getLatestCustomAnodeRevisions(archivedStore, { includeArchived: false })).toHaveLength(0);

    const backupRevs = getAllCustomAnodeRevisionsForExport(archivedStore);
    expect(backupRevs.every((r) => r.archived === true)).toBe(true);
    const backupJson = exportCustomAnodesJson(backupRevs);
    const reimportArchive = importCustomAnodesJson(backupJson);
    expect(reimportArchive.ok).toBe(true);
    expect(reimportArchive.imported).toHaveLength(2);
    expect(reimportArchive.imported.every((r) => r.archived === true)).toBe(true);

    let restoredStore = createEmptyCustomAnodeLibrary();
    for (const r of reimportArchive.imported) {
      restoredStore = upsertCustomAnodeRevisionInStore(restoredStore, r);
    }
    expect(restoredStore.profiles[rev1.profileId].archived).toBe(true);
    expect(getLatestCustomAnodeRevisions(restoredStore, { includeArchived: false })).toHaveLength(0);
    expect(getLatestCustomAnodeRevisions(restoredStore, { includeArchived: true })[0].archived).toBe(
      true
    );

    // 7. CSV provenance & fidelity: illustrative waste template preserves isIllustrativeTemplate,
    //    BET status ('illustrative', NEVER promoted to 'measured'), per-quantity provenance/uncertainty/range, & archived flag
    const wasteDraft = ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en');
    const wasteDraftWithUnc = {
      ...wasteDraft,
      solverParameters: {
        ...wasteDraft.solverParameters,
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.00075,
          unit: 'A/m²',
          status: 'illustrative',
          basis: 'projected_area',
          source: 'Template i0 specific source',
          method: 'Half-cell EIS',
          conditions: '25 C, pH 7',
          uncertainty: 0.00012,
        }),
      },
    };
    const wasteRev = createCustomAnodeProfile(wasteDraftWithUnc, { archived: true });
    const wasteCsv = exportCustomAnodesCsv([wasteRev]);
    expect(wasteCsv).toContain('is_illustrative_template');
    expect(wasteCsv).toContain('bet_status');
    const wasteReimport = importCustomAnodesCsv(wasteCsv);
    expect(wasteReimport.ok).toBe(true);
    expect(wasteReimport.imported).toHaveLength(1);
    const reimportedWaste = wasteReimport.imported[0];
    expect(reimportedWaste.isIllustrativeTemplate).toBe(true);
    expect(reimportedWaste.archived).toBe(true);
    expect(reimportedWaste.characterization.betSpecificAreaM2PerG?.status).toBe('illustrative');
    expect(reimportedWaste.characterization.betSpecificAreaM2PerG?.status).not.toBe('measured');
    expect(reimportedWaste.characterization.betSpecificAreaM2PerG?.value).toBe(380);
    expect(reimportedWaste.solverParameters.exchangeCurrentDensityApm2.source).toBe(
      'Template i0 specific source'
    );
    expect(reimportedWaste.solverParameters.exchangeCurrentDensityApm2.method).toBe('Half-cell EIS');
    expect(reimportedWaste.solverParameters.exchangeCurrentDensityApm2.uncertainty).toBeCloseTo(
      0.00012,
      9
    );
    expect(reimportedWaste.solverParameters.porosity.range).toEqual([0.45, 0.7]);

    // CSV inconsistent row: status='measured' with empty numeric cell MUST be rejected (not silently degraded to unknown!)
    const csvLines = wasteCsv.split('\n');
    const hdr = csvLines[0].split(',');
    const i0ValIdx = hdr.indexOf('exchange_current_A_m2');
    const i0StIdx = hdr.indexOf('exchange_current_status');
    const rowCols = csvLines[1].split(',');
    const emptyValWithStatusRow = [...rowCols];
    emptyValWithStatusRow[i0ValIdx] = '';
    emptyValWithStatusRow[i0StIdx] = 'measured';
    const emptyValRes = importCustomAnodesCsv(
      [csvLines[0], emptyValWithStatusRow.join(',')].join('\n')
    );
    expect(emptyValRes.ok).toBe(false);
    expect(emptyValRes.errors.join(' ')).toMatch(/missing value cannot carry non-unknown provenance/i);

    // CSV numeric BET without bet_status MUST be rejected (never silently promoted to measured!)
    const handCsvNoBetStatus = [
      'name,structure_class,exchange_current_A_m2,exchange_current_status,bet_m2_g_info_only,bet_status',
      'Manual Biochar,granular,0.001,measured,450,',
    ].join('\n');
    const noBetStatusRes = importCustomAnodesCsv(handCsvNoBetStatus);
    expect(noBetStatusRes.ok).toBe(false);
    expect(noBetStatusRes.errors.join(' ')).toMatch(/bet_m2_g_info_only.*missing provenance status/i);

    // Hand-authored CSV without quantity_provenance_json imports valid rows cleanly & discloses tabular CSV narrowing
    const handCsvValid = [
      'name,structure_class,is_illustrative_template,exchange_current_A_m2,exchange_current_status,bet_m2_g_info_only,bet_status,source_ref',
      'Hand Biochar,granular,false,0.001,measured,450,assumed,Lab Notebook p.42',
    ].join('\n');
    const handCsvRes = importCustomAnodesCsv(handCsvValid);
    expect(handCsvRes.ok).toBe(true);
    expect(handCsvRes.imported[0].characterization.betSpecificAreaM2PerG?.status).toBe('assumed');
    expect(handCsvRes.warnings.join(' ')).toMatch(/quantity_provenance_json|JSON/i);

    // 8. Editor round-trip preservation: uncertainty on solver quantities & BET status/method/conditions/uncertainty preserved
    const richDraft = {
      ...wasteDraft,
      name: 'Non-Template Rich Sample',
      isIllustrativeTemplate: false,
      solverParameters: {
        ...wasteDraft.solverParameters,
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.0018,
          unit: 'A/m²',
          status: 'measured',
          basis: 'projected_area',
          source: 'EIS Run 7',
          method: 'Nyquist Rct fit',
          conditions: '25 C, 50 mM PBS',
          uncertainty: 0.00025,
          range: [0.0012, 0.0024],
        }),
      },
      characterization: {
        ...wasteDraft.characterization,
        betSpecificAreaM2PerG: makeCustomQuantity({
          value: 510,
          unit: 'm²/g',
          status: 'assumed',
          basis: 'BET_N2',
          source: 'Supplier lot datasheet',
          method: 'Micromeritics ASAP 2020',
          conditions: '77 K N2, degassed 200 C 12 h',
          uncertainty: 35,
          note: 'Assumed from predecessor lot',
        }),
      },
    };
    const paramTextMap: Record<string, string> = {};
    for (const [k, q] of Object.entries(richDraft.solverParameters)) {
      if (q && typeof q === 'object' && 'value' in q) {
        const val = (q as { value: number | null }).value;
        paramTextMap[k] =
          val === null ? '' : k === 'referenceThicknessM' ? String(val * 1000) : String(val);
      }
    }
    const { revision: savedEditorRev, errors: editorParseErrors } = buildCandidateRevisionFromInputs({
      draft: richDraft,
      editingBaseRev: null,
      paramTextMap,
      thickMinText: '1',
      thickMaxText: '15',
      betText: '510',
      betStatus: 'assumed',
      pyroTempText: '700',
      ramanText: '1.05',
      contactAngleText: '68',
      bulkDensityText: '420',
      dict: CUSTOM_MATERIALS_I18N.en,
    });
    expect(editorParseErrors).toEqual([]);
    expect(savedEditorRev.solverParameters.exchangeCurrentDensityApm2.uncertainty).toBe(0.00025);
    expect(savedEditorRev.solverParameters.exchangeCurrentDensityApm2.method).toBe('Nyquist Rct fit');
    expect(savedEditorRev.solverParameters.exchangeCurrentDensityApm2.conditions).toBe('25 C, 50 mM PBS');
    expect(savedEditorRev.solverParameters.exchangeCurrentDensityApm2.range).toEqual([0.0012, 0.0024]);
    expect(savedEditorRev.characterization.betSpecificAreaM2PerG?.status).toBe('assumed');
    expect(savedEditorRev.characterization.betSpecificAreaM2PerG?.method).toBe('Micromeritics ASAP 2020');
    expect(savedEditorRev.characterization.betSpecificAreaM2PerG?.conditions).toBe(
      '77 K N2, degassed 200 C 12 h'
    );
    expect(savedEditorRev.characterization.betSpecificAreaM2PerG?.uncertainty).toBe(35);
    expect(savedEditorRev.characterization.betSpecificAreaM2PerG?.source).toBe(
      'Supplier lot datasheet'
    );
  });

  it('#45 & #57: exports publication SVG with custom variant provenance, exposes all 5 L2 anode overpotential fields in UI & CSV/JSON, and removes dead microbe.ceBonus from ResearchPanel', () => {
    const varA = makeValidCustomAnode({ name: 'Apple Pomace 700C', i0: 0.0012, sigmaEff: 8 });
    const varB = makeValidCustomAnode({ name: 'Apple Pomace KOH 850C', i0: 0.0038, sigmaEff: 42 });
    const cfgA = makeAirConfigWithCustom(varA, 'L2');

    // 1. Two-variant custom anode matched comparison + publication SVG export provenance (EN & PL)
    const cmp = computeMatchedMaterialComparison(cfgA, 'anode', varB.profileId, 1, varA.profileId, {
      baseCustomProfile: varA,
      compareCustomProfile: varB,
    });
    const optsEn = buildCustomMaterialCompareSvgOptions(cmp, varA, {
      locale: 'en',
      targetCustomRev: varB,
    });
    expect(optsEn.title).toContain('Apple Pomace 700C');
    expect(optsEn.title).toContain('Apple Pomace KOH 850C');
    expect(optsEn.provenanceFooter).toContain(varA.revisionId);
    expect(optsEn.provenanceFooter).toContain(varA.contentHash.slice(0, 8));
    expect(optsEn.provenanceFooter).toContain(varB.revisionId);
    expect(optsEn.provenanceFooter).toContain(varB.contentHash.slice(0, 8));
    expect(optsEn.provenanceFooter).toMatch(/not experimental validation/i);

    const optsPl = buildCustomMaterialCompareSvgOptions(cmp, varA, {
      locale: 'pl',
      targetCustomRev: varB,
    });
    expect(optsPl.title).toContain('Dopasowane porównanie anod');
    expect(optsPl.subtitle).toMatch(/\d+,\d+/); // Polish comma decimals
    expect(optsPl.provenanceFooter).toContain('Predykcja modelu');

    // Mock SVG element to exercise buildPublicationSvg color resolution & XML composition directly
    const attrs = new Map<string, string>([
      ['viewBox', '0 0 420 190'],
      ['stroke', 'var(--chart-teal)'],
    ]);
    const mockClone = {
      innerHTML: '<polyline stroke="#0f766e" points="0,0 100,100" />',
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => {
        attrs.set(k, v);
      },
      querySelectorAll: () => [],
    };
    const mockSvg = {
      cloneNode: () => mockClone,
      closest: () => null,
    } as unknown as SVGSVGElement;
    const svgXml = buildCustomMaterialCompareSvg(mockSvg, cmp, varA, {
      locale: 'en',
      targetCustomRev: varB,
    });
    expect(svgXml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(svgXml).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svgXml).toContain(varA.revisionId);
    expect(svgXml).toContain(varB.revisionId);
    expect(attrs.get('stroke')).toBe('#0f766e');

    // XML-escaping regression check: special chars in material name / sampleCode cannot inject raw markup
    const xssVar = createCustomAnodeProfile(
      {
        ...ILLUSTRATIVE_CUSTOM_ANODE_TEMPLATES[0].buildDraft('en'),
        name: 'Biochar <A&B> "700C"',
        sampleCode: 'AP<1>&"2"',
        isIllustrativeTemplate: false,
      },
      { createdAtUtc: '2026-12-20T12:00:00.000Z' }
    );
    const xssCmp = computeMatchedMaterialComparison(
      makeAirConfigWithCustom(xssVar, 'L1'),
      'anode',
      'carbon-felt',
      1,
      xssVar.profileId,
      { baseCustomProfile: xssVar }
    );
    const xssSvgXml = buildCustomMaterialCompareSvg(mockSvg, xssCmp, xssVar, { locale: 'en' });
    expect(xssSvgXml).toContain('Biochar &lt;A&amp;B&gt; &quot;700C&quot;');
    expect(xssSvgXml).toContain('AP&lt;1&gt;&amp;&quot;2&quot;');
    expect(xssSvgXml).not.toContain('<A&B>');
    expect(xssSvgXml).not.toContain('AP<1>');

    // Compare CSV carries all 5 L2 anode overpotential fields
    const cmpCsv = formatCustomMaterialCompareCsv(cmp, varA);
    for (const col of [
      'anode_total_overpotential_V',
      'anode_bv_activation_loss_V',
      'anode_porous_matrix_ohmic_loss_V',
      'anode_porous_ionic_loss_V',
      'anode_pore_concentration_loss_V',
    ]) {
      expect(cmpCsv).toContain(col);
    }

    // 2. #57 L2 anode overpotential breakdown CSV, JSON, SyncDual CSV, and EN/PL UI card
    const snapL2 = buildSnapshot(createDevelopedReferenceState(cfgA), cfgA, 'reference');
    const lb = snapL2.outputs.lossBreakdown;
    const sum4 =
      lb.anodeBvActivationLossV +
      lb.anodePorousMatrixOhmicLossV +
      lb.anodePorousIonicLossV +
      lb.anodePoreConcentrationLossV;
    expect(Math.abs(sum4 - lb.anodeTotalOverpotentialV)).toBeLessThan(1e-6);

    const l2Csv = formatL2AnodeOverpotentialCsv(snapL2, cfgA);
    expect(l2Csv).toContain('anode_total_overpotential_V');
    expect(l2Csv).toContain('anode_bv_activation_loss_V');
    expect(l2Csv).toContain('anode_porous_matrix_ohmic_loss_V');
    expect(l2Csv).toContain('anode_porous_ionic_loss_V');
    expect(l2Csv).toContain('anode_pore_concentration_loss_V');
    expect(l2Csv).toContain(varA.revisionId);

    const l2Json = buildL2AnodeOverpotentialJsonPayload(snapL2, cfgA);
    expect(l2Json.anodeOverpotentialDecomposition.anodeTotalOverpotentialV).toBeCloseTo(
      lb.anodeTotalOverpotentialV,
      12
    );
    expect(Math.abs(l2Json.anodeOverpotentialDecomposition.closureResidualV)).toBeLessThan(1e-9);
    expect(l2Json.customAnodeRevisionId).toBe(varA.revisionId);

    // SyncDualCompare CSV in L2 reference mode includes L2 overpotential decomposition header summary
    const dualL2 = runSynchronizedDualCompare({
      mode: 'reference',
      caseA: { label: 'Var A', config: cfgA },
      caseB: { label: 'Var B', config: makeAirConfigWithCustom(varB, 'L2') },
    });
    const dualCsv = formatSyncDualCompareCsv(dualL2);
    expect(dualCsv).toContain('L2_anode_overpotential_A');
    expect(dualCsv).toContain('anode_porous_matrix_ohmic_loss_V');
    expect(dualCsv).toContain('anode_pore_concentration_loss_V');

    // UI rendering of L2AnodeOverpotentialCard in EN & PL
    const htmlCardEn = renderToStaticMarkup(
      createElement(L2AnodeOverpotentialCard, {
        snapshot: snapL2,
        config: cfgA,
        t: getDictionary('en'),
        locale: 'en',
      })
    );
    expect(htmlCardEn).toContain('L2 porous-anode overpotential breakdown');
    expect(htmlCardEn).toContain('Anode BV activation loss');
    expect(htmlCardEn).toContain('Solid-matrix drop Δφ_s');
    expect(htmlCardEn).toContain('Pore ionic drop Δφ_l');
    expect(htmlCardEn).toContain('Pore concentration loss');

    const htmlCardPl = renderToStaticMarkup(
      createElement(L2AnodeOverpotentialCard, {
        snapshot: snapL2,
        config: cfgA,
        t: getDictionary('pl'),
        locale: 'pl',
      })
    );
    expect(htmlCardPl).toContain('Rozkład nadpotencjału porowatej anody L2');
    expect(htmlCardPl).toContain('Strata aktywacji BV anody');
    expect(htmlCardPl).toContain('Spadek w matrycy Δφ_s');
    expect(htmlCardPl).toContain('Spadek jonowy w porach Δφ_l');
    expect(htmlCardPl).toContain('Strata stężeniowa w porach');
    expect(htmlCardPl).not.toContain('Spadek stały');
    expect(htmlCardPl).toMatch(/\d+,\d+\s*mV/);

    // 3. #57 Dead microbe.ceBonus is removed from ResearchPanel microbe ProvenanceDrawer
    const fakeSim = {
      liveConfig: cfgA,
      resolvedLiveConfig: cfgA,
      reference: {
        generation: 1,
        config: cfgA,
        snapshot: snapL2,
        polarization: [],
        polarizationAnalysis: cmp.sideA.polarizationAnalysis,
        sensitivity: [],
        limitingDiagnosis: cmp.sideA.limitingDiagnosis,
        sanityChecks: [],
      },
      isLiveUpdating: false,
      canSaveReference: true,
      updateLiveConfig: () => {},
      setLiveConfig: () => {},
      refreshReferenceAnalytics: () => {},
      runMatchedMaterialCompare: () => 1,
    } as unknown as SimulationController;
    const panelHtmlEn = renderToStaticMarkup(
      createElement(ResearchPanel, {
        sim: fakeSim,
        t: getDictionary('en'),
        locale: 'en',
        activeTab: 'parameters',
        onTabChange: () => {},
        selectedPart: null,
        onClearSelectedPart: () => {},
        onScrollToExperiment: () => {},
        runs: [],
        slotAId: null,
        slotBId: null,
        onSaveCurrentRun: () => {},
        onQuickPairCompare: () => {},
        onAssignA: () => {},
        onAssignB: () => {},
        onLoadRun: () => {},
        onDeleteRun: () => {},
      })
    );
    expect(panelHtmlEn).toContain('provenance-drawer-microbe');
    expect(panelHtmlEn).not.toContain('L1 CE scaling descriptor');
    expect(panelHtmlEn).not.toContain('ceBonus');
  });

  it('#65, #64B & #63: preserves exact user anode names without rev suffix, catches localStorage getter SecurityError as denied, and exposes custom anode compressibility metadata', () => {
    const granularCustom = makeValidCustomAnode({
      name: 'filc węglowy',
      thicknessMode: 'adjustable',
      referenceThicknessM: 0.0064,
      adjustableRangeM: [0.001, 0.02],
    });
    const feltCustom = createCustomAnodeProfile(
      {
        ...createCustomAnodeDraftFromBuiltIn('carbon-felt', 'filc węglowy'),
        structureClass: 'felt',
      },
      { createdAtUtc: '2026-12-20T12:00:00.000Z' }
    );
    expect(formatCustomMaterialDisplayName(feltCustom)).toBe('filc węglowy');
    expect(formatCustomMaterialDisplayName(feltCustom)).not.toMatch(/rev-/i);
    const detail = formatCustomMaterialRevisionDetail(feltCustom);
    expect(detail.revisionId).toBe(feltCustom.revisionId);
    expect(detail.contentHash).toBe(feltCustom.contentHash);

    // Adjustable custom felt anode is compressible; custom granular biochar & fixed sheet are incompressible
    expect(resolveAnodeThicknessDomain(feltCustom.profileId, feltCustom).compressibility.compressible).toBe(
      true
    );
    expect(
      resolveAnodeThicknessDomain(granularCustom.profileId, granularCustom).compressibility.compressible
    ).toBe(false);
    const fixedSheet = makeValidCustomAnode({
      name: 'Sztywna płytka',
      thicknessMode: 'fixed',
      referenceThicknessM: 0.0006,
      adjustableRangeM: null,
    });
    expect(resolveAnodeThicknessDomain(fixedSheet.profileId, fixedSheet).compressibility.compressible).toBe(
      false
    );

    // Restricted browser context where accessing `globalThis.localStorage` itself throws SecurityError
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          const err = new Error('The operation is insecure.');
          err.name = 'SecurityError';
          throw err;
        },
      });
      const access = resolveStorageAccess();
      expect(access.ok).toBe(false);
      if (!access.ok) {
        expect(access.classified.errorKind).toBe('denied');
        expect(access.classified.retryable).toBe(true);
      }
      const saveRes = saveCustomAnodeLibrary(
        upsertCustomAnodeRevisionInStore(createEmptyCustomAnodeLibrary(), feltCustom)
      );
      expect(saveRes.ok).toBe(false);
      if (!saveRes.ok) {
        expect(saveRes.errorKind).toBe('denied');
        expect(saveRes.library).toBe('anode');
      }
    } finally {
      if (origDesc) {
        Object.defineProperty(globalThis, 'localStorage', origDesc);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });
});
