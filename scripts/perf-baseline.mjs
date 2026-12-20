#!/usr/bin/env node
/**
 * Reproducible Local Performance, Worker Throughput, Bundle Size,
 * WebGL Draw-Call / Resource Disposal, and Memory Leak Baseline Harness (Issues #13, #47).
 *
 * Serves a freshly built dist/ directory over a standalone local HTTP server
 * (NEVER vite preview), launches Playwright Chromium, verifies actual WebGL2
 * hardware vs software vs undisclosed renderer via WEBGL_debug_renderer_info (fail-closed),
 * and measures:
 *   1. Production dist/ bundle breakdown (eager shell vs worker vs lazy 3D vs exporters, raw & gzip)
 *   2. Cold initial load timing (No-WebGL 2D fallback vs full WebGL2 3D lazy chunk fetch)
 *   3. Frame-time p50 / p95 (ms) with explicit sample sizes (n), WebGL draw calls (main pass vs
 *      offscreen/shadow), and triangles across idle, active orbit drag, and Band 2 live playback
 *      for Air-Cathode and H-Cell
 *   4. Live-browser Web Worker 30-day & 60-day seek latency and throughput (sim-days/s, n runs)
 *   5. 5x post-warmup Air-Cathode <-> H-Cell topology switches & Band 2 experiment resets:
 *      CDP Performance.getMetrics (JSHeapUsedSize, Nodes, JSEventListeners) after GC +
 *      independent probing of ALL active & retired WebGL2 scenes/contexts (buffers, VAOs,
 *      textures, programs, FBOs, RBOs) and sustained leak-growth detection across resets.
 *
 * Fail-closed guarantees (Issue #47):
 *   - `--renderer hardware` reports UNAVAILABLE and exits non-zero whenever actual hardware
 *     GPU backing cannot be verified (software fallback or masked/undisclosed renderer NEVER
 *     passes as hardware).
 *   - `--renderer both` NEVER turns an unavailable hardware profile into an overall PASS.
 *   - Unavailable metrics and untested budgets are explicitly separated from PASS.
 *
 * Usage:
 *   node scripts/perf-baseline.mjs [--dir dist] [--renderer both|swiftshader|hardware] [--out path]
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "worker-src 'self'",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

const SOFTWARE_RENDERER_PATTERNS = [
  { token: 'swiftshader', rx: /swiftshader/i },
  { token: 'subzero', rx: /subzero/i },
  { token: 'llvmpipe', rx: /llvmpipe/i },
  { token: 'softpipe', rx: /softpipe/i },
  { token: 'lavapipe', rx: /lavapipe/i },
  { token: 'microsoft basic render', rx: /microsoft\s+basic\s+render/i },
  { token: 'warp', rx: /\bwarp\b/i },
  { token: 'software', rx: /\bsoftware\b/i },
  { token: 'osmesa', rx: /osmesa/i },
  { token: 'swrast', rx: /swrast/i },
  { token: 'swr', rx: /\bswr\b/i },
  { token: 'svga3d', rx: /svga3d/i },
  { token: 'virtualbox', rx: /virtualbox/i },
  { token: 'vmware', rx: /vmware/i },
  { token: 'virgl', rx: /virgl/i },
  { token: 'parallels', rx: /parallels/i },
  { token: 'gdi generic', rx: /\bgdi\s+generic\b/i },
];

const MASKED_GENERIC_RENDERER_RE =
  /^(?:webkit\s+webgl|webgl(?:\s+\d(?:\.\d)?)?|mozilla|chromium|google(?:\s+inc\.?)?|generic(?:\s+gpu)?|unknown(?:\s+renderer)?|masked|disabled|none|n\/a|angle(?:\s*\(\s*(?:unknown|generic|google(?:\s+inc\.?)?)\s*(?:,\s*(?:unknown|generic)[^)]*)?\))?)$/i;

const GENERIC_OR_AMBIGUOUS_RENDERER_TOKEN_RE =
  /\b(?:unknown|generic|masked|disabled|fallback|emulat\w*|virtual\w*|dummy|stub|gdi\s+generic)\b/i;

export const DEFAULT_PERFORMANCE_BUDGETS = Object.freeze({
  hardwareDesktopFrameP95Ms: 20,
  workerSeek30dP95Ms: 60_000,
});

const VERIFIED_HARDWARE_GPU_PATTERNS = [
  { vendor: 'NVIDIA', rx: /\b(?:nvidia|geforce|quadro|rtx|gtx|tesla|titan|nouveau)\b/i },
  { vendor: 'AMD', rx: /\b(?:amd|ati|radeon|radeonsi|radv|firepro|instinct)\b/i },
  { vendor: 'Intel', rx: /\b(?:intel|iris|uhd\s+graphics|hd\s+graphics|arc\s+[ab]\d|crocus|anv|mesa\s+intel)\b/i },
  { vendor: 'Apple', rx: /\b(?:apple\s+(?:gpu|m\d|a\d)|angle\s+metal\s+renderer:\s*apple)\b/i },
  { vendor: 'Qualcomm', rx: /\b(?:qualcomm|adreno|freedreno|turnip)\b/i },
  { vendor: 'ARM', rx: /\b(?:mali|panfrost|immortalis)\b/i },
  { vendor: 'Imagination', rx: /\b(?:powervr|imagination)\b/i },
  { vendor: 'Broadcom', rx: /\b(?:broadcom|videocore|v3d|vc4)\b/i },
  { vendor: 'Vivante', rx: /\b(?:vivante|etnaviv)\b/i },
];

export const DEFAULT_DISPOSAL_BUDGETS = Object.freeze({
  jsHeapUsedDeltaMB: 15,
  domNodesDelta: 50,
  jsEventListenersDelta: 80,
  liveBuffersDelta: 10,
  liveVaosDelta: 10,
  liveGeometriesDelta: 4,
  liveTexturesDelta: 4,
  liveProgramsDelta: 2,
  liveFramebuffersDelta: 0,
  liveRenderbuffersDelta: 0,
  peakBuffersDelta: 20,
  peakVaosDelta: 20,
  peakGeometriesDelta: 8,
  peakTexturesDelta: 6,
  peakProgramsDelta: 4,
  peakFramebuffersDelta: 2,
  peakRenderbuffersDelta: 2,
});

const GPU_RESOURCE_KEYS = [
  'liveBuffers',
  'liveVaos',
  'liveGeometries',
  'liveTextures',
  'livePrograms',
  'liveFramebuffers',
  'liveRenderbuffers',
];

function round(n, digits = 2) {
  if (!Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function linearSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (values[i] - meanY);
    den += dx * dx;
  }
  return den > 0 ? num / den : 0;
}

export function parsePerfArgs(argv) {
  const opts = {
    distDir: path.resolve(process.cwd(), 'dist'),
    rendererMode: 'both',
    jsonOutPath: '',
    help: false,
  };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '-h' || flag === '--help') {
      opts.help = true;
      continue;
    }
    if (!['--dir', '--renderer', '--out', '--json'].includes(flag)) {
      throw new Error(`Unknown option: ${flag}`);
    }
    if (seen.has(flag)) {
      throw new Error(`Duplicate option: ${flag}`);
    }
    seen.add(flag);
    const val = argv[++i];
    if (flag === '--renderer') {
      if (!val || !['both', 'swiftshader', 'hardware'].includes(val)) {
        throw new Error('Invalid --renderer: expected both, swiftshader, or hardware');
      }
      opts.rendererMode = val;
    } else if (flag === '--dir') {
      if (!val || val.startsWith('--')) throw new Error('--dir requires a directory path');
      opts.distDir = path.resolve(process.cwd(), val);
    } else if (flag === '--out' || flag === '--json') {
      if (!val || val.startsWith('--')) throw new Error(`${flag} requires an output path`);
      opts.jsonOutPath = val;
    }
  }
  return opts;
}

export function summarizeSeries(values) {
  const finite = Array.isArray(values) ? values.filter((v) => typeof v === 'number' && Number.isFinite(v)) : [];
  if (!finite.length) {
    return {
      n: 0,
      count: 0,
      status: 'UNAVAILABLE',
      min: null,
      p50: null,
      p95: null,
      max: null,
      mean: null,
    };
  }
  const sum = finite.reduce((a, b) => a + b, 0);
  return {
    n: finite.length,
    count: finite.length,
    status: 'MEASURED',
    min: round(Math.min(...finite), 2),
    p50: round(percentile(finite, 0.5), 2),
    p95: round(percentile(finite, 0.95), 2),
    max: round(Math.max(...finite), 2),
    mean: round(sum / finite.length, 2),
  };
}

export function isSoftwareRendererString(str) {
  const s = String(str ?? '').trim();
  if (!s) return false;
  return SOFTWARE_RENDERER_PATTERNS.some((entry) => entry.rx.test(s));
}

function trimOrNull(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Fail-closed WebGL renderer classification (Issue #47).
 * Never treats missing, masked, generic, or software renderers as verified hardware GPU.
 */
export function classifyWebGLRenderer(info) {
  const version = trimOrNull(info?.version);
  const vendor = trimOrNull(info?.vendor);
  const renderer = trimOrNull(info?.renderer);
  const unmaskedVendor = trimOrNull(info?.unmaskedVendor);
  const unmaskedRenderer = trimOrNull(info?.unmaskedRenderer);

  const effectiveVendor = unmaskedVendor ?? vendor;
  const effectiveRenderer = unmaskedRenderer ?? renderer;
  const allStrings = [unmaskedRenderer, unmaskedVendor, renderer, vendor].filter(Boolean);

  const matchedSoftwareTokens = [];
  for (const entry of SOFTWARE_RENDERER_PATTERNS) {
    if (allStrings.some((s) => entry.rx.test(s))) {
      matchedSoftwareTokens.push(entry.token);
    }
  }

  if (matchedSoftwareTokens.length > 0) {
    return {
      classification: 'software',
      isSoftwareRenderer: true,
      isVerifiedHardware: false,
      hardwareEvidenceStatus: 'SOFTWARE_FALLBACK',
      version,
      vendor,
      renderer,
      unmaskedVendor,
      unmaskedRenderer,
      effectiveVendor,
      effectiveRenderer,
      unmaskedAvailable: Boolean(unmaskedRenderer),
      matchedSoftwareTokens,
      matchedHardwareVendor: null,
      reason: `Detected software/virtualized WebGL renderer (${matchedSoftwareTokens.join(', ')}): ${effectiveRenderer ?? 'unknown'}`,
    };
  }

  if (
    !unmaskedRenderer ||
    MASKED_GENERIC_RENDERER_RE.test(unmaskedRenderer) ||
    GENERIC_OR_AMBIGUOUS_RENDERER_TOKEN_RE.test(unmaskedRenderer)
  ) {
    return {
      classification: 'undisclosed',
      isSoftwareRenderer: false,
      isVerifiedHardware: false,
      hardwareEvidenceStatus: 'UNDISCLOSED_RENDERER',
      version,
      vendor,
      renderer,
      unmaskedVendor,
      unmaskedRenderer,
      effectiveVendor,
      effectiveRenderer,
      unmaskedAvailable: Boolean(unmaskedRenderer) && !MASKED_GENERIC_RENDERER_RE.test(unmaskedRenderer),
      matchedSoftwareTokens: [],
      matchedHardwareVendor: null,
      reason:
        'WEBGL_debug_renderer_info unmasked renderer is missing, masked, or generic/ambiguous; actual hardware GPU backing cannot be established',
    };
  }

  // Require positive hardware GPU identification on unmaskedRenderer itself (never vendor-only!)
  const hwMatch = VERIFIED_HARDWARE_GPU_PATTERNS.find((entry) => entry.rx.test(unmaskedRenderer));
  if (!hwMatch) {
    return {
      classification: 'undisclosed',
      isSoftwareRenderer: false,
      isVerifiedHardware: false,
      hardwareEvidenceStatus: 'UNDISCLOSED_RENDERER',
      version,
      vendor,
      renderer,
      unmaskedVendor,
      unmaskedRenderer,
      effectiveVendor,
      effectiveRenderer,
      unmaskedAvailable: true,
      matchedSoftwareTokens: [],
      matchedHardwareVendor: null,
      reason: `Disclosed renderer "${unmaskedRenderer}" does not match a verified hardware GPU family; failing closed`,
    };
  }

  return {
    classification: 'hardware',
    isSoftwareRenderer: false,
    isVerifiedHardware: true,
    hardwareEvidenceStatus: 'VERIFIED_HARDWARE',
    version,
    vendor,
    renderer,
    unmaskedVendor,
    unmaskedRenderer,
    effectiveVendor,
    effectiveRenderer,
    unmaskedAvailable: true,
    matchedSoftwareTokens: [],
    matchedHardwareVendor: hwMatch.vendor,
    reason: `Verified ${hwMatch.vendor} hardware WebGL renderer: ${unmaskedRenderer}`,
  };
}

/**
 * Analyze a sequential metric series across reset cycles for both hard budget breaches
 * and sustained growth patterns that final-only delta checks can miss.
 */
export function analyzeResourceSeries(values, options = {}) {
  const {
    name = 'metric',
    budget = 0,
    peakBudget = null,
    isGpuHandle = true,
    minSustainedTailDelta = isGpuHandle ? 1 : 5,
  } = options;

  const finite = Array.isArray(values)
    ? values.filter((v) => typeof v === 'number' && Number.isFinite(v))
    : [];
  const n = finite.length;

  if (n < 2) {
    return {
      name,
      n,
      status: 'UNAVAILABLE',
      first: n === 1 ? finite[0] : null,
      last: n === 1 ? finite[0] : null,
      min: n === 1 ? finite[0] : null,
      max: n === 1 ? finite[0] : null,
      netDelta: null,
      peakDelta: null,
      tailNetDelta: null,
      positiveSteps: 0,
      negativeSteps: 0,
      zeroSteps: 0,
      monotonicNonDecreasing: false,
      slopePerCycle: null,
      tailSlopePerCycle: null,
      budget,
      peakBudget,
      exceedsBudget: false,
      exceedsPeakBudget: false,
      sustainedGrowth: false,
      sustainedGrowthReason: null,
      passed: false,
      failureReasons: [`${name}: insufficient samples (n=${n}, need >= 2)`],
    };
  }

  const first = finite[0];
  const last = finite[n - 1];
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const netDelta = round(last - first, 3);
  const peakDelta = round(max - first, 3);
  const tailValues = n >= 3 ? finite.slice(1) : finite;
  const tailNetDelta = round(tailValues[tailValues.length - 1] - tailValues[0], 3);

  const diffs = [];
  for (let i = 0; i < n - 1; i++) {
    diffs.push(finite[i + 1] - finite[i]);
  }
  const positiveSteps = diffs.filter((d) => d > 0).length;
  const negativeSteps = diffs.filter((d) => d < 0).length;
  const zeroSteps = diffs.length - positiveSteps - negativeSteps;
  const monotonicNonDecreasing = negativeSteps === 0 && positiveSteps > 0;
  const intervals = diffs.length;
  const slopePerCycle = round(linearSlope(finite), 4);
  const tailSlopePerCycle = round(linearSlope(tailValues), 4);

  const exceedsBudget = netDelta > budget;
  const exceedsPeakBudget = peakBudget !== null && peakDelta > peakBudget;

  let sustainedGrowth = false;
  let sustainedGrowthReason = null;

  if (isGpuHandle) {
    // 1. Monotonic non-decreasing growth continuing past cycle 1 across >= 3 cycles
    if (
      intervals >= 3 &&
      netDelta > 0 &&
      tailNetDelta >= minSustainedTailDelta &&
      negativeSteps === 0 &&
      positiveSteps >= 3
    ) {
      sustainedGrowth = true;
      sustainedGrowthReason =
        `${name}: sustained monotonic growth (+${netDelta} over ${intervals} resets, tail +${tailNetDelta}, ${positiveSteps}/${intervals} increasing steps, slope +${slopePerCycle}/cycle)`;
    } else if (
      // 2. Sawtooth / noisy persistent upward leak (>= 70% increasing intervals, positive slopes)
      intervals >= 4 &&
      netDelta >= 3 &&
      tailNetDelta >= 2 &&
      positiveSteps >= Math.ceil(intervals * 0.7) &&
      positiveSteps > negativeSteps * 2 &&
      slopePerCycle > 0 &&
      tailSlopePerCycle > 0
    ) {
      sustainedGrowth = true;
      sustainedGrowthReason =
        `${name}: sustained upward drift (+${netDelta} over ${intervals} resets, tail +${tailNetDelta}, ${positiveSteps}/${intervals} positive steps, slope +${slopePerCycle}/cycle)`;
    }
  } else {
    // JS heap / DOM / listeners sustained leak detection
    if (
      intervals >= 3 &&
      negativeSteps === 0 &&
      positiveSteps >= 3 &&
      tailNetDelta > minSustainedTailDelta
    ) {
      sustainedGrowth = true;
      sustainedGrowthReason =
        `${name}: sustained monotonic growth (+${netDelta} over ${intervals} resets, tail +${tailNetDelta}, slope +${slopePerCycle}/cycle)`;
    } else if (
      intervals >= 4 &&
      positiveSteps >= Math.ceil(intervals * 0.75) &&
      positiveSteps > negativeSteps * 2 &&
      tailNetDelta > minSustainedTailDelta * 1.5 &&
      tailSlopePerCycle > 0
    ) {
      sustainedGrowth = true;
      sustainedGrowthReason =
        `${name}: sustained upward drift (+${netDelta} over ${intervals} resets, tail +${tailNetDelta}, slope +${slopePerCycle}/cycle)`;
    }
  }

  const failureReasons = [];
  if (exceedsBudget) {
    failureReasons.push(`${name}: netDelta=${netDelta} > ${budget} budget (n=${n})`);
  }
  if (exceedsPeakBudget) {
    failureReasons.push(`${name}: peakDelta=${peakDelta} > ${peakBudget} peak retention budget (n=${n})`);
  }
  if (sustainedGrowth && sustainedGrowthReason) {
    failureReasons.push(sustainedGrowthReason);
  }

  return {
    name,
    n,
    status: 'MEASURED',
    first: round(first, 3),
    last: round(last, 3),
    min: round(min, 3),
    max: round(max, 3),
    netDelta,
    peakDelta,
    tailNetDelta,
    positiveSteps,
    negativeSteps,
    zeroSteps,
    monotonicNonDecreasing,
    slopePerCycle,
    tailSlopePerCycle,
    budget,
    peakBudget,
    exceedsBudget,
    exceedsPeakBudget,
    sustainedGrowth,
    sustainedGrowthReason,
    passed: failureReasons.length === 0,
    failureReasons,
  };
}

function normalizeContextResources(raw) {
  const r = raw ?? {};
  const normalized = {
    liveBuffers: Number(r.liveBuffers ?? 0),
    liveVaos: Number(r.liveVaos ?? 0),
    liveTextures: Number(r.liveTextures ?? 0),
    livePrograms: Number(r.livePrograms ?? 0),
    liveFramebuffers: Number(r.liveFramebuffers ?? 0),
    liveRenderbuffers: Number(r.liveRenderbuffers ?? 0),
  };
  if (r.liveGeometries !== undefined && r.liveGeometries !== null) {
    normalized.liveGeometries = Number(r.liveGeometries);
  }
  return normalized;
}

function sumRetainedHandles(res) {
  let total = 0;
  for (const key of GPU_RESOURCE_KEYS) {
    if (typeof res[key] === 'number' && Number.isFinite(res[key])) {
      total += res[key];
    }
  }
  return total;
}

function listNonZeroRetained(res) {
  const parts = [];
  for (const key of GPU_RESOURCE_KEYS) {
    if (typeof res[key] === 'number' && res[key] > 0) {
      parts.push(`${key}=${res[key]}`);
    }
  }
  return parts;
}

/**
 * Probe ALL retired scenes/contexts independently (Issue #47).
 * Accepts either a list of context snapshots or a leak-series sample array containing `.glContexts`.
 * Catches early retired contexts retaining FBOs, RBOs, buffers/geometries, textures, VAOs, or programs
 * even when the latest active context appears clean.
 */
export function evaluateRetiredContexts(samplesOrContexts) {
  const byId = new Map();

  const ingestContext = (ctx, sampleLabel) => {
    if (!ctx || typeof ctx !== 'object') return;
    const id = ctx.id ?? `ctx_${byId.size + 1}`;
    const role = ctx.role === 'active' || ctx.active === true ? 'active' : 'retired';
    const resources = normalizeContextResources(ctx.resources ?? ctx);
    const totalRetainedHandles = sumRetainedHandles(resources);

    let entry = byId.get(id);
    if (!entry) {
      entry = {
        id,
        everRetired: false,
        latestRole: role,
        contextLost: Boolean(ctx.contextLost),
        canvasConnected: Boolean(ctx.canvasConnected),
        hasDrawn: Boolean(ctx.hasDrawn),
        lastObservedLabel: sampleLabel ?? null,
        latestResources: resources,
        latestTotalHandles: totalRetainedHandles,
        maxRetiredHandles: 0,
        worstRetiredResources: null,
        worstRetiredLabel: null,
      };
      byId.set(id, entry);
    }

    entry.latestRole = role;
    entry.contextLost = Boolean(ctx.contextLost);
    entry.canvasConnected = Boolean(ctx.canvasConnected);
    entry.hasDrawn = entry.hasDrawn || Boolean(ctx.hasDrawn);
    entry.lastObservedLabel = sampleLabel ?? entry.lastObservedLabel;
    entry.latestResources = resources;
    entry.latestTotalHandles = totalRetainedHandles;

    if (role === 'retired') {
      entry.everRetired = true;
      if (totalRetainedHandles >= entry.maxRetiredHandles) {
        entry.maxRetiredHandles = totalRetainedHandles;
        entry.worstRetiredResources = resources;
        entry.worstRetiredLabel = sampleLabel ?? entry.worstRetiredLabel;
      }
    }
  };

  if (Array.isArray(samplesOrContexts)) {
    const looksLikeSamples = samplesOrContexts.some(
      (item) => item && typeof item === 'object' && Array.isArray(item.glContexts)
    );
    if (looksLikeSamples) {
      for (const sample of samplesOrContexts) {
        for (const ctx of sample.glContexts ?? []) {
          ingestContext(ctx, sample.label ?? null);
        }
      }
    } else {
      for (const ctx of samplesOrContexts) {
        ingestContext(ctx, 'snapshot');
      }
    }
  }

  const all = [...byId.values()];
  const activeContextIds = all.filter((c) => c.latestRole === 'active').map((c) => c.id);
  const retiredEntries = all.filter((c) => c.latestRole === 'retired' || c.everRetired);

  const retiredContexts = [];
  const leakingRetiredContextIds = [];
  const failures = [];

  for (const ctx of retiredEntries) {
    // Check retained live GPU handles while retired (latest state if still retired, else worst retired state)
    const relevantResources =
      ctx.latestRole === 'retired' ? ctx.latestResources : ctx.worstRetiredResources ?? ctx.latestResources;
    const retainedCount = sumRetainedHandles(relevantResources);
    const nonZero = listNonZeroRetained(relevantResources);
    const leaked = retainedCount > 0;

    let failureReason = null;
    if (leaked) {
      leakingRetiredContextIds.push(ctx.id);
      const stateTag = ctx.contextLost ? 'undisposed-before-context-loss' : 'live-retired-context';
      failureReason =
        `retired context #${ctx.id} (${stateTag}, canvasConnected=${ctx.canvasConnected}, observed@${ctx.lastObservedLabel ?? 'snapshot'}) ` +
        `retained ${retainedCount} GPU handles: ${nonZero.join(', ')}`;
      failures.push(failureReason);
    }

    retiredContexts.push({
      id: ctx.id,
      role: ctx.latestRole,
      contextLost: ctx.contextLost,
      canvasConnected: ctx.canvasConnected,
      hasDrawn: ctx.hasDrawn,
      lastObservedLabel: ctx.lastObservedLabel,
      resources: relevantResources,
      totalRetainedHandles: retainedCount,
      passed: !leaked,
      failureReason,
    });
  }

  return {
    totalContextsObserved: all.length,
    activeContextIds,
    retiredContextIds: retiredContexts.map((c) => c.id),
    retiredContexts,
    leakingRetiredContextIds,
    passed: failures.length === 0,
    failures,
  };
}

function aggregateSampleGlResources(sample) {
  if (Array.isArray(sample?.glContexts) && sample.glContexts.length > 0) {
    const totals = {
      liveBuffers: 0,
      liveVaos: 0,
      liveTextures: 0,
      livePrograms: 0,
      liveFramebuffers: 0,
      liveRenderbuffers: 0,
    };
    let hasGeometries = false;
    let totalGeometries = 0;
    for (const ctx of sample.glContexts) {
      const r = normalizeContextResources(ctx.resources ?? ctx);
      totals.liveBuffers += r.liveBuffers;
      totals.liveVaos += r.liveVaos;
      totals.liveTextures += r.liveTextures;
      totals.livePrograms += r.livePrograms;
      totals.liveFramebuffers += r.liveFramebuffers;
      totals.liveRenderbuffers += r.liveRenderbuffers;
      if (r.liveGeometries !== undefined) {
        hasGeometries = true;
        totalGeometries += r.liveGeometries;
      }
    }
    if (hasGeometries) totals.liveGeometries = totalGeometries;
    return totals;
  }
  if (sample?.gl && typeof sample.gl === 'object') {
    return normalizeContextResources(sample.gl);
  }
  return null;
}

/**
 * Full memory, DOM, event-listener, WebGL resource-disposal & retired-context evaluator.
 * Exported for deterministic unit testing in tests/harness/perf-baseline.test.mjs.
 */
export function evaluateMemoryAndDisposal(samples, customBudgets = {}) {
  const budgets = { ...DEFAULT_DISPOSAL_BUDGETS, ...customBudgets };
  const sampleList = Array.isArray(samples) ? samples : [];
  const sampleCount = sampleList.length;
  const cycles = Math.max(0, sampleCount - 1);
  const failures = [];

  if (sampleCount < 2) {
    return {
      cycles,
      sampleCount,
      deltasPostWarmup: null,
      seriesAnalysis: null,
      retiredContextsAudit: evaluateRetiredContexts(sampleList),
      passed: false,
      failures: [`Insufficient memory/disposal samples (n=${sampleCount}, require >= 2)`],
    };
  }

  const aggregatedGl = sampleList.map((s) => aggregateSampleGlResources(s));
  const missingGl = aggregatedGl.some((g) => g === null);
  if (missingGl) {
    failures.push('Missing WebGL resource snapshot in one or more leak samples');
  }

  const hasGeometries = aggregatedGl.some((g) => g && g.liveGeometries !== undefined);

  const seriesSpec = [
    {
      key: 'jsHeapUsedMB',
      deltaKey: 'jsHeapUsedDeltaMB',
      values: sampleList.map((s) => s.jsHeapUsedMB),
      budget: budgets.jsHeapUsedDeltaMB,
      peakBudget: null,
      isGpuHandle: false,
      minSustainedTailDelta: 3,
    },
    {
      key: 'domNodes',
      deltaKey: 'domNodesDelta',
      values: sampleList.map((s) => s.domNodes),
      budget: budgets.domNodesDelta,
      peakBudget: null,
      isGpuHandle: false,
      minSustainedTailDelta: 6,
    },
    {
      key: 'jsEventListeners',
      deltaKey: 'jsEventListenersDelta',
      values: sampleList.map((s) => s.jsEventListeners),
      budget: budgets.jsEventListenersDelta,
      peakBudget: null,
      isGpuHandle: false,
      minSustainedTailDelta: 10,
    },
  ];

  if (!missingGl) {
    seriesSpec.push(
      {
        key: 'liveBuffers',
        deltaKey: 'liveBuffersDelta',
        values: aggregatedGl.map((g) => g.liveBuffers),
        budget: budgets.liveBuffersDelta,
        peakBudget: budgets.peakBuffersDelta,
        isGpuHandle: true,
      },
      {
        key: 'liveVaos',
        deltaKey: 'liveVaosDelta',
        values: aggregatedGl.map((g) => g.liveVaos),
        budget: budgets.liveVaosDelta,
        peakBudget: budgets.peakVaosDelta,
        isGpuHandle: true,
      },
      ...(hasGeometries
        ? [
            {
              key: 'liveGeometries',
              deltaKey: 'liveGeometriesDelta',
              values: aggregatedGl.map((g) => g.liveGeometries ?? 0),
              budget: budgets.liveGeometriesDelta,
              peakBudget: budgets.peakGeometriesDelta,
              isGpuHandle: true,
            },
          ]
        : []),
      {
        key: 'liveTextures',
        deltaKey: 'liveTexturesDelta',
        values: aggregatedGl.map((g) => g.liveTextures),
        budget: budgets.liveTexturesDelta,
        peakBudget: budgets.peakTexturesDelta,
        isGpuHandle: true,
      },
      {
        key: 'livePrograms',
        deltaKey: 'liveProgramsDelta',
        values: aggregatedGl.map((g) => g.livePrograms),
        budget: budgets.liveProgramsDelta,
        peakBudget: budgets.peakProgramsDelta,
        isGpuHandle: true,
      },
      {
        key: 'liveFramebuffers',
        deltaKey: 'liveFramebuffersDelta',
        values: aggregatedGl.map((g) => g.liveFramebuffers),
        budget: budgets.liveFramebuffersDelta,
        peakBudget: budgets.peakFramebuffersDelta,
        isGpuHandle: true,
      },
      {
        key: 'liveRenderbuffers',
        deltaKey: 'liveRenderbuffersDelta',
        values: aggregatedGl.map((g) => g.liveRenderbuffers),
        budget: budgets.liveRenderbuffersDelta,
        peakBudget: budgets.peakRenderbuffersDelta,
        isGpuHandle: true,
      }
    );
  }

  const seriesAnalysis = {};
  const deltasPostWarmup = {};
  for (const spec of seriesSpec) {
    const analysis = analyzeResourceSeries(spec.values, {
      name: spec.key,
      budget: spec.budget,
      peakBudget: spec.peakBudget,
      isGpuHandle: spec.isGpuHandle,
      minSustainedTailDelta: spec.minSustainedTailDelta,
    });
    seriesAnalysis[spec.key] = analysis;
    deltasPostWarmup[spec.deltaKey] = analysis.netDelta;
    if (!analysis.passed) {
      failures.push(...analysis.failureReasons);
    }
  }

  const retiredContextsAudit = evaluateRetiredContexts(sampleList);
  if (!retiredContextsAudit.passed) {
    failures.push(...retiredContextsAudit.failures);
  }

  return {
    cycles,
    sampleCount,
    deltasPostWarmup,
    seriesAnalysis,
    retiredContextsAudit,
    passed: failures.length === 0,
    failures,
  };
}

/**
 * Evaluate a single renderer profile into an explicit PASS | FAIL | UNAVAILABLE verdict.
 */
export function evaluateRendererProfileVerdict(profileInput) {
  const {
    profileId,
    classification,
    launchError = null,
    coldLoad2D = null,
    frameAndDrawCalls = null,
    workerSeekLiveBrowser = null,
    memoryEvaluation = null,
    performanceBudgets = DEFAULT_PERFORMANCE_BUDGETS,
    errors = { consoleErrors: [], pageErrors: [], cspViolations: [] },
  } = profileInput;

  const budgets = { ...DEFAULT_PERFORMANCE_BUDGETS, ...performanceBudgets };
  const isHardwareProfile = profileId === 'hardware';

  if (launchError) {
    const isVerifiedHw = Boolean(isHardwareProfile && classification?.isVerifiedHardware);
    const reason = `Profile "${profileId}" failed during execution: ${launchError}`;
    return {
      verdict: isHardwareProfile && !isVerifiedHw ? 'UNAVAILABLE' : 'FAIL',
      hardwareVerified: isVerifiedHw,
      gatesPassed: false,
      statusReason: reason,
      evaluatedBudgets: [],
      unavailableMetrics: ['coldLoad', 'frameAndDrawCalls', 'workerSeekLiveBrowser', 'memoryAndDisposal'],
      untestedBudgets: isHardwareProfile
        ? ['hardware_desktop_60fps_p95_20ms', 'hardware_mobile_30fps_p95_40ms', 'hardware_webgl_disposal']
        : ['software_webgl_disposal', 'worker_seek_throughput'],
      limitations: [reason],
      gateFailures: [reason],
    };
  }

  if (isHardwareProfile && !classification?.isVerifiedHardware) {
    const statusTag = classification?.hardwareEvidenceStatus ?? 'UNDISCLOSED_RENDERER';
    const reason =
      `Hardware GPU profile UNAVAILABLE (${statusTag}): ${classification?.reason ?? 'renderer could not be verified as hardware'}`;
    return {
      verdict: 'UNAVAILABLE',
      hardwareVerified: false,
      gatesPassed: false,
      statusReason: reason,
      evaluatedBudgets: [],
      unavailableMetrics: ['hardware_frame_time_p50_p95', 'hardware_draw_calls', 'hardware_webgl_disposal'],
      untestedBudgets: [
        'hardware_desktop_60fps_p95_20ms',
        'hardware_mobile_30fps_p95_40ms',
        'physical_mobile_devices',
        'cross_browser_firefox_webkit',
      ],
      limitations: [
        reason,
        'Software/virtualized or undisclosed WebGL renderers are never accepted as hardware GPU evidence.',
      ],
      gateFailures: [reason],
    };
  }

  const gateFailures = [];
  const unavailableMetrics = [];
  const evaluatedBudgets = [];

  if ((errors?.consoleErrors?.length ?? 0) > 0) {
    gateFailures.push(`consoleErrors=${errors.consoleErrors.length}`);
  }
  if ((errors?.pageErrors?.length ?? 0) > 0) {
    gateFailures.push(`pageErrors=${errors.pageErrors.length}`);
  }
  if ((errors?.cspViolations?.length ?? 0) > 0) {
    gateFailures.push(`cspViolations=${errors.cspViolations.length}`);
  }
  if ((coldLoad2D?.errors?.length ?? 0) > 0) {
    gateFailures.push(`coldLoad2DErrors=${coldLoad2D.errors.length}`);
  }
  if ((coldLoad2D?.lazy3dFetched?.length ?? 0) > 0) {
    gateFailures.push(`coldLoad2D fetched 3D chunks: ${coldLoad2D.lazy3dFetched.join(', ')}`);
  }

  if (frameAndDrawCalls && typeof frameAndDrawCalls === 'object' && Object.keys(frameAndDrawCalls).length > 0) {
    if (isHardwareProfile) {
      evaluatedBudgets.push('hardware_desktop_60fps_p95_20ms');
    }
    for (const [sceneKey, windowStats] of Object.entries(frameAndDrawCalls)) {
      const n = windowStats?.frameTimeMs?.n ?? windowStats?.frameTimeMs?.count ?? 0;
      const p95 = windowStats?.frameTimeMs?.p95;
      if (n <= 0 || windowStats?.frameTimeMs?.status === 'UNAVAILABLE' || typeof p95 !== 'number' || !Number.isFinite(p95)) {
        unavailableMetrics.push(`frameAndDrawCalls.${sceneKey}`);
        gateFailures.push(`frameAndDrawCalls.${sceneKey}: unavailable frame-time series (n=${n})`);
      } else if (isHardwareProfile && p95 > budgets.hardwareDesktopFrameP95Ms) {
        gateFailures.push(
          `frameAndDrawCalls.${sceneKey}: hardware frameTimeMs.p95=${p95}ms > ${budgets.hardwareDesktopFrameP95Ms}ms desktop 60fps budget (n=${n})`
        );
      }
    }
  } else {
    unavailableMetrics.push('frameAndDrawCalls');
    gateFailures.push('frameAndDrawCalls missing');
  }

  if (workerSeekLiveBrowser && typeof workerSeekLiveBrowser === 'object' && Object.keys(workerSeekLiveBrowser).length > 0) {
    evaluatedBudgets.push('worker_seek_30d_p95_60s');
    for (const [seekKey, seekStats] of Object.entries(workerSeekLiveBrowser)) {
      const n = seekStats?.n ?? seekStats?.latencyMs?.n ?? seekStats?.latencyMs?.count ?? 0;
      const p95 = seekStats?.latencyMs?.p95;
      if (n <= 0 || seekStats?.status === 'UNAVAILABLE' || seekStats?.latencyMs?.status === 'UNAVAILABLE' || typeof p95 !== 'number' || !Number.isFinite(p95)) {
        unavailableMetrics.push(`workerSeekLiveBrowser.${seekKey}`);
        gateFailures.push(`workerSeekLiveBrowser.${seekKey}: unavailable seek latency series (n=${n})`);
      } else if ((seekStats.days === 30 || /30d$/i.test(seekKey)) && p95 > budgets.workerSeek30dP95Ms) {
        gateFailures.push(
          `workerSeekLiveBrowser.${seekKey}: 30d seek p95=${p95}ms > ${budgets.workerSeek30dP95Ms}ms budget (n=${n})`
        );
      }
    }
  } else {
    unavailableMetrics.push('workerSeekLiveBrowser');
    gateFailures.push('workerSeekLiveBrowser missing');
  }

  if (!memoryEvaluation) {
    unavailableMetrics.push('memoryAndDisposal');
    gateFailures.push('memoryAndDisposal evaluation missing');
  } else {
    evaluatedBudgets.push('memory_and_webgl_disposal_and_retired_contexts');
    if (!memoryEvaluation.passed) {
      gateFailures.push(...(memoryEvaluation.failures ?? ['memoryAndDisposal failed']));
    }
  }

  const untestedBudgets = isHardwareProfile
    ? ['mobile_hardware_30fps_p95_40ms', 'physical_mobile_devices', 'cross_browser_firefox_webkit']
    : [
        'hardware_desktop_60fps_p95_20ms',
        'hardware_mobile_30fps_p95_40ms',
        'physical_mobile_devices',
        'cross_browser_firefox_webkit',
      ];

  const limitations = isHardwareProfile
    ? [
        'Desktop headless Chromium hardware GPU run only; physical mobile devices, Firefox, and Safari/WebKit remain untested here.',
      ]
    : [
        `Software WebGL2 profile (${classification?.effectiveRenderer ?? 'SwiftShader'}); NOT hardware GPU evidence.`,
        'Hardware GPU frame-time budgets (desktop 60 fps / p95 <= 20 ms, mobile 30 fps / p95 <= 40 ms) are UNTESTED in software mode.',
      ];

  const passed = gateFailures.length === 0;
  return {
    verdict: passed ? 'PASS' : 'FAIL',
    hardwareVerified: Boolean(isHardwareProfile && classification?.isVerifiedHardware),
    gatesPassed: passed,
    statusReason: passed
      ? isHardwareProfile
        ? `Verified hardware GPU profile passed (${classification.effectiveRenderer})`
        : 'Software WebGL2 parity profile passed (hardware GPU budgets untested)'
      : `Profile "${profileId}" failed: ${gateFailures.join('; ')}`,
    evaluatedBudgets,
    unavailableMetrics,
    untestedBudgets,
    limitations,
    gateFailures,
  };
}

/**
 * Fail-closed overall report evaluation across requested --renderer mode (Issue #47).
 * Ensures `--renderer both` NEVER turns an unavailable hardware profile into an overall PASS.
 */
export function evaluateOverallPerfReport({ rendererMode, bundle, profiles }) {
  const requiredIds =
    rendererMode === 'both'
      ? ['swiftshader', 'hardware']
      : rendererMode === 'hardware'
        ? ['hardware']
        : ['swiftshader'];

  const byId = new Map((profiles ?? []).map((p) => [p.profileId, p]));
  const passedProfiles = [];
  const failedProfiles = [];
  const unavailableProfiles = [];
  const unavailableMetrics = [];
  const untestedBudgets = new Set();
  const limitations = [];
  const reasons = [];

  if (!bundle?.summary?.withinBudget) {
    reasons.push(
      `Bundle exceeds compressed budget (${bundle?.summary?.allRuntimeGzipKB ?? 'unknown'} kB > ${bundle?.summary?.roadmapBudgetGzipKB ?? 5000} kB)`
    );
  }

  for (const id of requiredIds) {
    const p = byId.get(id);
    if (!p) {
      unavailableProfiles.push(id);
      unavailableMetrics.push(`profile.${id}`);
      reasons.push(`Required profile "${id}" did not produce results (UNAVAILABLE)`);
      continue;
    }

    for (const m of p.unavailableMetrics ?? []) unavailableMetrics.push(`${id}:${m}`);
    for (const b of p.untestedBudgets ?? []) untestedBudgets.add(b);
    for (const l of p.limitations ?? []) limitations.push(l);

    if (id === 'hardware' && !p.hardwareVerified) {
      unavailableProfiles.push(id);
      reasons.push(p.statusReason ?? 'Hardware GPU profile UNAVAILABLE');
    } else if (p.verdict === 'PASS' && p.gatesPassed === true) {
      passedProfiles.push(id);
    } else if (p.verdict === 'UNAVAILABLE') {
      unavailableProfiles.push(id);
      reasons.push(p.statusReason ?? `Profile "${id}" UNAVAILABLE`);
    } else {
      failedProfiles.push(id);
      reasons.push(p.statusReason ?? `Profile "${id}" FAILED`);
    }
  }

  let hardwareGpuStatus;
  if (rendererMode === 'swiftshader') {
    hardwareGpuStatus = 'UNTESTED';
    untestedBudgets.add('hardware_desktop_60fps_p95_20ms');
    untestedBudgets.add('hardware_mobile_30fps_p95_40ms');
  } else {
    const hw = byId.get('hardware');
    if (hw && hw.hardwareVerified && hw.verdict === 'PASS') {
      hardwareGpuStatus = 'VERIFIED_PASS';
    } else if (hw && hw.hardwareVerified && hw.verdict === 'FAIL') {
      hardwareGpuStatus = 'VERIFIED_FAIL';
    } else {
      hardwareGpuStatus = 'UNAVAILABLE';
    }
  }

  let overallVerdict;
  let overallPassed;
  if (!bundle?.summary?.withinBudget || failedProfiles.length > 0) {
    overallVerdict = 'FAIL';
    overallPassed = false;
  } else if (unavailableProfiles.length > 0) {
    overallVerdict = 'UNAVAILABLE';
    overallPassed = false;
  } else if (passedProfiles.length === requiredIds.length) {
    overallVerdict = 'PASS';
    overallPassed = true;
  } else {
    overallVerdict = 'FAIL';
    overallPassed = false;
  }

  return {
    rendererMode,
    requiredProfiles: requiredIds,
    overallVerdict,
    overallPassed,
    hardwareGpuStatus,
    passedProfiles,
    failedProfiles,
    unavailableProfiles,
    unavailableMetrics,
    untestedBudgets: [...untestedBudgets],
    limitations: [...new Set(limitations)],
    reasons,
  };
}

function startStaticServer(rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    let rel = pathname.startsWith('/') ? pathname.slice(1) : pathname;
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';

    const target = path.resolve(resolvedRoot, rel);
    if (!target.startsWith(resolvedRoot + path.sep) && target !== resolvedRoot) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (target.endsWith('.map') || path.basename(target) === '_headers') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isHashedAsset =
      rel.startsWith('assets/') && /-[A-Za-z0-9_-]{8,}\./.test(path.basename(target));

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': STRICT_CSP,
      Vary: 'Accept-Encoding',
    };

    const raw = fs.readFileSync(target);
    const acceptEncoding = req.headers['accept-encoding'] ?? '';
    if (acceptEncoding.includes('gzip') && raw.length > 256) {
      const gz = zlib.gzipSync(raw);
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gz.length);
      res.writeHead(200, headers);
      res.end(gz);
    } else {
      headers['Content-Length'] = String(raw.length);
      res.writeHead(200, headers);
      res.end(raw);
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind local static perf server'));
        return;
      }
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}/`,
      });
    });
  });
}

function analyzeDistBundle(rootDir) {
  const indexHtmlPath = path.join(rootDir, 'index.html');
  assert.ok(fs.existsSync(indexHtmlPath), `Missing ${indexHtmlPath} — run npm run build first`);
  const htmlText = fs.readFileSync(indexHtmlPath, 'utf8');

  const eagerRefs = new Set();
  for (const m of htmlText.matchAll(/(?:src|href)="([^"]+)"/g)) {
    eagerRefs.add(path.basename(m[1]));
  }

  const measureFile = (absPath, relPath) => {
    const buf = fs.readFileSync(absPath);
    const gz = zlib.gzipSync(buf, { level: 9 });
    return {
      file: relPath.replace(/\\/g, '/'),
      rawBytes: buf.length,
      gzipBytes: gz.length,
      rawKB: round(buf.length / 1000, 2),
      gzipKB: round(gz.length / 1000, 2),
    };
  };

  const groups = {
    eagerShell: [],
    worker: [],
    lazy3d: [],
    lazyExporters: [],
    hiddenSourceMaps: [],
    other: [],
  };

  for (const topFile of ['index.html', 'favicon.svg']) {
    const p = path.join(rootDir, topFile);
    if (fs.existsSync(p)) {
      groups.eagerShell.push(measureFile(p, topFile));
    }
  }

  const assetsDir = path.join(rootDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    const entries = fs.readdirSync(assetsDir).sort();
    for (const name of entries) {
      const abs = path.join(assetsDir, name);
      if (!fs.statSync(abs).isFile()) continue;
      const entry = measureFile(abs, `assets/${name}`);
      if (name.endsWith('.map')) {
        groups.hiddenSourceMaps.push(entry);
      } else if (name.startsWith('simulation.worker-') || name.startsWith('compute.worker-')) {
        groups.worker.push(entry);
      } else if (/^(?:STLExporter|OBJExporter)-/.test(name)) {
        groups.lazyExporters.push(entry);
      } else if (
        /^(?:StudioScene|ShowcaseShell|MicroEetScene3D|SpatialLossCallouts3D|sharedHardware|vendor-r3f|vendor-three)-/.test(
          name
        )
      ) {
        groups.lazy3d.push(entry);
      } else if (eagerRefs.has(name)) {
        groups.eagerShell.push(entry);
      } else {
        groups.other.push(entry);
      }
    }
  }

  const sumGroup = (list) => ({
    files: list.length,
    rawBytes: list.reduce((a, b) => a + b.rawBytes, 0),
    gzipBytes: list.reduce((a, b) => a + b.gzipBytes, 0),
    rawKB: round(list.reduce((a, b) => a + b.rawBytes, 0) / 1000, 2),
    gzipKB: round(list.reduce((a, b) => a + b.gzipBytes, 0) / 1000, 2),
  });

  const totals = {
    eagerShell: sumGroup(groups.eagerShell),
    worker: sumGroup(groups.worker),
    lazy3d: sumGroup(groups.lazy3d),
    lazyExporters: sumGroup(groups.lazyExporters),
    other: sumGroup(groups.other),
    hiddenSourceMaps: sumGroup(groups.hiddenSourceMaps),
  };

  const total2DRuntimeGzipBytes = totals.eagerShell.gzipBytes + totals.worker.gzipBytes;
  const total3DRuntimeGzipBytes = total2DRuntimeGzipBytes + totals.lazy3d.gzipBytes;
  const totalAllRuntimeGzipBytes =
    total3DRuntimeGzipBytes + totals.lazyExporters.gzipBytes + totals.other.gzipBytes;

  return {
    groups,
    totals,
    summary: {
      twoDInitialGzipKB: round(total2DRuntimeGzipBytes / 1000, 2),
      threeDInitialGzipKB: round(total3DRuntimeGzipBytes / 1000, 2),
      allRuntimeGzipKB: round(totalAllRuntimeGzipBytes / 1000, 2),
      roadmapBudgetGzipKB: 5000,
      withinBudget: totalAllRuntimeGzipBytes <= 5_000_000,
    },
  };
}

/**
 * Injected via page.addInitScript BEFORE app scripts execute.
 * Instruments WebGL2RenderingContext.prototype cleanly (zero src/ modifications)
 * to observe exact per-frame draw calls, triangles, renderer identity, and
 * independent GPU resource counts across EVERY created context (active AND retired).
 */
function installWebGLProbeScript() {
  const contexts = [];
  const stateByGl = new WeakMap();

  function getOrCreateState(gl) {
    let st = stateByGl.get(gl);
    if (!st) {
      let unmaskedVendor = null;
      let unmaskedRenderer = null;
      try {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        if (ext) {
          unmaskedVendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL);
          unmaskedRenderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        }
      } catch {
        // Ignore restricted extension queries
      }
      st = {
        gl,
        id: contexts.length + 1,
        createdAtMs: performance.now(),
        version: gl.getParameter(gl.VERSION),
        vendor: gl.getParameter(gl.VENDOR),
        renderer: gl.getParameter(gl.RENDERER),
        unmaskedVendor,
        unmaskedRenderer,
        boundFramebuffer: null,
        curFrame: { total: 0, main: 0, offscreen: 0, instanced: 0, triangles: 0 },
        lastFrame: { total: 0, main: 0, offscreen: 0, instanced: 0, triangles: 0 },
        hasDrawn: false,
        handles: {
          buffers: new WeakSet(),
          textures: new WeakSet(),
          programs: new WeakSet(),
          vaos: new WeakSet(),
          framebuffers: new WeakSet(),
          renderbuffers: new WeakSet(),
        },
        counts: {
          liveBuffers: 0,
          buffersCreated: 0,
          buffersDeleted: 0,
          liveTextures: 0,
          texturesCreated: 0,
          texturesDeleted: 0,
          livePrograms: 0,
          programsCreated: 0,
          programsDeleted: 0,
          liveVaos: 0,
          vaosCreated: 0,
          vaosDeleted: 0,
          liveFramebuffers: 0,
          framebuffersCreated: 0,
          framebuffersDeleted: 0,
          liveRenderbuffers: 0,
          renderbuffersCreated: 0,
          renderbuffersDeleted: 0,
        },
      };
      stateByGl.set(gl, st);
      contexts.push(st);
    }
    return st;
  }

  function triangleCount(gl, mode, count, instanceCount) {
    let tris = 0;
    if (mode === gl.TRIANGLES) tris = Math.floor(count / 3);
    else if (mode === gl.TRIANGLE_STRIP || mode === gl.TRIANGLE_FAN) tris = Math.max(0, count - 2);
    return tris * Math.max(1, instanceCount);
  }

  function wrapProto(proto) {
    if (!proto || proto.__mfcProbed) return;
    proto.__mfcProbed = true;

    const origBindFramebuffer = proto.bindFramebuffer;
    if (origBindFramebuffer) {
      proto.bindFramebuffer = function (target, fb) {
        const st = getOrCreateState(this);
        if (target === this.FRAMEBUFFER || target === this.DRAW_FRAMEBUFFER) {
          st.boundFramebuffer = fb;
        }
        return origBindFramebuffer.call(this, target, fb);
      };
    }

    const recordDraw = (gl, mode, count, instanceCount, isInstanced) => {
      const st = getOrCreateState(gl);
      st.hasDrawn = true;
      st.curFrame.total += 1;
      if (st.boundFramebuffer === null) st.curFrame.main += 1;
      else st.curFrame.offscreen += 1;
      if (isInstanced) st.curFrame.instanced += 1;
      st.curFrame.triangles += triangleCount(gl, mode, count, instanceCount);
    };

    const origDrawArrays = proto.drawArrays;
    if (origDrawArrays) {
      proto.drawArrays = function (mode, first, count) {
        recordDraw(this, mode, count, 1, false);
        return origDrawArrays.call(this, mode, first, count);
      };
    }

    const origDrawElements = proto.drawElements;
    if (origDrawElements) {
      proto.drawElements = function (mode, count, type, offset) {
        recordDraw(this, mode, count, 1, false);
        return origDrawElements.call(this, mode, count, type, offset);
      };
    }

    const origDrawArraysInstanced = proto.drawArraysInstanced;
    if (origDrawArraysInstanced) {
      proto.drawArraysInstanced = function (mode, first, count, instanceCount) {
        recordDraw(this, mode, count, instanceCount, true);
        return origDrawArraysInstanced.call(this, mode, first, count, instanceCount);
      };
    }

    const origDrawElementsInstanced = proto.drawElementsInstanced;
    if (origDrawElementsInstanced) {
      proto.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
        recordDraw(this, mode, count, instanceCount, true);
        return origDrawElementsInstanced.call(this, mode, count, type, offset, instanceCount);
      };
    }

    const origDrawRangeElements = proto.drawRangeElements;
    if (origDrawRangeElements) {
      proto.drawRangeElements = function (mode, start, end, count, type, offset) {
        recordDraw(this, mode, count, 1, false);
        return origDrawRangeElements.call(this, mode, start, end, count, type, offset);
      };
    }

    const wrapLifecycle = (createFn, deleteFn, setKey, liveKey, createdKey, deletedKey) => {
      const origCreate = proto[createFn];
      const origDelete = proto[deleteFn];
      if (origCreate) {
        proto[createFn] = function (...args) {
          const obj = origCreate.apply(this, args);
          if (obj) {
            const st = getOrCreateState(this);
            st.handles[setKey].add(obj);
            st.counts[createdKey] += 1;
            st.counts[liveKey] += 1;
          }
          return obj;
        };
      }
      if (origDelete) {
        proto[deleteFn] = function (obj) {
          if (obj) {
            const st = getOrCreateState(this);
            if (st.handles[setKey].has(obj)) {
              st.handles[setKey].delete(obj);
              st.counts[deletedKey] += 1;
              st.counts[liveKey] = Math.max(0, st.counts[liveKey] - 1);
            }
          }
          return origDelete.call(this, obj);
        };
      }
    };

    wrapLifecycle('createBuffer', 'deleteBuffer', 'buffers', 'liveBuffers', 'buffersCreated', 'buffersDeleted');
    wrapLifecycle('createTexture', 'deleteTexture', 'textures', 'liveTextures', 'texturesCreated', 'texturesDeleted');
    wrapLifecycle('createProgram', 'deleteProgram', 'programs', 'livePrograms', 'programsCreated', 'programsDeleted');
    wrapLifecycle('createVertexArray', 'deleteVertexArray', 'vaos', 'liveVaos', 'vaosCreated', 'vaosDeleted');
    wrapLifecycle(
      'createFramebuffer',
      'deleteFramebuffer',
      'framebuffers',
      'liveFramebuffers',
      'framebuffersCreated',
      'framebuffersDeleted'
    );
    wrapLifecycle(
      'createRenderbuffer',
      'deleteRenderbuffer',
      'renderbuffers',
      'liveRenderbuffers',
      'renderbuffersCreated',
      'renderbuffersDeleted'
    );
  }

  if (typeof WebGL2RenderingContext !== 'undefined') {
    wrapProto(WebGL2RenderingContext.prototype);
  }
  if (typeof WebGLRenderingContext !== 'undefined') {
    wrapProto(WebGLRenderingContext.prototype);
  }

  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = origGetContext.call(this, type, attrs);
    if (ctx && (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl')) {
      getOrCreateState(ctx);
    }
    return ctx;
  };

  let activeSampler = null;
  let lastRafTs = null;

  function isCtxLost(c) {
    try {
      return typeof c.gl.isContextLost === 'function' ? Boolean(c.gl.isContextLost()) : false;
    } catch {
      return true;
    }
  }

  function isCanvasConnected(c) {
    try {
      return Boolean(c.gl.canvas && c.gl.canvas.isConnected);
    } catch {
      return false;
    }
  }

  function getActiveContext() {
    for (let i = contexts.length - 1; i >= 0; i--) {
      const c = contexts[i];
      if (c.hasDrawn && isCanvasConnected(c) && !isCtxLost(c)) return c;
    }
    for (let i = contexts.length - 1; i >= 0; i--) {
      const c = contexts[i];
      if (isCanvasConnected(c) && !isCtxLost(c)) return c;
    }
    for (let i = contexts.length - 1; i >= 0; i--) {
      if (contexts[i].hasDrawn) return contexts[i];
    }
    return contexts[contexts.length - 1] ?? null;
  }

  function sumCountMap(list) {
    const out = {
      liveBuffers: 0,
      buffersCreated: 0,
      buffersDeleted: 0,
      liveTextures: 0,
      texturesCreated: 0,
      texturesDeleted: 0,
      livePrograms: 0,
      programsCreated: 0,
      programsDeleted: 0,
      liveVaos: 0,
      vaosCreated: 0,
      vaosDeleted: 0,
      liveFramebuffers: 0,
      framebuffersCreated: 0,
      framebuffersDeleted: 0,
      liveRenderbuffers: 0,
      renderbuffersCreated: 0,
      renderbuffersDeleted: 0,
    };
    for (const c of list) {
      for (const k of Object.keys(out)) {
        out[k] += c.counts[k] ?? 0;
      }
    }
    return out;
  }

  function rafBoundary(now) {
    const active = getActiveContext();
    for (const c of contexts) {
      c.lastFrame = { ...c.curFrame };
      c.curFrame = { total: 0, main: 0, offscreen: 0, instanced: 0, triangles: 0 };
    }
    if (activeSampler && lastRafTs !== null) {
      const dt = now - lastRafTs;
      activeSampler.deltas.push(dt);
      if (active) {
        activeSampler.frames.push({ ...active.lastFrame });
      }
      if (activeSampler.deltas.length >= activeSampler.targetFrames) {
        const done = activeSampler;
        activeSampler = null;
        done.resolve({ deltas: done.deltas, frames: done.frames });
      }
    }
    lastRafTs = now;
    requestAnimationFrame(rafBoundary);
  }
  requestAnimationFrame(rafBoundary);

  window.__mfcGlProbe = {
    getSnapshot() {
      const active = getActiveContext();
      if (!active) return null;
      const contextSnapshots = contexts.map((c) => ({
        id: c.id,
        role: c === active ? 'active' : 'retired',
        hasDrawn: c.hasDrawn,
        canvasConnected: isCanvasConnected(c),
        contextLost: isCtxLost(c),
        version: c.version,
        vendor: c.vendor,
        renderer: c.renderer,
        unmaskedVendor: c.unmaskedVendor,
        unmaskedRenderer: c.unmaskedRenderer,
        resources: { ...c.counts },
      }));
      const retiredList = contexts.filter((c) => c !== active);
      return {
        activeContextId: active.id,
        contextCount: contexts.length,
        activeContextCount: contexts.length - retiredList.length,
        retiredContextCount: retiredList.length,
        version: active.version,
        vendor: active.vendor,
        renderer: active.renderer,
        unmaskedVendor: active.unmaskedVendor,
        unmaskedRenderer: active.unmaskedRenderer,
        lastFrame: { ...active.lastFrame },
        resources: { ...active.counts },
        aggregateResources: sumCountMap(contexts),
        retiredResources: sumCountMap(retiredList),
        contexts: contextSnapshots,
      };
    },
    sampleFrames(targetFrames) {
      return new Promise((resolve) => {
        activeSampler = { targetFrames, deltas: [], frames: [], resolve };
      });
    },
  };
}

async function sampleSceneWindow(page, frameCount = 45) {
  const raw = await page.evaluate((n) => window.__mfcGlProbe.sampleFrames(n), frameCount);
  const dtStats = summarizeSeries(raw.deltas);
  const drawTotals = raw.frames.map((f) => f.total);
  const drawMain = raw.frames.map((f) => f.main);
  const drawOffscreen = raw.frames.map((f) => f.offscreen);
  const drawInstanced = raw.frames.map((f) => f.instanced);
  const tris = raw.frames.map((f) => f.triangles);
  const mainP50 = percentile(drawMain, 0.5);
  const offscreenP50 = percentile(drawOffscreen, 0.5);
  const instancedP50 = percentile(drawInstanced, 0.5);
  const trisP50 = percentile(tris, 0.5);
  return {
    sampleSize: dtStats.n,
    drawCallSampleSize: drawTotals.length,
    status: dtStats.status,
    frameTimeMs: dtStats,
    fpsAtP50: dtStats.p50 && dtStats.p50 > 0 ? round(1000 / dtStats.p50, 1) : null,
    fpsAtP95: dtStats.p95 && dtStats.p95 > 0 ? round(1000 / dtStats.p95, 1) : null,
    drawCallsPerFrame: summarizeSeries(drawTotals),
    mainPassDrawCallsP50: mainP50 !== null ? round(mainP50, 1) : null,
    offscreenDrawCallsP50: offscreenP50 !== null ? round(offscreenP50, 1) : null,
    instancedDrawCallsP50: instancedP50 !== null ? round(instancedP50, 1) : null,
    trianglesPerFrameP50: trisP50 !== null ? Math.round(trisP50) : null,
  };
}

async function getCdpMetrics(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  await new Promise((r) => setTimeout(r, 80));
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  return {
    jsHeapUsedMB: round((map.JSHeapUsedSize ?? 0) / (1024 * 1024), 3),
    jsHeapTotalMB: round((map.JSHeapTotalSize ?? 0) / (1024 * 1024), 3),
    domNodes: Math.round(map.Nodes ?? 0),
    jsEventListeners: Math.round(map.JSEventListeners ?? 0),
    documents: Math.round(map.Documents ?? 0),
  };
}

async function measureSeekBench(page, days, runs = 3) {
  await page.locator(`#dynamic-experiment button[data-duration="${days}"]`).click();
  await page.waitForTimeout(80);
  const latenciesMs = [];

  for (let i = 0; i < runs; i++) {
    await page.getByTestId('exp-reset').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="exp-clock"]');
      return el && el.textContent && el.textContent.includes('0d 0.0h');
    });

    const t0 = performance.now();
    await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
    await page.waitForFunction(
      (expected) => {
        const el = document.querySelector('[data-testid="exp-clock"]');
        return el && el.textContent && el.textContent.includes(`${expected}d`);
      },
      days,
      { timeout: 30_000 }
    );
    latenciesMs.push(performance.now() - t0);
  }

  const stats = summarizeSeries(latenciesMs);
  return {
    days,
    runs,
    n: stats.n,
    status: stats.status,
    latencyMs: stats,
    throughputSimDaysPerSecP50: stats.p50 && stats.p50 > 0 ? round(days / (stats.p50 / 1000), 1) : null,
    throughputSimDaysPerSecMean: stats.mean && stats.mean > 0 ? round(days / (stats.mean / 1000), 1) : null,
  };
}

async function measureColdLoad2D(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const requestedChunks = [];
  const errors = [];

  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/assets/')) requestedChunks.push(path.basename(new URL(u).pathname));
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, attrs) {
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
      return orig.call(this, type, attrs);
    };
  });

  const t0 = performance.now();
  await page.goto(baseUrl, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForSelector('.fallback-2d-svg', { timeout: 15_000 });
  const readyMs = performance.now() - t0;

  const nav = await page.evaluate(() => {
    const [entry] = performance.getEntriesByType('navigation');
    return entry
      ? {
          domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd),
          loadEventMs: Math.round(entry.loadEventEnd),
        }
      : null;
  });

  await context.close();
  const lazy3dFetched = requestedChunks.filter((f) =>
    /^(?:StudioScene|vendor-three|vendor-r3f|STLExporter|OBJExporter)-/.test(f)
  );
  return {
    readyMs: round(readyMs, 1),
    nav,
    fetchedAssetCount: requestedChunks.length,
    fetchedAssets: requestedChunks,
    lazy3dFetched,
    errors,
  };
}

async function runRendererProfile(chromium, baseUrl, profile) {
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: profile.launchArgs,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const verdict = evaluateRendererProfileVerdict({
      profileId: profile.id,
      classification: null,
      launchError: msg,
    });
    return {
      profileId: profile.id,
      requestedMode: profile.label,
      browserVersion: null,
      webgl: null,
      support: {
        browserLaunched: false,
        webgl2: false,
        unmaskedRendererDisclosed: false,
        verifiedHardwareGpu: false,
      },
      coldLoad: null,
      frameAndDrawCalls: null,
      workerSeekLiveBrowser: null,
      memoryAndDisposal: null,
      errors: { consoleErrors: [], pageErrors: [], cspViolations: [] },
      ...verdict,
    };
  }

  let browserVersion = null;
  let classification = null;
  let webglSummary = null;
  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];
  let context = null;

  try {
    browserVersion = browser.version();

    // 1. Main 3D Studio Profiling Session — verify WebGL renderer identity FIRST (fail closed for hardware!)
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push({
          directive: e.effectiveDirective,
          blockedURI: e.blockedURI,
        });
      });
    });
    await page.addInitScript(installWebGLProbeScript);

    const t0 = performance.now();
    await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30_000 });
    try {
      await page.waitForSelector('canvas', { timeout: 20_000 });
    } catch (err) {
      await context.close();
      const msg = err instanceof Error ? err.message : String(err);
      const verdict = evaluateRendererProfileVerdict({
        profileId: profile.id,
        classification: null,
        launchError: `WebGL2 canvas did not mount: ${msg}`,
      });
      return {
        profileId: profile.id,
        requestedMode: profile.label,
        browserVersion,
        webgl: null,
        support: {
          browserLaunched: true,
          webgl2: false,
          unmaskedRendererDisclosed: false,
          verifiedHardwareGpu: false,
        },
        coldLoad: null,
        frameAndDrawCalls: null,
        workerSeekLiveBrowser: null,
        memoryAndDisposal: null,
        errors: { consoleErrors, pageErrors, cspViolations },
        ...verdict,
      };
    }
    const canvasMountedMs = performance.now() - t0;

    // Switch to EN for consistent button selectors and let shader/env compilation settle
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.waitForTimeout(800);

    const glInit = await page.evaluate(() => window.__mfcGlProbe.getSnapshot());
    if (!glInit) {
      await context.close();
      const verdict = evaluateRendererProfileVerdict({
        profileId: profile.id,
        classification: null,
        launchError: `Failed to capture WebGL2 probe snapshot for profile ${profile.id}`,
      });
      return {
        profileId: profile.id,
        requestedMode: profile.label,
        browserVersion,
        webgl: null,
        support: {
          browserLaunched: true,
          webgl2: false,
          unmaskedRendererDisclosed: false,
          verifiedHardwareGpu: false,
        },
        coldLoad: null,
        frameAndDrawCalls: null,
        workerSeekLiveBrowser: null,
        memoryAndDisposal: null,
        errors: { consoleErrors, pageErrors, cspViolations },
        ...verdict,
      };
    }

    classification = classifyWebGLRenderer(glInit);
    webglSummary = {
      version: glInit.version,
      vendor: glInit.vendor,
      renderer: glInit.renderer,
      unmaskedVendor: glInit.unmaskedVendor,
      unmaskedRenderer: glInit.unmaskedRenderer,
      effectiveVendor: classification.effectiveVendor,
      effectiveRenderer: classification.effectiveRenderer,
      classification: classification.classification,
      hardwareEvidenceStatus: classification.hardwareEvidenceStatus,
      isSoftwareRenderer: classification.isSoftwareRenderer,
      isVerifiedHardware: classification.isVerifiedHardware,
      matchedHardwareVendor: classification.matchedHardwareVendor,
      matchedSoftwareTokens: classification.matchedSoftwareTokens,
      reason: classification.reason,
    };

    // Fail closed immediately if hardware mode fell back to software or undisclosed renderer
    if (profile.id === 'hardware' && !classification.isVerifiedHardware) {
      const pageCsp = await page.evaluate(() => window.__cspViolations ?? []);
      cspViolations.push(...pageCsp);
      await context.close();
      const verdict = evaluateRendererProfileVerdict({
        profileId: profile.id,
        classification,
        errors: { consoleErrors, pageErrors, cspViolations },
      });
      return {
        profileId: profile.id,
        requestedMode: profile.label,
        browserVersion,
        webgl: webglSummary,
        support: {
          browserLaunched: true,
          webgl2: true,
          unmaskedRendererDisclosed: classification.unmaskedAvailable,
          verifiedHardwareGpu: false,
        },
        coldLoad: null,
        frameAndDrawCalls: null,
        workerSeekLiveBrowser: null,
        memoryAndDisposal: null,
        errors: { consoleErrors, pageErrors, cspViolations },
        ...verdict,
      };
    }

    const coldLoad3D = await page.evaluate(() => {
      const [nav] = performance.getEntriesByType('navigation');
      const resources = performance.getEntriesByType('resource').map((r) => ({
        name: r.name.split('/').pop(),
        startTimeMs: Math.round(r.startTime * 10) / 10,
        durationMs: r.duration >= 0 ? Math.round(r.duration * 10) / 10 : null,
        responseEndMs: Math.round(r.responseEnd * 10) / 10,
        transferSize: r.transferSize,
      }));
      return {
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
        lazy3dChunks: resources.filter((r) =>
          /^(?:StudioScene|vendor-r3f|vendor-three)-/.test(r.name ?? '')
        ),
        workerChunks: resources.filter((r) => /^simulation\.worker-/.test(r.name ?? '')),
      };
    });

    // 2. Frame-time & Draw-call benchmarks
    const airCathodeIdle = await sampleSceneWindow(page, 45);

    const canvasBox = await page.locator('canvas').boundingBox();
    assert.ok(canvasBox, 'Canvas bounding box unavailable');
    const cx = canvasBox.x + canvasBox.width * 0.5;
    const cy = canvasBox.y + canvasBox.height * 0.5;
    const orbitSamplePromise = sampleSceneWindow(page, 40);
    await page.mouse.move(cx - 80, cy);
    await page.mouse.down();
    for (let step = 1; step <= 18; step++) {
      await page.mouse.move(cx - 80 + step * 10, cy + Math.sin(step * 0.4) * 28);
      await page.waitForTimeout(35);
    }
    await page.mouse.up();
    const airCathodeOrbit = await orbitSamplePromise;
    await page.getByRole('button', { name: 'Reset camera' }).click();
    await page.waitForTimeout(450);

    // Stable semantic locators inside scene-source-toggle (AGENTS.md §6.3: never positional .nth()).
    const sceneSourceToggle = page.getByTestId('scene-source-toggle');
    const sceneLiveReferenceBtn = sceneSourceToggle.getByRole('button', {
      name: /^(?:Live Reference|Referencja na żywo)$/i,
    });
    const sceneExperimentBtn = sceneSourceToggle.getByRole('button', {
      name: /^(?:Experiment|Eksperyment)\b/i,
    });

    await sceneExperimentBtn.click();
    await page.getByTestId('exp-play-pause').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const airCathodePlayback = await sampleSceneWindow(page, 45);
    await page.getByTestId('exp-play-pause').click();
    await page.getByTestId('exp-reset').click();
    await sceneLiveReferenceBtn.click();
    await page.evaluate(() => window.scrollTo(0, 0));

    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await page.waitForTimeout(600);
    const hCellIdle = await sampleSceneWindow(page, 45);

    await sceneExperimentBtn.click();
    await page.getByTestId('exp-play-pause').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const hCellPlayback = await sampleSceneWindow(page, 45);
    await page.getByTestId('exp-play-pause').click();
    await page.getByTestId('exp-reset').click();
    await sceneLiveReferenceBtn.click();
    await page.evaluate(() => window.scrollTo(0, 0));

    // 3. Live-Browser Worker Seek Latency & Throughput (30d & 60d on both topologies)
    const workerSeekHCell30d = await measureSeekBench(page, 30, 3);
    const workerSeekHCell60d = await measureSeekBench(page, 60, 3);

    await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();
    await page.waitForTimeout(300);
    const workerSeekAir30d = await measureSeekBench(page, 30, 3);
    const workerSeekAir60d = await measureSeekBench(page, 60, 3);
    await page.locator('#dynamic-experiment button[data-duration="30"]').click();
    await page.getByTestId('exp-reset').click();

    // 4. Long-run Memory, DOM & WebGL Resource Disposal Check (5x post-warmup cycles)
    const syncCanvasOnScreen = async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
    };

    // One warmup switch cycle ensures shared shader programs & geometries for both reactors are cached
    await syncCanvasOnScreen();
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await syncCanvasOnScreen();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();
    await syncCanvasOnScreen();
    await page.waitForTimeout(300);

    const leakSeries = [];
    const sampleLeakPoint = async (label) => {
      await syncCanvasOnScreen();
      const cdpSnap = await getCdpMetrics(cdp);
      const glSnap = await page.evaluate(() => window.__mfcGlProbe.getSnapshot());
      leakSeries.push({
        label,
        ...cdpSnap,
        activeContextId: glSnap ? glSnap.activeContextId : null,
        contextCount: glSnap ? glSnap.contextCount : 0,
        gl: glSnap ? glSnap.aggregateResources : null,
        activeGl: glSnap ? glSnap.resources : null,
        glContexts: glSnap ? glSnap.contexts : [],
      });
    };

    await sampleLeakPoint('baseline_post_warmup');
    for (let cycle = 1; cycle <= 5; cycle++) {
      await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
      await page.waitForTimeout(200);
      await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="exp-clock"]');
        return el && el.textContent && el.textContent.includes('30d');
      });
      await page.getByTestId('exp-reset').click();

      await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();
      await page.waitForTimeout(200);
      await page.getByTestId('exp-play-pause').click();
      await page.waitForTimeout(350);
      await page.getByTestId('exp-play-pause').click();
      await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="exp-clock"]');
        return el && el.textContent && el.textContent.includes('30d');
      });
      await page.getByTestId('exp-reset').click();
      await page.waitForTimeout(250);

      await sampleLeakPoint(`cycle_${cycle}`);
    }

    const pageCsp = await page.evaluate(() => window.__cspViolations ?? []);
    cspViolations.push(...pageCsp);

    await context.close();

    // 5. Cold 2D No-WebGL Load Check
    const coldLoad2D = await measureColdLoad2D(browser, baseUrl);

    const frameAndDrawCalls = {
      airCathodeIdle,
      airCathodeOrbit,
      airCathodePlayback,
      hCellIdle,
      hCellPlayback,
    };

    const workerSeekLiveBrowser = {
      airCathode30d: workerSeekAir30d,
      airCathode60d: workerSeekAir60d,
      hCell30d: workerSeekHCell30d,
      hCell60d: workerSeekHCell60d,
    };

    const memoryEvaluation = evaluateMemoryAndDisposal(leakSeries);
    const verdict = evaluateRendererProfileVerdict({
      profileId: profile.id,
      classification,
      coldLoad2D,
      frameAndDrawCalls,
      workerSeekLiveBrowser,
      memoryEvaluation,
      errors: { consoleErrors, pageErrors, cspViolations },
    });

    return {
      profileId: profile.id,
      requestedMode: profile.label,
      browserVersion,
      webgl: webglSummary,
      support: {
        browserLaunched: true,
        webgl2: true,
        unmaskedRendererDisclosed: classification.unmaskedAvailable,
        verifiedHardwareGpu: classification.isVerifiedHardware,
      },
      coldLoad: {
        twoDNoWebGL: coldLoad2D,
        threeDStudio: {
          canvasMountedMs: round(canvasMountedMs, 1),
          ...coldLoad3D,
        },
      },
      frameAndDrawCalls,
      workerSeekLiveBrowser,
      memoryAndDisposal: {
        cycles: memoryEvaluation.cycles,
        sampleCount: memoryEvaluation.sampleCount,
        samples: leakSeries,
        deltasPostWarmup: memoryEvaluation.deltasPostWarmup,
        seriesAnalysis: memoryEvaluation.seriesAnalysis,
        retiredContextsAudit: memoryEvaluation.retiredContextsAudit,
        passed: memoryEvaluation.passed,
        failures: memoryEvaluation.failures,
      },
      errors: {
        consoleErrors,
        pageErrors,
        cspViolations,
      },
      ...verdict,
    };
  } catch (err) {
    try {
      await context?.close();
    } catch {
      // Ignore cleanup errors on partial failure
    }
    const msg = err instanceof Error ? err.message : String(err);
    const verdict = evaluateRendererProfileVerdict({
      profileId: profile.id,
      classification,
      launchError: msg,
      errors: { consoleErrors, pageErrors, cspViolations },
    });
    return {
      profileId: profile.id,
      requestedMode: profile.label,
      browserVersion,
      webgl: webglSummary,
      support: {
        browserLaunched: true,
        webgl2: Boolean(webglSummary),
        unmaskedRendererDisclosed: Boolean(classification?.unmaskedAvailable),
        verifiedHardwareGpu: Boolean(classification?.isVerifiedHardware),
      },
      coldLoad: null,
      frameAndDrawCalls: null,
      workerSeekLiveBrowser: null,
      memoryAndDisposal: null,
      errors: { consoleErrors, pageErrors, cspViolations },
      ...verdict,
    };
  } finally {
    await browser.close();
  }
}

function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
  }
}

async function main() {
  let opts;
  try {
    opts = parsePerfArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`[perf:baseline] ${err.message}\n`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(
      'Usage: node scripts/perf-baseline.mjs [--dir dist] [--renderer both|swiftshader|hardware] [--out path]\n'
    );
    return;
  }

  const { chromium, firefox, webkit } = await import('playwright');

  const inspectBrowser = (type) => {
    try {
      const executablePath = type.executablePath();
      return {
        installed: Boolean(executablePath && fs.existsSync(executablePath)),
        executablePath,
      };
    } catch (err) {
      return {
        installed: false,
        executablePath: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const browserMatrix = {
    chromium: inspectBrowser(chromium),
    firefox: inspectBrowser(firefox),
    webkit: inspectBrowser(webkit),
  };
  assert.ok(browserMatrix.chromium.installed, 'Playwright Chromium executable not installed');

  const bundle = analyzeDistBundle(opts.distDir);

  const hardwareAngleArg =
    process.platform === 'win32'
      ? '--use-angle=d3d11'
      : process.platform === 'darwin'
        ? '--use-angle=metal'
        : '--use-angle=gl';

  const profilesToRun = [];
  if (opts.rendererMode === 'swiftshader' || opts.rendererMode === 'both') {
    profilesToRun.push({
      id: 'swiftshader',
      label: 'Headless Chromium + SwiftShader Vulkan (Software WebGL2 — CI Parity)',
      launchArgs: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });
  }
  if (opts.rendererMode === 'hardware' || opts.rendererMode === 'both') {
    profilesToRun.push({
      id: 'hardware',
      label: `Headless Chromium + Hardware GPU (${hardwareAngleArg})`,
      launchArgs: ['--use-gl=angle', hardwareAngleArg, '--enable-webgl', '--ignore-gpu-blocklist'],
    });
  }

  const { server, baseUrl } = await startStaticServer(opts.distDir);
  const profileResults = [];

  try {
    for (const profile of profilesToRun) {
      const res = await runRendererProfile(chromium, baseUrl, profile);
      profileResults.push(res);
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
  }

  const overall = evaluateOverallPerfReport({
    rendererMode: opts.rendererMode,
    bundle,
    profiles: profileResults,
  });

  const cpus = os.cpus();
  const report = {
    schema: 'mfc-lab-perf-baseline-v2',
    timestamp: new Date().toISOString(),
    requestedRendererMode: opts.rendererMode,
    overallVerdict: overall.overallVerdict,
    overallPassed: overall.overallPassed,
    hardwareGpuStatus: overall.hardwareGpuStatus,
    overall,
    environment: {
      osType: os.type(),
      osRelease: os.release(),
      arch: os.arch(),
      cpuModel: cpus[0]?.model?.trim() ?? 'unknown',
      logicalCores: cpus.length,
      totalMemoryGiB: round(os.totalmem() / 1024 ** 3, 2),
      nodeVersion: process.version,
    },
    browserMatrix,
    bundle,
    profiles: profileResults,
  };

  if (opts.jsonOutPath) {
    const absOut = path.resolve(process.cwd(), opts.jsonOutPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, JSON.stringify(report, null, 2), 'utf8');
  }

  console.log(JSON.stringify(report, null, 2));

  console.error('\n=== MFC Lab Performance & Leak Baseline Summary ===');
  console.error(
    `Overall Verdict: ${overall.overallVerdict} (mode=${opts.rendererMode}, hardwareGpuStatus=${overall.hardwareGpuStatus})`
  );
  console.error(
    `Bundle (gzip): 2D-initial=${bundle.summary.twoDInitialGzipKB} kB | 3D-initial=${bundle.summary.threeDInitialGzipKB} kB | all-runtime=${bundle.summary.allRuntimeGzipKB} kB (budget ${bundle.summary.roadmapBudgetGzipKB} kB)`
  );
  console.error(
    `Installed Playwright browsers: chromium=${browserMatrix.chromium.installed}, firefox=${browserMatrix.firefox.installed}, webkit=${browserMatrix.webkit.installed}`
  );
  for (const p of profileResults) {
    const rendererTag = p.webgl?.hardwareEvidenceStatus ?? 'NO_WEBGL';
    console.error(
      `[${p.profileId} | ${p.verdict} | ${rendererTag}] ${p.webgl?.effectiveRenderer ?? 'unavailable'}`
    );
    if (p.frameAndDrawCalls) {
      console.error(
        `  Air-Cathode idle (n=${p.frameAndDrawCalls.airCathodeIdle.sampleSize}): p50=${p.frameAndDrawCalls.airCathodeIdle.frameTimeMs.p50}ms, p95=${p.frameAndDrawCalls.airCathodeIdle.frameTimeMs.p95}ms | draws/frame p50=${p.frameAndDrawCalls.airCathodeIdle.drawCallsPerFrame.p50} (main=${p.frameAndDrawCalls.airCathodeIdle.mainPassDrawCallsP50}, offscreen=${p.frameAndDrawCalls.airCathodeIdle.offscreenDrawCallsP50}), tris=${p.frameAndDrawCalls.airCathodeIdle.trianglesPerFrameP50}`
      );
      console.error(
        `  H-Cell idle      (n=${p.frameAndDrawCalls.hCellIdle.sampleSize}): p50=${p.frameAndDrawCalls.hCellIdle.frameTimeMs.p50}ms, p95=${p.frameAndDrawCalls.hCellIdle.frameTimeMs.p95}ms | draws/frame p50=${p.frameAndDrawCalls.hCellIdle.drawCallsPerFrame.p50} (main=${p.frameAndDrawCalls.hCellIdle.mainPassDrawCallsP50}, offscreen=${p.frameAndDrawCalls.hCellIdle.offscreenDrawCallsP50}), tris=${p.frameAndDrawCalls.hCellIdle.trianglesPerFrameP50}`
      );
    }
    if (p.workerSeekLiveBrowser) {
      console.error(
        `  Worker seek p50 (n=${p.workerSeekLiveBrowser.airCathode30d.n}): Air 30d=${p.workerSeekLiveBrowser.airCathode30d.latencyMs.p50}ms (${p.workerSeekLiveBrowser.airCathode30d.throughputSimDaysPerSecP50} d/s), 60d=${p.workerSeekLiveBrowser.airCathode60d.latencyMs.p50}ms (${p.workerSeekLiveBrowser.airCathode60d.throughputSimDaysPerSecP50} d/s)`
      );
    }
    if (p.memoryAndDisposal?.deltasPostWarmup) {
      const d = p.memoryAndDisposal.deltasPostWarmup;
      console.error(
        `  5x switch+reset deltas (n=${p.memoryAndDisposal.sampleCount}, post-GC): heap=${d.jsHeapUsedDeltaMB} MB, DOM=${d.domNodesDelta}, listeners=${d.jsEventListenersDelta}, buffers=${d.liveBuffersDelta}, textures=${d.liveTexturesDelta}, programs=${d.liveProgramsDelta}, VAOs=${d.liveVaosDelta}, FBOs=${d.liveFramebuffersDelta}, RBOs=${d.liveRenderbuffersDelta}, retiredContexts=${p.memoryAndDisposal.retiredContextsAudit.retiredContextIds.length}`
      );
    }
    console.error(
      `  Verdict: ${p.verdict}${p.gateFailures?.length ? ` (${p.gateFailures.join('; ')})` : ''}`
    );
  }
  if (overall.untestedBudgets.length > 0) {
    console.error(`Untested budgets: ${overall.untestedBudgets.join(', ')}`);
  }

  if (!overall.overallPassed) {
    process.exit(1);
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error('[perf:baseline] FAILED:', err);
    process.exit(1);
  });
}
