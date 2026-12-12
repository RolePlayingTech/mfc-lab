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

  /**
   * Exact inversion of single-electron-RDS (n_rds = 1) asymmetric Butler-Volmer equation:
   *   j / i0 = exp(alpha * f * eta) - exp(-(1 - alpha) * f * eta),  where f = F / (R * T)
   * Returns overpotential eta >= 0 [V] for j >= 0 via safeguarded Newton-Raphson (< 1e-12 rel err).
   */
  invertAsymmetricButlerVolmer: (
    currentDensityApm2: number,
    exchangeCurrentDensityApm2: number,
    alpha: number,
    temperatureK: number
  ): number => {
    if (currentDensityApm2 <= 0) return 0;
    const i0 = Math.max(1e-12, exchangeCurrentDensityApm2);
    const a = Math.min(0.95, Math.max(0.05, alpha));
    const f = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK);
    const y = currentDensityApm2 / i0;

    if (Math.abs(a - 0.5) < 1e-12) {
      return (2 / f) * Math.asinh(0.5 * y);
    }

    let eta = y < 0.2 ? y / f : Math.log(0.5 * y + Math.sqrt(0.25 * y * y + 1)) / (a * f);
    let lo = 0;
    let hi = Math.max(eta * 2, (Math.log(y + 2) + 1) / (a * f));
    while (Math.exp(a * f * hi) - Math.exp(-(1 - a) * f * hi) < y && hi < 5.0) {
      hi *= 1.5;
    }

    for (let iter = 0; iter < 30; iter++) {
      const ePos = Math.exp(a * f * eta);
      const eNeg = Math.exp(-(1 - a) * f * eta);
      const g = ePos - eNeg - y;
      if (Math.abs(g) <= 1e-13 * Math.max(1, y)) break;
      if (g < 0) lo = eta;
      else hi = eta;
      const dg = f * (a * ePos + (1 - a) * eNeg);
      const next = eta - g / dg;
      eta = next > lo && next < hi ? next : 0.5 * (lo + hi);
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
    temperatureK: number
  ): number => {
    if (currentDensityApm2 <= 0) return 0;
    const i0Sup = Math.max(1e-12, i0SupportApm2);
    const i0CatEff = Math.max(0, loadingFactor * i0CatalystRefApm2);
    if (i0CatEff <= 0) {
      return Kinetics.invertAsymmetricButlerVolmer(
        currentDensityApm2,
        i0Sup,
        alphaSupport,
        temperatureK
      );
    }

    const f = PHYSICAL_CONSTANTS.FARADAY / (PHYSICAL_CONSTANTS.GAS_CONSTANT * temperatureK);
    const aS = Math.min(0.95, Math.max(0.05, alphaSupport));
    const aC = Math.min(0.95, Math.max(0.05, alphaCatalyst));
    const aMin = aS < aC ? aS : aC;
    const i0Max = i0Sup > i0CatEff ? i0Sup : i0CatEff;

    // Closed-form O(1) bracket and initial guess (zero nested loops)
    let lo = 0;
    let hi = Math.max(0.1, (Math.log(currentDensityApm2 / i0Max + 2) + 1) / (aMin * f));
    while (
      i0Sup * (Math.exp(aS * f * hi) - Math.exp(-(1 - aS) * f * hi)) +
        i0CatEff * (Math.exp(aC * f * hi) - Math.exp(-(1 - aC) * f * hi)) <
        currentDensityApm2 &&
      hi < 5.0
    ) {
      hi *= 1.5;
    }

    const yGuess = currentDensityApm2 / (i0Sup + i0CatEff);
    let eta =
      yGuess < 0.2
        ? yGuess / f
        : Math.log(0.5 * yGuess + Math.sqrt(0.25 * yGuess * yGuess + 1)) / (aC * f);
    if (!(eta > lo && eta < hi)) {
      eta = 0.5 * (lo + hi);
    }

    const tol = 1e-13 * Math.max(1e-6, currentDensityApm2);
    for (let iter = 0; iter < 24; iter++) {
      const ePosS = Math.exp(aS * f * eta);
      const eNegS = Math.exp(-(1 - aS) * f * eta);
      const ePosC = Math.exp(aC * f * eta);
      const eNegC = Math.exp(-(1 - aC) * f * eta);
      const g = i0Sup * (ePosS - eNegS) + i0CatEff * (ePosC - eNegC) - currentDensityApm2;
      if (Math.abs(g) <= tol) break;
      if (g < 0) lo = eta;
      else hi = eta;
      const dg =
        f *
        (i0Sup * (aS * ePosS + (1 - aS) * eNegS) + i0CatEff * (aC * ePosC + (1 - aC) * eNegC));
      const next = eta - g / dg;
      eta = next > lo && next < hi ? next : 0.5 * (lo + hi);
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
