import { describe, expect, it } from 'vitest';
import { detectInitialLocale, dictionaries, formatUnit } from '../../src/i18n/index.ts';
import { ANODE_MATERIALS, CATHODE_MATERIALS } from '../../src/data/catalogs/materials.ts';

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
    expect(dictionaries.pl.parameters.fidelityL0Option).toContain('Obwód');
    expect(dictionaries.pl.research.runs.metricCol).toBe('Metryka');
    expect(dictionaries.pl.experiment.sectionTitle).toContain('Eksperyment w czasie');
    expect(dictionaries.pl.reference.stateDisclosureL1).toContain('nie stan ustalony');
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
    expect(dictionaries.pl.parameters.electrogenStrengths.strong).toBe('wysoka');
    expect(dictionaries.pl.parameters.electrogenStrengths.moderate).toBe('umiarkowana');
    expect(dictionaries.pl.parameters.electrogenStrengths.weak).toBe('niska');
    expect(dictionaries.pl.parameters.eetMechanisms.directCytochromesNanowires).toContain(
      'cytochromy błony zewnętrznej'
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
});
