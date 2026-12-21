import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Issues #25, #29, #33 — Full-Fledged Mobile & Tablet Emulation E2E Verification.
 *
 * Scope disclosure (AGENTS.md §5 & §6.3):
 * Runs on Playwright Chromium viewport + touch emulation projects:
 *   - `tablet-landscape` (1024×768, hasTouch: true)
 *   - `tablet-portrait`  (768×1024, hasTouch: true)
 *   - `mobile-portrait`  (390×844, isMobile: true, hasTouch: true)
 *   - `mobile-compact`   (360×740, isMobile: true, hasTouch: true)
 * Plus explicit portrait phone width matrix (320, 360, 390, 412, 430 CSS px) & landscape phone.
 * Emulation verifies layout, touch targets, scroll safety, and functional parity,
 * and NEVER substitutes for physical iOS Safari / Android Chrome hardware sign-off.
 */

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
    // Do not fail functional checks if headless compositor screenshot stalls on low-RAM host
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

async function assertUnclippedVisibleLabels(
  page: Page,
  selector: string,
  label: string
): Promise<void> {
  const clipped = await page.locator(selector).evaluateAll((els) => {
    const issues: Array<{ text: string; scrollW: number; clientW: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) continue;
      if (el.scrollWidth > el.clientWidth + 3) {
        issues.push({
          text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
          scrollW: Math.round(el.scrollWidth),
          clientW: Math.round(el.clientWidth),
        });
      }
    }
    return issues;
  });
  expect(clipped, `Clipped labels in ${label}: ${JSON.stringify(clipped)}`).toEqual([]);
}

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function computeBoxSeparation(a: RectBox, b: RectBox) {
  const aRight = a.x + a.width;
  const aBottom = a.y + a.height;
  const bRight = b.x + b.width;
  const bBottom = b.y + b.height;

  const intersectX = Math.max(0, Math.min(aRight, bRight) - Math.max(a.x, b.x));
  const intersectY = Math.max(0, Math.min(aBottom, bBottom) - Math.max(a.y, b.y));
  const intersectionArea = intersectX * intersectY;

  const gapX = Math.max(0, b.x - aRight, a.x - bRight);
  const gapY = Math.max(0, b.y - aBottom, a.y - bBottom);
  const separationPx = Math.max(gapX, gapY);

  return { intersectX, intersectY, intersectionArea, gapX, gapY, separationPx };
}

async function assertScaleHudNonOverlap(
  page: Page,
  label: string,
  options: { requireOrbitBtn: boolean; expectedLegendRx?: RegExp; minGapPx?: number }
): Promise<void> {
  const minGapPx = options.minGapPx ?? 4;
  await assertNoHorizontalOverflow(page, `${label} (HUD non-overlap)`);

  const frame = page.locator('.canvas-frame');
  const scaleHud = page.getByTestId('dimension-scale-hud');
  const legend = page.locator('.viewport-legend');
  const orbitBtn = page.locator('.studio-touch-orbit-btn');

  await expect(scaleHud, `${label}: dimension-scale-hud must be visible`).toBeVisible();
  await expect(legend, `${label}: viewport-legend must be visible`).toBeVisible();
  if (options.expectedLegendRx) {
    await expect(
      legend.locator('.legend-toggle'),
      `${label}: legend-toggle did not render expected localized label`
    ).toContainText(options.expectedLegendRx);
  }

  const frameBox = await frame.boundingBox();
  const scaleBox = await scaleHud.boundingBox();
  const legendBox = await legend.boundingBox();
  expect(frameBox, `${label}: canvas-frame bounding box missing`).toBeTruthy();
  expect(scaleBox, `${label}: dimension-scale-hud bounding box missing`).toBeTruthy();
  expect(legendBox, `${label}: viewport-legend bounding box missing`).toBeTruthy();

  // Keep both bottom overlays strictly inside the 3D canvas frame horizontally
  expect(
    scaleBox!.x,
    `${label}: dimension-scale-hud overflows left edge of canvas-frame`
  ).toBeGreaterThanOrEqual(frameBox!.x - 1);
  expect(
    scaleBox!.x + scaleBox!.width,
    `${label}: dimension-scale-hud overflows right edge of canvas-frame`
  ).toBeLessThanOrEqual(frameBox!.x + frameBox!.width + 1);
  expect(
    legendBox!.x + legendBox!.width,
    `${label}: viewport-legend overflows right edge of canvas-frame`
  ).toBeLessThanOrEqual(frameBox!.x + frameBox!.width + 1);

  const scaleVsLegend = computeBoxSeparation(scaleBox!, legendBox!);
  expect(
    scaleVsLegend.intersectionArea,
    `${label}: dimension-scale-hud overlapped viewport-legend: scale=${JSON.stringify(scaleBox)}, legend=${JSON.stringify(legendBox)}, sep=${JSON.stringify(scaleVsLegend)}`
  ).toBe(0);
  expect(
    scaleVsLegend.separationPx,
    `${label}: dimension-scale-hud and viewport-legend separation < ${minGapPx}px: ${JSON.stringify(scaleVsLegend)}`
  ).toBeGreaterThanOrEqual(minGapPx);

  const orbitVisible = await orbitBtn.isVisible();
  if (options.requireOrbitBtn) {
    expect(orbitVisible, `${label}: studio-touch-orbit-btn must be visible on touch/compact viewports`).toBe(true);
  }
  if (orbitVisible) {
    const orbitBox = await orbitBtn.boundingBox();
    expect(orbitBox, `${label}: studio-touch-orbit-btn bounding box missing`).toBeTruthy();

    const scaleVsOrbit = computeBoxSeparation(scaleBox!, orbitBox!);
    expect(
      scaleVsOrbit.intersectionArea,
      `${label}: dimension-scale-hud overlapped studio-touch-orbit-btn: scale=${JSON.stringify(scaleBox)}, orbit=${JSON.stringify(orbitBox)}, sep=${JSON.stringify(scaleVsOrbit)}`
    ).toBe(0);
    expect(
      scaleVsOrbit.separationPx,
      `${label}: dimension-scale-hud and studio-touch-orbit-btn separation < ${minGapPx}px: ${JSON.stringify(scaleVsOrbit)}`
    ).toBeGreaterThanOrEqual(minGapPx);

    const orbitVsLegend = computeBoxSeparation(orbitBox!, legendBox!);
    expect(
      orbitVsLegend.intersectionArea,
      `${label}: studio-touch-orbit-btn overlapped viewport-legend: orbit=${JSON.stringify(orbitBox)}, legend=${JSON.stringify(legendBox)}, sep=${JSON.stringify(orbitVsLegend)}`
    ).toBe(0);
    expect(
      orbitVsLegend.separationPx,
      `${label}: studio-touch-orbit-btn and viewport-legend separation < ${minGapPx}px: ${JSON.stringify(orbitVsLegend)}`
    ).toBeGreaterThanOrEqual(minGapPx);
  }
}

async function assertMutuallyExclusiveCompactWorkspaces(
  page: Page,
  activeSection: 'reactor' | 'lab' | 'experiment',
  label: string
): Promise<void> {
  const visibility = await page.evaluate(() => {
    const isShown = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 1 && r.height > 1;
    };
    return {
      viewportArea: isShown('.viewport-area'),
      sidePanel: isShown('.side-panel'),
      experimentBand: isShown('#dynamic-experiment'),
    };
  });

  if (activeSection === 'reactor') {
    expect(visibility.viewportArea, `${label}: reactor viewport must be visible`).toBe(true);
    expect(visibility.sidePanel, `${label}: side-panel must be hidden in reactor section (no split layout)`).toBe(false);
    expect(visibility.experimentBand, `${label}: experiment-band must be hidden in reactor section`).toBe(false);
  } else if (activeSection === 'lab') {
    expect(visibility.viewportArea, `${label}: viewport-area must be hidden in lab section when 3D peek is off`).toBe(false);
    expect(visibility.sidePanel, `${label}: side-panel must be visible in lab section`).toBe(true);
    expect(visibility.experimentBand, `${label}: experiment-band must be hidden in lab section`).toBe(false);
  } else {
    expect(visibility.viewportArea, `${label}: viewport-area must be hidden in experiment section`).toBe(false);
    expect(visibility.sidePanel, `${label}: side-panel must be hidden in experiment section`).toBe(false);
    expect(visibility.experimentBand, `${label}: experiment-band must be visible in experiment section`).toBe(true);
  }
}

test.describe('Mobile & Tablet Full-Fledged Lab Ergonomics (@mobile @tablet @responsive)', () => {
  test('verifies full mobile/tablet layout parity, compact header, diagnostics chip, touch targets >= 44px, sticky KPI feedback, 3D orbit/scroll toggle, Showcase Ch3 zero-overlap, touch charts & screenshots @mobile @tablet @responsive', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const errors = attachErrorCollector(page);
    const vp = page.viewportSize() ?? { width: 390, height: 844 };
    const isTabletLandscape = vp.width >= 900;
    const isTabletPortrait = vp.width >= 700 && vp.width < 900;
    const isPhone = vp.width <= 640;

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await page.waitForSelector('canvas', { timeout: 25_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} initial EN`);

    // 0. Build + viewport diagnostics chip (#29)
    const diag = page.getByTestId('build-diagnostics-id');
    await expect(diag).toBeVisible();
    await expect(diag).toContainText('mfc-lab.roleplayingtech.com');
    await expect(diag).toContainText(`${vp.width}×${vp.height}`);
    await expect(diag).toHaveAttribute('data-layout-mode', isTabletLandscape ? 'split' : 'compact');

    // Capture initial 3D EN screenshot for every responsive project (#33)
    await assertScaleHudNonOverlap(page, `${testInfo.project.name} initial 3D EN`, {
      requireOrbitBtn: !isTabletLandscape,
      expectedLegendRx: /legend/i,
    });
    await maybeShot(page, '01-initial-3d-en.png');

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
      await expect(page.getByTestId('mobile-header-menu-btn')).toBeHidden();
      await assertMinTouchTargets(
        page,
        '.top-bar button, .workbench-tabs button',
        `${testInfo.project.name} header & tabs`
      );

      // Capture Analyze chart, Band 2 Experiment, and Polish screenshots on tablet-landscape
      await page.getByRole('tab', { name: 'Analyze' }).click();
      await expect(page.getByTestId('whole-cell-polarization-chart')).toBeVisible();
      await maybeShot(page, '03-analysis-charts-en.png');
      await page.getByTestId('jump-to-experiment-pill').click();
      await expect(page.locator('#dynamic-experiment')).toBeVisible();
      await maybeShot(page, '04-experiment-band2-en.png');
      await page.getByRole('button', { name: 'PL', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
      await page.evaluate(() => window.scrollTo(0, 0));
      await assertScaleHudNonOverlap(page, `${testInfo.project.name} initial 3D PL`, {
        requireOrbitBtn: false,
        expectedLegendRx: /legenda/i,
      });
      await maybeShot(page, '05-initial-3d-pl.png');
      expect(errors).toEqual([]);
      return;
    }

    // 2. Portrait Tablet (768×1024) & Mobile (390×844 / 360×740)
    if (isTabletPortrait) {
      await expect(page.locator('.badge-illustrative')).toBeVisible();
      await expect(page.getByTestId('jump-to-experiment-pill')).toBeVisible();
      await expect(page.getByTestId('mobile-header-menu-btn')).toBeHidden();
    }

    // Mutually exclusive compact workspace check on initial Reactor view (NO 2-column split!)
    await assertMutuallyExclusiveCompactWorkspaces(
      page,
      'reactor',
      `${testInfo.project.name} initial Reactor`
    );

    if (isPhone) {
      // #33 Compact single-row mobile <=640px header chrome (fixing 5-row ~276px regression)
      const topBarBox = await page.locator('header.top-bar').boundingBox();
      expect(topBarBox, 'header.top-bar bounding box missing').toBeTruthy();
      expect(
        topBarBox!.height,
        `${testInfo.project.name} mobile <=640px top-bar must stay compact single-row`
      ).toBeLessThanOrEqual(76);

      // Reactor canvas + primary Live KPIs (Voltage & Power) fit above the fold on 390×844 phones
      if (vp.height >= 800) {
        const powerKpiBox = await page.getByTestId('prediction-card-power').boundingBox();
        expect(powerKpiBox, 'prediction-card-power bounding box missing').toBeTruthy();
        expect(
          powerKpiBox!.y + powerKpiBox!.height,
          `Live KPIs pushed below the initial ${vp.height}px fold on ${testInfo.project.name}`
        ).toBeLessThanOrEqual(vp.height + 2);
      }

      // #33 Accessible mobile header menu: DOM & forward Tab order match visual layout,
      // >= 44px touch targets, and reliable focus return on Escape, topology, and mode selection
      const menuBtn = page.getByTestId('mobile-header-menu-btn');
      await expect(menuBtn).toBeVisible();
      await menuBtn.focus();
      await page.keyboard.press('Enter');
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('topology-air-cathode-mfc')).toBeVisible();
      await expect(page.getByTestId('mode-showcase-pill')).toBeVisible();
      await assertMinTouchTargets(
        page,
        '.top-bar button',
        `${testInfo.project.name} expanded mobile header menu`
      );

      // Verify forward Tab from Menu trigger visits revealed .mobile-menu-item controls in visual DOM order
      const tabbedControls: string[] = [];
      for (let step = 0; step < 9; step += 1) {
        await page.keyboard.press('Tab');
        const activeInfo = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el) return '';
          return (
            el.getAttribute('data-testid') ||
            el.id ||
            el.getAttribute('aria-label') ||
            el.textContent?.trim() ||
            ''
          );
        });
        tabbedControls.push(activeInfo);
      }
      expect(
        tabbedControls.indexOf('topology-air-cathode-mfc'),
        `#33 forward Tab from mobile Menu did not reach topology-air-cathode-mfc first: ${JSON.stringify(tabbedControls)}`
      ).toBe(0);
      expect(
        tabbedControls.indexOf('topology-dual-chamber-hcell'),
        `#33 forward Tab did not visit dual-chamber-hcell right after air-cathode: ${JSON.stringify(tabbedControls)}`
      ).toBe(1);
      expect(
        tabbedControls.indexOf('mode-explore-pill'),
        `#33 forward Tab did not reach mode controls after topology: ${JSON.stringify(tabbedControls)}`
      ).toBe(2);
      expect(
        tabbedControls.indexOf('mode-research-pill'),
        `#33 forward Tab did not visit mode-research-pill in order: ${JSON.stringify(tabbedControls)}`
      ).toBe(3);
      expect(
        tabbedControls.indexOf('mode-showcase-pill'),
        `#33 forward Tab did not visit mode-showcase-pill in order: ${JSON.stringify(tabbedControls)}`
      ).toBe(4);
      expect(
        tabbedControls.indexOf('mode-docs-pill'),
        `#33 forward Tab did not visit mode-docs-pill in order: ${JSON.stringify(tabbedControls)}`
      ).toBe(5);

      // Selecting topology inside open mobile menu closes it and restores focus to menu trigger
      await page.getByTestId('topology-dual-chamber-hcell').click();
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(menuBtn).toBeFocused();
      // Restore Air-Cathode topology and confirm focus returns again
      await menuBtn.click();
      await page.getByTestId('topology-air-cathode-mfc').click();
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(menuBtn).toBeFocused();

      // Selecting Explore/Research mode inside open mobile menu closes it and restores focus to menu trigger
      await menuBtn.click();
      await page.getByTestId('mode-explore-pill').click();
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(menuBtn).toBeFocused();
      await menuBtn.click();
      await page.getByTestId('mode-research-pill').click();
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(menuBtn).toBeFocused();
      // Return to Reactor section for subsequent tests
      await page.getByTestId('mobile-nav-reactor').click();

      // Escape closes open mobile menu and restores focus to menu trigger
      await menuBtn.click();
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Escape');
      await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(menuBtn).toBeFocused();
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

    // 3D Touch Orbit vs Page Scroll toggle & Legend toggle keep >= 44px touch targets
    const orbitToggle = page.getByTestId('mobile-3d-orbit-toggle');
    await expect(orbitToggle).toBeVisible();
    const orbitBefore = await orbitToggle.getAttribute('aria-pressed');
    await assertMinTouchTargets(
      page,
      '[data-testid="mobile-3d-orbit-toggle"], .legend-toggle',
      `${testInfo.project.name} 3D orbit & legend toggles`
    );
    await orbitToggle.click();
    await expect(orbitToggle).toHaveAttribute(
      'aria-pressed',
      orbitBefore === 'true' ? 'false' : 'true'
    );
    await orbitToggle.click();
    await expect(orbitToggle).toHaveAttribute('aria-pressed', orbitBefore ?? 'false');

    // Switch to Lab section: mutually exclusive workspace + sticky KPI bar stays visible while editing
    await page.getByTestId('mobile-nav-lab').click();
    await assertMutuallyExclusiveCompactWorkspaces(page, 'lab', `${testInfo.project.name} Lab`);
    const stickyKpi = page.getByTestId('mobile-sticky-kpi-bar');
    await expect(stickyKpi).toBeVisible();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} Lab section`);
    await assertMinTouchTargets(
      page,
      '.workbench-tabs button, [data-testid="mobile-peek-3d-btn"]',
      `${testInfo.project.name} Lab tabs & 3D peek`
    );
    await maybeShot(page, '02-controls-lab-en.png');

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

    // Full-fledged lab tabs (Analyze / Validate / Runs & A/B) accessible with zero overflow + touch tables
    await page.getByRole('tab', { name: 'Analyze' }).click();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} Lab tab Analyze`);
    await expect(page.getByTestId('whole-cell-polarization-chart')).toBeVisible();
    const polTable = page.getByTestId('polarization-data-table');
    await polTable.scrollIntoViewIfNeeded();
    await polTable.locator('summary').click();
    await expect(polTable).toHaveAttribute('open', '');
    await expect(polTable.locator('tbody tr').first()).toBeVisible();
    await maybeShot(page, '03-analysis-charts-en.png');

    for (const tabName of ['Validate', 'Runs & A/B'] as const) {
      await page.getByRole('tab', { name: tabName }).click();
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} Lab tab ${tabName}`);
    }
    await page.getByRole('tab', { name: 'Parameters' }).click();

    // Switch to Band 2 Experiment section: run seek, touch-select chart & open tabular fallback
    await page.getByTestId('mobile-nav-experiment').click();
    await assertMutuallyExclusiveCompactWorkspaces(
      page,
      'experiment',
      `${testInfo.project.name} Experiment`
    );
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
    await maybeShot(page, '04-experiment-band2-en.png');

    // State continuity check: R_ext edited to 600 Ω persists across Reactor/Experiment/Lab switches
    await page.getByTestId('mobile-nav-lab').click();
    await expect(page.getByTestId('r-ext-slider')).toHaveValue('600');

    // Showcase Ch 3 (Micro-EET) on mobile/portrait: ZERO collision between .sc-topbar & .sc-honesty-slot
    await page.getByTestId('mobile-nav-reactor').click();
    if (isPhone) {
      await page.getByTestId('mobile-header-menu-btn').click();
    }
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

    // Exit Showcase cleanly & verify Polish locale zero-overflow, unclipped labels & screenshots
    await page.getByTestId('showcase-exit-btn').click();
    await expect(page.locator('header.top-bar')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} PL Reactor`);
    await assertUnclippedVisibleLabels(
      page,
      '.mobile-workspace-nav button, .top-bar button',
      `${testInfo.project.name} PL Reactor nav`
    );
    await assertMinTouchTargets(
      page,
      '[data-testid="mobile-3d-orbit-toggle"], .legend-toggle',
      `${testInfo.project.name} PL 3D orbit & legend toggles`
    );
    await assertScaleHudNonOverlap(page, `${testInfo.project.name} PL Reactor 3D`, {
      requireOrbitBtn: true,
      expectedLegendRx: /legenda/i,
    });
    await maybeShot(page, '05-initial-3d-pl.png');

    await page.getByTestId('mobile-nav-lab').click();
    await assertNoHorizontalOverflow(page, `${testInfo.project.name} PL Lab`);
    await assertUnclippedVisibleLabels(
      page,
      '.workbench-tabs button',
      `${testInfo.project.name} PL Lab tabs`
    );
    await maybeShot(page, '06-controls-lab-pl.png');

    // Landscape orientation check & screenshot (#29, #33)
    const landscapeVp = { width: vp.height, height: vp.width };
    await page.getByTestId('mobile-nav-reactor').click();
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.setViewportSize(landscapeVp);
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(
      page,
      `${testInfo.project.name} landscape ${landscapeVp.width}×${landscapeVp.height}`
    );
    await assertScaleHudNonOverlap(
      page,
      `${testInfo.project.name} landscape ${landscapeVp.width}×${landscapeVp.height} 3D EN`,
      { requireOrbitBtn: landscapeVp.width <= 899, expectedLegendRx: /legend/i }
    );
    await maybeShot(page, '07-landscape-3d-en.png');
    await page.setViewportSize(vp);

    expect(errors, `Errors in ${testInfo.project.name}: ${errors.join(' | ')}`).toEqual([]);
  });

  test('verifies Issue #29 portrait phone width matrix (320, 360, 390, 412, 430 CSS px + landscape 844×390) with 2D fallback, mutually exclusive workspaces, zero overflow, unclipped PL labels & state continuity @mobile @responsive', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const errors = attachErrorCollector(page);
    await disableWebGL(page);

    const nativeVp = page.viewportSize() ?? { width: 390, height: 844 };
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('header.top-bar', { timeout: 25_000 });
    await expect(page.locator('.fallback-2d-svg')).toBeVisible();

    // Native split-layout tablet landscape check (1024x768) without repeating the phone matrix 4x
    if (nativeVp.width >= 900) {
      await page.getByRole('button', { name: 'EN', exact: true }).click();
      await page.getByTestId('r-ext-slider').fill('520');
      const diag = page.getByTestId('build-diagnostics-id');
      await expect(diag).toContainText(`${nativeVp.width}×${nativeVp.height}`);
      await expect(diag).toHaveAttribute('data-layout-mode', 'split');
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} 2D EN split`);

      await page.getByRole('button', { name: 'PL', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
      await expect(page.getByTestId('r-ext-slider')).toHaveValue('520');
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} 2D PL split`);
      await assertUnclippedVisibleLabels(
        page,
        '.workbench-tabs button',
        `${testInfo.project.name} 2D PL split tabs`
      );
      expect(errors, `Errors in 2D split layout (${testInfo.project.name}): ${errors.join(' | ')}`).toEqual([]);
      return;
    }

    // Edit R_ext once so we verify state continuity across every viewport resize and tab switch
    await expect(page.getByTestId('mobile-nav-lab')).toBeVisible();
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.getByTestId('mobile-nav-lab').click();
    await page.getByTestId('r-ext-slider').fill('520');
    await page.getByTestId('mobile-nav-reactor').click();

    // Run full #29 6-viewport phone width matrix in `mobile-portrait`; verify native viewport cleanly in other compact projects
    const viewports: ReadonlyArray<{
      readonly label: string;
      readonly width: number;
      readonly height: number;
      readonly isPhonePortrait: boolean;
      readonly shotName?: string;
    }> =
      testInfo.project.name === 'mobile-portrait'
        ? [
            { label: 'portrait-320x568', width: 320, height: 568, isPhonePortrait: true, shotName: '08-matrix-320x568-2d-pl.png' },
            { label: 'portrait-360x740', width: 360, height: 740, isPhonePortrait: true },
            { label: 'portrait-390x844', width: 390, height: 844, isPhonePortrait: true },
            { label: 'portrait-412x915', width: 412, height: 915, isPhonePortrait: true },
            { label: 'portrait-430x932', width: 430, height: 932, isPhonePortrait: true, shotName: '09-matrix-430x932-2d-pl.png' },
            { label: 'landscape-844x390', width: 844, height: 390, isPhonePortrait: false, shotName: '10-matrix-844x390-2d-pl.png' },
          ]
        : [
            {
              label: `native-${nativeVp.width}x${nativeVp.height}`,
              width: nativeVp.width,
              height: nativeVp.height,
              isPhonePortrait: nativeVp.width <= 640,
            },
          ];

    for (const vpSpec of viewports) {
      await page.setViewportSize({ width: vpSpec.width, height: vpSpec.height });
      await page.waitForTimeout(100);

      // Diagnostics chip updates live with exact W×H and compact mode
      const diag = page.getByTestId('build-diagnostics-id');
      await expect(diag).toContainText(`${vpSpec.width}×${vpSpec.height}`);
      await expect(diag).toHaveAttribute('data-layout-mode', 'compact');

      // Compact header check for <= 640px portrait phones
      if (vpSpec.isPhonePortrait) {
        const topBox = await page.locator('header.top-bar').boundingBox();
        expect(topBox, `${vpSpec.label}: header bounding box missing`).toBeTruthy();
        expect(topBox!.height, `${vpSpec.label}: compact header exceeded 76px`).toBeLessThanOrEqual(76);
      }

      // Mutually exclusive visible workspaces (NEVER crushed 2-col split on portrait phone!)
      await page.getByTestId('mobile-nav-reactor').click();
      await assertMutuallyExclusiveCompactWorkspaces(page, 'reactor', `${testInfo.project.name} ${vpSpec.label}`);
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} ${vpSpec.label} Reactor`);
      await assertMinTouchTargets(
        page,
        '.mobile-workspace-nav button, .top-bar button',
        `${testInfo.project.name} ${vpSpec.label} header/nav`
      );

      // Verify Polish locale labels remain unclipped & overflow-free
      await page.getByRole('button', { name: 'PL', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} ${vpSpec.label} PL Reactor`);
      await assertUnclippedVisibleLabels(
        page,
        '.mobile-workspace-nav button, .top-bar button',
        `${testInfo.project.name} ${vpSpec.label} PL nav`
      );
      if (vpSpec.shotName) {
        await maybeShot(page, vpSpec.shotName);
      }

      await page.getByTestId('mobile-nav-lab').click();
      await assertMutuallyExclusiveCompactWorkspaces(page, 'lab', `${testInfo.project.name} ${vpSpec.label}`);
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} ${vpSpec.label} PL Lab`);
      await assertUnclippedVisibleLabels(
        page,
        '.workbench-tabs button',
        `${testInfo.project.name} ${vpSpec.label} PL Lab tabs`
      );
      await expect(page.getByTestId('r-ext-slider')).toHaveValue('520');

      await page.getByTestId('mobile-nav-experiment').click();
      await assertMutuallyExclusiveCompactWorkspaces(page, 'experiment', `${testInfo.project.name} ${vpSpec.label}`);
      await assertNoHorizontalOverflow(page, `${testInfo.project.name} ${vpSpec.label} PL Experiment`);
      await page.getByTestId('mobile-nav-reactor').click();
    }

    expect(errors, `Errors in width matrix (${testInfo.project.name}): ${errors.join(' | ')}`).toEqual([]);
  });
});
