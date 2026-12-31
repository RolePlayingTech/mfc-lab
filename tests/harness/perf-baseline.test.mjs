import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  REQUIRED_SCENE_WINDOW_KEYS,
  REQUIRED_WORKER_SEEK_KEYS,
  analyzeResourceSeries,
  classifyWebGLRenderer,
  evaluateInteractiveResponsiveness,
  evaluateMemoryAndDisposal,
  evaluateOverallPerfReport,
  evaluateRendererProfileVerdict,
  evaluateRetiredContexts,
  getPerfReportExitCode,
  isSoftwareRendererString,
  parsePerfArgs,
  summarizeSeries,
} from '../../scripts/perf-baseline.mjs';

function makeHealthyFrameWindows(frameMs = 16.6) {
  const win = {
    sampleSize: 45,
    drawCallSampleSize: 45,
    status: 'MEASURED',
    frameTimeMs: summarizeSeries(Array.from({ length: 45 }, () => frameMs)),
    fpsAtP50: Math.round((1000 / frameMs) * 10) / 10,
    fpsAtP95: Math.round((1000 / frameMs) * 10) / 10,
    drawCallsPerFrame: summarizeSeries(Array.from({ length: 45 }, () => 32)),
  };
  return {
    airCathodeIdle: win,
    airCathodeOrbit: win,
    airCathodePlayback: win,
    hCellIdle: win,
    hCellPlayback: win,
  };
}

function makeHealthyWorkerSeek(seek30dMs = 180) {
  const mk = (days, ms) => ({
    days,
    runs: 3,
    n: 3,
    status: 'MEASURED',
    latencyMs: summarizeSeries([ms, ms, ms]),
    throughputSimDaysPerSecP50: Math.round((days / (ms / 1000)) * 10) / 10,
    throughputSimDaysPerSecMean: Math.round((days / (ms / 1000)) * 10) / 10,
  });
  return {
    airCathode30d: mk(30, seek30dMs),
    airCathode60d: mk(60, seek30dMs * 1.8),
    hCell30d: mk(30, seek30dMs * 0.7),
    hCell60d: mk(60, seek30dMs * 1.3),
  };
}

function makeHealthyLeakSamples() {
  // Context #1 = benign zero-resource WebGL capability probe (isWebGLAvailable -> loseContext)
  // Context #2 = active StudioScene WebGL2 context with stable post-warmup handles
  return ['baseline_post_warmup', 'cycle_1', 'cycle_2', 'cycle_3', 'cycle_4', 'cycle_5'].map(
    (label, idx) => ({
      label,
      jsHeapUsedMB: 48.2 + (idx % 2) * 0.4,
      domNodes: 1420 + (idx % 2),
      jsEventListeners: 310,
      glContexts: [
        {
          id: 1,
          role: 'retired',
          hasDrawn: false,
          canvasConnected: false,
          contextLost: true,
          resources: {
            liveBuffers: 0,
            liveVaos: 0,
            liveGeometries: 0,
            liveTextures: 0,
            livePrograms: 0,
            liveFramebuffers: 0,
            liveRenderbuffers: 0,
          },
        },
        {
          id: 2,
          role: 'active',
          hasDrawn: true,
          canvasConnected: true,
          contextLost: false,
          resources: {
            // Includes benign one-time cycle-1 lazy cache warm (+2 buffers) that stays flat thereafter
            liveBuffers: idx === 0 ? 323 : 325,
            liveVaos: 42,
            liveGeometries: 64,
            liveTextures: 10,
            livePrograms: 14,
            liveFramebuffers: 11,
            liveRenderbuffers: 9,
          },
        },
      ],
    })
  );
}

const OK_BUNDLE = {
  summary: {
    allRuntimeGzipKB: 520,
    roadmapBudgetGzipKB: 5000,
    withinBudget: true,
  },
};

test('parsePerfArgs enforces strict --renderer values and rejects unknown flags', () => {
  assert.equal(parsePerfArgs([]).rendererMode, 'both');
  assert.equal(parsePerfArgs(['--renderer', 'swiftshader']).rendererMode, 'swiftshader');
  assert.equal(parsePerfArgs(['--renderer', 'hardware']).rendererMode, 'hardware');

  assert.throws(() => parsePerfArgs(['--renderer']), /Invalid --renderer/);
  assert.throws(() => parsePerfArgs(['--renderer', 'gpu']), /Invalid --renderer/);
  assert.throws(() => parsePerfArgs(['--unknown']), /Unknown option/);
  assert.throws(() => parsePerfArgs(['--renderer', 'both', '--renderer', 'both']), /Duplicate option/);
});

test('classifyWebGLRenderer rejects software fallbacks and masked/undisclosed renderers fail-closed', () => {
  const softwareCases = [
    {
      name: 'SwiftShader Vulkan Subzero',
      info: {
        vendor: 'WebKit',
        renderer: 'WebKit WebGL',
        unmaskedVendor: 'Google Inc. (Google)',
        unmaskedRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
      },
    },
    {
      name: 'Mesa llvmpipe',
      info: {
        vendor: 'Mesa',
        renderer: 'WebGL 2.0',
        unmaskedVendor: 'Mesa/X.org',
        unmaskedRenderer: 'llvmpipe (LLVM 15.0.7, 256 bits)',
      },
    },
    {
      name: 'Microsoft Basic Render Driver',
      info: {
        vendor: 'WebKit',
        renderer: 'WebKit WebGL',
        unmaskedVendor: 'Google Inc. (Microsoft)',
        unmaskedRenderer: 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
      },
    },
    {
      name: 'Direct3D11 WARP',
      info: {
        unmaskedVendor: 'Google Inc.',
        unmaskedRenderer: 'ANGLE (Google, Direct3D11 WARP, D3D11)',
      },
    },
    {
      name: 'Apple Software Renderer',
      info: {
        unmaskedVendor: 'Apple Inc.',
        unmaskedRenderer: 'Apple Software Renderer',
      },
    },
    {
      name: 'Software token hidden in unmaskedVendor',
      info: {
        unmaskedVendor: 'Google Inc. (SwiftShader)',
        unmaskedRenderer: 'ANGLE (Generic GPU)',
      },
    },
    {
      name: 'Windows GDI Generic OpenGL software rasterizer',
      info: {
        unmaskedVendor: 'Microsoft Corporation',
        unmaskedRenderer: 'GDI Generic',
      },
    },
  ];

  for (const tc of softwareCases) {
    const res = classifyWebGLRenderer(tc.info);
    assert.equal(res.classification, 'software', tc.name);
    assert.equal(res.isSoftwareRenderer, true, tc.name);
    assert.equal(res.isVerifiedHardware, false, tc.name);
    assert.equal(res.hardwareEvidenceStatus, 'SOFTWARE_FALLBACK', tc.name);
  }

  assert.equal(isSoftwareRendererString('Microsoft Basic Render Driver'), true);
  assert.equal(isSoftwareRendererString('llvmpipe (LLVM 15.0)'), true);
  assert.equal(isSoftwareRendererString('NVIDIA GeForce RTX 4070'), false);

  const undisclosedCases = [
    { name: 'missing unmaskedRenderer', info: { vendor: 'WebKit', renderer: 'WebKit WebGL', unmaskedRenderer: null } },
    { name: 'masked WebKit WebGL', info: { unmaskedVendor: 'WebKit', unmaskedRenderer: 'WebKit WebGL' } },
    { name: 'masked Mozilla', info: { unmaskedVendor: 'Mozilla', unmaskedRenderer: 'Mozilla' } },
    { name: 'empty strings', info: { vendor: '', renderer: '', unmaskedVendor: '', unmaskedRenderer: '' } },
    { name: 'ANGLE Unknown', info: { unmaskedVendor: 'Google Inc.', unmaskedRenderer: 'ANGLE (Unknown, Unknown)' } },
    { name: 'unrecognized generic string', info: { unmaskedVendor: 'Acme', unmaskedRenderer: 'Generic Accelerator 1.0' } },
    {
      name: 'vendor-only Intel with generic renderer must NOT pass as verified hardware',
      info: { unmaskedVendor: 'Google Inc. (Intel)', unmaskedRenderer: 'ANGLE (Intel, Generic)' },
    },
    {
      name: 'vendor-only Intel with Unknown Device must NOT pass as verified hardware',
      info: { unmaskedVendor: 'Google Inc. (Intel)', unmaskedRenderer: 'ANGLE (Intel, Unknown Device)' },
    },
    {
      name: 'vendor-only NVIDIA with unrecognized renderer string must NOT pass as verified hardware',
      info: { unmaskedVendor: 'NVIDIA Corporation', unmaskedRenderer: 'Unrecognized Adapter' },
    },
  ];

  for (const tc of undisclosedCases) {
    const res = classifyWebGLRenderer(tc.info);
    assert.equal(res.classification, 'undisclosed', tc.name);
    assert.equal(res.isVerifiedHardware, false, tc.name);
    assert.equal(res.hardwareEvidenceStatus, 'UNDISCLOSED_RENDERER', tc.name);
  }

  const realHardwareCases = [
    {
      unmaskedVendor: 'Google Inc. (NVIDIA)',
      unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
      expectedVendor: 'NVIDIA',
    },
    {
      unmaskedVendor: 'Google Inc. (AMD)',
      unmaskedRenderer: 'ANGLE (AMD, AMD Radeon(TM) 760M Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
      expectedVendor: 'AMD',
    },
    {
      unmaskedVendor: 'Google Inc. (Intel)',
      unmaskedRenderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
      expectedVendor: 'Intel',
    },
    {
      unmaskedVendor: 'Google Inc. (Apple)',
      unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)',
      expectedVendor: 'Apple',
    },
    {
      unmaskedVendor: 'Qualcomm',
      unmaskedRenderer: 'Adreno (TM) 740',
      expectedVendor: 'Qualcomm',
    },
  ];

  for (const tc of realHardwareCases) {
    const res = classifyWebGLRenderer(tc);
    assert.equal(res.classification, 'hardware', tc.unmaskedRenderer);
    assert.equal(res.isSoftwareRenderer, false);
    assert.equal(res.isVerifiedHardware, true);
    assert.equal(res.hardwareEvidenceStatus, 'VERIFIED_HARDWARE');
    assert.equal(res.matchedHardwareVendor, tc.expectedVendor);
  }
});

test('--renderer hardware rejects SwiftShader/masked renderer as UNAVAILABLE and --renderer both never turns unavailable hardware into PASS', () => {
  const swClass = classifyWebGLRenderer({
    unmaskedVendor: 'Google Inc. (Google)',
    unmaskedRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
  });
  const maskedClass = classifyWebGLRenderer({
    vendor: 'WebKit',
    renderer: 'WebKit WebGL',
    unmaskedVendor: null,
    unmaskedRenderer: null,
  });
  const hwClass = classifyWebGLRenderer({
    unmaskedVendor: 'Google Inc. (NVIDIA)',
    unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
  });

  const healthyMem = evaluateMemoryAndDisposal(makeHealthyLeakSamples());
  assert.equal(healthyMem.passed, true);

  // 1. Hardware profile receiving SwiftShader fallback -> UNAVAILABLE (never PASS!)
  const hwFallbackVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: swClass,
    frameAndDrawCalls: makeHealthyFrameWindows(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(hwFallbackVerdict.verdict, 'UNAVAILABLE');
  assert.equal(hwFallbackVerdict.hardwareVerified, false);
  assert.equal(hwFallbackVerdict.gatesPassed, false);
  assert.match(hwFallbackVerdict.statusReason, /SOFTWARE_FALLBACK/);

  const hwOnlyReport = evaluateOverallPerfReport({
    rendererMode: 'hardware',
    bundle: OK_BUNDLE,
    profiles: [{ profileId: 'hardware', ...hwFallbackVerdict }],
  });
  assert.equal(hwOnlyReport.overallVerdict, 'UNAVAILABLE');
  assert.equal(hwOnlyReport.overallPassed, false);
  assert.equal(hwOnlyReport.hardwareGpuStatus, 'UNAVAILABLE');

  // 2. Hardware profile receiving masked/undisclosed renderer -> UNAVAILABLE
  const hwMaskedVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: maskedClass,
  });
  assert.equal(hwMaskedVerdict.verdict, 'UNAVAILABLE');
  assert.equal(hwMaskedVerdict.hardwareVerified, false);
  assert.match(hwMaskedVerdict.statusReason, /UNDISCLOSED_RENDERER/);

  // 3. --renderer both: swiftshader PASS + hardware UNAVAILABLE -> overall UNAVAILABLE (NEVER PASS!)
  const swVerdict = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(145),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(swVerdict.verdict, 'PASS');

  const bothUnavailableReport = evaluateOverallPerfReport({
    rendererMode: 'both',
    bundle: OK_BUNDLE,
    profiles: [
      { profileId: 'swiftshader', ...swVerdict },
      { profileId: 'hardware', ...hwFallbackVerdict },
    ],
  });
  assert.equal(bothUnavailableReport.overallVerdict, 'UNAVAILABLE');
  assert.equal(bothUnavailableReport.overallPassed, false);
  assert.equal(bothUnavailableReport.hardwareGpuStatus, 'UNAVAILABLE');
  assert.deepEqual(bothUnavailableReport.passedProfiles, ['swiftshader']);
  assert.deepEqual(bothUnavailableReport.unavailableProfiles, ['hardware']);

  // 4. --renderer both with hardware launch error + swiftshader failure -> overall FAIL
  const hwLaunchErr = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: null,
    launchError: 'GPU process failed to start',
  });
  assert.equal(hwLaunchErr.verdict, 'UNAVAILABLE');
  const swFail = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: ['boom'], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(145),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(swFail.verdict, 'FAIL');
  const bothPartialFail = evaluateOverallPerfReport({
    rendererMode: 'both',
    bundle: OK_BUNDLE,
    profiles: [
      { profileId: 'swiftshader', ...swFail },
      { profileId: 'hardware', ...hwLaunchErr },
    ],
  });
  assert.equal(bothPartialFail.overallVerdict, 'FAIL');
  assert.equal(bothPartialFail.overallPassed, false);

  // 5. --renderer both passes ONLY when BOTH swiftshader AND verified hardware pass
  const hwVerifiedVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(hwVerifiedVerdict.verdict, 'PASS');
  assert.equal(hwVerifiedVerdict.hardwareVerified, true);
  assert.equal(hwVerifiedVerdict.evaluatedBudgets.includes('hardware_desktop_60fps_p95_20ms'), true);
  assert.equal(hwVerifiedVerdict.evaluatedBudgets.includes('worker_seek_30d_p95_60s'), true);

  // 5b. Verified hardware GPU that misses desktop 60fps (p95 = 80ms > 20ms) MUST FAIL (never VERIFIED_PASS!)
  const hwSlowVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(80.0),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(hwSlowVerdict.verdict, 'FAIL');
  assert.equal(hwSlowVerdict.hardwareVerified, true);
  assert.match(hwSlowVerdict.gateFailures.join('\n'), /p95=80ms > 20ms/);

  const hwSlowReport = evaluateOverallPerfReport({
    rendererMode: 'hardware',
    bundle: OK_BUNDLE,
    profiles: [{ profileId: 'hardware', ...hwSlowVerdict }],
  });
  assert.equal(hwSlowReport.overallVerdict, 'FAIL');
  assert.equal(hwSlowReport.overallPassed, false);
  assert.equal(hwSlowReport.hardwareGpuStatus, 'VERIFIED_FAIL');

  // 5c. Verified hardware GPU with mid-run runtime failure -> FAIL (not silently UNAVAILABLE or PASS)
  const hwMidRunFail = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    launchError: 'Timeout waiting for exp-clock during cycle_3',
  });
  assert.equal(hwMidRunFail.verdict, 'FAIL');
  assert.equal(hwMidRunFail.hardwareVerified, true);

  const bothPassReport = evaluateOverallPerfReport({
    rendererMode: 'both',
    bundle: OK_BUNDLE,
    profiles: [
      { profileId: 'swiftshader', ...swVerdict },
      { profileId: 'hardware', ...hwVerifiedVerdict },
    ],
  });
  assert.equal(bothPassReport.overallVerdict, 'PASS');
  assert.equal(bothPassReport.overallPassed, true);
  assert.equal(bothPassReport.hardwareGpuStatus, 'VERIFIED_PASS');

  // 6. --renderer swiftshader explicitly separates untested hardware budgets from PASS
  const swOnlyReport = evaluateOverallPerfReport({
    rendererMode: 'swiftshader',
    bundle: OK_BUNDLE,
    profiles: [{ profileId: 'swiftshader', ...swVerdict }],
  });
  assert.equal(swOnlyReport.overallVerdict, 'PASS');
  assert.equal(swOnlyReport.overallPassed, true);
  assert.equal(swOnlyReport.hardwareGpuStatus, 'UNTESTED');
  assert.equal(swOnlyReport.untestedBudgets.includes('hardware_desktop_60fps_p95_20ms'), true);
});

test('summarizeSeries and profile verdict separate empty/unavailable metrics and enforce worker seek budgets', () => {
  const empty = summarizeSeries([]);
  assert.equal(empty.n, 0);
  assert.equal(empty.status, 'UNAVAILABLE');
  assert.equal(empty.p50, null);
  assert.equal(empty.p95, null);

  const measured = summarizeSeries([10, 20, 30, 40]);
  assert.equal(measured.n, 4);
  assert.equal(measured.status, 'MEASURED');
  assert.equal(measured.p50, 20);

  const swClass = classifyWebGLRenderer({ unmaskedRenderer: 'SwiftShader' });
  const healthyMem = evaluateMemoryAndDisposal(makeHealthyLeakSamples());

  const framesWithUnavailable = {
    ...makeHealthyFrameWindows(),
    airCathodeOrbit: { sampleSize: 0, status: 'UNAVAILABLE', frameTimeMs: empty },
  };
  const verdict = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: framesWithUnavailable,
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(verdict.verdict, 'FAIL');
  assert.equal(verdict.unavailableMetrics.includes('frameAndDrawCalls.airCathodeOrbit'), true);

  // Missing workerSeekLiveBrowser fails closed
  const missingSeek = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(),
    workerSeekLiveBrowser: null,
    memoryEvaluation: healthyMem,
  });
  assert.equal(missingSeek.verdict, 'FAIL');
  assert.equal(missingSeek.unavailableMetrics.includes('workerSeekLiveBrowser'), true);

  // Unavailable/empty worker seek entry (n=0) fails closed
  const emptySeek = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(),
    workerSeekLiveBrowser: {
      ...makeHealthyWorkerSeek(),
      airCathode30d: { days: 30, runs: 3, n: 0, status: 'UNAVAILABLE', latencyMs: empty },
    },
    memoryEvaluation: healthyMem,
  });
  assert.equal(emptySeek.verdict, 'FAIL');
  assert.equal(emptySeek.unavailableMetrics.includes('workerSeekLiveBrowser.airCathode30d'), true);

  // Slow 30d worker seek (> 60_000ms budget) fails closed
  const slowSeek = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: { errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(75_000),
    memoryEvaluation: healthyMem,
  });
  assert.equal(slowSeek.verdict, 'FAIL');
  assert.match(slowSeek.gateFailures.join('\n'), /75000ms > 60000ms budget/);
});

test('evaluateRetiredContexts independently catches early retained FBO/RBO/geometry/texture/program handles across multiple retired scenes', () => {
  // Active context #3 is clean (zero delta across cycles), while earlier retired contexts #1 and #2 retain live handles!
  const samplesWithEarlyRetained = ['baseline_post_warmup', 'cycle_1', 'cycle_2', 'cycle_3'].map(
    (label, idx) => ({
      label,
      jsHeapUsedMB: 50,
      domNodes: 1000,
      jsEventListeners: 200,
      glContexts: [
        // Retired scene #1 observed only in early cycles (simulates context dropped from later active checks)
        ...(idx <= 1
          ? [
              {
                id: 1,
                role: 'retired',
                hasDrawn: true,
                canvasConnected: false,
                contextLost: false,
                resources: {
                  liveBuffers: 18,
                  liveGeometries: 6,
                  liveVaos: 4,
                  liveTextures: 0,
                  livePrograms: 0,
                  liveFramebuffers: 2,
                  liveRenderbuffers: 2,
                },
              },
            ]
          : []),
        // Retired scene #2 still retaining textures & shader programs
        {
          id: 2,
          role: 'retired',
          hasDrawn: true,
          canvasConnected: false,
          contextLost: false,
          resources: {
            liveBuffers: 0,
            liveGeometries: 0,
            liveVaos: 0,
            liveTextures: 3,
            livePrograms: 2,
            liveFramebuffers: 0,
            liveRenderbuffers: 0,
          },
        },
        // Latest active scene #3 appears flat & clean
        {
          id: 3,
          role: 'active',
          hasDrawn: true,
          canvasConnected: true,
          contextLost: false,
          resources: {
            liveBuffers: 300,
            liveGeometries: 50,
            liveVaos: 30,
            liveTextures: 10,
            livePrograms: 12,
            liveFramebuffers: 11,
            liveRenderbuffers: 9,
          },
        },
      ],
    })
  );

  const audit = evaluateRetiredContexts(samplesWithEarlyRetained);
  assert.equal(audit.passed, false);
  assert.deepEqual(audit.leakingRetiredContextIds, [1, 2]);
  assert.match(audit.failures.join('\n'), /retired context #1.*liveBuffers=18.*liveFramebuffers=2.*liveRenderbuffers=2/);
  assert.match(audit.failures.join('\n'), /retired context #2.*liveTextures=3.*livePrograms=2/);

  const memEval = evaluateMemoryAndDisposal(samplesWithEarlyRetained);
  assert.equal(memEval.passed, false);
  assert.equal(memEval.retiredContextsAudit.passed, false);
});

test('evaluateMemoryAndDisposal catches FBO/RBO leaks, sustained slow geometry/texture growth below delta cap, and transient spikes hidden by final-only checks', () => {
  // 1. Clean healthy baseline passes
  const healthy = evaluateMemoryAndDisposal(makeHealthyLeakSamples());
  assert.equal(healthy.passed, true, healthy.failures.join('; '));
  assert.equal(healthy.sampleCount, 6);
  assert.equal(healthy.cycles, 5);
  assert.equal(healthy.deltasPostWarmup.liveFramebuffersDelta, 0);
  assert.equal(healthy.deltasPostWarmup.liveRenderbuffersDelta, 0);

  // 2. Sustained slow buffer/geometry leak (+1/cycle => +5 total, BELOW old +10 final-only cap!)
  const slowGeoLeak = makeHealthyLeakSamples().map((s, i) => ({
    ...s,
    glContexts: s.glContexts.map((c) =>
      c.id === 2
        ? {
            ...c,
            resources: {
              ...c.resources,
              liveBuffers: 325 + i,
              liveGeometries: 64 + i,
            },
          }
        : c
    ),
  }));
  const slowGeoRes = evaluateMemoryAndDisposal(slowGeoLeak);
  assert.equal(slowGeoRes.passed, false);
  assert.equal(slowGeoRes.seriesAnalysis.liveBuffers.sustainedGrowth, true);
  assert.equal(slowGeoRes.seriesAnalysis.liveBuffers.exceedsBudget, false); // Proves sustained-growth detector caught what delta cap missed!
  assert.equal(slowGeoRes.seriesAnalysis.liveGeometries.sustainedGrowth, true);

  // 3. Sustained slow texture leak (+1 across 4 cycles => +4, equal to old <= 4 cap!)
  const slowTexLeak = makeHealthyLeakSamples().map((s, i) => ({
    ...s,
    glContexts: s.glContexts.map((c) =>
      c.id === 2
        ? { ...c, resources: { ...c.resources, liveTextures: 10 + Math.min(i, 4) } }
        : c
    ),
  }));
  const slowTexRes = evaluateMemoryAndDisposal(slowTexLeak);
  assert.equal(slowTexRes.passed, false);
  assert.equal(slowTexRes.seriesAnalysis.liveTextures.sustainedGrowth, true);

  // 4. Even a +1 FBO or +1 RBO leak fails immediately (strict 0 budget)
  const fboLeak = makeHealthyLeakSamples().map((s, i) => ({
    ...s,
    glContexts: s.glContexts.map((c) =>
      c.id === 2
        ? { ...c, resources: { ...c.resources, liveFramebuffers: i === 0 ? 11 : 12 } }
        : c
    ),
  }));
  const fboRes = evaluateMemoryAndDisposal(fboLeak);
  assert.equal(fboRes.passed, false);
  assert.equal(fboRes.seriesAnalysis.liveFramebuffers.exceedsBudget, true);

  const rboLeak = makeHealthyLeakSamples().map((s, i) => ({
    ...s,
    glContexts: s.glContexts.map((c) =>
      c.id === 2
        ? { ...c, resources: { ...c.resources, liveRenderbuffers: i >= 2 ? 10 : 9 } }
        : c
    ),
  }));
  const rboRes = evaluateMemoryAndDisposal(rboLeak);
  assert.equal(rboRes.passed, false);
  assert.equal(rboRes.seriesAnalysis.liveRenderbuffers.exceedsBudget, true);

  // 5. Transient FBO retention spike hidden by final-only check (first === last === 11, peak === 16!)
  const spikeValues = [11, 15, 16, 16, 15, 11];
  const fboSpike = makeHealthyLeakSamples().map((s, i) => ({
    ...s,
    glContexts: s.glContexts.map((c) =>
      c.id === 2
        ? { ...c, resources: { ...c.resources, liveFramebuffers: spikeValues[i] } }
        : c
    ),
  }));
  const fboSpikeRes = evaluateMemoryAndDisposal(fboSpike);
  assert.equal(fboSpikeRes.passed, false);
  assert.equal(fboSpikeRes.deltasPostWarmup.liveFramebuffersDelta, 0);
  assert.equal(fboSpikeRes.seriesAnalysis.liveFramebuffers.exceedsPeakBudget, true);

  // 6. Sawtooth sustained upward drift caught even with one dip
  const sawtooth = analyzeResourceSeries([50, 53, 52, 55, 57, 59], {
    name: 'liveBuffers',
    budget: 10,
    peakBudget: 20,
    isGpuHandle: true,
  });
  assert.equal(sawtooth.passed, false);
  assert.equal(sawtooth.sustainedGrowth, true);
  assert.equal(sawtooth.n, 6);
});

test('ROADMAP audit #1: evaluateRendererProfileVerdict rejects partial/incomplete evidence, failed memory with empty details, invalid sample counts, and only lists genuinely evaluated budgets', () => {
  const swClass = classifyWebGLRenderer({ unmaskedRenderer: 'SwiftShader' });
  const hwClass = classifyWebGLRenderer({
    unmaskedVendor: 'Google Inc. (NVIDIA)',
    unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)',
  });
  const healthyMem = evaluateMemoryAndDisposal(makeHealthyLeakSamples());
  const healthyCold2D = { readyMs: 185, errors: [], lazy3dFetched: [] };

  // Required keys must be derived from the collector specifications
  assert.deepEqual(REQUIRED_SCENE_WINDOW_KEYS, [
    'airCathodeIdle',
    'airCathodeOrbit',
    'airCathodePlayback',
    'hCellIdle',
    'hCellPlayback',
  ]);
  assert.deepEqual(REQUIRED_WORKER_SEEK_KEYS, [
    'airCathode30d',
    'airCathode60d',
    'hCell30d',
    'hCell60d',
  ]);

  // 1. Exact ROADMAP audit #1 replay: 1 valid scene, passing memory flag, no coldLoad2D, only 60-day seek
  const auditReplay = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: null,
    frameAndDrawCalls: { airCathodeIdle: makeHealthyFrameWindows(16.7).airCathodeIdle },
    workerSeekLiveBrowser: { airCathode60d: makeHealthyWorkerSeek().airCathode60d },
    memoryEvaluation: { passed: true, sampleCount: 6, cycles: 5, failures: [] },
  });
  assert.equal(auditReplay.verdict, 'FAIL', 'partial evidence must NEVER return PASS');
  assert.equal(auditReplay.gatesPassed, false);
  assert.equal(
    auditReplay.evaluatedBudgets.includes('worker_seek_30d_p95_60s'),
    false,
    'must NOT list worker_seek_30d_p95_60s when 30d seek was absent'
  );
  assert.equal(auditReplay.untestedBudgets.includes('worker_seek_30d_p95_60s'), true);
  assert.equal(auditReplay.unavailableMetrics.includes('coldLoad2D'), true);
  assert.equal(auditReplay.unavailableMetrics.includes('frameAndDrawCalls.airCathodeOrbit'), true);
  assert.equal(auditReplay.unavailableMetrics.includes('frameAndDrawCalls.hCellIdle'), true);
  assert.equal(auditReplay.unavailableMetrics.includes('workerSeekLiveBrowser.airCathode30d'), true);
  assert.equal(auditReplay.unavailableMetrics.includes('workerSeekLiveBrowser.hCell30d'), true);

  const auditReplayReport = evaluateOverallPerfReport({
    rendererMode: 'swiftshader',
    bundle: OK_BUNDLE,
    profiles: [{ profileId: 'swiftshader', ...auditReplay }],
  });
  assert.equal(auditReplayReport.overallVerdict, 'FAIL');
  assert.equal(auditReplayReport.overallPassed, false);
  assert.equal(getPerfReportExitCode(auditReplayReport), 1);

  // 2. Missing or malformed coldLoad2D fails closed and does not claim cold-load budget evaluated
  for (const badCold of [null, undefined, {}, { errors: null, lazy3dFetched: [] }, { errors: [], lazy3dFetched: [], readyMs: -1 }]) {
    const v = evaluateRendererProfileVerdict({
      profileId: 'hardware',
      classification: hwClass,
      coldLoad2D: badCold,
      frameAndDrawCalls: makeHealthyFrameWindows(16.6),
      workerSeekLiveBrowser: makeHealthyWorkerSeek(),
      memoryEvaluation: healthyMem,
    });
    assert.equal(v.verdict, 'FAIL', `bad coldLoad2D=${JSON.stringify(badCold)} must fail`);
    assert.equal(v.unavailableMetrics.includes('coldLoad2D'), true);
    assert.equal(v.evaluatedBudgets.includes('cold_load_2d_no_webgl_isolation'), false);
  }

  // 3. Incomplete scenes fail closed and omit hardware_desktop_60fps_p95_20ms from evaluatedBudgets
  const partialFrames = makeHealthyFrameWindows(16.6);
  delete partialFrames.hCellPlayback;
  const incompleteScenesHw = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: partialFrames,
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(incompleteScenesHw.verdict, 'FAIL');
  assert.equal(incompleteScenesHw.unavailableMetrics.includes('frameAndDrawCalls.hCellPlayback'), true);
  assert.equal(
    incompleteScenesHw.evaluatedBudgets.includes('hardware_desktop_60fps_p95_20ms'),
    false,
    'incomplete hardware scenes must not claim full desktop 60fps budget evaluated'
  );
  assert.equal(incompleteScenesHw.untestedBudgets.includes('hardware_desktop_60fps_p95_20ms'), true);

  // 4. Missing required topology/duration or mismatched days in workerSeekLiveBrowser fails closed
  const missingHcell30d = makeHealthyWorkerSeek();
  delete missingHcell30d.hCell30d;
  const missingTopoVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: missingHcell30d,
    memoryEvaluation: healthyMem,
  });
  assert.equal(missingTopoVerdict.verdict, 'FAIL');
  assert.equal(missingTopoVerdict.unavailableMetrics.includes('workerSeekLiveBrowser.hCell30d'), true);
  assert.equal(missingTopoVerdict.evaluatedBudgets.includes('worker_seek_30d_p95_60s'), false);

  const mismatchedDays = makeHealthyWorkerSeek();
  mismatchedDays.airCathode30d = { ...mismatchedDays.airCathode30d, days: 60 };
  const mismatchedDaysVerdict = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(16.7),
    workerSeekLiveBrowser: mismatchedDays,
    memoryEvaluation: healthyMem,
  });
  assert.equal(mismatchedDaysVerdict.verdict, 'FAIL');
  assert.match(mismatchedDaysVerdict.gateFailures.join('\n'), /days=60.*expected 30/);

  // 5. Invalid sample counts fail closed (negative, fractional, mismatched sampleSize, truncated seek runs)
  const badFrameSamples = makeHealthyFrameWindows(16.6);
  badFrameSamples.airCathodeOrbit = {
    ...badFrameSamples.airCathodeOrbit,
    sampleSize: 40,
    frameTimeMs: { ...badFrameSamples.airCathodeOrbit.frameTimeMs, n: 12, count: 12 },
  };
  const badFrameCountVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: badFrameSamples,
    workerSeekLiveBrowser: makeHealthyWorkerSeek(),
    memoryEvaluation: healthyMem,
  });
  assert.equal(badFrameCountVerdict.verdict, 'FAIL');
  assert.equal(badFrameCountVerdict.unavailableMetrics.includes('frameAndDrawCalls.airCathodeOrbit'), true);

  const badSeekSamples = makeHealthyWorkerSeek();
  badSeekSamples.hCell30d = {
    ...badSeekSamples.hCell30d,
    runs: 3,
    n: 1,
    latencyMs: summarizeSeries([180]),
  };
  const badSeekCountVerdict = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: badSeekSamples,
    memoryEvaluation: healthyMem,
  });
  assert.equal(badSeekCountVerdict.verdict, 'FAIL');
  assert.equal(badSeekCountVerdict.unavailableMetrics.includes('workerSeekLiveBrowser.hCell30d'), true);

  // 6. Failed memory with empty failure details MUST FAIL (never silently pass!)
  for (const emptyFailMem of [
    { passed: false, sampleCount: 6, cycles: 5, failures: [] },
    { passed: false, sampleCount: 6, cycles: 5, failures: ['', '   '] },
    { passed: false, sampleCount: 6, cycles: 5, failures: null },
    { passed: true, sampleCount: 1, cycles: 0, failures: [] },
    { passed: true, failures: [] },
  ]) {
    const v = evaluateRendererProfileVerdict({
      profileId: 'hardware',
      classification: hwClass,
      coldLoad2D: healthyCold2D,
      frameAndDrawCalls: makeHealthyFrameWindows(16.6),
      workerSeekLiveBrowser: makeHealthyWorkerSeek(),
      memoryEvaluation: emptyFailMem,
    });
    assert.equal(v.verdict, 'FAIL', `invalid/failed memory ${JSON.stringify(emptyFailMem)} must FAIL`);
    assert.equal(v.gatesPassed, false);
    assert.ok(v.gateFailures.length > 0);
  }

  // 7. Complete positive controls for both hardware and software pass cleanly and produce exit code 0
  const completeHw = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(112),
    memoryEvaluation: healthyMem,
  });
  assert.equal(completeHw.verdict, 'PASS');
  assert.equal(completeHw.evaluatedBudgets.includes('cold_load_2d_no_webgl_isolation'), true);
  assert.equal(completeHw.evaluatedBudgets.includes('hardware_desktop_60fps_p95_20ms'), true);
  assert.equal(completeHw.evaluatedBudgets.includes('worker_seek_30d_p95_60s'), true);
  assert.equal(completeHw.evaluatedBudgets.includes('memory_and_webgl_disposal_and_retired_contexts'), true);

  const completeSw = evaluateRendererProfileVerdict({
    profileId: 'swiftshader',
    classification: swClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(66.7),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(157),
    memoryEvaluation: healthyMem,
  });
  assert.equal(completeSw.verdict, 'PASS');
  assert.equal(completeSw.evaluatedBudgets.includes('hardware_desktop_60fps_p95_20ms'), false);
  assert.equal(completeSw.untestedBudgets.includes('hardware_desktop_60fps_p95_20ms'), true);

  const completeBothReport = evaluateOverallPerfReport({
    rendererMode: 'both',
    bundle: OK_BUNDLE,
    profiles: [
      { profileId: 'swiftshader', ...completeSw },
      { profileId: 'hardware', ...completeHw },
    ],
  });
  assert.equal(completeBothReport.overallVerdict, 'PASS');
  assert.equal(completeBothReport.overallPassed, true);
  assert.equal(getPerfReportExitCode(completeBothReport), 0);
  // Verified hardware evaluated desktop 60fps, so overall untestedBudgets must NOT falsely claim it untested
  assert.equal(completeBothReport.untestedBudgets.includes('hardware_desktop_60fps_p95_20ms'), false);

  // Slow 30d seek (70000ms) fails with worker_seek_30d_p95_60s listed as evaluated and exit code 1
  const slow30dHw = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: healthyCold2D,
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(70_000),
    memoryEvaluation: healthyMem,
  });
  assert.equal(slow30dHw.verdict, 'FAIL');
  assert.equal(slow30dHw.evaluatedBudgets.includes('worker_seek_30d_p95_60s'), true);
  const slow30dReport = evaluateOverallPerfReport({
    rendererMode: 'hardware',
    bundle: OK_BUNDLE,
    profiles: [{ profileId: 'hardware', ...slow30dHw }],
  });
  assert.equal(getPerfReportExitCode(slow30dReport), 1);
});

test('interactive responsiveness evaluator validates all scenarios, final state integrity, diagnostic 200ms target, and --gpu-preference CLI option', () => {
  assert.equal(parsePerfArgs([]).gpuPreference, 'default');
  assert.equal(parsePerfArgs(['--gpu-preference', 'high-performance']).gpuPreference, 'high-performance');
  assert.throws(() => parsePerfArgs(['--gpu-preference', 'invalid']), /Invalid --gpu-preference/);

  const healthyInteractive = {
    coldLoadBytes: {
      twoDWireBytes: 392_138,
      twoDRawBytes: 1_419_879,
      twoDLazy3dWireBytes: 0,
      twoDTimeToUsableControlsMs: 247.2,
      threeDWireBytes: 678_910,
      threeDLazy3dWireBytes: 286_265,
      threeDLazy3dRawBytes: 1_028_096,
      threeDTimeToUsableControlsMs: 216.0,
    },
    scenarios: {
      rapidSliderEdits: {
        inputToNextPaintMs: summarizeSeries([28, 30, 32, 35, 43]),
        workerSettlementMs: summarizeSeries([31, 32, 33]),
        longTasks: { count: 0, maxMs: 0, totalBlockingTimeMs: 0 },
        finalDisplayedStateMatches: true,
      },
      panelTabChanges: {
        inputToNextPaintMs: summarizeSeries([60, 65, 70, 95]),
        longTasks: { count: 0, maxMs: 0, totalBlockingTimeMs: 0 },
      },
      switches2D3D: {
        inputToNextPaintMs: summarizeSeries([64, 70, 82, 98]),
        longTasks: { count: 0, maxMs: 0, totalBlockingTimeMs: 0 },
      },
      duringWorkerRequests: {
        inputToNextPaintMs: summarizeSeries([30, 45, 80, 115]),
        longTasks: { count: 0, maxMs: 0, totalBlockingTimeMs: 0 },
        finalDisplayedStateMatches: true,
      },
    },
    openResetCloseLifecycle: {
      cycles: 5,
      sampleCount: 6,
      deltas: {
        jsHeapUsedDeltaMB: 0.4,
        domNodesDelta: 0,
        jsEventListenersDelta: 0,
        activeWorkersDelta: 0,
        disconnectedLiveGlContextsEnd: 0,
      },
    },
  };

  const passRes = evaluateInteractiveResponsiveness(healthyInteractive);
  assert.equal(passRes.passed, true, passRes.failures.join('; '));
  assert.equal(passRes.diagnosticTargetMet, true);
  assert.deepEqual(passRes.diagnosticWarnings, []);

  // Final displayed state mismatch MUST fail hard
  const staleState = structuredClone(healthyInteractive);
  staleState.scenarios.rapidSliderEdits.finalDisplayedStateMatches = false;
  const staleRes = evaluateInteractiveResponsiveness(staleState);
  assert.equal(staleRes.passed, false);
  assert.match(staleRes.failures.join('\n'), /finalDisplayedStateMatches/);

  // Slow input feedback (> 200 ms diagnostic target) records diagnostic warning without hiding measurement
  const slowFeedback = structuredClone(healthyInteractive);
  slowFeedback.scenarios.panelTabChanges.inputToNextPaintMs = summarizeSeries([180, 220, 260]);
  const slowRes = evaluateInteractiveResponsiveness(slowFeedback);
  assert.equal(slowRes.passed, true);
  assert.equal(slowRes.diagnosticTargetMet, false);
  assert.match(slowRes.diagnosticWarnings.join('\n'), /panelTabChanges.*200ms/);

  // Missing scenario fails closed
  const missingScenario = structuredClone(healthyInteractive);
  delete missingScenario.scenarios.duringWorkerRequests;
  const missingRes = evaluateInteractiveResponsiveness(missingScenario);
  assert.equal(missingRes.passed, false);
  assert.match(missingRes.failures.join('\n'), /duringWorkerRequests/);

  // Partial/empty or non-finite openResetCloseLifecycle.deltas MUST fail closed (never silently PASS!)
  const emptyLifecycleDeltas = structuredClone(healthyInteractive);
  emptyLifecycleDeltas.openResetCloseLifecycle.deltas = {};
  const emptyDeltasRes = evaluateInteractiveResponsiveness(emptyLifecycleDeltas);
  assert.equal(emptyDeltasRes.passed, false, 'empty openResetCloseLifecycle.deltas must NOT pass');
  assert.equal(emptyDeltasRes.diagnosticTargetMet, false);
  for (const field of [
    'jsHeapUsedDeltaMB',
    'domNodesDelta',
    'jsEventListenersDelta',
    'activeWorkersDelta',
    'disconnectedLiveGlContextsEnd',
  ]) {
    assert.equal(
      emptyDeltasRes.unavailableMetrics.includes(`openResetCloseLifecycle.deltas.${field}`),
      true,
      `missing ${field} must appear in unavailableMetrics`
    );
  }

  const invalidLifecycleDeltas = structuredClone(healthyInteractive);
  invalidLifecycleDeltas.openResetCloseLifecycle.deltas.jsHeapUsedDeltaMB = Number.NaN;
  invalidLifecycleDeltas.openResetCloseLifecycle.deltas.disconnectedLiveGlContextsEnd = -1;
  const invalidDeltasRes = evaluateInteractiveResponsiveness(invalidLifecycleDeltas);
  assert.equal(invalidDeltasRes.passed, false);
  assert.equal(
    invalidDeltasRes.unavailableMetrics.includes('openResetCloseLifecycle.deltas.jsHeapUsedDeltaMB'),
    true
  );
  assert.equal(
    invalidDeltasRes.unavailableMetrics.includes('openResetCloseLifecycle.deltas.disconnectedLiveGlContextsEnd'),
    true
  );

  // Integration with evaluateRendererProfileVerdict + getPerfReportExitCode
  const hwClass = classifyWebGLRenderer({
    unmaskedVendor: 'Google Inc. (NVIDIA)',
    unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)',
  });
  const healthyMem = evaluateMemoryAndDisposal(makeHealthyLeakSamples());
  const hwWithInteractive = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: { readyMs: 180, errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(112),
    memoryEvaluation: healthyMem,
    interactiveResponsiveness: healthyInteractive,
  });
  assert.equal(hwWithInteractive.verdict, 'PASS');
  assert.equal(
    hwWithInteractive.evaluatedBudgets.includes('interactive_responsiveness_diagnostic_p95_200ms'),
    true
  );
  assert.equal(
    getPerfReportExitCode(
      evaluateOverallPerfReport({
        rendererMode: 'hardware',
        bundle: OK_BUNDLE,
        profiles: [{ profileId: 'hardware', ...hwWithInteractive }],
      })
    ),
    0
  );

  const hwWithStaleInteractive = evaluateRendererProfileVerdict({
    profileId: 'hardware',
    classification: hwClass,
    coldLoad2D: { readyMs: 180, errors: [], lazy3dFetched: [] },
    frameAndDrawCalls: makeHealthyFrameWindows(16.6),
    workerSeekLiveBrowser: makeHealthyWorkerSeek(112),
    memoryEvaluation: healthyMem,
    interactiveResponsiveness: staleState,
  });
  assert.equal(hwWithStaleInteractive.verdict, 'FAIL');
  assert.equal(
    getPerfReportExitCode(
      evaluateOverallPerfReport({
        rendererMode: 'hardware',
        bundle: OK_BUNDLE,
        profiles: [{ profileId: 'hardware', ...hwWithStaleInteractive }],
      })
    ),
    1
  );
});
