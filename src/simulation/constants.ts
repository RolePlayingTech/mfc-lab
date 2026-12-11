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
} as const;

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
};
