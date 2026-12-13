import { defineConfig } from '@playwright/test';

const parsedPort = Number(process.env.PLAYWRIGHT_PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 4173;
const parsedWorkers = Number(process.env.PLAYWRIGHT_WORKERS);
const workers = Number.isInteger(parsedWorkers) && parsedWorkers > 0 ? parsedWorkers : 1;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  workers,
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: `npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.PLAYWRIGHT_PORT,
    timeout: 30_000,
  },
});
