import { existsSync } from 'node:fs';
import { verifiedConnectedArtifact } from './connected-build-identity.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';
import { execFileSync, spawn } from 'node:child_process';
import { verifyTestTarget } from './verify-test-target.mjs';
import {randomBytes} from 'node:crypto';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
loadEnvFile(path.join(app,'.env.test'));
const journeyProfile = process.env.KINNSO_CONNECTED_JOURNEY_SERVER;
const attestedPilot=process.env.KINNSO_TASK10A_ATTESTED==='1';
const travellerRehearsal=process.env.KINNSO_TRAVELLER_PILOT_E2E==='1';
const interestServer=process.env.KINNSO_PILOT_INTEREST_E2E==='1';
if(attestedPilot&&travellerRehearsal)throw Error('Select one connected pilot profile');
if (journeyProfile !== undefined && (!['matching', 'closed', 'agent', 'creator'].includes(journeyProfile) ||
    attestedPilot || travellerRehearsal || interestServer || process.env.KINNSO_CONNECTED_INTEREST_SERVER)) {
  throw Error('Select only the matching, closed, agent or creator connected journey profile');
}
const target = verifyTestTarget();
if (journeyProfile) {
  if (!target.dockerHost) throw Error('BLOCKED: connected journeys require an owned rehearsal target');
} else {
  const db=JSON.parse(execFileSync('docker',['inspect',target.dbContainer],{encoding:'utf8'}))[0];
  if(db.Config.Labels['com.supabase.cli.project']!==target.projectRef||!db.State.Running||!existsSync(path.join(app,'.next/BUILD_ID')))throw Error('Owned local stack and current production build required');
}
const artifact=attestedPilot||travellerRehearsal||journeyProfile?verifiedConnectedArtifact(app):null;
const env={...process.env,KINNSO_LOCAL_BUILD_IDENTITY:artifact?JSON.stringify(artifact):'',KINNSO_ENVIRONMENT:'local',KINNSO_MEDIA_RUNTIME:'unified',KINNSO_SUPABASE_SECRET_KEY:process.env.SUPABASE_SERVICE_ROLE_KEY,KINNSO_SITE_URL:'http://127.0.0.1:3495',KINNSO_AUTH_RECOVERY_SECRET:randomBytes(32).toString('base64url')};
if(attestedPilot)env.KINNSO_ENABLED_CAPABILITIES=[env.KINNSO_ENABLED_CAPABILITIES,'pilot'].filter(Boolean).join(',');
const interestProfile=interestServer?process.env.KINNSO_CONNECTED_INTEREST_SERVER:undefined;
let port=interestProfile==='renewed'?'3497':interestProfile==='enabled'?'3496':'3495';
if (journeyProfile) {
  const matching = journeyProfile === 'matching' || journeyProfile === 'agent';
  const agent = journeyProfile === 'agent';
  const creator = journeyProfile === 'creator';
  port = agent ? '3500' : creator ? '3501' : matching ? '3498' : '3499';
  Object.assign(env, {
    KINNSO_SITE_URL: 'http://127.0.0.1:' + port,
    KINNSO_ENABLED_CAPABILITIES: agent
      ? 'trips,bookmarks,notifications,agent,creator'
      : creator
        ? 'trips,bookmarks,notifications,creator,conversation,creatorBriefHandoff'
      : 'trips,bookmarks,notifications',
    KINNSO_TRIP_INTENT_PUBLIC_ENABLED: String(matching),
    KINNSO_TRIP_INTENT_LOOP_ENABLED: String(matching),
    KINNSO_TRIP_GUIDE_MATCHING_ENABLED: String(matching),
    KINNSO_TRAVELLER_PILOT_RUN_ID: '',
    KINNSO_TRAVELLER_PILOT_CITY_IDS: '',
    KINNSO_PILOT_INTEREST_NOTICE_VERSION: '',
    KINNSO_JOURNEY_FLOW_ENABLED: 'false',
    KINNSO_DISCOVERY_METRICS_ENABLED: 'false',
    KINNSO_SYNTHETIC_RUN: 'true',
    KINNSO_WORLD_PLACES_ENABLED: 'true',
    KINNSO_NATIVE_ARTICLES_ENABLED: 'true',
    KINNSO_EDITORIAL_SYNC_ENABLED: 'false',
    KINNSO_EDITORIAL_RELEASES_ENABLED: 'false',
    KINNSO_AGENT_DELIVERY_ENABLED: String(agent),
    KINNSO_NEWSROOM_ENABLED: 'false',
    KINNSO_SCAN_WORKER_AUTHORIZED: 'false',
    KINNSO_PAYMENTS_PROVIDER: 'none',
  });
}
if(interestServer){
 const interestEnabled=port!=='3495';
 const capabilities=(env.KINNSO_ENABLED_CAPABILITIES??'').split(',').filter(value=>value&&value!=='pilotInterest');
 if(interestEnabled)capabilities.push('pilotInterest');
 else env.KINNSO_PILOT_INTEREST_NOTICE_VERSION='invalid-disabled-fixture';
 env.KINNSO_ENABLED_CAPABILITIES=capabilities.join(',');
 env.KINNSO_JOURNEY_FLOW_ENABLED='false';
 env.KINNSO_TRIP_INTENT_LOOP_ENABLED='false';
 env.KINNSO_SITE_URL='http://127.0.0.1:'+port;
}
const child=spawn(process.execPath,[path.join(app,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',port],{cwd:app,env,stdio:'inherit',windowsHide:true});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal));
child.on('exit',code=>process.exitCode=code??1);
