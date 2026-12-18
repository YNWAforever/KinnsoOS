import { defineConfig, devices } from '@playwright/test';
import { draftPilotInterestNotice, renewedDraftPilotInterestNotice } from './lib/pilot-interest/notice.ts';
const interestAcceptance = process.env.KINNSO_PILOT_INTEREST_E2E === '1';
const attestedPilot=process.env.KINNSO_TASK10A_ATTESTED==='1';
const travellerRehearsal=process.env.KINNSO_TRAVELLER_PILOT_E2E==='1';
if(Number(attestedPilot)+Number(travellerRehearsal)+Number(interestAcceptance)>1)throw Error('Select one connected pilot profile');
const travellerServerEnv=travellerRehearsal?{
 KINNSO_TRAVELLER_PILOT_E2E:'1',
 KINNSO_TRIP_INTENT_LOOP_ENABLED:'true',KINNSO_TRIP_GUIDE_MATCHING_ENABLED:'true',
 KINNSO_JOURNEY_FLOW_ENABLED:'false',
 KINNSO_ENABLED_CAPABILITIES:'trips,bookmarks,creator,merchant,ops,pilot,notifications,agent,telemetry'
}:undefined;
const sharedTests=['**/content-first-wave.spec.ts','**/demo-language-navigation.spec.ts','**/device-draft-navigation.spec.ts','**/auth-entry.spec.ts','**/account-recovery.spec.ts','**/creator-workspace.spec.ts','**/creator-draft-navigation.spec.ts','**/pr115-review-ui.spec.ts','**/u0*.spec.ts','**/u1*.spec.ts','**/seo-migration.spec.ts','**/public-creator.spec.ts','**/public-article.spec.ts','**/agent-workspace.spec.ts','**/inbox-support-workspace.spec.ts','**/ssr-private-trip-heading.spec.ts','**/u20-operational-analytics-connected.spec.ts','**/u20-operational-apis.spec.ts','**/u20-single-origin-legacy.spec.ts','**/u22-workflow-continuation.spec.ts','**/u23-share-receipt-recovery.spec.ts',...(attestedPilot?['**/u26-pilot-control-room.spec.ts','**/u26-pilot-security.spec.ts','**/u25-public-accessibility.spec.ts']:[])];
export default defineConfig({testDir:'./tests/e2e',testMatch:travellerRehearsal?['**/traveller-pilot-connected.spec.ts']:[...sharedTests,...(interestAcceptance?['**/pilot-interest.spec.ts']:[])],fullyParallel:false,workers:1,retries:0,timeout:30000,
 outputDir:travellerRehearsal?'./evidence/traveller-pilot-connected':'./evidence/connected-browser',reporter:[['list']],use:{baseURL:'http://127.0.0.1:3495',trace:'off'},
 projects:[{name:'chromium',use:{...devices['Desktop Chrome']}}],
 webServer:[{command:'node scripts/start-connected-local.mjs',url:'http://127.0.0.1:3495/en',...(interestAcceptance?{stdout:'pipe' as const}:{}),env:{...travellerServerEnv,...(interestAcceptance?{KINNSO_CONNECTED_INTEREST_SERVER:'disabled'}:{}),KINNSO_NATIVE_ARTICLES_ENABLED:'true',KINNSO_EDITORIAL_SYNC_ENABLED:'false',KINNSO_EDITORIAL_RELEASES_ENABLED:'false'},reuseExistingServer:false,timeout:120000}, ...(interestAcceptance ? [
   { profile: 'enabled', port: 3496, version: draftPilotInterestNotice.version },
   { profile: 'renewed', port: 3497, version: renewedDraftPilotInterestNotice.version },
 ].map(({ profile, port, version }) => ({
   command: 'node scripts/start-connected-local.mjs',
   url: 'http://127.0.0.1:' + port + '/en',
   env: { KINNSO_CONNECTED_INTEREST_SERVER: profile, KINNSO_PILOT_INTEREST_NOTICE_VERSION: version },
   stdout: 'pipe' as const,
   reuseExistingServer: false,
   timeout: 120000,
 })) : [])]});
