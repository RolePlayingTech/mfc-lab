import { describe, expect, it } from 'vitest';
import { PUBLISHED_LITERATURE_BENCHMARKS } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
} from '../../src/data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import { CUSTOM_MATERIALS_I18N } from '../../src/features/research/customMaterialsI18n.ts';
import {
  localizeCalibrationWarning,
  localizeCsvIssueCode,
  localizeCsvValidationIssue,
  localizeMembraneProvenanceNote,
  localizePhysicsSanityCheck,
  localizeUncertaintyParamLabel,
} from '../../src/features/research/researchI18n.ts';
import { DEFAULT_MATRIX_SELECTIONS } from '../../src/features/research/SweepsCompareTab.tsx';
import { SWEEPS_I18N } from '../../src/features/research/sweepsI18n.ts';
import {
  formatCompactLocaleNumber,
  formatExponentialLocale,
  formatFixedLocale,
  formatLengthM,
  formatLocaleNumber,
  formatSignedLocale,
} from '../../src/i18n/format.ts';
import { detectInitialLocale, dictionaries, formatUnit } from '../../src/i18n/index.ts';
import {
  ALL_SWEEP_PARAMETER_LIST,
  type BatchMatrixCategory,
  getBatchMatrixCatalogOptions,
} from '../../src/simulation/sweeps.ts';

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

function collectStringEntries(
  obj: Record<string, unknown>,
  prefix = ''
): Array<{ path: string; value: string }> {
  const out: Array<{ path: string; value: string }> = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof val === 'string') {
      out.push({ path, value: val });
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out.push(...collectStringEntries(val as Record<string, unknown>, path));
    }
  }
  return out;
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

  it('has 100% key parity between English and Polish SWEEPS_I18N and CUSTOM_MATERIALS_I18N dictionaries', () => {
    const enKeys = collectKeys(SWEEPS_I18N.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(SWEEPS_I18N.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(100);

    const customEnKeys = collectKeys(CUSTOM_MATERIALS_I18N.en as unknown as Record<string, unknown>);
    const customPlKeys = collectKeys(CUSTOM_MATERIALS_I18N.pl as unknown as Record<string, unknown>);
    expect(customPlKeys).toEqual(customEnKeys);
    expect(customEnKeys.length).toBeGreaterThan(90);
    expect(CUSTOM_MATERIALS_I18N.en.sectionTitle).toBe('My materials');
    expect(CUSTOM_MATERIALS_I18N.pl.sectionTitle).toBe('Moje materiały');
  });

  it('enforces Polish scientific terminology and prevents known mistranslations/typos', () => {
    const plEntries = [
      ...collectStringEntries(dictionaries.pl as unknown as Record<string, unknown>, 'pl'),
      ...collectStringEntries(SWEEPS_I18N.pl as unknown as Record<string, unknown>, 'sweeps.pl'),
      ...collectStringEntries(
        CUSTOM_MATERIALS_I18N.pl as unknown as Record<string, unknown>,
        'customMaterials.pl'
      ),
    ];
    const forbiddenPatterns: ReadonlyArray<{ label: string; regex: RegExp }> = [
      { label: 'Spadek stały (must be Spadek w matrycy)', regex: /Spadek stały/i },
      { label: 'Mediary typo', regex: /\bMediary\b/i },
      { label: 'dwu-elektronowej hyphenation error', regex: /dwu-elektronowej/i },
      { label: 'elektrogeniczny (must be elektrogenny)', regex: /elektrogeniczn/i },
      { label: 'nanoprzewody (must be nanodruty)', regex: /nanoprzewod/i },
      { label: 'Rozstrzelony (must be Rozłożony)', regex: /Rozstrzelon/i },
      { label: 'Odkładaj 2. warunek (must be Wydziel co 2. warunek)', regex: /Odkładaj 2/i },
      { label: 'Świeża (~2 gender mismatch)', regex: /Świeża \(~2/ },
      { label: 'wierność modelu (must be poziom modelu)', regex: /wiernoś/i },
    ];

    for (const { path, value } of plEntries) {
      for (const { label, regex } of forbiddenPatterns) {
        expect(value, `${path} matched forbidden Polish pattern: ${label}`).not.toMatch(regex);
      }
      // Allow "(COD)" only in the introductory parameters.initialCod label
      if (path !== 'pl.parameters.initialCod') {
        expect(value, `${path} should use ChZT rather than COD in Polish UI`).not.toMatch(/\bCOD\b/);
      }
    }

    expect(dictionaries.pl.research.diagnostics.l2Profile.solidDropLabel).toBe('Spadek w matrycy Δφ_s');
    expect(dictionaries.pl.research.lossLabels.anodePorousMatrixOhmic).toBe('Spadek w matrycy Δφ_s');
    expect(dictionaries.pl.research.lossLabels.anodePorousIonic).toBe('Spadek jonowy w porach Δφ_l');
    expect(dictionaries.pl.research.lossLabels.anodeBvActivation).toBe('Strata aktywacji BV anody');
    expect(dictionaries.pl.research.lossLabels.anodePoreConcentration).toBe(
      'Strata stężeniowa w porach'
    );
    expect(dictionaries.pl.research.diagnostics.l2Profile.currentSeries).toContain('i_v(x)');
    expect(dictionaries.en.research.diagnostics.l2Profile.currentSeries).toContain('i_v(x)');
    expect(dictionaries.pl.experiment.inoculum.fresh).toBe('Świeży (~2,5 µm)');
    expect(dictionaries.pl.topologies['air-cathode-mfc'].name).toBe('Katoda powietrzna (Air-Cathode)');
    expect(dictionaries.pl.metrics.openCircuitVoltage).toContain('E_emf');
    expect(dictionaries.pl.metrics.openCircuitVoltage).toContain('Siła elektromotoryczna');
    expect(dictionaries.en.metrics.openCircuitVoltage).toContain('E_emf');
    expect(dictionaries.en.metrics.openCircuitVoltage).toContain('Reversible EMF');
    expect(dictionaries.pl.research.validation.splitHoldoutCondLabel).toBe(
      'Wydziel co 2. warunek (walidacja)'
    );
    expect(dictionaries.pl.research.materialLabels.cathodes['plain-carbon'].description).toContain(
      'dwuelektronowej'
    );
  });

  it('describes HCO3- single-chamber pH thermodynamics accurately in EN and PL', () => {
    for (const locale of ['en', 'pl'] as const) {
      const phNote = dictionaries[locale].parameters.singleChamberPhNote;
      const regimeNote =
        dictionaries[locale].research.diagnostics.insensitivityTemplates.single_chamber_shared_ph;
      expect(phNote).toContain('HCO₃⁻');
      expect(regimeNote).toContain('HCO₃⁻');
      expect(phNote).not.toMatch(/zero net EMF|bez kary dla E_emf|brak zmiany siły elektromotorycznej/i);
      expect(regimeNote).not.toMatch(/zero net EMF|bez kary dla E_emf|brak zmiany siły elektromotorycznej/i);
    }
    expect(dictionaries.en.parameters.singleChamberPhNote).toContain('+7.4');
    expect(dictionaries.en.parameters.singleChamberPhNote).toContain('+14.8');
    expect(dictionaries.pl.parameters.singleChamberPhNote).toContain('+7,4');
    expect(dictionaries.pl.parameters.singleChamberPhNote).toContain('+14,8');
  });

  it('uses Polish comma decimals consistently across formatters, dictionaries, and published benchmark notes', () => {
    expect(formatFixedLocale(0.512, 2, 'pl')).toBe('0,51');
    expect(formatFixedLocale(0.512, 2, 'en')).toBe('0.51');
    expect(formatFixedLocale(-0.0004, 2, 'en')).toBe('0.00');
    expect(formatFixedLocale(-0.0004, 2, 'pl')).toBe('0,00');
    expect(formatSignedLocale(-0.0004, 2, 'en')).toBe('0.00');
    expect(formatSignedLocale(-0.0004, 2, 'pl')).toBe('0,00');
    expect(formatSignedLocale(1.25, 2, 'pl')).toBe('+1,25');
    expect(formatSignedLocale(-1.25, 2, 'pl')).toBe('-1,25');
    expect(formatExponentialLocale(1.23e-5, 2, 'pl')).toBe('1,23e-5');
    expect(formatCompactLocaleNumber(7100, 'en')).toBe('7100');
    expect(formatCompactLocaleNumber(0.5, 'pl')).toBe('0,5');

    const plEntries = [
      ...collectStringEntries(dictionaries.pl as unknown as Record<string, unknown>, 'pl'),
      ...collectStringEntries(SWEEPS_I18N.pl as unknown as Record<string, unknown>, 'sweeps.pl'),
      ...collectStringEntries(
        CUSTOM_MATERIALS_I18N.pl as unknown as Record<string, unknown>,
        'customMaterials.pl'
      ),
    ];
    for (const { path, value } of plEntries) {
      // Strip license version strings (e.g., "CC BY 4.0") before checking decimal punctuation.
      const cleaned = value.replace(/CC BY 4\.0/g, 'CC BY');
      expect(cleaned, `${path} contains dot decimal in Polish copy`).not.toMatch(/\d\.\d/);
    }

    for (const benchmark of PUBLISHED_LITERATURE_BENCHMARKS) {
      expect(benchmark.titlePl).not.toMatch(/\d\.\d/);
      expect(benchmark.reactorSummaryPl).not.toMatch(/\d\.\d/);
      expect(benchmark.caveatPl).not.toMatch(/\d\.\d/);
      for (const cond of benchmark.conditions) {
        expect(cond.labelPl).not.toMatch(/\d\.\d/);
      }
    }
  });

  it('validates that every DEFAULT_MATRIX_SELECTIONS ID exists in the active catalogs', () => {
    const categories: readonly BatchMatrixCategory[] = ['anode', 'cathode', 'microbe', 'substrate'];
    for (const category of categories) {
      const validIds = new Set(getBatchMatrixCatalogOptions(category).map((opt) => opt.id));
      for (const id of DEFAULT_MATRIX_SELECTIONS[category]) {
        expect(validIds.has(id), `DEFAULT_MATRIX_SELECTIONS.${category} contains unknown ID '${id}'`).toBe(true);
      }
    }
    const microbeIds = new Set(MICROBE_CATALOG.map((m) => m.id));
    expect(DEFAULT_MATRIX_SELECTIONS.microbe).toContain('rhodoferax_ferrireducens_t118');
    for (const id of DEFAULT_MATRIX_SELECTIONS.microbe) {
      expect(microbeIds.has(id)).toBe(true);
    }
  });

  it('localizes runtime physics checks, CSV issues, calibration warnings, membrane notes, and uncertainty labels in Polish', () => {
    expect(
      localizePhysicsSanityCheck(
        { id: 'mass_conservation', passed: true, detail: '|ΔCOD| = 1.2e-12 kg' },
        'pl'
      )
    ).toBe('|ΔChZT| = 1,2e-12 kg');
    expect(
      localizePhysicsSanityCheck(
        { id: 'voltage_balance', passed: false, detail: 'ΔV = 12.5 mV (supply_limited)' },
        'pl'
      )
    ).toBe('ΔV = 12,5 mV (limit podaży biologicznej)');
    expect(
      localizePhysicsSanityCheck(
        { id: 'voltage_balance', passed: false, detail: 'ΔV = 8.4 mV (transport_limited)' },
        'pl'
      )
    ).toBe('ΔV = 8,4 mV (limit transportu masy)');

    expect(localizeCsvIssueCode('UNIT_AMBIGUOUS', 'pl')).toBe('Niejednoznaczna jednostka');
    expect(
      localizeCsvValidationIssue(
        { code: 'OHMS_LAW_MISMATCH', severity: 'error', rowIndex: 3, message: 'Ohm mismatch' },
        'pl'
      )
    ).toContain('prawa Ohma');

    expect(
      localizeCalibrationWarning('Optimizer did not converge within iteration limit.', 'pl')
    ).toContain('nie osiągnął zbieżności');
    expect(
      localizeCalibrationWarning('Fisher matrix ill-conditioned (κ_F = 1.5e+08).', 'pl')
    ).toContain('1,5e+08');
    expect(
      localizeCalibrationWarning(
        'Coated cathode catalyst loading is 0 mg/cm²; omitting unidentifiable log10(i0,c).',
        'pl'
      )
    ).toContain('pominięto strukturalnie nieidentyfikowalne');

    const nafionNotePl = localizeMembraneProvenanceNote(
      'nafion-117',
      'oxygenPermeabilityMPerS',
      'Prior catalog value 2.0e-6',
      'pl'
    );
    expect(nafionNotePl).toContain('1,3 × 10⁻⁶ m/s');
    expect(nafionNotePl).not.toMatch(/\d\.\d/);

    const uncLabelPl = localizeUncertaintyParamLabel(
      'gdl.porosity',
      'GDL porosity ε_GDL',
      'pl',
      dictionaries.pl
    );
    expect(uncLabelPl).toBe(dictionaries.pl.parameters.overrideGdlPorosity);
  });

  it('maintains EN/PL key parity and separator-thickness axis coverage in SWEEPS_I18N (#23)', () => {
    const enKeys = collectKeys(SWEEPS_I18N.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(SWEEPS_I18N.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);
    for (const axis of ALL_SWEEP_PARAMETER_LIST) {
      expect(SWEEPS_I18N.en.params[axis.id].length).toBeGreaterThan(2);
      expect(SWEEPS_I18N.pl.params[axis.id].length).toBeGreaterThan(2);
    }
    expect(SWEEPS_I18N.en.params.membraneThicknessM).toBe('Separator Thickness');
    expect(SWEEPS_I18N.pl.params.membraneThicknessM).toBe('Grubość separatora');
    expect(SWEEPS_I18N.en.common.axisUnavailableSeparator.length).toBeGreaterThan(10);
    expect(SWEEPS_I18N.pl.common.axisUnavailableSeparator.length).toBeGreaterThan(10);
  });
});
