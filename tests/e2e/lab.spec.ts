import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = process.env.MFC_SCREENSHOT_DIR || '';

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  // Pause WebGL particle demand-loop briefly during PNG capture so SwiftShader never starves Chromium compositor commits.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, name),
      fullPage: false,
      animations: 'disabled',
    });
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

test.describe('MFC Lab Studio — Issue #1 & #2 Full Dual-Domain E2E Verification', () => {
  test('verifies Band 1 Live Reference independence, Band 2 Time Experiment (fresh/mature, drift interventions, overlay, charts), both reactors, EN/PL, dark theme, mobile & 2D fallback', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(1200);

    // 1. Switch to EN explicitly & verify <html lang="en"> sync + Band 1 Live Reference strip
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.top-bar .subtitle')).toHaveText('Air-Cathode');
    await expect(page.locator('.live-prediction-bar .prediction-card')).toHaveCount(4);
    await expect(page.getByTestId('live-reference-strip')).toContainText('not steady state');
    await expect(page.getByTestId('dominant-loss-chip')).toBeVisible();

    const separator = page.locator('#select-membrane-type');
    await expect(separator).toHaveValue('membraneless');
    for (const id of ['nafion-117', 'ultrex-cmi7000', 'ceramic-terracotta']) {
      await separator.selectOption(id);
      await expect(separator).toHaveValue(id);
      await expect(page.locator('.top-bar .subtitle')).toHaveText('Air-Cathode');
    }
    await separator.selectOption('membraneless');

    // Open legend & verify all 12 items render cleanly without clipping
    await page.locator('.legend-toggle').click();
    await expect(page.locator('.legend-list li')).toHaveCount(12);
    await maybeShot(page, '01-band1-air-cathode-en-light.png');
    await page.locator('.legend-toggle').click();

    // Click legend/part check: selecting a part shows Part Inspector in Research mode too
    await page.locator('.legend-toggle').click();
    await page.locator('.legend-list button', { hasText: 'Electrogenic biofilm' }).click();
    await expect(page.getByTestId('part-inspector-card')).toBeVisible();
    await page.getByRole('button', { name: 'Close component details' }).click();
    await expect(page.getByTestId('part-inspector-card')).toBeHidden();
    await page.locator('.legend-toggle').click();

    // Measure live frame times (SwiftShader headless software WebGL noted)
    const frameMetrics = await page.evaluate(async () => {
      const deltas: number[] = [];
      await new Promise<void>((resolve) => {
        let last = performance.now();
        let count = 0;
        const step = (now: number) => {
          if (count > 0) deltas.push(now - last);
          last = now;
          count++;
          if (count >= 30) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const sorted = [...deltas].sort((a, b) => a - b);
      return {
        p50: sorted[Math.floor(sorted.length * 0.5)],
        p95: sorted[Math.floor(sorted.length * 0.95)],
      };
    });
    console.log(
      `[PERF] Frame-time (headless WebGL): p50=${frameMetrics.p50.toFixed(1)}ms, p95=${frameMetrics.p95.toFixed(1)}ms`
    );

    // 2. Verify dynamic STL export via consolidated Export 3D menu produces non-empty binary download
    await page.getByTestId('export-3d-menu-btn').click();
    const [stlDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-stl-btn').click(),
    ]);
    expect(stlDownload.suggestedFilename()).toContain('.stl');
    const stlPath = await stlDownload.path();
    expect(stlPath && fs.statSync(stlPath).size).toBeGreaterThan(1000);

    // 3. Preserve Issue #1 regression gates on Band 1: anode treatment filter, OCV toggle, manual R_int, L0 isolation, specific warnings, catalyst sensitivity
    const treatmentOptions = await page
      .locator('#select-surface-treatment option')
      .allTextContents();
    expect(treatmentOptions.length).toBe(7);
    expect(treatmentOptions.join(' ')).not.toContain('Gas-diffusion layer');

    const initialRefPowerText = await page
      .locator('[data-metric-id="powerDensity"] .prediction-value')
      .innerText();
    await page.getByTestId('r-ext-ocv-toggle').click();
    await expect(page.locator('[data-metric-id="currentDensity"] .prediction-value')).toContainText('0.00 A/m²');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toContainText('0.0 mW/m²');
    await page.getByTestId('r-ext-ocv-toggle').click();
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toHaveText(initialRefPowerText);

    const deriveCheckbox = page.locator('.checkbox-row input[type="checkbox"]');
    await deriveCheckbox.uncheck();
    const manualRSlider = page.getByTestId('manual-r-int-slider');
    await expect(manualRSlider).toBeVisible();
    await manualRSlider.fill('250');
    await page.waitForTimeout(150);
    await deriveCheckbox.check();
    await expect(manualRSlider).toBeHidden();

    // L0 disables L1 controls and shows 5/5 physics checks
    await expect(page.getByRole('heading', { name: 'Model level', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Operating conditions', exact: true })).toBeVisible();
    await expect(page.locator('#model-level-description')).toContainText('Recommended starting point');
    await page.getByRole('button', { name: 'L0 – Simplified Circuit' }).click();
    await expect(page.locator('#model-level-description')).toContainText('without biology or transport');
    await expect(page.locator('#select-anode-material')).toBeDisabled();
    await expect(page.locator('#select-cathode-material')).toBeDisabled();
    await expect(page.locator('#select-gdl')).toBeDisabled();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('[data-testid="ref-physics-checks"] li.check-pass')).toHaveCount(5);
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByRole('button', { name: 'L1 – Biology & Electrochemistry' }).click();
    await expect(page.locator('#select-cathode-material')).toBeEnabled();

    // Specific warning banners
    await page.locator('#select-microbe-species').selectOption('geoglobus_ahangari');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeVisible();
    await page.locator('#select-microbe-species').selectOption('geobacter_sulfurreducens_pca');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeHidden();

    // Cathode catalyst sensitivity updates Band 1 immediately without pressing Play
    await page.locator('#select-cathode-material').selectOption('plain-carbon');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).not.toHaveText(
      initialRefPowerText
    );
    await page.locator('#select-cathode-material').selectOption('pt-c');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toHaveText(initialRefPowerText);

    // 4. Band 2 Time-Dependent Experiment: Fresh vs Mature, Seek, Run/Pause, Speed, Drift Interventions, Trajectory Overlay
    await page.getByTestId('jump-to-experiment-pill').click();
    await page.waitForTimeout(300);

    // Fresh inoculation starts at 4% biofilm with non-zero OCV displayed
    const expSection = page.locator('#dynamic-experiment');
    await expect(expSection).toBeVisible();
    await expect(expSection.locator('button[data-inoculum="fresh"]')).toHaveAttribute('aria-pressed', 'true');
    const freshKpiDay0Power = await expSection.getByTestId('exp-kpi-power').locator('strong').innerText();

    // Switch to Mature (65%) and verify higher initial loaded power than fresh, then switch back to Fresh
    await expSection.locator('button[data-inoculum="mature"]').click();
    const expPowerStrong = expSection.getByTestId('exp-kpi-power').locator('strong');
    await expect(expPowerStrong).not.toHaveText(freshKpiDay0Power, { timeout: 10_000 });
    const matureKpiDay0Power = await expPowerStrong.innerText();
    expect(parseFloat(matureKpiDay0Power)).toBeGreaterThan(parseFloat(freshKpiDay0Power));
    await expSection.locator('button[data-inoculum="fresh"]').click();
    await expect(expSection.locator('button[data-inoculum="fresh"]')).toHaveAttribute('aria-pressed', 'true');

    // Benchmark 30-day deterministic Band 2 seek & verify Band 1 Live Reference NEVER changed!
    const seekStart = Date.now();
    await expSection.locator('button[data-exp-milestone="end"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('30d');
    console.log(`[PERF] 30-day deterministic Band 2 worker seek wall time: ${Date.now() - seekStart}ms`);
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toHaveText(initialRefPowerText);
    await expect(page.getByTestId('exp-stabilization-pill')).toContainText('Stabilized');
    await expect(page.getByTestId('chart-electrical')).toBeVisible();
    await expect(page.getByTestId('chart-substrate-biology')).toBeVisible();
    await expect(page.getByTestId('chart-efficiency-energy')).toBeVisible();

    // Save the 30-day Fresh trajectory for overlay comparison
    await page.getByTestId('save-trajectory-btn').click();

    // Switch to Mature (65%), seek to Day 7, verify Run/Pause/+1d, then edit R_ext in Band 1 -> Config Drift Banner!
    await expSection.locator('button[data-inoculum="mature"]').click();
    await expSection.locator('button[data-exp-milestone="7"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('7d');

    // Step +1d -> Day 8
    await page.getByTestId('exp-step-1d').click();
    await expect(page.getByTestId('exp-clock')).toContainText('8d');

    // Edit Band 1 R_ext while Band 2 is paused at Day 8 -> Band 1 updates immediately, Band 2 shows Drift Banner!
    await page.getByTestId('r-ext-input').fill('480');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).not.toHaveText(
      initialRefPowerText,
      { timeout: 10_000 }
    );

    await expect(page.getByTestId('config-drift-banner')).toBeVisible();
    await expect(page.getByTestId('drift-apply-intervention')).toBeVisible();

    // Apply operating change as logged intervention -> Marker E1 + Event logged, history preserved!
    await page.getByTestId('drift-apply-intervention').click();
    await expect(page.getByTestId('config-drift-banner')).toBeHidden();
    await expect(page.getByTestId('exp-events-list').locator('li')).toHaveCount(1);

    // Seek forward to Day 20 -> Day 8 intervention marker stays visible on all 3 charts!
    await page.getByTestId('exp-seek-slider').fill('20');
    await expect(page.getByTestId('exp-clock')).toContainText('20d');
    await expect(page.locator('#dynamic-experiment [data-event-marker]')).toHaveCount(3);
    await expect(page.locator('[data-testid="exp-physics-checks"] li.check-pass')).toHaveCount(6);

    // Overlay saved 30d Fresh trajectory onto current Mature+Intervention charts
    const compareSelect = page.getByTestId('compare-trajectory-select');
    const compareOptionVal = await compareSelect
      .locator('option:not([value=""])')
      .first()
      .getAttribute('value');
    expect(compareOptionVal).toBeTruthy();
    await compareSelect.selectOption(compareOptionVal!);
    await page.waitForTimeout(200);
    // Scroll cleanly to #dynamic-experiment respecting scroll-margin-top under sticky top bar
    await page.evaluate(() => {
      document.getElementById('dynamic-experiment')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await page.waitForTimeout(200);
    await maybeShot(page, '02-band2-experiment-trajectories-intervention.png');

    // Structural drift check: changing Initial COD in Band 1 hides Apply Intervention and requires Restart!
    await page.getByTestId('initial-cod-slider').fill('1800');
    await page.waitForTimeout(200);
    await expect(page.getByTestId('config-drift-banner')).toBeVisible();
    await expect(page.getByTestId('drift-apply-intervention')).toBeHidden();
    await expect(page.getByTestId('drift-restart-live')).toBeVisible();
    await page.getByTestId('drift-restart-live').click();
    await expect(page.getByTestId('exp-clock')).toContainText('0d');

    // Restore default resistance & COD for clean H-Cell / Analyze / A/B verification
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(page.getByText('Dual-Chamber MFC — H-Cell / PEM')).toBeVisible();

    // Test Scene Source toggle (Live Reference vs Experiment)
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await page.getByTestId('scene-source-experiment').click();
    await expect(page.getByTestId('scene-source-overlay')).toContainText('Experiment');
    await page.getByTestId('scene-source-reference').click();
    await expect(page.getByTestId('scene-source-overlay')).toContainText('Live Reference');

    // Analyze tab: verify Loss Breakdown, Polarization with operating-point marker, Tornado (no -0), 6/6 Physics checks
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('.stacked-bar')).toBeVisible();
    await expect(page.locator('.tornado-row')).toHaveCount(8);
    const tornadoTexts = await page.locator('.tornado-nums').allTextContents();
    for (const txt of tornadoTexts) {
      expect(txt).not.toMatch(/(?:^|\s)-0(?:\s|\/|$)/);
    }
    await expect(page.locator('[data-testid="ref-physics-checks"] li.check-pass')).toHaveCount(6);

    // JSON manifest export + Issue #3 catalogSchemaVersion & catalogProvenance check
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON' }).first().click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toContain('-manifest.json');
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).toBeTruthy();
    const exportedManifest = JSON.parse(fs.readFileSync(jsonPath!, 'utf8')) as {
      catalogSchemaVersion?: string;
      catalogProvenance?: { anodeMaterial?: { id?: string }; cathodeCatalyst?: { id?: string } };
    };
    expect(exportedManifest.catalogSchemaVersion).toBe('1.0.0');
    expect(exportedManifest.catalogProvenance?.anodeMaterial?.id).toBeTruthy();
    expect(exportedManifest.catalogProvenance?.cathodeCatalyst?.id).toBeTruthy();

    // Quick A/B pair comparison inside Worker + Dark Theme screenshot
    await page.getByRole('button', { name: 'A/B', exact: true }).click();
    await expect(page.getByTestId('pair-compare-table')).toBeVisible();
    await expect(page.getByTestId('pair-compare-table').locator('tbody tr')).toHaveCount(5);
    const compareLegend = await page.locator('.card-accent .chart-legend').innerText();
    expect(compareLegend).toContain('P (Run A)');
    expect(compareLegend).toContain('Run B');
    const peakMatches = [...compareLegend.matchAll(/(\d+)\s*mW\/m²/g)].map((m) => Number(m[1]));
    expect(peakMatches.length).toBe(2);
    expect(peakMatches[1]).toBeGreaterThan(peakMatches[0]);

    // Dark Graphite Studio theme + Cutaway H-Cell screenshot
    await page.getByRole('button', { name: 'Cutaway' }).click();
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.waitForTimeout(900);
    await maybeShot(page, '03-dark-hcell-compare-ab.png');

    // 5. Switch to Polish + Light Studio + verify <html lang="pl"> and localized strings (legend, warnings, Band 2)
    await page.getByRole('button', { name: 'Light Studio' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.getByRole('button', { name: 'MFC katoda powietrzna' }).click();
    await page.getByRole('button', { name: 'Widok ogólny' }).click();
    await page.waitForTimeout(700);
    await page.locator('.legend-toggle').click();
    await expect(page.locator('.legend-list')).toContainText('wyłącznie przewód zewnętrzny');
    await expect(page.locator('.legend-list')).toContainText('kationy (schematycznie)');
    await expect(page.locator('#dynamic-experiment')).toContainText('Eksperyment w czasie');
    await maybeShot(page, '04-polish-air-cathode-legend.png');
    await page.locator('.legend-toggle').click();

    // 6. Test 2D Accessible Fallback + keyboard Enter activation + Desktop 2D screenshot
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.getByRole('button', { name: 'Switch to 2D schematic view' }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    const anode2d = page.locator('.fallback-2d-svg [role="button"]').first();
    await anode2d.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('part-inspector-card')).toBeVisible();
    await maybeShot(page, '05-desktop-2d-fallback.png');

    // 7. Mobile 390×844 layout verification (Band 1 & Band 2)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await maybeShot(page, '06-mobile-390x844-band1.png');
    await page.getByTestId('mobile-nav-experiment').click();
    await page.waitForTimeout(250);
    await maybeShot(page, '07-mobile-390x844-band2.png');

    expect(errors, `Console/page errors detected: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #3 Provenance & Physical Basis drawers (EN Light & PL Dark), non-BET anode ordering, and catalogSchemaVersion manifest export', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(800);

    // 1. EN Light theme — Anode & Cathode Provenance & Physical Basis inspection
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const anodeProv = page.getByTestId('provenance-drawer-anode');
    await anodeProv.locator('summary').click();
    await expect(anodeProv).toHaveAttribute('open', '');
    await expect(anodeProv).toContainText('Catalog v1.0.0');
    await expect(anodeProv).toContainText('Fiber brush');
    await expect(anodeProv).toContainText('7100 m²/m³');
    await expect(anodeProv).toContainText('Info only · not in solver');
    await expect(anodeProv).toContainText('Context only · never in solver');
    await expect(anodeProv).toContainText('Unknown');
    await anodeProv.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await maybeShot(page, 'issue3-provenance-en-light.png');
    await anodeProv.locator('summary').click();

    const cathodeProv = page.getByTestId('provenance-drawer-cathode');
    await cathodeProv.locator('summary').click();
    await expect(cathodeProv).toHaveAttribute('open', '');
    await expect(cathodeProv).toContainText('PGM catalyst');
    await expect(cathodeProv).toContainText('0.5 mg/cm²');
    await expect(cathodeProv).toContainText('n_rds=1 derived Tafel');
    await expect(cathodeProv).toContainText('Active two-film GDL transport');
    await cathodeProv.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await maybeShot(page, 'issue3-provenance-cathode-en-light.png');
    await cathodeProv.locator('summary').click();

    // Verify biochar (high BET 350) does NOT beat graphite-brush (low BET 7) on untreated Air-Cathode
    await page.locator('#select-surface-treatment').selectOption('none');
    await page.locator('#select-anode-material').selectOption('graphite-brush');
    await page.waitForTimeout(150);
    const powerValLoc = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const brushText = await powerValLoc.innerText();
    const brushPower = parseFloat(brushText);
    await page.locator('#select-anode-material').selectOption('biochar');
    await expect(powerValLoc).not.toHaveText(brushText, { timeout: 10_000 });
    const biocharPower = parseFloat(await powerValLoc.innerText());
    expect(brushPower).toBeGreaterThan(biocharPower);
    await page.locator('#select-anode-material').selectOption('graphite-brush');
    await page.locator('#select-surface-treatment').selectOption('heat-450');

    // 2. PL Dark Graphite theme — localized Provenance & Physical Basis drawers
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.waitForTimeout(300);

    const anodeProvPl = page.getByTestId('provenance-drawer-anode');
    await anodeProvPl.locator('summary').click();
    await expect(anodeProvPl).toContainText('Założenia modelu i źródła');
    await expect(anodeProvPl).toContainText('Katalog v1.0.0');
    await expect(anodeProvPl).toContainText('Szczotka włóknista');
    await expect(anodeProvPl).toContainText('Nieznane');
    await expect(anodeProvPl).toContainText('Tylko kontekst · poza solwerem');
    await expect(anodeProvPl).toContainText('Informacyjnie · poza solwerem');

    const microbeProvPl = page.getByTestId('provenance-drawer-microbe');
    await microbeProvPl.locator('summary').click();
    await expect(microbeProvPl).toContainText('Czysta kultura');
    await expect(microbeProvPl).toContainText('Nieznane');

    await anodeProvPl.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue3-provenance-pl-dark.png');

    // 3. Band 2 experiment JSON manifest includes catalogSchemaVersion 1.0.0 + catalogProvenance
    const [expJsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#dynamic-experiment').getByRole('button', { name: 'Eksport JSON' }).click(),
    ]);
    const expJsonPath = await expJsonDownload.path();
    expect(expJsonPath).toBeTruthy();
    const expManifest = JSON.parse(fs.readFileSync(expJsonPath!, 'utf8')) as {
      kind?: string;
      catalogSchemaVersion?: string;
      catalogProvenance?: { anodeMaterial?: { id?: string }; microbe?: { id?: string } };
    };
    expect(expManifest.kind).toBe('experiment');
    expect(expManifest.catalogSchemaVersion).toBe('1.0.0');
    expect(expManifest.catalogProvenance?.anodeMaterial?.id).toBe('graphite-brush');
    expect(expManifest.catalogProvenance?.microbe?.id).toBe('geobacter_sulfurreducens_pca');

    expect(errors, `Console/page errors detected: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #5 cathode ORR kinetics, catalyst loading, two-film GDL transport, flooding overrides, independent areas, and cathode masking (EN Light & PL Dark)', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(900);

    // 1. EN Light: Verify explicit normalization pill (P/A_a, P/A_c, P/V) and independent anode/cathode areas
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const normPill = page.getByTestId('normalization-pill');
    await expect(normPill).toBeVisible();
    await expect(normPill).toContainText('P/Aa:');
    await expect(normPill).toContainText('P/Ac:');
    await expect(normPill).toContainText('P/V:');

    const anodeAreaSlider = page.getByTestId('anode-area-slider');
    const cathodeAreaSlider = page.getByTestId('cathode-area-slider');
    const refPowerVal = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    // #64 Part A: Ac/Aa ratio moved from everyday controls into Analyze diagnostics
    await expect(page.getByTestId('area-ratio-chip')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('diagnostics-area-ratio')).toContainText('1.00');
    await page.getByRole('tab', { name: 'Parameters' }).click();

    // 2. Cathode masking check: compare graphite-brush vs graphite-plate at large vs small cathode area
    await page.locator('#select-surface-treatment').selectOption('none');
    await cathodeAreaSlider.fill('50');
    await expect(page.getByTestId('cathode-area-input')).toHaveValue('50');
    await page.locator('#select-anode-material').selectOption('graphite-brush');
    await page.waitForTimeout(250);
    const brushLargeText = (await refPowerVal.innerText()).trim();
    const pBrushLargeCat = parseFloat(brushLargeText);
    await page.locator('#select-anode-material').selectOption('graphite-plate');
    await expect(refPowerVal).not.toHaveText(brushLargeText);
    const pPlateLargeCat = parseFloat(await refPowerVal.innerText());
    const gainLargeCat = pBrushLargeCat - pPlateLargeCat;

    await cathodeAreaSlider.fill('5');
    await expect(page.getByTestId('cathode-area-input')).toHaveValue('5');
    await page.locator('#select-anode-material').selectOption('graphite-brush');
    await page.waitForTimeout(250);
    const pBrushSmallCat = parseFloat(await refPowerVal.innerText());
    await page.locator('#select-anode-material').selectOption('graphite-plate');
    await page.waitForTimeout(250);
    const pPlateSmallCat = parseFloat(await refPowerVal.innerText());
    const gainSmallCat = pBrushSmallCat - pPlateSmallCat;
    expect(gainLargeCat).toBeGreaterThan(gainSmallCat);

    // Match areas back to 25 cm² and restore default brush + heat-450
    await anodeAreaSlider.fill('25');
    await page.getByTestId('match-areas-btn').click();
    await expect(page.getByTestId('cathode-area-input')).toHaveValue('25');
    await page.locator('#select-anode-material').selectOption('graphite-brush');
    await page.locator('#select-surface-treatment').selectOption('heat-450');

    // 3. Cathode assembly preset & catalyst loading curve (L = 0 bare recovery + diminishing returns)
    const presetSelect = page.getByTestId('cathode-preset-select');
    const loadingSlider = page.getByTestId('catalyst-loading-slider');
    await presetSelect.selectOption('air-fe-n-c-4dl');
    await expect(page.locator('#select-cathode-material')).toHaveValue('fe-n-c');
    await expect(loadingSlider).toHaveValue('2');

    await presetSelect.selectOption('air-ptc-05-4dl');
    await expect(page.locator('#select-cathode-material')).toHaveValue('pt-c');
    await expect(loadingSlider).toHaveValue('0.5');
    await page.waitForTimeout(250);
    const pLoad05Text = (await refPowerVal.innerText()).trim();
    const pLoad05 = parseFloat(pLoad05Text);

    await loadingSlider.fill('0.1');
    await expect(refPowerVal).not.toHaveText(pLoad05Text);
    const pLoad01Text = (await refPowerVal.innerText()).trim();
    const pLoad01 = parseFloat(pLoad01Text);
    expect(pLoad05).toBeGreaterThan(pLoad01);

    await loadingSlider.fill('0');
    await expect(page.getByTestId('loading-bare-recovery-note')).toBeVisible();
    await expect(refPowerVal).not.toHaveText(pLoad01Text);
    const pLoad0 = parseFloat(await refPowerVal.innerText());
    expect(pLoad0).toBeLessThan(pLoad01);

    // Restore Pt/C 0.5 mg/cm² + 4 PTFE DLs
    await presetSelect.selectOption('air-ptc-05-4dl');
    await expect(page.getByTestId('loading-bare-recovery-note')).toBeHidden();
    await expect(refPowerVal).toHaveText(pLoad05Text);

    // 4. GDL selector (0 DL vs 4 DL vs 8 DL) + GDL Provenance Drawer screenshot (EN Light)
    const gdlSelect = page.getByTestId('gdl-select');
    const gdlDrawer = page.getByTestId('provenance-drawer-gdl');
    await gdlDrawer.locator('summary').click();
    await expect(gdlDrawer).toHaveAttribute('open', '');
    await expect(gdlDrawer).toContainText('A/m²');
    await expect(gdlDrawer).toContainText('m/s');

    await gdlSelect.selectOption('ptfe-0dl');
    await page.waitForTimeout(150);
    const gdlText0 = await gdlDrawer.innerText();
    await gdlSelect.selectOption('ptfe-8dl');
    await page.waitForTimeout(150);
    const gdlText8 = await gdlDrawer.innerText();
    expect(gdlText0).not.toEqual(gdlText8);
    await gdlSelect.selectOption('ptfe-4dl');
    await page.waitForTimeout(150);

    await gdlDrawer.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await maybeShot(page, 'issue5-cathode-gdl-controls-en-light.png');
    await gdlDrawer.locator('summary').click();

    // 5. Advanced Cathode Research Overrides: Flood GDL to s_w = 0.85 -> transport_limited warning -> Reset
    const overridesDrawer = page.getByTestId('cathode-overrides-drawer');
    await overridesDrawer.locator('summary').click();
    await expect(overridesDrawer).toHaveAttribute('open', '');
    const pNormal = parseFloat(
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').innerText()
    );
    await page.getByTestId('override-flood-btn').click();
    await page.waitForTimeout(200);
    await expect(page.locator('[data-warning-code="transport_limited"]')).toBeVisible();
    const pFlooded = parseFloat(
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').innerText()
    );
    expect(pFlooded).toBeLessThan(pNormal * 0.5);

    await overridesDrawer.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await maybeShot(page, 'issue5-cathode-overrides-flooding-en-light.png');

    // Verify Analyze tab cathode ORR diagnostics (n_rds = 1 Tafel slope ~91 mV/dec, NOT 29.9!) + v0.4.0 JSON export with parameterOverrides
    await page.getByRole('tab', { name: 'Analyze' }).click();
    const diagCard = page.getByTestId('cathode-orr-diagnostics');
    await expect(diagCard).toBeVisible();
    await expect(diagCard).toContainText('mV/dec');
    await expect(diagCard).not.toContainText('29.9 mV/dec');

    const [v04Download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.side-panel').getByRole('button', { name: 'Export JSON' }).click(),
    ]);
    const v04Path = await v04Download.path();
    expect(v04Path).toBeTruthy();
    const v04Manifest = JSON.parse(fs.readFileSync(v04Path!, 'utf8')) as {
      schemaVersion?: string;
      catalogProvenance?: { gdl?: { id?: string } };
      parameterOverrides?: Array<{ parameterPath?: string; overrideValue?: number }>;
    };
    expect(v04Manifest.schemaVersion).toBe('0.7.0');
    expect(v04Manifest.catalogProvenance?.gdl?.id).toBe('ptfe-4dl');
    expect(v04Manifest.parameterOverrides?.some((o) => o.parameterPath === 'gdl.waterSaturation')).toBe(true);

    // Reset overrides cleanly and verify L0 disables cathode/GDL/loading controls
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await overridesDrawer.locator('summary').click();
    await expect(overridesDrawer).toHaveAttribute('open', '');
    await page.getByTestId('reset-overrides-btn').click();
    await expect(page.locator('[data-warning-code="transport_limited"]')).toBeHidden();
    await expect(refPowerVal).toHaveText(pLoad05Text);

    await page.getByRole('button', { name: 'L0 – Simplified Circuit' }).click();
    await expect(presetSelect).toBeDisabled();
    await expect(loadingSlider).toBeDisabled();
    await expect(gdlSelect).toBeDisabled();
    await expect(cathodeAreaSlider).toBeDisabled();
    await page.getByRole('button', { name: 'L1 – Biology & Electrochemistry' }).click();

    // 6. PL Dark Graphite verification & screenshot
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('normalization-pill')).toContainText('P/Aa:');
    await gdlDrawer.locator('summary').click();
    await expect(gdlDrawer).toContainText('Założenia modelu i źródła');
    await gdlDrawer.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue5-cathode-gdl-pl-dark.png');

    expect(errors, `Issue #5 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #6 conductivityBasis toggle, H-Cell catholytePh split gradient, half-cell SHE/AgAgCl ledger, and EN/PL parity', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(900);

    // 1. EN Light on Air-Cathode: single-chamber pH note visible, NO catholytePh slider, conductivityBasis toggle active
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('single-chamber-ph-note')).toBeVisible();
    await expect(page.getByTestId('catholyte-ph-slider')).toHaveCount(0);

    // Air-Cathode default T = 28 °C -> reference_25C gives σ(28 °C) ≈ 0.850 S/m vs measured_at_operating_T 0.800 S/m
    const condReadout = page.getByTestId('effective-conductivity-readout');
    const condToggle = page.getByTestId('conductivity-basis-toggle');
    const refPowerVal = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const refVoltageVal = page.locator('[data-metric-id="voltage"] .prediction-value');

    await expect(condReadout).toContainText('0.850 S/m');
    const powerArrheniusText = (await refPowerVal.innerText()).trim();
    const powerArrhenius = parseFloat(powerArrheniusText);

    await condToggle.locator('button[data-basis="measured_at_operating_T"]').click();
    await expect(condToggle.locator('button[data-basis="measured_at_operating_T"]')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(condReadout).toContainText('0.800 S/m');
    await expect(refPowerVal).not.toHaveText(powerArrheniusText);
    const powerDirect = parseFloat(await refPowerVal.innerText());
    expect(powerArrhenius).toBeGreaterThan(powerDirect);

    // Restore reference_25C
    await condToggle.locator('button[data-basis="reference_25C"]').click();
    await expect(condReadout).toContainText('0.850 S/m');
    await expect(refPowerVal).toHaveText(powerArrheniusText);

    // 2. Switch to Dual-Chamber H-Cell: independent catholytePh slider + transmembrane ΔpH readout
    const airVoltageText = (await refVoltageVal.innerText()).trim();
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(page.getByText('Dual-Chamber MFC — H-Cell / PEM')).toBeVisible();
    await expect(refVoltageVal).not.toHaveText(airVoltageText);
    const catPhSlider = page.getByTestId('catholyte-ph-slider');
    const gradReadout = page.getByTestId('hcell-ph-gradient-readout');
    await expect(catPhSlider).toBeVisible();
    await expect(page.getByTestId('single-chamber-ph-note')).toHaveCount(0);
    await expect(gradReadout).toContainText('+0.0');

    const neutralVoltageText = (await refVoltageVal.innerText()).trim();
    const neutralVoltage = parseFloat(neutralVoltageText);

    // Acidic catholyte (pH_c = 5.5, ΔpH = -1.5) raises E_emf by +88.7 mV and lifts cell voltage
    await catPhSlider.fill('5.5');
    await expect(gradReadout).toContainText('-1.5');
    await expect(gradReadout).toContainText('+88.7 mV');
    await expect(refVoltageVal).not.toHaveText(neutralVoltageText);
    const acidicVoltage = parseFloat(await refVoltageVal.innerText());
    expect(acidicVoltage).toBeGreaterThan(neutralVoltage);

    // Screenshot 1 (EN Light): H-Cell catholytePh + conductivityBasis controls
    await page.getByTestId('catholyte-ph-control').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue6-hcell-ph-conductivity-en-light.png');

    // 3. Analyze tab: Half-cell Electrochemistry & pH/T Ledger (SHE vs Ag/AgCl toggle + scope disclosure)
    await page.getByRole('tab', { name: 'Analyze' }).click();
    const ledger = page.getByTestId('electrochemistry-ph-t-ledger');
    await expect(ledger).toBeVisible();
    await expect(page.getByTestId('ledger-e-an-eq')).toContainText('−0.296 V vs SHE');
    await expect(page.getByTestId('ledger-e-cat-eq')).toContainText('+0.893 V vs SHE');
    await expect(page.getByTestId('ledger-e-emf')).toContainText('1.189 V');
    await expect(page.getByTestId('ledger-fbio-ph')).toContainText('100.0 %');
    await expect(page.getByTestId('electrochemistry-scope-note')).toContainText('Imposed bulk pH only');

    // Switch reference scale to Ag/AgCl (sat. KCl) -> E_an,eq ≈ -0.493 V vs Ag/AgCl
    const refToggle = page.getByTestId('reference-electrode-toggle');
    await refToggle.getByRole('button', { name: 'Ag/AgCl' }).click();
    await expect(page.getByTestId('ledger-e-an-eq')).toContainText('−0.493 V vs Ag/AgCl');
    await expect(page.getByTestId('ledger-e-cat-eq')).toContainText('+0.696 V vs Ag/AgCl');

    // Screenshot 2 (EN Light): Analyze half-cell electrochemistry ledger (Ag/AgCl scale)
    await ledger.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue6-analyze-halfcell-ledger-en-light.png');

    // Switch back to SHE & verify Match pH_a button + L0 disabling
    await refToggle.getByRole('button', { name: 'SHE' }).click();
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByTestId('match-ph-btn').click();
    await expect(gradReadout).toContainText('+0.0');

    await page.getByRole('button', { name: 'L0 – Simplified Circuit' }).click();
    await expect(catPhSlider).toBeDisabled();
    await expect(condToggle.locator('button[data-basis="reference_25C"]')).toBeDisabled();
    await page.getByRole('button', { name: 'L1 – Biology & Electrochemistry' }).click();
    await expect(catPhSlider).toBeEnabled();

    // 4. PL Dark Graphite verification & screenshots
    await catPhSlider.fill('8.5');
    await expect(gradReadout).toContainText('+1.5');
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('catholyte-ph-control')).toContainText('Odczyn pH katolitu');
    await expect(condToggle).toContainText('Pomiar w 25 °C');

    await page.getByTestId('catholyte-ph-control').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue6-hcell-ph-conductivity-pl-dark.png');

    await page.getByRole('tab', { name: 'Analiza' }).click();
    await expect(ledger).toContainText('Bilans półogniw, pH i temperatury');
    await expect(page.getByTestId('electrochemistry-scope-note')).toContainText(
      'Wyłącznie zadane pH objętościowe'
    );
    await ledger.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue6-analyze-halfcell-ledger-pl-dark.png');

    expect(errors, `Issue #6 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #8 Half-Cell Polarization (SHE/Ag-AgCl), Cathode Tafel, Limiting-Mechanism Explainer, Regime Switches, L0 Unavailability, and Matched Material Overlay (EN Light & PL Dark)', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(900);

    // 1. EN Light: Band 1 limiting-regime chip + Analyze tab diagnostics
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('limiting-regime-chip')).toBeVisible();

    await page.getByRole('tab', { name: 'Analyze' }).click();
    const limitingPanel = page.getByTestId('limiting-mechanism-panel');
    await expect(limitingPanel).toBeVisible();
    await expect(page.getByTestId('limiting-primary-regime')).toBeVisible();
    await expect(page.getByTestId('limiting-bounds-grid')).toBeVisible();
    await expect(page.getByTestId('limiting-sensitivity-table')).toBeVisible();
    await expect(page.getByTestId('insensitivity-explainer')).toBeVisible();
    await expect(page.getByTestId('unmodeled-mechanisms-note')).toContainText('Not modeled in L1');

    // Whole-cell polarization chart marks BOTH fixed-load and peak-power (P_max, R_opt) with frozen-state caption
    const wholeCell = page.getByTestId('whole-cell-polarization-chart');
    await expect(wholeCell.locator('[data-marker="fixed-load"]')).toBeVisible();
    await expect(wholeCell.locator('[data-marker="peak-power"]')).toBeVisible();
    await expect(page.getByTestId('polarization-caption-strip')).toContainText('Frozen-state sweep');
    await expect(page.getByTestId('polarization-peak-summary')).toContainText('Pmax=');

    // Half-cell polarization chart & synced SHE <-> Ag/AgCl toggle
    const halfCellChart = page.getByTestId('half-cell-polarization-chart');
    await expect(halfCellChart).toBeVisible();
    await expect(halfCellChart).toHaveAttribute('data-ref-scale', 'SHE');
    await expect(page.getByTestId('half-cell-axis-scale')).toContainText('vs SHE');
    const yMaxShe = (await page.getByTestId('half-cell-y-max').textContent())?.trim() ?? '';
    const yMinShe = (await page.getByTestId('half-cell-y-min').textContent())?.trim() ?? '';

    await page.getByTestId('half-cell-ref-scale-toggle').getByRole('button', { name: 'Ag/AgCl' }).click();
    await expect(halfCellChart).toHaveAttribute('data-ref-scale', 'AgAgCl');
    await expect(page.getByTestId('half-cell-axis-scale')).toContainText('vs Ag/AgCl');
    await expect(page.getByTestId('half-cell-y-max')).not.toHaveText(yMaxShe);
    await expect(page.getByTestId('half-cell-y-min')).not.toHaveText(yMinShe);
    await expect(page.getByTestId('ledger-e-an-eq')).toContainText('vs Ag/AgCl');

    await page.getByTestId('half-cell-ref-scale-toggle').getByRole('button', { name: 'SHE' }).click();
    await expect(halfCellChart).toHaveAttribute('data-ref-scale', 'SHE');
    await expect(page.getByTestId('half-cell-y-max')).toHaveText(yMaxShe);

    // Cathode ORR Tafel chart
    const tafelChart = page.getByTestId('cathode-tafel-chart');
    await expect(tafelChart).toBeVisible();
    await expect(page.getByTestId('tafel-slope-badge')).toContainText('mV/dec');
    await expect(page.getByTestId('tafel-slope-badge')).not.toContainText('29.9');

    // Matched-condition Cathode Catalyst Overlay (Pt/C vs Plain Carbon under identical frozen conditions)
    const axisToggle = page.getByTestId('matched-compare-axis-toggle');
    await axisToggle.locator('button[data-compare-axis="cathode"]').click();
    await expect(page.getByTestId('matched-compare-select')).toHaveValue('plain-carbon');
    const matchedTable = page.getByTestId('matched-compare-table');
    await expect(matchedTable).toBeVisible();
    await expect(matchedTable).toContainText('Fixed-load P(R_ext)');
    await expect(matchedTable).toContainText('Peak power P_max');
    await expect(wholeCell.locator('[data-marker="compare-peak-power"]')).toBeVisible();

    // Screenshot 1 (EN Light): Limiting-Mechanism Diagnostics + Band 1 Regime Badge
    await limitingPanel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-analyze-diagnostics-en-light.png');

    // Screenshot 2 (EN Light): Matched-Condition Catalyst Overlay + Whole-Cell Polarization
    await page.getByTestId('matched-material-overlay-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-matched-overlay-en-light.png');

    // Screenshot 3 (EN Light): Half-Cell Polarization + Cathode ORR Tafel with Catalyst B Overlay
    await page.getByTestId('half-cell-polarization-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-halfcell-tafel-en-light.png');

    // Verify Anode overlay axis switches cleanly too, then turn overlay off
    await axisToggle.locator('button[data-compare-axis="anode"]').click();
    await expect(matchedTable).toBeVisible();
    await axisToggle.locator('button[data-compare-axis="none"]').click();
    await expect(matchedTable).toHaveCount(0);

    // 2. Regime switches: OCV (∞ Ω) and Flooded GDL (s_w = 0.85 -> cathode_o2_transport_limited)
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByTestId('r-ext-ocv-toggle').click();
    await expect(page.getByTestId('limiting-regime-chip')).toHaveAttribute(
      'data-regime-id',
      'open_circuit'
    );
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('limiting-primary-regime')).toHaveAttribute(
      'data-regime-id',
      'open_circuit'
    );
    await expect(page.getByTestId('insensitivity-explainer')).toContainText('zero current');

    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByTestId('r-ext-ocv-toggle').click();

    const overridesDrawer = page.getByTestId('cathode-overrides-drawer');
    await overridesDrawer.locator('summary').click();
    await expect(overridesDrawer).toHaveAttribute('open', '');
    await page.getByTestId('override-flood-btn').click();
    await expect(page.getByTestId('limiting-regime-chip')).toHaveAttribute(
      'data-regime-id',
      'cathode_o2_transport_limited'
    );
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('limiting-primary-regime')).toHaveAttribute(
      'data-regime-id',
      'cathode_o2_transport_limited'
    );
    await expect(
      page.locator('[data-insensitivity-id="cathode_o2_transport_masking"]')
    ).toBeVisible();

    // Reset flooding override
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await overridesDrawer.locator('summary').click();
    await page.getByTestId('reset-overrides-btn').click();
    await expect(page.getByTestId('limiting-regime-chip')).not.toHaveAttribute(
      'data-regime-id',
      'cathode_o2_transport_limited'
    );

    // 3. L0 honest unavailability checks (Half-Cell & Tafel hidden with explicit notices; N/A (L0) bounds)
    await page.getByRole('button', { name: 'L0 – Simplified Circuit' }).click();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('half-cell-unavailable-l0')).toBeVisible();
    await expect(page.getByTestId('cathode-tafel-unavailable-l0')).toBeVisible();
    await expect(page.getByTestId('half-cell-polarization-chart')).toHaveCount(0);
    await expect(page.getByTestId('cathode-tafel-chart')).toHaveCount(0);
    await expect(page.getByTestId('bound-supply-val')).toContainText('N/A (L0)');
    await expect(page.getByTestId('bound-o2-val')).toContainText('N/A (L0)');
    await expect(page.getByTestId('matched-material-overlay-card')).toContainText(
      'inactive in L0'
    );

    // Restore L1
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByRole('button', { name: 'L1 – Biology & Electrochemistry' }).click();

    // 4. PL Dark Graphite verification & screenshots
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.getByRole('tab', { name: 'Analiza' }).click();
    await expect(limitingPanel).toContainText('Diagnostyka ograniczeń i małej wrażliwości');
    await expect(page.getByTestId('unmodeled-mechanisms-note')).toContainText('Niemodelowane w L1');
    await expect(page.getByTestId('half-cell-polarization-card')).toContainText(
      'Polaryzacja półogniw'
    );
    await expect(page.getByTestId('cathode-tafel-card')).toContainText('Wykres Tafela ORR katody');

    // Enable MnO2 cathode overlay + Ag/AgCl scale in PL Dark for full visual inspection
    await axisToggle.locator('button[data-compare-axis="cathode"]').click();
    await page.getByTestId('matched-compare-select').selectOption('mno2');
    await expect(matchedTable).toBeVisible();
    await page.getByTestId('half-cell-ref-scale-toggle').getByRole('button', { name: 'Ag/AgCl' }).click();
    await expect(page.getByTestId('half-cell-axis-scale')).toContainText('wzgl. Ag/AgCl');

    await limitingPanel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-analyze-diagnostics-pl-dark.png');

    await page.getByTestId('matched-material-overlay-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-matched-overlay-pl-dark.png');

    await page.getByTestId('half-cell-polarization-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue8-halfcell-tafel-pl-dark.png');

    expect(errors, `Issue #8 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #7 substrate selector, Geobacter+Glucose incompatibility warning, Band 2 fresh biofilm startup (µm) & 3-pathway COD allocation in EN Light & PL Dark', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(900);

    // 1. EN Light: Verify Substrate segmented selector & traits on Air-Cathode (Geobacter + Acetate)
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const substrateSelector = page.getByTestId('substrate-selector');
    await substrateSelector.scrollIntoViewIfNeeded();
    await expect(substrateSelector).toBeVisible();
    await expect(page.getByTestId('microbe-traits-row')).toContainText('Strict anaerobe');
    await expect(substrateSelector.locator('button[data-substrate="acetate"]')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByTestId('substrate-compatibility-readout')).toContainText('100%');
    await expect(page.getByTestId('substrate-incompatibility-warning')).toHaveCount(0);

    const refPowerVal = page.getByTestId('prediction-card-power').locator('.prediction-value');
    const acetPowerNum = parseFloat(await refPowerVal.innerText());
    expect(acetPowerNum).toBeGreaterThan(200);

    // 2. Switch substrate to Glucose on Geobacter -> explicit incompatibility warning & 0 mW/m²!
    await substrateSelector.locator('button[data-substrate="glucose"]').click();
    await expect(substrateSelector.locator('button[data-substrate="glucose"]')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByTestId('substrate-compatibility-readout')).toContainText('0%');
    await expect(page.getByTestId('substrate-incompatibility-warning')).toBeVisible();
    await expect(page.locator('[data-warning-code="substrate_microbe_incompatible"]')).toBeVisible();
    await expect(refPowerVal).toContainText('0.0 mW/m²');
    await substrateSelector.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue7-substrate-incompatible-en-light.png');

    // 3. Switch to Mixed Wastewater Consortium on Wastewater -> compatible, active power & 3-pathway COD!
    await page.locator('#select-microbe-species').selectOption('mixed-wastewater-consortium');
    await substrateSelector.locator('button[data-substrate="wastewater"]').click();
    await expect(page.getByTestId('substrate-incompatibility-warning')).toHaveCount(0);
    await expect(page.getByTestId('microbe-traits-row')).toContainText('Mixed aerobic + anaerobic');
    await expect(page.getByTestId('substrate-compatibility-readout')).toContainText('100%');
    const mixPowerNum = parseFloat(await refPowerVal.innerText());
    expect(mixPowerNum).toBeGreaterThan(100);

    // Verify L0 disables substrate buttons cleanly
    await page.getByRole('button', { name: 'L0 – Simplified Circuit' }).click();
    await expect(substrateSelector.locator('button[data-substrate="acetate"]')).toBeDisabled();
    await expect(substrateSelector.locator('button[data-substrate="glucose"]')).toBeDisabled();
    await page.getByRole('button', { name: 'L1 – Biology & Electrochemistry' }).click();
    await expect(substrateSelector.locator('button[data-substrate="wastewater"]')).toBeEnabled();

    // 4. Band 2 Time-Dependent Experiment: Fresh startup biofilm thickening (µm) & 3-pathway COD breakdown (EN Light)
    const expSection = page.locator('#dynamic-experiment');
    await expSection.scrollIntoViewIfNeeded();
    await expect(expSection.locator('button[data-inoculum="fresh"]')).toHaveAttribute('aria-pressed', 'true');
    const thicknessEl = page.getByTestId('exp-biofilm-thickness');
    await expect(thicknessEl).toContainText('2.5 µm');

    // Seek to Day 14 -> biofilm thickens strongly (> 30 µm) and all 3 COD pathways are shown for mixed consortium
    await expSection.locator('button[data-exp-milestone="14"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('14d');
    const day14Um = parseFloat(await thicknessEl.innerText());
    expect(day14Um).toBeGreaterThan(30);
    const pathwayBox = page.getByTestId('exp-cod-pathways');
    await expect(pathwayBox).toBeVisible();
    await expect(pathwayBox).toContainText('Electrogenic (EET)');
    await expect(pathwayBox).toContainText('O₂ crossover');
    await expect(pathwayBox).toContainText('Competing non-EET');
    await expect(page.getByTestId('exp-bio-pathway-strip')).toContainText('Closure CE + Y');
    await expect(page.getByTestId('chart-substrate-biology')).toContainText('µm');

    await expSection.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue7-experiment-biofilm-startup-en-light.png');

    // 5. Switch to PL Dark Graphite -> verify complete Polish localization & capture visual evidence
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(pathwayBox).toContainText('Elektrogenna (EET)');
    await expect(pathwayBox).toContainText('Przenikanie O₂');
    await expect(pathwayBox).toContainText('Konkurencyjna bez-EET');
    await expect(page.getByTestId('exp-bio-pathway-strip')).toContainText('Domknięcie CE + Y');
    await expSection.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue7-experiment-biofilm-startup-pl-dark.png');

    // Also verify no horizontal overflow on mobile (390x844) in Biology & Band 2
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const hasHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(hasHorizOverflow).toBe(false);

    expect(errors, `Issue #7 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('Issue #4: L1 geometry-only anode thickness honesty, L2 1D porous anode FVM solver, spatial profile chart & EN/PL parity', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const refPowerVal = page.getByTestId('prediction-card-power').locator('.prediction-value');
    const thicknessSlider = page.getByTestId('anode-thickness-slider');
    const modeBadge = page.getByTestId('anode-thickness-mode-badge');
    const volumeReadout = page.getByTestId('porous-volume-readout');

    // Switch anode to Carbon Felt so 3D porous slab thickness change is visually unmistakable
    await page.locator('#select-anode-material').selectOption('carbon-felt');
    await page.waitForTimeout(200);

    // 1. In L1 under hold_surface_gap_constant, thickness is explicitly Geometry-only and keeps power unchanged
    await expect(modeBadge).toContainText('Geometry-only in L1');
    const l1PowerBefore = await refPowerVal.innerText();
    const volBeforeText = await volumeReadout.innerText();
    await thicknessSlider.fill('20');
    await thicknessSlider.dispatchEvent('change');
    await page.waitForTimeout(200);
    await expect(refPowerVal).toHaveText(l1PowerBefore);
    const volAfterText = await volumeReadout.innerText();
    expect(volAfterText).not.toBe(volBeforeText);

    // Verify Analyze tab in L1 never fabricates spatial L2 fields
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('l2-profile-unavailable')).toBeVisible();
    await expect(page.getByTestId('l2-spatial-profile-chart')).toHaveCount(0);

    // 2. Switch to L2 (1D Porous Anode) -> coupled FVM badge, real thickness response & computed spatial field
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByRole('button', { name: 'L2 – 1D Spatial Anode Model' }).click();
    await expect(page.locator('#model-level-description')).toContainText('More detail does not replace validation');
    await expect(modeBadge).toContainText('Coupled 1D FVM (N=40)');
    await expect(page.getByTestId('live-reference-strip')).toContainText('L2 1D porous-anode FVM');
    await expect(refPowerVal).not.toHaveText(l1PowerBefore, { timeout: 10_000 });
    const l2At20mmText = await refPowerVal.innerText();

    // Compare thin (1.0 mm) vs thick (18.0 mm) carbon felt in L2 -> real physical power change
    await thicknessSlider.fill('1');
    await expect(refPowerVal).not.toHaveText(l2At20mmText, { timeout: 10_000 });
    const l2ThinText = await refPowerVal.innerText();
    const l2ThinPower = parseFloat(l2ThinText);

    await thicknessSlider.fill('18');
    await expect(refPowerVal).not.toHaveText(l2ThinText, { timeout: 10_000 });
    const l2ThickPower = parseFloat(await refPowerVal.innerText());
    // With conserved biofilm mass (SCI-02) and exposed outer face area, thickening 1 -> 18 mm
    // yields a genuine physical gain from internal porous access without phantom 58x biomass creation.
    expect(l2ThickPower).toBeGreaterThan(l2ThinPower);
    expect(l2ThickPower - l2ThinPower).toBeGreaterThan(20);

    // Toggle gap convention to Fixed chamber depth -> effective surface gap readout changes (20.0 mm -> 37.0 mm -> 20.0 mm)
    const gapToggle = page.getByTestId('gap-convention-toggle');
    await expect(volumeReadout).toContainText('20.0 mm');
    await gapToggle.locator('button[data-gap-convention="fixed_chamber_depth"]').click();
    await expect(volumeReadout).toContainText('37.0 mm', { timeout: 10_000 });
    await gapToggle.locator('button[data-gap-convention="hold_surface_gap_constant"]').click();
    await expect(volumeReadout).toContainText('20.0 mm', { timeout: 10_000 });

    // Capture EN Light screenshot with L2 controls + thick 18 mm 3D carbon felt anode
    await thicknessSlider.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await maybeShot(page, 'issue4-l2-controls-en-light.png');

    // 3. Analyze tab in L2: Computed 1D FVM Spatial Profile Chart S(x), O2(x), j_F(x) & residuals
    await page.getByRole('tab', { name: 'Analyze' }).click();
    const l2Chart = page.getByTestId('l2-spatial-profile-chart');
    await expect(l2Chart).toBeVisible();
    await expect(page.getByTestId('l2-computed-badge')).toContainText('Computed 1D FVM field (N=40)');
    await expect(page.getByTestId('l2-profile-metrics')).toContainText('Δφ_s');
    await expect(page.getByTestId('l2-profile-metrics')).toContainText('Δφ_l');
    await expect(page.getByTestId('unmodeled-mechanisms-note')).not.toContainText(
      '1D porous-anode diffusion'
    );
    await page.getByTestId('l2-profile-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await maybeShot(page, 'issue4-l2-spatial-profile-en-light.png');

    // 4. Switch to PL Dark Graphite -> verify complete Polish localization & visual contrast
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('l2-computed-badge')).toContainText('Obliczone pole 1D FVM (N=40)');
    await expect(page.getByTestId('l2-profile-metrics')).toContainText('Strefa beztlenowa');
    await page.getByTestId('l2-profile-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await maybeShot(page, 'issue4-l2-spatial-profile-pl-dark.png');

    // Mobile (390x844) layout check: zero horizontal overflow in L2
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const hasHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(hasHorizOverflow).toBe(false);

    expect(errors, `Issue #4 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #9 Validate tab: published DOI benchmarks, CSV import & malformed rejection, off-thread Tier 1A calibration, Fisher κ_F, held-out scorecard, overlay/residuals, L0 guard & EN/PL parity', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      errors.push(err.message);
    });

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.waitForTimeout(800);

    // 1. Switch to EN Light and open Validate tab
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('tab', { name: 'Validate' }).click();
    await expect(page.getByTestId('validation-calibration-tab')).toBeVisible();
    await expect(page.getByTestId('local-privacy-badge')).toContainText('Local browser only');

    // 2. Load Built-in Published Literature Benchmark (Cheng & Logan 2006)
    const benchSelect = page.getByTestId('benchmark-select');
    await benchSelect.selectOption('cheng2006_ptfe_dl');
    const pubTable = page.getByTestId('published-benchmark-table');
    await expect(pubTable).toBeVisible();
    await expect(pubTable).toContainText('10.1016/j.elecom.2006.01.010');
    await expect(page.getByTestId('dataset-provenance-strip')).toContainText(
      'Published Literature Table (DOI)'
    );
    await expect(pubTable.locator('tbody tr')).toHaveCount(5);

    // 3. Reject malformed CSV safely (negative resistance & >25% P != V*I mismatch)
    const csvInput = page.getByTestId('experimental-csv-input');
    const badCsv = [
      'R_ext_ohm,V_mV,I_mA,P_mW_m2',
      '-50,500,5.0,1000',
      '100,500,5.0,5000', // P = V*I/A = 1000 mW/m², 5000 is 400% error!
    ].join('\n');
    await csvInput.setInputFiles({
      name: 'corrupt-lab.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(badCsv, 'utf8'),
    });
    await expect(page.getByTestId('csv-validation-audit')).toHaveAttribute('data-accepted', 'false');
    await expect(page.getByTestId('csv-accepted-badge')).toContainText('Rejected');
    await expect(page.getByTestId('csv-issues-list')).toContainText('NEGATIVE_RESISTANCE_OR_TIME');
    await expect(page.getByTestId('csv-issues-list')).toContainText('POWER_VI_MISMATCH');
    await expect(page.getByTestId('run-calibration-btn')).toBeDisabled();

    // 4. Import valid custom local CSV (with OCV, replicates & consistent P = V*I)
    const goodCsv = [
      'condition,replicate,R_ext_ohm,V_mV,I_mA,P_mW_m2',
      'bench_A,R1,OCV,780,0,0',
      'bench_A,R1,1000,660,0.66,174.24',
      'bench_A,R2,1000,666,0.666,177.42',
      'bench_A,R1,300,540,1.80,388.80',
      'bench_A,R2,300,546,1.82,397.49',
      'bench_A,R1,120,420,3.50,588.00',
      'bench_A,R1,50,280,5.60,627.20',
      'bench_A,R1,20,140,7.00,392.00',
    ].join('\n');
    await csvInput.setInputFiles({
      name: 'local-bench-pol.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(goodCsv, 'utf8'),
    });
    await expect(page.getByTestId('csv-validation-audit')).toHaveAttribute('data-accepted', 'true');
    await expect(page.getByTestId('dataset-provenance-strip')).toContainText(
      'User Local CSV (Private)'
    );
    await expect(page.getByTestId('measured-vs-predicted-chart')).toBeVisible();
    await expect(page.getByTestId('calibration-residual-chart')).toBeVisible();

    // 5. Load Segregated Synthetic Verification Fixture (Tier 1A multi-condition) & Run Worker Calibration!
    await benchSelect.selectOption('synthetic_tier1a_multicond');
    await expect(page.getByTestId('dataset-provenance-strip')).toContainText(
      'Synthetic Verification (Not Lab Data)'
    );
    await expect(page.getByTestId('locked-biology-notice')).toContainText(
      'cannot identify 30-day biological'
    );
    await expect(page.getByTestId('run-calibration-btn')).toBeEnabled();
    await page.getByTestId('run-calibration-btn').click();

    const calReport = page.getByTestId('calibration-report');
    await expect(calReport).toBeVisible({ timeout: 20_000 });
    const fisherBadge = page.getByTestId('fisher-cond-badge');
    await expect(fisherBadge).toHaveAttribute('data-verdict', 'well_conditioned');
    await expect(fisherBadge).toContainText('Well-conditioned');

    const scorecard = page.getByTestId('calibration-scorecard');
    await expect(scorecard).toBeVisible();
    const calRmseText = await page.getByTestId('cal-rmse-mv').innerText();
    const valRmseText = await page.getByTestId('val-rmse-mv').innerText();
    expect(parseFloat(calRmseText)).toBeLessThan(6.0);
    expect(parseFloat(valRmseText)).toBeLessThan(7.0);

    // Apply calibrated overrides to session -> Band 1 Live Reference updates immediately -> Export JSON -> Revert
    const refPowerBefore = (
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').innerText()
    ).trim();
    await page.getByTestId('apply-calibrated-overrides-btn').click();
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).not.toHaveText(
      refPowerBefore,
      { timeout: 10_000 }
    );

    // Capture EN Light screenshots of Overlay + Residuals AND Calibration Report + Fisher κ_F + Scorecard!
    await page.getByTestId('measured-vs-predicted-chart').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue9-validate-charts-en-light.png');

    await calReport.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue9-validate-scorecard-en-light.png');

    // Export Calibration Report JSON (verifies Infinity preservation & rawRows omitted by default)
    const [calDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-calibration-report-btn').click(),
    ]);
    const calPath = await calDownload.path();
    expect(calPath).toBeTruthy();
    const calJson = fs.readFileSync(calPath!, 'utf8');
    expect(calJson).toContain('"manifestType": "mfc-lab-calibration-report"');
    expect(calJson).toContain('"rExtMaxOhm": "Infinity"');
    expect(calJson).not.toContain('"rawRows"');

    // Revert session overrides cleanly
    await page.getByTestId('revert-calibrated-overrides-btn').click();
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toHaveText(
      refPowerBefore,
      { timeout: 10_000 }
    );

    // 6. Switch to PL Dark Graphite -> verify complete Polish localization & visual contrast
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('local-privacy-badge')).toContainText('Wyłącznie lokalnie');
    await expect(page.getByTestId('fisher-cond-badge')).toContainText('Dobrze uwarunkowane');
    await expect(page.getByTestId('locked-biology-notice')).toContainText('30-dniowej kinetyki');

    await page.getByTestId('measured-vs-predicted-chart').scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue9-validate-charts-pl-dark.png');

    await calReport.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    await maybeShot(page, 'issue9-validate-scorecard-pl-dark.png');

    // 7. Verify L0 disables calibration honestly
    await page.getByRole('tab', { name: 'Parametry' }).click();
    await page.locator('button[data-fidelity="L0"]').click();
    await page.getByRole('tab', { name: 'Walidacja' }).click();
    await expect(page.getByTestId('calibration-l0-guard')).toBeVisible();
    await expect(page.getByTestId('run-calibration-btn')).toBeDisabled();

    // Restore L1
    await page.getByRole('tab', { name: 'Parametry' }).click();
    await page.locator('button[data-fidelity="L1"]').click();

    // Mobile 390x844 horizontal overflow check on Validate tab
    await page.getByRole('tab', { name: 'Walidacja' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const hasHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(hasHorizOverflow).toBe(false);

    expect(errors, `Issue #9 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('Issues #60, #61, #62, #63, #64 & #33: exact mm spacing (1..100 mm & 2.5 mm), bare carbon felt cathode, auto R_Ω & 1 Ω–1 MΩ load, physical fit & 3D/2D dimension highlighting, 2-state compression, 2 visual modes, compact quality menu & single STL/OBJ export menu (EN & PL)', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('canvas', { timeout: 20_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // --- #64 Part A & C + #33: 2 visual modes, compact quality menu, hidden L1 1D-field badge, single 3D export menu ---
    const visualModeButtons = page.getByTestId('visual-mode-toggle').locator('button');
    await expect(visualModeButtons).toHaveCount(2);
    await expect(page.getByTestId('visual-mode-toggle')).toContainText('Static');
    await expect(page.getByTestId('visual-mode-toggle')).toContainText('Flow');
    await expect(page.getByTestId('visual-mode-toggle')).not.toContainText(/Biofilm/i);

    // Persistent L1 1D-field badge must be hidden until explicitly clicked inside settings popover
    await expect(page.getByTestId('l2-field-unavailable-notice')).toHaveCount(0);
    await page.getByTestId('graphics-quality-menu-btn').click();
    await expect(page.getByTestId('graphics-quality-menu')).toBeVisible();
    await expect(page.getByTestId('graphics-quality-option-auto')).toContainText('Automatic');
    await page.getByTestId('l2-field-unavailable-trigger').click();
    await expect(page.getByTestId('l2-field-unavailable-notice')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('graphics-quality-menu')).toHaveCount(0);

    // Single Export 3D menu exports BOTH STL and OBJ with schematic disclaimer
    await page.getByTestId('export-3d-menu-btn').click();
    await expect(page.getByTestId('export-3d-disclaimer')).toBeVisible();
    const [objDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-obj-btn').click(),
    ]);
    expect(objDownload.suggestedFilename()).toContain('.obj');
    const objPath = await objDownload.path();
    expect(objPath && fs.statSync(objPath).size).toBeGreaterThan(500);

    // Expanded Geometry section hides grey summary; collapsed shows concise effective summary
    await expect(page.getByTestId('setup-section-summary-geometry')).toHaveCount(0);
    await expect(page.getByTestId('geometry-group-chamber')).toBeVisible();
    await expect(page.getByTestId('geometry-group-electrodes')).toBeVisible();
    await expect(page.getByTestId('setup-card-geometry')).not.toContainText('(A_a)');
    await expect(page.getByTestId('setup-card-geometry')).not.toContainText('(L_a)');
    await page.getByTestId('setup-section-toggle-geometry').click();
    await expect(page.getByTestId('setup-section-summary-geometry')).toBeVisible();
    await expect(page.getByTestId('setup-section-summary-geometry')).toContainText(/mL/i);
    await page.getByTestId('setup-section-toggle-geometry').click();

    // --- #60: Exact millimetre spacing domain (1, 2, 2.5, 3, 6, 8, 100 mm) without silent clamping ---
    const spacingInput = page.getByTestId('electrode-spacing-input');
    const volumeReadout = page.getByTestId('porous-volume-readout');
    const ohmicChip = page.getByTestId('live-ohmic-resistance-chip');

    const spacingCheckpoints = [
      { mm: '1', expectedText: '1.0 mm' },
      { mm: '2', expectedText: '2.0 mm' },
      { mm: '2.5', expectedText: '2.5 mm' },
      { mm: '3', expectedText: '3.0 mm' },
      { mm: '6', expectedText: '6.0 mm' },
      { mm: '8', expectedText: '8.0 mm' },
      { mm: '100', expectedText: '100.0 mm' },
    ];
    let ohmicAt2p5 = 0;
    let ohmicAt100 = 0;
    for (const cp of spacingCheckpoints) {
      await spacingInput.click();
      await spacingInput.fill(cp.mm);
      await spacingInput.press('Enter');
      await expect(volumeReadout).toContainText(cp.expectedText, { timeout: 10_000 });
      if (cp.mm === '2.5') {
        // Focusing/editing spacing activates 3D dimension highlight HUD showing exact 2.5 mm
        await expect(page.getByTestId('dimension-highlight-hud')).toBeVisible();
        await expect(page.getByTestId('dimension-highlight-value')).toContainText('2.5 mm');
        const txt = (await ohmicChip.innerText()).replace(',', '.');
        ohmicAt2p5 = Number(txt.match(/(\d+(?:\.\d+)?)\s*Ω/)?.[1] ?? 0);
      }
      if (cp.mm === '100') {
        const txt = (await ohmicChip.innerText()).replace(',', '.');
        ohmicAt100 = Number(txt.match(/(\d+(?:\.\d+)?)\s*Ω/)?.[1] ?? 0);
      }
    }
    expect(ohmicAt100).toBeGreaterThan(ohmicAt2p5);
    await spacingInput.fill('20');
    await spacingInput.press('Enter');
    await expect(volumeReadout).toContainText('20.0 mm');

    // --- #63: 7.5×7.5×5.5 cm volume, 4×4 cm + 120 cm² physical fit rejection & restore, 35×14×2 cm + 490 cm², 2-state compression ---
    await expect(page.getByTestId('chamber-volume-readout')).toContainText('309.4 mL');
    await page.getByTestId('chamber-width-input').fill('4');
    await page.getByTestId('chamber-width-input').press('Enter');
    await page.getByTestId('chamber-height-input').fill('4');
    await page.getByTestId('chamber-height-input').press('Enter');
    await page.getByTestId('cathode-area-input').fill('120');
    await page.getByTestId('cathode-area-input').press('Enter');
    await expect(page.getByTestId('geometry-fit-errors')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('geometry-restore-valid-btn').click();
    await expect(page.getByTestId('geometry-fit-errors')).toHaveCount(0);

    // Realistic asymmetric chamber (35×14×2 cm, 490 cm² — Molecules 2022) accepted cleanly
    await page.getByTestId('chamber-width-input').fill('35');
    await page.getByTestId('chamber-width-input').press('Enter');
    await page.getByTestId('chamber-height-input').fill('14');
    await page.getByTestId('chamber-height-input').press('Enter');
    await page.getByTestId('chamber-depth-input').fill('2');
    await page.getByTestId('chamber-depth-input').press('Enter');
    await page.getByTestId('anode-area-input').fill('490');
    await page.getByTestId('anode-area-input').press('Enter');
    await page.getByTestId('cathode-area-input').fill('490');
    await page.getByTestId('cathode-area-input').press('Enter');
    await expect(page.getByTestId('geometry-fit-errors')).toHaveCount(0);
    await expect(page.getByTestId('chamber-volume-readout')).toContainText('980');

    // Restore standard 7.5×7.5×5.5 cm / 25 cm² and verify 2-state compression toggle (shown on felt, hidden on rigid plate)
    await page.getByTestId('anode-area-input').fill('25');
    await page.getByTestId('anode-area-input').press('Enter');
    await page.getByTestId('cathode-area-input').fill('25');
    await page.getByTestId('cathode-area-input').press('Enter');
    await page.getByTestId('chamber-width-input').fill('7.5');
    await page.getByTestId('chamber-width-input').press('Enter');
    await page.getByTestId('chamber-height-input').fill('7.5');
    await page.getByTestId('chamber-height-input').press('Enter');
    await page.getByTestId('chamber-depth-input').fill('5.5');
    await page.getByTestId('chamber-depth-input').press('Enter');

    await page.locator('#select-anode-material').selectOption('graphite-plate');
    await expect(page.getByTestId('anode-thickness-state-toggle')).toHaveCount(0);
    await page.locator('#select-anode-material').selectOption('carbon-felt');
    const compToggle = page.getByTestId('anode-thickness-state-toggle');
    await expect(compToggle).toBeVisible();
    await expect(compToggle.locator('button')).toHaveCount(2);
    await compToggle.locator('button[data-compression-state="compressed"]').click();
    await expect(
      compToggle.locator('button[data-compression-state="compressed"]')
    ).toHaveAttribute('aria-pressed', 'true');
    await compToggle.locator('button[data-compression-state="uncompressed"]').click();

    // 2D fallback dimension highlight parity when switching to 2D schematic view
    await page.locator('.top-2d-toggle').click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    await spacingInput.focus();
    await expect(page.getByTestId('fallback-2d-dimension-callout')).toBeVisible();
    await expect(page.getByTestId('fallback-2d-dimension-highlight')).toBeVisible();
    await page.locator('.top-2d-toggle').click();
    await page.waitForSelector('canvas', { timeout: 20_000 });

    // --- #61: Shared electrode material library — bare carbon felt cathode + dual-felt H-Cell ---
    const cathodeSelect = page.locator('#select-cathode-material');
    const refPower = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const ptcPower = (await refPower.innerText()).trim();
    await cathodeSelect.selectOption('bare-carbon-felt');
    await expect(page.getByTestId('loading-na-note')).toBeVisible();
    await expect(page.getByTestId('cathode-shared-provenance-notice')).toBeVisible();
    await expect(page.getByTestId('cathode-topology-caveat')).toBeVisible();
    await expect(refPower).not.toHaveText(ptcPower, { timeout: 10_000 });

    // Dual carbon felt in H-Cell (PL & EN)
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await page.locator('#select-anode-material').selectOption('carbon-felt');
    await cathodeSelect.selectOption('bare-carbon-felt');
    await expect(page.getByTestId('loading-na-note')).toBeVisible();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('visual-mode-toggle')).toContainText('Statyczny');
    await expect(page.getByTestId('visual-mode-toggle')).toContainText('Przepływ');
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.getByRole('button', { name: 'Air-Cathode MFC' }).click();

    // --- #62: Auto internal resistance + wide-range 1 Ω–1 MΩ presets + distinct Analyze resistance ledger ---
    await expect(page.getByTestId('auto-internal-resistance-summary')).toBeVisible();
    await expect(ohmicChip).toContainText(/Ω/);
    for (const preset of [10, 100000, 1000000]) {
      await page.getByTestId(`r-ext-preset-${preset}`).click();
      await expect(page.getByTestId(`r-ext-preset-${preset}`)).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    }
    await page.getByTestId('r-ext-preset-1000').click();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('diag-ohmic-resistance')).toContainText(/Ω/);
    await expect(page.getByTestId('diag-apparent-resistance')).toContainText(/Ω/);
    await expect(page.getByTestId('diag-differential-resistance')).toContainText(/Ω/);
    await expect(page.getByTestId('diag-optimal-resistance')).toBeVisible();

    // At OCV, apparent and differential resistances are honestly unavailable ('—') while ohmic R_Ω stays defined
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByTestId('r-ext-ocv-toggle').click();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('diag-ohmic-resistance')).toContainText(/Ω/);
    await expect(page.getByTestId('diag-apparent-resistance')).toContainText('—');
    await expect(page.getByTestId('diag-differential-resistance')).toContainText('—');

    expect(errors, `Wave 3 #60-#64 E2E emitted errors: ${errors.join(' | ')}`).toEqual([]);
  });
});
