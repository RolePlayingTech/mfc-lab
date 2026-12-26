import type { SubstrateType } from './types.ts';

/**
 * Core physical constants, corrected unit conversions, and electrochemical/biological
 * utility functions adapted and audited from vendor/mess-simulations (MIT, dfe8c86f).
 *
 * Canonical internal units: SI (kg, m, s, K, mol, A, V, Ω, J, W).
 */

export const PHYSICAL_CONSTANTS = {
  /** Faraday constant [C/mol] (CODATA 2018) */
  FARADAY: 96485.33212,
  /** Universal gas constant [J/(mol·K)] (CODATA 2018) */
  GAS_CONSTANT: 8.314462618,
  /** Molar mass of O2 [kg/mol] (32 g/mol = 0.032 kg/mol) */
  MOLAR_MASS_O2_KG: 0.032,
  /** Electrons transferred per mole of O2 reduced (4 mol e- / mol O2) */
  ELECTRONS_PER_MOLE_O2: 4,
  /** Standard reference temperature [K] (25 °C) */
  STANDARD_TEMP_K: 298.15,
  /** Standard atmospheric pressure [Pa] (1 atm) */
  STANDARD_ATM_PA: 101325,
  /** Standard dry-air O2 mole fraction [-] */
  AMBIENT_O2_MOLE_FRACTION: 0.2095,
  /**
   * Aqueous electrolyte ionic conductivity Arrhenius/Walden activation energy [J/mol].
   * Literature range: 12,000–18,000 J/mol (~+1.6% to +2.4%/K; 15,000 J/mol gives +2.03%/K at 25 °C).
   */
  EA_CONDUCTIVITY_J_PER_MOL: 15000,
  /** Hydrated ion-exchange membrane ionic mobility activation energy [J/mol] (literature range 10–16 kJ/mol). */
  EA_MEMBRANE_IONIC_J_PER_MOL: 13000,
  /** Neutral-pH cathode ORR apparent kinetic activation energy [J/mol] (illustrative neutral-pH range 25–45 kJ/mol). */
  EA_ORR_DEFAULT_J_PER_MOL: 30000,
  /** Neutral-pH anodic bio-electrocatalysis thermal activation energy [J/mol] (illustrative, bounded above T_opt). */
  EA_ANODE_EET_J_PER_MOL: 30000,
  /** Saturated KCl Ag/AgCl reference electrode potential vs SHE at 25 °C [V] (Bard & Faulkner / Logan 2006). */
  E_AG_AGCL_SAT_25C_V: 0.197,
  /** Saturated KCl Ag/AgCl reference electrode temperature coefficient dE/dT [V/K] (-0.66 mV/K). */
  D_E_AG_AGCL_DT_V_PER_K: -6.6e-4,
  /** Standard 4e- ORR half-cell potential E°(O2/H2O) vs SHE at 298.15 K [V]. */
  E0_ORR_SHE_25C_V: 1.229,
  /** Thermodynamic temperature coefficient dE°/dT of 4e- ORR (O2 + 4H+ + 4e- -> 2H2O) vs SHE [V/K] (-0.846 mV/K). */
  D_E0_ORR_DT_V_PER_K: -8.46e-4,
  /** Standard acetate/bicarbonate half-cell potential E°(HCO3-/CH3COO-) vs SHE at 298.15 K [V] (Logan et al. 2006). */
  E0_ACETATE_SHE_25C_V: 0.187,
  /** Thermodynamic temperature coefficient dE°/dT of 2HCO3- + 9H+ + 8e- -> CH3COO- + 4H2O vs SHE [V/K] (-0.439 mV/K, NIST S°). */
  D_E0_ACETATE_DT_V_PER_K: -4.39e-4,
  /** Reference anodic acetate/bicarbonate half-cell equilibrium potential vs SHE at 25 °C, pH 7.0, S_ref = 1.0 kg/m³ [V] (Logan et al. 2006). */
  E_ANODE_ACETATE_REF_SHE_25C_V: -0.296,
  /** Reference biodegradable COD concentration S_ref for unclamped acetate-equivalent Nernst activity [kg O2-eq/m³] (= 1.0 g/L). */
  NERNST_SUBSTRATE_REF_COD_KG_PER_M3: 1.0,
  /** Numerical positivity floor for substrate concentration inside ln(max(S, S_floor)/S_ref) [kg/m³]. */
  NERNST_SUBSTRATE_FLOOR_KG_PER_M3: 1e-6,
  /**
   * Trace background soluble-acetate product COD floor [kg O₂-eq/m³] (= 1 mg COD/L ≈ 15.6 µM)
   * used inside the 4e⁻ incomplete lactate -> acetate Nernst quotient [Ac⁻]/[Lac⁻] when
   * accumulated acetate is initially zero (#27).
   */
  NERNST_PRODUCT_FLOOR_KG_PER_M3: 1e-3,
  /**
   * Dry biofilm COD density ρ_bio [kg COD/m³] for physical thickness δ_b = (X_bio,act + X_bio,inact) / ρ_bio.
   * Literature range 30–50 kg COD/m³ (Marcus et al. 2007, Biotechnol Bioeng 98:1171-1182).
   */
  BIOFILM_DENSITY_KG_PER_M3: 40.0,
  /** Aerobic heterotrophic biomass yield Y_aer [kg biomass COD / kg substrate COD] (illustrative). */
  AEROBIC_HETEROTROPH_YIELD: 0.35,
  /** Competing anaerobic non-EET (fermentation/methanogenesis) yield Y_nonEET [kg bio COD / kg COD] (illustrative). */
  COMPETING_ANAEROBIC_YIELD: 0.1,
  /** Fraction of decayed active biofilm retained as inactive EPS / inert biofilm layer [-] (illustrative). */
  BIOFILM_INERT_DECAY_FRACTION: 0.35,
  /**
   * Default active electrogenic biofilm maximum specific COD uptake rate q_max [kg COD / (kg bio · s)]
   * (~32.8 d⁻¹; Marcus et al. 2007 Biotechnol Bioeng 98:1171-1182 scale).
   */
  DEFAULT_ELECTROGENIC_QMAX_PER_S: 3.8e-4,
  /**
   * Mature conductive multi-layer biofilm (65 µm reference, ~40 cell layers) cytochrome site
   * density scaling relative to bare-electrode catalog i0_a [1] (illustrative; shared identically
   * by L1 and L2 single-electron RDS n=1 asymmetric Butler-Volmer kinetics).
   */
  BIOFILM_MULTILAYER_I0_FACTOR: 18.0,
} as const;

/**
 * L2 porous-anode projected-area maximum aerobic heterotrophic O2 scavenging capacity
 * [mol O₂/(m²·s)] (illustrative; distributed conservatively across anode thickness via w(x)
 * with ∫ w(x) dx = 1, and scaled by organism aerobicHeterotrophFraction and substrate compatibility).
 */
export const L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S = 1.6e-7;

export type AnodeRedoxCoupleId = SubstrateType | 'lactate_to_acetate_4e';

export interface SubstrateThermodynamicsEntry<TId extends AnodeRedoxCoupleId = SubstrateType> {
  readonly id: TId;
  readonly reaction: string;
  /** Standard reduction potential E° vs SHE at 25 °C (pH 0, unit activities) [V vs SHE] */
  readonly e0She25CV: number;
  /** Thermodynamic entropy coefficient dE°/dT [V/K] */
  readonly dE0DtVPerK: number;
  /** Reference equilibrium potential E°' vs SHE at 25 °C, pH 7.0, 1 g COD/L (or equimolar [Ac]=[Lac] for 4e⁻), ~5 mM HCO3- [V vs SHE] */
  readonly eRefPh7She25CV: number;
  /** Stoichiometric electrons transferred per mole substrate oxidized n [mol e-/mol] */
  readonly electronsPerMol: number;
  /** Stoichiometric proton-to-electron ratio H+/e- = m/n for the bicarbonate reference reaction [-] */
  readonly protonsPerElectron: number;
  /** Moles of dissolved inorganic carbon (DIC) produced per mole substrate oxidized ν_DIC [mol C/mol] */
  readonly dicStoichiometry: number;
  /** Weak-acid pK_a(25 °C) of the electron donor (null for neutral non-electrolytes like glucose) */
  readonly substratePka25C: number | null;
  /** Weak-acid pK_a(25 °C) of soluble organic oxidation product (4.756 for acetate in 4e⁻ lactate -> acetate, else null) */
  readonly productPka25C: number | null;
  /** Precomputed ln(Q_ref) anchoring E_an,eq(25 °C, pH 7.0, reference state) === eRefPh7She25CV */
  readonly lnQRef: number;
  readonly status: 'literature_range' | 'illustrative';
  readonly source: string;
  readonly note: string;
}

const NERNST_SLOPE_25C_V_PER_PH =
  (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * PHYSICAL_CONSTANTS.STANDARD_TEMP_K) /
  PHYSICAL_CONSTANTS.FARADAY;

/**
 * First thermodynamic dissociation constant pK_a1(T) of aqueous carbonic acid
 * (CO₂(aq)/H₂CO₃* ⇌ H⁺ + HCO₃⁻, zero ionic strength), valid 0–50 °C (smooth across 0–70 °C).
 * Source: Harned & Davis, J. Am. Chem. Soc. 1943, 65(10):2030–2037 (10.1021/ja01250a059).
 * At 298.15 K (25 °C): pK_a1 = 6.3511.
 */
export function carbonatePka1(temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K): number {
  const T = Math.max(273.15, temperatureK);
  return 3404.71 / T + 0.032786 * T - 14.8435;
}

/**
 * Second thermodynamic dissociation constant pK_a2(T) of aqueous carbonic acid
 * (HCO₃⁻ ⇌ H⁺ + CO₃²⁻, zero ionic strength), valid 0–50 °C (smooth across 0–70 °C).
 * Source: Harned & Scholes, J. Am. Chem. Soc. 1941, 63(6):1706–1709 (10.1021/ja01851a058).
 * At 298.15 K (25 °C): pK_a2 = 10.3296.
 */
export function carbonatePka2(temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K): number {
  const T = Math.max(273.15, temperatureK);
  return 2902.39 / T + 0.02379 * T - 6.498;
}

export interface CarbonateSpeciationFractions {
  /** α₀ = [CO₂(aq) + H₂CO₃] / C_T */
  readonly alpha0Co2Aq: number;
  /** α₁ = [HCO₃⁻] / C_T */
  readonly alpha1Hco3: number;
  /** α₂ = [CO₃²⁻] / C_T */
  readonly alpha2Co3: number;
  readonly pKa1: number;
  readonly pKa2: number;
}

/**
 * Exact aqueous dissolved-inorganic-carbon (DIC) ionization fractions α₀, α₁, α₂
 * summing identically to 1.0 across all pH values (zero ionic strength, Harned & Davis 1943 /
 * Harned & Scholes 1941).
 */
export function carbonateSpeciationFractions(
  ph: number,
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): CarbonateSpeciationFractions {
  const pKa1 = carbonatePka1(temperatureK);
  const pKa2 = carbonatePka2(temperatureK);
  const ratio0To1 = Math.pow(10, pKa1 - ph);
  const ratio2To1 = Math.pow(10, ph - pKa2);
  const denom = 1 + ratio0To1 + ratio2To1;
  const alpha1Hco3 = 1 / denom;
  return {
    alpha0Co2Aq: ratio0To1 * alpha1Hco3,
    alpha1Hco3,
    alpha2Co3: ratio2To1 * alpha1Hco3,
    pKa1,
    pKa2,
  };
}

/**
 * Conjugate-base ionization fraction α_sub⁻ = [A⁻] / ([HA] + [A⁻]) for weak-acid substrates
 * (acetate pK_a = 4.756, Harned & Ehlers 1933; lactate pK_a = 3.86; neutral glucose → 1).
 */
export function substrateConjugateBaseFraction(ph: number, pka: number | null): number {
  if (pka === null) return 1;
  return 1 / (1 + Math.pow(10, pka - ph));
}

const REF_ALPHA1_PH7_25C = carbonateSpeciationFractions(
  7.0,
  PHYSICAL_CONSTANTS.STANDARD_TEMP_K
).alpha1Hco3;

function makeSubstrateThermo<TId extends AnodeRedoxCoupleId>(params: {
  id: TId;
  reaction: string;
  e0She25CV: number;
  dE0DtVPerK: number;
  eRefPh7She25CV: number;
  electronsPerMol: number;
  protonsPerElectron: number;
  dicStoichiometry: number;
  substratePka25C: number | null;
  productPka25C?: number | null;
  status: 'literature_range' | 'illustrative';
  source: string;
  note: string;
}): SubstrateThermodynamicsEntry<TId> {
  const rtOverNF25 =
    (PHYSICAL_CONSTANTS.GAS_CONSTANT * PHYSICAL_CONSTANTS.STANDARD_TEMP_K) /
    (params.electronsPerMol * PHYSICAL_CONSTANTS.FARADAY);
  const lnQRef =
    (params.e0She25CV -
      params.protonsPerElectron * NERNST_SLOPE_25C_V_PER_PH * 7.0 -
      params.eRefPh7She25CV) /
    rtOverNF25;
  return { ...params, productPka25C: params.productPka25C ?? null, lnQRef };
}

/**
 * Single canonical substrate half-cell thermodynamics table consumed by BOTH L1 and L2.
 * Eliminates duplicate L1/L2 Nernst constants and acetate-only hardcoding (SCI-04) and models
 * smooth aqueous carbonate (CO₂(aq)/HCO₃⁻/CO₃²⁻; Harned & Davis 1943, Harned & Scholes 1941)
 * plus weak-acid substrate speciation (acetate pK_a = 4.756, Harned & Ehlers 1933; lactate
 * pK_a = 3.86) across the full pH range (Issue #27):
 *
 * - At fixed total dissolved inorganic carbon C_T (anchored so [HCO₃⁻](pH 7.0, 25 °C) = 5 mM)
 *   and total substrate COD S, substituting [HCO₃⁻] = α₁(pH, T)·C_T and [Sub⁻] = α_sub⁻(pH)·C_sub
 *   adds exact equilibrium speciation shift:
 *     ΔE_spec = (RT / nF) · [ν_DIC · ln(α₁(pH, T) / α₁(7, 298.15)) − ln(α_sub⁻(pH) / α_sub⁻(7))]
 * - At 25 °C, pH 7.0, 1 g COD/L, ΔE_spec === 0 identically, preserving the Logan et al. (2006)
 *   reference potentials (−0.296 V acetate, −0.335 V lactate, −0.428 V glucose) to machine precision.
 * - Across pH ~7–9 (HCO₃⁻ dominated), single-chamber EMF slope approaches +7.4 / +9.9 / +14.8 mV/pH;
 *   below pK_a1(T) ≈ 6.35 (CO₂(aq) dominated) it transitions smoothly through −7.4 mV/pH (pH ~5.5
 *   acetate) to 0 mV/pH below pK_a,sub (1.0 H⁺/e⁻ neutral-acid → CO₂(aq)).
 * - At S = 0 or abiotic open circuit, NERNST_SUBSTRATE_FLOOR_KG_PER_M3 (1e-6 kg/m³) prevents
 *   ln(0) = -Infinity, yielding the ideal thermodynamic floor EMF (~1.06–1.10 V), NOT a measured abiotic OCV.
 */
export const SUBSTRATE_THERMODYNAMICS: Readonly<
  Record<SubstrateType, SubstrateThermodynamicsEntry>
> = {
  acetate: makeSubstrateThermo({
    id: 'acetate',
    reaction: '2 HCO3- + 9 H+ + 8 e- <-> CH3COO- + 4 H2O (with CO2(aq)/HCO3-/CO3^2- & CH3COOH speciation)',
    e0She25CV: PHYSICAL_CONSTANTS.E0_ACETATE_SHE_25C_V,
    dE0DtVPerK: PHYSICAL_CONSTANTS.D_E0_ACETATE_DT_V_PER_K,
    eRefPh7She25CV: -0.296,
    electronsPerMol: 8,
    protonsPerElectron: 9 / 8,
    dicStoichiometry: 2,
    substratePka25C: 4.756,
    status: 'literature_range',
    source:
      'Logan et al., ES&T 2006 (10.1021/es0605016); Harned & Davis, JACS 1943 (10.1021/ja01250a059); Harned & Ehlers, JACS 1933 (10.1021/ja01329a027)',
    note: 'Complete acetate mineralization benchmark at 25 °C, pH 7.0, 1 g COD/L, 5 mM HCO3- with exact aqueous carbonate and acetic-acid speciation.',
  }),
  lactate: makeSubstrateThermo({
    id: 'lactate',
    reaction: '3 HCO3- + 14 H+ + 12 e- <-> CH3CHOHCOO- + 6 H2O (with CO2(aq)/HCO3-/CO3^2- & lactic-acid speciation)',
    e0She25CV: 0.156,
    dE0DtVPerK: -4.5e-4,
    eRefPh7She25CV: -0.335,
    electronsPerMol: 12,
    protonsPerElectron: 14 / 12,
    dicStoichiometry: 3,
    substratePka25C: 3.86,
    status: 'literature_range',
    source:
      'Thauer et al., Bacteriol Rev 1977 (10.1128/br.41.1.100-180.1977); Harned & Davis, JACS 1943 (10.1021/ja01250a059)',
    note: 'Complete 12 e- lactate mineralization with exact aqueous carbonate and lactic-acid speciation (for consortia / TCA-capable microbes). Anaerobic Shewanella & Desulfovibrio route through the 4 e- incomplete lactate -> acetate couple (#27).',
  }),
  glucose: makeSubstrateThermo({
    id: 'glucose',
    reaction: '6 HCO3- + 30 H+ + 24 e- <-> C6H12O6 + 12 H2O (with CO2(aq)/HCO3-/CO3^2- speciation)',
    e0She25CV: 0.105,
    dE0DtVPerK: -5.4e-4,
    eRefPh7She25CV: -0.428,
    electronsPerMol: 24,
    protonsPerElectron: 30 / 24,
    dicStoichiometry: 6,
    substratePka25C: null,
    status: 'literature_range',
    source:
      'Thauer et al., Bacteriol Rev 1977 (10.1128/br.41.1.100-180.1977); Logan et al., ES&T 2006 (10.1021/es0605016); Harned & Davis, JACS 1943',
    note: 'Ideal thermodynamic 24 e- complete glucose mineralization with exact aqueous carbonate speciation. Real fermentative MFC anodes route glucose through the acetate couple unless directGlucoseOxidation is documented.',
  }),
  wastewater: makeSubstrateThermo({
    id: 'wastewater',
    reaction: '2 HCO3- + 9 H+ + 8 e- <-> CH3COO- + 4 H2O (acetate-equivalent COD proxy with carbonate speciation)',
    e0She25CV: PHYSICAL_CONSTANTS.E0_ACETATE_SHE_25C_V,
    dE0DtVPerK: PHYSICAL_CONSTANTS.D_E0_ACETATE_DT_V_PER_K,
    eRefPh7She25CV: -0.296,
    electronsPerMol: 8,
    protonsPerElectron: 9 / 8,
    dicStoichiometry: 2,
    substratePka25C: 4.756,
    status: 'illustrative',
    source: 'Logan et al., ES&T 2006; Harned & Davis, JACS 1943 (acetate-equivalent municipal wastewater COD thermodynamic proxy)',
    note: 'Explicit illustrative acetate-equivalent thermodynamic proxy for complex mixed-organic municipal wastewater with exact aqueous carbonate speciation.',
  }),
} as const;

/**
 * Canonical 4e⁻ incomplete anaerobic lactate -> acetate + HCO₃⁻ half-cell thermodynamics
 * (Shewanella oneidensis MR-1, S. putrefaciens, Shewanella sp. MR-4, Desulfovibrio vulgaris; #27):
 *   CH3COO- + HCO3- + 5 H+ + 4 e- <-> CH3CHOHCOO- + 2 H2O
 * - ΔG°_red(25 °C) = (-516.72 + 2*(-237.18)) - (-369.41 - 586.85) = -34.82 kJ/mol (Thauer et al. 1977)
 *   => E°(25 °C) = +34,820 / (4 F) = +0.09022 V vs SHE; E°'(pH 7, 1 M) = -0.4274 V vs SHE.
 * - Reference E_ref(25 °C, pH 7.0, 5 mM HCO3-, equimolar [Ac]=[Lac]) = -0.4615 V vs SHE.
 * - dE°/dT = -4.72e-4 V/K (exact Hess's-law closure: 4*(-4.72e-4) + 8*(-4.39e-4) = 12*(-4.50e-4)).
 * - Molar ratio [Ac]/[Lac] = (S_ac / 64) / (S_lac / 96) = 1.5 * S_ac / S_lac.
 */
export const INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS: SubstrateThermodynamicsEntry<'lactate_to_acetate_4e'> =
  makeSubstrateThermo({
    id: 'lactate_to_acetate_4e',
    reaction:
      'CH3COO- + HCO3- + 5 H+ + 4 e- <-> CH3CHOHCOO- + 2 H2O (with CO2(aq)/HCO3-/CO3^2-, acetic-acid & lactic-acid speciation)',
    e0She25CV: 0.09022,
    dE0DtVPerK: -4.72e-4,
    eRefPh7She25CV: -0.46146,
    electronsPerMol: 4,
    protonsPerElectron: 5 / 4,
    dicStoichiometry: 1,
    substratePka25C: 3.86,
    productPka25C: 4.756,
    status: 'literature_range',
    source:
      'Thauer et al., Bacteriol Rev 1977 (10.1128/br.41.1.100-180.1977); Lanthier et al., FEMS Microbiol Lett 2008 (10.1111/j.1574-6968.2007.00964.x); Watson & Logan, Biotechnol Bioeng 2010 (10.1002/bit.22556); Pinchuk et al., AEM 2011 (10.1128/AEM.05382-11)',
    note: 'Anaerobic incomplete 4e- lactate oxidation to acetate + HCO3- (1/3 of lactate COD released as EET + biofilm growth; 2/3 excreted as soluble acetate). Anchored at 25 °C, pH 7.0, 5 mM HCO3-, equimolar [Ac]=[Lac].',
  });

export function getSubstrateThermodynamics(
  couple: AnodeRedoxCoupleId = 'acetate'
): SubstrateThermodynamicsEntry<AnodeRedoxCoupleId> {
  if (couple === 'lactate_to_acetate_4e') {
    return INCOMPLETE_LACTATE_TO_ACETATE_THERMODYNAMICS;
  }
  return SUBSTRATE_THERMODYNAMICS[couple] ?? SUBSTRATE_THERMODYNAMICS.acetate;
}

/**
 * Exact instantaneous local proton-to-electron stoichiometry −(1/s_N)·(∂E_an,eq/∂pH)
 * accounting for aqueous carbonate (CO₂(aq)/HCO₃⁻/CO₃²⁻) and weak-acid donor/product speciation:
 *   (m/n)_eff(pH, T) = m/n − (ν_DIC / n)·(α₀ − α₂) − (1 / n)·(1 − α_prod⁻) + (1 / n)·(1 − α_sub⁻)
 */
export function effectiveAnodeProtonsPerElectron(
  couple: AnodeRedoxCoupleId,
  anolytePh: number,
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): number {
  const th = getSubstrateThermodynamics(couple);
  const { alpha0Co2Aq, alpha2Co3 } = carbonateSpeciationFractions(anolytePh, temperatureK);
  const alphaSub = substrateConjugateBaseFraction(anolytePh, th.substratePka25C);
  const alphaProd = substrateConjugateBaseFraction(anolytePh, th.productPka25C);
  return (
    th.protonsPerElectron -
    (th.dicStoichiometry / th.electronsPerMol) * (alpha0Co2Aq - alpha2Co3) -
    (1 - alphaProd) / th.electronsPerMol +
    (1 - alphaSub) / th.electronsPerMol
  );
}

/**
 * Shared canonical anodic half-cell Nernst equilibrium potential E_an,eq [V vs SHE]
 * consumed identically by L1 (`computeHalfCellThermodynamics`, `evaluateCircuit`) and
 * L2 (`solveL2PorousAnodeOperatingPoint`). Includes exact aqueous carbonate
 * (CO₂(aq) ⇌ HCO₃⁻ ⇌ CO₃²⁻), conjugate-acid donor/product speciation, and for
 * `lactate_to_acetate_4e` the dynamic molar quotient [Ac⁻]/[Lac⁻] = (3/2)·S_ac/S_lac (#27).
 */
export function anodeEquilibriumPotentialSheV(
  couple: AnodeRedoxCoupleId,
  temperatureK: number,
  anolytePh: number,
  codKgPerM3: number,
  productAcetateCodKgPerM3 = 0
): number {
  const th = getSubstrateThermodynamics(couple);
  const dT = temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K;
  const nernstSlopeVPerPh =
    (Math.LN10 * PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) / PHYSICAL_CONSTANTS.FARADAY;
  const rtOverNF =
    (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) /
    (th.electronsPerMol * PHYSICAL_CONSTANTS.FARADAY);
  const e0An = th.e0She25CV + th.dE0DtVPerK * dT;
  const sEff = Math.max(PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_FLOOR_KG_PER_M3, codKgPerM3);
  const { alpha1Hco3 } = carbonateSpeciationFractions(anolytePh, temperatureK);
  const alphaSub = substrateConjugateBaseFraction(anolytePh, th.substratePka25C);
  const refAlphaSub = substrateConjugateBaseFraction(7.0, th.substratePka25C);
  const alphaProd = substrateConjugateBaseFraction(anolytePh, th.productPka25C);
  const refAlphaProd = substrateConjugateBaseFraction(7.0, th.productPka25C);
  const speciationTermV =
    rtOverNF *
    (th.dicStoichiometry * Math.log(alpha1Hco3 / REF_ALPHA1_PH7_25C) +
      Math.log(alphaProd / refAlphaProd) -
      Math.log(alphaSub / refAlphaSub));
  const concentrationTermV =
    couple === 'lactate_to_acetate_4e'
      ? -rtOverNF *
        (th.lnQRef +
          Math.log(
            sEff /
              (1.5 *
                Math.max(
                  PHYSICAL_CONSTANTS.NERNST_PRODUCT_FLOOR_KG_PER_M3,
                  productAcetateCodKgPerM3
                ))
          ))
      : -rtOverNF *
        (th.lnQRef + Math.log(sEff / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3));
  return (
    e0An -
    th.protonsPerElectron * nernstSlopeVPerPh * anolytePh +
    concentrationTermV +
    speciationTermV
  );
}

/**
 * Explicit provenance descriptors for Issue #6 L1 electrochemistry constants so UI and
 * documentation never hide illustrative vs literature-range status.
 */
export const ELECTROCHEMISTRY_PROVENANCE = {
  conductivityEa: {
    valueJPerMol: PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL,
    rangeJPerMol: [12000, 18000] as const,
    slopeAt25CPctPerK:
      (PHYSICAL_CONSTANTS.EA_CONDUCTIVITY_J_PER_MOL /
        (PHYSICAL_CONSTANTS.GAS_CONSTANT *
          PHYSICAL_CONSTANTS.STANDARD_TEMP_K *
          PHYSICAL_CONSTANTS.STANDARD_TEMP_K)) *
      100,
    status: 'literature_range' as const,
    source: 'Aqueous PBS / municipal wastewater ionic conductivity temperature coefficient (1.6–2.4 %/K at 25 °C)',
  },
  orrEa: {
    valueJPerMol: PHYSICAL_CONSTANTS.EA_ORR_DEFAULT_J_PER_MOL,
    rangeJPerMol: [25000, 45000] as const,
    status: 'illustrative' as const,
    source: 'Neutral-pH ORR apparent activation energy range (illustrative L1; pending Issue #9 calibration)',
  },
  anodeEetEa: {
    valueJPerMol: PHYSICAL_CONSTANTS.EA_ANODE_EET_J_PER_MOL,
    rangeJPerMol: [25000, 40000] as const,
    status: 'illustrative' as const,
    source: 'Thermally-bounded bio-anode EET Arrhenius activation (denaturation-capped above organism T_opt)',
  },
  halfCellNernst: {
    status: 'literature_range' as const,
    source: 'Logan et al., ES&T 2006, 40(17):5181-5192; Popat et al., ChemSusChem 2012, 5:1071-1079; NIST standard entropies',
  },
  biofilmDensity: {
    valueKgPerM3: PHYSICAL_CONSTANTS.BIOFILM_DENSITY_KG_PER_M3,
    rangeKgPerM3: [30, 50] as const,
    status: 'literature_range' as const,
    source: 'Marcus et al., Biotechnol Bioeng 2007, 98:1171-1182 (anodic electrogenic biofilm density)',
  },
  l2PorousO2Scavenging: {
    valueMolPerM2S: L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S,
    status: 'illustrative' as const,
    source: 'MFC Lab L2 porous-anode outer-pore aerobic O2 scavenging scale (illustrative, pending calibration)',
  },
} as const;

/**
 * Saturated KCl Ag/AgCl reference electrode potential vs SHE [V] at temperatureK [K]:
 *   E_Ag/AgCl(T) = 0.197 - 6.6e-4 * (T - 298.15)
 */
export function agAgClPotentialVsSheV(
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): number {
  return (
    PHYSICAL_CONSTANTS.E_AG_AGCL_SAT_25C_V +
    PHYSICAL_CONSTANTS.D_E_AG_AGCL_DT_V_PER_K *
      (temperatureK - PHYSICAL_CONSTANTS.STANDARD_TEMP_K)
  );
}

/**
 * Converts a half-cell electrode potential vs SHE [V] to saturated KCl Ag/AgCl [V] at temperatureK [K]:
 *   E_vs_Ag/AgCl = E_vs_SHE - E_Ag/AgCl(T)
 */
export function sheToAgAgClV(
  potentialSheV: number,
  temperatureK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
): number {
  return potentialSheV - agAgClPotentialVsSheV(temperatureK);
}

export const UnitConversions = {
  celsiusToKelvin: (celsius: number): number => celsius + 273.15,
  kelvinToCelsius: (kelvin: number): number => kelvin - 273.15,
  /** 1 mg/L = 0.001 kg/m³ */
  mgPerLToKgPerM3: (mgPerL: number): number => mgPerL * 1e-3,
  /** 1 kg/m³ = 1000 mg/L */
  kgPerM3ToMgPerL: (kgPerM3: number): number => kgPerM3 * 1e3,
  /** 1 W/m² = 100 μW/cm² */
  wattPerM2ToMicroWattPerCm2: (wm2: number): number => wm2 * 100,
  /** 1 μW/cm² = 0.01 W/m² */
  microWattPerCm2ToWattPerM2: (uwcm2: number): number => uwcm2 / 100,
  /**
   * Fixed from upstream MESS-Simulations (which divided by 10 instead of multiplying by 100).
   * 1 A/m² = 10^6 μA / 10^4 cm² = 100 μA/cm².
   */
  amperePerM2ToMicroAmperePerCm2: (am2: number): number => am2 * 100,
  /** Joules to Watt-hours */
  joulesToWh: (joules: number): number => joules / 3600,
};

export const Kinetics = {
  /** Dimensionless Monod factor S / (Ks + S) for S >= 0, Ks > 0 */
  monod: (substrate: number, halfSaturation: number): number => {
    if (substrate <= 0) return 0;
    return substrate / (halfSaturation + substrate);
  },

  /**
   * Arrhenius temperature scaling relative to T_ref [K].
   * Uses explicit activation energy Ea [J/mol] divided by R [J/(mol·K)],
   * fixing the upstream ambiguity where R was omitted.
   */
  arrheniusFactor: (
    temperatureK: number,
    activationEnergyJPerMol = 49887,
    referenceTempK: number = PHYSICAL_CONSTANTS.STANDARD_TEMP_K
  ): number => {
    const exponent =
      -(activationEnergyJPerMol / PHYSICAL_CONSTANTS.GAS_CONSTANT) *
      (1 / temperatureK - 1 / referenceTempK);
    return Math.exp(exponent);
  },

  /** Symmetric Gaussian pH activity factor in (0, 1] around optimum pH */
  phGaussianFactor: (ph: number, optimum = 7.0, width = 1.2): number => {
    const diff = ph - optimum;
    return Math.exp(-(diff * diff) / (2 * width * width));
  },

  /** Nernst equation: E = E0 - (R*T / (n*F)) * ln(activity) [V] */
  nernst: (standardPotentialV: number, temperatureK: number, n: number, activity = 1): number => {
    return (
      standardPotentialV -
      ((PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) / (n * PHYSICAL_CONSTANTS.FARADAY)) *
        Math.log(activity)
    );
  },

  /**
   * Symmetric Butler-Volmer overpotential inversion for α = 0.5:
   * i = 2 * i0 * sinh(0.5 * n * F * η / (R * T))
   * => η = (2 * R * T / (n * F)) * asinh(i / (2 * i0))
   */
  activationOverpotential: (
    currentDensityApm2: number,
    exchangeCurrentDensityApm2: number,
    temperatureK: number,
    n = 2
  ): number => {
    if (currentDensityApm2 <= 0) return 0;
    const prefactor =
      (2 * PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK) / (n * PHYSICAL_CONSTANTS.FARADAY);
    return prefactor * Math.asinh(currentDensityApm2 / (2 * exchangeCurrentDensityApm2));
  },

  /**
   * Exact inversion of single-electron-RDS (n_rds = 1) asymmetric Butler-Volmer equation:
   *   j / i0 = exp(alpha * f * eta) - exp(-(1 - alpha) * f * eta),  where f = F / (R * T)
   * Returns overpotential eta >= 0 [V] for j >= 0 via safeguarded Newton-Raphson (< 1e-12 rel err).
   */
  invertAsymmetricButlerVolmer: (
    currentDensityApm2: number,
    exchangeCurrentDensityApm2: number,
    alpha: number,
    temperatureK: number,
    initialEtaGuess?: number
  ): number => {
    if (currentDensityApm2 <= 0) return 0;
    const i0 = Math.max(1e-12, exchangeCurrentDensityApm2);
    const a = Math.min(0.95, Math.max(0.05, alpha));
    const f = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK);
    const y = currentDensityApm2 / i0;

    if (Math.abs(a - 0.5) < 1e-12) {
      return (2 / f) * Math.asinh(0.5 * y);
    }

    const closedFormEta = () =>
      y < 0.2 ? y / f : Math.log(0.5 * y + Math.sqrt(0.25 * y * y + 1)) / (a * f);

    let lo = 0;
    let hi = Number.POSITIVE_INFINITY;
    const tol = 1e-13 * Math.max(1, y);

    const ensureBracket = () => {
      if (Number.isFinite(hi)) return;
      hi = Math.max(lo * 1.5, 0.1, (Math.log(y + 2) + 1) / (a * f));
      while (Math.exp(a * f * hi) - Math.exp(-(1 - a) * f * hi) < y && hi < 5.0) {
        hi *= 1.5;
      }
    };

    let eta: number;
    if (
      initialEtaGuess !== undefined &&
      Number.isFinite(initialEtaGuess) &&
      initialEtaGuess > 0 &&
      initialEtaGuess < 5.0
    ) {
      // Single guarded trial step: preserves 1-2 iter fast path when warm-start is close,
      // and discards distant/stale guesses immediately to prevent exponential Newton overshoot.
      const ePos = Math.exp(a * f * initialEtaGuess);
      const eNeg = Math.exp(-(1 - a) * f * initialEtaGuess);
      const g = ePos - eNeg - y;
      if (Math.abs(g) <= tol) return initialEtaGuess;
      if (g < 0) lo = initialEtaGuess;
      else hi = initialEtaGuess;
      const dg = f * (a * ePos + (1 - a) * eNeg);
      const next = initialEtaGuess - g / dg;
      if (
        g <= 4 * Math.max(1e-6, y) &&
        Math.abs(next - initialEtaGuess) <= 0.15 &&
        next > lo &&
        next < hi &&
        next < 5.0
      ) {
        eta = next;
      } else {
        lo = 0;
        hi = Number.POSITIVE_INFINITY;
        eta = closedFormEta();
        ensureBracket();
        if (!(eta > lo && eta < hi)) eta = 0.5 * (lo + hi);
      }
    } else {
      eta = closedFormEta();
    }

    for (let iter = 0; iter < 40; iter++) {
      const ePos = Math.exp(a * f * eta);
      const eNeg = Math.exp(-(1 - a) * f * eta);
      const g = ePos - eNeg - y;
      if (Math.abs(g) <= tol) break;
      if (g < 0) lo = eta;
      else hi = eta;
      if (Number.isFinite(hi) && hi - lo <= 1e-14 * Math.max(1, hi)) break;
      const dg = f * (a * ePos + (1 - a) * eNeg);
      const next = eta - g / dg;
      if (
        next > lo &&
        next < hi &&
        next < 5.0 &&
        (Number.isFinite(hi) || next <= eta + 0.25)
      ) {
        eta = next;
      } else {
        ensureBracket();
        eta = next > lo && next < hi ? next : 0.5 * (lo + hi);
      }
    }
    return eta;
  },

  /**
   * Exact inversion of parallel support + coated catalyst Butler-Volmer (n_rds = 1):
   *   j_c(eta) = j_sup(eta) + f_load(L_cat) * j_cat_ref(eta)
   * Recovers bare support kinetics identically when f_load = 0, via safeguarded Newton-Raphson.
   */
  invertParallelCathodeButlerVolmer: (
    currentDensityApm2: number,
    i0SupportApm2: number,
    alphaSupport: number,
    i0CatalystRefApm2: number,
    alphaCatalyst: number,
    loadingFactor: number,
    temperatureK: number,
    initialEtaGuess?: number
  ): number => {
    if (currentDensityApm2 <= 0) return 0;
    const i0Sup = Math.max(1e-12, i0SupportApm2);
    const i0CatEff = Math.max(0, loadingFactor * i0CatalystRefApm2);
    if (i0CatEff <= 0) {
      return Kinetics.invertAsymmetricButlerVolmer(
        currentDensityApm2,
        i0Sup,
        alphaSupport,
        temperatureK,
        initialEtaGuess
      );
    }

    const f = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK);
    const aS = Math.min(0.95, Math.max(0.05, alphaSupport));
    const aC = Math.min(0.95, Math.max(0.05, alphaCatalyst));
    const aMin = aS < aC ? aS : aC;
    const i0Max = i0Sup > i0CatEff ? i0Sup : i0CatEff;

    const closedFormEta = () => {
      const yTot = currentDensityApm2 / (i0Sup + i0CatEff);
      if (yTot < 0.2) return yTot / f;
      const yS = currentDensityApm2 / i0Sup;
      const yC = currentDensityApm2 / i0CatEff;
      const etaS = Math.log(0.5 * yS + Math.sqrt(0.25 * yS * yS + 1)) / (aS * f);
      const etaC = Math.log(0.5 * yC + Math.sqrt(0.25 * yC * yC + 1)) / (aC * f);
      return etaS < etaC ? etaS : etaC;
    };

    let lo = 0;
    let hi = Number.POSITIVE_INFINITY;
    const tol = 1e-13 * Math.max(1e-6, currentDensityApm2);

    const ensureBracket = () => {
      if (Number.isFinite(hi)) return;
      hi = Math.max(lo * 1.5, 0.1, (Math.log(currentDensityApm2 / i0Max + 2) + 1) / (aMin * f));
      while (
        i0Sup * (Math.exp(aS * f * hi) - Math.exp(-(1 - aS) * f * hi)) +
          i0CatEff * (Math.exp(aC * f * hi) - Math.exp(-(1 - aC) * f * hi)) <
          currentDensityApm2 &&
        hi < 5.0
      ) {
        hi *= 1.5;
      }
    };

    let eta: number;
    if (
      initialEtaGuess !== undefined &&
      Number.isFinite(initialEtaGuess) &&
      initialEtaGuess > 0 &&
      initialEtaGuess < 5.0
    ) {
      // Single guarded trial step: keeps 1-2 iter fast path on close warm starts,
      // and discards distant guesses immediately to prevent exponential overshoot.
      const ePosS = Math.exp(aS * f * initialEtaGuess);
      const eNegS = Math.exp(-(1 - aS) * f * initialEtaGuess);
      const ePosC = Math.exp(aC * f * initialEtaGuess);
      const eNegC = Math.exp(-(1 - aC) * f * initialEtaGuess);
      const g = i0Sup * (ePosS - eNegS) + i0CatEff * (ePosC - eNegC) - currentDensityApm2;
      if (Math.abs(g) <= tol) return initialEtaGuess;
      if (g < 0) lo = initialEtaGuess;
      else hi = initialEtaGuess;
      const dg =
        f *
        (i0Sup * (aS * ePosS + (1 - aS) * eNegS) + i0CatEff * (aC * ePosC + (1 - aC) * eNegC));
      const next = initialEtaGuess - g / dg;
      if (
        g <= 4 * Math.max(1e-6, currentDensityApm2) &&
        Math.abs(next - initialEtaGuess) <= 0.15 &&
        next > lo &&
        next < hi &&
        next < 5.0
      ) {
        eta = next;
      } else {
        lo = 0;
        hi = Number.POSITIVE_INFINITY;
        eta = closedFormEta();
        ensureBracket();
        if (!(eta > lo && eta < hi)) eta = 0.5 * (lo + hi);
      }
    } else {
      eta = closedFormEta();
    }

    for (let iter = 0; iter < 40; iter++) {
      const ePosS = Math.exp(aS * f * eta);
      const eNegS = Math.exp(-(1 - aS) * f * eta);
      const ePosC = Math.exp(aC * f * eta);
      const eNegC = Math.exp(-(1 - aC) * f * eta);
      const g = i0Sup * (ePosS - eNegS) + i0CatEff * (ePosC - eNegC) - currentDensityApm2;
      if (Math.abs(g) <= tol) break;
      if (g < 0) lo = eta;
      else hi = eta;
      if (Number.isFinite(hi) && hi - lo <= 1e-14 * Math.max(1, hi)) break;
      const dg =
        f *
        (i0Sup * (aS * ePosS + (1 - aS) * eNegS) + i0CatEff * (aC * ePosC + (1 - aC) * eNegC));
      const next = eta - g / dg;
      if (
        next > lo &&
        next < hi &&
        next < 5.0 &&
        (Number.isFinite(hi) || next <= eta + 0.25)
      ) {
        eta = next;
      } else {
        ensureBracket();
        eta = next > lo && next < hi ? next : 0.5 * (lo + hi);
      }
    }
    return eta;
  },

  /**
   * Diminishing-utilization catalyst loading factor normalized to 1 at L = L_ref:
   *   f_load(L) = L * (L_ref + L_half) / (L_ref * (L + L_half))
   */
  catalystLoadingUtilizationFactor: (
    loadingMgPerCm2: number,
    refLoadingMgPerCm2: number,
    halfLoadingMgPerCm2: number
  ): number => {
    if (!Number.isFinite(loadingMgPerCm2) || loadingMgPerCm2 <= 0) return 0;
    if (!Number.isFinite(refLoadingMgPerCm2) || refLoadingMgPerCm2 <= 0) return 0;
    const lHalf = Math.max(1e-6, halfLoadingMgPerCm2);
    return (
      (loadingMgPerCm2 * (refLoadingMgPerCm2 + lHalf)) /
      (refLoadingMgPerCm2 * (loadingMgPerCm2 + lHalf))
    );
  },
};

/**
 * Pure SI gas/liquid oxygen thermodynamics & diffusion utilities for two-film GDL transport.
 */
export const GasLiquidTransport = {
  /** Saturation vapor pressure of water [Pa] via Tetens/Buck equation (0–70 °C, < 0.1% err) */
  waterVaporPressurePa: (temperatureK: number): number => {
    const tC = temperatureK - 273.15;
    return 611.21 * Math.exp((18.678 - tC / 234.5) * (tC / (257.14 + tC)));
  },

  /** Partial pressure of O2 in humid air [Pa] */
  humidAirO2PartialPressurePa: (
    temperatureK: number,
    o2MoleFraction: number = PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION,
    relativeHumidity = 0.5,
    totalPressurePa: number = PHYSICAL_CONSTANTS.STANDARD_ATM_PA
  ): number => {
    const pH2O = Math.min(
      0.95 * totalPressurePa,
      Math.max(0, Math.min(1, relativeHumidity)) * GasLiquidTransport.waterVaporPressurePa(temperatureK)
    );
    return Math.max(0, Math.max(0, Math.min(1, o2MoleFraction)) * (totalPressurePa - pH2O));
  },

  /** Gas-phase O2 molar concentration in humid air [mol/m³] */
  gasPhaseO2MolPerM3: (
    temperatureK: number,
    o2MoleFraction: number = PHYSICAL_CONSTANTS.AMBIENT_O2_MOLE_FRACTION,
    relativeHumidity = 0.5,
    totalPressurePa: number = PHYSICAL_CONSTANTS.STANDARD_ATM_PA
  ): number => {
    const pO2 = GasLiquidTransport.humidAirO2PartialPressurePa(
      temperatureK,
      o2MoleFraction,
      relativeHumidity,
      totalPressurePa
    );
    return pO2 / (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK);
  },

  /**
   * Dimensionless Henry partition H_cc = C_O2,liq / C_O2,gas (Sander 2015, ΔH_sol/R = 1500 K).
   * H_cp(298.15 K) = 1.246e-5 mol/(m³·Pa) reproduces 8.26 mg/L air-saturated water at 25 °C.
   */
  henryDimensionlessO2: (temperatureK: number): number => {
    const hCp298 = 1.246e-5; // mol/(m³·Pa)
    const hCp = hCp298 * Math.exp(1500 * (1 / temperatureK - 1 / PHYSICAL_CONSTANTS.STANDARD_TEMP_K));
    return hCp * PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK;
  },

  /** Free binary gas-phase O2 diffusivity in air [m²/s] */
  dO2AirM2PerS: (temperatureK: number): number => {
    return 2.05e-5 * Math.pow(temperatureK / PHYSICAL_CONSTANTS.STANDARD_TEMP_K, 1.75);
  },

  /** Free liquid-phase O2 diffusivity in water [m²/s] (Ea = 16 kJ/mol) */
  dO2WaterM2PerS: (temperatureK: number): number => {
    return (
      2.1e-9 *
      Math.exp(
        -(16000 / PHYSICAL_CONSTANTS.GAS_CONSTANT) *
          (1 / temperatureK - 1 / PHYSICAL_CONSTANTS.STANDARD_TEMP_K)
      )
    );
  },
};
