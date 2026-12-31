import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { DynamicExperimentSection } from '../../src/features/experiment/DynamicExperimentSection.tsx';
import { PROTOCOL_I18N } from '../../src/features/experiment/protocolI18n.ts';
import { getDictionary } from '../../src/i18n/index.ts';
import {
  classifyDominantLoss,
  diffExperimentConfig,
  evaluateStabilization,
  runPhysicsSanityChecks,
} from '../../src/simulation/analytics.ts';
import {
  buildSnapshot,
  circuitOutputToPolarizationPoint,
  cloneConfig,
  createDevelopedReferenceState,
  createExperimentInitialState,
  snapshotToHistoryPoint,
} from '../../src/simulation/engine.ts';
import {
  buildProtocolManifest,
  MODEL_VERSION,
  SOLVER_VERSION,
} from '../../src/simulation/protocolManifest.ts';
import {
  migrateSimulationConfig,
  parseImportedManifestConfig,
  serializeSimulationJson,
  validateUntrustedOverrides,
} from '../../src/simulation/serialization.ts';
import { CURRENT_SCHEMA_VERSION, type SimulationConfig } from '../../src/simulation/types.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';

function buildMockControllerForRender(
  liveConfig: SimulationConfig,
  expConfig: SimulationConfig,
  elapsedS: number
): SimulationController {
  const refState = createDevelopedReferenceState(liveConfig);
  const refSnap = buildSnapshot(refState, liveConfig, 'reference');
  const pt = circuitOutputToPolarizationPoint(liveConfig.externalResistanceOhm, refSnap.outputs);

  const expInitState = createExperimentInitialState(expConfig, 'fresh');
  const expState = { ...expInitState, timeS: elapsedS };
  const expSnap = buildSnapshot(expState, expConfig, 'experiment');
  const history = [snapshotToHistoryPoint(expSnap)];
  const events = [
    {
      id: 'evt-1',
      timeS: 2.5 * 86400,
      label: 'Temp & load step',
      changes: [
        {
          key: 'temperatureK',
          category: 'operating' as const,
          previousValue: 298.15,
          currentValue: 301.15,
        },
        {
          key: 'ph',
          category: 'operating' as const,
          previousValue: 7.0,
          currentValue: 7.4,
        },
      ],
    },
  ];
  const stabilization = {
    ...evaluateStabilization(history, expConfig),
    status: 'evolving' as const,
    maxRelativeDriftPct: 3.4,
  };

  return {
    liveConfig,
    liveConfigRevision: 2,
    resolvedLiveConfig: liveConfig,
    reference: {
      config: liveConfig,
      snapshot: refSnap,
      polarization: [pt],
      polarizationAnalysis: {
        fixedLoadPoint: pt,
        peakPowerPoint: pt,
        optimalResistanceOhm: liveConfig.externalResistanceOhm,
        peakStatus: 'resolved_interior',
        peakSearchBoundsOhm: [1, 1_000_000],
        ohmicResistanceOhm: refSnap.outputs.ohmicResistanceOhm,
        apparentInternalResistanceOhm: refSnap.outputs.apparentInternalResistanceOhm,
        differentialPolarizationResistanceOhm:
          refSnap.outputs.differentialPolarizationResistanceOhm,
        fixedLoadPowerDensityMWpm2: pt.powerDensityWpm2 * 1000,
        peakPowerDensityMWpm2: pt.powerDensityWpm2 * 1000,
        loadMatchingFraction: 1,
        cathodeTafel: {
          available: true,
          unavailableReason: null,
          tafelSlopeMvPerDec: refSnap.outputs.cathodeTafelSlopeMvPerDec,
          limitingCurrentDensityApm2: refSnap.outputs.cathodeLimitingCurrentDensityApm2,
          log10LimitingCurrentDensity: Math.log10(
            Math.max(1e-12, refSnap.outputs.cathodeLimitingCurrentDensityApm2)
          ),
          operatingPoint: null,
          points: [],
          asymptoteLine: null,
        },
      },
      sensitivity: [],
      dominantLoss: classifyDominantLoss(refSnap),
      limitingDiagnosis: {
        fidelity: liveConfig.fidelity,
        solverStatus: refSnap.outputs.solverStatus,
        observedLossLedger: {
          reversibleVoltageV: refSnap.outputs.lossBreakdown.reversibleVoltageV,
          availableExternalDropV: refSnap.outputs.voltageV,
          anodeActivationLossV: refSnap.outputs.anodeActivationLossV,
          cathodeActivationLossV: refSnap.outputs.cathodeActivationLossV,
          ohmicLossV: refSnap.outputs.ohmicLossV,
          concentrationLossV: refSnap.outputs.concentrationLossV,
          voltageBalanceResidualV: refSnap.outputs.lossBreakdown.voltageBalanceResidualV,
          unavailableMechanisms: [],
        },
        bounds: {
          electronSupplyUtilization: 0.2,
          oxygenTransportUtilization: 0.2,
          loadToOptimumRatio: 1,
          loadMatchingFraction: 1,
          isOpenCircuit: false,
          currentA: refSnap.outputs.currentA,
          electronSupplyBoundA: refSnap.outputs.electronSupplyBoundA,
          oxygenTransportBoundA: 0.1,
          optimalResistanceOhm: liveConfig.externalResistanceOhm,
          externalResistanceOhm: liveConfig.externalResistanceOhm,
        },
        sensitivities: {
          matchOptimalLoadDeltaPct: null,
          ohmicRelief10PctDeltaPct: null,
          cathodeKineticRelief10PctDeltaPct: null,
          anodeKineticRelief10PctDeltaPct: null,
          gdlTransportRelief10PctDeltaPct: null,
          bioSupplyRelief10PctDeltaPct: null,
          anodePorousTransportRelief10PctDeltaPct: null,
        },
        primaryMechanism: 'ohmic_limited',
        secondaryMechanism: null,
        evidenceMetrics: {
          fixedLoadPowerMWpm2: pt.powerDensityWpm2 * 1000,
          peakPowerMWpm2: pt.powerDensityWpm2 * 1000,
          optimalResistanceOhm: liveConfig.externalResistanceOhm,
          loadMatchingFraction: 1,
          loadToOptimumRatio: 1,
          electronSupplyUtilization: 0.2,
          oxygenTransportUtilization: 0.2,
          totalOhmicOhm: refSnap.outputs.effectiveInternalResistanceOhm,
          reversibleVoltageMv: refSnap.outputs.reversibleVoltageV * 1000,
          terminalVoltageMv: refSnap.outputs.voltageV * 1000,
        },
        insensitivityFactors: [],
      },
      sanityChecks: runPhysicsSanityChecks(refSnap, liveConfig),
      generation: 1,
      liveConfigRevision: 2,
    },
    referenceStatus: 'ready',
    referenceError: null,
    canSaveReference: true,
    workerHealth: 'healthy',
    restartWorker: vi.fn(),
    experiment: {
      config: expConfig,
      initialConfig: expConfig,
      initialCondition: 'fresh',
      initialState: expInitState,
      durationDays: 30,
      snapshot: expSnap,
      history,
      events,
      appliedEventCount: 1,
      stabilization,
      sanityChecks: runPhysicsSanityChecks(expSnap, expConfig),
      runState: 'paused',
      running: false,
      speedMultiplier: 43200,
      generation: 1,
    },
    configDiff: diffExperimentConfig(liveConfig, expConfig),
    isLiveUpdating: false,
    error: null,
    updateLiveConfig: vi.fn(),
    setLiveConfig: vi.fn(),
    refreshReferenceAnalytics: vi.fn(),
    expPlay: vi.fn(),
    expPause: vi.fn(),
    expStep: vi.fn(),
    expSeek: vi.fn(),
    expSetSpeed: vi.fn(),
    expSetInitialCondition: vi.fn(),
    expSetDuration: vi.fn(),
    expReset: vi.fn(),
    expReplayProtocol: vi.fn(),
    expLoadProtocolManifest: vi.fn(),
    expApplyIntervention: vi.fn(),
    runQuickPairCompare: vi.fn(),
    runMatchedMaterialCompare: vi.fn(() => 1),
    runExperimentalCalibration: vi.fn(() => 1),
    cancelExperimentalCalibration: vi.fn(),
  };
}

describe('Serialization safety (#6 & #38) & DynamicExperimentSection bilingual formatting', () => {
  it('rejects unsupported future schemaVersion instead of coercing it to current version', () => {
    const futureTop = serializeSimulationJson({
      schemaVersion: '99.0.0',
      config: cloneConfig(AIR_CATHODE_MFC_PRESET),
    });
    const resTop = parseImportedManifestConfig(futureTop, AIR_CATHODE_MFC_PRESET);
    expect(resTop.ok).toBe(false);
    expect(resTop.errors.join(' ')).toContain('99.0.0');

    const futureCfg = serializeSimulationJson({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      config: { ...cloneConfig(AIR_CATHODE_MFC_PRESET), schemaVersion: '99.0.0' },
    });
    const resCfg = parseImportedManifestConfig(futureCfg, AIR_CATHODE_MFC_PRESET);
    expect(resCfg.ok).toBe(false);
    expect(resCfg.errors.join(' ')).toContain('99.0.0');

    // Direct migrateSimulationConfig must preserve unknown schemaVersion instead of coercing to 0.7.0
    const migrated = migrateSimulationConfig(
      { ...cloneConfig(AIR_CATHODE_MFC_PRESET), schemaVersion: '99.0.0' as SimulationConfig['schemaVersion'] },
      AIR_CATHODE_MFC_PRESET
    );
    expect(migrated.schemaVersion).toBe('99.0.0');
  });

  it('prevents live-workspace fallback leakage in both current-schema and legacy serialization imports', () => {
    // 1. Current v0.7.0 manifest omitting temperatureK / humidity / deriveInternalResistance MUST be rejected
    const incompleteCurrent = JSON.parse(
      serializeSimulationJson({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        config: cloneConfig(AIR_CATHODE_MFC_PRESET),
      })
    ) as { schemaVersion: string; config: Record<string, unknown> };
    delete incompleteCurrent.config.temperatureK;
    delete incompleteCurrent.config.airSideRelativeHumidity;
    delete incompleteCurrent.config.deriveInternalResistance;

    const ws298: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 298.15,
      airSideRelativeHumidity: 0.88,
      airSideOxygenMoleFraction: 0.3,
      deriveInternalResistance: false,
    };
    const ws310: SimulationConfig = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 310.15,
      airSideRelativeHumidity: 0.2,
      airSideOxygenMoleFraction: 0.15,
      deriveInternalResistance: true,
    };

    const rawIncomplete = JSON.stringify(incompleteCurrent);
    const resA = parseImportedManifestConfig(rawIncomplete, ws298);
    const resB = parseImportedManifestConfig(rawIncomplete, ws310);
    expect(resA.ok).toBe(false);
    expect(resB.ok).toBe(false);
    expect(resA.errors).toEqual(resB.errors);
    expect(resA.errors.join(' ')).toContain('temperatureK');
    expect(resA.errors.join(' ')).toContain('airSideRelativeHumidity');
    expect(resA.errors.join(' ')).toContain('deriveInternalResistance');

    // 2. Legacy v0.5.0 manifest omitting airSideRelativeHumidity / airSideOxygenMoleFraction / deriveInternalResistance
    //    must fill deterministically from topology preset, NEVER from live session ws298 vs ws310!
    const legacyPartial = JSON.stringify({
      schemaVersion: '0.5.0',
      config: {
        schemaVersion: '0.5.0',
        topology: 'air-cathode-mfc',
        externalResistanceOhm: 240,
      },
    });
    const legA = parseImportedManifestConfig(legacyPartial, ws298);
    const legB = parseImportedManifestConfig(legacyPartial, ws310);
    expect(legA.ok).toBe(true);
    expect(legB.ok).toBe(true);
    expect(legA.config!.airSideRelativeHumidity).toBeCloseTo(
      AIR_CATHODE_MFC_PRESET.airSideRelativeHumidity,
      12
    );
    expect(legA.config!.airSideRelativeHumidity).toBeCloseTo(
      legB.config!.airSideRelativeHumidity,
      12
    );
    expect(legA.config!.airSideOxygenMoleFraction).toBeCloseTo(
      legB.config!.airSideOxygenMoleFraction,
      12
    );
    expect(legA.config!.deriveInternalResistance).toBe(
      AIR_CATHODE_MFC_PRESET.deriveInternalResistance
    );
    expect(legA.config!.deriveInternalResistance).toBe(legB.config!.deriveInternalResistance);
    expect(legA.config!.temperatureK).toBeCloseTo(legB.config!.temperatureK, 12);
  });

  it('strictly validates untrusted nested overrides, malformed JSON roots, and v0.8 version fields without throwing', () => {
    const badOv = validateUntrustedOverrides(
      [
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 10,
          unit: 123,
          source: null,
          validRange: 42,
          status: 'illustrative',
        },
      ],
      'researchOverrides'
    );
    expect(badOv.valid).toBe(false);
    expect(badOv.errors.join(' ')).toContain('.unit');
    expect(badOv.errors.join(' ')).toContain('.source');
    expect(badOv.errors.join(' ')).toContain('.validRange');

    // Non-string unit inside config.researchOverrides must NEVER throw TypeError
    const badCfgOv = serializeSimulationJson({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      config: {
        ...cloneConfig(AIR_CATHODE_MFC_PRESET),
        researchOverrides: [
          {
            parameterPath: 'cathode.contactResistanceOhm',
            overrideValue: 15,
            unit: 123,
            source: 'test',
            status: 'illustrative',
          },
        ],
      },
    });
    expect(() => parseImportedManifestConfig(badCfgOv, AIR_CATHODE_MFC_PRESET)).not.toThrow();
    expect(parseImportedManifestConfig(badCfgOv, AIR_CATHODE_MFC_PRESET).ok).toBe(false);

    // Malformed roots and geometry shapes return ok: false without throwing
    for (const badRaw of [
      '[]',
      'null',
      '"hello"',
      '42',
      JSON.stringify({ schemaVersion: '0.7.0', config: { ...AIR_CATHODE_MFC_PRESET, geometry: null } }),
      JSON.stringify({ schemaVersion: '0.6.0', config: { schemaVersion: '0.6.0', topology: 'air-cathode-mfc', geometry: [] } }),
    ]) {
      expect(() => parseImportedManifestConfig(badRaw, AIR_CATHODE_MFC_PRESET)).not.toThrow();
      expect(parseImportedManifestConfig(badRaw, AIR_CATHODE_MFC_PRESET).ok).toBe(false);
    }

    // Band 1 parseImportedManifestConfig rejects bogus physics versions on v0.8.0 protocol manifests
    const initCfg = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
    const st = createExperimentInitialState(initCfg, 'fresh');
    const snap = buildSnapshot(st, initCfg, 'experiment');
    const proto = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: initCfg,
      finalConfig: initCfg,
      initialCondition: 'fresh',
      initialState: st,
      durationDays: 7,
      interventions: [],
      latestSnapshot: snap,
      history: [snapshotToHistoryPoint(snap)],
      modelVersion: MODEL_VERSION,
      solverVersion: SOLVER_VERSION,
    });
    const bogusV08 = serializeSimulationJson({
      ...proto,
      modelVersion: 'future-2099',
      solverVersion: 'unknown',
      catalogSchemaVersion: 'unknown',
    });
    const resBogus = parseImportedManifestConfig(bogusV08, AIR_CATHODE_MFC_PRESET);
    expect(resBogus.ok).toBe(false);
    expect(resBogus.errors.join(' ')).toContain('modelVersion');
    expect(resBogus.errors.join(' ')).toContain('solverVersion');
    expect(resBogus.errors.join(' ')).toContain('catalogSchemaVersion');
  });

  it('maintains 100% EN/PL key parity in PROTOCOL_I18N and renders comma decimals in PL / dot decimals in EN in DynamicExperimentSection', () => {
    expect(Object.keys(PROTOCOL_I18N.en).sort()).toEqual(Object.keys(PROTOCOL_I18N.pl).sort());
    for (const key of Object.keys(PROTOCOL_I18N.en) as (keyof typeof PROTOCOL_I18N.en)[]) {
      expect(PROTOCOL_I18N.en[key].trim().length).toBeGreaterThan(0);
      expect(PROTOCOL_I18N.pl[key].trim().length).toBeGreaterThan(0);
    }

    const expCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    expCfg.temperatureK = 301.15; // 28.0 °C
    expCfg.ph = 7.0;
    const liveCfg = cloneConfig(expCfg);
    liveCfg.temperatureK = 305.65; // 32.5 °C
    liveCfg.ph = 7.4;

    const sim = buildMockControllerForRender(liveCfg, expCfg, 3.5 * 86400); // 3d 12.0h

    const htmlPl = renderToStaticMarkup(
      createElement(DynamicExperimentSection, {
        sim,
        t: getDictionary('pl'),
        locale: 'pl',
        sceneSource: 'reference',
        onSceneSourceChange: vi.fn(),
        savedRuns: [],
        onSaveExperimentTrajectory: vi.fn(),
      })
    );
    // PL uses comma decimals for temperature, pH, clock hours, drift %, event day
    expect(htmlPl).toContain('28,0');
    expect(htmlPl).toContain('32,5');
    expect(htmlPl).toContain('7,4');
    expect(htmlPl).toContain('12,0');
    expect(htmlPl).toContain('3,4%');
    expect(htmlPl).toContain('2,5');
    expect(htmlPl).not.toContain('28.0 °C');
    expect(htmlPl).not.toContain('12.0h');

    // EN fallback when `locale` prop is omitted MUST resolve to 'en' (not broken 'pl'!)
    const htmlEnFallback = renderToStaticMarkup(
      createElement(DynamicExperimentSection, {
        sim,
        t: getDictionary('en'),
        sceneSource: 'reference',
        onSceneSourceChange: vi.fn(),
        savedRuns: [],
        onSaveExperimentTrajectory: vi.fn(),
      })
    );
    expect(htmlEnFallback).toContain('28.0');
    expect(htmlEnFallback).toContain('32.5');
    expect(htmlEnFallback).toContain('12.0');
    expect(htmlEnFallback).toContain(PROTOCOL_I18N.en.exportProtocolV08);

    // When workerHealth === 'fatal', mutation controls must be disabled so users cannot dispatch to a dead worker
    const fatalSim: SimulationController = { ...sim, workerHealth: 'fatal', canSaveReference: false };
    const htmlFatal = renderToStaticMarkup(
      createElement(DynamicExperimentSection, {
        sim: fatalSim,
        t: getDictionary('en'),
        locale: 'en',
        sceneSource: 'reference',
        onSceneSourceChange: vi.fn(),
        savedRuns: [],
        onSaveExperimentTrajectory: vi.fn(),
      })
    );
    expect(htmlFatal).toMatch(/disabled=""[^>]*data-testid="drift-apply-intervention"/);
    expect(htmlFatal).toMatch(/disabled=""[^>]*data-testid="drift-restart-live"/);
    expect(htmlFatal).toMatch(/disabled=""[^>]*data-testid="exp-play-pause"/);
    expect(htmlFatal).toMatch(/disabled=""[^>]*data-testid="exp-reset"/);
  });
});
