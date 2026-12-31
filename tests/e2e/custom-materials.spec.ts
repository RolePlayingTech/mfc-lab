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
    await expect(page.getByTestId('active-custom-anode-badge')).toHaveAttribute(
      'data-revision-id',
      /^rev-1-/
    );
    await expect(page.getByTestId('active-custom-anode-details')).not.toHaveAttribute('open', '');
    expect(await page.getByTestId('active-custom-anode-badge').innerText()).not.toContain('rev-1-');
    await expect(page.locator('#select-anode-material option:checked')).toHaveText('Lab Pomace Biochar');

    const refPower = page.locator('[data-metric-id="powerDensity"] .prediction-value');
    await expect(refPower).toBeVisible();
    await expect(refPower).toContainText(/\d/);

    // 4. Activate in L2 porous-anode spatial fidelity
    await page.locator('button[data-fidelity="L2"]').click();
    await expect(page.locator('button[data-fidelity="L2"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('active-custom-anode-badge')).toHaveAttribute(
      'data-revision-id',
      /^rev-1-/
    );
    await expect(refPower).toContainText(/\d/);

    // 5. Run inline Matched Reference Comparison against built-in reference
    const rev1Card = page.locator('[data-testid^="custom-mat-card-"]', {
      hasText: 'Lab Pomace Biochar',
    });
    await expect(rev1Card).toBeVisible();
    await rev1Card.getByRole('button', { name: 'Compare vs ref' }).click();
    await expect(page.getByTestId('custom-mat-compare-card')).toBeVisible();
    await expect(page.getByTestId('custom-mat-compare-table')).toBeVisible();

    // 6. Save a reference run pinned to rev-1 (exact name in visible UI; immutable revision on data-* & optional details)
    await page.getByRole('tab', { name: /^Runs & A\/B/ }).click();
    const saveRunBtn = page.getByRole('button', { name: /\+ Save reference snapshot/ });
    await expect(saveRunBtn).toBeEnabled({ timeout: 15_000 });
    await saveRunBtn.click();

    const savedRunItem = page.locator('[data-testid^="saved-run-item-"]', {
      hasText: 'Lab Pomace Biochar',
    });
    await expect(savedRunItem).toBeVisible();
    await expect(savedRunItem).toHaveAttribute('data-custom-anode-revision-id', /^rev-1-/);
    await expect(savedRunItem).not.toContainText('[rev-1');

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

    await expect(page.getByTestId('active-custom-anode-badge')).toHaveAttribute(
      'data-revision-id',
      /^rev-2-/
    );

    // Check historical run immutability via immutable attribute & optional details disclosure
    await page.getByRole('tab', { name: /^Runs & A\/B/ }).click();
    await expect(savedRunItem).toBeVisible();
    await expect(savedRunItem).toHaveAttribute('data-custom-anode-revision-id', /^rev-1-/);
    const savedDetails = savedRunItem.locator('[data-testid^="saved-run-rev-details-"]');
    await savedDetails.locator('summary').click();
    await expect(savedDetails).toContainText('rev-1');
    await expect(savedDetails).not.toContainText('rev-2');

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

    // 9. Verify Polish ("Moje materiały") localization, exact name without inline rev suffix, and comma decimals
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(workbench).toContainText('Moje materiały');
    await expect(workbench).toContainText('Tylko lokalnie');
    await expect(page.getByTestId('active-custom-anode-badge')).toContainText('Własna anoda');
    await expect(page.getByTestId('active-custom-anode-badge')).toHaveAttribute(
      'data-revision-id',
      /^rev-2-/
    );
    await page.getByTestId('active-custom-anode-details').locator('summary').click();
    await expect(page.getByTestId('active-custom-anode-details')).toContainText('rev-2');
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
        await page.getByTestId('custom-mat-name-input').fill('filc węglowy');
        await page.getByTestId('custom-mat-save-activate-btn').click();
        await expect(page.getByTestId('custom-mat-editor')).toHaveCount(0);
        await expect(page.getByTestId('active-custom-anode-badge')).toBeVisible();
        // #64 Part B: exact user-entered name with zero visible (rev-...) suffix in ordinary selector/badge
        await expect(page.locator('#select-anode-material option:checked')).toHaveText('filc węglowy');
        await expect(page.getByTestId('active-custom-anode-details')).not.toHaveAttribute('open', '');
        expect(await page.getByTestId('active-custom-anode-badge').innerText()).not.toContain('rev-');

        // #60: exact 2.5 mm spacing input works cleanly across mobile/tablet/desktop viewports
        const spacingInput = page.getByTestId('electrode-spacing-input');
        await spacingInput.scrollIntoViewIfNeeded();
        await spacingInput.fill('2.5');
        await spacingInput.press('Enter');
        await expect(page.getByTestId('porous-volume-readout')).toContainText('2.5 mm', {
          timeout: 10_000,
        });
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

  test('Issue #65 & #64B: handles denied localStorage and QuotaExceededError across anode/cathode/membrane, simultaneous failures clearing independently, JSON recovery export, retry + reload preservation without duplicates (EN & PL)', async ({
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
      // Controllable per-key Storage.prototype.setItem fault injector (persists across reloads via window.name)
      const origSetItem = Storage.prototype.setItem;
      const g = window as unknown as {
        __mfcFaults?: Record<string, 'quota' | 'denied' | null>;
      };
      g.__mfcFaults = {};
      Storage.prototype.setItem = function (key: string, value: string) {
        const mode = g.__mfcFaults?.[key];
        if (mode === 'quota') {
          throw new DOMException('Simulated QuotaExceededError', 'QuotaExceededError');
        }
        if (mode === 'denied') {
          throw new DOMException('Simulated SecurityError (storage denied)', 'SecurityError');
        }
        return origSetItem.call(this, key, value);
      };
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      window.localStorage.removeItem('mfc-lab-custom-anodes-v1');
      window.localStorage.removeItem('mfc-lab-custom-cathodes-v1');
      window.localStorage.removeItem('mfc-lab-custom-membranes-v1');
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await ensureLabSectionVisible(page);

    // 1. Persist a baseline custom anode cleanly FIRST so we can prove prior revision survives later failed writes
    await page.getByTestId('open-custom-anode-btn').click();
    await expect(page.getByTestId('quick-custom-material-panel')).toBeVisible();
    await page.getByTestId('quick-anode-fill-template').click();
    await page.getByTestId('quick-anode-name').fill('Persisted Baseline Felt');
    await page.getByTestId('quick-anode-save-btn').click();
    await expect(page.getByTestId('custom-persistence-warning-anode')).toHaveCount(0);
    await expect(page.locator('#select-anode-material option:checked')).toHaveText('Persisted Baseline Felt');

    // 2. Inject SIMULTANEOUS faults: QuotaExceededError on anode AND SecurityError (denied) on cathode!
    await page.evaluate(() => {
      const g = window as unknown as { __mfcFaults: Record<string, 'quota' | 'denied' | null> };
      g.__mfcFaults['mfc-lab-custom-anodes-v1'] = 'quota';
      g.__mfcFaults['mfc-lab-custom-cathodes-v1'] = 'denied';
    });

    // Attempt to save exact Polish user name "filc węglowy" while anode quota fails
    await page.getByTestId('quick-anode-fill-template').click();
    await page.getByTestId('quick-anode-name').fill('filc węglowy');
    await page.getByTestId('quick-anode-save-btn').click();

    await expect(page.getByTestId('custom-persistence-warning-anode')).toBeVisible();
    await expect(page.getByTestId('quick-custom-session-only-notice')).toBeVisible();
    await expect(page.getByTestId('quick-custom-io-notice')).toHaveCount(0);
    await expect(page.locator('#select-anode-material option:checked')).toHaveText('filc węglowy');

    // Switch Quick tab to Cathode and save while cathode storage is denied -> BOTH banners visible simultaneously!
    await page.getByTestId('quick-custom-tab-cathode').click();
    await page.getByTestId('quick-cathode-fill-template').click();
    await page.getByTestId('quick-cathode-name').fill('katoda węglowa');
    await page.getByTestId('quick-cathode-save-btn').click();

    await expect(page.getByTestId('custom-persistence-warning-anode')).toBeVisible();
    await expect(page.getByTestId('custom-persistence-warning-cathode')).toBeVisible();

    // Verify Polish localization of simultaneous session-only warnings
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.getByTestId('custom-persistence-warning-anode')).toContainText(/limit|tylko w tej sesji|zapis/i);
    await expect(page.getByTestId('custom-persistence-warning-cathode')).toContainText(/zablokowan|tylko w tej sesji|zapis/i);
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // 3. Export recovery JSON for failed anode library -> verify exact name & immutable revision inside bundle
    const [recoveryDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('custom-persistence-export-anode').click(),
    ]);
    const recPath = await recoveryDownload.path();
    expect(recPath).toBeTruthy();
    const recJson = await fs.readFile(recPath!, 'utf8');
    expect(recJson).toContain('filc węglowy');
    expect(recJson).toContain('mfc-lab-custom-anode-library');

    // 4. Clear fault ONLY for cathode and click Retry -> cathode warning clears while anode warning STAYS visible!
    await page.evaluate(() => {
      const g = window as unknown as { __mfcFaults: Record<string, 'quota' | 'denied' | null> };
      g.__mfcFaults['mfc-lab-custom-cathodes-v1'] = null;
    });
    await page.getByTestId('custom-persistence-retry-cathode').click();
    await expect(page.getByTestId('custom-persistence-warning-cathode')).toHaveCount(0);
    await expect(page.getByTestId('custom-persistence-warning-anode')).toBeVisible();

    // 5. Trigger QuotaExceededError on membrane library, verify banner, then clear and retry cleanly
    await page.evaluate(() => {
      const g = window as unknown as { __mfcFaults: Record<string, 'quota' | 'denied' | null> };
      g.__mfcFaults['mfc-lab-custom-membranes-v1'] = 'quota';
    });
    await page.getByTestId('quick-custom-tab-membrane').click();
    await page.getByTestId('quick-membrane-fill-template').click();
    await page.getByTestId('quick-membrane-name').fill('separator ceramiczny');
    await page.getByTestId('quick-membrane-save-btn').click();
    await expect(page.getByTestId('custom-persistence-warning-membrane')).toBeVisible();
    await expect(page.getByTestId('custom-persistence-warning-anode')).toBeVisible();

    await page.evaluate(() => {
      const g = window as unknown as { __mfcFaults: Record<string, 'quota' | 'denied' | null> };
      g.__mfcFaults['mfc-lab-custom-membranes-v1'] = null;
    });
    await page.getByTestId('custom-persistence-retry-membrane').click();
    await expect(page.getByTestId('custom-persistence-warning-membrane')).toHaveCount(0);

    // 6. Verify prior persisted anode revision ("Persisted Baseline Felt") is STILL intact in storage before anode retry!
    const storedBeforeRetry = await page.evaluate(
      () => window.localStorage.getItem('mfc-lab-custom-anodes-v1') ?? ''
    );
    expect(storedBeforeRetry).toContain('Persisted Baseline Felt');
    expect(storedBeforeRetry).not.toContain('filc węglowy');

    // 7. Clear anode fault, click Retry -> warning & inline session-only notice clear -> reload -> verify exact persistence with zero duplicates!
    await page.getByTestId('quick-custom-tab-anode').click();
    await page.evaluate(() => {
      const g = window as unknown as { __mfcFaults: Record<string, 'quota' | 'denied' | null> };
      g.__mfcFaults['mfc-lab-custom-anodes-v1'] = null;
    });
    await page.getByTestId('custom-persistence-retry-anode').click();
    await expect(page.getByTestId('custom-persistence-warning-anode')).toHaveCount(0);
    await expect(page.getByTestId('quick-custom-session-only-notice')).toHaveCount(0);

    const revIdBeforeReload = await page
      .getByTestId('active-custom-anode-badge')
      .getAttribute('data-revision-id');
    expect(revIdBeforeReload).toBeTruthy();

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await ensureLabSectionVisible(page);

    // Verify all 3 libraries survived reload cleanly with exact names and zero duplicate profiles
    const anodeOptions = await page.locator('#select-anode-material option').allTextContents();
    expect(anodeOptions.filter((t) => t.trim() === 'filc węglowy')).toHaveLength(1);
    expect(anodeOptions.filter((t) => t.trim() === 'Persisted Baseline Felt')).toHaveLength(1);
    const cathodeOptions = await page.locator('#select-cathode-material option').allTextContents();
    expect(cathodeOptions.filter((t) => t.trim() === 'katoda węglowa')).toHaveLength(1);
    const membraneOptions = await page.locator('#select-membrane-type option').allTextContents();
    expect(membraneOptions.filter((t) => t.trim() === 'separator ceramiczny')).toHaveLength(1);

    expect(errors).toEqual([]);
  });
});
