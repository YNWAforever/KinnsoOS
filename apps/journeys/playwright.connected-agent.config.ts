import { defineConfig, devices } from '@playwright/test';
import { connectedJourneyProfiles } from './tests/e2e/helpers/connected-journey';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/agent-traveller-connected.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  reporter: 'list',
  outputDir: './.local-private/connected-agent',
  projects: [{ name: 'connected-agent', use: { ...devices['Desktop Chrome'] } }],
  use: {
    baseURL: connectedJourneyProfiles.matching,
    timezoneId: 'Asia/Singapore',
    trace: 'off', video: 'off', screenshot: 'off', serviceWorkers: 'block',
  },
  webServer: Object.entries(connectedJourneyProfiles).map(([profile, origin]) => ({
    command: 'node scripts/start-connected-local.mjs',
    url: origin + '/api/health',
    env: { KINNSO_CONNECTED_JOURNEY_SERVER: profile },
    stdout: 'ignore' as const,
    stderr: 'ignore' as const,
    reuseExistingServer: false,
    timeout: 120_000,
  })),
});
