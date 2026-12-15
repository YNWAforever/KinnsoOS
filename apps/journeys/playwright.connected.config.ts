import { defineConfig, devices } from '@playwright/test';
const attestedPilot=process.env.KINNSO_TASK10A_ATTESTED==='1';
const travellerRehearsal=process.env.KINNSO_TRAVELLER_PILOT_E2E==='1';
if(attestedPilot&&travellerRehearsal)throw Error('Select one connected pilot profile');
const travellerServerEnv=travellerRehearsal?{
 KINNSO_TRAVELLER_PILOT_E2E:'1',
 KINNSO_TRIP_INTENT_LOOP_ENABLED:'true',KINNSO_TRIP_GUIDE_MATCHING_ENABLED:'true',
 KINNSO_JOURNEY_FLOW_ENABLED:'false',
 KINNSO_ENABLED_CAPABILITIES:'trips,bookmarks,creator,merchant,ops,pilot,notifications,agent,telemetry'
}:undefined;
const sharedTests=['**/content-first-wave.spec.ts','**/demo-language-navigation.spec.ts','**/device-draft-navigation.spec.ts','**/auth-entry.spec.ts','**/account-recovery.spec.ts','**/creator-workspace.spec.ts','**/creator-draft-navigation.spec.ts','**/pr115-review-ui.spec.ts','**/u0*.spec.ts','**/u1*.spec.ts','**/seo-migration.spec.ts','**/public-creator.spec.ts','**/public-article.spec.ts','**/agent-workspace.spec.ts','**/inbox-support-workspace.spec.ts','**/ssr-private-trip-heading.spec.ts','**/u20-operational-analytics-connected.spec.ts','**/u20-operational-apis.spec.ts','**/u20-single-origin-legacy.spec.ts','**/u22-workflow-continuation.spec.ts','**/u23-share-receipt-recovery.spec.ts',...(attestedPilot?['**/u26-pilot-control-room.spec.ts','**/u26-pilot-security.spec.ts','**/u25-public-accessibility.spec.ts']:[])];
export default defineConfig({testDir:'./tests/e2e',testMatch:travellerRehearsal?['**/traveller-pilot-connected.spec.ts']:sharedTests,fullyParallel:false,workers:1,retries:0,timeout:30000,
 outputDir:travellerRehearsal?'./evidence/traveller-pilot-connected':'./evidence/connected-browser',reporter:[['list']],use:{baseURL:'http://127.0.0.1:3495',trace:'off'},
 projects:[{name:'chromium',use:{...devices['Desktop Chrome']}}],
 webServer:{command:'node scripts/start-connected-local.mjs',url:'http://127.0.0.1:3495/en',...(travellerServerEnv?{env:travellerServerEnv}:{}),reuseExistingServer:!attestedPilot&&!travellerRehearsal&&process.env.KINNSO_REUSE_CONNECTED_SERVER==='1',timeout:120000}});
