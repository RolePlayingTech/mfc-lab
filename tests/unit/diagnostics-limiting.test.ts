import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveTafelSlopeMvPerDecade } from '../../src/data/catalogs/provenance.ts';
import { getCathodeMaterial } from '../../src/data/catalogs/materials.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import {
  analyzePolarizationCurve,
  computeMatchedMaterialComparison,
  diagnoseLimitingMechanism,
  formatPolarizationCsv,
} from '../../src/simulation/analytics.ts';
import { agAgClPotentialVsSheV, sheToAgAgClV } from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  cloneConfig,
  computePolarizationCurve,
  createDevelopedReferenceState,
  evaluateCircuit,
} from '../../src/simulation/engine.ts';
import type { SimulationConfig } from '../../src/simulation/types.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';

describe('Issue #8 — Authoritative Half-Cell Polarization, Cathode ORR Tafel & Limiting Mechanisms', () => {
  describe('1. Half-cell polarization identity & SHE / Ag-AgCl conversion', () => {
    it('satisfies |E_cat,op - E_an,op - I*R_ohm - V_res - V_cell| < 1e-9 V at every sweep point across Air-Cathode, H-Cell, flooded GDL, and L0', () => {
      const cases: Array<{ label: string; cfg: SimulationConfig }> = [
        { label: 'Air-Cathode default', cfg: cloneConfig(AIR_CATHODE_MFC_PRESET) },
        { label: 'Dual-Chamber H-Cell default', cfg: cloneConfig(DUAL_CHAMBER_HCELL_PRESET) },
        {
          label: 'Air-Cathode flooded GDL (s_w = 0.85)',
          cfg: {
            ...cloneConfig(AIR_CATHODE_MFC_PRESET),
            researchOverrides: [
              {
                parameterPath: 'gdl.waterSaturation',
                overrideValue: 0.85,
                unit: '1',
                validRange: [0, 0.95],
                status: 'illustrative',
                source: 'test-flooding',
              },
            ],
          },
        },
        {
          label: 'Air-Cathode supply-limited low COD',
          cfg: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), initialCodKgPerM3: 0.05 },
        },
        {
          label: 'L0 linear circuit',
          cfg: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L0' },
        },
      ];

      for (const { label, cfg } of cases) {
        const state = createDevelopedReferenceState(cfg);
        const curve = computePolarizationCurve(state, cfg);
        expect(curve.length, `${label} sweep point count`).toBe(49);

        for (const pt of curve) {
          const reconstructedV =
            pt.cathodeOperatingPotentialSheV -
            pt.anodeOperatingPotentialSheV -
            pt.ohmicLossV -
            pt.voltageBalanceResidualV;
          expect(
            Math.abs(reconstructedV - pt.voltageV),
            `${label} at R=${pt.externalResistanceOhm}`
          ).toBeLessThan(1e-9);

          // Cross-check direct agreement with authoritative evaluateCircuit (zero equation duplication)
          const direct = evaluateCircuit(state, {
            ...cfg,
            externalResistanceOhm: pt.externalResistanceOhm,
          });
          expect(Math.abs(pt.voltageV - direct.voltageV)).toBeLessThan(1e-12);
          expect(Math.abs(pt.anodeOperatingPotentialSheV - direct.anodeOperatingPotentialSheV)).toBeLessThan(
            1e-12
          );
          expect(
            Math.abs(pt.cathodeOperatingPotentialSheV - direct.cathodeOperatingPotentialSheV)
          ).toBeLessThan(1e-12);
        }
      }
    });

    it('preserves monotonic anode rise, cathode drop, exact SHE <-> Ag/AgCl offset, and P_max >= P_op', () => {
      const cfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
      const state = createDevelopedReferenceState(cfg);
      const curve = computePolarizationCurve(state, cfg);
      const analysis = analyzePolarizationCurve(state, cfg, curve);

      const okPoints = curve.filter((p) => p.solverStatus === 'ok' || p.solverStatus === 'open_circuit');
      expect(okPoints.length).toBeGreaterThan(20);
      for (let i = 1; i < okPoints.length; i++) {
        expect(okPoints[i].anodeOperatingPotentialSheV).toBeGreaterThanOrEqual(
          okPoints[i - 1].anodeOperatingPotentialSheV - 1e-12
        );
        expect(okPoints[i].cathodeOperatingPotentialSheV).toBeLessThanOrEqual(
          okPoints[i - 1].cathodeOperatingPotentialSheV + 1e-12
        );
      }

      // Exact temperature-dependent Ag/AgCl (sat. KCl) reference shift preserves E_cat - E_an
      const expectedOffset = agAgClPotentialVsSheV(cfg.temperatureK);
      for (const pt of curve) {
        const anAg = sheToAgAgClV(pt.anodeOperatingPotentialSheV, cfg.temperatureK);
        const catAg = sheToAgAgClV(pt.cathodeOperatingPotentialSheV, cfg.temperatureK);
        expect(pt.anodeOperatingPotentialSheV - anAg).toBeCloseTo(expectedOffset, 12);
        expect(catAg - anAg).toBeCloseTo(
          pt.cathodeOperatingPotentialSheV - pt.anodeOperatingPotentialSheV,
          12
        );
      }

      expect(analysis.peakPowerPoint.powerDensityWpm2).toBeGreaterThanOrEqual(
        analysis.fixedLoadPoint.powerDensityWpm2 - 1e-12
      );
      expect(analysis.optimalResistanceOhm).not.toBeNull();
      expect(analysis.loadMatchingFraction).toBeGreaterThan(0);
      expect(analysis.loadMatchingFraction).toBeLessThanOrEqual(1);
    });
  });

  describe('2. Cathode ORR Tafel slope agreement & L0 honest unavailability', () => {
    it('reproduces analytical b_c(T) within < 0.5 mV/dec across catalysts and temperatures in L1', () => {
      const catalystCases = [
        { id: 'pt-c', tempK: 298.15 },
        { id: 'pt-c', tempK: 303.15 },
        { id: 'plain-carbon', tempK: 298.15 },
        { id: 'mno2', tempK: 301.15 },
        { id: 'fe-n-c', tempK: 301.15 },
      ];

      for (const { id, tempK } of catalystCases) {
        const cat = getCathodeMaterial(id);
        const cfg: SimulationConfig = {
          ...cloneConfig(AIR_CATHODE_MFC_PRESET),
          cathodeMaterialId: id,
          cathodeAssemblyPresetId: null,
          catalystLoadingMgPerCm2: cat.referenceLoadingMgPerCm2.value,
          temperatureK: tempK,
        };
        const state = createDevelopedReferenceState(cfg);
        const curve = computePolarizationCurve(state, cfg);
        const analysis = analyzePolarizationCurve(state, cfg, curve);
        const { cathodeTafel } = analysis;

        expect(cathodeTafel.available).toBe(true);
        expect(cathodeTafel.unavailableReason).toBeNull();
        expect(cathodeTafel.points.length).toBeGreaterThan(15);

        const expectedBc = deriveTafelSlopeMvPerDecade(
          cat.transferCoefficientAlpha.value ?? 0.5,
          tempK
        );
        expect(cathodeTafel.tafelSlopeMvPerDec).not.toBeNull();
        expect(Math.abs(cathodeTafel.tafelSlopeMvPerDec! - expectedBc)).toBeLessThan(1e-9);

        // Empirical slope in the high-field Tafel regime (upper kinetic decade where reverse BV term < 0.5%)
        const highFieldPts = cathodeTafel.points.filter((p) => p.cathodeActivationLossV >= 0.16);
        expect(highFieldPts.length, `${id} @ ${tempK}K high-field points`).toBeGreaterThanOrEqual(2);
        const pHi = highFieldPts[highFieldPts.length - 1];
        const pLo =
          highFieldPts.find(
            (p) => pHi.log10CathodeCurrentDensity - p.log10CathodeCurrentDensity <= 0.65
          ) ?? highFieldPts[0];
        const dLogJ = pHi.log10CathodeCurrentDensity - pLo.log10CathodeCurrentDensity;
        expect(dLogJ).toBeGreaterThan(0.1);
        const empiricalSlopeMvPerDec =
          ((pHi.cathodeActivationLossV - pLo.cathodeActivationLossV) * 1000) / dLogJ;
        expect(
          Math.abs(empiricalSlopeMvPerDec - expectedBc),
          `${id} @ ${tempK}K: empirical=${empiricalSlopeMvPerDec.toFixed(2)} vs expected=${expectedBc.toFixed(2)}`
        ).toBeLessThan(0.5);

        // Asymptote line slope matches b_c(T) identically
        expect(cathodeTafel.asymptoteLine).not.toBeNull();
        const asym = cathodeTafel.asymptoteLine!;
        const asymSlope =
          ((asym.endEtaV - asym.startEtaV) * 1000) / (asym.endLog10J - asym.startLog10J);
        expect(Math.abs(asymSlope - expectedBc)).toBeLessThan(1e-6);
      }
    });

    it('marks Cathode ORR Tafel strictly unavailable (available === false) in L0 circuit mode', () => {
      const cfg: SimulationConfig = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), fidelity: 'L0' };
      const state = createDevelopedReferenceState(cfg);
      const curve = computePolarizationCurve(state, cfg);
      const analysis = analyzePolarizationCurve(state, cfg, curve);

      expect(analysis.cathodeTafel.available).toBe(false);
      expect(analysis.cathodeTafel.unavailableReason).toBe('l0_circuit_model');
      expect(analysis.cathodeTafel.tafelSlopeMvPerDec).toBeNull();
      expect(analysis.cathodeTafel.limitingCurrentDensityApm2).toBeNull();
      expect(analysis.cathodeTafel.operatingPoint).toBeNull();
      expect(analysis.cathodeTafel.points).toEqual([]);
      expect(analysis.cathodeTafel.asymptoteLine).toBeNull();
    });

    it('exports explicit SHE / Ag-AgCl half-cell columns in L1 CSV and N/A (never fabricated potentials) in L0 CSV', () => {
      const l1Cfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
      const l1Curve = computePolarizationCurve(createDevelopedReferenceState(l1Cfg), l1Cfg);
      const csvShe = formatPolarizationCsv(l1Curve, l1Cfg, 'SHE');
      const csvAg = formatPolarizationCsv(l1Curve, l1Cfg, 'AgAgCl');

      expect(csvShe.split('\n')[0]).toContain('anode_operating_potential_V_vs_SHE');
      expect(csvShe.split('\n')[0]).toContain('cathode_operating_potential_V_vs_SHE');
      expect(csvAg.split('\n')[0]).toContain('anode_operating_potential_V_vs_AgAgCl_satKCl');
      expect(csvAg.split('\n')[0]).toContain('cathode_operating_potential_V_vs_AgAgCl_satKCl');
      const sheCols = csvShe.split('\n')[1].split(',');
      const agCols = csvAg.split('\n')[1].split(',');
      expect(Number(sheCols[7]) - Number(agCols[7])).toBeCloseTo(
        agAgClPotentialVsSheV(l1Cfg.temperatureK),
        4
      );

      // L0 MUST emit empty cells for L1-only half-cell, activation & concentration columns and stay strictly T-independent
      const l0Cold: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L0',
        temperatureK: 288.15,
      };
      const l0Hot: SimulationConfig = { ...l0Cold, temperatureK: 313.15 };
      const l0CurveCold = computePolarizationCurve(createDevelopedReferenceState(l0Cold), l0Cold);
      const l0CurveHot = computePolarizationCurve(createDevelopedReferenceState(l0Hot), l0Hot);
      for (const scale of ['SHE', 'AgAgCl'] as const) {
        const csvCold = formatPolarizationCsv(l0CurveCold, l0Cold, scale);
        const csvHot = formatPolarizationCsv(l0CurveHot, l0Hot, scale);
        expect(csvCold).toBe(csvHot);
        const l0Lines = csvCold.split('\n');
        expect(l0Lines.length).toBe(50); // header + 49 sweep points
        for (let i = 1; i < l0Lines.length; i++) {
          const cols = l0Lines[i].split(',');
          expect(cols[7]).toBe('');
          expect(cols[8]).toBe('');
          expect(cols[9]).toBe('');
          expect(cols[10]).toBe('');
          expect(cols[12]).toBe('');
          expect(cols[11]).not.toBe(''); // ohmic_loss_V remains populated in L0
        }
      }
    });
  });

  describe('3. Limiting-mechanism classification across ALL distinct regimes & insensitivity explainer', () => {
    const runDiagnosis = (
      cfg: SimulationConfig,
      stateOverride?: Partial<ReturnType<typeof createDevelopedReferenceState>>
    ) => {
      const baseState = createDevelopedReferenceState(cfg);
      const state = stateOverride ? { ...baseState, ...stateOverride } : baseState;
      const snapshot = buildSnapshot(state, cfg, 'reference');
      const curve = computePolarizationCurve(state, cfg);
      const analysis = analyzePolarizationCurve(state, cfg, curve);
      const diagnosis = diagnoseLimitingMechanism(cfg, state, snapshot, curve);
      return { state, snapshot, curve, analysis, diagnosis };
    };

    it('classifies open_circuit (R_ext = Infinity) with null sensitivities and zero-current insensitivity explanation', () => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        externalResistanceOhm: Number.POSITIVE_INFINITY,
      };
      const { diagnosis } = runDiagnosis(cfg);

      expect(diagnosis.primaryMechanism).toBe('open_circuit');
      expect(diagnosis.secondaryMechanism).toBeNull();
      expect(diagnosis.bounds.isOpenCircuit).toBe(true);
      expect(diagnosis.bounds.loadToOptimumRatio).toBeNull();
      expect(diagnosis.sensitivities.ohmicRelief10PctDeltaPct).toBeNull();
      expect(diagnosis.sensitivities.matchOptimalLoadDeltaPct).toBeNull();
      expect(diagnosis.insensitivityFactors.some((f) => f.id === 'open_circuit_zero_current')).toBe(
        true
      );
      expect(diagnosis.observedLossLedger.unavailableMechanisms).toContain('anode_porous_transport');
    });

    it('classifies cathode_o2_transport_limited under flooded GDL (s_w = 0.85) and flags O2 masking', () => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        externalResistanceOhm: 150,
        researchOverrides: [
          {
            parameterPath: 'gdl.waterSaturation',
            overrideValue: 0.85,
            unit: '1',
            validRange: [0, 0.95],
            status: 'illustrative',
            source: 'test-flood-85',
          },
        ],
      };
      const { diagnosis } = runDiagnosis(cfg);

      expect(diagnosis.primaryMechanism).toBe('cathode_o2_transport_limited');
      expect(diagnosis.bounds.oxygenTransportUtilization).not.toBeNull();
      expect(diagnosis.bounds.oxygenTransportUtilization!).toBeGreaterThanOrEqual(0.85);
      expect(diagnosis.sensitivities.gdlTransportRelief10PctDeltaPct).not.toBeNull();
      expect(diagnosis.sensitivities.gdlTransportRelief10PctDeltaPct!).toBeGreaterThan(5);
      expect(
        diagnosis.insensitivityFactors.some((f) => f.id === 'cathode_o2_transport_masking')
      ).toBe(true);
    });

    it('classifies bio_or_cod_supply_limited under low biomass/COD and quantifies supply-cap masking', () => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        externalResistanceOhm: 40,
        initialCodKgPerM3: 0.4,
      };
      const { diagnosis } = runDiagnosis(cfg, {
        codKgPerM3: 0.4,
        biomassKgPerM3: 0.06,
        attachedActiveBiofilmKgPerM2: 0.00025,
        acclimationFraction: 0.5,
      });

      expect(diagnosis.primaryMechanism).toBe('bio_or_cod_supply_limited');
      expect(diagnosis.solverStatus).toBe('supply_limited');
      expect(diagnosis.bounds.electronSupplyUtilization).not.toBeNull();
      expect(diagnosis.bounds.electronSupplyUtilization!).toBeGreaterThanOrEqual(0.99);
      expect(diagnosis.sensitivities.bioSupplyRelief10PctDeltaPct).not.toBeNull();
      expect(diagnosis.sensitivities.bioSupplyRelief10PctDeltaPct!).toBeGreaterThan(5);
      expect(
        diagnosis.insensitivityFactors.some((f) => f.id === 'bio_supply_cap_masking_electrodes')
      ).toBe(true);

      // Severe starvation (S = 0 or incompatible donor -> I = 0) still classifies honestly without NaN
      const starved = runDiagnosis(
        { ...cloneConfig(AIR_CATHODE_MFC_PRESET), externalResistanceOhm: 80, initialCodKgPerM3: 0 },
        { codKgPerM3: 0, biomassKgPerM3: 0.02, attachedActiveBiofilmKgPerM2: 0.00002 }
      ).diagnosis;
      expect(starved.primaryMechanism).toBe('bio_or_cod_supply_limited');
      expect(starved.sensitivities.bioSupplyRelief10PctDeltaPct).toBeNull();
    });

    it('classifies external_load_dominated when R_ext >> R_opt and explains load-tail dominance + supply headroom', () => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        externalResistanceOhm: 2000,
      };
      const { diagnosis } = runDiagnosis(cfg);

      expect(diagnosis.primaryMechanism).toBe('external_load_dominated');
      expect(diagnosis.secondaryMechanism).not.toBeNull();
      expect(diagnosis.bounds.loadToOptimumRatio).not.toBeNull();
      expect(diagnosis.bounds.loadToOptimumRatio!).toBeGreaterThan(2.0);
      expect(diagnosis.bounds.loadMatchingFraction).toBeLessThan(0.8);
      expect(diagnosis.sensitivities.matchOptimalLoadDeltaPct!).toBeGreaterThan(25);

      const loadFactor = diagnosis.insensitivityFactors.find(
        (f) => f.id === 'external_load_tail_dominance'
      );
      expect(loadFactor).toBeDefined();
      expect(loadFactor!.metrics.externalResistanceOhm).toBeCloseTo(2000, 6);
      expect(loadFactor!.metrics.loadToOptimumRatio).toBeGreaterThan(2);

      const headroomFactor = diagnosis.insensitivityFactors.find(
        (f) => f.id === 'biological_supply_headroom'
      );
      expect(headroomFactor).toBeDefined();
      expect(headroomFactor!.metrics.supplyUtilizationPct).toBeLessThan(65);
    });

    it('classifies ohmic_limited at matched load under low electrolyte conductivity and wide spacing', () => {
      const baseCfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        electrolyteConductivitySPerM: 0.15,
        electrodeSpacingM: 0.08,
      };
      const st = createDevelopedReferenceState(baseCfg);
      const rOpt = analyzePolarizationCurve(st, baseCfg).optimalResistanceOhm!;
      const matchedCfg: SimulationConfig = { ...baseCfg, externalResistanceOhm: rOpt };
      const { diagnosis } = runDiagnosis(matchedCfg);

      expect(diagnosis.primaryMechanism).toBe('ohmic_limited');
      expect(diagnosis.sensitivities.ohmicRelief10PctDeltaPct!).toBeGreaterThan(
        diagnosis.sensitivities.cathodeKineticRelief10PctDeltaPct!
      );
      expect(
        diagnosis.insensitivityFactors.some((f) => f.id === 'ohmic_dominance_masking_kinetics')
      ).toBe(true);
    });

    it('classifies cathode_orr_kinetic_limited for bare plain-carbon cathode at matched load and cites cathode masking', () => {
      const baseCfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        cathodeMaterialId: 'plain-carbon',
        cathodeAssemblyPresetId: null,
        catalystLoadingMgPerCm2: null,
        electrolyteConductivitySPerM: 1.8,
        electrodeSpacingM: 0.015,
      };
      const st = createDevelopedReferenceState(baseCfg);
      const rOpt = analyzePolarizationCurve(st, baseCfg).optimalResistanceOhm!;
      const matchedCfg: SimulationConfig = { ...baseCfg, externalResistanceOhm: rOpt };
      const { diagnosis } = runDiagnosis(matchedCfg);

      expect(diagnosis.primaryMechanism).toBe('cathode_orr_kinetic_limited');
      expect(diagnosis.sensitivities.cathodeKineticRelief10PctDeltaPct!).toBeGreaterThan(
        diagnosis.sensitivities.ohmicRelief10PctDeltaPct!
      );
      expect(
        diagnosis.insensitivityFactors.some((f) => f.id === 'cathode_kinetics_masking_anode')
      ).toBe(true);
    });

    it('classifies anode_activation_or_biofilm_limited when planar anode has slow EET kinetics under low ohmic & fast cathode', () => {
      const baseCfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        anodeMaterialId: 'graphite-plate',
        surfaceTreatmentId: 'none',
        cathodeMaterialId: 'pt-c',
        gdlId: 'ptfe-0dl',
        airSideOxygenMoleFraction: 1.0,
        catalystLoadingMgPerCm2: 1.5,
        anodeAreaM2: 0.0002,
        cathodeAreaM2: 0.04,
        anodeVolumeM3: 0.01,
        geometry: { shape: 'rectangular', widthM: 0.2, heightM: 0.2, depthM: 0.25 },
        initialCodKgPerM3: 2.0,
        temperatureK: 283.15,
        deriveInternalResistance: false,
        internalResistanceOhm: 0.5,
        researchOverrides: [
          {
            parameterPath: 'cathode.exchangeCurrentDensityApm2',
            overrideValue: 0.8,
            unit: 'A/m²',
            validRange: [1e-6, 1.0],
            status: 'illustrative',
            source: 'test-fast-cathode',
          },
        ],
      };
      const st = createDevelopedReferenceState(baseCfg);
      const rOpt = analyzePolarizationCurve(st, baseCfg).optimalResistanceOhm!;
      const matchedCfg: SimulationConfig = { ...baseCfg, externalResistanceOhm: rOpt * 1.25 };
      const { diagnosis } = runDiagnosis(matchedCfg);

      expect(diagnosis.primaryMechanism).toBe('anode_activation_or_biofilm_limited');
      expect(diagnosis.sensitivities.anodeKineticRelief10PctDeltaPct!).toBeGreaterThan(
        diagnosis.sensitivities.ohmicRelief10PctDeltaPct!
      );
      expect(diagnosis.sensitivities.anodeKineticRelief10PctDeltaPct!).toBeGreaterThan(
        diagnosis.sensitivities.cathodeKineticRelief10PctDeltaPct!
      );
    });

    it('classifies L0 circuit mode cleanly as circuit_internal_resistance_limited with strictly null biological/O2 bounds', () => {
      const cfg: SimulationConfig = {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        fidelity: 'L0',
        internalResistanceOhm: 25,
        externalResistanceOhm: 25,
      };
      const { diagnosis } = runDiagnosis(cfg);

      expect(diagnosis.primaryMechanism).toBe('circuit_internal_resistance_limited');
      expect(diagnosis.bounds.electronSupplyUtilization).toBeNull();
      expect(diagnosis.bounds.oxygenTransportUtilization).toBeNull();
      expect(diagnosis.bounds.electronSupplyBoundA).toBeNull();
      expect(diagnosis.bounds.oxygenTransportBoundA).toBeNull();
      expect(diagnosis.sensitivities.cathodeKineticRelief10PctDeltaPct).toBeNull();
      expect(diagnosis.sensitivities.anodeKineticRelief10PctDeltaPct).toBeNull();
      expect(diagnosis.sensitivities.gdlTransportRelief10PctDeltaPct).toBeNull();
      expect(diagnosis.sensitivities.bioSupplyRelief10PctDeltaPct).toBeNull();
      expect(diagnosis.sensitivities.ohmicRelief10PctDeltaPct!).toBeGreaterThan(4);
      expect(diagnosis.observedLossLedger.unavailableMechanisms).toContain(
        'l0_electrochemistry_and_biology'
      );
      expect(
        diagnosis.insensitivityFactors.some((f) => f.id === 'l0_material_biology_independent')
      ).toBe(true);
    });
  });

  describe('4. Matched-condition material / catalyst comparison (pure & Web Worker protocol)', () => {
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
        config: AIR_CATHODE_MFC_PRESET,
        requestId: 1,
      });
      posted.length = 0;
    });

    const lastByType = <T extends WorkerMessage['type']>(
      type: T
    ): Extract<WorkerMessage, { type: T }> | undefined => {
      for (let i = posted.length - 1; i >= 0; i--) {
        const m = posted[i];
        if (m.type === type) return m as Extract<WorkerMessage, { type: T }>;
      }
      return undefined;
    };

    it('returns matched-condition A/B half-cell, Tafel, fixed-load & P_max results via worker for Air-Cathode and H-Cell', () => {
      // 1. Air-Cathode: Pt/C (active) vs Plain Carbon (compare B) under identical conditions
      dispatch({
        type: 'runMatchedMaterialCompare',
        kind: 'cathode',
        compareMaterialId: 'plain-carbon',
        requestId: 10,
      });
      const airCatMsg = lastByType('matchedMaterialCompareResult');
      expect(airCatMsg).toBeDefined();
      expect(airCatMsg!.requestId).toBe(10);
      const res = airCatMsg!.result;
      expect(res.kind).toBe('cathode');
      expect(res.sideA.materialId).toBe('pt-c');
      expect(res.sideB.materialId).toBe('plain-carbon');
      expect(res.sideA.polarization.length).toBe(49);
      expect(res.sideB.polarization.length).toBe(49);
      // Identical frozen reference conditions preserved
      expect(res.sideB.config.externalResistanceOhm).toBe(res.sideA.config.externalResistanceOhm);
      expect(res.sideB.config.anodeMaterialId).toBe(res.sideA.config.anodeMaterialId);
      expect(res.sideB.config.gdlId).toBe(res.sideA.config.gdlId);
      expect(res.sideB.config.temperatureK).toBe(res.sideA.config.temperatureK);
      // Pt/C beats bare plain carbon on both fixed-load and P_max
      expect(res.deltaFixedLoadPowerMWpm2).toBeLessThan(0);
      expect(res.deltaPeakPowerMWpm2).toBeLessThan(0);
      expect(res.sideA.polarizationAnalysis.cathodeTafel.available).toBe(true);
      expect(res.sideB.polarizationAnalysis.cathodeTafel.available).toBe(true);
      expect(res.sideB.polarizationAnalysis.cathodeTafel.tafelSlopeMvPerDec!).toBeGreaterThan(
        res.sideA.polarizationAnalysis.cathodeTafel.tafelSlopeMvPerDec!
      );

      // 2. Air-Cathode anode compare: graphite-brush (active) vs graphite-plate
      posted.length = 0;
      dispatch({
        type: 'runMatchedMaterialCompare',
        kind: 'anode',
        compareMaterialId: 'graphite-plate',
        requestId: 11,
      });
      const airAnodeMsg = lastByType('matchedMaterialCompareResult');
      expect(airAnodeMsg).toBeDefined();
      expect(airAnodeMsg!.result.sideA.materialId).toBe('graphite-brush');
      expect(airAnodeMsg!.result.sideB.materialId).toBe('graphite-plate');
      expect(airAnodeMsg!.result.deltaPeakPowerMWpm2).toBeLessThan(0);

      // 3. Switch liveConfig to Dual-Chamber H-Cell and compare Pt/C vs MnO2 under identical H-Cell conditions
      posted.length = 0;
      dispatch({ type: 'setLiveConfig', config: DUAL_CHAMBER_HCELL_PRESET, requestId: 12 });
      const refHcell = lastByType('referenceResult')?.reference;
      expect(refHcell?.limitingDiagnosis).toBeDefined();
      expect(refHcell?.polarizationAnalysis.cathodeTafel.available).toBe(true);

      posted.length = 0;
      dispatch({
        type: 'runMatchedMaterialCompare',
        kind: 'cathode',
        compareMaterialId: 'mno2',
        requestId: 13,
      });
      const hcellCatMsg = lastByType('matchedMaterialCompareResult');
      expect(hcellCatMsg).toBeDefined();
      expect(hcellCatMsg!.result.sideA.config.topology).toBe('dual-chamber-hcell');
      expect(hcellCatMsg!.result.sideB.config.topology).toBe('dual-chamber-hcell');
      expect(hcellCatMsg!.result.sideB.catalystLoadingMgPerCm2).toBe(3.0);
      expect(hcellCatMsg!.result.sideB.config.membraneMaterialId).toBe('nafion-117');
      expect(hcellCatMsg!.result.deltaPeakPowerMWpm2).toBeLessThan(0);

      // 4. Unknown material ID emits clean error without crashing worker
      posted.length = 0;
      dispatch({
        type: 'runMatchedMaterialCompare',
        kind: 'cathode',
        compareMaterialId: 'unobtainium-catalyst',
        requestId: 14,
      });
      expect(lastByType('error')?.requestId).toBe(14);
      expect(lastByType('error')?.message).toContain('Unknown comparison cathodeMaterialId');
    });

    it('produces exact zero deltas when comparing a material against itself', () => {
      const selfCmp = computeMatchedMaterialComparison(
        AIR_CATHODE_MFC_PRESET,
        'cathode',
        AIR_CATHODE_MFC_PRESET.cathodeMaterialId
      );
      expect(Math.abs(selfCmp.deltaFixedLoadPowerMWpm2)).toBeLessThan(1e-12);
      expect(Math.abs(selfCmp.deltaPeakPowerMWpm2)).toBeLessThan(1e-12);
      expect(Math.abs(selfCmp.deltaFixedLoadVoltageMv)).toBeLessThan(1e-12);
    });
  });
});
