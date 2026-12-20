import type { Locale } from '../i18n/types.ts';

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
  readonly qualityAuto: string;
  readonly qualityHigh: string;
  readonly qualityBalanced: string;
  readonly qualityEco: string;
  readonly qualityAutoTooltipPrefix: string;
  readonly l2HudTitle: string;
  readonly l2FieldSelectorAria: string;
  readonly l2Off: string;
  readonly l2Collector: string;
  readonly l2Anolyte: string;
  readonly l2ActiveZoneLabel: string;
  readonly l2AnoxicLabel: string;
  readonly l2ComputedTag: string;
  readonly scaleAria: string;
  readonly scaleMicroAria: string;
  readonly microInterfaceTag: string;
  readonly scaleMicroNotice: string;
  readonly scaleUnavailable: string;
  readonly macroMagTag: string;
  readonly exportHardwareTitle: string;
  readonly exportSchematicDisclaimer: string;
  readonly exportUnitsLabel: string;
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
    qualityAuto: 'Auto',
    qualityHigh: 'HQ',
    qualityBalanced: 'Bal',
    qualityEco: 'Eco',
    qualityAutoTooltipPrefix: 'Adaptive quality',
    l2HudTitle: '1D Computed L2 Profile',
    l2FieldSelectorAria: 'L2 1D field selector',
    l2Off: 'Off',
    l2Collector: 'collector',
    l2Anolyte: 'anolyte',
    l2ActiveZoneLabel: 'Active reaction zone (L2 computed)',
    l2AnoxicLabel: 'Anoxic',
    l2ComputedTag: 'L2 computed',
    scaleAria: 'Physical reactor scale bar',
    scaleMicroAria: 'Schematic magnified micro-field scale bar (not physical reactor scale)',
    microInterfaceTag: 'Schematic micro',
    scaleMicroNotice: 'Schematic magnified micro-field · not physical reactor scale',
    scaleUnavailable: 'Scale unavailable at this zoom',
    macroMagTag: 'macro mag.',
    exportHardwareTitle: 'Visual / schematic reactor hardware export',
    exportSchematicDisclaimer: 'Visual / schematic reactor geometry — not fabrication-grade CAD',
    exportUnitsLabel: 'Export units',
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
    qualityAuto: 'Auto',
    qualityHigh: 'HQ',
    qualityBalanced: 'Śr.',
    qualityEco: 'Eco',
    qualityAutoTooltipPrefix: 'Jakość adaptacyjna',
    l2HudTitle: 'Obliczony profil 1D L2',
    l2FieldSelectorAria: 'Wybór pola L2 1D',
    l2Off: 'Wył.',
    l2Collector: 'kolektor',
    l2Anolyte: 'anolit',
    l2ActiveZoneLabel: 'Strefa reakcji (obliczone L2)',
    l2AnoxicLabel: 'Beztlenowa',
    l2ComputedTag: 'Obliczone L2',
    scaleAria: 'Skala fizyczna reaktora',
    scaleMicroAria: 'Schematyczna skala powiększonego mikro-pola (nie skala fizyczna reaktora)',
    microInterfaceTag: 'Schemat mikro',
    scaleMicroNotice: 'Schematyczne powiększone mikro-pole · nie skala fizyczna reaktora',
    scaleUnavailable: 'Skala niedostępna przy tym zbliżeniu',
    macroMagTag: 'powiększ. makro',
    exportHardwareTitle: 'Eksport wizualnej / schematycznej geometrii aparatury reaktora',
    exportSchematicDisclaimer:
      'Wizualna / schematyczna geometria reaktora — nie jest to dokumentacja CAD do produkcji',
    exportUnitsLabel: 'Jednostki eksportu',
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
  },
};

export function formatLocaleFixed(value: number, digits: number, locale: Locale): string {
  const safeDigits = Math.max(0, Math.floor(digits));
  const normalized =
    Object.is(value, -0) || Math.abs(value) < 0.5 * Math.pow(10, -safeDigits) ? 0 : value;
  const s = normalized.toFixed(safeDigits);
  return locale === 'pl' ? s.replace('.', ',') : s;
}
