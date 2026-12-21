import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AIR_CATHODE_MFC_PRESET, DUAL_CHAMBER_HCELL_PRESET } from '../../src/data/presets.ts';
import { DynamicExperimentSection } from '../../src/features/experiment/DynamicExperimentSection.tsx';
import { PROTOCOL_I18N } from '../../src/features/experiment/protocolI18n.ts';
import { dictionaries } from '../../src/i18n/index.ts';
import {
  buildSnapshot,
  cloneConfig,
  createExperimentInitialState,
  snapshotToHistoryPoint,
} from '../../src/simulation/engine.ts';
import {
  assessDurationShorteningImpact,
  buildProtocolManifest,
  MODEL_VERSION,
  PROTOCOL_MANIFEST_SCHEMA_VERSION,
  type ProtocolIntervention,
  pruneInterventionsForDuration,
  replayProtocolDeterministic,
  SOLVER_VERSION,
  stepSimulationWithInterventions,
  validateAndMigrateProtocolManifest,
} from '../../src/simulation/protocolManifest.ts';
import {
  parseImportedManifestConfig,
  serializeSimulationJson,
} from '../../src/simulation/serialization.ts';
import type { WorkerCommand, WorkerMessage } from '../../src/worker/protocol.ts';
import type { SimulationController } from '../../src/worker/useSimulationWorker.ts';

describe('Issue #11 — Reproducible Protocol Manifests (v0.8), Event-Boundary Invariance & ARCH-02/ARCH-04', () => {
  it('round-trips v0.8.0 ExperimentProtocolManifest including Infinity OCV in initialConfig and interventions', () => {
    const initialCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    initialCfg.externalResistanceOhm = 180;
    initialCfg.seed = 99;
    const initState = createExperimentInitialState(initialCfg, 'fresh');

    const interventions: ProtocolIntervention[] = [
      {
        id: 'evt-1',
        timeS: 3 * 86400,
        label: 'Open-circuit diagnostics check',
        changes: [
          {
            key: 'externalResistanceOhm',
            category: 'operating',
            previousValue: 180,
            currentValue: Number.POSITIVE_INFINITY,
          },
        ],
      },
      {
        id: 'evt-2',
        timeS: 5 * 86400,
        label: 'Reconnect at 420 Ω & raise T',
        changes: [
          {
            key: 'externalResistanceOhm',
            category: 'operating',
            previousValue: Number.POSITIVE_INFINITY,
            currentValue: 420,
          },
          {
            key: 'temperatureK',
            category: 'operating',
            previousValue: initialCfg.temperatureK,
            currentValue: 305.15,
          },
        ],
      },
    ];

    const replayed = replayProtocolDeterministic({
      initialConfig: initialCfg,
      initialCondition: 'fresh',
      initialState: initState,
      interventions,
      targetTimeS: 7 * 86400,
      maxTimeS: 14 * 86400,
    });

    const manifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: initialCfg,
      finalConfig: replayed.activeConfig,
      initialCondition: 'fresh',
      initialState: initState,
      durationDays: 14,
      interventions,
      latestSnapshot: replayed.snapshot,
      history: replayed.history,
    });

    expect(manifest.schemaVersion).toBe(PROTOCOL_MANIFEST_SCHEMA_VERSION);
    expect(manifest.units).toBe('SI_canonical');
    expect(manifest.seed).toBe(99);
    expect(manifest.initialConfig.externalResistanceOhm).toBe(180);
    expect(manifest.finalConfig.externalResistanceOhm).toBe(420);
    expect(manifest.finalConfig.temperatureK).toBe(305.15);

    const raw = serializeSimulationJson(manifest, 2);
    expect(raw).toContain('"currentValue": "Infinity"');

    const validated = validateAndMigrateProtocolManifest(raw, DUAL_CHAMBER_HCELL_PRESET);
    expect(validated.ok).toBe(true);
    expect(validated.migratedFrom).toBeNull();
    expect(validated.errors).toEqual([]);
    expect(validated.manifest!.schemaVersion).toBe('0.8.0');
    expect(validated.manifest!.initialConfig.externalResistanceOhm).toBe(180);
    expect(validated.manifest!.interventions[0].changes[0].currentValue).toBe(
      Number.POSITIVE_INFINITY
    );
    expect(validated.manifest!.interventions[1].changes[0].previousValue).toBe(
      Number.POSITIVE_INFINITY
    );
    expect(validated.manifest!.initialState.codKgPerM3).toBeCloseTo(initState.codKgPerM3, 12);

    // Also accepted seamlessly by Band 1 parseImportedManifestConfig (reads initialConfig!)
    const band1Import = parseImportedManifestConfig(raw, DUAL_CHAMBER_HCELL_PRESET);
    expect(band1Import.ok).toBe(true);
    expect(band1Import.config!.externalResistanceOhm).toBe(180);
  });

  it('migrates legacy v0.2.0 through v0.7.0 manifests cleanly to v0.8.0 and reconstructs initialConfig', () => {
    for (const legacyVer of ['0.2.0', '0.3.0', '0.4.0', '0.5.0', '0.6.0', '0.7.0'] as const) {
      const configPayload =
        legacyVer === '0.7.0'
          ? {
              ...cloneConfig(AIR_CATHODE_MFC_PRESET),
              externalResistanceOhm: 450,
              anodeAreaM2: 0.0028,
              cathodeAreaM2: 0.0028,
            }
          : {
              schemaVersion: legacyVer,
              topology: 'air-cathode-mfc',
              externalResistanceOhm: 450,
              ...(legacyVer === '0.2.0' || legacyVer === '0.3.0'
                ? { electrodeAreaM2: 0.0028 }
                : { anodeAreaM2: 0.0028, cathodeAreaM2: 0.0028 }),
            };
      const legacyPayload = serializeSimulationJson({
        schemaVersion: legacyVer,
        kind: 'experiment',
        initialCondition: 'partial',
        durationDays: 30,
        config: configPayload,
        events: [
          {
            id: 'legacy-evt-1',
            timeS: 4 * 86400,
            changes: [
              {
                key: 'externalResistanceOhm',
                category: 'operating',
                previousValue: 150,
                currentValue: 450,
              },
            ],
          },
        ],
      });

      const migrated = validateAndMigrateProtocolManifest(legacyPayload, AIR_CATHODE_MFC_PRESET);
      expect(migrated.ok, `v${legacyVer} failed: ${migrated.errors.join('; ')}`).toBe(true);
      expect(migrated.migratedFrom).toBe(legacyVer);
      expect(migrated.manifest!.schemaVersion).toBe('0.8.0');
      expect(migrated.manifest!.initialCondition).toBe('partial');
      expect(migrated.manifest!.initialConfig.anodeAreaM2).toBeCloseTo(0.0028, 12);
      // Pre-intervention initialConfig reconstructed from earliest intervention previousValue
      expect(migrated.manifest!.initialConfig.externalResistanceOhm).toBe(150);
      expect(migrated.manifest!.finalConfig.externalResistanceOhm).toBe(450);
    }
  });

  it('strictly rejects malformed JSON, negative/unsorted/out-of-duration/structural interventions, and corrupted states', () => {
    const baseInit = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseState = createExperimentInitialState(baseInit, 'fresh');
    const baseSnap = buildSnapshot(baseState, baseInit, 'experiment');

    const wrap = (overrides: Record<string, unknown>) =>
      serializeSimulationJson({
        schemaVersion: PROTOCOL_MANIFEST_SCHEMA_VERSION,
        modelVersion: MODEL_VERSION,
        solverVersion: SOLVER_VERSION,
        catalogSchemaVersion: '1.0.0',
        units: 'SI_canonical',
        seed: 42,
        kind: 'experiment_protocol',
        exportedAt: new Date().toISOString(),
        initialConfig: baseInit,
        initialCondition: 'fresh',
        initialState: baseState,
        durationDays: 14,
        interventions: [],
        finalConfig: baseInit,
        latestSnapshot: baseSnap,
        history: [snapshotToHistoryPoint(baseSnap)],
        ...overrides,
      });

    // 1. Malformed JSON
    expect(validateAndMigrateProtocolManifest('{ broken', baseInit).ok).toBe(false);

    // 2. Negative intervention timestamp
    const negRes = validateAndMigrateProtocolManifest(
      wrap({
        interventions: [
          {
            id: 'e1',
            timeS: -100,
            changes: [{ key: 'externalResistanceOhm', category: 'operating', previousValue: 150, currentValue: 300 }],
          },
        ],
      }),
      baseInit
    );
    expect(negRes.ok).toBe(false);
    expect(negRes.errors.join(' ')).toContain('negative');

    // 3. Structural mid-run intervention rejected
    const structRes = validateAndMigrateProtocolManifest(
      wrap({
        interventions: [
          {
            id: 'e1',
            timeS: 86400,
            changes: [
              {
                key: 'anodeMaterialId',
                category: 'structural',
                previousValue: 'carbon-cloth',
                currentValue: 'graphite-brush',
              },
            ],
          },
        ],
      }),
      baseInit
    );
    expect(structRes.ok).toBe(false);
    expect(structRes.errors.join(' ')).toContain('structural');

    // 4. Unsorted interventions rejected
    const unsortedRes = validateAndMigrateProtocolManifest(
      wrap({
        interventions: [
          {
            id: 'e1',
            timeS: 5 * 86400,
            changes: [{ key: 'ph', category: 'operating', previousValue: 7.0, currentValue: 6.5 }],
          },
          {
            id: 'e2',
            timeS: 2 * 86400,
            changes: [{ key: 'ph', category: 'operating', previousValue: 6.5, currentValue: 7.2 }],
          },
        ],
      }),
      baseInit
    );
    expect(unsortedRes.ok).toBe(false);
    expect(unsortedRes.errors.join(' ')).toContain('monotonically');

    // 5. Intervention past protocol duration rejected
    const pastEndRes = validateAndMigrateProtocolManifest(
      wrap({
        interventions: [
          {
            id: 'e1',
            timeS: 20 * 86400, // > 14 days
            changes: [{ key: 'ph', category: 'operating', previousValue: 7.0, currentValue: 6.8 }],
          },
        ],
      }),
      baseInit
    );
    expect(pastEndRes.ok).toBe(false);
    expect(pastEndRes.errors.join(' ')).toContain('exceeds protocol duration');

    // 6. Negative initialState COD rejected
    const badStateRes = validateAndMigrateProtocolManifest(
      wrap({
        initialState: { ...baseState, codKgPerM3: -0.5 },
      }),
      baseInit
    );
    expect(badStateRes.ok).toBe(false);
    expect(badStateRes.errors.join(' ')).toContain('codKgPerM3');
  });

  it('maintains < 1e-5 playback speed invariance (1x..43200x) and exact seek agreement across intervention boundaries', () => {
    const initCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    initCfg.externalResistanceOhm = 150;
    const initState = createExperimentInitialState(initCfg, 'fresh');

    const interventions: ProtocolIntervention[] = [
      {
        id: 'evt-r',
        timeS: 3 * 86400 + 1234, // non-aligned event boundary to stress-test exact splitting!
        changes: [
          {
            key: 'externalResistanceOhm',
            category: 'operating',
            previousValue: 150,
            currentValue: 620,
          },
        ],
      },
      {
        id: 'evt-ph',
        timeS: 6 * 86400 + 5678,
        changes: [
          {
            key: 'ph',
            category: 'operating',
            previousValue: 7.0,
            currentValue: 6.4,
          },
        ],
      },
    ];

    const targetT = 10 * 86400;

    // Reference: deterministic seek replay
    const seekResult = replayProtocolDeterministic({
      initialConfig: initCfg,
      initialCondition: 'fresh',
      initialState: initState,
      interventions,
      targetTimeS: targetT,
      maxTimeS: 30 * 86400,
    });

    // Simulate at multiple playback speeds: 1h/s (360s/tick), 6h/s (2160s/tick), 30d/60s (4320s/tick), and single giant chunk
    const tickSizesS = [360, 2160, 4320, targetT];
    for (const dtTick of tickSizesS) {
      let st = { ...initState };
      let activeCfg = cloneConfig(initCfg);
      while (st.timeS < targetT - 1e-9) {
        const step = Math.min(dtTick, targetT - st.timeS);
        const res = stepSimulationWithInterventions({
          state: st,
          initialConfig: initCfg,
          interventions,
          dtSeconds: step,
          maxTimeS: targetT,
        });
        st = res.state;
        activeCfg = res.activeConfig;
      }
      const snap = buildSnapshot(st, activeCfg, 'experiment');

      expect(activeCfg.externalResistanceOhm).toBe(620);
      expect(activeCfg.ph).toBeCloseTo(6.4, 12);
      expect(Math.abs(snap.massBalanceResidualKg)).toBeLessThan(1e-12);

      const relErr = (a: number, b: number) =>
        Math.abs(a - b) / Math.max(1e-12, Math.abs(b));

      expect(relErr(snap.outputs.voltageV, seekResult.snapshot.outputs.voltageV)).toBeLessThan(1e-5);
      expect(relErr(snap.outputs.powerW, seekResult.snapshot.outputs.powerW)).toBeLessThan(1e-5);
      expect(relErr(snap.state.codKgPerM3, seekResult.state.codKgPerM3)).toBeLessThan(1e-5);
      expect(
        relErr(
          snap.state.attachedActiveBiofilmKgPerM2,
          seekResult.state.attachedActiveBiofilmKgPerM2
        )
      ).toBeLessThan(1e-5);
      expect(relErr(snap.state.cumulativeEnergyJ, seekResult.state.cumulativeEnergyJ)).toBeLessThan(
        1e-5
      );
    }
  });

  it('preserves future scheduled interventions on backward seek (ARCH-04), distinguishes Replay vs Reset, loads protocol manifests without mutating Band 1, and uses self-scheduling setTimeout (ARCH-02)', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    try {
      const posted: WorkerMessage[] = [];
      const mockSelf: {
        onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
        postMessage: (msg: WorkerMessage) => void;
      } = {
        onmessage: null,
        postMessage: (msg) => posted.push(msg),
      };
      vi.stubGlobal('self', mockSelf);
      await import('../../src/worker/simulation.worker.ts');

      const dispatch = (cmd: WorkerCommand) => {
        mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
      };
      const lastExp = () => {
        for (let i = posted.length - 1; i >= 0; i--) {
          const m = posted[i];
          if (m.type === 'experimentSnapshot') return m.experiment;
        }
        return undefined;
      };
      const lastRef = () => {
        for (let i = posted.length - 1; i >= 0; i--) {
          const m = posted[i];
          if (m.type === 'referenceResult') return m.reference;
        }
        return undefined;
      };

      dispatch({
        type: 'init',
        config: AIR_CATHODE_MFC_PRESET,
        initialCondition: 'fresh',
        durationDays: 30,
        requestId: 1,
      });

      // 1. Seek to Day 5 and record an operating intervention (150 Ω -> 520 Ω)
      dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 2 });
      dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 520 }, requestId: 3 });
      dispatch({ type: 'expApplyIntervention', label: 'Load step at Day 5', requestId: 4 });
      const atDay5 = lastExp()!;
      expect(atDay5.events.length).toBe(1);
      expect(atDay5.appliedEventCount).toBe(1);
      expect(atDay5.config.externalResistanceOhm).toBe(520);
      expect(atDay5.initialConfig.externalResistanceOhm).toBe(150);

      // 2. ARCH-04: Seek backward to Day 2 -> Day 5 event MUST stay preserved (immutable schedule!),
      //    while active config reverts to initial 150 Ω and appliedEventCount === 0!
      dispatch({ type: 'expSeek', targetTimeS: 2 * 86400, requestId: 5 });
      const atDay2 = lastExp()!;
      expect(atDay2.events.length).toBe(1);
      expect(atDay2.appliedEventCount).toBe(0);
      expect(atDay2.config.externalResistanceOhm).toBe(150);

      // 3. Step forward 5 days (Day 2 -> Day 7) -> Day 5 event MUST re-trigger automatically at exact Day 5!
      dispatch({ type: 'expStep', dtSeconds: 5 * 86400, requestId: 6 });
      const atDay7Stepped = lastExp()!;
      expect(atDay7Stepped.config.externalResistanceOhm).toBe(520);
      expect(atDay7Stepped.appliedEventCount).toBe(1);

      // Compare stepped Day 7 vs direct expSeek(7d)
      dispatch({ type: 'expSeek', targetTimeS: 7 * 86400, requestId: 7 });
      const atDay7Seek = lastExp()!;
      expect(
        Math.abs(atDay7Stepped.snapshot.outputs.voltageV - atDay7Seek.snapshot.outputs.voltageV)
      ).toBeLessThan(1e-5);

      // 4. expReplayProtocol restarts at t=0 keeping initialConfig & scheduled Day 5 intervention intact
      dispatch({ type: 'expReplayProtocol', autoPlay: false, requestId: 8 });
      const replayed0 = lastExp()!;
      expect(replayed0.snapshot.state.timeS).toBe(0);
      expect(replayed0.config.externalResistanceOhm).toBe(150);
      expect(replayed0.events.length).toBe(1);
      expect(replayed0.appliedEventCount).toBe(0);

      // 5. ARCH-02: Verify self-scheduling setTimeout loop advances & stops cleanly on pause
      dispatch({ type: 'expPlay', requestId: 9 });
      expect(lastExp()!.running).toBe(true);
      vi.advanceTimersByTime(350); // 3 ticks
      expect(lastExp()!.snapshot.state.timeS).toBeGreaterThan(0);
      dispatch({ type: 'expPause', requestId: 10 });
      const pausedT = lastExp()!.snapshot.state.timeS;
      vi.advanceTimersByTime(500);
      expect(lastExp()!.snapshot.state.timeS).toBe(pausedT);

      // 6. expReset({ syncFromLive: false }) clears interventions while keeping frozen initialConfig (150 Ω)
      dispatch({ type: 'expReset', syncFromLive: false, requestId: 11 });
      const resetSame = lastExp()!;
      expect(resetSame.snapshot.state.timeS).toBe(0);
      expect(resetSame.config.externalResistanceOhm).toBe(150);
      expect(resetSame.events.length).toBe(0);

      // 7. expLoadProtocolManifest loads a H-Cell protocol into Band 2 WITHOUT mutating Band 1 liveConfig!
      const hcellProtoCfg = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
      hcellProtoCfg.externalResistanceOhm = 310;
      const hcellInitState = createExperimentInitialState(hcellProtoCfg, 'mature');
      const hcellSnap = buildSnapshot(hcellInitState, hcellProtoCfg, 'experiment');
      const hcellManifest = buildProtocolManifest({
        kind: 'experiment_protocol',
        initialConfig: hcellProtoCfg,
        finalConfig: hcellProtoCfg,
        initialCondition: 'mature',
        initialState: hcellInitState,
        durationDays: 14,
        interventions: [
          {
            id: 'h-evt-1',
            timeS: 4 * 86400,
            changes: [
              {
                key: 'externalResistanceOhm',
                category: 'operating',
                previousValue: 310,
                currentValue: 800,
              },
            ],
          },
        ],
        latestSnapshot: hcellSnap,
        history: [snapshotToHistoryPoint(hcellSnap)],
      });

      posted.length = 0;
      dispatch({
        type: 'expLoadProtocolManifest',
        manifest: hcellManifest,
        replayToEnd: false,
        autoPlay: false,
        requestId: 12,
      });
      // Band 1 must NOT be emitted or mutated!
      expect(lastRef()).toBeUndefined();
      const loadedExp = lastExp()!;
      expect(loadedExp.config.topology).toBe('dual-chamber-hcell');
      expect(loadedExp.config.externalResistanceOhm).toBe(310);
      expect(loadedExp.initialCondition).toBe('mature');
      expect(loadedExp.durationDays).toBe(14);
      expect(loadedExp.events.length).toBe(1);

      // Confirm Band 1 liveConfig is still Air-Cathode MFC at 520 Ω
      dispatch({ type: 'refreshReferenceAnalytics', requestId: 13 });
      const liveRef = lastRef()!;
      expect(liveRef.config.topology).toBe('air-cathode-mfc');
      expect(liveRef.config.externalResistanceOhm).toBe(520);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Issue #38 Repro 1: rejects bogus/future/non-equivalent modelVersion, solverVersion, and catalogSchemaVersion without silent relabeling', () => {
    const baseInit = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseState = createExperimentInitialState(baseInit, 'fresh');
    const baseSnap = buildSnapshot(baseState, baseInit, 'experiment');
    const validManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: baseInit,
      finalConfig: baseInit,
      initialCondition: 'fresh',
      initialState: baseState,
      durationDays: 7,
      interventions: [],
      latestSnapshot: baseSnap,
      history: [snapshotToHistoryPoint(baseSnap)],
    });

    // Exact Issue #38 runtime confirmation Repro #1
    const allBogusRaw = serializeSimulationJson({
      ...validManifest,
      modelVersion: 'future-2099',
      solverVersion: 'unknown',
      catalogSchemaVersion: 'unknown',
    });
    const allBogusRes = validateAndMigrateProtocolManifest(allBogusRaw, baseInit);
    expect(allBogusRes.ok).toBe(false);
    expect(allBogusRes.manifest).toBeUndefined();
    expect(allBogusRes.sourceVersions?.modelVersion).toBe('future-2099');
    expect(allBogusRes.sourceVersions?.solverVersion).toBe('unknown');
    expect(allBogusRes.sourceVersions?.catalogSchemaVersion).toBe('unknown');
    expect(allBogusRes.errors.join(' ')).toContain('modelVersion');
    expect(allBogusRes.errors.join(' ')).toContain('solverVersion');
    expect(allBogusRes.errors.join(' ')).toContain('catalogSchemaVersion');

    // Non-equivalent older physics version in current v0.8.0 schema must also be rejected
    const olderPhysicsRes = validateAndMigrateProtocolManifest(
      serializeSimulationJson({ ...validManifest, modelVersion: 'mfc-lab-model-0.8.0' }),
      baseInit
    );
    expect(olderPhysicsRes.ok).toBe(false);
    expect(olderPhysicsRes.errors.join(' ')).toContain('modelVersion');

    // Individual missing/future versions rejected
    for (const patch of [
      { modelVersion: undefined },
      { solverVersion: 'rk4-future-9.0.0' },
      { catalogSchemaVersion: '2.0.0' },
      { schemaVersion: '99.0.0' },
    ]) {
      const res = validateAndMigrateProtocolManifest(
        serializeSimulationJson({ ...validManifest, ...patch }),
        baseInit
      );
      expect(res.ok).toBe(false);
    }
  });

  it('Issue #38 Repro 2: never inherits live-workspace fallback values in current v0.8.0 or legacy manifests', () => {
    const baseInit = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseState = createExperimentInitialState(baseInit, 'fresh');
    const baseSnap = buildSnapshot(baseState, baseInit, 'experiment');
    const validManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: baseInit,
      finalConfig: baseInit,
      initialCondition: 'fresh',
      initialState: baseState,
      durationDays: 7,
      interventions: [],
      latestSnapshot: baseSnap,
      history: [snapshotToHistoryPoint(baseSnap)],
    });

    const missingTempObj = JSON.parse(serializeSimulationJson(validManifest)) as Record<
      string,
      unknown
    >;
    delete (missingTempObj.initialConfig as Record<string, unknown>).temperatureK;
    const missingTempRaw = JSON.stringify(missingTempObj);

    const workspace298 = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 298.15 };
    const workspace310 = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), temperatureK: 310.15 };

    const res298 = validateAndMigrateProtocolManifest(missingTempRaw, workspace298);
    const res310 = validateAndMigrateProtocolManifest(missingTempRaw, workspace310);
    expect(res298.ok).toBe(false);
    expect(res310.ok).toBe(false);
    expect(res298.errors).toEqual(res310.errors);
    expect(res298.errors.join(' ')).toContain('initialConfig.temperatureK');

    // Legacy v0.6.0 manifest omitting temperatureK / humidity / deriveInternalResistance
    // must produce identical deterministic preset defaults under two different live workspaces!
    const legacyIncomplete = JSON.stringify({
      schemaVersion: '0.6.0',
      kind: 'experiment',
      initialCondition: 'fresh',
      durationDays: 14,
      config: {
        schemaVersion: '0.6.0',
        topology: 'air-cathode-mfc',
        externalResistanceOhm: 220,
      },
    });
    const customWsA = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 290.15,
      airSideRelativeHumidity: 0.92,
      airSideOxygenMoleFraction: 0.35,
      deriveInternalResistance: false,
    };
    const customWsB = {
      ...cloneConfig(AIR_CATHODE_MFC_PRESET),
      temperatureK: 315.15,
      airSideRelativeHumidity: 0.15,
      airSideOxygenMoleFraction: 0.12,
      deriveInternalResistance: true,
    };
    const legA = validateAndMigrateProtocolManifest(legacyIncomplete, customWsA);
    const legB = validateAndMigrateProtocolManifest(legacyIncomplete, customWsB);
    expect(legA.ok).toBe(true);
    expect(legB.ok).toBe(true);
    expect(legA.manifest!.initialConfig.temperatureK).toBeCloseTo(
      AIR_CATHODE_MFC_PRESET.temperatureK,
      12
    );
    expect(legA.manifest!.initialConfig.temperatureK).toBeCloseTo(
      legB.manifest!.initialConfig.temperatureK,
      12
    );
    expect(legA.manifest!.initialConfig.airSideRelativeHumidity).toBeCloseTo(
      legB.manifest!.initialConfig.airSideRelativeHumidity,
      12
    );
    expect(legA.manifest!.initialConfig.deriveInternalResistance).toBe(
      legB.manifest!.initialConfig.deriveInternalResistance
    );
    expect(legA.migrationNotes.join(' ')).toContain('deterministic topology preset defaults');
  });

  it('Issue #38 Repro 3 & 4: returns structured errors without throwing TypeError on malformed overrides, latestSnapshot, history, stabilization, and NaN tolerances', () => {
    const baseInit = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const baseState = createExperimentInitialState(baseInit, 'fresh');
    const baseSnap = buildSnapshot(baseState, baseInit, 'experiment');
    const validManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: baseInit,
      finalConfig: baseInit,
      initialCondition: 'fresh',
      initialState: baseState,
      durationDays: 7,
      interventions: [],
      latestSnapshot: baseSnap,
      history: [snapshotToHistoryPoint(baseSnap)],
    });

    // Repro #3: non-string override unit / source / non-iterable validRange (both top-level and inside initialConfig)
    const badUnitTop = serializeSimulationJson({
      ...validManifest,
      parameterOverrides: [
        {
          parameterPath: 'cathode.contactResistanceOhm',
          overrideValue: 12,
          unit: 123,
          source: 'test',
          status: 'illustrative',
        },
      ],
    });
    expect(() => validateAndMigrateProtocolManifest(badUnitTop, baseInit)).not.toThrow();
    const resBadUnitTop = validateAndMigrateProtocolManifest(badUnitTop, baseInit);
    expect(resBadUnitTop.ok).toBe(false);
    expect(resBadUnitTop.errors.join(' ')).toContain('.unit');

    const badOverrideNested = serializeSimulationJson({
      ...validManifest,
      initialConfig: {
        ...validManifest.initialConfig,
        researchOverrides: [
          {
            parameterPath: 'cathode.contactResistanceOhm',
            overrideValue: 12,
            unit: 'Ω',
            source: 456,
            validRange: 42,
            status: 'illustrative',
          },
        ],
      },
    });
    expect(() => validateAndMigrateProtocolManifest(badOverrideNested, baseInit)).not.toThrow();
    const resBadNested = validateAndMigrateProtocolManifest(badOverrideNested, baseInit);
    expect(resBadNested.ok).toBe(false);
    expect(resBadNested.errors.join(' ')).toContain('.source');
    expect(resBadNested.errors.join(' ')).toContain('.validRange');

    // Repro #4: latestSnapshot: {}, history: [] must NOT throw TypeError reading 'timeS'
    const emptySnapRaw = serializeSimulationJson({
      ...validManifest,
      latestSnapshot: {},
      history: [],
    });
    expect(() => validateAndMigrateProtocolManifest(emptySnapRaw, baseInit)).not.toThrow();
    const resEmptySnap = validateAndMigrateProtocolManifest(emptySnapRaw, baseInit);
    expect(resEmptySnap.ok).toBe(false);
    expect(resEmptySnap.errors.join(' ')).toContain('latestSnapshot');

    // Malformed history items, stabilization, tolerances, and nested samplingPolicy fields
    const malformedNestedCases = [
      { history: [{}] },
      { history: 'not-an-array' },
      { stabilization: { status: 'bogus', windowHours: -1 } },
      { tolerances: { maxSubstepS: 'bad', l2MaxSubstepS: 100, closureTolV: 1e-6 } },
      { samplingPolicy: { maxHistoryPoints: 'infinite' } },
      { samplingPolicy: { maxHistoryPoints: 200, seekSamplesPerDay: -5 } },
      { samplingPolicy: { maxHistoryPoints: 200, seekSamplesPerDay: 'bad' } },
      { samplingPolicy: { maxHistoryPoints: 200, seekMinSamples: 100, seekMaxSamples: 20 } },
      { samplingPolicy: { maxHistoryPoints: 200, tickIntervalMs: 5 } },
      { warnings: [123] },
    ];
    for (const patch of malformedNestedCases) {
      const raw = serializeSimulationJson({ ...validManifest, ...patch });
      expect(() => validateAndMigrateProtocolManifest(raw, baseInit)).not.toThrow();
      expect(validateAndMigrateProtocolManifest(raw, baseInit).ok).toBe(false);
    }

    // Current-schema v0.7.0 config wrapped in a v0.7.0 or schemaless manifest MUST NOT silently backfill missing fields!
    const incompleteV07Cfg = JSON.parse(serializeSimulationJson(baseInit)) as Record<string, unknown>;
    delete incompleteV07Cfg.temperatureK;
    for (const wrapper of [
      { schemaVersion: '0.7.0', kind: 'experiment', config: incompleteV07Cfg },
      { kind: 'experiment', config: incompleteV07Cfg },
    ]) {
      const res = validateAndMigrateProtocolManifest(JSON.stringify(wrapper), baseInit);
      expect(res.ok).toBe(false);
      expect(res.errors.join(' ')).toContain('temperatureK');
    }
  });

  it('Issue #38 worker guard: simulation.worker.ts rejects expLoadProtocolManifest with bogus model/solver/catalog versions without disturbing active run', async () => {
    vi.resetModules();
    const posted: WorkerMessage[] = [];
    const mockSelf: {
      onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
      postMessage: (msg: WorkerMessage) => void;
    } = {
      onmessage: null,
      postMessage: (msg) => posted.push(msg),
    };
    vi.stubGlobal('self', mockSelf);
    await import('../../src/worker/simulation.worker.ts');

    const dispatch = (cmd: WorkerCommand) => {
      mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
    };

    dispatch({ type: 'init', config: AIR_CATHODE_MFC_PRESET, requestId: 1 });
    dispatch({ type: 'expSeek', targetTimeS: 4 * 86400, requestId: 2 });
    const activeBefore = [...posted].reverse().find((m) => m.type === 'experimentSnapshot');
    expect(activeBefore?.type).toBe('experimentSnapshot');

    const initCfg = cloneConfig(DUAL_CHAMBER_HCELL_PRESET);
    const initState = createExperimentInitialState(initCfg, 'fresh');
    const snap = buildSnapshot(initState, initCfg, 'experiment');
    const validManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: initCfg,
      finalConfig: initCfg,
      initialCondition: 'fresh',
      initialState: initState,
      durationDays: 14,
      interventions: [],
      latestSnapshot: snap,
      history: [snapshotToHistoryPoint(snap)],
    });

    posted.length = 0;
    dispatch({
      type: 'expLoadProtocolManifest',
      manifest: { ...validManifest, modelVersion: 'future-2099' },
      requestId: 3,
    });
    expect(posted.find((m) => m.type === 'error')?.message).toContain('modelVersion');
    expect(posted.find((m) => m.type === 'experimentSnapshot')).toBeUndefined();

    // Active experiment remained intact at Day 4 Air-Cathode
    posted.length = 0;
    dispatch({ type: 'expStep', dtSeconds: 3600, requestId: 4 });
    const afterStep = posted.find((m) => m.type === 'experimentSnapshot');
    expect(afterStep?.type).toBe('experimentSnapshot');
    if (afterStep?.type === 'experimentSnapshot') {
      expect(afterStep.experiment.config.topology).toBe('air-cathode-mfc');
      expect(afterStep.experiment.snapshot.state.timeS).toBeCloseTo(4 * 86400 + 3600, 6);
    }
  });

  it('Issue #54: shortening 30d -> 7d after Day 8 intervention obeys explicit policy and ALWAYS emits a validatable manifest', async () => {
    vi.resetModules();
    const posted: WorkerMessage[] = [];
    const mockSelf: {
      onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
      postMessage: (msg: WorkerMessage) => void;
    } = {
      onmessage: null,
      postMessage: (msg) => posted.push(msg),
    };
    vi.stubGlobal('self', mockSelf);
    await import('../../src/worker/simulation.worker.ts');

    const dispatch = (cmd: WorkerCommand) => {
      mockSelf.onmessage?.({ data: cmd } as MessageEvent<WorkerCommand>);
    };
    const lastExp = () => {
      for (let i = posted.length - 1; i >= 0; i--) {
        const m = posted[i];
        if (m.type === 'experimentSnapshot') return m.experiment;
      }
      return undefined;
    };
    const lastErr = () => {
      for (let i = posted.length - 1; i >= 0; i--) {
        const m = posted[i];
        if (m.type === 'error') return m.message;
      }
      return undefined;
    };

    // Exact Issue #54 repro: start 30d experiment (initial R=150 Ω), seek Day 8, change R to 360 Ω, apply intervention
    dispatch({
      type: 'init',
      config: AIR_CATHODE_MFC_PRESET,
      initialCondition: 'fresh',
      durationDays: 30,
      requestId: 1,
    });
    dispatch({ type: 'expSeek', targetTimeS: 8 * 86400, requestId: 2 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 360 }, requestId: 3 });
    dispatch({ type: 'expApplyIntervention', label: 'Day 8 step to 360', requestId: 4 });
    const atDay8 = lastExp()!;
    expect(atDay8.durationDays).toBe(30);
    expect(atDay8.events.length).toBe(1);
    expect(atDay8.events[0].timeS).toBeCloseTo(8 * 86400, 6);
    expect(atDay8.config.externalResistanceOhm).toBe(360);
    expect(atDay8.initialConfig.externalResistanceOhm).toBe(150);

    // Pure helper verifies impact assessment before worker action
    const impact7 = assessDurationShorteningImpact(atDay8.events, 7);
    expect(impact7.requiresConfirmation).toBe(true);
    expect(impact7.affectedInterventions.length).toBe(1);
    expect(impact7.retainedInterventions.length).toBe(0);
    expect(impact7.latestAffectedTimeS).toBeCloseTo(8 * 86400, 6);
    expect(pruneInterventionsForDuration(atDay8.events, 7)).toEqual([]);

    // 1. Default unconfirmed expSetDuration(7d) MUST reject without creating invalid {t:7, events:[8]} state
    posted.length = 0;
    dispatch({ type: 'expSetDuration', durationDays: 7, requestId: 5 });
    expect(lastExp()).toBeUndefined();
    expect(lastErr()).toContain('Cannot shorten experiment duration to 7d');
    expect(lastErr()).toContain('1 logged intervention');

    // Confirm worker state remained completely untouched (30d, Day 8, 360 Ω)
    posted.length = 0;
    dispatch({ type: 'expPause', requestId: 6 });
    const unchanged = lastExp()!;
    expect(unchanged.durationDays).toBe(30);
    expect(unchanged.events.length).toBe(1);
    expect(unchanged.config.externalResistanceOhm).toBe(360);

    // 2. Explicitly confirmed prune policy shortens to 7d, prunes Day 8 event, replays deterministically to Day 7 at 150 Ω
    posted.length = 0;
    dispatch({
      type: 'expSetDuration',
      durationDays: 7,
      futureInterventionsPolicy: 'prune_future_interventions',
      requestId: 7,
    });
    expect(lastErr()).toBeUndefined();
    const shortened = lastExp()!;
    expect(shortened.durationDays).toBe(7);
    expect(shortened.snapshot.state.timeS).toBeCloseTo(7 * 86400, 6);
    expect(shortened.events.length).toBe(0);
    expect(shortened.initialConfig.externalResistanceOhm).toBe(150);
    expect(shortened.config.externalResistanceOhm).toBe(150);
    expect(shortened.runState).toBe('completed');

    // Exported own manifest MUST pass validateAndMigrateProtocolManifest cleanly!
    const shortenedManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: shortened.initialConfig,
      finalConfig: shortened.config,
      initialCondition: shortened.initialCondition,
      initialState: shortened.initialState,
      durationDays: shortened.durationDays,
      interventions: shortened.events,
      latestSnapshot: shortened.snapshot,
      stabilization: shortened.stabilization,
      history: shortened.history,
    });
    const validatedShort = validateAndMigrateProtocolManifest(
      serializeSimulationJson(shortenedManifest, 2),
      AIR_CATHODE_MFC_PRESET
    );
    expect(validatedShort.ok).toBe(true);
    expect(validatedShort.errors).toEqual([]);
    expect(validatedShort.manifest!.durationDays).toBe(7);
    expect(validatedShort.manifest!.interventions).toEqual([]);

    // 3. Mixed case: Day 3 intervention (150 -> 280 Ω) + Day 8 intervention (280 -> 360 Ω) -> confirm shorten to 7d
    dispatch({
      type: 'init',
      config: AIR_CATHODE_MFC_PRESET,
      initialCondition: 'fresh',
      durationDays: 30,
      requestId: 10,
    });
    dispatch({ type: 'expSeek', targetTimeS: 3 * 86400, requestId: 11 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 280 }, requestId: 12 });
    dispatch({ type: 'expApplyIntervention', label: 'Day 3 step', requestId: 13 });
    dispatch({ type: 'expSeek', targetTimeS: 8 * 86400, requestId: 14 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 360 }, requestId: 15 });
    dispatch({ type: 'expApplyIntervention', label: 'Day 8 step', requestId: 16 });
    dispatch({ type: 'expSeek', targetTimeS: 10 * 86400, requestId: 17 });

    posted.length = 0;
    dispatch({
      type: 'expSetDuration',
      durationDays: 7,
      futureInterventionsPolicy: 'prune_future_interventions',
      requestId: 18,
    });
    const mixedShort = lastExp()!;
    expect(mixedShort.durationDays).toBe(7);
    expect(mixedShort.snapshot.state.timeS).toBeCloseTo(7 * 86400, 6);
    expect(mixedShort.events.length).toBe(1);
    expect(mixedShort.events[0].timeS).toBeCloseTo(3 * 86400, 6);
    expect(mixedShort.config.externalResistanceOhm).toBe(280);
    expect(mixedShort.initialConfig.externalResistanceOhm).toBe(150);

    const mixedManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: mixedShort.initialConfig,
      finalConfig: mixedShort.config,
      initialCondition: mixedShort.initialCondition,
      initialState: mixedShort.initialState,
      durationDays: mixedShort.durationDays,
      interventions: mixedShort.events,
      latestSnapshot: mixedShort.snapshot,
      stabilization: mixedShort.stabilization,
      history: mixedShort.history,
    });
    const validatedMixed = validateAndMigrateProtocolManifest(
      serializeSimulationJson(mixedManifest, 2),
      AIR_CATHODE_MFC_PRESET
    );
    expect(validatedMixed.ok).toBe(true);
    expect(validatedMixed.manifest!.interventions.length).toBe(1);
    expect(validatedMixed.manifest!.finalConfig.externalResistanceOhm).toBe(280);

    // 4. Scrubbed backward (at Day 5) with future Day 8 event -> confirm shorten to 7d keeps t=5d and prunes Day 8
    dispatch({
      type: 'init',
      config: AIR_CATHODE_MFC_PRESET,
      initialCondition: 'fresh',
      durationDays: 30,
      requestId: 20,
    });
    dispatch({ type: 'expSeek', targetTimeS: 8 * 86400, requestId: 21 });
    dispatch({ type: 'updateLiveConfig', patch: { externalResistanceOhm: 360 }, requestId: 22 });
    dispatch({ type: 'expApplyIntervention', requestId: 23 });
    dispatch({ type: 'expSeek', targetTimeS: 5 * 86400, requestId: 24 });

    posted.length = 0;
    dispatch({
      type: 'expSetDuration',
      durationDays: 7,
      futureInterventionsPolicy: 'prune_future_interventions',
      requestId: 25,
    });
    const scrubbedShort = lastExp()!;
    expect(scrubbedShort.durationDays).toBe(7);
    expect(scrubbedShort.snapshot.state.timeS).toBeCloseTo(5 * 86400, 6);
    expect(scrubbedShort.events.length).toBe(0);
    expect(scrubbedShort.config.externalResistanceOhm).toBe(150);

    const scrubbedManifest = buildProtocolManifest({
      kind: 'experiment_protocol',
      initialConfig: scrubbedShort.initialConfig,
      finalConfig: scrubbedShort.config,
      initialCondition: scrubbedShort.initialCondition,
      initialState: scrubbedShort.initialState,
      durationDays: scrubbedShort.durationDays,
      interventions: scrubbedShort.events,
      latestSnapshot: scrubbedShort.snapshot,
      stabilization: scrubbedShort.stabilization,
      history: scrubbedShort.history,
    });
    expect(
      validateAndMigrateProtocolManifest(
        serializeSimulationJson(scrubbedManifest, 2),
        AIR_CATHODE_MFC_PRESET
      ).ok
    ).toBe(true);
  });

  it('Issue #54 UI/i18n: PROTOCOL_I18N maintains 100% EN/PL parity and DynamicExperimentSection flags duration buttons requiring prune confirmation', () => {
    const enKeys = Object.keys(PROTOCOL_I18N.en).sort();
    const plKeys = Object.keys(PROTOCOL_I18N.pl).sort();
    expect(plKeys).toEqual(enKeys);

    for (const [k, v] of Object.entries(PROTOCOL_I18N.pl)) {
      expect(v.length, `PROTOCOL_I18N.pl.${k}`).toBeGreaterThan(0);
      expect(v, `PROTOCOL_I18N.pl.${k} must not use banned terms`).not.toMatch(
        /wiernoś|Spadek stały|nanoprzewod|elektrogeniczn/i
      );
    }

    const initCfg = cloneConfig(AIR_CATHODE_MFC_PRESET);
    const activeCfg = { ...cloneConfig(AIR_CATHODE_MFC_PRESET), externalResistanceOhm: 360 };
    const initState = createExperimentInitialState(initCfg, 'fresh');
    const day8Replayed = replayProtocolDeterministic({
      initialConfig: initCfg,
      initialCondition: 'fresh',
      initialState: initState,
      interventions: [
        {
          id: 'evt-1',
          timeS: 8 * 86400,
          changes: [
            {
              key: 'externalResistanceOhm',
              category: 'operating',
              previousValue: 150,
              currentValue: 360,
            },
          ],
        },
      ],
      targetTimeS: 8 * 86400,
      maxTimeS: 30 * 86400,
    });

    const fakeSim = {
      liveConfig: activeCfg,
      workerHealth: 'healthy',
      configDiff: { hasDiff: false, canApplyAsIntervention: false, fields: [] },
      experiment: {
        config: activeCfg,
        initialConfig: initCfg,
        initialCondition: 'fresh',
        initialState: initState,
        durationDays: 30,
        snapshot: day8Replayed.snapshot,
        history: day8Replayed.history,
        events: [
          {
            id: 'evt-1',
            timeS: 8 * 86400,
            changes: [
              {
                key: 'externalResistanceOhm',
                category: 'operating',
                previousValue: 150,
                currentValue: 360,
              },
            ],
          },
        ],
        appliedEventCount: 1,
        stabilization: {
          status: 'evolving',
          windowHours: 24,
          stabilizedAtTimeS: null,
          voltageDriftPct: 2.5,
          powerDriftPct: 3.1,
          biomassDriftPct: 4.0,
          codDriftPct: 2.0,
          maxRelativeDriftPct: 4.0,
          criteria: {
            minHours: 48,
            windowHours: 24,
            maxVoltageDriftPct: 1,
            maxBiomassDriftPct: 1,
            maxPowerDriftPct: 1,
            maxCodDriftPct: 1,
            depletedCodFraction: 0.02,
          },
        },
        sanityChecks: [],
        runState: 'paused',
        running: false,
        speedMultiplier: 43200,
        generation: 5,
      },
      expSetDuration: () => {},
    } as unknown as SimulationController;

    const htmlPl = renderToStaticMarkup(
      createElement(DynamicExperimentSection, {
        sim: fakeSim,
        t: dictionaries.pl,
        locale: 'pl',
        sceneSource: 'reference',
        onSceneSourceChange: () => {},
        savedRuns: [],
        onSaveExperimentTrajectory: () => {},
      })
    );
    // 7d button MUST be flagged as requiring prune confirmation while 14d/30d/60d are not
    expect(htmlPl).toContain('data-duration="7" data-requires-prune-confirm="true"');
    expect(htmlPl).toContain('Dzień 8,0');
    expect(htmlPl).not.toContain('data-duration="14" data-requires-prune-confirm="true"');

    // When workerHealth is 'degraded', duration buttons MUST be disabled so blocked clicks never emit a false shortened notice
    const degradedHtml = renderToStaticMarkup(
      createElement(DynamicExperimentSection, {
        sim: { ...fakeSim, workerHealth: 'degraded' } as unknown as SimulationController,
        t: dictionaries.en,
        locale: 'en',
        sceneSource: 'reference',
        onSceneSourceChange: () => {},
        savedRuns: [],
        onSaveExperimentTrajectory: () => {},
      })
    );
    expect(degradedHtml).toMatch(/disabled=""[^>]*data-duration="7"/);
  });
});
