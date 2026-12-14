import type { Locale } from '../i18n/types.ts';
import type { ReactorTopology } from '../simulation/types.ts';

export interface MobileCopyDictionary {
  readonly showcasePill: string;
  readonly mobileTools: string;
  readonly topologyCompact: Readonly<Record<ReactorTopology, string>>;
  readonly mobileTabs: {
    readonly navAriaLabel: string;
    readonly reactor: string;
    readonly lab: string;
    readonly experiment: string;
  };
  readonly stickyKpi: {
    readonly regionAriaLabel: string;
    readonly peek3d: string;
    readonly hide3d: string;
    readonly peekAriaShow: string;
    readonly peekAriaHide: string;
    readonly updatingLive: string;
    readonly saveWaitingTitle: string;
  };
  readonly referenceStrip: {
    readonly detailsShow: string;
    readonly detailsHide: string;
    readonly detailsAriaLabel: string;
  };
  readonly loading: {
    readonly experimentBand: string;
    readonly showcaseMode: string;
  };
  readonly exploreAnalogies: {
    readonly low: string;
    readonly mid: string;
    readonly high: string;
  };
  readonly chartInspect: {
    readonly tapHint: string;
    readonly inspectAriaLabel: string;
    readonly tableSummary: string;
    readonly resetToLatest: string;
    readonly dayColumn: string;
    readonly voltageColumn: string;
    readonly currentDensityColumn: string;
    readonly powerDensityColumn: string;
    readonly codColumn: string;
    readonly biofilmColumn: string;
    readonly acclimationColumn: string;
    readonly ceColumn: string;
    readonly energyColumn: string;
  };
}

export const MOBILE_COPY: Readonly<Record<Locale, MobileCopyDictionary>> = {
  en: {
    showcasePill: 'Showcase',
    mobileTools: 'Tools',
    topologyCompact: {
      'air-cathode-mfc': 'Air-Cathode',
      'dual-chamber-hcell': 'H-Cell',
    },
    mobileTabs: {
      navAriaLabel: 'Mobile laboratory workspace sections',
      reactor: '3D & Live',
      lab: 'Lab & Controls',
      experiment: 'Experiment',
    },
    stickyKpi: {
      regionAriaLabel: 'Live reference KPIs while editing parameters',
      peek3d: '3D',
      hide3d: 'Hide 3D',
      peekAriaShow: 'Show live reactor preview above controls',
      peekAriaHide: 'Hide live reactor preview',
      updatingLive: 'Updating…',
      saveWaitingTitle: 'Waiting for live reference calculation to finish…',
    },
    referenceStrip: {
      detailsShow: 'Details',
      detailsHide: 'Hide details',
      detailsAriaLabel: 'Reference state assumptions, normalization areas, and dominant loss',
    },
    loading: {
      experimentBand: 'Loading time-dependent experiment workbench…',
      showcaseMode: 'Loading presentation showcase…',
    },
    exploreAnalogies: {
      low: 'Micro environmental sensor scale',
      mid: 'Typical benchtop MFC lab performance',
      high: 'High power density (IoT sensor / low-power LED)',
    },
    chartInspect: {
      tapHint: 'Tap, drag, or use ←/→ keys to inspect values',
      inspectAriaLabel: 'Interactive chart inspection; use Left and Right arrows to step across time',
      tableSummary: 'Accessible data table',
      resetToLatest: 'Latest',
      dayColumn: 'Time',
      voltageColumn: 'Voltage (mV)',
      currentDensityColumn: 'Current density (A/m²)',
      powerDensityColumn: 'Power density (mW/m²)',
      codColumn: 'COD (mg/L)',
      biofilmColumn: 'Biofilm δ_b (µm)',
      acclimationColumn: 'Acclimation (%)',
      ceColumn: 'Cumulative CE (%)',
      energyColumn: 'Energy (mWh)',
    },
  },
  pl: {
    showcasePill: 'Pokaz',
    mobileTools: 'Narzędzia',
    topologyCompact: {
      'air-cathode-mfc': 'Katoda pow.',
      'dual-chamber-hcell': 'H-Cell',
    },
    mobileTabs: {
      navAriaLabel: 'Sekcje mobilnego laboratorium',
      reactor: '3D i Wyniki',
      lab: 'Panel Lab',
      experiment: 'Eksperyment',
    },
    stickyKpi: {
      regionAriaLabel: 'Wskaźniki referencyjne na żywo podczas edycji parametrów',
      peek3d: '3D',
      hide3d: 'Ukryj 3D',
      peekAriaShow: 'Pokaż podgląd reaktora nad panelem ustawień',
      peekAriaHide: 'Ukryj podgląd reaktora',
      updatingLive: 'Przeliczanie…',
      saveWaitingTitle: 'Oczekiwanie na zakończenie przeliczania referencji…',
    },
    referenceStrip: {
      detailsShow: 'Szczegóły',
      detailsHide: 'Ukryj',
      detailsAriaLabel: 'Założenia stanu referencyjnego, powierzchnie normalizacji i dominująca strata',
    },
    loading: {
      experimentBand: 'Wczytywanie modułu eksperymentu w czasie…',
      showcaseMode: 'Wczytywanie trybu pokazu…',
    },
    exploreAnalogies: {
      low: 'Skala mikro-czujnika środowiskowego',
      mid: 'Typowy wynik laboratoryjnego ogniwa MFC',
      high: 'Wysoka gęstość mocy (zasilanie czujnika IoT)',
    },
    chartInspect: {
      tapHint: 'Dotknij, przeciągnij lub użyj ←/→, aby odczytać punkt',
      inspectAriaLabel: 'Interaktywny odczyt wykresu; użyj strzałek w lewo i w prawo, aby zmieniać czas',
      tableSummary: 'Tabela danych (dostępność)',
      resetToLatest: 'Ostatni',
      dayColumn: 'Czas',
      voltageColumn: 'Napięcie (mV)',
      currentDensityColumn: 'Gęstość prądu (A/m²)',
      powerDensityColumn: 'Gęstość mocy (mW/m²)',
      codColumn: 'ChZT (mg/L)',
      biofilmColumn: 'Biofilm δ_b (µm)',
      acclimationColumn: 'Aklimatyzacja (%)',
      ceColumn: 'Skumulowane CE (%)',
      energyColumn: 'Energia (mWh)',
    },
  },
};
