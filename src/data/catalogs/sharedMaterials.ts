/**
 * Canonical Shared Electrode Material Registry & Cross-Role Compatibility Bridge (GitHub Issue #61)
 *
 * Thin, backward-compatible registry over `ANODE_MATERIALS` and `CATHODE_CATALYST_FORMULATIONS`:
 * 1. Separates **base electrode material physical identity** (form, porosity, intrinsic dense solid
 *    conductivity, density, morphology) from **role-specific electrochemistry & assembly**
 *    (anodic bio-EET/biofilm access vs cathodic ORR kinetics/loading/GDL or submerged catholyte).
 * 2. Preserves 100% of existing built-in anode IDs and cathode IDs, saved runs, and presets.
 * 3. Never copies anode kinetics into cathodes, never scales kinetics by N₂ BET, and never invents
 *    cathode parameters for unsupported, toxic, oxygen-sensitive, or structurally unsuitable materials
 *    (e.g. Copper anode cytotoxicity, MXene oxidation in O₂-rich catholytes, impermeable graphite plate
 *    or 3D radial brush in air-breathing GDL windows).
 * 4. Enables zero-friction selection of standard materials (including bare carbon felt on BOTH
 *    electrodes simultaneously) with explicit illustrative/literature provenance notices and zero
 *    mandatory ORR/ASR manual entry.
 */

import {
  ANODE_MATERIALS,
  type AnodeMaterialRecord,
  type AnodeStructureClass,
  CATHODE_CATALYST_FORMULATIONS,
  type CathodeCatalystFormulationRecord,
  getAnodeMaterial,
  getCathodeMaterial,
  getCathodeTopologySupport,
  hasBuiltInAnodeMaterial,
  hasCathodeMaterial,
} from './materials.ts';
import { type ProvenancedQuantity, unknownQuantity } from './provenance.ts';

export type ElectrodeRole = 'anode' | 'cathode';
export type SharedMaterialTopology = 'air-cathode-mfc' | 'dual-chamber-hcell';

export type SharedMaterialFamily =
  | 'carbon_fibrous'
  | 'carbon_planar'
  | 'carbon_porous'
  | 'metal_mesh_foam'
  | 'metal_solid'
  | 'coated_anode'
  | 'catalyst_coated_cathode'
  | 'biocathode';

export type RoleAvailabilityStatus =
  | 'supported'
  | 'topology_restricted'
  | 'unsupported';

export type RoleProvenanceBadge =
  | 'literature_backed'
  | 'illustrative_reference'
  | 'unsupported';

export interface SharedElectrodeRoleBinding {
  readonly availability: RoleAvailabilityStatus;
  /** Exact ID in `ANODE_MATERIALS` (for anode) or `CATHODE_CATALYST_FORMULATIONS` (for cathode), or `null` when unsupported. */
  readonly catalogId: string | null;
  readonly supportedTopologies: readonly SharedMaterialTopology[];
  readonly provenanceBadge: RoleProvenanceBadge;
  readonly recommendedAssemblyNote: string;
  readonly limitationDisclosure: string;
  readonly unsupportedReason?: string;
}

export interface SharedElectrodePhysicalIdentity {
  readonly form: string;
  readonly morphologySummary: string;
  readonly structureClass: AnodeStructureClass | 'coated_catalyst' | 'biocathode';
  readonly porosity: ProvenancedQuantity<'1'>;
  readonly bulkSolidConductivitySPerM: ProvenancedQuantity<'S/m'>;
  readonly bulkDensityKgPerM3: ProvenancedQuantity<'kg/m³'>;
}

export interface SharedElectrodeMaterialEntry {
  readonly id: string;
  readonly name: string;
  readonly family: SharedMaterialFamily;
  /** True for everyday standard cross-role materials prioritized in Issue #61. */
  readonly isStandardLibraryMaterial: boolean;
  readonly physical: SharedElectrodePhysicalIdentity;
  readonly anodeRole: SharedElectrodeRoleBinding;
  readonly cathodeRole: SharedElectrodeRoleBinding;
}

const UNKNOWN_BULK_DENSITY = (source: string): ProvenancedQuantity<'kg/m³'> =>
  unknownQuantity({
    unit: 'kg/m³',
    basis: 'bulk_solid',
    conditions: 'Apparent dry bulk electrode density (depends on vendor grade and compression)',
    method: 'Not standardized across manufacturers; left unknown rather than fabricated',
    source,
    license: 'CC-BY-4.0',
  });

const UNKNOWN_POROSITY = (source: string): ProvenancedQuantity<'1'> =>
  unknownQuantity({
    unit: '1',
    basis: 'porous_void_fraction',
    conditions: 'Dry / wet compression-dependent open pore fraction',
    method: 'Not reported in primary catalyst/material record',
    source,
    license: 'CC-BY-4.0',
  });

function physicalFromAnode(
  anodeId: string,
  form: string,
  morphologySummary: string
): SharedElectrodePhysicalIdentity {
  const a = getAnodeMaterial(anodeId);
  return {
    form,
    morphologySummary,
    structureClass: a.structureClass,
    porosity: a.porosity,
    bulkSolidConductivitySPerM: a.bulkSolidConductivitySPerM,
    bulkDensityKgPerM3: UNKNOWN_BULK_DENSITY(a.reference),
  };
}

function physicalFromCathode(
  cathodeId: string,
  form: string,
  morphologySummary: string,
  structureClass: SharedElectrodePhysicalIdentity['structureClass']
): SharedElectrodePhysicalIdentity {
  const c = getCathodeMaterial(cathodeId);
  return {
    form,
    morphologySummary,
    structureClass,
    porosity: UNKNOWN_POROSITY(c.reference),
    bulkSolidConductivitySPerM: c.bulkSolidConductivitySPerM,
    bulkDensityKgPerM3: UNKNOWN_BULK_DENSITY(c.reference),
  };
}

/**
 * Standard cross-role base electrode materials audited for Issue #61.
 * Every entry explicitly separates shared base physical properties from independent
 * anode vs cathode role kinetics, assembly requirements, and compatibility boundaries.
 */
export const STANDARD_SHARED_ELECTRODE_MATERIALS: readonly SharedElectrodeMaterialEntry[] = [
  {
    id: 'carbon-felt',
    name: 'Carbon felt',
    family: 'carbon_fibrous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'carbon-felt',
      'Non-woven PAN-derived carbon fiber mat (compressible)',
      'Open 3D macroporous fiber network (~50–200 µm pores, ε ≈ 0.98 uncompressed); low dry BET.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'carbon-felt',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Immersed porous 3D anode (adjustable 0.5–30 mm; compressible under clamping in L2).',
      limitationDisclosure:
        'Porosity literature range (Ahn & Logan 2013); anodic i_0,a, α_a, and effective porous σ_eff are illustrative.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'bare-carbon-felt',
      supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Direct ready-to-run bare cathode in aerated submerged H-Cell (Asensio et al. 2017 context); in Air-Cathode requires a hydrophobic PTFE/GDL backing (dry bare air-breathing felt fails; Carvalho et al., Energies 2023).',
      limitationDisclosure:
        'No deposited catalyst (L_cat = null). Sluggish 2e⁻ uncatalyzed carbon ORR represented by illustrative uncatalyzed-carbon reference kinetics on global 4e⁻ ceiling (NOT copied from anode kinetics or BET).',
    },
  },
  {
    id: 'carbon-cloth',
    name: 'Carbon cloth',
    family: 'carbon_fibrous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'carbon-cloth',
      'Woven carbon-fiber fabric sheet (~0.35 mm as supplied)',
      'Flexible woven yarn bundles; standard benchmark support for both bio-anodes and PTFE-backed air-cathodes.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'carbon-cloth',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote: 'Fixed-thickness commercial woven carbon cloth sheet (0.35 mm).',
      limitationDisclosure: 'L1/L2 kinetic and ASR proxies remain explicitly illustrative.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'plain-carbon',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Bare uncatalyzed carbon-cloth control baseline; pair with PTFE GDL in Air-Cathode or immerse in aerated H-Cell.',
      limitationDisclosure:
        'No catalyst loading (L_cat = null). Predominantly sluggish 2e⁻ carbon ORR (illustrative).',
    },
  },
  {
    id: 'carbon-paper',
    name: 'Carbon paper (Toray)',
    family: 'carbon_fibrous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'carbon-paper',
      'Thin rigid carbon-fiber paper sheet (~0.19 mm Toray TGP-H)',
      'Smooth, repeatable non-woven resin-bonded fiber paper (ε ≈ 0.78); brittle compared to cloth.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'carbon-paper',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote: 'Fixed-thickness commercial benchmark sheet (0.19 mm, incompressible).',
      limitationDisclosure: 'Porosity from Toray datasheet; kinetic parameters are illustrative.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'bare-carbon-paper',
      supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Uncatalyzed flat carbon-paper cathode control; requires wet-proofed PTFE/GDL backing in Air-Cathode.',
      limitationDisclosure:
        'No catalyst loading (L_cat = null); brittle sheet; sluggish 2e⁻ carbon ORR (illustrative).',
    },
  },
  {
    id: 'graphite-plate',
    name: 'Graphite plate',
    family: 'carbon_planar',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'graphite-plate',
      'Dense machined polycrystalline graphite block (3.0 mm, ε = 0)',
      'Impermeable flat solid (σ_solid ≈ 10⁵ S/m); reproducible planar area without internal pore volume.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'graphite-plate',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote: 'Planar incompressible reference anode (3.0 mm, ε = 0).',
      limitationDisclosure:
        'Dense graphite conductivity is literature range; biofilm kinetics are illustrative.',
    },
    cathodeRole: {
      availability: 'topology_restricted',
      catalogId: 'bare-graphite-plate',
      supportedTopologies: ['dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Submerged aerated Dual-Chamber H-Cell ONLY (impermeable solid cannot pass air-side O₂ in an air-cathode).',
      limitationDisclosure:
        'Blocked for Air-Cathode gas-diffusion operation due to ε = 0 impermeability. Sluggish 2e⁻ ORR (illustrative).',
      unsupportedReason:
        'Dense impermeable graphite plate cannot function as a gas-diffusion air-cathode; select Dual-Chamber H-Cell.',
    },
  },
  {
    id: 'graphite-brush',
    name: 'Graphite brush',
    family: 'carbon_fibrous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'graphite-brush',
      'Twisted graphite fibers (~7.2 µm) wound on a titanium core',
      'High open macropore void fraction (ε ≈ 0.95) and volumetric area (7100 m²/m³, Logan et al. 2007).'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'graphite-brush',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'literature_backed',
      recommendedAssemblyNote:
        'Standard 3D high-area anode for single-chamber Air-Cathode and H-Cell reactors (Logan et al. 2007).',
      limitationDisclosure:
        'Volumetric area and porosity are literature-sourced (Logan 2007); anodic kinetics remain illustrative.',
    },
    cathodeRole: {
      availability: 'topology_restricted',
      catalogId: 'bare-graphite-brush',
      supportedTopologies: ['dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Submerged aerated Dual-Chamber H-Cell ONLY (3D radial brush cannot seal a flat air-cathode GDL window).',
      limitationDisclosure:
        'Blocked for flat Air-Cathode GDL window; bare abiotic ORR remains sluggish 2e⁻ (illustrative).',
      unsupportedReason:
        '3D radial twisted graphite brush is structurally incompatible with a flat air-breathing GDL cathode.',
    },
  },
  {
    id: 'carbon-foam',
    name: 'Carbon foam',
    family: 'carbon_porous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'carbon-foam',
      'Open-cell sp² carbon foam / reticulated carbon scaffold',
      'Interconnected 3D macroporous struts (ε ≈ 0.90); evaluated alongside felt and cloth in Asensio et al. (2017).'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'carbon-foam',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote: '3D open-cell porous carbon anode (adjustable thickness).',
      limitationDisclosure: 'Porosity range literature-context; anodic kinetics are illustrative.',
    },
    cathodeRole: {
      availability: 'topology_restricted',
      catalogId: 'bare-carbon-foam',
      supportedTopologies: ['dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Submerged aerated Dual-Chamber H-Cell ONLY (bare open-cell foam lacks a hydrophobic GDL barrier for standalone air-breathing operation).',
      limitationDisclosure:
        'No catalyst loading (L_cat = null); sluggish 2e⁻ uncatalyzed ORR (illustrative).',
      unsupportedReason:
        'Bare open-cell carbon foam cannot retain liquid as a standalone air-cathode without a dedicated GDL.',
    },
  },
  {
    id: 'granular-activated-carbon',
    name: 'Granular / activated carbon',
    family: 'carbon_porous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'gac',
      'High-BET activated carbon (packed granules on anode; rolled AC+PTFE layer on cathode)',
      'Microporous N₂ BET 600–1800 m²/g (info-only — NEVER converted into biofilm area or ECSA).'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'gac',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Packed bed of granular activated carbon (incompressible bed; exterior macro-area only).',
      limitationDisclosure:
        'Micropores (<2 nm) are inaccessible to ~1 µm exoelectrogens; BET is quarantined from solver.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'activated-carbon',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'literature_backed',
      recommendedAssemblyNote:
        'Rolled PTFE-bonded activated-carbon catalyst layer on stainless mesh (30 mg/cm², Dong et al. 2012); loose GAC granules require a binder/collector for air-cathodes.',
      limitationDisclosure:
        'Mixed 2e⁻/4e⁻ ORR (illustrative kinetics); ECSA stays unknown (never inferred from 1500 m²/g BET).',
    },
  },
  {
    id: 'biochar',
    name: 'Biochar',
    family: 'carbon_porous',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'biochar',
      'Pyrolyzed biomass carbon (packed/pressed particulate bed)',
      'Carbon-negative biomass char (Huggins et al. 2014); wide conductivity and BET spread depending on feedstock and pyrolysis temperature.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'biochar',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Incompressible particulate/pressed biomass char anode; customize measured lab batches via "My materials" (#45).',
      limitationDisclosure:
        'BET (100–600 m²/g) is info-only; kinetics and conductivity are illustrative until batch-measured.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'bare-biochar-cathode',
      supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Uncatalyzed biochar cathode (requires conductive collector + PTFE/GDL matrix for Air-Cathode; packed/pressed in H-Cell).',
      limitationDisclosure:
        'No catalyst loading (L_cat = null); high ASR and sluggish illustrative 2e⁻ ORR; zero BET-to-activity shortcut.',
    },
  },
  {
    id: 'stainless-steel-mesh',
    name: 'Stainless steel mesh',
    family: 'metal_mesh_foam',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'stainless-mesh',
      'Woven AISI 304/316L stainless-steel wire screen (incompressible)',
      'Open metallic wire mesh (ε ≈ 0.75, σ_solid ≈ 1.35×10⁶ S/m); rigid current collector/scaffold.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'stainless-mesh',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'High-conductivity metallic scaffold/collector (incompressible); watch for sulfide corrosion.',
      limitationDisclosure:
        'Lower biofilm adhesion than porous carbons; avoid sulfide-rich anolytes.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'stainless-cathode',
      supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Bare metallic mesh control (pair with PTFE/GDL backing in Air-Cathode); typically used as a collector for AC/oxide catalysts.',
      limitationDisclosure:
        'Very low intrinsic bare-metal ORR activity (illustrative 2e⁻ reference; L_cat = null).',
    },
  },
  {
    id: 'nickel-foam',
    name: 'Nickel foam',
    family: 'metal_mesh_foam',
    isStandardLibraryMaterial: true,
    physical: physicalFromAnode(
      'nickel-foam',
      'Open-cell 3D metallic nickel foam (rigid metal skeleton)',
      'Ultra-high metallic conductivity (σ_solid = 1.43×10⁷ S/m, CRC Handbook) and open 3D strut geometry.'
    ),
    anodeRole: {
      availability: 'supported',
      catalogId: 'nickel-foam',
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Rigid metallic scaffold/collector (incompressible); typically carbon-coated for sustained biofilm stability.',
      limitationDisclosure:
        'Bare Ni biocompatibility varies with electrolyte chemistry; anodic kinetics are illustrative.',
    },
    cathodeRole: {
      availability: 'supported',
      catalogId: 'bare-nickel-foam',
      supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Bare metallic Ni foam cathode (requires hydrophobic GDL backing in Air-Cathode; submerged in H-Cell).',
      limitationDisclosure:
        'Modest neutral-pH bare-metal ORR (illustrative; L_cat = null); prone to oxide passivation, biofouling, and Ni²⁺ leaching under acidic/corrosive drift.',
    },
  },
  {
    id: 'copper',
    name: 'Copper',
    family: 'metal_solid',
    isStandardLibraryMaterial: true,
    physical: physicalFromCathode(
      'copper-cathode',
      'Solid bare metallic copper plate / mesh (impermeable solid)',
      'Highest metallic conductivity (σ_solid = 5.96×10⁷ S/m, IACS); leaches cytotoxic Cu²⁺ ions in aqueous bio-media.',
      'planar'
    ),
    anodeRole: {
      availability: 'unsupported',
      catalogId: null,
      supportedTopologies: [],
      provenanceBadge: 'unsupported',
      recommendedAssemblyNote: 'Not permitted as a biological MFC anode.',
      limitationDisclosure:
        'Copper is excluded as a standard anode: Cu²⁺ ion leaching is cytotoxic to exoelectrogenic biofilms and corrodes under anodic polarization.',
      unsupportedReason:
        'Cytotoxic to electroactive biofilms (Cu²⁺ leaching) and corrodes anodically; do not use as an MFC bio-anode.',
    },
    cathodeRole: {
      availability: 'topology_restricted',
      catalogId: 'copper-cathode',
      supportedTopologies: ['dual-chamber-hcell'],
      provenanceBadge: 'illustrative_reference',
      recommendedAssemblyNote:
        'Abiotic Dual-Chamber H-Cell cathode / metal-recovery collector ONLY (keep isolated from anolyte chamber).',
      limitationDisclosure:
        'Restricted from single-chamber Air-Cathode due to Cu²⁺ toxicity to shared-chamber biofilm and impermeable solid structure.',
      unsupportedReason:
        'Copper is restricted to separated abiotic Dual-Chamber H-Cell cathodes to avoid Cu²⁺ cytotoxicity in single-chamber cells.',
    },
  },
] as const;

const SPECIALTY_ANODE_ONLY_ENTRIES: readonly SharedElectrodeMaterialEntry[] = (
  [
    {
      id: 'cnt-mat',
      form: 'Carbon-nanotube mat on macro-support',
      cathodeReason: 'Anode bio-interface scaffold; no validated neutral-pH bare CNT cathode ORR baseline in catalog.',
    },
    {
      id: 'graphene-foam',
      form: '3D porous graphene foam scaffold',
      cathodeReason: 'Research-stage anode scaffold; cathode ORR depends strongly on heteroatom doping (create custom cathode if measured).',
    },
    {
      id: 'nickel-silicide-nanowire',
      form: 'NiSi nanowires grown on Ni foam',
      cathodeReason: 'Anode-specific nanowire architecture; neutral-pH cathode stability/ORR not parameterized.',
    },
    {
      id: 'mxene-tic',
      form: '2D Ti₃C₂Tₓ MXene conductive coating',
      cathodeReason: 'Rapidly oxidizes to insulating TiO₂ in O₂-rich catholytes/air — chemically unsuitable as an aerobic cathode.',
    },
    {
      id: 'pedot-pss',
      form: 'PEDOT:PSS polymer film on carbon cloth',
      cathodeReason: 'Anode polymer coating (primary citation unverified); not parameterized for neutral-pH ORR.',
    },
    {
      id: 'pani-cnt-sponge',
      form: 'PANI@CNT core-shell macroporous sponge',
      cathodeReason: 'Pore-matched anodic biofilm sponge (Small 2023); no verified bare cathode ORR parameterization.',
    },
    {
      id: 'pda-fe3o4-cf',
      form: 'Polydopamine + Fe₃O₄ coated carbon felt',
      cathodeReason: 'Biofilm-adhesion modified anode (Chemosphere 2024); select bare carbon felt or a coated ORR catalyst for cathode.',
    },
    {
      id: 'durian-shell-ppy',
      form: 'Pyrolyzed durian-shell + PPy on carbon felt',
      cathodeReason: 'Anode-studied biomass composite (Bioresour Technol 2025); no cathode ORR dataset in catalog.',
    },
    {
      id: 'iron-oxide',
      form: 'Fe₃O₄ magnetite nanoparticles on carbon',
      cathodeReason: 'Anodic EET mediator coating; select Fe–N–C or MnO₂ for catalyzed cathode ORR.',
    },
    {
      id: 'graphene-oxide',
      form: 'Reduced graphene oxide (rGO) coating on carbon',
      cathodeReason: 'Anode biofilm coating; cathode ORR depends strongly on reduction/doping state.',
    },
  ] as const
).map((item) => {
  const rec = getAnodeMaterial(item.id);
  return {
    id: rec.id,
    name: rec.name,
    family: 'coated_anode' as const,
    isStandardLibraryMaterial: false,
    physical: physicalFromAnode(rec.id, item.form, rec.notes),
    anodeRole: {
      availability: 'supported' as const,
      catalogId: rec.id,
      supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'] as const,
      provenanceBadge: 'illustrative_reference' as const,
      recommendedAssemblyNote: 'Specialty/modified anode profile from built-in catalog.',
      limitationDisclosure: rec.warnings[0] ?? 'Illustrative L1/L2 kinetic parameters.',
    },
    cathodeRole: {
      availability: 'unsupported' as const,
      catalogId: null,
      supportedTopologies: [] as const,
      provenanceBadge: 'unsupported' as const,
      recommendedAssemblyNote:
        'Not offered as a built-in cathode; use a bare carbon support, a dedicated ORR catalyst, or enter measured lab data in custom cathode mode.',
      limitationDisclosure: item.cathodeReason,
      unsupportedReason: item.cathodeReason,
    },
  };
});

const CATALYST_AND_BIOCATHODE_ONLY_ENTRIES: readonly SharedElectrodeMaterialEntry[] = (
  [
    'pt-c',
    'mno2',
    'fe-n-c',
    'cobalt-oxide',
    'biocathode',
    'fepc-black-pearl',
    'fe-mn-aapyr',
    'mn-n-sludge-carbon',
  ] as const
).map((catId) => {
  const rec = getCathodeMaterial(catId);
  const isBio = rec.chemistryClass === 'biocathode';
  const anodeReason = isBio
    ? 'Aerobic electrotrophic biocathode biofilm — cathode role only.'
    : 'Dedicated ORR catalyst coating formulation — cathode role only (select the underlying carbon cloth/felt/mesh base material for the anode).';
  return {
    id: rec.id,
    name: rec.name,
    family: isBio ? ('biocathode' as const) : ('catalyst_coated_cathode' as const),
    isStandardLibraryMaterial: false,
    physical: physicalFromCathode(
      rec.id,
      rec.formulationName,
      rec.notes,
      isBio ? 'biocathode' : 'coated_catalyst'
    ),
    anodeRole: {
      availability: 'unsupported' as const,
      catalogId: null,
      supportedTopologies: [] as const,
      provenanceBadge: 'unsupported' as const,
      recommendedAssemblyNote: 'Select a base electrode material (e.g. carbon felt, carbon cloth, graphite brush) for the anode.',
      limitationDisclosure: anodeReason,
      unsupportedReason: anodeReason,
    },
    cathodeRole: {
      availability: 'supported' as const,
      catalogId: rec.id,
      supportedTopologies: rec.supportedTopologies ?? (['air-cathode-mfc', 'dual-chamber-hcell'] as const),
      provenanceBadge:
        rec.referenceLoadingMgPerCm2.status === 'measured' || rec.ecsaM2PerG.status === 'literature_range'
          ? ('literature_backed' as const)
          : ('illustrative_reference' as const),
      recommendedAssemblyNote: isBio
        ? 'Biological aerobic cathode on porous carbon support (no abiotic metal catalyst loading).'
        : `Coated ORR catalyst formulation on ${rec.supportMaterial} (reference loading ${rec.referenceLoadingMgPerCm2.value ?? 'N/A'} mg/cm²).`,
      limitationDisclosure:
        rec.warnings[0] ?? 'Apparent neutral-pH ORR kinetics remain illustrative pending wet-lab calibration (#43).',
    },
  };
});

/**
 * Complete canonical shared electrode registry covering 100% of built-in anode & cathode IDs
 * without breaking any existing identifier, saved run, or preset.
 */
export const SHARED_ELECTRODE_MATERIALS: readonly SharedElectrodeMaterialEntry[] = [
  ...STANDARD_SHARED_ELECTRODE_MATERIALS,
  ...SPECIALTY_ANODE_ONLY_ENTRIES,
  ...CATALYST_AND_BIOCATHODE_ONLY_ENTRIES,
] as const;

const SHARED_BY_ID = new Map(SHARED_ELECTRODE_MATERIALS.map((e) => [e.id, e]));
const SHARED_BY_ANODE_ID = new Map<string, SharedElectrodeMaterialEntry>();
const SHARED_BY_CATHODE_ID = new Map<string, SharedElectrodeMaterialEntry>();

for (const entry of SHARED_ELECTRODE_MATERIALS) {
  if (entry.anodeRole.catalogId) {
    SHARED_BY_ANODE_ID.set(entry.anodeRole.catalogId, entry);
  }
  if (entry.cathodeRole.catalogId) {
    SHARED_BY_CATHODE_ID.set(entry.cathodeRole.catalogId, entry);
  }
}

export function getSharedElectrodeMaterial(sharedId: string): SharedElectrodeMaterialEntry | null {
  return SHARED_BY_ID.get(sharedId) ?? null;
}

export function findSharedMaterialByRoleCatalogId(
  role: ElectrodeRole,
  catalogId: string
): SharedElectrodeMaterialEntry | null {
  return (role === 'anode' ? SHARED_BY_ANODE_ID.get(catalogId) : SHARED_BY_CATHODE_ID.get(catalogId)) ?? null;
}

export interface RoleCompatibilityAssessment {
  readonly sharedMaterialId: string;
  readonly sharedMaterialName: string;
  readonly role: ElectrodeRole;
  readonly topology: SharedMaterialTopology;
  readonly selectable: boolean;
  readonly availability: RoleAvailabilityStatus;
  readonly catalogId: string | null;
  readonly provenanceBadge: RoleProvenanceBadge;
  readonly notice: string;
  readonly reason: string | null;
}

/**
 * Evaluates whether a shared material is physically selectable for `(role, topology)`,
 * surfacing explicit topology caveats or incompatibility reasons (e.g. Copper anode,
 * bare graphite plate in Air-Cathode, bare carbon felt GDL requirement in Air-Cathode).
 */
export function getRoleCompatibilityAssessment(
  sharedId: string,
  role: ElectrodeRole,
  topology: SharedMaterialTopology
): RoleCompatibilityAssessment | null {
  const entry = SHARED_BY_ID.get(sharedId);
  if (!entry) return null;
  const binding = role === 'anode' ? entry.anodeRole : entry.cathodeRole;

  if (binding.availability === 'unsupported' || !binding.catalogId) {
    return {
      sharedMaterialId: entry.id,
      sharedMaterialName: entry.name,
      role,
      topology,
      selectable: false,
      availability: 'unsupported',
      catalogId: null,
      provenanceBadge: 'unsupported',
      notice: binding.limitationDisclosure,
      reason: binding.unsupportedReason ?? binding.limitationDisclosure,
    };
  }

  const topologySupported = binding.supportedTopologies.includes(topology);
  const cathodeSupport =
    role === 'cathode' ? getCathodeTopologySupport(binding.catalogId, topology) : null;

  if (!topologySupported || (cathodeSupport && !cathodeSupport.supported)) {
    return {
      sharedMaterialId: entry.id,
      sharedMaterialName: entry.name,
      role,
      topology,
      selectable: false,
      availability: 'topology_restricted',
      catalogId: binding.catalogId,
      provenanceBadge: binding.provenanceBadge,
      notice: cathodeSupport?.caveat ?? binding.limitationDisclosure,
      reason:
        binding.unsupportedReason ??
        cathodeSupport?.caveat ??
        `Not physically supported as a ${role} in ${topology}.`,
    };
  }

  return {
    sharedMaterialId: entry.id,
    sharedMaterialName: entry.name,
    role,
    topology,
    selectable: true,
    availability: binding.availability,
    catalogId: binding.catalogId,
    provenanceBadge: binding.provenanceBadge,
    notice: cathodeSupport?.caveat ?? binding.recommendedAssemblyNote,
    reason: null,
  };
}

export interface SelectableRoleMaterialOption {
  readonly sharedMaterialId: string;
  readonly catalogId: string;
  readonly name: string;
  readonly isStandardLibraryMaterial: boolean;
  readonly family: SharedMaterialFamily;
  readonly provenanceBadge: Exclude<RoleProvenanceBadge, 'unsupported'>;
  readonly notice: string;
  readonly isBareElectrode: boolean;
}

/**
 * Lists ready-to-use selectable built-in materials for a given `(role, topology)` without
 * requiring any advanced ORR/ASR manual entry (#61).
 */
export function getSelectableRoleMaterials(
  role: ElectrodeRole,
  topology?: SharedMaterialTopology
): readonly SelectableRoleMaterialOption[] {
  const out: SelectableRoleMaterialOption[] = [];
  for (const entry of SHARED_ELECTRODE_MATERIALS) {
    const binding = role === 'anode' ? entry.anodeRole : entry.cathodeRole;
    if (binding.availability === 'unsupported' || !binding.catalogId) continue;
    if (topology && !binding.supportedTopologies.includes(topology)) continue;
    if (binding.provenanceBadge === 'unsupported') continue;

    const record: AnodeMaterialRecord | CathodeCatalystFormulationRecord =
      role === 'anode' ? getAnodeMaterial(binding.catalogId) : getCathodeMaterial(binding.catalogId);
    const cathodeCaveat =
      role === 'cathode' && topology
        ? getCathodeTopologySupport(binding.catalogId, topology).caveat
        : null;
    const isBare =
      role === 'anode'
        ? entry.family !== 'coated_anode'
        : Boolean((record as CathodeCatalystFormulationRecord).isBareElectrode);

    out.push({
      sharedMaterialId: entry.id,
      catalogId: binding.catalogId,
      name: record.name,
      isStandardLibraryMaterial: entry.isStandardLibraryMaterial,
      family: entry.family,
      provenanceBadge: binding.provenanceBadge,
      notice: cathodeCaveat ?? binding.recommendedAssemblyNote,
      isBareElectrode: isBare,
    });
  }
  return out;
}

/**
 * Runtime integrity audit verifying 100% coverage & zero dangling IDs between
 * `SHARED_ELECTRODE_MATERIALS`, `ANODE_MATERIALS`, and `CATHODE_CATALYST_FORMULATIONS`.
 */
export function verifySharedMaterialRegistryIntegrity(): readonly string[] {
  const errors: string[] = [];
  const seenSharedIds = new Set<string>();
  const mappedAnodeIds = new Set<string>();
  const mappedCathodeIds = new Set<string>();

  for (const entry of SHARED_ELECTRODE_MATERIALS) {
    if (seenSharedIds.has(entry.id)) {
      errors.push(`Duplicate shared material ID "${entry.id}"`);
    }
    seenSharedIds.add(entry.id);

    if (entry.anodeRole.catalogId !== null) {
      if (!hasBuiltInAnodeMaterial(entry.anodeRole.catalogId)) {
        errors.push(`Shared "${entry.id}" references missing anode ID "${entry.anodeRole.catalogId}"`);
      }
      if (mappedAnodeIds.has(entry.anodeRole.catalogId)) {
        errors.push(`Duplicate anode mapping "${entry.anodeRole.catalogId}" in shared registry`);
      }
      mappedAnodeIds.add(entry.anodeRole.catalogId);
    }

    if (entry.cathodeRole.catalogId !== null) {
      if (!hasCathodeMaterial(entry.cathodeRole.catalogId)) {
        errors.push(`Shared "${entry.id}" references missing cathode ID "${entry.cathodeRole.catalogId}"`);
      }
      if (mappedCathodeIds.has(entry.cathodeRole.catalogId)) {
        errors.push(`Duplicate cathode mapping "${entry.cathodeRole.catalogId}" in shared registry`);
      }
      mappedCathodeIds.add(entry.cathodeRole.catalogId);
    }
  }

  for (const a of ANODE_MATERIALS) {
    if (!mappedAnodeIds.has(a.id)) {
      errors.push(`Built-in anode "${a.id}" is missing from SHARED_ELECTRODE_MATERIALS`);
    }
  }
  for (const c of CATHODE_CATALYST_FORMULATIONS) {
    if (!mappedCathodeIds.has(c.id)) {
      errors.push(`Built-in cathode "${c.id}" is missing from SHARED_ELECTRODE_MATERIALS`);
    }
  }

  return errors;
}
