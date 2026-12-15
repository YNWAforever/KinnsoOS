import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';

const response = {
  from: '2026-11-17', to: '2026-12-15', cohortComplete: false,
  stages: ['plan_started','planner_opened','device_trip_saved','account_trip_saved',
    'matched_guide_opened','matched_guide_bookmarked','trip_returned','booking_interest']
    .map(stage => ({stage, flows: 1})),
  bySource: [], bySurface: [], byLocale: [], byContent: [],
  bookingRequests:1, byCity:[], shelves:[],
  topGuides: [{guideId: 'a1111111-1111-4111-8111-111111111111', opens: 1, bookmarks: 1, bookingRequests: 1}],
};

async function harness({roles = ['ops'], data = response, enabled = 'true', contextResponse, error = null, pilotRunId} = {}) {
  const source = await readFile(new URL('../app/api/ops/discovery/trip-intent/route.ts', import.meta.url), 'utf8');
  const compiled = await transform(source, {loader:'ts', format:'cjs', target:'es2022'});
  const calls = [];
  const module = {exports: {}};
  const reply = (body,status = 200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
  const failure = (code,status) => reply({ok:false,code},status);
  const server = {
    apiContext: async (_request, capability, write) => {
      assert.equal(capability, 'ops');
      assert.ok(!write);
      return contextResponse ? {response:contextResponse} : {actor:{roles},client:{rpc:async (...args) => {
        calls.push(args);
        return {data,error};
      }}};
    },
    failure, reply,
    backendFailure: err => err.code === '42501' ? failure('FORBIDDEN',403) : failure('UNAVAILABLE',503),
  };
  const report = await import('../lib/journey-flow/report.ts');
  const consent = await import('../lib/journey-flow/consent.ts');
  runInContext(compiled.code, createContext({module, exports: module.exports, URL,
    process:{env:{KINNSO_JOURNEY_FLOW_ENABLED:enabled, ...(pilotRunId ? {KINNSO_TRAVELLER_PILOT_RUN_ID:pilotRunId} : {})}},
    require: name => {
      if (name.endsWith('/lib/api/server')) return server;
      if (name.endsWith('/lib/journey-flow/report')) return report;
      if (name.endsWith('/lib/journey-flow/consent')) return consent;
      throw new Error('Unexpected dependency ' + name);
    }}));
  return {calls, get: query => module.exports.GET(new Request('https://local.test/api/ops/discovery/trip-intent' + query))};
}

test('only Operations can read, even while measurement is disabled', async () => {
  const {get,calls} = await harness({roles:['creator'], enabled:'false'});
  assert.equal((await get('?days=7')).status, 403);
  assert.equal(calls.length, 0);
  const anonymous = await harness({contextResponse:Response.json({ok:false},{status:401})});
  assert.equal((await anonymous.get('')).status, 401);
  assert.equal(anonymous.calls.length, 0);
});

test('pilot configuration keeps the private funnel endpoint unavailable even when enabled', async () => {
  const {get,calls} = await harness({enabled:'true', pilotRunId:'99999999-9999-4999-8999-999999999999'});
  assert.equal((await get('?days=7')).status, 503);
  assert.equal(calls.length, 0);
});

test('the Operations funnel view receives the pilot-off server decision', async () => {
  const source = await readFile(new URL('../app/[locale]/ops/discovery/page.tsx', import.meta.url), 'utf8');
  const compiled = await transform(source, {loader:'tsx', format:'cjs', jsx:'automatic', target:'es2022'});
  const module = {exports: {}};
  const env = {
    KINNSO_JOURNEY_FLOW_ENABLED:'true',
    KINNSO_TRAVELLER_PILOT_RUN_ID:'99999999-9999-4999-8999-999999999999',
    KINNSO_DISCOVERY_METRICS_ENABLED:'true',
  };
  const consent = await import('../lib/journey-flow/consent.ts');
  const runtime = {jsx:(type,props)=>({type,props}), jsxs:(type,props)=>({type,props}), Fragment:'fragment'};
  new Function('module', 'exports', 'process', 'require', compiled.code)(module, module.exports, {env}, name => {
    if (name === 'next/navigation') return {notFound(){throw Error('NOT_FOUND')}};
    if (name === 'react/jsx-runtime') return runtime;
    if (name.endsWith('/lib/journey-flow/consent')) return consent;
    if (name.endsWith('/travel/PicksHero')) return {PicksWordmark:()=>null};
    if (name.endsWith('/lib/auth/actor')) return {currentActor:async()=>({id:'ops-actor', roles:['ops']})};
    if (name.endsWith('/lib/contracts/capabilities')) return {capabilities:()=>({ops:{mode:'connected'}})};
    if (name === './DiscoveryDashboard') return {DiscoveryDashboard:'dashboard'};
    if (name.endsWith('.module.css')) return {};
    throw new Error('Unexpected dependency ' + name);
  });
  const tree = await module.exports.default({params:Promise.resolve({locale:'en'})});
  const find = node => {
    if (!node || typeof node !== 'object') return null;
    if (node.props && 'journeyEnabled' in node.props) return node.props;
    for (const child of [node.props?.children].flat(Infinity)) {
      const match = find(child);
      if (match) return match;
    }
    return null;
  };
  assert.equal(find(tree)?.journeyEnabled, false);
});

test('the route validates report query parameters before the RPC', async () => {
  const {get,calls} = await harness();
  for (const query of ['?days=90','?days=07','?days=','?days=7&days=28','?day=2026-02-31',
    '?day=2026-12-10&day=2026-12-11','?flowId=private']) {
    assert.equal((await get(query)).status, 400, query);
  }
  assert.equal(calls.length, 0);
});

test('the authenticated read returns only a private aggregate and its public guide IDs', async () => {
  const {get,calls} = await harness();
  const result = await get('?days=28&day=2026-12-15');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control'), /private, no-store/);
  assert.equal(result.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.deepEqual(await result.json(), {ok:true,data:response});
  assert.equal(calls[0][0], 'get_kinnso_journey_flow_report');
  assert.equal(calls[0][1].p_days, 28);
  assert.equal(calls[0][1].p_day, '2026-12-15');
});

test('the route fails closed on private fields, a mismatched window and disabled measurement', async () => {
  for (const data of [
    {...response, flowDigest:'private', tripId:'private', actorId:'private'},
    {...response, to:'2026-12-14'},
  ]) {
    const {get} = await harness({data});
    const result = await get('?days=28&day=2026-12-15');
    assert.equal(result.status, 503);
    assert.doesNotMatch(await result.text(), /private|flowDigest|tripId|actorId/);
  }
  const {get,calls} = await harness({enabled:'false'});
  assert.equal((await get('?days=28')).status, 503);
  assert.equal(calls.length, 0);
});
