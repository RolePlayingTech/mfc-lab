import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_ANODE_MATERIAL_IDS } from '../../src/data/catalogs/customMaterials.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATALOG_SCHEMA_VERSION,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_CATALYST_FORMULATIONS,
  CATHODE_LAYER_TREATMENTS,
  GDL_CATALOG,
  getAnodeMaterial,
  getCathodeCatalyst,
  getGdl,
  hasCathodeCatalyst,
  hasGdl,
  MEMBRANE_MATERIALS,
  resolveAnodeThicknessDomain,
  SURFACE_TREATMENTS,
} from '../../src/data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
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
    expect(ANODE_MATERIALS.length).toBe(19);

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

    expect(CATHODE_CATALYST_FORMULATIONS.length).toBe(12);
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
