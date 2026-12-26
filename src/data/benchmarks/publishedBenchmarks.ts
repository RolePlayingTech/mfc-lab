/**
 * Built-in Published Open-Literature Reference Benchmarks & Segregated Synthetic Verification Fixtures.
 *
 * Scientific honesty & provenance policy (AGENTS.md §3, Issue #9):
 * 1. Published literature benchmarks (`PUBLISHED_LITERATURE_BENCHMARKS`) contain ONLY exact
 *    tabulated matched condition series from cited peer-reviewed papers with explicit DOIs,
 *    geometry, area basis, and `provenance: 'published_table_exact'`. Pointwise polarization
 *    curves that were NOT published as raw tables are NEVER fabricated!
 * 2. Synthetic numerical verification fixtures (`SYNTHETIC_VERIFICATION_FIXTURES`) are generated
 *    deterministically from the L1 forward model with seeded Gaussian noise strictly for
 *    verifying CSV parsing, Levenberg-Marquardt convergence, Student-t 95% CIs, Fisher κ_F
 *    identifiability gates, and held-out generalization. They are ALWAYS segregated and tagged
 *    `provenance: 'synthetic_verification_fixture'` — never presented as lab measurements.
 */

import { AIR_CATHODE_MFC_PRESET, getPresetForTopology } from '../presets.ts';
import { sheToAgAgClV } from '../../simulation/constants.ts';
import {
  cloneConfig,
  computeEffectiveElectrolyteConductivitySPerM,
  createDevelopedReferenceState,
  evaluateCircuit,
} from '../../simulation/engine.ts';
import {
  type CsvColumnMapping,
  type ObservationMetadata,
  type ObservationProvenanceKind,
} from '../../simulation/experimentalData.ts';
import type { ModelFidelity, SimulationConfig } from '../../simulation/types.ts';

export interface PublishedBenchmarkConditionRow {
  readonly conditionId: string;
  readonly labelEn: string;
  readonly labelPl: string;
  /** Published maximum power density on stated area basis [mW/m²], null if not reported for this row */
  readonly reportedMaxPowerMWPerM2: number | null;
  readonly reportedMaxPowerSdMWPerM2?: number;
  /** Published volumetric maximum power density [mW/L = W/m³], null if not reported */
  readonly reportedVolumetricPowerWPerM3?: number | null;
  readonly reportedVolumetricPowerSdWPerM3?: number;
  /** Published Coulombic efficiency [%], null if not reported */
  readonly reportedCePct?: number | null;
  /** External load resistance [Ω] at which the study measured fed-batch CE (e.g. 1000 Ω in Cheng et al. 2006) */
  readonly reportedCeLoadOhm?: number;
  /** Published oxygen mass transfer coefficient k_O2 [m/s] (converted from cm/s × 1e-2) */
  readonly reportedKO2MPerS?: number | null;
  readonly reportedKO2SdMPerS?: number;
  /** Exact matched SimulationConfig overrides reproducing the study's reactor & condition */
  readonly configPatch: Partial<SimulationConfig>;
}

export interface PublishedLiteratureBenchmark {
  readonly id: string;
  readonly titleEn: string;
  readonly titlePl: string;
  readonly shortCitation: string;
  readonly fullCitation: string;
  readonly doi: string;
  readonly provenance: 'published_table_exact';
  readonly kind: 'summary_condition_table';
  readonly reactorSummaryEn: string;
  readonly reactorSummaryPl: string;
  readonly areaBasis: 'anode_projected' | 'cathode_projected';
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly volumeM3: number;
  readonly recommendedFidelity: 'L1' | 'L2';
  readonly caveatEn: string;
  readonly caveatPl: string;
  readonly conditions: readonly PublishedBenchmarkConditionRow[];
}

const LOGAN_28ML_BASE_PATCH: Partial<SimulationConfig> = {
  topology: 'air-cathode-mfc',
  membraneMaterialId: 'membraneless',
  anodeVolumeM3: 2.8e-5, // 28 mL cylindrical cube chamber (4 cm length × 7 cm² cross-section)
  anodeAreaM2: 7.0e-4, // 7 cm² projected area
  cathodeAreaM2: 7.0e-4, // 7 cm² projected area
  electrodeSpacingM: 0.04, // 4 cm spacing
  anodeThicknessState: 'wet_uncompressed',
  anodeActiveFaces: 1,
  anodeCollectorGeometry: 'back_plate',
  gapConvention: 'hold_surface_gap_constant',
  deriveInternalResistance: true,
  geometry: { shape: 'cylindrical', widthM: 0.03, heightM: 0.04, depthM: 0.04 },
  temperatureK: 303.15, // 30 °C typical Logan cube air-cathode incubator
  ph: 7.0,
  catholytePh: 7.0,
  electrolyteConductivitySPerM: 0.8,
  conductivityBasis: 'reference_25C',
  flowRateM3PerS: 0,
  initialCodKgPerM3: 1.0,
  influentCodKgPerM3: 1.0,
  cathodeMaterialId: 'pt-c',
  catalystLoadingMgPerCm2: 0.5,
  airSideOxygenMoleFraction: 0.2095,
  airSideRelativeHumidity: 0.5,
  surfaceTreatmentId: 'none',
  microbeId: 'mixed-wastewater-consortium',
};

/**
 * Constructs a strictly deterministic canonical SimulationConfig for a published literature
 * benchmark condition from the topology's clean preset baseline — NEVER inheriting arbitrary
 * live-session overrides, kinetics, humidity, oxygen fraction, OCV, or R_int.
 */
export function createPublishedBenchmarkConditionConfig(
  cond: PublishedBenchmarkConditionRow,
  requestedFidelity: ModelFidelity
): SimulationConfig {
  const topology = cond.configPatch.topology ?? 'air-cathode-mfc';
  const canonicalBase = cloneConfig(getPresetForTopology(topology));
  return {
    ...canonicalBase,
    ...cond.configPatch,
    fidelity:
      requestedFidelity === 'L0'
        ? 'L0'
        : (cond.configPatch.fidelity ?? requestedFidelity),
    geometry: {
      ...canonicalBase.geometry,
      ...(cond.configPatch.geometry ?? {}),
    },
    researchOverrides: undefined,
    membraneThicknessM: cond.configPatch.membraneThicknessM ?? null,
  };
}

/**
 * Verified primary matched literature summary tables (DOI-cited, zero fabricated points).
 */
export const PUBLISHED_LITERATURE_BENCHMARKS: readonly PublishedLiteratureBenchmark[] = [
  {
    id: 'cheng2006_ptfe_dl',
    titleEn: 'Cheng, Liu & Logan (2006) — Air-Cathode PTFE Diffusion Layers (0–8 DL)',
    titlePl: 'Cheng, Liu i Logan (2006) — Warstwy dyfuzyjne PTFE katody powietrznej (0–8 DL)',
    shortCitation: 'Cheng, Liu & Logan (2006), Electrochem. Commun. 8:489–494',
    fullCitation:
      'Cheng, S., Liu, H., & Logan, B. E. (2006). Increased performance of single-chamber microbial fuel cells using an improved cathode structure. Electrochemistry Communications, 8(3), 489–494.',
    doi: '10.1016/j.elecom.2006.01.010',
    provenance: 'published_table_exact',
    kind: 'summary_condition_table',
    reactorSummaryEn: '28 mL single-chamber air-cathode, 7 cm² projected area, 4 cm spacing, Pt/C 0.5 mg/cm², glucose',
    reactorSummaryPl: '28 mL jednokomorowy MFC z katodą powietrzną, 7 cm², rozstaw 4 cm, Pt/C 0,5 mg/cm², glukoza',
    areaBasis: 'cathode_projected',
    anodeAreaM2: 7.0e-4,
    cathodeAreaM2: 7.0e-4,
    volumeM3: 2.8e-5,
    recommendedFidelity: 'L1',
    caveatEn:
      'Tabulated matched condition summary (k_O2, P_max, CE) for trend & envelope benchmarking only; pointwise polarization raw CSV was not tabulated in the source paper.',
    caveatPl:
      'Zestawienie tabelaryczne dopasowanych warunków (k_O2, P_max, CE) wyłącznie do weryfikacji trendu i zakresu; artykuł źródłowy nie publikował surowych punktów krzywej I–V w CSV.',
    conditions: [
      {
        conditionId: 'ptfe_0dl',
        labelEn: '0 PTFE layers (bare carbon cloth + Pt/C)',
        labelPl: '0 warstw PTFE (goła tkanina + Pt/C)',
        reportedMaxPowerMWPerM2: 538,
        reportedCePct: 19.1,
        reportedCeLoadOhm: 1000,
        reportedKO2MPerS: 3.3e-5,
        reportedKO2SdMPerS: 0.5e-5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          anodeMaterialId: 'carbon-cloth',
          anodeThicknessM: 0.00035,
          substrateType: 'glucose',
          gdlId: 'ptfe-0dl',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'ptfe_2dl',
        labelEn: '2 PTFE diffusion layers',
        labelPl: '2 warstwy dyfuzyjne PTFE',
        reportedMaxPowerMWPerM2: null,
        reportedCePct: null,
        reportedCeLoadOhm: 1000,
        reportedKO2MPerS: 2.9e-5,
        reportedKO2SdMPerS: 0.3e-5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          anodeMaterialId: 'carbon-cloth',
          anodeThicknessM: 0.00035,
          substrateType: 'glucose',
          gdlId: 'ptfe-2dl',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'ptfe_4dl',
        labelEn: '4 PTFE diffusion layers (optimal)',
        labelPl: '4 warstwy dyfuzyjne PTFE (optymalne)',
        reportedMaxPowerMWPerM2: 766,
        reportedCePct: 32.0,
        reportedCeLoadOhm: 1000,
        reportedKO2MPerS: 2.3e-5,
        reportedKO2SdMPerS: 0.2e-5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          anodeMaterialId: 'carbon-cloth',
          anodeThicknessM: 0.00035,
          substrateType: 'glucose',
          gdlId: 'ptfe-4dl',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'ptfe_6dl',
        labelEn: '6 PTFE diffusion layers',
        labelPl: '6 warstw dyfuzyjnych PTFE',
        reportedMaxPowerMWPerM2: null,
        reportedCePct: null,
        reportedCeLoadOhm: 1000,
        reportedKO2MPerS: 1.5e-5,
        reportedKO2SdMPerS: 0.1e-5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          anodeMaterialId: 'carbon-cloth',
          anodeThicknessM: 0.00035,
          substrateType: 'glucose',
          gdlId: 'ptfe-6dl',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'ptfe_8dl',
        labelEn: '8 PTFE diffusion layers',
        labelPl: '8 warstw dyfuzyjnych PTFE',
        reportedMaxPowerMWPerM2: null,
        reportedCePct: null,
        reportedCeLoadOhm: 1000,
        reportedKO2MPerS: 0.6e-5,
        reportedKO2SdMPerS: 0.1e-5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          anodeMaterialId: 'carbon-cloth',
          anodeThicknessM: 0.00035,
          substrateType: 'glucose',
          gdlId: 'ptfe-8dl',
          cathodeAssemblyPresetId: null,
        },
      },
    ],
  },
  {
    id: 'liu2004_pem_vs_membraneless',
    titleEn: 'Liu & Logan (2004) — PEM vs Membraneless & Glucose vs Wastewater',
    titlePl: 'Liu i Logan (2004) — PEM vs bezmembranowy oraz glukoza vs ścieki',
    shortCitation: 'Liu & Logan (2004), Environ. Sci. Technol. 38:4040–4046',
    fullCitation:
      'Liu, H., & Logan, B. E. (2004). Electricity generation using an air-cathode single chamber microbial fuel cell in the presence and absence of a proton exchange membrane. Environmental Science & Technology, 38(14), 4040–4046.',
    doi: '10.1021/es0499344',
    provenance: 'published_table_exact',
    kind: 'summary_condition_table',
    reactorSummaryEn: '28 mL single-chamber air-cathode, 7 cm² carbon paper anode, Pt/C cathode, 2×2 matched factorial',
    reactorSummaryPl: '28 mL jednokomorowy MFC, anoda z papieru węglowego 7 cm², katoda Pt/C, układ czynnikowy 2×2',
    areaBasis: 'anode_projected',
    anodeAreaM2: 7.0e-4,
    cathodeAreaM2: 7.0e-4,
    volumeM3: 2.8e-5,
    recommendedFidelity: 'L1',
    caveatEn:
      'Exact tabulated 2×2 maxima ± SD in both mW/m² and mW/L (validating 28 mL / 7 cm² = 4 cm normalization). Figures 2–3 are not digitized here.',
    caveatPl:
      'Dokładne tabelaryczne maksima 2×2 ± SD w mW/m² i mW/L (weryfikacja normalizacji 28 mL / 7 cm² = 4 cm). Wykresy z rys. 2–3 nie były digitalizowane.',
    conditions: [
      {
        conditionId: 'glucose_membraneless',
        labelEn: 'Glucose · Membraneless Air-Cathode',
        labelPl: 'Glukoza · Bezmembranowa katoda powietrzna',
        reportedMaxPowerMWPerM2: 494,
        reportedMaxPowerSdMWPerM2: 21,
        reportedVolumetricPowerWPerM3: 12.5,
        reportedVolumetricPowerSdWPerM3: 0.5,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          topology: 'air-cathode-mfc',
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          membraneMaterialId: 'membraneless',
          gdlId: 'ptfe-0dl',
          substrateType: 'glucose',
          initialCodKgPerM3: 0.6,
          influentCodKgPerM3: 0.6,
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'glucose_pem',
        labelEn: 'Glucose · With Nafion PEM',
        labelPl: 'Glukoza · Z membraną Nafion PEM',
        reportedMaxPowerMWPerM2: 262,
        reportedMaxPowerSdMWPerM2: 10,
        reportedVolumetricPowerWPerM3: 6.6,
        reportedVolumetricPowerSdWPerM3: 0.3,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          topology: 'air-cathode-mfc',
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          membraneMaterialId: 'nafion-117',
          gdlId: 'ptfe-0dl',
          substrateType: 'glucose',
          initialCodKgPerM3: 0.6,
          influentCodKgPerM3: 0.6,
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'wastewater_membraneless',
        labelEn: 'Wastewater · Membraneless Air-Cathode',
        labelPl: 'Ścieki · Bezmembranowa katoda powietrzna',
        reportedMaxPowerMWPerM2: 146,
        reportedMaxPowerSdMWPerM2: 8,
        reportedVolumetricPowerWPerM3: 3.7,
        reportedVolumetricPowerSdWPerM3: 0.2,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          topology: 'air-cathode-mfc',
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          membraneMaterialId: 'membraneless',
          gdlId: 'ptfe-0dl',
          substrateType: 'wastewater',
          initialCodKgPerM3: 0.25,
          influentCodKgPerM3: 0.25,
          electrolyteConductivitySPerM: 0.15,
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'wastewater_pem',
        labelEn: 'Wastewater · With Nafion PEM',
        labelPl: 'Ścieki · Z membraną Nafion PEM',
        reportedMaxPowerMWPerM2: 28,
        reportedMaxPowerSdMWPerM2: 3,
        reportedVolumetricPowerWPerM3: 0.7,
        reportedVolumetricPowerSdWPerM3: 0.1,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          topology: 'air-cathode-mfc',
          anodeMaterialId: 'carbon-paper',
          anodeThicknessM: 0.00019,
          membraneMaterialId: 'nafion-117',
          gdlId: 'ptfe-0dl',
          substrateType: 'wastewater',
          initialCodKgPerM3: 0.25,
          influentCodKgPerM3: 0.25,
          electrolyteConductivitySPerM: 0.15,
          cathodeAssemblyPresetId: null,
        },
      },
    ],
  },
  {
    id: 'ahn2013_anode_thickness',
    titleEn: 'Ahn & Logan (2013) — Carbon Felt Anode Thickness (0.32–1.27 cm)',
    titlePl: 'Ahn i Logan (2013) — Grubość anody z filcu węglowego (0,32–1,27 cm)',
    shortCitation: 'Ahn & Logan (2013), Energy & Fuels 27:271–276',
    fullCitation:
      'Ahn, Y., & Logan, B. E. (2013). Altering anode thickness to improve power production in microbial fuel cells with different electrode distances. Energy & Fuels, 27(1), 271–276.',
    doi: '10.1021/ef3015553',
    provenance: 'published_table_exact',
    kind: 'summary_condition_table',
    reactorSummaryEn: '28 mL single-chamber air-cathode, 7 cm² carbon felt anodes at 4 cm spacing vs SEA (~0.2 cm)',
    reactorSummaryPl: '28 mL jednokomorowy MFC, anody z filcu węglowego 7 cm² przy rozstawie 4 cm vs SEA (~0,2 cm)',
    areaBasis: 'anode_projected',
    anodeAreaM2: 7.0e-4,
    cathodeAreaM2: 7.0e-4,
    volumeM3: 2.8e-5,
    recommendedFidelity: 'L2',
    caveatEn:
      'Anode thickness affects electrochemistry ONLY in L2 (1D porous-anode FVM); L1 treats thickness strictly as geometry-only. Matched summary maxima only.',
    caveatPl:
      'Grubość anody wpływa na elektrochemię WYŁĄCZNIE w L2 (1D FVM porowatej anody); L1 traktuje ją czysto geometrycznie. Zestawienie maksimów mocy.',
    conditions: [
      {
        conditionId: 'felt_3_2mm_4cm',
        labelEn: 'Carbon felt 3.2 mm (0.32 cm) · 4 cm spacing',
        labelPl: 'Filc węglowy 3,2 mm (0,32 cm) · rozstaw 4 cm',
        reportedMaxPowerMWPerM2: 604,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.0032,
          electrodeSpacingM: 0.04,
          gapConvention: 'fixed_chamber_depth',
          gdlId: 'ptfe-4dl',
          substrateType: 'acetate',
          microbeId: 'mixed-wastewater-consortium',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'felt_6_4mm_4cm',
        labelEn: 'Carbon felt 6.4 mm (0.64 cm) · 4 cm spacing',
        labelPl: 'Filc węglowy 6,4 mm (0,64 cm) · rozstaw 4 cm',
        reportedMaxPowerMWPerM2: 764,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.0064,
          electrodeSpacingM: 0.04,
          gapConvention: 'fixed_chamber_depth',
          gdlId: 'ptfe-4dl',
          substrateType: 'acetate',
          microbeId: 'mixed-wastewater-consortium',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'felt_12_7mm_4cm',
        labelEn: 'Carbon felt 12.7 mm (1.27 cm) · 4 cm spacing',
        labelPl: 'Filc węglowy 12,7 mm (1,27 cm) · rozstaw 4 cm',
        reportedMaxPowerMWPerM2: 1048,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.0127,
          electrodeSpacingM: 0.04,
          gapConvention: 'fixed_chamber_depth',
          gdlId: 'ptfe-4dl',
          substrateType: 'acetate',
          microbeId: 'mixed-wastewater-consortium',
          cathodeAssemblyPresetId: null,
        },
      },
      {
        conditionId: 'felt_6_4mm_sea',
        labelEn: 'Carbon felt 6.4 mm · SEA (~0.2 cm gap)',
        labelPl: 'Filc węglowy 6,4 mm · SEA (szczelina ~0,2 cm)',
        reportedMaxPowerMWPerM2: 689,
        configPatch: {
          ...LOGAN_28ML_BASE_PATCH,
          fidelity: 'L2',
          anodeMaterialId: 'carbon-felt',
          anodeThicknessM: 0.0064,
          electrodeSpacingM: 0.0025,
          gapConvention: 'hold_surface_gap_constant',
          gdlId: 'ptfe-4dl',
          substrateType: 'acetate',
          microbeId: 'mixed-wastewater-consortium',
          cathodeAssemblyPresetId: null,
        },
      },
    ],
  },
];

// ============================================================================
// Segregated Deterministic Synthetic Numerical Verification Fixtures
// (NEVER labeled as measured laboratory data!)
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function boxMullerGaussian(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export interface SyntheticFixtureSpec {
  readonly id: string;
  readonly titleEn: string;
  readonly titlePl: string;
  readonly provenance: Extract<ObservationProvenanceKind, 'synthetic_verification_fixture'>;
  readonly seed: number;
  readonly trueParams: {
    readonly log10CathodeI0: number;
    readonly cathodeContactOhm: number;
    readonly cathodeJLimO2Apm2: number;
    readonly log10AnodeI0?: number;
  };
  readonly baseConfig: SimulationConfig;
  readonly metadata: ObservationMetadata;
  readonly mapping: CsvColumnMapping;
  readonly csvText: string;
}

export interface SyntheticGeneratorOptions {
  readonly seed?: number;
  readonly noiseMv?: number;
  readonly includeHalfCell?: boolean;
  readonly includeSecondSpacingCondition?: boolean;
  readonly trueLog10CathodeI0?: number;
  readonly trueCathodeContactOhm?: number;
  readonly trueCathodeJLimO2Apm2?: number;
  readonly trueLog10AnodeI0?: number;
  readonly baseConfig?: SimulationConfig;
}

/**
 * Deterministically generates a seeded synthetic polarization CSV using the ACTUAL L1
 * `evaluateCircuit` engine at known shifted true parameters + Gaussian voltage noise (n = 3 replicates).
 * Strictly tagged `provenance: 'synthetic_verification_fixture'` for optimizer / CI verification.
 */
export function generateSyntheticPolarizationFixture(
  options: SyntheticGeneratorOptions = {}
): SyntheticFixtureSpec {
  const seed = options.seed ?? 20261212;
  const noiseV = (options.noiseMv ?? 4.0) * 1e-3;
  const includeHalfCell = options.includeHalfCell ?? false;
  const includeSecondCondition = options.includeSecondSpacingCondition ?? true;

  const trueLog10CathodeI0 = options.trueLog10CathodeI0 ?? -2.35; // i0_c ≈ 4.467e-3 A/m²
  const trueCathodeContactOhm = options.trueCathodeContactOhm ?? 22.0; // Ω
  const trueCathodeJLimO2Apm2 = options.trueCathodeJLimO2Apm2 ?? 6.2; // A/m²
  const trueLog10AnodeI0 = options.trueLog10AnodeI0 ?? -2.4; // i0_a ≈ 3.98e-3 A/m² (clear ~75 mV anode polarization)

  const baseConfig: SimulationConfig = cloneConfig(
    options.baseConfig ?? {
      ...AIR_CATHODE_MFC_PRESET,
      fidelity: 'L1',
      anodeAreaM2: 0.0025,
      cathodeAreaM2: 0.0025,
      electrodeSpacingM: 0.02,
      anodeMaterialId: 'graphite-brush',
      cathodeMaterialId: 'pt-c',
      catalystLoadingMgPerCm2: 0.5,
      gdlId: 'ptfe-4dl',
      temperatureK: 301.15,
      ph: 7.0,
      catholytePh: 7.0,
      initialCodKgPerM3: 1.5,
      influentCodKgPerM3: 1.5,
      researchOverrides: undefined,
    }
  );

  const trueOverrides = [
    {
      parameterPath: 'cathode.exchangeCurrentDensityApm2',
      overrideValue: Math.pow(10, trueLog10CathodeI0),
      unit: 'A/m²',
      validRange: [1e-6, 1.0] as const,
      status: 'illustrative' as const,
      source: 'Synthetic verification ground truth',
    },
    {
      parameterPath: 'cathode.contactResistanceOhm',
      overrideValue: trueCathodeContactOhm,
      unit: 'Ω',
      validRange: [0, 200] as const,
      status: 'illustrative' as const,
      source: 'Synthetic verification ground truth',
    },
    {
      parameterPath: 'cathode.limitingCurrentDensityApm2',
      overrideValue: trueCathodeJLimO2Apm2,
      unit: 'A/m²',
      validRange: [0.1, 50.0] as const,
      status: 'illustrative' as const,
      source: 'Synthetic verification ground truth',
    },
    ...(includeHalfCell
      ? [
          {
            parameterPath: 'anode.exchangeCurrentDensityApm2',
            overrideValue: Math.pow(10, trueLog10AnodeI0),
            unit: 'A/m²',
            validRange: [1e-6, 10.0] as const,
            status: 'illustrative' as const,
            source: 'Synthetic verification ground truth',
          },
        ]
      : []),
  ];

  // Loads spanning activation (OCV, 2000 Ω), ohmic (200..40 Ω), and high-j O2 transport knee (20..3 Ω)
  const loads: readonly number[] = [
    Number.POSITIVE_INFINITY,
    2000,
    800,
    400,
    220,
    130,
    80,
    50,
    30,
    18,
    10,
    5,
    2.5,
  ];
  const spacingsCm = includeSecondCondition ? [2.0, 4.0] : [2.0];
  const rng = mulberry32(seed);

  const header = includeHalfCell
    ? 'condition,replicate,spacing_cm,R_ext_ohm,V_mV,I_mA,P_mW_m2,E_an_AgAgCl_V,E_cat_AgAgCl_V'
    : 'condition,replicate,spacing_cm,R_ext_ohm,V_mV,I_mA,P_mW_m2';
  const lines = [header];

  for (const spCm of spacingsCm) {
    const condCfg: SimulationConfig = {
      ...cloneConfig(baseConfig),
      electrodeSpacingM: spCm * 1e-2,
      researchOverrides: trueOverrides,
    };
    const refState = createDevelopedReferenceState(condCfg);
    const condLabel = `spacing_${spCm.toFixed(0)}cm`;

    for (const rExt of loads) {
      const evalCfg: SimulationConfig = { ...condCfg, externalResistanceOhm: rExt };
      const out = evaluateCircuit(refState, evalCfg);
      const rToken = Number.isFinite(rExt) ? String(rExt) : 'OCV';

      for (let rep = 1; rep <= 3; rep++) {
        const noisyV = Math.max(0.001, out.voltageV + noiseV * boxMullerGaussian(rng));
        const noisyI = Number.isFinite(rExt) ? noisyV / rExt : 0;
        const pMwPerM2 = ((noisyV * noisyI) / baseConfig.anodeAreaM2) * 1000;

        if (includeHalfCell) {
          const eAnAg =
            sheToAgAgClV(out.anodeOperatingPotentialSheV, condCfg.temperatureK) +
            0.5 * noiseV * boxMullerGaussian(rng);
          const eCatAg =
            sheToAgAgClV(out.cathodeOperatingPotentialSheV, condCfg.temperatureK) +
            0.5 * noiseV * boxMullerGaussian(rng);
          lines.push(
            `${condLabel},R${rep},${spCm.toFixed(1)},${rToken},${(noisyV * 1000).toFixed(2)},${(noisyI * 1000).toFixed(4)},${pMwPerM2.toFixed(2)},${eAnAg.toFixed(4)},${eCatAg.toFixed(4)}`
          );
        } else {
          lines.push(
            `${condLabel},R${rep},${spCm.toFixed(1)},${rToken},${(noisyV * 1000).toFixed(2)},${(noisyI * 1000).toFixed(4)},${pMwPerM2.toFixed(2)}`
          );
        }
      }
    }
  }

  const metadata: ObservationMetadata = {
    datasetId: includeHalfCell ? `synthetic_tier1b_${seed}` : `synthetic_tier1a_${seed}`,
    schemaVersion: 1,
    title: includeHalfCell
      ? `Synthetic Verification Fixture — Tier 1B Half-Cell (seed ${seed}, NOT lab data)`
      : `Synthetic Verification Fixture — Tier 1A Multi-Spacing (seed ${seed}, NOT lab data)`,
    kind: 'polarization',
    provenance: 'synthetic_verification_fixture',
    privacyScope: 'public_open_license',
    topology: baseConfig.topology,
    areaBasis: 'anode_projected',
    anodeAreaM2: baseConfig.anodeAreaM2,
    cathodeAreaM2: baseConfig.cathodeAreaM2,
    volumeM3: baseConfig.anodeVolumeM3,
    referenceElectrode: includeHalfCell ? 'Ag_AgCl_sat_KCl' : 'none',
    temperatureK: baseConfig.temperatureK,
    ph: baseConfig.ph,
    conductivitySpm: computeEffectiveElectrolyteConductivitySPerM(baseConfig),
    electrodeSpacingM: baseConfig.electrodeSpacingM,
    substrateName: baseConfig.substrateType,
    initialCodKgPerM3: baseConfig.initialCodKgPerM3,
    stabilizationProtocol: 'Synthetic quasi-steady forward L1 evaluation (n=3 Gaussian noise)',
    sweepDirection: 'high_to_low_R',
    notes:
      'Generated deterministically from L1 evaluateCircuit for numerical optimizer & CI verification only — NOT measured experimental data.',
  };

  const mapping: CsvColumnMapping = {
    delimiter: ',',
    conditionColumn: 'condition',
    replicateColumn: 'replicate',
    spacingColumn: 'spacing_cm',
    spacingUnit: 'cm',
    resistanceColumn: 'R_ext_ohm',
    resistanceUnit: 'ohm',
    voltageColumn: 'V_mV',
    voltageUnit: 'mV',
    currentColumn: 'I_mA',
    currentUnit: 'mA',
    powerColumn: 'P_mW_m2',
    powerUnit: 'mW/m2',
    ...(includeHalfCell
      ? {
          anodePotentialColumn: 'E_an_AgAgCl_V',
          cathodePotentialColumn: 'E_cat_AgAgCl_V',
          halfCellVoltageUnit: 'V' as const,
        }
      : {}),
  };

  return {
    id: includeHalfCell ? 'synthetic_tier1b_halfcell' : 'synthetic_tier1a_multicond',
    titleEn: includeHalfCell
      ? 'Synthetic Verification: Tier 1B Half-Cell (Ag/AgCl, NOT lab data)'
      : 'Synthetic Verification: Tier 1A Polarization (2 cm + 4 cm, NOT lab data)',
    titlePl: includeHalfCell
      ? 'Weryfikacja syntetyczna: Poziom 1B półogniwa (Ag/AgCl, NIE dane lab.)'
      : 'Weryfikacja syntetyczna: Poziom 1A polaryzacja (2 cm + 4 cm, NIE dane lab.)',
    provenance: 'synthetic_verification_fixture',
    seed,
    trueParams: {
      log10CathodeI0: trueLog10CathodeI0,
      cathodeContactOhm: trueCathodeContactOhm,
      cathodeJLimO2Apm2: trueCathodeJLimO2Apm2,
      ...(includeHalfCell ? { log10AnodeI0: trueLog10AnodeI0 } : {}),
    },
    baseConfig,
    metadata,
    mapping,
    csvText: lines.join('\n'),
  };
}

let cachedSyntheticFixtures: readonly SyntheticFixtureSpec[] | null = null;

export function getSyntheticVerificationFixtures(): readonly SyntheticFixtureSpec[] {
  if (!cachedSyntheticFixtures) {
    cachedSyntheticFixtures = [
      generateSyntheticPolarizationFixture({
        seed: 20261212,
        noiseMv: 4.0,
        includeHalfCell: false,
        includeSecondSpacingCondition: true,
      }),
      generateSyntheticPolarizationFixture({
        seed: 20261219,
        noiseMv: 4.0,
        includeHalfCell: true,
        includeSecondSpacingCondition: false,
      }),
    ];
  }
  return cachedSyntheticFixtures;
}

export function getPublishedBenchmarkById(id: string): PublishedLiteratureBenchmark | undefined {
  return PUBLISHED_LITERATURE_BENCHMARKS.find((b) => b.id === id);
}
