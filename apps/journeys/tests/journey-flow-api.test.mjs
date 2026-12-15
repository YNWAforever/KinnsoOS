import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import test from 'node:test';
import {build} from 'esbuild';
import {readConsent} from '../lib/journey-flow/consent.ts';

const origin = 'https://journeys.example';
const backend = 'https://backend.example';
const flowId = '11111111-1111-4111-8111-111111111111';
const subjectId = '22222222-2222-4222-8222-222222222222';
const context = {planSource:'place', cityId:'Q1490', placeId:'Q615183', locale:'ja', destinationId:null};
const event = {flowId, stage:'plan_started', context, source:'google'};
const cookie = 'kinnso-analytics-consent=v2%3Aaccepted';
const secret = 'x'.repeat(32);

async function load(entry, enabled = true, grant = cookie, envOverrides = {}) {
  const env = {
    KINNSO_SITE_URL:origin, KINNSO_SUPABASE_URL:backend, KINNSO_APPROVED_SUPABASE_ORIGIN:backend,
    KINNSO_LEGACY_AUTH_ORIGIN:backend, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    KINNSO_SUPABASE_SECRET_KEY:'sb_secret_fixture', KINNSO_ENABLED_CAPABILITIES:'telemetry',
    KINNSO_JOURNEY_FLOW_ENABLED:String(enabled), CRON_SECRET:secret, ...envOverrides,
  };
  const result = await build({entryPoints:['./'+entry], bundle:true, write:false, platform:'node', format:'cjs', packages:'external'});
  const module = {exports:{}};
  const require = createRequire(import.meta.url);
  const calls = [];
  let headers = new Headers({cookie:grant});
  const loadDependency = name => name === 'next/headers' ? {headers:async () => headers} : require(name);
  const fetch = async (url, options) => {
    const name = new URL(url).pathname.split('/').pop();
    calls.push([name, JSON.parse(options.body)]);
    if (env.fail === name) return Response.json({message:'private'}, {status:503});
    return Response.json(name === 'record_kinnso_journey_flow' ? {accepted:true,replayed:false} : true);
  };
  new Function('require','module','exports','process','fetch',result.outputFiles[0].text)(
    loadDependency,module,module.exports,{env},fetch,
  );
  const post = (body, extra = {}) => {
    headers = new Headers({host:'journeys.example', origin, cookie, 'content-type':'application/json', ...extra});
    return module.exports.POST(new Request(origin + '/api/journey-flow', {
      method:'POST', headers, body:typeof body === 'string' ? body : JSON.stringify(body),
    }));
  };
  return {...module.exports, post, calls, env};
}

const route = 'app/api/journey-flow/route.ts';
const pilotRunId = '99999999-9999-4999-8999-999999999999';

test('pilot configuration keeps journey API and server writers off even when enabled', async () => {
  for (const enabled of [false, true]) {
    const overrides = {KINNSO_TRAVELLER_PILOT_RUN_ID: pilotRunId};
    const api = await load(route, enabled, cookie, overrides);
    assert.equal((await api.post(event)).status, 404);
    assert.equal(api.calls.length, 0);

    const writer = await load('lib/journey-flow/write.ts', enabled, cookie, overrides);
    assert.equal(await writer.writeJourneyStage({flowId, stage:'plan_started', context}), false);
    assert.deepEqual(await writer.confirmedJourney(new Request(origin + '/api/trips', {method:'POST'}), 'account_trip_saved', subjectId), {});
    assert.equal(writer.calls.length, 0);
  }
});

test('pilot consent refuses a new v2 grant while preserving v1 consent and v2 withdrawal', async () => {
  for (const flag of ['false', 'true']) {
    const api = await load('app/api/telemetry/consent/route.ts', flag === 'true', cookie, {
      KINNSO_JOURNEY_FLOW_ENABLED: flag, KINNSO_TRAVELLER_PILOT_RUN_ID: pilotRunId,
    });
    const blocked = await api.post({accepted:true, version:'v2'});
    assert.equal(blocked.status, 403);
    assert.deepEqual(blocked.headers.getSetCookie(), []);
    assert.equal(api.calls.length, 0);

    const aggregate = await api.post({accepted:true});
    assert.equal(aggregate.status, 200);
    assert.equal(aggregate.cookies.get('kinnso-analytics-consent').value, 'v1:accepted');
    assert.equal(readConsent(aggregate.cookies.get('kinnso-analytics-consent').value), false);
    assert.equal(api.calls.length, 0);

    const withdrawn = await api.post({accepted:false, version:'v2', flowId});
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.cookies.get('kinnso-analytics-consent').value, 'v2:denied');
    assert.deepEqual(api.calls, [['delete_kinnso_journey_flow', {p_flow_id:flowId}]]);
    const cookies = withdrawn.headers.getSetCookie();
    for (const key of ['kinnso.trip-intent.flow.v1', 'kinnso.trip-intent.trips.v1', 'kinnso.trip-intent.returns.v1']) {
      assert.match(cookies.find(value => value.startsWith(key + '=')), /Max-Age=0/i);
    }
  }
});

test('only same-origin v2 grants can post client observations while enabled', async () => {
  const api = await load(route);
  for (const headers of [{origin:''},{origin:'https://foreign.example'},{host:'foreign.example'},
    {'sec-fetch-site':'cross-site'},{cookie:''},{cookie:'kinnso-analytics-consent=v1:accepted'},
    {cookie:'kinnso-analytics-consent=v2:denied'},{cookie:cookie+'; kinnso-analytics-consent=v2:denied'}]) {
    assert.equal((await api.post(event, headers)).status, 403);
  }
  assert.equal(api.calls.length, 0);
  const disabled = await load(route, false);
  assert.equal((await disabled.post(event)).status, 404);
  assert.equal(disabled.calls.length, 0);
});

test('unknown fields, invalid subjects, oversized and unreviewed context never reach the RPC', async () => {
  const api = await load(route);
  const invalid = [
    {flowId:'invalid'}, {stage:'unknown'}, {source:'referrer'}, {source:undefined}, {actorId:subjectId},
    {subjectId}, {guideId:subjectId}, {outcome:'ok'}, {stage:'device_trip_saved'}, {stage:'matched_guide_opened'},
    {stage:'matched_guide_opened', guideId:flowId}, {stage:'matched_guide_opened', guideId:subjectId, subjectId:flowId},
    ...['account_trip_saved','trip_returned','matched_guide_bookmarked','booking_interest'].map(stage =>
      ({stage, subjectId, ...(stage.includes('guide') || stage === 'booking_interest' ? {guideId:subjectId} : {})})),
    ...[{planSource:'search'}, {locale:'fr'}, {cityId:'Q90'}, {placeId:'Q0'}, {placeId:undefined},
      {prompt:'private'}, {planSource:'answer',placeId:undefined,topic:'private-query'}].map(part => ({context:{...context,...part}})),
  ];
  for (const part of invalid) assert.equal((await api.post({...event,...part})).status, 400, JSON.stringify(part));
  assert.equal((await api.post('{')).status, 400);
  assert.equal((await api.post(' '.repeat(2048)+JSON.stringify(event))).status, 400);
  assert.equal((await api.post(event, {'content-type':'text/plain'})).status, 400);
  assert.equal(api.calls.length, 0);
});

test('city and answer dimensions use the selected QID or reviewed slug without the destination UUID', async () => {
  const api = await load(route);
  const city = {planSource:'city',cityId:'Q1490',locale:'zh-HK',destinationId:subjectId};
  const answer = {...city,planSource:'answer',topic:'asakusa-walk'};
  for (const selection of [city, answer]) {
    assert.equal((await api.post({...event,context:selection})).status, 204);
  }
  assert.deepEqual(api.calls.map(([,args]) => args.p_content), ['Q1490','asakusa-walk']);
  assert.equal(JSON.stringify(api.calls).includes(subjectId), false);
});

test('the browser posts only approved dimensions and client stages, with failures isolated', async () => {
  const api = await load(route);
  for (const body of [event, {...event,stage:'planner_opened'}, {...event,stage:'device_trip_saved',subjectId},
    {...event,stage:'matched_guide_opened',guideId:subjectId}]) {
    const response = await api.post(body);
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(await response.text(), '');
  }
  assert.deepEqual(api.calls[0], ['record_kinnso_journey_flow', {
    p_flow_id:flowId,p_stage:'plan_started',p_source:'unknown',p_city_id:'Q1490',p_surface:'place',p_locale:'ja',
    p_content:'Q615183',p_subject_id:null,p_guide_id:null,
  }]);
  assert.equal(api.calls[2][1].p_subject_id, subjectId);
  assert.equal(api.calls[3][1].p_guide_id, subjectId);
  assert.equal(api.calls[3][1].p_subject_id, subjectId);
  api.env.fail = 'record_kinnso_journey_flow';
  assert.equal((await api.post(event)).status, 503);
});

test('the server can start without a referral source and suppresses later attribution without a current grant', async () => {
  const api = await load('lib/journey-flow/write.ts');
  assert.equal(await api.writeJourneyStage({flowId, stage:'plan_started', context}), true);
  assert.equal(api.calls[0][1].p_source, 'unknown');
  assert.equal(await api.writeJourneyStage({flowId, stage:'planner_opened', context}), true);
  assert.equal(api.calls[1][1].p_source, 'unknown');
});

test('server writer checks consent and subjects independently of browser stage restrictions', async () => {
  const api = await load('lib/journey-flow/write.ts');
  const saved = {flowId,stage:'account_trip_saved',subjectId,context};
  const denied = await load('lib/journey-flow/write.ts', true, 'kinnso-analytics-consent=v1:accepted');
  assert.equal(await denied.writeJourneyStage(saved), false);
  assert.equal(denied.calls.length, 0);
  assert.equal(await api.writeJourneyStage(saved), true);
  assert.equal(await api.writeJourneyStage({...saved,subjectId:undefined}), false);
  assert.equal(await api.writeJourneyStage({...saved,subjectId:'private'}), false);
  assert.equal(await api.writeJourneyStage({...saved,guideId:subjectId}), false);
  assert.equal(await api.writeJourneyStage({...saved,stage:'booking_interest',guideId:subjectId}), false);
  assert.equal(api.calls.length, 1);
  api.env.fail = 'record_kinnso_journey_flow';
  assert.equal(await api.writeJourneyStage(saved), false);
  api.env.KINNSO_JOURNEY_FLOW_ENABLED = 'false';
  assert.equal(await api.writeJourneyStage(saved), false);
  assert.equal(api.calls.length, 2);
});

test('denial attempts deletion even with recording disabled and survives unavailable storage', async () => {
  const api = await load('app/api/telemetry/consent/route.ts', false);
  const body = {accepted:false,version:'v2',flowId};
  assert.equal((await api.post({...body,accepted:true})).status, 400);
  assert.equal((await api.post({...body,flowId:'bad'})).status, 400);
  assert.equal((await api.post(body)).status, 200);
  assert.deepEqual(api.calls, [['delete_kinnso_journey_flow',{p_flow_id:flowId}]]);
  api.env.fail = 'delete_kinnso_journey_flow';
  const response = await api.post(body);
  assert.equal(response.cookies.get('kinnso-analytics-consent').value, 'v2:denied');
});

test('authenticated retention tracks both prunes even with measurement disabled', async () => {
  const api = await load('app/api/cron/telemetry-retention/route.ts', false);
  const run = () => api.GET(new Request(origin+'/api/cron/telemetry-retention',{headers:{authorization:'Bearer '+secret}}));
  assert.equal((await run()).status, 200);
  assert.deepEqual(api.calls.map(([name]) => name), [
    'prune_kinnso_telemetry','prune_kinnso_journey_flow','record_kinnso_scheduled_run',
  ]);
  api.env.fail = 'prune_kinnso_journey_flow';
  assert.equal((await run()).status, 503);
  assert.equal(api.calls.at(-1)[1].p_successful, false);
});

test('v2 never overrides missing or denied referral consent, GPC or DNT', async () => {
  const api=await load(route);
  const grant=cookie+'; __Host-kinnso-discovery=v1:accepted:'+((Math.floor(Date.now()/3600000)+1)*3600000);
  for(const extra of [{},{cookie:cookie+'; __Host-kinnso-discovery=v1:denied'},
    {cookie:grant,dnt:'1'},{cookie:grant,'sec-gpc':'1'},{cookie:grant}]) {
    assert.equal((await api.post(event,extra)).status,204);
  }
  assert.deepEqual(api.calls.map(([,args])=>args.p_source),['unknown','unknown','unknown','unknown','google']);
});

test('shelf observations allow only an exact trip and a conclusive outcome',async()=>{
  const api=await load(route);
  const shelf={...event,stage:'shelf_observed',outcome:'empty',subjectId};
  for (const patch of [{outcome:'partial'},{outcome:'unavailable'},{outcome:undefined},{subjectId:undefined},
    {guideId:subjectId},{stage:'device_trip_saved'}])assert.equal((await api.post({...shelf,...patch})).status,400);
  assert.equal((await api.post(shelf)).status,204);
  assert.equal(api.calls[0][1].p_outcome,'empty');
});

test('an attributed flow honors referral withdrawal and privacy signals at every later write', async () => {
  const api = await load(route);
  const granted = cookie+'; __Host-kinnso-discovery=v1:accepted:'+((Math.floor(Date.now()/3600000)+1)*3600000);
  const denied = cookie+'; __Host-kinnso-discovery=v1:denied';
  assert.equal((await api.post(event,{cookie:granted})).status,204);
  const opened = {...event,stage:'planner_opened',source:'unknown'};
  const saved = {...event,stage:'device_trip_saved',subjectId,source:'unknown'};
  for (const extra of [{cookie:granted},{cookie:denied},{cookie:granted,dnt:'1'},{cookie:granted,'sec-gpc':'1'}]) {
    assert.equal((await api.post(opened,extra)).status,204);
    assert.equal((await api.post(saved,extra)).status,204);
  }
  assert.deepEqual(api.calls.map(([,args])=>args.p_source),['google',null,null,
    'unknown','unknown','unknown','unknown','unknown','unknown']);
});
