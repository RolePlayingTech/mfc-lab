import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';

const parsedPort = Number(process.env.PLAYWRIGHT_PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 4173;
const parsedWorkers = Number(process.env.PLAYWRIGHT_WORKERS);
const workers = Number.isInteger(parsedWorkers) && parsedWorkers > 0 ? parsedWorkers : 1;
const baseURL = `http://127.0.0.1:${port}`;

// Chromium-only WebGL/SwiftShader flags MUST stay scoped to Chromium projects
// (never global `use`) so Firefox and WebKit projects launch cleanly without flag errors.
const CHROMIUM_WEBGL_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-webgl',
  '--ignore-gpu-blocklist',
];

const cliArgs = process.argv.slice(2);
const explicitProjectRequested = cliArgs.some(
  (arg) => arg === '--project' || arg.startsWith('--project=')
);
const explicitSpecFilePassed = cliArgs.some((arg) => /\.spec\.[cm]?[jt]s(?::\d+)?$/.test(arg));

// When a user invokes `--project=mobile-portrait tests/e2e/separator.spec.ts` or sets
// `PLAYWRIGHT_ALL_SPECS=1`, allow running the explicitly chosen spec(s) on that project
// without project-level grep filtering; otherwise scope mobile/tablet projects to
// mobile/tablet/responsive specs or `@mobile` / `@tablet` / `@responsive` tagged tests
// so default `npx playwright test` stays fast and never multiplies 20 desktop specs × 6 projects.
const runAllSpecsInProject =
  process.env.PLAYWRIGHT_ALL_SPECS === '1' || (explicitProjectRequested && explicitSpecFilePassed);

// Optional cross-browser projects (`firefox`, `webkit`) are registered whenever `--project`
// is explicitly specified or `PLAYWRIGHT_XBROWSER=1` is set, keeping bare `npx playwright test`
// runnable on Chromium-only hosts while making `--project=firefox` / `--project=webkit` first-class.
const includeXBrowser = process.env.PLAYWRIGHT_XBROWSER === '1' || explicitProjectRequested;

const DESKTOP_IGNORE = /(?:^|[\\/])[^\\/]*(?:mobile|tablet)[^\\/]*\.spec\.ts/;
const MOBILE_PORTRAIT_SUITE_GREP =
  /(?:^|[\\/\s])[^\\/\s]*(?:mobile|responsive)[^\\/\s]*\.spec\.ts|@mobile\b|@responsive\b|on mobile 390×844/;
const MOBILE_COMPACT_SUITE_GREP =
  /(?:^|[\\/\s])[^\\/\s]*(?:mobile|responsive)[^\\/\s]*\.spec\.ts|@mobile(?:-compact)?\b|@responsive\b/;
const TABLET_SUITE_GREP =
  /(?:^|[\\/\s])[^\\/\s]*(?:tablet|responsive)[^\\/\s]*\.spec\.ts|@tablet\b|@responsive\b/;

const projects: NonNullable<PlaywrightTestConfig['projects']> = [
  {
    name: 'desktop-chromium',
    testMatch: /.*\.spec\.ts/,
    testIgnore: DESKTOP_IGNORE,
    use: {
      browserName: 'chromium',
      viewport: { width: 1440, height: 900 },
      launchOptions: { args: CHROMIUM_WEBGL_ARGS },
    },
  },
  {
    name: 'tablet-landscape',
    testMatch: /.*\.spec\.ts/,
    ...(runAllSpecsInProject ? {} : { grep: TABLET_SUITE_GREP }),
    use: {
      browserName: 'chromium',
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      isMobile: false,
      launchOptions: { args: CHROMIUM_WEBGL_ARGS },
    },
  },
  {
    name: 'tablet-portrait',
    testMatch: /.*\.spec\.ts/,
    ...(runAllSpecsInProject ? {} : { grep: TABLET_SUITE_GREP }),
    use: {
      browserName: 'chromium',
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
      isMobile: false,
      launchOptions: { args: CHROMIUM_WEBGL_ARGS },
    },
  },
  {
    name: 'mobile-portrait',
    testMatch: /.*\.spec\.ts/,
    ...(runAllSpecsInProject ? {} : { grep: MOBILE_PORTRAIT_SUITE_GREP }),
    use: {
      browserName: 'chromium',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      launchOptions: { args: CHROMIUM_WEBGL_ARGS },
    },
  },
  {
    name: 'mobile-compact',
    testMatch: /.*\.spec\.ts/,
    ...(runAllSpecsInProject ? {} : { grep: MOBILE_COMPACT_SUITE_GREP }),
    use: {
      browserName: 'chromium',
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
      launchOptions: { args: CHROMIUM_WEBGL_ARGS },
    },
  },
  ...(includeXBrowser
    ? [
        {
          name: 'firefox',
          testMatch: /.*\.spec\.ts/,
          testIgnore: DESKTOP_IGNORE,
          use: {
            browserName: 'firefox' as const,
            viewport: { width: 1440, height: 900 },
          },
        },
        {
          name: 'webkit',
          testMatch: /.*\.spec\.ts/,
          testIgnore: DESKTOP_IGNORE,
          use: {
            browserName: 'webkit' as const,
            viewport: { width: 1440, height: 900 },
          },
        },
      ]
    : []),
];

export default defineConfig({
  testDir: './tests/e2e',
  workers,
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
  },
  projects,
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.PLAYWRIGHT_PORT,
    timeout: 30_000,
  },
});
