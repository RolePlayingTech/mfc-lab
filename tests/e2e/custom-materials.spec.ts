import fs from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function forceNoWebGL(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext.bind(HTMLCanvasElement.prototype);
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
          return null;
        }
        return (orig as unknown as (...a: unknown[]) => unknown).call(this, type, ...rest);
      },
    });
  });
}

test.describe('Custom Air-Cathode Anode Workbench E2E (Issue #45)', () => {
  test('creates, validates unknown != 0, activates in L1 & L2, compares vs ref, preserves immutable saved-run revisions, exports/imports JSON, and localizes EN/PL', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

    await forceNoWebGL(page);
    await page.addInitScript(() => {
      try {
        window.localStorage.removeItem('mfc-lab-custom-anodes-v1');
      } catch {
        // Ignore restricted storage contexts.
      }
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // 1. Open "My materials" workbench inside Materials section
    const openBtn = page.getByTestId('open-custom-materials-btn');
    await expect(openBtn).toBeVisible();
    await openBtn.click();
    const workbench = page.getByTestId('custom-materials-workbench');
    await expect(workbench).toBeVisible();
    await expect(page.getByTestId('custom-mat-empty')).toBeVisible();

    // 2. Enforce unknown !== 0 strict blocking on blank profile without fallback baseline
    await page.getByTestId('custom-mat-new-blank').click();
    await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
    await page.getByTestId('custom-mat-name-input').fill('Incomplete Blank Anode');
    await page.getByTestId('custom-mat-save-activate-btn').click();
    await expect(page.getByTestId('custom-mat-editor-errors')).toBeVisible();
    await expect(page.getByTestId('custom-mat-editor-errors')).toContainText(/unknown|fallback/i);
    await page.getByTestId('custom-mat-cancel-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);

    // 3. Create from illustrative waste-derived template & activate rev 1 in L1
    await page.getByTestId('custom-mat-template-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
    await expect(page.getByTestId('custom-mat-quarantine-banner')).toBeVisible();

    await page.getByTestId('custom-mat-name-input').fill('Lab Pomace Biochar');
    await page.getByTestId('custom-mat-precursor-input').fill('Apple pomace (650 C)');
    await page.getByTestId('custom-mat-bet-input').fill('950');
    await page.getByTestId('custom-mat-save-activate-btn').click();

    await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);
    await expect(page.getByTestId('active-custom-anode-badge')).toBeVisible();
    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('rev 1');

    const refPower = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    await expect(refPower).toBeVisible();
    await expect(refPower).toContainText(/\d/);

    // 4. Activate in L2 porous-anode spatial fidelity
    await page.locator('button[data-fidelity="L2"]').click();
    await expect(page.locator('button[data-fidelity="L2"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('rev 1');
    await expect(refPower).toContainText(/\d/);

    // 5. Run inline Matched Reference Comparison against built-in reference
    const rev1Card = page.locator('[data-testid^="custom-mat-card-"]', {
      hasText: 'Lab Pomace Biochar',
    });
    await expect(rev1Card).toBeVisible();
    await rev1Card.getByRole('button', { name: 'Compare vs ref' }).click();
    await expect(page.getByTestId('custom-mat-compare-card')).toBeVisible();
    await expect(page.getByTestId('custom-mat-compare-table')).toBeVisible();

    // 6. Save a reference run pinned to rev-1
    await page.getByRole('tab', { name: /^Runs & A\/B/ }).click();
    const saveRunBtn = page.getByRole('button', { name: /\+ Save reference snapshot/ });
    await expect(saveRunBtn).toBeEnabled({ timeout: 15_000 });
    await saveRunBtn.click();

    const savedRunItem = page.locator('[data-testid^="saved-run-item-"]', {
      hasText: 'Lab Pomace Biochar',
    });
    await expect(savedRunItem).toBeVisible();
    await expect(savedRunItem).toContainText('rev-1');

    // 7. Edit custom material to mint rev-2; verify historical saved run stays pinned to rev-1!
    await page.getByRole('tab', { name: 'Parameters', exact: true }).click();
    if (!(await workbench.isVisible())) {
      await openBtn.click();
    }
    await rev1Card.getByRole('button', { name: 'Edit (new rev)' }).click();
    await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
    await page.getByTestId('custom-mat-name-input').fill('Lab Pomace Biochar v2');
    await page.getByTestId('custom-mat-input-exchangeCurrentDensityApm2').fill('0.008');
    await page.getByTestId('custom-mat-save-activate-btn').click();

    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('rev 2');

    // Check historical run immutability
    await page.getByRole('tab', { name: /^Runs & A\/B/ }).click();
    await expect(savedRunItem).toBeVisible();
    await expect(savedRunItem).toContainText('rev-1');
    await expect(savedRunItem).not.toContainText('rev-2');

    // 8. Export validated JSON, reject malformed import, and idempotently re-import valid JSON
    await page.getByRole('tab', { name: 'Parameters', exact: true }).click();
    if (!(await workbench.isVisible())) {
      await openBtn.click();
    }

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('custom-mat-export-json').click(),
    ]);
    const exportedPath = await download.path();
    expect(exportedPath).toBeTruthy();
    const exportedJson = await fs.readFile(exportedPath!, 'utf8');
    const parsedExport = JSON.parse(exportedJson) as {
      exportType?: string;
      profiles?: unknown[];
    };
    expect(parsedExport.exportType).toBe('mfc-lab-custom-anode-library');
    expect(Array.isArray(parsedExport.profiles)).toBe(true);
    expect(exportedJson).toContain('rev-1');
    expect(exportedJson).toContain('rev-2');

    const importInput = page.getByTestId('custom-mat-import-input');
    await importInput.setInputFiles({
      name: 'malformed-anodes.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"format":"invalid-format","profiles":[]}', 'utf8'),
    });
    await expect(page.getByTestId('custom-mat-import-error')).toBeVisible();

    await importInput.setInputFiles({
      name: 'reimport-valid.json',
      mimeType: 'application/json',
      buffer: Buffer.from(exportedJson, 'utf8'),
    });
    await expect(page.getByTestId('custom-mat-import-success')).toBeVisible();

    // 9. Verify Polish ("Moje materiały") localization and decimal comma formatting
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(workbench).toContainText('Moje materiały');
    await expect(workbench).toContainText('Tylko lokalnie');
    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('Własna anoda');
    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('rew. 2');
    // Thickness display in Polish uses comma decimals (e.g. "4,00 mm")
    const rev2Card = page.locator('[data-testid^="custom-mat-card-"]', {
      hasText: 'Lab Pomace Biochar v2',
    });
    await expect(rev2Card).toContainText(/\d+,\d+\s*mm/);

    expect(errors).toEqual([]);
  });
});
