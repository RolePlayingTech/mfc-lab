import type { Locale } from '../../i18n/types.ts';

export interface AnalysisChartI18nStrings {
  readonly tapHint: string;
  readonly tableSummary: string;
  readonly closeReadout: string;
  readonly colResistance: string;
  readonly colCurrentDensity: string;
  readonly colCathodeCurrentDensity: string;
  readonly colLog10CurrentDensity: string;
  readonly colVoltageMv: string;
  readonly colPowerDensity: string;
  readonly colCathodePotential: string;
  readonly colAnodePotential: string;
  readonly colCathodeActivationMv: string;
  readonly colConcentrationLossMv: string;
  readonly colComponent: string;
  readonly colSharePct: string;
  readonly colDepthMm: string;
  readonly colSubstrateMgL: string;
  readonly colOxygenMgL: string;
  readonly colVolumetricCurrent: string;
  readonly halfCellPointAriaPrefix: string;
  readonly tafelPointAriaPrefix: string;
  readonly ohmicSummaryCaption: string;
}

export const ANALYSIS_CHART_I18N: Readonly<Record<Locale, AnalysisChartI18nStrings>> = {
  en: {
    tapHint: 'Tap a point or use ←/→ keys to inspect values',
    tableSummary: 'Accessible data table',
    closeReadout: 'Close point readout',
    colResistance: 'R_ext (Ω)',
    colCurrentDensity: 'j_a (A/m²)',
    colCathodeCurrentDensity: 'j_c (A/m²)',
    colLog10CurrentDensity: 'log₁₀(j_c)',
    colVoltageMv: 'V (mV)',
    colPowerDensity: 'P/A_a (mW/m²)',
    colCathodePotential: 'E_cat (V)',
    colAnodePotential: 'E_an (V)',
    colCathodeActivationMv: 'η_act,c (mV)',
    colConcentrationLossMv: 'η_conc,c (mV)',
    colComponent: 'Voltage component',
    colSharePct: 'Share (% E_emf)',
    colDepthMm: 'Depth x (mm)',
    colSubstrateMgL: 'S(x) (mg/L)',
    colOxygenMgL: 'O₂(x) (mg/L)',
    colVolumetricCurrent: 'i_v(x) (A/m³)',
    halfCellPointAriaPrefix: 'Half-cell point',
    tafelPointAriaPrefix: 'Cathode Tafel point',
    ohmicSummaryCaption: 'Ohmic breakdown (Ω)',
  },
  pl: {
    tapHint: 'Dotknij punkt lub użyj klawiszy ←/→, aby odczytać wartości',
    tableSummary: 'Tabela danych (dostępność)',
    closeReadout: 'Zamknij odczyt punktu',
    colResistance: 'R_ext (Ω)',
    colCurrentDensity: 'j_a (A/m²)',
    colCathodeCurrentDensity: 'j_c (A/m²)',
    colLog10CurrentDensity: 'log₁₀(j_c)',
    colVoltageMv: 'V (mV)',
    colPowerDensity: 'P/A_a (mW/m²)',
    colCathodePotential: 'E_kat (V)',
    colAnodePotential: 'E_an (V)',
    colCathodeActivationMv: 'η_akt,c (mV)',
    colConcentrationLossMv: 'η_stęż,c (mV)',
    colComponent: 'Składowa napięcia',
    colSharePct: 'Udział (% E_emf)',
    colDepthMm: 'Głębokość x (mm)',
    colSubstrateMgL: 'S(x) (mg/L)',
    colOxygenMgL: 'O₂(x) (mg/L)',
    colVolumetricCurrent: 'i_v(x) (A/m³)',
    halfCellPointAriaPrefix: 'Punkt półogniwa',
    tafelPointAriaPrefix: 'Punkt wykresu Tafela katody',
    ohmicSummaryCaption: 'Podział oporu omowego (Ω)',
  },
};
