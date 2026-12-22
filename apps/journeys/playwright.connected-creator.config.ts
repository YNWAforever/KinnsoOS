import { defineConfig, devices } from '@playwright/test';
import { connectedCreatorJourneyProfiles, creatorJourneyOrigin } from './tests/e2e/helpers/connected-journey';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/creator-completion-connected.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  outputDir: './.local-private/connected-creator',
  projects: [{ name: 'connected-creator', use: { ...devices['Desktop Chrome'] } }],
  use: {
    baseURL: creatorJourneyOrigin,
    timezoneId: 'Asia/Singapore',
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block',
  },
  webServer: Object.entries(connectedCreatorJourneyProfiles).map(([profile, origin]) => ({
    command: 'node scripts/start-connected-local.mjs',
    url: origin + '/api/health',
    env: { KINNSO_CONNECTED_JOURNEY_SERVER: profile },
    stdout: 'ignore' as const,
    stderr: 'ignore' as const,
    reuseExistingServer: false,
    timeout: 120_000,
  })),
});
