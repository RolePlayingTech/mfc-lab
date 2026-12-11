import { getMicrobe } from '../data/catalogs/microbes.ts';
import { evaluateCircuit } from './engine.ts';
import type {
  PhysicsCheckItem,
  SavedRun,
  SensitivityBar,
  SimulationConfig,
  SimulationSnapshot,
  SimulationState,
} from './types.ts';

/**
 * Computes a ranked sensitivity tornado chart (±20% or bounded perturbation around
 * the active operating point) for power density [mW/m²].
 */
export function computeSensitivityTornado(
  state: SimulationState,
  config: SimulationConfig
): SensitivityBar[] {
  const baseOut = evaluateCircuit(state, config);
  const baseMW = baseOut.powerDensityWpm2 * 1000;

  const evalPowerMW = (
    cfgPatch: Partial<SimulationConfig>,
    statePatch?: Partial<SimulationState>
  ): number => {
    const nextCfg: SimulationConfig = { ...config, ...cfgPatch };
    const nextState: SimulationState = statePatch ? { ...state, ...statePatch } : state;
    return evaluateCircuit(nextState, nextCfg).powerDensityWpm2 * 1000;
  };

  const specs: Array<{
    parameterId: SensitivityBar['parameterId'];
    lowLabel: string;
    highLabel: string;
    lowPower: number;
    highPower: number;
  }> = [
    {
      parameterId: 'externalResistanceOhm',
      lowLabel: '-35%',
      highLabel: '+35%',
      lowPower: Number.isFinite(config.externalResistanceOhm)
        ? evalPowerMW({ externalResistanceOhm: Math.max(10, config.externalResistanceOhm * 0.65) })
        : baseMW,
      highPower: Number.isFinite(config.externalResistanceOhm)
        ? evalPowerMW({ externalResistanceOhm: config.externalResistanceOhm * 1.35 })
        : baseMW,
    },
    {
      parameterId: 'temperatureK',
      lowLabel: '-5 °C',
      highLabel: '+5 °C',
      lowPower: evalPowerMW({ temperatureK: Math.max(278.15, config.temperatureK - 5) }),
      highPower: evalPowerMW({ temperatureK: Math.min(338.15, config.temperatureK + 5) }),
    },
    {
      parameterId: 'ph',
      lowLabel: '-0.8 pH',
      highLabel: '+0.8 pH',
      lowPower: evalPowerMW({ ph: Math.max(3.5, config.ph - 0.8) }),
      highPower: evalPowerMW({ ph: Math.min(10.5, config.ph + 0.8) }),
    },
    {
      parameterId: 'electrodeSpacingM',
      lowLabel: '-30%',
      highLabel: '+30%',
      lowPower: evalPowerMW({ electrodeSpacingM: Math.max(0.005, config.electrodeSpacingM * 0.7) }),
      highPower: evalPowerMW({ electrodeSpacingM: config.electrodeSpacingM * 1.3 }),
    },
    {
      parameterId: 'electrodeAreaM2',
      lowLabel: '-25%',
      highLabel: '+25%',
      lowPower: evalPowerMW({ electrodeAreaM2: Math.max(0.0002, config.electrodeAreaM2 * 0.75) }),
      highPower: evalPowerMW({ electrodeAreaM2: config.electrodeAreaM2 * 1.25 }),
    },
    {
      parameterId: 'electrolyteConductivitySPerM',
      lowLabel: '-30%',
      highLabel: '+30%',
      lowPower: evalPowerMW({
        electrolyteConductivitySPerM: Math.max(0.08, config.electrolyteConductivitySPerM * 0.7),
      }),
      highPower: evalPowerMW({
        electrolyteConductivitySPerM: config.electrolyteConductivitySPerM * 1.3,
      }),
    },
    {
      parameterId: 'currentCodKgPerM3',
      lowLabel: '-35%',
      highLabel: '+35%',
      lowPower:
        state.codKgPerM3 > 1e-6
          ? evalPowerMW({}, { codKgPerM3: state.codKgPerM3 * 0.65 })
          : baseMW,
      highPower:
        state.codKgPerM3 > 1e-6
          ? evalPowerMW({}, { codKgPerM3: state.codKgPerM3 * 1.35 })
          : baseMW,
    },
  ];

  return specs
    .map((s) => {
      const deltaLow = s.lowPower - baseMW;
      const deltaHigh = s.highPower - baseMW;
      const minVal = Math.min(0, deltaLow, deltaHigh);
      const maxVal = Math.max(0, deltaLow, deltaHigh);
      return {
        parameterId: s.parameterId,
        lowLabel: s.lowLabel,
        highLabel: s.highLabel,
        baselinePowerDensityMWpm2: baseMW,
        lowPowerDensityMWpm2: s.lowPower,
        highPowerDensityMWpm2: s.highPower,
        deltaLowMWpm2: deltaLow,
        deltaHighMWpm2: deltaHigh,
        totalSwingMWpm2: maxVal - minVal,
      };
    })
    .sort((a, b) => b.totalSwingMWpm2 - a.totalSwingMWpm2);
}

/**
 * Physics-consistency sanity rules adapted from the open Messai-io/MESS-Methods
 * ScientificValidator canon (MIT License): P = V·I, CE <= 100%, V <= E_rev,
 * mass balance closure, and organism operational envelope.
 */
export function runPhysicsSanityChecks(
  snapshot: SimulationSnapshot,
  config: SimulationConfig
): PhysicsCheckItem[] {
  const { outputs } = snapshot;
  const pError = Math.abs(outputs.powerW - outputs.voltageV * outputs.currentA);
  const vResidual = outputs.lossBreakdown.voltageBalanceResidualV;
  const isClosedBranch = outputs.solverStatus === 'ok' || outputs.solverStatus === 'open_circuit';
  const voltageBalanceOk = isClosedBranch && Math.abs(vResidual) <= 1e-5;

  const checks: PhysicsCheckItem[] = [
    {
      id: 'power_identity',
      passed: pError <= 1e-12,
      detail: `|P - V·I| = ${pError.toExponential(1)} W`,
    },
    {
      id: 'ce_bound',
      passed: snapshot.coulombicEfficiency >= 0 && snapshot.coulombicEfficiency <= 1 + 1e-9,
      detail: `CE = ${(snapshot.coulombicEfficiency * 100).toFixed(1)}% ≤ 100%`,
    },
    {
      id: 'voltage_ceiling',
      passed: outputs.voltageV <= outputs.reversibleVoltageV + 1e-6,
      detail: `${(outputs.voltageV * 1000).toFixed(1)} mV ≤ ${(outputs.reversibleVoltageV * 1000).toFixed(1)} mV`,
    },
    {
      id: 'voltage_balance',
      passed: voltageBalanceOk,
      detail: isClosedBranch
        ? `|ΔV| = ${(Math.abs(vResidual) * 1000).toFixed(2)} mV`
        : `ΔV = ${(vResidual * 1000).toFixed(1)} mV (${outputs.solverStatus})`,
    },
    {
      id: 'mass_conservation',
      passed: Math.abs(snapshot.massBalanceResidualKg) <= 1e-9,
      detail: `|ΔCOD| = ${Math.abs(snapshot.massBalanceResidualKg).toExponential(1)} kg`,
    },
  ];

  // L0 is an electrical equivalent-circuit benchmark independent of microbiology
  if (config.fidelity === 'L1') {
    const microbe = getMicrobe(config.microbeId);
    const tempC = config.temperatureK - 273.15;
    const organismOk =
      tempC >= microbe.tempMinC &&
      tempC <= microbe.tempMaxC &&
      config.ph >= microbe.phMin &&
      config.ph <= microbe.phMax;
    checks.push({
      id: 'organism_window',
      passed: organismOk,
      detail: `${microbe.scientificName}: ${microbe.tempMinC}–${microbe.tempMaxC} °C, pH ${microbe.phMin}–${microbe.phMax}`,
    });
  }

  return checks;
}

export interface RunComparisonSummary {
  deltaVoltageMv: number;
  deltaCurrentDensityApm2: number;
  deltaPowerDensityMWpm2: number;
  deltaPowerPct: number | null;
  deltaCePctPoints: number;
  deltaCodRemovalPctPoints: number;
  deltaOhmicOhm: number;
}

export function compareRuns(runA: SavedRun, runB: SavedRun): RunComparisonSummary {
  const pA = runA.snapshot.outputs.powerDensityWpm2 * 1000;
  const pB = runB.snapshot.outputs.powerDensityWpm2 * 1000;
  return {
    deltaVoltageMv: (runB.snapshot.outputs.voltageV - runA.snapshot.outputs.voltageV) * 1000,
    deltaCurrentDensityApm2:
      runB.snapshot.outputs.currentDensityApm2 - runA.snapshot.outputs.currentDensityApm2,
    deltaPowerDensityMWpm2: pB - pA,
    deltaPowerPct: pA > 1e-6 ? ((pB - pA) / pA) * 100 : null,
    deltaCePctPoints: (runB.snapshot.coulombicEfficiency - runA.snapshot.coulombicEfficiency) * 100,
    deltaCodRemovalPctPoints:
      (runB.snapshot.codRemovalFraction - runA.snapshot.codRemovalFraction) * 100,
    deltaOhmicOhm:
      runB.snapshot.outputs.effectiveInternalResistanceOhm -
      runA.snapshot.outputs.effectiveInternalResistanceOhm,
  };
}
