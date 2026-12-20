import { defineConfig, devices } from '@playwright/test';
import { journeyOrigins } from './tests/e2e/helpers/connected-journey';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/connected-journey.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: 'list',
  outputDir: './.local-private/connected-journey',
  projects: [{ name: 'connected-journey', use: { ...devices['Desktop Chrome'] } }],
  use: {
    baseURL: journeyOrigins.matching,
    timezoneId: 'Asia/Singapore',
    trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block',
  },
  webServer: Object.entries(journeyOrigins).map(([profile, origin]) => ({
    command: 'node scripts/start-connected-local.mjs',
    url: origin + '/api/health',
    env: { KINNSO_CONNECTED_JOURNEY_SERVER: profile },
    stdout: 'ignore' as const,
    stderr: 'ignore' as const,
    reuseExistingServer: false,
    timeout: 120_000,
  })),
});
