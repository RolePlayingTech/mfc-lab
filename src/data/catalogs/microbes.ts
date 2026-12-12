/**
 * Versioned Open Electroactive Microorganism Catalog
 *
 * Catalog Schema Version: 1.0.0 (GitHub Issue #3)
 * Source: Messai-io/MESS-Microbes (data/mess-microbes.seed.json)
 * Pinned Commit: fb8b5a50ecda422fc56bb052a4b5bf2482261945
 * License: MIT (Copyright (c) 2025 MESSAI Community)
 *
 * Scientific honesty notes (MICROBIOLOGY_MODEL.md §2 & §7):
 * - Growth temperature and pH envelopes and EET classifications come from MESS-Microbes
 *   primary literature citations (`literature_range`).
 * - Scalar L1 kinetic scaling proxies (`activityMultiplier`, `ceBonus`) are explicitly
 *   tagged `illustrative` and MUST NOT be interpreted as calibrated strain rankings.
 * - Organism-specific kinetic constants (`maxSpecificGrowthRatePerS`,
 *   `halfSaturationCodKgPerM3`) and unmeasured redox midpoint potentials remain explicitly
 *   `unknown` (`value: null`) until calibrated organism profiles are implemented in Issue #7.
 */

import {
  CATALOG_SCHEMA_VERSION,
  type ProvenancedQuantity,
  unknownQuantity,
  UPSTREAM_PROVENANCE,
} from './provenance.ts';

export { CATALOG_SCHEMA_VERSION };

const MESS_MICROBES_SRC = `${UPSTREAM_PROVENANCE.messMicrobes.repo} @ ${UPSTREAM_PROVENANCE.messMicrobes.commit.slice(0, 8)}`;
const MESS_MICROBES_LIC = UPSTREAM_PROVENANCE.messMicrobes.license;

export type InoculumTaxonomicType = 'consortium' | 'pure_culture';

export interface MicrobeProfileRecord {
  readonly id: string;
  readonly scientificName: string;
  readonly inoculumType: InoculumTaxonomicType;
  /** Explicit strain identifier when isolated; `null` for species-level or mixed consortia. */
  readonly strainIdentifier: string | null;
  readonly eetDirection: 'outward' | 'bidirectional' | string;
  readonly electrogenStrength: 'strong' | 'moderate' | 'weak' | string;
  readonly eetMechanism: string;
  /** Convenience bounds matching `temperatureWindowC.range` & `value`. */
  readonly tempMinC: number;
  readonly tempOptC: number;
  readonly tempMaxC: number;
  /** Convenience bounds matching `phWindow.range` & `value`. */
  readonly phMin: number;
  readonly phOpt: number;
  readonly phMax: number;
  /** Provenanced physiological temperature optimum & growth window [°C]. */
  readonly temperatureWindowC: ProvenancedQuantity<'°C'>;
  /** Provenanced physiological pH optimum & tolerance window [pH]. */
  readonly phWindow: ProvenancedQuantity<'pH'>;
  /** EET redox midpoint potential vs SHE [V vs SHE] (`unknown` if unmeasured in upstream seed). */
  readonly midpointPotentialSheV: ProvenancedQuantity<'V vs SHE'>;
  /** Illustrative L1 specific COD uptake scaling factor [1] (NOT calibrated strain kinetics). */
  readonly activityMultiplier: ProvenancedQuantity<'1'>;
  /** Illustrative L1 effective CE ceiling scaling factor [1] (NOT calibrated strain kinetics). */
  readonly ceBonus: ProvenancedQuantity<'1'>;
  /** Organism-specific max specific growth rate µ_max [1/s] (`unknown` pending Issue #7). */
  readonly maxSpecificGrowthRatePerS: ProvenancedQuantity<'1/s'>;
  /** Organism-specific substrate half-saturation K_S [kg O₂/m³] (`unknown` pending Issue #7). */
  readonly halfSaturationCodKgPerM3: ProvenancedQuantity<'kg O₂/m³'>;
  readonly reference: string;
  readonly license: string;
}

/** Back-compat alias */
export type MicrobeEntry = MicrobeProfileRecord;

interface RawMicrobeInput {
  id: string;
  scientificName: string;
  inoculumType: InoculumTaxonomicType;
  strainIdentifier: string | null;
  eetDirection: 'outward' | 'bidirectional';
  electrogenStrength: 'strong' | 'moderate' | 'weak';
  eetMechanism: string;
  tempMinC: number;
  tempOptC: number;
  tempMaxC: number;
  phMin: number;
  phOpt: number;
  phMax: number;
  midpointPotentialV: number | null;
  activityMultiplier: number;
  ceBonus: number;
  reference: string;
}

function makeMicrobeRecord(r: RawMicrobeInput): MicrobeProfileRecord {
  const fullSource =
    r.id === 'mixed-wastewater-consortium'
      ? r.reference
      : `${r.reference}; ingested via ${MESS_MICROBES_SRC}`;

  return {
    id: r.id,
    scientificName: r.scientificName,
    inoculumType: r.inoculumType,
    strainIdentifier: r.strainIdentifier,
    eetDirection: r.eetDirection,
    electrogenStrength: r.electrogenStrength,
    eetMechanism: r.eetMechanism,
    tempMinC: r.tempMinC,
    tempOptC: r.tempOptC,
    tempMaxC: r.tempMaxC,
    phMin: r.phMin,
    phOpt: r.phOpt,
    phMax: r.phMax,
    temperatureWindowC: {
      value: r.tempOptC,
      unit: '°C',
      range: [r.tempMinC, r.tempMaxC],
      basis: 'organism_window',
      conditions: 'Documented physiological growth temperature optimum and viable window',
      method: 'Primary culture/consortium literature compilation via MESS-Microbes',
      status: 'literature_range',
      source: fullSource,
      license: MESS_MICROBES_LIC,
    },
    phWindow: {
      value: r.phOpt,
      unit: 'pH',
      range: [r.phMin, r.phMax],
      basis: 'organism_window',
      conditions: 'Documented physiological growth pH optimum and tolerance window',
      method: 'Primary culture/consortium literature compilation via MESS-Microbes',
      status: 'literature_range',
      source: fullSource,
      license: MESS_MICROBES_LIC,
    },
    midpointPotentialSheV:
      r.midpointPotentialV !== null
        ? {
            value: r.midpointPotentialV,
            unit: 'V vs SHE',
            range: [-0.3, -0.1],
            basis: 'redox_potential',
            conditions: 'Typical anodic mixed-consortium catalytic midpoint potential at pH 7',
            method: 'Illustrative cyclic-voltammetry literature reference',
            status: 'illustrative',
            source: fullSource,
            license: MESS_MICROBES_LIC,
            note: 'Informational reference only — not yet coupled to Nernst–Monod potential kinetics in L1 (Issue #7).',
          }
        : unknownQuantity({
            unit: 'V vs SHE',
            basis: 'redox_potential',
            conditions: 'Turn-over cyclic voltammetry midpoint potential at neutral pH',
            method: 'Not populated in upstream MESS-Microbes seed',
            source: fullSource,
            license: MESS_MICROBES_LIC,
            note: 'Unknown — left null rather than inferred from species name.',
          }),
    activityMultiplier: {
      value: r.activityMultiplier,
      unit: '1',
      range: [Math.max(0.5, Number((r.activityMultiplier - 0.2).toFixed(2))), Number((r.activityMultiplier + 0.2).toFixed(2))],
      basis: 'kinetic_apparent',
      conditions: 'Reduced-order L1 specific COD uptake scaling proxy',
      method: 'Qualitative electrogen-strength bucket mapping (uncalibrated)',
      status: 'illustrative',
      source: `MFC Lab L1 reduced mapping (${MESS_MICROBES_SRC} electrogenStrength descriptor)`,
      license: MESS_MICROBES_LIC,
      note: 'Illustrative reduced-order L1 proxy — NOT a calibrated strain ranking (Issue #7).',
    },
    ceBonus: {
      value: r.ceBonus,
      unit: '1',
      range: [Math.max(0.6, Number((r.ceBonus - 0.15).toFixed(2))), Math.min(1.15, Number((r.ceBonus + 0.1).toFixed(2)))],
      basis: 'kinetic_apparent',
      conditions: 'Reduced-order L1 effective Coulombic ceiling multiplier',
      method: 'Qualitative electrogen-strength bucket mapping (uncalibrated)',
      status: 'illustrative',
      source: `MFC Lab L1 reduced mapping (${MESS_MICROBES_SRC} electrogenStrength descriptor)`,
      license: MESS_MICROBES_LIC,
      note: 'Illustrative reduced-order L1 proxy — NOT a calibrated strain electron-recovery parameter (Issue #7).',
    },
    maxSpecificGrowthRatePerS: unknownQuantity({
      unit: '1/s',
      basis: 'kinetic_apparent',
      conditions: 'Substrate-specific maximum anodic biofilm growth rate µ_max',
      method: 'Not reported in MESS-Microbes seed; global L1 config baseline is used instead',
      source: fullSource,
      license: MESS_MICROBES_LIC,
      note: 'Unknown — requires substrate-matched primary growth data (Issue #7).',
    }),
    halfSaturationCodKgPerM3: unknownQuantity({
      unit: 'kg O₂/m³',
      basis: 'kinetic_apparent',
      conditions: 'Substrate-specific Monod half-saturation constant K_S',
      method: 'Not reported in MESS-Microbes seed; global L1 config baseline is used instead',
      source: fullSource,
      license: MESS_MICROBES_LIC,
      note: 'Unknown — varies by electron donor (acetate, lactate, complex wastewater); deferred to Issue #7.',
    }),
    reference: r.reference,
    license: MESS_MICROBES_LIC,
  };
}

export const MICROBE_CATALOG: readonly MicrobeProfileRecord[] = [
  makeMicrobeRecord({
    id: 'mixed-wastewater-consortium',
    scientificName: 'Mixed Wastewater Consortium (anodic)',
    inoculumType: 'consortium',
    strainIdentifier: null,
    eetDirection: 'outward',
    electrogenStrength: 'strong',
    eetMechanism: 'Syntrophic fermenters + Geobacteraceae electrogens',
    tempMinC: 10,
    tempOptC: 28,
    tempMaxC: 42,
    phMin: 5.5,
    phOpt: 7.0,
    phMax: 8.5,
    midpointPotentialV: -0.2,
    activityMultiplier: 1.0,
    ceBonus: 0.92,
    reference: 'Logan et al., ES&T 2006 (mixed-culture municipal wastewater baseline)',
  }),
  makeMicrobeRecord({
    id: 'candidatus_electronema',
    scientificName: 'Candidatus Electronema spp.',
    inoculumType: 'pure_culture',
    strainIdentifier: null,
    eetDirection: 'bidirectional',
    electrogenStrength: 'strong',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 0,
    tempOptC: 15,
    tempMaxC: 30,
    phMin: 6.5,
    phOpt: 7.5,
    phMax: 8.5,
    midpointPotentialV: null,
    activityMultiplier: 1.15,
    ceBonus: 1.05,
    reference:
      'Pfeffer C, et al. (2012). Filamentous bacteria transport electrons over centimetre distances. Nature 491:218-221.',
  }),
  makeMicrobeRecord({
    id: 'clostridium_butyricum',
    scientificName: 'Clostridium butyricum',
    inoculumType: 'pure_culture',
    strainIdentifier: null,
    eetDirection: 'outward',
    electrogenStrength: 'weak',
    eetMechanism: 'Extracellular electron transfer',
    tempMinC: 20,
    tempOptC: 37,
    tempMaxC: 45,
    phMin: 5,
    phOpt: 6.8,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 0.72,
    ceBonus: 0.8,
    reference:
      'Park HS, et al. (2001). A novel electrochemically active and Fe(III)-reducing bacterium phylogenetically related to Clostridium butyricum isolated from a microbial fuel cell. Anaerobe 7:297-306.',
  }),
  makeMicrobeRecord({
    id: 'desulfovibrio_vulgaris_hildenborough',
    scientificName: 'Desulfovibrio vulgaris Hildenborough',
    inoculumType: 'pure_culture',
    strainIdentifier: 'Hildenborough',
    eetDirection: 'bidirectional',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 25,
    tempOptC: 35,
    tempMaxC: 40,
    phMin: 6,
    phOpt: 7.2,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Postgate JR (1984). The Sulphate-Reducing Bacteria, 2nd ed. Cambridge University Press.',
  }),
  makeMicrobeRecord({
    id: 'enterococcus_faecalis',
    scientificName: 'Enterococcus faecalis',
    inoculumType: 'pure_culture',
    strainIdentifier: null,
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Flavin-based extracellular electron transfer',
    tempMinC: 10,
    tempOptC: 37,
    tempMaxC: 45,
    phMin: 4.5,
    phOpt: 7,
    phMax: 9.6,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Light SH, et al. (2018). A flavin-based extracellular electron transfer mechanism in diverse Gram-positive bacteria. Nature 562:140-144.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_metallireducens_gs15',
    scientificName: 'Geobacter metallireducens GS-15',
    inoculumType: 'pure_culture',
    strainIdentifier: 'GS-15',
    eetDirection: 'outward',
    electrogenStrength: 'strong',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 25,
    tempOptC: 30,
    tempMaxC: 35,
    phMin: 6.5,
    phOpt: 7,
    phMax: 7.5,
    midpointPotentialV: null,
    activityMultiplier: 1.15,
    ceBonus: 1.05,
    reference:
      'Lovley DR, et al. (1993). Geobacter metallireducens gen. nov. sp. nov. Arch Microbiol 159:336-344.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_sulfurreducens_pca',
    scientificName: 'Geobacter sulfurreducens PCA',
    inoculumType: 'pure_culture',
    strainIdentifier: 'PCA',
    eetDirection: 'bidirectional',
    electrogenStrength: 'strong',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 25,
    tempOptC: 30,
    tempMaxC: 35,
    phMin: 6,
    phOpt: 6.8,
    phMax: 7.5,
    midpointPotentialV: null,
    activityMultiplier: 1.15,
    ceBonus: 1.05,
    reference:
      'Caccavo F, et al. (1994). Geobacter sulfurreducens sp. nov. Appl Environ Microbiol 60:3752-3759.',
  }),
  makeMicrobeRecord({
    id: 'geoglobus_ahangari',
    scientificName: 'Geoglobus ahangari strain 234',
    inoculumType: 'pure_culture',
    strainIdentifier: 'strain 234',
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 65,
    tempOptC: 88,
    tempMaxC: 90,
    phMin: 5,
    phOpt: 7,
    phMax: 7.6,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Manzella MP, et al. (2013). EET to Fe(III) by Geoglobus ahangari. Appl Environ Microbiol 79:4694-4700.',
  }),
  makeMicrobeRecord({
    id: 'pseudomonas_aeruginosa_pa14',
    scientificName: 'Pseudomonas aeruginosa PA14',
    inoculumType: 'pure_culture',
    strainIdentifier: 'PA14',
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Phenazine-mediated extracellular electron transfer',
    tempMinC: 20,
    tempOptC: 37,
    tempMaxC: 42,
    phMin: 6,
    phOpt: 7,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Rabaey K, et al. (2005). Microbial phenazine production enhances electron transfer. Environ Sci Technol 39:3401-3408.',
  }),
  makeMicrobeRecord({
    id: 'rhodopseudomonas_palustris_dx1',
    scientificName: 'Rhodopseudomonas palustris DX-1',
    inoculumType: 'pure_culture',
    strainIdentifier: 'DX-1',
    eetDirection: 'outward',
    electrogenStrength: 'strong',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 25,
    tempOptC: 30,
    tempMaxC: 40,
    phMin: 6.5,
    phOpt: 7,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 1.15,
    ceBonus: 1.05,
    reference:
      'Xing D, et al. (2008). Electricity generation by Rhodopseudomonas palustris DX-1. Environ Sci Technol 42:4146-4151.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_oneidensis_mr1',
    scientificName: 'Shewanella oneidensis MR-1',
    inoculumType: 'pure_culture',
    strainIdentifier: 'MR-1',
    eetDirection: 'bidirectional',
    electrogenStrength: 'strong',
    eetMechanism: 'Direct outer-membrane cytochromes / flavin-assisted nanowires',
    tempMinC: 4,
    tempOptC: 30,
    tempMaxC: 35,
    phMin: 6,
    phOpt: 7,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 1.15,
    ceBonus: 1.05,
    reference:
      'Myers CR, Nealson KH (1988). Bacterial manganese reduction. Science 240:1319-1321.',
  }),
  makeMicrobeRecord({
    id: 'synechocystis_pcc6803',
    scientificName: 'Synechocystis sp. PCC 6803',
    inoculumType: 'pure_culture',
    strainIdentifier: 'PCC 6803',
    eetDirection: 'outward',
    electrogenStrength: 'weak',
    eetMechanism: 'Light-dependent extracellular electron transfer',
    tempMinC: 22,
    tempOptC: 30,
    tempMaxC: 38,
    phMin: 7,
    phOpt: 8,
    phMax: 9,
    midpointPotentialV: null,
    activityMultiplier: 0.72,
    ceBonus: 0.8,
    reference:
      'Pisciotta JM, et al. (2010). Light-dependent electrogenic activity of cyanobacteria. PLoS One 5:e10821.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_anodireducens_sd1',
    scientificName: 'Geobacter anodireducens SD-1',
    inoculumType: 'pure_culture',
    strainIdentifier: 'SD-1',
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 20,
    tempOptC: 30,
    tempMaxC: 40,
    phMin: 6,
    phOpt: 7,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Sun D, et al. (2014). Geobacter anodireducens sp. nov., an exoelectrogenic microbe in bioelectrochemical systems. Int J Syst Evol Microbiol 64:3485-3491.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_putrefaciens',
    scientificName: 'Shewanella putrefaciens',
    inoculumType: 'pure_culture',
    strainIdentifier: null,
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 4,
    tempOptC: 25,
    tempMaxC: 37,
    phMin: 5.5,
    phOpt: 7,
    phMax: 9,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Kim BH, et al. (1999). Direct electrode reaction of Fe(III)-reducing bacterium, Shewanella putrefaciens. J Microbiol Biotechnol 9:127-131.',
  }),
  makeMicrobeRecord({
    id: 'rhodoferax_ferrireducens_t118',
    scientificName: 'Rhodoferax ferrireducens T118',
    inoculumType: 'pure_culture',
    strainIdentifier: 'T118',
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 4,
    tempOptC: 25,
    tempMaxC: 30,
    phMin: 5.5,
    phOpt: 7,
    phMax: 8,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Chaudhuri SK, Lovley DR (2003). Electricity generation by direct oxidation of glucose in mediatorless microbial fuel cells. Nat Biotechnol 21:1229-1232.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_oneidensis_mr4',
    scientificName: 'Shewanella oneidensis MR-4',
    inoculumType: 'pure_culture',
    strainIdentifier: 'MR-4',
    eetDirection: 'outward',
    electrogenStrength: 'moderate',
    eetMechanism: 'Direct outer-membrane cytochromes / nanowires',
    tempMinC: 4,
    tempOptC: 30,
    tempMaxC: 37,
    phMin: 6,
    phOpt: 7,
    phMax: 9,
    midpointPotentialV: null,
    activityMultiplier: 0.92,
    ceBonus: 0.95,
    reference:
      'Bretschger O, et al. (2007). Current production and metal oxide reduction by Shewanella oneidensis MR-1 wild type and mutants. Appl Environ Microbiol 73:7003-7012.',
  }),
] as const;

const MICROBE_BY_ID = new Map(MICROBE_CATALOG.map((m) => [m.id, m]));

export function hasMicrobe(id: string): boolean {
  return MICROBE_BY_ID.has(id);
}

export function getMicrobe(id: string): MicrobeProfileRecord {
  return MICROBE_BY_ID.get(id) ?? MICROBE_CATALOG[0];
}
