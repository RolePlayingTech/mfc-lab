/**
 * Open Electroactive Microorganism Catalog
 *
 * Source: Messai-io/MESS-Microbes (data/mess-microbes.seed.json)
 * Pinned Commit: fb8b5a50ecda422fc56bb052a4b5bf2482261945
 * License: MIT (Copyright (c) 2025 MESSAI Community)
 *
 * Note: Growth windows (T, pH) and EET classifications come directly from MESS-Microbes.
 * The scalar L1 kinetic multipliers (activityMultiplier, ceBonus) are explicitly illustrative
 * reduced-order mappings until organism-specific kinetic calibration is available.
 */

export interface MicrobeEntry {
  readonly id: string;
  readonly scientificName: string;
  readonly eetDirection: string;
  readonly electrogenStrength: 'strong' | 'moderate' | 'weak' | string;
  readonly eetMechanism: string;
  readonly tempMinC: number;
  readonly tempOptC: number;
  readonly tempMaxC: number;
  readonly phMin: number;
  readonly phOpt: number;
  readonly phMax: number;
  readonly midpointPotentialV: number | null;
  /** Illustrative L1 specific uptake scaling factor [-] */
  readonly activityMultiplier: number;
  /** Illustrative L1 effective CE scaling factor [-] */
  readonly ceBonus: number;
  readonly reference: string;
}

export const MICROBE_CATALOG: readonly MicrobeEntry[] = [
  {
    id: 'mixed-wastewater-consortium',
    scientificName: 'Mixed Wastewater Consortium (anodic)',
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
  },
  ...[
  {
    "id": "candidatus_electronema",
    "scientificName": "Candidatus Electronema spp.",
    "eetDirection": "bidirectional",
    "electrogenStrength": "strong",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 0,
    "tempOptC": 15,
    "tempMaxC": 30,
    "phMin": 6.5,
    "phOpt": 7.5,
    "phMax": 8.5,
    "midpointPotentialV": null,
    "activityMultiplier": 1.15,
    "ceBonus": 1.05,
    "reference": "Pfeffer C, et al. (2012). Filamentous bacteria transport electrons over centimetre distances. Nature 491:218-221."
  },
  {
    "id": "clostridium_butyricum",
    "scientificName": "Clostridium butyricum",
    "eetDirection": "outward",
    "electrogenStrength": "weak",
    "eetMechanism": "Extracellular electron transfer",
    "tempMinC": 20,
    "tempOptC": 37,
    "tempMaxC": 45,
    "phMin": 5,
    "phOpt": 6.8,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 0.72,
    "ceBonus": 0.8,
    "reference": "Park HS, et al. (2001). A novel electrochemically active and Fe(III)-reducing bacterium phylogenetically related to Clostridium butyricum isolated from a microbial fuel cell. Anaerobe 7:297-306."
  },
  {
    "id": "desulfovibrio_vulgaris_hildenborough",
    "scientificName": "Desulfovibrio vulgaris Hildenborough",
    "eetDirection": "bidirectional",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 25,
    "tempOptC": 35,
    "tempMaxC": 40,
    "phMin": 6,
    "phOpt": 7.2,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Postgate JR (1984). The Sulphate-Reducing Bacteria, 2nd ed. Cambridge University Press."
  },
  {
    "id": "enterococcus_faecalis",
    "scientificName": "Enterococcus faecalis",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Extracellular electron transfer",
    "tempMinC": 10,
    "tempOptC": 37,
    "tempMaxC": 45,
    "phMin": 4.5,
    "phOpt": 7,
    "phMax": 9.6,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Light SH, et al. (2018). A flavin-based extracellular electron transfer mechanism in diverse Gram-positive bacteria. Nature 562:140-144."
  },
  {
    "id": "geobacter_metallireducens_gs15",
    "scientificName": "Geobacter metallireducens GS-15",
    "eetDirection": "outward",
    "electrogenStrength": "strong",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 25,
    "tempOptC": 30,
    "tempMaxC": 35,
    "phMin": 6.5,
    "phOpt": 7,
    "phMax": 7.5,
    "midpointPotentialV": null,
    "activityMultiplier": 1.15,
    "ceBonus": 1.05,
    "reference": "Lovley DR, et al. (1993). Geobacter metallireducens gen. nov. sp. nov. Arch Microbiol 159:336-344."
  },
  {
    "id": "geobacter_sulfurreducens_pca",
    "scientificName": "Geobacter sulfurreducens PCA",
    "eetDirection": "bidirectional",
    "electrogenStrength": "strong",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 25,
    "tempOptC": 30,
    "tempMaxC": 35,
    "phMin": 6,
    "phOpt": 6.8,
    "phMax": 7.5,
    "midpointPotentialV": null,
    "activityMultiplier": 1.15,
    "ceBonus": 1.05,
    "reference": "Caccavo F, et al. (1994). Geobacter sulfurreducens sp. nov. Appl Environ Microbiol 60:3752-3759."
  },
  {
    "id": "geoglobus_ahangari",
    "scientificName": "Geoglobus ahangari strain 234",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 65,
    "tempOptC": 88,
    "tempMaxC": 90,
    "phMin": 5,
    "phOpt": 7,
    "phMax": 7.6,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Manzella MP, et al. (2013). EET to Fe(III) by Geoglobus ahangari. Appl Environ Microbiol 79:4694-4700."
  },
  {
    "id": "pseudomonas_aeruginosa_pa14",
    "scientificName": "Pseudomonas aeruginosa PA14",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Extracellular electron transfer",
    "tempMinC": 20,
    "tempOptC": 37,
    "tempMaxC": 42,
    "phMin": 6,
    "phOpt": 7,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Rabaey K, et al. (2005). Microbial phenazine production enhances electron transfer. Environ Sci Technol 39:3401-3408."
  },
  {
    "id": "rhodopseudomonas_palustris_dx1",
    "scientificName": "Rhodopseudomonas palustris DX-1",
    "eetDirection": "outward",
    "electrogenStrength": "strong",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 25,
    "tempOptC": 30,
    "tempMaxC": 40,
    "phMin": 6.5,
    "phOpt": 7,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 1.15,
    "ceBonus": 1.05,
    "reference": "Xing D, et al. (2008). Electricity generation by Rhodopseudomonas palustris DX-1. Environ Sci Technol 42:4146-4151."
  },
  {
    "id": "shewanella_oneidensis_mr1",
    "scientificName": "Shewanella oneidensis MR-1",
    "eetDirection": "bidirectional",
    "electrogenStrength": "strong",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 4,
    "tempOptC": 30,
    "tempMaxC": 35,
    "phMin": 6,
    "phOpt": 7,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 1.15,
    "ceBonus": 1.05,
    "reference": "Myers CR, Nealson KH (1988). Bacterial manganese reduction. Science 240:1319-1321."
  },
  {
    "id": "synechocystis_pcc6803",
    "scientificName": "Synechocystis sp. PCC 6803",
    "eetDirection": "outward",
    "electrogenStrength": "weak",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 22,
    "tempOptC": 30,
    "tempMaxC": 38,
    "phMin": 7,
    "phOpt": 8,
    "phMax": 9,
    "midpointPotentialV": null,
    "activityMultiplier": 0.72,
    "ceBonus": 0.8,
    "reference": "Pisciotta JM, et al. (2010). Light-dependent electrogenic activity of cyanobacteria. PLoS One 5:e10821."
  },
  {
    "id": "geobacter_anodireducens_sd1",
    "scientificName": "Geobacter anodireducens SD-1",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 20,
    "tempOptC": 30,
    "tempMaxC": 40,
    "phMin": 6,
    "phOpt": 7,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Sun D, et al. (2014). Geobacter anodireducens sp. nov., an exoelectrogenic microbe in bioelectrochemical systems. Int J Syst Evol Microbiol 64:3485-3491."
  },
  {
    "id": "shewanella_putrefaciens",
    "scientificName": "Shewanella putrefaciens",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 4,
    "tempOptC": 25,
    "tempMaxC": 37,
    "phMin": 5.5,
    "phOpt": 7,
    "phMax": 9,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Kim BH, et al. (1999). Direct electrode reaction of Fe(III)-reducing bacterium, Shewanella putrefaciens. J Microbiol Biotechnol 9:127-131."
  },
  {
    "id": "rhodoferax_ferrireducens_t118",
    "scientificName": "Rhodoferax ferrireducens T118",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 4,
    "tempOptC": 25,
    "tempMaxC": 30,
    "phMin": 5.5,
    "phOpt": 7,
    "phMax": 8,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Chaudhuri SK, Lovley DR (2003). Electricity generation by direct oxidation of glucose in mediatorless microbial fuel cells. Nat Biotechnol 21:1229-1232."
  },
  {
    "id": "shewanella_oneidensis_mr4",
    "scientificName": "Shewanella oneidensis MR-4",
    "eetDirection": "outward",
    "electrogenStrength": "moderate",
    "eetMechanism": "Direct outer-membrane cytochromes / nanowires",
    "tempMinC": 4,
    "tempOptC": 30,
    "tempMaxC": 37,
    "phMin": 6,
    "phOpt": 7,
    "phMax": 9,
    "midpointPotentialV": null,
    "activityMultiplier": 0.92,
    "ceBonus": 0.95,
    "reference": "Bretschger O, et al. (2007). Current production and metal oxide reduction by Shewanella oneidensis MR-1 wild type and mutants. Appl Environ Microbiol 73:7003-7012. (Comparative paper that brackets MR-1 vs MR-4 performance.)"
  }
],
] as const;

export function hasMicrobe(id: string): boolean {
  return MICROBE_CATALOG.some((m) => m.id === id);
}

export function getMicrobe(id: string): MicrobeEntry {
  return MICROBE_CATALOG.find((m) => m.id === id) ?? MICROBE_CATALOG[0];
}
