/**
 * Versioned Open Electroactive Microorganism Catalog
 *
 * Catalog Schema Version: 1.0.0 (GitHub Issue #3, enriched for Issue #7)
 * Source: Messai-io/MESS-Microbes (data/mess-microbes.seed.json)
 * Pinned Commit: fb8b5a50ecda422fc56bb052a4b5bf2482261945
 * License: MIT (Copyright (c) 2025 MESSAI Community)
 *
 * Scientific honesty notes (MICROBIOLOGY_MODEL.md §2, §3 & §7):
 * - Growth temperature and pH envelopes, oxygen-tolerance physiology, and documented
 *   substrate utilization capabilities come from primary organism literature (`literature_range`).
 * - Reduced-order L1 colonization, detachment, acclimation, competing-pathway, and scalar
 *   scaling proxies (`activityMultiplier`, `attachmentVelocityMPerS`,
 *   `detachmentCoeffPerM2S`, `acclimationLagS`, `competingNonEetRatePerS`,
 *   `aerobicHeterotrophFraction`, `oxygenInhibitionKiMolPerM3`) are explicitly tagged
 *   `illustrative` and MUST NOT be interpreted as calibrated strain rankings.
 * - Legacy `ceBonus` is deprecated informational metadata (`contextOnly: true`) and is NEVER
 *   read by any solver equation (CE emerges strictly from 3-pathway COD closure).
 * - Unmeasured strain-specific kinetic constants (`maxSpecificGrowthRatePerS`,
 *   `halfSaturationCodKgPerM3`) and unmeasured redox midpoint potentials remain explicitly
 *   `unknown` (`value: null`) until calibrated against substrate-matched datasets (Issue #9).
 */

import type { SubstrateType } from '../../simulation/types.ts';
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
export type CultureType = 'pure_culture' | 'mixed_consortium';
export type OxygenTolerance =
  | 'strict_anaerobe'
  | 'facultative_anaerobe'
  | 'mixed_aerobic_anaerobic';

export interface MicrobeProfileRecord {
  readonly id: string;
  readonly scientificName: string;
  readonly inoculumType: InoculumTaxonomicType;
  /** Explicit culture structure distinguishing single-species isolates from multi-guild consortia. */
  readonly cultureType: CultureType;
  /** Documented oxygen physiology governing aerobic O2 scavenging vs anaerobic O2 inhibition. */
  readonly oxygenTolerance: OxygenTolerance;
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
  /** Dimensionless electron-donor compatibility factor [0..1] across the 4 feed substrates. */
  readonly substrateCompatibility: Readonly<Record<SubstrateType, number>>;
  /** Provenanced compatibility entries with explicit status (`literature_range` vs `illustrative`). */
  readonly substrateCompatibilityProvenance: Readonly<
    Record<SubstrateType, ProvenancedQuantity<'1'>>
  >;
  /** Provenanced physiological temperature optimum & growth window [°C]. */
  readonly temperatureWindowC: ProvenancedQuantity<'°C'>;
  /** Provenanced physiological pH optimum & tolerance window [pH]. */
  readonly phWindow: ProvenancedQuantity<'pH'>;
  /** EET redox midpoint potential vs SHE [V vs SHE] (`unknown` if unmeasured in upstream seed). */
  readonly midpointPotentialSheV: ProvenancedQuantity<'V vs SHE'>;
  /** Illustrative L1 specific electrogenic uptake scaling proxy [1] (NOT calibrated strain kinetics). */
  readonly activityMultiplier: ProvenancedQuantity<'1'>;
  /**
   * @deprecated Legacy unwired metadata (`contextOnly: true`) retained only for schema backward
   * compatibility; NEVER read by L0, L1, or L2 solvers (CE emerges from 3-pathway COD closure).
   */
  readonly ceBonus: ProvenancedQuantity<'1'>;
  /** Illustrative L1 suspended-to-anode attachment velocity k_att [m/s]. */
  readonly attachmentVelocityMPerS: ProvenancedQuantity<'m/s'>;
  /** Illustrative L1 thickness-squared shear detachment coefficient k_det [1/(m²·s)]. */
  readonly detachmentCoeffPerM2S: ProvenancedQuantity<'1/(m²·s)'>;
  /** Illustrative L1 physiological startup acclimation time constant τ_lag [s]. */
  readonly acclimationLagS: ProvenancedQuantity<'s'>;
  /** Illustrative L1 competing anaerobic non-EET (fermentation/methanogenesis) rate [1/s]. */
  readonly competingNonEetRatePerS: ProvenancedQuantity<'1/s'>;
  /** Illustrative fraction of biomass capable of aerobic O2-crossover heterotrophy [1]. */
  readonly aerobicHeterotrophFraction: ProvenancedQuantity<'1'>;
  /** Illustrative dissolved O2 half-inhibition constant K_I,O2 for anaerobic electrogens [mol/m³]. */
  readonly oxygenInhibitionKiMolPerM3: ProvenancedQuantity<'mol/m³'>;
  /** Organism-specific max specific growth rate µ_max [1/s] (`unknown` pending Issue #9 calibration). */
  readonly maxSpecificGrowthRatePerS: ProvenancedQuantity<'1/s'>;
  /** Organism-specific substrate half-saturation K_S [kg O₂/m³] (`unknown` pending Issue #9 calibration). */
  readonly halfSaturationCodKgPerM3: ProvenancedQuantity<'kg O₂/m³'>;
  /**
   * True only for organisms with primary evidence of complete glucose oxidation with the anode as the
   * sole electron acceptor. Otherwise glucose reaches the anode via fermentation products, and the
   * anode equilibrium potential follows the acetate couple (see resolveAnodeElectrodeCouple).
   */
  readonly directGlucoseOxidation: boolean;
  /**
   * True only for organisms with primary evidence of anaerobic incomplete 4e⁻ lactate oxidation
   * to acetate + HCO₃⁻ without anaerobic acetate mineralization (e.g., Shewanella oneidensis MR-1,
   * Shewanella putrefaciens, Shewanella sp. MR-4, Desulfovibrio vulgaris Hildenborough).
   * When `substrateType === 'lactate'`, L1/L2 route through the 2-pool 4e⁻ lactate/acetate couple.
   */
  readonly incompleteLactateToAcetate: boolean;
  readonly reference: string;
  readonly license: string;
}

/** Back-compat alias */
export type MicrobeEntry = MicrobeProfileRecord;

interface RawMicrobeInput {
  id: string;
  scientificName: string;
  inoculumType: InoculumTaxonomicType;
  oxygenTolerance: OxygenTolerance;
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
  substrateCompatibility: Readonly<Record<SubstrateType, number>>;
  directGlucoseOxidation?: boolean;
  incompleteLactateToAcetate?: boolean;
  substrateNotes: string;
  competingNonEetRatePerS: number;
  attachmentVelocityMPerS?: number;
  detachmentCoeffPerM2S?: number;
  acclimationLagS?: number;
  reference: string;
}

function buildSubstrateCompatibilityProvenance(
  r: RawMicrobeInput,
  fullSource: string
): Readonly<Record<SubstrateType, ProvenancedQuantity<'1'>>> {
  const makeEntry = (sub: SubstrateType): ProvenancedQuantity<'1'> => {
    const val = r.substrateCompatibility[sub];
    const isLiteratureBinary =
      r.inoculumType === 'pure_culture' && (val === 1.0 || val === 0.0) && sub !== 'wastewater';
    return {
      value: val,
      unit: '1',
      range:
        val === 0
          ? [0, 0]
          : val === 1
            ? [0.85, 1.0]
            : [Math.max(0, Number((val - 0.15).toFixed(2))), Math.min(1, Number((val + 0.15).toFixed(2)))],
      basis: 'substrate_compatibility',
      conditions: `Electron-donor utilization compatibility on ${sub} in anaerobic L1 anode (${r.substrateNotes})`,
      method: isLiteratureBinary
        ? 'Primary organism metabolic physiology (demonstrated donor utilization or documented inability)'
        : 'Illustrative reduced-order L1 substrate-compatibility prior (uncalibrated)',
      status: isLiteratureBinary ? 'literature_range' : 'illustrative',
      source: fullSource,
      license: MESS_MICROBES_LIC,
      note:
        val <= 0.05
          ? `Documented inability to directly oxidize ${sub} as sole anaerobic electron donor.`
          : sub === 'wastewater' && r.inoculumType === 'pure_culture'
            ? 'Illustrative VFA/bioavailable fraction accessible to this pure isolate without syntrophic fermenters.'
            : undefined,
    };
  };

  return {
    acetate: makeEntry('acetate'),
    lactate: makeEntry('lactate'),
    glucose: makeEntry('glucose'),
    wastewater: makeEntry('wastewater'),
  };
}

function makeMicrobeRecord(r: RawMicrobeInput): MicrobeProfileRecord {
  const fullSource =
    r.id === 'mixed-wastewater-consortium'
      ? r.reference
      : `${r.reference}; ingested via ${MESS_MICROBES_SRC}`;
  const cultureType: CultureType =
    r.inoculumType === 'consortium' ? 'mixed_consortium' : 'pure_culture';
  const kAtt = r.attachmentVelocityMPerS ?? 1.2e-8;
  const kDet = r.detachmentCoeffPerM2S ?? 550.0;
  const tauLag = r.acclimationLagS ?? 48 * 3600;
  const aerFrac =
    r.oxygenTolerance === 'mixed_aerobic_anaerobic'
      ? 0.8
      : r.oxygenTolerance === 'facultative_anaerobe'
        ? 0.45
        : 0.0;
  const kiO2 =
    r.oxygenTolerance === 'strict_anaerobe'
      ? 0.015
      : r.oxygenTolerance === 'facultative_anaerobe'
        ? 0.08
        : 0.06;

  return {
    id: r.id,
    scientificName: r.scientificName,
    inoculumType: r.inoculumType,
    cultureType,
    oxygenTolerance: r.oxygenTolerance,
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
    substrateCompatibility: { ...r.substrateCompatibility },
    substrateCompatibilityProvenance: buildSubstrateCompatibilityProvenance(r, fullSource),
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
            note: 'Informational reference only — not yet coupled to Nernst–Monod potential kinetics in L1.',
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
      range: [
        Math.max(0.5, Number((r.activityMultiplier - 0.2).toFixed(2))),
        Number((r.activityMultiplier + 0.2).toFixed(2)),
      ],
      basis: 'kinetic_apparent',
      conditions: 'Reduced-order L1 electrogenic activity scaling proxy',
      method: 'Qualitative electrogen-strength bucket mapping (uncalibrated)',
      status: 'illustrative',
      source: `MFC Lab L1 reduced mapping (${MESS_MICROBES_SRC} electrogenStrength descriptor)`,
      license: MESS_MICROBES_LIC,
      note: 'Illustrative reduced-order L1 proxy — NOT a calibrated strain ranking.',
    },
    ceBonus: {
      value: r.ceBonus,
      unit: '1',
      range: [
        Math.max(0.6, Number((r.ceBonus - 0.15).toFixed(2))),
        Math.min(1.15, Number((r.ceBonus + 0.1).toFixed(2))),
      ],
      basis: 'kinetic_apparent',
      conditions: 'Deprecated legacy descriptor — unwired and superseded by 3-pathway COD closure',
      method: 'Legacy qualitative electrogen-strength bucket mapping (unused by solver)',
      status: 'illustrative',
      source: `MFC Lab legacy metadata (${MESS_MICROBES_SRC} electrogenStrength descriptor)`,
      license: MESS_MICROBES_LIC,
      contextOnly: true,
      note: 'Deprecated / unwired metadata — NEVER read by L0, L1, or L2 solver equations. Coulombic efficiency emerges strictly from coupled electrogenic, aerobic O2, and competing non-EET COD pathways.',
    },
    attachmentVelocityMPerS: {
      value: kAtt,
      unit: 'm/s',
      range: [5.0e-9, 5.0e-8],
      basis: 'biofilm_kinetics',
      conditions: 'Suspended-to-anode initial attachment velocity modulated by anode bioAccessibleAreaFactor',
      method: 'Illustrative reduced-order L1 colonization prior (uncalibrated)',
      status: 'illustrative',
      source: 'MFC Lab Issue #7 L1 reduced biofilm startup model (pending Issue #9 calibration)',
      license: MESS_MICROBES_LIC,
    },
    detachmentCoeffPerM2S: {
      value: kDet,
      unit: '1/(m²·s)',
      range: [100.0, 1200.0],
      basis: 'biofilm_kinetics',
      conditions: 'Thickness-squared shear detachment rate k_det · δ_b² [1/s]',
      method: 'Illustrative reduced-order L1 biofilm detachment prior (Marcus et al. 2007 form)',
      status: 'illustrative',
      source: 'MFC Lab Issue #7 L1 reduced biofilm model (Marcus et al. 2007 quadratic form)',
      license: MESS_MICROBES_LIC,
    },
    acclimationLagS: {
      value: tauLag,
      unit: 's',
      range: [12 * 3600, 96 * 3600],
      basis: 'biofilm_kinetics',
      conditions: 'Startup physiological adaptation time constant τ_lag (48 h default)',
      method: 'Illustrative reduced-order L1 lag-phase prior (uncalibrated)',
      status: 'illustrative',
      source: 'MFC Lab Issue #7 L1 reduced biofilm startup model (pending Issue #9 calibration)',
      license: MESS_MICROBES_LIC,
    },
    competingNonEetRatePerS: {
      value: r.competingNonEetRatePerS,
      unit: '1/s',
      range: [
        Number((r.competingNonEetRatePerS * 0.4).toPrecision(2)),
        Number((r.competingNonEetRatePerS * 2.5).toPrecision(2)),
      ],
      basis: 'biofilm_kinetics',
      conditions:
        cultureType === 'mixed_consortium'
          ? 'Competing anaerobic non-EET guilds (fermentation / methanogenesis) on bulk COD'
          : 'Minimal endogenous / non-electrogenic anaerobic side reactions in pure culture',
      method: 'Illustrative reduced-order L1 pathway-competition prior (uncalibrated)',
      status: 'illustrative',
      source: 'MFC Lab Issue #7 L1 3-pathway COD closure model (pending Issue #9 calibration)',
      license: MESS_MICROBES_LIC,
    },
    aerobicHeterotrophFraction: {
      value: aerFrac,
      unit: '1',
      range: aerFrac === 0 ? [0, 0] : [Math.max(0, aerFrac - 0.2), Math.min(1, aerFrac + 0.15)],
      basis: 'biofilm_kinetics',
      conditions:
        r.oxygenTolerance === 'strict_anaerobe'
          ? 'Strict anaerobe: zero aerobic O2 heterotrophic respiration (O2 acts via inhibition instead)'
          : r.oxygenTolerance === 'facultative_anaerobe'
            ? 'Facultative anaerobe: respires intruding O2 aerobically when available'
            : 'Mixed consortium: aerobic heterotroph guild actively scavenges crossover O2',
      method: 'Physiological oxygen-tolerance classification with illustrative L1 scavenging fraction',
      status: 'illustrative',
      source: fullSource,
      license: MESS_MICROBES_LIC,
    },
    oxygenInhibitionKiMolPerM3: {
      value: kiO2,
      unit: 'mol/m³',
      range: [Number((kiO2 * 0.4).toPrecision(2)), Number((kiO2 * 2.5).toPrecision(2))],
      basis: 'biofilm_kinetics',
      conditions: 'Dissolved O2 half-inhibition constant K_I,O2 in K_I/(K_I + C_O2,an) (~0.48 mg/L for strict anaerobes)',
      method: 'Illustrative reduced-order L1 oxygen-inhibition prior',
      status: 'illustrative',
      source: 'MFC Lab Issue #7 L1 oxygen-inhibition model (pending Issue #9 calibration)',
      license: MESS_MICROBES_LIC,
    },
    maxSpecificGrowthRatePerS: unknownQuantity({
      unit: '1/s',
      basis: 'kinetic_apparent',
      conditions: 'Strain- and substrate-specific maximum anodic biofilm growth rate µ_max',
      method: 'Not measured in MESS-Microbes seed; global illustrative L1 baseline used instead',
      source: fullSource,
      license: MESS_MICROBES_LIC,
      note: 'Unknown — left null rather than fabricated from species name (pending Issue #9 calibration).',
    }),
    halfSaturationCodKgPerM3: unknownQuantity({
      unit: 'kg O₂/m³',
      basis: 'kinetic_apparent',
      conditions: 'Strain- and substrate-specific Monod half-saturation constant K_S',
      method: 'Not measured in MESS-Microbes seed; global illustrative L1 baseline used instead',
      source: fullSource,
      license: MESS_MICROBES_LIC,
      note: 'Unknown — left null rather than fabricated from species name (pending Issue #9 calibration).',
    }),
    directGlucoseOxidation: r.directGlucoseOxidation ?? false,
    incompleteLactateToAcetate: r.incompleteLactateToAcetate ?? false,
    reference: r.reference,
    license: MESS_MICROBES_LIC,
  };
}

export const MICROBE_CATALOG: readonly MicrobeProfileRecord[] = [
  makeMicrobeRecord({
    id: 'mixed-wastewater-consortium',
    scientificName: 'Mixed Wastewater Consortium (anodic)',
    inoculumType: 'consortium',
    oxygenTolerance: 'mixed_aerobic_anaerobic',
    strainIdentifier: null,
    eetDirection: 'outward',
    electrogenStrength: 'strong',
    eetMechanism: 'Syntrophic fermenters + Geobacteraceae electrogens + aerobic scavengers',
    tempMinC: 10,
    tempOptC: 28,
    tempMaxC: 42,
    phMin: 6.0,
    phOpt: 7.0,
    phMax: 8.0,
    midpointPotentialV: -0.2,
    activityMultiplier: 1.0,
    ceBonus: 0.92,
    substrateCompatibility: { acetate: 1.0, lactate: 0.9, glucose: 0.85, wastewater: 1.0 },
    substrateNotes: 'syntrophic multi-guild consortium converts VFAs, sugars, and municipal wastewater',
    competingNonEetRatePerS: 3.2e-6,
    reference: 'Logan et al., ES&T 2006 (mixed-culture municipal wastewater baseline)',
  }),
  makeMicrobeRecord({
    id: 'candidatus_electronema',
    scientificName: 'Candidatus Electronema spp.',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.7, lactate: 0.5, glucose: 0.0, wastewater: 0.35 },
    substrateNotes:
      'uncultured freshwater sediment cable bacterium (sulfide-oxidizing cm-scale filament, never isolated in axenic MFC pure culture); organic-acid compatibility and MFC kinetic proxies are strictly illustrative placeholders from upstream MESS-Microbes seed',
    competingNonEetRatePerS: 3.0e-7,
    reference:
      'Pfeffer C, et al. (2012). Filamentous bacteria transport electrons over centimetre distances. Nature 491:218-221 (uncultured sediment cable bacteria; MFC kinetics illustrative/uncalibrated).',
  }),
  makeMicrobeRecord({
    id: 'clostridium_butyricum',
    scientificName: 'Clostridium butyricum',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    ceBonus: 0.65,
    substrateCompatibility: { acetate: 0.1, lactate: 0.4, glucose: 1.0, wastewater: 0.6 },
    substrateNotes: 'fermentative strict anaerobe utilizing glucose/carbohydrates with strong butyrate/H2 fermentation sink',
    competingNonEetRatePerS: 3.5e-5,
    reference:
      'Park HS, et al. (2001). A novel electrochemically active and Fe(III)-reducing bacterium phylogenetically related to Clostridium butyricum isolated from a microbial fuel cell. Anaerobe 7:297-306.',
  }),
  makeMicrobeRecord({
    id: 'desulfovibrio_vulgaris_hildenborough',
    scientificName: 'Desulfovibrio vulgaris Hildenborough',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    substrateCompatibility: { acetate: 0.1, lactate: 1.0, glucose: 0.0, wastewater: 0.3 },
    incompleteLactateToAcetate: true,
    substrateNotes: 'incomplete 4e⁻ lactate oxidizer (lactate -> acetate + HCO3-); does not oxidize acetate or ferment glucose',
    competingNonEetRatePerS: 4.5e-7,
    reference:
      'Postgate JR (1984). The Sulphate-Reducing Bacteria, 2nd ed. Cambridge University Press.',
  }),
  makeMicrobeRecord({
    id: 'enterococcus_faecalis',
    scientificName: 'Enterococcus faecalis',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    ceBonus: 0.78,
    substrateCompatibility: { acetate: 0.15, lactate: 0.65, glucose: 1.0, wastewater: 0.55 },
    substrateNotes: 'fermentative facultative anaerobe utilizing glucose/lactate with competing fermentation',
    competingNonEetRatePerS: 2.0e-5,
    reference:
      'Light SH, et al. (2018). A flavin-based extracellular electron transfer mechanism in diverse Gram-positive bacteria. Nature 562:140-144.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_metallireducens_gs15',
    scientificName: 'Geobacter metallireducens GS-15',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    substrateCompatibility: { acetate: 1.0, lactate: 0.2, glucose: 0.0, wastewater: 0.15 },
    substrateNotes: 'strictly anaerobic acetate/VFA oxidizer; non-fermentative on glucose',
    competingNonEetRatePerS: 2.0e-7,
    reference:
      'Lovley DR, et al. (1993). Geobacter metallireducens gen. nov. sp. nov. Arch Microbiol 159:336-344.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_sulfurreducens_pca',
    scientificName: 'Geobacter sulfurreducens PCA',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    substrateCompatibility: { acetate: 1.0, lactate: 0.2, glucose: 0.0, wastewater: 0.15 },
    substrateNotes: 'obligate anaerobic acetate oxidizer; cannot utilize glucose directly; VFA fraction only in raw wastewater',
    competingNonEetRatePerS: 2.0e-7,
    reference:
      'Caccavo F, et al. (1994). Geobacter sulfurreducens sp. nov. Appl Environ Microbiol 60:3752-3759.',
  }),
  makeMicrobeRecord({
    id: 'geoglobus_ahangari',
    scientificName: 'Geoglobus ahangari strain 234',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    substrateCompatibility: { acetate: 1.0, lactate: 0.35, glucose: 0.0, wastewater: 0.2 },
    substrateNotes: 'hyperthermophilic strict anaerobe oxidizing acetate/fatty acids; non-glucose',
    competingNonEetRatePerS: 2.5e-7,
    reference:
      'Manzella MP, et al. (2013). EET to Fe(III) by Geoglobus ahangari. Appl Environ Microbiol 79:4694-4700.',
  }),
  makeMicrobeRecord({
    id: 'pseudomonas_aeruginosa_pa14',
    scientificName: 'Pseudomonas aeruginosa PA14',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.6, lactate: 0.85, glucose: 0.9, wastewater: 0.7 },
    substrateNotes: 'versatile facultative heterotroph with phenazine-mediated EET across glucose, lactate, and organic wastes',
    competingNonEetRatePerS: 1.2e-6,
    reference:
      'Rabaey K, et al. (2005). Microbial phenazine production enhances electron transfer. Environ Sci Technol 39:3401-3408.',
  }),
  makeMicrobeRecord({
    id: 'rhodopseudomonas_palustris_dx1',
    scientificName: 'Rhodopseudomonas palustris DX-1',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 1.0, lactate: 0.85, glucose: 0.35, wastewater: 0.55 },
    substrateNotes: 'metabolically versatile purple non-sulfur bacterium oxidizing acetate and lactate efficiently',
    competingNonEetRatePerS: 4.0e-7,
    reference:
      'Xing D, et al. (2008). Electricity generation by Rhodopseudomonas palustris DX-1. Environ Sci Technol 42:4146-4151.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_oneidensis_mr1',
    scientificName: 'Shewanella oneidensis MR-1',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.15, lactate: 1.0, glucose: 0.25, wastewater: 0.45 },
    incompleteLactateToAcetate: true,
    substrateNotes:
      'facultative anaerobe performing incomplete 4e⁻ anaerobic lactate oxidation to acetate + HCO₃⁻ (1/3 of lactate COD oxidizable anaerobically; 2/3 accumulates as soluble acetate in 2-pool L1/L2 balance; aerobic O₂ crossover can oxidize both pools via TCA per Pinchuk et al. 2011)',
    competingNonEetRatePerS: 4.0e-7,
    reference:
      'Myers CR, Nealson KH (1988), Science 240:1319-1321; Lanthier M, Gregory KB, Lovley DR (2008), FEMS Microbiol Lett 278:29-35 (10.1111/j.1574-6968.2007.00964.x); Watson VJ, Logan BE (2010), Biotechnol Bioeng 105:489-498 (10.1002/bit.22556); Pinchuk GE et al. (2011), Appl Environ Microbiol 77:8234-8240 (10.1128/AEM.05382-11).',
  }),
  makeMicrobeRecord({
    id: 'synechocystis_pcc6803',
    scientificName: 'Synechocystis sp. PCC 6803',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.25, lactate: 0.2, glucose: 0.5, wastewater: 0.2 },
    substrateNotes: 'phototrophic cyanobacterium with limited dark heterotrophic glucose utilization',
    competingNonEetRatePerS: 5.0e-7,
    reference:
      'Pisciotta JM, et al. (2010). Light-dependent electrogenic activity of cyanobacteria. PLoS One 5:e10821.',
  }),
  makeMicrobeRecord({
    id: 'geobacter_anodireducens_sd1',
    scientificName: 'Geobacter anodireducens SD-1',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'strict_anaerobe',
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
    substrateCompatibility: { acetate: 1.0, lactate: 0.25, glucose: 0.0, wastewater: 0.15 },
    substrateNotes: 'strictly anaerobic Geobacteraceae acetate oxidizer; non-fermentative on glucose',
    competingNonEetRatePerS: 2.0e-7,
    reference:
      'Sun D, et al. (2014). Geobacter anodireducens sp. nov., an exoelectrogenic microbe in bioelectrochemical systems. Int J Syst Evol Microbiol 64:3485-3491.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_putrefaciens',
    scientificName: 'Shewanella putrefaciens',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.15, lactate: 1.0, glucose: 0.2, wastewater: 0.4 },
    incompleteLactateToAcetate: true,
    substrateNotes: 'facultative lactate-oxidizing electrogen performing incomplete 4e⁻ anaerobic lactate -> acetate oxidation; limited anaerobic acetate utilization',
    competingNonEetRatePerS: 4.5e-7,
    reference:
      'Kim BH, et al. (1999). Direct electrode reaction of Fe(III)-reducing bacterium, Shewanella putrefaciens. J Microbiol Biotechnol 9:127-131.',
  }),
  makeMicrobeRecord({
    id: 'rhodoferax_ferrireducens_t118',
    scientificName: 'Rhodoferax ferrireducens T118',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.7, lactate: 0.85, glucose: 1.0, wastewater: 0.65 },
    substrateNotes: 'facultative psychrotolerant electrogen documented for direct glucose oxidation to anode',
    directGlucoseOxidation: true,
    competingNonEetRatePerS: 5.0e-7,
    reference:
      'Chaudhuri SK, Lovley DR (2003). Electricity generation by direct oxidation of glucose in mediatorless microbial fuel cells. Nat Biotechnol 21:1229-1232.',
  }),
  makeMicrobeRecord({
    id: 'shewanella_oneidensis_mr4',
    scientificName: 'Shewanella sp. MR-4',
    inoculumType: 'pure_culture',
    oxygenTolerance: 'facultative_anaerobe',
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
    substrateCompatibility: { acetate: 0.15, lactate: 1.0, glucose: 0.25, wastewater: 0.45 },
    incompleteLactateToAcetate: true,
    substrateNotes:
      'Black Sea marine facultative isolate (Shewanella sp. MR-4; catalog ID shewanella_oneidensis_mr4 retained for manifest compatibility); incomplete 4e⁻ anaerobic lactate -> acetate iron/manganese reducer with limited anaerobic acetate/glucose uptake; strain-specific MFC kinetics remain illustrative/uncalibrated',
    competingNonEetRatePerS: 4.5e-7,
    reference:
      'Dollhopf ME, Nealson KH, Simon DM, Luther GW (2000). Kinetics of Fe(III) and Mn(IV) reduction by the Black Sea strain of Shewanella putrefaciens using in situ solid state voltammetric Au/Hg electrodes. Mar Chem 70(1-3):171-180 (10.1016/S0304-4203(00)00030-9); isolation: Tebo BM, Rosson RA, Nealson KH (1991), Black Sea Oceanography, NATO ASI Series C 351:173-185.',
  }),
] as const;

const MICROBE_BY_ID = new Map(MICROBE_CATALOG.map((m) => [m.id, m]));

export function hasMicrobe(id: string): boolean {
  return MICROBE_BY_ID.has(id);
}

export function getMicrobe(id: string): MicrobeProfileRecord {
  return MICROBE_BY_ID.get(id) ?? MICROBE_CATALOG[0];
}

/**
 * Returns the documented default compatible substrate for a given organism or consortium
 * (used strictly for backward-compatible migration of legacy v0.2.0–v0.5.0 manifests).
 */
export function getDefaultSubstrateForMicrobe(microbeId: string): SubstrateType {
  const m = getMicrobe(microbeId);
  if (m.cultureType === 'mixed_consortium') return 'wastewater';
  const order: readonly SubstrateType[] = ['acetate', 'lactate', 'glucose', 'wastewater'];
  let best: SubstrateType = 'acetate';
  let bestScore = -1;
  for (const sub of order) {
    const score = m.substrateCompatibility[sub];
    if (score > bestScore) {
      bestScore = score;
      best = sub;
    }
  }
  return best;
}
