import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  analyzeResourceSeries,
  classifyWebGLRenderer,
  evaluateMemoryAndDisposal,
  evaluateOverallPerfReport,
  evaluateRendererProfileVerdict,
  evaluateRetiredContexts,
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
