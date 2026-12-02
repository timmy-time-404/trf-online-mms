import { defineConfig } from '@playwright/test';

/**
 * Browser tests against a running stack: `vite` + API locally, or the CI container
 * stack behind the gateway. E2E_BASE_URL picks the target; E2E_ACCOUNTS points at the
 * credentials file the dummy seed wrote.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  // One flow drives one TRF through every role; steps must run in order.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
