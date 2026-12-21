import type { Locale } from '../../i18n/types.ts';

export interface ProtocolI18nDictionary {
  readonly replayProtocol: string;
  readonly replayProtocolTitle: string;
  readonly resetSameSettings: string;
  readonly resetSameSettingsTitle: string;
  readonly exportProtocolV08: string;
  readonly importProtocol: string;
  readonly scheduledBadge: string;
  readonly appliedBadge: string;
  readonly futureScheduledHint: string;
  readonly importSummaryTitle: string;
  readonly importMigratedFrom: string;
  readonly importInitialCondition: string;
  readonly importDuration: string;
  readonly importInterventions: string;
  readonly importSeed: string;
  readonly importFidelity: string;
  readonly loadBand2Replay: string;
  readonly applyInitialToLive: string;
  readonly dismissImport: string;
  readonly importInvalidTitle: string;
  readonly importInvalidFallback: string;
  readonly importUnexpectedError: string;
  readonly importFileTooLarge: string;
  readonly importFileReadFailed: string;
  readonly scopeToggleShow: string;
  readonly scopeToggleHide: string;
  readonly loadedBand2Notice: string;
  readonly appliedLiveNotice: string;
  readonly durationShortenConfirmTitle: string;
  readonly durationShortenConfirmLead: string;
  readonly durationShortenConfirmReproNote: string;
  readonly durationShortenConfirmBtn: string;
  readonly durationShortenCancelBtn: string;
  readonly durationShortenPrunedPrefix: string;
  readonly durationShortenPrunedSuffix: string;
  readonly durationShortenTooltipHint: string;
}

export const PROTOCOL_I18N: Readonly<Record<Locale, ProtocolI18nDictionary>> = {
  en: {
    replayProtocol: 'Replay Protocol',
    replayProtocolTitle:
      'Restart from t = 0 keeping frozen initial settings and all scheduled operating interventions intact',
    resetSameSettings: 'Reset (Same Settings)',
    resetSameSettingsTitle:
      'Clear logged interventions and restart fresh from t = 0 with the frozen initial settings',
    exportProtocolV08: 'Protocol JSON (v0.8)',
    importProtocol: 'Import Protocol',
    scheduledBadge: 'Scheduled',
    appliedBadge: 'Applied',
    futureScheduledHint:
      'Future scheduled interventions remain intact when scrubbing backward and re-trigger at exact event timestamps.',
    importSummaryTitle: 'Validated Protocol Manifest Ready',
    importMigratedFrom: 'Migrated from schema',
    importInitialCondition: 'Inoculum',
    importDuration: 'Duration',
    importInterventions: 'Interventions',
    importSeed: 'Seed',
    importFidelity: 'Fidelity',
    loadBand2Replay: 'Load as Band 2 Protocol Replay',
    applyInitialToLive: 'Apply Initial Settings to Live Lab',
    dismissImport: 'Cancel',
    importInvalidTitle: 'Protocol manifest validation failed',
    importInvalidFallback: 'Invalid protocol manifest',
    importUnexpectedError:
      'Unexpected error while parsing or validating the protocol manifest. Active experiment was left untouched.',
    importFileTooLarge: 'Protocol file exceeds the 5 MB safety limit.',
    importFileReadFailed: 'Could not read the selected protocol file.',
    scopeToggleShow: 'Show scope',
    scopeToggleHide: 'Hide scope',
    loadedBand2Notice:
      'Protocol loaded into Band 2 at t = 0 (Band 1 Live Lab settings left untouched).',
    appliedLiveNotice: 'Initial protocol settings applied to Band 1 Live Lab.',
    durationShortenConfirmTitle: 'Shortening duration will prune later interventions',
    durationShortenConfirmLead:
      'The following logged operating interventions occur after the selected horizon and cannot remain in a valid protocol manifest:',
    durationShortenConfirmReproNote:
      'Confirming will remove these later interventions and deterministically replay the experiment to the shortened end so exported and backup manifests stay valid.',
    durationShortenConfirmBtn: 'Prune later interventions & shorten',
    durationShortenCancelBtn: 'Keep current duration',
    durationShortenPrunedPrefix: 'Duration shortened with explicit pruning of',
    durationShortenPrunedSuffix: 'later intervention(s); protocol manifest remains valid.',
    durationShortenTooltipHint:
      'Requires confirming pruning of logged interventions scheduled past this duration.',
  },
  pl: {
    replayProtocol: 'Odtwórz protokół',
    replayProtocolTitle:
      'Uruchom ponownie od t = 0 zachowując zamrożone ustawienia początkowe i wszystkie zaplanowane interwencje',
    resetSameSettings: 'Reset (te same ustawienia)',
    resetSameSettingsTitle:
      'Wyczyść zapisane interwencje i rozpocznij od t = 0 z tymi samymi ustawieniami początkowymi',
    exportProtocolV08: 'Protokół JSON (v0.8)',
    importProtocol: 'Importuj protokół',
    scheduledBadge: 'Zaplanowana',
    appliedBadge: 'Zastosowana',
    futureScheduledHint:
      'Przyszłe interwencje pozostają zachowane podczas cofania suwaka i uruchamiają się ponownie w dokładnym czasie zdarzenia.',
    importSummaryTitle: 'Zwalidowany manifest protokołu gotowy',
    importMigratedFrom: 'Zmigrowano ze schematu',
    importInitialCondition: 'Inokulum',
    importDuration: 'Czas trwania',
    importInterventions: 'Interwencje',
    importSeed: 'Ziarno',
    importFidelity: 'Poziom modelu',
    loadBand2Replay: 'Załaduj do Pasma 2 jako odtwarzanie protokołu',
    applyInitialToLive: 'Zastosuj ustawienia początkowe w Live Lab',
    dismissImport: 'Anuluj',
    importInvalidTitle: 'Błąd walidacji manifestu protokołu',
    importInvalidFallback: 'Nieprawidłowy manifest protokołu',
    importUnexpectedError:
      'Nieoczekiwany błąd podczas odczytu lub walidacji manifestu protokołu. Aktywny eksperyment pozostał bez zmian.',
    importFileTooLarge: 'Plik protokołu przekracza limit bezpieczeństwa 5 MB.',
    importFileReadFailed: 'Nie udało się odczytać wybranego pliku protokołu.',
    scopeToggleShow: 'Pokaż zakres',
    scopeToggleHide: 'Ukryj zakres',
    loadedBand2Notice:
      'Protokół załadowany do Pasma 2 w t = 0 (ustawienia Live Lab w Paśmie 1 bez zmian).',
    appliedLiveNotice: 'Początkowe ustawienia protokołu zastosowane w Paśmie 1 (Live Lab).',
    durationShortenConfirmTitle: 'Skrócenie czasu trwania usunie późniejsze interwencje',
    durationShortenConfirmLead:
      'Następujące zapisane interwencje operacyjne występują po wybranym horyzoncie i nie mogą pozostać w poprawnym manifeście protokołu:',
    durationShortenConfirmReproNote:
      'Potwierdzenie usunie te późniejsze interwencje i deterministycznie odtworzy eksperyment do skróconego końca, aby eksportowane i zapasowe manifesty pozostały poprawne.',
    durationShortenConfirmBtn: 'Usuń późniejsze interwencje i skróć',
    durationShortenCancelBtn: 'Zachowaj obecny czas trwania',
    durationShortenPrunedPrefix: 'Skrócono czas trwania z jawnym usunięciem',
    durationShortenPrunedSuffix: 'późniejszych interwencji; manifest protokołu pozostaje poprawny.',
    durationShortenTooltipHint:
      'Wymaga potwierdzenia usunięcia zapisanych interwencji zaplanowanych po tym czasie trwania.',
  },
};
