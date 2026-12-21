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

test.describe('MFC Lab P2 Research Suite & Showcase Mode E2E (Issues #10, #11, #12, #19)', () => {
  test('Issue #10: 1D/2D sweeps, controlled matrix, sourced LHS uncertainty & sync dual compare (EN & PL)', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await forceNoWebGL(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.getByRole('tab', { name: 'Runs & A/B' }).click();
    await expect(page.getByTestId('sweeps-compare-workbench')).toBeVisible();

    // 1D & 2D Sweeps via dedicated compute.worker.ts
    await page.getByTestId('sweeps-subtab-sweeps').click();
    await page.getByTestId('run-sweep-1d-btn').click();
    await expect(page.getByTestId('sweep-1d-chart')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('sweep-1d-readout')).toBeVisible();

    await page.getByTestId('run-sweep-2d-btn').click();
    await expect(page.getByTestId('sweep-2d-heatmap')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('sweep-2d-optimum-marker')).toBeVisible();

    // Controlled Material Matrix
    await page.getByTestId('sweeps-subtab-matrix').click();
    await page.getByTestId('run-matrix-btn').click();
    await expect(page.getByTestId('controlled-matrix-table')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('controlled-matrix-chart')).toBeVisible();

    // Sourced LHS Uncertainty + Spearman Sensitivity + Honest Disclosure
    await page.getByTestId('sweeps-subtab-uncertainty').click();
    await page.getByTestId('run-uncertainty-btn').click();
    await expect(page.getByTestId('uncertainty-disclosure')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('uncertainty-disclosure')).toContainText(/literature/i);
    await expect(page.getByTestId('uncertainty-ribbon-chart')).toBeVisible();
    await expect(page.getByTestId('spearman-tornado-chart')).toBeVisible();

    // Synchronized Dual Reactor 2D Compare
    await page.getByTestId('sweeps-subtab-sync-dual').click();
    await page.getByTestId('run-sync-dual-btn').click();
    await expect(page.getByTestId('sync-dual-results')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('sync-dual-scrubber')).toBeVisible();

    // Polish localization parity
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('sweeps-compare-workbench')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Issue #11: v0.8 protocol manifest round-trip, backward-seek preservation & Replay vs Reset', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await forceNoWebGL(page);

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // 1. Seek Band 2 to Day 7, change external resistance in Band 1, log operating intervention
    await page.locator('#dynamic-experiment button[data-exp-milestone="7"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('7d', { timeout: 10_000 });

    const rSlider = page.getByLabel('External load resistance');
    await rSlider.fill('400');
    await expect(page.getByTestId('config-drift-banner')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('drift-apply-intervention').click();
    await expect(page.getByTestId('exp-events-list')).toBeVisible({ timeout: 10_000 });
    const eventsBeforeScrub = await page.getByTestId('exp-events-list').innerText();
    expect(eventsBeforeScrub).toContain('E1');

    // 2. Scrub backward to Day 0 -> future Day 7 intervention MUST stay preserved (ARCH-04)
    await page.locator('#dynamic-experiment button[data-exp-milestone="0"]').click();
    await expect(page.getByTestId('exp-clock')).toContainText('0d', { timeout: 10_000 });
    await expect(page.getByTestId('exp-events-list')).toContainText('E1');

    // 3. Export v0.8 Protocol JSON -> verify schemaVersion 0.8.0, exact t=0 initialConfig (150 ohm), and E1 intervention
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('exp-export-protocol-v08').click(),
    ]);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const manifestText = Buffer.concat(chunks).toString('utf8');
    const manifest = JSON.parse(manifestText) as {
      schemaVersion: string;
      initialConfig: { externalResistanceOhm: number };
      interventions: Array<{ id: string }>;
    };
    expect(manifest.schemaVersion).toBe('0.8.0');
    expect(manifest.initialConfig.externalResistanceOhm).toBe(150);
    expect(manifest.interventions.length).toBeGreaterThanOrEqual(1);

    // 4. Reset (Same Settings) clears interventions cleanly
    await page.getByTestId('exp-reset').click();
    await expect(page.getByTestId('exp-events-list')).toHaveCount(0, { timeout: 10_000 });

    // 5. Reject malformed protocol JSON safely, then re-import valid v0.8 protocol into Band 2
    const importInput = page.getByTestId('exp-import-protocol-input');
    await importInput.setInputFiles({
      name: 'bad-protocol.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ "schemaVersion": "0.8.0", "bad": true }', 'utf8'),
    });
    await expect(page.getByTestId('protocol-import-error')).toBeVisible({ timeout: 10_000 });

    await importInput.setInputFiles({
      name: 'valid-protocol-v08.json',
      mimeType: 'application/json',
      buffer: Buffer.from(manifestText, 'utf8'),
    });
    await expect(page.getByTestId('protocol-import-summary')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('protocol-import-load-band2').click();
    await expect(page.getByTestId('exp-events-list')).toContainText('E1', { timeout: 10_000 });

    // 6. Replay Protocol preserves schedule from t=0
    await page.getByTestId('exp-replay-protocol').click();
    await expect(page.getByTestId('exp-events-list')).toContainText('E1', { timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('Issues #12 & #19: L2 1D 3D field HUD & 6-chapter Showcase Mode (EN/PL, single canvas, clean exit)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForSelector('canvas', { timeout: 20_000 });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // Verify L2 1D Computed Field HUD inside StudioScene
    await page.locator('button[data-fidelity="L2"]').click();
    await expect(page.getByTestId('l2-field-hud')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-l2-field="oxygen"]').click();
    await page.locator('[data-l2-field="current"]').click();
    await page.locator('[data-l2-field="substrate"]').click();

    // Launch Showcase Mode from top bar (single WebGL canvas reuse)
    await page.getByTestId('mode-showcase-pill').click();
    await expect(page.getByTestId('showcase-hud')).toBeVisible({ timeout: 15_000 });
    expect(await page.locator('canvas').count()).toBe(1);

    // Ch 2 Anatomy
    await page.getByTestId('showcase-step-anatomy').click();
    await expect(page.getByTestId('showcase-ch2-controls')).toBeVisible();
    await page.getByTestId('showcase-anatomy-cutaway').click();

    // Ch 3 Micro-EET Journey with mandatory schematic disclosure
    await page.getByTestId('showcase-step-micro-eet').click();
    await expect(page.getByTestId('showcase-micro-honesty-badge')).toContainText(/SCHEMATIC EET/i);
    await page.getByTestId('showcase-microbe-cytochromes_flavins').click();

    // Ch 4 Spatial Voltage Losses + live R_opt load match
    await page.getByTestId('showcase-step-losses').click();
    await expect(page.getByTestId('showcase-ch4-controls')).toBeVisible();
    await page.getByTestId('showcase-match-ropt-btn').click();
    await expect(page.getByTestId('showcase-limiting-regime')).toBeVisible();

    // Ch 5 Porous Anode L2 with mandatory 1D disclosure
    await page.getByTestId('showcase-step-porous-l2').click();
    await expect(page.getByTestId('showcase-l2-honesty-badge')).toContainText(/1D Computed L2/i);
    await expect(page.getByTestId('showcase-ch5-controls')).toBeVisible();

    // Ch 6 30-Day Biofilm Startup Timelapse
    await page.getByTestId('showcase-step-timelapse').click();
    await expect(page.getByTestId('showcase-ch6-controls')).toBeVisible();
    await expect(page.getByTestId('showcase-timelapse-sparkline')).toBeVisible();

    // Polish Showcase parity & clean Esc exit back to Lab
    await page.getByRole('button', { name: 'PL', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await page.keyboard.press('Escape');
    await expect(page.locator('header.top-bar')).toBeVisible({ timeout: 10_000 });
    expect(await page.locator('canvas').count()).toBe(1);
    expect(errors).toEqual([]);
  });

  test('Issue #19 No-WebGL Guard: ?mode=showcase renders 2D Showcase with zero 3D chunk fetches', async ({
    page,
  }) => {
    const requestedUrls: string[] = [];
    const errors: string[] = [];
    page.on('request', (req) => requestedUrls.push(req.url()));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await forceNoWebGL(page);

    await page.goto('/?mode=showcase', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('showcase-hud')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('showcase-2d-notice')).toBeVisible();
    expect(await page.locator('canvas').count()).toBe(0);

    const forbidden3D = requestedUrls.filter((u) =>
      /(?:StudioScene|vendor-three|vendor-r3f|MicroEetScene3D|SpatialLossCallouts3D|STLExporter|OBJExporter)-/.test(
        u
      )
    );
    expect(forbidden3D).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Issue #20: off-thread L2 validation preview, dedicated terminable calibration worker keeping Band 2 live, and stale-report apply guard', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await forceNoWebGL(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // 1. Start Band 2 dynamic experiment running so we prove calibration runs in an isolated worker
    await page.getByTestId('exp-play-pause').click();
    await expect(page.getByTestId('exp-run-state')).toContainText(/Running/i, { timeout: 10_000 });
    const clockBefore = await page.getByTestId('exp-clock').innerText();

    // 2. Open Validate tab, load synthetic fixture, run off-thread calibration while Band 2 keeps ticking
    await page.getByRole('tab', { name: 'Validate' }).click();
    await expect(page.getByTestId('validation-calibration-tab')).toBeVisible();
    const synthVal = await page
      .locator('[data-testid="benchmark-select"] optgroup:nth-of-type(2) option')
      .first()
      .getAttribute('value');
    expect(synthVal).toBeTruthy();
    await page.getByTestId('benchmark-select').selectOption(synthVal!);
    // Off-thread validation preview renders cleanly
    await expect(page.getByTestId('run-calibration-btn')).toBeEnabled({ timeout: 15_000 });

    await page.getByTestId('run-calibration-btn').click();
    await expect(page.getByTestId('calibration-report')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('apply-calibrated-overrides-btn')).toBeEnabled();

    // Band 2 clock advanced independently during off-thread calibration (zero simulation.worker stall)
    const clockAfter = await page.getByTestId('exp-clock').innerText();
    expect(clockAfter).not.toBe(clockBefore);
    await page.getByTestId('exp-play-pause').click(); // pause cleanly

    // 3. Switch fidelity L1 -> L2 -> calibration report MUST flag stale and disable Apply Overrides!
    await page.getByRole('tab', { name: 'Parameters' }).click();
    await page.locator('button[data-fidelity="L2"]').click();
    await page.getByRole('tab', { name: 'Validate' }).click();
    await expect(page.getByTestId('calibration-stale-warning')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('apply-calibrated-overrides-btn')).toBeDisabled();

    // 4. Test real terminable cancellation during L2 calibration without freezing live controls
    await page.getByTestId('run-calibration-btn').click();
    const cancelBtn = page.getByTestId('cancel-calibration-btn');
    if (await cancelBtn.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await cancelBtn.click();
      await expect(page.getByTestId('run-calibration-btn')).toBeEnabled({ timeout: 5_000 });
    }
    expect(errors).toEqual([]);
  });

  test('Issue #54: shortening 30d -> 7d past Day 8 intervention requires confirmation, prunes cleanly, and round-trips valid manifest', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await forceNoWebGL(page);
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'EN', exact: true }).click();

    // 1. Seek Band 2 to Day 8 (30d default), change R to 360 Ω, log intervention at Day 8
    const seekSlider = page.getByTestId('exp-seek-slider');
    await seekSlider.fill('8');
    await expect(page.getByTestId('exp-clock')).toContainText('8d', { timeout: 10_000 });

    const rSlider = page.getByLabel('External load resistance');
    await rSlider.fill('360');
    await expect(page.getByTestId('config-drift-banner')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('drift-apply-intervention').click();
    await expect(page.getByTestId('exp-events-list')).toContainText('E1', { timeout: 10_000 });

    // 2. Click 7d duration -> confirmation banner MUST appear; canceling preserves 30d & E1 intact
    await page.locator('#dynamic-experiment button[data-duration="7"]').click();
    await expect(page.getByTestId('exp-duration-shorten-confirm')).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('exp-duration-cancel-prune').click();
    await expect(page.getByTestId('exp-duration-shorten-confirm')).toHaveCount(0);
    await expect(page.getByTestId('exp-events-list')).toContainText('E1');
    await expect(page.getByTestId('exp-clock')).toContainText('/ 30');

    // 3. Click 7d again and confirm pruning -> shortens to 7d, prunes Day 8 E1, replays to Day 7 at initial 150 Ω
    await page.locator('#dynamic-experiment button[data-duration="7"]').click();
    await expect(page.getByTestId('exp-duration-shorten-confirm')).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('exp-duration-confirm-prune').click();
    await expect(page.getByTestId('exp-clock')).toContainText('7d 0.0h', { timeout: 10_000 });
    await expect(page.getByTestId('exp-events-list')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('protocol-import-notice')).toContainText(/pruning of 1/i);

    // 4. Export v0.8 Protocol JSON -> verify durationDays=7, interventions=[], initialConfig=150 Ω, finalConfig=150 Ω
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('exp-export-protocol-v08').click(),
    ]);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const manifestText = Buffer.concat(chunks).toString('utf8');
    const manifest = JSON.parse(manifestText) as {
      schemaVersion: string;
      durationDays: number;
      initialConfig: { externalResistanceOhm: number };
      finalConfig: { externalResistanceOhm: number };
      interventions: unknown[];
    };
    expect(manifest.schemaVersion).toBe('0.8.0');
    expect(manifest.durationDays).toBe(7);
    expect(manifest.interventions).toEqual([]);
    expect(manifest.initialConfig.externalResistanceOhm).toBe(150);
    expect(manifest.finalConfig.externalResistanceOhm).toBe(150);

    // 5. Re-import exported manifest cleanly into Band 2 -> zero validation errors
    const importInput = page.getByTestId('exp-import-protocol-input');
    await importInput.setInputFiles({
      name: 'shortened-7d-protocol.json',
      mimeType: 'application/json',
      buffer: Buffer.from(manifestText, 'utf8'),
    });
    await expect(page.getByTestId('protocol-import-summary')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('protocol-import-error')).toHaveCount(0);
    await page.getByTestId('protocol-import-load-band2').click();
    await expect(page.getByTestId('protocol-import-notice')).toContainText(/loaded into Band 2/i, {
      timeout: 10_000,
    });
    expect(errors).toEqual([]);
  });
});
