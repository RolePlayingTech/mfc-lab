import {
  PUBLISHED_LITERATURE_BENCHMARKS,
  type PublishedLiteratureBenchmark,
} from '../../data/benchmarks/publishedBenchmarks.ts';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../data/presets.ts';
import { diagnoseLimitingMechanism } from '../../simulation/analytics.ts';
import {
  evaluatePublishedLiteratureBenchmark,
  type PublishedBenchmarkEvaluation,
} from '../../simulation/calibration.ts';
import {
  buildSnapshot,
  cloneConfig,
  computeCathodeO2Transport,
  computeOhmicBreakdown,
  createDevelopedReferenceState,
  resolveMembraneSeparator,
} from '../../simulation/engine.ts';
import type { SimulationConfig, SimulationSnapshot } from '../../simulation/types.ts';

export interface WorkedExampleComputation {
  readonly id: string;
  readonly titleEn: string;
  readonly titlePl: string;
  readonly summaryEn: string;
  readonly summaryPl: string;
  readonly config: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly eAnEqSheV: number;
  readonly eCatEqSheV: number;
  readonly eRevV: number;
  readonly rTotalOhmicOhm: number;
  readonly rElectrolyteOhm: number;
  readonly rMembraneOhm: number;
  readonly rElectrodesOhm: number;
  readonly rContactsOhm: number;
  readonly jLimO2Apm2: number;
  readonly separatorThicknessM: number | null;
  readonly separatorAsrOhmM2: number;
  readonly separatorKO2MPerS: number | null;
  readonly primaryLimitingRegime: string;
  readonly powerIdentityResidualW: number;
  readonly voltageResidualV: number;
  readonly cePlusYieldSum: number;
}

export interface LiveBenchmarkBundleEntry {
  readonly benchmark: PublishedLiteratureBenchmark;
  readonly evaluation: PublishedBenchmarkEvaluation;
}

export interface LiveDocsWorkedBundle {
  readonly examples: readonly WorkedExampleComputation[];
  readonly benchmarks: readonly LiveBenchmarkBundleEntry[];
}

function buildWorkedCase(params: {
  id: string;
  titleEn: string;
  titlePl: string;
  summaryEn: string;
  summaryPl: string;
  config: SimulationConfig;
}): WorkedExampleComputation {
  const cfg = cloneConfig(params.config);
  const state = createDevelopedReferenceState(cfg);
  const snapshot = buildSnapshot(state, cfg, 'reference');
  const outputs = snapshot.outputs;
  const ohmic = computeOhmicBreakdown(cfg);
  const o2 = computeCathodeO2Transport(cfg);
  const sep = resolveMembraneSeparator(cfg);
  const diagnosis = diagnoseLimitingMechanism(cfg, state, snapshot);

  const powerIdentityResidualW = Math.abs(
    outputs.powerW - outputs.voltageV * outputs.currentA
  );

  return {
    id: params.id,
    titleEn: params.titleEn,
    titlePl: params.titlePl,
    summaryEn: params.summaryEn,
    summaryPl: params.summaryPl,
    config: cfg,
    snapshot,
    eAnEqSheV: outputs.anodeEquilibriumPotentialSheV,
    eCatEqSheV: outputs.cathodeEquilibriumPotentialSheV,
    eRevV: outputs.reversibleVoltageV,
    rTotalOhmicOhm: outputs.effectiveInternalResistanceOhm,
    rElectrolyteOhm: ohmic.electrolyteOhm,
    rMembraneOhm: ohmic.membraneOhm,
    rElectrodesOhm: ohmic.electrodesOhm,
    rContactsOhm: ohmic.contactsOhm,
    jLimO2Apm2: cfg.fidelity === 'L0' ? 0 : o2.jLimO2Apm2,
    separatorThicknessM: sep.effectiveThicknessM,
    separatorAsrOhmM2: sep.asr25COhmM2,
    separatorKO2MPerS: sep.oxygenTransferMPerS,
    primaryLimitingRegime: diagnosis.primaryMechanism,
    powerIdentityResidualW,
    voltageResidualV: outputs.lossBreakdown.voltageBalanceResidualV,
    cePlusYieldSum: outputs.instantaneousCe + outputs.instantaneousYieldFraction,
  };
}

let cachedBundle: LiveDocsWorkedBundle | null = null;

/**
 * Returns the memoized worked-example bundle if already computed during this session,
 * or `null` on cold initial render so first paint is never blocked by synchronous FVM solves.
 */
export function peekCachedDocsWorkedBundle(): LiveDocsWorkedBundle | null {
  return cachedBundle;
}

/**
 * Clears the session cache (strictly for deterministic cold-entry unit tests).
 */
export function resetDocsWorkedBundleCacheForTests(): void {
  cachedBundle = null;
}

/**
 * Deterministically computes all worked examples and published literature
 * benchmark evaluations directly from the live simulation engine.
 * Memoized once per session since all inputs are immutable built-in presets.
 */
export function getLiveDocsWorkedBundle(): LiveDocsWorkedBundle {
  if (cachedBundle) return cachedBundle;

  const airL1 = buildWorkedCase({
    id: 'worked-air-l1',
    titleEn: 'Worked Example A · Default Air-Cathode MFC (L1 Developed-Biofilm Reference)',
    titlePl:
      'Przykład obliczeniowy A · Domyślne MFC z katodą powietrzną (L1 referencja rozwiniętego biofilmu)',
    summaryEn:
      'Flagship single-chamber membraneless preset: graphite brush + heat-450, Pt/C 0.5 mg/cm², PTFE 4-DL GDL, Geobacter sulfurreducens PCA on 1.0 g COD/L acetate, 28 °C, pH 7.0, R_ext = 150 Ω, A_a = A_c = 25 cm², d = 2 cm.',
    summaryPl:
      'Domyślny reaktor jednokomorowy bez membrany: szczotka grafitowa + obróbka 450 °C, Pt/C 0,5 mg/cm², GDL PTFE 4-DL, Geobacter sulfurreducens PCA na 1,0 g ChZT/L octanu, 28 °C, pH 7,0, R_ext = 150 Ω, A_a = A_c = 25 cm², d = 2 cm.',
    config: AIR_CATHODE_MFC_PRESET,
  });

  const airL2Felt = buildWorkedCase({
    id: 'worked-air-l2',
    titleEn: 'Worked Example B · Air-Cathode 1D Porous Anode FVM (L2 Carbon Felt 6.4 mm, N = 40)',
    titlePl:
      'Przykład obliczeniowy B · Porowata anoda 1D FVM w MFC z katodą powietrzną (L2 filc węglowy 6,4 mm, N = 40)',
    summaryEn:
      'Same single-chamber reactor switched to L2 (1D 40-node FVM) with carbon-felt anode (6.4 mm wet uncompressed, back-plate collector, 1 active face) illustrating Δφ_s, Δφ_l, anoxic fraction, and FVM conservation residuals.',
    summaryPl:
      'Ten sam reaktor przełączony na L2 (40-węzłowe FVM 1D) z anodą z filcu węglowego (6,4 mm mokry nieskompresowany, kolektor tylny, 1 aktywna strona) ilustrujący Spadek w matrycy Δφ_s, Δφ_l, frakcję beztlenową i residua FVM.',
    config: {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L2',
      anodeMaterialId: 'carbon-felt',
      anodeThicknessM: 0.0064,
      anodeCollectorGeometry: 'back_plate',
      anodeActiveFaces: 1,
    },
  });

  const hcellL1 = buildWorkedCase({
    id: 'worked-hcell-l1',
    titleEn: 'Worked Example C · Dual-Chamber H-Cell with Nafion 117 (L1 Reference)',
    titlePl: 'Przykład obliczeniowy C · Dwukomorowe ogniwo H-Cell z Nafion 117 (L1 referencja)',
    summaryEn:
      'Dual-chamber preset: carbon cloth (fixed 0.35 mm), Pt/C submerged cathode (0.5 mg/cm²), Nafion 117 (183 µm, φ = 0.96), mixed wastewater consortium on 1.0 g COD/L wastewater proxy, 25 °C, pH_a = pH_c = 7.0, d = 4 cm, R_ext = 250 Ω.',
    summaryPl:
      'Preset dwukomorowy: tkanina węglowa (stałe 0,35 mm), katoda zanurzona Pt/C (0,5 mg/cm²), Nafion 117 (183 µm, φ = 0,96), konsorcjum ściekowe na 1,0 g ChZT/L ścieków, 25 °C, pH_a = pH_c = 7,0, d = 4 cm, R_ext = 250 Ω.',
    config: DUAL_CHAMBER_HCELL_PRESET,
  });

  const l0Matched = buildWorkedCase({
    id: 'worked-l0-matched',
    titleEn: 'Worked Example D · L0 Analytic Benchmark at Matched Load (R_ext = R_int = 25 Ω)',
    titlePl:
      'Przykład obliczeniowy D · Wzorzec analityczny L0 przy dopasowanym obciążeniu (R_ext = R_int = 25 Ω)',
    summaryEn:
      'Closed-form sanity check: E_oc = 0.76 V, R_int = R_ext = 25 Ω, A_a = 25 cm² → exact theoretical I = 15.2 mA, V = 380 mV, P = 5.776 mW, p_a = 2310.4 mW/m² with zero biological or material coupling.',
    summaryPl:
      'Test analityczny: E_oc = 0,76 V, R_int = R_ext = 25 Ω, A_a = 25 cm² → dokładne teoretyczne I = 15,2 mA, V = 380 mV, P = 5,776 mW, p_a = 2310,4 mW/m² bez sprzężenia biologicznego ani materiałowego.',
    config: {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L0',
      openCircuitVoltageV: 0.76,
      internalResistanceOhm: 25,
      externalResistanceOhm: 25,
    },
  });

  const benchmarks: LiveBenchmarkBundleEntry[] = PUBLISHED_LITERATURE_BENCHMARKS.map((study) => {
    const baseCfg =
      study.id === 'ahn2013_anode_thickness'
        ? { ...AIR_CATHODE_MFC_PRESET, fidelity: 'L2' as const }
        : AIR_CATHODE_MFC_PRESET;
    return {
      benchmark: study,
      evaluation: evaluatePublishedLiteratureBenchmark(study, baseCfg),
    };
  });

  cachedBundle = {
    examples: [airL1, airL2Felt, hcellL1, l0Matched],
    benchmarks,
  };
  return cachedBundle;
}
