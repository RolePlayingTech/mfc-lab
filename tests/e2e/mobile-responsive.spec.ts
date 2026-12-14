import { expect, test, type Page } from '@playwright/test';

/**
 * Issue #25 Full-Fledged Mobile & Tablet Emulation E2E Verification.
 *
 * Scope disclosure (AGENTS.md §5 & §6.3):
 * Runs on Playwright Chromium viewport + touch emulation projects:
 *   - `tablet-landscape` (1024×768, hasTouch: true)
 *   - `tablet-portrait`  (768×1024, hasTouch: true)
 *   - `mobile-portrait`  (390×844, isMobile: true, hasTouch: true)
 *   - `mobile-compact`   (360×740, isMobile: true, hasTouch: true)
 * Emulation verifies layout, touch targets, scroll safety, and functional parity,
 * and NEVER substitutes for physical iOS Safari / Android Chrome hardware sign-off.
 */

function attachErrorCollector(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err.message}`);
  });
  return errors;
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow in ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function assertMinTouchTargets(page: Page, selector: string, label: string): Promise<void> {
  const offenders = await page.locator(selector).evaluateAll((els) => {
    const bad: Array<{ text: string; w: number; h: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) continue;
      if (r.width < 43.5 || r.height < 43.5) {
        const text = (
          el.getAttribute('aria-label') ||
          el.getAttribute('data-testid') ||
          el.textContent ||
          el.tagName
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 48);
        bad.push({ text, w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return bad;
  });

  expect(
    offenders,
    `Touch target(s) below 44×44 CSS px in ${label}: ${JSON.stringify(offenders)}`
  ).toEqual([]);
}

test.describe('Mobile & Tablet Full-Fledged Lab Ergonomics (@mobile @tablet @responsive)', () => {
  test('verifies full mobile/tablet layout parity, touch targets >= 44px, sticky KPI feedback, 3D orbit/scroll toggle, Showcase Ch3 zero-overlap, and Band 2 touch charts @mobile @tablet @responsive', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const errors = attachErrorCollector(page);
    const vp = page.viewportSize() ?? { width: 390, height: 844 };
    const isTabletLandscape = vp.width >= 900;
    const isTabletPortrait = vp.width >= 700 && vp.width < 900;

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.waitForSelector('canvas', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} initial EN`);

    // 1. Tablet Landscape (1024×768): 2-column split workbench (canvas & side panel side-by-side)
    if (isTabletLandscape) {
      const canvasBox = await page.locator('.viewport-area').boundingBox();
      const sideBox = await page.locator('.side-panel').boundingBox();
      expect(canvasBox, 'viewport-area bounding box missing').toBeTruthy();
      expect(sideBox, 'side-panel bounding box missing').toBeTruthy();
      expect(sideBox!.x).toBeGreaterThanOrEqual(canvasBox!.x + canvasBox!.width - 2);
      expect(sideBox!.y).toBeLessThan(vp.height * 0.4);
      await expect(page.locator('.badge-illustrative')).toBeVisible();
      await expect(page.getByTestId('jump-to-experiment-pill')).toBeVisible();
      await assertMinTouchTargets(
        page,
        '.top-bar button, .workbench-tabs button',
        `${testInfo.project.name} header & tabs`
      );
      expect(errors).toEqual([]);
      return;
    }

    // 2. Portrait Tablet (768×1024) & Mobile (390×844 / 360×740)
    if (isTabletPortrait) {
      await expect(page.locator('.badge-illustrative')).toBeVisible();
      await expect(page.getByTestId('jump-to-experiment-pill')).toBeVisible();
    }

    // Mobile/portrait-tablet sticky workspace switcher is visible & >= 44px touch targets
    await expect(page.getByTestId('mobile-sticky-dock')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-reactor')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-lab')).toBeVisible();
    await expect(page.getByTestId('mobile-nav-experiment')).toBeVisible();
    await assertMinTouchTargets(
      page,
      '.mobile-workspace-nav button, .top-bar button, .toolbar-mobile-primary button',
      `${testInfo.project.name} top chrome & workspace nav`
    );

    // 3D Touch Orbit vs Page Scroll toggle works cleanly on coarse-pointer narrow viewports
    const orbitToggle = page.getByTestId('mobile-3d-orbit-toggle');
    await expect(orbitToggle).toBeVisible();
    const orbitBefore = await orbitToggle.getAttribute('aria-pressed');
    await assertMinTouchTargets(
      page,
      '[data-testid="mobile-3d-orbit-toggle"]',
      `${testInfo.project.name} 3D orbit toggle`
    );
    await orbitToggle.click();
    await expect(orbitToggle).toHaveAttribute(
      'aria-pressed',
      orbitBefore === 'true' ? 'false' : 'true'
    );
    await orbitToggle.click();
    await expect(orbitToggle).toHaveAttribute('aria-pressed', orbitBefore ?? 'false');

    // Switch to Lab section: sticky KPI mini-bar stays visible at top while scrolling & editing sliders
    await page.getByTestId('mobile-nav-lab').click();
    const stickyKpi = page.getByTestId('mobile-sticky-kpi-bar');
    await expect(stickyKpi).toBeVisible();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} Lab section`);
    await assertMinTouchTargets(
      page,
      '.workbench-tabs button, [data-testid="mobile-peek-3d-btn"]',
      `${testInfo.project.name} Lab tabs & 3D peek`
    );

    const kpiPowerBefore = (await page.getByTestId('mobile-kpi-power').innerText()).trim();
    const rExtSlider = page.getByTestId('r-ext-slider');
    await rExtSlider.scrollIntoViewIfNeeded();
    await rExtSlider.fill('600');
    await expect(page.getByTestId('mobile-kpi-power')).not.toHaveText(kpiPowerBefore, {
      timeout: 10_000,
    });

    // Scroll deep down the Lab panel and verify sticky KPI bar remains pinned inside viewport (top >= 0)
    await page.evaluate(() => window.scrollBy(0, 480));
    await page.waitForTimeout(150);
    const stickyBox = await stickyKpi.boundingBox();
    expect(stickyBox, 'mobile-sticky-kpi-bar bounding box missing').toBeTruthy();
    expect(stickyBox!.y).toBeGreaterThanOrEqual(0);
    expect(stickyBox!.y + stickyBox!.height).toBeLessThan(vp.height * 0.45);

    // 3D Peek button reveals live reactor canvas inside Lab view & hides it cleanly
    const peekBtn = page.getByTestId('mobile-peek-3d-btn');
    await peekBtn.click();
    await expect(peekBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.canvas-frame canvas')).toBeVisible();
    await peekBtn.click();
    await expect(peekBtn).toHaveAttribute('aria-pressed', 'false');

    // Full-fledged lab tabs (Analyze / Validate / Runs & A/B) accessible with zero overflow
    for (const tabName of ['Analyze', 'Validate', 'Runs & A/B'] as const) {
      await page.getByRole('tab', { name: tabName }).click();
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} Lab tab ${tabName}`);
    }
    await page.getByRole('tab', { name: 'Parameters' }).click();

    // Switch to Band 2 Experiment section: run seek, touch-select chart & open tabular fallback
    await page.getByTestId('mobile-nav-experiment').click();
    await expect(page.locator('#dynamic-experiment')).toBeVisible();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} Experiment section`);
    await page.locator('#dynamic-experiment button[data-exp-milestone="end"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('30d', { timeout: 15_000 });

    const elecChart = page.getByTestId('chart-electrical');
    await elecChart.scrollIntoViewIfNeeded();
    const elecSvg = elecChart.locator('svg').first();
    const svgBox = await elecSvg.boundingBox();
    expect(svgBox, 'Band 2 electrical chart SVG missing').toBeTruthy();
    await page.mouse.click(svgBox!.x + svgBox!.width * 0.5, svgBox!.y + svgBox!.height * 0.5);
    await expect(page.getByTestId('chart-electrical-readout')).toContainText(/t =/i);

    const tableDetails = elecChart.locator('.chart-data-table-details');
    await tableDetails.locator('summary').click();
    await expect(tableDetails).toHaveAttribute('open', '');
    await expect(tableDetails.locator('tbody tr').first()).toBeVisible();

    // Showcase Ch 3 (Micro-EET) on mobile/portrait: ZERO collision between .sc-topbar & .sc-honesty-slot
    await page.getByTestId('mobile-nav-reactor').click();
    await page.getByTestId('mode-showcase-pill').click();
    await expect(page.getByTestId('showcase-hud')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('showcase-step-micro-eet').click();
    await expect(page.getByTestId('showcase-micro-honesty-badge')).toBeVisible();
    await page.waitForTimeout(300);

    const overlap = await page.evaluate(() => {
      const top = document.querySelector('.sc-topbar')?.getBoundingClientRect();
      const honesty = document.querySelector('.sc-honesty-slot')?.getBoundingClientRect();
      if (!top || !honesty) return null;
      const ox = Math.max(0, Math.min(top.right, honesty.right) - Math.max(top.left, honesty.left));
      const oy = Math.max(0, Math.min(top.bottom, honesty.bottom) - Math.max(top.top, honesty.top));
      return { ox, oy, topBottom: Math.round(top.bottom), honestyTop: Math.round(honesty.top) };
    });
    expect(overlap, 'Showcase topbar/honesty elements missing').toBeTruthy();
    expect(
      overlap!.ox * overlap!.oy,
      `Showcase Ch3 .sc-topbar overlapped .sc-honesty-slot: ${JSON.stringify(overlap)}`
    ).toBeLessThanOrEqual(1);
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} Showcase Ch3`);

    // Exit Showcase cleanly & verify Polish locale zero-overflow
    await page.getByTestId('showcase-exit-btn').click();
    await expect(page.locator('header.top-bar')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} PL Reactor`);

    expect(errors, `Errors in ${testInfo.project.name}: ${errors.join(' | ')}`).toEqual([]);
  });
});
