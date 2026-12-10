import { defineConfig, devices } from '@playwright/test';

/**
 * `channel: 'chrome'` reuses a locally installed Google Chrome, so no browser
 * download is needed on a developer machine. CI installs Playwright's own
 * Chromium and sets PW_CHANNEL=none.
 */
const channel = process.env.PW_CHANNEL === 'none' ? undefined : (process.env.PW_CHANNEL ?? 'chrome');

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    // requests to this origin are served from dist/ by tests/e2e/fixtures.ts
    baseURL: 'http://streetlearn.local',
    channel,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'browser', use: { ...devices['Desktop Chrome'], channel } }],
});
