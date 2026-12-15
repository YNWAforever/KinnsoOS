import {defineConfig} from '@playwright/test';

// Real Next routing with every backend capability disabled. No shared target.
export default defineConfig({
 testDir:'./tests/e2e',testMatch:['home-redesign.spec.ts','localized-public-entries.spec.ts','public-guide-localization.spec.ts','u20-public-entry.spec.ts','u25-public-accessibility.spec.ts','trial-navigation.spec.ts','trip-intent-loop.spec.ts'],workers:1,retries:0,
 reporter:[['list'],['json',{outputFile:'evidence/public-entry-browser/results.json'}]],outputDir:'evidence/public-entry-browser',
 use:{baseURL:'http://127.0.0.1:3496',browserName:'chromium'},
 webServer:{command:'npm run dev -- --webpack --port 3496',url:'http://127.0.0.1:3496/en/workspace',reuseExistingServer:false,timeout:120_000,
  env:{KINNSO_SUPABASE_URL:'',KINNSO_APPROVED_SUPABASE_ORIGIN:'',KINNSO_LEGACY_AUTH_ORIGIN:'',KINNSO_SUPABASE_PUBLISHABLE_KEY:'',KINNSO_ENABLED_CAPABILITIES:'',KINNSO_SYNTHETIC_RUN:'true'}},
});
