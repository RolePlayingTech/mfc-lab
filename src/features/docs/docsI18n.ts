import { CORPUS_RANGES } from '../../data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_LAYER_TREATMENTS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
} from '../../data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../data/catalogs/microbes.ts';
import type { Locale } from '../../i18n/types.ts';
import type {
  DocProvenanceClass,
  DocQuantityCategory,
  DocSectionId,
  DocVerificationClass,
  MethodologySourceKind,
} from './docTypes.ts';

export interface DocsUiDictionary {
  readonly pageTitle: string;
  readonly pageSubtitle: string;
  readonly navButtonShort: string;
  readonly navButtonAria: string;
  readonly backToLab: string;
  readonly backToLabAria: string;
  readonly printButton: string;
  readonly skipToContent: string;
  readonly tocTitle: string;
  readonly tocMobileToggleOpen: string;
  readonly tocMobileToggleClose: string;
  readonly loadingDocs: string;
  readonly copyLinkLabel: string;
  readonly copyLinkCopied: string;
  readonly copyLinkFailed: string;
  readonly copyLinkManualHint: string;
  readonly filterClearedForAnchor: string;
  readonly dismissNotice: string;
  readonly searchPlaceholder: string;
  readonly searchAriaLabel: string;
  readonly clearFilters: string;
  readonly filterProvenanceLabel: string;
  readonly filterVerificationLabel: string;
  readonly filterFidelityLabel: string;
  readonly filterTopologyLabel: string;
  readonly filterAllOption: string;
  readonly levelPickerTitle: string;
  readonly levelPickerSubtitle: string;
  readonly levelPickerAllTitle: string;
  readonly levelPickerAllSubtitle: string;
  readonly levelL3NoteTitle: string;
  readonly levelL3NoteBody: string;
  readonly advancedAuditFiltersToggle: string;
  readonly advancedAuditFiltersActiveCount: string;
  readonly methodology: {
    readonly intro: string;
    readonly sourceLegendTitle: string;
    readonly sourceLabels: Readonly<Record<MethodologySourceKind, string>>;
    readonly sourceDescriptions: Readonly<Record<MethodologySourceKind, string>>;
    readonly includesHeading: string;
    readonly approximationsHeading: string;
    readonly stepsJumpLabel: string;
    readonly stepBadgePrefix: string;
    readonly whatIsCalculatedLabel: string;
    readonly formulaLabel: string;
    readonly liveResultLabel: string;
    readonly liveResultLoading: string;
    readonly assumptionsLabel: string;
    readonly paramTableHeading: string;
    readonly paramColSymbol: string;
    readonly paramColValue: string;
    readonly paramColSource: string;
    readonly paramColExplanation: string;
    readonly fullEquationLink: string;
    readonly workedExampleLink: string;
    readonly inheritsBanner: string;
    readonly noMatchingSteps: string;
  };
  readonly matchCountLabel: string;
  readonly matchCountDetailed: string;
  readonly noMatchesText: string;
  readonly honestyBannerTitle: string;
  readonly honestyBannerBody: string;
  readonly identityHeading: string;
  readonly identityLabels: {
    readonly appVersion: string;
    readonly buildSha: string;
    readonly modelVersion: string;
    readonly solverVersion: string;
    readonly schemaVersion: string;
    readonly protocolVersion: string;
    readonly catalogSchema: string;
    readonly customMaterialSchema: string;
    readonly coverageCount: string;
  };
  readonly statusLegendTitle: string;
  readonly provenanceAxisTitle: string;
  readonly verificationAxisTitle: string;
  readonly provenanceLabels: Readonly<Record<DocProvenanceClass, string>>;
  readonly provenanceDescriptions: Readonly<Record<DocProvenanceClass, string>>;
  readonly verificationLabels: Readonly<Record<DocVerificationClass, string>>;
  readonly verificationDescriptions: Readonly<Record<DocVerificationClass, string>>;
  readonly categoryLabels: Readonly<Record<DocQuantityCategory, string>>;
  readonly sections: Readonly<Record<DocSectionId, { readonly title: string; readonly shortTitle: string }>>;
  readonly entryFields: {
    readonly symbol: string;
    readonly canonicalUnit: string;
    readonly displayUnits: string;
    readonly physicalBasis: string;
    readonly nominalOrFormula: string;
    readonly rangeOrDomain: string;
    readonly effectiveVsNominal: string;
    readonly applicability: string;
    readonly uncertainty: string;
    readonly dependencies: string;
    readonly limitations: string;
    readonly sourceCode: string;
    readonly citations: string;
    readonly openDefects: string;
    readonly displayOnlyBadge: string;
    readonly unwiredBadge: string;
  };
  readonly equationFields: {
    readonly formula: string;
    readonly symbols: string;
    readonly derivation: string;
    readonly signConvention: string;
    readonly numericalMethod: string;
    readonly boundaryConditions: string;
    readonly limitations: string;
  };
  readonly workedExamples: {
    readonly heading: string;
    readonly intro: string;
    readonly loadingLabel: string;
    readonly benchmarkLoadingLabel: string;
    readonly inputsLabel: string;
    readonly intermediatesLabel: string;
    readonly outputsLabel: string;
    readonly checksLabel: string;
    readonly benchmarkTableHeading: string;
    readonly benchmarkTableIntro: string;
    readonly cols: {
      readonly study: string;
      readonly condition: string;
      readonly reportedPower: string;
      readonly simulatedPower: string;
      readonly ratio: string;
      readonly reportedCe: string;
      readonly simulatedCe: string;
      readonly warnings: string;
    };
  };
  readonly catalogs: {
    readonly liveNotice: string;
    readonly tabs: {
      readonly anodes: string;
      readonly cathodes: string;
      readonly treatments: string;
      readonly gdls: string;
      readonly membranes: string;
      readonly microbes: string;
      readonly corpus: string;
      readonly customContract: string;
    };
    readonly customPrivacyTitle: string;
    readonly customPrivacyBody: string;
    readonly unwiredTreatmentsNote: string;
  };
  readonly visualsExports: {
    readonly solverVsSchematicTitle: string;
    readonly workersTitle: string;
    readonly exportsTitle: string;
    readonly excludedTitle: string;
  };
  readonly validationDefects: {
    readonly defectsTitle: string;
    readonly statusOpen: string;
    readonly statusResolved: string;
    readonly protocolsTitle: string;
    readonly controlledVarsLabel: string;
    readonly observablesLabel: string;
    readonly criteriaLabel: string;
    readonly missingEvidenceLabel: string;
    readonly selfReviewDisclosureTitle: string;
    readonly selfReviewDisclosureBody: string;
  };
  readonly glossaryBib: {
    readonly glossaryTitle: string;
    readonly bibliographyTitle: string;
    readonly upstreamCatalogsTitle: string;
    readonly unverifiedSectionTitle: string;
    readonly unverifiedSectionIntro: string;
    readonly locatorLabel: string;
    readonly conditionsLabel: string;
    readonly conversionLabel: string;
    readonly licenseLabel: string;
    readonly verificationNoteLabel: string;
  };
}

export const DOCS_I18N: Readonly<Record<Locale, DocsUiDictionary>> = {
  en: {
    pageTitle: 'Scientific & Technical Reference',
    pageSubtitle:
      'Auditable documentation of the deployed MFC Lab simulation kernel, parameters, equations, open catalogs, numerical methods, limitations, and primary literature evidence.',
    navButtonShort: 'Docs',
    navButtonAria: 'Open public scientific documentation reference',
    backToLab: '← Back to Lab',
    backToLabAria: 'Return to active laboratory workspace without resetting state',
    printButton: 'Print / PDF',
    skipToContent: 'Skip to documentation content',
    tocTitle: 'Contents',
    tocMobileToggleOpen: 'Contents & sections',
    tocMobileToggleClose: 'Close contents',
    loadingDocs: 'Loading scientific reference documentation…',
    copyLinkLabel: 'Copy anchor link',
    copyLinkCopied: 'Copied',
    copyLinkFailed: 'Copy URL',
    copyLinkManualHint: 'Clipboard unavailable — select and copy canonical URL',
    filterClearedForAnchor: 'Cleared active filters to jump to #{anchor}.',
    dismissNotice: 'Dismiss',
    searchPlaceholder: 'Search parameters, symbols, equations, materials, DOIs, issues…',
    searchAriaLabel: 'Filter scientific documentation entries',
    clearFilters: 'Reset filters',
    filterProvenanceLabel: 'Provenance',
    filterVerificationLabel: 'Verification',
    filterFidelityLabel: 'Model level',
    filterTopologyLabel: 'Topology',
    filterAllOption: 'All',
    levelPickerTitle: 'Browse by model advancement level (modeling approach & assumptions)',
    levelPickerSubtitle:
      'Choose a modeling tier to inspect its exact physical approximations and step-by-step calculation chain — or view all three levels side by side.',
    levelPickerAllTitle: 'All levels (L0 · L1 · L2)',
    levelPickerAllSubtitle: 'Full ladder & complete reference inventory',
    levelL3NoteTitle: 'Why L0, L1, L2 (and where is L3)?',
    levelL3NoteBody:
      'MFC Lab numbers its three deployed modeling levels from zero: L0 (Tier 1 — analytic circuit), L1 (Tier 2 — 0D coupled electrochemistry & biofilm), and L2 (Tier 3 — 1D porous-anode FVM). A higher L3 level (2D/3D CFD, local pore pH gradients, and multi-guild networks) is not yet implemented — this documentation covers only deployed code.',
    advancedAuditFiltersToggle: 'Optional audit filters (provenance, verification, topology)',
    advancedAuditFiltersActiveCount: '{count} active',
    methodology: {
      intro:
        'Follow each calculation stage in the exact order executed by the simulation kernel: what is computed, the exact formula, its modeling approximations, live numerical results from the canonical preset, and whether every symbol comes from a user control, a cited study/catalog, a fundamental constant, a prior step, or a model assumption.',
      sourceLegendTitle: 'How to read parameter origins in every formula',
      sourceLabels: {
        user_control: 'User control',
        literature: 'Literature / catalog',
        physical_constant: 'Physical constant',
        derived_step: 'Prior step output',
        model_assumption: 'Model assumption',
      },
      sourceDescriptions: {
        user_control: 'Set directly by the user via sliders, selectors, or preset defaults in the Lab.',
        literature: 'Taken from a cited scientific study, thermodynamic table, or material/microbe catalog.',
        physical_constant: 'Exact fundamental SI constant (CODATA 2018 / stoichiometric molar mass).',
        derived_step: 'Computed deterministically in an earlier step of this calculation chain.',
        model_assumption: 'Illustrative coefficient, numerical floor, or structural approximation pending calibration.',
      },
      includesHeading: 'What this level models',
      approximationsHeading: 'Approximations & what is omitted',
      stepsJumpLabel: 'Calculation chain',
      stepBadgePrefix: 'Step',
      whatIsCalculatedLabel: 'What is calculated here',
      formulaLabel: 'Formula implemented in code',
      liveResultLabel: 'Live kernel result (canonical example)',
      liveResultLoading: 'Computing live values from simulation kernel…',
      assumptionsLabel: 'Assumptions & limitations in this step',
      paramTableHeading: 'Where does every value in the formula come from?',
      paramColSymbol: 'Symbol & parameter',
      paramColValue: 'Value & unit',
      paramColSource: 'Origin',
      paramColExplanation: 'Exact source, control, or citation',
      fullEquationLink: 'Formal equation spec',
      workedExampleLink: 'Full worked example',
      inheritsBanner:
        'L2 inherits the thermodynamic Nernst resolver, cathode two-film GDL transport, parallel cathode Butler–Volmer kinetics, and bulk electrolyte/membrane/contact ohmic breakdown from L1 — replacing the 0D lumped anode with the explicit 1D porous-electrode FVM below.',
      noMatchingSteps: 'No step-by-step methodology cards match the current search query.',
    },
    matchCountLabel: 'Showing {shown} of {total} indexed items',
    matchCountDetailed:
      'Showing {shown} of {total} indexed items ({quantities} quantities · {equations} equations · {catalogs} catalog · {other} references)',
    noMatchesText:
      'No documentation entries, equations, catalog records, or references match the current search and filters. Reset filters to view the full auditable inventory.',
    honestyBannerTitle: 'Audit of the deployed implementation — not experimental validation',
    honestyBannerBody:
      'This reference describes exactly what the deployed MFC Lab code computes, including clamps, fallbacks, illustrative assumptions, unverified citations, and known discrepancies against published experiments. A calculated value is not a measurement, a literature number is not proof for this reactor, and a curve fit is not held-out validation. Local user experiments and custom material profiles stay strictly in your browser and are never published here.',
    identityHeading: 'Deployed Implementation & Schema Identity',
    identityLabels: {
      appVersion: 'App version',
      buildSha: 'Build SHA',
      modelVersion: 'Model version',
      solverVersion: 'Solver version',
      schemaVersion: 'Config schema',
      protocolVersion: 'Protocol manifest',
      catalogSchema: 'Catalog schema',
      customMaterialSchema: 'Custom material schema',
      coverageCount: 'Audited inventory items',
    },
    statusLegendTitle: 'Two Independent Status Axes (Never Conflated)',
    provenanceAxisTitle: '1. Provenance (Origin of value)',
    verificationAxisTitle: '2. Source Verification & Code Audit',
    provenanceLabels: {
      measured: 'Measured (cited study)',
      literature_range: 'Literature range',
      fitted: 'Fitted / calibrated',
      calculated: 'Calculated (model output)',
      assumed_illustrative: 'Assumed / illustrative',
      unknown: 'Unknown (not zero)',
    },
    provenanceDescriptions: {
      measured: 'Reported experimental measurement in a specific cited study under stated conditions.',
      literature_range: 'Bounded range synthesized from published studies; not a measurement on your reactor.',
      fitted: 'Obtained by mathematical parameter fitting; requires held-out validation.',
      calculated: 'Deterministic equation output derived from inputs and physical constants.',
      assumed_illustrative: 'Placeholder or order-of-magnitude model assumption pending wet-lab calibration.',
      unknown: 'Unmeasured / unavailable value — strictly distinct from numeric zero.',
    },
    verificationLabels: {
      source_verified: 'Source verified',
      abstract_or_index_only: 'Abstract / index verified',
      not_checked_inaccessible: 'Not checked / inaccessible',
      conflicting_evidence: 'Conflicting evidence',
      known_implementation_defect: 'Known implementation defect',
    },
    verificationDescriptions: {
      source_verified: 'Equation, constant, or quantitative table checked directly against primary evidence and code.',
      abstract_or_index_only: 'Bibliographic record and topic verified via DOI/index/abstract; full-text table not directly extracted.',
      not_checked_inaccessible: 'Paywalled, pending DOI, or vendor sheet not directly inspected in full text.',
      conflicting_evidence: 'Cited paper or primary value conflicts with the catalog entry (logged as open issue).',
      known_implementation_defect: 'Deployed code exhibits a documented discrepancy or defect tracked in GitHub issues.',
    },
    categoryLabels: {
      constant: 'Physical constant',
      thermodynamics: 'Thermodynamics',
      control_config: 'Control / Config input',
      research_override: 'Research override',
      state_var: 'Dynamic state',
      derived_output: 'Derived output',
      diagnostic: 'Diagnostic / metric',
      visual_or_export: 'Visual / Export contract',
    },
    sections: {
      'sec-methodology': {
        title: 'Step-by-Step Calculation Methodology & Parameter Origins (L0 / L1 / L2)',
        shortTitle: '★ Step-by-Step Methodology',
      },
      'sec-overview': {
        title: '1. Deployed Identity, Scope & Epistemic Framework',
        shortTitle: '1. Overview & Status',
      },
      'sec-modes-topologies': {
        title: '2. Topologies, Fidelity Ladder (L0/L1/L2) & Workflow Modes',
        shortTitle: '2. Topologies & L0/L1/L2',
      },
      'sec-constants-thermo': {
        title: '3. Physical Constants, Substrate Thermodynamics & Unit Conversions',
        shortTitle: '3. Constants & Thermo',
      },
      'sec-parameters-controls': {
        title: '4. User Controls, Configuration Schema, Overrides & Clamps',
        shortTitle: '4. Controls & Overrides',
      },
      'sec-equations-numerical': {
        title: '5. Governing Equations, Numerical Solvers & Live Worked Examples',
        shortTitle: '5. Equations & Examples',
      },
      'sec-outputs-states': {
        title: '6. State Variables, Derived Outputs, Diagnostics & Warning Codes',
        shortTitle: '6. Outputs & States',
      },
      'sec-catalogs': {
        title: '7. Complete Typed Catalog Audit & Custom Material Contract',
        shortTitle: '7. Catalogs & Materials',
      },
      'sec-visuals-exports': {
        title: '8. Solver vs Schematic Visuals, Workers, Exports & Exclusions',
        shortTitle: '8. Visuals & Exports',
      },
      'sec-validation-defects': {
        title: '9. Model Limitations, Published Comparisons, Open Defects & Validation Guide',
        shortTitle: '9. Defects & Validation',
      },
      'sec-glossary-bibliography': {
        title: '10. Scientific Glossary & Auditable Bibliography',
        shortTitle: '10. Glossary & Sources',
      },
    },
    entryFields: {
      symbol: 'Symbol',
      canonicalUnit: 'Canonical SI unit',
      displayUnits: 'UI display units',
      physicalBasis: 'Physical basis / normalization',
      nominalOrFormula: 'Implemented nominal / formula',
      rangeOrDomain: 'Valid range / domain',
      effectiveVsNominal: 'Effective vs nominal (clamps & fallbacks)',
      applicability: 'Applicability',
      uncertainty: 'Uncertainty / sensitivity',
      dependencies: 'Coupled dependencies',
      limitations: 'Limitations & caveats',
      sourceCode: 'Code locator',
      citations: 'Evidence / citations',
      openDefects: 'Open defects',
      displayOnlyBadge: 'Display / schematic only',
      unwiredBadge: 'Unwired / unused in solver',
    },
    equationFields: {
      formula: 'Implemented equation(s)',
      symbols: 'Symbols & units',
      derivation: 'Physical rationale & derivation',
      signConvention: 'Sign convention',
      numericalMethod: 'Numerical method & tolerances',
      boundaryConditions: 'Boundary / initial conditions',
      limitations: 'Validity domain & limitations',
    },
    workedExamples: {
      heading: 'Live Reproducible Worked Examples (Computed Directly from Kernel)',
      intro:
        'Every number below is computed deterministically after first paint by calling the exact deployed pure functions (evaluateCircuit, buildSnapshot, resolveMembraneSeparator, computeCathodeO2Transport, evaluatePublishedLiteratureBenchmark) and is verified by automated unit tests.',
      loadingLabel: 'Computing live worked examples from simulation kernel…',
      benchmarkLoadingLabel: 'Evaluating live uncalibrated literature benchmark comparisons…',
      inputsLabel: 'Inputs',
      intermediatesLabel: 'Key intermediate quantities',
      outputsLabel: 'Computed operating point & balances',
      checksLabel: 'Conservation & residual checks',
      benchmarkTableHeading: 'Uncalibrated Model vs Published Summary Tables (Not Validation)',
      benchmarkTableIntro:
        'Computed live via evaluatePublishedLiteratureBenchmark. These literature comparisons highlight systematic model discrepancies (e.g. GDL flooding inversion, neutral-pH baseline overprediction, separator pH-splitting) and do not constitute held-out pointwise experimental validation (#43, #44, #26).',
      cols: {
        study: 'Study',
        condition: 'Condition',
        reportedPower: 'Reported P (mW/m²)',
        simulatedPower: 'Simulated P (mW/m²)',
        ratio: 'Sim / Rep',
        reportedCe: 'Reported CE (%)',
        simulatedCe: 'Sim CE_inst (%)',
        warnings: 'Active warnings',
      },
    },
    catalogs: {
      liveNotice:
        'All tables below are rendered directly from the typed TypeScript catalog modules (single source of truth). No values are copied manually into prose.',
      tabs: {
        anodes: `Anodes (${ANODE_MATERIALS.length})`,
        cathodes: `Cathode materials (${CATHODE_MATERIALS.length})`,
        treatments: `Treatments (${ANODE_SURFACE_TREATMENTS.length} + ${CATHODE_LAYER_TREATMENTS.length} unwired)`,
        gdls: `GDLs & Presets (${GDL_CATALOG.length} + ${CATHODE_ASSEMBLY_PRESETS.length})`,
        membranes: `Separators (${MEMBRANE_MATERIALS.length})`,
        microbes: `Microbes (${MICROBE_CATALOG.length})`,
        corpus: `Corpus p10–p90 (${Object.keys(CORPUS_RANGES).length})`,
        customContract: 'Custom materials (#45)',
      },
      customPrivacyTitle: 'Strict local-first privacy & persistence recovery boundary',
      customPrivacyBody:
        'Custom anode, cathode, and separator profiles created in the #45 workbench live strictly in browser localStorage and are embedded as immutable inline snapshots inside saved runs/manifests. They are never uploaded, committed, or published on this public documentation page.',
      unwiredTreatmentsNote:
        'Informational metadata only: CATHODE_LAYER_TREATMENTS below are stored in src/data/catalogs/materials.ts for reference and are NOT wired into the L1 or L2 cathode solver (cathode binder resistance is represented via cathode/GDL catalog ASR; updated in #57).',
    },
    visualsExports: {
      solverVsSchematicTitle: 'Distinction Between Solver-Computed Quantities & Schematic Visuals',
      workersTitle: 'Dual Web Worker Architecture & Stale-Result Guards',
      exportsTitle: 'Export & Import Format Contracts',
      excludedTitle: 'Deliberately Excluded Non-Scientific UI Details',
    },
    validationDefects: {
      defectsTitle: 'Open Scientific Limitations & Resolved Audit Ledger',
      statusOpen: 'Open',
      statusResolved: 'Resolved in current release',
      protocolsTitle: 'Recommended Experimental Validation Protocols (Missing Evidence)',
      controlledVarsLabel: 'Controlled variables',
      observablesLabel: 'Required observables & units',
      criteriaLabel: 'Quantitative pass / falsification criteria',
      missingEvidenceLabel: 'Currently missing evidence',
      selfReviewDisclosureTitle: 'Audit & review status disclosure',
      selfReviewDisclosureBody:
        'This documentation audit was produced by a single-agent code and literature inspection with a fresh critical self-review pass. It is NOT an independent third-party peer review or wet-lab experimental sign-off.',
    },
    glossaryBib: {
      glossaryTitle: 'Scientific & Numerical Glossary',
      bibliographyTitle: 'Complete Auditable Bibliography',
      upstreamCatalogsTitle: 'Pinned Upstream Open Catalogs',
      unverifiedSectionTitle: 'Unverified, Inaccessible & Conflicting Citations Ledger',
      unverifiedSectionIntro:
        'Every citation whose primary full-text table was not directly examined, whose DOI is pending/unindexed, or whose cited value conflicts with the primary publication is isolated here for transparency.',
      locatorLabel: 'Verified locator',
      conditionsLabel: 'Original units & conditions',
      conversionLabel: 'Unit conversion / derivation',
      licenseLabel: 'License',
      verificationNoteLabel: 'Verification note',
    },
  },
  pl: {
    pageTitle: 'Dokumentacja Naukowa i Techniczna',
    pageSubtitle:
      'Audytowalny opis wdrożonego jądra symulacji MFC Lab: parametry, równania, otwarte katalogi, metody numeryczne, ograniczenia i weryfikacja źródeł pierwotnych.',
    navButtonShort: 'Dokumentacja',
    navButtonAria: 'Otwórz publiczną dokumentację naukową MFC Lab',
    backToLab: '← Powrót do laboratorium',
    backToLabAria: 'Wróć do aktywnego laboratorium bez resetowania stanu',
    printButton: 'Drukuj / PDF',
    skipToContent: 'Przejdź do treści dokumentacji',
    tocTitle: 'Spis treści',
    tocMobileToggleOpen: 'Spis treści i sekcje',
    tocMobileToggleClose: 'Zamknij spis treści',
    loadingDocs: 'Wczytywanie dokumentacji naukowej…',
    copyLinkLabel: 'Kopiuj link do kotwicy',
    copyLinkCopied: 'Skopiowano',
    copyLinkFailed: 'Kopiuj link',
    copyLinkManualHint: 'Schowek niedostępny — zaznacz i skopiuj kanoniczny adres',
    filterClearedForAnchor: 'Wyczyszczono aktywne filtry, aby przejść do #{anchor}.',
    dismissNotice: 'Zamknij',
    searchPlaceholder: 'Szukaj parametrów, symboli, równań, materiałów, DOI, zgłoszeń…',
    searchAriaLabel: 'Filtruj wpisy dokumentacji naukowej',
    clearFilters: 'Wyczyść filtry',
    filterProvenanceLabel: 'Pochodzenie',
    filterVerificationLabel: 'Weryfikacja',
    filterFidelityLabel: 'Poziom modelu',
    filterTopologyLabel: 'Topologia',
    filterAllOption: 'Wszystkie',
    levelPickerTitle: 'Wybierz stopień zaawansowania modelu (metodyka i przybliżenia)',
    levelPickerSubtitle:
      'Każdy poziom oznacza inny sposób modelowania fizyki ogniwa. Wybierz poziom, aby prześledzić krok po kroku założenia, wzory i źródła wszystkich parametrów.',
    levelPickerAllTitle: 'Wszystkie poziomy (L0 · L1 · L2)',
    levelPickerAllSubtitle: 'Pełna drabina modeli i kompletny inwentarz',
    levelL3NoteTitle: 'Dlaczego L0, L1, L2 (i gdzie jest L3)?',
    levelL3NoteBody:
      'MFC Lab numeruje trzy zaimplementowane poziomy zaawansowania od zera: L0 (1. stopień — obwód analityczny), L1 (2. stopień — model skupiony 0D: Nernst, BV, GDL i biofilm) oraz L2 (3. stopień — przestrzenna porowata anoda 1D FVM). Wyższy poziom L3 (pełny model 2D/3D CFD, lokalne gradienty pH w porach i sieci wielogildiowe) nie jest jeszcze wdrożony — dokumentacja opisuje wyłącznie działający kod.',
    advancedAuditFiltersToggle: 'Opcjonalne filtry audytowe (pochodzenie, weryfikacja, topologia)',
    advancedAuditFiltersActiveCount: 'aktywne: {count}',
    methodology: {
      intro:
        'Prześledź obliczenia w dokładnej kolejności wykonywanej przez jądro symulacji: co jest wyliczane w danym kroku, jak wygląda wzór, jakie przyjęto przybliżenia, jakie wartości zwraca żywe jądro dla domyślnego presetu oraz czy każdy składnik pochodzi z ustawień użytkownika, badania literaturowego/katalogu, stałej fizycznej, poprzedniego kroku czy założenia modelowego.',
      sourceLegendTitle: 'Legenda pochodzenia parametrów we wzorach',
      sourceLabels: {
        user_control: 'Ustawiane przez użytkownika',
        literature: 'Z badania literaturowego / katalogu',
        physical_constant: 'Stała fizyczna (SI)',
        derived_step: 'Wyliczone w poprzednim kroku',
        model_assumption: 'Założenie modelowe / poglądowe',
      },
      sourceDescriptions: {
        user_control: 'Zadawane bezpośrednio przez użytkownika suwakami, listami wyboru lub wartościami domyślnymi presetu.',
        literature: 'Przyjęte z cytowanej publikacji naukowej, tablic termodynamicznych lub katalogu materiałów/mikroorganizmów.',
        physical_constant: 'Dokładna stała fundamentalna układu SI (CODATA 2018 lub stechiometryczna masa molowa).',
        derived_step: 'Obliczane deterministycznie w jednym z wcześniejszych kroków tego samego łańcucha.',
        model_assumption: 'Współczynnik poglądowy, dolna granica numeryczna lub przybliżenie wymagające kalibracji laboratoryjnej.',
      },
      includesHeading: 'Co ten poziom modeluje',
      approximationsHeading: 'Przybliżenia i czego ten poziom NIE uwzględnia',
      stepsJumpLabel: 'Kolejność obliczeń',
      stepBadgePrefix: 'Krok',
      whatIsCalculatedLabel: 'Co jest wyliczane w tym kroku',
      formulaLabel: 'Wzór zaimplementowany w kodzie',
      liveResultLabel: 'Żywy wynik z jądra (dla domyślnego przykładu)',
      liveResultLoading: 'Obliczanie żywych wartości z jądra symulacji…',
      assumptionsLabel: 'Założenia i ograniczenia tego kroku',
      paramTableHeading: 'Skąd pochodzą poszczególne wartości we wzorze?',
      paramColSymbol: 'Symbol i wielkość',
      paramColValue: 'Wartość i jednostka',
      paramColSource: 'Skąd pochodzi',
      paramColExplanation: 'Dokładne źródło, kontrolka lub publikacja',
      fullEquationLink: 'Pełna specyfikacja równania',
      workedExampleLink: 'Pełny przykład obliczeniowy',
      inheritsBanner:
        'Poziom L2 dziedziczy z L1 cały resolver Nernsta (stosowany lokalnie w każdym węźle), dwustrefowy transport O₂ w GDL, kinetykę katody ORR oraz opór elektrolitu, membrany i styków — zastępując skupioną anodę 0D jawnym modelem porowatej anody 1D FVM opisanym poniżej.',
      noMatchingSteps: 'Żaden krok metodyki nie pasuje do bieżącej frazy wyszukiwania.',
    },
    matchCountLabel: 'Wyświetlono {shown} z {total} pozycji indeksu',
    matchCountDetailed:
      'Wyświetlono {shown} z {total} pozycji ({quantities} wielkości · {equations} równań · {catalogs} katalog · {other} źródła i słownik)',
    noMatchesText:
      'Żaden wpis, równanie, rekord katalogu ani cytowanie nie pasuje do bieżących filtrów. Wyczyść filtry, aby zobaczyć cały inwentarz.',
    honestyBannerTitle: 'Audyt wdrożonej implementacji — nie walidacja eksperymentalna',
    honestyBannerBody:
      'Ta strona opisuje dokładnie to, co oblicza wdrożony kod MFC Lab — łącznie z ograniczeniami zakresów, wartościami zastępczymi, założeniami poglądowymi, niezweryfikowanymi cytowaniami oraz znanymi rozbieżnościami względem publikacji. Wartość obliczona nie jest pomiarem, wynik z literatury nie dowodzi poprawności dla konkretnego reaktora, a dopasowanie krzywej nie stanowi niezależnej walidacji. Lokalne eksperymenty i własne profile materiałów pozostają wyłącznie w przeglądarce użytkownika i nigdy nie są tu publikowane.',
    identityHeading: 'Tożsamość wdrożonej aplikacji i schematów danych',
    identityLabels: {
      appVersion: 'Wersja aplikacji',
      buildSha: 'SHA kompilacji',
      modelVersion: 'Wersja modelu',
      solverVersion: 'Wersja solvera',
      schemaVersion: 'Schemat konfiguracji',
      protocolVersion: 'Manifest protokołu',
      catalogSchema: 'Schemat katalogów',
      customMaterialSchema: 'Schemat własnych materiałów',
      coverageCount: 'Zaudytowane pozycje inwentarza',
    },
    statusLegendTitle: 'Dwie niezależne osie statusu (nigdy niełączone)',
    provenanceAxisTitle: '1. Pochodzenie wartości (epistemika)',
    verificationAxisTitle: '2. Weryfikacja źródła i audyt kodu',
    provenanceLabels: {
      measured: 'Zmierzone (cytowane badanie)',
      literature_range: 'Zakres literaturowy',
      fitted: 'Dopasowane / kalibrowane',
      calculated: 'Obliczone (wynik modelu)',
      assumed_illustrative: 'Założone / poglądowe',
      unknown: 'Nieznane (nie zero)',
    },
    provenanceDescriptions: {
      measured: 'Eksperymentalny pomiar zaraportowany w konkretnej cytowanej pracy w podanych warunkach.',
      literature_range: 'Zakres zestawiony z publikacji naukowych; nie jest pomiarem na tym reaktorze.',
      fitted: 'Wartość wyznaczona przez dopasowanie numeryczne; wymaga niezależnej walidacji.',
      calculated: 'Deterministyczny wynik równania wyliczony z wejść i stałych fizycznych.',
      assumed_illustrative: 'Założenie poglądowe lub rząd wielkości do czasu kalibracji laboratoryjnej.',
      unknown: 'Brak danych pomiarowych — wyraźnie rozróżnione od zera liczbowego.',
    },
    verificationLabels: {
      source_verified: 'Źródło zweryfikowane',
      abstract_or_index_only: 'Zweryfikowany abstrakt / indeks',
      not_checked_inaccessible: 'Niesprawdzone / niedostępne',
      conflicting_evidence: 'Sprzeczne dowody / błąd cytatu',
      known_implementation_defect: 'Znany defekt implementacji',
    },
    verificationDescriptions: {
      source_verified: 'Równanie, stała lub tabela liczbowo sprawdzone bezpośrednio w źródle pierwotnym i kodzie.',
      abstract_or_index_only: 'Metadane bibliograficzne i tematyka potwierdzone przez DOI/indeks/abstrakt; pełny tekst nie był ekstrahowany tabelarycznie.',
      not_checked_inaccessible: 'Pełny tekst za paywallem, brakujący DOI lub karta katalogowa niesprawdzona bezpośrednio.',
      conflicting_evidence: 'Cytowana praca lub wartość pierwotna koliduje z wpisem w katalogu (zgłoszono defekt).',
      known_implementation_defect: 'Wdrożony kod wykazuje udokumentowaną rozbieżność lub błąd śledzony na GitHubie.',
    },
    categoryLabels: {
      constant: 'Stała fizyczna',
      thermodynamics: 'Termodynamika',
      control_config: 'Kontrolka / parametr konfiguracji',
      research_override: 'Nadpisanie badawcze',
      state_var: 'Zmienna stanu',
      derived_output: 'Wielkość wynikowa',
      diagnostic: 'Diagnostyka / metryka',
      visual_or_export: 'Wizualizacja / eksport',
    },
    sections: {
      'sec-methodology': {
        title: 'Metodyka obliczeń krok po kroku i pochodzenie parametrów (L0 / L1 / L2)',
        shortTitle: '★ Metodyka krok po kroku',
      },
      'sec-overview': {
        title: '1. Tożsamość wdrożenia, zakres i zasady epistemiczne',
        shortTitle: '1. Przegląd i statusy',
      },
      'sec-modes-topologies': {
        title: '2. Topologie, drabina poziomów modelu (L0/L1/L2) i tryby pracy',
        shortTitle: '2. Topologie i L0/L1/L2',
      },
      'sec-constants-thermo': {
        title: '3. Stałe fizyczne, termodynamika substratów i konwersje jednostek',
        shortTitle: '3. Stałe i termodynamika',
      },
      'sec-parameters-controls': {
        title: '4. Kontrolki użytkownika, schemat konfiguracji, nadpisania i ograniczenia',
        shortTitle: '4. Kontrolki i nadpisania',
      },
      'sec-equations-numerical': {
        title: '5. Równania rządzące, metody numeryczne i żywe przykłady obliczeniowe',
        shortTitle: '5. Równania i przykłady',
      },
      'sec-outputs-states': {
        title: '6. Zmienne stanu, wyjścia pochodne, diagnostyka i kody ostrzeżeń',
        shortTitle: '6. Wyjścia i stany',
      },
      'sec-catalogs': {
        title: '7. Pełny audyt katalogów typowanych i kontrakt własnych materiałów',
        shortTitle: '7. Katalogi i materiały',
      },
      'sec-visuals-exports': {
        title: '8. Wizualizacje obliczeniowe vs schematyczne, workery, eksporty i wyłączenia',
        shortTitle: '8. Wizualizacje i eksporty',
      },
      'sec-validation-defects': {
        title: '9. Ograniczenia modelu, porównania z publikacjami, otwarte defekty i walidacja',
        shortTitle: '9. Defekty i walidacja',
      },
      'sec-glossary-bibliography': {
        title: '10. Słownik pojęć naukowych i audytowalna bibliografia',
        shortTitle: '10. Słownik i źródła',
      },
    },
    entryFields: {
      symbol: 'Symbol',
      canonicalUnit: 'Jednostka kanoniczna SI',
      displayUnits: 'Jednostki w interfejsie',
      physicalBasis: 'Baza fizyczna / normalizacja',
      nominalOrFormula: 'Zaimplementowana wartość / wzór',
      rangeOrDomain: 'Zakres / dziedzina',
      effectiveVsNominal: 'Wartość efektywna vs nominalna (ograniczenia i zamienniki)',
      applicability: 'Zastosowanie',
      uncertainty: 'Niepewność / wrażliwość',
      dependencies: 'Sprzężone zależności',
      limitations: 'Ograniczenia i zastrzeżenia',
      sourceCode: 'Lokalizacja w kodzie',
      citations: 'Źródła / dowody',
      openDefects: 'Otwarte zgłoszenia',
      displayOnlyBadge: 'Tylko podgląd / schemat',
      unwiredBadge: 'Niepodłączone w solverze',
    },
    equationFields: {
      formula: 'Zaimplementowane równanie(a)',
      symbols: 'Symbole i jednostki',
      derivation: 'Uzasadnienie fizyczne i wyprowadzenie',
      signConvention: 'Konwencja znaków',
      numericalMethod: 'Metoda numeryczna i tolerancje',
      boundaryConditions: 'Warunki brzegowe / początkowe',
      limitations: 'Dziedzina ważności i ograniczenia',
    },
    workedExamples: {
      heading: 'Żywe, odtwarzalne przykłady obliczeniowe (wyliczane bezpośrednio z jądra)',
      intro:
        'Wszystkie poniższe liczby są obliczane deterministycznie po pierwszym wyrenderowaniu przez dokładnie te same czyste funkcje jądra (evaluateCircuit, buildSnapshot, resolveMembraneSeparator, computeCathodeO2Transport, evaluatePublishedLiteratureBenchmark) i sprawdzane testami automatycznymi.',
      loadingLabel: 'Obliczanie żywych przykładów obliczeniowych z jądra symulacji…',
      benchmarkLoadingLabel: 'Obliczanie żywych niekalibrowanych porównań z publikacjami…',
      inputsLabel: 'Dane wejściowe',
      intermediatesLabel: 'Kluczowe wielkości pośrednie',
      outputsLabel: 'Obliczony punkt pracy i bilanse',
      checksLabel: 'Kontrola zachowania i residuów',
      benchmarkTableHeading: 'Model niekalibrowany vs opublikowane tabele (nie jest walidacją)',
      benchmarkTableIntro:
        'Obliczane na żywo przez evaluatePublishedLiteratureBenchmark. Zestawienia te ujawniają systematyczne rozbieżności modelu (m.in. odwrócenie znaku dla zalewania GDL, zawyżanie bazowej mocy w neutralnym pH, rozszczepienie pH na separatorze) i nie zastępują zewnętrznej walidacji punktowej (#43, #44, #26).',
      cols: {
        study: 'Publikacja',
        condition: 'Warunek',
        reportedPower: 'Raportowane P (mW/m²)',
        simulatedPower: 'Symulowane P (mW/m²)',
        ratio: 'Sym / Rap',
        reportedCe: 'Raportowane CE (%)',
        simulatedCe: 'Sym CE_inst (%)',
        warnings: 'Aktywne ostrzeżenia',
      },
    },
    catalogs: {
      liveNotice:
        'Wszystkie poniższe tabele są renderowane bezpośrednio z typowanych modułów katalogowych TypeScript (jedno źródło prawdy). Żadne wartości nie są przepisywane ręcznie do prozy.',
      tabs: {
        anodes: `Anody (${ANODE_MATERIALS.length})`,
        cathodes: `Materiały katody (${CATHODE_MATERIALS.length})`,
        treatments: `Obróbki (${ANODE_SURFACE_TREATMENTS.length} + ${CATHODE_LAYER_TREATMENTS.length} nieaktywne)`,
        gdls: `GDL i presety (${GDL_CATALOG.length} + ${CATHODE_ASSEMBLY_PRESETS.length})`,
        membranes: `Separatory (${MEMBRANE_MATERIALS.length})`,
        microbes: `Mikroorganizmy (${MICROBE_CATALOG.length})`,
        corpus: `Korpus p10–p90 (${Object.keys(CORPUS_RANGES).length})`,
        customContract: 'Własne materiały (#45)',
      },
      customPrivacyTitle: 'Ścisła granica prywatności i odzyskiwania zapisu (local-first)',
      customPrivacyBody:
        'Własne profile anod, katod i separatorów tworzone w module #45 są przechowywane wyłącznie w pamięci localStorage przeglądarki i dołączane jako niezmienne migawki w zapisanych przebiegach oraz manifestach. Nigdy nie są wysyłane na serwer ani publikowane na tej stronie dokumentacji.',
      unwiredTreatmentsNote:
        'Wyłącznie metadane informacyjne: tabela CATHODE_LAYER_TREATMENTS w src/data/catalogs/materials.ts ma charakter poglądowy i NIE jest podłączona do solvera katody L1 ani L2 (opór spoiwa ujęty jest w katalogowym ASR katody/GDL; zaktualizowano w #57).',
    },
    visualsExports: {
      solverVsSchematicTitle: 'Rozróżnienie między wielkościami z solvera a wizualizacjami schematycznymi',
      workersTitle: 'Architektura dwóch Web Workerów i ochrona przed nieaktualnymi wynikami',
      exportsTitle: 'Kontrakty formatów eksportu i importu',
      excludedTitle: 'Celowo wyłączone nienaukowe detale interfejsu',
    },
    validationDefects: {
      defectsTitle: 'Otwarte ograniczenia naukowe i rejestr naprawionych defektów audytu',
      statusOpen: 'Otwarte',
      statusResolved: 'Naprawione w bieżącym wydaniu',
      protocolsTitle: 'Zalecane protokoły walidacji eksperymentalnej (brakujące dowody)',
      controlledVarsLabel: 'Zmienne kontrolowane',
      observablesLabel: 'Wymagane wielkości mierzone i jednostki',
      criteriaLabel: 'Ilościowe kryteria akceptacji / falsyfikacji',
      missingEvidenceLabel: 'Obecnie brakujące dane',
      selfReviewDisclosureTitle: 'Jawne zastrzeżenie o statusie przeglądu',
      selfReviewDisclosureBody:
        'Niniejszy audyt dokumentacyjny został wykonany przez pojedynczego agenta na podstawie inspekcji kodu i źródeł wraz z niezależnym krytycznym przeglądem własnym. NIE stanowi niezależnej recenzji zewnętrznej ani eksperymentalnej walidacji laboratoryjnej.',
    },
    glossaryBib: {
      glossaryTitle: 'Słownik pojęć naukowych i numerycznych',
      bibliographyTitle: 'Pełna audytowalna bibliografia',
      upstreamCatalogsTitle: 'Przypięte otwarte katalogi źródłowe',
      unverifiedSectionTitle: 'Rejestr cytowań niezweryfikowanych, niedostępnych i sprzecznych',
      unverifiedSectionIntro:
        'Każde cytowanie, którego pełnotekstowej tabeli nie sprawdzono bezpośrednio, którego DOI oczekuje na weryfikację lub którego wartość w kodzie koliduje z publikacją pierwotną, zostało wyraźnie wydzielone poniżej.',
      locatorLabel: 'Zweryfikowana lokalizacja',
      conditionsLabel: 'Oryginalne jednostki i warunki',
      conversionLabel: 'Konwersja jednostek / wyprowadzenie',
      licenseLabel: 'Licencja',
      verificationNoteLabel: 'Uwaga weryfikacyjna',
    },
  },
};
