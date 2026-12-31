/**
 * Pure Float64 1D Porous-Anode Reaction-Diffusion-Conduction Finite-Volume Solver (Issue #4 — Stage 4B)
 *
 * Strictly independent of React, Three.js, and DOM APIs (AGENTS.md §4).
 *
 * Solves 4 coupled conservation PDEs across anode thickness x ∈ [0, L_a]
 * (x = 0 backing / collector side; x = L_a bulk anolyte / cathode-facing boundary):
 *   1. Substrate S(x) [kg COD/m³]:       div(D_eff,S grad S)   - r'''_COD,e - r'''_COD,aer = 0
 *   2. Dissolved O2 C_O2(x) [mol/m³]:    div(D_eff,O2 grad O2) - r'''_O2                   = 0
 *   3. Solid matrix φ_s(x) [V]:          div(σ_eff grad φ_s)   - a_s j_F                   = 0
 *   4. Pore electrolyte φ_l(x) [V]:      div(κ_eff grad φ_l)   + a_s j_F                   = 0
 *
 * Uses O(N) local Jacobian assembly + O(N) 4x4 block-Thomas tridiagonal elimination
 * inside damped Newton-Raphson, coupled self-consistently in ONE operating point to
 * cathode ORR kinetics, two-film GDL O2 transport, bulk ohmic resistance, and R_ext.
 */

import {
  getBuiltInPorousAnodeDefaults,
  getSurfaceTreatment,
  hasSurfaceTreatment,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  type ResolvedAnodeMaterial,
  type ResolvedAnodeThickness,
} from '../data/catalogs/materials.ts';
import type { ValueProvenanceStatus } from '../data/catalogs/provenance.ts';
import {
  type AnodeRedoxCoupleId,
  anodeEquilibriumPotentialSheV,
  GasLiquidTransport,
  getSubstrateThermodynamics,
  Kinetics,
  L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S,
  PHYSICAL_CONSTANTS,
} from './constants.ts';
import {
  resolveAnodeCompressionPhysics,
  resolveReactorGeometry,
} from './geometryResolver.ts';
import type {
  AnodeActiveFaces,
  AnodeCollectorGeometry,
  CircuitCounterfactualRelief,
  L2PorousPropertyProvenance,
  L2SpatialProfile,
  SimulationConfig,
  SolverStatus,
  SubstrateType,
} from './types.ts';

export const DEFAULT_L2_MESH_NODES = 40;
export const ANODE_THICKNESS_MIN_M = 0.00015; // 0.15 mm (encompasses 0.19 mm Toray carbon paper)
export const ANODE_THICKNESS_MAX_M = 0.03; // 30 mm
const TRANSPORT_PLATEAU_FRACTION = 0.999;

const COULOMBS_PER_KG_COD =
  (PHYSICAL_CONSTANTS.ELECTRONS_PER_MOLE_O2 * PHYSICAL_CONSTANTS.FARADAY) /
  PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;

const SUBSTRATE_DIFFUSIVITY_25C_M2_PER_S: Readonly<
  Record<SubstrateType, { readonly value: number; readonly status: ValueProvenanceStatus }>
> = {
  acetate: { value: 1.09e-9, status: 'literature_range' },
  lactate: { value: 9.5e-10, status: 'literature_range' },
  glucose: { value: 6.7e-10, status: 'literature_range' },
  wastewater: { value: 8.5e-10, status: 'illustrative' },
};

export interface PorousAnodeOverrideValues {
  readonly anodePorosity?: number;
  readonly anodePorosityStatus?: Exclude<ValueProvenanceStatus, 'unknown'>;
  readonly anodeTortuosity?: number;
  readonly anodeTortuosityStatus?: Exclude<ValueProvenanceStatus, 'unknown'>;
  readonly anodeVolumetricAreaM2PerM3?: number;
  readonly anodeVolumetricAreaStatus?: Exclude<ValueProvenanceStatus, 'unknown'>;
  readonly anodeEffectiveConductivitySPerM?: number;
  readonly anodeEffectiveConductivityStatus?: Exclude<ValueProvenanceStatus, 'unknown'>;
  readonly anodeSubstrateDiffusivityM2PerS?: number;
  readonly anodeSubstrateDiffusivityStatus?: Exclude<ValueProvenanceStatus, 'unknown'>;
}

export interface ResolvedAnodePorousProperties {
  /** Base dry/wet open porosity before biofilm pore blockage [-] */
  readonly porosity: number;
  /** Effective pore tortuosity τ_a [-] */
  readonly tortuosity: number;
  /** Active internal volumetric surface area a_s [m²/m³ electrode] */
  readonly volumetricAreaM2PerM3: number;
  /** Effective porous solid electronic conductivity σ_eff [S/m] */
  readonly effectiveConductivitySPerM: number;
  /** Free aqueous substrate diffusivity D_S,liq(T) [m²/s] */
  readonly substrateDiffusivityM2PerS: number;
  /** Uncompressed catalog/illustrative baselines (for Research Mode override reference display) */
  readonly baselinePorosity: number;
  readonly baselineTortuosity: number;
  readonly baselineVolumetricAreaM2PerM3: number;
  readonly baselineEffectiveConductivitySPerM: number;
  readonly baselineSubstrateDiffusivityM2PerS: number;
  readonly provenance: L2PorousPropertyProvenance;
}

export interface PorousElectrodeGeometry {
  /** Effective in-cell anode thickness L_eff [m] (conserves solid mass under compression). */
  readonly anodeThicknessM: number;
  /** Nominal pre-compression anode thickness L_0 [m]. */
  readonly nominalAnodeThicknessM: number;
  /** External geometric electrode volume V_e = A_a · L_eff [m³] */
  readonly anodeBulkVolumeM3: number;
  /** Solid anode material displacement volume A_a · L_eff · (1 - ε_eff) [m³] (conserved under compression) */
  readonly anodeMaterialVolumeM3: number;
  /** Liquid anolyte working volume V_chamber - V_material [m³] (no fabricated 5% floor) */
  readonly anodeLiquidWorkingVolumeM3: number;
  /** Active-surface-to-cathode liquid gap d_ac [m] respecting config.gapConvention (no silent 3 mm floor) */
  readonly effectiveSurfaceGapM: number;
  readonly openPorosity: number;
  readonly liquidVolumeFeasible: boolean;
  readonly gapFeasible: boolean;
}

/**
 * Resolves porous anode transport/conduction coefficients from the canonical anode resolver
 * (built-in catalog or inline immutable custom anode revision), compression state, anode surface
 * treatment, and experiment-local research overrides, keeping every epistemic provenance status transparent.
 */
export function resolveAnodePorousProperties(
  config: SimulationConfig,
  overrides: PorousAnodeOverrideValues = {},
  preResolvedMat?: ResolvedAnodeMaterial,
  preResolvedThickness?: ResolvedAnodeThickness
): ResolvedAnodePorousProperties {
  const resolvedMat = preResolvedMat ?? resolveAnodeMaterial(config);
  const anode = resolvedMat.record;
  const resolvedThickness = preResolvedThickness ?? resolveAnodeThickness(config, resolvedMat);
  const defaults = getBuiltInPorousAnodeDefaults(
    anode.id,
    anode.structureClass,
    anode.areaSpecificResistanceOhmM2.value ?? 0.0005,
    anode.bioAccessibleAreaFactor.value ?? 2.0
  );

  const treatment = hasSurfaceTreatment(config.surfaceTreatmentId)
    ? getSurfaceTreatment(config.surfaceTreatmentId)
    : null;
  const treatmentAreaFactor =
    treatment && treatment.scope !== 'cathode'
      ? Math.max(0.5, Math.min(2.0, treatment.accessibleAreaMultiplier.value ?? 1.0))
      : 1.0;
  const treatmentResistanceFactor =
    treatment && treatment.scope !== 'cathode'
      ? Math.max(0.25, Math.min(2.5, treatment.resistanceFactor.value ?? 1.0))
      : 1.0;

  const catalogPorosity = anode.porosity.value;
  const baselinePorosity = catalogPorosity !== null ? catalogPorosity : defaults.porosity;
  const porosityStatus: ValueProvenanceStatus =
    overrides.anodePorosity !== undefined
      ? (overrides.anodePorosityStatus ?? 'illustrative')
      : catalogPorosity !== null
        ? anode.porosity.status
        : 'illustrative';

  const baselineTortuosity =
    resolvedMat.customTortuosity !== null ? resolvedMat.customTortuosity : defaults.tortuosity;
  const tortuosityStatus: ValueProvenanceStatus =
    overrides.anodeTortuosity !== undefined
      ? (overrides.anodeTortuosityStatus ?? 'illustrative')
      : resolvedMat.customTortuosityStatus ?? 'illustrative';

  const catalogVolArea = anode.volumetricSurfaceAreaM2PerM3.value;
  const baselineVolumetricAreaM2PerM3 =
    (catalogVolArea !== null ? catalogVolArea : defaults.volumetricAreaM2PerM3) *
    treatmentAreaFactor;
  const volumetricAreaStatus: ValueProvenanceStatus =
    overrides.anodeVolumetricAreaM2PerM3 !== undefined
      ? (overrides.anodeVolumetricAreaStatus ?? 'illustrative')
      : catalogVolArea !== null && treatmentAreaFactor === 1
        ? anode.volumetricSurfaceAreaM2PerM3.status
        : 'illustrative';

  const catalogSigmaEff = anode.effectivePorousConductivitySPerM.value;
  const baselineEffectiveConductivitySPerM =
    (catalogSigmaEff !== null ? catalogSigmaEff : defaults.effectiveConductivitySPerM) /
    treatmentResistanceFactor;
  const effectiveConductivityStatus: ValueProvenanceStatus =
    overrides.anodeEffectiveConductivitySPerM !== undefined
      ? (overrides.anodeEffectiveConductivityStatus ?? 'illustrative')
      : catalogSigmaEff !== null && treatmentResistanceFactor === 1
        ? anode.effectivePorousConductivitySPerM.status
        : 'illustrative';

  const subDiffInfo =
    SUBSTRATE_DIFFUSIVITY_25C_M2_PER_S[config.substrateType] ??
    SUBSTRATE_DIFFUSIVITY_25C_M2_PER_S.acetate;
  const diffTempFactor = Kinetics.arrheniusFactor(
    config.temperatureK,
    16000,
    PHYSICAL_CONSTANTS.STANDARD_TEMP_K
  );
  const baselineSubstrateDiffusivityM2PerS = subDiffInfo.value * diffTempFactor;
  const substrateDiffusivityStatus: ValueProvenanceStatus =
    overrides.anodeSubstrateDiffusivityM2PerS !== undefined
      ? (overrides.anodeSubstrateDiffusivityStatus ?? 'illustrative')
      : subDiffInfo.status;

  // Exact solid-mass-conserving uniaxial compression coupling routed through canonical geometryResolver (#63):
  // - Legacy `dry_nominal` and `wet_uncompressed` yield identical uncompressed parameters.
  // - Fixed/incompressible electrodes (`graphite-plate`, `carbon-cloth`, `carbon-paper`, `stainless-mesh`,
  //   `brush`, `granular`, rigid metal foams) remain strictly invariant.
  // - Compressible fibrous/foam samples compress from L_0 to L_eff = λ_eff * L_0 while conserving
  //   solid volume A_a * L_eff * (1 - ε_eff) === A_a * L_0 * (1 - ε_0) and fiber area a_s * L_eff === a_s,0 * L_0.
  const compression = resolveAnodeCompressionPhysics({
    resolvedAnode: resolvedMat,
    resolvedThickness,
    basePorosityOverride: overrides.anodePorosity,
  });

  let porosity = overrides.anodePorosity ?? baselinePorosity;
  let tortuosity = overrides.anodeTortuosity ?? baselineTortuosity;
  let volumetricAreaM2PerM3 =
    overrides.anodeVolumetricAreaM2PerM3 ?? baselineVolumetricAreaM2PerM3;
  let effectiveConductivitySPerM =
    overrides.anodeEffectiveConductivitySPerM ?? baselineEffectiveConductivitySPerM;
  const substrateDiffusivityM2PerS =
    overrides.anodeSubstrateDiffusivityM2PerS ?? baselineSubstrateDiffusivityM2PerS;

  if (compression.compressedActive) {
    if (overrides.anodePorosity === undefined) {
      porosity = compression.effectiveOpenPorosity;
    }
    if (overrides.anodeVolumetricAreaM2PerM3 === undefined) {
      volumetricAreaM2PerM3 *= compression.volumetricAreaMultiplier;
    }
    if (overrides.anodeTortuosity === undefined) {
      tortuosity *= compression.tortuosityMultiplier;
    }
    if (overrides.anodeEffectiveConductivitySPerM === undefined) {
      effectiveConductivitySPerM *= compression.conductivityMultiplier;
    }
  }

  return {
    porosity: Math.min(0.99, Math.max(0, porosity)),
    tortuosity: Math.min(10, Math.max(1, tortuosity)),
    volumetricAreaM2PerM3: Math.max(0, volumetricAreaM2PerM3),
    effectiveConductivitySPerM: Math.max(0.05, effectiveConductivitySPerM),
    substrateDiffusivityM2PerS: Math.max(1e-11, substrateDiffusivityM2PerS),
    baselinePorosity,
    baselineTortuosity,
    baselineVolumetricAreaM2PerM3,
    baselineEffectiveConductivitySPerM,
    baselineSubstrateDiffusivityM2PerS,
    provenance: {
      porosityStatus,
      tortuosityStatus,
      volumetricAreaStatus,
      effectiveConductivityStatus,
      substrateDiffusivityStatus,
    },
  };
}

/**
 * Computes explicit solid material displacement volume, liquid working volume,
 * and active-surface-to-cathode gap under `config.gapConvention`, routing ALL
 * geometry and compression strictly through canonical `resolveReactorGeometry(config)`.
 */
export function computePorousElectrodeGeometry(
  config: SimulationConfig,
  overrides: PorousAnodeOverrideValues = {},
  preResolvedProps?: ResolvedAnodePorousProperties,
  preResolvedThickness?: ResolvedAnodeThickness
): PorousElectrodeGeometry {
  const geom = resolveReactorGeometry(config, {
    anodePorosityOverride:
      overrides.anodePorosity !== undefined
        ? overrides.anodePorosity
        : preResolvedProps !== undefined && config.anodeThicknessState !== 'compressed_in_cell'
          ? preResolvedProps.porosity
          : undefined,
    preResolvedThickness,
  });

  const openPorosity = preResolvedProps ? preResolvedProps.porosity : geom.effectiveOpenPorosity;
  const anodeThicknessM = geom.effectiveAnodeThicknessM;
  const anodeBulkVolumeM3 = Math.max(0, geom.anodeAreaM2) * anodeThicknessM;
  const anodeMaterialVolumeM3 = anodeBulkVolumeM3 * (1 - openPorosity);
  const anodeLiquidWorkingVolumeM3 = Math.max(0, geom.chamberVolumeM3 - anodeMaterialVolumeM3);

  return {
    anodeThicknessM,
    nominalAnodeThicknessM: geom.nominalAnodeThicknessM,
    anodeBulkVolumeM3,
    anodeMaterialVolumeM3,
    anodeLiquidWorkingVolumeM3,
    effectiveSurfaceGapM: geom.effectiveSurfaceGapM,
    openPorosity,
    liquidVolumeFeasible: geom.liquidVolumeFeasible,
    gapFeasible: geom.gapFeasible,
  };
}

/** Pre-allocated reusable Float64 scratch workspace for zero-GC O(N) 4x4 block-Thomas solves */
export interface L2Workspace {
  readonly N: number;
  readonly u: Float64Array;
  readonly uSaved: Float64Array;
  readonly res: Float64Array;
  readonly du: Float64Array;
  /** Pre-allocated per-cell biofilm distribution & reaction capacities (zero GC per solve) */
  readonly cellWeight: Float64Array;
  readonly i0VolCell: Float64Array;
  readonly ivMaxCell: Float64Array;
  readonly rO2MaxCell: Float64Array;
  /** Pre-allocated per-cell reaction rates & analytical Jacobian scratch (16 floats/cell, zero GC) */
  readonly cellRates: Float64Array;
  readonly invBC: Float64Array[];
  readonly invBD: Float64Array[];
  readonly Bmod: Float64Array;
  readonly Dmod: Float64Array;
  readonly aug4x9: Float64Array;
  hasWarmSolution: boolean;
  lastPhilL: number;
  lastCurrentA: number;
  lastRawEtaCathodeV: number | undefined;
}

export function createL2Workspace(N: number = DEFAULT_L2_MESH_NODES): L2Workspace {
  const nSafe = Math.max(8, Math.round(N));
  return {
    N: nSafe,
    u: new Float64Array(4 * nSafe),
    uSaved: new Float64Array(4 * nSafe),
    res: new Float64Array(4 * nSafe),
    du: new Float64Array(4 * nSafe),
    cellWeight: new Float64Array(nSafe),
    i0VolCell: new Float64Array(nSafe),
    ivMaxCell: new Float64Array(nSafe),
    rO2MaxCell: new Float64Array(nSafe),
    cellRates: new Float64Array(16 * nSafe),
    invBC: Array.from({ length: nSafe }, () => new Float64Array(16)),
    invBD: Array.from({ length: nSafe }, () => new Float64Array(4)),
    Bmod: new Float64Array(16),
    Dmod: new Float64Array(4),
    aug4x9: new Float64Array(36),
    hasWarmSolution: false,
    lastPhilL: 0,
    lastCurrentA: 0,
    lastRawEtaCathodeV: undefined,
  };
}

/**
 * Exact 4x4 simultaneous linear solver with partial pivoting (zero allocations):
 * Solves B * outD = D and (when hasC) B * outC = diag(c0, c1, c2, c3) in a single 4x4 elimination pass.
 */
function solve4x4BlockDiagC(
  B: Float64Array,
  D: Float64Array,
  outD: Float64Array,
  hasC: boolean,
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  outC: Float64Array | null,
  M: Float64Array
): boolean {
  const cols = hasC ? 9 : 5;
  M[0] = B[0];
  M[1] = B[1];
  M[2] = B[2];
  M[3] = B[3];
  M[4] = D[0];

  M[cols + 0] = B[4];
  M[cols + 1] = B[5];
  M[cols + 2] = B[6];
  M[cols + 3] = B[7];
  M[cols + 4] = D[1];

  const r2 = 2 * cols;
  M[r2 + 0] = B[8];
  M[r2 + 1] = B[9];
  M[r2 + 2] = B[10];
  M[r2 + 3] = B[11];
  M[r2 + 4] = D[2];

  const r3 = 3 * cols;
  M[r3 + 0] = B[12];
  M[r3 + 1] = B[13];
  M[r3 + 2] = B[14];
  M[r3 + 3] = B[15];
  M[r3 + 4] = D[3];

  if (hasC) {
    M[5] = c0;
    M[6] = 0;
    M[7] = 0;
    M[8] = 0;
    M[cols + 5] = 0;
    M[cols + 6] = c1;
    M[cols + 7] = 0;
    M[cols + 8] = 0;
    M[r2 + 5] = 0;
    M[r2 + 6] = 0;
    M[r2 + 7] = c2;
    M[r2 + 8] = 0;
    M[r3 + 5] = 0;
    M[r3 + 6] = 0;
    M[r3 + 7] = 0;
    M[r3 + 8] = c3;
  }

  for (let col = 0; col < 4; col++) {
    let piv = col;
    let maxV = Math.abs(M[col * cols + col]);
    for (let r = col + 1; r < 4; r++) {
      const v = Math.abs(M[r * cols + col]);
      if (v > maxV) {
        maxV = v;
        piv = r;
      }
    }
    if (maxV < 1e-30 || !Number.isFinite(maxV)) return false;

    if (piv !== col) {
      const cm = col * cols;
      const pm = piv * cols;
      for (let c = col; c < cols; c++) {
        const tmp = M[cm + c];
        M[cm + c] = M[pm + c];
        M[pm + c] = tmp;
      }
    }
    const cm = col * cols;
    const invDiag = 1 / M[cm + col];
    for (let r = col + 1; r < 4; r++) {
      const rm = r * cols;
      const fac = M[rm + col] * invDiag;
      if (fac === 0) continue;
      for (let c = col + 1; c < cols; c++) {
        M[rm + c] -= fac * M[cm + c];
      }
    }
  }

  for (let r = 3; r >= 0; r--) {
    const rm = r * cols;
    const diag = M[rm + r];
    if (Math.abs(diag) < 1e-30) return false;
    const invDiag = 1 / diag;
    let sD = M[rm + 4];
    for (let c = r + 1; c < 4; c++) {
      sD -= M[rm + c] * outD[c];
    }
    outD[r] = sD * invDiag;

    if (outC !== null) {
      const r4 = r * 4;
      for (let rhs = 0; rhs < 4; rhs++) {
        let sC = M[rm + 5 + rhs];
        for (let c = r + 1; c < 4; c++) {
          sC -= M[rm + c] * outC[c * 4 + rhs];
        }
        outC[r4 + rhs] = sC * invDiag;
      }
    }
  }
  return true;
}

export interface L2SolveInput {
  readonly meshNodes?: number;
  readonly substrateType: AnodeRedoxCoupleId;
  /** Accumulated soluble acetate product COD [kg COD/m³] for 4e⁻ incomplete lactate -> acetate couple (#27) */
  readonly productAcetateCodKgPerM3?: number;
  /** Donor COD consumed per unit oxidized EET COD (3 for 4e⁻ incomplete lactate -> acetate; 1 for complete mineralization) */
  readonly donorCodStoichFactor?: number;
  readonly anodeThicknessM: number;
  readonly anodeActiveFaces: AnodeActiveFaces;
  readonly anodeCollectorGeometry: AnodeCollectorGeometry;
  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  readonly effectiveSurfaceGapM: number;
  readonly temperatureK: number;
  readonly anolytePh: number;
  readonly externalResistanceOhm: number;
  /** External bulk ohmic resistance outside the porous anode (gap + membrane + cathode/GDL + contacts) [Ω] */
  readonly externalOhmicResistanceOhm: number;
  /** Effective operating electrolyte ionic conductivity σ(T) [S/m] */
  readonly electrolyteConductivitySPerM: number;
  /** Bulk biodegradable COD concentration S_bulk [kg COD/m³] */
  readonly bulkCodKgPerM3: number;
  /** Substrate half-saturation K_S [kg COD/m³] */
  readonly halfSaturationCodKgPerM3: number;
  /** Live active biofilm maximum specific COD uptake rate q_max [kg COD / (kg bio · s)] */
  readonly maxUptakeRatePerS: number;
  /** Attached active electrogenic biofilm loading X_bio,act [kg COD/m² projected anode] */
  readonly attachedActiveBiofilmKgPerM2: number;
  /** Physical biofilm thickness δ_b [m] (strictly distinct from anodeThicknessM L_a) */
  readonly biofilmThicknessM: number;
  /** Active electrogenic biofilm scale relative to mature reference (0 when abiotic) */
  readonly activeBiofilmRatio: number;
  /** Biofilm acclimation [0..1] */
  readonly acclimationFraction: number;
  /** Organism-substrate compatibility [0..1] */
  readonly substrateCompatibilityFactor: number;
  /** Organism activity multiplier */
  readonly microbeActivity: number;
  /** Surface biocompatibility/attachment factor combining anode bio-access & surface treatment */
  readonly surfaceBioFactor: number;
  /** Treatment-only biocompatibility/attachment factor (1.0 when untreated) */
  readonly treatmentBioFactor: number;
  /** Biological thermal factor f_bio(T) */
  readonly tempFactor: number;
  /** Biological pH factor f_bio(pH_a) */
  readonly phFactor: number;
  /** Anode material kinetic base i_0 [A/m²] */
  readonly anodeI0Base: number;
  /** Anode transfer coefficient α_a [-] (n_rds = 1) */
  readonly anodeAlpha: number;
  /** Anode thermal EET Arrhenius factor */
  readonly anodeThermalActivation: number;
  /** Anaerobic electrogenic electron fraction f_an,e = 1 - y_eff within Pathway 1 */
  readonly fAnEet: number;
  /** Aerobic heterotroph fraction from microbe catalog [0..1] */
  readonly aerobicHeterotrophFraction: number;
  /** Aerobic substrate compatibility factor [0..1] (defaults to substrateCompatibilityFactor) */
  readonly aerobicSubstrateFactor?: number;
  /** O2 inhibition half-constant K_I,O2 [mol/m³] */
  readonly kiO2MolPerM3: number;
  /** True when a membrane/separator isolates the anode chamber (H-Cell or hot-pressed PEM air-cathode) */
  readonly hasMembraneSeparator: boolean;
  /** True when both suspended and attached biomass are zero */
  readonly isAbiotic: boolean;
  /** Bulk reversible anode half-cell equilibrium potential E_an,eq(S_bulk, T, pH_a) [V vs SHE] */
  readonly anodeEquilibriumPotentialSheV: number;
  /** Reversible cathode half-cell equilibrium potential E_cat,eq(pO2, T, pH_c) [V vs SHE] */
  readonly cathodeEquilibriumPotentialSheV: number;
  /** Cathode ORR & two-film GDL transport parameters (shared single source of truth with #5) */
  readonly cSatLiqMolPerM3: number;
  readonly kCrossoverMPerS: number;
  readonly jLimO2Apm2: number;
  readonly isCoatedCatalyst: boolean;
  readonly fLoad: number;
  readonly supportI0Eff: number;
  readonly catI0Eff: number;
  readonly supportAlphaEff: number;
  readonly catAlphaEff: number;
  readonly effectiveCathodeAlpha: number;
  /** Resolved porous anode material & transport properties */
  readonly porousProps: ResolvedAnodePorousProperties;
  /** Optional counterfactual relief perturbations (for Issue #8 limiting-mechanism diagnosis) */
  readonly relief?: CircuitCounterfactualRelief;
  /** Optional pre-allocated workspace for warm-starting sweeps & time stepping */
  readonly workspace?: L2Workspace;
  /** When false, skips allocating the 6 spatial profile arrays (default true; zero accuracy impact) */
  readonly includeProfile?: boolean;
  /** When true, computes local differential polarization resistance -dV/dI [Ω] (defaults to includeProfile) */
  readonly includeDifferentialResistance?: boolean;
}

export interface L2SolveResult {
  readonly currentA: number;
  readonly terminalVoltageV: number;
  readonly powerW: number;
  readonly anodeOperatingPotentialSheV: number;
  readonly cathodeOperatingPotentialSheV: number;
  readonly anodeTotalOverpotentialV: number;
  readonly anodeBvActivationLossV: number;
  readonly anodePorousMatrixOhmicLossV: number;
  readonly anodePorousIonicLossV: number;
  readonly anodePoreConcentrationLossV: number;
  readonly cathodeActivationLossV: number;
  readonly cathodeConcentrationLossV: number;
  readonly externalOhmicLossV: number;
  readonly voltageBalanceResidualV: number;
  readonly differentialPolarizationResistanceOhm: number | null;
  readonly electronSupplyBoundA: number;
  readonly porousElectrogenicCodKgPerS: number;
  readonly porousAerobicCodKgPerS: number;
  readonly porousO2ConsumedMolPerS: number;
  readonly cO2FaceMolPerM3: number;
  readonly meanOxygenInhibitionFactor: number;
  readonly solverStatus: SolverStatus;
  readonly profile: L2SpatialProfile | null;
}

/**
 * Solves the coupled 1D porous-anode 4-field finite-volume model (S, C_O2, φ_s, φ_l)
 * self-consistently with cathode ORR, GDL O2 transport, bulk ohmic resistance, and external load R_ext.
 */
export function solveL2PorousAnodeOperatingPoint(input: L2SolveInput): L2SolveResult {
  const N = Math.max(8, Math.round(input.meshNodes ?? input.workspace?.N ?? DEFAULT_L2_MESH_NODES));
  const ws = input.workspace && input.workspace.N === N ? input.workspace : createL2Workspace(N);

  const La = Math.max(ANODE_THICKNESS_MIN_M, input.anodeThicknessM);
  const dx = La / N;
  const invDx = 1 / dx;
  const invDx2 = invDx * invDx;
  const T = input.temperatureK;
  const fThermo = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * T);
  const subThermo = getSubstrateThermodynamics(input.substrateType);
  const rtOverNF =
    (PHYSICAL_CONSTANTS.GAS_CONSTANT * T) / (subThermo.electronsPerMol * PHYSICAL_CONSTANTS.FARADAY);
  // Route strictly through single canonical resolver (includes carbonate + weak-acid speciation & 4e⁻ product quotient, #27)
  const eAnEqConst = anodeEquilibriumPotentialSheV(
    input.substrateType,
    T,
    input.anolytePh,
    PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3,
    input.productAcetateCodKgPerM3 ?? 0
  );
  const donorCodStoichFactor = Math.max(1, input.donorCodStoichFactor ?? 1);

  const anodeArea = Math.max(1e-6, input.anodeAreaM2);
  const cathodeArea = Math.max(1e-6, input.cathodeAreaM2);

  // Counterfactual relief scales (1.0 during normal evaluation)
  const cathodeActScale = input.relief?.cathodeActivationScale ?? 1;
  const anodeActScale = input.relief?.anodeActivationScale ?? 1;
  const o2TransScale = input.relief?.o2TransportScale ?? 1;
  const supplyScale = input.relief?.electronSupplyScale ?? 1;
  const porousTransScale = input.relief?.porousTransportScale ?? 1;

  const jLimO2Apm2 = Math.max(1e-9, input.jLimO2Apm2 * o2TransScale);
  const iTransportMaxA = jLimO2Apm2 * cathodeArea * TRANSPORT_PLATEAU_FRACTION;

  // Mass-conserving biofilm pore blockage (SCI-02d):
  // Total biofilm volume per projected area is strictly δ_b = (X_act + X_inact) / ρ_bio,
  // so blocked void fraction inside the porous anode is φ_bio = δ_b / L_a (conserving biofilm mass across all L_a).
  const props = input.porousProps;
  const isPlanarImpermeable = props.porosity <= 0.02;
  const twoFaces = input.anodeActiveFaces === 2;
  const nFaces = twoFaces ? 2 : 1;
  const rawBlockedVoid = input.isAbiotic ? 0 : input.biofilmThicknessM / La;
  const effectivePorePorosity = isPlanarImpermeable
    ? Math.max(0, props.porosity)
    : Math.max(0.05, props.porosity - Math.min(0.85 * props.porosity, rawBlockedVoid));

  // For impermeable planar slabs (ε ≈ 0), interior pore reaction is strictly 0 while a small
  // positive regularization keeps the interior dummy S/O2/φ_l blocks non-singular and flat.
  const epsForTransport = isPlanarImpermeable ? 0.02 : effectivePorePorosity;
  const epsOverTau = epsForTransport / Math.max(1.0, props.tortuosity);
  const dEffS = Math.max(1e-13, props.substrateDiffusivityM2PerS * epsOverTau * porousTransScale);
  const dO2Liq = GasLiquidTransport.dO2WaterM2PerS(T);
  const dEffO2 = Math.max(1e-13, dO2Liq * epsOverTau * porousTransScale);
  const kappaEff = Math.max(1e-6, input.electrolyteConductivitySPerM * epsOverTau * porousTransScale);
  const kappaFaceExit = isPlanarImpermeable
    ? Math.max(1e-6, input.electrolyteConductivitySPerM * porousTransScale)
    : kappaEff;

  // Collector geometry effective solid conductivity & Dirichlet anchor placement
  const edgeFrameFactor = input.anodeCollectorGeometry === 'edge_frame' ? 0.65 : 1.0;
  const sigmaEff = Math.max(
    1e-4,
    props.effectiveConductivitySPerM * edgeFrameFactor * porousTransScale
  );
  const isCoreSpine = input.anodeCollectorGeometry === 'titanium_core_spine';
  const mSpine = Math.max(1, Math.floor(N / 2));

  // External boundary-layer mass transfer coefficients at exposed anode face(s)
  // For porous electrodes: harmonic series of external film (1/km) + half-cell pore diffusion (dx / (2*D_eff)).
  // For impermeable planar slabs: external biofilm sits on the outer face (direct aqueous film kmSFilm).
  const blThicknessM = 1.5e-4;
  const kmSFilm = Math.max(1e-8, props.substrateDiffusivityM2PerS / blThicknessM);
  const kmO2FilmBase = Math.max(1e-8, dO2Liq / blThicknessM);
  const kmS = isPlanarImpermeable ? kmSFilm : 1 / (1 / kmSFilm + (0.5 * dx) / dEffS);

  const sBulk = Math.max(0, input.bulkCodKgPerM3);
  const ks = Math.max(1e-6, input.halfSaturationCodKgPerM3);
  const kiO2 = Math.max(1e-4, input.kiO2MolPerM3);
  const kO2Aer = 0.006; // mol/m³ aerobic heterotroph O2 half-saturation

  // Unified L1↔L2 electroactive surface geometry (SCI-02b):
  // Include BOTH internal pore surface area (a_s,int * L_a) AND exposed external geometric face(s) (nFaces)
  // so total accessible dimensionless area ratio A*_tot >= nFaces >= 1.0 (eliminating planar & thin collapse).
  const asInt = isPlanarImpermeable ? 0 : Math.max(0, props.volumetricAreaM2PerM3);
  const invFAnEet = 1 / Math.max(0.08, input.fAnEet);
  const alphaA = Math.min(0.95, Math.max(0.05, input.anodeAlpha));
  const qMax = Math.max(0, input.maxUptakeRatePerS);

  // Biofilm-conserved biological activity & supply capacity (SCI-02d & SCI-03):
  // Total uninhibited biological electron supply across the entire anode equals L1's exact
  // q_max * X_bio,act * A_a * (factors) distributed conservatively over A*_tot.
  const hasBiologicalCapacity =
    !input.isAbiotic &&
    qMax > 0 &&
    input.attachedActiveBiofilmKgPerM2 > 0 &&
    input.acclimationFraction > 0 &&
    input.substrateCompatibilityFactor > 0 &&
    input.microbeActivity > 0 &&
    input.tempFactor > 0 &&
    input.phFactor > 0;

  const jBioMaxProjApm2 = hasBiologicalCapacity
    ? input.fAnEet *
      COULOMBS_PER_KG_COD *
      qMax *
      input.microbeActivity *
      Math.max(0.5, input.surfaceBioFactor) *
      input.substrateCompatibilityFactor *
      input.acclimationFraction *
      input.attachedActiveBiofilmKgPerM2 *
      input.tempFactor *
      input.phFactor *
      supplyScale
    : 0;

  // Mass-conserving substrate-penetration biofilm distribution w(x) [1/m] with exact ∑ w_i·dx === 1 (SCI-02d):
  // Conserves total biofilm mass (∫ X_vol dx === X_act), total biofilm volume (∫ φ_bio dx === δ_b),
  // total biological electron supply (∫ i_{v,max} dx === jBioMaxProjApm2), and total aerobic O2 scavenging
  // capacity across ALL L_a without artificially diluting active front-face biofilm into deep pores!
  const cellWeight = ws.cellWeight;
  if (isPlanarImpermeable) {
    for (let i = 0; i < N; i++) {
      const isExposed = i === N - 1 || (twoFaces && i === 0);
      cellWeight[i] = isExposed ? invDx / nFaces : 0;
    }
  } else {
    const sPenScale = Math.max(0.05, sBulk + ks);
    const rSRefVol = Math.max(
      1e-7,
      (donorCodStoichFactor * Math.max(0.5, jBioMaxProjApm2)) /
        (Math.max(0.08, input.fAnEet) * COULOMBS_PER_KG_COD * 0.008)
    );
    const lColM = Math.max(4e-4, Math.min(0.02, Math.sqrt((dEffS * sPenScale) / rSRefVol)));
    let wIntegral = 0;
    for (let i = 0; i < N; i++) {
      const xCenter = (i + 0.5) * dx;
      const dFace = twoFaces ? Math.min(La - xCenter, xCenter) : La - xCenter;
      const wRaw = Math.exp(-dFace / lColM);
      cellWeight[i] = wRaw;
      wIntegral += wRaw * dx;
    }
    const invWInt = wIntegral > 1e-30 ? 1 / wIntegral : 1 / La;
    for (let i = 0; i < N; i++) {
      cellWeight[i] *= invWInt;
    }
  }

  // Unclamped smooth anode exchange current density (SCI-01 & SCI-02a):
  // Uses the exact same n_rds = 1 asymmetric BV & multi-layer conductive biofilm scaling as L1,
  // strictly proportional to Math.max(1e-12, input.anodeI0Base) with ZERO hard clamp plateau!
  const deltaRefM = 6.5e-5; // 65 µm developed reference biofilm thickness
  const deltaHalfM = 2.0e-5; // 20 µm conductive biofilm depth half-saturation
  const deltaMonoOnsetM = 1.5e-7; // 150 nm smooth monolayer colonization onset
  const cBio = PHYSICAL_CONSTANTS.BIOFILM_MULTILAYER_I0_FACTOR;
  const stackGainMax = (cBio - 1) * ((deltaRefM + deltaHalfM) / deltaRefM);

  const bioKineticFactor = hasBiologicalCapacity
    ? Math.max(
        1e-4,
        Math.min(1.5, Math.max(1e-4, input.activeBiofilmRatio)) *
          Math.max(0.05, input.acclimationFraction) *
          Math.max(1e-4, input.substrateCompatibilityFactor) *
          input.microbeActivity *
          Math.max(0.5, input.treatmentBioFactor) *
          input.phFactor
      )
    : 0;

  // Counterfactual anode activation relief scales local BV overpotential directly (η_eff = η / anodeActScale)
  // inside writeLocalRates — mathematically matching L1's η_an = rawEtaAnode * anodeActScale without
  // distorting porous solid/ionic drops or creating a 5.4x Tafel-vs-linear bias!
  const invAnodeActScale = 1 / Math.max(0.2, anodeActScale);
  const i0BaseActive = hasBiologicalCapacity
    ? Math.max(1e-12, input.anodeI0Base) * input.anodeThermalActivation * bioKineticFactor
    : 0;

  // Outer-pore aerobic O2 scavenging capacity (SCI-02e):
  // Strictly 0 when abiotic, strict anaerobe (aerFrac === 0), OR incompatible substrate (aerSubFactor === 0, matching L1!).
  // Distributed via mass-conserving cellWeight[i] (∑ cellWeight[i]·dx === 1) so total biofilm O2 scavenging
  // capacity [mol O2/(m²·s)] is conserved across electrode thickness L_a (no unphysical 20x scaling with L_a).
  const aerSubFactor = Math.max(
    0,
    Math.min(1.0, input.aerobicSubstrateFactor ?? input.substrateCompatibilityFactor)
  );
  const aerScavengeFactor = input.isAbiotic
    ? 0
    : Math.max(0, Math.min(1.0, input.aerobicHeterotrophFraction)) * aerSubFactor;
  const rO2MaxProj =
    input.isAbiotic || aerScavengeFactor <= 0 || sBulk <= 1e-12
      ? 0
      : L2_POROUS_AEROBIC_O2_SCAVENGING_MAX_MOL_PER_M2_S *
        aerScavengeFactor *
        Math.max(0.1, Math.min(1.5, input.activeBiofilmRatio + 0.15)) *
        Math.max(0.05, input.tempFactor) *
        Math.max(0.05, input.phFactor);

  const i0VolCell = ws.i0VolCell;
  const ivMaxCell = ws.ivMaxCell;
  const rO2MaxCell = ws.rO2MaxCell;
  let i0ProjCheck = 0;
  for (let i = 0; i < N; i++) {
    const isExposed = i === N - 1 || (twoFaces && i === 0);
    const asCellI = asInt + (isExposed ? invDx : 0);
    const wI = cellWeight[i];
    ivMaxCell[i] = jBioMaxProjApm2 * wI;
    rO2MaxCell[i] = rO2MaxProj * wI;
    if (hasBiologicalCapacity && asCellI > 0 && wI > 0 && !input.isAbiotic) {
      const deltaFiberI = (input.biofilmThicknessM * wI) / asCellI;
      const stackFactorI = 1 + stackGainMax * (deltaFiberI / (deltaFiberI + deltaHalfM));
      const surfCovI = deltaFiberI > 0 ? deltaFiberI / (deltaFiberI + deltaMonoOnsetM) : 0;
      const i0Vol = asCellI * i0BaseActive * stackFactorI * surfCovI;
      i0VolCell[i] = i0Vol;
      i0ProjCheck += i0Vol * dx;
    } else {
      i0VolCell[i] = 0;
    }
  }

  // Coupled cathode-to-anode dissolved O2 face boundary concentration C_O2,face (SCI-02c):
  // Membrane-separated reactors (H-Cell / hot-pressed PEM) use constant bulk anolyte O2 sink
  // matching L1 (5.0e-4 m/s) so widening H-Cell spacing monotonically increases ohmic loss and lowers power.
  // Membraneless air-cathodes scale bulk liquid O2 buffer smoothly with gap around d_ref = 4 cm.
  const kBulkO2SinkMPerS = input.hasMembraneSeparator
    ? 5.0e-4
    : 5.0e-4 * Math.min(1.5, Math.max(0.15, input.effectiveSurfaceGapM / 0.04));
  const cO2FaceRatio =
    input.kCrossoverMPerS / Math.max(1e-12, input.kCrossoverMPerS + kBulkO2SinkMPerS);

  const computeCO2Face = (iCandidateA: number): { cO2Face: number; kmO2: number } => {
    const jC = iCandidateA / cathodeArea;
    const cCl = input.cSatLiqMolPerM3 * Math.max(0, 1 - jC / jLimO2Apm2);
    const cO2Face = Math.max(0, cCl * cO2FaceRatio);
    // Conservation guard: face O2 mass flux entering porous anode cannot exceed cathode crossover supply
    const nO2CrossMax = input.kCrossoverMPerS * cCl * cathodeArea;
    const kmO2Cap =
      cO2Face > 1e-12 ? nO2CrossMax / (cO2Face * anodeArea) : kmO2FilmBase;
    const kmO2Film = Math.min(kmO2FilmBase, Math.max(1e-10, kmO2Cap));
    const kmO2 = isPlanarImpermeable ? kmO2Film : 1 / (1 / kmO2Film + (0.5 * dx) / dEffO2);
    return { cO2Face, kmO2 };
  };

  const eRev = Math.max(
    0,
    input.cathodeEquilibriumPotentialSheV - input.anodeEquilibriumPotentialSheV
  );
  const isOpenCircuit = !Number.isFinite(input.externalResistanceOhm);
  const hasElectroActivity =
    hasBiologicalCapacity && i0ProjCheck > 0 && jBioMaxProjApm2 > 0 && sBulk > 1e-9 && eRev > 1e-9;

  // Biofilm-weighted O2-inhibited biological electron supply bound [A]:
  //   computeO2InhSupplyBoundA() uses bulk feed Monod(S_bulk) (reported as electronSupplyBoundA)
  //   computeLocalO2InhSupplyCapA() uses local pore Monod(S_i) to detect biofilm saturation under pore depletion
  const monodSBulk = sBulk > 1e-12 ? sBulk / (ks + sBulk) : 0;
  const computeO2InhSupplyBoundA = (): number => {
    if (!hasElectroActivity || monodSBulk <= 0) return 0;
    let sum = 0;
    const dxArea = dx * anodeArea;
    for (let i = 0; i < N; i++) {
      sum += ws.cellRates[16 * i + 4] * ivMaxCell[i] * monodSBulk * dxArea;
    }
    return sum;
  };
  const computeLocalO2InhSupplyCapA = (): number => {
    if (!hasElectroActivity) return 0;
    let sum = 0;
    const dxArea = dx * anodeArea;
    for (let i = 0; i < N; i++) {
      const sPos = u[4 * i] > 0 ? u[4 * i] : 0;
      if (sPos <= 1e-12) continue;
      const monodSi = sPos / (ks + sPos);
      sum += ws.cellRates[16 * i + 4] * ivMaxCell[i] * monodSi * dxArea;
    }
    return sum;
  };
  const includeProfile = input.includeProfile !== false;

  const invCoulombsPerKg = 1 / COULOMBS_PER_KG_COD;
  const invFAnPerCoulomb = donorCodStoichFactor * invFAnEet * invCoulombsPerKg;
  const molarMassO2 = PHYSICAL_CONSTANTS.MOLAR_MASS_O2_KG;
  const sNernstFloor = PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_FLOOR_KG_PER_M3;

  // Zero-GC local volumetric reaction + analytical 4x4 Jacobian evaluator writing directly into `out[base..base+15]`
  // Layout: [0] iv, [1] rCodE, [2] rO2, [3] rCodAer, [4] inhO2,
  //         [5] dS0_dS, [6] dS0_dO2, [7] dS0_dPhis, [8] dS0_dPhil,
  //         [9] drO2_dS, [10] drO2_dO2,
  //         [11] div_dS, [12] div_dO2, [13] div_dPhis, [14] div_dPhil
  const writeLocalRates = (
    cellIndex: number,
    S: number,
    O2: number,
    phis: number,
    phil: number,
    allowFaradaic: boolean,
    out: Float64Array,
    base: number
  ): void => {
    const sPos = S > 0 ? S : 0;
    const oPos = O2 > 0 ? O2 : 0;
    const hasS = sBulk > 1e-12 && sPos > 0;
    const ksPlusS = ks + sPos;
    const monodS = hasS ? sPos / ksPlusS : 0;
    const dMonodS_dS = hasS ? ks / (ksPlusS * ksPlusS) : 0;

    const ko2PlusO = kO2Aer + oPos;
    const monodO2 = oPos > 0 ? oPos / ko2PlusO : 0;
    const dMonodO2_dO2 = oPos > 0 ? kO2Aer / (ko2PlusO * ko2PlusO) : 0;

    const rO2Scale = rO2MaxCell[cellIndex];
    const rO2 = rO2Scale > 0 ? rO2Scale * monodS * monodO2 : 0;
    const drO2_dS = rO2Scale > 0 ? rO2Scale * dMonodS_dS * monodO2 : 0;
    const drO2_dO2 = rO2Scale > 0 ? rO2Scale * monodS * dMonodO2_dO2 : 0;

    const rCodAer = molarMassO2 * rO2;
    const drCodAer_dS = molarMassO2 * drO2_dS;
    const drCodAer_dO2 = molarMassO2 * drO2_dO2;

    const kiPlusO = kiO2 + oPos;
    const inhO2 = kiO2 / kiPlusO;

    out[base + 2] = rO2;
    out[base + 3] = rCodAer;
    out[base + 4] = inhO2;
    out[base + 9] = drO2_dS;
    out[base + 10] = drO2_dO2;

    const i0Vol = i0VolCell[cellIndex];
    const ivMax = ivMaxCell[cellIndex];

    if (!allowFaradaic || !hasElectroActivity || !hasS || i0Vol <= 0 || ivMax <= 0) {
      out[base + 0] = 0;
      out[base + 1] = 0;
      out[base + 5] = drCodAer_dS;
      out[base + 6] = drCodAer_dO2;
      out[base + 7] = 0;
      out[base + 8] = 0;
      out[base + 11] = 0;
      out[base + 12] = 0;
      out[base + 13] = 0;
      out[base + 14] = 0;
      return;
    }

    const sNernst = sPos > sNernstFloor ? sPos : sNernstFloor;
    const eAnEq =
      eAnEqConst - rtOverNF * Math.log(sNernst / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3);
    const dEta_dS = sPos > sNernstFloor ? rtOverNF / sPos : 0;
    const eta = (phis - phil - eAnEq) * invAnodeActScale;
    const etaClamped = eta > 2.5 ? 2.5 : eta < -2.5 ? -2.5 : eta;
    const ePos = Math.exp(alphaA * fThermo * etaClamped);
    const eNeg = Math.exp(-(1 - alphaA) * fThermo * etaClamped);
    const rawBv0 = i0Vol * (ePos - eNeg);
    const jCap0 = ivMax * monodS;

    if (rawBv0 <= 0 || jCap0 <= 0) {
      out[base + 0] = 0;
      out[base + 1] = 0;
      out[base + 5] = drCodAer_dS;
      out[base + 6] = drCodAer_dO2;
      out[base + 7] = 0;
      out[base + 8] = 0;
      out[base + 11] = 0;
      out[base + 12] = 0;
      out[base + 13] = 0;
      out[base + 14] = 0;
      return;
    }

    const dRawBv0_dEta =
      eta > -2.5 && eta < 2.5
        ? i0Vol * fThermo * invAnodeActScale * (alphaA * ePos + (1 - alphaA) * eNeg)
        : 0;
    const dInhO2_dO2 = -kiO2 / (kiPlusO * kiPlusO);
    const djCap0_dS = ivMax * dMonodS_dS;

    const denom = rawBv0 + jCap0;
    const invDenom2 = 1 / (denom * denom);
    const iv0 = (rawBv0 * jCap0) / denom;
    const div0_dRawBv0 = jCap0 * jCap0 * invDenom2;
    const div0_djCap0 = rawBv0 * rawBv0 * invDenom2;

    const iv = inhO2 * iv0;
    const div_dPhis = inhO2 * div0_dRawBv0 * dRawBv0_dEta;
    const div_dPhil = -div_dPhis;
    const div_dS = div_dPhis * dEta_dS + inhO2 * div0_djCap0 * djCap0_dS;
    const div_dO2 = iv0 * dInhO2_dO2;
    const rCodE = invFAnPerCoulomb * iv;

    out[base + 0] = iv;
    out[base + 1] = rCodE;
    out[base + 5] = invFAnPerCoulomb * div_dS + drCodAer_dS;
    out[base + 6] = invFAnPerCoulomb * div_dO2 + drCodAer_dO2;
    out[base + 7] = invFAnPerCoulomb * div_dPhis;
    out[base + 8] = invFAnPerCoulomb * div_dPhil;
    out[base + 11] = div_dS;
    out[base + 12] = div_dO2;
    out[base + 13] = div_dPhis;
    out[base + 14] = div_dPhil;
  };

  // Cathode overpotentials helper (single source of truth via shared Kinetics)
  const evalCathodeOverpotentials = (iA: number) => {
    const jC = Math.max(0, iA) / cathodeArea;
    const rawEtaC = input.isCoatedCatalyst
      ? Kinetics.invertParallelCathodeButlerVolmer(
          jC,
          input.supportI0Eff,
          input.supportAlphaEff,
          input.catI0Eff,
          input.catAlphaEff,
          input.fLoad,
          T,
          ws.lastRawEtaCathodeV
        )
      : Kinetics.invertAsymmetricButlerVolmer(
          jC,
          input.catI0Eff,
          input.catAlphaEff,
          T,
          ws.lastRawEtaCathodeV
        );
    ws.lastRawEtaCathodeV = rawEtaC;
    const etaC = rawEtaC * cathodeActScale;
    const ratioO2 = Math.min(TRANSPORT_PLATEAU_FRACTION, jC / jLimO2Apm2);
    const etaConcC =
      -((PHYSICAL_CONSTANTS.GAS_CONSTANT * T) /
        (input.effectiveCathodeAlpha * PHYSICAL_CONSTANTS.FARADAY)) *
      Math.log(1 - ratioO2);
    return { etaC, etaConcC };
  };

  // Initialize field vector u cleanly (warm start if available and physically consistent)
  const u = ws.u;
  const initGuess = (philLInit: number, cO2FaceInit: number) => {
    for (let i = 0; i < N; i++) {
      const idx = 4 * i;
      u[idx + 0] = sBulk > 0 ? sBulk * 0.75 : 0;
      u[idx + 1] = cO2FaceInit * 0.25;
      u[idx + 2] = 0;
      u[idx + 3] = philLInit;
    }
  };

  // Inner 4x4 block-Thomas damped Newton-Raphson solver for fixed boundary phil(La) = philL
  const solveInnerGivenBoundary = (
    philL: number,
    cO2Face: number,
    kmO2: number,
    allowFaradaic: boolean,
    maxIter = 28,
    tol = 1e-11
  ) => {
    const res = ws.res;
    const du = ws.du;
    const invBC = ws.invBC;
    const invBD = ws.invBD;
    const Bmod = ws.Bmod;
    const Dmod = ws.Dmod;
    const aug = ws.aug4x9;

    const uSaved = ws.uSaved;
    const cellRates = ws.cellRates;
    const dEffSInvDx = dEffS * invDx;
    const dEffO2InvDx = dEffO2 * invDx;
    const sigmaEffInvDx = sigmaEff * invDx;
    const kappaEffInvDx = kappaEff * invDx;
    const a0Const = dEffS * invDx2;
    const a1Const = dEffO2 * invDx2;
    const a2Const = sigmaEff * invDx2;
    const a3Const = kappaEff * invDx2;

    // Dimensionally consistent residual scales so convergence is mesh-size and conductivity invariant
    const scale0 = Math.max(1e-6, dEffS * invDx2 * Math.max(sBulk, 1e-3));
    const scale1 = Math.max(1e-6, dEffO2 * invDx2 * Math.max(cO2Face, 1e-3));
    const scale2 = Math.max(1.0, sigmaEff * invDx2 * 0.05);
    const scale3 = Math.max(1.0, kappaFaceExit * invDx2 * 0.05);

    const evalResiduals = () => {
      let maxScaledR = 0;
      for (let i = 0; i < N; i++) {
        const idx = 4 * i;
        const rBase = 16 * i;
        const S = u[idx + 0];
        const O2 = u[idx + 1];
        const ps = u[idx + 2];
        const pl = u[idx + 3];
        writeLocalRates(i, S, O2, ps, pl, allowFaradaic, cellRates, rBase);
        const iv = cellRates[rBase + 0];
        const rCodE = cellRates[rBase + 1];
        const rO2 = cellRates[rBase + 2];
        const rCodAer = cellRates[rBase + 3];

        // Left face flux (i-1 -> i)
        let fS_L: number;
        let fO2_L: number;
        let fPs_L: number;
        let fPl_L: number;
        if (i > 0) {
          const prev = idx - 4;
          fS_L = dEffS * (S - u[prev + 0]) * invDx;
          fO2_L = dEffO2 * (O2 - u[prev + 1]) * invDx;
          fPl_L = kappaEff * (pl - u[prev + 3]) * invDx;
          if (isCoreSpine && i === mSpine) {
            fPs_L = sigmaEff * (ps - 0) * (2 * invDx);
          } else {
            fPs_L = sigmaEff * (ps - u[prev + 2]) * invDx;
          }
        } else {
          fS_L = twoFaces ? kmS * (S - sBulk) : 0;
          fO2_L = 0;
          fPs_L = isCoreSpine ? 0 : sigmaEff * (ps - 0) * (2 * invDx);
          fPl_L = 0;
        }

        // Right face flux (i -> i+1)
        let fS_R: number;
        let fO2_R: number;
        let fPs_R: number;
        let fPl_R: number;
        if (i < N - 1) {
          const next = idx + 4;
          fS_R = dEffS * (u[next + 0] - S) * invDx;
          fO2_R = dEffO2 * (u[next + 1] - O2) * invDx;
          fPl_R = kappaEff * (u[next + 3] - pl) * invDx;
          if (isCoreSpine && i === mSpine - 1) {
            fPs_R = sigmaEff * (0 - ps) * (2 * invDx);
          } else {
            fPs_R = sigmaEff * (u[next + 2] - ps) * invDx;
          }
        } else {
          fS_R = kmS * (sBulk - S);
          fO2_R = kmO2 * (cO2Face - O2);
          fPs_R = 0;
          fPl_R = kappaFaceExit * (philL - pl) * (2 * invDx);
        }

        const r0 = (fS_R - fS_L) * invDx - (rCodE + rCodAer);
        const r1 = (fO2_R - fO2_L) * invDx - rO2;
        const r2 = (fPs_R - fPs_L) * invDx - iv;
        const r3 = (fPl_R - fPl_L) * invDx + iv;
        res[idx + 0] = r0;
        res[idx + 1] = r1;
        res[idx + 2] = r2;
        res[idx + 3] = r3;

        const a0 = Math.abs(r0) / scale0;
        const a1 = Math.abs(r1) / scale1;
        const a2 = Math.abs(r2) / scale2;
        const a3 = Math.abs(r3) / scale3;
        if (a0 > maxScaledR) maxScaledR = a0;
        if (a1 > maxScaledR) maxScaledR = a1;
        if (a2 > maxScaledR) maxScaledR = a2;
        if (a3 > maxScaledR) maxScaledR = a3;
      }
      return maxScaledR;
    };

    let converged = false;
    let iterations = 0;
    let currentR = evalResiduals();

    for (let iter = 0; iter < maxIter; iter++) {
      if (currentR < tol) {
        converged = true;
        break;
      }
      iterations = iter + 1;

      // Fused O(N) analytical Jacobian assembly + diagonal-block 4x4 Block-Thomas forward sweep
      // (A[i] and C[i] are strictly diagonal diffusion/conduction blocks -> 4x fewer flops, zero intermediate A/B/C/D copies)
      let singular = false;
      for (let i = 0; i < N; i++) {
        const idx = 4 * i;
        const rBase = 16 * i;

        const sLeft = i > 0 ? dEffSInvDx : twoFaces ? kmS : 0;
        const sRight = i < N - 1 ? dEffSInvDx : kmS;
        const oLeft = i > 0 ? dEffO2InvDx : 0;
        const oRight = i < N - 1 ? dEffO2InvDx : kmO2;
        const psLeft = isCoreSpine
          ? i === 0
            ? 0
            : i === mSpine
              ? sigmaEffInvDx * 2
              : sigmaEffInvDx
          : i === 0
            ? sigmaEffInvDx * 2
            : sigmaEffInvDx;
        const psRight = isCoreSpine
          ? i === N - 1
            ? 0
            : i === mSpine - 1
              ? sigmaEffInvDx * 2
              : sigmaEffInvDx
          : i < N - 1
            ? sigmaEffInvDx
            : 0;
        const plLeft = i > 0 ? kappaEffInvDx : 0;
        const plRight = i < N - 1 ? kappaEffInvDx : kappaFaceExit * 2 * invDx;

        const cr11 = cellRates[rBase + 11];
        const cr12 = cellRates[rBase + 12];
        const cr13 = cellRates[rBase + 13];
        const cr14 = cellRates[rBase + 14];

        Bmod[0] = -(sLeft + sRight) * invDx - cellRates[rBase + 5];
        Bmod[1] = -cellRates[rBase + 6];
        Bmod[2] = -cellRates[rBase + 7];
        Bmod[3] = -cellRates[rBase + 8];

        Bmod[4] = -cellRates[rBase + 9];
        Bmod[5] = -(oLeft + oRight) * invDx - cellRates[rBase + 10];
        Bmod[6] = 0;
        Bmod[7] = 0;

        Bmod[8] = -cr11;
        Bmod[9] = -cr12;
        Bmod[10] = -(psLeft + psRight) * invDx - cr13;
        Bmod[11] = -cr14;

        Bmod[12] = cr11;
        Bmod[13] = cr12;
        Bmod[14] = cr13;
        Bmod[15] = -(plLeft + plRight) * invDx + cr14;

        Dmod[0] = -res[idx + 0];
        Dmod[1] = -res[idx + 1];
        Dmod[2] = -res[idx + 2];
        Dmod[3] = -res[idx + 3];

        if (i > 0) {
          const prevInvBC = invBC[i - 1];
          const prevInvBD = invBD[i - 1];
          Bmod[0] -= a0Const * prevInvBC[0];
          Bmod[1] -= a0Const * prevInvBC[1];
          Bmod[2] -= a0Const * prevInvBC[2];
          Bmod[3] -= a0Const * prevInvBC[3];
          Dmod[0] -= a0Const * prevInvBD[0];

          Bmod[4] -= a1Const * prevInvBC[4];
          Bmod[5] -= a1Const * prevInvBC[5];
          Bmod[6] -= a1Const * prevInvBC[6];
          Bmod[7] -= a1Const * prevInvBC[7];
          Dmod[1] -= a1Const * prevInvBD[1];

          if (!(isCoreSpine && i === mSpine)) {
            Bmod[8] -= a2Const * prevInvBC[8];
            Bmod[9] -= a2Const * prevInvBC[9];
            Bmod[10] -= a2Const * prevInvBC[10];
            Bmod[11] -= a2Const * prevInvBC[11];
            Dmod[2] -= a2Const * prevInvBD[2];
          }

          Bmod[12] -= a3Const * prevInvBC[12];
          Bmod[13] -= a3Const * prevInvBC[13];
          Bmod[14] -= a3Const * prevInvBC[14];
          Bmod[15] -= a3Const * prevInvBC[15];
          Dmod[3] -= a3Const * prevInvBD[3];
        }

        const hasC = i < N - 1;
        const c2 = hasC && !(isCoreSpine && i === mSpine - 1) ? a2Const : 0;
        if (
          !solve4x4BlockDiagC(
            Bmod,
            Dmod,
            invBD[i],
            hasC,
            a0Const,
            a1Const,
            c2,
            a3Const,
            hasC ? invBC[i] : null,
            aug
          )
        ) {
          singular = true;
          break;
        }
      }
      if (singular) break;

      // Back substitution
      for (let i = N - 1; i >= 0; i--) {
        const idx = 4 * i;
        const bd = invBD[i];
        if (i === N - 1) {
          du[idx + 0] = bd[0];
          du[idx + 1] = bd[1];
          du[idx + 2] = bd[2];
          du[idx + 3] = bd[3];
        } else {
          const bc = invBC[i];
          const nIdx = idx + 4;
          const nx0 = du[nIdx + 0];
          const nx1 = du[nIdx + 1];
          const nx2 = du[nIdx + 2];
          const nx3 = du[nIdx + 3];
          du[idx + 0] = bd[0] - (bc[0] * nx0 + bc[1] * nx1 + bc[2] * nx2 + bc[3] * nx3);
          du[idx + 1] = bd[1] - (bc[4] * nx0 + bc[5] * nx1 + bc[6] * nx2 + bc[7] * nx3);
          du[idx + 2] = bd[2] - (bc[8] * nx0 + bc[9] * nx1 + bc[10] * nx2 + bc[11] * nx3);
          du[idx + 3] = bd[3] - (bc[12] * nx0 + bc[13] * nx1 + bc[14] * nx2 + bc[15] * nx3);
        }
      }

      // Positivity-preserving + Armijo backtracking line search.
      // Restrict global stepMax cap to macroscopically significant concentrations (> 5% of bulk/face scale)
      // so trace depleted/anoxic deep cells do not trigger a Zeno step freeze (projection handles trace -> 0).
      const sMacroFloor = 0.05 * Math.max(sBulk, 1e-3);
      const oMacroFloor = 0.05 * Math.max(cO2Face, 1e-3);
      let stepMax = 1.0;
      for (let i = 0; i < N; i++) {
        const idx = 4 * i;
        const dPhi = Math.max(Math.abs(du[idx + 2]), Math.abs(du[idx + 3]));
        if (dPhi * stepMax > 0.35) {
          stepMax = Math.min(stepMax, 0.35 / dPhi);
        }
        const dS = du[idx + 0];
        if (dS < 0 && u[idx + 0] > sMacroFloor && u[idx + 0] + stepMax * dS < 0) {
          stepMax = Math.min(stepMax, 0.92 * (u[idx + 0] / -dS));
        }
        const dO2 = du[idx + 1];
        if (dO2 < 0 && u[idx + 1] > oMacroFloor && u[idx + 1] + stepMax * dO2 < 0) {
          stepMax = Math.min(stepMax, 0.92 * (u[idx + 1] / -dO2));
        }
      }

      uSaved.set(u);
      let alpha = stepMax;
      let trialR = currentR;
      let accepted = false;
      for (let ls = 0; ls < 8; ls++) {
        for (let i = 0; i < N; i++) {
          const idx = 4 * i;
          const sNext = uSaved[idx + 0] + alpha * du[idx + 0];
          const oNext = uSaved[idx + 1] + alpha * du[idx + 1];
          u[idx + 0] = sNext > 0 ? sNext : 0;
          u[idx + 1] = oNext > 0 ? oNext : 0;
          u[idx + 2] = uSaved[idx + 2] + alpha * du[idx + 2];
          u[idx + 3] = uSaved[idx + 3] + alpha * du[idx + 3];
        }
        trialR = evalResiduals();
        if (trialR < currentR || trialR < tol) {
          accepted = true;
          break;
        }
        alpha *= 0.5;
      }

      if (!accepted) {
        // Take smallest damped step to escape local kink and continue
        for (let i = 0; i < N; i++) {
          const idx = 4 * i;
          const sNext = uSaved[idx + 0] + alpha * du[idx + 0];
          const oNext = uSaved[idx + 1] + alpha * du[idx + 1];
          u[idx + 0] = sNext > 0 ? sNext : 0;
          u[idx + 1] = oNext > 0 ? oNext : 0;
          u[idx + 2] = uSaved[idx + 2] + alpha * du[idx + 2];
          u[idx + 3] = uSaved[idx + 3] + alpha * du[idx + 3];
        }
        trialR = evalResiduals();
      }

      let maxNormStep = 0;
      const sRef = Math.max(sBulk, 1e-3);
      const oRef = Math.max(cO2Face, 1e-3);
      for (let i = 0; i < N; i++) {
        const idx = 4 * i;
        const n0 = Math.abs(u[idx + 0] - uSaved[idx + 0]) / sRef;
        const n1 = Math.abs(u[idx + 1] - uSaved[idx + 1]) / oRef;
        const n2 = Math.abs(u[idx + 2] - uSaved[idx + 2]);
        const n3 = Math.abs(u[idx + 3] - uSaved[idx + 3]);
        if (n0 > maxNormStep) maxNormStep = n0;
        if (n1 > maxNormStep) maxNormStep = n1;
        if (n2 > maxNormStep) maxNormStep = n2;
        if (n3 > maxNormStep) maxNormStep = n3;
      }

      currentR = trialR;
      if (currentR < tol || (maxNormStep < 1e-12 && currentR < Math.max(1e-8, tol * 100))) {
        converged = true;
        break;
      }
    }

    // Integrate global current, solid collector current, ionic exit current, and species balances (reads cached cellRates!)
    let iAnodeInt = 0;
    let codElecInt = 0;
    let codAerInt = 0;
    let o2ConsInt = 0;
    let inhSum = 0;
    const dxArea = dx * anodeArea;
    for (let i = 0; i < N; i++) {
      const rBase = 16 * i;
      iAnodeInt += cellRates[rBase + 0] * dxArea;
      codElecInt += cellRates[rBase + 1] * dxArea;
      codAerInt += cellRates[rBase + 3] * dxArea;
      o2ConsInt += cellRates[rBase + 2] * dxArea;
      inhSum += cellRates[rBase + 4];
    }

    const iSolidCollector = isCoreSpine
      ? (sigmaEff * ((0 - u[4 * (mSpine - 1) + 2]) + (0 - u[4 * mSpine + 2])) * (2 * invDx)) *
        anodeArea
      : (sigmaEff * (0 - u[2]) * (2 * invDx)) * anodeArea;
    const iIonicExit = (kappaFaceExit * (u[4 * (N - 1) + 3] - philL) * (2 * invDx)) * anodeArea;

    const codFluxIn =
      (kmS * (sBulk - u[4 * (N - 1)]) + (twoFaces ? kmS * (sBulk - u[0]) : 0)) * anodeArea;
    const codConsumedPorous = codElecInt + codAerInt;

    const chargeBalanceResidualA = Math.max(
      Math.abs(iSolidCollector - iAnodeInt),
      Math.abs(iIonicExit - iAnodeInt),
      Math.abs(iSolidCollector - iIonicExit)
    );
    const massBalanceResidualKgPerS = Math.abs(codFluxIn - codConsumedPorous);

    return {
      iAnodeInt,
      iSolidCollector,
      iIonicExit,
      codElecInt,
      codAerInt,
      o2ConsInt,
      meanInhO2: inhSum / N,
      chargeBalanceResidualA,
      massBalanceResidualKgPerS,
      converged,
      iterations,
    };
  };

  // Helper to assemble L2SpatialProfile from current workspace u (reuses cached ws.cellRates from converged solve)
  const buildProfile = (
    philL: number,
    anodeOperatingPotentialSheV: number,
    inner: ReturnType<typeof solveInnerGivenBoundary>
  ): L2SpatialProfile => {
    const xM = new Array<number>(N);
    const substrateKgPerM3 = new Array<number>(N);
    const oxygenMolPerM3 = new Array<number>(N);
    const solidPotentialSheV = new Array<number>(N);
    const electrolytePotentialV = new Array<number>(N);
    const localFaradaicCurrentDensityApm3 = new Array<number>(N);

    let minPhiS = Number.POSITIVE_INFINITY;
    let maxPhiS = Number.NEGATIVE_INFINITY;
    let minPhiL = Number.POSITIVE_INFINITY;
    let maxPhiL = Number.NEGATIVE_INFINITY;
    let anoxicCount = 0;
    const anoxicThreshold = Math.min(kiO2, 0.015);

    for (let i = 0; i < N; i++) {
      const idx = 4 * i;
      const S = Math.max(0, u[idx + 0]);
      const O2 = Math.max(0, u[idx + 1]);
      const psRaw = u[idx + 2];
      const plRaw = u[idx + 3];
      const rBase = 16 * i;

      // Shift potentials so φ_l(L_a) = 0 and φ_s(collector) = E_an,op [V vs SHE]
      const psShe = psRaw + anodeOperatingPotentialSheV;
      const plRel = plRaw - philL;

      xM[i] = (i + 0.5) * dx;
      substrateKgPerM3[i] = S;
      oxygenMolPerM3[i] = O2;
      solidPotentialSheV[i] = psShe;
      electrolytePotentialV[i] = plRel;
      localFaradaicCurrentDensityApm3[i] = ws.cellRates[rBase + 0];

      if (psShe < minPhiS) minPhiS = psShe;
      if (psShe > maxPhiS) maxPhiS = psShe;
      if (plRel < minPhiL) minPhiL = plRel;
      if (plRel > maxPhiL) maxPhiL = plRel;
      if (O2 <= anoxicThreshold) anoxicCount += 1;
    }

    // Include collector datum φ_s(cc) = E_an,op and interface datum φ_l(La) = 0 in drop spans
    if (anodeOperatingPotentialSheV > maxPhiS) maxPhiS = anodeOperatingPotentialSheV;
    if (anodeOperatingPotentialSheV < minPhiS) minPhiS = anodeOperatingPotentialSheV;
    if (0 < minPhiL) minPhiL = 0;
    if (0 > maxPhiL) maxPhiL = 0;

    return {
      meshNodes: N,
      anodeThicknessM: La,
      xM,
      substrateKgPerM3,
      oxygenMolPerM3,
      solidPotentialSheV,
      electrolytePotentialV,
      localFaradaicCurrentDensityApm3,
      effectivePorePorosity,
      effectiveConductivitySPerM: sigmaEff,
      effectiveSubstrateDiffusivityM2PerS: dEffS,
      solidOhmicDropV: Math.max(0, maxPhiS - minPhiS),
      poreIonicDropV: Math.max(0, maxPhiL - minPhiL),
      anoxicFraction: anoxicCount / N,
      chargeBalanceResidualA: inner.chargeBalanceResidualA,
      massBalanceResidualKgPerS: inner.massBalanceResidualKgPerS,
      converged: inner.converged,
      iterations: inner.iterations,
      porousPropertyProvenance: props.provenance,
    };
  };

  // Branch 1: Open circuit (R_ext = Infinity) -> I = 0, solve OCV species reaction-diffusion profile cleanly
  if (isOpenCircuit) {
    const o2Zero = computeCO2Face(0);
    const philOcv = -input.anodeEquilibriumPotentialSheV;
    initGuess(philOcv, o2Zero.cO2Face);
    const inner = solveInnerGivenBoundary(philOcv, o2Zero.cO2Face, o2Zero.kmO2, false, 24);
    const profile = includeProfile
      ? buildProfile(philOcv, input.anodeEquilibriumPotentialSheV, inner)
      : null;
    return {
      currentA: 0,
      terminalVoltageV: eRev,
      powerW: 0,
      anodeOperatingPotentialSheV: input.anodeEquilibriumPotentialSheV,
      cathodeOperatingPotentialSheV: input.cathodeEquilibriumPotentialSheV,
      anodeTotalOverpotentialV: 0,
      anodeBvActivationLossV: 0,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: 0,
      cathodeConcentrationLossV: 0,
      externalOhmicLossV: 0,
      voltageBalanceResidualV: 0,
      differentialPolarizationResistanceOhm: null,
      electronSupplyBoundA: computeO2InhSupplyBoundA(),
      porousElectrogenicCodKgPerS: 0,
      porousAerobicCodKgPerS: inner.codAerInt,
      porousO2ConsumedMolPerS: inner.o2ConsInt,
      cO2FaceMolPerM3: o2Zero.cO2Face,
      meanOxygenInhibitionFactor: inner.meanInhO2,
      solverStatus: 'open_circuit',
      profile,
    };
  }

  // Branch 2: Abiotic, substrate-depleted, incompatible organism, or zero EMF -> I = 0
  if (!hasElectroActivity) {
    const o2Zero = computeCO2Face(0);
    const philZero = -input.anodeEquilibriumPotentialSheV;
    initGuess(philZero, o2Zero.cO2Face);
    const inner = solveInnerGivenBoundary(philZero, o2Zero.cO2Face, o2Zero.kmO2, false, 24);
    const profile = includeProfile
      ? buildProfile(philZero, input.anodeEquilibriumPotentialSheV, inner)
      : null;
    const status: SolverStatus = eRev <= 1e-9 ? 'no_feasible_solution' : 'supply_limited';
    return {
      currentA: 0,
      terminalVoltageV: 0,
      powerW: 0,
      anodeOperatingPotentialSheV: input.anodeEquilibriumPotentialSheV,
      cathodeOperatingPotentialSheV: input.cathodeEquilibriumPotentialSheV,
      anodeTotalOverpotentialV: 0,
      anodeBvActivationLossV: 0,
      anodePorousMatrixOhmicLossV: 0,
      anodePorousIonicLossV: 0,
      anodePoreConcentrationLossV: 0,
      cathodeActivationLossV: 0,
      cathodeConcentrationLossV: 0,
      externalOhmicLossV: 0,
      voltageBalanceResidualV: eRev,
      differentialPolarizationResistanceOhm: null,
      electronSupplyBoundA: 0,
      porousElectrogenicCodKgPerS: 0,
      porousAerobicCodKgPerS: inner.codAerInt,
      porousO2ConsumedMolPerS: inner.o2ConsInt,
      cO2FaceMolPerM3: o2Zero.cO2Face,
      meanOxygenInhibitionFactor: inner.meanInhO2,
      solverStatus: status,
      profile,
    };
  }

  // Branch 3: Coupled closed-circuit operating point via strictly monotonic outer root find on φ_l(L_a):
  //   g(φ_l,L) = φ_l,L - [ I(φ_l,L)*(R_ext + R_Ω,ext) + η_act,c(I/A_c) + η_conc,c(I/A_c) - E_cat,eq ] = 0
  // Since I(φ_l,L) strictly decreases with φ_l,L, RHS strictly decreases -> g(φ_l,L) is strictly INCREASING!
  const rSeries = input.externalResistanceOhm + input.externalOhmicResistanceOhm;
  const o2Zero = computeCO2Face(0);
  const philHi = -input.anodeEquilibriumPotentialSheV + 0.05; // above OCV anode datum -> I ≈ 0, g > 0
  const philLo = -input.cathodeEquilibriumPotentialSheV - 0.15; // past cathode equilibrium -> g < 0

  if (!ws.hasWarmSolution) {
    initGuess(0.5 * (philLo + philHi), o2Zero.cO2Face);
  }

  // Warm-start inner solve with clean cold-init retry on non-convergence so stale iterates never poison outer brackets
  const solveInnerSafe = (
    philL: number,
    cO2Face: number,
    kmO2: number,
    maxIter: number,
    innerTol: number
  ) => {
    let inner = solveInnerGivenBoundary(philL, cO2Face, kmO2, true, maxIter, innerTol);
    if (!inner.converged) {
      initGuess(philL, cO2Face);
      inner = solveInnerGivenBoundary(philL, cO2Face, kmO2, true, Math.max(32, maxIter), innerTol);
    }
    return inner;
  };

  const evalAtFixedO2 = (philL: number, cO2Face: number, kmO2: number, innerTol: number) => {
    const inner = solveInnerSafe(philL, cO2Face, kmO2, 28, innerTol);
    const cappedTransport = inner.iAnodeInt > iTransportMaxA * (1 - 1e-6);
    const I = Math.min(iTransportMaxA, Math.max(0, inner.iAnodeInt));
    const { etaC, etaConcC } = evalCathodeOverpotentials(I);
    const philTarget = I * rSeries + etaC + etaConcC - input.cathodeEquilibriumPotentialSheV;
    return {
      g: philL - philTarget,
      philL,
      I,
      etaC,
      etaConcC,
      cappedTransport,
      cO2Face,
      inner,
    };
  };

  // For any fixed (cO2Face, kmO2), g(philL) is strictly monotonically increasing on [philLo, philHi],
  // guaranteeing a unique root. Strictly-progressing secant + bisection guarantees fast warm convergence
  // AND cliff-proof closure (< 1e-11 V) while never updating [lo, hi] from unconverged trials.
  const solvePhilGivenO2 = (
    cO2Face: number,
    kmO2: number,
    xInit: number,
    gTol: number,
    innerTol: number,
    isWarmGuess: boolean
  ) => {
    let lo = philLo;
    let hi = philHi;
    let xPrev = Math.max(lo + 1e-4, Math.min(hi - 1e-4, xInit));
    let best = evalAtFixedO2(xPrev, cO2Face, kmO2, innerTol);
    if (best.inner.converged) {
      if (best.g > 0) hi = xPrev;
      else lo = xPrev;
    }

    let gPrev = best.g;
    let xOld = xPrev;
    let gOld = gPrev;
    let hasPrevSecant = false;
    let secantStreak = 0;

    for (let it = 0; it < 80; it++) {
      const bracketEps = 1e-15 * Math.max(1, Math.abs(xPrev));
      if (best.inner.converged && (Math.abs(best.g) <= gTol || hi - lo <= bracketEps)) break;

      let candidate: number;
      const dg = gPrev - gOld;
      if (!hasPrevSecant && isWarmGuess && best.inner.converged) {
        // Since g'(φ_l) >= 1 always, |φ_l* - φ_l| <= |gPrev| (exact equality in supply-limited regime).
        // Probing by -gPrev (clamped to <= 15 mV) lands directly on the supply-limited root or tightly brackets it!
        const probeMag = Math.max(1e-10, Math.min(0.015, Math.abs(gPrev), 0.25 * (hi - lo)));
        const probeStep = probeMag * (gPrev > 0 ? -1 : 1);
        const probe = xPrev + probeStep;
        candidate = probe > lo && probe < hi ? probe : 0.5 * (lo + hi);
      } else if (
        hasPrevSecant &&
        best.inner.converged &&
        secantStreak < 4 &&
        Math.abs(dg) > 1e-15 &&
        (secantStreak === 0 || Math.abs(gPrev) < 0.65 * Math.abs(gOld))
      ) {
        const sec = xPrev - (gPrev * (xPrev - xOld)) / dg;
        // Accept any strictly interior secant step (don't reject a warm root just because the far bracket is still wide!)
        const eps = 1e-15 * Math.max(1, Math.abs(hi - lo));
        if (sec > lo + eps && sec < hi - eps) {
          candidate = sec;
          secantStreak += 1;
        } else {
          candidate = 0.5 * (lo + hi);
          secantStreak = 0;
        }
      } else {
        candidate = 0.5 * (lo + hi);
        secantStreak = 0;
      }

      const trial = evalAtFixedO2(candidate, cO2Face, kmO2, innerTol);
      if (trial.inner.converged) {
        xOld = xPrev;
        gOld = gPrev;
        best = trial;
        xPrev = candidate;
        gPrev = best.g;
        hasPrevSecant = true;
        if (best.g > 0) hi = candidate;
        else lo = candidate;
      } else {
        // Never poison [lo, hi] with an unconverged trial; force bisection with fresh cold state
        best = trial;
        hasPrevSecant = false;
        secantStreak = 0;
        if (hi - lo <= bracketEps) break;
      }
    }
    return best;
  };

  // Outer self-consistent O2-face 1D fixed-point solve: F(I_g) = I_solved(I_g) - I_g = 0.
  // Uses secant/Aitken acceleration with bracket safeguards so steep O2-depletion coupling near j_lim,O2
  // converges to < 1e-11 relative O2 closure in 2–4 warm-started passes instead of stalling on damped Picard.
  let iGuess = ws.hasWarmSolution
    ? Math.max(0, Math.min(iTransportMaxA, ws.lastCurrentA))
    : 0;
  let o2Curr = computeCO2Face(iGuess);
  const xStart = ws.hasWarmSolution
    ? Math.max(philLo + 0.01, Math.min(philHi - 0.01, ws.lastPhilL))
    : Math.max(philLo + 0.05, Math.min(philHi - 0.05, -input.anodeEquilibriumPotentialSheV - 0.15));

  let best = solvePhilGivenO2(
    o2Curr.cO2Face,
    o2Curr.kmO2,
    xStart,
    1e-7,
    1e-8,
    ws.hasWarmSolution
  );
  let solvedTight = false;

  let prevIGuess = iGuess;
  let prevF = best.I - iGuess;
  let hasPrevFp = false;
  let bracketLo = prevF > 0 ? iGuess : 0;
  let bracketHi = prevF < 0 ? iGuess : iTransportMaxA;
  let hasLoBracket = prevF > 0;
  let hasHiBracket = prevF < 0;

  for (let fp = 0; fp < 10; fp++) {
    const o2Next = computeCO2Face(best.I);
    const o2Close =
      Math.abs(o2Next.cO2Face - o2Curr.cO2Face) <= 1e-11 * Math.max(1e-3, o2Curr.cO2Face) &&
      Math.abs(o2Next.kmO2 - o2Curr.kmO2) <= 1e-11 * Math.max(1e-6, o2Curr.kmO2);
    if (o2Close) {
      break;
    }

    const fCurr = best.I - iGuess;
    if (fCurr > 0 && (!hasLoBracket || iGuess > bracketLo)) {
      bracketLo = iGuess;
      hasLoBracket = true;
    } else if (fCurr < 0 && (!hasHiBracket || iGuess < bracketHi)) {
      bracketHi = iGuess;
      hasHiBracket = true;
    }

    let iNext: number;
    if (hasPrevFp && Math.abs(fCurr - prevF) > 1e-15) {
      const sec = iGuess - (fCurr * (iGuess - prevIGuess)) / (fCurr - prevF);
      const loBound = hasLoBracket ? bracketLo : 0;
      const hiBound = hasHiBracket ? bracketHi : iTransportMaxA;
      if (Number.isFinite(sec) && sec >= loBound && sec <= hiBound) {
        iNext = sec;
      } else if (hasLoBracket && hasHiBracket) {
        iNext = 0.5 * (bracketLo + bracketHi);
      } else {
        iNext = Math.max(0, Math.min(iTransportMaxA, iGuess + 0.6 * fCurr));
      }
    } else {
      iNext = Math.max(0, Math.min(iTransportMaxA, best.I));
    }

    prevIGuess = iGuess;
    prevF = fCurr;
    hasPrevFp = true;
    iGuess = iNext;
    o2Curr = computeCO2Face(iGuess);
    const tightPass =
      Math.abs(iGuess - prevIGuess) <= 1e-3 * Math.max(1e-6, best.I);
    best = solvePhilGivenO2(
      o2Curr.cO2Face,
      o2Curr.kmO2,
      best.philL,
      tightPass ? 1e-11 : 1e-7,
      tightPass ? 1e-11 : 1e-8,
      true
    );
    solvedTight = tightPass;
  }

  // Final machine-tight solve if last pass was coarse
  if (!solvedTight || Math.abs(best.g) > 1e-10) {
    o2Curr = computeCO2Face(best.I);
    best = solvePhilGivenO2(o2Curr.cO2Face, o2Curr.kmO2, best.philL, 1e-11, 1e-11, true);
  }

  // Exact Kirchhoff Current Law (KCL) enforcement when cathode O2 transport ceiling is active:
  // If the unconstrained branch hit iTransportMaxA (or overpolarized into a stiff non-convergent region),
  // solve the strictly monotonic equation I_anode(philL_cap) = iTransportMaxA at the transport-limit
  // O2 boundary so ∫ a_s j_F dx * A_a === solvedI (0.00% KCL mismatch) and expose the true positive
  // unclosed transport voltage surplus honestly in voltageBalanceResidualV.
  if (best.cappedTransport || !best.inner.converged) {
    const o2Cap = computeCO2Face(iTransportMaxA);
    const solvePhilForTargetCurrent = (targetI: number, xGuess: number) => {
      let lo = philLo;
      let hi = philHi;
      if (!best.inner.converged || Math.abs(best.philL - xGuess) > 0.1) {
        initGuess(xGuess, o2Cap.cO2Face);
      }
      let xPrev = Math.max(lo + 1e-4, Math.min(hi - 1e-4, xGuess));
      let innerCurr = solveInnerSafe(xPrev, o2Cap.cO2Face, o2Cap.kmO2, 30, 1e-11);
      // h(philL) = iAnodeInt(philL) - targetI is strictly DECREASING in philL
      let hPrev = innerCurr.iAnodeInt - targetI;
      if (innerCurr.converged) {
        if (hPrev > 0) lo = xPrev;
        else hi = xPrev;
      }

      let xOld = xPrev;
      let hOld = hPrev;
      let hasSec = false;
      let secStreak = 0;

      for (let it = 0; it < 64; it++) {
        if (
          innerCurr.converged &&
          (Math.abs(hPrev) <= 1e-11 * Math.max(1e-9, targetI) || hi - lo <= 1e-13)
        ) {
          break;
        }
        let cand: number;
        const dh = hPrev - hOld;
        if (
          hasSec &&
          innerCurr.converged &&
          secStreak < 3 &&
          Math.abs(dh) > 1e-18 &&
          (secStreak === 0 || Math.abs(hPrev) < 0.65 * Math.abs(hOld))
        ) {
          const sec = xPrev - (hPrev * (xPrev - xOld)) / dh;
          const margin = 0.05 * (hi - lo);
          if (sec > lo + margin && sec < hi - margin) {
            cand = sec;
            secStreak += 1;
          } else {
            cand = 0.5 * (lo + hi);
            secStreak = 0;
          }
        } else {
          cand = 0.5 * (lo + hi);
          secStreak = 0;
        }

        const trialInner = solveInnerSafe(cand, o2Cap.cO2Face, o2Cap.kmO2, 30, 1e-11);
        if (trialInner.converged) {
          xOld = xPrev;
          hOld = hPrev;
          innerCurr = trialInner;
          xPrev = cand;
          hPrev = innerCurr.iAnodeInt - targetI;
          hasSec = true;
          if (hPrev > 0) lo = cand;
          else hi = cand;
        } else {
          innerCurr = trialInner;
          hasSec = false;
          secStreak = 0;
          if (hi - lo <= 1e-13) break;
        }
      }

      const solvedCapI = Math.min(iTransportMaxA, Math.max(0, innerCurr.iAnodeInt));
      const { etaC: etaCCap, etaConcC: etaConcCap } = evalCathodeOverpotentials(solvedCapI);
      const philTargetCap =
        solvedCapI * rSeries + etaCCap + etaConcCap - input.cathodeEquilibriumPotentialSheV;
      return {
        g: xPrev - philTargetCap,
        philL: xPrev,
        I: solvedCapI,
        etaC: etaCCap,
        etaConcC: etaConcCap,
        cappedTransport: true,
        cO2Face: o2Cap.cO2Face,
        inner: innerCurr,
      };
    };

    const mildGuess = Math.max(
      philLo + 0.05,
      Math.min(philHi - 0.02, -input.anodeEquilibriumPotentialSheV - 0.08)
    );
    const capSolved = solvePhilForTargetCurrent(iTransportMaxA, mildGuess);
    // Note: surplusV = E_rev - (V_term + eta_an + etaC + I*R_ext_ohm + etaConcC) === +g(philL).
    // When g(philL_cap) > 0, positive voltage surplus remains at I = iTransportMaxA -> transport_limited.
    if (capSolved.inner.converged && capSolved.g >= -1e-9) {
      best = capSolved;
    } else if (capSolved.inner.converged && !best.inner.converged) {
      // Unconstrained root lies in (capSolved.philL, philHi] without hitting iTransportMaxA
      best = solvePhilGivenO2(o2Cap.cO2Face, o2Cap.kmO2, capSolved.philL + 0.01, 1e-11, 1e-11, true);
    } else if (best.inner.converged) {
      // capSolved mutated ws.u and ws.cellRates in place but was rejected; re-sync workspace to best
      const o2Best = computeCO2Face(best.I);
      const syncedInner = solveInnerSafe(best.philL, best.cO2Face, o2Best.kmO2, 28, 1e-11);
      best = { ...best, inner: syncedInner };
    }
  }

  const finalInner = best.inner;
  const isTransportLimited = best.cappedTransport;
  const solvedI = best.I;
  const { etaC, etaConcC } = best;

  ws.hasWarmSolution = finalInner.converged;
  ws.lastPhilL = best.philL;
  ws.lastCurrentA = solvedI;

  const terminalVoltageV = Math.max(0, solvedI * input.externalResistanceOhm);
  const powerW = terminalVoltageV * solvedI;
  const externalOhmicLossV = solvedI * input.externalOhmicResistanceOhm;
  const anodeOperatingPotentialSheV = -best.philL;
  const cathodeOperatingPotentialSheV =
    input.cathodeEquilibriumPotentialSheV - etaC - etaConcC;
  const anodeTotalOverpotentialV = Math.max(
    0,
    anodeOperatingPotentialSheV - input.anodeEquilibriumPotentialSheV
  );

  // Exact current-weighted (Joule-power-normalized, P_loss,k / I) decomposition of the
  // composite L2 porous-anode overpotential into 4 non-negative physical mechanisms (#57):
  //   anodeTotalOverpotentialV === anodeBvActivationLossV + anodePorousMatrixOhmicLossV
  //                              + anodePorousIonicLossV + anodePoreConcentrationLossV
  let anodeBvActivationLossV = 0;
  let anodePorousMatrixOhmicLossV = 0;
  let anodePorousIonicLossV = 0;
  let anodePoreConcentrationLossV = 0;

  if (solvedI > 1e-15 && anodeTotalOverpotentialV > 0) {
    let sumIv = 0;
    let sumSolid = 0;
    let sumIonic = 0;
    let sumBv = 0;
    let sumConc = 0;
    const eAnEqBulk = input.anodeEquilibriumPotentialSheV;

    for (let i = 0; i < N; i++) {
      const iv = ws.cellRates[16 * i + 0];
      if (iv <= 0) continue;
      const idx = 4 * i;
      const sPos = u[idx + 0] > 0 ? u[idx + 0] : 0;
      const psRaw = u[idx + 2];
      const plRaw = u[idx + 3];
      const inhO2 = ws.cellRates[16 * i + 4];

      const dPhiS = 0 - psRaw;
      const dPhiL = plRaw - best.philL;
      const etaPlusConcI = psRaw - plRaw - eAnEqBulk;

      let etaBvI: number;
      let etaConcPoreI: number;
      if (sPos >= sBulk - 1e-15 || sBulk <= sNernstFloor) {
        etaConcPoreI = 0;
        etaBvI = etaPlusConcI;
      } else {
        const sNernst = sPos > sNernstFloor ? sPos : sNernstFloor;
        const eAnEqI =
          eAnEqConst -
          rtOverNF * Math.log(sNernst / PHYSICAL_CONSTANTS.NERNST_SUBSTRATE_REF_COD_KG_PER_M3);
        const etaLocalI = psRaw - plRaw - eAnEqI;
        const jCapBulk = ivMaxCell[i] * monodSBulk;
        const iUninh = iv / Math.max(1e-15, inhO2);
        const denomBulk = jCapBulk - iUninh;
        if (denomBulk > 1e-18 * jCapBulk && i0VolCell[i] > 0) {
          const rawBvBulk = (iUninh * jCapBulk) / denomBulk;
          const etaKinBulk =
            anodeActScale *
            Kinetics.invertAsymmetricButlerVolmer(
              rawBvBulk,
              i0VolCell[i],
              alphaA,
              T,
              etaLocalI * invAnodeActScale
            );
          etaBvI = Math.min(Math.max(0, etaKinBulk), Math.max(0, etaLocalI));
        } else {
          etaBvI = Math.max(0, etaLocalI);
        }
        etaConcPoreI = etaPlusConcI - etaBvI;
      }

      sumIv += iv;
      sumSolid += iv * dPhiS;
      sumIonic += iv * dPhiL;
      sumBv += iv * etaBvI;
      sumConc += iv * etaConcPoreI;
    }

    if (sumIv > 1e-18) {
      anodePorousMatrixOhmicLossV = Math.max(0, sumSolid / sumIv);
      anodePorousIonicLossV = Math.max(0, sumIonic / sumIv);
      anodeBvActivationLossV = Math.max(0, sumBv / sumIv);
      anodePoreConcentrationLossV = Math.max(0, sumConc / sumIv);
    }
  }

  const voltageBalanceResidualV =
    eRev - (terminalVoltageV + anodeTotalOverpotentialV + etaC + externalOhmicLossV + etaConcC);

  // Verify outer circuit / KCL closure honestly — never silently claim converged:true if outer loop failed to close
  const outerClosed = isTransportLimited
    ? Math.abs(finalInner.iAnodeInt - solvedI) <= 1e-5 * Math.max(1e-9, solvedI) &&
      voltageBalanceResidualV >= -1e-6
    : Math.abs(voltageBalanceResidualV) <= 1e-6;
  const finalConverged = finalInner.converged && outerClosed;
  ws.hasWarmSolution = finalConverged;

  const iSupplyO2InhA = computeO2InhSupplyBoundA();
  const iSupplyLocalCapA = computeLocalO2InhSupplyCapA();
  const electronSupplyBoundA = Math.max(solvedI, iSupplyO2InhA);
  const isSupplyLimited =
    finalConverged &&
    !isTransportLimited &&
    ((iSupplyO2InhA > 1e-12 && solvedI >= 0.95 * iSupplyO2InhA) ||
      (iSupplyLocalCapA > 1e-12 && solvedI >= 0.95 * iSupplyLocalCapA));

  const solverStatus: SolverStatus = !finalConverged
    ? 'no_feasible_solution'
    : isTransportLimited
      ? 'transport_limited'
      : isSupplyLimited
        ? 'supply_limited'
        : 'ok';

  const profile = includeProfile
    ? buildProfile(best.philL, anodeOperatingPotentialSheV, {
        ...finalInner,
        converged: finalConverged,
      })
    : null;

  // Local differential polarization resistance -dV/dI [Ω] at converged interior L2 operating points (#62).
  // Uses a tiny warm-started perturbation with self-consistent O₂-face coupling on the converged
  // workspace AFTER `profile` has been copied, then restores workspace state identically.
  const computeDiffResistance = input.includeDifferentialResistance ?? includeProfile;
  let differentialPolarizationResistanceOhm: number | null = null;
  if (
    computeDiffResistance &&
    solverStatus === 'ok' &&
    solvedI > 1e-12 &&
    Number.isFinite(input.externalResistanceOhm) &&
    input.externalResistanceOhm > 0
  ) {
    const savedPhi = best.philL;
    const savedI = solvedI;
    const savedEtaC = ws.lastRawEtaCathodeV;
    const savedU = new Float64Array(ws.u);
    const dPhi = Math.max(1e-6, Math.min(2e-4, 0.005 * Math.max(0.01, anodeTotalOverpotentialV)));
    const pertPhi = savedPhi - dPhi;
    const o2AtOp = computeCO2Face(solvedI);
    const innerPert = solveInnerSafe(pertPhi, o2AtOp.cO2Face, o2AtOp.kmO2, 16, 1e-11);
    if (innerPert.converged) {
      let iPert = Math.min(iTransportMaxA, Math.max(0, innerPert.iAnodeInt));
      // One O₂-face self-consistency pass so strict-anaerobe d(f_O2,inh)/dI is included in -dV/dI
      const o2Pert = computeCO2Face(iPert);
      if (Math.abs(o2Pert.cO2Face - o2AtOp.cO2Face) > 1e-12 * Math.max(1e-6, o2AtOp.cO2Face)) {
        const refinedInner = solveInnerSafe(pertPhi, o2Pert.cO2Face, o2Pert.kmO2, 12, 1e-11);
        if (refinedInner.converged) {
          iPert = Math.min(iTransportMaxA, Math.max(0, refinedInner.iAnodeInt));
        }
      }
      const dI = iPert - solvedI;
      if (dI > 1e-14 * Math.max(1, solvedI)) {
        const { etaC: etaCPert, etaConcC: etaConcPert } = evalCathodeOverpotentials(iPert);
        const anodeOpPertSheV = -pertPhi;
        const vPert =
          input.cathodeEquilibriumPotentialSheV -
          etaCPert -
          etaConcPert -
          iPert * input.externalOhmicResistanceOhm -
          anodeOpPertSheV;
        const rDiff = -(vPert - terminalVoltageV) / dI;
        if (Number.isFinite(rDiff) && rDiff > 0) {
          differentialPolarizationResistanceOhm = rDiff;
        }
      }
    }
    // Restore exact converged workspace state so subsequent warm-starts see zero perturbation
    ws.u.set(savedU);
    ws.lastPhilL = savedPhi;
    ws.lastCurrentA = savedI;
    ws.lastRawEtaCathodeV = savedEtaC;
  }

  return {
    currentA: solvedI,
    terminalVoltageV,
    powerW,
    anodeOperatingPotentialSheV,
    cathodeOperatingPotentialSheV,
    anodeTotalOverpotentialV,
    anodeBvActivationLossV,
    anodePorousMatrixOhmicLossV,
    anodePorousIonicLossV,
    anodePoreConcentrationLossV,
    cathodeActivationLossV: etaC,
    cathodeConcentrationLossV: etaConcC,
    externalOhmicLossV,
    voltageBalanceResidualV,
    differentialPolarizationResistanceOhm,
    electronSupplyBoundA,
    porousElectrogenicCodKgPerS: solvedI > 0 ? invFAnEet * (solvedI / COULOMBS_PER_KG_COD) : 0,
    porousAerobicCodKgPerS: finalInner.codAerInt,
    porousO2ConsumedMolPerS: finalInner.o2ConsInt,
    cO2FaceMolPerM3: best.cO2Face,
    meanOxygenInhibitionFactor: finalInner.meanInhO2,
    solverStatus,
    profile,
  };
}
