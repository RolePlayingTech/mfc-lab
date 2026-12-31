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
  test('navigates between Lab (Research & Explore) and canonical /docs/ preserving mounted Lab state, supports filters, hidden-anchor auto-clear, PL/EN & browser history', async ({
    page,
  }) => {
    await disableWebGL(page);
    const { consoleErrors, pageErrors, externalRequests } = attachGuards(page);

    await page.goto('/?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });

    // 1. Mutate active Research Lab + Band 2 Experiment state before opening Docs
    await page.getByTestId('topology-dual-chamber-hcell').click();
    await expect(page.getByTestId('topology-dual-chamber-hcell')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await expect(page.getByTestId('whole-cell-polarization-chart')).toBeVisible();
    await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('30d', { timeout: 15_000 });

    // 2. Open Docs -> canonical /docs/ pathname (NOT ?mode=docs)
    await page.getByTestId('mode-docs-pill').click();
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname).toBe('/docs/');
    expect(page.url()).not.toContain('mode=docs');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://mfc-lab.roleplayingtech.com/docs/'
    );

    // Core honesty banner, level picker, step-by-step methodology, identity grid, deferred worked examples & catalogs
    await expect(page.getByTestId('docs-honesty-banner')).toContainText('not experimental validation');
    await expect(page.getByTestId('docs-level-picker')).toBeVisible();
    await expect(page.getByTestId('docs-l3-note')).toContainText('L3');
    await expect(page.getByTestId('docs-methodology-section')).toBeVisible();
    await expect(page.getByTestId('docs-step-step-l1-1')).toContainText('Nernst');
    await expect(page.getByTestId('docs-identity-grid')).toContainText('mfc-lab-model-0.9.0');
    await expect(page.getByTestId('docs-identity-grid')).toContainText('rk4-l1-fvm40-l2-v0.8.0');
    await expect(page.getByTestId('docs-worked-air-l1')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('docs-step-live-step-l1-1')).toContainText('mV');
    await expect(page.locator('#step-l1-1 .math-frac').first()).toBeVisible();
    await expect(page.getByTestId('docs-worked-air-l2')).toBeVisible();
    await expect(page.getByTestId('docs-worked-hcell-l1')).toBeVisible();
    await expect(page.getByTestId('docs-worked-l0-matched')).toContainText('2310.4 mW/m²');
    await expect(page.getByTestId('docs-catalogs-section')).toContainText('biochar');
    await expect(page.getByTestId('docs-catalogs-section')).toContainText('ultrex-cmi7000');
    await assertNoHorizontalOverflow(page, 'docs desktop EN light');
    await maybeShot(page, 'docs-desktop-en-light.png', false);

    // 2b. Primary model-level cards isolate L1 step-by-step methodology cleanly
    await page.getByTestId('docs-level-btn-L1').click();
    await expect(page.getByTestId('docs-methodology-L1')).toBeVisible();
    await expect(page.getByTestId('docs-methodology-L0')).toHaveCount(0);
    await expect(page.getByTestId('docs-methodology-L2')).toHaveCount(0);
    await page.getByTestId('docs-level-btn-all').click();
    await expect(page.getByTestId('docs-methodology-L2')).toBeVisible();

    // 3. Catalog-only search ("biochar") MUST NOT show a false empty-state banner
    await page.getByTestId('docs-search-input').fill('biochar');
    await expect(page.locator('#cat-anode-biochar')).toBeVisible();
    await expect(page.getByTestId('docs-empty-state')).toHaveCount(0);
    await page.getByTestId('docs-reset-filters').click();

    // 4. Filter-hidden internal anchor jump auto-clears conflicting filters & reveals target
    await page.getByTestId('docs-filter-fidelity').selectOption('L0');
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toHaveCount(0);
    await page.locator('#param-topology-fidelity a[href="#eq-l2-fvm"]').click();
    await expect(page.getByTestId('docs-filter-cleared-notice')).toBeVisible();
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toBeVisible();
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toHaveClass(/docs-anchor-target/);

    // 5. Switch to Polish & verify Polish scientific nomenclature + comma decimals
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

    // 6. Return to Lab and verify mounted ResearchPanel + DynamicExperimentSection state survived intact
    await page.getByTestId('docs-back-to-lab').click();
    await expect(page.locator('header.top-bar')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/');
    await expect(page.getByTestId('topology-dual-chamber-hcell')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByTestId('whole-cell-polarization-chart')).toBeVisible();
    await expect(page.getByTestId('exp-clock')).toContainText('30d');

    // 7. Explore -> Docs -> Back AND browser Back/Forward return cleanly to Explore (not Research!)
    await page.getByTestId('mode-explore-pill').click();
    await expect(page.getByTestId('mode-explore-pill')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('mode-docs-pill').click();
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/docs/');

    await page.getByTestId('docs-back-to-lab').click();
    await expect(page.locator('header.top-bar')).toBeVisible();
    await expect(page.getByTestId('mode-explore-pill')).toHaveAttribute('aria-pressed', 'true');

    // Browser Back/Forward transitions
    await page.getByTestId('mode-docs-pill').click();
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible();
    await page.goBack();
    await expect(page.locator('header.top-bar')).toBeVisible();
    await expect(page.getByTestId('mode-explore-pill')).toHaveAttribute('aria-pressed', 'true');
    await page.goForward();
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/docs/');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test('supports direct /docs/ entry + reload, /docs redirect, legacy /?mode=docs normalization & malformed hash resilience', async ({
    page,
  }) => {
    await disableWebGL(page);
    const { consoleErrors, pageErrors, externalRequests } = attachGuards(page);

    // 1. Direct canonical /docs/ load & reload
    await page.goto('/docs/?lang=en#eq-l2-fvm', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toHaveClass(/docs-anchor-target/);
    await maybeShot(page, 'docs-desktop-en-eq-l2.png', false);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    expect(new URL(page.url()).pathname).toBe('/docs/');

    // 2. Non-trailing-slash /docs loads Docs cleanly and normalizes URL to /docs/
    await page.goto('/docs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/docs\/(?:\?|#|$)/);
    expect(new URL(page.url()).pathname).toBe('/docs/');

    // 3. Legacy /?mode=docs&lang=pl#eq-l2-fvm normalizes cleanly to /docs/?lang=pl#eq-l2-fvm
    await page.goto('/?mode=docs&lang=pl#eq-l2-fvm', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('scientific-docs-page')).toHaveAttribute('data-locale', 'pl');
    await expect(page).toHaveURL(/\/docs\/(?:\?|#|$)/);
    const normalizedUrl = new URL(page.url());
    expect(normalizedUrl.pathname).toBe('/docs/');
    expect(normalizedUrl.searchParams.get('mode')).toBeNull();
    expect(normalizedUrl.searchParams.get('lang')).toBe('pl');
    expect(normalizedUrl.hash).toBe('#eq-l2-fvm');
    await expect(page.getByTestId('docs-eq-eq-l2-fvm')).toHaveClass(/docs-anchor-target/);

    // 4. Malformed percent-encoded hash (/docs/#%E0%A4%A) NEVER crashes React
    await page.goto('/docs/#%E0%A4%A', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('scientific-docs-page')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('docs-honesty-banner')).toBeVisible();

    // Scroll checks for visual artifacts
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

    // Direct entry at canonical /docs/ in Polish on tablet/mobile emulation viewports
    await page.goto('/docs/?lang=pl', { waitUntil: 'domcontentloaded' });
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
    expect(new URL(page.url()).pathname).toBe('/');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} back-to-lab`);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });

  test('@responsive initial HTML renders meaningfully with JS disabled, cleanly unmounts on React mount, and serves verified share/SEO assets (#59)', async ({
    browser,
    browserName,
    page,
    request,
    baseURL,
  }, testInfo) => {
    const viewport = page.viewportSize() ?? { width: 1440, height: 900 };

    // 1. Verify raw HTTP share image, robots.txt, and sitemap.xml
    const ogRes = await request.get('/og-share.png');
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()['content-type']).toContain('image/png');
    const ogBuf = await ogRes.body();
    expect(ogBuf.length).toBeGreaterThanOrEqual(4096);
    expect(ogBuf.readUInt32BE(16)).toBe(1200);
    expect(ogBuf.readUInt32BE(20)).toBe(630);

    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    expect(await robotsRes.text()).toContain('Sitemap: https://mfc-lab.roleplayingtech.com/sitemap.xml');

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain('<loc>https://mfc-lab.roleplayingtech.com/</loc>');
    expect(sitemapText).toContain('<loc>https://mfc-lab.roleplayingtech.com/docs/</loc>');

    // 2. Verify no-JS rendering at native project viewport with reduced motion
    const noJsContext = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      viewport,
      reducedMotion: 'reduce',
    });
    try {
      const noJsPage = await noJsContext.newPage();
      await noJsPage.goto('/', { waitUntil: 'load' });
      const rootEntry = noJsPage.locator('[data-initial-entry="root"]');
      await expect(rootEntry).toBeVisible();
      await expect(rootEntry.locator('h1')).toContainText('MFC Lab');
      await expect(rootEntry).toContainText(/illustrative/i);
      await expect(rootEntry.locator('a[href="/docs/"]').first()).toBeVisible();
      await expect(rootEntry.locator('.initial-entry-noscript').first()).toBeVisible();
      await expect(noJsPage.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://mfc-lab.roleplayingtech.com/og-share.png'
      );
      await assertNoHorizontalOverflow(noJsPage, `no-JS root ${testInfo.project.name}`);

      // Keyboard focus & >=44px touch target on primary action link
      // WebKit defaults to tabToLinks=false (skips <a> on plain Tab, focuses links via Alt+Tab)
      const primaryLink = rootEntry.locator('.initial-entry-btn-primary').first();
      if (browserName === 'webkit') {
        await noJsPage.keyboard.press('Alt+Tab');
        if ((await rootEntry.locator('a:focus').count()) === 0) {
          await primaryLink.focus();
        }
        await expect(rootEntry.locator('a:focus')).toHaveCount(1);
      } else {
        await noJsPage.keyboard.press('Tab');
        await expect(rootEntry.locator('a:focus')).toHaveCount(1);
      }
      const primaryBox = await primaryLink.boundingBox();
      expect(primaryBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await maybeShot(noJsPage, `nojs-root-${testInfo.project.name}.png`, false);

      // Direct /docs/ with JS disabled
      await noJsPage.goto('/docs/', { waitUntil: 'load' });
      const docsEntry = noJsPage.locator('[data-initial-entry="docs"]');
      await expect(docsEntry).toBeVisible();
      await expect(docsEntry.locator('h1')).toContainText('MFC Lab');
      await expect(docsEntry.locator('a[href="/"]').first()).toBeVisible();
      await expect(noJsPage.locator('meta[property="og:image"]')).toHaveAttribute(
        'content',
        'https://mfc-lab.roleplayingtech.com/og-share.png'
      );
      await assertNoHorizontalOverflow(noJsPage, `no-JS docs ${testInfo.project.name}`);
      await maybeShot(noJsPage, `nojs-docs-${testInfo.project.name}.png`, false);
    } finally {
      await noJsContext.close();
    }

    // 3. Verify React mount cleanly replaces initial fallback (zero duplicate/doorway DOM)
    await disableWebGL(page);
    const { consoleErrors, pageErrors, externalRequests } = attachGuards(page);
    await page.goto('/?lang=en', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await expect(page.locator('[data-initial-entry]')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, `live root ${testInfo.project.name}`);
    await maybeShot(page, `live-root-${testInfo.project.name}.png`, false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
  });
});
