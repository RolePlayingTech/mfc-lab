import type { Locale } from '../../i18n/types.ts';
import type {
  BatchMatrixCategory,
  Sweep2DMetricId,
  Sweep2DPresetId,
  SweepAxisId,
} from '../../simulation/sweeps.ts';
import type { LimitingRegimeId } from '../../simulation/types.ts';
import type { UncertaintyExclusionReason } from '../../simulation/uncertainty.ts';

export interface SweepsI18nDictionary {
  readonly subTabs: {
    readonly abRuns: string;
    readonly sweeps: string;
    readonly matrix: string;
    readonly uncertainty: string;
    readonly syncDual: string;
  };
  readonly common: {
    readonly run: string;
    readonly running: string;
    readonly cancel: string;
    readonly progressLabel: string;
    readonly exportSvg: string;
    readonly exportCsv: string;
    readonly exportJson: string;
    readonly modeLabel: string;
    readonly toolsTablistAria: string;
    readonly referenceMode: string;
    readonly dynamicMode: string;
    readonly horizonDays: string;
    readonly inoculum: string;
    readonly linearSpacing: string;
    readonly logSpacing: string;
    readonly elapsedPrefix: string;
    readonly workerOffloadedTag: string;
    readonly dataTableSummary: string;
    readonly pinnedTag: string;
    readonly unpinSelection: string;
    readonly invalidBoundsEmpty: string;
    readonly invalidBoundsOrder: string;
    readonly invalidBoundsLog: string;
    readonly invalidBoundsDomain: string;
    readonly axisUnavailableSeparator: string;
    readonly axisUnavailableAnode: string;
  };
  readonly params: Readonly<Record<SweepAxisId, string>>;
  readonly metrics2D: Readonly<Record<Sweep2DMetricId, string>>;
  readonly presets2D: Readonly<Record<Sweep2DPresetId, string>>;
  readonly limitingRegimes: Readonly<Record<LimitingRegimeId, string>>;
  readonly sweep1d: {
    readonly title: string;
    readonly subtitle: string;
    readonly parameterLabel: string;
    readonly minLabel: string;
    readonly maxLabel: string;
    readonly stepsLabel: string;
    readonly spacingLabel: string;
    readonly includePeakLabel: string;
    readonly fixedPowerLegend: string;
    readonly peakPowerLegend: string;
    readonly optimalFixedSummary: string;
    readonly optimalPeakSummary: string;
    readonly hoverHint: string;
    readonly emptyPrompt: string;
  };
  readonly sweep2d: {
    readonly title: string;
    readonly subtitle: string;
    readonly presetsLabel: string;
    readonly xAxisLabel: string;
    readonly yAxisLabel: string;
    readonly metricLabel: string;
    readonly gridSizeLabel: string;
    readonly colormapLabel: string;
    readonly globalOptimum: string;
    readonly selectedCellTag: string;
    readonly l2RecommendedNote: string;
    readonly hoverCellHint: string;
  };
  readonly matrix: {
    readonly title: string;
    readonly subtitle: string;
    readonly categoryLabel: string;
    readonly categories: Readonly<Record<BatchMatrixCategory, string>>;
    readonly candidatesLabel: string;
    readonly selectRangeHint: string;
    readonly includeDynamicLabel: string;
    readonly sortByLabel: string;
    readonly sortFixedPower: string;
    readonly sortPeakPower: string;
    readonly sortCe: string;
    readonly sortOhmic: string;
    readonly sortEnergy: string;
    readonly heldConstantTitle: string;
    readonly controlledNoticeGeneral: string;
    readonly controlledNoticeCathode: string;
    readonly strippedOverridesNotice: string;
    readonly customAnodesTag: string;
    readonly candidatesCountSuffix: string;
    readonly chartAriaLabel: string;
    readonly zeroHiddenDiffBadge: string;
    readonly candidateCol: string;
    readonly fixedPowerCol: string;
    readonly peakPowerCol: string;
    readonly rOptCol: string;
    readonly voltageCol: string;
    readonly ceCol: string;
    readonly ohmicCol: string;
    readonly limitCol: string;
    readonly energyCol: string;
    readonly codRemovalCol: string;
    readonly stabCol: string;
  };
  readonly uncertainty: {
    readonly title: string;
    readonly subtitle: string;
    readonly samplesLabel: string;
    readonly seedLabel: string;
    readonly includeRibbonLabel: string;
    readonly l0UnavailableNote: string;
    readonly noRangesNote: string;
    readonly ribbonTitle: string;
    readonly spearmanTitle: string;
    readonly spearmanSubtitle: string;
    readonly sampledAuditTitle: string;
    readonly excludedAuditTitle: string;
    readonly kpiPowerLabel: string;
    readonly kpiPeakPowerLabel: string;
    readonly kpiVoltageLabel: string;
    readonly kpiCeLabel: string;
    readonly kpiOhmicLabel: string;
    readonly baselineTag: string;
    readonly baselineShort: string;
    readonly seedShort: string;
    readonly spearmanAriaLabel: string;
    readonly medianP50Tag: string;
    readonly bandP10P90Tag: string;
    readonly exclusionReasons: Readonly<Record<UncertaintyExclusionReason, string>>;
  };
  readonly syncDual: {
    readonly title: string;
    readonly subtitle: string;
    readonly caseALabel: string;
    readonly caseBLabel: string;
    readonly sourceCurrentLive: string;
    readonly sourceHCellPreset: string;
    readonly sourceAirPreset: string;
    readonly sourceAltAnode: string;
    readonly sourceAltCathode: string;
    readonly sourceSavedRunPrefix: string;
    readonly swapButton: string;
    readonly scrubDayLabel: string;
    readonly scrubLoadLabel: string;
    readonly deltaSummaryTitle: string;
    readonly sharedScaleNotice: string;
    readonly twinSvgNote: string;
    readonly reactorAriaPrefix: string;
    readonly l2AnoxicShort: string;
    readonly trajectoryAria: string;
    readonly polarizationAria: string;
    readonly timeAxisLegend: string;
    readonly lineLegend: string;
  };
}

export const SWEEPS_I18N: Readonly<Record<Locale, SweepsI18nDictionary>> = {
  en: {
    subTabs: {
      abRuns: 'A/B Runs',
      sweeps: '1D & 2D Sweeps',
      matrix: 'Material Matrix',
      uncertainty: 'Uncertainty',
      syncDual: 'Sync Dual View',
    },
    common: {
      run: 'Run Analysis',
      running: 'Computing…',
      cancel: 'Cancel',
      progressLabel: 'Worker progress',
      exportSvg: 'Export SVG',
      exportCsv: 'Export CSV',
      exportJson: 'Provenance JSON',
      modeLabel: 'Mode',
      toolsTablistAria: 'Research comparison tools',
      referenceMode: 'Reference (65 µm)',
      dynamicMode: 'Dynamic Run',
      horizonDays: 'Horizon',
      inoculum: 'Inoculum',
      linearSpacing: 'Linear',
      logSpacing: 'Log',
      elapsedPrefix: 'Computed in',
      workerOffloadedTag: 'Dedicated Compute Worker',
      dataTableSummary: 'Accessible data table',
      pinnedTag: 'Selected',
      unpinSelection: 'Reset to optimum',
      invalidBoundsEmpty: 'Enter finite numeric Min and Max sweep bounds.',
      invalidBoundsOrder: 'Min bound must be strictly less than Max bound.',
      invalidBoundsLog: 'Logarithmic sweep requires strictly positive bounds (> 0).',
      invalidBoundsDomain: 'Bounds must stay within the valid physical domain ({min}–{max} {unit}).',
      axisUnavailableSeparator:
        'Separator thickness sweep requires a separator with an evidence-backed adjustable thickness domain (e.g. Nafion 117 or Porous Ceramic).',
      axisUnavailableAnode:
        'Anode thickness sweep is unavailable for fixed-thickness sheet/plate anodes (select an adjustable porous anode such as Carbon felt, Graphite brush, or an adjustable custom anode).',
    },
    params: {
      electrodeSpacingM: 'Electrode Spacing',
      anodeThicknessM: 'Anode Thickness (L_a)',
      externalResistanceOhm: 'External Load (R_ext)',
      temperatureK: 'Temperature',
      ph: 'Anolyte / Bulk pH',
      initialCodKgPerM3: 'Feed COD',
      electrolyteConductivitySPerM: 'Conductivity (σ)',
      anodeProjectedAreaM2: 'Anode Area (A_a)',
      cathodeProjectedAreaM2: 'Cathode Area (A_c)',
      membraneThicknessM: 'Separator Thickness',
    },
    metrics2D: {
      powerDensityMWPerM2: 'Fixed-Load P/A_a (mW/m²)',
      peakPowerMWPerM2: 'Peak P_max/A_a (mW/m²)',
      voltageV: 'Cell Voltage (V)',
      cePercent: 'Instantaneous CE (%)',
      ohmicLossMv: 'Ohmic Loss (mV, minimize)',
    },
    presets2D: {
      spacing_x_anode_thickness: 'Spacing × Anode Thickness (L2)',
      temp_x_ph: 'Temperature × pH',
      anode_area_x_cathode_area: 'Anode Area × Cathode Area',
      conductivity_x_load: 'Conductivity × External Load',
    },
    limitingRegimes: {
      open_circuit: 'Open Circuit',
      bio_or_cod_supply_limited: 'Bio / COD Supply',
      cathode_o2_transport_limited: 'Cathode O₂ Transport',
      external_load_dominated: 'External Load',
      ohmic_limited: 'Ohmic Resistance',
      cathode_orr_kinetic_limited: 'Cathode ORR Kinetics',
      anode_activation_or_biofilm_limited: 'Anode Activation',
      anode_porous_transport_limited: 'L2 Porous Transport',
      circuit_internal_resistance_limited: 'L0 Internal R',
    },
    sweep1d: {
      title: '1D Parametric Sweep',
      subtitle:
        'Sweeps a single operating or geometric parameter while holding all other reactor settings constant.',
      parameterLabel: 'Parameter',
      minLabel: 'Min',
      maxLabel: 'Max',
      stepsLabel: 'Steps (≤ 41)',
      spacingLabel: 'Grid',
      includePeakLabel: 'Also solve polarization P_max & R_opt at each step',
      fixedPowerLegend: 'Fixed-load P/A_a',
      peakPowerLegend: 'Peak P_max/A_a',
      optimalFixedSummary: 'Best fixed-load P',
      optimalPeakSummary: 'Best P_max',
      hoverHint: 'Tap, click, or focus points on the curve (arrow keys supported) to inspect V, I, CE, R_ohm & limiting regime.',
      emptyPrompt: 'Configure bounds and run the 1D parametric sweep in the background compute worker.',
    },
    sweep2d: {
      title: '2D Interaction Heatmap',
      subtitle: 'Maps two-parameter coupling across a 2D grid (≤ 15×15) and identifies the optimum cell.',
      presetsLabel: 'Quick Presets',
      xAxisLabel: 'X Parameter',
      yAxisLabel: 'Y Parameter',
      metricLabel: 'Heatmap Metric',
      gridSizeLabel: 'Grid (N×N)',
      colormapLabel: 'Palette',
      globalOptimum: 'Optimum Cell',
      selectedCellTag: 'Selected Cell',
      l2RecommendedNote:
        'Tip: Switch model level to L2 in Parameters tab to resolve 1D porous reaction-diffusion across anode thickness L_a.',
      hoverCellHint: 'Tap, click, or focus any heatmap cell (arrow keys supported) for exact coordinates, voltage, power, CE, and ohmic drop.',
    },
    matrix: {
      title: 'Controlled Comparison Matrix',
      subtitle:
        'Evaluates 2–8 candidates under strictly identical geometry, electrolyte, temperature, pH, COD & load.',
      categoryLabel: 'Compare Category',
      categories: {
        anode: 'Anode Materials',
        cathode: 'Cathode Catalysts',
        microbe: 'Microbial Inocula',
        substrate: 'Feed Substrates',
      },
      candidatesLabel: 'Select 2–8 Candidates',
      selectRangeHint: 'Choose between 2 and 8 distinct entries.',
      includeDynamicLabel: 'Include dynamic horizon (E_cum, COD removal %, t_stab)',
      sortByLabel: 'Sort by',
      sortFixedPower: 'Fixed P/A_a',
      sortPeakPower: 'Peak P_max',
      sortCe: 'CE (%)',
      sortOhmic: 'Lowest R_ohm',
      sortEnergy: 'Dynamic E_cum',
      heldConstantTitle: 'Held Identical Across All Candidates',
      controlledNoticeGeneral:
        'Strictly controlled comparison: all operating, geometry, electrolyte, and non-varied component parameters are held 100% identical across candidates.',
      controlledNoticeCathode:
        'Strictly controlled comparison: geometry, spacing, anode, GDL, temperature, pH, conductivity, COD, and R_ext are held identical. Each coated catalyst uses its catalog reference loading L_ref (bare cathodes have L_cat=N/A).',
      strippedOverridesNotice:
        'Component-scoped research overrides were stripped so active overrides do not mask candidate differences:',
      customAnodesTag: 'Custom',
      candidatesCountSuffix: 'candidates',
      chartAriaLabel: 'Controlled batch comparison matrix chart',
      zeroHiddenDiffBadge: 'Zero Hidden Differences',
      candidateCol: 'Candidate',
      fixedPowerCol: 'P (mW/m²)',
      peakPowerCol: 'P_max',
      rOptCol: 'R_opt',
      voltageCol: 'V (mV)',
      ceCol: 'CE %',
      ohmicCol: 'R_ohm',
      limitCol: 'Limiting',
      energyCol: 'E (mWh)',
      codRemovalCol: 'COD %',
      stabCol: 't_stab',
    },
    uncertainty: {
      title: 'Sourced-Range Uncertainty & Spearman Sensitivity',
      subtitle:
        'Deterministic Latin Hypercube Sampling strictly over catalog ProvenancedQuantity.range entries (zero arbitrary ±% assumptions).',
      samplesLabel: 'LHS Samples (32–160)',
      seedLabel: 'PRNG Seed',
      includeRibbonLabel: 'Compute p10–p90 polarization curve uncertainty ribbon',
      l0UnavailableNote:
        'Uncertainty propagation is unavailable in L0 circuit benchmark mode (no catalog transport/material parameters active). Switch to L1 or L2.',
      noRangesNote:
        'No active catalog parameters have sourced literature ranges for the current topology/fidelity.',
      ribbonTitle: 'Polarization Uncertainty Ribbon (p10 – p50 – p90)',
      spearmanTitle: 'Spearman Rank Sensitivity (ρ_S on Fixed-Load Power)',
      spearmanSubtitle: 'Ranked by |ρ_S|; positive bars raise power, negative bars lower power.',
      sampledAuditTitle: 'Sampled Sourced Catalog Ranges',
      excludedAuditTitle: 'Excluded / Unbounded Parameters (Honest Audit)',
      kpiPowerLabel: 'Power Density P/A_a',
      kpiPeakPowerLabel: 'Peak Power P_max',
      kpiVoltageLabel: 'Cell Voltage V',
      kpiCeLabel: 'Instantaneous CE',
      kpiOhmicLabel: 'Internal R_ohm',
      baselineTag: 'Baseline',
      baselineShort: 'base',
      seedShort: 'seed',
      spearmanAriaLabel: 'Spearman rank correlation tornado chart',
      medianP50Tag: 'Median (p50)',
      bandP10P90Tag: 'p10–p90 Range',
      exclusionReasons: {
        no_catalog_range_reported: 'No catalog range reported (not fabricated)',
        unknown_value: 'Unknown catalog value (null)',
        inactive_at_current_fidelity: 'Inactive at current fidelity (requires L2)',
        inactive_for_topology: 'Not applicable for current reactor topology',
        inactive_at_25C_reference: 'Inactive at exact 25 °C reference (or measured at operating T)',
        degenerate_zero_width_range: 'Zero-width catalog range',
      },
    },
    syncDual: {
      title: 'Synchronized Dual Reactor Compare',
      subtitle:
        'Side-by-side twin 2D SVG reactor cross-sections on identical scales and synchronized operating point or time scrub (zero extra WebGL overhead).',
      caseALabel: 'Reactor Case A',
      caseBLabel: 'Reactor Case B',
      sourceCurrentLive: 'Current Live Lab Config',
      sourceHCellPreset: 'Preset: Dual-Chamber H-Cell',
      sourceAirPreset: 'Preset: Air-Cathode MFC',
      sourceAltAnode: 'Current + Alt Anode (Graphite Plate)',
      sourceAltCathode: 'Current + Alt Cathode (Plain Carbon)',
      sourceSavedRunPrefix: 'Saved Run:',
      swapButton: '⇄ Swap A/B',
      scrubDayLabel: 'Synchronized Time Scrub',
      scrubLoadLabel: 'Synchronized Load Point',
      deltaSummaryTitle: 'Side-by-Side Comparison (B − A)',
      sharedScaleNotice: 'Both twin cross-sections and overlay curves share identical physical scales.',
      twinSvgNote: 'Schematic 2D cross-section synchronized to solver snapshot (L2 displays computed anoxic fraction).',
      reactorAriaPrefix: 'Reactor',
      l2AnoxicShort: 'L2 anoxic',
      trajectoryAria: 'Synchronized dual power trajectory',
      polarizationAria: 'Synchronized dual polarization overlay',
      timeAxisLegend: 'Time (0 – {maxD} d) · Solid = A, Dashed = B',
      lineLegend: 'Solid = A, Dashed = B',
    },
  },
  pl: {
    subTabs: {
      abRuns: 'Przebiegi A/B',
      sweeps: 'Przemiatanie 1D i 2D',
      matrix: 'Macierz materiałów',
      uncertainty: 'Niepewność',
      syncDual: 'Widok podwójny',
    },
    common: {
      run: 'Uruchom analizę',
      running: 'Obliczanie…',
      cancel: 'Anuluj',
      progressLabel: 'Postęp workera',
      exportSvg: 'Eksport SVG',
      exportCsv: 'Eksport CSV',
      exportJson: 'JSON pochodzenia',
      modeLabel: 'Tryb',
      toolsTablistAria: 'Narzędzia porównawcze laboratorium',
      referenceMode: 'Referencja (65 µm)',
      dynamicMode: 'Przebieg dynamiczny',
      horizonDays: 'Horyzont',
      inoculum: 'Inokulum',
      linearSpacing: 'Liniowa',
      logSpacing: 'Logarytmiczna',
      elapsedPrefix: 'Obliczono w',
      workerOffloadedTag: 'Dedykowany Worker obliczeniowy',
      dataTableSummary: 'Dostępna tabela danych',
      pinnedTag: 'Wybrany punkt',
      unpinSelection: 'Pokaż optimum',
      invalidBoundsEmpty: 'Podaj skończone wartości liczbowe Min i Maks.',
      invalidBoundsOrder: 'Wartość Min musi być ostro mniejsza od Maks.',
      invalidBoundsLog: 'Skala logarytmiczna wymaga dodatnich granic (> 0).',
      invalidBoundsDomain: 'Zakres musi mieścić się w fizycznej domenie parametru ({min}–{max} {unit}).',
      axisUnavailableSeparator:
        'Przemiatanie grubości separatora wymaga separatora z udokumentowanym zakresem regulacji (np. Nafion 117 lub ceramika porowata).',
      axisUnavailableAnode:
        'Przemiatanie grubości anody jest niedostępne dla anod o stałej grubości (wybierz porowatą anodę z zakresem regulacji, np. filc węglowy, szczotkę grafitową lub własną anodę z zakresem).',
    },
    params: {
      electrodeSpacingM: 'Rozstaw elektrod',
      anodeThicknessM: 'Grubość anody (L_a)',
      externalResistanceOhm: 'Obciążenie zewn. (R_ext)',
      temperatureK: 'Temperatura',
      ph: 'pH anolitu / roztworu',
      initialCodKgPerM3: 'ChZT zasilania',
      electrolyteConductivitySPerM: 'Przewodność (σ)',
      anodeProjectedAreaM2: 'Powierzchnia anody (A_a)',
      cathodeProjectedAreaM2: 'Powierzchnia katody (A_c)',
      membraneThicknessM: 'Grubość separatora',
    },
    metrics2D: {
      powerDensityMWPerM2: 'Moc P/A_a przy R_ext (mW/m²)',
      peakPowerMWPerM2: 'Moc maks. P_max/A_a (mW/m²)',
      voltageV: 'Napięcie ogniwa (V)',
      cePercent: 'Chwilowe CE (%)',
      ohmicLossMv: 'Strata omowa (mV, min.)',
    },
    presets2D: {
      spacing_x_anode_thickness: 'Rozstaw × Grubość anody (L2)',
      temp_x_ph: 'Temperatura × pH',
      anode_area_x_cathode_area: 'Powierzchnia anody × katody',
      conductivity_x_load: 'Przewodność × Obciążenie R_ext',
    },
    limitingRegimes: {
      open_circuit: 'Obwód otwarty',
      bio_or_cod_supply_limited: 'Podaż bio / ChZT',
      cathode_o2_transport_limited: 'Transport O₂ katody',
      external_load_dominated: 'Obciążenie zewnętrzne',
      ohmic_limited: 'Rezystancja omowa',
      cathode_orr_kinetic_limited: 'Kinetyka ORR katody',
      anode_activation_or_biofilm_limited: 'Aktywacja anody',
      anode_porous_transport_limited: 'Transport porowaty L2',
      circuit_internal_resistance_limited: 'Rezystancja wewn. L0',
    },
    sweep1d: {
      title: 'Przemiatanie parametryczne 1D',
      subtitle:
        'Bada wpływ jednego parametru procesowego lub geometrycznego przy identycznych pozostałych ustawieniach.',
      parameterLabel: 'Parametr',
      minLabel: 'Min',
      maxLabel: 'Maks',
      stepsLabel: 'Kroki (≤ 41)',
      spacingLabel: 'Siatka',
      includePeakLabel: 'Oblicz także krzywą polaryzacji P_max i R_opt w każdym punkcie',
      fixedPowerLegend: 'Moc przy R_ext (P/A_a)',
      peakPowerLegend: 'Moc maks. (P_max/A_a)',
      optimalFixedSummary: 'Maks. moc przy R_ext',
      optimalPeakSummary: 'Maks. P_max',
      hoverHint: 'Dotknij, kliknij lub użyj klawiatury (strzałki) na punktach wykresu, aby odczytać V, I, CE, R_ohm i mechanizm ograniczający.',
      emptyPrompt: 'Ustaw zakres i uruchom przemiatanie 1D w osobnym workerze obliczeniowym.',
    },
    sweep2d: {
      title: 'Mapa ciepła interakcji 2D',
      subtitle: 'Mapuje sprzężenie dwóch parametrów na siatce (≤ 15×15) i wskazuje punkt optymalny.',
      presetsLabel: 'Szybkie presety',
      xAxisLabel: 'Parametr X',
      yAxisLabel: 'Parametr Y',
      metricLabel: 'Metryka mapy',
      gridSizeLabel: 'Siatka (N×N)',
      colormapLabel: 'Paleta',
      globalOptimum: 'Komórka optymalna',
      selectedCellTag: 'Wybrana komórka',
      l2RecommendedNote:
        'Wskazówka: Przełącz poziom modelu na L2 w zakładce Parametry, aby rozwiązać profil 1D reakcji-dyfuzji w grubości anody L_a.',
      hoverCellHint: 'Dotknij, kliknij lub użyj klawiatury na dowolnej komórce mapy, aby odczytać współrzędne, napięcie, moc, CE i stratę omową.',
    },
    matrix: {
      title: 'Kontrolowana macierz porównawcza',
      subtitle:
        'Porównuje 2–8 kandydatów przy ściśle identycznej geometrii, elektrolicie, temperaturze, pH, ChZT i R_ext.',
      categoryLabel: 'Kategoria porównania',
      categories: {
        anode: 'Materiały anody',
        cathode: 'Katalizatory katody',
        microbe: 'Inokula mikrobiologiczne',
        substrate: 'Substraty zasilania',
      },
      candidatesLabel: 'Wybierz 2–8 kandydatów',
      selectRangeHint: 'Zaznacz od 2 do 8 różnych pozycji.',
      includeDynamicLabel: 'Dołącz przebieg dynamiczny (E_cum, usunięcie ChZT %, t_stab)',
      sortByLabel: 'Sortuj wg',
      sortFixedPower: 'Moc przy R_ext',
      sortPeakPower: 'Moc maks. P_max',
      sortCe: 'CE (%)',
      sortOhmic: 'Najniższe R_ohm',
      sortEnergy: 'Energia dynamiczna',
      heldConstantTitle: 'Parametry utrzymane identycznie dla wszystkich kandydatów',
      controlledNoticeGeneral:
        'Ściśle kontrolowane porównanie: wszystkie parametry robocze, geometryczne, elektrolitu oraz niezmieniane komponenty są w 100% identyczne dla wszystkich kandydatów.',
      controlledNoticeCathode:
        'Ściśle kontrolowane porównanie: geometria, rozstaw, anoda, GDL, temperatura, pH, przewodność, ChZT i R_ext są identyczne. Każdy katalizator powlekany używa katalogowego obciążenia referencyjnego L_ref (gołe katody: L_cat = nd.).',
      strippedOverridesNotice:
        'Nadpisania badawcze dla porównywanego komponentu zostały odizolowane, aby nie maskowały różnic między kandydatami:',
      customAnodesTag: 'Własna',
      candidatesCountSuffix: 'kandydatów',
      chartAriaLabel: 'Wykres kontrolowanej macierzy porównawczej',
      zeroHiddenDiffBadge: 'Zero ukrytych różnic',
      candidateCol: 'Kandydat',
      fixedPowerCol: 'P (mW/m²)',
      peakPowerCol: 'P_max',
      rOptCol: 'R_opt',
      voltageCol: 'V (mV)',
      ceCol: 'CE %',
      ohmicCol: 'R_ohm',
      limitCol: 'Limit',
      energyCol: 'E (mWh)',
      codRemovalCol: 'ChZT %',
      stabCol: 't_stab',
    },
    uncertainty: {
      title: 'Niepewność ze źródeł katalogowych i czułość Spearmana',
      subtitle:
        'Deterministyczne próbkowanie Latin Hypercube wyłącznie po zakresach ProvenancedQuantity.range z katalogów (bez arbitralnych ±%).',
      samplesLabel: 'Próbki LHS (32–160)',
      seedLabel: 'Ziarno PRNG',
      includeRibbonLabel: 'Oblicz pasmo niepewności krzywej polaryzacji p10–p90',
      l0UnavailableNote:
        'Propagacja niepewności jest niedostępna w trybie obwodowym L0 (brak aktywnych parametrów katalogowych). Przełącz na L1 lub L2.',
      noRangesNote:
        'Brak aktywnych parametrów z udokumentowanymi zakresami katalogowymi dla bieżącej topologii i poziomu modelu.',
      ribbonTitle: 'Pasmo niepewności polaryzacji (p10 – p50 – p90)',
      spearmanTitle: 'Czułość rangowa Spearmana (ρ_S względem mocy przy R_ext)',
      spearmanSubtitle: 'Posortowane wg |ρ_S|; słupki dodatnie zwiększają moc, ujemne ją obniżają.',
      sampledAuditTitle: 'Próbkowane zakresy z katalogu (z pochodzeniem)',
      excludedAuditTitle: 'Wykluczone / nieokreślone parametry (uczciwy audyt)',
      kpiPowerLabel: 'Gęstość mocy P/A_a',
      kpiPeakPowerLabel: 'Moc szczytowa P_max',
      kpiVoltageLabel: 'Napięcie ogniwa V',
      kpiCeLabel: 'Chwilowe CE',
      kpiOhmicLabel: 'Rezystancja R_ohm',
      baselineTag: 'Bazowa',
      baselineShort: 'baza',
      seedShort: 'ziarno',
      spearmanAriaLabel: 'Wykres tornado korelacji rangowej Spearmana',
      medianP50Tag: 'Mediana (p50)',
      bandP10P90Tag: 'Zakres p10–p90',
      exclusionReasons: {
        no_catalog_range_reported: 'Brak zakresu w katalogu (nie fabrykowany)',
        unknown_value: 'Nieznana wartość w katalogu (null)',
        inactive_at_current_fidelity: 'Nieaktywne na bieżącym poziomie modelu (wymaga L2)',
        inactive_for_topology: 'Nie dotyczy bieżącej topologii reaktora',
        inactive_at_25C_reference: 'Nieaktywne dokładnie w 25 °C (lub zmierzone w T roboczym)',
        degenerate_zero_width_range: 'Zerowa szerokość zakresu katalogowego',
      },
    },
    syncDual: {
      title: 'Zsynchronizowany widok dwóch reaktorów',
      subtitle:
        'Bliźniacze przekroje 2D SVG obok siebie we wspólnej skali z jednym suwakiem czasu lub obciążenia (bez dodatkowego kontekstu WebGL).',
      caseALabel: 'Reaktor A',
      caseBLabel: 'Reaktor B',
      sourceCurrentLive: 'Bieżąca konfiguracja Lab',
      sourceHCellPreset: 'Preset: H-Cell dwukomorowy',
      sourceAirPreset: 'Preset: Katoda powietrzna MFC',
      sourceAltAnode: 'Bieżąca + Anoda: Płyta grafitowa',
      sourceAltCathode: 'Bieżąca + Katoda: Węgiel bez katalizatora',
      sourceSavedRunPrefix: 'Zapisany:',
      swapButton: '⇄ Zamień A/B',
      scrubDayLabel: 'Zsynchronizowany suwak czasu',
      scrubLoadLabel: 'Zsynchronizowany punkt obciążenia',
      deltaSummaryTitle: 'Porównanie obok siebie (B − A)',
      sharedScaleNotice: 'Oba przekroje i nałożone wykresy współdzielą identyczne skale fizyczne.',
      twinSvgNote: 'Schematyczny przekrój 2D zsynchronizowany z solwerem (w L2 pokazuje obliczoną frakcję beztlenową).',
      reactorAriaPrefix: 'Reaktor',
      l2AnoxicShort: 'L2 beztlen.',
      trajectoryAria: 'Zsynchronizowana trajektoria mocy dwóch reaktorów',
      polarizationAria: 'Zsynchronizowane nałożenie krzywych polaryzacji dwóch reaktorów',
      timeAxisLegend: 'Czas (0 – {maxD} d) · Ciągła = A, Przerywana = B',
      lineLegend: 'Ciągła = A, Przerywana = B',
    },
  },
};
