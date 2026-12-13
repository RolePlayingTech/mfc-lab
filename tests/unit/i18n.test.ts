import { describe, expect, it } from 'vitest';
import { detectInitialLocale, dictionaries, formatUnit } from '../../src/i18n/index.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
} from '../../src/data/catalogs/materials.ts';
import { formatLengthM, formatLocaleNumber } from '../../src/i18n/format.ts';

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      keys.push(...collectKeys(val as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

describe('Bilingual i18n dictionary (EN / PL)', () => {
  it('has 100% key parity between English and Polish dictionaries', () => {
    const enKeys = collectKeys(dictionaries.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(dictionaries.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(150);
  });

  it('localizes legend transport labels, 2D labels, and Band 2 experiment copy cleanly in Polish', () => {
    expect(dictionaries.pl.visualModes.legendElectrons).toContain('przewód zewnętrzny');
    expect(dictionaries.pl.visualModes.legendIons).toContain('kationy');
    expect(dictionaries.pl.visualModes.legendOxygen).toContain('katody');
    expect(dictionaries.pl.viewport2d.ambientOxygen).toContain('powietrze');
    expect(dictionaries.pl.parameters.fidelityL0Option).toBe('L0 – Uproszczony obwód');
    expect(dictionaries.pl.research.runs.metricCol).toBe('Metryka');
    expect(dictionaries.pl.experiment.sectionTitle).toContain('Eksperyment w czasie');
    expect(dictionaries.pl.reference.stateDisclosureL1).toContain('nie stan ustalony');
  });

  it('explains each model level in both locales and separates parameter status', () => {
    expect(dictionaries.pl.research.fidelitySelector).toBe('Poziom modelu');
    expect(dictionaries.en.research.fidelitySelector).toBe('Model level');
    expect(dictionaries.pl.parameters.fidelityL1Option).toBe('L1 – Biologia i elektrochemia');
    expect(dictionaries.pl.parameters.fidelityL2Option).toBe('L2 – Przestrzenny model anody 1D');
    expect(dictionaries.pl.parameters.fidelityDescriptions.L1).toContain('bez rozkładów przestrzennych');
    expect(dictionaries.en.parameters.fidelityDescriptions.L2).toContain('does not replace validation');
    expect(dictionaries.pl.parameters.fidelityParameterStatus).toBe('Status parametrów');
    expect(dictionaries.en.parameters.fidelityParameterStatus).toBe('Parameter status');
  });

  it('localizes every anode and cathode material in Polish', () => {
    const anodeLabels = dictionaries.pl.research.materialLabels.anodes;
    const cathodeLabels = dictionaries.pl.research.materialLabels.cathodes;
    expect(Object.keys(anodeLabels).sort()).toEqual(
      ANODE_MATERIALS.map((material) => material.id).sort()
    );
    expect(Object.keys(cathodeLabels).sort()).toEqual(
      CATHODE_MATERIALS.map((material) => material.id).sort()
    );
    expect(anodeLabels['carbon-cloth'].name).toBe('Tkanina węglowa');
    expect(anodeLabels['carbon-felt'].description).toContain('porowatość');
    expect(cathodeLabels['pt-c'].name).toContain('Platyna');
    expect(cathodeLabels['pt-c'].formulationName).toContain('Nafion');
  });

  it('localizes microorganism electrogenic strength and electron-transfer mechanisms in Polish', () => {
    expect(dictionaries.pl.parameters.electrogenStrengths.strong).toBe('silna');
    expect(dictionaries.pl.parameters.electrogenStrengths.moderate).toBe('umiarkowana');
    expect(dictionaries.pl.parameters.electrogenStrengths.weak).toBe('słaba');
    expect(dictionaries.pl.parameters.eetMechanisms.directCytochromesNanowires).toContain(
      'cytochromów błony zewnętrznej'
    );
    expect(dictionaries.pl.parameters.eetMechanisms.directCytochromesNanowires).toContain(
      'nanodrutami'
    );
    expect(dictionaries.pl.parameters.mechanismLabel).toBe('Mechanizm EET');
  });

  it('detects Polish and English browser locales cleanly', () => {
    expect(detectInitialLocale('pl-PL')).toBe('pl');
    expect(detectInitialLocale('pl')).toBe('pl');
    expect(detectInitialLocale('en-US')).toBe('en');
    expect(detectInitialLocale(undefined)).toBe('en');
  });

  it('formats finite and non-finite unit values safely', () => {
    expect(formatUnit(1.234, 'V', 2)).toBe('1.23 V');
    expect(formatUnit(Number.NaN, 'V', 2)).toBe('— V');
  });
  it('localizes all anode surface treatments, GDLs and cathode presets in Polish by stable ID (Issue #22)', () => {
    const pl = dictionaries.pl.research.materialLabels;
    const en = dictionaries.en.research.materialLabels;
    const cases: [string, readonly { id: string }[], Record<string, { name: string; description: string }>][] = [
      ['treatments', ANODE_SURFACE_TREATMENTS, pl.treatments],
      ['gdls', GDL_CATALOG, pl.gdls],
      ['cathodePresets', CATHODE_ASSEMBLY_PRESETS, pl.cathodePresets],
    ];
    for (const [label, catalogue, plMap] of cases) {
      const enMap = en[label as 'treatments' | 'gdls' | 'cathodePresets'];
      expect(Object.keys(plMap).sort()).toEqual(catalogue.map((c) => c.id).sort());
      expect(Object.keys(enMap).sort()).toEqual(catalogue.map((c) => c.id).sort());
      for (const { id } of catalogue) {
        expect(plMap[id].name.length).toBeGreaterThan(3);
        expect(plMap[id].description.length).toBeGreaterThan(20);
        // Polish text must not just echo the English catalogue string.
        expect(plMap[id].name).not.toBe(enMap[id].name);
        expect(plMap[id].description).not.toBe(enMap[id].description);
      }
    }
    expect(pl.treatments['heat-450'].name).toBe('Obróbka termiczna (450 °C, powietrze, 30 min)');
    expect(pl.treatments.none.name).toBe('Bez obróbki (stan dostawy)');
    expect(pl.treatments['cnt-coating'].name).toContain('CNT');
    expect(Object.keys(pl.gdlArchitectures).sort()).toEqual(Object.keys(en.gdlArchitectures).sort());
    expect(new Set(GDL_CATALOG.map((g) => g.architecture)).size).toBeLessThanOrEqual(Object.keys(pl.gdlArchitectures).length);
    for (const g of GDL_CATALOG) expect(pl.gdlArchitectures[g.architecture]).toBeDefined();
  });

  it('formats user-facing numbers and lengths per locale without touching catalogue data', () => {
    expect(formatLocaleNumber(1.3, 'pl')).toBe('1,3');
    expect(formatLocaleNumber(1.3, 'en')).toBe('1.3');
    expect(formatLengthM(183e-6, 'en')).toBe('183 µm');
    expect(formatLengthM(4.5e-3, 'pl')).toBe('4,5 mm');
    expect(formatLocaleNumber(Number.NaN, 'en')).toBe('—');
  });

  it('provides complete separator wording in both locales (Issue #23)', () => {
    for (const locale of ['en', 'pl'] as const) {
      const sep = dictionaries[locale].parameters.separator;
      expect(sep.adjustableNote).toContain('{min}');
      expect(sep.adjustableNote).toContain('{max}');
      for (const m of MEMBRANE_MATERIALS) expect(sep.thicknessStates[m.thickness.state].length).toBeGreaterThan(3);
    }
    expect(dictionaries.pl.parameters.separator.thicknessSlider).toBe('Grubość separatora');
  });
});
