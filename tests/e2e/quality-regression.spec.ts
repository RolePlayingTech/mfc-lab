import fs from 'node:fs';
import { expect, test } from '@playwright/test';

function attachErrorCollector(page: import('@playwright/test').Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`[console.error] ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err.message}`);
  });
  return errors;
}

function parseLeadingNumber(text: string): number {
  const match = text.match(/-?\d+(?:\.\d+)?/);
  if (!match) {
    throw new Error(`Expected numeric value in "${text}"`);
  }
  return Number(match[0]);
}

async function disableWebGL(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      contextId: string,
      options?: unknown
    ): RenderingContext | null {
      if (
        contextId === 'webgl2' ||
        contextId === 'webgl' ||
        contextId === 'experimental-webgl'
      ) {
        return null;
      }
      return originalGetContext.call(
        this,
        contextId as '2d',
        options as CanvasRenderingContext2DSettings | undefined
      );
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

test.describe('MFC Lab Quality Baseline & Cross-Cutting Regressions (Issue #13)', () => {
  test('forced No-WebGL fallback renders accessible 2D SVG without fetching 3D chunks or throwing errors', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    const requestedUrls: string[] = [];

    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    // Force WebGL2/WebGL context creation to return null before app bootstrap
    await disableWebGL(page);

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);

    // Switch explicitly to EN
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // Toggle button reflects active 2D fallback state and is disabled with accessible tooltip
    const toggle3D = page.getByRole('button', { name: 'Switch to 3D reactor view' });
    await expect(toggle3D).toBeVisible();
    await expect(toggle3D).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle3D).toBeDisabled();
    await expect(toggle3D).toHaveAttribute('aria-disabled', 'true');
    await expect(toggle3D).toHaveAttribute(
      'title',
      'WebGL2 unavailable — switched to accessible 2D schematic.'
    );
    await expect(page.locator('[data-warning-code="webgl_fallback_active"]')).toContainText(
      'WebGL2 unavailable'
    );

    // Forced click on the disabled 3D button must NOT trigger 3D chunk loads, mount a canvas, or throw
    await toggle3D.click({ force: true });
    await page.waitForTimeout(200);
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);

    // ADR-0001 lazy split guard: 2D-only clients must NOT download lazy 3D vendor/scene chunks
    const eager3DRequests = requestedUrls.filter((u) =>
      /(?:StudioScene|vendor-three|vendor-r3f|STLExporter|OBJExporter)-/.test(u)
    );
    expect(
      eager3DRequests,
      `No-WebGL session unexpectedly fetched 3D/exporter chunks: ${eager3DRequests.join(', ')}`
    ).toEqual([]);

    // Band 1 live-reference updates immediately in 2D mode without pressing Play
    const refPowerLocator = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const initialPower = (await refPowerLocator.innerText()).trim();
    const initialSvgText = (await page.locator('.fallback-2d-svg').textContent()) ?? '';

    await page.getByTestId('r-ext-input').fill('600');
    await expect(refPowerLocator).not.toHaveText(initialPower);
    const updatedPower = (await refPowerLocator.innerText()).trim();
    await expect(page.locator('.fallback-2d-svg')).toContainText(updatedPower.replace(/\s+/g, ' '));
    expect((await page.locator('.fallback-2d-svg').textContent()) ?? '').not.toEqual(initialSvgText);

    // Band 2 time-dependent experiment works cleanly in 2D mode while Band 1 stays invariant
    await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('30d');
    await expect(refPowerLocator).toHaveText(updatedPower);

    // Switching Scene Source to Experiment updates 2D SVG cleanly
    await page.getByTestId('scene-source-experiment').click();
    await expect(page.getByTestId('scene-source-overlay')).toContainText('Experiment');
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();

    // Switching topology to H-Cell renders dual-chamber 2D SVG schematic cleanly
    await page.getByTestId('scene-source-reference').click();
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(page.locator('.fallback-2d-svg')).toContainText('H⁺ →');
    await expect(page.locator('.fallback-2d-svg [aria-label*="membrane"]')).toBeVisible();

    expect(errors, `No-WebGL fallback emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('releases WebGL2 probe context and recovers cleanly via WebGLErrorBoundary on runtime context failure', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    // Allow the initial App probe context to succeed (tracking WEBGL_lose_context cleanup),
    // then fail subsequent WebGL context creation inside Three.js so WebGLErrorBoundary must catch it.
    await page.addInitScript(() => {
      let webglCalls = 0;
      (window as unknown as { __probeContextLost?: boolean }).__probeContextLost = false;
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        contextId: string,
        options?: unknown
      ): RenderingContext | null {
        if (
          contextId === 'webgl2' ||
          contextId === 'webgl' ||
          contextId === 'experimental-webgl'
        ) {
          webglCalls += 1;
          if (webglCalls === 1) {
            return {
              getExtension: (name: string) =>
                name === 'WEBGL_lose_context'
                  ? {
                      loseContext: () => {
                        (window as unknown as { __probeContextLost?: boolean }).__probeContextLost =
                          true;
                      },
                    }
                  : null,
            } as unknown as RenderingContext;
          }
          return null;
        }
        return originalGetContext.call(
          this,
          contextId as '2d',
          options as CanvasRenderingContext2DSettings | undefined
        );
      } as typeof HTMLCanvasElement.prototype.getContext;
    });

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // Probe context must have been explicitly released via WEBGL_lose_context
    const probeLost = await page.evaluate(
      () => (window as unknown as { __probeContextLost?: boolean }).__probeContextLost
    );
    expect(probeLost).toBe(true);

    // WebGLErrorBoundary catches the Three.js context failure and falls back to 2D SVG cleanly
    await expect(page.locator('.fallback-2d-svg')).toBeVisible({ timeout: 15_000 });
    const toggle3D = page.getByRole('button', { name: 'Switch to 3D reactor view' });
    await expect(toggle3D).toBeDisabled();
    await expect(toggle3D).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('[data-warning-code="webgl_fallback_active"]')).toBeVisible();

    // Lab controls remain fully interactive after fallback recovery
    const refPowerLocator = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const beforePower = (await refPowerLocator.innerText()).trim();
    await page.getByTestId('r-ext-input').fill('500');
    await expect(refPowerLocator).not.toHaveText(beforePower);
    expect(pageErrors, `Uncaught pageerrors during WebGLErrorBoundary recovery: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('rejects malformed and invalid-schema manifests safely and round-trips OCV (∞ Ω) manifest export/import', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    // Isolate manifest serialization/validation testing from SwiftShader CPU contention with parallel 3D E2E specs
    await disableWebGL(page);

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    await page.getByRole('tab', { name: 'Analyze' }).click();

    const refVoltageLoc = page.locator('[data-metric-id="voltage"] .prediction-value');
    const refPowerLoc = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const refCurrentLoc = page.locator('[data-metric-id="currentDensity"] .prediction-value');
    const importCard = page.locator('.side-panel section.card', {
      has: page.locator('input[type="file"][accept="application/json"]'),
    });
    const importWarn = importCard.locator('.inline-warn');
    const fileInput = importCard.locator('input[type="file"][accept="application/json"]');

    const baselineVoltage = (await refVoltageLoc.innerText()).trim();
    const baselinePower = (await refPowerLoc.innerText()).trim();

    // 1. Malformed JSON payload
    await fileInput.setInputFiles({
      name: 'malformed.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ "schemaVersion": "0.3.0", broken', 'utf8'),
    });
    await expect(importWarn).toBeVisible();
    await expect(importWarn).toContainText('failed configuration validation');
    await expect(refVoltageLoc).toHaveText(baselineVoltage);
    await expect(refPowerLoc).toHaveText(baselinePower);

    // 2. Negative external resistance
    await fileInput.setInputFiles({
      name: 'negative-r.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ schemaVersion: '0.3.0', config: { externalResistanceOhm: -50 } }),
        'utf8'
      ),
    });
    await expect(importWarn).toContainText('externalResistanceOhm');
    await expect(refPowerLoc).toHaveText(baselinePower);

    // 3. Unknown reactor topology
    await fileInput.setInputFiles({
      name: 'bad-topology.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ schemaVersion: '0.3.0', config: { topology: 'stacked-cfd-reactor' } }),
        'utf8'
      ),
    });
    await expect(importWarn).toContainText('invalid topology');
    await expect(page.locator('.top-bar .subtitle')).toHaveText('Air-Cathode');
    await expect(refPowerLoc).toHaveText(baselinePower);

    // 4. Raw null OCV (corrupted JSON.stringify(Infinity) -> null must be rejected, not coerced)
    await fileInput.setInputFiles({
      name: 'null-ocv.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ schemaVersion: '0.3.0', config: { externalResistanceOhm: null } }),
        'utf8'
      ),
    });
    await expect(importWarn).toContainText('externalResistanceOhm');
    await expect(refPowerLoc).toHaveText(baselinePower);

    // 5. Cathode-only treatment assigned to anode
    await fileInput.setInputFiles({
      name: 'cathode-treatment.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({ schemaVersion: '0.3.0', config: { surfaceTreatmentId: 'gdl' } }),
        'utf8'
      ),
    });
    await expect(importWarn).toContainText('cathode-scoped');
    await expect(refPowerLoc).toHaveText(baselinePower);

    // 6. OCV (∞ Ω) Export -> Mutate Config -> Re-Import Round-Trip
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByTestId('initial-cod-slider').fill('1600');
    await page.locator('#select-cathode-material').selectOption('mno2');
    await page.getByTestId('r-ext-ocv-toggle').click();

    await expect(page.getByTestId('r-ext-ocv-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('r-ext-slider')).toBeDisabled();
    await expect(page.getByTestId('r-ext-input')).toBeDisabled();
    await expect(refCurrentLoc).toContainText('0.00 A/m²');
    await expect(refPowerLoc).toContainText('0.0 mW/m²');
    const expectedOcvVoltage = (await refVoltageLoc.innerText()).trim();

    await page.getByRole('tab', { name: 'Analyze' }).click();
    const [manifestDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.side-panel').getByRole('button', { name: 'Export JSON' }).click(),
    ]);
    const manifestPath = await manifestDownload.path();
    expect(manifestPath).toBeTruthy();
    const manifestText = fs.readFileSync(manifestPath!, 'utf8');
    expect(manifestText).toContain('"externalResistanceOhm": "Infinity"');
    expect(manifestText).toContain('"cathodeMaterialId": "mno2"');

    // Mutate configuration cleanly (different topology, finite resistance, different COD)
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(page.getByText('Dual-Chamber MFC — H-Cell / PEM')).toBeVisible();
    await expect(refPowerLoc).not.toContainText('0.0 mW/m²');
    expect(parseLeadingNumber(await refPowerLoc.innerText())).toBeGreaterThan(1);

    // Re-import the exported OCV manifest and assert exact restoration
    await fileInput.setInputFiles({
      name: 'ocv-roundtrip-manifest.json',
      mimeType: 'application/json',
      buffer: Buffer.from(manifestText, 'utf8'),
    });

    await expect(importWarn).toHaveCount(0);
    await expect(page.locator('.top-bar .subtitle')).toHaveText('Air-Cathode');
    await expect(refCurrentLoc).toContainText('0.00 A/m²');
    await expect(refPowerLoc).toContainText('0.0 mW/m²');
    await expect(refVoltageLoc).toHaveText(expectedOcvVoltage);

    await page.getByRole('tab', { name: 'Parameters' }).click();
    await expect(page.getByTestId('r-ext-ocv-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('r-ext-slider')).toBeDisabled();
    await expect(page.getByTestId('r-ext-input')).toBeDisabled();
    await expect(page.getByTestId('initial-cod-slider')).toHaveValue('1600');
    await expect(page.locator('#select-cathode-material')).toHaveValue('mno2');

    expect(errors, `Manifest round-trip emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('handles rapid R_ext slider sweeps without stale-state snap-back while Band 2 stays frozen', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    // Isolate rapid worker queue stress test from SwiftShader main-thread throttling so fills fire back-to-back
    await disableWebGL(page);

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();

    // Pause Band 2 at Day 10 so we verify live sweeps never mutate frozen experiment state
    await page.getByTestId('exp-seek-slider').fill('10');
    await expect(page.getByTestId('exp-clock')).toContainText('10d');
    const frozenClockBefore = ((await page.getByTestId('exp-clock').textContent()) ?? '').trim();
    const frozenExpPowerBefore = (
      await page.getByTestId('exp-kpi-power').locator('strong').innerText()
    ).trim();
    const frozenSnapshotTextBefore = (
      (await page.locator('#dynamic-experiment .exp-snapshot-text').textContent()) ?? ''
    ).trim();

    // Rapidly sweep R_ext across 12 values in tight succession ending at 650 Ω
    const sweepValues = [
      '20',
      '2900',
      '50',
      '2400',
      '90',
      '1800',
      '140',
      '1200',
      '70',
      '2100',
      '300',
      '650',
    ];
    const rInput = page.getByTestId('r-ext-input');
    for (const val of sweepValues) {
      await rInput.fill(val);
    }

    const refVoltageLoc = page.locator('[data-metric-id="voltage"] .prediction-value');
    const refCurrentLoc = page.locator('[data-metric-id="currentDensity"] .prediction-value');
    const refPowerLoc = page.locator('[data-metric-id="powerDensity"] .prediction-value');

    await expect(rInput).toHaveValue('650');
    await page.waitForFunction(
      () =>
        document.querySelector('.live-prediction-bar')?.getAttribute('aria-busy') === 'false' &&
        !document.querySelector('[data-testid="live-updating-pill"]'),
      { timeout: 10_000 }
    );
    await page.waitForTimeout(250);

    const settledVoltage = (await refVoltageLoc.innerText()).trim();
    const settledCurrent = (await refCurrentLoc.innerText()).trim();
    const settledPower = (await refPowerLoc.innerText()).trim();

    // Re-verify after another settle window to confirm zero stale-reply snap-back
    await page.waitForTimeout(350);
    await expect(refVoltageLoc).toHaveText(settledVoltage);
    await expect(refCurrentLoc).toHaveText(settledCurrent);
    await expect(refPowerLoc).toHaveText(settledPower);

    // Physical Ohm's law sanity on displayed Band 1 KPIs for R_ext = 650 Ω, A = 25 cm² = 0.0025 m²
    const vVal = parseLeadingNumber(settledVoltage);
    const jVal = parseLeadingNumber(settledCurrent);
    const pValMw = parseLeadingNumber(settledPower);
    expect(jVal).toBeGreaterThan(0);
    const impliedResistanceOhm = vVal / (jVal * 0.0025);
    expect(impliedResistanceOhm).toBeGreaterThan(615);
    expect(impliedResistanceOhm).toBeLessThan(685);
    expect(Math.abs(pValMw - vVal * jVal * 1000)).toBeLessThan(6);

    // Confirm exact match against an isolated single-step settle at 650 Ω
    await rInput.fill('640');
    await page.waitForTimeout(200);
    await rInput.fill('650');
    await page.waitForTimeout(250);
    await expect(refVoltageLoc).toHaveText(settledVoltage);
    await expect(refCurrentLoc).toHaveText(settledCurrent);
    await expect(refPowerLoc).toHaveText(settledPower);

    // Band 2 paused experiment must remain strictly frozen with drift banner displayed
    await expect(page.getByTestId('exp-clock')).toHaveText(frozenClockBefore);
    await expect(page.getByTestId('exp-kpi-power').locator('strong')).toHaveText(
      frozenExpPowerBefore
    );
    await expect(page.locator('#dynamic-experiment .exp-snapshot-text')).toHaveText(
      frozenSnapshotTextBefore
    );
    await expect(page.getByTestId('config-drift-banner')).toBeVisible();
    await expect(page.locator('[data-drift-key="externalResistanceOhm"]')).toBeVisible();

    expect(errors, `Rapid R_ext sweep emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('handles dual-reactor switches, EN/PL locale toggling, and repeated Band 2 run/reset cycles cleanly', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = attachErrorCollector(page);
    // Isolate state/locale/worker reset stress from parallel SwiftShader 3D contention (3D disposal is profiled in scripts/perf-baseline.mjs)
    await disableWebGL(page);

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });

    // Verify EN <-> PL <html lang> synchronization and Band 1 / Band 2 localization
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('live-reference-strip')).toContainText('Live Reference');
    await expect(page.locator('#dynamic-experiment')).toContainText('Time-Dependent Experiment');

    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('live-reference-strip')).toContainText('Referencja na żywo');
    await expect(page.locator('#dynamic-experiment')).toContainText('Eksperyment w czasie');

    // Run one playback/reset cycle in Polish (Wave 1 localized PL comma decimal clock: 0d 0,0h)
    await page.getByTestId('exp-play-pause').click();
    await expect(page.getByTestId('exp-run-state')).toContainText('Trwa');
    await expect(page.getByTestId('exp-clock')).not.toContainText('0d 0,0h');
    await page.getByTestId('exp-play-pause').click();
    await expect(page.getByTestId('exp-run-state')).toContainText('Wstrzymany');
    await page.getByTestId('exp-reset').click();
    await expect(page.getByTestId('exp-clock')).toContainText('0d 0,0h');
    await expect(page.getByTestId('exp-run-state')).toContainText('Gotowy');

    // Switch back to EN and run 3 full Air-Cathode <-> H-Cell + Experiment run/seek/reset cycles
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const domNodeCounts: number[] = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      // H-Cell cycle
      await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
      await expect(page.getByText('Dual-Chamber MFC — H-Cell / PEM')).toBeVisible();
      await page.getByTestId('exp-reset').click();
      await expect(page.getByTestId('exp-clock')).toContainText('0d 0.0h');
      await expect(page.getByTestId('exp-run-state')).toContainText('Ready');
      await page.getByTestId('exp-seek-slider').fill('14');
      await expect(page.getByTestId('exp-clock')).toContainText('14d', { timeout: 10_000 });
      await expect(page.locator('[data-testid="exp-physics-checks"] li.check-pass')).toHaveCount(6);
      await page.getByTestId('exp-reset').click();
      await expect(page.getByTestId('exp-clock')).toContainText('0d 0.0h');
      await expect(page.getByTestId('exp-run-state')).toContainText('Ready');

      // Air-Cathode cycle (with live Play -> Pause -> Reset)
      await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();
      await expect(page.locator('.top-bar .subtitle')).toHaveText('Air-Cathode');
      await page.getByTestId('exp-play-pause').click();
      await expect(page.getByTestId('exp-run-state')).toContainText('Running');
      await expect(page.getByTestId('exp-clock')).not.toContainText('0d 0.0h');
      await page.getByTestId('exp-play-pause').click();
      await expect(page.getByTestId('exp-run-state')).toContainText('Paused');
      await page.getByTestId('exp-reset').click();
      await expect(page.getByTestId('exp-clock')).toContainText('0d 0.0h');
      await expect(page.getByTestId('exp-run-state')).toContainText('Ready');

      domNodeCounts.push(await page.evaluate(() => document.querySelectorAll('*').length));
    }

    // Bounded DOM check across repeated topology/experiment resets
    expect(domNodeCounts[2] - domNodeCounts[0]).toBeLessThanOrEqual(20);
    expect(errors, `Dual-reactor/reset cycles emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('maintains zero horizontal overflow, accessible controls, and keyboard 2D inspection on mobile 390×844', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    // Isolate mobile responsive & keyboard 2D inspection from parallel SwiftShader 3D contention with lab.spec.ts
    await disableWebGL(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto('/');
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();

    const assertNoHorizontalOverflow = async (contextLabel: string) => {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        metrics.scrollWidth,
        `Horizontal overflow detected in ${contextLabel}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
      ).toBeLessThanOrEqual(metrics.clientWidth + 1);
    };

    await assertNoHorizontalOverflow('mobile EN Band 1 (Research 2D)');

    // Verify compact single-row mobile header (#33) and build/viewport diagnostics (#29)
    const topBarBox = await page.locator('header.top-bar').boundingBox();
    expect(topBarBox, 'header.top-bar bounding box missing').toBeTruthy();
    expect(topBarBox!.height, 'Compact mobile <=640px header should stay single-row').toBeLessThanOrEqual(76);
    await expect(page.getByTestId('build-diagnostics-id')).toContainText('390×844');
    await expect(page.getByTestId('build-diagnostics-id')).toHaveAttribute('data-layout-mode', 'compact');

    // Open mobile header menu to verify accessible icon buttons and segmented aria-pressed state
    const menuBtn = page.getByTestId('mobile-header-menu-btn');
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    for (const label of ['Light Studio', 'Dark Graphite', 'Switch to 3D reactor view']) {
      await expect(page.getByRole('button', { name: label })).toHaveAttribute('aria-label', label);
    }

    const segmentedStates = await page.locator('.segmented button').evaluateAll((buttons) =>
      buttons.map((b) => ({
        text: (b.textContent ?? '').trim(),
        ariaPressed: b.getAttribute('aria-pressed'),
      }))
    );
    expect(segmentedStates.length).toBeGreaterThan(8);
    for (const btn of segmentedStates) {
      expect(
        btn.ariaPressed === 'true' || btn.ariaPressed === 'false',
        `Segmented button "${btn.text}" missing boolean aria-pressed`
      ).toBe(true);
    }

    // Escape closes mobile header menu cleanly and restores focus to menu button
    await page.keyboard.press('Escape');
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');

    // Check Band 2 on mobile EN via mobile workspace switcher
    await page.getByTestId('mobile-nav-experiment').click();
    await expect(page.locator('#dynamic-experiment')).toBeVisible();
    await assertNoHorizontalOverflow('mobile EN Band 2');

    // Check Explore mode on mobile EN via compact mobile header menu
    await page.getByTestId('mobile-nav-lab').click();
    await menuBtn.click();
    await page.getByRole('button', { name: 'Explore', exact: true }).click();
    await assertNoHorizontalOverflow('mobile EN Explore mode');
    await menuBtn.click();
    await page.getByRole('button', { name: 'Research', exact: true }).click();

    // Check Polish locale on mobile Reactor view
    await page.getByTestId('mobile-nav-reactor').click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await assertNoHorizontalOverflow('mobile PL Band 1');

    // Switch back to EN & test 2D SVG fallback keyboard inspection (Enter & Space + keyboard Close)
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    const anodeSvgBtn = page.locator('.fallback-2d-svg [role="button"][aria-label="Anode electrode"]');
    await anodeSvgBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('part-inspector-card')).toBeVisible();
    await expect(page.getByTestId('part-inspector-card')).toContainText('Anode electrode');

    const biofilmSvgBtn = page.locator('.fallback-2d-svg [role="button"][aria-label="Electrogenic biofilm"]');
    await biofilmSvgBtn.focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('part-inspector-card')).toContainText('Electrogenic biofilm');

    const closeBtn = page.getByRole('button', { name: 'Close component details' });
    await closeBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('part-inspector-card')).toBeHidden();

    expect(errors, `Mobile responsive/keyboard test emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Phase 2 core regressions: default Microbe Batch Matrix, Nafion membraneThicknessM sweep, Sweep1DChart tap/keyboard + table, 2D circuit click & L2 HUD, and PL terminology parity', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await disableWebGL(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();

    // 1. 2D Fallback external circuit pointer hitbox opens Part Inspector cleanly (regression vs 4px hollow stroke)
    await page.getByTestId('fallback-2d-external-circuit').click();
    await expect(page.getByTestId('part-inspector-card')).toBeVisible();
    await expect(page.getByTestId('part-inspector-card')).toContainText(/External load circuit/i);
    await page.getByRole('button', { name: 'Close component details' }).click();
    await expect(page.getByTestId('part-inspector-card')).toBeHidden();

    // 2. 2D Fallback L2 multi-field selector + live fidelity badge parity (replaces hardcoded "65% X_max")
    await page.locator('button[data-fidelity="L2"]').click();
    await expect(page.getByTestId('fallback-2d-l2-hud')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('fallback-2d-fidelity-badge')).toContainText(/L2/i);
    await page.locator('[data-l2-field-2d="oxygen"]').click();
    await expect(page.locator('[data-l2-field-2d="oxygen"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-l2-field-2d="current"]').click();
    await expect(page.locator('[data-l2-field-2d="current"]')).toHaveAttribute('aria-pressed', 'true');

    // Switch back to L1 & select Nafion 117 so membraneThicknessM sweep domain is adjustable
    await page.locator('button[data-fidelity="L1"]').click();
    await page.locator('#select-membrane-type').selectOption('nafion-117');

    // 3. Runs & A/B -> Sweeps: membraneThicknessM axis appears & runs 1D sweep with tap/keyboard selection + data table
    await page.getByRole('tab', { name: 'Runs & A/B' }).click();
    await expect(page.getByTestId('sweeps-compare-workbench')).toBeVisible();
    await page.getByTestId('sweeps-subtab-sweeps').click();

    const paramSelect = page.getByTestId('sweep-1d-param-select');
    await expect(paramSelect.locator('option[value="membraneThicknessM"]')).toHaveCount(1);
    await paramSelect.selectOption('membraneThicknessM');
    await page.getByTestId('run-sweep-1d-btn').click();
    await expect(page.getByTestId('sweep-1d-chart')).toBeVisible({ timeout: 25_000 });

    const firstPoint = page.getByTestId('sweep-1d-point-0');
    const secondPoint = page.getByTestId('sweep-1d-point-1');
    await firstPoint.click();
    const readout0 = await page.getByTestId('sweep-1d-readout').innerText();
    await secondPoint.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('sweep-1d-readout')).not.toHaveText(readout0);

    const tableDrawer = page.getByTestId('sweep-1d-data-table');
    await tableDrawer.locator('summary').click();
    await expect(tableDrawer).toHaveAttribute('open', '');
    await expect(tableDrawer.locator('tbody tr').first()).toBeVisible();

    // 4. Controlled Batch Matrix default Microbe category runs cleanly (regression vs unknown rhodoferax_ferrireducens ID)
    await page.getByTestId('sweeps-subtab-matrix').click();
    await page.getByTestId('matrix-category-select').selectOption('microbe');
    await page.getByTestId('run-matrix-btn').click();
    await expect(page.getByTestId('controlled-matrix-table')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('controlled-matrix-table').locator('tbody tr').first()).toBeVisible();

    // 5. Polish scientific terminology & decimal formatting parity (localized material badge, Spadek w matrycy, ChZT, L2 colorbar comma decimals)
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('fallback-2d-fidelity-badge')).not.toContainText('Graphite brush');
    await page.getByRole('tab', { name: 'Parametry' }).click();
    await page.locator('button[data-fidelity="L2"]').click();
    await expect(page.getByTestId('fallback-2d-l2-hud')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-l2-field-2d="phi_l"]').click();
    const plColorbarText = (await page.locator('.fallback-2d-colorbar-inline').innerText()).trim();
    expect(plColorbarText).toMatch(/\d,\d{2}/);
    expect(plColorbarText).not.toMatch(/\d\.\d/);
    await page.getByRole('tab', { name: 'Analiza' }).click();
    await expect(page.getByTestId('l2-profile-metrics')).toContainText('Spadek w matrycy');
    await expect(page.getByTestId('live-reference-strip')).toContainText('ChZT');

    expect(errors, `Phase 2 core regression test emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });
});
