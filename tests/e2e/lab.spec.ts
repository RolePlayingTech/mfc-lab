import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = process.env.MFC_SCREENSHOT_DIR || '';

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
}

test.describe('MFC Lab v0.2 Studio E2E & Visual Verification', () => {
  test('renders Air-Cathode MFC & Dual-Chamber H-Cell 3D scenes, analytics, Compare A/B, exports, and 2D mobile fallback with zero console errors', async ({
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
    // Let Three.js camera settle & render several frames
    await page.waitForTimeout(1400);

    // Switch to English explicitly for deterministic assertions, then verify PL toggle too
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.getByText('Membraneless MFC — Air-Cathode')).toBeVisible();
    await expect(page.locator('.live-prediction-bar .prediction-card')).toHaveCount(4);

    // Open interactive 3D viewport legend
    await page.locator('.legend-toggle').click();
    await expect(page.locator('.legend-list li')).toHaveCount(12);
    await maybeShot(page, '01-air-cathode-light.png');
    await page.locator('.legend-toggle').click();

    // Measure live frame times (software WebGL / SwiftShader in CI vs real hardware noted)
    const frameMetrics = await page.evaluate(async () => {
      const deltas: number[] = [];
      await new Promise<void>((resolve) => {
        let last = performance.now();
        let count = 0;
        const step = (now: number) => {
          if (count > 0) deltas.push(now - last);
          last = now;
          count++;
          if (count >= 35) resolve();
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

    // Test STL 3D CAD export produces non-empty binary download
    const [stlDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export STL' }).click(),
    ]);
    expect(stlDownload.suggestedFilename()).toContain('.stl');
    const stlPath = await stlDownload.path();
    expect(stlPath && fs.statSync(stlPath).size).toBeGreaterThan(1000);

    // Verify anode surface treatment dropdown excludes cathode-only treatments (D2)
    const treatmentOptions = await page.locator('select').nth(1).locator('option').allTextContents();
    expect(treatmentOptions.length).toBe(7);
    expect(treatmentOptions.join(' ')).not.toContain('Gas-diffusion layer');
    expect(treatmentOptions.join(' ')).not.toContain('waterproofing');

    // Test OCV (∞ Ω) toggle sets current/power to 0 and restores loaded operation cleanly (D8)
    const initialPowerText = await page.locator('.prediction-card').nth(2).locator('.prediction-value').innerText();
    await page.getByRole('button', { name: 'OCV (∞ Ω)' }).click();
    await expect(page.locator('.prediction-card').nth(1).locator('.prediction-value')).toContainText('0.00 A/m²');
    await expect(page.locator('.prediction-card').nth(2).locator('.prediction-value')).toContainText('0.0 mW/m²');
    await page.getByRole('button', { name: 'OCV (∞ Ω)' }).click();
    await expect(page.locator('.prediction-card').nth(2).locator('.prediction-value')).toHaveText(initialPowerText);

    // Test manual R_int slider appears when Derive Ohmic R is unchecked and updates outputs (D8)
    const deriveCheckbox = page.locator('.checkbox-row input[type="checkbox"]');
    await deriveCheckbox.uncheck();
    const manualRSlider = page.getByTestId('manual-r-int-slider');
    await expect(manualRSlider).toBeVisible();
    const derivedPowerText = await page.locator('.prediction-card').nth(2).locator('.prediction-value').innerText();
    await manualRSlider.fill('250');
    await page.waitForTimeout(200);
    const manualHighRPowerText = await page.locator('.prediction-card').nth(2).locator('.prediction-value').innerText();
    expect(manualHighRPowerText).not.toEqual(derivedPowerText);
    await deriveCheckbox.check();
    await expect(manualRSlider).toBeHidden();

    // Test L0 disables L1-only controls and hides organism window check (D8)
    await page.getByRole('button', { name: 'L0 (Circuit)' }).click();
    await expect(page.locator('select').nth(0)).toBeDisabled();
    await expect(page.locator('select').nth(2)).toBeDisabled();
    await expect(page.getByTestId('manual-r-int-slider')).toBeVisible();
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('.checks-list li.check-pass')).toHaveCount(5);
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.getByRole('button', { name: 'L1 (Coupled COD + BV)' }).click();
    await expect(page.locator('select').nth(2)).toBeEnabled();

    // Test specific warning banners for out-of-range thermophile + supply-limited status (D3/D8)
    await page.locator('select').nth(3).selectOption('geoglobus_ahangari');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeVisible();
    await expect(page.locator('[data-warning-code="supply_limited"]')).toBeVisible();
    await page.locator('select').nth(3).selectOption('geobacter_sulfurreducens_pca');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toBeHidden();

    // Test cathode catalyst sensitivity directly in UI
    const beforeCatPowerText = await page.locator('.prediction-card').nth(2).locator('.prediction-value').innerText();
    await page.locator('select').nth(2).selectOption('plain-carbon');
    await page.waitForTimeout(250);
    const plainCarbonPowerText = await page
      .locator('.prediction-card')
      .nth(2)
      .locator('.prediction-value')
      .innerText();
    expect(plainCarbonPowerText).not.toEqual(beforeCatPowerText);

    // Switch to Dual-Chamber H-Cell + Cutaway view
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(page.getByText('Dual-Chamber MFC — H-Cell / PEM')).toBeVisible();
    await page.getByRole('button', { name: 'Cutaway' }).click();
    await page.waitForTimeout(1000);
    await maybeShot(page, '02-hcell-cutaway-light.png');

    // Switch to Exploded + Dark Graphite studio theme
    await page.getByRole('button', { name: 'Exploded' }).click();
    await page.getByRole('button', { name: '☾' }).click();
    await page.waitForTimeout(1000);
    await maybeShot(page, '03-hcell-exploded-dark.png');

    // Switch back to Light Studio and benchmark 30-day deterministic worker seek
    await page.getByRole('button', { name: '☀' }).click();
    await page.getByRole('button', { name: 'Overview' }).click();
    const seekStart = Date.now();
    await page.getByRole('button', { name: 'd30 Depletion' }).click();
    await expect(page.locator('.timeline-clock')).toContainText('30d');
    console.log(`[PERF] 30-day deterministic worker seek wall time: ${Date.now() - seekStart}ms`);

    // Seek to d10 Maturation for active steady-state inspection of Analyze charts
    await page.getByRole('button', { name: 'd10 Maturation' }).click();
    await expect(page.locator('.timeline-clock')).toContainText('10d');
    await page.waitForTimeout(300);

    // Open Analyze tab: verify Loss Breakdown, Polarization, Sensitivity Tornado (no -0), and 6/6 Physics Checks
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('.stacked-bar')).toBeVisible();
    await expect(page.locator('.tornado-row')).toHaveCount(7);
    const tornadoTexts = await page.locator('.tornado-nums').allTextContents();
    for (const txt of tornadoTexts) {
      expect(txt).not.toMatch(/(?:^|\s)-0(?:\s|\/|$)/);
    }
    await expect(page.locator('.checks-list li.check-pass')).toHaveCount(6);
    await maybeShot(page, '04-analyze-losses-tornado.png');

    // Verify D1: changing chamber width at t = 10d resets t = 0 and keeps COD mass balance closed (6/6 checks)
    await page.getByRole('tab', { name: 'Parameters' }).click();
    const widthSlider = page.locator('.geo-triplet input[type="range"]').first();
    await widthSlider.fill('11');
    await expect(page.locator('.timeline-clock')).toContainText('0d');
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.locator('.checks-list li.check-pass')).toHaveCount(6);

    // Verify JSON manifest export
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON' }).click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toContain('-manifest.json');

    // Open Runs & Compare A/B via off-thread worker Quick A/B comparison & verify distinct Run A vs Run B peaks
    await page.getByRole('button', { name: 'A/B', exact: true }).click();
    await expect(page.locator('.compare-table')).toBeVisible();
    await expect(page.locator('.compare-table tbody tr')).toHaveCount(5);
    const compareLegend = await page.locator('.card-accent .chart-legend').innerText();
    expect(compareLegend).toContain('P (Run A)');
    expect(compareLegend).toContain('Run B');
    const peakMatches = [...compareLegend.matchAll(/(\d+)\s*mW\/m²/g)].map((m) => Number(m[1]));
    expect(peakMatches.length).toBe(2);
    expect(peakMatches[1]).toBeGreaterThan(peakMatches[0]);
    await maybeShot(page, '05-compare-ab.png');

    // Switch to Polish + verify localized specific warning banner in PL, then Explore mode
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await page.getByRole('tab', { name: 'Parametry' }).click();
    await page.locator('select').nth(4).selectOption('geoglobus_ahangari');
    await expect(page.locator('[data-warning-code="temperature_out_of_organism_range"]')).toContainText(
      'Temperatura pracy wykracza'
    );
    await page.locator('select').nth(4).selectOption('mixed-wastewater-consortium');
    await page.getByRole('button', { name: 'Edukacja' }).click();
    await expect(page.getByText('Jak ze ścieków powstaje prąd elektryczny')).toBeVisible();

    // Test 2D Accessible Fallback & Mobile Viewport
    await page.getByRole('button', { name: '2D', exact: true }).click();
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await maybeShot(page, '06-mobile-2d-pl.png');

    expect(errors, `Console/page errors detected: ${errors.join(' | ')}`).toEqual([]);
  });
});
