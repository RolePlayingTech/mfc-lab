import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SCREENSHOT_DIR = process.env.MFC_SCREENSHOT_DIR || '';

async function maybeShot(page: Page, filename: string, fullPage = false): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  try {
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, filename),
      fullPage,
      animations: 'disabled',
      timeout: 15_000,
    });
  } catch {
    // Non-fatal on constrained headless renderers
  }
}

async function disableWebGL(page: Page): Promise<void> {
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

function attachGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('http://') || u.startsWith('https://')) {
      const parsed = new URL(u);
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        externalRequests.push(u);
      }
    }
  });
  return { consoleErrors, pageErrors, externalRequests };
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    m.scrollWidth,
    `Horizontal overflow in ${label}: scrollWidth=${m.scrollWidth} > clientWidth=${m.clientWidth}`
  ).toBeLessThanOrEqual(m.clientWidth + 1);
}

test.describe('Public Scientific Documentation Page (Issue #55)', () => {
  test('navigates between Lab and Docs preserving active lab state, supports deep links, filters, PL/EN & themes', async ({
    page,
  }) => {
    await disableWebGL(page);
    const { consoleErrors, pageErrors, externalRequests } = attachGuards(page);

    await page.goto('/?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });

    // Mutate active lab state: switch topology to Dual-Chamber H-Cell before opening Docs
    await page.getByTestId('topology-dual-chamber-hcell').click();
    await expect(page.getByTestId('topology-dual-chamber-hcell')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Open Docs from main navigation
    await page.getByTestId('mode-docs-pill').click();
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    expect(page.url()).toContain('mode=docs');

    // Verify core honesty banner, identity grid, worked examples, and catalogs
    await expect(page.getByTestId('docs-honesty-banner')).toContainText('not experimental validation');
    await expect(page.getByTestId('docs-identity-grid')).toContainText('mfc-lab-model-0.9.0');
    await expect(page.getByTestId('docs-identity-grid')).toContainText('rk4-l1-fvm40-l2-v0.8.0');
    await expect(page.getByTestId('docs-worked-air-l1')).toBeVisible();
    await expect(page.getByTestId('docs-worked-air-l2')).toBeVisible();
    await expect(page.getByTestId('docs-worked-hcell-l1')).toBeVisible();
    await expect(page.getByTestId('docs-worked-l0-matched')).toContainText('2310.4 mW/m²');
    await expect(page.getByTestId('docs-catalogs-section')).toContainText('biochar');
    await expect(page.getByTestId('docs-catalogs-section')).toContainText('ultrex-cmi7000');
    await assertNoHorizontalOverflow(page, 'docs desktop EN light');
    await maybeShot(page, 'docs-desktop-en-light.png', false);

    // Test search & verification filter
    await page.getByTestId('docs-filter-verification').selectOption('conflicting_evidence');
    await expect(page.getByTestId('docs-match-count')).toContainText('Showing');
    await page.getByTestId('docs-reset-filters').click();

    await page.getByTestId('docs-search-input').fill('Nafion');
    await expect(page.getByTestId('docs-entry-param-membrane-thickness-m')).toBeVisible();
    await page.getByTestId('docs-reset-filters').click();

    // Switch to Polish & verify Polish scientific nomenclature + comma decimals
    await page.getByTestId('docs-lang-pl').click();
    await expect(page.getByTestId('scientific-docs-page')).toHaveAttribute('data-locale', 'pl');
    await expect(page.getByTestId('docs-honesty-banner')).toContainText('nie walidacja eksperymentalna');
    await expect(page.getByTestId('docs-worked-l0-matched')).toContainText('2310,4 mW/m²');
    await expect(page.getByTestId('docs-worked-air-l2')).toContainText('Spadek w matrycy Δφ_s');
    await assertNoHorizontalOverflow(page, 'docs desktop PL light');
    await maybeShot(page, 'docs-desktop-pl-light.png', false);

    // Toggle Dark theme
    await page.getByRole('button', { name: /Ciemny grafit|Dark Graphite/i }).click();
    await expect(page.getByTestId('scientific-docs-page')).toHaveClass(/theme-dark/);
    await maybeShot(page, 'docs-desktop-pl-dark.png', false);

    // Return to Lab and verify active Dual-Chamber H-Cell topology state was NOT reset
    await page.getByTestId('docs-back-to-lab').click();
    await expect(page.locator('header.top-bar')).toBeVisible();
    await expect(page.getByTestId('topology-dual-chamber-hcell')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(page.url()).not.toContain('mode=docs');

    // Deep-link direct navigation with anchor & language
    await page.goto('/?mode=docs&lang=en#eq-l2-fvm', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toHaveClass(/docs-anchor-target/);
    await maybeShot(page, 'docs-desktop-en-eq-l2.png', false);

    // Scroll to live worked examples & catalog table for visual verification
    await page.locator('#worked-examples').scrollIntoViewIfNeeded();
    await maybeShot(page, 'docs-desktop-en-worked.png', false);
    await page.locator('#cat-group-membranes').scrollIntoViewIfNeeded();
    await maybeShot(page, 'docs-desktop-en-catalogs.png', false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test('@responsive docs page has zero horizontal overflow, usable mobile TOC, and clean lab return across viewports', async ({
    page,
  }, testInfo) => {
    await disableWebGL(page);
    const { consoleErrors, pageErrors, externalRequests } = attachGuards(page);

    // Direct entry in Polish on tablet/mobile emulation viewports
    await page.goto('/?mode=docs&lang=pl', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} PL`);
    await maybeShot(page, `docs-${testInfo.project.name}-pl.png`, false);

    // Toggle mobile TOC when visible (<= 1080px)
    const tocToggle = page.getByTestId('docs-mobile-toc-toggle');
    if (await tocToggle.isVisible()) {
      await tocToggle.click();
      await expect(page.getByTestId('docs-toc')).toBeVisible();
      await page.getByTestId('docs-toc').locator('a[href="#sec-equations-numerical"]').click();
      await expect(page.locator('#sec-equations-numerical')).toBeVisible();
    }

    // Switch to EN and confirm zero overflow
    await page.getByTestId('docs-lang-en').click();
    await expect(page.getByTestId('scientific-docs-page')).toHaveAttribute('data-locale', 'en');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} EN`);

    // Return to lab cleanly
    await page.getByTestId('docs-back-to-lab').click();
    await expect(page.locator('header.top-bar')).toBeVisible();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} back-to-lab`);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });
});
