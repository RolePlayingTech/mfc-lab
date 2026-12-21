import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLISHED_LITERATURE_BENCHMARKS } from '../../src/data/benchmarks/publishedBenchmarks.ts';
import { CORPUS_RANGES } from '../../src/data/catalogs/corpusRanges.ts';
import {
  ANODE_MATERIALS,
  ANODE_SURFACE_TREATMENTS,
  CATHODE_ASSEMBLY_PRESETS,
  CATHODE_LAYER_TREATMENTS,
  CATHODE_MATERIALS,
  GDL_CATALOG,
  MEMBRANE_MATERIALS,
} from '../../src/data/catalogs/materials.ts';
import { MICROBE_CATALOG } from '../../src/data/catalogs/microbes.ts';
import {
  deriveTafelSlopeMvPerDecade,
  RESEARCH_OVERRIDE_SPECS,
} from '../../src/data/catalogs/provenance.ts';
import {
  AIR_CATHODE_MFC_PRESET,
  DUAL_CHAMBER_HCELL_PRESET,
  EXPLORE_SCENARIOS,
} from '../../src/data/presets.ts';
import {
  DOC_BIBLIOGRAPHY,
  DOC_BIBLIOGRAPHY_BY_ID,
} from '../../src/features/docs/bibliography.ts';
import { DOCS_I18N } from '../../src/features/docs/docsI18n.ts';
import { DOC_EQUATIONS } from '../../src/features/docs/equationsData.ts';
import {
  ALL_DOC_QUANTITY_ENTRIES,
  DOC_PHYSICAL_CONSTANT_ENTRIES,
  DOC_RESEARCH_OVERRIDE_ENTRIES,
  DOC_THERMO_ENTRIES,
} from '../../src/features/docs/inventoryData.ts';
import { APP_PACKAGE_VERSION } from '../../src/features/docs/ScientificDocsPage.tsx';
import {
  DOC_COVERAGE_MANIFEST,
  DOC_DEFECTS,
  DOC_GLOSSARY,
  DOC_VALIDATION_PROTOCOLS,
} from '../../src/features/docs/validationAndGlossaryData.ts';
import { getLiveDocsWorkedBundle } from '../../src/features/docs/workedExamples.ts';
import {
  agAgClPotentialVsSheV,
  anodeEquilibriumPotentialSheV,
  PHYSICAL_CONSTANTS,
  SUBSTRATE_THERMODYNAMICS,
} from '../../src/simulation/constants.ts';
import {
  buildSnapshot,
  computeHalfCellThermodynamics,
  createDevelopedReferenceState,
  evaluateCircuit,
  INOCULUM_STARTUP_PROFILES,
  resolveAnodeElectrodeCouple,
  resolveMembraneSeparator,
} from '../../src/simulation/engine.ts';

const REPO_ROOT = path.resolve(process.cwd());

function collectKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const p = prefix ? `${prefix}.${key}` : key;
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      keys.push(...collectKeys(val as Record<string, unknown>, p));
    } else {
      keys.push(p);
    }
  }
  return keys;
}

function collectStrings(obj: Record<string, unknown>, prefix = ''): Array<{ path: string; value: string }> {
  const out: Array<{ path: string; value: string }> = [];
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    const p = prefix ? `${prefix}.${key}` : key;
    if (typeof val === 'string') {
      out.push({ path: p, value: val });
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out.push(...collectStrings(val as Record<string, unknown>, p));
    }
  }
  return out;
}

describe('Public Scientific Documentation — Freshness, Coverage & Integrity Gate (#55)', () => {
  it('matches package.json application version identically', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(APP_PACKAGE_VERSION).toBe(pkg.version);
  });

  it('covers 100% of built-in constants, thermodynamics, config keys, overrides, catalogs, benchmarks, scenarios & equations in DOC_COVERAGE_MANIFEST', () => {
    const covered = new Set(DOC_COVERAGE_MANIFEST.map((r) => r.inventoryId));
    expect(covered.size).toBe(DOC_COVERAGE_MANIFEST.length);

    for (const k of Object.keys(PHYSICAL_CONSTANTS)) {
      expect(covered.has(`PHYSICAL_CONSTANTS.${k}`), `Missing constant ${k}`).toBe(true);
    }
    for (const sub of Object.keys(SUBSTRATE_THERMODYNAMICS)) {
      expect(covered.has(`SUBSTRATE_THERMODYNAMICS.${sub}`), `Missing thermo ${sub}`).toBe(true);
    }
    for (const cfgKey of Object.keys(AIR_CATHODE_MFC_PRESET)) {
      expect(covered.has(`SimulationConfig.${cfgKey}`), `Missing SimulationConfig.${cfgKey}`).toBe(true);
    }
    for (const cfgKey of Object.keys(DUAL_CHAMBER_HCELL_PRESET)) {
      expect(covered.has(`SimulationConfig.${cfgKey}`), `Missing SimulationConfig.${cfgKey}`).toBe(true);
    }
    for (const pathKey of Object.keys(RESEARCH_OVERRIDE_SPECS)) {
      expect(covered.has(`RESEARCH_OVERRIDE_SPECS.${pathKey}`), `Missing override ${pathKey}`).toBe(true);
    }
    for (const a of ANODE_MATERIALS) {
      expect(covered.has(`ANODE_MATERIALS.${a.id}`), `Missing anode ${a.id}`).toBe(true);
    }
    for (const c of CATHODE_MATERIALS) {
      expect(covered.has(`CATHODE_MATERIALS.${c.id}`), `Missing cathode ${c.id}`).toBe(true);
    }
    for (const tr of ANODE_SURFACE_TREATMENTS) {
      expect(covered.has(`ANODE_SURFACE_TREATMENTS.${tr.id}`), `Missing treatment ${tr.id}`).toBe(true);
    }
    for (const ctr of CATHODE_LAYER_TREATMENTS) {
      expect(covered.has(`CATHODE_LAYER_TREATMENTS.${ctr.id}`), `Missing cathode treatment ${ctr.id}`).toBe(true);
    }
    for (const g of GDL_CATALOG) {
      expect(covered.has(`GDL_CATALOG.${g.id}`), `Missing GDL ${g.id}`).toBe(true);
    }
    for (const p of CATHODE_ASSEMBLY_PRESETS) {
      expect(covered.has(`CATHODE_ASSEMBLY_PRESETS.${p.id}`), `Missing preset ${p.id}`).toBe(true);
    }
    for (const m of MEMBRANE_MATERIALS) {
      expect(covered.has(`MEMBRANE_MATERIALS.${m.id}`), `Missing membrane ${m.id}`).toBe(true);
    }
    for (const mic of MICROBE_CATALOG) {
      expect(covered.has(`MICROBE_CATALOG.${mic.id}`), `Missing microbe ${mic.id}`).toBe(true);
    }
    for (const cr of Object.values(CORPUS_RANGES)) {
      expect(covered.has(`CORPUS_RANGES.${cr.key}`), `Missing corpus ${cr.key}`).toBe(true);
    }
    for (const bm of PUBLISHED_LITERATURE_BENCHMARKS) {
      expect(covered.has(`PUBLISHED_LITERATURE_BENCHMARKS.${bm.id}`), `Missing benchmark ${bm.id}`).toBe(true);
    }
    for (const sc of EXPLORE_SCENARIOS) {
      expect(covered.has(`EXPLORE_SCENARIOS.${sc.id}`), `Missing scenario ${sc.id}`).toBe(true);
    }
    for (const inoc of Object.keys(INOCULUM_STARTUP_PROFILES)) {
      expect(covered.has(`INOCULUM_STARTUP_PROFILES.${inoc}`), `Missing inoculum ${inoc}`).toBe(true);
    }
    for (const eq of DOC_EQUATIONS) {
      expect(covered.has(`EQUATION.${eq.id}`), `Missing equation ${eq.id}`).toBe(true);
    }

    // Verify dynamic state & output keys against live snapshot keys
    const liveState = createDevelopedReferenceState(AIR_CATHODE_MFC_PRESET);
    const liveOutputs = evaluateCircuit(liveState, AIR_CATHODE_MFC_PRESET);
    const liveSnap = buildSnapshot(liveState, AIR_CATHODE_MFC_PRESET, 'reference');
    for (const k of Object.keys(liveState)) {
      expect(covered.has(`SimulationState.${k}`), `Missing SimulationState.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveOutputs)) {
      expect(covered.has(`CircuitOutputs.${k}`), `Missing CircuitOutputs.${k}`).toBe(true);
    }
    for (const k of Object.keys(liveSnap)) {
      expect(covered.has(`SimulationSnapshot.${k}`), `Missing SimulationSnapshot.${k}`).toBe(true);
    }
  });

  it('has unique anchors, valid bibliography references, valid defect issue links, and existing source files', () => {
    const allIds = [
      ...ALL_DOC_QUANTITY_ENTRIES.map((e) => e.id),
      ...DOC_EQUATIONS.map((e) => e.id),
      ...DOC_GLOSSARY.map((g) => g.id),
      ...DOC_VALIDATION_PROTOCOLS.map((p) => p.id),
      ...DOC_BIBLIOGRAPHY.map((b) => `bib-${b.id}`),
      ...DOC_DEFECTS.map((d) => `defect-${d.issueNumber}`),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);

    const defectNums = new Set(DOC_DEFECTS.map((d) => d.issueNumber));

    for (const e of ALL_DOC_QUANTITY_ENTRIES) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, e.sourceLocator.file)),
        `Missing source file ${e.sourceLocator.file} for ${e.id}`
      ).toBe(true);
      for (const cid of e.citationIds) {
        expect(DOC_BIBLIOGRAPHY_BY_ID.has(cid), `Unknown citation ${cid} on ${e.id}`).toBe(true);
      }
      for (const num of e.relatedDefectIssues ?? []) {
        expect(defectNums.has(num), `Unknown defect #${num} on ${e.id}`).toBe(true);
      }
    }

    for (const eq of DOC_EQUATIONS) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, eq.sourceLocator.file)),
        `Missing source file ${eq.sourceLocator.file} for ${eq.id}`
      ).toBe(true);
      for (const cid of eq.citationIds) {
        expect(DOC_BIBLIOGRAPHY_BY_ID.has(cid), `Unknown citation ${cid} on ${eq.id}`).toBe(true);
      }
      for (const num of eq.relatedDefectIssues ?? []) {
        expect(defectNums.has(num), `Unknown defect #${num} on ${eq.id}`).toBe(true);
      }
    }

    for (const rec of DOC_COVERAGE_MANIFEST) {
      expect(
        fs.existsSync(path.join(REPO_ROOT, rec.sourceFile)),
        `Missing manifest sourceFile ${rec.sourceFile}`
      ).toBe(true);
    }

    for (const def of DOC_DEFECTS) {
      for (const f of def.fileLocators) {
        expect(fs.existsSync(path.join(REPO_ROOT, f)), `Missing defect file ${f}`).toBe(true);
      }
    }
  });

  it('keeps displayed constant, thermodynamic, and override entries synchronized with canonical code', () => {
    expect(DOC_PHYSICAL_CONSTANT_ENTRIES.length).toBe(Object.keys(PHYSICAL_CONSTANTS).length);
    expect(DOC_THERMO_ENTRIES.length).toBe(Object.keys(SUBSTRATE_THERMODYNAMICS).length);
    expect(DOC_RESEARCH_OVERRIDE_ENTRIES.length).toBe(Object.keys(RESEARCH_OVERRIDE_SPECS).length);

    for (const entry of DOC_RESEARCH_OVERRIDE_ENTRIES) {
      const pathKey = entry.inventoryKey.replace('RESEARCH_OVERRIDE_SPECS.', '') as keyof typeof RESEARCH_OVERRIDE_SPECS;
      const spec = RESEARCH_OVERRIDE_SPECS[pathKey];
      expect(entry.canonicalUnit).toBe(spec.unit);
    }

    // Confirm catalog audit flags known conflicting citations (#56) honestly
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('huggins2014_conflict')?.verification).toBe('conflicting_evidence');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('roche2010_conflict')?.verification).toBe('conflicting_evidence');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('kim2007')?.verification).toBe('conflicting_evidence');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('bretschger2007_conflict')?.verification).toBe('conflicting_evidence');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('zhao2017_unverified')?.verification).toBe('not_checked_inaccessible');
    expect(DOC_BIBLIOGRAPHY_BY_ID.get('pani_cnt_pending')?.verification).toBe('not_checked_inaccessible');
  });

  it('independently verifies representative equations, live worked examples, and edge/fallback cases', () => {
    // 1. Live worked examples invariants
    const bundle = getLiveDocsWorkedBundle();
    expect(bundle.examples).toHaveLength(4);
    expect(bundle.benchmarks).toHaveLength(PUBLISHED_LITERATURE_BENCHMARKS.length);

    const [airL1, airL2, hcellL1, l0Matched] = bundle.examples;

    // L0 exact hand calculation: E_oc = 0.76 V, R_int = R_ext = 25 Ω, A_a = 0.0025 m²
    expect(l0Matched.snapshot.outputs.currentA).toBeCloseTo(0.76 / 50, 12);
    expect(l0Matched.snapshot.outputs.voltageV).toBeCloseTo(0.38, 12);
    expect(l0Matched.snapshot.outputs.powerW).toBeCloseTo(0.38 * (0.76 / 50), 12);
    expect(l0Matched.snapshot.powerDensityMWPerM2).toBeCloseTo(((0.38 * 0.0152) / 0.0025) * 1000, 6);
    expect(l0Matched.snapshot.l2Profile).toBeNull();

    // L1 & L2 conservation invariants
    for (const ex of [airL1, airL2, hcellL1]) {
      expect(ex.powerIdentityResidualW).toBeLessThan(1e-9);
      expect(Math.abs(ex.voltageResidualV)).toBeLessThan(1e-6);
      expect(ex.cePlusYieldSum).toBeLessThanOrEqual(1.000001);
      expect(ex.snapshot.powerDensityMWPerM2).toBeGreaterThan(0);
    }
    expect(airL1.snapshot.l2Profile).toBeNull();
    expect(hcellL1.snapshot.l2Profile).toBeNull();
    expect(airL2.snapshot.l2Profile).not.toBeNull();
    expect(airL2.snapshot.l2Profile?.meshNodes).toBe(40);
    expect(airL2.snapshot.l2Profile?.converged).toBe(true);

    // 2. Independent Nernst & Ag/AgCl verification
    const eAc25 = anodeEquilibriumPotentialSheV('acetate', 298.15, 7.0, 1.0);
    expect(eAc25).toBeCloseTo(-0.296, 6);
    const eLa25 = anodeEquilibriumPotentialSheV('lactate', 298.15, 7.0, 1.0);
    expect(eLa25).toBeCloseTo(-0.335, 6);
    expect(agAgClPotentialVsSheV(298.15)).toBeCloseTo(0.197, 6);
    expect(agAgClPotentialVsSheV(308.15)).toBeCloseTo(0.197 - 0.0066, 6);

    // Single-chamber uniform pH slope verification (+7.4 mV/pH acetate at 25 °C)
    const pO2AirPa = 0.2095 * PHYSICAL_CONSTANTS.STANDARD_ATM_PA;
    const ph7 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 7.0,
      catholytePh: 7.0,
      codKgPerM3: 1.0,
      pO2Pa: pO2AirPa,
      substrateType: 'acetate',
    });
    const ph8 = computeHalfCellThermodynamics({
      temperatureK: 298.15,
      anolytePh: 8.0,
      catholytePh: 8.0,
      codKgPerM3: 1.0,
      pO2Pa: pO2AirPa,
      substrateType: 'acetate',
    });
    const expectedSlopeMv = ((9 / 8 - 1) * Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15 * 1000) / PHYSICAL_CONSTANTS.FARADAY;
    expect((ph8.thermodynamicEmfV - ph7.thermodynamicEmfV) * 1000).toBeCloseTo(expectedSlopeMv, 3);

    // 3. Independent Tafel slope check (n_rds = 1)
    const handTafel25 = (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * 298.15 * 1000) / (0.5 * PHYSICAL_CONSTANTS.FARADAY);
    expect(deriveTafelSlopeMvPerDecade(0.5, 298.15)).toBeCloseTo(handTafel25, 6);

    // 4. Independent separator thickness law & ohmic contact/bridge check
    const nafionCat = MEMBRANE_MATERIALS.find((m) => m.id === 'nafion-117');
    const ceramicCat = MEMBRANE_MATERIALS.find((m) => m.id === 'ceramic-terracotta');
    expect(nafionCat?.thickness.scaling?.adjustableRangeM).toEqual([51e-6, 183e-6]);
    expect(ceramicCat?.thickness.scaling?.adjustableRangeM).toEqual([3.0e-3, 8.5e-3]);

    const sep117 = resolveMembraneSeparator({
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: 183e-6,
    });
    const sep115 = resolveMembraneSeparator({
      ...DUAL_CHAMBER_HCELL_PRESET,
      membraneMaterialId: 'nafion-117',
      membraneThicknessM: 127e-6,
    });
    expect(sep115.asr25COhmM2).toBeCloseTo(
      sep117.asr25COhmM2 * (0.96 + 0.04 * (127 / 183)),
      9
    );
    expect(sep115.oxygenTransferMPerS).toBeCloseTo(
      (sep117.oxygenTransferMPerS ?? 0) * (183 / 127),
      12
    );
    // Verify documented R_contacts = 8 Ω (Air-Cathode) and 12 Ω (H-Cell)
    expect(airL1.rContactsOhm).toBe(8);
    expect(hcellL1.rContactsOhm).toBe(12);

    // 5. Edge / fallback / unknown cases: glucose couple routing & S=0 floor & unknown microbe kinetics
    const glucoseMixed = resolveAnodeElectrodeCouple({
      ...AIR_CATHODE_MFC_PRESET,
      microbeId: 'mixed-wastewater-consortium',
      substrateType: 'glucose',
    });
    expect(glucoseMixed.couple).toBe('acetate');
    expect(glucoseMixed.fermentationMediated).toBe(true);

    const glucoseRhodo = resolveAnodeElectrodeCouple({
      ...AIR_CATHODE_MFC_PRESET,
      microbeId: 'rhodoferax_ferrireducens_t118',
      substrateType: 'glucose',
    });
    expect(glucoseRhodo.couple).toBe('glucose');
    expect(glucoseRhodo.fermentationMediated).toBe(false);

    const zeroCodState = { ...createDevelopedReferenceState(AIR_CATHODE_MFC_PRESET), codKgPerM3: 0 };
    const zeroSnap = buildSnapshot(zeroCodState, AIR_CATHODE_MFC_PRESET, 'reference');
    expect(zeroSnap.warnings).toContain('substrate_depleted_nernst_floor');

    for (const m of MICROBE_CATALOG) {
      expect(m.maxSpecificGrowthRatePerS.status).toBe('unknown');
      expect(m.maxSpecificGrowthRatePerS.value).toBeNull();
    }
  });

  it('enforces 100% PL/EN key parity and Polish scientific terminology rules in docsI18n and bilingual docs copy', () => {
    const enKeys = collectKeys(DOCS_I18N.en as unknown as Record<string, unknown>);
    const plKeys = collectKeys(DOCS_I18N.pl as unknown as Record<string, unknown>);
    expect(plKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(100);

    const plUiStrings = collectStrings(DOCS_I18N.pl as unknown as Record<string, unknown>, 'docsI18n.pl');
    const plContentStrings: Array<{ path: string; value: string }> = [
      ...plUiStrings,
      ...DOC_GLOSSARY.map((g) => ({ path: `glossary.${g.id}.pl`, value: `${g.term.pl} ${g.definition.pl}` })),
      ...DOC_DEFECTS.map((d) => ({ path: `defect.${d.issueNumber}.pl`, value: `${d.title.pl} ${d.statusNote.pl}` })),
      ...DOC_VALIDATION_PROTOCOLS.map((p) => ({
        path: `protocol.${p.id}.pl`,
        value: `${p.title.pl} ${p.objective.pl} ${p.controlledVariables.pl} ${p.observablesAndUnits.pl} ${p.acceptanceCriteria.pl}`,
      })),
    ];

    const forbiddenPolish: ReadonlyArray<{ label: string; rx: RegExp }> = [
      { label: 'Spadek stały', rx: /Spadek stały/i },
      { label: 'Mediary', rx: /\bMediary\b/i },
      { label: 'dwu-elektronowej', rx: /dwu-elektronowej/i },
      { label: 'elektrogeniczny', rx: /elektrogeniczn/i },
      { label: 'nanoprzewody', rx: /nanoprzewod/i },
      { label: 'Rozstrzelony', rx: /Rozstrzelon/i },
      { label: 'wierność modelu', rx: /wiernoś/i },
    ];

    for (const { path: p, value } of plContentStrings) {
      for (const { label, rx } of forbiddenPolish) {
        expect(value, `${p} matched forbidden Polish term: ${label}`).not.toMatch(rx);
      }
    }

    // Verify required Polish scientific terms appear in Polish docs
    expect(DOCS_I18N.pl.filterFidelityLabel).toBe('Poziom modelu');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-cod')?.term.pl).toContain('ChZT');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-eet')?.definition.pl).toContain('nanodrutów');
    expect(DOC_GLOSSARY.find((g) => g.id === 'gloss-matrix-drop')?.term.pl).toContain('Spadek w matrycy Δφ_s');
  });
});
