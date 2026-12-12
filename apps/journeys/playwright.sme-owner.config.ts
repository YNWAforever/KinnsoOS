import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'sme-owner.spec.ts',
  workers: 1,
  reporter: 'list',
  use: {browserName: 'chromium', channel: process.env.KINNSO_SME_FIXTURE_BROWSER},
});
