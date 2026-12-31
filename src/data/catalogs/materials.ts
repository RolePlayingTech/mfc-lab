/**
 * Versioned Evidence-Backed Material, Catalyst, Surface Treatment, GDL & Separator Catalog
 *
 * Catalog Schema Version: 1.0.0 (GitHub Issue #3)
 *
 * Primary upstream data snapshot:
 * - Messai-io/MESS-Materials (data/electrode-catalog.snapshot.json)
 * - Pinned Commit: 98c71d689105f2c869d1dd2cbaf95deed54646f9
 * - License: CC-BY-4.0 (Copyright (c) 2025 MESSAI Community)
 * - Materials Project attribution (required upstream):
 *   Jain et al. (2013), APL Materials 1(1), 011002 (https://doi.org/10.1063/1.4812323)
 *
 * Scientific integrity notes (Issue #3 audit):
 * 1. Upstream `specificSurfaceArea` lacked units and mixed low-roughness solids (0.05–7)
 *    with N₂ micropore BET (100–1500 m²/g). It is stored exclusively as informational
 *    `betSpecificAreaM2PerG` (`BET_N2`) and is NEVER coupled into L1 kinetics or limiting current.
 * 2. Upstream `conductivity` was an uncalibrated non-SI index (e.g. copper = 2000 vs true
 *    5.96×10⁷ S/m). It is quarantined in notes; `effectivePorousConductivitySPerM` remains
 *    `unknown` (`null`) until compression- and direction-specified SI measurements are sourced.
 * 3. Upstream stored mutually inconsistent `transferCoefficientAlpha` and `tafelSlopeMvPerDecade`
 *    pairs; only `transferCoefficientAlpha` is stored as the kinetic slope knob, with explicit
 *    reconciliation notes comparing against `b(25°C) = ln(10)RT/(αF)` (`n_rds = 1`).
 * 4. Upstream `peakPowerDensityMWPerM2` records unlike-cell headline outputs and carries
 *    `contextOnly: true` — forbidden as a solver input.
 */

import {
  type CustomCathodeProfileDraft,
  type CustomCathodeProfileRevision,
  type CustomMembraneProfileDraft,
  type CustomMembraneProfileRevision,
  isCustomCathodeId,
  isCustomMembraneId,
  toCatalogProvenancedQty,
  validateCustomCathodeProfile,
  validateCustomMembraneProfile,
} from './customComponents.ts';
import {
  CUSTOM_ANODE_SOLVER_PARAM_KEYS,
  CUSTOM_ANODE_THICKNESS_MAX_M,
  CUSTOM_ANODE_THICKNESS_MIN_M,
  type CustomAnodeProfileDraft,
  type CustomAnodeProfileRevision,
  type CustomAnodeQuantity,
  type CustomAnodeSolverParamKey,
  type CustomAnodeThicknessBasis,
  type CustomInheritedParameterDisclosure,
  isCustomAnodeId,
  makeCustomQuantity,
  makeCustomUnknownQuantity,
  mapCustomStatusToCatalogStatus,
  validateCustomAnodeProfile,
} from './customMaterials.ts';
import {
  CATALOG_SCHEMA_VERSION,
  deriveTafelSlopeMvPerDecade,
  type ProvenancedQuantity,
  type QuantityPhysicalBasis,
  unknownQuantity,
  UPSTREAM_PROVENANCE,
  type ValueProvenanceStatus,
} from './provenance.ts';

export { CATALOG_SCHEMA_VERSION };

const MESS_MATERIALS_SRC = `${UPSTREAM_PROVENANCE.messMaterials.repo} @ ${UPSTREAM_PROVENANCE.messMaterials.commit.slice(0, 8)}`;
const MESS_MATERIALS_LIC = UPSTREAM_PROVENANCE.messMaterials.license;

export type AnodeStructureClass =
  | 'planar'
  | 'cloth'
  | 'felt'
  | 'paper'
  | 'brush'
  | 'granular'
  | 'foam'
  | 'coated';

export interface AnodeMaterialRecord {
  readonly id: string;
  readonly name: string;
  readonly structureClass: AnodeStructureClass;
  /** Informational N₂ BET specific surface area [m²/g] — NEVER used in solver! */
  readonly betSpecificAreaM2PerG: ProvenancedQuantity<'m²/g'>;
  /** Macro/mesoporous biofilm-accessible surface ratio A_bio_access / A_proj [1] used by L1. */
  readonly bioAccessibleAreaFactor: ProvenancedQuantity<'1'>;
  /** Volumetric internal electrode area a_s [m²/m³ electrode] for future L2 porous-anode solver. */
  readonly volumetricSurfaceAreaM2PerM3: ProvenancedQuantity<'m²/m³'>;
  /** Open pore volume fraction ε [1]; unknown unless backed by cited measurement/spec. */
  readonly porosity: ProvenancedQuantity<'1'>;
  /** Intrinsic bulk solid electronic conductivity σ_solid [S/m]; unknown when unverified. */
  readonly bulkSolidConductivitySPerM: ProvenancedQuantity<'S/m'>;
  /** Effective porous electrode electronic conductivity σ_eff [S/m]; unknown pending directional data. */
  readonly effectivePorousConductivitySPerM: ProvenancedQuantity<'S/m'>;
  /** Water contact angle [deg] describing surface wetting/hydrophilicity; unknown unless measured. */
  readonly wettingContactAngleDeg: ProvenancedQuantity<'deg'>;
  /** Standardized biocompatibility metric [1]; unknown unless quantified by primary study. */
  readonly biocompatibility: ProvenancedQuantity<'1'>;
  /** Standardized biofilm attachment affinity [1]; unknown unless quantified by primary study. */
  readonly attachmentAffinity: ProvenancedQuantity<'1'>;
  /** Projected-area substrate + contact area-specific resistance ASR [Ω·m²]. */
  readonly areaSpecificResistanceOhmM2: ProvenancedQuantity<'Ω·m²'>;
  /** Apparent projected-area anodic exchange current density i_0,a [A/m²] at 25 °C, pH 7. */
  readonly exchangeCurrentDensityApm2: ProvenancedQuantity<'A/m²'>;
  /** Apparent anodic transfer coefficient α_a [1] (active asymmetric n_rds = 1 Butler-Volmer in L1 & L2). */
  readonly transferCoefficientAlpha: ProvenancedQuantity<'1'>;
  /** Reference material cost estimate [USD/m²]. */
  readonly costPerSquareMeterUsd: ProvenancedQuantity<'USD/m²'>;
  /** Context-only published peak power from unlike cell setups [mW/m²]; FORBIDDEN in solver. */
  readonly reportedPeakPowerContextMWPerM2: ProvenancedQuantity<'mW/m²'>;
  readonly color: string;
  readonly notes: string;
  readonly reference: string;
  readonly license: string;
  readonly warnings: readonly string[];
}

export interface AnodeSurfaceTreatmentRecord {
  readonly id: string;
  readonly name: string;
  readonly scope: 'anode' | 'both';
  readonly effect: string;
  /** Multiplicative adjustment to biofilm-accessible macro/mesoporous surface area [1]. */
  readonly accessibleAreaMultiplier: ProvenancedQuantity<'1'>;
  /** Multiplicative adjustment to anode ASR (<= 1 improves contact/electronic conduction) [1]. */
  readonly resistanceFactor: ProvenancedQuantity<'1'>;
  /** Illustrative adjustment to biofilm attachment / biological compatibility [1]. */
  readonly attachmentBiocompatFactor: ProvenancedQuantity<'1'>;
  readonly reference: string;
  readonly license: string;
}

export interface CathodeLayerTreatmentRecord {
  readonly id: string;
  readonly name: string;
  readonly scope: 'cathode';
  readonly effect: string;
  readonly accessibleAreaMultiplier: ProvenancedQuantity<'1'>;
  readonly resistanceFactor: ProvenancedQuantity<'1'>;
  readonly attachmentBiocompatFactor: ProvenancedQuantity<'1'>;
  readonly reference: string;
  readonly license: string;
  readonly deferredNote: string;
}

export type SurfaceTreatmentRecord = AnodeSurfaceTreatmentRecord | CathodeLayerTreatmentRecord;

export type CathodeChemistryClass =
  | 'pgm'
  | 'metal_oxide'
  | 'm_n_c'
  | 'carbon'
  | 'biocathode'
  | 'bare_metal';

export interface CathodeCatalystFormulationRecord {
  readonly id: string;
  readonly name: string;
  readonly formulationName: string;
  readonly chemistryClass: CathodeChemistryClass;
  readonly supportMaterial: string;
  readonly preparationMethod: string;
  readonly orrElectronPathway: 2 | 4 | 'mixed_2_4' | 'unknown';
  /** True when monolithic/uncoated bare electrode (zero deposited catalyst loading). */
  readonly isBareElectrode?: boolean;
  /** Canonical ID in `SHARED_ELECTRODE_MATERIALS` bridging base physical identity across roles (#61). */
  readonly sharedMaterialId?: string;
  /** Topologies where this cathode electrode/assembly is physically supported (#61). */
  readonly supportedTopologies?: readonly ('air-cathode-mfc' | 'dual-chamber-hcell')[];
  /** Topology-specific assembly/wetting/structural caveats (e.g. bare felt in Air-Cathode). */
  readonly topologyCaveats?: Readonly<
    Partial<Record<'air-cathode-mfc' | 'dual-chamber-hcell', string>>
  >;
  /** Reference catalyst loading L_ref [mg/cm²] (`null`/`unknown` for monolithic bare electrodes). */
  readonly referenceLoadingMgPerCm2: ProvenancedQuantity<'mg/cm²'>;
  /** Valid loading range [min, max] in mg/cm² where experimental evidence exists (`null` if unavailable). */
  readonly validLoadingRangeMgPerCm2: readonly [number, number] | null;
  /** Loading utilization half-saturation L_half [mg/cm²] (Issue #5 loading model; unknown if unmeasured). */
  readonly utilizationHalfLoadingMgPerCm2: ProvenancedQuantity<'mg/cm²'>;
  /** Electrochemically active surface area ECSA [m²/g_cat]; NEVER derived from BET! */
  readonly ecsaM2PerG: ProvenancedQuantity<'m²/g_cat'>;
  /** Informational N₂ BET surface area [m²/g] — NEVER used in solver! */
  readonly betSpecificAreaM2PerG: ProvenancedQuantity<'m²/g'>;
  /** Apparent projected-area ORR exchange current density i_0,c [A/m²] at L_ref, pH 7, 25 °C. */
  readonly exchangeCurrentDensityApm2: ProvenancedQuantity<'A/m²'>;
  /** Apparent cathodic transfer coefficient α_c [1] (n_rds = 1); Tafel slope derived via ln(10)RT/(α_c F). */
  readonly transferCoefficientAlpha: ProvenancedQuantity<'1'>;
  /** Projected-area catalyst-layer resistance ASR [Ω·m²]. */
  readonly areaSpecificResistanceOhmM2: ProvenancedQuantity<'Ω·m²'>;
  /** Intrinsic bulk solid conductivity σ_solid [S/m]; unknown when unverified (upstream index quarantined). */
  readonly bulkSolidConductivitySPerM: ProvenancedQuantity<'S/m'>;
  /** Reference catalyst/cathode cost estimate [USD/m²]. */
  readonly costPerSquareMeterUsd: ProvenancedQuantity<'USD/m²'>;
  /** Context-only published peak power from unlike cell setups [mW/m²]; FORBIDDEN in solver. */
  readonly reportedPeakPowerContextMWPerM2: ProvenancedQuantity<'mW/m²'>;
  readonly color: string;
  readonly notes: string;
  readonly reference: string;
  readonly license: string;
  readonly warnings: readonly string[];
}

export type GdlArchitecture =
  | 'air-breathing-ptfe'
  | 'rolled-ac-mesh'
  | 'bare-cloth'
  | 'submerged-aqueous';

export interface GasDiffusionLayerRecord {
  readonly id: string;
  readonly name: string;
  readonly architecture: GdlArchitecture;
  readonly ptfeDiffusionLayers: number;
  readonly thicknessM: ProvenancedQuantity<'m'>;
  readonly porosity: ProvenancedQuantity<'1'>;
  readonly tortuosity: ProvenancedQuantity<'1'>;
  readonly defaultWaterSaturation: ProvenancedQuantity<'1'>;
  readonly catalystLiquidFilmM: ProvenancedQuantity<'m'>;
  /** Measured overall GDL oxygen mass-transfer coefficient k_O2 [m/s] (Cheng & Logan 2006). */
  readonly measuredOxygenTransferCoeffMPerS: ProvenancedQuantity<'m/s'>;
  readonly contactAsrOhmM2: ProvenancedQuantity<'Ω·m²'>;
  readonly notes: string;
  readonly reference: string;
  readonly license: string;
}

export interface CathodeAssemblyPreset {
  readonly id: string;
  readonly name: string;
  readonly topology: 'air-cathode-mfc' | 'dual-chamber-hcell';
  readonly catalystFormulationId: string;
  readonly catalystLoadingMgPerCm2: number | null;
  readonly gdlId: string;
  readonly status: ValueProvenanceStatus;
  readonly source: string;
  readonly license: string;
  readonly notes: string;
}

/**
 * Physical state in which a separator reference thickness is specified. Thickness scaling
 * uses only the ratio L / L_ref, so a user value must be entered on the SAME basis.
 */
export type MembraneThicknessState = 'dry_nominal' | 'as_supplied' | 'not_applicable';

/**
 * Separator thickness contract (Issue #23).
 *
 * `reference` is the thickness at which the catalogue ASR and O₂ transfer coefficient apply.
 * `scaling === null` means the thickness is displayed only (single commercial thickness or no
 * evidence for a thickness law) and MUST NOT be exposed as an adjustable control.
 *
 * When `scaling` is present the solver uses, at fixed material state and temperature:
 *   ASR(L)   = ASR_ref · [φ + (1 − φ) · L / L_ref]     (bulk ionic path ∝ L, fixed part φ)
 *   k_O2(L)  = k_O2,ref · L_ref / L                     (dense/pore diffusion, k = D_eff / L)
 * φ (thicknessIndependentAsrFraction) is the share of the reference ASR that does not scale
 * with thickness (surface/skin or interfacial contribution). It never includes the separately
 * modelled electrolyte, GDL contact or wiring resistances, so nothing is counted twice.
 */
export interface MembraneThicknessSpec {
  readonly reference: ProvenancedQuantity<'m'>;
  readonly state: MembraneThicknessState;
  readonly scaling: null | {
    readonly adjustableRangeM: readonly [number, number];
    /** Evidence that defines the adjustable domain (never extrapolated beyond it). */
    readonly rangeBasis: string;
    readonly thicknessIndependentAsrFraction: ProvenancedQuantity<'1'>;
  };
}

/**
 * Electrolyte-filled porous ceramic / porous-wall separator transport specification (Issue #62).
 * Present ONLY on porous electrolyte-conducting separators (e.g. `ceramic-terracotta`), NEVER on
 * dense polymer ion-exchange membranes (`nafion-117`, `ultrex-cmi7000`) or `membraneless`.
 *
 * Pore conduction law (zero Arrhenius double-counting when σ_elec(T) already carries T-scaling):
 *   ASR_porous(L, σ_elec(T)) = L · τ / (ε · σ_elec(T))
 *   R_mem = ASR_porous / A_mem
 * At L = L_ref and σ_elec = σ_ref, `areaSpecificResistanceOhmM2.value === L_ref · τ / (ε · σ_ref)`.
 */
export interface PorousSeparatorTransportSpec {
  readonly ionicConductionMode: 'pore_electrolyte';
  readonly openPorosity: ProvenancedQuantity<'1'>;
  readonly tortuosity: ProvenancedQuantity<'1'>;
  readonly referenceElectrolyteConductivitySPerM: ProvenancedQuantity<'S/m'>;
  readonly applicabilityNote: string;
}

export interface MembraneMaterialRecord {
  readonly id: string;
  readonly name: string;
  readonly namePl: string;
  /** Separator ionic area-specific resistance at the reference thickness and 25 °C [Ω·m²]. */
  readonly areaSpecificResistanceOhmM2: ProvenancedQuantity<'Ω·m²'>;
  readonly oxygenCrossoverFactor: ProvenancedQuantity<'1'>;
  /** SI separator O₂ mass-transfer coefficient k_O2,mem at the reference thickness [m/s]. */
  readonly oxygenPermeabilityMPerS: ProvenancedQuantity<'m/s'>;
  readonly costPerSquareMeterUsd: ProvenancedQuantity<'USD/m²'>;
  /** Reference thickness, its physical basis and (where evidence supports it) a thickness law. */
  readonly thickness: MembraneThicknessSpec;
  /** Porous electrolyte-filled separator transport law (#62); omitted for dense IEMs & membraneless. */
  readonly porousTransport?: PorousSeparatorTransportSpec;
  readonly color: string;
  readonly reference: string;
  readonly license: string;
}

/** Back-compat type aliases for readability */
export type ElectrodeMaterialEntry = AnodeMaterialRecord;
export type SurfaceTreatmentEntry = SurfaceTreatmentRecord;
export type MembraneMaterialEntry = MembraneMaterialRecord;

interface RawAnodeInput {
  id: string;
  name: string;
  structureClass: AnodeStructureClass;
  rawBetM2PerG: number;
  betStatus: 'literature_range' | 'illustrative';
  betRange?: readonly [number, number];
  betNote: string;
  bioAccessFactor: number;
  bioAccessRange: readonly [number, number];
  bioAccessNote: string;
  volumetricArea?: {
    value: number;
    range: readonly [number, number];
    status: 'measured' | 'literature_range';
    conditions: string;
    method: string;
    source: string;
  };
  porosity?: {
    value: number;
    range?: readonly [number, number];
    status: 'measured' | 'literature_range';
    conditions: string;
    method: string;
    source: string;
  };
  bulkConductivity?: {
    value: number;
    range: readonly [number, number];
    conditions: string;
    source: string;
  };
  rawConductivityIndex: number;
  wettingNote?: string;
  biocompatNote?: string;
  attachmentNote?: string;
  asrOhmM2: number;
  i0Apm2: number;
  alpha: number;
  rawTafelMvDec: number;
  costUsdM2: number;
  peakPowerMWm2: number | null;
  color: string;
  notes: string;
  reference: string;
  warnings?: readonly string[];
}

function makeAnodeRecord(r: RawAnodeInput): AnodeMaterialRecord {
  const srcWithUpstream =
    r.reference === 'MESS-Materials (CC BY 4.0)'
      ? MESS_MATERIALS_SRC
      : `${r.reference}; ingested via ${MESS_MATERIALS_SRC}`;
  const impliedTafel = deriveTafelSlopeMvPerDecade(r.alpha, 298.15);
  const tafelNote =
    Math.abs(impliedTafel - r.rawTafelMvDec) > 3
      ? `Upstream MESS-Materials stored α=${r.alpha} (n_rds=1 implies ${impliedTafel.toFixed(1)} mV/dec at 25 °C) alongside inconsistent Tafel slope ${r.rawTafelMvDec} mV/dec. Only α is retained and actively evaluated by asymmetric n_rds=1 Butler-Volmer in L1 and L2 (reducing to symmetric sinh only when α = 0.5).`
      : `Active asymmetric n_rds=1 Butler-Volmer parameter in L1 and L2 (implies ${impliedTafel.toFixed(1)} mV/dec at 25 °C; reduces to symmetric sinh when α = 0.5).`;

  return {
    id: r.id,
    name: r.name,
    structureClass: r.structureClass,
    betSpecificAreaM2PerG: {
      value: r.rawBetM2PerG,
      unit: 'm²/g',
      ...(r.betRange ? { range: r.betRange } : {}),
      basis: 'BET_N2',
      conditions: 'Dry solid / powder N₂ adsorption (77 K) or upstream unattributed snapshot figure',
      method: 'N₂ physisorption BET (upstream MESS-Materials snapshot)',
      status: r.betStatus,
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: `${r.betNote} Informational microstructure only — NEVER used by L1 kinetics or limiting current.`,
    },
    bioAccessibleAreaFactor: {
      value: r.bioAccessFactor,
      unit: '1',
      range: r.bioAccessRange,
      basis: 'bio_accessible_ratio',
      conditions: 'Projected-area normalized macro/mesopore access (> 5 µm) for developed anodic biofilm',
      method: 'Reduced-order L1 structural estimate (replaces broken √BET coupling; pending L2 Issue #4)',
      status: 'illustrative',
      source: `MFC Lab Issue #3 P1 blueprint (Logan et al. 2007; Ahn & Logan 2013 context; ${MESS_MATERIALS_SRC})`,
      license: 'CC-BY-4.0',
      note: r.bioAccessNote,
    },
    volumetricSurfaceAreaM2PerM3: r.volumetricArea
      ? {
          value: r.volumetricArea.value,
          unit: 'm²/m³',
          range: r.volumetricArea.range,
          basis: 'volumetric_electrode',
          conditions: r.volumetricArea.conditions,
          method: r.volumetricArea.method,
          status: r.volumetricArea.status,
          source: r.volumetricArea.source,
          license: 'literature',
          note: 'Bulk electrode volumetric area a_s prepared for L2 1D porous-anode modeling (Issue #4).',
        }
      : unknownQuantity({
          unit: 'm²/m³',
          basis: 'volumetric_electrode',
          conditions: 'Uncompressed bulk electrode volume (thickness- and packing-dependent)',
          method: 'Not reported in upstream MESS-Materials snapshot',
          source: srcWithUpstream,
          license: MESS_MATERIALS_LIC,
          note: 'Unknown until primary volumetric area measurement is sourced (Issue #4 L2).',
        }),
    porosity: r.porosity
      ? {
          value: r.porosity.value,
          unit: '1',
          ...(r.porosity.range ? { range: r.porosity.range } : {}),
          basis: 'porous_void_fraction',
          conditions: r.porosity.conditions,
          method: r.porosity.method,
          status: r.porosity.status,
          source: r.porosity.source,
          license: 'literature',
        }
      : unknownQuantity({
          unit: '1',
          basis: 'porous_void_fraction',
          conditions: 'Dry / wet compression-dependent open void fraction',
          method: 'Not reported in upstream MESS-Materials snapshot',
          source: srcWithUpstream,
          license: MESS_MATERIALS_LIC,
          note: 'Porosity varies with fiber density, synthesis, and compression; left unknown without primary source.',
        }),
    bulkSolidConductivitySPerM: r.bulkConductivity
      ? {
          value: r.bulkConductivity.value,
          unit: 'S/m',
          range: r.bulkConductivity.range,
          basis: 'bulk_solid',
          conditions: r.bulkConductivity.conditions,
          method: 'Standard dense solid electrical resistivity tables',
          status: 'literature_range',
          source: r.bulkConductivity.source,
          license: 'literature',
          note: `Intrinsic dense solid value (distinct from porous-electrode σ_eff). Upstream MESS-Materials non-SI conductivity index (${r.rawConductivityIndex}) quarantined.`,
        }
      : unknownQuantity({
          unit: 'S/m',
          basis: 'bulk_solid',
          conditions: 'Room temperature (298.15 K), dense solid matrix',
          method: 'Upstream MESS-Materials non-SI index quarantined',
          source: srcWithUpstream,
          license: MESS_MATERIALS_LIC,
          note: `Upstream MESS-Materials stored an uncalibrated non-SI conductivity index (${r.rawConductivityIndex}) without verified S/m units; quarantined as unknown.`,
        }),
    effectivePorousConductivitySPerM: unknownQuantity({
      unit: 'S/m',
      basis: 'effective_porous_wet',
      conditions: 'Through-plane / in-plane wet porous matrix under defined compression',
      method: 'Directional porous conductivity not reported in upstream catalog',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: 'L1 computes electrode ohmic loss strictly from projected-area ASR; directional σ_eff awaits L2 (Issue #4).',
    }),
    wettingContactAngleDeg: unknownQuantity({
      unit: 'deg',
      basis: 'surface_wetting',
      conditions: 'Sessile-drop water contact angle in neutral aqueous electrolyte',
      method: 'Contact angle not reported in upstream MESS-Materials snapshot',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note:
        r.wettingNote ??
        'Quantitative water contact angle not reported; left unknown rather than inferred from material name.',
    }),
    biocompatibility: unknownQuantity({
      unit: '1',
      basis: 'bio_interface',
      conditions: 'Standardized anodic biofilm viability assay in neutral wastewater/PBS',
      method: 'No universal quantitative biocompatibility index available',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note:
        r.biocompatNote ??
        'No standardized quantitative metric in upstream snapshot; biocompatibility depends on inoculum and surface chemistry.',
    }),
    attachmentAffinity: unknownQuantity({
      unit: '1',
      basis: 'bio_interface',
      conditions: 'Initial electrogen adhesion under defined shear and surface potential',
      method: 'No universal quantitative attachment affinity available',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note:
        r.attachmentNote ??
        'Biofilm colonization depends on inoculum, surface functional groups, and hydrodynamics; left unknown without primary data.',
    }),
    areaSpecificResistanceOhmM2: {
      value: r.asrOhmM2,
      unit: 'Ω·m²',
      basis: 'projected_area',
      conditions: 'Projected-area lumped electrode + collector contact ASR proxy in L1',
      method: 'SI unit conversion (Ω·cm² × 10⁻⁴) from upstream MESS-Materials snapshot',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
    },
    exchangeCurrentDensityApm2: {
      value: r.i0Apm2,
      unit: 'A/m²',
      basis: 'projected_area',
      conditions: 'Apparent bio-anode kinetic proxy at 298.15 K, pH 7 (projected area basis)',
      method: 'SI unit conversion (A/cm² × 10⁴) from upstream MESS-Materials snapshot',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: 'Reduced-order L1 proxy — not calibrated against a specific biofilm/wastewater dataset.',
    },
    transferCoefficientAlpha: {
      value: r.alpha,
      unit: '1',
      basis: 'kinetic_apparent',
      conditions: 'Apparent anodic charge-transfer coefficient (n_rds = 1 convention)',
      method: 'Upstream MESS-Materials snapshot',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: tafelNote,
    },
    costPerSquareMeterUsd: {
      value: r.costUsdM2,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Order-of-magnitude lab/commercial reference cost per projected m²',
      method: 'Upstream MESS-Materials estimate',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
    },
    reportedPeakPowerContextMWPerM2:
      r.peakPowerMWm2 !== null
        ? {
            value: r.peakPowerMWm2,
            unit: 'mW/m²',
            basis: 'context_only_unlike_cells',
            conditions: 'Cell-specific literature headline (unlike reactors, cathodes, inocula, and feeds)',
            method: 'Literature headline report via MESS-Materials',
            status: 'literature_range',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            contextOnly: true,
            note: 'Context only — published peak power depends on the whole cell (cathode, spacing, feed) and is NEVER an intrinsic anode property or solver input.',
          }
        : unknownQuantity({
            unit: 'mW/m²',
            basis: 'context_only_unlike_cells',
            conditions: 'Cell-specific literature headline',
            method: 'Not listed in upstream MESS-Materials snapshot',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            contextOnly: true,
            note: 'Context-only field (never used as a solver input).',
          }),
    color: r.color,
    notes: r.notes,
    reference: r.reference,
    license: MESS_MATERIALS_LIC,
    warnings: r.warnings ?? [],
  };
}

export const ANODE_MATERIALS: readonly AnodeMaterialRecord[] = [
  makeAnodeRecord({
    id: 'carbon-cloth',
    name: 'Carbon cloth',
    structureClass: 'cloth',
    rawBetM2PerG: 2,
    betStatus: 'illustrative',
    betNote: 'Woven carbon fibers have low dry N₂ BET compared with activated carbons.',
    bioAccessFactor: 2.0,
    bioAccessRange: [1.5, 2.8],
    bioAccessNote: 'Woven yarn bundles provide moderate macro-accessible external fiber area.',
    rawConductivityIndex: 50,
    asrOhmM2: 0.0005,
    i0Apm2: 0.0008,
    alpha: 0.5,
    rawTafelMvDec: 120,
    costUsdM2: 50,
    peakPowerMWm2: 470,
    color: '#2a2520',
    notes:
      'Woven carbon fibre fabric — workhorse anode. Flexible, easy to cut, accepts most surface treatments. Default starting point for new MES studies.',
    reference: 'Logan 2008 (Microbial Fuel Cells)',
  }),
  makeAnodeRecord({
    id: 'graphite-brush',
    name: 'Graphite brush',
    structureClass: 'brush',
    rawBetM2PerG: 7,
    betStatus: 'illustrative',
    betNote: 'Low dry BET per gram despite very high open macro-fiber area accessible to bacteria.',
    bioAccessFactor: 6.0,
    bioAccessRange: [4.0, 8.0],
    bioAccessNote:
      'Open 3D twisted fiber geometry maximizes macro-accessible biofilm area without micropore clogging.',
    volumetricArea: {
      value: 7100,
      range: [4200, 9600],
      status: 'literature_range',
      conditions: '2.5 cm diameter × 2.5 cm length graphite fiber brush, uncompressed',
      method: 'Geometric fiber-diameter calculation (~7.2 µm fibers)',
      source: 'Logan et al., ES&T 2007, 41(9):3341-3346 (10.1021/es062644y)',
    },
    porosity: {
      value: 0.95,
      range: [0.95, 0.98],
      status: 'literature_range',
      conditions: 'Uncompressed graphite fiber brush in cylindrical reactor',
      method: 'Fiber-volume geometric fraction',
      source: 'Logan et al., ES&T 2007, 41(9):3341-3346 (10.1021/es062644y)',
    },
    rawConductivityIndex: 100,
    asrOhmM2: 0.0004,
    i0Apm2: 0.0012,
    alpha: 0.5,
    rawTafelMvDec: 110,
    costUsdM2: 200,
    peakPowerMWm2: 2400,
    color: '#2d2d2d',
    notes:
      'Graphite fibres twisted around a Ti core. Maximises biofilm-accessible surface in a small footprint. Standard choice for high-power membraneless reactors.',
    reference: 'Logan et al., ES&T 2007 (10.1021/es062644y)',
  }),
  makeAnodeRecord({
    id: 'carbon-felt',
    name: 'Carbon felt',
    structureClass: 'felt',
    rawBetM2PerG: 0.5,
    betStatus: 'illustrative',
    betNote: 'Non-woven carbon fibers exhibit low N₂ BET but large open macropores (~50–200 µm).',
    bioAccessFactor: 3.0,
    bioAccessRange: [2.0, 4.5],
    bioAccessNote: 'Open macroporous fiber mat supports 3D biofilm colonization beyond projected area.',
    porosity: {
      value: 0.98,
      range: [0.95, 0.99],
      status: 'literature_range',
      conditions: 'Uncompressed PAN-derived carbon felt (0.32–1.27 cm)',
      method: 'Gravimetric bulk vs fiber density',
      source: 'Ahn & Logan, Energy Fuels 2013, 27(1):271-276 (10.1021/ef3015553)',
    },
    rawConductivityIndex: 30,
    asrOhmM2: 0.0008,
    i0Apm2: 0.0006,
    alpha: 0.5,
    rawTafelMvDec: 130,
    costUsdM2: 30,
    peakPowerMWm2: 600,
    color: '#3a342e',
    notes:
      'Non-woven carbon mat. Higher porosity than cloth, lower conductivity. Common in flow-through reactors where mass transfer matters.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'carbon-foam',
    name: 'Carbon foam',
    structureClass: 'foam',
    rawBetM2PerG: 2.0,
    betStatus: 'illustrative',
    betNote: 'Open-cell carbon foam struts have low dry N₂ BET compared with activated carbons.',
    bioAccessFactor: 2.8,
    bioAccessRange: [2.0, 4.0],
    bioAccessNote: 'Open-cell 3D carbon foam macropores accommodate electroactive biofilm colonization.',
    porosity: {
      value: 0.9,
      range: [0.85, 0.95],
      status: 'literature_range',
      conditions: 'Uncompressed open-cell sp² carbon foam (Asensio et al. 2017 context)',
      method: 'Typical open-cell carbon foam void-fraction range',
      source: 'Asensio et al., J Electroanal Chem 2017, 785:235-240 (10.1016/j.jelechem.2016.12.045) context',
    },
    rawConductivityIndex: 60,
    asrOhmM2: 0.0006,
    i0Apm2: 0.0006,
    alpha: 0.5,
    rawTafelMvDec: 130,
    costUsdM2: 70,
    peakPowerMWm2: null,
    color: '#2f2c29',
    notes:
      'Open-cell sp² carbon foam scaffold evaluated as a low-cost 3D MFC electrode alongside carbon felt and cloth (Asensio et al. 2017). Kinetic parameters remain explicitly illustrative.',
    reference: 'Asensio et al., J Electroanal Chem 2017, 785:235-240 (10.1016/j.jelechem.2016.12.045)',
  }),
  makeAnodeRecord({
    id: 'gac',
    name: 'Granular activated carbon (GAC)',
    structureClass: 'granular',
    rawBetM2PerG: 1000,
    betStatus: 'literature_range',
    betRange: [600, 1400],
    betNote: 'Dominated by <2 nm N₂ micropores that ~1 µm exoelectrogens cannot enter.',
    bioAccessFactor: 3.5,
    bioAccessRange: [2.5, 5.0],
    bioAccessNote:
      'Only exterior granule surfaces and macropores are biofilm-accessible; microporous BET is excluded.',
    rawConductivityIndex: 5,
    asrOhmM2: 0.0012,
    i0Apm2: 0.0015,
    alpha: 0.5,
    rawTafelMvDec: 130,
    costUsdM2: 20,
    peakPowerMWm2: null,
    color: '#1a1a1a',
    notes:
      'Packed bed of carbon granules — extreme N₂ BET micropore area (mostly inaccessible to bacteria) and substantial exterior bed area. Common in upflow / fluidised-bed reactors.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'carbon-paper',
    name: 'Carbon paper (Toray)',
    structureClass: 'paper',
    rawBetM2PerG: 1,
    betStatus: 'illustrative',
    betNote: 'Thin, low-BET fuel-cell carbon-fiber sheet.',
    bioAccessFactor: 1.3,
    bioAccessRange: [1.1, 1.6],
    bioAccessNote: 'Thin, relatively smooth fiber sheet with limited internal biofilm depth.',
    porosity: {
      value: 0.78,
      range: [0.75, 0.8],
      status: 'literature_range',
      conditions: 'Dry uncompressed Toray TGP-H carbon paper (~190–370 µm)',
      method: 'Manufacturer porosity specification (Toray TGP-H)',
      source: 'Toray Carbon Paper TGP-H datasheet (standard MFC benchmark sheet)',
    },
    rawConductivityIndex: 80,
    asrOhmM2: 0.0004,
    i0Apm2: 0.0007,
    alpha: 0.5,
    rawTafelMvDec: 120,
    costUsdM2: 400,
    peakPowerMWm2: null,
    color: '#2c2c2c',
    notes:
      'Smooth carbon-fibre paper used in fuel-cell GDLs. Lower BET area than cloth but very repeatable for benchmarking.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'graphite-plate',
    name: 'Graphite plate',
    structureClass: 'planar',
    rawBetM2PerG: 0.05,
    betStatus: 'illustrative',
    betNote: 'Dense flat solid with negligible internal porosity.',
    bioAccessFactor: 1.0,
    bioAccessRange: [1.0, 1.1],
    bioAccessNote: 'Planar geometry: biofilm-accessible area equals projected geometric area.',
    porosity: {
      value: 0,
      status: 'measured',
      conditions: 'Impermeable dense graphite block',
      method: 'Non-porous planar geometry',
      source: 'Dense isotropic graphite plate definition',
    },
    bulkConductivity: {
      value: 1e5,
      range: [5e4, 2e5],
      conditions: 'Polycrystalline dense graphite at 298 K',
      source: 'Standard polycrystalline graphite resistivity tables (5–20 µΩ·m)',
    },
    rawConductivityIndex: 200,
    asrOhmM2: 0.0002,
    i0Apm2: 0.0005,
    alpha: 0.5,
    rawTafelMvDec: 130,
    costUsdM2: 80,
    peakPowerMWm2: null,
    color: '#4a4a4a',
    notes:
      'Flat graphite block. Lowest area, but excellent for impedance studies and reproducible electrochemistry.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'stainless-mesh',
    name: 'Stainless steel mesh',
    structureClass: 'cloth',
    rawBetM2PerG: 0.1,
    betStatus: 'illustrative',
    betNote: 'Smooth metallic wires with negligible micropore BET.',
    bioAccessFactor: 1.0,
    bioAccessRange: [0.8, 1.3],
    bioAccessNote: 'Open metallic wire mesh; projected-scale surface without carbon micro-texture.',
    porosity: {
      value: 0.75,
      range: [0.65, 0.85],
      status: 'literature_range',
      conditions: 'Woven AISI 304/316 stainless steel wire mesh screen (40–100 mesh)',
      method: 'Geometric wire-diameter and mesh-aperture open-volume fraction',
      source: 'Zhang et al., ES&T 2009 / standard woven stainless-steel mesh geometry',
    },
    bulkConductivity: {
      value: 1.35e6,
      range: [1.3e6, 1.45e6],
      conditions: 'AISI 304 / 316L bulk stainless steel at 298 K',
      source: 'ASM Metals Handbook (AISI 304/316L resistivity ~72–74 µΩ·cm)',
    },
    rawConductivityIndex: 1400,
    asrOhmM2: 0.00005,
    i0Apm2: 0.0004,
    alpha: 0.4,
    rawTafelMvDec: 140,
    costUsdM2: 60,
    peakPowerMWm2: null,
    color: '#9E9E9E',
    notes:
      'High conductivity, low BET. Useful as a current collector or scaffold; usually coated with carbon-based active layer.',
    reference: 'MESS-Materials (CC BY 4.0)',
    warnings: ['Avoid sulfide-rich anolytes — corrosion risk.'],
  }),
  makeAnodeRecord({
    id: 'cnt-mat',
    name: 'Carbon-nanotube mat',
    structureClass: 'coated',
    rawBetM2PerG: 250,
    betStatus: 'literature_range',
    betRange: [150, 400],
    betNote: 'High nanoscale BET area; inter-tube nanopores are far smaller than ~1 µm bacteria.',
    bioAccessFactor: 2.5,
    bioAccessRange: [1.8, 3.5],
    bioAccessNote: 'Nano-textured fiber surface increases outer contact area, not full N₂ BET.',
    rawConductivityIndex: 500,
    asrOhmM2: 0.00015,
    i0Apm2: 0.002,
    alpha: 0.5,
    rawTafelMvDec: 100,
    costUsdM2: 1200,
    peakPowerMWm2: null,
    color: '#0a0a0a',
    notes:
      'Vertically aligned or random CNT mats. High area + conductivity; best suited to small-volume reactors due to cost.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'graphene-foam',
    name: 'Graphene foam',
    structureClass: 'foam',
    rawBetM2PerG: 850,
    betStatus: 'literature_range',
    betRange: [400, 1200],
    betNote: 'High sheet-level BET; biofilm accesses only open macroporous foam struts.',
    bioAccessFactor: 3.2,
    bioAccessRange: [2.0, 4.8],
    bioAccessNote: '3D macroporous scaffold gives high biofilm access without equating it to N₂ BET.',
    rawConductivityIndex: 700,
    asrOhmM2: 0.0001,
    i0Apm2: 0.0025,
    alpha: 0.5,
    rawTafelMvDec: 90,
    costUsdM2: 3000,
    peakPowerMWm2: null,
    color: '#141210',
    notes:
      '3D porous graphene scaffold. Extreme conductivity + area; predominantly research-stage at lab scale.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'nickel-silicide-nanowire',
    name: 'NiSi nanowire on foam',
    structureClass: 'foam',
    rawBetM2PerG: 600,
    betStatus: 'illustrative',
    betNote: 'High nanostructure BET; only macroporous foam channels accommodate whole cells.',
    bioAccessFactor: 3.2,
    bioAccessRange: [2.0, 4.5],
    bioAccessNote: 'Open-cell foam backbone with nanowire surface texture.',
    rawConductivityIndex: 1200,
    asrOhmM2: 0.00005,
    i0Apm2: 0.003,
    alpha: 0.5,
    rawTafelMvDec: 80,
    costUsdM2: 2000,
    peakPowerMWm2: null,
    color: '#7c7c80',
    notes:
      'Vertically aligned nickel-silicide nanowires on Ni foam. Targets ultra-high current densities; basis of the nanowire MFC variant.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeAnodeRecord({
    id: 'mxene-tic',
    name: 'Ti₃C₂Tₓ MXene',
    structureClass: 'coated',
    rawBetM2PerG: 100,
    betStatus: 'illustrative',
    betNote: '2D flake BET depends strongly on delamination and stacking.',
    bioAccessFactor: 2.2,
    bioAccessRange: [1.5, 3.0],
    bioAccessNote: 'Coated conductive layer on macro-support; inter-flake galleries are sub-micron.',
    rawConductivityIndex: 6000,
    wettingNote:
      'Qualitatively hydrophilic due to -O/-OH/-F surface terminations (Naguib et al. 2014); standardized contact angle varies by synthesis and is left unknown.',
    asrOhmM2: 0.00003,
    i0Apm2: 0.002,
    alpha: 0.5,
    rawTafelMvDec: 100,
    costUsdM2: 1500,
    peakPowerMWm2: null,
    color: '#1c2840',
    notes:
      '2D Ti₃C₂Tₓ MXene flakes. Metallic conductivity + hydrophilic surface terminations — strong adhesion for exoelectrogens. Oxidation-sensitive: store deoxygenated.',
    reference: 'Naguib et al., Adv Mater 2014 (10.1002/adma.201304138)',
    warnings: ['Oxidises in O₂-rich water — keep anolyte deoxygenated for biofilm work.'],
  }),
  makeAnodeRecord({
    id: 'biochar',
    name: 'Biochar',
    structureClass: 'granular',
    rawBetM2PerG: 350,
    betStatus: 'literature_range',
    betRange: [100, 600],
    betNote:
      'Pyrolysis creates high micropore N₂ BET that is mostly inaccessible to ~1 µm exoelectrogens.',
    bioAccessFactor: 1.8,
    bioAccessRange: [1.2, 2.5],
    bioAccessNote:
      'Moderate macro-accessible exterior surface; micropore BET is explicitly excluded so biochar does not artificially invert graphite brush.',
    rawConductivityIndex: 2,
    asrOhmM2: 0.0025,
    i0Apm2: 0.0004,
    alpha: 0.5,
    rawTafelMvDec: 140,
    costUsdM2: 8,
    peakPowerMWm2: null,
    color: '#221a14',
    notes:
      'Pyrolised biomass — carbon-negative anode option. Lower conductivity than synthetic carbons but cheap and locally producible; ideal for distributed wastewater applications.',
    reference: 'Huggins et al., Bioresour Technol 2014, 157:114-119 (10.1016/j.biortech.2014.01.058)',
  }),
  makeAnodeRecord({
    id: 'pedot-pss',
    name: 'PEDOT:PSS',
    structureClass: 'coated',
    rawBetM2PerG: 3,
    betStatus: 'illustrative',
    betNote: 'Smooth conductive polymer film coated on a carbon-cloth collector.',
    bioAccessFactor: 1.6,
    bioAccessRange: [1.2, 2.2],
    bioAccessNote: 'Reflects underlying cloth support geometry.',
    rawConductivityIndex: 200,
    asrOhmM2: 0.0004,
    i0Apm2: 0.001,
    alpha: 0.5,
    rawTafelMvDec: 100,
    costUsdM2: 250,
    peakPowerMWm2: 178,
    color: '#0a1a2e',
    notes:
      'Conductive polymer (PEDOT:PSS) film coated on a carbon-cloth current collector. Soft, biocompatible, tunable redox window; lower BET than carbon scaffolds — pair with a porous substrate. Primary RSC citation unverified (upstream messai.io mirror only).',
    reference:
      'Zhao et al., RSC Adv 2017 (10.1039/C7RA12005B — unverified in primary RSC indexing; upstream messai.io mirror only)',
    warnings: [
      'Hydrolysis above 60 °C — stay below for long-term stability.',
      'Primary citation (10.1039/C7RA12005B) unverified in primary RSC indexing (upstream messai.io mirror only).',
    ],
  }),
  makeAnodeRecord({
    id: 'pani-cnt-sponge',
    name: 'PANI@CNT sponge',
    structureClass: 'foam',
    rawBetM2PerG: 320,
    betStatus: 'illustrative',
    betNote: 'Core-shell sponge BET includes meso/micropores beyond whole-cell access.',
    bioAccessFactor: 4.0,
    bioAccessRange: [2.5, 5.5],
    bioAccessNote: 'Macroporous sponge architecture supports substantial 3D biofilm colonization.',
    rawConductivityIndex: 800,
    asrOhmM2: 0.00018,
    i0Apm2: 0.0035,
    alpha: 0.5,
    rawTafelMvDec: 90,
    costUsdM2: 900,
    peakPowerMWm2: 7549,
    color: '#1c2030',
    notes:
      'Polyaniline shell on a CNT-sponge core via pore-matching core-shell assembly (Small 2023, 7549.4 ± 27.6 mW/m², CE 91.7% in pure Geobacter lab cell). Catalog kinetic and BET parameters remain explicitly illustrative.',
    reference:
      'Small 2023 — Pore-Matched Sponge for Microorganisms Pushes Electron Extraction Limit in Microbial Fuel Cells (10.1002/smll.202304754)',
  }),
  makeAnodeRecord({
    id: 'pda-fe3o4-cf',
    name: 'PDA-Fe₃O₄ / carbon felt',
    structureClass: 'felt',
    rawBetM2PerG: 35,
    betStatus: 'illustrative',
    betNote: 'Surface nanoparticle coating increases BET above bare felt without closing macropores.',
    bioAccessFactor: 3.2,
    bioAccessRange: [2.2, 4.5],
    bioAccessNote: 'Carbon-felt macropore backbone decorated with PDA-Fe₃O₄.',
    rawConductivityIndex: 60,
    wettingNote:
      'Polydopamine coating is reported to increase hydrophilicity (Zhang et al. 2024); exact contact angle left unknown.',
    asrOhmM2: 0.0004,
    i0Apm2: 0.002,
    alpha: 0.5,
    rawTafelMvDec: 110,
    costUsdM2: 90,
    peakPowerMWm2: 608,
    color: '#1a1f24',
    notes:
      'Polydopamine coating + Fe₃O₄ nanoparticles on carbon felt. PDA functional groups aid biofilm formation; magnetite reduces charge-transfer resistance in cited lab study.',
    reference: 'Zhang et al., Chemosphere 2024 (10.1016/j.chemosphere.2024.141764)',
  }),
  makeAnodeRecord({
    id: 'durian-shell-ppy',
    name: 'Durian-shell PPy / carbon felt',
    structureClass: 'felt',
    rawBetM2PerG: 480,
    betStatus: 'illustrative',
    betNote: 'High biomass-pyrolysis BET; only macroporous channels are accessible to bacteria.',
    bioAccessFactor: 2.4,
    bioAccessRange: [1.6, 3.2],
    bioAccessNote: 'Macroporous pyrolyzed biomass + polypyrrole on carbon felt.',
    rawConductivityIndex: 25,
    asrOhmM2: 0.0006,
    i0Apm2: 0.0016,
    alpha: 0.5,
    rawTafelMvDec: 105,
    costUsdM2: 18,
    peakPowerMWm2: 520,
    color: '#3a2820',
    notes:
      'Pyrolised durian-shell biomass with in-situ pyrrole polymerisation. Macroporous, nitrogen-rich, carbon-negative biomass route.',
    reference: 'He et al., Bioresour Technol 2025 (10.1016/j.biortech.2025.132984)',
  }),
  makeAnodeRecord({
    id: 'nickel-foam',
    name: 'Nickel foam',
    structureClass: 'foam',
    rawBetM2PerG: 0.5,
    betStatus: 'illustrative',
    betNote: 'Smooth metallic struts with very low BET per gram.',
    bioAccessFactor: 2.2,
    bioAccessRange: [1.5, 3.0],
    bioAccessNote: 'Open-cell 3D metal foam provides macro-accessible strut area.',
    bulkConductivity: {
      value: 1.43e7,
      range: [1.4e7, 1.45e7],
      conditions: 'Pure metallic nickel at 298 K',
      source: 'CRC Handbook of Chemistry and Physics (pure Ni resistivity 6.99 µΩ·cm)',
    },
    rawConductivityIndex: 1400,
    asrOhmM2: 0.00005,
    i0Apm2: 0.0003,
    alpha: 0.5,
    rawTafelMvDec: 140,
    costUsdM2: 80,
    peakPowerMWm2: null,
    color: '#9fa2a6',
    notes:
      'Open-cell 3-D metal foam — high conductivity + geometric area, cheap current collector / scaffold; usually carbon- or catalyst-coated. Bare-metal BET is low.',
    reference: 'MESS corpus crossref: 721 papers (MFC-dominant)',
  }),
  makeAnodeRecord({
    id: 'iron-oxide',
    name: 'Iron oxide (Fe₃O₄) on carbon',
    structureClass: 'coated',
    rawBetM2PerG: 100,
    betStatus: 'illustrative',
    betNote: 'Nanoparticle BET is mostly sub-micron; biofilm colonizes macro-support exterior.',
    bioAccessFactor: 2.2,
    bioAccessRange: [1.6, 3.0],
    bioAccessNote: 'Carbon-support macro surface decorated with magnetite nanoparticles.',
    rawConductivityIndex: 15,
    asrOhmM2: 0.0003,
    i0Apm2: 0.0015,
    alpha: 0.5,
    rawTafelMvDec: 115,
    costUsdM2: 25,
    peakPowerMWm2: null,
    color: '#5b3a2e',
    notes:
      'Magnetite/maghemite nanoparticles decorating a carbon anode. Cheap, abundant; reported to enhance extracellular electron transfer. Semiconductor — effective conductivity depends on loading.',
    reference: 'MESS corpus crossref: 552 papers (MFC-dominant)',
  }),
  makeAnodeRecord({
    id: 'graphene-oxide',
    name: 'Reduced graphene oxide on carbon',
    structureClass: 'coated',
    rawBetM2PerG: 500,
    betStatus: 'illustrative',
    betNote: 'High sheet BET; inter-sheet spacing is inaccessible to whole bacterial cells.',
    bioAccessFactor: 2.5,
    bioAccessRange: [1.8, 3.5],
    bioAccessNote: 'Wrinkled rGO coating on carbon substrate; excludes sub-micron sheet galleries.',
    rawConductivityIndex: 200,
    asrOhmM2: 0.00015,
    i0Apm2: 0.002,
    alpha: 0.5,
    rawTafelMvDec: 95,
    costUsdM2: 800,
    peakPowerMWm2: null,
    color: '#2b2b2e',
    notes:
      'rGO coating on a carbon anode — high surface area for biofilm colonisation; conductivity depends on the degree of reduction (GO itself is insulating). Predominantly lab-scale.',
    reference: 'MESS corpus crossref: 164 papers (MFC-dominant)',
  }),
] as const;

interface RawCathodeInput {
  id: string;
  name: string;
  formulationName: string;
  chemistryClass: CathodeChemistryClass;
  supportMaterial: string;
  preparationMethod: string;
  orrElectronPathway: 2 | 4 | 'mixed_2_4' | 'unknown';
  isBareElectrode?: boolean;
  sharedMaterialId?: string;
  supportedTopologies?: readonly ('air-cathode-mfc' | 'dual-chamber-hcell')[];
  topologyCaveats?: Readonly<
    Partial<Record<'air-cathode-mfc' | 'dual-chamber-hcell', string>>
  >;
  referenceLoadingMgPerCm2: number | null;
  loadingStatus?: 'measured' | 'literature_range' | 'illustrative';
  loadingSource?: string;
  validLoadingRangeMgPerCm2: readonly [number, number] | null;
  utilizationHalfLoadingMgPerCm2?: {
    value: number;
    range: readonly [number, number];
    source: string;
    note?: string;
  };
  ecsa?: {
    value: number;
    range: readonly [number, number];
    status: 'measured' | 'literature_range';
    method: string;
    conditions: string;
    source: string;
  };
  rawBetM2PerG: number;
  betStatus: 'literature_range' | 'illustrative';
  betRange?: readonly [number, number];
  rawConductivityIndex: number;
  bulkConductivity?: {
    value: number;
    range: readonly [number, number];
    conditions: string;
    source: string;
  };
  i0Apm2: number;
  alpha: number;
  alphaRange?: readonly [number, number];
  rawTafelMvDec: number;
  asrOhmM2: number;
  costUsdM2: number;
  peakPowerMWm2: number | null;
  color: string;
  notes: string;
  reference: string;
  warnings?: readonly string[];
}

function makeCathodeRecord(r: RawCathodeInput): CathodeCatalystFormulationRecord {
  const srcWithUpstream =
    r.reference === 'MESS-Materials (CC BY 4.0)'
      ? MESS_MATERIALS_SRC
      : `${r.reference}; ingested via ${MESS_MATERIALS_SRC}`;
  const impliedTafel = deriveTafelSlopeMvPerDecade(r.alpha, 298.15);
  const alphaNote = `Single n_rds=1 kinetic slope parameter: α_c=${r.alpha} yields b_c(25 °C) = ${impliedTafel.toFixed(1)} mV/dec via b=ln(10)RT/(α_c F) (upstream raw Tafel ${r.rawTafelMvDec} mV/dec reconciled into α_c rather than stored as an unconstrained independent knob).`;

  return {
    id: r.id,
    name: r.name,
    formulationName: r.formulationName,
    chemistryClass: r.chemistryClass,
    supportMaterial: r.supportMaterial,
    preparationMethod: r.preparationMethod,
    orrElectronPathway: r.orrElectronPathway,
    ...(r.isBareElectrode !== undefined ? { isBareElectrode: r.isBareElectrode } : {}),
    ...(r.sharedMaterialId !== undefined ? { sharedMaterialId: r.sharedMaterialId } : {}),
    supportedTopologies: r.supportedTopologies ?? ['air-cathode-mfc', 'dual-chamber-hcell'],
    ...(r.topologyCaveats !== undefined ? { topologyCaveats: r.topologyCaveats } : {}),
    referenceLoadingMgPerCm2:
      r.referenceLoadingMgPerCm2 !== null
        ? {
            value: r.referenceLoadingMgPerCm2,
            unit: 'mg/cm²',
            ...(r.validLoadingRangeMgPerCm2 ? { range: r.validLoadingRangeMgPerCm2 } : {}),
            basis: 'projected_area',
            conditions: 'Catalyst mass deposited per projected geometric cathode area',
            method: 'Gravimetric coating loading',
            status: r.loadingStatus ?? 'literature_range',
            source: r.loadingSource ?? srcWithUpstream,
            license: r.loadingSource ? 'literature' : MESS_MATERIALS_LIC,
            note: 'Reference formulation loading L_ref for diminishing-utilization loading curve f_load(L).',
          }
        : unknownQuantity({
            unit: 'mg/cm²',
            basis: 'projected_area',
            conditions: 'Monolithic bare electrode or biological cathode (no coated catalyst loading)',
            method: 'Not applicable (bare / monolithic electrode)',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            note: 'Monolithic / catalyst-free or biological cathode; catalyst loading is not applicable.',
          }),
    validLoadingRangeMgPerCm2: r.validLoadingRangeMgPerCm2,
    utilizationHalfLoadingMgPerCm2:
      r.utilizationHalfLoadingMgPerCm2 !== undefined
        ? {
            value: r.utilizationHalfLoadingMgPerCm2.value,
            unit: 'mg/cm²',
            range: r.utilizationHalfLoadingMgPerCm2.range,
            basis: 'kinetic_apparent',
            conditions: 'Diminishing-utilization loading half-saturation parameter L_half',
            method: 'Reduced-order loading utilization curve f_load(L) = L(L_ref+L_half)/(L_ref(L+L_half))',
            status: 'illustrative',
            source: r.utilizationHalfLoadingMgPerCm2.source,
            license: 'literature',
            ...(r.utilizationHalfLoadingMgPerCm2.note
              ? { note: r.utilizationHalfLoadingMgPerCm2.note }
              : {}),
          }
        : unknownQuantity({
            unit: 'mg/cm²',
            basis: 'kinetic_apparent',
            conditions: 'Loading-utilization curve parameter L_half',
            method: 'Not applicable (monolithic bare / biological cathode)',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            note: 'Monolithic bare or biological cathode without coated loading series.',
          }),
    ecsaM2PerG: r.ecsa
      ? {
          value: r.ecsa.value,
          unit: 'm²/g_cat',
          range: r.ecsa.range,
          basis: 'ECSA_CV',
          conditions: r.ecsa.conditions,
          method: r.ecsa.method,
          status: r.ecsa.status,
          source: r.ecsa.source,
          license: 'literature',
          note: 'Electrochemically active catalyst area (strictly distinct from carbon-support N₂ BET).',
        }
      : unknownQuantity({
          unit: 'm²/g_cat',
          basis: 'ECSA_CV',
          conditions: 'Electrochemically active catalyst surface area via CV / CO-stripping / double-layer',
          method: 'Not reported in upstream MESS-Materials snapshot',
          source: srcWithUpstream,
          license: MESS_MATERIALS_LIC,
          note: 'Unknown — ECSA is NEVER inferred from carbon N₂ BET.',
        }),
    betSpecificAreaM2PerG: {
      value: r.rawBetM2PerG,
      unit: 'm²/g',
      ...(r.betRange ? { range: r.betRange } : {}),
      basis: 'BET_N2',
      conditions: 'Dry support/catalyst powder N₂ adsorption (77 K) or upstream unattributed figure',
      method: 'N₂ physisorption BET (upstream MESS-Materials snapshot)',
      status: r.betStatus,
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: 'Informational microstructure only — NEVER multiplied via √BET into cathode exchange current.',
    },
    exchangeCurrentDensityApm2: {
      value: r.i0Apm2,
      unit: 'A/m²',
      basis: 'projected_area',
      conditions: 'Apparent projected-area ORR exchange current density at L_ref, pH 7, 25 °C (n_rds = 1)',
      method: 'Reduced-order L1 neutral-pH ORR kinetic proxy (calibrated range pending Issue #9)',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: 'Used directly in parallel support + catalyst n_rds=1 Butler-Volmer without √BET inflation.',
    },
    transferCoefficientAlpha: {
      value: r.alpha,
      unit: '1',
      ...(r.alphaRange ? { range: r.alphaRange } : {}),
      basis: 'kinetic_apparent',
      conditions: 'Apparent cathodic ORR transfer coefficient (n_rds = 1) in neutral pH 7 electrolyte',
      method: 'Upstream MESS-Materials snapshot (reconciled with Tafel identity; neutral-pH ORR Tafel-slope uncertainty band)',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
      note: alphaNote,
    },
    areaSpecificResistanceOhmM2: {
      value: r.asrOhmM2,
      unit: 'Ω·m²',
      basis: 'projected_area',
      conditions: 'Projected-area catalyst layer + backing ohmic resistance proxy',
      method: 'SI unit conversion (Ω·cm² × 10⁻⁴) from upstream MESS-Materials snapshot',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
    },
    bulkSolidConductivitySPerM: r.bulkConductivity
      ? {
          value: r.bulkConductivity.value,
          unit: 'S/m',
          range: r.bulkConductivity.range,
          basis: 'bulk_solid',
          conditions: r.bulkConductivity.conditions,
          method: 'Standard dense metal electrical resistivity tables',
          status: 'literature_range',
          source: r.bulkConductivity.source,
          license: 'literature',
          note: `True dense metal bulk conductivity. Upstream MESS-Materials non-SI index (${r.rawConductivityIndex}) quarantined.`,
        }
      : unknownQuantity({
          unit: 'S/m',
          basis: 'bulk_solid',
          conditions: 'Catalyst-layer electronic conductivity depends on binder, carbon black, and compression',
          method: 'Upstream MESS-Materials non-SI index quarantined',
          source: srcWithUpstream,
          license: MESS_MATERIALS_LIC,
          note: `Upstream MESS-Materials non-SI conductivity index (${r.rawConductivityIndex}) quarantined as unknown.`,
        }),
    costPerSquareMeterUsd: {
      value: r.costUsdM2,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Order-of-magnitude reference catalyst + support cost per projected m²',
      method: 'Upstream MESS-Materials estimate',
      status: 'illustrative',
      source: srcWithUpstream,
      license: MESS_MATERIALS_LIC,
    },
    reportedPeakPowerContextMWPerM2:
      r.peakPowerMWm2 !== null
        ? {
            value: r.peakPowerMWm2,
            unit: 'mW/m²',
            basis: 'context_only_unlike_cells',
            conditions: 'Published whole-cell headline from unlike reactor/anode/wastewater setup',
            method: 'Literature headline report via MESS-Materials',
            status: 'literature_range',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            contextOnly: true,
            note: 'Context only — published peak power from unlike cells is NEVER an intrinsic catalyst metric or solver input.',
          }
        : unknownQuantity({
            unit: 'mW/m²',
            basis: 'context_only_unlike_cells',
            conditions: 'Published whole-cell headline',
            method: 'Not listed in upstream MESS-Materials snapshot',
            source: srcWithUpstream,
            license: MESS_MATERIALS_LIC,
            contextOnly: true,
            note: 'Context-only field (never used as a solver input).',
          }),
    color: r.color,
    notes: r.notes,
    reference: r.reference,
    license: MESS_MATERIALS_LIC,
    warnings: r.warnings ?? [],
  };
}

export const CATHODE_CATALYST_FORMULATIONS: readonly CathodeCatalystFormulationRecord[] = [
  makeCathodeRecord({
    id: 'pt-c',
    name: 'Pt/C (0.5 mg/cm²)',
    formulationName: 'Pt/C (10 wt% Pt on Vulcan XC-72, Nafion binder, 0.5 mg Pt/cm²)',
    chemistryClass: 'pgm',
    supportMaterial: 'Carbon cloth (30 wt% wet-proofed)',
    preparationMethod: 'Nafion-bonded brush/spray catalyst ink',
    orrElectronPathway: 4,
    referenceLoadingMgPerCm2: 0.5,
    loadingStatus: 'measured',
    loadingSource: 'Cheng, Liu & Logan, Electrochem Commun 2006, 8(3):489-494 (10.1016/j.elecom.2006.01.010)',
    validLoadingRangeMgPerCm2: [0.1, 2.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 0.15,
      range: [0.05, 0.25],
      source: 'Cheng et al., Environ Sci Technol 2006, 40(1):364-369 (10.1021/es0512071)',
      note: 'Reproduces Cheng et al. (2006) diminishing returns between 0.1 and 0.5–2.0 mg Pt/cm².',
    },
    ecsa: {
      value: 60,
      range: [40, 85],
      status: 'literature_range',
      method: 'Cyclic voltammetry (H_upd / CO stripping on commercial Pt/Vulcan XC-72)',
      conditions: '10–20 wt% Pt/C catalyst powder; effective MFC utilization depends on binder coverage',
      source: 'Gasteiger et al., Appl Catal B 2005 (commercial Pt/C ECSA benchmark range)',
    },
    rawBetM2PerG: 50,
    betStatus: 'illustrative',
    rawConductivityIndex: 100,
    i0Apm2: 0.025,
    alpha: 0.65,
    alphaRange: [0.55, 0.74],
    rawTafelMvDec: 90,
    asrOhmM2: 0.0001,
    costUsdM2: 5000,
    peakPowerMWm2: 1200,
    color: '#c8c8d0',
    notes:
      'Platinum on carbon — reference 4e⁻ ORR catalyst formulation. Widely used for laboratory benchmarking; precious-metal cost and sulfide poisoning limit wastewater scale-up.',
    reference: 'Cheng et al., Electrochem Commun 2006',
    warnings: ['Pt is poisoned by sulfide / chloride > 0.1 M.'],
  }),
  makeCathodeRecord({
    id: 'mno2',
    name: 'MnO₂',
    formulationName: 'MnO₂ / carbon black (binder-coated air-cathode layer)',
    chemistryClass: 'metal_oxide',
    supportMaterial: 'Carbon cloth / Vulcan carbon black',
    preparationMethod: 'Binder-bonded slurry coating (PTFE / Nafion)',
    orrElectronPathway: 'mixed_2_4',
    referenceLoadingMgPerCm2: 3.0,
    loadingStatus: 'illustrative',
    loadingSource:
      'Roche, Katuri & Scott, J Appl Electrochem 2010, 40:13-21 (10.1007/s10800-009-9957-4; illustrative coated MnO₂ loading)',
    validLoadingRangeMgPerCm2: [0.5, 10.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 1.0,
      range: [0.4, 2.0],
      source:
        'MFC Lab P1 blueprint §2.2 (Roche, Katuri & Scott, J Appl Electrochem 2010, 40:13-21, 10.1007/s10800-009-9957-4 context)',
      note: 'Illustrative non-PGM utilization curve; formulation-specific loading data pending Issue #9.',
    },
    rawBetM2PerG: 80,
    betStatus: 'illustrative',
    rawConductivityIndex: 5,
    i0Apm2: 0.006,
    alpha: 0.54,
    alphaRange: [0.45, 0.63],
    rawTafelMvDec: 110,
    asrOhmM2: 0.0008,
    costUsdM2: 40,
    peakPowerMWm2: 850,
    color: '#4a2e0c',
    notes:
      'Earth-abundant manganese-oxide ORR catalyst. Activity depends strongly on crystallographic phase (α/β/γ-MnO₂) and conductive carbon additive.',
    reference: 'Roche, Katuri & Scott, J Appl Electrochem 2010, 40:13-21 (10.1007/s10800-009-9957-4)',
  }),
  makeCathodeRecord({
    id: 'activated-carbon',
    name: 'Activated carbon',
    formulationName: 'Activated carbon + PTFE binder (rolled/pressed catalyst layer)',
    chemistryClass: 'carbon',
    supportMaterial: 'Stainless-steel mesh / carbon cloth current collector',
    preparationMethod: 'Rolled PTFE-bonded AC powder layer',
    orrElectronPathway: 'mixed_2_4',
    referenceLoadingMgPerCm2: 30.0,
    loadingStatus: 'literature_range',
    loadingSource: 'Dong et al., Environ Sci Technol 2012, 46(23):13009-13015 (10.1021/es303619a)',
    validLoadingRangeMgPerCm2: [5.0, 50.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 10.0,
      range: [4.0, 20.0],
      source: 'MFC Lab P1 blueprint §2.2 (Dong et al., ES&T 2012 context)',
      note: 'Illustrative rolled-AC utilization curve; ECSA remains unknown (never inferred from BET).',
    },
    rawBetM2PerG: 1500,
    betStatus: 'literature_range',
    betRange: [800, 1800],
    rawConductivityIndex: 5,
    i0Apm2: 0.0045,
    alpha: 0.48,
    alphaRange: [0.4, 0.56],
    rawTafelMvDec: 130,
    asrOhmM2: 0.0005,
    costUsdM2: 30,
    peakPowerMWm2: null,
    color: '#262626',
    notes:
      'Low-cost, high-BET carbon ORR layer blended with PTFE binder. High N₂ BET does NOT equate to ECSA or Pt-like intrinsic kinetics; widely used for durable wastewater reactors.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeCathodeRecord({
    id: 'fe-n-c',
    name: 'Fe-N-C',
    formulationName: 'Pyrolyzed Fe–N–C non-PGM catalyst on carbon support',
    chemistryClass: 'm_n_c',
    supportMaterial: 'Carbon cloth / carbon black',
    preparationMethod: 'High-temperature pyrolysis + binder coat',
    orrElectronPathway: 4,
    referenceLoadingMgPerCm2: 2.0,
    loadingStatus: 'illustrative',
    loadingSource: 'MFC Lab P1 blueprint §2.2 (typical pyrolyzed Fe-N-C MFC catalyst loading)',
    validLoadingRangeMgPerCm2: [0.5, 5.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 0.6,
      range: [0.25, 1.2],
      source: 'MFC Lab P1 blueprint §2.2',
      note: 'Illustrative non-PGM loading curve pending formulation-specific calibration (Issue #9).',
    },
    rawBetM2PerG: 600,
    betStatus: 'literature_range',
    betRange: [300, 900],
    rawConductivityIndex: 20,
    i0Apm2: 0.015,
    alpha: 0.6,
    alphaRange: [0.5, 0.68],
    rawTafelMvDec: 95,
    asrOhmM2: 0.0003,
    costUsdM2: 200,
    peakPowerMWm2: 1100,
    color: '#3a1a1a',
    notes:
      'Iron/nitrogen-doped carbon non-PGM ORR catalyst. High intrinsic neutral-pH activity reported in literature; performance depends on precursor, pyrolysis, and loading.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeCathodeRecord({
    id: 'cobalt-oxide',
    name: 'CoOx',
    formulationName: 'Mixed cobalt oxide (CoOₓ) on carbon support',
    chemistryClass: 'metal_oxide',
    supportMaterial: 'Carbon cloth / carbon black',
    preparationMethod: 'Binder-bonded oxide nanoparticle coating',
    orrElectronPathway: 'mixed_2_4',
    referenceLoadingMgPerCm2: 3.0,
    loadingStatus: 'illustrative',
    loadingSource: 'MFC Lab P1 blueprint §2.2 (illustrative oxide loading)',
    validLoadingRangeMgPerCm2: [0.5, 10.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 1.0,
      range: [0.4, 2.0],
      source: 'MFC Lab P1 blueprint §2.2',
      note: 'Illustrative loading curve; formulation-specific RDE/MFC series pending Issue #9.',
    },
    rawBetM2PerG: 120,
    betStatus: 'illustrative',
    rawConductivityIndex: 10,
    i0Apm2: 0.008,
    alpha: 0.54,
    alphaRange: [0.45, 0.63],
    rawTafelMvDec: 110,
    asrOhmM2: 0.001,
    costUsdM2: 300,
    peakPowerMWm2: null,
    color: '#0c1a2a',
    notes:
      'Mixed cobalt oxide ORR catalyst. Activity and stability in neutral wastewater depend on phase and leaching control; cobalt supply constraints apply at scale.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeCathodeRecord({
    id: 'biocathode',
    name: 'Biocathode (mixed culture)',
    formulationName: 'Aerobic electrotrophic biofilm on porous carbon support',
    chemistryClass: 'biocathode',
    supportMaterial: 'Carbon felt / carbon cloth',
    preparationMethod: 'In-situ microbial enrichment (no abiotic metal catalyst)',
    orrElectronPathway: 4,
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 5,
    betStatus: 'illustrative',
    rawConductivityIndex: 8,
    i0Apm2: 0.0008,
    alpha: 0.4,
    alphaRange: [0.32, 0.48],
    rawTafelMvDec: 150,
    asrOhmM2: 0.0006,
    costUsdM2: 20,
    peakPowerMWm2: 400,
    color: '#243028',
    notes:
      'Self-regenerating biological cathode — uses electrotrophic microbes instead of an abiotic catalyst. Sustainable but slower startup and sensitive to biofilm operating window.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeCathodeRecord({
    id: 'plain-carbon',
    name: 'Plain carbon (no catalyst)',
    formulationName: 'Bare carbon cloth cathode (uncatalyzed support baseline)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic carbon cloth',
    preparationMethod: 'As-received bare electrode (no catalyst layer)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'carbon-cloth',
    supportedTopologies: ['air-cathode-mfc', 'dual-chamber-hcell'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Bare woven carbon cloth requires a hydrophobic PTFE diffusion backing (GDL) to prevent water weeping in an air-cathode cell.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 1,
    betStatus: 'illustrative',
    rawConductivityIndex: 80,
    i0Apm2: 0.00025,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 130,
    asrOhmM2: 0.0002,
    costUsdM2: 50,
    peakPowerMWm2: null,
    color: '#2a2520',
    notes:
      'Bare carbon-cloth cathode. Low ORR activity (largely 2e⁻ peroxide pathway) — essential uncatalyzed control baseline.',
    reference: 'MESS-Materials (CC BY 4.0)',
  }),
  makeCathodeRecord({
    id: 'bare-carbon-felt',
    name: 'Carbon felt (bare, no catalyst)',
    formulationName: 'Bare PAN-derived carbon felt cathode (monolithic, no deposited catalyst)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic PAN-derived carbon felt',
    preparationMethod: 'As-received bare non-woven carbon felt (no catalyst coating)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'carbon-felt',
    supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Bare carbon felt is NOT a standalone gas-diffusion cathode: dry unmodified air-breathing carbon felt fails without wetting/hydrophobic GDL engineering (Carvalho et al., Energies 2023, 10.3390/en16104238). Pair with a supported GDL backing or use submerged aerated Dual-Chamber H-Cell.',
      'dual-chamber-hcell':
        'Submerged aerated H-Cell bare carbon felt cathode (Asensio et al., J Electroanal Chem 2017 context). Sluggish uncatalyzed 2e⁻ carbon ORR; kinetic parameters are explicitly illustrative.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 0.5,
    betStatus: 'illustrative',
    rawConductivityIndex: 30,
    i0Apm2: 0.0004,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 134,
    asrOhmM2: 0.0008,
    costUsdM2: 30,
    peakPowerMWm2: null,
    color: '#3a342e',
    notes:
      'Bare non-woven carbon felt cathode with no deposited catalyst. Enables carbon felt on both electrodes in submerged aerated H-Cell reactors (Asensio et al. 2017 literature context; whole-cell power is not an intrinsic ORR constant). Uncatalyzed carbon ORR proceeds predominantly via the sluggish 2e⁻ peroxide pathway (solver currently uses global 4e⁻ ceiling); i_0,c and α_c are explicitly illustrative uncatalyzed-carbon reference values, NOT copied from anode kinetics or scaled from BET.',
    reference:
      'Asensio et al., J Electroanal Chem 2017, 785:235-240 (10.1016/j.jelechem.2016.12.045, literature context); Carvalho et al., Energies 2023, 16(10):4238 (10.3390/en16104238, air-breathing caveat)',
    warnings: [
      'Uncatalyzed bare carbon ORR is sluggish (predominantly 2e⁻ pathway; solver uses global 4e⁻ ceiling). Parameters are explicitly illustrative uncatalyzed-carbon reference estimates, not calibrated ORR fits.',
      'In Air-Cathode mode, bare carbon felt is not a standalone dry gas-diffusion cathode (Carvalho et al., Energies 2023, 10.3390/en16104238); requires a supported GDL/wetting assembly or submerged H-Cell operation.',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-carbon-paper',
    name: 'Carbon paper (bare, no catalyst)',
    formulationName: 'Bare Toray carbon fiber paper cathode (monolithic, no deposited catalyst)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic Toray carbon paper',
    preparationMethod: 'As-received bare carbon paper sheet (no catalyst layer)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'carbon-paper',
    supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Thin bare carbon paper is mechanically brittle and requires hydrophobic PTFE wet-proofing / GDL backing to avoid weeping in an air-cathode cell.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 1,
    betStatus: 'illustrative',
    rawConductivityIndex: 80,
    i0Apm2: 0.0002,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 134,
    asrOhmM2: 0.0002,
    costUsdM2: 400,
    peakPowerMWm2: null,
    color: '#2c2c2c',
    notes:
      'Bare Toray carbon-fiber paper baseline cathode without catalyst coating. Smooth, reproducible uncatalyzed benchmark sheet with sluggish 2e⁻ carbon ORR; kinetic parameters are explicitly illustrative.',
    reference: 'Toray TGP-H benchmark sheet; uncatalyzed carbon ORR reference (illustrative)',
    warnings: [
      'Sluggish uncatalyzed 2e⁻ carbon ORR (illustrative kinetic reference); brittle sheet requires GDL backing for air-cathode use.',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-graphite-plate',
    name: 'Graphite plate (bare, no catalyst)',
    formulationName: 'Dense bare polycrystalline graphite plate cathode (submerged H-Cell only)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic dense graphite plate',
    preparationMethod: 'As-received machined dense graphite block (no catalyst layer)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'graphite-plate',
    supportedTopologies: ['dual-chamber-hcell'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Unsupported as an air-breathing gas-diffusion cathode: dense impermeable graphite (ε = 0) blocks air-side O₂ transport through the electrode.',
      'dual-chamber-hcell':
        'Reproducible planar submerged H-Cell cathode baseline for electrochemistry and impedance benchmarking (low planar geometric surface area, sluggish 2e⁻ carbon ORR).',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 0.05,
    betStatus: 'illustrative',
    rawConductivityIndex: 200,
    bulkConductivity: {
      value: 1e5,
      range: [5e4, 2e5],
      conditions: 'Polycrystalline dense graphite at 298 K',
      source: 'Standard polycrystalline graphite resistivity tables (5–20 µΩ·m)',
    },
    i0Apm2: 0.00012,
    alpha: 0.42,
    alphaRange: [0.34, 0.5],
    rawTafelMvDec: 141,
    asrOhmM2: 0.0002,
    costUsdM2: 80,
    peakPowerMWm2: null,
    color: '#4a4a4a',
    notes:
      'Flat dense bare graphite plate cathode for submerged aerated H-Cell benchmarking. Impermeable (ε = 0) — structurally unsuitable as an air-breathing gas-diffusion cathode. Sluggish uncatalyzed 2e⁻ ORR; kinetics are explicitly illustrative.',
    reference: 'Polycrystalline graphite plate baseline; uncatalyzed carbon ORR reference (illustrative)',
    warnings: [
      'Submerged H-Cell only: impermeable dense graphite plate cannot operate as a gas-diffusion air-cathode.',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-graphite-brush',
    name: 'Graphite brush (bare, no catalyst)',
    formulationName: 'Bare twisted graphite fiber brush cathode on Ti core (submerged H-Cell only)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic twisted graphite fiber brush (Ti core)',
    preparationMethod: 'As-received bare graphite fiber brush (no catalyst coating)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'graphite-brush',
    supportedTopologies: ['dual-chamber-hcell'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Unsupported as a flat air-breathing gas-diffusion cathode: 3D radial twisted fiber brushes cannot seal an air-side GDL window.',
      'dual-chamber-hcell':
        'High-macro-surface submerged H-Cell bare carbon cathode (or biocathode support). Uncatalyzed abiotic ORR remains sluggish (2e⁻-dominated, illustrative).',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 7,
    betStatus: 'illustrative',
    rawConductivityIndex: 100,
    i0Apm2: 0.0005,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 134,
    asrOhmM2: 0.0004,
    costUsdM2: 200,
    peakPowerMWm2: null,
    color: '#2d2d2d',
    notes:
      'Bare 3D twisted graphite fiber brush cathode for submerged aerated H-Cell chambers. High macroscopic fiber surface reduces geometric-area overpotential slightly vs flat plate without any BET shortcut, while intrinsic uncatalyzed carbon ORR remains sluggish (illustrative). Not compatible with flat air-cathode GDL windows.',
    reference: 'Logan et al., ES&T 2007 (10.1021/es062644y, fiber geometry); uncatalyzed ORR reference (illustrative)',
    warnings: [
      'Submerged H-Cell only: 3D radial graphite brush is structurally incompatible with a flat air-breathing GDL window.',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-carbon-foam',
    name: 'Carbon foam (bare, no catalyst)',
    formulationName: 'Bare open-cell sp² carbon foam cathode (submerged H-Cell only)',
    chemistryClass: 'carbon',
    supportMaterial: 'Monolithic open-cell carbon foam / RVC',
    preparationMethod: 'As-received bare open-cell carbon foam (no catalyst layer)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'carbon-foam',
    supportedTopologies: ['dual-chamber-hcell'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Unsupported as a standalone dry air-breathing GDL cathode: open-cell carbon foam is hydrophilic/flooding-prone and cannot retain electrolyte without a separate hydrophobic gas-diffusion membrane.',
      'dual-chamber-hcell':
        'Submerged aerated H-Cell 3D bare carbon foam cathode (Asensio et al., J Electroanal Chem 2017 material class). Kinetics are explicitly illustrative.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 2.0,
    betStatus: 'illustrative',
    rawConductivityIndex: 60,
    i0Apm2: 0.00035,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 134,
    asrOhmM2: 0.0005,
    costUsdM2: 70,
    peakPowerMWm2: null,
    color: '#2f2c29',
    notes:
      'Bare open-cell sp² carbon foam cathode for submerged aerated H-Cell reactors (evaluated alongside felt and cloth in Asensio et al. 2017). Sluggish uncatalyzed 2e⁻ ORR; kinetic parameters are explicitly illustrative.',
    reference:
      'Asensio et al., J Electroanal Chem 2017, 785:235-240 (10.1016/j.jelechem.2016.12.045, literature context); uncatalyzed ORR reference (illustrative)',
    warnings: [
      'Submerged H-Cell only: open-cell bare carbon foam lacks a hydrophobic GDL barrier for standalone air-cathode operation.',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-biochar-cathode',
    name: 'Biochar (bare, no catalyst)',
    formulationName: 'Pyrolyzed biomass biochar cathode (uncatalyzed carbon, illustrative)',
    chemistryClass: 'carbon',
    supportMaterial: 'Pyrolyzed biomass biochar + binder/current collector',
    preparationMethod: 'Uncatalyzed pyrolyzed biomass carbon pressed onto collector',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'biochar',
    supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Particulate biochar cannot form a self-supporting air-cathode window alone; requires a conductive current collector and hydrophobic PTFE/GDL binder matrix.',
      'dual-chamber-hcell':
        'Packed bed or pressed biochar cathode in aerated catholyte. Electrical conductivity and ORR activity vary widely with feedstock, pyrolysis temperature, and mineral ash.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 350,
    betStatus: 'literature_range',
    betRange: [100, 600],
    rawConductivityIndex: 2,
    i0Apm2: 0.0003,
    alpha: 0.44,
    alphaRange: [0.36, 0.52],
    rawTafelMvDec: 134,
    asrOhmM2: 0.0025,
    costUsdM2: 8,
    peakPowerMWm2: null,
    color: '#221a14',
    notes:
      'Low-cost pyrolyzed biomass biochar used as an uncatalyzed cathode carbon. High N₂ BET (100–600 m²/g) is strictly informational and NEVER converted into ECSA or kinetic activity; lower conductivity produces higher sheet ASR (illustrative). Performance varies strongly by feedstock, pyrolysis temperature, and heteroatom doping.',
    reference:
      'Huggins et al., Bioresour Technol 2014, 157:114-119 (10.1016/j.biortech.2014.01.058, biochar material context); uncatalyzed ORR reference (illustrative)',
    warnings: [
      'Bare biochar ASR and ORR kinetics vary strongly with feedstock and pyrolysis temperature; high N₂ BET is informational only (never coupled to ORR kinetics).',
    ],
  }),
  makeCathodeRecord({
    id: 'bare-nickel-foam',
    name: 'Nickel foam (bare metal, no catalyst)',
    formulationName: 'Bare open-cell metallic nickel foam cathode (no catalyst coating)',
    chemistryClass: 'bare_metal',
    supportMaterial: 'Monolithic open-cell metallic nickel foam',
    preparationMethod: 'As-received bare metallic Ni foam (no catalyst layer)',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'nickel-foam',
    supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Bare metallic Ni foam is hydrophilic and requires a hydrophobic PTFE/carbon GDL backing to operate as an air-cathode without weeping.',
      'dual-chamber-hcell':
        'High-conductivity 3D metallic scaffold in aerated catholyte; bare Ni shows modest neutral-pH ORR activity and is prone to surface oxide passivation/biofouling.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 0.5,
    betStatus: 'illustrative',
    rawConductivityIndex: 1400,
    bulkConductivity: {
      value: 1.43e7,
      range: [1.4e7, 1.45e7],
      conditions: 'Pure metallic nickel at 298 K',
      source: 'CRC Handbook of Chemistry and Physics (pure Ni resistivity 6.99 µΩ·cm)',
    },
    i0Apm2: 0.0002,
    alpha: 0.42,
    alphaRange: [0.34, 0.5],
    rawTafelMvDec: 141,
    asrOhmM2: 0.00005,
    costUsdM2: 80,
    peakPowerMWm2: null,
    color: '#9fa2a6',
    notes:
      'Bare open-cell metallic nickel foam cathode. Excellent electronic conductivity (1.43×10⁷ S/m solid Ni) and low ASR, but limited intrinsic neutral-pH ORR activity without a carbon/oxide catalyst layer; susceptible to neutral-wastewater passivation, biofouling, and Ni²⁺ leaching under acidic/corrosive drift (illustrative).',
    reference: 'CRC Handbook (pure Ni conductivity); bare metallic cathode ORR reference (illustrative)',
    warnings: [
      'Limited neutral-pH bare-metal ORR activity; risk of surface oxide passivation and Ni²⁺ leaching in corrosive/acidic catholytes — typically used as a catalyst support.',
    ],
  }),
  makeCathodeRecord({
    id: 'stainless-cathode',
    name: 'Stainless steel mesh',
    formulationName: 'Bare AISI 304/316 stainless steel wire mesh (no catalyst)',
    chemistryClass: 'bare_metal',
    supportMaterial: 'Monolithic stainless steel mesh',
    preparationMethod: 'As-received bare metallic mesh',
    orrElectronPathway: 2,
    isBareElectrode: true,
    sharedMaterialId: 'stainless-steel-mesh',
    supportedTopologies: ['dual-chamber-hcell', 'air-cathode-mfc'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Bare stainless-steel mesh is an open wire screen and requires a pressed PTFE/carbon GDL backing to retain liquid in an air-cathode cell.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 0.1,
    betStatus: 'illustrative',
    rawConductivityIndex: 1400,
    bulkConductivity: {
      value: 1.35e6,
      range: [1.3e6, 1.45e6],
      conditions: 'AISI 304 / 316L bulk stainless steel at 298 K',
      source: 'ASM Metals Handbook (AISI 304/316L resistivity ~72–74 µΩ·cm)',
    },
    i0Apm2: 0.0001,
    alpha: 0.4,
    alphaRange: [0.32, 0.48],
    rawTafelMvDec: 150,
    asrOhmM2: 0.00005,
    costUsdM2: 60,
    peakPowerMWm2: null,
    color: '#9E9E9E',
    notes:
      'High-conductivity current-collector scaffold; very modest intrinsic ORR activity on its own without an activated carbon or metal-oxide catalyst layer.',
    reference: 'MESS-Materials (CC BY 4.0)',
    warnings: ['Limited ORR activity — pair with a catalyst layer for MFC use.'],
  }),
  makeCathodeRecord({
    id: 'fepc-black-pearl',
    name: 'Iron phthalocyanine on Black Pearl',
    formulationName: 'FePc supported on Black Pearl 2000 carbon black (pyrolysis-free)',
    chemistryClass: 'm_n_c',
    supportMaterial: 'Black Pearl carbon black + PTFE/AC matrix',
    preparationMethod: 'Pyrolysis-free wet deposition onto carbon black',
    orrElectronPathway: 4,
    referenceLoadingMgPerCm2: 2.0,
    loadingStatus: 'illustrative',
    loadingSource: 'Santoro et al., ChemSusChem 2017 (illustrative coated catalyst loading)',
    validLoadingRangeMgPerCm2: [0.5, 5.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 0.6,
      range: [0.25, 1.2],
      source: 'MFC Lab P1 blueprint §2.2 (Santoro et al. 2017 context)',
      note: 'Illustrative non-PGM utilization curve pending calibrated loading dataset (Issue #9).',
    },
    rawBetM2PerG: 700,
    betStatus: 'literature_range',
    betRange: [400, 1000],
    rawConductivityIndex: 30,
    i0Apm2: 0.018,
    alpha: 0.62,
    alphaRange: [0.52, 0.7],
    rawTafelMvDec: 92,
    asrOhmM2: 0.0003,
    costUsdM2: 220,
    peakPowerMWm2: 970,
    color: '#0c0a0a',
    notes:
      'FePc supported on Black Pearl carbon black via pyrolysis-free deposition. Reported 4e⁻ ORR pathway in neutral pH with strong sulfide tolerance.',
    reference: 'Santoro et al., ChemSusChem 2017 (10.1002/cssc.201700851)',
  }),
  makeCathodeRecord({
    id: 'fe-mn-aapyr',
    name: 'Fe-Mn-AAPyr',
    formulationName: 'Pyrolyzed bimetallic Fe–Mn–aminoantipyrine on AC/PTFE cathode',
    chemistryClass: 'm_n_c',
    supportMaterial: 'Activated carbon / PTFE air-cathode matrix',
    preparationMethod: 'Sacrificial-support pyrolysis of Fe/Mn-AAPyr precursor',
    orrElectronPathway: 4,
    referenceLoadingMgPerCm2: 2.0,
    loadingStatus: 'illustrative',
    loadingSource: 'Kodali et al., J Power Sources 2017 (illustrative catalyst loading)',
    validLoadingRangeMgPerCm2: [0.5, 5.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 0.6,
      range: [0.25, 1.2],
      source: 'MFC Lab P1 blueprint §2.2 (Kodali et al. 2017 context)',
      note: 'Illustrative non-PGM loading curve pending Issue #9 calibration.',
    },
    rawBetM2PerG: 550,
    betStatus: 'literature_range',
    betRange: [300, 800],
    rawConductivityIndex: 25,
    i0Apm2: 0.014,
    alpha: 0.6,
    alphaRange: [0.5, 0.68],
    rawTafelMvDec: 95,
    asrOhmM2: 0.00035,
    costUsdM2: 280,
    peakPowerMWm2: 890,
    color: '#2a1a14',
    notes:
      'Bimetallic Fe–Mn non-PGM ORR catalyst synthesized from aminoantipyrine precursor. Synergistic neutral-pH ORR reported in cited lab study.',
    reference: 'Kodali et al., J Power Sources 2017 (10.1016/j.jpowsour.2017.08.110)',
  }),
  makeCathodeRecord({
    id: 'mn-n-sludge-carbon',
    name: 'Mn-N / sewage-sludge carbon',
    formulationName: 'Mn/N-doped pyrolyzed sewage-sludge carbon catalyst',
    chemistryClass: 'm_n_c',
    supportMaterial: 'Pyrolyzed sludge-derived carbon',
    preparationMethod: 'Waste-sludge pyrolysis with Mn/N doping',
    orrElectronPathway: 'mixed_2_4',
    referenceLoadingMgPerCm2: 2.5,
    loadingStatus: 'illustrative',
    loadingSource: 'Huang et al., Water Sci Technol 2019 (illustrative catalyst loading)',
    validLoadingRangeMgPerCm2: [0.5, 8.0],
    utilizationHalfLoadingMgPerCm2: {
      value: 0.8,
      range: [0.3, 1.6],
      source: 'MFC Lab P1 blueprint §2.2 (Huang et al. 2019 context)',
      note: 'Illustrative loading curve; ECSA unknown (never inferred from BET).',
    },
    rawBetM2PerG: 900,
    betStatus: 'literature_range',
    betRange: [500, 1200],
    rawConductivityIndex: 12,
    i0Apm2: 0.011,
    alpha: 0.58,
    alphaRange: [0.48, 0.66],
    rawTafelMvDec: 100,
    asrOhmM2: 0.0005,
    costUsdM2: 12,
    peakPowerMWm2: 1120,
    color: '#2a2018',
    notes:
      'Waste-derived Mn/N-doped carbon cathode. Low material cost; high N₂ BET is informational only and not used to inflate kinetic exchange current.',
    reference: 'Huang et al., Water Sci Technol 2019 (10.2166/wst.2019.344)',
  }),
  makeCathodeRecord({
    id: 'copper-cathode',
    name: 'Copper',
    formulationName: 'Solid bare copper cathode plate/mesh (abiotic metal)',
    chemistryClass: 'bare_metal',
    supportMaterial: 'Monolithic solid copper',
    preparationMethod: 'As-received bare metal',
    orrElectronPathway: 'unknown',
    isBareElectrode: true,
    sharedMaterialId: 'copper',
    supportedTopologies: ['dual-chamber-hcell'],
    topologyCaveats: {
      'air-cathode-mfc':
        'Copper is restricted from single-chamber Air-Cathode operation: Cu²⁺ ion leaching in a shared single chamber is cytotoxic to the anodic electroactive biofilm, and solid Cu is impermeable.',
      'dual-chamber-hcell':
        'Abiotic H-Cell cathode / metal-recovery collector only; keep separated from the anolyte to prevent Cu²⁺ cytotoxicity.',
    },
    referenceLoadingMgPerCm2: null,
    validLoadingRangeMgPerCm2: null,
    rawBetM2PerG: 0.1,
    betStatus: 'illustrative',
    rawConductivityIndex: 2000,
    bulkConductivity: {
      value: 5.96e7,
      range: [5.8e7, 5.98e7],
      conditions: 'Annealed pure copper at 293–298 K',
      source: 'CRC Handbook / IACS standard (5.96×10⁷ S/m; upstream index 2000 was non-SI)',
    },
    i0Apm2: 0.0005,
    alpha: 0.45,
    alphaRange: [0.36, 0.54],
    rawTafelMvDec: 130,
    asrOhmM2: 0.00003,
    costUsdM2: 80,
    peakPowerMWm2: null,
    color: '#b87333',
    notes:
      'Solid copper cathode — highest metallic conductivity, low BET. Used in metal-recovery MES and as an abiotic cathode collector; Cu²⁺ leaching is cytotoxic to biofilms.',
    reference: 'MESS corpus crossref: 390 papers (MFC-dominant)',
    warnings: ['Cu ion leaching is toxic to biofilms — cathode / abiotic use only'],
  }),
] as const;

/** Alias preserved for consumers importing CATHODE_MATERIALS */
export const CATHODE_MATERIALS: readonly CathodeCatalystFormulationRecord[] =
  CATHODE_CATALYST_FORMULATIONS;

function makeTreatmentQty(
  value: number,
  range: readonly [number, number],
  basis: 'bio_accessible_ratio' | 'projected_area' | 'bio_interface',
  conditions: string,
  source: string,
  license: string,
  note?: string
): ProvenancedQuantity<'1'> {
  return {
    value,
    unit: '1',
    range,
    basis,
    conditions,
    method: 'Reduced-order L1 multiplicative factor from upstream MESS-Materials snapshot',
    status: 'illustrative',
    source,
    license,
    ...(note ? { note } : {}),
  };
}

/**
 * Anode-compatible surface treatments (`scope: 'anode' | 'both'`).
 * Strictly separated from cathode binder/GDL treatments (`CATHODE_LAYER_TREATMENTS`).
 */
export const ANODE_SURFACE_TREATMENTS: readonly AnodeSurfaceTreatmentRecord[] = [
  {
    id: 'none',
    name: 'Untreated (as-received)',
    scope: 'both',
    effect: 'Baseline electrode surface without chemical or thermal pre-treatment.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.0,
      [1.0, 1.0],
      'bio_accessible_ratio',
      'As-received baseline reference',
      'Baseline reference',
      'CC-BY-4.0'
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [1.0, 1.0],
      'projected_area',
      'Baseline anode ASR multiplier (1.0 = unchanged)',
      'Baseline reference',
      'CC-BY-4.0'
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.0,
      [1.0, 1.0],
      'bio_interface',
      'Baseline anodic biofilm attachment proxy',
      'Baseline reference',
      'CC-BY-4.0'
    ),
    reference: 'Baseline',
    license: 'CC-BY-4.0',
  },
  {
    id: 'heat-450',
    name: 'Heat treatment (450 °C, air, 30 min)',
    scope: 'anode',
    effect: 'Burns off manufacturing sizing; cleans fibers and increases accessible wetted surface.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.3,
      [1.1, 1.5],
      'bio_accessible_ratio',
      'Carbon cloth/brush heated at 450 °C in air for 30 min',
      `Wang et al., ES&T 2009, 43(17):6870-6874 (10.1021/es900997w); ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.85, 1.05],
      'projected_area',
      'Anode ASR multiplier',
      `Wang et al., ES&T 2009; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.2,
      [1.05, 1.4],
      'bio_interface',
      'Illustrative startup/biofilm-adhesion proxy after removing hydrophobic sizing',
      `Wang et al., ES&T 2009; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    reference: 'Wang et al., ES&T 2009',
    license: MESS_MATERIALS_LIC,
  },
  {
    id: 'acid-hno3',
    name: 'Acid wash (HNO₃, 70 °C)',
    scope: 'anode',
    effect: 'Cleans surface, increases hydrophilicity and surface carboxyl groups.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.1,
      [1.0, 1.25],
      'bio_accessible_ratio',
      'Oxidative nitric-acid surface cleaning',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.9, 1.1],
      'projected_area',
      'Anode ASR multiplier',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.4,
      [1.1, 1.6],
      'bio_interface',
      'Illustrative hydrophilicity / carboxyl-group adhesion proxy',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
  },
  {
    id: 'ammonia',
    name: 'Ammonia treatment (NH₃, 700 °C)',
    scope: 'anode',
    effect: 'Adds positive surface charge / N-functional groups aiding exoelectrogen adhesion.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.0,
      [0.95, 1.15],
      'bio_accessible_ratio',
      'High-temperature NH₃ gas treatment of carbon cloth',
      `Cheng & Logan, Electrochem Commun 2007, 9(3):492-496 (10.1016/j.elecom.2006.10.023); ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1 / 1.2,
      [0.7, 1.0],
      'projected_area',
      'Anode ASR multiplier (1 / 1.2 ≈ 0.833; lowers interface resistance)',
      `Cheng & Logan, Electrochem Commun 2007; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.6,
      [1.2, 1.8],
      'bio_interface',
      'Illustrative surface-charge / startup acceleration proxy (not calibrated across all inocula)',
      `Cheng & Logan, Electrochem Commun 2007; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    reference: 'Cheng & Logan, Electrochem Commun 2007',
    license: MESS_MATERIALS_LIC,
  },
  {
    id: 'pani',
    name: 'Polyaniline (PANI) coating',
    scope: 'anode',
    effect: 'Conductive polymer coating facilitating charge transfer at the bio-interface.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.05,
      [1.0, 1.25],
      'bio_accessible_ratio',
      'Electropolymerized or dip-coated PANI layer on carbon support',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1 / 1.4,
      [0.6, 0.95],
      'projected_area',
      'Anode ASR multiplier (1 / 1.4 ≈ 0.714)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.3,
      [1.05, 1.5],
      'bio_interface',
      'Illustrative bio-interface conductivity/adhesion proxy',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
  },
  {
    id: 'cnt-coating',
    name: 'CNT surface coating',
    scope: 'anode',
    effect: 'Adds nanostructured conductive roughness onto a macro-porous anode backbone.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.5,
      [1.2, 2.0],
      'bio_accessible_ratio',
      'Moderated macro-accessible surface gain (excludes inaccessible sub-micron CNT BET)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC,
      'Upstream listed 2.0 based on BET roughness; moderated to illustrative 1.5 for whole-cell biofilm accessibility.'
    ),
    resistanceFactor: makeTreatmentQty(
      1 / 1.3,
      [0.65, 0.95],
      'projected_area',
      'Anode ASR multiplier (1 / 1.3 ≈ 0.769)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.2,
      [1.0, 1.4],
      'bio_interface',
      'Illustrative conductive-scaffold attachment proxy',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
  },
  {
    id: 'plasma-o2',
    name: 'O₂ plasma',
    scope: 'anode',
    effect: 'Activates surface with hydrophilic oxygen functional groups.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.1,
      [1.0, 1.2],
      'bio_accessible_ratio',
      'Low-temperature O₂ plasma treatment',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.9, 1.05],
      'projected_area',
      'Anode ASR multiplier',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.3,
      [1.1, 1.5],
      'bio_interface',
      'Illustrative hydrophilicity-enhanced attachment proxy',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
  },
] as const;

/**
 * Cathode-scoped binder/GDL treatments preserved as separate informational catalogue metadata so
 * `validateConfig` rejects accidental anode application (Issue #1 D2). These records are not
 * coupled directly into L1/L2 solver equations; quantitative GDL physics lives in `GDL_CATALOG`.
 */
export const CATHODE_LAYER_TREATMENTS: readonly CathodeLayerTreatmentRecord[] = [
  {
    id: 'ptfe-binder',
    name: 'PTFE binder (10 wt%)',
    scope: 'cathode',
    effect: 'Hydrophobic catalyst-layer binder for rolled/pressed air-cathodes.',
    accessibleAreaMultiplier: makeTreatmentQty(
      0.95,
      [0.85, 1.0],
      'projected_area',
      'Cathode catalyst-layer binder coverage',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1 / 0.9,
      [1.0, 1.25],
      'projected_area',
      'Insulating PTFE binder slightly increases layer ASR',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      0.85,
      [0.7, 1.0],
      'bio_interface',
      'Hydrophobic binder (cathode only — never applied to anode)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
    deferredNote:
      'Informational cathode-layer binder metadata only (not wired into L1/L2 solver equations; cathode binder resistance is represented via cathode/GDL catalog ASR).',
  },
  {
    id: 'nafion-binder',
    name: 'Nafion binder (10 wt%)',
    scope: 'cathode',
    effect: 'Proton-conducting ionomer binder standard for Pt/C catalyst layers.',
    accessibleAreaMultiplier: makeTreatmentQty(
      0.95,
      [0.85, 1.0],
      'projected_area',
      'Cathode catalyst-layer ionomer dispersion',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.9, 1.1],
      'projected_area',
      'Cathode layer ASR factor',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      0.9,
      [0.8, 1.0],
      'bio_interface',
      'Cathode-side ionomer binder (never applied to anode)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
    deferredNote:
      'Informational cathode-layer ionomer binder metadata only (not wired into L1/L2 solver equations; ionomer/catalyst resistance is represented via cathode/GDL catalog ASR).',
  },
  {
    id: 'gdl',
    name: 'Gas-diffusion layer (GDL)',
    scope: 'cathode',
    effect: 'PTFE-impregnated carbon backing separating air from aqueous anolyte.',
    accessibleAreaMultiplier: makeTreatmentQty(
      1.0,
      [0.9, 1.05],
      'projected_area',
      'Air-cathode GDL backing',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.95, 1.2],
      'projected_area',
      'GDL backing contact ASR factor',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      1.0,
      [0.9, 1.0],
      'bio_interface',
      'Air-side GDL component (represented quantitatively in GDL_CATALOG)',
      MESS_MATERIALS_SRC,
      MESS_MATERIALS_LIC
    ),
    reference: 'MESS-Materials (CC BY 4.0)',
    license: MESS_MATERIALS_LIC,
    deferredNote:
      'Informational cathode-layer metadata only (unwired; superseded quantitatively by typed GDL_CATALOG records in two-film GDL transport).',
  },
  {
    id: 'waterproofing',
    name: 'PTFE waterproofing (4 layers)',
    scope: 'cathode',
    effect: 'Hydrophobic PTFE diffusion layers limit water leakage and oxygen crossover.',
    accessibleAreaMultiplier: makeTreatmentQty(
      0.9,
      [0.8, 1.0],
      'projected_area',
      'Air-side 4-layer PTFE diffusion coating',
      `Cheng et al., Electrochem Commun 2006; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    resistanceFactor: makeTreatmentQty(
      1.0,
      [0.95, 1.15],
      'projected_area',
      'Air-side PTFE coating ASR factor',
      `Cheng et al., Electrochem Commun 2006; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    attachmentBiocompatFactor: makeTreatmentQty(
      0.7,
      [0.5, 0.85],
      'bio_interface',
      'Hydrophobic air-side barrier (strictly cathode only)',
      `Cheng et al., Electrochem Commun 2006; ${MESS_MATERIALS_SRC}`,
      MESS_MATERIALS_LIC
    ),
    reference: 'Cheng et al., Electrochem Commun 2006',
    license: MESS_MATERIALS_LIC,
    deferredNote:
      'Informational cathode-layer metadata only (unwired; represented quantitatively by ptfe-4dl in GDL_CATALOG).',
  },
] as const;

/** Combined readonly list preserved for backward-compatible validation of cathode-scoped treatment IDs. */
export const SURFACE_TREATMENTS: readonly SurfaceTreatmentRecord[] = [
  ...ANODE_SURFACE_TREATMENTS,
  ...CATHODE_LAYER_TREATMENTS,
] as const;

const CHENG_LOGAN_2006_GDL_SRC =
  'Cheng, Liu & Logan, Electrochem Commun 2006, 8(3):489-494 (10.1016/j.elecom.2006.01.010)';

function makePtfeGdl(params: {
  id: string;
  name: string;
  layers: number;
  thicknessM: number;
  porosity: number;
  tortuosity: number;
  defaultWaterSaturation: number;
  catalystLiquidFilmM: number;
  kO2MPerS: number;
  contactAsrOhmM2: number;
  notes: string;
}): GasDiffusionLayerRecord {
  return {
    id: params.id,
    name: params.name,
    architecture: params.layers === 0 ? 'bare-cloth' : 'air-breathing-ptfe',
    ptfeDiffusionLayers: params.layers,
    thicknessM: {
      value: params.thicknessM,
      unit: 'm',
      range: [params.thicknessM * 0.8, params.thicknessM * 1.25],
      basis: 'gdl_transport',
      conditions: `30 wt% wet-proofed carbon cloth + ${params.layers} PTFE diffusion layer(s)`,
      method: 'Nominal backing + PTFE coating stack thickness',
      status: 'literature_range',
      source: CHENG_LOGAN_2006_GDL_SRC,
      license: 'literature',
    },
    porosity: {
      value: params.porosity,
      unit: '1',
      range: [Math.max(0.2, params.porosity - 0.12), Math.min(0.88, params.porosity + 0.1)],
      basis: 'porous_void_fraction',
      conditions: 'Dry uncompressed GDL stack',
      method: 'Reduced-order two-film GDL transport parameter estimate',
      status: 'illustrative',
      source: `MFC Lab P1 blueprint §2.3 (${CHENG_LOGAN_2006_GDL_SRC} context)`,
      license: 'CC-BY-4.0',
    },
    tortuosity: {
      value: params.tortuosity,
      unit: '1',
      range: [1.5, 4.5],
      basis: 'gdl_transport',
      conditions: 'Effective gas-phase diffusion path tortuosity',
      method: 'Reduced-order porous-GDL transport estimate',
      status: 'illustrative',
      source: `MFC Lab P1 blueprint §2.3 (${CHENG_LOGAN_2006_GDL_SRC} context)`,
      license: 'CC-BY-4.0',
    },
    defaultWaterSaturation: {
      value: params.defaultWaterSaturation,
      unit: '1',
      range: [
        Math.max(0.03, Number((params.defaultWaterSaturation * 0.5).toFixed(3))),
        Math.min(0.35, Number((params.defaultWaterSaturation * 2.0).toFixed(3))),
      ],
      basis: 'gdl_transport',
      conditions: 'Normal non-flooded air-cathode operating pore water fraction s_w (catastrophic flooding s_w up to 0.95 remains selectable via Research Mode override)',
      method: 'Illustrative normal operational uncertainty envelope (separated from flooding failure validRange)',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §2.3',
      license: 'CC-BY-4.0',
    },
    catalystLiquidFilmM: {
      value: params.catalystLiquidFilmM,
      unit: 'm',
      range: [
        Number((params.catalystLiquidFilmM * 0.5).toPrecision(2)),
        Number((params.catalystLiquidFilmM * 2.0).toPrecision(2)),
      ],
      basis: 'gdl_transport',
      conditions: 'Wetted ionomer / catalyst-layer liquid film thickness δ_cl,liq under normal non-flooded operation (factor-of-2 operational uncertainty; severe flooding up to 500 µm available via Research Mode override)',
      method: 'Reduced-order L1 lumped liquid-film estimate (pending Issue #9 calibration)',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §2.3',
      license: 'CC-BY-4.0',
    },
    measuredOxygenTransferCoeffMPerS: {
      value: params.kO2MPerS,
      unit: 'm/s',
      basis: 'gdl_transport',
      conditions: 'Abiotic dissolved-oxygen mass transfer across air-cathode into deoxygenated water (25 °C)',
      method: 'DO probe reaeration measurement (converted from 10⁻³ cm/s to m/s)',
      status: 'measured',
      source: CHENG_LOGAN_2006_GDL_SRC,
      license: 'literature',
      note: 'Exact SI conversion of Cheng & Logan (2006) Table 1 measured k_O2; actively couples GDL crossover flux.',
    },
    contactAsrOhmM2: {
      value: params.contactAsrOhmM2,
      unit: 'Ω·m²',
      range: [5e-5, 5e-4],
      basis: 'projected_area',
      conditions: 'GDL backing + collector contact ASR',
      method: 'Illustrative projected-area contact estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2',
      license: 'CC-BY-4.0',
    },
    notes: params.notes,
    reference: CHENG_LOGAN_2006_GDL_SRC,
    license: 'literature',
  };
}

/**
 * Gas Diffusion Layer (GDL) catalogue actively wired into two-film gas/liquid O₂ transport
 * and decoupled O₂ crossover balance (Issue #5).
 */
export const GDL_CATALOG: readonly GasDiffusionLayerRecord[] = [
  makePtfeGdl({
    id: 'ptfe-4dl',
    name: 'PTFE-coated carbon cloth (4 diffusion layers)',
    layers: 4,
    thicknessM: 4.5e-4,
    porosity: 0.6,
    tortuosity: 2.2,
    defaultWaterSaturation: 0.12,
    catalystLiquidFilmM: 6.0e-6,
    kO2MPerS: 2.3e-5,
    contactAsrOhmM2: 1.5e-4,
    notes:
      'Standard 4-layer PTFE air-cathode GDL (Cheng & Logan 2006): balances high O₂ availability with low water weeping and reduced O₂ crossover.',
  }),
  makePtfeGdl({
    id: 'ptfe-0dl',
    name: 'Bare carbon cloth (0 PTFE diffusion layers)',
    layers: 0,
    thicknessM: 3.5e-4,
    porosity: 0.72,
    tortuosity: 1.8,
    defaultWaterSaturation: 0.1,
    catalystLiquidFilmM: 4.0e-6,
    kO2MPerS: 3.3e-5,
    contactAsrOhmM2: 1.0e-4,
    notes:
      'Uncoated cloth allows highest O₂ flux (j_lim,O2) but suffers highest O₂ crossover (lowering CE) and higher risk of water weeping/flooding.',
  }),
  makePtfeGdl({
    id: 'ptfe-2dl',
    name: 'PTFE-coated carbon cloth (2 diffusion layers)',
    layers: 2,
    thicknessM: 3.9e-4,
    porosity: 0.66,
    tortuosity: 2.0,
    defaultWaterSaturation: 0.11,
    catalystLiquidFilmM: 5.0e-6,
    kO2MPerS: 2.9e-5,
    contactAsrOhmM2: 1.2e-4,
    notes: 'Light PTFE diffusion coating — higher O₂ flux and crossover than 4-layer benchmark.',
  }),
  makePtfeGdl({
    id: 'ptfe-6dl',
    name: 'PTFE-coated carbon cloth (6 diffusion layers)',
    layers: 6,
    thicknessM: 5.4e-4,
    porosity: 0.5,
    tortuosity: 2.8,
    defaultWaterSaturation: 0.1,
    catalystLiquidFilmM: 1.1e-5,
    kO2MPerS: 1.5e-5,
    contactAsrOhmM2: 2.0e-4,
    notes: 'Thicker hydrophobic barrier lowers O₂ crossover further at the expense of lower j_lim,O2.',
  }),
  makePtfeGdl({
    id: 'ptfe-8dl',
    name: 'PTFE-coated carbon cloth (8 diffusion layers)',
    layers: 8,
    thicknessM: 6.5e-4,
    porosity: 0.42,
    tortuosity: 3.5,
    defaultWaterSaturation: 0.08,
    catalystLiquidFilmM: 1.8e-5,
    kO2MPerS: 0.6e-5,
    contactAsrOhmM2: 3.0e-4,
    notes: 'Heavy 8-layer PTFE barrier strongly suppresses crossover and constrains cathodic O₂ transport.',
  }),
  {
    id: 'rolled-ac-mesh',
    name: 'Rolled PTFE / activated-carbon GDL on stainless mesh',
    architecture: 'rolled-ac-mesh',
    ptfeDiffusionLayers: 1,
    thicknessM: {
      value: 5.5e-4,
      unit: 'm',
      range: [4.0e-4, 8.0e-4],
      basis: 'gdl_transport',
      conditions: 'Rolled carbon-black/PTFE diffusion layer pressed on SS mesh',
      method: 'Literature typical rolled air-cathode thickness',
      status: 'literature_range',
      source: 'Dong et al., Environ Sci Technol 2012, 46(23):13009-13015 (10.1021/es303619a)',
      license: 'literature',
    },
    porosity: {
      value: 0.55,
      unit: '1',
      range: [0.4, 0.7],
      basis: 'porous_void_fraction',
      conditions: 'Rolled hydrophobic diffusion layer',
      method: 'Reduced-order transport estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2 (Dong et al. 2012 context)',
      license: 'CC-BY-4.0',
    },
    tortuosity: {
      value: 2.8,
      unit: '1',
      range: [2.0, 4.0],
      basis: 'gdl_transport',
      conditions: 'Rolled PTFE/carbon-black diffusion layer',
      method: 'Reduced-order transport estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2',
      license: 'CC-BY-4.0',
    },
    defaultWaterSaturation: {
      value: 0.14,
      unit: '1',
      range: [0.07, 0.28],
      basis: 'gdl_transport',
      conditions: 'Normal non-flooded rolled cathode operating pore water saturation s_w (catastrophic flooding up to 0.95 selectable via Research Mode override)',
      method: 'Illustrative normal operational uncertainty envelope (separated from flooding failure validRange)',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2',
      license: 'CC-BY-4.0',
    },
    catalystLiquidFilmM: {
      value: 9.0e-6,
      unit: 'm',
      range: [4.5e-6, 1.8e-5],
      basis: 'gdl_transport',
      conditions: 'Wetted AC/PTFE catalyst boundary layer under normal non-flooded operation',
      method: 'Reduced-order L1 lumped liquid-film estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §2.3',
      license: 'CC-BY-4.0',
    },
    measuredOxygenTransferCoeffMPerS: unknownQuantity({
      unit: 'm/s',
      basis: 'gdl_transport',
      conditions: 'Abiotic O₂ transfer coefficient for rolled AC/PTFE diffusion layer',
      method: 'Depends on pressing pressure and PTFE:CB ratio; not standardized across studies',
      source: 'Dong et al., ES&T 2012 (10.1021/es303619a)',
      license: 'literature',
      note: 'Unknown primary value; L1 solver applies illustrative fallback 1.8×10⁻⁵ m/s until calibrated in Issue #9.',
    }),
    contactAsrOhmM2: {
      value: 2.0e-4,
      unit: 'Ω·m²',
      range: [1.0e-4, 5.0e-4],
      basis: 'projected_area',
      conditions: 'Pressed SS-mesh current collector contact',
      method: 'Illustrative estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2',
      license: 'CC-BY-4.0',
    },
    notes:
      'Scalable low-cost rolled activated-carbon/PTFE air-cathode architecture on stainless-steel mesh.',
    reference: 'Dong et al., ES&T 2012 (10.1021/es303619a)',
    license: 'literature',
  },
  {
    id: 'submerged-aqueous',
    name: 'Submerged aqueous cathode (no air GDL)',
    architecture: 'submerged-aqueous',
    ptfeDiffusionLayers: 0,
    thicknessM: {
      value: 0,
      unit: 'm',
      basis: 'gdl_transport',
      conditions: 'Aerated aqueous catholyte in Dual-Chamber H-Cell (no gas-diffusion backing)',
      method: 'Topology definition',
      status: 'measured',
      source: 'Dual-Chamber H-Cell submerged cathode geometry',
      license: 'CC-BY-4.0',
    },
    porosity: unknownQuantity({
      unit: '1',
      basis: 'porous_void_fraction',
      conditions: 'No gas-diffusion layer in submerged aqueous catholyte',
      method: 'Not applicable',
      source: 'Dual-Chamber H-Cell topology',
      license: 'CC-BY-4.0',
    }),
    tortuosity: unknownQuantity({
      unit: '1',
      basis: 'gdl_transport',
      conditions: 'No gas-diffusion layer in submerged aqueous catholyte',
      method: 'Not applicable',
      source: 'Dual-Chamber H-Cell topology',
      license: 'CC-BY-4.0',
    }),
    defaultWaterSaturation: {
      value: 1.0,
      unit: '1',
      basis: 'gdl_transport',
      conditions: 'Fully immersed in sparged aqueous catholyte',
      method: 'Topology boundary condition',
      status: 'measured',
      source: 'Dual-Chamber H-Cell topology',
      license: 'CC-BY-4.0',
    },
    catalystLiquidFilmM: {
      value: 6.0e-5,
      unit: 'm',
      range: [3.0e-5, 1.5e-4],
      basis: 'gdl_transport',
      conditions: 'Sparged aqueous liquid boundary layer δ_bl on submerged cathode',
      method: 'Reduced-order hydrodynamic boundary-layer estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §2.3',
      license: 'CC-BY-4.0',
    },
    measuredOxygenTransferCoeffMPerS: unknownQuantity({
      unit: 'm/s',
      basis: 'gdl_transport',
      conditions: 'Submerged H-Cell uses separator O₂ permeability + aqueous boundary layer',
      method: 'Determined by sparging hydrodynamics and separator membrane',
      source: 'Dual-Chamber H-Cell topology',
      license: 'CC-BY-4.0',
    }),
    contactAsrOhmM2: {
      value: 1.0e-4,
      unit: 'Ω·m²',
      range: [5e-5, 3e-4],
      basis: 'projected_area',
      conditions: 'Submerged electrode wire/clip contact',
      method: 'Illustrative estimate',
      status: 'illustrative',
      source: 'MFC Lab P1 blueprint §1.2',
      license: 'CC-BY-4.0',
    },
    notes:
      'Dual-chamber submerged cathode immersed in aerated catholyte; O₂ transport occurs through the aqueous boundary layer.',
    reference: 'Logan et al., ES&T 2006 (10.1021/es0605016)',
    license: 'literature',
  },
] as const;

/**
 * Catalogue-first Cathode Assembly Presets separating catalyst formulation, loading, and GDL.
 */
export const CATHODE_ASSEMBLY_PRESETS: readonly CathodeAssemblyPreset[] = [
  {
    id: 'air-ptc-05-4dl',
    name: 'Air-Cathode Benchmark: Pt/C (0.5 mg/cm²) + 4-layer PTFE GDL',
    topology: 'air-cathode-mfc',
    catalystFormulationId: 'pt-c',
    catalystLoadingMgPerCm2: 0.5,
    gdlId: 'ptfe-4dl',
    status: 'literature_range',
    source: CHENG_LOGAN_2006_GDL_SRC,
    license: 'literature',
    notes: 'Classic laboratory single-chamber air-cathode reference assembly (Cheng & Logan 2006).',
  },
  {
    id: 'air-fe-n-c-4dl',
    name: 'Non-PGM M–N–C: Fe–N–C (2.0 mg/cm²) + 4-layer PTFE GDL',
    topology: 'air-cathode-mfc',
    catalystFormulationId: 'fe-n-c',
    catalystLoadingMgPerCm2: 2.0,
    gdlId: 'ptfe-4dl',
    status: 'illustrative',
    source: `MFC Lab P1 blueprint §2.2; ${CHENG_LOGAN_2006_GDL_SRC}`,
    license: 'CC-BY-4.0',
    notes: 'Pyrolyzed Fe–N–C catalyst paired with 4-layer PTFE carbon cloth GDL.',
  },
  {
    id: 'air-mno2-4dl',
    name: 'Non-PGM Oxide: MnO₂ (3.0 mg/cm²) + 4-layer PTFE GDL',
    topology: 'air-cathode-mfc',
    catalystFormulationId: 'mno2',
    catalystLoadingMgPerCm2: 3.0,
    gdlId: 'ptfe-4dl',
    status: 'illustrative',
    source: `Roche, Katuri & Scott, J Appl Electrochem 2010, 40:13-21 (10.1007/s10800-009-9957-4); ${CHENG_LOGAN_2006_GDL_SRC}`,
    license: 'CC-BY-4.0',
    notes: 'Earth-abundant MnO₂ catalyst paired with 4-layer PTFE carbon cloth GDL.',
  },
  {
    id: 'air-ac-rolled',
    name: 'Scalable Wastewater: Rolled Activated Carbon (30 mg/cm²) + PTFE/SS Mesh',
    topology: 'air-cathode-mfc',
    catalystFormulationId: 'activated-carbon',
    catalystLoadingMgPerCm2: 30.0,
    gdlId: 'rolled-ac-mesh',
    status: 'illustrative',
    source: `Dong et al., ES&T 2012; ${MESS_MATERIALS_SRC}`,
    license: 'CC-BY-4.0',
    notes: 'Precious-metal-free rolled activated-carbon cathode architecture for long-term wastewater operation.',
  },
  {
    id: 'hcell-ptc-submerged',
    name: 'H-Cell Submerged: Pt/C (0.5 mg/cm²) in Aerated Catholyte',
    topology: 'dual-chamber-hcell',
    catalystFormulationId: 'pt-c',
    catalystLoadingMgPerCm2: 0.5,
    gdlId: 'submerged-aqueous',
    status: 'literature_range',
    source: 'Logan et al., ES&T 2006 (10.1021/es0605016)',
    license: 'literature',
    notes: 'Standard dual-chamber submerged Pt/C cathode without air-side GDL.',
  },
  {
    id: 'hcell-bare-carbon-felt-submerged',
    name: 'H-Cell Submerged: Bare Carbon Felt (No Catalyst)',
    topology: 'dual-chamber-hcell',
    catalystFormulationId: 'bare-carbon-felt',
    catalystLoadingMgPerCm2: null,
    gdlId: 'submerged-aqueous',
    status: 'illustrative',
    source:
      'Asensio et al., J Electroanal Chem 2017, 785:235-240 (10.1016/j.jelechem.2016.12.045, literature context)',
    license: 'CC-BY-4.0',
    notes:
      'Low-cost uncatalyzed bare carbon felt cathode submerged in aerated H-Cell catholyte (zero deposited catalyst loading; explicitly illustrative uncatalyzed carbon ORR reference).',
  },
] as const;

export const MEMBRANE_MATERIALS: readonly MembraneMaterialRecord[] = [
  {
    id: 'nafion-117',
    name: 'Nafion 117 (PEM)',
    namePl: 'Nafion 117 (membrana PEM)',
    areaSpecificResistanceOhmM2: {
      value: 0.0045,
      unit: 'Ω·m²',
      range: [0.0025, 0.007],
      basis: 'membrane_ionic',
      conditions: 'Hydrated PEM in neutral 50 mM PBS / municipal wastewater (~25 °C), reference thickness 183 µm (dry nominal)',
      method: 'Illustrative neutral-pH membrane resistance (~45 Ω·cm²); no primary EIS value isolating the membrane was found',
      status: 'illustrative',
      source: 'Logan et al., ES&T 2006 (10.1021/es0605016) context; bound: Kim et al., ES&T 2007, 41(3):1004-1009 (10.1021/es062202m)',
      license: 'literature',
      note: 'Kim et al. (2007) measured 84±4 Ω with Nafion 117 vs 84±3 Ω without a membrane in air-cathode cube MFCs (7 cm² membrane, 50 mM PBS), i.e. the membrane contribution was below EIS resolution (≲ ~10 Ω ⇒ ≲ ~70 Ω·cm² at 2σ). The default is consistent with that bound but is not a direct measurement.',
    },
    oxygenCrossoverFactor: {
      value: 0.08,
      unit: '1',
      range: [0.04, 0.14],
      basis: 'membrane_ionic',
      conditions: 'Legacy dimensionless O₂ crossover reference (superseded by SI oxygenPermeabilityMPerS)',
      method: 'Illustrative L1 scaling proxy',
      status: 'illustrative',
      source: 'Logan et al., ES&T 2006; Kim et al., ES&T 2007 context',
      license: 'CC-BY-4.0',
    },
    oxygenPermeabilityMPerS: {
      value: 1.3e-6,
      unit: 'm/s',
      range: [0.65e-6, 2.6e-6],
      basis: 'membrane_ionic',
      conditions:
        'Hydrated Nafion 117 (manufacturer thickness 0.019 cm) between a deoxygenated and an air-saturated chamber; temperature not reported (MFCs operated at 30 °C)',
      method: 'Two-chamber dissolved-oxygen permeation (DO probe); k_O = 1.3 × 10⁻⁴ cm/s, D_O = 2.4 × 10⁻⁶ cm²/s',
      status: 'measured',
      source: 'Kim et al., ES&T 2007, 41(3):1004-1009 (10.1021/es062202m); J.R. Kim PhD thesis, Penn State 2006, Table 5.1',
      license: 'literature',
      note: 'Previous catalogue value 2.0 × 10⁻⁶ m/s was not traceable to the cited study and was corrected to the published 1.3 × 10⁻⁶ m/s. The ±factor-2 range reflects the spread of Nafion 117 values across MFC studies (Oliot et al., Appl Energy 2016, 183:1682-1704) and is illustrative.',
    },
    costPerSquareMeterUsd: {
      value: 1400,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Commercial perfluorosulfonic acid sheet reference price',
      method: 'Vendor catalog reference',
      status: 'illustrative',
      source: 'Commercial Nafion 117 reference',
      license: 'CC-BY-4.0',
    },
    thickness: {
      reference: {
        value: 183e-6,
        unit: 'm',
        range: [175e-6, 190e-6],
        basis: 'membrane_ionic',
        conditions: 'Nafion 117, dry nominal (manufacturer); hydrated sheets swell by roughly 10–15 %',
        method: 'Manufacturer nominal thickness (7 mil); Kim et al. 2007 list 0.019 cm',
        status: 'measured',
        source: 'Chemours Nafion N115/N117/N1110 product bulletin; Kim et al., ES&T 2007 (10.1021/es062202m)',
        license: 'literature',
      },
      state: 'dry_nominal',
      scaling: {
        adjustableRangeM: [51e-6, 183e-6],
        rangeBasis:
          'Extruded Nafion 1100 EW series N112 (51 µm) – N117 (183 µm) characterised by Slade et al., J Electrochem Soc 2002, 149(12):A1556-A1564',
        thicknessIndependentAsrFraction: {
          value: 0.96,
          unit: '1',
          range: [0.93, 0.99],
          basis: 'membrane_ionic',
          conditions:
            'Neutral-pH MFC electrolyte; Na⁺-form Nafion 117 impedance spectroscopy at 98% RH (20 °C, λ ≈ 10) gives σ_bulk = 1.1 × 10⁻² S/cm = 1.1 S/m (≈1.7 Ω·cm² over 183 µm of the 45 Ω·cm² illustrative reference ASR; PFG-NMR Nernst–Einstein estimate is 2.0 S/m)',
          method: 'Derived: φ = 1 − (L_ref / σ_bulk,Na⁺) / ASR_ref (bulk path ∝ L, remainder held fixed)',
          status: 'illustrative',
          source:
            'σ_bulk: Volkov, Chernyak, Gnezdilov & Skirda, Solid State Ionics 2021, 364:115627 (10.1016/j.ssi.2021.115627; Na⁺-form Nafion 117 impedance spectroscopy at 98% RH: 1.1 × 10⁻² S/cm = 1.1 S/m; PFG-NMR Nernst–Einstein: 2.0 S/m); ASR_ref: this catalogue (illustrative)',
          license: 'literature',
          note: 'Bulk cation conduction through Nafion is only a few percent of the neutral-pH reference ASR, so thinning the membrane mainly increases O₂ crossover and barely lowers ionic resistance. Immersed membranes conduct better than at 98% RH (λ ≈ 10), so φ is a lower bound. Slade et al. (2002) acid-form data (φ ≈ 0.22) describe H⁺-form Nafion in 1 M H₂SO₄ and are not transferable.',
        },
      },
    },
    color: '#c7d2fe',
    reference: 'Logan et al., ES&T 2006 (illustrative neutral-pH ASR)',
    license: 'literature',
  },
  {
    id: 'ultrex-cmi7000',
    name: 'Ultrex CMI-7000 (CEM)',
    namePl: 'Ultrex CMI-7000 (kationowymienna)',
    areaSpecificResistanceOhmM2: {
      value: 0.0065,
      unit: 'Ω·m²',
      range: [0.004, 0.0095],
      basis: 'membrane_ionic',
      conditions: 'Hydrated CEM in neutral PBS / wastewater (~25 °C), as supplied 0.45 mm',
      method: 'Illustrative neutral-pH separator resistance (~65 Ω·cm²); manufacturer quotes < 30 Ω·cm² in 0.5 M NaCl',
      status: 'illustrative',
      source: 'Kim et al., ES&T 2007, 41(3):1004-1009 (10.1021/es062202m) (bound only); Membranes International CMI-7000S specification',
      license: 'literature',
      note: 'Kim et al. (2007) measured 84±2 Ω with CMI-7000 vs 84±3 Ω without a membrane in air-cathode cube MFCs (7 cm²), so the membrane share was not resolved. Dilute buffer raises resistance relative to the 0.5 M NaCl datasheet condition.',
    },
    oxygenCrossoverFactor: {
      value: 0.06,
      unit: '1',
      range: [0.03, 0.1],
      basis: 'membrane_ionic',
      conditions: 'Legacy dimensionless O₂ crossover reference (superseded by SI oxygenPermeabilityMPerS)',
      method: 'Illustrative L1 scaling proxy',
      status: 'illustrative',
      source: 'Kim et al., ES&T 2007 (10.1021/es062202m)',
      license: 'CC-BY-4.0',
    },
    oxygenPermeabilityMPerS: {
      value: 0.94e-6,
      unit: 'm/s',
      range: [0.5e-6, 2.0e-6],
      basis: 'membrane_ionic',
      conditions:
        'Hydrated Ultrex CMI-7000 (measured thickness 0.046 cm) dissolved-O₂ mass-transfer coefficient between deoxygenated and air-saturated chambers',
      method:
        'Two-chamber dissolved-oxygen permeation (DO probe); Kim et al. (2007) Table 1: k_O = 0.94 × 10⁻⁴ cm/s, D_O = 4.3 × 10⁻⁶ cm²/s, L = 0.046 cm',
      status: 'measured',
      source: 'Kim et al., ES&T 2007, 41(3):1004-1009 (10.1021/es062202m), Table 1',
      license: 'literature',
      note: 'Corrected from previous 1.2 × 10⁻⁶ m/s (+27.7% inflation) to Kim et al. (2007) Table 1 measured k_O = 0.94 × 10⁻⁴ cm/s = 0.94 × 10⁻⁶ m/s (D_O = 4.3 × 10⁻⁶ cm²/s, L = 0.046 cm). Range is illustrative across MFC studies.',
    },
    costPerSquareMeterUsd: {
      value: 80,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Commercial CEM sheet reference price',
      method: 'Vendor catalog reference',
      status: 'illustrative',
      source: 'Membranes International CMI-7000 reference',
      license: 'CC-BY-4.0',
    },
    thickness: {
      reference: {
        value: 450e-6,
        unit: 'm',
        range: [425e-6, 475e-6],
        basis: 'membrane_ionic',
        conditions: 'Ultrex CMI-7000, as supplied (reinforced heterogeneous cation-exchange sheet)',
        method: 'Manufacturer specification 0.45 ± 0.025 mm; Kim et al. 2007 list 0.046 cm',
        status: 'measured',
        source: 'Membranes International CMI-7000S technical specification; Kim et al., ES&T 2007 (10.1021/es062202m)',
        license: 'literature',
      },
      state: 'as_supplied',
      scaling: null,
    },
    color: '#cbd5e1',
    reference: 'Kim et al., ES&T 2007 (illustrative neutral-pH ASR)',
    license: 'literature',
  },
  {
    id: 'ceramic-terracotta',
    name: 'Porous Ceramic Separator',
    namePl: 'Separator ceramiczny (terakota)',
    areaSpecificResistanceOhmM2: {
      value: (4.0e-3 * 2.5) / (0.22 * 0.8),
      unit: 'Ω·m²',
      range: [0.024, 0.12],
      basis: 'membrane_ionic',
      conditions:
        'Fired porous terracotta/earthenware separator (L_ref = 4.0 mm wall, ε = 0.22, τ = 2.5) saturated with neutral reference electrolyte σ_ref = 0.8 S/m at 25 °C',
      method:
        'Porous-medium pore conduction ASR_ref = L_ref · τ / (ε · σ_ref) = 0.0568 Ω·m² (568 Ω·cm²); scales inversely with operating pore electrolyte conductivity σ_elec(T)',
      status: 'illustrative',
      source:
        'Behera & Ghangrekar, Water Sci Technol 2011, 64(12):2468-2473 (10.2166/wst.2011.822); Winfield et al., Bioprocess Biosyst Eng 2013, 36:1913-1921 (10.1007/s00449-013-0967-6); Behera et al., Bioresour Technol 2010 (10.1016/j.biortech.2009.07.089)',
      license: 'literature',
      note: 'Reconciled with porous-medium transport law R = L·τ/(ε·σ_elec(T)·A_mem) at L_ref = 4 mm, ε = 0.22, τ = 2.5, σ_ref = 0.8 S/m (replacing prior inconsistent 0.0085 Ω·m² that implied physically impossible τ/ε = 1.7 for fired clay). Uses σ_elec(T) directly with zero Arrhenius double-counting; clay type, firing, and hydration strongly shift real ASR.',
    },
    oxygenCrossoverFactor: {
      value: 0.14,
      unit: '1',
      range: [0.08, 0.22],
      basis: 'membrane_ionic',
      conditions: 'Legacy dimensionless O₂ crossover reference (superseded by SI oxygenPermeabilityMPerS)',
      method: 'Illustrative L1 scaling proxy',
      status: 'illustrative',
      source: 'Behera et al., Bioresour Technol 2010',
      license: 'CC-BY-4.0',
    },
    oxygenPermeabilityMPerS: {
      value: 4.5e-6,
      unit: 'm/s',
      range: [2.0e-6, 9.0e-6],
      basis: 'membrane_ionic',
      conditions: 'Macroporous terracotta clay separator (~4 mm wall) dissolved-O₂ transfer coefficient',
      method: 'Illustrative porous-wall diffusivity estimate',
      status: 'illustrative',
      source: 'Behera et al., Bioresour Technol 2010 (10.1016/j.biortech.2009.07.089)',
      license: 'CC-BY-4.0',
    },
    costPerSquareMeterUsd: {
      value: 15,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Low-cost fired clay separator estimate',
      method: 'Literature cost estimate',
      status: 'illustrative',
      source: 'Behera et al., Bioresour Technol 2010',
      license: 'CC-BY-4.0',
    },
    thickness: {
      reference: {
        value: 4.0e-3,
        unit: 'm',
        range: [3.0e-3, 5.0e-3],
        basis: 'membrane_ionic',
        conditions: 'Fired earthenware/terracotta wall used as separator; reference wall for the illustrative porous ASR',
        method: 'Illustrative reference wall thickness within reported earthen-pot MFC walls',
        status: 'illustrative',
        source: 'Behera & Ghangrekar, Water Sci Technol 2011, 64(12):2468-2473 (10.2166/wst.2011.822)',
        license: 'literature',
      },
      state: 'as_supplied',
      scaling: {
        adjustableRangeM: [3.0e-3, 8.5e-3],
        rangeBasis:
          'Earthen-pot separator walls of 3, 5, 7 and 8.5 mm tested by Behera & Ghangrekar (2011), where internal resistance increased with wall thickness',
        thicknessIndependentAsrFraction: {
          value: 0,
          unit: '1',
          basis: 'membrane_ionic',
          conditions: 'Macroporous electrolyte-filled ceramic: ionic path through pores, no dense skin layer assumed',
          method: 'Porous-medium assumption R = L·τ / (ε·σ_elec(T)·A) at fixed microstructure',
          status: 'illustrative',
          source: 'Behera & Ghangrekar, Water Sci Technol 2011 (qualitative trend only)',
          license: 'literature',
          note: 'Clay type, porosity and firing change ASR more than thickness does (Winfield et al. 2013 compared 4, 8 and 18 mm walls); this law holds the ceramic microstructure fixed and does not rank clays.',
        },
      },
    },
    porousTransport: {
      ionicConductionMode: 'pore_electrolyte',
      openPorosity: {
        value: 0.22,
        unit: '1',
        range: [0.15, 0.27],
        basis: 'porous_void_fraction',
        conditions: 'Fired unglazed terracotta/earthenware separator wall saturated in aqueous electrolyte',
        method:
          'Illustrative representative open porosity spanning denser terracotta (~14–18%) and more porous earthenware (~22–27%)',
        status: 'illustrative',
        source:
          'Winfield et al., Bioprocess Biosyst Eng 2013, 36:1913-1921 (10.1007/s00449-013-0967-6); Behera & Ghangrekar, Water Sci Technol 2011 (10.2166/wst.2011.822)',
        license: 'literature',
        note: 'Primary clay porosity varies strongly with mineral composition and firing temperature (>1030 °C vitrification reduces open pores).',
      },
      tortuosity: {
        value: 2.5,
        unit: '1',
        range: [1.8, 3.6],
        basis: 'membrane_ionic',
        conditions: 'Consolidated fired-clay pore network for aqueous ion migration',
        method: 'Illustrative Bruggeman-consistent porous ceramic tortuosity (consistent with R = L·τ/(ε·σ·A))',
        status: 'illustrative',
        source:
          'MFC Lab Issue #62 porous-medium model (Behera & Ghangrekar 2011 / Winfield et al. 2013 context)',
        license: 'CC-BY-4.0',
        note: 'Effective ionic tortuosity τ is an illustrative porous-medium bound pending EIS calibration on a specific clay batch.',
      },
      referenceElectrolyteConductivitySPerM: {
        value: 0.8,
        unit: 'S/m',
        range: [0.5, 1.0],
        basis: 'membrane_ionic',
        conditions: 'Neutral ~50 mM PBS / municipal wastewater pore-filling electrolyte at 25 °C',
        method: 'Reference electrolyte anchoring ASR_ref = L_ref · τ / (ε · σ_ref) = 0.0568 Ω·m²',
        status: 'illustrative',
        source:
          'Behera & Ghangrekar, Water Sci Technol 2011 (10.2166/wst.2011.822); Logan et al. 2006 PBS reference',
        license: 'CC-BY-4.0',
        note: 'Solver scales porous ceramic resistance using operating electrolyte conductivity σ_elec(T) directly without applying a second Arrhenius factor.',
      },
      applicabilityNote:
        'Applies strictly to fully wetted, electrolyte-filled porous ceramic walls (R = L·τ/(ε·σ_elec(T)·A_mem)) without double-counting temperature scaling. Does NOT model clay-specific surface conduction, partial drying, osmotic water seepage, salt precipitation, or transmembrane pH splitting (#26); not applicable to dense polymer IEMs.',
    },
    color: '#c27a56',
    reference: 'Behera & Ghangrekar, Water Sci Technol 2011; Winfield et al., 2013 (illustrative)',
    license: 'literature',
  },
  {
    id: 'membraneless',
    name: 'Membraneless (Open electrolyte)',
    namePl: 'Bezmembranowe (otwarty elektrolit)',
    areaSpecificResistanceOhmM2: {
      value: 0.0,
      unit: 'Ω·m²',
      basis: 'membrane_ionic',
      conditions: 'Single-chamber open electrolyte (zero separator resistance)',
      method: 'Exact geometric definition',
      status: 'measured',
      source: 'Liu & Logan, ES&T 2004, 38(14):4040-4046 (10.1021/es0499344)',
      license: 'literature',
    },
    oxygenCrossoverFactor: {
      value: 0.24,
      unit: '1',
      range: [0.12, 0.42],
      basis: 'membrane_ionic',
      conditions: 'Legacy dimensionless O₂ crossover reference (superseded by GDL k_O2 + electrolyte dispersion)',
      method: 'Illustrative L1 scaling proxy',
      status: 'illustrative',
      source: 'Liu & Logan, ES&T 2004 (10.1021/es0499344)',
      license: 'CC-BY-4.0',
    },
    oxygenPermeabilityMPerS: unknownQuantity({
      unit: 'm/s',
      basis: 'membrane_ionic',
      conditions: 'Open single-chamber electrolyte (no membrane; crossover governed by GDL k_O2 + spacing)',
      method: 'Not applicable (membraneless)',
      source: 'Liu & Logan, ES&T 2004 (10.1021/es0499344)',
      license: 'CC-BY-4.0',
      note: 'In membraneless air-cathode cells, O₂ crossover is computed from GDL k_O2 in series with electrolyte dispersion.',
    }),
    costPerSquareMeterUsd: {
      value: 0,
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'No ion-exchange membrane',
      method: 'Exact definition',
      status: 'measured',
      source: 'Liu & Logan, ES&T 2004',
      license: 'CC-BY-4.0',
    },
    thickness: {
      reference: unknownQuantity({
        unit: 'm',
        basis: 'membrane_ionic',
        conditions: 'No separator',
        method: 'Not applicable (membraneless)',
        source: 'Liu & Logan, ES&T 2004 (10.1021/es0499344)',
        license: 'CC-BY-4.0',
        note: 'Membraneless cells have no separator thickness; spacing and the GDL govern ionic path and O₂ crossover.',
      }),
      state: 'not_applicable',
      scaling: null,
    },
    color: '#93c5fd',
    reference: 'Liu & Logan, ES&T 2004 (air-cathode membraneless MFC)',
    license: 'literature',
  },
] as const;

const ANODE_BY_ID = new Map(ANODE_MATERIALS.map((m) => [m.id, m]));
const CATHODE_BY_ID = new Map(CATHODE_CATALYST_FORMULATIONS.map((m) => [m.id, m]));
const TREATMENT_BY_ID = new Map(SURFACE_TREATMENTS.map((t) => [t.id, t]));
const ANODE_TREATMENT_BY_ID = new Map(ANODE_SURFACE_TREATMENTS.map((t) => [t.id, t]));
const MEMBRANE_BY_ID = new Map(MEMBRANE_MATERIALS.map((m) => [m.id, m]));
const GDL_BY_ID = new Map(GDL_CATALOG.map((g) => [g.id, g]));
const ASSEMBLY_PRESET_BY_ID = new Map(CATHODE_ASSEMBLY_PRESETS.map((p) => [p.id, p]));

export interface BuiltInPorousAnodeDefaults {
  readonly porosity: number;
  readonly tortuosity: number;
  readonly volumetricAreaM2PerM3: number;
  readonly effectiveConductivitySPerM: number;
}

/**
 * Single source of truth for built-in material porous L2 defaults (consumed by both
 * `l2PorousAnode.ts` and custom-anode baseline inheritance — zero duplicated numbers).
 */
export function getBuiltInPorousAnodeDefaults(
  anodeId: string,
  structureClass: string,
  asrOhmM2: number,
  bioAccessFactor: number
): BuiltInPorousAnodeDefaults {
  if (anodeId === 'stainless-mesh') {
    return {
      porosity: 0.75,
      tortuosity: 1.4,
      volumetricAreaM2PerM3: 1800,
      effectiveConductivitySPerM: 2000,
    };
  }
  if (anodeId === 'biochar') {
    return {
      porosity: 0.48,
      tortuosity: 2.6,
      volumetricAreaM2PerM3: 2400,
      effectiveConductivitySPerM: 2.5,
    };
  }

  switch (structureClass) {
    case 'felt':
      return {
        porosity: 0.92,
        tortuosity: 1.5,
        volumetricAreaM2PerM3: 8000,
        effectiveConductivitySPerM: 6,
      };
    case 'brush':
      return {
        porosity: 0.95,
        tortuosity: 1.35,
        volumetricAreaM2PerM3: 7100,
        effectiveConductivitySPerM: 120,
      };
    case 'foam':
      return {
        porosity: 0.9,
        tortuosity: 1.45,
        volumetricAreaM2PerM3: 9000,
        effectiveConductivitySPerM: 150,
      };
    case 'cloth':
      return {
        porosity: 0.78,
        tortuosity: 1.9,
        volumetricAreaM2PerM3: 4500,
        effectiveConductivitySPerM: 90,
      };
    case 'paper':
      return {
        porosity: 0.78,
        tortuosity: 2.1,
        volumetricAreaM2PerM3: 3500,
        effectiveConductivitySPerM: 110,
      };
    case 'granular':
      return {
        porosity: 0.45,
        tortuosity: 2.5,
        volumetricAreaM2PerM3: 3200,
        effectiveConductivitySPerM: 12,
      };
    case 'coated': {
      const asrScale = 0.00015 / Math.max(2e-5, asrOhmM2);
      return {
        porosity: 0.75,
        tortuosity: 1.8,
        volumetricAreaM2PerM3: Math.round(
          4800 * Math.max(0.6, Math.min(1.5, bioAccessFactor / 2.5))
        ),
        effectiveConductivitySPerM: Math.min(600, Math.max(40, 140 * asrScale)),
      };
    }
    case 'planar':
    default:
      return {
        porosity: 0.0,
        tortuosity: 2.8,
        volumetricAreaM2PerM3: 0,
        effectiveConductivitySPerM: 500,
      };
  }
}

export type AnodeCompressibilityClass = 'compressible_fibrous' | 'incompressible_rigid';

export type AnodeThicknessMeasurementBasis =
  | 'dry_nominal'
  | 'wet_uncompressed'
  | 'as_supplied';

export type OperationalAnodeThicknessState = 'uncompressed' | 'compressed';

/**
 * Physical compressibility & thickness-basis provenance specification for anode electrodes (Issue #63).
 *
 * Distinguishes physically compressible fibrous/sponge/felt porous media from fixed/rigid
 * plates, meshes, brushes, metal foams, and granular beds so ordinary UI hides meaningless
 * compression toggles and the solver conserves solid volume:
 *   L_eff = λ · L_0,   1 − ε_eff = (1 − ε_0) / λ   ⇒   V_mat = A_a · L_eff · (1 − ε_eff) = const
 * `dry_nominal` and `wet_uncompressed` remain backward-compatible stored states with identical
 * operational behavior (`'uncompressed'`), while `referenceMeasurementBasis` documents how L_ref
 * was reported without implying a wetting transient model.
 */
export interface AnodeCompressibilitySpec {
  readonly compressible: boolean;
  readonly compressibilityClass: AnodeCompressibilityClass;
  readonly referenceMeasurementBasis: AnodeThicknessMeasurementBasis;
  readonly illustrativeCompressionThicknessRatio: number;
  readonly illustrativeTortuosityMultiplier: number;
  readonly illustrativeConductivityMultiplier: number;
  readonly status: ValueProvenanceStatus;
  readonly source: string;
  readonly note: string;
}

export interface AnodeThicknessDomain {
  readonly referenceThicknessM: number;
  readonly adjustable: boolean;
  readonly adjustableRangeM: readonly [number, number] | null;
  readonly fixedState: CustomAnodeThicknessBasis | null;
  readonly defaultState: CustomAnodeThicknessBasis;
  readonly noteKey?: 'carbonCloth' | 'carbonPaper' | 'graphitePlate';
  readonly basisNote: string;
  readonly compressibility: AnodeCompressibilitySpec;
}

const COMPRESSIBLE_BUILT_IN_ANODE_IDS: ReadonlySet<string> = new Set([
  'carbon-felt',
  'pda-fe3o4-cf',
  'durian-shell-ppy',
  'pani-cnt-sponge',
  'graphene-foam',
  'carbon-foam',
]);

function makeCompressibleFibrousSpec(
  referenceMeasurementBasis: AnodeThicknessMeasurementBasis,
  note: string
): AnodeCompressibilitySpec {
  return Object.freeze({
    compressible: true,
    compressibilityClass: 'compressible_fibrous',
    referenceMeasurementBasis,
    illustrativeCompressionThicknessRatio: 0.75,
    illustrativeTortuosityMultiplier: 1.18,
    illustrativeConductivityMultiplier: 1 / 0.75,
    status: 'illustrative',
    source: 'MFC Lab Issue #63 solid-volume-conserving clamping compression law (Ahn & Logan 2013 context)',
    note,
  });
}

function makeIncompressibleRigidSpec(
  referenceMeasurementBasis: AnodeThicknessMeasurementBasis,
  note: string
): AnodeCompressibilitySpec {
  return Object.freeze({
    compressible: false,
    compressibilityClass: 'incompressible_rigid',
    referenceMeasurementBasis,
    illustrativeCompressionThicknessRatio: 1.0,
    illustrativeTortuosityMultiplier: 1.0,
    illustrativeConductivityMultiplier: 1.0,
    status: 'measured',
    source: 'Rigid/fixed electrode geometry invariant under clamping',
    note,
  });
}

/**
 * Maps stored `AnodeThicknessState` (including legacy `'dry_nominal'`) to the simplified
 * everyday operational state (`'uncompressed' | 'compressed'`) without mutating persisted manifests.
 */
export function normalizeOperationalAnodeThicknessState(
  state: CustomAnodeThicknessBasis | null | undefined
): OperationalAnodeThicknessState {
  return state === 'compressed_in_cell' ? 'compressed' : 'uncompressed';
}

const FIXED_BUILT_IN_ANODE_THICKNESS: Readonly<Record<string, AnodeThicknessDomain>> = {
  'carbon-cloth': Object.freeze({
    referenceThicknessM: 0.00035,
    adjustable: false,
    adjustableRangeM: null,
    fixedState: 'wet_uncompressed',
    defaultState: 'wet_uncompressed',
    noteKey: 'carbonCloth',
    basisNote:
      'Commercial woven carbon-cloth sheet (reference 0.35 mm, as supplied): no documented adjustable thickness domain.',
    compressibility: makeIncompressibleRigidSpec(
      'as_supplied',
      'Thin commercial woven carbon-cloth sheet (0.35 mm as supplied); fixed-sheet thickness with no separate clamping compression law.'
    ),
  }),
  'carbon-paper': Object.freeze({
    referenceThicknessM: 0.00019,
    adjustable: false,
    adjustableRangeM: null,
    fixedState: 'wet_uncompressed',
    defaultState: 'wet_uncompressed',
    noteKey: 'carbonPaper',
    basisNote:
      'Commercial Toray TGP-H carbon-paper sheet (reference 0.19 mm, as supplied): no documented adjustable thickness domain.',
    compressibility: makeIncompressibleRigidSpec(
      'as_supplied',
      'Resin-bonded rigid Toray carbon-paper sheet (0.19 mm as supplied); incompressible fixed sheet.'
    ),
  }),
  'graphite-plate': Object.freeze({
    referenceThicknessM: 0.003,
    adjustable: false,
    adjustableRangeM: null,
    fixedState: 'dry_nominal',
    defaultState: 'dry_nominal',
    noteKey: 'graphitePlate',
    basisNote:
      'Dense planar solid graphite plate (reference 3.0 mm, dry nominal; ε = 0, incompressible): no porous thickness-compression law applies.',
    compressibility: makeIncompressibleRigidSpec(
      'dry_nominal',
      'Dense impermeable solid graphite plate (ε = 0, dry nominal); invariant under clamping.'
    ),
  }),
};

function computeBuiltInAnodeThicknessDomain(material: AnodeMaterialRecord): AnodeThicknessDomain {
  const fixed = FIXED_BUILT_IN_ANODE_THICKNESS[material.id];
  if (fixed) return fixed;

  const isCompressible = COMPRESSIBLE_BUILT_IN_ANODE_IDS.has(material.id);

  if (material.id === 'carbon-felt') {
    return Object.freeze({
      referenceThicknessM: 0.0064,
      adjustable: true,
      adjustableRangeM: Object.freeze([0.0005, CUSTOM_ANODE_THICKNESS_MAX_M] as const),
      fixedState: null,
      defaultState: 'wet_uncompressed',
      basisNote:
        'PAN-derived porous carbon felt (Ahn & Logan 2013 tested 3.2–12.7 mm; adjustable 0.5–30 mm wet uncompressed/compressed).',
      compressibility: makeCompressibleFibrousSpec(
        'wet_uncompressed',
        'Compliant non-woven PAN carbon felt: clamping compression reduces thickness by λ = 0.75 while conserving solid volume V_mat = A_a·L·(1−ε).'
      ),
    });
  }
  if (material.id === 'graphite-brush') {
    return Object.freeze({
      referenceThicknessM: 0.0064,
      adjustable: true,
      adjustableRangeM: Object.freeze([0.0005, CUSTOM_ANODE_THICKNESS_MAX_M] as const),
      fixedState: null,
      defaultState: 'wet_uncompressed',
      basisNote:
        'Twisted 3D graphite fiber brush effective depth (adjustable 0.5–30 mm, wet uncompressed).',
      compressibility: makeIncompressibleRigidSpec(
        'wet_uncompressed',
        'Free-standing twisted graphite fiber brush on Ti core; not clamped as a compressed felt pad.'
      ),
    });
  }

  const refByClass =
    material.structureClass === 'felt' ||
    material.structureClass === 'brush' ||
    material.structureClass === 'foam' ||
    material.structureClass === 'granular'
      ? 0.0064
      : material.structureClass === 'paper'
        ? 0.00019
        : material.structureClass === 'planar'
          ? 0.003
          : 0.0012;

  const refBasis: AnodeThicknessMeasurementBasis =
    material.id === 'stainless-mesh'
      ? 'as_supplied'
      : material.structureClass === 'planar'
        ? 'dry_nominal'
        : 'wet_uncompressed';

  const compressibility = isCompressible
    ? makeCompressibleFibrousSpec(
        refBasis,
        `Compliant porous ${material.structureClass} scaffold: clamping compression uses illustrative λ = 0.75 with exact solid-volume conservation.`
      )
    : makeIncompressibleRigidSpec(
        refBasis,
        `Rigid / non-clamped ${material.structureClass} electrode (${material.id}): invariant under clamping compression.`
      );

  return Object.freeze({
    referenceThicknessM: refByClass,
    adjustable: true,
    adjustableRangeM: Object.freeze([0.0002, CUSTOM_ANODE_THICKNESS_MAX_M] as const),
    fixedState: null,
    defaultState: 'wet_uncompressed',
    basisNote: 'Adjustable porous/structured anode thickness domain (0.2–30 mm).',
    compressibility,
  });
}

const BUILT_IN_ANODE_THICKNESS_DOMAIN_BY_ID: ReadonlyMap<string, AnodeThicknessDomain> = new Map(
  ANODE_MATERIALS.map((m) => [m.id, computeBuiltInAnodeThicknessDomain(m)])
);

function getBuiltInAnodeThicknessDomain(material: AnodeMaterialRecord): AnodeThicknessDomain {
  return BUILT_IN_ANODE_THICKNESS_DOMAIN_BY_ID.get(material.id) ?? computeBuiltInAnodeThicknessDomain(material);
}

/**
 * Returns the canonical reference thickness L_ref [m] for a built-in catalog anode ID,
 * or `null` if the ID is not a built-in anode. Single source of truth for custom-anode
 * fallback thickness validation (#50).
 */
export function getBuiltInAnodeReferenceThicknessM(builtInId: string): number | null {
  const rec = ANODE_BY_ID.get(builtInId);
  if (!rec) return null;
  return getBuiltInAnodeThicknessDomain(rec).referenceThicknessM;
}

export type CustomAnodeBasisParamKey = CustomAnodeSolverParamKey | 'betSpecificAreaM2PerG';

/**
 * Canonical allowed physical normalization / measurement bases per custom anode parameter (#50).
 * Rejects incompatible bases (e.g. `BET_N2` or `ECSA` on `exchangeCurrentDensityApm2`, or
 * `bulk_solid` on `effectiveSolidConductivitySPerM`) instead of silently overwriting `basis`.
 */
export const CANONICAL_CUSTOM_ANODE_ALLOWED_BASES: Readonly<
  Record<CustomAnodeBasisParamKey, readonly string[]>
> = Object.freeze({
  exchangeCurrentDensityApm2: Object.freeze(['projected_area']),
  transferCoefficientAlpha: Object.freeze(['kinetic_apparent']),
  bioAccessibleAreaFactor: Object.freeze(['bio_accessible_ratio']),
  areaSpecificResistanceOhmM2: Object.freeze(['projected_area']),
  contactResistanceOhmM2: Object.freeze(['projected_area']),
  porosity: Object.freeze(['porous_void_fraction']),
  tortuosity: Object.freeze(['porous_void_fraction']),
  volumetricSurfaceAreaM2PerM3: Object.freeze(['volumetric_electrode']),
  effectiveSolidConductivitySPerM: Object.freeze(['effective_porous_wet']),
  referenceThicknessM: Object.freeze([
    'dry_nominal',
    'wet_uncompressed',
    'compressed_in_cell',
  ]),
  betSpecificAreaM2PerG: Object.freeze(['BET_N2']),
});

/**
 * Returns true strictly when `basis` matches a canonical physical basis allowed for `key`.
 */
export function isAllowedCustomAnodeBasis(
  key: CustomAnodeBasisParamKey,
  basis: string
): boolean {
  if (typeof basis !== 'string') return false;
  return CANONICAL_CUSTOM_ANODE_ALLOWED_BASES[key].includes(basis.trim());
}

export interface CustomAnodeResolverValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

const DEFAULT_CUSTOM_ANODE_REFERENCE_THICKNESS_M = 0.005;

interface CustomAnodeThicknessResolution {
  readonly refIsExplicit: boolean;
  readonly refVal: number;
  readonly fallbackRec: AnodeMaterialRecord | null;
  readonly adjustableRangeM: readonly [number, number] | null;
  readonly rangeError: string | null;
}

/**
 * Single internal helper shared by `validateCustomAnodeResolverContract` and
 * `resolveAnodeThicknessDomain` so validation and resolution can never diverge.
 */
function resolveCustomAnodeThicknessParams(
  profile: CustomAnodeProfileRevision
): CustomAnodeThicknessResolution {
  const sp = profile.solverParameters;
  const fallbackRec =
    typeof profile.fallbackReferenceAnodeId === 'string' &&
    ANODE_BY_ID.has(profile.fallbackReferenceAnodeId)
      ? ANODE_BY_ID.get(profile.fallbackReferenceAnodeId)!
      : null;
  const fallbackDomain = fallbackRec ? getBuiltInAnodeThicknessDomain(fallbackRec) : null;
  const refIsExplicit =
    Boolean(sp.referenceThicknessM) &&
    sp.referenceThicknessM.status !== 'unknown' &&
    typeof sp.referenceThicknessM.value === 'number' &&
    Number.isFinite(sp.referenceThicknessM.value);
  const refVal = refIsExplicit
    ? sp.referenceThicknessM.value!
    : (fallbackDomain?.referenceThicknessM ?? DEFAULT_CUSTOM_ANODE_REFERENCE_THICKNESS_M);

  if (sp.thicknessMode !== 'adjustable') {
    return {
      refIsExplicit,
      refVal,
      fallbackRec,
      adjustableRangeM: null,
      rangeError: null,
    };
  }

  let range: readonly [number, number];
  if (Array.isArray(sp.adjustableThicknessRangeM) && sp.adjustableThicknessRangeM.length === 2) {
    const [rawLo, rawHi] = sp.adjustableThicknessRangeM;
    if (
      typeof rawLo !== 'number' ||
      typeof rawHi !== 'number' ||
      !Number.isFinite(rawLo) ||
      !Number.isFinite(rawHi) ||
      rawLo >= rawHi
    ) {
      return {
        refIsExplicit,
        refVal,
        fallbackRec,
        adjustableRangeM: null,
        rangeError: `solverParameters.adjustableThicknessRangeM [${String(rawLo)}, ${String(rawHi)}] m must be a finite [min, max] range with min < max`,
      };
    }
    range = [
      Math.max(CUSTOM_ANODE_THICKNESS_MIN_M, rawLo),
      Math.min(CUSTOM_ANODE_THICKNESS_MAX_M, rawHi),
    ];
    if (range[0] >= range[1]) {
      return {
        refIsExplicit,
        refVal,
        fallbackRec,
        adjustableRangeM: range,
        rangeError: `solverParameters.adjustableThicknessRangeM [${rawLo}, ${rawHi}] m does not overlap supported thickness bounds [${CUSTOM_ANODE_THICKNESS_MIN_M}, ${CUSTOM_ANODE_THICKNESS_MAX_M}] m`,
      };
    }
  } else {
    range = [CUSTOM_ANODE_THICKNESS_MIN_M, CUSTOM_ANODE_THICKNESS_MAX_M];
  }

  if (refVal < range[0] - 1e-12 || refVal > range[1] + 1e-12) {
    const rangeError = refIsExplicit
      ? `solverParameters.referenceThicknessM (${refVal} m, ${(refVal * 1000).toFixed(2)} mm) lies outside adjustableThicknessRangeM [${range[0]}, ${range[1]}] m`
      : fallbackRec
        ? `solverParameters.referenceThicknessM is unknown and inherits ${refVal} m (${(refVal * 1000).toFixed(2)} mm) from fallback "${fallbackRec.id}", which lies outside adjustableThicknessRangeM [${range[0]}, ${range[1]}] m`
        : `solverParameters.referenceThicknessM is unknown and falls back to default ${refVal} m (${(refVal * 1000).toFixed(2)} mm) with no fallback reference anode, which lies outside adjustableThicknessRangeM [${range[0]}, ${range[1]}] m`;
    return {
      refIsExplicit,
      refVal,
      fallbackRec,
      adjustableRangeM: range,
      rangeError,
    };
  }

  return {
    refIsExplicit,
    refVal,
    fallbackRec,
    adjustableRangeM: range,
    rangeError: null,
  };
}

/**
 * Validates resolver-level scientific integrity invariants on a CustomAnodeProfileRevision (#50):
 * 1. Every solver quantity (and informational BET when present) must carry a canonical allowed
 *    physical basis from `CANONICAL_CUSTOM_ANODE_ALLOWED_BASES` (never silently substituted).
 * 2. When `thicknessMode === 'adjustable'`, the resolved reference thickness (explicit value,
 *    inherited fallback reference thickness, or 5 mm default when no fallback anode is selected)
 *    must lie inside the effective `adjustableThicknessRangeM` (never silently clamped to a value
 *    contradicting the explicit or inherited reference).
 */
export function validateCustomAnodeResolverContract(
  profile: CustomAnodeProfileRevision
): CustomAnodeResolverValidationResult {
  const errors: string[] = [];
  if (!profile || typeof profile !== 'object' || !profile.solverParameters) {
    return { valid: false, errors: ['customAnodeProfile.solverParameters is missing'] };
  }
  const sp = profile.solverParameters;
  for (const key of CUSTOM_ANODE_SOLVER_PARAM_KEYS) {
    const qty = sp[key];
    if (!qty || typeof qty !== 'object') continue;
    const basis = typeof qty.basis === 'string' ? qty.basis.trim() : '';
    if (!isAllowedCustomAnodeBasis(key, basis)) {
      const allowed = CANONICAL_CUSTOM_ANODE_ALLOWED_BASES[key].join(', ');
      errors.push(
        `solverParameters.${key}.basis "${String(qty.basis)}" is incompatible with canonical solver basis [${allowed}] (incompatible physical bases are rejected rather than silently reinterpreted)`
      );
    }
  }

  const betQty = profile.characterization?.betSpecificAreaM2PerG;
  if (betQty && typeof betQty === 'object') {
    const betBasis = typeof betQty.basis === 'string' ? betQty.basis.trim() : '';
    if (!isAllowedCustomAnodeBasis('betSpecificAreaM2PerG', betBasis)) {
      errors.push(
        `characterization.betSpecificAreaM2PerG.basis "${String(betQty.basis)}" must be "BET_N2"`
      );
    }
  }

  const thicknessResolution = resolveCustomAnodeThicknessParams(profile);
  if (thicknessResolution.rangeError) {
    errors.push(thicknessResolution.rangeError);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Single canonical resolver for anode material thickness domain (built-in or custom).
 * Used across `validateConfig`, `computePorousElectrodeGeometry`, `sweeps.ts`,
 * `analytics.ts`, `uncertainty.ts`, and UI controls (`AGENTS.md` §3).
 */
export function resolveAnodeThicknessDomain(
  materialOrId: AnodeMaterialRecord | string,
  customProfile?: CustomAnodeProfileRevision | null
): AnodeThicknessDomain {
  const id = typeof materialOrId === 'string' ? materialOrId : materialOrId.id;
  if (customProfile && customProfile.profileId === id) {
    const sp = customProfile.solverParameters;
    const resolved = resolveCustomAnodeThicknessParams(customProfile);
    const basis = sp.thicknessBasis;
    const refBasis: AnodeThicknessMeasurementBasis =
      basis === 'dry_nominal' ? 'dry_nominal' : 'wet_uncompressed';
    const porVal = sp.porosity.status !== 'unknown' ? sp.porosity.value : null;
    const isCustomCompressible =
      sp.thicknessMode === 'adjustable' &&
      (customProfile.structureClass === 'felt' || customProfile.structureClass === 'foam') &&
      (porVal === null || porVal > 0.05);
    const compressibility = isCustomCompressible
      ? makeCompressibleFibrousSpec(
          refBasis,
          `Custom compressible ${customProfile.structureClass} profile: illustrative λ = 0.75 clamping compression with exact solid-volume conservation.`
        )
      : makeIncompressibleRigidSpec(
          refBasis,
          `Custom ${sp.thicknessMode === 'fixed' ? 'fixed-thickness' : customProfile.structureClass} profile: invariant under clamping compression.`
        );

    if (sp.thicknessMode === 'fixed') {
      return {
        referenceThicknessM: resolved.refVal,
        adjustable: false,
        adjustableRangeM: null,
        fixedState: basis,
        defaultState: basis,
        basisNote: `Custom fixed thickness (${(resolved.refVal * 1000).toFixed(2)} mm, ${basis}).`,
        compressibility,
      };
    }

    if (resolved.rangeError || !resolved.adjustableRangeM) {
      throw new Error(
        `Custom anode "${customProfile.profileId}": ${resolved.rangeError ?? 'invalid adjustableThicknessRangeM'}`
      );
    }

    const range = resolved.adjustableRangeM;
    return {
      referenceThicknessM: resolved.refVal,
      adjustable: true,
      adjustableRangeM: range,
      fixedState: null,
      defaultState: basis,
      basisNote: `Custom adjustable thickness domain (${(range[0] * 1000).toFixed(2)}–${(range[1] * 1000).toFixed(1)} mm, ${basis}).`,
      compressibility,
    };
  }

  const record =
    typeof materialOrId === 'string'
      ? (ANODE_BY_ID.get(materialOrId) ?? ANODE_MATERIALS[0])
      : materialOrId;
  return getBuiltInAnodeThicknessDomain(record);
}

function projectCustomQuantityToCatalog<TUnit extends string>(
  paramKey: CustomAnodeSolverParamKey,
  qty: CustomAnodeQuantity<TUnit>,
  fallback: ProvenancedQuantity<TUnit>,
  physicalBasis: QuantityPhysicalBasis,
  fallbackRecord: AnodeMaterialRecord | null,
  fallbackNumericOverride?: number
): {
  readonly quantity: ProvenancedQuantity<TUnit>;
  readonly inherited: boolean;
  readonly inheritedValue: number | null;
} {
  if (!isAllowedCustomAnodeBasis(paramKey, qty.basis)) {
    const allowed = CANONICAL_CUSTOM_ANODE_ALLOWED_BASES[paramKey].join(', ');
    throw new Error(
      `Incompatible physical basis "${String(qty.basis)}" for custom anode parameter "${paramKey}" (expected [${allowed}]; never silently reinterpreted)`
    );
  }

  if (qty.status !== 'unknown' && qty.value !== null && Number.isFinite(qty.value)) {
    const status = mapCustomStatusToCatalogStatus(qty.status);
    const methodPrefix = qty.status === 'assumed' ? '[Assumed] ' : '';
    return {
      quantity: {
        value: qty.value,
        unit: qty.unit,
        ...(qty.range ? { range: [qty.range[0], qty.range[1]] as const } : {}),
        ...(qty.uncertainty !== undefined ? { uncertainty: qty.uncertainty } : {}),
        basis: physicalBasis,
        conditions: qty.conditions || 'User-defined local Air-Cathode anode measurement/profile',
        method: `${methodPrefix}${qty.method || 'Local user entry'}`,
        status,
        source: qty.source || 'Local custom anode profile',
        license: 'user-local',
        ...(qty.note ? { note: qty.note } : {}),
      },
      inherited: false,
      inheritedValue: null,
    };
  }

  if (fallbackRecord) {
    const val = fallbackNumericOverride !== undefined ? fallbackNumericOverride : fallback.value;
    if (val !== null && Number.isFinite(val)) {
      return {
        quantity: {
          ...fallback,
          value: val,
          unit: qty.unit,
          basis: physicalBasis,
          source: `Inherited from ${fallbackRecord.name} (${fallbackRecord.id}); ${fallback.source}`,
          note: `Explicitly inherited for unknown custom parameter from baseline "${fallbackRecord.name}".`,
        },
        inherited: true,
        inheritedValue: val,
      };
    }
  }

  return {
    quantity: unknownQuantity({
      unit: qty.unit,
      basis: physicalBasis,
      conditions: qty.conditions || 'Not measured / unknown in custom anode profile',
      method: 'Unknown (not zero)',
      source: 'Local custom anode profile',
      license: 'user-local',
      note: qty.note || 'Unknown parameter — never silently treated as 0.',
    }),
    inherited: false,
    inheritedValue: null,
  };
}

export interface ResolvedAnodeMaterial {
  readonly record: AnodeMaterialRecord;
  readonly isCustom: boolean;
  readonly customProfile: CustomAnodeProfileRevision | null;
  readonly thicknessDomain: AnodeThicknessDomain;
  readonly inheritedParameters: readonly CustomInheritedParameterDisclosure[];
  /** Additional custom anode/collector contact ASR [Ω·m²] (0 for built-in records where lumped in ASR). */
  readonly extraContactAsrOhmM2: number;
  /** Explicit custom pore tortuosity τ_a (null for built-in records, which use porous defaults). */
  readonly customTortuosity: number | null;
  readonly customTortuosityStatus: ValueProvenanceStatus | null;
}

function buildResolvedCustomAnode(profile: CustomAnodeProfileRevision): ResolvedAnodeMaterial {
  const resolverCheck = validateCustomAnodeResolverContract(profile);
  if (!resolverCheck.valid) {
    throw new Error(
      `Invalid custom anode resolver contract for "${profile.profileId}": ${resolverCheck.errors.join('; ')}`
    );
  }
  const sp = profile.solverParameters;
  const ch = profile.characterization;
  const fallbackRec =
    profile.fallbackReferenceAnodeId && ANODE_BY_ID.has(profile.fallbackReferenceAnodeId)
      ? ANODE_BY_ID.get(profile.fallbackReferenceAnodeId)!
      : null;
  const fallbackDefaults = fallbackRec
    ? getBuiltInPorousAnodeDefaults(
        fallbackRec.id,
        fallbackRec.structureClass,
        fallbackRec.areaSpecificResistanceOhmM2.value ?? 0.0005,
        fallbackRec.bioAccessibleAreaFactor.value ?? 2.0
      )
    : null;
  const fallbackThicknessDomain = fallbackRec ? getBuiltInAnodeThicknessDomain(fallbackRec) : null;

  const inheritedParameters: CustomInheritedParameterDisclosure[] = [];
  const pushInherited = (
    key: CustomInheritedParameterDisclosure['key'],
    val: number,
    unit: string
  ) => {
    if (!fallbackRec) return;
    inheritedParameters.push({
      key,
      inheritedValue: val,
      unit,
      fromReferenceId: fallbackRec.id,
      fromReferenceName: fallbackRec.name,
    });
  };

  const fallbackOrDefaultRec = fallbackRec ?? ANODE_MATERIALS[0];

  const i0Res = projectCustomQuantityToCatalog(
    'exchangeCurrentDensityApm2',
    sp.exchangeCurrentDensityApm2,
    fallbackOrDefaultRec.exchangeCurrentDensityApm2,
    'projected_area',
    fallbackRec
  );
  if (i0Res.inherited && i0Res.inheritedValue !== null) {
    pushInherited('exchangeCurrentDensityApm2', i0Res.inheritedValue, 'A/m²');
  }

  const alphaRes = projectCustomQuantityToCatalog(
    'transferCoefficientAlpha',
    sp.transferCoefficientAlpha,
    fallbackOrDefaultRec.transferCoefficientAlpha,
    'kinetic_apparent',
    fallbackRec
  );
  if (alphaRes.inherited && alphaRes.inheritedValue !== null) {
    pushInherited('transferCoefficientAlpha', alphaRes.inheritedValue, '1');
  }

  const bioRes = projectCustomQuantityToCatalog(
    'bioAccessibleAreaFactor',
    sp.bioAccessibleAreaFactor,
    fallbackOrDefaultRec.bioAccessibleAreaFactor,
    'bio_accessible_ratio',
    fallbackRec
  );
  if (bioRes.inherited && bioRes.inheritedValue !== null) {
    pushInherited('bioAccessibleAreaFactor', bioRes.inheritedValue, '1');
  }

  const asrRes = projectCustomQuantityToCatalog(
    'areaSpecificResistanceOhmM2',
    sp.areaSpecificResistanceOhmM2,
    fallbackOrDefaultRec.areaSpecificResistanceOhmM2,
    'projected_area',
    fallbackRec
  );
  if (asrRes.inherited && asrRes.inheritedValue !== null) {
    pushInherited('areaSpecificResistanceOhmM2', asrRes.inheritedValue, 'Ω·m²');
  }

  let extraContactAsrOhmM2 = 0;
  if (sp.contactResistanceOhmM2.status !== 'unknown' && sp.contactResistanceOhmM2.value !== null) {
    extraContactAsrOhmM2 = Math.max(0, sp.contactResistanceOhmM2.value);
  } else if (fallbackRec) {
    extraContactAsrOhmM2 = 0;
    pushInherited('contactResistanceOhmM2', 0, 'Ω·m²');
  }

  const porRes = projectCustomQuantityToCatalog(
    'porosity',
    sp.porosity,
    fallbackOrDefaultRec.porosity,
    'porous_void_fraction',
    fallbackRec,
    fallbackRec ? (fallbackRec.porosity.value ?? fallbackDefaults?.porosity) : undefined
  );
  if (porRes.inherited && porRes.inheritedValue !== null) {
    pushInherited('porosity', porRes.inheritedValue, '1');
  }

  let customTortuosity: number | null = null;
  let customTortuosityStatus: ValueProvenanceStatus | null = null;
  if (sp.tortuosity.status !== 'unknown' && sp.tortuosity.value !== null) {
    customTortuosity = sp.tortuosity.value;
    customTortuosityStatus = mapCustomStatusToCatalogStatus(sp.tortuosity.status);
  } else if (fallbackRec && fallbackDefaults) {
    customTortuosity = fallbackDefaults.tortuosity;
    customTortuosityStatus = 'illustrative';
    pushInherited('tortuosity', fallbackDefaults.tortuosity, '1');
  }

  const volRes = projectCustomQuantityToCatalog(
    'volumetricSurfaceAreaM2PerM3',
    sp.volumetricSurfaceAreaM2PerM3,
    fallbackOrDefaultRec.volumetricSurfaceAreaM2PerM3,
    'volumetric_electrode',
    fallbackRec,
    fallbackRec
      ? (fallbackRec.volumetricSurfaceAreaM2PerM3.value ?? fallbackDefaults?.volumetricAreaM2PerM3)
      : undefined
  );
  if (volRes.inherited && volRes.inheritedValue !== null) {
    pushInherited('volumetricSurfaceAreaM2PerM3', volRes.inheritedValue, 'm²/m³');
  }

  const sigmaRes = projectCustomQuantityToCatalog(
    'effectiveSolidConductivitySPerM',
    sp.effectiveSolidConductivitySPerM,
    fallbackOrDefaultRec.effectivePorousConductivitySPerM,
    'effective_porous_wet',
    fallbackRec,
    fallbackRec
      ? (fallbackRec.effectivePorousConductivitySPerM.value ??
        fallbackDefaults?.effectiveConductivitySPerM)
      : undefined
  );
  if (sigmaRes.inherited && sigmaRes.inheritedValue !== null) {
    pushInherited('effectiveSolidConductivitySPerM', sigmaRes.inheritedValue, 'S/m');
  }

  if (
    (sp.referenceThicknessM.status === 'unknown' || sp.referenceThicknessM.value === null) &&
    fallbackRec &&
    fallbackThicknessDomain
  ) {
    pushInherited('referenceThicknessM', fallbackThicknessDomain.referenceThicknessM, 'm');
  }

  // Informational BET & wetting metadata (strictly quarantined from solver equations!)
  const betQty: ProvenancedQuantity<'m²/g'> =
    ch.betSpecificAreaM2PerG &&
    ch.betSpecificAreaM2PerG.status !== 'unknown' &&
    ch.betSpecificAreaM2PerG.value !== null
      ? {
          value: ch.betSpecificAreaM2PerG.value,
          unit: 'm²/g',
          basis: 'BET_N2',
          conditions: ch.measurementConditions || 'Dry powder N₂ adsorption (info-only)',
          method: 'N₂ BET (strictly information-only — never coupled to solver)',
          status: mapCustomStatusToCatalogStatus(ch.betSpecificAreaM2PerG.status),
          source: ch.betSpecificAreaM2PerG.source || ch.sourceCitationOrLink || 'Local lab metadata',
          license: 'user-local',
          note: 'Informational characterization only — NEVER coupled into L1/L2 solver outputs.',
        }
      : unknownQuantity({
          unit: 'm²/g',
          basis: 'BET_N2',
          conditions: 'Dry N₂ adsorption (info-only)',
          method: 'Not entered',
          source: 'Local custom anode profile',
          license: 'user-local',
          note: 'Informational characterization only — NEVER coupled into solver.',
        });

  const wettingQty: ProvenancedQuantity<'deg'> =
    typeof ch.wettabilityContactAngleDeg === 'number' &&
    Number.isFinite(ch.wettabilityContactAngleDeg)
      ? {
          value: ch.wettabilityContactAngleDeg,
          unit: 'deg',
          basis: 'surface_wetting',
          conditions: ch.measurementConditions || 'Sessile-drop water contact angle (info-only)',
          method: 'Local characterization metadata (info-only)',
          status: profile.isIllustrativeTemplate ? 'illustrative' : 'measured',
          source: ch.sourceCitationOrLink || 'Local custom anode profile',
          license: 'user-local',
        }
      : unknownQuantity({
          unit: 'deg',
          basis: 'surface_wetting',
          conditions: 'Sessile-drop water contact angle',
          method: 'Not entered',
          source: 'Local custom anode profile',
          license: 'user-local',
        });

  const warnings: string[] = [];
  if (profile.isIllustrativeTemplate) {
    warnings.push(
      'Illustrative template — hypothetical example parameters, NOT measured laboratory data.'
    );
  }
  if (inheritedParameters.length > 0 && fallbackRec) {
    warnings.push(
      `Inherited unknown parameter(s) from ${fallbackRec.name}: ${inheritedParameters.map((p) => p.key).join(', ')}.`
    );
  }

  const record: AnodeMaterialRecord = {
    id: profile.profileId,
    name: profile.name,
    structureClass: profile.structureClass,
    betSpecificAreaM2PerG: betQty,
    bioAccessibleAreaFactor: bioRes.quantity,
    volumetricSurfaceAreaM2PerM3: volRes.quantity,
    porosity: porRes.quantity,
    bulkSolidConductivitySPerM: unknownQuantity({
      unit: 'S/m',
      basis: 'bulk_solid',
      conditions: 'Intrinsic dense solid conductivity',
      method: 'Not specified separately (solver uses effective porous σ_eff)',
      source: 'Local custom anode profile',
      license: 'user-local',
    }),
    effectivePorousConductivitySPerM: sigmaRes.quantity,
    wettingContactAngleDeg: wettingQty,
    biocompatibility: unknownQuantity({
      unit: '1',
      basis: 'bio_interface',
      conditions: 'Standardized anodic biofilm assay',
      method: 'Not specified (never inferred from precursor or material name)',
      source: 'Local custom anode profile',
      license: 'user-local',
    }),
    attachmentAffinity: unknownQuantity({
      unit: '1',
      basis: 'bio_interface',
      conditions: 'Initial electrogen adhesion assay',
      method: 'Not specified (never inferred from precursor or material name)',
      source: 'Local custom anode profile',
      license: 'user-local',
    }),
    areaSpecificResistanceOhmM2: asrRes.quantity,
    exchangeCurrentDensityApm2: i0Res.quantity,
    transferCoefficientAlpha: alphaRes.quantity,
    costPerSquareMeterUsd: unknownQuantity({
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Local custom material',
      method: 'Not specified',
      source: 'Local custom anode profile',
      license: 'user-local',
    }),
    reportedPeakPowerContextMWPerM2: unknownQuantity({
      unit: 'mW/m²',
      basis: 'context_only_unlike_cells',
      conditions: 'Context-only field',
      method: 'Not applicable',
      source: 'Local custom anode profile',
      license: 'user-local',
      contextOnly: true,
    }),
    color: profile.color,
    notes:
      ch.labNotes ||
      (ch.precursor
        ? `Custom local anode (precursor info-only: ${ch.precursor}; ${profile.revisionId}).`
        : `Custom local anode profile (${profile.revisionId}).`),
    reference:
      ch.sourceCitationOrLink ||
      `Local custom profile ${profile.profileId} (${profile.revisionId}, hash ${profile.contentHash.slice(0, 8)})`,
    license: 'user-local',
    warnings,
  };

  const thicknessDomain = resolveAnodeThicknessDomain(record, profile);
  if (thicknessDomain.adjustableRangeM) {
    Object.freeze(thicknessDomain.adjustableRangeM);
  }
  Object.freeze(thicknessDomain);
  Object.freeze(inheritedParameters);
  Object.freeze(record);

  return Object.freeze({
    record,
    isCustom: true,
    customProfile: profile,
    thicknessDomain,
    inheritedParameters,
    extraContactAsrOhmM2,
    customTortuosity,
    customTortuosityStatus,
  });
}

const EMPTY_INHERITED_ANODE_PARAMETERS: ResolvedAnodeMaterial['inheritedParameters'] = Object.freeze([]);

const BUILT_IN_RESOLVED_ANODE_BY_ID: ReadonlyMap<string, ResolvedAnodeMaterial> = new Map(
  ANODE_MATERIALS.map((record) => [
    record.id,
    Object.freeze({
      record,
      isCustom: false,
      customProfile: null,
      thicknessDomain: getBuiltInAnodeThicknessDomain(record),
      inheritedParameters: EMPTY_INHERITED_ANODE_PARAMETERS,
      extraContactAsrOhmM2: 0,
      customTortuosity: null,
      customTortuosityStatus: null,
    }),
  ])
);

const DEFAULT_BUILT_IN_RESOLVED_ANODE: ResolvedAnodeMaterial =
  BUILT_IN_RESOLVED_ANODE_BY_ID.get(ANODE_MATERIALS[0].id)!;

const CUSTOM_RESOLVED_ANODE_CACHE = new WeakMap<
  CustomAnodeProfileRevision,
  ResolvedAnodeMaterial
>();

function getCachedResolvedCustomAnode(
  profile: CustomAnodeProfileRevision
): ResolvedAnodeMaterial {
  const cached = CUSTOM_RESOLVED_ANODE_CACHE.get(profile);
  if (cached) return cached;
  const resolved = buildResolvedCustomAnode(profile);
  CUSTOM_RESOLVED_ANODE_CACHE.set(profile, resolved);
  return resolved;
}

export function hasBuiltInAnodeMaterial(id: string): boolean {
  return ANODE_BY_ID.has(id);
}

export function hasAnodeMaterial(
  id: string,
  customProfile?: CustomAnodeProfileRevision | null
): boolean {
  if (ANODE_BY_ID.has(id)) return true;
  if (customProfile && customProfile.profileId === id && isCustomAnodeId(id)) {
    return (
      validateCustomAnodeProfile(customProfile, { fidelity: 'L0', verifyContentHash: true }).valid &&
      validateCustomAnodeResolverContract(customProfile).valid
    );
  }
  return false;
}

/**
 * Backwards-compatible anode material lookup supporting both built-in catalog IDs
 * and inline immutable `CustomAnodeProfileRevision` objects (#45).
 */
export function getAnodeMaterial(
  id: string,
  customProfile?: CustomAnodeProfileRevision | null
): AnodeMaterialRecord {
  if (customProfile && customProfile.profileId === id) {
    return getCachedResolvedCustomAnode(customProfile).record;
  }
  return ANODE_BY_ID.get(id) ?? ANODE_MATERIALS[0];
}

/**
 * Canonical single resolver for the active anode material from a SimulationConfig
 * (built-in catalog OR inline immutable custom anode revision).
 * Returns frozen precomputed/memoized results with zero per-step allocations on hot paths.
 */
export function resolveAnodeMaterial(config: {
  readonly anodeMaterialId: string;
  readonly customAnodeProfile?: CustomAnodeProfileRevision | null;
}): ResolvedAnodeMaterial {
  if (
    config.customAnodeProfile &&
    config.customAnodeProfile.profileId === config.anodeMaterialId
  ) {
    return getCachedResolvedCustomAnode(config.customAnodeProfile);
  }
  return BUILT_IN_RESOLVED_ANODE_BY_ID.get(config.anodeMaterialId) ?? DEFAULT_BUILT_IN_RESOLVED_ANODE;
}

const DEFAULT_CUSTOM_ANODE_THICKNESS_RANGE: readonly [number, number] = Object.freeze([
  CUSTOM_ANODE_THICKNESS_MIN_M,
  CUSTOM_ANODE_THICKNESS_MAX_M,
] as const);

export interface ResolvedAnodeThickness {
  readonly anodeMaterialId: string;
  readonly isCustom: boolean;
  readonly referenceThicknessM: number;
  readonly effectiveThicknessM: number;
  readonly adjustable: boolean;
  readonly adjustableRangeM: readonly [number, number] | null;
  readonly requestedThicknessM: number;
  readonly requestedThicknessIgnored: boolean;
  readonly effectiveThicknessState: CustomAnodeThicknessBasis;
  readonly domain: AnodeThicknessDomain;
}

/**
 * Single canonical resolver for anode thickness L_a [m] & compression basis across
 * solver (`computePorousElectrodeGeometry`, L2 FVM), sweeps, tornado, uncertainty, and UI.
 * Fixed-thickness sheets/plates (`carbon-cloth` 0.35 mm, `carbon-paper` 0.19 mm,
 * `graphite-plate` 3.0 mm, and custom fixed profiles) ALWAYS resolve to their documented
 * `referenceThicknessM` and NEVER extrapolate to arbitrary slider values.
 */
export function resolveAnodeThickness(
  config: {
    readonly anodeMaterialId: string;
    readonly customAnodeProfile?: CustomAnodeProfileRevision | null;
    readonly anodeThicknessM: number;
    readonly anodeThicknessState?: CustomAnodeThicknessBasis;
  },
  preResolvedMat?: ResolvedAnodeMaterial
): ResolvedAnodeThickness {
  const resolvedMat = preResolvedMat ?? resolveAnodeMaterial(config);
  const domain = resolvedMat.thicknessDomain;
  const requested = Number.isFinite(config.anodeThicknessM)
    ? config.anodeThicknessM
    : domain.referenceThicknessM;

  if (!domain.adjustable) {
    const ignored = Math.abs(requested - domain.referenceThicknessM) > 1e-6;
    return {
      anodeMaterialId: resolvedMat.record.id,
      isCustom: resolvedMat.isCustom,
      referenceThicknessM: domain.referenceThicknessM,
      effectiveThicknessM: domain.referenceThicknessM,
      adjustable: false,
      adjustableRangeM: null,
      requestedThicknessM: requested,
      requestedThicknessIgnored: ignored,
      effectiveThicknessState: domain.fixedState ?? domain.defaultState,
      domain,
    };
  }

  const range = domain.adjustableRangeM ?? DEFAULT_CUSTOM_ANODE_THICKNESS_RANGE;
  const lo = range[0];
  const hi = range[1];
  const inDomain = requested >= lo - 1e-12 && requested <= hi + 1e-12;
  const effectiveThicknessM = inDomain ? requested : Math.min(hi, Math.max(lo, requested));

  return {
    anodeMaterialId: resolvedMat.record.id,
    isCustom: resolvedMat.isCustom,
    referenceThicknessM: domain.referenceThicknessM,
    effectiveThicknessM,
    adjustable: true,
    adjustableRangeM: range,
    requestedThicknessM: requested,
    requestedThicknessIgnored: !inDomain,
    effectiveThicknessState: config.anodeThicknessState ?? domain.defaultState,
    domain,
  };
}

/**
 * Duplicates any built-in catalog anode into a `CustomAnodeProfileDraft` preserving exact
 * catalog values, units, ranges, and provenance (unknown catalog quantities stay `unknown`!).
 */
export function createCustomAnodeDraftFromBuiltIn(
  builtInId: string,
  customName?: string
): CustomAnodeProfileDraft {
  const rec = ANODE_BY_ID.get(builtInId) ?? ANODE_MATERIALS[0];
  const domain = getBuiltInAnodeThicknessDomain(rec);
  const defaults = getBuiltInPorousAnodeDefaults(
    rec.id,
    rec.structureClass,
    rec.areaSpecificResistanceOhmM2.value ?? 0.0005,
    rec.bioAccessibleAreaFactor.value ?? 2.0
  );
  const mapBuiltInStatus = (
    s: ValueProvenanceStatus
  ): 'measured' | 'fitted' | 'assumed' | 'illustrative' | 'unknown' => {
    if (s === 'literature_range') return 'illustrative';
    return s;
  };
  const copyQty = <TUnit extends string>(
    q: ProvenancedQuantity<TUnit>,
    fallbackBasis: string
  ): CustomAnodeQuantity<TUnit> => {
    if (q.status === 'unknown' || q.value === null) {
      return makeCustomUnknownQuantity(q.unit, fallbackBasis, q.note);
    }
    const mapped = mapBuiltInStatus(q.status);
    if (mapped === 'unknown') {
      return makeCustomUnknownQuantity(q.unit, fallbackBasis, q.note);
    }
    return makeCustomQuantity({
      value: q.value,
      unit: q.unit,
      status: mapped,
      basis: q.basis,
      source: `Duplicated from built-in ${rec.name} (${rec.id}); ${q.source}`,
      method: q.method,
      conditions: q.conditions,
      ...(q.range ? { range: q.range } : {}),
      ...(q.note ? { note: q.note } : {}),
    });
  };

  return {
    name: customName?.trim() || `${rec.name} (custom copy)`,
    sampleCode: `${rec.id.toUpperCase()}-COPY`,
    structureClass: rec.structureClass,
    color: rec.color,
    isIllustrativeTemplate: false,
    fallbackReferenceAnodeId: rec.id,
    solverParameters: {
      exchangeCurrentDensityApm2: copyQty(rec.exchangeCurrentDensityApm2, 'projected_area'),
      transferCoefficientAlpha: copyQty(rec.transferCoefficientAlpha, 'kinetic_apparent'),
      bioAccessibleAreaFactor: copyQty(rec.bioAccessibleAreaFactor, 'bio_accessible_ratio'),
      areaSpecificResistanceOhmM2: copyQty(rec.areaSpecificResistanceOhmM2, 'projected_area'),
      contactResistanceOhmM2: makeCustomQuantity({
        value: 0,
        unit: 'Ω·m²',
        status: 'assumed',
        basis: 'projected_area',
        source: `Lumped in ${rec.name} projected-area ASR baseline`,
      }),
      porosity: copyQty(rec.porosity, 'porous_void_fraction'),
      tortuosity: makeCustomQuantity({
        value: defaults.tortuosity,
        unit: '1',
        status: 'assumed',
        basis: 'porous_void_fraction',
        source: `MFC Lab L2 structural default for ${rec.name} (${rec.structureClass})`,
      }),
      volumetricSurfaceAreaM2PerM3: copyQty(rec.volumetricSurfaceAreaM2PerM3, 'volumetric_electrode'),
      effectiveSolidConductivitySPerM: copyQty(
        rec.effectivePorousConductivitySPerM,
        'effective_porous_wet'
      ),
      referenceThicknessM: makeCustomQuantity({
        value: domain.referenceThicknessM,
        unit: 'm',
        status: 'illustrative',
        basis: domain.defaultState,
        source: `Built-in ${rec.name} reference thickness (${domain.basisNote})`,
      }),
      thicknessMode: domain.adjustable ? 'adjustable' : 'fixed',
      thicknessBasis: domain.defaultState,
      adjustableThicknessRangeM: domain.adjustableRangeM
        ? [domain.adjustableRangeM[0], domain.adjustableRangeM[1]]
        : null,
    },
    characterization: {
      precursor: '',
      batchId: '',
      variantLabel: `Based on ${rec.name}`,
      pyrolysisTempC: null,
      pyrolysisAtmosphere: '',
      activationTreatment: '',
      betSpecificAreaM2PerG: copyQty(rec.betSpecificAreaM2PerG, 'BET_N2'),
      ramanIdIgRatio: null,
      elementalComposition: '',
      wettabilityContactAngleDeg: rec.wettingContactAngleDeg.value,
      bulkDensityKgPerM3: null,
      measurementConditions: '',
      sourceCitationOrLink: rec.reference,
      labNotes: rec.notes,
    },
  };
}

const customCathodeRecordCache = new Map<string, CathodeCatalystFormulationRecord>();
const customMembraneRecordCache = new Map<string, MembraneMaterialRecord>();

function buildCustomCathodeCatalogRecord(
  profile: CustomCathodeProfileRevision
): CathodeCatalystFormulationRecord {
  const sp = profile.solverParameters;
  const srcNote = `Local custom cathode ${profile.name} (${profile.revisionId}, #${profile.contentHash.slice(0, 8)}).`;
  const localUnk = <TUnit extends string>(
    unit: TUnit,
    basis: QuantityPhysicalBasis,
    note: string,
    contextOnly?: boolean
  ) =>
    unknownQuantity<TUnit>({
      unit,
      basis,
      conditions: 'Local laboratory custom cathode profile (not provided)',
      method: 'Not entered',
      source: srcNote,
      license: 'Local user profile (browser-only)',
      ...(contextOnly ? { contextOnly: true } : {}),
      note,
    });
  return Object.freeze({
    id: profile.profileId,
    name: profile.name,
    formulationName: `${profile.name}${profile.sampleCode ? ` [${profile.sampleCode}]` : ''}`,
    chemistryClass: profile.chemistryClass,
    supportMaterial: profile.supportMaterial || 'User-defined electrode',
    preparationMethod: profile.preparationMethod || 'Local laboratory preparation',
    orrElectronPathway: profile.orrElectronPathway,
    referenceLoadingMgPerCm2: sp.coated
      ? toCatalogProvenancedQty<'mg/cm²'>(sp.referenceLoadingMgPerCm2, 'projected_area', srcNote)
      : localUnk('mg/cm²', 'projected_area', 'Monolithic / uncoated custom cathode (no loading scaling).'),
    validLoadingRangeMgPerCm2: sp.coated ? sp.validLoadingRangeMgPerCm2 : null,
    utilizationHalfLoadingMgPerCm2: sp.coated
      ? toCatalogProvenancedQty<'mg/cm²'>(sp.utilizationHalfLoadingMgPerCm2, 'projected_area', srcNote)
      : localUnk('mg/cm²', 'projected_area', 'Not applicable to monolithic / uncoated cathode.'),
    ecsaM2PerG: localUnk('m²/g_cat', 'ECSA_CV', 'Not specified in local custom cathode profile.'),
    betSpecificAreaM2PerG: localUnk('m²/g', 'BET_N2', 'Informational BET not coupled into solver.'),
    exchangeCurrentDensityApm2: toCatalogProvenancedQty<'A/m²'>(
      sp.exchangeCurrentDensityApm2,
      'projected_area',
      srcNote
    ),
    transferCoefficientAlpha: toCatalogProvenancedQty<'1'>(
      sp.transferCoefficientAlpha,
      'kinetic_apparent',
      srcNote
    ),
    areaSpecificResistanceOhmM2: toCatalogProvenancedQty<'Ω·m²'>(
      sp.areaSpecificResistanceOhmM2,
      'projected_area',
      srcNote
    ),
    bulkSolidConductivitySPerM: localUnk('S/m', 'bulk_solid', 'Not coupled into L1/L2 cathode solver.'),
    costPerSquareMeterUsd: localUnk('USD/m²', 'economic_estimate', 'Local custom cathode.'),
    reportedPeakPowerContextMWPerM2: localUnk(
      'mW/m²',
      'context_only_unlike_cells',
      'Local custom cathode.',
      true
    ),
    color: profile.color || '#64748b',
    notes: profile.labNotes?.trim() || srcNote,
    reference: `Local custom cathode (${profile.revisionId})`,
    license: 'Local user profile (browser-only)',
    warnings: [],
  });
}

function buildCustomMembraneCatalogRecord(
  profile: CustomMembraneProfileRevision
): MembraneMaterialRecord {
  const sp = profile.solverParameters;
  const srcNote = `Local custom separator ${profile.name} (${profile.revisionId}, #${profile.contentHash.slice(0, 8)}).`;
  const kRef = sp.oxygenPermeabilityMPerS.status === 'unknown' ? null : sp.oxygenPermeabilityMPerS.value;
  return Object.freeze({
    id: profile.profileId,
    name: profile.name,
    namePl: profile.name,
    areaSpecificResistanceOhmM2: toCatalogProvenancedQty<'Ω·m²'>(
      sp.areaSpecificResistanceOhmM2,
      'membrane_ionic',
      srcNote
    ),
    oxygenCrossoverFactor: {
      value: kRef !== null ? Math.min(1, Math.max(0.01, kRef / 2e-5)) : 0.1,
      unit: '1' as const,
      basis: 'membrane_ionic' as const,
      conditions: 'Legacy dimensionless O₂ crossover display index derived from k_O2',
      method: 'Derived qualitative display proxy; solver uses oxygenPermeabilityMPerS directly',
      status: 'illustrative' as const,
      source: srcNote,
      license: 'Local user profile (browser-only)',
      note: 'Derived qualitative display index; solver uses oxygenPermeabilityMPerS.',
    },
    oxygenPermeabilityMPerS: toCatalogProvenancedQty<'m/s'>(
      sp.oxygenPermeabilityMPerS,
      'membrane_ionic',
      srcNote
    ),
    costPerSquareMeterUsd: unknownQuantity<'USD/m²'>({
      unit: 'USD/m²',
      basis: 'economic_estimate',
      conditions: 'Local custom separator (not provided)',
      method: 'Not entered',
      source: srcNote,
      license: 'Local user profile (browser-only)',
      note: 'Local custom separator.',
    }),
    thickness: {
      reference: toCatalogProvenancedQty<'m'>(sp.referenceThicknessM, 'membrane_ionic', srcNote),
      state: sp.thicknessState,
      scaling:
        sp.thicknessMode === 'adjustable' && sp.adjustableRangeM
          ? {
              adjustableRangeM: [sp.adjustableRangeM[0], sp.adjustableRangeM[1]] as const,
              rangeBasis: `User-documented thickness domain (${sp.thicknessState})`,
              thicknessIndependentAsrFraction: toCatalogProvenancedQty<'1'>(
                sp.thicknessIndependentAsrFraction,
                'membrane_ionic',
                srcNote
              ),
            }
          : null,
    },
    color: profile.color || '#0284c7',
    reference: `Local custom separator (${profile.revisionId})`,
    license: 'Local user profile (browser-only)',
  });
}

function getCachedCustomCathodeRecord(
  profile: CustomCathodeProfileRevision
): CathodeCatalystFormulationRecord {
  const key = `${profile.profileId}@${profile.revisionId}:${profile.contentHash}`;
  let cached = customCathodeRecordCache.get(key);
  if (!cached) {
    cached = buildCustomCathodeCatalogRecord(profile);
    if (customCathodeRecordCache.size > 64) customCathodeRecordCache.clear();
    customCathodeRecordCache.set(key, cached);
  }
  return cached;
}

function getCachedCustomMembraneRecord(
  profile: CustomMembraneProfileRevision
): MembraneMaterialRecord {
  const key = `${profile.profileId}@${profile.revisionId}:${profile.contentHash}`;
  let cached = customMembraneRecordCache.get(key);
  if (!cached) {
    cached = buildCustomMembraneCatalogRecord(profile);
    if (customMembraneRecordCache.size > 64) customMembraneRecordCache.clear();
    customMembraneRecordCache.set(key, cached);
  }
  return cached;
}

export function hasCathodeMaterial(
  id: string,
  customProfile?: CustomCathodeProfileRevision | null
): boolean {
  if (CATHODE_BY_ID.has(id)) return true;
  if (customProfile && customProfile.profileId === id && isCustomCathodeId(id)) {
    return validateCustomCathodeProfile(customProfile, { verifyContentHash: true }).valid;
  }
  return false;
}

export const hasCathodeCatalyst = hasCathodeMaterial;

export function hasSurfaceTreatment(id: string): boolean {
  return TREATMENT_BY_ID.has(id);
}

export function isAnodeSurfaceTreatment(id: string): boolean {
  return ANODE_TREATMENT_BY_ID.has(id);
}

export function hasMembraneMaterial(
  id: string,
  customProfile?: CustomMembraneProfileRevision | null
): boolean {
  if (MEMBRANE_BY_ID.has(id)) return true;
  if (customProfile && customProfile.profileId === id && isCustomMembraneId(id)) {
    return validateCustomMembraneProfile(customProfile, { verifyContentHash: true }).valid;
  }
  return false;
}

export function hasGdl(id: string): boolean {
  return GDL_BY_ID.has(id);
}

export function hasCathodeAssemblyPreset(id: string): boolean {
  return ASSEMBLY_PRESET_BY_ID.has(id);
}

export function getCathodeMaterial(
  id: string,
  customProfile?: CustomCathodeProfileRevision | null
): CathodeCatalystFormulationRecord {
  if (customProfile && customProfile.profileId === id) {
    return getCachedCustomCathodeRecord(customProfile);
  }
  return CATHODE_BY_ID.get(id) ?? CATHODE_CATALYST_FORMULATIONS[0];
}

export function resolveCathodeMaterial(config: {
  readonly cathodeMaterialId: string;
  readonly customCathodeProfile?: CustomCathodeProfileRevision | null;
}): CathodeCatalystFormulationRecord {
  return getCathodeMaterial(config.cathodeMaterialId, config.customCathodeProfile);
}

export const getCathodeCatalyst = getCathodeMaterial;

export function getSurfaceTreatment(id: string): SurfaceTreatmentRecord {
  return TREATMENT_BY_ID.get(id) ?? ANODE_SURFACE_TREATMENTS[0];
}

export function getAnodeSurfaceTreatment(id: string): AnodeSurfaceTreatmentRecord {
  return ANODE_TREATMENT_BY_ID.get(id) ?? ANODE_SURFACE_TREATMENTS[0];
}

export function getMembraneMaterial(
  id: string,
  customProfile?: CustomMembraneProfileRevision | null
): MembraneMaterialRecord {
  if (customProfile && customProfile.profileId === id) {
    return getCachedCustomMembraneRecord(customProfile);
  }
  return MEMBRANE_BY_ID.get(id) ?? MEMBRANE_MATERIALS[0];
}

export function resolveMembraneMaterial(config: {
  readonly membraneMaterialId: string;
  readonly customMembraneProfile?: CustomMembraneProfileRevision | null;
}): MembraneMaterialRecord {
  return getMembraneMaterial(config.membraneMaterialId, config.customMembraneProfile);
}

export function createCustomCathodeDraftFromBuiltIn(
  builtInId: string,
  customName?: string
): CustomCathodeProfileDraft {
  const rec = CATHODE_BY_ID.get(builtInId) ?? CATHODE_CATALYST_FORMULATIONS[0];
  const refLoad = rec.referenceLoadingMgPerCm2.value;
  const coated = refLoad !== null && refLoad > 0;
  const halfLoad = rec.utilizationHalfLoadingMgPerCm2.value;
  return {
    name: customName?.trim() || `${rec.name} (custom)`,
    sampleCode: `${rec.id.toUpperCase()}-CUSTOM`,
    chemistryClass: rec.chemistryClass,
    orrElectronPathway: rec.orrElectronPathway,
    supportMaterial: rec.supportMaterial,
    preparationMethod: rec.preparationMethod,
    color: rec.color,
    labNotes: rec.notes,
    solverParameters: {
      exchangeCurrentDensityApm2: {
        value: rec.exchangeCurrentDensityApm2.value ?? 1e-4,
        unit: 'A/m²',
        status: 'assumed',
        basis: 'projected_area',
        source: `Based on ${rec.name} (${rec.reference})`,
        method: 'Half-cell ORR polarization / Tafel plot',
      },
      transferCoefficientAlpha: {
        value: rec.transferCoefficientAlpha.value ?? 0.5,
        unit: '1',
        status: 'assumed',
        basis: 'kinetic_apparent',
        source: `Based on ${rec.name}`,
        method: 'Tafel slope b = 59.16 / α_c mV/dec at 25 °C',
      },
      areaSpecificResistanceOhmM2: {
        value: rec.areaSpecificResistanceOhmM2.value ?? 0.0008,
        unit: 'Ω·m²',
        status: 'assumed',
        basis: 'projected_area',
        source: `Based on ${rec.name}`,
        method: 'High-frequency EIS / 4-point sheet probe',
      },
      coated,
      referenceLoadingMgPerCm2: coated
        ? {
            value: refLoad,
            unit: 'mg/cm²',
            status: 'assumed',
            basis: 'projected_area',
            source: `Based on ${rec.name}`,
            method: 'Gravimetric coating mass per projected area',
          }
        : {
            value: null,
            unit: 'mg/cm²',
            status: 'unknown',
            basis: 'projected_area',
            source: 'Uncoated / monolithic cathode',
          },
      validLoadingRangeMgPerCm2: coated
        ? rec.validLoadingRangeMgPerCm2
          ? [rec.validLoadingRangeMgPerCm2[0], rec.validLoadingRangeMgPerCm2[1]]
          : [Math.max(0.05, refLoad * 0.2), refLoad * 4]
        : null,
      utilizationHalfLoadingMgPerCm2:
        coated && halfLoad !== null
          ? {
              value: halfLoad,
              unit: 'mg/cm²',
              status: 'assumed',
              basis: 'projected_area',
              source: `Based on ${rec.name}`,
              method: 'Loading saturation curve',
            }
          : {
              value: null,
              unit: 'mg/cm²',
              status: 'unknown',
              basis: 'projected_area',
              source: 'Optional half-saturation loading (defaults to 0.3 × L_ref)',
            },
    },
  };
}

export function createCustomMembraneDraftFromBuiltIn(
  builtInId: string,
  customName?: string
): CustomMembraneProfileDraft {
  const rawRec = MEMBRANE_BY_ID.get(builtInId);
  const rec =
    rawRec && rawRec.id !== 'membraneless'
      ? rawRec
      : (MEMBRANE_BY_ID.get('nafion-117') ?? MEMBRANE_MATERIALS[0]);
  const refThick = rec.thickness.reference.value ?? 1.83e-4;
  const scaling = rec.thickness.scaling;
  const kO2 = rec.oxygenPermeabilityMPerS.value;
  return {
    name: customName?.trim() || `${rec.name} (custom)`,
    sampleCode: `${rec.id.toUpperCase()}-CUSTOM`,
    color: rec.color,
    labNotes: `Initialized from ${rec.name} (${rec.reference}).`,
    solverParameters: {
      referenceThicknessM: {
        value: refThick,
        unit: 'm',
        status: 'assumed',
        basis: rec.thickness.state === 'as_supplied' ? 'as_supplied' : 'dry_nominal',
        source: `Based on ${rec.name}`,
        method: 'Micrometer / caliper',
      },
      thicknessState: rec.thickness.state === 'as_supplied' ? 'as_supplied' : 'dry_nominal',
      thicknessMode: scaling ? 'adjustable' : 'fixed',
      adjustableRangeM: scaling
        ? [scaling.adjustableRangeM[0], scaling.adjustableRangeM[1]]
        : null,
      thicknessIndependentAsrFraction: {
        value: scaling?.thicknessIndependentAsrFraction.value ?? 0,
        unit: '1',
        status: 'assumed',
        basis: 'projected_area',
        source: `Based on ${rec.name}`,
        method: 'Multi-thickness EIS intercept φ (0 for porous/ceramic, ~0.96 for neutral-pH PEM)',
      },
      areaSpecificResistanceOhmM2: {
        value: rec.areaSpecificResistanceOhmM2.value ?? 0.01,
        unit: 'Ω·m²',
        status: 'assumed',
        basis: 'projected_area',
        source: `Based on ${rec.name} (${rec.reference})`,
        method: 'Two-chamber PBS EIS: (R_with − R_without) · A_mem',
      },
      oxygenPermeabilityMPerS:
        kO2 !== null
          ? {
              value: kO2,
              unit: 'm/s',
              status: 'assumed',
              basis: 'projected_area',
              source: `Based on ${rec.name}`,
              method: 'Dissolved-O₂ probe diffusion cell (Kim et al. 2007)',
            }
          : {
              value: null,
              unit: 'm/s',
              status: 'unknown',
              basis: 'projected_area',
              source: 'Unmeasured',
            },
    },
  };
}

export function getGdl(id: string): GasDiffusionLayerRecord {
  return GDL_BY_ID.get(id) ?? GDL_CATALOG[0];
}

export function getDefaultGdlForTopology(
  topology: 'air-cathode-mfc' | 'dual-chamber-hcell'
): GasDiffusionLayerRecord {
  return topology === 'air-cathode-mfc' ? getGdl('ptfe-4dl') : getGdl('submerged-aqueous');
}

export function getGdlsForTopology(
  topology: 'air-cathode-mfc' | 'dual-chamber-hcell'
): readonly GasDiffusionLayerRecord[] {
  return topology === 'air-cathode-mfc'
    ? GDL_CATALOG.filter((g) => g.architecture !== 'submerged-aqueous')
    : GDL_CATALOG.filter((g) => g.architecture === 'submerged-aqueous');
}

export function getCathodeAssemblyPreset(id: string): CathodeAssemblyPreset {
  return ASSEMBLY_PRESET_BY_ID.get(id) ?? CATHODE_ASSEMBLY_PRESETS[0];
}

export function getCathodeAssemblyPresetsForTopology(
  topology: 'air-cathode-mfc' | 'dual-chamber-hcell'
): readonly CathodeAssemblyPreset[] {
  return CATHODE_ASSEMBLY_PRESETS.filter((p) => p.topology === topology);
}

/**
 * Convenience single-resolver check for whether an anode material is physically compressible
 * under clamping (Issue #63). Returns `false` for rigid plates, meshes, brushes, metal foams,
 * granular beds, and fixed-thickness custom sheets.
 */
export function isAnodeMaterialCompressible(
  materialOrId: AnodeMaterialRecord | string,
  customProfile?: CustomAnodeProfileRevision | null
): boolean {
  return resolveAnodeThicknessDomain(materialOrId, customProfile).compressibility.compressible;
}

export interface CathodeTopologySupport {
  readonly cathodeId: string;
  readonly topology: 'air-cathode-mfc' | 'dual-chamber-hcell';
  readonly supported: boolean;
  readonly caveat: string | null;
  readonly isBareElectrode: boolean;
}

/**
 * Canonical topology-compatibility check for built-in and custom cathodes (Issue #61).
 * Distinguishes structurally/chemically unsupported combinations (e.g. dense impermeable graphite
 * plate or copper in single-chamber Air-Cathode) from supported assemblies carrying wetting/GDL
 * caveats (e.g. bare carbon felt paired with Air-Cathode GDL per Carvalho et al., Energies 2023).
 */
export function getCathodeTopologySupport(
  cathodeId: string,
  topology: 'air-cathode-mfc' | 'dual-chamber-hcell',
  customProfile?: CustomCathodeProfileRevision | null
): CathodeTopologySupport {
  const rec = getCathodeMaterial(cathodeId, customProfile);
  if (customProfile && customProfile.profileId === cathodeId) {
    return {
      cathodeId: rec.id,
      topology,
      supported: true,
      caveat: null,
      isBareElectrode: !customProfile.solverParameters.coated,
    };
  }
  const supportedList = rec.supportedTopologies ?? ['air-cathode-mfc', 'dual-chamber-hcell'];
  const supported = supportedList.includes(topology);
  const caveat = rec.topologyCaveats?.[topology] ?? null;
  return {
    cathodeId: rec.id,
    topology,
    supported,
    caveat,
    isBareElectrode: Boolean(rec.isBareElectrode),
  };
}

/**
 * Returns built-in cathode records physically supported in the selected reactor topology (#61).
 */
export function getCathodesForTopology(
  topology: 'air-cathode-mfc' | 'dual-chamber-hcell'
): readonly CathodeCatalystFormulationRecord[] {
  return CATHODE_CATALYST_FORMULATIONS.filter((rec) =>
    (rec.supportedTopologies ?? ['air-cathode-mfc', 'dual-chamber-hcell']).includes(topology)
  );
}
