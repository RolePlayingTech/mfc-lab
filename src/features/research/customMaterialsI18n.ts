import type {
  CustomAnodeSolverParamKey,
  CustomAnodeStructureClass,
  CustomAnodeThicknessBasis,
  CustomAnodeThicknessMode,
  CustomParameterStatus,
} from '../../data/catalogs/customMaterials.ts';
import type { Locale } from '../../i18n/types.ts';

export interface CustomMaterialsDictionary {
  readonly sectionTitle: string;
  readonly openWorkbenchBtn: string;
  readonly closeWorkbenchBtn: string;
  readonly subtitle: string;
  readonly localOnlyBadge: string;
  readonly airCathodeFocusNote: string;
  readonly hcellContextNote: string;
  readonly switchToAirCathodeBtn: string;
  readonly activeCustomBadge: string;
  readonly revisionBadgePrefix: string;
  readonly hashBadgePrefix: string;
  readonly illustrativeTemplateBadge: string;
  readonly archivedBadge: string;
  readonly emptyLibraryNote: string;
  readonly showArchivedToggle: string;
  readonly createSectionTitle: string;
  readonly createBlankBtn: string;
  readonly duplicateBuiltInLabel: string;
  readonly duplicateBuiltInBtn: string;
  readonly templatesLabel: string;
  readonly loadTemplateBtn: string;
  readonly templateDisclaimer: string;
  readonly useInLabBtn: string;
  readonly activeInLabLabel: string;
  readonly compareVsRefBtn: string;
  readonly editNewRevBtn: string;
  readonly historyBtn: string;
  readonly archiveBtn: string;
  readonly unarchiveBtn: string;
  readonly editorTitleNew: string;
  readonly editorTitleEdit: string;
  readonly editorRevisionNote: string;
  readonly identityHeading: string;
  readonly nameLabel: string;
  readonly sampleCodeLabel: string;
  readonly structureClassLabel: string;
  readonly colorLabel: string;
  readonly fallbackBaselineLabel: string;
  readonly fallbackNoneOption: string;
  readonly fallbackHelp: string;
  readonly solverSectionTitle: string;
  readonly solverSectionSubtitle: string;
  readonly thicknessSectionTitle: string;
  readonly thicknessModeLabel: string;
  readonly thicknessBasisLabel: string;
  readonly thicknessMinLabel: string;
  readonly thicknessMaxLabel: string;
  readonly valueCol: string;
  readonly statusCol: string;
  readonly sourceCol: string;
  readonly unitCol: string;
  readonly domainPrefix: string;
  readonly unknownPlaceholder: string;
  readonly unknownNotZeroNotice: string;
  readonly inheritedBannerTitle: string;
  readonly charSectionTitle: string;
  readonly charQuarantineBanner: string;
  readonly precursorLabel: string;
  readonly batchIdLabel: string;
  readonly variantLabel: string;
  readonly pyrolysisTempLabel: string;
  readonly pyrolysisAtmLabel: string;
  readonly activationLabel: string;
  readonly betAreaLabel: string;
  readonly betStatusLabel: string;
  readonly ramanLabel: string;
  readonly elementalLabel: string;
  readonly contactAngleLabel: string;
  readonly bulkDensityLabel: string;
  readonly sourceLinkLabel: string;
  readonly labNotesLabel: string;
  readonly saveNewProfileBtn: string;
  readonly saveNewRevisionBtn: string;
  readonly saveAndActivateBtn: string;
  readonly cancelEditorBtn: string;
  readonly validationBlockedTitle: string;
  readonly invalidNumberError: string;
  readonly invalidThicknessRangeError: string;
  readonly invalidCharNumberError: string;
  readonly historyTitle: string;
  readonly historyImmutableNote: string;
  readonly historyActivateRevBtn: string;
  readonly compareTitle: string;
  readonly compareSubtitle: string;
  readonly compareTargetLabel: string;
  readonly compareBuiltInGroup: string;
  readonly compareCustomGroup: string;
  readonly compareExportJsonBtn: string;
  readonly compareExportCsvBtn: string;
  readonly compareExportSvgBtn: string;
  readonly comparePlotTitle: string;
  readonly comparePlotAriaLabel: string;
  readonly compareMetricCol: string;
  readonly compareCustomCol: string;
  readonly compareRefCol: string;
  readonly compareDeltaCol: string;
  readonly compareFixedPower: string;
  readonly comparePeakPower: string;
  readonly compareOptimalLoad: string;
  readonly compareVoltage: string;
  readonly compareOhmicR: string;
  readonly compareCe: string;
  readonly compareLimiting: string;
  readonly compareStrippedOverridesPrefix: string;
  readonly compareCloseBtn: string;
  readonly ioSectionTitle: string;
  readonly csvNarrowerNotice: string;
  readonly exportJsonBtn: string;
  readonly exportCsvBtn: string;
  readonly importFileBtn: string;
  readonly importSuccessPrefix: string;
  readonly importSkippedSuffix: string;
  readonly importErrorTitle: string;
  readonly statuses: Readonly<Record<CustomParameterStatus, string>>;
  readonly thicknessModes: Readonly<Record<CustomAnodeThicknessMode, string>>;
  readonly thicknessBases: Readonly<Record<CustomAnodeThicknessBasis, string>>;
  readonly structureClasses: Readonly<Record<CustomAnodeStructureClass, string>>;
  readonly solverParams: Readonly<
    Record<
      CustomAnodeSolverParamKey,
      {
        readonly label: string;
        readonly scopeTag: string;
      }
    >
  >;
}

export const CUSTOM_MATERIALS_I18N: Readonly<Record<Locale, CustomMaterialsDictionary>> = {
  en: {
    sectionTitle: 'My materials',
    openWorkbenchBtn: 'My materials',
    closeWorkbenchBtn: 'Hide workbench',
    subtitle:
      'Create, version, compare, and export local Air-Cathode anode profiles with explicit SI provenance and immutable revisions.',
    localOnlyBadge: 'Local-only · Private',
    airCathodeFocusNote:
      'Built for Air-Cathode anodes across L1 & L2; edits always mint a new immutable revision without altering historical saved runs.',
    hcellContextNote:
      'Current reactor is Dual-Chamber H-Cell. Custom anode profiles are designed for the Air-Cathode workflow first; you can still manage/edit them here or switch to Air-Cathode to compare.',
    switchToAirCathodeBtn: 'Switch to Air-Cathode',
    activeCustomBadge: 'Custom anode',
    revisionBadgePrefix: 'rev',
    hashBadgePrefix: 'hash',
    illustrativeTemplateBadge: 'Illustrative template',
    archivedBadge: 'Archived',
    emptyLibraryNote:
      'No custom anode profiles saved locally yet. Start from a blank profile (all unknown), duplicate a built-in reference, or load an illustrative waste-derived carbon template.',
    showArchivedToggle: 'Show archived',
    createSectionTitle: 'Create custom anode profile',
    createBlankBtn: '+ Blank (all unknown)',
    duplicateBuiltInLabel: 'Duplicate built-in reference',
    duplicateBuiltInBtn: 'Duplicate',
    templatesLabel: 'Illustrative waste-derived carbon templates',
    loadTemplateBtn: 'Load template',
    templateDisclaimer:
      'Hypothetical documentation examples only (apple pomace, brewer’s spent grain, spent coffee grounds) — NOT measured lab claims. Precursor & BET metadata never drive solver outputs.',
    useInLabBtn: 'Use in lab',
    activeInLabLabel: 'Active in lab',
    compareVsRefBtn: 'Compare vs ref',
    editNewRevBtn: 'Edit (new rev)',
    historyBtn: 'History',
    archiveBtn: 'Archive',
    unarchiveBtn: 'Restore',
    editorTitleNew: 'New custom anode profile',
    editorTitleEdit: 'Edit profile (mints next immutable revision)',
    editorRevisionNote:
      'Saving creates a brand-new immutable revision and keeps all previously saved runs, manifests, and calibration signatures pinned to earlier revisions.',
    identityHeading: 'Profile identity',
    nameLabel: 'Material name',
    sampleCodeLabel: 'Sample ID / batch code',
    structureClassLabel: 'Structure class',
    colorLabel: '3D/2D color',
    fallbackBaselineLabel: 'Fallback reference baseline for unknown parameters',
    fallbackNoneOption: 'None — strict mode (block unknown solver inputs)',
    fallbackHelp:
      'Unknown is never treated as 0. Leave unset to block incomplete profiles, or explicitly opt in to a named built-in reference baseline (every inherited parameter is disclosed).',
    solverSectionTitle: 'Solver-active anode parameters (SI)',
    solverSectionSubtitle:
      'Only these typed quantities enter L1/L2 equations. Mark unmeasured values as "Unknown" rather than entering 0.',
    thicknessSectionTitle: 'Thickness & compression domain',
    thicknessModeLabel: 'Thickness mode',
    thicknessBasisLabel: 'Measurement basis',
    thicknessMinLabel: 'Min L_a (mm)',
    thicknessMaxLabel: 'Max L_a (mm)',
    valueCol: 'Value',
    statusCol: 'Status',
    sourceCol: 'Source / method',
    unitCol: 'Unit',
    domainPrefix: 'Valid domain',
    unknownPlaceholder: 'unknown (null)',
    unknownNotZeroNotice: 'Unknown ≠ 0: missing active parameters require a value or explicit fallback baseline.',
    inheritedBannerTitle: 'Explicitly inherited from fallback reference',
    charSectionTitle: 'Information-only characterization (quarantined from solver)',
    charQuarantineBanner:
      'Strictly descriptive laboratory metadata. Changing precursor, pyrolysis temperature, N₂ BET area, Raman I_D/I_G, or notes NEVER alters L0, L1, or L2 solver outputs.',
    precursorLabel: 'Precursor / feedstock',
    batchIdLabel: 'Batch ID',
    variantLabel: 'Variant / treatment label',
    pyrolysisTempLabel: 'Pyrolysis T (°C)',
    pyrolysisAtmLabel: 'Atmosphere (e.g. N₂, Ar)',
    activationLabel: 'Activation / doping treatment',
    betAreaLabel: 'N₂ BET surface area (m²/g · info-only)',
    betStatusLabel: 'BET provenance status',
    ramanLabel: 'Raman I_D/I_G ratio',
    elementalLabel: 'Elemental composition',
    contactAngleLabel: 'Water contact angle (deg)',
    bulkDensityLabel: 'Bulk density (kg/m³)',
    sourceLinkLabel: 'Source citation / lab notebook link',
    labNotesLabel: 'Laboratory notes',
    saveNewProfileBtn: 'Save rev 1',
    saveNewRevisionBtn: 'Save new revision',
    saveAndActivateBtn: 'Save & use in lab',
    cancelEditorBtn: 'Cancel',
    validationBlockedTitle: 'Fix validation issues before activating in solver:',
    invalidNumberError: 'enter a finite number or set status to Unknown.',
    invalidThicknessRangeError: 'Adjustable thickness range requires finite Min < Max (mm).',
    invalidCharNumberError: 'invalid numeric value',
    historyTitle: 'Immutable revision history',
    historyImmutableNote:
      'Every revision is permanently recorded with its deterministic content hash. Historical runs stay bound to their exact revision.',
    historyActivateRevBtn: 'Use this rev',
    compareTitle: 'Matched reference comparison',
    compareSubtitle:
      'Evaluated under identical active operating conditions, geometry, cathode, GDL, and electrolyte (anode-scoped overrides stripped).',
    compareTargetLabel: 'Compare against reference or variant',
    compareBuiltInGroup: 'Built-in references',
    compareCustomGroup: 'My custom anodes',
    compareExportJsonBtn: 'Export compare JSON',
    compareExportCsvBtn: 'Export compare CSV',
    compareExportSvgBtn: 'Export compare SVG',
    comparePlotTitle: 'Matched polarization & power comparison',
    comparePlotAriaLabel: 'Matched anode comparison polarization and power curves',
    compareMetricCol: 'Metric',
    compareCustomCol: 'Custom (A)',
    compareRefCol: 'Reference (B)',
    compareDeltaCol: 'Δ (A − B)',
    compareFixedPower: 'Fixed-load P/A_a',
    comparePeakPower: 'Peak power P_max/A_a',
    compareOptimalLoad: 'Optimal load R_opt',
    compareVoltage: 'Cell voltage V',
    compareOhmicR: 'Internal R_ohm',
    compareCe: 'Instantaneous CE',
    compareLimiting: 'Limiting regime',
    compareStrippedOverridesPrefix: 'Anode overrides stripped for clean comparison',
    compareCloseBtn: 'Close',
    ioSectionTitle: 'Reproducible local export & import',
    csvNarrowerNotice:
      'JSON is the lossless archive (full revision history, hashes, per-quantity uncertainty/methods/ranges, and archive flags). CSV exports the latest revision per material in tabular SI format.',
    exportJsonBtn: 'Export JSON',
    exportCsvBtn: 'Export CSV',
    importFileBtn: 'Import JSON / CSV',
    importSuccessPrefix: 'Imported custom profile(s)',
    importSkippedSuffix: 'identical duplicate(s) skipped',
    importErrorTitle: 'Import rejected — validation errors:',
    statuses: {
      measured: 'Measured',
      fitted: 'Fitted',
      assumed: 'Assumed',
      illustrative: 'Illustrative',
      unknown: 'Unknown',
    },
    thicknessModes: {
      fixed: 'Fixed thickness (reference only)',
      adjustable: 'Adjustable domain',
    },
    thicknessBases: {
      dry_nominal: 'Dry nominal',
      wet_uncompressed: 'Wet uncompressed',
      compressed_in_cell: 'Compressed in cell',
    },
    structureClasses: {
      planar: 'Planar solid',
      cloth: 'Woven cloth',
      felt: 'Porous felt',
      paper: 'Carbon paper',
      brush: '3D fiber brush',
      granular: 'Granular / biochar bed',
      foam: '3D porous foam',
      coated: 'Coated support',
    },
    solverParams: {
      exchangeCurrentDensityApm2: { label: 'Anode exchange current i₀,a', scopeTag: 'L1 + L2' },
      transferCoefficientAlpha: { label: 'Anodic transfer coeff α_a', scopeTag: 'L1 + L2' },
      bioAccessibleAreaFactor: { label: 'Biofilm-accessible area factor', scopeTag: 'L1' },
      areaSpecificResistanceOhmM2: { label: 'Anode sheet ASR', scopeTag: 'L1' },
      contactResistanceOhmM2: { label: 'Extra collector contact ASR', scopeTag: 'L1 + L2' },
      porosity: { label: 'Open porosity ε_a', scopeTag: 'L2' },
      tortuosity: { label: 'Pore tortuosity τ_a', scopeTag: 'L2' },
      volumetricSurfaceAreaM2PerM3: { label: 'Volumetric area a_s', scopeTag: 'L2' },
      effectiveSolidConductivitySPerM: { label: 'Effective porous σ_eff', scopeTag: 'L2' },
      referenceThicknessM: { label: 'Reference thickness L_a,ref', scopeTag: 'L1 + L2' },
    },
  },
  pl: {
    sectionTitle: 'Moje materiały',
    openWorkbenchBtn: 'Moje materiały',
    closeWorkbenchBtn: 'Ukryj warsztat',
    subtitle:
      'Twórz, wersjonuj, porównuj i eksportuj lokalne profile anod do ogniw Air-Cathode z jawnym pochodzeniem SI i niezmiennymi rewizjami.',
    localOnlyBadge: 'Tylko lokalnie · Prywatne',
    airCathodeFocusNote:
      'Zaprojektowane dla anod Air-Cathode w L1 i L2; każda edycja tworzy nową niezmienną rewizję bez zmiany zapisanych przebiegów historycznych.',
    hcellContextNote:
      'Aktywny reaktor to ogniwo H-Cell. Własne profile anod są przeznaczone najpierw dla przepływu Air-Cathode; możesz nimi zarządzać tutaj lub przełączyć się na Air-Cathode.',
    switchToAirCathodeBtn: 'Przełącz na Air-Cathode',
    activeCustomBadge: 'Własna anoda',
    revisionBadgePrefix: 'rew.',
    hashBadgePrefix: 'skrót',
    illustrativeTemplateBadge: 'Szablon poglądowy',
    archivedBadge: 'Zarchiwizowany',
    emptyLibraryNote:
      'Brak lokalnych profili anod. Zacznij od pustego profilu (wszystko nieznane), zduplikuj referencję z katalogu lub wczytaj poglądowy szablon węgla z biomasy odpadowej.',
    showArchivedToggle: 'Pokaż zarchiwizowane',
    createSectionTitle: 'Utwórz własny profil anody',
    createBlankBtn: '+ Pusty (wszystko nieznane)',
    duplicateBuiltInLabel: 'Duplikuj materiał referencyjny',
    duplicateBuiltInBtn: 'Duplikuj',
    templatesLabel: 'Poglądowe szablony węgli z biomasy odpadowej',
    loadTemplateBtn: 'Wczytaj szablon',
    templateDisclaimer:
      'Wyłącznie hipotetyczne przykłady dokumentacyjne (wytłoki jabłkowe, młóto browarniane, fusy kawowe) — NIE są pomiarami laboratoryjnymi. Metadane prekursora i BET nigdy nie wpływają na solver.',
    useInLabBtn: 'Użyj w lab.',
    activeInLabLabel: 'Aktywny w lab.',
    compareVsRefBtn: 'Porównaj z ref.',
    editNewRevBtn: 'Edytuj (nowa rew.)',
    historyBtn: 'Historia',
    archiveBtn: 'Archiwizuj',
    unarchiveBtn: 'Przywróć',
    editorTitleNew: 'Nowy własny profil anody',
    editorTitleEdit: 'Edycja profilu (tworzy kolejną niezmienną rewizję)',
    editorRevisionNote:
      'Zapis tworzy nową niezmienną rewizję i zachowuje wszystkie wcześniejsze przebiegi, manifesty oraz sygnatury kalibracji przypięte do poprzednich rewizji.',
    identityHeading: 'Identyfikacja profilu',
    nameLabel: 'Nazwa materiału',
    sampleCodeLabel: 'ID próbki / kod partii',
    structureClassLabel: 'Klasa struktury',
    colorLabel: 'Kolor 3D/2D',
    fallbackBaselineLabel: 'Referencyjna baza dziedziczenia dla nieznanych parametrów',
    fallbackNoneOption: 'Brak — tryb ścisły (blokuje nieznane parametry solvera)',
    fallbackHelp:
      'Nieznany parametr nigdy nie oznacza 0. Pozostaw puste, aby blokować niepełny profil, lub jawnie wskaż bazowy materiał referencyjny (każdy odziedziczony parametr zostanie wypisany).',
    solverSectionTitle: 'Parametry anody aktywne w solverze (SI)',
    solverSectionSubtitle:
      'Wyłącznie te wielkości wchodzą do równań L1/L2. Niezmierzone wartości oznaczaj jako „Nieznany”, nie wpisuj 0.',
    thicknessSectionTitle: 'Domena grubości i ściskania',
    thicknessModeLabel: 'Tryb grubości',
    thicknessBasisLabel: 'Podstawa pomiaru',
    thicknessMinLabel: 'Min L_a (mm)',
    thicknessMaxLabel: 'Maks L_a (mm)',
    valueCol: 'Wartość',
    statusCol: 'Status',
    sourceCol: 'Źródło / metoda',
    unitCol: 'Jedn.',
    domainPrefix: 'Domena',
    unknownPlaceholder: 'nieznany (null)',
    unknownNotZeroNotice: 'Nieznany ≠ 0: brakujące parametry aktywne wymagają wartości lub jawnej bazy dziedziczenia.',
    inheritedBannerTitle: 'Jawnie odziedziczone z materiału bazowego',
    charSectionTitle: 'Charakterystyka wyłącznie informacyjna (odizolowana od solvera)',
    charQuarantineBanner:
      'Wyłącznie opisowe metadane laboratoryjne. Zmiana prekursora, temperatury pirolizy, powierzchni BET N₂, stosunku Ramana I_D/I_G ani notatek NIGDY nie zmienia wyników L0, L1 ani L2.',
    precursorLabel: 'Prekursor / surowiec',
    batchIdLabel: 'Numer partii',
    variantLabel: 'Wariant / obróbka',
    pyrolysisTempLabel: 'Temp. pirolizy (°C)',
    pyrolysisAtmLabel: 'Atmosfera (np. N₂, Ar)',
    activationLabel: 'Aktywacja / domieszkowanie',
    betAreaLabel: 'Powierzchnia BET N₂ (m²/g · tylko info)',
    betStatusLabel: 'Status pochodzenia BET',
    ramanLabel: 'Stosunek Ramana I_D/I_G',
    elementalLabel: 'Skład pierwiastkowy',
    contactAngleLabel: 'Kąt zwilżania wodą (deg)',
    bulkDensityLabel: 'Gęstość nasypowa (kg/m³)',
    sourceLinkLabel: 'Cytowanie / link do dziennika lab.',
    labNotesLabel: 'Notatki laboratoryjne',
    saveNewProfileBtn: 'Zapisz rew. 1',
    saveNewRevisionBtn: 'Zapisz nową rewizję',
    saveAndActivateBtn: 'Zapisz i użyj w lab.',
    cancelEditorBtn: 'Anuluj',
    validationBlockedTitle: 'Popraw błędy walidacji przed aktywacją w solverze:',
    invalidNumberError: 'wpisz skończoną liczbę lub ustaw status na Nieznany.',
    invalidThicknessRangeError: 'Zakres regulacji grubości wymaga skończonych wartości Min < Maks (mm).',
    invalidCharNumberError: 'nieprawidłowa wartość liczbowa',
    historyTitle: 'Niezmienna historia rewizji',
    historyImmutableNote:
      'Każda rewizja jest trwale zapisana ze swoim deterministycznym skrótem treści. Historyczne przebiegi pozostają przypięte do swojej dokładnej rewizji.',
    historyActivateRevBtn: 'Użyj tej rew.',
    compareTitle: 'Dopasowane porównanie referencyjne',
    compareSubtitle:
      'Obliczone w identycznych warunkach pracy, geometrii, katodzie, GDL i elektrolicie (nadpisania anodowe zostały odizolowane).',
    compareTargetLabel: 'Porównaj z referencją lub wariantem',
    compareBuiltInGroup: 'Referencje katalogowe',
    compareCustomGroup: 'Moje własne anody',
    compareExportJsonBtn: 'Eksport porównania JSON',
    compareExportCsvBtn: 'Eksport porównania CSV',
    compareExportSvgBtn: 'Eksport wykresu SVG',
    comparePlotTitle: 'Dopasowane porównanie polaryzacji i mocy',
    comparePlotAriaLabel: 'Dopasowane krzywe polaryzacji i mocy porównania anod',
    compareMetricCol: 'Metryka',
    compareCustomCol: 'Własny (A)',
    compareRefCol: 'Referencja (B)',
    compareDeltaCol: 'Δ (A − B)',
    compareFixedPower: 'Moc P/A_a przy R_ext',
    comparePeakPower: 'Moc maks. P_max/A_a',
    compareOptimalLoad: 'Optymalne R_opt',
    compareVoltage: 'Napięcie ogniwa V',
    compareOhmicR: 'Opór wewn. R_ohm',
    compareCe: 'Chwilowe CE',
    compareLimiting: 'Reżim ograniczający',
    compareStrippedOverridesPrefix: 'Odizolowane nadpisania anodowe dla czystego porównania',
    compareCloseBtn: 'Zamknij',
    ioSectionTitle: 'Powtarzalny eksport i import lokalny',
    csvNarrowerNotice:
      'JSON jest bezstratnym archiwum (pełna historia rewizji, skróty, niepewności, metody, zakresy i flagi archiwizacji). CSV eksportuje najnowszą rewizję każdego materiału w tabelarycznym formacie SI.',
    exportJsonBtn: 'Eksport JSON',
    exportCsvBtn: 'Eksport CSV',
    importFileBtn: 'Import JSON / CSV',
    importSuccessPrefix: 'Zaimportowano profile własne',
    importSkippedSuffix: 'identycznych duplikatów pominięto',
    importErrorTitle: 'Import odrzucony — błędy walidacji:',
    statuses: {
      measured: 'Zmierzony',
      fitted: 'Dopasowany',
      assumed: 'Założony',
      illustrative: 'Poglądowy',
      unknown: 'Nieznany',
    },
    thicknessModes: {
      fixed: 'Stała grubość (tylko referencja)',
      adjustable: 'Zakres regulacji',
    },
    thicknessBases: {
      dry_nominal: 'Na sucho (nominalna)',
      wet_uncompressed: 'Mokry, bez ściskania',
      compressed_in_cell: 'Ściśnięty w ogniwie',
    },
    structureClasses: {
      planar: 'Płyta płaska',
      cloth: 'Tkanina węglowa',
      felt: 'Filc porowaty',
      paper: 'Papier węglowy',
      brush: 'Szczotka włóknowa 3D',
      granular: 'Złoże ziarniste / biowęgiel',
      foam: 'Piana porowata 3D',
      coated: 'Powłoka na nośniku',
    },
    solverParams: {
      exchangeCurrentDensityApm2: { label: 'Prąd wymiany anody i₀,a', scopeTag: 'L1 + L2' },
      transferCoefficientAlpha: { label: 'Wsp. przeniesienia α_a', scopeTag: 'L1 + L2' },
      bioAccessibleAreaFactor: { label: 'Wsp. powierzchni dla biofilmu', scopeTag: 'L1' },
      areaSpecificResistanceOhmM2: { label: 'Opór powierzchniowy anody ASR', scopeTag: 'L1' },
      contactResistanceOhmM2: { label: 'Dodatkowy opór stykowy ASR', scopeTag: 'L1 + L2' },
      porosity: { label: 'Porowatość otwarta ε_a', scopeTag: 'L2' },
      tortuosity: { label: 'Krętość porów τ_a', scopeTag: 'L2' },
      volumetricSurfaceAreaM2PerM3: { label: 'Powierzchnia objętościowa a_s', scopeTag: 'L2' },
      effectiveSolidConductivitySPerM: { label: 'Efektywna przewodność σ_eff', scopeTag: 'L2' },
      referenceThicknessM: { label: 'Grubość referencyjna L_a,ref', scopeTag: 'L1 + L2' },
    },
  },
};
