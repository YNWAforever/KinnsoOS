import { defineConfig } from '@playwright/test';
import path from 'node:path';

if (!process.env.WALK_REHEARSAL_DIR) throw Error('Start with node apps/journeys/scripts/walk-rehearsal.mjs');
const hosted = process.env.WALK_HOSTED === '1';
const journeys = hosted ? process.env.WALK_JOURNEYS_ORIGIN! : 'http://127.0.0.1:3495';
export default defineConfig({
  testDir: './tests/e2e', testMatch: 'two-market-walk.connected.spec.ts', workers: 1, retries: 0,
  timeout: 1_200_000, expect: { timeout: 30_000 }, reporter: 'line',
  outputDir: path.join(process.env.WALK_REHEARSAL_DIR, 'playwright'),
  use: { baseURL: journeys, storageState: hosted ? JSON.parse(process.env.WALK_PREVIEW_STORAGE!) : undefined, actionTimeout: 30_000, navigationTimeout: 90_000,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } },
  webServer: hosted ? undefined : [
    { command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3495', url: journeys + '/sw.js' },
    { command: 'node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3001', cwd: '../web', url: 'http://localhost:3001/robots.txt' },
  ].map(server => ({ ...server, timeout: 150_000, reuseExistingServer: false })),
});
