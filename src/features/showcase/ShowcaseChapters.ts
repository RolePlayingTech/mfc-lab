import type { MicrobeProfileRecord } from '../../data/catalogs/microbes.ts';
import type { Locale } from '../../i18n/types.ts';
import type { L2FieldKey } from '../../scene/types.ts';
import type { LimitingRegimeId, ReactorTopology, SubstrateType } from '../../simulation/types.ts';

export type ShowcaseChapterId =
  | 'hero'
  | 'anatomy'
  | 'micro-eet'
  | 'losses'
  | 'porous-l2'
  | 'timelapse';

export type EetMechanismVisualKind =
  | 'nanowires'
  | 'cytochromes_flavins'
  | 'soluble_mediators'
  | 'mixed_consortium';

export interface ShowcaseCameraSpec {
  readonly pos: [number, number, number];
  readonly target: [number, number, number];
}

export interface ShowcaseChapterCopy {
  readonly shortLabel: string;
  readonly kicker: string;
  readonly title: string;
  readonly summary: string;
  readonly insight: string;
}

export interface ShowcaseChapterDef {
  readonly id: ShowcaseChapterId;
  readonly index: number;
  readonly defaultAutoOrbitSpeed: number;
  readonly copy: Readonly<Record<Locale, ShowcaseChapterCopy>>;
}

export interface ShowcaseMicrobePreset {
  readonly microbeId: string;
  readonly recommendedSubstrate: SubstrateType;
  readonly visualKind: EetMechanismVisualKind;
  readonly shortName: string;
  readonly mechanismLabel: Readonly<Record<Locale, string>>;
  readonly mechanismDetail: Readonly<Record<Locale, string>>;
}

export interface ShowcaseMaterialChip {
  readonly materialId: 'carbon-felt' | 'graphite-brush' | 'carbon-cloth';
  readonly label: Readonly<Record<Locale, string>>;
}

export interface ShowcaseUiStrings {
  readonly wordmark: string;
  readonly modePillLabel: string;
  readonly exitToLab: string;
  readonly exitTitle: string;
  readonly prevChapter: string;
  readonly nextChapter: string;
  readonly autoLoop: string;
  readonly autoLoopTitle: string;
  readonly cleanProjection: string;
  readonly restoreHud: string;
  readonly fullscreen: string;
  readonly exitFullscreen: string;
  readonly lightTheme: string;
  readonly darkTheme: string;
  readonly orbitHint: string;
  readonly kpiVoltage: string;
  readonly kpiPower: string;
  readonly kpiCe: string;
  readonly kpiCurrent: string;
  readonly anatomyExploded: string;
  readonly anatomyCutaway: string;
  readonly anatomyAirCathode: string;
  readonly anatomyHCell: string;
  readonly anatomyPartsTitle: string;
  readonly anatomyPartsAir: readonly string[];
  readonly anatomyPartsHCell: readonly string[];
  readonly microHonestyBadge: string;
  readonly microScaleNote: string;
  readonly microSubstrateTag: string;
  readonly microCompatLabel: string;
  readonly lossesLoadLabel: string;
  readonly lossesMatchOpt: string;
  readonly lossesOcv: string;
  readonly lossesLimitingLabel: string;
  readonly lossesPinLimiting: string;
  readonly lossesPinAnode: string;
  readonly lossesPinElectrolyte: string;
  readonly lossesPinElectrolytePem: string;
  readonly lossesPinCathode: string;
  readonly lossesPinLoad: string;
  readonly lossesBudgetTitle: string;
  readonly lossesL0Model: string;
  readonly lossesActShort: string;
  readonly lossesConcShort: string;
  readonly lossesSegTerm: string;
  readonly lossesSegAnode: string;
  readonly lossesSegOhmic: string;
  readonly lossesSegCathode: string;
  readonly l2HonestyBadge: string;
  readonly l2ThicknessLabel: string;
  readonly l2FixedThicknessTag: string;
  readonly l2FixedThicknessNote: string;
  readonly l2MaterialCompare: string;
  readonly l2CollectorSide: string;
  readonly l2AnolyteSide: string;
  readonly l2AnoxicLabel: string;
  readonly l2SolidDropLabel: string;
  readonly l2IonicDropLabel: string;
  readonly syncUpdatingBadge: string;
  readonly syncErrorBadge: string;
  readonly syncRetryBtn: string;
  readonly syncRestartBtn: string;
  readonly timelapsePlay: string;
  readonly timelapsePause: string;
  readonly timelapseRestart: string;
  readonly timelapseDayPrefix: string;
  readonly timelapseDayShort: string;
  readonly timelapseSpeedUnit: string;
  readonly timelapseBiofilmLabel: string;
  readonly timelapseCodRemoval: string;
  readonly timelapseEnergy: string;
  readonly timelapseSpeedLabel: string;
  readonly timelapseSparkVoltage: string;
  readonly timelapseSparkBiofilm: string;
  readonly timelapseSparkCod: string;
  readonly timelapsePreservedTitle: string;
  readonly timelapsePreservedAction: string;
  readonly timelapseDemoRestoresNote: string;
  readonly ariaSparkline: string;
  readonly ariaThemeGroup: string;
  readonly ariaLanguageGroup: string;
  readonly ariaAnatomyMode: string;
  readonly ariaReactorTopology: string;
  readonly ariaL2FieldGroup: string;
  readonly ariaTimelapseSeek: string;
  readonly ariaChapterNav: string;
  readonly fallback2dBanner: string;
  readonly fallback2dSubtext: string;
  readonly fidelityLabels: Readonly<Record<'L0' | 'L1' | 'L2', string>>;
  readonly regimeLabels: Readonly<Record<LimitingRegimeId, string>>;
  readonly substrateLabels: Readonly<Record<SubstrateType, string>>;
  readonly l2FieldLabels: Readonly<Record<Exclude<L2FieldKey, 'off'>, string>>;
}

export const SHOWCASE_CHAPTERS: readonly ShowcaseChapterDef[] = [
  {
    id: 'hero',
    index: 0,
    defaultAutoOrbitSpeed: 0.1,
    copy: {
      en: {
        shortLabel: 'Living Battery',
        kicker: 'Chapter 1 · Overview',
        title: 'The Living Battery',
        summary:
          'Electrogenic bacteria on the anaerobic anode oxidize organic wastewater COD and release electrons through an external circuit to generate continuous electric power.',
        insight:
          'At the open air-cathode, protons and cations complete internal ionic balance while ambient O₂ is reduced to water without energy-intensive aeration.',
      },
      pl: {
        shortLabel: 'Żywa bateria',
        kicker: 'Rozdział 1 · Przegląd',
        title: 'Żywa bateria mikrobiologiczna',
        summary:
          'Bakterie elektrogenne na beztlenowej anodzie utleniają materię organiczną ChZT (COD) ze ścieków, oddając elektrony do obwodu zewnętrznego i wytwarzając prąd.',
        insight:
          'Na otwartej katodzie powietrznej jony zamykają obwód wewnątrz elektrolitu, a tlen z powietrza ulega redukcji do wody bez kosztownego napowietrzania.',
      },
    },
  },
  {
    id: 'anatomy',
    index: 1,
    defaultAutoOrbitSpeed: 0,
    copy: {
      en: {
        shortLabel: 'Reactor Anatomy',
        kicker: 'Chapter 2 · Hardware',
        title: 'Precision Reactor Anatomy',
        summary:
          'Explore CNC-machined PMMA flanges, compression EPDM gaskets, porous carbon anode, PTFE gas-diffusion air-cathode, stainless tie rods, and the benchtop load module.',
        insight:
          'Removing the membrane in a single-chamber Air-Cathode MFC cuts ohmic distance and cost, at the expense of parasitic O₂ crossover toward the anode.',
      },
      pl: {
        shortLabel: 'Anatomia reaktora',
        kicker: 'Rozdział 2 · Konstrukcja',
        title: 'Precyzyjna anatomia reaktora',
        summary:
          'Zobacz frezowane płyty PMMA, uszczelki EPDM, porowatą anodę węglową, katodę powietrzną z warstwą PTFE GDL, śruby ściągające oraz precyzyjny moduł obciążenia.',
        insight:
          'Usunięcie membrany w jednokomorowym ogniwie z katodą powietrzną obniża opór omowy i koszt, lecz zwiększa pasożytnicze przenikanie tlenu do anody.',
      },
    },
  },
  {
    id: 'micro-eet',
    index: 2,
    defaultAutoOrbitSpeed: 0.06,
    copy: {
      en: {
        shortLabel: 'Micro EET Journey',
        kicker: 'Chapter 3 · Bio-Electrochemistry',
        title: 'Macro-to-Micro EET Journey',
        summary:
          'Dive onto the woven carbon fibers where electrogenic cells anchored in hydrated EPS hydrogel route respiratory electrons to the solid anode.',
        insight:
          'Switch organisms below to compare nanowires, flavin-assisted cytochromes, phenazine shuttles, and syntrophic consortia while observing real solver output.',
      },
      pl: {
        shortLabel: 'Mikroskala EET',
        kicker: 'Rozdział 3 · Bioelektrochemia',
        title: 'Podróż do mikroskali EET',
        summary:
          'Zbliż się do splotu włókien węglowych, gdzie komórki elektrogenne w macierzy hydrożelu EPS przekazują elektrony oddechowe bezpośrednio na anodę.',
        insight:
          'Przełączaj mikroorganizmy poniżej, aby porównać nanodruty, cytochromy z flawinami, fenazyny i konsorcja syntroficzne wraz z rzeczywistym wynikiem solwera.',
      },
    },
  },
  {
    id: 'losses',
    index: 3,
    defaultAutoOrbitSpeed: 0,
    copy: {
      en: {
        shortLabel: 'Voltage Losses',
        kicker: 'Chapter 4 · Polarization',
        title: 'Where Every Millivolt Goes',
        summary:
          'Reversible cell EMF is divided across anodic activation, electrolyte ohmic drop, cathodic ORR & O₂-transport overpotentials, and useful terminal voltage V_term.',
        insight:
          'Drag external load R_ext live or match R_opt to see which physical bottleneck dominates power output at every operating point.',
      },
      pl: {
        shortLabel: 'Straty napięcia',
        kicker: 'Rozdział 4 · Polaryzacja',
        title: 'Gdzie znika każdy miliwolt',
        summary:
          'Odwracalna SEM ogniwa rozkłada się na polaryzację aktywacyjną anody, spadek omowy w elektrolicie, nadpotencjały katody ORR i użyteczne napięcie V_term.',
        insight:
          'Przesuwaj opór obciążenia R_ext na żywo lub dopasuj R_opt, aby zobaczyć, które ograniczenie fizyczne dominuje w danym punkcie pracy.',
      },
    },
  },
  {
    id: 'porous-l2',
    index: 4,
    defaultAutoOrbitSpeed: 0,
    copy: {
      en: {
        shortLabel: 'Porous Anode L2',
        kicker: 'Chapter 5 · 1D FVM Solver',
        title: 'Inside the Porous Anode',
        summary:
          'The live L2 finite-volume solver resolves coupled substrate diffusion S(x), dissolved O₂ intrusion, solid/ionic potentials, and volumetric current i_v(x) across x ∈ [0, L_a].',
        insight:
          'Sweep anode thickness L_a and compare porous materials to witness the real tradeoff between internal surface area, pore diffusion, and ohmic potential drop.',
      },
      pl: {
        shortLabel: 'Porowata anoda L2',
        kicker: 'Rozdział 5 · Solwer 1D FVM',
        title: 'Wewnątrz porowatej anody',
        summary:
          'Solwer L2 objętości skończonych rozwiązuje sprzężoną dyfuzję substratu S(x), penetrację O₂, potencjały φ_s/φ_l i prąd objętościowy i_v(x) na osi x ∈ [0, L_a].',
        insight:
          'Zmieniaj grubość anody L_a i porównuj materiały, aby zobaczyć rzeczywisty kompromis między powierzchnią wewnętrzną, dyfuzją w porach a spadkiem omowym.',
      },
    },
  },
  {
    id: 'timelapse',
    index: 5,
    defaultAutoOrbitSpeed: 0,
    copy: {
      en: {
        shortLabel: '30-Day Startup',
        kicker: 'Chapter 6 · Dynamic Run',
        title: '30-Day Biofilm Startup Timelapse',
        summary:
          'Watch a real time-dependent simulation run from fresh inoculation through acclimation lag, exponential biofilm thickening δ_b(t), and COD conversion over 30 simulated days.',
        insight:
          'Every frame is driven directly by the background simulation worker—linking biofilm thickness, fluid COD clarity, OLED voltage, and energy recovery.',
      },
      pl: {
        shortLabel: 'Start 30-dniowy',
        kicker: 'Rozdział 6 · Dynamika',
        title: '30-dniowy rozruch biofilmu',
        summary:
          'Obserwuj rzeczywistą symulację czasową od świeżego zaszczepienia przez fazę adaptacji, wzrost grubości biofilmu δ_b(t) i usuwanie ChZT przez 30 symulowanych dni.',
        insight:
          'Każda klatka pochodzi bezpośrednio z solwera w tle — synchronizując grubość biofilmu, barwę elektrolitu ChZT, ekran OLED i uzysk energii.',
      },
    },
  },
] as const;

export const SHOWCASE_MICROBE_PRESETS: readonly ShowcaseMicrobePreset[] = [
  {
    microbeId: 'geobacter_sulfurreducens_pca',
    recommendedSubstrate: 'acetate',
    visualKind: 'nanowires',
    shortName: 'Geobacter PCA',
    mechanismLabel: {
      en: 'Conductive pili / nanowires',
      pl: 'Przewodzące pili / nanodruty',
    },
    mechanismDetail: {
      en: 'Conductive cytochrome/pilus filaments bridge distal biofilm layers directly to carbon fibers.',
      pl: 'Przewodzące włókna cytochromowe/pili łączą głębsze warstwy biofilmu z włóknami węglowymi.',
    },
  },
  {
    microbeId: 'shewanella_oneidensis_mr1',
    recommendedSubstrate: 'lactate',
    visualKind: 'cytochromes_flavins',
    shortName: 'Shewanella MR-1',
    mechanismLabel: {
      en: 'Cytochromes + flavin shuttles',
      pl: 'Cytochromy + przenośniki flawinowe',
    },
    mechanismDetail: {
      en: 'Outer-membrane MtrC/OmcA cytochromes pair with diffusing riboflavin shuttles at the electrode surface.',
      pl: 'Zewnątrzbłonowe cytochromy MtrC/OmcA współpracują z dyfundującymi cząsteczkami ryboflawiny.',
    },
  },
  {
    microbeId: 'pseudomonas_aeruginosa_pa14',
    recommendedSubstrate: 'glucose',
    visualKind: 'soluble_mediators',
    shortName: 'Pseudomonas PA14',
    mechanismLabel: {
      en: 'Phenazine redox mediators',
      pl: 'Mediatory redoks (fenazyny)',
    },
    mechanismDetail: {
      en: 'Self-secreted soluble phenazine molecules cycle electrons between planktonic/biofilm cells and carbon.',
      pl: 'Rozpuszczalne fenazyny przenoszą elektrony między komórkami a powierzchnią anody węglowej.',
    },
  },
  {
    microbeId: 'mixed-wastewater-consortium',
    recommendedSubstrate: 'wastewater',
    visualKind: 'mixed_consortium',
    shortName: 'Mixed Consortium',
    mechanismLabel: {
      en: 'Syntrophic fermenter → electrogen',
      pl: 'Syntrofia: fermentory → elektrogeny',
    },
    mechanismDetail: {
      en: 'Fermenters break complex wastewater COD into acetate intermediates consumed by inner electrogens.',
      pl: 'Bakterie fermentacyjne rozkładają złożone ChZT na octan wykorzystywany przez elektrogeny przy anodzie.',
    },
  },
] as const;

export const SHOWCASE_L2_MATERIALS: readonly ShowcaseMaterialChip[] = [
  {
    materialId: 'carbon-felt',
    label: { en: 'Carbon felt', pl: 'Filc węglowy' },
  },
  {
    materialId: 'graphite-brush',
    label: { en: 'Graphite brush', pl: 'Szczotka grafitowa' },
  },
  {
    materialId: 'carbon-cloth',
    label: { en: 'Carbon cloth', pl: 'Tkanina węglowa' },
  },
] as const;

export function classifyEetMechanism(microbe: MicrobeProfileRecord): EetMechanismVisualKind {
  if (microbe.cultureType === 'mixed_consortium' || microbe.inoculumType === 'consortium') {
    return 'mixed_consortium';
  }
  const mech = microbe.eetMechanism.toLowerCase();
  if (mech.includes('phenazine') || mech.includes('mediator')) {
    return 'soluble_mediators';
  }
  if (mech.includes('flavin') || microbe.id.includes('shewanella')) {
    return 'cytochromes_flavins';
  }
  return 'nanowires';
}

export function getShowcaseCameraPose(
  chapterId: ShowcaseChapterId,
  topology: ReactorTopology,
  anatomyView: 'exploded' | 'cutaway'
): ShowcaseCameraSpec {
  const isAir = topology === 'air-cathode-mfc';
  switch (chapterId) {
    case 'hero':
      // Framed cleanly so benchtop OLED module sits completely above bottom chapter rail
      return isAir
        ? { pos: [1.92, 1.72, 5.05], target: [-0.26, -0.24, 0.12] }
        : { pos: [-2.18, 1.84, 5.38], target: [0.12, -0.24, 0.12] };
    case 'anatomy':
      if (anatomyView === 'cutaway') {
        return isAir
          ? { pos: [0.95, 0.68, 4.46], target: [-0.2, -0.06, 0.12] }
          : { pos: [-0.88, 0.68, 4.82], target: [0.12, -0.06, 0.12] };
      }
      return isAir
        ? { pos: [3.22, 2.22, 6.45], target: [-0.12, -0.04, 0.14] }
        : { pos: [-3.28, 2.34, 6.85], target: [0.1, -0.04, 0.14] };
    case 'micro-eet':
      return { pos: [1.62, 1.14, 2.74], target: [-0.28, 0.14, 0.02] };
    case 'losses':
      // Extra vertical headroom so elevated 3D loss callout pins clear the top tie-rod
      return isAir
        ? { pos: [1.4, 1.18, 5.95], target: [-0.24, 0.1, 0.12] }
        : { pos: [-1.46, 1.24, 6.28], target: [0.22, 0.1, 0.12] };
    case 'porous-l2':
      return isAir
        ? { pos: [0.62, 0.64, 4.12], target: [-0.36, -0.04, 0.1] }
        : { pos: [-0.62, 0.68, 4.54], target: [-0.36, -0.04, 0.1] };
    case 'timelapse':
      return isAir
        ? { pos: [1.62, 1.18, 4.92], target: [-0.24, -0.1, 0.14] }
        : { pos: [-1.76, 1.22, 5.24], target: [0.16, -0.1, 0.14] };
  }
}

export const SHOWCASE_UI: Readonly<Record<Locale, ShowcaseUiStrings>> = {
  en: {
    wordmark: 'MFC Lab · Showcase',
    modePillLabel: 'Showcase',
    exitToLab: 'Exit to Lab',
    exitTitle: 'Return to interactive laboratory workbench (Esc)',
    prevChapter: 'Previous',
    nextChapter: 'Next',
    autoLoop: 'Auto-Loop',
    autoLoopTitle: 'Exhibition auto-advance every 14 s (pauses immediately on interaction)',
    cleanProjection: 'Clean Slide',
    restoreHud: 'Show Controls (H)',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit Fullscreen',
    lightTheme: 'Light Studio',
    darkTheme: 'Dark Graphite',
    orbitHint: 'Drag 3D scene to orbit freely · Scroll to zoom',
    kpiVoltage: 'V_term',
    kpiPower: 'Power P/A_a',
    kpiCe: 'Coulombic Eff.',
    kpiCurrent: 'Current I',
    anatomyExploded: 'Exploded',
    anatomyCutaway: 'Cutaway',
    anatomyAirCathode: 'Air-Cathode MFC',
    anatomyHCell: 'Dual-Chamber H-Cell',
    anatomyPartsTitle: 'Key hardware layers',
    anatomyPartsAir: [
      'CNC PMMA flanges & EPDM gaskets',
      'Porous carbon anode + biofilm',
      'PTFE air-cathode GDL & woven collector',
      'Stainless tie rods & precision OLED load',
    ],
    anatomyPartsHCell: [
      'Dual anaerobic / aerobic PMMA chambers',
      'Proton-exchange membrane (PEM) bridge',
      'Porous anode & submerged catalyst cathode',
      'Stainless tie rods & precision OLED load',
    ],
    microHonestyBadge:
      'SCHEMATIC EET MECHANISM VIEW · Qualitative illustration (not a 3D molecular simulation)',
    microScaleNote: 'Schematic magnification · Biofilm δ_b & current pulse rate track live solver',
    microSubstrateTag: 'Donor',
    microCompatLabel: 'Compatibility',
    lossesLoadLabel: 'External Load R_ext',
    lossesMatchOpt: 'Match R_opt',
    lossesOcv: 'OCV (∞ Ω)',
    lossesLimitingLabel: 'Primary limiting regime',
    lossesPinLimiting: 'LIMITING',
    lossesPinAnode: 'Anode η_act,a',
    lossesPinElectrolyte: 'Electrolyte I·R_Ω',
    lossesPinElectrolytePem: 'Electrolyte + PEM',
    lossesPinCathode: 'Cathode η_act,c + η_conc,c',
    lossesPinLoad: 'Precision Load V_term',
    lossesBudgetTitle: 'Live voltage balance',
    lossesL0Model: 'L0 circuit model',
    lossesActShort: 'act',
    lossesConcShort: 'conc',
    lossesSegTerm: 'V_term',
    lossesSegAnode: 'η_an',
    lossesSegOhmic: 'I·R_Ω',
    lossesSegCathode: 'η_cat',
    l2HonestyBadge: '1D Computed L2 Profile (N=40) — not a 3D CFD solution',
    l2ThicknessLabel: 'Anode thickness L_a',
    l2FixedThicknessTag: 'Fixed reference thickness',
    l2FixedThicknessNote:
      'Thin-sheet and planar anodes have a fixed catalog thickness (e.g. carbon cloth 0.35 mm, wet uncompressed basis). Select carbon felt or graphite brush to sweep porous depth.',
    l2MaterialCompare: 'Quick material compare',
    l2CollectorSide: 'x = 0 (collector)',
    l2AnolyteSide: 'x = L_a (anolyte)',
    l2AnoxicLabel: 'Anoxic zone',
    l2SolidDropLabel: 'Solid Δφ_s',
    l2IonicDropLabel: 'Pore Δφ_l',
    syncUpdatingBadge: 'Updating live result… showing last resolved state',
    syncErrorBadge: 'Live solve failed — showing last valid state',
    syncRetryBtn: 'Retry',
    syncRestartBtn: 'Restart worker',
    timelapsePlay: 'Play',
    timelapsePause: 'Pause',
    timelapseRestart: 'Restart Day 0',
    timelapseDayPrefix: 'Day',
    timelapseDayShort: 'd',
    timelapseSpeedUnit: 'd/s',
    timelapseBiofilmLabel: 'Biofilm δ_b',
    timelapseCodRemoval: 'COD removed',
    timelapseEnergy: 'Energy',
    timelapseSpeedLabel: 'Speed',
    timelapseSparkVoltage: 'V(t)',
    timelapseSparkBiofilm: 'δ_b(t)',
    timelapseSparkCod: 'COD(t)',
    timelapsePreservedTitle: 'Active Lab experiment preserved (not wiped)',
    timelapsePreservedAction: 'Run 30d demo',
    timelapseDemoRestoresNote: 'Your Lab run will be restored automatically on exit.',
    ariaSparkline: '30-day startup trajectory sparkline',
    ariaThemeGroup: 'Studio theme',
    ariaLanguageGroup: 'Interface language',
    ariaAnatomyMode: 'Anatomy cutaway mode',
    ariaReactorTopology: 'Reactor topology',
    ariaL2FieldGroup: 'L2 1D spatial field',
    ariaTimelapseSeek: 'Timelapse day seek',
    ariaChapterNav: 'Showcase chapters',
    fallback2dBanner: 'Showcase 2D Schematic Mode (WebGL2 unavailable)',
    fallback2dSubtext:
      'Interactive story chapters and live solver controls remain fully functional using the accessible 2D reactor view.',
    fidelityLabels: {
      L0: 'L0 Circuit',
      L1: 'L1 Coupled',
      L2: 'L2 1D Porous',
    },
    regimeLabels: {
      open_circuit: 'Open circuit (zero current)',
      bio_or_cod_supply_limited: 'Bio / COD electron supply limited',
      cathode_o2_transport_limited: 'Cathode O₂ transport limited',
      external_load_dominated: 'External load R_ext dominated',
      ohmic_limited: 'Ohmic resistance limited',
      cathode_orr_kinetic_limited: 'Cathode ORR kinetics limited',
      anode_activation_or_biofilm_limited: 'Anode activation / biofilm limited',
      anode_porous_transport_limited: 'L2 porous anode transport limited',
      circuit_internal_resistance_limited: 'Internal resistance limited (L0)',
    },
    substrateLabels: {
      acetate: 'Acetate',
      lactate: 'Lactate',
      glucose: 'Glucose',
      wastewater: 'Wastewater',
    },
    l2FieldLabels: {
      substrate: 'S(x)',
      oxygen: 'O₂(x)',
      current: 'i_v(x)',
      phi_s: 'φ_s',
      phi_l: 'φ_l',
    },
  },
  pl: {
    wordmark: 'MFC Lab · Pokaz',
    modePillLabel: 'Pokaz',
    exitToLab: 'Powrót do Lab',
    exitTitle: 'Powrót do interaktywnego stanowiska laboratoryjnego (Esc)',
    prevChapter: 'Poprzedni',
    nextChapter: 'Następny',
    autoLoop: 'Auto-pętla',
    autoLoopTitle: 'Automatyczna zmiana rozdziału co 14 s (zatrzymuje się po każdej interakcji)',
    cleanProjection: 'Czysty slajd',
    restoreHud: 'Pokaż panel (H)',
    fullscreen: 'Pełny ekran',
    exitFullscreen: 'Zamknij pełny ekran',
    lightTheme: 'Jasne studio',
    darkTheme: 'Ciemny grafit',
    orbitHint: 'Przeciągnij scenę 3D, aby obracać · Rolka przybliża',
    kpiVoltage: 'V_term',
    kpiPower: 'Moc P/A_a',
    kpiCe: 'Wyd. kulomb.',
    kpiCurrent: 'Prąd I',
    anatomyExploded: 'Rozłożony',
    anatomyCutaway: 'Przekrój',
    anatomyAirCathode: 'Katoda powietrzna',
    anatomyHCell: 'Dwukomorowe H-Cell',
    anatomyPartsTitle: 'Główne warstwy konstrukcyjne',
    anatomyPartsAir: [
      'Płyty PMMA CNC i uszczelki EPDM',
      'Porowata anoda węglowa + biofilm',
      'Katoda powietrzna PTFE GDL i kolektor',
      'Śruby ściągające i precyzyjny moduł OLED',
    ],
    anatomyPartsHCell: [
      'Komora beztlenowa i tlenowa z PMMA',
      'Mostek z membraną protonowymienną (PEM)',
      'Porowata anoda i katoda z katalizatorem',
      'Śruby ściągające i precyzyjny moduł OLED',
    ],
    microHonestyBadge:
      'SCHEMATYCZNY WIDOK MECHANIZMU EET · Ilustracja jakościowa (nie symulacja molekularna 3D)',
    microScaleNote: 'Powiększenie schematyczne · Grubość δ_b i tempo impulsów z solwera na żywo',
    microSubstrateTag: 'Donor',
    microCompatLabel: 'Zgodność',
    lossesLoadLabel: 'Obciążenie zewn. R_ext',
    lossesMatchOpt: 'Dopasuj R_opt',
    lossesOcv: 'OCV (∞ Ω)',
    lossesLimitingLabel: 'Główny mechanizm ograniczający',
    lossesPinLimiting: 'OGRANICZA',
    lossesPinAnode: 'Anoda η_act,a',
    lossesPinElectrolyte: 'Elektrolit I·R_Ω',
    lossesPinElectrolytePem: 'Elektrolit + PEM',
    lossesPinCathode: 'Katoda η_act,c + η_conc,c',
    lossesPinLoad: 'Obciążenie V_term',
    lossesBudgetTitle: 'Bilans napięcia na żywo',
    lossesL0Model: 'Model obwodowy L0',
    lossesActShort: 'akt.',
    lossesConcShort: 'stęż.',
    lossesSegTerm: 'V_term',
    lossesSegAnode: 'η_an',
    lossesSegOhmic: 'I·R_Ω',
    lossesSegCathode: 'η_kat',
    l2HonestyBadge: 'Obliczony profil 1D L2 (N=40) — nie jest symulacją 3D CFD',
    l2ThicknessLabel: 'Grubość anody L_a',
    l2FixedThicknessTag: 'Stała grubość referencyjna',
    l2FixedThicknessNote:
      'Anody arkuszowe i płaskie mają stałą grubość katalogową (np. tkanina węglowa 0,35 mm, stan mokry bez ściskania). Wybierz filc węglowy lub szczotkę grafitową, aby regulować grubość porowatą.',
    l2MaterialCompare: 'Szybkie porównanie materiałów',
    l2CollectorSide: 'x = 0 (kolektor)',
    l2AnolyteSide: 'x = L_a (anolit)',
    l2AnoxicLabel: 'Strefa beztlenowa',
    l2SolidDropLabel: 'Spadek w matrycy Δφ_s',
    l2IonicDropLabel: 'Spadek w porach Δφ_l',
    syncUpdatingBadge: 'Przeliczanie… wyświetlono ostatni rozwiązany stan',
    syncErrorBadge: 'Błąd obliczeń — pokazano ostatni poprawny stan',
    syncRetryBtn: 'Ponów',
    syncRestartBtn: 'Restartuj silnik',
    timelapsePlay: 'Start',
    timelapsePause: 'Pauza',
    timelapseRestart: 'Restart Dzień 0',
    timelapseDayPrefix: 'Dzień',
    timelapseDayShort: 'd',
    timelapseSpeedUnit: 'd/s',
    timelapseBiofilmLabel: 'Biofilm δ_b',
    timelapseCodRemoval: 'Usunięte ChZT',
    timelapseEnergy: 'Energia',
    timelapseSpeedLabel: 'Tempo',
    timelapseSparkVoltage: 'V(t)',
    timelapseSparkBiofilm: 'δ_b(t)',
    timelapseSparkCod: 'ChZT(t)',
    timelapsePreservedTitle: 'Aktywny eksperyment z Lab zachowany (bez resetu)',
    timelapsePreservedAction: 'Uruchom demo 30 d',
    timelapseDemoRestoresNote: 'Twój przebieg z Lab zostanie automatycznie przywrócony przy wyjściu.',
    ariaSparkline: 'Wykres 30-dniowego rozruchu biofilmu',
    ariaThemeGroup: 'Motyw studia',
    ariaLanguageGroup: 'Język interfejsu',
    ariaAnatomyMode: 'Widok anatomii reaktora',
    ariaReactorTopology: 'Topologia reaktora',
    ariaL2FieldGroup: 'Pole przestrzenne 1D L2',
    ariaTimelapseSeek: 'Suwak dnia symulacji',
    ariaChapterNav: 'Rozdziały pokazu',
    fallback2dBanner: 'Tryb pokazu 2D (brak akceleracji WebGL2)',
    fallback2dSubtext:
      'Rozdziały narracyjne i sterowanie solwerem działają w pełni z dostępnym schematem 2D reaktora.',
    fidelityLabels: {
      L0: 'L0 Obwód',
      L1: 'L1 Sprzężony',
      L2: 'L2 Porowata 1D',
    },
    regimeLabels: {
      open_circuit: 'Obwód otwarty (brak prądu)',
      bio_or_cod_supply_limited: 'Ograniczenie podażą ChZT / biologią',
      cathode_o2_transport_limited: 'Ograniczenie transportem O₂ na katodzie',
      external_load_dominated: 'Dominacja oporu zewnętrznego R_ext',
      ohmic_limited: 'Ograniczenie oporem omowym',
      cathode_orr_kinetic_limited: 'Ograniczenie kinetyką ORR katody',
      anode_activation_or_biofilm_limited: 'Ograniczenie aktywacją anody / biofilmem',
      anode_porous_transport_limited: 'Ograniczenie transportem w porach anody (L2)',
      circuit_internal_resistance_limited: 'Ograniczenie oporem wewnętrznym (L0)',
    },
    substrateLabels: {
      acetate: 'Octan',
      lactate: 'Mleczan',
      glucose: 'Glukoza',
      wastewater: 'Ścieki',
    },
    l2FieldLabels: {
      substrate: 'S(x)',
      oxygen: 'O₂(x)',
      current: 'i_v(x)',
      phi_s: 'φ_s',
      phi_l: 'φ_l',
    },
  },
};
