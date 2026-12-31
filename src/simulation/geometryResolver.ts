/**
 * Canonical Reactor Geometry, Millimetre Spacing, Compression & Physical-Fit Resolver
 * (Issues #60 & #63 — Single Source of Truth across L1, L2, Sweeps, Worker, Validation,
 * Calibration, Serialization, Exports, UI, and 3D/2D Visualization).
 *
 * Pure TypeScript module — zero React, Three.js, or DOM imports.
 * Canonical internal units: SI metres [m], square metres [m²], cubic metres [m³].
 */

import {
  getBuiltInPorousAnodeDefaults,
  resolveAnodeMaterial,
  resolveAnodeThickness,
  resolveCathodeMaterial,
  resolveMembraneMaterial,
  type AnodeThicknessDomain,
  type ResolvedAnodeMaterial,
  type ResolvedAnodeThickness,
} from '../data/catalogs/materials.ts';
import type {
  AnodeThicknessState,
  ChamberGeometry,
  ChamberShape,
  ElectrodeGapConvention,
  OperationalAnodeThicknessState,
  ReactorTopology,
  SimulationConfig,
} from './types.ts';

// ============================================================================
// Canonical Physical Domain Constants (SI metres / m² / m³)
// ============================================================================

/** Ordinary constant-gap electrode spacing lower bound: 1.0 mm (reconciles 8 mm UI / 5 mm sweep / 1-3 mm floors). */
export const ORDINARY_SPACING_MIN_M = 0.001;
/** Ordinary constant-gap electrode spacing upper bound: 100.0 mm (10 cm). */
export const ORDINARY_SPACING_MAX_M = 0.1;
/** Ordinary spacing adjustment step: 0.1 mm (supports exact 1, 2, 2.5, 3, 5, 6, 8, 100 mm without rounding). */
export const ORDINARY_SPACING_STEP_M = 0.0001;

/**
 * Minimum physically supported free-liquid inter-electrode gap [m] (1.0 mm).
 * Applies uniformly to BOTH `hold_surface_gap_constant` and `fixed_chamber_depth`.
 * Sub-millimetre and separator-only MEA assemblies require a dedicated contact/wetting model (#60).
 */
export const MIN_SUPPORTED_LIQUID_GAP_M = 0.001;

/** Sweep axis hard spacing bounds [m] (1 mm to 150 mm, retaining larger valid sweep/import ranges). */
export const SWEEP_SPACING_HARD_MIN_M = 0.001;
export const SWEEP_SPACING_HARD_MAX_M = 0.15;

/** Practical chamber internal dimension bounds [m] (supports asymmetric bench reactors like 35x14x2 cm). */
export const CHAMBER_DIM_MIN_M = 0.01; // 1 cm
export const CHAMBER_DIM_MAX_M = 0.6; // 60 cm
export const CHAMBER_DEPTH_MIN_M = 0.005; // 5 mm
export const CHAMBER_DEPTH_MAX_M = 0.5; // 50 cm

/** Practical ordinary projected electrode area bounds [m²] (2 cm² to 500 cm², covering 490 cm² Molecules 2022). */
export const ELECTRODE_AREA_ORDINARY_MIN_M2 = 0.0002; // 2 cm²
export const ELECTRODE_AREA_ORDINARY_MAX_M2 = 0.05; // 500 cm²

/** Minimum feasible liquid working volume fraction of anode chamber (5%); lower values are rejected, not floored. */
export const MIN_LIQUID_VOLUME_FRACTION = 0.05;

/** Default illustrative uniaxial thickness compression ratio λ_c = L_comp / L_0 (25% clamping compression). */
export const DEFAULT_COMPRESSION_THICKNESS_RATIO = 0.75;
/** Default illustrative tortuosity multiplier under uniaxial clamping compression. */
export const DEFAULT_COMPRESSION_TORTUOSITY_MULTIPLIER = 1.18;
/** Minimum allowable open pore fraction under compression to prevent complete pore collapse. */
export const MIN_COMPRESSED_OPEN_POROSITY = 0.15;

const FIT_TOLERANCE = 1e-6;
const NON_PLANAR_ANODE_CLASSES: ReadonlySet<string> = new Set(['brush', 'granular']);
const RIGID_INCOMPRESSIBLE_ANODE_IDS: ReadonlySet<string> = new Set([
  'carbon-cloth',
  'carbon-paper',
  'graphite-plate',
  'stainless-mesh',
  'nickel-foam',
  'nickel-silicide-nanowire',
  'graphite-brush',
  'gac',
  'biochar',
]);
const COMPRESSIBLE_ANODE_CLASSES: ReadonlySet<string> = new Set(['felt', 'foam']);
const NON_PLANAR_HCELL_CATHODE_IDS: ReadonlySet<string> = new Set([
  'bare-graphite-brush',
  'bare-biochar-cathode',
]);

interface OptionalCompressibilityMetadata {
  readonly compressible?: boolean;
  readonly compressibilityClass?: 'compressible_fibrous' | 'incompressible_rigid';
  readonly referenceMeasurementBasis?: 'dry_nominal' | 'wet_uncompressed' | 'as_supplied';
  readonly illustrativeCompressionThicknessRatio?: number;
  readonly illustrativeTortuosityMultiplier?: number;
  readonly illustrativeConductivityMultiplier?: number;
}

export interface AnodeCompressionResolution {
  /** Whether the selected anode material physically supports uniaxial clamping compression. */
  readonly compressible: boolean;
  /** True strictly when the electrode is compressible AND state is `compressed_in_cell`. */
  readonly compressedActive: boolean;
  /** Operational 2-state mapping for everyday UI (`dry_nominal` & `wet_uncompressed` -> `'uncompressed'`). */
  readonly operationalState: OperationalAnodeThicknessState;
  /** Nominal pre-compression sample thickness L_0 [m]. */
  readonly nominalThicknessM: number;
  /** Effective in-cell thickness L_eff = λ_eff * L_0 [m] (equals L_0 when uncompressed or incompressible). */
  readonly effectiveThicknessM: number;
  /** Effective uniaxial thickness compression ratio λ_eff = L_eff / L_0 in (0, 1]. */
  readonly thicknessCompressionRatio: number;
  /** Uncompressed open porosity ε_0 [-]. */
  readonly uncompressedOpenPorosity: number;
  /** Effective open porosity ε_eff = 1 - (1 - ε_0) / λ_eff [-] (conserves solid volume A_a * L * (1 - ε)). */
  readonly effectiveOpenPorosity: number;
  /** Multiplier applied to internal volumetric surface area a_s (1 / λ_eff, conserving a_s * L). */
  readonly volumetricAreaMultiplier: number;
  /** Illustrative tortuosity multiplier under compression (1.0 when uncompressed/incompressible). */
  readonly tortuosityMultiplier: number;
  /** Illustrative solid matrix conductivity multiplier under compression (1.0 when uncompressed/incompressible). */
  readonly conductivityMultiplier: number;
  /** Provenance basis of the material's reference thickness (informational, not a wetting transient model). */
  readonly thicknessMeasurementBasis: 'dry_nominal' | 'wet_uncompressed' | 'as_supplied';
}

export type GeometryFitIssueCode =
  | 'invalid_chamber_dimensions'
  | 'invalid_electrode_area'
  | 'electrode_spacing_below_min'
  | 'fixed_depth_electrode_overlap'
  | 'fixed_depth_gap_below_min'
  | 'anode_thickness_exceeds_chamber_depth'
  | 'anode_exceeds_chamber_face'
  | 'cathode_exceeds_chamber_face'
  | 'anode_bulk_volume_exceeds_chamber'
  | 'insufficient_liquid_volume'
  | 'separator_thickness_exceeds_chamber_depth'
  | 'electrode_spacing_exceeds_chamber_depth'
  | 'tight_spacing_oxygen_crossover'
  | 'sub_3mm_close_spacing_applicability'
  | 'large_or_asymmetric_electrode_1d_assumption'
  | 'chamber_volume_geometry_mismatch';

export interface GeometryFitIssue {
  readonly code: GeometryFitIssueCode;
  readonly severity: 'error' | 'warning';
  readonly field:
    | 'geometry'
    | 'electrodeSpacingM'
    | 'anodeAreaM2'
    | 'cathodeAreaM2'
    | 'anodeThicknessM'
    | 'anodeVolumeM3'
    | 'membraneThicknessM';
  readonly messageEn: string;
  readonly actual?: number;
  readonly limit?: number;
  readonly unit?: string;
}

export interface ResolvedReactorGeometry {
  readonly topology: ReactorTopology;
  readonly shape: ChamberShape;
  /** Internal anode chamber width (rectangular) or diameter (cylindrical) [m]. */
  readonly chamberWidthM: number;
  /** Internal anode chamber height (rectangular) or axial length (cylindrical) [m]. */
  readonly chamberHeightM: number;
  /** Internal anode chamber depth perpendicular to electrodes (rectangular; equals diameter for cylindrical display) [m]. */
  readonly chamberDepthM: number;
  /** Internal axial chamber length along the anode-to-cathode axis [m] (`depthM` rectangular, `heightM` cylindrical). */
  readonly axialChamberLengthM: number;
  /** Accessible internal electrode-facing chamber cross-section A_face [m²] (`W*H` rectangular, `π*(D/2)²` cylindrical). */
  readonly accessibleFaceAreaM2: number;
  /** Nominal internal anode chamber geometric volume V_geom [m³]. */
  readonly nominalChamberVolumeM3: number;
  /** Active anode chamber total volume V_chamber [m³] from `config.anodeVolumeM3`. */
  readonly chamberVolumeM3: number;

  readonly anodeAreaM2: number;
  readonly cathodeAreaM2: number;
  /** True for flat/sheet/slab anodes bounded by A_face; false for 3D volumetric brush/granular anodes. */
  readonly anodeIsPlanarFootprint: boolean;
  /** True for flat air-cathodes and flat submerged cathodes bounded by A_face. */
  readonly cathodeIsPlanarFootprint: boolean;
  /** Maximum physically feasible anode projected area [m²] for the active chamber and electrode class. */
  readonly maxFeasibleAnodeAreaM2: number;
  /** Maximum physically feasible cathode projected area [m²] for the active chamber and topology. */
  readonly maxFeasibleCathodeAreaM2: number;

  /** Nominal pre-compression anode thickness L_0 [m]. */
  readonly nominalAnodeThicknessM: number;
  /** Effective in-cell anode thickness L_eff [m] (conserves solid mass under compression). */
  readonly effectiveAnodeThicknessM: number;
  readonly anodeCompressible: boolean;
  readonly anodeCompressedActive: boolean;
  readonly operationalAnodeState: OperationalAnodeThicknessState;
  readonly compressionThicknessRatio: number;
  readonly uncompressedOpenPorosity: number;
  readonly effectiveOpenPorosity: number;
  readonly thicknessMeasurementBasis: 'dry_nominal' | 'wet_uncompressed' | 'as_supplied';

  /** External geometric anode envelope volume V_bulk = A_a * L_eff [m³]. */
  readonly anodeBulkVolumeM3: number;
  /** Solid anode material displacement volume V_mat = A_a * L_eff * (1 - ε_eff) [m³] (conserved under compression). */
  readonly anodeMaterialVolumeM3: number;
  /** Unclamped liquid working volume V_chamber - V_mat [m³] (can be <= 0 on invalid configs). */
  readonly rawLiquidWorkingVolumeM3: number;
  /** Non-negative liquid working volume [m³] (never silently floored at 5% to hide infeasibility). */
  readonly anodeLiquidWorkingVolumeM3: number;
  readonly liquidVolumeFeasible: boolean;

  readonly gapConvention: ElectrodeGapConvention;
  readonly requestedSpacingM: number;
  /** Unclamped derived surface-to-surface liquid gap [m] (can be <= 0 on overlap in fixed_chamber_depth). */
  readonly rawDerivedGapM: number;
  /** Effective active-surface-to-cathode liquid gap d_ac [m] (exact SI metres, zero silent 3 mm floor). */
  readonly effectiveSurfaceGapM: number;
  readonly gapFeasible: boolean;
  /** Minimum internal axial depth required to enclose anode + liquid gap in a single chamber [m]. */
  readonly requiredMinChamberDepthM: number;
  readonly exceedsNominalChamberDepth: boolean;

  /** Effective separator thickness [m] (`null` when membraneless). */
  readonly separatorThicknessM: number | null;
  /** Separator ionic cross-section A_mem [m²] (`A_c` for Air-Cathode; `0.65 * min(A_a, A_c)` for H-Cell; 0 if membraneless). */
  readonly separatorIonicAreaM2: number;

  readonly fitIssues: readonly GeometryFitIssue[];
  readonly errors: readonly GeometryFitIssue[];
  readonly warnings: readonly GeometryFitIssue[];
  readonly isPhysicallyValid: boolean;
}

/**
 * Computes chamber geometric volume [m³] from parametric chamber dimensions:
 * - rectangular: widthM * heightM * depthM
 * - cylindrical: π * (widthM / 2)² * heightM (widthM = diameter, heightM = axial length)
 */
export function computeGeometryVolumeM3(geometry: ChamberGeometry): number {
  if (geometry.shape === 'cylindrical') {
    const r = geometry.widthM * 0.5;
    return Math.PI * r * r * geometry.heightM;
  }
  return geometry.widthM * geometry.heightM * geometry.depthM;
}

/**
 * Computes the accessible internal cross-sectional chamber face area A_face [m²]
 * available to a flat electrode or air-cathode window:
 * - rectangular: widthM * heightM (depthM is perpendicular to electrodes)
 * - cylindrical: π * (widthM / 2)² (circular end-face)
 */
export function computeAccessibleChamberFaceAreaM2(geometry: ChamberGeometry): number {
  if (geometry.shape === 'cylindrical') {
    const r = geometry.widthM * 0.5;
    return Math.PI * r * r;
  }
  return geometry.widthM * geometry.heightM;
}

/**
 * Maps stored `AnodeThicknessState` (including legacy `'dry_nominal'`) to the simplified
 * everyday operational state (`'uncompressed' | 'compressed'`).
 * Legacy `'dry_nominal'` and `'wet_uncompressed'` both map identically to `'uncompressed'`.
 */
export function normalizeOperationalAnodeThicknessState(
  state: AnodeThicknessState | string | undefined
): OperationalAnodeThicknessState {
  return state === 'compressed_in_cell' ? 'compressed' : 'uncompressed';
}

/**
 * Resolves physical compressibility and exact solid-mass-conserving uniaxial compression
 * for the active anode material and thickness state.
 *
 * Scientific invariants (#63):
 * 1. `dry_nominal` and `wet_uncompressed` yield bit-for-bit identical parameters (legacy compatibility).
 * 2. Fixed-thickness and rigid/incompressible materials (`carbon-cloth`, `carbon-paper`,
 *    `graphite-plate`, `stainless-mesh`, `brush`, `granular`, rigid metal foams) are strictly invariant.
 * 3. For compressible porous fibrous/foam samples under `compressed_in_cell`, compressing the
 *    SAME sample from nominal thickness L_0 to L_eff = λ_eff * L_0 conserves solid volume/mass
 *    identically: A_a * L_eff * (1 - ε_eff) === A_a * L_0 * (1 - ε_0), and conserves total
 *    internal fiber surface area: a_{s,eff} * L_eff === a_{s,0} * L_0.
 */
export function resolveAnodeCompressionPhysics(params: {
  readonly resolvedAnode: ResolvedAnodeMaterial;
  readonly resolvedThickness: ResolvedAnodeThickness;
  readonly basePorosityOverride?: number;
}): AnodeCompressionResolution {
  const { resolvedAnode, resolvedThickness, basePorosityOverride } = params;
  const anode = resolvedAnode.record;
  const domain = resolvedThickness.domain as AnodeThicknessDomain & {
    readonly compressibility?: OptionalCompressibilityMetadata;
  };
  const compMeta = domain.compressibility;

  const defaults = getBuiltInPorousAnodeDefaults(
    anode.id,
    anode.structureClass,
    anode.areaSpecificResistanceOhmM2.value ?? 0.0005,
    anode.bioAccessibleAreaFactor.value ?? 2.0
  );
  const catalogPorosity = anode.porosity.value;
  const rawUncompressedPorosity =
    basePorosityOverride !== undefined
      ? basePorosityOverride
      : catalogPorosity !== null
        ? catalogPorosity
        : defaults.porosity;
  const uncompressedOpenPorosity = Math.min(0.99, Math.max(0, rawUncompressedPorosity));

  let compressible: boolean;
  if (typeof compMeta?.compressible === 'boolean') {
    compressible = compMeta.compressible && uncompressedOpenPorosity > 0.02;
  } else {
    compressible =
      domain.adjustable &&
      uncompressedOpenPorosity > 0.1 &&
      !RIGID_INCOMPRESSIBLE_ANODE_IDS.has(anode.id) &&
      (COMPRESSIBLE_ANODE_CLASSES.has(anode.structureClass) ||
        (resolvedAnode.isCustom &&
          !NON_PLANAR_ANODE_CLASSES.has(anode.structureClass) &&
          anode.structureClass !== 'planar'));
  }

  const nominalThicknessM = Math.max(0.00015, resolvedThickness.effectiveThicknessM);
  const operationalState = normalizeOperationalAnodeThicknessState(
    resolvedThickness.effectiveThicknessState
  );
  const compressedActive = compressible && operationalState === 'compressed';

  const thicknessMeasurementBasis: 'dry_nominal' | 'wet_uncompressed' | 'as_supplied' =
    compMeta?.referenceMeasurementBasis ??
    (domain.defaultState === 'dry_nominal'
      ? 'dry_nominal'
      : !domain.adjustable
        ? 'as_supplied'
        : 'wet_uncompressed');

  if (!compressedActive || uncompressedOpenPorosity <= MIN_COMPRESSED_OPEN_POROSITY) {
    return {
      compressible,
      compressedActive: false,
      operationalState: compressible ? operationalState : 'uncompressed',
      nominalThicknessM,
      effectiveThicknessM: nominalThicknessM,
      thicknessCompressionRatio: 1,
      uncompressedOpenPorosity,
      effectiveOpenPorosity: uncompressedOpenPorosity,
      volumetricAreaMultiplier: 1,
      tortuosityMultiplier: 1,
      conductivityMultiplier: 1,
      thicknessMeasurementBasis,
    };
  }

  const rawLambda =
    typeof compMeta?.illustrativeCompressionThicknessRatio === 'number' &&
    Number.isFinite(compMeta.illustrativeCompressionThicknessRatio) &&
    compMeta.illustrativeCompressionThicknessRatio > 0.35 &&
    compMeta.illustrativeCompressionThicknessRatio < 1
      ? compMeta.illustrativeCompressionThicknessRatio
      : DEFAULT_COMPRESSION_THICKNESS_RATIO;

  // Enforce solid-fraction bound 1 - ε_eff <= 1 - MIN_COMPRESSED_OPEN_POROSITY
  const solidFrac0 = 1 - uncompressedOpenPorosity;
  const minLambdaForPorosity = solidFrac0 / (1 - MIN_COMPRESSED_OPEN_POROSITY);
  const lambdaEff = Math.min(1, Math.max(rawLambda, minLambdaForPorosity));
  const effectiveThicknessM = nominalThicknessM * lambdaEff;
  const effectiveOpenPorosity = Math.min(
    0.99,
    Math.max(MIN_COMPRESSED_OPEN_POROSITY, 1 - solidFrac0 / lambdaEff)
  );
  const volumetricAreaMultiplier = 1 / lambdaEff;
  const tortuosityMultiplier =
    typeof compMeta?.illustrativeTortuosityMultiplier === 'number' &&
    Number.isFinite(compMeta.illustrativeTortuosityMultiplier) &&
    compMeta.illustrativeTortuosityMultiplier >= 1
      ? compMeta.illustrativeTortuosityMultiplier
      : DEFAULT_COMPRESSION_TORTUOSITY_MULTIPLIER;
  const conductivityMultiplier =
    typeof compMeta?.illustrativeConductivityMultiplier === 'number' &&
    Number.isFinite(compMeta.illustrativeConductivityMultiplier) &&
    compMeta.illustrativeConductivityMultiplier >= 1
      ? compMeta.illustrativeConductivityMultiplier
      : 1 / lambdaEff;

  return {
    compressible,
    compressedActive: true,
    operationalState: 'compressed',
    nominalThicknessM,
    effectiveThicknessM,
    thicknessCompressionRatio: lambdaEff,
    uncompressedOpenPorosity,
    effectiveOpenPorosity,
    volumetricAreaMultiplier,
    tortuosityMultiplier,
    conductivityMultiplier,
    thicknessMeasurementBasis,
  };
}

export interface ResolveReactorGeometryOptions {
  readonly anodePorosityOverride?: number;
  readonly preResolvedAnode?: ResolvedAnodeMaterial;
  readonly preResolvedThickness?: ResolvedAnodeThickness;
}

/**
 * Resolves ALL reactor geometry, electrode footprint feasibility, in-cell compressed thickness,
 * solid vs liquid volume accounting, exact inter-electrode gap, and physical-fit diagnostics
 * through ONE canonical pure function.
 */
export function resolveReactorGeometry(
  config: SimulationConfig,
  options: ResolveReactorGeometryOptions = {}
): ResolvedReactorGeometry {
  const fitIssues: GeometryFitIssue[] = [];
  const topology = config.topology;
  const geom = config.geometry;
  const shape: ChamberShape = geom?.shape === 'cylindrical' ? 'cylindrical' : 'rectangular';

  const dimsValid =
    Boolean(geom) &&
    (geom.shape === 'rectangular' || geom.shape === 'cylindrical') &&
    Number.isFinite(geom.widthM) &&
    geom.widthM > 0 &&
    Number.isFinite(geom.heightM) &&
    geom.heightM > 0 &&
    Number.isFinite(geom.depthM) &&
    geom.depthM > 0;

  const chamberWidthM = dimsValid ? geom.widthM : 0;
  const chamberHeightM = dimsValid ? geom.heightM : 0;
  const chamberDepthM = dimsValid ? geom.depthM : 0;
  const axialChamberLengthM = shape === 'cylindrical' ? chamberHeightM : chamberDepthM;
  const accessibleFaceAreaM2 = dimsValid ? computeAccessibleChamberFaceAreaM2(geom) : 0;
  const nominalChamberVolumeM3 = dimsValid ? computeGeometryVolumeM3(geom) : 0;

  if (!dimsValid) {
    fitIssues.push({
      code: 'invalid_chamber_dimensions',
      severity: 'error',
      field: 'geometry',
      messageEn: 'Chamber geometry shape and positive finite width, height, and depth are required.',
    });
  }

  const anodeAreaM2 = Number.isFinite(config.anodeAreaM2)
    ? config.anodeAreaM2
    : (config.electrodeAreaM2 ?? 0);
  const cathodeAreaM2 = Number.isFinite(config.cathodeAreaM2)
    ? config.cathodeAreaM2
    : (config.electrodeAreaM2 ?? anodeAreaM2);

  if (!Number.isFinite(anodeAreaM2) || anodeAreaM2 <= 0) {
    fitIssues.push({
      code: 'invalid_electrode_area',
      severity: 'error',
      field: 'anodeAreaM2',
      messageEn: 'anodeAreaM2 must be finite and > 0.',
    });
  }
  if (!Number.isFinite(cathodeAreaM2) || cathodeAreaM2 <= 0) {
    fitIssues.push({
      code: 'invalid_electrode_area',
      severity: 'error',
      field: 'cathodeAreaM2',
      messageEn: 'cathodeAreaM2 must be finite and > 0.',
    });
  }

  const chamberVolumeM3 =
    Number.isFinite(config.anodeVolumeM3) && config.anodeVolumeM3 > 0
      ? config.anodeVolumeM3
      : nominalChamberVolumeM3;

  const resolvedAnode = options.preResolvedAnode ?? resolveAnodeMaterial(config);
  const resolvedThickness =
    options.preResolvedThickness ?? resolveAnodeThickness(config, resolvedAnode);
  const compression = resolveAnodeCompressionPhysics({
    resolvedAnode,
    resolvedThickness,
    basePorosityOverride: options.anodePorosityOverride,
  });

  const anodeIsPlanarFootprint = !NON_PLANAR_ANODE_CLASSES.has(resolvedAnode.record.structureClass);
  const resolvedCathode = resolveCathodeMaterial(config);
  const cathodeIsPlanarFootprint =
    topology === 'air-cathode-mfc' || !NON_PLANAR_HCELL_CATHODE_IDS.has(resolvedCathode.id);

  // Maximum feasible projected area per electrode based on actual accessible face or 3D chamber volume
  const maxFeasibleCathodeAreaM2 = cathodeIsPlanarFootprint
    ? accessibleFaceAreaM2
    : chamberVolumeM3 > 0
      ? chamberVolumeM3 / Math.max(0.001, compression.effectiveThicknessM)
      : 0;

  const maxFeasibleAnodeAreaM2 = anodeIsPlanarFootprint
    ? accessibleFaceAreaM2
    : chamberVolumeM3 > 0
      ? chamberVolumeM3 / Math.max(0.00015, compression.effectiveThicknessM)
      : 0;

  // Topology-/assembly-aware flat electrode fit checks (#63)
  if (dimsValid && anodeAreaM2 > 0) {
    if (anodeIsPlanarFootprint && anodeAreaM2 > accessibleFaceAreaM2 * (1 + FIT_TOLERANCE)) {
      fitIssues.push({
        code: 'anode_exceeds_chamber_face',
        severity: 'error',
        field: 'anodeAreaM2',
        messageEn: `Flat anode projected area (${(anodeAreaM2 * 1e4).toFixed(1)} cm²) exceeds the accessible anode chamber face (${(accessibleFaceAreaM2 * 1e4).toFixed(1)} cm²). Increase chamber width/height (or diameter) or reduce anode area.`,
        actual: anodeAreaM2,
        limit: accessibleFaceAreaM2,
        unit: 'm²',
      });
    }
  }

  if (dimsValid && cathodeAreaM2 > 0) {
    if (cathodeIsPlanarFootprint && cathodeAreaM2 > accessibleFaceAreaM2 * (1 + FIT_TOLERANCE)) {
      const roleLabel =
        topology === 'air-cathode-mfc' ? 'Flat air-cathode aperture' : 'Flat cathode projected area';
      fitIssues.push({
        code: 'cathode_exceeds_chamber_face',
        severity: 'error',
        field: 'cathodeAreaM2',
        messageEn: `${roleLabel} (${(cathodeAreaM2 * 1e4).toFixed(1)} cm²) exceeds the accessible chamber face (${(accessibleFaceAreaM2 * 1e4).toFixed(1)} cm²). Increase chamber width/height (or diameter) or reduce cathode area.`,
        actual: cathodeAreaM2,
        limit: accessibleFaceAreaM2,
        unit: 'm²',
      });
    }
  }

  // Solid vs liquid volume accounting (zero fabricated 5% liquid-volume floor!)
  const anodeBulkVolumeM3 =
    Math.max(0, anodeAreaM2) * compression.effectiveThicknessM;
  // When user explicitly overrides porosity in Research Mode, use that porosity for solid displacement too.
  const effectiveOpenPorosity =
    options.anodePorosityOverride !== undefined
      ? Math.min(0.99, Math.max(0, options.anodePorosityOverride))
      : compression.effectiveOpenPorosity;
  const anodeMaterialVolumeM3 = anodeBulkVolumeM3 * (1 - effectiveOpenPorosity);
  const rawLiquidWorkingVolumeM3 = chamberVolumeM3 - anodeMaterialVolumeM3;
  const minFeasibleLiquidVolumeM3 = MIN_LIQUID_VOLUME_FRACTION * chamberVolumeM3;
  const liquidVolumeFeasible =
    chamberVolumeM3 > 0 &&
    rawLiquidWorkingVolumeM3 > 0 &&
    rawLiquidWorkingVolumeM3 >= minFeasibleLiquidVolumeM3 - 1e-15;
  const anodeLiquidWorkingVolumeM3 = Math.max(0, rawLiquidWorkingVolumeM3);

  if (
    !anodeIsPlanarFootprint &&
    chamberVolumeM3 > 0 &&
    anodeBulkVolumeM3 > chamberVolumeM3 * (1 + FIT_TOLERANCE)
  ) {
    fitIssues.push({
      code: 'anode_bulk_volume_exceeds_chamber',
      severity: 'error',
      field: 'anodeAreaM2',
      messageEn: `3D anode bulk envelope (${(anodeBulkVolumeM3 * 1e6).toFixed(1)} mL) exceeds the anode chamber volume (${(chamberVolumeM3 * 1e6).toFixed(1)} mL).`,
      actual: anodeBulkVolumeM3,
      limit: chamberVolumeM3,
      unit: 'm³',
    });
  }

  if (chamberVolumeM3 > 0 && !liquidVolumeFeasible) {
    fitIssues.push({
      code: 'insufficient_liquid_volume',
      severity: 'error',
      field: 'anodeThicknessM',
      messageEn: `Solid anode displacement (${(anodeMaterialVolumeM3 * 1e6).toFixed(2)} mL) leaves insufficient liquid working volume in the ${(chamberVolumeM3 * 1e6).toFixed(1)} mL anode chamber (requires >= 5% liquid volume).`,
      actual: rawLiquidWorkingVolumeM3,
      limit: minFeasibleLiquidVolumeM3,
      unit: 'm³',
    });
  }

  // Exact inter-electrode gap & axial clearance (reconciles 8 mm / 5 mm / 1-3 mm silent floors)
  const gapConvention: ElectrodeGapConvention =
    config.gapConvention ?? 'hold_surface_gap_constant';
  const requestedSpacingM = Number.isFinite(config.electrodeSpacingM) ? config.electrodeSpacingM : 0;

  let rawDerivedGapM: number;
  let effectiveSurfaceGapM: number;
  let gapFeasible = true;

  if (gapConvention === 'fixed_chamber_depth') {
    rawDerivedGapM = axialChamberLengthM - compression.effectiveThicknessM;
    effectiveSurfaceGapM = Math.max(0, rawDerivedGapM);
    if (dimsValid) {
      if (rawDerivedGapM <= 1e-12) {
        gapFeasible = false;
        fitIssues.push({
          code: 'fixed_depth_electrode_overlap',
          severity: 'error',
          field: 'anodeThicknessM',
          messageEn: `Anode in-cell thickness (${(compression.effectiveThicknessM * 1000).toFixed(2)} mm) meets or exceeds internal chamber axial depth (${(axialChamberLengthM * 1000).toFixed(2)} mm) in fixed_chamber_depth mode (geometric overlap).`,
          actual: rawDerivedGapM,
          limit: MIN_SUPPORTED_LIQUID_GAP_M,
          unit: 'm',
        });
      } else if (rawDerivedGapM < MIN_SUPPORTED_LIQUID_GAP_M - 1e-12) {
        gapFeasible = false;
        fitIssues.push({
          code: 'fixed_depth_gap_below_min',
          severity: 'error',
          field: 'anodeThicknessM',
          messageEn: `Derived surface-to-cathode liquid gap (${(rawDerivedGapM * 1000).toFixed(2)} mm) is below the 1.0 mm minimum supported liquid gap in fixed_chamber_depth mode. Increase chamber depth or reduce anode thickness.`,
          actual: rawDerivedGapM,
          limit: MIN_SUPPORTED_LIQUID_GAP_M,
          unit: 'm',
        });
      }
    }
  } else {
    rawDerivedGapM = requestedSpacingM;
    effectiveSurfaceGapM = Math.max(0, requestedSpacingM);
    if (
      !Number.isFinite(config.electrodeSpacingM) ||
      config.electrodeSpacingM < MIN_SUPPORTED_LIQUID_GAP_M - 1e-12
    ) {
      gapFeasible = false;
      fitIssues.push({
        code: 'electrode_spacing_below_min',
        severity: 'error',
        field: 'electrodeSpacingM',
        messageEn: `electrodeSpacingM (${(requestedSpacingM * 1000).toFixed(2)} mm) is below the 1.0 mm supported liquid-gap domain; sub-millimetre and separator-only MEA gaps are not yet modeled.`,
        actual: requestedSpacingM,
        limit: MIN_SUPPORTED_LIQUID_GAP_M,
        unit: 'm',
      });
    }
    if (dimsValid && compression.effectiveThicknessM >= axialChamberLengthM - 1e-12) {
      fitIssues.push({
        code: 'anode_thickness_exceeds_chamber_depth',
        severity: 'error',
        field: 'anodeThicknessM',
        messageEn: `Anode in-cell thickness (${(compression.effectiveThicknessM * 1000).toFixed(2)} mm) meets or exceeds internal anode chamber axial depth (${(axialChamberLengthM * 1000).toFixed(2)} mm).`,
        actual: compression.effectiveThicknessM,
        limit: axialChamberLengthM,
        unit: 'm',
      });
    }
  }

  // Separator fit & ionic area
  const membrane = resolveMembraneMaterial(config);
  const separatorPresent = membrane.id !== 'membraneless';
  let separatorThicknessM: number | null = null;
  if (separatorPresent) {
    const reqMemL = config.membraneThicknessM;
    const scaling = membrane.thickness.scaling;
    if (
      scaling !== null &&
      typeof reqMemL === 'number' &&
      Number.isFinite(reqMemL) &&
      reqMemL >= scaling.adjustableRangeM[0] - 1e-12 &&
      reqMemL <= scaling.adjustableRangeM[1] + 1e-12
    ) {
      separatorThicknessM = reqMemL;
    } else {
      separatorThicknessM = membrane.thickness.reference.value;
    }
  }
  const separatorIonicAreaM2 = !separatorPresent
    ? 0
    : topology === 'dual-chamber-hcell'
      ? 0.65 * Math.min(Math.max(0, anodeAreaM2), Math.max(0, cathodeAreaM2))
      : Math.max(0, cathodeAreaM2);

  const requiredMinChamberDepthM =
    topology === 'air-cathode-mfc'
      ? compression.effectiveThicknessM + effectiveSurfaceGapM
      : compression.effectiveThicknessM + MIN_SUPPORTED_LIQUID_GAP_M;
  const exceedsNominalChamberDepth =
    dimsValid &&
    gapConvention === 'hold_surface_gap_constant' &&
    requestedSpacingM > axialChamberLengthM + 1e-9;

  // Non-blocking physical applicability disclosures (warnings)
  if (exceedsNominalChamberDepth) {
    fitIssues.push({
      code: 'electrode_spacing_exceeds_chamber_depth',
      severity: 'warning',
      field: 'electrodeSpacingM',
      messageEn: `Selected constant surface gap (${(requestedSpacingM * 1000).toFixed(1)} mm) exceeds internal anode chamber axial depth (${(axialChamberLengthM * 1000).toFixed(1)} mm).`,
      actual: requestedSpacingM,
      limit: axialChamberLengthM,
      unit: 'm',
    });
  }

  if (topology === 'air-cathode-mfc' && gapFeasible && effectiveSurfaceGapM < 0.01) {
    fitIssues.push({
      code: 'tight_spacing_oxygen_crossover',
      severity: 'warning',
      field: 'electrodeSpacingM',
      messageEn: `Tight air-cathode gap (${(effectiveSurfaceGapM * 1000).toFixed(1)} mm < 10 mm) increases dissolved O₂ crossover toward the anode.`,
      actual: effectiveSurfaceGapM,
      limit: 0.01,
      unit: 'm',
    });
  }

  if (gapFeasible && effectiveSurfaceGapM < 0.003) {
    fitIssues.push({
      code: 'sub_3mm_close_spacing_applicability',
      severity: 'warning',
      field: 'electrodeSpacingM',
      messageEn: `Close-spacing regime (${(effectiveSurfaceGapM * 1000).toFixed(1)} mm < 3 mm): 1D well-mixed/porous model omits biofilm bridging, separator short-circuit risk, and narrow-channel flow maldistribution.`,
      actual: effectiveSurfaceGapM,
      limit: 0.003,
      unit: 'm',
    });
  }

  const maxElectrodeAreaM2 = Math.max(anodeAreaM2, cathodeAreaM2);
  const aspectRatio =
    dimsValid && shape === 'rectangular'
      ? Math.max(chamberWidthM, chamberHeightM) / Math.max(1e-6, Math.min(chamberWidthM, chamberHeightM))
      : 1;
  if (dimsValid && (maxElectrodeAreaM2 > 0.01 || aspectRatio > 2.0)) {
    fitIssues.push({
      code: 'large_or_asymmetric_electrode_1d_assumption',
      severity: 'warning',
      field: 'geometry',
      messageEn: `Large/asymmetric electrode (${(maxElectrodeAreaM2 * 1e4).toFixed(0)} cm², aspect ${aspectRatio.toFixed(1)}:1): 1D model assumes uniform lateral potential and current-collector contact across the sheet (Paitier et al., Molecules 2022, DOI 10.3390/molecules27072245).`,
      actual: maxElectrodeAreaM2,
      limit: 0.01,
      unit: 'm²',
    });
  }

  if (
    dimsValid &&
    nominalChamberVolumeM3 > 1e-12 &&
    Number.isFinite(config.anodeVolumeM3) &&
    config.anodeVolumeM3 > 0 &&
    Math.abs(config.anodeVolumeM3 - nominalChamberVolumeM3) / nominalChamberVolumeM3 > 0.05
  ) {
    fitIssues.push({
      code: 'chamber_volume_geometry_mismatch',
      severity: 'warning',
      field: 'anodeVolumeM3',
      messageEn: `Configured anodeVolumeM3 (${(config.anodeVolumeM3 * 1e6).toFixed(1)} mL) differs by >5% from internal chamber dimensions (${(nominalChamberVolumeM3 * 1e6).toFixed(1)} mL).`,
      actual: config.anodeVolumeM3,
      limit: nominalChamberVolumeM3,
      unit: 'm³',
    });
  }

  const errors = fitIssues.filter((i) => i.severity === 'error');
  const warnings = fitIssues.filter((i) => i.severity === 'warning');

  return {
    topology,
    shape,
    chamberWidthM,
    chamberHeightM,
    chamberDepthM,
    axialChamberLengthM,
    accessibleFaceAreaM2,
    nominalChamberVolumeM3,
    chamberVolumeM3,
    anodeAreaM2,
    cathodeAreaM2,
    anodeIsPlanarFootprint,
    cathodeIsPlanarFootprint,
    maxFeasibleAnodeAreaM2,
    maxFeasibleCathodeAreaM2,
    nominalAnodeThicknessM: compression.nominalThicknessM,
    effectiveAnodeThicknessM: compression.effectiveThicknessM,
    anodeCompressible: compression.compressible,
    anodeCompressedActive: compression.compressedActive,
    operationalAnodeState: compression.operationalState,
    compressionThicknessRatio: compression.thicknessCompressionRatio,
    uncompressedOpenPorosity: compression.uncompressedOpenPorosity,
    effectiveOpenPorosity,
    thicknessMeasurementBasis: compression.thicknessMeasurementBasis,
    anodeBulkVolumeM3,
    anodeMaterialVolumeM3,
    rawLiquidWorkingVolumeM3,
    anodeLiquidWorkingVolumeM3,
    liquidVolumeFeasible,
    gapConvention,
    requestedSpacingM,
    rawDerivedGapM,
    effectiveSurfaceGapM,
    gapFeasible,
    requiredMinChamberDepthM,
    exceedsNominalChamberDepth,
    separatorThicknessM,
    separatorIonicAreaM2,
    fitIssues,
    errors,
    warnings,
    isPhysicallyValid: errors.length === 0,
  };
}
