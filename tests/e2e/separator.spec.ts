import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SCREENSHOT_DIR = process.env.MFC_SCREENSHOT_DIR || '';

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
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

async function maybeShotOf(locator: import('@playwright/test').Locator, name: string) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const page = locator.page();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await locator.scrollIntoViewIfNeeded();
    await locator.screenshot({
      path: path.join(SCREENSHOT_DIR, name),
      animations: 'disabled',
    });
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
}

/** Issue #23 — catalogue-first separator selection and evidence-bounded thickness. */
test.describe('Air-Cathode separator selection and thickness (Issue #23)', () => {
  test('selects separators, adjusts thickness only where sourced, updates the live solver and stays consistent in EN/PL', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.waitForSelector('canvas', { timeout: 15_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    const select = page.locator('#select-membrane-type');
    const refPower = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    const note = page.getByTestId('separator-topology-note');

    // Default Air-Cathode: open electrolyte, no separator facts, no thickness control.
    await expect(select).toHaveValue('membraneless');
    await expect(note).toContainText('No separator');
    await expect(page.getByTestId('separator-facts')).toHaveCount(0);
    await expect(page.getByTestId('separator-thickness-slider')).toHaveCount(0);
    const openPower = await refPower.textContent();

    // Nafion 117: reference thickness + basis, ASR, resistance, O2 transfer, adjustable thickness.
    await select.selectOption('nafion-117');
    await expect(note).toContainText('electrolyte side of the catalyst layer');
    await expect(page.getByTestId('separator-reference-thickness')).toContainText('183 µm (dry, nominal)');
    await expect(page.getByTestId('separator-o2-transfer')).toContainText('1.3 × 10⁻⁶ m/s');
    const slider = page.getByTestId('separator-thickness-slider');
    await expect(slider).toBeVisible();
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('183 µm');
    // The missing PEM interface mechanism is disclosed whenever a separator is present.
    await expect(page.getByTestId('separator-not-modelled-note')).toContainText('Not modelled');
    await expect(refPower).not.toHaveText(openPower ?? '', { timeout: 10_000 });
    const asrRef = await page.getByTestId('separator-asr').textContent();
    const resRef = await page.getByTestId('separator-resistance').textContent();
    const powerNafionRef = await refPower.textContent();

    // Thinner Nafion: slightly lower ASR (bulk share only), 3.6× higher O2 transfer; solver output changes live.
    await slider.fill('0.000051');
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('51 µm');
    await expect(page.getByTestId('separator-asr')).not.toHaveText(asrRef ?? '');
    await expect(page.getByTestId('separator-resistance')).not.toHaveText(resRef ?? '');
    await expect(page.getByTestId('separator-o2-transfer')).toContainText('4.66 × 10⁻⁶ m/s');
    await expect(refPower).not.toHaveText(powerNafionRef ?? '', { timeout: 10_000 });
    await maybeShot(page, 'separator-nafion-51um-en.png');
    await maybeShotOf(page.getByTestId('separator-field'), 'separator-field-nafion-51um-en.png');

    // Reset returns exactly to the reference prediction.
    await page.getByTestId('separator-thickness-reset').click();
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('183 µm');
    await expect(refPower).toHaveText(powerNafionRef ?? '', { timeout: 10_000 });

    // A material change resets thickness to the new catalogue reference (no carry-over 51 µm → ceramic).
    await slider.fill('0.000051');
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('51 µm');
    await select.selectOption('ceramic-terracotta');
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('4 mm');
    // Issue #62: porous ceramic ASR scales inversely with electrolyte conductivity
    const ceramicAsrHighSigma = (await page.getByTestId('separator-asr').textContent()) ?? '';
    await page.getByTestId('conductivity-slider').fill('0.2');
    await expect(page.getByTestId('separator-asr')).not.toHaveText(ceramicAsrHighSigma, {
      timeout: 10_000,
    });
    await page.getByTestId('conductivity-slider').fill('0.8');
    await expect(page.getByTestId('separator-asr')).toHaveText(ceramicAsrHighSigma, {
      timeout: 10_000,
    });
    await slider.fill('0.0085');
    await expect(page.getByTestId('separator-thickness-value')).toHaveText('8.5 mm');

    // Single commercial thickness: shown, not adjustable.
    await select.selectOption('ultrex-cmi7000');
    await expect(page.getByTestId('separator-reference-thickness')).toContainText('450 µm (as supplied)');
    await expect(page.getByTestId('separator-thickness-slider')).toHaveCount(0);
    await expect(page.getByTestId('separator-fixed-note')).toBeVisible();

    await select.selectOption('membraneless');
    await expect(page.getByTestId('separator-not-modelled-note')).toHaveCount(0);

    // Polish locale: same IDs, natural labels, decimal comma.
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await select.selectOption('nafion-117');
    await expect(page.getByTestId('separator-reference-thickness')).toContainText('183 µm (na sucho, nominalna)');
    await expect(page.getByTestId('separator-o2-transfer')).toContainText('1,3 × 10⁻⁶ m/s');
    await expect(page.getByTestId('separator-adjustable-note')).toContainText('Regulacja tylko w przebadanym zakresie 51 µm–183 µm');
    await maybeShot(page, 'separator-nafion-ref-pl.png');
    await maybeShotOf(page.getByTestId('separator-field'), 'separator-field-nafion-ref-pl.png');
    await maybeShotOf(page.getByTestId('treatment-note'), 'treatment-note-pl.png');

    // H-Cell offers no membraneless option (not a physical two-chamber cell).
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.getByRole('button', { name: 'Dual-Chamber H-Cell' }).click();
    await expect(select.locator('option[value="membraneless"]')).toHaveCount(0);
    await expect(note).toContainText('needs a separator');

    expect(errors).toEqual([]);
  });
});
