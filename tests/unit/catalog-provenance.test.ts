import { describe, expect, it, vi } from 'vitest';
import {
  BUILT_IN_ANODE_MATERIAL_IDS,
  createCustomAnodeProfile,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
} from '../../src/data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CANONICAL_CUSTOM_ANODE_ALLOWED_BASES,
  CATALOG_SCHEMA_VERSION,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_CATALYST_FORMULATIONS,
  CATHODE_LAYER_TREATMENTS,
  GDL_CATALOG,
  getAnodeMaterial,
  getBuiltInAnodeReferenceThicknessM,
  getCathodeAssemblyPreset,
  getCathodeCatalyst,
  getGdl,
  getMembraneMaterial,
  hasAnodeMaterial,
  hasCathodeCatalyst,
  hasGdl,
  isAllowedCustomAnodeBasis,
  isAnodeMaterialCompressible,
  MEMBRANE_MATERIALS,
  normalizeOperationalAnodeThicknessState,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  resolveAnodeThicknessDomain,
  SURFACE_TREATMENTS,
  validateCustomAnodeResolverContract,
} from '../../src/data/catalogs/materials.ts';
import {
  SHARED_ELECTRODE_MATERIALS,
  STANDARD_SHARED_ELECTRODE_MATERIALS,
  verifySharedMaterialRegistryIntegrity,
} from '../../src/data/catalogs/sharedMaterials.ts';
import { getMicrobe, MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  type ExperimentParameterOverride,
  type ProvenancedQuantity,
  validateExperimentParameterOverride,
  validateProvenancedQuantity,
} from '../../src/data/catalogs/provenance.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  buildManifestCatalogProvenance,
  buildSnapshot,
  cloneConfig,
  computeOhmicBreakdown,
  createDevelopedReferenceState,
  createExperimentInitialState,
  createInitialState,
  evaluateCircuit,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import type { ExperimentManifest, SimulationConfig } from '../../src/simulation/types.ts';

function assertAllValidQuantities(
  recordId: string,
  entries: ReadonlyArray<readonly [string, ProvenancedQuantity]>
): void {
  for (const [fieldName, qty] of entries) {
    const errs = validateProvenancedQuantity(qty, `${recordId}.${fieldName}`);
    expect(errs, errs.join('; ')).toEqual([]);
  }
}

describe('Issue #3 — Versioned typed SI provenance catalogue schema (v1.0.0)', () => {
  it('validates every single AnodeMaterialRecord quantity and physical-basis separation', () => {
    expect(CATALOG_SCHEMA_VERSION).toBe('1.0.0');
    expect(ANODE_MATERIALS.length).toBe(20);

    for (const anode of ANODE_MATERIALS) {
      expect(anode.id.trim().length).toBeGreaterThan(0);
      expect(anode.name.trim().length).toBeGreaterThan(0);
      expect(anode.reference.trim().length).toBeGreaterThan(0);
      expect(anode.license).toBe('CC-BY-4.0');

      assertAllValidQuantities(anode.id, [
        ['betSpecificAreaM2PerG', anode.betSpecificAreaM2PerG],
        ['bioAccessibleAreaFactor', anode.bioAccessibleAreaFactor],
        ['volumetricSurfaceAreaM2PerM3', anode.volumetricSurfaceAreaM2PerM3],
        ['porosity', anode.porosity],
        ['bulkSolidConductivitySPerM', anode.bulkSolidConductivitySPerM],
        ['effectivePorousConductivitySPerM', anode.effectivePorousConductivitySPerM],
        ['wettingContactAngleDeg', anode.wettingContactAngleDeg],
        ['biocompatibility', anode.biocompatibility],
        ['attachmentAffinity', anode.attachmentAffinity],
        ['areaSpecificResistanceOhmM2', anode.areaSpecificResistanceOhmM2],
        ['exchangeCurrentDensityApm2', anode.exchangeCurrentDensityApm2],
        ['transferCoefficientAlpha', anode.transferCoefficientAlpha],
        ['costPerSquareMeterUsd', anode.costPerSquareMeterUsd],
        ['reportedPeakPowerContextMWPerM2', anode.reportedPeakPowerContextMWPerM2],
      ]);

      // Strict physical-basis separation invariants
      expect(anode.betSpecificAreaM2PerG.basis).toBe('BET_N2');
      expect(anode.betSpecificAreaM2PerG.unit).toBe('m²/g');

      expect(anode.bioAccessibleAreaFactor.basis).toBe('bio_accessible_ratio');
      expect(anode.bioAccessibleAreaFactor.unit).toBe('1');
      expect(anode.bioAccessibleAreaFactor.status).toBe('illustrative');
      expect(anode.bioAccessibleAreaFactor.value).toBeGreaterThan(0);
      expect(anode.bioAccessibleAreaFactor.range).toBeDefined();

      // Upstream non-SI conductivity index MUST stay quarantined out of porous σ_eff
      expect(anode.effectivePorousConductivitySPerM.status).toBe('unknown');
      expect(anode.effectivePorousConductivitySPerM.value).toBeNull();

      // Unmeasured wetting/biocompatibility/attachment must stay explicitly unknown (never fabricated)
      expect(anode.wettingContactAngleDeg.status).toBe('unknown');
      expect(anode.wettingContactAngleDeg.value).toBeNull();
      expect(anode.biocompatibility.status).toBe('unknown');
      expect(anode.biocompatibility.value).toBeNull();
      expect(anode.attachmentAffinity.status).toBe('unknown');
      expect(anode.attachmentAffinity.value).toBeNull();

      // Published peak power from unlike cells MUST carry contextOnly: true
      expect(anode.reportedPeakPowerContextMWPerM2.contextOnly).toBe(true);
      expect(anode.reportedPeakPowerContextMWPerM2.basis).toBe('context_only_unlike_cells');
    }

    // Primary literature fixtures (Logan 2007 brush volumetric area; Ahn & Logan 2013 felt porosity)
    const brush = getAnodeMaterial('graphite-brush');
    expect(brush.volumetricSurfaceAreaM2PerM3.status).toBe('literature_range');
    expect(brush.volumetricSurfaceAreaM2PerM3.value).toBe(7100);
    expect(brush.volumetricSurfaceAreaM2PerM3.range).toEqual([4200, 9600]);

    const felt = getAnodeMaterial('carbon-felt');
    expect(felt.porosity.status).toBe('literature_range');
    expect(felt.porosity.value).toBeGreaterThanOrEqual(0.95);
    expect(felt.volumetricSurfaceAreaM2PerM3.status).toBe('unknown');
    expect(felt.volumetricSurfaceAreaM2PerM3.value).toBeNull();

    // Quarantined upstream conductivity on biochar (index 2 was non-SI)
    const biochar = getAnodeMaterial('biochar');
    expect(biochar.bulkSolidConductivitySPerM.status).toBe('unknown');
    expect(biochar.bulkSolidConductivitySPerM.value).toBeNull();
  });

  it('validates separated AnodeSurfaceTreatmentRecord, CathodeCatalystFormulationRecord, GDL, Membrane & Microbe catalogs', () => {
    expect(ANODE_SURFACE_TREATMENTS.length).toBe(7);
    expect(CATHODE_LAYER_TREATMENTS.length).toBe(4);
    expect(SURFACE_TREATMENTS.length).toBe(11);

    for (const tr of ANODE_SURFACE_TREATMENTS) {
      expect(['anode', 'both']).toContain(tr.scope);
      assertAllValidQuantities(tr.id, [
        ['accessibleAreaMultiplier', tr.accessibleAreaMultiplier],
        ['resistanceFactor', tr.resistanceFactor],
        ['attachmentBiocompatFactor', tr.attachmentBiocompatFactor],
      ]);
    }
    for (const tr of CATHODE_LAYER_TREATMENTS) {
      expect(tr.scope).toBe('cathode');
      expect(tr.deferredNote.length).toBeGreaterThan(0);
      assertAllValidQuantities(tr.id, [
        ['accessibleAreaMultiplier', tr.accessibleAreaMultiplier],
        ['resistanceFactor', tr.resistanceFactor],
        ['attachmentBiocompatFactor', tr.attachmentBiocompatFactor],
      ]);
    }

    expect(CATHODE_CATALYST_FORMULATIONS.length).toBe(19);
    for (const cat of CATHODE_CATALYST_FORMULATIONS) {
      expect(cat.formulationName.trim().length).toBeGreaterThan(0);
      expect(cat.supportMaterial.trim().length).toBeGreaterThan(0);
      expect(cat.preparationMethod.trim().length).toBeGreaterThan(0);
      expect(cat.license).toBe('CC-BY-4.0');

      assertAllValidQuantities(cat.id, [
        ['referenceLoadingMgPerCm2', cat.referenceLoadingMgPerCm2],
        ['utilizationHalfLoadingMgPerCm2', cat.utilizationHalfLoadingMgPerCm2],
        ['ecsaM2PerG', cat.ecsaM2PerG],
        ['betSpecificAreaM2PerG', cat.betSpecificAreaM2PerG],
        ['exchangeCurrentDensityApm2', cat.exchangeCurrentDensityApm2],
        ['transferCoefficientAlpha', cat.transferCoefficientAlpha],
        ['areaSpecificResistanceOhmM2', cat.areaSpecificResistanceOhmM2],
        ['bulkSolidConductivitySPerM', cat.bulkSolidConductivitySPerM],
        ['costPerSquareMeterUsd', cat.costPerSquareMeterUsd],
        ['reportedPeakPowerContextMWPerM2', cat.reportedPeakPowerContextMWPerM2],
      ]);

      expect(cat.ecsaM2PerG.basis).toBe('ECSA_CV');
      expect(cat.betSpecificAreaM2PerG.basis).toBe('BET_N2');
      expect(cat.reportedPeakPowerContextMWPerM2.contextOnly).toBe(true);
      // Alpha/Tafel reconciliation: n_rds=1 implied slope matches ln(10)RT/(alpha F)
      const alpha = cat.transferCoefficientAlpha.value!;
      expect(deriveTafelSlopeMvPerDecade(alpha, 298.15)).toBeGreaterThan(80);
      expect(cat.transferCoefficientAlpha.note).toContain('mV/dec');
    }

    // ECSA is explicitly unknown for non-PGM activated carbon (never inferred from 1500 m²/g BET)
    const ac = getCathodeCatalyst('activated-carbon');
    expect(ac.betSpecificAreaM2PerG.value).toBe(1500);
    expect(ac.ecsaM2PerG.status).toBe('unknown');
    expect(ac.ecsaM2PerG.value).toBeNull();

    // Copper bulk conductivity is true SI ~5.96e7 S/m (not upstream non-SI index 2000)
    const cu = getCathodeCatalyst('copper-cathode');
    expect(cu.bulkSolidConductivitySPerM.status).toBe('literature_range');
    expect(cu.bulkSolidConductivitySPerM.value).toBeCloseTo(5.96e7, -5);

    // GDL_CATALOG: Cheng & Logan (2006) measured k_O2 decreases monotonically with PTFE layers 0 -> 8
    expect(GDL_CATALOG.length).toBe(7);
    for (const gdl of GDL_CATALOG) {
      assertAllValidQuantities(gdl.id, [
        ['thicknessM', gdl.thicknessM],
        ['porosity', gdl.porosity],
        ['tortuosity', gdl.tortuosity],
        ['defaultWaterSaturation', gdl.defaultWaterSaturation],
        ['catalystLiquidFilmM', gdl.catalystLiquidFilmM],
        ['measuredOxygenTransferCoeffMPerS', gdl.measuredOxygenTransferCoeffMPerS],
        ['contactAsrOhmM2', gdl.contactAsrOhmM2],
      ]);
    }
    const kO2Series = ['ptfe-0dl', 'ptfe-2dl', 'ptfe-4dl', 'ptfe-6dl', 'ptfe-8dl'].map((id) => {
      const g = getGdl(id);
      expect(g.measuredOxygenTransferCoeffMPerS.status).toBe('measured');
      return g.measuredOxygenTransferCoeffMPerS.value!;
    });
    expect(kO2Series).toEqual([3.3e-5, 2.9e-5, 2.3e-5, 1.5e-5, 0.6e-5]);

    // Cathode assembly presets reference real catalyst & GDL records
    expect(CATHODE_ASSEMBLY_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of CATHODE_ASSEMBLY_PRESETS) {
      expect(hasCathodeCatalyst(preset.catalystFormulationId)).toBe(true);
      expect(hasGdl(preset.gdlId)).toBe(true);
    }

    // Membranes
    expect(MEMBRANE_MATERIALS.length).toBe(4);
    for (const mem of MEMBRANE_MATERIALS) {
      assertAllValidQuantities(mem.id, [
        ['areaSpecificResistanceOhmM2', mem.areaSpecificResistanceOhmM2],
        ['oxygenCrossoverFactor', mem.oxygenCrossoverFactor],
        ['costPerSquareMeterUsd', mem.costPerSquareMeterUsd],
      ]);
    }

    // Microbes: pure vs consortium distinction, illustrative L1 proxies, unknown µ_max / K_S
    expect(MICROBE_CATALOG.length).toBe(16);
    for (const m of MICROBE_CATALOG) {
      expect(m.license).toBe('MIT');
      expect(['consortium', 'pure_culture']).toContain(m.inoculumType);
      assertAllValidQuantities(m.id, [
        ['temperatureWindowC', m.temperatureWindowC],
        ['phWindow', m.phWindow],
        ['midpointPotentialSheV', m.midpointPotentialSheV],
        ['activityMultiplier', m.activityMultiplier],
        ['ceBonus', m.ceBonus],
        ['maxSpecificGrowthRatePerS', m.maxSpecificGrowthRatePerS],
        ['halfSaturationCodKgPerM3', m.halfSaturationCodKgPerM3],
      ]);
      expect(m.activityMultiplier.status).toBe('illustrative');
      expect(m.ceBonus.status).toBe('illustrative');
      expect(m.maxSpecificGrowthRatePerS.status).toBe('unknown');
      expect(m.maxSpecificGrowthRatePerS.value).toBeNull();
      expect(m.halfSaturationCodKgPerM3.status).toBe('unknown');
      expect(m.halfSaturationCodKgPerM3.value).toBeNull();
    }
    expect(MICROBE_CATALOG[0].inoculumType).toBe('consortium');
    expect(MICROBE_CATALOG.slice(1).every((m) => m.inoculumType === 'pure_culture')).toBe(true);
  });

  it('validates ExperimentParameterOverride contracts strictly and keeps BUILT_IN_ANODE_MATERIAL_IDS synced', () => {
    // Parity guard between customMaterials.ts and materials.ts
    expect([...BUILT_IN_ANODE_MATERIAL_IDS].sort()).toEqual(
      ANODE_MATERIALS.map((m) => m.id).sort()
    );

    const validOverride: ExperimentParameterOverride = {
      parameterPath: 'cathode.transferCoefficientAlpha',
      overrideValue: 0.62,
      unit: '1',
      validRange: [0.15, 0.85],
      status: 'measured',
      source: 'RDE Tafel slope calibration in 50 mM PBS',
      reason: 'Measured on specific lab cathode batch',
    };
    expect(validateExperimentParameterOverride(validOverride)).toEqual([]);

    const outOfRange: ExperimentParameterOverride = {
      ...validOverride,
      overrideValue: 1.4,
    };
    expect(validateExperimentParameterOverride(outOfRange).length).toBeGreaterThan(0);

    const missingSource: ExperimentParameterOverride = {
      ...validOverride,
      source: '   ',
    };
    expect(validateExperimentParameterOverride(missingSource).length).toBeGreaterThan(0);

    // #6 P1: Unknown / typoed research override paths MUST be rejected cleanly
    const unknownPath: ExperimentParameterOverride = {
      ...validOverride,
      parameterPath: 'cathode.typoNonExistentField',
    };
    const unknownErrs = validateExperimentParameterOverride(unknownPath);
    expect(unknownErrs.length).toBeGreaterThan(0);
    expect(unknownErrs.join(' ')).toMatch(/unknown researchOverrides parameterPath/i);
  });
});

describe('Issue #3 — Elimination of BET sqrt(SSA) distortion & solver conservation invariants', () => {
  it('proves betSpecificAreaM2PerG and reportedPeakPowerContextMWPerM2 have ZERO effect on L1 solver outputs', async () => {
    const baseCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseState = createDevelopedReferenceState(baseCfg);
    const baseOhmic = computeOhmicBreakdown(baseCfg);
    const baseOut = evaluateCircuit(baseState, baseCfg);

    vi.resetModules();
    const realMaterials = await import('../../src/data/catalogs/materials.ts');
    vi.doMock('../../src/data/catalogs/materials.ts', () => ({
      ...realMaterials,
      getAnodeMaterial: (id: string) => {
        const orig = realMaterials.getAnodeMaterial(id);
        return {
          ...orig,
          betSpecificAreaM2PerG: { ...orig.betSpecificAreaM2PerG, value: 999_999 },
          reportedPeakPowerContextMWPerM2: {
            ...orig.reportedPeakPowerContextMWPerM2,
            value: 888_888,
            status: 'literature_range' as const,
            contextOnly: true,
          },
        };
      },
      getCathodeMaterial: (id: string) => {
        const orig = realMaterials.getCathodeMaterial(id);
        return {
          ...orig,
          betSpecificAreaM2PerG: { ...orig.betSpecificAreaM2PerG, value: 999_999 },
          reportedPeakPowerContextMWPerM2: {
            ...orig.reportedPeakPowerContextMWPerM2,
            value: 777_777,
            status: 'literature_range' as const,
            contextOnly: true,
          },
        };
      },
    }));

    try {
      const mockedEngine = await import('../../src/simulation/engine.ts');
      const mockedOhmic = mockedEngine.computeOhmicBreakdown(baseCfg);
      const mockedOut = mockedEngine.evaluateCircuit(baseState, baseCfg);

      expect(mockedOhmic).toEqual(baseOhmic);
      expect(mockedOut.voltageV).toBe(baseOut.voltageV);
      expect(mockedOut.currentA).toBe(baseOut.currentA);
      expect(mockedOut.powerDensityWpm2).toBe(baseOut.powerDensityWpm2);
      expect(mockedOut.anodeActivationLossV).toBe(baseOut.anodeActivationLossV);
      expect(mockedOut.cathodeActivationLossV).toBe(baseOut.cathodeActivationLossV);
      expect(mockedOut.codUptakeRateKgPerM3S).toBe(baseOut.codUptakeRateKgPerM3S);
    } finally {
      vi.doUnmock('../../src/data/catalogs/materials.ts');
      vi.resetModules();
    }
  });

  it('prevents biochar (BET 350 m²/g) from unphysically inverting graphite-brush (BET 7 m²/g)', () => {
    const brushCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      surfaceTreatmentId: 'none',
      anodeMaterialId: 'graphite-brush',
    };
    const biocharCfg: SimulationConfig = {
      ...brushCfg,
      anodeMaterialId: 'biochar',
    };
    const brushOut = evaluateCircuit(createDevelopedReferenceState(brushCfg), brushCfg);
    const biocharOut = evaluateCircuit(createDevelopedReferenceState(biocharCfg), biocharCfg);

    expect(brushOut.solverStatus).toBe('ok');
    expect(biocharOut.solverStatus).toBe('ok');
    expect(brushOut.anodeActivationLossV).toBeLessThan(biocharOut.anodeActivationLossV);
    expect(brushOut.powerDensityWpm2).toBeGreaterThan(biocharOut.powerDensityWpm2);
  });

  it('prevents high-BET non-PGM carbons from appearing more active than Pt/C via sqrt(BET)', () => {
    const ptCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const ptOut = evaluateCircuit(createDevelopedReferenceState(ptCfg), ptCfg);

    for (const cathodeId of ['activated-carbon', 'fe-n-c', 'fepc-black-pearl', 'mn-n-sludge-carbon', 'mno2']) {
      const altCfg: SimulationConfig = { ...ptCfg, cathodeMaterialId: cathodeId };
      const altOut = evaluateCircuit(createDevelopedReferenceState(altCfg), altCfg);
      expect(altOut.cathodeActivationLossV).toBeGreaterThan(ptOut.cathodeActivationLossV);
      expect(altOut.powerDensityWpm2).toBeLessThan(ptOut.powerDensityWpm2);
    }
  });

  it('keeps cathodic/mass-transport limiting current strictly independent of anode material BET', () => {
    const transportBase: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      initialCodKgPerM3: 2.5,
      influentCodKgPerM3: 2.5,
      initialBiomassKgPerM3: 0.6,
      electrolyteConductivitySPerM: 2.5,
      electrodeSpacingM: 0.01,
      anodeAreaM2: 0.0008,
      cathodeAreaM2: 0.0008,
      externalResistanceOhm: 5,
      surfaceTreatmentId: 'none',
    };

    const limCurrents = ['graphite-plate', 'carbon-cloth', 'graphite-brush', 'biochar', 'gac'].map(
      (anodeMaterialId) => {
        const cfg = { ...transportBase, anodeMaterialId };
        const out = evaluateCircuit(createInitialState(cfg), cfg);
        expect(out.solverStatus).toBe('transport_limited');
        return out.currentA;
      }
    );

    for (const iA of limCurrents) {
      expect(iA).toBeCloseTo(limCurrents[0], 12);
    }
  });

  it('preserves strict mass (< 1e-12 kg), power (< 1e-12 W), and voltage (< 1e-6 V) conservation across all materials & keeps L0 100% material-independent', () => {
    for (const base of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      for (const anode of ANODE_MATERIALS) {
        const domain = resolveAnodeThicknessDomain(anode.id);
        const cfg: SimulationConfig = {
          ...cloneConfig(base),
          anodeMaterialId: anode.id,
          anodeThicknessM: domain.referenceThicknessM,
          anodeThicknessState: domain.fixedState ?? domain.defaultState,
        };
        const st1d = stepSimulation(createInitialState(cfg), cfg, 86400);
        const snap = buildSnapshot(st1d, cfg);
        expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-12);
        expect(Math.abs(snap.outputs.powerW - snap.outputs.voltageV * snap.outputs.currentA)).toBeLessThan(1e-12);
        if (snap.outputs.solverStatus === 'ok') {
          expect(Math.abs(snap.voltageBalanceResidualV)).toBeLessThan(1e-6);
        }
      }
    }

    // L0 remains 100% invariant to anode, cathode, treatment, membrane, and microbe selections
    const l0Base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0',
      internalResistanceOhm: 100,
      externalResistanceOhm: 100,
    };
    const l0Ref = evaluateCircuit(createInitialState(l0Base), l0Base);
    const l0Alt: SimulationConfig = {
      ...l0Base,
      anodeMaterialId: 'biochar',
      cathodeMaterialId: 'plain-carbon',
      surfaceTreatmentId: 'ammonia',
      membraneMaterialId: 'ceramic-terracotta',
      microbeId: 'clostridium_butyricum',
    };
    const l0AltOut = evaluateCircuit(createInitialState(l0Alt), l0Alt);
    expect(l0AltOut.voltageV).toBeCloseTo(l0Ref.voltageV, 12);
    expect(l0AltOut.currentA).toBeCloseTo(l0Ref.currentA, 12);
    expect(l0AltOut.powerW).toBeCloseTo(l0Ref.powerW, 12);
  });
});

describe('Issue #3 — Manifest catalogSchemaVersion provenance & legacy backward-compatible import', () => {
  it('records catalogSchemaVersion 1.0.0 and catalogProvenance in both reference and experiment manifests and round-trips cleanly', () => {
    for (const kind of ['reference', 'experiment'] as const) {
      const cfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
      const state =
        kind === 'reference'
          ? createDevelopedReferenceState(cfg)
          : createExperimentInitialState(cfg, 'fresh');
      const snap = buildSnapshot(state, cfg, kind);
      const manifest: ExperimentManifest = {
        schemaVersion: cfg.schemaVersion,
        catalogSchemaVersion: CATALOG_SCHEMA_VERSION,
        exportedAt: '2026-12-12T00:00:00Z',
        kind,
        config: cfg,
        catalogProvenance: buildManifestCatalogProvenance(cfg),
        latestSnapshot: snap,
      };

      expect(manifest.catalogSchemaVersion).toBe('1.0.0');
      expect(manifest.catalogProvenance?.anodeMaterial.id).toBe('graphite-brush');
      expect(manifest.catalogProvenance?.anodeMaterial.keyStatuses.effectivePorousConductivitySPerM).toBe('unknown');
      expect(manifest.catalogProvenance?.cathodeCatalyst.id).toBe('pt-c');
      expect(manifest.catalogProvenance?.microbe.keyStatuses.maxSpecificGrowthRatePerS).toBe('unknown');

      const raw = serializeSimulationJson(manifest, 2);
      const imported = parseImportedManifestConfig(raw, DUAL_CHAMBER_HCELL_PRESET);
      expect(imported.ok).toBe(true);
      expect(imported.catalogSchemaVersion).toBe('1.0.0');
      expect(imported.config?.anodeMaterialId).toBe('graphite-brush');
      expect(imported.config?.cathodeMaterialId).toBe('pt-c');
    }
  });

  it('imports legacy v0.2.0 and v0.3.0 manifests lacking catalogSchemaVersion cleanly while rejecting invalid overrides', () => {
    const legacyV02 = JSON.stringify({
      schemaVersion: '0.2.0',
      exportedAt: '2026-12-10T00:00:00Z',
      config: {
        ...DUAL_CHAMBER_HCELL_PRESET,
        schemaVersion: '0.2.0',
        anodeMaterialId: 'carbon-felt',
        anodeThicknessM: resolveAnodeThicknessDomain('carbon-felt').referenceThicknessM,
        cathodeMaterialId: 'mno2',
      },
    });
    const resV02 = parseImportedManifestConfig(legacyV02, AIR_CATHODE_MFC_PRESET);
    expect(resV02.ok).toBe(true);
    expect(resV02.config?.schemaVersion).toBe('0.7.0');
    expect(resV02.config?.substrateType).toBe('wastewater');
    expect(resV02.config?.anodeMaterialId).toBe('carbon-felt');
    expect(resV02.config?.cathodeMaterialId).toBe('mno2');

    const legacyV03 = JSON.stringify({
      schemaVersion: '0.3.0',
      kind: 'reference',
      config: {
        ...AIR_CATHODE_MFC_PRESET,
        externalResistanceOhm: 'Infinity',
      },
    });
    const resV03 = parseImportedManifestConfig(legacyV03, DUAL_CHAMBER_HCELL_PRESET);
    expect(resV03.ok).toBe(true);
    expect(resV03.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);

    // Invalid parameterOverride rejected cleanly
    const badOverrideManifest = JSON.stringify({
      schemaVersion: '0.3.0',
      catalogSchemaVersion: '1.0.0',
      config: AIR_CATHODE_MFC_PRESET,
      parameterOverrides: [
        {
          parameterPath: 'cathode.transferCoefficientAlpha',
          overrideValue: 99,
          unit: '1',
          validRange: [0.15, 0.85],
          status: 'illustrative',
          source: 'test',
        },
      ],
    });
    const resBad = parseImportedManifestConfig(badOverrideManifest, AIR_CATHODE_MFC_PRESET);
    expect(resBad.ok).toBe(false);
    expect(resBad.errors.some((e) => e.includes('outside validRange'))).toBe(true);
  });
});

describe('Issues #56, #57 & #50 — Catalog citations, metadata honesty & custom anode resolver contract', () => {
  it('#56: verifies corrected primary citations, DOIs, taxonomy, and physical values across materials & microbes', () => {
    // 1. biochar DOI fixed to Huggins et al. (2014) 10.1016/j.biortech.2014.01.058 (not Arends 2013.12.058)
    const biochar = getAnodeMaterial('biochar');
    expect(biochar.reference).toContain('10.1016/j.biortech.2014.01.058');
    expect(biochar.reference).not.toContain('10.1016/j.biortech.2013.12.058');

    // 2. mno2 & air-mno2-4dl cite Roche, Katuri & Scott (2010) J. Appl. Electrochem. (10.1007/s10800-009-9957-4), never Bioelectrochemistry
    const mno2 = getCathodeCatalyst('mno2');
    const mno2Preset = getCathodeAssemblyPreset('air-mno2-4dl');
    expect(mno2.reference).toContain('J Appl Electrochem 2010');
    expect(mno2.reference).toContain('10.1007/s10800-009-9957-4');
    expect(mno2.reference).not.toMatch(/Bioelectrochemistry/i);
    expect(mno2.referenceLoadingMgPerCm2.source).toContain('10.1007/s10800-009-9957-4');
    expect(mno2.referenceLoadingMgPerCm2.source).not.toMatch(/Bioelectrochemistry/i);
    expect(mno2.utilizationHalfLoadingMgPerCm2.source).toContain('10.1007/s10800-009-9957-4');
    expect(mno2.utilizationHalfLoadingMgPerCm2.source).not.toMatch(/Bioelectrochemistry/i);
    expect(mno2Preset.source).toContain('J Appl Electrochem 2010');
    expect(mno2Preset.source).toContain('10.1007/s10800-009-9957-4');
    expect(mno2Preset.source).not.toMatch(/Bioelectrochemistry/i);

    // 3. ultrex-cmi7000 oxygenPermeabilityMPerS === 0.94e-6 m/s (Kim et al. 2007 Table 1)
    const ultrex = getMembraneMaterial('ultrex-cmi7000');
    const nafion = getMembraneMaterial('nafion-117');
    const ceramic = getMembraneMaterial('ceramic-terracotta');
    expect(ultrex.oxygenPermeabilityMPerS.value).toBeCloseTo(0.94e-6, 12);
    expect(ultrex.oxygenPermeabilityMPerS.status).toBe('measured');
    expect(ultrex.oxygenPermeabilityMPerS.value!).toBeLessThan(nafion.oxygenPermeabilityMPerS.value!);
    expect(nafion.oxygenPermeabilityMPerS.value!).toBeLessThan(ceramic.oxygenPermeabilityMPerS.value!);

    // 4. shewanella_oneidensis_mr4 keeps stable ID, fixes taxonomy to Shewanella sp. MR-4 & cites Dollhopf 2000 / Tebo 1991
    const mr4 = getMicrobe('shewanella_oneidensis_mr4');
    expect(mr4.id).toBe('shewanella_oneidensis_mr4');
    expect(mr4.scientificName).toBe('Shewanella sp. MR-4');
    expect(mr4.strainIdentifier).toBe('MR-4');
    expect(mr4.reference).toContain('10.1016/S0304-4203(00)00030-9');
    expect(mr4.reference).toContain('Tebo');
    expect(mr4.reference).not.toMatch(/Bretschger|MR-1/i);
    expect(mr4.activityMultiplier.status).toBe('illustrative');
    expect(mr4.maxSpecificGrowthRatePerS.status).toBe('unknown');

    // 5. pani-cnt-sponge verified Small 2023 DOI (kinetics stay illustrative), nafion-117 Volkov 2021 locator, pedot-pss flagged unverified
    const pani = getAnodeMaterial('pani-cnt-sponge');
    expect(pani.reference).toContain('10.1002/smll.202304754');
    expect(pani.reference).not.toMatch(/DOI pending/i);
    expect(pani.exchangeCurrentDensityApm2.status).toBe('illustrative');
    expect(pani.betSpecificAreaM2PerG.status).toBe('illustrative');

    const phiSpec = nafion.thickness.scaling!.thicknessIndependentAsrFraction;
    expect(phiSpec.source).toContain('10.1016/j.ssi.2021.115627');
    expect(phiSpec.source).toContain('98% RH');
    expect(phiSpec.source).toContain('1.1 S/m');

    const pedot = getAnodeMaterial('pedot-pss');
    expect(pedot.reference).toMatch(/unverified/i);
    expect(pedot.reference).toMatch(/messai\.io/i);
    expect(pedot.warnings.some((w) => /unverified/i.test(w))).toBe(true);
  });

  it('#57: removes stale symmetric-BV & Issue #5 metadata notes and quarantines dead microbe.ceBonus from manifest provenance', () => {
    for (const anode of ANODE_MATERIALS) {
      expect(anode.transferCoefficientAlpha.note ?? '').not.toMatch(/symmetric L1 BV|uses symmetric BV/i);
      expect(anode.transferCoefficientAlpha.note ?? '').toMatch(/asymmetric n_rds=1/i);
    }

    for (const tr of CATHODE_LAYER_TREATMENTS) {
      expect(tr.deferredNote).not.toMatch(/Issue #5/i);
    }

    for (const m of MICROBE_CATALOG) {
      expect(m.ceBonus.contextOnly).toBe(true);
      expect(m.ceBonus.note ?? '').toMatch(/deprecated|unwired|never read/i);
    }

    const prov = buildManifestCatalogProvenance(AIR_CATHODE_MFC_PRESET);
    expect('ceBonus' in prov.microbe.keyStatuses).toBe(false);
  });

  it('#50: enforces canonical per-parameter allowed physical bases and rejects incompatible fallback thickness domains in materials.ts', () => {
    expect(CANONICAL_CUSTOM_ANODE_ALLOWED_BASES.exchangeCurrentDensityApm2).toEqual(['projected_area']);
    expect(isAllowedCustomAnodeBasis('exchangeCurrentDensityApm2', 'projected_area')).toBe(true);
    expect(isAllowedCustomAnodeBasis('exchangeCurrentDensityApm2', 'BET_N2')).toBe(false);
    expect(isAllowedCustomAnodeBasis('exchangeCurrentDensityApm2', 'ECSA')).toBe(false);
    expect(isAllowedCustomAnodeBasis('effectiveSolidConductivitySPerM', 'effective_porous_wet')).toBe(true);
    expect(isAllowedCustomAnodeBasis('effectiveSolidConductivitySPerM', 'bulk_solid')).toBe(false);
    expect(getBuiltInAnodeReferenceThicknessM('carbon-cloth')).toBeCloseTo(0.00035, 9);
    expect(getBuiltInAnodeReferenceThicknessM('carbon-paper')).toBeCloseTo(0.00019, 9);
    expect(getBuiltInAnodeReferenceThicknessM('carbon-felt')).toBeCloseTo(0.0064, 9);

    const makeCustomBase = () => ({
      name: 'Resolver Contract Test Anode',
      structureClass: 'felt' as const,
      color: '#222222',
      fallbackReferenceAnodeId: 'carbon-felt' as string | null,
      solverParameters: {
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: 0.001,
          unit: 'A/m²',
          status: 'measured',
          basis: 'projected_area',
          source: 'lab log',
        }),
        transferCoefficientAlpha: makeCustomQuantity({
          value: 0.5,
          unit: '1',
          status: 'assumed',
          basis: 'kinetic_apparent',
          source: 'assumed',
        }),
        bioAccessibleAreaFactor: makeCustomQuantity({
          value: 2.5,
          unit: '1',
          status: 'assumed',
          basis: 'bio_accessible_ratio',
          source: 'assumed',
        }),
        areaSpecificResistanceOhmM2: makeCustomQuantity({
          value: 0.0005,
          unit: 'Ω·m²',
          status: 'measured',
          basis: 'projected_area',
          source: 'EIS',
        }),
        contactResistanceOhmM2: makeCustomQuantity({
          value: 0,
          unit: 'Ω·m²',
          status: 'assumed',
          basis: 'projected_area',
          source: 'lumped',
        }),
        porosity: makeCustomQuantity({
          value: 0.85,
          unit: '1',
          status: 'measured',
          basis: 'porous_void_fraction',
          source: 'gravimetric',
        }),
        tortuosity: makeCustomQuantity({
          value: 1.8,
          unit: '1',
          status: 'assumed',
          basis: 'porous_void_fraction',
          source: 'Bruggeman',
        }),
        volumetricSurfaceAreaM2PerM3: makeCustomQuantity({
          value: 5000,
          unit: 'm²/m³',
          status: 'assumed',
          basis: 'volumetric_electrode',
          source: 'fiber geom',
        }),
        effectiveSolidConductivitySPerM: makeCustomQuantity({
          value: 12,
          unit: 'S/m',
          status: 'measured',
          basis: 'effective_porous_wet',
          source: '4-point probe',
        }),
        referenceThicknessM: makeCustomQuantity({
          value: 0.006,
          unit: 'm',
          status: 'measured',
          basis: 'wet_uncompressed',
          source: 'micrometer',
        }),
        thicknessMode: 'adjustable' as const,
        thicknessBasis: 'wet_uncompressed' as const,
        adjustableThicknessRangeM: [0.001, 0.02] as readonly [number, number],
      },
      characterization: {
        betSpecificAreaM2PerG: makeCustomUnknownQuantity('m²/g', 'BET_N2'),
      },
    });

    // Fixture A: incompatible physical basis ('BET_N2' and 'ECSA') on exchangeCurrentDensityApm2 is REJECTED
    for (const badBasis of ['BET_N2', 'ECSA']) {
      const baseDraft = makeCustomBase();
      const badRev = createCustomAnodeProfile({
        ...baseDraft,
        solverParameters: {
          ...baseDraft.solverParameters,
          exchangeCurrentDensityApm2: makeCustomQuantity({
            value: 0.002,
            unit: 'A/m²',
            status: 'measured',
            basis: badBasis,
            source: 'bad basis fixture',
          }),
        },
      });
      const contract = validateCustomAnodeResolverContract(badRev);
      expect(contract.valid).toBe(false);
      expect(contract.errors.join(' ')).toContain(badBasis);
      expect(hasAnodeMaterial(badRev.profileId, badRev)).toBe(false);

      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L2',
        anodeMaterialId: badRev.profileId,
        customAnodeProfile: badRev,
        anodeThicknessM: 0.006,
      };
      expect(validateConfig(cfg).valid).toBe(false);
      expect(() => resolveAnodeMaterial(cfg)).toThrow(/incompatible/i);
    }

    // Fixture B: unknown referenceThicknessM + carbon-cloth fallback (0.35 mm) outside adjustableThicknessRangeM [5, 20] mm is REJECTED
    const baseDraft = makeCustomBase();
    const badFallbackThickRev = createCustomAnodeProfile({
      ...baseDraft,
      fallbackReferenceAnodeId: 'carbon-cloth',
      solverParameters: {
        ...baseDraft.solverParameters,
        referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.005, 0.02],
      },
    });
    const thickContract = validateCustomAnodeResolverContract(badFallbackThickRev);
    expect(thickContract.valid).toBe(false);
    expect(thickContract.errors.join(' ')).toMatch(/0\.00035|carbon-cloth|adjustableThicknessRangeM/i);
    expect(hasAnodeMaterial(badFallbackThickRev.profileId, badFallbackThickRev)).toBe(false);
    expect(() =>
      resolveAnodeThicknessDomain(badFallbackThickRev.profileId, badFallbackThickRev)
    ).toThrow(/adjustableThicknessRangeM/i);
    const badThickCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: badFallbackThickRev.profileId,
      customAnodeProfile: badFallbackThickRev,
      anodeThicknessM: 0.006,
    };
    expect(validateConfig(badThickCfg).valid).toBe(false);
    expect(() => resolveAnodeMaterial(badThickCfg)).toThrow(/adjustableThicknessRangeM/i);

    // Fixture C: unknown referenceThicknessM + carbon-felt fallback (6.4 mm) INSIDE [0.5, 20] mm succeeds cleanly without clamping contradiction
    const okFallbackThickRev = createCustomAnodeProfile({
      ...baseDraft,
      fallbackReferenceAnodeId: 'carbon-felt',
      solverParameters: {
        ...baseDraft.solverParameters,
        referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.0005, 0.02],
      },
    });
    expect(validateCustomAnodeResolverContract(okFallbackThickRev).valid).toBe(true);
    const okCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L2',
      anodeMaterialId: okFallbackThickRev.profileId,
      customAnodeProfile: okFallbackThickRev,
      anodeThicknessM: 0.0064,
    };
    expect(validateConfig(okCfg).valid).toBe(true);
    const resolvedOk = resolveAnodeMaterial(okCfg);
    const inheritedThick = resolvedOk.inheritedParameters.find((p) => p.key === 'referenceThicknessM');
    expect(inheritedThick?.inheritedValue).toBeCloseTo(0.0064, 9);
    expect(resolvedOk.thicknessDomain.referenceThicknessM).toBeCloseTo(0.0064, 9);

    // Fixture D: L1 custom anode with fallbackReferenceAnodeId: null + referenceThicknessM: unknown +
    // adjustableThicknessRangeM [0.2, 1.0] mm (default 5 mm fallback lies outside range) must return
    // valid: false cleanly in both validateCustomAnodeResolverContract and validateConfig (never throw!)
    const noFallbackBadRangeRev = createCustomAnodeProfile({
      ...baseDraft,
      fallbackReferenceAnodeId: null,
      solverParameters: {
        ...baseDraft.solverParameters,
        referenceThicknessM: makeCustomUnknownQuantity('m', 'wet_uncompressed'),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.0002, 0.001],
      },
    });
    const noFbContract = validateCustomAnodeResolverContract(noFallbackBadRangeRev);
    expect(noFbContract.valid).toBe(false);
    expect(noFbContract.errors.join(' ')).toMatch(/0\.005|adjustableThicknessRangeM/i);
    expect(hasAnodeMaterial(noFallbackBadRangeRev.profileId, noFallbackBadRangeRev)).toBe(false);
    const noFbL1Cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      anodeMaterialId: noFallbackBadRangeRev.profileId,
      customAnodeProfile: noFallbackBadRangeRev,
      anodeThicknessM: 0.0005,
    };
    let noFbValidation: ReturnType<typeof validateConfig> | null = null;
    expect(() => {
      noFbValidation = validateConfig(noFbL1Cfg);
    }).not.toThrow();
    expect(noFbValidation!.valid).toBe(false);
    expect(noFbValidation!.errors.join(' ')).toMatch(/0\.005|adjustableThicknessRangeM/i);

    // Fixture E: explicit referenceThicknessM.value (10 mm) outside adjustableThicknessRangeM [0.2, 1.0] mm
    // is caught by validateCustomAnodeResolverContract standalone and validateConfig without throwing
    const explicitBadRangeRev = createCustomAnodeProfile({
      ...baseDraft,
      fallbackReferenceAnodeId: null,
      solverParameters: {
        ...baseDraft.solverParameters,
        referenceThicknessM: makeCustomQuantity({
          value: 0.01,
          unit: 'm',
          status: 'measured',
          basis: 'wet_uncompressed',
          source: 'micrometer',
        }),
        thicknessMode: 'adjustable',
        adjustableThicknessRangeM: [0.0002, 0.001],
      },
    });
    const explicitContract = validateCustomAnodeResolverContract(explicitBadRangeRev);
    expect(explicitContract.valid).toBe(false);
    expect(explicitContract.errors.join(' ')).toMatch(/0\.01|adjustableThicknessRangeM/i);
    const explicitBadCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      anodeMaterialId: explicitBadRangeRev.profileId,
      customAnodeProfile: explicitBadRangeRev,
      anodeThicknessM: 0.0005,
    };
    let explicitValidation: ReturnType<typeof validateConfig> | null = null;
    expect(() => {
      explicitValidation = validateConfig(explicitBadCfg);
    }).not.toThrow();
    expect(explicitValidation!.valid).toBe(false);
  });

  it('Issues #62 & #63 regression: exposes porous ceramic transport metadata, reconciled ceramic ASR, anode compressibility metadata, and shared registry integrity', () => {
    const ceramic = getMembraneMaterial('ceramic-terracotta');
    expect(ceramic.porousTransport).toBeDefined();
    const porous = ceramic.porousTransport!;
    expect(porous.ionicConductionMode).toBe('pore_electrolyte');
    assertAllValidQuantities('ceramic-terracotta.porousTransport', [
      ['openPorosity', porous.openPorosity],
      ['tortuosity', porous.tortuosity],
      ['referenceElectrolyteConductivitySPerM', porous.referenceElectrolyteConductivitySPerM],
    ]);
    expect(porous.openPorosity.value).toBeCloseTo(0.22, 10);
    expect(porous.tortuosity.value).toBeCloseTo(2.5, 10);
    expect(porous.referenceElectrolyteConductivitySPerM.value).toBeCloseTo(0.8, 10);
    expect(porous.openPorosity.source).toContain('10.1007/s00449-013-0967-6');
    expect(porous.openPorosity.source).toContain('10.2166/wst.2011.822');

    // Exact porous-medium consistency: ASR_ref === L_ref * tau / (eps * sigma_ref) (zero double-counting!)
    const expectedCeramicAsr =
      (ceramic.thickness.reference.value! * porous.tortuosity.value!) /
      (porous.openPorosity.value! * porous.referenceElectrolyteConductivitySPerM.value!);
    expect(ceramic.areaSpecificResistanceOhmM2.value).toBeCloseTo(expectedCeramicAsr, 12);
    expect(ceramic.areaSpecificResistanceOhmM2.range).toEqual([0.024, 0.12]);
    expect(ceramic.thickness.scaling?.adjustableRangeM).toEqual([3.0e-3, 8.5e-3]);

    // Dense polymer membranes and membraneless must NOT carry porous ceramic pore-electrolyte scaling
    expect(getMembraneMaterial('nafion-117').porousTransport).toBeUndefined();
    expect(getMembraneMaterial('ultrex-cmi7000').porousTransport).toBeUndefined();
    expect(getMembraneMaterial('membraneless').porousTransport).toBeUndefined();

    // #63 Anode compressibility metadata distinguishes compressible fibrous/sponge anodes from fixed/rigid electrodes
    const expectedCompressible = new Set([
      'carbon-felt',
      'pda-fe3o4-cf',
      'durian-shell-ppy',
      'pani-cnt-sponge',
      'graphene-foam',
      'carbon-foam',
    ]);
    for (const anode of ANODE_MATERIALS) {
      const dom = resolveAnodeThicknessDomain(anode.id);
      const comp = dom.compressibility;
      expect(comp).toBeDefined();
      const shouldBeCompressible = expectedCompressible.has(anode.id);
      expect(comp.compressible, `${anode.id} compressibility mismatch`).toBe(shouldBeCompressible);
      expect(isAnodeMaterialCompressible(anode.id)).toBe(shouldBeCompressible);
      if (shouldBeCompressible) {
        expect(comp.compressibilityClass).toBe('compressible_fibrous');
        expect(comp.illustrativeCompressionThicknessRatio).toBeCloseTo(0.75, 10);
        expect(comp.illustrativeTortuosityMultiplier).toBeCloseTo(1.18, 10);
        expect(comp.illustrativeConductivityMultiplier).toBeCloseTo(1 / 0.75, 10);
        // Solid-volume conservation check: L_comp * (1/lambda) === L_0
        expect(
          comp.illustrativeCompressionThicknessRatio * comp.illustrativeConductivityMultiplier
        ).toBeCloseTo(1.0, 12);
      } else {
        expect(comp.compressibilityClass).toBe('incompressible_rigid');
        expect(comp.illustrativeCompressionThicknessRatio).toBe(1.0);
        expect(comp.illustrativeTortuosityMultiplier).toBe(1.0);
        expect(comp.illustrativeConductivityMultiplier).toBe(1.0);
      }
    }

    // Legacy dry_nominal & wet_uncompressed remain backward-compatible and normalize identically
    expect(normalizeOperationalAnodeThicknessState('dry_nominal')).toBe('uncompressed');
    expect(normalizeOperationalAnodeThicknessState('wet_uncompressed')).toBe('uncompressed');
    expect(normalizeOperationalAnodeThicknessState('compressed_in_cell')).toBe('compressed');
    expect(resolveAnodeThicknessDomain('graphite-plate').compressibility.referenceMeasurementBasis).toBe(
      'dry_nominal'
    );
    expect(resolveAnodeThicknessDomain('carbon-cloth').compressibility.referenceMeasurementBasis).toBe(
      'as_supplied'
    );
    expect(resolveAnodeThicknessDomain('carbon-felt').compressibility.referenceMeasurementBasis).toBe(
      'wet_uncompressed'
    );

    const dryFelt = resolveAnodeThickness({
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      anodeThicknessState: 'dry_nominal',
    });
    const wetFelt = resolveAnodeThickness({
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      anodeThicknessState: 'wet_uncompressed',
    });
    expect(dryFelt.effectiveThicknessM).toBeCloseTo(wetFelt.effectiveThicknessM, 12);
    expect(dryFelt.effectiveThicknessState).toBe('dry_nominal');
    expect(wetFelt.effectiveThicknessState).toBe('wet_uncompressed');

    // #61 Shared electrode material registry integrity (100% coverage, zero dangling IDs)
    expect(verifySharedMaterialRegistryIntegrity()).toEqual([]);
    expect(STANDARD_SHARED_ELECTRODE_MATERIALS.length).toBe(11);
    for (const entry of SHARED_ELECTRODE_MATERIALS) {
      assertAllValidQuantities(`shared.${entry.id}`, [
        ['porosity', entry.physical.porosity],
        ['bulkSolidConductivitySPerM', entry.physical.bulkSolidConductivitySPerM],
        ['bulkDensityKgPerM3', entry.physical.bulkDensityKgPerM3],
      ]);
    }
  });
});
