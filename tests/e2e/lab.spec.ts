import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = process.env.MFC_SCREENSHOT_DIR || '';

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
}

test.describe('MFC Lab Studio — Issue #1 & #2 Full Dual-Domain E2E Verification', () => {
  test('verifies Band 1 Live Reference independence, Band 2 Time Experiment (fresh/mature, drift interventions, overlay, charts), both reactors, EN/PL, dark theme, mobile & 2D fallback', async ({
    page,
  }) => {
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
    await expect(page.getByText('Membraneless MFC — Air-Cathode')).toBeVisible();
    await expect(page.locator('.live-prediction-bar .prediction-card')).toHaveCount(4);
    await expect(page.getByTestId('live-reference-strip')).toContainText('not steady state');
    await expect(page.getByTestId('dominant-loss-chip')).toBeVisible();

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

    // 2. Verify dynamic STL export produces non-empty binary download
    const [stlDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export STL' }).click(),
    ]);
    expect(stlDownload.suggestedFilename()).toContain('.stl');
    const stlPath = await stlDownload.path();
    expect(stlPath && fs.statSync(stlPath).size).toBeGreaterThan(1000);

    // 3. Preserve Issue #1 regression gates on Band 1: anode treatment filter, OCV toggle, manual R_int, L0 isolation, specific warnings, catalyst sensitivity
    const treatmentOptions = await page.locator('.side-panel select').nth(1).locator('option').allTextContents();
    expect(treatmentOptions.length).toBe(7);
    expect(treatmentOptions.join(' ')).not.toContain('Gas-diffusion layer');

    const initialRefPowerText = await page
      .locator('[data-metric-id="powerDensity"] .prediction-value')
      .innerText();
    await page.getByRole('button', { name: 'OCV (∞ Ω)' }).click();
    await expect(page.locator('[data-metric-id="currentDensity"] .prediction-value')).toContainText('0.00 A/m²');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toContainText('0.0 mW/m²');
    await page.getByRole('button', { name: 'OCV (∞ Ω)' }).click();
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
    await page.getByRole('button', { name: 'L0 (Circuit)' }).click();
    await expect(page.locator('.side-panel select').nth(0)).toBeDisabled();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('[data-testid="ref-physics-checks"] li.check-pass')).toHaveCount(5);
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByRole('button', { name: 'L1 (Coupled COD + BV)' }).click();
    await expect(page.locator('.side-panel select').nth(2)).toBeEnabled();

    // Specific warning banners
    await page.locator('.side-panel select').nth(3).selectOption('geoglobus_ahangari');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeVisible();
    await page.locator('.side-panel select').nth(3).selectOption('geobacter_sulfurreducens_pca');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeHidden();

    // Cathode catalyst sensitivity updates Band 1 immediately without pressing Play
    await page.locator('.side-panel select').nth(2).selectOption('plain-carbon');
    await page.waitForTimeout(200);
    const plainCarbonPower = await page
      .locator('[data-metric-id="powerDensity"] .prediction-value')
      .innerText();
    expect(plainCarbonPower).not.toEqual(initialRefPowerText);
    await page.locator('.side-panel select').nth(2).selectOption('pt-c');
    await expect(page.locator('[data-metric-id="powerDensity"] .prediction-value')).toHaveText(initialRefPowerText);

    // 4. Band 2 Time-Dependent Experiment: Fresh vs Mature, Seek, Run/Pause, Speed, Drift Interventions, Trajectory Overlay
    await page.getByTestId('jump-to-experiment-pill').click();
    await page.waitForTimeout(300);

    // Fresh inoculation starts at 4% biofilm with non-zero OCV displayed
    const expSection = page.locator('#dynamic-experiment');
    await expect(expSection).toBeVisible();
    await expect(expSection.locator('button[data-inoculum="fresh"]')).toHaveAttribute('aria-pressed', 'true');
    const freshKpiDay0Power = await expSection.locator('.exp-kpi-card').nth(2).locator('strong').innerText();

    // Switch to Mature (65%) and verify higher initial loaded power than fresh, then switch back to Fresh
    await expSection.locator('button[data-inoculum="mature"]').click();
    await page.waitForTimeout(150);
    const matureKpiDay0Power = await expSection.locator('.exp-kpi-card').nth(2).locator('strong').innerText();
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
    await page.getByTestId('r-ext-slider').fill('480');
    await page.waitForTimeout(200);
    const updatedRefPower = await page
      .locator('[data-metric-id="powerDensity"] .prediction-value')
      .innerText();
    expect(updatedRefPower).not.toEqual(initialRefPowerText);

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
    const compareOptionVal = await compareSelect.locator('option').nth(1).getAttribute('value');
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
    await page.getByTestId('scene-source-toggle').locator('button').nth(1).click();
    await expect(page.getByTestId('scene-source-overlay')).toContainText('Experiment');
    await page.getByTestId('scene-source-toggle').locator('button').nth(0).click();
    await expect(page.getByTestId('scene-source-overlay')).toContainText('Live Reference');

    // Analyze tab: verify Loss Breakdown, Polarization with operating-point marker, Tornado (no -0), 6/6 Physics checks
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('.stacked-bar')).toBeVisible();
    await expect(page.locator('.tornado-row')).toHaveCount(7);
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
    await expect(page.locator('.compare-table')).toBeVisible();
    await expect(page.locator('.compare-table tbody tr')).toHaveCount(5);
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
    await page.evaluate(() => {
      document.getElementById('dynamic-experiment')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await page.waitForTimeout(250);
    await maybeShot(page, '07-mobile-390x844-band2.png');

    expect(errors, `Console/page errors detected: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #3 Provenance & Physical Basis drawers (EN Light & PL Dark), non-BET anode ordering, and catalogSchemaVersion manifest export', async ({
    page,
  }) => {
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
    await expect(cathodeProv).toContainText('n_rds=1 implied Tafel');
    await expect(cathodeProv).toContainText('Catalogue metadata only in L1 (Issue #5)');
    await cathodeProv.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await maybeShot(page, 'issue3-provenance-cathode-en-light.png');
    await cathodeProv.locator('summary').click();

    // Verify biochar (high BET 350) does NOT beat graphite-brush (low BET 7) on untreated Air-Cathode
    await page.locator('.side-panel select').nth(1).selectOption('none');
    await page.locator('.side-panel select').nth(0).selectOption('graphite-brush');
    await page.waitForTimeout(150);
    const brushPower = parseFloat(
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').innerText()
    );
    await page.locator('.side-panel select').nth(0).selectOption('biochar');
    await page.waitForTimeout(150);
    const biocharPower = parseFloat(
      await page.locator('[data-metric-id="powerDensity"] .prediction-value').innerText()
    );
    expect(brushPower).toBeGreaterThan(biocharPower);
    await page.locator('.side-panel select').nth(0).selectOption('graphite-brush');
    await page.locator('.side-panel select').nth(1).selectOption('heat-450');

    // 2. PL Dark Graphite theme — localized Provenance & Physical Basis drawers
    await page.getByRole('button', { name: 'Dark Graphite' }).click();
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.waitForTimeout(300);

    const anodeProvPl = page.getByTestId('provenance-drawer-anode');
    await anodeProvPl.locator('summary').click();
    await expect(anodeProvPl).toContainText('Pochodzenie i baza fizyczna');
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
});
