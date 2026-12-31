import { useMemo, useRef, useState } from 'react';
import {
  type CustomCathodeChemistryClass,
  type CustomCathodeLibraryStore,
  type CustomCathodeProfileDraft,
  type CustomCathodeProfileRevision,
  type CustomMembraneLibraryStore,
  type CustomMembraneProfileDraft,
  type CustomMembraneProfileRevision,
  type CustomMembraneThicknessMode,
  type CustomMembraneThicknessState,
  createCustomCathodeProfile,
  createCustomCathodeRevision,
  createCustomMembraneProfile,
  createCustomMembraneRevision,
  exportCustomCathodeLibraryJson,
  exportCustomMembraneLibraryJson,
  formatCustomCathodeTafelHint,
  getLatestCustomCathodeRevisions,
  getLatestCustomMembraneRevisions,
  parseImportedCustomCathodeJson,
  parseImportedCustomMembraneJson,
  setCustomCathodeArchivedInStore,
  setCustomMembraneArchivedInStore,
  upsertCustomCathodeInStore,
  upsertCustomMembraneInStore,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from '../../data/catalogs/customComponents.ts';
import {
  type CustomAnodeLibraryStore,
  type CustomAnodeProfileDraft,
  type CustomAnodeProfileRevision,
  type CustomAnodeStructureClass,
  type CustomAnodeThicknessBasis,
  type CustomParameterStatus,
  createCustomAnodeProfile,
  createCustomAnodeRevision,
  getLatestCustomAnodeRevisions,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
  setCustomAnodeArchivedInStore,
  upsertCustomAnodeRevisionInStore,
  validateCustomAnodeProfile,
} from '../../data/catalogs/customMaterials.ts';
import {
  isCustomLibrarySessionOnly,
  type CustomLibraryKind,
  type CustomLibraryPersistenceState,
  type CustomLibraryPersistResult,
} from '../../data/catalogs/customPersistence.ts';
import {
  ANODE_MATERIALS,
  CATHODE_MATERIALS,
  createCustomAnodeDraftFromBuiltIn,
  createCustomCathodeDraftFromBuiltIn,
  createCustomMembraneDraftFromBuiltIn,
  MEMBRANE_MATERIALS,
  validateCustomAnodeResolverContract,
} from '../../data/catalogs/materials.ts';
import { formatFixedLocale } from '../../i18n/format.ts';
import type { Locale, TranslationDictionary } from '../../i18n/types.ts';
import type { ModelFidelity, SimulationConfig } from '../../simulation/types.ts';
import {
  formatCustomMaterialDisplayName,
  formatCustomRevisionMetadata,
} from './customMaterialDisplay.ts';
import { CustomPersistenceBanner } from './CustomPersistenceBanner.tsx';
import { downloadBlobSafe, MAX_IMPORT_FILE_BYTES } from './researchI18n.ts';

export type CustomComponentTab = 'anode' | 'cathode' | 'membrane';

interface QuickCustomMaterialPanelProps {
  readonly activeTab: CustomComponentTab;
  readonly onChangeTab: (tab: CustomComponentTab) => void;
  readonly config: SimulationConfig;
  readonly t: TranslationDictionary;
  readonly locale: Locale;
  readonly anodeLibrary: CustomAnodeLibraryStore;
  readonly cathodeLibrary: CustomCathodeLibraryStore;
  readonly membraneLibrary: CustomMembraneLibraryStore;
  readonly onUpdateAnodeLibrary: (
    next: CustomAnodeLibraryStore
  ) => CustomLibraryPersistResult | void;
  readonly onUpdateCathodeLibrary: (
    next: CustomCathodeLibraryStore
  ) => CustomLibraryPersistResult | void;
  readonly onUpdateMembraneLibrary: (
    next: CustomMembraneLibraryStore
  ) => CustomLibraryPersistResult | void;
  readonly persistenceState?: CustomLibraryPersistenceState;
  readonly onRetryPersist?: (library: CustomLibraryKind) => CustomLibraryPersistResult;
  readonly onExportRecovery?: (library: CustomLibraryKind) => void;
  /** Suppresses the embedded CustomPersistenceBanner when parent already renders one above. */
  readonly suppressEmbeddedPersistenceBanner?: boolean;
  readonly onActivateCustomAnode: (rev: CustomAnodeProfileRevision) => void;
  readonly onActivateCustomCathode: (rev: CustomCathodeProfileRevision) => void;
  readonly onActivateCustomMembrane: (rev: CustomMembraneProfileRevision) => void;
  readonly onDeactivateActiveAnode?: () => void;
  readonly onDeactivateActiveCathode?: () => void;
  readonly onDeactivateActiveMembrane?: () => void;
  readonly onSwitchFidelity: (fidelity: ModelFidelity) => void;
  readonly onOpenAdvancedAnodeWorkbench: () => void;
  readonly onClose: () => void;
}

const QUICK_STATUSES: readonly Exclude<CustomParameterStatus, 'unknown'>[] = [
  'measured',
  'assumed',
  'fitted',
] as const;

function parseNum(raw: string): number {
  const s = raw.trim().replace(',', '.');
  if (!s) return Number.NaN;
  return Number(s);
}

function fmtInput(val: number | null | undefined, digits = 4): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  const abs = Math.abs(val);
  if (abs !== 0 && (abs < 1e-4 || abs >= 1e6)) return val.toExponential(2);
  return String(Number(val.toPrecision(digits)));
}

interface QuickCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly closeBtn: string;
  readonly tabs: Readonly<Record<CustomComponentTab, string>>;
  readonly levelBadgePrefix: string;
  readonly l0NoticeTitle: string;
  readonly l0NoticeBody: string;
  readonly switchToL1Btn: string;
  readonly switchToL2Btn: string;
  readonly l1Notice: string;
  readonly l2AnodeNotice: string;
  readonly l2CathodeMembraneNotice: string;
  readonly templateLabel: string;
  readonly applyTemplateBtn: string;
  readonly nameLabel: string;
  readonly colorLabel: string;
  readonly statusLabels: Readonly<Record<CustomParameterStatus, string>>;
  readonly saveAndUseBtn: string;
  readonly saveNewRevAndUseBtn: string;
  readonly cancelEditBtn: string;
  readonly savedHeading: string;
  readonly noSavedYet: string;
  readonly useBtn: string;
  readonly activeBadge: string;
  readonly editBtn: string;
  readonly archiveBtn: string;
  readonly advancedAnodeLink: string;
  readonly localPrivacyNote: string;
  readonly editingRevBanner: string;
  readonly l1GroupTitle: string;
  readonly l2GroupTitle: string;
  readonly estimateTauBtn: string;
  readonly tafelPreviewPrefix: string;
  readonly coatedCheckbox: string;
  readonly adjustableThicknessCheckbox: string;
  readonly unknownKo2Checkbox: string;
  readonly thicknessStateLabel: string;
  readonly thicknessStates: {
    readonly dry_nominal: string;
    readonly wet_uncompressed: string;
    readonly compressed_in_cell: string;
    readonly as_supplied: string;
  };
  readonly chemistryLabel: string;
  readonly chemistryLabels: Readonly<Record<CustomCathodeChemistryClass, string>>;
  readonly structureLabel: string;
  readonly structureLabels: Readonly<Record<CustomAnodeStructureClass, string>>;
  readonly notesLabel: string;
  readonly notesPlaceholder: string;
  readonly errorPrefix: string;
  readonly anodeFields: {
    readonly asr: { readonly label: string; readonly hint: string };
    readonly i0: { readonly label: string; readonly hint: string };
    readonly bioAccess: { readonly label: string; readonly hint: string };
    readonly thickness: { readonly label: string; readonly hintL1: string; readonly hintL2: string };
    readonly porosity: { readonly label: string; readonly hint: string };
    readonly tortuosity: { readonly label: string; readonly hint: string };
    readonly volArea: { readonly label: string; readonly hint: string };
    readonly conductivity: { readonly label: string; readonly hint: string };
    readonly thickMin: string;
    readonly thickMax: string;
  };
  readonly cathodeFields: {
    readonly i0: { readonly label: string; readonly hint: string };
    readonly alpha: { readonly label: string; readonly hint: string };
    readonly asr: { readonly label: string; readonly hint: string };
    readonly loading: { readonly label: string; readonly hint: string };
    readonly halfLoading: { readonly label: string; readonly hint: string };
  };
  readonly membraneFields: {
    readonly thickness: { readonly label: string; readonly hint: string };
    readonly asr: { readonly label: string; readonly hint: string };
    readonly ko2: { readonly label: string; readonly hint: string };
    readonly phi: { readonly label: string; readonly hint: string };
    readonly thickMin: string;
    readonly thickMax: string;
  };
}

const COPY: Readonly<Record<Locale, QuickCopy>> = {
  pl: {
    title: 'Dodaj własny materiał (lokalnie w przeglądarce)',
    subtitle:
      'Wprowadź kluczowe parametry mierzalne na próbce lub założone z bazy — zestaw pól dopasowuje się do aktywnego poziomu modelu (L0 / L1 / L2).',
    closeBtn: 'Zamknij',
    tabs: {
      anode: 'Anoda (elektroda)',
      cathode: 'Katoda',
      membrane: 'Membrana / separator',
    },
    levelBadgePrefix: 'Aktywny poziom modelu',
    l0NoticeTitle: 'Tryb L0 (obwód analityczny) nie używa właściwości materiałów',
    l0NoticeBody:
      'W L0 prąd zależy wyłącznie od ręcznego E_oc, R_int i R_ext. Możesz zapisać profil na zapas albo od razu przełączyć laboratorium na L1 lub L2, aby zobaczyć aktywne parametry fizyczne.',
    switchToL1Btn: 'Przełącz na L1',
    switchToL2Btn: 'Przełącz na L2',
    l1Notice:
      'W L1 aktywne są skupione parametry elektrochemiczne i oporowe (0D). Parametry porów anody 1D pojawią się po przełączeniu na L2.',
    l2AnodeNotice:
      'W L2 oprócz parametrów L1 podajesz mierzalną strukturę porów anody (ε, τ, a_s, σ_eff) rozwiązywaną w 1D FVM (N = 40).',
    l2CathodeMembraneNotice:
      'W L2 katoda i membrana korzystają z tych samych parametrów fizycznych co w L1 — zmiany działają od razu w sprzężonym solverze 1D.',
    templateLabel: 'Skopiuj wartości startowe z katalogu',
    applyTemplateBtn: 'Wypełnij z bazy',
    nameLabel: 'Nazwa własnego materiału',
    colorLabel: 'Kolor w podglądzie 3D',
    statusLabels: {
      measured: 'Zmierzone',
      assumed: 'Założone',
      fitted: 'Dopasowane',
      illustrative: 'Poglądowe',
      unknown: 'Nieznane',
    },
    saveAndUseBtn: 'Zapisz i użyj w laboratorium',
    saveNewRevAndUseBtn: 'Zapisz nową rewizję i użyj',
    cancelEditBtn: 'Anuluj edycję',
    savedHeading: 'Twoje zapisane profile',
    noSavedYet: 'Brak zapisanych własnych profili w tej kategorii.',
    useBtn: 'Użyj',
    activeBadge: 'Aktywny',
    editBtn: 'Edytuj (nowa rev.)',
    archiveBtn: 'Usuń z listy',
    advancedAnodeLink: 'Pełny warsztat anody (#45: import/eksport CSV/JSON, porównanie A/B, BET/Raman)',
    localPrivacyNote:
      'Profile są zapisywane wyłącznie lokalnie w localStorage (niezmienne rewizje; nigdy nie są wysyłane na serwer).',
    editingRevBanner: 'Edycja profilu {name} — zapis utworzy nową, niezmienną rewizję (historia poprzednich przebiegów pozostanie nienaruszona).',
    l1GroupTitle: 'Parametry elektrochemiczne i oporowe (aktywne w L1 i L2)',
    l2GroupTitle: 'Struktura porów anody 1D (aktywne dodatkowo w L2)',
    estimateTauBtn: 'Oszacuj τ ≈ ε⁻⁰·⁵',
    tafelPreviewPrefix: 'Wynikowe nachylenie Tafela b_c(25 °C)',
    coatedCheckbox: 'Katoda powlekana katalizatorem (aktywny suwak obciążenia mg/cm²)',
    adjustableThicknessCheckbox: 'Pozwól regulować grubość suwakiem (udokumentowany zakres)',
    unknownKo2Checkbox: 'Przenikalność O₂ nieznana (nie zeruj — użyj statusu „Nieznane”)',
    thicknessStateLabel: 'Baza pomiaru grubości',
    thicknessStates: {
      dry_nominal: 'Sucha nominalna',
      wet_uncompressed: 'Mokra nieskompresowana',
      compressed_in_cell: 'Ściśnięta w celi',
      as_supplied: 'Jak dostarczona / mokra',
    },
    chemistryLabel: 'Klasa chemiczna katody',
    chemistryLabels: {
      carbon: 'Węgiel aktywny / bezmetaliczna',
      m_n_c: 'M–N–C (Fe/Co–N–C)',
      metal_oxide: 'Tlenek metalu (np. MnO₂)',
      pgm: 'Metal szlachetny (Pt/C)',
      biocathode: 'Biokatoda',
      bare_metal: 'Goły metal / stal',
    },
    structureLabel: 'Typ struktury anody',
    structureLabels: {
      felt: 'Filc / włóknina',
      cloth: 'Tkanina',
      brush: 'Szczotka',
      foam: 'Piana / gąbka',
      granular: 'Złoże granulowane',
      paper: 'Papier węglowy',
      planar: 'Płyta płaska',
      coated: 'Elektroda powlekana',
    },
    notesLabel: 'Notatka laboratoryjna / źródło (opcjonalnie)',
    notesPlaceholder: 'Np. pomiar EIS w 50 mM PBS, 25 °C, próbka #3 (tylko lokalnie)',
    errorPrefix: 'Popraw pola przed zapisem:',
    anodeFields: {
      asr: {
        label: 'Opór powierzchniowy ASR_an (Ω·cm²)',
        hint: 'Pomiar: EIS (wysoka częstotliwość R_Ω) lub pomiar 4-punktowy arkusza / założenie.',
      },
      i0: {
        label: 'Gęstość prądu wymiany i_0,a (A/m² rzut.)',
        hint: 'Pomiar: krzywa polaryzacji półogniwa anody (LSV/Tafel) lub założenie z materiału bazowego.',
      },
      bioAccess: {
        label: 'Dostępność biologiczna powierzchni f_bio (×)',
        hint: 'Oszacowanie z SEM / makroporowatości (1 = gładka płyta, 2–5 = filc/szczotka; NIE z BET!).',
      },
      thickness: {
        label: 'Grubość nominalna anody (mm)',
        hintL1: 'Pomiar: mikrometr / suwmiarka (w L1 zmienia tylko objętość cieczy i rozstaw).',
        hintL2: 'Pomiar: mikrometr / suwmiarka — w L2 wyznacza głębokość siatki 1D FVM.',
      },
      porosity: {
        label: 'Porowatość otwarta ε_a (0–0,99)',
        hint: 'Pomiar: metoda Archimedesa (masa sucha vs nasycona wodą) lub piknometria.',
      },
      tortuosity: {
        label: 'Krętość porów τ_a (1,0–10)',
        hint: 'Oszacowanie: relacja Bruggemana τ ≈ ε⁻⁰·⁵ lub opór jonowy porów z EIS.',
      },
      volArea: {
        label: 'Objętościowa powierzchnia aktywna a_s (m²/m³)',
        hint: 'Pomiar: ECSA z pojemności podwójnej warstwy (CV) lub geometria włókien 4(1−ε)/d_f (NIE BET).',
      },
      conductivity: {
        label: 'Efektywna przewodność matrycy σ_eff (S/m)',
        hint: 'Pomiar: sonda 4-punktowa na mokrej/ściśniętej próbce elektrody.',
      },
      thickMin: 'Min. grubość (mm)',
      thickMax: 'Maks. grubość (mm)',
    },
    cathodeFields: {
      i0: {
        label: 'Gęstość prądu wymiany ORR i_0,c (A/m² rzut.)',
        hint: 'Pomiar: polaryzacja półogniwa katody / RDE w pH 7, 25 °C (wykres Tafela) lub założenie.',
      },
      alpha: {
        label: 'Współczynnik przeniesienia ładunku α_c (0,1–0,9)',
        hint: 'Wyznaczane z nachylenia Tafela: α_c = 59,16 / b_c [mV/dek] w 25 °C (n_rds = 1).',
      },
      asr: {
        label: 'Opór powierzchniowy katody ASR_cat (Ω·cm²)',
        hint: 'Pomiar: EIS (R_Ω) lub 4-punktowy pomiar arkusza katody / założenie.',
      },
      loading: {
        label: 'Referencyjne obciążenie katalizatora L_ref (mg/cm²)',
        hint: 'Pomiar: różnica masy elektrody przed i po naniesieniu katalizatora na rzutowaną powierzchnię.',
      },
      halfLoading: {
        label: 'Obciążenie połowiczne L_half (mg/cm², opcjonalnie)',
        hint: 'Punkt połowicznego wysycenia z krzywej mocy vs obciążenia (domyślnie ~0,3 × L_ref).',
      },
    },
    membraneFields: {
      thickness: {
        label: 'Grubość referencyjna L_mem',
        hint: 'Pomiar: mikrometr lub suwmiarka (pamiętaj o wybraniu bazy: sucha vs mokra).',
      },
      asr: {
        label: 'Rezystancja jonowa ASR_mem w 25 °C (Ω·cm²)',
        hint: 'Pomiar: EIS w celi H w buforze PBS: (R_z_membraną − R_bez_membrany) · A_mem.',
      },
      ko2: {
        label: 'Przenikalność tlenu k_O2 (×10⁻⁶ m/s = µm/s)',
        hint: 'Pomiar: sonda tlenowa DO w dwukomorowej celi dyfuzyjnej (metoda Kim i in. 2007).',
      },
      phi: {
        label: 'Udział oporu międzyfazowego φ (0–1)',
        hint: '0 = opór rośnie liniowo z grubością (ceramika/porowate); ~0,96 = cienki PEM w neutralnym pH.',
      },
      thickMin: 'Min. grubość',
      thickMax: 'Maks. grubość',
    },
  },
  en: {
    title: 'Add custom material (local browser-only)',
    subtitle:
      'Enter key lab-measurable or assumed material parameters — active fields adapt automatically to the selected model level (L0 / L1 / L2).',
    closeBtn: 'Close',
    tabs: {
      anode: 'Anode (electrode)',
      cathode: 'Cathode',
      membrane: 'Membrane / separator',
    },
    levelBadgePrefix: 'Active model level',
    l0NoticeTitle: 'L0 (analytic benchmark) does not use material properties',
    l0NoticeBody:
      'In L0, current depends only on manual E_oc, R_int, and R_ext. You can save a profile for later or switch directly to L1 or L2 to edit active physical parameters.',
    switchToL1Btn: 'Switch to L1',
    switchToL2Btn: 'Switch to L2',
    l1Notice:
      'In L1, lumped electrochemical & ohmic parameters (0D) are active. 1D porous-anode parameters appear when switching to L2.',
    l2AnodeNotice:
      'In L2, in addition to L1 parameters, enter measurable 1D porous-anode properties (ε, τ, a_s, σ_eff) solved in the 40-node FVM.',
    l2CathodeMembraneNotice:
      'In L2, cathode and membrane use the same physical parameters as L1 — edits couple immediately into the 1D solver.',
    templateLabel: 'Pre-fill baseline from built-in catalog',
    applyTemplateBtn: 'Fill from baseline',
    nameLabel: 'Custom material name',
    colorLabel: '3D preview color',
    statusLabels: {
      measured: 'Measured',
      assumed: 'Assumed',
      fitted: 'Fitted',
      illustrative: 'Illustrative',
      unknown: 'Unknown',
    },
    saveAndUseBtn: 'Save & activate in Lab',
    saveNewRevAndUseBtn: 'Save new revision & activate',
    cancelEditBtn: 'Cancel edit',
    savedHeading: 'Your saved custom profiles',
    noSavedYet: 'No saved custom profiles in this category yet.',
    useBtn: 'Use',
    activeBadge: 'Active',
    editBtn: 'Edit (new rev.)',
    archiveBtn: 'Remove',
    advancedAnodeLink: 'Full Anode Workbench (#45: CSV/JSON import/export, A/B compare, BET/Raman)',
    localPrivacyNote:
      'Profiles stay strictly in browser localStorage (immutable revisions; never uploaded to any server).',
    editingRevBanner: 'Editing {name} — saving mints a new immutable revision without altering prior saved runs.',
    l1GroupTitle: 'Electrochemical & ohmic parameters (active in L1 & L2)',
    l2GroupTitle: '1D porous-anode structure (additionally active in L2)',
    estimateTauBtn: 'Estimate τ ≈ ε⁻⁰·⁵',
    tafelPreviewPrefix: 'Implied Tafel slope b_c(25 °C)',
    coatedCheckbox: 'Catalyst-coated cathode (enables catalyst loading slider mg/cm²)',
    adjustableThicknessCheckbox: 'Allow thickness slider (documented adjustable domain)',
    unknownKo2Checkbox: 'O₂ permeability unknown (never zero — keep explicit "Unknown" status)',
    thicknessStateLabel: 'Thickness measurement basis',
    thicknessStates: {
      dry_nominal: 'Dry nominal',
      wet_uncompressed: 'Wet uncompressed',
      compressed_in_cell: 'Compressed in cell',
      as_supplied: 'As supplied / wet',
    },
    chemistryLabel: 'Cathode chemistry class',
    chemistryLabels: {
      carbon: 'Activated carbon / metal-free',
      m_n_c: 'M–N–C (Fe/Co–N–C)',
      metal_oxide: 'Metal oxide (e.g. MnO₂)',
      pgm: 'Precious metal (Pt/C)',
      biocathode: 'Biocathode',
      bare_metal: 'Bare metal / steel',
    },
    structureLabel: 'Anode structure class',
    structureLabels: {
      felt: 'Felt / mat',
      cloth: 'Cloth',
      brush: 'Brush',
      foam: 'Foam / sponge',
      granular: 'Granular bed',
      paper: 'Carbon paper',
      planar: 'Planar plate',
      coated: 'Coated electrode',
    },
    notesLabel: 'Lab note / source (optional)',
    notesPlaceholder: 'e.g. EIS in 50 mM PBS at 25 °C, sample #3 (local only)',
    errorPrefix: 'Please fix before saving:',
    anodeFields: {
      asr: {
        label: 'Area-specific resistance ASR_an (Ω·cm²)',
        hint: 'Measure via high-frequency EIS (R_Ω) or 4-point sheet resistance, or assume.',
      },
      i0: {
        label: 'Anodic exchange current density i_0,a (A/m² proj.)',
        hint: 'Measure from anodic half-cell polarization (LSV/Tafel) or assume from baseline.',
      },
      bioAccess: {
        label: 'Bio-accessible surface factor f_bio (×)',
        hint: 'Estimate from SEM / macroporosity (1 = flat plate, 2–5 = felt/brush; NEVER from BET!).',
      },
      thickness: {
        label: 'Nominal anode thickness (mm)',
        hintL1: 'Measure with micrometer/caliper (in L1 affects liquid volume and effective gap only).',
        hintL2: 'Measure with micrometer/caliper — sets the 1D FVM domain thickness in L2.',
      },
      porosity: {
        label: 'Open porosity ε_a (0–0.99)',
        hint: 'Measure via Archimedes method (dry vs water-saturated mass) or pycnometry.',
      },
      tortuosity: {
        label: 'Pore tortuosity τ_a (1.0–10)',
        hint: 'Estimate via Bruggeman τ ≈ ε⁻⁰·⁵ or pore ionic resistance from EIS.',
      },
      volArea: {
        label: 'Volumetric electroactive area a_s (m²/m³)',
        hint: 'Measure via double-layer ECSA (CV) or fiber geometry 4(1−ε)/d_f (NOT BET).',
      },
      conductivity: {
        label: 'Effective matrix conductivity σ_eff (S/m)',
        hint: 'Measure with 4-point probe on wet/compressed porous electrode sample.',
      },
      thickMin: 'Min thickness (mm)',
      thickMax: 'Max thickness (mm)',
    },
    cathodeFields: {
      i0: {
        label: 'ORR exchange current density i_0,c (A/m² proj.)',
        hint: 'Measure via cathode half-cell polarization / RDE (pH 7, 25 °C Tafel plot) or assume.',
      },
      alpha: {
        label: 'Charge transfer coefficient α_c (0.1–0.9)',
        hint: 'Derived from Tafel slope: α_c = 59.16 / b_c [mV/dec] at 25 °C (n_rds = 1).',
      },
      asr: {
        label: 'Cathode area-specific resistance ASR_cat (Ω·cm²)',
        hint: 'Measure via high-frequency EIS (R_Ω) or 4-point cathode sheet resistance.',
      },
      loading: {
        label: 'Reference catalyst loading L_ref (mg/cm²)',
        hint: 'Measure gravimetrically (electrode mass before vs after coating per projected area).',
      },
      halfLoading: {
        label: 'Half-saturation loading L_half (mg/cm², optional)',
        hint: 'Half-saturation loading from power-vs-loading curve (defaults to ~0.3 × L_ref).',
      },
    },
    membraneFields: {
      thickness: {
        label: 'Reference thickness L_mem',
        hint: 'Measure with micrometer or caliper (record whether dry nominal or as supplied).',
      },
      asr: {
        label: 'Ionic ASR_mem at 25 °C (Ω·cm²)',
        hint: 'Measure via two-chamber PBS EIS: (R_with_membrane − R_without) · A_mem.',
      },
      ko2: {
        label: 'Oxygen transfer coeff. k_O2 (×10⁻⁶ m/s = µm/s)',
        hint: 'Measure with a dissolved-O₂ probe in a two-chamber diffusion cell (Kim et al. 2007).',
      },
      phi: {
        label: 'Interfacial fixed ASR share φ (0–1)',
        hint: '0 = purely bulk-proportional (ceramic/porous); ~0.96 = thin neutral-pH PEM.',
      },
      thickMin: 'Min thickness',
      thickMax: 'Max thickness',
    },
  },
};

export function QuickCustomMaterialPanel({
  activeTab,
  onChangeTab,
  config,
  t,
  locale,
  anodeLibrary,
  cathodeLibrary,
  membraneLibrary,
  onUpdateAnodeLibrary,
  onUpdateCathodeLibrary,
  onUpdateMembraneLibrary,
  persistenceState,
  onRetryPersist,
  onExportRecovery,
  suppressEmbeddedPersistenceBanner = false,
  onActivateCustomAnode,
  onActivateCustomCathode,
  onActivateCustomMembrane,
  onDeactivateActiveAnode,
  onDeactivateActiveCathode,
  onDeactivateActiveMembrane,
  onSwitchFidelity,
  onOpenAdvancedAnodeWorkbench,
  onClose,
}: QuickCustomMaterialPanelProps) {
  const cp = COPY[locale];
  const fidelity = config.fidelity;
  const isL0 = fidelity === 'L0';
  const isL2 = fidelity === 'L2';

  const savedAnodes = useMemo(
    () => getLatestCustomAnodeRevisions(anodeLibrary, { includeArchived: false }),
    [anodeLibrary]
  );
  const savedCathodes = useMemo(
    () => getLatestCustomCathodeRevisions(cathodeLibrary, { includeArchived: false }),
    [cathodeLibrary]
  );
  const savedMembranes = useMemo(
    () => getLatestCustomMembraneRevisions(membraneLibrary, { includeArchived: false }),
    [membraneLibrary]
  );

  // ---------------- ANODE FORM STATE ----------------
  const [anodeEditingRev, setAnodeEditingRev] = useState<CustomAnodeProfileRevision | null>(null);
  const [anodeTemplateId, setAnodeTemplateId] = useState<string>('carbon-felt');
  const [anodeName, setAnodeName] = useState<string>('');
  const [anodeStructure, setAnodeStructure] = useState<CustomAnodeStructureClass>('felt');
  const [anodeColor, setAnodeColor] = useState<string>('#4b5563');
  const [anodeFallbackId, setAnodeFallbackId] = useState<string>('carbon-felt');
  const [anodeAsrOhmCm2, setAnodeAsrOhmCm2] = useState<string>('5');
  const [anodeAsrStatus, setAnodeAsrStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeI0, setAnodeI0] = useState<string>('0.08');
  const [anodeI0Status, setAnodeI0Status] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeBioAccess, setAnodeBioAccess] = useState<string>('3.5');
  const [anodeBioStatus, setAnodeBioStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeThickMm, setAnodeThickMm] = useState<string>('5.0');
  const [anodeThickStatus, setAnodeThickStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('measured');
  const [anodeThickBasis, setAnodeThickBasis] = useState<CustomAnodeThicknessBasis>('wet_uncompressed');
  const [anodeThickAdj, setAnodeThickAdj] = useState<boolean>(true);
  const [anodeThickMinMm, setAnodeThickMinMm] = useState<string>('1.0');
  const [anodeThickMaxMm, setAnodeThickMaxMm] = useState<string>('15.0');
  // L2 porous fields
  const [anodePorosity, setAnodePorosity] = useState<string>('0.88');
  const [anodePorosityStatus, setAnodePorosityStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeTortuosity, setAnodeTortuosity] = useState<string>('1.4');
  const [anodeTortuosityStatus, setAnodeTortuosityStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeVolArea, setAnodeVolArea] = useState<string>('20000');
  const [anodeVolAreaStatus, setAnodeVolAreaStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeSigmaEff, setAnodeSigmaEff] = useState<string>('250');
  const [anodeSigmaStatus, setAnodeSigmaStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [anodeNotes, setAnodeNotes] = useState<string>('');

  // ---------------- CATHODE FORM STATE ----------------
  const [cathodeEditingRev, setCathodeEditingRev] = useState<CustomCathodeProfileRevision | null>(null);
  const [cathodeTemplateId, setCathodeTemplateId] = useState<string>('pt-c');
  const [cathodeName, setCathodeName] = useState<string>('');
  const [cathodeClass, setCathodeClass] = useState<CustomCathodeChemistryClass>('carbon');
  const [cathodeColor, setCathodeColor] = useState<string>('#64748b');
  const [cathodeI0, setCathodeI0] = useState<string>('0.002');
  const [cathodeI0Status, setCathodeI0Status] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [cathodeAlpha, setCathodeAlpha] = useState<string>('0.5');
  const [cathodeAlphaStatus, setCathodeAlphaStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [cathodeAsrOhmCm2, setCathodeAsrOhmCm2] = useState<string>('8');
  const [cathodeAsrStatus, setCathodeAsrStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [cathodeCoated, setCathodeCoated] = useState<boolean>(true);
  const [cathodeLoading, setCathodeLoading] = useState<string>('0.5');
  const [cathodeLoadingStatus, setCathodeLoadingStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('measured');
  const [cathodeHalfLoading, setCathodeHalfLoading] = useState<string>('0.15');
  const [cathodeNotes, setCathodeNotes] = useState<string>('');

  // ---------------- MEMBRANE FORM STATE ----------------
  const [membraneEditingRev, setMembraneEditingRev] = useState<CustomMembraneProfileRevision | null>(null);
  const [membraneTemplateId, setMembraneTemplateId] = useState<string>('nafion-117');
  const [membraneName, setMembraneName] = useState<string>('');
  const [membraneColor, setMembraneColor] = useState<string>('#0284c7');
  const [membraneUnit, setMembraneUnit] = useState<'um' | 'mm'>('um');
  const [membraneThickVal, setMembraneThickVal] = useState<string>('183');
  const [membraneThickStatus, setMembraneThickStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('measured');
  const [membraneThickState, setMembraneThickState] = useState<CustomMembraneThicknessState>('dry_nominal');
  const [membraneThickAdj, setMembraneThickAdj] = useState<boolean>(false);
  const [membraneThickMin, setMembraneThickMin] = useState<string>('50');
  const [membraneThickMax, setMembraneThickMax] = useState<string>('250');
  const [membranePhi, setMembranePhi] = useState<string>('0');
  const [membraneAsrOhmCm2, setMembraneAsrOhmCm2] = useState<string>('120');
  const [membraneAsrStatus, setMembraneAsrStatus] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [membraneKo2Unknown, setMembraneKo2Unknown] = useState<boolean>(false);
  const [membraneKo2UmPerS, setMembraneKo2UmPerS] = useState<string>('1.3');
  const [membraneKo2Status, setMembraneKo2Status] = useState<Exclude<CustomParameterStatus, 'unknown'>>('assumed');
  const [membraneNotes, setMembraneNotes] = useState<string>('');

  const [prevActiveTab, setPrevActiveTab] = useState<CustomComponentTab>(activeTab);
  const [formErrors, setFormErrors] = useState<readonly string[]>([]);
  const [ioNotice, setIoNotice] = useState<string | null>(null);
  const [sessionOnlyState, setSessionOnlyState] = useState<{
    library: CustomLibraryKind;
    message: string;
  } | null>(null);
  const cathodeFileRef = useRef<HTMLInputElement>(null);
  const membraneFileRef = useRef<HTMLInputElement>(null);

  if (prevActiveTab !== activeTab) {
    setPrevActiveTab(activeTab);
    setFormErrors([]);
    setIoNotice(null);
    setSessionOnlyState(null);
  }

  // Derive visible session-only notice directly from live persistenceState so retrying and
  // succeeding on CustomPersistenceBanner clears the inline warning in the exact same render.
  const visibleSessionOnlyNotice =
    sessionOnlyState !== null &&
    (persistenceState === undefined ||
      isCustomLibrarySessionOnly(persistenceState, sessionOnlyState.library))
      ? sessionOnlyState.message
      : null;

  const handleExportCathodes = () => {
    const json = exportCustomCathodeLibraryJson(cathodeLibrary);
    downloadBlobSafe('mfc-lab-custom-cathodes.json', json, 'application/json');
    setIoNotice(
      locale === 'pl'
        ? 'Wyeksportowano lokalne profile katod do JSON.'
        : 'Exported local custom cathode profiles to JSON.'
    );
  };

  const handleImportCathodes = async (file: File | undefined) => {
    if (!file) return;
    setFormErrors([]);
    setIoNotice(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setFormErrors([
        locale === 'pl' ? 'Plik JSON przekracza limit rozmiaru.' : 'JSON file exceeds size limit.',
      ]);
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseImportedCustomCathodeJson(text);
      if (!parsed.ok) {
        setFormErrors(parsed.errors);
        return;
      }
      let next = cathodeLibrary;
      for (const rev of parsed.revisions) {
        next = upsertCustomCathodeInStore(next, rev);
      }
      const result = onUpdateCathodeLibrary(next);
      if (result && result.ok === true) {
        setSessionOnlyState(null);
        setIoNotice(
          locale === 'pl'
            ? `Zaimportowano ${parsed.revisions.length} zweryfikowaną rewizję katody.`
            : `Imported ${parsed.revisions.length} verified cathode revision(s).`
        );
      } else {
        setIoNotice(null);
        setFormErrors([]);
        setSessionOnlyState({
          library: 'cathode',
          message: t.parameters.customPersistence.sessionOnlySaveNote,
        });
      }
    } catch {
      setFormErrors([
        locale === 'pl' ? 'Nie udało się odczytać pliku JSON.' : 'Failed to read JSON file.',
      ]);
    }
  };

  const handleExportMembranes = () => {
    const json = exportCustomMembraneLibraryJson(membraneLibrary);
    downloadBlobSafe('mfc-lab-custom-membranes.json', json, 'application/json');
    setIoNotice(
      locale === 'pl'
        ? 'Wyeksportowano lokalne profile membran do JSON.'
        : 'Exported local custom membrane profiles to JSON.'
    );
  };

  const handleImportMembranes = async (file: File | undefined) => {
    if (!file) return;
    setFormErrors([]);
    setIoNotice(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setFormErrors([
        locale === 'pl' ? 'Plik JSON przekracza limit rozmiaru.' : 'JSON file exceeds size limit.',
      ]);
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseImportedCustomMembraneJson(text);
      if (!parsed.ok) {
        setFormErrors(parsed.errors);
        return;
      }
      let next = membraneLibrary;
      for (const rev of parsed.revisions) {
        next = upsertCustomMembraneInStore(next, rev);
      }
      const result = onUpdateMembraneLibrary(next);
      if (result && result.ok === true) {
        setSessionOnlyState(null);
        setIoNotice(
          locale === 'pl'
            ? `Zaimportowano ${parsed.revisions.length} zweryfikowaną rewizję membrany.`
            : `Imported ${parsed.revisions.length} verified membrane revision(s).`
        );
      } else {
        setIoNotice(null);
        setFormErrors([]);
        setSessionOnlyState({
          library: 'membrane',
          message: t.parameters.customPersistence.sessionOnlySaveNote,
        });
      }
    } catch {
      setFormErrors([
        locale === 'pl' ? 'Nie udało się odczytać pliku JSON.' : 'Failed to read JSON file.',
      ]);
    }
  };

  // Populate helpers
  const loadAnodeFromDraft = (draft: CustomAnodeProfileDraft, baseRev: CustomAnodeProfileRevision | null) => {
    const sp = draft.solverParameters;
    setAnodeEditingRev(baseRev);
    setAnodeName(draft.name);
    setAnodeStructure(draft.structureClass);
    setAnodeColor(draft.color);
    setAnodeFallbackId(draft.fallbackReferenceAnodeId ?? 'carbon-felt');
    setAnodeAsrOhmCm2(fmtInput(sp.areaSpecificResistanceOhmM2.value !== null ? sp.areaSpecificResistanceOhmM2.value * 1e4 : 5));
    setAnodeAsrStatus(sp.areaSpecificResistanceOhmM2.status === 'measured' || sp.areaSpecificResistanceOhmM2.status === 'fitted' ? sp.areaSpecificResistanceOhmM2.status : 'assumed');
    setAnodeI0(fmtInput(sp.exchangeCurrentDensityApm2.value ?? 0.08));
    setAnodeI0Status(sp.exchangeCurrentDensityApm2.status === 'measured' || sp.exchangeCurrentDensityApm2.status === 'fitted' ? sp.exchangeCurrentDensityApm2.status : 'assumed');
    setAnodeBioAccess(fmtInput(sp.bioAccessibleAreaFactor.value ?? 2.5));
    setAnodeBioStatus(sp.bioAccessibleAreaFactor.status === 'measured' || sp.bioAccessibleAreaFactor.status === 'fitted' ? sp.bioAccessibleAreaFactor.status : 'assumed');
    setAnodeThickMm(fmtInput((sp.referenceThicknessM.value ?? 0.005) * 1000));
    setAnodeThickStatus(sp.referenceThicknessM.status === 'measured' || sp.referenceThicknessM.status === 'fitted' ? sp.referenceThicknessM.status : 'assumed');
    setAnodeThickBasis(sp.thicknessBasis);
    setAnodeThickAdj(sp.thicknessMode === 'adjustable');
    if (sp.adjustableThicknessRangeM) {
      setAnodeThickMinMm(fmtInput(sp.adjustableThicknessRangeM[0] * 1000));
      setAnodeThickMaxMm(fmtInput(sp.adjustableThicknessRangeM[1] * 1000));
    }
    setAnodePorosity(fmtInput(sp.porosity.value ?? 0.85));
    setAnodePorosityStatus(sp.porosity.status === 'measured' || sp.porosity.status === 'fitted' ? sp.porosity.status : 'assumed');
    setAnodeTortuosity(fmtInput(sp.tortuosity.value ?? 1.5));
    setAnodeTortuosityStatus(sp.tortuosity.status === 'measured' || sp.tortuosity.status === 'fitted' ? sp.tortuosity.status : 'assumed');
    setAnodeVolArea(fmtInput(sp.volumetricSurfaceAreaM2PerM3.value ?? 20000));
    setAnodeVolAreaStatus(sp.volumetricSurfaceAreaM2PerM3.status === 'measured' || sp.volumetricSurfaceAreaM2PerM3.status === 'fitted' ? sp.volumetricSurfaceAreaM2PerM3.status : 'assumed');
    setAnodeSigmaEff(fmtInput(sp.effectiveSolidConductivitySPerM.value ?? 250));
    setAnodeSigmaStatus(sp.effectiveSolidConductivitySPerM.status === 'measured' || sp.effectiveSolidConductivitySPerM.status === 'fitted' ? sp.effectiveSolidConductivitySPerM.status : 'assumed');
    setAnodeNotes(draft.characterization.labNotes ?? '');
    setFormErrors([]);
  };

  const loadCathodeFromDraft = (draft: CustomCathodeProfileDraft, baseRev: CustomCathodeProfileRevision | null) => {
    const sp = draft.solverParameters;
    setCathodeEditingRev(baseRev);
    setCathodeName(draft.name);
    setCathodeClass(draft.chemistryClass);
    setCathodeColor(draft.color);
    setCathodeI0(fmtInput(sp.exchangeCurrentDensityApm2.value ?? 1e-4));
    setCathodeI0Status(sp.exchangeCurrentDensityApm2.status === 'measured' || sp.exchangeCurrentDensityApm2.status === 'fitted' ? sp.exchangeCurrentDensityApm2.status : 'assumed');
    setCathodeAlpha(fmtInput(sp.transferCoefficientAlpha.value ?? 0.5));
    setCathodeAlphaStatus(sp.transferCoefficientAlpha.status === 'measured' || sp.transferCoefficientAlpha.status === 'fitted' ? sp.transferCoefficientAlpha.status : 'assumed');
    setCathodeAsrOhmCm2(fmtInput(sp.areaSpecificResistanceOhmM2.value !== null ? sp.areaSpecificResistanceOhmM2.value * 1e4 : 8));
    setCathodeAsrStatus(sp.areaSpecificResistanceOhmM2.status === 'measured' || sp.areaSpecificResistanceOhmM2.status === 'fitted' ? sp.areaSpecificResistanceOhmM2.status : 'assumed');
    setCathodeCoated(sp.coated);
    setCathodeLoading(fmtInput(sp.referenceLoadingMgPerCm2.value ?? 0.5));
    setCathodeLoadingStatus(sp.referenceLoadingMgPerCm2.status === 'measured' || sp.referenceLoadingMgPerCm2.status === 'fitted' ? sp.referenceLoadingMgPerCm2.status : 'assumed');
    setCathodeHalfLoading(fmtInput(sp.utilizationHalfLoadingMgPerCm2.value));
    setCathodeNotes(draft.labNotes ?? '');
    setFormErrors([]);
  };

  const loadMembraneFromDraft = (draft: CustomMembraneProfileDraft, baseRev: CustomMembraneProfileRevision | null) => {
    const sp = draft.solverParameters;
    const refM = sp.referenceThicknessM.value ?? 1.83e-4;
    const useMm = refM >= 1e-3;
    const scale = useMm ? 1e3 : 1e6;
    setMembraneEditingRev(baseRev);
    setMembraneName(draft.name);
    setMembraneColor(draft.color);
    setMembraneUnit(useMm ? 'mm' : 'um');
    setMembraneThickVal(fmtInput(refM * scale));
    setMembraneThickStatus(sp.referenceThicknessM.status === 'measured' || sp.referenceThicknessM.status === 'fitted' ? sp.referenceThicknessM.status : 'assumed');
    setMembraneThickState(sp.thicknessState);
    setMembraneThickAdj(sp.thicknessMode === 'adjustable');
    if (sp.adjustableRangeM) {
      setMembraneThickMin(fmtInput(sp.adjustableRangeM[0] * scale));
      setMembraneThickMax(fmtInput(sp.adjustableRangeM[1] * scale));
    } else {
      setMembraneThickMin(fmtInput(refM * 0.5 * scale));
      setMembraneThickMax(fmtInput(refM * 2 * scale));
    }
    setMembranePhi(fmtInput(sp.thicknessIndependentAsrFraction.value ?? 0));
    setMembraneAsrOhmCm2(fmtInput((sp.areaSpecificResistanceOhmM2.value ?? 0.01) * 1e4));
    setMembraneAsrStatus(sp.areaSpecificResistanceOhmM2.status === 'measured' || sp.areaSpecificResistanceOhmM2.status === 'fitted' ? sp.areaSpecificResistanceOhmM2.status : 'assumed');
    const isUnk = sp.oxygenPermeabilityMPerS.status === 'unknown' || sp.oxygenPermeabilityMPerS.value === null;
    setMembraneKo2Unknown(isUnk);
    setMembraneKo2UmPerS(isUnk ? '' : fmtInput((sp.oxygenPermeabilityMPerS.value ?? 1.3e-6) * 1e6));
    setMembraneKo2Status(sp.oxygenPermeabilityMPerS.status === 'measured' || sp.oxygenPermeabilityMPerS.status === 'fitted' ? sp.oxygenPermeabilityMPerS.status : 'assumed');
    setMembraneNotes(draft.labNotes ?? '');
    setFormErrors([]);
  };

  // ---------------- SAVE HANDLERS ----------------
  const handleSaveAnode = () => {
    const errs: string[] = [];
    const asrOhmCm2 = parseNum(anodeAsrOhmCm2);
    const i0 = parseNum(anodeI0);
    const bioAccess = parseNum(anodeBioAccess);
    const thickMm = parseNum(anodeThickMm);

    if (anodeName.trim().length < 2) {
      errs.push(locale === 'pl' ? 'Podaj nazwę anody (min. 2 znaki).' : 'Enter an anode name (min 2 chars).');
    }
    if (!Number.isFinite(asrOhmCm2) || asrOhmCm2 <= 0) errs.push(cp.anodeFields.asr.label);
    if (!Number.isFinite(i0) || i0 <= 0) errs.push(cp.anodeFields.i0.label);
    if (!Number.isFinite(bioAccess) || bioAccess < 0.5) errs.push(cp.anodeFields.bioAccess.label);
    if (!Number.isFinite(thickMm) || thickMm <= 0) errs.push(cp.anodeFields.thickness.label);

    let adjRangeM: readonly [number, number] | null = null;
    if (isL2 && anodeThickAdj) {
      const lo = parseNum(anodeThickMinMm);
      const hi = parseNum(anodeThickMaxMm);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
        errs.push(locale === 'pl' ? 'Zakres grubości anody musi spełniać min < maks.' : 'Anode thickness range requires min < max.');
      } else {
        adjRangeM = [lo * 1e-3, hi * 1e-3];
      }
    }

    const porVal = parseNum(anodePorosity);
    const tauVal = parseNum(anodeTortuosity);
    const asVal = parseNum(anodeVolArea);
    const sigVal = parseNum(anodeSigmaEff);
    if (isL2) {
      if (!Number.isFinite(porVal)) errs.push(cp.anodeFields.porosity.label);
      if (!Number.isFinite(tauVal)) errs.push(cp.anodeFields.tortuosity.label);
      if (!Number.isFinite(asVal)) errs.push(cp.anodeFields.volArea.label);
      if (!Number.isFinite(sigVal)) errs.push(cp.anodeFields.conductivity.label);
    }

    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }

    const src = anodeNotes.trim() || (locale === 'pl' ? 'Ręczny wpis laboratoryjny' : 'Manual laboratory entry');
    const draft: CustomAnodeProfileDraft = {
      name: anodeName.trim(),
      sampleCode: '',
      structureClass: anodeStructure,
      color: anodeColor,
      isIllustrativeTemplate: false,
      fallbackReferenceAnodeId: anodeFallbackId || 'carbon-felt',
      solverParameters: {
        exchangeCurrentDensityApm2: makeCustomQuantity({
          value: i0,
          unit: 'A/m²',
          status: anodeI0Status,
          basis: 'projected_area',
          source: src,
          method: 'Half-cell polarization / assumption',
        }),
        transferCoefficientAlpha: makeCustomQuantity({
          value: 0.5,
          unit: '1',
          status: 'assumed',
          basis: 'kinetic_apparent',
          source: 'Standard n_rds=1 symmetric anodic baseline (α_a = 0.5)',
        }),
        bioAccessibleAreaFactor: makeCustomQuantity({
          value: bioAccess,
          unit: '1',
          status: anodeBioStatus,
          basis: 'bio_accessible_ratio',
          source: src,
        }),
        areaSpecificResistanceOhmM2: makeCustomQuantity({
          value: asrOhmCm2 * 1e-4,
          unit: 'Ω·m²',
          status: anodeAsrStatus,
          basis: 'projected_area',
          source: src,
          method: 'EIS / 4-point probe',
        }),
        contactResistanceOhmM2: makeCustomQuantity({
          value: 0,
          unit: 'Ω·m²',
          status: 'assumed',
          basis: 'projected_area',
          source: 'Lumped into projected-area ASR_an',
        }),
        porosity: isL2
          ? makeCustomQuantity({
              value: porVal,
              unit: '1',
              status: anodePorosityStatus,
              basis: 'porous_void_fraction',
              source: src,
              method: 'Archimedes / pycnometry',
            })
          : makeCustomUnknownQuantity('1', 'porous_void_fraction', 'Not entered in L1; inherits fallback if switched to L2.'),
        tortuosity: isL2
          ? makeCustomQuantity({
              value: tauVal,
              unit: '1',
              status: anodeTortuosityStatus,
              basis: 'porous_void_fraction',
              source: src,
              method: 'Bruggeman / EIS',
            })
          : makeCustomUnknownQuantity('1', 'porous_void_fraction', 'Not entered in L1; inherits fallback if switched to L2.'),
        volumetricSurfaceAreaM2PerM3: isL2
          ? makeCustomQuantity({
              value: asVal,
              unit: 'm²/m³',
              status: anodeVolAreaStatus,
              basis: 'volumetric_electrode',
              source: src,
              method: 'ECSA / fiber geometry',
            })
          : makeCustomUnknownQuantity('m²/m³', 'volumetric_electrode', 'Not entered in L1; inherits fallback if switched to L2.'),
        effectiveSolidConductivitySPerM: isL2
          ? makeCustomQuantity({
              value: sigVal,
              unit: 'S/m',
              status: anodeSigmaStatus,
              basis: 'effective_porous_wet',
              source: src,
              method: '4-point probe',
            })
          : makeCustomUnknownQuantity('S/m', 'effective_porous_wet', 'Not entered in L1; inherits fallback if switched to L2.'),
        referenceThicknessM: makeCustomQuantity({
          value: thickMm * 1e-3,
          unit: 'm',
          status: anodeThickStatus,
          basis: anodeThickBasis,
          source: src,
          method: 'Micrometer / caliper',
        }),
        thicknessMode: isL2 && anodeThickAdj ? 'adjustable' : 'fixed',
        thicknessBasis: anodeThickBasis,
        adjustableThicknessRangeM: isL2 && anodeThickAdj ? adjRangeM : null,
      },
      characterization: {
        precursor: '',
        batchId: '',
        variantLabel: '',
        pyrolysisTempC: null,
        pyrolysisAtmosphere: '',
        activationTreatment: '',
        betSpecificAreaM2PerG: makeCustomUnknownQuantity('m²/g', 'BET_N2'),
        ramanIdIgRatio: null,
        elementalComposition: '',
        wettabilityContactAngleDeg: null,
        bulkDensityKgPerM3: null,
        measurementConditions: '',
        sourceCitationOrLink: '',
        labNotes: anodeNotes.trim(),
      },
    };

    const rev = anodeEditingRev
      ? createCustomAnodeRevision(anodeEditingRev, draft)
      : createCustomAnodeProfile(draft);
    const v1 = validateCustomAnodeProfile(rev, { fidelity, verifyContentHash: true });
    const v2 = validateCustomAnodeResolverContract(rev);
    if (!v1.valid || !v2.valid) {
      setFormErrors([...v1.errors, ...v2.errors]);
      return;
    }

    const nextStore = upsertCustomAnodeRevisionInStore(anodeLibrary, rev);
    const result = onUpdateAnodeLibrary(nextStore);
    onActivateCustomAnode(rev);
    setAnodeEditingRev(null);
    setFormErrors([]);
    if (result && result.ok === true) {
      setSessionOnlyState(null);
      setIoNotice(t.parameters.customPersistence.retrySucceededNote);
    } else {
      setIoNotice(null);
      setSessionOnlyState({
        library: 'anode',
        message: t.parameters.customPersistence.sessionOnlySaveNote,
      });
    }
  };

  const handleSaveCathode = () => {
    const errs: string[] = [];
    const i0 = parseNum(cathodeI0);
    const alpha = parseNum(cathodeAlpha);
    const asrOhmCm2 = parseNum(cathodeAsrOhmCm2);
    const loadVal = parseNum(cathodeLoading);
    const halfVal = cathodeHalfLoading.trim() ? parseNum(cathodeHalfLoading) : null;

    if (cathodeName.trim().length < 2) {
      errs.push(locale === 'pl' ? 'Podaj nazwę katody (min. 2 znaki).' : 'Enter a cathode name (min 2 chars).');
    }
    if (!Number.isFinite(i0) || i0 <= 0) errs.push(cp.cathodeFields.i0.label);
    if (!Number.isFinite(alpha)) errs.push(cp.cathodeFields.alpha.label);
    if (!Number.isFinite(asrOhmCm2) || asrOhmCm2 <= 0) errs.push(cp.cathodeFields.asr.label);
    if (cathodeCoated && (!Number.isFinite(loadVal) || loadVal <= 0)) {
      errs.push(cp.cathodeFields.loading.label);
    }
    if (cathodeCoated && halfVal !== null && (!Number.isFinite(halfVal) || halfVal <= 0)) {
      errs.push(cp.cathodeFields.halfLoading.label);
    }
    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }

    const src = cathodeNotes.trim() || (locale === 'pl' ? 'Ręczny wpis laboratoryjny' : 'Manual laboratory entry');
    const draft: CustomCathodeProfileDraft = {
      name: cathodeName.trim(),
      chemistryClass: cathodeClass,
      orrElectronPathway: 4,
      supportMaterial: cathodeCoated ? 'Carbon cloth / GDL' : 'Monolithic electrode',
      preparationMethod: src,
      color: cathodeColor,
      labNotes: cathodeNotes.trim(),
      solverParameters: {
        exchangeCurrentDensityApm2: {
          value: i0,
          unit: 'A/m²',
          status: cathodeI0Status,
          basis: 'projected_area',
          source: src,
          method: 'Half-cell ORR polarization / Tafel plot',
        },
        transferCoefficientAlpha: {
          value: alpha,
          unit: '1',
          status: cathodeAlphaStatus,
          basis: 'kinetic_apparent',
          source: src,
          method: 'Tafel slope (n_rds = 1)',
        },
        areaSpecificResistanceOhmM2: {
          value: asrOhmCm2 * 1e-4,
          unit: 'Ω·m²',
          status: cathodeAsrStatus,
          basis: 'projected_area',
          source: src,
          method: 'EIS / 4-point sheet probe',
        },
        coated: cathodeCoated,
        referenceLoadingMgPerCm2: cathodeCoated
          ? {
              value: loadVal,
              unit: 'mg/cm²',
              status: cathodeLoadingStatus,
              basis: 'projected_area',
              source: src,
              method: 'Gravimetric coating mass',
            }
          : {
              value: null,
              unit: 'mg/cm²',
              status: 'unknown',
              basis: 'projected_area',
              source: 'Monolithic / uncoated cathode',
            },
        validLoadingRangeMgPerCm2: cathodeCoated
          ? [Math.max(0.02, Number((loadVal * 0.2).toPrecision(3))), Number((loadVal * 4).toPrecision(3))]
          : null,
        utilizationHalfLoadingMgPerCm2:
          cathodeCoated && halfVal !== null
            ? {
                value: halfVal,
                unit: 'mg/cm²',
                status: 'assumed',
                basis: 'projected_area',
                source: src,
              }
            : {
                value: null,
                unit: 'mg/cm²',
                status: 'unknown',
                basis: 'projected_area',
                source: 'Default 0.3 × L_ref',
              },
      },
    };

    const rev = cathodeEditingRev
      ? createCustomCathodeRevision(cathodeEditingRev, draft)
      : createCustomCathodeProfile(draft);
    const check = validateCustomCathodeProfile(rev, { verifyContentHash: true });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }

    const nextStore = upsertCustomCathodeInStore(cathodeLibrary, rev);
    const result = onUpdateCathodeLibrary(nextStore);
    onActivateCustomCathode(rev);
    setCathodeEditingRev(null);
    setFormErrors([]);
    if (result && result.ok === true) {
      setSessionOnlyState(null);
      setIoNotice(t.parameters.customPersistence.retrySucceededNote);
    } else {
      setIoNotice(null);
      setSessionOnlyState({
        library: 'cathode',
        message: t.parameters.customPersistence.sessionOnlySaveNote,
      });
    }
  };

  const handleSaveMembrane = () => {
    const errs: string[] = [];
    const scaleToM = membraneUnit === 'mm' ? 1e-3 : 1e-6;
    const thickVal = parseNum(membraneThickVal);
    const asrOhmCm2 = parseNum(membraneAsrOhmCm2);
    const ko2Val = parseNum(membraneKo2UmPerS);
    const phiVal = parseNum(membranePhi);

    if (membraneName.trim().length < 2) {
      errs.push(locale === 'pl' ? 'Podaj nazwę membrany (min. 2 znaki).' : 'Enter a membrane name (min 2 chars).');
    }
    if (!Number.isFinite(thickVal) || thickVal <= 0) errs.push(cp.membraneFields.thickness.label);
    if (!Number.isFinite(asrOhmCm2) || asrOhmCm2 <= 0) errs.push(cp.membraneFields.asr.label);
    if (!membraneKo2Unknown && (!Number.isFinite(ko2Val) || ko2Val <= 0)) {
      errs.push(cp.membraneFields.ko2.label);
    }

    let adjRangeM: readonly [number, number] | null = null;
    if (membraneThickAdj) {
      const lo = parseNum(membraneThickMin);
      const hi = parseNum(membraneThickMax);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) {
        errs.push(locale === 'pl' ? 'Zakres grubości membrany wymaga min < maks.' : 'Membrane thickness range requires min < max.');
      } else {
        adjRangeM = [lo * scaleToM, hi * scaleToM];
      }
      if (!Number.isFinite(phiVal) || phiVal < 0 || phiVal > 1) {
        errs.push(cp.membraneFields.phi.label);
      }
    }

    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }

    const src = membraneNotes.trim() || (locale === 'pl' ? 'Ręczny wpis laboratoryjny' : 'Manual laboratory entry');
    const draft: CustomMembraneProfileDraft = {
      name: membraneName.trim(),
      color: membraneColor,
      labNotes: membraneNotes.trim(),
      solverParameters: {
        referenceThicknessM: {
          value: thickVal * scaleToM,
          unit: 'm',
          status: membraneThickStatus,
          basis: membraneThickState,
          source: src,
          method: 'Micrometer / caliper',
        },
        thicknessState: membraneThickState,
        thicknessMode: (membraneThickAdj ? 'adjustable' : 'fixed') as CustomMembraneThicknessMode,
        adjustableRangeM: adjRangeM,
        thicknessIndependentAsrFraction: {
          value: membraneThickAdj ? phiVal : 0,
          unit: '1',
          status: 'assumed',
          basis: 'projected_area',
          source: src,
        },
        areaSpecificResistanceOhmM2: {
          value: asrOhmCm2 * 1e-4,
          unit: 'Ω·m²',
          status: membraneAsrStatus,
          basis: 'projected_area',
          source: src,
          method: 'Two-chamber PBS EIS',
        },
        oxygenPermeabilityMPerS: membraneKo2Unknown
          ? {
              value: null,
              unit: 'm/s',
              status: 'unknown',
              basis: 'projected_area',
              source: 'Unmeasured',
            }
          : {
              value: ko2Val * 1e-6,
              unit: 'm/s',
              status: membraneKo2Status,
              basis: 'projected_area',
              source: src,
              method: 'Dissolved-O₂ diffusion cell',
            },
      },
    };

    const rev = membraneEditingRev
      ? createCustomMembraneRevision(membraneEditingRev, draft)
      : createCustomMembraneProfile(draft);
    const check = validateCustomMembraneProfile(rev, { verifyContentHash: true });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }

    const nextStore = upsertCustomMembraneInStore(membraneLibrary, rev);
    const result = onUpdateMembraneLibrary(nextStore);
    onActivateCustomMembrane(rev);
    setMembraneEditingRev(null);
    setFormErrors([]);
    if (result && result.ok === true) {
      setSessionOnlyState(null);
      setIoNotice(t.parameters.customPersistence.retrySucceededNote);
    } else {
      setIoNotice(null);
      setSessionOnlyState({
        library: 'membrane',
        message: t.parameters.customPersistence.sessionOnlySaveNote,
      });
    }
  };

  const parsedAlphaC = parseNum(cathodeAlpha);
  const liveTafelMv =
    Number.isFinite(parsedAlphaC) && parsedAlphaC >= 0.1 && parsedAlphaC <= 0.9
      ? formatCustomCathodeTafelHint(parsedAlphaC, 298.15)
      : null;

  const builtInSeparators = useMemo(
    () => MEMBRANE_MATERIALS.filter((m) => m.id !== 'membraneless'),
    []
  );

  return (
    <div className="quick-custom-panel" data-testid="quick-custom-material-panel">
      <div className="quick-custom-header">
        <div>
          <h4>{cp.title}</h4>
          <p className="catalog-note quick-custom-subtitle">
            {cp.subtitle}
          </p>
        </div>
        <button
          type="button"
          className="btn-small"
          data-testid="close-quick-custom-btn"
          onClick={onClose}
        >
          {cp.closeBtn}
        </button>
      </div>

      {/* Independent per-library storage failure warning & recovery actions (#65) */}
      {!suppressEmbeddedPersistenceBanner &&
        persistenceState &&
        onRetryPersist &&
        onExportRecovery && (
          <CustomPersistenceBanner
            persistenceState={persistenceState}
            onRetry={onRetryPersist}
            onExportRecovery={onExportRecovery}
            t={t}
          />
        )}

      {/* Component Switcher: Anode / Cathode / Membrane */}
      <div className="quick-custom-tabs" role="tablist">
        {(['anode', 'cathode', 'membrane'] as const).map((tab) => {
          const count =
            tab === 'anode'
              ? savedAnodes.length
              : tab === 'cathode'
                ? savedCathodes.length
                : savedMembranes.length;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              data-testid={`quick-custom-tab-${tab}`}
              aria-selected={activeTab === tab}
              className={activeTab === tab ? 'active' : ''}
              onClick={() => onChangeTab(tab)}
            >
              {cp.tabs[tab]}
              {count > 0 ? ` (${count})` : ''}
            </button>
          );
        })}
      </div>

      {/* Model Level Banner (L0 / L1 / L2) */}
      <div
        className={`quick-custom-level-banner quick-custom-level-${fidelity.toLowerCase()}`}
        data-testid="quick-custom-level-banner"
      >
        <div className="quick-custom-level-top">
          <span className="prov-chip">
            {cp.levelBadgePrefix}: <strong>{fidelity}</strong>
          </span>
          {isL0 && (
            <div className="quick-custom-level-actions">
              <button
                type="button"
                className="btn-snap"
                data-testid="quick-custom-switch-l1"
                onClick={() => onSwitchFidelity('L1')}
              >
                {cp.switchToL1Btn}
              </button>
              <button
                type="button"
                className="btn-snap"
                data-testid="quick-custom-switch-l2"
                onClick={() => onSwitchFidelity('L2')}
              >
                {cp.switchToL2Btn}
              </button>
            </div>
          )}
        </div>
        {isL0 ? (
          <p>
            <strong>{cp.l0NoticeTitle}.</strong> {cp.l0NoticeBody}
          </p>
        ) : activeTab === 'anode' && isL2 ? (
          <p>{cp.l2AnodeNotice}</p>
        ) : isL2 ? (
          <p>{cp.l2CathodeMembraneNotice}</p>
        ) : (
          <p>{cp.l1Notice}</p>
        )}
      </div>

      {ioNotice && (
        <div className="inline-info" role="status" data-testid="quick-custom-io-notice">
          {ioNotice}
        </div>
      )}

      {visibleSessionOnlyNotice && (
        <div className="inline-warn" role="alert" data-testid="quick-custom-session-only-notice">
          {visibleSessionOnlyNotice}
        </div>
      )}

      {formErrors.length > 0 && (
        <div className="inline-warn" role="alert" data-testid="quick-custom-errors">
          <strong>{cp.errorPrefix}</strong>
          <ul className="quick-error-list">
            {formErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {/* ==================== TAB 1: CUSTOM ANODE ==================== */}
      {activeTab === 'anode' && (
        <div className="quick-custom-form" data-testid="quick-custom-form-anode">
          {anodeEditingRev && (
            <div className="inline-info">
              {cp.editingRevBanner.replace('{name}', anodeEditingRev.name)}
            </div>
          )}

          <div className="quick-custom-template-row">
            <label>
              <span>{cp.templateLabel}</span>
              <select
                value={anodeTemplateId}
                onChange={(e) => setAnodeTemplateId(e.target.value)}
              >
                {ANODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t.research.materialLabels.anodes[m.id]?.name ?? m.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-small"
              data-testid="quick-anode-fill-template"
              onClick={() => loadAnodeFromDraft(createCustomAnodeDraftFromBuiltIn(anodeTemplateId), null)}
            >
              {cp.applyTemplateBtn}
            </button>
          </div>

          <label className="quick-field">
            <span>{cp.nameLabel}</span>
            <input
              type="text"
              data-testid="quick-anode-name"
              value={anodeName}
              onChange={(e) => setAnodeName(e.target.value)}
              placeholder={locale === 'pl' ? 'np. Biowęgiel z biomasy 800 °C' : 'e.g. Biomass biochar 800 °C'}
            />
          </label>
          <div className="quick-custom-inline-pair">
            <label className="quick-field">
              <span>{cp.structureLabel}</span>
              <select
                value={anodeStructure}
                onChange={(e) => setAnodeStructure(e.target.value as CustomAnodeStructureClass)}
              >
                {(['felt', 'cloth', 'brush', 'foam', 'granular', 'paper', 'planar', 'coated'] as const).map(
                  (sc) => (
                    <option key={sc} value={sc}>
                      {cp.structureLabels[sc]}
                    </option>
                  )
                )}
              </select>
            </label>
            <label className="quick-field quick-color-field">
              <span>{cp.colorLabel}</span>
              <input
                type="color"
                value={anodeColor}
                onChange={(e) => setAnodeColor(e.target.value)}
              />
            </label>
          </div>

          <div className="quick-custom-group-title">{cp.l1GroupTitle}</div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.anodeFields.asr.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-anode-asr"
                value={anodeAsrOhmCm2}
                onChange={(e) => setAnodeAsrOhmCm2(e.target.value)}
              />
              <small className="catalog-note">{cp.anodeFields.asr.hint}</small>
            </label>
            <select
              aria-label="ASR status"
              value={anodeAsrStatus}
              onChange={(e) => setAnodeAsrStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.anodeFields.i0.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-anode-i0"
                value={anodeI0}
                onChange={(e) => setAnodeI0(e.target.value)}
              />
              <small className="catalog-note">{cp.anodeFields.i0.hint}</small>
            </label>
            <select
              aria-label="i0 status"
              value={anodeI0Status}
              onChange={(e) => setAnodeI0Status(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.anodeFields.bioAccess.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-anode-bioaccess"
                value={anodeBioAccess}
                onChange={(e) => setAnodeBioAccess(e.target.value)}
              />
              <small className="catalog-note">{cp.anodeFields.bioAccess.hint}</small>
            </label>
            <select
              aria-label="f_bio status"
              value={anodeBioStatus}
              onChange={(e) => setAnodeBioStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.anodeFields.thickness.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-anode-thickness"
                value={anodeThickMm}
                onChange={(e) => setAnodeThickMm(e.target.value)}
              />
              <small className="catalog-note">
                {isL2 ? cp.anodeFields.thickness.hintL2 : cp.anodeFields.thickness.hintL1}
              </small>
            </label>
            <select
              aria-label="thickness status"
              value={anodeThickStatus}
              onChange={(e) => setAnodeThickStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          {/* Additional L2 1D Porous Anode Parameters */}
          {isL2 && (
            <div className="quick-custom-l2-box" data-testid="quick-anode-l2-fields">
              <div className="quick-custom-group-title">{cp.l2GroupTitle}</div>

              <div className="quick-param-row">
                <label className="quick-field">
                  <span>{cp.anodeFields.porosity.label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    data-testid="quick-anode-porosity"
                    value={anodePorosity}
                    onChange={(e) => setAnodePorosity(e.target.value)}
                  />
                  <small className="catalog-note">{cp.anodeFields.porosity.hint}</small>
                </label>
                <select
                  aria-label="porosity status"
                  value={anodePorosityStatus}
                  onChange={(e) => setAnodePorosityStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
                >
                  {QUICK_STATUSES.map((s) => (
                    <option key={s} value={s}>{cp.statusLabels[s]}</option>
                  ))}
                </select>
              </div>

              <div className="quick-param-row">
                <div className="quick-field">
                  <div className="quick-field-header">
                    <label htmlFor="quick-anode-tau-input">{cp.anodeFields.tortuosity.label}</label>
                    <button
                      type="button"
                      className="btn-snap"
                      onClick={() => {
                        const eps = parseNum(anodePorosity);
                        if (Number.isFinite(eps) && eps > 0.05 && eps <= 0.99) {
                          setAnodeTortuosity(fmtInput(Math.pow(eps, -0.5), 3));
                          setAnodeTortuosityStatus('assumed');
                        }
                      }}
                    >
                      {cp.estimateTauBtn}
                    </button>
                  </div>
                  <input
                    id="quick-anode-tau-input"
                    type="text"
                    inputMode="decimal"
                    data-testid="quick-anode-tortuosity"
                    value={anodeTortuosity}
                    onChange={(e) => setAnodeTortuosity(e.target.value)}
                  />
                  <small className="catalog-note">{cp.anodeFields.tortuosity.hint}</small>
                </div>
                <select
                  aria-label="tortuosity status"
                  value={anodeTortuosityStatus}
                  onChange={(e) => setAnodeTortuosityStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
                >
                  {QUICK_STATUSES.map((s) => (
                    <option key={s} value={s}>{cp.statusLabels[s]}</option>
                  ))}
                </select>
              </div>

              <div className="quick-param-row">
                <label className="quick-field">
                  <span>{cp.anodeFields.volArea.label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    data-testid="quick-anode-volarea"
                    value={anodeVolArea}
                    onChange={(e) => setAnodeVolArea(e.target.value)}
                  />
                  <small className="catalog-note">{cp.anodeFields.volArea.hint}</small>
                </label>
                <select
                  aria-label="volumetric area status"
                  value={anodeVolAreaStatus}
                  onChange={(e) => setAnodeVolAreaStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
                >
                  {QUICK_STATUSES.map((s) => (
                    <option key={s} value={s}>{cp.statusLabels[s]}</option>
                  ))}
                </select>
              </div>

              <div className="quick-param-row">
                <label className="quick-field">
                  <span>{cp.anodeFields.conductivity.label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    data-testid="quick-anode-sigma"
                    value={anodeSigmaEff}
                    onChange={(e) => setAnodeSigmaEff(e.target.value)}
                  />
                  <small className="catalog-note">{cp.anodeFields.conductivity.hint}</small>
                </label>
                <select
                  aria-label="conductivity status"
                  value={anodeSigmaStatus}
                  onChange={(e) => setAnodeSigmaStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)}
                >
                  {QUICK_STATUSES.map((s) => (
                    <option key={s} value={s}>{cp.statusLabels[s]}</option>
                  ))}
                </select>
              </div>

              <div className="quick-custom-grid-2">
                <label className="quick-field">
                  <span>{cp.thicknessStateLabel}</span>
                  <select
                    value={anodeThickBasis}
                    onChange={(e) => setAnodeThickBasis(e.target.value as CustomAnodeThicknessBasis)}
                  >
                    <option value="wet_uncompressed">{cp.thicknessStates.wet_uncompressed}</option>
                    <option value="dry_nominal">{cp.thicknessStates.dry_nominal}</option>
                    <option value="compressed_in_cell">{cp.thicknessStates.compressed_in_cell}</option>
                  </select>
                </label>
                <label className="quick-checkbox-field">
                  <input
                    type="checkbox"
                    checked={anodeThickAdj}
                    onChange={(e) => setAnodeThickAdj(e.target.checked)}
                  />
                  <span>{cp.adjustableThicknessCheckbox}</span>
                </label>
              </div>

              {anodeThickAdj && (
                <div className="quick-custom-grid-2">
                  <label className="quick-field">
                    <span>{cp.anodeFields.thickMin}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={anodeThickMinMm}
                      onChange={(e) => setAnodeThickMinMm(e.target.value)}
                    />
                  </label>
                  <label className="quick-field">
                    <span>{cp.anodeFields.thickMax}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={anodeThickMaxMm}
                      onChange={(e) => setAnodeThickMaxMm(e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          <label className="quick-field">
            <span>{cp.notesLabel}</span>
            <input
              type="text"
              value={anodeNotes}
              onChange={(e) => setAnodeNotes(e.target.value)}
              placeholder={cp.notesPlaceholder}
            />
          </label>

          <div className="quick-custom-actions">
            <button
              type="button"
              className="btn-primary-small"
              data-testid="quick-anode-save-btn"
              onClick={handleSaveAnode}
            >
              {anodeEditingRev ? cp.saveNewRevAndUseBtn : cp.saveAndUseBtn}
            </button>
            {anodeEditingRev && (
              <button
                type="button"
                className="btn-small"
                onClick={() => setAnodeEditingRev(null)}
              >
                {cp.cancelEditBtn}
              </button>
            )}
          </div>

          <button
            type="button"
            className="link-button"
            onClick={onOpenAdvancedAnodeWorkbench}
          >
            {cp.advancedAnodeLink} →
          </button>

          {/* Saved custom anodes list */}
          <div className="quick-saved-list">
            <div className="quick-custom-group-title">
              {cp.savedHeading} ({savedAnodes.length})
            </div>
            {savedAnodes.length === 0 ? (
              <small className="catalog-note">{cp.noSavedYet}</small>
            ) : (
              savedAnodes.map((rev) => {
                const isActive = config.anodeMaterialId === rev.profileId;
                return (
                  <div
                    key={rev.profileId}
                    className="quick-saved-item"
                    data-revision-id={rev.revisionId}
                    title={formatCustomRevisionMetadata(rev, locale)}
                  >
                    <div>
                      <strong>{formatCustomMaterialDisplayName(rev.name)}</strong>{' '}
                      {isActive && (
                        <span className="prov-status-badge prov-status-measured">
                          {cp.activeBadge}
                        </span>
                      )}
                    </div>
                    <div className="quick-saved-btns">
                      {!isActive && (
                        <button
                          type="button"
                          className="btn-snap"
                          onClick={() => onActivateCustomAnode(rev)}
                        >
                          {cp.useBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() =>
                          loadAnodeFromDraft(
                            {
                              name: rev.name,
                              sampleCode: rev.sampleCode,
                              structureClass: rev.structureClass,
                              color: rev.color,
                              isIllustrativeTemplate: rev.isIllustrativeTemplate,
                              fallbackReferenceAnodeId: rev.fallbackReferenceAnodeId,
                              solverParameters: rev.solverParameters,
                              characterization: rev.characterization,
                            },
                            rev
                          )
                        }
                      >
                        {cp.editBtn}
                      </button>
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() => {
                          const result = onUpdateAnodeLibrary(
                            setCustomAnodeArchivedInStore(anodeLibrary, rev.profileId, true)
                          );
                          if (!(result && result.ok === true)) {
                            setIoNotice(null);
                            setSessionOnlyState({
                              library: 'anode',
                              message: t.parameters.customPersistence.sessionOnlySaveNote,
                            });
                          } else {
                            setSessionOnlyState(null);
                          }
                          if (isActive) onDeactivateActiveAnode?.();
                        }}
                      >
                        {cp.archiveBtn}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: CUSTOM CATHODE ==================== */}
      {activeTab === 'cathode' && (
        <div className="quick-custom-form" data-testid="quick-custom-form-cathode">
          {cathodeEditingRev && (
            <div className="inline-info">
              {cp.editingRevBanner.replace('{name}', cathodeEditingRev.name)}
            </div>
          )}

          <div className="quick-custom-template-row">
            <label>
              <span>{cp.templateLabel}</span>
              <select
                value={cathodeTemplateId}
                onChange={(e) => setCathodeTemplateId(e.target.value)}
              >
                {CATHODE_MATERIALS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t.research.materialLabels.cathodes[m.id]?.name ?? m.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-small"
              data-testid="quick-cathode-fill-template"
              onClick={() =>
                loadCathodeFromDraft(createCustomCathodeDraftFromBuiltIn(cathodeTemplateId), null)
              }
            >
              {cp.applyTemplateBtn}
            </button>
          </div>

          <label className="quick-field">
            <span>{cp.nameLabel}</span>
            <input
              type="text"
              data-testid="quick-cathode-name"
              value={cathodeName}
              onChange={(e) => setCathodeName(e.target.value)}
              placeholder={
                locale === 'pl'
                  ? 'np. Węgiel aktywny z biomasy + PTFE'
                  : 'e.g. Biomass activated carbon + PTFE'
              }
            />
          </label>
          <div className="quick-custom-inline-pair">
            <label className="quick-field">
              <span>{cp.chemistryLabel}</span>
              <select
                value={cathodeClass}
                onChange={(e) => setCathodeClass(e.target.value as CustomCathodeChemistryClass)}
              >
                {(['carbon', 'm_n_c', 'metal_oxide', 'pgm', 'biocathode', 'bare_metal'] as const).map(
                  (cc) => (
                    <option key={cc} value={cc}>
                      {cp.chemistryLabels[cc]}
                    </option>
                  )
                )}
              </select>
            </label>
            <label className="quick-field quick-color-field">
              <span>{cp.colorLabel}</span>
              <input
                type="color"
                value={cathodeColor}
                onChange={(e) => setCathodeColor(e.target.value)}
              />
            </label>
          </div>

          <div className="quick-custom-group-title">{cp.l1GroupTitle}</div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.cathodeFields.i0.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-cathode-i0"
                value={cathodeI0}
                onChange={(e) => setCathodeI0(e.target.value)}
              />
              <small className="catalog-note">{cp.cathodeFields.i0.hint}</small>
            </label>
            <select
              aria-label="cathode i0 status"
              value={cathodeI0Status}
              onChange={(e) =>
                setCathodeI0Status(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
              }
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <div className="quick-field">
              <div className="quick-field-header">
                <label htmlFor="quick-cathode-alpha-input">{cp.cathodeFields.alpha.label}</label>
                {liveTafelMv !== null && (
                  <span className="prov-chip" data-testid="quick-cathode-tafel-preview">
                    {cp.tafelPreviewPrefix}: {formatFixedLocale(liveTafelMv, 1, locale)} mV/dec
                  </span>
                )}
              </div>
              <input
                id="quick-cathode-alpha-input"
                type="text"
                inputMode="decimal"
                data-testid="quick-cathode-alpha"
                value={cathodeAlpha}
                onChange={(e) => setCathodeAlpha(e.target.value)}
              />
              <small className="catalog-note">{cp.cathodeFields.alpha.hint}</small>
            </div>
            <select
              aria-label="alpha_c status"
              value={cathodeAlphaStatus}
              onChange={(e) =>
                setCathodeAlphaStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
              }
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.cathodeFields.asr.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-cathode-asr"
                value={cathodeAsrOhmCm2}
                onChange={(e) => setCathodeAsrOhmCm2(e.target.value)}
              />
              <small className="catalog-note">{cp.cathodeFields.asr.hint}</small>
            </label>
            <select
              aria-label="cathode ASR status"
              value={cathodeAsrStatus}
              onChange={(e) =>
                setCathodeAsrStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
              }
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <label className="quick-checkbox-field">
            <input
              type="checkbox"
              data-testid="quick-cathode-coated"
              checked={cathodeCoated}
              onChange={(e) => setCathodeCoated(e.target.checked)}
            />
            <span>{cp.coatedCheckbox}</span>
          </label>

          {cathodeCoated && (
            <>
              <div className="quick-param-row">
                <label className="quick-field">
                  <span>{cp.cathodeFields.loading.label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    data-testid="quick-cathode-loading"
                    value={cathodeLoading}
                    onChange={(e) => setCathodeLoading(e.target.value)}
                  />
                  <small className="catalog-note">{cp.cathodeFields.loading.hint}</small>
                </label>
                <select
                  aria-label="loading status"
                  value={cathodeLoadingStatus}
                  onChange={(e) =>
                    setCathodeLoadingStatus(
                      e.target.value as Exclude<CustomParameterStatus, 'unknown'>
                    )
                  }
                >
                  {QUICK_STATUSES.map((s) => (
                    <option key={s} value={s}>{cp.statusLabels[s]}</option>
                  ))}
                </select>
              </div>
              <label className="quick-field">
                <span>{cp.cathodeFields.halfLoading.label}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cathodeHalfLoading}
                  onChange={(e) => setCathodeHalfLoading(e.target.value)}
                />
                <small className="catalog-note">{cp.cathodeFields.halfLoading.hint}</small>
              </label>
            </>
          )}

          <label className="quick-field">
            <span>{cp.notesLabel}</span>
            <input
              type="text"
              value={cathodeNotes}
              onChange={(e) => setCathodeNotes(e.target.value)}
              placeholder={cp.notesPlaceholder}
            />
          </label>

          <div className="quick-custom-actions">
            <button
              type="button"
              className="btn-primary-small"
              data-testid="quick-cathode-save-btn"
              onClick={handleSaveCathode}
            >
              {cathodeEditingRev ? cp.saveNewRevAndUseBtn : cp.saveAndUseBtn}
            </button>
            {cathodeEditingRev && (
              <button
                type="button"
                className="btn-small"
                onClick={() => setCathodeEditingRev(null)}
              >
                {cp.cancelEditBtn}
              </button>
            )}
          </div>

          {/* Saved custom cathodes list */}
          <div className="quick-saved-list">
            <div className="quick-saved-header">
              <div className="quick-custom-group-title">
                {cp.savedHeading} ({savedCathodes.length})
              </div>
              <div className="quick-saved-btns">
                {savedCathodes.length > 0 && (
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="quick-cathode-export-json"
                    onClick={handleExportCathodes}
                  >
                    {locale === 'pl' ? 'Eksport JSON' : 'Export JSON'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-snap"
                  data-testid="quick-cathode-import-json"
                  onClick={() => cathodeFileRef.current?.click()}
                >
                  {locale === 'pl' ? 'Import JSON' : 'Import JSON'}
                </button>
                <input
                  ref={cathodeFileRef}
                  type="file"
                  accept=".json,application/json"
                  className="visually-hidden-file-input"
                  aria-label={locale === 'pl' ? 'Importuj własne katody JSON' : 'Import custom cathodes JSON'}
                  onChange={(e) => {
                    void handleImportCathodes(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
            {savedCathodes.length === 0 ? (
              <small className="catalog-note">{cp.noSavedYet}</small>
            ) : (
              savedCathodes.map((rev) => {
                const isActive = config.cathodeMaterialId === rev.profileId;
                return (
                  <div
                    key={rev.profileId}
                    className="quick-saved-item"
                    data-revision-id={rev.revisionId}
                    title={formatCustomRevisionMetadata(rev, locale)}
                  >
                    <div>
                      <strong>{formatCustomMaterialDisplayName(rev.name)}</strong>{' '}
                      {isActive && (
                        <span className="prov-status-badge prov-status-measured">
                          {cp.activeBadge}
                        </span>
                      )}
                    </div>
                    <div className="quick-saved-btns">
                      {!isActive && (
                        <button
                          type="button"
                          className="btn-snap"
                          onClick={() => onActivateCustomCathode(rev)}
                        >
                          {cp.useBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() => loadCathodeFromDraft(rev, rev)}
                      >
                        {cp.editBtn}
                      </button>
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() => {
                          const result = onUpdateCathodeLibrary(
                            setCustomCathodeArchivedInStore(cathodeLibrary, rev.profileId, true)
                          );
                          if (!(result && result.ok === true)) {
                            setIoNotice(null);
                            setSessionOnlyState({
                              library: 'cathode',
                              message: t.parameters.customPersistence.sessionOnlySaveNote,
                            });
                          } else {
                            setSessionOnlyState(null);
                          }
                          if (isActive) onDeactivateActiveCathode?.();
                        }}
                      >
                        {cp.archiveBtn}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: CUSTOM MEMBRANE / SEPARATOR ==================== */}
      {activeTab === 'membrane' && (
        <div className="quick-custom-form" data-testid="quick-custom-form-membrane">
          {membraneEditingRev && (
            <div className="inline-info">
              {cp.editingRevBanner.replace('{name}', membraneEditingRev.name)}
            </div>
          )}

          <div className="quick-custom-template-row">
            <label>
              <span>{cp.templateLabel}</span>
              <select
                value={membraneTemplateId}
                onChange={(e) => setMembraneTemplateId(e.target.value)}
              >
                {builtInSeparators.map((m) => (
                  <option key={m.id} value={m.id}>
                    {locale === 'pl' ? m.namePl : m.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn-small"
              data-testid="quick-membrane-fill-template"
              onClick={() =>
                loadMembraneFromDraft(createCustomMembraneDraftFromBuiltIn(membraneTemplateId), null)
              }
            >
              {cp.applyTemplateBtn}
            </button>
          </div>

          <label className="quick-field">
            <span>{cp.nameLabel}</span>
            <input
              type="text"
              data-testid="quick-membrane-name"
              value={membraneName}
              onChange={(e) => setMembraneName(e.target.value)}
              placeholder={
                locale === 'pl'
                  ? 'np. Membrana ceramiczna 2,5 mm'
                  : 'e.g. Ceramic clay separator 2.5 mm'
              }
            />
          </label>
          <div className="quick-custom-inline-pair">
            <label className="quick-field">
              <span>{cp.thicknessStateLabel}</span>
              <select
                value={membraneThickState}
                onChange={(e) =>
                  setMembraneThickState(e.target.value as CustomMembraneThicknessState)
                }
              >
                <option value="dry_nominal">{cp.thicknessStates.dry_nominal}</option>
                <option value="as_supplied">{cp.thicknessStates.as_supplied}</option>
              </select>
            </label>
            <label className="quick-field quick-color-field">
              <span>{cp.colorLabel}</span>
              <input
                type="color"
                value={membraneColor}
                onChange={(e) => setMembraneColor(e.target.value)}
              />
            </label>
          </div>

          <div className="quick-custom-group-title">{cp.l1GroupTitle}</div>

          <div className="quick-param-row">
            <div className="quick-field">
              <div className="quick-field-header">
                <label htmlFor="quick-membrane-thick-input">
                  {cp.membraneFields.thickness.label} ({membraneUnit === 'mm' ? 'mm' : 'µm'})
                </label>
                <div className="segmented compact-toggle" role="group" aria-label="Thickness unit">
                  <button
                    type="button"
                    className={membraneUnit === 'um' ? 'active' : ''}
                    onClick={() => {
                      if (membraneUnit !== 'um') {
                        const v = parseNum(membraneThickVal);
                        if (Number.isFinite(v)) setMembraneThickVal(fmtInput(v * 1000));
                        const lo = parseNum(membraneThickMin);
                        if (Number.isFinite(lo)) setMembraneThickMin(fmtInput(lo * 1000));
                        const hi = parseNum(membraneThickMax);
                        if (Number.isFinite(hi)) setMembraneThickMax(fmtInput(hi * 1000));
                        setMembraneUnit('um');
                      }
                    }}
                  >
                    µm
                  </button>
                  <button
                    type="button"
                    className={membraneUnit === 'mm' ? 'active' : ''}
                    onClick={() => {
                      if (membraneUnit !== 'mm') {
                        const v = parseNum(membraneThickVal);
                        if (Number.isFinite(v)) setMembraneThickVal(fmtInput(v / 1000));
                        const lo = parseNum(membraneThickMin);
                        if (Number.isFinite(lo)) setMembraneThickMin(fmtInput(lo / 1000));
                        const hi = parseNum(membraneThickMax);
                        if (Number.isFinite(hi)) setMembraneThickMax(fmtInput(hi / 1000));
                        setMembraneUnit('mm');
                      }
                    }}
                  >
                    mm
                  </button>
                </div>
              </div>
              <input
                id="quick-membrane-thick-input"
                type="text"
                inputMode="decimal"
                data-testid="quick-membrane-thickness"
                value={membraneThickVal}
                onChange={(e) => setMembraneThickVal(e.target.value)}
              />
              <small className="catalog-note">{cp.membraneFields.thickness.hint}</small>
            </div>
            <select
              aria-label="membrane thickness status"
              value={membraneThickStatus}
              onChange={(e) =>
                setMembraneThickStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
              }
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <div className="quick-param-row">
            <label className="quick-field">
              <span>{cp.membraneFields.asr.label}</span>
              <input
                type="text"
                inputMode="decimal"
                data-testid="quick-membrane-asr"
                value={membraneAsrOhmCm2}
                onChange={(e) => setMembraneAsrOhmCm2(e.target.value)}
              />
              <small className="catalog-note">{cp.membraneFields.asr.hint}</small>
            </label>
            <select
              aria-label="membrane ASR status"
              value={membraneAsrStatus}
              onChange={(e) =>
                setMembraneAsrStatus(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
              }
            >
              {QUICK_STATUSES.map((s) => (
                <option key={s} value={s}>{cp.statusLabels[s]}</option>
              ))}
            </select>
          </div>

          <label className="quick-checkbox-field">
            <input
              type="checkbox"
              data-testid="quick-membrane-ko2-unknown"
              checked={membraneKo2Unknown}
              onChange={(e) => setMembraneKo2Unknown(e.target.checked)}
            />
            <span>{cp.unknownKo2Checkbox}</span>
          </label>

          {!membraneKo2Unknown && (
            <div className="quick-param-row">
              <label className="quick-field">
                <span>{cp.membraneFields.ko2.label}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="quick-membrane-ko2"
                  value={membraneKo2UmPerS}
                  onChange={(e) => setMembraneKo2UmPerS(e.target.value)}
                />
                <small className="catalog-note">{cp.membraneFields.ko2.hint}</small>
              </label>
              <select
                aria-label="k_O2 status"
                value={membraneKo2Status}
                onChange={(e) =>
                  setMembraneKo2Status(e.target.value as Exclude<CustomParameterStatus, 'unknown'>)
                }
              >
                {QUICK_STATUSES.map((s) => (
                  <option key={s} value={s}>{cp.statusLabels[s]}</option>
                ))}
              </select>
            </div>
          )}

          <label className="quick-checkbox-field">
            <input
              type="checkbox"
              data-testid="quick-membrane-adjustable"
              checked={membraneThickAdj}
              onChange={(e) => setMembraneThickAdj(e.target.checked)}
            />
            <span>{cp.adjustableThicknessCheckbox}</span>
          </label>

          {membraneThickAdj && (
            <div className="quick-custom-grid-2">
              <label className="quick-field">
                <span>
                  {cp.membraneFields.thickMin} ({membraneUnit === 'mm' ? 'mm' : 'µm'})
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={membraneThickMin}
                  onChange={(e) => setMembraneThickMin(e.target.value)}
                />
              </label>
              <label className="quick-field">
                <span>
                  {cp.membraneFields.thickMax} ({membraneUnit === 'mm' ? 'mm' : 'µm'})
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={membraneThickMax}
                  onChange={(e) => setMembraneThickMax(e.target.value)}
                />
              </label>
              <label className="quick-field quick-field-full">
                <span>{cp.membraneFields.phi.label}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-testid="quick-membrane-phi"
                  value={membranePhi}
                  onChange={(e) => setMembranePhi(e.target.value)}
                />
                <small className="catalog-note">{cp.membraneFields.phi.hint}</small>
              </label>
            </div>
          )}

          <label className="quick-field">
            <span>{cp.notesLabel}</span>
            <input
              type="text"
              value={membraneNotes}
              onChange={(e) => setMembraneNotes(e.target.value)}
              placeholder={cp.notesPlaceholder}
            />
          </label>

          <div className="quick-custom-actions">
            <button
              type="button"
              className="btn-primary-small"
              data-testid="quick-membrane-save-btn"
              onClick={handleSaveMembrane}
            >
              {membraneEditingRev ? cp.saveNewRevAndUseBtn : cp.saveAndUseBtn}
            </button>
            {membraneEditingRev && (
              <button
                type="button"
                className="btn-small"
                onClick={() => setMembraneEditingRev(null)}
              >
                {cp.cancelEditBtn}
              </button>
            )}
          </div>

          {/* Saved custom membranes list */}
          <div className="quick-saved-list">
            <div className="quick-saved-header">
              <div className="quick-custom-group-title">
                {cp.savedHeading} ({savedMembranes.length})
              </div>
              <div className="quick-saved-btns">
                {savedMembranes.length > 0 && (
                  <button
                    type="button"
                    className="btn-snap"
                    data-testid="quick-membrane-export-json"
                    onClick={handleExportMembranes}
                  >
                    {locale === 'pl' ? 'Eksport JSON' : 'Export JSON'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-snap"
                  data-testid="quick-membrane-import-json"
                  onClick={() => membraneFileRef.current?.click()}
                >
                  {locale === 'pl' ? 'Import JSON' : 'Import JSON'}
                </button>
                <input
                  ref={membraneFileRef}
                  type="file"
                  accept=".json,application/json"
                  className="visually-hidden-file-input"
                  aria-label={locale === 'pl' ? 'Importuj własne membrany JSON' : 'Import custom membranes JSON'}
                  onChange={(e) => {
                    void handleImportMembranes(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
            {savedMembranes.length === 0 ? (
              <small className="catalog-note">{cp.noSavedYet}</small>
            ) : (
              savedMembranes.map((rev) => {
                const isActive = config.membraneMaterialId === rev.profileId;
                return (
                  <div
                    key={rev.profileId}
                    className="quick-saved-item"
                    data-revision-id={rev.revisionId}
                    title={formatCustomRevisionMetadata(rev, locale)}
                  >
                    <div>
                      <strong>{formatCustomMaterialDisplayName(rev.name)}</strong>{' '}
                      {isActive && (
                        <span className="prov-status-badge prov-status-measured">
                          {cp.activeBadge}
                        </span>
                      )}
                    </div>
                    <div className="quick-saved-btns">
                      {!isActive && (
                        <button
                          type="button"
                          className="btn-snap"
                          onClick={() => onActivateCustomMembrane(rev)}
                        >
                          {cp.useBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() => loadMembraneFromDraft(rev, rev)}
                      >
                        {cp.editBtn}
                      </button>
                      <button
                        type="button"
                        className="btn-snap"
                        onClick={() => {
                          const result = onUpdateMembraneLibrary(
                            setCustomMembraneArchivedInStore(membraneLibrary, rev.profileId, true)
                          );
                          if (!(result && result.ok === true)) {
                            setIoNotice(null);
                            setSessionOnlyState({
                              library: 'membrane',
                              message: t.parameters.customPersistence.sessionOnlySaveNote,
                            });
                          } else {
                            setSessionOnlyState(null);
                          }
                          if (isActive) onDeactivateActiveMembrane?.();
                        }}
                      >
                        {cp.archiveBtn}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      <small className="catalog-note">{cp.localPrivacyNote}</small>
    </div>
  );
}
