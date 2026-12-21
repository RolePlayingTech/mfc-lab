import { describe, expect, it } from 'vitest';
import { getMembraneMaterial, MEMBRANE_MATERIALS } from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { getPublishedBenchmarkById } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { diffExperimentConfig } from '../../src/simulation/analytics.ts';
import {
  buildCalibrationConfigSignature,
  evaluatePublishedLiteratureBenchmark,
} from '../../src/simulation/calibration.ts';
import { parseImportedManifestConfig, serializeSimulationJson } from '../../src/simulation/serialization.ts';
import { Kinetics, PHYSICAL_CONSTANTS } from '../../src/simulation/constants.ts';
import {
  computeCathodeO2Transport,
  computeOhmicBreakdown,
  createDevelopedReferenceState,
  evaluateCircuit,
  resolveMembraneSeparator,
  validateConfig,
} from '../../src/simulation/engine.ts';
import { buildUncertaintySampleConfig } from '../../src/simulation/uncertainty.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import { separatorSchematicThickness } from '../../src/scene/separatorSchematic.ts';

const AIR: SimulationConfig = {
  ...AIR_CATHODE_MFC_PRESET,
  fidelity: 'L1',
  deriveInternalResistance: true,
  membraneMaterialId: 'nafion-117',
  membraneThicknessM: null,
};

const NAFION = getMembraneMaterial('nafion-117');
const NAFION_ASR_REF = NAFION.areaSpecificResistanceOhmM2.value!;
const NAFION_K_REF = NAFION.oxygenPermeabilityMPerS.value!;
const NAFION_L_REF = NAFION.thickness.reference.value!;
const NAFION_PHI = NAFION.thickness.scaling!.thicknessIndependentAsrFraction.value!;

describe('Issue #23 — separator catalogue thickness contract', () => {
  it('declares a reference thickness basis for every physical separator and a law only where sourced', () => {
    for (const m of MEMBRANE_MATERIALS) {
      if (m.id === 'membraneless') {
        expect(m.thickness.reference.value).toBeNull();
        expect(m.thickness.reference.status).toBe('unknown');
        expect(m.thickness.scaling).toBeNull();
        continue;
      }
      expect(m.thickness.reference.value).toBeGreaterThan(0);
      expect(m.thickness.reference.unit).toBe('m');
      expect(m.thickness.state).not.toBe('not_applicable');
      if (m.thickness.scaling) {
        const [lo, hi] = m.thickness.scaling.adjustableRangeM;
        expect(lo).toBeGreaterThan(0);
        expect(hi).toBeGreaterThan(lo);
        // Reference lies inside the adjustable domain, so null === reference is reachable.
        expect(m.thickness.reference.value!).toBeGreaterThanOrEqual(lo);
        expect(m.thickness.reference.value!).toBeLessThanOrEqual(hi);
        const phi = m.thickness.scaling.thicknessIndependentAsrFraction.value!;
        expect(phi).toBeGreaterThanOrEqual(0);
        expect(phi).toBeLessThan(1);
        expect(m.thickness.scaling.rangeBasis.length).toBeGreaterThan(20);
      }
    }
    // Single commercial thickness: displayed, never adjustable.
    expect(getMembraneMaterial('ultrex-cmi7000').thickness.scaling).toBeNull();
    expect(getMembraneMaterial('ultrex-cmi7000').thickness.reference.value).toBeCloseTo(450e-6, 12);
    expect(NAFION_L_REF).toBeCloseTo(183e-6, 12);
  });

  it('uses the published Kim et al. (2007) Nafion 117 and Ultrex CMI-7000 O2 mass-transfer coefficients', () => {
    // Nafion 117: k_O = 1.3e-4 cm/s = 1.3e-6 m/s; D_O = 2.4e-6 cm²/s over 0.019 cm gives the same k within 2 %.
    expect(NAFION_K_REF).toBeCloseTo(1.3e-6, 12);
    expect(NAFION.oxygenPermeabilityMPerS.status).toBe('measured');
    const kFromD = 2.4e-10 / 1.9e-4;
    expect(Math.abs(kFromD - NAFION_K_REF) / NAFION_K_REF).toBeLessThan(0.03);

    // Ultrex CMI-7000 (#56): Kim et al. (2007) Table 1 k_O = 0.94e-4 cm/s = 0.94e-6 m/s (D_O = 4.3e-6 cm²/s, L = 0.046 cm)
    const ultrex = getMembraneMaterial('ultrex-cmi7000');
    expect(ultrex.oxygenPermeabilityMPerS.value).toBeCloseTo(0.94e-6, 12);
    expect(ultrex.oxygenPermeabilityMPerS.status).toBe('measured');
    const kUltrexFromD = 4.3e-10 / 4.6e-4;
    expect(Math.abs(kUltrexFromD - ultrex.oxygenPermeabilityMPerS.value!) / ultrex.oxygenPermeabilityMPerS.value!).toBeLessThan(0.02);
  });
});

describe('Issue #23 — separator thickness law (independent analytic reference)', () => {
  it('reproduces catalogue values at the reference thickness and the closed-form law elsewhere', () => {
    const ref = resolveMembraneSeparator(AIR);
    expect(ref.present).toBe(true);
    expect(ref.effectiveThicknessM).toBeCloseTo(NAFION_L_REF, 15);
    expect(ref.thicknessAdjusted).toBe(false);
    expect(ref.asr25COhmM2).toBeCloseTo(NAFION_ASR_REF, 15);
    expect(ref.oxygenTransferMPerS!).toBeCloseTo(NAFION_K_REF, 18);

    for (const L of [51e-6, 89e-6, 127e-6, 183e-6]) {
      const r = resolveMembraneSeparator({ ...AIR, membraneThicknessM: L });
      const asrExpected = NAFION_ASR_REF * (NAFION_PHI + (1 - NAFION_PHI) * (L / NAFION_L_REF));
      const kExpected = (NAFION_K_REF * NAFION_L_REF) / L;
      expect(Math.abs(r.asr25COhmM2 - asrExpected) / asrExpected).toBeLessThan(1e-12);
      expect(Math.abs(r.oxygenTransferMPerS! - kExpected) / kExpected).toBeLessThan(1e-12);
      // Ionic path: Air-Cathode separator spans the cathode window (A_mem = A_c), Arrhenius(T)
      const mobility = Kinetics.arrheniusFactor(
        AIR.temperatureK,
        PHYSICAL_CONSTANTS.EA_MEMBRANE_IONIC_J_PER_MOL,
        PHYSICAL_CONSTANTS.STANDARD_TEMP_K
      );
      const rExpected = asrExpected / mobility / AIR.cathodeAreaM2;
      expect(Math.abs(r.resistanceOhm - rExpected) / rExpected).toBeLessThan(1e-12);
    }
  });

  it('keeps the thickness-independent ASR share: halving L never halves ASR when φ > 0', () => {
    const thin = resolveMembraneSeparator({ ...AIR, membraneThicknessM: 51e-6 });
    const ratio = thin.asr25COhmM2 / NAFION_ASR_REF;
    expect(ratio).toBeGreaterThan(51e-6 / NAFION_L_REF);
    expect(ratio).toBeLessThan(1);
  });

  it('normalises the Air-Cathode separator to the cathode area, independent of anode area', () => {
    const a = resolveMembraneSeparator({ ...AIR, anodeAreaM2: 0.0009, cathodeAreaM2: 0.0025 });
    const b = resolveMembraneSeparator({ ...AIR, anodeAreaM2: 0.0064, cathodeAreaM2: 0.0025 });
    expect(a.ionicAreaM2).toBeCloseTo(0.0025, 15);
    expect(a.resistanceOhm).toBeCloseTo(b.resistanceOhm, 15);
  });

  it('keeps the established H-Cell bridge-area convention unchanged', () => {
    const h = resolveMembraneSeparator({ ...DUAL_CHAMBER_HCELL_PRESET, membraneMaterialId: 'nafion-117' });
    expect(h.ionicAreaM2).toBeCloseTo(
      0.65 * Math.min(DUAL_CHAMBER_HCELL_PRESET.anodeAreaM2, DUAL_CHAMBER_HCELL_PRESET.cathodeAreaM2),
      15
    );
  });

  it('reports zero resistance and no O2 term for membraneless cells, ignoring any thickness value', () => {
    const open = resolveMembraneSeparator({ ...AIR, membraneMaterialId: 'membraneless', membraneThicknessM: 1e-4 });
    expect(open.present).toBe(false);
    expect(open.resistanceOhm).toBe(0);
    expect(open.oxygenTransferMPerS).toBeNull();
    expect(open.effectiveThicknessM).toBeNull();
  });

  it('never extrapolates: an out-of-domain request falls back to the reference and is reported', () => {
    const r = resolveMembraneSeparator({ ...AIR, membraneThicknessM: 25e-6 });
    expect(r.requestedThicknessIgnored).toBe(true);
    expect(r.effectiveThicknessM).toBeCloseTo(NAFION_L_REF, 15);
    const fixed = resolveMembraneSeparator({ ...AIR, membraneMaterialId: 'ultrex-cmi7000', membraneThicknessM: 3e-4 });
    expect(fixed.requestedThicknessIgnored).toBe(true);
    expect(fixed.effectiveThicknessM).toBeCloseTo(450e-6, 15);
  });
});

describe('Issue #23 — validation and solver coupling', () => {
  it('validates thickness only inside the documented domain of an adjustable separator', () => {
    expect(validateConfig({ ...AIR, membraneThicknessM: null }).valid).toBe(true);
    expect(validateConfig({ ...AIR, membraneThicknessM: 100e-6 }).valid).toBe(true);
    expect(validateConfig({ ...AIR, membraneThicknessM: 40e-6 }).valid).toBe(false);
    expect(validateConfig({ ...AIR, membraneThicknessM: 300e-6 }).valid).toBe(false);
    expect(validateConfig({ ...AIR, membraneThicknessM: Number.NaN }).valid).toBe(false);
    expect(validateConfig({ ...AIR, membraneMaterialId: 'ultrex-cmi7000', membraneThicknessM: 450e-6 }).valid).toBe(false);
    expect(validateConfig({ ...AIR, membraneMaterialId: 'membraneless', membraneThicknessM: 1e-4 }).valid).toBe(false);
    expect(validateConfig({ ...AIR, membraneMaterialId: 'ceramic-terracotta', membraneThicknessM: 7e-3 }).valid).toBe(true);
    // Legacy configs without the field stay valid.
    const legacy: SimulationConfig = { ...AIR };
    delete legacy.membraneThicknessM;
    expect(validateConfig(legacy).valid).toBe(true);
  });

  it('feeds the separator resistance into the ohmic breakdown without double counting', () => {
    const open = computeOhmicBreakdown({ ...AIR, membraneMaterialId: 'membraneless' });
    for (const L of [51e-6, 183e-6]) {
      const cfg = { ...AIR, membraneThicknessM: L };
      const withSep = computeOhmicBreakdown(cfg);
      expect(withSep.membraneOhm).toBeCloseTo(resolveMembraneSeparator(cfg).resistanceOhm, 15);
      // Only the separator term changes: electrolyte, electrodes and contacts are identical.
      expect(withSep.electrolyteOhm).toBeCloseTo(open.electrolyteOhm, 15);
      expect(withSep.electrodesOhm).toBeCloseTo(open.electrodesOhm, 15);
      expect(withSep.contactsOhm).toBeCloseTo(open.contactsOhm, 15);
      expect(withSep.totalOhmicOhm - open.totalOhmicOhm).toBeCloseTo(withSep.membraneOhm, 12);
    }
  });

  it('adds a series O2 resistance that shrinks as the separator gets thinner (bounded by open cell)', () => {
    const open = computeCathodeO2Transport({ ...AIR, membraneMaterialId: 'membraneless' });
    const k = [51e-6, 100e-6, 183e-6].map(
      (L) => computeCathodeO2Transport({ ...AIR, membraneThicknessM: L }).kCrossoverMPerS
    );
    expect(k[0]).toBeGreaterThan(k[1]);
    expect(k[1]).toBeGreaterThan(k[2]);
    for (const v of k) expect(v).toBeLessThan(open.kCrossoverMPerS);
    // Cathode ORR supply (GDL side) is unaffected by an electrolyte-side separator.
    const kOrr = computeCathodeO2Transport({ ...AIR, membraneThicknessM: 51e-6 }).kOrrMPerS;
    expect(kOrr).toBeCloseTo(open.kOrrMPerS, 15);
  });

  it('solves coupled operating points with closed voltage balance in both topologies, without forcing a ranking', () => {
    const cases: SimulationConfig[] = [
      { ...AIR, membraneMaterialId: 'membraneless' },
      { ...AIR, membraneThicknessM: 51e-6 },
      { ...AIR, membraneThicknessM: 183e-6 },
      { ...AIR, membraneMaterialId: 'ceramic-terracotta', membraneThicknessM: 3e-3 },
      { ...AIR, membraneMaterialId: 'ceramic-terracotta', membraneThicknessM: 8.5e-3 },
      { ...DUAL_CHAMBER_HCELL_PRESET, fidelity: 'L1', membraneMaterialId: 'nafion-117', membraneThicknessM: 51e-6 },
      { ...DUAL_CHAMBER_HCELL_PRESET, fidelity: 'L1', membraneMaterialId: 'nafion-117', membraneThicknessM: 183e-6 },
    ];
    for (const cfg of cases) {
      const out = evaluateCircuit(createDevelopedReferenceState(cfg), cfg);
      expect(Number.isFinite(out.powerDensityWpm2)).toBe(true);
      expect(out.powerDensityWpm2).toBeGreaterThanOrEqual(0);
      expect(out.oxygenCrossoverFluxMolPerS).toBeGreaterThanOrEqual(0);
      // All cases are regular loaded operating points; a solver failure must fail the test.
      expect(out.solverStatus).toBe('ok');
      expect(Math.abs(out.lossBreakdown.voltageBalanceResidualV)).toBeLessThan(1e-6);
    }
    // Mechanism directions (not a power ranking): thinner Nafion → lower ohmic share, more O2 crossover.
    const thin = evaluateCircuit(createDevelopedReferenceState(cases[1]), cases[1]);
    const thick = evaluateCircuit(createDevelopedReferenceState(cases[2]), cases[2]);
    expect(thin.ohmicBreakdown.membraneOhm).toBeLessThan(thick.ohmicBreakdown.membraneOhm);
    expect(thin.oxygenCrossoverFluxMolPerS).toBeGreaterThan(thick.oxygenCrossoverFluxMolPerS);
  });

  it('samples membrane ASR uncertainty through the same separator law as the solver', () => {
    const cfg = { ...AIR, membraneThicknessM: 100e-6 };
    const sampledAsr = NAFION_ASR_REF * 1.4;
    const sampleCfg = buildUncertaintySampleConfig(
      cfg,
      [
        {
          id: 'membrane.areaSpecificResistanceOhmM2',
          label: 'Membrane ASR',
          unit: 'Ω·m²',
          nominal: NAFION_ASR_REF,
          range: [NAFION_ASR_REF * 0.5, NAFION_ASR_REF * 1.5],
          status: 'illustrative',
          source: 'test',
          basis: 'membrane_ionic',
        },
      ],
      [sampledAsr]
    );
    const expectedDelta =
      resolveMembraneSeparator(cfg, { asrReferenceOverrideOhmM2: sampledAsr }).resistanceOhm -
      resolveMembraneSeparator(cfg).resistanceOhm;
    const delta = computeOhmicBreakdown(sampleCfg).totalOhmicOhm - computeOhmicBreakdown(cfg).totalOhmicOhm;
    expect(Math.abs(delta - expectedDelta)).toBeLessThan(1e-9);
  });

  it('classifies a separator thickness change as structural and treats null/absent as identical', () => {
    const legacy: SimulationConfig = { ...AIR };
    delete legacy.membraneThicknessM;
    expect(diffExperimentConfig({ ...AIR, membraneThicknessM: null }, legacy).fields.some((f) => f.key === 'membraneThicknessM')).toBe(false);
    const diff = diffExperimentConfig({ ...AIR, membraneThicknessM: 100e-6 }, AIR);
    const field = diff.fields.find((f) => f.key === 'membraneThicknessM');
    expect(field?.category).toBe('structural');
    expect(field?.previousValue).toBe('reference');
  });

  it('draws a monotonic, clearly schematic separator slab', () => {
    expect(separatorSchematicThickness(null)).toBe(0);
    const ts = [51e-6, 183e-6, 450e-6, 3e-3, 8.5e-3].map(separatorSchematicThickness);
    for (let i = 1; i < ts.length; i++) expect(ts[i]).toBeGreaterThan(ts[i - 1]);
    expect(separatorSchematicThickness(183e-6)).toBeCloseTo(0.0212, 3);
  });
  it('keeps published benchmarks independent of the session separator thickness', () => {
    const liu = getPublishedBenchmarkById('liu2004_pem_vs_membraneless');
    expect(liu).toBeDefined();
    const ref = evaluatePublishedLiteratureBenchmark(liu!, AIR);
    const thin = evaluatePublishedLiteratureBenchmark(liu!, { ...AIR, membraneThicknessM: 51e-6 });
    expect(thin.rows.map((r) => r.predictedMaxPowerMWPerM2)).toEqual(ref.rows.map((r) => r.predictedMaxPowerMWPerM2));
  });
  it('never inherits the live session thickness on import (legacy or untouched exports)', () => {
    const live: SimulationConfig = { ...AIR, membraneThicknessM: 51e-6 };
    const exported: SimulationConfig = { ...AIR };
    delete exported.membraneThicknessM;
    const nafion = parseImportedManifestConfig(serializeSimulationJson({ schemaVersion: '0.7.0', config: exported }), live);
    expect(nafion.ok).toBe(true);
    expect(nafion.config?.membraneThicknessM ?? null).toBeNull();
    const ceramic = parseImportedManifestConfig(
      serializeSimulationJson({ schemaVersion: '0.7.0', config: { ...exported, membraneMaterialId: 'ceramic-terracotta' } }),
      live
    );
    expect(ceramic.ok).toBe(true);
    const kept = parseImportedManifestConfig(
      serializeSimulationJson({ schemaVersion: '0.7.0', config: { ...AIR, membraneThicknessM: 120e-6 } }),
      AIR
    );
    expect(kept.config?.membraneThicknessM).toBeCloseTo(120e-6, 15);
  });

  it('marks calibration reports stale when only the separator thickness changes', () => {
    expect(buildCalibrationConfigSignature({ ...AIR, membraneThicknessM: 100e-6 })).not.toBe(
      buildCalibrationConfigSignature(AIR)
    );
  });

  it('applies the H-Cell separator area to O2 permeation as well as to ionic resistance', () => {
    const h: SimulationConfig = { ...DUAL_CHAMBER_HCELL_PRESET, fidelity: 'L1', membraneMaterialId: 'nafion-117' };
    const sep = resolveMembraneSeparator(h);
    const k = computeCathodeO2Transport(h).kCrossoverMPerS;
    // flux = k_cross · C · A_c downstream, so k_cross·A_c must equal k_mem·A_mem.
    expect(k * h.cathodeAreaM2).toBeCloseTo(sep.oxygenTransferMPerS! * sep.ionicAreaM2, 18);
  });
});
