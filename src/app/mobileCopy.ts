import type { Locale } from '../i18n/types.ts';
import type { ReactorTopology } from '../simulation/types.ts';

export interface MobileCopyDictionary {
  readonly showcasePill: string;
  readonly docsPill: string;
  readonly docsPillAria: string;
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
    readonly docsMode: string;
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
  readonly headerMenu: {
    readonly buttonLabel: string;
    readonly openAria: string;
    readonly closeAria: string;
    readonly popoverAria: string;
    readonly sectionTopology: string;
    readonly sectionMode: string;
    readonly sectionDisplay: string;
  };
  readonly workerRecovery: {
    readonly fatalTitle: string;
    readonly degradedTitle: string;
    readonly fatalHint: string;
    readonly degradedHint: string;
    readonly restartBtn: string;
    readonly saveBlockedTitle: string;
    readonly exportBlockedTitle: string;
  };
  readonly diagnostics: {
    readonly regionAria: string;
    readonly buildPrefix: string;
    readonly compactMode: string;
    readonly splitMode: string;
    readonly canonicalHost: string;
  };
  readonly desktopLayout: {
    readonly collapsePanel: string;
    readonly showPanel: string;
    readonly collapsePanelAria: string;
    readonly showPanelAria: string;
    readonly widePanel: string;
    readonly standardPanel: string;
    readonly widePanelAria: string;
    readonly standardPanelAria: string;
  };
  readonly setupGroups: {
    readonly barLabel: string;
    readonly collapseAll: string;
    readonly expandAll: string;
    readonly showSection: string;
    readonly hideSection: string;
    readonly openCircuitShort: string;
  };
}

export const MOBILE_COPY: Readonly<Record<Locale, MobileCopyDictionary>> = {
  en: {
    showcasePill: 'Showcase',
    docsPill: 'Docs',
    docsPillAria: 'Open public scientific documentation reference',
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
      docsMode: 'Loading scientific reference documentation…',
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
    headerMenu: {
      buttonLabel: 'Menu',
      openAria: 'Open reactor, mode, and display menu',
      closeAria: 'Close reactor, mode, and display menu',
      popoverAria: 'Reactor topology, workspace mode, and display settings',
      sectionTopology: 'Reactor topology',
      sectionMode: 'Workspace mode',
      sectionDisplay: 'Display & view',
    },
    workerRecovery: {
      fatalTitle: 'Simulation worker stopped unexpectedly',
      degradedTitle: 'Simulation worker is degraded',
      fatalHint:
        'Live saving and exports are paused so stale values cannot be exported. Restart the worker to restore live calculations while preserving your configuration and experiment history.',
      degradedHint:
        'A background simulation request failed. Restart the worker if results stop updating.',
      restartBtn: 'Restart worker',
      saveBlockedTitle:
        'Reference saving is blocked until the worker is healthy and the live calculation finishes.',
      exportBlockedTitle:
        'Hardware export is paused until the active scene finishes updating.',
    },
    diagnostics: {
      regionAria: 'Build and viewport diagnostics',
      buildPrefix: 'build',
      compactMode: 'compact',
      splitMode: 'split',
      canonicalHost: 'mfc-lab.roleplayingtech.com',
    },
    desktopLayout: {
      collapsePanel: 'Hide panel',
      showPanel: 'Show panel',
      collapsePanelAria: 'Collapse side workbench panel to expand the 3D reactor view',
      showPanelAria: 'Expand side workbench panel',
      widePanel: 'Wide panel',
      standardPanel: 'Standard panel',
      widePanelAria: 'Widen the side workbench panel for charts and tables',
      standardPanelAria: 'Restore standard side workbench panel width',
    },
    setupGroups: {
      barLabel: 'Parameter groups',
      collapseAll: 'Collapse all',
      expandAll: 'Expand all',
      showSection: 'Expand',
      hideSection: 'Collapse',
      openCircuitShort: 'OCV',
    },
  },
  pl: {
    showcasePill: 'Pokaz',
    docsPill: 'Dokumentacja',
    docsPillAria: 'Otwórz publiczną dokumentację naukową MFC Lab',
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
      docsMode: 'Wczytywanie dokumentacji naukowej…',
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
    headerMenu: {
      buttonLabel: 'Menu',
      openAria: 'Otwórz menu reaktora, trybu i widoku',
      closeAria: 'Zamknij menu reaktora, trybu i widoku',
      popoverAria: 'Topologia reaktora, tryb pracy i ustawienia widoku',
      sectionTopology: 'Topologia reaktora',
      sectionMode: 'Tryb pracy',
      sectionDisplay: 'Motyw i widok',
    },
    workerRecovery: {
      fatalTitle: 'Silnik symulacji zatrzymał się nieoczekiwanie',
      degradedTitle: 'Silnik symulacji działa w trybie ograniczonym',
      fatalHint:
        'Zapisywanie referencji i eksport są wstrzymane, aby zapobiec zapisaniu nieaktualnych danych. Uruchom silnik ponownie — ustawienia i historia eksperymentu zostaną zachowane.',
      degradedHint:
        'Błąd obliczeń w tle. Jeśli wyniki przestaną się odświeżać, uruchom silnik ponownie.',
      restartBtn: 'Restartuj silnik',
      saveBlockedTitle:
        'Zapis referencji jest zablokowany do czasu przywrócenia silnika i zakończenia bieżących obliczeń.',
      exportBlockedTitle:
        'Eksport geometrii jest wstrzymany do czasu zakończenia aktualizacji sceny.',
    },
    diagnostics: {
      regionAria: 'Diagnostyka kompilacji i widoku',
      buildPrefix: 'kompilacja',
      compactMode: 'kompaktowy',
      splitMode: 'dzielony',
      canonicalHost: 'mfc-lab.roleplayingtech.com',
    },
    desktopLayout: {
      collapsePanel: 'Ukryj panel',
      showPanel: 'Pokaż panel',
      collapsePanelAria: 'Zwiń prawy panel roboczy, aby powiększyć widok reaktora 3D',
      showPanelAria: 'Rozwiń prawy panel roboczy',
      widePanel: 'Szerszy panel',
      standardPanel: 'Domyślny panel',
      widePanelAria: 'Poszerz prawy panel roboczy dla wykresów i tabel',
      standardPanelAria: 'Przywróć standardową szerokość prawego panelu roboczego',
    },
    setupGroups: {
      barLabel: 'Grupy parametrów',
      collapseAll: 'Zwiń wszystkie',
      expandAll: 'Rozwiń wszystkie',
      showSection: 'Rozwiń',
      hideSection: 'Zwiń',
      openCircuitShort: 'OCV',
    },
  },
};
