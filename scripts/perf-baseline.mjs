#!/usr/bin/env node
/**
 * Reproducible Local Performance, Worker Throughput, Bundle Size,
 * WebGL Draw-Call / Resource Disposal, and Memory Leak Baseline Harness (Issue #13).
 *
 * Serves a freshly built dist/ directory over a standalone local HTTP server
 * (NEVER vite preview), launches Playwright Chromium, detects actual WebGL2
 * hardware vs software renderer via WEBGL_debug_renderer_info, and measures:
 *   1. Production dist/ bundle breakdown (eager shell vs worker vs lazy 3D vs exporters, raw & gzip)
 *   2. Cold initial load timing (No-WebGL 2D fallback vs full WebGL2 3D lazy chunk fetch)
 *   3. Frame-time p50 / p95 (ms), WebGL draw calls (main pass vs offscreen/shadow), and triangles
 *      across idle, active orbit drag, and Band 2 live playback for Air-Cathode and H-Cell
 *   4. Live-browser Web Worker 30-day & 60-day seek latency and throughput (sim-days/s)
 *   5. 5x post-warmup Air-Cathode <-> H-Cell topology switches & Band 2 experiment resets:
 *      CDP Performance.getMetrics (JSHeapUsedSize, Nodes, JSEventListeners) after GC +
 *      live WebGL2 resource handles (buffers, textures, programs, VAOs, FBOs, RBOs)
 *
 * Usage:
 *   node scripts/perf-baseline.mjs [--dir dist] [--renderer both|swiftshader|hardware] [--out path]
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const distDir = path.resolve(process.cwd(), getArg('--dir', 'dist'));
const rendererMode = getArg('--renderer', 'both'); // 'both' | 'swiftshader' | 'hardware'
assert.ok(['both', 'swiftshader', 'hardware'].includes(rendererMode) &&
  (!args.includes('--renderer') || Boolean(args[args.indexOf('--renderer') + 1])),
  'Invalid --renderer: expected both, swiftshader, or hardware');
const jsonOutPath = getArg('--out', getArg('--json', ''));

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

function round(n, digits = 2) {
  if (!Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function summarizeSeries(values) {
  if (!values.length) {
    return { count: 0, min: 0, p50: 0, p95: 0, max: 0, mean: 0 };
  }
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    min: round(Math.min(...values), 2),
    p50: round(percentile(values, 0.5), 2),
    p95: round(percentile(values, 0.95), 2),
    max: round(Math.max(...values), 2),
    mean: round(sum / values.length, 2),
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
 * to observe exact per-frame draw calls (main pass vs offscreen/shadow), triangles,
 * renderer identity, and live GPU resource counts across topology switches & resets.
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

  function getActiveContext() {
    for (let i = contexts.length - 1; i >= 0; i--) {
      const c = contexts[i];
      if (c.hasDrawn && c.gl.canvas && c.gl.canvas.isConnected) return c;
    }
    for (let i = contexts.length - 1; i >= 0; i--) {
      if (contexts[i].hasDrawn) return contexts[i];
    }
    return contexts[contexts.length - 1] ?? null;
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
      return {
        contextCount: contexts.length,
        version: active.version,
        vendor: active.vendor,
        renderer: active.renderer,
        unmaskedVendor: active.unmaskedVendor,
        unmaskedRenderer: active.unmaskedRenderer,
        lastFrame: { ...active.lastFrame },
        resources: { ...active.counts },
      };
    },
    sampleFrames(targetFrames) {
      return new Promise((resolve) => {
        activeSampler = { targetFrames, deltas: [], frames: [], resolve };
      });
    },
  };
}

function isSoftwareRendererString(str) {
  const s = String(str ?? '').toLowerCase();
  return (
    s.includes('swiftshader') ||
    s.includes('llvmpipe') ||
    s.includes('software') ||
    s.includes('microsoft basic render') ||
    s.includes('subzero')
  );
}

async function sampleSceneWindow(page, frameCount = 45) {
  const raw = await page.evaluate((n) => window.__mfcGlProbe.sampleFrames(n), frameCount);
  const dtStats = summarizeSeries(raw.deltas);
  const drawTotals = raw.frames.map((f) => f.total);
  const drawMain = raw.frames.map((f) => f.main);
  const drawOffscreen = raw.frames.map((f) => f.offscreen);
  const drawInstanced = raw.frames.map((f) => f.instanced);
  const tris = raw.frames.map((f) => f.triangles);
  return {
    frameTimeMs: dtStats,
    fpsAtP50: dtStats.p50 > 0 ? round(1000 / dtStats.p50, 1) : 0,
    fpsAtP95: dtStats.p95 > 0 ? round(1000 / dtStats.p95, 1) : 0,
    drawCallsPerFrame: summarizeSeries(drawTotals),
    mainPassDrawCallsP50: round(percentile(drawMain, 0.5), 1),
    offscreenDrawCallsP50: round(percentile(drawOffscreen, 0.5), 1),
    instancedDrawCallsP50: round(percentile(drawInstanced, 0.5), 1),
    trianglesPerFrameP50: Math.round(percentile(tris, 0.5)),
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
    latencyMs: stats,
    throughputSimDaysPerSecP50: stats.p50 > 0 ? round(days / (stats.p50 / 1000), 1) : 0,
    throughputSimDaysPerSecMean: stats.mean > 0 ? round(days / (stats.mean / 1000), 1) : 0,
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
  const browser = await chromium.launch({
    headless: true,
    args: profile.launchArgs,
  });

  try {
    const browserVersion = browser.version();

    // 1. Cold 2D No-WebGL Load Check (only needs to run cleanly inside this browser binary)
    const coldLoad2D = await measureColdLoad2D(browser, baseUrl);

    // 2. Main 3D Studio Profiling Session
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    const consoleErrors = [];
    const pageErrors = [];
    const cspViolations = [];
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
    await page.waitForSelector('canvas', { timeout: 20_000 });
    const canvasMountedMs = performance.now() - t0;

    // Switch to EN for consistent button selectors and let shader/env compilation settle
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.waitForTimeout(800);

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

    const glInit = await page.evaluate(() => window.__mfcGlProbe.getSnapshot());
    assert.ok(glInit, `Failed to capture WebGL2 probe snapshot for profile ${profile.id}`);
    const unmaskedRenderer = glInit.unmaskedRenderer ?? glInit.renderer;
    const isSoftware = isSoftwareRendererString(unmaskedRenderer);

    // 3. Frame-time & Draw-call benchmarks
    // 3a. Air-Cathode Idle (Overview, Flow mode)
    const airCathodeIdle = await sampleSceneWindow(page, 45);

    // 3b. Air-Cathode Active Orbit Drag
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

    // 3c. Air-Cathode Band 2 Live Playback (Scene Source = Experiment, 30d/60s, canvas scrolled back ON-SCREEN!)
    await sceneExperimentBtn.click();
    await page.getByTestId('exp-play-pause').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    const airCathodePlayback = await sampleSceneWindow(page, 45);
    await page.getByTestId('exp-play-pause').click();
    await page.getByTestId('exp-reset').click();
    await sceneLiveReferenceBtn.click();
    await page.evaluate(() => window.scrollTo(0, 0));

    // 3d. Dual-Chamber H-Cell Idle + Playback (canvas ON-SCREEN)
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

    // 4. Live-Browser Worker Seek Latency & Throughput (30d & 60d on both topologies)
    const workerSeekHCell30d = await measureSeekBench(page, 30, 3);
    const workerSeekHCell60d = await measureSeekBench(page, 60, 3);

    await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();
    await page.waitForTimeout(300);
    const workerSeekAir30d = await measureSeekBench(page, 30, 3);
    const workerSeekAir60d = await measureSeekBench(page, 60, 3);
    await page.locator('#dynamic-experiment button[data-duration="30"]').click();
    await page.getByTestId('exp-reset').click();

    // 5. Long-run Memory, DOM & WebGL Resource Disposal Check (5x post-warmup cycles)
    // Scroll canvas back on-screen first so the IntersectionObserver-guarded demand frameloop
    // renders its full warmup & baseline frames before sampling WebGL resource handles.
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
        gl: glSnap ? glSnap.resources : null,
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

    const firstPt = leakSeries[0];
    const lastPt = leakSeries[leakSeries.length - 1];
    const leakDeltas = {
      jsHeapUsedDeltaMB: round(lastPt.jsHeapUsedMB - firstPt.jsHeapUsedMB, 3),
      domNodesDelta: lastPt.domNodes - firstPt.domNodes,
      jsEventListenersDelta: lastPt.jsEventListeners - firstPt.jsEventListeners,
      liveBuffersDelta: (lastPt.gl?.liveBuffers ?? 0) - (firstPt.gl?.liveBuffers ?? 0),
      liveTexturesDelta: (lastPt.gl?.liveTextures ?? 0) - (firstPt.gl?.liveTextures ?? 0),
      liveProgramsDelta: (lastPt.gl?.livePrograms ?? 0) - (firstPt.gl?.livePrograms ?? 0),
      liveVaosDelta: (lastPt.gl?.liveVaos ?? 0) - (firstPt.gl?.liveVaos ?? 0),
      liveFramebuffersDelta:
        (lastPt.gl?.liveFramebuffers ?? 0) - (firstPt.gl?.liveFramebuffers ?? 0),
    };

    const pageCsp = await page.evaluate(() => window.__cspViolations ?? []);
    cspViolations.push(...pageCsp);

    await context.close();

    // Quantitative leak & stability gate assertions
    const gateFailures = [];
    if (consoleErrors.length > 0) gateFailures.push(`consoleErrors=${consoleErrors.length}`);
    if (pageErrors.length > 0) gateFailures.push(`pageErrors=${pageErrors.length}`);
    if (cspViolations.length > 0) gateFailures.push(`cspViolations=${cspViolations.length}`);
    if (coldLoad2D.errors.length > 0) gateFailures.push(`coldLoad2DErrors=${coldLoad2D.errors.length}`);
    if (coldLoad2D.lazy3dFetched.length > 0) {
      gateFailures.push(`coldLoad2D fetched 3D chunks: ${coldLoad2D.lazy3dFetched.join(', ')}`);
    }
    if (leakDeltas.jsHeapUsedDeltaMB > 15) {
      gateFailures.push(`jsHeapUsedDeltaMB=${leakDeltas.jsHeapUsedDeltaMB} > 15 MB budget`);
    }
    if (leakDeltas.domNodesDelta > 50) {
      gateFailures.push(`domNodesDelta=${leakDeltas.domNodesDelta} > 50 budget`);
    }
    if (leakDeltas.jsEventListenersDelta > 80) {
      gateFailures.push(`jsEventListenersDelta=${leakDeltas.jsEventListenersDelta} > 80 budget`);
    }
    if (leakDeltas.liveBuffersDelta > 10) {
      gateFailures.push(`liveBuffersDelta=${leakDeltas.liveBuffersDelta} > 10 budget`);
    }
    if (leakDeltas.liveTexturesDelta > 4) {
      gateFailures.push(`liveTexturesDelta=${leakDeltas.liveTexturesDelta} > 4 budget`);
    }
    if (leakDeltas.liveProgramsDelta > 2) {
      gateFailures.push(`liveProgramsDelta=${leakDeltas.liveProgramsDelta} > 2 budget`);
    }
    if (leakDeltas.liveVaosDelta > 10) {
      gateFailures.push(`liveVaosDelta=${leakDeltas.liveVaosDelta} > 10 budget`);
    }

    return {
      profileId: profile.id,
      requestedMode: profile.label,
      browserVersion,
      webgl: {
        version: glInit.version,
        vendor: glInit.vendor,
        renderer: glInit.renderer,
        unmaskedVendor: glInit.unmaskedVendor,
        unmaskedRenderer,
        isSoftwareRenderer: isSoftware,
      },
      coldLoad: {
        twoDNoWebGL: coldLoad2D,
        threeDStudio: {
          canvasMountedMs: round(canvasMountedMs, 1),
          ...coldLoad3D,
        },
      },
      frameAndDrawCalls: {
        airCathodeIdle,
        airCathodeOrbit,
        airCathodePlayback,
        hCellIdle,
        hCellPlayback,
      },
      workerSeekLiveBrowser: {
        airCathode30d: workerSeekAir30d,
        airCathode60d: workerSeekAir60d,
        hCell30d: workerSeekHCell30d,
        hCell60d: workerSeekHCell60d,
      },
      memoryAndDisposal: {
        cycles: 5,
        samples: leakSeries,
        deltasPostWarmup: leakDeltas,
      },
      errors: {
        consoleErrors,
        pageErrors,
        cspViolations,
      },
      gatesPassed: gateFailures.length === 0,
      gateFailures,
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  const { chromium, firefox, webkit } = await import('playwright');

  const browserMatrix = {
    chromium: {
      installed: fs.existsSync(chromium.executablePath()),
      executablePath: chromium.executablePath(),
    },
    firefox: {
      installed: fs.existsSync(firefox.executablePath()),
      executablePath: firefox.executablePath(),
    },
    webkit: {
      installed: fs.existsSync(webkit.executablePath()),
      executablePath: webkit.executablePath(),
    },
  };
  assert.ok(browserMatrix.chromium.installed, 'Playwright Chromium executable not installed');

  const bundle = analyzeDistBundle(distDir);
  assert.ok(bundle.summary.withinBudget, 'Bundle exceeds 5 MB compressed budget');

  const hardwareAngleArg =
    process.platform === 'win32'
      ? '--use-angle=d3d11'
      : process.platform === 'darwin'
        ? '--use-angle=metal'
        : '--use-angle=gl';

  const profilesToRun = [];
  if (rendererMode === 'swiftshader' || rendererMode === 'both') {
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
  if (rendererMode === 'hardware' || rendererMode === 'both') {
    profilesToRun.push({
      id: 'hardware',
      label: `Headless Chromium + Hardware GPU (${hardwareAngleArg})`,
      launchArgs: ['--use-gl=angle', hardwareAngleArg, '--enable-webgl', '--ignore-gpu-blocklist'],
    });
  }

  const { server, baseUrl } = await startStaticServer(distDir);
  const profileResults = [];
  const profileSkipped = [];

  try {
    for (const profile of profilesToRun) {
      try {
        const res = await runRendererProfile(chromium, baseUrl, profile);
        profileResults.push(res);
      } catch (err) {
        if (profile.id === 'hardware' && rendererMode === 'both') {
          profileSkipped.push({
            profileId: profile.id,
            reason: err instanceof Error ? err.message : String(err),
          });
        } else {
          throw err;
        }
      }
    }
  } finally {
    server.closeAllConnections?.();
    server.close();
  }

  const cpus = os.cpus();
  const report = {
    schema: 'mfc-lab-perf-baseline-v1',
    timestamp: new Date().toISOString(),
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
    skippedProfiles: profileSkipped,
  };

  if (jsonOutPath) {
    const absOut = path.resolve(process.cwd(), jsonOutPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, JSON.stringify(report, null, 2), 'utf8');
  }

  console.log(JSON.stringify(report, null, 2));

  console.error('\n=== MFC Lab Performance & Leak Baseline Summary ===');
  console.error(
    `Bundle (gzip): 2D-initial=${bundle.summary.twoDInitialGzipKB} kB | 3D-initial=${bundle.summary.threeDInitialGzipKB} kB | all-runtime=${bundle.summary.allRuntimeGzipKB} kB (budget ${bundle.summary.roadmapBudgetGzipKB} kB)`
  );
  console.error(
    `Installed Playwright browsers: chromium=${browserMatrix.chromium.installed}, firefox=${browserMatrix.firefox.installed}, webkit=${browserMatrix.webkit.installed}`
  );
  for (const p of profileResults) {
    const hwTag = p.webgl.isSoftwareRenderer ? 'SOFTWARE' : 'HARDWARE GPU';
    console.error(
      `[${p.profileId} | ${hwTag}] ${p.webgl.unmaskedRenderer}`
    );
    console.error(
      `  Air-Cathode idle: p50=${p.frameAndDrawCalls.airCathodeIdle.frameTimeMs.p50}ms, p95=${p.frameAndDrawCalls.airCathodeIdle.frameTimeMs.p95}ms | draws/frame p50=${p.frameAndDrawCalls.airCathodeIdle.drawCallsPerFrame.p50} (main=${p.frameAndDrawCalls.airCathodeIdle.mainPassDrawCallsP50}, offscreen=${p.frameAndDrawCalls.airCathodeIdle.offscreenDrawCallsP50}), tris=${p.frameAndDrawCalls.airCathodeIdle.trianglesPerFrameP50}`
    );
    console.error(
      `  H-Cell idle:      p50=${p.frameAndDrawCalls.hCellIdle.frameTimeMs.p50}ms, p95=${p.frameAndDrawCalls.hCellIdle.frameTimeMs.p95}ms | draws/frame p50=${p.frameAndDrawCalls.hCellIdle.drawCallsPerFrame.p50} (main=${p.frameAndDrawCalls.hCellIdle.mainPassDrawCallsP50}, offscreen=${p.frameAndDrawCalls.hCellIdle.offscreenDrawCallsP50}), tris=${p.frameAndDrawCalls.hCellIdle.trianglesPerFrameP50}`
    );
    console.error(
      `  Worker seek p50:  Air 30d=${p.workerSeekLiveBrowser.airCathode30d.latencyMs.p50}ms (${p.workerSeekLiveBrowser.airCathode30d.throughputSimDaysPerSecP50} d/s), 60d=${p.workerSeekLiveBrowser.airCathode60d.latencyMs.p50}ms (${p.workerSeekLiveBrowser.airCathode60d.throughputSimDaysPerSecP50} d/s)`
    );
    console.error(
      `  5x switch+reset deltas (post-GC): heap=${p.memoryAndDisposal.deltasPostWarmup.jsHeapUsedDeltaMB} MB, DOM=${p.memoryAndDisposal.deltasPostWarmup.domNodesDelta}, listeners=${p.memoryAndDisposal.deltasPostWarmup.jsEventListenersDelta}, buffers=${p.memoryAndDisposal.deltasPostWarmup.liveBuffersDelta}, textures=${p.memoryAndDisposal.deltasPostWarmup.liveTexturesDelta}, programs=${p.memoryAndDisposal.deltasPostWarmup.liveProgramsDelta}, VAOs=${p.memoryAndDisposal.deltasPostWarmup.liveVaosDelta}`
    );
    console.error(
      `  Gates: ${p.gatesPassed ? 'PASS' : `FAIL (${p.gateFailures.join('; ')})`}`
    );
  }

  const failedProfiles = profileResults.filter((p) => !p.gatesPassed);
  if (failedProfiles.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[perf:baseline] FAILED:', err);
  process.exit(1);
});
