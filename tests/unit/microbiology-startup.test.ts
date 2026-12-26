import { describe, expect, it } from 'vitest';
import { getMicrobe, MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  diffExperimentConfig,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from '../../src/simulation/constants.ts';
import {
  buildManifestCatalogProvenance,
  buildSnapshot,
  cloneConfig,
  createDevelopedReferenceState,
  createExperimentInitialState,
  resolveAnodeElectrodeCouple,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import { validateSimulationState } from '../../src/simulation/protocolManifest.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  SUBSTRATE_TYPES,
  type SimulationConfig,
  type SubstrateType,
} from '../../src/simulation/types.ts';

function runBatch30Days(cfg: SimulationConfig) {
  const batchCfg: SimulationConfig = { ...cloneConfig(cfg), flowRateM3PerS: 0 };
  let st = createExperimentInitialState(batchCfg, 'mature');
  for (let d = 0; d < 30; d++) {
    st = stepSimulation(st, batchCfg, 86400);
  }
  return buildSnapshot(st, batchCfg, 'experiment');
}

describe('Issue #7 — 1. Elimination of 30-day batch-energy inversion via coupled 3-pathway COD closure', () => {
  it('ensures optimal 28 °C pH 7.0 baseline strictly outperforms cold, suboptimal pH, and weak fermenters over 30-day batch runs on both reactors', () => {
    const scenarios: Array<{ label: string; base: SimulationConfig }> = [
      { label: 'Air-Cathode (Geobacter / acetate)', base: AIR_CATHODE_MFC_PRESET },
      {
        label: 'Air-Cathode (Mixed consortium / wastewater)',
        base: {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          microbeId: 'mixed-wastewater-consortium',
          substrateType: 'wastewater',
        },
      },
      { label: 'H-Cell (Mixed consortium / wastewater)', base: DUAL_CHAMBER_HCELL_PRESET },
    ];

    for (const { base } of scenarios) {
      const baseline = runBatch30Days(base);
      const cold15 = runBatch30Days({ ...cloneConfig(base), temperatureK: 288.15 });
      const acidPh6 = runBatch30Days({ ...cloneConfig(base), ph: 6.0, catholytePh: 6.0 });
      const alkPh78 = runBatch30Days({ ...cloneConfig(base), ph: 7.8, catholytePh: 7.8 });
      const weakMicrobe = runBatch30Days({
        ...cloneConfig(base),
        microbeId: 'clostridium_butyricum',
      });

      // Optimal baseline strictly delivers MORE gross batch energy than every physiological stressor
      expect(baseline.state.cumulativeEnergyJ).toBeGreaterThan(cold15.state.cumulativeEnergyJ);
      expect(baseline.state.cumulativeEnergyJ).toBeGreaterThan(acidPh6.state.cumulativeEnergyJ);
      expect(baseline.state.cumulativeEnergyJ).toBeGreaterThan(alkPh78.state.cumulativeEnergyJ);
      expect(baseline.state.cumulativeEnergyJ).toBeGreaterThan(weakMicrobe.state.cumulativeEnergyJ);

      // Exact COD conservation and bounded CE on every 30-day trajectory
      for (const snap of [baseline, cold15, acidPh6, alkPh78, weakMicrobe]) {
        expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-12);
        expect(snap.coulombicEfficiency).toBeGreaterThanOrEqual(0);
        expect(snap.coulombicEfficiency).toBeLessThanOrEqual(1 + 1e-9);
        const totalPathways =
          snap.state.cumulativeCodElectrogenicKg +
          snap.state.cumulativeCodAerobicKg +
          snap.state.cumulativeCodNonEetKg;
        expect(totalPathways).toBeCloseTo(snap.state.cumulativeCodConsumedKg, 12);
      }
    }
  });
});

describe('Issue #7 — 2. Strict electron + biomass closure (CE + Y <= 1) and OCV zero electrogenic flux', () => {
  it('enforces instantaneousCe + instantaneousYieldFraction <= 1.0 and exact 3-pathway COD sum across load sweeps', () => {
    const configs: SimulationConfig[] = [
      AIR_CATHODE_MFC_PRESET,
      DUAL_CHAMBER_HCELL_PRESET,
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        microbeId: 'mixed-wastewater-consortium',
        substrateType: 'glucose',
        gdlId: 'ptfe-0dl',
      },
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        microbeId: 'shewanella_oneidensis_mr1',
        substrateType: 'lactate',
      },
    ];
    const loads = [10, 40, 100, 300, 1000, 10000, Number.POSITIVE_INFINITY];
    const coulombsPerKgCod =
      (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
      PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;

    for (const baseCfg of configs) {
      for (const rExt of loads) {
        const cfg: SimulationConfig = { ...cloneConfig(baseCfg), externalResistanceOhm: rExt };
        const st = createExperimentInitialState(cfg, 'partial');
        const snap = buildSnapshot(st, cfg, 'experiment');
        const out = snap.outputs;

        expect(out.instantaneousCe + out.instantaneousYieldFraction).toBeLessThanOrEqual(1 + 1e-12);
        expect(out.instantaneousCe).toBeLessThanOrEqual(out.effectiveCeCeiling + 1e-12);
        expect(out.codFluxFaradaicKgPerS).toBeCloseTo(out.currentA / coulombsPerKgCod, 16);

        const sumFlux =
          out.codFluxElectrogenicKgPerS +
          out.codFluxAerobicCrossoverKgPerS +
          out.codFluxCompetingAnaerobicKgPerS;
        expect(sumFlux).toBeCloseTo(out.codUptakeRateKgPerM3S * cfg.anodeVolumeM3, 15);
        expect(out.aerobicCodSinkKgPerS + out.anaerobicCodAvailableKgPerS).toBeCloseTo(
          sumFlux,
          15
        );

        const ceCheck = runPhysicsSanityChecks(snap, cfg).find((c) => c.id === 'ce_bound');
        expect(ceCheck?.passed).toBe(true);
      }
    }
  });

  it('maintains strictly zero electrogenic COD flux and zero biofilm electrogenic growth at open circuit (OCV)', () => {
    const ocvCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      externalResistanceOhm: Number.POSITIVE_INFINITY,
      flowRateM3PerS: 0,
    };
    const st0 = createExperimentInitialState(ocvCfg, 'fresh');
    const snap0 = buildSnapshot(st0, ocvCfg, 'experiment');
    expect(snap0.outputs.solverStatus).toBe('open_circuit');
    expect(snap0.outputs.voltageV).toBeGreaterThan(0.7);
    expect(snap0.outputs.currentA).toBe(0);
    expect(snap0.outputs.codFluxElectrogenicKgPerS).toBe(0);
    expect(snap0.outputs.codFluxFaradaicKgPerS).toBe(0);
    expect(snap0.outputs.codFluxBiofilmGrowthKgPerS).toBe(0);
    expect(snap0.outputs.instantaneousYieldFraction).toBe(0);

    const st10 = stepSimulation(st0, ocvCfg, 10 * 86400);
    expect(st10.cumulativeChargeC).toBe(0);
    expect(st10.cumulativeEnergyJ).toBe(0);
    expect(st10.cumulativeCodElectrogenicKg).toBe(0);
    expect(st10.cumulativeCodFaradaicKg).toBe(0);
    expect(st10.cumulativeCodGrowthKg).toBe(0);
    const snap10 = buildSnapshot(st10, ocvCfg, 'experiment');
    expect(Math.abs(snap10.massBalanceResidualKg)).toBeLessThan(1e-12);
  });
});

describe('Issue #7 — 3. Substrate compatibility, oxygen physiology & catalog provenance honesty', () => {
  it('keeps unmeasured strain kinetics unknown while enforcing documented substrate compatibility warnings and zero activity on incompatible donors', () => {
    for (const m of MICROBE_CATALOG) {
      expect(m.maxSpecificGrowthRatePerS.status).toBe('unknown');
      expect(m.maxSpecificGrowthRatePerS.value).toBeNull();
      expect(m.halfSaturationCodKgPerM3.status).toBe('unknown');
      expect(m.halfSaturationCodKgPerM3.value).toBeNull();
      expect(m.attachmentVelocityMPerS.status).toBe('illustrative');
      expect(m.detachmentCoeffPerM2S.status).toBe('illustrative');
      expect(m.acclimationLagS.status).toBe('illustrative');
      expect(m.competingNonEetRatePerS.status).toBe('illustrative');
      expect(m.aerobicHeterotrophFraction.status).toBe('illustrative');
      expect(m.oxygenInhibitionKiMolPerM3.status).toBe('illustrative');
      for (const sub of SUBSTRATE_TYPES) {
        expect(m.substrateCompatibility[sub]).toBeGreaterThanOrEqual(0);
        expect(m.substrateCompatibility[sub]).toBeLessThanOrEqual(1);
      }
    }

    // Geobacter sulfurreducens on acetate vs glucose
    const geoAcetateCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      microbeId: 'geobacter_sulfurreducens_pca',
      substrateType: 'acetate',
    };
    const geoGlucoseCfg: SimulationConfig = {
      ...cloneConfig(geoAcetateCfg),
      substrateType: 'glucose',
    };
    const acetSnap = buildSnapshot(
      createDevelopedReferenceState(geoAcetateCfg),
      geoAcetateCfg,
      'reference'
    );
    const glucSnap = buildSnapshot(
      createDevelopedReferenceState(geoGlucoseCfg),
      geoGlucoseCfg,
      'reference'
    );

    expect(acetSnap.substrateCompatibilityFactor).toBe(1);
    expect(acetSnap.powerDensityMWPerM2).toBeGreaterThan(200);
    expect(acetSnap.warnings).not.toContain('substrate_microbe_incompatible');

    expect(glucSnap.substrateCompatibilityFactor).toBe(0);
    expect(glucSnap.outputs.currentA).toBe(0);
    expect(glucSnap.outputs.powerW).toBe(0);
    expect(glucSnap.codFluxElectrogenicKgPerS).toBe(0);
    expect(glucSnap.warnings).toContain('substrate_microbe_incompatible');

    // Fresh Geobacter on glucose cannot colonize or grow over 10 days
    const freshGluc0 = createExperimentInitialState(geoGlucoseCfg, 'fresh');
    const freshGluc10 = stepSimulation(freshGluc0, geoGlucoseCfg, 10 * 86400);
    expect(freshGluc10.cumulativeChargeC).toBe(0);
    expect(freshGluc10.attachedActiveBiofilmKgPerM2).toBeLessThanOrEqual(
      freshGluc0.attachedActiveBiofilmKgPerM2
    );

    // Shewanella oneidensis prefers lactate (1.0) over acetate (0.15)
    const shew = getMicrobe('shewanella_oneidensis_mr1');
    expect(shew.substrateCompatibility.lactate).toBeGreaterThan(
      shew.substrateCompatibility.acetate
    );
    const shewLact = buildSnapshot(
      createExperimentInitialState(
        { ...cloneConfig(AIR_CATHODE_MFC_PRESET), microbeId: shew.id, substrateType: 'lactate' },
        'fresh'
      ),
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), microbeId: shew.id, substrateType: 'lactate' },
      'experiment'
    );
    const shewAcet = buildSnapshot(
      createExperimentInitialState(
        { ...cloneConfig(AIR_CATHODE_MFC_PRESET), microbeId: shew.id, substrateType: 'acetate' },
        'fresh'
      ),
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), microbeId: shew.id, substrateType: 'acetate' },
      'experiment'
    );
    expect(shewLact.outputs.electronSupplyBoundA).toBeGreaterThan(
      shewAcet.outputs.electronSupplyBoundA * 3
    );
    expect(shewAcet.warnings).toContain('substrate_microbe_low_compatibility');

    // Mixed wastewater consortium runs on all 4 substrates; complex glucose/wastewater have higher competing non-EET sink & lower CE than acetate
    const mixedOn = (sub: SubstrateType) => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        microbeId: 'mixed-wastewater-consortium',
        substrateType: sub,
      };
      return buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
    };
    const mAcet = mixedOn('acetate');
    const mLact = mixedOn('lactate');
    const mGluc = mixedOn('glucose');
    const mWw = mixedOn('wastewater');
    for (const s of [mAcet, mLact, mGluc, mWw]) {
      expect(s.powerDensityMWPerM2).toBeGreaterThan(100);
      expect(s.warnings).not.toContain('substrate_microbe_incompatible');
    }
    expect(mGluc.codFluxCompetingAnaerobicKgPerS).toBeGreaterThan(
      mAcet.codFluxCompetingAnaerobicKgPerS * 2
    );
    expect(mWw.codFluxCompetingAnaerobicKgPerS).toBeGreaterThan(
      mAcet.codFluxCompetingAnaerobicKgPerS * 2
    );
    expect(mAcet.outputs.instantaneousCe).toBeGreaterThan(mGluc.outputs.instantaneousCe);
    expect(mAcet.outputs.instantaneousCe).toBeGreaterThan(mWw.outputs.instantaneousCe);
  });

  it('distinguishes strict anaerobe O2 inhibition (zero aerobic sink) from mixed-consortium aerobic O2 scavenging', () => {
    const geo0dl = buildSnapshot(
      createDevelopedReferenceState({ ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-0dl' }),
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-0dl' },
      'reference'
    );
    const geo8dl = buildSnapshot(
      createDevelopedReferenceState({ ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-8dl' }),
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), gdlId: 'ptfe-8dl' },
      'reference'
    );
    expect(geo0dl.codFluxAerobicCrossoverKgPerS).toBe(0);
    expect(geo8dl.codFluxAerobicCrossoverKgPerS).toBe(0);
    expect(geo0dl.outputs.oxygenInhibitionFactor).toBeLessThan(
      geo8dl.outputs.oxygenInhibitionFactor
    );

    const mixBase: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'wastewater',
    };
    const mix0dl = buildSnapshot(
      createDevelopedReferenceState({ ...mixBase, gdlId: 'ptfe-0dl' }),
      { ...mixBase, gdlId: 'ptfe-0dl' },
      'reference'
    );
    const mix8dl = buildSnapshot(
      createDevelopedReferenceState({ ...mixBase, gdlId: 'ptfe-8dl' }),
      { ...mixBase, gdlId: 'ptfe-8dl' },
      'reference'
    );
    expect(mix0dl.codFluxAerobicCrossoverKgPerS).toBeGreaterThan(
      mix8dl.codFluxAerobicCrossoverKgPerS
    );
    expect(mix0dl.codFluxAerobicCrossoverKgPerS).toBeGreaterThan(0);
    expect(mix0dl.outputs.oxygenInhibitionFactor).toBeGreaterThan(0.95);
    expect(mix0dl.outputs.instantaneousCe).toBeLessThan(mix8dl.outputs.instantaneousCe);
  });
});

describe('Issue #7 — 4. Biofilm startup dynamics, carrying capacity, abiotic sterility & speed invariance', () => {
  it('colonizes fresh inoculation smoothly from ~2.5 µm to >50 µm, responds to anode bio-accessibility, and keeps abiotic X=0 strictly zero over 60d', () => {
    const fresh0 = createExperimentInitialState(AIR_CATHODE_MFC_PRESET, 'fresh');
    const snap0 = buildSnapshot(fresh0, AIR_CATHODE_MFC_PRESET, 'experiment');
    expect(snap0.biofilmThicknessUm).toBeCloseTo(2.5, 5);
    expect(snap0.acclimationFraction).toBeCloseTo(0.15, 5);

    const day1 = stepSimulation(fresh0, AIR_CATHODE_MFC_PRESET, 86400);
    const day3 = stepSimulation(day1, AIR_CATHODE_MFC_PRESET, 2 * 86400);
    const day10 = stepSimulation(day3, AIR_CATHODE_MFC_PRESET, 7 * 86400);
    const s1 = buildSnapshot(day1, AIR_CATHODE_MFC_PRESET, 'experiment');
    const s3 = buildSnapshot(day3, AIR_CATHODE_MFC_PRESET, 'experiment');
    const s10 = buildSnapshot(day10, AIR_CATHODE_MFC_PRESET, 'experiment');

    expect(s1.biofilmThicknessUm).toBeGreaterThan(snap0.biofilmThicknessUm * 2);
    expect(s3.biofilmThicknessUm).toBeGreaterThan(s1.biofilmThicknessUm * 2);
    expect(s10.biofilmThicknessUm).toBeGreaterThan(50);
    expect(s10.acclimationFraction).toBeGreaterThan(0.95);
    expect(Math.abs(s10.massBalanceResidualKg)).toBeLessThan(1e-12);

    // Higher bio-accessible anode (graphite-brush vs graphite-plate) supports thicker mature biofilm
    const brushCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      anodeMaterialId: 'graphite-brush',
      surfaceTreatmentId: 'none',
    };
    const plateCfg: SimulationConfig = {
      ...cloneConfig(brushCfg),
      anodeMaterialId: 'graphite-plate',
    };
    const brushEnd = buildSnapshot(
      stepSimulation(createExperimentInitialState(brushCfg, 'fresh'), brushCfg, 14 * 86400),
      brushCfg,
      'experiment'
    );
    const plateEnd = buildSnapshot(
      stepSimulation(createExperimentInitialState(plateCfg, 'fresh'), plateCfg, 14 * 86400),
      plateCfg,
      'experiment'
    );
    expect(brushEnd.biofilmThicknessUm).toBeGreaterThan(plateEnd.biofilmThicknessUm);

    // Sterile abiotic control (X_0 = 0) stays identically 0 across all 4 biological states for 60 days
    for (const preset of [AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET]) {
      const abioticCfg: SimulationConfig = {
        ...cloneConfig(preset),
        initialBiomassKgPerM3: 0,
      };
      const stAb0 = createExperimentInitialState(abioticCfg, 'fresh');
      const stAb60 = stepSimulation(stAb0, abioticCfg, 60 * 86400);
      const abSnap = buildSnapshot(stAb60, abioticCfg, 'experiment');
      expect(abSnap.state.suspendedBiomassKgPerM3).toBe(0);
      expect(abSnap.state.attachedActiveBiofilmKgPerM2).toBe(0);
      expect(abSnap.state.attachedInactiveBiofilmKgPerM2).toBe(0);
      expect(abSnap.state.acclimationFraction).toBe(0);
      expect(abSnap.biofilmThicknessUm).toBe(0);
      expect(abSnap.biofilmCoverage).toBe(0);
      expect(abSnap.outputs.currentA).toBe(0);
      expect(abSnap.state.cumulativeEnergyJ).toBe(0);
      expect(Math.abs(abSnap.massBalanceResidualKg)).toBeLessThan(1e-14);
    }
  });

  it('maintains < 1e-6 playback speed invariance on fresh colonization trajectory across chunk sizes', () => {
    const runFreshChunked = (chunkS: number) => {
      let st = createExperimentInitialState(AIR_CATHODE_MFC_PRESET, 'fresh');
      const totalS = 3 * 86400;
      let t = 0;
      while (t < totalS - 1e-9) {
        const dt = Math.min(chunkS, totalS - t);
        st = stepSimulation(st, AIR_CATHODE_MFC_PRESET, dt);
        t += dt;
      }
      return buildSnapshot(st, AIR_CATHODE_MFC_PRESET, 'experiment');
    };
    const ref = runFreshChunked(30);
    for (const chunk of [360, 4320, 86400]) {
      const snap = runFreshChunked(chunk);
      const relTh =
        Math.abs(snap.biofilmThicknessUm - ref.biofilmThicknessUm) / ref.biofilmThicknessUm;
      const relE =
        Math.abs(snap.state.cumulativeEnergyJ - ref.state.cumulativeEnergyJ) /
        ref.state.cumulativeEnergyJ;
      expect(relTh).toBeLessThan(1e-6);
      expect(relE).toBeLessThan(1e-6);
      expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-14);
    }
  });
});

describe('Issue #7 — 5. Schema 0.6.0 migration, structural diff, OCV Infinity & L0 isolation', () => {
  it('migrates legacy 0.2.0..0.5.0 manifests cleanly to 0.6.0 with microbe-inferred substrate, round-trips OCV Infinity, and rejects invalid substrateType', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe('0.7.0');
    expect(AIR_CATHODE_MFC_PRESET.schemaVersion).toBe('0.7.0');
    expect(DUAL_CHAMBER_HCELL_PRESET.schemaVersion).toBe('0.7.0');

    // Legacy 0.5.0 Geobacter manifest without substrateType -> migrates to 'acetate' (does NOT leak session 'glucose')
    const sessionWithGlucose: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      substrateType: 'glucose',
    };
    const legacy050: Record<string, unknown> = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      schemaVersion: '0.5.0',
      externalResistanceOhm: 'Infinity',
    };
    delete legacy050.substrateType;
    const imported050 = parseImportedManifestConfig(
      JSON.stringify({ schemaVersion: '0.5.0', config: legacy050 }),
      sessionWithGlucose
    );
    expect(imported050.ok).toBe(true);
    expect(imported050.config?.schemaVersion).toBe('0.7.0');
    expect(imported050.config?.substrateType).toBe('acetate');
    expect(imported050.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);

    // Round-trip v0.6.0 manifest with substrateType='lactate' & OCV Infinity
    const v06Cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      microbeId: 'shewanella_oneidensis_mr1',
      substrateType: 'lactate',
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const raw = serializeSimulationJson({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      kind: 'reference',
      config: v06Cfg,
      catalogProvenance: buildManifestCatalogProvenance(v06Cfg),
    });
    const reimp = parseImportedManifestConfig(raw, DUAL_CHAMBER_HCELL_PRESET);
    expect(reimp.ok).toBe(true);
    expect(reimp.config?.schemaVersion).toBe('0.7.0');
    expect(reimp.config?.substrateType).toBe('lactate');
    expect(reimp.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);

    // Invalid substrateType strictly rejected
    const badCheck = validateConfig({
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      substrateType: 'ethanol' as SubstrateType,
    });
    expect(badCheck.valid).toBe(false);
    expect(badCheck.errors.some((e) => e.includes('substrateType'))).toBe(true);

    // diffExperimentConfig classifies substrateType as structural (requires restart)
    const diff = diffExperimentConfig(
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), substrateType: 'lactate' },
      AIR_CATHODE_MFC_PRESET
    );
    expect(diff.hasDiff).toBe(true);
    expect(diff.severity).toBe('structural');
    expect(diff.canApplyAsIntervention).toBe(false);
    expect(diff.fields.some((f) => f.key === 'substrateType' && f.category === 'structural')).toBe(
      true
    );
  });

  it('keeps L0 analytic circuit 100% independent of substrateType and microbeId and suppresses substrate warnings', () => {
    const l0Base: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L0',
      substrateType: 'acetate',
    };
    const l0Ref = buildSnapshot(createDevelopedReferenceState(l0Base), l0Base, 'reference');
    for (const sub of SUBSTRATE_TYPES) {
      for (const microbeId of ['geobacter_sulfurreducens_pca', 'shewanella_oneidensis_mr1', 'mixed-wastewater-consortium']) {
        const cfg: SimulationConfig = { ...cloneConfig(l0Base), substrateType: sub, microbeId };
        const snap = buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
        expect(snap.outputs.voltageV).toBeCloseTo(l0Ref.outputs.voltageV, 12);
        expect(snap.outputs.currentA).toBeCloseTo(l0Ref.outputs.currentA, 12);
        expect(snap.outputs.powerW).toBeCloseTo(l0Ref.outputs.powerW, 12);
        expect(snap.codFluxElectrogenicKgPerS).toBe(0);
        expect(snap.warnings).not.toContain('substrate_microbe_incompatible');
        expect(snap.warnings).not.toContain('substrate_microbe_low_compatibility');
      }
    }
  });

  it('matches cold-start Butler-Volmer inversion to < 1e-11 across arbitrary warm-start guesses, alpha, and current densities', () => {
    const alphas = [0.2, 0.3, 0.4, 0.5, 0.6, 0.75];
    const currents = [1e-6, 1e-3, 0.1, 5, 10, 20, 200];
    const guesses = [1e-4, 0.05, 0.15, 0.25, 0.8, 1.5, 4.5];
    const T = 298.15;

    for (const alpha of alphas) {
      for (const j of currents) {
        const coldAsym = Kinetics.invertAsymmetricButlerVolmer(j, 0.025, alpha, T);
        const coldPar = Kinetics.invertParallelCathodeButlerVolmer(
          j,
          2.5e-4,
          0.44,
          0.025,
          alpha,
          1.0,
          T
        );
        for (const guess of guesses) {
          const warmAsym = Kinetics.invertAsymmetricButlerVolmer(j, 0.025, alpha, T, guess);
          const relAsym = Math.abs(warmAsym - coldAsym) / Math.max(1e-12, Math.abs(coldAsym));
          expect(relAsym).toBeLessThan(1e-11);

          const warmPar = Kinetics.invertParallelCathodeButlerVolmer(
            j,
            2.5e-4,
            0.44,
            0.025,
            alpha,
            1.0,
            T,
            guess
          );
          const relPar = Math.abs(warmPar - coldPar) / Math.max(1e-12, Math.abs(coldPar));
          expect(relPar).toBeLessThan(1e-11);
        }
      }
    }
  });

  it('#27: routes Shewanella & Desulfovibrio on lactate through 2-pool 4e⁻ incomplete lactate -> acetate oxidation with exact COD conservation, ~33% anaerobic COD plateau, L1<->L2 parity & speed invariance', () => {
    // 1. Canonical couple resolution across organisms
    for (const id of [
      'shewanella_oneidensis_mr1',
      'shewanella_putrefaciens',
      'shewanella_oneidensis_mr4',
      'desulfovibrio_vulgaris_hildenborough',
    ]) {
      const cfg: SimulationConfig = {
        ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
        microbeId: id,
        substrateType: 'lactate',
      };
      const couple = resolveAnodeElectrodeCouple(cfg);
      expect(couple.couple).toBe('lactate_to_acetate_4e');
      expect(couple.incompleteLactateToAcetate).toBe(true);
      expect(couple.donorCodPerEetCod).toBe(3);
      expect(validateConfig(cfg).warnings).toContain('incomplete_lactate_to_acetate_4e');
    }
    const mixedLactateCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'lactate',
    };
    expect(resolveAnodeElectrodeCouple(mixedLactateCfg).couple).toBe('lactate');
    expect(resolveAnodeElectrodeCouple(mixedLactateCfg).incompleteLactateToAcetate).toBe(false);
    expect(validateConfig(mixedLactateCfg).warnings).not.toContain('incomplete_lactate_to_acetate_4e');

    // 2. Anaerobic H-Cell batch comparison: strict-anaerobe incomplete oxidizer (Desulfovibrio)
    // and facultative Shewanella MR-1 accumulate ~2/3 of initial COD as acetate and plateau near ~33% COD removal,
    // whereas mixed consortium mineralizes >75% of lactate COD.
    const desulfCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      microbeId: 'desulfovibrio_vulgaris_hildenborough',
      substrateType: 'lactate',
      flowRateM3PerS: 0,
      externalResistanceOhm: 100,
    };
    const shewCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      microbeId: 'shewanella_oneidensis_mr1',
      substrateType: 'lactate',
      flowRateM3PerS: 0,
      externalResistanceOhm: 100,
    };
    const mixedBatchCfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'lactate',
      flowRateM3PerS: 0,
      externalResistanceOhm: 100,
    };

    const desulf30 = runBatch30Days(desulfCfg);
    const shew30 = runBatch30Days(shewCfg);
    const mixed30 = runBatch30Days(mixedBatchCfg);

    // Strict anaerobe Desulfovibrio: zero aerobic O2 scavenging, so acetate accumulates cleanly to ~2/3 S0
    expect(Math.abs(desulf30.massBalanceResidualKg)).toBeLessThan(1e-12);
    expect(desulf30.accumulatedAcetateCodKgPerM3).toBeGreaterThan(0.55 * desulfCfg.initialCodKgPerM3);
    expect(desulf30.accumulatedAcetateCodKgPerM3).toBeLessThanOrEqual(
      (2 / 3) * desulfCfg.initialCodKgPerM3 + 1e-6
    );
    expect(desulf30.codRemovalFraction).toBeGreaterThan(0.28);
    expect(desulf30.codRemovalFraction).toBeLessThan(0.40);
    // Remaining bioavailable lactate is depleted while soluble acetate remains
    expect(desulf30.state.codKgPerM3 - desulf30.accumulatedAcetateCodKgPerM3).toBeLessThan(0.05);

    // Shewanella MR-1 in H-Cell (minimal O2 crossover via Nafion): strong acetate accumulation & exact mass closure
    expect(Math.abs(shew30.massBalanceResidualKg)).toBeLessThan(1e-12);
    expect(shew30.accumulatedAcetateCodKgPerM3).toBeGreaterThan(0.50 * shewCfg.initialCodKgPerM3);
    expect(shew30.codRemovalFraction).toBeLessThan(mixed30.codRemovalFraction - 0.30);
    expect(mixed30.accumulatedAcetateCodKgPerM3).toBe(0);
    // At Day 30 closed-batch donor exhaustion, power/CE/voltage_ceiling/mass_conservation checks all pass
    // (voltage_balance honestly reports supply_limited once lactate donor is exhausted)
    const shew30Checks = runPhysicsSanityChecks(shew30, shewCfg);
    for (const id of ['power_identity', 'ce_bound', 'voltage_ceiling', 'mass_conservation'] as const) {
      expect(shew30Checks.find((c) => c.id === id)?.passed, `Shewanella 30d ${id}`).toBe(true);
    }

    // 3. Instantaneous flux stoichiometry & full sanity checks on developed reference state
    const shewInitSnap = buildSnapshot(createDevelopedReferenceState(shewCfg), shewCfg, 'reference');
    expect(runPhysicsSanityChecks(shewInitSnap, shewCfg).every((c) => c.passed)).toBe(true);
    expect(shewInitSnap.outputs.codFluxAcetateAccumulationKgPerS).toBeCloseTo(
      2 * shewInitSnap.outputs.codFluxElectrogenicKgPerS,
      15
    );

    // 4. L1 <-> L2 parity for 4e⁻ lactate->acetate (both fresh S_ac = 0 and mid-batch S_ac = 0.35 kg/m³)
    const l1Cfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      microbeId: 'shewanella_oneidensis_mr1',
      substrateType: 'lactate',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
    };
    const l2Cfg: SimulationConfig = { ...l1Cfg, fidelity: 'L2' };
    const midState = {
      ...createDevelopedReferenceState(l1Cfg),
      codKgPerM3: 0.85,
      accumulatedAcetateCodKgPerM3: 0.35,
    };
    const snapL1 = buildSnapshot(midState, l1Cfg, 'reference');
    const snapL2 = buildSnapshot(midState, l2Cfg, 'reference');
    expect(snapL2.anodeEquilibriumPotentialSheV).toBeCloseTo(snapL1.anodeEquilibriumPotentialSheV, 12);
    expect(snapL2.l2Profile?.converged).toBe(true);
    expect(snapL2.outputs.codFluxAcetateAccumulationKgPerS).toBeCloseTo(
      2 * snapL2.outputs.codFluxElectrogenicKgPerS,
      15
    );
    // L2 dynamic 5-day batch conservation
    let stL2 = createExperimentInitialState({ ...l2Cfg, flowRateM3PerS: 0 }, 'mature');
    for (let d = 0; d < 5; d++) {
      stL2 = stepSimulation(stL2, { ...l2Cfg, flowRateM3PerS: 0 }, 86400);
    }
    const snapL2Dyn = buildSnapshot(stL2, { ...l2Cfg, flowRateM3PerS: 0 }, 'experiment');
    expect(Math.abs(snapL2Dyn.massBalanceResidualKg)).toBeLessThan(1e-12);
    expect(snapL2Dyn.accumulatedAcetateCodKgPerM3).toBeGreaterThan(0.05);

    // 5. Playback speed invariance across 10-day batch (hourly vs daily step calls)
    let stFine = createExperimentInitialState(shewCfg, 'mature');
    let stCoarse = createExperimentInitialState(shewCfg, 'mature');
    for (let h = 0; h < 240; h++) stFine = stepSimulation(stFine, shewCfg, 3600);
    for (let d = 0; d < 10; d++) stCoarse = stepSimulation(stCoarse, shewCfg, 86400);
    expect(Math.abs(stFine.codKgPerM3 - stCoarse.codKgPerM3)).toBeLessThan(1e-5);
    expect(
      Math.abs(
        (stFine.accumulatedAcetateCodKgPerM3 ?? 0) - (stCoarse.accumulatedAcetateCodKgPerM3 ?? 0)
      )
    ).toBeLessThan(1e-5);

    // 6. Protocol manifest state validation: accepts valid accumulatedAcetateCodKgPerM3, rejects > codKgPerM3, defaults legacy missing field to 0
    const okState = validateSimulationState(stCoarse);
    expect(okState.valid).toBe(true);
    expect(okState.state?.accumulatedAcetateCodKgPerM3).toBeCloseTo(
      stCoarse.accumulatedAcetateCodKgPerM3 ?? 0,
      12
    );
    const badState = validateSimulationState({
      ...stCoarse,
      accumulatedAcetateCodKgPerM3: stCoarse.codKgPerM3 + 0.1,
    });
    expect(badState.valid).toBe(false);
    const legacyRaw = { ...stCoarse } as Record<string, unknown>;
    delete legacyRaw.accumulatedAcetateCodKgPerM3;
    const legacyState = validateSimulationState(legacyRaw);
    expect(legacyState.valid).toBe(true);
    expect(legacyState.state?.accumulatedAcetateCodKgPerM3).toBe(0);
  });
});
