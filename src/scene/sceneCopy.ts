import type { Locale } from '../i18n/types.ts';
import type { SimulationConfig, SimulationSnapshot } from '../simulation/types.ts';
import type { ReferenceStatus, WorkerHealth } from '../worker/protocol.ts';

export interface SceneCopyStrings {
  readonly fidelityL0: string;
  readonly fidelityL1: string;
  readonly fidelityL2Prefix: string;
  readonly liveReference: string;
  readonly experimentDayPrefix: string;
  readonly l2UnavailableTooltip: string;
  readonly l2Computing: string;
  readonly l2OnlyPrefix: string;
  readonly qualityGroupAria: string;
  readonly qualityMenuBtnLabel: string;
  readonly qualityMenuAria: string;
  readonly qualityMenuHeading: string;
  readonly qualityMenuCloseAria: string;
  readonly qualityMenuPhysicsNote: string;
  readonly qualityAutoActivePrefix: string;
  readonly qualityAuto: string;
  readonly qualityHigh: string;
  readonly qualityBalanced: string;
  readonly qualityEco: string;
  readonly qualityAutoTooltipPrefix: string;
  readonly l2MenuTriggerLabel: string;
  readonly l2MenuAvailableTag: string;
  readonly l2MenuUnavailableTag: string;
  readonly l2UnavailableActionNotice: string;
  readonly dimWidthRectTitle: string;
  readonly dimWidthCylTitle: string;
  readonly dimHeightRectTitle: string;
  readonly dimHeightCylTitle: string;
  readonly dimDepthRectTitle: string;
  readonly dimDepthCylTitle: string;
  readonly dimSpacingTitle: string;
  readonly dimAnodeThicknessTitle: string;
  readonly dimDepthDistinctionNote: string;
  readonly dimSpacingConstantGapNote: string;
  readonly dimSpacingFixedDepthNote: string;
  readonly dimSpacingOverlapNote: string;
  readonly dimAnodeThicknessNote: string;
  readonly dimWidth2dNormalNote: string;
  readonly dimCylindricalNote: string;
  readonly dimClampedPrefix: string;
  readonly dimSchematic2dNote: string;
  readonly fallback2dLiquidFlow: string;
  readonly l2HudTitle: string;
  readonly l2FieldSelectorAria: string;
  readonly l2Off: string;
  readonly l2Collector: string;
  readonly l2Anolyte: string;
  readonly l2ActiveZoneLabel: string;
  readonly l2AnoxicLabel: string;
  readonly l2ComputedTag: string;
  readonly scaleAria: string;
  readonly scaleNominalAria: string;
  readonly scaleNominalTag: string;
  readonly scaleNominalExplodedTag: string;
  readonly scaleNominalNoticePrefix: string;
  readonly scaleNominalNoticeSuffix: string;
  readonly scaleNominalExplodedNotice: string;
  readonly scaleDimChamberWidth: string;
  readonly scaleDimChamberHeight: string;
  readonly scaleDimChamberDepth: string;
  readonly scaleDimAnodeArea: string;
  readonly scaleDimCathodeArea: string;
  readonly scaleDimAnodeThickness: string;
  readonly scaleDimElectrodeSpacing: string;
  readonly scaleMicroAria: string;
  readonly microInterfaceTag: string;
  readonly scaleMicroNotice: string;
  readonly scaleUnavailable: string;
  readonly macroMagTag: string;
  readonly exportHardwareTitle: string;
  readonly exportSchematicDisclaimer: string;
  readonly exportUnitsLabel: string;
  readonly exportErrorStl: string;
  readonly exportErrorObj: string;
  readonly exportErrorContextLost: string;
  readonly exportRetryBtn: string;
  readonly exportDismissBtn: string;
  readonly touchOrbitEnable: string;
  readonly touchScrollEnable: string;
  readonly touchOrbitAria: string;
  readonly hoverInspectHint: string;
  readonly contextLostTitle: string;
  readonly contextLostBody: string;
  readonly retry3dBtn: string;
  readonly oledHeader: string;
  readonly oledPowerLabel: string;
  readonly oledOcv: string;
  readonly fallback2dFlowCue: string;
  readonly fallback2dL2Title: string;
  readonly syncUpdatingBadge: string;
  readonly syncUpdatingDetail: string;
  readonly syncErrorBadge: string;
  readonly syncRetryBtn: string;
  readonly syncRestartBtn: string;
}

export interface AtomicSceneSyncInput {
  readonly sceneSource: 'reference' | 'experiment';
  readonly liveConfig: SimulationConfig;
  readonly liveConfigRevision: number;
  readonly resolvedLiveConfig: SimulationConfig;
  readonly referenceConfig: SimulationConfig;
  readonly referenceSnapshot: SimulationSnapshot;
  readonly referenceLiveConfigRevision: number;
  readonly referenceStatus: ReferenceStatus;
  readonly referenceError: string | null;
  readonly isLiveUpdating: boolean;
  readonly workerHealth: WorkerHealth;
  readonly workerError: string | null;
  readonly experimentConfig: SimulationConfig;
  readonly experimentSnapshot: SimulationSnapshot;
}

export interface AtomicSceneSyncResult {
  readonly config: SimulationConfig;
  readonly snapshot: SimulationSnapshot;
  readonly status: ReferenceStatus;
  readonly errorMessage: string | null;
  readonly isOutOfSync: boolean;
  readonly requestedRevision: number;
  readonly resolvedRevision: number;
  readonly needsWorkerRestart: boolean;
}

/**
 * Pure atomic `{ config, snapshot }` pairing contract (Issue #37):
 * - In `'reference'` mode, ALWAYS pairs `resolvedLiveConfig` (canonical `reference.config`)
 *   with `reference.snapshot`, NEVER pairing ahead `liveConfig` edits onto a previous snapshot.
 * - Reports explicit `'updating'` whenever live edits are ahead of the resolved revision or
 *   computing, and `'error'` whenever a reference solve or fatal worker failure occurred.
 * - In `'experiment'` mode, preserves Band 2 independence (`experiment.config` + `experiment.snapshot`)
 *   while still surfacing fatal worker failure clearly.
 */
export function resolveAtomicScenePair(input: AtomicSceneSyncInput): AtomicSceneSyncResult {
  const needsWorkerRestart = input.workerHealth === 'fatal' || input.workerHealth === 'degraded';

  if (input.sceneSource === 'experiment') {
    const isFatal = input.workerHealth === 'fatal';
    return {
      config: input.experimentConfig,
      snapshot: input.experimentSnapshot,
      status: isFatal ? 'error' : 'ready',
      errorMessage: isFatal ? (input.workerError ?? input.referenceError) : null,
      isOutOfSync: false,
      requestedRevision: input.liveConfigRevision,
      resolvedRevision: input.referenceLiveConfigRevision,
      needsWorkerRestart,
    };
  }

  // Strictly bind geometry, labels, and computed L2 profiles to the last resolved reference config
  const atomicConfig = input.resolvedLiveConfig ?? input.referenceConfig;
  const revisionAhead = input.referenceLiveConfigRevision !== input.liveConfigRevision;
  const configRefDiffers = input.liveConfig !== atomicConfig;

  let status: ReferenceStatus;
  if (input.referenceStatus === 'error' || input.workerHealth === 'fatal') {
    status = 'error';
  } else if (
    input.referenceStatus === 'updating' ||
    input.isLiveUpdating ||
    revisionAhead ||
    configRefDiffers
  ) {
    status = 'updating';
  } else {
    status = 'ready';
  }

  return {
    config: atomicConfig,
    snapshot: input.referenceSnapshot,
    status,
    errorMessage: status === 'error' ? (input.referenceError ?? input.workerError) : null,
    isOutOfSync: status !== 'ready',
    requestedRevision: input.liveConfigRevision,
    resolvedRevision: input.referenceLiveConfigRevision,
    needsWorkerRestart,
  };
}

export const SCENE_COPY: Readonly<Record<Locale, SceneCopyStrings>> = {
  en: {
    fidelityL0: 'L0 Circuit',
    fidelityL1: 'L1 Coupled',
    fidelityL2Prefix: 'L2 1D Porous',
    liveReference: 'Live Reference',
    experimentDayPrefix: 'Experiment · Day',
    l2UnavailableTooltip:
      '3D 1D cross-section field requires L2 (1D Porous Anode). L0 and L1 never fabricate spatial gradients.',
    l2Computing: 'Computing 1D L2 profile…',
    l2OnlyPrefix: '1D Field: L2 only',
    qualityGroupAria: '3D graphics quality',
    qualityMenuBtnLabel: 'Quality',
    qualityMenuAria: '3D view and graphics quality settings',
    qualityMenuHeading: '3D graphics quality',
    qualityMenuCloseAria: 'Close 3D quality settings',
    qualityMenuPhysicsNote:
      'Visual detail and smoothness only — never alters scientific calculations.',
    qualityAutoActivePrefix: 'Active',
    qualityAuto: 'Automatic',
    qualityHigh: 'High',
    qualityBalanced: 'Medium',
    qualityEco: 'Eco',
    qualityAutoTooltipPrefix: 'Adaptive quality',
    l2MenuTriggerLabel: '1D spatial field (3D)',
    l2MenuAvailableTag: 'Active (L2)',
    l2MenuUnavailableTag: 'L2 only',
    l2UnavailableActionNotice:
      'The 3D 1D spatial field slice requires Model Level L2 (1D Porous Anode). L0 and L1 never fabricate spatial gradients.',
    dimWidthRectTitle: 'Anode chamber width (Z axis)',
    dimWidthCylTitle: 'Anode chamber diameter (⌀)',
    dimHeightRectTitle: 'Anode chamber height (Y axis)',
    dimHeightCylTitle: 'Anode chamber height (Y axis)',
    dimDepthRectTitle: 'Anode chamber depth (X axis, wall-to-wall)',
    dimDepthCylTitle: 'Cylindrical chamber diameter (depth = ⌀)',
    dimSpacingTitle: 'Electrode gap: active anode face ↔ cathode (X axis)',
    dimAnodeThicknessTitle: 'Anode material thickness (X axis, collector → active face)',
    dimDepthDistinctionNote:
      'Internal anode chamber wall-to-wall span — distinct from electrode gap and anode thickness.',
    dimSpacingConstantGapNote: 'Constant active-surface gap (independent of chamber depth).',
    dimSpacingFixedDepthNote:
      'Fixed chamber depth: effective liquid gap = chamber depth − anode thickness.',
    dimSpacingOverlapNote: 'Electrode overlap: anode thickness meets or exceeds chamber depth.',
    dimAnodeThicknessNote: 'Physical electrode thickness — separate from living biofilm layer.',
    dimWidth2dNormalNote: 'Axis perpendicular to 2D cross-section (into screen).',
    dimCylindricalNote:
      'Cylindrical anode chamber: width sets diameter (⌀), height sets axial length.',
    dimClampedPrefix: 'Visual proportion clamped in 3D — solver uses exact',
    dimSchematic2dNote: '2D view is a schematic cross-section — solver uses exact value shown.',
    fallback2dLiquidFlow: 'Feed flow Q',
    l2HudTitle: '1D Computed L2 Profile',
    l2FieldSelectorAria: 'L2 1D field selector',
    l2Off: 'Off',
    l2Collector: 'collector',
    l2Anolyte: 'anolyte',
    l2ActiveZoneLabel: 'Active reaction zone (L2 computed)',
    l2AnoxicLabel: 'Anoxic',
    l2ComputedTag: 'L2 computed',
    scaleAria: 'Physical reactor scale bar',
    scaleNominalAria: 'Nominal macro reactor scale bar (displayed geometry proportions clamped)',
    scaleNominalTag: 'Nominal (clamped)',
    scaleNominalExplodedTag: 'Nominal (exploded)',
    scaleNominalNoticePrefix: 'Macro proportions clamped/schematic',
    scaleNominalNoticeSuffix: 'physical dimensions remain nominal',
    scaleNominalExplodedNotice:
      'Exploded axial separation is schematic · physical dimensions remain nominal',
    scaleDimChamberWidth: 'chamber width',
    scaleDimChamberHeight: 'chamber height',
    scaleDimChamberDepth: 'chamber depth',
    scaleDimAnodeArea: 'anode area',
    scaleDimCathodeArea: 'cathode area',
    scaleDimAnodeThickness: 'anode thickness',
    scaleDimElectrodeSpacing: 'electrode spacing',
    scaleMicroAria: 'Schematic magnified micro-field scale bar (not physical reactor scale)',
    microInterfaceTag: 'Schematic micro',
    scaleMicroNotice: 'Schematic magnified micro-field · not physical reactor scale',
    scaleUnavailable: 'Scale unavailable at this zoom',
    macroMagTag: 'macro mag.',
    exportHardwareTitle: 'Visual / schematic reactor hardware export',
    exportSchematicDisclaimer: 'Visual / schematic reactor geometry — not fabrication-grade CAD',
    exportUnitsLabel: 'Export units',
    exportErrorStl: 'STL export failed — could not load exporter or serialize reactor hardware.',
    exportErrorObj: 'OBJ export failed — could not load exporter or serialize reactor hardware.',
    exportErrorContextLost:
      '3D WebGL context unavailable — restore 3D view before exporting hardware.',
    exportRetryBtn: 'Retry export',
    exportDismissBtn: 'Dismiss export error',
    touchOrbitEnable: 'Orbit 3D',
    touchScrollEnable: 'Scroll page',
    touchOrbitAria: 'Toggle 3D touch orbit vs page scroll',
    hoverInspectHint: 'Click to inspect',
    contextLostTitle: '3D WebGL context paused',
    contextLostBody:
      'Graphics memory was reclaimed by the browser. Live 2D schematic remains active.',
    retry3dBtn: 'Retry 3D',
    oledHeader: 'LOAD MODULE',
    oledPowerLabel: 'P / A_a',
    oledOcv: 'OCV  ∞ Ω',
    fallback2dFlowCue: 'Schematic transport',
    fallback2dL2Title: 'L2 Computed 1D Field',
    syncUpdatingBadge: 'Updating scene…',
    syncUpdatingDetail: 'Showing last resolved result while the new configuration computes.',
    syncErrorBadge: 'Solve failed — showing last valid state',
    syncRetryBtn: 'Retry',
    syncRestartBtn: 'Restart worker',
  },
  pl: {
    fidelityL0: 'L0 Obwód',
    fidelityL1: 'L1 Sprzężony',
    fidelityL2Prefix: 'L2 Porowata 1D',
    liveReference: 'Referencja na żywo',
    experimentDayPrefix: 'Eksperyment · Dzień',
    l2UnavailableTooltip:
      'Przekrój 1D w 3D wymaga modelu L2 (Porowata anoda 1D). L0 i L1 nigdy nie fabrykują gradientów przestrzennych.',
    l2Computing: 'Obliczanie profilu 1D L2…',
    l2OnlyPrefix: 'Pole 1D: tylko L2',
    qualityGroupAria: 'Jakość grafiki 3D',
    qualityMenuBtnLabel: 'Jakość',
    qualityMenuAria: 'Ustawienia widoku i jakości grafiki 3D',
    qualityMenuHeading: 'Jakość grafiki 3D',
    qualityMenuCloseAria: 'Zamknij ustawienia jakości 3D',
    qualityMenuPhysicsNote:
      'Wpływa wyłącznie na grafikę i płynność — nie zmienia obliczeń naukowych.',
    qualityAutoActivePrefix: 'Aktywnie',
    qualityAuto: 'Automatyczna',
    qualityHigh: 'Wysoka',
    qualityBalanced: 'Średnia',
    qualityEco: 'Oszczędna',
    qualityAutoTooltipPrefix: 'Jakość adaptacyjna',
    l2MenuTriggerLabel: 'Pole przestrzenne 1D (3D)',
    l2MenuAvailableTag: 'Aktywne (L2)',
    l2MenuUnavailableTag: 'Tylko L2',
    l2UnavailableActionNotice:
      'Przekrój pola przestrzennego 1D w 3D wymaga Poziomu modelu L2 (Porowata anoda 1D). Modele L0 i L1 nie tworzą sztucznych gradientów przestrzennych.',
    dimWidthRectTitle: 'Szerokość komory anodowej (oś Z)',
    dimWidthCylTitle: 'Średnica komory anodowej (⌀)',
    dimHeightRectTitle: 'Wysokość komory anodowej (oś Y)',
    dimHeightCylTitle: 'Wysokość komory cylindrycznej (oś Y)',
    dimDepthRectTitle: 'Głębokość komory anodowej (oś X, między ścianami)',
    dimDepthCylTitle: 'Średnica komory cylindrycznej (głębokość = ⌀)',
    dimSpacingTitle: 'Rozstaw elektrod: powierzchnia czynna anody ↔ katoda (oś X)',
    dimAnodeThicknessTitle: 'Grubość materiału anody (oś X, kolektor → powierzchnia czynna)',
    dimDepthDistinctionNote:
      'Wewnętrzny wymiar komory anodowej od ściany do ściany — odrębny od rozstawu elektrod i grubości anody.',
    dimSpacingConstantGapNote: 'Stały odstęp powierzchni czynnej (niezależny od głębokości komory).',
    dimSpacingFixedDepthNote:
      'Stała głębokość komory: efektywny odstęp cieczy = głębokość komory − grubość anody.',
    dimSpacingOverlapNote: 'Kolizja elektrod: grubość anody osiąga lub przekracza głębokość komory.',
    dimAnodeThicknessNote: 'Fizyczna grubość materiału elektrody — odrębna od warstwy biofilmu.',
    dimWidth2dNormalNote: 'Oś prostopadła do przekroju 2D (w głąb ekranu).',
    dimCylindricalNote:
      'Cylindryczna komora anodowa: szerokość określa średnicę (⌀), a wysokość długość osiową.',
    dimClampedPrefix: 'Proporcja wizualna ograniczona w 3D — solver używa dokładnych',
    dimSchematic2dNote: 'Widok 2D jest schematycznym przekrojem — solver używa dokładnej wartości.',
    fallback2dLiquidFlow: 'Przepływ Q',
    l2HudTitle: 'Obliczony profil 1D L2',
    l2FieldSelectorAria: 'Wybór pola L2 1D',
    l2Off: 'Wył.',
    l2Collector: 'kolektor',
    l2Anolyte: 'anolit',
    l2ActiveZoneLabel: 'Strefa reakcji (obliczone L2)',
    l2AnoxicLabel: 'Beztlenowa',
    l2ComputedTag: 'Obliczone L2',
    scaleAria: 'Skala fizyczna reaktora',
    scaleNominalAria: 'Nominalna skala makro reaktora (wyświetlane proporcje geometrii są ograniczone)',
    scaleNominalTag: 'Nominalna (ograniczona)',
    scaleNominalExplodedTag: 'Nominalna (widok rozłożony)',
    scaleNominalNoticePrefix: 'Proporcje makro ograniczone/schematyczne',
    scaleNominalNoticeSuffix: 'wymiary fizyczne pozostają nominalne',
    scaleNominalExplodedNotice:
      'Rozłożony odstęp osiowy jest schematyczny · wymiary fizyczne pozostają nominalne',
    scaleDimChamberWidth: 'szerokość komory',
    scaleDimChamberHeight: 'wysokość komory',
    scaleDimChamberDepth: 'głębokość komory',
    scaleDimAnodeArea: 'powierzchnia anody',
    scaleDimCathodeArea: 'powierzchnia katody',
    scaleDimAnodeThickness: 'grubość anody',
    scaleDimElectrodeSpacing: 'odstęp elektrod',
    scaleMicroAria: 'Schematyczna skala powiększonego mikro-pola (nie skala fizyczna reaktora)',
    microInterfaceTag: 'Schemat mikro',
    scaleMicroNotice: 'Schematyczne powiększone mikro-pole · nie skala fizyczna reaktora',
    scaleUnavailable: 'Skala niedostępna przy tym zbliżeniu',
    macroMagTag: 'powiększ. makro',
    exportHardwareTitle: 'Eksport wizualnej / schematycznej geometrii aparatury reaktora',
    exportSchematicDisclaimer:
      'Wizualna / schematyczna geometria reaktora — nie jest to dokumentacja CAD do produkcji',
    exportUnitsLabel: 'Jednostki eksportu',
    exportErrorStl:
      'Eksport STL nie powiódł się — nie udało się załadować eksportera lub zapisać geometrii aparatury.',
    exportErrorObj:
      'Eksport OBJ nie powiódł się — nie udało się załadować eksportera lub zapisać geometrii aparatury.',
    exportErrorContextLost:
      'Kontekst WebGL 3D jest niedostępny — przywróć widok 3D przed eksportem geometrii.',
    exportRetryBtn: 'Ponów eksport',
    exportDismissBtn: 'Zamknij komunikat błędu eksportu',
    touchOrbitEnable: 'Obracaj 3D',
    touchScrollEnable: 'Przewijaj',
    touchOrbitAria: 'Przełącz obracanie 3D i przewijanie strony',
    hoverInspectHint: 'Kliknij, aby zbadać',
    contextLostTitle: 'Kontekst WebGL 3D wstrzymany',
    contextLostBody:
      'Przeglądarka zwolniła pamięć graficzną. Aktywny pozostaje schemat 2D na żywo.',
    retry3dBtn: 'Przywróć 3D',
    oledHeader: 'MODUŁ OBCIĄŻENIA',
    oledPowerLabel: 'P / A_a',
    oledOcv: 'OCV  ∞ Ω',
    fallback2dFlowCue: 'Transport schematyczny',
    fallback2dL2Title: 'Obliczone pole 1D L2',
    syncUpdatingBadge: 'Aktualizowanie sceny…',
    syncUpdatingDetail: 'Pokazano ostatni rozwiązany wynik podczas przeliczania nowych ustawień.',
    syncErrorBadge: 'Błąd obliczeń — pokazano ostatni poprawny stan',
    syncRetryBtn: 'Ponów',
    syncRestartBtn: 'Restartuj silnik',
  },
};

export function formatLocaleFixed(value: number, digits: number, locale: Locale): string {
  const safeDigits = Math.max(0, Math.floor(digits));
  const normalized =
    Object.is(value, -0) || Math.abs(value) < 0.5 * Math.pow(10, -safeDigits) ? 0 : value;
  const s = normalized.toFixed(safeDigits);
  return locale === 'pl' ? s.replace('.', ',') : s;
}
