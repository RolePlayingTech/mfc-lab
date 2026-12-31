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

async function ensureLabSectionVisible(page: Page): Promise<void> {
  const mobileNavLab = page.getByTestId('mobile-nav-lab');
  if (await mobileNavLab.isVisible()) {
    await mobileNavLab.click();
  }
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
    await ensureLabSectionVisible(page);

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

  test('supports two-variant custom anode comparison, publication SVG export with provenance, browser reload persistence, and H-Cell guard (Issue #45 Slice 2)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

    await forceNoWebGL(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      try {
        window.localStorage.removeItem('mfc-lab-custom-anodes-v1');
      } catch {
        // Ignore restricted storage contexts.
      }
    });
    await page.reload({ waitUntil: 'networkidle' });

    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await ensureLabSectionVisible(page);

    const openBtn = page.getByTestId('open-custom-materials-btn');
    await openBtn.click();
    const workbench = page.getByTestId('custom-materials-workbench');
    await expect(workbench).toBeVisible();

    // 1. Create Variant A from template 1 (Apple pomace)
    await page.getByTestId('custom-mat-template-select').selectOption('apple-pomace-biochar');
    await page.getByTestId('custom-mat-template-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
    await page.getByTestId('custom-mat-name-input').fill('Pomace Variant A');
    await page.getByTestId('custom-mat-sample-input').fill('AP-700-A');
    await page.getByTestId('custom-mat-save-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);

    // 2. Create Variant B from template 2 (BSG KOH-activated)
    await page.getByTestId('custom-mat-template-select').selectOption('bsg-activated-carbon');
    await page.getByTestId('custom-mat-template-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
    await page.getByTestId('custom-mat-name-input').fill('BSG Variant B');
    await page.getByTestId('custom-mat-sample-input').fill('BSG-850-B');
    await page.getByTestId('custom-mat-save-activate-btn').click();
    await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);

    const cardA = page.locator('[data-testid^="custom-mat-card-"]', {
      hasText: 'Pomace Variant A',
    });
    const cardB = page.locator('[data-testid^="custom-mat-card-"]', {
      hasText: 'BSG Variant B',
    });
    await expect(cardA).toBeVisible();
    await expect(cardB).toBeVisible();

    // 3. Compare Variant A vs Variant B (two-variant custom anode comparison) + publication SVG export
    const cardBTestId = await cardB.getAttribute('data-testid');
    expect(cardBTestId).toBeTruthy();
    const variantBProfileId = cardBTestId!.replace('custom-mat-card-', '');

    await cardA.getByRole('button', { name: 'Compare vs ref' }).click();
    await expect(page.getByTestId('custom-mat-compare-card')).toBeVisible();
    await page.getByTestId('custom-mat-compare-target-select').selectOption(variantBProfileId);
    await expect(page.getByTestId('custom-mat-compare-svg')).toBeVisible();
    await expect(page.getByTestId('custom-mat-compare-table')).toBeVisible();

    const [svgDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('custom-mat-compare-export-svg').click(),
    ]);
    const svgPath = await svgDownload.path();
    expect(svgPath).toBeTruthy();
    const svgContent = await fs.readFile(svgPath!, 'utf8');
    expect(svgContent).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svgContent).toContain('Pomace Variant A');
    expect(svgContent).toContain('BSG Variant B');
    expect(svgContent).toContain('rev-1-');
    expect(svgContent).toMatch(/not experimental validation/i);

    // 4. Reload browser without clearing localStorage and verify persistence of BOTH variants
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await ensureLabSectionVisible(page);
    await page.getByTestId('open-custom-materials-btn').click();
    await expect(
      page.locator('[data-testid^="custom-mat-card-"]', { hasText: 'Pomace Variant A' })
    ).toBeVisible();
    await expect(
      page.locator('[data-testid^="custom-mat-card-"]', { hasText: 'BSG Variant B' })
    ).toBeVisible();

    // 5. H-Cell topology guard: switching to Dual-Chamber H-Cell surfaces explicit notice + one-click Air-Cathode switch
    const hcellTopoBtn = page.getByTestId('topology-dual-chamber-hcell');
    if (!(await hcellTopoBtn.isVisible())) {
      const mobileMenuBtn = page.getByTestId('mobile-header-menu-btn');
      if (await mobileMenuBtn.isVisible()) {
        await mobileMenuBtn.click();
      }
    }
    await hcellTopoBtn.click();
    const hcellBanner = page.getByTestId('custom-mat-hcell-banner');
    await expect(hcellBanner).toBeVisible();
    await page.getByTestId('custom-mat-switch-air-btn').click();
    await expect(hcellBanner).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('renders cleanly with zero horizontal overflow and touch-friendly controls in WebGL-disabled 390×844 fallback (EN & PL)', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

    await page.setViewportSize({ width: 390, height: 844 });
    await forceNoWebGL(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await ensureLabSectionVisible(page);

    for (const lang of ['en', 'pl'] as const) {
      await page.getByRole('button', { name: lang.toUpperCase(), exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await ensureLabSectionVisible(page);

      const openBtn = page.getByTestId('open-custom-materials-btn');
      if ((await openBtn.getAttribute('aria-expanded')) !== 'true') {
        await openBtn.click();
      }
      const workbench = page.getByTestId('custom-materials-workbench');
      await expect(workbench).toBeVisible();

      if (lang === 'en') {
        await page.getByTestId('custom-mat-template-btn').click();
        await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
        await page.getByTestId('custom-mat-name-input').fill('Mobile Biochar Sample');
        await page.getByTestId('custom-mat-save-btn').click();
        await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);
      }

      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflowPx, `horizontal overflow in ${lang} mobile viewport`).toBeLessThanOrEqual(1);

      const newBlankBox = await page.getByTestId('custom-mat-new-blank').boundingBox();
      expect(newBlankBox).not.toBeNull();
      expect(newBlankBox!.height).toBeGreaterThanOrEqual(44);
    }

    expect(errors).toEqual([]);
  });

  test('@responsive custom anode workbench runs cleanly across native viewports and touch settings with live WebGL (EN & PL)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

    const nativeVp = page.viewportSize() ?? { width: 1440, height: 900 };
    const isNarrowTouch = nativeVp.width <= 899;

    await page.addInitScript(() => {
      try {
        window.localStorage.removeItem('mfc-lab-custom-anodes-v1');
      } catch {
        // Ignore restricted storage contexts.
      }
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.waitForSelector('canvas', { timeout: 25_000 });

    for (const lang of ['en', 'pl'] as const) {
      await page.getByRole('button', { name: lang.toUpperCase(), exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await ensureLabSectionVisible(page);

      const openBtn = page.getByTestId('open-custom-materials-btn');
      await expect(openBtn).toBeVisible();
      if ((await openBtn.getAttribute('aria-expanded')) !== 'true') {
        await openBtn.click();
      }
      const workbench = page.getByTestId('custom-materials-workbench');
      await expect(workbench).toBeVisible();

      if (lang === 'en') {
        await page.getByTestId('custom-mat-template-btn').click();
        await expect(page.getByTestId('custom-mat-editor')).toBeVisible();
        await page.getByTestId('custom-mat-name-input').fill('Responsive Native Sample');
        await page.getByTestId('custom-mat-save-activate-btn').click();
        await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);
        await expect(page.getByTestId('active-custom-anode-badge')).toBeVisible();
      }

      const overflowPx = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(
        overflowPx,
        `horizontal overflow on ${testInfo.project.name} (${nativeVp.width}×${nativeVp.height}, ${lang})`
      ).toBeLessThanOrEqual(1);

      if (isNarrowTouch) {
        for (const testId of ['open-custom-materials-btn', 'custom-mat-new-blank', 'custom-mat-template-btn']) {
          const box = await page.getByTestId(testId).boundingBox();
          expect(box, `${testId} bounding box missing on ${testInfo.project.name}`).not.toBeNull();
          expect(
            box!.height,
            `${testId} touch target height < 44px on ${testInfo.project.name} (${lang})`
          ).toBeGreaterThanOrEqual(43.5);
        }
      }
    }

    expect(errors, `Errors on ${testInfo.project.name}: ${errors.join(' | ')}`).toEqual([]);
  });
});
