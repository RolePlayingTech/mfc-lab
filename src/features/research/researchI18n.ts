import { getMembraneMaterial } from '../../data/catalogs/materials.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ApplicabilityViolationDetail } from '../../simulation/calibration.ts';
import type { ObservationValidationIssue, ValidationIssueCode } from '../../simulation/experimentalData.ts';
import type { PhysicsCheckItem } from '../../simulation/types.ts';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB safety guard

/**
 * Safari/WebKit-safe file download helper: defers `URL.revokeObjectURL` by 2000 ms
 * so mobile Safari / WebKit never cancels the download stream before reading the blob.
 */
export function downloadBlobSafe(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 2000);
}

/** Formats decimal dots into Polish decimal commas inside technical numeric strings when locale === 'pl'. */
function localizeNumericText(text: string, locale: Locale): string {
  if (locale !== 'pl') return text;
  return text.replace(/(\d)\.(\d)/g, '$1,$2');
}

const SOLVER_STATUS_PL: Readonly<Record<string, string>> = {
  ok: 'ok',
  open_circuit: 'obwód otwarty',
  supply_limited: 'limit podaży biologicznej',
  transport_limited: 'limit transportu masy',
  no_feasible_solution: 'brak dopuszczalnego rozwiązania',
};

/**
 * Localizes runtime `runPhysicsSanityChecks` detail text for Polish UI without modifying
 * `src/simulation/analytics.ts`.
 */
export function localizePhysicsSanityCheck(
  chk: PhysicsCheckItem,
  locale: Locale
): string {
  if (locale !== 'pl') return chk.detail;
  let detail = chk.detail;
  if (chk.id === 'mass_conservation') {
    detail = detail.replace('|ΔCOD|', '|ΔChZT|');
  } else if (chk.id === 'ce_bound') {
    detail = detail.replace('CE_inst', 'CE_chwil.');
  } else if (chk.id === 'voltage_balance') {
    for (const [enStatus, plStatus] of Object.entries(SOLVER_STATUS_PL)) {
      if (detail.includes(`(${enStatus})`)) {
        detail = detail.replace(`(${enStatus})`, `(${plStatus})`);
      }
    }
  }
  return localizeNumericText(detail, locale);
}

const CSV_ISSUE_CODE_LABELS_PL: Readonly<Record<ValidationIssueCode, string>> = {
  MALFORMED_CSV: 'Błędny format CSV',
  MISSING_REQUIRED_COLUMN: 'Brak wymaganej kolumny',
  INVALID_METADATA_GEOMETRY: 'Nieprawidłowa geometria metadanych',
  INVALID_PROVENANCE_METADATA: 'Nieprawidłowe pochodzenie danych',
  NAN_OR_NON_FINITE: 'Wartość nieliczbowa (NaN)',
  NEGATIVE_RESISTANCE_OR_TIME: 'Ujemna rezystancja lub czas',
  NEGATIVE_VOLTAGE_OR_CURRENT: 'Ujemne napięcie lub prąd',
  CONFLICTING_DUPLICATE_ROW: 'Sprzeczny duplikat wiersza',
  POWER_VI_MISMATCH: 'Niezgodność P ≠ V·I',
  OHMS_LAW_MISMATCH: 'Niezgodność z prawem Ohma',
  MISSING_REFERENCE_ELECTRODE_FOR_HALFCELL: 'Brak elektrody odniesienia dla półogniw',
  SWEEP_HYSTERESIS_RISK: 'Ryzyko histerezy przemiatania',
  UNDER_CONSTRAINED_LOAD_RANGE: 'Zbyt wąski zakres obciążeń',
  REPLICATE_COVARIATE_MISMATCH: 'Niezgodne kowarianty w replikatach',
  UNIT_AMBIGUOUS: 'Niejednoznaczna jednostka',
  POLARITY_FLIPPED: 'Odwrócona polaryzacja',
  INVALID_SPLIT_ROLE: 'Nieprawidłowa rola podziału',
  MIXED_SPLIT_ROLE_CONFLICT: 'Konflikt mieszanych ról podziału',
};

export function localizeCsvIssueCode(code: ValidationIssueCode, locale: Locale): string {
  if (locale !== 'pl') return code;
  return CSV_ISSUE_CODE_LABELS_PL[code] ?? code;
}

/**
 * Localizes runtime `parseObservationCsv` validation messages into natural Polish
 * while retaining row/column context and numeric measurements.
 */
export function localizeCsvValidationIssue(
  issue: ObservationValidationIssue,
  locale: Locale
): string {
  if (locale !== 'pl') return issue.message;
  const rowPrefix = issue.rowIndex !== undefined ? `Wiersz ${issue.rowIndex}: ` : '';
  const colSuffix = issue.column ? ` (${issue.column})` : '';
  const msg = issue.message;

  switch (issue.code) {
    case 'MALFORMED_CSV':
      if (/empty/i.test(msg)) return 'Plik CSV jest pusty lub nie zawiera wierszy danych.';
      if (/unterminated|quote/i.test(msg))
        return `${rowPrefix}Niezamknięty cudzysłów lub niepoprawna składnia CSV.`;
      return `${rowPrefix}Niepoprawna struktura pliku CSV${colSuffix}.`;
    case 'MISSING_REQUIRED_COLUMN':
      if (/voltage/i.test(msg)) return 'Brak wymaganej kolumny napięcia (V / mV).';
      if (/resistance|current/i.test(msg))
        return 'Brak wymaganej kolumny obciążenia (R_ext) lub prądu (I).';
      return `Brak wymaganej kolumny danych${colSuffix}.`;
    case 'INVALID_METADATA_GEOMETRY':
      return 'Metadane geometrii (A_a, A_c, objętość) muszą być dodatnimi liczbami skończonymi.';
    case 'INVALID_PROVENANCE_METADATA':
      return 'Brak lub niepoprawne metadane pochodzenia zbioru danych.';
    case 'NAN_OR_NON_FINITE':
      return `${rowPrefix}Nieprawidłowa lub brakująca wartość liczbowa${colSuffix}.`;
    case 'NEGATIVE_RESISTANCE_OR_TIME':
      return `${rowPrefix}Rezystancja obciążenia i czas nie mogą być ujemne${colSuffix}.`;
    case 'NEGATIVE_VOLTAGE_OR_CURRENT':
      return `${rowPrefix}Ujemne napięcie lub prąd${colSuffix} — sprawdź polaryzację woltomierza.`;
    case 'CONFLICTING_DUPLICATE_ROW':
      return `${rowPrefix}Powtórzone obciążenie o różnych wartościach — włącz grupowanie replikatów lub sprawdź duplikaty.`;
    case 'POWER_VI_MISMATCH':
      return `${rowPrefix}Deklarowana moc nie zgadza się z iloczynem V·I (sprawdź jednostkę mocy lub bazę powierzchni).`;
    case 'OHMS_LAW_MISMATCH':
      return `${rowPrefix}Napięcie, prąd i opór R_ext nie spełniają prawa Ohma V = I·R_ext (sprawdź jednostki).`;
    case 'MISSING_REFERENCE_ELECTRODE_FOR_HALFCELL':
      return 'Wykryto potencjały półogniw (anody/katody), lecz nie wybrano elektrody odniesienia (np. Ag/AgCl lub SCE).';
    case 'SWEEP_HYSTERESIS_RISK':
      return 'Powtarzane obciążenia wskazują na możliwą histerezę pomiarową między kierunkami przemiatania.';
    case 'UNDER_CONSTRAINED_LOAD_RANGE':
      return 'Zbyt mała liczba punktów obciążenia lub zbyt wąski zakres R_ext dla stabilnej kalibracji.';
    case 'REPLICATE_COVARIATE_MISMATCH':
      return `${rowPrefix}Replikaty w tej samej grupie mają różne warunki (T, pH lub rozstaw).`;
    case 'UNIT_AMBIGUOUS':
      return `Jednostka w kolumnie${colSuffix} jest niejednoznaczna — potwierdź ją w sekcji mapowania jednostek poniżej.`;
    case 'POLARITY_FLIPPED':
      return 'Zastosowano odwrócenie znaku napięcia i prądu (odwrócone przewody woltomierza).';
    case 'INVALID_SPLIT_ROLE':
      return `${rowPrefix}Nierozpoznana rola podziału${colSuffix} — użyj calibration/train, validation/held_out lub excluded.`;
    case 'MIXED_SPLIT_ROLE_CONFLICT':
      return `${rowPrefix}Grupa replikatów miesza role kalibracji i walidacji dla tego samego warunku/obciążenia — przypisz jedną spójną rolę, aby uniknąć przecieku danych.`;
    default:
      return localizeNumericText(msg, locale);
  }
}

/**
 * Localizes runtime `calibration.ts` warning strings for Polish UI.
 */
export function localizeCalibrationWarning(warning: string, locale: Locale): string {
  if (locale !== 'pl') return warning;
  if (warning.includes('catalyst loading is 0 mg/cm²')) {
    return 'Obciążenie katalizatorem katody wynosi 0 mg/cm² (f_load = 0, samo podłoże węglowe); pominięto strukturalnie nieidentyfikowalne log₁₀(i₀,c) z podzbioru kalibracji.';
  }
  if (warning.includes('No clear high-current O₂ transport knee')) {
    return 'Brak wyraźnego kolana transportu O₂ przy wysokim prądzie; pozostawiono katalogowe j_lim,O₂ dla zachowania identyfikowalności.';
  }
  if (warning.includes('No high-current concentration knee detected')) {
    return 'Nie wykryto kolana stężeniowego przy wysokim prądzie; automatycznie przełączono na 2-parametrowy podzbiór Poziomu 1A [log₁₀(i₀,c), R_contact].';
  }
  const heldOutMatch = warning.match(/Only (\d+) held-out validation point/i);
  if (heldOutMatch) {
    return `Tylko ${heldOutMatch[1]} punkt(y) w zbiorze walidacyjnym — wysoka niepewność oceny generalizacji.`;
  }
  if (warning.includes('Dataset topology')) {
    return 'Topologia zbioru danych różni się od aktywnej topologii sesji — zastosowanie nadpisań do bieżącej sesji jest zablokowane.';
  }
  if (warning.includes('Multi-start check found distinct')) {
    return 'Wielostart wykrył odrębne kombinacje parametrów o niemal identycznym błędzie (płaska dolina / multimodalność).';
  }
  if (warning.includes('reached their physical box bound')) {
    return 'Co najmniej jeden dopasowany parametr osiągnął fizyczną granicę przedziału; sprawdź założenia modelu i normalizację danych.';
  }
  if (warning.includes('did not converge')) {
    return 'Optymalizator Levenberga–Marquardta nie osiągnął zbieżności w limicie iteracji — zastosowanie nadpisań zablokowane.';
  }
  const fisherMatch = warning.match(/Fisher matrix ill-conditioned \(κ_F = ([^)]+)\)/);
  if (fisherMatch) {
    return `Macierz Fishera jest źle uwarunkowana (κ_F = ${localizeNumericText(fisherMatch[1], locale)}) — zastosowanie skalibrowanych nadpisań jest zablokowane.`;
  }
  const weakValMatch = warning.match(
    /Weak held-out validation fit \(R²_V = ([^,]+), RMSE_V = ([^ ]+) mV vs calibration ([^ ]+) mV\)/
  );
  if (weakValMatch) {
    return `Słabe dopasowanie na zbiorze walidacyjnym (R²_V = ${localizeNumericText(weakValMatch[1], locale)}, RMSE_V = ${localizeNumericText(weakValMatch[2], locale)} mV wobec kalibracji ${localizeNumericText(weakValMatch[3], locale)} mV); nie traktuj dopasowania jako prognozy poza tym zbiorem.`;
  }
  const manualReassignMatch = warning.match(
    /Imported CSV explicit split roles were reassigned by explicitly requested automatic split strategy "([^"]+)"/
  );
  if (manualReassignMatch) {
    const strat =
      manualReassignMatch[1] === 'holdout_condition'
        ? 'wydzielenie warunku'
        : 'naprzemienne obciążenia';
    return `Jawne role podziału z pliku CSV zostały zastąpione przez wybraną ręcznie strategię automatyczną (${strat}).`;
  }
  return localizeNumericText(warning, locale);
}

/**
 * Formats an applicability domain violation detail with exact differing inputs in EN or PL
 * using locale-aware decimal punctuation (Issue #40).
 */
export function localizeApplicabilityViolation(
  detail: ApplicabilityViolationDetail,
  locale: Locale
): string {
  const fmt = (v: number | undefined, digits: number) =>
    v !== undefined && Number.isFinite(v) ? formatFixedLocale(v, digits, locale) : '—';

  if (locale === 'en') {
    return detail.messageEn;
  }

  switch (detail.kind) {
    case 'topology':
      return `Topologia (${String(detail.currentValue)} ≠ ${String(detail.domainValue)})`;
    case 'fidelity':
      return `Poziom modelu (${String(detail.currentValue)} ≠ ${String(detail.domainValue)})`;
    case 'anode_area': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      const dom = typeof detail.domainValue === 'number' ? detail.domainValue : undefined;
      const ratio = cur !== undefined && dom !== undefined && dom > 0 ? cur / dom : undefined;
      return `Powierzchnia anody A_a (${fmt(cur, 2)} cm² wobec skalibrowanej ${fmt(dom, 2)} cm², ${fmt(ratio, 2)}×)`;
    }
    case 'cathode_area': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      const dom = typeof detail.domainValue === 'number' ? detail.domainValue : undefined;
      const ratio = cur !== undefined && dom !== undefined && dom > 0 ? cur / dom : undefined;
      return `Powierzchnia katody A_c (${fmt(cur, 2)} cm² wobec skalibrowanej ${fmt(dom, 2)} cm², ${fmt(ratio, 2)}×)`;
    }
    case 'area_ratio': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      const dom = typeof detail.domainValue === 'number' ? detail.domainValue : undefined;
      return `Stosunek powierzchni A_c/A_a (${fmt(cur, 2)} wobec skalibrowanego ${fmt(dom, 2)})`;
    }
    case 'volume': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      const dom = typeof detail.domainValue === 'number' ? detail.domainValue : undefined;
      return `Objętość reaktora V (${fmt(cur, 1)} mL wobec skalibrowanej ${fmt(dom, 1)} mL)`;
    }
    case 'temperature': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      return `Temperatura T (${fmt(cur, 1)} °C poza zakresem ${fmt(detail.domainMin, 1)}–${fmt(detail.domainMax, 1)} °C)`;
    }
    case 'ph': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      return `Odczyn pH (${fmt(cur, 1)} poza zakresem ${fmt(detail.domainMin, 1)}–${fmt(detail.domainMax, 1)})`;
    }
    case 'ocv_unsupported':
      return detail.domainMin !== undefined && detail.domainMax !== undefined
        ? `Obciążenie R_ext (OCV / ∞ Ω wykracza poza kalibrację wyłącznie na obciążeniach skończonych ${fmt(detail.domainMin, 0)}–${fmt(detail.domainMax, 0)} Ω; brak zmierzonego OCV)`
        : 'Obciążenie R_ext (OCV / ∞ Ω nie ma potwierdzenia w danych kalibracyjnych — brak pomiaru OCV)';
    case 'finite_load_unsupported': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      return `Obciążenie R_ext (${fmt(cur, 0)} Ω wykracza poza dane kalibracyjne zawierające wyłącznie OCV)`;
    }
    case 'r_ext_out_of_range': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      const hiTxt =
        detail.domainMax !== undefined && !Number.isFinite(detail.domainMax)
          ? 'OCV'
          : `${fmt(detail.domainMax, 0)} Ω`;
      return `Obciążenie R_ext (${fmt(cur, 0)} Ω poza zakresem ${fmt(detail.domainMin, 0)}–${hiTxt})`;
    }
    case 'spacing': {
      const cur = typeof detail.currentValue === 'number' ? detail.currentValue : undefined;
      return `Rozstaw elektrod (${fmt(cur, 1)} cm poza zakresem ${fmt(detail.domainMin, 1)}–${fmt(detail.domainMax, 1)} cm)`;
    }
  }
}

export interface ValidationExtraDictionary {
  readonly selectUnitPlaceholder: string;
  readonly unitConfirmRequiredBadge: string;
  readonly halfCellVoltageUnitLabel: string;
  readonly temperatureUnitLabel: string;
  readonly conductivityUnitLabel: string;
  readonly spacingUnitLabel: string;
  readonly codUnitLabel: string;
  readonly timeUnitLabel: string;
  readonly splitManualLabel: string;
  readonly splitManualUnavailableHint: string;
  readonly excludedRowsLabel: string;
  readonly manualSplitActiveNote: string;
  readonly previewErrorTitle: string;
  readonly previewCancelledMessage: string;
  readonly previewWorkerFailedMessage: string;
  readonly previewRetryBtn: string;
  readonly calibrationCancelledByEditNote: string;
  readonly reportProvenanceTitle: string;
  readonly staleReportBadge: string;
  readonly exportBlockedStaleNote: string;
  readonly exportHistoricalSnapshotBtn: string;
  readonly domainGeometryLabel: string;
  readonly domainOcvSupportLabel: string;
  readonly domainOcvMeasured: string;
  readonly domainOcvFiniteOnly: string;
  readonly domainViolationsTitle: string;
  readonly tapInspectHint: string;
  readonly unpinPointBtn: string;
  readonly dataTableSummary: string;
  readonly colCondition: string;
  readonly colSplit: string;
  readonly colLoad: string;
  readonly colReplicates: string;
  readonly colCurrentDensity: string;
  readonly colVoltage: string;
  readonly colPower: string;
  readonly colObsPredVoltage: string;
  readonly colVoltageResidual: string;
  readonly colPowerResidual: string;
  readonly colZScore: string;
  readonly splitCalShort: string;
  readonly splitValShort: string;
  readonly ocvShort: string;
}

export const VALIDATION_EXTRA_I18N: Readonly<Record<Locale, ValidationExtraDictionary>> = {
  en: {
    selectUnitPlaceholder: 'Select unit…',
    unitConfirmRequiredBadge: 'Confirm unit',
    halfCellVoltageUnitLabel: 'Half-cell V unit',
    temperatureUnitLabel: 'Temperature unit',
    conductivityUnitLabel: 'Conductivity unit',
    spacingUnitLabel: 'Spacing unit',
    codUnitLabel: 'COD unit',
    timeUnitLabel: 'Time unit',
    splitManualLabel: 'Manual (CSV)',
    splitManualUnavailableHint: 'Available when the imported CSV includes explicit calibration/validation split roles.',
    excludedRowsLabel: 'Excluded rows',
    manualSplitActiveNote: 'Preserving explicit calibration/validation split roles from CSV; excluded rows removed prior to replicate statistics.',
    previewErrorTitle: 'Validation preview failed — prior results were cleared to prevent showing stale data.',
    previewCancelledMessage: 'Validation preview job was cancelled before completing.',
    previewWorkerFailedMessage: 'Validation preview worker encountered an error.',
    previewRetryBtn: 'Retry Preview',
    calibrationCancelledByEditNote: 'In-flight calibration was cancelled because inputs changed.',
    reportProvenanceTitle: 'Report input provenance',
    staleReportBadge: 'Stale for current inputs',
    exportBlockedStaleNote: 'Current-session export and apply are blocked because inputs changed since this fit ran. Re-run calibration or export the original historical snapshot.',
    exportHistoricalSnapshotBtn: 'Export Original Historical Snapshot (JSON)',
    domainGeometryLabel: 'Geometry (A_a / A_c / V)',
    domainOcvSupportLabel: 'OCV support',
    domainOcvMeasured: 'Observed OCV included',
    domainOcvFiniteOnly: 'Finite loads only (no measured OCV)',
    domainViolationsTitle: 'Differing inputs outside calibrated domain',
    tapInspectHint: 'Tap a point or use Tab + Arrow keys to inspect exact values.',
    unpinPointBtn: 'Clear selection',
    dataTableSummary: 'Accessible data table',
    colCondition: 'Condition',
    colSplit: 'Split',
    colLoad: 'R_ext (Ω)',
    colReplicates: 'n',
    colCurrentDensity: 'j (A/m²)',
    colVoltage: 'V ± SD (mV)',
    colPower: 'P ± SD (mW/m²)',
    colObsPredVoltage: 'V obs / pred (mV)',
    colVoltageResidual: 'ΔV (mV)',
    colPowerResidual: 'ΔP (mW/m²)',
    colZScore: 'z',
    splitCalShort: 'Cal',
    splitValShort: 'Val',
    ocvShort: 'OCV',
  },
  pl: {
    selectUnitPlaceholder: 'Wybierz jednostkę…',
    unitConfirmRequiredBadge: 'Potwierdź jednostkę',
    halfCellVoltageUnitLabel: 'Jednostka półogniw',
    temperatureUnitLabel: 'Jednostka temp.',
    conductivityUnitLabel: 'Jednostka przewodn.',
    spacingUnitLabel: 'Jednostka rozstawu',
    codUnitLabel: 'Jednostka ChZT',
    timeUnitLabel: 'Jednostka czasu',
    splitManualLabel: 'Ręczny (z CSV)',
    splitManualUnavailableHint: 'Dostępny, gdy plik CSV zawiera jawne role podziału (kalibracja/walidacja).',
    excludedRowsLabel: 'Wykluczone wiersze',
    manualSplitActiveNote: 'Zachowano jawne role podziału z pliku CSV; wykluczone wiersze usunięto przed statystyką replikatów.',
    previewErrorTitle: 'Podgląd walidacji nie powiódł się — poprzednie wyniki wyczyszczono, aby nie wyświetlać nieaktualnych danych.',
    previewCancelledMessage: 'Zadanie podglądu walidacji zostało anulowane przed zakończeniem.',
    previewWorkerFailedMessage: 'Wątek roboczy podglądu walidacji zgłosił błąd.',
    previewRetryBtn: 'Ponów podgląd',
    calibrationCancelledByEditNote: 'Trwająca kalibracja została anulowana po zmianie parametrów wejściowych.',
    reportProvenanceTitle: 'Pochodzenie wejść raportu',
    staleReportBadge: 'Nieaktualny dla bieżących wejść',
    exportBlockedStaleNote: 'Zastosowanie i bieżący eksport są zablokowane, ponieważ dane wejściowe zmieniły się od czasu dopasowania. Uruchom kalibrację ponownie lub wyeksportuj oryginalny zrzut historyczny.',
    exportHistoricalSnapshotBtn: 'Eksportuj oryginalny zrzut historyczny (JSON)',
    domainGeometryLabel: 'Geometria (A_a / A_c / V)',
    domainOcvSupportLabel: 'Zakres OCV',
    domainOcvMeasured: 'Uwzględniono zmierzone OCV',
    domainOcvFiniteOnly: 'Tylko skończone obciążenia (brak pomiaru OCV)',
    domainViolationsTitle: 'Parametry wykraczające poza skalibrowaną domenę',
    tapInspectHint: 'Dotknij punktu lub użyj klawiszy Tab i strzałek, aby odczytać dokładne wartości.',
    unpinPointBtn: 'Wyczyść wybór',
    dataTableSummary: 'Dostępna tabela danych',
    colCondition: 'Warunek',
    colSplit: 'Podział',
    colLoad: 'R_ext (Ω)',
    colReplicates: 'n',
    colCurrentDensity: 'j (A/m²)',
    colVoltage: 'V ± SD (mV)',
    colPower: 'P ± SD (mW/m²)',
    colObsPredVoltage: 'V pom. / prog. (mV)',
    colVoltageResidual: 'ΔV (mV)',
    colPowerResidual: 'ΔP (mW/m²)',
    colZScore: 'z',
    splitCalShort: 'Kalib.',
    splitValShort: 'Walid.',
    ocvShort: 'OCV',
  },
};

/**
 * Polish translations for membrane/separator catalogue `.note` and `scaling.rangeBasis`
 * entries rendered in `SeparatorSelector` -> `ProvenanceDrawer` (closes Issue #22 completely).
 */
const MEMBRANE_NOTES_PL: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'nafion-117': {
    areaSpecificResistanceOhmM2:
      'Kim i in. (2007) zmierzyli 84 ± 4 Ω z membraną Nafion 117 wobec 84 ± 3 Ω bez membrany w ogniwach z katodą powietrzną (7 cm², 50 mM PBS), więc udział membrany mieścił się poniżej rozdzielczości EIS (≲ 10 Ω, tj. ≲ 70 Ω·cm² przy 2σ). Wartość domyślna mieści się w tej granicy, lecz nie jest bezpośrednim pomiarem.',
    oxygenPermeabilityMPerS:
      'Poprzednia wartość katalogowa 2,0 × 10⁻⁶ m/s nie miała oparcia w cytowanej pracy i została skorygowana do opublikowanej wartości 1,3 × 10⁻⁶ m/s. Zakres ×2/÷2 odzwierciedla rozrzut danych Nafion 117 w badaniach MFC (Oliot i in. 2016) i ma charakter poglądowy.',
    thicknessIndependentAsrFraction:
      'Przewodnictwo objętościowe kationów w Nafionie stanowi jedynie kilka procent referencyjnego oporu ASR przy obojętnym pH, dlatego ścienienie membrany głównie zwiększa przenikanie O₂ i słabo obniża opór jonowy. Dane Slade i in. (2002) (φ ≈ 0,22) dotyczą postaci H⁺ w 1 M H₂SO₄ i nie przenoszą się na obojętny elektrolit MFC. Zakres regulacji: wytłaczana seria Nafion 1100 EW od N112 (51 µm) do N117 (183 µm) wg Slade i in. (2002).',
  },
  'ultrex-cmi7000': {
    areaSpecificResistanceOhmM2:
      'Kim i in. (2007) zmierzyli 84 ± 2 Ω z membraną CMI-7000 wobec 84 ± 3 Ω bez membrany (7 cm²), więc udział membrany nie został wyodrębniony. Rozcieńczony bufor podnosi opór względem karty katalogowej w 0,5 M NaCl.',
  },
  'ceramic-terracotta': {
    thicknessIndependentAsrFraction:
      'Rodzaj gliny, porowatość i wypał wpływają na ASR silniej niż sama grubość ścianki (Winfield i in. porównywali ścianki 4–18 mm); to prawo utrzymuje stały materiał i nie szereguje różnych glin. Zakres regulacji: ścianki ceramiczne 3, 5, 7 i 8,5 mm badane przez Beherę i Ghangrekara (2011).',
  },
  membraneless: {
    oxygenPermeabilityMPerS:
      'W ogniwach bezmembranowych przenikanie O₂ obliczane jest z k_O2 warstwy GDL połączonego szeregowo z dyspersją w elektrolicie.',
    referenceThicknessM:
      'Ogniwa bezmembranowe nie mają grubości separatora; o drodze jonowej i przenikaniu O₂ decydują rozstaw elektrod i warstwa GDL.',
  },
};

export function localizeMembraneProvenanceNote(
  membraneId: string,
  rowKey: string,
  fallbackEnNote: string | undefined,
  locale: Locale
): string | undefined {
  if (locale !== 'pl') return fallbackEnNote;
  const translated = MEMBRANE_NOTES_PL[membraneId]?.[rowKey];
  if (translated) return translated;
  return fallbackEnNote ? localizeNumericText(fallbackEnNote, locale) : undefined;
}

/**
 * Localizes uncertainty parameter audit labels (both sampled and excluded) for Polish UI.
 */
export function localizeUncertaintyParamLabel(
  paramId: string,
  fallbackLabel: string,
  locale: Locale,
  t: TranslationDictionary,
  context?: {
    anodeId?: string;
    cathodeId?: string;
    gdlId?: string;
    membraneId?: string;
    microbeName?: string;
  }
): string {
  if (locale !== 'pl') return fallbackLabel;
  const f = t.research.provenanceInspector.fields;
  const anodeName = context?.anodeId
    ? (t.research.materialLabels.anodes[context.anodeId]?.name ?? context.anodeId)
    : undefined;
  const cathodeName = context?.cathodeId
    ? (t.research.materialLabels.cathodes[context.cathodeId]?.name ?? context.cathodeId)
    : undefined;
  const gdlName = context?.gdlId
    ? (t.research.materialLabels.gdls[context.gdlId]?.name ?? context.gdlId)
    : undefined;
  const memName = context?.membraneId
    ? getMembraneMaterial(context.membraneId).namePl
    : undefined;

  switch (paramId) {
    case 'gdl.porosity':
      return t.parameters.overrideGdlPorosity;
    case 'gdl.tortuosity':
      return f.gdlTortuosity;
    case 'gdl.thicknessM':
      return f.gdlThickness;
    case 'gdl.waterSaturation':
      return f.gdlSaturation;
    case 'gdl.catalystLiquidFilmM':
      return f.gdlLiquidFilm;
    case 'gdl.contactAsrOhmM2':
      return f.gdlContactAsr;
    case 'gdl.measuredOxygenTransferCoeffMPerS':
      return gdlName ? `${f.gdlTransferCoeff} (${gdlName})` : f.gdlTransferCoeff;
    case 'membrane.areaSpecificResistanceOhmM2':
      return memName ? `${f.membraneAsr} (${memName})` : f.membraneAsr;
    case 'electrolyte.conductivityEaJPerMol':
      return 'Energia aktywacji przewodności elektrolitu E_a,σ';
    case 'anode.porosity':
      return anodeName ? `${f.porosity} (${anodeName})` : f.porosity;
    case 'anode.volumetricSurfaceAreaM2PerM3':
      return anodeName ? `${f.volumetricArea} (${anodeName})` : f.volumetricArea;
    case 'anode.exchangeCurrentDensityApm2':
      return anodeName ? `Prąd wymiany anody i_0,a (${anodeName})` : 'Prąd wymiany anody i_0,a';
    case 'anode.effectivePorousConductivitySPerM':
      return anodeName ? `${f.effectivePorousConductivity} (${anodeName})` : f.effectivePorousConductivity;
    case 'cathode.exchangeCurrentDensityApm2':
      return cathodeName ? `Prąd wymiany ORR katody i_0,c (${cathodeName})` : 'Prąd wymiany ORR katody i_0,c';
    case 'cathode.transferCoefficientAlpha':
      return cathodeName ? `${f.alphaCathodic} (${cathodeName})` : f.alphaCathodic;
    case 'microbe.activityMultiplier':
      return context?.microbeName
        ? `Mnożnik aktywności elektrogennej (${context.microbeName})`
        : 'Mnożnik aktywności elektrogennej';
    case 'microbe.maxSpecificGrowthRatePerS':
      return context?.microbeName
        ? `${f.muMax} (${context.microbeName})`
        : f.muMax;
    default:
      return fallbackLabel;
  }
}

/** Localizes controlled-matrix baseline disclosure tooltip text cleanly for Polish UI. */
export function localizeMatrixBaselineDisclosure(
  fallbackEn: string,
  locale: Locale,
  t: TranslationDictionary,
  opts: {
    category: 'anode' | 'cathode' | 'microbe' | 'substrate';
    anodeThicknessMm: number;
    anodeAreaCm2: number;
    surfaceTreatmentId: string;
    gdlId: string;
    substrateType: 'acetate' | 'lactate' | 'glucose' | 'wastewater';
  }
): string {
  if (locale !== 'pl') return fallbackEn;
  if (opts.category === 'anode') {
    const trName = t.research.materialLabels.treatments[opts.surfaceTreatmentId]?.name ?? opts.surfaceTreatmentId;
    return `Wspólne L_a = ${formatFixedLocale(opts.anodeThicknessMm, 1, 'pl')} mm, A_a = ${formatFixedLocale(opts.anodeAreaCm2, 0, 'pl')} cm², obróbka: ${trName}`;
  }
  if (opts.category === 'cathode') {
    const gdlName = t.research.materialLabels.gdls[opts.gdlId]?.name ?? opts.gdlId;
    const refMatch = fallbackEn.match(/L_ref=([0-9.]+)/);
    if (refMatch) {
      return `Katalogowe obciążenie referencyjne L_ref = ${localizeNumericText(refMatch[1], 'pl')} mg/cm² na wspólnym GDL (${gdlName})`;
    }
    return `Katoda lita / bez katalizatora (L_cat = nd.) na wspólnym GDL (${gdlName})`;
  }
  if (opts.category === 'microbe') {
    const compatMatch = fallbackEn.match(/(\d+)%/);
    const subName = t.parameters.substrates[opts.substrateType];
    return `Wspólny substrat: ${subName}${compatMatch ? ` (zgodność ${compatMatch[1]}%)` : ''}`;
  }
  const compatMatch = fallbackEn.match(/(\d+)%/);
  const inocMatch = fallbackEn.match(/inoculum=([^(]+)/);
  const inocName = inocMatch ? inocMatch[1].trim() : '';
  return `Wspólne inokulum: ${inocName}${compatMatch ? ` (zgodność ${compatMatch[1]}%)` : ''}`;
}
