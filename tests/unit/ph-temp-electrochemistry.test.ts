import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
} from '../../src/data/presets.ts';
import {
  diffExperimentConfig,
  extractOperatingPatch,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  agAgClPotentialVsSheV,
  anodeEquilibriumPotentialSheV,
  carbonatePka1,
  carbonatePka2,
  carbonateSpeciationFractions,
  effectiveAnodeProtonsPerElectron,
  ELECTROCHEMISTRY_PROVENANCE,
  INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS,
  PHYSICAL_CONSTANTS,
  sheToAgAgClV,
  SUBSTRATE_THERMODYNAMICS,
  substrateConjugateBaseFraction,
} from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeEffectiveElectrolyteConductivitySPerM,
  computeHalfCellThermodynamics,
  computeOhmicBreakdown,
  createDevelopedReferenceState,
  createInitialState,
  evaluateCircuit,
  stepSimulation,
  validateConfig,
} from '../../src/simulation/engine.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import {
  CURRENT_SCHEMA_VERSION,
  type ExperimentManifest,
  type SimulationConfig,
} from '../../src/simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';

describe('Issue #6 — Half-Cell Nernst Thermodynamics vs SHE & Ag/AgCl (Logan et al. 2006)', () => {
  it('reproduces Logan et al. (2006) benchmark at 25 °C, pH 7.0, 1 g/L, air within < 1 mV and converts accurately to Ag/AgCl(T)', () => {
    const dryAirPO2Pa =
      PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION * PHYSICAL_CONSTANTS.STANDARD_ATM_PA;
    const thermo = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 7.0,
      catholytePh: 7.0,
      codKgPerM3: 1.0,
      pO2Pa: dryAirPO2Pa,
    });

    // Anode: -0.296 V vs SHE (-0.493 V vs Ag/AgCl) within < 1 mV
    expect(Math.abs(thermo.anodeEquilibriumPotentialSheV - -0.296)).toBeLessThan(1e-3);
    expect(Math.abs(thermo.anodeEquilibriumPotentialAgAgClV - -0.493)).toBeLessThan(1e-3);

    // Cathode: +0.805 V vs SHE (+0.608 V vs Ag/AgCl) within < 1 mV
    expect(Math.abs(thermo.cathodeEquilibriumPotentialSheV - 0.805)).toBeLessThan(1e-3);
    expect(Math.abs(thermo.cathodeEquilibriumPotentialAgAgClV - 0.608)).toBeLessThan(1e-3);

    // Whole-cell thermodynamic EMF: 1.101 V within < 1 mV
    expect(Math.abs(thermo.thermodynamicEmfV - 1.101)).toBeLessThan(1e-3);

    // Reference electrode offset E_Ag/AgCl(T) = 0.197 - 6.6e-4 * (T - 298.15)
    expect(agAgClPotentialVsSheV(298.15)).toBeCloseTo(0.197, 10);
    expect(agAgClPotentialVsSheV(308.15)).toBeCloseTo(0.197 - 6.6e-3, 10);
    expect(sheToAgAgClV(-0.296, 298.15)).toBeCloseTo(-0.493, 10);
    expect(sheToAgAgClV(0.805, 298.15)).toBeCloseTo(0.608, 10);
    expect(sheToAgAgClV(0.805, 308.15)).toBeCloseTo(0.805 - (0.197 - 6.6e-3), 10);
  });

  it('closes exact half-cell-to-whole-cell voltage identity < 1e-9 V across both reactors and all solver regimes', () => {
    const cases: SimulationConfig[] = [
      // Converged ok Air-Cathode
      cloneConfig(AIR_CATHODE_MFC_PRESET),
      // Converged ok H-Cell (equal pH)
      cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      // Converged ok H-Cell (acidic catholyte gradient)
      { ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET), catholytePh: 5.5 },
      // Converged ok H-Cell (alkaline catholyte gradient)
      { ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET), catholytePh: 8.5 },
      // Open circuit (I = 0)
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), externalResistanceOhm: Number.POSITIVE_INFINITY },
      // Supply-limited regime
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        initialCodKgPerM3: 0.08,
        influentCodKgPerM3: 0.08,
        initialBiomassKgPerM3: 0.04,
        externalResistanceOhm: 40,
      },
      // Transport-limited (flooded GDL) regime
      {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        researchOverrides: [
          {
            parameterPath: 'gdl.waterSaturation',
            overrideValue: 0.85,
            unit: '1',
            validRange: [0, 0.95],
            status: 'illustrative',
            source: 'Issue #6 half-cell closure test',
          },
        ],
      },
    ];

    for (const cfg of cases) {
      const state =
        cfg.initialBiomassKgPerM3 < 0.1
          ? createInitialState(cfg)
          : createDevelopedReferenceState(cfg);
      const snap = buildSnapshot(state, cfg, 'reference');
      const { outputs } = snap;

      // Exact half-cell-to-whole-cell identity:
      // (E_cat,op - E_an,op - I*R_ohmic - voltageBalanceResidualV) === cellVoltageV
      const reconstructedCellV =
        snap.cathodeOperatingPotentialSheV -
        snap.anodeOperatingPotentialSheV -
        outputs.currentA * outputs.effectiveInternalResistanceOhm -
        snap.voltageBalanceResidualV;
      expect(Math.abs(reconstructedCellV - outputs.voltageV)).toBeLessThan(1e-9);

      // Operating potentials move strictly in physical polarization directions under load
      expect(snap.anodeOperatingPotentialSheV).toBeCloseTo(
        snap.anodeEquilibriumPotentialSheV + outputs.anodeActivationLossV,
        12
      );
      expect(snap.cathodeOperatingPotentialSheV).toBeCloseTo(
        snap.cathodeEquilibriumPotentialSheV -
          outputs.cathodeActivationLossV -
          outputs.concentrationLossV,
        12
      );
      expect(snap.referenceElectrodeAgAgClSheV).toBeCloseTo(
        agAgClPotentialVsSheV(cfg.temperatureK),
        12
      );
    }
  });
});

describe('Issue #6 — Arrhenius Conductivity σ(T), Kinetics i0(T) & Elimination of Inverted dP/dT < 0', () => {
  it('scales σ(T) by +2.03%/K at 25 °C under reference_25C and applies exact 0% scaling under measured_at_operating_T', () => {
    expect(ELECTROCHEMISTRY_PROVENANCE.conductivityEa.status).toBe('literature_range');
    expect(ELECTROCHEMISTRY_PROVENANCE.conductivityEa.slopeAt25CPctPerK).toBeCloseTo(2.03, 1);

    const cfg25: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 298.15,
      electrolyteConductivitySPerM: 0.8,
      conductivityBasis: 'reference_25C',
    };
    const cfg26: SimulationConfig = { ...cfg25, temperatureK: 299.15 };
    const cfg15: SimulationConfig = { ...cfg25, temperatureK: 288.15 };
    const cfg35: SimulationConfig = { ...cfg25, temperatureK: 308.15 };

    const s25 = computeEffectiveElectrolyteConductivitySPerM(cfg25);
    const s26 = computeEffectiveElectrolyteConductivitySPerM(cfg26);
    const s15 = computeEffectiveElectrolyteConductivitySPerM(cfg15);
    const s35 = computeEffectiveElectrolyteConductivitySPerM(cfg35);

    expect(s25).toBeCloseTo(0.8, 12);
    // Relative slope near 25 °C ≈ +2.03%/K
    const pctPerK = ((s26 - s25) / s25) * 100;
    expect(pctPerK).toBeGreaterThan(2.0);
    expect(pctPerK).toBeLessThan(2.08);
    expect(s15).toBeLessThan(s25);
    expect(s35).toBeGreaterThan(s25);

    // Zero double-scaling under measured_at_operating_T across [10 °C .. 45 °C]
    for (const tC of [10, 15, 25, 35, 45]) {
      const directCfg: SimulationConfig = {
        ...cfg25,
        temperatureK: tC + 273.15,
        conductivityBasis: 'measured_at_operating_T',
      };
      const snap = buildSnapshot(createDevelopedReferenceState(directCfg), directCfg, 'reference');
      expect(snap.effectiveElectrolyteConductivitySPerM).toBeCloseTo(0.8, 12);
      const rDirect = computeOhmicBreakdown(directCfg);
      const rRef25 = computeOhmicBreakdown(cfg25);
      // Air-Cathode has zero membrane resistance, so electrolyteOhm is strictly T-invariant under measured_at_operating_T!
      expect(rDirect.electrolyteOhm).toBeCloseTo(rRef25.electrolyteOhm, 12);
    }
  });

  it('eliminates inverted dP/dT < 0: Air-Cathode power rises monotonically 15→30 °C in ok regime and rolls over physically above T_opt', () => {
    const evalAtTemp = (tC: number, basis: SimulationConfig['conductivityBasis'] = 'reference_25C') => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        temperatureK: tC + 273.15,
        conductivityBasis: basis,
      };
      return buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
    };

    // Monotonic positive dP/dT across 15 -> 20 -> 25 -> 28 -> 30 °C (all in ok regime!)
    const risingTemps = [15, 20, 25, 28, 30];
    const risingSnaps = risingTemps.map((tC) => evalAtTemp(tC, 'reference_25C'));
    for (let i = 0; i < risingSnaps.length; i++) {
      expect(risingSnaps[i].outputs.solverStatus).toBe('ok');
      if (i > 0) {
        expect(risingSnaps[i].powerDensityMWPerM2).toBeGreaterThan(
          risingSnaps[i - 1].powerDensityMWPerM2
        );
        expect(risingSnaps[i].effectiveElectrolyteConductivitySPerM).toBeGreaterThan(
          risingSnaps[i - 1].effectiveElectrolyteConductivitySPerM
        );
        expect(risingSnaps[i].outputs.effectiveInternalResistanceOhm).toBeLessThan(
          risingSnaps[i - 1].outputs.effectiveInternalResistanceOhm
        );
      }
    }

    // Physical thermal rollover above Geobacter T_opt (30 °C): 33 °C < 30 °C and 42 °C collapses!
    const snap30 = risingSnaps[risingSnaps.length - 1];
    const snap33 = evalAtTemp(33);
    const snap35 = evalAtTemp(35);
    const snap42 = evalAtTemp(42);
    expect(snap33.powerDensityMWPerM2).toBeLessThan(snap30.powerDensityMWPerM2);
    expect(snap35.powerDensityMWPerM2).toBeLessThan(snap33.powerDensityMWPerM2);
    expect(snap42.powerDensityMWPerM2).toBeLessThan(snap35.powerDensityMWPerM2);
    expect(snap42.outputs.solverStatus).toBe('supply_limited');
    expect(snap42.biologicalTempActivityFactor).toBeLessThan(0.05);

    // At 25 °C, reference_25C and measured_at_operating_T agree identically; above 25 °C ref_25C gives higher σ(T) and power
    const s25Ref = evalAtTemp(25, 'reference_25C');
    const s25Meas = evalAtTemp(25, 'measured_at_operating_T');
    expect(s25Ref.powerDensityMWPerM2).toBeCloseTo(s25Meas.powerDensityMWPerM2, 10);

    const s30Meas = evalAtTemp(30, 'measured_at_operating_T');
    expect(snap30.powerDensityMWPerM2).toBeGreaterThan(s30Meas.powerDensityMWPerM2);

    // Dual-Chamber H-Cell also exhibits positive dP/dT from 15 -> 30 °C in ok regime
    const h15 = buildSnapshot(
      createDevelopedReferenceState({ ...DUAL_CHAMBER_HCELL_PRESET, temperatureK: 288.15 }),
      { ...DUAL_CHAMBER_HCELL_PRESET, temperatureK: 288.15 },
      'reference'
    );
    const h30 = buildSnapshot(
      createDevelopedReferenceState({ ...DUAL_CHAMBER_HCELL_PRESET, temperatureK: 303.15 }),
      { ...DUAL_CHAMBER_HCELL_PRESET, temperatureK: 303.15 },
      'reference'
    );
    expect(h15.outputs.solverStatus).toBe('ok');
    expect(h30.outputs.solverStatus).toBe('ok');
    expect(h30.powerDensityMWPerM2).toBeGreaterThan(h15.powerDensityMWPerM2);
    expect(h30.outputs.ohmicBreakdown.membraneOhm).toBeLessThan(h15.outputs.ohmicBreakdown.membraneOhm);
  });
});

describe('Issue #6 — Imposed pH Separation (Single-Chamber Air-Cathode vs Dual-Chamber H-Cell)', () => {
  it('shifts both half-cells together in Air-Cathode without a fake bulk pH voltage penalty and ignores stray catholytePh', () => {
    const base25: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 298.15,
    };
    const pH6 = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 6.0, catholytePh: 6.0 }),
      { ...base25, ph: 6.0, catholytePh: 6.0 },
      'reference'
    );
    const pH7 = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 7.0, catholytePh: 7.0 }),
      { ...base25, ph: 7.0, catholytePh: 7.0 },
      'reference'
    );
    const pH8 = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 8.0, catholytePh: 8.0 }),
      { ...base25, ph: 8.0, catholytePh: 8.0 },
      'reference'
    );

    const nernst25 =
      (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15) / PHYSICAL_CONSTANTS.FARADAY;
    // Cathode shifts exact -59.16 mV/pH across all pH
    expect(pH7.cathodeEquilibriumPotentialSheV - pH6.cathodeEquilibriumPotentialSheV).toBeCloseTo(
      -nernst25,
      6
    );
    expect(pH8.cathodeEquilibriumPotentialSheV - pH7.cathodeEquilibriumPotentialSheV).toBeCloseTo(
      -nernst25,
      6
    );
    // Anode matches single canonical resolver (with CO2(aq)/HCO3- speciation across pKa1 = 6.351)
    expect(pH6.anodeEquilibriumPotentialSheV).toBeCloseTo(
      anodeEquilibriumPotentialSheV('acetate', 298.15, 6.0, base25.initialCodKgPerM3),
      12
    );
    expect(pH8.anodeEquilibriumPotentialSheV).toBeCloseTo(
      anodeEquilibriumPotentialSheV('acetate', 298.15, 8.0, base25.initialCodKgPerM3),
      12
    );
    // Inside bicarbonate-dominated pH 7.5 -> 8.5, whole-cell EMF shifts mildly ~+7.1 mV/pH (NO fake -59 mV/pH penalty!)
    const pH75 = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 7.5, catholytePh: 7.5 }),
      { ...base25, ph: 7.5, catholytePh: 7.5 },
      'reference'
    );
    const pH85 = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 8.5, catholytePh: 8.5 }),
      { ...base25, ph: 8.5, catholytePh: 8.5 },
      'reference'
    );
    const bicarbDeltaEmf = pH85.outputs.reversibleVoltageV - pH75.outputs.reversibleVoltageV;
    expect(bicarbDeltaEmf).toBeGreaterThan(0.006);
    expect(bicarbDeltaEmf).toBeLessThan(0.008);
    // Below pK_a1 = 6.351 (pH 6.0), CO2(aq) speciation lowers E_an relative to naive bicarbonate extrapolation
    const naiveBicarbEanPh6 = pH7.anodeEquilibriumPotentialSheV + 1.125 * nernst25;
    expect(pH6.anodeEquilibriumPotentialSheV).toBeLessThan(naiveBicarbEanPh6 - 0.005);

    // Even if catholytePh differs on a single-chamber Air-Cathode config, physics enforces shared bulk pH
    const strayCatholyte = buildSnapshot(
      createDevelopedReferenceState({ ...base25, ph: 7.0, catholytePh: 4.0 }),
      { ...base25, ph: 7.0, catholytePh: 4.0 },
      'reference'
    );
    expect(strayCatholyte.cathodeEquilibriumPotentialSheV).toBeCloseTo(
      pH7.cathodeEquilibriumPotentialSheV,
      12
    );
    expect(strayCatholyte.outputs.voltageV).toBeCloseTo(pH7.outputs.voltageV, 12);
  });

  it('Issue #27 — models Harned & Davis (1943) / Harned & Scholes (1941) carbonate & weak-acid speciation identically in L1 and L2', () => {
    // 1. Primary JACS pK_a1(T) & pK_a2(T) benchmarks
    expect(carbonatePka1(298.15)).toBeCloseTo(6.3511, 3);
    expect(carbonatePka1(293.15)).toBeCloseTo(6.3819, 3);
    expect(carbonatePka1(308.15)).toBeCloseTo(6.3084, 3);
    expect(carbonatePka2(298.15)).toBeCloseTo(10.3296, 3);

    // 2. Ionization fractions conserve unity (α₀ + α₁ + α₂ === 1) across extreme pH
    for (const ph of [2.0, 4.756, 6.351, 7.0, 8.5, 10.33, 12.0]) {
      const f = carbonateSpeciationFractions(ph, 298.15);
      expect(f.alpha0Co2Aq + f.alpha1Hco3 + f.alpha2Co3).toBeCloseTo(1.0, 14);
    }
    expect(substrateConjugateBaseFraction(4.756, 4.756)).toBeCloseTo(0.5, 10);
    expect(substrateConjugateBaseFraction(3.0, null)).toBe(1);

    // 3. Exact reference anchor preservation at pH 7.0, 25 °C, 1 g COD/L (zero regression!)
    expect(anodeEquilibriumPotentialSheV('acetate', 298.15, 7.0, 1.0)).toBeCloseTo(-0.296, 12);
    expect(anodeEquilibriumPotentialSheV('lactate', 298.15, 7.0, 1.0)).toBeCloseTo(-0.335, 12);
    expect(anodeEquilibriumPotentialSheV('glucose', 298.15, 7.0, 1.0)).toBeCloseTo(-0.428, 12);

    // 4. Exact analytical derivative dE_an/dpH = -(m/n)_eff * s_N across ALL 4 substrates & regimes
    const nernst25 =
      (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15) / PHYSICAL_CONSTANTS.FARADAY;
    const eps = 1e-4;
    for (const sub of ['acetate', 'lactate', 'glucose', 'wastewater'] as const) {
      for (const ph of [3.0, 5.5, 6.351, 7.0, 8.5, 11.5]) {
        const dEdpHNum =
          (anodeEquilibriumPotentialSheV(sub, 298.15, ph + eps, 1.0) -
            anodeEquilibriumPotentialSheV(sub, 298.15, ph - eps, 1.0)) /
          (2 * eps);
        const analyticalSlope = -effectiveAnodeProtonsPerElectron(sub, ph, 298.15) * nernst25;
        expect(dEdpHNum).toBeCloseTo(analyticalSlope, 6);
      }
    }

    // 5. Physical limiting H+/e- regimes for acetate (8/8 -> 7/8 -> 9/8 -> 11/8) and direct glucose (24/24 -> 30/24 -> 36/24)
    expect(effectiveAnodeProtonsPerElectron('acetate', 2.0, 298.15)).toBeCloseTo(1.0, 2); // CH3COOH -> 2 CO2(aq) + 8 H+ + 8 e-
    expect(effectiveAnodeProtonsPerElectron('acetate', 8.3, 298.15)).toBeCloseTo(9 / 8, 2); // CH3COO- -> 2 HCO3- + 9 H+ + 8 e-
    expect(effectiveAnodeProtonsPerElectron('acetate', 12.5, 298.15)).toBeCloseTo(11 / 8, 2); // CH3COO- -> 2 CO3^2- + 11 H+ + 8 e-
    expect(effectiveAnodeProtonsPerElectron('glucose', 3.5, 298.15)).toBeCloseTo(1.0, 2); // C6H12O6 -> 6 CO2(aq) + 24 H+ + 24 e-
    expect(effectiveAnodeProtonsPerElectron('glucose', 8.3, 298.15)).toBeCloseTo(30 / 24, 2);

    // 6. Strict L1 <-> L2 single-resolver parity at acidic pH 5.5 (where speciation shift is ~12 mV)
    const cfgAcidL1: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      fidelity: 'L1',
      temperatureK: 298.15,
      ph: 5.5,
      catholytePh: 5.5,
      externalResistanceOhm: 2000,
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
    };
    const cfgAcidL2: SimulationConfig = { ...cfgAcidL1, fidelity: 'L2' };
    const snapL1 = buildSnapshot(createDevelopedReferenceState(cfgAcidL1), cfgAcidL1, 'reference');
    const snapL2 = buildSnapshot(createDevelopedReferenceState(cfgAcidL2), cfgAcidL2, 'reference');
    const expectedEan = anodeEquilibriumPotentialSheV(
      'acetate',
      298.15,
      5.5,
      cfgAcidL1.initialCodKgPerM3
    );
    expect(snapL1.anodeEquilibriumPotentialSheV).toBeCloseTo(expectedEan, 12);
    expect(snapL2.anodeEquilibriumPotentialSheV).toBeCloseTo(expectedEan, 12);
    expect(snapL2.l2Profile?.converged).toBe(true);
    // Exact half-cell Kirchhoff closure holds in both L1 and L2 (even under low-pH stress)
    const kL1 =
      snapL1.cathodeOperatingPotentialSheV -
      snapL1.anodeOperatingPotentialSheV -
      snapL1.outputs.currentA * snapL1.outputs.effectiveInternalResistanceOhm -
      snapL1.voltageBalanceResidualV;
    const kL2 =
      snapL2.cathodeOperatingPotentialSheV -
      snapL2.anodeOperatingPotentialSheV -
      snapL2.outputs.currentA * snapL2.outputs.effectiveInternalResistanceOhm -
      snapL2.voltageBalanceResidualV;
    expect(Math.abs(kL1 - snapL1.outputs.voltageV)).toBeLessThan(1e-9);
    expect(Math.abs(kL2 - snapL2.outputs.voltageV)).toBeLessThan(1e-9);
    expect(Math.abs(snapL1.voltageBalanceResidualV)).toBeLessThan(1e-6);
    expect(Math.abs(snapL2.voltageBalanceResidualV)).toBeLessThan(1e-6);
  });

  it('#27: incomplete 4e⁻ lactate -> acetate thermodynamics satisfies Hess law, exact finite-difference pH derivative across pH 2–11.5, and monotonic [Ac]/[Lac] quotient', () => {
    const th4 = INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS;
    const th8 = SUBSTRATE_THERMODYNAMICS.acetate;
    const th12 = SUBSTRATE_THERMODYNAMICS.lactate;

    // Exact Hess's-law closure for dE°/dT: 4*(dE°/dT)_4e + 8*(dE°/dT)_8e = 12*(dE°/dT)_12e
    expect(4 * th4.dE0DtVPerK + 8 * th8.dE0DtVPerK).toBeCloseTo(12 * th12.dE0DtVPerK, 12);
    // Standard potential Hess's-law consistency across Thauer 1977 & Logan 2006 (< 1 mV/e-)
    const hessWeightedE0 = (4 * th4.e0She25CV + 8 * th8.e0She25CV) / 12;
    expect(Math.abs(hessWeightedE0 - th12.e0She25CV)).toBeLessThan(0.002);

    // Reference anchor at 25 °C, pH 7.0, 5 mM HCO3-, equimolar [Ac]=[Lac] (S_ac = 2/3 * S_lac)
    expect(anodeEquilibriumPotentialSheV('lactate_to_acetate_4e', 298.15, 7.0, 1.0, 2 / 3)).toBeCloseTo(
      th4.eRefPh7She25CV,
      10
    );

    // Exact central finite-difference verification of -(1/s_N) * dE/dpH across all 4 acid-base regimes
    const T = 298.15;
    const sN = (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * T) / PHYSICAL_CONSTANTS.FARADAY;
    const eps = 1e-4;
    for (const ph of [2.0, 3.86, 4.2, 4.756, 5.5, 6.35, 7.0, 8.5, 10.33, 11.5]) {
      const ePlus = anodeEquilibriumPotentialSheV('lactate_to_acetate_4e', T, ph + eps, 0.6, 0.25);
      const eMinus = anodeEquilibriumPotentialSheV('lactate_to_acetate_4e', T, ph - eps, 0.6, 0.25);
      const fdStoich = -((ePlus - eMinus) / (2 * eps)) / sN;
      const analyticStoich = effectiveAnodeProtonsPerElectron('lactate_to_acetate_4e', ph, T);
      expect(fdStoich).toBeCloseTo(analyticStoich, 6);
    }

    // Physical proton-to-electron asymptotes:
    // pH 8.5 (HCO3-, Ac-, Lac-): ~5/4 = 1.25
    expect(effectiveAnodeProtonsPerElectron('lactate_to_acetate_4e', 8.5, T)).toBeCloseTo(1.25, 2);
    // pH 5.5 (CO2(aq), Ac-, Lac-): ~4/4 = 1.00
    expect(Math.abs(effectiveAnodeProtonsPerElectron('lactate_to_acetate_4e', 5.5, T) - 1.0)).toBeLessThan(0.08);
    // pH 4.2 (CO2(aq), HAc dominant, Lac- dominant): dips below 1.0 toward 3/4 = 0.75
    expect(effectiveAnodeProtonsPerElectron('lactate_to_acetate_4e', 4.2, T)).toBeLessThan(0.92);
    // pH 2.0 (CO2(aq), HAc, HLac): returns to 4/4 = 1.00
    expect(effectiveAnodeProtonsPerElectron('lactate_to_acetate_4e', 2.0, T)).toBeCloseTo(1.0, 2);

    // Strictly monotonic rise in E_an,eq as lactate converts stoichiometrically to acetate (ξ ∈ [0, 0.99])
    let prevE = -Infinity;
    for (const xi of [0, 0.1, 0.3, 0.5, 0.8, 0.99]) {
      const sLac = (1 - xi) * 1.0;
      const sAc = (2 / 3) * xi * 1.0;
      const e = anodeEquilibriumPotentialSheV('lactate_to_acetate_4e', T, 7.0, sLac, sAc);
      expect(e).toBeGreaterThan(prevE);
      prevE = e;
    }
  });

  it('shifts H-Cell E_cat,eq and E_emf by exact -59.16 mV/pH via independent catholytePh (Popat et al. 2012) while biological activity tracks anolyte ph only', () => {
    const baseH: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      temperatureK: 298.15,
      ph: 7.0,
    };
    const nernst25 =
      (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15) / PHYSICAL_CONSTANTS.FARADAY;

    const acidicCat = buildSnapshot(
      createDevelopedReferenceState({ ...baseH, catholytePh: 5.5 }),
      { ...baseH, catholytePh: 5.5 },
      'reference'
    );
    const neutralCat = buildSnapshot(
      createDevelopedReferenceState({ ...baseH, catholytePh: 7.0 }),
      { ...baseH, catholytePh: 7.0 },
      'reference'
    );
    const alkalineCat = buildSnapshot(
      createDevelopedReferenceState({ ...baseH, catholytePh: 8.5 }),
      { ...baseH, catholytePh: 8.5 },
      'reference'
    );

    // Exact -59.16 mV per pH_c unit (1.5 pH units -> ±88.74 mV)
    expect(acidicCat.cathodeEquilibriumPotentialSheV - neutralCat.cathodeEquilibriumPotentialSheV).toBeCloseTo(
      1.5 * nernst25,
      6
    );
    expect(alkalineCat.cathodeEquilibriumPotentialSheV - neutralCat.cathodeEquilibriumPotentialSheV).toBeCloseTo(
      -1.5 * nernst25,
      6
    );
    expect(acidicCat.outputs.reversibleVoltageV - neutralCat.outputs.reversibleVoltageV).toBeCloseTo(
      1.5 * nernst25,
      6
    );
    expect(alkalineCat.outputs.reversibleVoltageV - neutralCat.outputs.reversibleVoltageV).toBeCloseTo(
      -1.5 * nernst25,
      6
    );

    // Anode equilibrium potential, biological pH factor, and COD uptake rate are 100% invariant to catholytePh!
    expect(acidicCat.anodeEquilibriumPotentialSheV).toBeCloseTo(
      neutralCat.anodeEquilibriumPotentialSheV,
      12
    );
    expect(alkalineCat.anodeEquilibriumPotentialSheV).toBeCloseTo(
      neutralCat.anodeEquilibriumPotentialSheV,
      12
    );
    expect(acidicCat.biologicalPhActivityFactor).toBeCloseTo(
      neutralCat.biologicalPhActivityFactor,
      12
    );
    expect(alkalineCat.biologicalPhActivityFactor).toBeCloseTo(
      neutralCat.biologicalPhActivityFactor,
      12
    );
    // Coupled Faradaic COD uptake scales strictly with I via Faraday's law, while intrinsic anodic
    // biological supply capacity at OCV is 100% invariant to catholytePh!
    const ocvAcidic = evaluateCircuit(createDevelopedReferenceState(baseH), {
      ...baseH,
      catholytePh: 5.5,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    });
    const ocvAlkaline = evaluateCircuit(createDevelopedReferenceState(baseH), {
      ...baseH,
      catholytePh: 8.5,
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    });
    expect(ocvAcidic.electronSupplyBoundA).toBeCloseTo(ocvAlkaline.electronSupplyBoundA, 15);
    expect(acidicCat.outputs.codFluxFaradaicKgPerS).toBeGreaterThan(
      neutralCat.outputs.codFluxFaradaicKgPerS
    );
    expect(neutralCat.outputs.codFluxFaradaicKgPerS).toBeGreaterThan(
      alkalineCat.outputs.codFluxFaradaicKgPerS
    );

    // Power responds physically to transmembrane pH gradient: acidic catholyte > neutral > alkaline
    expect(acidicCat.powerDensityMWPerM2).toBeGreaterThan(neutralCat.powerDensityMWPerM2);
    expect(neutralCat.powerDensityMWPerM2).toBeGreaterThan(alkalineCat.powerDensityMWPerM2);

    // Organism window check tracks anolyte pH only (no false warning when catholytePh = 9.0 at anolyte pH = 7.0)
    const highCatholyteCfg = { ...baseH, catholytePh: 9.0 };
    const highCatSnap = buildSnapshot(
      createDevelopedReferenceState(highCatholyteCfg),
      highCatholyteCfg,
      'reference'
    );
    expect(highCatSnap.warnings).not.toContain('ph_out_of_organism_range');
    const orgCheck = runPhysicsSanityChecks(highCatSnap, highCatholyteCfg).find(
      (c) => c.id === 'organism_window'
    );
    expect(orgCheck?.passed).toBe(true);
  });
});

describe('Issue #6 — Smooth Unclamped COD Nernst (No 1200 mg/L Kink) & Zero-Substrate Safety', () => {
  it('increases E_emf and power smoothly and monotonically across 100 -> 4000 mg/L with zero 1200 mg/L clamp kink', () => {
    const codLevelsMgL = [100, 500, 1000, 1200, 2000, 4000];
    const snaps = codLevelsMgL.map((mgL) => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        temperatureK: 298.15,
        initialCodKgPerM3: mgL * 1e-3,
        influentCodKgPerM3: mgL * 1e-3,
      };
      return buildSnapshot(createDevelopedReferenceState(cfg), cfg, 'reference');
    });

    for (let i = 1; i < snaps.length; i++) {
      expect(snaps[i].outputs.reversibleVoltageV).toBeGreaterThan(
        snaps[i - 1].outputs.reversibleVoltageV
      );
      expect(snaps[i].anodeEquilibriumPotentialSheV).toBeLessThan(
        snaps[i - 1].anodeEquilibriumPotentialSheV
      );
      expect(snaps[i].powerDensityMWPerM2).toBeGreaterThan(snaps[i - 1].powerDensityMWPerM2);
    }

    // Exact Nernst logarithmic slope between 1000 -> 2000 and 2000 -> 4000 mg/L (each doubling = +RT/(8F)*ln(2) ≈ +2.226 mV)
    const expectedDoublingV =
      ((PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15) / (8 * PHYSICAL_CONSTANTS.FARADAY)) * Math.LN2;
    expect(snaps[4].outputs.reversibleVoltageV - snaps[2].outputs.reversibleVoltageV).toBeCloseTo(
      expectedDoublingV,
      6
    );
    expect(snaps[5].outputs.reversibleVoltageV - snaps[4].outputs.reversibleVoltageV).toBeCloseTo(
      expectedDoublingV,
      6
    );

    // Safe handling at S = 0: zero NaN/Infinity, zero loaded current/power, supply_limited + nernst floor warning
    const zeroCodCfg: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      initialCodKgPerM3: 0,
      influentCodKgPerM3: 0,
    };
    const zeroSnap = buildSnapshot(createDevelopedReferenceState(zeroCodCfg), zeroCodCfg, 'reference');
    expect(Number.isFinite(zeroSnap.anodeEquilibriumPotentialSheV)).toBe(true);
    expect(Number.isFinite(zeroSnap.outputs.reversibleVoltageV)).toBe(true);
    expect(zeroSnap.outputs.currentA).toBe(0);
    expect(zeroSnap.outputs.voltageV).toBe(0);
    expect(zeroSnap.outputs.powerW).toBe(0);
    expect(zeroSnap.outputs.solverStatus).toBe('supply_limited');
    expect(zeroSnap.warnings).toContain('substrate_depleted_nernst_floor');
  });
});

describe('Issue #6 — Conservation, L0 Strict Independence, Legacy Migration & Band 2 catholytePh Intervention', () => {
  it('maintains < 1e-12 kg COD mass conservation across varied T, catholytePh, and conductivityBasis, and keeps L0 100% invariant', () => {
    const configs: SimulationConfig[] = [
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 288.15, conductivityBasis: 'reference_25C' },
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 303.15, conductivityBasis: 'measured_at_operating_T' },
      { ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET), ph: 7.0, catholytePh: 5.5, temperatureK: 303.15 },
      { ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET), ph: 7.0, catholytePh: 8.5, temperatureK: 293.15 },
    ];
    for (const cfg of configs) {
      const st10 = stepSimulation(createInitialState(cfg), cfg, 10 * 86400);
      const snap10 = buildSnapshot(st10, cfg, 'experiment');
      expect(Math.abs(snap10.massBalanceResidualKg)).toBeLessThan(1e-12);
      expect(snap10.coulombicEfficiency).toBeGreaterThanOrEqual(0);
      expect(snap10.coulombicEfficiency).toBeLessThanOrEqual(1);
    }

    // L0 strict independence from T, ph, catholytePh, conductivity, and conductivityBasis
    const l0Base: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      fidelity: 'L0',
      internalResistanceOhm: 100,
      externalResistanceOhm: 100,
    };
    const l0Perturbed: SimulationConfig = {
      ...l0Base,
      temperatureK: 333.15,
      ph: 4.0,
      catholytePh: 10.5,
      electrolyteConductivitySPerM: 0.15,
      conductivityBasis: 'measured_at_operating_T',
    };
    const baseSnap = buildSnapshot(createInitialState(l0Base), l0Base, 'reference');
    const pertSnap = buildSnapshot(createInitialState(l0Perturbed), l0Perturbed, 'reference');
    expect(pertSnap.outputs.voltageV).toBeCloseTo(baseSnap.outputs.voltageV, 12);
    expect(pertSnap.outputs.currentA).toBeCloseTo(baseSnap.outputs.currentA, 12);
    expect(pertSnap.outputs.powerW).toBeCloseTo(baseSnap.outputs.powerW, 12);
    expect(pertSnap.anodeEquilibriumPotentialSheV).toBe(baseSnap.anodeEquilibriumPotentialSheV);
    expect(pertSnap.cathodeEquilibriumPotentialSheV).toBe(baseSnap.cathodeEquilibriumPotentialSheV);
    expect(pertSnap.effectiveElectrolyteConductivitySPerM).toBe(0);
    expect(pertSnap.warnings).toEqual([]);
  });

  it('migrates legacy 0.2.0 / 0.3.0 / 0.4.0 manifests cleanly to 0.5.0, round-trips OCV Infinity, and rejects invalid catholytePh/conductivityBasis', () => {
    for (const legacyVer of ['0.2.0', '0.3.0', '0.4.0'] as const) {
      const legacyJson = JSON.stringify({
        schemaVersion: legacyVer,
        config: {
          schemaVersion: legacyVer,
          topology: 'dual-chamber-hcell',
          electrodeAreaM2: 0.0025,
          ph: 6.8,
          externalResistanceOhm: 220,
        },
      });
      const res = parseImportedManifestConfig(legacyJson, AIR_CATHODE_MFC_PRESET);
      expect(res.ok).toBe(true);
      expect(res.config?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(res.config?.conductivityBasis).toBe('reference_25C');
      expect(res.config?.catholytePh).toBeCloseTo(6.8, 10);
    }

    // Full v0.5.0 round-trip with OCV Infinity, measured_at_operating_T, and split catholytePh
    const v05Cfg: SimulationConfig = {
      ...cloneConfig(DUAL_CHAMBER_HCELL_PRESET),
      ph: 7.0,
      catholytePh: 5.5,
      conductivityBasis: 'measured_at_operating_T',
      externalResistanceOhm: Number.POSITIVE_INFINITY,
    };
    const manifest: ExperimentManifest = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00Z',
      kind: 'reference',
      config: v05Cfg,
      latestSnapshot: buildSnapshot(createDevelopedReferenceState(v05Cfg), v05Cfg, 'reference'),
    };
    const raw = serializeSimulationJson(manifest, 2);
    const reimported = parseImportedManifestConfig(raw, AIR_CATHODE_MFC_PRESET);
    expect(reimported.ok).toBe(true);
    expect(reimported.config?.schemaVersion).toBe('0.7.0');
    expect(reimported.config?.externalResistanceOhm).toBe(Number.POSITIVE_INFINITY);
    expect(reimported.config?.catholytePh).toBeCloseTo(5.5, 10);
    expect(reimported.config?.conductivityBasis).toBe('measured_at_operating_T');

    // Validation rejects invalid conductivityBasis and out-of-range catholytePh
    expect(
      validateConfig({
        ...DUAL_CHAMBER_HCELL_PRESET,
        conductivityBasis: 'wrong_basis' as SimulationConfig['conductivityBasis'],
      }).valid
    ).toBe(false);
    expect(validateConfig({ ...DUAL_CHAMBER_HCELL_PRESET, catholytePh: 1.5 }).valid).toBe(false);
    expect(validateConfig({ ...DUAL_CHAMBER_HCELL_PRESET, catholytePh: 13.0 }).valid).toBe(false);
  });

  describe('Band 2 logged operating intervention for H-Cell catholytePh', () => {
    let posted: WorkerMessage[];
    let dispatch: (cmd: WorkerCommand) => void;

    beforeEach(async () => {
      vi.resetModules();
      posted = [];
      const mockSelf: {
        onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
        postMessage: (msg: WorkerMessage) => void;
      } = {
        onmessage: null,
        postMessage: (msg: WorkerMessage) => {
          posted.push(msg);
        },
      };
      vi.stubGlobal('self', mockSelf);
      await import('../../src/worker/simulation.worker.ts');
      dispatch = (cmd: WorkerCommand) => {
        mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
      };
      dispatch({
        type: 'init',
        config: DUAL_CHAMBER_HCELL_PRESET,
        initialCondition: 'mature',
        durationDays: 30,
        requestId: 1,
      });
      posted.length = 0;
    });

    it('classifies catholytePh as operating-only, logs intervention in worker, and replays deterministically on seek', () => {
      const base = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
      const changedCatPh = { ...cloneConfig(base), catholytePh: 5.5 };
      const opDiff = diffExperimentConfig(changedCatPh, base);
      expect(opDiff.hasDiff).toBe(true);
      expect(opDiff.severity).toBe('operating');
      expect(opDiff.canApplyAsIntervention).toBe(true);
      expect(opDiff.fields.map((f) => f.key)).toEqual(['catholytePh']);
      expect(extractOperatingPatch(changedCatPh, base).catholytePh).toBe(5.5);

      // conductivityBasis change is structural (requires restart)
      const basisDiff = diffExperimentConfig(
        { ...cloneConfig(base), conductivityBasis: 'measured_at_operating_T' },
        base
      );
      expect(basisDiff.severity).toBe('structural');
      expect(basisDiff.canApplyAsIntervention).toBe(false);

      const lastExpSnapshot = () => {
        for (let i = posted.length - 1; i >= 0; i--) {
          const msg = posted[i];
          if (msg.type === 'experimentSnapshot') return msg;
        }
        return undefined;
      };

      // Worker round-trip: seek to Day 5 -> edit catholytePh -> log intervention -> seek to Day 10
      dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 2 });
      const day5Msg = lastExpSnapshot();
      expect(day5Msg?.type).toBe('experimentSnapshot');
      const vBefore =
        day5Msg?.type === 'experimentSnapshot' ? day5Msg.experiment.snapshot.outputs.voltageV : 0;

      posted.length = 0;
      dispatch({ type: 'updateLiveConfig', patch: { catholytePh: 5.5 }, requestId: 3 });
      dispatch({ type: 'expApplyIntervention', requestId: 4 });
      const postIntMsg = lastExpSnapshot();
      expect(postIntMsg?.type).toBe('experimentSnapshot');
      if (postIntMsg?.type === 'experimentSnapshot') {
        expect(postIntMsg.experiment.events.length).toBe(1);
        expect(postIntMsg.experiment.events[0].changes[0].key).toBe('catholytePh');
        expect(postIntMsg.experiment.config.catholytePh).toBeCloseTo(5.5, 10);
        // Acidic catholyte boosts voltage immediately after logged intervention
        expect(postIntMsg.experiment.snapshot.outputs.voltageV).toBeGreaterThan(vBefore);
        expect(Math.abs(postIntMsg.experiment.snapshot.massBalanceResidualKg)).toBeLessThan(1e-12);
      }

      posted.length = 0;
      dispatch({ type: 'expSeek', targetTimeS: 10 * 86400, requestId: 5 });
      const day10Msg = lastExpSnapshot();
      expect(day10Msg?.type).toBe('experimentSnapshot');
      if (day10Msg?.type === 'experimentSnapshot') {
        expect(day10Msg.experiment.events.length).toBe(1);
        expect(day10Msg.experiment.config.catholytePh).toBeCloseTo(5.5, 10);
        expect(Math.abs(day10Msg.experiment.snapshot.massBalanceResidualKg)).toBeLessThan(1e-12);
      }
    });
  });
});
